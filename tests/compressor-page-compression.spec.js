const { test, expect } = require("@playwright/test");
const os = require("os");
const fs = require("fs");
const path = require("path");
const {
	launchApp,
	getExecutedCommands,
	clearExecutedCommands,
} = require("./helpers/electronApp");

test("FFmpeg overrides accept a directory or an executable and locate the sibling probe", () => {
	const { getFfmpegPath, getFfprobePath } = require("../src/utils.js");
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ffmpeg-path-"));
	const ext = process.platform === "win32" ? ".exe" : "";
	const encoder = path.join(dir, "ffmpeg" + ext);
	const probe = path.join(dir, "ffprobe" + ext);
	try {
		fs.writeFileSync(encoder, "");
		fs.writeFileSync(probe, "");
		for (const override of [dir, encoder]) {
			global.window = { electronAPI: { fs, path, os, env: { YTDOWNLOADER_FFMPEG_PATH: override } } };
			expect(getFfmpegPath()).toBe(encoder);
			expect(getFfprobePath()).toBe(probe);
		}
	} finally {
		delete global.window;
		fs.rmSync(dir, { recursive: true, force: true });
	}
});

async function attachTestFile(page, fileName = "test_video.mp4") {
	const tempFilePath = path.join(os.tmpdir(), fileName);
	if (!fs.existsSync(tempFilePath)) {
		fs.writeFileSync(tempFilePath, "mock video content");
	}
	await page.setInputFiles("#fileInput", tempFilePath);
}

async function waitForFfmpegCommand(page) {
	await page.waitForFunction(() => {
		const cmds = window.__executedCommands || [];
		return cmds.some((cmd) => cmd.includes("-i") && !cmd.includes("-show_entries"));
	});
}

async function getFfmpegCommands(page) {
	const commands = await getExecutedCommands(page);
	return commands.filter(
		(cmd) => cmd.includes("-hide_banner") || (cmd.includes("-i") && !cmd.includes("-show_entries")),
	);
}

