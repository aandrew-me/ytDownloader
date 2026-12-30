const fs = require("node:fs/promises");
const path = require("node:path");
const { setTimeout: delay } = require("node:timers/promises");

// Frame results are untrusted. Keep filenames, track order and file handles in main.
async function bufferSources(guest) {
	const frames = guest.mainFrame.framesInSubtree.slice(0, 24);
	const lists = await Promise.all(frames.map(async frame => {
		try {
			const list = await frame.executeJavaScript("window.__ytBuffers?.list()");
			if (!Array.isArray(list)) return [];
			return list.slice(0, 8).flatMap(({ id, duration, height, audio, lost, rewind }) => {
				if (typeof id !== "string" || id.length > 512 || !Number.isFinite(duration) ||
					duration <= 0 || !Number.isInteger(height) || height <= 0) return [];
				return [{ kind: "mse", playerId: id, duration, height, audio: !!audio, lost: !!lost, rewind: !!rewind,
					frameId: frame.frameTreeNodeId, host: URL.parse(frame.url)?.hostname }];
			});
		} catch { return []; }
	}));
	return lists.flat();
}

// A frame can disappear or stop responding mid-transfer. Never hold the
// download queue open waiting for page JavaScript after cancellation.
async function readAppend(evaluate, id, signal, stop) {
	let timeout, abort, finish;
	try {
		const deadline = new Promise((resolve, reject) => {
			finish = () => resolve(null);
			stop.addEventListener("abort", finish, { once: true });
			abort = () => reject(new Error("errorInterrupted"));
			signal.addEventListener("abort", abort, { once: true });
			timeout = setTimeout(() => reject(new Error("bufferRestart")), 10_000);
		});
		return await Promise.race([evaluate("window.__ytBuffers?.take(" + id + ")"), deadline]);
	} finally {
		clearTimeout(timeout);
		stop.removeEventListener("abort", finish);
		signal.removeEventListener("abort", abort);
	}
}

async function saveBuffers(job, evaluate, report) {
	const { source, controller: { signal } } = job;
	const id = JSON.stringify(source.playerId);
	const kinds = source.audio ? ["video", "audio"] : ["video"];
	const inputs = [];
	const ends = new Map(kinds.map(kind => [kind, 0]));
	const duration = () => Math.min(...ends.values());
	const total = source.duration;
	const tolerance = Math.min(0.12, total * 0.02);
	let endedShort = false;
	let bytes = 0, lastData = Date.now(), lastReport = 0;
	job.temp = await fs.mkdtemp(path.join(job.directory, ".yt-media-"));
	for (const kind of kinds) inputs.push(path.join(job.temp, kind));

	try {
		while (!job.stop.signal.aborted) {
			signal.throwIfAborted();
			const part = await readAppend(evaluate, id, signal, job.stop.signal);
			if (job.stop.signal.aborted) break;
			if (!part) throw new Error("bufferRestart");
			if (part.data) {
				const { data, end, kind } = part;
				if (!(data instanceof ArrayBuffer) || !data.byteLength || data.byteLength > 96 * 1024 * 1024 ||
					!ends.has(kind) || !Number.isFinite(end) || end < 0 || end > total + 5) throw new Error("errorFormat");
				await fs.appendFile(inputs[kinds.indexOf(kind)], new Uint8Array(data), { signal });
				bytes += data.byteLength;
				ends.set(kind, end);
				lastData = Date.now();
			} else {
				// Drain all queued appends, including audio within the rounding tolerance.
				const end = part.ended ? Math.max(...ends.values()) : duration();
				if (part.drained && duration() > 0 && (part.ended || end >= total - tolerance)) {
					endedShort = end < total - tolerance;
					break;
				}
				if ((part.drained && part.ended) || Date.now() - lastData > 30_000) throw new Error("bufferRestart");
				await delay(150, null, { signal });
			}
			job.canSave = duration() > 0;
			if (Date.now() - lastReport >= 200) {
				lastReport = Date.now();
				report({ bytes, seconds: duration(), total, percent: 100 * duration() / total, canSave: job.canSave });
			}
		}
		signal.throwIfAborted();
		job.inputs = inputs;
		const partial = job.stop.signal.aborted || endedShort;
		return { inputs, partial, duration: partial ? duration() : total };
	} finally {
		job.canSave = false;
		evaluate("void window.__ytBuffers?.close(" + id + ")").catch(() => {});
	}
}

module.exports = { bufferSources, saveBuffers };
