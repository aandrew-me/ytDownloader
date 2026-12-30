/**
 * Backend scheduler and storage for media subscriptions.
 */

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { normalizeDownloadOptions } = require("./subscription-formats.cjs");
const {
	ENTRY_ID,
	YOUTUBE_VIDEO_ID,
	isYouTubeHost,
	itemUrl,
} = require("./subscription-entries.cjs");

const DEFAULT_INTERVAL_MINUTES = 60;
const DEFAULT_INTERVAL_MS = DEFAULT_INTERVAL_MINUTES * 60 * 1000;
const ALLOWED_INTERVAL_MINUTES = new Set([0, 30, 60, 120, 360, 720, 1440, 10080]);
const BACKUP_VERSION = 1;
const MAX_HEARTBEAT_MS = 60 * 1000;

const MEDIA_EXTENSIONS = new Set([
	"mp4",
	"mkv",
	"webm",
	"mov",
	"avi",
	"flv",
	"m4v",
	"mpg",
	"mpeg",
	"ts",
	"m2ts",
	"3gp",
	"ogv",
	"wmv",
	"mp3",
	"m4a",
	"aac",
	"opus",
	"ogg",
	"oga",
	"flac",
	"wav",
	"wma",
	"mka",
	"aiff",
]);

const CHANNEL_TABS = new Set(["videos", "shorts", "streams", "featured"]);

