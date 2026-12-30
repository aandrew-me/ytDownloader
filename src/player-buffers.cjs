// Installed at document start in the guest page. This function has no Node
// access or IPC. The app pulls complete appends only for the selected player.
function observeBuffers() {
	if (!window.MediaSource || !window.SourceBuffer || window.__ytBuffers) return;
	const limit = 96 * 1024 * 1024;
	const sources = new Map();
	const tracks = new WeakMap();
	let queued = 0;

	function discard(state) {
		state.lost = true;
		for (const track of state.tracks) {
			for (const item of track.items) queued -= item.data.byteLength;
			clearLater(track);
			track.items.length = 0;
		}
	}

	// A resumed player can retain its original buffered island after a seek
	// to zero. Keep those fragments separate until the prefix reaches them.
	function clearLater(track) {
		for (const item of track.later) queued -= item.data.byteLength;
		track.later.length = 0;
	}

	function updateTrack(track, ranges) {
		const item = track.items.at(-1);
		const gap = 0.05; // Allow timestamp rounding between adjacent fragments.
		if (!ranges.length) {
			clearLater(track);
			item.end = 0;
			item.ready = true;
			return;
		}
		const start = ranges.start(0);
		if (track.end && start > track.end + gap) return discard(track.state);
		const end = ranges.end(ranges.length - 1);
		item.ready = true;
		item.end = end;
		if (!track.end && start > 0.5) {
			if (!track.later.length) track.resumeAt = start;
			track.later.push(track.items.pop());
			return;
		}

		// If seeking flushed the old buffer, the player will fetch it again.
		if (track.later.length && end < track.resumeAt - gap) clearLater(track);
		for (let i = 1; i < ranges.length; i++) {
			if (ranges.start(i) - ranges.end(i - 1) <= gap) continue;
			if (!track.later.length || Math.abs(ranges.start(i) - track.resumeAt) > gap) return discard(track.state);
			item.end = track.end = ranges.end(i - 1);
			return;
		}
		if (track.later.length) {
			item.end = track.resumeAt;
			track.items.push(...track.later);
			track.later.length = 0;
		}
		track.end = end;
	}

	const createURL = URL.createObjectURL;
	URL.createObjectURL = function (object) {
		const url = createURL.apply(this, arguments);
		if (object instanceof MediaSource && sources.size < 16) {
			const state = { id: crypto.randomUUID?.() || url, tracks: [], source: object };
			sources.set(url, state);
			object.addEventListener("sourceclose", () => {
				discard(state);
				sources.delete(url);
			}, { once: true });
			tracks.set(object, state);
		}
		return url;
	};

	const add = MediaSource.prototype.addSourceBuffer;
	MediaSource.prototype.addSourceBuffer = function (mime) {
		const buffer = add.apply(this, arguments);
		const state = tracks.get(this);
		if (!state) return buffer;
		const kind = String(mime).split("/")[0].toLowerCase();
		if (!["video", "audio"].includes(kind)) return buffer;
		if (state.tracks.some(track => track.kind === kind)) {
			discard(state);
			return buffer;
		}
		const track = { kind, items: [], later: [], state };
		state.tracks.push(track);
		tracks.set(buffer, track);
		for (const event of ["abort", "error"]) buffer.addEventListener(event, () => discard(state));
		buffer.addEventListener("update", () => {
			const item = track.items.at(-1);
			if (!item || item.ready) return;
			try {
				updateTrack(track, buffer.buffered);
			} catch { discard(state); }
		});
		return buffer;
	};

	const append = SourceBuffer.prototype.appendBuffer;
	SourceBuffer.prototype.appendBuffer = function (data) {
		const result = append.apply(this, arguments);
		const track = tracks.get(this);
		if (!track || track.state.lost) return result;
		try {
			const view = ArrayBuffer.isView(data)
				? new Uint8Array(data.buffer, data.byteOffset, data.byteLength) : new Uint8Array(data);
			if (queued + view.byteLength > limit || track.items.length + track.later.length >= 4096) discard(track.state);
			else if (view.length) {
				track.items.push({ data: view.slice() });
				queued += view.byteLength;
			}
		} catch { discard(track.state); }
		return result;
	};

	document.addEventListener("encrypted", e => {
		const state = sources.get(e.target.currentSrc);
		if (state) {
			state.encrypted = true;
			discard(state);
		}
	}, true);

	function player(id) {
		return [...document.querySelectorAll("video")].find(video =>
			!video.mediaKeys && sources.get(video.currentSrc)?.id === id);
	}

	window.__ytBuffers = {
		player,
		list() {
			const list = [];
			for (const state of sources.values()) {
				const video = player(state.id);
				if (state.encrypted || !video || !video.videoHeight || !Number.isFinite(video.duration) || video.duration <= 0 ||
					!state.tracks.some(t => t.kind === "video")) continue;
				list.push({ id: state.id, duration: video.duration, height: video.videoHeight,
					rewind: state.tracks.some(t => t.later.length && !t.end),
					audio: state.tracks.some(t => t.kind === "audio"), lost: !!state.lost });
			}
			return list;
		},
		take(id) {
			const video = player(id);
			const state = sources.get(video?.currentSrc);
			if (!state || state.lost || !Number.isFinite(video.duration)) return null;
			// Drain whichever track is furthest behind, so a partial save stays in sync.
			const next = state.tracks.filter(t => t.items[0]?.ready)
				.sort((a, b) => a.items[0].end - b.items[0].end)[0];
			if (!next) return {
				ended: state.source.readyState === "ended" || video.ended,
				drained: state.tracks.every(t => !t.items.length && !t.later.length),
			};
			const { data, end } = next.items.shift();
			queued -= data.byteLength;
			return { data: data.buffer, end, kind: next.kind };
		},
		close(id) {
			for (const state of sources.values()) if (state.id === id) discard(state);
		},
	};
}

if (process.type === "renderer") require("electron").contextBridge.executeInMainWorld({ func: observeBuffers });
else module.exports = { observeBuffers };
