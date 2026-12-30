/**
 * Utility functions for YTDownloader renderer process
 */

export function notifyDownload(body, icon, onClick) {
	if (window.electronAPI.isTest) return;
	const notification = new Notification("ytDownloader", { body, icon });
	notification.onclick = onClick;
}

/**
 * Shorthand helper for document.getElementById
 * @param {string} id
 * @returns {HTMLElement | null}
 */
export function getId(id) {
	return document.getElementById(id);
}

export async function getYtDlpVersion(executablePath) {
	try {
		const child = window.electronAPI.spawn(executablePath, ["--ignore-config", "--version"], {
			timeout: 3500,
			killSignal: "SIGKILL",
			stdio: ["ignore", "pipe", "ignore"],
			windowsHide: true,
		});
		const version = await new Promise((resolve, reject) => {
			let output = "";
			child.stdout.on("data", (chunk) => {
				if (output.length <= 1024 * 1024) output += chunk;
			});
			child.once("error", reject);
			child.once("close", (code) => {
				resolve(code === 0 && output.length <= 1024 * 1024 ? output.trim() : "");
			});
		});
		return /^\d{4}\.\d{2}\.\d{2}/.test(version) ? version : "";
	} catch (error) {
		console.warn("Could not read the yt-dlp version:", error);
		return "";
	}
}

export function canAccessPath(path, mode) {
	return window.electronAPI.ipcRenderer.invoke("access-path", path, mode);
}

export function firstOutputLine(command) {
	return new Promise((resolve) => {
		window.electronAPI.exec(command, { timeout: 3500, windowsHide: true }, (error, stdout) => {
			resolve(error ? "" : stdout.split(/\r?\n/)[0].trim());
		});
	});
}

export function findSystemYtDlp() {
	return firstOutputLine(window.electronAPI.platform() === "win32" ? "where yt-dlp" : "command -v yt-dlp");
}

export async function selectCustomYtDlp(showInvalidSelection) {
	const executablePath = await window.electronAPI.ipcRenderer.invoke("select-ytdlp-file");
	if (!executablePath) return null;
	if (!(await getYtDlpVersion(executablePath))) {
		showInvalidSelection();
		return null;
	}

	localStorage.setItem("ytdlpCustomPath", executablePath);
	localStorage.setItem("ytdlpSource", "custom");
	return executablePath;
}

/**
 * Escapes unsafe HTML characters in a string
 * @param {string} str
 * @returns {string}
 */
