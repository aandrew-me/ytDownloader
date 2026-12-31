const {
	app,
	autoUpdater: nativeAutoUpdater,
	BrowserWindow,
	dialog,
	ipcMain,
	shell,
	Tray,
	Menu,
	clipboard,
	session,
	globalShortcut,
} = require("electron");
const fs = require("fs").promises;
const { existsSync, readFileSync, writeFileSync } = require("fs");
const path = require("path");
const { randomUUID } = require("node:crypto");
const DownloadHistory = require("./src/history");
const { Subscriptions } = require("./src/subscriptions.cjs");
const { createSubscriptionDownloads } = require("./src/subscription-downloads.cjs");
const { platform, homedir } = require("os");

process.env.ELECTRON_DISABLE_SECURITY_WARNINGS = "true";

if (process.platform === "darwin") {
	const userDenoBin = path.join(homedir(), ".deno", "bin");
	const macPaths = ["/opt/homebrew/bin", "/opt/homebrew/sbin", "/usr/local/bin", "/usr/local/sbin", userDenoBin];
	const current = (process.env.PATH || "").split(":");
	process.env.PATH = [...new Set([...macPaths, ...current])].filter(Boolean).join(":");
}
let autoUpdater;
let subscriptions;
let stopBrowserMedia;
let subscriptionDownloads;

const isTestEnv = process.env.NODE_ENV === "test" || process.argv.includes("--is-test") || process.env.YTDOWNLOADER_TEST === "true";

if (isTestEnv) {
	// Playwright's Electron loader forces basic_text after processing launch arguments.
	if (process.platform === "linux" && process.env.YTDOWNLOADER_TEST_KEYRING === "1") {
		app.commandLine.removeSwitch("password-store");
		app.commandLine.appendSwitch("password-store", "gnome-libsecret");
	}
	app.commandLine.appendSwitch("disable-renderer-backgrounding");
	app.commandLine.appendSwitch("disable-background-timer-throttling");
	app.commandLine.appendSwitch("disable-backgrounding-occluded-windows");
	app.commandLine.appendSwitch("disable-features", "CalculateNativeWinOcclusion");
}

const USER_DATA_PATH = app.getPath("userData");
const SUBSCRIPTIONS_FILE_PATH = path.join(USER_DATA_PATH, "subscriptions.json");
const MAX_SUBSCRIPTION_BACKUP_BYTES = 16 * 1024 * 1024;
const CONFIG_FILE_PATH = path.join(USER_DATA_PATH, "ytdownloader.json");
const BACKGROUND_COLOR = /^#[\da-f]{6}$/i;

const mainLogs = [];
const origMainConsole = { log: console.log, warn: console.warn, error: console.error };

function formatMainLogArg(arg) {
	if (arg instanceof Error) {
		return arg.stack || `${arg.name}: ${arg.message}`;
	}
	if (typeof arg === "object" && arg !== null) {
		try {
			const str = JSON.stringify(arg);
			return str.length > 1500 ? str.slice(0, 1500) + "... [truncated]" : str;
		} catch (_) {
			return String(arg);
		}
	}
	if (typeof arg === "string") {
		return arg.length > 2000 ? arg.slice(0, 2000) + "... [truncated]" : arg;
	}
	return String(arg);
}
["log", "warn", "error"].forEach((level) => {
	console[level] = (...args) => {
		origMainConsole[level](...args);
		try {
			const message = args.map(formatMainLogArg).join(" ");
			const entry = {
			time: new Date().toLocaleTimeString(),
			level,
			source: "main",
			message,
		};
			mainLogs.push(entry);
		if (mainLogs.length > 100) mainLogs.shift();
		if (appState?.mainWindow && !appState.mainWindow.isDestroyed()) {
			appState.mainWindow.webContents.send("main-log-entry", entry);
		}
	} catch (_) {
		}
	};
});

const appState = {
	/** @type {BrowserWindow | null} */
	mainWindow: null,
	/** @type {BrowserWindow | null} */
	secondaryWindow: null,
	/** @type {Tray | null} */
	tray: null,
	isQuitting: false,
	indexPageIsOpen: true,
	trayEnabled: false,
	loadedLanguage: {},
	config: loadConfiguration(),
	downloadHistory: new DownloadHistory(),
	autoUpdateEnabled: false,
	isManualUpdateCheck: false,
	updateChannel: "stable",
	/** @type {string | null} Currently registered global hotkey accelerator */
	registeredHotkeyAccelerator: null,
};

// Electron only accepts this setting before the ready event.
if (appState.config.hardwareAcceleration === false) app.disableHardwareAcceleration();

const gotTheLock = isTestEnv ? true : app.requestSingleInstanceLock();

if (!gotTheLock) {
	app.quit();
} else {
	app.on("second-instance", () => {
		if (appState.mainWindow && !isTestEnv) {
			if (appState.mainWindow.isMinimized())
				appState.mainWindow.restore();
			appState.mainWindow.show();
			appState.mainWindow.focus();
			if (app.dock) app.dock.show();
		}
	});
}

