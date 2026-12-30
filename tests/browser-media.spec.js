const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

function generateMedia(dir, bin) {
	const ffmpeg = path.join(bin, "ffmpeg");
	const run = (...args) => execFileSync(ffmpeg, ["-loglevel", "error", ...args], { cwd: dir });
	fs.writeFileSync(path.join(dir, "frames.yuv"), Buffer.alloc(160 * 90 * 3 / 2 * 20, 128));
	fs.writeFileSync(path.join(dir, "silence.pcm"), Buffer.alloc(44100 * 4));
	run("-f", "rawvideo", "-s", "160x90", "-r", "10", "-i", "frames.yuv", "-f", "s16le", "-ar", "44100", "-i", "silence.pcm",
		"-t", "2", "-c:v", "libx264", "-g", "10", "-c:a", "aac", "clip.mp4");
	run("-i", "clip.mp4", "-c:v", "libvpx", "-c:a", "libopus", "clip.webm");
	run("-i", "clip.mp4", "-c", "copy", "-f", "dash", "-seg_duration", "1", "video.mpd");
	run("-i", "clip.mp4", "-c", "copy", "-f", "hls", "-hls_time", "1", "video.m3u8");
}

const { test, expect } = require("@playwright/test");
const { createServer } = require("node:http");
const { launchApp } = require("./helpers/electronApp");
const { variants, resolveTracks } = require("../src/media-manifest.cjs");
const { classify } = require("../src/browser-media.cjs");

test("media classification and VOD boundaries", async () => {
	const url = "https://example.test/stream";
	expect(classify(url, "application/dash+xml")).toBe("dash");
	expect(classify(url + ".m4s", "video/mp4")).toBeUndefined();
	expect(classify(url + ".m3u8?secret=1", "")).toBe("hls");
	const [live] = variants("hls", "#EXTM3U\n#EXTINF:3,\na.ts\n", url);
	await expect(resolveTracks(live, 0)).rejects.toThrow("errorFormat");
	expect(() => variants("dash", '<MPD type="dynamic"><Period/></MPD>', url)).toThrow();
	expect(() => variants("hls", '#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,URI="key"\n', url)).toThrow();
	const [file] = variants("hls", "#EXTM3U\n#EXT-X-MAP:URI=\"init.mp4\"\n#EXTINF:2,\n#EXT-X-BYTERANGE:50@8\na.mp4\n#EXT-X-ENDLIST\n", url);
	const [parts] = await resolveTracks(file, 0);
	expect(parts[1].range).toEqual({ offset: 8, length: 50 });
});

test("Browser fallback and manual downloads save real MP4, HLS and DASH files", async ({}, info) => {
	test.setTimeout(90000);
	const bin = path.resolve("ffmpeg/bin");
	const suffix = process.platform === "win32" ? ".exe" : "";
	test.skip(!fs.existsSync(path.join(bin, "ffmpeg" + suffix)), "Requires bundled FFmpeg");
	const dir = info.outputPath("media");
	const out = path.join(dir, "downloads");
	fs.mkdirSync(out, { recursive: true });
	generateMedia(dir, bin);
	fs.writeFileSync(path.join(dir, "master.m3u8"), [
		"#EXTM3U",
		'#EXT-X-STREAM-INF:BANDWIDTH=200000,RESOLUTION=160x90',
		"video.m3u8?signature=secret",
		'#EXT-X-STREAM-INF:BANDWIDTH=400000,RESOLUTION=320x180',
		"video.m3u8?high=1",
	].join("\n") + "\n");
	const files = fs.readdirSync(dir).filter(name => /\.(mp4|webm|ts|m3u8|mpd|m4s)$/.test(name));
	const requests = [];
	let slow = false;
	const server = createServer((req, res) => {
		const name = req.url.slice(1).split("?")[0];
		if (files.includes(name)) {
			requests.push([name, req.headers.cookie]);
			if (name !== "clip.webm" && req.headers.referer !== base + "/watch") {
				return res.writeHead(403).end();
			}
			const mime = { webm: "video/webm", mp4: "video/mp4", mpd: "application/dash+xml", m3u8: "application/vnd.apple.mpegurl" };
			res.setHeader("Content-Type", mime[name.split(".").pop()] || "application/octet-stream");
			if (slow && name === "clip.mp4") {
				res.write(Buffer.alloc(1024));
				return;
			}
			res.end(fs.readFileSync(path.join(dir, name)));
		} else {
			res.setHeader("Content-Type", "text/html");
			res.setHeader("Set-Cookie", "login=ok; Path=/; HttpOnly");
			res.end("<title>Sample</title>" + (name === "watch" ?
				"<script>for(const f of ['clip.mp4','master.m3u8','video.m3u8','video.mpd'])fetch('/'+f+'?signature=secret')</script>" : name === "webm" ? "<video preload=auto src=\"/clip.webm\" title=\"Preview\"></video>" : ""));
		}
	});
	await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
	const base = "http://127.0.0.1:" + server.address().port;
	const original = process.env.PATH;
	process.env.PATH = bin + path.delimiter + original;
	const { app, page } = await launchApp({ downloadPath: out, language: "en" })
		.finally(() => { process.env.PATH = original; });
	try {
		const fallback = await page.evaluate(async () => {
			const { shouldOfferMedia } = await import("../src/media.js");
			const { explainError } = await import("../src/errors.js");
			const cases = ["Unsupported URL", "Unable to extract video", "No video formats found",
				"HTTP Error 403", "DRM-protected", "disk full", "ffmpeg not found", "incomplete read"];
			const keys = cases.map(message => explainError(new Error("ERROR: " + message)).key);
			return [...keys.map(key => shouldOfferMedia({ playing: true }, key)),
				shouldOfferMedia({ playing: false }, keys[3]), shouldOfferMedia(null, keys[0])];
		});
		expect(fallback).toEqual([true, true, true, true, false, false, false, false, false, false]);
		await page.evaluate(() => { window.__mockMetadataError = "ERROR: Unsupported URL"; });
		await page.click("#browserWin");
		async function visit(route) {
			await page.fill("#browserAddress", base + route);
			await page.press("#browserAddress", "Enter");
			await expect(page.locator("#browserDownload")).toBeEnabled();
		}
		await visit("/empty");
		await page.click("#browserDownload");
		await expect(page.locator("#browserMessage")).toContainText("Play the video");
		await visit("/watch");
		await expect(page.locator("#mediaCount")).toHaveText("4");
		await page.uncheck("#browserCookies");
		requests.length = 0;
		await page.evaluate(() => {
			window.notificationCount = 0;
			window.Notification = class { constructor() { window.notificationCount++; } };
		});
		for (const [index, format] of ["Video", "HLS", "DASH"].entries()) {
			if (index === 1) {
				await page.evaluate(() => window.app._showError("", "", "errorInvalidLink"));
				await expect(page.locator("#homeError .error-notice")).toBeVisible();
			}
			if (index) await page.click("#browserWin");
			if (index === 2) await page.check("#browserCookies");
			await page.click(index ? "#browserMedia" : "#browserDownload");
			const rows = page.locator("#mediaList article");
			await expect(rows).toHaveCount(3);
			await expect(page.locator("#mediaList")).not.toContainText("secret");
			const row = rows.filter({ hasText: index ? format : /Video|MP4/i });
			if (index === 1) {
				await expect(page.locator("#mediaHint")).toBeVisible();
				const quality = row.locator("select").first();
				await expect(quality).toBeVisible();
				await expect(quality.locator("option:checked")).toContainText("90p");
			}
			await row.locator("button.greenBtn").click();
			await expect(page.locator("#homeError")).toBeEmpty();
			const file = path.join(out, "Sample" + (index ? " (" + index + ")" : "") + ".mp4");
			await expect.poll(() => fs.existsSync(file), { timeout: 10000 }).toBe(true);
			await expect(page.locator(".item .cmdMetaBtn")).toHaveCount(0);
			const streams = execFileSync(path.join(bin, "ffprobe"), ["-v", "error", "-show_entries", "stream=codec_type", file]).toString();
			expect(streams).toContain("codec_type=audio");
			expect(streams).toContain("codec_type=video");
			if (!index) expect(fs.readFileSync(file).equals(fs.readFileSync(path.join(dir, "clip.mp4")))).toBe(true);
			if (index === 1) expect(requests.some(([, cookie]) => cookie)).toBe(false);
		}
		const history = () => page.evaluate(() => window.electronAPI.ipcRenderer.invoke("get-download-history"));
		await expect.poll(history).toHaveLength(3);
		expect(await page.evaluate(() => window.notificationCount)).toBe(0);
		expect((await history()).every(item => item.url === base + "/watch")).toBe(true);
		expect(requests.some(([name, cookie]) => name.endsWith(".m4s") && cookie === "login=ok")).toBe(true);
		await page.click("#browserWin");
		await page.click("#browserMedia");
		slow = true;
		await page.locator("#mediaList article").filter({ hasText: "MP4" }).locator("button").click();
		const partial = () => fs.readdirSync(out).filter(name => name.startsWith(".yt-media-"));
		await expect.poll(partial).toHaveLength(1);
		await page.evaluate(() => localStorage.setItem("maxActiveDownloads", "1"));
		await page.click("#browserWin");
		await page.click("#browserMedia");
		await page.locator("#mediaList article").filter({ hasText: "MP4" }).locator("button").click();
		await expect.poll(() => page.evaluate(() => window.app.state.downloadQueue.length)).toBe(1);
		await page.locator('.item[id^="queue_"] .itemClose').click();
		await expect.poll(() => page.evaluate(() => window.app.state.downloadQueue.length)).toBe(0);
		await page.locator(".item:has(.itemProgressSection:visible) .itemClose").first().click();
		await expect.poll(partial).toHaveLength(0);
		expect(await history()).toHaveLength(3);
		await page.click("#browserWin");
		await visit("/other");
		await expect(page.locator("#mediaCount")).toBeEmpty();
		await visit("/webm?v=123&session%54oken=secret&authToken=secret&accessKey=secret&X-Amz-Credential=secret#/watch/a?hdnts=secret&signature=secret");
		await expect(page.locator("#mediaCount")).toHaveText("1");
		await page.click("#browserMedia");
		await expect(page.locator("#mediaList")).toContainText("Preview");
		await page.locator("#mediaList article button").click();
		const webm = path.join(out, "Preview.webm");
		await expect.poll(() => fs.existsSync(webm), { timeout: 10000 }).toBe(true);
		await expect.poll(async () => (await history()).some(item => item.url === base + "/webm?v=123#/watch/a")).toBe(true);
		expect(fs.readFileSync(webm).equals(fs.readFileSync(path.join(dir, "clip.webm")))).toBe(true);
		await page.click("#browserWin");
		const changeHash = hash => app.evaluate(({ webContents }, { base, hash }) => webContents.getAllWebContents()
			.find(w => w.getURL().startsWith(base)).executeJavaScript("location.hash = " + JSON.stringify(hash)), { base, hash });
		await changeHash("#/watch/b");
		await expect(page.locator("#mediaCount")).toBeEmpty();
		await visit("/watch");
		await expect(page.locator("#mediaCount")).toHaveText("4");
		await changeHash("#t=30");
		await expect(page.locator("#browserAddress")).toHaveValue(base + "/watch#t=30");
		await expect(page.locator("#mediaCount")).toHaveText("4");
		await page.click("#browserMedia");
		await page.locator("#mediaList article").filter({ hasText: "MP4" }).locator("button").click();
		await expect.poll(partial).toHaveLength(1);
		await page.evaluate(() => window.electronAPI.ipcRenderer.invoke("browser", "suspend"));
		expect(partial()).toHaveLength(1);
		await page.reload();
		await expect.poll(partial).toHaveLength(0);
	} finally {
		await app.close();
		server.closeAllConnections();
		server.close();
	}
});

