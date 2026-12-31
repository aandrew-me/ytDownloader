const {test, expect} = require("@playwright/test");
const {launchApp} = require("./helpers/electronApp");

test.describe("Error feedback", () => {
	let app, page;

	test.beforeEach(async () => {
		({app, page} = await launchApp({locale: "en"}));
	});

	test.afterEach(async () => {
		await app?.close();
	});

	test("opening Home preserves the shared error template", async () => {
		await page.click("#homeWin");
		await page.evaluate(() => window.app.getInfo("random text"));
		await expect(page.locator("#incorrectMsg")).toContainText("valid link");
		await page.click("#errorBtn");
		await expect(page.locator("#errorDetails")).toContainText("random text");
		await expect(page.locator(".error-notice")).toHaveCount(1);
	});

	test("invalid clipboard text, accessible details, copy and recovery", async () => {
		const input = "notes <b>hello</b> & more";
		await page.evaluate(text => window.electronAPI.clipboard.writeText(text), input);
		await page.click("#pasteUrl");
		const message = page.locator("#incorrectMsg");
		await expect(message).toContainText("valid link");
		await expect(message).toContainText("https://");
		await expect(page.locator("#emptyStateHome")).toBeHidden();
		const button = page.locator("#errorBtn");
		await expect(button).toHaveAttribute("aria-expanded", "false");
		await expect(page.locator("#errorDetails")).toBeHidden();
		await button.press("Enter");
		await expect(button).toHaveAttribute("aria-expanded", "true");
		await expect(page.locator("#errorDetails")).toContainText(input);
		await expect(page.locator("#errorDetails b")).toHaveCount(0);
		await page.click(".error-copy");
		await expect.poll(() => page.evaluate(() => window.electronAPI.clipboard.readText()))
			.toContain(input + "\nInvalid URL");
		await button.press("Space");
		await expect(page.locator("#errorDetails")).toBeHidden();
		await page.evaluate(() => window.app.getInfo("  "));
		await expect(message).toContainText("clipboard");
		await expect(button).toHaveCount(0);
		await page.evaluate(() => window.app.getInfo("https://example.test/video"));
		await expect(page.locator("#hidden")).toBeVisible();
		await expect(message).toHaveCount(0);
	});

	test("copying playlist diagnostics hides signed links and reports failed writes", async () => {
		await page.click("#playlistWin");
		await page.click("#playlistModeSelectiveBtn");
		await page.evaluate(() => {
			window.__mockPlaylistError = "ERROR: HTTP Error 403: Forbidden";
			window.playlistDownloader.loadPlaylistUrl("https://example.test/private?token=secret");
		});
		const panel = page.locator("#selectiveError");
		await panel.locator(".error-toggle").click();
		await expect(panel.locator("pre")).toContainText("token=secret");
		await panel.locator(".error-copy").click();
		await expect.poll(() => page.evaluate(() => window.electronAPI.clipboard.readText()))
			.toMatch(/^[^\n]*\[URL\]\n.*403/);
		await app.evaluate(({ipcMain}) => {
			ipcMain.removeHandler("clipboard-write-text");
			ipcMain.handle("clipboard-write-text", () => false);
		});
		await panel.locator(".error-copy").click();
		await expect(panel.locator(".error-copy")).toHaveText("Try again");
	});

	test("metadata errors identify the cause and reset disclosure on retry", async () => {
		for (const [diagnostic, expected] of [
			["Unsupported URL: https://example.test", "isn’t supported"],
			["Private video. Sign in", "Sign-in required"],
			["HTTP Error 429: Too Many Requests", "Too many requests"],
			["Requested format is not available", "Format unavailable"],
			["Video unavailable", "content is unavailable"],
			["HTTP Error 403: Forbidden", "denied access"],
			["Permission denied", "file and folder permissions"],
			["no such option: --js-runtimes", "update"],
			["[Errno 11001] getaddrinfo failed", "connection"],
			["Unknown <data> " + "x".repeat(900), "Couldn’t load the link"],
		]) {
			await page.evaluate(async diagnostic => {
				window.__mockMetadataError = "ERROR: " + diagnostic;
				await window.app.getInfo("https://example.test/video");
			}, diagnostic);
			await expect(page.locator("#incorrectMsg")).toContainText(expected);
			await expect(page.locator("#errorBtn")).toHaveAttribute("aria-expanded", "false");
			await page.click("#errorBtn");
			const details = page.locator("#errorDetails");
			await expect(details).toContainText(diagnostic);
			expect(await details.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
		}
	});

	test("Chrome cookie copy failure explains how to recover and opens cookie settings", async () => {
		const failure = "ERROR: Could not copy Chrome cookie database. See  https://github.com/yt-dlp/yt-dlp/issues/7271  for more info";
		await page.evaluate(async line => {
			window.__mockMetadataError = `Error code: 1\n\nStderr:\n${line}\n${line}`;
			await window.app.getInfo("https://example.test/video");
		}, failure);
		const message = page.locator("#incorrectMsg");
		expect(await message.innerText()).toContain("browser cookies");
		await expect(message).toContainText("Close");
		await expect(message).toContainText("Firefox");
		await page.click("#errorBtn");
		await expect(page.locator("#errorDetails")).toContainText(failure);
		await page.getByRole("button", {name: "Cookie settings"}).click();
		await expect(page.locator("#cookieSource")).toBeFocused();
	});

	test("YouTube bot verification explains possible IP limits and links to cookie settings", async () => {
		for (const wording of ["you’re", "you're", "you are"]) {
			await page.evaluate(async wording => {
				window.__mockMetadataError = `Error code: 1 Stderr: ERROR: [youtube] tW-G0tDR3gE: Sign in to confirm ${wording} not a bot. This helps protect our community. Use --cookies-from-browser or --cookies for the authentication.`;
				await window.app.getInfo("https://www.youtube.com/watch?v=tW-G0tDR3gE");
			}, wording);
			const message = await page.locator("#incorrectMsg").innerText();
			expect(message).toContain("YouTube");
			expect(message).toContain("IP address");
			expect(message).toContain("cookies");
		}
		await page.getByRole("button", {name: "Cookie settings"}).click();
		await expect(page.locator("#cookieSource")).toBeFocused();
	});

	test("yt-dlp failures show specific recovery steps without unrelated cookie prompts", async () => {
		const cases = [
			["Video unavailable. The uploader has not made this video available in your country", "Unavailable in your region"],
			["This video is DRM protected and no video formats found!", "DRM-protected content"],
			["[youtube] abc: This live event will begin in 2 hours.", "This event hasn’t started"],
			["[youtube] abc: Premieres in 12 minutes", "This event hasn’t started"],
			["Video unavailable. The current session has been rate-limited by YouTube for up to an hour.", "YouTube request limit reached"],
			["Postprocessing: ffprobe and ffmpeg not found. Please install or provide the path using --ffmpeg-location", "FFmpeg or FFprobe not found"],
			["You have requested merging of multiple formats but ffmpeg is not installed. Aborting", "FFmpeg or FFprobe not found"],
			["[Errno 36] File name too long", "File path too long"],
			["[WinError 206] The filename or extension is too long", "File path too long"],
			["Unable to download JSON metadata: HTTP Error 502: Bad Gateway", "Server error"],
			["[youtube] abc: This content isn’t available, try again later", "YouTube request limit reached"],
			["ERROR: [download] fragment 2 not found, unable to continue", "Download interrupted"],
			["ERROR: unable to download video data: 110 bytes read, 350 more expected", "Download interrupted"],
			["Unable to download webpage: [SSL: CERTIFICATE_VERIFY_FAILED] certificate verify failed", "Couldn’t verify the site’s certificate"],
			["Unable to download webpage: HTTP Error 407: Proxy Authentication Required", "Proxy connection failed"],
			["Unable to download video subtitles for 'fr': HTTP Error 404: Not Found", "Couldn’t download subtitles"],
			["[example] 123: Unable to extract video title; please report this issue", "Couldn’t read this page"],
			["WARNING: [youtube] abc: n challenge solving failed: Some formats may be missing.\nERROR: Requested format is not available", "Some YouTube formats may be missing"],
			["WARNING: [youtube] No supported JavaScript runtime could be found.\nERROR: No video formats found!", "Some YouTube formats may be missing"],
			["WARNING: [youtube] abc: n challenge solving failed\nERROR: HTTP Error 403: Forbidden", "The site denied access"],
			["WARNING: [youtube] abc: n challenge solving failed\nERROR: Unknown failure", "Download failed"],
			["WARNING: ffmpeg not found\nERROR: No space left on device", "Not enough disk space"],
			["Requested format is not available", "Format unavailable"],
		];
		const results = await page.evaluate(async lines => {
			const {explainError} = await import("../src/errors.js");
			return lines.map(line => explainError(line));
		}, cases.map(([line]) => line));
		for (const [i, [detail, title]] of cases.entries()) {
			expect(results[i], detail).toMatchObject({title, detail, showCookieSettings: false});
			expect(results[i].hint, detail).toBeTruthy();
		}
	});

	test("recovery buttons open the relevant preferences for each failure", async () => {
		for (const [error, target] of [
			["ERROR: ffprobe not found", "#depFfmpegSegmented .active"],
			["WARNING: [youtube] n challenge solving failed\nERROR: No video formats found!", "#depYtdlpSegmented .active"],
			["ERROR: [Errno 36] File name too long", "#outputTemplateBox"],
			["ERROR: Unable to connect to proxy", "#proxyMode"],
		]) {
			await page.evaluate(async error => {
				window.__mockMetadataError = error;
				await window.app.getInfo("https://example.test/video");
			}, error);
			expect(await page.evaluate(() => window.__executedCommands.at(-1))).not.toContain("--no-warnings");
			await page.locator("#homeError .error-settings").click({timeout: 3000});
			await expect(page.locator(target).first()).toBeFocused();
			await page.click("#homeWin");
		}
	});

	test("cookie diagnostics distinguish access, decryption, format and expiry", async () => {
		for (const [diagnostic, expected] of [
			["ERROR: Failed to decrypt with DPAPI", "Couldn’t decrypt browser cookies"],
			["ERROR: could not find firefox cookies database in profile", "Browser cookies not found"],
			["ERROR: Cookies file must be Netscape formatted, not JSON.", "Invalid cookie file"],
			["ERROR: [Errno 13] Permission denied: 'cookies.txt'", "Couldn’t read cookies"],
			["WARNING: The provided YouTube account cookies are no longer valid.\nERROR: Sign in", "Cookies are no longer valid"],
			["WARNING: skipping cookie file entry due to invalid length 1: 'secret-value'\nERROR: Sign in", "Invalid cookie file"],
			["ERROR: Sign in to confirm your age. Use --cookies-from-browser", "Sign-in required"],
			["ERROR: [other] Sign in to confirm you’re not a bot", "Sign-in required"],
			["WARNING: Account cookies have expired\nERROR: [youtube] Sign in to confirm you’re not a bot", "Cookies are no longer valid"],
			["WARNING: failed to decrypt cookie\nERROR: No space left on device", "Not enough disk space"],
		]) {
			await page.evaluate(async diagnostic => {
				window.__mockMetadataError = diagnostic;
				await window.app.getInfo("https://example.test/video");
			}, diagnostic);
			await expect(page.locator("#incorrectMsg b")).toHaveText(expected);
			await expect(page.locator("#errorDetails")).not.toContainText("secret-value");
		}
		await expect(page.locator(".error-settings")).toHaveCount(0);
	});

	test("cookie settings shortcut works from a download dialog and clears old filters", async () => {
		await page.click("#preferenceWin");
		await page.fill("#settingsSearch", "no matches");
		await page.click("#homeWin");
		await page.evaluate(() => window.app._showErrorModal("Example", "Failed to decrypt with DPAPI"));
		await page.getByRole("button", {name: "Cookie settings"}).click();
		await expect(page.locator("#cookieSource")).toBeFocused();
		await expect(page.locator("#settingsSearch")).toHaveValue("");
		await expect(page.locator("#errModalBackdrop")).toHaveCount(0);
	});

	test("search errors stay on the search page", async () => {
		await page.click("#searchWin");
		await page.evaluate(() => { window.__mockMetadataError = "ERROR: Connection timed out"; });
		await page.fill("#searchQuery", "test");
		await page.click("#searchBtn");
		await expect(page.locator("#incorrectMsgSearch")).toContainText("connection");
		await expect(page.locator("#homeError")).toBeEmpty();
		await expect(page.locator("#searchResults")).toBeEmpty();
	});

	test("AbortError in stderr keeps Retry and copies sanitized diagnostics", async () => {
		await page.evaluate(async () => {
			window.__mockExitCode = 1;
			window.__mockDownloadStderr = "ERROR: AbortError https://example.test/private?token=secret\nCookie: session=secret";
			await window.app.getInfo("https://example.test/video");
			await window.app.handleDownloadRequest("video");
		});
		await expect(page.locator('#list [id$="_retryBtn"]')).toBeVisible();
		await page.click("#list .itemProgStatus.status-error");
		await expect(page.locator("#errCodeText")).toContainText("private");
		await page.click("#errModalCopyBtn");
		const copied = await page.evaluate(() => window.electronAPI.clipboard.readText());
		expect(copied).toContain("AbortError");
		expect(copied).not.toMatch(/private|secret/);
	});

	test("a stale playlist setup failure leaves the restarted run intact", async () => {
		await page.click("#playlistWin");
		await page.click("#playlistModeSelectiveBtn");
		await page.evaluate(() => window.playlistDownloader.loadPlaylistUrl("https://example.test/playlist"));
		await page.waitForSelector("#selectiveDownloadBtn");
		const result = await page.evaluate(async () => {
			const playlist = window.playlistDownloader;
			const original = playlist.updateDynamicConfig;
			let rejectOld, release;
			playlist.updateDynamicConfig = () => new Promise((resolve, reject) => { rejectOld = reject; });
			const old = playlist.startSelectiveDownloads();
			playlist.stopSelectiveDownloads();
			playlist.updateDynamicConfig = () => new Promise(resolve => { release = resolve; });
			const current = playlist.startSelectiveDownloads();
			const owner = playlist.selectiveState.activeControllers;
			rejectOld(new Error("stale config"));
			await old;
			const running = playlist.selectiveState.isDownloading && owner === playlist.selectiveState.activeControllers;
			playlist.updateDynamicConfig = original;
			await playlist.updateDynamicConfig();
			let attempts = 0;
			window.__mockExitCode = () => attempts++ === 0 ? 1 : 0;
			release();
			await current;
			return {running, completed: playlist.selectiveState.completedCount};
		});
		expect(result).toEqual({running: true, completed: 1});
		await expect(page.locator("#selectiveProgressStatus")).toHaveText("Completed: 1 · Error: 1 (100%)");
	});

	test("playlist rejects bad input immediately and reports failed item exits", async () => {
		await page.click("#playlistWin");
		await page.evaluate(() => window.playlistDownloader.loadPlaylistUrl("bad link"));
		await expect(page.locator("#incorrectMsgPlaylist")).toContainText("valid link");
		await expect(page.locator("#options")).toBeHidden();
		await page.click("#playlistModeSelectiveBtn");
		await page.evaluate(() => {
			window.__mockExitCode = 1;
			window.playlistDownloader.loadPlaylistUrl("https://example.test/playlist");
		});
		await page.click("#selectiveDownloadBtn");
		await expect(page.locator(".selective-error-link")).toHaveCount(2);
		await expect(page.locator("#selectiveProgressStatus")).toHaveText("Completed: 0 · Error: 2 (100%)");
		await page.locator(".selective-error-link").first().click();
		await expect(page.locator("#errModalTitle")).toHaveText("Download failed");
		await expect(page.locator("#errCodeText")).toContainText("code 1");
		await expect(page.locator("#errModalCloseBtn")).toBeFocused();
		await page.keyboard.press("Escape");
		await expect(page.locator("#errModalBackdrop")).toHaveCount(0);
		await expect(page.locator(".selective-error-link").first()).toBeFocused();
	});

	test("subscription and history errors keep technical details behind the disclosure", async () => {
		await app.evaluate(({ipcMain}) => {
			ipcMain.removeHandler("subscriptions:list");
			ipcMain.handle("subscriptions:list", () => [{
				id: "example",
				url: "https://example.test/playlist",
				status: "error",
				error: "ERROR: HTTP Error 429: Too Many Requests",
			}]);
			ipcMain.removeHandler("subscriptions:scan");
			ipcMain.handle("subscriptions:scan", () => { throw new Error("Scan failed"); });
			ipcMain.removeHandler("get-download-history");
			ipcMain.handle("get-download-history", () => { throw new Error("Read failed"); });
		});
		await page.click("#subscriptionsWin");
		const subscription = page.locator("#subscriptionError-example");
		await expect(subscription.getByRole("alert")).toContainText("Too many requests");
		await expect(subscription.locator("pre")).toBeHidden();
		await subscription.locator(".error-toggle").click();
		await expect(subscription.locator("pre")).toContainText("429");
		await page.evaluate(() => window.loadSubscriptions());
		await expect(subscription.locator(".error-toggle")).toBeFocused();
		await page.locator('[data-action="scan"]').first().click();
		const scan = page.locator("#scanError-example");
		await scan.locator(".error-toggle").click();
		await scan.locator(".error-copy").focus();
		await page.evaluate(() => window.loadSubscriptions());
		await expect(scan.locator(".error-copy")).toBeFocused();
		await expect(scan.locator("pre")).toBeVisible();
		await expect(subscription.locator("pre")).toBeVisible();

		await page.click("#historyWin");
		const history = page.locator("#historyError");
		await expect(history.getByRole("alert")).toContainText("download history");
		await history.locator(".error-toggle").click();
		await expect(history.locator("pre")).toContainText("Read failed");
	});

	test("compressor shows selection guidance and explains disk errors inline", async () => {
		await page.click("#compressorWin");
		await expect(page.locator("#choose-videos")).toHaveText("Choose files");
		await expect(page.locator("#compress-btn")).toBeHidden();
		await expect(page.locator("#choose-videos")).toBeVisible();
		await page.evaluate(() => { window.__mockCompressionError = "No space left on device"; });
		await page.setInputFiles("#fileInput", {
			name: "test.mp4", mimeType: "video/mp4", buffer: Buffer.from("test"),
		});
		await expect(page.locator("#compressorError")).toBeEmpty();
		await page.click("#compress-btn");
		await expect(page.locator(".status-item.error")).toContainText("disk space");
		await page.click(".status-item .error-toggle");
		await expect(page.locator(".status-item pre")).toContainText("No space left on device");
	});
});
