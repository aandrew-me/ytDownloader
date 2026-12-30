const { test, expect } = require("@playwright/test");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { Subscriptions, normalizeSource } = require("../src/subscriptions.cjs");
const { sourceEntryId } = require("../src/subscription-entries.cjs");

const VIDEO = (id) => ({
	id,
	title: `Video ${id}`,
	url: `https://www.youtube.com/watch?v=${id}`,
});

function makeId(letter) {
	return `${letter}1234567890`;
}

async function waitFor(check, timeout = 3000) {
	const deadline = Date.now() + timeout;
	while (Date.now() < deadline) {
		const value = await check();
		if (value) return value;
		await new Promise((resolve) => setTimeout(resolve, 10));
	}
	throw new Error("Timed out waiting for condition");
}

function createHarness() {
	const root = fs.mkdtempSync(path.join(os.tmpdir(), "yt-subscriptions-"));
	const media = path.join(root, "media");
	fs.mkdirSync(media);
	const filePath = path.join(root, "subscriptions.json");
	const state = {
		now: 1000,
		title: "Example Channel",
		entries: [],
		history: [],
		listCalls: [],
		downloadCalls: [],
		listImpl: null,
		downloadImpl: null,
	};
	const make = (overrides = {}) => {
		const manager = new Subscriptions({
			filePath,
			intervalMs: 60 * 60 * 1000,
			now: () => state.now,
			getHistory: () => state.history,
			listEntries: async (url, signal) => {
				state.listCalls.push({ url, signal });
				if (state.listImpl) return state.listImpl(url, signal);
				return {
					title: state.title,
					entries: state.entries.map((entry) => ({ ...entry })),
				};
			},
			download: async (subscription, entry, signal) => {
				state.downloadCalls.push({ subscription, entry, signal });
				if (state.downloadImpl) {
					return state.downloadImpl(subscription, entry, signal);
				}
				const finalPath = path.join(
					subscription.directory,
					`${entry.title} [${entry.id}].mp4`
				);
				fs.writeFileSync(finalPath, "video");
				state.history.unshift({
					title: entry.title,
					url: entry.url,
					filePath: finalPath,
					filename: path.basename(finalPath),
				});
				return finalPath;
			},
			...overrides,
		});
		return manager;
	};
	const cleanup = () => {
		fs.rmSync(root, { recursive: true, force: true });
	};
	return { root, media, filePath, state, make, cleanup };
}

function patchFileWrites(h, intercept) {
	const originalRename = fs.promises.rename;
	fs.promises.rename = async (source, destination) => {
		if (destination === h.filePath) {
			return intercept(source, destination, originalRename);
		}
		return originalRename(source, destination);
	};
	return () => {
		fs.promises.rename = originalRename;
	};
}

function failNextFileWrite(h, message = "Disk full") {
	let fail = true;
	return patchFileWrites(h, (source, destination, rename) => {
		if (fail) {
			fail = false;
			throw new Error(message);
		}
		return rename(source, destination);
	});
}


test("restores a queued non-YouTube download and checks its collection for missing items", async () => {
	const h = createHarness();
	const manager = h.make();
	const source = "https://vimeo.com/channels/example";
	const videoUrl = "https://vimeo.com/1234";
	const pending = { id: sourceEntryId("1234", videoUrl), title: "First video", url: videoUrl };
	const substituted = { ...pending, url: "https://other.example/unrelated" };
	const historyUrl = "https://vimeo.com/5678";
	const existing = { id: sourceEntryId("5678", historyUrl), title: "Second video", url: historyUrl };
	const historyFile = path.join(h.media, "Renamed [5678].mp4");
	const invalid = { ...pending, id: sourceEntryId("invalid", videoUrl), url: "file:///tmp/video" };

	try {
		fs.writeFileSync(historyFile, "video");
		h.state.history = [{ filePath: historyFile, url: historyUrl }];
		h.state.entries = [pending, existing];
		await manager.importBackup({
			version: 1,
			subscriptions: [{
				url: source,
				directory: h.media,
				baselineDone: true,
				knownIds: [existing.id],
				pending: [substituted, invalid],
			}],
		});
		const [sub] = await manager.list();
		expect(sub).toMatchObject({ enabled: false, pendingCount: 1 });
		const backup = await manager.exportBackup();
		expect(backup.subscriptions[0].pending).toEqual([substituted]);
		expect(await manager.scan(sub.id)).toEqual([pending]);

		await manager.backfill(sub.id, [pending.id]);
		expect(h.state.downloadCalls.map(({ entry }) => entry)).toEqual([pending]);
		h.state.history = [];
		fs.unlinkSync(historyFile);
		expect(await manager.scan(sub.id)).toEqual([existing]);
	} finally {
		await manager.stop();
		h.cleanup();
	}
});

test("restore verification persists even when the first destination scan fails", async () => {
	const h = createHarness();
	let manager = h.make();
	const listed = VIDEO(makeId("A"));
	const unlisted = VIDEO(makeId("B"));
	try {
		await manager.importBackup({
			version: 1,
			subscriptions: [{
				url: "https://www.youtube.com/@example",
				directory: path.join(h.media, "missing"),
				pending: [listed, unlisted],
			}],
		});
		const [sub] = await manager.list();
		h.state.entries = [listed];
		expect(await manager.check(sub.id)).toMatchObject({
			status: "error", lastCheckedAt: null, pendingCount: 1,
		});
		await manager.stop();
		const [saved] = JSON.parse(fs.readFileSync(h.filePath, "utf8")).subscriptions;
		expect(saved.pending).toEqual([listed]);
		expect(saved.knownIds).toEqual([listed.id]);

		manager = h.make();
		expect((await manager.list())[0]).toMatchObject({ lastCheckedAt: null, pendingCount: 1 });
		expect(h.state.downloadCalls).toEqual([]);
	} finally {
		await manager.stop();
		h.cleanup();
	}
});

test("resuming a restored YouTube subscription verifies queued IDs against its source", async () => {
	const h = createHarness();
	let manager = h.make();
	const listed = VIDEO(makeId("A"));
	const unlisted = VIDEO(makeId("B"));
	try {
		await manager.importBackup({
			version: 1,
			subscriptions: [{
				url: "https://www.youtube.com/@example",
				directory: h.media,
				lastCheckedAt: h.state.now - 10,
				pending: [listed, unlisted],
			}],
		});
		await manager.stop();
		manager = h.make();
		const [sub] = await manager.list();
		h.state.listImpl = () => { throw new Error("Source unavailable"); };
		await manager.update(sub.id, { enabled: true });
		manager._started = true;
		await manager._runScheduled();
		expect((await manager.list())[0]).toMatchObject({
			enabled: true, status: "error", error: "Source unavailable",
			lastCheckedAt: null, pendingCount: 2,
		});
		expect(manager._subs[0]).toMatchObject({
			lastAttemptAt: h.state.now, lastPendingFailureAt: null, forceCheck: false,
		});
		// The listing is no longer due and there is no download retry cooldown.
		await manager._runScheduled();
		expect(h.state.listCalls).toHaveLength(1);
		expect(h.state.downloadCalls).toEqual([]);

		h.state.listImpl = null;
		h.state.entries = [listed];
		h.state.now += 60 * 60 * 1000;
		await manager._runScheduled();
		expect(h.state.downloadCalls.map(({ entry }) => entry)).toEqual([listed]);
		expect((await manager.list())[0].pendingCount).toBe(0);
	} finally {
		await manager.stop();
		h.cleanup();
	}
});

test("a resume that fails to save never makes the source eligible for polling", async () => {
	const h = createHarness();
	const manager = h.make();
	let releaseWrite;
	let restore = () => {};
	try {
		await manager.importBackup({
			version: 1,
			subscriptions: [{ url: "https://www.youtube.com/@example", directory: h.media }],
		});
		const [sub] = await manager.list();
		let writeStarted;
		const started = new Promise((resolve) => { writeStarted = resolve; });
		const gate = new Promise((resolve) => { releaseWrite = resolve; });
		restore = patchFileWrites(h, async () => {
			writeStarted();
			await gate;
			throw new Error("Disk full");
		});
		const resumed = manager.update(sub.id, { enabled: true });
		const rejected = expect(resumed).rejects.toThrow("Disk full");
		await started;
		h.state.listImpl = () => { throw new Error("Listing called"); };
		manager._started = true;
		await manager._runScheduled();
		expect(h.state.listCalls).toEqual([]);
		expect((await manager.list())[0].enabled).toBe(false);
		manager._started = false;
		releaseWrite();
		await rejected;
		restore();

		h.state.listImpl = null;
		await manager.update(sub.id, { enabled: true });
		manager._started = true;
		await manager._runScheduled();
		expect(h.state.listCalls).toHaveLength(1);
	} finally {
		releaseWrite?.();
		restore();
		await manager.stop();
		h.cleanup();
	}
});