test("HLS quality and language selection resolves only the chosen playlists", async () => {
	const url = "https://example.test/streams/master.m3u8";
	const list = variants("hls", [
		"#EXTM3U",
		'#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio",NAME="Spanish",LANGUAGE="es",URI="es.m3u8"',
		'#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio",NAME="English",LANGUAGE="en",DEFAULT=YES,URI="en.m3u8"',
		'#EXT-X-STREAM-INF:BANDWIDTH=200000,RESOLUTION=640x360,AUDIO="audio"',
		"small.m3u8",
		'#EXT-X-STREAM-INF:BANDWIDTH=800000,RESOLUTION=1280x720,AUDIO="audio"',
		"large.m3u8",
	].join("\n") + "\n", url);
	expect(list.map(v => v.height)).toEqual([720, 360]);
	expect(list[0].audio.map(a => a.name)).toEqual(["en", "es"]);
	const tracks = await resolveTracks(list[1], 1, async base => ({
		base, text: "#EXTM3U\n#EXTINF:2,\n" + base.replace(".m3u8", ".ts") + "\n#EXT-X-ENDLIST\n",
	}));
	expect(tracks.map(track => track[0].url)).toEqual(["https://example.test/streams/small.ts", "https://example.test/streams/es.ts"]);
});

test("stop and save keeps separate audio and drops an unfinished video segment", async ({}, info) => {
	const { transfer } = require("../src/media-transfer.cjs");
	const url = "https://example.test/master.m3u8";
	const [variant] = variants("hls", [
		"#EXTM3U",
		'#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio",NAME="en",URI="audio.m3u8"',
		'#EXT-X-STREAM-INF:BANDWIDTH=400000,AUDIO="audio"',
		"video.m3u8",
	].join("\n") + "\n", url);
	const job = {
		controller: new AbortController(), stop: new AbortController(),
		directory: info.outputPath("split"), variant, audio: 0, source: { kind: "hls" },
		attempt: { origins: new Set([new URL(url).origin]) },
		waitForPlayback: async part => part.url,
	};
	fs.mkdirSync(job.directory);
	const session = { fetch: async target => {
		const name = new URL(target).pathname.slice(1);
		if (name.endsWith(".m3u8")) {
			const prefix = name.split(".")[0];
			return new Response(`#EXTM3U\n#EXTINF:2,\n${prefix}0.ts\n#EXTINF:2,\n${prefix}1.ts\n#EXT-X-ENDLIST\n`);
		}
		if (name === "video1.ts") {
			expect(job.canSave).toBe(true);
			return new Response(new ReadableStream({
				start(controller) {
					controller.enqueue(Buffer.from("unfinished"));
					setTimeout(() => {
						job.stop.abort();
						controller.error(new Error("stopped"));
					}, 50);
				},
			}));
		}
		return new Response(name);
	} };
	const result = await transfer(session, job, () => {});
	expect(result.partial).toBe(true);
	expect(result.duration).toBe(2);
	expect(result.inputs.map(file => fs.readFileSync(file, "utf8"))).toEqual(["video0.ts", "audio0.ts"]);
});

