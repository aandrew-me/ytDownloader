const fs = require("node:fs/promises");
const path = require("node:path");
const { setTimeout: delay } = require("node:timers/promises");
const { resolveTracks, refreshTrack } = require("./media-manifest.cjs");

const httpErrors = new Map([
	[401, "errorSignIn"],
	[403, "errorForbidden"],
	[404, "errorUnavailable"],
	[410, "mediaExpired"],
	[429, "errorRateLimit"],
]);
const statusErrors = new Set([...httpErrors.values(), "errorFormat"]);

// Electron strips Referer from fetch headers. Apply the observed context at
// Chromium's final send hook, scoped to one app request and its exact URL.
const pending = new Map();
const marker = "x-ytd-media-request";

function applyPlayerHeaders(details, done) {
	const headers = details.requestHeaders;
	const key = Object.keys(headers).find(k => k.toLowerCase() === marker);
	const entry = key && pending.get(headers[key]);
	if (entry) {
		delete headers[key];
		if (details.url === entry.url) {
			for (const [name, value] of Object.entries(entry.context)) {
				const existing = Object.keys(headers).find(k => k.toLowerCase() === name);
				headers[existing || name] = value;
			}
		}
	}
	done({ requestHeaders: headers });
}

function playerContext(attempt, source, target) {
	const observed = attempt.requestContexts?.get(target);
	if (observed && observed.initiator === source?.initiator) return observed.context;
	const origin = new URL(target).origin;
	if (source?.url && origin === new URL(source.url).origin) return source.context;
	return attempt.mediaContexts?.get(source?.initiator + " " + origin);
}

function validate(url, attempt) {
	const target = new URL(url);
	if (!["http:", "https:"].includes(target.protocol) || target.username || target.password ||
		!attempt.origins.has(target.origin)) throw new Error("errorFormat");
	return target.href;
}

// Only contact origins observed by this guest. Check redirects before following them.
async function receive(session, attempt, part, signal, consume) {
	for (let retry = 0; ; retry++) {
		const controller = new AbortController();
		// Limit stalled requests, not the total duration of a large download.
		const idle = setTimeout(() => controller.abort(), 30000);
		try {
			let url = part.url;
			const headers = {};
			const range = part.range;
			if (range) {
				if (!Number.isSafeInteger(range.offset) || range.offset < 0 ||
					!Number.isSafeInteger(range.length) || range.length < 1) throw new Error("errorFormat");
				headers.Range = "bytes=" + range.offset + "-" + (range.offset + range.length - 1);
			}
			for (let hop = 0; hop <= 5; hop++) {
				const target = validate(url, attempt);
				const source = part.source;
				const context = playerContext(attempt, source, target);
				const token = crypto.randomUUID();
				if (context?.referer || context?.origin) {
					pending.set(token, { url: target, context });
					headers[marker] = token;
				} else delete headers[marker];
				const response = await session.fetch(target, {
					credentials: attempt.cookies ? "include" : "omit",
					redirect: "manual", headers, cache: part.refresh ? "no-store" : "default", bypassCustomProtocolHandlers: true,
					signal: AbortSignal.any([signal, controller.signal]),
				}).finally(() => pending.delete(token));
				const { status } = response;
				if (status >= 300 && status < 400 && response.headers.has("location")) {
					await response.body?.cancel();
					url = new URL(response.headers.get("location"), url).href;
					continue;
				}
				if (httpErrors.has(status)) {
					const error = new Error(httpErrors.get(status));
					error.mediaFailure = {
						status, kind: source?.kind, playlist: !!part.playlist,
						position: part.position, total: part.total,
						retryAfter: response.headers.has("retry-after"),
					};
					const after = response.headers.get("retry-after");
					if (after) error.wait = /^\d+$/.test(after) ? Number(after) * 1000 : Date.parse(after) - Date.now();
					throw error;
				}
				if (status >= 500 || status === 408) throw new Error("errorInterrupted");
				if (status !== (range ? 206 : 200) || !response.body ||
					/text\/html/i.test(response.headers.get("content-type"))) throw new Error("errorFormat");
				const length = response.headers.has("content-encoding") ? 0 : Number(response.headers.get("content-length"));
				if (range && !response.headers.get("content-range")?.startsWith("bytes " + headers.Range.slice(6) + "/")) {
					throw new Error("errorFormat");
				}
				const body = response.body.pipeThrough(new TransformStream({
					transform(chunk, sink) {
						idle.refresh();
						sink.enqueue(chunk);
					},
				}));
				return await consume(body, range?.length || length, url);
			}
			throw new Error("errorFormat");
		} catch (error) {
			controller.abort();
			if (signal.aborted || retry >= 2 || statusErrors.has(error.message) ||
				["EPERM", "ENOSPC", "EACCES"].includes(error.code)) throw error;
			await delay(350 * 2 ** retry, null, { signal });
		} finally {
			clearTimeout(idle);
		}
	}
}

