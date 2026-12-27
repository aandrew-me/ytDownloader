/**
 * Download History UI Renderer for Single Page Application
 */

import { showPopup } from "./utils.js";
import { clearError, showError } from "./errors.js";

const { ipcRenderer, clipboard } = window.electronAPI || {};

let allHistory = [];
const pageSize = 50;
let filteredHistory = [];
let pageIndex = 0;
let previousQuery;
let mediaType = "";
const searchBox = document.getElementById("searchBox");
const formatFilter = document.getElementById("formatFilter");
const sort = document.getElementById("historySort");
const audioFormats = new Set(["mp3", "m4a", "aac", "opus", "ogg", "oga", "wav", "flac", "alac", "aiff", "wma", "mka"]);
const videoFormats = new Set(["auto", "mp4", "webm", "mkv", "avi", "mov", "m4v", "flv", "wmv", "ts", "3gp", "mpg", "mpeg"]);

function typeOfFormat(format) {
	if (audioFormats.has(format)) return "audio";
	if (videoFormats.has(format)) return "video";
	return "";
}

let searchTimer;
let requestId = 0;
const view = document.getElementById("view-history");
const list = document.getElementById("historyListContainer");
const historyError = document.getElementById("historyError");

view.addEventListener("view-hidden", () => {
	requestId++;
	view.querySelector(":popover-open")?.hidePopover();
	clearTimeout(searchTimer);
	allHistory = [];
	filteredHistory = [];
	list.replaceChildren();
});

// Translate function
function t(key, fallback) {
	if (window.i18n && typeof window.i18n.__ === "function") {
		const res = window.i18n.__(key);
		if (res && res !== key) return res;
	}
	return fallback;
}

export function loadHistory() {
	if (!view.classList.contains("active")) return;
	const request = ++requestId;
	clearError(historyError);
	ipcRenderer
		.invoke("get-download-history")
		.then((history) => {
			if (request !== requestId) return;
			allHistory = (history || []).map(item => {
				const format = item.format?.toLowerCase() || "";
				return {
					...item,
					format,
					mediaType: item.mediaType || typeOfFormat(format),
					date: new Date(item.downloadDate || item.timestamp),
				};
			});
			updateFormats();
			filterHistory();
			updateStats();
		})
		.catch((error) => {
			if (request === requestId) showError(historyError, error, {fallback: "errorHistory"});
		});
}

function updateFormats() {
	const selected = formatFilter.value;
	const formats = new Set(allHistory.filter(item =>
		item.format && item.format !== "unknown" && (!mediaType || mediaType === item.mediaType),
	).map(item => item.format));
	formatFilter.replaceChildren(formatFilter.options[0]);
	for (const format of [...formats].sort()) {
		formatFilter.add(new Option(format === "auto" ? t("auto") : format.toUpperCase(), format));
	}
	if (formats.has(selected)) formatFilter.value = selected;
}

export function filterHistory() {
	const term = searchBox.value.trim().toLowerCase();
	const format = formatFilter.value;
	filteredHistory = allHistory.filter(item =>
		(!term || item.title?.toLowerCase().includes(term) || item.url?.toLowerCase().includes(term)) &&
		(!format || item.format === format) &&
		(!mediaType || mediaType === item.mediaType),
	);

	if (sort.value === "title") {
		const collator = new Intl.Collator(window.i18n.locale, { numeric: true, sensitivity: "base" });
		filteredHistory.sort((a, b) => collator.compare(a.title || "", b.title || ""));
	} else if (sort.value === "size") {
		filteredHistory.sort((a, b) => (b.fileSize || 0) - (a.fileSize || 0));
	} else {
		const direction = sort.value === "oldest" ? 1 : -1;
		filteredHistory.sort((a, b) => {
			if (isNaN(a.date) || isNaN(b.date)) return Number(isNaN(a.date)) - Number(isNaN(b.date));
			return direction * (a.date - b.date);
		});
	}

	const query = JSON.stringify([term, format, mediaType, sort.value]);
	if (query !== previousQuery) {
		pageIndex = 0;
		previousQuery = query;
		view.scrollIntoView({ block: "start" });
	}
	document.getElementById("historyCount").textContent = filteredHistory.length === allHistory.length
		? allHistory.length : filteredHistory.length + " / " + allHistory.length;
	const lastPageIndex = Math.max(0, Math.ceil(filteredHistory.length / pageSize) - 1);
	pageIndex = Math.min(pageIndex, lastPageIndex);
	renderHistory(filteredHistory);
}

