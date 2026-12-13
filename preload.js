const { contextBridge, ipcRenderer, shell, webFrame, webUtils } = require("electron");
const path = require("path");
const os = require("os");
const fs = require("fs");
const originalFs = require("original-fs");
const { exec, execSync, spawn, spawnSync } = require("child_process");
const crypto = require("crypto");
let YTDlpWrap;

function getYTDlpWrap() {
	if (YTDlpWrap) return YTDlpWrap;
	YTDlpWrap = require("yt-dlp-wrap-plus").default;
	if (typeof YTDlpWrap.createGetMessage !== "function") return YTDlpWrap;

	// Forward request errors, follow redirects, and send a User-Agent when downloading yt-dlp.
	const fetchWithRedirects = (url, redirectCount = 0) => {
		if (redirectCount > 10) {
			return Promise.reject(new Error("Too many redirects"));
		}
		return new Promise((resolve, reject) => {
			try {
				const client = url.startsWith("https") ? require("https") : require("http");
				const options = {
					headers: {
						"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36 ytDownloader",
						"Accept": "*/*",
					},
				};
				const req = client.get(url, options, (httpResponse) => {
					const { statusCode, headers } = httpResponse;
					httpResponse.on("error", (e) => reject(e));

					// Follow 3xx redirects
					if (statusCode >= 300 && statusCode < 400 && headers.location) {
						const nextUrl = new URL(headers.location, url).toString();
						httpResponse.resume(); // drain intermediate stream
						return resolve(fetchWithRedirects(nextUrl, redirectCount + 1));
					}

					// Reject on HTTP errors
					if (statusCode < 200 || statusCode >= 300) {
						httpResponse.resume();
						return reject(
							new Error(`HTTP ${statusCode}: ${httpResponse.statusMessage || "Download failed"}`),
						);
					}

					resolve(httpResponse);
				});
				req.on("error", (e) => reject(e));
			} catch (err) {
				reject(err);
			}
		});
	};

	YTDlpWrap.createGetMessage = function (url) {
		return fetchWithRedirects(url, 0);
	};
	return YTDlpWrap;
}
const isTest = process.env.NODE_ENV === "test" || process.env.YTDOWNLOADER_TEST === "true" || (process.argv && process.argv.includes("--is-test"));

function normalizeSignal(options, cancellationSignal) {
	let signalToUse = null;
	const localOpts = options ? { ...options } : {};
	const incomingSignal = localOpts.signal || cancellationSignal;

	if (incomingSignal) {
		if (incomingSignal instanceof AbortSignal) {
			signalToUse = incomingSignal;
		} else {
			const ac = new AbortController();
			signalToUse = ac.signal;
			if (incomingSignal.aborted) {
				ac.abort();
			} else if (typeof incomingSignal.addEventListener === "function") {
				incomingSignal.addEventListener("abort", () => ac.abort());
			}
		}
	}

	delete localOpts.signal;
	return { options: localOpts, signal: signalToUse };
}

function killProcessSafely(proc, signal) {
	if (!proc) return;
	try {
		if (process.platform === "win32" && proc.pid) {
			execSync(`taskkill /pid ${proc.pid} /T /F`, { stdio: "pipe" });
		} else {
			proc.kill(signal || "SIGKILL");
		}
	} catch (e) {
		try {
			proc.kill(signal || "SIGKILL");
		} catch (_) { }
	}
}

function getSafeCwd(explicitCwd) {
	if (explicitCwd) return explicitCwd;
	try {
		const home = os.homedir();
		if (home && path.isAbsolute(home)) {
			const dir = path.join(home, ".ytDownloader");
			if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
			fs.accessSync(dir, fs.constants.W_OK);
			return dir;
		}
	} catch (_) {}
	return os.tmpdir();
}

function prepareYTDlpOptions(options, cancellationSignal) {
	const { options: localOpts, signal: realSignal } = normalizeSignal(options, cancellationSignal);
	localOpts.cwd = getSafeCwd(localOpts.cwd);
	// Allow yt-dlp to invoke Electron's own binary (process.execPath) as Node.js
	localOpts.env = { ...process.env, ...localOpts.env, ELECTRON_RUN_AS_NODE: "1" };
	return { localOpts, realSignal };
}

