const fs = require("node:fs");
const path = require("node:path");

// Auto lets yt-dlp choose an artwork-capable merge container. Explicit WebM stays WebM.
const formats = new Set(["auto", "mp4", "m4a", "m4v", "mov", "mkv", "mka", "mp3", "alac", "flac", "opus", "ogg"]);
const stageTemplate = "postprocess:YT_ART %(progress.postprocessor)s %(progress.status)s %(info.playlist_index)s [%(info.filepath)j,%(info.id)j,%(info.extractor_key)j]";
const flags = ["--embed-thumbnail", "--progress", "--newline", "--progress-template", stageTemplate];

function validIdentifier(value) {
	return typeof value === "string" && /^[\w.-]+$/.test(value) && value !== "NA";
}

// These options consume values even when a value looks like another flag.
const valueOptions = new Set([
	"-o", "--output", "-P", "--paths", "-f", "--format", "-S", "--format-sort",
	"-I", "--playlist-items", "--parse-metadata", "--metadata-from-title", "--print", "-O",
	"--progress-template", "--exec", "--exec-before-download", "--postprocessor-args",
	"--ppa", "--downloader-args", "--extractor-args", "--match-filters", "--match-filter",
	"--merge-output-format", "--load-info-json", "--ffmpeg-location", "--proxy",
	"--user-agent", "--referer", "--add-header", "--add-headers", "--cookies", "--cookies-from-browser",
	"--download-archive", "--cache-dir", "--netrc-location", "--netrc-cmd", "--encoding",
	"-u", "--username", "-p", "--password", "-2", "--twofactor", "--video-password",
	"--ap-mso", "--ap-username", "--ap-password", "--client-certificate", "--client-certificate-key",
	"--client-certificate-password", "--socket-timeout", "--source-address", "--impersonate",
	"--xff", "--geo-verification-proxy", "--geo-bypass-country", "--geo-bypass-ip-block",
	"--update-to", "--use-extractors", "--default-search", "--plugin-dirs", "--js-runtimes",
	"--js-runtime", "--remote-components", "--wait-for-video", "--color", "--compat-options",
	"-t", "--preset-alias", "-a", "--batch-file", "--output-na-placeholder", "--trim-filenames",
	"--min-filesize", "--max-filesize", "--date", "--datebefore", "--dateafter", "--age-limit",
	"--max-downloads", "--skip-playlist-after-errors", "--playlist-start", "--playlist-end",
	"-N", "--concurrent-fragments", "-r", "--limit-rate", "--throttled-rate", "-R", "--retries",
	"--file-access-retries", "--fragment-retries", "--retry-sleep", "--buffer-size", "--http-chunk-size",
	"--download-sections", "--downloader", "--external-downloader", "--external-downloader-args",
	"--progress-delta", "--sleep-requests", "--sleep-interval", "--max-sleep-interval", "--sleep-subtitles",
	"--sub-format", "--sub-langs", "--audio-format", "--audio-quality", "--remux-video", "--recode-video",
	"--concat-playlist", "--fixup", "--convert-subs", "--convert-thumbnails", "--remove-chapters",
	"--use-postprocessor", "--sponsorblock-mark", "--sponsorblock-remove", "--sponsorblock-chapter-title",
	"--sponsorblock-api", "--extractor-retries",
]);

function retrySettings(args) {
	let autoMerge = true;
	let conflict = false;
	let range = -1;
	for (let i = 0; i < args.length; i++) {
		const arg = args[i];
		if (arg === "--") break;
		if (!arg.startsWith("-")) continue;
		const [option] = arg.split("=", 1);
		if (option === "-I") range = i;
		if (["-x", "--extract-audio", "--merge-output-format"].includes(option)) autoMerge = false;
		if (/^--(?:(?:no-)?break-m|config-loc)/.test(option)) conflict = true;

		// An alias can expand to a break filter that bypasses the identity check.
		const alias = option.startsWith("--ali");
		const count = option === "--replace-in-metadata" ? 3
			: option === "--print-to-file" || alias ? 2
			: valueOptions.has(option) ? 1 : 0;
		if (count) i += arg.includes("=") ? count - 1 : count;
		if (alias && /--(?:(?:no-)?break-m|config-loc)/.test(args[i])) conflict = true;
	}
	return { autoMerge, conflict, range };
}

function hasMediaFile(file) {
	if (!path.isAbsolute(file)) return false;
	const stat = fs.lstatSync(file);
	return stat.isFile() && stat.size > 0;
}

function thumbnailArgs(format, enabled) {
	if (!enabled || !formats.has(format)) return [];
	return [...flags];
}

// yt-dlp emits the same generic conversion error for several postprocessors.
// Track unmatched EmbedThumbnail starts, including earlier failures in a playlist.
function createThumbnailAttempt(args) {
	// Only the original command has the full generated block. A title or
	// metadata value can itself be "--no-embed-thumbnail".
	const start = args.indexOf(stageTemplate) - flags.length + 1;
	if (!flags.every((flag, i) => args[start + i] === flag)) return null;

	return trackAttempt(args, start);
}

