// Runs in the video's frame. No application APIs or signed media URLs enter the page.
async function startPlayback(firstMissing, playerId, sessionId) {
	const videos = [...document.querySelectorAll("video")].filter(v => v.currentSrc || v.src || v.srcObject);
	const playing = videos.filter(v => !v.paused && !v.ended);
	const selected = playing.length === 1 ? playing[0] : videos.length === 1 ? videos[0] : null;
	const video = playerId ? window.__ytBuffers?.player(playerId) : selected;
	if (!video || video.mediaKeys) return 0;
	const previous = { muted: video.muted, rate: video.playbackRate, paused: video.paused, time: video.currentTime };
	const rewind = firstMissing !== null && previous.time > firstMissing;
	// Some players apply a saved position on play or ratechange. Correct
	// one unexpected forward seek during startup only.
	const start = rewind ? firstMissing : previous.time;
	const started = performance.now();
	function guardStart() {
		const elapsed = (performance.now() - started) / 1000;
		if (elapsed > 3 || video.currentTime > start + elapsed * video.playbackRate + 2) {
			video.removeEventListener("seeking", guardStart);
			if (elapsed <= 3) video.currentTime = start;
		}
	}
	if (playerId) video.addEventListener("seeking", guardStart);
	window.__ytRestorePlayback = id => {
		if (id !== sessionId) return;
		video.removeEventListener("seeking", guardStart);
		delete window.__ytRestorePlayback;
		if (previous.paused) video.pause();
		video.playbackRate = previous.rate;
		if (!playerId) video.muted = previous.muted;
		if (rewind && previous.paused) video.currentTime = previous.time;
	};
	// Browser audio is muted independently. Leave the MSE player's volume alone.
	if (!playerId) video.muted = true;
	if (rewind) video.currentTime = firstMissing;
	for (const speed of [20, 16, 12, 8, 4, 2, 1]) {
		try {
			video.playbackRate = speed;
			if (video.playbackRate === speed) break;
		} catch { /* Chromium rejects unsupported rates. */ }
	}
	await video.play();
	return video.paused ? 0 : video.playbackRate;
}

function receivedPart(received, { url, range }) {
	const full = received.get(url);
	if (!range) return full;
	const exact = received.get(url + " " + range.offset + "-" + (range.offset + range.length - 1));
	return exact && (!full || exact.order > full.order) ? exact : full;
}

// A seek or a quality change can leave holes before the current playhead.
// Replay from the earliest missing point across both video and audio.
function firstMissingTime(tracks, received) {
	let earliest = Infinity;
	for (const track of tracks) {
		let time = 0;
		for (const part of track) {
			if (!receivedPart(received, part)) {
				earliest = Math.min(earliest, time);
				break;
			}
			time += part.duration || 0;
		}
	}
	return Number.isFinite(earliest) ? earliest : null;
}

// Keep the playback start deadline separate from the per-segment timeout.
const START_TIMEOUT_MS = 15_000;
const RESTORE_TIMEOUT_MS = 1_000;
const WAIT_NOTICE_MS = 3_000;
const SEGMENT_TIMEOUT_MS = 30_000;
const MAX_RECEIVED_URLS = 12_000;

async function beginPlayback(evaluate, time, signal, sessionId, playerId) {
	signal.throwIfAborted();
	let timeout, abort;
	try {
		// play() may stay pending while buffering. Cancellation must still restore the player.
		const limit = new Promise((_, reject) => {
			abort = () => reject(new Error("errorInterrupted"));
			signal.addEventListener("abort", abort, { once: true });
			timeout = setTimeout(() => reject(new Error("playbackStartError")), START_TIMEOUT_MS);
		});
		const script = "(" + startPlayback.toString() + ")(" + time + "," + JSON.stringify(playerId) + "," + sessionId + ")";
		const rate = await Promise.race([evaluate(script, true), limit]);
		if (!Number.isFinite(rate) || rate <= 0 || rate > 20) throw new Error("playbackStartError");
		return rate;
	} catch {
		throw new Error(signal.aborted ? "errorInterrupted" : "playbackStartError");
	} finally {
		clearTimeout(timeout);
		signal.removeEventListener("abort", abort);
	}
}

// Transfers consume one part at a time, so only one URL can be pending.
function waitForSegment(state, received, part, signal, onWaiting) {
	return new Promise((resolve, reject) => {
		const notice = setTimeout(onWaiting, WAIT_NOTICE_MS);
		const timeout = setTimeout(() => finish(new Error("playbackMismatch")), SEGMENT_TIMEOUT_MS);
		const abort = () => finish(new Error("errorInterrupted"));

		function finish(error) {
			clearTimeout(notice);
			clearTimeout(timeout);
			signal.removeEventListener("abort", abort);
			state.notify = null;
			if (error) reject(error);
			else resolve();
		}

		state.notify = url => {
			if (url === part.url && receivedPart(received, part)) finish();
		};
		signal.addEventListener("abort", abort, { once: true });
	});
}

