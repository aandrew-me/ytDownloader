const { test, expect } = require("@playwright/test");
const { launchApp } = require("./helpers/electronApp");

test("saved theme and sidebar layout are applied as the page is parsed", async () => {
	const { app, page } = await launchApp({ theme: "latte", sidebarCollapsed: "false" });
	try {
		await page.addInitScript(() => {
			const observer = new MutationObserver(() => {
				const sidebar = document.getElementById("sidebar");
				if (!sidebar || document.readyState !== "loading" || getComputedStyle(sidebar).position !== "fixed") return;
				observer.disconnect();
				window.firstSidebarLayout = {
					theme: document.documentElement.getAttribute("theme"),
					width: sidebar.getBoundingClientRect().width,
					background: getComputedStyle(document.body).backgroundColor,
				};
			});
			observer.observe(document, { childList: true, subtree: true });
		});
		await page.reload();
		expect(await page.evaluate(() => window.firstSidebarLayout)).toEqual({
			theme: "latte",
			width: 280,
			background: "rgb(220, 224, 232)",
		});

		const nativeBackground = () => app.evaluate(({ BrowserWindow }) =>
			BrowserWindow.getAllWindows()[0].getBackgroundColor().toLowerCase(),
		);
		await expect.poll(nativeBackground).toBe("#dce0e8");
		await page.selectOption("#themeToggle", "dark");
		await expect(page.locator("body")).toHaveCSS("background-color", "rgb(23, 25, 30)");
		await expect.poll(nativeBackground).toBe("#17191e");
		await page.selectOption("#themeToggle", "frappe");
		await expect.poll(nativeBackground).toBe("#232634");
	} finally {
		await app.close();
	}
});
