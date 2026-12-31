const { test, expect, _electron } = require("@playwright/test");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const { join, resolve, dirname } = require("node:path");
const { version } = require("../package.json");

const win = process.platform === "win32";
const mac = process.platform === "darwin";
const run = (cmd, ...args) => execFileSync(cmd, args, {
	encoding: "utf8", timeout: 60_000, windowsHide: true,
}).trim();

function checkArchitecture(file) {
	const arch = process.arch;
	if (mac) {
		run("lipo", file, "-verify_arch", arch === "x64" ? "x86_64" : "arm64");
	} else if (win) {
		const fd = fs.openSync(file, "r");
		try {
			const header = Buffer.alloc(64);
			fs.readSync(fd, header, 0, 64, 0);
			expect(header.toString("ascii", 0, 2), file).toBe("MZ");
			fs.readSync(fd, header, 0, 6, header.readUInt32LE(60));
			expect(header.readUInt32LE(0), file).toBe(0x4550);
			expect(header.readUInt16LE(4), file).toBe({ x64: 0x8664, arm64: 0xaa64 }[arch]);
		} finally {
			fs.closeSync(fd);
		}
	} else {
		expect(run("readelf", "-h", file), file).toMatch(arch === "x64" ? /X86-64/i : /AArch64/i);
	}
}

