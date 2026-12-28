const { test, expect } = require("@playwright/test");
const fs = require("node:fs");
const { join } = require("node:path");
const { tmpdir } = require("node:os");
const { launchApp } = require("./helpers/electronApp");
const { createImportedCookies } = require("../src/imported-cookies.cjs");

const sample = "# Netscape HTTP Cookie File\n.example.org\tTRUE\t/\tTRUE\t0\ttest\tsynthetic-secret";

for (const source of ["blocks", "combined", "disk"]) {
	test("migrates imported cookies from " + source + " and reopens encrypted storage", async () => {
		const dir = fs.mkdtempSync(join(tmpdir(), "yt-import-"));
		const legacy = join(dir, "cookies.txt");
		const encrypted = join(dir, "imported-cookies.enc");
		const settings = {};
		if (source === "disk") fs.writeFileSync(legacy, sample);
		else settings.netscapeCookies = sample;
		if (source === "blocks") settings.netscapeCookieBlocks = JSON.stringify([{ content: sample }, "# second"]);
		for (const prefs of [settings, {}]) {
			const { app, page } = await launchApp(prefs, undefined, null, { userDataDir: dir });
			try {
				const items = await page.evaluate(async () => (await import("../src/browser.js")).readImports());
				expect(items).toEqual(source === "blocks" ? [sample, "# second"] : [sample]);
				expect(await page.evaluate(() => [localStorage.netscapeCookies, localStorage.netscapeCookieBlocks])).toEqual([undefined, undefined]);
				expect(fs.existsSync(legacy)).toBe(false);
				expect(fs.readFileSync(encrypted).includes("synthetic-secret")).toBe(false);
				const file = await page.evaluate(async () => {
					const { browserRunner } = await import("../src/browser.js");
					const runner = await browserRunner({ exec: args => ({
						on(event, callback) {
							if (event === "close") window.finishCookieTest = callback;
						},
						file: args[1],
					}) }, "https://example.org", "file");
					return runner.exec([]).file;
				});
				expect(fs.readFileSync(file, "utf8")).toContain(sample);
				await page.evaluate(() => window.finishCookieTest());
				await expect.poll(() => fs.existsSync(file)).toBe(false);
			} finally {
				await app.close();
			}
		}
	});
}

test("downloads can read encrypted imports before renderer initialization", async ({}, testInfo) => {
	const dir = testInfo.outputDir;
	fs.mkdirSync(dir, { recursive: true });
	fs.writeFileSync(join(dir, "imported-cookies.enc"), "encrypted");
	const store = createImportedCookies(dir, {
		decryptStringAsync: async () => ({ result: JSON.stringify([sample]) }),
	});
	expect(await store.readForDownload()).toEqual([sample]);
});

test("early downloads leave legacy migration to the renderer", async ({}, testInfo) => {
	const dir = testInfo.outputDir;
	fs.mkdirSync(dir, { recursive: true });
	const store = createImportedCookies(dir, { isAsyncEncryptionAvailable: async () => false });
	expect(await store.readForDownload()).toEqual([]);
	fs.writeFileSync(join(dir, "cookies.txt"), sample);
	expect(await store.readForDownload()).toEqual([sample]);
	await store.initialize({ combined: "newer" });
	expect(await store.readForDownload()).toEqual(["newer"]);
});

test("failed verification keeps the old file and edits stay in memory", async () => {
	const dir = fs.mkdtempSync(join(tmpdir(), "yt-import-"));
	const legacy = join(dir, "cookies.txt");
	fs.writeFileSync(legacy, sample);
	const store = createImportedCookies(dir, {
		isAsyncEncryptionAvailable: async () => true,
		getSelectedStorageBackend: () => "gnome_libsecret",
		encryptStringAsync: async () => Buffer.from("fake"),
		decryptStringAsync: async () => ({ result: "invalid" }),
	});
	expect(await store.initialize({})).toEqual({ temporary: true });
	await store.write(["edit"]);
	expect(await store.read()).toEqual(["edit"]);
	expect(fs.readFileSync(legacy, "utf8")).toBe(sample);
	expect(fs.readdirSync(dir)).toEqual(["cookies.txt"]);
	await store.write([]);
	expect(fs.existsSync(legacy)).toBe(false);
});

test("unavailable secure storage never writes new imports to disk", async () => {
	const dir = fs.mkdtempSync(join(tmpdir(), "yt-import-"));
	const store = createImportedCookies(dir, { isAsyncEncryptionAvailable: async () => false });
	await store.initialize({});
	expect(await store.write([sample])).toEqual({ temporary: true });
	expect(await store.read()).toEqual([sample]);
	expect(fs.readdirSync(dir)).toEqual([]);
});

test("an unreadable encrypted store rejects replacement but allows an explicit clear", async () => {
	const dir = fs.mkdtempSync(join(tmpdir(), "yt-import-"));
	const file = join(dir, "imported-cookies.enc");
	const legacy = join(dir, "cookies.txt");
	fs.writeFileSync(file, "unreadable");
	fs.writeFileSync(legacy, sample);
	const store = createImportedCookies(dir, {
		decryptStringAsync: async () => { throw new Error("locked"); },
	});
	await expect(store.initialize({})).rejects.toThrow("locked");
	expect(await store.readForDownload()).toEqual([]);
	await expect(store.read()).rejects.toThrow("unavailable");
	await expect(store.write(["", "replacement"])).rejects.toThrow("unavailable");
	expect(fs.readFileSync(file, "utf8")).toBe("unreadable");
	expect(fs.readFileSync(legacy, "utf8")).toBe(sample);
	await store.write([]);
	expect(fs.existsSync(legacy)).toBe(false);
	expect(fs.existsSync(file)).toBe(false);
	expect(await store.read()).toEqual([]);
});
