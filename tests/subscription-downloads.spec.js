const { test, expect } = require("@playwright/test");
const { mkdir, mkdtemp, readFile, rm, writeFile } = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const YTDlpWrap = require("yt-dlp-wrap-plus").default;
const { createSubscriptionDownloads } = require("../src/subscription-downloads.cjs");
const { sourceEntryId } = require("../src/subscription-entries.cjs");
const { launchApp } = require("./helpers/electronApp");

test("the subscription worker lists channel videos and records the final download path", async () => {
	const directory = await mkdtemp(path.join(os.tmpdir(), "subscriptions-worker-"));
	const id = "V1234567890";
	const videoUrl = `https://www.youtube.com/watch?v=${id}`;
	const finalFile = path.join(directory, `Example [${id}].mp4`);
	const calls = [];
	const history = [];
	const execPromise = YTDlpWrap.prototype.execPromise;
	YTDlpWrap.prototype.execPromise = async (args, options, signal) => {
		calls.push({ args, options, signal });
		if (args.includes("--dump-single-json")) {
			return JSON.stringify({
				title: "Example channel",
				entries: [{ id, title: "Example" }, { id: "U1234567890", live_status: "is_upcoming" }],
			});
		}
		await writeFile(finalFile, "video");
		return JSON.stringify(finalFile) + "\n";
	};

	try {
		const worker = createSubscriptionDownloads({
			userData: directory,
			resolveProxy: async () => "http://localhost:3128",
			addToHistory: async (entry) => history.push(entry),
		});
		worker.configure({
			ytDlpPath: "test-yt-dlp",
			ffmpegPath: "test-ffmpeg",
			jsRuntimePath: "node:test-node",
			proxyMode: "system",
		});
		const { signal } = new AbortController();
		const listing = await worker.listEntries("https://www.youtube.com/@example", signal);
		expect(listing).toEqual({ title: "Example channel", entries: [{ id, title: "Example", url: videoUrl }] });
		expect(calls[0].args.at(-1)).toBe("https://www.youtube.com/@example/videos");
		expect(calls[0].args).toContain("http://localhost:3128");
		expect(calls[0].options.shell).toBe(false);
		const downloadOptions = {
			type: "video", format: "mp4", quality: "1080", codec: "h264", frameRate: "30",
			audioLanguage: "en", subtitles: "es",
		};
		expect(await worker.download({ directory, downloadOptions }, listing.entries[0], signal)).toBe(finalFile);
		expect(calls[1].args.at(-1)).toBe(videoUrl);
		expect(calls[1].args).toEqual(expect.arrayContaining([
			"--recode-video", "mp4", "res:1080,vcodec:h264,fps:30",
			"bv+ba[language^=en]/b[language^=en]/bv*+ba/b", "--sub-langs", "es",
		]));
		expect(history).toEqual([{
			title: "Example", url: videoUrl, filePath: finalFile,
			filename: path.basename(finalFile), format: "mp4", fileSize: 5,
		}]);
	} finally {
		YTDlpWrap.prototype.execPromise = execPromise;
		await rm(directory, { recursive: true, force: true });
	}
});