function extractPackage(root) {
	const dir = resolve(process.env.PACKAGE_DIR || "release");
	let name = process.env.PACKAGE_ZIP;
	if (!name) {
		const archives = fs.readdirSync(dir).filter(file => /^YTDownloader_.*\.zip$/.test(file));
		expect(archives, "Build one native ZIP or set PACKAGE_ZIP in " + dir).toHaveLength(1);
		[name] = archives;
	}
	const archive = join(dir, name);
	expect(fs.existsSync(archive), "Missing packaged application: " + archive).toBe(true);
	if (mac) run("ditto", "-x", "-k", archive, root);
	else if (win) {
		// Git for Windows can put GNU tar ahead of Windows' ZIP-capable tar,
		// which treats an absolute path such as D:\... as a remote archive.
		// Use the Windows ZIP extractor with literal paths instead.
		const powershell = join(process.env.SystemRoot, "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
		console.log("Extracting packaged ZIP with " + powershell);
		execFileSync(powershell, [
			"-NoLogo", "-NoProfile", "-NonInteractive", "-Command",
			"$ProgressPreference = 'SilentlyContinue'; Expand-Archive -LiteralPath $env:YTD_PACKAGE_ARCHIVE -DestinationPath $env:YTD_PACKAGE_ROOT -ErrorAction Stop",
		], {
			encoding: "utf8", timeout: 180_000, windowsHide: true,
			env: { ...process.env, YTD_PACKAGE_ARCHIVE: archive, YTD_PACKAGE_ROOT: root },
		});
	} else run("unzip", "-q", archive, "-d", root);
	return join(root, mac ? "YTDownloader.app/Contents/MacOS/YTDownloader" : win ? "YTDownloader.exe" : "ytdownloader");
}

function verifyMedia(probe, file) {
	const { streams, format } = JSON.parse(run(probe, "-v", "error", "-show_streams", "-show_format", "-of", "json", file));
	expect(streams.map(s => s.codec_type)).toEqual(expect.arrayContaining(["video", "audio"]));
	expect(streams.find(s => s.codec_type === "video")).toMatchObject({ width: 320, height: 180 });
	expect(Number(format.duration)).toBeCloseTo(3, 0);
}

test("native release ZIP downloads and compresses controlled media", async () => {
	const root = fs.mkdtempSync(join(fs.realpathSync(os.tmpdir()), "ytd-package-"));
	const profile = join(root, "profile");
	const downloads = join(root, "Vídeos 日本語");
	const sample = fs.readFileSync(join(__dirname, "fixtures/sample.mp4"));
	let stall = false;
	const pending = new Set();
	const server = http.createServer((req, res) => {
		const start = Number(req.headers.range?.match(/^bytes=(\d+)-$/)?.[1] || 0);
		const headers = { "Content-Type": "video/mp4", "Content-Length": sample.length - start, "Accept-Ranges": "bytes" };
		if (start) headers["Content-Range"] = `bytes ${start}-${sample.length - 1}/${sample.length}`;
		res.writeHead(start ? 206 : 200, headers);
		if (stall && req.method === "GET") {
			pending.add(res);
			res.on("close", () => pending.delete(res));
			res.write(sample.subarray(0, 65536));
		} else res.end(sample.subarray(start));
	});
	let app;
	try {
		fs.mkdirSync(downloads);
		await new Promise((ok, fail) => server.once("error", fail).listen(0, "127.0.0.1", ok));
		const url = "http://127.0.0.1:" + server.address().port;
		const executablePath = extractPackage(root);
		const resources = join(dirname(executablePath), mac ? "../Resources" : "resources");
		const bin = join(resources, "app/ffmpeg/bin");
		const ffmpeg = join(bin, win ? "ffmpeg.exe" : "ffmpeg");
		const probe = join(bin, win ? "ffprobe.exe" : "ffprobe");
		const ytdlp = mac ? join(run("brew", "--prefix"), "bin/yt-dlp")
			: run(win ? "where.exe" : "which", "yt-dlp").split(/\r?\n/)[0];
		await test.step("verify native executables and codecs", async () => {
			const host = os.machine().replace("x86_64", "x64").replace("aarch64", "arm64");
			expect(process.arch).toBe(host);
			if (process.env.PACKAGE_ARCH) expect(host).toBe(process.env.PACKAGE_ARCH);
			for (const file of [executablePath, ffmpeg, probe]) checkArchitecture(file);
			run(ffmpeg, "-version");
			run(probe, "-version");
		});

		const managed = join(root, ".ytDownloader", win ? "ytdlp.exe" : "ytdlp");
		const custom = join(root, "Custom tools", win ? "yt-dlp.exe" : "yt-dlp");
		for (const file of [managed, custom]) {
			fs.mkdirSync(dirname(file));
			if (win) fs.copyFileSync(ytdlp, file);
			else fs.symlinkSync(ytdlp, file);
		}

		async function launch(expectedPath) {
			const env = {
				...process.env, HOME: root, USERPROFILE: root, XDG_CONFIG_HOME: root,
				TEMP: root, TMP: root, TMPDIR: root,
				YTDOWNLOADER_TEST: "true", YTDOWNLOADER_AUTO_UPDATES: "0", NO_PROXY: "127.0.0.1",
			};
			delete env.ELECTRON_RUN_AS_NODE;
			delete env.YTDOWNLOADER_FFMPEG_PATH;
			delete env.YTDOWNLOADER_YTDLP_PATH;
			app = await _electron.launch({
				executablePath, env, cwd: root,
				args: ["--user-data-dir=" + profile, "--disable-gpu", ...(process.platform === "linux" ? ["--no-sandbox"] : [])],
			});
			expect(await app.evaluate(({ app }) => [app.isPackaged, app.getVersion(), app.getPath("userData"), process.arch]))
				.toEqual([true, version, profile, process.arch]);
			const page = await app.firstWindow();
			page.on("pageerror", error => console.error(error));
			page.on("console", msg => {
				if (msg.type() === "error" || (msg.type() === "warning" && msg.text().startsWith("yt-dlp version probe failed"))) {
					console.error(msg.text());
				}
			});
			await expect(page.locator("#pasteUrl")).toBeVisible();
			await expect.poll(() => page.evaluate(() => [window.app?.state.ytDlpPath, window.app?.state.ffmpegPath]))
				.toEqual([expectedPath, bin]);
			return page;
		}

		await test.step("check first launch and save preferences", async () => {
			const page = await launch(mac ? ytdlp : managed);
			if (mac) expect(await page.evaluate(() => window.app._findYtDlpBrew(window.app.state.ytDlpPath)))
				.toBe(join(dirname(ytdlp), "brew"));
			// Supply only the OS file chooser results. Keep validation and IPC real.
			await app.evaluate(({ dialog, app }, { root, downloads, custom }) => {
				app.setPath("downloads", root);
				dialog.showOpenDialog = async (_, options) => ({
					canceled: false, filePaths: [options.properties.includes("openDirectory") ? downloads : custom],
				});
			}, { root, downloads, custom });
			await page.click("#preferenceWin");
			await expect(page.locator("#view-preferences")).toHaveClass(/active/);
			await page.click("#selectLocationPref");
			await expect(page.locator("#homePathDisplay")).toHaveAttribute("title", downloads);
			await page.click('button[data-tab="dependencies"]');
			await expect(page.locator("#depFfmpegPath")).toContainText(bin);
			await page.click("#depYtdlpBrowse");
			await expect(page.locator("#depYtdlpSource")).toHaveValue("custom");
			await expect(page.locator("#depYtdlpPath")).toHaveText(custom);
			await expect.poll(() => page.evaluate(() => window.app.state.ytDlpPath)).toBe(custom);
			await page.selectOption("#depYtdlpSource", "system");
			await expect(page.locator("#depYtdlpPath")).toHaveText(ytdlp);
			await expect.poll(() => page.evaluate(() => window.app.state.ytDlpPath)).toBe(ytdlp);
			await app.close();
			app = null;
		});
		const page = await launch(ytdlp);
		await expect(page.locator("#homePathDisplay")).toHaveAttribute("title", downloads);
		expect(await page.evaluate(() => localStorage.getItem("ytdlpSource"))).toBe("system");

		async function preview() {
			await page.evaluate(link => window.app.getInfo(link), url + "/sample.mp4");
			await expect(page.locator("#videoDownload")).toBeVisible();
		}
		await test.step("cancel a live transfer and check the connection closes", async () => {
			await preview();
			stall = true;
			await page.click("#videoDownload");
			await expect.poll(() => pending.size).toBeGreaterThan(0);
			await page.click(".itemClose");
			await expect.poll(() => pending.size).toBe(0);
			await expect.poll(() => page.evaluate(() => window.app.state.currentDownloads)).toBe(0);
			expect(fs.readdirSync(downloads).some(name => name.endsWith(".mp4"))).toBe(false);
			stall = false;
		});
		const videos = () => fs.readdirSync(downloads).filter(name => name.endsWith(".mp4"));
		await test.step("retry the same download using real yt-dlp", async () => {
			await preview();
			await page.click("#videoDownload");
			await expect.poll(videos).toHaveLength(1);
			await expect.poll(() => page.evaluate(() => window.app.state.currentDownloads)).toBe(0);
			expect(fs.readdirSync(downloads).filter(name => name.endsWith(".part"))).toEqual([]);
		});
		const input = join(downloads, videos()[0]);
		verifyMedia(probe, input);
		run(ffmpeg, "-v", "error", "-xerror", "-i", input, "-f", "null", "-");
		const original = fs.readFileSync(input);
		await test.step("compress with packaged FFmpeg and inspect both streams", async () => {
			await page.click("#compressorWin");
			await expect(page.locator("#choose-videos")).toHaveText("Choose files");
			await page.setInputFiles("#fileInput", input);
			await page.click('button[data-quality="small"]');
			await page.click("#compress-btn");
			await expect(page.locator(".status-item.success")).toBeVisible();
			expect(videos()).toHaveLength(2);
			const output = join(downloads, videos().find(name => join(downloads, name) !== input));
			verifyMedia(probe, output);
			run(ffmpeg, "-v", "error", "-xerror", "-i", output, "-f", "null", "-");
			expect(fs.statSync(output).size).toBeLessThan(original.length);
			expect(fs.readFileSync(input).equals(original)).toBe(true);
		});
	} finally {
		server.close();
		server.closeAllConnections();
		try {
			await app?.close();
		} finally {
			fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 });
		}
	}
});