app.whenReady().then(async () => {
	await initialize();

	app.on("activate", () => {
		if (BrowserWindow.getAllWindows().length === 0) {
			createWindow();
		}
	});
});

app.on("before-quit", (event) => {
	if (appState.isQuitting) return;
	prepareToQuit();
	if (!subscriptions && !stopBrowserMedia) return;
	event.preventDefault();
	void stopBackgroundWork().then(() => app.quit());
});

nativeAutoUpdater?.on("before-quit-for-update", () => {
	if (appState.isQuitting) return;
	prepareToQuit();
	// electron-updater quits immediately after this event, so hold that quit
	// until subscriptions and browser downloads have finished cleanup.
	app.once("before-quit", (event) => {
		event.preventDefault();
		void stopBackgroundWork().then(() => app.quit());
	});
});

function prepareToQuit() {
	appState.isQuitting = true;
	globalShortcut.unregisterAll();
	saveConfiguration();
}

async function stopBackgroundWork() {
	let timeout;
	try {
		await Promise.race([
			Promise.all([subscriptions?.stop(), stopBrowserMedia?.()]),
			new Promise((resolve) => { timeout = setTimeout(resolve, 3000); }),
		]);
	} catch (error) {
		console.error("Could not stop background work:", error);
	} finally {
		clearTimeout(timeout);
	}
}

app.on("window-all-closed", () => {
	if (process.platform !== "darwin") {
		app.quit();
	}
});

/**
 * Initializes the application by loading translations
 * and setting up handlers.
 */
async function initialize() {
	session.defaultSession.setSpellCheckerEnabled(false);
	await loadTranslations();

	const browserCookies = await require("./src/browser.cjs").setupBrowser(USER_DATA_PATH, () => appState.mainWindow);
	stopBrowserMedia = browserCookies.stopMedia;
	subscriptionDownloads = createSubscriptionDownloads({
		browserCookies,
		userData: USER_DATA_PATH,
		resolveProxy: resolveSystemProxy,
		addToHistory: (entry) => appState.downloadHistory.addDownload(entry),
	});
	subscriptions = new Subscriptions({
		filePath: SUBSCRIPTIONS_FILE_PATH,
		listEntries: subscriptionDownloads.listEntries,
		download: subscriptionDownloads.download,
		getHistory: () => appState.downloadHistory.getHistory(),
		onChange() {
			const win = appState.mainWindow;
			if (win && !win.isDestroyed()) win.webContents.send("subscriptions:change");
		},
	});
	registerIpcHandlers();

	createWindow();

	if (process.platform === "win32") {
		app.setAppUserModelId("io.github.aandrew_me.ytdn");
	}
}

function createWindow() {
	const bounds = appState.config.bounds || {};
	const backgroundColor = appState.config.backgroundColor;
	const restoreMaximized = !isTestEnv && appState.config.isMaximized;
	const maximizeBeforeLoad = restoreMaximized && process.platform === "win32";

	appState.mainWindow = new BrowserWindow({
		...bounds,
		x: isTestEnv ? -10000 : bounds.x,
		y: isTestEnv ? -10000 : bounds.y,
		minWidth: 680,
		minHeight: 500,
		autoHideMenuBar: true,
		backgroundColor: typeof backgroundColor === "string" && BACKGROUND_COLOR.test(backgroundColor)
			? backgroundColor
			: "#232634",
		show: isTestEnv ? true : false,
		skipTaskbar: isTestEnv ? true : false,
		opacity: isTestEnv || maximizeBeforeLoad ? 0 : 1,
		icon: path.join(__dirname, process.platform === "win32" ? "resources/icon.ico" : "assets/images/icon.png"),
		webPreferences: {
			nodeIntegration: false,
			contextIsolation: true,
			sandbox: false,
			preload: path.join(__dirname, "preload.js"),
			spellcheck: false,
			enableWebSQL: false,
		},
	});

	appState.mainWindow.once("ready-to-show", () => {
		if (isTestEnv) return;
		if (maximizeBeforeLoad) {
			appState.mainWindow.setOpacity(1);
			appState.mainWindow.focus();
			return;
		}
		if (restoreMaximized) appState.mainWindow.maximize();
		appState.mainWindow.show();
	});

	// On Windows, maximize() shows the window. Keep it transparent while the page lays out at full size.
	if (maximizeBeforeLoad) appState.mainWindow.maximize();
	const contents = appState.mainWindow.webContents;
	contents.on("did-start-navigation", ({ isMainFrame, isSameDocument }) => {
		if (isMainFrame && !isSameDocument) contents.setBackgroundThrottling(true);
	});
	appState.mainWindow.loadFile("html/index.html");

	const saveBounds = () => {
		if (!isTestEnv && appState.mainWindow && !appState.mainWindow.isMaximized()) {
			appState.config.bounds = appState.mainWindow.getBounds();
		}
	};

	appState.mainWindow.on("resize", saveBounds);
	appState.mainWindow.on("move", saveBounds);

	appState.mainWindow.on("maximize", () => {
		appState.config.isMaximized = true;
	});

	appState.mainWindow.on("unmaximize", () => {
		appState.config.isMaximized = false;
	});

	appState.mainWindow.on("close", (event) => {
		if (!appState.isQuitting && appState.trayEnabled) {
			event.preventDefault();
			appState.mainWindow.hide();
			if (app.dock) app.dock.hide();
		}
	});
}

