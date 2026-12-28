const fs = require("node:fs/promises");
const path = require("node:path");
const { thumbnailArgs, createThumbnailAttempt } = require("./thumbnail.cjs");
const { subscriptionFormatArgs, normalizeDownloadOptions } = require("./subscription-formats.cjs");
const {
	ENTRY_ID,
	YOUTUBE_VIDEO_ID,
	isYouTubeHost,
	itemUrl,
	sourceEntryId,
} = require("./subscription-entries.cjs");

const LISTING_TIMEOUT_MS = 3 * 60 * 1000;
const DOWNLOAD_TIMEOUT_MS = 30 * 60 * 1000;
const YOUTUBE_CHANNEL_PATH = /^\/(?:@[^/]+|(?:channel|c|user)\/[^/]+)\/?$/;
const RESTRICTED_AVAILABILITY = new Set(["private", "needs_auth", "premium_only", "subscriber_only"]);

function* flattenEntries(entries) {
	for (const item of entries) {
		if (!item) continue;

		if (Array.isArray(item.entries)) {
			yield* flattenEntries(item.entries);
		} else {
			yield item;
		}
	}
}

function resolveEntry(item, isYouTubeSource) {
	if (["playlist", "multi_video"].includes(item._type)) return null;

	if (typeof item.id !== "string" && !Number.isFinite(item.id)) return null;

	const extractorId = String(item.id).trim();

	if (!extractorId) return null;

	// Prefer the item's page because a direct media link can expire before a retry.
	let url = itemUrl(item.webpage_url) || itemUrl(item.url);

	// Flat YouTube listings sometimes provide only the video ID.
	const isYouTubeVideo = YOUTUBE_VIDEO_ID.test(extractorId) && (
		item.ie_key === "Youtube" ||
		(!item.ie_key && isYouTubeSource && !url) ||
		(url && isYouTubeHost(new URL(url).hostname))
	);

	if (isYouTubeVideo) {
		url = `https://www.youtube.com/watch?v=${extractorId}`;
	}

	if (!url) return null;

	return {
		id: isYouTubeVideo ? extractorId : sourceEntryId(extractorId, url),
		title: item.title || extractorId,
		url,
	};
}

function parseListing(listing, isYouTubeSource) {
	if (!Array.isArray(listing?.entries)) {
		throw new Error("subscriptionUnsupportedSource");
	}

	const entries = [];
	let hasUnresolvedItems = false;

	for (const item of flattenEntries(listing.entries)) {
		if (["is_upcoming", "is_live"].includes(item.live_status)) continue;

		if (RESTRICTED_AVAILABILITY.has(item.availability)) continue;

		const entry = resolveEntry(item, isYouTubeSource);

		if (entry) {
			entries.push(entry);
		} else {
			hasUnresolvedItems = true;
		}
	}

	// An empty channel is valid. A listing full of unrecognizable items isn't.
	if (!entries.length && hasUnresolvedItems) {
		throw new Error("subscriptionUnsupportedSource");
	}

	return { title: listing.title, entries };
}

async function verifyDownloadedFile(output, directory) {
	const verificationError = "Could not verify the downloaded file.";
	let filePath;

	try {
		// yt-dlp prints the final path as JSON after merging or converting the file.
		const lastLine = output.trim().split(/\r?\n/).at(-1);
		filePath = JSON.parse(lastLine);
	} catch {
		throw new Error(verificationError);
	}

	if (typeof filePath !== "string" || !path.isAbsolute(filePath)) {
		throw new Error(verificationError);
	}

	// Only record a regular file directly inside the subscription folder.
	const relativePath = path.relative(directory, filePath);

	if (!relativePath || path.basename(relativePath) !== relativePath) {
		throw new Error(verificationError);
	}

	const file = await fs.lstat(filePath);

	if (!file.isFile()) {
		throw new Error(verificationError);
	}

	return { filePath, fileSize: file.size };
}

