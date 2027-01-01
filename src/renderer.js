import { downloadMedia, explainMediaError, shouldOfferMedia } from "./media.js";
import {initBrowser, browserRunner, importsReady} from "./browser.js";
import {initSearch} from "./search.js";
import { thumbnailArgs, startMediaDownload } from "./thumbnail.js";
import {
	getId as $,
	escapeHtml,
	showPopup,
	formatTime,
	timeToSeconds,
	formatVideoCodec,
	formatBitrate,
	formatHasAudio,
	findFfmpeg,
	firstOutputLine,
	canAccessPath,
	ensureFfmpegLibsLoadable,
	getJsRuntimePath,
	getYtDlpVersion,
	findSystemYtDlp,
	selectCustomYtDlp,
	buildCodecFilter,
	isAutoScrollEnabled,
	setAutoScrollEnabled,
	scrollItemIntoView,
	parseCustomArgs,
	bridgeAbortSignal,
	notifyDownload,
} from "./utils.js";
import {selectVideo, selectAudio} from "./index.js";
import {bindCopy, clearError, explainError, settingsButton, showError, showInputError} from "./errors.js";

const {
	shell,
	ipcRenderer,
	clipboard,
	YTDlpWrap,
	constants,
	homedir,
	platform,
	tmpdir,
	join,
	accessSync,
	promises,
	existsSync,
	chmodSync,
	writeFileSync,
	unlinkSync,
	readFileSync,
	readdirSync,
	realpathSync,
	execSync,
	spawn,
	env,
	setEnv,
	windowsStore,
	__dirname,
	dirname,
} = window.electronAPI;

const CONSTANTS = {
	DOM_IDS: {
		// Main UI
		PASTE_URL_BTN: "pasteUrl",
		LOADING_WRAPPER: "loadingWrapper",
		PATH_DISPLAY: "path",
		SELECT_LOCATION_BTN: "selectLocation",
		DOWNLOAD_LIST: "list",
		CLEAR_BTN: "clearBtn",
		MULTIPLE_MODE_SECTION: "multipleModeSection",
		// Hidden Info Panel
		HIDDEN_PANEL: "hidden",
		CLOSE_HIDDEN_BTN: "closeHidden",
		TITLE_INPUT: "titleName",
		URL_INPUTS: ".url",
		AUDIO_PRESENT_SECTION: "audioPresent",
		QUIT_APP_BTN: "quitAppBtn",
		// Format Selectors
		VIDEO_FORMAT_SELECT: "videoFormatSelect",
		AUDIO_FORMAT_SELECT: "audioFormatSelect",
		AUDIO_FOR_VIDEO_FORMAT_SELECT: "audioForVideoFormatSelect",
		// Download Buttons
		VIDEO_DOWNLOAD_BTN: "videoDownload",
		AUDIO_DOWNLOAD_BTN: "audioDownload",
		EXTRACT_BTN: "extractBtn",
		// Chapters
		CHAPTERS_SECTION: "chaptersSection",
		CHAPTERS_LIST: "chaptersList",
		CHAPTERS_BADGE: "chaptersBadge",
		CHAPTERS_SELECT_ALL_BTN: "chaptersSelectAllBtn",
		CHAPTERS_DESELECT_ALL_BTN: "chaptersDeselectAllBtn",
		DOWNLOAD_CHAPTERS_BTN: "downloadChaptersBtn",
		// Audio Extraction
		EXTRACT_SELECTION: "extractSelection",
		EXTRACT_QUALITY_SELECT: "extractQualitySelect",
		// Advanced Options
		CUSTOM_ARGS_INPUT: "customArgsInput", // Add this line
		HOME_OUTPUT_FORMAT_SELECT: "homeOutputFormatSelect",
		START_TIME: "min-time",
		END_TIME: "max-time",
		MIN_SLIDER: "min-slider",
		MAX_SLIDER: "max-slider",
		SLIDER_RANGE_HIGHLIGHT: "range-highlight",
		SUB_CHECKED: "subChecked",
		SUB_LANGUAGE_SELECT: "subLanguageSelect",
		SUB_FORMAT_SELECT: "subFormatSelect",
		DOWNLOAD_SUBTITLES_BTN: "downloadSubtitlesBtn",
		SUBTITLES_BADGE: "subtitlesBadge",
		QUIT_CHECKED: "quitChecked",
		COMPATIBLE_MODE_CHECKED: "compatibleModeChecked",
		// Popups
		POPUP_BOX: "popupBox",
		POPUP_BOX_MAC: "popupBoxMac",
		POPUP_TEXT: "popupText",
		POPUP_MESSAGE: "popupMessage",
		POPUP_SVG: "popupSvg",
		POPUP_HINT: "popupHint",
		POPUP_ACTIONS: "popupActions",
		POPUP_RETRY_BTN: "popupRetryBtn",
		POPUP_BROWSE_BTN: "popupBrowseBtn",
		POPUP_SYSTEM_BTN: "popupSystemBtn",
		POPUP_GITHUB_BTN: "popupGithubBtn",
		POPUP_QUIT_BTN: "popupQuitBtn",
		YTDLP_DOWNLOAD_PROGRESS: "ytDlpDownloadProgress",
		UPDATE_POPUP: "updatePopup",
		UPDATE_POPUP_PROGRESS: "updateProgress",
		UPDATE_POPUP_BAR: "progressBarFill",
		// In-app update modal
		APP_UPDATE_MODAL_BACKDROP: "appUpdateModalBackdrop",
		APP_UPDATE_TITLE: "appUpdateTitle",
		APP_UPDATE_BADGE: "appUpdateBadge",
		APP_UPDATE_DATE: "appUpdateDate",
		APP_UPDATE_NOTES: "appUpdateNotes",
		APP_UPDATE_PROGRESS_CONTAINER: "appUpdateProgressContainer",
		APP_UPDATE_PROGRESS_BAR: "appUpdateProgressBar",
		APP_UPDATE_PROGRESS_PERCENT: "appUpdateProgressPercent",
		APP_UPDATE_SPEED: "appUpdateSpeed",
		APP_UPDATE_SIZE: "appUpdateSize",
		APP_UPDATE_SKIP_BTN: "appUpdateSkipBtn",
		APP_UPDATE_LATER_BTN: "appUpdateLaterBtn",
		APP_UPDATE_ACTION_BTN: "appUpdateActionBtn",
		APP_UPDATE_CLOSE_BTN: "appUpdateCloseBtn",
		APP_UPDATE_READY_BANNER: "appUpdateReadyBanner",
		UPDATE_CHECK_STATUS: "updateCheckStatus",
		CHECK_FOR_UPDATES_BTN: "checkForUpdatesBtn",
		UPDATE_CHANNEL_SELECT: "updateChannelSelect",
		// Menu
		MENU_ICON: "menuIcon",
		MENU: "menu",
		PREFERENCE_WIN: "preferenceWin",
		ABOUT_WIN: "aboutWin",
		PLAYLIST_WIN: "playlistWin",
		HISTORY_WIN: "historyWin",
		COMPRESSOR_WIN: "compressorWin",
		SEARCH_WIN: "searchWin",
		HOME_WIN: "homeWin",
	},
	LOCAL_STORAGE_KEYS: {
		DOWNLOAD_PATH: "downloadPath",
		YT_DLP_PATH: "ytdlp",
		MAX_DOWNLOADS: "maxActiveDownloads",
		PREFERRED_VIDEO_QUALITY: "preferredVideoQuality",
		PREFERRED_AUDIO_QUALITY: "preferredAudioQuality",
		PREFERRED_VIDEO_CODEC: "preferredVideoCodec",
		SHOW_MORE_FORMATS: "showMoreFormats",
		EMBED_THUMBNAIL: "embedThumbnail",
		COOKIE_SOURCE: "cookieSource",
		BROWSER_COOKIES: "browser",
		PROXY_MODE: "proxyMode",
		PROXY: "proxy",
		AUTO_UPDATE: "autoUpdate",
		UPDATE_CHANNEL: "updateChannel",
		SKIPPED_UPDATE_VERSION: "skippedUpdateVersion",
		CLOSE_TO_TRAY: "closeToTray",
		YT_DLP_CUSTOM_ARGS: "customYtDlpArgs",
		YT_DLP_SOURCE: "ytdlpSource",
		YT_DLP_CUSTOM_PATH: "ytdlpCustomPath",
		AUTO_DOWNLOAD_ON_PASTE: "autoDownloadOnPaste",
		CONCURRENT_FRAGMENTS: "concurrentFragments",
		COMPATIBLE_MODE: "compatibleMode",
	},
	YT_DLP_SOURCE: {
		BUNDLED: "bundled",
		SYSTEM: "system",
		CUSTOM: "custom",
	},
};

class YtDownloaderApp {
	constructor() {
		this.activeSearches = 0;
		this.state = {
			ytDlp: null,
			ytDlpPath: "",
			ffmpegPath: "",
			jsRuntimePath: "",
			downloadDir: "",
			maxActiveDownloads: 5,
			currentDownloads: 0,
			isFetchingInfo: false,
			isUpdatingYtDlp: false,
			// Video metadata
			videoInfo: {
				title: "",
				channel: "",
				thumbnail: "",
				duration: 0,
				extractor_key: "",
				url: "",
				chapters: [],
			},
			// Download options
			downloadOptions: {
				rangeCmd: "",
				rangeOption: "",
				subs: "",
				subLangs: "",
			},
			// Preferences
			preferences: {
				videoQuality: 1080,
				audioQuality: "",
				videoCodec: "avc1",
				showMoreFormats: false,
				proxyMode: "system",
				proxy: "",
				cookieSource: "none",
				browserForCookies: "",
				customYtDlpArgs: "",
				videoOutputTemplate: "%(title)s.%(ext)s",
				audioOutputTemplate: "%(title)s.%(ext)s",
			},
			downloadControllers: new Map(),
			downloadedItems: new Set(),
			downloadQueue: [],
			pausedJobs: new Map(),
			activeJobs: new Map(),
			mode: "single",
			batchQueue: [],
			batchPreset: {
				type: "video",
				quality: "1080",
				format: "mp4",
			},
			isAutoMode:
				localStorage.getItem("autoDownloadOnPaste") === "true",
			activeInfoJsonPaths: new Map(),
		};
	}

	/**
	 * Initializes the application, setting up directories, finding executables,
	 * and attaching event listeners.
	 */
	async initialize() {
		await Promise.all([window.i18nReady, this._setupDirectories()]);
		if (await importsReady) showPopup(window.i18n.__("cookieStorageError"), true);
		this._configureTray();
		this._configureGlobalHotkey();
		this._setupAutoUpdaterListeners();
		this._configureAutoUpdate();

		try {
			await this._resolveBinaries();

			console.log("yt-dlp path:", this.state.ytDlpPath);
			console.log("ffmpeg path:", this.state.ffmpegPath);
			console.log("JS runtime:", this.state.jsRuntimePath);

			window.addEventListener("ytdownloader-reload-binaries", () => {
				this.reloadBinaries();
			});
			const updateSubscriptionSettings = (event) => {
				if (event.target.closest?.("#view-preferences")) {
					this._syncSubscriptionSettings();
				}
			};
			document.addEventListener("input", updateSubscriptionSettings);
			document.addEventListener("change", updateSubscriptionSettings);

			// Defer background cleanup of orphaned temp files so it doesn't block startup
			setTimeout(() => {
				this._cleanupTempFiles();
			}, 1000);

			// Synchronously clean up the active session's info JSON on exit
			window.addEventListener("beforeunload", () => {
				if (this.state.videoInfo?.infoJsonPath) {
					try {
						if (existsSync(this.state.videoInfo.infoJsonPath)) {
							unlinkSync(this.state.videoInfo.infoJsonPath);
						}
					} catch (_) {}
				}
			});

			this._addEventListeners();
			this._syncPresetDefaultsFromPreferences();
			this._updateAutoModeUI();
			this._updateEmptyStateUI();
			this.isInitialized = true;
		} catch (error) {
			console.error("Initialization failed:", error);
			this._showError(error, "", "errorStartup");
			const pasteBtn = $(CONSTANTS.DOM_IDS.PASTE_URL_BTN);
			if (pasteBtn) pasteBtn.style.display = "none";
		}
	}

	async _resolveBinaries() {
		const mock = window.electronAPI.isTest && window.__mockYtDlp;
		const [ytDlpPath, ffmpegPath, jsRuntimePath] = mock
			? ["mock-ytdlp", "ffmpeg", ""]
			: await Promise.all([this._findOrDownloadYtDlp(), findFfmpeg(), getJsRuntimePath()]);
		await ensureFfmpegLibsLoadable(ffmpegPath);
		const ytDlp = mock || YTDlpWrap.new(ytDlpPath);
		window.AppBinaries = { ytDlpPath, ytDlp, ffmpegPath, jsRuntimePath };
		Object.assign(this.state, window.AppBinaries);
		this._syncSubscriptionSettings();
	}

	_syncSubscriptionSettings() {
		if (!this.state.ytDlpPath || window.electronAPI.isTest) return;
		const keys = CONSTANTS.LOCAL_STORAGE_KEYS;
		const savedBrowser = localStorage.getItem(keys.BROWSER_COOKIES);
		const cookieSource = localStorage.getItem(keys.COOKIE_SOURCE) || (savedBrowser ? "browser" : "none");
		const proxy = localStorage.getItem(keys.PROXY) || "";
		const config = {
			embedThumbnail: localStorage.getItem(keys.EMBED_THUMBNAIL) !== "false",
			ytDlpPath: this.state.ytDlpPath,
			ffmpegPath: this.state.ffmpegPath,
			jsRuntimePath: this.state.jsRuntimePath,
			browser: cookieSource === "browser" ? savedBrowser || "chrome" : "",
			cookieSource,
			proxy,
			proxyMode: localStorage.getItem(keys.PROXY_MODE) || (proxy ? "custom" : "system"),
		};
		const snapshot = JSON.stringify(config);
		if (snapshot === this.subscriptionSettingsSnapshot) return;
		this.subscriptionSettingsSnapshot = snapshot;
		ipcRenderer.invoke("subscriptions:configure", config).catch((error) => {
			if (this.subscriptionSettingsSnapshot === snapshot) this.subscriptionSettingsSnapshot = null;
			console.error("Could not configure subscriptions:", error);
		});
	}

	/**
	 * Dynamically re-resolves binary paths (yt-dlp, ffmpeg) in-memory
	 * without requiring an application window reload.
	 */
	async reloadBinaries() {
		if (this._reloadingBinariesPromise) {
			await this._reloadingBinariesPromise;
		}

		this._reloadingBinariesPromise = (async () => {
			try {
				await this._resolveBinaries();
				console.log(
					"Re-resolved binary paths in-memory:",
					window.AppBinaries,
				);
			} catch (error) {
				console.error("Binary re-resolution failed:", error);
			}
		})();

		try {
			await this._reloadingBinariesPromise;
		} finally {
			this._reloadingBinariesPromise = null;
		}
	}

	/**
	 * Sets up the application's hidden directory and the default download directory.
	 */
	async _setupDirectories() {
		const userHomeDir = homedir();
		const hiddenDir = join(userHomeDir, ".ytDownloader");

		if (!await canAccessPath(hiddenDir)) {
			try {
				await promises.mkdir(hiddenDir, {recursive: true});
			} catch (error) {
				console.log(error);
			}
		}

		let defaultDownloadDir = join(userHomeDir, "Downloads");
		if (platform() === "linux") {
			try {
				const xdgDownloadDir = await firstOutputLine("xdg-user-dir DOWNLOAD");
				if (xdgDownloadDir) {
					defaultDownloadDir = xdgDownloadDir;
				}
			} catch (err) {
				console.warn("Could not execute xdg-user-dir:", err.message);
			}
		}

		const savedPath = localStorage.getItem(
			CONSTANTS.LOCAL_STORAGE_KEYS.DOWNLOAD_PATH,
		);
		if (savedPath && await canAccessPath(savedPath, constants.W_OK)) {
			this.state.downloadDir = savedPath;
		} else {
			this.state.downloadDir = defaultDownloadDir;
			if (savedPath) {
				console.warn("Cannot write to saved path. Falling back to default.");
				localStorage.setItem(CONSTANTS.LOCAL_STORAGE_KEYS.DOWNLOAD_PATH, defaultDownloadDir);
			}
		}

		const pathEl = $(CONSTANTS.DOM_IDS.PATH_DISPLAY);
		if (pathEl) pathEl.textContent = this.state.downloadDir;
		this._updateHomePathDisplay();

		if (!await canAccessPath(this.state.downloadDir)) {
			await promises.mkdir(this.state.downloadDir, {recursive: true});
		}
	}

	/**
	 * Checks localStorage to determine if the tray icon should be used.
	 */
	_configureTray() {
		if (
			localStorage.getItem(CONSTANTS.LOCAL_STORAGE_KEYS.CLOSE_TO_TRAY) ===
			"true"
		) {
			console.log("Tray is enabled.");
			ipcRenderer.send("useTray", true);
		}
	}

	/**
	 * Restores the global hotkey setting from localStorage on startup.
	 */
	_configureGlobalHotkey() {
		if (localStorage.getItem("globalHotkeyEnabled") === "true") {
			const defaultAccel = platform() === "darwin" ? "Cmd+Shift+D" : "Ctrl+Shift+D";
			const accelerator = localStorage.getItem("globalHotkeyAccelerator") || defaultAccel;
			ipcRenderer.send("useGlobalHotkey", { enabled: true, accelerator });
		}
	}

	/**
	 * Checks settings to determine if auto-updates should be enabled.
	 */
	_configureAutoUpdate() {
		let autoUpdate = true;
		if (
			localStorage.getItem(CONSTANTS.LOCAL_STORAGE_KEYS.AUTO_UPDATE) ===
			"false"
		) {
			autoUpdate = false;
		}
		if (windowsStore || (env && env.YTDOWNLOADER_AUTO_UPDATES === "0")) {
			autoUpdate = false;
		}
		const channel = localStorage.getItem(CONSTANTS.LOCAL_STORAGE_KEYS.UPDATE_CHANNEL) || "stable";
		ipcRenderer.send("set-update-channel", channel);
		ipcRenderer.send("autoUpdate", autoUpdate);
	}

	/**
	 * Sets up listeners and event handlers for application auto-updates.
	 */
	_setupAutoUpdaterListeners() {
		const modal = $(CONSTANTS.DOM_IDS.APP_UPDATE_MODAL_BACKDROP);
		const titleEl = $(CONSTANTS.DOM_IDS.APP_UPDATE_TITLE);
		const badgeEl = $(CONSTANTS.DOM_IDS.APP_UPDATE_BADGE);
		const dateEl = $(CONSTANTS.DOM_IDS.APP_UPDATE_DATE);
		const notesEl = $(CONSTANTS.DOM_IDS.APP_UPDATE_NOTES);
		const progressContainer = $(CONSTANTS.DOM_IDS.APP_UPDATE_PROGRESS_CONTAINER);
		const readyBanner = $(CONSTANTS.DOM_IDS.APP_UPDATE_READY_BANNER);
		const progressBar = $(CONSTANTS.DOM_IDS.APP_UPDATE_PROGRESS_BAR);
		const progressPercent = $(CONSTANTS.DOM_IDS.APP_UPDATE_PROGRESS_PERCENT);
		const speedEl = $(CONSTANTS.DOM_IDS.APP_UPDATE_SPEED);
		const sizeEl = $(CONSTANTS.DOM_IDS.APP_UPDATE_SIZE);
		const skipBtn = $(CONSTANTS.DOM_IDS.APP_UPDATE_SKIP_BTN);
		const laterBtn = $(CONSTANTS.DOM_IDS.APP_UPDATE_LATER_BTN);
		const actionBtn = $(CONSTANTS.DOM_IDS.APP_UPDATE_ACTION_BTN);
		const closeBtn = $(CONSTANTS.DOM_IDS.APP_UPDATE_CLOSE_BTN);

		const hideModal = () => {
			if (modal) modal.classList.add("hidden");
		};

		const showModal = () => {
			if (modal) modal.classList.remove("hidden");
		};

		if (closeBtn) closeBtn.addEventListener("click", hideModal);
		if (laterBtn) laterBtn.addEventListener("click", hideModal);

		ipcRenderer.on("checking-for-update", (_event, data) => {
			if (data && data.isManual && window.__setUpdateStatus) {
				window.__setUpdateStatus(
					window.i18n ? window.i18n.__("checkingForUpdates") : "Checking for updates...",
					"checking",
				);
			}
		});

		ipcRenderer.on("update-not-available", (_event, data) => {
			if (data && data.isManual) {
				if (window.__setUpdateStatus) {
					const msg = window.i18n
						? `${window.i18n.__("upToDate")} (v${data.version || ""})`
						: `You're on the latest version (v${data.version || ""})`;
					window.__setUpdateStatus(msg, "success");
				}
				this._showPopup(
					window.i18n ? window.i18n.__("upToDate") : "You're on the latest version",
					false,
				);
			}
		});

		ipcRenderer.on("update-error", (_event, data) => {
			if (actionBtn) {
				actionBtn.disabled = false;
				actionBtn.textContent = window.i18n ? window.i18n.__("updateNow") : "Update Now";
			}
			if (progressContainer) {
				progressContainer.classList.add("hidden");
			}
			const popup = $(CONSTANTS.DOM_IDS.UPDATE_POPUP);
			if (popup) popup.style.display = "none";

			if (data && data.isManual) {
				const errMsg = data?.message || (window.i18n ? window.i18n.__("updateCheckFailed") : "Update failed");
				if (window.__setUpdateStatus) {
					window.__setUpdateStatus(errMsg, "error");
				}
				this._showPopup(errMsg, true);
			}
		});

		ipcRenderer.on("update-available", (_event, info) => {
			if (!info) return;

			if (info.isManual && window.__setUpdateStatus) {
				const availText = window.i18n ? window.i18n.__("updateAvailable") : "Update available";
				window.__setUpdateStatus(`${availText}: v${info.version}`, "available");
			}

			const normalizeVersion = (v) => String(v || "").replace(/^v/i, "").trim().toLowerCase();
			const rawSkipped = localStorage.getItem(CONSTANTS.LOCAL_STORAGE_KEYS.SKIPPED_UPDATE_VERSION);
			const skippedVersion = rawSkipped ? normalizeVersion(rawSkipped) : null;
			const incomingVersion = normalizeVersion(info.version);

			if (!info.isManual && skippedVersion && skippedVersion === incomingVersion) {
				return;
			}

			if (titleEl) {
				titleEl.textContent = window.i18n ? window.i18n.__("updateAvailable") : "Update Available";
			}

			if (badgeEl) {
				badgeEl.textContent = `v${info.version}`;
				if (info.isPrerelease) {
					badgeEl.classList.add("beta-badge");
				} else {
					badgeEl.classList.remove("beta-badge");
				}
			}

			if (dateEl) {
				if (info.releaseDate) {
					try {
						dateEl.textContent = new Date(info.releaseDate).toLocaleDateString(undefined, {
							year: "numeric",
							month: "short",
							day: "numeric",
						});
					} catch (_) {
						dateEl.textContent = "";
					}
				} else {
					dateEl.textContent = "";
				}
			}

			if (notesEl) {
				const rawNotes = info.releaseNotes;
				if (rawNotes) {
					const cleanText = String(rawNotes).replace(/<[^>]*>?/gm, "").trim();
					notesEl.textContent = cleanText || (window.i18n ? window.i18n.__("noDetailsAvailable") : "No release notes available.");
				} else {
					notesEl.textContent = window.i18n ? window.i18n.__("noDetailsAvailable") : "No release notes available.";
				}
			}

			if (progressContainer) progressContainer.classList.add("hidden");
			if (readyBanner) readyBanner.classList.add("hidden");

			if (skipBtn) {
				skipBtn.style.display = "block";
				skipBtn.onclick = () => {
					localStorage.setItem(CONSTANTS.LOCAL_STORAGE_KEYS.SKIPPED_UPDATE_VERSION, normalizeVersion(info.version));
					hideModal();
				};
			}

			if (laterBtn) {
				laterBtn.style.display = "block";
				laterBtn.textContent = window.i18n ? window.i18n.__("remindLater") : "Remind me later";
				laterBtn.onclick = hideModal;
			}

			if (actionBtn) {
				actionBtn.disabled = false;
				const isAppImage = info.isAppImage ?? Boolean(env?.APPIMAGE);
				const isBrowserDownload =
					info.isZipBuild ||
					info.platform === "darwin" ||
					(info.platform === "linux" && !isAppImage);

				if (isBrowserDownload) {
					actionBtn.textContent = window.i18n ? window.i18n.__("downloadInBrowser") : "Download in Browser";
					actionBtn.onclick = () => {
						const v = info.version;
						if (info.platform === "win32") {
							shell.openExternal(
								`https://github.com/aandrew-me/ytDownloader/releases/download/v${v}/YTDownloader_Win.zip`,
							);
						} else if (info.platform === "darwin") {
							const arch = info.arch === "arm64" ? "arm64" : "x64";
							shell.openExternal(
								`https://github.com/aandrew-me/ytDownloader/releases/download/v${v}/YTDownloader_Mac_${arch}.dmg`,
							);
						} else {
							shell.openExternal(
								`https://github.com/aandrew-me/ytDownloader/releases/tag/v${v}`,
							);
						}
						hideModal();
					};
				} else {
					actionBtn.textContent = window.i18n ? window.i18n.__("updateNow") : "Update Now";
					actionBtn.onclick = () => {
						actionBtn.disabled = true;
						actionBtn.textContent = window.i18n ? window.i18n.__("downloadingUpdate") : "Downloading...";
						if (progressContainer) progressContainer.classList.remove("hidden");
						if (progressBar) progressBar.style.width = "0%";
						if (progressPercent) progressPercent.textContent = "0%";
						if (speedEl) speedEl.textContent = "...";
						if (sizeEl) sizeEl.textContent = "...";
						ipcRenderer.send("download-update");
					};
				}
			}

			showModal();
		});

		ipcRenderer.on("download-progress", (_event, data) => {
			const percent = typeof data === "number" ? data : (data?.percent ?? 0);
			const bytesPerSecond = typeof data === "object" ? (data?.bytesPerSecond ?? 0) : 0;
			const transferred = typeof data === "object" ? (data?.transferred ?? 0) : 0;
			const total = typeof data === "object" ? (data?.total ?? 0) : 0;

			// In-app modal progress update
			if (progressContainer) progressContainer.classList.remove("hidden");
			if (progressBar) progressBar.style.width = `${percent.toFixed(1)}%`;
			if (progressPercent) progressPercent.textContent = `${percent.toFixed(1)}%`;

			if (speedEl) {
				if (bytesPerSecond > 0) {
					const mbps = (bytesPerSecond / (1024 * 1024)).toFixed(1);
					speedEl.textContent = `${mbps} MB/s`;
				} else {
					speedEl.textContent = "";
				}
			}
			if (sizeEl) {
				if (total > 0) {
					const transMB = (transferred / (1024 * 1024)).toFixed(1);
					const totMB = (total / (1024 * 1024)).toFixed(1);
					sizeEl.textContent = `${transMB} MB / ${totMB} MB`;
				} else if (transferred > 0) {
					const transMB = (transferred / (1024 * 1024)).toFixed(1);
					sizeEl.textContent = `${transMB} MB`;
				}
			}

			// Also update legacy float popup if modal is hidden
			const popup = $(CONSTANTS.DOM_IDS.UPDATE_POPUP);
			const textEl = $(CONSTANTS.DOM_IDS.UPDATE_POPUP_PROGRESS);
			const barEl = $(CONSTANTS.DOM_IDS.UPDATE_POPUP_BAR);
			if (popup && modal && modal.classList.contains("hidden")) {
				popup.style.display = "flex";
			}
			if (textEl) textEl.textContent = `${percent.toFixed(1)}%`;
			if (barEl) barEl.style.width = `${percent}%`;
		});

		ipcRenderer.on("update-downloaded", (_event, _data) => {
			const popup = $(CONSTANTS.DOM_IDS.UPDATE_POPUP);
			if (popup) popup.style.display = "none";

			if (progressContainer) progressContainer.classList.add("hidden");
			if (readyBanner) readyBanner.classList.remove("hidden");

			if (titleEl) {
				titleEl.textContent = window.i18n
					? window.i18n.__("updateDownloadedReady")
					: "Update Ready to Install";
			}

			if (skipBtn) skipBtn.style.display = "none";

			if (laterBtn) {
				laterBtn.textContent = window.i18n ? window.i18n.__("installOnExit") : "Install on exit";
				laterBtn.onclick = () => {
					hideModal();
					this._showPopup(
						window.i18n ? window.i18n.__("installOnExitNotice") : "Update will be installed when you close the app.",
						false,
					);
				};
			}

			if (actionBtn) {
				actionBtn.disabled = false;
				actionBtn.textContent = window.i18n ? window.i18n.__("restartAndInstall") : "Restart & Install";
				actionBtn.onclick = () => {
					ipcRenderer.send("install-update", { restartNow: true });
				};
			}

			this._showPopup(
				window.i18n ? window.i18n.__("updateDownloadedReady") : "Update ready to install",
				false,
			);
			showModal();
		});
	}

