const { test, expect } = require("@playwright/test");
const os = require("os");
const fs = require("fs");
const path = require("path");
const {
	launchApp,
	getExecutedCommands,
	clearExecutedCommands,
} = require("./helpers/electronApp");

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
		await page.waitForSelector("#view-compressor.active");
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
		await expect(selectedFiles.locator("br")).toHaveCount(2);
		await input.setInputFiles([]);
		await expect(selectedFiles).toHaveText("No files selected");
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

		// In compressor.js: crf = 69 - sliderVal. Setting slider to 39 gives crf = 30.
		await page.evaluate(() => {
			const slider = document.getElementById("quality-slider");
			slider.value = "39";
			slider.dispatchEvent(new Event("input", { bubbles: true }));
		});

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
});