/**
 * @param {string} file The HTML file to load.
 */
function createSecondaryWindow(file) {
	if (appState.secondaryWindow) {
		appState.secondaryWindow.focus();
		return;
	}

	appState.secondaryWindow = new BrowserWindow({
		parent: appState.mainWindow,
		modal: true,
		show: false,
		x: isTestEnv ? -10000 : undefined,
		y: isTestEnv ? -10000 : undefined,
		skipTaskbar: isTestEnv ? true : false,
		opacity: isTestEnv ? 0 : 1,
		webPreferences: {
			nodeIntegration: false,
			contextIsolation: true,
			sandbox: false,
			preload: path.join(__dirname, "preload.js"),
			spellcheck: false,
			enableWebSQL: false,
		},
		width: 900,
		height: 640,
		minWidth: 680,
		minHeight: 500,
	});

	// appState.secondaryWindow.webContents.openDevTools();
	appState.secondaryWindow.loadFile(file);
	appState.secondaryWindow.setMenu(null);
	appState.secondaryWindow.once("ready-to-show", () => {
		if (!isTestEnv) {
			appState.secondaryWindow.show();
		}
	});

	appState.secondaryWindow.on("closed", () => {
		appState.secondaryWindow = null;
	});
}

/**
 * Creates the system tray icon
 */
function createTray() {
	if (appState.tray) return;

	let iconPath;
	if (process.platform === "win32") {
		iconPath = path.join(__dirname, "resources/icon.ico");
	} else if (process.platform === "darwin") {
		iconPath = path.join(__dirname, "resources/icons/16x16.png");
	} else {
		iconPath = path.join(__dirname, "resources/icons/256x256.png");
	}

	appState.tray = new Tray(iconPath);

	const contextMenu = Menu.buildFromTemplate([
		{
			label: i18n("openApp"),
			click: () => {
				appState.mainWindow?.show();
				if (app.dock) app.dock.show();
			},
		},
		{
			label: i18n("pasteVideoLink"),
			click: async () => {
				const text = await clipboard.readText();

				appState.mainWindow?.show();
				if (app.dock) app.dock.show();

				const wc = appState.mainWindow.webContents;

				if (!appState.indexPageIsOpen) {
					wc.once("did-finish-load", () => {
						appState.indexPageIsOpen = true;
						wc.send("navigate-view", "view-home");
						wc.send("link", text);
					});

					await appState.mainWindow.loadFile("html/index.html");
				} else {
					wc.send("navigate-view", "view-home");
					wc.send("link", text);
				}
			},
		},
		{
			label: i18n("downloadPlaylistButton"),
			click: () => {
				if (appState.mainWindow) {
					appState.mainWindow.show();
					appState.mainWindow.webContents.send("navigate-view", "view-playlist");
				}
				if (app.dock) app.dock.show();
			},
		},
		{
			label: i18n("quit"),
			click: () => {
				app.quit();
			},
		},
	]);

	appState.tray.setToolTip("ytDownloader");
	appState.tray.setContextMenu(contextMenu);
	appState.tray.on("click", () => {
		if (appState.mainWindow && !appState.mainWindow.isDestroyed()) {
			if (appState.mainWindow.isMinimized()) appState.mainWindow.restore();
			appState.mainWindow.show();
			appState.mainWindow.focus();
		}

		if (app.dock) app.dock.show();
	});
}

function getAutoUpdater() {
	if (!autoUpdater) {
		autoUpdater = require("electron-updater").autoUpdater;
		autoUpdater.autoDownload = false;
		autoUpdater.allowDowngrade = true;
		autoUpdater.autoInstallOnAppQuit = true;
		configureAutoUpdaterChannel(appState.updateChannel);
		registerAutoUpdaterEvents();
	}
	return autoUpdater;
}

function configureAutoUpdaterChannel(channel = "stable") {
	appState.updateChannel = channel;
	if (!autoUpdater) return;

	if (channel === "beta") {
		autoUpdater.allowPrerelease = true;
		autoUpdater.channel = "beta";
	} else {
		autoUpdater.allowPrerelease = false;
		autoUpdater.channel = "latest";
	}
}