	/**
	 * Locates the yt-dlp executable path from various sources or downloads it.
	 * @returns {Promise<string>} A promise that resolves with the path to yt-dlp.
	 */
	async _findOrDownloadYtDlp() {
		const hiddenDir = join(homedir(), ".ytDownloader");
		const defaultYtDlpName = platform() === "win32" ? "ytdlp.exe" : "ytdlp";
		const defaultYtDlpPath = join(hiddenDir, defaultYtDlpName);
		const isMacOS = platform() === "darwin";

		const source = localStorage.getItem(CONSTANTS.LOCAL_STORAGE_KEYS.YT_DLP_SOURCE);
		const customPath = localStorage.getItem(CONSTANTS.LOCAL_STORAGE_KEYS.YT_DLP_CUSTOM_PATH);
		let executablePath = env?.YTDOWNLOADER_YTDLP_PATH;
		let missingCustomPath = null;

		if (executablePath && !await canAccessPath(executablePath)) {
			throw new Error("YTDOWNLOADER_YTDLP_PATH is set, but no file exists there.");
		}

		if (!executablePath && source === CONSTANTS.YT_DLP_SOURCE.CUSTOM) {
			if (customPath && await canAccessPath(customPath)) {
				executablePath = customPath;
			} else {
				missingCustomPath = customPath || "";
			}
		}

		if (!executablePath && source === CONSTANTS.YT_DLP_SOURCE.SYSTEM) {
			const systemPath = await findSystemYtDlp();
			if (systemPath && await canAccessPath(systemPath)) executablePath = systemPath;
		}

		// Keep Homebrew as the default on macOS and as a fallback for System.
		if (
			!executablePath &&
			isMacOS &&
			source !== CONSTANTS.YT_DLP_SOURCE.BUNDLED &&
			source !== CONSTANTS.YT_DLP_SOURCE.CUSTOM
		) {
			for (const path of ["/opt/homebrew/bin/yt-dlp", "/usr/local/bin/yt-dlp"]) {
				if (await canAccessPath(path)) {
					executablePath = path;
					break;
				}
			}
			if (!executablePath && source !== CONSTANTS.YT_DLP_SOURCE.SYSTEM) {
				$(CONSTANTS.DOM_IDS.POPUP_BOX_MAC).style.display = "block";
				console.warn("Homebrew yt-dlp not found. Prompting user.");
				return "";
			}
		}

		let isManaged = false;
		if (!executablePath) {
			({ executablePath, isManaged } = await this.ensureYtDlpBinary(defaultYtDlpPath, missingCustomPath));
		}

		localStorage.setItem(CONSTANTS.LOCAL_STORAGE_KEYS.YT_DLP_PATH, executablePath);
		if (!(window.electronAPI.isTest && env?.YTDOWNLOADER_AUTO_UPDATES === "0")) {
			this._runBackgroundUpdate(executablePath, isManaged);
		}

		return executablePath;
	}

	/**
	 * Shows or hides the centered fullscreen blocking popup used during yt-dlp downloads/updates.
	 * @param {boolean} visible Whether the blocking popup should be shown.
	 * @param {string} [message=""] Message to display inside the popup.
	 */
	_setBlockingPopup(visible, message = "") {
		const popupBox = $(CONSTANTS.DOM_IDS.POPUP_BOX);
		if (!popupBox) return;
		if (!visible) {
			popupBox.style.display = "none";
			return;
		}
		const popupSvg = $(CONSTANTS.DOM_IDS.POPUP_SVG);
		const popupMsg =
			$(CONSTANTS.DOM_IDS.POPUP_MESSAGE) ||
			document.querySelector("#popupBox p");
		const progressEl = $(CONSTANTS.DOM_IDS.YTDLP_DOWNLOAD_PROGRESS);
		const popupHint = $(CONSTANTS.DOM_IDS.POPUP_HINT);
		const popupActions = $(CONSTANTS.DOM_IDS.POPUP_ACTIONS);

		popupBox.style.display = "block";
		if (popupSvg) popupSvg.style.display = "flex";
		if (popupActions) popupActions.style.display = "none";
		if (popupHint) popupHint.style.display = "none";
		if (popupMsg) popupMsg.textContent = message;
		if (progressEl) progressEl.textContent = "";
		if (
			document.activeElement &&
			typeof document.activeElement.blur === "function"
		) {
			document.activeElement.blur();
		}
	}

	_findYtDlpBrew(executablePath) {
		if (platform() === "win32") return "";

		try {
			// Homebrew links its executable into bin from the formula's Cellar.
			const cellarPath = realpathSync(executablePath);
			const match = cellarPath.match(/^(.*)\/Cellar\/yt-dlp\/.+\/yt-dlp$/);
			return match ? join(match[1], "bin", "brew") : "";
		} catch {
			return "";
		}
	}

	_canWriteYtDlpUpdate(executablePath) {
		try {
			const targetPath = realpathSync(executablePath);
			accessSync(targetPath, constants.W_OK);
			// Self-update replaces the executable, so its directory must also be writable.
			accessSync(dirname(targetPath), constants.W_OK);
			return true;
		} catch {
			return false;
		}
	}

	async waitForYtDlpUpdate(label, signal) {
		if (!this.state.isUpdatingYtDlp) return;
		const originalText = label?.textContent;
		const waitingText = i18n.__("waitingForYtdlpUpdate");
		if (label) label.textContent = waitingText;
		const resetLabel = () => {
			if (label?.textContent === waitingText) label.textContent = originalText;
		};
		signal?.addEventListener("abort", resetLabel, { once: true });
		await this.updateFinished;
		signal?.removeEventListener("abort", resetLabel);
		if (!signal?.aborted) resetLabel();
	}

	_runBackgroundUpdate(executablePath, isManaged) {
		clearTimeout(this.deferredUpdate);
		if (this.updateProcessPath === executablePath) return;
		const playlist = window.playlistDownloader;
		if (
			this.updateProcessPath || this.state.currentDownloads || this.state.isBatchRunning ||
			this.state.isFetchingInfo || this.activeSearches || playlist?.state.isDownloading ||
			playlist?.selectiveState.isDownloading || playlist?.selectiveState.isFetching
		) {
			this.deferredUpdate = setTimeout(() => {
				this._runBackgroundUpdate(executablePath, isManaged);
			}, 1000);
			return;
		}

		try {
			const spawnFn =
				window.electronAPI?.isTest && window.__mockSpawn
					? window.__mockSpawn
					: spawn;

			const brewExecutable = isManaged ? "" : this._findYtDlpBrew(executablePath);
			if (!isManaged && !brewExecutable && !this._canWriteYtDlpUpdate(executablePath)) {
				console.log("Skipping yt-dlp self-update because the executable or its directory is not writable:", executablePath);
				return;
			}
			const releaseChannel = localStorage.getItem("ytdlpChannel") || "nightly";
			const updateProc = brewExecutable
				? spawnFn(brewExecutable, ["upgrade", "yt-dlp"])
				: spawnFn(executablePath, ["--ignore-config", ...(isManaged ? ["--update-to", releaseChannel] : ["--update"])]);

			this.updateProcessPath = executablePath;
			const notice = $("ytDlpUpdateNotice");
			const progress = $("ytDlpUpdateProgress");
			let releaseWaiters;
			let finished = false;

			const finishUpdating = (succeeded) => {
				if (finished) return;
				finished = true;
				this.updateProcessPath = null;
				if (!releaseWaiters) return;

				notice.hidden = true;
				this.state.isUpdatingYtDlp = false;
				releaseWaiters();
				if (succeeded) window.dispatchEvent(new Event("ytdownloader-ytdlp-updated"));
				this._showPopup(i18n.__(succeeded ? "updatedYtdlp" : "updateError"), !succeeded);
				for (const job of this.state.downloadQueue) {
					const status = $(job.queueId + "_status");
					if (status) status.textContent = i18n.__("queued");
				}
				this._processQueue();
			};

			const watchOutput = (stream) => {
				let buffer = "";
				stream?.on("data", (chunk) => {
					console.log("yt-dlp update:", chunk.toString());
					if (finished) return;
					buffer = (buffer + chunk).slice(-4096);
					const started = brewExecutable
						? /==> (downloading|upgrading)/i.test(buffer)
						: /updating to/i.test(buffer);
					if (started && !releaseWaiters) {
						this.updateFinished = new Promise((resolve) => { releaseWaiters = resolve; });
						this.state.isUpdatingYtDlp = true;
						progress.removeAttribute("value");
						$("ytDlpUpdatePercent").textContent = "";
						notice.hidden = false;
					}
					if (!releaseWaiters) return;
					const percent = Array.from(buffer.matchAll(/(\d+(?:\.\d+)?)\s*%/g)).at(-1);
					if (percent && Number(percent[1]) <= 100) {
						progress.value = Number(percent[1]);
						$("ytDlpUpdatePercent").textContent = percent[1] + "%";
						buffer = buffer.slice(percent.index + percent[0].length);
					}
				});
			};

			watchOutput(updateProc.stdout);
			watchOutput(updateProc.stderr);
			updateProc.on("error", (err) => {
				console.error("Failed to run background yt-dlp update:", err);
				finishUpdating(false);
			});
			updateProc.on("close", (code) => finishUpdating(code === 0));
		} catch (err) {
			console.warn("Error initiating background update:", err);
		}
	}

	/**
	 * Checks for the presence of the yt-dlp binary at the default path.
	 * If not found, it attempts to download it from GitHub with channel fallbacks.
	 * Offers recovery options when a download fails or a custom executable goes missing.
	 *
	 * @param {string} defaultYtDlpPath The expected path to the yt-dlp binary.
	 * @param {string|null} missingCustomPath The saved path to replace, if it no longer exists.
	 * @returns {Promise<{executablePath: string, isManaged: boolean}>}
	 */
	async ensureYtDlpBinary(defaultYtDlpPath, missingCustomPath = null) {
		const replacingCustomPath = missingCustomPath !== null;
		if (!replacingCustomPath && await canAccessPath(defaultYtDlpPath)) {
			return { executablePath: defaultYtDlpPath, isManaged: true };
		}

		const popupBox = $(CONSTANTS.DOM_IDS.POPUP_BOX);
		const popupSvg = $(CONSTANTS.DOM_IDS.POPUP_SVG);
		const popupMsg = $(CONSTANTS.DOM_IDS.POPUP_MESSAGE) || document.querySelector("#popupBox p");
		const progressEl = $(CONSTANTS.DOM_IDS.YTDLP_DOWNLOAD_PROGRESS);
		const popupHint = $(CONSTANTS.DOM_IDS.POPUP_HINT);
		const popupActions = $(CONSTANTS.DOM_IDS.POPUP_ACTIONS);
		const retryBtn = $(CONSTANTS.DOM_IDS.POPUP_RETRY_BTN);
		const browseBtn = $(CONSTANTS.DOM_IDS.POPUP_BROWSE_BTN);
		const systemBtn = $(CONSTANTS.DOM_IDS.POPUP_SYSTEM_BTN);
		const githubBtn = $(CONSTANTS.DOM_IDS.POPUP_GITHUB_BTN);
		const quitBtn = $(CONSTANTS.DOM_IDS.POPUP_QUIT_BTN);

		const showDownloadingState = () => {
			this._setBlockingPopup(true, i18n.__("downloadingNecessaryFilesWait"));
		};

		const tryDownload = async () => {
			const hiddenDir = dirname(defaultYtDlpPath);
			await promises.mkdir(hiddenDir, { recursive: true });
			const preferredChannel =
				localStorage.getItem("ytdlpChannel") || "nightly";
			const channelsToTry = [
				preferredChannel,
				"stable",
				"master",
			].filter((val, idx, arr) => arr.indexOf(val) === idx);

			let lastError = null;
			for (const channel of channelsToTry) {
				try {
					console.log(`Attempting yt-dlp download from channel: ${channel}`);
					showDownloadingState();
					await YTDlpWrap.downloadFromGithub(
						defaultYtDlpPath,
						undefined,
						undefined,
						(progress) => {
							if (progressEl) {
								progressEl.textContent =
									i18n.__("progress") +
									`: ${(progress * 100).toFixed(2)}%`;
							}
						},
						channel,
					);

					if (platform() !== "win32") {
						try {
							chmodSync(defaultYtDlpPath, 0o755);
						} catch (_) {}
					}
					if (!(await getYtDlpVersion(defaultYtDlpPath))) {
						try {
							if (existsSync(defaultYtDlpPath)) {
								unlinkSync(defaultYtDlpPath);
							}
						} catch (_) {}
						throw new Error(
							`Downloaded binary from channel ${channel} failed integrity check.`,
						);
					}

					if (popupBox) popupBox.style.display = "none";
					return defaultYtDlpPath;
				} catch (err) {
					console.warn(`yt-dlp download failed on channel ${channel}:`, err);
					lastError = err;
				}
			}
			throw lastError || new Error("Failed to download yt-dlp.");
		};

		if (!replacingCustomPath) {
			try {
				return { executablePath: await tryDownload(), isManaged: true };
			} catch (initialError) {
				console.error("All download channels failed:", initialError);
			}
		}

		return new Promise((resolve) => {
			const showRecoveryUI = () => {
				if (popupBox) popupBox.style.display = "block";
				if (popupSvg) popupSvg.style.display = "none";
				if (progressEl) progressEl.textContent = "";
				if (popupMsg) {
					popupMsg.textContent = i18n.__(replacingCustomPath ? "notFound" : "errorFailedFileDownload");
				}
				if (popupHint) {
					popupHint.textContent = replacingCustomPath ? missingCustomPath || "yt-dlp" : i18n.__("downloadFailedHint");
					popupHint.style.color = "";
					popupHint.style.display = "block";
				}

				if (popupActions) popupActions.style.display = "flex";
			};

			const recoveryButtons = [retryBtn, browseBtn, systemBtn].filter(Boolean);
			const setRecoveryBusy = (busy) => {
				for (const button of recoveryButtons) button.disabled = busy;
			};

			let finished = false;
			const finish = (executablePath, isManaged) => {
				finished = true;
				if (popupBox) popupBox.style.display = "none";
				if (retryBtn) retryBtn.onclick = null;
				if (browseBtn) browseBtn.onclick = null;
				if (githubBtn) githubBtn.onclick = null;
				if (quitBtn) quitBtn.onclick = null;
				if (systemBtn) systemBtn.onclick = null;
				window.dispatchEvent(new Event("ytdownloader-ytdlp-source-changed"));
				resolve({ executablePath, isManaged });
			};

			if (retryBtn) {
				retryBtn.textContent = i18n.__(replacingCustomPath ? "appBundled" : "tryAgain");
				retryBtn.onclick = async () => {
					setRecoveryBusy(true);
					try {
						const bundledPath = replacingCustomPath &&
							existsSync(defaultYtDlpPath) &&
							await getYtDlpVersion(defaultYtDlpPath)
							? defaultYtDlpPath
							: await tryDownload();
						if (replacingCustomPath) {
							localStorage.setItem(
								CONSTANTS.LOCAL_STORAGE_KEYS.YT_DLP_SOURCE,
								CONSTANTS.YT_DLP_SOURCE.BUNDLED,
							);
						}
						finish(bundledPath, true);
					} catch (retryErr) {
						console.error("Retry failed:", retryErr);
						showRecoveryUI();
					} finally {
						setRecoveryBusy(false);
					}
				};
			}

			if (browseBtn) {
				browseBtn.onclick = async () => {
					setRecoveryBusy(true);
					try {
						const chosenPath = await selectCustomYtDlp(() => {
							if (!popupHint) return;
							popupHint.textContent = i18n.__("invalidBinarySelected");
							popupHint.style.color = "var(--redBtn, #ef4444)";
							popupHint.style.display = "block";
						});
						if (chosenPath) finish(chosenPath, false);
					} catch (dialogErr) {
						console.error("Browse failed:", dialogErr);
					} finally {
						setRecoveryBusy(false);
					}
				};
			}

			if (githubBtn) {
				githubBtn.onclick = () => {
					shell.openExternal("https://github.com/yt-dlp/yt-dlp/releases");
				};
			}

			if (quitBtn) {
				quitBtn.onclick = () => {
					ipcRenderer.send("quit");
				};
			}

			showRecoveryUI();
			if (systemBtn) {
				systemBtn.style.display = "none";
				findSystemYtDlp().then(async (systemPath) => {
					const version = systemPath && await getYtDlpVersion(systemPath);
					if (!version || finished) return;
					systemBtn.onclick = () => {
						localStorage.setItem(
							CONSTANTS.LOCAL_STORAGE_KEYS.YT_DLP_SOURCE,
							CONSTANTS.YT_DLP_SOURCE.SYSTEM,
						);
						finish(systemPath, false);
					};
					systemBtn.style.display = "flex";
				});
			}
		});
	}

	/**
	 * Loads various settings from localStorage into the application state.
	 */
	async _loadSettings(url, updateUI = true) {
		const prefs = this.state.preferences;
		prefs.videoQuality =
			Number(
				localStorage.getItem(
					CONSTANTS.LOCAL_STORAGE_KEYS.PREFERRED_VIDEO_QUALITY,
				),
			) || 1080;
		prefs.audioQuality =
			localStorage.getItem(
				CONSTANTS.LOCAL_STORAGE_KEYS.PREFERRED_AUDIO_QUALITY,
			) || "";
		prefs.videoCodec =
			localStorage.getItem(
				CONSTANTS.LOCAL_STORAGE_KEYS.PREFERRED_VIDEO_CODEC,
			) || "avc1";
		prefs.showMoreFormats =
			localStorage.getItem(
				CONSTANTS.LOCAL_STORAGE_KEYS.SHOW_MORE_FORMATS,
			) === "true";
		prefs.proxyMode =
			localStorage.getItem(CONSTANTS.LOCAL_STORAGE_KEYS.PROXY_MODE) ||
			(localStorage.getItem(CONSTANTS.LOCAL_STORAGE_KEYS.PROXY)
				? "custom"
				: "system");

		if (prefs.proxyMode === "custom") {
			prefs.proxy =
				localStorage.getItem(CONSTANTS.LOCAL_STORAGE_KEYS.PROXY) || "";
		} else if (prefs.proxyMode === "system") {
			prefs.proxy = "";
			try {
				const systemProxy = await ipcRenderer.invoke(
					"get-system-proxy",
					url,
				);
				if (systemProxy) {
					prefs.proxy = systemProxy;
				}
			} catch (err) {
				console.error("Failed to get system proxy:", err);
			}
		} else {
			prefs.proxy = "";
		}

		prefs.cookieSource =
			localStorage.getItem(CONSTANTS.LOCAL_STORAGE_KEYS.COOKIE_SOURCE) ||
			(localStorage.getItem(CONSTANTS.LOCAL_STORAGE_KEYS.BROWSER_COOKIES)
				? "browser"
				: "none");
		prefs.browserForCookies =
			localStorage.getItem(
				CONSTANTS.LOCAL_STORAGE_KEYS.BROWSER_COOKIES,
			) || "";
		prefs.customYtDlpArgs =
			localStorage.getItem(
				CONSTANTS.LOCAL_STORAGE_KEYS.YT_DLP_CUSTOM_ARGS,
			) || "";
		prefs.videoOutputTemplate =
			localStorage.getItem("filenameTemplateVideo") ||
			"%(title)s.%(ext)s";

		prefs.audioOutputTemplate =
			localStorage.getItem("filenameTemplateAudio") ||
			"%(title)s.%(ext)s";

		this._loadDownloadLimit();

		const concurrentFragments = Number(
			localStorage.getItem(
				CONSTANTS.LOCAL_STORAGE_KEYS.CONCURRENT_FRAGMENTS,
			),
		);
		prefs.concurrentFragments =
			concurrentFragments >= 1
				? Math.min(16, Math.floor(concurrentFragments))
				: 1;

		if (updateUI) {
			const customArgsInput = $(CONSTANTS.DOM_IDS.CUSTOM_ARGS_INPUT);
			if (customArgsInput) customArgsInput.value = prefs.customYtDlpArgs;
		}

		const downloadDir = localStorage.getItem(
			CONSTANTS.LOCAL_STORAGE_KEYS.DOWNLOAD_PATH,
		);

		if (downloadDir) {
			this.state.downloadDir = downloadDir;
			if (updateUI) {
				const pathEl = $(CONSTANTS.DOM_IDS.PATH_DISPLAY);
				if (pathEl) pathEl.textContent = downloadDir;
				this._updateHomePathDisplay();
			}
		}
	}