test.describe("Compressor Page Tests", () => {
	let electronApp;
	let page;

	test.beforeEach(async () => {
		const res = await launchApp({ sidebarCollapsed: "false", theme: "dark" });
		electronApp = res.app;
		page = res.page;
		await page.waitForFunction(() => typeof window.switchView === "function");
		await page.click("#compressorWin");
		// The view becomes active before its lazy module attaches the file handler.
		await expect(page.locator("#view-compressor.active #choose-videos")).toHaveText("Choose files");
	});

	test.afterEach(async () => {
		if (electronApp) {
			await electronApp.close();
		}
	});

	test("compression status is accessible and the dot moves with the sidebar", async () => {
		await attachTestFile(page);
		const button = page.locator("#compressorWin");
		const dot = page.locator("#compressionActivity");
		const toggle = page.locator("#sidebarCollapseBtn");
		await expect(toggle).toHaveAttribute("aria-expanded", "true");
		await expect(button).toHaveAccessibleName("Compressor");

		// Hold the mock process timers so the job remains active during the checks.
		await page.clock.install({ time: new Date("2026-01-01T12:00:00Z") });
		await page.clock.pauseAt(new Date("2026-01-01T12:00:01Z"));
		await page.locator("#compress-btn").click();
		await expect(button).toHaveAccessibleName("Compressor Compression in progress");
		await expect(dot).toBeVisible();
		await expect(dot).toHaveCSS("background-color", "rgb(80, 140, 230)");
		await expect(dot).toHaveCSS("position", "static");
		await toggle.click();
		await expect(dot).toHaveCSS("position", "absolute");
		await expect(dot).toHaveCSS("width", "8px");
		await page.clock.resume();
		await expect(dot).toBeHidden();
		await expect(button).toHaveAccessibleName("Compressor");
	});

	test("locale changes refresh compressor labels without losing the queue or target", async () => {
		const fr = require("../translations/fr-FR.json");
		await page.click("#homeWin");
		await page.evaluate(() => window.i18n.setLocale("fr-FR"));
		await page.click("#compressorWin");
		await expect(page.locator("#choose-videos")).toHaveText(fr.chooseFiles);
		await expect(page.locator("#file-summary")).toHaveText(fr.dropVideos);
		await page.click('[data-quality="target-size"]');
		await expect(page.locator("#target-label")).toHaveText(fr.sizePerFile);
		await page.selectOption("#target-unit", "target-percent");
		await page.fill("#target-percent-input", "35");
		await attachTestFile(page);
		await page.click("#homeWin");
		await page.evaluate(() => window.i18n.setLocale("en"));
		await page.click("#compressorWin");
		await expect(page.locator("#choose-videos")).toHaveText("+ Add files");
		await expect(page.locator("#file-summary")).toContainText("Files (1)");
		await expect(page.locator("#target-label")).toHaveText("Percentage of original size");
		await expect(page.locator("#target-percent-input")).toHaveValue("35");
		await expect(page.locator("#selected-files")).toContainText("test_video.mp4");
	});

	test("conflicting outputs explain how to process files separately", async ({}, testInfo) => {
		const folder = testInfo.outputPath("conflict");
		fs.mkdirSync(folder, {recursive: true});
		const files = ["clip.mp4", "clip_compressed.mp4"].map(name => {
			const file = path.join(folder, name);
			fs.writeFileSync(file, "test");
			return file;
		});
		await page.setInputFiles("#fileInput", files);
		await page.click("#compress-btn");
		const error = page.locator("#compressorError");
		await expect(error).toContainText("process it separately");
		await expect(error).toContainText("output format");
		await expect(page.locator("#selected-files .status-item")).toHaveCount(2);
	});

	test("a removed row's output stays reserved until the file is deleted", async ({}, testInfo) => {
		const folder = testInfo.outputPath("shared");
		const first = path.join(folder, "clip.mp4");
		const second = path.join(folder, "other", "clip.mp4");
		fs.mkdirSync(path.dirname(second), {recursive: true});
		fs.writeFileSync(first, "first");
		fs.writeFileSync(second, "second");
		// Supply the output that the mocked FFmpeg process would have created.
		const output = path.join(folder, "clip_compressed.mp4");
		fs.writeFileSync(output, "saved");

		await page.setInputFiles("#fileInput", first);
		await page.click("#compress-btn");
		await page.locator(".status-item.success [data-action=remove]").click();
		await page.setInputFiles("#fileInput", second);
		await electronApp.evaluate(({BrowserWindow}, dir) => {
			BrowserWindow.getAllWindows()[0].webContents.send("directory-path", [dir]);
		}, folder);
		await expect(page.locator("#custom-folder-path")).toHaveText(folder);
		await page.click("#compress-btn");
		await expect(page.locator("#compressorError")).toContainText("Output conflicts");
		expect(await getFfmpegCommands(page)).toHaveLength(1);

		fs.unlinkSync(output);
		await clearExecutedCommands(page);
		await page.click("#compress-btn");
		await waitForFfmpegCommand(page);
		expect((await getFfmpegCommands(page))[0].at(-1)).toBe(output);
		await expect(page.locator("#compressorError")).toBeEmpty();
	});

	test("selected filenames are displayed literally", async () => {
		const names = ["Video <sample> & notes.mp4", "Second video.mp4"];
		const input = page.locator("#fileInput");
		await input.setInputFiles(names.map((name) => ({
			name,
			mimeType: "video/mp4",
			buffer: Buffer.from("mock video content"),
		})));

		const selectedFiles = page.locator("#selected-files");
		for (const name of names) {
			await expect(selectedFiles).toContainText(name);
		}
		await expect(selectedFiles.locator(".status-item")).toHaveCount(2);
		await page.click("#clear-files");
		await expect(selectedFiles).toBeEmpty();
	});

	test("small file quality preset generates correct -crf 28 argument", async () => {
		await attachTestFile(page);

		// Select small file preset (CRF 28)
		await page.click('button[data-quality="small"]');

		await clearExecutedCommands(page);

		await page.click("#compress-btn");
		await waitForFfmpegCommand(page);

		const commands = await getFfmpegCommands(page);
		expect(commands.length).toBeGreaterThan(0);
		const ffmpegCmd = commands[commands.length - 1];

		expect(ffmpegCmd).toContain("-c:v");
		expect(ffmpegCmd).toContain("libx264");
		expect(ffmpegCmd).toContain("-crf");
		expect(ffmpegCmd).toContain("28");
		expect(ffmpegCmd).toContain("-preset");
		expect(ffmpegCmd).toContain("medium");
		expect(ffmpegCmd).toContain("-c:a");
		expect(ffmpegCmd).toContain("copy");
	});

	test("balanced quality preset generates default -crf 23 argument", async () => {
		await attachTestFile(page);

		// Select balanced preset (CRF 23)
		await page.click('button[data-quality="balanced"]');

		await clearExecutedCommands(page);

		await page.click("#compress-btn");
		await waitForFfmpegCommand(page);

		const commands = await getFfmpegCommands(page);
		expect(commands.length).toBeGreaterThan(0);
		const ffmpegCmd = commands[commands.length - 1];

		expect(ffmpegCmd).toContain("-crf");
		const crfIndex = ffmpegCmd.indexOf("-crf");
		expect(ffmpegCmd[crfIndex + 1]).toBe("23");
	});

	test("high quality preset generates -crf 18 argument", async () => {
		await attachTestFile(page);

		// Select high quality preset (CRF 18)
		await page.click('button[data-quality="high"]');

		await clearExecutedCommands(page);

		await page.click("#compress-btn");
		await waitForFfmpegCommand(page);

		const commands = await getFfmpegCommands(page);
		expect(commands.length).toBeGreaterThan(0);
		const ffmpegCmd = commands[commands.length - 1];

		expect(ffmpegCmd).toContain("-crf");
		const crfIndex = ffmpegCmd.indexOf("-crf");
		expect(ffmpegCmd[crfIndex + 1]).toBe("18");
	});

	test("custom CRF slider setting is passed to ffmpeg command", async () => {
		await attachTestFile(page);

		await page.click('button[data-quality="custom"]');

		const slider = page.getByRole("slider", {name: "Choose exact CRF"});
		await expect(slider).toHaveValue("23");
		await slider.press("End");
		await expect(page.locator("#crf-val")).toHaveValue("51");
		await slider.press("Home");
		await expect(page.locator("#crf-val")).toHaveValue("18");
		await slider.fill("30");
		await expect(page.locator("#crf-val")).toHaveValue("30");

		await clearExecutedCommands(page);

		await page.click("#compress-btn");
		await waitForFfmpegCommand(page);

		const commands = await getFfmpegCommands(page);
		expect(commands.length).toBeGreaterThan(0);
		const ffmpegCmd = commands[commands.length - 1];

		expect(ffmpegCmd).toContain("-crf");
		const crfIndex = ffmpegCmd.indexOf("-crf");
		expect(ffmpegCmd[crfIndex + 1]).toBe("30");
	});

	test("target size preset calculates and passes bitrate -b:v to ffmpeg command", async () => {
		await attachTestFile(page);

		await page.click('button[data-quality="target-size"]');

		// Set target size input to 10 MB
		await page.fill("#target-size-input", "10");

		await clearExecutedCommands(page);

		await page.click("#compress-btn");
		await waitForFfmpegCommand(page);

		const commands = await getFfmpegCommands(page);
		expect(commands.length).toBeGreaterThan(0);
		const ffmpegCmd = commands[commands.length - 1];

		expect(ffmpegCmd).toContain("-b:v");
		const bvIndex = ffmpegCmd.indexOf("-b:v");
		expect(ffmpegCmd[bvIndex + 1]).toMatch(/^\d+$/);
	});

	test("x265 encoder selection uses libx265 codec in ffmpeg command", async () => {
		await attachTestFile(page);

		await page.click('button[data-quality="balanced"]');
		await page.click("#advanced-toggle-btn");
		await page.selectOption("#encoder", "x265");

		await clearExecutedCommands(page);

		await page.click("#compress-btn");
		await waitForFfmpegCommand(page);

		const commands = await getFfmpegCommands(page);
		expect(commands.length).toBeGreaterThan(0);
		const ffmpegCmd = commands[commands.length - 1];

		expect(ffmpegCmd).toContain("-c:v");
		const cvIndex = ffmpegCmd.indexOf("-c:v");
		expect(ffmpegCmd[cvIndex + 1]).toBe("libx265");
	});

	test("compression speed preset passes -preset flag to ffmpeg command", async () => {
		await attachTestFile(page);

		await page.click('button[data-quality="balanced"]');
		await page.click("#advanced-toggle-btn");
		await page.selectOption("#compression-speed", "slow");

		await clearExecutedCommands(page);

		await page.click("#compress-btn");
		await waitForFfmpegCommand(page);

		const commands = await getFfmpegCommands(page);
		expect(commands.length).toBeGreaterThan(0);
		const ffmpegCmd = commands[commands.length - 1];

		expect(ffmpegCmd).toContain("-preset");
		const presetIndex = ffmpegCmd.indexOf("-preset");
		expect(ffmpegCmd[presetIndex + 1]).toBe("slow");
	});

	test("audio format selection passes -c:a copy to ffmpeg command", async () => {
		await attachTestFile(page);

		await page.click('button[data-quality="balanced"]');
		await page.click("#advanced-toggle-btn");
		await page.selectOption("#audio-format", "copy");

		await clearExecutedCommands(page);

		await page.click("#compress-btn");
		await waitForFfmpegCommand(page);

		const commands = await getFfmpegCommands(page);
		expect(commands.length).toBeGreaterThan(0);
		const ffmpegCmd = commands[commands.length - 1];

		expect(ffmpegCmd).toContain("-c:a");
		const caIndex = ffmpegCmd.indexOf("-c:a");
		expect(ffmpegCmd[caIndex + 1]).toBe("copy");
	});

	test("file extension selection sets output format extension", async () => {
		await attachTestFile(page);

		await page.click('button[data-quality="balanced"]');
		await page.click("#advanced-toggle-btn");
		await page.selectOption("#file_extension", "mkv");

		await clearExecutedCommands(page);

		await page.click("#compress-btn");
		await waitForFfmpegCommand(page);

		const commands = await getFfmpegCommands(page);
		expect(commands.length).toBeGreaterThan(0);
		const ffmpegCmd = commands[commands.length - 1];

		const outputPath = ffmpegCmd[ffmpegCmd.length - 1];
		expect(outputPath.endsWith(".mkv")).toBe(true);
	});

	test("destination and suffix stay aligned and preview the output name", async () => {
		await page.setViewportSize({width: 1200, height: 800});
		await attachTestFile(page, "holiday.mp4");
		const folder = page.locator("#custom-folder-select");
		const suffix = page.locator("#output-suffix");
		const destination = path.join(os.tmpdir(), "long folder name ".repeat(5), "Clips");
		await electronApp.evaluate(({BrowserWindow}, dir) => {
			BrowserWindow.getAllWindows()[0].webContents.send("directory-path", [dir]);
		}, destination);
		await expect(folder).toHaveAttribute("title", destination);
		await expect(folder).toHaveAccessibleName("Change folder…");
		const bounds = await folder.boundingBox();
		expect(await suffix.boundingBox()).toMatchObject({y: bounds.y, height: bounds.height});
		await suffix.fill("_small");
		await expect(page.locator("#output-preview")).toHaveText("holiday_small.mp4");
		await page.setViewportSize({width: 660, height: 720});
		await page.click("#reset-folder");
		await expect(folder).toBeFocused();
		await expect(folder).toContainText("Output in same folder");
	});

	test("empty suffix on same folder falls back to _compressed to prevent source overwrite", async () => {
		await attachTestFile(page, "video_to_compress.mp4");

		await page.click('button[data-quality="balanced"]');
		await page.fill("#output-suffix", "");

		await clearExecutedCommands(page);

		await page.click("#compress-btn");
		await waitForFfmpegCommand(page);

		const commands = await getFfmpegCommands(page);
		expect(commands.length).toBeGreaterThan(0);
		const ffmpegCmd = commands[commands.length - 1];

		const outputPath = ffmpegCmd[ffmpegCmd.length - 1];
		expect(outputPath.includes("video_to_compress_compressed.mp4")).toBe(true);
	});

	test("custom suffix is applied when custom file extension is selected", async () => {
		await attachTestFile(page, "sample.mp4");

		await page.click('button[data-quality="balanced"]');
		await page.click("#advanced-toggle-btn");
		await page.selectOption("#file_extension", "mkv");
		await page.fill("#output-suffix", "_small720");

		await clearExecutedCommands(page);

		await page.click("#compress-btn");
		await waitForFfmpegCommand(page);

		const commands = await getFfmpegCommands(page);
		expect(commands.length).toBeGreaterThan(0);
		const ffmpegCmd = commands[commands.length - 1];

		const outputPath = ffmpegCmd[ffmpegCmd.length - 1];
		expect(outputPath.endsWith("sample_small720.mkv")).toBe(true);
	});

	test("case-insensitive extension match falls back to _compressed on Windows/macOS", async () => {
		await attachTestFile(page, "video_uppercase.MP4");

		await page.click('button[data-quality="balanced"]');
		await page.click("#advanced-toggle-btn");
		await page.selectOption("#file_extension", "mp4");
		await page.fill("#output-suffix", "");

		await clearExecutedCommands(page);

		await page.click("#compress-btn");
		await waitForFfmpegCommand(page);

		const commands = await getFfmpegCommands(page);
		expect(commands.length).toBeGreaterThan(0);
		const ffmpegCmd = commands[commands.length - 1];

		const outputPath = ffmpegCmd[ffmpegCmd.length - 1];
		expect(outputPath.toLowerCase().includes("video_uppercase_compressed.mp4")).toBe(true);
	});

	test("no video format saves the selected audio and drops the picture", async () => {
		await attachTestFile(page);

		await page.click('button[data-quality="balanced"]');
		await page.click("#advanced-toggle-btn");
		await page.selectOption("#file_extension", "no-video");
		await page.selectOption("#audio-format", "mp3");

		await clearExecutedCommands(page);

		await page.click("#compress-btn");
		await waitForFfmpegCommand(page);

		const commands = await getFfmpegCommands(page);
		expect(commands.length).toBeGreaterThan(0);
		const ffmpegCmd = commands[commands.length - 1];

		expect(ffmpegCmd).toContain("-vn");
		expect(ffmpegCmd).not.toContain("-c:v");
		const caIndex = ffmpegCmd.indexOf("-c:a");
		expect(ffmpegCmd[caIndex + 1]).toBe("mp3");
		expect(ffmpegCmd[ffmpegCmd.length - 1].endsWith(".mp3")).toBe(true);
	});

	test("shows measured savings and growth in the original rows, then accepts more files", async ({}, testInfo) => {
		const folder = testInfo.outputPath("sizes");
		fs.mkdirSync(folder, {recursive: true});
		const inputs = ["first", "second"].map((name, index) => {
			const source = path.join(folder, name + ".mp4");
			fs.writeFileSync(source, Buffer.alloc(4096));
			// The mock emits a successful close. Supply the actual files for the stat call.
			fs.writeFileSync(path.join(folder, name + "_compressed.mp4"), Buffer.alloc(index ? 6144 : 1024));
			return source;
		});
		for (const source of inputs) await page.setInputFiles("#fileInput", source);
		await expect(page.locator("#file-summary")).toContainText("8 KB");
		// Avoid auto-probing during the timed part of the batch.
		await page.click("#advanced-toggle-btn");
		await page.selectOption("#encoder", "x264");
		await page.clock.install({ time: new Date("2026-01-01T12:00:00Z") });
		await page.clock.pauseAt(new Date("2026-01-01T12:00:01Z"));
		await page.click("#compress-btn");
		const rows = page.locator("#selected-files .status-item");
		await expect(rows).toHaveCount(2);
		await page.clock.runFor(10);
		await expect(rows.last().getByRole("progressbar", {name: "second.mp4"})).toBeVisible();
		const open = rows.first().getByRole("button", {name: /^Open/});
		const folderButton = rows.first().getByRole("button", {name: /^Show in folder/});
		await expect(open).toHaveCSS("font-size", "13px");
		await expect(folderButton).toHaveCSS("font-size", "13px");
		await page.clock.resume();
		await expect(rows.first()).toContainText("4 KB → 1 KB");
		await expect(rows.first()).toContainText("75% smaller");
		await expect(rows.last()).toContainText("4 KB → 6 KB");
		await expect(rows.last()).toContainText("50% larger");
		await expect(folderButton).toHaveCSS("font-size", "13px");
		await expect(rows.first()).toContainText("first_compressed.mp4");
		await expect(page.locator("#compress-btn")).toHaveText("Compress more");
		await rows.last().getByRole("button", {name: /Remove/}).click();
		await expect(rows).toHaveCount(1);
	});

	test("target controls appear only in Target Size mode", async () => {
		const target = page.locator("#target-size-container");
		await expect(target).toBeHidden();
		await page.click('[data-quality="target-size"]');
		await expect(target).toBeVisible();
		await page.click('[data-quality="custom"]');
		await expect(target).toBeHidden();
		await page.click('[data-quality="quality"]');
		await expect(target).toBeHidden();
	});

	test("percentage mode previews the original fraction and validates input", async () => {
		await attachTestFile(page);
		await page.click('[data-quality="target-size"]');
		await page.selectOption("#target-unit", "target-percent");
		await page.fill("#target-percent-input", "25");
		await expect(page.locator("#target-preview")).toContainText("75% smaller");
		await page.fill("#target-percent-input", "120");
		await page.click("#compress-btn");
		await expect(page.locator("#target-percent-input")).toBeFocused();
		await page.click('[data-quality="custom"]');
		await page.fill("#crf-val", "19");
		await expect(page.locator("#quality-slider")).toHaveValue("19");
	});

	test("cancelling stops the queue and retry reuses the same row", async () => {
		await attachTestFile(page);
		await attachTestFile(page, "second.mp4");
		await page.clock.install({ time: new Date("2026-01-01T12:00:00Z") });
		await page.clock.pauseAt(new Date("2026-01-01T12:00:01Z"));
		await page.click("#compress-btn");
		await page.click("#cancel-btn");
		await page.clock.resume();
		const row = page.locator(".status-item").first();
		await expect(row).toContainText("Cancelled");
		await expect(page.locator(".status-item").last()).not.toContainText("Cancelled");
		await page.evaluate(() => { window.__mockCompressionError = "No space left on device"; });
		await row.getByRole("button", {name: /Retry/}).click();
		await expect(row).toContainText("disk space");
		await expect(page.locator(".status-item")).toHaveCount(2);
	});
});
