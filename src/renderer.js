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
	ensureFfmpegLibsLoadable,
	getJsRuntimePath,
	buildCodecFilter,
	isAutoScrollEnabled,
	setAutoScrollEnabled,
	scrollItemIntoView,
	parseCustomArgs,
} from "./utils.js";
import {selectVideo, selectAudio} from "./index.js";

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
	mkdirSync,
	accessSync,
	promises,
	existsSync,
	chmodSync,
	cpSync,
	copyFileSync,
	writeFileSync,
	unlinkSync,
	readFileSync,
	readdirSync,
	statSync,
	execSync,
	execFileSync,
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
		SEARCH_INPUT: "searchQuery",
		SEARCH_BTN: "searchBtn",
		SEARCH_RESULTS: "searchResults",
		LOADING_WRAPPER: "loadingWrapper",
		INCORRECT_MSG: "incorrectMsg",
		ERROR_BTN: "errorBtn",
		ERROR_DETAILS: "errorDetails",
		PATH_DISPLAY: "path",
		SELECT_LOCATION_BTN: "selectLocation",
		DOWNLOAD_LIST: "list",
		CLEAR_BTN: "clearBtn",
		MULTIPLE_MODE_SECTION: "multipleModeSection",
		// Hidden Info Panel
		HIDDEN_PANEL: "hidden",
		CLOSE_HIDDEN_BTN: "closeHidden",
		TITLE_CONTAINER: "title",
		TITLE_INPUT: "titleName",
		URL_INPUTS: ".url",
		AUDIO_PRESENT_SECTION: "audioPresent",
		QUIT_APP_BTN: "quitAppBtn",
		// Format Selectors
		VIDEO_FORMAT_SELECT_CONTAINER: "videoFormatSelectContainer",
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
		NETSCAPE_COOKIES: "netscapeCookies",
		BROWSER_COOKIES: "browser",
		PROXY_MODE: "proxyMode",
		PROXY: "proxy",
		AUTO_UPDATE: "autoUpdate",
		UPDATE_CHANNEL: "updateChannel",
		SKIPPED_UPDATE_VERSION: "skippedUpdateVersion",
		CLOSE_TO_TRAY: "closeToTray",
		YT_DLP_CUSTOM_ARGS: "customYtDlpArgs",
		YT_DLP_SOURCE: "ytdlpSource",
		AUTO_DOWNLOAD_ON_PASTE: "autoDownloadOnPaste",
		CONCURRENT_FRAGMENTS: "concurrentFragments",
		COMPATIBLE_MODE: "compatibleMode",
	},
	// yt-dlp source selectable in preferences.
	// "nightly": app-managed standalone binary kept on the nightly channel.
	// "system": use the yt-dlp found in PATH (managed by apt/pip/brew/etc.).
	YT_DLP_SOURCE: {
		NIGHTLY: "nightly",
		SYSTEM: "system",
	},
};