	/**
	 * Returns yt-dlp cookie arguments based on user preference.
	 * @returns {string[]}
	 */
	_getCookieArgs(source) {
		if (source) return [];
		const {cookieSource, browserForCookies} = this.state.preferences;
		if (cookieSource === "browser" && browserForCookies) {
			return ["--cookies-from-browser", browserForCookies];
		}
		return [];
	}

	/**
	 * Attaches all necessary event listeners for the UI.
	 */
	_addEventListeners() {
		$(CONSTANTS.DOM_IDS.PASTE_URL_BTN)?.addEventListener("click", () =>
			this.pasteAndGetInfo(),
		);

		// Mode switcher listeners
		document
			.getElementById("modeSingleBtn")
			?.addEventListener("click", () => this._switchHomeMode("single"));
		document
			.getElementById("modeMultipleBtn")
			?.addEventListener("click", () => this._switchHomeMode("multiple"));
		document
			.getElementById("autoDownloadToggleBtn")
			?.addEventListener("click", () => {
				this.state.isAutoMode = !this.state.isAutoMode;
				localStorage.setItem(
					CONSTANTS.LOCAL_STORAGE_KEYS.AUTO_DOWNLOAD_ON_PASTE,
					this.state.isAutoMode ? "true" : "false",
				);
				this._updateAutoModeUI();
			});
		$("downloadDestination").onclick = () => $("homePathPicker").click();
		document
			.getElementById("homePathPicker")
			?.addEventListener("click", () =>
				ipcRenderer.send("select-location-main", ""),
			);

		const home = $("view-home");
		const editable = 'input, textarea:not(#batchUrlsInput), [contenteditable]';
		home.addEventListener("dragover", event => {
			const types = event.dataTransfer.types;
			if (types.includes("Files") || this.state.isFetchingInfo || this.state.isBatchRunning) return;
			if (!types.includes("text/uri-list") && !types.includes("text/plain")) return;
			if (event.target.closest(editable)) {
				home.classList.remove("drag-over");
				return;
			}
			event.preventDefault();
			event.dataTransfer.dropEffect = "copy";
			home.classList.add("drag-over");
		});
		home.addEventListener("dragleave", event => {
			if (!home.contains(event.relatedTarget)) home.classList.remove("drag-over");
		});
		home.addEventListener("drop", event => {
			home.classList.remove("drag-over");
			if (event.target.closest(editable)) return;
			event.preventDefault();
			if (event.dataTransfer.files.length || this.state.isFetchingInfo || this.state.isBatchRunning) return;
			const text = event.dataTransfer.getData("text/uri-list") || event.dataTransfer.getData("text/plain");
			const links = text.split(/\r?\n/).map(line => line.trim())
				.filter(line => this._isSafeWebUrl(line));
			if (!links.length) return;
			if (this.state.mode === "single" && links.length === 1) {
				this.getInfo(links[0]);
				return;
			}
			if (this.state.mode === "single") this._switchHomeMode("multiple");
			const input = $("batchUrlsInput");
			input.value = [input.value.trimEnd(), ...links].filter(Boolean).join("\n");
			input.focus();
		});

		// Batch controls listeners
		document
			.getElementById("pasteBatchClipboardBtn")
			?.addEventListener("click", async () => {
				const text = await clipboard.readText();
				const textarea = document.getElementById("batchUrlsInput");
				if (textarea) textarea.value = text;
			});
		document
			.getElementById("startBatchBtn")
			?.addEventListener("click", () => this._startBatchDownloads());
		document
			.getElementById("stopBatchBtn")
			?.addEventListener("click", () => this._stopBatchDownloads());
		document
			.getElementById("presetVideoBtn")
			?.addEventListener("click", () =>
				this._setBatchPresetType("video"),
			);
		document
			.getElementById("presetAudioBtn")
			?.addEventListener("click", () =>
				this._setBatchPresetType("audio"),
			);
		document
			.getElementById("presetQualitySelect")
			?.addEventListener("change", (e) => {
				this.state.batchPreset.quality = e.target.value;
			});
		document
			.getElementById("presetFormatSelect")
			?.addEventListener("change", (e) => {
				this.state.batchPreset.format = e.target.value;
			});

		ipcRenderer.on("mediaReleased", (_, { id }) => {
			if (this.pendingMedia?.id === id) this.pendingMedia = null;
			for (const action of document.querySelectorAll("[data-media-attempt]")) {
				if (action.dataset.mediaAttempt === id) action.remove();
			}
		});
		this.openMedia = initBrowser((url, source, attempt) => {
			const playlist = window.playlistDownloader;
			if (this.state.isFetchingInfo || this.state.isBatchRunning ||
				$(CONSTANTS.DOM_IDS.PASTE_URL_BTN)?.disabled ||
				(this.isPlaylistUrl(url) && (playlist.state.isDownloading ||
					playlist.selectiveState.isFetching || playlist.selectiveState.isDownloading))) return false;
			window.switchView("view-home");
			if (this.state.mode !== "single") this._switchHomeMode("single");
			this.getInfo(url, false, source, attempt);
			return true;
		}, job => {
			this._clearError();
			this._loadDownloadLimit();
			job.directory = this.state.downloadDir;
			job.template = localStorage.getItem("filenameTemplateVideo");
			if (this._canStartDownload()) this._startDownload(job);
			else {
				this._queueDownload(job);
				if (job.media.follow) $("browserMessage").textContent = i18n.__("queued");
			}
		});

		$("mediaPicker").addEventListener("close", () => {
			if (this.pendingMedia && this.openMedia(this.pendingMedia)) this.pendingMedia = null;
		});

		initSearch((query, start, end) => this.searchYoutube(query, start, end), (url) => {
			window.switchView("view-home");
			this.getInfo(url);
		});
		document.addEventListener("keydown", (event) => {
			const viewHome = document.getElementById("view-home");
			if (!viewHome || viewHome.classList.contains("hidden")) return;

			const isCtrlV =
				(event.ctrlKey || (event.metaKey && platform() === "darwin")) &&
				(event.key?.toLowerCase() === "v" || event.code === "KeyV");

			const isInput =
				document.activeElement &&
				(document.activeElement.tagName === "INPUT" ||
					document.activeElement.tagName === "TEXTAREA" ||
					document.activeElement.isContentEditable);
			
			const isNotBatchView = this.state.mode === "single";

			if (isCtrlV && !isInput && isNotBatchView) {
				const pasteBtnInner = $(CONSTANTS.DOM_IDS.PASTE_URL_BTN);

				if (pasteBtnInner && pasteBtnInner.disabled) return;

				pasteBtnInner?.classList.add("active");

				setTimeout(() => {
					pasteBtnInner?.classList.remove("active");
				}, 150);

				this.pasteAndGetInfo();
			}
		});

		// Download buttons
		$(CONSTANTS.DOM_IDS.VIDEO_DOWNLOAD_BTN)?.addEventListener("click", () =>
			this.handleDownloadRequest("video"),
		);
		$(CONSTANTS.DOM_IDS.AUDIO_DOWNLOAD_BTN)?.addEventListener("click", () =>
			this.handleDownloadRequest("audio"),
		);
		$(CONSTANTS.DOM_IDS.EXTRACT_BTN)?.addEventListener("click", () =>
			this.handleDownloadRequest("extract"),
		);

		// Chapters actions
		$(CONSTANTS.DOM_IDS.CHAPTERS_SELECT_ALL_BTN)?.addEventListener(
			"click",
			() => this._toggleAllChapters(true),
		);
		$(CONSTANTS.DOM_IDS.CHAPTERS_DESELECT_ALL_BTN)?.addEventListener(
			"click",
			() => this._toggleAllChapters(false),
		);
		$(CONSTANTS.DOM_IDS.DOWNLOAD_CHAPTERS_BTN)?.addEventListener(
			"click",
			() => this._downloadSelectedChapters(),
		);

		// Subtitles action
		$(CONSTANTS.DOM_IDS.DOWNLOAD_SUBTITLES_BTN)?.addEventListener(
			"click",
			() => this._downloadSubtitles(),
		);

		// UI controls
		$(CONSTANTS.DOM_IDS.CLOSE_HIDDEN_BTN)?.addEventListener("click", () =>
			this._hideInfoPanel(),
		);
		$(CONSTANTS.DOM_IDS.SELECT_LOCATION_BTN)?.addEventListener(
			"click",
			() => ipcRenderer.send("select-location-main", ""),
		);
		$(CONSTANTS.DOM_IDS.CLEAR_BTN)?.addEventListener("click", () =>
			this._clearAllDownloaded(),
		);

		$(CONSTANTS.DOM_IDS.QUIT_APP_BTN)?.addEventListener("click", () => {
			ipcRenderer.send("quit", "quit");
		});

		$(CONSTANTS.DOM_IDS.COMPATIBLE_MODE_CHECKED)?.addEventListener(
			"change",
			(e) => {
				const outputFormatSelect = $(
					CONSTANTS.DOM_IDS.HOME_OUTPUT_FORMAT_SELECT,
				);
				if (outputFormatSelect) {
					// @ts-ignore
					outputFormatSelect.disabled = e.target.checked;
					if (e.target.checked) outputFormatSelect.value = "mp4";
				}
			},
		);

		$("resetHomeRange").addEventListener("click", () => {
			$("min-time").focus();
			this.setVideoLength(Number($("max-slider").max));
			$("advanced").dispatchEvent(new Event("input"));
		});
		$("resetHomeOptions").addEventListener("click", () => {
			const audioOnly = $("audioToggle").querySelector("button").ariaPressed === "true";
			$(audioOnly ? "advancedAudioToggle" : "advancedVideoToggle").focus();
			this.setVideoLength(Number($("max-slider").max));
			for (const id of ["quitChecked", "subChecked", "compatibleModeChecked"]) {
				$(id).checked = false;
			}
			const output = $("homeOutputFormatSelect");
			output.disabled = false;
			output.value = "auto";
			const language = $("subLanguageSelect");
			language.value = Array.from(language.options).find(option => option.defaultSelected)?.value ?? "";
			$("subFormatSelect").value = "srt";
			$("customArgsInputHome").value = "";
			$("homeCustomOptions").open = false;
			$("advanced").dispatchEvent(new Event("input"));
		});

		// IPC listeners
		ipcRenderer.on("link", (event, text) => this.getInfo(text));
		ipcRenderer.on("downloadPath", (event, downloadPath) => {
			try {
				accessSync(downloadPath[0], constants.W_OK);

				const newPath = downloadPath[0];
				const pathEl = $(CONSTANTS.DOM_IDS.PATH_DISPLAY);
				if (pathEl) pathEl.textContent = newPath;
				this.state.downloadDir = newPath;
				this._updateHomePathDisplay();
			} catch (error) {
				console.log(error);
				this._showPopup(i18n.__("unableToAccessDir"), true);
			}
		});

		const minSlider = $(CONSTANTS.DOM_IDS.MIN_SLIDER);
		const maxSlider = $(CONSTANTS.DOM_IDS.MAX_SLIDER);

		minSlider.addEventListener("input", () =>
			this._updateSliderUI(minSlider),
		);
		maxSlider.addEventListener("input", () =>
			this._updateSliderUI(maxSlider),
		);

		$(CONSTANTS.DOM_IDS.START_TIME).addEventListener(
			"change",
			this._handleTimeInputChange,
		);
		$(CONSTANTS.DOM_IDS.END_TIME).addEventListener(
			"change",
			this._handleTimeInputChange,
		);

		this._updateSliderUI(null);
	}

	// --- Public Methods ---

	async searchYoutube(query, start, end) {
		this.activeSearches++;

		try {
			await this._loadSettings("https://youtube.com", false);
			const {proxy} = this.state.preferences;
			const args = [
				"--flat-playlist",
				"-j",
				"--no-warnings",
				...(proxy ? ["--proxy", proxy] : []),
				...this._getCookieArgs(),
				...(this.state.jsRuntimePath
					? [
							"--no-js-runtimes",
							"--js-runtime",
							this.state.jsRuntimePath,
						]
					: []),
				"--playlist-start", String(start),
				"--",
				`ytsearch${end}:${query}`,
			];

			await this.waitForYtDlpUpdate($("processingSearch"));
			const runner = await browserRunner(this.state.ytDlp, "https://www.youtube.com/", this.state.preferences.cookieSource);
			return await new Promise((resolve, reject) => {
				const process = runner.exec(args, {shell: false});
				let stdout = "";
				let stderr = "";

				const onBeforeUnload = () => {
					if (process && !process.killed) {
						process.kill();
					}
				};
				window.addEventListener("beforeunload", onBeforeUnload);

				process.ytDlpProcess.stdout.on("data", (data) => {
					stdout += data;
				});
				process.ytDlpProcess.stderr.on("data", (data) => {
					stderr += data;
				});

				process.on("close", (code) => {
					window.removeEventListener("beforeunload", onBeforeUnload);
					if (code !== 0 && !stdout.trim()) {
						reject(new Error(stderr || `yt-dlp exited with code ${code}`));
						return;
					}
					const items = [];
					if (stdout) {
						const lines = stdout.split(/\r?\n/);
						for (const line of lines) {
							if (line.trim()) {
								try {
									items.push(JSON.parse(line));
								} catch (e) {
									console.error(
										"Failed to parse search line:",
										e,
									);
								}
							}
						}
					}
					resolve(items);
				});

				process.on("error", (err) => {
					window.removeEventListener("beforeunload", onBeforeUnload);
					reject(err);
				});
			});
		} finally {
			this.activeSearches--;
		}
	}

	/**
	 * Pastes URL from clipboard and initiates fetching video info.
	 */
	async pasteAndGetInfo() {
		const pasteBtn = $(CONSTANTS.DOM_IDS.PASTE_URL_BTN);
		if (pasteBtn && pasteBtn.disabled) return;
		if (this.state.isFetchingInfo) return;
		this.state.isFetchingInfo = true;
		if (pasteBtn) pasteBtn.disabled = true;
		try {
			const text = await clipboard.readText();
			await this.getInfo(text, true);
		} catch (error) {
			this._showError(error, "", "errorLoad");
			this.state.isFetchingInfo = false;
			if (pasteBtn) pasteBtn.disabled = false;
		}
	}

	/**
	 * Fetches video metadata from a given URL.
	 * @param {string} url The video URL.
	 * @param {boolean} [isFromPaste=false] Whether the request originated from paste button.
	 */
	async getInfo(url, isFromPaste = false, source = null, attempt = null) {
		const pasteBtn = $(CONSTANTS.DOM_IDS.PASTE_URL_BTN);
		const release = snapshot => {
			if (snapshot) ipcRenderer.invoke("browser", "mediaRelease", snapshot);
		};
		if (!isFromPaste && (pasteBtn?.disabled || this.state.isFetchingInfo)) {
			release(attempt);
			return;
		}

		if (this.pendingMedia?.id !== attempt?.id) release(this.pendingMedia);
		this.pendingMedia = null;
		this.state.isFetchingInfo = true;
		if (pasteBtn) pasteBtn.disabled = true;

		let safeUrl;
		try {
			safeUrl = this.validateUrl(url);
		} catch {
			release(attempt);
			showInputError($("homeError"), url);
			this._updateEmptyStateUI();
			this.state.isFetchingInfo = false;
			if (pasteBtn) pasteBtn.disabled = false;

			return;
		}

		if (this.isPlaylistUrl(safeUrl)) {
			release(attempt);
			this.state.isFetchingInfo = false;
			if (pasteBtn) pasteBtn.disabled = false;
			this._redirectToPlaylist(safeUrl, source);
			return;
		}

		try {
			await this._loadSettings(safeUrl);
			this._defaultVideoToggle();
			this._resetUIForNewLink();
			this.state.videoInfo.url = safeUrl;
			await this.waitForYtDlpUpdate($("processing"));
			const metadata = await this._fetchVideoMetadata(safeUrl, source);
			console.log("yt-dlp video info fetched:", {
				id: metadata.id,
				title: metadata.title,
				extractor: metadata.extractor_key,
				duration: metadata.duration,
				formatsCount: metadata.formats?.length || 0,
			});

			const isLive = Boolean(
				metadata.is_live ||
				metadata.live_status === "is_live" ||
				metadata.duration == null ||
				metadata.duration === 0,
			);
			const durationInt =
				metadata.duration == null || metadata.duration <= 0
					? null
					: Math.ceil(metadata.duration);

			this.state.videoInfo = {
				...this.state.videoInfo,
				cookieOverride: source,
				browserAttempt: attempt,
				id: metadata.id,
				title: metadata.title,
				channel: metadata.channel || "",
				thumbnail: metadata.thumbnail,
				duration: durationInt,
				is_live: isLive,
				extractor_key: metadata.extractor_key,
				chapters: Array.isArray(metadata.chapters) ? metadata.chapters : [],
				subtitles: metadata.subtitles || {},
				automatic_captions: metadata.automatic_captions || {},
				infoJsonPath: metadata._infoJsonPath || null,
				infoJsonFetchedAt: metadata._infoJsonFetchedAt || null,
			};
			this.setVideoLength(durationInt);
			this._populateSubtitles(
				metadata.subtitles,
				metadata.automatic_captions,
			);
			this._populateFormatSelectors(metadata.formats || []);

			if (this.state.mode === "single" && this.state.isAutoMode) {
				this.handleDownloadRequest(this.state.batchPreset.type);
			} else {
				this._displayInfoPanel();
			}
		} catch (error) {
			console.log(explainError(error).detail);
			if (
				error?.message &&
				(error.message.includes("is a playlist") ||
					error.message.includes("--flat-playlist"))
			) {
				release(attempt);
				this._redirectToPlaylist(url, source);
				return;
			}
			if (shouldOfferMedia(attempt, explainError(error).key)) {
				if (!this.openMedia(attempt)) this.pendingMedia = attempt;
			} else {
				release(attempt);
				this._showError(error, url);
			}
		} finally {
			this.state.isFetchingInfo = false;
			$(CONSTANTS.DOM_IDS.LOADING_WRAPPER).style.display = "none";
			if (pasteBtn) pasteBtn.disabled = false;
		}
	}

	/**
	 * Handles a download request, either starting it immediately or queuing it.
	 * @param {'video' | 'audio' | 'extract'} type The type of download.
	 */
	handleDownloadRequest(type) {
		this._updateDownloadOptionsFromUI();
		this._hideInfoPanel(true);

		const presetQuality = document.getElementById(
			"presetQualitySelect",
		)?.value;
		const presetFormat =
			document.getElementById("presetFormatSelect")?.value;
		const videoFormatVal =
			$(CONSTANTS.DOM_IDS.VIDEO_FORMAT_SELECT)?.value ||
			(presetQuality ? presetQuality : "1080");
		const audioFormatVal =
			$(CONSTANTS.DOM_IDS.AUDIO_FORMAT_SELECT)?.value ||
			presetFormat ||
			"mp3";
		const extractFormatVal =
			$(CONSTANTS.DOM_IDS.EXTRACT_SELECTION)?.value ||
			presetFormat ||
			"mp3";

		const isAuto = Boolean(
			this.state.isAutoMode && this.state.mode === "single",
		);
		const isBatch = Boolean(this.state.mode === "multiple");

		const downloadJob = {
			type: type || this.state.batchPreset.type,
			browserAttempt: this.state.videoInfo.browserAttempt,
			url: this.state.videoInfo.url,
			cookieOverride: this.state.videoInfo.cookieOverride,
			title: this.state.videoInfo.title,
			channel: this.state.videoInfo.channel,
			thumbnail: this.state.videoInfo.thumbnail,
			duration: this.state.videoInfo.duration,
			infoJsonPath: this.state.videoInfo.infoJsonPath,
			infoJsonFetchedAt: this.state.videoInfo.infoJsonFetchedAt,
			options: {...this.state.downloadOptions},
			isAuto,
			isBatch,
			presetQuality:
				presetQuality || this.state.batchPreset.quality || "1080",
			presetFormat:
				presetFormat ||
				this.state.batchPreset.format ||
				(type === "video" ? "mp4" : "mp3"),
			videoCodec:
				this.state.preferences?.videoCodec ||
				localStorage.getItem(
					CONSTANTS.LOCAL_STORAGE_KEYS.PREFERRED_VIDEO_CODEC,
				) ||
				"avc1",
			// Capture UI values at the moment of click
			uiSnapshot: {
				videoFormat: videoFormatVal,
				audioForVideoFormat:
					$(CONSTANTS.DOM_IDS.AUDIO_FOR_VIDEO_FORMAT_SELECT)?.value ||
					"best",
				audioFormat: audioFormatVal,
				extractFormat: extractFormatVal,
				extractQuality:
					$(CONSTANTS.DOM_IDS.EXTRACT_QUALITY_SELECT)?.value || "0",
				outputFormat:
					$(CONSTANTS.DOM_IDS.HOME_OUTPUT_FORMAT_SELECT)?.value ||
					"auto",
				compatibleMode:
					$(CONSTANTS.DOM_IDS.COMPATIBLE_MODE_CHECKED)?.checked || false,
			},
			customArgs: this._getCustomArgs(),
		};

		if (this._canStartDownload()) {
			this._startDownload(downloadJob);
		} else {
			this._queueDownload(downloadJob);
		}
	}

	/**
	 * Executes yt-dlp to get video metadata in JSON format.
	 * @param {string} url The video URL.
	 * @returns {Promise<object>} A promise that resolves with the parsed JSON metadata.
	 */
	async _fetchVideoMetadata(url, source = null) {
		const runner = await browserRunner(this.state.ytDlp, url, source || this.state.preferences.cookieSource);
		return new Promise((resolve, reject) => {
			const {proxy} = this.state.preferences;
			const args = [
				"-j",
				"--no-playlist",
				// stderr can explain missing formats or expired cookies when metadata fails.
				...(proxy ? ["--proxy", proxy] : []),

				...this._getCookieArgs(source),

				...(this.state.jsRuntimePath
					? [
							"--no-js-runtimes",
							"--js-runtime",
							this.state.jsRuntimePath,
						]
					: []),

				"--",
				url,
			];

			const process = runner.exec(args, {shell: false});

			const onBeforeUnload = () => {
				if (process && !process.killed) {
					process.kill();
				}
			};
			window.addEventListener("beforeunload", onBeforeUnload);

			console.log(
				"Spawned yt-dlp with args:",
				process.ytDlpProcess.spawnargs.join(" "),
			);

			let stdout = "";
			let stderr = "";

			process.ytDlpProcess.stdout.on("data", (data) => {
				stdout += data;
			});
			process.ytDlpProcess.stderr.on("data", (data) => (stderr += data));

			process.on("close", () => {
				window.removeEventListener("beforeunload", onBeforeUnload);
				if (stdout) {
					try {
						const metadata = JSON.parse(stdout);
						const randomId =
							"meta_" + Math.random().toString(36).substring(2, 10);
						const safeId = (metadata.id || "video").replace(
							/[^a-zA-Z0-9_-]/g,
							"",
						);
						const infoJsonPath = join(
							tmpdir(),
							`ytdlp_info_${safeId}_${randomId}.info.json`,
						);
						try {
							writeFileSync(infoJsonPath, stdout, "utf8");
							metadata._infoJsonPath = infoJsonPath;
							metadata._infoJsonFetchedAt = Date.now();
						} catch (writeErr) {
							console.warn(
								"Failed to write temporary info.json:",
								writeErr,
							);
						}
						resolve(metadata);
					} catch (e) {
						reject(
							new Error(
								"Failed to parse yt-dlp JSON output: " +
									(stderr || e.message),
							),
						);
					}
				} else {
					reject(
						new Error(
							stderr || `yt-dlp exited with a non-zero code.`,
						),
					);
				}
			});

			process.on("error", (err) => {
				window.removeEventListener("beforeunload", onBeforeUnload);
				reject(err);
			});
		});
	}

