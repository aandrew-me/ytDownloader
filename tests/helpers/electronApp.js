const { _electron: electron } = require("@playwright/test");
const path = require("path");
const os = require("os");
const fs = require("fs");
const crypto = require("crypto");

const DEFAULT_MOCK_METADATA = {
	id: "dQw4w9WgXcQ",
	title: "Test YouTube Video Title",
	channel: "Test Channel Name",
	thumbnail: "https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg",
	duration: 213,
	extractor_key: "Youtube",
	url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
	webpage_url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
	formats: [
		{
			format_id: "137",
			ext: "mp4",
			height: 1080,
			fps: 30,
			vcodec: "avc1.640028",
			acodec: "none",
			filesize: 50000000,
		},
		{
			format_id: "248",
			ext: "webm",
			height: 1080,
			fps: 30,
			vcodec: "vp9",
			acodec: "none",
			filesize: 45000000,
		},
		{
			format_id: "22",
			ext: "mp4",
			height: 720,
			fps: 30,
			vcodec: "avc1.47001f",
			acodec: "mp4a.40.2",
			filesize: 25000000,
		},
		{
			format_id: "140",
			ext: "m4a",
			format_note: "medium",
			vcodec: "none",
			acodec: "mp4a.40.2",
			filesize: 3000000,
		},
		{
			format_id: "251",
			ext: "webm",
			format_note: "tiny",
			vcodec: "none",
			acodec: "opus",
			filesize: 3500000,
		},
	],
};

/**
 * Launches the Electron app headlessly with pre-injected yt-dlp/ffmpeg mocking script so initial config uses the mock.
 */
