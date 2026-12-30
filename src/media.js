import { formatBytes, formatTime, getFfmpegPath, getFfprobePath } from "./utils.js";

const ipc = window.electronAPI.ipcRenderer;
const request = (action, arg) => ipc.invoke("browser", action, arg);
const $ = id => document.getElementById(id);
const label = key => window.i18n.__(key).split("\n")[0];

export function shouldOfferMedia(attempt, key) {
	return !!attempt && (["errorUnsupported", "errorExtractor", "errorFormat", "errorYouTubeFormats"].includes(key)
		|| (key === "errorForbidden" && attempt.playing));
}

function element(tag, text) {
	const node = document.createElement(tag);
	if (text) node.textContent = text;
	return node;
}

function mediaRow(source, choose) {
	const row = element("article");
	const preview = element("div");
	preview.className = "mediaThumb";
	if (source.thumb) {
		const image = element("img");
		image.alt = "";
		image.src = source.thumb;
		preview.append(image);
	}
	const body = element("div");
	body.append(element("strong", source.title));
	const info = element("small");
	body.append(info);
	row.append(preview, body);
	const kind = source.kind === "file" ? source.format || label("video") : source.kind.toUpperCase();
	preview.append(element("span", kind));
	const controls = element("div");
	controls.className = "mediaControls";
	const quality = element("select");
	const audio = element("select");
	quality.setAttribute("aria-label", label("quality"));
	audio.setAttribute("aria-label", label("audioTrack"));
	const buffered = source.kind === "mse";
	const button = element("button", label(buffered ? "saveAsPlayed" : "download"));
	if (buffered) button.setAttribute("aria-describedby", "mediaHint");
	button.className = "btn greenBtn";
	controls.append(quality, audio);
	const actions = element("div");
	actions.className = "mediaButtons";
	if (source.kind === "hls") {
		const follow = element("button", label("saveAsPlayed"));
		follow.className = "btn secondary-btn";
		follow.setAttribute("aria-describedby", "mediaHint");
		follow.onclick = () => choose(source, quality.selectedIndex, Math.max(0, audio.selectedIndex), true);
		actions.append(follow);
	}
	actions.append(button);
	controls.append(actions);
	row.append(controls);
	const choices = source.choices;
	choices.forEach((v, index) => {
		const bitrate = v.bandwidth ? Math.round(v.bandwidth / 1000) + " kb/s" : "";
		const description = [v.height && v.height + "p", bitrate].filter(Boolean).join(" · ");
		quality.add(new Option(description || label("quality") + " " + (index + 1)));
	});
	if (source.preferredQuality >= 0) quality.selectedIndex = source.preferredQuality;
	quality.hidden = choices.length < 2;
	quality.onchange = () => {
		const v = choices[quality.selectedIndex];
		audio.replaceChildren();
		v.audio.forEach(name => audio.add(new Option(name)));
		if (v.preferredAudio >= 0) audio.selectedIndex = v.preferredAudio;
		audio.hidden = v.audio.length < 2;
		row.classList.toggle("mediaCompact", quality.hidden && audio.hidden && source.kind !== "hls");
		const duration = v.duration || source.duration;
		const size = source.size ? formatBytes(source.size) :
			(duration && v.bandwidth ? "≈ " + formatBytes(duration * v.bandwidth / 8) : "");
		info.textContent = [source.host, duration && formatTime(duration),
			quality.hidden && v.height && v.height + "p", size,
			v.audio.length === 1 && v.audio[0] !== "und" && v.audio[0]].filter(Boolean).join(" · ");
	};
	quality.onchange();
	button.onclick = () => choose(source, quality.selectedIndex, Math.max(0, audio.selectedIndex), buffered);
	return row;
}