	_changeDownloadCount(delta) {
		this.state.currentDownloads = Math.max(0, this.state.currentDownloads + delta);
		$("downloadCount").textContent = this.state.currentDownloads || "";
	}

	/**
	 * Starts the download process for a given job.
	 * @param {object} job The download job object.
	 * @param {string|null} existingId Optional existing ID if resuming a download.
	 */
	_startDownload(job, existingId = null) {
		this._ensureJobCommand(job);
		this._changeDownloadCount(1);
		const randomId =
			existingId || "item_" + Math.random().toString(36).substring(2, 12);

		if (!existingId) {
			this._createDownloadUI(randomId, job);
			this._updateEmptyStateUI();
		} else {
			const statusEl = $(`${randomId}_status`);
			if (statusEl) {
				statusEl.textContent = i18n.__("downloading") || "Downloading...";
				statusEl.classList.remove("status-error");
				statusEl.onclick = null;
				statusEl.onkeydown = null;
				statusEl.removeAttribute("role");
				statusEl.removeAttribute("tabindex");
				statusEl.removeAttribute("title");
				$(`${randomId}_errBtn`)?.remove();
				$(`${randomId}_retryBtn`)?.remove();
				$(`${randomId}_fill`)?.style.removeProperty("background");
			}
			$(randomId)?.querySelector(".mediaRetry")?.remove();
			const retryPauseBtn = $(`${randomId}_pause`);
			if (retryPauseBtn) retryPauseBtn.style.display = "";
			const pauseBtn = $(`${randomId}_pause`);
			if (pauseBtn) {
				pauseBtn.title = i18n.__("pause") || "Pause";
				pauseBtn.setAttribute("aria-label", "Pause download");
				pauseBtn.innerHTML = `<svg viewBox="0 0 24 24" width="13" height="13" fill="currentColor"><rect x="6" y="4" width="4" height="16" rx="1"></rect><rect x="14" y="4" width="4" height="16" rx="1"></rect></svg>`;
			}
		}

		this.state.activeJobs.set(randomId, job);
		this.state.pausedJobs.delete(randomId);

		const controller = new AbortController();
		controller.isBatch = !!job.isBatch;
		this.state.downloadControllers.set(randomId, controller);

		if (job.media) {
			downloadMedia(job, controller.signal, progress => this._updateProgressUI(randomId, progress))
				.then(file => this._handleDownloadCompletion(0, randomId, file, job, controller),
					error => this._handleDownloadError(error, randomId, controller));
			return;
		}
		this._runDownloadProcess(randomId, job, controller);
	}