// Keep background queues responsive while any download or encoder is running.
let activeChildren = 0;
function trackChild(child) {
	if (++activeChildren === 1) ipcRenderer.send("worker-activity", true);
	child.once("close", () => {
		if (--activeChildren === 0) ipcRenderer.send("worker-activity", false);
	});
}

function createYTDlpWrapInstance(binaryPath) {
	let instance;
	const getInstance = () => {
		if (!instance) {
			const Wrapper = getYTDlpWrap();
			instance = new Wrapper(binaryPath);
		}
		return instance;
	};
	return {
		exec: (args = [], options = {}, cancellationSignal) => {
			const { localOpts, realSignal } = prepareYTDlpOptions(options, cancellationSignal);
			const proc = getInstance().exec(args, localOpts, realSignal);
			trackChild(proc.ytDlpProcess);
			const spawnargs =
				proc.ytDlpProcess && proc.ytDlpProcess.spawnargs
					? [...proc.ytDlpProcess.spawnargs]
					: Array.isArray(args)
						? args
						: [];

			const procWrapper = {
				on: (event, cb) => {
					proc.on(event, (...eventArgs) => cb(...eventArgs));
					return procWrapper;
				},
				once: (event, cb) => {
					proc.once(event, (...eventArgs) => cb(...eventArgs));
					return procWrapper;
				},
				off: (event, cb) => {
					proc.off(event, (...eventArgs) => cb(...eventArgs));
					return procWrapper;
				},
				removeListener: (event, cb) => {
					proc.removeListener(event, (...eventArgs) => cb(...eventArgs));
					return procWrapper;
				},
				removeAllListeners: (event) => {
					proc.removeAllListeners(event);
					return procWrapper;
				},
				ytDlpProcess: {
					spawnargs: spawnargs,
					kill: (signal) => killProcessSafely(proc.ytDlpProcess, signal),
					get killed() {
						return proc.ytDlpProcess ? proc.ytDlpProcess.killed : false;
					},
					get pid() {
						return proc.ytDlpProcess ? proc.ytDlpProcess.pid : undefined;
					},
					stdout: {
						on: (event, cb) => {
							if (proc.ytDlpProcess && proc.ytDlpProcess.stdout) {
								proc.ytDlpProcess.stdout.on(event, (data) =>
									cb(typeof data === "string" ? data : data.toString()),
								);
							}
						},
					},
					stderr: {
						on: (event, cb) => {
							if (proc.ytDlpProcess && proc.ytDlpProcess.stderr) {
								proc.ytDlpProcess.stderr.on(event, (data) =>
									cb(typeof data === "string" ? data : data.toString()),
								);
							}
						},
					},
				},
				kill: (signal) => killProcessSafely(proc.ytDlpProcess || proc, signal),
				get killed() {
					return proc.ytDlpProcess ? proc.ytDlpProcess.killed : false;
				},
			};
			return procWrapper;
		},
		execPromise: (args = [], options = {}, cancellationSignal) => {
			const { localOpts, realSignal } = prepareYTDlpOptions(options, cancellationSignal);
			const promise = getInstance().execPromise(args, localOpts, realSignal);
			trackChild(promise.ytDlpProcess);
			return promise;
		},
		getExtractorTitles: () => {
			return getInstance().getExtractorTitles();
		},
		version: () => {
			return getInstance().version();
		},
	};
}

const YTDlpWrapBridge = {
	new: (binaryPath) => createYTDlpWrapInstance(binaryPath),
	downloadFromGithub: (filePath, version, platform, callback, build) =>
		getYTDlpWrap().downloadFromGithub(
			filePath,
			version,
			platform,
			(progress, downloaded, total) => {
				if (callback) callback(progress, downloaded, total);
			},
			build
		),
};

const spawnWrapper = (command, args = [], options = {}) => {
	const safeOpts = { ...options, cwd: getSafeCwd(options?.cwd) };
	const child = spawn(command, args, safeOpts);
	trackChild(child);
	const childWrapper = {
		stdout: {
			on: (event, cb) => {
				child.stdout?.on(event, (data) =>
					cb(typeof data === "string" ? data : data.toString()),
				);
			},
		},
		stderr: {
			on: (event, cb) => {
				child.stderr?.on(event, (data) =>
					cb(typeof data === "string" ? data : data.toString()),
				);
			},
		},
		on: (event, cb) => {
			child.on(event, (...eventArgs) => cb(...eventArgs));
			return childWrapper;
		},
		once: (event, cb) => {
			child.once(event, (...eventArgs) => cb(...eventArgs));
			return childWrapper;
		},
		off: (event, cb) => {
			child.off(event, (...eventArgs) => cb(...eventArgs));
			return childWrapper;
		},
		removeListener: (event, cb) => {
			child.removeListener(event, (...eventArgs) => cb(...eventArgs));
			return childWrapper;
		},
		removeAllListeners: (event) => {
			child.removeAllListeners(event);
			return childWrapper;
		},
		kill: (signal) => killProcessSafely(child, signal),
		get killed() {
			return child.killed;
		},
		get pid() {
			return child.pid;
		},
	};
	return childWrapper;
};