function registerSubscriptionHandlers() {
	let schedulerStart;
	const handle = (action, callback) => {
		ipcMain.handle(`subscriptions:${action}`, (event, ...args) => {
			const win = appState.mainWindow;
			if (appState.isQuitting || !win || win.isDestroyed() || event.sender !== win.webContents ||
				event.senderFrame !== win.webContents.mainFrame) {
				throw new Error("Invalid subscription request.");
			}
			return callback(...args);
		});
	};
	handle("configure", (options) => {
		// The renderer resolves local binaries through the existing startup flow.
		const { ytDlpPath, ffmpegPath, jsRuntimePath, cookieSource, browser, proxyMode, proxy } = options;
		if (typeof ytDlpPath !== "string" || !path.isAbsolute(ytDlpPath)) {
			throw new Error("yt-dlp is unavailable.");
		}
		subscriptionDownloads.configure({
			embedThumbnail: options.embedThumbnail !== false,
			ytDlpPath, ffmpegPath, jsRuntimePath, cookieSource, browser, proxyMode,
			proxy: proxyMode === "custom" ? proxy : "",
		});
		schedulerStart ??= Promise.resolve().then(() => subscriptions.start()).catch((error) => {
			schedulerStart = undefined;
			throw error;
		});
		return schedulerStart;
	});
	for (const action of ["list", "create", "update", "remove", "check", "scan", "discardScan", "backfill"]) {
		handle(action, (...args) => subscriptions[action](...args));
	}
	const jsonFilters = [{ name: "JSON", extensions: ["json"] }];
	handle("export-backup", async () => {
		const { canceled, filePath } = await dialog.showSaveDialog(appState.mainWindow, {
			defaultPath: path.join(app.getPath("documents"), "ytDownloader-subscriptions.json"),
			filters: jsonFilters,
		});
		if (canceled || !filePath) return false;
		const directory = await fs.realpath(path.dirname(filePath));
		const destination = path.join(directory, path.basename(filePath));
		const activeFile = path.join(await fs.realpath(USER_DATA_PATH), path.basename(SUBSCRIPTIONS_FILE_PATH));
		if (path.relative(activeFile, destination) === "") {
			throw new Error(i18n("subscriptionsBackupDifferentFile"));
		}
		const contents = JSON.stringify(await subscriptions.exportBackup(), null, 2) + "\n";
		if (Buffer.byteLength(contents) > MAX_SUBSCRIPTION_BACKUP_BYTES) {
			throw new Error(i18n("subscriptionsBackupTooLarge"));
		}
		const temporary = path.join(directory, `.ytdownloader-backup-${randomUUID()}.tmp`);
		try {
			await fs.writeFile(temporary, contents, { flag: "wx", mode: 0o600 });
			await fs.rename(temporary, destination);
		} finally {
			await fs.unlink(temporary).catch(() => {});
		}
		return true;
	});
	handle("import-backup", async () => {
		const { canceled, filePaths } = await dialog.showOpenDialog(appState.mainWindow, {
			properties: ["openFile"],
			filters: jsonFilters,
		});
		if (canceled || !filePaths[0]) return null;
		const file = await fs.open(filePaths[0], "r");
		let data;
		try {
			const metadata = await file.stat();
			if (!metadata.isFile()) throw new Error(i18n("subscriptionsBackupChooseFile"));
			const { size } = metadata;
			if (size > MAX_SUBSCRIPTION_BACKUP_BYTES) throw new Error(i18n("subscriptionsBackupTooLarge"));
			const contents = Buffer.alloc(size + 1);
			let bytesRead = 0;
			while (bytesRead < contents.length) {
				const result = await file.read(contents, bytesRead, contents.length - bytesRead, bytesRead);
				if (!result.bytesRead) break;
				bytesRead += result.bytesRead;
			}
			if (bytesRead !== size) throw new Error(i18n("subscriptionsBackupFileChanged"));
			try {
				data = JSON.parse(contents.toString("utf8", 0, bytesRead).replace(/^\uFEFF/, ""));
			} catch {
				throw new Error(i18n("subscriptionsBackupInvalidJson"));
			}
		} finally {
			await file.close();
		}
		return subscriptions.importBackup(data);
	});
	handle("pick-directory", async (currentDirectory) => {
		const { canceled, filePaths } = await dialog.showOpenDialog(appState.mainWindow, {
			defaultPath: typeof currentDirectory === "string" && currentDirectory
				? currentDirectory : app.getPath("downloads"),
			properties: ["openDirectory", "createDirectory"],
		});
		return canceled ? null : filePaths[0] ?? null;
	});
}

