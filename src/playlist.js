import { browserRunner } from "./browser.js";
import { thumbnailArgs, startMediaDownload } from "./thumbnail.js";
import { notifyDownload, getId, formatTime, escapeHtml, buildCodecFilter, isAutoScrollEnabled, setAutoScrollEnabled, scrollItemIntoView, parseCustomArgs, filterPlaylistArgs, bridgeAbortSignal } from "./utils.js";
import { clearError, explainError, showError, showInputError } from "./errors.js";

const {
	clipboard,
	ipcRenderer,
	YTDlpWrap,
	path,
	os,
	fs,
	constants,
	env,
	__dirname,
} = window.electronAPI;

const playlistDownloader = {
	// State and config
	state: {
		url: null,
		downloadDir: null,
		ytDlpPath: null,
		ytDlpWrap: null,
		ffmpegPath: null,
		jsRuntimePath: null,
		playlistName: "",
		originalCount: 0,
		currentDownloadProcess: null,
		currentAbortController: null,
		isDownloading: false,
		isCancelled: false,
		currentLocalCount: 0,
		currentMode: "batch", // "batch" or "selective"
		totalPlaylistCount: 0,
		completedPlaylistCount: 0,
	},

	selectiveState: {
		url: "",
		title: "",
		channel: "",
		entries: [],
		isFetching: false,
		isDownloading: false,
		isCancelled: false,
		activeControllers: [],
		bulkPreset: {
			type: "video",
			quality: "1080",
			format: "auto",
			audioExt: "mp3",
		},
	},

	config: {
		foldernameFormat: "%(playlist_title)s",
		filenameFormat: "%(playlist_index)s.%(title)s.%(ext)s",
		proxy: "",
		customArgs: "",
		cookie: {
			arg: "",
			val: "",
		},
		playlistRange: {
			start: 1,
			end: "",
		},
	},

	// DOM elements
	ui: {},

	initUI() {
		const container = getId("view-playlist") || document;

		this.ui = {
			// Mode switcher
			playlistModeBatchBtn: container.querySelector("#playlistModeBatchBtn"),
			playlistModeSelectiveBtn: container.querySelector("#playlistModeSelectiveBtn"),
			playlistBatchSection: container.querySelector("#playlistBatchSection"),
			playlistSelectiveSection: container.querySelector("#playlistSelectiveSection"),

			// Batch Mode UI
			pasteLinkBtn: container.querySelector("#pasteLink") || container.querySelector("#pasteLinkPlaylist") || getId("pasteLink"),
			linkDisplay: container.querySelector("#link") || getId("link"),
			optionsContainer: container.querySelector("#options") || getId("options"),
			downloadList: container.querySelector("#listPlaylist") || container.querySelector("#list") || getId("list"),

			downloadVideoBtn: container.querySelector("#download") || getId("download"),
			downloadAudioBtn: container.querySelector("#audioDownloadPlaylist") || container.querySelector("#audioDownload"),
			downloadThumbnailsBtn: container.querySelector("#downloadThumbnails") || getId("downloadThumbnails"),
			saveLinksBtn: container.querySelector("#saveLinks") || getId("saveLinks"),

			selectLocationBtn: container.querySelector("#playlistPathPicker") || container.querySelector("#selectLocationPlaylist") || container.querySelector("#selectLocation") || getId("selectLocation"),
			pathDisplay: container.querySelector("#playlistPathDisplay") || container.querySelector("#pathPlaylist") || container.querySelector("#path") || getId("path"),
			openDownloadsBtn: container.querySelector("#openDownloads") || getId("openDownloads"),
			stopDownloadBtn: container.querySelector("#stopDownload") || getId("stopDownload"),

			videoToggle: container.querySelector("#videoTogglePlaylist") || container.querySelector("#videoToggle") || getId("videoToggle"),
			audioToggle: container.querySelector("#audioTogglePlaylist") || container.querySelector("#audioToggle") || getId("audioToggle"),
			advancedToggle: container.querySelector("#advancedToggle") || getId("advancedToggle"),
			videoBox: container.querySelector("#videoBox") || getId("videoBox"),
			audioBox: container.querySelector("#audioBox") || getId("audioBox"),
			videoQualitySelect: container.querySelector("#select") || getId("select"),
			videoTypeSelect: container.querySelector("#videoTypeSelect") || getId("videoTypeSelect"),
			typeSelectBox: container.querySelector("#typeSelectBox") || getId("typeSelectBox"),
			audioTypeSelect: container.querySelector("#audioSelect") || getId("audioSelect"),
			audioQualitySelect: container.querySelector("#audioQualitySelect") || getId("audioQualitySelect"),

			advancedMenu: container.querySelector("#advancedMenu") || getId("advancedMenu"),
			playlistIndexInput: container.querySelector("#playlistIndex") || getId("playlistIndex"),
			playlistEndInput: container.querySelector("#playlistEnd") || getId("playlistEnd"),
			subtitlesCheckbox: container.querySelector("#subCheckedPlaylist") || container.querySelector("#subChecked") || getId("subChecked"),
			closeHiddenBtn: container.querySelector("#closeHiddenPlaylist") || container.querySelector("#closeHidden") || getId("closeHidden"),

			playlistNameDisplay: container.querySelector("#playlistName") || getId("playlistName"),
			error: container.querySelector("#playlistError"),

			// Selective Mode UI
			pasteLinkSelectiveBtn: container.querySelector("#pasteLinkSelective"),
			selectiveLoadingWrapper: container.querySelector("#loadingWrapperPlaylistSelective"),
			selectiveError: container.querySelector("#selectiveError"),
			selectiveContent: container.querySelector("#selectiveContent"),
			selectiveTitle: container.querySelector("#selectivePlaylistTitle"),
			selectiveChannel: container.querySelector("#selectivePlaylistChannel"),
			selectiveStatsBadge: container.querySelector("#selectiveStatsBadge"),
			selectiveSelectAllBtn: container.querySelector("#selectiveSelectAllBtn"),
			selectiveBulkVideoBtn: container.querySelector("#selectiveBulkVideoBtn"),
			selectiveBulkAudioBtn: container.querySelector("#selectiveBulkAudioBtn"),
			selectiveBulkVideoOptions: container.querySelector("#selectiveBulkVideoOptions"),
			selectiveBulkAudioOptions: container.querySelector("#selectiveBulkAudioOptions"),
			selectiveBulkResSelect: container.querySelector("#selectiveBulkResSelect"),
			selectiveBulkFormatSelect: container.querySelector("#selectiveBulkFormatSelect"),
			selectiveBulkAudioExtSelect: container.querySelector("#selectiveBulkAudioExtSelect"),
			selectiveApplyBulkBtn: container.querySelector("#selectiveApplyBulkBtn"),
			selectiveDownloadBtn: container.querySelector("#selectiveDownloadBtn"),
			selectiveDownloadCount: container.querySelector("#selectiveDownloadCount"),
			selectiveStopBtn: container.querySelector("#selectiveStopBtn"),
			selectiveOpenFolderBtn: container.querySelector("#selectiveOpenFolderBtn"),
			selectiveItemsList: container.querySelector("#selectiveItemsList"),
			emptyStateBatch: container.querySelector("#emptyStatePlaylist") || getId("emptyStatePlaylist"),
			emptyStateSelective: container.querySelector("#emptyStatePlaylistSelective") || getId("emptyStatePlaylistSelective"),

			// Overall Progress Elements
			playlistBatchProgressCard: container.querySelector("#playlistBatchProgressCard"),
			playlistBatchProgressStatus: container.querySelector("#playlistBatchProgressStatus"),
			playlistBatchProgressFill: container.querySelector("#playlistBatchProgressFill"),
			playlistBatchAutoScrollBtn: container.querySelector("#playlistBatchAutoScrollBtn"),

			selectiveOverallProgressCard: container.querySelector("#selectiveOverallProgressCard"),
			selectiveProgressStatus: container.querySelector("#selectiveProgressStatus"),
			selectiveProgressFill: container.querySelector("#selectiveProgressFill"),
			selectiveAutoScrollBtn: container.querySelector("#selectiveAutoScrollBtn"),

			menuIcon: getId("menuIcon"),
			menu: getId("menu"),
			preferenceWinBtn: getId("preferenceWin"),
			aboutWinBtn: getId("aboutWin"),
			historyWinBtn: getId("historyWin"),
			homeWinBtn: getId("homeWin"),
			compressorWinBtn: getId("compressorWin"),
			searchWinBtn: getId("searchWin"),
		};
	},

	init() {
		const setup = () => {
			this.initUI();
			this.loadInitialConfig();
			this.initEventListeners();
			this.initSelectiveList();

			if (this.ui.pathDisplay) {
				this.ui.pathDisplay.textContent = this.state.downloadDir;
			}
			this.updateVideoTypeVisibility();
			this._updateEmptyStateUI();
		};

		if (document.readyState === "loading") {
			document.addEventListener("DOMContentLoaded", () => setup());
		} else {
			setup();
		}
	},

	loadInitialConfig() {
		if (!this.ui.videoQualitySelect || !this.ui.videoQualitySelect.options) {
			this.initUI();
		}

		const isTestMode = Boolean(window.electronAPI && window.electronAPI.isTest);
		const mockYtDlp = isTestMode ? window.__mockYtDlp : null;

		if (mockYtDlp) {
			this.state.ytDlpPath = "mock-ytdlp";
			this.state.ytDlpWrap = mockYtDlp;
			this.state.ffmpegPath = "ffmpeg";
			this.state.jsRuntimePath = "";
		} else if (window.AppBinaries) {
			this.state.ytDlpPath = window.AppBinaries.ytDlpPath;
			this.state.ytDlpWrap = window.AppBinaries.ytDlp;
			this.state.ffmpegPath = window.AppBinaries.ffmpegPath;
			this.state.jsRuntimePath = window.AppBinaries.jsRuntimePath;
		} else {
			this.state.ytDlpPath = localStorage.getItem("ytdlp") || "";
			this.state.ytDlpWrap = this.state.ytDlpPath ? YTDlpWrap.new(this.state.ytDlpPath) : null;
			this.state.ffmpegPath = "";
			this.state.jsRuntimePath = "";
		}

		const defaultDownloadsDir = path.join(os.homedir(), "Downloads");
		let preferredDir =
			localStorage.getItem("downloadPath") || defaultDownloadsDir;
		try {
			fs.accessSync(preferredDir, constants.W_OK);
			this.state.downloadDir = preferredDir;
		} catch (err) {
			console.error(
				"Unable to write to preferred download directory. Reverting to default.",
				err,
			);
			this.state.downloadDir = defaultDownloadsDir;
			localStorage.setItem("downloadPath", defaultDownloadsDir);
		}

		const preferredVideo =
			localStorage.getItem("preferredVideoQuality") || "1080";
		if (this.ui.videoQualitySelect) {
			this.ui.videoQualitySelect.value = preferredVideo;
		}
		if (this.ui.videoQualitySelect && !this.ui.videoQualitySelect.value) {
			this.ui.videoQualitySelect.value = "1080";
		}
		this.updateVideoTypeVisibility();

		const preferredAudioFormat = localStorage.getItem("preferredAudioQuality");
		if (preferredAudioFormat && this.ui.audioTypeSelect) {
			this.ui.audioTypeSelect.value = preferredAudioFormat;
		}
		if (this.ui.audioTypeSelect && !this.ui.audioTypeSelect.value) {
			this.ui.audioTypeSelect.value = "mp3";
		}
		if (this.ui.audioQualitySelect && !this.ui.audioQualitySelect.value) {
			this.ui.audioQualitySelect.value = "auto";
		}

		// Sync selective bulk preset selects from saved preferences.
		const hasOption = (sel, val) =>
			sel && [...sel.options].some((o) => o.value === val);

		if (hasOption(this.ui.selectiveBulkResSelect, preferredVideo)) {
			this.ui.selectiveBulkResSelect.value = preferredVideo;
			this.selectiveState.bulkPreset.quality = preferredVideo;
		}
		const preferredAudioExt =
			localStorage.getItem("preferredAudioQuality") ||
			localStorage.getItem("preferredAudioFormat") ||
			"mp3";
		if (hasOption(this.ui.selectiveBulkAudioExtSelect, preferredAudioExt)) {
			this.ui.selectiveBulkAudioExtSelect.value = preferredAudioExt;
			this.selectiveState.bulkPreset.audioExt = preferredAudioExt;
		}

		const prefFragments = Number(localStorage.getItem("concurrentFragments"));
		this.config.concurrentFragments =
			Number.isFinite(prefFragments) && prefFragments >= 1
				? Math.min(16, Math.floor(prefFragments))
				: 1;
	},

	initEventListeners() {
		// Mode switching
		this.ui.playlistModeBatchBtn?.addEventListener("click", () =>
			this.switchPlaylistMode("batch"),
		);
		this.ui.playlistModeSelectiveBtn?.addEventListener("click", () =>
			this.switchPlaylistMode("selective"),
		);

		// Batch mode events
		this.ui.pasteLinkBtn?.addEventListener("click", () => this.pasteLink());

		document.addEventListener("keydown", (event) => {
			const viewPlaylist = getId("view-playlist");
			if (!viewPlaylist || viewPlaylist.classList.contains("hidden")) return;

			const isCtrlV =
				(event.ctrlKey || (event.metaKey && os.platform() === "darwin")) &&
				(event.key?.toLowerCase() === "v" || event.code === "KeyV");

			const isInput =
				document.activeElement &&
				(document.activeElement.tagName === "INPUT" ||
					document.activeElement.tagName === "TEXTAREA" ||
					document.activeElement.isContentEditable);

			if (isCtrlV && !isInput) {
				if (this.state.currentMode === "batch") {
					if (!this.state.isDownloading) {
						this.pasteLink();
					}
				} else {
					if (!this.selectiveState.isFetching && !this.selectiveState.isDownloading) {
						this.pasteLinkSelective();
					}
				}
			}
		});

		this.ui.downloadVideoBtn?.addEventListener("click", () =>
			this.startDownload("video"),
		);
		this.ui.downloadAudioBtn?.addEventListener("click", () =>
			this.startDownload("audio"),
		);
		this.ui.downloadThumbnailsBtn?.addEventListener("click", () =>
			this.startDownload("thumbnails"),
		);
		this.ui.saveLinksBtn?.addEventListener("click", () =>
			this.startDownload("links"),
		);

		this.ui.videoToggle?.addEventListener("click", () =>
			this.toggleDownloadType("video"),
		);
		this.ui.audioToggle?.addEventListener("click", () =>
			this.toggleDownloadType("audio"),
		);
		this.ui.advancedToggle?.addEventListener("click", () =>
			this.toggleAdvancedMenu(),
		);
		this.ui.videoQualitySelect?.addEventListener("change", () =>
			this.updateVideoTypeVisibility(),
		);
		this.ui.selectLocationBtn?.addEventListener("click", () =>
			ipcRenderer.send("select-location-main", ""),
		);
		this.ui.openDownloadsBtn?.addEventListener("click", () =>
			this.openDownloadsFolder(),
		);
		this.ui.stopDownloadBtn?.addEventListener("click", () =>
			this.stopDownload(),
		);
		this.ui.closeHiddenBtn?.addEventListener("click", () =>
			this.hideOptions(true),
		);
		// Selective Mode events
		this.ui.pasteLinkSelectiveBtn?.addEventListener("click", () =>
			this.pasteLinkSelective(),
		);
		this.ui.selectiveSelectAllBtn?.addEventListener("click", () =>
			this.toggleSelectAll(),
		);
		this.ui.selectiveBulkVideoBtn?.addEventListener("click", () =>
			this.setBulkType("video"),
		);
		this.ui.selectiveBulkAudioBtn?.addEventListener("click", () =>
			this.setBulkType("audio"),
		);
		this.ui.selectiveApplyBulkBtn?.addEventListener("click", () =>
			this.applyBulkSettings(),
		);
		this.ui.selectiveDownloadBtn?.addEventListener("click", () =>
			this.startSelectiveDownloads(),
		);
		this.ui.selectiveStopBtn?.addEventListener("click", () =>
			this.stopSelectiveDownloads(),
		);
		this.ui.selectiveOpenFolderBtn?.addEventListener("click", () =>
			this.openDownloadsFolder(),
		);

		// Auto-scroll toggle buttons
		this.ui.playlistBatchAutoScrollBtn?.addEventListener("click", () => {
			setAutoScrollEnabled(!isAutoScrollEnabled());
		});
		this.ui.selectiveAutoScrollBtn?.addEventListener("click", () => {
			setAutoScrollEnabled(!isAutoScrollEnabled());
		});
		const autoScrollInit = isAutoScrollEnabled();
		this.ui.playlistBatchAutoScrollBtn?.classList.toggle("active", autoScrollInit);
		this.ui.selectiveAutoScrollBtn?.classList.toggle("active", autoScrollInit);

		this.ui.preferenceWinBtn?.addEventListener("click", () =>
			this.navigate("page", "/preferences.html"),
		);
		this.ui.aboutWinBtn?.addEventListener("click", () =>
			this.navigate("page", "/about.html"),
		);
		this.ui.historyWinBtn?.addEventListener("click", () =>
			this.navigate("page", "/history.html"),
		);
		this.ui.homeWinBtn?.addEventListener("click", () =>
			this.navigate("win", "/index.html"),
		);
		this.ui.compressorWinBtn?.addEventListener("click", () =>
			this.navigate("win", "/compressor.html"),
		);
		this.ui.searchWinBtn?.addEventListener("click", () =>
			this.navigate("win", "/search.html"),
		);

		ipcRenderer.on("downloadPath", (_event, downloadPath) => {
			if (downloadPath && downloadPath[0]) {
				if (this.ui.pathDisplay) {
					this.ui.pathDisplay.textContent = downloadPath[0];
				}
				this.state.downloadDir = downloadPath[0];
			}
		});

		window.addEventListener("beforeunload", () => {
			if (this.state.currentAbortController) {
				try {
					this.state.currentAbortController.abort();
				} catch (_) { }
			}
			if (
				this.state.currentDownloadProcess?.ytDlpProcess &&
				!this.state.currentDownloadProcess.ytDlpProcess.killed
			) {
				try {
					this.state.currentDownloadProcess.ytDlpProcess.kill();
				} catch (_) { }
			}
			this.selectiveState.activeControllers.forEach((c) => {
				try {
					c.abort();
				} catch (_) { }
			});
		});
	},

	/**
	 * Shows or hides the 'No downloads yet' empty state components on playlist page.
	 */
	_updateEmptyStateUI() {
		const emptyBatch =
			this.ui.emptyStateBatch || getId("emptyStatePlaylist");
		if (emptyBatch) {
			const optionsVisible =
				this.ui.optionsContainer &&
				this.ui.optionsContainer.style.display !== "none";
			const hasDownloads =
				this.ui.downloadList &&
				this.ui.downloadList.children.length > 0;

			if (optionsVisible || hasDownloads || this.state.isDownloading || this.ui.error?.hasChildNodes()) {
				emptyBatch.style.display = "none";
			} else {
				emptyBatch.style.display = "flex";
			}
		}

		const emptySelective =
			this.ui.emptyStateSelective || getId("emptyStatePlaylistSelective");
		if (emptySelective) {
			const selectiveContentVisible =
				this.ui.selectiveContent &&
				this.ui.selectiveContent.style.display !== "none";
			const loadingVisible =
				this.ui.selectiveLoadingWrapper &&
				this.ui.selectiveLoadingWrapper.style.display !== "none";
			const hasEntries =
				this.selectiveState.entries &&
				this.selectiveState.entries.length > 0;

			if (
				this.ui.selectiveError?.hasChildNodes() ||
				selectiveContentVisible ||
				loadingVisible ||
				hasEntries ||
				this.selectiveState.isFetching ||
				this.selectiveState.isDownloading
			) {
				emptySelective.style.display = "none";
			} else {
				emptySelective.style.display = "flex";
			}
		}
	},

	switchPlaylistMode(mode) {
		this.state.currentMode = mode;
		const isBatch = mode === "batch";
		this.ui.playlistModeBatchBtn?.classList.toggle("active", isBatch);
		this.ui.playlistModeSelectiveBtn?.classList.toggle("active", !isBatch);
		if (this.ui.playlistBatchSection) this.ui.playlistBatchSection.hidden = !isBatch;
		if (this.ui.playlistSelectiveSection) this.ui.playlistSelectiveSection.hidden = isBatch;
		this._updateEmptyStateUI();
	},

	// ==========================================
	// SELECTIVE PLAYLIST MODE IMPLEMENTATION
	// ==========================================

	async pasteLinkSelective() {
		if (this.selectiveState.isFetching || this.selectiveState.isDownloading) return;
		const rawUrl = await clipboard.readText();
		this.fetchSelectivePlaylist(rawUrl);
	},

	async fetchSelectivePlaylist(rawUrl, source = null) {
		let url;
		try {
			url = this.validateUrl(rawUrl);
		} catch (_) {
			showInputError(this.ui.selectiveError, rawUrl);
			this._updateEmptyStateUI();
			return;
		}

		this.selectiveState.cookieOverride = source;
		this.selectiveState.url = url;
		this.selectiveState.isFetching = true;
		this.selectiveState.entries = [];
		this.renderSelectiveItems();

		if (this.ui.selectiveLoadingWrapper) this.ui.selectiveLoadingWrapper.style.display = "flex";
		clearError(this.ui.selectiveError);
		if (this.ui.selectiveContent) this.ui.selectiveContent.style.display = "none";
		this._updateEmptyStateUI();

		try {
			await this.updateDynamicConfig();
		} catch (error) {
			this.handleSelectiveError(error, url);
			return;
		}

		const args = [
			"--yes-playlist",
			"--flat-playlist",
			"-J",
			"--no-warnings",
			"--compat-options",
			"no-youtube-unavailable-videos",
			...(!this.selectiveState.cookieOverride && this.config.cookie.arg && this.config.cookie.val
				? [this.config.cookie.arg, this.config.cookie.val]
				: []),
			...(this.config.proxy
				? ["--no-check-certificate", "--proxy", this.config.proxy]
				: []),
			url,
		];

		const wrap = this.state.ytDlpWrap;

		if (!wrap) {
			this.handleSelectiveError("yt-dlp binary not configured", url);
			return;
		}

		try {
			await window.app.waitForYtDlpUpdate(getId("processingPlaylistSelective"));
			const runner = await this.cookieRunner(this.selectiveState, url);
			const proc = runner.exec(args, { shell: false });
			let stdout = "";
			let stderr = "";

			proc.ytDlpProcess?.stdout?.on("data", (data) => {
				stdout += typeof data === "string" ? data : data.toString();
			});
			proc.ytDlpProcess?.stderr?.on("data", (data) => {
				stderr += typeof data === "string" ? data : data.toString();
			});

			let failed = false;
			proc.on("close", () => {
				if (failed) return;
				this.selectiveState.isFetching = false;
				if (this.ui.selectiveLoadingWrapper) this.ui.selectiveLoadingWrapper.style.display = "none";

				if (!stdout) {
					this.handleSelectiveError(
						stderr || "Failed to fetch playlist data",
						url,
					);
					return;
				}

				try {
					const parsed = JSON.parse(stdout);
					if (parsed && Array.isArray(parsed.entries) && parsed.entries.length > 0) {
						this.selectiveState.title = parsed.title || "Playlist";
						this.selectiveState.channel = parsed.channel || parsed.uploader || "";

						const prefVideo = localStorage.getItem("preferredVideoQuality") || "1080";
						const prefAudio = localStorage.getItem("preferredAudioQuality") || "mp3";

						this.selectiveState.entries = parsed.entries.map((entry, index) => {
							const id = entry.id || `entry_${index + 1}`;
							const videoTitle = entry.title || `Video ${index + 1}`;
							const duration = typeof entry.duration === "number" ? entry.duration : 0;
							const durationStr = duration > 0 ? formatTime(duration) : "";

							let thumbUrl = "../assets/images/thumb.png";
							if (Array.isArray(entry.thumbnails) && entry.thumbnails.length > 0) {
								const bestThumb = entry.thumbnails[entry.thumbnails.length - 1]?.url || entry.thumbnails[0]?.url;
								if (bestThumb) thumbUrl = bestThumb;
							}

							const itemUrl = entry.url
								? (entry.url.startsWith("http") ? entry.url : `https://www.youtube.com/watch?v=${entry.url}`)
								: (entry.id ? `https://www.youtube.com/watch?v=${entry.id}` : url);

							return {
								id: id,
								index: index + 1,
								title: videoTitle,
								channel: entry.channel || entry.uploader || this.selectiveState.channel,
								duration: duration,
								durationStr: durationStr,
								thumbnail: thumbUrl,
								url: itemUrl,
								selected: true,
								type: "video",
								quality: prefVideo,
								format: "auto",
								audioExt: prefAudio,
								audioQuality: "auto",
								status: "ready", // ready, downloading, completed, error, cancelled
							};
						});

						if (this.ui.selectiveTitle) {
							this.ui.selectiveTitle.textContent = this.selectiveState.title;
							this.ui.selectiveTitle.title = this.selectiveState.title;
						}
						if (this.ui.selectiveChannel) {
							this.ui.selectiveChannel.textContent = this.selectiveState.channel;
						}

						this.updateSelectiveStats();

						if (this.ui.selectiveContent) {
							this.ui.selectiveContent.style.display = "block";
						}
						this.renderSelectiveItems();
						this._updateEmptyStateUI();
					} else {
						this.handleSelectiveError(stderr, url, "errorEmptyPlaylist");
					}
				} catch (err) {
					this.handleSelectiveError(err, url);
				}
			});

			proc.on("error", (err) => {
				failed = true;
				this.handleSelectiveError(stderr || err, url);
			});
		} catch (err) {
			this.handleSelectiveError(err, url);
		}
	},

	initSelectiveList() {
		const list = this.ui.selectiveItemsList;
		const viewport = list.closest(".main-content-wrapper");
		list.addEventListener("change", ({ target }) => {
			const card = target.closest(".selective-item-card");
			const entry = this.selectiveState.entries[card?.dataset.index];
			if (!entry) return;
			if (target.matches(".selective-cb")) {
				entry.selected = target.checked;
				card.classList.toggle("unselected", !entry.selected);
				this.updateSelectiveStats();
			} else if (target.matches(".selective-type-select")) {
				entry.type = target.value;
				for (const select of card.querySelectorAll(".selective-res-select, .selective-format-select")) {
					select.style.display = entry.type === "video" ? "" : "none";
				}
				card.querySelector(".selective-audio-ext-select").style.display = entry.type === "audio" ? "" : "none";
			} else if (target.matches(".selective-res-select")) entry.quality = target.value;
			else if (target.matches(".selective-format-select")) entry.format = target.value;
			else if (target.matches(".selective-audio-ext-select")) entry.audioExt = target.value;
		});

		const update = () => this.updateVisibleItems();
		viewport.addEventListener("scroll", update, { passive: true });
		const observer = new ResizeObserver(update);
		observer.observe(viewport);
		observer.observe(list);
		getId("view-playlist").addEventListener("view-hidden", () => list.replaceChildren());
	},

	renderSelectiveItems() {
		this.ui.selectiveItemsList.replaceChildren();
		this.updateVisibleItems();
	},

	// Keep the full scroll range, but only mount visible cards and a small buffer.
	updateVisibleItems() {
		const list = this.ui.selectiveItemsList;
		const entries = this.selectiveState.entries;
		if (!list.offsetWidth) return;
		const virtual = entries.length > 30;
		// Reserve a second line for wrapping controls in a narrow window.
		const stride = list.offsetWidth < 640 ? 216 : 152;
		const top = list.getBoundingClientRect().top;
		const start = virtual ? Math.max(0, Math.floor(-top / stride) - 4) : 0;
		const end = virtual ? Math.min(entries.length, Math.ceil((innerHeight - top) / stride) + 4) : entries.length;
		list.classList.toggle("virtual", virtual);
		if (virtual) list.style.setProperty("--card-height", stride - 12 + "px");
		list.style.height = virtual ? entries.length * stride - 12 + "px" : "";
		this.itemStride = virtual ? stride : 0;

		for (const card of Array.from(list.children)) {
			const index = Number(card.dataset.index);
			if (index < start || index >= end) card.remove();
		}
		let next = list.firstElementChild;
		for (let index = start; index < end; index++) {
			let card = next;
			if (Number(next?.dataset.index) !== index) {
				card = this.createSelectiveCard(entries[index], index);
				list.insertBefore(card, next);
			} else {
				next = next.nextElementSibling;
			}
			if (virtual) card.style.top = index * stride + "px";
		}
	},

	createSelectiveCard(entry, index) {
		const card = document.createElement("div");
		card.dataset.index = index;
		card.className = `selective-item-card ${entry.selected ? "" : "unselected"}`;
		card.id = `sel_card_${index}`;

		const isVideo = entry.type === "video";
		const safeTitle = escapeHtml(entry.title);
		const safeChannel = escapeHtml(entry.channel || "");
		const rawThumb = entry.thumbnail && /^(https?:\/\/|\/\/|\/|\.\/|\.\.\/|data:|blob:)/i.test(entry.thumbnail)
			? entry.thumbnail
			: "../assets/images/thumb.png";
		const safeThumb = escapeHtml(rawThumb);

		card.innerHTML = `
			<div class="selective-item-left">
				<input type="checkbox" class="cb selective-cb" id="sel_cb_${index}" ${entry.selected ? "checked" : ""}>
				<div class="selective-thumb-wrap">
					<img loading="lazy" src="${safeThumb}" alt="thumb" class="selective-thumb" crossorigin="anonymous">
					${entry.durationStr ? `<span class="selective-duration">${entry.durationStr}</span>` : ""}
				</div>
			</div>
			<div class="selective-item-info">
				<div class="selective-item-title" title="${safeTitle}">${entry.index}. ${safeTitle}</div>
				<div class="selective-item-meta">${safeChannel}</div>
				<div class="selective-item-controls">
					<select class="select-compact selective-type-select" id="sel_type_${index}">
						<option value="video" ${isVideo ? "selected" : ""}>Video</option>
						<option value="audio" ${!isVideo ? "selected" : ""}>Audio</option>
					</select>

					<select class="select-compact selective-res-select" id="sel_res_${index}" style="${isVideo ? "" : "display: none;"}">
						<option value="best" ${entry.quality === "best" ? "selected" : ""}>Best</option>
						<option value="4320" ${entry.quality === "4320" ? "selected" : ""}>8K (4320p)</option>
						<option value="2160" ${entry.quality === "2160" ? "selected" : ""}>4K (2160p)</option>
						<option value="1440" ${entry.quality === "1440" ? "selected" : ""}>1440p (2K)</option>
						<option value="1080" ${entry.quality === "1080" ? "selected" : ""}>1080p (FHD)</option>
						<option value="720" ${entry.quality === "720" ? "selected" : ""}>720p (HD)</option>
						<option value="480" ${entry.quality === "480" ? "selected" : ""}>480p</option>
						<option value="360" ${entry.quality === "360" ? "selected" : ""}>360p</option>
						<option value="240" ${entry.quality === "240" ? "selected" : ""}>240p</option>
						<option value="144" ${entry.quality === "144" ? "selected" : ""}>144p</option>
						<option value="worst" ${entry.quality === "worst" ? "selected" : ""}>Worst</option>
					</select>

					<select class="select-compact selective-format-select" id="sel_fmt_${index}" style="${isVideo ? "" : "display: none;"}">
						<option value="auto" ${entry.format === "auto" ? "selected" : ""}>Auto</option>
						<option value="mp4" ${entry.format === "mp4" ? "selected" : ""}>MP4</option>
						<option value="mkv" ${entry.format === "mkv" ? "selected" : ""}>MKV</option>
						<option value="webm" ${entry.format === "webm" ? "selected" : ""}>WebM</option>
						<option value="gif" ${entry.format === "gif" ? "selected" : ""}>GIF</option>
					</select>

					<select class="select-compact selective-audio-ext-select" id="sel_aext_${index}" style="${!isVideo ? "" : "display: none;"}">
						<option value="mp3" ${entry.audioExt === "mp3" ? "selected" : ""}>MP3</option>
						<option value="m4a" ${entry.audioExt === "m4a" ? "selected" : ""}>M4A</option>
						<option value="opus" ${entry.audioExt === "opus" ? "selected" : ""}>OPUS</option>
						<option value="wav" ${entry.audioExt === "wav" ? "selected" : ""}>WAV</option>
						<option value="flac" ${entry.audioExt === "flac" ? "selected" : ""}>FLAC</option>
						<option value="alac" ${entry.audioExt === "alac" ? "selected" : ""}>ALAC</option>
					</select>
				</div>

				<div class="selective-item-status" id="sel_status_${index}" style="display: none;">
					<div class="selective-prog-bar"><div class="selective-prog-fill" id="sel_bar_${index}"></div></div>
					<span class="selective-prog-text" id="sel_txt_${index}"></span>
				</div>
			</div>
		`;

		this.paintSelectiveProgress(card, entry);
		return card;
	},

	paintSelectiveProgress(card, entry) {
		if (!card || !entry.progress) return;
		card.querySelector(".selective-item-status").style.display = "flex";
		card.classList.add("has-progress");
		card.querySelector(".selective-prog-fill").style.width = entry.progress.percent + "%";
		const label = card.querySelector(".selective-prog-text");
		label.textContent = entry.progress.text;
		label.title = entry.progress.text;
		if (entry.status === "error") {
			const button = document.createElement("button");
			button.type = "button";
			button.className = "selective-error-link";
			button.textContent = entry.progress.text;
			button.title = window.i18n.__("errorDetails");
			button.onclick = () => window.app._showErrorModal(entry.title, entry.error);
			label.replaceChildren(button);
		}
	},

	toggleSelectAll() {
		this.selectiveState.allSelected = !this.selectiveState.allSelected;
		this.selectiveState.entries.forEach((entry, index) => {
			entry.selected = this.selectiveState.allSelected;
			const cb = document.getElementById(`sel_cb_${index}`);
			if (cb) cb.checked = entry.selected;

			const card = document.getElementById(`sel_card_${index}`);
			if (card) {
				if (entry.selected) {
					card.classList.remove("unselected");
				} else {
					card.classList.add("unselected");
				}
			}
		});

		this.updateSelectiveStats();
	},

	updateSelectiveStats() {
		const total = this.selectiveState.entries.length;
		const selectedCount = this.selectiveState.entries.filter((e) => e.selected).length;

		if (this.ui.selectiveStatsBadge) {
			const vText = window.i18n ? window.i18n.__("videosCount") : "videos";
			const sText = window.i18n ? window.i18n.__("selectedCount") : "selected";
			this.ui.selectiveStatsBadge.textContent = `${total} ${vText} (${selectedCount} ${sText})`;
		}

		if (this.ui.selectiveDownloadCount) {
			this.ui.selectiveDownloadCount.textContent = selectedCount;
		}

		if (this.ui.selectiveSelectAllBtn) {
			this.selectiveState.allSelected = selectedCount === total && total > 0;
			this.ui.selectiveSelectAllBtn.textContent = this.selectiveState.allSelected
				? (window.i18n ? window.i18n.__("deselectAll") : "Deselect All")
				: (window.i18n ? window.i18n.__("selectAll") : "Select All");
		}
	},

	setBulkType(type) {
		this.selectiveState.bulkPreset.type = type;
		const isVideo = type === "video";
		this.ui.selectiveBulkVideoBtn?.classList.toggle("active", isVideo);
		this.ui.selectiveBulkAudioBtn?.classList.toggle("active", !isVideo);
		if (this.ui.selectiveBulkVideoOptions) this.ui.selectiveBulkVideoOptions.hidden = !isVideo;
		if (this.ui.selectiveBulkAudioOptions) this.ui.selectiveBulkAudioOptions.hidden = isVideo;
	},

	applyBulkSettings() {
		const type = this.selectiveState.bulkPreset.type;
		const quality = this.ui.selectiveBulkResSelect?.value || "1080";
		const format = this.ui.selectiveBulkFormatSelect?.value || "auto";
		const audioExt = this.ui.selectiveBulkAudioExtSelect?.value || "mp3";

		this.selectiveState.entries.forEach((entry, index) => {
			if (!entry.selected) return;

			entry.type = type;
			entry.quality = quality;
			entry.format = format;
			entry.audioExt = audioExt;

			const typeSelect = document.getElementById(`sel_type_${index}`);
			const resSelect = document.getElementById(`sel_res_${index}`);
			const fmtSelect = document.getElementById(`sel_fmt_${index}`);
			const aextSelect = document.getElementById(`sel_aext_${index}`);

			if (typeSelect) typeSelect.value = type;
			if (resSelect) {
				resSelect.value = quality;
				resSelect.style.display = type === "video" ? "inline-block" : "none";
			}
			if (fmtSelect) {
				fmtSelect.value = format;
				fmtSelect.style.display = type === "video" ? "inline-block" : "none";
			}
			if (aextSelect) {
				aextSelect.value = audioExt;
				aextSelect.style.display = type === "audio" ? "inline-block" : "none";
			}
		});
	},

	async startSelectiveDownloads() {
		const selectedEntries = this.selectiveState.entries.filter((e) => e.selected);
		if (selectedEntries.length === 0) {
			this.handleSelectiveError("", "", "noVideosSelected");
			return;
		}

		if (this.selectiveState.isDownloading) return;

		clearError(this.ui.selectiveError);
		this.selectiveState.isDownloading = true;
		this.selectiveState.isCancelled = false;
		this.selectiveState.activeControllers = [];
		const controllers = this.selectiveState.activeControllers;
		const ownsRun = () => controllers === this.selectiveState.activeControllers;

		if (this.ui.selectiveDownloadBtn) this.ui.selectiveDownloadBtn.style.display = "none";
		if (this.ui.selectiveStopBtn) this.ui.selectiveStopBtn.style.display = "inline-flex";
		if (this.ui.selectiveOpenFolderBtn) this.ui.selectiveOpenFolderBtn.style.display = "inline-flex";

		try {
			await this.updateDynamicConfig();
		} catch (error) {
			if (!ownsRun()) return;
			this.stopSelectiveDownloads();
			this.handleSelectiveError(error, "", "errorDownload");
			return;
		}
		if (!ownsRun()) return;

		let safePlaylistTitle = this.selectiveState.title || "Playlist";
		safePlaylistTitle = safePlaylistTitle
			.replaceAll("|", "｜")
			.replaceAll(`"`, `＂`)
			.replaceAll("*", "＊")
			.replaceAll("/", "⧸")
			.replaceAll("\\", "⧹")
			.replaceAll(":", "：")
			.replaceAll("?", "？")
			.replaceAll("<", "＜")
			.replaceAll(">", "＞");

		if (os.platform() === "win32" && safePlaylistTitle.endsWith(".")) {
			safePlaylistTitle = safePlaylistTitle.slice(0, -1) + "#";
		}

		this.state.playlistName = safePlaylistTitle;
		const targetFolder = (this.config.foldernameFormat || "%(playlist_title)s")
			.replaceAll("%(playlist_title)s", safePlaylistTitle);

		const totalSelected = selectedEntries.length;
		this.selectiveState.totalCount = totalSelected;
		this.selectiveState.completedCount = 0;
		let failed = 0;
		this.updateSelectiveOverallProgress(0, totalSelected);
		const updateWait = new AbortController();
		controllers.push(updateWait);
		await window.app.waitForYtDlpUpdate(this.ui.selectiveProgressStatus, updateWait.signal);
		controllers.pop();
		if (!ownsRun()) return;

		for (const [index, entry] of this.selectiveState.entries.entries()) {
			if (!entry.selected) continue;
			if (this.selectiveState.isCancelled) break;

			const list = this.ui.selectiveItemsList;
			const cardId = "sel_card_" + index;
			if (list.offsetWidth && isAutoScrollEnabled() && !getId(cardId) && this.itemStride) {
				const viewport = list.closest(".main-content-wrapper");
				viewport.scrollBy({ top: list.getBoundingClientRect().top + (index + 0.5) * this.itemStride - innerHeight / 2 });
				this.updateVisibleItems();
			}
			scrollItemIntoView(getId(cardId));
			const progress = (percent, text) => {
				entry.progress = { percent, text };
				this.paintSelectiveProgress(getId(cardId), entry);
			};
			entry.status = "downloading";
			progress(0, window.i18n.__("downloading"));

			const abortController = new AbortController();
			controllers.push(abortController);

			let formatArgs = [];
			if (entry.type === "video") {
				const codecFilter = buildCodecFilter();

				if (entry.quality === "best") {
					formatArgs = [
						"-f",
						`bv*${codecFilter}+ba/bv*+ba/best`,
					];
				} else if (entry.quality === "worst") {
					formatArgs = ["-f", "wv+wa/worst"];
				} else {
					formatArgs = [
						"-f",
						`bestvideo[height<=${entry.quality}]${codecFilter}+bestaudio/bestvideo[height<=${entry.quality}]+bestaudio/best[height<=${entry.quality}]/best`,
					];
				}

				if (entry.format === "gif") {
					// GIF is not a valid merge container and has no audio track,
					// so recode only and drop the audio during conversion.
					formatArgs.push("--recode-video", "gif", "--postprocessor-args", "VideoConvertor:-an");
				} else if (entry.format !== "auto") {
					formatArgs.push("--merge-output-format", entry.format, "--recode-video", entry.format);
				}
			} else {
				formatArgs = [
					"-x",
					"--audio-format",
					entry.audioExt || "mp3",
					"--audio-quality",
					entry.audioQuality || "auto",
				];
			}

			const filenameTemplate = (this.config.filenameFormat || "%(playlist_index)s.%(title)s.%(ext)s")
				.replaceAll("%(playlist_index)s", String(entry.index))
				.replaceAll("%(playlist_title)s", safePlaylistTitle);

			const outputPath = path.join(
				this.state.downloadDir,
				targetFolder,
				filenameTemplate,
			);

			const concurrentFragments =
				this.config.concurrentFragments ||
				Number(localStorage.getItem("concurrentFragments")) ||
				1;

			const customArgs = filterPlaylistArgs(parseCustomArgs(this.config.customArgs)).filter(Boolean);
			const args = [
				"--no-playlist",
				"-o",
				outputPath,
				...(concurrentFragments > 1
					? ["--concurrent-fragments", String(concurrentFragments)]
					: []),
				...(this.state.ffmpegPath
					? ["--ffmpeg-location", this.state.ffmpegPath]
					: []),
				...(this.state.jsRuntimePath
					? ["--no-js-runtimes", "--js-runtime", this.state.jsRuntimePath]
					: []),
				...(!this.selectiveState.cookieOverride && this.config.cookie.arg && this.config.cookie.val
					? [this.config.cookie.arg, this.config.cookie.val]
					: []),
				...(this.config.proxy
					? ["--no-check-certificate", "--proxy", this.config.proxy]
					: []),
				...thumbnailArgs(entry.type === "video" ? entry.format : entry.audioExt || "mp3"),
				...customArgs,
				...formatArgs,
				entry.url,
			].filter(Boolean);

			console.log(`Command: ${this.state.ytDlpPath}`, args.join(" "));

			try {
				const run = async (command, recovery = null) => {
					const runner = await this.cookieRunner(this.selectiveState, entry.url);
					return launch(runner, command, recovery);
				};
				const launch = (runner, command, recovery) => new Promise((resolve, reject) => {
					const { proc, finishSingle, attempt } = startMediaDownload(
						runner, command, abortController.signal, recovery?.attempt,
					);
					proc.on("progress", (prog) => {
						if (!ownsRun()) return;
						if (prog.percent) progress(prog.percent, prog.percent === 100
							? window.i18n.__("processing")
							: prog.percent + "% | " + (prog.currentSpeed || "0"));
					});

					let stderr = "";
					proc.ytDlpProcess?.stderr?.on("data", data => {
						stderr = (stderr + data).slice(-16000);
					});
					const done = async error => {
						const retry = await finishSingle(Boolean(error) && ownsRun(), customArgs.length);
						if (retry && ownsRun()) resolve(run(retry, { attempt, error }));
						else if (!error && recovery && !attempt.recovered()) reject(recovery.error);
						else if (error) reject(error);
						else resolve();
					};
					proc.once("error", done);
					proc.once("close", code => done(code === 0 ? null : new Error(stderr || "yt-dlp exited with code " + code)));
				});
				await run(args);
				if (!ownsRun()) return;
				entry.status = "completed";
				this.selectiveState.completedCount++;
				progress(100, window.i18n.__("fileSaved"));
				ipcRenderer.invoke("add-to-history", {
					title: entry.title,
					url: entry.url,
					format: entry.type === "video" ? (entry.format || "mp4") : (entry.audioExt || "mp3"),
					mediaType: entry.type,
					thumbnail: entry.thumbnail,
					duration: entry.duration,
					filePath: this.state.downloadDir,
				}).catch(console.error);
			} catch (error) {
				if (!ownsRun()) {
					if (this.selectiveState.isCancelled) progress(0, window.i18n.__("cancel"));
					return;
				}
				const {title, detail} = explainError(error);
				entry.status = "error";
				failed++;
				entry.error = detail;
				progress(0, title);
			}
			controllers.pop();
			this.updateSelectiveOverallProgress(this.selectiveState.completedCount, totalSelected, failed);
		}

		this.selectiveState.isDownloading = false;
		if (this.ui.selectiveDownloadBtn) this.ui.selectiveDownloadBtn.style.display = "inline-flex";
		if (this.ui.selectiveStopBtn) this.ui.selectiveStopBtn.style.display = "none";

		if (!this.selectiveState.isCancelled && this.selectiveState.completedCount === totalSelected) {
			notifyDownload(window.i18n.__("playlistDownloaded"), "../assets/images/icon.png", () => this.openDownloadsFolder());
		}
	},

	stopSelectiveDownloads() {
		this.selectiveState.isCancelled = true;
		this.selectiveState.isDownloading = false;

		this.selectiveState.activeControllers.forEach((controller) => {
			try {
				controller.abort();
			} catch (_) { }
		});
		this.selectiveState.activeControllers = [];

		if (this.ui.selectiveDownloadBtn) this.ui.selectiveDownloadBtn.style.display = "inline-flex";
		if (this.ui.selectiveStopBtn) this.ui.selectiveStopBtn.style.display = "none";
		this._updateEmptyStateUI();
	},

	handleSelectiveError(error, url = "", fallback = "errorLoad") {
		this.selectiveState.isFetching = false;
		if (this.ui.selectiveLoadingWrapper) this.ui.selectiveLoadingWrapper.style.display = "none";
		showError(this.ui.selectiveError, error, {url, fallback});
		this._updateEmptyStateUI();
	},

	// ==========================================
	// BATCH PLAYLIST MODE IMPLEMENTATION
	// ==========================================

	async startDownload(type) {
		if (this.state.isDownloading) return;

		try {
			this.state.url = this.validateUrl(this.state.url);
		} catch (_) {
			showInputError(this.ui.error, this.state.url);
			this._updateEmptyStateUI();
			return;
		}

		try {
			this.hideOptions();
			await this.updateDynamicConfig();

			this.state.isDownloading = true;
			this.state.isCancelled = false;
			this._updateEmptyStateUI();

			this.state.currentAbortController = new AbortController();
			const customArgs = filterPlaylistArgs(parseCustomArgs(this.config.customArgs)).filter(Boolean);
			const baseArgs = this.buildBaseArgs(type, customArgs);
			let specificArgs = [];

			switch (type) {
				case "video":
					specificArgs = this.getVideoArgs();
					break;
				case "audio":
					specificArgs = this.getAudioArgs();
					break;
				case "thumbnails":
					specificArgs = this.getThumbnailArgs();
					break;
				case "links":
					specificArgs = this.getLinkArgs();
					break;
			}

			const allArgs = [
				...baseArgs,
				...specificArgs,
				this.state.url,
			].filter(Boolean);

			const { signal } = this.state.currentAbortController;
			await window.app.waitForYtDlpUpdate(this.ui.playlistNameDisplay, signal);
			if (signal.aborted) return;
			console.log(`Command: ${this.state.ytDlpPath}`, allArgs.join(" "));
			await this.runBatch(allArgs, type, signal, null, customArgs.length);
		} catch (error) {
			this.showError(error);
		}
	},

	buildBaseArgs(type, customArgs) {
		const format = type === "video" ? this.ui.videoTypeSelect.value
			: type === "audio" ? this.ui.audioTypeSelect.value : null;
		const { start, end } = this.config.playlistRange;
		const outputPath = path.join(
			this.state.downloadDir,
			this.config.foldernameFormat,
			this.config.filenameFormat,
		);
		const concurrentFragments =
			this.config.concurrentFragments ||
			Number(localStorage.getItem("concurrentFragments")) ||
			1;

		return [
			"--yes-playlist",
			"-o",
			outputPath,

			"-I",
			`${start}:${end}`,

			...(concurrentFragments > 1
				? ["--concurrent-fragments", String(concurrentFragments)]
				: []),

			...(this.state.ffmpegPath
				? ["--ffmpeg-location", this.state.ffmpegPath]
				: []),

			...(this.state.jsRuntimePath
				? ["--no-js-runtimes", "--js-runtime", this.state.jsRuntimePath]
				: []),

			...(!this.state.cookieOverride && this.config.cookie.arg && this.config.cookie.val
				? [this.config.cookie.arg, this.config.cookie.val]
				: []),

			...(this.config.proxy
				? ["--no-check-certificate", "--proxy", this.config.proxy]
				: []),

			...thumbnailArgs(format),
			...customArgs,

			"--compat-options",
			"no-youtube-unavailable-videos",
			"--exec",
			`before_dl:echo [Item info]:::%(playlist_index)q:::%(title)q:::%(thumbnail)q:::%(playlist_count)q`,
		];
	},

	getVideoArgs() {
		const quality = this.ui.videoQualitySelect.value;
		const videoType = this.ui.videoTypeSelect.value;
		const codecFilter = buildCodecFilter();
		let formatArgs = [];

		if (quality === "best") {
			formatArgs = [
				"-f",
				`bv*${codecFilter}+ba/bv*+ba/best`,
			];
		} else if (quality === "worst") {
			formatArgs = ["-f", "wv+wa/worst"];
		} else {
			if (videoType === "mp4") {
				formatArgs = [
					"-f",
					`bestvideo[height<=${quality}]${codecFilter}+bestaudio[ext=m4a]/bestvideo[height<=${quality}]+bestaudio[ext=m4a]/best[height<=${quality}]/best`,
					"--merge-output-format",
					"mp4",
					"--recode-video",
					"mp4",
				];
			} else if (videoType === "webm") {
				formatArgs = [
					"-f",
					`bestvideo[height<=${quality}]${codecFilter}+bestaudio[ext=webm]/bestvideo[height<=${quality}]+bestaudio[ext=webm]/best[height<=${quality}]/best`,
					"--merge-output-format",
					"webm",
					"--recode-video",
					"webm",
				];
			} else {
				formatArgs = [
					"-f",
					`bv*[height<=${quality}]${codecFilter}+ba/bv*[height<=${quality}]+ba/best[height<=${quality}]/best`,
				];
			}
		}

		return [
			...formatArgs,
			"--embed-metadata",
			this.ui.subtitlesCheckbox.checked ? "--write-subs" : "",
			this.ui.subtitlesCheckbox.checked ? "--sub-format" : "",
			this.ui.subtitlesCheckbox.checked ? "srt/best" : "",
			this.ui.subtitlesCheckbox.checked ? "--convert-subs" : "",
			this.ui.subtitlesCheckbox.checked ? "srt" : "",
			this.ui.subtitlesCheckbox.checked ? "--sub-langs" : "",
			this.ui.subtitlesCheckbox.checked ? "all" : "",
		].filter(Boolean);
	},

	getAudioArgs() {
		const format = this.ui.audioTypeSelect.value;
		const quality = this.ui.audioQualitySelect.value;
		const isYouTube =
			this.state.url.includes("youtube.com/") ||
			this.state.url.includes("youtu.be/");
		if (isYouTube && format === "m4a" && quality === "auto") {
			return [
				"-f",
				`ba[ext=${format}]/ba`,
				"--embed-metadata",
			];
		}

		return [
			"-x",
			"--audio-format",
			format,
			"--audio-quality",
			quality,
			"--embed-metadata",
		];
	},

	getThumbnailArgs() {
		return [
			"--write-thumbnail",
			"--convert-thumbnails",
			"png",
			"--skip-download",
		];
	},

	getLinkArgs() {
		const linksFilePath = path.join(
			this.state.downloadDir,
			this.config.foldernameFormat,
			"links.txt",
		);
		return [
			"--skip-download",
			"--print-to-file",
			"webpage_url",
			linksFilePath,
		];
	},

	cookieRunner(state, url) {
		return browserRunner(this.state.ytDlpWrap, url, state.cookieOverride || localStorage.getItem("cookieSource"));
	},

	async runBatch(args, type, signal, recovery = null, customArgCount = 0) {
		const runner = await this.cookieRunner(this.state, this.state.url);
		const rowsByIndex = recovery?.rowsByIndex ?? new Map();
		const { proc: process, finish, attempt } = startMediaDownload(runner, args, signal, recovery?.attempt);
		this.state.currentDownloadProcess = process;
		let count = recovery?.count ?? 0;
		this.state.currentLocalCount = recovery ? rowsByIndex.values().next().value : 0;

		const ownsBatch = () => !signal.aborted && this.state.currentDownloadProcess === process;
		process.on("ytDlpEvent", (_eventType, eventData) => {
			if (!ownsBatch()) return;
			const playlistTxt = "Downloading playlist: ";
			if (eventData.includes(playlistTxt)) {
				this.state.playlistName = eventData
					.split(playlistTxt)[1]
					.trim();

				this.state.playlistName = this.state.playlistName
					.replaceAll("|", "｜")
					.replaceAll(`"`, `＂`)
					.replaceAll("*", "＊")
					.replaceAll("/", "⧸")
					.replaceAll("\\", "⧹")
					.replaceAll(":", "：")
					.replaceAll("?", "？");

				if (
					os.platform() === "win32" &&
					this.state.playlistName.endsWith(".")
				) {
					this.state.playlistName =
						this.state.playlistName.slice(0, -1) + "#";
				}

				if (this.ui.playlistNameDisplay) {
					const dlText = window.i18n
						? window.i18n.__("downloadingPlaylist")
						: "Downloading playlist:";
					this.ui.playlistNameDisplay.textContent = `${dlText} ${this.state.playlistName}`;
				}
			}

			if (eventData.includes("[Item info]")) {
				const eventItems = eventData.split(":::");
				if (recovery) {
					// Playlist indices can be sparse or start after the first item.
					const row = rowsByIndex.get(eventItems[1]);
					if (row === undefined) return;
					this.state.currentLocalCount = row;
					return;
				}
				const videoInfo = {
					index: "",
					title: "",
					thumbnail: "",
				};

				try {
					videoInfo.index = eventItems[1];
					videoInfo.title = eventItems[2];

					if (
						typeof videoInfo.title === "string" &&
						((videoInfo.title.startsWith('"') && videoInfo.title.endsWith('"')) ||
							(videoInfo.title.startsWith("'") && videoInfo.title.endsWith("'"))) &&
						videoInfo.title.length >= 2
					) {
						videoInfo.title = videoInfo.title.slice(1, -1);
					}

					videoInfo.thumbnail = eventItems[3];

					const playlistCountStr = eventItems[4];
					const countFromYt = Number(playlistCountStr);
					const start = Number(this.config.playlistRange.start) || 1;
					const end = this.config.playlistRange.end ? Number(this.config.playlistRange.end) : null;

					if (countFromYt && !isNaN(countFromYt) && countFromYt > 0) {
						if (end !== null && !isNaN(end) && end >= start) {
							const effectiveEnd = Math.min(end, countFromYt);
							this.state.totalPlaylistCount = Math.max(1, effectiveEnd - start + 1);
						} else {
							this.state.totalPlaylistCount = Math.max(1, countFromYt - start + 1);
						}
					} else if (!this.state.totalPlaylistCount && end !== null && !isNaN(end) && end >= start) {
						this.state.totalPlaylistCount = Math.max(1, end - start + 1);
					}
				} catch (error) { }

				count++;
				rowsByIndex.set(videoInfo.index, count);
				this.state.originalCount++;
				this.state.currentLocalCount = count;
				this.state.completedPlaylistCount = Math.max(0, count - 1);
				this.updateBatchOverallProgress(this.state.completedPlaylistCount, this.state.totalPlaylistCount);
				this.updatePlaylistUI(videoInfo, count, type);
			}
		});

		process.on("progress", (progress) => {
			if (!ownsBatch()) return;
			const progressElement = getId(`p${this.state.currentLocalCount}`);
			const barElement = getId(`bar${this.state.currentLocalCount}`);

			if (barElement && progress.percent) {
				barElement.style.width = `${progress.percent}%`;
			}

			if (!progressElement) return;

			if (progress.percent === 100) {
				const procText = window.i18n
					? window.i18n.__("processing")
					: "Processing";
				progressElement.textContent = `${procText}...`;
			} else if (progress.percent) {
				const progText = window.i18n
					? window.i18n.__("progress")
					: "Progress";
				const speedText = window.i18n
					? window.i18n.__("speed")
					: "Speed";
				progressElement.textContent = `${progText} ${progress.percent
					}% | ${speedText} ${progress.currentSpeed || "0"
					}`;
			}
		});

		let stderr = "";
		process.ytDlpProcess?.stderr?.on("data", data => {
			stderr = (stderr + data).slice(-16000);
		});
		const creditRecoveredRows = () => {
			const unfinished = new Map();
			for (const [index, row] of rowsByIndex) {
				if (attempt.recovered([index])) {
					this.completeBatchRow(row);
					this.state.completedPlaylistCount++;
				} else {
					unfinished.set(index, row);
				}
			}
			return unfinished;
		};
		const onAbort = () => {
			if (this.state.currentDownloadProcess !== process) return;
			const unfinished = creditRecoveredRows();
			this.setBatchRetryStatus(unfinished, "cancel");
			for (const group of recovery.groups) this.setBatchRetryStatus(group.rowsByIndex, "cancel");
			if (![...unfinished.values()].includes(this.state.currentLocalCount)) {
				this.state.currentLocalCount = unfinished.values().next().value ?? 0;
			}
			this.updateBatchOverallProgress(this.state.completedPlaylistCount, this.state.totalPlaylistCount);
		};
		if (recovery) signal.addEventListener("abort", onAbort, { once: true });
		const done = async error => {
			if (!signal.aborted) signal.removeEventListener("abort", onAbort);
			const active = this.state.isDownloading && this.state.currentDownloadProcess === process;
			const retry = finish(Boolean(error) && active, { batch: true, customArgCount });
			if (!active || signal.aborted) return;
			if (retry) {
				const groups = [];
				const failures = [];
				const failedRows = new Set();
				for (const command of [retry, ...attempt.remainingRetries()]) {
					const retryRows = new Map();
					const indices = command[command.indexOf("-I") + 1].split(",");
					for (const index of indices) {
						const row = rowsByIndex.get(index);
						if (!row) continue;
						retryRows.set(index, row);
						failedRows.add(row);
					}
					// Later items may have already marked these rows as saved.
					this.setBatchRetryStatus(retryRows, "statusError");
					if (retryRows.size === indices.length) groups.push({ command, rowsByIndex: retryRows });
					else failures.push(error);
				}
				this.state.completedPlaylistCount = count - failedRows.size;
				if (!failedRows.has(count)) this.completeBatchRow(count);
				// Configured break filters would be ORed with our identity checks.
				if (groups.length) {
					this.state.currentLocalCount = groups[0].rowsByIndex.values().next().value;
					const cancelPending = () => {
						if (this.state.currentDownloadProcess !== process) return;
						for (const group of groups) this.setBatchRetryStatus(group.rowsByIndex, "cancel");
					};
					signal.addEventListener("abort", cancelPending, { once: true });
					const safe = await this.state.ytDlpWrap.canUseBreakMatchFilters(args, bridgeAbortSignal(signal));
					signal.removeEventListener("abort", cancelPending);
					if (!ownsBatch()) return;
					if (!safe) return this.showError(error);
				}
				recovery = { groups, count, attempt, error, failures };
			} else if (recovery) {
				const unfinished = creditRecoveredRows();
				if (error || unfinished.size) recovery.failures.push(error || recovery.error);
				this.setBatchRetryStatus(unfinished, "statusError");
			} else {
				return error ? this.showError(error) : this.finishDownload(count);
			}

			this.updateBatchOverallProgress(this.state.completedPlaylistCount, this.state.totalPlaylistCount);
			while (recovery.groups.length && !signal.aborted) {
				const group = recovery.groups.shift();
				this.setBatchRetryStatus(group.rowsByIndex, "processing");
				try {
					await this.runBatch(group.command, type, signal, { ...recovery, rowsByIndex: group.rowsByIndex });
					return;
				} catch (err) {
					recovery.failures.push(err);
					this.setBatchRetryStatus(group.rowsByIndex, "statusError");
				}
			}
			if (signal.aborted) return;
			if (recovery.failures.length) {
				this.showError(recovery.failures.map(err => err.message || String(err)).join("\n"));
			} else {
				this.finishDownload(count);
			}
		};
		process.once("error", done);
		process.once("close", code => done(code === 0 ? null : stderr || "yt-dlp exited with code " + code));
	},

	stopDownload() {
		this.state.isCancelled = true;
		if (this.state.currentAbortController) {
			try {
				this.state.currentAbortController.abort();
			} catch (e) {
				console.error("Failed to abort controller:", e);
			}
		}
		this.handleCancellation(this.state.currentLocalCount || 0);
	},

	handleCancellation(count) {
		this.state.isDownloading = false;
		this.state.currentDownloadProcess = null;
		if (this.ui.stopDownloadBtn) this.ui.stopDownloadBtn.style.display = "none";
		if (this.ui.pasteLinkBtn) this.ui.pasteLinkBtn.style.display = "inline-block";
		const targetCount = count !== undefined ? count : (this.state.currentLocalCount || 0);
		const lastProgress = getId(`p${targetCount}`);
		const lastBar = getId(`bar${targetCount}`);
		if (lastProgress) {
			lastProgress.textContent = window.i18n ? window.i18n.__("cancel") : "Cancelled";
		}
		if (lastBar) {
			lastBar.classList.add("cancelled");
		}
		if (this.ui.playlistBatchProgressStatus && this.state.totalPlaylistCount) {
			const completedLabel = window.i18n ? window.i18n.__("completed") : "Completed";
			const cancelLabel = window.i18n ? window.i18n.__("cancel") : "Cancelled";
			this.ui.playlistBatchProgressStatus.textContent = `${this.state.completedPlaylistCount || 0} / ${this.state.totalPlaylistCount} ${completedLabel} (${cancelLabel})`;
		}
		this._updateEmptyStateUI();
	},

	updateBatchOverallProgress(completed, total) {
		if (!this.ui.playlistBatchProgressCard) return;
		this.ui.playlistBatchProgressCard.style.display = "flex";
		const percent = total > 0 ? Math.min(100, Math.round((completed / total) * 100)) : 0;
		if (this.ui.playlistBatchProgressFill) {
			this.ui.playlistBatchProgressFill.style.width = `${percent}%`;
		}
		if (this.ui.playlistBatchProgressStatus) {
			const completedLabel = window.i18n ? window.i18n.__("completed") : "Completed";
			this.ui.playlistBatchProgressStatus.textContent = total > 0
				? `${completed} / ${total} ${completedLabel} (${percent}%)`
				: `${completed} ${completedLabel}`;
		}
	},

	updateSelectiveOverallProgress(completed, total, failed = 0) {
		if (!this.ui.selectiveOverallProgressCard) return;
		this.ui.selectiveOverallProgressCard.style.display = "flex";
		const percent = total > 0 ? Math.min(100, Math.round(((completed + failed) / total) * 100)) : 0;
		if (this.ui.selectiveProgressFill) {
			this.ui.selectiveProgressFill.style.width = `${percent}%`;
		}
		if (this.ui.selectiveProgressStatus) {
			const counts = failed
				? `${window.i18n.__("completed")}: ${completed} · ${window.i18n.__("statusError")}: ${failed}`
				: `${completed} / ${total} ${window.i18n.__("completed")}`;
			this.ui.selectiveProgressStatus.textContent = `${counts} (${percent}%)`;
		}
	},

	async pasteLink() {
		if (this.state.isDownloading) return;
		this.loadPlaylistUrl(await clipboard.readText());
	},

	setBatchRetryStatus(rows, status) {
		for (const row of rows.values()) {
			const bar = getId(`bar${row}`);
			bar?.classList.remove("completed");
			bar?.classList.toggle("cancelled", status === "cancel");
			const progress = getId(`p${row}`);
			if (progress) progress.textContent = window.i18n.__(status);
		}
	},

	completeBatchRow(row) {
		if (!row) return;
		const progress = getId(`p${row}`);
		const bar = getId(`bar${row}`);
		if (progress) progress.textContent = window.i18n ? window.i18n.__("fileSaved") : "Completed";
		if (bar) {
			bar.style.width = "100%";
			bar.classList.add("completed");
		}
	},

	updatePlaylistUI(videoInfo, count, type) {
		let itemTypeLabel = "";
		switch (type) {
			case "thumbnails":
				itemTypeLabel = window.i18n ? window.i18n.__("thumbnail") : "Thumbnail";
				break;
			case "links":
				itemTypeLabel = window.i18n ? window.i18n.__("link") : "Link";
				break;
			case "audio":
				itemTypeLabel = window.i18n ? window.i18n.__("audio") : "Audio";
				break;
			default:
				itemTypeLabel = window.i18n ? window.i18n.__("video") : "Video";
		}

		const itemTitle = `${itemTypeLabel} ${this.state.originalCount}`;

		this.completeBatchRow(count - 1);

		const thumbnailUrl =
			typeof videoInfo.thumbnail === "string"
				? videoInfo.thumbnail.trim()
				: "";
		const safeThumbnail =
			thumbnailUrl &&
				/^(https?:\/\/|\/\/|\/|\.\/|\.\.\/|data:|blob:)/i.test(thumbnailUrl)
				? escapeHtml(thumbnailUrl)
				: "../assets/images/thumb.png";
		const safeAlt = escapeHtml(videoInfo.title || "thumbnail");
		const itemIndex = escapeHtml(videoInfo.index ?? this.state.originalCount);
		const rawTitle = videoInfo.title
			? `${videoInfo.index ?? this.state.originalCount}. ${videoInfo.title}`
			: itemTitle;
		const safeTitleText = escapeHtml(rawTitle);
		const safeTypeLabel = escapeHtml(itemTypeLabel);

		const itemElement = document.createElement("div");
		itemElement.className = "item playlist-item-card";
		itemElement.id = `item-${count}`;

		itemElement.innerHTML = `
			<div class="itemIconBox playlist-thumb-container">
				<img loading="lazy" src="${safeThumbnail}" alt="${safeAlt}" class="itemIcon playlist-item-thumb" crossorigin="anonymous">
				<span class="playlist-type-badge">${safeTypeLabel}</span>
			</div>
			<div class="itemBody playlist-item-body">
				<div class="playlist-item-top-row">
					<div class="itemTitle playlist-item-title" title="${safeTitleText}">${safeTitleText}</div>
					<span class="playlist-index-pill">#${itemIndex}</span>
				</div>
				<div class="playlist-progress-wrapper">
					<div class="custom-progress playlist-progress-track">
						<div class="custom-progress-fill playlist-progress-fill" id="bar${count}"></div>
					</div>
					<div class="playlist-progress-meta">
						<p class="itemProgress playlist-progress-text" id="p${count}">${window.i18n ? escapeHtml(window.i18n.__("downloading")) : "Downloading..."}</p>
					</div>
				</div>
			</div>
		`;

		this.ui.downloadList.appendChild(itemElement);
		scrollItemIntoView(itemElement);
	},

	async updateDynamicConfig() {
		this.config.customArgs =
			localStorage.getItem("customYtDlpArgs") || "";

		// Naming formats from localStorage
		this.config.foldernameFormat =
			localStorage.getItem("foldernameFormat") || "%(playlist_title)s";
		this.config.filenameFormat =
			localStorage.getItem("filenameFormat") ||
			"%(playlist_index)s.%(title)s.%(ext)s";

		// Proxy, cookies, config file
		const proxyMode =
			localStorage.getItem("proxyMode") ||
			(localStorage.getItem("proxy") ? "custom" : "system");

		if (proxyMode === "custom") {
			this.config.proxy = localStorage.getItem("proxy") || "";
		} else if (proxyMode === "system") {
			this.config.proxy = "";
			try {
				const proxy = await ipcRenderer.invoke("get-system-proxy");
				if (proxy) {
					this.config.proxy = proxy;
				}
			} catch (err) {
				console.error("Failed to get system proxy:", err);
			}
		} else {
			this.config.proxy = "";
		}

		const cookieSource =
			localStorage.getItem("cookieSource") ||
			(localStorage.getItem("browser") ? "browser" : "none");
		if (
			cookieSource === "browser" &&
			localStorage.getItem("browser")
		) {
			this.config.cookie.arg = "--cookies-from-browser";
			this.config.cookie.val = localStorage.getItem("browser");
		} else {
			this.config.cookie.arg = "";
			this.config.cookie.val = "";
		}

		// Playlist range from UI inputs
		this.config.playlistRange.start =
			Number(this.ui.playlistIndexInput?.value) || 1;
		this.config.playlistRange.end = this.ui.playlistEndInput?.value || "";
		this.state.originalCount =
			this.config.playlistRange.start > 1
				? this.config.playlistRange.start - 1
				: 0;

		const start = this.config.playlistRange.start;
		const end = this.config.playlistRange.end ? Number(this.config.playlistRange.end) : null;
		if (end !== null && !isNaN(end) && end >= start) {
			this.state.totalPlaylistCount = end - start + 1;
		} else {
			this.state.totalPlaylistCount = 0;
		}

		// Reset playlist name for new download
		this.state.playlistName = "";
	},

	hideOptions(justHide = false) {
		if (this.ui.optionsContainer) {
			this.ui.optionsContainer.style.display = "none";
			this.ui.optionsContainer.classList.remove("fade-in");
		}
		if (this.ui.downloadList) this.ui.downloadList.innerHTML = "";
		if (this.ui.playlistBatchProgressCard) {
			this.ui.playlistBatchProgressCard.style.display = "none";
		}
		if (this.ui.playlistBatchProgressFill) {
			this.ui.playlistBatchProgressFill.style.width = "0%";
		}
		this.state.totalPlaylistCount = 0;
		this.state.completedPlaylistCount = 0;
		clearError(this.ui.error);
		if (this.ui.stopDownloadBtn) this.ui.stopDownloadBtn.style.display = "none";

		if (!justHide) {
			if (this.ui.playlistNameDisplay) {
				const procText = window.i18n
					? window.i18n.__("processing")
					: "Processing";
				this.ui.playlistNameDisplay.textContent = `${procText}...`;
			}
			if (this.ui.pasteLinkBtn) this.ui.pasteLinkBtn.style.display = "none";
			if (this.ui.openDownloadsBtn) this.ui.openDownloadsBtn.style.display = "inline-block";
			if (this.ui.stopDownloadBtn) this.ui.stopDownloadBtn.style.display = "inline-block";
		}
		this._updateEmptyStateUI();
	},

	finishDownload(count) {
		this.state.currentDownloadProcess = null;
		if (this.state.isCancelled) {
			this.handleCancellation(count);
			return;
		}
		if (!this.state.isDownloading) return;
		this.state.isDownloading = false;
		if (this.ui.stopDownloadBtn) this.ui.stopDownloadBtn.style.display = "none";

		this.state.completedPlaylistCount = count;
		this.updateBatchOverallProgress(count, this.state.totalPlaylistCount || count);

		const lastProgress = getId(`p${count}`);
		if (lastProgress) {
			lastProgress.textContent = window.i18n
				? window.i18n.__("fileSaved")
				: "Completed";
		}
		if (this.ui.pasteLinkBtn) this.ui.pasteLinkBtn.style.display = "inline-block";
		if (this.ui.openDownloadsBtn) this.ui.openDownloadsBtn.style.display = "inline-block";

		notifyDownload(window.i18n.__("playlistDownloaded"), "../assets/images/icon.png", () => this.openDownloadsFolder());
		this._updateEmptyStateUI();
	},

	showError(error, fallback = "errorDownload") {
		this.state.currentDownloadProcess = null;
		if (
			this.state.isCancelled ||
			error?.name === "AbortError" ||
			error?.message?.includes("AbortError")
		) {
			this.handleCancellation(this.state.currentLocalCount || 0);
			return;
		}
		this.state.isDownloading = false;
		if (this.ui.stopDownloadBtn) this.ui.stopDownloadBtn.style.display = "none";

		console.error("Download Error:", error?.toString?.() || error);
		if (this.ui.pasteLinkBtn) this.ui.pasteLinkBtn.style.display = "inline-block";
		if (this.ui.openDownloadsBtn) this.ui.openDownloadsBtn.style.display = "none";
		if (this.ui.optionsContainer) this.ui.optionsContainer.style.display = "block";
		if (this.ui.playlistNameDisplay) this.ui.playlistNameDisplay.textContent = "";
		showError(this.ui.error, error, {url: this.state.url, fallback});
		this._updateEmptyStateUI();
	},

	openDownloadsFolder() {
		const openPath =
			this.state.playlistName &&
				fs.existsSync(
					path.join(this.state.downloadDir, this.state.playlistName),
				)
				? path.join(this.state.downloadDir, this.state.playlistName)
				: this.state.downloadDir;

		ipcRenderer.invoke("open-folder", openPath).then((result) => {
			if (result && !result.success) {
				ipcRenderer.invoke("open-folder", this.state.downloadDir);
			}
		});
	},

	toggleDownloadType(type) {
		const isVideo = type === "video";
		this.ui.videoToggle?.classList.toggle("active", isVideo);
		this.ui.audioToggle?.classList.toggle("active", !isVideo);
		if (this.ui.videoBox) this.ui.videoBox.hidden = !isVideo;
		if (this.ui.audioBox) this.ui.audioBox.hidden = isVideo;
	},

	updateVideoTypeVisibility() {
		const value = this.ui.videoQualitySelect?.value;
		const show = !["best", "worst"].includes(value);
		if (this.ui.typeSelectBox) {
			this.ui.typeSelectBox.style.display = show ? "flex" : "none";
		}
	},

	toggleAdvancedMenu() {
		if (!this.ui.advancedMenu) return;
		const isHidden =
			this.ui.advancedMenu.style.display === "none" ||
			this.ui.advancedMenu.style.display === "" ||
			!this.ui.advancedMenu.classList.contains("open");

		if (isHidden) {
			this.ui.advancedMenu.style.display = "block";
			void this.ui.advancedMenu.offsetHeight;
			this.ui.advancedMenu.classList.add("open");
			this.ui.advancedToggle?.classList.add("open");
		} else {
			this.ui.advancedMenu.classList.remove("open");
			this.ui.advancedToggle?.classList.remove("open");
			setTimeout(() => {
				if (!this.ui.advancedMenu.classList.contains("open")) {
					this.ui.advancedMenu.style.display = "none";
				}
			}, 250);
		}
	},

	closeMenu() {
		if (this.ui.menuIcon) this.ui.menuIcon.style.transform = "rotate(0deg)";
		if (this.ui.menu) this.ui.menu.style.opacity = "0";
		setTimeout(() => {
			if (this.ui.menu) this.ui.menu.style.display = "none";
		}, 300);
	},

	navigate(type, page) {
		this.closeMenu();
		const viewMap = {
			"/index.html": "view-home",
			"/search.html": "view-search",
			"/playlist.html": "view-playlist",
			"/compressor.html": "view-compressor",
			"/history.html": "view-history",
			"/preferences.html": "view-preferences",
			"/about.html": "view-about",
		};
		if (viewMap[page] && typeof window.switchView === "function") {
			window.switchView(viewMap[page]);
			return;
		}
		const event = type === "page" ? "load-page" : "load-win";
		ipcRenderer.send(event, path.join(__dirname, page));
	},

	validateUrl(rawUrl) {
		const input = String(rawUrl ?? "").trim();

		let parsed;
		try {
			parsed = new URL(input);
		} catch {
			throw new Error("invalidUrl");
		}

		return parsed.toString();
	},

	loadPlaylistUrl(rawUrl, source = null) {
		if (!this.ui.linkDisplay && !this.ui.selectiveContent) {
			this.initUI();
		}
		if (this.state.currentMode === "selective") {
			if (this.selectiveState.isFetching || this.selectiveState.isDownloading) return;
			return this.fetchSelectivePlaylist(rawUrl, source);
		}
		if (this.state.isDownloading) return;
		try {
			this.state.cookieOverride = source;
			this.state.url = this.validateUrl(rawUrl);
		} catch {
			this.state.url = "";
			this.ui.optionsContainer.style.display = "none";
			showInputError(this.ui.error, rawUrl);
			this._updateEmptyStateUI();
			return;
		}
		this.ui.linkDisplay.textContent = ` ${this.state.url}`;
		this.ui.optionsContainer.style.display = "block";
		this.ui.optionsContainer.classList.remove("fade-out");
		this.ui.optionsContainer.classList.add("fade-in");
		clearError(this.ui.error);
		this._updateEmptyStateUI();
	},
};

window.playlistDownloader = playlistDownloader;