test("the subscription worker lists mixed collections and downloads the returned item URL", async () => {
	const directory = await mkdtemp(path.join(os.tmpdir(), "subscriptions-collection-"));
	const source = "https://videos.example/@creator?tab=uploads";
	const videoUrl = "https://vimeo.com/1234";
	const audioUrl = "https://audio.example/tracks/first";
	const id = sourceEntryId("1234", videoUrl);
	const finalFile = path.join(directory, `Example [${id}].mp4`);
	const calls = [];
	const execPromise = YTDlpWrap.prototype.execPromise;
	YTDlpWrap.prototype.execPromise = async (args) => {
		calls.push(args);
		if (!args.includes("--dump-single-json")) {
			await writeFile(finalFile, "video");
			return JSON.stringify(finalFile);
		}
		if (args.at(-1) === videoUrl) {
			return JSON.stringify({ id: "1234", webpage_url: videoUrl });
		}
		return JSON.stringify({
			title: "Mixed collection",
			entries: [
				{ id: 1234, url: videoUrl },
				{ entries: [{ id: "1234", webpage_url: audioUrl, url: "https://cdn.example/track.mp3" }] },
				{ id: "local", url: "file:///tmp/video" },
				{ id: "private", url: "https://user:password@videos.example/private" },
			],
		});
	};
	try {
		const worker = createSubscriptionDownloads({ userData: directory, addToHistory: async () => {} });
		worker.configure({ ytDlpPath: "test-yt-dlp" });
		const { signal } = new AbortController();
		const listing = await worker.listEntries(source, signal);
		expect(listing.entries).toEqual([
			{ id, url: videoUrl, title: "1234" },
			{ id: sourceEntryId("1234", audioUrl), url: audioUrl, title: "1234" },
		]);
		expect(listing.entries[0].id).not.toBe(listing.entries[1].id);
		expect(calls[0].at(-1)).toBe(source);
		expect(calls[0]).not.toContain("--compat-options");
		expect(await worker.download({ directory, downloadOptions: {} }, listing.entries[0], signal))
			.toBe(finalFile);
		expect(calls[1].at(-1)).toBe(videoUrl);
		expect(calls[1]).toContain(`%(title).160s [${id}].%(ext)s`);
		await expect(worker.listEntries(videoUrl, signal)).rejects.toThrow("subscriptionUnsupportedSource");
		await expect(worker.download({ directory }, { id, url: "file:///tmp/video" }, signal))
			.rejects.toThrow("invalidUrl");
	} finally {
		YTDlpWrap.prototype.execPromise = execPromise;
		await rm(directory, { recursive: true, force: true });
	}
});

test("the Electron backup bridge merges a subscription and restores it paused", async () => {
	const directory = await mkdtemp(path.join(os.tmpdir(), "subscriptions-backup-"));
	const backupPath = path.join(directory, "subscriptions-backup.json");
	const { app, page } = await launchApp();
	try {
		await app.evaluate(({ dialog }, backupPath) => {
			dialog.showSaveDialog = async () => ({ canceled: false, filePath: backupPath });
			dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [backupPath] });
		}, backupPath);
		const initialId = await page.evaluate(async (directory) => {
			const api = window.electronAPI.subscriptions;
			await api.create({
				url: "https://vimeo.com/channels/example",
				directory,
				name: "Weekend videos",
				intervalMinutes: 360,
			});
			const [initial] = await api.list();
			return initial.id;
		}, directory);
		await page.locator("#subscriptionsWin").click();
		await page.locator("#subsBackupBtn").click();
		await expect(page.locator("#subsBackupStatus")).toBeVisible();
		expect(await page.evaluate(() => window.electronAPI.subscriptions.importBackup()))
			.toEqual({ imported: 0, skipped: 1 });
		await page.evaluate((id) => window.electronAPI.subscriptions.remove(id), initialId);
		await page.locator("#subsImportBtn").click();
		await expect(page.locator("#subsBackupStatus")).toContainText(
			"New-only subscriptions start from the first check after import.",
		);
		await expect.poll(() => page.evaluate(() => window.electronAPI.subscriptions.list()))
			.toEqual([expect.objectContaining({
				url: "https://vimeo.com/channels/example", name: "Weekend videos",
				intervalMinutes: 360, enabled: false,
			})]);
		const [item] = await page.evaluate(() => window.electronAPI.subscriptions.list());
		expect(item.id).not.toBe(initialId);
		expect(JSON.parse(await readFile(backupPath, "utf8"))).toHaveProperty("version");
		await writeFile(backupPath, "{");
		await expect(page.evaluate(() => window.electronAPI.subscriptions.importBackup())).rejects.toThrow("not valid JSON");
		expect(await page.evaluate(() => window.electronAPI.subscriptions.list())).toHaveLength(1);
		await app.evaluate(({ dialog }) => {
			dialog.showSaveDialog = async () => ({ canceled: true });
			dialog.showOpenDialog = async () => ({ canceled: true, filePaths: [] });
		});
		expect(await page.evaluate(() => window.electronAPI.subscriptions.exportBackup())).toBe(false);
		expect(await page.evaluate(() => window.electronAPI.subscriptions.importBackup())).toBeNull();
	} finally {
		await app.close();
		await rm(directory, { recursive: true, force: true });
	}
});