test("segmented transfers validate redirects, credentials and byte ranges", async ({}, info) => {
	const { transfer, manifest } = require("../src/media-transfer.cjs");
	const url = "https://example.test/movie.m3u8";
	const attempt = { cookies: false, origins: new Set([new URL(url).origin]) };
	const controller = new AbortController();
	const directory = info.outputPath("ranges");
	fs.mkdirSync(directory);
	const [variant] = variants("hls", "#EXTM3U\n#EXTINF:1,\n#EXT-X-BYTERANGE:3@5\nclip.mp4\n#EXT-X-ENDLIST\n", url);
	const job = { directory, attempt, controller, variant, source: { kind: "hls" } };
	const session = { fetch: async (target, options) => {
		expect(options.credentials).toBe("omit");
		expect(options.headers.Range).toBe("bytes=5-7");
		return new Response("abc", { status: 206, headers: { "content-range": "bytes 5-7/20" } });
	} };
	const { inputs } = await transfer(session, job, () => {});
	expect(fs.readFileSync(inputs[0], "utf8")).toBe("abc");
	session.fetch = async () => Response.redirect("https://elsewhere.test/stream");
	await expect(manifest(session, attempt, url, controller.signal)).rejects.toThrow("errorFormat");
	for (const [status, key] of [[401, "errorSignIn"], [403, "errorForbidden"], [404, "errorUnavailable"], [410, "mediaExpired"]]) {
		session.fetch = async () => new Response(null, { status });
		await expect(manifest(session, attempt, url, controller.signal)).rejects.toThrow(key);
	}
});

test("Detected media hides unavailable streams with or without a working source", async () => {
	let requests = 0;
	const server = createServer((req, res) => {
		if (req.url === "/watch" || req.url === "/mixed") {
			res.setHeader("Content-Type", "text/html");
			const mixed = req.url === "/mixed";
			return res.end(`<script>fetch('/invalid.m3u8${mixed ? "?mixed" : ""}').then(r=>r.text());
				${mixed ? "fetch('/clip.mp4')" : ""}</script>`);
		}
		if (req.url === "/clip.mp4") return res.writeHead(200, { "Content-Type": "video/mp4" }).end("clip");
		if (!["/invalid.m3u8", "/invalid.m3u8?mixed"].includes(req.url)) return res.writeHead(404).end();
		requests++;
		res.setHeader("Cache-Control", "no-store");
		res.end("not a playlist");
	});
	await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
	const { app, page } = await launchApp({ language: "en" });
	try {
		await page.click("#browserWin");
		await page.fill("#browserAddress", "http://127.0.0.1:" + server.address().port + "/watch");
		await page.press("#browserAddress", "Enter");
		await expect(page.locator("#mediaCount")).toHaveText("1");
		await page.click("#browserMedia");
		await expect(page.locator("#mediaList")).toHaveText("Format unavailable");
		await expect(page.locator("#mediaList article")).toHaveCount(0);
		expect(requests).toBe(1);
		await page.click("#mediaClose");
		await page.fill("#browserAddress", "http://127.0.0.1:" + server.address().port + "/mixed");
		await page.press("#browserAddress", "Enter");
		await expect(page.locator("#mediaCount")).toHaveText("2");
		await page.click("#browserMedia");
		await expect(page.locator("#mediaList article")).toHaveCount(1);
		await expect(page.locator("#mediaList article")).toContainText("MP4");
		expect(requests).toBe(2);
	} finally {
		await app.close();
		server.close();
	}
});

test("Detected media reuses single-use HLS playlists through download", async ({}, info) => {
	const requests = [];
	const server = createServer((req, res) => {
		res.setHeader("Cache-Control", "no-store");
		if (req.url === "/watch") {
			res.setHeader("Content-Type", "text/html");
			return res.end("<script>fetch('/master.m3u8').then(r=>r.text()).then(()=>fetch('/video.m3u8')).then(r=>r.text())</script>");
		}
		const repeated = requests.includes(req.url);
		requests.push(req.url);
		if (req.url === "/part.ts") return res.writeHead(401).end();
		if (repeated) return res.writeHead(403).end();
		res.setHeader("Content-Type", "application/vnd.apple.mpegurl");
		if (req.url === "/master.m3u8") return res.end("#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=400000,RESOLUTION=1280x720\nvideo.m3u8\n");
		res.write("#EXTM3U\n");
		// The player has the complete VOD playlist before the connection closes.
		setTimeout(() => res.write("#EXTINF:2,\npart.ts\n#EXT-X-ENDLIST\n"), 200);
	});
	await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
	const { app, page } = await launchApp({ language: "en", downloadPath: info.outputPath("media") });
	try {
		await page.click("#browserWin");
		await page.fill("#browserAddress", "http://127.0.0.1:" + server.address().port + "/watch");
		await page.press("#browserAddress", "Enter");
		await expect(page.locator("#mediaCount")).toHaveText("2");
		await page.click("#browserMedia");
		await expect(page.locator("#mediaList")).toContainText("720p", { timeout: 2000 });
		await page.locator("#mediaList button.greenBtn").click();
		await expect.poll(() => requests.includes("/part.ts")).toBe(true);
		expect(requests.filter(url => url.endsWith(".m3u8"))).toEqual(["/master.m3u8", "/video.m3u8"]);
	} finally {
		await app.close();
		server.close();
	}
});

test("media picker preserves the player referrer when reloading a manifest", async () => {
	const server = createServer((req, res) => {
		if (req.url === "/watch") {
			res.setHeader("Content-Type", "text/html");
			return res.end("<script>fetch('/index.m3u8')</script>");
		}
		if (req.url !== "/index.m3u8" || req.headers.referer !== base + "/watch" ||
			req.headers["x-ytd-media-request"]) {
			return res.writeHead(403).end();
		}
		res.setHeader("Content-Type", "application/vnd.apple.mpegurl");
		res.setHeader("Cache-Control", "no-store");
		res.end("#EXTM3U\n#EXTINF:2,\npart.ts\n#EXT-X-ENDLIST\n");
	});
	await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
	const base = "http://127.0.0.1:" + server.address().port;
	const { app, page } = await launchApp({ language: "en" });
	try {
		await page.click("#browserWin");
		await page.fill("#browserAddress", base + "/watch");
		await page.press("#browserAddress", "Enter");
		await expect(page.locator("#mediaCount")).toHaveText("1");
		// In-page players often update their playhead in the address bar.
		await app.evaluate(async ({ webContents }, url) => {
			const guest = webContents.getAllWebContents().find(w => w.getURL() === url);
			await guest.executeJavaScript("location.hash = 't=30'");
		}, base + "/watch");
		await expect(page.locator("#browserAddress")).toHaveValue(base + "/watch#t=30");
		await expect(page.locator("#mediaCount")).toHaveText("1", { timeout: 1000 });
		await page.uncheck("#browserCookies");
		await page.click("#browserMedia");
		await expect(page.locator("#mediaList article")).toBeVisible();
		expect(await page.locator("#mediaList").innerText()).not.toContain("Link expired");
		await expect(page.locator("#mediaList article button.greenBtn")).toBeEnabled();
		await page.click("#mediaClose");
		await app.evaluate(async ({ webContents }, base) => {
			const guest = webContents.getAllWebContents().find(w => w.getURL().startsWith(base));
			await guest.executeJavaScript("history.pushState(null, '', '/watch?video=another')");
		}, base);
		await expect(page.locator("#mediaCount")).toBeEmpty();
	} finally {
		await app.close();
		server.close();
	}
});

