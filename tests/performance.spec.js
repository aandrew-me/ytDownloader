const { test, expect } = require("@playwright/test");
const { launchApp } = require("./helpers/electronApp");

test("secondary views initialize on demand and dependency results survive navigation", async () => {
	const { app, page } = await launchApp({ locale: "ar-SA" });
	try {
		await expect(page.locator("body")).toHaveClass(/rtl/);
		await expect(page.locator("#settingsSearch, #fileInput, #historyListContainer, #logsConsole, #selectiveItemsList")).toHaveCount(0);
		await page.evaluate(() => window.switchView("view-preferences"));
		await expect(page.locator("#depYtdlpVersion")).not.toContainText("2024.12.13");
		await page.click('[data-tab="dependencies"]');
		await expect(page.locator("#depYtdlpVersion")).toContainText("2024.12.13");
		await page.evaluate(() => window.switchView("view-home"));
		await page.evaluate(() => window.switchView("view-preferences"));
		await expect(page.locator("#depYtdlpVersion")).toHaveCount(1);
		await expect(page.locator("#depYtdlpVersion")).toContainText("2024.12.13");
	} finally {
		await app.close();
	}
});

test("history pages filter all entries and release rows on exit", async () => {
	const { app, page } = await launchApp();
	try {
		await app.evaluate(({ ipcMain }) => {
			ipcMain.removeHandler("get-download-history");
			ipcMain.handle("get-download-history", () => Array.from({ length: 800 }, (_, id) => ({
				id, title: "Video " + id, format: "mp4",
			})));
		});
		await page.evaluate(() => window.switchView("view-history"));
		const rows = page.locator(".history-item");
		await expect(rows).toHaveCount(50);
		await page.locator(".history-pages button").last().click();
		await expect(rows.last()).toContainText("Video 799");
		await page.fill("#searchBox", "Video 123");
		await expect(rows).toHaveCount(1);
		await expect(rows.first()).toContainText("Video 123");
		await page.evaluate(() => window.switchView("view-home"));
		await expect(rows).toHaveCount(0);
	} finally {
		await app.close();
	}
});

test("history keeps the current page after deletion and clamps to the last available page", async () => {
	const { app, page } = await launchApp();
	try {
		await app.evaluate(({ ipcMain }) => {
			let history = Array.from({ length: 102 }, (_, id) => ({
				id, title: "Video " + id, format: "mp4",
			}));
			for (const channel of ["get-download-history", "delete-history-item", "show-confirm-dialog"]) {
				ipcMain.removeHandler(channel);
			}
			ipcMain.handle("get-download-history", () => history);
			// Single-entry removal must work even when confirmations are declined.
			ipcMain.handle("show-confirm-dialog", () => false);
			ipcMain.handle("delete-history-item", (_, id) => {
				history = history.filter((item) => item.id !== id);
			});
		});
		await page.evaluate(() => window.switchView("view-history"));
		const rows = page.locator(".history-item");
		const currentPage = page.locator('.history-pages [aria-current="page"]');
		await page.locator(".history-pages button").last().click();
		await expect(rows).toHaveCount(2);
		await rows.last().locator(".history-more").click();
		await rows.last().locator(".delete-btn").click();
		await expect(rows).toHaveCount(1);
		await expect(currentPage).toHaveText("3");
		await expect(rows.first()).toContainText("Video 100");

		await rows.first().locator(".history-more").click();
		await rows.first().locator(".delete-btn").click();
		await expect(currentPage).toHaveText("2");
		await expect(rows.first()).toContainText("Video 50");

		await page.selectOption("#formatFilter", "mp4");
		await expect(currentPage).toHaveText("1");
		await expect(rows.first()).toContainText("Video 0");
	} finally {
		await app.close();
	}
});

test("large playlists preserve choices and progress across scroll and navigation", async () => {
	const { app, page } = await launchApp();
	try {
		await page.evaluate(() => {
			window.switchView("view-playlist");
			const d = window.playlistDownloader;
			d.switchPlaylistMode("selective");
			d.selectiveState.entries = Array.from({ length: 500 }, (_, index) => ({
				index: index + 1, title: "Video " + index, channel: "Test", type: "video",
				selected: true, quality: "best", format: "auto", audioExt: "mp3",
			}));
			d.ui.selectiveContent.style.display = "block";
			d.renderSelectiveItems();
		});
		await page.selectOption("#sel_res_0", "720");
		await page.uncheck("#sel_cb_0");
		await page.evaluate(() => {
			const viewport = document.querySelector(".main-content-wrapper");
			viewport.scrollTop = viewport.scrollHeight;
		});
		await expect(page.locator("#sel_cb_499")).toBeVisible();
		await expect(page.locator("#sel_cb_0")).toHaveCount(0);
		expect(await page.locator(".selective-item-card").count()).toBeLessThan(30);
		await page.evaluate(() => {
			window.playlistDownloader.selectiveState.entries[0].progress = { percent: 42, text: "42%" };
			document.querySelector(".main-content-wrapper").scrollTop = 0;
		});
		await expect(page.locator("#sel_res_0")).toHaveValue("720");
		await expect(page.locator("#sel_cb_0")).not.toBeChecked();
		await expect(page.locator("#sel_txt_0")).toHaveText("42%");
		await page.evaluate(() => window.switchView("view-home"));
		await expect(page.locator(".selective-item-card")).toHaveCount(0);
		await page.evaluate(() => window.switchView("view-playlist"));
		await expect(page.locator("#sel_res_0")).toHaveValue("720");
	} finally {
		await app.close();
	}
});

test("background throttling resumes only after the last worker exits", async () => {
	const { app, page } = await launchApp();
	try {
		const throttled = () => app.evaluate(({ BrowserWindow }) =>
			BrowserWindow.getAllWindows()[0].webContents.getBackgroundThrottling());
		await expect.poll(throttled).toBe(true);
		await page.evaluate((node) => {
			window.workers = [0, 1].map(() => window.electronAPI.spawn(node, ["-e", "setTimeout(() => {}, 8000)"]));
		}, process.execPath);
		await expect.poll(throttled).toBe(false);
		for (const index of [0, 1]) {
			await page.evaluate((index) => new Promise((resolve) => {
				window.workers[index].once("close", resolve);
				window.workers[index].kill();
			}), index);
			await expect.poll(throttled).toBe(index === 1);
		}
	} finally {
		await app.close();
	}
});
