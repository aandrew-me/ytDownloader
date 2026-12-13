import { test, expect } from "@playwright/test";
import { formatVideoCodec, buildCodecFilter, getJsRuntimePath, timeToSeconds } from "../src/utils.js";

test.describe("formatVideoCodec", () => {
	test("maps AVC/H.264 codecs properly", () => {
		expect(formatVideoCodec("avc1.640028")).toBe("H.264");
		expect(formatVideoCodec("avc1.4d401f")).toBe("H.264");
		expect(formatVideoCodec("avc3.640028")).toBe("H.264");
		expect(formatVideoCodec("h264")).toBe("H.264");
	});

	test("maps AV1 codecs properly", () => {
		expect(formatVideoCodec("av01.0.08M.08")).toBe("AV1");
		expect(formatVideoCodec("av1")).toBe("AV1");
	});

	test("maps VP9 and VP8 codecs properly", () => {
		expect(formatVideoCodec("vp9")).toBe("VP9");
		expect(formatVideoCodec("vp09.00.51.08.01.01.01.01.00")).toBe("VP9");
		expect(formatVideoCodec("vp8")).toBe("VP8");
		expect(formatVideoCodec("vp08")).toBe("VP8");
	});

	test("maps HEVC/H.265 codecs properly", () => {
		expect(formatVideoCodec("hev1.1.6.L93.B0")).toBe("H.265");
		expect(formatVideoCodec("hvc1.1.6.L93.B0")).toBe("H.265");
		expect(formatVideoCodec("hevc")).toBe("H.265");
		expect(formatVideoCodec("h265")).toBe("H.265");
	});

	test("maps MPEG-4, ProRes, Theora and other codecs properly", () => {
		expect(formatVideoCodec("mp4v.20.3")).toBe("MPEG-4");
		expect(formatVideoCodec("prores")).toBe("ProRes");
		expect(formatVideoCodec("theora")).toBe("Theora");
	});

	test("handles edge cases (null, empty, none, unknown)", () => {
		expect(formatVideoCodec(null)).toBe("");
		expect(formatVideoCodec(undefined)).toBe("");
		expect(formatVideoCodec("")).toBe("");
		expect(formatVideoCodec("none")).toBe("");
		expect(formatVideoCodec("custom_codec.123")).toBe("custom_codec");
	});
});

test.describe("buildCodecFilter", () => {
	test("generates regex filter for vp9", () => {
		expect(buildCodecFilter("vp9")).toBe("[vcodec~='(?i)^vp0?9']");
	});

	test("generates prefix filter for other codecs", () => {
		expect(buildCodecFilter("avc1")).toBe("[vcodec^=avc1]");
		expect(buildCodecFilter("av01")).toBe("[vcodec^=av01]");
		expect(buildCodecFilter("mp4v")).toBe("[vcodec^=mp4v]");
	});

	test("falls back to avc1 (H.264) when codec is not specified", () => {
		expect(buildCodecFilter()).toBe("[vcodec^=avc1]");
		expect(buildCodecFilter(null)).toBe("[vcodec^=avc1]");
		expect(buildCodecFilter("")).toBe("[vcodec^=avc1]");
	});
});

