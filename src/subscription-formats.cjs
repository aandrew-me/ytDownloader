const VIDEO_FORMATS = ["auto", "mp4", "mkv", "webm"];
const AUDIO_FORMATS = ["m4a", "mp3", "opus", "flac", "wav"];
const RESOLUTIONS = ["best", "144", "240", "360", "480", "720", "1080", "1440", "2160", "4320"];
const BITRATES = ["best", "96", "128", "192", "256", "320"];
const CODECS = ["auto", "h264", "hevc", "vp9", "av1"];
const FRAME_RATES = ["best", "30", "60"];

function normalizeDownloadOptions(input = {}) {
	const audio = input?.type === "audio";
	const valid = (value, values) => values.includes(value) ? value : values[0];
	const language = (value) => typeof value === "string" && /^[a-z]{2,3}(?:-[a-zA-Z0-9]{2,8})*$/.test(value) ? value : "";
	const format = valid(input?.format, audio ? AUDIO_FORMATS : VIDEO_FORMATS);
	const qualities = audio ? BITRATES : RESOLUTIONS;
	return {
		type: audio ? "audio" : "video",
		format,
		quality: ["flac", "wav"].includes(format) ? "best" : valid(input?.quality, qualities),
		codec: audio ? "auto" : valid(input?.codec, CODECS),
		frameRate: audio ? "best" : valid(input?.frameRate, FRAME_RATES),
		audioLanguage: language(input?.audioLanguage),
		subtitles: audio ? "" : language(input?.subtitles),
	};
}

function subscriptionFormatArgs(input) {
	const { type, format, quality, codec, frameRate, audioLanguage, subtitles } = normalizeDownloadOptions(input);
	const languageFilter = audioLanguage ? `[language^=${audioLanguage}]` : "";
	if (type === "audio") {
		return [
			...(languageFilter ? ["-f", `ba${languageFilter}/b${languageFilter}/ba/b`] : []),
			"-x", "--audio-format", format, "--audio-quality", quality === "best" ? "0" : `${quality}K`,
		];
	}

	const sort = [
		quality !== "best" && `res:${quality}`,
		codec !== "auto" && `vcodec:${codec}`,
		frameRate !== "best" && `fps:${frameRate}`,
	].filter(Boolean);
	return [
		...(languageFilter ? ["-f", `bv+ba${languageFilter}/b${languageFilter}/bv*+ba/b`] : []),
		...(sort.length ? ["-S", sort.join(",")] : []),
		...(format !== "auto" ? ["--merge-output-format", format, "--recode-video", format] : []),
		...(subtitles ? ["--write-subs", "--write-auto-subs", "--sub-langs", subtitles] : []),
	];
}

module.exports = { normalizeDownloadOptions, subscriptionFormatArgs };