export function setupPicker(enqueue, restore) {
	const dialog = $("mediaPicker");
	const list = $("mediaList");
	let active;
	// dialog.close() clears dialog.open before the close handler runs.
	let busy = false;
	ipc.on("mediaChanged", (_, { count }) => {
		$("mediaCount").textContent = count ? String(count) : "";
		if (count && $("browserMessage").textContent === label("mediaPlay")) $("browserMessage").textContent = "";
	});
	$("mediaClose").onclick = () => dialog.close();
	dialog.onclose = () => {
		if (active) request("mediaRelease", active);
		active = null;
		busy = false;
		list.replaceChildren();
		restore();
	};
	return attempt => {
		if (busy || dialog.open) return false;
		window.switchView("view-browser");
		if (!attempt?.count) {
			$("browserMessage").textContent = label("mediaPlay");
			if (attempt) request("mediaRelease", attempt);
			return true;
		}
		active = attempt;
		busy = true;
		$("mediaHint").hidden = true;
		list.textContent = label("processing");
		dialog.showModal();
		request("hide");
		void loadOptions(attempt);
		return true;
	};

	async function loadOptions(attempt) {
		const result = await request("mediaOptions", attempt).catch(() => ({ error: "errorInterrupted" }));
		if (active !== attempt || !dialog.open) return;
		const sources = Array.isArray(result) ? result.filter(source => !source.error && source.choices?.length) : [];
		if (!sources.length) {
			list.textContent = label(result?.error || "errorFormat");
			return;
		}
		$("mediaHint").hidden = !sources.some(source => ["hls", "mse"].includes(source.kind));
		list.replaceChildren(...sources.map(source => mediaRow(source, (item, quality, audio, follow = false) => {
			request("mediaPin", attempt);
			active = null;
			dialog.close();
			if (!follow) window.switchView("view-home");
			enqueue({
				type: "video", title: item.title, channel: item.host, url: attempt.pageUrl,
				duration: item.choices[quality].duration || item.duration || 0,
				media: { id: attempt.id, sourceId: item.id, quality, audio, follow },
			});
		})));
	}
}

function execute(command, args, signal) {
	signal.throwIfAborted();
	if (!command) throw new Error("errorMissingFfmpeg");
	return new Promise((resolve, reject) => {
		const proc = window.electronAPI.spawn(command, args, { windowsHide: true });
		const stop = () => proc.kill();
		signal.addEventListener("abort", stop, { once: true });
		let output = "";
		proc.stdout.on("data", data => output += data);
		proc.stderr.on("data", () => {});
		proc.on("error", () => reject(new Error("errorMissingFfmpeg")));
		proc.on("close", code => {
			signal.removeEventListener("abort", stop);
			if (code === 0) resolve(output);
			else reject(new Error("errorFormat"));
		});
	});
}

// Never let a downloaded playlist cause FFmpeg to open another URL.
const local = ["-protocol_whitelist", "file", "-format_whitelist", "mov,matroska,webm,mpegts,avi,aac,mp3,flv,ogg"];
async function probe(file, signal) {
	const output = await execute(getFfprobePath(), ["-v", "error", ...local,
		"-show_entries", "stream=codec_type,codec_name:format=duration,format_name", "-of", "json", file], signal);
	return JSON.parse(output);
}

async function prepare({ inputs, direct, duration, partial }, signal) {
	const video = await probe(inputs[0], signal);
	const videoCodec = video.streams.find(s => s.codec_type === "video")?.codec_name;
	if (!videoCodec) throw new Error("errorFormat");
	const audio = inputs.length > 1 ? await probe(inputs[1], signal) : video;
	const audioCodec = audio.streams.find(s => s.codec_type === "audio")?.codec_name;
	if (inputs.length > 1 && !audioCodec) throw new Error("errorFormat");
	const format = video.format.format_name;
	if (direct && !["mov", "matroska", "avi"].some(type => format.includes(type))) throw new Error("errorFormat");
	if (direct && format.includes("mov")) return "mp4";
	if (direct && format.includes("matroska")) return ["vp8", "vp9", "av1"].includes(videoCodec) &&
		(!audioCodec || ["opus", "vorbis"].includes(audioCodec)) ? "webm" : "mkv";
	if (direct && format === "avi") return "avi";
	const ext = ["h264", "hevc", "av1", "mpeg4"].includes(videoCodec) &&
		(!audioCodec || ["aac", "mp3", "ac3", "eac3"].includes(audioCodec)) ? "mp4" : "mkv";
	const output = window.electronAPI.path.join(window.electronAPI.path.dirname(inputs[0]), "output." + ext);
	// A partial save ends where both tracks have complete media.
	const limit = partial && inputs.length > 1 ? ["-t", String(duration)] : [];
	const audioMap = inputs.length > 1 ? "1:a:0" : "0:a:0?";
	await execute(getFfmpegPath(), [
		"-nostdin", "-v", "error", "-xerror",
		...inputs.flatMap(file => [...local, "-i", file]),
		"-map", "0:v:0", "-map", audioMap, ...limit, "-c", "copy", output,
	], signal);
	const result = await probe(output, signal);
	if (!result.streams.some(s => s.codec_type === "video") ||
		(audioCodec && !result.streams.some(s => s.codec_type === "audio")) ||
		(duration && Math.abs(Number(result.format.duration) - duration) > Math.max(2, duration * .05))) {
		throw new Error("errorInterrupted");
	}
	return ext;
}