function normalizeSource(rawUrl) {
	if (typeof rawUrl !== "string") {
		throw new TypeError("Source URL must be a string");
	}

	let input = rawUrl.trim();

	if (!input) {
		throw new Error("Source URL is required");
	}

	if (/^(?:www\.|m\.|music\.)?youtube\.com(?:\/|$)/i.test(input)) {
		input = `https://${input}`;
	}

	if (!/^https?:\/\//i.test(input)) {
		throw new Error("Source URL must use http or https");
	}

	// URL strips default ports such as :443, so check the original text first.
	const authority = /^https?:\/\/([^/?#\\]*)/i.exec(input)?.[1];

	if (!authority || authority.includes("@") || authority.includes(":")) {
		throw new Error("Credentials and ports are not supported in source URLs");
	}

	let parsed;
	try {
		parsed = new URL(input);
	} catch {
		throw new Error("Invalid source URL");
	}

	if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
		throw new Error("Source URL must use http or https");
	}

	if (parsed.username || parsed.password || parsed.port) {
		throw new Error("Credentials and ports are not supported in source URLs");
	}

	if (parsed.hostname === "youtu.be") {
		if (!parsed.searchParams.has("list")) {
			throw new Error("subscriptionUnsupportedSource");
		}
	} else if (!isYouTubeHost(parsed.hostname)) {
		return parsed.href;
	}

	let segments;
	try {
		segments = parsed.pathname.split("/").filter(Boolean).map(decodeURIComponent);
	} catch {
		throw new Error("Invalid source URL");
	}

	const playlistId = parsed.searchParams.get("list");

	if (playlistId != null) {
		if (!/^[A-Za-z0-9_-]+$/.test(playlistId)) {
			throw new Error("Invalid YouTube playlist");
		}

		return `https://www.youtube.com/playlist?list=${playlistId}`;
	}

	return normalizeYouTubeChannel(segments);
}

function normalizeYouTubeChannel(segments) {
	const [prefix, channelId] = segments;
	let channelPath;
	let tabs;

	if (prefix?.startsWith("@")) {
		const handle = prefix.slice(1);

		if (!/^[\p{L}\p{M}\p{N}._-]+$/u.test(handle)) {
			throw new Error("Invalid YouTube channel handle");
		}

		channelPath = `/@${encodeURIComponent(handle)}`;
		tabs = segments.slice(1);
	} else if (["channel", "c", "user"].includes(prefix)) {
		if (!channelId || !/^[A-Za-z0-9._-]+$/.test(channelId)) {
			throw new Error("Invalid YouTube channel URL");
		}

		channelPath = `/${prefix}/${encodeURIComponent(channelId)}`;
		tabs = segments.slice(2);
	} else {
		throw new Error("Enter a YouTube channel or playlist URL");
	}

	const [tab] = tabs;

	if (tabs.length > 1 || (tab !== undefined && !CHANNEL_TABS.has(tab))) {
		throw new Error("Unsupported YouTube channel tab");
	}

	const tabPath = tab && tab !== "featured" ? `/${tab}` : "";

	return `https://www.youtube.com${channelPath}${tabPath}`;
}

function errorMessage(error) {
	if (!error) return "Unknown error";

	if (typeof error === "string") return error;

	if (error.message) return String(error.message);

	return String(error);
}

function abortError() {
	const error = new Error("Operation aborted");
	error.name = "AbortError";

	return error;
}

function throwIfAborted(signal) {
	if (signal && signal.aborted) {
		throw abortError();
	}
}

function extensionOf(filename) {
	const basename = path.basename(String(filename || ""));
	const lastDot = basename.lastIndexOf(".");

	if (lastDot <= 0) return "";

	return basename.slice(lastDot + 1).toLowerCase();
}

function mediaIdFromFilename(filename) {
	const basename = path.basename(String(filename || ""));
	const idMatch = /\[([^\[\]\\/\s]+)\](?=\.[^.]+$)/.exec(basename);

	if (!idMatch) return null;

	if (!MEDIA_EXTENSIONS.has(extensionOf(basename))) return null;

	return idMatch[1];
}

function extractYouTubeId(rawUrl) {
	if (typeof rawUrl !== "string" || !rawUrl.trim()) return null;

	let input = rawUrl.trim();

	if (!/^[a-zA-Z][a-zA-Z\d+.-]*:/.test(input)) {
		input = `https://${input}`;
	}

	let parsed;
	try {
		parsed = new URL(input);
	} catch {
		return null;
	}

	const host = parsed.hostname
		.toLowerCase()
		.replace(/^(?:www|m|music)\./, "");

	if (!["youtube.com", "youtu.be", "youtube-nocookie.com"].includes(host)) {
		return null;
	}

	const [route, videoId] = parsed.pathname.split("/").filter(Boolean);
	const validId = /^[A-Za-z0-9_-]+$/;

	if (host === "youtu.be") {
		return route && validId.test(route) ? route : null;
	}

	if (route === "watch") {
		const queryId = parsed.searchParams.get("v");

		return queryId && validId.test(queryId) ? queryId : null;
	}

	if (videoId && ["shorts", "embed", "live", "v"].includes(route)) {
		return validId.test(videoId) ? videoId : null;
	}

	return null;
}

function isPathInside(parent, child) {
	const relative = path.relative(path.resolve(parent), path.resolve(child));

	return (
		relative !== "" &&
		!relative.startsWith("..") &&
		!path.isAbsolute(relative)
	);
}

function normalizeListing(result) {
	if (!result || !Array.isArray(result.entries)) {
		throw new Error("Source listing did not include an entries array");
	}

	const seenIds = new Set();
	const entries = [];

	for (const entry of result.entries) {
		if (!entry || typeof entry !== "object") continue;

		const id = entry.id == null ? "" : String(entry.id).trim();

		if (!id || seenIds.has(id)) continue;

		seenIds.add(id);
		entries.push({
			id,
			title: entry.title == null ? id : String(entry.title),
			url: entry.url == null ? "" : String(entry.url),
		});
	}

	return {
		title: result.title == null ? "" : String(result.title),
		entries,
	};
}

function normalizeName(value) {
	if (value == null) return "";

	if (typeof value !== "string") {
		throw new TypeError("name must be a string");
	}

	return value.trim();
}

function normalizeIntervalInput(value) {
	if (value == null) return undefined;

	if (!ALLOWED_INTERVAL_MINUTES.has(value)) {
		throw new RangeError(
			"intervalMinutes must be 0, 30, 60, 120, 360, 720, 1440 or 10080"
		);
	}

	return value;
}

function readStoredInterval(value) {
	return ALLOWED_INTERVAL_MINUTES.has(value) ? value : undefined;
}

function readTrackingState(stored) {
	const pending = [];
	const pendingIds = new Set();

	if (Array.isArray(stored.pending)) {
		for (const item of stored.pending) {
			if (!item || item.id == null) continue;

			const id = String(item.id).trim();

			if (!id || pendingIds.has(id)) continue;

			pendingIds.add(id);
			pending.push({
				id,
				title: item.title == null ? id : String(item.title),
				url: item.url == null ? "" : String(item.url),
				...(item.unverified === true ? { unverified: true } : {}),
			});
		}
	}

	const knownIds = new Set();

	if (Array.isArray(stored.knownIds)) {
		for (const value of stored.knownIds) {
			if (value == null) continue;

			const id = String(value).trim();

			if (id) knownIds.add(id);
		}
	}

	for (const item of pending) knownIds.add(item.id);

	return { pending, knownIds };
}

function subscriptionKey({ url, directory }) {
	const resolved = path.resolve(directory);
	const directoryKey = process.platform === "win32" ? resolved.toLowerCase() : resolved;

	return `${url}\n${directoryKey}`;
}

function readBackupTrackingState(backup, sourceUrl) {
	const pending = [];
	const pendingIds = new Set();
	const isYouTubeSource = isYouTubeHost(new URL(sourceUrl).hostname);

	if (Array.isArray(backup.pending)) {
		for (const item of backup.pending) {
			if (!item || typeof item !== "object") continue;

			const id = typeof item.id === "string" ? item.id.trim() : "";

			if (!ENTRY_ID.test(id) || pendingIds.has(id)) continue;

			const isYouTubeVideoId = YOUTUBE_VIDEO_ID.test(id);
			const url = isYouTubeVideoId && isYouTubeSource
				? `https://www.youtube.com/watch?v=${id}`
				: itemUrl(item.url);

			if (!url || (isYouTubeVideoId && extractYouTubeId(url) !== id)) continue;

			pendingIds.add(id);
			pending.push({
				id,
				title:
					typeof item.title === "string" && item.title.trim()
						? item.title
						: id,
				url,
				unverified: true,
			});
		}
	}

	// The first check rebuilds completion history from the source and destination.
	return { pending, knownIds: pendingIds };
}

function normalizeBackupSubscription(backupEntry, index) {
	const fail = (message) => {
		throw new Error(`Invalid backup entry ${index + 1}: ${message}`);
	};

	if (!backupEntry || typeof backupEntry !== "object" || Array.isArray(backupEntry)) {
		fail("must be an object");
	}

	if (typeof backupEntry.url !== "string") fail("url must be a string");

	if (typeof backupEntry.directory !== "string" || !backupEntry.directory.trim()) {
		fail("directory is required");
	}

	const directory = backupEntry.directory.trim();

	if (!path.isAbsolute(directory)) {
		fail("directory must be an absolute path");
	}

	let url;
	try {
		url = normalizeSource(backupEntry.url);
	} catch (error) {
		fail(errorMessage(error));
	}

	let name;
	let intervalMinutes;
	try {
		name = normalizeName(backupEntry.name);
		intervalMinutes = normalizeIntervalInput(backupEntry.intervalMinutes);
	} catch (error) {
		fail(errorMessage(error));
	}

	if (backupEntry.knownIds != null && !Array.isArray(backupEntry.knownIds)) {
		fail("knownIds must be an array");
	}

	if (backupEntry.pending != null && !Array.isArray(backupEntry.pending)) {
		fail("pending must be an array");
	}

	const { pending, knownIds } = readBackupTrackingState(backupEntry, url);

	return {
		url,
		directory: path.resolve(directory),
		name,
		intervalMinutes,
		includeExisting: backupEntry.includeExisting === true,
		downloadOptions: normalizeDownloadOptions(backupEntry.downloadOptions),
		title: backupEntry.title == null ? "" : String(backupEntry.title),
		// Verify queued IDs against the source before retrying them.
		lastCheckedAt: null,
		baselineDone: false,
		knownIds,
		pending,
	};
}

function mediaIdFromHistory(item, filePath, idsByUrl) {
	const filenameId = mediaIdFromFilename(filePath);
	const historyId = typeof item.videoId === "string" ? item.videoId.trim() : "";
	const listedId = idsByUrl.get(itemUrl(item.url));
	const urlId = listedId || extractYouTubeId(item.url);

	if (historyId && urlId && historyId !== urlId) return null;

	const sourceId = historyId || urlId;

	if (sourceId && filenameId && sourceId !== filenameId) {
		// Filenames can contain the extractor's raw ID instead of the host-specific ID.
		const hasRawId = listedId?.startsWith("source-") && !filenameId.startsWith("source-");

		if (!hasRawId) return null;
	}

	return sourceId || filenameId;
}

class Subscriptions {
	constructor(options = {}) {
		if (!options.filePath || typeof options.filePath !== "string") {
			throw new TypeError("filePath is required");
		}

		this.filePath = path.resolve(options.filePath);
		this.listEntries = options.listEntries;
		this.download = options.download;
		this.getHistory =
			typeof options.getHistory === "function" ? options.getHistory : () => [];
		this.onChange =
			typeof options.onChange === "function" ? options.onChange : () => {};
		this.now =
			typeof options.now === "function" ? options.now : () => Date.now();
		this.intervalMs =
			options.intervalMs == null ? DEFAULT_INTERVAL_MS : options.intervalMs;

		if (
			typeof this.intervalMs !== "number" ||
			!Number.isFinite(this.intervalMs) ||
			this.intervalMs <= 0
		) {
			throw new RangeError("intervalMs must be a positive number");
		}

		this._subs = [];
		this._cachedListings = new Map();
		this._saveTail = Promise.resolve();
		this._saveCount = 0;
		this._settingsWrites = new Map();
		this._lastSavedState = null;
		this._jobTail = Promise.resolve();
		this._jobEpoch = 0;
		this._stopping = false;
		this._stopPromise = null;
		this._started = false;
		this._timer = null;
		this._immediateCheckTimer = null;
		this._scheduledCheckActive = false;
		this._scheduledCheckRequested = false;

		this._loadError = null;
		this._ready = this._load();
		// Callers await _ready later. Handle a rejection even if startup is still in progress.
		this._ready.catch(() => {});
	}

	async _load() {
		let text;
		try {
			text = await fs.promises.readFile(this.filePath, "utf8");
		} catch (error) {
			if (error && error.code === "ENOENT") return;

			this._loadError = new Error(
				`Could not read subscription state: ${errorMessage(error)}`,
				{ cause: error }
			);
			console.error(this._loadError.message);
			throw this._loadError;
		}

		let parsed;
		try {
			parsed = JSON.parse(text);
		} catch (error) {
			await this._quarantine(error);

			return;
		}

		let storedSubscriptions;

		if (Array.isArray(parsed)) {
			storedSubscriptions = parsed;
		} else if (parsed && Array.isArray(parsed.subscriptions)) {
			storedSubscriptions = parsed.subscriptions;
		} else {
			await this._quarantine(new Error("Unrecognized state file format"));

			return;
		}

		for (const stored of storedSubscriptions) {
			if (!stored || typeof stored !== "object") continue;

			if (typeof stored.url !== "string" || !stored.url.trim()) continue;

			if (typeof stored.directory !== "string" || !stored.directory.trim()) {
				continue;
			}

			let url;
			try {
				url = normalizeSource(stored.url);
			} catch {
				continue;
			}

			const { pending, knownIds } = readTrackingState(stored);
			const lastCheckedAt = Number.isFinite(stored.lastCheckedAt) ? stored.lastCheckedAt : null;

			this._subs.push({
				id:
					typeof stored.id === "string" && stored.id
						? stored.id
						: crypto.randomUUID(),
				url,
				directory: path.resolve(stored.directory),
				downloadOptions: normalizeDownloadOptions(stored.downloadOptions),
				includeExisting: stored.includeExisting === true,
				title: stored.title == null ? "" : String(stored.title),
				name: typeof stored.name === "string" ? stored.name.trim() : "",
				intervalMinutes: readStoredInterval(stored.intervalMinutes),
				enabled: stored.enabled !== false,
				lastCheckedAt,
				baselineDone: stored.baselineDone === true || lastCheckedAt != null,
				knownIds,
				pending,
				status: "idle",
				error: null,
				lastAttemptAt: null,
				lastPendingFailureAt: null,
				forceCheck: false,
				_operation: null,
				_removed: false,
			});
		}
	}

	async _quarantine(error) {
		const reason = errorMessage(error);
		const suffix = crypto.randomBytes(6).toString("hex");
		const target = `${this.filePath}.${process.pid}.${suffix}.corrupt`;
		try {
			const metadata = await fs.promises.lstat(this.filePath);

			if (!metadata.isFile()) throw new Error("Subscription state path is not a regular file");

			await fs.promises.rename(this.filePath, target);
		} catch (renameError) {
			// Keep the original untouched and refuse later writes.
			this._loadError = new Error(
				`Subscription state is unreadable (${reason}) and could not be moved aside (${errorMessage(renameError)})`
			);
			console.error(this._loadError.message);
			throw this._loadError;
		}
		console.error(
			`Subscriptions: unreadable state (${reason}); moved to ${target}`
		);
	}

	_serialize(subs = this._subs) {
		return JSON.stringify(
			{
				version: 1,
				subscriptions: subs
					.filter((subscription) => !subscription._removed)
					.map((subscription) => ({
						id: subscription.id,
						url: subscription.url,
						directory: subscription.directory,
						downloadOptions: subscription.downloadOptions,
						includeExisting: subscription.includeExisting,
						title: subscription.title,
						name: subscription.name,
						intervalMinutes: subscription.intervalMinutes,
						enabled: subscription.enabled,
						lastCheckedAt: subscription.lastCheckedAt,
						baselineDone: subscription.baselineDone,
						knownIds: Array.from(subscription.knownIds),
						pending: subscription.pending.map((entry) => ({ ...entry })),
					})),
			},
			null,
			2
		);
	}

	_withChanges(subscription, changes) {
		return this._subs.map((item) =>
			item === subscription ? { ...subscription, ...changes } : item
		);
	}

	// Wait for earlier saves before preparing a change. Apply it in memory
	// only when the file on disk matches the proposed state.
	_save(prepare) {
		if (this._loadError) return Promise.reject(this._loadError);

		this._saveCount += 1;
		const write = this._saveTail.then(async () => {
			const staged = prepare?.();

			if (prepare && !staged) return;

			const serialized = this._serialize(staged?.subs);

			if (serialized !== this._lastSavedState) {
				await this._writeStateFile(serialized);
				this._lastSavedState = serialized;
			}

			staged?.commit();
		});

		// Only the caller of this save should receive its error.
		this._saveTail = write.then(
			() => {},
			() => {}
		);

		return write;
	}

	async _writeStateFile(serialized) {
		await fs.promises.mkdir(path.dirname(this.filePath), { recursive: true });
		const suffix = crypto.randomBytes(6).toString("hex");
		const tempPath = `${this.filePath}.${process.pid}.${suffix}.tmp`;
		let handle;

		try {
			handle = await fs.promises.open(tempPath, "w");
			await handle.writeFile(serialized, "utf8");
			await handle.sync();
			await handle.close();
			handle = null;
			await fs.promises.rename(tempPath, this.filePath);
		} catch (error) {
			// Cleanup failures shouldn't hide the original write error.
			if (handle) {
				try {
					await handle.close();
				} catch {}
			}

			try {
				await fs.promises.unlink(tempPath);
			} catch {}

			throw error;
		}
	}

	async _persistRollback(saveNumber) {
		// A later save may have written the change we just rolled back.
		if (this._saveCount === saveNumber) return;

		try {
			await this._save();
		} catch {
			// The caller reports the original write error.
		}
	}

	_enqueueJob(task, epoch = this._jobEpoch) {
		if (this._stopping) return Promise.resolve(undefined);

		const run = this._jobTail.then(() => {
			if (epoch !== this._jobEpoch || this._stopping) return undefined;

			return task();
		});
		this._jobTail = run.then(
			() => {},
			() => {}
		);

		return run;
	}

	_notify() {
		try {
			this.onChange();
		} catch {
			// UI notification failures must not break scheduling.
		}
	}

	_find(id) {
		return this._subs.find((subscription) => subscription.id === id && !subscription._removed);
	}

	_snapshot(subscription) {
		return {
			id: subscription.id,
			url: subscription.url,
			directory: subscription.directory,
			downloadOptions: { ...subscription.downloadOptions },
			title: subscription.title,
			name: subscription.name,
			intervalMinutes:
				subscription.intervalMinutes ?? DEFAULT_INTERVAL_MINUTES,
			enabled: subscription.enabled,
			lastCheckedAt: subscription.lastCheckedAt,
			status: subscription.status,
			pendingCount: subscription.pending.length,
			error: subscription.error,
		};
	}

	_snapshotIfPresent(subscription) {
		return this._find(subscription.id) ? this._snapshot(subscription) : null;
	}

	_startOperation(subscription) {
		const controller = new AbortController();
		const operation = { controller, directory: subscription.directory };
		subscription._operation = operation;

		return operation;
	}

	_cancelOperation(subscription, reason) {
		const operation = subscription._operation;

		if (!operation) return;

		subscription._operation = null;
		try {
			operation.controller.abort(reason);
		} catch {
			// Ignore abort listener failures.
		}
	}

	_endOperation(subscription, operation) {
		if (subscription._operation === operation) {
			subscription._operation = null;
		}
	}

	_isOperationActive(subscription, operation) {
		return (
			!subscription._removed &&
			this._subs.includes(subscription) &&
			subscription._operation === operation &&
			subscription.directory === operation.directory &&
			!operation.controller.signal.aborted
		);
	}

	async _scanFolder(directory, signal) {
		const mediaIds = new Set();
		const foldersToScan = [path.resolve(directory)];

		while (foldersToScan.length) {
			throwIfAborted(signal);
			const folder = foldersToScan.pop();
			let entries;
			try {
				entries = await fs.promises.readdir(folder, {
					withFileTypes: true,
				});
			} catch (error) {
				const detail = error && error.message ? `: ${error.message}` : "";
				throw new Error(
					`Destination unavailable: ${directory}${detail}`
				);
			}

			for (const entry of entries) {
				if (entry.isDirectory()) {
					foldersToScan.push(path.join(folder, entry.name));
				} else if (entry.isFile()) {
					const id = mediaIdFromFilename(entry.name);

					if (id) mediaIds.add(id);
				}
			}
		}

		return mediaIds;
	}

	async _scanHistory(directory, signal, existingIds, entries) {
		const history = await this.getHistory();

		if (!Array.isArray(history)) return;

		const folder = path.resolve(directory);
		const idsByUrl = new Map(
			entries.filter((entry) => entry.url).map((entry) => [entry.url, entry.id])
		);

		for (const item of history) {
			throwIfAborted(signal);

			if (!item || typeof item !== "object") continue;

			const filePath = typeof item.filePath === "string" ? item.filePath.trim() : "";
			const filename = typeof item.filename === "string" ? item.filename.trim() : "";
			const historyPath = filePath || filename;

			if (!historyPath) continue;

			const resolvedPath = path.isAbsolute(historyPath)
				? path.resolve(historyPath)
				: path.resolve(folder, historyPath);

			if (!isPathInside(folder, resolvedPath)) continue;

			if (!MEDIA_EXTENSIONS.has(extensionOf(resolvedPath))) continue;

			const id = mediaIdFromHistory(item, resolvedPath, idsByUrl);

			if (!id || existingIds.has(id)) continue;

			// A history record can outlive the file.
			try {
				const stat = await fs.promises.stat(resolvedPath);

				if (stat.isFile()) existingIds.add(id);
			} catch {
				continue;
			}
		}
	}

	async _findExistingIds(directory, signal, entries) {
		const folderIds = await this._scanFolder(directory, signal);
		throwIfAborted(signal);
		await this._scanHistory(directory, signal, folderIds, entries);

		return folderIds;
	}

	_setError(subscription, error) {
		subscription.status = "error";
		subscription.error = errorMessage(error);
		this._notify();
	}

	_verifyRestoredEntries(subscription, operation, entries) {
		// Use the current listing for download URLs. A backup can only request retries.
		const entriesById = new Map(entries.map((entry) => [entry.id, entry]));

		return this._save(() => {
			if (!this._isOperationActive(subscription, operation)) return;

			const knownIds = new Set(subscription.knownIds);
			const pending = [];

			for (const entry of subscription.pending) {
				const verified = entry.unverified ? entriesById.get(entry.id) : entry;

				if (verified) {
					pending.push(verified);
				} else {
					knownIds.delete(entry.id);
				}
			}

			const tracking = { pending, knownIds };

			return {
				subs: this._withChanges(subscription, tracking),
				commit: () => Object.assign(subscription, tracking),
			};
		});
	}

	_establishBaseline(subscription, listing, existingIds) {
		subscription.baselineDone = true;

		if (listing.title) subscription.title = listing.title;

		// Remember every entry so the next check only queues new uploads.
		for (const entry of listing.entries) {
			if (
				subscription.includeExisting &&
				!existingIds.has(entry.id) &&
				!subscription.knownIds.has(entry.id)
			) {
				subscription.pending.push({ ...entry });
			}

			subscription.knownIds.add(entry.id);
		}

		for (const id of existingIds) {
			subscription.knownIds.add(id);
		}
	}

	_updateFromListing(subscription, listing, existingIds) {
		let changed = false;

		if (listing.title && listing.title !== subscription.title) {
			subscription.title = listing.title;
			changed = true;
		}

		for (const id of existingIds ?? []) {
			if (subscription.knownIds.has(id)) continue;

			subscription.knownIds.add(id);
			changed = true;
		}

		const pendingIds = new Set(subscription.pending.map((entry) => entry.id));

		for (const entry of listing.entries) {
			if (subscription.knownIds.has(entry.id) || pendingIds.has(entry.id)) continue;

			subscription.pending.push({ ...entry });
			subscription.knownIds.add(entry.id);
			changed = true;
		}

		return changed;
	}

	async _checkSubscription(subscription) {
		const operation = this._startOperation(subscription);
		const signal = operation.controller.signal;
		subscription.forceCheck = false;
		try {
			subscription.status = "checking";
			subscription.error = null;
			this._notify();

			let listing;
			try {
				const rawListing = await this.listEntries(subscription.url, signal);

				if (!this._isOperationActive(subscription, operation)) {
					return this._snapshotIfPresent(subscription);
				}

				listing = normalizeListing(rawListing);
			} catch (error) {
				if (!this._isOperationActive(subscription, operation)) {
					return this._snapshotIfPresent(subscription);
				}

				subscription.lastAttemptAt = this.now();
				this._setError(subscription, error);

				return this._snapshot(subscription);
			}

			const cached = this._cachedListings.get(subscription.id);
			if (cached) {
				// Keep scan order, dropping expired entries without adding new uploads.
				const refreshed = new Map(cached.map(entry => [entry.id, null]));
				for (const entry of listing.entries) {
					if (refreshed.has(entry.id)) refreshed.set(entry.id, entry);
				}
				const remaining = [...refreshed.values()].filter(Boolean);
				if (remaining.length) this._cachedListings.set(subscription.id, remaining);
				else this.discardScan(subscription.id);
			}

			if (subscription.pending.some((entry) => entry.unverified)) {
				await this._verifyRestoredEntries(subscription, operation, listing.entries);

				if (!this._isOperationActive(subscription, operation)) {
					return this._snapshotIfPresent(subscription);
				}
			}

			let existingIds = null;
			let scanError = null;
			try {
				const candidates = [...subscription.pending, ...listing.entries];
				existingIds = await this._findExistingIds(subscription.directory, signal, candidates);
			} catch (error) {
				if (!this._isOperationActive(subscription, operation)) {
					return this._snapshotIfPresent(subscription);
				}

				scanError = error;
			}

			if (!this._isOperationActive(subscription, operation)) {
				return this._snapshotIfPresent(subscription);
			}

			if (!subscription.baselineDone) {
				if (scanError) {
					subscription.lastAttemptAt = this.now();
					this._setError(subscription, scanError);

					return this._snapshot(subscription);
				}

				this._establishBaseline(subscription, listing, existingIds);
			} else {
				const changed = this._updateFromListing(subscription, listing, existingIds);

				if (scanError) {
					// Keep new uploads queued while the destination is unavailable.
					if (changed) await this._save();

					if (!this._isOperationActive(subscription, operation)) {
						return this._snapshotIfPresent(subscription);
					}

					throw scanError;
				}
			}

			const checkedAt = this.now();
			subscription.lastCheckedAt = checkedAt;
			subscription.lastAttemptAt = checkedAt;
			await this._save();

			if (!this._isOperationActive(subscription, operation)) {
				return this._snapshotIfPresent(subscription);
			}

			subscription.error = null;
			subscription.status = "idle";
			this._notify();

			if (subscription.enabled) {
				await this._downloadPending(subscription, operation, { existingIds });
			} else if (!subscription.pending.length) {
				subscription.lastPendingFailureAt = null;
			}

			if (this._isOperationActive(subscription, operation) && subscription.status === "downloading") {
				subscription.status = "idle";
				this._notify();
			}

			return this._snapshotIfPresent(subscription);
		} catch (error) {
			if (!this._isOperationActive(subscription, operation)) {
				return this._snapshotIfPresent(subscription);
			}

			subscription.lastAttemptAt = this.now();

			if (subscription.pending.length) {
				subscription.lastPendingFailureAt = this.now();
			}

			this._setError(subscription, error);

			return this._snapshot(subscription);
		} finally {
			this._endOperation(subscription, operation);
		}
	}

	async _downloadPending(subscription, operation, options = {}) {
		const { ignorePause = false, onlyIds = null } = options;
		const signal = operation.controller.signal;

		if (!ignorePause && !subscription.enabled) return;

		if (!subscription.pending.length) {
			subscription.lastPendingFailureAt = null;

			return;
		}

		let existingIds;
		try {
			existingIds = options.existingIds ??
				await this._findExistingIds(subscription.directory, signal, subscription.pending);
		} catch (error) {
			if (this._isOperationActive(subscription, operation) && subscription.pending.length) {
				subscription.lastPendingFailureAt = this.now();
			}
			throw error;
		}

		if (!this._isOperationActive(subscription, operation)) return;

		const pendingBeforeScan = subscription.pending;
		subscription.pending = pendingBeforeScan.filter(({ id, unverified }) => {
			if (unverified || !existingIds.has(id)) return true;

			subscription.knownIds.add(id);

			return false;
		});

		// Save the queue before the first download so a restart can resume it.
		try {
			await this._save();
		} catch (error) {
			subscription.pending = pendingBeforeScan;
			throw error;
		}

		if (!this._isOperationActive(subscription, operation)) return;

		if (subscription.pending.length !== pendingBeforeScan.length) {
			if (!subscription.pending.length && subscription.status === "downloading") {
				subscription.status = "idle";
				subscription.error = null;
			}

			this._notify();
		}

		let lastFailure = null;

		for (const entry of subscription.pending) {
			if (!this._isOperationActive(subscription, operation)) break;

			if (!ignorePause && !subscription.enabled) break;

			if (entry.unverified || (onlyIds && !onlyIds.has(entry.id))) continue;

			subscription.status = "downloading";
			subscription.error = null;
			this._notify();

			try {
				await this.download(this._snapshot(subscription), { ...entry }, signal);
			} catch (error) {
				if (!this._isOperationActive(subscription, operation)) return;

				lastFailure = error;
				subscription.lastPendingFailureAt = this.now();
				this._setError(subscription, error);
				continue;
			}

			if (!this._isOperationActive(subscription, operation)) return;

			const pendingBeforeDownload = subscription.pending;
			subscription.pending = pendingBeforeDownload.filter((item) => item.id !== entry.id);
			subscription.knownIds.add(entry.id);
			try {
				await this._save();
			} catch (error) {
				subscription.pending = pendingBeforeDownload;
				throw error;
			}

			if (!this._isOperationActive(subscription, operation)) return;

			if (!subscription.pending.length && subscription.status === "downloading") {
				subscription.status = "idle";
				subscription.error = null;
			}

			this._notify();
		}

		if (this._isOperationActive(subscription, operation)) {
			if (!subscription.pending.length) {
				subscription.lastPendingFailureAt = null;
			}

			if (lastFailure) {
				this._setError(subscription, lastFailure);
			} else if (subscription.status === "downloading") {
				subscription.status = "idle";
				this._notify();
			}
		}
	}

	async _retryPending(subscription) {
		const operation = this._startOperation(subscription);
		try {
			subscription.error = null;
			this._notify();
			await this._downloadPending(subscription, operation);

			if (this._isOperationActive(subscription, operation) && subscription.status !== "error") {
				subscription.status = "idle";
				subscription.error = null;
				this._notify();
			}
		} catch (error) {
			if (!this._isOperationActive(subscription, operation)) {
				return;
			}

			if (subscription.pending.length) {
				subscription.lastPendingFailureAt = this.now();
			}

			this._setError(subscription, error);
		} finally {
			this._endOperation(subscription, operation);
		}
	}

	async _scanForMissing(subscription) {
		const operation = this._startOperation(subscription);
		const signal = operation.controller.signal;
		try {
			subscription.status = "scanning";
			subscription.error = null;
			this._notify();
			const rawListing = await this.listEntries(subscription.url, signal);

			if (!this._isOperationActive(subscription, operation)) return [];

			const listing = normalizeListing(rawListing);
			const existingIds = await this._findExistingIds(
				subscription.directory,
				signal,
				listing.entries
			);

			if (!this._isOperationActive(subscription, operation)) return [];

			const missingEntries = listing.entries.filter((entry) => !existingIds.has(entry.id));
			if (missingEntries.length) this._cachedListings.set(subscription.id, missingEntries);
			else this.discardScan(subscription.id);
			subscription.status = "idle";
			subscription.error = null;
			this._notify();

			return missingEntries.map((entry) => ({ ...entry }));
		} catch (error) {
			if (!this._isOperationActive(subscription, operation)) {
				throw abortError();
			}

			this._setError(subscription, error);
			throw error instanceof Error ? error : new Error(errorMessage(error));
		} finally {
			this._endOperation(subscription, operation);
		}
	}

	async _backfillSelection(subscription, videoIds) {
		const selectedIds = new Set();

		for (const value of videoIds) {
			if (value == null) continue;

			const id = String(value).trim();

			if (id) selectedIds.add(id);
		}

		if (!selectedIds.size) return this._snapshot(subscription);

		const operation = this._startOperation(subscription);
		const signal = operation.controller.signal;
		let selectionSaved = false;

		try {
			const entriesById = new Map();
			for (const entry of this._cachedListings.get(subscription.id) || []) {
				if (selectedIds.has(entry.id)) entriesById.set(entry.id, entry);
			}

			if (entriesById.size !== selectedIds.size) {
				subscription.status = "scanning";
				subscription.error = null;
				this._notify();
				const rawListing = await this.listEntries(subscription.url, signal);

				if (!this._isOperationActive(subscription, operation)) {
					return this._snapshotIfPresent(subscription);
				}

				const listing = normalizeListing(rawListing);
				entriesById.clear();
				for (const entry of listing.entries) {
					if (selectedIds.has(entry.id)) entriesById.set(entry.id, entry);
				}
			}

			const selectedEntries = [];

			for (const id of selectedIds) {
				const entry = entriesById.get(id);

				if (!entry) {
					throw new Error(
						`Video not found in latest source listing: ${id}`
					);
				}

				selectedEntries.push(entry);
			}

			let existingIds = null;
			const paused = !subscription.enabled;
			try {
				const candidates = paused
					? selectedEntries
					: [...subscription.pending.filter((entry) => !entry.unverified), ...selectedEntries];
				existingIds = await this._findExistingIds(subscription.directory, signal, candidates);
			} catch (error) {
				if (!this._isOperationActive(subscription, operation)) {
					return this._snapshotIfPresent(subscription);
				}

				// Save the selection now. The download queue retries the scan before starting.
				existingIds = null;
			}

			if (!this._isOperationActive(subscription, operation)) {
				return this._snapshotIfPresent(subscription);
			}

			await this._save(() => {
				if (!this._isOperationActive(subscription, operation)) return;

				const pendingById = new Map(subscription.pending.map((entry) => [entry.id, entry]));
				const knownIds = new Set(subscription.knownIds);

				for (const entry of selectedEntries) {
					knownIds.add(entry.id);

					if (existingIds?.has(entry.id)) {
						pendingById.delete(entry.id);
					} else {
						pendingById.set(entry.id, entry);
					}
				}

				const tracking = { pending: [...pendingById.values()], knownIds };

				return {
					subs: this._withChanges(subscription, tracking),
					commit: () => {
						Object.assign(subscription, tracking);
						selectionSaved = true;
						this.discardScan(subscription.id);
					},
				};
			});

			if (!this._isOperationActive(subscription, operation)) {
				return this._snapshotIfPresent(subscription);
			}

			subscription.error = null;
			subscription.status = subscription.pending.length ? "downloading" : "idle";
			this._notify();

			// A paused subscription should download only the user's selection.
			await this._downloadPending(subscription, operation, {
				ignorePause: true,
				onlyIds: paused ? selectedIds : null,
				existingIds,
			});

			if (this._isOperationActive(subscription, operation) && subscription.status === "downloading") {
				subscription.status = "idle";
				this._notify();
			}

			return this._snapshotIfPresent(subscription);
		} catch (error) {
			if (!this._isOperationActive(subscription, operation)) {
				return this._snapshotIfPresent(subscription);
			}

			if (subscription.pending.length) {
				subscription.lastPendingFailureAt = this.now();
			}

			this._setError(subscription, error);

			if (selectionSaved) return this._snapshot(subscription);

			throw error;
		} finally {
			this._endOperation(subscription, operation);
		}
	}

	_requestScheduledCheck() {
		if (!this._started) return;

		// Collapse overlapping timer ticks into one more pass.
		if (this._scheduledCheckActive) {
			this._scheduledCheckRequested = true;

			return;
		}

		this._scheduledCheckActive = true;
		const job = this._enqueueJob(() => this._runScheduled());
		const finish = () => {
			this._scheduledCheckActive = false;
			const runAgain = this._scheduledCheckRequested && this._started;
			this._scheduledCheckRequested = false;

			if (runAgain) this._requestScheduledCheck();
		};
		job.then(finish, finish);
	}

	_scheduleImmediateCheck() {
		if (!this._started || this._immediateCheckTimer) return;

		this._immediateCheckTimer = setTimeout(() => {
			this._immediateCheckTimer = null;

			if (this._started) this._requestScheduledCheck();
		}, 0);

		if (this._immediateCheckTimer.unref) this._immediateCheckTimer.unref();
	}

	async _runScheduled() {
		await this._ready;
		const subscriptionIds = this._subs.map((subscription) => subscription.id);

		for (const id of subscriptionIds) {
			if (!this._started) break;

			const subscription = this._find(id);

			if (!subscription?.enabled || subscription._destinationChanging) continue;

			const now = this.now();
			const { lastCheckedAt, lastAttemptAt } = subscription;
			const lastActivityAt =
				lastCheckedAt == null && lastAttemptAt == null
					? null
					: Math.max(lastCheckedAt ?? 0, lastAttemptAt ?? 0);
			const neverAttempted = lastActivityAt == null;

			if (subscription.intervalMinutes === 0) {
				// Manual subscriptions get one automatic check to establish the baseline.
				if (neverAttempted && !subscription.baselineDone) {
					await this._checkSubscription(subscription);
				}
				continue;
			}

			const intervalMs =
				subscription.intervalMinutes == null
					? this.intervalMs
					: subscription.intervalMinutes * 60 * 1000;
			const checkDue =
				subscription.forceCheck ||
				neverAttempted ||
				now - lastActivityAt >= intervalMs;

			if (checkDue) {
				await this._checkSubscription(subscription);
			} else if (subscription.pending.some((entry) => !entry.unverified)) {
				const retryDue =
					subscription.lastPendingFailureAt == null ||
					now - subscription.lastPendingFailureAt >= intervalMs;

				if (retryDue) {
					await this._retryPending(subscription);
				}
			}
		}
	}

	async list() {
		await this._ready;

		return this._subs
			.filter((subscription) => !subscription._removed)
			.map((subscription) => this._snapshot(subscription));
	}

	async create({
		url,
		directory,
		includeExisting,
		downloadOptions,
		name,
		intervalMinutes,
	} = {}) {
		await this._ready;
		const normalizedUrl = normalizeSource(url);

		if (typeof directory !== "string" || !directory.trim()) {
			throw new Error("Destination directory is required");
		}

		const subscription = {
			id: crypto.randomUUID(),
			url: normalizedUrl,
			directory: path.resolve(directory.trim()),
			downloadOptions: normalizeDownloadOptions(downloadOptions),
			includeExisting: includeExisting === true,
			title: "",
			name: normalizeName(name),
			intervalMinutes: normalizeIntervalInput(intervalMinutes),
			enabled: true,
			lastCheckedAt: null,
			baselineDone: false,
			knownIds: new Set(),
			pending: [],
			status: "idle",
			error: null,
			lastAttemptAt: null,
			lastPendingFailureAt: null,
			forceCheck: false,
			_operation: null,
			_removed: false,
		};
		await this._save(() => ({
			subs: [...this._subs, subscription],
			commit: () => { this._subs.push(subscription); },
		}));
		this._notify();
		this._scheduleImmediateCheck();

		return this._snapshot(subscription);
	}

	async update(id, patch = {}) {
		await this._ready;

		if (this._stopping) throw new Error("Subscriptions are stopping");

		// Queue edits separately from downloads so a pause can interrupt a download.
		const previousWrite = this._settingsWrites.get(id) || Promise.resolve();
		const write = previousWrite.then(() => this._updateSettings(id, patch));
		const settled = write.catch(() => {});
		this._settingsWrites.set(id, settled);
		try {
			return await write;
		} finally {
			if (this._settingsWrites.get(id) === settled) this._settingsWrites.delete(id);
		}
	}

	async _updateSettings(id, patch) {
		const subscription = this._find(id);

		if (!subscription) throw new Error("Subscription not found");

		// Validate the full patch before applying any of it.
		const nextName = Object.hasOwn(patch, "name")
			? normalizeName(patch.name)
			: subscription.name;
		const nextInterval = Object.hasOwn(patch, "intervalMinutes")
			? normalizeIntervalInput(patch.intervalMinutes)
			: undefined;
		let nextDirectory = subscription.directory;

		if (Object.hasOwn(patch, "directory")) {
			if (
				typeof patch.directory !== "string" ||
				!patch.directory.trim()
			) {
				throw new Error("Destination directory is required");
			}

			nextDirectory = path.resolve(patch.directory.trim());
		}

		let nextEnabled = subscription.enabled;

		if (Object.hasOwn(patch, "enabled")) {
			if (typeof patch.enabled !== "boolean") {
				throw new TypeError("enabled must be a boolean");
			}

			nextEnabled = patch.enabled;
		}

		const nextDownloadOptions = Object.hasOwn(patch, "downloadOptions")
			? normalizeDownloadOptions(patch.downloadOptions)
			: null;

		const directoryChanged = nextDirectory !== subscription.directory;
		const enabledChanged = nextEnabled !== subscription.enabled;
		const optionsChanged = nextDownloadOptions !== null;
		const nameChanged = nextName !== subscription.name;
		const intervalChanged =
			nextInterval !== undefined && nextInterval !== subscription.intervalMinutes;

		if (
			!directoryChanged &&
			!enabledChanged &&
			!optionsChanged &&
			!nameChanged &&
			!intervalChanged
		) {
			return this._snapshot(subscription);
		}

		const fieldChanges = new Map();
		const setField = (field, value) => {
			if (subscription[field] === value) return;

			fieldChanges.set(field, { from: subscription[field], to: value });
			subscription[field] = value;
		};
		let abortReason = null;

		if (directoryChanged) {
			subscription._destinationChanging = true;
			setField("lastPendingFailureAt", null);
			setField("forceCheck", true);
			abortReason = "destination-changed";
		}

		const resuming = enabledChanged && nextEnabled;

		if (enabledChanged && !nextEnabled) {
			setField("enabled", false);
			abortReason = abortReason || "paused";
		}

		if (optionsChanged) setField("downloadOptions", nextDownloadOptions);

		if (nameChanged) setField("name", nextName);

		if (intervalChanged) setField("intervalMinutes", nextInterval);

		if (abortReason) {
			this._cancelOperation(subscription, abortReason);
			subscription.status = "idle";
			subscription.error = null;
		}

		// The scheduler can use a new directory or resume downloads only after the save succeeds.
		const prepareSettings = () => ({
			subs: this._withChanges(subscription, {
				directory: nextDirectory,
				enabled: nextEnabled,
			}),
			commit: () => {
				if (directoryChanged) subscription.directory = nextDirectory;

				if (resuming) {
					subscription.enabled = true;
					subscription.lastPendingFailureAt = null;
					subscription.forceCheck = true;
				}
			},
		});

		const saving = directoryChanged || resuming ? this._save(prepareSettings) : this._save();
		const saveNumber = this._saveCount;
		try {
			await saving;
		} catch (error) {
			// Roll back only fields that still hold the value we wrote.
			for (const [field, { from, to }] of fieldChanges) {
				if (subscription[field] === to) subscription[field] = from;
			}

			this._notify();
			await this._persistRollback(saveNumber);
			throw error;
		} finally {
			if (directoryChanged) {
				subscription._destinationChanging = false;

				if (subscription.enabled) this._scheduleImmediateCheck();
			}
		}

		this._notify();

		if (
			this._started &&
			subscription.enabled &&
			(enabledChanged || intervalChanged)
		) {
			this._scheduleImmediateCheck();
		}

		return this._snapshot(subscription);
	}

	async remove(id) {
		await this._ready;
		const index = this._subs.findIndex(
			(subscription) => subscription.id === id && !subscription._removed
		);

		if (index === -1) return false;

		const subscription = this._subs[index];
		const cachedEntries = this._cachedListings.get(id);
		this._cancelOperation(subscription, "removed");
		subscription._removed = true;
		this._subs.splice(index, 1);
		this._cachedListings.delete(id);
		const saving = this._save();
		const saveNumber = this._saveCount;
		try {
			await saving;
		} catch (error) {
			// Restore the subscription so the user can retry the removal.
			subscription._removed = false;
			this._subs.splice(Math.min(index, this._subs.length), 0, subscription);

			if (cachedEntries !== undefined) this._cachedListings.set(id, cachedEntries);

			// The canceled operation won't clear its busy status.
			if (["checking", "scanning", "downloading"].includes(subscription.status)) {
				subscription.status = "idle";
				subscription.error = null;
			}

			this._notify();
			await this._persistRollback(saveNumber);
			throw error;
		}

		this._notify();

		return true;
	}

	async _runForJob(id, epoch, operation) {
		await this._ready;

		while (this._find(id)?._destinationChanging) {
			await this._settingsWrites.get(id);
		}

		if (epoch !== this._jobEpoch) return null;

		const subscription = this._find(id);

		if (!subscription) throw new Error("Subscription not found");

		return operation(subscription);
	}

	async check(id) {
		const epoch = this._jobEpoch;
		await this._ready;

		if (!this._find(id)) throw new Error("Subscription not found");

		return this._enqueueJob(
			() => this._runForJob(id, epoch, (subscription) => this._checkSubscription(subscription)),
			epoch
		);
	}

	async scan(id) {
		const epoch = this._jobEpoch;
		await this._ready;

		if (!this._find(id)) throw new Error("Subscription not found");

		return this._enqueueJob(
			() => this._runForJob(id, epoch, (subscription) => this._scanForMissing(subscription)),
			epoch
		);
	}

	discardScan(id) {
		this._cachedListings.delete(id);
	}

	async backfill(id, videoIds) {
		const epoch = this._jobEpoch;
		await this._ready;

		if (!this._find(id)) throw new Error("Subscription not found");

		if (!Array.isArray(videoIds)) {
			throw new TypeError("videoIds must be an array");
		}

		return this._enqueueJob(
			() => this._runForJob(id, epoch, (subscription) =>
				this._backfillSelection(subscription, videoIds)
			),
			epoch
		);
	}

	async exportBackup() {
		await this._ready;

		return {
			version: BACKUP_VERSION,
			subscriptions: this._subs
				.filter((subscription) => !subscription._removed)
				.map((subscription) => ({
					url: subscription.url,
					directory: subscription.directory,
					name: subscription.name,
					intervalMinutes:
						subscription.intervalMinutes ?? DEFAULT_INTERVAL_MINUTES,
					includeExisting: subscription.includeExisting,
					downloadOptions: { ...subscription.downloadOptions },
					title: subscription.title,
					lastCheckedAt: subscription.lastCheckedAt,
					baselineDone: subscription.baselineDone,
					knownIds: Array.from(subscription.knownIds),
					pending: subscription.pending.map(({ id, title, url }) => ({ id, title, url })),
				})),
		};
	}

	async importBackup(data) {
		await this._ready;

		if (!data || typeof data !== "object" || Array.isArray(data)) {
			throw new Error("Backup must be a JSON object");
		}

		if (data.version !== BACKUP_VERSION) {
			throw new Error(
				`Unsupported backup version: ${String(data.version)}`
			);
		}

		if (!Array.isArray(data.subscriptions)) {
			throw new Error("Backup is missing a subscriptions array");
		}

		// Validate the entire backup before adding any subscriptions.
		const subscriptionKeys = new Set(
			this._subs.filter((subscription) => !subscription._removed).map(subscriptionKey)
		);
		const definitions = [];
		let skipped = 0;

		for (const [index, backupEntry] of data.subscriptions.entries()) {
			const definition = normalizeBackupSubscription(backupEntry, index);
			const key = subscriptionKey(definition);

			if (subscriptionKeys.has(key)) {
				skipped += 1;
				continue;
			}

			subscriptionKeys.add(key);
			definitions.push(definition);
		}

		const added = definitions.map((definition) => ({
			id: crypto.randomUUID(),
			...definition,
			enabled: false,
			status: "idle",
			error: null,
			lastAttemptAt: null,
			lastPendingFailureAt: null,
			forceCheck: false,
			_operation: null,
			_removed: false,
		}));

		if (added.length) {
			this._subs = this._subs.concat(added);
			const saving = this._save();
			const saveNumber = this._saveCount;
			try {
				await saving;
			} catch (error) {
				for (const subscription of added) subscription._removed = true;
				this._subs = this._subs.filter((subscription) => !subscription._removed);
				await this._persistRollback(saveNumber);
				throw error;
			}

			this._notify();
		}

		return { imported: added.length, skipped };
	}

	start() {
		if (this._started) return;

		this._started = true;
		this._scheduleImmediateCheck();
		const heartbeatMs = Math.min(this.intervalMs, MAX_HEARTBEAT_MS);
		this._timer = setInterval(() => {
			this._requestScheduledCheck();
		}, heartbeatMs);

		if (this._timer.unref) this._timer.unref();
	}

	stop() {
		if (this._stopPromise) return this._stopPromise;

		this._stopping = true;
		this._started = false;
		this._scheduledCheckRequested = false;

		// Invalidate jobs that were queued before stop(), even if start() runs again.
		this._jobEpoch += 1;

		if (this._timer) {
			clearInterval(this._timer);
			this._timer = null;
		}

		if (this._immediateCheckTimer) {
			clearTimeout(this._immediateCheckTimer);
			this._immediateCheckTimer = null;
		}

		const shutdown = (async () => {
			try {
				await this._ready;
				let canceledAny = false;

				for (const subscription of this._subs) {
					if (subscription._operation) {
						this._cancelOperation(subscription, "stopped");
						subscription.status = "idle";
						subscription.error = null;
						canceledAny = true;
					}
				}

				if (canceledAny) this._notify();
				await this._jobTail;
				await Promise.all(this._settingsWrites.values());
				await this._saveTail;
			} finally {
				this._stopping = false;
				this._stopPromise = null;
			}
		})();
		this._stopPromise = shutdown;

		return shutdown;
	}
}

module.exports = { Subscriptions, normalizeSource };