class YtDownloaderApp {
	constructor() {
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
				embedThumbnail: true,
				proxyMode: "system",
				proxy: "",
				cookieSource: "none",
				cookiesPath: "",
				netscapeCookies: "",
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
		await this._initializeTranslations();

		this._setupDirectories();
		this._configureTray();
		this._configureGlobalHotkey();
		this._setupAutoUpdaterListeners();
		this._configureAutoUpdate();

		try {
			const isTestMode = Boolean(
				window.electronAPI && window.electronAPI.isTest,
			);
			const mockYtDlp = isTestMode ? window.__mockYtDlp : null;
			this.state.ytDlpPath = mockYtDlp
				? "mock-ytdlp"
				: await this._findOrDownloadYtDlp();
			this.state.ytDlp = mockYtDlp || YTDlpWrap.new(this.state.ytDlpPath);
			this.state.ffmpegPath = mockYtDlp
				? "ffmpeg"
				: await findFfmpeg();
			ensureFfmpegLibsLoadable(this.state.ffmpegPath);
			this.state.jsRuntimePath = mockYtDlp
				? ""
				: await getJsRuntimePath();

			window.AppBinaries = {
				ytDlpPath: this.state.ytDlpPath,
				ytDlp: this.state.ytDlp,
				ffmpegPath: this.state.ffmpegPath,
				jsRuntimePath: this.state.jsRuntimePath,
			};

			console.log("yt-dlp path:", this.state.ytDlpPath);
			console.log("ffmpeg path:", this.state.ffmpegPath);
			console.log("JS runtime:", this.state.jsRuntimePath);

			window.addEventListener("ytdownloader-reload-binaries", () => {
				this.reloadBinaries();
			});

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
			$(CONSTANTS.DOM_IDS.INCORRECT_MSG).textContent = error.message;
			const pasteBtn = $(CONSTANTS.DOM_IDS.PASTE_URL_BTN);
			if (pasteBtn) pasteBtn.style.display = "none";
		}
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
				const isTestMode = Boolean(
					window.electronAPI && window.electronAPI.isTest,
				);
				const mockYtDlp = isTestMode ? window.__mockYtDlp : null;

				const ytdlpSource =
					localStorage.getItem(
						CONSTANTS.LOCAL_STORAGE_KEYS.YT_DLP_SOURCE,
					) || "bundled";
				if (
					ytdlpSource === CONSTANTS.YT_DLP_SOURCE.SYSTEM ||
					ytdlpSource === "system"
				) {
					localStorage.removeItem(
						CONSTANTS.LOCAL_STORAGE_KEYS.YT_DLP_PATH,
					);
				}
				const ytDlpPath = mockYtDlp
					? "mock-ytdlp"
					: await this._findOrDownloadYtDlp();
				const ytDlp = mockYtDlp || YTDlpWrap.new(ytDlpPath);

				const ffmpegPath = mockYtDlp
					? "ffmpeg"
					: await findFfmpeg();
				ensureFfmpegLibsLoadable(ffmpegPath);

				const jsRuntimePath = mockYtDlp
					? ""
					: await getJsRuntimePath();

				// Atomic update of state once all resolvers complete
				this.state.ytDlpPath = ytDlpPath;
				this.state.ytDlp = ytDlp;
				this.state.ffmpegPath = ffmpegPath;
				this.state.jsRuntimePath = jsRuntimePath;

				window.AppBinaries = {
					ytDlpPath: this.state.ytDlpPath,
					ytDlp: this.state.ytDlp,
					ffmpegPath: this.state.ffmpegPath,
					jsRuntimePath: this.state.jsRuntimePath,
				};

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
	_setupDirectories() {
		const userHomeDir = homedir();
		const hiddenDir = join(userHomeDir, ".ytDownloader");

		if (!existsSync(hiddenDir)) {
			try {
				mkdirSync(hiddenDir, {recursive: true});
			} catch (error) {
				console.log(error);
			}
		}

		let defaultDownloadDir = join(userHomeDir, "Downloads");
		if (platform() === "linux") {
			try {
				const xdgDownloadDir = execSync("xdg-user-dir DOWNLOAD")
					.toString()
					.trim();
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
		if (savedPath) {
			try {
				accessSync(savedPath, constants.W_OK);
				this.state.downloadDir = savedPath;
			} catch {
				console.warn(
					`Cannot write to saved path "${savedPath}". Falling back to default.`,
				);
				this.state.downloadDir = defaultDownloadDir;
				localStorage.setItem(
					CONSTANTS.LOCAL_STORAGE_KEYS.DOWNLOAD_PATH,
					defaultDownloadDir,
				);
			}
		} else {
			this.state.downloadDir = defaultDownloadDir;
		}

		const pathEl = $(CONSTANTS.DOM_IDS.PATH_DISPLAY);
		if (pathEl) pathEl.textContent = this.state.downloadDir;
		this._updateHomePathDisplay();

		if (!existsSync(this.state.downloadDir)) {
			mkdirSync(this.state.downloadDir, {recursive: true});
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
	 * Waits for the i18n module to load and then translates the static page content.
	 */
	async _initializeTranslations() {
		if (window.i18n && window.i18n.translations) {
			window.i18n.translatePage();
			return;
		}
		return new Promise((resolve) => {
			const handler = () => {
				if (window.i18n) window.i18n.translatePage();
				resolve();
			};
			document.addEventListener("translations-loaded", handler, {
				once: true,
			});
			setTimeout(() => {
				if (window.i18n && window.i18n.translatePage) {
					window.i18n.translatePage();
				}
				resolve();
			}, 100);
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

		let executablePath = null;

		// PRIORITY 1: Environment Variable
		if (env && env.YTDOWNLOADER_YTDLP_PATH) {
			if (existsSync(env.YTDOWNLOADER_YTDLP_PATH)) {
				executablePath = env.YTDOWNLOADER_YTDLP_PATH;
			} else {
				throw new Error(
					"YTDOWNLOADER_YTDLP_PATH is set, but no file exists there.",
				);
			}
		}

		// PRIORITY 2: macOS homebrew
		else if (isMacOS) {
			const possiblePaths = [
				"/opt/homebrew/bin/yt-dlp", // Apple Silicon
				"/usr/local/bin/yt-dlp", // Intel
			];

			executablePath = possiblePaths.find((p) => existsSync(p));

			// If Homebrew check fails, show popup and abort
			if (!executablePath) {
				$(CONSTANTS.DOM_IDS.POPUP_BOX_MAC).style.display = "block";
				console.warn("Homebrew yt-dlp not found. Prompting user.");

				return "";
			}
		}

		// PRIORITY 3: User-selected source (Windows/Linux)
		else {
			const source =
				localStorage.getItem(
					CONSTANTS.LOCAL_STORAGE_KEYS.YT_DLP_SOURCE,
				) || CONSTANTS.YT_DLP_SOURCE.NIGHTLY;

			// "system": use yt-dlp from PATH (apt/pip/etc.). Falls back to the
			// managed binary if nothing is found in PATH.
			if (
				source === CONSTANTS.YT_DLP_SOURCE.SYSTEM ||
				source === "system"
			) {
				try {
					let systemPath;
					if (platform() === "win32") {
						systemPath = execSync("where yt-dlp")
							.toString()
							.split(/\r?\n/)[0]
							.trim();
					} else {
						systemPath = execSync("command -v yt-dlp")
							.toString()
							.trim();
					}
					if (systemPath && existsSync(systemPath)) {
						executablePath = systemPath;
					}
				} catch {
					// Not found in PATH; fall back to the managed binary.
				}
			}

			// "nightly" (default), or "system" fallback: use the app-managed
			// binary. A stored path is reused; otherwise it is downloaded.
			if (!executablePath) {
				const storedPath = localStorage.getItem(
					CONSTANTS.LOCAL_STORAGE_KEYS.YT_DLP_PATH,
				);

				if (
					storedPath &&
					existsSync(storedPath) &&
					storedPath.startsWith(hiddenDir)
				) {
					executablePath = storedPath;
				}
				// Download if missing
				else {
					executablePath =
						await this.ensureYtDlpBinary(defaultYtDlpPath);
				}
			}
		}

		localStorage.setItem(
			CONSTANTS.LOCAL_STORAGE_KEYS.YT_DLP_PATH,
			executablePath,
		);

		// Auto update
		this._runBackgroundUpdate(executablePath, isMacOS);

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

	/**
	 * yt-dlp background update
	 */
	_runBackgroundUpdate(executablePath, isMacOS) {
		try {
			const spawnFn =
				window.electronAPI?.isTest && window.__mockSpawn
					? window.__mockSpawn
					: spawn;

			let updateProc;
			if (isMacOS) {
				const brewPaths = [
					"/opt/homebrew/bin/brew",
					"/usr/local/bin/brew",
				];
				const brewExec = brewPaths.find((p) => existsSync(p)) || "brew";
				updateProc = spawnFn(brewExec, ["upgrade", "yt-dlp"]);
			} else {
				// Only self-update binaries we manage in ~/.ytDownloader.
				// A system yt-dlp (apt/pip/etc.) rejects `-U` and is updated
				// by the system package manager instead.
				const hiddenDir = join(homedir(), ".ytDownloader");
				if (!executablePath.startsWith(hiddenDir)) {
					console.log(
						"Using system yt-dlp; skipping self-update (-U).",
					);
					return;
				}

				const releaseChannel =
					localStorage.getItem("ytdlpChannel") || "nightly";

				updateProc = spawnFn(executablePath, [
					"--update-to",
					releaseChannel,
				]);
			}

			let stdoutBuffer = "";
			let hasStartedUpdate = false;
			let didUpdate = false;
			let finished = false;

			const startUpdating = () => {
				if (hasStartedUpdate || finished) return;
				hasStartedUpdate = true;
				this.state.isUpdatingYtDlp = true;
				this._setBlockingPopup(true, i18n.__("updatingYtdlp"));
			};

			const finishUpdating = (succeeded) => {
				if (finished) return;
				finished = true;
				if (hasStartedUpdate) {
					this.state.isUpdatingYtDlp = false;
					this._setBlockingPopup(false);
					this._showPopup(
						i18n.__(succeeded ? "updatedYtdlp" : "updateError"),
						!succeeded,
					);
				}
			};

			updateProc.on("error", (err) => {
				console.error("Failed to run background yt-dlp update:", err);
				finishUpdating(false);
			});

			updateProc.stdout?.on("data", (data) => {
				const output = data.toString();
				stdoutBuffer += output;
				console.log(
					isMacOS ? "yt-dlp brew update:" : "yt-dlp update check:",
					output,
				);

				const lower = stdoutBuffer.toLowerCase();
				if (isMacOS) {
					if (
						lower.includes("==> downloading") ||
						lower.includes("==> upgrading")
					) {
						startUpdating();
					}
				} else {
					if (lower.includes("updating to")) {
						startUpdating();
					}
					if (lower.includes("updated yt-dlp to")) {
						didUpdate = true;
					}
				}
			});

			updateProc.on("close", (code) => {
				finishUpdating(isMacOS ? code === 0 : didUpdate || code === 0);
			});
		} catch (err) {
			console.warn("Error initiating background update:", err);
		}
	}

	/**
	 * Checks for the presence of the yt-dlp binary at the default path.
	 * If not found, it attempts to download it from GitHub with channel fallbacks.
	 * If download fails, presents interactive recovery options (retry, browse, system PATH, manual download, quit).
	 *
	 * @param {string} defaultYtDlpPath The expected path to the yt-dlp binary.
	 * @returns {Promise<string>} A promise that resolves with the path to the yt-dlp binary.
	 */
	async ensureYtDlpBinary(defaultYtDlpPath) {
		try {
			await promises.access(defaultYtDlpPath);
			return defaultYtDlpPath;
		} catch {
			// File not found, proceed to download attempt
		}

		console.log("yt-dlp not found, downloading...");

		const hiddenDir = join(homedir(), ".ytDownloader");
		try {
			if (!existsSync(hiddenDir)) {
				mkdirSync(hiddenDir, { recursive: true });
			}
		} catch (_) {}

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

		const isValidYtDlpBinary = (filePath) => {
			try {
				if (!filePath || !existsSync(filePath)) return false;
				if (platform() !== "win32") {
					try {
						chmodSync(filePath, 0o755);
					} catch (_) {}
				}
				const output = execFileSync(filePath, ["--version"], {
					timeout: 3500,
					stdio: ["ignore", "pipe", "pipe"],
					encoding: "utf-8",
					windowsHide: true,
				});
				const version = output ? output.trim() : "";
				return /^\d{4}\.\d{2}\.\d{2}/.test(version);
			} catch (err) {
				console.warn("Validation of yt-dlp binary failed:", err);
				return false;
			}
		};

		const showDownloadingState = () => {
			this._setBlockingPopup(true, i18n.__("downloadingNecessaryFilesWait"));
		};

		const tryDownload = async () => {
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

					if (!isValidYtDlpBinary(defaultYtDlpPath)) {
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
					localStorage.setItem(
						CONSTANTS.LOCAL_STORAGE_KEYS.YT_DLP_PATH,
						defaultYtDlpPath,
					);
					return defaultYtDlpPath;
				} catch (err) {
					console.warn(`yt-dlp download failed on channel ${channel}:`, err);
					lastError = err;
				}
			}
			throw lastError || new Error("Failed to download yt-dlp.");
		};

		try {
			return await tryDownload();
		} catch (initialError) {
			console.error("All download channels failed:", initialError);

			return new Promise((resolve) => {
				const showRecoveryUI = () => {
					if (popupBox) popupBox.style.display = "block";
					if (popupSvg) popupSvg.style.display = "none";
					if (progressEl) progressEl.textContent = "";
					if (popupMsg) {
						popupMsg.textContent = i18n.__("errorFailedFileDownload");
					}
					if (popupHint) {
						popupHint.textContent = i18n.__("downloadFailedHint");
						popupHint.style.color = "";
						popupHint.style.display = "block";
					}

					let detectedSystemPath = null;
					try {
						if (platform() === "win32") {
							detectedSystemPath = execSync("where yt-dlp")
								.toString()
								.split(/\r?\n/)[0]
								.trim();
						} else {
							detectedSystemPath = execSync("command -v yt-dlp")
								.toString()
								.trim();
						}
						if (detectedSystemPath && !isValidYtDlpBinary(detectedSystemPath)) {
							detectedSystemPath = null;
						}
					} catch (_) {
						detectedSystemPath = null;
					}

					if (systemBtn) {
						if (detectedSystemPath) {
							systemBtn.style.display = "flex";
							systemBtn.onclick = () => {
								localStorage.setItem(
									CONSTANTS.LOCAL_STORAGE_KEYS.YT_DLP_SOURCE,
									CONSTANTS.YT_DLP_SOURCE.SYSTEM,
								);
								localStorage.setItem(
									CONSTANTS.LOCAL_STORAGE_KEYS.YT_DLP_PATH,
									detectedSystemPath,
								);

								const depYtdlpSource = $("depYtdlpSource");
								if (depYtdlpSource) {
									depYtdlpSource.value = "system";
									depYtdlpSource.dispatchEvent(new Event("change"));
								}

								if (popupBox) popupBox.style.display = "none";
								cleanupListeners();
								resolve(detectedSystemPath);
							};
						} else {
							systemBtn.style.display = "none";
						}
					}

					if (popupActions) popupActions.style.display = "flex";
				};

				const cleanupListeners = () => {
					if (retryBtn) retryBtn.onclick = null;
					if (browseBtn) browseBtn.onclick = null;
					if (githubBtn) githubBtn.onclick = null;
					if (quitBtn) quitBtn.onclick = null;
					if (systemBtn) systemBtn.onclick = null;
				};

				if (retryBtn) {
					retryBtn.onclick = async () => {
						try {
							const downloadedPath = await tryDownload();
							cleanupListeners();
							resolve(downloadedPath);
						} catch (retryErr) {
							console.error("Retry failed:", retryErr);
							showRecoveryUI();
						}
					};
				}

				if (browseBtn) {
					browseBtn.onclick = async () => {
						try {
							const chosenPath = await ipcRenderer.invoke("select-ytdlp-file");
							if (!chosenPath) return;

							if (!isValidYtDlpBinary(chosenPath)) {
								if (popupHint) {
									popupHint.textContent = i18n.__("invalidBinarySelected");
									popupHint.style.color = "var(--redBtn, #ef4444)";
									popupHint.style.display = "block";
								}
								return;
							}

							// Copy verified binary to where yt-dlp is usually placed
							if (chosenPath !== defaultYtDlpPath) {
								copyFileSync(chosenPath, defaultYtDlpPath);
								if (platform() !== "win32") {
									try {
										chmodSync(defaultYtDlpPath, 0o755);
									} catch (_) {}
								}
							}

							localStorage.setItem(
								CONSTANTS.LOCAL_STORAGE_KEYS.YT_DLP_PATH,
								defaultYtDlpPath,
							);
							localStorage.setItem(
								CONSTANTS.LOCAL_STORAGE_KEYS.YT_DLP_SOURCE,
								"bundled",
							);

							const depYtdlpSource = $("depYtdlpSource");
							if (depYtdlpSource) {
								depYtdlpSource.value = "bundled";
								depYtdlpSource.dispatchEvent(new Event("change"));
							}

							if (popupBox) popupBox.style.display = "none";
							cleanupListeners();
							resolve(defaultYtDlpPath);
						} catch (dialogErr) {
							console.error("Browse failed:", dialogErr);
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
			});
		}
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
		prefs.embedThumbnail =
			localStorage.getItem(
				CONSTANTS.LOCAL_STORAGE_KEYS.EMBED_THUMBNAIL,
			) !== "false";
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
		prefs.netscapeCookies =
			localStorage.getItem(
				CONSTANTS.LOCAL_STORAGE_KEYS.NETSCAPE_COOKIES,
			) || "";
		try {
			prefs.cookiesPath = await ipcRenderer.invoke("get-cookies-path");
			if (
				prefs.cookieSource === "file" &&
				prefs.cookiesPath &&
				prefs.netscapeCookies &&
				prefs.netscapeCookies.trim()
			) {
				writeFileSync(prefs.cookiesPath, prefs.netscapeCookies, {
					encoding: "utf8",
					mode: 0o600,
				});
			}
		} catch (e) {
			console.error("Error setting up cookies path:", e);
		}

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

		const maxDownloads = Number(
			localStorage.getItem(CONSTANTS.LOCAL_STORAGE_KEYS.MAX_DOWNLOADS),
		);
		this.state.maxActiveDownloads = maxDownloads >= 1 ? maxDownloads : 5;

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
	_getCookieArgs() {
		const {cookieSource, browserForCookies, cookiesPath} =
			this.state.preferences;
		if (
			cookieSource === "file" &&
			cookiesPath &&
			existsSync(cookiesPath) &&
			statSync(cookiesPath).size > 0
		) {
			return ["--cookies", cookiesPath];
		}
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
		document
			.getElementById("homePathPicker")
			?.addEventListener("click", () =>
				ipcRenderer.send("select-location-main", ""),
			);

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

		$(CONSTANTS.DOM_IDS.SEARCH_BTN)?.addEventListener("click", () => {
			const query = $(CONSTANTS.DOM_IDS.SEARCH_INPUT).value.trim();
			if (query) {
				this.searchYoutube(query);
			}
		});
		$(CONSTANTS.DOM_IDS.SEARCH_INPUT)?.addEventListener(
			"keydown",
			(event) => {
				if (event.key === "Enter") {
					const query = $(
						CONSTANTS.DOM_IDS.SEARCH_INPUT,
					).value.trim();
					if (query) {
						this.searchYoutube(query);
					}
				}
			},
		);
		document.addEventListener(
			"keydown",
			(event) => {
				if (!this.state.isUpdatingYtDlp) return;
				const key = event.key?.toLowerCase();
				if (
					key === "tab" ||
					key === "enter" ||
					key === " " ||
					key === "escape" ||
					((event.ctrlKey || (event.metaKey && platform() === "darwin")) &&
						(key === "v" || event.code === "KeyV"))
				) {
					event.preventDefault();
					event.stopPropagation();
				}
			},
			true,
		);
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

		// Error details
		$(CONSTANTS.DOM_IDS.ERROR_DETAILS)?.addEventListener("click", async (e) => {
			// @ts-ignore
			await clipboard.writeText(e.target.innerText);
			this._showPopup(i18n.__("copiedText"), false);
		});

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

	/**
	 * Searches YouTube for the given query and displays the results.
	 * @param {string} query The search terms.
	 */
	async searchYoutube(query) {
		if (this.state.isUpdatingYtDlp) return;
		this._resetUIForNewLink();
		$(CONSTANTS.DOM_IDS.SEARCH_RESULTS).innerHTML = "";

		const searchLoading =
			document.getElementById("loadingWrapperSearch") ||
			$(CONSTANTS.DOM_IDS.LOADING_WRAPPER);
		if (searchLoading) searchLoading.style.display = "flex";

		try {
			await this._loadSettings("https://youtube.com");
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
				"--",
				`ytsearch12:${query}`,
			];

			const results = await new Promise((resolve, reject) => {
				const process = this.state.ytDlp.exec(args, {shell: false});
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

				process.on("close", () => {
					window.removeEventListener("beforeunload", onBeforeUnload);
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

			this._renderSearchResults(results);
		} catch (error) {
			console.error("Search failed:", error);
			$(CONSTANTS.DOM_IDS.INCORRECT_MSG).textContent = error.message;
		} finally {
			if (searchLoading) searchLoading.style.display = "none";
			$(CONSTANTS.DOM_IDS.LOADING_WRAPPER).style.display = "none";
			const pasteBtn = $(CONSTANTS.DOM_IDS.PASTE_URL_BTN);
			if (pasteBtn) pasteBtn.disabled = false;
		}
	}

	/**
	 * Renders search results list.
	 * @param {Array} results The list of search results from yt-dlp.
	 */
	_renderSearchResults(results) {
		const container = $(CONSTANTS.DOM_IDS.SEARCH_RESULTS);
		container.innerHTML = "";

		if (!results || results.length === 0) {
			const noResults = document.createElement("div");
			noResults.style.padding = "20px";
			noResults.textContent = i18n.__("noResultsFound");
			container.appendChild(noResults);
			return;
		}

		results.forEach((item) => {
			if (!item.url && item.id) {
				item.url = `https://www.youtube.com/watch?v=${item.id}`;
			}
			if (!item.url) return;

			const card = document.createElement("div");
			card.className = "searchResultItem";
			card.addEventListener("click", () => {
				if (window.switchView) {
					window.switchView("view-home");
				}
				this.getInfo(item.url);
			});

			const thumbWrapper = document.createElement("div");
			thumbWrapper.className = "searchResultThumbnailWrapper";

			const img = document.createElement("img");
			img.className = "searchResultThumbnail";
			let thumbUrl = "../assets/images/icon.png";
			if (item.thumbnails && item.thumbnails.length > 0) {
				thumbUrl = item.thumbnails[0].url;
			} else if (item.thumbnail) {
				thumbUrl = item.thumbnail;
			}
			img.src = thumbUrl;
			img.onerror = () => {
				img.src = "../assets/images/icon.png";
			};
			thumbWrapper.appendChild(img);

			if (item.duration || item.duration_string) {
				const durationBadge = document.createElement("span");
				durationBadge.className = "searchResultDuration";
				durationBadge.textContent =
					item.duration_string ||
					this._formatTime(Math.ceil(item.duration));
				thumbWrapper.appendChild(durationBadge);
			}

			card.appendChild(thumbWrapper);

			const info = document.createElement("div");
			info.className = "searchResultInfo";

			const title = document.createElement("span");
			title.className = "searchResultTitle";
			title.textContent = item.title || "No Title";
			info.appendChild(title);

			const channel = document.createElement("span");
			channel.className = "searchResultChannel";
			channel.textContent = item.channel || item.uploader || "";
			info.appendChild(channel);

			card.appendChild(info);
			container.appendChild(card);
		});
	}

	/**
	 * Pastes URL from clipboard and initiates fetching video info.
	 */
	async pasteAndGetInfo() {
		if (this.state.isUpdatingYtDlp) return;
		const pasteBtn = $(CONSTANTS.DOM_IDS.PASTE_URL_BTN);
		if (pasteBtn && pasteBtn.disabled) return;
		if (this.state.isFetchingInfo) return;
		this.state.isFetchingInfo = true;
		if (pasteBtn) pasteBtn.disabled = true;
		try {
			const text = await clipboard.readText();
			this.getInfo(text, true);
		} catch (error) {
			this.state.isFetchingInfo = false;
			if (pasteBtn) pasteBtn.disabled = false;
		}
	}

	/**
	 * Fetches video metadata from a given URL.
	 * @param {string} url The video URL.
	 * @param {boolean} [isFromPaste=false] Whether the request originated from paste button.
	 */
	async getInfo(url, isFromPaste = false) {
		if (this.state.isUpdatingYtDlp) return;
		const pasteBtn = $(CONSTANTS.DOM_IDS.PASTE_URL_BTN);
		if (!isFromPaste) {
			if (pasteBtn && pasteBtn.disabled) return;
			if (this.state.isFetchingInfo) return;
		}

		this.state.isFetchingInfo = true;
		if (pasteBtn) pasteBtn.disabled = true;

		let safeUrl;
		try {
			safeUrl = this.validateUrl(url);
		} catch {
			$(CONSTANTS.DOM_IDS.ERROR_BTN).textContent =
				i18n.__("errorDetails") + " ◀";
			this._showError(i18n.__("invalidUrl"), url);
			this.state.isFetchingInfo = false;
			if (pasteBtn) pasteBtn.disabled = false;

			return;
		}

		if (this.isPlaylistUrl(safeUrl)) {
			this.state.isFetchingInfo = false;
			if (pasteBtn) pasteBtn.disabled = false;
			this._redirectToPlaylist(safeUrl);
			return;
		}

		await this._loadSettings(safeUrl);
		this._defaultVideoToggle();
		this._resetUIForNewLink();

		this.state.videoInfo.url = safeUrl;

		try {
			const metadata = await this._fetchVideoMetadata(safeUrl);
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
			this._populateFormatSelectors(metadata.formats || []);
			this._populateSubtitles(
				metadata.subtitles,
				metadata.automatic_captions,
			);

			if (this.state.mode === "single" && this.state.isAutoMode) {
				this.handleDownloadRequest(this.state.batchPreset.type);
			} else {
				this._displayInfoPanel();
			}
		} catch (error) {
			console.log(error);
			if (
				error?.message &&
				(error.message.includes("is a playlist") ||
					error.message.includes("--flat-playlist"))
			) {
				this._redirectToPlaylist(url);
				return;
			}
			if (
				error.message.includes("js-runtimes") &&
				error.message.includes("no such option")
			) {
				this._showError(i18n.__("ytDlpUpdateRequired"), url);
			} else {
				this._showError(error.message, url);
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
			url: this.state.videoInfo.url,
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

		if (this.state.currentDownloads < this.state.maxActiveDownloads) {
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
	_fetchVideoMetadata(url) {
		return new Promise((resolve, reject) => {
			const {proxy} = this.state.preferences;
			const args = [
				"-j",
				"--no-playlist",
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

				"--",
				url,
			];

			const process = this.state.ytDlp.exec(args, {shell: false});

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

	/**
	 * Starts the download process for a given job.
	 * @param {object} job The download job object.
	 * @param {string|null} existingId Optional existing ID if resuming a download.
	 */
	_startDownload(job, existingId = null) {
		this._ensureJobCommand(job);
		this.state.currentDownloads++;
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

		this._runDownloadProcess(randomId, job, controller);
	}

	/**
	 * Executes the yt-dlp download process with automatic fallback to live URL if --load-info-json fails.
	 * @param {string} randomId The unique identifier for the download UI item.
	 * @param {object} job The download job configuration and snapshot.
	 * @param {AbortController} controller Abort controller for cancelling the download process.
	 */
	_runDownloadProcess(randomId, job, controller) {
		this._ensureJobCommand(job);
		let downloadArgs = job.downloadArgs;
		let tempFilePath = job.tempFilePath;

		if (job._forceLiveUrl || !downloadArgs) {
			const prep = this._prepareDownloadArgs(job);
			downloadArgs = prep.downloadArgs;
			tempFilePath = prep.tempFilePath;
			job.downloadArgs = downloadArgs;
			job.tempFilePath = tempFilePath;
			job.command = this._formatYtDlpCommand(downloadArgs, job.url);
		}

		let didRetain = false;
		if (job.usingInfoJson && !job._forceLiveUrl) {
			this._retainInfoJson(job.infoJsonPath);
			didRetain = true;
		}

		const downloadProcess = this.state.ytDlp.exec(
			downloadArgs,
			{shell: false},
			controller.signal,
		);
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

		let lastFfmpegSpeed = "";
		downloadProcess.ytDlpProcess.stderr?.on?.("data", (data) => {
			if (controller?.isPaused || controller?.signal?.aborted) return;
			const dataStr = data.toString();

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
			.once("close", (code) => {
				window.removeEventListener("beforeunload", onBeforeUnload);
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
				);
			})
			.once("error", (error) => {
				window.removeEventListener("beforeunload", onBeforeUnload);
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
						this.state.currentDownloads = Math.max(
							0,
							this.state.currentDownloads - 1,
						);
						this._processQueue();
					}
					return;
				}

				if (
					didRetain &&
					!job._forceLiveUrl &&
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
			if (controller.downloadProcess) {
				this._killDownloadProcess(controller.downloadProcess);
			}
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
			this.state.currentDownloads < this.state.maxActiveDownloads &&
			!(this._isChapterJob(job) && this._hasActiveChapterJob())
		) {
			this._startDownload(job, randomId);
		} else {
			const statusEl = $(`${randomId}_status`);
			if (statusEl) {
				statusEl.textContent = i18n.__("queued") || "Queued";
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

	/**
	 * Checks the queue and starts the next download if a slot is available.
	 */
	_processQueue() {
		if (
			this.state.downloadQueue.length > 0 &&
			this.state.currentDownloads < this.state.maxActiveDownloads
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
				this._processQueue();
				return;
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
	 * @returns {{downloadArgs: string[], tempFilePath: string}}
	 */
	_prepareDownloadArgs(job) {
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
			embedThumbnail = true,
		} = this.state.preferences || {};

		const shouldEmbedThumbnail =
			embedThumbnail &&
			localStorage.getItem(
				CONSTANTS.LOCAL_STORAGE_KEYS.EMBED_THUMBNAIL,
			) !== "false";

		let format_id, ext, audioForVideoFormat_id, audioFormat;

		let template = videoOutputTemplate;

		const outputArgs = ["-P", this.state.downloadDir, "-o", template];

		const baseArgs = [
			"--no-playlist",
			"--no-mtime",

			...(concurrentFragments > 1
				? ["--concurrent-fragments", String(concurrentFragments)]
				: []),

			...this._getCookieArgs(),

			...(proxy ? ["--proxy", proxy] : []),

			"--ffmpeg-location",
			this.state.ffmpegPath,

			...(this.state.jsRuntimePath
				? ["--no-js-runtimes", "--js-runtime", this.state.jsRuntimePath]
				: []),
		];

		let downloadArgs = [];

		if (job.isBatch || job.isAuto) {
			const isCompat = Boolean(uiSnapshot?.compatibleMode);
			const presetQuality =
				job.presetQuality || uiSnapshot.videoFormat || "1080";
			const presetFormat =
				isCompat
					? "mp4"
					: job.presetFormat ||
					  uiSnapshot.audioFormat ||
					  (type === "video" ? "mp4" : "mp3");
			const isYouTube =
				url &&
				(url.includes("youtube.com/") || url.includes("youtu.be/"));
			const canEmbedThumb = shouldEmbedThumbnail && platform() !== "darwin";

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
				if (presetFormat === "mp4" && isYouTube && canEmbedThumb) {
					baseArgs.unshift("--embed-thumbnail");
				}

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
				if (
					(presetFormat === "mp3" ||
						(presetFormat === "m4a" && isYouTube)) &&
					canEmbedThumb
				) {
					baseArgs.unshift("--embed-thumbnail");
				}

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
				const finalAudioExt = audioExt === "webm" ? "opus" : audioExt;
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
				const hasIntegratedAudio = videoAudioFlag === "hasAudio";
				audioFormat =
					hasIntegratedAudio || audioForVideoFormat_id === "none"
						? ""
						: `+${audioForVideoFormat_id}`;
			} else if (type === "audio") {
				[format_id, ext] = uiSnapshot.audioFormat.split("|");
				ext = ext === "webm" ? "opus" : ext;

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

			if (shouldEmbedThumbnail) {
				if (type === "audio") {
					if (ext === "m4a" || ext === "mp3" || ext === "mp4") {
						baseArgs.unshift("--embed-thumbnail");
					}
				} else if (type === "extract") {
					if (ext === "mp3" || ext === "m4a") {
						baseArgs.unshift("--embed-thumbnail");
					}
				}
			}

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
		if (customArgsString) {
			const customArgs = parseCustomArgs(customArgsString);
			downloadArgs.push(...customArgs);
		}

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
	_handleDownloadCompletion(code, randomId, actualFilePath, job, controller) {
		const wasActive = this.state.downloadControllers.delete(randomId);
		if (wasActive) {
			this.state.currentDownloads = Math.max(
				0,
				this.state.currentDownloads - 1,
			);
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
			this.state.activeJobs.delete(randomId);
			this.state.pausedJobs.delete(randomId);
			this._showDownloadSuccessUI(randomId, actualFilePath, job);
			this.state.downloadedItems.add(randomId);
			this._updateClearAllButton();
		} else if (code !== null) {
			this._handleDownloadError(
				new Error(`Download process exited with code ${code}.`),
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
			this.state.currentDownloads = Math.max(
				0,
				this.state.currentDownloads - 1,
			);
		}

		if (controller?.isPaused) {
			if (isActive) this._processQueue();
			return;
		}

		if (
			error.name === "AbortError" ||
			error.message?.includes("AbortError") ||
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
		const itemTitle = $(`${randomId}_title`)?.textContent || "Video";
		const errorMessage = error?.message || String(error || "Unknown error");

		if (statusEl) {
			statusEl.textContent = i18n.__("errorClickForDetails");
			statusEl.title = i18n.__("errorDetails") || "Error Details";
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
			retryBtn.onclick = () => {
				this.state.downloadedItems.delete(randomId);
				this._updateClearAllButton();
				if (
					this.state.currentDownloads < this.state.maxActiveDownloads &&
					!(this._isChapterJob(failedJob) && this._hasActiveChapterJob())
				) {
					this._startDownload(failedJob, randomId);
				} else {
					if (statusEl) {
						statusEl.textContent = i18n.__("queued") || "Queued";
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
		this._hideInfoPanel();
		$(CONSTANTS.DOM_IDS.LOADING_WRAPPER).style.display = "flex";
		this._clearError();
		const customArgsHome = $("customArgsInputHome");
		if (customArgsHome) customArgsHome.value = "";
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
		const videoSelectId = CONSTANTS.DOM_IDS.VIDEO_FORMAT_SELECT;
		const audioSelectId = CONSTANTS.DOM_IDS.AUDIO_FORMAT_SELECT;
		const audioForVideoSelectId =
			CONSTANTS.DOM_IDS.AUDIO_FOR_VIDEO_FORMAT_SELECT;

		const {videoQuality, videoCodec, showMoreFormats} =
			this.state.preferences;

		const videoContainer = $(CONSTANTS.DOM_IDS.VIDEO_FORMAT_SELECT_CONTAINER);
		if (videoContainer) {
			videoContainer.classList.toggle(
				"extended-format-select",
				Boolean(showMoreFormats),
			);
		}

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
		let selectedVideoHasAudio = false;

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
				sizeInMB = (this.state.videoInfo.duration * format.tbr) / 8192;
				isApprox = true;
			}

			const displaySize = sizeInMB
				? `${isApprox ? "~" : ""}${sizeInMB.toFixed(2)} MB`
				: i18n.__("unknownSize");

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
					selectedVideoHasAudio = hasAudio;
				}

				const quality = `${format.height || "???"}p${format.fps === 60 ? "60" : ""}`;
				const vcodecText = formatVideoCodec(format.vcodec);

				let audioMarkup = `<div class="audio-placeholder"></div>`;
				if (hasAudio) {
					const langName = getLanguageName(format.language);
					const langSpan = langName
						? `<span class="lang-text">${langName}</span>`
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

				const codecHtml = showMoreFormats
					? `<span class="codec-text">${vcodecText}</span>`
					: "";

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
                    <span class="main-text">${quality}</span>
                    <span class="badge badge-format">${format.ext}</span>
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

				const formatNote = format.format_note
					? format.format_note
					: i18n.__("unknownQuality");

				const isStandaloneSelected =
					bestStandaloneAudio &&
					format.format_id === bestStandaloneAudio.format_id;

				// HTML for Audio Grid
				const htmlContent = `
                <div class="modern-option-row audio-grid">
                    <span class="main-text">${formatNote}</span>
                    <span class="badge badge-format">${audioExt}</span>
                    <span class="size-text">${displaySize}</span>
                </div>
            `;

				audioOptions.push({
					text: `${formatNote} ${audioExt} ${displaySize}`,
					value: `${format.format_id}|${audioExt}`,
					selected: Boolean(isStandaloneSelected),
					html: htmlContent,
				});
			}
		});

		const hasAudioTrack = formats.some(
			(f) =>
				formatHasAudio(f) &&
				(f.vcodec === "none" || f.video_ext === "none"),
		);

		const audioSection = $(CONSTANTS.DOM_IDS.AUDIO_PRESENT_SECTION);

		if (audioSection) {
			audioSection.style.display = hasAudioTrack ? "block" : "none";
		}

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
				selected: !selectedVideoHasAudio && Boolean(isMatch),
			};
		});

		const noAudioTxt = i18n.__("noAudio") || "No Audio";

		audioForVideoOptions.push({
			text: noAudioTxt,
			value: "none|none",
			selected: Boolean(selectedVideoHasAudio || !bestAudioForVideo),
			html: `
        <div class="modern-option-row audio-grid">
            <span class="main-text">${noAudioTxt}</span>
        </div>
    `,
		});

		mountSlimSelect(audioForVideoSelectEl, audioForVideoOptions);
	}

	/**
	 * Shows the hidden panel with video information.
	 */
	_displayInfoPanel() {
		const info = this.state.videoInfo;
		const titleContainer = $(CONSTANTS.DOM_IDS.TITLE_CONTAINER);

		titleContainer.innerHTML = ""; // Clear previous content
		titleContainer.append(
			Object.assign(document.createElement("b"), {
				textContent: i18n.__("title") + ": ",
			}),
			Object.assign(document.createElement("input"), {
				className: "title",
				id: CONSTANTS.DOM_IDS.TITLE_INPUT,
				type: "text",
				value: `${info.title}`,
				onchange: (e) => (this.state.videoInfo.title = e.target.value),
			}),
		);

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
				this.state.currentDownloads < this.state.maxActiveDownloads &&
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

		if (allKeys.length === 0) {
			const opt = document.createElement("option");
			opt.value = "";
			opt.disabled = true;
			opt.selected = true;
			opt.textContent = i18n?.__("none") || "No subtitles available";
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
			subBadge.textContent = String(
				manualKeys.length > 0 ? manualKeys.length : allKeys.length,
			);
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

			let label = rawName;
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

		if (this.state.currentDownloads < this.state.maxActiveDownloads) {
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

		const cleanArgs = [];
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
		if (existingModal) existingModal.remove();

		const safeTitle = escapeHtml(title || "Download Error");
		const safeErr = escapeHtml(errorMessage || "Unknown error occurred.");
		const modalHTML = `
            <div id="errModalBackdrop" class="cmd-modal-backdrop">
                <div class="cmd-modal-dialog" role="dialog" aria-modal="true" aria-labelledby="errModalTitle">
                    <div class="cmd-modal-header">
                        <div class="cmd-modal-title" id="errModalTitle" style="color: var(--redBtn, #ef4444);">
                            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                                <circle cx="12" cy="12" r="10"></circle>
                                <line x1="12" y1="8" x2="12" y2="12"></line>
                                <line x1="12" y1="16" x2="12.01" y2="16"></line>
                            </svg>
                            <span>${i18n.__("errorDetails") || "Error Details"}</span>
                        </div>
                        <button class="cmd-modal-close" id="errModalCloseBtn" aria-label="Close" title="${i18n.__("close") || "Close"}">
                            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
                                <line x1="18" y1="6" x2="6" y2="18"></line>
                                <line x1="6" y1="6" x2="18" y2="18"></line>
                            </svg>
                        </button>
                    </div>
                    <div class="cmd-modal-body">
                        <div style="font-size: 13px; font-weight: 500; opacity: 0.85; margin-bottom: 4px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">${safeTitle}</div>
                        <pre class="cmd-code-box err-code-box" id="errCodeText"><code>${safeErr}</code></pre>
                    </div>
                    <div class="cmd-modal-footer">
                        <button class="cmd-modal-btn cmd-modal-btn-close" id="errModalCancelBtn" type="button">${i18n.__("close") || "Close"}</button>
                        <button class="cmd-modal-btn cmd-modal-btn-copy" id="errModalCopyBtn" type="button">
                            <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                                <rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect>
                                <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path>
                            </svg>
                            <span id="errModalCopyText">${i18n.__("clickToCopy") || "Copy Error"}</span>
                        </button>
                    </div>
                </div>
            </div>`;

		document.body.insertAdjacentHTML("beforeend", modalHTML);
		const backdrop = document.getElementById("errModalBackdrop");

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

		document.getElementById("errModalCloseBtn")?.addEventListener("click", closeModal);
		document.getElementById("errModalCancelBtn")?.addEventListener("click", closeModal);
		backdrop?.addEventListener("click", (e) => {
			if (e.target === backdrop) closeModal();
		});

		document.getElementById("errModalCopyBtn")?.addEventListener("click", () => {
			const clipApi = window.electronAPI?.clipboard || clipboard;
			const textToCopy = errorMessage || "";
			if (clipApi) {
				clipApi.writeText(textToCopy);
			} else if (navigator?.clipboard?.writeText) {
				navigator.clipboard.writeText(textToCopy);
			}
			const copyTextEl = document.getElementById("errModalCopyText");
			if (copyTextEl) copyTextEl.textContent = i18n.__("copiedText") || "Copied!";
			this._showPopup(i18n.__("copiedText") || "Copied text");
			setTimeout(() => {
				if (copyTextEl) copyTextEl.textContent = i18n.__("clickToCopy") || "Copy Error";
			}, 2000);
		});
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
		const initialStatus = isQueued
			? (i18n.__("queued") || "Queued")
			: (i18n.__("preparing") || "Preparing...");

		const itemHTML = `
            <div class="item item-fade-in" id="${randomId}">
                <div class="itemIconBox">
                    <img src="${
						job.thumbnail || "../assets/images/thumb.png"
					}" alt="thumbnail" class="itemIcon" crossorigin="anonymous" onload="this.parentElement.classList.add('loaded')" onerror="this.onerror=null;this.src='../assets/images/thumb.png';this.parentElement.classList.add('loaded');">
                    ${
						this._isSafeWebUrl(job.thumbnail)
							? `<button id="${randomId}_thumbOpen" class="openThumbBtn" title="${i18n.__(
									"thumbnail",
								) || "Thumbnail"}" aria-label="Open Thumbnail"><svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"></path><polyline points="15 3 21 3 21 9"></polyline><line x1="10" y1="14" x2="21" y2="3"></line></svg></button>`
							: ""
					}
                    <span class="itemType">${i18n.__(
						job.type === "video"
							? "video"
							: job.type === "subtitles"
								? "subtitles"
								: "audio",
					)}${job?.chapterTitle ? ` • ${escapeHtml(job.chapterTitle)}` : (job?.options?.rangeCmd ? ` • ${escapeHtml(job.options.rangeCmd.replace("*", ""))}` : "")}</span>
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
			scrollItemIntoView(newItemEl);
		}

		$(`${randomId}_close`)?.addEventListener("click", () =>
			this._cancelDownload(randomId),
		);

		$(`${randomId}_pause`)?.addEventListener("click", () =>
			this._togglePauseResume(randomId),
		);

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

		if (this._isSafeWebUrl(job.thumbnail)) {
			$(`${randomId}_thumbOpen`)?.addEventListener("click", (e) => {
				e.stopPropagation();
				try {
					const u = new URL(job.thumbnail);
					if (u.protocol === "http:" || u.protocol === "https:") {
						const shellApi = window.electronAPI?.shell || shell;
						shellApi.openExternal(job.thumbnail);
					}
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

		// Send desktop notification
		new Notification("ytDownloader", {
			body: fullFilename,
			icon: thumbnail,
		}).onclick = () => {
			ipcRenderer.send("show-file", fullPath);
		};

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
	_showError(errorMessage, url) {
		$(CONSTANTS.DOM_IDS.INCORRECT_MSG).textContent =
			i18n.__("errorNetworkOrUrl");
		$(CONSTANTS.DOM_IDS.ERROR_BTN).style.display = "inline-block";
		const errorDetails = $(CONSTANTS.DOM_IDS.ERROR_DETAILS);
		errorDetails.textContent = "";
		const strong = document.createElement("strong");
		strong.textContent = `URL: ${url}`;
		errorDetails.appendChild(strong);
		errorDetails.appendChild(document.createElement("br"));
		errorDetails.appendChild(document.createElement("br"));
		errorDetails.appendChild(document.createTextNode(errorMessage));
		errorDetails.title = i18n.__("clickToCopy");
	}

	/**
	 * Clears error messages and hides error details in the main UI.
	 */
	_clearError() {
		$(CONSTANTS.DOM_IDS.INCORRECT_MSG).textContent = "";
		$(CONSTANTS.DOM_IDS.ERROR_BTN).style.display = "none";
		const errorDetails = $(CONSTANTS.DOM_IDS.ERROR_DETAILS);
		if (errorDetails) {
			errorDetails.style.display = "none";
			errorDetails.textContent = "";
		}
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
		// If it's an active download
		if (this.state.downloadControllers.has(id)) {
			const controller = this.state.downloadControllers.get(id);
			controller.abort();
			if (controller?.downloadProcess) {
				this._killDownloadProcess(controller.downloadProcess);
			}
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
			displayEl.textContent =
				this.state.downloadDir || "Select location...";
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
		const downloadList = $(CONSTANTS.DOM_IDS.DOWNLOAD_LIST);
		const hasDownloadsInList =
			downloadList && downloadList.children.length > 0;

		if (emptyCard) {
			if (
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

		if (mode === "single") {
			singleBtn?.classList.add("active");
			multipleBtn?.classList.remove("active");
			if (singleSec) singleSec.style.display = "block";
			if (multipleSec) multipleSec.style.display = "none";
			if (pathPicker) pathPicker.style.display = "inline-flex";
		} else {
			multipleBtn?.classList.add("active");
			singleBtn?.classList.remove("active");
			if (singleSec) singleSec.style.display = "none";
			if (multipleSec) multipleSec.style.display = "block";
			if (pathPicker) pathPicker.style.display = "inline-flex";
			if (hiddenPanel) hiddenPanel.style.display = "none";
		}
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
			autoBtn.classList.toggle("active", Boolean(this.state.isAutoMode));
		}
		if (presetBar) {
			if (
				this.state.mode === "multiple" ||
				(this.state.mode === "single" && this.state.isAutoMode)
			) {
				presetBar.style.display = "flex";
			} else {
				presetBar.style.display = "none";
			}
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

		if (type === "video") {
			videoBtn?.classList.add("active");
			audioBtn?.classList.remove("active");
			if (qualityContainer) qualityContainer.style.display = "flex";
			if (formatSelect) {
				formatSelect.innerHTML = `
					<option value="mp4">MP4</option>
					<option value="mkv">MKV</option>
					<option value="webm">WEBM</option>
				`;
				this.state.batchPreset.format = "mp4";
			}
		} else {
			audioBtn?.classList.add("active");
			videoBtn?.classList.remove("active");
			if (qualityContainer) qualityContainer.style.display = "none";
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
			this._showPopup(
				i18n.__("invalidUrl") || "No valid URLs found",
				true,
			);
			return;
		}

		this.state.isBatchRunning = true;
		this.state.isBatchCancelled = false;

		const startBtn = document.getElementById("startBatchBtn");
		const stopBtn = document.getElementById("stopBatchBtn");

		if (startBtn) startBtn.style.display = "none";
		if (stopBtn) stopBtn.style.display = "inline-flex";
		if (textarea) textarea.disabled = true;

		await this._loadSettings("https://youtube.com", false);

		try {
			for (const url of urls) {
				if (this.state.isBatchCancelled) {
					console.log("Batch process cancelled by user.");
					break;
				}

				let title = url;
				let thumbnail = "";
				let channel = "";
				let duration = null;

				try {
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

				if (this.state.isBatchCancelled) break;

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
					this.state.currentDownloads < this.state.maxActiveDownloads
				) {
					this._startDownload(downloadJob);
				} else {
					this._queueDownload(downloadJob);
				}

				await new Promise((resolve) => setTimeout(resolve, 300));
			}
		} catch (err) {
			console.error("Batch download error:", err);
		} finally {
			this.state.isBatchRunning = false;
			if (startBtn) startBtn.style.display = "inline-flex";
			if (stopBtn) stopBtn.style.display = "none";
			if (textarea) {
				textarea.disabled = false;
				if (!this.state.isBatchCancelled) {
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

	_redirectToPlaylist(url) {
		this._clearError();
		if (window.switchView) {
			window.switchView("view-playlist");
		}
		if (window.playlistDownloader?.loadPlaylistUrl) {
			window.playlistDownloader.loadPlaylistUrl(url);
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