test("a restored backlog uses the destination to establish which items are already present", async () => {
	const h = createHarness();
	const manager = h.make();
	const present = VIDEO(makeId("A"));
	const missing = VIDEO(makeId("B"));
	try {
		await manager.importBackup({
			version: 1,
			subscriptions: [{
				url: "https://www.youtube.com/@example", directory: h.media, includeExisting: true,
				baselineDone: true, lastCheckedAt: h.state.now, knownIds: [missing.id],
			}],
		});
		const [sub] = await manager.list();
		expect(sub.lastCheckedAt).toBeNull();
		expect((await manager.exportBackup()).subscriptions[0]).toMatchObject({
			baselineDone: false, knownIds: [],
		});
		fs.writeFileSync(path.join(h.media, `Present [${present.id}].mp4`), "video");
		h.state.entries = [present, missing];
		await manager.update(sub.id, { enabled: true });
		manager._started = true;
		await manager._runScheduled();
		expect(h.state.downloadCalls.map(({ entry }) => entry)).toEqual([missing]);
	} finally {
		await manager.stop();
		h.cleanup();
	}
});

test("enabled backfill reconciles history for an unselected queued item before draining", async () => {
	const h = createHarness();
	const manager = h.make();
	const videoUrl = "https://vimeo.com/1234";
	const queued = { id: sourceEntryId("1234", videoUrl), title: "Queued", url: videoUrl };
	const selectedUrl = "https://vimeo.com/5678";
	const selected = { id: sourceEntryId("5678", selectedUrl), title: "Selected", url: selectedUrl };
	try {
		const sub = await manager.create({
			url: "https://vimeo.com/channels/example", directory: h.media, includeExisting: true,
		});
		h.state.entries = [queued];
		h.state.downloadImpl = () => { throw new Error("Offline"); };
		await manager.check(sub.id);
		expect((await manager.list())[0].pendingCount).toBe(1);

		const manualFile = path.join(h.media, "Manual download.mp4");
		fs.writeFileSync(manualFile, "video");
		h.state.history = [{ filePath: manualFile, url: videoUrl }];
		h.state.entries = [queued, selected];
		h.state.downloadImpl = null;
		h.state.downloadCalls = [];
		await manager.backfill(sub.id, [selected.id]);
		expect(h.state.downloadCalls.map(({ entry }) => entry)).toEqual([selected]);
		expect((await manager.list())[0].pendingCount).toBe(0);
	} finally {
		await manager.stop();
		h.cleanup();
	}
});

test("a rejected backfill never becomes eligible through a later successful save", async () => {
	const h = createHarness();
	const manager = h.make();
	try {
		const sub = await manager.create({ url: "https://www.youtube.com/@example", directory: h.media });
		await manager.update(sub.id, { enabled: false });
		const entry = VIDEO(makeId("A"));
		h.state.entries = [entry];
		await manager.scan(sub.id);
		const restore = failNextFileWrite(h);
		try {
			await expect(manager.backfill(sub.id, [entry.id])).rejects.toThrow("Disk full");
		} finally {
			restore();
		}
		await manager.update(sub.id, { name: "Renamed" });
		const [saved] = (await manager.exportBackup()).subscriptions;
		expect(saved.pending).toEqual([]);
		expect(saved.knownIds).toEqual([]);
		expect(JSON.parse(fs.readFileSync(h.filePath, "utf8")).subscriptions[0])
			.toMatchObject({ pending: [], knownIds: [] });
		expect(h.state.downloadCalls).toEqual([]);
		await manager.backfill(sub.id, [entry.id]);
		expect(h.state.downloadCalls.map(({ entry }) => entry)).toEqual([entry]);
	} finally {
		await manager.stop();
		h.cleanup();
	}
});

test("a scheduled drain cannot reconcile against a destination that fails to save", async () => {
	const h = createHarness();
	const manager = h.make();
	let restore = () => {};
	let releaseWrite;
	let scheduled;
	try {
		const sub = await manager.create({
			url: "https://www.youtube.com/@example", directory: h.media, includeExisting: true,
		});
		const entry = VIDEO(makeId("A"));
		h.state.entries = [entry];
		h.state.downloadImpl = () => { throw new Error("Offline"); };
		await manager.check(sub.id);
		expect((await manager.list())[0].pendingCount).toBe(1);
		h.state.now += 60 * 60 * 1000;
		const other = path.join(h.root, "other");
		fs.mkdirSync(other);
		fs.writeFileSync(path.join(other, `Existing [${entry.id}].mp4`), "video");

		let writeStarted;
		const started = new Promise((resolve) => { writeStarted = resolve; });
		const gate = new Promise((resolve) => { releaseWrite = resolve; });
		restore = patchFileWrites(h, async () => {
			writeStarted();
			await gate;
			throw new Error("Disk full");
		});
		const update = manager.update(sub.id, { directory: other });
		const rejected = expect(update).rejects.toThrow("Disk full");
		await started;
		let listingStarted;
		const listing = new Promise((resolve) => { listingStarted = resolve; });
		h.state.listImpl = () => {
			listingStarted();
			return { entries: [entry] };
		};
		manager._started = true;
		scheduled = manager._runScheduled();
		expect(await Promise.race([scheduled.then(() => "idle"), listing.then(() => "listing")]))
			.toBe("idle");
		expect((await manager.list())[0]).toMatchObject({ directory: h.media, pendingCount: 1 });
		manager._started = false;
		releaseWrite();
		await rejected;
		restore();
		h.state.downloadImpl = null;
		const listingCount = h.state.listCalls.length;
		manager._started = true;
		await manager._runScheduled();
		expect(h.state.listCalls).toHaveLength(listingCount + 1);
		expect(h.state.downloadCalls.at(-1)).toMatchObject({ subscription: { directory: h.media }, entry });
		expect((await manager.list())[0].pendingCount).toBe(0);
	} finally {
		releaseWrite?.();
		restore();
		await scheduled?.catch(() => {});
		await manager.stop();
		h.cleanup();
	}
});

test.describe("normalizeSource", () => {
	test("canonicalizes YouTube channels and playlists", () => {
		expect(
			normalizeSource("  https://www.youtube.com/@example/  ")
		).toBe("https://www.youtube.com/@example");
		expect(
			normalizeSource(
				"https://m.youtube.com/@example/videos?utm_source=x&si=abc"
			)
		).toBe("https://www.youtube.com/@example/videos");
		expect(
			normalizeSource("https://youtube.com/channel/UC1234567890/shorts")
		).toBe("https://www.youtube.com/channel/UC1234567890/shorts");
		expect(
			normalizeSource("youtube.com/c/SomeName/streams")
		).toBe("https://www.youtube.com/c/SomeName/streams");
		expect(
			normalizeSource("https://music.youtube.com/user/SomeName/featured")
		).toBe("https://www.youtube.com/user/SomeName");
		expect(
			normalizeSource("https://www.youtube.com/@例子")
		).toBe("https://www.youtube.com/@%E4%BE%8B%E5%AD%90");
		expect(
			normalizeSource(
				"https://www.youtube.com/playlist?list=PL123456789&utm_source=x&si=y"
			)
		).toBe("https://www.youtube.com/playlist?list=PL123456789");
		expect(
			normalizeSource(
				"https://music.youtube.com/watch?v=A1234567890&list=OL123456789"
			)
		).toBe("https://www.youtube.com/playlist?list=OL123456789");
	});

	test("accepts other sites without rewriting collection parameters", () => {
		expect(normalizeSource(" https://videos.example/@person?tab=uploads#latest ")).toBe(
			"https://videos.example/@person?tab=uploads#latest"
		);
	});

	test("rejects single YouTube videos, credentials, ports and unsupported tabs", () => {
		for (const value of [
			"",
			"not a url",
			"https://www.youtube.com/watch?v=A1234567890",
			"https://youtu.be/A1234567890",
			"https://www.youtube.com/",
			"https://www.youtube.com/@example/about",
			"https://www.youtube.com/@example/playlists",
			"https://www.youtube.com/@",
			"https://www.youtube.com/channel/UC123/extra/more",
			"https://www.youtube.com/playlist?list=",
			"https://www.youtube.com/playlist?list=bad%20list",
			"https://user:pass@www.youtube.com/@example",
			"https://www.youtube.com:443/@example",
			"ftp://www.youtube.com/@example",
			"https://user:pass@videos.example/playlist",
			"file:///tmp/playlist",
		]) {
			expect(() => normalizeSource(value)).toThrow();
		}
	});
});

