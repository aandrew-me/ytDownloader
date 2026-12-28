const { createImportedCookies } = require("./imported-cookies.cjs");
const { WebContentsView, safeStorage, session, ipcMain, shell } = require("electron");
const fs = require("node:fs/promises");
const path = require("node:path");
const { randomUUID } = require("node:crypto");

function webUrl(value) {
	const url = URL.parse(value);
	return url && ["https:", "http:"].includes(url.protocol) && !url.username && !url.password
		? url.href : null;
}

// A running service worker can keep a site's renderer alive after WebContents.close().
// Stop execution in the guest partition without deleting registrations or site data.
async function stopSiteWorkers(contents) {
	if (!Object.keys(contents.session.serviceWorkers.getAllRunning()).length) return;
	const client = contents.debugger;
	if (client.isAttached()) return;
	try {
		client.attach();
		await client.sendCommand("ServiceWorker.enable");
		await client.sendCommand("ServiceWorker.stopAllWorkers");
	} catch (error) {
		// Still close the view if the renderer exited or the protocol is unavailable.
		if (!contents.isDestroyed()) console.warn("Browser worker cleanup failed:", error.message);
	} finally {
		if (!contents.isDestroyed() && client.isAttached()) client.detach();
	}
}

async function setupBrowser(userData, getWindow) {
	const directory = path.join(userData, "browser-download-cookies");
	const active = new Set();
	const imported = createImportedCookies(userData, safeStorage);
	await fs.mkdir(directory, { recursive: true, mode: 0o700 });
	for (const name of await fs.readdir(directory)) {
		if (/^[a-f0-9-]{36}\.txt$/.test(name)) await fs.unlink(path.join(directory, name)).catch(() => {});
	}

	let profile;
	function getProfile() {
		if (profile) return profile;
		profile = session.fromPartition("persist:browser");
		profile.setPermissionCheckHandler(() => false);
		profile.setPermissionRequestHandler((_contents, _permission, answer) => answer(false));
		profile.on("will-download", event => event.preventDefault());
		return profile;
	}

	async function release(file) {
		if (!active.has(file)) return;
		await fs.rm(file, { force: true, maxRetries: 3, retryDelay: 100 });
		active.delete(file);
	}

	async function exportCookies(url, source = "builtin") {
		if (source === "file") {
			const text = (await imported.readForDownload()).map(item => item.trim()).filter(Boolean).join("\n\n");
			return text ? temporaryFile(text + "\n") : null;
		}
		if (!webUrl(url)) return null;
		const cookies = await getProfile().cookies.get({ url });
		const rows = [];
		for (const cookie of cookies) {
			const { domain, hostOnly, httpOnly, path, secure, expirationDate, name, value } = cookie;
			if (!domain || cookie.partitionKey || /[\r\n\t]/.test(domain + path + name + value)) continue;
			rows.push([(httpOnly ? "#HttpOnly_" : "") + domain, hostOnly ? "FALSE" : "TRUE",
				path, secure ? "TRUE" : "FALSE", Math.floor(expirationDate || 0), name, value].join("\t"));
		}
		if (!rows.length) return null;
		return temporaryFile(["# Netscape HTTP Cookie File", ...rows, ""].join("\n"));
	}

	async function temporaryFile(text) {
		const file = path.join(directory, randomUUID() + ".txt");
		active.add(file);
		try {
			await fs.writeFile(file, text, { flag: "wx", mode: 0o600 });
			return file;
		} catch (error) {
			await release(file);
			throw error;
		}
	}

	let view;
	let dispose;
	// Keep only URLs, titles and the current position when releasing a guest.
	// Chromium's serialized pageState can include form values.
	let savedHistory;
	let closing;

	function create(win) {
		const guest = new WebContentsView({ webPreferences: {
			session: getProfile(), sandbox: true, contextIsolation: true, nodeIntegration: false,
			webSecurity: true, disableDialogs: true,
		} });
		const contents = guest.webContents;
		const history = contents.navigationHistory;
		const update = (failed = false) => {
			if (guest !== view || win.isDestroyed()) return;
			win.webContents.send("browser-state", {
				url: webUrl(contents.getURL()), loading: contents.isLoadingMainFrame(),
				back: history.canGoBack(), forward: history.canGoForward(), failed,
			});
		};
		const navigate = url => {
			if (webUrl(url)) contents.loadURL(url).catch(error => {
				if (error.code !== "ERR_ABORTED") update(true);
			});
		};
		contents.setWindowOpenHandler(({url}) => {
			setImmediate(() => { if (view === guest) navigate(url); });
			return { action: "deny" };
		});
		for (const event of ["will-navigate", "will-redirect"]) {
			contents.on(event, e => { if (!webUrl(e.url)) e.preventDefault(); });
		}
		for (const event of ["did-start-loading", "did-stop-loading", "did-navigate", "did-navigate-in-page"]) {
			contents.on(event, () => update());
		}
		contents.on("render-process-gone", () => update(true));
		win.contentView.addChildView(guest);
		dispose = () => {
			win.off("closed", dispose);
			if (!win.isDestroyed()) {
				win.webContents.off("did-start-navigation", onNavigation);
				win.contentView.removeChildView(guest);
			}
			view = null;
			dispose = null;
			if (!contents.isDestroyed()) contents.close();
		};
		function onNavigation({ isMainFrame, isSameDocument }) {
			if (isMainFrame && !isSameDocument) dispose();
		}
		win.once("closed", dispose);
		win.webContents.on("did-start-navigation", onNavigation);
		return guest;
	}

	ipcMain.handle("browser", async (event, action, arg) => {
		const win = getWindow();
		if (!win || win.isDestroyed() || event.sender !== win.webContents ||
			event.senderFrame !== win.webContents.mainFrame) throw new Error("Invalid browser request");
		if (action === "initializeImports") return imported.initialize(arg);
		if (action === "readImports") return imported.read();
		if (action === "saveImports") return imported.write(arg);
		if (action === "exportImports") return exportCookies(null, "file");
		if (action === "export") return exportCookies(arg);
		if (action === "release") return release(arg);
		if (action === "hide") {
			view?.webContents.setAudioMuted(true);
			return view?.setVisible(false);
		}
		if (closing) await closing;
		if (action === "home" || action === "suspend") {
			if (!view) return false;
			const history = view.webContents.navigationHistory;
			const activeIndex = history.getActiveIndex();
			const entries = [];
			let index;
			for (const [position, { url, title }] of history.getAllEntries().entries()) {
				if (position > activeIndex && action === "home") break;
				if (!webUrl(url)) continue;
				if (position === activeIndex) index = entries.length;
				entries.push({ url, title });
			}
			savedHistory = entries.length ? { entries, index } : null;
			view.setVisible(false);
			closing = stopSiteWorkers(view.webContents).finally(() => {
				dispose?.();
				closing = null;
			});
			await closing;
			return !!savedHistory;
		}
		if (action === "clear") {
			savedHistory = null;
			dispose?.();
			await Promise.all([getProfile().clearData(), getProfile().clearAuthCache()]);
			return;
		}
		if (action === "open") view ??= create(win);
		if (!view) return;
		if (action === "bounds" || action === "open") {
			const scale = win.webContents.getZoomFactor();
			const [x, y, width, height] = arg.map(n => Math.round(n * scale));
			view.setBounds({ x, y, width, height });
			view.webContents.setAudioMuted(false);
			view.setVisible(true);
			return;
		}
		const contents = view.webContents;
		const current = webUrl(contents.getURL());
		switch (action) {
			case "url": return current;
			case "restore": {
				const history = savedHistory;
				savedHistory = null;
				if (!history) return false;
				try {
					await contents.navigationHistory.restore(history);
					return true;
				} catch (error) {
					return error.code === "ERR_ABORTED";
				}
			}
			case "external": if (current) await shell.openExternal(current); break;
			case "back": contents.navigationHistory.goBack(); break;
			case "forward": contents.navigationHistory.goForward(); break;
			case "reload": contents.reload(); break;
			case "go":
				if (!webUrl(arg)) return false;
				savedHistory = null;
				try {
					await contents.loadURL(arg);
					return true;
				} catch (error) {
					return error.code === "ERR_ABORTED";
				}
		}
	});
	return { exportCookies, release };
}

module.exports = { setupBrowser };