function registerIpcHandlers() {
	registerSubscriptionHandlers();
	// Reuse the main process filesystem pool for startup probes.
	ipcMain.handle("access-path", ({ sender }, file, mode) => {
		if (sender !== appState.mainWindow?.webContents || typeof file !== "string") {
			throw new Error("Invalid file access request");
		}
		return fs.access(file, mode).then(() => true, () => false);
	});

	ipcMain.on("worker-activity", ({ sender }, busy) => {
		if (sender === appState.mainWindow?.webContents) {
			sender.setBackgroundThrottling(!busy);
		}
	});

	let automaticUpdateTimer;

	ipcMain.on("set-window-background", (event, color) => {
		const win = appState.mainWindow;
		if (!win || win.isDestroyed() || event.sender !== win.webContents) return;
		if (typeof color !== "string" || !BACKGROUND_COLOR.test(color)) return;
		appState.config.backgroundColor = color;
		win.setBackgroundColor(color);
	});

	ipcMain.handle("hardware-acceleration", (event, enabled) => {
		const win = appState.mainWindow;
		if (!win || win.isDestroyed() || event.sender !== win.webContents ||
			event.senderFrame !== win.webContents.mainFrame) throw new Error("Invalid settings request");

		const previous = appState.config.hardwareAcceleration !== false;
		if (enabled === undefined) return previous;
		if (typeof enabled !== "boolean") throw new TypeError("Expected a boolean");
		appState.config.hardwareAcceleration = enabled;
		if (!saveConfiguration()) {
			appState.config.hardwareAcceleration = previous;
			throw new Error("Could not save hardware acceleration setting");
		}
		return enabled;
	});

	ipcMain.handle("get-main-logs", () => mainLogs);
	ipcMain.on("autoUpdate", (_event, status) => {
		appState.autoUpdateEnabled = status;
		clearTimeout(automaticUpdateTimer);

		if (status && hasAppUpdateConfig()) {
			// Loading the updater takes enough time to delay the startup window.
			automaticUpdateTimer = setTimeout(() => triggerUpdateCheck(), 1000);
		}
	});

	ipcMain.on("set-update-channel", (_event, channel) => {
		configureAutoUpdaterChannel(channel);
	});

	ipcMain.on("check-for-updates", async (_event, opts = {}) => {
		clearTimeout(automaticUpdateTimer);
		if (opts.channel) {
			configureAutoUpdaterChannel(opts.channel);
		}
		triggerUpdateCheck(Boolean(opts.isManual));
	});

	ipcMain.on("download-update", async () => {
		if (!app.isPackaged) {
			if (appState.mainWindow && !appState.mainWindow.isDestroyed()) {
				appState.mainWindow.webContents.send("update-error", {
					message: "In-app downloading is only supported in packaged installations (NSIS/AppImage).",
					isManual: true,
				});
			}
			return;
		}

		try {
			await getAutoUpdater().downloadUpdate();
		} catch (err) {
			console.error("Download update failed:", err);
			if (appState.mainWindow && !appState.mainWindow.isDestroyed()) {
				appState.mainWindow.webContents.send("update-error", {
					message: err?.message || "Failed to download update",
					isManual: true,
				});
			}
		}
	});

	ipcMain.on("install-update", (_event, opts = {}) => {
		if (appState.isQuitting) return;
		const isSilent = opts.isSilent !== undefined ? opts.isSilent : true;
		const isForceRunAfter = opts.isForceRunAfter !== undefined ? opts.isForceRunAfter : true;
		getAutoUpdater().quitAndInstall(isSilent, isForceRunAfter);
	});

	ipcMain.on("reload", () => {
		appState.mainWindow?.reload();
		appState.secondaryWindow?.reload();
	});

	ipcMain.on("get-version", (event) => {
		event.sender.send("version", app.isPackaged ? app.getVersion() : require("./package.json").version);
	});

	ipcMain.on("show-file", async (_event, fullPath) => {
		try {
			await fs.stat(fullPath);
			shell.showItemInFolder(fullPath);
		} catch (error) { }
	});

	ipcMain.handle("show-file", async (_event, fullPath) => {
		try {
			await fs.stat(fullPath);
			shell.showItemInFolder(fullPath);

			return { success: true };
		} catch (error) {
			return { success: false, error: error.message };
		}
	});

	ipcMain.handle("open-folder", async (_event, folderPath) => {
		try {
			const folder = await fs.stat(folderPath);
			if (!folder.isDirectory()) return { success: false, error: i18n("unableToAccessDir") };
			const result = await shell.openPath(folderPath);
			if (result) {
				return { success: false, error: result };
			} else {
				return { success: true };
			}
		} catch (error) {
			return { success: false, error: error.message };
		}
	});

	function resolveHtmlPath(file) {
		if (existsSync(file)) {
			return file;
		}
		const basename = path.basename(file);
		const htmlPath = path.join(__dirname, "html", basename);
		if (existsSync(htmlPath)) {
			return htmlPath;
		}
		const rootPath = path.join(__dirname, file);
		if (existsSync(rootPath)) {
			return rootPath;
		}
		return file;
	}

	ipcMain.on("load-win", (_event, file) => {
		appState.indexPageIsOpen = file.includes("index.html");
		const targetPath = resolveHtmlPath(file);
		appState.mainWindow?.loadFile(targetPath);
	});

	ipcMain.on("load-page", (_event, file) => {
		const targetPath = resolveHtmlPath(file);
		createSecondaryWindow(targetPath);
	});

	ipcMain.on("close-secondary", () => {
		appState.secondaryWindow?.close();
	});

	ipcMain.on("quit", () => {
		app.quit();
	});

	ipcMain.on("select-location-main", async (_event, currentDir) => {
		if (!appState.mainWindow) return;
		const defaultPath = (typeof currentDir === "string" && currentDir) || app.getPath("downloads");
		const { canceled, filePaths } = await dialog.showOpenDialog(
			appState.mainWindow,
			{ defaultPath, properties: ["openDirectory"] },
		);
		if (!canceled && filePaths.length > 0) {
			appState.mainWindow.webContents.send("downloadPath", filePaths);
		}
	});

	ipcMain.on("select-location-secondary", async (event) => {
		const targetWindow = appState.secondaryWindow || appState.mainWindow || (event && event.sender && BrowserWindow.fromWebContents(event.sender));
		if (!targetWindow || targetWindow.isDestroyed()) return;
		const defaultPath = appState.config.downloadPath || app.getPath("downloads");
		const { canceled, filePaths } = await dialog.showOpenDialog(
			targetWindow,
			{ defaultPath, properties: ["openDirectory"] },
		);
		if (!canceled && filePaths.length > 0 && !targetWindow.isDestroyed()) {
			targetWindow.webContents.send(
				"downloadPath",
				filePaths,
			);
		}
	});

	ipcMain.on("get-directory", async () => {
		if (!appState.mainWindow) return;
		const defaultPath = appState.config.downloadPath || app.getPath("downloads");
		const { canceled, filePaths } = await dialog.showOpenDialog(
			appState.mainWindow,
			{ defaultPath, properties: ["openDirectory"] },
		);
		if (!canceled && filePaths.length > 0) {
			appState.mainWindow.webContents.send("directory-path", filePaths);
		}
	});

	ipcMain.handle("select-ytdlp-file", async () => {
		if (!appState.mainWindow) return null;
		const isWin = process.platform === "win32";
		const defaultPath = app.getPath("downloads");
		const { canceled, filePaths } = await dialog.showOpenDialog(
			appState.mainWindow,
			{
				defaultPath,
				properties: ["openFile"],
				filters: [
					{
						name: isWin ? "Executable (yt-dlp.exe)" : "Executable (yt-dlp)",
						extensions: isWin ? ["exe", "*"] : ["*"],
					},
					{ name: "All Files", extensions: ["*"] },
				],
			},
		);
		if (!canceled && filePaths.length > 0) {
			return filePaths[0];
		}
		return null;
	});

	// Keep test clipboard data in memory while exercising the real preload bridge.
	let testClipboardText = "";
	ipcMain.handle("clipboard-read-text", async () => {
		if (isTestEnv) return testClipboardText;
		try {
			return (await clipboard.readText()) || "";
		} catch (error) {
			console.error("Failed to read clipboard:", error);
			return "";
		}
	});

	ipcMain.handle("clipboard-write-text", async (_event, text) => {
		if (isTestEnv) {
			testClipboardText = text;
			return true;
		}
		try {
			await clipboard.writeText(text || "");
			return true;
		} catch (error) {
			console.error("Failed to write clipboard:", error);
			return false;
		}
	});

	ipcMain.on("useTray", (_event, enabled) => {
		appState.trayEnabled = enabled;
		if (enabled) createTray();
		else {
			appState.tray?.destroy();
			appState.tray = null;
		}
	});

	ipcMain.on("useGlobalHotkey", (_event, config) => {
		// Unregister whatever was previously registered
		if (appState.registeredHotkeyAccelerator) {
			globalShortcut.unregister(appState.registeredHotkeyAccelerator);
			appState.registeredHotkeyAccelerator = null;
		}
		if (!config || !config.enabled) return;

		const defaultAccel = process.platform === "darwin" ? "Cmd+Shift+D" : "Ctrl+Shift+D";
		const accelerator = config.accelerator || defaultAccel;

		try {
			globalShortcut.register(accelerator, async () => {
				const rawText = await clipboard.readText();
				const text = (rawText || "").trim();
				if (!appState.mainWindow || appState.mainWindow.isDestroyed()) return;

				if (appState.mainWindow.isMinimized()) appState.mainWindow.restore();
				appState.mainWindow.show();
				appState.mainWindow.focus();
				if (app.dock) app.dock.show();

				const wc = appState.mainWindow.webContents;
				if (!appState.indexPageIsOpen) {
					wc.once("did-finish-load", () => {
						appState.indexPageIsOpen = true;
						wc.send("navigate-view", "view-home");
						if (text) wc.send("link", text);
					});
					await appState.mainWindow.loadFile("html/index.html");
				} else {
					wc.send("navigate-view", "view-home");
					if (text) wc.send("link", text);
				}
			});
			appState.registeredHotkeyAccelerator = accelerator;
		} catch (error) {
			console.error("Failed to register global hotkey:", error);
		}
	});

	ipcMain.handle("get-registered-hotkey", () => {
		return appState.registeredHotkeyAccelerator;
	});

	ipcMain.on("progress", (_event, percentage) => {
		if (appState.mainWindow) appState.mainWindow.setProgressBar(percentage);
	});

	ipcMain.on("error_dialog", async (_event, message) => {
		const win = appState.mainWindow && !appState.mainWindow.isDestroyed() ? appState.mainWindow : null;
		const { response } = await dialog.showMessageBox(win, {
			type: "error",
			title: "Error",
			message: message,
			buttons: ["Ok", i18n("clickToCopy")],
		});
		if (response === 1) await clipboard.writeText(message);
	});

	ipcMain.handle("show-confirm-dialog", async (event, options = {}) => {
		const win =
			(event && event.sender && BrowserWindow.fromWebContents(event.sender)) ||
			(appState.mainWindow && !appState.mainWindow.isDestroyed()
				? appState.mainWindow
				: null);
		const { response } = await dialog.showMessageBox(win, {
			type: options.type || "question",
			message: options.message || "",
			buttons: options.buttons || [
				options.confirmLabel || "OK",
				options.cancelLabel || "Cancel",
			],
			defaultId: options.defaultId ?? 0,
			cancelId: options.cancelId ?? 1,
			title: options.title || "",
		});
		return response === (options.confirmIndex ?? 0);
	});

	ipcMain.handle("get-system-locale", async (_event) => {
		return isTestEnv ? "en" : app.getSystemLocale();
	});

	ipcMain.handle("get-gpu-controllers", async () => {
		try {
			const info = await app.getGPUInfo("basic");
			// Chromium can report PCI vendor IDs without device names.
			const vendors = { 0x10de: "NVIDIA", 0x8086: "Intel", 0x1002: "Advanced Micro Devices" };
			const controllers = (info.gpuDevice || []).map((device) => ({
				vendor: vendors[device.vendorId] || String(device.vendorString || device.deviceString || ""),
				model: String(device.deviceString || ""),
			}));
			return controllers.some(({ vendor, model }) => /nvidia|intel|amd|advanced micro devices|apple/i.test(`${vendor} ${model}`))
				? controllers : null;
		} catch {
			// Ask the preload bridge to enumerate devices independently of Chromium.
			return null;
		}
	});

	ipcMain.handle("get-translation", (_event, locale) => {
		const fallbackFile = path.join(__dirname, "translations", "en.json");
		const localeFile = path.join(
			__dirname,
			"translations",
			`${locale}.json`,
		);

		let fallbackData = {};
		try {
			fallbackData = JSON.parse(readFileSync(fallbackFile, "utf8"));
		} catch (error) {
			console.error("Could not parse default language file", error);
		}

		let localeData = {};
		if (locale && locale !== "en" && existsSync(localeFile)) {
			try {
				localeData = JSON.parse(readFileSync(localeFile, "utf8"));
			} catch (error) {
				console.error(`Could not parse ${localeFile}`, error);
			}
		}

		const mergedTranslations = { ...fallbackData, ...localeData };
		appState.loadedLanguage = mergedTranslations;
		if (appState.trayEnabled) {
			if (appState.tray) {
				appState.tray.destroy();
				appState.tray = null;
			}
			createTray();
		}

		return mergedTranslations;
	});

	ipcMain.handle("get-download-history", () =>
		appState.downloadHistory.getHistory(),
	);
	ipcMain.handle("add-to-history", (_, info) =>
		appState.downloadHistory.addDownload(info),
	);
	ipcMain.handle("get-download-stats", () =>
		appState.downloadHistory.getStats(),
	);
	ipcMain.handle("delete-history-item", (_, id) =>
		appState.downloadHistory.removeHistoryItem(id),
	);
	ipcMain.handle("clear-all-history", async () => {
		await appState.downloadHistory.clearHistory();
		return true;
	});
	ipcMain.handle("export-history-json", () =>
		appState.downloadHistory.exportAsJSON(),
	);
	ipcMain.handle("export-history-csv", () =>
		appState.downloadHistory.exportAsCSV(),
	);

	ipcMain.handle("get-system-proxy", (_event, targetUrl) => resolveSystemProxy(targetUrl));
}