test("HLS keeps separate referrers for playlists and another media host", async ({}, info) => {
	const { createMedia } = require("../src/browser-media.cjs");
	const { applyPlayerHeaders } = require("../src/media-transfer.cjs");
	const page = "https://player.test/watch";
	const root = "https://player.test/vod.m3u8";
	const cdn = "https://cdn.test";
	const guest = { id: 8, getURL: () => page, getTitle: () => "Clip", isDestroyed: () => false,
		executeJavaScriptInIsolatedWorld: async () => [] };
	const session = { fetch: async (target, options) => {
		let sent;
		applyPlayerHeaders({ url: target, requestHeaders: options.headers }, result => sent = new Headers(result.requestHeaders));
		if (target === root) return new Response("#EXTM3U\n#EXTINF:2,\npart1.ts\n#EXTINF:2,\n" + cdn + "/part2.ts\n#EXT-X-ENDLIST\n");
		if (target.startsWith(cdn) && sent.get("referer") !== "https://player.test/") return new Response(null, {status: 403});
		return new Response("ok");
	} };
	const media = createMedia(() => session, () => guest, () => {});
	for (const [id, url, referer] of [[1, root, page], [2, cdn + "/part0.ts", "https://player.test/"]]) {
		const details = { id, url, webContentsId: guest.id, method: "GET", initiatorOrigin: "https://player.test", resourceType: "xhr" };
		media.rememberHeaders({ ...details, requestHeaders: { Referer: referer, Cookie: "ignored" } });
		media.observe({ ...details, statusCode: 200 });
	}
	const attempt = await media.request("mediaSnapshot", { url: page, cookies: false });
	const [item] = await media.request("mediaOptions", attempt);
	const directory = info.outputPath("hosts");
	fs.mkdirSync(directory);
	try {
		const result = await media.request("mediaStart", { id: attempt.id, jobId: "test", directory,
			sourceId: item.id, quality: 0, audio: 0 });
		expect(result.error).toBeUndefined();
		expect(fs.readFileSync(result.inputs[0], "utf8")).toBe("okok");
	} finally {
		await media.clear();
	}
});

test("HLS refreshes a stale segment URL once without repeating completed segments", async ({}, info) => {
	const { transfer } = require("../src/media-transfer.cjs");
	const url = "https://player.test/movie.m3u8";
	const attempt = { cookies: false, origins: new Set([new URL(url).origin]) };
	const playlist = name => "#EXTM3U\n#EXTINF:2,\nfirst.ts\n#EXTINF:2,\n" + name + "\n#EXT-X-ENDLIST\n";
	const [variant] = variants("hls", playlist("old.ts"), url);
	const directory = info.outputPath("stale");
	fs.mkdirSync(directory);
	const requests = [];
	const session = { fetch: async target => {
		const name = new URL(target).pathname;
		requests.push(name);
		if (target === url) return new Response(playlist("new.ts"));
		if (name === "/old.ts") return new Response(null, {status: 403});
		return new Response(name);
	} };
	const job = { directory, attempt, controller: new AbortController(), variant, source: { kind: "hls", url } };
	const { inputs } = await transfer(session, job, () => {});
	expect(fs.readFileSync(inputs[0], "utf8")).toBe("/first.ts/new.ts");
	expect(requests).toEqual(["/first.ts", "/old.ts", "/movie.m3u8", "/new.ts"]);

	for (const [updated, error] of [[playlist("old.ts"), "errorForbidden"],
		[playlist("new.ts").replace("#EXTM3U", "#EXTM3U\n#EXT-X-MEDIA-SEQUENCE:100"), "errorFormat"]]) {
		requests.length = 0;
		const originalFetch = session.fetch;
		const unchanged = { fetch: async target => {
			if (target !== url) return originalFetch(target);
			requests.push("/movie.m3u8");
			return new Response(updated);
		} };
		await expect(transfer(unchanged, job, () => {})).rejects.toThrow(error);
		expect(requests).toEqual(["/first.ts", "/old.ts", "/movie.m3u8"]);
	}
});

test("HLS pauses once on a temporary mid-stream refusal without discarding earlier segments", async ({}, info) => {
	const { transfer } = require("../src/media-transfer.cjs");
	const url = "https://player.test/index.m3u8";
	const playlist = "#EXTM3U\n" + Array.from({ length: 31 }, (_, i) => "#EXTINF:2,\n" + i + ".ts\n").join("") + "#EXT-X-ENDLIST\n";
	const [variant] = variants("hls", playlist, url);
	const directory = info.outputPath("pause");
	fs.mkdirSync(directory);
	const attempt = { cookies: false, origins: new Set([new URL(url).origin]) };
	const job = { directory, attempt, controller: new AbortController(), variant, source: { kind: "hls", url } };
	const requested = [];
	let refused;
	const session = { fetch: async target => {
		if (target === url) return new Response(playlist);
		requested.push(target);
		if (requested.length === 31) {
			refused = Date.now();
			return new Response(null, { status: 403, headers: { "Retry-After": "1" } });
		}
		return new Response("s");
	} };
	const { inputs } = await transfer(session, job, () => {});
	expect(Date.now() - refused).toBeGreaterThanOrEqual(990);
	expect(requested).toHaveLength(32);
	expect(requested[30]).toBe(requested[31]);
	expect(fs.readFileSync(inputs[0], "utf8")).toBe("s".repeat(31));
});

test("HLS denial identifies the selected playlist or failing segment without leaking links", async ({}, info) => {
	const directory = info.outputPath("denied");
	fs.mkdirSync(directory);
	let denyPlaylist = true;
	let first = true;
	const server = createServer((req, res) => {
		res.setHeader("Cache-Control", "no-store");
		res.setHeader("Content-Type", "application/vnd.apple.mpegurl");
		if (req.url === "/watch") {
			res.setHeader("Content-Type", "text/html");
			return res.end("<title>Example</title><script>fetch('/master.m3u8?secret',{referrerPolicy:'origin'}).then(()=>fetch('/quality.m3u8?secret'))</script>");
		}
		if (req.url === "/master.m3u8?secret") {
			return res.end("#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=400000,RESOLUTION=1280x720\nquality.m3u8?secret\n");
		}
		if (req.url === "/quality.m3u8?secret" && req.headers.referer === base + "/watch" && (first || !denyPlaylist)) {
			first = false;
			return res.end("#EXTM3U\n#EXTINF:2,\nfirst.ts\n#EXTINF:2,\nsecond.ts?secret\n#EXT-X-ENDLIST\n");
		}
		if (req.url === "/first.ts") return res.end("first");
		res.writeHead(403).end();
	});
	await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
	const base = "http://127.0.0.1:" + server.address().port;
	const { app, page } = await launchApp({ language: "en", downloadPath: directory });
	try {
		await page.click("#browserWin");
		await page.fill("#browserAddress", base + "/watch");
		await page.press("#browserAddress", "Enter");
		await expect(page.locator("#mediaCount")).toHaveText("2");
		// Opt out of reusing the player's session to exercise playlist request failures.
		await page.uncheck("#browserCookies");
		await page.click("#browserMedia");
		await page.locator("#mediaList article button.greenBtn").click();
		const status = page.locator(".itemProgStatus.status-error");
		await expect(status).toHaveText("The site denied access");
		await status.click();
		const detail = page.locator("#errCodeText");
		await expect(detail).toContainText("HTTP 403");
		await expect(detail).toContainText("HLS · Playlist");
		await expect(detail).not.toContainText("secret");
		await page.click("#errModalCloseBtn");
		denyPlaylist = false;
		await page.evaluate(() => {
			window.canStartDownload = window.app._canStartDownload;
			window.app._canStartDownload = () => false;
		});
		await page.locator(".item [id$='_retryBtn']").click();
		await expect.poll(() => page.evaluate(() => window.app.state.downloadQueue.length)).toBe(1);
		await page.evaluate(() => {
			window.app._canStartDownload = window.canStartDownload;
			window.app._processQueue();
		});
		await expect(status).toHaveText("The site denied access");
		await status.click();
		await expect(detail).toContainText("HTTP 403");
		await expect(detail).toContainText("2 / 2");
		await expect(detail).not.toContainText("secret");
		expect(fs.readdirSync(directory)).toEqual([]);
		await page.click("#errModalCloseBtn");

		const retry = page.locator(".item [id$='_retryBtn']");
		const available = id => page.evaluate(id =>
			window.electronAPI.ipcRenderer.invoke("browser", "mediaAvailable", { id }), id);
		const firstId = await retry.getAttribute("data-media-attempt");
		expect(await available(firstId)).toBe(true);
		await page.locator(".item [id$='_close']").click();
		await expect.poll(() => available(firstId)).toBe(false);
		await expect(status).toHaveCount(0);

		await page.click("#browserWin");
		await page.click("#browserMedia");
		await page.locator("#mediaList article button.greenBtn").click();
		await expect(status).toHaveText("The site denied access");
		const secondId = await retry.getAttribute("data-media-attempt");
		expect(await available(secondId)).toBe(true);
		await page.click("#clearBtn");
		await expect.poll(() => available(secondId)).toBe(false);
	} finally {
		await app.close();
		server.close();
	}
});

