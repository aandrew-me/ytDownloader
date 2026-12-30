const { randomUUID } = require("node:crypto");
const fs = require("node:fs/promises");
const path = require("node:path");
const { manifest, transfer, finish, statusErrors } = require("./media-transfer.cjs");
const { bufferSources } = require("./media-buffers.cjs");
const { parseManifest } = require("./media-manifest.cjs");

function classify(url, mime) {
	const pathname = new URL(url).pathname;
	if (/\.m3u8$/i.test(pathname) || /mpegurl/i.test(mime)) return "hls";
	if (/\.mpd$/i.test(pathname) || /dash\+xml/i.test(mime)) return "dash";
	if (/\.(m4s|ts|cmfv|cmfa|m4a|aac)$/i.test(pathname)) return;
	if (/^video\/(mp4|webm|quicktime|x-matroska|x-msvideo)/i.test(mime) ||
		/\.(mp4|webm|mov|mkv|avi|m4v)$/i.test(pathname)) return "file";
}

function clean(value) {
	return String(value || "").replace(/https?:\/\/\S+|\?.*/gi, "").trim().slice(0, 160);
}

// Read player metadata in an isolated world. Never send page-provided URLs to the app UI.
async function players(contents) {
	return contents.executeJavaScriptInIsolatedWorld(1001, [{ code: `
		(() => {
			const documents = [document];
			const players = [];
			for (const doc of documents) {
				for (const frame of doc.querySelectorAll("iframe")) {
					if (documents.length < 20 && frame.contentDocument) documents.push(frame.contentDocument);
				}
				for (const video of doc.querySelectorAll("video")) {
					let thumb;
					try {
						const canvas = document.createElement("canvas");
						canvas.width = 160;
						canvas.height = 90;
						canvas.getContext("2d").drawImage(video, 0, 0, 160, 90);
						thumb = canvas.toDataURL("image/jpeg", .7);
					} catch {}
					players.push({ src: video.currentSrc, title: video.title || video.getAttribute("aria-label"),
						duration: video.duration, height: video.videoHeight, playing: !video.paused || video.currentTime > 0, thumb });
					if (players.length === 16) return players;
				}
			}
			return players;
		})()
	` }]).catch(() => []);
}

