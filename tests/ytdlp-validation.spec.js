import { EventEmitter } from "node:events";
import { test, expect } from "@playwright/test";
import { getYtDlpVersion, selectCustomYtDlp } from "../src/utils.js";

test.describe("yt-dlp executable validation", () => {
	let child;
	let storedValues;
	let executablePath;

	test.beforeEach(() => {
		child = Object.assign(new EventEmitter(), { stdout: new EventEmitter() });
		storedValues = new Map();
		globalThis.localStorage = { setItem: (key, value) => storedValues.set(key, value) };
		executablePath = "/custom tools/yt-dlp";
		globalThis.window = {
			electronAPI: {
				ipcRenderer: { invoke: async () => executablePath },
				spawn: (file, args, options) => {
					expect(file).toBe(executablePath);
					expect(args).toEqual(["--ignore-config", "--version"]);
					expect(options.timeout).toBe(3500);
					return child;
				},
			},
		};
	});

	test.afterEach(() => {
		delete globalThis.window;
		delete globalThis.localStorage;
	});

	test("keeps the selected path pending until the version probe exits", async () => {
		const selection = selectCustomYtDlp(() => { throw new Error("Unexpected invalid selection"); });
		await new Promise(setImmediate);
		child.stdout.emit("data", "2026.");
		child.stdout.emit("data", "12.13\n");
		expect(storedValues.size).toBe(0);

		child.emit("close", 0);
		expect(await selection).toBe(executablePath);
		expect(storedValues.get("ytdlpCustomPath")).toBe(executablePath);
		expect(storedValues.get("ytdlpSource")).toBe("custom");
	});

	test("rejects version output when the probe exits unsuccessfully", async () => {
		const version = getYtDlpVersion(executablePath);
		child.stdout.emit("data", "2026.12.13\n");
		child.emit("close", null);
		expect(await version).toBe("");
	});
});