test("cancelling queued, active and paused downloads releases browser snapshots", async () => {
	const server = createServer((_req, res) => res.end("<title>Watch</title>"));
	await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
	const url = "http://127.0.0.1:" + server.address().port + "/watch";
	const { app, page } = await launchApp();
	try {
		await page.click("#browserWin");
		await page.fill("#browserAddress", url);
		await page.press("#browserAddress", "Enter");
		await expect(page.locator("#browserDownload")).toBeEnabled();
		for (const id of ["queued", "active", "paused"]) {
			const available = await page.evaluate(async ({ id, url }) => {
				const request = (action, arg) => window.electronAPI.ipcRenderer.invoke("browser", action, arg);
				const browserAttempt = await request("mediaSnapshot", { url });
				const { state } = window.app;
				if (id === "queued") state.downloadQueue.push({ queueId: id, browserAttempt });
				else if (id === "active") state.activeJobs.set(id, { browserAttempt });
				else state.pausedJobs.set(id, { browserAttempt });
				const before = await request("mediaAvailable", browserAttempt);
				window.app._cancelDownload(id);
				return [before, await request("mediaAvailable", browserAttempt)];
			}, { id, url });
			expect(available, id).toEqual([true, false]);
		}
	} finally {
		await app.close();
		server.close();
	}
});

test("the picker releases overlapping captures and defers a busy metadata fallback", async () => {
	const server = createServer((req, res) => {
		if (req.url === "/clip.mp4") return res.writeHead(200, { "Content-Type": "video/mp4" }).end("clip");
		res.end("<title>Watch</title><script>fetch('/clip.mp4')</script>");
	});
	await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
	const url = "http://127.0.0.1:" + server.address().port + "/watch";
	const { app, page } = await launchApp({ language: "en" });
	try {
		await page.click("#browserWin");
		await page.fill("#browserAddress", url);
		await page.press("#browserAddress", "Enter");
		await expect(page.locator("#mediaCount")).toHaveText("1");
		await page.evaluate(async () => {
			window.releasedAttempts = [];
			window.electronAPI.ipcRenderer.on("mediaReleased", (_, { id }) => window.releasedAttempts.push(id));
			const capture = document.getElementById("browserMedia").onclick;
			await Promise.all([capture(), capture()]);
		});
		const released = () => page.evaluate(() => window.releasedAttempts);
		await expect.poll(released).toHaveLength(1);
		await expect(page.locator("#mediaList article")).toHaveCount(1);
		const offer = () => page.evaluate(async url => {
			const snapshot = await window.electronAPI.ipcRenderer.invoke("browser", "mediaSnapshot", { url });
			window.__mockMetadataError = "ERROR: Unsupported URL";
			await window.app.getInfo(url, false, "none", snapshot);
			return snapshot;
		}, url);
		const replaced = await offer();
		const attempt = await offer();
		await expect.poll(released).toContain(replaced.id);
		await page.click("#mediaClose");
		await expect.poll(released).toHaveLength(3);
		await expect(page.locator("#mediaList article")).toHaveCount(1);
		expect(await released()).not.toContain(attempt.id);
		await page.click("#mediaClose");
		await expect.poll(released).toContain(attempt.id);
	} finally {
		await app.close();
		server.close();
	}
});

for (const failure of ["attempt released", "availability check rejected"]) {
	test(`interrupted downloads remove the media retry when ${failure}`, async () => {
		const server = createServer((req, res) => res.end("<title>Test</title>"));
		await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
		const url = "http://127.0.0.1:" + server.address().port + "/watch";
		const { app, page } = await launchApp({ language: "en" });
		try {
			await page.click("#browserWin");
			await page.fill("#browserAddress", url);
			await page.press("#browserAddress", "Enter");
			await expect(page.locator("#browserDownload")).toBeEnabled();
			const attempt = await page.evaluate(async url => {
				const snapshot = await window.electronAPI.ipcRenderer.invoke("browser", "mediaSnapshot", { url });
				window.switchView("view-home");
				window.__mockExitCode = 1;
				window.__mockDownloadStderr = "ERROR: incomplete read";
				await window.app.getInfo(url, false, "none", snapshot);
				return snapshot;
			}, url);
			if (failure === "availability check rejected") {
				await app.evaluate(({ ipcMain }) => {
					ipcMain.removeHandler("browser");
					ipcMain.handle("browser", () => { throw new Error("Browser IPC unavailable"); });
				});
			}
			await page.evaluate(() => { window.app.handleDownloadRequest("video"); });
			await expect(page.locator('#list [id$="_retryBtn"]')).toBeVisible();
			const retry = page.locator(".mediaRetry");
			if (failure === "attempt released") {
				await expect(retry).toBeEnabled();
				const original = await page.evaluateHandle(() => window.app.openMedia);
				try {
					await page.evaluate(() => { window.app.openMedia = () => false; });
					await retry.click();
					await expect(retry).toBeEnabled();
				} finally {
					await page.evaluate(open => { window.app.openMedia = open; }, original);
					await original.dispose();
				}
				await page.evaluate(attempt => window.electronAPI.ipcRenderer.invoke("browser", "mediaRelease", attempt), attempt);
			}
			await expect(retry).toHaveCount(0);
		} finally {
			await app.close();
			server.close();
		}
	});
}

test("direct transfers report intermediate percentages", async ({}, info) => {
	const { transfer } = require("../src/media-transfer.cjs");
	const origin = "https://player.test";
	const session = { fetch: async () => new Response(new ReadableStream({
		start(stream) {
			stream.enqueue(new Uint8Array(2));
			stream.enqueue(new Uint8Array(3));
			stream.close();
		},
	}), { headers: { "Content-Length": "5" } }) };
	fs.mkdirSync(info.outputDir, { recursive: true });
	const progress = [];
	await transfer(session, { directory: info.outputDir, controller: new AbortController(), variant: {},
		attempt: { origins: new Set([origin]) }, source: { kind: "file", url: origin + "/file.mp4" } },
		data => progress.push(data));
	expect(progress[0]).toEqual({ bytes: 2, percent: 40 });
});