function createMedia(getProfile, getGuest, send, syncAudio) {
	const attempts = new Map(), jobs = new Map();
	const playback = require("./media-playback.cjs").createPlayback(syncAudio);
	let watcher;
	function watch(contents) {
		watcher = require("./player-playlists.cjs").watchPlaylists(contents, classify);
	}
	function stopWatching() {
		watcher?.dispose();
		watcher = undefined;
	}
	function completed(details) {
		const guest = getGuest();
		if (!guest || details.webContentsId !== guest.id) return;
		const original = current.initialUrls.get(details.id);
		current.initialUrls.delete(details.id);
		if (!original) return;
		playback.completed(details, original, current.id, current.requestContexts.get(details.url));
	}
	let current;
	function reset() {
		watcher?.reset();
		playback.reset();
		current = { id: randomUUID(), sources: new Map(), candidates: new Map(), origins: new Set(), headers: new Map(),
			initialUrls: new Map(), mediaContexts: new Map(), requestContexts: new Map() };
		send("mediaChanged", { count: 0 });
	}
	reset();

	function updateCount() {
		send("mediaChanged", { count: current.sources.size + (current.bufferCount || 0) });
	}

	async function markPlaying() {
		const page = current, guest = getGuest();
		page.playing = true;
		if (!guest || page.checkingBuffers) return;
		page.checkingBuffers = true;
		const buffers = await bufferSources(guest).catch(() => []);
		page.checkingBuffers = false;
		if (current === page && guest === getGuest()) {
			if (page.candidates.size) {
				const elements = await players(guest);
				if (current !== page || guest !== getGuest()) return;
				confirmPlayers(page, elements);
			}
			page.bufferCount = buffers.length;
			updateCount();
		}
	}

	function confirmPlayers(page, elements) {
		for (const { src } of elements) {
			const candidate = page.candidates.get(src);
			if (!candidate || page.sources.size >= 80) continue;
			page.sources.set(src, candidate);
			page.candidates.delete(src);
		}
	}

	// Keep only the player context Chromium actually sent, including for embedded players.
	function rememberHeaders(details) {
		const guest = getGuest();
		if (!guest || details.webContentsId !== guest.id || details.method !== "GET") return;
		// Chromium keeps the request ID across redirects, but onCompleted only
		// reports the final URL. Remember the URL named in the playlist.
		if (!current.initialUrls.has(details.id)) {
			if (current.initialUrls.size >= 512) current.initialUrls.delete(current.initialUrls.keys().next().value);
			current.initialUrls.set(details.id, details.url);
		}
		const context = {};
		for (const [name, value] of Object.entries(details.requestHeaders)) {
			if (/^(referer|origin)$/i.test(name) && /^https?:\/\//i.test(value)) context[name.toLowerCase()] = value;
		}
		if (current.headers.size >= 512) current.headers.delete(current.headers.keys().next().value);
		current.headers.set(details.id, context);
	}

	function observe(details) {
		const guest = getGuest();
		if (!guest || details.webContentsId !== guest.id || ![200, 206].includes(details.statusCode) ||
			!/^https?:\/\//i.test(details.url)) return;
		const context = current.headers.get(details.id) || {};
		current.headers.delete(details.id);
		const url = new URL(details.url);
		if (current.origins.size < 256 && details.resourceType !== "mainFrame") current.origins.add(url.origin);
		const headers = new Headers();
		for (const [k, values] of Object.entries(details.responseHeaders || {})) {
			if (/^content-(type|length|range)$/i.test(k)) headers.set(k, values[0]);
		}
		const mime = headers.get("content-type") || "";
		const kind = classify(url, mime);
		const initiator = details.initiatorOrigin || context.origin || URL.parse(context.referer)?.origin;
		// Remember only the context Chromium used for media on this origin and player.
		// A full referrer (possibly containing a query) stays on its original request.
		if (initiator && (kind || /\.(ts|m4s|cmfv|cmfa|aac)$/i.test(url.pathname) ||
			/^(video|audio)\//i.test(mime))) {
			// A rendition or segment can use a different referrer policy from its master.
			current.requestContexts.delete(url.href);
			if (current.requestContexts.size >= 512) current.requestContexts.delete(current.requestContexts.keys().next().value);
			current.requestContexts.set(url.href, { initiator, context });
			const key = initiator + " " + url.origin;
			const scoped = {};
			if (context.origin === initiator) scoped.origin = context.origin;
			if (context.referer === initiator + "/") scoped.referer = context.referer;
			if (current.mediaContexts.size < 256) current.mediaContexts.set(key, scoped);
		}
		const format = /\.(mp4|webm|mov|mkv|avi|m4v)$/i.exec(url.pathname)?.[1]?.toUpperCase() ||
			mime.split(";")[0].split("/")[1]?.toUpperCase();
		if (!kind || current.sources.has(url.href) || current.sources.size >= 80 || /text\/html/i.test(mime)) return;
		const size = Number(headers.get("content-range")?.split("/")[1] || headers.get("content-length"));
		current.origins.add(url.origin);
		// A segment-like name is ambiguous until a video element selects it.
		const candidate = kind === "file" && /(?:^|\/)(init|chunk|segment|frag)[-_.\d]/i.test(url.pathname);
		const target = candidate ? current.candidates : current.sources;
		if (candidate && target.size >= 256) target.delete(target.keys().next().value);
		target.set(url.href, {
			id: randomUUID(), url: url.href, kind, format, size, context, initiator,
			host: url.hostname, frameId: details.frame?.frameTreeNodeId,
		});
		if (!candidate) updateCount();
	}

	async function snapshot({ url, cookies }) {
		const guest = getGuest(), page = current;
		if (!guest || guest.getURL() !== url) return null;
		const [elements, playlists, buffers] = await Promise.all([
			Promise.race([players(guest), new Promise(resolve => setTimeout(resolve, 750, []))]),
			cookies === true ? watcher?.snapshot() : undefined,
			Promise.race([bufferSources(guest).catch(() => []), new Promise(resolve => setTimeout(resolve, 750, []))]),
		]);
		if (page !== current || guest !== getGuest() || guest.isDestroyed()) return null;
		confirmPlayers(page, elements);
		const id = randomUUID();
		const sources = new Map();
		for (const item of page.sources.values()) {
			const player = elements.find(v => v.src === item.url) ||
				(page.sources.size === 1 && elements.length === 1 ? elements[0] : null);
			const title = clean(player?.title) || clean(guest.getTitle()) || item.host;
			sources.set(item.id, { ...item, title, thumb: player?.thumb, height: player?.height,
				duration: Number.isFinite(player?.duration) ? player.duration : undefined });
		}
		page.bufferCount = buffers.length;
		for (const buffer of buffers) {
			const key = randomUUID();
			const host = buffer.host || new URL(url).hostname;
			sources.set(key, { ...buffer, host, id: key, title: clean(guest.getTitle()) || host });
		}
		const attempt = {
			playlists,
			pageId: page.id, sources, mediaContexts: new Map(page.mediaContexts),
			requestContexts: new Map(page.requestContexts), origins: new Set(page.origins),
			cookies: cookies === true, created: Date.now(),
			playing: !!page.playing || elements.some(v => v.playing), controller: new AbortController() };
		attempts.set(id, attempt);
		return { id, playing: attempt.playing, count: sources.size };
	}

	function release(id) {
		attempts.get(id)?.controller.abort();
		if (attempts.delete(id)) send("mediaReleased", { id });
	}
	const timer = setInterval(() => {
		const running = new Set([...jobs.values()].map(job => job.attempt));
		for (const [id, attempt] of attempts) {
			if (!attempt.pinned && !running.has(attempt) && Date.now() - attempt.created > 3600000) release(id);
		}
	}, 60000);
	timer.unref();

	async function options(attempt) {
		const result = [];
		const children = new Set();
		for (const source of attempt.sources.values()) {
			attempt.controller.signal.throwIfAborted();
			if (children.has(source.url)) continue;
			const { id, title, kind, thumb, host, duration, height, size } = source;
			try {
				if (source.lost) {
					result.push({ id, title, kind, host, error: "bufferRestart" });
					continue;
				}
				if (kind === "file" || kind === "mse") source.list = [{ height, duration, audio: [] }];
				else if (!source.list) {
					const { text, base } = await manifest(getProfile(), attempt, source.url, attempt.controller.signal, source);
					source.list = await parseManifest(kind, text, base, attempt.controller.signal);
				}
				const follow = kind === "hls" && attempt.pageId === current.id;
				const preferredQuality = follow ? playback.lastPlayed(source.list) : -1;
				const choices = source.list.map(v => {
					if (v.url) children.add(v.url);
					for (const a of v.audio) if (a.url) children.add(a.url);
					for (const s of v.playlist?.segments || []) children.add(new URL(s.resolvedUri || s.uri, v.base).href);
					return { height: v.height, bandwidth: v.bandwidth, duration: v.duration,
						preferredAudio: follow ? playback.lastPlayed(v.audio) : -1, audio: v.audio.map(a => clean(a.name)) };
				});
				result.push({
					id, title, kind, format: source.format, host, thumb, duration,
					size: kind === "file" ? size : null, preferredQuality, choices,
				});
			} catch (error) {
				if (attempt.controller.signal.aborted) throw error;
				result.push({ id, title, kind, host, error: statusErrors.has(error.message) ? error.message : "errorFormat" });
			}
		}
		const visible = result.filter(item => !children.has(attempt.sources.get(item.id).url));
		for (const [id, source] of attempt.sources) {
			if (children.has(source.url)) attempt.sources.delete(id);
		}
		if (attempt.pageId === current.id) {
			for (const url of children) current.sources.delete(url);
			updateCount();
		}
		return visible;
	}

	async function cleanup(id) {
		const job = jobs.get(id);
		if (!job) return;
		jobs.delete(id);
		job.controller.abort();
		await job.pending?.catch(() => {});
		if (job.temp) await fs.rm(job.temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
	}

	async function clear() {
		reset();
		for (const id of attempts.keys()) release(id);
		await Promise.allSettled([...jobs.keys()].map(cleanup));
	}

	// An attempt owns the detected sources. Each job owns its transfer and temporary files.
	async function startJob(attempt, arg) {
		const { jobId } = arg;
		if (jobs.has(jobId) || !path.isAbsolute(arg.directory)) throw new Error("errorFormat");
		const source = attempt.sources.get(arg.sourceId);
		const variant = source?.list?.[arg.quality];
		if ((source?.kind === "mse" && !arg.follow) || !variant || !Number.isInteger(arg.quality) || !Number.isInteger(arg.audio) ||
			(arg.audio !== 0 && !variant.audio[arg.audio])) throw new Error("errorFormat");
		const job = { attempt, source, variant, audio: arg.audio, directory: arg.directory,
			title: source.title, template: arg.template, controller: new AbortController() };
		jobs.set(jobId, job);
		attempt.pinned = false;
		attempt.created = Date.now();
		const progress = data => send("mediaProgress", { jobId, ...data });
		const download = report => transfer(getProfile(), job, report);
		job.pending = arg.follow
			? playback.run(attempt.pageId === current.id ? getGuest() : null, job, progress, download)
			: download(progress);
		try { return await job.pending; }
		catch (error) {
			if (error.mediaFailure) error.mediaFailure.height = variant.height;
			await cleanup(jobId);
			throw error;
		}
	}

	async function request(action, arg) {
		const { id, jobId } = arg;
		try {
			if (action === "mediaSnapshot") return await snapshot(arg);
			if (action === "mediaAvailable") return attempts.has(id);
			if (action === "mediaCancel") return await cleanup(jobId);
			if (action === "mediaStop") {
				const job = jobs.get(jobId);
				if (job?.canSave) job.stop.abort();
				return;
			}
			if (action === "mediaRelease") return release(id);
			if (action === "mediaFinish") {
				const job = jobs.get(jobId);
				if (!job?.inputs) throw new Error("mediaExpired");
				try { return { path: await finish(job, arg.ext) }; }
				finally { await cleanup(jobId); }
			}
			const attempt = attempts.get(id);
			if (!attempt) throw new Error("mediaExpired");
			if (action === "mediaOptions") return await options(attempt);
			if (action === "mediaPin") {
				attempt.pinned = true;
				return;
			}
			if (action !== "mediaStart") throw new Error("errorFormat");
			return await startJob(attempt, arg);
		} catch (error) {
			const fileError = {
				ENOSPC: "errorDiskFull",
				EACCES: "errorPermission",
				EPERM: "errorPermission",
			}[error.code];
			const knownError = statusErrors.has(error.message) ||
				["bufferRestart", "browserBusy", "playbackStartError", "playbackMismatch"].includes(error.message);
			return {
				error: fileError || (knownError ? error.message : "errorInterrupted"),
				failure: error.mediaFailure,
			};
		}
	}
	return {
		request, reset, watch, stopWatching, observe, completed, rememberHeaders, clear,
		playing: playback.running,
		markPlaying,
	};
}

module.exports = { createMedia, classify };