function manifest(session, attempt, url, signal, source, refresh = false) {
	// A player may receive a single-use playlist. Explicit refreshes still need fresh URLs.
	if (!refresh && attempt.cookies && attempt.origins.has(new URL(url).origin)) {
		const playlist = attempt.playlists?.get(url);
		if (playlist?.error) return Promise.reject(new Error(playlist.error));
		if (playlist) return Promise.resolve(playlist);
	}
	return receive(session, attempt, { url, source, refresh, playlist: true }, signal, async (body, length, base) => {
		const chunks = [];
		let size = 0;
		for await (const chunk of body) {
			size += chunk.length;
			if (size > 4 * 1024 * 1024) throw new Error("errorFormat");
			chunks.push(chunk);
		}
		if (length && length !== size) throw new Error("errorInterrupted");
		return { text: Buffer.concat(chunks).toString(), base };
	});
}

async function writePart(handle, offset, body, length, signal, report) {
	let n = 0;
	for await (const chunk of body) {
		signal.throwIfAborted();
		let pos = 0;
		while (pos < chunk.length) {
			const { bytesWritten } = await handle.write(chunk, pos, chunk.length - pos, offset + n);
			if (!bytesWritten) throw new Error("errorInterrupted");
			n += bytesWritten;
			pos += bytesWritten;
		}
		report?.(n, length);
	}
	if (!n || (length && length !== n)) throw new Error("errorInterrupted");
	return n;
}

// Keep separate audio and video close in time so a stop never needs future requests.
// Only commit the byte offset after a complete segment, including across retries.
async function transferPlayback(session, job, tracks, progress) {
	const { source, attempt, controller, stop } = job;
	const signal = AbortSignal.any([controller.signal, stop.signal]);
	const total = tracks.reduce((n, track) => n + track.length, 0);
	const streams = tracks.map((track, i) => ({
		track, file: path.join(job.temp, "track" + i), offset: 0, index: 0, time: 0,
	}));
	let done = 0, bytes = 0;
	const duration = () => Math.min(...streams.map(stream => stream.time));
	const position = () => ({ bytes, done, total, percent: 100 * done / total, canSave: job.canSave });
	try {
		for (const stream of streams) stream.handle = await fs.open(stream.file, "wx");
		progress(position());
		while (done < total) {
			// Advance the track with the least playable time first.
			const remaining = streams.filter(stream => stream.index < stream.track.length);
			const [stream] = remaining.sort((a, b) => a.time - b.time);
			const part = stream.track[stream.index];
			const url = await job.waitForPlayback(part, position());
			const written = await receive(session, attempt, { ...part, url, source, position: done + 1, total },
				signal, (body, length) => writePart(stream.handle, stream.offset, body, length, signal));
			stream.offset += written;
			stream.index++;
			stream.time += part.duration || 0;
			bytes += written;
			done++;
			job.canSave = duration() > 0 && done < total;
			progress(position());
		}
	} catch (error) {
		if (!stop.signal.aborted || controller.signal.aborted || !job.canSave) throw error;
	} finally {
		job.canSave = false;
		await Promise.all(streams.map(async stream => {
			if (!stream.handle) return;
			try { await stream.handle.truncate(stream.offset); }
			finally { await stream.handle.close(); }
		}));
	}
	controller.signal.throwIfAborted();
	const partial = done < total;
	job.inputs = streams.map(s => s.file);
	return { inputs: job.inputs, direct: false, partial, duration: partial ? duration() : job.variant.duration };
}

