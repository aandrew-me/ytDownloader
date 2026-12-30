const MAX_PLAYLIST = 4 * 1024 * 1024;
const MAX_TOTAL = 8 * 1024 * 1024;

// webRequest supplies the detected URLs but has no response body API.
// Read HLS responses from Chromium's bounded network buffer.
function watchPlaylists(contents, classify) {
	const client = contents.debugger;
	const pending = new Map();
	const playlists = new Map();
	const invalid = new Set();
	let bytes = 0;

	function reset() {
		for (const entry of pending.values()) entry.resolve();
		pending.clear();
		playlists.clear();
		invalid.clear();
		bytes = 0;
	}

	// Detection happens at response headers. Give in-flight bodies a short
	// chance to finish before the picker falls back to another request.
	async function snapshot() {
		if (pending.size) {
			await Promise.race([
				Promise.all([...pending.values()].map(entry => entry.promise)),
				new Promise(resolve => setTimeout(resolve, 750)),
			]);
		}
		// Some players leave the response open after receiving the VOD end marker.
		for (const [key, entry] of [...pending]) {
			if (!entry.checked && pending.has(key)) await read(key, true);
		}
		const result = new Map(playlists);
		for (const url of invalid) result.set(url, { error: "errorFormat" });
		return result;
	}

	async function enable(sessionId) {
		const send = (method, params) => client.sendCommand(method, params, sessionId);
		await send("Network.enable", { maxResourceBufferSize: MAX_PLAYLIST, maxTotalBufferSize: MAX_TOTAL });
		// The session preload only runs in the main frame. Install the same
		// observer in child documents without enabling Node in subframes.
		try {
			await send("Page.enable", {});
			await send("Page.addScriptToEvaluateOnNewDocument", {
				source: "(" + require("./player-buffers.cjs").observeBuffers.toString() + ")()",
				runImmediately: true,
			});
		} catch { /* Network observation can still run without child-frame scripts. */ }
		// Cross-site players can run in a separate renderer process.
		await send("Target.setAutoAttach", {
			autoAttach: true, waitForDebuggerOnStart: false, flatten: true,
			filter: [{ type: "iframe" }],
		});
	}

	async function read(key, buffered = false) {
		const entry = pending.get(key);
		const { requestId, sessionId } = entry;
		try {
			entry.checked = true;
			const command = buffered ? "Network.streamResourceContent" : "Network.getResponseBody";
			const result = await client.sendCommand(command, { requestId }, sessionId || undefined);
			if (pending.get(key) !== entry) return;
			const data = buffered ? result.bufferedData : result.body;
			const text = buffered || result.base64Encoded ? Buffer.from(data, "base64").toString() : data;
			if (buffered && !text.trimEnd().endsWith("\n#EXT-X-ENDLIST")) return;
			const size = Buffer.byteLength(text);
			if (size > MAX_PLAYLIST) return;
			// A .m3u8 suffix alone doesn't make a successful response a playlist.
			if (!text.trimStart().startsWith("#EXTM3U")) {
				if (!buffered && size && !playlists.has(entry.url) && invalid.size < 80) invalid.add(entry.url);
				return;
			}
			invalid.delete(entry.url);
			const previous = playlists.get(entry.url);
			if (previous) bytes -= previous.size;
			playlists.delete(entry.url);
			while (bytes + size > MAX_TOTAL || playlists.size >= 80) {
				const oldest = playlists.keys().next().value;
				bytes -= playlists.get(oldest).size;
				playlists.delete(oldest);
			}
			playlists.set(entry.url, { text, size, base: entry.url });
			bytes += size;
		} catch {
			// Chromium can evict a response. The regular manifest loader is still available.
		} finally {
			entry.resolve();
			if (!buffered && pending.get(key) === entry) pending.delete(key);
		}
	}

	function message(_, method, params, sessionId) {
		if (method === "Target.attachedToTarget") {
			if (params.targetInfo.type === "iframe") enable(params.sessionId).catch(() => {});
			return;
		}
		const { requestId, response } = params;
		const key = sessionId + ":" + requestId;
		if (method === "Network.responseReceived" && response.status === 200 &&
			/^https?:\/\//i.test(response.url)) {
			if (pending.size < 80 && classify(response.url, response.mimeType) === "hls") {
				pending.set(key, { url: response.url, requestId, sessionId, ...Promise.withResolvers() });
			}
		} else if (method === "Network.loadingFinished" && pending.has(key)) {
			read(key);
		} else if (method === "Network.loadingFailed") {
			pending.get(key)?.resolve();
			pending.delete(key);
		}
	}

	try {
		client.attach();
		client.on("message", message);
		client.once("detach", reset);
		enable().catch(reset);
	} catch {
		// A browser with DevTools already attached can still fetch playlists normally.
		return;
	}
	function dispose() {
		client.off("message", message);
		if (!contents.isDestroyed() && client.isAttached()) client.detach();
		reset();
	}
	return { reset, snapshot, dispose };
}

module.exports = { watchPlaylists };