test("the Subscriptions page follows a Vimeo channel and offers missing videos for backfill", async () => {
	const directory = await mkdtemp(path.join(os.tmpdir(), "subscriptions-electron-"));
	const initialId = "1234";
	const newId = "5678";
	const initialMarker = sourceEntryId(initialId, `https://vimeo.com/${initialId}`);
	const newMarker = sourceEntryId(newId, `https://vimeo.com/${newId}`);
	const { app, page } = await launchApp();

	try {
		const executable = await app.evaluate(({ app }, { initialId, wrapperPath }) => {
			const YTDlpWrap = process.mainModule.require(wrapperPath).default;
			const { writeFile } = process.mainModule.require("node:fs/promises");
			const path = process.mainModule.require("node:path");
			global.subscriptionTestIds = [initialId];
			YTDlpWrap.prototype.execPromise = async (args) => {
				if (args.includes("--dump-single-json")) {
					if (global.pauseSubscriptionListing) {
						await new Promise((resolve) => { global.resumeSubscriptionListing = resolve; });
					}
					return JSON.stringify({
						title: "Example channel",
						entries: global.subscriptionTestIds.map((id) => ({
							id, title: id, url: `https://vimeo.com/${id}`,
						})),
					});
				}
				const url = new URL(args.at(-1));
				if (url.hostname !== "vimeo.com" || !/^\/\d+$/.test(url.pathname)) {
					throw new Error("Expected a Vimeo video URL");
				}
				const outputDir = args[args.indexOf("-P") + 1];
				const format = args.includes("--audio-format") ? args[args.indexOf("--audio-format") + 1] : "mp4";
				const outputTemplate = args[args.indexOf("-o") + 1];
				const filename = outputTemplate.replace("%(title).160s", "Example").replace("%(ext)s", format);
				const file = path.join(outputDir, filename);
				await writeFile(file, "video");
				return JSON.stringify(file);
			};
			return app.getPath("exe");
		}, { initialId, wrapperPath: require.resolve("yt-dlp-wrap-plus") });

		await page.evaluate((executable) => window.electronAPI.ipcRenderer.invoke(
			"subscriptions:configure", { ytDlpPath: executable },
		), executable);
		await page.locator("#subscriptionsWin").click();
		await page.getByLabel("Subscription URL").fill("https://vimeo.com/channels/example");
		await page.locator("#subsDirectoryInput").fill(directory);
		await page.locator('#subsAddForm [name="subscriptionName"]').fill("Weekend videos");
		await page.locator('#subsAddForm [name="intervalMinutes"]').selectOption("120");
		await page.locator("#subsAddBtn").click();
		const list = () => page.evaluate(() => window.electronAPI.subscriptions.list());
		await expect.poll(async () => (await list())[0]?.lastCheckedAt).toBeGreaterThan(0);
		const view = page.locator("#view-subscriptions");
		await expect(view.getByText("Weekend videos", { exact: true })).toBeVisible();
		await expect(view.getByText("Example channel", { exact: true })).toHaveCount(0);
		await expect(view.locator(".subs-card-meta dt")).toHaveCount(3);
		await expect(page.locator("#subsAddToggle")).toHaveAttribute("aria-expanded", "false");
		await expect(page.locator("#subsAddToggle")).toBeFocused();
		expect((await list())[0]).toMatchObject({ title: "Example channel", intervalMinutes: 120 });
		await app.evaluate(({ shell }) => {
			shell.openPath = async (target) => {
				global.subscriptionTestOpenedFolder = target;
				return "";
			};
		});
		const directoryField = view.locator("input[data-dir-input]");
		await directoryField.fill(path.join(directory, "unsaved"));
		await view.getByRole("button", { name: "Open download folder" }).click();
		await expect.poll(() => app.evaluate(() => global.subscriptionTestOpenedFolder)).toBe(directory);
		await directoryField.fill(directory);
		const savedDir = path.join(directory, "saved");
		await directoryField.fill(savedDir);
		await view.getByRole("button", { name: "Save folder" }).click();
		await expect.poll(async () => (await list())[0]?.directory).toBe(savedDir);
		await expect(directoryField).toBeFocused();
		await directoryField.fill(directory);
		await view.getByRole("button", { name: "Save folder" }).click();
		await expect.poll(async () => (await list())[0]?.directory).toBe(directory);
		await app.evaluate((_, newId) => global.subscriptionTestIds.push(newId), newId);
		await view.locator('button[data-action="check"]').click();

		await expect.poll(() => page.evaluate(async () => {
			const history = await window.electronAPI.ipcRenderer.invoke("get-download-history");
			return history.map(({ filename }) => filename);
		})).toEqual([`Example [${newMarker}].mp4`]);
		await expect.poll(async () => (await list())[0]?.pendingCount).toBe(0);

		await app.evaluate(() => { global.pauseSubscriptionListing = true; });
		await view.locator('button[data-action="scan"]').click();
		await expect.poll(() => app.evaluate(() => typeof global.resumeSubscriptionListing)).toBe("function");
		await page.locator("#subsAddToggle").click();
		await page.locator("#subsUrlInput").fill("https://vimeo.com/channels/draft");
		await app.evaluate(() => {
			global.pauseSubscriptionListing = false;
			global.resumeSubscriptionListing();
		});
		const missing = view.locator(".subs-scan-panel").getByRole("checkbox");
		await expect(missing).toHaveCount(1);
		await expect(page.locator("#subsUrlInput")).toBeFocused();
		await page.locator("#subsAddToggle").click();
		await expect(missing).toHaveAccessibleName(new RegExp(initialId));
		await missing.check();
		await view.locator('button[data-action="backfill"]').click();
		await expect.poll(() => page.evaluate(async () => {
			const history = await window.electronAPI.ipcRenderer.invoke("get-download-history");
			return history.map(({ filename }) => filename);
		})).toEqual([`Example [${initialMarker}].mp4`, `Example [${newMarker}].mp4`]);

		await view.locator('button[data-action="configure"]').click();
		await expect(view.locator("#subsInitialScope")).toBeHidden();
		await expect(view.locator('[name="subscriptionName"]')).toHaveValue("Weekend videos");
		await view.locator('[name="subscriptionName"]').fill("Evening videos");
		await view.locator('[name="intervalMinutes"]').selectOption("360");
		await view.locator('select[name="format"]').selectOption("mkv");
		await view.locator('select[name="quality"]').selectOption("720");
		await page.locator("#subsAddBtn").click();
		await expect.poll(async () => (await list())[0]?.downloadOptions).toMatchObject({
			format: "mkv", quality: "720",
		});
		await expect(view.getByText("Evening videos", { exact: true })).toBeVisible();
		expect((await list())[0].intervalMinutes).toBe(360);

		const backlogDir = path.join(directory, "audio");
		await mkdir(backlogDir);
		await page.locator("#subsAddToggle").click();
		await page.locator("#subsUrlInput").fill("https://vimeo.com/channels/another");
		await page.locator("#subsDirectoryInput").fill(backlogDir);
		await view.locator('input[name="initialScope"][value="all"]').check();
		await view.locator('select[name="mediaType"]').selectOption("audio");
		await view.locator('select[name="format"]').selectOption("mp3");
		await page.locator("#subsAddBtn").click();
		await expect.poll(() => page.evaluate(async () => {
			const history = await window.electronAPI.ipcRenderer.invoke("get-download-history");
			return history.filter(({ format }) => format === "mp3").map(({ filename }) => filename).sort();
		})).toEqual([`Example [${initialMarker}].mp3`, `Example [${newMarker}].mp3`].sort());

		await page.emulateMedia({ reducedMotion: "reduce" });
		await page.evaluate(() => document.getElementById("test-disable-animations").remove());
		await page.locator("#subsAddToggle").click();
		await expect(page.locator("#subsAddBody")).toHaveCSS("transition-duration", "0s");
		await page.locator("#subsAddToggle").click();
		await expect(page.locator("#subsAddBody")).toBeHidden();

		const remove = view.locator('button[data-action="remove"]').first();
		await remove.click();
		await expect(page.locator("#subsConfirmDialog")).toBeVisible();
		await page.keyboard.press("Escape");
		await expect(page.locator("#subsConfirmDialog")).toBeHidden();
		await expect(remove).toBeFocused();
		expect(await list()).toHaveLength(2);
	} finally {
		await app.close();
		await rm(directory, { recursive: true, force: true });
	}
});
