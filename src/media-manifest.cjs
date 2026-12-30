const { Worker, parentPort, workerData } = require("node:worker_threads");

function unsupported() {
	throw new Error("errorFormat");
}

function hls(text) {
	if (!text.trimStart().startsWith("#EXTM3U") ||
		/^#EXT-X-(?:SESSION-KEY|KEY|GAP|I-FRAMES-ONLY|DISCONTINUITY)(?:[:,]|$)/m.test(text)) unsupported();
	const { Parser } = require("m3u8-parser");
	const parser = new Parser();
	parser.push(text);
	parser.end();
	return parser.manifest;
}

function tracks(playlist, base) {
	if (!playlist.endList || !playlist.segments?.length || playlist.segments.length > 100000) unsupported();
	const parts = [];
	let map;
	const part = item => ({
		url: new URL(item.resolvedUri || item.uri, base).href,
		range: item.byterange,
	});
	for (const [index, segment] of playlist.segments.entries()) {
		if (segment.key || segment.gap || segment.discontinuity || !segment.uri) unsupported();
		if (segment.map) {
			const init = part(segment.map);
			if (!map) parts.push(init);
			else if (JSON.stringify(map) !== JSON.stringify(init)) unsupported();
			map = init;
		}
		parts.push({ ...part(segment), sequence: (playlist.mediaSequence || 0) + index, duration: segment.duration });
	}
	return parts;
}

function variants(kind, text, base) {
	const dash = kind === "dash";
	if (dash && (!/<MPD\b/.test(text) || /ContentProtection|<!DOCTYPE|type\s*=\s*['"]dynamic|<SegmentBase\b/i.test(text) ||
		(text.match(/<Period\b/g) || []).length !== 1)) unsupported();
	const root = dash ? require("mpd-parser").parse(text, { manifestUri: base }) : hls(text);
	const list = root.playlists || [root];
	if (!list.length || list.length > 200) unsupported();
	return list.map(p => {
		const attrs = p.attributes || {};
		const group = root.mediaGroups?.AUDIO?.[attrs.AUDIO] || {};
		const audio = Object.entries(group).flatMap(([name, entry]) =>
			(entry.playlists?.length ? entry.playlists : [entry]).map(track => ({
				name: (entry.language || name).slice(0, 60),
				default: entry.default,
				playlist: dash ? track : undefined,
				url: !dash && track.uri ? new URL(track.uri, base).href : undefined,
			}))).sort((a, b) => Number(!!b.default) - Number(!!a.default));
		const height = attrs.RESOLUTION?.height;
		const bandwidth = attrs.BANDWIDTH;
		const duration = root.duration || p.segments?.reduce((sum, s) => sum + s.duration, 0);
		return {
			height, bandwidth, duration, audio,
			url: !dash && p.uri ? new URL(p.uri, base).href : undefined,
			playlist: dash || p === root ? p : undefined,
			base,
		};
	}).sort((a, b) => (b.height || 0) - (a.height || 0) || b.bandwidth - a.bandwidth);
}

async function resolveTracks(variant, audioIndex, load) {
	async function resolve(track) {
		if (track.playlist) return tracks(track.playlist, variant.base);
		const { text, base } = await load(track.url);
		return tracks(hls(text), base);
	}
	const audio = variant.audio[audioIndex];
	const video = await resolve(variant);
	return audio?.url || audio?.playlist ? [video, await resolve(audio)] : [video];
}

// DASH timelines can expand to many segments. Keep untrusted parsing off the UI thread.
if (parentPort && workerData?.mediaManifest) {
	const { kind, text, base } = workerData;
	try {
		const list = variants(kind, text, base);
		if (list.some(v => v.playlist && (!v.playlist.endList || !v.playlist.segments?.length))) unsupported();
		parentPort.postMessage(list);
	} catch {
		parentPort.postMessage(null);
	}
}

function parseManifest(kind, text, base, signal) {
	signal.throwIfAborted();
	return new Promise((resolve, reject) => {
		const worker = new Worker(__filename, {
			workerData: { mediaManifest: true, kind, text, base },
			resourceLimits: { maxOldGenerationSizeMb: 128 },
		});
		const stop = () => {
			void worker.terminate();
			reject(new Error("errorFormat"));
		};
		const timer = setTimeout(stop, 8000);
		signal.addEventListener("abort", stop, { once: true });
		worker.once("message", list => list ? resolve(list) : stop());
		worker.once("error", stop);
		worker.once("exit", () => {
			clearTimeout(timer);
			signal.removeEventListener("abort", stop);
			reject(new Error("errorFormat"));
		});
	});
}

// A renewed playlist may replace signed URLs, but it must describe the same VOD.
async function refreshTrack(variant, audioIndex, index, original, load) {
	const selected = index === 0 ? variant : variant.audio[audioIndex];
	const { text, base } = await load(selected.url || variant.base);
	const next = tracks(hls(text), base);
	if (next.length !== original.length || next.some((part, i) => {
		const previous = original[i];
		return part.sequence !== previous.sequence || part.duration !== previous.duration ||
			part.range?.offset !== previous.range?.offset || part.range?.length !== previous.range?.length;
	})) unsupported();
	return next;
}

module.exports = { variants, resolveTracks, refreshTrack, parseManifest };