async function resolveSystemProxy(targetUrl = "https://youtube.com") {
	try {
		const proxyInfo = await session.defaultSession.resolveProxy(targetUrl);
		const rule = String(proxyInfo).split(";").map((item) => item.trim())
			.find((item) => item && item.toUpperCase() !== "DIRECT");
		if (!rule) return null;
		const [type, hostPort] = rule.split(/\s+/, 2);
		const protocol = {
			PROXY: "http://",
			HTTP: "http://",
			HTTPS: "https://",
			SOCKS: "socks5://",
			SOCKS5: "socks5://",
			SOCKS4: "socks4://",
		}[type.toUpperCase()];
		return protocol && hostPort ? `${protocol}${hostPort}` : null;
	} catch (error) {
		console.error("Failed to get system proxy:", error);
		return null;
	}
}

function isZipBuild() {
	if (!app.isPackaged || platform() !== "win32") return false;

	const exeDir = path.dirname(app.getPath("exe"));

	const uninstallerPath = path.join(exeDir, "Uninstall YTDownloader.exe");

	return !existsSync(uninstallerPath);
}

function hasAppUpdateConfig() {
	if (!app.isPackaged) return false;
	const updateYmlPath = path.join(process.resourcesPath, "app-update.yml");
	return existsSync(updateYmlPath);
}