function formatCommandForLog(ytDlpPath, args) {
	// Logs can be copied into bug reports. Keep credentials out of the display copy.
	const displayArgs = [...args];
	const url = new URL(displayArgs.at(-1));
	url.username = "";
	url.password = "";
	url.hash = "";

	const isYouTube = isYouTubeHost(url.hostname);
	const redactedParams = new URLSearchParams();

	for (const [key, value] of url.searchParams) {
		const keepValue = isYouTube && (key === "v" || key === "list");
		redactedParams.append(key, keepValue ? value : "REDACTED");
	}

	url.search = redactedParams.toString();
	displayArgs[displayArgs.length - 1] = url.href;

	for (const flag of ["--proxy", "--cookies"]) {
		const index = displayArgs.indexOf(flag);

		if (index !== -1 && displayArgs[index + 1]) displayArgs[index + 1] = "[redacted]";
	}

	return [ytDlpPath, ...displayArgs].map((arg) => {
		const value = String(arg);

		if (!value || /[\s"]/.test(value)) return `"${value.replaceAll('"', '\\"')}"`;

		return value;
	}).join(" ");
}

function createSubscriptionDownloads({ userData, resolveProxy, addToHistory, browserCookies }) {
	let settings;

	async function runYtDlp(commandArgs, url, signal, timeoutMs) {
		if (!settings) throw new Error("yt-dlp is still initializing.");

		signal.throwIfAborted();

		const { runner, ytDlpPath, ffmpegPath, jsRuntimePath, cookieSource, browser, proxyMode, proxy } = settings;
		const effectiveProxy = proxyMode === "system" ? await resolveProxy(url) : proxy;
		const args = ["--ignore-config"];

		if (cookieSource === "browser" && browser) {
			args.push("--cookies-from-browser", browser);
		}

		// An empty proxy value tells yt-dlp to ignore the system proxy.
		if (proxyMode === "none" || effectiveProxy) {
			args.push("--proxy", effectiveProxy || "");
		}

		if (ffmpegPath) args.push("--ffmpeg-location", ffmpegPath);

		if (jsRuntimePath) args.push("--no-js-runtimes", "--js-runtime", jsRuntimePath);

		args.push(...commandArgs, "--", url);
		const executionSignal = AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]);
		console.log("[Subscriptions] Command:", formatCommandForLog(ytDlpPath, args));

		const execute = async command => {
			const file = ["file", "builtin"].includes(cookieSource) ? await browserCookies.exportCookies(url, cookieSource) : null;
			try {
				return await runner.execPromise(file ? ["--cookies", file, ...command] : command, {
					cwd: userData,
					shell: false,
					windowsHide: true,
					maxBuffer: 64 * 1024 * 1024,
					env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
				}, executionSignal);
			} finally {
				if (file) await browserCookies.release(file);
			}
		};

		const attempt = createThumbnailAttempt(args);
		if (!attempt) return execute(args);
		try {
			return await execute(args);
		} catch (error) {
			// --print routes progress to stderr, included in the wrapper error.
			attempt.read("stderr", error.message.split("\nStderr:\n").at(-1));
			const retry = attempt.finish(!executionSignal.aborted);
			if (!retry) throw error;
			// Confirm the saved item before associating it with the subscription entry.
			const print = retry.indexOf("after_move:%(filepath)j");
			if (print < 0) throw error;
			retry[print] = "after_move:YT_ART MoveFiles finished %(playlist_index)s [%(filepath)j,%(id)j,%(extractor_key)j]";
			attempt.read("stdout", await execute(retry));
			const saved = attempt.confirmedPath();
			if (!saved) throw error;
			return JSON.stringify(saved);
		}
	}

	return {
		configure(options) {
			const YTDlpWrap = require("yt-dlp-wrap-plus").default;
			settings = { ...options, runner: new YTDlpWrap(options.ytDlpPath) };
		},

		async listEntries(url, signal) {
			const source = new URL(url);
			const isYouTubeSource = isYouTubeHost(source.hostname);
			const args = ["--yes-playlist", "--flat-playlist", "--dump-single-json"];

			if (isYouTubeSource) {
				args.push("--compat-options", "no-youtube-unavailable-videos");

				// A bare channel URL can return tab names instead of videos.
				if (YOUTUBE_CHANNEL_PATH.test(source.pathname)) {
					source.pathname = source.pathname.replace(/\/$/, "") + "/videos";
				}
			}

			let listing;
			try {
				const output = await runYtDlp(args, source.href, signal, LISTING_TIMEOUT_MS);
				listing = JSON.parse(output);
			} catch (error) {
				if (signal.aborted) throw error;

				throw new Error("checkFailed");
			}

			return parseListing(listing, isYouTubeSource);
		},

		async download(subscription, entry, signal) {
			const url = itemUrl(entry.url);

			if (!url || !ENTRY_ID.test(entry.id)) throw new Error("invalidUrl");

			const { type, format } = normalizeDownloadOptions(subscription.downloadOptions);
			let output;
			try {
				output = await runYtDlp([
					"--no-playlist",
					"--no-simulate",
					"--no-progress",
					"--no-overwrites",
					"--windows-filenames",
					...subscriptionFormatArgs(subscription.downloadOptions),
					...thumbnailArgs(format, settings?.embedThumbnail !== false),
					"-P", subscription.directory,
					"-o", `%(title).160s [${entry.id}].%(ext)s`,
					"--print", "after_move:%(filepath)j",
				], url, signal, DOWNLOAD_TIMEOUT_MS);
			} catch (error) {
				if (signal.aborted) throw error;

				throw new Error("Could not download the video. Check the connection and destination folder.");
			}

			const { filePath, fileSize } = await verifyDownloadedFile(output, subscription.directory);

			await addToHistory({
				title: entry.title,
				url,
				filePath,
				filename: path.basename(filePath),
				format: path.extname(filePath).slice(1),
				mediaType: type,
				fileSize,
			}).catch((error) => {
				console.warn("Could not add subscription download to history:", error);
			});

			return filePath;
		},
	};
}

module.exports = { createSubscriptionDownloads };
