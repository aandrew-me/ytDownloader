const VIDEO_FORMATS = ["auto", "mp4", "mkv", "webm"];
const AUDIO_FORMATS = ["m4a", "mp3", "opus", "flac", "wav"];
const VIDEO_RESOLUTIONS = ["best", "144", "240", "360", "480", "720", "1080", "1440", "2160", "4320"];
const AUDIO_BITRATES = ["best", "96", "128", "192", "256", "320"];
const VIDEO_CODECS = ["auto", "h264", "hevc", "vp9", "av1"];
const FRAME_RATES = ["best", "30", "60"];

// The first option in each list is the default for missing or invalid settings.
function optionOrDefault(value, options) {
	return options.includes(value) ? value : options[0];
}

function normalizeLanguage(value) {
	if (typeof value !== "string") return "";

	return /^[a-z]{2,3}(?:-[a-zA-Z0-9]{2,8})*$/.test(value) ? value : "";
}

function normalizeDownloadOptions(input = {}) {
	const isAudio = input?.type === "audio";
	const formats = isAudio ? AUDIO_FORMATS : VIDEO_FORMATS;
	const qualities = isAudio ? AUDIO_BITRATES : VIDEO_RESOLUTIONS;
	const format = optionOrDefault(input?.format, formats);
	const isLossless = format === "flac" || format === "wav";

	return {
		type: isAudio ? "audio" : "video",
		format,
		quality: isLossless ? "best" : optionOrDefault(input?.quality, qualities),
		codec: isAudio ? "auto" : optionOrDefault(input?.codec, VIDEO_CODECS),
		frameRate: isAudio ? "best" : optionOrDefault(input?.frameRate, FRAME_RATES),
		audioLanguage: normalizeLanguage(input?.audioLanguage),
		subtitles: isAudio ? "" : normalizeLanguage(input?.subtitles),
	};
}

function subscriptionFormatArgs(input) {
	const { type, format, quality, codec, frameRate, audioLanguage, subtitles } =
		normalizeDownloadOptions(input);
	const args = [];

	// Try the requested language first, then let yt-dlp pick an available track.
	if (audioLanguage) {
		const languageFilter = `[language^=${audioLanguage}]`;
		const selector = type === "audio"
			? `ba${languageFilter}/b${languageFilter}/ba/b`
			: `bv+ba${languageFilter}/b${languageFilter}/bv*+ba/b`;

		args.push("-f", selector);
	}

	if (type === "audio") {
		const audioQuality = quality === "best" ? "0" : `${quality}K`;
		args.push("-x", "--audio-format", format, "--audio-quality", audioQuality);

		return args;
	}

	const sortFields = [
		quality !== "best" && `res:${quality}`,
		codec !== "auto" && `vcodec:${codec}`,
		frameRate !== "best" && `fps:${frameRate}`,
	].filter(Boolean);

	if (sortFields.length) {
		args.push("-S", sortFields.join(","));
	}

	if (format !== "auto") {
		args.push("--merge-output-format", format, "--recode-video", format);
	}

	if (subtitles) {
		args.push("--write-subs", "--write-auto-subs", "--sub-langs", subtitles);
	}

	return args;
}

module.exports = { normalizeDownloadOptions, subscriptionFormatArgs };
