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

		expect(expanded.width).toBe(280);
		expect(collapsed.width).toBe(68);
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