function triggerUpdateCheck(isManual = false) {
	appState.isManualUpdateCheck = isManual;
	if (hasAppUpdateConfig()) {
		getAutoUpdater().checkForUpdates().catch((err) => {
			console.error("Auto-updater check failed:", err);
			if (isManual && appState.mainWindow && !appState.mainWindow.isDestroyed()) {
				appState.mainWindow.webContents.send("update-error", {
					message: err?.message || "Failed to check for updates",
					isManual: true,
				});
			}
		});
	} else if (isManual) {
		// For builds that don't support auto update check (ZIP/portable/dev), open the latest release link directly
		const releaseUrl =
			appState.updateChannel === "beta"
				? "https://github.com/aandrew-me/ytDownloader/releases"
				: "https://github.com/aandrew-me/ytDownloader/releases/latest";
		shell.openExternal(releaseUrl);
		if (appState.mainWindow && !appState.mainWindow.isDestroyed()) {
			appState.mainWindow.webContents.send("update-not-available", {
				version: app.getVersion(),
				isManual: true,
			});
		}
	}
}

function registerAutoUpdaterEvents() {
	autoUpdater.on("checking-for-update", () => {
		if (appState.mainWindow && !appState.mainWindow.isDestroyed()) {
			appState.mainWindow.webContents.send("checking-for-update", {
				isManual: appState.isManualUpdateCheck,
			});
		}
	});

	autoUpdater.on("update-available", (info) => {
		const isManual = appState.isManualUpdateCheck;
		appState.isManualUpdateCheck = false;
		const payload = {
			version: info.version,
			releaseDate: info.releaseDate,
			releaseNotes: info.releaseNotes || "",
			isPrerelease: Boolean(
				info.prerelease ||
				(info.version && (info.version.includes("-beta") || info.version.includes("-alpha") || info.version.includes("-rc")))
			),
			isZipBuild: isZipBuild(),
			isAppImage: Boolean(process.env.APPIMAGE),
			platform: platform(),
			arch: process.arch,
			isManual: isManual,
		};
		if (appState.mainWindow && !appState.mainWindow.isDestroyed()) {
			appState.mainWindow.webContents.send("update-available", payload);
		}
	});

	autoUpdater.on("update-not-available", (info) => {
		const isManual = appState.isManualUpdateCheck;
		appState.isManualUpdateCheck = false;
		if (appState.mainWindow && !appState.mainWindow.isDestroyed()) {
			appState.mainWindow.webContents.send("update-not-available", {
				version: app.getVersion(),
				isManual: isManual,
			});
		}
	});

	autoUpdater.on("download-progress", (info) => {
		if (appState.mainWindow && !appState.mainWindow.isDestroyed()) {
			appState.mainWindow.webContents.send("download-progress", {
				percent: info.percent || 0,
				bytesPerSecond: info.bytesPerSecond || 0,
				transferred: info.transferred || 0,
				total: info.total || 0,
			});
		}
	});

	autoUpdater.on("update-downloaded", (info) => {
		if (appState.mainWindow && !appState.mainWindow.isDestroyed()) {
			appState.mainWindow.webContents.send("update-downloaded", {
				version: info?.version || "",
			});
		}
	});

	autoUpdater.on("error", (error) => {
		const isManual = appState.isManualUpdateCheck;
		appState.isManualUpdateCheck = false;
		console.error("Auto-update error:", error);
		if (appState.mainWindow && !appState.mainWindow.isDestroyed()) {
			appState.mainWindow.webContents.send("update-error", {
				message: error?.message || "Auto-update error",
				isManual: isManual,
			});
		}
	});
}

