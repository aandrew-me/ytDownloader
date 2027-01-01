const { test, expect } = require("@playwright/test");
const { chmod, mkdir, writeFile } = require("node:fs/promises");
const { basename, dirname, join } = require("node:path");
const {
	launchApp,
	getExecutedCommands,
	clearExecutedCommands,
} = require("./helpers/electronApp");

async function waitForInfoPanel(page) {
	await page.waitForFunction(() => {
		const el = document.getElementById("hidden");
		return el && el.style.display === "inline-block";
	});
}

async function triggerClick(page, elementId) {
	await page.evaluate((id) => {
		const el = document.getElementById(id);
		if (el) el.click();
	}, elementId);
}

test.describe("Main Page Download Tests", () => {
	let electronApp;
	let page;

	test.beforeEach(async () => {
		const res = await launchApp();
		electronApp = res.app;
		page = res.page;
	});

	test.afterEach(async () => {
		if (electronApp) {
			await electronApp.close();
		}
	});

	test("download preview updates sizes, modes and embedded audio", async () => {
		const downloadDir = await page.evaluate(() => window.app.state.downloadDir);
		const homePath = page.locator("#homePathDisplay");
		await expect(homePath).toBeVisible();
		await expect(homePath).toHaveText(basename(downloadDir));
		await expect(homePath).toHaveAttribute("title", downloadDir);
		await page.route("https://i.ytimg.com/**", route => route.fulfill({
			contentType: "image/png", path: "assets/images/thumb.png",
		}));
		await page.evaluate(() => window.app.getInfo("https://www.youtube.com/watch?v=dQw4w9WgXcQ"));
		await waitForInfoPanel(page);
		await expect(page.locator("#previewImage")).toBeVisible();
		await page.locator("#editMediaTitle").click();
		await page.locator("#titleName").fill("Edited title");
		await page.locator("#titleName").press("Enter");
		await expect(page.locator("#editMediaTitle")).toHaveText("Edited title");
		expect(await page.evaluate(() => window.app.state.videoInfo.title)).toBe("Edited title");
		await page.locator("#editMediaTitle").click();
		await page.locator("#titleName").fill("Unsaved");
		await page.locator("#cancelTitle").click();
		await expect(page.locator("#editMediaTitle")).toHaveText("Edited title");
		await page.locator("#editMediaTitle").click();
		await page.locator("#titleName").fill("  ");
		await expect(page.locator("#applyTitle")).toBeDisabled();
		await page.locator("#titleName").fill("First line\nSecond line");
		await page.locator("#applyTitle").click();
		await expect(page.locator("#editMediaTitle")).toHaveText("First line Second line");
		await expect(page.locator("#downloadDestination span")).toHaveText(downloadDir);
		await expect(page.locator("#previewMeta")).toContainText("Test Channel Name");
		await expect(page.locator("#downloadEstimate")).toContainText("53 MB");
		await page.locator("#videoFormatSelectContainer .ss-main").click();
		await page.locator(".ss-option").filter({hasText: "720p"}).first().click();
		await expect(page.locator("#audioForVideo")).toBeHidden();
		await expect(page.locator("#downloadEstimate")).toContainText("25 MB");
		const videoTab = page.locator("#videoToggle");
		const audioTab = page.locator("#audioToggle");
		const selectedBackground = await videoTab.evaluate(tab => getComputedStyle(tab).backgroundColor);
		const idleBackground = await audioTab.evaluate(tab => getComputedStyle(tab).backgroundColor);
		expect(selectedBackground).not.toBe(idleBackground);
		await audioTab.click();
		await expect(audioTab).toHaveCSS("background-color", selectedBackground);
		await expect(videoTab).toHaveCSS("background-color", idleBackground);
		await videoTab.click();
		await expect(videoTab).toHaveCSS("background-color", selectedBackground);
		await expect(audioTab).toHaveCSS("background-color", idleBackground);
		await audioTab.click();
		await expect(page.locator("#audioDownload")).toBeVisible();
		await expect(page.locator("#videoDownload")).toBeHidden();
		await expect(page.locator("#downloadEstimate")).toContainText("3 MB");
		await page.locator("#advancedAudioToggle").click();
		await expect(page.locator("#advancedAudioToggle")).toHaveAttribute("aria-expanded", "true");
	});

	test("More options opens and closes after changing video format", async () => {
		await page.evaluate(() => window.app.getInfo(window.__mockMetadata.url));
		await waitForInfoPanel(page);
		await page.locator("#videoFormatSelectContainer .ss-main").click();
		await page.locator(".ss-option").filter({ hasText: "720p" }).first().click();
		const toggle = page.locator("#advancedVideoToggle");
		await toggle.click();
		await expect(toggle).toHaveAttribute("aria-expanded", "true");
		await expect(page.locator("#advanced")).toBeVisible();
		await toggle.click();
		await expect(toggle).toHaveAttribute("aria-expanded", "false");
		await expect(page.locator("#advanced")).toBeHidden();
	});

	test("More options tracks overrides and restores defaults", async () => {
		await page.evaluate(() => {
			window.__mockMetadata.duration = 245;
			window.__mockMetadata.subtitles = {
				en: [{ ext: "vtt", name: "English - en" }],
				es: [{ ext: "vtt", name: "Spanish" }],
			};
			return window.app.getInfo(window.__mockMetadata.url);
		});
		await waitForInfoPanel(page);
		const toggle = page.locator("#advancedVideoToggle");
		const count = toggle.locator(".option-count");
		await toggle.click();
		await expect(page.locator("#selectedRangeDuration")).toHaveText("04:05");
		// Read all three positions in the same frame while the panel expands.
		const [startTime, slider, endTime] = await page.evaluate(() =>
			["min-time", "min-slider", "max-time"].map(id => document.getElementById(id).getBoundingClientRect().toJSON())
		);
		expect(startTime.x + startTime.width).toBeLessThan(slider.x);
		expect(endTime.x).toBeGreaterThan(slider.x + slider.width);
		expect(endTime.y).toBe(startTime.y);
		await expect(page.locator("#subLanguageSelect option[value=en]")).toHaveText("English");
		await expect(page.locator("#subChecked")).not.toBeChecked();
		await expect(page.locator("#downloadSubtitlesBtn")).toBeEnabled();
		await expect(page.locator("#customArgsInputHome")).toBeHidden();
		await expect(page.locator("#resetHomeOptions")).toBeHidden();

		await page.locator("#min-time").fill("00:15");
		await page.locator("#min-time").press("Tab");
		await expect(page.locator("#selectedRangeDuration")).toHaveText("03:50");
		await expect(count).toHaveText("1");
		await page.locator("#resetHomeRange").click();
		await expect(page.locator("#selectedRangeDuration")).toHaveText("04:05");
		await expect(count).toBeHidden();

		await page.locator("#subLanguageSelect").selectOption("es");
		await page.locator("#subFormatSelect").selectOption("vtt");
		await page.locator("#subChecked").check();
		await page.locator("#compatibleModeChecked").check();
		await page.locator("#quitChecked").check();
		await page.locator("#homeCustomOptions summary").click();
		await page.locator("#customArgsInputHome").fill("--no-mtime");
		await expect(page.locator("#homeArgsConfigured")).toBeVisible();
		await toggle.click();
		await expect(count).toHaveText("4");
		await toggle.click();
		await page.locator("#resetHomeOptions").click();
		await expect(page.locator("#homeOutputFormatSelect")).toBeEnabled();
		await expect(page.locator("#homeOutputFormatSelect")).toHaveValue("auto");
		await expect(page.locator("#subLanguageSelect")).toHaveValue("en");
		await expect(page.locator("#subFormatSelect")).toHaveValue("srt");
		await expect(page.locator("#customArgsInputHome")).toBeHidden();
		await expect(page.locator("#customArgsInputHome")).toHaveValue("");
		await expect(count).toBeHidden();
	});

	test("preview handles unknown audio size and a replacement link", async () => {
		await page.evaluate(async () => {
			window.__mockMetadata.title = "HDR Without Limits | Brilliant 8K Dolby Vision 60fps (4K/8K TV)";
			window.__mockMetadata.thumbnail = "";
			window.__mockMetadata.formats.find(f => f.format_id === "140").filesize = null;
			await window.app.getInfo("https://www.youtube.com/watch?v=dQw4w9WgXcQ");
		});
		await waitForInfoPanel(page);
		await expect(page.locator("#previewImage")).toBeHidden();
		await expect(page.locator("#downloadEstimate")).toContainText("Video ≈ 50 MB · Audio —");
		await page.locator("#audioFormatSelectContainer .ss-main").click();
		await page.locator(".ss-option").filter({hasText: "No Audio"}).first().click();
		await expect(page.locator("#videoToggle")).toHaveText("Video");
		await expect(page.locator("#downloadEstimate")).toContainText("50 MB");
		await page.evaluate(async () => {
			window.__mockMetadata.title = "Another title";
			await window.app.getInfo("https://www.youtube.com/watch?v=abcdefghijk");
		});
		await expect(page.locator("#editMediaTitle")).toHaveText("Another title");
		await page.locator("#closeHidden").click();
		await expect(page.locator("#singleModeSection #pasteUrl")).toBeVisible();
	});

	test("toolbar switch and link drops follow the active download mode", async () => {
		const auto = page.locator("#autoDownloadToggleBtn");
		await auto.click();
		await expect(auto).toBeChecked();
		await expect(page.locator("#quickPresetBar")).toBeVisible();
		await auto.click();
		await expect(auto).not.toBeChecked();
		const drop = text => page.evaluate(value => {
			const dataTransfer = new DataTransfer();
			dataTransfer.setData("text/uri-list", value);
			const home = document.getElementById("view-home");
			for (const type of ["dragover", "drop"]) {
				home.dispatchEvent(new DragEvent(type, {dataTransfer, cancelable: true}));
			}
		}, text);
		const url = "https://www.youtube.com/watch?v=dQw4w9WgXcQ";
		await drop(url);
		await expect(page.locator("#hidden")).toBeVisible();
		await drop(url + "\nhttps://example.org/video");
		await expect(page.locator("#batchUrlsInput")).toHaveValue(url + "\nhttps://example.org/video");
		await drop(url);
		await expect(page.locator("#batchUrlsInput")).toHaveValue(url + "\nhttps://example.org/video\n" + url);
		await expect(page.locator("#view-home")).not.toHaveClass(/drag-over/);
	});

	test("paste button is disabled during link fetching and re-enabled after completion", async () => {
		const testUrl = "https://www.youtube.com/watch?v=dQw4w9WgXcQ";

		await page.evaluate((url) => {
			window.electronAPI.clipboard.writeText(url);
		}, testUrl);

		// Trigger click and check disabled state immediately (synchronously set on click)
		const isDisabledDuringFetch = await page.evaluate(() => {
			const btn = document.getElementById("pasteUrl");
			btn.click();
			return btn.disabled;
		});
		expect(isDisabledDuringFetch).toBe(true);

		// Wait for info panel to be populated and displayed
		await waitForInfoPanel(page);

		// Verify paste button is re-enabled after fetching completes
		const isEnabledAfter = await page.$eval("#pasteUrl", (btn) => !btn.disabled);
		expect(isEnabledAfter).toBe(true);
	});

	test("video download produces correct yt-dlp command", async () => {
		const testUrl = "https://www.youtube.com/watch?v=dQw4w9WgXcQ";

		await page.evaluate((url) => {
			window.electronAPI.clipboard.writeText(url);
		}, testUrl);

		// Click paste button to fetch info
		await page.click("#pasteUrl");

		// Wait for info panel to be populated and displayed
		await waitForInfoPanel(page);

		await clearExecutedCommands(page);

		// Trigger "Download Video"
		await triggerClick(page, "videoDownload");

		await page.waitForFunction(() => {
			const cmds = window.__executedCommands || [];
			return cmds.some((cmd) => cmd.includes("-f"));
		});

		// Retrieve executed commands
		const commands = await getExecutedCommands(page);
		expect(commands.length).toBeGreaterThan(0);

		// Find download command (the one with -f flag)
		const downloadCmd = commands.find((cmd) => cmd.includes("-f"));
		expect(downloadCmd).toBeDefined();

		// Verify command structure
		expect(downloadCmd).toContain("-f");
		expect(downloadCmd).toContain("-P");
		expect(downloadCmd).toContain("-o");
		expect(downloadCmd).toContain("--ffmpeg-location");
		expect(downloadCmd.join(" ")).toContain("dQw4w9WgXcQ");
	});

	test("an explicit custom thumbnail override follows the generated default", async () => {
		await page.evaluate(() => window.electronAPI.clipboard.writeText("https://vimeo.com/123456"));
		await page.click("#pasteUrl");
		await waitForInfoPanel(page);
		await clearExecutedCommands(page);
		await page.evaluate(() => localStorage.setItem("customYtDlpArgs", "--no-embed-thumbnail"));
		await triggerClick(page, "videoDownload");
		const [command] = await getExecutedCommands(page);
		expect(command).toContain("--no-embed-thumbnail");
		expect(command.indexOf("--no-embed-thumbnail")).toBeGreaterThan(command.lastIndexOf("--embed-thumbnail"));
	});

	test("a thumbnail failure retries the same media once without artwork", async () => {
		await page.evaluate(() => {
			window.electronAPI.clipboard.writeText("https://vimeo.com/123456");
		});
		await page.click("#pasteUrl");
		await waitForInfoPanel(page);
		await clearExecutedCommands(page);
		await page.evaluate(file => {
			localStorage.setItem("customYtDlpArgs", "--replace-in-metadata album '^.*$' '--no-embed-thumbnail'");
			window.__mockDownloadStderr = "YT_ART EmbedThumbnail started NA " +
				JSON.stringify([file, "vid", "Youtube"]) + "\nERROR: Postprocessing: Conversion failed!\n";
			window.__mockExitCode = args => {
				window.__mockDownloadStderr = "YT_ART MoveFiles finished NA " + JSON.stringify([file, "vid", "Youtube"]) + "\n";
				return args.includes("--embed-thumbnail") ? 1 : 0;
			};
		}, __filename);
		await triggerClick(page, "videoDownload");
		await expect.poll(async () => (await getExecutedCommands(page)).filter(cmd => cmd.includes("-f")).length).toBe(2);
		const [first, retry] = (await getExecutedCommands(page)).filter(cmd => cmd.includes("-f"));
		expect(first).toContain("--embed-thumbnail");
		expect(retry).not.toContain("--embed-thumbnail");
		expect(retry.slice(retry.indexOf("album"), retry.indexOf("album") + 3)).toEqual(["album", "^.*$", "--no-embed-thumbnail"]);
		expect(retry.filter(arg => arg === "--no-embed-thumbnail")).toHaveLength(2);
		expect(retry).toEqual(expect.arrayContaining(["--no-embed-thumbnail", "--no-overwrites"]));
		expect(retry.at(-1)).toBe(first.at(-1));
		expect(retry[retry.indexOf("-f") + 1]).toBe(first[first.indexOf("-f") + 1]);
	});

	test("a blocked artwork retry cannot fall through to an unfiltered live URL", async () => {
		await page.evaluate(() => window.electronAPI.clipboard.writeText("https://www.youtube.com/watch?v=dQw4w9WgXcQ"));
		await page.click("#pasteUrl");
		await waitForInfoPanel(page);
		await clearExecutedCommands(page);
		const info = test.info().outputPath("cached.info.json");
		await writeFile(info, JSON.stringify({ id: "vid", extractor_key: "Youtube" }));
		await page.evaluate(({ file, info }) => {
			window.app.state.videoInfo.infoJsonPath = info;
			window.app.state.videoInfo.infoJsonFetchedAt = Date.now();
			window.__mockYtDlp.canUseBreakMatchFilters = async () => false;
			window.__mockDownloadStderr = "YT_ART EmbedThumbnail started NA " +
				JSON.stringify([file, "vid", "Youtube"]) + "\nERROR: Postprocessing: Conversion failed!\n";
			window.__mockExitCode = 1;
		}, { file: __filename, info });
		await triggerClick(page, "videoDownload");
		await expect(page.locator("#list .status-error")).toBeVisible();
		const commands = await getExecutedCommands(page);
		expect(commands).toHaveLength(1);
		expect(commands[0]).toContain("--load-info-json");
	});

	for (const outcome of ["skipped", "wrong media"]) {
		test("standard artwork recovery rejects " + outcome + " on exit zero", async () => {
			await page.evaluate(() => window.electronAPI.clipboard.writeText("https://vimeo.com/123456"));
			await page.click("#pasteUrl");
			await waitForInfoPanel(page);
			await clearExecutedCommands(page);
			await page.evaluate(({ file, outcome }) => {
				window.__mockDownloadStderr = "YT_ART EmbedThumbnail started NA " +
					JSON.stringify([file, "vid", "Vimeo"]) + "\nERROR: Postprocessing: Conversion failed!\n";
				window.__mockExitCode = () => {
					window.__mockDownloadStderr = outcome === "skipped" ? "" :
						"YT_ART MoveFiles finished NA " + JSON.stringify([file, "other", "Vimeo"]) + "\n";
					window.__mockExitCode = 0;
					return 1;
				};
			}, { file: __filename, outcome });
			await triggerClick(page, "videoDownload");
			await expect(page.locator("#list .status-error")).toBeVisible();
			expect(await getExecutedCommands(page)).toHaveLength(2);
		});
	}

	test("resuming an artwork retry keeps the container and ignores custom embedding", async () => {
		await page.evaluate(() => window.electronAPI.clipboard.writeText("https://vimeo.com/123456"));
		await page.click("#pasteUrl");
		await waitForInfoPanel(page);
		await clearExecutedCommands(page);
		const file = test.info().outputPath("paused.mkv");
		await writeFile(file, "media");
		await page.evaluate(file => {
			localStorage.setItem("customYtDlpArgs", "--embed-thumbnail --write-thumbnail --force-overwrites --no-warnings");
			window.__mockDownloadStderr = "YT_ART EmbedThumbnail started NA " +
				JSON.stringify([file, "vid", "Vimeo"]) + "\nERROR: Postprocessing: Conversion failed!\n";
			window.__mockExitCode = () => {
				window.__mockStayInProgress = true;
				window.__mockDownloadStderr = "YT_ART MoveFiles finished NA " + JSON.stringify([file, "vid", "Vimeo"]) + "\n";
				window.__mockExitCode = 0;
				return 1;
			};
		}, file);
		await triggerClick(page, "videoDownload");
		await expect.poll(async () => (await getExecutedCommands(page)).length).toBe(2);
		const pause = page.locator("#list .item .itemPause").first();
		await expect(page.locator("#downloadCount")).toHaveText("1");
		await pause.click();
		await expect(page.locator("#downloadCount")).toBeEmpty();
		await expect(pause).toHaveAttribute("title", /Resume/i);
		await page.evaluate(() => { window.__mockStayInProgress = false; });
		await pause.click();
		await expect(page.locator("#list .item .itemActions").first()).toBeVisible();
		const commands = await getExecutedCommands(page);
		expect(commands).toHaveLength(3);
		expect(commands[0].filter(arg => arg === "--embed-thumbnail")).toHaveLength(2);
		for (const command of commands.slice(1)) {
			expect(command.indexOf("--no-embed-thumbnail")).toBeGreaterThan(command.lastIndexOf("--embed-thumbnail"));
			expect(command.indexOf("--no-overwrites")).toBeGreaterThan(command.lastIndexOf("--force-overwrites"));
			expect(command).toEqual(expect.arrayContaining(["--no-embed-thumbnail", "--no-overwrites", "--write-thumbnail", "--no-warnings"]));
			expect(command[command.indexOf("--merge-output-format") + 1]).toBe("mkv");
		}
	});

	test("download thumbnail preserves URL characters in its src attribute", async () => {
		const thumbnailUrl = 'https://thumbnail.example.test/cover"art.png?width=320&height=180';
		await page.route("https://thumbnail.example.test/**", (route) => route.fulfill({
			path: join(__dirname, "../assets/images/thumb.png"),
			headers: { "Access-Control-Allow-Origin": "*" },
		}));
		await page.evaluate((thumbnail) => {
			window.__mockMetadata.thumbnail = thumbnail;
			window.electronAPI.clipboard.writeText(window.__mockMetadata.webpage_url);
		}, thumbnailUrl);
		await triggerClick(page, "pasteUrl");
		await waitForInfoPanel(page);
		await triggerClick(page, "videoDownload");

		const thumbnail = page.locator(".itemIconBox.loaded .itemIcon");
		await expect(thumbnail).toHaveAttribute("src", thumbnailUrl);
		await expect(page.locator(".itemIconBox .openThumbBtn")).toHaveCount(1);
	});

	test("download thumbnail uses the fallback for a non-web URL", async () => {
		await page.evaluate(() => {
			window.__mockMetadata.thumbnail = "ftp://thumbnail.example.test/cover.png";
			window.electronAPI.clipboard.writeText(window.__mockMetadata.webpage_url);
		});
		await triggerClick(page, "pasteUrl");
		await waitForInfoPanel(page);
		await triggerClick(page, "videoDownload");

		const thumbnail = page.locator(".itemIconBox.loaded .itemIcon");
		await expect(thumbnail).toHaveAttribute("src", "../assets/images/download-placeholder.svg#video");
		await expect(thumbnail).toHaveJSProperty("naturalWidth", 156);
		await expect(page.locator(".itemIconBox .openThumbBtn")).toHaveCount(0);
	});

	test("download thumbnail matches the media type for missing and broken artwork", async () => {
		await page.route("https://thumbnail.example.test/**", route => route.abort());
		await page.evaluate(() => {
			window.app._createDownloadUI("audioRow", {
				title: "Audio", type: "audio", thumbnail: "https://thumbnail.example.test/broken.png",
			}, true);
			window.app._createDownloadUI("subtitlesRow", { title: "Captions", type: "subtitles" }, true);
		});
		for (const type of ["audio", "subtitles"]) {
			const row = page.locator(`#${type}Row`);
			const thumbnail = row.locator(".itemIconBox.loaded .itemIcon");
			await expect(thumbnail).toHaveAttribute("src", "../assets/images/download-placeholder.svg#" + type);
			await expect(thumbnail).toHaveJSProperty("naturalWidth", 156);
			await expect(row.locator(".openThumbBtn")).toHaveCount(0);
		}
	});

	test("audio download produces correct yt-dlp command", async () => {
		const testUrl = "https://www.youtube.com/watch?v=dQw4w9WgXcQ";

		await page.evaluate((url) => {
			window.electronAPI.clipboard.writeText(url);
		}, testUrl);

		// Fetch info
		await page.click("#pasteUrl");
		await waitForInfoPanel(page);

		// Switch to Audio tab
		await page.evaluate(() => document.getElementById("audioToggle").click());

		// Ensure audio format select has a valid option value selected
		await page.evaluate(() => {
			const sel = document.getElementById("audioFormatSelect");
			if (!sel.value && sel.options.length > 0) {
				sel.value = sel.options[0].value;
			}
		});

		await clearExecutedCommands(page);

		// Trigger "Download Audio"
		await triggerClick(page, "audioDownload");

		await page.waitForFunction(() => {
			const cmds = window.__executedCommands || [];
			return cmds.some((cmd) => cmd.includes("-f"));
		});

		const commands = await getExecutedCommands(page);
		expect(commands.length).toBeGreaterThan(0);

		const downloadCmd = commands.find((cmd) => cmd.includes("-f"));
		expect(downloadCmd).toBeDefined();

		// Verify audio download args
		expect(downloadCmd).toContain("-f");
		expect(downloadCmd).toContain("-P");
		expect(downloadCmd).toContain("-o");
		expect(downloadCmd.join(" ")).toContain("dQw4w9WgXcQ");
	});

	test("audio extract produces correct yt-dlp command", async () => {
		const testUrl = "https://www.youtube.com/watch?v=dQw4w9WgXcQ";

		await page.evaluate((url) => {
			window.electronAPI.clipboard.writeText(url);
		}, testUrl);

		// Fetch info
		await page.click("#pasteUrl");
		await waitForInfoPanel(page);

		// Switch to Audio tab
		await page.evaluate(() => document.getElementById("audioToggle").click());

		await expect(page.getByRole("region", {name: "Extract Audio from Video"})).toBeVisible();
		await expect(page.locator("#extractQualitySelect")).toHaveAccessibleName("Quality");

		// Select extract format mp3
		await page.evaluate(() => {
			const sel = document.getElementById("extractSelection");
			if (sel) {
				sel.value = "mp3";
				sel.dispatchEvent(new Event("change", { bubbles: true }));
			}
		});

		await clearExecutedCommands(page);

		// Trigger Extract
		await page.getByRole("button", {name: "Extract", exact: true}).click();

		await page.waitForFunction(() => {
			const cmds = window.__executedCommands || [];
			return cmds.some((cmd) => cmd.includes("-x"));
		});

		const commands = await getExecutedCommands(page);
		expect(commands.length).toBeGreaterThan(0);

		const extractCmd = commands.find((cmd) => cmd.includes("-x"));
		expect(extractCmd).toBeDefined();

		// Verify extract args
		expect(extractCmd).toContain("-x");
		expect(extractCmd).toContain("--audio-format");
		expect(extractCmd).toContain("mp3");
		expect(extractCmd).toContain("--audio-quality");
		expect(extractCmd).toContain("--embed-thumbnail");
		expect(extractCmd).toContain("-P");
		expect(extractCmd).toContain("-o");
		expect(extractCmd.some((arg) => arg.includes("dQw4w9WgXcQ"))).toBe(true);
	});

	test("info panel hides immediately when download starts", async () => {
		const testUrl = "https://www.youtube.com/watch?v=dQw4w9WgXcQ";

		await page.evaluate((url) => {
			window.electronAPI.clipboard.writeText(url);
		}, testUrl);

		await page.click("#pasteUrl");
		await waitForInfoPanel(page);

		await triggerClick(page, "videoDownload");

		const isHiddenImmediately = await page.evaluate(() => {
			const el = document.getElementById("hidden");
			return el && el.style.display === "none";
		});

		expect(isHiddenImmediately).toBe(true);
	});

	test("video download with output format selected remuxes into chosen container", async () => {
		const testUrl = "https://www.youtube.com/watch?v=dQw4w9WgXcQ";

		await page.evaluate((url) => {
			window.electronAPI.clipboard.writeText(url);
		}, testUrl);

		await page.click("#pasteUrl");
		await waitForInfoPanel(page);

		// Open "More options"
		await triggerClick(page, "advancedVideoToggle");

		// Select mp4 output format
		await page.selectOption("#homeOutputFormatSelect", "mp4");

		await clearExecutedCommands(page);

		await triggerClick(page, "videoDownload");

		await page.waitForFunction(() => {
			const cmds = window.__executedCommands || [];
			return cmds.some((cmd) => cmd.includes("-f"));
		});

		const commands = await getExecutedCommands(page);
		const downloadCmd = commands.find((cmd) => cmd.includes("-f"));
		expect(downloadCmd).toBeDefined();
		expect(downloadCmd).toContain("--recode-video");
		expect(downloadCmd).toContain("mp4");
		expect(downloadCmd).toContain("--merge-output-format");
	});

	test("video download with mkv output format passes mkv container args", async () => {
		const testUrl = "https://www.youtube.com/watch?v=dQw4w9WgXcQ";

		await page.evaluate((url) => {
			window.electronAPI.clipboard.writeText(url);
		}, testUrl);

		await page.click("#pasteUrl");
		await waitForInfoPanel(page);

		// Open "More options"
		await triggerClick(page, "advancedVideoToggle");

		// Select mkv output format
		await page.selectOption("#homeOutputFormatSelect", "mkv");

		await clearExecutedCommands(page);

		await triggerClick(page, "videoDownload");

		await page.waitForFunction(() => {
			const cmds = window.__executedCommands || [];
			return cmds.some((cmd) => cmd.includes("-f"));
		});

		const commands = await getExecutedCommands(page);
		const downloadCmd = commands.find((cmd) => cmd.includes("-f"));
		expect(downloadCmd).toBeDefined();
		expect(downloadCmd).toContain("--recode-video");
		expect(downloadCmd).toContain("mkv");
		expect(downloadCmd).toContain("--merge-output-format");
	});

	test("video download with gif output format recodes without a merge container", async () => {
		const testUrl = "https://www.youtube.com/watch?v=dQw4w9WgXcQ";

		await page.evaluate((url) => {
			window.electronAPI.clipboard.writeText(url);
		}, testUrl);

		await page.click("#pasteUrl");
		await waitForInfoPanel(page);

		await triggerClick(page, "advancedVideoToggle");
		await page.selectOption("#homeOutputFormatSelect", "gif");
		await clearExecutedCommands(page);
		await triggerClick(page, "videoDownload");

		await page.waitForFunction(() => {
			const cmds = window.__executedCommands || [];
			return cmds.some((cmd) => cmd.includes("-f"));
		});

		const commands = await getExecutedCommands(page);
		const downloadCmd = commands.find((cmd) => cmd.includes("-f"));
		expect(downloadCmd).toBeDefined();
		expect(downloadCmd[downloadCmd.indexOf("--recode-video") + 1]).toBe("gif");
		// yt-dlp rejects gif as a merge container, and GIF has no audio track.
		expect(downloadCmd).not.toContain("--merge-output-format");
		expect(downloadCmd).toContain("VideoConvertor:-an");
	});

	for (const event of ["close", "error"]) {
		test(`artwork recovery still falls back to the live URL on info JSON ${event}`, async () => {
			const url = "https://www.youtube.com/watch?v=dQw4w9WgXcQ";
			await page.evaluate(url => window.electronAPI.clipboard.writeText(url), url);
			await page.click("#pasteUrl");
			await waitForInfoPanel(page);
			await clearExecutedCommands(page);
			const file = test.info().outputPath("video.mkv");
			await writeFile(file, "media");
			await page.evaluate(({ file, event }) => {
				localStorage.setItem("customYtDlpArgs", "--embed-thumbnail --write-thumbnail --yes-overwrites");
				window.__mockDownloadStderr = "YT_ART EmbedThumbnail started NA " +
					JSON.stringify([file, "vid", "Youtube"]) + "\nERROR: Postprocessing: Conversion failed!\n";
				window.__mockExitCode = args => {
					if (args.includes("--no-embed-thumbnail")) return 0;
					window.__mockFailOnLoadInfoJson = event;
					window.__mockDownloadStderr = "YT_ART MoveFiles finished NA " + JSON.stringify([file, "vid", "Youtube"]) + "\n";
					return 1;
				};
			}, { file, event });
			await triggerClick(page, "videoDownload");
			await expect.poll(async () => (await getExecutedCommands(page)).length).toBe(3);
			await expect(page.locator("#list .item .itemActions").first()).toBeVisible();
			const [first, retry, live] = await getExecutedCommands(page);
			expect(first).toContain("--embed-thumbnail");
			expect(retry).toEqual(expect.arrayContaining(["--load-info-json", "--no-embed-thumbnail", "--no-overwrites"]));
			expect(live).toEqual(expect.arrayContaining([url, "--no-embed-thumbnail"]));
			for (const command of [retry, live]) {
				expect(command[command.indexOf("--break-match-filters") + 1]).toBe("id=vid & extractor_key=Youtube");
				expect(command[command.indexOf("--merge-output-format") + 1]).toBe("mkv");
				expect(command).toContain("--write-thumbnail");
				expect(command).toContain("--no-overwrites");
				expect(command.indexOf("--no-overwrites")).toBeGreaterThan(command.lastIndexOf("--yes-overwrites"));
			}
			expect(live).not.toContain("--load-info-json");
			expect(live.indexOf("--no-embed-thumbnail")).toBeGreaterThan(live.lastIndexOf("--embed-thumbnail"));
		});
	}

	test("download automatically retries with live URL if --load-info-json fails", async () => {
		const testUrl = "https://www.youtube.com/watch?v=dQw4w9WgXcQ";

		await page.evaluate((url) => {
			window.electronAPI.clipboard.writeText(url);
		}, testUrl);

		await page.click("#pasteUrl");
		await waitForInfoPanel(page);

		// Arm mock to fail on the first --load-info-json execution
		await page.evaluate(() => {
			window.__mockFailOnLoadInfoJson = true;
		});

		await clearExecutedCommands(page);

		// Trigger download
		await triggerClick(page, "videoDownload");

		// Wait until second command (fallback with direct URL) is executed
		await page.waitForFunction(() => {
			const cmds = window.__executedCommands || [];
			return (
				cmds.length >= 2 &&
				cmds.some(
					(cmd) =>
						cmd.includes("-f") &&
						cmd.includes("https://www.youtube.com/watch?v=dQw4w9WgXcQ"),
				)
			);
		});

		const commands = await getExecutedCommands(page);
		expect(commands.length).toBeGreaterThanOrEqual(2);

		const firstCmd = commands[0];
		const retryCmd = commands[commands.length - 1];

		// First command should have used --load-info-json
		expect(firstCmd).toContain("--load-info-json");

		// Retry command should have fallen back to URL without --load-info-json
		expect(retryCmd).not.toContain("--load-info-json");
		expect(retryCmd).toContain(testUrl);
	});

	test("clicking video title in download item opens video URL in default browser", async () => {
		const testUrl = "https://www.youtube.com/watch?v=dQw4w9WgXcQ";

		await page.evaluate((url) => {
			window.electronAPI.clipboard.writeText(url);
		}, testUrl);

		await page.click("#pasteUrl");
		await waitForInfoPanel(page);

		await triggerClick(page, "videoDownload");

		// Wait for download item to appear in download list
		await page.waitForSelector("#list .item");

		// Verify title element exists and has proper title attribute
		const titleEl = await page.$("#list .item .itemTitle");
		expect(titleEl).not.toBeNull();
		const titleText = await titleEl.innerText();
		expect(titleText).toContain("Test YouTube Video Title");

		// Verify role and tabindex
		const role = await titleEl.getAttribute("role");
		const tabindex = await titleEl.getAttribute("tabindex");
		expect(role).toBe("link");
		expect(tabindex).toBe("0");

		// Click the title
		await titleEl.click();

		// Verify shell.openExternal was called with testUrl
		await page.waitForFunction(() => (window.electronAPI.shell.getOpenedExternalUrls() || []).length > 0);
		const openedUrls = await page.evaluate(() => window.electronAPI.shell.getOpenedExternalUrls() || []);
		expect(openedUrls).toContain(testUrl);
	});

	test("clicking Command button opens modal showing yt-dlp command with copy button", async () => {
		const testUrl = "https://www.youtube.com/watch?v=dQw4w9WgXcQ";

		await page.evaluate((url) => {
			window.electronAPI.clipboard.writeText(url);
		}, testUrl);

		await page.click("#pasteUrl");
		await waitForInfoPanel(page);

		await triggerClick(page, "videoDownload");

		// Wait for download item to appear
		await page.waitForSelector("#list .item");

		// Find visible command button (either action button or meta button)
		const cmdBtn = page.locator("#list .item .cmdActionBtn:visible, #list .item .cmdMetaBtn:visible").first();
		await cmdBtn.waitFor({ state: "visible" });

		// Click command button
		await cmdBtn.click();

		// Modal should appear
		await page.waitForSelector("#cmdModalBackdrop");
		const codeTextEl = await page.$("#cmdCodeText");
		expect(codeTextEl).not.toBeNull();
		const codeText = await codeTextEl.innerText();
		expect(codeText).toMatch(/yt-dlp|mock-ytdlp/);
		expect(codeText).toContain("-f");
		expect(codeText).toContain("dQw4w9WgXcQ");

		// Click copy command button
		await page.click("#cmdModalCopyBtn");

		// Clipboard should contain the command
		const copiedClipboardText = await page.evaluate(() => window.electronAPI.clipboard.readText());
		expect(copiedClipboardText).toMatch(/yt-dlp|mock-ytdlp/);
		expect(copiedClipboardText).toContain("--ignore-config");
		expect(copiedClipboardText).toContain("-f");
		expect(copiedClipboardText).toContain("dQw4w9WgXcQ");

		// Close modal
		await page.click("#cmdModalCloseBtn");
		await page.waitForSelector("#cmdModalBackdrop", { state: "detached" });
	});

	test("download item has pause/resume button which pauses and resumes download", async () => {
		const testUrl = "https://www.youtube.com/watch?v=dQw4w9WgXcQ";

		// Instruct mock to stay in progress so download doesn't immediately close
		await page.evaluate(() => {
			window.__mockStayInProgress = true;
		});

		await page.evaluate((url) => {
			window.electronAPI.clipboard.writeText(url);
		}, testUrl);

		await page.click("#pasteUrl");
		await waitForInfoPanel(page);

		await triggerClick(page, "videoDownload");

		// Wait for download item and pause button to appear
		const pauseBtn = await page.waitForSelector("#list .item .itemPause");
		expect(pauseBtn).not.toBeNull();

		// Initially, title should be "Pause"
		const initialTitle = await pauseBtn.getAttribute("title");
		expect(initialTitle).toMatch(/Pause/i);

		// Click pause
		await pauseBtn.click();

		// Status should update to "Paused"
		await page.waitForFunction(() => {
			const statusEl = document.querySelector("#list .item .itemProgStatus");
			return statusEl && statusEl.textContent.includes("Paused");
		});

		// Pause button title should now be "Resume"
		const pausedTitle = await pauseBtn.getAttribute("title");
		expect(pausedTitle).toMatch(/Resume/i);

		// Clear mock stay in progress flag so resuming can complete
		await page.evaluate(() => {
			window.__mockStayInProgress = false;
		});

		// Click resume
		await pauseBtn.click();

		// Download should resume and complete
		await page.waitForSelector("#list .item .itemActions", {
			state: "visible",
			timeout: 5000,
		});
	});

	test("clear downloads button appears on download completion and removes completed downloads", async () => {
		const testUrl = "https://www.youtube.com/watch?v=dQw4w9WgXcQ";

		await page.evaluate((url) => {
			window.electronAPI.clipboard.writeText(url);
		}, testUrl);

		await page.click("#pasteUrl");
		await waitForInfoPanel(page);

		await triggerClick(page, "videoDownload");

		// Wait for download item to complete
		await page.waitForSelector("#list .item .itemActions", {
			state: "visible",
			timeout: 5000,
		});

		// Verify clear button becomes visible
		const clearBtn = await page.waitForSelector("#clearBtn", {
			state: "visible",
			timeout: 5000,
		});
		expect(clearBtn).not.toBeNull();

		// Click Clear Downloads
		await page.click("#clearBtn");

		// Verify download items are removed from list
		await page.waitForFunction(() => {
			const list = document.getElementById("list");
			return list && list.children.length === 0;
		});

		// Verify clear button hides after clearing
		await page.waitForFunction(() => {
			const btn = document.getElementById("clearBtn");
			return btn && btn.style.display === "none";
		});
	});

	test("trimmed video download includes --force-keyframes-at-cuts", async () => {
		const testUrl = "https://www.youtube.com/watch?v=dQw4w9WgXcQ";

		await page.evaluate((url) => {
			window.electronAPI.clipboard.writeText(url);
		}, testUrl);

		await page.click("#pasteUrl");
		await waitForInfoPanel(page);

		await page.evaluate(() => {
			const minSlider = document.getElementById("min-slider");
			const maxSlider = document.getElementById("max-slider");
			if (minSlider) {
				minSlider.value = "10";
				minSlider.dispatchEvent(new Event("input", { bubbles: true }));
			}
			if (maxSlider) {
				maxSlider.value = "20";
				maxSlider.dispatchEvent(new Event("input", { bubbles: true }));
			}
		});

		await clearExecutedCommands(page);
		await triggerClick(page, "videoDownload");

		await page.waitForFunction(() => {
			const cmds = window.__executedCommands || [];
			return cmds.some((cmd) => cmd.includes("--download-sections"));
		});

		const commands = await getExecutedCommands(page);
		const downloadCmd = commands.find((cmd) => cmd.includes("--download-sections"));
		expect(downloadCmd).toBeDefined();
		expect(downloadCmd).toContain("--download-sections");
		expect(downloadCmd).toContain("*00:10-00:20");
		expect(downloadCmd).toContain("--force-keyframes-at-cuts");
	});

	test("displays available chapters and downloads selected chapter with --download-sections", async () => {
		const testUrl = "https://www.youtube.com/watch?v=dQw4w9WgXcQ";

		await page.evaluate(() => {
			window.__mockMetadata = {
				...window.__mockMetadata,
				chapters: [
					{ start_time: 0, end_time: 30, title: "Intro Chapter" },
					{ start_time: 30, end_time: 90, title: "Main Chapter" },
				],
			};
		});

		await page.evaluate((url) => {
			window.electronAPI.clipboard.writeText(url);
		}, testUrl);

		await page.click("#pasteUrl");
		await waitForInfoPanel(page);

		// Open "More options" to view chapters menu
		await triggerClick(page, "advancedVideoToggle");

		const chaptersVisible = await page.isVisible("#chaptersSection");
		expect(chaptersVisible).toBe(true);

		const chapterCount = await page.locator("#chaptersList .chapter-row").count();
		expect(chapterCount).toBe(2);

		await page.check("#chapter_cb_1");

		const downloadBtnText = await page.textContent("#downloadChaptersBtn");
		expect(downloadBtnText).toContain("(1)");

		await clearExecutedCommands(page);
		await page.click("#downloadChaptersBtn");

		await page.waitForFunction(() => {
			const cmds = window.__executedCommands || [];
			return cmds.some((cmd) => cmd.includes("--download-sections"));
		});

		const commands = await getExecutedCommands(page);
		const downloadCmd = commands.find((cmd) => cmd.includes("--download-sections"));
		expect(downloadCmd).toBeDefined();
		expect(downloadCmd).toContain("--download-sections");
		expect(downloadCmd).toContain("*00:30-01:30");
		expect(downloadCmd).toContain("--force-keyframes-at-cuts");
		expect(downloadCmd).toContain("%(title)s - 2. Main Chapter.%(ext)s");
	});

	test("chapters with identical titles receive distinct filenames", async () => {
		const testUrl = "https://www.youtube.com/watch?v=dQw4w9WgXcQ";

		await page.evaluate(() => {
			window.__mockMetadata = {
				...window.__mockMetadata,
				chapters: [
					{ start_time: 10, end_time: 40, title: "Chorus" },
					{ start_time: 40, end_time: 70, title: "Verse" },
					{ start_time: 70, end_time: 100, title: "Chorus" },
				],
			};
		});

		await page.evaluate((url) => {
			window.electronAPI.clipboard.writeText(url);
		}, testUrl);

		await page.click("#pasteUrl");
		await waitForInfoPanel(page);

		await triggerClick(page, "advancedVideoToggle");

		// Select both "Chorus" chapters (index 0 and index 2)
		await page.check("#chapter_cb_0");
		await page.check("#chapter_cb_2");

		await clearExecutedCommands(page);
		await page.click("#downloadChaptersBtn");

		await page.waitForFunction(() => {
			const cmds = window.__executedCommands || [];
			return cmds.filter((cmd) => cmd.includes("--download-sections")).length >= 2;
		});

		const commands = await getExecutedCommands(page);
		const downloadCmds = commands.filter((cmd) => cmd.includes("--download-sections"));
		expect(downloadCmds.length).toBe(2);

		const filenames = downloadCmds.map((cmd) => {
			const oIdx = cmd.indexOf("-o");
			return oIdx !== -1 ? cmd[oIdx + 1] : "";
		});

		expect(filenames).toContain("%(title)s - 1. Chorus.%(ext)s");
		expect(filenames).toContain("%(title)s - 3. Chorus.%(ext)s");
	});

	test("chapters titled only by index are not double-numbered", async () => {
		const testUrl = "https://www.youtube.com/watch?v=dQw4w9WgXcQ";

		await page.evaluate(() => {
			window.__mockMetadata = {
				...window.__mockMetadata,
				chapters: [
					{ start_time: 0, end_time: 30, title: "1" },
					{ start_time: 30, end_time: 60, title: "2" },
				],
			};
		});

		await page.evaluate((url) => {
			window.electronAPI.clipboard.writeText(url);
		}, testUrl);

		await page.click("#pasteUrl");
		await waitForInfoPanel(page);

		await triggerClick(page, "advancedVideoToggle");

		await page.check("#chapter_cb_1");

		await clearExecutedCommands(page);
		await page.click("#downloadChaptersBtn");

		await page.waitForFunction(() => {
			const cmds = window.__executedCommands || [];
			return cmds.some((cmd) => cmd.includes("--download-sections"));
		});

		const commands = await getExecutedCommands(page);
		const downloadCmd = commands.find((cmd) => cmd.includes("--download-sections"));
		expect(downloadCmd).toBeDefined();
		expect(downloadCmd).toContain("%(title)s - 2.%(ext)s");
		expect(downloadCmd).not.toContain("%(title)s - 2. 2.%(ext)s");
	});

	test("chapter downloads execute sequentially one at a time", async () => {
		const testUrl = "https://www.youtube.com/watch?v=dQw4w9WgXcQ";

		await page.evaluate(() => {
			window.__mockStayInProgress = true;
			window.__mockMetadata = {
				id: "dQw4w9WgXcQ",
				title: "Sequential Chapters",
				duration: 300,
				chapters: [
					{ start_time: 0, end_time: 30, title: "Chapter 1" },
					{ start_time: 30, end_time: 60, title: "Chapter 2" },
				],
			};
		});

		await page.evaluate((url) => {
			window.electronAPI.clipboard.writeText(url);
		}, testUrl);

		await page.click("#pasteUrl");
		await waitForInfoPanel(page);

		await triggerClick(page, "advancedVideoToggle");

		await page.check("#chapter_cb_0");
		await page.check("#chapter_cb_1");

		await clearExecutedCommands(page);
		await page.click("#downloadChaptersBtn");

		await page.waitForSelector("#list .item");

		const statuses = await page.$$eval("#list .item .itemProgStatus", (els) =>
			els.map((el) => el.textContent.trim()),
		);
		expect(statuses).toContain("Queued");

		const commands = await getExecutedCommands(page);
		const downloadCmds = commands.filter((cmd) => cmd.includes("--download-sections"));
		expect(downloadCmds.length).toBe(1);

		await page.evaluate(() => {
			window.__mockStayInProgress = false;
		});
	});

	test("failed chapter download drains queue and starts remaining chapters", async () => {
		const testUrl = "https://www.youtube.com/watch?v=dQw4w9WgXcQ";

		await page.evaluate(() => {
			// Failing chapter exits with non-zero code 1 on both initial try and live retry
			window.__mockExitCode = (args) =>
				args.some((a) => typeof a === "string" && a.includes("Failing Chapter"))
					? 1
					: 0;
			window.__mockMetadata = {
				id: "dQw4w9WgXcQ",
				title: "Failing Chapter Queue",
				duration: 300,
				chapters: [
					{ start_time: 0, end_time: 30, title: "Failing Chapter" },
					{ start_time: 30, end_time: 60, title: "Succeeding Chapter" },
				],
			};
		});

		await page.evaluate((url) => {
			window.electronAPI.clipboard.writeText(url);
		}, testUrl);

		await page.click("#pasteUrl");
		await waitForInfoPanel(page);

		await triggerClick(page, "advancedVideoToggle");

		await page.check("#chapter_cb_0");
		await page.check("#chapter_cb_1");

		await clearExecutedCommands(page);
		await page.click("#downloadChaptersBtn");

		// Wait until succeeding chapter command executes (triggered from queue after chapter 1 fails)
		await page.waitForFunction(() => {
			const cmds = window.__executedCommands || [];
			return cmds.some((cmd) => cmd.includes("%(title)s - 2. Succeeding Chapter.%(ext)s"));
		});

		const commands = await getExecutedCommands(page);
		const succeedingCmd = commands.find((cmd) =>
			cmd.includes("%(title)s - 2. Succeeding Chapter.%(ext)s"),
		);
		expect(succeedingCmd).toBeDefined();

		// Failing chapter should show error status in UI
		await page.waitForSelector("#list .item .itemProgStatus.status-error");
		const errorStatus = await page.$eval(
			"#list .item .itemProgStatus.status-error",
			(el) => el.textContent.trim(),
		);
		expect(errorStatus).toBeTruthy();

		await page.evaluate(() => {
			delete window.__mockExitCode;
		});
	});

	test("chapter download killed by signal (exit code null) drains queue and cleans activeJobs", async () => {
		const testUrl = "https://www.youtube.com/watch?v=dQw4w9WgXcQ";

		await page.evaluate(() => {
			// First chapter exits with null code (simulating killed by signal); second succeeds
			window.__mockExitCode = (args) =>
				args.some((a) => typeof a === "string" && a.includes("Killed Chapter"))
					? null
					: 0;
			window.__mockMetadata = {
				id: "dQw4w9WgXcQ",
				title: "Killed Chapter Queue",
				duration: 300,
				chapters: [
					{ start_time: 0, end_time: 30, title: "Killed Chapter" },
					{ start_time: 30, end_time: 60, title: "Succeeding Chapter" },
				],
			};
		});

		await page.evaluate((url) => {
			window.electronAPI.clipboard.writeText(url);
		}, testUrl);

		await page.click("#pasteUrl");
		await waitForInfoPanel(page);

		await triggerClick(page, "advancedVideoToggle");

		await page.check("#chapter_cb_0");
		await page.check("#chapter_cb_1");

		await clearExecutedCommands(page);
		await page.click("#downloadChaptersBtn");

		// Second chapter must start despite first exiting with null code
		await page.waitForFunction(() => {
			const cmds = window.__executedCommands || [];
			return cmds.some((cmd) => cmd.includes("%(title)s - 2. Succeeding Chapter.%(ext)s"));
		});

		const commands = await getExecutedCommands(page);
		const succeedingCmd = commands.find((cmd) =>
			cmd.includes("%(title)s - 2. Succeeding Chapter.%(ext)s"),
		);
		expect(succeedingCmd).toBeDefined();

		await page.evaluate(() => {
			delete window.__mockExitCode;
		});
	});

	test("displays available subtitles, allows format selection, and downloads subtitles with download button", async () => {
		const testUrl = "https://www.youtube.com/watch?v=dQw4w9WgXcQ";

		await page.evaluate(() => {
			window.__mockMetadata = {
				...window.__mockMetadata,
				subtitles: {
					en: [{ ext: "vtt", name: "English" }],
					es: [{ ext: "vtt", name: "Spanish" }],
				},
				automatic_captions: {},
			};
		});

		await page.evaluate((url) => {
			window.electronAPI.clipboard.writeText(url);
		}, testUrl);

		await page.click("#pasteUrl");
		await waitForInfoPanel(page);

		await triggerClick(page, "advancedVideoToggle");

		const subSelect = page.locator("#subLanguageSelect");
		await expect(subSelect).toBeEnabled();

		const optionsCount = await page.locator("#subLanguageSelect option").count();
		expect(optionsCount).toBe(3); // All Subtitles (2), English, Spanish

		await page.selectOption("#subLanguageSelect", "es");
		await page.selectOption("#subFormatSelect", "vtt");

		const downloadBtn = page.locator("#downloadSubtitlesBtn");
		await expect(downloadBtn).toBeEnabled();

		await clearExecutedCommands(page);
		await page.click("#downloadSubtitlesBtn");

		await page.waitForFunction(() => {
			const cmds = window.__executedCommands || [];
			return cmds.some((cmd) => cmd.includes("--skip-download"));
		});

		const commands = await getExecutedCommands(page);
		const subCmd = commands.find((cmd) => cmd.includes("--skip-download"));
		expect(subCmd).toBeDefined();
		expect(subCmd).toContain("--skip-download");
		expect(subCmd).toContain("--write-subs");
		expect(subCmd).toContain("--write-auto-subs");
		expect(subCmd).toContain("--sub-format");
		expect(subCmd).toContain("vtt/best");
		expect(subCmd).toContain("--convert-subs");
		expect(subCmd).toContain("vtt");
		expect(subCmd).toContain("--sub-langs");
		expect(subCmd).toContain("es");
	});

	test("download subtitles alongside video uses selected subtitle language and format", async () => {
		const testUrl = "https://www.youtube.com/watch?v=dQw4w9WgXcQ";

		await page.evaluate(() => {
			window.__mockMetadata = {
				...window.__mockMetadata,
				subtitles: {
					en: [{ ext: "vtt", name: "English" }],
					fr: [{ ext: "vtt", name: "French" }],
				},
				automatic_captions: {},
			};
		});

		await page.evaluate((url) => {
			window.electronAPI.clipboard.writeText(url);
		}, testUrl);

		await page.click("#pasteUrl");
		await waitForInfoPanel(page);

		await triggerClick(page, "advancedVideoToggle");

		await page.check("#subChecked");
		await page.selectOption("#subLanguageSelect", "fr");
		await page.selectOption("#subFormatSelect", "ass");

		await clearExecutedCommands(page);
		await triggerClick(page, "videoDownload");

		await page.waitForFunction(() => {
			const cmds = window.__executedCommands || [];
			return cmds.length > 0;
		});

		const commands = await getExecutedCommands(page);
		const downloadCmd = commands[commands.length - 1];

		expect(downloadCmd).not.toContain("--skip-download");
		expect(downloadCmd).toContain("--write-subs");
		expect(downloadCmd).toContain("--write-auto-subs");
		expect(downloadCmd).toContain("--sub-format");
		expect(downloadCmd).toContain("ass/best");
		expect(downloadCmd).toContain("--convert-subs");
		expect(downloadCmd).toContain("ass");
		expect(downloadCmd).toContain("--sub-langs");
		expect(downloadCmd).toContain("fr");
	});

	test("downloading subtitles in .ass format resolves final file with .ass extension on completion", async () => {
		const testUrl = "https://www.youtube.com/watch?v=dQw4w9WgXcQ";

		await page.evaluate(() => {
			window.__mockMetadata = {
				...window.__mockMetadata,
				subtitles: {
					en: [{ ext: "vtt", name: "English" }],
				},
				automatic_captions: {},
			};
		});

		await page.evaluate((url) => {
			window.electronAPI.clipboard.writeText(url);
		}, testUrl);

		await page.click("#pasteUrl");
		await waitForInfoPanel(page);

		await triggerClick(page, "advancedVideoToggle");

		await page.selectOption("#subFormatSelect", "ass");

		await electronApp.evaluate(({ ipcMain }) => {
			global.__lastShowFile = null;
			ipcMain.prependListener("show-file", (_event, fullPath) => {
				global.__lastShowFile = fullPath;
			});
		});

		await clearExecutedCommands(page);
		await page.click("#downloadSubtitlesBtn");

		await page.waitForFunction(() => {
			const openBtn = document.querySelector(".openFileBtn");
			return openBtn && window.getComputedStyle(openBtn).display !== "none";
		});

		await page.locator(".openFileBtn").first().click();

		const shownPath = await electronApp.evaluate(() => global.__lastShowFile);
		expect(shownPath).toBeDefined();
		expect(shownPath).toMatch(/\.ass$/);
		expect(shownPath).not.toMatch(/\.vtt$/);
	});

	test("'All Subtitles' selection drops --write-auto-subs in command", async () => {
		const testUrl = "https://www.youtube.com/watch?v=dQw4w9WgXcQ";

		await page.evaluate(() => {
			window.__mockMetadata = {
				...window.__mockMetadata,
				subtitles: {
					en: [{ ext: "vtt", name: "English" }],
					es: [{ ext: "vtt", name: "Spanish" }],
				},
				automatic_captions: {
					fr: [{ ext: "vtt", name: "French" }],
				},
			};
		});

		await page.evaluate((url) => {
			window.electronAPI.clipboard.writeText(url);
		}, testUrl);

		await page.click("#pasteUrl");
		await waitForInfoPanel(page);

		await triggerClick(page, "advancedVideoToggle");

		await page.selectOption("#subLanguageSelect", "all");

		await clearExecutedCommands(page);
		await page.click("#downloadSubtitlesBtn");

		await page.waitForFunction(() => {
			const cmds = window.__executedCommands || [];
			return cmds.some((cmd) => cmd.includes("--skip-download"));
		});

		const commands = await getExecutedCommands(page);
		const subCmd = commands.find((cmd) => cmd.includes("--skip-download"));
		expect(subCmd).toBeDefined();
		expect(subCmd).toContain("--write-subs");
		expect(subCmd).not.toContain("--write-auto-subs");
		expect(subCmd).toContain("--sub-langs");
		expect(subCmd).toContain("all");
	});

	test("subtitles download ignores trim slider range in filename template", async () => {
		const testUrl = "https://www.youtube.com/watch?v=dQw4w9WgXcQ";

		await page.evaluate(() => {
			window.__mockMetadata = {
				...window.__mockMetadata,
				duration: 100,
				subtitles: {
					en: [{ ext: "vtt", name: "English" }],
				},
			};
		});

		await page.evaluate((url) => {
			window.electronAPI.clipboard.writeText(url);
		}, testUrl);

		await page.click("#pasteUrl");
		await waitForInfoPanel(page);

		await triggerClick(page, "advancedVideoToggle");

		// Set a trim range
		await page.fill("#min-time", "00:10");
		await page.fill("#max-time", "00:50");

		await clearExecutedCommands(page);
		await page.click("#downloadSubtitlesBtn");

		await page.waitForFunction(() => {
			const cmds = window.__executedCommands || [];
			return cmds.some((cmd) => cmd.includes("--skip-download"));
		});

		const commands = await getExecutedCommands(page);
		const subCmd = commands.find((cmd) => cmd.includes("--skip-download"));
		expect(subCmd).toBeDefined();
		expect(subCmd).not.toContain("--download-sections");
		const oIndex = subCmd.indexOf("-o");
		expect(oIndex).toBeGreaterThan(-1);
		const templateArg = subCmd[oIndex + 1];
		expect(templateArg).not.toContain("[00_10-00_50]");
		expect(templateArg).toBe("%(title)s.%(ext)s");
	});

	test("pasting a playlist URL on homepage automatically redirects to playlist downloader", async () => {
		const playlistUrl = "https://www.youtube.com/playlist?list=PL123456789";

		await page.evaluate((url) => {
			window.electronAPI.clipboard.writeText(url);
		}, playlistUrl);

		await page.click("#pasteUrl");

		// Should switch to view-playlist
		await page.waitForSelector("#view-playlist.active");
		const isHomeActive = await page.$eval("#view-home", (el) => el.classList.contains("active"));
		expect(isHomeActive).toBe(false);

		// Playlist options should be visible and contain the URL
		await page.waitForFunction(() => {
			const options = document.getElementById("options");
			return options && options.style.display === "block";
		});

		const displayedLink = await page.$eval("#link", (el) => el.textContent.trim());
		expect(displayedLink).toBe(playlistUrl);
	});

	test("pasting a URL where yt-dlp reports playlist error redirects to playlist downloader", async () => {
		const exoticUrl = "https://example.com/some/custom/path";

		await page.evaluate(() => {
			window.app._fetchVideoMetadata = async () => {
				throw new Error("ERROR: This URL is a playlist, but --no-playlist was specified.");
			};
		});

		await page.evaluate((url) => {
			window.electronAPI.clipboard.writeText(url);
		}, exoticUrl);

		await page.click("#pasteUrl");

		await page.waitForSelector("#view-playlist.active");
		const isHomeActive = await page.$eval("#view-home", (el) => el.classList.contains("active"));
		expect(isHomeActive).toBe(false);

		await page.waitForFunction(() => {
			const options = document.getElementById("options");
			return options && options.style.display === "block";
		});

		const displayedLink = await page.$eval("#link", (el) => el.textContent.trim());
		expect(displayedLink).toBe(exoticUrl);
	});

	test("pasting a youtu.be or shorts video link with list param stays on homepage", async () => {
		const videoWithListUrl = "https://youtu.be/dQw4w9WgXcQ?list=PL123456789";

		await page.evaluate((url) => {
			window.electronAPI.clipboard.writeText(url);
		}, videoWithListUrl);

		await page.click("#pasteUrl");

		// Should stay on view-home and show info panel
		await waitForInfoPanel(page);
		const isHomeActive = await page.$eval("#view-home", (el) => el.classList.contains("active"));
		expect(isHomeActive).toBe(true);

		const isPlaylistActive = await page.$eval("#view-playlist", (el) => el.classList.contains("active"));
		expect(isPlaylistActive).toBe(false);
	});

	test("compatible mode forces mp4 container and passes scoped postprocessor args", async () => {
		const testUrl = "https://www.youtube.com/watch?v=dQw4w9WgXcQ";

		await page.evaluate((url) => {
			window.electronAPI.clipboard.writeText(url);
		}, testUrl);

		await page.click("#pasteUrl");
		await waitForInfoPanel(page);

		// Open "More options"
		await triggerClick(page, "advancedVideoToggle");

		// Toggle compatible mode ON
		await page.check("#compatibleModeChecked");

		// Check that output format select is disabled and forced to mp4
		const isDisabled = await page.$eval("#homeOutputFormatSelect", (el) => el.disabled);
		const formatVal = await page.$eval("#homeOutputFormatSelect", (el) => el.value);
		expect(isDisabled).toBe(true);
		expect(formatVal).toBe("mp4");

		await clearExecutedCommands(page);
		await triggerClick(page, "videoDownload");

		await page.waitForFunction(() => {
			const cmds = window.__executedCommands || [];
			return cmds.some((cmd) => cmd.includes("-f"));
		});

		const commands = await getExecutedCommands(page);
		const downloadCmd = commands.find((cmd) => cmd.includes("-f"));
		expect(downloadCmd).toBeDefined();
		expect(downloadCmd).toContain("--merge-output-format");
		expect(downloadCmd).toContain("mp4");
		expect(downloadCmd).toContain("--recode-video");
		expect(downloadCmd).toContain("Metadata+ffmpeg_o:-c:v libx264 -preset fast -crf 23 -c:a aac -b:a 128k");
		expect(downloadCmd.join(" ")).not.toContain("ffmpeg:-c:v libx264");
	});

	async function startMockYtDlpUpdate(page, { executablePath, isManaged = true, brewPath } = {}) {
		return page.evaluate(({ executablePath, isManaged, brewPath }) => {
			const listeners = {};
			const stdoutCbs = [];
			let command;
			window.__mockUpdateController = {
				emitStdout: (text) => stdoutCbs.forEach((cb) => cb(text)),
				emitClose: (code) => (listeners["close"] || []).forEach((cb) => cb(code)),
			};
			window.__mockSpawn = (file, args) => {
				command = [file, ...args];
				const proc = {
					stdout: { on: (e, cb) => { if (e === "data") stdoutCbs.push(cb); } },
					stderr: { on: () => {} },
					on: (e, cb) => {
						listeners[e] = listeners[e] || [];
						listeners[e].push(cb);
						return proc;
					},
					once: (e, cb) => {
						listeners[e] = listeners[e] || [];
						listeners[e].push(cb);
						return proc;
					},
					kill: () => {},
				};
				return proc;
			};

			const managedPath = window.electronAPI.join(
				window.electronAPI.homedir(),
				".ytDownloader",
				window.electronAPI.platform() === "win32" ? "ytdlp.exe" : "ytdlp",
			);
			if (brewPath) window.app._findYtDlpBrew = () => brewPath;
			window.app._runBackgroundUpdate(executablePath || managedPath, isManaged);
			return command;
		}, { executablePath, isManaged, brewPath });
	}

	test("a missing custom yt-dlp opens recovery with the saved path and a file picker", async () => {
		await electronApp.evaluate(({ dialog }) => {
			dialog.showOpenDialog = async () => {
				globalThis.ytDlpRecoveryPickerOpened = true;
				return { canceled: true, filePaths: [] };
			};
		});

		const missingPath = await page.evaluate(() => {
			const path = window.electronAPI.join(window.electronAPI.tmpdir(), "missing-yt-dlp", crypto.randomUUID());
			localStorage.setItem("ytdlpSource", "custom");
			localStorage.setItem("ytdlpCustomPath", path);
			void window.app._findOrDownloadYtDlp();
			return path;
		});

		await expect(page.locator("#popupHint")).toHaveText(missingPath);
		await page.locator("#popupBrowseBtn").click();
		await expect.poll(() => electronApp.evaluate(() => globalThis.ytDlpRecoveryPickerOpened)).toBe(true);
		await expect(page.locator("#popupBox")).toBeVisible();
		expect(await page.evaluate(() => localStorage.getItem("ytdlpCustomPath"))).toBe(missingPath);
	});

	test("yt-dlp startup update uses the command for the resolved installation", async ({}, testInfo) => {
		await page.evaluate(() => localStorage.setItem("ytdlpChannel", "stable"));
		const updateArgs = await startMockYtDlpUpdate(page);
		expect(updateArgs.slice(1)).toEqual(["--ignore-config", "--update-to", "stable"]);
		await page.evaluate(() => window.__mockUpdateController.emitClose(0));

		const externalPath = testInfo.outputPath("custom tools", "yt-dlp");
		await mkdir(dirname(externalPath), { recursive: true });
		await writeFile(externalPath, "");
		expect(await startMockYtDlpUpdate(page, {
			executablePath: externalPath,
			isManaged: false,
		})).toEqual([externalPath, "--ignore-config", "--update"]);
		await page.evaluate(() => window.__mockUpdateController.emitClose(1));
		await expect(page.locator("#popupBox")).toBeHidden();

		const brewPath = "/opt/homebrew/bin/brew";
		expect(await startMockYtDlpUpdate(page, {
			executablePath: "/opt/homebrew/bin/yt-dlp",
			isManaged: false,
			brewPath,
		})).toEqual([brewPath, "upgrade", "yt-dlp"]);
	});

	test("read-only external yt-dlp skips the updater entirely", async ({}, testInfo) => {
		const executablePath = testInfo.outputPath("yt-dlp");
		await mkdir(dirname(executablePath), { recursive: true });
		await writeFile(executablePath, "");
		await chmod(executablePath, 0o444);
		try {
			const canWrite = await page.evaluate((path) => {
				try {
					window.electronAPI.accessSync(path, window.electronAPI.constants.W_OK);
					return true;
				} catch {
					return false;
				}
			}, executablePath);
			test.skip(canWrite, "The current user can write files marked read-only.");

			expect(await startMockYtDlpUpdate(page, { executablePath, isManaged: false }))
				.toBeUndefined();
			await expect(page.locator("#ytDlpUpdateNotice")).toBeHidden();
			expect(await page.evaluate(() => window.app.state.isUpdatingYtDlp)).toBe(false);
		} finally {
			await chmod(executablePath, 0o644);
		}
	});

	test("yt-dlp update shows bottom-left progress and resumes a pasted link", async () => {
		await page.evaluate(() => window.electronAPI.clipboard.writeText("https://www.youtube.com/watch?v=dQw4w9WgXcQ"));
		await startMockYtDlpUpdate(page);
		const notice = page.locator("#ytDlpUpdateNotice");
		await page.evaluate(() => window.__mockUpdateController.emitStdout("Current version: 2026.11.20\n"));
		await expect(notice).toBeHidden();

		await page.evaluate(() => window.__mockUpdateController.emitStdout("Updating to nightly@2026.11.25...\n"));
		await expect(notice).toBeVisible();
		await expect(page.locator("#popupBox")).toBeHidden();
		await expect(page.locator("#ytDlpUpdateProgress")).not.toHaveAttribute("value", /.*/);
		await page.evaluate(() => {
			window.__mockUpdateController.emitStdout("[download] 37.");
			window.__mockUpdateController.emitStdout("5% of 10MiB\r");
		});
		await expect(page.locator("#ytDlpUpdatePercent")).toHaveText("37.5%");
		await expect(page.locator("#ytDlpUpdateProgress")).toHaveJSProperty("value", 37.5);
		const position = await notice.evaluate((element) => {
			const rect = element.getBoundingClientRect();
			return { left: rect.left, bottom: window.innerHeight - rect.bottom };
		});
		expect(position.left).toBeLessThan(50);
		expect(position.bottom).toBeLessThan(60);

		await clearExecutedCommands(page);
		await page.click("#pasteUrl");
		await expect(page.locator("#processing")).toContainText("Waiting for yt-dlp");
		expect(await getExecutedCommands(page, 0)).toEqual([]);
		await page.evaluate(() => window.__mockUpdateController.emitClose(0));
		await expect(notice).toBeHidden();
		await waitForInfoPanel(page);
	});

	test("yt-dlp update failure releases queued downloads", async () => {
		await page.evaluate(() => window.app.getInfo("https://www.youtube.com/watch?v=dQw4w9WgXcQ"));
		await waitForInfoPanel(page);
		await clearExecutedCommands(page);
		await startMockYtDlpUpdate(page);
		await page.evaluate(() => window.__mockUpdateController.emitStdout("Updating to nightly@2026.11.25...\n"));
		await triggerClick(page, "videoDownload");
		await expect(page.locator("#list .item")).toContainText("Waiting for yt-dlp");
		expect(await getExecutedCommands(page, 0)).toEqual([]);
		await page.evaluate(() => window.__mockUpdateController.emitClose(1));
		await expect(page.locator("#ytDlpUpdateNotice")).toBeHidden();
		await expect.poll(async () => (await getExecutedCommands(page, 0)).length).toBe(1);
	});

	test("yt-dlp update waits for active downloads to finish", async () => {
		await page.evaluate(() => { window.app.state.currentDownloads = 1; });
		expect(await startMockYtDlpUpdate(page)).toBeUndefined();
		await page.evaluate(() => { window.app.state.currentDownloads = 0; });
		await page.waitForFunction(() => window.app.updateProcessPath);
		await page.evaluate(() => window.__mockUpdateController.emitClose(0));
	});

	test("a playlist cancelled during a yt-dlp update stays cancelled", async () => {
		await startMockYtDlpUpdate(page);
		await clearExecutedCommands(page);
		await page.evaluate(() => {
			window.__mockUpdateController.emitStdout("Updating to stable@2026.12.13...");
			document.getElementById("playlistWin").click();
			window.playlistDownloader.state.url = "https://www.youtube.com/playlist?list=PL123456789";
			window.pendingPlaylist = window.playlistDownloader.startDownload("video");
		});
		await expect(page.locator("#playlistName")).toContainText("Waiting for yt-dlp");
		await page.evaluate(async () => {
			window.playlistDownloader.stopDownload();
			window.__mockUpdateController.emitClose(0);
			await window.pendingPlaylist;
		});
		expect(await getExecutedCommands(page, 0)).toEqual([]);
	});
});