function createPlayback(syncAudio = () => {}) {
	const received = new Map();
	let order = 0;
	let session = 0;
	let active;
	function completed(details, original, pageId, observed) {
		if (![200, 206].includes(details.statusCode) || details.method !== "GET") return;
		if (!["xhr", "media", "other"].includes(details.resourceType)) return;
		let suffix = "";
		if (details.statusCode === 206) {
			const header = Object.entries(details.responseHeaders || {}).find(([name]) => name.toLowerCase() === "content-range");
			const match = /^bytes (\d+-\d+)\/(?:\d+|\*)$/i.exec(header?.[1]?.[0]);
			if (!match) return;
			suffix = " " + match[1];
		}
		const attempt = active?.attempt;
		if (observed && attempt && attempt.pageId === pageId && active.initiator === observed.initiator) {
			const contexts = attempt.requestContexts;
			contexts.delete(details.url);
			if (contexts.size >= 512) contexts.delete(contexts.keys().next().value);
			contexts.set(details.url, observed);
		}
		const entry = { order: ++order, url: details.url };
		for (const url of original && original !== details.url ? [original, details.url] : [details.url]) {
			const key = url + suffix;
			received.delete(key);
			if (received.size >= MAX_RECEIVED_URLS) received.delete(received.keys().next().value);
			received.set(key, entry);
			active?.notify?.(url);
		}
	}

	function lastPlayed(choices) {
		let latest = 0, index = -1;
		choices.forEach((choice, i) => {
			const seen = received.get(choice.url)?.order;
			if (seen > latest) {
				latest = seen;
				index = i;
			}
		});
		return index;
	}

	function reset() {
		received.clear();
		active?.controller.abort();
	}

	async function run(guest, job, send, transfer) {
		if (active) throw new Error("browserBusy");
		const buffered = job.source.kind === "mse";
		if (!guest || (!buffered && job.source.kind !== "hls")) throw new Error("playbackStartError");
		const frame = guest.mainFrame.framesInSubtree.find(f => f.frameTreeNodeId === job.source.frameId);
		if (!frame) throw new Error("playbackStartError");
		const { controller } = job;
		// Stop keeps complete segments. Cancelling via controller discards the entire job.
		job.stop = new AbortController();
		const signal = AbortSignal.any([controller.signal, job.stop.signal]);
		const sessionId = ++session;
		const state = { controller, attempt: job.attempt, initiator: job.source.initiator };
		active = state;
		syncAudio();
		const evaluate = (code, gesture = false) => !buffered && frame === guest.mainFrame
			? guest.executeJavaScriptInIsolatedWorld(1002, [{ code }], gesture)
			: frame.executeJavaScript(code, gesture);
		let rate;
		try {
			if (buffered) {
				rate = await beginPlayback(evaluate, job.source.rewind ? 0 : null, signal, sessionId, job.source.playerId);
				return await require("./media-buffers.cjs").saveBuffers(job, evaluate, data => send({ ...data, rate }));
			}
			job.beginPlayback = async tracks => {
				const time = firstMissingTime(tracks, received);
				rate = await beginPlayback(evaluate, time, signal, sessionId);
			};
			job.waitForPlayback = async (part, position) => {
				signal.throwIfAborted();
				if (!receivedPart(received, part)) {
					await waitForSegment(state, received, part, signal, () => send({ ...position, rate, waiting: true }));
				}
				// Only extend the origin list after the guest actually received this segment.
				signal.throwIfAborted();
				const finalUrl = receivedPart(received, part).url;
				job.attempt.origins.add(new URL(finalUrl).origin);
				return finalUrl;
			};
			return await transfer(data => send({ ...data, rate }));
		} finally {
			let timer;
			try {
				if (!guest.isDestroyed() && !frame.detached) {
					await Promise.race([
						evaluate("void window.__ytRestorePlayback?.(" + sessionId + ")"),
						new Promise(resolve => { timer = setTimeout(resolve, RESTORE_TIMEOUT_MS); }),
					]);
				}
			} catch { /* The player has navigated away. */ }
			clearTimeout(timer);
			active = null;
			syncAudio();
		}
	}
	return { completed, reset, lastPlayed, run, running: () => !!active };
}

module.exports = { createPlayback };
