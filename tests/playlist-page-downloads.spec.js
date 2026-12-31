const { writeFile } = require("node:fs/promises");
const { test, expect } = require("@playwright/test");
const {
	launchApp,
	getExecutedCommands,
	clearExecutedCommands,
} = require("./helpers/electronApp");

async function waitForPlaylistOptions(page) {
	await page.waitForFunction(() => {
		const options = document.getElementById("options");
		return options && options.style.display === "block";
	});
}

async function triggerClick(page, elementId) {
	await page.evaluate((id) => {
		const el = document.getElementById(id) || document.getElementById(id + "Playlist");
		if (el) el.click();
	}, elementId);
}

test.describe("Playlist Page Download Tests", () => {
	let electronApp;
	let page;

	test.beforeEach(async () => {
		const res = await launchApp();
		electronApp = res.app;
		page = res.page;
		await page.waitForFunction(() => typeof window.switchView === "function");
		await triggerClick(page, "playlistWin");
		await page.waitForSelector("#view-playlist.active");
	});

	test.afterEach(async () => {
		if (electronApp) {
			await electronApp.close();
		}
	});

	test("playlist highlights only the selected download type", async () => {
		await page.evaluate(() => {
			window.electronAPI.clipboard.writeText("https://www.youtube.com/playlist?list=PL123456789");
		});
		await triggerClick(page, "pasteLink");
		await waitForPlaylistOptions(page);

		const videoTab = page.locator("#videoTogglePlaylist");
		const audioTab = page.locator("#audioTogglePlaylist");
		const selectedColor = await videoTab.evaluate(tab => getComputedStyle(tab).backgroundColor);
		const unselectedColor = await audioTab.evaluate(tab => getComputedStyle(tab).backgroundColor);
		expect(selectedColor).not.toBe(unselectedColor);

		await audioTab.click();
		await expect(page.locator("#audioBox")).toBeVisible();
		await expect(page.locator("#videoBox")).toBeHidden();
		await expect(audioTab).toHaveCSS("background-color", selectedColor);
		await expect(videoTab).toHaveCSS("background-color", unselectedColor);

		await videoTab.click();
		await expect(page.locator("#videoBox")).toBeVisible();
		await expect(page.locator("#audioBox")).toBeHidden();
		await expect(videoTab).toHaveCSS("background-color", selectedColor);
		await expect(audioTab).toHaveCSS("background-color", unselectedColor);
	});

	test("playlist video download produces correct yt-dlp command", async () => {
		const playlistUrl = "https://www.youtube.com/playlist?list=PL123456789";

		await page.evaluate((url) => {
			window.electronAPI.clipboard.writeText(url);
		}, playlistUrl);

		await triggerClick(page, "pasteLink");
		await waitForPlaylistOptions(page);

		await page.selectOption("#select", "1080");
		await page.selectOption("#videoTypeSelect", "mp4");

		await page.evaluate(() => localStorage.setItem("customYtDlpArgs", "--no-embed-thumbnail"));
		await clearExecutedCommands(page);

		await triggerClick(page, "download");

		const commands = await getExecutedCommands(page);
		expect(commands.length).toBeGreaterThan(0);

		const downloadCmd = commands[commands.length - 1];
		expect(downloadCmd).toContain("--yes-playlist");
		expect(downloadCmd.indexOf("--no-embed-thumbnail")).toBeGreaterThan(downloadCmd.indexOf("--embed-thumbnail"));
		expect(downloadCmd).toContain("-f");
		expect(downloadCmd).toContain("-o");
		expect(downloadCmd).toContain("--ffmpeg-location");
		expect(downloadCmd.join(" ")).toContain("PL123456789");
	});

	for (const outcome of ["cancel", "early stop", "success", "reordered", "missing row", "filter conflict", "mixed containers"]) {
		test("batch artwork retry targets the original item on " + outcome, async () => {
			await page.evaluate(() => {
				window.electronAPI.clipboard.writeText("https://www.youtube.com/playlist?list=PL123456789");
			});
			await triggerClick(page, "pasteLink");
			await waitForPlaylistOptions(page);
			await page.selectOption("#videoTypeSelect", "auto");
			await clearExecutedCommands(page);
			const files = { 3: test.info().outputPath("three.mkv"), 7: test.info().outputPath("seven.mp4") };
			for (const file of Object.values(files)) await writeFile(file, "media");
			await page.evaluate(({ files, outcome }) => {
				const identity = index => JSON.stringify([files[index] || files[3], "vid" + index, "Youtube"]);
				if (outcome === "filter conflict") window.__mockYtDlp.canUseBreakMatchFilters = async () => false;
				window.__mockPlaylistIndices = args => {
					if (args.includes("--embed-thumbnail")) {
						const failed = outcome === "missing row" ? [3, 9] : outcome === "mixed containers" ? [3, 7] : [3];
						window.__mockDownloadStderr = failed.map(index => "YT_ART EmbedThumbnail started " +
							index + " " + identity(index) + "\nERROR: Postprocessing: Conversion failed!\n").join("");
						return [3, 7];
					}
					// yt-dlp returns zero even if a reordered item fails the match filter.
					if (outcome === "reordered") {
						window.__mockDownloadStderr = "";
						return [];
					}
					window.__mockStayInProgress = outcome === "cancel" || outcome === "early stop";
					if (window.__mockStayInProgress) {
						window.__mockDownloadStderr = "";
						return outcome === "early stop" ? [] : [3, 9];
					}
					const index = Number(args[args.indexOf("-I") + 1]);
					window.__mockDownloadStderr = "YT_ART MoveFiles finished " + index + " " + identity(index) + "\n";
					// An unknown retry index must leave the active row intact.
					return [index, 9];
				};
				window.__mockExitCode = args => args.includes("--embed-thumbnail") ? 1 : 0;
			}, { files, outcome });
			await triggerClick(page, "download");
			if (outcome === "missing row" || outcome === "filter conflict") {
				await page.waitForFunction(() => !window.playlistDownloader.state.isDownloading);
				expect(await getExecutedCommands(page)).toHaveLength(1);
				await expect(page.locator("#bar1")).not.toHaveClass(/completed/);
				await expect(page.locator("#playlistError")).toBeVisible();
				return;
			}
			const mixed = outcome === "mixed containers";
			await expect.poll(async () => (await getExecutedCommands(page)).length).toBe(mixed ? 3 : 2);
			const [, retry, second] = await getExecutedCommands(page);
			expect(retry[retry.indexOf("--merge-output-format") + 1]).toBe("mkv");
			if (mixed) {
				expect(second[second.indexOf("-I") + 1]).toBe("7");
				expect(second[second.indexOf("--merge-output-format") + 1]).toBe("mp4");
				expect(second).toContain("playlist_index=7 & id=vid7 & extractor_key=Youtube");
			}
			expect(retry).toContain("--no-embed-thumbnail");
			expect(retry[retry.indexOf("-I") + 1]).toBe("3");
			expect(retry[retry.indexOf("--break-match-filters") + 1]).toBe("playlist_index=3 & id=vid3 & extractor_key=Youtube");
			await expect(page.locator(".playlist-item-card")).toHaveCount(2);

			if (outcome === "cancel" || outcome === "early stop") {
				await expect(page.locator("#bar1")).toHaveAttribute("style", /width: 50%/);
				await expect(page.locator("#bar1")).not.toHaveClass(/completed/);
				const counts = await page.evaluate(() => {
					const { state } = window.playlistDownloader;
					window.playlistDownloader.stopDownload();
					return [state.currentLocalCount, state.originalCount, state.totalPlaylistCount];
				});
				expect(counts).toEqual([1, 2, 10]);
				await expect(page.locator("#bar1")).toHaveClass(/cancelled/);
				await expect(page.locator("#bar2")).not.toHaveClass(/cancelled/);
				return;
			}

			await page.waitForFunction(() => !window.playlistDownloader.state.isDownloading);
			const completed = await page.evaluate(() => window.playlistDownloader.state.completedPlaylistCount);
			if (outcome === "success" || mixed) {
				if (mixed) await expect(page.locator("#bar2")).toHaveClass(/completed/);
				await expect(page.locator("#bar1")).toHaveClass(/completed/);
				expect(completed).toBe(2);
			} else {
				await expect(page.locator("#bar1")).not.toHaveClass(/completed/);
				expect(completed).toBeLessThan(2);
			}
		});
	}

	for (const [exitCode, confirmed] of [[0, 1], [1, 1], [0, 2], [1, 2], ["cancel", 1], ["between items", 1]]) {
		test(`batch recovery credits ${confirmed} confirmed rows on exit ${exitCode}`, async () => {
			await page.evaluate(() => window.electronAPI.clipboard.writeText("https://www.youtube.com/playlist?list=PL123456789"));
			await triggerClick(page, "pasteLink");
			await waitForPlaylistOptions(page);
			await clearExecutedCommands(page);
			await page.evaluate(({ file, exitCode, confirmed }) => {
				const identity = i => JSON.stringify([file, "vid" + i, "Youtube"]);
				window.__mockPlaylistIndices = args => {
					const first = args.includes("--embed-thumbnail");
					window.__mockStayInProgress = !first && typeof exitCode === "string";
					window.__mockExitCode = first ? 1 : exitCode;
					window.__mockDownloadStderr = first
						? [3, 7].map(i => "YT_ART EmbedThumbnail started " + i + " " + identity(i) +
							"\nERROR: Postprocessing: Conversion failed!\n").join("")
						: [3, 7].slice(0, confirmed).map(i => "YT_ART MoveFiles finished " + i + " " + identity(i) + "\n").join("");
					return !first && exitCode === "between items" ? [3] : [3, 7];
				};
			}, { file: __filename, exitCode, confirmed });
			await triggerClick(page, "download");
			if (typeof exitCode === "string") {
				await page.waitForFunction(() => window.__mockStayInProgress);
				await page.evaluate(() => window.playlistDownloader.stopDownload());
				await expect(page.locator("#bar2")).toHaveClass(/cancelled/);
				await expect(page.locator("#bar1")).not.toHaveClass(/cancelled/);
				await expect(page.locator("#p2")).toHaveText(await page.evaluate(() => window.i18n.__("cancel")));
			} else if (exitCode || confirmed < 2) {
				await expect(page.locator("#playlistError")).toBeVisible();
			} else {
				await page.waitForFunction(() => !window.playlistDownloader.state.isDownloading);
				await expect(page.locator("#playlistError")).toBeHidden();
			}
			const [, retry] = await getExecutedCommands(page);
			expect(retry[retry.indexOf("-I") + 1]).toBe("3,7");
			await expect(page.locator("#bar1")).toHaveClass(/completed/);
			if (confirmed === 2) await expect(page.locator("#bar2")).toHaveClass(/completed/);
			else await expect(page.locator("#bar2")).not.toHaveClass(/completed/);
			expect(await page.evaluate(() => window.playlistDownloader.state.completedPlaylistCount)).toBe(confirmed);
		});
	}

	for (const failure of ["start", "exit", "verification", "cancel", "probe"]) {
		test("mixed playlist retry handles first group " + failure, async () => {
			await page.evaluate(() => window.electronAPI.clipboard.writeText("https://www.youtube.com/playlist?list=PL123456789"));
			await triggerClick(page, "pasteLink");
			await waitForPlaylistOptions(page);
			await page.selectOption("#videoTypeSelect", "auto");
			await clearExecutedCommands(page);
			const files = { 3: test.info().outputPath("three.mkv"), 7: test.info().outputPath("seven.mp4") };
			for (const file of Object.values(files)) await writeFile(file, "media");
			await page.evaluate(({ files, failure }) => {
				const identity = i => JSON.stringify([files[i], "vid" + i, "Youtube"]);
				if (failure === "probe") {
					window.__mockYtDlp.canUseBreakMatchFilters = () => new Promise(resolve => { window.finishProbe = resolve; });
				}
				const exec = window.__mockYtDlp.exec;
				window.__mockYtDlp.exec = (args, ...rest) => {
					if (failure === "start" && args[args.indexOf("-I") + 1] === "3") throw new Error("Cannot start recovery");
					const proc = exec(args, ...rest);
					if (failure === "cancel" && args.includes("--no-embed-thumbnail")) {
						const on = proc.on;
						window.oldEvents = {};
						proc.on = (event, cb) => {
							window.oldEvents[event] = cb;
							return on(event, cb);
						};
					}
					return proc;
				};
				window.__mockPlaylistIndices = args => {
					if (args.includes("--embed-thumbnail")) {
						window.__mockDownloadStderr = [3, 7].map(i => "YT_ART EmbedThumbnail started " +
							i + " " + identity(i) + "\nERROR: Postprocessing: Conversion failed!\n").join("");
						window.__mockExitCode = 1;
						return [3, 7, 9];
					}
					const index = Number(args[args.indexOf("-I") + 1]);
					window.__mockStayInProgress = failure === "cancel" && index === 3;
					window.__mockExitCode = failure === "exit" && index === 3 ? 1 : 0;
					window.__mockDownloadStderr = index === 3 ? "Recovery not confirmed" :
						"YT_ART MoveFiles finished 7 " + identity(7) + "\n";
					return [index];
				};
			}, { files, failure });
			await triggerClick(page, "download");
			if (failure === "probe") {
				await page.waitForFunction(() => window.finishProbe !== undefined);
				await page.evaluate(() => {
					window.playlistDownloader.stopDownload();
					window.finishProbe(true);
				});
				await expect(page.locator("#bar1")).toHaveClass(/cancelled/);
				await expect(page.locator("#bar2")).toHaveClass(/cancelled/);
				await expect(page.locator("#bar3")).toHaveClass(/completed/);
				expect(await getExecutedCommands(page)).toHaveLength(1);
				return;
			}
			if (failure === "cancel") {
				await expect(page.locator("#bar1")).toHaveAttribute("style", /width: 50%/);
				await expect(page.locator("#bar2")).not.toHaveClass(/completed/);
				await page.evaluate(() => window.playlistDownloader.stopDownload());
				await expect(page.locator("#bar2")).toHaveClass(/cancelled/);
				await expect(page.locator("#p2")).toHaveText(await page.evaluate(() => window.i18n.__("cancel")));
				await expect(page.locator("#bar3")).toHaveClass(/completed/);
				const cursor = await page.evaluate(() => {
					const { state } = window.playlistDownloader;
					state.currentDownloadProcess = {};
					state.currentLocalCount = 2;
					window.oldEvents.ytDlpEvent("Exec", "[Item info]:::3:::Old:::NA:::10");
					window.oldEvents.progress({ percent: 99 });
					return state.currentLocalCount;
				});
				expect(cursor).toBe(2);
				await expect(page.locator("#bar2")).not.toHaveAttribute("style", /width: 99%/);
				expect(await getExecutedCommands(page)).toHaveLength(2);
				return;
			}

			await expect(page.locator("#playlistError")).toBeVisible();
			const last = (await getExecutedCommands(page)).at(-1);
			expect(last[last.indexOf("-I") + 1]).toBe("7");
			await expect(page.locator("#bar1")).not.toHaveClass(/completed/);
			await expect(page.locator("#bar2")).toHaveClass(/completed/);
			await expect(page.locator("#bar3")).toHaveClass(/completed/);
			expect(await page.evaluate(() => window.playlistDownloader.state.completedPlaylistCount)).toBe(2);
		});
	}

	test("playlist audio download produces correct yt-dlp command", async () => {
		const playlistUrl = "https://www.youtube.com/playlist?list=PL123456789";

		await page.evaluate((url) => {
			window.electronAPI.clipboard.writeText(url);
		}, playlistUrl);

		await triggerClick(page, "pasteLink");
		await waitForPlaylistOptions(page);

		await triggerClick(page, "audioTogglePlaylist");

		await page.selectOption("#audioSelect", "mp3");
		await page.selectOption("#audioQualitySelect", "0");

		await clearExecutedCommands(page);

		await triggerClick(page, "audioDownloadPlaylist");

		const commands = await getExecutedCommands(page);
		expect(commands.length).toBeGreaterThan(0);

		const downloadCmd = commands[commands.length - 1];
		expect(downloadCmd).toContain("--yes-playlist");
		expect(downloadCmd).toContain("-x");
		expect(downloadCmd).toContain("--audio-format");
		expect(downloadCmd).toContain("mp3");
		expect(downloadCmd).toContain("--audio-quality");
		expect(downloadCmd).toContain("0");
		expect(downloadCmd).toContain("--embed-thumbnail");
		expect(downloadCmd.join(" ")).toContain("PL123456789");
	});

	test("download thumbnails produces correct yt-dlp command", async () => {
		const playlistUrl = "https://www.youtube.com/playlist?list=PL123456789";

		await page.evaluate((url) => {
			window.electronAPI.clipboard.writeText(url);
		}, playlistUrl);

		await triggerClick(page, "pasteLink");
		await waitForPlaylistOptions(page);

		await triggerClick(page, "advancedToggle");
		await clearExecutedCommands(page);

		await triggerClick(page, "downloadThumbnails");

		await page.waitForFunction(() => {
			const cmds = window.__executedCommands || [];
			return cmds.some((cmd) => cmd.includes("--write-thumbnail"));
		});

		const commands = await getExecutedCommands(page);
		expect(commands.length).toBeGreaterThan(0);

		const downloadCmd = commands[commands.length - 1];
		expect(downloadCmd).toContain("--write-thumbnail");
		expect(downloadCmd).toContain("--convert-thumbnails");
		expect(downloadCmd).toContain("png");
		expect(downloadCmd).toContain("--skip-download");
		expect(downloadCmd.join(" ")).toContain("PL123456789");
	});

	test("save video links produces correct yt-dlp command", async () => {
		const playlistUrl = "https://www.youtube.com/playlist?list=PL123456789";

		await page.evaluate((url) => {
			window.electronAPI.clipboard.writeText(url);
		}, playlistUrl);

		await triggerClick(page, "pasteLink");
		await waitForPlaylistOptions(page);

		await triggerClick(page, "advancedToggle");
		await clearExecutedCommands(page);

		await triggerClick(page, "saveLinks");

		await page.waitForFunction(() => {
			const cmds = window.__executedCommands || [];
			return cmds.some((cmd) => cmd.includes("webpage_url"));
		});

		const commands = await getExecutedCommands(page);
		expect(commands.length).toBeGreaterThan(0);

		const downloadCmd = commands[commands.length - 1];
		expect(downloadCmd).toContain("--skip-download");
		expect(downloadCmd).toContain("--print-to-file");
		expect(downloadCmd).toContain("webpage_url");
		expect(downloadCmd.join(" ")).toContain("PL123456789");
	});

	test("playlist index range selection is passed to -I argument", async () => {
		const playlistUrl = "https://www.youtube.com/playlist?list=PL123456789";

		await page.evaluate((url) => {
			window.electronAPI.clipboard.writeText(url);
		}, playlistUrl);

		await triggerClick(page, "pasteLink");
		await waitForPlaylistOptions(page);

		await triggerClick(page, "advancedToggle");

		await page.fill("#playlistIndex", "2");
		await page.fill("#playlistEnd", "10");

		await clearExecutedCommands(page);

		await triggerClick(page, "download");

		const commands = await getExecutedCommands(page);
		const downloadCmd = commands[commands.length - 1];

		expect(downloadCmd).toContain("-I");
		const rangeIndex = downloadCmd.indexOf("-I");
		expect(downloadCmd[rangeIndex + 1]).toBe("2:10");
	});

	test("download subtitles option adds subtitle flags to command", async () => {
		const playlistUrl = "https://www.youtube.com/playlist?list=PL123456789";

		await page.evaluate((url) => {
			window.electronAPI.clipboard.writeText(url);
		}, playlistUrl);

		await triggerClick(page, "pasteLink");
		await waitForPlaylistOptions(page);

		await triggerClick(page, "advancedToggle");

		await page.check("#subCheckedPlaylist");

		await clearExecutedCommands(page);

		await triggerClick(page, "download");

		const commands = await getExecutedCommands(page);
		const downloadCmd = commands[commands.length - 1];

		expect(downloadCmd).toContain("--write-subs");
		expect(downloadCmd).toContain("--sub-format");
		expect(downloadCmd).toContain("srt/best");
		expect(downloadCmd).toContain("--convert-subs");
		expect(downloadCmd).toContain("srt");
		expect(downloadCmd).toContain("--sub-langs");
		expect(downloadCmd).toContain("all");
	});

	test("selective playlist error details display rejected clipboard text literally", async () => {
		const clipboardText = "Playlist <sample> & notes";
		await page.click("#playlistModeSelectiveBtn");
		await page.evaluate((text) => window.electronAPI.clipboard.writeText(text), clipboardText);
		await page.click("#pasteLinkSelective");
		await page.click("#errorBtnSelective");

		const details = page.locator("#errorDetailsSelective");
		await expect(details).toBeVisible();
		await expect(details.locator("strong")).toHaveText(`URL: ${clipboardText}`);
	});

	test("selective playlist error details display yt-dlp diagnostics literally", async () => {
		const diagnostic = "ERROR: Expected <playlist> & metadata";
		await page.click("#playlistModeSelectiveBtn");
		await page.evaluate(async (message) => {
			window.__mockPlaylistError = message;
			await window.electronAPI.clipboard.writeText("https://example.test/playlist");
		}, diagnostic);
		await page.click("#pasteLinkSelective");
		await page.click("#errorBtnSelective");

		const details = page.locator("#errorDetailsSelective");
		await expect(details).toBeVisible();
		await expect(details).toContainText(diagnostic);
	});

	test("selective artwork recovery requires a matching completion even on exit zero", async () => {
		await page.click("#playlistModeSelectiveBtn");
		await page.evaluate(() => window.electronAPI.clipboard.writeText("https://www.youtube.com/playlist?list=PLselective123"));
		await page.click("#pasteLinkSelective");
		await expect(page.locator(".selective-item-card")).toHaveCount(2);
		await clearExecutedCommands(page);
		await page.evaluate(file => {
			window.__mockPlaylistIndices = args => {
				const first = args.includes("--embed-thumbnail");
				const id = args.at(-1).includes("vid1") ? "vid1" : "vid2";
				const identity = JSON.stringify([file, id, "Youtube"]);
				window.__mockExitCode = first ? 1 : 0;
				window.__mockDownloadStderr = first
					? "YT_ART EmbedThumbnail started NA " + identity + "\nERROR: Postprocessing: Conversion failed!\n"
					: id === "vid1" ? "YT_ART MoveFiles finished NA " + identity + "\n" : "";
				return [];
			};
		}, __filename);
		await page.click("#selectiveDownloadBtn");
		await page.waitForFunction(() => !window.playlistDownloader.selectiveState.isDownloading);
		expect(await getExecutedCommands(page)).toHaveLength(4);
		expect(await page.evaluate(() => window.playlistDownloader.selectiveState.entries.map(e => e.status)))
			.toEqual(["completed", "error"]);
	});

	test("selective playlist mode fetches entries and downloads selected video with custom format", async () => {
		const playlistUrl = "https://www.youtube.com/playlist?list=PLselective123";

		// Switch to Selective mode
		await page.click("#playlistModeSelectiveBtn");
		await expect(page.locator("#playlistSelectiveSection")).toBeVisible();

		await page.evaluate((url) => {
			window.electronAPI.clipboard.writeText(url);
		}, playlistUrl);

		await page.click("#pasteLinkSelective");

		// Wait for entries list to render
		await page.waitForSelector("#selectiveContent", { state: "visible" });
		await expect(page.locator("#selectivePlaylistTitle")).toHaveText("Test Mock Playlist");
		await expect(page.locator(".selective-item-card")).toHaveCount(2);

		// Customize first video to 720p mp4
		await page.selectOption("#sel_res_0", "720");
		await page.selectOption("#sel_fmt_0", "mp4");

		// Customize second video to audio mp3
		await page.selectOption("#sel_type_1", "audio");
		await page.selectOption("#sel_aext_1", "mp3");

		await clearExecutedCommands(page);

		// Click download selected
		await page.click("#selectiveDownloadBtn");

		// Wait for commands to execute
		await page.waitForFunction(() => {
			const cmds = window.__executedCommands;
			return cmds && cmds.length >= 2;
		});

		const commands = await getExecutedCommands(page);
		expect(commands.length).toBeGreaterThanOrEqual(2);

		// Find the video and audio commands
		const vid1Cmd = commands.find((cmd) => cmd.some((arg) => typeof arg === "string" && arg.includes("vid1")));
		const vid2Cmd = commands.find((cmd) => cmd.some((arg) => typeof arg === "string" && arg.includes("vid2")));

		expect(vid1Cmd).toBeDefined();
		expect(vid1Cmd).toContain("--embed-thumbnail");
		expect(vid1Cmd).toContain("--no-playlist");
		expect(vid1Cmd.join(" ")).toContain("height<=720");
		expect(vid1Cmd).toContain("mp4");
		expect(vid1Cmd.join(" ")).toContain("Test Mock Playlist");
		expect(vid1Cmd.join(" ")).not.toContain("\\NA\\");
		expect(vid1Cmd.join(" ")).not.toContain("/NA/");

		expect(vid2Cmd).toBeDefined();
		expect(vid2Cmd).toContain("--embed-thumbnail");
		expect(vid2Cmd).toContain("-x");
		expect(vid2Cmd).toContain("--audio-format");
		expect(vid2Cmd).toContain("mp3");
		expect(vid2Cmd.join(" ")).toContain("Test Mock Playlist");
	});

	test("selective playlist mode select all / deselect all toggles all items", async () => {
		const playlistUrl = "https://www.youtube.com/playlist?list=PLselective123";

		await page.click("#playlistModeSelectiveBtn");
		await page.evaluate((url) => {
			window.electronAPI.clipboard.writeText(url);
		}, playlistUrl);

		await page.click("#pasteLinkSelective");
		await page.waitForSelector("#selectiveContent", { state: "visible" });

		// Click Deselect All
		await page.click("#selectiveSelectAllBtn");
		await expect(page.locator("#selectiveDownloadCount")).toHaveText("0");
		expect(await page.locator(".selective-cb:checked").count()).toBe(0);

		// Click Select All
		await page.click("#selectiveSelectAllBtn");
		await expect(page.locator("#selectiveDownloadCount")).toHaveText("2");
		expect(await page.locator(".selective-cb:checked").count()).toBe(2);
	});

	test("playlist batch and selective downloads omit --ffmpeg-location when ffmpegPath is empty", async () => {
		const playlistUrl = "https://www.youtube.com/playlist?list=PL123456789";

		await page.evaluate((url) => {
			window.electronAPI.clipboard.writeText(url);
		}, playlistUrl);

		await triggerClick(page, "pasteLink");
		await waitForPlaylistOptions(page);
		await page.evaluate(() => {
			localStorage.setItem("embedThumbnail", "false");
			window.playlistDownloader.state.ffmpegPath = "";
			window.playlistDownloader.state.jsRuntimePath = "";
		});
		await clearExecutedCommands(page);

		await triggerClick(page, "download");

		const batchCommands = await getExecutedCommands(page);
		const batchCmd = batchCommands[batchCommands.length - 1];
		expect(batchCmd).not.toContain("--ffmpeg-location");
		const compatIdx = batchCmd.indexOf("--compat-options");
		expect(compatIdx).toBeGreaterThan(-1);
		expect(batchCmd[compatIdx + 1]).toBe("no-youtube-unavailable-videos");

		await page.evaluate(() => window.playlistDownloader.stopDownload());

		await page.click("#playlistModeSelectiveBtn");
		await page.evaluate(() => {
			window.electronAPI.clipboard.writeText("https://www.youtube.com/playlist?list=PLselective123");
		});
		await page.click("#pasteLinkSelective");
		await page.waitForSelector("#selectiveContent", { state: "visible" });
		await page.evaluate(() => {
			window.playlistDownloader.state.ffmpegPath = "";
			window.playlistDownloader.state.jsRuntimePath = "";
		});
		await clearExecutedCommands(page);

		await page.click("#selectiveDownloadBtn");
		await page.waitForFunction(() => (window.__executedCommands || []).length >= 2);
		const selectiveCommands = await getExecutedCommands(page);
		const selectiveCmd = selectiveCommands.find((cmd) => cmd.some((arg) => typeof arg === "string" && arg.includes("vid1")));
		expect(selectiveCmd).toBeDefined();
		expect(selectiveCmd).not.toContain("--ffmpeg-location");
		const formatIdx = selectiveCmd.indexOf("-f");
		expect(formatIdx).toBeGreaterThan(-1);
		expect(selectiveCmd[formatIdx - 1]).not.toBe("--ffmpeg-location");
	});

	test("playlist page shows empty state card initially and hides when options/content are shown", async () => {
		// Verify batch mode empty state is visible initially
		const emptyBatch = page.locator("#emptyStatePlaylist");
		await expect(emptyBatch).toBeVisible();
		await expect(emptyBatch.locator("h3")).toHaveText("No downloads yet");

		// Paste link in batch mode -> empty state hides
		const playlistUrl = "https://www.youtube.com/playlist?list=PL123456789";
		await page.evaluate((url) => {
			window.electronAPI.clipboard.writeText(url);
		}, playlistUrl);
		await page.click("#pasteLink");
		await waitForPlaylistOptions(page);
		await expect(emptyBatch).toBeHidden();

		// Switch to Selective mode -> selective empty state is visible initially
		await page.click("#playlistModeSelectiveBtn");
		const emptySelective = page.locator("#emptyStatePlaylistSelective");
		await expect(emptySelective).toBeVisible();
		await expect(emptySelective.locator("h3")).toHaveText("No downloads yet");

		// Fetch selective playlist -> selective empty state hides
		await page.click("#pasteLinkSelective");
		await page.waitForSelector("#selectiveContent", { state: "visible" });
		await expect(emptySelective).toBeHidden();
	});
});


