const { test, expect } = require("@playwright/test");
const { launchApp } = require("./helpers/electronApp");

async function switchMode(page, button, outgoing, incoming) {
	const panel = page.locator("#" + outgoing);
	await expect(panel).toBeVisible();
	await expect(panel).toHaveCSS("opacity", "1");
	const transition = await page.evaluate(({ button, outgoing, incoming }) => {
		const trigger = document.getElementById(button);
		const leaving = document.getElementById(outgoing);
		const entering = incoming && document.getElementById(incoming);
		trigger.click();
		const isFading = (panel) => panel.getAnimations().some(
			(animation) => animation.transitionProperty === "opacity",
		);
		return {
			leaving: isFading(leaving),
			entering: entering ? isFading(entering) : null,
			inert: getComputedStyle(leaving).interactivity === "inert",
		};
	}, { button, outgoing, incoming });

	expect(transition).toEqual({ leaving: true, entering: incoming ? true : null, inert: true });
	await expect(panel).toBeHidden();
	if (incoming) await expect(page.locator("#" + incoming)).toBeVisible();
}

test("homepage and playlist modes fade panels and honor reduced motion", async () => {
	const { app, page } = await launchApp();
	try {
		await page.emulateMedia({ reducedMotion: "no-preference" });
		await page.evaluate(() => document.getElementById("test-disable-animations").remove());

		await switchMode(page, "modeMultipleBtn", "singleModeSection", "multipleModeSection");
		await expect(page.locator("#quickPresetBar")).toBeVisible();

		const toggle = page.locator(".mode-toggle-group").first();
		await expect.poll(() => toggle.evaluate((group) => {
			const highlightLeft = parseFloat(getComputedStyle(group, "::before").left);
			return Math.abs(highlightLeft - group.lastElementChild.offsetLeft);
		})).toBeLessThan(1);

		await switchMode(page, "presetAudioBtn", "presetQualityContainer");
		await expect(page.locator("#presetFormatSelect")).toHaveValue("mp3");
		await switchMode(page, "modeSingleBtn", "multipleModeSection", "singleModeSection");
		await expect(page.locator("#quickPresetBar")).toBeHidden();

		const playlistUrl = "https://www.youtube.com/playlist?list=PL123456789";
		await page.evaluate((url) => {
			window.switchView("view-playlist");
			window.playlistDownloader.loadPlaylistUrl(url);
		}, playlistUrl);
		await switchMode(page, "audioTogglePlaylist", "videoBox", "audioBox");
		await switchMode(page, "playlistModeSelectiveBtn", "playlistBatchSection", "playlistSelectiveSection");
		await page.evaluate((url) => window.playlistDownloader.loadPlaylistUrl(url), playlistUrl);
		await switchMode(page, "selectiveBulkAudioBtn", "selectiveBulkVideoOptions", "selectiveBulkAudioOptions");

		await page.emulateMedia({ reducedMotion: "reduce" });
		const finalState = await page.evaluate(() => {
			document.getElementById("playlistModeBatchBtn").click();
			const selective = document.getElementById("playlistSelectiveSection");
			return [getComputedStyle(selective).display, selective.getAnimations().length];
		});
		expect(finalState).toEqual(["none", 0]);
	} finally {
		await app.close();
	}
});
