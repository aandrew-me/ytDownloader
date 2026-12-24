/**
 * Backend scheduler and durable storage for media subscriptions.
 */

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { normalizeDownloadOptions } = require("./subscription-formats.cjs");
const { ENTRY_ID, YOUTUBE_VIDEO_ID, isYouTubeHost, itemUrl } = require("./subscription-entries.cjs");

const DEFAULT_INTERVAL_MS = 60 * 60 * 1000;
const DEFAULT_INTERVAL_MINUTES = 60;
const INTERVAL_MINUTES = new Set([0, 30, 60, 120, 360, 720, 1440, 10080]);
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
	if (!/^[a-zA-Z][a-zA-Z\d+.-]*:/.test(input)) {
		if (/^(?:www\.|m\.|music\.)?youtube\.com(?:\/|$)/i.test(input)) {
			input = `https://${input}`;
		}
	}
	if (!/^https?:\/\//i.test(input)) {
		throw new Error("Source URL must use http or https");
	}
	const schemeMatch = /^[a-zA-Z][a-zA-Z\d+.-]*:\/\/([^/?#\\]*)/.exec(input);
	const authority = schemeMatch ? schemeMatch[1] : "";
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

	const segments = [];
	for (const rawSegment of parsed.pathname.split("/").filter(Boolean)) {
		try {
			segments.push(decodeURIComponent(rawSegment));
		} catch {
			throw new Error("Invalid source URL");
		}
	}

	const list = parsed.searchParams.get("list");
	if (list != null) {
		if (!/^[A-Za-z0-9_-]+$/.test(list)) {
			throw new Error("Invalid YouTube playlist");
		}
		return `https://www.youtube.com/playlist?list=${list}`;
	}

	let kind = null;
	let value = null;
	let rest = [];
	if (segments[0] && segments[0].startsWith("@")) {
		kind = "@";
		value = segments[0].slice(1);
		rest = segments.slice(1);
		if (!/^[\p{L}\p{M}\p{N}._-]+$/u.test(value)) {
			throw new Error("Invalid YouTube channel handle");
		}
	} else if (["channel", "c", "user"].includes(segments[0])) {
		kind = segments[0].toLowerCase();
		value = segments[1];
		rest = segments.slice(2);
		if (!value || !/^[A-Za-z0-9._-]+$/.test(value)) {
			throw new Error("Invalid YouTube channel URL");
		}
	} else {
		throw new Error("Enter a YouTube channel or playlist URL");
	}
	if (rest.length > 1) {
		throw new Error("Unsupported YouTube channel tab");
	}
	if (rest.length === 1 && !CHANNEL_TABS.has(rest[0])) {
		throw new Error("Unsupported YouTube channel tab");
	}
	const tab = rest[0] && rest[0] !== "featured" ? `/${rest[0]}` : "";
	const channelPath =
		kind === "@" ? `/@${encodeURIComponent(value)}` : `/${kind}/${encodeURIComponent(value)}`;
	return `https://www.youtube.com${channelPath}${tab}`;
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
	const base = path.basename(String(filename || ""));
	const index = base.lastIndexOf(".");
	if (index <= 0) return "";
	return base.slice(index + 1).toLowerCase();
}

function mediaIdFromFilename(filename) {
	const base = path.basename(String(filename || ""));
	const match = /\[([^\[\]\\/\s]+)\](?=\.[^.]+$)/.exec(base);
	if (!match) return null;
	const ext = extensionOf(base);
	if (!MEDIA_EXTENSIONS.has(ext)) return null;
	return match[1];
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
	const valid = /^[A-Za-z0-9_-]+$/;
	if (host === "youtu.be") {
		const segment = parsed.pathname.split("/").filter(Boolean)[0];
		return segment && valid.test(segment) ? segment : null;
	}
	const parts = parsed.pathname.split("/").filter(Boolean);
	if (parts[0] === "watch") {
		const id = parsed.searchParams.get("v");
		return id && valid.test(id) ? id : null;
	}
	if (parts.length >= 2 && ["shorts", "embed", "live", "v"].includes(parts[0])) {
		return valid.test(parts[1]) ? parts[1] : null;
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
	const seen = new Set();
	const entries = [];
	for (const raw of result.entries) {
		if (!raw || typeof raw !== "object") continue;
		const id = raw.id == null ? "" : String(raw.id).trim();
		if (!id || seen.has(id)) continue;
		seen.add(id);
		entries.push({
			id,
			title: raw.title == null ? id : String(raw.title),
			url: raw.url == null ? "" : String(raw.url),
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
	if (!INTERVAL_MINUTES.has(value)) {
		throw new RangeError(
			"intervalMinutes must be 0, 30, 60, 120, 360, 720, 1440 or 10080"
		);
	}
	return value;
}

function readStoredInterval(value) {
	return INTERVAL_MINUTES.has(value) ? value : undefined;
}

function readTrackingState(raw) {
	const pending = [];
	const pendingIds = new Set();
	if (Array.isArray(raw.pending)) {
		for (const item of raw.pending) {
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
	if (Array.isArray(raw.knownIds)) {
		for (const value of raw.knownIds) {
			if (value == null) continue;
			const id = String(value).trim();
			if (id) knownIds.add(id);
		}
	}
	for (const item of pending) knownIds.add(item.id);
	return { pending, knownIds };
}

function directoryKey(directory) {
	const resolved = path.resolve(directory);
	return process.platform === "win32" ? resolved.toLowerCase() : resolved;
}

function readBackupTrackingState(raw, sourceUrl) {
	const pending = [];
	const pendingIds = new Set();
	const youtube = isYouTubeHost(new URL(sourceUrl).hostname);
	if (Array.isArray(raw.pending)) {
		for (const item of raw.pending) {
			if (!item || typeof item !== "object") continue;
			const id = typeof item.id === "string" ? item.id.trim() : "";
			if (!ENTRY_ID.test(id) || pendingIds.has(id)) continue;
			const youtubeVideo = YOUTUBE_VIDEO_ID.test(id);
			const url = youtubeVideo && youtube
				? `https://www.youtube.com/watch?v=${id}`
				: itemUrl(item.url);
			if (!url || (youtubeVideo && extractYouTubeId(url) !== id)) continue;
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
	// Only queued IDs can be restored. Completion history comes from the
	// source and destination when establishing the new baseline.
	return { pending, knownIds: pendingIds };
}

function normalizeBackupSubscription(raw, index) {
	const fail = (message) => {
		throw new Error(`Invalid backup entry ${index + 1}: ${message}`);
	};
	if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
		fail("must be an object");
	}
	if (typeof raw.url !== "string") fail("url must be a string");
	if (typeof raw.directory !== "string" || !raw.directory.trim()) {
		fail("directory is required");
	}
	const directory = raw.directory.trim();
	if (!path.isAbsolute(directory)) {
		fail("directory must be an absolute path");
	}
	let url;
	try {
		url = normalizeSource(raw.url);
	} catch (error) {
		fail(errorMessage(error));
	}
	let name;
	let intervalMinutes;
	try {
		name = normalizeName(raw.name);
		intervalMinutes = normalizeIntervalInput(raw.intervalMinutes);
	} catch (error) {
		fail(errorMessage(error));
	}
	if (raw.knownIds != null && !Array.isArray(raw.knownIds)) {
		fail("knownIds must be an array");
	}
	if (raw.pending != null && !Array.isArray(raw.pending)) {
		fail("pending must be an array");
	}
	const { pending, knownIds } = readBackupTrackingState(raw, url);
	return {
		url,
		directory: path.resolve(directory),
		name,
		intervalMinutes,
		includeExisting: raw.includeExisting === true,
		downloadOptions: normalizeDownloadOptions(raw.downloadOptions),
		title: raw.title == null ? "" : String(raw.title),
		// Establish a fresh baseline without trusting the backup's seen history.
		lastCheckedAt: null,
		baselineDone: false,
		knownIds,
		pending,
	};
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
		this._scans = new Map();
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
		this._promptTimer = null;
		this._scheduledActive = false;
		this._scheduledAgain = false;

		this._loadError = null;
		this._ready = this._load();
		// A failed load is reported through the awaits below, never as an
		// unhandled rejection at startup.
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
		let rawSubs;
		if (Array.isArray(parsed)) {
			rawSubs = parsed;
		} else if (parsed && Array.isArray(parsed.subscriptions)) {
			rawSubs = parsed.subscriptions;
		} else {
			await this._quarantine(new Error("Unrecognized state file format"));
			return;
		}
		for (const raw of rawSubs) {
			if (!raw || typeof raw !== "object") continue;
			if (typeof raw.url !== "string" || !raw.url.trim()) continue;
			if (typeof raw.directory !== "string" || !raw.directory.trim()) {
				continue;
			}
			let url;
			try {
				url = normalizeSource(raw.url);
			} catch {
				continue;
			}
			const { pending, knownIds } = readTrackingState(raw);
			const lastCheckedAt =
				typeof raw.lastCheckedAt === "number" &&
				Number.isFinite(raw.lastCheckedAt)
					? raw.lastCheckedAt
					: null;
			this._subs.push({
				id:
					typeof raw.id === "string" && raw.id
						? raw.id
						: crypto.randomUUID(),
				url,
				directory: path.resolve(raw.directory),
				downloadOptions: normalizeDownloadOptions(raw.downloadOptions),
				includeExisting: raw.includeExisting === true,
				title: raw.title == null ? "" : String(raw.title),
				name: typeof raw.name === "string" ? raw.name.trim() : "",
				intervalMinutes: readStoredInterval(raw.intervalMinutes),
				enabled: raw.enabled !== false,
				lastCheckedAt,
				baselineDone: raw.baselineDone === true || lastCheckedAt != null,
				knownIds,
				pending,
				status: "idle",
				error: null,
				lastAttemptAt: null,
				lastPendingFailureAt: null,
				forceCheck: false,
				_op: null,
				_removed: false,
			});
		}
	}

	async _quarantine(error) {
		const reason = errorMessage(error);
		const target = `${this.filePath}.${process.pid}.${crypto
			.randomBytes(6)
			.toString("hex")}.corrupt`;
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
					.filter((sub) => !sub._removed)
					.map((sub) => ({
						id: sub.id,
						url: sub.url,
						directory: sub.directory,
						downloadOptions: sub.downloadOptions,
						includeExisting: sub.includeExisting,
						title: sub.title,
						name: sub.name,
						intervalMinutes: sub.intervalMinutes,
						enabled: sub.enabled,
						lastCheckedAt: sub.lastCheckedAt,
						baselineDone: sub.baselineDone,
						knownIds: Array.from(sub.knownIds),
						pending: sub.pending.map((entry) => ({ ...entry })),
					})),
			},
			null,
			2
		);
	}

	_save(prepare) {
		if (this._loadError) return Promise.reject(this._loadError);
		this._saveCount += 1;
		const run = this._saveTail.then(async () => {
			const staged = prepare?.();
			if (prepare && !staged) return;
			const data = this._serialize(staged?.subs);
			if (data === this._lastSavedState) {
				staged?.commit();
				return;
			}
			await fs.promises.mkdir(path.dirname(this.filePath), {
				recursive: true,
			});
			const tempPath = `${this.filePath}.${process.pid}.${crypto
				.randomBytes(6)
				.toString("hex")}.tmp`;
			let handle = null;
			try {
				handle = await fs.promises.open(tempPath, "w");
				await handle.writeFile(data, "utf8");
				await handle.sync();
				await handle.close();
				handle = null;
				await fs.promises.rename(tempPath, this.filePath);
				this._lastSavedState = data;
				staged?.commit();
			} catch (error) {
				if (handle) {
					try {
						await handle.close();
					} catch {
						// Ignore close failure while cleaning up.
					}
				}
				try {
					await fs.promises.unlink(tempPath);
				} catch {
					// Ignore missing temp file.
				}
				throw error;
			}
		});
		this._saveTail = run.then(
			() => {},
			() => {}
		);
		return run;
	}

	async _persistRollback(saveSeq) {
		// Another write may have persisted the optimistic state. Keep the
		// original write error for the caller even if repair fails.
		if (this._saveCount === saveSeq) return;
		try {
			await this._save();
		} catch {
			// The reported failure is the original one.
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
		return this._subs.find((sub) => sub.id === id && !sub._removed);
	}

	_snapshot(sub) {
		return {
			id: sub.id,
			url: sub.url,
			directory: sub.directory,
			downloadOptions: { ...sub.downloadOptions },
			title: sub.title,
			name: sub.name,
			intervalMinutes:
				sub.intervalMinutes ?? DEFAULT_INTERVAL_MINUTES,
			enabled: sub.enabled,
			lastCheckedAt: sub.lastCheckedAt,
			status: sub.status,
			pendingCount: sub.pending.length,
			error: sub.error,
		};
	}

	_startOp(sub) {
		const controller = new AbortController();
		const op = { controller, directory: sub.directory };
		sub._op = op;
		return op;
	}

	_cancelOp(sub, reason) {
		const op = sub._op;
		if (!op) return;
		sub._op = null;
		try {
			op.controller.abort(reason);
		} catch {
			// Ignore abort listener failures.
		}
	}

	_endOp(sub, op) {
		if (sub._op === op) {
			sub._op = null;
		}
	}

	_isActiveOp(sub, op) {
		return (
			!sub._removed &&
			this._subs.includes(sub) &&
			sub._op === op &&
			sub.directory === op.directory &&
			!op.controller.signal.aborted
		);
	}

	async _scanFolder(directory, signal) {
		const ids = new Set();
		const stack = [path.resolve(directory)];
		while (stack.length) {
			throwIfAborted(signal);
			const current = stack.pop();
			let entries;
			try {
				entries = await fs.promises.readdir(current, {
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
					stack.push(path.join(current, entry.name));
				} else if (entry.isFile()) {
					const id = mediaIdFromFilename(entry.name);
					if (id) ids.add(id);
				}
			}
		}
		return ids;
	}

	async _scanHistory(directory, signal, ids, entries) {
		const history = await this.getHistory();
		if (!Array.isArray(history)) return;
		const folder = path.resolve(directory);
		const idsByUrl = new Map(entries.filter((entry) => entry.url).map((entry) => [entry.url, entry.id]));
		for (const item of history) {
			throwIfAborted(signal);
			if (!item || typeof item !== "object") continue;
			let rawPath = null;
			if (typeof item.filePath === "string" && item.filePath.trim()) {
				rawPath = item.filePath.trim();
			} else if (typeof item.filename === "string" && item.filename.trim()) {
				rawPath = item.filename.trim();
			}
			if (!rawPath) continue;
			const resolved = path.isAbsolute(rawPath)
				? path.resolve(rawPath)
				: path.resolve(folder, rawPath);
			if (!isPathInside(folder, resolved)) continue;
			if (!MEDIA_EXTENSIONS.has(extensionOf(resolved))) continue;

			const nameId = mediaIdFromFilename(path.basename(resolved));
			const explicitId =
				typeof item.videoId === "string" && item.videoId.trim()
					? item.videoId.trim()
					: null;
			const listedId = idsByUrl.get(itemUrl(item.url));
			const urlId = listedId || extractYouTubeId(item.url);
			if (explicitId && urlId && explicitId !== urlId) continue;
			const sourceId = explicitId || urlId;
			if (sourceId && nameId && sourceId !== nameId &&
				(!listedId?.startsWith("source-") || nameId.startsWith("source-"))) continue;
			const id = sourceId || nameId;
			if (!id || ids.has(id)) continue;

			let stat;
			try {
				stat = await fs.promises.stat(resolved);
			} catch {
				continue;
			}
			if (!stat.isFile()) continue;
			ids.add(id);
		}
	}

	async _existingIds(directory, signal, entries) {
		const folderIds = await this._scanFolder(directory, signal);
		throwIfAborted(signal);
		await this._scanHistory(directory, signal, folderIds, entries);
		return folderIds;
	}

	_setError(sub, error) {
		sub.status = "error";
		sub.error = errorMessage(error);
		this._notify();
	}

	async _checkInternal(sub) {
		const op = this._startOp(sub);
		const signal = op.controller.signal;
		sub.forceCheck = false;
		try {
			sub.status = "checking";
			sub.error = null;
			this._notify();

			let rawListing;
			try {
				rawListing = await this.listEntries(sub.url, signal);
			} catch (error) {
				if (!this._isActiveOp(sub, op) || signal.aborted) {
					return this._find(sub.id) ? this._snapshot(sub) : null;
				}
				sub.lastAttemptAt = this.now();
				this._setError(sub, error);
				return this._snapshot(sub);
			}
			if (!this._isActiveOp(sub, op)) {
				return this._find(sub.id) ? this._snapshot(sub) : null;
			}

			let listing;
			try {
				listing = normalizeListing(rawListing);
			} catch (error) {
				sub.lastAttemptAt = this.now();
				this._setError(sub, error);
				return this._snapshot(sub);
			}
			this._scans.set(sub.id, listing.entries);
			// A backup can request retries, but only the source listing supplies
			// the URLs and proves which items belong to the subscription.
			if (sub.pending.some((entry) => entry.unverified)) {
				const listed = new Map(listing.entries.map((entry) => [entry.id, entry]));
				await this._save(() => {
					if (!this._isActiveOp(sub, op)) return;
					const knownIds = new Set(sub.knownIds);
					const pending = sub.pending.flatMap((entry) => {
						if (!entry.unverified) return [entry];
						const verified = listed.get(entry.id);
						if (verified) return [verified];
						knownIds.delete(entry.id);
						return [];
					});
					const tracking = { pending, knownIds };
					return {
						subs: this._subs.map((item) => item === sub ? { ...sub, ...tracking } : item),
						commit: () => { Object.assign(sub, tracking); },
					};
				});
				if (!this._isActiveOp(sub, op)) {
					return this._find(sub.id) ? this._snapshot(sub) : null;
				}
			}

			let existing = null;
			let scanError = null;
			try {
				existing = await this._existingIds(sub.directory, signal, [...sub.pending, ...listing.entries]);
			} catch (error) {
				if (!this._isActiveOp(sub, op) || signal.aborted) {
					return this._find(sub.id) ? this._snapshot(sub) : null;
				}
				scanError = error;
			}
			if (!this._isActiveOp(sub, op)) {
				return this._find(sub.id) ? this._snapshot(sub) : null;
			}

			let changed = false;
			if (!sub.baselineDone) {
				if (scanError) {
					sub.lastAttemptAt = this.now();
					this._setError(sub, scanError);
					return this._snapshot(sub);
				}
				sub.baselineDone = true;
				if (listing.title) {
					sub.title = listing.title;
				}
				for (const entry of listing.entries) {
					if (sub.includeExisting && !existing.has(entry.id) && !sub.knownIds.has(entry.id)) {
						sub.pending.push({ ...entry });
					}
					sub.knownIds.add(entry.id);
				}
				for (const id of existing) {
					sub.knownIds.add(id);
				}
				changed = true;
			} else {
				if (listing.title && listing.title !== sub.title) {
					sub.title = listing.title;
					changed = true;
				}
				if (existing) {
					for (const id of existing) {
						if (!sub.knownIds.has(id)) {
							sub.knownIds.add(id);
							changed = true;
						}
					}
				}
				const existingSet = existing || new Set();
				const pendingIds = new Set(
					sub.pending.map((entry) => entry.id)
				);
				for (const entry of listing.entries) {
					if (
						sub.knownIds.has(entry.id) ||
						existingSet.has(entry.id) ||
						pendingIds.has(entry.id)
					) {
						continue;
					}
					sub.pending.push({ ...entry });
					pendingIds.add(entry.id);
					sub.knownIds.add(entry.id);
					changed = true;
				}
				if (scanError) {
					if (changed) {
						await this._save();
					}
					if (!this._isActiveOp(sub, op)) {
						return this._find(sub.id) ? this._snapshot(sub) : null;
					}
					sub.lastAttemptAt = this.now();
					if (sub.pending.length) {
						sub.lastPendingFailureAt = this.now();
					}
					this._setError(sub, scanError);
					return this._snapshot(sub);
				}
			}

			const checkedAt = this.now();
			sub.lastCheckedAt = checkedAt;
			sub.lastAttemptAt = checkedAt;
			await this._save();
			if (!this._isActiveOp(sub, op)) {
				return this._find(sub.id) ? this._snapshot(sub) : null;
			}
			sub.error = null;
			sub.status = "idle";
			this._notify();

			if (sub.enabled) {
				await this._drainInternal(sub, op, {
					existingIds: existing,
				});
			} else if (!sub.pending.length) {
				sub.lastPendingFailureAt = null;
			}
			if (this._isActiveOp(sub, op) && sub.status === "downloading") {
				sub.status = "idle";
				this._notify();
			}
			return this._find(sub.id) ? this._snapshot(sub) : null;
		} catch (error) {
			if (!this._isActiveOp(sub, op) || signal.aborted) {
				return this._find(sub.id) ? this._snapshot(sub) : null;
			}
			sub.lastAttemptAt = this.now();
			if (sub.pending.length) {
				sub.lastPendingFailureAt = this.now();
			}
			this._setError(sub, error);
			return this._snapshot(sub);
		} finally {
			this._endOp(sub, op);
		}
	}

	async _drainInternal(sub, op, options = {}) {
		const { ignorePause = false, onlyIds = null, existingIds } = options;
		const signal = op.controller.signal;
		if (!ignorePause && !sub.enabled) return;
		if (!sub.pending.length) {
			sub.lastPendingFailureAt = null;
			return;
		}

		let existing;
		try {
			existing = existingIds ?? await this._existingIds(sub.directory, signal, sub.pending);
		} catch (error) {
			if (this._isActiveOp(sub, op) && sub.pending.length) {
				sub.lastPendingFailureAt = this.now();
			}
			throw error;
		}
		if (!this._isActiveOp(sub, op)) return;

		const beforeReconcile = sub.pending;
		sub.pending = beforeReconcile.filter(({ id, unverified }) => {
			if (unverified || !existing.has(id)) return true;
			sub.knownIds.add(id);
			return false;
		});
		// Confirm that the queue is durable before dispatching any downloads.
		try {
			await this._save();
		} catch (error) {
			sub.pending = beforeReconcile;
			throw error;
		}
		if (!this._isActiveOp(sub, op)) return;
		if (sub.pending.length !== beforeReconcile.length) {
			if (!sub.pending.length && sub.status === "downloading") {
				sub.status = "idle";
				sub.error = null;
			}
			this._notify();
		}

		let lastFailure = null;
		for (const entry of sub.pending) {
			if (!this._isActiveOp(sub, op) || (!ignorePause && !sub.enabled)) break;
			if (entry.unverified || (onlyIds && !onlyIds.has(entry.id))) continue;
			sub.status = "downloading";
			sub.error = null;
			this._notify();

			try {
				await this.download(this._snapshot(sub), { ...entry }, signal);
			} catch (error) {
				if (!this._isActiveOp(sub, op)) return;
				lastFailure = error;
				sub.lastPendingFailureAt = this.now();
				sub.status = "error";
				sub.error = errorMessage(error);
				this._notify();
				continue;
			}
			if (!this._isActiveOp(sub, op)) return;

			const previous = sub.pending;
			sub.pending = previous.filter((item) => item.id !== entry.id);
			sub.knownIds.add(entry.id);
			try {
				await this._save();
			} catch (error) {
				sub.pending = previous;
				throw error;
			}
			if (!this._isActiveOp(sub, op)) return;
			if (!sub.pending.length && sub.status === "downloading") {
				sub.status = "idle";
				sub.error = null;
			}
			this._notify();
		}

		if (this._isActiveOp(sub, op)) {
			if (!sub.pending.length) {
				sub.lastPendingFailureAt = null;
			}
			if (lastFailure) {
				sub.status = "error";
				sub.error = errorMessage(lastFailure);
				this._notify();
			} else if (sub.status === "downloading") {
				sub.status = "idle";
				this._notify();
			}
		}
	}

	async _retryPendingInternal(sub) {
		const op = this._startOp(sub);
		try {
			sub.error = null;
			this._notify();
			await this._drainInternal(sub, op, {
				ignorePause: false,
				onlyIds: null,
			});
			if (this._isActiveOp(sub, op) && sub.status !== "error") {
				sub.status = "idle";
				sub.error = null;
				this._notify();
			}
		} catch (error) {
			if (!this._isActiveOp(sub, op) || op.controller.signal.aborted) {
				return;
			}
			if (sub.pending.length) {
				sub.lastPendingFailureAt = this.now();
			}
			this._setError(sub, error);
		} finally {
			this._endOp(sub, op);
		}
	}

	async _scanInternal(sub) {
		const op = this._startOp(sub);
		const signal = op.controller.signal;
		try {
			sub.status = "scanning";
			sub.error = null;
			this._notify();
			const rawListing = await this.listEntries(sub.url, signal);
			if (!this._isActiveOp(sub, op)) return [];
			const listing = normalizeListing(rawListing);
			const existing = await this._existingIds(sub.directory, signal, listing.entries);
			if (!this._isActiveOp(sub, op)) return [];
			this._scans.set(sub.id, listing.entries);
			const missing = listing.entries
				.filter((entry) => !existing.has(entry.id))
				.map((entry) => ({ ...entry }));
			sub.status = "idle";
			sub.error = null;
			this._notify();
			return missing;
		} catch (error) {
			if (!this._isActiveOp(sub, op) || signal.aborted) {
				throw abortError();
			}
			this._setError(sub, error);
			throw error instanceof Error ? error : new Error(errorMessage(error));
		} finally {
			this._endOp(sub, op);
		}
	}

	async _backfillInternal(sub, videoIds) {
		const ids = [];
		const seen = new Set();
		for (const value of videoIds) {
			if (value == null) continue;
			const id = String(value).trim();
			if (!id || seen.has(id)) continue;
			seen.add(id);
			ids.push(id);
		}
		if (!ids.length) return this._snapshot(sub);

		const op = this._startOp(sub);
		const signal = op.controller.signal;
		let accepted = false;
		try {
			let entriesById = new Map(
				(this._scans.get(sub.id) || []).map((entry) => [entry.id, entry])
			);
			if (ids.some((id) => !entriesById.has(id))) {
				sub.status = "scanning";
				sub.error = null;
				this._notify();
				const rawListing = await this.listEntries(sub.url, signal);
				if (!this._isActiveOp(sub, op)) {
					return this._find(sub.id) ? this._snapshot(sub) : null;
				}
				const listing = normalizeListing(rawListing);
				this._scans.set(sub.id, listing.entries);
				entriesById = new Map(
					listing.entries.map((entry) => [entry.id, entry])
				);
			}

			const selected = [];
			for (const id of ids) {
				const entry = entriesById.get(id);
				if (!entry) {
					throw new Error(
						`Video not found in latest source listing: ${id}`
					);
				}
				selected.push(entry);
			}

			let existing = null;
			const paused = !sub.enabled;
			try {
				const candidates = paused
					? selected
					: [...sub.pending.filter((entry) => !entry.unverified), ...selected];
				existing = await this._existingIds(sub.directory, signal, candidates);
			} catch (error) {
				if (!this._isActiveOp(sub, op) || signal.aborted) {
					return this._find(sub.id) ? this._snapshot(sub) : null;
				}
				existing = null;
			}
			if (!this._isActiveOp(sub, op)) {
				return this._find(sub.id) ? this._snapshot(sub) : null;
			}

			await this._save(() => {
				if (!this._isActiveOp(sub, op)) return;
				const pending = new Map(sub.pending.map((entry) => [entry.id, entry]));
				const knownIds = new Set(sub.knownIds);
				for (const entry of selected) {
					knownIds.add(entry.id);
					if (existing?.has(entry.id)) pending.delete(entry.id);
					else pending.set(entry.id, entry);
				}
				const tracking = { pending: [...pending.values()], knownIds };
				return {
					subs: this._subs.map((item) => item === sub ? { ...sub, ...tracking } : item),
					commit: () => {
						Object.assign(sub, tracking);
						accepted = true;
					},
				};
			});
			if (!this._isActiveOp(sub, op)) {
				return this._find(sub.id) ? this._snapshot(sub) : null;
			}
			sub.error = null;
			sub.status = sub.pending.length ? "downloading" : "idle";
			this._notify();

			await this._drainInternal(sub, op, {
				ignorePause: true,
				onlyIds: paused ? seen : null,
				existingIds: existing,
			});
			if (this._isActiveOp(sub, op) && sub.status === "downloading") {
				sub.status = "idle";
				this._notify();
			}
			return this._find(sub.id) ? this._snapshot(sub) : null;
		} catch (error) {
			if (!this._isActiveOp(sub, op) || signal.aborted) {
				return this._find(sub.id) ? this._snapshot(sub) : null;
			}
			if (sub.pending.length) {
				sub.lastPendingFailureAt = this.now();
			}
			this._setError(sub, error);
			if (accepted) return this._snapshot(sub);
			throw error;
		} finally {
			this._endOp(sub, op);
		}
	}

	_requestScheduled() {
		if (!this._started) return;
		if (this._scheduledActive) {
			this._scheduledAgain = true;
			return;
		}
		this._scheduledActive = true;
		const job = this._enqueueJob(() => this._runScheduled());
		const finish = () => {
			this._scheduledActive = false;
			if (this._scheduledAgain && this._started) {
				this._scheduledAgain = false;
				this._requestScheduled();
			} else {
				this._scheduledAgain = false;
			}
		};
		job.then(finish, finish);
	}

	_schedulePrompt() {
		if (!this._started || this._promptTimer) return;
		this._promptTimer = setTimeout(() => {
			this._promptTimer = null;
			if (this._started) this._requestScheduled();
		}, 0);
		if (this._promptTimer.unref) this._promptTimer.unref();
	}

	async _runScheduled() {
		await this._ready;
		const ids = this._subs.map((sub) => sub.id);
		for (const id of ids) {
			if (!this._started) break;
			const sub = this._find(id);
			if (!sub || !sub.enabled || sub._destinationChanging) continue;
			const now = this.now();
			const lastChecked = sub.lastCheckedAt;
			const lastAttempt = sub.lastAttemptAt;
			const lastActivity =
				lastChecked == null && lastAttempt == null
					? null
					: Math.max(lastChecked ?? 0, lastAttempt ?? 0);
			const neverAttempted = lastActivity == null;
			if (sub.intervalMinutes === 0) {
				// Manual-only: allow the first baseline check, then never poll.
				if (neverAttempted && !sub.baselineDone) {
					await this._checkInternal(sub);
				}
				continue;
			}
			const intervalMs =
				sub.intervalMinutes == null
					? this.intervalMs
					: sub.intervalMinutes * 60 * 1000;
			const due =
				sub.forceCheck ||
				neverAttempted ||
				now - lastActivity >= intervalMs;
			if (due) {
				await this._checkInternal(sub);
			} else if (sub.pending.some((entry) => !entry.unverified)) {
				const retryPending =
					sub.lastPendingFailureAt == null ||
					now - sub.lastPendingFailureAt >= intervalMs;
				if (retryPending) {
					await this._retryPendingInternal(sub);
				}
			}
		}
	}

	async list() {
		await this._ready;
		return this._subs
			.filter((sub) => !sub._removed)
			.map((sub) => this._snapshot(sub));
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
		const sub = {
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
			_op: null,
			_removed: false,
		};
		await this._save(() => ({
			subs: [...this._subs, sub],
			commit: () => { this._subs.push(sub); },
		}));
		this._notify();
		this._schedulePrompt();
		return this._snapshot(sub);
	}

	async update(id, patch = {}) {
		await this._ready;
		if (this._stopping) throw new Error("Subscriptions are stopping");
		// Compare and roll back settings against the outcome of the previous
		// edit, without waiting behind the download queue.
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
		const sub = this._find(id);
		if (!sub) throw new Error("Subscription not found");
		// Validate the whole patch before touching live state so a rejected
		// combined update cannot leave part of it applied.
		const nextName = Object.hasOwn(patch, "name")
			? normalizeName(patch.name)
			: sub.name;
		const nextInterval = Object.hasOwn(patch, "intervalMinutes")
			? normalizeIntervalInput(patch.intervalMinutes)
			: undefined;
		let nextDirectory = sub.directory;
		if (Object.hasOwn(patch, "directory")) {
			if (
				typeof patch.directory !== "string" ||
				!patch.directory.trim()
			) {
				throw new Error("Destination directory is required");
			}
			nextDirectory = path.resolve(patch.directory.trim());
		}
		let nextEnabled = sub.enabled;
		if (Object.hasOwn(patch, "enabled")) {
			if (typeof patch.enabled !== "boolean") {
				throw new TypeError("enabled must be a boolean");
			}
			nextEnabled = patch.enabled;
		}
		const nextDownloadOptions = Object.hasOwn(patch, "downloadOptions")
			? normalizeDownloadOptions(patch.downloadOptions)
			: null;

		const directoryChanged = nextDirectory !== sub.directory;
		const enableChanged = nextEnabled !== sub.enabled;
		const optionsChanged = nextDownloadOptions !== null;
		const nameChanged = nextName !== sub.name;
		const intervalChanged =
			nextInterval !== undefined && nextInterval !== sub.intervalMinutes;
		if (
			!directoryChanged &&
			!enableChanged &&
			!optionsChanged &&
			!nameChanged &&
			!intervalChanged
		) {
			return this._snapshot(sub);
		}
		const previous = new Map();
		const set = (field, value) => {
			if (sub[field] === value) return;
			previous.set(field, { from: sub[field], to: value });
			sub[field] = value;
		};
		let abortReason = null;
		if (directoryChanged) {
			sub._destinationChanging = true;
			set("lastPendingFailureAt", null);
			set("forceCheck", true);
			abortReason = "destination-changed";
		}
		const resuming = enableChanged && nextEnabled;
		if (enableChanged && !nextEnabled) {
			set("enabled", false);
			abortReason = abortReason || "paused";
		}
		if (optionsChanged) set("downloadOptions", nextDownloadOptions);
		if (nameChanged) set("name", nextName);
		if (intervalChanged) set("intervalMinutes", nextInterval);
		if (abortReason) {
			this._cancelOp(sub, abortReason);
			sub.status = "idle";
			sub.error = null;
		}
		const saving = directoryChanged || resuming
			? this._save(() => ({
					subs: this._subs.map((item) =>
						item === sub ? { ...sub, directory: nextDirectory, enabled: nextEnabled } : item
					),
					commit: () => {
						if (directoryChanged) sub.directory = nextDirectory;
						if (resuming) {
							sub.enabled = true;
							sub.lastPendingFailureAt = null;
							sub.forceCheck = true;
						}
					},
				}))
			: this._save();
		const saveSeq = this._saveCount;
		try {
			await saving;
		} catch (error) {
			// The scheduler can still change its own flags during a save.
			for (const [field, { from, to }] of previous) {
				if (sub[field] === to) sub[field] = from;
			}
			this._notify();
			await this._persistRollback(saveSeq);
			throw error;
		} finally {
			if (directoryChanged) {
				sub._destinationChanging = false;
				if (sub.enabled) this._schedulePrompt();
			}
		}
		this._notify();
		if (
			this._started &&
			sub.enabled &&
			(enableChanged || intervalChanged)
		) {
			this._schedulePrompt();
		}
		return this._snapshot(sub);
	}

	async remove(id) {
		await this._ready;
		const index = this._subs.findIndex(
			(sub) => sub.id === id && !sub._removed
		);
		if (index === -1) return false;
		const sub = this._subs[index];
		const scan = this._scans.get(id);
		this._cancelOp(sub, "removed");
		sub._removed = true;
		this._subs.splice(index, 1);
		this._scans.delete(id);
		const saving = this._save();
		const saveSeq = this._saveCount;
		try {
			await saving;
		} catch (error) {
			// Restore the subscription so a failed write leaves removal
			// retryable instead of silently succeeding as a no-op.
			sub._removed = false;
			this._subs.splice(Math.min(index, this._subs.length), 0, sub);
			if (scan !== undefined) this._scans.set(id, scan);
			// The canceled operation never clears its busy status, so make the
			// restored subscription usable for Check now and Scan again.
			if (["checking", "scanning", "downloading"].includes(sub.status)) {
				sub.status = "idle";
				sub.error = null;
			}
			this._notify();
			await this._persistRollback(saveSeq);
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
		const sub = this._find(id);
		if (!sub) throw new Error("Subscription not found");
		return operation(sub);
	}

	async check(id) {
		const epoch = this._jobEpoch;
		await this._ready;
		if (!this._find(id)) throw new Error("Subscription not found");
		return this._enqueueJob(
			() => this._runForJob(id, epoch, (sub) => this._checkInternal(sub)),
			epoch
		);
	}

	async scan(id) {
		const epoch = this._jobEpoch;
		await this._ready;
		if (!this._find(id)) throw new Error("Subscription not found");
		return this._enqueueJob(
			() => this._runForJob(id, epoch, (sub) => this._scanInternal(sub)),
			epoch
		);
	}

	async backfill(id, videoIds) {
		const epoch = this._jobEpoch;
		await this._ready;
		if (!this._find(id)) throw new Error("Subscription not found");
		if (!Array.isArray(videoIds)) {
			throw new TypeError("videoIds must be an array");
		}
		return this._enqueueJob(
			() => this._runForJob(id, epoch, (sub) => this._backfillInternal(sub, videoIds)),
			epoch
		);
	}

	async exportBackup() {
		await this._ready;
		return {
			version: BACKUP_VERSION,
			subscriptions: this._subs
				.filter((sub) => !sub._removed)
				.map((sub) => ({
					url: sub.url,
					directory: sub.directory,
					name: sub.name,
					intervalMinutes:
						sub.intervalMinutes ?? DEFAULT_INTERVAL_MINUTES,
					includeExisting: sub.includeExisting,
					downloadOptions: { ...sub.downloadOptions },
					title: sub.title,
					lastCheckedAt: sub.lastCheckedAt,
					baselineDone: sub.baselineDone,
					knownIds: Array.from(sub.knownIds),
					pending: sub.pending.map(({ id, title, url }) => ({ id, title, url })),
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
		// Validate every entry before mutating anything.
		const keys = new Set(
			this._subs
				.filter((sub) => !sub._removed)
				.map(
					(sub) => `${sub.url}\n${directoryKey(sub.directory)}`
				)
		);
		const definitions = [];
		let skipped = 0;
		for (const [index, raw] of data.subscriptions.entries()) {
			const definition = normalizeBackupSubscription(raw, index);
			const key = `${definition.url}\n${directoryKey(definition.directory)}`;
			if (keys.has(key)) {
				skipped += 1;
				continue;
			}
			keys.add(key);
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
			_op: null,
			_removed: false,
		}));
		if (added.length) {
			this._subs = this._subs.concat(added);
			const saving = this._save();
			const saveSeq = this._saveCount;
			try {
				await saving;
			} catch (error) {
				for (const sub of added) sub._removed = true;
				this._subs = this._subs.filter((sub) => !sub._removed);
				await this._persistRollback(saveSeq);
				throw error;
			}
			this._notify();
		}
		return { imported: added.length, skipped };
	}

	start() {
		if (this._started) return;
		this._started = true;
		this._schedulePrompt();
		const heartbeatMs = Math.min(this.intervalMs, MAX_HEARTBEAT_MS);
		this._timer = setInterval(() => {
			this._requestScheduled();
		}, heartbeatMs);
		if (this._timer.unref) this._timer.unref();
	}

	stop() {
		if (this._stopPromise) return this._stopPromise;
		this._stopping = true;
		this._started = false;
		this._scheduledAgain = false;
		this._jobEpoch += 1;
		if (this._timer) {
			clearInterval(this._timer);
			this._timer = null;
		}
		if (this._promptTimer) {
			clearTimeout(this._promptTimer);
			this._promptTimer = null;
		}
		const run = (async () => {
			try {
				await this._ready;
				let notified = false;
				for (const sub of this._subs) {
					if (sub._op) {
						this._cancelOp(sub, "stopped");
						sub.status = "idle";
						sub.error = null;
						notified = true;
					}
				}
				if (notified) this._notify();
				await this._jobTail;
				await Promise.all(this._settingsWrites.values());
				await this._saveTail;
			} finally {
				this._stopping = false;
				this._stopPromise = null;
			}
		})();
		this._stopPromise = run;
		return run;
	}
}

module.exports = { Subscriptions, normalizeSource };