// A resume or live URL fallback must earn its own completion acknowledgment.
function trackAttempt(args, start, pending = new Map(), finished = false) {
	const retries = [];
	const buffers = { stdout: "", stderr: "" };
	let errors = 0;
	let otherError = false;
	let savedPath = "";
	let retryOptions;

	function line(text) {
		if (finished) {
			// MoveFiles can relocate the original file from yt-dlp's temp directory.
			const match = /^YT_ART MoveFiles finished (\d+|NA) (.+)$/.exec(text);
			if (!match || !pending.has(match[1])) return;
			const [original, id, extractor] = pending.get(match[1]);
			try {
				const [file, movedId, movedExtractor] = JSON.parse(match[2]);
				if (id !== movedId || extractor !== movedExtractor) return;
				if (file !== original && (!validIdentifier(id) || !validIdentifier(extractor))) return;
				if (hasMediaFile(file)) {
					savedPath = file;
					pending.delete(match[1]);
				}
			} catch {
				// Malformed output or a missing destination cannot confirm recovery.
			}
			return;
		}
		if (text.startsWith("ERROR:")) {
			errors++;
			if (!text.startsWith("ERROR: Postprocessing:")) otherError = true;
		}
		const match = /^YT_ART EmbedThumbnail (started|finished) (\d+|NA) (.+)$/.exec(text);
		if (!match) return;
		const [, status, index, file] = match;
		if (status === "finished") pending.delete(index);
		else {
			try {
				const media = JSON.parse(file);
				if (Array.isArray(media) && media.length === 3) pending.set(index, media);
				else otherError = true;
			} catch {
				otherError = true;
			}
		}
	}

	function read(stream, chunk) {
		const lines = (buffers[stream] + chunk).split(/[\r\n]/);
		buffers[stream] = lines.pop().slice(-65536);
		for (const text of lines) line(text);
	}

	function finish(failed, { batch = false, verifyRetry = false, customArgCount = 0 } = {}) {
		if (finished) return null;
		line(buffers.stdout);
		line(buffers.stderr);
		buffers.stdout = buffers.stderr = "";
		finished = true;
		if (!failed || otherError || !errors || errors !== pending.size) return null;

		// Without embedding, yt-dlp can switch an automatic MKV merge back to WebM.
		// A merge container applies to the whole command, so group mixed playlists.
		const { autoMerge, conflict, range } = retrySettings(args);
		if (conflict || (batch ? range < 0 : pending.size !== 1)) return null;
		const groups = new Map();
		for (const [index, file] of pending) {
			if (batch && !/^[1-9]\d*$/.test(index)) return null;
			try {
				const [filename, id, extractor] = file;
				if (!hasMediaFile(filename)) return null;
				const ext = path.extname(filename).slice(1).toLowerCase();
				const container = autoMerge && ["mkv", "mp4"].includes(ext) ? ext : "";
				if (!groups.has(container)) groups.set(container, { indices: [], filters: [] });
				const group = groups.get(container);
				group.indices.push(index);
				// Only interpolate literal identifiers, never filter expressions.
				if (!validIdentifier(id) || !validIdentifier(extractor)) return null;
				const position = batch ? `playlist_index=${index} & ` : "";
				group.filters.push("--break-match-filters", `${position}id=${id} & extractor_key=${extractor}`);
			} catch {
				return null;
			}
		}

		for (const [container, { indices, filters }] of groups) {
			const retry = [...args];
			const options = ["--no-embed-thumbnail", "--no-overwrites"];
			if (container) options.push("--merge-output-format", container);
			if (batch) {
				if (retry[range].includes("=")) retry[range] = `-I=${indices.join(",")}`;
				else retry[range + 1] = indices.join(",");
			}
			// Pin the config-free probe result so new filters cannot be ORed
			// with the identity check when a URL resolves to different media.
			options.push("--ignore-config", ...filters);
			if (batch || verifyRetry) options.push(...flags.slice(1));
			if (!batch) retryOptions = options;
			retry.splice(start, flags.length);
			retry.splice(start + customArgCount, 0, ...options);
			retries.push(retry);
		}
		console.warn("Thumbnail embedding failed. Retrying without artwork.");
		return retries.shift();
	}

	function recovered(indices) {
		line(buffers.stdout);
		line(buffers.stderr);
		buffers.stdout = buffers.stderr = "";
		return indices ? indices.every(index => !pending.has(index)) : pending.size === 0;
	}

	return {
		read, finish, recovered,
		remainingRetries: () => retries,
		retryOptions: () => retryOptions,
		replay: () => trackAttempt(args, start, new Map(pending), true),
		confirmedPath: () => recovered() ? savedPath : "",
	};
}

module.exports = { thumbnailArgs, createThumbnailAttempt };