async function transfer(session, job, progress) {
	const { attempt, source, variant, audio, directory, controller } = job;
	const { signal } = controller;
	const direct = source.kind === "file";
	const tracks = direct ? [[{ url: source.url }]] : await resolveTracks(variant, audio,
		url => manifest(session, attempt, url, signal, source));
	await job.beginPlayback?.(tracks);
	job.temp = await fs.mkdtemp(path.join(directory, ".yt-media-"));
	if (job.waitForPlayback) return transferPlayback(session, job, tracks, progress);

	const total = tracks.reduce((count, track) => count + track.length, 0);
	const inputs = [];
	let done = 0, bytes = 0, lastReport = 0;
	let cooldownUsed = false;

	function reportChunk(written, length) {
		const now = Date.now();
		if (now - lastReport <= 150) return;
		lastReport = now;
		const fraction = length ? written / length : 0;
		progress({ bytes: bytes + written, percent: 100 * (done + fraction) / total });
	}

	// Allow one cooldown per job and one playlist refresh per track.
	async function recoverTrack(error, index, track, i, refreshed) {
		if (source.kind !== "hls" || signal.aborted) throw error;
		const throttled = error.message === "errorRateLimit" ||
			(error.message === "errorForbidden" && done > 0 && error.wait != null);
		if (throttled && !cooldownUsed) {
			const wait = Math.max(1000, error.wait ?? 15000);
			if (!Number.isFinite(wait) || wait > 120000) throw error;
			cooldownUsed = true;
			progress({ bytes, percent: 100 * done / total, retrySeconds: Math.ceil(wait / 1000) });
			await delay(wait, null, { signal });
		} else {
			if (refreshed || !["errorForbidden", "mediaExpired", "errorUnavailable"].includes(error.message)) throw error;
			const next = await refreshTrack(variant, audio, index, track,
				url => manifest(session, attempt, url, signal, source, true));
			if (next[i].url === track[i].url) throw error;
			return next;
		}
		return track;
	}

	async function downloadTrack(index, track, handle) {
		let offset = 0;
		let refreshed = false;
		for (let i = 0; i < track.length; i++) {
			signal.throwIfAborted();
			const location = direct ? {} : { position: done + 1, total };
			const consume = (body, length) => writePart(handle, offset, body, length, signal, reportChunk);
			const download = part => receive(session, attempt, { ...part, ...location, source }, signal, consume);
			let written;
			try {
				written = await download(track[i]);
			} catch (error) {
				const next = await recoverTrack(error, index, track, i, refreshed);
				if (next !== track) refreshed = true;
				track = next;
				written = await download(track[i]);
			}
			bytes += written;
			offset += written;
			done++;
		}
		await handle.truncate(offset);
	}

	for (const [index, track] of tracks.entries()) {
		const file = path.join(job.temp, "track" + index);
		inputs.push(file);
		const handle = await fs.open(file, "wx");
		try {
			await downloadTrack(index, track, handle);
		} finally {
			await handle.close();
		}
	}
	signal.throwIfAborted();
	job.inputs = inputs;
	return { inputs, direct, duration: variant.duration };
}

async function finish(job, ext) {
	if (!["mp4", "webm", "mov", "mkv", "avi", "m4v"].includes(ext)) throw new Error("errorFormat");
	const file = job.source.kind === "file" ? job.inputs[0] : path.join(job.temp, "output." + ext);
	const values = { title: job.title, ext, height: job.variant.height, channel: job.source.host,
		uploader: job.source.host, resolution: job.variant.height && job.variant.height + "p" };
	const name = (job.template || "%(title)s").replace(/%\(([^)]+)\)s/g, (_, key) => values[key] || "NA");
	const stem = name.toLowerCase().endsWith("." + ext) ? name.slice(0, -ext.length - 1) : name;
	const title = stem.replace(/[<>:"/\\|?*\x00-\x1f]/g, "_").slice(0, 130)
		.replace(/[. ]+$/, "").replace(/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i, "_$&") || "video";
	for (let i = 0; i < 1000; i++) {
		job.controller.signal.throwIfAborted();
		const destination = path.join(job.directory, title + (i ? " (" + i + ")" : "") + "." + ext);
		try {
			await fs.link(file, destination);
			return destination;
		} catch (e) {
			if (e.code === "EEXIST") continue;
			if (!["ENOTSUP", "EPERM", "ENOSYS", "EOPNOTSUPP"].includes(e.code)) throw e;
			try {
				await fs.copyFile(file, destination, fs.constants.COPYFILE_EXCL);
				return destination;
			} catch (copyError) {
				if (copyError.code !== "EEXIST") throw copyError;
			}
		}
	}
	throw new Error("errorPermission");
}

module.exports = { statusErrors, applyPlayerHeaders, manifest, transfer, finish };
