const fs = require("node:fs");
const { join } = require("node:path");
const { test, expect } = require("@playwright/test");
const os = require("os");
const { basename } = require("node:path");
const { launchApp } = require("./helpers/electronApp");

test.describe("Preferences Page Tests", () => {
	let electronApp;
	let page;

	test.beforeEach(async () => {
		const res = await launchApp();
		electronApp = res.app;
		page = res.page;
		await page.waitForFunction(() => typeof window.switchView === "function");
		await page.evaluate(() => {
			const el = document.getElementById("preferenceWin");
			if (el) el.click();
		});
		await page.waitForSelector("#view-preferences.active");
	});

	test.afterEach(async () => {
		if (electronApp) {
			await electronApp.close();
		}
	});

	test("tab navigation switches active tab content", async () => {
		// General tab active by default
		await expect(page.locator("#generalTab")).toHaveClass(/active/);

		// Click Media Settings tab
		await page.click('button[data-tab="media"]');
		await expect(page.locator("#mediaTab")).toHaveClass(/active/);
		await expect(page.locator("#generalTab")).not.toHaveClass(/active/);

		// Click Advanced Tools tab
		await page.click('button[data-tab="advanced"]');
		await expect(page.locator("#advancedTab")).toHaveClass(/active/);
		await expect(page.locator("#mediaTab")).not.toHaveClass(/active/);

		// Click Dependencies tab
		await page.click('button[data-tab="dependencies"]');
		await expect(page.locator("#dependenciesTab")).toHaveClass(/active/);
		await expect(page.locator("#advancedTab")).not.toHaveClass(/active/);
	});

	test("dependencies settings options update localStorage and toggle channel visibility", async () => {
		await page.click('button[data-tab="dependencies"]');
		await expect(page.locator("#dependenciesTab")).toHaveClass(/active/);

		for (const id of ["depYtdlpPath", "depFfmpegPath"]) {
			const path = page.locator("#" + id);
			const fullPath = await path.textContent();
			expect(fullPath).toBeTruthy();
			await expect(path).toHaveAttribute("title", fullPath);
			await path.locator("..").locator(".copy-path").click();
			await expect.poll(() => page.evaluate(() => window.electronAPI.clipboard.readText())).toBe(fullPath);
		}

		// Default yt-dlp channel box should be visible for bundled source
		await expect(page.locator("#depYtdlpChannelBox")).toBeVisible();

		// Change yt-dlp source to system
		await page.selectOption("#depYtdlpSource", "system");
		let savedYtdlpSource = await page.evaluate(() => localStorage.getItem("ytdlpSource"));
		expect(savedYtdlpSource).toBe("system");
		await expect(page.locator("#depYtdlpChannelBox")).toBeHidden();

		// Change yt-dlp source back to bundled
		await page.selectOption("#depYtdlpSource", "bundled");
		savedYtdlpSource = await page.evaluate(() => localStorage.getItem("ytdlpSource"));
		expect(savedYtdlpSource).toBe("bundled");
		await expect(page.locator("#depYtdlpChannelBox")).toBeVisible();

		// Change yt-dlp channel to master
		await page.selectOption("#depYtdlpChannel", "master");
		const savedChannel = await page.evaluate(() => localStorage.getItem("ytdlpChannel"));
		expect(savedChannel).toBe("master");

		// Change ffmpeg source to system
		await page.selectOption("#depFfmpegSource", "system");
		const savedFfmpegSource = await page.evaluate(() => localStorage.getItem("ffmpegSource"));
		expect(savedFfmpegSource).toBe("system");

		// JS runtime source should be disabled
		const jsRuntimeDisabled = await page.$eval("#depJsRuntimeSource", (el) => el.disabled);
		expect(jsRuntimeDisabled).toBe(true);

		// Check version indicators exist
		const jsVersionText = await page.textContent("#depJsRuntimeVersion");
		expect(jsVersionText.length).toBeGreaterThan(0);
	});

	test("settings search filters matching preferences items", async () => {
		await page.fill("#settingsSearch", "proxy");

		// Proxy setting item should not have .item-hidden
		const proxyBox = page.locator("#proxyTitle").locator("..");
		await expect(proxyBox).not.toHaveClass(/item-hidden/);

		// Non-matching setting (e.g. max downloads) should gain .item-hidden
		const maxDownloadsBox = page.locator("#maxTxt").locator("..");
		await expect(maxDownloadsBox).toHaveClass(/item-hidden/);

		// Clear search
		await page.fill("#settingsSearch", "");
		await expect(maxDownloadsBox).not.toHaveClass(/item-hidden/);
	});

	test("inline clear button works with pointer and keyboard", async () => {
		const search = page.locator("#settingsSearch");
		const clear = page.locator("#settingsSearchReset");
		await expect(clear).toBeHidden();
		await search.fill("proxy");
		await expect(clear).toHaveAccessibleName("Clear search");
		await expect(clear).toHaveCSS("cursor", "pointer");
		await clear.click();
		await expect(search).toHaveValue("");
		await expect(search).toBeFocused();
		await expect(clear).toBeHidden();
		await search.fill("missing-setting");
		await search.press("Tab");
		await expect(clear).toBeFocused();
		await clear.press("Enter");
		await expect(page.locator("#settingsEmpty")).toBeHidden();
		await expect(search).toBeFocused();
	});

	test("empty search results clear back to the selected settings tab", async () => {
		await page.click('[data-tab="media"]');
		const search = page.locator("#settingsSearch");
		const empty = page.locator("#settingsEmpty");
		await expect(empty).toBeHidden();
		const query = "Missing<Setting>$&";
		await search.fill(query);
		await expect(empty).toBeVisible();
		await expect(empty).toContainText(query);
		await search.fill("proxy");
		await expect(empty).toBeHidden();
		await search.fill(query);
		await page.click("#clearSettingsSearch");
		await expect(empty).toBeHidden();
		await expect(search).toHaveValue("");
		await expect(search).toBeFocused();
		await expect(page.locator("#mediaTab")).toBeVisible();
		await expect(page.locator("#generalTab")).toBeHidden();
	});

	test("general settings update localStorage", async () => {
		await page.selectOption("#selectLanguage", "es-ES");
		const savedLocale = await page.evaluate(() => localStorage.getItem("locale"));
		expect(savedLocale).toBe("es-ES");
		await expect(page.locator("#selectLn")).toHaveText("Seleccionar idioma");

		await page.fill("#maxDownloads", "8");
		const savedMax = await page.evaluate(() => localStorage.getItem("maxActiveDownloads"));
		expect(savedMax).toBe("8");

		await page.fill("#concurrentFragments", "4");
		const savedFragments = await page.evaluate(() => localStorage.getItem("concurrentFragments"));
		expect(savedFragments).toBe("4");

		await page.fill("#concurrentFragments", "100");
		const clampedFragments = await page.evaluate(() => localStorage.getItem("concurrentFragments"));
		expect(clampedFragments).toBe("16");
		await page.locator("#concurrentFragments").blur();
		expect.soft(await page.inputValue("#concurrentFragments")).toBe("16");
		await page.fill("#maxDownloads", "0");
		await page.locator("#maxDownloads").blur();
		expect(await page.inputValue("#maxDownloads")).toBe("1");

		await page.evaluate(() => {
			const cb = document.getElementById("closeToTray");
			cb.checked = true;
			cb.dispatchEvent(new Event("change", { bubbles: true }));
		});
		const savedTray = await page.evaluate(() => localStorage.getItem("closeToTray"));
		expect(savedTray).toBe("true");

		await page.evaluate(() => {
			const cb = document.getElementById("autoUpdateEnabled");
			cb.checked = false;
			cb.dispatchEvent(new Event("change", { bubbles: true }));
		});
		const savedAutoUpdate = await page.evaluate(() => localStorage.getItem("autoUpdate"));
		expect(savedAutoUpdate).toBe("false");

		await page.selectOption("#updateChannelSelect", "beta");
		const savedChannel = await page.evaluate(() => localStorage.getItem("updateChannel"));
		expect(savedChannel).toBe("beta");

		await page.selectOption("#zoomLevelSelect", "0.8");
		const savedZoom = await page.evaluate(() => localStorage.getItem("zoomLevel"));
		expect(savedZoom).toBe("0.8");
		const zoomFactor = await page.evaluate(() => window.electronAPI?.webFrame?.getZoomFactor?.());
		if (zoomFactor !== undefined) {
			expect(zoomFactor).toBeCloseTo(0.8);
		}
	});

	test("media settings preferences save to localStorage", async () => {
		await page.click('button[data-tab="media"]');

		const defaultVideoQuality = await page.$eval("#preferredVideoQuality", (el) => el.value);
		expect(defaultVideoQuality).toBe("1080");

		await page.selectOption("#preferredVideoQuality", "720");
		const videoQuality = await page.evaluate(() => localStorage.getItem("preferredVideoQuality"));
		expect(videoQuality).toBe("720");

		await page.selectOption("#preferredVideoCodec", "vp9");
		const videoCodec = await page.evaluate(() => localStorage.getItem("preferredVideoCodec"));
		expect(videoCodec).toBe("vp9");

		await page.selectOption("#preferredAudioQuality", "flac");
		const audioQuality = await page.evaluate(() => localStorage.getItem("preferredAudioQuality"));
		expect(audioQuality).toBe("flac");

		await page.evaluate(() => {
			const cb = document.getElementById("showMoreFormats");
			cb.checked = true;
			cb.dispatchEvent(new Event("change", { bubbles: true }));
		});
		const showMore = await page.evaluate(() => localStorage.getItem("showMoreFormats"));
		expect(showMore).toBe("true");
	});

	test("template presets update only the indicated field", async () => {
		await page.click('[data-tab="advanced"]');
		const target = page.locator("#templateTarget");
		const reset = page.locator("#resetAudioFilenameTemplate");
		await expect(page.locator('[data-translate="presetDefault"]')).toHaveText("Title");
		await expect(target).toHaveText("Audio filename template");
		await expect(reset).toBeDisabled();
		await page.click('[data-translate="presetUploader"]');
		await expect(page.locator("#filenameTemplateAudio")).toHaveValue("%(uploader)s - %(title)s.%(ext)s");
		await expect(page.locator("#filenameTemplateVideo")).toHaveValue("%(title)s.%(ext)s");
		await reset.click();
		await expect(reset).toBeDisabled();
		await expect(page.locator("#filenameTemplateAudio")).toHaveValue("%(title)s.%(ext)s");

		await page.fill("#settingsSearch", "video filename");
		await expect(target).toHaveText("Video filename template");
		await page.click('[data-translate="presetId"]');
		await expect(page.locator("#filenameTemplateVideo")).toHaveValue("%(title)s [%(id)s].%(ext)s");
		await page.fill("#settingsSearch", "");
	});

	test("updates use positive switch semantics and display the installed version", async () => {
		await expect(page.locator("#installedVersion")).not.toBeEmpty();
		const updates = page.locator("#autoUpdateEnabled");
		await expect(updates).toBeChecked();
		await updates.evaluate(input => input.click());
		expect(await page.evaluate(() => localStorage.getItem("autoUpdate"))).toBe("false");
		await updates.evaluate(input => input.click());
		expect(await page.evaluate(() => localStorage.getItem("autoUpdate"))).toBe("true");
	});

	test("output templates inputs update localStorage and reset buttons restore defaults", async () => {
		await page.click('button[data-tab="advanced"]');

		// Audio filename template
		await page.fill("#filenameTemplateAudio", "%(title)s_custom_audio.%(ext)s");
		let savedAudioTpl = await page.evaluate(() => localStorage.getItem("filenameTemplateAudio"));
		expect(savedAudioTpl).toBe("%(title)s_custom_audio.%(ext)s");

		await page.click("#resetAudioFilenameTemplate");
		savedAudioTpl = await page.evaluate(() => localStorage.getItem("filenameTemplateAudio"));
		expect(savedAudioTpl).toBe("%(title)s.%(ext)s");
		const audioVal = await page.inputValue("#filenameTemplateAudio");
		expect(audioVal).toBe("%(title)s.%(ext)s");

		// Video filename template
		await page.fill("#filenameTemplateVideo", "%(title)s_custom_video.%(ext)s");
		let savedVideoTpl = await page.evaluate(() => localStorage.getItem("filenameTemplateVideo"));
		expect(savedVideoTpl).toBe("%(title)s_custom_video.%(ext)s");

		await page.click("#resetFilenameTemplateVideo");
		savedVideoTpl = await page.evaluate(() => localStorage.getItem("filenameTemplateVideo"));
		expect(savedVideoTpl).toBe("%(title)s.%(ext)s");

		// Playlist filename format
		await page.fill("#filenameFormat", "%(playlist_index)s_%(title)s.%(ext)s");
		let savedFileFmt = await page.evaluate(() => localStorage.getItem("filenameFormat"));
		expect(savedFileFmt).toBe("%(playlist_index)s_%(title)s.%(ext)s");

		await page.click("#resetFilenameFormat");
		savedFileFmt = await page.evaluate(() => localStorage.getItem("filenameFormat"));
		expect(savedFileFmt).toBe("%(playlist_index)s.%(title)s.%(ext)s");

		// Playlist foldername format
		await page.fill("#foldernameFormat", "%(playlist_title)s_folder");
		let savedFolderFmt = await page.evaluate(() => localStorage.getItem("foldernameFormat"));
		expect(savedFolderFmt).toBe("%(playlist_title)s_folder");

		await page.click("#resetFoldernameFormat");
		savedFolderFmt = await page.evaluate(() => localStorage.getItem("foldernameFormat"));
		expect(savedFolderFmt).toBe("%(playlist_title)s");
	});

	test("cookie source selection toggles UI sections and saves preference", async () => {
		await page.click('button[data-tab="advanced"]');

		// Select browser cookies
		await page.selectOption("#cookieSource", "browser");
		await expect(page.locator("#browserSelectBox")).toBeVisible();
		const hint = page.locator("#windowsCookieHint");
		await expect(hint).toBeVisible({visible: os.platform() === "win32"});
		await page.selectOption("#browser", "edge");
		await expect(hint).toBeVisible({visible: os.platform() === "win32"});
		await expect(page.locator("#netscapeCookiesBox")).toBeHidden();
		let savedSource = await page.evaluate(() => localStorage.getItem("cookieSource"));
		expect(savedSource).toBe("browser");

		// Select browser name
		await page.selectOption("#browser", "firefox");
		await expect(hint).toBeHidden();
		let savedBrowser = await page.evaluate(() => localStorage.getItem("browser"));
		expect(savedBrowser).toBe("firefox");

		// Select file cookies
		await page.selectOption("#cookieSource", "file");
		await expect(page.locator("#browserSelectBox")).toBeHidden();
		await expect(hint).toBeHidden();
		await expect(page.locator("#netscapeCookiesBox")).toBeVisible();
		savedSource = await page.evaluate(() => localStorage.getItem("cookieSource"));
		expect(savedSource).toBe("file");
	});

	test("proxy and custom yt-dlp arguments update localStorage", async () => {
		await page.click('button[data-tab="advanced"]');

		// Test proxy mode selection
		await page.selectOption("#proxyMode", "none");
		await expect(page.locator("#customProxyBox")).toBeHidden();
		await expect(page.locator("#systemProxyBox")).toBeHidden();
		let savedProxyMode = await page.evaluate(() => localStorage.getItem("proxyMode"));
		expect(savedProxyMode).toBe("none");

		await page.selectOption("#proxyMode", "system");
		await expect(page.locator("#customProxyBox")).toBeHidden();
		await expect(page.locator("#systemProxyBox")).toBeVisible();
		savedProxyMode = await page.evaluate(() => localStorage.getItem("proxyMode"));
		expect(savedProxyMode).toBe("system");

		await page.selectOption("#proxyMode", "custom");
		await expect(page.locator("#customProxyBox")).toBeVisible();
		await expect(page.locator("#systemProxyBox")).toBeHidden();
		savedProxyMode = await page.evaluate(() => localStorage.getItem("proxyMode"));
		expect(savedProxyMode).toBe("custom");

		await page.selectOption("#proxyMode", "socks5");
		await page.fill("#proxyHost", "127.0.0.1");
		await page.fill("#proxyPort", "2080");
		await page.fill("#proxyUsername", "testuser");
		await page.fill("#proxyPassword", "testpass");
		await page.dispatchEvent("#proxyPort", "change");
		let savedProxy = await page.evaluate(() => localStorage.getItem("proxy"));
		expect(savedProxy).toBe("socks5://testuser:testpass@127.0.0.1:2080");

		// Test socks5h selection and persistence
		await page.selectOption("#proxyMode", "socks5h");
		await page.dispatchEvent("#proxyPort", "change");
		savedProxy = await page.evaluate(() => localStorage.getItem("proxy"));
		expect(savedProxy).toBe("socks5h://testuser:testpass@127.0.0.1:2080");

		// Test legacy invalid percent encoding in credentials without throwing
		await page.evaluate((val) => {
			const el = document.getElementById("proxyTxt");
			el.value = val;
			el.dispatchEvent(new Event("change"));
		}, "http://user:p%ss@host:8080");
		expect(await page.inputValue("#proxyHost")).toBe("host");
		expect(await page.inputValue("#proxyPassword")).toBe("p%ss");

		// Test unencoded @ in password and path after authority
		await page.evaluate((val) => {
			const el = document.getElementById("proxyTxt");
			el.value = val;
			el.dispatchEvent(new Event("change"));
		}, "http://user:p@ss@proxy.example:8080/a@b");
		expect(await page.inputValue("#proxyUsername")).toBe("user");
		expect(await page.inputValue("#proxyPassword")).toBe("p@ss");
		expect(await page.inputValue("#proxyHost")).toBe("proxy.example");
		expect(await page.inputValue("#proxyPort")).toBe("8080");

		// Test bracketed IPv6 host without port
		await page.evaluate((val) => {
			const el = document.getElementById("proxyTxt");
			el.value = val;
			el.dispatchEvent(new Event("change"));
		}, "http://[::1]/");
		expect(await page.inputValue("#proxyUsername")).toBe("");
		expect(await page.inputValue("#proxyPassword")).toBe("");
		expect(await page.inputValue("#proxyHost")).toBe("[::1]");
		expect(await page.inputValue("#proxyPort")).toBe("");

		// Test scheme-less proxy defaulting to http
		await page.evaluate((val) => {
			const el = document.getElementById("proxyTxt");
			el.value = val;
			el.dispatchEvent(new Event("change"));
		}, "localhost:8080");
		expect(await page.inputValue("#proxyMode")).toBe("http");
		expect(await page.inputValue("#proxyHost")).toBe("localhost");
		expect(await page.inputValue("#proxyPort")).toBe("8080");

		const customArgs = "--sponsorblock-remove all";
		await page.fill("#customArgsInput", customArgs);
		const savedArgs = await page.evaluate(() => localStorage.getItem("customYtDlpArgs"));
		expect(savedArgs).toBe(customArgs);
	});

	test("preferences select download location button opens directory dialog and updates path display", async () => {
		const testPath = os.tmpdir();
		await electronApp.evaluate(async ({ dialog }, p) => {
			dialog.showOpenDialog = async () => ({
				canceled: false,
				filePaths: [p],
			});
		}, testPath);

		await page.click("#selectLocationPref");

		const homePath = page.locator("#homePathDisplay");
		await expect(homePath).toHaveText(basename(testPath));
		await expect(homePath).toHaveAttribute("title", testPath);

		const savedPath = await page.evaluate(() => localStorage.getItem("downloadPath"));
		expect(savedPath).toBe(testPath);
	});

	test("cookie notices follow the source and confirmed deletion clears encrypted storage", async () => {
		await page.click('button[data-tab="advanced"]');
		const source = page.locator("#cookieSource");
		for (const value of ["none", "builtin", "browser", "file"]) {
			await source.selectOption(value);
			await expect(page.locator("#cookieSourceInfo [data-source]:visible")).toHaveAttribute("data-source", value);
		}
		await expect(page.locator("#cookieWarning")).toContainText("encrypted");
		await expect(page.locator("#cookieWarning [data-translate='cookieSensitive']")).toBeVisible();
		await expect(page.locator("#cookieWarning")).toContainText("access your accounts without a password");
		const input = page.locator(".cookie-block-textarea").first();
		const remove = page.locator("#deleteImportedCookies");
		const dir = await electronApp.evaluate(({ app }) => app.getPath("userData"));
		const stored = async () => [
			...await page.evaluate(() => [localStorage.getItem("netscapeCookies"), localStorage.getItem("netscapeCookieBlocks")]),
			fs.existsSync(join(dir, "imported-cookies.enc")),
		];
		await input.fill("example.com\tFALSE\t/\tTRUE\t0\ttest\tdemo");
		await expect.poll(async () => (await stored())[2]).toBe(true);
		const before = await stored();
		expect(before).toEqual([null, null, true]);
		expect(fs.readFileSync(join(dir, "imported-cookies.enc")).includes("example.com")).toBe(false);
		expect(fs.existsSync(join(dir, "cookies.txt"))).toBe(false);
		await page.evaluate(() => { window.confirm = () => false; });
		await remove.click();
		expect(await stored()).toEqual(before);
		await page.evaluate(() => { window.confirm = () => true; });
		const controls = page.locator("#netscapeCookiesBox textarea, #netscapeCookiesBox button");
		const deleteAndCheckLock = async () => {
			expect(await controls.evaluateAll(elements => {
				document.getElementById("deleteImportedCookies").click();
				return elements.every(element => element.disabled);
			})).toBe(true);
		};
		// A directory at the legacy file path makes removal fail even on Windows.
		const legacy = join(dir, "cookies.txt");
		fs.mkdirSync(legacy);
		try {
			await deleteAndCheckLock();
			await expect(remove).toBeEnabled();
			expect(await controls.evaluateAll(elements => elements.every(element => !element.disabled))).toBe(true);
			await expect(input).toHaveValue(/example\.com/);
		} finally {
			fs.rmdirSync(legacy);
		}
		await input.fill("edited");
		await deleteAndCheckLock();
		await expect(input).toHaveValue("");
		await expect(input).toBeEnabled();
		await expect(page.locator("#addCookieBlockBtn")).toBeEnabled();
		await expect(page.locator(".cookie-block-card button")).toBeEnabled();
		await expect(remove).toBeHidden();
		expect(await stored()).toEqual([null, null, false]);
		await source.selectOption("none");
		await source.selectOption("file");
		await expect(input).toHaveValue("");
		expect((await stored())[2]).toBe(false);
	});

	test("cookie edits are debounced and flush when leaving preferences or hiding the page", async () => {
		await page.click('button[data-tab="advanced"]');
		await page.selectOption("#cookieSource", "file");
		const input = page.locator(".cookie-block-textarea").first();
		await expect(input).toBeVisible();
		const snapshots = await input.evaluate(async textarea => {
			const { readImports } = await import("../src/browser.js");
			const edit = value => {
				textarea.value = value;
				textarea.dispatchEvent(new Event("input"));
			};
			edit("first");
			edit("second");
			const beforeFlush = await readImports();
			document.dispatchEvent(new Event("visibilitychange"));
			const afterVisibility = await readImports();
			edit("third");
			window.dispatchEvent(new Event("pagehide"));
			const afterPageHide = await readImports();
			edit("last");
			await window.switchView("view-home");
			return [beforeFlush, afterVisibility, afterPageHide, await readImports()];
		});
		expect(snapshots).toEqual([[], ["second"], ["third"], ["last"]]);
	});

	test("add cookie block button creates cookie cards and updates domain badges and encrypted storage", async () => {
		await page.click('button[data-tab="advanced"]');
		await page.selectOption("#cookieSource", "file");
		await expect(page.locator("#netscapeCookiesBox")).toBeVisible();

		// Initially 1 block card should be rendered
		let cards = page.locator(".cookie-block-card");
		await expect(cards).toHaveCount(1);

		// Click + Add Cookie Block
		await page.click("#addCookieBlockBtn");
		cards = page.locator(".cookie-block-card");
		await expect(cards).toHaveCount(2);

		// Type cookie content in first block
		const sampleCookie = ".youtube.com\tTRUE\t/\tFALSE\t1767225600\tVISITOR_INFO1_LIVE\tabc123";
		const firstTextarea = cards.nth(0).locator("textarea");
		await firstTextarea.fill(sampleCookie);

		const badgeText = await cards.nth(0).locator(".cookie-domain-badge").textContent();
		expect(badgeText).toContain("youtube.com");

		await expect.poll(() => page.evaluate(async () => (await import("../src/browser.js")).readImports()))
			.toEqual([sampleCookie, ""]);

		// Remove the second block
		await cards.nth(1).locator("button").click();
		await expect(cards).toHaveCount(1);
	});
});

test("hardware acceleration defaults on and changes only after restarting", async () => {
	let userDataDir;
	let accelerationAvailable;
	for (const [index, enabled] of [true, false, true].entries()) {
		const { app, page } = await launchApp({}, undefined, null, { userDataDir, testAcceleration: true });
		try {
			userDataDir ??= await app.evaluate(({ app }) => app.getPath("userData"));
			const isAccelerated = () => app.evaluate(({ app }) => app.isHardwareAccelerationEnabled());
			// A virtual display may have no usable GPU even with the preference on.
			accelerationAvailable ??= process.platform !== "linux" || await isAccelerated();
			expect(await isAccelerated()).toBe(enabled && accelerationAvailable);
			await page.click("#preferenceWin");
			const toggle = page.locator("#hardwareAcceleration");
			await expect(toggle).toBeEnabled();
			await expect(toggle).toBeChecked({ checked: enabled });
			if (index === 2) break;
			await toggle.click();
			await expect(toggle).toBeEnabled();
			await expect(toggle).toBeChecked({ checked: !enabled });
			expect(await isAccelerated()).toBe(enabled && accelerationAvailable);
		} finally {
			await app.close();
		}
	}
});