/**
 * @param {string} phrase The key to translate.
 * @returns {string} The translated string or the key itself.
 */
function i18n(phrase) {
	return appState.loadedLanguage[phrase] || phrase;
}

/**
 * Loads the configuration from the config file.
 */
function loadConfiguration() {
	try {
		const config = JSON.parse(readFileSync(CONFIG_FILE_PATH, "utf8"));
		if (!config || typeof config !== "object" || Array.isArray(config)) throw new Error("Invalid configuration");
		return config;
	} catch (error) {
		console.log(
			"Could not load config file, using defaults.",
			error.message,
		);
		return {
			bounds: { width: 900, height: 640 },
			isMaximized: false,
		};
	}
}

function saveConfiguration() {
	try {
		writeFileSync(CONFIG_FILE_PATH, JSON.stringify(appState.config, null, 2));
		return true;
	} catch (error) {
		console.error("Failed to save configuration:", error);
		return false;
	}
}

async function loadTranslations() {
	const locale = isTestEnv ? "en" : app.getSystemLocale();
	const defaultLangPath = path.join(__dirname, "translations", "en.json");
	let fallbackData = {};
	try {
		const defaultContent = await fs.readFile(defaultLangPath, "utf8");
		fallbackData = JSON.parse(defaultContent);
	} catch (e) {
		console.error("Failed to load default translations:", e);
	}

	let langPath = path.join(__dirname, "translations", `${locale}.json`);
	let localeData = {};
	if (locale !== "en") {
		try {
			await fs.access(langPath);
			const fileContent = await fs.readFile(langPath, "utf8");
			localeData = JSON.parse(fileContent);
		} catch {
			const baseCode = locale.split("-")[0];
			const altPath = path.join(__dirname, "translations", `${baseCode}.json`);
			try {
				const altContent = await fs.readFile(altPath, "utf8");
				localeData = JSON.parse(altContent);
			} catch (_) { }
		}
	}

	appState.loadedLanguage = { ...fallbackData, ...localeData };
}
