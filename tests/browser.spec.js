const { test, expect } = require("@playwright/test");
const { createServer } = require("node:http");
const { existsSync } = require("node:fs");
const { launchApp } = require("./helpers/electronApp");

test("Windows browser cookies are encrypted on disk and survive a restart", async () => {
	test.skip(process.platform !== "win32", "Checks the Windows Chromium cookie database");
	const { DatabaseSync } = require("node:sqlite");
	const { join } = require("node:path");
	const { developmentElectron } = require("../scripts/electron-dev");
	expect(require("../package.json").build.electronFuses.enableCookieEncryption).toBe(true);

	const executablePath = await developmentElectron();
	const url = "https://cookie-check.invalid/";
	const { app } = await launchApp({}, undefined, null, { executablePath });
	let userDataDir, database;
	try {
		({ userDataDir, database } = await app.evaluate(async ({ app, session }, url) => {
			const profile = session.fromPartition("persist:browser");
			await profile.cookies.set({
				url, name: "test_login", value: "demo", secure: true, httpOnly: true,
				expirationDate: Date.now() / 1000 + 3600,
			});
			await profile.cookies.flushStore();
			return { userDataDir: app.getPath("userData"), database: profile.storagePath };
		}, url));
	} finally {
		await app.close();
	}

	const db = new DatabaseSync(join(database, "Network", "Cookies"), { readOnly: true });
	try {
		const row = db.prepare("SELECT length(value) AS plain, length(encrypted_value) AS encrypted FROM cookies WHERE host_key = 'cookie-check.invalid' AND name = 'test_login'").get();
		expect(row.plain).toBe(0);
		expect(row.encrypted).toBeGreaterThan(0);
	} finally {
		db.close();
	}

	const reopened = await launchApp({}, undefined, null, { executablePath, userDataDir });
	try {
		expect(await reopened.app.evaluate(async ({ session }, url) =>
			(await session.fromPartition("persist:browser").cookies.get({ url, name: "test_login" }))[0]?.value, url)).toBe("demo");
	} finally {
		await reopened.app.close();
	}
});