async function launchApp(customLocalStorage = {}, customMetadata = DEFAULT_MOCK_METADATA, targetPage = null, options = {}) {
	const testUserDataDir = options.userDataDir ?? path.join(os.tmpdir(), `ytdownloader-test-userdata-${crypto.randomUUID()}`);
	if (!fs.existsSync(testUserDataDir)) {
		fs.mkdirSync(testUserDataDir, { recursive: true });
	}

	const app = await electron.launch({
		executablePath: options.executablePath,
		args: [
			path.join(__dirname, "../../main.js"),
			`--user-data-dir=${testUserDataDir}`,
			"--is-test",
			"--headless",
			"--no-sandbox",
			...(options.testAcceleration ? [] : ["--disable-gpu"]),
		],
		env: (() => {
			const e = { ...process.env, NODE_ENV: "test", YTDOWNLOADER_TEST: "true" };
			delete e.ELECTRON_RUN_AS_NODE;
			return e;
		})(),
	});

	const page = await app.firstWindow();
	// firstWindow can resolve before the initial file navigation has committed.
	await page.waitForURL("**/html/index.html", { waitUntil: "load" });

	// Inject mocking before DOMContentLoaded so app.initialize() / compressor.js picks it up immediately
	await page.addInitScript((meta) => {
		window.__executedCommands = [];
		window.__mockMetadata = meta;

		const disableAnimStyle = document.createElement("style");
		disableAnimStyle.id = "test-disable-animations";
		disableAnimStyle.textContent = `*, *::before, *::after {
			animation-duration: 0s !important;
			animation-delay: 0s !important;
			transition-duration: 0s !important;
			transition-delay: 0s !important;
		}`;
		if (document.head) {
			document.head.appendChild(disableAnimStyle);
		} else {
			document.addEventListener("DOMContentLoaded", () => {
				document.head?.appendChild(disableAnimStyle);
			});
		}

		const createMockProcess = (args, options = {}, abortSignal = null) => {
			window.__executedCommands.push(args);
			const callbacks = {};
			const stdoutCbs = [];
			const stderrCbs = [];
			let isClosed = false;

			const procWrapper = {
				ytDlpProcess: {
					spawnargs: args,
					stdout: {
						on: (event, cb) => {
							if (event === "data") stdoutCbs.push(cb);
						},
					},
					stderr: {
						on: (event, cb) => {
							if (event === "data") stderrCbs.push(cb);
						},
					},
					kill: () => {},
					killed: false,
					pid: 99999,
				},
				on: (event, cb) => {
					callbacks[event] = callbacks[event] || [];
					callbacks[event].push(cb);
					return procWrapper;
				},
				once: (event, cb) => {
					callbacks[event] = callbacks[event] || [];
					callbacks[event].push(cb);
					return procWrapper;
				},
				kill: () => {},
				killed: false,
			};

			const signal = abortSignal || options?.signal;
			const abort = () => queueMicrotask(() => {
				if (isClosed) return;
				isClosed = true;
				procWrapper.killed = true;
				procWrapper.ytDlpProcess.killed = true;
				(callbacks.error || []).forEach((cb) => cb({ name: "AbortError", code: "ABORT_ERR", message: "yt-dlp was aborted" }));
			});
			if (signal?.aborted) abort();
			else if (signal?.subscribe) signal.subscribe(abort);
			else signal?.addEventListener("abort", abort, { once: true });

			const delay =
				!args.includes("-j") &&
				!args.includes("-J") &&
				window.__mockDownloadDelay
					? window.__mockDownloadDelay
					: 10;

			setTimeout(() => {
				if (isClosed) return;
				if (args.includes("-j") || args.includes("-J")) {
					if (window.__mockMetadataError) {
						stderrCbs.forEach((cb) => cb(window.__mockMetadataError));
						(callbacks.close || []).forEach((cb) => cb(1));
						return;
					}
					if (window.__mockSearch && args.at(-1).startsWith("ytsearch")) {
						const start = Number(args[args.indexOf("--playlist-start") + 1]);
						const end = Number(args.at(-1).match(/^ytsearch(\d+)/)[1]);
						const rows = window.__mockSearch.slice(start - 1, end);
						stdoutCbs.forEach(cb => cb(rows.map(item => JSON.stringify(item)).join("\n")));
						(callbacks.close || []).forEach(cb => cb(0));
						return;
					}
					if (args.includes("--flat-playlist")) {
						if (window.__mockPlaylistError) {
							stderrCbs.forEach((cb) => cb(window.__mockPlaylistError));
							(callbacks["close"] || []).forEach((cb) => cb(1));
							return;
						}
						const playlistData = {
							title: "Test Mock Playlist",
							channel: "Test Playlist Channel",
							entries: [
								{
									id: "vid1",
									title: "Mock Video 1",
									duration: 180,
									thumbnails: [{ url: "https://example.com/thumb1.jpg" }],
									url: "https://youtube.com/watch?v=vid1",
								},
								{
									id: "vid2",
									title: "Mock Video 2",
									duration: 240,
									thumbnails: [{ url: "https://example.com/thumb2.jpg" }],
									url: "https://youtube.com/watch?v=vid2",
								},
							],
						};
						const jsonStr = JSON.stringify(playlistData);
						stdoutCbs.forEach((cb) => cb(jsonStr));
						(callbacks["close"] || []).forEach((cb) => cb(0));
					} else {
						const jsonStr = JSON.stringify(window.__mockMetadata);
						stdoutCbs.forEach((cb) => cb(jsonStr));
						(callbacks["close"] || []).forEach((cb) => cb(0));
					}
				} else if (
					args.includes("--load-info-json") &&
					window.__mockFailOnLoadInfoJson
				) {
					const emitError = window.__mockFailOnLoadInfoJson === "error";
					window.__mockFailOnLoadInfoJson = false;
					if (emitError) (callbacks.error || []).forEach(cb => cb(new Error("Info JSON failed")));
					else (callbacks.close || []).forEach(cb => cb(1));
				} else {
					for (const index of window.__mockPlaylistIndices?.(args) || []) {
						const info = "[Item info]:::" + index + ":::Video:::NA:::10";
						(callbacks.ytDlpEvent || []).forEach(cb => cb("Exec", info));
					}
					stdoutCbs.forEach((cb) =>
						cb("[download] Destination: mock_download_file.mp4\n"),
					);
					(callbacks["progress"] || []).forEach((cb) =>
						cb({ percent: 50, currentSpeed: "2.5MiB/s" }),
					);
					(callbacks["ytDlpEvent"] || []).forEach((cb) => cb("download", "Destination: mock_download_file.mp4"));
					if (window.__mockDownloadStderr) stderrCbs.forEach(cb => cb(window.__mockDownloadStderr));
					if (!window.__mockStayInProgress) {
						(callbacks["progress"] || []).forEach((cb) =>
							cb({ percent: 100 }),
						);
						const exitCode =
							typeof window.__mockExitCode === "function"
								? window.__mockExitCode(args)
								: window.__mockExitCode !== undefined
									? window.__mockExitCode
									: 0;
						(callbacks["close"] || []).forEach((cb) => cb(exitCode));
					}
				}
			}, delay);

			return procWrapper;
		};

		window.__mockYtDlp = {
			canUseBreakMatchFilters: async () => true,
			exec: (args, options, abortSignal) =>
				createMockProcess(args, options, abortSignal),
			execPromise: async () => JSON.stringify(window.__mockMetadata),
		};

		// Mock spawn function for FFmpeg / FFprobe child processes
		const mockSpawnFn = (cmd, args = []) => {
			window.__executedCommands.push(args);
			const callbacks = {};
			const stdoutCbs = [];
			const stderrCbs = [];

			const childMock = {
				stdout: {
					on: (event, cb) => {
						if (event === "data") stdoutCbs.push(cb);
					},
				},
				stderr: {
					on: (event, cb) => {
						if (event === "data") stderrCbs.push(cb);
					},
				},
				stdin: {
					write: () => {},
				},
				on: (event, cb) => {
					callbacks[event] = callbacks[event] || [];
					callbacks[event].push(cb);
					return childMock;
				},
				once: (event, cb) => {
					callbacks[event] = callbacks[event] || [];
					callbacks[event].push(cb);
					return childMock;
				},
				kill: () => {},
				killed: false,
				pid: 88888,
			};

			setTimeout(() => {
				if (args.includes("format=duration")) {
					stdoutCbs.forEach((cb) => cb("60.0\n"));
				} else if (args.includes("stream=codec_name")) {
					stdoutCbs.forEach((cb) => cb("h264\n"));
				} else {
					stderrCbs.forEach((cb) =>
						cb(
							"Duration: 00:01:00.00, start: 0.00, bitrate: 1000 kb/s\nframe=100 fps=30 q=23.0 size=1000kB time=00:00:30.00 bitrate=270.0kbits/s speed=1.5x",
						),
					);
				}
				if (window.__mockCompressionError && !args.includes("-show_entries")) {
					stderrCbs.forEach((cb) => cb(window.__mockCompressionError));
					(callbacks.exit || []).forEach((cb) => cb(1));
					(callbacks.close || []).forEach((cb) => cb(1));
					return;
				}
				(callbacks["exit"] || []).forEach((cb) => cb(0));
				(callbacks["close"] || []).forEach((cb) => cb(0));
			}, 10);

			return childMock;
		};

		window.__mockSpawn = mockSpawnFn;
	}, customMetadata);

	// Apply localStorage preferences if provided
	if (Object.keys(customLocalStorage).length > 0) {
		// The first document may still be saving the system locale after its IPC lookup.
		await page.evaluate(() => window.i18nReady);
		await page.evaluate((storage) => {
			for (const [key, val] of Object.entries(storage)) {
				localStorage.setItem(key, String(val));
			}
		}, customLocalStorage);
	}

	if (targetPage) {
		await Promise.all([
			page.waitForNavigation({ waitUntil: "domcontentloaded" }),
			page.evaluate((relPath) => {
				window.electronAPI.ipcRenderer.send("load-win", relPath);
			}, targetPage),
		]);
	} else {
		await page.reload({ waitUntil: "domcontentloaded" });
		await page
			.waitForFunction(
				() =>
					(!window.app || window.app.isInitialized) &&
					typeof window.switchView === "function",
				null,
				{ timeout: 5000 },
			)
			.catch(() => {});
	}

	return { app, page };
}

/**
 * Gets array of commands executed by yt-dlp/ffmpeg in page context.
 */
async function getExecutedCommands(page, minCount = 1, timeout = 5000) {
	if (minCount > 0) {
		await page
			.waitForFunction(
				(expected) =>
					(window.__executedCommands || []).length >= expected,
				minCount,
				{ timeout },
			)
			.catch(() => {});
	}
	return await page.evaluate(() => window.__executedCommands || []);
}

/**
 * Clears recorded executed commands.
 */
async function clearExecutedCommands(page) {
	await page.evaluate(() => {
		window.__executedCommands = [];
	});
}

module.exports = {
	launchApp,
	getExecutedCommands,
	clearExecutedCommands,
	DEFAULT_MOCK_METADATA,
};
