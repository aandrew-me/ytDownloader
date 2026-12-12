const { test, expect } = require("@playwright/test");
const { posix, win32 } = require("node:path");

let getYtDlpUpdateCommand;
test.beforeAll(async () => {
	({ getYtDlpUpdateCommand } = await import("../src/ytdlp-update.js"));
});

function plan(executablePath, options = {}) {
	return getYtDlpUpdateCommand({
		executablePath,
		homebrewSelected: options.homebrewSelected ?? false,
		managedDir: options.managedDir ?? "/home/test/.ytDownloader",
		join: options.join ?? posix.join,
		existsSync: (file) => (options.files ?? []).includes(file),
		releaseChannel: "stable",
	});
}

test("Homebrew updates use the same installation as the selected binary", () => {
	const files = ["/opt/homebrew/bin/brew", "/usr/local/bin/brew"];
	for (const brew of files) {
		const path = brew.replace(/brew$/, "yt-dlp");
		expect(plan(path, { homebrewSelected: true, files })).toEqual({
			file: brew, args: ["upgrade", "yt-dlp"], homebrew: true,
		});
	}
});

test("a missing matching brew never updates the other Homebrew installation", () => {
	expect(plan("/usr/local/bin/yt-dlp", {
		homebrewSelected: true, files: ["/opt/homebrew/bin/brew"],
	})).toBeNull();
});

test("an externally selected binary never triggers an unrelated update", () => {
	const files = ["/opt/homebrew/bin/brew", "/usr/local/bin/brew"];
	for (const path of ["/custom tools/yt-dlp", "/usr/local/bin/yt-dlp", "/usr/bin/yt-dlp",
		"/home/test/.ytDownloader-other/yt-dlp", "/home/test/.ytDownloader/../yt-dlp", ""]) {
		expect(plan(path, { files })).toBeNull();
	}
});

test("app-managed copies still self-update on Unix and Windows", () => {
	const unixPath = "/home/test/.ytDownloader/ytdlp";
	expect(plan(unixPath)).toEqual({ file: unixPath, args: ["--update-to", "stable"], homebrew: false });
	const managedDir = "C:\\Users\\Test\\.ytDownloader";
	const winPath = win32.join(managedDir, "ytdlp.exe");
	expect(plan(winPath, { managedDir, join: win32.join })).toEqual({
		file: winPath, args: ["--update-to", "stable"], homebrew: false,
	});
	expect(plan("C:\\Tools\\yt-dlp.exe", { managedDir, join: win32.join })).toBeNull();
});