	/**
	 * Executes the yt-dlp download process with automatic fallback to live URL if --load-info-json fails.
	 * @param {string} randomId The unique identifier for the download UI item.
	 * @param {object} job The download job configuration and snapshot.
	 * @param {AbortController} controller Abort controller for cancelling the download process.
	 */
	async _runDownloadProcess(randomId, job, controller, retryArgs = null) {
		this._ensureJobCommand(job);
		let downloadArgs = retryArgs || job.downloadArgs;
		let tempFilePath = job.tempFilePath;

		if (!retryArgs && (job._forceLiveUrl || job.artworkFallback || !downloadArgs)) {
			const prep = this._prepareDownloadArgs(job, job.artworkFallback);
			downloadArgs = prep.downloadArgs;
			tempFilePath = prep.tempFilePath;
			job.downloadArgs = downloadArgs;
			job.tempFilePath = tempFilePath;
			job.command = this._formatYtDlpCommand(downloadArgs, job.url);
		}

		let runner = this.state.ytDlp;
		if (job.cookieSource === "builtin" || job.cookieSource === "file") {
			try {
				runner = await browserRunner(runner, job.url, job.cookieSource);
			} catch (error) {
				this._handleDownloadError(error, randomId, controller);
				return;
			}
		}
		let didRetain = false;
		if (job.usingInfoJson && !job._forceLiveUrl) {
			this._retainInfoJson(job.infoJsonPath);
			didRetain = true;
		}

		const replay = job.artworkAttempt?.replay();
		const { proc: downloadProcess, finishSingle, attempt } = startMediaDownload(
			runner, downloadArgs, controller.signal, replay,
		);
		// An unverified artwork failure must not fall through to an unfiltered URL.
		const canRetryLive = () => replay || !attempt || attempt.recovered();
		const recoverArtwork = async () => {
			const retry = await finishSingle(!controller.isPaused, job.customArgCount);
			if (!retry) return false;
			job.artworkAttempt = attempt;
			job.artworkFallback = attempt.retryOptions();
			job.artworkDiagnostics = diagnostics;
			this._runDownloadProcess(randomId, job, controller, retry);
			if (didRetain) this._releaseInfoJson(job.infoJsonPath);
			return true;
		};
		controller.downloadProcess = downloadProcess;

		const onBeforeUnload = () => {
			if (downloadProcess && !downloadProcess.killed) {
				this._killDownloadProcess(downloadProcess);
			}
		};
		window.addEventListener("beforeunload", onBeforeUnload);

		console.log(
			"Spawned yt-dlp with args:",
			downloadProcess.ytDlpProcess.spawnargs.join(" "),
		);

		let actualFilePath = "";
		downloadProcess.ytDlpProcess.stdout.on("data", (data) => {
			const str = data.toString();

			const destMatch = str.match(/Destination:\s+([^\r\n]+)/);
			if (destMatch) {
				let matched = destMatch[1]
					.trim()
					.replace(/(^["'])|(["']$)/g, "");
				if (job?.type === "subtitles") {
					const targetSubFormat =
						job?.options?.subFormat || job?.uiSnapshot?.subFormat;
					if (targetSubFormat) {
						matched = matched.replace(/\.[^.]+$/, `.${targetSubFormat}`);
					}
				}
				actualFilePath = matched;
			}

			const mergeMatch = str.match(/Merging formats into\s+([^\r\n]+)/);
			if (mergeMatch)
				actualFilePath = mergeMatch[1]
					.trim()
					.replace(/(^["'])|(["']$)/g, "");

			if (job?.type === "subtitles") {
				const subMatch = str.match(
					/Writing video (?:subtitles|auto-generated subtitles) to:\s+([^\r\n]+)/,
				);
				if (subMatch) {
					let matched = subMatch[1]
						.trim()
						.replace(/(^["'])|(["']$)/g, "");
					const targetSubFormat =
						job?.options?.subFormat || job?.uiSnapshot?.subFormat;
					if (targetSubFormat) {
						matched = matched.replace(/\.[^.]+$/, `.${targetSubFormat}`);
					}
					actualFilePath = matched;
				}
			}

			const existMatch = str.match(
				/\[download\]\s+([^\r\n]+)\s+has already been downloaded/,
			);
			if (existMatch)
				actualFilePath = existMatch[1]
					.trim()
					.replace(/(^["'])|(["']$)/g, "");
		});

		const isTrimJob = Boolean(
			job?.options?.rangeOption && job?.options?.rangeCmd,
		);
		let targetDuration = 0;
		if (isTrimJob) {
			const cleanRange = job.options.rangeCmd.replace(/^\*/, "");
			const parts = cleanRange.split("-");
			if (parts.length >= 2) {
				const startSec = timeToSeconds(parts[0]);
				const endSec =
					parts[1] === "inf"
						? Number(job.duration) || 0
						: timeToSeconds(parts[1]);
				if (endSec > startSec) {
					targetDuration = endSec - startSec;
				}
			}
		}

		let diagnostics = "";
		let lastFfmpegSpeed = "";
		downloadProcess.ytDlpProcess.stderr?.on?.("data", (data) => {
			if (controller?.isPaused || controller?.signal?.aborted) return;
			const dataStr = data.toString();
			diagnostics = (diagnostics + dataStr).slice(-16000);

			if (isTrimJob) {
				const timeMatches = [
					...dataStr.matchAll(/time=\s*(\d+(?::\d+){1,2}(?:\.\d+)?)/g),
				];
				if (timeMatches.length > 0) {
					const lastTime = timeMatches[timeMatches.length - 1][1];
					const currentSeconds = timeToSeconds(lastTime);

					const speedMatches = [
						...dataStr.matchAll(/speed=\s*([0-9.]+(?:\s*x)?)/gi),
					];
					if (speedMatches.length > 0) {
						const rawSpeed = speedMatches[speedMatches.length - 1][1].trim();
						if (rawSpeed && rawSpeed !== "N/A") {
							lastFfmpegSpeed = rawSpeed.endsWith("x")
								? rawSpeed
								: `${rawSpeed}x`;
						}
					}

					if (targetDuration > 0 && Number.isFinite(currentSeconds)) {
						const rawPercent = (currentSeconds / targetDuration) * 100;
						if (Number.isFinite(rawPercent)) {
							const percent = Math.min(
								99,
								Math.max(0, rawPercent),
							);
							this._updateProgressUI(randomId, {
								percent,
								currentSpeed: lastFfmpegSpeed,
							});
						}
					} else if (lastTime) {
						this._updateProgressUI(randomId, {
							statusText: `${i18n.__("downloading") || "Downloading..."} ${lastTime}`,
							currentSpeed: lastFfmpegSpeed,
						});
					}
				}
			}
		});

		downloadProcess
			.on("progress", (progress) => {
				this._updateProgressUI(randomId, progress);
			})
			.once("ytDlpEvent", () => {
				const el = $(`${randomId}_status`) || $(`${randomId}_prog`);
				if (el) el.textContent = i18n.__("downloading");
			})
			.once("close", async (code) => {
				window.removeEventListener("beforeunload", onBeforeUnload);
				if (code !== 0 && await recoverArtwork()) return;
				if (existsSync(tempFilePath)) {
					try {
						const fileContent = readFileSync(
							tempFilePath,
							"utf-8",
						).trim();
						if (fileContent) {
							actualFilePath = fileContent;
						}
						unlinkSync(tempFilePath);
					} catch (e) {
						console.error("Error reading temp file:", e);
					}
				}

				if (controller.isPaused) {
					if (didRetain) {
						this._releaseInfoJson(job.infoJsonPath);
					}
					this._handleDownloadCompletion(
						code,
						randomId,
						actualFilePath,
						job,
						controller,
					);
					return;
				}

				if (
					code !== 0 &&
					didRetain &&
					!job._forceLiveUrl &&
					canRetryLive() &&
					!controller.signal.aborted
				) {
					console.warn(
						`Download with --load-info-json failed (exit code ${code}). Retrying with live URL...`,
					);
					this._releaseInfoJson(job.infoJsonPath);
					didRetain = false;
					job._forceLiveUrl = true;
					const el = $(`${randomId}_status`) || $(`${randomId}_prog`);
					if (el) el.textContent = i18n.__("downloading");
					this._runDownloadProcess(randomId, job, controller);
					return;
				}

				if (code === 0 && replay) {
					actualFilePath = replay.confirmedPath();
					if (!actualFilePath) {
						code = 1;
						diagnostics = job.artworkDiagnostics || diagnostics;
					}
				}
				if (didRetain) {
					this._releaseInfoJson(job.infoJsonPath);
					didRetain = false;
				}
				this._handleDownloadCompletion(
					code,
					randomId,
					actualFilePath,
					job,
					controller,
					diagnostics,
				);
			})
			.once("error", async (error) => {
				window.removeEventListener("beforeunload", onBeforeUnload);
				if (await recoverArtwork()) return;
				if (existsSync(tempFilePath)) {
					try {
						unlinkSync(tempFilePath);
					} catch (e) {}
				}

				if (controller.isPaused) {
					if (didRetain) {
						this._releaseInfoJson(job.infoJsonPath);
					}
					const wasActive =
						this.state.downloadControllers.delete(randomId);
					if (wasActive) {
						this._changeDownloadCount(-1);
						this._processQueue();
					}
					return;
				}

				if (
					didRetain &&
					!job._forceLiveUrl &&
					canRetryLive() &&
					!controller.signal.aborted
				) {
					console.warn(
						"Download with --load-info-json encountered error. Retrying with live URL:",
						error,
					);
					this._releaseInfoJson(job.infoJsonPath);
					didRetain = false;
					job._forceLiveUrl = true;
					const el = $(`${randomId}_status`) || $(`${randomId}_prog`);
					if (el) el.textContent = i18n.__("downloading");
					this._runDownloadProcess(randomId, job, controller);
					return;
				}

				if (didRetain) {
					this._releaseInfoJson(job.infoJsonPath);
					didRetain = false;
				}
				this._handleDownloadError(error, randomId, controller);
			});
	}

	/**
	 * Pauses an active download.
	 * @param {string} randomId The ID of the download item.
	 */
	_pauseDownload(randomId) {
		const controller = this.state.downloadControllers.get(randomId);
		const job = this.state.activeJobs.get(randomId);
		if (!job && !controller) return;

		if (job) {
			this.state.pausedJobs.set(randomId, job);
			this.state.activeJobs.delete(randomId);
		}

		if (controller) {
			controller.isPaused = true;
			controller.abort();
		}

		const statusEl = $(`${randomId}_status`);
		if (statusEl) {
			statusEl.textContent = i18n.__("paused") || "Paused";
			statusEl.classList.remove("status-error");
		}
		const speedEl = $(`${randomId}_speed`);
		if (speedEl) speedEl.textContent = "";

		const pauseBtn = $(`${randomId}_pause`);
		if (pauseBtn) {
			pauseBtn.title = i18n.__("resume") || "Resume";
			pauseBtn.setAttribute("aria-label", "Resume download");
			pauseBtn.innerHTML = `<svg viewBox="0 0 24 24" width="13" height="13" fill="currentColor"><polygon points="6,4 20,12 6,20"></polygon></svg>`;
		}
	}

	/**
	 * Resumes a paused download.
	 * @param {string} randomId The ID of the download item.
	 */
	_resumeDownload(randomId) {
		const job =
			this.state.pausedJobs.get(randomId) ||
			this.state.activeJobs.get(randomId);
		if (!job) return;

		// Bail if the paused process hasn't finished tearing down yet.
		if (this.state.downloadControllers.has(randomId)) return;

		this.state.pausedJobs.delete(randomId);

		const pauseBtn = $(`${randomId}_pause`);
		if (pauseBtn) {
			pauseBtn.title = i18n.__("pause") || "Pause";
			pauseBtn.setAttribute("aria-label", "Pause download");
			pauseBtn.innerHTML = `<svg viewBox="0 0 24 24" width="13" height="13" fill="currentColor"><rect x="6" y="4" width="4" height="16" rx="1"></rect><rect x="14" y="4" width="4" height="16" rx="1"></rect></svg>`;
		}

		if (
			this._canStartDownload() &&
			!(this._isChapterJob(job) && this._hasActiveChapterJob())
		) {
			this._startDownload(job, randomId);
		} else {
			const statusEl = $(`${randomId}_status`);
			if (statusEl) {
				statusEl.textContent = this._queueStatus();
			}
			this.state.downloadQueue.push({...job, queueId: randomId});
		}
	}

	/**
	 * Toggles between pause and resume for a download item.
	 * @param {string} randomId The ID of the download item.
	 */
	_togglePauseResume(randomId) {
		// If currently queued from a resume, pause it back
		const queuedIndex = this.state.downloadQueue.findIndex(
			(j) => j.queueId === randomId,
		);
		if (queuedIndex !== -1) {
			const [queuedJob] = this.state.downloadQueue.splice(queuedIndex, 1);
			this.state.pausedJobs.set(randomId, queuedJob);
			const statusEl = $(`${randomId}_status`);
			if (statusEl) {
				statusEl.textContent = i18n.__("paused") || "Paused";
			}
			const pauseBtn = $(`${randomId}_pause`);
			if (pauseBtn) {
				pauseBtn.title = i18n.__("resume") || "Resume";
				pauseBtn.setAttribute("aria-label", "Resume download");
				pauseBtn.innerHTML = `<svg viewBox="0 0 24 24" width="13" height="13" fill="currentColor"><polygon points="6,4 20,12 6,20"></polygon></svg>`;
			}
			return;
		}

		if (this.state.pausedJobs.has(randomId)) {
			this._resumeDownload(randomId);
		} else {
			this._pauseDownload(randomId);
		}
	}

	/**
	 * Forcefully terminates a download process and all child processes across platforms.
	 * @param {object} processWrapper The yt-dlp process wrapper or child process object.
	 */
	_killDownloadProcess(processWrapper) {
		const proc = processWrapper?.ytDlpProcess || processWrapper;
		const pid = proc?.pid;
		if (!pid || proc.killed) return;

		try {
			if (platform() === "win32") {
				execSync(`taskkill /pid ${pid} /T /F`);
			} else {
				try {
					execSync(`pkill -9 -P ${pid}`);
				} catch (e) {}
				try {
					execSync(`kill -9 ${pid}`);
				} catch (e) {}
				try {
					proc.kill("SIGKILL");
				} catch (e) {}
			}
		} catch (err) {
			try {
				proc.kill("SIGKILL");
			} catch (e) {}
		}
	}

	/**
	 * Ensures that a job has its arguments and formatted command computed and frozen.
	 * @param {object} job The download job object.
	 * @returns {object} The job with downloadArgs, tempFilePath, and command populated.
	 */
	_ensureJobCommand(job) {
		if (job.media) return;
		if (!job.command || !job.downloadArgs) {
			try {
				const {downloadArgs, tempFilePath} = this._prepareDownloadArgs(job);
				job.downloadArgs = downloadArgs;
				job.tempFilePath = tempFilePath;
				job.command = this._formatYtDlpCommand(downloadArgs, job.url);
			} catch (err) {
				console.error("Error preparing job command:", err);
				job.command = "yt-dlp " + (job.url ? `"${job.url}"` : "");
			}
		}
		return job;
	}

	/**
	 * Queues a download job if the maximum number of active downloads is reached.
	 * @param {object} job The download job object.
	 */
	_queueDownload(job) {
		this._ensureJobCommand(job);
		const randomId = "queue_" + Math.random().toString(36).substring(2, 12);
		this.state.downloadQueue.push({...job, queueId: randomId});
		this._createDownloadUI(randomId, job, true);
	}

	_isChapterJob(job) {
		return Boolean(job?.isChapter || job?.chapterTitle);
	}

	_hasActiveChapterJob() {
		return Array.from(this.state.activeJobs.values()).some((j) =>
			this._isChapterJob(j),
		);
	}

	_loadDownloadLimit() {
		const limit = Number(localStorage.getItem(CONSTANTS.LOCAL_STORAGE_KEYS.MAX_DOWNLOADS));
		this.state.maxActiveDownloads = limit >= 1 ? limit : 5;
	}

	_canStartDownload() {
		return !this.state.isUpdatingYtDlp && this.state.currentDownloads < this.state.maxActiveDownloads;
	}

	_queueStatus() {
		return i18n.__(this.state.isUpdatingYtDlp ? "waitingForYtdlpUpdate" : "queued");
	}

	/**
	 * Checks the queue and starts the next download if a slot is available.
	 */
	_processQueue() {
		while (
			this.state.downloadQueue.length > 0 &&
			this._canStartDownload()
		) {
			const hasActiveChapter = this._hasActiveChapterJob();
			const nextIndex = this.state.downloadQueue.findIndex(
				(job) => !(hasActiveChapter && this._isChapterJob(job)),
			);
			if (nextIndex === -1) return;

			const [nextJob] = this.state.downloadQueue.splice(nextIndex, 1);

			if (nextJob.isBatch && this.state.isBatchCancelled) {
				if (nextJob.queueId && nextJob.queueId.startsWith("queue_")) {
					$(nextJob.queueId)?.remove();
				}
				continue;
			}

			if (nextJob.queueId && nextJob.queueId.startsWith("queue_")) {
				$(nextJob.queueId)?.remove();
				this._startDownload(nextJob);
			} else {
				this._startDownload(nextJob, nextJob.queueId);
			}
		}
	}

	/**
	 * Returns combined custom yt-dlp arguments from preferences and home "More options".
	 * @returns {string}
	 */
	_getCustomArgs() {
		const globalArgs =
			this.state.preferences?.customYtDlpArgs ||
			localStorage.getItem(CONSTANTS.LOCAL_STORAGE_KEYS.YT_DLP_CUSTOM_ARGS) ||
			"";
		const homeArgs = $("customArgsInputHome")?.value?.trim() || "";
		return [globalArgs, homeArgs].filter(Boolean).join(" ");
	}

	/**
	 * Prepares the command-line arguments for yt-dlp based on the download job.
	 * @param {object} job The download job object.
	 * @param {string[]} [artworkFallback] Preserve artwork recovery on live URL fallback.
	 * @returns {{downloadArgs: string[], tempFilePath: string}}
	 */
	_prepareDownloadArgs(job, artworkFallback = null) {
		const type = job.type || "video";
		const url = job.url || "";
		const options = job.options || {};
		const uiSnapshot = job.uiSnapshot || {};
		const {rangeOption = "", rangeCmd = "", subs = "", subLangs = ""} = options;
		const {
			proxy = "",
			browserForCookies,
			videoOutputTemplate = "%(title)s.%(ext)s",
			audioOutputTemplate = "%(title)s.%(ext)s",
			concurrentFragments = 1,
			videoCodec = "avc1",
		} = this.state.preferences || {};

		let format_id, ext, audioForVideoFormat_id, audioFormat;

		let template = videoOutputTemplate;

		const outputArgs = ["-P", this.state.downloadDir, "-o", template];

		job.cookieSource = job.cookieOverride || this.state.preferences.cookieSource;
		const baseArgs = [
			"--no-playlist",
			"--no-mtime",

			...(concurrentFragments > 1
				? ["--concurrent-fragments", String(concurrentFragments)]
				: []),

			...this._getCookieArgs(job.cookieOverride),

			...(proxy ? ["--proxy", proxy] : []),

			...(this.state.ffmpegPath
				? ["--ffmpeg-location", this.state.ffmpegPath]
				: []),

			...(this.state.jsRuntimePath
				? ["--no-js-runtimes", "--js-runtime", this.state.jsRuntimePath]
				: []),
		];

		let downloadArgs = [];

		if (job.isBatch || job.isAuto) {
			const isCompat = type === "video" && Boolean(uiSnapshot?.compatibleMode);
			const presetQuality =
				job.presetQuality || uiSnapshot.videoFormat || "1080";
			const presetFormat =
				isCompat
					? "mp4"
					: job.presetFormat ||
					  uiSnapshot.audioFormat ||
					  (type === "video" ? "mp4" : "mp3");
			ext = presetFormat;

			if (type === "video") {
				template = videoOutputTemplate;
				const codecFilter = buildCodecFilter(job.videoCodec || videoCodec);

				let formatArgs = [];
				if (presetFormat === "mp4") {
					formatArgs = [
						"-f",
						`bestvideo[height<=${presetQuality}]${codecFilter}+bestaudio[ext=m4a]/bestvideo[height<=${presetQuality}]+bestaudio[ext=m4a]/best[height<=${presetQuality}]/best`,
						"--merge-output-format",
						"mp4",
						// TODO: Consider doing a smart selection between remux/recode in future
						"--recode-video",
						"mp4",
					];
				} else if (presetFormat === "gif") {
					formatArgs = [
						"-f",
						`bestvideo[height<=${presetQuality}]${codecFilter}/best[height<=${presetQuality}]/best`,
						"--recode-video",
						"gif",
						"--postprocessor-args",
						"VideoConvertor:-an",
					];
				} else if (presetFormat === "webm") {
					formatArgs = [
						"-f",
						`bestvideo[height<=${presetQuality}]${codecFilter}+bestaudio[ext=webm]/bestvideo[height<=${presetQuality}]+bestaudio[ext=webm]/best[height<=${presetQuality}]/best`,
						"--merge-output-format",
						"webm",
						"--recode-video",
						"webm",
					];
				} else {
					formatArgs = [
						"-f",
						`bv*[height<=${presetQuality}]${codecFilter}+ba/bv*[height<=${presetQuality}]+ba/best[height<=${presetQuality}]/best`,
						"--merge-output-format",
						presetFormat || "mkv",
					];
				}

				baseArgs.unshift("--embed-metadata");
				const batchOutputArgs = [
					"-P",
					this.state.downloadDir,
					"-o",
					template,
				];
				downloadArgs = [...formatArgs, ...batchOutputArgs, ...baseArgs];
			} else {
				// Audio mode in batch
				template = audioOutputTemplate;
				const batchOutputArgs = [
					"-P",
					this.state.downloadDir,
					"-o",
					template,
				];
				baseArgs.unshift("--embed-metadata");
				downloadArgs = [
					"-x",
					"--audio-format",
					presetFormat,
					"--audio-quality",
					"0",
					...batchOutputArgs,
					...baseArgs,
				];
			}
		} else {
			if (type === "video") {
				const [videoFid, videoExt, _, videoCodec, videoAudioFlag] =
					uiSnapshot.videoFormat.split("|");
				const [audioFid, audioExt] =
					uiSnapshot.audioForVideoFormat.split("|");
				format_id = videoFid;
				audioForVideoFormat_id = audioFid;
				const hasIntegratedAudio = videoAudioFlag === "hasAudio";
				const finalAudioExt = hasIntegratedAudio || audioFid === "none"
					? ""
					: audioExt === "webm" ? "opus" : audioExt;
				ext = videoExt;
				if (videoExt === "mp4" && finalAudioExt === "opus") {
					if (videoCodec?.includes("avc")) ext = "mkv";
					else if (videoCodec?.includes("av01")) ext = "webm";
				} else if (
					videoExt === "webm" &&
					["m4a", "mp4"].includes(finalAudioExt)
				) {
					ext = "mkv";
				}
				audioFormat =
					hasIntegratedAudio || audioForVideoFormat_id === "none"
						? ""
						: `+${audioForVideoFormat_id}`;
			} else if (type === "audio") {
				[format_id, ext] = uiSnapshot.audioFormat.split("|");

				template = audioOutputTemplate;
			} else {
				ext =
					{alac: "m4a"}[uiSnapshot.extractFormat] ||
					uiSnapshot.extractFormat;

				template = audioOutputTemplate;
			}

			if (job.chapterTitle) {
				const safeChapter = String(job.chapterTitle)
					.replace(/[/\\?%*:|"<>]/g, "_")
					.trim();
				if (template.includes(".%(ext)s")) {
					template = template.replace(
						".%(ext)s",
						` - ${safeChapter}.%(ext)s`,
					);
				} else {
					template += ` - ${safeChapter}`;
				}
			} else if (rangeCmd && type !== "subtitles") {
				let rangeTxt = rangeCmd.replace("*", "");
				if (platform() === "win32")
					rangeTxt = rangeTxt.replace(/:/g, "_");

				if (template.includes(".%(ext)s")) {
					template = template.replace(
						".%(ext)s",
						` [${rangeTxt}].%(ext)s`,
					);
				} else {
					template += ` [${rangeTxt}]`;
				}
			}

			const singleOutputArgs = [
				"-P",
				this.state.downloadDir,
				"-o",
				template,
			];

			if (type === "extract") {
				downloadArgs = [
					"-x",
					"--audio-format",
					uiSnapshot.extractFormat,
					"--audio-quality",
					uiSnapshot.extractQuality,
					...singleOutputArgs,
					...baseArgs,
				];
			} else if (type === "subtitles") {
				const subFormat =
					job.options?.subFormat || uiSnapshot.subFormat || "srt";
				const subLang =
					job.options?.subLang || uiSnapshot.subLang || "all";
				ext = subFormat;
				const isAll = subLang === "all";
				downloadArgs = [
					"--skip-download",
					"--write-subs",
					...(isAll ? [] : ["--write-auto-subs"]),
					"--sub-format",
					`${subFormat}/best`,
					"--convert-subs",
					subFormat,
					"--sub-langs",
					subLang,
					...singleOutputArgs,
					...baseArgs,
				];
			} else {
				const formatString =
					type === "video" ? `${format_id}${audioFormat}` : format_id;
				downloadArgs = [
					"-f",
					formatString,
					...singleOutputArgs,
					...baseArgs,
				];
			}
		}

		if (type === "video") {
			const targetFormat = uiSnapshot?.outputFormat;
			if (uiSnapshot?.compatibleMode) {
				ext = "mp4";
				downloadArgs.push("--merge-output-format", "mp4");
				downloadArgs.push("--recode-video", "mp4");
				downloadArgs.push("--embed-metadata");

				const compatCodecArgs =
					"-c:v libx264 -preset fast -crf 23 -c:a aac -b:a 128k";
				downloadArgs.push(
					"--postprocessor-args",
					`Metadata+ffmpeg_o:${compatCodecArgs}`,
				);
			} else if (targetFormat === "gif") {
				ext = "gif";
				// GIF is not a valid merge container and has no audio track,
				// so recode only and drop the audio during conversion.
				downloadArgs.push("--recode-video", "gif");
				downloadArgs.push("--postprocessor-args", "VideoConvertor:-an");
			} else if (targetFormat && targetFormat !== "auto") {
				ext = targetFormat;
				downloadArgs.push("--recode-video", targetFormat);
				downloadArgs.push("--merge-output-format", targetFormat);
			}
		}

		if (type !== "subtitles") {
			if (subs) downloadArgs.push(...subs.split(/\s+/));
			if (subLangs) downloadArgs.push(...subLangs.split(/\s+/));
			if (rangeOption) {
				downloadArgs.push(rangeOption, rangeCmd, "--force-keyframes-at-cuts");
			}
		}

		const customArgsString =
			job.customArgs !== undefined
				? job.customArgs
				: this._getCustomArgs();
		const customArgs = customArgsString ? parseCustomArgs(customArgsString) : [];
		// Let yt-dlp parse custom overrides after the default. Only recovery
		// takes precedence over custom options, without inspecting their values.
		job.customArgCount = customArgs.length;
		if (type !== "subtitles" && !artworkFallback) downloadArgs.push(...thumbnailArgs(ext));
		downloadArgs.push(...customArgs);
		if (artworkFallback) downloadArgs.push(...artworkFallback);

		const randomId = "item_" + Math.random().toString(36).substring(2, 12);

		const sanitizedTitle = (job.title || "Unknown Title").replace(
			/"/g,
			"'",
		);
		downloadArgs.push(
			"--replace-in-metadata",
			"title",
			"^.*$",
			sanitizedTitle,
		);

		// Create a unique temporary file path to capture the exact filename from yt-dlp
		const tmpDir = tmpdir();
		const tempFilePath = join(tmpDir, `ytdlp_path_${randomId}.txt`);

		// Tell yt-dlp to output the absolute final file path directly to the temp file
		downloadArgs.push(
			"--print-to-file",
			"after_move:filepath",
			tempFilePath,
		);

		const MAX_INFO_JSON_AGE_MS = 1 * 60 * 60 * 1000; // 1 hour
		const hasValidInfoJson =
			!job.isBatch &&
			!job._forceLiveUrl &&
			job.infoJsonPath &&
			existsSync(job.infoJsonPath) &&
			job.infoJsonFetchedAt &&
			Date.now() - job.infoJsonFetchedAt < MAX_INFO_JSON_AGE_MS;

		job.usingInfoJson = Boolean(hasValidInfoJson);

		if (hasValidInfoJson) {
			downloadArgs.push("--load-info-json", job.infoJsonPath);
		} else {
			downloadArgs.push(url);
		}

		return {downloadArgs, tempFilePath};
	}

	/**
	 * Handles the completion of a download process.
	 */
	_handleDownloadCompletion(code, randomId, actualFilePath, job, controller, diagnostics = "") {
		const wasActive = this.state.downloadControllers.delete(randomId);
		if (wasActive) {
			this._changeDownloadCount(-1);
		}

		if (controller?.isPaused) {
			if (wasActive) this._processQueue();
			return;
		}

		if (controller?.signal?.aborted) {
			this.state.activeJobs.delete(randomId);
			this.state.pausedJobs.delete(randomId);
			if (wasActive) this._processQueue();
			return;
		}

		if (code === 0) {
			if (job.browserAttempt) ipcRenderer.invoke("browser", "mediaRelease", job.browserAttempt);
			this.state.activeJobs.delete(randomId);
			this.state.pausedJobs.delete(randomId);
			this._showDownloadSuccessUI(randomId, actualFilePath, job);
			this.state.downloadedItems.add(randomId);
			this._updateClearAllButton();
		} else if (code !== null) {
			this._handleDownloadError(
				new Error(diagnostics.trim() || `Download process exited with code ${code}.`),
				randomId,
				controller,
				wasActive,
			);
			return;
		} else {
			this.state.activeJobs.delete(randomId);
			this.state.pausedJobs.delete(randomId);
		}

		if (wasActive) {
			this._processQueue();
		}

		if ($(CONSTANTS.DOM_IDS.QUIT_CHECKED)?.checked) {
			ipcRenderer.send("quit", "quit");
		}
	}

	/**
	 * Handles an error during the download process.
	 */
	_handleDownloadError(error, randomId, controller = null, wasActive = false) {
		const removedController = this.state.downloadControllers.delete(randomId);
		const isActive = wasActive || removedController;
		if (removedController) {
			this._changeDownloadCount(-1);
		}

		if (controller?.isPaused) {
			if (isActive) this._processQueue();
			return;
		}

		if (
			error.name === "AbortError" ||
			error.code === "ABORT_ERR" ||
			controller?.signal?.aborted
		) {
			console.log(`Download ${randomId} was aborted.`);
			this.state.activeJobs.delete(randomId);
			this.state.pausedJobs.delete(randomId);
			if (isActive) {
				this._processQueue();
			}
			return; // Don't treat user cancellation as an error
		}

		const failedJob = this.state.activeJobs.get(randomId);
		this.state.activeJobs.delete(randomId);
		this.state.pausedJobs.delete(randomId);
		const pauseBtn = $(`${randomId}_pause`);
		if (pauseBtn) pauseBtn.style.display = "none";

		console.error("Download Error:", error);
		const statusEl = $(`${randomId}_status`) || $(`${randomId}_prog`);
		const fillEl = $(`${randomId}_fill`);
		const speedEl = $(`${randomId}_speed`);
		const itemTitle = $(`${randomId}_title`)?.textContent || i18n.__("video");
		const mediaError = failedJob?.media && explainMediaError(error);
		const { title, detail: errorMessage, key } = mediaError || explainError(error);
		const attempt = failedJob?.browserAttempt;
		const fallback = shouldOfferMedia(attempt, key);
		if (fallback && this.openMedia(attempt)) {
			delete failedJob.browserAttempt;
		} else if (attempt && (fallback || key === "errorInterrupted")) {
			const action = document.createElement("button");
			action.className = "errMetaBtn mediaRetry";
			action.textContent = i18n.__("detectedMedia");
			action.dataset.mediaAttempt = attempt.id;
			const checkAvailable = async () => {
				action.disabled = true;
				const available = await ipcRenderer.invoke("browser", "mediaAvailable", attempt).catch(() => false);
				if (!available) action.remove();
				action.disabled = false;
				return available && action.isConnected;
			};
			action.onclick = async () => {
				if (!await checkAvailable() || !this.openMedia(attempt)) return;
				action.remove();
				delete failedJob.browserAttempt;
			};
			$(randomId)?.querySelector(".itemMetaRight")?.prepend(action);
			// A long yt-dlp download may already have outlived its snapshot.
			void checkAvailable();
		}

		if (statusEl) {
			statusEl.textContent = title;
			statusEl.title = i18n.__("errorDetails");
			statusEl.classList.add("status-error");
			statusEl.setAttribute("role", "button");
			statusEl.setAttribute("tabindex", "0");
			const openErr = () => this._showErrorModal(itemTitle, errorMessage);
			statusEl.onclick = openErr;
			statusEl.onkeydown = (e) => {
				if (e.key === "Enter" || e.key === " ") {
					e.preventDefault();
					openErr();
				}
			};
		}
		if (speedEl) speedEl.textContent = "";
		if (fillEl) fillEl.style.background = "var(--redBtn, #ef4444)";

		let errBtn = $(`${randomId}_errBtn`);
		if (!errBtn) {
			const metaRight = $(`${randomId}`)?.querySelector(".itemMetaRight");
			if (metaRight) {
				errBtn = document.createElement("button");
				errBtn.id = `${randomId}_errBtn`;
				errBtn.className = "errMetaBtn";
				errBtn.type = "button";
				errBtn.title = i18n.__("errorDetails") || "Error Details";
				errBtn.setAttribute("aria-label", i18n.__("errorDetails") || "Error Details");
				errBtn.innerHTML = `<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"></circle><line x1="12" y1="8" x2="12" y2="12"></line><line x1="12" y1="16" x2="12.01" y2="16"></line></svg>`;
				const cmdBtn = $(`${randomId}_cmdMetaBtn`);
				if (cmdBtn) {
					cmdBtn.insertAdjacentElement("beforebegin", errBtn);
				} else {
					metaRight.appendChild(errBtn);
				}
			}
		}
		if (errBtn) {
			errBtn.onclick = () => this._showErrorModal(itemTitle, errorMessage);
		}
		let retryBtn = $(`${randomId}_retryBtn`);
		if (!retryBtn) {
			const metaRight = $(`${randomId}`)?.querySelector(".itemMetaRight");
			if (metaRight && failedJob) {
				retryBtn = document.createElement("button");
				retryBtn.id = `${randomId}_retryBtn`;
				retryBtn.className = "errMetaBtn";
				retryBtn.type = "button";
				retryBtn.textContent = i18n.__("retry") || "Retry";
				retryBtn.title = retryBtn.textContent;
				retryBtn.setAttribute("aria-label", retryBtn.textContent);
				metaRight.insertBefore(retryBtn, metaRight.firstChild);
			}
		}
		if (retryBtn && failedJob) {
			if (failedJob.media) retryBtn.dataset.mediaAttempt = failedJob.media.id;
			retryBtn.onclick = async () => {
				if (retryBtn.disabled) return;
				retryBtn.disabled = true;
				if (failedJob.media && !this._canStartDownload()) {
					try {
						const result = await ipcRenderer.invoke("browser", "mediaPin", failedJob.media);
						if (result?.error) {
							retryBtn.remove();
							return;
						}
					} catch {
						retryBtn.disabled = false;
						return;
					}
					if (!retryBtn.isConnected || $(randomId)?.classList.contains("item-fade-out")) {
						ipcRenderer.invoke("browser", "mediaRelease", failedJob.media);
						return;
					}
				}
				$(randomId)?.querySelector(".mediaRetry")?.remove();
				this.state.downloadedItems.delete(randomId);
				this._updateClearAllButton();
				if (this._canStartDownload() && !(this._isChapterJob(failedJob) && this._hasActiveChapterJob())) {
					this._startDownload(failedJob, randomId);
				} else {
					if (statusEl) {
						statusEl.textContent = this._queueStatus();
						statusEl.classList.remove("status-error");
						statusEl.onclick = null;
						statusEl.onkeydown = null;
						statusEl.removeAttribute("role");
						statusEl.removeAttribute("tabindex");
						statusEl.removeAttribute("title");
					}
					$(`${randomId}_retryBtn`)?.remove();
					$(`${randomId}_errBtn`)?.remove();
					this.state.downloadQueue.push({...failedJob, queueId: randomId});
					this._processQueue();
				}
			};
		}
		this.state.downloadedItems.add(randomId);
		this._updateClearAllButton();
		if (isActive) {
			this._processQueue();
		}
	}

	/**
	 * Updates the download options state from the UI elements.
	 */
	_updateDownloadOptionsFromUI() {
		const startTime = $(CONSTANTS.DOM_IDS.START_TIME).value;
		const endTime = $(CONSTANTS.DOM_IDS.END_TIME).value;
		const duration = this.state.videoInfo.duration;
		const isLive = this.state.videoInfo.is_live;

		const startSeconds = this.parseTime(startTime);
		const endSeconds = this.parseTime(endTime);

		if (
			isLive ||
			!duration ||
			(startSeconds === 0 && (endSeconds === duration || endSeconds === 0))
		) {
			this.state.downloadOptions.rangeCmd = "";
			this.state.downloadOptions.rangeOption = "";
		} else {
			const start = startTime || "0";
			const end = endTime || "inf";
			this.state.downloadOptions.rangeCmd = `*${start}-${end}`;
			this.state.downloadOptions.rangeOption = "--download-sections";
		}

		if ($(CONSTANTS.DOM_IDS.SUB_CHECKED)?.checked) {
			const subLang =
				$(CONSTANTS.DOM_IDS.SUB_LANGUAGE_SELECT)?.value || "all";
			const subFormat =
				$(CONSTANTS.DOM_IDS.SUB_FORMAT_SELECT)?.value || "srt";
			const autoSubsFlag = subLang === "all" ? "" : " --write-auto-subs";
			this.state.downloadOptions.subs =
				`--write-subs${autoSubsFlag} --sub-format ${subFormat}/best --convert-subs ${subFormat}`;
			this.state.downloadOptions.subLangs = `--sub-langs ${subLang}`;
		} else {
			this.state.downloadOptions.subs = "";
			this.state.downloadOptions.subLangs = "";
		}
	}

	/**
	 * Increments the reference count for an active info.json temporary file.
	 * Prevents premature deletion while in-flight downloads are using it.
	 * @param {string} infoJsonPath The absolute path to the info.json file.
	 */
	_retainInfoJson(infoJsonPath) {
		if (!infoJsonPath) return;
		const current = this.state.activeInfoJsonPaths.get(infoJsonPath) || 0;
		this.state.activeInfoJsonPaths.set(infoJsonPath, current + 1);
	}

	/**
	 * Decrements the reference count for an active info.json temporary file.
	 * Deletes the file if no active downloads reference it and it is not currently loaded in the UI.
	 * @param {string} infoJsonPath The absolute path to the info.json file.
	 */
	_releaseInfoJson(infoJsonPath) {
		if (!infoJsonPath) return;
		const current = this.state.activeInfoJsonPaths.get(infoJsonPath) || 0;
		if (current <= 1) {
			this.state.activeInfoJsonPaths.delete(infoJsonPath);
			if (this.state.videoInfo?.infoJsonPath !== infoJsonPath) {
				try {
					if (existsSync(infoJsonPath)) unlinkSync(infoJsonPath);
				} catch (_) {}
			}
		} else {
			this.state.activeInfoJsonPaths.set(infoJsonPath, current - 1);
		}
	}

	/**
	 * Sweeps and removes orphan temporary files (ytdlp_info_*.info.json and ytdlp_path_*.txt)
	 * from the system temp directory on startup.
	 */
	_cleanupTempFiles() {
		try {
			const tmpDir = tmpdir();
			const active = this.state.activeInfoJsonPaths;
			const current = this.state.videoInfo?.infoJsonPath;
			const files = readdirSync(tmpDir);
			for (const file of files) {
				if (
					(file.startsWith("ytdlp_info_") &&
						file.endsWith(".info.json")) ||
					(file.startsWith("ytdlp_path_") && file.endsWith(".txt"))
				) {
					const full = join(tmpDir, file);
					if (full === current || active?.has(full)) continue;
					try {
						unlinkSync(full);
					} catch (_) {}
				}
			}
		} catch (e) {
			console.warn("Failed cleaning up temp files:", e);
		}
	}

	/**
	 * Resets the UI state for a new link.
	 */
	_resetUIForNewLink() {
		if (this.state.videoInfo?.infoJsonPath) {
			const oldPath = this.state.videoInfo.infoJsonPath;
			this.state.videoInfo.infoJsonPath = null;
			this.state.videoInfo.infoJsonFetchedAt = null;
			if (!this.state.activeInfoJsonPaths.has(oldPath)) {
				try {
					if (existsSync(oldPath)) unlinkSync(oldPath);
				} catch (_) {}
			}
		}
		this._hideInfoPanel(true);
		$(CONSTANTS.DOM_IDS.LOADING_WRAPPER).style.display = "flex";
		this._clearError();
		const customArgsHome = $("customArgsInputHome");
		if (customArgsHome) customArgsHome.value = "";
		$("homeCustomOptions").open = false;
		$(CONSTANTS.DOM_IDS.VIDEO_FORMAT_SELECT).innerHTML = "";
		$(CONSTANTS.DOM_IDS.AUDIO_FORMAT_SELECT).innerHTML = "";
		const noAudioTxt = i18n.__("noAudio");
		$(CONSTANTS.DOM_IDS.AUDIO_FOR_VIDEO_FORMAT_SELECT).innerHTML =
			`<option value="none|none">${noAudioTxt}</option>`;
		if (this.state.videoInfo) {
			this.state.videoInfo.chapters = [];
			this.state.videoInfo.subtitles = {};
			this.state.videoInfo.automatic_captions = {};
		}
		const chaptersSec = $(CONSTANTS.DOM_IDS.CHAPTERS_SECTION);
		if (chaptersSec) {
			chaptersSec.style.display = "none";
			const list = $(CONSTANTS.DOM_IDS.CHAPTERS_LIST);
			if (list) list.innerHTML = "";
		}
		const subSelect = $(CONSTANTS.DOM_IDS.SUB_LANGUAGE_SELECT);
		if (subSelect) {
			subSelect.innerHTML = `<option value="" disabled selected>${i18n?.__("none") || "No subtitles available"}</option>`;
			subSelect.disabled = true;
		}
		const subBtn = $(CONSTANTS.DOM_IDS.DOWNLOAD_SUBTITLES_BTN);
		if (subBtn) subBtn.disabled = true;
		const subBadge = $(CONSTANTS.DOM_IDS.SUBTITLES_BADGE);
		if (subBadge) {
			subBadge.textContent = "0";
			subBadge.style.display = "none";
		}
		const subChecked = $(CONSTANTS.DOM_IDS.SUB_CHECKED);
		if (subChecked) {
			subChecked.checked = false;
			subChecked.disabled = true;
		}
		const pasteBtn = $(CONSTANTS.DOM_IDS.PASTE_URL_BTN);
		if (pasteBtn) pasteBtn.disabled = true;
	}

	/**
	 * Populates the video and audio format <select> elements.
	 * @param {Array} formats The formats array from yt-dlp metadata.
	 */
	_populateFormatSelectors(formats) {
		const sizes = new Map();
		const formatter = new Intl.NumberFormat(navigator.language, {
			style: "unit", unit: "megabyte", maximumFractionDigits: 1,
		});
		const formatSize = mb => formatter.format(mb >= 10 ? Math.round(mb) : mb);
		const {videoQuality, videoCodec, showMoreFormats} =
			this.state.preferences;

		let bestMatchHeight = 0;

		const speakerIconSvg = `<svg viewBox="0 0 24 24"><path d="M3 9v6h4l5 5V4L7 9H3zm13.5 3c0-1.77-1.02-3.29-2.5-4.03v8.05c1.48-.73 2.5-2.25 2.5-4.02z"/></svg>`;

		// Convert en -> English
		const langFormatter = new Intl.DisplayNames(
			[navigator.language || "en"],
			{type: "language"},
		);
		const getLanguageName = (code) => {
			if (!code) return "";
			try {
				// Split cases like "en-US"
				const baseCode = code.split("-")[0];
				const name = langFormatter.of(baseCode);
				return name
					? name.charAt(0).toUpperCase() + name.slice(1)
					: code;
			} catch (e) {
				return code;
			}
		};

		// Find the ideal match height boundary
		formats.forEach((f) => {
			if (
				f.height &&
				f.height <= videoQuality &&
				f.height > bestMatchHeight &&
				f.video_ext !== "none"
			) {
				bestMatchHeight = f.height;
			}
		});
		if (bestMatchHeight === 0 && formats.length > 0) {
			bestMatchHeight = Math.max(
				...formats.filter((f) => f.height).map((f) => f.height),
			);
		}

		const availableCodecs = new Set(
			formats
				.filter((f) => f.height === bestMatchHeight && f.vcodec)
				.map((f) => f.vcodec.split(".")[0]),
		);
		const finalCodec = availableCodecs.has(videoCodec)
			? videoCodec
			: [...availableCodecs].pop();

		// Separate audio formats
		const audioOnlyFormats = formats.filter(
			(f) =>
				(showMoreFormats || f.ext !== "webm") &&
				formatHasAudio(f) &&
				(f.vcodec === "none" || f.video_ext === "none"),
		);

		// Helper to score audio formats for ranking & selection
		const scoreAudio = (format, preferredExt = "") => {
			let score = 0;
			const note = (format.format_note || "").toLowerCase();
			const lang = (format.language || "").toLowerCase();
			const ext = (format.ext === "webm" ? "opus" : format.ext || "").toLowerCase();

			// 1. Original vs Dubbed Language Priority
			const isOriginal =
				note.includes("original") ||
				note.includes("(default)") ||
				lang === "orig" ||
				lang === "default" ||
				(typeof format.language_preference === "number" && format.language_preference > 0);
			const isDubbed =
				note.includes("dubbed") ||
				(typeof format.language_preference === "number" && format.language_preference < 0);

			if (isOriginal) {
				score += 100000;
			} else if (!isDubbed) {
				score += 50000;
			} else {
				score += 0;
			}

			// 2. Audio Codec / Extension preference
			if (preferredExt) {
				const cleanPref = preferredExt.toLowerCase();
				if (ext === cleanPref || (format.ext || "").toLowerCase() === cleanPref) {
					score += 5000;
				}
			}

			// 3. Audio Bitrate / Quality
			const bitrate = format.abr || format.tbr || 0;
			score += bitrate * 10;

			if (note.includes("medium")) score += 300;
			else if (note.includes("high")) score += 500;
			else if (note.includes("low")) score += 100;
			else if (note.includes("ultralow")) score += 50;

			if (format.asr) {
				score += Math.round(format.asr / 1000);
			}

			return score;
		};

		const prefAudioQuality =
			localStorage.getItem("preferredAudioQuality") ||
			localStorage.getItem("preferredAudioFormat") ||
			"";
		const standaloneAudioPref =
			prefAudioQuality.toLowerCase().includes("opus") ||
			prefAudioQuality.toLowerCase().includes("webm")
				? "opus"
				: "m4a";

		let bestStandaloneAudio = null;
		let bestStandaloneScore = -Infinity;
		let bestAudioForVideo = null;
		let bestVideoScore = -Infinity;

		const videoIsWebm = finalCodec === "vp9" || finalCodec === "av01";
		const videoAudioPref = videoIsWebm ? "opus" : "m4a";

		audioOnlyFormats.forEach((f) => {
			const sScore = scoreAudio(f, standaloneAudioPref);
			if (sScore > bestStandaloneScore) {
				bestStandaloneScore = sScore;
				bestStandaloneAudio = f;
			}

			const vScore = scoreAudio(f, videoAudioPref);
			if (vScore > bestVideoScore) {
				bestVideoScore = vScore;
				bestAudioForVideo = f;
			}
		});

		let isAVideoSelected = false;

		const videoOptions = [];
		const audioOptions = [];

		formats.forEach((format) => {
			let sizeInMB = null;
			let isApprox = false;

			if (format.filesize) {
				sizeInMB = format.filesize / 1000000;
			} else if (format.filesize_approx) {
				sizeInMB = format.filesize_approx / 1000000;
				isApprox = true;
			} else if (this.state.videoInfo.duration && format.tbr) {
				sizeInMB = (this.state.videoInfo.duration * format.tbr) / 8000;
				isApprox = true;
			}

			sizes.set(String(format.format_id), sizeInMB);
			const displaySize = sizeInMB
				? `${isApprox ? "~" : ""}${formatSize(sizeInMB)}`
				: "—";

			if (format.video_ext !== "none" && format.vcodec !== "none") {
				if (
					!showMoreFormats &&
					(format.ext === "webm" || format.vcodec?.startsWith("vp"))
				) {
					return;
				}

				let isSelected = false;
				const hasAudio = formatHasAudio(format);

				if (
					!isAVideoSelected &&
					format.height === bestMatchHeight &&
					format.vcodec?.startsWith(finalCodec)
				) {
					isSelected = true;
					isAVideoSelected = true;
				}

				const quality = [
					format.height ? Number(format.height) + "p" : i18n.__("video"),
					Number(format.fps) > 0 && Math.round(format.fps) + " fps",
					format.dynamic_range,
				].filter(Boolean).join(" · ");
				const vcodecText = formatVideoCodec(format.vcodec);

				let audioMarkup = `<div class="audio-placeholder"></div>`;
				if (hasAudio) {
					const langName = getLanguageName(format.language);
					const langSpan = langName
						? `<span class="lang-text">${escapeHtml(langName)}</span>`
						: "";

					if (langName) {
						audioMarkup = `
							<div class="audio-indicator">
								${speakerIconSvg}
								${langSpan}
							</div>
						`;
					} else {
						audioMarkup = `
							<div class="audio-no-bg">
								${speakerIconSvg}
								${langSpan}
							</div>
						`;
					}
				}

				const bitrateText = formatBitrate(format.vbr || format.tbr);

				const codecHtml = `<span class="codec-text">${escapeHtml(vcodecText)}</span>`;

				const bitrateHtml = showMoreFormats
					? `<span class="bitrate-text">${bitrateText}</span>`
					: "";

				const gridClass = showMoreFormats
					? "video-grid-extended"
					: "video-grid-compact";

				const optionTextFallback = showMoreFormats
					? `${quality} ${format.ext} ${vcodecText} ${bitrateText} ${displaySize}`
							.replace(/\s+/g, " ")
							.trim()
					: `${quality} ${format.ext} ${displaySize}`;

				const htmlContent = `
                <div class="modern-option-row ${gridClass}">
                    <span class="main-text">${escapeHtml(quality)}${isSelected ? `<small class="format-recommendation">${escapeHtml(i18n.__("qualityBalancedDesc"))}</small>` : ""}</span>
                    <span class="badge badge-format">${escapeHtml(format.ext)}</span>
                    ${codecHtml}
                    ${bitrateHtml}
                    <span class="size-text">${displaySize}</span>
                    ${audioMarkup}
                </div>
            `;

				videoOptions.push({
					text: optionTextFallback,
					value: `${format.format_id}|${format.ext}|${format.height}|${format.vcodec}|${hasAudio ? "hasAudio" : "noAudio"}`,
					selected: isSelected,
					html: htmlContent,
				});

				// PROCESS AUDIO ONLY CHANNELS
			} else if (
				formatHasAudio(format) &&
				(format.vcodec === "none" || format.video_ext === "none")
			) {
				if (!showMoreFormats && format.ext === "webm") return;

				const audioExt = format.ext === "webm" ? "opus" : format.ext;

				const note = /^default, high$/i.test(format.format_note)
					? i18n.__("qualityHigh")
					: format.format_note;
				const language = getLanguageName(format.language);
				const formatNote = language && note?.toLowerCase().startsWith(language.toLowerCase())
					? note
					: [language, note].filter(Boolean).join(" · ") || i18n.__("unknownQuality");

				const isStandaloneSelected =
					bestStandaloneAudio &&
					format.format_id === bestStandaloneAudio.format_id;

				// HTML for Audio Grid
				const htmlContent = `
                <div class="modern-option-row audio-grid">
                    <span class="main-text">${escapeHtml(formatNote)}</span>
                    <span class="badge badge-format">${escapeHtml(audioExt)}</span>
                    <span class="size-text">${displaySize}</span>
                </div>
            `;

				audioOptions.push({
					text: `${formatNote} ${audioExt} ${displaySize}`,
					value: `${format.format_id}|${format.ext}`,
					selected: Boolean(isStandaloneSelected),
					html: htmlContent,
				});
			}
		});

		const hasAudioTrack = audioOptions.length > 0;
		$(CONSTANTS.DOM_IDS.AUDIO_PRESENT_SECTION).hidden = !hasAudioTrack;
		$("audioDownload").hidden = !hasAudioTrack;
		$("videoDownload").hidden = !videoOptions.length;
		$("videoToggle").hidden = !videoOptions.length;
		if (!videoOptions.length) selectAudio(false);

		const videoSelectEl = $(CONSTANTS.DOM_IDS.VIDEO_FORMAT_SELECT);
		const audioSelectEl = $(CONSTANTS.DOM_IDS.AUDIO_FORMAT_SELECT);
		const audioForVideoSelectEl = $(
			CONSTANTS.DOM_IDS.AUDIO_FOR_VIDEO_FORMAT_SELECT,
		);

		const mountSlimSelect = (domElement, optionsData) => {
			if (!domElement) return;

			if (domElement.slim) {
				domElement.slim.destroy();
			}

			domElement.slim = new SlimSelect({
				select: domElement,
				data: optionsData,
				settings: {
					showSearch: true,
					contentLocation: document.body,
				},
				events: {
					afterOpen: () => {
						document
							.querySelectorAll(".ss-option.ss-selected")
							.forEach((el) => {
								el.addEventListener(
									"click",
									() => {
										domElement.slim.close();
									},
									{once: true},
								);
							});
					},
				},
			});
			const label = domElement.labels[0];
			const control = domElement.parentElement.querySelector(".ss-main");
			if (label && control) control.setAttribute("aria-label", label.textContent);
		};

		if (videoOptions.length > 0) {
			mountSlimSelect(videoSelectEl, videoOptions);
		}

		if (audioOptions.length > 0) {
			mountSlimSelect(audioSelectEl, audioOptions);
		}

		const audioForVideoOptions = audioOptions.map((opt) => {
			const isMatch =
				bestAudioForVideo &&
				opt.value.startsWith(`${bestAudioForVideo.format_id}|`);
			return {
				...opt,
				selected: Boolean(isMatch),
			};
		});

		const noAudioTxt = i18n.__("noAudio") || "No Audio";

		audioForVideoOptions.push({
			text: noAudioTxt,
			value: "none|none",
			selected: !bestAudioForVideo,
			html: `
        <div class="modern-option-row audio-grid">
            <span class="main-text">${noAudioTxt}</span>
        </div>
    `,
		});

		mountSlimSelect(audioForVideoSelectEl, audioForVideoOptions);

		const updateSummary = () => {
			const audioOnly = $("audioToggle").querySelector("button").ariaPressed === "true";
			const [videoId, , , , audioFlag] = videoSelectEl.value.split("|");
			const integrated = audioFlag === "hasAudio";
			$("audioForVideo").hidden = integrated || !hasAudioTrack;
			const trackId = audioForVideoSelectEl.value.split("|")[0];
			const separate = !integrated && hasAudioTrack && trackId !== "none";
			const audioId = audioOnly ? audioSelectEl.value.split("|")[0] : trackId;
			const videoButton = $("videoToggle").querySelector("button");
			const videoLabel = integrated || separate ? "videoWithAudio" : "video";
			videoButton.dataset.translate = videoLabel;
			videoButton.textContent = i18n.__(videoLabel);
			const videoSize = sizes.get(videoId);
			const audioSize = sizes.get(audioId);
			const range = $("min-slider").valueAsNumber > 0 ||
				$("max-slider").valueAsNumber < Number($("max-slider").max);
			const compatible = $("compatibleModeChecked").checked;
			const output = $("homeOutputFormatSelect").value !== "auto" && !compatible;
			const configured = Boolean($("customArgsInputHome").value.trim());
			const common = [$("quitChecked").checked, $("subChecked").checked, range, configured].filter(Boolean).length;
			const enabled = common + Number(!audioOnly && (compatible || output));
			const subtitlesSelection = $("subLanguageSelect").selectedOptions[0];
			const changedSubtitles = (subtitlesSelection && !subtitlesSelection.defaultSelected)
				|| $("subFormatSelect").value !== "srt";
			$("homeArgsConfigured").hidden = !configured;
			$("resetHomeOptions").hidden = !(enabled || changedSubtitles);
			for (const count of document.querySelectorAll("#hidden .option-count")) {
				count.textContent = enabled ? String(enabled) : "";
			}
			let estimate = "";
			if (!range && !this.state.videoInfo.is_live) {
				const total = audioOnly ? audioSize : videoSize + (separate ? audioSize : 0);
				if (!audioOnly && separate && (!audioSize || !videoSize)) {
					const part = mb => mb ? "≈ " + formatSize(mb) : "—";
					estimate = i18n.__("video") + " " + part(videoSize)
						+ " · " + i18n.__("audio") + " " + part(audioSize);
				} else if (total && (!audioOnly || hasAudioTrack)) {
					estimate = i18n.__("totalSize") + " ≈ " + formatSize(total);
				}
			}
			$("downloadEstimate").textContent = estimate;
		};
		$("hidden").onchange = updateSummary;
		$("advanced").oninput = updateSummary;
		$("btnContainer").onclick = updateSummary;
		updateSummary();
	}

	/**
	 * Shows the hidden panel with video information.
	 */
	_displayInfoPanel() {
		const info = this.state.videoInfo;
		const title = $(CONSTANTS.DOM_IDS.TITLE_INPUT);
		const editTitle = $("editMediaTitle");
		const heading = editTitle.querySelector("span");
		const editor = $("titleEditor");
		const apply = $("applyTitle");
		const finishEditing = (save, restoreFocus = true) => {
			if (save) info.title = title.value.replace(/[\r\n]+/g, " ").trim() || info.title;
			heading.textContent = editTitle.title = title.value = info.title;
			editTitle.hidden = false;
			editor.hidden = true;
			if (restoreFocus) editTitle.focus();
		};
		finishEditing(false, false);
		editTitle.onclick = () => {
			editTitle.hidden = true;
			editor.hidden = false;
			apply.disabled = false;
			title.focus();
			title.select();
		};
		title.oninput = () => { apply.disabled = !title.value.trim(); };
		apply.onclick = () => finishEditing(true);
		$("cancelTitle").onclick = () => finishEditing(false);
		editor.onkeydown = event => {
			if (event.isComposing) return;
			if (event.key === "Escape" || (event.key === "Enter" && event.target === title)) {
				event.preventDefault();
				event.stopPropagation();
				if (event.key === "Escape" || !apply.disabled) finishEditing(event.key === "Enter");
			}
		};
		editor.onfocusout = event => {
			if (!editor.hidden && !editor.contains(event.relatedTarget)) finishEditing(true, false);
		};
		const image = $("previewImage");
		image.hidden = true;
		image.onload = () => { image.hidden = false; };
		image.onerror = () => { image.hidden = true; };
		if (info.thumbnail && this._isSafeWebUrl(info.thumbnail)) image.src = info.thumbnail;
		else image.removeAttribute("src");
		$("previewMeta").textContent = [
			info.channel, info.extractor_key, info.duration && formatTime(info.duration),
		].filter(Boolean).join(" · ");

		document
			.querySelectorAll(CONSTANTS.DOM_IDS.URL_INPUTS)
			.forEach((el) => {
				el.value = info.url;
			});

		const hiddenPanel = $(CONSTANTS.DOM_IDS.HIDDEN_PANEL);
		hiddenPanel.style.display = "inline-block";
		hiddenPanel.classList.remove("scaleUp", "scale", "fade-out");
		hiddenPanel.classList.add("fade-in");
		this._renderChaptersUI();
		this._updateEmptyStateUI();
	}

	/**
	 * Renders available chapters if any exist in videoInfo.
	 */
	_renderChaptersUI() {
		const chaptersSection = $(CONSTANTS.DOM_IDS.CHAPTERS_SECTION);
		const chaptersList = $(CONSTANTS.DOM_IDS.CHAPTERS_LIST);
		const badge = $(CONSTANTS.DOM_IDS.CHAPTERS_BADGE);

		if (!chaptersSection || !chaptersList) return;

		const chapters = this.state.videoInfo?.chapters;
		if (!Array.isArray(chapters) || chapters.length === 0) {
			chaptersSection.style.display = "none";
			chaptersList.innerHTML = "";
			return;
		}

		if (badge) badge.textContent = String(chapters.length);
		chaptersList.innerHTML = "";

		chapters.forEach((chapter, index) => {
			const row = document.createElement("label");
			row.className = "chapter-row";
			row.htmlFor = `chapter_cb_${index}`;

			const cb = document.createElement("input");
			cb.type = "checkbox";
			cb.className = "chapter-cb";
			cb.id = `chapter_cb_${index}`;
			cb.dataset.index = String(index);
			cb.addEventListener("change", () => {
				row.classList.toggle("selected", cb.checked);
				this._updateChaptersButtonState();
			});

			const titleSpan = document.createElement("span");
			titleSpan.className = "chapter-row-title";
			const defaultChapterName = (i18n?.__("chapter") || "Chapter").trim();
			const titleText = chapter.title || `${defaultChapterName} ${index + 1}`;
			titleSpan.textContent = titleText;
			titleSpan.title = titleText;

			const timeSpan = document.createElement("span");
			timeSpan.className = "chapter-row-time";
			const startSec = Math.max(0, Math.floor(chapter.start_time || 0));
			const endSec = Math.max(
				startSec,
				Math.floor(
					chapter.end_time || this.state.videoInfo.duration || 0,
				),
			);
			timeSpan.textContent = `${this._formatTime(startSec)} - ${this._formatTime(endSec)}`;

			row.append(cb, titleSpan, timeSpan);
			chaptersList.appendChild(row);
		});

		this._updateChaptersButtonState();
		chaptersSection.style.display = "flex";
	}

	/**
	 * Updates the chapter download button label and disabled state.
	 */
	_updateChaptersButtonState() {
		const downloadBtn = $(CONSTANTS.DOM_IDS.DOWNLOAD_CHAPTERS_BTN);
		if (!downloadBtn) return;
		const checkedCount = document.querySelectorAll(
			"#chaptersList .chapter-cb:checked",
		).length;
		downloadBtn.disabled = checkedCount === 0;
		const baseDownloadText =
			i18n?.__("downloadSelectedChapters") || "Download Selected Chapters";
		downloadBtn.textContent = `${baseDownloadText} (${checkedCount})`;
	}

	/**
	 * Toggles all chapter checkboxes.
	 * @param {boolean} select
	 */
	_toggleAllChapters(select) {
		const cbs = document.querySelectorAll("#chaptersList .chapter-cb");
		cbs.forEach((cb) => {
			cb.checked = select;
			const row = cb.closest(".chapter-row");
			if (row) row.classList.toggle("selected", select);
		});
		this._updateChaptersButtonState();
	}

	/**
	 * Downloads only the selected chapters as individual jobs.
	 */
	_downloadSelectedChapters() {
		const checked = Array.from(
			document.querySelectorAll("#chaptersList .chapter-cb:checked"),
		);
		if (checked.length === 0) return;

		const chapters = this.state.videoInfo.chapters || [];
		const isAudioTab = $("audioList")?.style.display !== "none";
		const type = isAudioTab ? "audio" : "video";

		this._updateDownloadOptionsFromUI();
		this._hideInfoPanel(true);

		const presetQuality = document.getElementById("presetQualitySelect")?.value;
		const presetFormat = document.getElementById("presetFormatSelect")?.value;
		const videoFormatVal =
			$(CONSTANTS.DOM_IDS.VIDEO_FORMAT_SELECT)?.value ||
			(presetQuality ? presetQuality : "1080");
		const audioFormatVal =
			$(CONSTANTS.DOM_IDS.AUDIO_FORMAT_SELECT)?.value ||
			presetFormat ||
			"mp3";
		const extractFormatVal =
			$(CONSTANTS.DOM_IDS.EXTRACT_SELECTION)?.value ||
			presetFormat ||
			"mp3";

		const baseSnapshot = {
			videoFormat: videoFormatVal,
			audioForVideoFormat:
				$(CONSTANTS.DOM_IDS.AUDIO_FOR_VIDEO_FORMAT_SELECT)?.value ||
				"best",
			audioFormat: audioFormatVal,
			extractFormat: extractFormatVal,
			extractQuality:
				$(CONSTANTS.DOM_IDS.EXTRACT_QUALITY_SELECT)?.value || "0",
			outputFormat:
				$(CONSTANTS.DOM_IDS.HOME_OUTPUT_FORMAT_SELECT)?.value || "auto",
			compatibleMode:
				$(CONSTANTS.DOM_IDS.COMPATIBLE_MODE_CHECKED)?.checked || false,
		};

		const customArgs = this._getCustomArgs();

		checked.forEach((cb) => {
			const index = parseInt(cb.dataset.index, 10);
			const chapter = chapters[index];
			if (!chapter) return;

			const startSec = Math.max(0, Math.floor(chapter.start_time || 0));
			const endSec = Math.max(
				startSec,
				Math.floor(
					chapter.end_time || this.state.videoInfo.duration || 0,
				),
			);
			const startTimeStr = this._formatTime(startSec);
			const endTimeStr = this._formatTime(endSec);
			const chapterNum = index + 1;
			const defaultChapterName = (i18n?.__("chapter") || "Chapter").trim();
			const rawTitle =
				chapter.title?.trim() || `${defaultChapterName} ${chapterNum}`;
			const escapedDefault = defaultChapterName.replace(
				/[.*+?^${}()|[\]\\]/g,
				"\\$&",
			);
			const hasIndexPrefix = new RegExp(
				`^((chapter|${escapedDefault})\\s+0*${chapterNum}|0*${chapterNum})([\\.\\s\\-_:]|$)`,
				"i",
			).test(rawTitle);
			const chapterTitle = hasIndexPrefix
				? rawTitle
				: `${chapterNum}. ${rawTitle}`;

			const chapterJob = {
				type,
				url: this.state.videoInfo.url,
				cookieOverride: this.state.videoInfo.cookieOverride,
				title: `${this.state.videoInfo.title} - ${chapterTitle}`,
				chapterTitle,
				chapterIndex: chapterNum,
				channel: this.state.videoInfo.channel,
				thumbnail: this.state.videoInfo.thumbnail,
				duration: Math.max(1, endSec - startSec),
				infoJsonPath: this.state.videoInfo.infoJsonPath,
				infoJsonFetchedAt: this.state.videoInfo.infoJsonFetchedAt,
				options: {
					...this.state.downloadOptions,
					rangeOption: "--download-sections",
					rangeCmd: `*${startTimeStr}-${endTimeStr}`,
				},
				isAuto: false,
				isBatch: false,
				presetQuality:
					presetQuality || this.state.batchPreset.quality || "1080",
				presetFormat:
					presetFormat ||
					this.state.batchPreset.format ||
					(type === "video" ? "mp4" : "mp3"),
				videoCodec:
					this.state.preferences?.videoCodec ||
					localStorage.getItem(
						CONSTANTS.LOCAL_STORAGE_KEYS.PREFERRED_VIDEO_CODEC,
					) ||
					"avc1",
				uiSnapshot: {...baseSnapshot},
				customArgs,
				isChapter: true,
			};

			if (
				this._canStartDownload() &&
				!this._hasActiveChapterJob()
			) {
				this._startDownload(chapterJob);
			} else {
				this._queueDownload(chapterJob);
			}
		});
	}

	/**
	 * Populates the subtitles language selector with available subtitles.
	 * @param {object} [subtitles={}]
	 * @param {object} [autoCaptions={}]
	 */
	_populateSubtitles(subtitles = {}, autoCaptions = {}) {
		const subSelect = $(CONSTANTS.DOM_IDS.SUB_LANGUAGE_SELECT);
		const subFormat = $(CONSTANTS.DOM_IDS.SUB_FORMAT_SELECT);
		const subBtn = $(CONSTANTS.DOM_IDS.DOWNLOAD_SUBTITLES_BTN);
		const subBadge = $(CONSTANTS.DOM_IDS.SUBTITLES_BADGE);
		const subChecked = $(CONSTANTS.DOM_IDS.SUB_CHECKED);

		if (!subSelect) return;

		subSelect.innerHTML = "";

		const subs = subtitles || {};
		const autos = autoCaptions || {};
		const manualKeys = Object.keys(subs);
		const autoKeys = Object.keys(autos);
		const allKeys = Array.from(new Set([...manualKeys, ...autoKeys]));
		subFormat.disabled = allKeys.length === 0;

		if (allKeys.length === 0) {
			const opt = document.createElement("option");
			opt.value = "";
			opt.disabled = true;
			opt.selected = true;
			opt.defaultSelected = true;
			opt.textContent = i18n.__("noSubtitlesAvailable");
			subSelect.appendChild(opt);
			subSelect.disabled = true;
			if (subBtn) subBtn.disabled = true;
			if (subBadge) {
				subBadge.textContent = "0";
				subBadge.style.display = "none";
			}
			if (subChecked) {
				subChecked.checked = false;
				subChecked.disabled = true;
			}
			return;
		}

		subSelect.disabled = false;
		if (subBtn) subBtn.disabled = false;
		if (subChecked) subChecked.disabled = false;
		if (subBadge) {
			subBadge.textContent = i18n.__("subtitleLanguageCount")
				.replace("{count}", allKeys.length.toLocaleString());
			subBadge.style.display = "inline-block";
		}

		let displayNames;
		try {
			displayNames = new Intl.DisplayNames(["en"], {type: "language"});
		} catch (_) {}

		const options = allKeys.map((key) => {
			const isManual = Boolean(subs[key]);
			const rawName =
				(subs[key] && subs[key][0]?.name) ||
				(autos[key] && autos[key][0]?.name) ||
				"";

			let label = rawName.endsWith(` - ${key}`) ? rawName.slice(0, -key.length - 3) : rawName;
			if (!label) {
				try {
					label = displayNames ? displayNames.of(key) : key;
				} catch (_) {
					label = key;
				}
			}

			if (!isManual && !label.toLowerCase().includes("auto")) {
				label = `${label} (auto)`;
			}

			return {key, label, isManual};
		});

		options.sort((a, b) => {
			if (a.isManual !== b.isManual) return a.isManual ? -1 : 1;
			return a.label.localeCompare(b.label);
		});

		if (manualKeys.length > 0) {
			const allOpt = document.createElement("option");
			allOpt.value = "all";
			allOpt.textContent =
				manualKeys.length > 1
					? `All Subtitles (${manualKeys.length})`
					: "All Subtitles";
			subSelect.appendChild(allOpt);
		}

		options.forEach((item) => {
			const opt = document.createElement("option");
			opt.value = item.key;
			opt.textContent = item.label;
			subSelect.appendChild(opt);
		});

		const preferred =
			options.find((o) => o.key === "en" && o.isManual) ||
			options.find((o) => o.key.startsWith("en") && o.isManual) ||
			options.find((o) => o.key === "en") ||
			options.find((o) => o.isManual) ||
			options[0];

		if (preferred) {
			subSelect.value = preferred.key;
		} else if (manualKeys.length > 0) {
			subSelect.value = "all";
		} else if (options[0]) {
			subSelect.value = options[0].key;
		}
		subSelect.selectedOptions[0].defaultSelected = true;
	}

	/**
	 * Downloads only the selected subtitles.
	 */
	_downloadSubtitles() {
		const subSelect = $(CONSTANTS.DOM_IDS.SUB_LANGUAGE_SELECT);
		const subLang = subSelect?.value;
		if (!subLang || subSelect.disabled) return;
		const subFormat = $(CONSTANTS.DOM_IDS.SUB_FORMAT_SELECT)?.value || "srt";

		this._updateDownloadOptionsFromUI();
		this._hideInfoPanel(true);

		const downloadJob = {
			type: "subtitles",
			url: this.state.videoInfo.url,
			cookieOverride: this.state.videoInfo.cookieOverride,
			title: this.state.videoInfo.title,
			channel: this.state.videoInfo.channel,
			thumbnail: this.state.videoInfo.thumbnail,
			duration: this.state.videoInfo.duration,
			infoJsonPath: this.state.videoInfo.infoJsonPath,
			infoJsonFetchedAt: this.state.videoInfo.infoJsonFetchedAt,
			options: {
				...this.state.downloadOptions,
				rangeCmd: "",
				rangeOption: "",
				subLang,
				subFormat,
			},
			uiSnapshot: {
				subLang,
				subFormat,
			},
			customArgs: this._getCustomArgs(),
		};

		if (this._canStartDownload()) {
			this._startDownload(downloadJob);
		} else {
			this._queueDownload(downloadJob);
		}
	}

	/**
	 * Formats command arguments into a terminal/shell-friendly command string with proper quoting.
	 * @param {string[]} args Command arguments
	 * @param {string} [url] Source video URL
	 * @returns {string}
	 */
	_formatYtDlpCommand(args = [], url = "") {
		const bin = this.state.ytDlpPath || "yt-dlp";
		const binFormatted = bin.includes(" ") ? `"${bin}"` : bin;

		const cleanArgs = ["--ignore-config"];
		for (let i = 0; i < args.length; i++) {
			const arg = args[i];
			if (arg === "--print-to-file") {
				i += 2; // skip after_move:filepath and tempFilePath
				continue;
			}
			if (arg === "--load-info-json") {
				i += 1; // skip json path
				if (url && !cleanArgs.includes(url)) cleanArgs.push(url);
				continue;
			}
			cleanArgs.push(arg);
		}

		if (url && !cleanArgs.includes(url)) {
			cleanArgs.push(url);
		}

		// Simple CLI flags like -f, -o, -P, -x, --no-playlist, --no-mtime don't need quotes
		const isSafeFlag = /^--?[a-zA-Z0-9_-]+$/;

		const formattedArgs = cleanArgs.map((arg) => {
			if (typeof arg !== "string") return `"${String(arg)}"`;
			if (isSafeFlag.test(arg)) {
				return arg;
			}
			// Wrap URLs, paths, format strings, templates, and arguments in quotes for terminal compatibility
			const escaped = arg.replace(/"/g, '\\"');
			return `"${escaped}"`;
		});

		return [binFormatted, ...formattedArgs].join(" ");
	}

	/**
	 * Shows a modal dialog displaying the full yt-dlp command with a one-click copy option.
	 * @param {string} commandStr The formatted command string.
	 */
	_showCommandModal(commandStr) {
		const existingModal = document.getElementById("cmdModalBackdrop");
		if (existingModal) existingModal.remove();

		const safeCmd = escapeHtml(commandStr || "yt-dlp");
		const modalHTML = `
            <div id="cmdModalBackdrop" class="cmd-modal-backdrop">
                <div class="cmd-modal-dialog" role="dialog" aria-modal="true" aria-labelledby="cmdModalTitle">
                    <div class="cmd-modal-header">
                        <div class="cmd-modal-title" id="cmdModalTitle">
                            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                                <polyline points="4 17 10 11 4 5"></polyline>
                                <line x1="12" y1="19" x2="20" y2="19"></line>
                            </svg>
                            <span>yt-dlp Command</span>
                        </div>
                        <button class="cmd-modal-close" id="cmdModalCloseBtn" aria-label="Close" title="${i18n.__("close") || "Close"}">
                            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
                                <line x1="18" y1="6" x2="6" y2="18"></line>
                                <line x1="6" y1="6" x2="18" y2="18"></line>
                            </svg>
                        </button>
                    </div>
                    <div class="cmd-modal-body">
                        <pre class="cmd-code-box" id="cmdCodeText"><code>${safeCmd}</code></pre>
                    </div>
                    <div class="cmd-modal-footer">
                        <button class="cmd-modal-btn cmd-modal-btn-close" id="cmdModalCancelBtn" type="button">${i18n.__("close") || "Close"}</button>
                        <button class="cmd-modal-btn cmd-modal-btn-copy" id="cmdModalCopyBtn" type="button">
                            <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                                <rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect>
                                <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path>
                            </svg>
                            <span id="cmdModalCopyText">${i18n.__("clickToCopy") || "Copy Command"}</span>
                        </button>
                    </div>
                </div>
            </div>`;

		document.body.insertAdjacentHTML("beforeend", modalHTML);
		const backdrop = document.getElementById("cmdModalBackdrop");

		// Trigger entrance animation
		requestAnimationFrame(() => {
			backdrop?.classList.add("active");
		});

		const closeModal = () => {
			backdrop?.classList.remove("active");
			document.removeEventListener("keydown", onKeyDown);
			setTimeout(() => backdrop?.remove(), 200);
		};

		const onKeyDown = (e) => {
			if (e.key === "Escape") {
				closeModal();
			}
		};
		document.addEventListener("keydown", onKeyDown);

		document.getElementById("cmdModalCloseBtn")?.addEventListener("click", closeModal);
		document.getElementById("cmdModalCancelBtn")?.addEventListener("click", closeModal);
		backdrop?.addEventListener("click", (e) => {
			if (e.target === backdrop) closeModal();
		});

		document.getElementById("cmdModalCopyBtn")?.addEventListener("click", () => {
			const clipApi = window.electronAPI?.clipboard || clipboard;
			if (clipApi) {
				clipApi.writeText(commandStr);
				const copyTextEl = document.getElementById("cmdModalCopyText");
				if (copyTextEl) copyTextEl.textContent = i18n.__("copiedText") || "Copied!";
				this._showPopup(i18n.__("copiedText") || "Command copied to clipboard!");
				setTimeout(() => {
					if (copyTextEl) copyTextEl.textContent = i18n.__("clickToCopy") || "Copy Command";
				}, 2000);
			}
		});
	}

	/**
	 * Shows a modal dialog displaying download error details with a one-click copy option.
	 * @param {string} title The video or task title.
	 * @param {string} errorMessage The formatted error message.
	 */
	_showErrorModal(title, errorMessage) {
		const existingModal = document.getElementById("errModalBackdrop");
		if (existingModal) return;

		const summary = explainError(errorMessage);
		const safeTitle = escapeHtml(title);
		const safeErr = escapeHtml(summary.detail);
		const modalHTML = `
			<dialog id="errModalBackdrop" class="cmd-modal-backdrop" aria-labelledby="errModalTitle">
				<div class="cmd-modal-dialog">
                    <div class="cmd-modal-header">
						<div class="cmd-modal-title" id="errModalTitle">
                            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                                <circle cx="12" cy="12" r="10"></circle>
                                <line x1="12" y1="8" x2="12" y2="12"></line>
                                <line x1="12" y1="16" x2="12.01" y2="16"></line>
                            </svg>
                            <span>${escapeHtml(summary.title)}</span>
                        </div>
                        <button class="cmd-modal-close" id="errModalCloseBtn" aria-label="${i18n.__("close")}" title="${i18n.__("close") || "Close"}">
                            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
                                <line x1="18" y1="6" x2="6" y2="18"></line>
                                <line x1="6" y1="6" x2="18" y2="18"></line>
                            </svg>
                        </button>
                    </div>
                    <div class="cmd-modal-body">
						<div class="error-item-title">${safeTitle}</div>
						${summary.hint ? `<div>${escapeHtml(summary.hint)}</div>` : ""}
						<pre class="cmd-code-box err-code-box" id="errCodeText" tabindex="0"><code>${safeErr}</code></pre>
                    </div>
                    <div class="cmd-modal-footer">
                        <button class="cmd-modal-btn cmd-modal-btn-close" id="errModalCancelBtn" type="button">${i18n.__("close") || "Close"}</button>
                        <button class="cmd-modal-btn cmd-modal-btn-copy" id="errModalCopyBtn" type="button">
                            <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                                <rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect>
                                <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path>
                            </svg>
							<span id="errModalCopyText" aria-live="polite"></span>
                        </button>
                    </div>
                </div>
			</dialog>`;

		document.body.insertAdjacentHTML("beforeend", modalHTML);
		const backdrop = document.getElementById("errModalBackdrop");
		backdrop.showModal();

		// Trigger entrance animation
		requestAnimationFrame(() => {
			backdrop?.classList.add("active");
		});

		const closeModal = () => {
			backdrop.classList.remove("active");
			setTimeout(() => {
				backdrop.close();
				backdrop.remove();
			}, matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 200);
		};
		backdrop.addEventListener("cancel", (event) => {
			event.preventDefault();
			closeModal();
		});

		document.getElementById("errModalCloseBtn")?.addEventListener("click", closeModal);
		document.getElementById("errModalCancelBtn")?.addEventListener("click", closeModal);
		backdrop?.addEventListener("click", (e) => {
			if (e.target === backdrop) closeModal();
		});

		if (summary.settings) {
			backdrop.querySelector(".cmd-modal-footer").prepend(settingsButton(summary.settings, closeModal));
		}
		bindCopy(document.getElementById("errModalCopyBtn"), summary.detail);
	}

	/**
	 * Creates the initial UI element for a new download.
	 * @param {string} randomId The unique ID of the download item element.
	 * @param {object} job The download job data.
	 * @param {boolean} [isQueued=false] Whether this item is initially queued.
	 */
	_createDownloadUI(randomId, job, isQueued = false) {
		const safeTitle = escapeHtml(job.title || "Video");
		const safeChannel = escapeHtml(job.channel || "");
		const isSafeUrl = this._isSafeWebUrl(job.url);
		const thumbnailUrl = job.thumbnail;
		const hasThumbnail =
			typeof thumbnailUrl === "string" && this._isSafeWebUrl(thumbnailUrl);
		const thumbnailType = job.type === "video" || job.type === "subtitles" ? job.type : "audio";
		const fallbackThumbnail = "../assets/images/download-placeholder.svg#" + thumbnailType;
		const initialStatus = isQueued
			? this._queueStatus()
			: (i18n.__("preparing") || "Preparing...");

		const itemHTML = `
            <div class="item item-fade-in" id="${randomId}">
                <div class="itemIconBox">
                    <img alt="thumbnail" class="itemIcon" crossorigin="anonymous">
                    ${
						hasThumbnail
							? `<button id="${randomId}_thumbOpen" class="openThumbBtn" title="${i18n.__(
									"thumbnail",
								) || "Thumbnail"}" aria-label="Open Thumbnail"><svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"></path><polyline points="15 3 21 3 21 9"></polyline><line x1="10" y1="14" x2="21" y2="3"></line></svg></button>`
							: ""
					}
                    <span class="itemType">${i18n.__(thumbnailType)}${job?.chapterTitle ? ` • ${escapeHtml(job.chapterTitle)}` : (job?.options?.rangeCmd ? ` • ${escapeHtml(job.options.rangeCmd.replace("*", ""))}` : "")}</span>
                </div>
                <div class="itemTopActions">
                    ${
						!isQueued
							? `<button class="itemPause" id="${randomId}_pause" title="${i18n.__(
									"pause",
								) || "Pause"}" aria-label="Pause download">
                        <svg viewBox="0 0 24 24" width="13" height="13" fill="currentColor"><rect x="6" y="4" width="4" height="16" rx="1"></rect><rect x="14" y="4" width="4" height="16" rx="1"></rect></svg>
                    </button>`
							: ""
					}
                    <button class="itemClose" id="${randomId}_close" title="${i18n.__("cancel") || "Cancel"}" aria-label="Cancel download">
                        <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>
                    </button>
                </div>
                <div class="itemBody">
                    <div class="itemTitle" id="${randomId}_title" title="${safeTitle}" ${isSafeUrl ? 'tabindex="0" role="link"' : ""}>${safeTitle}</div>
					${safeChannel ? `<div class="itemChannel"><svg class="channelIcon" viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"></path><circle cx="12" cy="7" r="4"></circle></svg><span>${safeChannel}</span></div>` : ""}
					<div class="itemProgressSection" id="${randomId}_progressSection">
						<div class="itemProgressMeta">
							<span class="itemProgStatus" id="${randomId}_status">${initialStatus}</span>
							<div class="itemMetaRight">
								<span class="itemSpeed" id="${randomId}_speed"></span>
								<button id="${randomId}_cmdMetaBtn" class="cmdMetaBtn" type="button" title="View yt-dlp Command" aria-label="View yt-dlp command">
									<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
										<polyline points="4 17 10 11 4 5"></polyline>
										<line x1="12" y1="19" x2="20" y2="19"></line>
									</svg>
								</button>
							</div>
						</div>
						<div id="${randomId}_prog" class="custom-progress">
							<div class="custom-progress-fill" id="${randomId}_fill" style="width: 0%;"></div>
						</div>
					</div>
					<div class="itemActions" id="${randomId}_actions" style="display: none;">
						<button id="${randomId}_openBtn" class="openFileBtn" type="button">
							<svg class="btnIcon" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
								<path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"></path>
							</svg>
							<span>${i18n.__("openFile") || "Open file"}</span>
						</button>
						<button id="${randomId}_cmdBtn" class="cmdActionBtn" type="button" title="View yt-dlp Command" aria-label="View yt-dlp command">
							<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
								<polyline points="4 17 10 11 4 5"></polyline>
								<line x1="12" y1="19" x2="20" y2="19"></line>
							</svg>
						</button>
					</div>
                </div>
            </div>`;
		$(CONSTANTS.DOM_IDS.DOWNLOAD_LIST).insertAdjacentHTML(
			"beforeend",
			itemHTML,
		);

		const newItemEl = $(randomId);
		if (newItemEl) {
			const thumbnail = newItemEl.querySelector(".itemIcon");
			const markThumbnailLoaded = () => thumbnail.parentElement.classList.add("loaded");
			thumbnail.addEventListener("load", markThumbnailLoaded, { once: true });
			thumbnail.addEventListener("error", () => {
				if (hasThumbnail) {
					newItemEl.querySelector(".openThumbBtn")?.remove();
					thumbnail.src = fallbackThumbnail;
				}
				markThumbnailLoaded();
			}, { once: true });
			thumbnail.src = hasThumbnail ? thumbnailUrl : fallbackThumbnail;
			scrollItemIntoView(newItemEl);
		}

		$(`${randomId}_close`)?.addEventListener("click", () =>
			this._cancelDownload(randomId),
		);

		$(`${randomId}_pause`)?.addEventListener("click", () =>
			this._togglePauseResume(randomId),
		);

		if (job.media) {
			for (const suffix of ["_pause", "_cmdMetaBtn", "_cmdBtn"]) $(randomId + suffix)?.remove();
		}
		const handleShowCommand = () => {
			this._ensureJobCommand(job);
			this._showCommandModal(job.command || ("yt-dlp " + (job.url ? `"${job.url}"` : "")));
		};

		$(`${randomId}_cmdMetaBtn`)?.addEventListener("click", handleShowCommand);
		$(`${randomId}_cmdBtn`)?.addEventListener("click", handleShowCommand);

		if (isSafeUrl) {
			const titleEl = $(`${randomId}_title`);
			if (titleEl) {
				const openTitleUrl = () => {
					try {
						const shellApi = window.electronAPI?.shell || shell;
						shellApi.openExternal(job.url);
					} catch (err) {
						console.error("Error opening URL:", err);
					}
				};
				titleEl.addEventListener("click", openTitleUrl);
				titleEl.addEventListener("keydown", (e) => {
					if (e.key === "Enter" || e.key === " ") {
						e.preventDefault();
						openTitleUrl();
					}
				});
			}
		}

		if (hasThumbnail) {
			$(`${randomId}_thumbOpen`)?.addEventListener("click", (e) => {
				e.stopPropagation();
				try {
					const shellApi = window.electronAPI?.shell || shell;
					shellApi.openExternal(thumbnailUrl);
				} catch (err) {
					console.error("Invalid thumbnail URL:", err);
				}
			});
		}
	}

	/**
	 * Updates the progress bar and speed for a download item.
	 */
	_updateProgressUI(randomId, progress) {
		const speedEl = $(`${randomId}_speed`);
		const statusEl = $(`${randomId}_status`);
		const fillEl = $(`${randomId}_fill`);
		if (!fillEl) return;

		const hasValidPercent =
			typeof progress?.percent === "number" &&
			Number.isFinite(progress.percent) &&
			!Number.isNaN(progress.percent);
		const previousPercent = Number(fillEl.dataset.lastPercent);
		const startsNextPhase =
			hasValidPercent &&
			previousPercent >= 99 &&
			progress.percent < previousPercent;

		if (startsNextPhase) {
			const transition = fillEl.style.transition;
			fillEl.style.transition = "none";
			fillEl.style.width = "0%";
			// Commit the reset before applying this phase's first percentage.
			void fillEl.offsetWidth;
			fillEl.style.width = `${progress.percent}%`;
			fillEl.style.transition = transition;
			fillEl.dataset.lastPercent = String(progress.percent);
			if (statusEl) {
				if (progress?.statusText) {
					statusEl.textContent = progress.statusText;
				} else {
					const percentNum = Math.round(progress.percent);
					statusEl.textContent = `${i18n.__("downloading") || "Downloading..."} ${percentNum}%`;
				}
			}
			if (speedEl) {
				speedEl.textContent = progress?.currentSpeed
					? `${progress.currentSpeed}`
					: "";
			}
			ipcRenderer.send("progress", progress.percent / 100);
			return;
		}

		if (hasValidPercent && progress.percent === 100) {
			fillEl.style.width = "100%";
			fillEl.dataset.lastPercent = "100";
			if (speedEl) speedEl.textContent = "";
			if (statusEl) statusEl.textContent = i18n.__("processing") || "Processing...";
			ipcRenderer.send("progress", 0);

			return;
		}

		if (statusEl) {
			if (progress?.statusText) {
				statusEl.textContent = progress.statusText;
			} else if (hasValidPercent) {
				const percentNum = Math.round(progress.percent);
				statusEl.textContent = `${i18n.__("downloading") || "Downloading..."} ${percentNum}%`;
			} else {
				statusEl.textContent = i18n.__("downloading") || "Downloading...";
			}
		}

		if (speedEl) {
			speedEl.textContent = progress?.currentSpeed ? `${progress.currentSpeed}` : "";
		}

		if (hasValidPercent) {
			fillEl.style.width = `${progress.percent}%`;
			fillEl.dataset.lastPercent = String(progress.percent);
			ipcRenderer.send("progress", progress.percent / 100);
		}
	}

	/**
	 * Updates a download item's UI to show it has completed successfully.
	 */
	_showDownloadSuccessUI(randomId, actualFilePath, job) {
		const progressSection = $(`${randomId}_progressSection`);
		const actionsEl = $(`${randomId}_actions`);
		const openBtn = $(`${randomId}_openBtn`);
		const speedEl = $(`${randomId}_speed`);
		const closeBtn = $(`${randomId}_close`);
		const itemTitle = job?.title || this.state.videoInfo?.title;
		const itemUrl = job?.url || this.state.videoInfo?.url;
		const itemDuration = job?.duration ?? this.state.videoInfo?.duration;
		const thumbnail = job?.thumbnail;

		let fullPath;
		if (actualFilePath) {
			const isAbsolute =
				actualFilePath.startsWith("/") ||
				/^[a-zA-Z]:[\\\/]/.test(actualFilePath);
			fullPath = isAbsolute
				? actualFilePath
				: join(this.state.downloadDir, actualFilePath);
		}

		if (!fullPath) {
			console.error("Could not resolve downloaded file path.");

			return;
		}

		if (job?.type === "subtitles") {
			const targetSubFormat =
				job?.options?.subFormat || job?.uiSnapshot?.subFormat;
			if (targetSubFormat) {
				const convertedPath = fullPath.replace(
					/\.[^.]+$/,
					`.${targetSubFormat}`,
				);
				if (existsSync(convertedPath) || !existsSync(fullPath)) {
					fullPath = convertedPath;
				}
			}
		}

		const expectedExt =
			(job?.type === "subtitles" &&
				(job?.options?.subFormat || job?.uiSnapshot?.subFormat)) ||
			(fullPath.includes(".") ? fullPath.split(".").pop() : "");

		// If file doesn't exist at the expected path, attempt to find it with a loose matching strategy
		if (
			!existsSync(fullPath) &&
			itemTitle
		) {
			try {
				const originalTitle = itemTitle;
				const dirFiles = readdirSync(this.state.downloadDir);
				const looseTitle = originalTitle
					.replace(/[^a-zA-Z0-9]/g, "")
					.toLowerCase();

				const matchedFile = dirFiles.find((f) => {
					const cleanF = f.replace(/[^a-zA-Z0-9]/g, "").toLowerCase();
					return (
						cleanF.includes(looseTitle) &&
						(expectedExt
							? f
									.toLowerCase()
									.endsWith(expectedExt.toLowerCase())
							: true)
					);
				});

				if (matchedFile) {
					fullPath = join(this.state.downloadDir, matchedFile);
				}
			} catch (err) {
				console.error("Failed to execute loose filename recovery");
			}
		}

		// Extract just the filename
		const fullFilename = fullPath.split(/[\/\\]/).pop();
		const baseFilename =
			fullFilename.substring(0, fullFilename.lastIndexOf(".")) ||
			fullFilename;

		const ext = fullFilename.split(".").pop();

		if (progressSection) progressSection.style.display = "none";
		if (speedEl) speedEl.textContent = "";
		$(`${randomId}_pause`)?.remove();

		if (actionsEl) {
			actionsEl.style.display = "flex";
		}

		if (openBtn) {
			openBtn.style.display = "inline-flex";
			openBtn.onclick = () => {
				ipcRenderer.send("show-file", fullPath);
			};
		}

		if (closeBtn) {
			closeBtn.title = i18n.__("close") || "Dismiss";
		}

		notifyDownload(fullFilename, thumbnail, () => ipcRenderer.send("show-file", fullPath));

		// Add to download history
		promises
			.stat(fullPath)
			.then((stat) => {
				const fileSize = stat.size || 0;
				ipcRenderer
					.invoke("add-to-history", {
						title: itemTitle,
						url: itemUrl,
						filename: baseFilename,
						filePath: fullPath,
						fileSize: fileSize,
						format: ext,
						mediaType: job?.type,
						thumbnail: thumbnail,
						duration: itemDuration,
					})
					.catch((err) =>
						console.error("Error adding to history:", err),
					);
			})
			.catch((error) => console.error("Error saving to history:", error));
	}

	/**
	 * Shows an error message in the main UI.
	 */
	_showError(error, url, fallback = "errorLoad") {
		showError($("homeError"), error, {url, fallback});
		this._updateEmptyStateUI();
	}

	/**
	 * Clears error messages and hides error details in the main UI.
	 */
	_clearError() {
		clearError($("homeError"));
		this._updateEmptyStateUI();
	}

	/**
	 * Hides the info panel with an animation.
	 */
	_hideInfoPanel(immediate = false) {
		const panel = $(CONSTANTS.DOM_IDS.HIDDEN_PANEL);
		if (panel && panel.style.display !== "none") {
			if (immediate) {
				panel.style.display = "none";
				panel.classList.remove(
					"fade-in",
					"fade-out",
					"scaleUp",
					"scale",
				);
				this._updateEmptyStateUI();
			} else {
				panel.classList.remove("fade-in");
				panel.classList.add("fade-out");
				setTimeout(() => {
					if (!panel.classList.contains("fade-out")) return;
					panel.style.display = "none";
					panel.classList.remove("fade-out", "scaleUp", "scale");
					this._updateEmptyStateUI();
				}, 150);
			}
		}
	}

	/**
	 * Displays a temporary popup message.
	 */
	_showPopup(text, isError = false) {
		showPopup(text, isError);
	}

	/**
	 * Hides the main menu.
	 */
	_closeMenu() {
		$(CONSTANTS.DOM_IDS.MENU_ICON).style.transform = "rotate(0deg)";
		$(CONSTANTS.DOM_IDS.MENU).style.opacity = "0";
		setTimeout(
			() => ($(CONSTANTS.DOM_IDS.MENU).style.display = "none"),
			500,
		);
	}

	/**
	 * Cancels a download in progress or removes it from the queue.
	 * @param {string} id The ID of the download item.
	 */
	_cancelDownload(id) {
		const queued = this.state.downloadQueue.find(job => job.queueId === id);
		const job = queued ?? this.state.activeJobs.get(id) ?? this.state.pausedJobs.get(id);
		const selection = job?.media ?? job?.browserAttempt;
		if (selection) ipcRenderer.invoke("browser", "mediaRelease", selection);
		// If it's an active download
		if (this.state.downloadControllers.has(id)) {
			const controller = this.state.downloadControllers.get(id);
			controller.abort();
		}
		this.state.activeJobs.delete(id);
		this.state.pausedJobs.delete(id);

		// If it's in the queue
		this.state.downloadQueue = this.state.downloadQueue.filter(
			(job) => job.queueId !== id,
		);

		// If it has been downloaded, remove from the set
		this.state.downloadedItems.delete(id);

		this._fadeAndRemoveItem(id);
		this._updateClearAllButton();
	}

	/**
	 * Fades and removes a DOM element.
	 */
	_fadeAndRemoveItem(id) {
		const item = $(id);
		if (item) {
			// Failed jobs have left activeJobs. Their retry controls own the remaining attempts.
			for (const action of item.querySelectorAll("[data-media-attempt]")) {
				action.remove();
				ipcRenderer.invoke("browser", "mediaRelease", { id: action.dataset.mediaAttempt });
			}
			item.classList.remove("item-fade-in", "scale");
			item.classList.add("item-fade-out");
			setTimeout(() => {
				item.remove();
				this._updateEmptyStateUI();
			}, 160);
		}
	}

	/**
	 * Removes all completed download items from the UI.
	 */
	_clearAllDownloaded() {
		this.state.downloadedItems.forEach((id) => this._fadeAndRemoveItem(id));
		this.state.downloadedItems.clear();
		this._updateClearAllButton();
	}

	/**
	 * Shows or hides the "Clear All" button based on the number of completed items.
	 */
	_updateClearAllButton() {
		const btn = $(CONSTANTS.DOM_IDS.CLEAR_BTN);
		if (!btn) return;
		btn.style.display =
			this.state.downloadedItems.size > 0 ? "inline-flex" : "none";
	}

	/**
	 * Toggles between audio and video tabs
	 */
	_defaultVideoToggle() {
		let defaultWindow = "video";
		if (localStorage.getItem("defaultWindow")) {
			defaultWindow = localStorage.getItem("defaultWindow");
		}
		if (defaultWindow == "video") {
			selectVideo();
		} else {
			selectAudio();
		}
	}

	/**
	 * @param {string} timeString
	 */
	parseTime(timeString) {
		const parts = timeString.split(":").map((p) => parseInt(p.trim(), 10));

		let totalSeconds = 0;

		if (parts.length === 3) {
			// H:MM:SS format
			const [hrs, mins, secs] = parts;
			if (
				isNaN(hrs) ||
				isNaN(mins) ||
				isNaN(secs) ||
				mins < 0 ||
				mins > 59 ||
				secs < 0 ||
				secs > 59
			)
				return NaN;
			totalSeconds = hrs * 3600 + mins * 60 + secs;
		} else if (parts.length === 2) {
			// MM:SS format
			const [mins, secs] = parts;
			if (isNaN(mins) || isNaN(secs) || secs < 0 || secs > 59) return NaN;
			totalSeconds = mins * 60 + secs;
		} else if (parts.length === 1) {
			const [secs] = parts;
			if (isNaN(secs)) return NaN;
			totalSeconds = secs;
		} else {
			return NaN;
		}

		return totalSeconds;
	}

	_formatTime(duration) {
		return formatTime(duration);
	}

	/**
	 * @param {HTMLElement} movedSlider
	 */
	_updateSliderUI(movedSlider) {
		const minSlider = $(CONSTANTS.DOM_IDS.MIN_SLIDER);
		const maxSlider = $(CONSTANTS.DOM_IDS.MAX_SLIDER);
		const minTimeDisplay = $(CONSTANTS.DOM_IDS.START_TIME);
		const maxTimeDisplay = $(CONSTANTS.DOM_IDS.END_TIME);
		const rangeHighlight = $(CONSTANTS.DOM_IDS.SLIDER_RANGE_HIGHLIGHT);

		let minValue = parseInt(minSlider.value);
		let maxValue = parseInt(maxSlider.value);
		const minSliderVal = parseInt(minSlider.min);
		const maxSliderVal = parseInt(minSlider.max);
		const sliderRange = maxSliderVal - minSliderVal;

		// Prevent sliders from crossing each other
		if (minValue >= maxValue) {
			if (movedSlider && movedSlider.id === "min-slider") {
				// Min must be at least 1 second less than Max
				minValue = Math.max(minSliderVal, maxValue - 1);
				minSlider.value = minValue;
			} else {
				// Max must be at least 1 second more than Min
				maxValue = Math.min(maxSliderVal, minValue + 1);
				maxSlider.value = maxValue;
			}
		}

		minTimeDisplay.value = this._formatTime(minValue);
		maxTimeDisplay.value = this._formatTime(maxValue);
		$("selectedRangeDuration").value = sliderRange ? this._formatTime(maxValue - minValue) : "";
		$("resetHomeRange").hidden = minValue === minSliderVal && maxValue === maxSliderVal;
		minSlider.setAttribute("aria-valuetext", minTimeDisplay.value);
		maxSlider.setAttribute("aria-valuetext", maxTimeDisplay.value);

		const minPercent =
			sliderRange > 0 ? ((minValue - minSliderVal) / sliderRange) * 100 : 0;
		const maxPercent =
			sliderRange > 0 ? ((maxValue - minSliderVal) / sliderRange) * 100 : 0;

		rangeHighlight.style.left = `${minPercent}%`;
		rangeHighlight.style.width = `${maxPercent - minPercent}%`;
	}

	/**
	 * @param {Event} e
	 */
	_handleTimeInputChange = (e) => {
		const input = e.target;
		let newSeconds = this.parseTime(input.value);
		const minSlider = $("min-slider");
		const maxSlider = $("max-slider");

		if (isNaN(newSeconds)) {
			input.value = this._formatTime(
				input.id === "min-time" ? minSlider.value : maxSlider.value,
			);
			return;
		}

		const minSliderVal = parseInt(minSlider.min);
		const maxSliderVal = parseInt(maxSlider.max);
		newSeconds = Math.max(minSliderVal, Math.min(maxSliderVal, newSeconds));

		if (input.id === "min-time") {
			if (newSeconds >= parseInt(maxSlider.value)) {
				newSeconds = Math.max(
					minSliderVal,
					parseInt(maxSlider.value) - 1,
				);
			}
			minSlider.value = newSeconds;
		} else {
			if (newSeconds <= parseInt(minSlider.value)) {
				newSeconds = Math.min(
					maxSliderVal,
					parseInt(minSlider.value) + 1,
				);
			}
			maxSlider.value = newSeconds;
		}

		this._updateSliderUI(null);
	};

	/**
	 * Sets the maximum duration for the video and updates the slider's max range.
	 * @param {number} duration - The total length of the video in seconds (must be an integer >= 1).
	 */
	setVideoLength(duration) {
		const minSlider = $(CONSTANTS.DOM_IDS.MIN_SLIDER);
		const maxSlider = $(CONSTANTS.DOM_IDS.MAX_SLIDER);
		const minTimeInput = $(CONSTANTS.DOM_IDS.START_TIME);
		const maxTimeInput = $(CONSTANTS.DOM_IDS.END_TIME);

		if (typeof duration !== "number" || duration < 1) {
			if (minSlider) {
				minSlider.max = 0;
				minSlider.value = 0;
				minSlider.disabled = true;
			}
			if (maxSlider) {
				maxSlider.max = 0;
				maxSlider.value = 0;
				maxSlider.disabled = true;
			}
			if (minTimeInput) {
				minTimeInput.value = "00:00";
				minTimeInput.disabled = true;
			}
			if (maxTimeInput) {
				maxTimeInput.value = "00:00";
				maxTimeInput.disabled = true;
			}

			this._updateSliderUI(null);
			return;
		}

		if (minSlider) minSlider.disabled = false;
		if (maxSlider) maxSlider.disabled = false;
		if (minTimeInput) minTimeInput.disabled = false;
		if (maxTimeInput) maxTimeInput.disabled = false;

		minSlider.max = duration;
		maxSlider.max = duration;

		const defaultMin = 0;
		const defaultMax = duration;

		minSlider.value = defaultMin;
		maxSlider.value = defaultMax;

		this._updateSliderUI(null);
	}

	/**
	 * Checks if a given URL is a valid http or https URL.
	 * @param {string} rawUrl - The URL to check.
	 * @returns {boolean}
	 */
	_isSafeWebUrl(rawUrl) {
		if (!rawUrl) return false;
		try {
			const u = new URL(rawUrl);
			return u.protocol === "http:" || u.protocol === "https:";
		} catch {
			return false;
		}
	}

	/**
	 * Validates a URL and returns the sanitized version.
	 * @param {string} rawUrl - The URL to validate.
	 * @returns {string} - The sanitized URL.
	 * @throws {Error} - If the URL is invalid.
	 */
	/**
	 * Updates the path display pill on homepage header.
	 */
	_updateHomePathDisplay() {
		const displayEl = document.getElementById("homePathDisplay");
		if (displayEl) {
			const path = this.state.downloadDir || i18n.__("selectDownloadLocation");
			displayEl.textContent = path.split(/[\\/]/).filter(Boolean).pop() || path;
			displayEl.title = path;
			const destination = $("downloadDestination").querySelector("span");
			destination.title = destination.textContent = path;
		}
	}

	/**
	 * Shows or hides the 'No downloads yet' empty state component.
	 */
	_updateEmptyStateUI() {
		const emptyCard = document.getElementById("emptyStateHome");
		const hiddenPanel = $(CONSTANTS.DOM_IDS.HIDDEN_PANEL);
		const hiddenPanelVisible =
			hiddenPanel && hiddenPanel.style.display !== "none";
		const toolbar = document.querySelector("#view-home .home-top-bar");
		const paste = $("pasteUrl");
		const target = hiddenPanelVisible ? toolbar : $("singleModeSection");
		if (paste.parentElement !== target) target.append(paste);
		toolbar.classList.toggle("has-preview", hiddenPanelVisible);
		const downloadList = $(CONSTANTS.DOM_IDS.DOWNLOAD_LIST);
		const hasDownloadsInList =
			downloadList && downloadList.children.length > 0;

		if (emptyCard) {
			if (
				$("homeError").hasChildNodes() ||
				hiddenPanelVisible ||
				hasDownloadsInList ||
				this.state.isBatchRunning
			) {
				emptyCard.style.display = "none";
			} else {
				emptyCard.style.display = "flex";
			}
		}
	}

	/**
	 * Switches homepage download mode ('single' vs 'multiple').
	 * @param {'single' | 'multiple'} mode
	 */
	_switchHomeMode(mode) {
		this.state.mode = mode;
		const singleBtn = document.getElementById("modeSingleBtn");
		const multipleBtn = document.getElementById("modeMultipleBtn");
		const singleSec = document.getElementById("singleModeSection");
		const multipleSec = document.getElementById("multipleModeSection");
		const pathPicker = document.getElementById("homePathPicker");
		const hiddenPanel = $(CONSTANTS.DOM_IDS.HIDDEN_PANEL);

		const isSingle = mode === "single";
		singleBtn?.classList.toggle("active", isSingle);
		multipleBtn?.classList.toggle("active", !isSingle);
		singleBtn.setAttribute("aria-pressed", String(isSingle));
		multipleBtn.setAttribute("aria-pressed", String(!isSingle));
		if (singleSec) singleSec.hidden = !isSingle;
		if (multipleSec) multipleSec.hidden = isSingle;
		if (pathPicker) pathPicker.style.display = "inline-flex";
		if (!isSingle && hiddenPanel) hiddenPanel.style.display = "none";
		this._clearError();
		const customArgsHome = $("customArgsInputHome");
		if (customArgsHome) customArgsHome.value = "";
		this._updateAutoModeUI();
		this._updateEmptyStateUI();
	}

	/**
	 * Updates the Auto Mode button and Quick Preset Bar visibility on the homepage.
	 */
	_updateAutoModeUI() {
		const autoBtn = document.getElementById("autoDownloadToggleBtn");
		const presetBar = document.getElementById("quickPresetBar");
		if (autoBtn) {
			autoBtn.setAttribute("aria-checked", String(Boolean(this.state.isAutoMode)));
		}
		if (presetBar) {
			presetBar.hidden = this.state.mode !== "multiple" && !this.state.isAutoMode;
		}
	}

	/**
	 * Syncs quick preset bar (quality & format) with saved user preferences.
	 */
	_syncPresetDefaultsFromPreferences() {
		const videoQuality =
			localStorage.getItem(
				CONSTANTS.LOCAL_STORAGE_KEYS.PREFERRED_VIDEO_QUALITY,
			) ||
			localStorage.getItem("preferredVideoQuality") ||
			"1080";
		const audioQuality =
			localStorage.getItem(
				CONSTANTS.LOCAL_STORAGE_KEYS.PREFERRED_AUDIO_QUALITY,
			) ||
			localStorage.getItem("preferredAudioQuality") ||
			localStorage.getItem("preferredAudioFormat") ||
			"mp3";

		const qualitySelect = document.getElementById("presetQualitySelect");
		if (qualitySelect && videoQuality) {
			const matchingOpt = Array.from(qualitySelect.options).find(
				(opt) => opt.value === String(videoQuality),
			);
			if (matchingOpt) {
				qualitySelect.value = String(videoQuality);
				this.state.batchPreset.quality = String(videoQuality);
			}
		}

		if (this.state.batchPreset.type === "audio") {
			this._setBatchPresetType("audio");
		} else {
			this._setBatchPresetType("video");
		}
	}

	/**
	 * Toggles batch preset mode ('video' vs 'audio').
	 * @param {'video' | 'audio'} type
	 */
	_setBatchPresetType(type) {
		this.state.batchPreset.type = type;
		const videoBtn = document.getElementById("presetVideoBtn");
		const audioBtn = document.getElementById("presetAudioBtn");
		const qualityContainer = document.getElementById(
			"presetQualityContainer",
		);
		const formatSelect = document.getElementById("presetFormatSelect");

		const isVideo = type === "video";
		videoBtn?.classList.toggle("active", isVideo);
		audioBtn?.classList.toggle("active", !isVideo);
		if (qualityContainer) qualityContainer.hidden = !isVideo;

		if (isVideo) {
			if (formatSelect) {
				formatSelect.innerHTML = `
					<option value="mp4">MP4</option>
					<option value="mkv">MKV</option>
					<option value="webm">WEBM</option>
				`;
				this.state.batchPreset.format = "mp4";
			}
		} else {
			if (formatSelect) {
				formatSelect.innerHTML = `
					<option value="mp3">MP3</option>
					<option value="m4a">M4A</option>
					<option value="opus">OPUS</option>
					<option value="flac">FLAC</option>
					<option value="wav">WAV</option>
				`;
				const prefAudio =
					localStorage.getItem("preferredAudioQuality") ||
					localStorage.getItem("preferredAudioFormat") ||
					"mp3";
				const validAudio = [
					"mp3",
					"m4a",
					"opus",
					"flac",
					"wav",
				].includes(prefAudio.toLowerCase())
					? prefAudio.toLowerCase()
					: "mp3";
				formatSelect.value = validAudio;
				this.state.batchPreset.format = validAudio;
			}
		}
	}

	/**
	 * Parses input string to extract valid URLs.
	 * @param {string} text
	 * @returns {string[]}
	 */
	_extractUrlsFromString(text) {
		if (!text) return [];
		const lines = text.split(/\r?\n|\s+/);
		const urls = [];
		for (const line of lines) {
			const trimmed = line.trim();
			if (!trimmed) continue;
			try {
				const u = new URL(trimmed);
				if (u.protocol === "http:" || u.protocol === "https:") {
					urls.push(u.toString());
				}
			} catch (_) {}
		}
		return [...new Set(urls)];
	}

	/**
	 * Executes batch downloads one by one from textarea or clipboard text.
	 */
	async _startBatchDownloads() {
		if (this.state.isBatchRunning) return;

		this._clearError();

		const textarea = document.getElementById("batchUrlsInput");
		const text = textarea ? textarea.value : "";
		const urls = this._extractUrlsFromString(text);

		if (urls.length === 0) {
			this._showError("", "", "errorInvalidLink");
			textarea?.focus();
			return;
		}

		this.state.isBatchRunning = true;
		this.state.isBatchCancelled = false;
		this.batchController = new AbortController();
		const { signal } = this.batchController;

		const startBtn = document.getElementById("startBatchBtn");
		const stopBtn = document.getElementById("stopBatchBtn");

		if (startBtn) startBtn.style.display = "none";
		if (stopBtn) stopBtn.style.display = "inline-flex";
		if (textarea) textarea.disabled = true;

		try {
			await this._loadSettings("https://youtube.com", false);
			for (const url of urls) {
				if (signal.aborted) {
					console.log("Batch process cancelled by user.");
					break;
				}

				let title = url;
				let thumbnail = "";
				let channel = "";
				let duration = null;

				try {
					await this.waitForYtDlpUpdate($("batchUpdateWait"), signal);
					if (signal.aborted) break;
					const meta = await this._fetchVideoMetadata(url);
					if (meta && meta.title) title = meta.title;
					if (meta && meta.thumbnail) thumbnail = meta.thumbnail;
					if (meta && meta.channel) channel = meta.channel;
					if (meta?.duration && meta.duration > 0)
						duration = Math.ceil(meta.duration);
				} catch (e) {
					console.warn(
						"Failed fetching meta for batch item:",
						url,
						e,
					);
				}

				if (signal.aborted) break;

				const preset = this.state.batchPreset;
				const downloadJob = {
					type: preset.type,
					url: url,
					title: title,
					channel: channel,
					thumbnail: thumbnail,
					duration: duration,
					isBatch: true,
					options: {
						rangeCmd: "",
						rangeOption: "",
						subs: "",
						subLangs: "",
					},
					presetQuality: preset.quality,
					presetFormat: preset.format,
					videoCodec:
						this.state.preferences?.videoCodec ||
						localStorage.getItem(
							CONSTANTS.LOCAL_STORAGE_KEYS.PREFERRED_VIDEO_CODEC,
						) ||
						"avc1",
					uiSnapshot: {
						videoFormat: preset.quality,
						audioForVideoFormat: "best",
						audioFormat: preset.format,
						extractFormat: preset.format,
						extractQuality: "0",
						compatibleMode:
							$(CONSTANTS.DOM_IDS.COMPATIBLE_MODE_CHECKED)?.checked || false,
					},
					customArgs: this._getCustomArgs(),
				};

				if (
					this._canStartDownload()
				) {
					this._startDownload(downloadJob);
				} else {
					this._queueDownload(downloadJob);
				}

				await new Promise((resolve) => setTimeout(resolve, 300));
			}
		} catch (err) {
			if (!signal.aborted) this._showError(err, "", "errorDownload");
		} finally {
			if (!signal.aborted) {
				this.state.isBatchRunning = false;
				if (startBtn) startBtn.style.display = "inline-flex";
				if (stopBtn) stopBtn.style.display = "none";
				if (textarea) {
					textarea.disabled = false;
					textarea.value = "";
				}
			}
			this._updateEmptyStateUI();
		}
	}

	/**
	 * Stops the active batch download process.
	 */
	_stopBatchDownloads() {
		this.batchController?.abort();
		this.state.isBatchCancelled = true;
		this.state.isBatchRunning = false;

		this.state.downloadControllers.forEach((controller) => {
			if (controller.isBatch) {
				try {
					controller.abort();
				} catch (e) {}
			}
		});

		this.state.downloadQueue = this.state.downloadQueue.filter((job) => {
			if (job.isBatch) {
				$(job.queueId)?.remove();
				return false;
			}
			return true;
		});

		const startBtn = document.getElementById("startBatchBtn");
		const stopBtn = document.getElementById("stopBatchBtn");
		const textarea = document.getElementById("batchUrlsInput");

		if (startBtn) startBtn.style.display = "inline-flex";
		if (stopBtn) stopBtn.style.display = "none";
		if (textarea) textarea.disabled = false;

		this._updateEmptyStateUI();
		this._showPopup(i18n.__("stop") || "Batch download stopped", false);
	}

	validateUrl(rawUrl) {
		const input = String(rawUrl ?? "").trim();

		let parsed;
		try {
			parsed = new URL(input);
		} catch {
			throw new Error("invalidUrl");
		}

		return parsed.toString();
	}

	isPlaylistUrl(rawUrl) {
		try {
			const u = new URL(rawUrl);
			const host = u.hostname.toLowerCase();
			const path = u.pathname.toLowerCase();

			if (host.includes("youtube.com") || host.includes("youtu.be")) {
				if (path.includes("/playlist")) return true;
				if (u.searchParams.has("list")) {
					const hasVideoId =
						u.searchParams.has("v") ||
						(host.includes("youtu.be") && path.length > 1) ||
						/^\/(shorts|embed|live|v)\/[^/?#]+/i.test(path);
					return !hasVideoId;
				}
				return false;
			}

			if (host.includes("soundcloud.com") && path.includes("/sets/")) return true;
			if (path.includes("/playlist/") || path.includes("/album/")) return true;
		} catch {
			return false;
		}
		return false;
	}

	_redirectToPlaylist(url, source) {
		this._clearError();
		if (window.switchView) {
			window.switchView("view-playlist");
		}
		if (window.playlistDownloader?.loadPlaylistUrl) {
			window.playlistDownloader.loadPlaylistUrl(url, source);
		}
		const msg =
			window.playlistDownloader?.state?.currentMode === "selective"
				? i18n.__("fetchingPlaylist")
				: i18n.__("downloadPlaylistButton");
		this._showPopup(msg);
	}
}

// --- Application Entry Point ---
function initApp() {
	const app = new YtDownloaderApp();
	window.app = app;
	app.initialize();
}

if (document.readyState === "loading") {
	document.addEventListener("DOMContentLoaded", initApp);
} else {
	initApp();
}