async function showConfirmDialog(message, confirmLabel) {
	if (ipcRenderer && ipcRenderer.invoke) {
		try {
			return await ipcRenderer.invoke("show-confirm-dialog", {
				message,
				confirmLabel: confirmLabel || t("delete", "Delete"),
				cancelLabel: t("cancel", "Cancel"),
			});
		} catch (e) {
			console.error("Failed to show confirm dialog:", e);
		}
	}
	return confirm(message);
}

function iconButton(className, label, icon) {
	const button = document.createElement("button");
	button.className = "history-icon " + className;
	button.title = label;
	button.setAttribute("aria-label", label);
	button.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${icon}</svg>`;
	return button;
}

function dateLabeler(locale) {
	const today = new Date();
	const yesterday = new Date();
	yesterday.setDate(today.getDate() - 1);
	const relative = new Intl.RelativeTimeFormat(locale, { numeric: "auto" });
	const absolute = new Intl.DateTimeFormat(locale, { dateStyle: "medium" });
	return date => {
		if (isNaN(date)) return "";
		if (date.toDateString() === today.toDateString()) return relative.format(0, "day");
		if (date.toDateString() === yesterday.toDateString()) return relative.format(-1, "day");
		return absolute.format(date);
	};
}

export function renderHistory(historyItems) {
	const container = document.getElementById("historyListContainer");
	if (!container) return;

	container.innerHTML = "";

	if (!historyItems || historyItems.length === 0) {
		const emptyState = document.createElement("div");
		emptyState.className = "empty-state-card";

		const icon = document.createElement("div");
		icon.className = "empty-state-icon";
		icon.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" width="48" height="48">
			<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path>
			<polyline points="7 10 12 15 17 10"></polyline>
			<line x1="12" y1="15" x2="12" y2="3"></line>
		</svg>`;

		const heading = document.createElement("h3");
		heading.textContent = t("noDownloadsYet", "No downloads yet");

		const text = document.createElement("p");
		text.textContent = t(
			"downloadHistoryPlaceholder",
			"Your download history will appear here",
		);

		emptyState.appendChild(icon);
		emptyState.appendChild(heading);
		if (allHistory.length) heading.textContent = t("noResultsFound");
		else emptyState.appendChild(text);
		container.appendChild(emptyState);
		return;
	}

	const grouped = sort.value === "newest" || sort.value === "oldest";
	const dateLabel = dateLabeler(window.i18n.locale);
	const time = new Intl.DateTimeFormat(window.i18n.locale, { timeStyle: "short" });
	let lastDay;
	const start = pageIndex * pageSize;
	historyItems.slice(start, start + pageSize).forEach((item, index) => {
		const day = dateLabel(item.date);
		if (grouped && day && day !== lastDay) {
			const heading = document.createElement("h2");
			heading.className = "history-day";
			heading.textContent = day;
			container.appendChild(heading);
			lastDay = day;
		}
		const itemDiv = document.createElement("div");
		itemDiv.className = "history-item";
		itemDiv.dataset.type = item.mediaType;
		itemDiv.dataset.id = item.id;
		itemDiv.dataset.index = start + index;

		const thumbnail = document.createElement("div");
		thumbnail.className = "history-item-thumbnail";
		const fallback = () => {
			const icon = itemDiv.dataset.type === "audio"
				? '<path d="M9 18V5l11-2v13M9 9l11-2"/><ellipse cx="6" cy="18" rx="3" ry="2.5"/><ellipse cx="17" cy="16" rx="3" ry="2.5"/>'
				: '<rect x="2" y="5" width="20" height="14" rx="3"/><path d="m10 9 5 3-5 3z"/>';
			thumbnail.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${icon}</svg>`;
		};
		if (item.thumbnail) {
			const image = document.createElement("img");
			image.loading = "lazy";
			image.alt = "";
			image.onerror = fallback;
			image.src = item.thumbnail;
			thumbnail.append(image);
		} else {
			fallback();
		}
		itemDiv.appendChild(thumbnail);

		const info = document.createElement("div");
		info.className = "history-item-info";

		const title = document.createElement("div");
		title.className = "history-item-title";
		title.title = item.title || "Untitled";
		title.textContent = item.title || "Untitled";
		info.appendChild(title);

		const meta = document.createElement("div");
		meta.className = "history-item-meta";

		if (item.format && item.format !== "unknown") {
			const badge = document.createElement("span");
			badge.className = "history-format";
			badge.textContent = item.format === "auto" ? t("auto") : item.format.toUpperCase();
			meta.appendChild(badge);
		}
		const details = [];
		if (item.fileSize > 0) details.push(formatFileSize(item.fileSize));
		if (item.duration > 0) details.push(formatDuration(item.duration));
		if (day) {
			if (!grouped) details.push(day);
			details.push(time.format(item.date));
		}
		meta.append(details.join(" · "));

		info.appendChild(meta);
		itemDiv.appendChild(info);

		const actions = document.createElement("div");
		actions.className = "history-item-actions";

		if (item.filePath) {
			actions.append(iconButton("open-file-btn", t("historyReveal"),
				'<path d="M3 19V5a1 1 0 0 1 1-1h5l2 3h9a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1ZM3 10h18"/>'));
		}
		if (item.url && clipboard) {
			actions.append(iconButton("copy-url-btn", t("copyUrl"),
				'<path d="m9 15 6-6m-5-2 2-2a5 5 0 1 1 7 7l-2 2m-3 3-2 2a5 5 0 1 1-7-7l2-2"/>'));
		}
		const more = iconButton("history-more", t("moreOptions"), '<use href="#historyDots"/>');
		const menu = document.createElement("div");
		menu.className = "history-menu";
		menu.popover = "auto";
		more.popoverTargetElement = menu;
		const deleteBtn = document.createElement("button");
		deleteBtn.className = "delete-btn";
		deleteBtn.autofocus = true;
		deleteBtn.textContent = t("historyRemove");
		menu.append(deleteBtn);
		actions.append(more, menu);

		itemDiv.appendChild(actions);
		container.appendChild(itemDiv);
	});

	if (historyItems.length <= pageSize) return;
	const pages = document.createElement("div");
	pages.className = "history-pages";
	for (let i = 0; i < Math.ceil(historyItems.length / pageSize); i++) {
		const button = document.createElement("button");
		button.textContent = String(i + 1);
		button.dataset.page = i;
		if (i === pageIndex) button.setAttribute("aria-current", "page");
		pages.appendChild(button);
	}
	container.appendChild(pages);
}

list.addEventListener("click", async (event) => {
	const button = event.target.closest("button");
	if (!button) return;
	button.closest("[popover]")?.hidePopover();
	if (button.dataset.page !== undefined) {
		pageIndex = Number(button.dataset.page);
		renderHistory(filteredHistory);
		view.scrollIntoView({ block: "start" });
		return;
	}
	const item = filteredHistory[button.closest(".history-item")?.dataset.index];
	if (!item) return;
	if (button.matches(".copy-url-btn")) {
		await clipboard.writeText(item.url);
		showPopup(t("urlCopiedToClipboard"));
	} else if (button.matches(".open-file-btn")) {
		const result = await ipcRenderer.invoke("show-file", item.filePath);
		if (!result.success) showPopup(t("fileDoesNotExist"));
	} else if (button.matches(".delete-btn")) {
		try {
			await ipcRenderer.invoke("delete-history-item", item.id);
			loadHistory();
		} catch (error) {
			showError(historyError, error, {fallback: "failedToDeleteHistoryItem"});
			historyError.scrollIntoView({block: "nearest"});
		}
	}
});

function formatFileSize(bytes) {
	if (!bytes || bytes === 0) return "0 B";
	const k = 1024;
	const sizes = ["B", "KB", "MB", "GB", "TB", "PB"];
	const i = Math.min(Math.floor(Math.log(bytes) / Math.log(k)), sizes.length - 1);
	return Math.round((bytes / Math.pow(k, i)) * 100) / 100 + " " + sizes[i];
}

function formatDuration(seconds) {
	const h = Math.floor(seconds / 3600);
	const m = Math.floor((seconds % 3600) / 60);
	const s = Math.floor(seconds % 60);
	const pad = value => String(value).padStart(2, "0");
	return h ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
}

export function updateStats() {
	if (!ipcRenderer || !ipcRenderer.invoke) return;
	ipcRenderer
		.invoke("get-download-stats")
		.then((stats) => {
			const statsContainer = document.getElementById("statsContainer");
			if (!statsContainer) return;
			statsContainer.innerHTML = "";

			const createStatCard = (title, value) => {
				const card = document.createElement("div");
				card.className = "stat-card";
				const titleElement = document.createElement("h3");
				titleElement.textContent = title;
				const valueElement = document.createElement("div");
				valueElement.className = "value";
				valueElement.textContent = value;
				card.appendChild(titleElement);
				card.appendChild(valueElement);
				return card;
			};

			const mostCommonFormat =
				stats.byFormat && Object.keys(stats.byFormat).length > 0
					? Object.entries(stats.byFormat)
							.sort((a, b) => b[1] - a[1])[0][0]
							.toUpperCase()
					: "N/A";

			statsContainer.appendChild(
				createStatCard(
					t("totalDownloads", "Total Downloads"),
					stats.totalDownloads || 0,
				),
			);
			statsContainer.appendChild(
				createStatCard(
					t("totalSize", "Total Size"),
					formatFileSize(stats.totalSize || 0),
				),
			);
			statsContainer.appendChild(
				createStatCard(
					t("mostCommonFormat", "Most Common Format"),
					mostCommonFormat,
				),
			);
		})
		.catch(() => {});
}

function initHistory() {
	document.addEventListener("keydown", event => {
		if (view.classList.contains("active") && (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "f") {
			event.preventDefault();
			searchBox.select();
			searchBox.focus();
		}
	});
	sort.addEventListener("change", filterHistory);
	const types = view.querySelectorAll(".history-types button");
	for (const button of types) {
		button.addEventListener("click", () => {
			mediaType = button.dataset.type;
			for (const option of types) option.setAttribute("aria-pressed", option === button);
			updateFormats();
			filterHistory();
		});
	}
	const clearAllBtn = document.getElementById("clearAllBtn");

	searchBox.addEventListener("input", () => {
		clearTimeout(searchTimer);
		searchTimer = setTimeout(filterHistory, 125);
	});
	formatFilter.addEventListener("change", filterHistory);
	if (clearAllBtn) {
		clearAllBtn.addEventListener("click", async () => {
			clearAllBtn.closest("[popover]").hidePopover();
			const confirmed = await showConfirmDialog(
				t(
					"confirmClearAllHistory",
					"Are you sure you want to clear all download history? This cannot be undone!",
				),
				t("clearAllHistory", "Clear All History"),
			);
			if (confirmed) {
				ipcRenderer
					.invoke("clear-all-history")
					.then(() => {
						loadHistory();
					})
					.catch(error => showError(historyError, error, {fallback: "errorHistory"}));
			}
		});
	}
}
initHistory();

document.addEventListener("translations-loaded", () => {
	if (allHistory && allHistory.length > 0) {
		updateFormats();
		filterHistory();
		updateStats();
	}
});

window.loadHistory = loadHistory;