test("fragment-like filenames require a matching video source", async () => {
	const { createMedia } = require("../src/browser-media.cjs");
	const url = "https://player.test/watch";
	const src = "https://player.test/segment-1.mp4";
	const guest = { id: 8, getURL: () => url, getTitle: () => "Clip", isDestroyed: () => false,
		executeJavaScriptInIsolatedWorld: async () => [{ src, height: 720, duration: 10 }] };
	const media = createMedia(null, () => guest, () => {});
	for (const file of [src, "https://player.test/segment-2.mp4"]) {
		media.observe({ webContentsId: guest.id, url: file, statusCode: 200 });
	}
	const attempt = await media.request("mediaSnapshot", { url });
	expect(await media.request("mediaOptions", attempt)).toMatchObject([{ kind: "file", choices: [{ height: 720 }] }]);
	await media.clear();
});

test("MediaSource rejects a gap after eviction of the previous range", () => {
	const { page, append } = simulatedPlayer();
	append([[0, 4]]);
	append([[4.01, 8]]);
	expect(page.__ytBuffers.list()[0].lost).toBe(false);
	append([[10, 12]]);
	expect(page.__ytBuffers.list()[0].lost).toBe(true);
});

test("MediaSource drains trailing audio at EOS and stops a stalled read", async ({}, info) => {
	const { saveBuffers } = require("../src/media-buffers.cjs");
	fs.mkdirSync(info.outputDir, { recursive: true });
	for (const [videoEnd, audioEnd, stop] of [[9.6, 10, false], [9.95, 10, false], [9.6, 10, true], [9.4, 9.6, false]]) {
		const job = { directory: info.outputDir, source: { playerId: "test", duration: 10, audio: true },
			controller: new AbortController(), stop: new AbortController() };
		const parts = [["video", videoEnd], ["audio", audioEnd - 0.05], ["audio", audioEnd]];
		const result = await saveBuffers(job, async code => {
			if (code.includes(".close(")) return;
			if (parts.length) {
				const [kind, end] = parts.shift();
				return { kind, end, data: new ArrayBuffer(4) };
			}
			if (!stop) return { ended: true, drained: true };
			job.stop.abort();
			return new Promise(() => {});
		}, () => {});
		const partial = stop || audioEnd < 10;
		expect(result.partial).toBe(partial);
		expect(result.duration).toBe(partial ? videoEnd : 10);
		expect(fs.statSync(result.inputs[1]).size).toBe(8);
	}
});

test("playback follows exact ranges and bounds stalled restoration", async () => {
	const { createPlayback } = require("../src/media-playback.cjs");
	const playback = createPlayback();
	const frame = { frameTreeNodeId: 7 };
	frame.framesInSubtree = [frame];
	let lateRestore;
	const video = { src: "clip", currentTime: 8, playbackRate: 1, play() {}, removeEventListener() {} };
	const context = { window: {}, performance, document: { querySelectorAll: () => [video] } };
	const guest = { mainFrame: frame, isDestroyed: () => false,
		executeJavaScriptInIsolatedWorld: async (_, scripts, gesture) => {
			const run = () => require("node:vm").runInNewContext(scripts[0].code, context);
			if (gesture || lateRestore) return run();
			lateRestore = run;
			return new Promise(() => {});
		} };
	const job = { controller: new AbortController(), source: { kind: "hls", frameId: 7 }, attempt: { origins: new Set() } };
	const url = "https://player.test/video.mp4";
	const complete = range => playback.completed({ url, method: "GET", resourceType: "xhr", statusCode: range ? 206 : 200,
		responseHeaders: range ? { "Content-Range": ["bytes " + range + "/30"] } : {} });
	complete("0-9");
	const pending = playback.run(guest, job, () => {}, async () => {
		const part = { url, range: { offset: 10, length: 10 } };
		await job.beginPlayback([[part]]);
		expect(video.currentTime).toBe(0);
		let done = false;
		const wait = job.waitForPlayback(part, {}).then(() => done = true);
		await new Promise(resolve => setImmediate(resolve));
		expect(done).toBe(false);
		complete("10-19");
		await wait;
		complete(null);
		await job.waitForPlayback({ url, range: { offset: 20, length: 10 } }, {});
	});
	await Promise.race([pending, new Promise((_, reject) => setTimeout(() => reject(Error("restore stalled")), 2500))]);
	expect(playback.running()).toBe(false);
	video.playbackRate = 1;
	await playback.run(guest, job, () => {}, async () => {
		await job.beginPlayback([]);
		lateRestore();
		expect(video.playbackRate).toBeGreaterThan(1);
	});
	expect(video.playbackRate).toBe(1);
});

function simulatedPlayer() {
	const { observeBuffers } = require("../src/player-buffers.cjs");
	const video = { duration: 100, videoHeight: 1080 };
	class SourceBuffer extends EventTarget { appendBuffer() {} }
	class MediaSource extends EventTarget {
		addSourceBuffer() { return new SourceBuffer(); }
	}
	const page = {
		URL: { createObjectURL: () => "blob:test" }, crypto: {}, MediaSource, SourceBuffer,
		document: { addEventListener() {}, querySelectorAll: () => [video] },
	};
	page.window = page;
	require("node:vm").runInNewContext("(" + observeBuffers.toString() + ")()", page);
	const media = new MediaSource();
	video.currentSrc = page.URL.createObjectURL(media);
	const buffer = media.addSourceBuffer("video/mp4");
	function append(ranges) {
		buffer.buffered = { length: ranges.length, start: i => ranges[i][0], end: i => ranges[i][1] };
		buffer.appendBuffer(new Uint8Array(4));
		buffer.dispatchEvent(new Event("update"));
	}
	return { page, append };
}

test("MediaSource reorders a resumed fragment after replay from the beginning", () => {
	const { page, append } = simulatedPlayer();
	append([]);
	append([[276.276, 280]]);
	const [source] = page.__ytBuffers.list();
	expect(source.lost).toBe(false);
	expect(source.rewind).toBe(true);
	expect(page.__ytBuffers.take(source.id).end).toBe(0);
	expect(page.__ytBuffers.take(source.id).data).toBeUndefined();
	append([[0, 4], [276.276, 280]]);
	expect(page.__ytBuffers.take(source.id).end).toBe(4);
	append([[0, 280]]);
	expect(page.__ytBuffers.take(source.id).end).toBeCloseTo(276.276);
	expect(page.__ytBuffers.take(source.id).end).toBe(280);
});

test("MediaSource tolerates frame rounding but rejects missing sections", () => {
	const { page, append } = simulatedPlayer();
	append([[0, 4]]);
	append([[0, 4], [4.001, 8]]);
	const [source] = page.__ytBuffers.list();
	expect(source.lost).toBe(false);
	expect(page.__ytBuffers.take(source.id).end).toBe(4);
	expect(page.__ytBuffers.take(source.id).end).toBe(8);
	append([[0, 4], [4.001, 8], [12, 16]]);
	expect(page.__ytBuffers.list()[0].lost).toBe(true);
});

test("MediaSource aborts a stalled read and rejects a missing prefix", async ({}, info) => {
	const { saveBuffers } = require("../src/media-buffers.cjs");
	fs.mkdirSync(info.outputDir, { recursive: true });
	for (const missing of [true, false]) {
		const job = { directory: info.outputDir, source: { playerId: "test", duration: 10 },
			controller: new AbortController(), stop: new AbortController() };
		const calls = [];
		const evaluate = async code => {
			calls.push(code);
			if (missing || code.includes(".close(")) return null;
			job.controller.abort();
			return new Promise(() => {});
		};
		await expect(saveBuffers(job, evaluate, () => {})).rejects.toThrow(missing ? "bufferRestart" : "errorInterrupted");
		expect(calls.at(-1)).toContain(".close(");
		expect(job.inputs).toBeUndefined();
		expect(job.canSave).toBe(false);
	}
});