test("browser isolates web content and uses site cookies only for opted-in jobs", async () => {
	const server = createServer((req, res) => {
		if (req.url === "/worker.js") {
			res.writeHead(200, { "Content-Type": "application/javascript" });
			res.end("self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));");
			return;
		}
		res.writeHead(200, {
			"Content-Type": "text/html",
			"Set-Cookie": ["login=demo; Path=/; HttpOnly", "other=private; Path=/other"],
		});
		res.end("<title>Local site</title><p>Local site</p>");
	});
	await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
	const url = "http://127.0.0.1:" + server.address().port + "/video";
	const { app, page } = await launchApp({ cookieSource: "browser", browser: "firefox" });
	try {
		await page.evaluate(() => {
			const exec = window.__mockYtDlp.exec;
			window.jars = [];
			window.__mockYtDlp.exec = (args, ...rest) => {
				const index = args.indexOf("--cookies");
				if (index >= 0) {
					const file = args[index + 1];
					window.jars.push({ file, data: window.electronAPI.readFileSync(file, "utf8") });
				}
				return exec(args, ...rest);
			};
		});
		await page.click("#browserWin");
		await expect(page.locator("#browserShortcuts button")).toHaveCount(6);
		await expect(page.locator("#browserPrivacy p").first()).toBeHidden();
		await page.click("#browserPrivacy summary");
		await expect(page.locator("#browserPrivacy")).toContainText("ytDownloader runs and stores everything on your device");
		await expect(page.locator("#browserPrivacy p").first()).toBeVisible();
		await page.click("#browserPrivacy summary");
		await expect(page.locator("#browserCookieOption")).toBeHidden();
		const shortcut = page.locator("#browserShortcuts button").first();
		await expect(shortcut).toHaveAttribute("data-site", "https://www.youtube.com/");
		// Exercise the shortcut without contacting a live site.
		await shortcut.evaluate((button, url) => { button.dataset.site = url; }, url);
		await shortcut.click();
		await expect(page.locator("#browserDownload")).toBeEnabled();
		await expect(page.locator("#browserCookieOption")).toBeVisible();
		for (const [width, height] of [[680, 500], [1050, 720]]) {
			await page.setViewportSize({ width, height });
			const centers = await page.evaluate(() =>
				["#browserCookies", "#browserActions label span", "#browserClear"].map(selector => {
					const rect = document.querySelector(selector).getBoundingClientRect();
					return rect.top + rect.height / 2;
				}));
			expect(Math.max(...centers) - Math.min(...centers)).toBeLessThan(1);
		}
		await page.locator("#browserCookies").press("Space");
		await expect(page.locator("#browserCookies")).not.toBeChecked();
		await page.locator("#browserCookies").press("Space");
		expect(await app.evaluate(async ({ webContents }, url) => {
			const guest = webContents.getAllWebContents().find(w => w.getURL() === url);
			return guest.executeJavaScript("typeof window.electronAPI + ':' + typeof require");
		}, url)).toBe("undefined:undefined");
		const guestPid = await app.evaluate(async ({ webContents }, url) => {
			const guest = webContents.getAllWebContents().find(w => w.getURL() === url);
			await guest.executeJavaScript(`navigator.serviceWorker.register("/worker.js")
				.then(() => navigator.serviceWorker.ready).then(() => true)`);
			return guest.getOSProcessId();
		}, url);
		const workerCount = () => app.evaluate(({ session }) =>
			Object.keys(session.fromPartition("persist:browser").serviceWorkers.getAllRunning()).length);
		expect(await workerCount()).toBeGreaterThan(0);
		await page.click("#browserHome");
		await expect.poll(() => app.evaluate(({ app }, pid) =>
			app.getAppMetrics().some(proc => proc.pid === pid), guestPid)).toBe(false);
		await expect.poll(workerCount).toBe(0);
		expect(await app.evaluate(async ({ session }, url) =>
			(await session.fromPartition("persist:browser").cookies.get({ url, name: "login" })).length, url)).toBe(1);
		await expect(page.locator("#browserShortcuts")).toBeVisible();
		await expect(page.locator("#browserAddress")).toHaveValue("");
		await expect(page.locator("#browserDownload")).toBeDisabled();
		await expect(page.locator("#browserCookieOption")).toBeHidden();
		await page.click("#browserBack");
		await expect(page.locator("#browserAddress")).toHaveValue(url);
		await expect(page.locator("#browserDownload")).toBeEnabled();
		await page.fill("#browserAddress", url + "/next");
		await page.click("#browserBar button[type=submit]");
		await expect(page.locator("#browserBack")).toBeEnabled();
		await page.click("#browserBack");
		await expect(page.locator("#browserAddress")).toHaveValue(url);
		await page.click("#browserDownload");
		await expect(page.locator("#hidden")).toBeVisible();
		await page.evaluate(() => document.getElementById("videoDownload").click());
		await page.waitForFunction(() => window.jars.length >= 2);
		const jars = await page.evaluate(() => window.jars);
		expect(jars[0].file).not.toBe(jars[1].file);
		for (const jar of jars) {
			expect(jar.data).toContain("#HttpOnly_127.0.0.1\tFALSE\t/\tFALSE\t0\tlogin\tdemo");
			expect(jar.data).not.toContain("private");
			await expect.poll(() => existsSync(jar.file)).toBe(false);
		}
		await page.click("#browserWin");
		await page.uncheck("#browserCookies");
		await page.evaluate(() => { window.__executedCommands = []; });
		await page.click("#browserDownload");
		await page.waitForFunction(() => window.__executedCommands.some(args => args.includes("-j")));
		expect(await page.evaluate(() => window.__executedCommands.flat())).not.toEqual(
			expect.arrayContaining([expect.stringMatching(/^--cookies/)]));
		expect(await page.evaluate(() => localStorage.getItem("cookieSource"))).toBe("browser");
		await page.click("#browserWin");
		await page.reload();
		await page.waitForFunction(() => window.app?.isInitialized);
		expect(await app.evaluate(({ webContents }, url) =>
			webContents.getAllWebContents().some(w => w.getURL() === url), url)).toBe(false);
		await page.click("#browserWin");
		await page.fill("#browserAddress", url);
		await page.press("#browserAddress", "Enter");
		await expect(page.locator("#browserDownload")).toBeEnabled();
		await page.evaluate(() => { window.confirm = () => true; });
		await page.click("#browserClear");
		await expect(page.locator("#browserAddress")).toHaveValue("");
		expect(await app.evaluate(async ({session}) =>
			(await session.fromPartition("persist:browser").cookies.get({})).length)).toBe(0);
	} finally {
		await app.close();
		server.close();
	}
});