const envObj = { ...process.env };

contextBridge.exposeInMainWorld("electronAPI", {
	ipcRenderer: {
		send: (channel, ...args) => ipcRenderer.send(channel, ...args),
		on: (channel, listener) => {
			const sub = (event, ...args) => listener(event, ...args);
			ipcRenderer.on(channel, sub);
			return sub;
		},
		once: (channel, listener) => {
			ipcRenderer.once(channel, (event, ...args) => listener(event, ...args));
		},
		removeListener: (channel, listener) => {
			ipcRenderer.removeListener(channel, listener);
		},
		removeAllListeners: (channel) => {
			ipcRenderer.removeAllListeners(channel);
		},
		invoke: (channel, ...args) => ipcRenderer.invoke(channel, ...args),
	},
	shell: {
		openExternal: (url) => {
			if (isTest) {
				if (!global.__openedExternalUrls) global.__openedExternalUrls = [];
				global.__openedExternalUrls.push(url);
				return Promise.resolve();
			}
			return shell.openExternal(url);
		},
		getOpenedExternalUrls: () => (global.__openedExternalUrls ? [...global.__openedExternalUrls] : []),
		showItemInFolder: (p) => shell.showItemInFolder(p),
		openPath: (p) => shell.openPath(p),
	},
	clipboard: {
		readText: async () => {
			if (isTest) return window.__testClipboardText || "";
			return await ipcRenderer.invoke("clipboard-read-text");
		},
		writeText: async (text) => {
			if (isTest) {
				window.__testClipboardText = text;
			} else {
				await ipcRenderer.invoke("clipboard-write-text", text);
			}
		},
	},
	path: {
		join: (...args) => path.join(...args),
		extname: (p) => path.extname(p),
		basename: (p, ext) => path.basename(p, ext),
		dirname: (p) => path.dirname(p),
		resolve: (...args) => path.resolve(...args),
		parse: (p) => path.parse(p),
		format: (obj) => path.format(obj),
		isAbsolute: (p) => path.isAbsolute(p),
		normalize: (p) => path.normalize(p),
		relative: (from, to) => path.relative(from, to),
		sep: path.sep,
	},
	join: (...args) => path.join(...args),
	extname: (p) => path.extname(p),
	basename: (p, ext) => path.basename(p, ext),
	dirname: (p) => path.dirname(p),
	resolve: (...args) => path.resolve(...args),
	parse: (p) => path.parse(p),
	format: (obj) => path.format(obj),
	isAbsolute: (p) => path.isAbsolute(p),
	normalize: (p) => path.normalize(p),
	relative: (from, to) => path.relative(from, to),
	sep: path.sep,

	os: {
		arch: () => os.arch(),
		release: () => os.release(),
		platform: () => os.platform(),
		homedir: () => os.homedir(),
		tmpdir: () => os.tmpdir(),
		cpus: () => os.cpus(),
	},
	platform: () => os.platform(),
	homedir: () => os.homedir(),
	tmpdir: () => os.tmpdir(),
	cpus: () => os.cpus(),

	fs: {
		existsSync: (p) => fs.existsSync(p),
		readFileSync: (p, options) => fs.readFileSync(p, options),
		writeFileSync: (p, data, options) => fs.writeFileSync(p, data, options),
		mkdirSync: (p, options) => fs.mkdirSync(p, options),
		unlinkSync: (p) => fs.unlinkSync(p),
		copyFileSync: (src, dest, flags) => fs.copyFileSync(src, dest, flags),
		cpSync: (src, dest, options) => fs.cpSync ? fs.cpSync(src, dest, options) : null,
		accessSync: (p, mode) => fs.accessSync(p, mode),
		rmSync: (p, options) => fs.rmSync(p, options),
		readdirSync: (p, options) => fs.readdirSync(p, options),
		statSync: (p) => fs.statSync(p),
		lstatSync: (p) => fs.lstatSync(p),
		promises: {
			readFile: (p, options) => fs.promises.readFile(p, options),
			writeFile: (p, data, options) => fs.promises.writeFile(p, data, options),
			access: (p, mode) => fs.promises.access(p, mode),
			unlink: (p) => fs.promises.unlink(p),
			stat: (p) => fs.promises.stat(p),
			lstat: (p) => fs.promises.lstat(p),
			mkdir: (p, options) => fs.promises.mkdir(p, options),
			readdir: (p, options) => fs.promises.readdir(p, options),
		},
		constants: {
			W_OK: fs.constants.W_OK,
			F_OK: fs.constants.F_OK,
			R_OK: fs.constants.R_OK,
			X_OK: fs.constants.X_OK,
		},
		originalFs: {
			accessSync: (p, mode) => {
				try {
					return originalFs.accessSync(p, mode);
				} catch (e) {
					return fs.accessSync(p, mode);
				}
			},
		},
	},
	existsSync: (p) => fs.existsSync(p),
	readFileSync: (p, options) => fs.readFileSync(p, options),
	writeFileSync: (p, data, options) => fs.writeFileSync(p, data, options),
	mkdirSync: (p, options) => fs.mkdirSync(p, options),
	unlinkSync: (p) => fs.unlinkSync(p),
	chmodSync: (p, mode) => fs.chmodSync(p, mode),
	copyFileSync: (src, dest, flags) => fs.copyFileSync(src, dest, flags),
	cpSync: (src, dest, options) => fs.cpSync ? fs.cpSync(src, dest, options) : null,
	accessSync: (p, mode) => {
		try {
			return originalFs.accessSync(p, mode);
		} catch (e) {
			return fs.accessSync(p, mode);
		}
	},
	rmSync: (p, options) => fs.rmSync(p, options),
	readdirSync: (p, options) => fs.readdirSync(p, options),
	statSync: (p) => fs.statSync(p),
	lstatSync: (p) => fs.lstatSync(p),
	realpathSync: (p) => fs.realpathSync(p),
	promises: {
		cp: (src, dest, options) => fs.promises.cp(src, dest, options),
		copyFile: (src, dest) => fs.promises.copyFile(src, dest),
		readFile: (p, options) => fs.promises.readFile(p, options),
		writeFile: (p, data, options) => fs.promises.writeFile(p, data, options),
		access: (p, mode) => fs.promises.access(p, mode),
		unlink: (p) => fs.promises.unlink(p),
		stat: (p) => fs.promises.stat(p),
		lstat: (p) => fs.promises.lstat(p),
		mkdir: (p, options) => fs.promises.mkdir(p, options),
		readdir: (p, options) => fs.promises.readdir(p, options),
	},
	constants: {
		W_OK: fs.constants.W_OK,
		F_OK: fs.constants.F_OK,
		R_OK: fs.constants.R_OK,
		X_OK: fs.constants.X_OK,
	},

	spawn: spawnWrapper,
	spawnSync: (command, args, options) => spawnSync(command, args, options),
	exec: (command, options, callback) => exec(command, options, callback),
	execSync: (command, options) => execSync(command, { encoding: "utf-8", ...options }),
	si: {
		graphics: async () => ({ controllers: await require("systeminformation").gpu() }),
	},
	crypto: {
		randomUUID: () => crypto.randomUUID(),
		randomBytes: (size) => crypto.randomBytes(size),
	},
	YTDlpWrap: YTDlpWrapBridge,
	getEnv: (key) => process.env[key],
	env: envObj,
	setEnv: (key, value) => {
		process.env[key] = value;
		envObj[key] = value;
	},
	isTest: process.env.NODE_ENV === "test" || process.argv.includes("--is-test") || process.env.YTDOWNLOADER_TEST === "true",
	windowsStore: process.windowsStore,
	execPath: process.execPath,
	__dirname: path.join(__dirname, "html"),
	webFrame: {
		setZoomFactor: (factor) => webFrame.setZoomFactor(factor),
		getZoomFactor: () => webFrame.getZoomFactor(),
	},
	webUtils: {
		getPathForFile: (file) => webUtils.getPathForFile(file),
	},
});
