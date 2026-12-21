const { test, expect } = require("@playwright/test");
const { launchApp } = require("./helpers/electronApp");

test("install-update allows a retry, keeps the updater's options, and waits for subscriptions", async () => {
	const { app, page } = await launchApp();
	try {
		await app.evaluate(({ app, autoUpdater: nativeAutoUpdater }, { updaterPath, subscriptionsPath }) => {
			const updater = process.mainModule.require(updaterPath).autoUpdater;
			const { Subscriptions } = process.mainModule.require(subscriptionsPath);
			const stop = Subscriptions.prototype.stop;
			global.testSubscriptionStops = 0;
			global.releaseSubscriptionStop = null;
			Subscriptions.prototype.stop = function () {
				global.testSubscriptionStops += 1;
				const stopping = stop.call(this);
				return new Promise((resolve) => {
					global.releaseSubscriptionStop = () => resolve(stopping);
				});
			};
			const quit = app.quit;
			global.restoreTestQuit = () => { app.quit = quit; };
			app.quit = () => { global.plainQuitCalled = true; };
			global.testInstallAttempts = 0;
			updater.quitAndInstall = (...options) => {
				global.testInstallAttempts += 1;
				// A failed install() never starts the update quit.
				if (global.testInstallAttempts === 1) return;
				nativeAutoUpdater.emit("before-quit-for-update");
				let prevented = false;
				app.emit("before-quit", { preventDefault: () => { prevented = true; } });
				global.updateQuitResult = { options, prevented };
			};
		}, {
			updaterPath: require.resolve("electron-updater"),
			subscriptionsPath: require.resolve("../src/subscriptions.cjs"),
		});
		const install = () => page.evaluate(() => window.electronAPI.ipcRenderer.send(
			"install-update", { isSilent: false, isForceRunAfter: false },
		));
		await install();
		await expect.poll(() => app.evaluate(() => global.testInstallAttempts)).toBe(1);
		expect(await page.evaluate(() => window.electronAPI.subscriptions.list())).toEqual([]);
		expect(await app.evaluate(() => global.testSubscriptionStops)).toBe(0);
		await install();
		await expect.poll(() => app.evaluate(() => global.updateQuitResult)).toEqual({
			options: [false, false],
			prevented: true,
		});
		await expect.poll(() => app.evaluate(() => global.testSubscriptionStops)).toBe(1);
		expect(await app.evaluate(() => global.plainQuitCalled)).toBeUndefined();
		await app.evaluate(() => global.releaseSubscriptionStop());
		await expect.poll(() => app.evaluate(() => global.plainQuitCalled)).toBe(true);
	} finally {
		await app.evaluate(() => global.restoreTestQuit?.()).catch(() => {});
		await app.close();
	}
});
