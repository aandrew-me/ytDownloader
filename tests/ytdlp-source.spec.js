const { test, expect } = require("@playwright/test");
const { posix, win32 } = require("node:path");

let resolver;
test.beforeAll(async () => {
	resolver = await import("../src/ytdlp-source.js");
});

function resolveFor(platform, source, options = {}) {
	const exists = new Set(options.files || []);
	const paths = platform === "win32" ? win32 : posix;
	const home = platform === "win32" ? "C:\\Users\\Test" : "/home/test";
	const managedPath = resolver.getManagedYtDlpPath(paths.join, home, platform);
	return resolver.resolveYtDlpSelection({
		platform, source, managedPath,
		overridePath: options.overridePath,
		customPath: options.customPath,
		existsSync: (path) => exists.has(path),
		execFileSync: () => {
			if (options.pathResult) return options.pathResult;
			throw new Error("not on PATH");
		},
	});
}

for (const platform of ["darwin", "win32", "linux"]) {
	test(`${platform}: system, app-managed, and custom selections resolve separately`, () => {
		const system = platform === "win32" ? "C:\\Tools\\yt-dlp.exe" : "/opt/bin/yt-dlp";
		const custom = platform === "win32" ? "C:\\Custom Tools\\yt-dlp.exe" : "/custom tools/yt-dlp";
		const files = [system, custom, "/opt/homebrew/bin/yt-dlp"];
		const systemOptions = { files, pathResult: `${system}\r\n/other/yt-dlp\r\n` };
		const app = resolveFor(platform, "bundled", systemOptions);
		expect(app.source).toBe("bundled");
		expect(app.path).toMatch(/[\\/]\.ytDownloader[\\/]ytdlp(?:\.exe)?$/);
		expect(resolver.getYtDlpUpdateArgs(app, "stable")).toEqual(["--update-to", "stable"]);
		const external = resolveFor(platform, "system", systemOptions);
		expect(external).toEqual({ source: "system", path: system });
		expect(resolver.getYtDlpUpdateArgs(external, "stable")).toBeNull();
		const picked = resolveFor(platform, "custom", { files, customPath: custom });
		expect(picked).toEqual({ source: "custom", path: custom });
		expect(resolver.getYtDlpUpdateArgs(picked, "stable")).toBeNull();
	});

	test(`${platform}: missing explicit sources never silently fall back`, () => {
		expect(() => resolveFor(platform, "system")).toThrow("System yt-dlp was not found");
		expect(() => resolveFor(platform, "custom", { customPath: "/missing", files: ["/opt/homebrew/bin/yt-dlp"] }))
			.toThrow("Custom yt-dlp was not found");
		expect(() => resolveFor(platform, "bundled", { overridePath: "/missing" }))
			.toThrow("YTDOWNLOADER_YTDLP_PATH");
	});
}

test("a standalone override takes precedence without invoking any updater", () => {
	const path = "/home/test/.ytDownloader/separately-managed";
	const selected = resolveFor("darwin", "system", { files: [path, "/usr/local/bin/yt-dlp"], overridePath: path });
	expect(selected).toEqual({ source: "override", path });
	expect(resolver.getYtDlpUpdateArgs(selected, "nightly")).toBeNull();
});

test("macOS system mode can find either Homebrew prefix when launched without shell PATH", () => {
	for (const path of ["/opt/homebrew/bin/yt-dlp", "/usr/local/bin/yt-dlp"]) {
		const selection = resolveFor("darwin", undefined, { files: [path] });
		expect(selection).toEqual({ source: "system", path });
		expect(resolver.getYtDlpUpdateArgs(selection, "nightly")).toBeNull();
	}
	expect(resolveFor("linux", undefined).source).toBe("bundled");
	expect(resolveFor("win32", undefined).source).toBe("bundled");
});

test("saved legacy channels remain supported independently of source", () => {
	expect(resolver.getYtDlpChannel(undefined, "stable")).toBe("stable");
	expect(resolver.getYtDlpChannel("master", "stable")).toBe("master");
	expect(resolver.getYtDlpChannel("unknown", "system")).toBe("nightly");
});