const mediaErrorKeys = new Set([
	"bufferRestart", "playbackStartError", "playbackMismatch", "browserBusy", "errorRateLimit",
	"errorForbidden", "errorSignIn", "errorUnavailable", "mediaExpired", "errorFormat",
	"errorInterrupted", "errorDiskFull", "errorPermission", "errorMissingFfmpeg",
]);

export function explainMediaError(error) {
	const key = error.message;
	if (!mediaErrorKeys.has(key)) return null;
	const detail = [window.i18n.__(key), error.mediaDetail].filter(Boolean).join("\n");
	return { key, title: label(key), detail };
}

function transferError({ error, failure }) {
	const result = new Error(error);
	if (!failure) return result;

	const { kind, playlist, position, total, height, status, retryAfter } = failure;
	const type = kind === "file" ? label("video") : kind.toUpperCase();
	const segment = total ? position + " / " + total : "";
	result.mediaDetail = [
		type, playlist ? label("tagPlaylist") : segment, height && height + "p",
		"HTTP " + status, retryAfter && "Retry-After",
	].filter(Boolean).join(" · ");
	return result;
}

function showPlaybackProgress(data) {
	const stop = $("mediaStop");
	stop.hidden = false;
	stop.disabled = !data.canSave;
	const bar = $("mediaProgress");
	bar.hidden = false;
	bar.value = data.percent;

	const percent = data.percent > 0 && data.percent < 1 ? "<1%" : Math.floor(data.percent) + "%";
	const status = label(data.waiting ? "playbackWaiting" : "fastPlayback");
	const position = data.seconds == null ? data.done + " / " + data.total
		: formatTime(data.seconds) + " / " + formatTime(data.total);
	const rate = data.rate + "×";
	if ($("browserMessage").textContent !== status) $("browserMessage").textContent = status;
	$("mediaRate").textContent = rate;
	$("mediaPosition").textContent = position;
	$("mediaPercent").textContent = percent;
	return [status, rate, position, percent].join(" · ");
}

export async function downloadMedia(job, signal, progress) {
	const jobId = crypto.randomUUID();
	let message = "";
	const stop = $("mediaStop");
	let stopping = false;
	if (job.media.follow) {
		if (stop.onclick) throw new Error("browserBusy");
		$("browserMessage").textContent = label("processing");
		stop.disabled = true;
		stop.onclick = () => {
			stopping = true;
			stop.disabled = true;
			$("mediaProgress").hidden = true;
			$("browserMessage").textContent = label("processing");
			request("mediaStop", { jobId });
		};
	}
	const cancel = () => request("mediaCancel", { jobId });
	const listener = ipc.on("mediaProgress", (_, data) => {
		if (data.jobId !== jobId) return;
		let statusText;
		if (job.media.follow && data.rate && !stopping) statusText = showPlaybackProgress(data);
		progress({
			percent: data.percent,
			currentSpeed: formatBytes(data.bytes),
			statusText: data.retrySeconds ? label("retry") + " · " + data.retrySeconds + " s" : statusText,
		});
	});
	signal.addEventListener("abort", cancel, { once: true });
	try {
		const ready = await request("mediaStart", { ...job.media, jobId, directory: job.directory, template: job.template });
		if (ready.error) throw transferError(ready);

		progress({ percent: 100 });
		if (job.media.follow) {
			stop.hidden = true;
			$("mediaProgress").hidden = true;
			$("browserMessage").textContent = label("processing");
			if (ready.partial) job.duration = ready.duration;
		}
		const ext = await prepare(ready, signal);
		signal.throwIfAborted();
		const result = await request("mediaFinish", { jobId, ext });
		if (result.error) throw new Error(result.error);
		await request("mediaRelease", job.media);
		if (ready.partial) message = label("fileSaved") + " · " + formatTime(ready.duration);
		return result.path;
	} catch (error) {
		if (job.media.follow && !signal.aborted) {
			message = label(error.message);
		}
		throw error;
	} finally {
		if (job.media.follow) {
			stop.hidden = true;
			stop.onclick = null;
			$("mediaProgress").hidden = true;
			$("browserMessage").textContent = message;
		}
		signal.removeEventListener("abort", cancel);
		ipc.removeListener("mediaProgress", listener);
		await cancel();
	}
}
