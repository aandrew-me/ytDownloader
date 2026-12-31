import { importsReady, readImports, saveImports } from "./browser.js";
import { getId, showPopup, escapeHtml, getYtDlpVersion, findSystemYtDlp, selectCustomYtDlp } from "./utils.js";

const {
	ipcRenderer,
	shell,
	accessSync,
	constants,
	fs,
	join,
	homedir,
	platform,
	exec,
	env,
	__dirname,
	windowsStore,
} = window.electronAPI;

function initPreferencesUI(syncTemplateTarget) {
	const scrollPane = getId("view-preferences").closest(".main-content-wrapper");
	const tabButtons = document.querySelectorAll(".tab-btn");
	const tabContents = document.querySelectorAll(".tab-content");

	tabButtons.forEach((button) => {
		button.addEventListener("click", () => {
			tabButtons.forEach((btn) => btn.classList.remove("active"));
			tabContents.forEach((content) => content.classList.remove("active"));

			button.classList.add("active");
			scrollPane.scrollTop = 0;
			const targetTab = getId(`${button.dataset.tab}Tab`);
			if (targetTab) targetTab.classList.add("active");
			if (button.dataset.tab === "dependencies") initDependenciesTab();
		});
	});

	const searchInput = getId("settingsSearch");
	if (searchInput) {
		const emptyState = getId("settingsEmpty");
		function clearSearch() {
			searchInput.value = "";
			searchInput.dispatchEvent(new Event("input", { bubbles: true }));
			searchInput.focus();
		}
		getId("settingsSearchReset").addEventListener("click", clearSearch);
		getId("clearSettingsSearch").addEventListener("click", clearSearch);
		searchInput.addEventListener("input", () => {
			scrollPane.scrollTop = 0;
			const term = searchInput.value.trim();
			const query = term.toLowerCase();
			let hasMatches = false;
			const tabContainer = document.querySelector(".tab-container");
			const tabContents = document.querySelectorAll(".tab-content");
			const structuralSections = document.querySelectorAll(".settings-section, .dep-card");

			if (query.length > 0) {
				tabContainer.classList.add("search-active");
				tabContents.forEach((content) =>
					content.classList.add("search-override"),
				);

				structuralSections.forEach((section) => {
					const headerEl = section.querySelector(
						"#outputTemplateTxt, .title-box, .dep-title",
					);
					const headerMatches =
						headerEl && headerEl.textContent.toLowerCase().includes(query);

					const searchableItems = section.querySelectorAll(
						".prefBox, .outputTemplateItem, .ytdlpInfoItem, #ytDlpArgBox, .dep-segmented-group, .dep-options-container, .dep-sub-details, .dep-card-footer",
					);
					let visibleChildrenCount = 0;

					if (searchableItems.length > 0) {
						searchableItems.forEach((item) => {
							if (headerMatches) {
								item.classList.remove("item-hidden");
								visibleChildrenCount++;
							} else {
								const innerTextData = item.textContent.toLowerCase();
								const interactiveInputs = item.querySelectorAll(
									"input, select, textarea",
								);
								let inputPlaceholdersText = "";
								interactiveInputs.forEach(
									(i) =>
										(inputPlaceholdersText +=
											(i.placeholder || "") + " " + (i.value || "")),
								);

								const totalHaystack =
									innerTextData +
									" " +
									inputPlaceholdersText.toLowerCase();

								if (totalHaystack.includes(query)) {
									item.classList.remove("item-hidden");
									visibleChildrenCount++;
								} else {
									item.classList.add("item-hidden");
								}
							}
						});
					} else {
						// Fallback if section has no searchable child items directly
						const sectionText = section.textContent.toLowerCase();
						if (headerMatches || sectionText.includes(query)) {
							visibleChildrenCount = 1;
						}
					}

					if (visibleChildrenCount > 0 || headerMatches) {
						hasMatches = true;
						if (section.matches(".dep-card")) initDependenciesTab();
						section.classList.remove("item-hidden");
					} else {
						section.classList.add("item-hidden");
					}
				});
			} else {
				tabContainer.classList.remove("search-active");
				tabContents.forEach((content) =>
					content.classList.remove("search-override"),
				);

				document
					.querySelectorAll(
						".prefBox, .outputTemplateItem, .ytdlpInfoItem, #ytDlpArgBox, .settings-section, .dep-card, .dep-segmented-group, .dep-options-container, .dep-sub-details, .dep-card-footer",
					)
					.forEach((item) => item.classList.remove("item-hidden"));
			}
			emptyState.hidden = !term || hasMatches;
			if (!emptyState.hidden) {
				getId("settingsEmptyHint").textContent = window.i18n.__("settingsEmptyHint")
					.replace("{query}", () => term);
			}
			syncTemplateTarget();
		});
	}
}

