const fs = require("node:fs/promises");
const path = require("node:path");
const { subscriptionFormatArgs } = require("./subscription-formats.cjs");
const { ENTRY_ID, YOUTUBE_VIDEO_ID, isYouTubeHost, itemUrl, sourceEntryId } = require("./subscription-entries.cjs");

const WORKER_TIMEOUT = 30 * 60 * 1000;

function* listedItems(entries) {
	for (const item of entries) {
		if (!item) continue;
		if (Array.isArray(item.entries)) yield* listedItems(item.entries);
		else yield item;
	}
}

function createSubscriptionDownloads({ userData, resolveProxy, addToHistory }) {
	let settings;

	async function run(args, url, signal, timeout) {
		if (!settings) throw new Error("yt-dlp is still initializing.");
		signal.throwIfAborted();
		const { runner, ffmpegPath, jsRuntimePath, cookieSource, browser, proxyMode, proxy } = settings;
		const effectiveProxy = proxyMode === "system" ? await resolveProxy(url) : proxy;
		const cookiesPath = path.join(userData, "cookies.txt");
		const cookieFile = cookieSource === "file" && await fs.stat(cookiesPath).catch(() => null);
		const cookieArgs = cookieFile?.size
			? ["--cookies", cookiesPath]
			: cookieSource === "browser" && browser ? ["--cookies-from-browser", browser] : [];
		const cancellation = AbortSignal.any([signal, AbortSignal.timeout(timeout)]);

		return runner.execPromise([
			"--ignore-config",
			...cookieArgs,
			...(proxyMode === "none" || effectiveProxy ? ["--proxy", effectiveProxy || ""] : []),
			...(ffmpegPath ? ["--ffmpeg-location", ffmpegPath] : []),
			...(jsRuntimePath ? ["--no-js-runtimes", "--js-runtime", jsRuntimePath] : []),
			...args,
			"--", url,
		], {
			cwd: userData,
			shell: false,
			windowsHide: true,
			maxBuffer: 64 * 1024 * 1024,
			env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
		}, cancellation);
	}

	return {
		configure(options) {
			const YTDlpWrap = require("yt-dlp-wrap-plus").default;
			settings = { ...options, runner: new YTDlpWrap(options.ytDlpPath) };
		},

		async listEntries(url, signal) {
			const source = new URL(url);
			const youtube = isYouTubeHost(source.hostname);
			// A bare channel URL can return tab entries in flat-playlist mode.
			if (youtube && /^\/(?:@[^/]+|(?:channel|c|user)\/[^/]+)\/?$/.test(source.pathname)) {
				source.pathname = source.pathname.replace(/\/$/, "") + "/videos";
			}
			let listing;
			try {
				listing = JSON.parse(await run([
					"--yes-playlist", "--flat-playlist", "--dump-single-json",
					...(youtube ? ["--compat-options", "no-youtube-unavailable-videos"] : []),
				], source.href, signal, 3 * 60 * 1000));
			} catch (error) {
				if (signal.aborted) throw error;
				throw new Error("checkFailed");
			}
			if (!Array.isArray(listing?.entries)) {
				throw new Error("subscriptionUnsupportedSource");
			}
			const entries = [];
			let hasUnresolvedItems = false;
			for (const item of listedItems(listing.entries)) {
				if (["is_upcoming", "is_live"].includes(item.live_status) ||
					["private", "needs_auth", "premium_only", "subscriber_only"].includes(item.availability)) continue;
				const rawId = typeof item.id === "string" || Number.isFinite(item.id) ? String(item.id).trim() : "";
				let url = itemUrl(item.webpage_url) || itemUrl(item.url);
				const youtubeVideo = YOUTUBE_VIDEO_ID.test(rawId) && (
					item.ie_key === "Youtube" || (!item.ie_key && youtube && !url) ||
					(url && isYouTubeHost(new URL(url).hostname))
				);
				if (youtubeVideo) url = `https://www.youtube.com/watch?v=${rawId}`;
				if (!rawId || !url || ["playlist", "multi_video"].includes(item._type)) {
					hasUnresolvedItems = true;
					continue;
				}
				const id = youtubeVideo ? rawId : sourceEntryId(rawId, url);
				entries.push({ id, title: item.title || rawId, url });
			}
			if (!entries.length && hasUnresolvedItems) {
				throw new Error("subscriptionUnsupportedSource");
			}
			return { title: listing.title, entries };
		},

		async download(subscription, entry, signal) {
			const url = itemUrl(entry.url);
			if (!url || !ENTRY_ID.test(entry.id)) throw new Error("invalidUrl");
			let output;
			try {
				output = await run([
					"--no-playlist", "--no-simulate", "--no-progress", "--no-overwrites",
					"--windows-filenames",
					...subscriptionFormatArgs(subscription.downloadOptions),
					"-P", subscription.directory,
					"-o", `%(title).160s [${entry.id}].%(ext)s`,
					"--print", "after_move:%(filepath)j",
				], url, signal, WORKER_TIMEOUT);
			} catch (error) {
				if (signal.aborted) throw error;
				throw new Error("Could not download the video. Check the connection and destination folder.");
			}
			let filepath;
			try {
				filepath = JSON.parse(output.trim().split(/\r?\n/).at(-1) || "null");
			} catch {
				throw new Error("Could not verify the downloaded file.");
			}
			const relative = typeof filepath === "string" && path.isAbsolute(filepath)
				? path.relative(subscription.directory, filepath) : "";
			const file = relative && path.basename(relative) === relative ? await fs.lstat(filepath) : null;
			if (!file?.isFile()) {
				throw new Error("Could not verify the downloaded file.");
			}
			await addToHistory({
				title: entry.title, url, filePath: filepath, filename: path.basename(filepath),
				format: path.extname(filepath).slice(1), fileSize: file.size,
			}).catch((error) => console.warn("Could not add subscription download to history:", error));
			return filepath;
		},
	};
}

module.exports = { createSubscriptionDownloads };
