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
	const expectedPath = path.join(directory, `Example [${id}].mp4`);
	const ytDlpCalls = [];
	const history = [];
	const originalExecPromise = YTDlpWrap.prototype.execPromise;

	YTDlpWrap.prototype.execPromise = async (args, options, signal) => {
		ytDlpCalls.push({ args, options, signal });

		if (args.includes("--dump-single-json")) {
			return JSON.stringify({
				title: "Example channel",
				entries: [
					{ id, title: "Example" },
					{ id: "U1234567890", live_status: "is_upcoming" },
				],
			});
		}

		await writeFile(expectedPath, "video");

		return JSON.stringify(expectedPath) + "\n";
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

		expect(listing).toEqual({
			title: "Example channel",
			entries: [{ id, title: "Example", url: videoUrl }],
		});
		expect(ytDlpCalls[0].args.at(-1)).toBe("https://www.youtube.com/@example/videos");
		expect(ytDlpCalls[0].args).toContain("http://localhost:3128");
		expect(ytDlpCalls[0].options.shell).toBe(false);

		const downloadOptions = {
			type: "video",
			format: "mp4",
			quality: "1080",
			codec: "h264",
			frameRate: "30",
			audioLanguage: "en",
			subtitles: "es",
		};
		const subscription = { directory, downloadOptions };
		const downloadedPath = await worker.download(subscription, listing.entries[0], signal);

		expect(downloadedPath).toBe(expectedPath);
		expect(ytDlpCalls[1].args.at(-1)).toBe(videoUrl);
		expect(ytDlpCalls[1].args).toEqual(expect.arrayContaining([
			"--recode-video", "mp4", "res:1080,vcodec:h264,fps:30",
			"bv+ba[language^=en]/b[language^=en]/bv*+ba/b", "--sub-langs", "es",
		]));
		expect(history).toEqual([{
			title: "Example",
			url: videoUrl,
			filePath: expectedPath,
			filename: path.basename(expectedPath),
			format: "mp4",
			mediaType: "video",
			fileSize: 5,
		}]);
	} finally {
		YTDlpWrap.prototype.execPromise = originalExecPromise;
		await rm(directory, { recursive: true, force: true });
	}
});

