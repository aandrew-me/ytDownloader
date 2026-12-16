const { test, expect } = require("@playwright/test");
const { launchApp } = require("./helpers/electronApp");

test.describe("Desktop download flow", () => {
	let app;
	let page;

	test.beforeEach(async () => {
		({ app, page } = await launchApp());
	});
	test.afterEach(async () => {
		await app?.close();
	});

	async function paste(text) {
		await page.evaluate((value) => window.electronAPI.clipboard.writeText(value), text);
		await page.locator("#pasteUrl").click();
	}

	async function setSize(width, height) {
		const window = await app.browserWindow(page);
		await window.evaluate((browserWindow, size) => browserWindow.setContentSize(...size), [width, height]);
	}

	async function expectOnScreen(locator) {
		await expect(locator).toBeInViewport({ ratio: 1 });
	}

	test("keeps the active Download button fully on screen, even with More options open", async () => {
		await setSize(680, 500);
		await paste("https://www.youtube.com/watch?v=dQw4w9WgXcQ");

		const videoDownload = page.locator("#videoDownload");
		const videoMore = page.locator("#advancedVideoToggle");
		await expectOnScreen(videoDownload);
		await expectOnScreen(videoMore);
		await videoMore.focus();
		await page.keyboard.press("Enter");
		await expect(videoMore).toHaveAttribute("aria-expanded", "true");
		await expect(page.locator("#advanced")).toBeFocused();
		const lastField = page.locator("#customArgsInputHome");
		await lastField.focus();
		await expectOnScreen(lastField);
		await expectOnScreen(videoDownload);

		await page.locator("#audioToggle").press("Space");
		await expect(page.locator("#audioToggle")).toHaveAttribute("aria-pressed", "true");
		await expect(videoDownload).toBeHidden();
		await expectOnScreen(page.locator("#audioDownload"));
		await setSize(900, 640);
		await expectOnScreen(page.locator("#audioDownload"));
	});

	test("the compact picker does not overflow sideways or lose the editable title on locale changes", async () => {
		await setSize(680, 500);
		await page.locator("#sidebarCollapseBtn").click();
		await paste("https://www.youtube.com/watch?v=dQw4w9WgXcQ");
		const title = page.locator("#titleName");
		await expect(title).toBeVisible();
		await title.fill("Edited test title");
		await page.evaluate(() => window.i18n.setLocale("de-DE"));
		await expect(page.getByRole("textbox", { name: "Titel" })).toHaveValue("Edited test title");
		await expectOnScreen(page.locator("#videoDownload"));
		await expect.poll(() => page.locator(".format-picker-fields").evaluate(
			(node) => node.scrollWidth - node.clientWidth,
		)).toBeLessThanOrEqual(1);
	});

	test("Tab visits the named download folder and shows a ring on the folder and Paste", async () => {
		await page.locator("#autoDownloadToggleBtn").focus();
		await page.keyboard.press("Tab");
		const folder = page.getByRole("button", { name: "Select Download Location" });
		await expect(folder).toBeFocused();
		await expect(folder).toHaveCSS("outline-style", "solid");
		await page.keyboard.press("Tab");
		const pasteButton = page.locator("#pasteUrl");
		await expect(pasteButton).toBeFocused();
		await expect(pasteButton).toHaveCSS("outline-style", "solid");
	});

	test("pressing Space on the download folder asks the native picker for a directory", async () => {
		await app.evaluate(({ dialog }) => {
			dialog.showOpenDialog = async (_window, options) => {
				globalThis.__testOpenDialogOptions = options;
				return { canceled: true, filePaths: [] };
			};
		});
		const folder = page.getByRole("button", { name: "Select Download Location" });
		await folder.press("Space");
		await expect.poll(() => app.evaluate(() => globalThis.__testOpenDialogOptions?.properties))
			.toEqual(["openDirectory"]);
	});

	test("invalid clipboard text does not show the network error or stale download actions", async () => {
		const valid = "https://www.youtube.com/watch?v=dQw4w9WgXcQ";
		await paste(valid);
		await expect(page.locator("#videoDownload")).toBeVisible();

		await paste("not a link");
		await expect(page.locator("#incorrectMsg")).toHaveText("Invalid URL");
		await expect(page.locator("#errorBtn")).toBeHidden();
		await expect(page.locator("#hidden")).toBeHidden();

		await paste(valid);
		await expect(page.locator("#incorrectMsg")).toBeEmpty();
		await expect(page.locator("#videoDownload")).toBeVisible();
	});

	test("history distinguishes no downloads from no matches and resets both filters", async () => {
		const historyButton = page.locator("#historyWin");
		await historyButton.click();
		await expect(page.locator("#historyListContainer h3")).toHaveText("No downloads yet");
		await expect(page.getByRole("button", { name: "Clear filters" })).toHaveCount(0);
		await page.locator("#homeWin").click();
		await page.evaluate(() => window.electronAPI.ipcRenderer.invoke("add-to-history", {
			title: "Harbor",
			url: "https://example.test/clip",
			filename: "Harbor.mp4",
			filePath: "Harbor.mp4",
			fileSize: 1024,
			format: "mp4",
		}));
		await historyButton.click();
		await expect(page.locator(".history-item")).toHaveCount(1);

		const search = page.locator("#searchBox");
		const format = page.locator("#formatFilter");
		await search.fill("mountain");
		const clear = page.getByRole("button", { name: "Clear filters" });
		await expect(clear).toBeVisible();
		await expect(page.locator("#historyListContainer h3")).toHaveText("No results found.");
		await clear.press("Space");
		await expect(search).toBeFocused();
		await expect(search).toBeEmpty();
		await expect(page.locator(".history-item")).toHaveCount(1);

		await format.selectOption("m4a");
		await expect(clear).toBeVisible();
		await clear.press("Enter");
		await expect(format).toHaveValue("");
		await expect(page.locator(".history-item")).toHaveCount(1);
	});
});