test("Save as it plays saves a paused MediaSource with separate buffers and no playlist", async ({}, info) => {
	test.setTimeout(45000);
	const bin = path.resolve("ffmpeg/bin");
	test.skip(!fs.existsSync(path.join(bin, process.platform === "win32" ? "ffmpeg.exe" : "ffmpeg")));
	const dir = info.outputPath("buffers");
	const out = path.join(dir, "downloads");
	fs.mkdirSync(out, { recursive: true });
	generateMedia(dir, bin);
	const tracks = [0, 1].map(i => Buffer.concat([
		fs.readFileSync(path.join(dir, "init-stream" + i + ".m4s")),
		...fs.readdirSync(dir).filter(name => name.startsWith("chunk-stream" + i)).sort()
			.map(name => fs.readFileSync(path.join(dir, name))),
	]));
	const server = createServer((req, res) => {
		if (req.url === "/embed") return res.writeHead(200, { "Content-Type": "text/html" })
			.end('<title>Embedded</title><iframe src="/watch"></iframe>');
		if (req.url === "/watch") return res.writeHead(200, { "Content-Type": "text/html" }).end(`
			<title>Buffered</title><video></video><script>
			const video = document.querySelector("video");
			const source = new MediaSource();
			source.onsourceopen = async () => {
				source.duration = window === top ? 2 : 300;
				if (window !== top) {
					video.onratechange = () => {
						if (video.playbackRate > 1 && !window.jumped) {
							window.jumped = true;
							video.currentTime = 276;
							video.muted = false;
						}
					};
				}
				const buffers = ['video/mp4; codecs="avc1.64000a"', 'audio/mp4; codecs="mp4a.40.2"']
					.map(mime => source.addSourceBuffer(mime));
				for (const [i, track] of buffers.entries()) {
					const bytes = await (await fetch("/" + i)).arrayBuffer();
					track.appendBuffer(new Uint8Array(bytes));
					await new Promise(resolve => track.onupdateend = resolve);
				}
				if (window === top) source.endOfStream();
			};
			video.src = URL.createObjectURL(source);
			</script>`);
		if (req.url === "/0" || req.url === "/1") return res.end(tracks[Number(req.url[1])]);
		res.writeHead(404).end();
	});
	await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
	const url = "http://127.0.0.1:" + server.address().port + "/watch";
	const old = process.env.PATH;
	process.env.PATH = bin + path.delimiter + old;
	const { app, page } = await launchApp({ language: "en", downloadPath: out })
		.finally(() => { process.env.PATH = old; });
	try {
		await page.click("#browserWin");
		await page.fill("#browserAddress", url);
		await page.press("#browserAddress", "Enter");
		await expect.poll(() => app.evaluate(({ webContents }, url) => webContents.getAllWebContents()
			.find(w => w.getURL() === url)?.executeJavaScript("document.querySelector('video')?.readyState"), url)).toBeGreaterThan(1);
		await page.click("#browserMedia");
		await expect(page.locator("#mediaList")).toContainText("MSE");
		await page.getByRole("button", { name: "Save as it plays" }).click();
		const file = path.join(out, "Buffered.mp4");
		await expect.poll(async () => fs.existsSync(file) || await page.locator("#browserMessage").textContent(),
			{ timeout: 8000 }).toBe(true);
		const saved = JSON.parse(execFileSync(path.join(bin, "ffprobe"), ["-v", "error", "-show_entries",
			"stream=codec_type:format=duration", "-of", "json", file]));
		expect(saved.streams.map(s => s.codec_type)).toEqual(["video", "audio"]);
		expect(Number(saved.format.duration)).toBeCloseTo(2, 0);

		await page.fill("#browserAddress", url.replace("/watch", "/embed"));
		await page.press("#browserAddress", "Enter");
		await expect.poll(() => app.evaluate(({ webContents }, url) => webContents.getAllWebContents()
			.find(w => w.getURL() === url)?.executeJavaScript("document.querySelector('iframe')?.contentDocument?.querySelector('video')?.readyState"),
			url.replace("/watch", "/embed"))).toBeGreaterThan(1);
		await page.click("#browserMedia");
		await expect(page.locator("#mediaList")).toContainText("MSE");
		await page.getByRole("button", { name: "Save as it plays" }).click();
		await expect(page.locator("#mediaStop")).toBeEnabled({ timeout: 5000 });
		const state = await app.evaluate(async ({ webContents }, url) => {
			const guest = webContents.getAllWebContents().find(w => w.getURL() === url);
			const frame = guest.mainFrame.framesInSubtree[1];
			return [guest.isAudioMuted(), ...await frame.executeJavaScript("[window.jumped, video.currentTime]")];
		}, url.replace("/watch", "/embed"));
		expect(state.slice(0, 2)).toEqual([true, true]);
		expect(state[2]).toBeLessThan(3);
		await page.getByRole("button", { name: "Stop and save" }).click({ timeout: 5000 });
		await expect.poll(() => fs.existsSync(path.join(out, "Embedded.mp4"))).toBe(true);
	} finally {
		await app.close();
		server.closeAllConnections();
		server.close();
	}
});