test("the subscription worker lists mixed collections and downloads the returned item URL", async () => {
	const directory = await mkdtemp(path.join(os.tmpdir(), "subscriptions-collection-"));
	const sourceUrl = "https://videos.example/@creator?tab=uploads";
	const videoUrl = "https://vimeo.com/1234";
	const audioUrl = "https://audio.example/tracks/first";
	const id = sourceEntryId("1234", videoUrl);
	const expectedPath = path.join(directory, `Example [${id}].mp4`);
	const ytDlpCalls = [];
	const originalExecPromise = YTDlpWrap.prototype.execPromise;

	YTDlpWrap.prototype.execPromise = async (args) => {
		ytDlpCalls.push(args);

		if (!args.includes("--dump-single-json")) {
			await writeFile(expectedPath, "video");

			return JSON.stringify(expectedPath);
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
		const listing = await worker.listEntries(sourceUrl, signal);

		expect(listing.entries).toEqual([
			{ id, url: videoUrl, title: "1234" },
			{ id: sourceEntryId("1234", audioUrl), url: audioUrl, title: "1234" },
		]);
		expect(listing.entries[0].id).not.toBe(listing.entries[1].id);
		expect(ytDlpCalls[0].at(-1)).toBe(sourceUrl);
		expect(ytDlpCalls[0]).not.toContain("--compat-options");

		const subscription = { directory, downloadOptions: {} };
		const downloadedPath = await worker.download(subscription, listing.entries[0], signal);

		expect(downloadedPath).toBe(expectedPath);
		expect(ytDlpCalls[1].at(-1)).toBe(videoUrl);
		expect(ytDlpCalls[1]).toContain(`%(title).160s [${id}].%(ext)s`);

		await expect(worker.listEntries(videoUrl, signal)).rejects.toThrow("subscriptionUnsupportedSource");
		await expect(worker.download({ directory }, { id, url: "file:///tmp/video" }, signal))
			.rejects.toThrow("invalidUrl");
	} finally {
		YTDlpWrap.prototype.execPromise = originalExecPromise;
		await rm(directory, { recursive: true, force: true });
	}
});

test("a failed subscription check logs the command without exposing credentials", async () => {
	const originalExecPromise = YTDlpWrap.prototype.execPromise;
	const originalLog = console.log;
	const messages = [];
	const sourceUrl = "https://source-user:source-password@videos.example/channel?token=private-token";
	const proxy = "https://user:private-password@proxy.example";
	let executedArgs;

	try {
		console.log = (...args) => messages.push(args.join(" "));
		YTDlpWrap.prototype.execPromise = async (args) => {
			executedArgs = args;
			throw new Error("Offline");
		};
		const worker = createSubscriptionDownloads({ userData: os.tmpdir() });
		worker.configure({ ytDlpPath: "test tools/yt-dlp", proxyMode: "custom", proxy });

		await expect(worker.listEntries(sourceUrl, new AbortController().signal)).rejects.toThrow("checkFailed");
		expect(executedArgs).toContain(proxy);
		expect(executedArgs.at(-1)).toBe(sourceUrl);
		expect(messages).toHaveLength(1);
		expect(messages[0]).toContain('"test tools/yt-dlp" --ignore-config');
		expect(messages[0]).toContain("--dump-single-json");
		expect(messages[0]).toContain("https://videos.example/channel");
		expect(messages[0]).not.toContain("source-user");
		expect(messages[0]).not.toContain("source-password");
		expect(messages[0]).not.toContain("private-token");
		expect(messages[0]).not.toContain("private-password");

		const youtubeUrl = "https://www.youtube.com/watch?token=first&v=abc&token=second&list=xyz";
		await expect(worker.listEntries(youtubeUrl, new AbortController().signal)).rejects.toThrow("checkFailed");
		expect(executedArgs.at(-1)).toBe(youtubeUrl);
		expect(messages[1]).toContain("?token=REDACTED&v=abc&token=REDACTED&list=xyz");
	} finally {
		console.log = originalLog;
		YTDlpWrap.prototype.execPromise = originalExecPromise;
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
			const [initialSubscription] = await api.list();

			return initialSubscription.id;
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
				url: "https://vimeo.com/channels/example",
				name: "Weekend videos",
				intervalMinutes: 360,
				enabled: false,
			})]);

		const [restoredSubscription] = await page.evaluate(() => window.electronAPI.subscriptions.list());
		expect(restoredSubscription.id).not.toBe(initialId);
		expect(JSON.parse(await readFile(backupPath, "utf8"))).toHaveProperty("version");

		await writeFile(backupPath, "{");
		await expect(page.evaluate(() => window.electronAPI.subscriptions.importBackup()))
			.rejects.toThrow("not valid JSON");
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

function mockVimeoDownloads(app, initialId) {
	return app.evaluate(({ app }, { initialId, wrapperPath }) => {
		const YTDlpWrap = process.mainModule.require(wrapperPath).default;
		const { writeFile } = process.mainModule.require("node:fs/promises");
		const path = process.mainModule.require("node:path");

		global.subscriptionTestIds = [initialId];
		YTDlpWrap.prototype.execPromise = async (args) => {
			if (args.includes("--dump-single-json")) {
				if (global.pauseSubscriptionListing) {
					await new Promise((resolve) => {
						global.resumeSubscriptionListing = resolve;
					});
				}

				return JSON.stringify({
					title: "Example channel",
					entries: global.subscriptionTestIds.map((id) => ({
						id,
						title: id,
						url: `https://vimeo.com/${id}`,
					})),
				});
			}

			const url = new URL(args.at(-1));

			if (url.hostname !== "vimeo.com" || !/^\/\d+$/.test(url.pathname)) {
				throw new Error("Expected a Vimeo video URL");
			}

			const outputDirectory = args[args.indexOf("-P") + 1];
			const audioFormatIndex = args.indexOf("--audio-format");
			const outputFormat = audioFormatIndex === -1 ? "mp4" : args[audioFormatIndex + 1];
			const outputTemplate = args[args.indexOf("-o") + 1];
			const filename = outputTemplate
				.replace("%(title).160s", "Example")
				.replace("%(ext)s", outputFormat);
			const filePath = path.join(outputDirectory, filename);
			await writeFile(filePath, "video");

			return JSON.stringify(filePath);
		};

		return app.getPath("exe");
	}, { initialId, wrapperPath: require.resolve("yt-dlp-wrap-plus") });
}

