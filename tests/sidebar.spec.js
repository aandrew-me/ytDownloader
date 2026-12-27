const { test, expect } = require("@playwright/test");
const { launchApp } = require("./helpers/electronApp");

test("sidebar clips labels as it closes and reveals them as it opens", async () => {
	const { app, page } = await launchApp({ sidebarCollapsed: "false" });
	try {
		const { expanded, closing, collapsed, opening } = await page.evaluate(() => {
			const sidebar = document.querySelector("#sidebar");
			sidebar.style.setProperty("transition-duration", "0.3s", "important");
			const button = document.querySelector("#sidebarCollapseBtn");
			const label = document.querySelector("#playlistWin span");
			const icon = document.querySelector("#playlistWin svg");
			const measure = () => ({
				width: sidebar.getBoundingClientRect().width,
				labelWidth: label.getBoundingClientRect().width,
				iconX: icon.getBoundingClientRect().x,
			});
			const startTransition = () => {
				button.click();
				// Flush the width change so Chromium creates the CSS transition.
				sidebar.getBoundingClientRect();
				const animation = sidebar.getAnimations().find(
					({ transitionProperty }) => transitionProperty === "width",
				);
				animation.pause();
				animation.currentTime = animation.effect.getTiming().duration / 2;
				return animation;
			};

			const expanded = measure();
			const collapse = startTransition();
			const closing = measure();
			collapse.finish();
			const collapsed = measure();
			const expand = startTransition();
			const opening = measure();
			expand.finish();
			return { expanded, closing, collapsed, opening };
		});

		expect(expanded.width).toBe(232);
		expect(collapsed.width).toBe(64);
		expect(collapsed.labelWidth).toBe(0);
		for (const frame of [closing, opening]) {
			expect(frame.width).toBeGreaterThan(collapsed.width);
			expect(frame.width).toBeLessThan(expanded.width);
			expect(frame.labelWidth).toBeGreaterThan(0);
			expect(frame.labelWidth).toBeLessThan(expanded.labelWidth);
			expect(frame.iconX).toBe(expanded.iconX);
		}
		expect(collapsed.iconX).toBe(expanded.iconX);
	} finally {
		await app.close();
	}
});

test("expanded sidebar grows on wide windows and keeps content aligned", async () => {
	const { app, page } = await launchApp({ sidebarCollapsed: "false" });
	try {
		const sidebar = page.locator("#sidebar");
		const content = page.locator(".main-content-wrapper");
		for (const [width, expected] of [[1200, 232], [1600, 252], [2560, 268]]) {
			await page.setViewportSize({ width, height: 800 });
			await expect(sidebar).toHaveCSS("width", expected + "px");
			await expect(content).toHaveCSS("margin-left", expected + "px");
		}
		await page.locator("#sidebarCollapseBtn").click();
		await expect(sidebar).toHaveCSS("width", "64px");
		await expect(content).toHaveCSS("margin-left", "64px");
	} finally {
		await app.close();
	}
});

test("compact sidebar supports keyboard navigation and keeps the theme picker on screen", async () => {
	const { app, page } = await launchApp({ sidebarCollapsed: "true" });
	try {
		await page.setViewportSize({ width: 680, height: 500 });
		const toggle = page.locator("#sidebarCollapseBtn");
		await expect(toggle).toHaveAttribute("aria-expanded", "false");
		await toggle.focus();
		await page.keyboard.press("Tab");
		await expect(page.locator("#homeWin")).toBeFocused();
		await expect(page.locator("#sidebarTooltip")).toHaveText("Downloads");
		await page.keyboard.press("Tab");
		await page.keyboard.press("Enter");
		await expect(page.locator("[aria-current=page].nav-item")).toHaveId("searchWin");
		await expect(page.locator("#sidebarTooltip")).toBeHidden();
		await page.locator("#historyWin").hover();
		await expect(page.locator("#sidebarTooltip")).toHaveText("History");
		await page.keyboard.press("Escape");
		await expect(page.locator("#sidebarTooltip")).toBeHidden();
		await page.getByRole("combobox", { name: "Theme", exact: true }).click();
		const option = page.locator('#themeToggle option[value="light"]');
		await expect(option).toBeInViewport({ ratio: 1 });
		await option.click();
		await expect(page.locator("html")).toHaveAttribute("theme", "light");
		await toggle.click();
		await expect(toggle).toHaveAttribute("aria-expanded", "true");
		await expect(page.locator("#aboutWin")).toBeInViewport({ ratio: 1 });
	} finally {
		await app.close();
	}
});

test("an open download hint tracks the active count and stays dismissed", async () => {
	const { app, page } = await launchApp({ sidebarCollapsed: "true" });
	try {
		const hint = page.locator("#sidebarTooltip");
		await page.locator("#homeWin").hover();
		await expect(hint).toBeVisible();
		await page.evaluate(() => window.app._changeDownloadCount(1));
		await expect(hint).toHaveText("Downloads · 1");
		await page.evaluate(() => window.app._changeDownloadCount(-1));
		await expect(hint).toHaveText("Downloads");
		await expect(hint).toBeVisible();
		await page.keyboard.press("Escape");
		await page.evaluate(() => window.app._changeDownloadCount(1));
		await expect(hint).toBeHidden();
	} finally {
		await app.close();
	}
});

test("changing the language dismisses an open sidebar hint", async () => {
	const { app, page } = await launchApp({ sidebarCollapsed: "true", locale: "en" });
	try {
		const hint = page.locator("#sidebarTooltip");
		const search = page.locator("#searchWin");
		await search.hover();
		await expect(hint).toBeVisible();
		await expect(hint).toHaveText("Search");
		await page.evaluate(() => window.i18n.setLocale("fr-FR"));
		await expect(hint).toBeHidden();
		await page.mouse.move(300, 20);
		await search.hover();
		await expect(hint).toBeVisible();
		await expect(hint).toHaveText("Recherche");
	} finally {
		await app.close();
	}
});

test("programmatic navigation dismisses open and pending sidebar hints", async () => {
	const { app, page } = await launchApp({ sidebarCollapsed: "true" });
	try {
		const search = page.locator("#searchWin");
		const hint = page.locator("#sidebarTooltip");
		await search.hover();
		await expect(hint).toBeVisible();
		await page.evaluate(() => window.switchView("view-about"));
		await expect(hint).toBeHidden();

		await page.clock.install();
		await page.evaluate(async () => {
			document.getElementById("searchWin").dispatchEvent(new PointerEvent("pointerenter"));
			await window.switchView("view-home");
		});
		await page.clock.runFor(300);
		await expect(hint).toBeHidden();
	} finally {
		await app.close();
	}
});

test("the theme hint refreshes on selection and stays dismissed after Escape", async () => {
	const { app, page } = await launchApp({ sidebarCollapsed: "true", theme: "dark" });
	try {
		const hint = page.locator("#sidebarTooltip");
		const theme = page.locator("#themeToggle");
		await theme.hover();
		await expect(hint).toBeVisible();
		await expect(hint).toHaveText("Theme · Dark");
		await theme.selectOption("light");
		await expect(hint).toBeVisible();
		await expect(hint).toHaveText("Theme · Light");
		await page.keyboard.press("Escape");
		await theme.selectOption("dark");
		await expect(hint).toBeHidden();
	} finally {
		await app.close();
	}
});