test("muted HLS follows completed player requests at the fastest supported speed", async ({}, info) => {
	test.setTimeout(50000);
	const bin = path.resolve("ffmpeg/bin");
	test.skip(!fs.existsSync(path.join(bin, process.platform === "win32" ? "ffmpeg.exe" : "ffmpeg")));
	const dir = info.outputPath("follow");
	const out = path.join(dir, "downloads");
	fs.mkdirSync(out, { recursive: true });
	generateMedia(dir, bin);
	const released = new Set();
	let partial = false;
	let premature = 0;
	const server = createServer((req, res) => {
		if (req.url === "/video0.ts") return res.writeHead(302, { Location: "/cdn/video0.ts" }).end();
		const name = req.url.replace(/^\/(cdn\/)?/, "");
		if (name === "watch") {
			res.setHeader("Content-Type", "text/html");
			return res.end(`<title>Playback</title><video src="/clip.webm" preload="auto"></video>
				<script>
					const video = document.querySelector("video");
					fetch("/video.m3u8");
					video.onloadedmetadata = () => { video.currentTime = 1.5; };
					video.onplaying = async () => {
						if (video.playbackRate <= 1 || video.currentTime >= 1 || window.fastRate) return;
						window.fastRate = video.playbackRate;
						window.wasMuted = video.muted;
						for (const i of ${partial ? "[0]" : "[0, 1]"}) {
							await new Promise(resolve => setTimeout(resolve, 600));
							await fetch("/video" + i + ".ts", {referrerPolicy: "origin", headers: {"X-Player": "1"}});
						}
					};
				</script>`);
		}
		if (/^video[01]\.ts$/.test(name)) {
			if (req.headers.referer !== "http://" + req.headers.host + "/") return res.writeHead(403).end();
			if (req.headers["x-player"]) released.add(name);
			if (!released.has(name)) {
				premature++;
				return res.writeHead(403).end();
			}
			res.setHeader("Content-Type", "video/mp2t");
		} else if (name === "clip.webm") {
			const clip = fs.readFileSync(path.join(dir, name));
			const start = Number(req.headers.range?.match(/bytes=(\d+)/)?.[1] || 0);
			return res.writeHead(206, { "Content-Type": "video/webm", "Accept-Ranges": "bytes",
				"Content-Range": `bytes ${start}-${clip.length - 1}/${clip.length}` }).end(clip.subarray(start));
		}
		else if (name === "video.m3u8") res.setHeader("Content-Type", "application/vnd.apple.mpegurl");
		else return res.writeHead(404).end();
		res.end(fs.readFileSync(path.join(dir, name)));
	});
	await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
	const url = "http://127.0.0.1:" + server.address().port + "/watch";
	const old = process.env.PATH;
	process.env.PATH = bin + path.delimiter + old;
	const { app, page } = await launchApp({ language: "en", downloadPath: out })
		.finally(() => { process.env.PATH = old; });
	try {
		await page.click("#browserWin");
		await page.fill("#browserAddress", url);
		await page.press("#browserAddress", "Enter");
		await expect(page.locator("#mediaCount")).toHaveText("2");
		await expect.poll(() => app.evaluate(({ webContents }, url) => webContents.getAllWebContents()
			.find(w => w.getURL() === url).executeJavaScript("video.currentTime"), url)).toBeGreaterThan(1);
		const supported = await page.evaluate(() => {
			const video = document.createElement("video");
			return [20, 16, 12, 8, 4, 2, 1].find(rate => {
				try { video.playbackRate = rate; return video.playbackRate === rate; } catch { return false; }
			});
		});
		await page.click("#browserMedia");
		await page.getByRole("button", { name: "Save as it plays" }).click({ timeout: 3000 });
		await expect(page.locator("#browserMessage")).toContainText("Fast playback");
		await expect(page.locator("#mediaPosition")).toHaveText("1 / 2", { timeout: 3500 });
		await expect(page.locator("#mediaPercent")).toHaveText("50%");
		await expect(page.locator("#mediaProgress")).toHaveJSProperty("value", 50);
		const file = path.join(out, "Playback.mp4");
		await expect.poll(() => fs.existsSync(file), { timeout: 10000 }).toBe(true);
		expect(premature).toBe(0);
		expect(released.size).toBe(2);
		const playback = await app.evaluate(({ webContents }, url) => webContents.getAllWebContents()
			.find(w => w.getURL() === url).executeJavaScript("[fastRate, wasMuted, video.playbackRate, video.muted, video.paused]"), url);
		expect(playback).toEqual([supported, true, 1, false, true]);
		const output = execFileSync(path.join(bin, "ffprobe"), ["-v", "error", "-show_entries", "stream=codec_type:format=duration", "-of", "json", file]);
		const { streams, format } = JSON.parse(output);
		expect(streams.map(s => s.codec_type)).toEqual(["video", "audio"]);
		expect(Number(format.duration)).toBeCloseTo(2, 0);

		partial = true;
		released.clear();
		await page.click("#browserReload");
		await expect(page.locator("#mediaCount")).toHaveText("2");
		await page.click("#browserMedia");
		await page.getByRole("button", { name: "Save as it plays" }).click({ timeout: 3000 });
		const stop = page.getByRole("button", { name: "Stop and save" });
		await expect(stop).toBeEnabled();
		await expect(page.locator("#mediaPosition")).toHaveText("1 / 2");
		await stop.click();
		const clip = path.join(out, "Playback (1).mp4");
		await expect.poll(() => fs.existsSync(clip)).toBe(true);
		const saved = JSON.parse(execFileSync(path.join(bin, "ffprobe"), ["-v", "error", "-show_entries",
			"stream=codec_type:format=duration", "-of", "json", clip]));
		expect(saved.streams.map(s => s.codec_type)).toEqual(["video", "audio"]);
		expect(Number(saved.format.duration)).toBeCloseTo(1, 0);
		await expect(stop).toBeHidden();
		expect(premature).toBe(0);
	} finally {
		await app.close();
		server.closeAllConnections();
		server.close();
	}
});

test("a rejected play request shows a browser error and restores the player", async ({}, info) => {
	const server = createServer((req, res) => {
		if (req.url === "/watch") {
			res.setHeader("Content-Type", "text/html");
			return res.end('<video src="/bad"></video><script>fetch("/video.m3u8")</script>');
		}
		if (req.url === "/video.m3u8") return res.end("#EXTM3U\n#EXTINF:5,\npart.ts\n#EXT-X-ENDLIST\n");
		res.writeHead(404).end();
	});
	await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
	const url = "http://127.0.0.1:" + server.address().port + "/watch";
	fs.mkdirSync(info.outputDir, { recursive: true });
	const { app, page } = await launchApp({ language: "en", downloadPath: info.outputDir });
	try {
		await page.click("#browserWin");
		await page.fill("#browserAddress", url);
		await page.press("#browserAddress", "Enter");
		await expect(page.locator("#mediaCount")).toHaveText("1");
		await page.click("#browserMedia");
		await page.getByRole("button", { name: "Save as it plays" }).click({ timeout: 3000 });
		await expect(page.locator("#browserMessage")).toContainText("Start the video", { timeout: 4000 });
		await expect(page.locator("#mediaProgress")).toBeHidden();
		expect(await app.evaluate(({ webContents }, url) => webContents.getAllWebContents()
			.find(w => w.getURL() === url).executeJavaScript(
				"Array.from(document.querySelectorAll('video'), v => [v.muted, v.playbackRate])"), url)).toEqual([[false, 1]]);
	} finally {
		await app.close();
		server.close();
	}
});

test("cancelling a pending play request restores the player without waiting for buffering", async () => {
	const { createPlayback } = require("../src/media-playback.cjs");
	const playback = createPlayback();
	const frame = { frameTreeNodeId: 7 };
	frame.framesInSubtree = [frame];
	const job = { controller: new AbortController(), source: { kind: "hls", frameId: 7 } };
	let restored = false;
	const guest = {
		mainFrame: frame, isDestroyed: () => false,
		executeJavaScriptInIsolatedWorld: async (_id, scripts, gesture) => {
			if (gesture) {
				queueMicrotask(() => job.controller.abort());
				return new Promise(() => {});
			}
			restored = scripts[0].code.includes("__ytRestorePlayback");
		},
	};
	const pending = playback.run(guest, job, () => {}, () => job.beginPlayback([[{ url: "https://example.test/first.ts" }]]));
	await expect(pending).rejects.toThrow("errorInterrupted");
	expect(restored).toBe(true);
	expect(playback.running()).toBe(false);
});

test("cancelling while waiting for the player restores settings and releases the session", async () => {
	const { createPlayback } = require("../src/media-playback.cjs");
	const playback = createPlayback();
	const frame = { frameTreeNodeId: 7 };
	frame.framesInSubtree = [frame];
	const calls = [];
	const guest = {
		mainFrame: frame, isDestroyed: () => false,
		executeJavaScriptInIsolatedWorld: async (_id, scripts) => {
			calls.push(scripts[0].code);
			return 16;
		},
	};
	const job = { controller: new AbortController(), source: { kind: "hls", frameId: 7 } };
	const pending = playback.run(guest, job, data => {
		if (data.waiting) queueMicrotask(() => job.controller.abort());
	}, async () => {
		await job.beginPlayback([[{ url: "https://example.test/next.ts" }]]);
		await job.waitForPlayback({ url: "https://example.test/next.ts" }, {});
	});
	await expect(pending).rejects.toThrow("errorInterrupted");
	expect(calls.at(-1)).toContain("__ytRestorePlayback");
	expect(playback.running()).toBe(false);
});