test("the Subscriptions page follows a Vimeo channel and offers missing videos for backfill", async () => {
	const directory = await mkdtemp(path.join(os.tmpdir(), "subscriptions-electron-"));
	const initialId = "1234";
	const newId = "5678";
	const initialEntryId = sourceEntryId(initialId, `https://vimeo.com/${initialId}`);
	const newEntryId = sourceEntryId(newId, `https://vimeo.com/${newId}`);
	const { app, page } = await launchApp();
	const listSubscriptions = () => page.evaluate(() => window.electronAPI.subscriptions.list());
	const downloadedFilenames = () => page.evaluate(async () => {
		const history = await window.electronAPI.ipcRenderer.invoke("get-download-history");

		return history.map(({ filename }) => filename);
	});

	try {
		const executable = await mockVimeoDownloads(app, initialId);

		await page.evaluate((executable) => window.electronAPI.ipcRenderer.invoke(
			"subscriptions:configure", { ytDlpPath: executable },
		), executable);
		await page.locator("#subscriptionsWin").click();
		await page.getByLabel("Subscription URL").fill("https://vimeo.com/channels/example");
		await page.locator("#subsDirectoryInput").fill(directory);
		await page.locator('#subsAddForm [name="subscriptionName"]').fill("Weekend videos");
		await page.locator('#subsAddForm [name="intervalMinutes"]').selectOption("120");
		await page.locator("#subsAddBtn").click();

		await expect.poll(async () => (await listSubscriptions())[0]?.lastCheckedAt).toBeGreaterThan(0);
		const view = page.locator("#view-subscriptions");
		await expect(view.getByText("Weekend videos", { exact: true })).toBeVisible();
		await expect(view.getByText("Example channel", { exact: true })).toHaveCount(0);
		await expect(view.locator(".subs-card-meta dt")).toHaveCount(3);
		await expect(page.locator("#subsAddToggle")).toHaveAttribute("aria-expanded", "false");
		await expect(page.locator("#subsAddToggle")).toBeFocused();
		expect((await listSubscriptions())[0]).toMatchObject({ title: "Example channel", intervalMinutes: 120 });

		// Opening the folder should use the saved path even while the user is editing it.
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

		const savedDirectory = path.join(directory, "saved");
		await directoryField.fill(savedDirectory);
		await view.getByRole("button", { name: "Save folder" }).click();
		await expect.poll(async () => (await listSubscriptions())[0]?.directory).toBe(savedDirectory);
		await expect(directoryField).toBeFocused();
		await directoryField.fill(directory);
		await view.getByRole("button", { name: "Save folder" }).click();
		await expect.poll(async () => (await listSubscriptions())[0]?.directory).toBe(directory);

		await app.evaluate((_, newId) => global.subscriptionTestIds.push(newId), newId);
		await view.locator('button[data-action="check"]').click();

		await expect.poll(downloadedFilenames).toEqual([`Example [${newEntryId}].mp4`]);
		await expect.poll(async () => (await listSubscriptions())[0]?.pendingCount).toBe(0);

		// Finish the scan while the user is typing to check that the form keeps focus.
		await app.evaluate(() => { global.pauseSubscriptionListing = true; });
		await view.locator('button[data-action="scan"]').click();
		await expect.poll(() => app.evaluate(() => typeof global.resumeSubscriptionListing)).toBe("function");
		await page.locator("#subsAddToggle").click();
		await page.locator("#subsUrlInput").fill("https://vimeo.com/channels/draft");
		await app.evaluate(() => {
			global.pauseSubscriptionListing = false;
			global.resumeSubscriptionListing();
		});

		const missingVideoCheckbox = view.locator(".subs-scan-panel").getByRole("checkbox");
		await expect(missingVideoCheckbox).toHaveCount(1);
		await expect(page.locator("#subsUrlInput")).toBeFocused();
		await page.locator("#subsAddToggle").click();
		await expect(missingVideoCheckbox).toHaveAccessibleName(new RegExp(initialId));
		await missingVideoCheckbox.check();
		await view.locator('button[data-action="backfill"]').click();
		await expect.poll(downloadedFilenames).toEqual([
			`Example [${initialEntryId}].mp4`,
			`Example [${newEntryId}].mp4`,
		]);

		await view.locator('button[data-action="configure"]').click();
		await expect(view.locator("#subsInitialScope")).toBeHidden();
		await expect(view.locator('[name="subscriptionName"]')).toHaveValue("Weekend videos");
		await view.locator('[name="subscriptionName"]').fill("Evening videos");
		await view.locator('[name="intervalMinutes"]').selectOption("360");
		await view.locator('select[name="format"]').selectOption("mkv");
		await view.locator('select[name="quality"]').selectOption("720");
		await page.locator("#subsAddBtn").click();
		await expect.poll(async () => (await listSubscriptions())[0]?.downloadOptions).toMatchObject({
			format: "mkv", quality: "720",
		});
		await expect(view.getByText("Evening videos", { exact: true })).toBeVisible();
		expect((await listSubscriptions())[0].intervalMinutes).toBe(360);

		const audioDirectory = path.join(directory, "audio");
		await mkdir(audioDirectory);
		await page.locator("#subsAddToggle").click();
		await page.locator("#subsUrlInput").fill("https://vimeo.com/channels/another");
		await page.locator("#subsDirectoryInput").fill(audioDirectory);
		await view.locator('input[name="initialScope"][value="all"]').check();
		await view.locator('select[name="mediaType"]').selectOption("audio");
		await view.locator('select[name="format"]').selectOption("mp3");
		await page.locator("#subsAddBtn").click();
		await expect.poll(() => page.evaluate(async () => {
			const history = await window.electronAPI.ipcRenderer.invoke("get-download-history");

			return history
				.filter(({ format }) => format === "mp3")
				.map(({ filename }) => filename)
				.sort();
		})).toEqual([`Example [${initialEntryId}].mp3`, `Example [${newEntryId}].mp3`].sort());

		await page.emulateMedia({ reducedMotion: "reduce" });
		await page.evaluate(() => document.getElementById("test-disable-animations").remove());
		await page.locator("#subsAddToggle").click();
		await expect(page.locator("#subsAddBody")).toHaveCSS("transition-duration", "0s");
		await page.locator("#subsAddToggle").click();
		await expect(page.locator("#subsAddBody")).toBeHidden();

		const removeButton = view.locator('button[data-action="remove"]').first();
		await removeButton.click();
		await expect(page.locator("#subsConfirmDialog")).toBeVisible();
		await page.keyboard.press("Escape");
		await expect(page.locator("#subsConfirmDialog")).toBeHidden();
		await expect(removeButton).toBeFocused();
		expect(await listSubscriptions()).toHaveLength(2);

		await page.locator("#logsWin").click();
		const commands = page.locator("#logsConsole .log-msg").filter({ hasText: "[Subscriptions] Command:" });
		const listings = commands.filter({ hasText: "--dump-single-json" });
		const downloads = commands.filter({ hasText: "--no-playlist" });

		await expect(listings.filter({ hasText: "https://vimeo.com/channels/example" }).first()).toBeVisible();
		await expect(downloads.filter({ hasText: `https://vimeo.com/${newId}` })).toHaveCount(2);
		await expect(downloads.filter({ hasText: `https://vimeo.com/${initialId}` })).toHaveCount(2);
		await expect(downloads.filter({ hasText: "--audio-format mp3" })).toHaveCount(2);
	} finally {
		await app.close();
		await rm(directory, { recursive: true, force: true });
	}
});