test.describe("getJsRuntimePath macOS", () => {
	function mockPaths(exists) {
		return {
			async invoke(channel, path) {
				expect(channel).toBe("access-path");
				return exists(path);
			},
		};
	}

	test("resolves deno if present on macOS", async () => {
		const originalWindow = global.window;
		global.window = {
			electronAPI: {
				env: {},
				platform: () => "darwin",
				__dirname: "/app/html",
				windowsStore: false,
				homedir: () => "/Users/test",
				join: (...parts) => parts.join("/"),
				ipcRenderer: mockPaths((p) => p === "/opt/homebrew/bin/deno"),
			},
		};
		try {
			expect(await getJsRuntimePath()).toBe("deno:/opt/homebrew/bin/deno");
		} finally {
			global.window = originalWindow;
		}
	});

	test("falls back to node if deno is absent on macOS", async () => {
		const originalWindow = global.window;
		global.window = {
			electronAPI: {
				env: {},
				platform: () => "darwin",
				__dirname: "/app/html",
				windowsStore: false,
				homedir: () => "/Users/test",
				join: (...parts) => parts.join("/"),
				ipcRenderer: mockPaths((p) => p === "/usr/local/bin/node"),
			},
		};
		try {
			expect(await getJsRuntimePath()).toBe("node:/usr/local/bin/node");
		} finally {
			global.window = originalWindow;
		}
	});

	test("resolves user ~/.deno/bin/deno if present on macOS", async () => {
		const originalWindow = global.window;
		global.window = {
			electronAPI: {
				env: {},
				platform: () => "darwin",
				__dirname: "/app/html",
				windowsStore: false,
				homedir: () => "/Users/test",
				join: (...parts) => parts.join("/"),
				ipcRenderer: mockPaths((p) => p === "/Users/test/.deno/bin/deno"),
			},
		};
		try {
			expect(await getJsRuntimePath()).toBe("deno:/Users/test/.deno/bin/deno");
		} finally {
			global.window = originalWindow;
		}
	});

	test("resolves runtime via asynchronous command -v fallback if not in standard locations", async () => {
		const originalWindow = global.window;
		global.window = {
			electronAPI: {
				env: {},
				platform: () => "darwin",
				__dirname: "/app/html",
				windowsStore: false,
				homedir: () => "/Users/test",
				join: (...parts) => parts.join("/"),
				ipcRenderer: mockPaths((p) => p === "/custom/path/deno"),
				exec: (cmd, options, done) => done(null, cmd.includes("deno") ? "/custom/path/deno\n" : ""),
			},
		};
		try {
			expect(await getJsRuntimePath()).toBe("deno:/custom/path/deno");
		} finally {
			global.window = originalWindow;
		}
	});

	test("falls back to Electron execPath when no system or bundled node exists", async () => {
		const originalWindow = global.window;
		global.window = {
			electronAPI: {
				env: {},
				platform: () => "win32",
				__dirname: "C:\\app\\html",
				windowsStore: false,
				homedir: () => "C:\\Users\\test",
				execPath: "C:\\app\\YTDownloader.exe",
				join: (...parts) => parts.join("\\"),
				ipcRenderer: mockPaths((p) => p === "C:\\app\\YTDownloader.exe"),
			},
		};
		try {
			expect(await getJsRuntimePath()).toBe("node:C:\\app\\YTDownloader.exe");
		} finally {
			global.window = originalWindow;
		}
	});

	test("prefers system deno/node over Electron execPath on macOS", async () => {
		const originalWindow = global.window;
		global.window = {
			electronAPI: {
				env: {},
				platform: () => "darwin",
				__dirname: "/app/html",
				windowsStore: false,
				homedir: () => "/Users/test",
				execPath: "/Applications/YTDownloader.app/Contents/MacOS/YTDownloader",
				join: (...parts) => parts.join("/"),
				ipcRenderer: mockPaths((p) =>
						p === "/Applications/YTDownloader.app/Contents/MacOS/YTDownloader" ||
						p === "/opt/homebrew/bin/deno" ||
						p === "/usr/local/bin/node"),
			},
		};
		try {
			expect(await getJsRuntimePath()).toBe("deno:/opt/homebrew/bin/deno");
		} finally {
			global.window = originalWindow;
		}
	});
});

test.describe("timeToSeconds", () => {
	test("parses HH:MM:SS, MM:SS, and seconds with decimals", () => {
		expect(timeToSeconds("01:23:45")).toBe(5025);
		expect(timeToSeconds("00:01:30")).toBe(90);
		expect(timeToSeconds("10:20")).toBe(620);
		expect(timeToSeconds("45")).toBe(45);
		expect(timeToSeconds("00:00:01.92")).toBeCloseTo(1.92);
		expect(timeToSeconds("01:30.5")).toBeCloseTo(90.5);
	});

	test("handles null, empty, and invalid strings gracefully", () => {
		expect(timeToSeconds("")).toBe(0);
		expect(timeToSeconds(null)).toBe(0);
		expect(timeToSeconds(undefined)).toBe(0);
	});

	test("correctly computes section duration from rangeCmd", () => {
		const computeDuration = (rangeCmd, totalDuration) => {
			const clean = rangeCmd.replace(/^\*/, "");
			const parts = clean.split("-");
			const startSec = timeToSeconds(parts[0]);
			const endSec = parts[1] === "inf" ? (totalDuration || 0) : timeToSeconds(parts[1]);
			return Math.max(0, endSec - startSec);
		};

		expect(computeDuration("*00:10-00:20", 120)).toBe(10);
		expect(computeDuration("*10-25", 120)).toBe(15);
		expect(computeDuration("*00:30-inf", 120)).toBe(90);
		expect(computeDuration("*01:00:00-01:30:00", 7200)).toBe(1800);
	});
});