export function escapeHtml(str) {
	return String(str || "")
		.replace(/&/g, "&amp;")
		.replace(/</g, "&lt;")
		.replace(/>/g, "&gt;")
		.replace(/"/g, "&quot;")
		.replace(/'/g, "&#039;");
}

/**
 * Displays a temporary popup toast notification
 * @param {string} text
 * @param {boolean} [isError=false]
 */
export function showPopup(text, isError = false) {
	let popupContainer = document.getElementById("popupContainer");
	if (!popupContainer) {
		popupContainer = document.createElement("div");
		popupContainer.id = "popupContainer";
		popupContainer.className = "popup-container";
		document.body.appendChild(popupContainer);
	}

	const popup = document.createElement("span");
	popup.textContent = text;
	popup.classList.add("popup-item");
	popup.style.background = isError ? "#ff6b6b" : "#54abde";

	if (isError) {
		popup.classList.add("popup-error");
	}

	popupContainer.appendChild(popup);

	setTimeout(() => {
		popup.style.opacity = "0";
		setTimeout(() => {
			popup.remove();
			if (popupContainer.childElementCount === 0) {
				popupContainer.remove();
			}
		}, 400);
	}, 2200);
}

/**
 * Formats a byte number into human-readable string (e.g. 1.5 MB)
 * @param {number} bytes
 * @returns {string}
 */
export function formatBytes(bytes) {
	if (!bytes || bytes === 0) return "0 B";
	const k = 1024;
	const sizes = ["B", "KB", "MB", "GB", "TB", "PB"];
	const i = Math.min(Math.floor(Math.log(bytes) / Math.log(k)), sizes.length - 1);
	return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + " " + sizes[i];
}

/**
 * Formats seconds into HH:MM:SS or MM:SS format
 * @param {number | null | undefined} duration
 * @returns {string}
 */
export function formatTime(duration) {
	if (duration === null || duration === undefined) return "";
	const seconds = Number(duration);
	if (isNaN(seconds)) return "00:00";

	const hrs = Math.floor(seconds / 3600);
	const mins = Math.floor((seconds % 3600) / 60);
	const secs = Math.floor(seconds % 60);

	const pad = (num) => String(num).padStart(2, "0");

	if (hrs > 0) {
		return `${hrs}:${pad(mins)}:${pad(secs)}`;
	}
	return `${pad(mins)}:${pad(secs)}`;
}

/**
 * Locates the ffmpeg directory path (containing bin/ffmpeg and bin/ffprobe).
 * @returns {Promise<string>}
 */
export async function findFfmpeg() {
	const { env, platform, __dirname, windowsStore, homedir, promises, join, dirname } = window.electronAPI;

	// Priority 1: Environment Variable
	if (env && env.YTDOWNLOADER_FFMPEG_PATH) {
		if (await canAccessPath(env.YTDOWNLOADER_FFMPEG_PATH)) {
			return env.YTDOWNLOADER_FFMPEG_PATH;
		}
		throw new Error(
			"YTDOWNLOADER_FFMPEG_PATH is set, but no file exists there.",
		);
	}

	// Priority 2: User-selected system ffmpeg
	const ffmpegSource = localStorage.getItem("ffmpegSource") || "bundled";
	if (ffmpegSource === "system") {
		try {
			const sysPath = await firstOutputLine(platform() === "win32"
				? "where ffmpeg"
				: "command -v ffmpeg || which ffmpeg");
			if (sysPath && await canAccessPath(sysPath)) {
				return dirname(sysPath);
			}
		} catch {
			console.warn(
				"System ffmpeg not found in PATH; falling back to bundled.",
			);
		}
	}

	// Priority 3: Bundled ffmpeg
	const bundledDir = join(__dirname, "..", "ffmpeg");
	const isWin = platform() === "win32";
	const ffmpegName = isWin ? "ffmpeg.exe" : "ffmpeg";
	const bundledFfmpegFile = join(bundledDir, "bin", ffmpegName);

	// MS Store packages run in a restricted WindowsApps container where executing binaries fails
	if (windowsStore) {
		const targetDir = join(homedir(), ".ytDownloader", "ffmpeg");
		const targetFfmpegFile = join(targetDir, "bin", ffmpegName);

		if (!await canAccessPath(targetFfmpegFile)) {
			if (await canAccessPath(bundledDir)) {
				try {
					await promises.cp(bundledDir, targetDir, {
						recursive: true,
						dereference: true,
					});
				} catch {
					console.error("Failed to copy bundled ffmpeg.");
					return "";
				}
			} else {
				return "";
			}
		}

		return join(targetDir, "bin");
	}

	if (await canAccessPath(bundledFfmpegFile)) {
		return join(bundledDir, "bin");
	}

	// Fallback if existing copy is present in ~/.ytDownloader
	const fallbackDir = join(homedir(), ".ytDownloader", "ffmpeg", "bin");
	if (await canAccessPath(join(fallbackDir, ffmpegName))) {
		return fallbackDir;
	}

	return "";
}

/**
 * Ensures shared libraries are loadable on Linux by setting LD_LIBRARY_PATH
 * @param {string} ffmpegPath
 */
export async function ensureFfmpegLibsLoadable(ffmpegPath) {
	const { env, platform, join, setEnv } = window.electronAPI;
	if (platform() !== "linux" || !ffmpegPath) {
		return;
	}

	const libDir = join(ffmpegPath, "..", "lib");
	if (!await canAccessPath(libDir)) {
		return;
	}

	const current = env ? env.LD_LIBRARY_PATH : undefined;
	if (current) {
		if (!current.split(":").includes(libDir)) {
			setEnv("LD_LIBRARY_PATH", `${libDir}:${current}`);
		}
	} else {
		setEnv("LD_LIBRARY_PATH", libDir);
	}
}

/**
 * Returns full path to the ffmpeg executable.
 * @returns {string}
 */
export function getFfmpegPath() {
	const isTestMode = Boolean(window.electronAPI && window.electronAPI.isTest);
	if (isTestMode && (window.__mockYtDlp || window.__mockSpawn || window.__mockFfmpeg)) return "ffmpeg";

	const { env, fs, path, os } = window.electronAPI;
	if (
		env &&
		env.YTDOWNLOADER_FFMPEG_PATH &&
		fs.existsSync(env.YTDOWNLOADER_FFMPEG_PATH)
	) {
		return env.YTDOWNLOADER_FFMPEG_PATH;
	}

	const dir = window.AppBinaries?.ffmpegPath;
	if (!dir) return "";
	const ext = os.platform() === "win32" ? ".exe" : "";
	return path.join(dir, "ffmpeg" + ext);
}

/**
 * Returns full path to the ffprobe executable.
 * @returns {string}
 */
export function getFfprobePath() {
	const isTestMode = Boolean(window.electronAPI && window.electronAPI.isTest);
	if (isTestMode && (window.__mockYtDlp || window.__mockSpawn || window.__mockFfmpeg)) return "ffprobe";

	const { env, fs, path, os } = window.electronAPI;
	if (
		env &&
		env.YTDOWNLOADER_FFMPEG_PATH &&
		fs.existsSync(env.YTDOWNLOADER_FFMPEG_PATH)
	) {
		const dir = path.dirname(env.YTDOWNLOADER_FFMPEG_PATH);
		const ext = os.platform() === "win32" ? ".exe" : "";
		return path.join(dir, "ffprobe" + ext);
	}

	const dir = window.AppBinaries?.ffmpegPath;
	if (!dir) return "";
	const ext = os.platform() === "win32" ? ".exe" : "";
	return path.join(dir, "ffprobe" + ext);
}

/**
 * Determines the JavaScript runtime path for yt-dlp.
 * @returns {Promise<string>}
 */
export async function getJsRuntimePath() {
	const { env, platform, __dirname, windowsStore, homedir, promises, join, execPath } = window.electronAPI;
	const exeName = "node";

	// Priority 1: Environment Variable (Node)
	if (env && env.YTDOWNLOADER_NODE_PATH) {
		if (await canAccessPath(env.YTDOWNLOADER_NODE_PATH)) {
			return `node:${env.YTDOWNLOADER_NODE_PATH}`;
		}

		return "";
	}

	// Priority 2: Environment Variable (Deno)
	if (env && env.YTDOWNLOADER_DENO_PATH) {
		if (await canAccessPath(env.YTDOWNLOADER_DENO_PATH)) {
			return `deno:${env.YTDOWNLOADER_DENO_PATH}`;
		}

		return "";
	}

	// Priority 3: System-installed Deno / Node (macOS)
	if (platform() === "darwin") {
		const userDeno = homedir ? join(homedir(), ".deno", "bin", "deno") : "";
		const possiblePaths = [
			["deno", "/opt/homebrew/bin/deno"],
			["deno", "/usr/local/bin/deno"],
			["deno", userDeno],
			["deno", "/opt/local/bin/deno"],
			["node", "/opt/homebrew/bin/node"],
			["node", "/usr/local/bin/node"],
			["node", "/opt/local/bin/node"],
		];

		for (const [runtime, p] of possiblePaths) {
			if (p && await canAccessPath(p)) {
				return `${runtime}:${p}`;
			}
		}

		for (const runtime of ["deno", "node"]) {
			const path = await firstOutputLine("command -v " + runtime + " || which " + runtime);
			if (path && await canAccessPath(path)) return runtime + ":" + path;
		}

		console.log("No system JS runtime found on macOS; checking Electron runtime.");
	}

	// Priority 4: Reuse Electron's own Node.js runtime (invoked with ELECTRON_RUN_AS_NODE=1)
	if (execPath && await canAccessPath(execPath)) {
		return `${exeName}:${execPath}`;
	}

	// Priority 5: Bundled Node Runtime fallback
	const isWin = platform() === "win32";
	const nodeName = isWin ? "node.exe" : "node";

	const bundledNodePath = join(__dirname, "..", nodeName);

	// MS Store packages run in a restricted WindowsApps container
	if (windowsStore) {
		const targetDir = join(homedir(), ".ytDownloader");
		const targetNodeFile = join(targetDir, nodeName);

		if (await canAccessPath(targetNodeFile)) {
			return `${exeName}:${targetNodeFile}`;
		}

		if (await canAccessPath(bundledNodePath)) {
			if (!await canAccessPath(targetDir)) {
				await promises.mkdir(targetDir, {recursive: true});
			}

			try {
				await promises.copyFile(bundledNodePath, targetNodeFile);
			} catch {
				console.error("Failed to copy bundled Node runtime.");
				return "";
			}

			return `${exeName}:${targetNodeFile}`;
		}

		return "";
	}

	if (await canAccessPath(bundledNodePath)) {
		return `${exeName}:${bundledNodePath}`;
	}

	const fallbackNodePath = join(homedir(), ".ytDownloader", nodeName);
	if (await canAccessPath(fallbackNodePath)) {
		return `${exeName}:${fallbackNodePath}`;
	}

	return "";
}

/**
 * Maps raw video codec strings (e.g. avc1, av01, vp9) into user-friendly display names (e.g. H.264, AV1, VP9)
 * @param {string | null | undefined} codec
 * @returns {string}
 */
export function formatVideoCodec(codec) {
	if (!codec || codec === "none") return "";
	const lower = codec.toLowerCase();
	if (lower.startsWith("avc1") || lower.startsWith("avc") || lower.startsWith("h264")) return "H.264";
	if (lower.startsWith("av01") || lower.startsWith("av1")) return "AV1";
	if (lower.startsWith("vp9") || lower.startsWith("vp09")) return "VP9";
	if (lower.startsWith("vp8") || lower.startsWith("vp08")) return "VP8";
	if (lower.startsWith("hev1") || lower.startsWith("hvc1") || lower.startsWith("hevc") || lower.startsWith("h265")) return "H.265";
	if (lower.startsWith("mp4v")) return "MPEG-4";
	if (lower.startsWith("prores")) return "ProRes";
	if (lower.startsWith("theora")) return "Theora";
	return codec.split(".")[0];
}

/**
 * Builds a yt-dlp format filter string for the preferred video codec.
 * Defaults to "avc1" (H.264) if no codec is specified or found in localStorage.
 * @param {string | null | undefined} [preferredCodec]
 * @returns {string}
 */
export function buildCodecFilter(preferredCodec) {
	const codec =
		preferredCodec ||
		(typeof localStorage !== "undefined"
			? localStorage.getItem("preferredVideoCodec")
			: null) ||
		"avc1";
	return codec === "vp9"
		? "[vcodec~='(?i)^vp0?9']"
		: `[vcodec^=${codec}]`;
}

/**
 * Formats bitrate in kbps into a readable string (e.g. "2500 kbps")
 * @param {number | string | null | undefined} bitrate
 * @returns {string}
 */
export function formatBitrate(bitrate) {
	const num = Number(bitrate);
	if (!num || isNaN(num) || num <= 0) return "";
	return `${Math.round(num)} kbps`;
}

/**
 * Determines whether a yt-dlp format object contains an audio stream.
 * @param {object | null | undefined} format
 * @returns {boolean}
 */
export function formatHasAudio(format) {
	if (!format) return false;
	return format.acodec !== "none";
}

/**
 * Checks whether auto-scrolling to active download items is enabled.
 * @returns {boolean}
 */
export function isAutoScrollEnabled() {
	return localStorage.getItem("autoScrollDownloads") !== "false";
}

/**
 * Sets auto-scroll preference and synchronizes UI toggles.
 * @param {boolean} enabled
 */
export function setAutoScrollEnabled(enabled) {
	localStorage.setItem("autoScrollDownloads", enabled ? "true" : "false");
	document.querySelectorAll(".autoscroll-toggle-btn").forEach((btn) => {
		btn.classList.toggle("active", enabled);
	});
	const prefCb = document.getElementById("autoScrollDownloads");
	if (prefCb && prefCb.checked !== enabled) {
		prefCb.checked = enabled;
	}
}

/**
 * Smoothly scrolls an element into view if auto-scroll is enabled.
 * @param {HTMLElement | null} element
 */
export function scrollItemIntoView(element) {
	if (!element || !isAutoScrollEnabled()) return;
	element.scrollIntoView({ behavior: "smooth", block: "center" });
}

/**
 * Converts a timestamp string (HH:MM:SS, MM:SS, or SS) to seconds.
 * @param {string} timeStr
 * @returns {number}
 */
export function timeToSeconds(timeStr) {
	if (!timeStr) return 0;
	const parts = timeStr.trim().split(":").map(parseFloat);
	if (parts.length === 3) {
		return (parts[0] || 0) * 3600 + (parts[1] || 0) * 60 + (parts[2] || 0);
	} else if (parts.length === 2) {
		return (parts[0] || 0) * 60 + (parts[1] || 0);
	} else if (parts.length === 1) {
		return parts[0] || 0;
	}
	return 0;
}

/**
 * Splits a command-line argument string into an array of arguments,
 * respecting single quotes, double quotes, and backslash escapes.
 * Enclosing quotes are stripped so arguments can be safely passed to spawn().
 *
 * @param {string} str The raw arguments string.
 * @returns {string[]} An array of parsed arguments.
 */
export function parseCustomArgs(str) {
	if (!str || typeof str !== "string") return [];
	const tokens = [];
	let current = "";
	let inSingle = false;
	let inDouble = false;
	let hasToken = false;

	for (let i = 0; i < str.length; i++) {
		const char = str[i];

		if (char === "\\") {
			const nextChar = str[i + 1];
			// Inside single quotes: backslash is always literal
			if (inSingle) {
				current += char;
				hasToken = true;
			} else if (inDouble) {
				// Inside double quotes: only escape quotes and backslashes (preserves Windows paths)
				if (nextChar === '"' || nextChar === "\\") {
					current += nextChar;
					i++;
					hasToken = true;
				} else {
					current += char;
					hasToken = true;
				}
			} else {
				// Outside quotes: escape quotes, whitespace, or backslashes
				if (nextChar === '"' || nextChar === "'" || nextChar === "\\" || /\s/.test(nextChar)) {
					current += nextChar;
					i++;
					hasToken = true;
				} else {
					current += char;
					hasToken = true;
				}
			}
			continue;
		}

		if (char === "'" && !inDouble) {
			inSingle = !inSingle;
			hasToken = true;
			continue;
		}

		if (char === '"' && !inSingle) {
			inDouble = !inDouble;
			hasToken = true;
			continue;
		}

		if (/\s/.test(char) && !inSingle && !inDouble) {
			if (hasToken) {
				tokens.push(current);
				current = "";
				hasToken = false;
			}
			continue;
		}

		current += char;
		hasToken = true;
	}

	if (hasToken) {
		tokens.push(current);
	}

	return tokens;
}

const PLAYLIST_BLOCKED_FLAGS = new Set([
	"-o",
	"--output",
	"--no-playlist",
	"--yes-playlist",
	"-I",
	"--playlist-items",
	"--playlist-start",
	"--playlist-end",
	"--playlist-reverse",
	"--playlist-random",
]);

const PLAYLIST_PARAM_FLAGS = new Set([
	"-o",
	"--output",
	"-I",
	"--playlist-items",
	"--playlist-start",
	"--playlist-end",
]);

/**
 * Filters out yt-dlp arguments that would conflict with playlist directory
 * structure, indexing, or batch ranges.
 *
 * @param {string[]} args Parsed argument array.
 * @returns {string[]} Safe arguments for playlist downloads.
 */
export function filterPlaylistArgs(args = []) {
	if (!Array.isArray(args)) return [];
	const safeArgs = [];
	for (let i = 0; i < args.length; i++) {
		const arg = args[i];
		const flagName = arg.includes("=") ? arg.split("=")[0] : arg;

		// Block full flag or short option with attached value (e.g. -oTemplate or -I1:5)
		const isShortAttached =
			!arg.startsWith("--") && (arg.startsWith("-o") || arg.startsWith("-I")) && arg.length > 2;

		if (PLAYLIST_BLOCKED_FLAGS.has(flagName) || isShortAttached) {
			// If flag takes a parameter in the next token (e.g. -o path), skip that value too
			if (
				PLAYLIST_PARAM_FLAGS.has(flagName) &&
				!arg.includes("=") &&
				!isShortAttached &&
				i + 1 < args.length &&
				!args[i + 1].startsWith("-")
			) {
				i++;
			}
			continue;
		}
		safeArgs.push(arg);
	}
	return safeArgs;
}

// Electron copies AbortSignal as a plain object. Proxy the subscription instead.
export function bridgeAbortSignal(signal) {
	return {
		aborted: signal.aborted,
		subscribe(abort) {
			if (signal.aborted) {
				abort();
				return;
			}
			signal.addEventListener("abort", abort, { once: true });
			return () => signal.removeEventListener("abort", abort);
		},
	};
}
