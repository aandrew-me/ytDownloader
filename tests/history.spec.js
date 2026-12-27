const { test, expect } = require("@playwright/test");
const { launchApp } = require("./helpers/electronApp");

test("history uses saved media types and falls back to legacy video formats", async () => {
	const { app, page } = await launchApp();
	try {
		await page.evaluate(async () => {
			for (const item of [
				{ title: "Playlist", format: "auto" },
				{ title: "Movie", format: "mp4" },
				{ title: "Clip", format: "webm" },
				{ title: "Track", format: "webm", mediaType: "audio" },
			]) {
				await window.electronAPI.ipcRenderer.invoke("add-to-history", item);
			}
			await window.switchView("view-history");
		});
		const titles = page.locator(".history-item-title");
		await page.click('.history-types [data-type="video"]');
		await page.selectOption("#historySort", "title");
		await expect(titles).toHaveText(["Clip", "Movie", "Playlist"]);
		await page.selectOption("#formatFilter", "webm");
		await expect(titles).toHaveText(["Clip"]);
		await page.click('.history-types [data-type="audio"]');
		await expect(page.locator("#formatFilter")).toHaveValue("webm");
		await expect(titles).toHaveText(["Track"]);
	} finally {
		await app.close();
	}
});

test("history groups local days, sorts globally and filters by media and format", async () => {
	const { app, page } = await launchApp({ locale: "en" });
	try {
		await app.evaluate(({ ipcMain }) => {
			const today = new Date();
			const yesterday = new Date();
			yesterday.setDate(today.getDate() - 1);
			const history = [
				["Chris de Burgh - Lady In Red (Official Video)", "opus", 4400000, yesterday],
				["Alex Warren - Ordinary (Official Video)", "mp4", 3200000, today],
				["The 046 - I.S.P. (Prod. Sefru) [MUSIC VIDEO]", "mp3", 0, today],
			].map(([title, format, fileSize, date], id) => ({
				title, format, fileSize, id, duration: 187, downloadDate: date.toISOString(),
				url: "https://example.com/" + id, filePath: "test." + format,
			}));
			ipcMain.removeHandler("get-download-history");
			ipcMain.handle("get-download-history", () => history);
			ipcMain.removeHandler("show-confirm-dialog");
			ipcMain.handle("show-confirm-dialog", () => false);
		});
		await page.evaluate(() => window.switchView("view-history"));
		const rows = page.locator(".history-item");
		const days = page.locator(".history-day");
		await expect(days).toHaveText(["today", "yesterday"]);
		await expect(rows.first()).toContainText("3:07");
		await expect(rows.nth(1)).not.toContainText("0 B");
		await rows.first().locator(".history-more").press("Enter");
		await expect(rows.first().locator(".delete-btn")).toBeVisible();
		await expect(rows.first().locator(".delete-btn")).toBeFocused();
		await page.keyboard.press("Escape");
		await page.selectOption("#historySort", "oldest");
		await expect(days).toHaveText(["yesterday", "today"]);
		await page.selectOption("#historySort", "title");
		await expect(days).toHaveCount(0);
		await expect(rows.first()).toContainText("Alex");
		await page.selectOption("#historySort", "size");
		await expect(rows.first()).toContainText("Chris");
		await page.click('.history-types [data-type="audio"]');
		await expect(rows).toHaveCount(2);
		await page.selectOption("#formatFilter", "opus");
		await expect(rows).toHaveCount(1);
		await page.click('.history-types [data-type="video"]');
		await expect(rows.first()).toContainText("Alex");
		await page.keyboard.press("Control+f");
		await expect(page.locator("#searchBox")).toBeFocused();
		await page.fill("#searchBox", "missing");
		await expect(page.locator("#historyListContainer")).toContainText("No results found");
		await page.keyboard.press("Escape");
		await expect(rows).toHaveCount(1);
		await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(680, 600));
		await page.click('[popovertarget="historyMenu"]');
		await expect(page.locator("#clearAllBtn")).toBeInViewport({ ratio: 1 });
		await page.click("#clearAllBtn");
		await expect(rows).toHaveCount(1);
	} finally {
		await app.close();
	}
});
