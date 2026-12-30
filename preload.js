const { contextBridge, ipcRenderer, shell, webFrame, webUtils } = require("electron");
const path = require("path");
const os = require("os");
const fs = require("fs");
const originalFs = require("original-fs");
const { exec, execSync, spawn, spawnSync } = require("child_process");
const crypto = require("crypto");
let YTDlpWrap;

function getYTDlpWrap() {
	return YTDlpWrap ??= require("yt-dlp-wrap-plus").default;
}
const isTest = process.env.NODE_ENV === "test" || process.env.YTDOWNLOADER_TEST === "true" || (process.argv && process.argv.includes("--is-test"));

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

function prepareYTDlpOptions(options, cancellation) {
	const { signal = cancellation, ...localOpts } = options ?? {};
	let realSignal = null;
	let unsubscribe;
	if (signal instanceof AbortSignal) {
		realSignal = signal;
	} else if (signal) {
		const controller = new AbortController();
		realSignal = controller.signal;
		if (signal.aborted) controller.abort();
		else unsubscribe = signal.subscribe?.(() => controller.abort());
	}
	localOpts.cwd = getSafeCwd(localOpts.cwd);
	// Allow yt-dlp to invoke Electron's own binary (process.execPath) as Node.js
	localOpts.env = { ...process.env, ...localOpts.env, ELECTRON_RUN_AS_NODE: "1" };
	return { localOpts, realSignal, unsubscribe };
}

function bridgeAbortError(error) {
	return error?.code === "ABORT_ERR"
		? { name: error.name, code: error.code, message: error.message }
		: error;
}

// Keep background queues responsive while any download or encoder is running.
let activeChildren = 0;
function trackChild(child, unsubscribe) {
	if (!child) {
		unsubscribe?.();
		return;
	}
	if (++activeChildren === 1) ipcRenderer.send("worker-activity", true);
	child.once("close", () => {
		if (--activeChildren === 0) ipcRenderer.send("worker-activity", false);
		unsubscribe?.();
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
		// Check for explicitly requested configs without downloading.
		// Verbose output can include credentials. Never forward it to the renderer.
		canUseBreakMatchFilters: async (args, cancellationSignal) => {
			const { localOpts, realSignal, unsubscribe } = prepareYTDlpOptions({ shell: false }, cancellationSignal);
			try {
				const probe = getInstance().execPromise(["--ignore-config", "--verbose", "--help", ...args], localOpts, realSignal);
				let diagnostics = "";
				probe.ytDlpProcess?.stderr?.on("data", chunk => { diagnostics += chunk; });
				await probe;
				// The retry builder checks CLI options. Only detect external configs here.
				return /^\[debug\] Command-line config: [^\r\n]+$/.test(diagnostics.trim());
			} catch {
				return false;
			} finally {
				unsubscribe?.();
			}
		},
		exec: (args = [], options = {}, cancellationSignal) => {
			const { localOpts, realSignal, unsubscribe } = prepareYTDlpOptions(options, cancellationSignal);
			let proc;
			try {
				// yt-dlp otherwise treats the download destination (-P) as a config directory.
				proc = getInstance().exec(["--ignore-config", ...args], localOpts, realSignal);
			} catch (error) {
				unsubscribe?.();
				throw error;
			}
			trackChild(proc.ytDlpProcess, unsubscribe);
			const spawnargs =
				proc.ytDlpProcess && proc.ytDlpProcess.spawnargs
					? [...proc.ytDlpProcess.spawnargs]
					: Array.isArray(args)
						? args
						: [];

			const procWrapper = {
				on: (event, cb) => {
					proc.on(event, (...eventArgs) => {
					if (event === "error") cb(bridgeAbortError(eventArgs[0]));
					else cb(...eventArgs);
				});
					return procWrapper;
				},
				once: (event, cb) => {
					proc.once(event, (...eventArgs) => {
					if (event === "error") cb(bridgeAbortError(eventArgs[0]));
					else cb(...eventArgs);
				});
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
			const { localOpts, realSignal, unsubscribe } = prepareYTDlpOptions(options, cancellationSignal);
			let promise;
			try {
				promise = getInstance().execPromise(["--ignore-config", ...args], localOpts, realSignal);
			} catch (error) {
				unsubscribe?.();
				throw error;
			}
			trackChild(promise.ytDlpProcess, unsubscribe);
			return promise.catch((error) => { throw bridgeAbortError(error); });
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
	downloadFromGithub: (filePath, version, platform, callback, build, asset) =>
		getYTDlpWrap().downloadFromGithub(
			filePath,
			version,
			platform,
			(progress, downloaded, total) => {
				if (callback) callback(progress, downloaded, total);
			},
			build,
			asset,
		),
};

function spawnTracked(command, args, options) {
	const safeOpts = { ...options, cwd: getSafeCwd(options?.cwd) };
	const child = spawn(command, args, safeOpts);
	trackChild(child);
	return child;
}

const spawnWrapper = (command, args = [], options = {}) => {
	const child = spawnTracked(command, args, options);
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
	subscriptions: {
		list: () => ipcRenderer.invoke("subscriptions:list"),
		create: (input) => ipcRenderer.invoke("subscriptions:create", input),
		update: (id, changes) => ipcRenderer.invoke("subscriptions:update", id, changes),
		remove: (id) => ipcRenderer.invoke("subscriptions:remove", id),
		check: (id) => ipcRenderer.invoke("subscriptions:check", id),
		scan: (id) => ipcRenderer.invoke("subscriptions:scan", id),
		discardScan: (id) => ipcRenderer.invoke("subscriptions:discardScan", id),
		backfill: (id, videoIds) => ipcRenderer.invoke("subscriptions:backfill", id, videoIds),
		exportBackup: () => ipcRenderer.invoke("subscriptions:export-backup"),
		importBackup: () => ipcRenderer.invoke("subscriptions:import-backup"),
		pickDirectory: (currentDirectory) => ipcRenderer.invoke("subscriptions:pick-directory", currentDirectory),
		onChange: (listener) => {
			const callback = () => listener();
			ipcRenderer.on("subscriptions:change", callback);
			return () => ipcRenderer.removeListener("subscriptions:change", callback);
		},
	},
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
		readText: () => ipcRenderer.invoke("clipboard-read-text"),
		writeText: (text) => ipcRenderer.invoke("clipboard-write-text", text),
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
	isMissingSync: (p) => {
		try {
			fs.lstatSync(p);
			return false;
		} catch (error) {
			return error.code === "ENOENT";
		}
	},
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
		graphics: async () => {
			const controllers = await ipcRenderer.invoke("get-gpu-controllers");
			return { controllers: controllers ?? await require("./src/gpu-fallback.cjs")(spawnTracked) };
		},
	},
	crypto: {
		randomUUID: () => crypto.randomUUID(),
		randomBytes: (size) => crypto.randomBytes(size),
	},
	YTDlpWrap: YTDlpWrapBridge,
	...require("./src/thumbnail.cjs"),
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