test.describe("Subscriptions", () => {
	test("baselines existing entries on the first successful check, then queues new discoveries", async () => {
		const h = createHarness();
		const manager = h.make();
		const A = makeId("A");
		const B = makeId("B");
		const C = makeId("C");
		h.state.entries = [VIDEO(A), VIDEO(B)];
		const created = await manager.create({
			url: "https://www.youtube.com/@example/",
			directory: h.media,
		});
		expect(created.url).toBe("https://www.youtube.com/@example");
		expect(created).toEqual(
			expect.objectContaining({
				id: created.id,
				directory: h.media,
				title: "",
				enabled: true,
				lastCheckedAt: null,
				status: "idle",
				pendingCount: 0,
				error: null,
			})
		);

		manager.start();
		try {
			await waitFor(async () => {
				const [item] = await manager.list();
				return item.lastCheckedAt === 1000 && item.title === "Example Channel";
			});
			expect(h.state.downloadCalls).toHaveLength(0);
			expect(h.state.listCalls[0].url).toBe("https://www.youtube.com/@example");

			h.state.now = 5000;
			h.state.entries = [VIDEO(A), VIDEO(B), VIDEO(C)];
			const checked = await manager.check(created.id);
			expect(checked.status).toBe("idle");
			expect(checked.pendingCount).toBe(0);
			expect(checked.lastCheckedAt).toBe(5000);
			expect(h.state.downloadCalls.map((call) => call.entry.id)).toEqual([C]);

			await manager.check(created.id);
			expect(h.state.downloadCalls.map((call) => call.entry.id)).toEqual([C]);
		} finally {
			await manager.stop();
			h.cleanup();
		}
	});

	test("a failed first check does not baseline and recovers on retry", async () => {
		const h = createHarness();
		const manager = h.make();
		const A = makeId("A");
		const B = makeId("B");
		h.state.entries = [VIDEO(A)];
		const created = await manager.create({
			url: "https://www.youtube.com/@example",
			directory: h.media,
		});
		h.state.listImpl = async () => {
			throw new Error("Network unavailable");
		};
		const failed = await manager.check(created.id);
		expect(failed.status).toBe("error");
		expect(failed.error).toContain("Network unavailable");
		expect(failed.lastCheckedAt).toBeNull();

		h.state.listImpl = null;
		const recovered = await manager.check(created.id);
		expect(recovered.status).toBe("idle");
		expect(recovered.lastCheckedAt).toBe(1000);
		expect(h.state.downloadCalls).toHaveLength(0);

		h.state.entries = [VIDEO(A), VIDEO(B)];
		await manager.check(created.id);
		expect(h.state.downloadCalls.map((call) => call.entry.id)).toEqual([B]);
		h.cleanup();
	});

	test("downloads serially, persists queued entries before starting jobs, and dedups by ID", async () => {
		const h = createHarness();
		let historyReads = 0;
		const manager = h.make({
			getHistory: () => {
				historyReads += 1;
				return h.state.history;
			},
		});
		try {
			const A = makeId("A");
			const B = makeId("B");
			const C = makeId("C");
			const created = await manager.create({
				url: "https://www.youtube.com/@example",
				directory: h.media,
			});
			await manager.check(created.id);
			h.state.entries = [VIDEO(A), VIDEO(B), VIDEO(A), VIDEO(C)];

			let active = 0;
			let maxActive = 0;
			const persistedBeforeJobs = [];
			h.state.downloadImpl = async (subscription, entry) => {
				active += 1;
				maxActive = Math.max(maxActive, active);
				const stored = JSON.parse(fs.readFileSync(h.filePath, "utf8"));
				persistedBeforeJobs.push(
					stored.subscriptions[0].pending.map((item) => item.id)
				);
				await new Promise((resolve) => setTimeout(resolve, 15));
				const finalPath = path.join(
					subscription.directory,
					`Video ${entry.id} [${entry.id}].mp4`
				);
				fs.writeFileSync(finalPath, "video");
				h.state.history.unshift({ url: entry.url, filePath: finalPath });
				active -= 1;
				return finalPath;
			};

			const first = manager.check(created.id);
			const second = manager.check(created.id);
			const [firstResult, secondResult] = await Promise.all([first, second]);
			expect(firstResult.status).toBe("idle");
			expect(secondResult.status).toBe("idle");
			expect(maxActive).toBe(1);
			expect(h.state.downloadCalls.map((call) => call.entry.id)).toEqual([
				A,
				B,
				C,
			]);
			expect(persistedBeforeJobs[0]).toEqual([A, B, C]);
			expect(persistedBeforeJobs[1]).toEqual([B, C]);
			expect(persistedBeforeJobs[2]).toEqual([C]);
			expect(firstResult.pendingCount).toBe(0);
			expect(historyReads).toBe(3);
		} finally {
			await manager.stop().finally(h.cleanup);
		}
	});

	test("scan returns only missing media, is read-only, and surfaces destination errors", async () => {
		const h = createHarness();
		const manager = h.make();
		const A = makeId("A");
		const B = makeId("B");
		h.state.entries = [VIDEO(A), VIDEO(B)];
		fs.writeFileSync(path.join(h.media, `Existing [${A}].mp4`), "video");
		const created = await manager.create({
			url: "https://www.youtube.com/@example",
			directory: h.media,
		});
		await manager.check(created.id);
		const storedBefore = fs.readFileSync(h.filePath, "utf8");
		const before = (await manager.list())[0];

		const missing = await manager.scan(created.id);
		expect(missing.map((entry) => entry.id)).toEqual([B]);
		expect(manager._cachedListings.get(created.id)).toEqual(missing);
		manager.discardScan(created.id);
		expect(manager._cachedListings.has(created.id)).toBe(false);
		expect(fs.readFileSync(h.filePath, "utf8")).toBe(storedBefore);
		const after = (await manager.list())[0];
		expect(after).toEqual(before);

		fs.rmSync(h.media, { recursive: true, force: true });
		await expect(manager.scan(created.id)).rejects.toThrow(
			/Destination unavailable/
		);
		const failed = (await manager.list())[0];
		expect(failed.status).toBe("error");
		expect(failed.error).toMatch(/Destination unavailable/);

		fs.mkdirSync(h.media);
		const again = await manager.scan(created.id);
		expect(again.map((entry) => entry.id)).toEqual([A, B]);
		h.cleanup();
	});

	test("checks refresh only open scan results before backfill", async () => {
		const h = createHarness();
		const manager = h.make();
		try {
			const url = "https://vimeo.com/1234?token=old";
			const entry = { id: sourceEntryId("1234", url), title: "Old", url };
			const removed = VIDEO(makeId("A"));
			h.state.entries = [entry, removed];
			const { id } = await manager.create({ url: "https://vimeo.com/channels/example", directory: h.media });
			await manager.check(id);
			await manager.scan(id);
			await manager.update(id, { enabled: false });
			const refreshed = { ...entry, title: "Updated", url: "https://vimeo.com/1234?token=new" };
			h.state.entries = [refreshed, VIDEO(makeId("B"))];
			await manager.check(id);
			expect(manager._cachedListings.get(id)).toEqual([refreshed]);
			await expect(manager.backfill(id, [removed.id])).rejects.toThrow("Video not found in latest source listing");
			expect(h.state.downloadCalls).toHaveLength(0);
			await manager.backfill(id, [entry.id]);
			expect(h.state.downloadCalls[0].entry).toMatchObject(refreshed);
			await manager.check(id);
			expect(manager._cachedListings.has(id)).toBe(false);
		} finally {
			await manager.stop().finally(h.cleanup);
		}
	});

	test("backfill downloads explicitly selected scan results even while paused and dedups", async () => {
		const h = createHarness();
		const manager = h.make();
		try {
			const A = makeId("A");
			const B = makeId("B");
			const C = makeId("C");
			h.state.entries = [VIDEO(A), VIDEO(B)];
			const created = await manager.create({
				url: "https://www.youtube.com/@example",
				directory: h.media,
			});
			await manager.check(created.id);
			const scanned = await manager.scan(created.id);
			expect(scanned.map((entry) => entry.id)).toEqual([A, B]);

			await manager.update(created.id, { enabled: false });
			h.state.entries = [VIDEO(A), VIDEO(B), VIDEO(C)];
			const pausedCheck = await manager.check(created.id);
			expect(pausedCheck.enabled).toBe(false);
			expect(pausedCheck.pendingCount).toBe(1);
			expect(h.state.downloadCalls).toHaveLength(0);

			const backfilled = await manager.backfill(created.id, [A]);
			expect(manager._cachedListings.has(created.id)).toBe(false);
			expect(backfilled.status).toBe("idle");
			expect(h.state.downloadCalls.map((call) => call.entry.id)).toEqual([A]);
			expect(backfilled.pendingCount).toBe(1);
			const files = fs.readdirSync(h.media);
			expect(files.some((name) => name.includes(`[${A}]`))).toBe(true);
			expect(files.some((name) => name.includes(`[${C}]`))).toBe(false);

			await manager.backfill(created.id, [A]);
			expect(h.state.downloadCalls.map((call) => call.entry.id)).toEqual([A]);
		} finally {
			await manager.stop().finally(h.cleanup);
		}
	});

	test("pausing stops auto downloads and manual checks while paused queue for resume", async () => {
		const h = createHarness();
		const manager = h.make();
		const A = makeId("A");
		const B = makeId("B");
		h.state.entries = [VIDEO(A)];
		const created = await manager.create({
			url: "https://www.youtube.com/@example",
			directory: h.media,
		});
		let finishDownload;
		const activeDownload = new Promise((resolve) => { finishDownload = resolve; });
		manager.start();
		try {
			await waitFor(async () => (await manager.list())[0].lastCheckedAt === 1000);
			await manager.update(created.id, { enabled: false });
			h.state.entries = [VIDEO(A), VIDEO(B)];
			h.state.now = 2000;
			const checked = await manager.check(created.id);
			expect(checked.enabled).toBe(false);
			expect(checked.pendingCount).toBe(1);
			expect(checked.lastCheckedAt).toBe(2000);
			expect(h.state.downloadCalls).toHaveLength(0);

			await manager.update(created.id, { enabled: true });
			await waitFor(
				async () =>
					h.state.downloadCalls.length === 1 &&
					(await manager.list())[0].pendingCount === 0
			);
			expect(h.state.downloadCalls[0].entry.id).toBe(B);

			h.state.entries.push(VIDEO(makeId("C")));
			h.state.downloadImpl = () => activeDownload;
			const check = manager.check(created.id);
			const download = await waitFor(() => h.state.downloadCalls[1]);
			await expect(manager.update(created.id, { enabled: false }))
				.resolves.toMatchObject({ enabled: false, pendingCount: 1 });
			expect(download.signal.aborted).toBe(true);
			finishDownload();
			await check;
		} finally {
			finishDownload();
			await manager.stop();
			h.cleanup();
		}
	});

	test("recognizes only final media names and verified legacy history entries under the folder", async () => {
		const h = createHarness();
		const manager = h.make();
		const A = makeId("A");
		const B = makeId("B");
		const C = makeId("C");
		const D = makeId("D");
		const E = makeId("E");
		const F = makeId("F");
		const G = makeId("G");
		const H = makeId("H");
		const I = makeId("I");
		const K = makeId("K");
		const L = makeId("L");
		const M = makeId("M");
		const N = makeId("N");
		const ids = [A, B, C, D, E, F, G, H, I, K, L, M, N];
		h.state.entries = ids.map(VIDEO);
		fs.mkdirSync(path.join(h.media, "nested"));
		const createFile = (relativePath) => {
			const full = path.join(h.media, relativePath);
			fs.mkdirSync(path.dirname(full), { recursive: true });
			fs.writeFileSync(full, "media");
			return full;
		};
		createFile(`Title [${A}].mp4`);
		createFile(path.join("nested", `Nested [${B}].mkv`));
		createFile(`Partial [${C}].mp4.part`);
		createFile(`Sidecar [${D}].jpg`);
		createFile(`Metadata [${E}].info.json`);
		createFile(`Audio [${F}].m4a`);
		createFile(`No extension [${G}]`);
		const historyFile = createFile("renamed-custom-file.mp4");
		const mismatchFile = createFile(`Mismatch [${K}].mp4`);
		const outsideDir = fs.mkdtempSync(path.join(os.tmpdir(), "yt-subs-outside-"));
		const outsideFile = path.join(outsideDir, `Outside [${L}].mp4`);
		fs.writeFileSync(outsideFile, "video");
		h.state.history = [
			{
				url: `https://www.youtube.com/watch?v=${H}&t=10`,
				filePath: historyFile,
			},
			{
				url: `https://www.youtube.com/watch?v=${I}`,
				filePath: mismatchFile,
			},
			{
				url: `https://www.youtube.com/watch?v=${L}`,
				filePath: outsideFile,
			},
			{
				url: `https://www.youtube.com/watch?v=${M}`,
				filePath: path.join(h.media, `Missing [${M}].mp4`),
			},
			{
				url: `https://www.youtube.com/watch?v=${N}`,
				filePath: path.join(h.media, `Partial [${N}].mp4.part`),
			},
		];
		const created = await manager.create({
			url: "https://www.youtube.com/@example",
			directory: h.media,
		});
		await manager.check(created.id);
		expect(h.state.downloadCalls).toHaveLength(0);
		const missing = await manager.scan(created.id);
		expect(missing.map((entry) => entry.id).sort()).toEqual(
			[C, D, E, G, I, L, M, N].sort()
		);
		fs.rmSync(outsideDir, { recursive: true, force: true });
		h.cleanup();
	});

	test("missing destination surfaces an error, keeps discovered pending work, and retries after restore", async () => {
		const h = createHarness();
		const manager = h.make();
		const A = makeId("A");
		const B = makeId("B");
		h.state.entries = [VIDEO(A)];
		const created = await manager.create({
			url: "https://www.youtube.com/@example",
			directory: h.media,
		});
		await manager.check(created.id);
		fs.rmSync(h.media, { recursive: true, force: true });
		h.state.entries = [VIDEO(A), VIDEO(B)];
		const failed = await manager.check(created.id);
		expect(failed.status).toBe("error");
		expect(failed.error).toMatch(/Destination unavailable/);
		expect(failed.pendingCount).toBe(1);
		expect(h.state.downloadCalls).toHaveLength(0);

		const stored = JSON.parse(fs.readFileSync(h.filePath, "utf8"));
		expect(stored.subscriptions[0].pending.map((item) => item.id)).toEqual([B]);

		fs.mkdirSync(h.media);
		h.state.now = 3000;
		const recovered = await manager.check(created.id);
		expect(recovered.status).toBe("idle");
		expect(recovered.pendingCount).toBe(0);
		expect(recovered.error).toBeNull();
		expect(h.state.downloadCalls.map((call) => call.entry.id)).toEqual([B]);
		h.cleanup();
	});

	test("a failed download stays durably pending, does not block other entries, and resumes after restart", async () => {
		const h = createHarness();
		const manager = h.make();
		const A = makeId("A");
		const B = makeId("B");
		const C = makeId("C");
		const created = await manager.create({
			url: "https://www.youtube.com/@example",
			directory: h.media,
		});
		await manager.check(created.id);
		h.state.entries = [VIDEO(A), VIDEO(B), VIDEO(C)];
		let failA = true;
		h.state.downloadImpl = async (subscription, entry) => {
			if (entry.id === A && failA) {
				failA = false;
				throw new Error("Temporary failure for A");
			}
			const finalPath = path.join(
				subscription.directory,
				`${entry.title} [${entry.id}].mp4`
			);
			fs.writeFileSync(finalPath, "video");
			h.state.history.unshift({
				title: entry.title,
				url: entry.url,
				filePath: finalPath,
				filename: path.basename(finalPath),
			});
			return finalPath;
		};
		h.state.now = 2000;
		const result = await manager.check(created.id);
		expect(result.status).toBe("error");
		expect(result.error).toContain("Temporary failure for A");
		expect(result.pendingCount).toBe(1);
		expect(h.state.downloadCalls.map((call) => call.entry.id)).toEqual([
			A,
			B,
			C,
		]);

		const stored = JSON.parse(fs.readFileSync(h.filePath, "utf8"));
		expect(stored.subscriptions[0].pending.map((item) => item.id)).toEqual([A]);

		const restarted = h.make();
		const loaded = await restarted.list();
		expect(loaded).toHaveLength(1);
		expect(loaded[0].pendingCount).toBe(1);
		expect(loaded[0].status).toBe("idle");
		h.state.downloadCalls.length = 0;
		restarted.start();
		try {
			await waitFor(async () => {
				const [item] = await restarted.list();
				return (
					h.state.downloadCalls.length === 1 &&
					item.pendingCount === 0 &&
					item.status === "idle"
				);
			});
			expect(h.state.downloadCalls[0].entry.id).toBe(A);
			const finalState = (await restarted.list())[0];
			expect(finalState.error).toBeNull();
		} finally {
			await restarted.stop();
			h.cleanup();
		}
	});

	test("updating the destination uses the new folder and removing aborts active work", async () => {
		const h = createHarness();
		const manager = h.make();
		try {
			const A = makeId("A");
			const B = makeId("B");
			h.state.entries = [VIDEO(A)];
			const created = await manager.create({
				url: "https://www.youtube.com/@example",
				directory: h.media,
			});
			await manager.check(created.id);
			const newMedia = path.join(h.root, "new-media");
			fs.mkdirSync(newMedia);
			const updated = await manager.update(created.id, {
				directory: newMedia,
			});
			expect(updated.directory).toBe(newMedia);
			h.state.entries = [VIDEO(A), VIDEO(B)];
			await manager.check(created.id);
			expect(
				fs
					.readdirSync(newMedia)
					.some((name) => name.includes(`[${B}]`))
			).toBe(true);
			expect(fs.readdirSync(h.media)).toHaveLength(0);

			let aborted = false;
			let listStarted = false;
			h.state.listImpl = (_url, signal) =>
				new Promise((_resolve, reject) => {
					listStarted = true;
					signal.addEventListener("abort", () => {
						aborted = true;
						reject(new Error("aborted"));
					});
				});
			const activeCheck = manager.check(created.id);
			await waitFor(() => listStarted);
			await manager.remove(created.id);
			await activeCheck;
			expect(aborted).toBe(true);
			expect(await manager.list()).toEqual([]);
			const stored = JSON.parse(fs.readFileSync(h.filePath, "utf8"));
			expect(stored.subscriptions).toEqual([]);
			expect(await manager.remove(created.id)).toBe(false);
		} finally {
			await manager.stop().finally(h.cleanup);
		}
	});

	test("stop is idempotent, aborts active work, skips queued jobs, and drains storage", async () => {
		const h = createHarness();
		const manager = h.make({ intervalMs: 25 });
		const A = makeId("A");
		h.state.entries = [VIDEO(A)];
		const created = await manager.create({
			url: "https://www.youtube.com/@example",
			directory: h.media,
		});
		let aborted = false;
		let listStarted = false;
		h.state.listImpl = (_url, signal) =>
			new Promise((_resolve, reject) => {
				listStarted = true;
				signal.addEventListener("abort", () => {
					aborted = true;
					reject(new Error("aborted"));
				});
			});
		manager.start();
		await waitFor(() => listStarted);
		const queuedCheck = manager.check(created.id);
		const stopOne = manager.stop();
		const stopTwo = manager.stop();
		await Promise.all([stopOne, stopTwo]);
		expect(aborted).toBe(true);
		expect(await queuedCheck).toBeUndefined();
		expect(h.state.listCalls).toHaveLength(1);
		await manager.stop();
		const [snapshot] = await manager.list();
		expect(snapshot.status).toBe("idle");
		await new Promise((resolve) => setTimeout(resolve, 80));
		expect(h.state.listCalls).toHaveLength(1);
		h.cleanup();
	});

	test("scheduler heartbeat follows due times and does not poll failed checks every tick", async () => {
		const h = createHarness();
		let tick = 1000;
		const manager = h.make({ intervalMs: 60, now: () => tick });
		const A = makeId("A");
		const B = makeId("B");
		h.state.entries = [VIDEO(A)];
		manager.start();
		try {
			const created = await manager.create({
				url: "https://www.youtube.com/@example",
				directory: h.media,
			});
			await waitFor(async () => (await manager.list())[0].lastCheckedAt === 1000);
			h.state.entries = [VIDEO(A), VIDEO(B)];
			tick = 1061;
			await waitFor(async () => {
				const [item] = await manager.list();
				return (
					h.state.downloadCalls.length === 1 &&
					item.pendingCount === 0 &&
					item.status === "idle"
				);
			});
			expect(h.state.downloadCalls[0].entry.id).toBe(B);

			tick = 5000;
			h.state.listImpl = async () => {
				throw new Error("listing failed");
			};
			await manager.check(created.id);
			const callsAfterFailure = h.state.listCalls.length;
			await new Promise((resolve) => setTimeout(resolve, 150));
			expect(h.state.listCalls.length).toBe(callsAfterFailure);
			tick = 5061;
			h.state.entries = [VIDEO(A), VIDEO(B)];
			h.state.listImpl = null;
			await waitFor(
				async () =>
					h.state.listCalls.length > callsAfterFailure &&
					(await manager.list())[0].lastCheckedAt === 5061
			);
		} finally {
			await manager.stop();
			h.cleanup();
		}
	});

	test("persists custom names and intervals and loads legacy records with defaults", async () => {
		const h = createHarness();
		const manager = h.make();
		const created = await manager.create({
			url: "https://www.youtube.com/@example",
			directory: h.media,
			name: "  My Channel  ",
			intervalMinutes: 720,
		});
		expect(created.name).toBe("My Channel");
		expect(created.intervalMinutes).toBe(720);
		const plain = await manager.create({
			url: "https://www.youtube.com/@plain",
			directory: h.media,
		});
		expect(plain.name).toBe("");
		expect(plain.intervalMinutes).toBe(60);

		const stored = JSON.parse(fs.readFileSync(h.filePath, "utf8"));
		expect(stored.subscriptions[0]).toEqual(
			expect.objectContaining({ name: "My Channel", intervalMinutes: 720 })
		);
		expect(stored.subscriptions[1].intervalMinutes).toBeUndefined();

		const restarted = h.make();
		const [loaded, loadedPlain] = await restarted.list();
		expect(loaded.name).toBe("My Channel");
		expect(loaded.intervalMinutes).toBe(720);
		expect(loadedPlain.name).toBe("");
		expect(loadedPlain.intervalMinutes).toBe(60);
		h.cleanup();

		const legacy = createHarness();
		fs.writeFileSync(
			legacy.filePath,
			JSON.stringify({
				version: 1,
				subscriptions: [
					{
						id: "legacy",
						url: "https://www.youtube.com/@example",
						directory: legacy.media,
						enabled: true,
					},
					{
						id: "junk",
						url: "https://www.youtube.com/@other",
						directory: legacy.media,
						name: 42,
						intervalMinutes: 45,
					},
				],
			})
		);
		const legacyManager = legacy.make();
		const [old, junk] = await legacyManager.list();
		expect(old.name).toBe("");
		expect(old.intervalMinutes).toBe(60);
		expect(junk.name).toBe("");
		expect(junk.intervalMinutes).toBe(60);
		legacy.cleanup();
	});

	test("quarantines corrupted state and saves fresh state afterwards", async () => {
		const h = createHarness();
		const corrupted = '{"version":1,"subscriptions":[';
		fs.writeFileSync(h.filePath, corrupted);
		const diagnostics = [];
		const consoleError = console.error;
		console.error = (...args) => diagnostics.push(args.join(" "));
		try {
			const manager = h.make();
			try {
				expect(await manager.list()).toEqual([]);
				const quarantined = fs
					.readdirSync(h.root)
					.filter((name) => name.endsWith(".corrupt"));
				expect(quarantined).toHaveLength(1);
				expect(
					fs.readFileSync(path.join(h.root, quarantined[0]), "utf8")
				).toBe(corrupted);
				expect(fs.existsSync(h.filePath)).toBe(false);
				expect(diagnostics.join("\n")).toContain(quarantined[0]);

				const created = await manager.create({
					url: "https://www.youtube.com/@example",
					directory: h.media,
				});
				expect(created.url).toBe("https://www.youtube.com/@example");
				expect(await manager.list()).toHaveLength(1);
				const stored = JSON.parse(fs.readFileSync(h.filePath, "utf8"));
				expect(stored.subscriptions).toHaveLength(1);
			} finally {
				await manager.stop();
			}
		} finally {
			console.error = consoleError;
			h.cleanup();
		}
	});

	test("quarantines a state file whose root is neither an array nor an envelope", async () => {
		const h = createHarness();
		fs.writeFileSync(h.filePath, JSON.stringify({ subscriptions: "nope" }));
		const consoleError = console.error;
		console.error = () => {};
		try {
			const manager = h.make();
			try {
				expect(await manager.list()).toEqual([]);
				expect(
					fs.readdirSync(h.root).filter((name) => name.endsWith(".corrupt"))
				).toHaveLength(1);
				expect(fs.existsSync(h.filePath)).toBe(false);
			} finally {
				await manager.stop();
			}
		} finally {
			console.error = consoleError;
			h.cleanup();
		}
	});

	test("preserves corrupted state when moving it aside fails", async () => {
		const h = createHarness();
		const corrupted = '{"subscriptions":[';
		fs.writeFileSync(h.filePath, corrupted);
		const originalRename = fs.promises.rename;
		const originalError = console.error;
		fs.promises.rename = async (source, destination) => {
			if (source === h.filePath) throw new Error("Permission denied");
			return originalRename(source, destination);
		};
		console.error = () => {};
		try {
			const manager = h.make();
			try {
				await expect(manager.list()).rejects.toThrow("could not be moved aside");
				await expect(manager.create({
					url: "https://www.youtube.com/@example",
					directory: h.media,
				})).rejects.toThrow("could not be moved aside");
				expect(fs.readFileSync(h.filePath, "utf8")).toBe(corrupted);
			} finally {
				await manager.stop().catch(() => {});
			}
		} finally {
			fs.promises.rename = originalRename;
			console.error = originalError;
			h.cleanup();
		}
	});

	test("keeps a valid state file in place when reading fails", async () => {
		const h = createHarness();
		const contents = JSON.stringify({
			version: 1,
			subscriptions: [{ url: "https://www.youtube.com/@existing", directory: h.media }],
		});
		fs.writeFileSync(h.filePath, contents);
		const originalReadFile = fs.promises.readFile;
		const originalError = console.error;
		fs.promises.readFile = async (file, ...args) => {
			if (file === h.filePath) throw Object.assign(new Error("File is busy"), { code: "EBUSY" });
			return originalReadFile(file, ...args);
		};
		console.error = () => {};
		try {
			const manager = h.make();
			try {
				await expect(manager.list()).rejects.toThrow("File is busy");
				await expect(manager.create({
					url: "https://www.youtube.com/@new",
					directory: h.media,
				})).rejects.toThrow("File is busy");
				expect(fs.readFileSync(h.filePath, "utf8")).toBe(contents);
				expect(fs.readdirSync(h.root).some((name) => name.endsWith(".corrupt"))).toBe(false);
			} finally {
				await manager.stop().catch(() => {});
			}
		} finally {
			fs.promises.readFile = originalReadFile;
			console.error = originalError;
			h.cleanup();
		}
	});

	test("scheduler honors each subscription interval and manual-only never polls", async () => {
		const h = createHarness();
		const manager = h.make({ intervalMs: 60, now: () => h.state.now });
		const A = makeId("A");
		h.state.entries = [VIDEO(A)];
		manager.start();
		try {
			await manager.create({
				url: "https://www.youtube.com/@scheduled",
				directory: h.media,
				intervalMinutes: 30,
			});
			await waitFor(async () => (await manager.list())[0].lastCheckedAt === 1000);
			expect(h.state.listCalls).toHaveLength(1);
			h.state.now = 1000 + 30 * 60 * 1000 - 1;
			await new Promise((resolve) => setTimeout(resolve, 150));
			expect(h.state.listCalls).toHaveLength(1);
			h.state.now = 1000 + 30 * 60 * 1000;
			await waitFor(() => h.state.listCalls.length === 2);
		} finally {
			await manager.stop();
			h.cleanup();
		}

		const manual = createHarness();
		const manualManager = manual.make({
			intervalMs: 60,
			now: () => manual.state.now,
		});
		const B = makeId("B");
		manual.state.entries = [VIDEO(B)];
		manualManager.start();
		try {
			const created = await manualManager.create({
				url: "https://www.youtube.com/@manual",
				directory: manual.media,
				intervalMinutes: 0,
			});
			await waitFor(
				async () => (await manualManager.list())[0].lastCheckedAt === 1000
			);
			expect(manual.state.listCalls).toHaveLength(1);
			manual.state.now = 1000 + 365 * 24 * 60 * 60 * 1000;
			await new Promise((resolve) => setTimeout(resolve, 150));
			expect(manual.state.listCalls).toHaveLength(1);
			const checked = await manualManager.check(created.id);
			expect(checked.lastCheckedAt).toBe(manual.state.now);
			expect(manual.state.listCalls).toHaveLength(2);
			await new Promise((resolve) => setTimeout(resolve, 150));
			expect(manual.state.listCalls).toHaveLength(2);
		} finally {
			await manualManager.stop();
			manual.cleanup();
		}
	});

	test("changing the interval prompts the scheduler, including manual-only to automatic", async () => {
		const h = createHarness();
		const manager = h.make({
			intervalMs: 60 * 60 * 1000,
			now: () => h.state.now,
		});
		const A = makeId("A");
		h.state.entries = [VIDEO(A)];
		manager.start();
		try {
			const created = await manager.create({
				url: "https://www.youtube.com/@manual",
				directory: h.media,
				intervalMinutes: 0,
			});
			await waitFor(
				async () => (await manager.list())[0].lastCheckedAt === 1000
			);
			h.state.now = 1000 + 60 * 60 * 1000;
			await new Promise((resolve) => setTimeout(resolve, 100));
			expect(h.state.listCalls).toHaveLength(1);

			await manager.update(created.id, { intervalMinutes: 30 });
			await waitFor(
				async () =>
					(await manager.list())[0].lastCheckedAt === h.state.now
			);
			expect(h.state.listCalls).toHaveLength(2);

			await manager.update(created.id, { intervalMinutes: 0 });
			h.state.now += 365 * 24 * 60 * 60 * 1000;
			await new Promise((resolve) => setTimeout(resolve, 150));
			expect(h.state.listCalls).toHaveLength(2);
		} finally {
			await manager.stop();
			h.cleanup();
		}
	});

	test("update accepts names and intervals, rejects unsupported values, and clears names", async () => {
		const h = createHarness();
		const manager = h.make();
		const created = await manager.create({
			url: "https://www.youtube.com/@example",
			directory: h.media,
		});
		const updated = await manager.update(created.id, {
			name: "Renamed",
			intervalMinutes: 0,
		});
		expect(updated.name).toBe("Renamed");
		expect(updated.intervalMinutes).toBe(0);
		await expect(
			manager.update(created.id, { intervalMinutes: 45 })
		).rejects.toThrow(/intervalMinutes/);
		await expect(
			manager.update(created.id, { name: 5 })
		).rejects.toThrow(/name/);
		const [after] = await manager.list();
		expect(after.name).toBe("Renamed");
		expect(after.intervalMinutes).toBe(0);
		const cleared = await manager.update(created.id, { name: "" });
		expect(cleared.name).toBe("");
		const stored = JSON.parse(fs.readFileSync(h.filePath, "utf8"));
		expect(stored.subscriptions[0]).toEqual(
			expect.objectContaining({ name: "", intervalMinutes: 0 })
		);
		h.cleanup();
	});

	test("a failed pause write rolls back and the same pause retries successfully", async () => {
		const h = createHarness();
		const manager = h.make();
		try {
			const created = await manager.create({
				url: "https://www.youtube.com/@example",
				directory: h.media,
			});
			const restore = failNextFileWrite(h);
			try {
				await expect(
					manager.update(created.id, { enabled: false })
				).rejects.toThrow("Disk full");
			} finally {
				restore();
			}
			expect((await manager.list())[0].enabled).toBe(true);
			expect(
				JSON.parse(fs.readFileSync(h.filePath, "utf8")).subscriptions[0]
					.enabled
			).toBe(true);

			const retried = await manager.update(created.id, { enabled: false });
			expect(retried.enabled).toBe(false);
			expect((await manager.list())[0].enabled).toBe(false);
			expect(
				JSON.parse(fs.readFileSync(h.filePath, "utf8")).subscriptions[0]
					.enabled
			).toBe(false);
		} finally {
			await manager.stop().catch(() => {});
			h.cleanup();
		}
	});

	test("stop drains an in-flight settings write and rejects new updates", async () => {
		const h = createHarness();
		const manager = h.make();
		let releaseWrite;
		const gate = new Promise((resolve) => { releaseWrite = resolve; });
		let restore = () => {};
		try {
			const { id } = await manager.create({
				url: "https://www.youtube.com/@example",
				directory: h.media,
			});
			let writeStarted = false;
			restore = patchFileWrites(h, async (source, destination, rename) => {
				writeStarted = true;
				await gate;
				return rename(source, destination);
			});
			const pending = manager.update(id, { name: "Saved before stop" });
			await waitFor(() => writeStarted);
			const stopped = manager.stop();
			const results = Promise.allSettled([pending, manager.update(id, { name: "Too late" })]);
			releaseWrite();
			await stopped;
			const [saved, late] = await results;
			expect(saved).toMatchObject({ status: "fulfilled", value: { name: "Saved before stop" } });
			expect(late).toMatchObject({ status: "rejected", reason: { message: expect.stringContaining("stopping") } });
			expect(JSON.parse(fs.readFileSync(h.filePath, "utf8")).subscriptions[0].name)
				.toBe("Saved before stop");
		} finally {
			releaseWrite();
			await manager.stop().finally(() => {
				restore();
				h.cleanup();
			});
		}
	});

	for (const { title, renames, failures, expectedName } of [
		{
			title: "an overlapping rename to the same name saves after the first write fails",
			renames: ["Renamed", "Renamed"],
			failures: 1,
			expectedName: "Renamed",
		},
		{
			title: "three failed overlapping renames preserve the last saved name",
			renames: ["Renamed", "Other", "Renamed"],
			failures: 3,
			expectedName: "Original",
		},
	]) {
		test(title, async () => {
			const h = createHarness();
			const manager = h.make();
			let restore = () => {};
			try {
				const { id } = await manager.create({
					url: "https://www.youtube.com/@example",
					directory: h.media,
					name: "Original",
				});
				let releaseFirstWrite;
				const firstWrite = new Promise((resolve) => { releaseFirstWrite = resolve; });
				let attempts = 0;
				restore = patchFileWrites(h, async (source, destination, rename) => {
					const attempt = ++attempts;
					if (attempt === 1) {
						await firstWrite;
					}
					if (attempt <= failures) {
						throw Object.assign(new Error("Disk full"), { code: "ENOSPC" });
					}
					return rename(source, destination);
				});
				const first = manager.update(id, { name: renames[0] });
				await waitFor(() => attempts === 1);
				const requests = [first];
				for (const name of renames.slice(1)) {
					const previousWrite = manager._settingsWrites.get(id);
					requests.push(manager.update(id, { name }));
					await waitFor(() => manager._settingsWrites.get(id) !== previousWrite);
				}
				const results = Promise.allSettled(requests);
				releaseFirstWrite();

				for (const [index, result] of (await results).entries()) {
					if (index < failures) {
						expect(result).toMatchObject({ status: "rejected", reason: { code: "ENOSPC" } });
					} else {
						expect(result).toMatchObject({ status: "fulfilled", value: { name: expectedName } });
					}
				}
				expect((await manager.list())[0].name).toBe(expectedName);
				expect(JSON.parse(fs.readFileSync(h.filePath, "utf8")).subscriptions[0].name)
					.toBe(expectedName);
			} finally {
				restore();
				await manager.stop().finally(h.cleanup);
			}
		});
	}

	test("a failed removal write preserves the subscription error and can be retried", async () => {
		const h = createHarness();
		const manager = h.make();
		try {
			const created = await manager.create({
				url: "https://www.youtube.com/@example",
				directory: h.media,
			});
			h.state.listImpl = async () => { throw new Error("Source unavailable"); };
			await manager.check(created.id);
			const restore = failNextFileWrite(h);
			try {
				await expect(manager.remove(created.id)).rejects.toThrow(
					"Disk full"
				);
			} finally {
				restore();
			}
			expect(await manager.list()).toEqual([
				expect.objectContaining({ id: created.id, status: "error", error: "Source unavailable" }),
			]);
			expect(
				JSON.parse(fs.readFileSync(h.filePath, "utf8")).subscriptions
			).toHaveLength(1);

			expect(await manager.remove(created.id)).toBe(true);
			expect(await manager.list()).toEqual([]);
			expect(
				JSON.parse(fs.readFileSync(h.filePath, "utf8")).subscriptions
			).toEqual([]);
		} finally {
			await manager.stop().catch(() => {});
			h.cleanup();
		}
	});

	test("rejects an invalid combined update before mutating live or stored state", async () => {
		const h = createHarness();
		const manager = h.make();
		try {
			const created = await manager.create({
				url: "https://www.youtube.com/@example",
				directory: h.media,
			});
			const other = path.join(h.root, "other-media");
			await expect(
				manager.update(created.id, { directory: other, enabled: "yes" })
			).rejects.toThrow(/enabled/);
			const [live] = await manager.list();
			expect(live.directory).toBe(h.media);
			expect(live.enabled).toBe(true);
			const stored = JSON.parse(fs.readFileSync(h.filePath, "utf8"));
			expect(stored.subscriptions[0].directory).toBe(h.media);
			expect(stored.subscriptions[0].enabled).toBe(true);
		} finally {
			await manager.stop().catch(() => {});
			h.cleanup();
		}
	});

	test("a failed write keeps a concurrent same-ID update and stores the restored state", async () => {
		const h = createHarness();
		const manager = h.make();
		let restore = () => {};
		try {
			const created = await manager.create({
				url: "https://www.youtube.com/@example",
				directory: h.media,
			});
			let writeStarted;
			const started = new Promise((resolve) => {
				writeStarted = resolve;
			});
			let failWrite;
			const gate = new Promise((_resolve, reject) => {
				failWrite = reject;
			});
			let firstWrite = true;
			restore = patchFileWrites(h, (source, destination, rename) => {
				if (firstWrite) {
					firstWrite = false;
					writeStarted();
					return gate;
				}
				return rename(source, destination);
			});

			const pause = manager.update(created.id, { enabled: false });
			await started;
			const previousWrite = manager._settingsWrites.get(created.id);
			const rename = manager.update(created.id, { name: "Renamed" });
			await waitFor(() => manager._settingsWrites.get(created.id) !== previousWrite);
			failWrite(new Error("Disk full"));
			await expect(pause).rejects.toThrow("Disk full");
			const updated = await rename;
			expect(updated).toEqual(
				expect.objectContaining({ name: "Renamed", enabled: true })
			);
			expect(await manager.list()).toEqual([
				expect.objectContaining({ name: "Renamed", enabled: true }),
			]);
			expect(
				JSON.parse(fs.readFileSync(h.filePath, "utf8")).subscriptions[0]
			).toEqual(
				expect.objectContaining({ name: "Renamed", enabled: true })
			);
		} finally {
			restore();
			await manager.stop().catch(() => {});
			h.cleanup();
		}
	});

	test("a failed update racing a same-ID removal does not resurrect the subscription", async () => {
		const h = createHarness();
		const manager = h.make();
		let restore = () => {};
		try {
			const created = await manager.create({
				url: "https://www.youtube.com/@example",
				directory: h.media,
			});
			let writeStarted;
			const started = new Promise((resolve) => {
				writeStarted = resolve;
			});
			let failWrite;
			const gate = new Promise((_resolve, reject) => {
				failWrite = reject;
			});
			let firstWrite = true;
			restore = patchFileWrites(h, (source, destination, rename) => {
				if (firstWrite) {
					firstWrite = false;
					writeStarted();
					return gate;
				}
				return rename(source, destination);
			});

			const rename = manager.update(created.id, { name: "Renamed" });
			await started;
			const removal = manager.remove(created.id);
			await waitFor(async () => (await manager.list()).length === 0);
			failWrite(new Error("Disk full"));
			await expect(rename).rejects.toThrow("Disk full");
			expect(await removal).toBe(true);
			expect(await manager.list()).toEqual([]);
			expect(
				JSON.parse(fs.readFileSync(h.filePath, "utf8")).subscriptions
			).toEqual([]);
		} finally {
			restore();
			await manager.stop().catch(() => {});
			h.cleanup();
		}
	});

	test("a failed create write does not leave the rejected subscription stored", async () => {
		const h = createHarness();
		const manager = h.make();
		let restore = () => {};
		try {
			const existing = await manager.create({
				url: "https://www.youtube.com/@example",
				directory: h.media,
			});
			let writeStarted;
			const started = new Promise((resolve) => {
				writeStarted = resolve;
			});
			let failWrite;
			const gate = new Promise((_resolve, reject) => {
				failWrite = reject;
			});
			let firstWrite = true;
			restore = patchFileWrites(h, (source, destination, rename) => {
				if (firstWrite) {
					firstWrite = false;
					writeStarted();
					return gate;
				}
				return rename(source, destination);
			});

			const creation = manager.create({
				url: "https://www.youtube.com/@rejected",
				directory: h.media,
			});
			await started;
			expect((await manager.list()).map(({ id }) => id)).toEqual([existing.id]);
			const rename = manager.update(existing.id, { name: "Renamed" });
			await waitFor(async () => (await manager.list())[0].name === "Renamed");
			failWrite(new Error("Disk full"));
			await expect(creation).rejects.toThrow("Disk full");
			await rename;
			expect(await manager.list()).toEqual([
				expect.objectContaining({
					url: "https://www.youtube.com/@example",
					name: "Renamed",
				}),
			]);
			expect(
				JSON.parse(fs.readFileSync(h.filePath, "utf8")).subscriptions
			).toEqual([
				expect.objectContaining({
					url: "https://www.youtube.com/@example",
					name: "Renamed",
				}),
			]);
		} finally {
			restore();
			await manager.stop().catch(() => {});
			h.cleanup();
		}
	});

	test("a failed import write does not leave imported subscriptions stored", async () => {
		const h = createHarness();
		const manager = h.make();
		let restore = () => {};
		try {
			const existing = await manager.create({
				url: "https://www.youtube.com/@example",
				directory: h.media,
			});
			let writeStarted;
			const started = new Promise((resolve) => {
				writeStarted = resolve;
			});
			let failWrite;
			const gate = new Promise((_resolve, reject) => {
				failWrite = reject;
			});
			let firstWrite = true;
			restore = patchFileWrites(h, (source, destination, rename) => {
				if (firstWrite) {
					firstWrite = false;
					writeStarted();
					return gate;
				}
				return rename(source, destination);
			});

			const importing = manager.importBackup({
				version: 1,
				subscriptions: [
					{
						url: "https://www.youtube.com/@imported",
						directory: h.media,
					},
				],
			});
			await started;
			const rename = manager.update(existing.id, { name: "Renamed" });
			await waitFor(async () => (await manager.list())[0].name === "Renamed");
			failWrite(new Error("Disk full"));
			await expect(importing).rejects.toThrow("Disk full");
			await rename;
			expect(await manager.list()).toEqual([
				expect.objectContaining({
					url: "https://www.youtube.com/@example",
					name: "Renamed",
				}),
			]);
			expect(
				JSON.parse(fs.readFileSync(h.filePath, "utf8")).subscriptions
			).toHaveLength(1);
		} finally {
			restore();
			await manager.stop().catch(() => {});
			h.cleanup();
		}
	});

	test("a failed removal during a scan restores an idle, retryable subscription", async () => {
		const h = createHarness();
		const manager = h.make();
		try {
			const created = await manager.create({
				url: "https://www.youtube.com/@example",
				directory: h.media,
			});
			let scanStarted;
			const started = new Promise((resolve) => {
				scanStarted = resolve;
			});
			let listCalls = 0;
			h.state.listImpl = async (_url, signal) => {
				listCalls += 1;
				if (listCalls === 1) {
					scanStarted();
					await new Promise((_resolve, reject) => {
						signal.addEventListener("abort", () => reject(new Error("aborted")), {
							once: true,
						});
					});
				}
				return { title: h.state.title, entries: [] };
			};
			const scan = manager.scan(created.id).catch((error) => error);
			await started;
			expect((await manager.list())[0].status).toBe("scanning");

			const restore = failNextFileWrite(h);
			try {
				await expect(manager.remove(created.id)).rejects.toThrow("Disk full");
			} finally {
				restore();
			}
			const [restored] = await manager.list();
			expect(restored.status).toBe("idle");
			expect(restored.error).toBeNull();

			await scan;
			await expect(manager.scan(created.id)).resolves.toEqual([]);
			expect((await manager.list())[0].status).toBe("idle");
		} finally {
			await manager.stop().catch(() => {});
			h.cleanup();
		}
	});

	test("a failed update does not roll back a later update that wrote the same value", async () => {
		const h = createHarness();
		const manager = h.make();
		let restore = () => {};
		try {
			const created = await manager.create({
				url: "https://www.youtube.com/@example",
				directory: h.media,
				name: "Original",
			});
			let writeStarted;
			const started = new Promise((resolve) => {
				writeStarted = resolve;
			});
			let failWrite;
			const gate = new Promise((_resolve, reject) => {
				failWrite = reject;
			});
			let firstWrite = true;
			restore = patchFileWrites(h, (source, destination, rename) => {
				if (firstWrite) {
					firstWrite = false;
					writeStarted();
					return gate;
				}
				return rename(source, destination);
			});

			const first = manager.update(created.id, { name: "Renamed" });
			await started;
			const firstQueued = manager._settingsWrites.get(created.id);
			const second = manager.update(created.id, { name: "Other" });
			await waitFor(() => manager._settingsWrites.get(created.id) !== firstQueued);
			const secondQueued = manager._settingsWrites.get(created.id);
			const third = manager.update(created.id, { name: "Renamed" });
			await waitFor(() => manager._settingsWrites.get(created.id) !== secondQueued);
			failWrite(new Error("Disk full"));
			await expect(first).rejects.toThrow("Disk full");
			await second;
			await third;
			expect((await manager.list())[0].name).toBe("Renamed");
			expect(
				JSON.parse(fs.readFileSync(h.filePath, "utf8")).subscriptions[0].name
			).toBe("Renamed");
		} finally {
			restore();
			await manager.stop().catch(() => {});
			h.cleanup();
		}
	});

	test("exportBackup returns a versioned plain object with definitions and tracking state only", async () => {
		const h = createHarness();
		const manager = h.make();
		const A = makeId("A");
		const B = makeId("B");
		h.state.entries = [VIDEO(A)];
		const created = await manager.create({
			url: "https://www.youtube.com/@example",
			directory: h.media,
			name: "Example",
			intervalMinutes: 1440,
		});
		await manager.check(created.id);
		await manager.update(created.id, { enabled: false });
		h.state.entries = [VIDEO(A), VIDEO(B)];
		await manager.check(created.id);

		const backup = await manager.exportBackup();
		expect(backup).toEqual({
			version: 1,
			subscriptions: [
				{
					url: "https://www.youtube.com/@example",
					directory: h.media,
					name: "Example",
					intervalMinutes: 1440,
					includeExisting: false,
					downloadOptions: expect.any(Object),
					title: "Example Channel",
					lastCheckedAt: 1000,
					baselineDone: true,
					knownIds: expect.arrayContaining([A, B]),
					pending: [{ ...VIDEO(B) }],
				},
			],
		});
		const entry = backup.subscriptions[0];
		expect(entry).not.toHaveProperty("id");
		expect(entry).not.toHaveProperty("status");
		expect(entry).not.toHaveProperty("error");
		expect(entry).not.toHaveProperty("forceCheck");
		expect(JSON.parse(JSON.stringify(backup))).toEqual(backup);
		h.cleanup();
	});

	test("importBackup merges, skips duplicates, sanitizes tracking state, and imports paused", async () => {
		const h = createHarness();
		const manager = h.make();
		const A = makeId("A");
		const B = makeId("B");
		h.state.entries = [VIDEO(A)];
		const existing = await manager.create({
			url: "https://www.youtube.com/@example",
			directory: h.media,
		});
		await manager.check(existing.id);
		const other = path.join(h.root, "other");
		fs.mkdirSync(other);
		const backup = {
			version: 1,
			subscriptions: [
				{
					url: "https://www.youtube.com/@example",
					directory: h.media,
					knownIds: [A],
				},
				{
					id: "backup-id",
					url: "https://www.youtube.com/@second",
					directory: other,
					name: "Second",
					intervalMinutes: 0,
					knownIds: [A, B, "bad", "short", 42],
					pending: [
						{
							id: B,
							title: "Pending B",
							url: "https://evil.example/@x",
						},
						{ id: "not-an-id", title: "Bad" },
						{ id: "C1234567890", title: "" },
						{ id: B, title: "Duplicate" },
						null,
					],
				},
				{
					url: "https://www.youtube.com/@second",
					directory: other,
					name: "Duplicate inside backup",
				},
			],
		};
		expect(await manager.importBackup(backup)).toEqual({
			imported: 1,
			skipped: 2,
		});
		const items = await manager.list();
		expect(items).toHaveLength(2);
		const imported = items.find(
			(item) => item.url === "https://www.youtube.com/@second"
		);
		expect(imported.id).not.toBe("backup-id");
		expect(imported.id).not.toBe(existing.id);
		expect(imported.id).toMatch(
			/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
		);
		expect(imported.enabled).toBe(false);
		expect(imported.name).toBe("Second");
		expect(imported.intervalMinutes).toBe(0);
		expect(imported.pendingCount).toBe(2);

		const stored = JSON.parse(fs.readFileSync(h.filePath, "utf8"));
		const saved = stored.subscriptions.find(
			(item) => item.url === "https://www.youtube.com/@second"
		);
		expect(saved.enabled).toBe(false);
		expect(saved.pending).toEqual([
			{
				id: B,
				title: "Pending B",
				url: `https://www.youtube.com/watch?v=${B}`,
				unverified: true,
			},
			{
				id: "C1234567890",
				title: "C1234567890",
				url: "https://www.youtube.com/watch?v=C1234567890",
				unverified: true,
			},
		]);
		expect(saved.knownIds).toEqual([B, "C1234567890"]);
		expect(saved.knownIds).not.toContain("bad");
		expect(saved.knownIds).not.toContain("short");
		expect(h.state.downloadCalls).toHaveLength(0);
		if (process.platform === "win32") {
			expect(
				await manager.importBackup({
					version: 1,
					subscriptions: [
						{
							url: "https://www.youtube.com/@second",
							directory: other.toUpperCase(),
						},
					],
				})
			).toEqual({ imported: 0, skipped: 1 });
		}
		expect(await manager.importBackup(backup)).toEqual({
			imported: 0,
			skipped: 3,
		});
		h.cleanup();
	});

	test("importBackup rejects malformed or unsupported backups without changing state", async () => {
		const h = createHarness();
		const manager = h.make();
		await manager.create({
			url: "https://www.youtube.com/@example",
			directory: h.media,
		});
		const before = fs.readFileSync(h.filePath, "utf8");
		const validEntry = {
			url: "https://www.youtube.com/@ok",
			directory: h.media,
		};
		const backup = (subscriptions) => ({
			version: 1,
			subscriptions,
		});
		const cases = [
			null,
			[],
			"backup",
			{ version: 2, subscriptions: [] },
			{ subscriptions: [] },
			{ version: 1 },
			backup([{ url: "file:///tmp/collection", directory: h.media }]),
			backup([
				{ url: "https://www.youtube.com/@x", directory: "relative/path" },
			]),
			backup([{ url: "https://www.youtube.com/@x", directory: "  " }]),
			backup([
				{
					url: "https://www.youtube.com/@x",
					directory: h.media,
					intervalMinutes: 45,
				},
			]),
			backup([
				{
					url: "https://www.youtube.com/@x",
					directory: h.media,
					name: 5,
				},
			]),
			backup([
				{
					url: "https://www.youtube.com/@x",
					directory: h.media,
					knownIds: "nope",
				},
			]),
			backup([
				{
					url: "https://www.youtube.com/@x",
					directory: h.media,
					pending: "nope",
				},
			]),
			backup([
				validEntry,
				{
					url: "https://www.youtube.com/@bad",
					directory: h.media,
					intervalMinutes: 45,
				},
			]),
		];
		for (const bad of cases) {
			await expect(manager.importBackup(bad)).rejects.toThrow();
		}
		expect(await manager.list()).toHaveLength(1);
		expect((await manager.list())[0].url).toBe(
			"https://www.youtube.com/@example"
		);
		expect(fs.readFileSync(h.filePath, "utf8")).toBe(before);
		expect(await manager.importBackup(backup([]))).toEqual({
			imported: 0,
			skipped: 0,
		});
		expect(fs.readFileSync(h.filePath, "utf8")).toBe(before);
		h.cleanup();
	});
});
