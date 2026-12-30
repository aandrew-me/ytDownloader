const { test, expect } = require("@playwright/test");
const { EventEmitter } = require("node:events");
const { PassThrough } = require("node:stream");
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

test("subscription scans page rows and keep selections across navigation", async () => {
	const { app, page } = await launchApp();
	try {
		await app.evaluate(({ ipcMain }) => {
			ipcMain.removeHandler("subscriptions:list");
			ipcMain.removeHandler("subscriptions:scan");
			ipcMain.removeHandler("subscriptions:discardScan");
			let discarded;
			ipcMain.handle("subscriptions:discardScan", (_, id) => { discarded = id; });
			ipcMain.handle("subscriptions:list", () => [{ id: "channel", name: "Channel", enabled: true, discarded }]);
			ipcMain.handle("subscriptions:scan", () => Array.from({ length: 2001 }, (_, i) => ({
				id: String(i), title: "Video " + i, url: "https://example.com/" + i,
			})));
		});
		await page.evaluate(() => window.switchView("view-subscriptions"));
		await page.click('[data-action="scan"]');
		const rows = page.locator(".subs-scan-checkbox");
		await expect(rows).toHaveCount(50);
		await rows.first().check();
		await page.locator('[data-action="scan-page"]').last().click();
		await expect(rows).toHaveCount(1);
		await rows.first().check();
		await page.evaluate(() => window.switchView("view-home"));
		await expect(page.locator("#subsList *")).toHaveCount(0);
		await page.evaluate(() => window.switchView("view-subscriptions"));
		await expect(rows.first()).toBeChecked();
		await expect(rows.first()).toHaveAttribute("data-video-index", "2000");
		await page.locator('[data-action="scan-page"]').first().click();
		await expect(rows.first()).toBeChecked();
		await expect(page.locator("[data-scan-count]")).toHaveText(/^2 /);
		await page.click('[data-action="close-scan"]');
		await expect(rows).toHaveCount(0);
		expect(await page.evaluate(async () => (await window.electronAPI.subscriptions.list())[0].discarded)).toBe("channel");
	} finally {
		await app.close();
	}
});

test("hidden search results release DOM and restore on return", async () => {
	const { app, page } = await launchApp({ locale: "en" });
	try {
		await page.evaluate(() => {
			window.__mockSearch = Array.from({ length: 12 }, (_, i) => ({
				id: "video" + i, title: "Trail " + i, view_count: 1000, upload_date: "20260403",
			}));
		});
		await page.click("#searchWin");
		await page.fill("#searchQuery", "trails");
		await page.click("#searchBtn");
		const rows = page.locator(".searchResultItem");
		await expect(rows).toHaveCount(12);
		const scroll = page.locator("#searchScroll");
		await scroll.evaluate(el => { el.scrollTop = 100; });
		await page.click("#searchWin");
		expect(await scroll.evaluate(el => el.scrollTop)).toBe(100);
		await page.evaluate(() => window.switchView("view-home"));
		await expect(rows).toHaveCount(0);
		await page.evaluate(() => window.switchView("view-search"));
		await expect(rows).toHaveCount(12);
		expect(await scroll.evaluate(el => el.scrollTop)).toBe(100);
		await page.evaluate(() => { window.__mockSearch = []; });
		await page.fill("#searchQuery", "no matches");
		await page.click("#searchBtn");
		const hint = page.locator("#searchResults .searchHint");
		await expect(hint).toHaveText("No results found.");
		await page.evaluate(() => window.switchView("view-home"));
		await page.evaluate(() => window.switchView("view-search"));
		await expect(hint).toHaveText("No results found.");
	} finally {
		await app.close();
	}
});

test("GPU capability lookup returns controller vendor and model", async () => {
	const { app, page } = await launchApp();
	try {
		const result = await page.evaluate(() => window.electronAPI.si.graphics());
		expect(Array.isArray(result.controllers)).toBe(true);
		for (const controller of result.controllers) {
			expect(typeof controller.vendor).toBe("string");
			expect(typeof controller.model).toBe("string");
		}
		await app.evaluate(({ app }) => {
			app.getGPUInfo = async () => ({ gpuDevice: [
				{ vendorId: 0x10de }, { vendorId: 0x8086 }, { vendorId: 0x1002 },
			] });
		});
		const devices = await page.evaluate(() => window.electronAPI.si.graphics());
		expect(devices.controllers.map(device => device.vendor)).toEqual(["NVIDIA", "Intel", "Advanced Micro Devices"]);
	} finally {
		await app.close();
	}
});

test("GPU fallback reads Linux DRM vendors and macOS display models without Chromium", async () => {
	const fallback = require("../src/gpu-fallback.cjs");
	const linux = await fallback(null, "linux", {
		readdir: async () => ["card0", "card0-HDMI-A-1", "card1"],
		readFile: async path => path.includes("card0/") ? "0x1002\n" : "0x10de\n",
	});
	expect(linux.map(device => device.vendor)).toEqual(["Advanced Micro Devices", "NVIDIA"]);
	const mac = await fallback(() => {
		const child = new EventEmitter();
		child.stdout = new PassThrough();
		queueMicrotask(() => {
			child.stdout.end(JSON.stringify({ SPDisplaysDataType: [{ sppci_model: "Apple M2" }] }));
			child.emit("close", 0);
		});
		return child;
	}, "darwin");
	expect(mac[0]).toEqual({ vendor: "Apple", model: "Apple M2" });
	expect(await fallback(() => { throw new Error("unavailable"); }, "darwin")).toEqual([]);
});

test("Windows GPU fallback recognizes Radeon and preserves split UTF-8 names", async () => {
	const fallback = require("../src/gpu-fallback.cjs");
	const devices = await fallback(() => {
		const child = new EventEmitter();
		child.stdout = new PassThrough();
		queueMicrotask(() => {
			const bytes = Buffer.from("Radeon™ RX 6800\r\nIntel Arc\r\nNVIDIA RTX\r\n");
			child.stdout.write(bytes.subarray(0, 7));
			child.stdout.end(bytes.subarray(7));
			child.emit("close", 0);
		});
		return child;
	}, "win32");
	expect(devices).toEqual([
		{ vendor: "Advanced Micro Devices", model: "Radeon™ RX 6800" },
		{ vendor: "Intel", model: "Intel Arc" },
		{ vendor: "NVIDIA", model: "NVIDIA RTX" },
	]);
});

test("opaque surfaces and thumbnail badges avoid backdrop-filter compositing", async () => {
	const { app, page } = await launchApp();
	try {
		const filters = await page.evaluate(() => {
			const selectors = [".sidebar", "#loadingWrapper", ".modern-loading-wrapper", ".proxy-card", ".dep-card", ".openThumbBtn", ".itemType", ".playlist-type-badge"];
			const host = document.createElement("div");
			host.innerHTML = selectors.map((selector) => selector.startsWith("#")
				? `<div id="${selector.slice(1)}"></div>`
				: `<div class="${selector.slice(1)}"></div>`).join("");
			document.body.append(host);
			return [...host.children].map((el) => getComputedStyle(el).backdropFilter);
		});
		expect(filters).toEqual(Array(8).fill("none"));
		const closedSelect = await page.evaluate(() => {
			const el = document.createElement("div");
			el.className = "ss-content";
			document.body.append(el);
			const style = getComputedStyle(el);
			return { transform: style.transform, transition: style.transitionProperty };
		});
		expect(closedSelect).toEqual({ transform: "none", transition: "none" });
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
