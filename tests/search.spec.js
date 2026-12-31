const {test, expect} = require("@playwright/test");
const {launchApp} = require("./helpers/electronApp");

test("first launch accepts POSIX system locales", async () => {
	const {readFileSync} = require("node:fs");
	const {runInNewContext} = require("node:vm");
	const storage = new Map();
	const window = {electronAPI: {ipcRenderer: {
		invoke: async key => key === "get-system-locale" ? "en-US@POSIX" : {},
	}}};
	runInNewContext(readFileSync(require.resolve("../translations/i18n.js"), "utf8"), {
		window, localStorage: {getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value)},
	});
	const i18n = new window.I18n();
	await i18n.init();
	expect(i18n.locale).toBe("en-US");
	expect(storage.get("locale")).toBe("en-US");
});

test("startup repairs a saved POSIX locale", async () => {
	const {app, page} = await launchApp({locale: "en-US@POSIX"});
	try {
		expect(await page.evaluate(() => [window.i18n.locale, localStorage.getItem("locale")]))
			.toEqual(["en-US", "en-US"]);
		await expect(page.locator("#pasteUrl")).toBeVisible();
	} finally {
		await app.close();
	}
});

test("changing language refreshes search without restarting pagination", async () => {
	const {app, page} = await launchApp({locale: "en"});
	try {
		await page.click("#searchWin");
		await page.evaluate(() => {
			window.__mockSearch = Array.from({length: 12}, (_, i) => ({
				id: "video" + i, title: "Trail " + i, view_count: 12000, upload_date: "20260403",
			}));
		});
		await page.fill("#searchQuery", "trails");
		await page.click("#searchBtn");
		const rows = page.locator(".searchResultItem");
		await expect(rows).toHaveCount(12);
		await page.evaluate(() => window.i18n.setLocale("fr-FR"));
		await expect(page.locator("#searchQuery")).toHaveAccessibleName("Recherche YouTube");
		await expect(page.locator("#searchOrder")).toHaveAccessibleName("Trier par");
		await expect(page.locator("#searchCount")).toHaveText("Résultats · 12");
		await expect(rows.first()).toContainText("Vues 12 k · 03/04/2026");
		await expect(rows.first().locator(".searchAction").first()).toHaveAccessibleName("Téléchargement · Trail 0");
		await expect(page.locator("#searchMore")).toHaveText("Charger plus");

		await page.evaluate(() => {
			window.app.searchYoutube = (...args) => new Promise(resolve => {
				window.pageArgs = args;
				window.finishPage = resolve;
			});
		});
		await page.click("#searchMore");
		await page.evaluate(() => window.i18n.setLocale("de-DE"));
		await expect(page.locator("#searchLoading")).toBeVisible();
		await expect(page.locator("#searchQuery")).toHaveValue("trails");
		expect(await page.evaluate(() => window.pageArgs)).toEqual(["trails", 13, 24]);
		await page.evaluate(() => window.finishPage([{id: "last", title: "Last trail"}]));
		await expect(rows).toHaveCount(13);
		await expect(page.locator("#searchCount")).toHaveText("Ergebnisse · 13");
		await page.click("#searchReset");
		await page.evaluate(() => window.i18n.setLocale("fr-FR"));
		await expect(page.locator("#searchRecent h2")).toHaveText("Recherches récentes");
		await expect(page.locator(".recentTerm")).toHaveText("trails");
	} finally {
		await app.close();
	}
});

test("search, filter, expand, choose a download and reuse a query", async () => {
	const {app, page} = await launchApp({locale: "en"});
	try {
		await page.evaluate(() => {
			window.__mockSearch = Array.from({length: 14}, (_, i) => ({
				id: "video" + i,
				title: "Mountain trails " + i,
				channel: "Field recordings",
				duration: [195, 240, 1200, 1201][i % 4],
				view_count: i * 1000,
				upload_date: "202604" + String(14 - i).padStart(2, "0"),
			}));
		});
		await page.click("#searchWin");
		const input = page.locator("#searchQuery");
		await input.fill("mountains");
		await input.press("Enter");
		const rows = page.locator(".searchResultItem");
		await expect(rows).toHaveCount(12);
		await page.selectOption("#searchDuration", "medium");
		await expect(rows).toHaveCount(6);
		await page.selectOption("#searchOrder", "views");
		await expect(rows.first()).toContainText("Mountain trails 10");
		await page.click("#searchMore");
		await expect(rows).toHaveCount(7);
		await expect(rows.first()).toContainText("Mountain trails 13");
		await expect(page.locator("#searchMore")).toBeHidden();
		await page.selectOption("#searchOrder", "date");
		await expect(rows.first().locator("strong")).toHaveText("Mountain trails 1");
		await rows.first().getByRole("button", {name: /More options/}).click();
		await expect(page.locator("#searchCopy")).toBeVisible();
		await page.click("#searchCopy");
		const url = "https://www.youtube.com/watch?v=video1";
		await expect.poll(() => page.evaluate(() => window.electronAPI.clipboard.readText())).toBe(url);
		await rows.first().getByRole("button", {name: /More options/}).click();
		await page.click("#searchOpen");
		expect(await page.evaluate(() => window.electronAPI.shell.getOpenedExternalUrls())).toContain(url);
		await rows.first().getByRole("button", {name: /Download/}).click();
		await expect(page.locator("#view-home")).toBeVisible();
		await page.click("#searchWin");
		await expect(rows).toHaveCount(7);
		await page.click("#searchReset");
		await page.locator(".recentTerm").click();
		await expect(rows).toHaveCount(12);
		await input.fill("");
		await page.locator("#searchRecent .searchAction").click();
		await expect(page.locator(".recentTerm")).toHaveCount(0);
	} finally {
		await app.close();
	}
});

test("clearing a pending search discards its response and allows clearing history", async () => {
	const {app, page} = await launchApp({locale: "en"});
	try {
		await page.click("#searchWin");
		await page.evaluate(() => {
			window.app.searchYoutube = () => new Promise(resolve => { window.finishSearch = resolve; });
		});
		await page.fill("#searchQuery", "pending");
		await page.click("#searchBtn");
		await expect(page.locator("#searchLoading")).toBeVisible();
		await page.click("#searchReset");
		await page.evaluate(() => window.finishSearch([{id: "late", title: "Late result"}]));
		await expect(page.locator("#searchLoading")).toBeHidden();
		await expect(page.locator("#searchResults")).toBeEmpty();
		await page.getByRole("button", {name: "Clear all"}).click();
		await expect(page.locator(".recentTerm")).toHaveCount(0);
		await expect(page.locator(".searchHint")).toBeVisible();
	} finally {
		await app.close();
	}
});
