/**
 * Download History UI Renderer for Single Page Application
 */

import { showPopup } from "./utils.js";

const { ipcRenderer, clipboard } = window.electronAPI || {};

let allHistory = [];
const pageSize = 50;
let filteredHistory = [];
let pageIndex = 0;
let previousSearchTerm = "";
let previousFormat = "";
let searchTimer;
let requestId = 0;
const view = document.getElementById("view-history");
const list = document.getElementById("historyListContainer");

view.addEventListener("view-hidden", () => {
	requestId++;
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
	ipcRenderer
		.invoke("get-download-history")
		.then((history) => {
			if (request !== requestId) return;
			allHistory = history || [];
			filterHistory();
			updateStats();
		})
		.catch((error) => {
			console.error("Failed to load download history:", error);
		});
}

export function filterHistory() {
	const searchInput = document.getElementById("searchBox");
	const formatSelect = document.getElementById("formatFilter");
	const searchTerm = searchInput ? searchInput.value.toLowerCase() : "";
	const format = formatSelect ? formatSelect.value.toLowerCase() : "";

	filteredHistory = allHistory.filter((item) => {
		const matchesSearch =
			!searchTerm ||
			(item.title && item.title.toLowerCase().includes(searchTerm)) ||
			(item.url && item.url.toLowerCase().includes(searchTerm));

		const matchesFormat =
			!format || (item.format && item.format.toLowerCase() === format);

		return matchesSearch && matchesFormat;
	});

	if (searchTerm !== previousSearchTerm || format !== previousFormat) {
		pageIndex = 0;
		previousSearchTerm = searchTerm;
		previousFormat = format;
	}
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

export function renderHistory(historyItems) {
	const container = document.getElementById("historyListContainer");
	if (!container) return;

	container.innerHTML = "";

	if (!historyItems || historyItems.length === 0) {
		const emptyState = document.createElement("div");
		emptyState.className = "empty-state-card history-empty";
		const hasHistory = allHistory.length > 0;

		const icon = document.createElement("div");
		icon.className = "empty-state-icon";
		icon.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" width="48" height="48">
			<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path>
			<polyline points="7 10 12 15 17 10"></polyline>
			<line x1="12" y1="15" x2="12" y2="3"></line>
		</svg>`;

		const heading = document.createElement("h3");
		heading.setAttribute("role", "status");
		heading.textContent = hasHistory
			? t("noResultsFound", "No results found.")
			: t("noDownloadsYet", "No downloads yet");

		emptyState.append(icon, heading);
		if (hasHistory) {
			const resetButton = document.createElement("button");
			resetButton.type = "button";
			resetButton.className = "history-clear-filters";
			resetButton.textContent = t("clearHistoryFilters", "Clear filters");
			resetButton.addEventListener("click", () => {
				const searchBox = document.getElementById("searchBox");
				document.getElementById("formatFilter").value = "";
				searchBox.value = "";
				clearTimeout(searchTimer);
				filterHistory();
				searchBox.focus();
			});
			emptyState.appendChild(resetButton);
		} else {
			const text = document.createElement("p");
			text.textContent = t(
				"downloadHistoryPlaceholder",
				"Your download history will appear here",
			);
			emptyState.appendChild(text);
		}
		container.appendChild(emptyState);
		return;
	}

	const start = pageIndex * pageSize;
	historyItems.slice(start, start + pageSize).forEach((item, index) => {
		const itemDiv = document.createElement("div");
		itemDiv.className = "history-item";
		itemDiv.dataset.id = item.id;
		itemDiv.dataset.index = start + index;

		const thumbnail = document.createElement(item.thumbnail ? "img" : "div");
		thumbnail.className = "history-item-thumbnail";
		if (item.thumbnail) {
			thumbnail.loading = "lazy";
			thumbnail.src = item.thumbnail;
			thumbnail.alt = "thumbnail";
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

		const formatSpan = document.createElement("span");
		formatSpan.textContent = `${t("format", "Format")}: `;
		const formatStrong = document.createElement("strong");
		formatStrong.textContent = item.format || "unknown";
		formatSpan.appendChild(formatStrong);
		meta.appendChild(formatSpan);

		const sizeSpan = document.createElement("span");
		sizeSpan.textContent = `${t("size", "Size")}: `;
		const sizeStrong = document.createElement("strong");
		sizeStrong.textContent = formatFileSize(item.fileSize);
		sizeSpan.appendChild(sizeStrong);
		meta.appendChild(sizeSpan);

		const dateSpan = document.createElement("span");
		dateSpan.textContent = `${t("date", "Date")}: `;
		const dateStrong = document.createElement("strong");
		dateStrong.textContent = item.downloadDate
			? new Date(item.downloadDate).toLocaleDateString()
			: "N/A";
		dateSpan.appendChild(dateStrong);
		meta.appendChild(dateSpan);

		if (item.duration) {
			const durationSpan = document.createElement("span");
			durationSpan.textContent = `${t("duration", "Duration")}: `;
			const durationStrong = document.createElement("strong");
			durationStrong.textContent = formatDuration(item.duration);
			durationSpan.appendChild(durationStrong);
			meta.appendChild(durationSpan);
		}

		info.appendChild(meta);
		itemDiv.appendChild(info);

		const actions = document.createElement("div");
		actions.className = "history-item-actions";

		if (item.url && clipboard) {
			const copyBtn = document.createElement("button");
			copyBtn.className = "copy-url-btn";
			copyBtn.textContent = t("copyUrl", "Copy URL");
			actions.appendChild(copyBtn);
		}

		if (item.filePath) {
			const openBtn = document.createElement("button");
			openBtn.className = "open-file-btn";
			openBtn.textContent = t("open", "Open");
			actions.appendChild(openBtn);
		}

		const deleteBtn = document.createElement("button");
		deleteBtn.className = "delete-btn";
		deleteBtn.textContent = t("delete", "Delete");
		actions.appendChild(deleteBtn);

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
		await ipcRenderer.invoke("show-file", item.filePath);
	} else if (button.matches(".delete-btn") && await showConfirmDialog(
		t("confirmDeleteHistoryItem"), t("delete"),
	)) {
		await ipcRenderer.invoke("delete-history-item", item.id);
		loadHistory();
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
	if (h > 0) return `${h}h ${m}m`;
	if (m > 0) return `${m}m ${s}s`;
	return `${s}s`;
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
	const searchBox = document.getElementById("searchBox");
	const formatFilter = document.getElementById("formatFilter");
	const clearAllBtn = document.getElementById("clearAllBtn");

	if (searchBox) searchBox.addEventListener("input", () => {
		clearTimeout(searchTimer);
		searchTimer = setTimeout(filterHistory, 125);
	});
	if (formatFilter) formatFilter.addEventListener("change", filterHistory);
	if (clearAllBtn) {
		clearAllBtn.addEventListener("click", async () => {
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
					.catch((err) => console.error("Failed to clear history:", err));
			}
		});
	}
}
initHistory();

document.addEventListener("translations-loaded", () => {
	if (allHistory && allHistory.length > 0) {
		filterHistory();
		updateStats();
	}
});

window.loadHistory = loadHistory;