function initPreferences() {
	initPreferencesUI(syncTemplateTarget);
	let downloadPath =
		localStorage.getItem("downloadPath") || (homedir ? join(homedir(), "Downloads") : "");
	const updateAllPathDisplays = (pathVal) => {
		document.querySelectorAll("#path, #pathPref, #pathPlaylist").forEach((el) => {
			el.textContent = pathVal;
		});
	};
	updateAllPathDisplays(downloadPath);

	getId("back")?.addEventListener("click", async () => {
		await flushCookieSave();
		ipcRenderer.send("close-secondary");
	});

	(getId("selectLocationPref") || getId("selectLocation"))?.addEventListener("click", () => {
		ipcRenderer.send("select-location-secondary", "");
	});

	// Localization Setup
	const langSelectEl = getId("selectLanguage") || getId("select");
	const activeLang = localStorage.getItem("locale");
	if (activeLang && langSelectEl) {
		langSelectEl.value = activeLang.startsWith("en") ? "en" : activeLang;
	}

	if (langSelectEl) {
		let currentLocale = localStorage.getItem("locale");
		const updateLang = async (e) => {
			const chosenLang = e?.target?.value || langSelectEl.value;
			if (!chosenLang || chosenLang === currentLocale) return;
			currentLocale = chosenLang;

			const isRTL =
				chosenLang === "fa" ||
				chosenLang === "ar" ||
				chosenLang === "fa-IR" ||
				chosenLang === "ar-SA";
			localStorage.setItem("rightToLeft", isRTL ? "true" : "false");
			localStorage.setItem("locale", chosenLang);

			if (window.i18n && typeof window.i18n.setLocale === "function") {
				await window.i18n.setLocale(chosenLang);
			}
		};
		langSelectEl.addEventListener("change", updateLang);
		langSelectEl.addEventListener("input", updateLang);

		if (typeof SlimSelect !== "undefined" && !langSelectEl.slim) {
			Array.from(langSelectEl.options).forEach((opt) => {
				if (!opt.id) opt.id = opt.value;
			});
			langSelectEl.slim = new SlimSelect({
				select: langSelectEl,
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
										langSelectEl.slim.close();
									},
									{once: true},
								);
							});
					},
				},
			});
		}
	}

	// Cookie Source & Netscape Cookies Setup
	const savedCookieSource =
		localStorage.getItem("cookieSource") ||
		(localStorage.getItem("browser") ? "browser" : "none");
	const cookieSourceSelect = getId("cookieSource");
	const browserSelectBox = getId("browserSelectBox");
	const netscapeCookiesBox = getId("netscapeCookiesBox");
	const flatpakEl = getId("flatpakTxt");

	if (flatpakEl && env && env.FLATPAK_ID) {
		flatpakEl.addEventListener("click", () => {
			shell.openExternal(
				"https://flathub.org/apps/com.github.tchx84.Flatseal",
			);
		});
	}

	function extractDomainsFromNetscape(text) {
		if (!text) return [];
		const lines = text.split("\n");
		const domains = new Set();
		for (let line of lines) {
			line = line.trim();
			if (!line) continue;
			if (line.startsWith("#HttpOnly_")) {
				line = line.replace("#HttpOnly_", "");
			} else if (line.startsWith("#")) {
				continue;
			}
			const parts = line.split(/\s+/);
			if (parts.length >= 7) {
				let domain = parts[0].trim();
				if (domain.startsWith(".")) domain = domain.substring(1);
				if (domain) domains.add(domain);
			}
		}
		return Array.from(domains);
	}

	let cookieBlocks = [];
	let deletingCookies = false;

	function showStorageError(failed) {
		getId("cookieStorageError").hidden = !failed;
		getId("cookieEncrypted").hidden = failed;
	}

	let loaded = false;
	async function loadCookieBlocks() {
		if (loaded) return;
		loaded = true;
		getId("addCookieBlockBtn").disabled = true;
		try {
			showStorageError(await importsReady);
			const items = await readImports();
			cookieBlocks = (items.length ? items : [""]).map(content => ({ content }));
			renderCookieBlocks();
			updateDeleteButton();
			getId("addCookieBlockBtn").disabled = false;
		} catch {
			showStorageError(true);
		}
	}

	let cookieSaveTimer;
	function flushCookieSave() {
		if (cookieSaveTimer !== undefined) return saveCookieBlocks();
	}

	getId("view-preferences").addEventListener("view-hidden", flushCookieSave);
	document.addEventListener("visibilitychange", flushCookieSave);
	window.addEventListener("pagehide", flushCookieSave);

	async function saveCookieBlocks() {
		clearTimeout(cookieSaveTimer);
		cookieSaveTimer = undefined;
		updateDeleteButton();
		try {
			showStorageError(await saveImports(cookieBlocks.map(block => block.content)));
		} catch {
			showStorageError(true);
		}
	}

	function renderCookieBlocks() {
		const container = getId("cookieBlocksContainer");
		if (!container) return;
		container.innerHTML = "";

		cookieBlocks.forEach((block, index) => {
			const domains = extractDomainsFromNetscape(block.content);
			const card = document.createElement("div");
			card.className = "cookie-block-card";

			const header = document.createElement("div");
			header.className = "cookie-block-header";

			const badge = document.createElement("span");
			badge.className = "cookie-domain-badge";
			const getNoDomainText = () =>
				window.i18n && window.i18n.loadedLanguage && window.i18n.loadedLanguage.noDomainDetected
					? window.i18n.__("noDomainDetected")
					: "No domain detected";
			if (domains.length > 0) {
				badge.textContent = `🌐 ${domains.join(", ")}`;
				badge.removeAttribute("data-translate");
			} else {
				badge.setAttribute("data-translate", "noDomainDetected");
				badge.textContent = getNoDomainText();
			}

			const removeBtn = document.createElement("button");
			removeBtn.className = "btn redBtn sm";
			removeBtn.setAttribute("data-translate", "remove");
			const removeText =
				window.i18n && window.i18n.loadedLanguage && window.i18n.loadedLanguage.remove
					? window.i18n.__("remove")
					: "Remove";
			removeBtn.textContent = removeText;
			removeBtn.addEventListener("click", () => {
				if (deletingCookies) return;
				cookieBlocks.splice(index, 1);
				if (cookieBlocks.length === 0) {
					cookieBlocks.push({ content: "" });
				}
				saveCookieBlocks();
				renderCookieBlocks();
			});

			header.appendChild(badge);
			header.appendChild(removeBtn);

			const textarea = document.createElement("textarea");
			textarea.className = "cookie-block-textarea";
			textarea.spellcheck = false;
			textarea.setAttribute("data-translate-placeholder", "cookieBlockPlaceholder");
			const placeholderText =
				window.i18n && window.i18n.loadedLanguage && window.i18n.loadedLanguage.cookieBlockPlaceholder
					? window.i18n.__("cookieBlockPlaceholder")
					: "# Paste Netscape formatted cookies here";
			textarea.placeholder = placeholderText;
			textarea.value = block.content || "";

			textarea.addEventListener("input", (e) => {
				if (deletingCookies) return;
				block.content = e.target.value;
				updateDeleteButton();
				clearTimeout(cookieSaveTimer);
				cookieSaveTimer = setTimeout(saveCookieBlocks, 300);
				const updatedDomains = extractDomainsFromNetscape(block.content);
				if (updatedDomains.length > 0) {
					badge.textContent = `🌐 ${updatedDomains.join(", ")}`;
					badge.removeAttribute("data-translate");
				} else {
					badge.setAttribute("data-translate", "noDomainDetected");
					badge.textContent = getNoDomainText();
				}
			});

			card.appendChild(header);
			card.appendChild(textarea);
			container.appendChild(card);
		});
	}

	getId("addCookieBlockBtn")?.addEventListener("click", () => {
		if (deletingCookies) return;
		cookieBlocks.push({ content: "" });
		saveCookieBlocks();
		renderCookieBlocks();
	});

	getId("addCookieBlockBtn")?.addEventListener("ytdownloader-refresh-blocks", () => {
		if (!deletingCookies) renderCookieBlocks();
	});

	const deleteImported = getId("deleteImportedCookies");
	function updateDeleteButton() {
		deleteImported.disabled = deletingCookies || (cookieBlocks.length > 0 && !cookieBlocks.some(block => block.content.trim()));
	}

	deleteImported.addEventListener("click", async () => {
		if (deletingCookies || !confirm(window.i18n.__("deleteImportedConfirm"))) return;
		deletingCookies = true;
		for (const control of netscapeCookiesBox.querySelectorAll("textarea, button")) {
			control.disabled = true;
		}
		try {
			await flushCookieSave();
			await saveImports([]);
			showStorageError(false);
			cookieBlocks = [{ content: "" }];
		} catch (error) {
			console.error("Failed to remove imported cookies", error);
			showPopup(window.i18n.__("tryAgain"), true);
		} finally {
			deletingCookies = false;
			renderCookieBlocks();
			// An unreadable store has no editable blocks until clearing succeeds.
			getId("addCookieBlockBtn").disabled = !cookieBlocks.length;
			updateDeleteButton();
		}
	});

	function updateBrowserHint() {
		const chromium = ["chrome", "chromium", "edge", "brave", "vivaldi"];
		getId("windowsCookieHint").hidden = platform() !== "win32"
			|| cookieSourceSelect.value !== "browser" || !chromium.includes(getId("browser").value);
	}

	function updateCookieSourceUI(source) {
		for (const note of document.querySelectorAll("#cookieSourceInfo [data-source]")) {
			note.hidden = note.dataset.source !== source;
		}
		updateBrowserHint();
		if (flatpakEl) {
			flatpakEl.style.display =
				env && env.FLATPAK_ID && source === "browser" ? "block" : "none";
		}
		if (source === "browser") {
			if (browserSelectBox) browserSelectBox.style.display = "flex";
			if (netscapeCookiesBox) netscapeCookiesBox.style.display = "none";
		} else if (source === "file") {
			if (browserSelectBox) browserSelectBox.style.display = "none";
			if (netscapeCookiesBox) netscapeCookiesBox.style.display = "flex";
			loadCookieBlocks();
		} else {
			if (browserSelectBox) browserSelectBox.style.display = "none";
			if (netscapeCookiesBox) netscapeCookiesBox.style.display = "none";
		}
	}

	if (cookieSourceSelect) {
		cookieSourceSelect.value = savedCookieSource;
		updateCookieSourceUI(savedCookieSource);

		const updateCookieSource = (e) => {
			const newSource = e.target.value;
			localStorage.setItem("cookieSource", newSource);
			updateCookieSourceUI(newSource);
		};
		cookieSourceSelect.addEventListener("change", updateCookieSource);
		cookieSourceSelect.addEventListener("input", updateCookieSource);
	}

	const savedBrowser = localStorage.getItem("browser") || "chrome";
	if (getId("browser")) {
		getId("browser").value = savedBrowser;
		updateBrowserHint();
		getId("browser").addEventListener("change", (e) => {
			localStorage.setItem("browser", e.target.value);
			updateBrowserHint();
		});
	}

	if (platform && platform() === "darwin") {
		const sourceBox = getId("ytdlpSourceBox");
		if (sourceBox) sourceBox.style.display = "none";
	} else {
		const ytdlpSource = localStorage.getItem("ytdlpSource") || "nightly";
		const ytdlpSourceSelect = getId("ytdlpSource");
		if (ytdlpSourceSelect) {
			ytdlpSourceSelect.value = ytdlpSource;
			ytdlpSourceSelect.addEventListener("change", () => {
				localStorage.setItem("ytdlpSource", ytdlpSourceSelect.value);
				localStorage.removeItem("ytdlp");
				ipcRenderer.send("reload");
			});
		}
	}

	function bindSelectToStorage(elementId, storageKey, defaultValue) {
		const el = getId(elementId);
		if (!el) return;
		const value = localStorage.getItem(storageKey);
		if (value) {
			el.value = value;
		} else if (defaultValue) {
			el.value = defaultValue;
		}

		const updateVal = (e) => localStorage.setItem(storageKey, e.target.value);
		el.addEventListener("change", updateVal);
		el.addEventListener("input", updateVal);
	}

	bindSelectToStorage("preferredVideoQuality", "preferredVideoQuality", "1080");
	bindSelectToStorage("preferredAudioQuality", "preferredAudioQuality");
	bindSelectToStorage("preferredVideoCodec", "preferredVideoCodec");

	// Proxy Setting Updates
	const proxyModeSelect = getId("proxyMode");
	const systemProxyBox = getId("systemProxyBox");
	const systemProxyVal = getId("systemProxyVal");
	const customProxyBox = getId("customProxyBox");
	const proxyEl = getId("proxyTxt");
	const proxyHostEl = getId("proxyHost");
	const proxyPortEl = getId("proxyPort");
	const proxyUserEl = getId("proxyUsername");
	const proxyPassEl = getId("proxyPassword");

	const CUSTOM_PROTOCOLS = ["socks5", "socks5h", "http", "https"];

	function safeDecodeURIComponent(str) {
		try {
			return decodeURIComponent(str);
		} catch {
			return str;
		}
	}

	function parseProxyUrl(rawUrl) {
		if (!rawUrl || typeof rawUrl !== "string") {
			return { protocol: "socks5", host: "", port: "", user: "", pass: "" };
		}
		let str = rawUrl.trim();
		let protocol = "http";
		if (str.startsWith("socks5h://")) {
			protocol = "socks5h";
			str = str.replace(/^socks5h:\/\//, "");
		} else if (str.startsWith("socks5://")) {
			protocol = "socks5";
			str = str.replace(/^socks5:\/\//, "");
		} else if (str.startsWith("https://")) {
			protocol = "https";
			str = str.replace(/^https:\/\//, "");
		} else if (str.startsWith("http://")) {
			protocol = "http";
			str = str.replace(/^http:\/\//, "");
		}

		let user = "";
		let pass = "";
		const slashIdx = str.indexOf("/");
		if (slashIdx !== -1) {
			str = str.slice(0, slashIdx);
		}
		if (str.includes("@")) {
			const atIdx = str.lastIndexOf("@");
			const auth = str.slice(0, atIdx);
			str = str.slice(atIdx + 1);
			if (auth.includes(":")) {
				const colonIdx = auth.indexOf(":");
				user = safeDecodeURIComponent(auth.slice(0, colonIdx));
				pass = safeDecodeURIComponent(auth.slice(colonIdx + 1));
			} else {
				user = safeDecodeURIComponent(auth);
			}
		}

		let host = str;
		let port = "";
		if (str.startsWith("[")) {
			const closeBracket = str.indexOf("]");
			if (closeBracket !== -1) {
				host = str.slice(0, closeBracket + 1);
				if (str[closeBracket + 1] === ":") {
					port = str.slice(closeBracket + 2);
				}
			}
		} else if (str.includes(":")) {
			const lastColon = str.lastIndexOf(":");
			host = str.slice(0, lastColon);
			port = str.slice(lastColon + 1);
		}

		return { protocol, host, port, user, pass };
	}

	function buildProxyUrl({ protocol, host, port, user, pass }) {
		const trimmedHost = (host || "").trim();
		if (!trimmedHost) return "";
		let auth = "";
		const trimmedUser = (user || "").trim();
		const trimmedPass = (pass || "").trim();
		if (trimmedUser && trimmedPass) {
			auth = `${encodeURIComponent(trimmedUser)}:${encodeURIComponent(trimmedPass)}@`;
		} else if (trimmedUser) {
			auth = `${encodeURIComponent(trimmedUser)}@`;
		}
		const trimmedPort = (port || "").trim();
		const portPart = trimmedPort ? `:${trimmedPort}` : "";
		return `${protocol || "http"}://${auth}${trimmedHost}${portPart}`;
	}

	function syncInputsFromProxyUrl(url) {
		const parsed = parseProxyUrl(url);
		if (proxyHostEl) proxyHostEl.value = parsed.host;
		if (proxyPortEl) proxyPortEl.value = parsed.port;
		if (proxyUserEl) proxyUserEl.value = parsed.user;
		if (proxyPassEl) proxyPassEl.value = parsed.pass;
		if (proxyModeSelect) {
			const isCustomProtocol = CUSTOM_PROTOCOLS.includes(parsed.protocol);
			if (proxyModeSelect.value !== "none" && proxyModeSelect.value !== "system") {
				proxyModeSelect.value = isCustomProtocol ? parsed.protocol : "socks5";
			}
		}
	}

	function syncProxyUrlFromInputs() {
		const selectVal = proxyModeSelect ? proxyModeSelect.value : "socks5";
		const protocol = CUSTOM_PROTOCOLS.includes(selectVal)
			? selectVal
			: (localStorage.getItem("proxyType") || "socks5");
		const host = proxyHostEl ? proxyHostEl.value : "";
		const port = proxyPortEl ? proxyPortEl.value : "";
		const user = proxyUserEl ? proxyUserEl.value : "";
		const pass = proxyPassEl ? proxyPassEl.value : "";
		const url = buildProxyUrl({ protocol, host, port, user, pass });
		if (proxyEl) proxyEl.value = url;
		localStorage.setItem("proxy", url);
	}

	const savedProxyMode =
		localStorage.getItem("proxyMode") ||
		(localStorage.getItem("proxy") ? "custom" : "system");

	async function updateSystemProxyDisplay() {
		if (!systemProxyVal) return;
		try {
			systemProxyVal.textContent =
				window.i18n?.__("checking") || "Checking...";
			const sysProxy = await ipcRenderer.invoke("get-system-proxy");
			if (sysProxy) {
				systemProxyVal.textContent = sysProxy;
			} else {
				const directTxt =
					window.i18n?.__("noSystemProxyDetected") ||
					"None (Direct connection)";
				systemProxyVal.textContent = directTxt;
			}
		} catch (e) {
			systemProxyVal.textContent =
				window.i18n?.__("noSystemProxyDetected") ||
				"None (Direct connection)";
		}
	}
	refreshSystemProxyDisplay = updateSystemProxyDisplay;

	function updateProxyModeUI(mode) {
		const isCustom = mode === "custom" || CUSTOM_PROTOCOLS.includes(mode);
		if (customProxyBox) {
			customProxyBox.style.display = isCustom ? "flex" : "none";
		}
		if (systemProxyBox) {
			systemProxyBox.style.display = mode === "system" ? "flex" : "none";
			if (mode === "system") {
				updateSystemProxyDisplay();
			}
		}
	}

	const savedProxy = localStorage.getItem("proxy") || "";
	if (proxyEl) proxyEl.value = savedProxy;
	const parsedProxy = parseProxyUrl(savedProxy);
	if (proxyHostEl) proxyHostEl.value = parsedProxy.host;
	if (proxyPortEl) proxyPortEl.value = parsedProxy.port;
	if (proxyUserEl) proxyUserEl.value = parsedProxy.user;
	if (proxyPassEl) proxyPassEl.value = parsedProxy.pass;

	if (proxyModeSelect) {
		if (savedProxyMode === "none" || savedProxyMode === "system") {
			proxyModeSelect.value = savedProxyMode;
		} else {
			const isCustomProtocol = CUSTOM_PROTOCOLS.includes(parsedProxy.protocol);
			proxyModeSelect.value = isCustomProtocol
				? parsedProxy.protocol
				: (localStorage.getItem("proxyType") || "socks5");
		}
		updateProxyModeUI(savedProxyMode);

		const updateProxyMode = (e) => {
			const newMode = e.target.value;
			if (newMode === "none") {
				localStorage.setItem("proxyMode", "none");
				updateProxyModeUI("none");
			} else if (newMode === "system") {
				localStorage.setItem("proxyMode", "system");
				updateProxyModeUI("system");
			} else {
				localStorage.setItem("proxyMode", "custom");
				if (newMode !== "custom") {
					localStorage.setItem("proxyType", newMode);
				}
				syncProxyUrlFromInputs();
				updateProxyModeUI("custom");
			}
		};
		proxyModeSelect.addEventListener("change", updateProxyMode);
	}

	const onFieldChange = () => {
		syncProxyUrlFromInputs();
	};
	[proxyHostEl, proxyPortEl, proxyUserEl, proxyPassEl].forEach((el) => {
		if (el) {
			el.addEventListener("input", onFieldChange);
			el.addEventListener("change", onFieldChange);
		}
	});

	if (proxyEl) {
		const updateProxy = (e) => {
			localStorage.setItem("proxy", e.target.value);
			syncInputsFromProxyUrl(e.target.value);
		};
		proxyEl.addEventListener("change", updateProxy);
		proxyEl.addEventListener("input", updateProxy);
	}

	// Custom yt-dlp arguments
	const ytDlpArgsInput = getId("customArgsInput");
	if (ytDlpArgsInput) {
		let customYtDlpArgs = localStorage.getItem("customYtDlpArgs");
		if (customYtDlpArgs) {
			ytDlpArgsInput.value = customYtDlpArgs;
			ytDlpArgsInput.style.height = ytDlpArgsInput.scrollHeight + "px";
		}
		const updateArgs = () => {
			localStorage.setItem("customYtDlpArgs", ytDlpArgsInput.value.trim());
			ytDlpArgsInput.style.height = "auto";
			ytDlpArgsInput.style.height = ytDlpArgsInput.scrollHeight + "px";
		};
		ytDlpArgsInput.addEventListener("input", updateArgs);
		ytDlpArgsInput.addEventListener("change", updateArgs);
	}

	getId("learnMoreYtdlpArgs")?.addEventListener("click", () => {
		shell.openExternal(
			"https://github.com/aandrew-me/ytDownloader/wiki/Custom-yt%E2%80%90dlp-options",
		);
	});

	getId("learnMoreCookies")?.addEventListener("click", () => {
		shell.openExternal("https://github.com/aandrew-me/ytDownloader/wiki/Cookies-Guide");
	});

	getId("learnMoreOutputTemplates")?.addEventListener("click", () => {
		shell.openExternal("https://github.com/yt-dlp/yt-dlp#output-template");
	});

	function updateInputHighlight(inputId, backdropId) {
		const inputEl = getId(inputId);
		const backdropEl = getId(backdropId);
		if (!inputEl || !backdropEl) return;

		const val = inputEl.value || "";
		if (!val) {
			backdropEl.innerHTML = "";
			return;
		}

		let html = "";
		let lastIndex = 0;
		const tagRegex = /%\([^)]+\)[-+0 #]*(?:\d+)?(?:\.\d+)?[a-zA-Z]?/g;
		let match;

		while ((match = tagRegex.exec(val)) !== null) {
			if (match.index > lastIndex) {
				html += escapeHtml(val.substring(lastIndex, match.index));
			}
			html += `<span class="input-tag-highlight">${escapeHtml(match[0])}</span>`;
			lastIndex = tagRegex.lastIndex;
		}
		if (lastIndex < val.length) {
			html += escapeHtml(val.substring(lastIndex));
		}

		if (val.endsWith(" ")) {
			html += "&nbsp;";
		}

		backdropEl.innerHTML = html;
		backdropEl.scrollLeft = inputEl.scrollLeft;
	}

	function bindInputToStorage(inputId, storageKey, fallbackValue, resetId, backdropId) {
		const inputEl = getId(inputId);
		if (!inputEl) return;
		const savedVal = localStorage.getItem(storageKey);

		if (savedVal !== null) {
			inputEl.value = savedVal;
		}

		const reset = getId(resetId);
		function renderTemplate() {
			reset.disabled = inputEl.value === fallbackValue;
			if (backdropId) {
				updateInputHighlight(inputId, backdropId);
			}
		}
		const updateInput = () => {
			localStorage.setItem(storageKey, inputEl.value);
			renderTemplate();
		};
		inputEl.addEventListener("input", updateInput);
		inputEl.addEventListener("change", updateInput);
		if (backdropId) {
			inputEl.addEventListener("scroll", () => {
				const backdrop = getId(backdropId);
				if (backdrop) backdrop.scrollLeft = inputEl.scrollLeft;
			});
			inputEl.addEventListener("keyup", () => updateInputHighlight(inputId, backdropId));
			inputEl.addEventListener("focus", () => updateInputHighlight(inputId, backdropId));
		}

		reset.addEventListener("click", () => {
			inputEl.value = fallbackValue;
			updateInput();
			inputEl.focus();
		});
		renderTemplate();
	}

	bindInputToStorage(
		"filenameTemplateVideo",
		"filenameTemplateVideo",
		"%(title)s.%(ext)s",
		"resetFilenameTemplateVideo",
		"backdropFilenameTemplateVideo",
	);
	bindInputToStorage(
		"filenameTemplateAudio",
		"filenameTemplateAudio",
		"%(title)s.%(ext)s",
		"resetAudioFilenameTemplate",
		"backdropFilenameTemplateAudio",
	);
	bindInputToStorage(
		"filenameFormat",
		"filenameFormat",
		"%(playlist_index)s.%(title)s.%(ext)s",
		"resetFilenameFormat",
		"backdropFilenameFormat",
	);
	bindInputToStorage(
		"foldernameFormat",
		"foldernameFormat",
		"%(playlist_title)s",
		"resetFoldernameFormat",
		"backdropFoldernameFormat",
	);

	// Output template input tracker and Ctrl+Z preserving inserter
	const templates = [...document.querySelectorAll("#outputTemplateBox .highlighted-template-input")];
	let templateTarget;
	function syncTemplateTarget(input = templateTarget) {
		const visible = el => !el.closest(".item-hidden");
		templateTarget = input && visible(input) ? input : templates.find(visible);
		for (const el of templates) {
			el.closest(".outputTemplateItem").classList.toggle("is-target", el === templateTarget);
		}
		if (!templateTarget) return;
		const label = templateTarget.closest(".outputTemplateItem").querySelector(".template-item-header span");
		const target = getId("templateTarget");
		target.dataset.translate = label.dataset.translate;
		target.textContent = window.i18n.__(label.dataset.translate);
	}
	for (const el of templates) {
		el.addEventListener("focus", () => syncTemplateTarget(el));
	}
	syncTemplateTarget();

	function insertTextIntoInput(targetInput, textToInsert) {
		if (!targetInput) return;
		targetInput.focus();

		let inserted = false;
		try {
			inserted = document.execCommand("insertText", false, textToInsert);
		} catch (_) {
			inserted = false;
		}

		if (!inserted) {
			const start = targetInput.selectionStart ?? targetInput.value.length;
			const end = targetInput.selectionEnd ?? targetInput.value.length;
			targetInput.setRangeText(textToInsert, start, end, "end");
		}

		targetInput.dispatchEvent(new Event("input", { bubbles: true }));
	}

	document.querySelectorAll(".template-tag-chip").forEach((chip) => {
		chip.addEventListener("click", () => {
			const tag = chip.getAttribute("data-tag");
			if (!tag) return;
			const targetInput = templateTarget;
			insertTextIntoInput(targetInput, tag);
		});
	});

	document.querySelectorAll(".template-preset-btn").forEach((btn) => {
		btn.addEventListener("click", () => {
			const preset = btn.getAttribute("data-preset");
			if (!preset) return;
			const targetInput = templateTarget;
			if (!targetInput) return;

			targetInput.focus();
			targetInput.select();
			insertTextIntoInput(targetInput, preset);
		});
	});

	// Max active downloads validation parameters
	const maxDownloadsInput = getId("maxDownloads");
	if (maxDownloadsInput) {
		if (localStorage.getItem("maxActiveDownloads")) {
			maxDownloadsInput.value = localStorage.getItem("maxActiveDownloads");
		}
		const updateMax = (event) => {
			const num = Number(maxDownloadsInput.value);
			const resolved = Number.isFinite(num) && num >= 1 ? String(num) : "1";
			localStorage.setItem("maxActiveDownloads", resolved);
			if (event.type === "change") maxDownloadsInput.value = resolved;
		};
		maxDownloadsInput.addEventListener("input", updateMax);
		maxDownloadsInput.addEventListener("change", updateMax);
	}

	// Concurrent fragments validation parameters
	const concurrentFragmentsInput = getId("concurrentFragments");
	if (concurrentFragmentsInput) {
		if (localStorage.getItem("concurrentFragments")) {
			concurrentFragmentsInput.value = localStorage.getItem("concurrentFragments");
		}
		const updateFragments = (event) => {
			const num = Number(concurrentFragmentsInput.value);
			const resolved =
				Number.isFinite(num) && num >= 1
					? String(Math.min(16, Math.floor(num)))
					: "1";
			localStorage.setItem("concurrentFragments", resolved);
			if (event.type === "change") concurrentFragmentsInput.value = resolved;
		};
		concurrentFragmentsInput.addEventListener("input", updateFragments);
		concurrentFragmentsInput.addEventListener("change", updateFragments);
	}

	// Zoom Level Selector
	const zoomLevelSelect = getId("zoomLevelSelect");
	if (zoomLevelSelect) {
		const savedZoom = localStorage.getItem("zoomLevel") || "1";
		zoomLevelSelect.value = savedZoom;
		const updateZoom = () => {
			const val = zoomLevelSelect.value;
			localStorage.setItem("zoomLevel", val);
			if (window.applyZoom) {
				window.applyZoom(val);
			} else if (window.electronAPI?.webFrame?.setZoomFactor) {
				window.electronAPI.webFrame.setZoomFactor(parseFloat(val) || 1);
			}
		};
		zoomLevelSelect.addEventListener("change", updateZoom);
		zoomLevelSelect.addEventListener("input", updateZoom);
	}

	// UI Switches triggers
	function bindCheckboxToStorage(
		checkboxId,
		storageKey,
		checkValue = "true",
		uncheckValue = "false",
		onChangeCallback = null,
		defaultValue = false,
	) {
		const cb = getId(checkboxId);
		if (!cb) return;
		const stored = localStorage.getItem(storageKey);
		cb.checked = stored !== null ? stored === checkValue : defaultValue;

		cb.addEventListener("change", () => {
			const value = cb.checked ? checkValue : uncheckValue;
			localStorage.setItem(storageKey, value);
			if (onChangeCallback) onChangeCallback(cb.checked);
		});
	}

	const acceleration = getId("hardwareAcceleration");
	async function syncAcceleration(enabled) {
		acceleration.disabled = true;
		try {
			acceleration.checked = await ipcRenderer.invoke("hardware-acceleration", enabled);
		} catch (error) {
			console.error(error);
			if (enabled !== undefined) acceleration.checked = !enabled;
			showPopup(window.i18n.__("tryAgain"), true);
		} finally {
			acceleration.disabled = false;
		}
	}
	syncAcceleration();
	acceleration.addEventListener("change", () => syncAcceleration(acceleration.checked));

	bindCheckboxToStorage(
		"closeToTray",
		"closeToTray",
		"true",
		"false",
		(checked) => {
			ipcRenderer.send("useTray", checked);
		},
	);

	bindCheckboxToStorage(
		"autoScrollDownloads",
		"autoScrollDownloads",
		"true",
		"false",
		(checked) => {
			document.querySelectorAll(".autoscroll-toggle-btn").forEach((btn) => {
				btn.classList.toggle("active", checked);
			});
		},
		true,
	);

	if (localStorage.getItem("closeToTray") === "true") {
		ipcRenderer.send("useTray", true);
	}

	const defaultAccel = platform() === "darwin" ? "Cmd+Shift+D" : "Ctrl+Shift+D";

	function sendHotkeyConfig() {
		const enabled = localStorage.getItem("globalHotkeyEnabled") === "true";
		const accelerator = localStorage.getItem("globalHotkeyAccelerator") || defaultAccel;
		ipcRenderer.send("useGlobalHotkey", { enabled, accelerator });
	}

	bindCheckboxToStorage(
		"globalHotkeyEnabled",
		"globalHotkeyEnabled",
		"true",
		"false",
		() => sendHotkeyConfig(),
	);

	if (localStorage.getItem("globalHotkeyEnabled") === "true") {
		sendHotkeyConfig();
	}

	// Key recorder — renders kbd chips
	const hotkeyRecorder = getId("hotkeyRecorder");
	if (hotkeyRecorder) {
		function renderHotkey(accelerator) {
			if (!accelerator) {
				const hint = window.i18n ? window.i18n.__("hotkeyClickToRecord") : "Click to record";
				hotkeyRecorder.innerHTML = `<span class="hotkey-hint">${hint}</span>`;
				return;
			}
			const displayMap = { Cmd: "⌘", Super: "⊞" };
			const parts = accelerator.split("+");
			hotkeyRecorder.innerHTML = parts
				.map((p, i) =>
					`<kbd>${displayMap[p] ?? p}</kbd>${i < parts.length - 1 ? '<span class="hotkey-plus">+</span>' : ""}`,
				)
				.join("");
		}

		renderHotkey(localStorage.getItem("globalHotkeyAccelerator") || defaultAccel);

		let cleanupActiveRecording = null;

		hotkeyRecorder.addEventListener("click", () => {
			if (cleanupActiveRecording) {
				cleanupActiveRecording();
			}

			// Unregister while recording so the current combo isn't swallowed by the OS
			ipcRenderer.send("useGlobalHotkey", { enabled: false });

			const recordingText = window.i18n ? window.i18n.__("hotkeyRecording") : "Press keys...";
			hotkeyRecorder.innerHTML = `<span class="hotkey-hint">${recordingText}</span>`;
			hotkeyRecorder.classList.add("recording");

			function stopRecording() {
				hotkeyRecorder.classList.remove("recording");
				document.removeEventListener("keydown", onKeyDown, true);
				hotkeyRecorder.removeEventListener("blur", onBlur);
				cleanupActiveRecording = null;
			}

			function onKeyDown(e) {
				e.preventDefault();
				e.stopPropagation();

				const modKeys = ["Control", "Alt", "Shift", "Meta"];
				if (modKeys.includes(e.key)) return; // wait for a non-modifier

				const parts = [];
				if (e.ctrlKey) parts.push("Ctrl");
				if (e.altKey) parts.push("Alt");
				if (e.shiftKey) parts.push("Shift");
				if (e.metaKey) parts.push(platform() === "darwin" ? "Cmd" : "Super");

				const keyMap = {
					" ": "Space", ArrowUp: "Up", ArrowDown: "Down",
					ArrowLeft: "Left", ArrowRight: "Right",
					Enter: "Return", Escape: "Escape", Delete: "Delete",
					Backspace: "Backspace", Tab: "Tab",
					Home: "Home", End: "End", PageUp: "PageUp", PageDown: "PageDown",
					Insert: "Insert",
				};
				const mapped = keyMap[e.key] ?? (e.key.length === 1 ? e.key.toUpperCase() : e.key);
				const isFKey = /^F\d+$/.test(mapped);

				// Require at least one modifier unless it's an F-key
				if (!isFKey && parts.length === 0) return;

				parts.push(mapped);
				const accelerator = parts.join("+");

				localStorage.setItem("globalHotkeyAccelerator", accelerator);
				stopRecording();
				renderHotkey(accelerator);
				sendHotkeyConfig();
			}

			function onBlur() {
				// Cancelled — restore chips and re-register the old hotkey
				stopRecording();
				renderHotkey(localStorage.getItem("globalHotkeyAccelerator") || defaultAccel);
				sendHotkeyConfig();
			}

			cleanupActiveRecording = () => {
				document.removeEventListener("keydown", onKeyDown, true);
				hotkeyRecorder.removeEventListener("blur", onBlur);
				cleanupActiveRecording = null;
			};

			document.addEventListener("keydown", onKeyDown, true);
			hotkeyRecorder.addEventListener("blur", onBlur);
		});
	}

	bindCheckboxToStorage("autoUpdateEnabled", "autoUpdate", "true", "false", null, true);
	ipcRenderer.once("version", (_, version) => {
		getId("installedVersion").textContent = version;
	});
	ipcRenderer.send("get-version");
	bindCheckboxToStorage("showMoreFormats", "showMoreFormats", "true", "false");
	bindCheckboxToStorage("embedThumbnail", "embedThumbnail", "true", "false", null, true);

	// Updates section controls
	const updateChannelSelect = getId("updateChannelSelect");
	if (updateChannelSelect) {
		const savedChannel = localStorage.getItem("updateChannel") || "stable";
		updateChannelSelect.value = savedChannel;
		updateChannelSelect.addEventListener("change", () => {
			const channel = updateChannelSelect.value;
			localStorage.setItem("updateChannel", channel);
			ipcRenderer.send("set-update-channel", channel);
		});
		ipcRenderer.send("set-update-channel", savedChannel);
	}

	const checkForUpdatesBtn = getId("checkForUpdatesBtn");
	const updateCheckStatus = getId("updateCheckStatus");

	function setUpdateStatus(text, type = "") {
		if (!updateCheckStatus) return;
		updateCheckStatus.textContent = text;
		updateCheckStatus.className = "pref-subtitle" + (type ? ` status-${type}` : "");
	}

	if (checkForUpdatesBtn) {
		checkForUpdatesBtn.addEventListener("click", () => {
			const channel = localStorage.getItem("updateChannel") || "stable";
			setUpdateStatus(window.i18n ? window.i18n.__("checkingForUpdates") : "Checking for updates...", "checking");
			ipcRenderer.send("check-for-updates", { isManual: true, channel });
		});
	}

	window.__setUpdateStatus = setUpdateStatus;
}

let depsTabInitialized = false;
let refreshDependenciesLabels = () => {};
let refreshSystemProxyDisplay = () => {};

function initDependenciesTab() {
	if (depsTabInitialized) return;
	depsTabInitialized = true;
	const depYtdlpSource = getId("depYtdlpSource");
	const depYtdlpChannel = getId("depYtdlpChannel");
	const depYtdlpChannelBox = getId("depYtdlpChannelBox");
	const depFfmpegSource = getId("depFfmpegSource");

	const rawYtdlpSource = localStorage.getItem("ytdlpSource") || "bundled";
	const currentYtdlpSource = ["system", "custom"].includes(rawYtdlpSource) ? rawYtdlpSource : "bundled";
	const currentYtdlpChannel = localStorage.getItem("ytdlpChannel") || (["nightly", "stable", "master"].includes(rawYtdlpSource) ? rawYtdlpSource : "nightly");
	const currentFfmpegSource = localStorage.getItem("ffmpegSource") || "bundled";

	if (depYtdlpSource) {
		depYtdlpSource.value = currentYtdlpSource;
	}
	if (depYtdlpChannel) {
		depYtdlpChannel.value = currentYtdlpChannel;
	}
	if (depYtdlpChannelBox) {
		depYtdlpChannelBox.style.display = currentYtdlpSource === "bundled" ? "block" : "none";
	}
	if (depFfmpegSource) {
		depFfmpegSource.value = currentFfmpegSource;
	}

	const notFoundText = () => (window.i18n ? window.i18n.__("notFound") : "Not found");
	const bundledText = () => (window.i18n ? window.i18n.__("bundled") : "Bundled");
	const isTestMode = window.electronAPI?.isTest && window.__mockYtDlp;

	function setDependencyPath(el, path) {
		if (!el) return;
		el.textContent = path;
		el.title = path;
		el.parentElement.querySelector(".copy-path").disabled = !path || path === notFoundText();
	}
	document.querySelectorAll(".copy-path").forEach(button => {
		button.addEventListener("click", async () => {
			const path = button.parentElement.querySelector(".path").textContent;
			const copied = await window.electronAPI.clipboard.writeText(path).catch(() => false);
			showPopup(window.i18n.__(copied ? "copiedText" : "tryAgain"), !copied);
		});
	});

	let ytdlpVersionRequest = 0;
	let ffmpegVersionRequest = 0;
	async function checkYtdlp() {
		const request = ++ytdlpVersionRequest;
		const source = depYtdlpSource ? depYtdlpSource.value : currentYtdlpSource;
		const channel = depYtdlpChannel ? depYtdlpChannel.value : currentYtdlpChannel;

		const versionEl = getId("depYtdlpVersion");
		const pathEl = getId("depYtdlpPath");
		const legacyVerEl = getId("ytDlpVersion");
		const legacyPathEl = getId("ytDlpPath");

		const setUI = (versionText, pathText, isError = false) => {
			if (request !== ytdlpVersionRequest) return;
			if (versionEl) {
				versionEl.textContent = versionText;
				versionEl.style.color = isError ? "var(--red, #ff5555)" : "";
			}
			setDependencyPath(pathEl, pathText);
			if (legacyVerEl) legacyVerEl.textContent = versionText;
			if (legacyPathEl) legacyPathEl.textContent = pathText;
		};

		if (isTestMode) {
			setUI(source === "system" ? "2024.12.13 (system)" : `2024.12.13 (${channel})`, "mock-ytdlp", false);
			return;
		}

		if (source === "custom") {
			const customPath = localStorage.getItem("ytdlpCustomPath");
			setUI(window.i18n?.__("checking") ?? "", customPath || "");
			const version = customPath && await getYtDlpVersion(customPath);
			setUI(version || notFoundText(), customPath || "", !version);
			return;
		}

		if (source === "system") {
			const sysPath = await findSystemYtDlp();
			const version = sysPath && await getYtDlpVersion(sysPath);
			setUI(version || notFoundText(), sysPath || notFoundText(), !version);
		} else {
			const savedPath = localStorage.getItem("ytdlpSource") === "bundled"
				? null
				: localStorage.getItem("ytdlp");
			let targetPath = savedPath;
			if (!targetPath && homedir) {
				const exeName = platform && platform() === "win32" ? "ytdlp.exe" : "ytdlp";
				targetPath = join(homedir(), ".ytDownloader", exeName);
			}
			const version = targetPath && fs?.existsSync(targetPath) && await getYtDlpVersion(targetPath);
			setUI(`${version || bundledText()} (${channel})`, targetPath || "");
		}
	}

	function checkFfmpegAndFfprobe() {
		const request = ++ffmpegVersionRequest;
		const source = depFfmpegSource ? depFfmpegSource.value : currentFfmpegSource;

		const ffmpegVerEl = getId("depFfmpegVersion");
		const ffprobeVerEl = getId("depFfprobeVersion");
		const ffmpegPathEl = getId("depFfmpegPath");

		const setFfmpegUI = (ver, p, isErr) => {
			if (request !== ffmpegVersionRequest) return;
			if (ffmpegVerEl) {
				ffmpegVerEl.textContent = ver;
				ffmpegVerEl.style.color = isErr ? "var(--red, #ff5555)" : "";
			}
			setDependencyPath(ffmpegPathEl, p);
		};
		const setFfprobeUI = (ver, isErr) => {
			if (request !== ffmpegVersionRequest) return;
			if (ffprobeVerEl) {
				ffprobeVerEl.textContent = ver;
				ffprobeVerEl.style.color = isErr ? "var(--red, #ff5555)" : "";
			}
		};

		if (isTestMode) {
			setFfmpegUI("6.0", "mock-ffmpeg", false);
			setFfprobeUI("6.0", false);
			return;
		}

		if (source === "system") {
			if (!exec || !platform) {
				setFfmpegUI(notFoundText(), "", true);
				setFfprobeUI(notFoundText(), true);
				return;
			}
			const ffmpegCmd = platform() === "win32" ? "where ffmpeg" : "which ffmpeg";
			exec(ffmpegCmd, (err, stdout) => {
				if (err || !stdout || !stdout.trim()) {
					setFfmpegUI(notFoundText(), notFoundText(), true);
				} else {
					const sysPath = stdout.trim().split(/\r?\n/)[0].trim();
					exec(`"${sysPath}" -version`, (verErr, verOut) => {
						if (verErr || !verOut) {
							setFfmpegUI(notFoundText(), sysPath, true);
						} else {
							const firstLine = verOut.trim().split(/\r?\n/)[0] || "";
							const versionMatch = firstLine.match(/ffmpeg version (\S+)/i);
							setFfmpegUI(versionMatch ? versionMatch[1] : firstLine, sysPath, false);
						}
					});
				}
			});

			const ffprobeCmd = platform() === "win32" ? "where ffprobe" : "which ffprobe";
			exec(ffprobeCmd, (err, stdout) => {
				if (err || !stdout || !stdout.trim()) {
					setFfprobeUI(notFoundText(), true);
				} else {
					const sysPath = stdout.trim().split(/\r?\n/)[0].trim();
					exec(`"${sysPath}" -version`, (verErr, verOut) => {
						if (verErr || !verOut) {
							setFfprobeUI(notFoundText(), true);
						} else {
							const firstLine = verOut.trim().split(/\r?\n/)[0] || "";
							const versionMatch = firstLine.match(/ffprobe version (\S+)/i);
							setFfprobeUI(versionMatch ? versionMatch[1] : firstLine, false);
						}
					});
				}
			});
		} else {
			let bundledFfmpegBin = "";
			const exeName = platform && platform() === "win32" ? "ffmpeg.exe" : "ffmpeg";
			if (windowsStore && homedir) {
				bundledFfmpegBin = join(homedir(), ".ytDownloader", "ffmpeg", "bin", exeName);
			} else if (__dirname) {
				bundledFfmpegBin = join(__dirname, "..", "ffmpeg", "bin", exeName);
				if (!fs.existsSync(bundledFfmpegBin) && homedir) {
					bundledFfmpegBin = join(homedir(), ".ytDownloader", "ffmpeg", "bin", exeName);
				}
			} else if (homedir) {
				bundledFfmpegBin = join(homedir(), ".ytDownloader", "ffmpeg", "bin", exeName);
			}
			if (bundledFfmpegBin && fs && fs.existsSync && fs.existsSync(bundledFfmpegBin)) {
				exec(`"${bundledFfmpegBin}" -version`, (err, stdout) => {
					if (!err && stdout) {
						const firstLine = stdout.trim().split(/\r?\n/)[0] || "";
						const match = firstLine.match(/ffmpeg version (\S+)/i);
						setFfmpegUI(match ? match[1] : bundledText(), bundledFfmpegBin, false);
					} else {
						setFfmpegUI(bundledText(), bundledFfmpegBin, false);
					}
				});
				const bundledFfprobeBin = bundledFfmpegBin.replace(/ffmpeg(\.exe)?$/, "ffprobe$1");
				if (fs.existsSync(bundledFfprobeBin)) {
					exec(`"${bundledFfprobeBin}" -version`, (err, stdout) => {
						if (!err && stdout) {
							const firstLine = stdout.trim().split(/\r?\n/)[0] || "";
							const match = firstLine.match(/ffprobe version (\S+)/i);
							setFfprobeUI(match ? match[1] : bundledText(), false);
						} else {
							setFfprobeUI(bundledText(), false);
						}
					});
				} else {
					setFfprobeUI(bundledText(), false);
				}
			} else {
				setFfmpegUI(bundledText(), bundledFfmpegBin || "", false);
				setFfprobeUI(bundledText(), false);
			}
		}
	}

	function checkJsRuntime() {
		const versionEl = getId("depJsRuntimeVersion");
		if (versionEl) {
			if (typeof process !== "undefined" && process.version) {
				versionEl.textContent = process.version;
			} else if (exec) {
				exec("node -v", (err, stdout) => {
					if (!err && stdout) {
						versionEl.textContent = stdout.trim();
					} else {
						versionEl.textContent = "Node.js";
					}
				});
			} else {
				versionEl.textContent = "Node.js";
			}
		}
	}

	function switchYtdlpChannel(channelVal) {
		if (isTestMode) {
			checkYtdlp();
			return;
		}

		const versionEl = getId("depYtdlpVersion");
		if (versionEl) versionEl.textContent = `Installing (${channelVal})...`;

		const exeName = platform() === "win32" ? "ytdlp.exe" : "ytdlp";
		const targetPath = join(homedir(), ".ytDownloader", exeName);

		if (window.electronAPI && window.electronAPI.YTDlpWrap && typeof window.electronAPI.YTDlpWrap.downloadFromGithub === "function") {
			window.electronAPI.YTDlpWrap.downloadFromGithub(
				targetPath,
				undefined,
				undefined,
				(progress) => {
					if (versionEl) {
						versionEl.textContent = `Downloading (${channelVal}): ${(progress * 100).toFixed(0)}%`;
					}
				},
				channelVal
			).then(() => {
				checkYtdlp();
				window.dispatchEvent(new CustomEvent("ytdownloader-reload-binaries"));
			}).catch((err) => {
				console.error("Failed to download yt-dlp for channel:", channelVal, err);
				checkYtdlp();
			});
		} else {
			checkYtdlp();
		}
	}

	refreshDependenciesLabels = () => {
		checkYtdlp();
		checkFfmpegAndFfprobe();
		checkJsRuntime();
	};

	if (depYtdlpSource) {
		const refreshYtdlpSource = () => {
			const source = localStorage.getItem("ytdlpSource");
			depYtdlpSource.value = source === "system" || source === "custom" ? source : "bundled";
			syncSegmentedUI("depYtdlpSegmented", depYtdlpSource);
			if (depYtdlpChannelBox) depYtdlpChannelBox.style.display = depYtdlpSource.value === "bundled" ? "block" : "none";
			checkYtdlp();
		};

		window.addEventListener("ytdownloader-ytdlp-source-changed", refreshYtdlpSource);
		window.addEventListener("ytdownloader-ytdlp-updated", checkYtdlp);

		depYtdlpSource.addEventListener("change", () => {
			localStorage.setItem("ytdlpSource", depYtdlpSource.value);
			refreshYtdlpSource();
			window.dispatchEvent(new CustomEvent("ytdownloader-reload-binaries"));
		});

		getId("depYtdlpBrowse")?.addEventListener("click", async ({ currentTarget: browseButton }) => {
			const sourceButtons = browseButton.parentElement.querySelectorAll("button");
			sourceButtons.forEach((button) => { button.disabled = true; });
			try {
				const customPath = await selectCustomYtDlp(() => {
					showPopup(window.i18n.__("invalidBinarySelected"), true);
				});
				if (customPath) {
					refreshYtdlpSource();
					window.dispatchEvent(new CustomEvent("ytdownloader-reload-binaries"));
				}
			} catch (error) {
				console.error("Could not select the yt-dlp executable:", error);
			} finally {
				sourceButtons.forEach((button) => { button.disabled = false; });
			}
		});
	}

	if (depYtdlpChannel) {
		depYtdlpChannel.addEventListener("change", () => {
			const channelVal = depYtdlpChannel.value;
			localStorage.setItem("ytdlpChannel", channelVal);
			syncChannelOptionUI(depYtdlpChannel);
			switchYtdlpChannel(channelVal);
		});
	}

	if (depFfmpegSource) {
		depFfmpegSource.addEventListener("change", () => {
			const sourceVal = depFfmpegSource.value;
			localStorage.setItem("ffmpegSource", sourceVal);
			syncSegmentedUI("depFfmpegSegmented", depFfmpegSource);
			checkFfmpegAndFfprobe();
			window.dispatchEvent(new CustomEvent("ytdownloader-reload-binaries"));
		});
	}

	function syncSegmentedUI(containerId, selectEl) {
		const container = getId(containerId);
		if (!container || !selectEl) return;
		const buttons = container.querySelectorAll(".dep-segment-btn");
		buttons.forEach((btn) => {
			if (btn.dataset.value === selectEl.value) {
				btn.classList.add("active");
			} else {
				btn.classList.remove("active");
			}
		});
	}

	function syncChannelOptionUI(selectEl) {
		const list = document.querySelector("#depYtdlpChannelBox .dep-option-list");
		if (!list || !selectEl) return;
		const items = list.querySelectorAll(".dep-option-item");
		items.forEach((item) => {
			if (item.dataset.channel === selectEl.value) {
				item.classList.add("active");
			} else {
				item.classList.remove("active");
			}
		});
	}

	function setupSegmentedClick(containerId, selectEl) {
		const container = getId(containerId);
		if (!container || !selectEl) return;
		const buttons = container.querySelectorAll(".dep-segment-btn");
		buttons.forEach((btn) => {
			if (btn.id === "depYtdlpBrowse") return;
			btn.addEventListener("click", () => {
				const val = btn.dataset.value;
				if (val && selectEl.value !== val) {
					selectEl.value = val;
					selectEl.dispatchEvent(new Event("change"));
				}
			});
		});
	}

	function setupChannelOptionsClick(selectEl) {
		const list = document.querySelector("#depYtdlpChannelBox .dep-option-list");
		if (!list || !selectEl) return;
		const items = list.querySelectorAll(".dep-option-item");
		items.forEach((item) => {
			item.addEventListener("click", () => {
				const channel = item.dataset.channel;
				if (channel && selectEl.value !== channel) {
					selectEl.value = channel;
					selectEl.dispatchEvent(new Event("change"));
				}
			});
		});
	}

	setupSegmentedClick("depYtdlpSegmented", depYtdlpSource);
	setupSegmentedClick("depFfmpegSegmented", depFfmpegSource);
	setupChannelOptionsClick(depYtdlpChannel);

	syncSegmentedUI("depYtdlpSegmented", depYtdlpSource);
	syncSegmentedUI("depFfmpegSegmented", depFfmpegSource);
	syncChannelOptionUI(depYtdlpChannel);

	getId("linkYtdlpGithub")?.addEventListener("click", (e) => {
		e.preventDefault();
		if (shell && shell.openExternal) shell.openExternal("https://github.com/yt-dlp/yt-dlp");
	});
	getId("linkFfmpegWebsite")?.addEventListener("click", (e) => {
		e.preventDefault();
		if (shell && shell.openExternal) shell.openExternal("https://ffmpeg.org");
	});

	refreshDependenciesLabels();
}

if (document.readyState === "loading") {
	document.addEventListener("DOMContentLoaded", initPreferences);
} else {
	initPreferences();
}

document.addEventListener("translations-loaded", () => {
	refreshDependenciesLabels();
	refreshSystemProxyDisplay();
	const cookieContainer = getId("cookieBlocksContainer");
	if (cookieContainer && cookieContainer.children.length > 0) {
		const cookieSourceSelect = getId("cookieSource");
		if (cookieSourceSelect && cookieSourceSelect.value === "file") {
			// Trigger re-render of cookie blocks with translated strings
			const addBtn = getId("addCookieBlockBtn");
			if (addBtn) addBtn.dispatchEvent(new Event("ytdownloader-refresh-blocks"));
		}
	}
});

ipcRenderer.on("downloadPath", (_event, pathArray) => {
	try {
		accessSync(pathArray[0], constants.W_OK);
		localStorage.setItem("downloadPath", pathArray[0]);
		document.querySelectorAll("#path, #pathPref, #pathPlaylist").forEach((el) => {
			el.textContent = pathArray[0];
		});
	} catch (error) {
		showPopup(
			window.i18n
				? window.i18n.__("unableToAccessDir")
				: "Unable to access directory",
			true,
		);
	}
});
