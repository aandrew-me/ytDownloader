const { test, expect } = require("@playwright/test");
const { launchApp } = require("./helpers/electronApp");

test("yt-dlp preload relays and cleans up cancellation across Electron", async () => {
	const { app, page } = await launchApp();
	try {
		const result = await page.evaluate(async ({ node, cwd }) => {
			const { bridgeAbortSignal } = await import("../src/utils.js");
			const controller = new AbortController();
			const cancellation = bridgeAbortSignal(controller.signal);
			const subscribe = cancellation.subscribe;
			let disposed = false;
			cancellation.subscribe = (abort) => {
				const unsubscribe = subscribe(abort);
				return () => {
					unsubscribe?.();
					disposed = true;
				};
			};

			const wrapper = window.electronAPI.YTDlpWrap.new(node);
			const child = wrapper.exec(
				["-e", 'console.log("ready"); setTimeout(() => process.exit(99), 6000)'],
				{ cwd },
				cancellation,
			);
			return new Promise((resolve) => {
				child.once("error", ({ name, code }) => {
					queueMicrotask(() => resolve({ name, code, disposed }));
				});
				child.once("close", (code) => resolve({ exitCode: code }));
				child.ytDlpProcess.stdout.on("data", () => controller.abort());
			});
		}, { node: process.execPath, cwd: process.cwd() });

		expect(result).toEqual({ name: "AbortError", code: "ABORT_ERR", disposed: true });
	} finally {
		await app.close();
	}
});

test("yt-dlp preload handles a cancellation before spawning", async () => {
	const { app, page } = await launchApp();
	try {
		const result = await page.evaluate(async ({ node, cwd }) => {
			const { bridgeAbortSignal } = await import("../src/utils.js");
			const controller = new AbortController();
			controller.abort();
			const cancellation = bridgeAbortSignal(controller.signal);
			const wrapper = window.electronAPI.YTDlpWrap.new(node);
			const args = ["-e", 'console.log("unexpected spawn")'];
			const child = wrapper.exec(args, { cwd }, cancellation);
			const eventError = new Promise((resolve) => {
				child.once("error", ({ name, code }) => resolve({ name, code }));
				child.once("close", (code) => resolve({ exitCode: code }));
			});
			const promiseError = await wrapper.execPromise(args, { cwd }, cancellation).then(
				() => ({ spawned: true }),
				({ name, code }) => ({ name, code }),
			);
			return { pid: child.ytDlpProcess.pid ?? null, eventError: await eventError, promiseError };
		}, { node: process.execPath, cwd: process.cwd() });

		const aborted = { name: "AbortError", code: "ABORT_ERR" };
		expect(result).toEqual({ pid: null, eventError: aborted, promiseError: aborted });
	} finally {
		await app.close();
	}
});