test("built-in preference shares the persistent session with playlists and cleans up errors", async () => {
	const { app, page } = await launchApp({ cookieSource: "builtin" });
	const url = "https://www.youtube.com/playlist?list=PL123456789";
	try {
		await app.evaluate(async ({ session }, url) => {
			const profile = session.fromPartition("persist:browser");
			if (!profile.isPersistent()) throw Error("Profile is temporary");
			await profile.cookies.set({url, name: "test", value: "demo", secure: true});
		}, url);
		await page.evaluate(async url => {
			await window.switchView("view-playlist");
			window.playlistDownloader.loadPlaylistUrl(url);
			document.getElementById("download").click();
		}, url);
		await page.waitForFunction(() => window.__executedCommands.some(args => args.includes("--cookies")));
		const args = await page.evaluate(() => window.__executedCommands.find(args => args.includes("--cookies")));
		expect(args).toContain(url);
		await expect.poll(() => existsSync(args[args.indexOf("--cookies") + 1])).toBe(false);

		const failedFile = await page.evaluate(async url => {
			const { browserRunner } = await import("../src/browser.js");
			let file;
			const runner = await browserRunner({
				exec(args) {
					file = args[1];
					throw Error("test failure");
				},
			}, url);
			try { runner.exec([]); } catch { return file; }
		}, url);
		expect(failedFile).toBeTruthy();
		await expect.poll(() => existsSync(failedFile)).toBe(false);
	} finally {
		await app.close();
	}
});

test("switching pages keeps quick visits live and restores a suspended site's history", async () => {
	const server = createServer((_req, res) => {
		res.writeHead(200, { "Content-Type": "text/html" });
		res.end("<title>Browser memory test</title>");
	});
	await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
	const base = "http://127.0.0.1:" + server.address().port;
	const { app, page } = await launchApp();
	const pid = () => app.evaluate(({ webContents }, base) =>
		webContents.getAllWebContents().find(w => w.getURL().startsWith(base))?.getOSProcessId(), base);
	try {
		await page.clock.install();
		await page.click("#browserWin");
		const address = page.locator("#browserAddress");
		for (const path of ["/first", "/second", "/third"]) {
			await address.fill(base + path);
			await address.press("Enter");
			await expect.poll(() => app.evaluate(({ webContents }, base) =>
				webContents.getAllWebContents().find(w => w.getURL().startsWith(base))?.getURL(), base))
				.toBe(base + path);
			await expect(page.locator("#browserDownload")).toBeEnabled();
		}
		await page.click("#browserBack");
		await expect(address).toHaveValue(base + "/second");
		const original = await pid();
		expect(original).toBeTruthy();
		await page.click("#homeWin");
		await page.clock.fastForward(10_000);
		await page.click("#browserWin");
		await page.clock.fastForward(25_000);
		expect(await pid()).toBe(original);

		await page.click("#homeWin");
		await page.clock.fastForward(31_000);
		await expect.poll(() => app.evaluate(({ app }, original) =>
			app.getAppMetrics().some(p => p.pid === original), original)).toBe(false);
		await page.click("#browserWin");
		await expect(page.locator("#browserDownload")).toBeEnabled();
		await expect(address).toHaveValue(base + "/second");
		await expect(page.locator("#browserBack")).toBeEnabled();
		await page.click("#browserForward");
		await expect(address).toHaveValue(base + "/third");
	} finally {
		await app.close();
		server.close();
	}
});
