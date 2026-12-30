/**
 * Subscriptions view UI
 */

import { showError } from "./errors.js";

const view = document.getElementById("view-subscriptions");
const listEl = document.getElementById("subsList");
const addForm = document.getElementById("subsAddForm");
const urlInput = document.getElementById("subsUrlInput");
const nameInput = document.getElementById("subsNameInput");
const directoryInput = document.getElementById("subsDirectoryInput");
const pickDirectoryBtn = document.getElementById("subsPickDirectoryBtn");
const addBtn = document.getElementById("subsAddBtn");
const addErrorEl = document.getElementById("subsAddError");
const addStatusEl = document.getElementById("subsAddStatus");
const addToggle = document.getElementById("subsAddToggle");
const addBody = document.getElementById("subsAddBody");
const initialScope = document.getElementById("subsInitialScope");
const cancelEdit = document.getElementById("subsCancelEdit");
const backupBtn = document.getElementById("subsBackupBtn");
const importBtn = document.getElementById("subsImportBtn");
const backupStatusEl = document.getElementById("subsBackupStatus");
const backupErrorEl = document.getElementById("subsBackupError");
const fields = addForm.elements;
const confirmDialog = document.getElementById("subsConfirmDialog");
const confirmMessage = document.getElementById("subsConfirmMessage");
const confirmError = document.getElementById("subsConfirmError");
const confirmCancelBtn = document.getElementById("subsConfirmCancel");
const confirmRemoveBtn = document.getElementById("subsConfirmRemove");

const api = window.electronAPI.subscriptions;
const t = (key) => window.i18n.__(key);
const DEFAULT_INTERVAL_MINUTES = 60;
const INTERVAL_VALUES = [0, 30, 60, 120, 360, 720, 1440, 10080];
const INTERVAL_KEYS = {
	0: "intervalManual",
	30: "interval30",
	60: "interval60",
	120: "interval120",
	360: "interval360",
	720: "interval720",
	1440: "interval1440",
	10080: "interval10080",
};

const state = {
	items: [],
	loaded: false,
	loading: true,
	loadError: "",
	drafts: new Map(),
	errors: new Map(),
	notices: new Map(),
	scans: new Map(),
	busy: new Set(),
	addError: "",
	addStatus: "",
	addSubmitting: false,
	addPicking: false,
	addOpen: true,
	addOpenTouched: false,
	editId: null,
	confirmId: null,
	confirmReturnFocus: null,
	backupAction: "",
	backupStatus: "",
	backupError: "",
	focusKey: "",
};

let listRequestId = 0;

function el(tag, className, text) {
	const node = document.createElement(tag);
	if (className) node.className = className;
	if (text !== undefined) node.textContent = text;
	return node;
}

function errorDetail(error) {
	const raw = typeof error === "string" ? error : error?.message || String(error ?? "");
	const detail = raw.replace(/^Error invoking remote method '[^']+':\s*(?:Error:\s*)*/, "") || raw;
	if (["checkFailed", "invalidUrl", "subscriptionUnsupportedSource"].includes(detail)) {
		return t(detail);
	}
	return detail;
}

function errorLine(key, error) {
	return `${t(key)}: ${errorDetail(error)}`;
}

function normalizeInterval(value) {
	const minutes = Number(value);
	return INTERVAL_VALUES.includes(minutes) ? minutes : DEFAULT_INTERVAL_MINUTES;
}

function intervalLabel(value) {
	return t(INTERVAL_KEYS[normalizeInterval(value)]);
}

function itemDisplayName(item) {
	const name = typeof item?.name === "string" ? item.name.trim() : "";
	const title = typeof item?.title === "string" ? item.title.trim() : "";
	const url = typeof item?.url === "string" ? item.url.trim() : "";
	return name || title || url || t("subscriptions");
}

function setBusy(id, action, busy) {
	const key = `${id}:${action}`;
	if (busy) state.busy.add(key);
	else state.busy.delete(key);
}

function isBusy(id, action) {
	return state.busy.has(`${id}:${action}`);
}

function findItem(id) {
	return state.items.find((item) => String(item.id) === String(id));
}

function makeButton(text, className, action, id, focusKey, disabled = false) {
	const button = el("button", className, text);
	button.type = "button";
	button.dataset.action = action;
	if (id !== undefined) button.dataset.id = String(id);
	if (focusKey) button.dataset.focusKey = focusKey;
	button.disabled = disabled;
	return button;
}

function spinner() {
	const node = el("span", "subs-spinner");
	node.setAttribute("aria-hidden", "true");
	return node;
}

function statusInfo(item) {
	const status = typeof item.status === "string" ? item.status : "idle";
	if (status === "error") return ["error", t("statusError")];
	if (!item.enabled) return ["paused", t("paused")];
	const labels = {
		checking: ["checking", "statusChecking"],
		downloading: ["downloading", "statusDownloading"],
		scanning: ["scanning", "statusScanning"],
		idle: ["idle", "statusIdle"],
	};
	const [className, key] = labels[status] || labels.idle;
	return [className, t(key)];
}

function formatLastChecked(value) {
	const date = new Date(Number(value));
	return value === null || value === undefined || value === "" || Number.isNaN(date.getTime())
		? t("neverChecked")
		: date.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

function renderMetaItem(label, value) {
	const item = el("div", "subs-meta-item");
	item.append(el("dt", "subs-meta-label", t(label)), el("dd", "subs-meta-value", value));
	return item;
}

function cleanupState() {
	const ids = new Set(state.items.map((item) => String(item.id)));
	for (const map of [state.drafts, state.errors, state.notices, state.scans]) {
		for (const key of map.keys()) if (!ids.has(key)) map.delete(key);
	}
	for (const key of state.busy) {
		if (!ids.has(key.slice(0, key.lastIndexOf(":")))) state.busy.delete(key);
	}
}

function renderAddState() {
	addBtn.disabled = state.addSubmitting;
	pickDirectoryBtn.disabled = state.addSubmitting || state.addPicking;
	urlInput.readOnly = state.editId !== null;
	urlInput.disabled = state.addSubmitting;
	nameInput.disabled = state.addSubmitting;
	directoryInput.disabled = state.addSubmitting;
	fields.intervalMinutes.disabled = state.addSubmitting;
	initialScope.hidden = state.editId !== null;
	cancelEdit.hidden = state.editId === null;
	cancelEdit.disabled = state.addSubmitting;
	const addLabel = addToggle.querySelector(".subs-disclosure-label") || addToggle.querySelector("span");
	if (addLabel) addLabel.textContent = t(state.editId ? "configureSubscription" : "addSubscription");
	addBtn.textContent = t(state.editId ? "saveSubscriptionSettings" : "addSubscription");
	addBtn.setAttribute("aria-busy", String(state.addSubmitting));
	pickDirectoryBtn.setAttribute("aria-busy", String(state.addPicking));
	addToggle.setAttribute("aria-expanded", String(state.addOpen));
	addBody.classList.toggle("is-open", state.addOpen);
	addBody.inert = !state.addOpen;
	addErrorEl.hidden = !state.addError;
	addErrorEl.textContent = state.addError;
	addStatusEl.hidden = !state.addStatus;
	addStatusEl.textContent = state.addStatus;
}

function updateFormatFields(format = fields.format.value, quality = fields.quality.value) {
	const audio = fields.mediaType.value === "audio";
	const formats = audio ? ["m4a", "mp3", "opus", "flac", "wav"] : ["auto", "mp4", "mkv", "webm"];
	const qualities = audio
		? (["flac", "wav"].includes(format) ? ["best"] : ["best", "96", "128", "192", "256", "320"])
		: ["best", "144", "240", "360", "480", "720", "1080", "1440", "2160", "4320"];
	fields.format.replaceChildren(...formats.map((value) =>
		new Option(value === "auto" ? t("subscriptionAutomatic") : value.toUpperCase(), value)));
	fields.quality.replaceChildren(...qualities.map((value) =>
		new Option(value === "best" ? t("best") : (audio ? `${value} kbps` : `${value}p`), value)));
	fields.format.value = formats.includes(format) ? format : formats[0];
	fields.quality.value = qualities.includes(quality) ? quality : qualities[0];
	for (const label of addForm.querySelectorAll("[data-subs-video]")) label.hidden = audio;
}

function configureSubscription(item) {
	state.editId = item.id;
	state.addOpen = true;
	state.addOpenTouched = true;
	state.addStatus = "";
	state.addError = "";
	fields.subscriptionName.value = typeof item.name === "string" ? item.name : "";
	fields.intervalMinutes.value = String(normalizeInterval(item.intervalMinutes));
	urlInput.value = item.url;
	directoryInput.value = item.directory;
	const options = item.downloadOptions ?? {};
	fields.mediaType.value = options.type ?? "video";
	updateFormatFields(options.format ?? "auto", options.quality ?? "best");
	fields.codec.value = options.codec ?? "auto";
	fields.frameRate.value = options.frameRate ?? "best";
	fields.audioLanguage.value = options.audioLanguage ?? "";
	fields.subtitles.value = options.subtitles ?? "";
	renderAddState();
	fields.mediaType.focus();
}

function resetSubscriptionForm() {
	state.editId = null;
	addForm.reset();
	fields.subscriptionName.value = "";
	fields.intervalMinutes.value = String(DEFAULT_INTERVAL_MINUTES);
	updateFormatFields("auto", "best");
}

function renderStateCard(className, role, heading, detail, action, actionText) {
	const card = el("div", `subs-state ${className}`);
	if (role) card.setAttribute("role", role);
	if (className.includes("loading")) card.append(spinner());
	card.append(el("h3", "subs-state-title", heading));
	if (detail) card.append(el("p", "subs-state-detail", detail));
	if (action) card.append(makeButton(actionText, "subs-btn primary", action, undefined, "state-retry"));
	return card;
}

function scanPanelRoot(id) {
	return Array.from(listEl.querySelectorAll(".subs-card"))
		.find((card) => card.dataset.id === String(id))
		?.querySelector(".subs-scan-panel") || null;
}

function syncScanControls(id) {
	const scan = state.scans.get(String(id));
	const root = scanPanelRoot(id);
	if (!scan || !root || !Array.isArray(scan.videos)) return;
	root.querySelectorAll("input[data-scan-video]").forEach((checkbox) => {
		checkbox.checked = scan.selected.has(Number(checkbox.dataset.videoIndex));
	});
	const count = root.querySelector("[data-scan-count]");
	if (count) count.textContent = `${scan.selected.size} ${t("selectedCount")}`;
	const selectAll = root.querySelector('[data-action="scan-select-all"]');
	const selectNone = root.querySelector('[data-action="scan-select-none"]');
	if (selectAll) selectAll.disabled = scan.selected.size === scan.videos.length;
	if (selectNone) selectNone.disabled = scan.selected.size === 0;
	const queue = root.querySelector('[data-action="backfill"]');
	if (queue) {
		queue.disabled = scan.queueing || scan.selected.size === 0;
		queue.textContent = scan.queueing
			? t("processing")
			: `${t("downloadSelected")} (${scan.selected.size})`;
		queue.setAttribute("aria-busy", String(scan.queueing));
	}
}

function renderScanPanel(id) {
	const scan = state.scans.get(String(id));
	const panel = el("div", "subs-scan-panel");
	panel.tabIndex = -1;
	panel.dataset.focusKey = `scan-panel-${id}`;

	if (scan.loading) {
		panel.classList.add("subs-scan-loading");
		panel.setAttribute("role", "status");
		panel.append(spinner(), el("span", "subs-scan-status", t("statusScanning")));
		return panel;
	}

	const videos = Array.isArray(scan.videos) ? scan.videos : [];
	panel.append(el(
		"h4",
		"subs-scan-title",
		videos.length ? `${t("scanResultsTitle")} (${videos.length})` : t("scanResultsTitle"),
	));

	if (scan.error) {
		const errorBox = el("div");
		errorBox.id = `scanError-${id}`;
		showError(errorBox, scan.error, {fallback: "scanFailed"});
		panel.append(errorBox);
		const actions = el("div", "subs-scan-actions");
		actions.append(
			makeButton(t("retry"), "subs-btn secondary small", "scan", id, `scan-${id}`, isBusy(id, "scan")),
			makeButton(t("close"), "subs-btn secondary small", "close-scan", id, `close-scan-${id}`),
		);
		panel.append(actions);
		return panel;
	}

	if (videos.length === 0) {
		panel.append(el("p", "subs-scan-message", t("scanNoVideos")));
		panel.append(makeButton(t("close"), "subs-btn secondary small", "close-scan", id, `close-scan-${id}`));
		return panel;
	}

	const toolbar = el("div", "subs-scan-toolbar");
	toolbar.append(
		makeButton(t("selectAll"), "subs-btn secondary small", "scan-select-all", id, `scan-all-${id}`),
		makeButton(t("deselectAll"), "subs-btn secondary small", "scan-select-none", id, `scan-none-${id}`),
		el("span", "subs-scan-count", `${scan.selected.size} ${t("selectedCount")}`),
	);
	toolbar.lastElementChild.dataset.scanCount = "true";
	toolbar.querySelector('[data-action="scan-select-all"]').disabled = scan.selected.size === videos.length;
	toolbar.querySelector('[data-action="scan-select-none"]').disabled = scan.selected.size === 0;
	panel.append(toolbar);

	const pageSize = 50;
	const start = scan.page * pageSize;
	const list = el("div", "subs-scan-videos");
	for (let index = start; index < Math.min(start + pageSize, videos.length); index++) {
		const video = videos[index];
		const label = el("label", "subs-scan-video");
		const checkbox = document.createElement("input");
		checkbox.type = "checkbox";
		checkbox.className = "subs-scan-checkbox";
		checkbox.checked = scan.selected.has(index);
		checkbox.disabled = scan.queueing;
		checkbox.dataset.scanVideo = "true";
		checkbox.dataset.id = String(id);
		checkbox.dataset.videoIndex = String(index);
		checkbox.dataset.focusKey = `scan-video-${id}-${index}`;

		const text = el("span", "subs-scan-video-text");
		const titleText = String(video.title || video.url || video.id || "");
		const title = el("span", "subs-scan-video-title", titleText);
		title.title = titleText;
		text.append(title);
		if (video.url) {
			const url = el("span", "subs-scan-video-url", String(video.url));
			url.title = String(video.url);
			text.append(url);
		}
		label.append(checkbox, text);
		list.append(label);
	}
	panel.append(list);
	if (videos.length > pageSize) {
		const pages = el("div", "history-pages");
		const last = Math.ceil(videos.length / pageSize) - 1;
		const first = Math.max(0, Math.min(scan.page - 2, last - 4));
		const end = Math.min(last, first + 4);
		function addPage(page) {
			const button = makeButton(String(page + 1), "", "scan-page", id, `scan-page-${id}-${page}`);
			button.dataset.page = page;
			if (page === scan.page) button.setAttribute("aria-current", "page");
			pages.append(button);
		}
		if (first > 0) addPage(0);
		if (first > 1) pages.append("…");
		for (let page = first; page <= end; page++) addPage(page);
		if (end < last - 1) pages.append("…");
		if (end < last) addPage(last);
		panel.append(pages);
	}

	if (scan.queueError) {
		const errorBox = el("p", "subs-inline-error", scan.queueError);
		errorBox.setAttribute("role", "alert");
		panel.append(errorBox);
	}

	const actions = el("div", "subs-scan-actions");
	const queue = makeButton(
		scan.queueing ? t("processing") : `${t("downloadSelected")} (${scan.selected.size})`,
		"subs-btn primary",
		"backfill",
		id,
		`queue-${id}`,
		scan.queueing || scan.selected.size === 0,
	);
	queue.setAttribute("aria-busy", String(scan.queueing));
	actions.append(
		queue,
		makeButton(t("close"), "subs-btn secondary", "close-scan", id, `close-scan-${id}`, scan.queueing),
	);
	panel.append(actions);
	return panel;
}

function renderItem(item) {
	const id = String(item.id);
	const card = el("article", "subs-card");
	card.dataset.id = id;

	const heading = el("div", "subs-card-heading");
	const titleText = itemDisplayName(item);
	const title = el("h3", "subs-item-title", titleText);
	title.title = titleText;
	heading.append(title);
	if (item.url && item.url !== titleText) {
		const url = el("span", "subs-item-url", String(item.url));
		url.title = String(item.url);
		heading.append(url);
	}
	const [statusClass, statusLabel] = statusInfo(item);
	const badge = el("span", `subs-status-badge subs-status-${statusClass}`, statusLabel);
	badge.dataset.status = String(item.status || "idle");
	const header = el("div", "subs-card-header");
	header.append(heading, badge);
	card.append(header);

	const meta = el("dl", "subs-card-meta");
	const pending = Number.isFinite(Number(item.pendingCount)) ? Math.max(0, Number(item.pendingCount)) : 0;
	meta.append(
		renderMetaItem("lastChecked", formatLastChecked(item.lastCheckedAt)),
		renderMetaItem("pendingCount", pending.toLocaleString()),
		renderMetaItem("subscriptionInterval", intervalLabel(item.intervalMinutes)),
	);
	card.append(meta);

	const dirBusy = isBusy(id, "pick") || isBusy(id, "directory");
	const dirInput = document.createElement("input");
	dirInput.type = "text";
	dirInput.className = "subs-input";
	dirInput.autocomplete = "off";
	dirInput.spellcheck = false;
	dirInput.value = state.drafts.has(id) ? state.drafts.get(id) : String(item.directory || "");
	dirInput.disabled = dirBusy;
	dirInput.dataset.dirInput = "true";
	dirInput.dataset.id = id;
	dirInput.dataset.focusKey = `dir-${id}`;
	dirInput.setAttribute("aria-label", `${t("destinationFolder")}: ${titleText}`);

	const dirty = dirInput.value.trim() !== String(item.directory || "");
	const openFolder = makeButton("", "subs-btn secondary subs-open-folder", "open-dir", id, `open-dir-${id}`,
		!item.directory || dirBusy || isBusy(id, "open-dir"));
	const openLabel = t("openDownloadFolder");
	openFolder.title = openLabel;
	openFolder.setAttribute("aria-label", openLabel);
	openFolder.innerHTML = '<svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M20 13v5a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2h4l2 2h3"/><path d="M14 12l8-8m-6 0h6v6"/></svg>';
	const folderField = el("div", "subs-folder-field");
	folderField.append(dirInput, openFolder);
	const controls = el("div", "subs-path-row");
	controls.append(
		folderField,
		makeButton(t("chooseFolder"), "subs-btn secondary", "browse-dir", id, `browse-${id}`, dirBusy),
		makeButton(t("saveFolder"), "subs-btn secondary", "save-dir", id, `save-${id}`, dirBusy || !dirty),
	);
	const dirRow = el("div", "subs-detail-row");
	dirRow.append(el("span", "subs-detail-label", t("destinationFolder")), controls);
	card.append(dirRow);

	if (item.error) {
		const errorBox = el("div");
		errorBox.id = `subscriptionError-${id}`;
		showError(errorBox, errorDetail(item.error), {fallback: "checkFailed"});
		card.append(errorBox);
	}
	const actionError = state.errors.get(id);
	if (actionError) {
		const errorBox = el("p", "subs-inline-error", actionError);
		errorBox.setAttribute("role", "alert");
		card.append(errorBox);
	}
	const notice = state.notices.get(id);
	if (notice) {
		const status = el("p", "subs-inline-status", notice);
		status.setAttribute("role", "status");
		card.append(status);
	}

	if (state.scans.has(id)) card.append(renderScanPanel(id));

	const statusName = typeof item.status === "string" ? item.status : "idle";
	const checkBusyStatus = ["checking", "downloading", "scanning"].includes(statusName);
	const scanBusyStatus = ["checking", "scanning"].includes(statusName);
	const actions = el("div", "subs-card-actions");
	actions.append(
		makeButton(t("configureSubscription"), "subs-btn secondary", "configure", id, `configure-${id}`, state.addSubmitting),
		makeButton(
			t("checkNow"),
			"subs-btn secondary",
			"check",
			id,
			`check-${id}`,
			!item.enabled || checkBusyStatus || isBusy(id, "check"),
		),
		makeButton(
			t("scanForVideos"),
			"subs-btn secondary",
			"scan",
			id,
			`scan-${id}`,
			scanBusyStatus || isBusy(id, "scan") || isBusy(id, "backfill"),
		),
		makeButton(
			item.enabled ? t("pause") : t("resume"),
			"subs-btn secondary",
			"toggle",
			id,
			`toggle-${id}`,
			isBusy(id, "toggle"),
		),
		makeButton(
			t("remove"),
			"subs-btn danger-outline",
			"remove",
			id,
			`remove-${id}`,
			isBusy(id, "remove"),
		),
	);
	card.append(actions);
	return card;
}

function restoreFocus(focusKey, selection) {
	if (!focusKey) return;
	const target = Array.from(listEl.querySelectorAll("[data-focus-key]"))
		.find((node) => node.dataset.focusKey === focusKey);
	if (!target || target.disabled) return;
	target.focus({ preventScroll: true });
	if (selection && typeof target.setSelectionRange === "function") {
		try {
			target.setSelectionRange(selection[0], selection[1]);
		} catch (_) {}
	}
}

function renderList(forceFocusKey) {
	if (!view.classList.contains("active")) return;
	const active = document.activeElement;
	const inside = Boolean(active && listEl.contains(active));
	const selection = inside && typeof active.selectionStart === "number"
		? [active.selectionStart, active.selectionEnd]
		: null;
	const focusKey = inside
		? forceFocusKey || active.dataset.focusKey
		: active === document.body ? forceFocusKey || state.focusKey : "";

	listEl.setAttribute("aria-busy", String(state.loading && !state.loaded));
	const previousErrors = Array.from(listEl.querySelectorAll(".error-notice"), panel => panel.parentElement);
	listEl.replaceChildren();

	if (state.loading && !state.loaded) {
		listEl.append(renderStateCard(
			"subs-state-loading",
			"status",
			t("loadingSubscriptions"),
		));
	} else if (state.loadError && state.items.length === 0) {
		listEl.append(renderStateCard(
			"subs-state-error",
			"alert",
			t("subscriptionsLoadError"),
			state.loadError,
			"retry-load",
			t("retry"),
		));
	} else if (state.loaded && state.items.length === 0) {
		const empty = el("div", "subs-state subs-state-empty");
		const icon = el("div", "subs-empty-icon");
		icon.setAttribute("aria-hidden", "true");
		icon.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" width="40" height="40"><path d="M4 11a9 9 0 0 1 9 9"/><path d="M4 4a16 16 0 0 1 16 16"/><circle cx="5" cy="19" r="1"/></svg>';
		empty.append(
			icon,
			el("h3", "subs-state-title", t("noSubscriptionsYet")),
			el("p", "subs-state-detail", t("noSubscriptionsHint")),
			makeButton(t("addFirstSubscription"), "subs-btn primary", "focus-url", undefined, "empty-add"),
		);
		listEl.append(empty);
	} else {
		if (state.loadError) {
			const banner = el("div", "subs-error-banner");
			banner.setAttribute("role", "alert");
			banner.append(
				el("span", "subs-error-banner-text", `${t("subscriptionsLoadError")}: ${state.loadError}`),
				makeButton(t("retry"), "subs-btn secondary", "retry-load", undefined, "banner-retry", state.loading),
			);
			listEl.append(banner);
		}
		for (const item of state.items) listEl.append(renderItem(item));
	}

	// Both scan and subscription errors have stable, per-item container IDs.
	for (const previous of previousErrors) {
		const current = document.getElementById(previous.id);
		if (!current || !listEl.contains(current)) continue;
		if (current.querySelector("pre")?.textContent !== previous.querySelector("pre")?.textContent ||
			current.querySelector(".error-message").textContent !== previous.querySelector(".error-message").textContent) continue;
		current.replaceWith(previous);
	}
	if (inside && active.isConnected && !forceFocusKey) active.focus({preventScroll: true});
	else if (focusKey) restoreFocus(focusKey, selection);
}

function renderBackupState() {
	if (!backupBtn || !importBtn) return;
	const busy = state.backupAction !== "";
	backupBtn.disabled = busy;
	importBtn.disabled = busy;
	backupBtn.setAttribute("aria-busy", String(state.backupAction === "export"));
	importBtn.setAttribute("aria-busy", String(state.backupAction === "import"));
	if (backupStatusEl) {
		backupStatusEl.hidden = !state.backupStatus;
		backupStatusEl.textContent = state.backupStatus;
	}
	if (backupErrorEl) {
		backupErrorEl.hidden = !state.backupError;
		backupErrorEl.textContent = state.backupError;
	}
}

async function exportBackup() {
	if (state.backupAction) return;
	state.backupAction = "export";
	state.backupStatus = "";
	state.backupError = "";
	renderBackupState();
	try {
		const saved = await api.exportBackup();
		if (saved === true) state.backupStatus = t("subscriptionsBackupExported");
	} catch (error) {
		state.backupError = errorLine("subscriptionsBackupExportFailed", error);
	} finally {
		state.backupAction = "";
		renderBackupState();
		backupBtn?.focus({ preventScroll: true });
	}
}

async function importBackup() {
	if (state.backupAction) return;
	state.backupAction = "import";
	state.backupStatus = "";
	state.backupError = "";
	renderBackupState();
	try {
		const result = await api.importBackup();
		if (result && typeof result === "object") {
			const imported = Number(result.imported) || 0;
			const skipped = Number(result.skipped) || 0;
			state.backupStatus = t("subscriptionsBackupImportedPaused")
				.replace("{imported}", String(imported))
				.replace("{skipped}", String(skipped));
			if (imported > 0) state.backupStatus += ` ${t("subscriptionsBackupFreshBaseline")}`;
			await loadSubscriptions({ silent: true });
		}
	} catch (error) {
		state.backupError = errorLine("subscriptionsBackupImportFailed", error);
	} finally {
		state.backupAction = "";
		renderBackupState();
		importBtn?.focus({ preventScroll: true });
	}
}

function render() {
	if (!view) return;
	renderBackupState();
	renderAddState();
	renderList();
}

async function loadSubscriptions({ silent = false } = {}) {
	const request = ++listRequestId;
	state.loading = true;
	state.loadError = "";
	if (!silent) state.addStatus = "";
	listEl?.setAttribute("aria-busy", "true");
	if (!state.loaded) render();
	try {
		const items = await api.list();
		if (request !== listRequestId) return;
		state.items = Array.isArray(items) ? items : [];
		if (state.items.length === 0) state.addOpen = true;
		else if (!state.addOpenTouched) state.addOpen = false;
		state.loaded = true;
		state.loading = false;
		cleanupState();
		render();
	} catch (error) {
		if (request !== listRequestId) return;
		state.loading = false;
		state.loadError = errorDetail(error);
		state.loaded = true;
		render();
	}
}

async function runItemAction(id, action, operation, { errorKey, focusKey } = {}) {
	const key = String(id);
	if (isBusy(key, action)) return;
	setBusy(key, action, true);
	state.errors.delete(key);
	state.notices.delete(key);
	renderList();
	try {
		await operation();
	} catch (error) {
		state.errors.set(key, errorLine(errorKey, error));
	} finally {
		setBusy(key, action, false);
		renderList(focusKey);
	}
}

function saveDirectory(id, value) {
	const item = findItem(id);
	const key = String(id);
	if (!item || isBusy(key, "directory")) return;
	const directory = String(value ?? "").trim();
	if (!directory) {
		state.errors.set(key, t("directoryRequired"));
		renderList(`dir-${key}`);
		return;
	}
	if (directory === String(item.directory || "")) {
		state.drafts.delete(key);
		renderList(`dir-${key}`);
		return;
	}
	runItemAction(key, "directory", async () => {
		await api.update(key, { directory });
		state.drafts.delete(key);
	}, { errorKey: "updateFailed", focusKey: `dir-${key}` });
}

async function pickDirectoryForAdd() {
	if (state.addPicking || state.addSubmitting) return;
	state.addPicking = true;
	state.addError = "";
	renderAddState();
	try {
		const picked = await api.pickDirectory(directoryInput.value.trim() || undefined);
		if (typeof picked === "string" && picked.trim()) {
			directoryInput.value = picked;
			if (state.addError) {
				state.addError = "";
				renderAddState();
			}
		}
	} catch (error) {
		state.addError = errorLine("chooseFolderFailed", error);
	} finally {
		state.addPicking = false;
		renderAddState();
		pickDirectoryBtn.focus();
	}
}

async function pickDirectoryForItem(id) {
	const key = String(id);
	const item = findItem(key);
	if (!item || isBusy(key, "pick") || isBusy(key, "directory")) return;
	setBusy(key, "pick", true);
	state.errors.delete(key);
	try {
		const current = state.drafts.has(key) ? state.drafts.get(key) : String(item.directory || "");
		const picked = await api.pickDirectory(current.trim() || undefined);
		if (typeof picked === "string" && picked.trim()) {
			state.drafts.set(key, picked);
			setBusy(key, "pick", false);
			saveDirectory(key, picked);
			return;
		}
	} catch (error) {
		state.errors.set(key, errorLine("chooseFolderFailed", error));
	} finally {
		setBusy(key, "pick", false);
	}
	renderList(`browse-${key}`);
}

function openDirectoryForItem(id) {
	const directory = findItem(id)?.directory;
	if (!directory) return;
	return runItemAction(id, "open-dir", async () => {
		const result = await window.electronAPI.ipcRenderer.invoke("open-folder", directory);
		if (!result.success) throw new Error(result.error);
	}, { errorKey: "unableToAccessDir", focusKey: `open-dir-${id}` });
}

async function toggleEnabled(id) {
	const item = findItem(id);
	if (!item) return;
	await runItemAction(id, "toggle", () => api.update(id, { enabled: !item.enabled }), {
		errorKey: "updateFailed",
	});
}

function checkNow(id) {
	return runItemAction(id, "check", () => api.check(id), { errorKey: "checkFailed" });
}

async function scanForVideos(id) {
	const key = String(id);
	if (isBusy(key, "scan")) return;
	setBusy(key, "scan", true);
	state.errors.delete(key);
	state.notices.delete(key);
	state.scans.set(key, {
		loading: true,
		videos: null,
		selected: new Set(),
		error: "",
		queueing: false,
		queueError: "",
	});
	renderList(`scan-panel-${key}`);
	try {
		const videos = await api.scan(key);
		state.scans.set(key, {
			loading: false,
			videos: Array.isArray(videos) ? videos : [],
			page: 0,
			selected: new Set(),
			error: "",
			queueing: false,
			queueError: "",
		});
	} catch (error) {
		state.scans.set(key, {
			loading: false,
			videos: null,
			selected: new Set(),
			error: errorDetail(error),
			queueing: false,
			queueError: "",
		});
	} finally {
		setBusy(key, "scan", false);
		renderList(`scan-panel-${key}`);
	}
}

async function queueSelectedVideos(id) {
	const key = String(id);
	const scan = state.scans.get(key);
	if (!scan || !Array.isArray(scan.videos) || scan.queueing || scan.selected.size === 0) return;
	if (isBusy(key, "backfill")) return;
	const videoIds = Array.from(scan.selected)
		.sort((a, b) => a - b)
		.map((index) => scan.videos[index]?.id)
		.filter((videoId) => videoId !== undefined && videoId !== null);
	setBusy(key, "backfill", true);
	scan.queueing = true;
	scan.queueError = "";
	renderList(`scan-panel-${key}`);
	let focusKey = `scan-${key}`;
	try {
		await api.backfill(key, videoIds);
		state.scans.delete(key);
		state.errors.delete(key);
		state.notices.set(key, t("scanVideosQueued"));
	} catch (error) {
		scan.queueing = false;
		scan.queueError = errorLine("queueVideosFailed", error);
		focusKey = `queue-${key}`;
	} finally {
		setBusy(key, "backfill", false);
		renderList(focusKey);
	}
}

function openConfirmDialog(item, trigger) {
	state.confirmId = String(item.id);
	state.confirmReturnFocus = trigger || document.activeElement;
	const titleText = itemDisplayName(item);
	confirmMessage.textContent = `${t("removeSubscriptionMessage")} ${titleText}`;
	confirmMessage.title = titleText;
	confirmError.hidden = true;
	confirmError.textContent = "";
	confirmRemoveBtn.disabled = false;
	confirmRemoveBtn.removeAttribute("aria-busy");
	confirmRemoveBtn.textContent = t("remove");
	confirmCancelBtn.disabled = false;
	if (!confirmDialog.open) confirmDialog.showModal();
	confirmCancelBtn.focus();
}

async function confirmRemove() {
	const id = state.confirmId;
	if (id === null || isBusy(id, "remove")) return;
	setBusy(id, "remove", true);
	confirmRemoveBtn.disabled = true;
	confirmRemoveBtn.setAttribute("aria-busy", "true");
	confirmCancelBtn.disabled = true;
	confirmError.hidden = true;
	confirmError.textContent = "";
	try {
		await api.remove(id);
		state.errors.delete(id);
		state.notices.delete(id);
		state.drafts.delete(id);
		confirmRemoveBtn.disabled = false;
		confirmRemoveBtn.removeAttribute("aria-busy");
		confirmCancelBtn.disabled = false;
		confirmDialog.close();
	} catch (error) {
		confirmError.textContent = errorLine("removeSubscriptionFailed", error);
		confirmError.hidden = false;
		confirmRemoveBtn.disabled = false;
		confirmRemoveBtn.removeAttribute("aria-busy");
		confirmCancelBtn.disabled = false;
	} finally {
		setBusy(id, "remove", false);
	}
}

function bindEvents() {
	if (!view || !listEl) return;

	addForm.addEventListener("submit", async (event) => {
		event.preventDefault();
		if (state.addSubmitting) return;
		const name = fields.subscriptionName.value.trim();
		const url = urlInput.value.trim();
		const directory = directoryInput.value.trim();
		const intervalMinutes = normalizeInterval(fields.intervalMinutes.value);
		state.addError = "";
		state.addStatus = "";
		if (!url) {
			state.addError = t("urlRequired");
			renderAddState();
			urlInput.focus();
			return;
		}
		if (!directory) {
			state.addError = t("directoryRequired");
			renderAddState();
			directoryInput.focus();
			return;
		}
		const { mediaType, format, quality, codec, frameRate, audioLanguage, subtitles } = fields;
		const video = mediaType.value === "video";
		if (!audioLanguage.validity.valid || (video && !subtitles.validity.valid)) {
			addForm.querySelector("details").open = true;
			(!audioLanguage.validity.valid ? audioLanguage : subtitles).reportValidity();
			return;
		}
		const downloadOptions = {
			type: mediaType.value,
			format: format.value,
			quality: quality.value,
			codec: codec.value,
			frameRate: frameRate.value,
			audioLanguage: audioLanguage.value,
			subtitles: subtitles.value,
		};
		state.addSubmitting = true;
		renderAddState();
		let succeeded = false;
		try {
			const editing = state.editId !== null;
			if (editing) {
				await api.update(state.editId, { name, intervalMinutes, directory, downloadOptions });
			} else {
				await api.create({
					url,
					directory,
					name,
					intervalMinutes,
					downloadOptions,
					includeExisting: fields.initialScope.value === "all",
				});
			}
			resetSubscriptionForm();
			state.addStatus = t(editing ? "subscriptionSettingsSaved" : "subscriptionAdded");
			state.addOpen = false;
			state.addOpenTouched = false;
			succeeded = true;
		} catch (error) {
			state.addError = errorLine(state.editId ? "updateFailed" : "addSubscriptionFailed", error);
		} finally {
			state.addSubmitting = false;
			renderAddState();
			if (succeeded) addToggle.focus();
			else addBtn.focus();
		}
	});

	const clearAddMessages = () => {
		if (!state.addError && !state.addStatus) return;
		state.addError = "";
		state.addStatus = "";
		renderAddState();
	};
	addToggle.addEventListener("click", () => {
		state.addOpen = !state.addOpen;
		state.addOpenTouched = true;
		renderAddState();
		if (state.addOpen) urlInput.focus();
	});
	urlInput.addEventListener("input", clearAddMessages);
	nameInput.addEventListener("input", clearAddMessages);
	directoryInput.addEventListener("input", clearAddMessages);
	fields.intervalMinutes.addEventListener("change", clearAddMessages);
	pickDirectoryBtn.addEventListener("click", pickDirectoryForAdd);
	backupBtn?.addEventListener("click", exportBackup);
	importBtn?.addEventListener("click", importBackup);
	fields.mediaType.addEventListener("change", () => updateFormatFields("", "best"));
	fields.format.addEventListener("change", () => updateFormatFields());
	cancelEdit.addEventListener("click", () => {
		const id = state.editId;
		resetSubscriptionForm();
		state.addError = "";
		state.addOpen = false;
		renderAddState();
		restoreFocus(`configure-${id}`);
	});

	listEl.addEventListener("click", (event) => {
		const button = event.target.closest("button[data-action]");
		if (!button || button.disabled) return;
		const { action, id } = button.dataset;
		if (action === "retry-load") {
			loadSubscriptions();
		} else if (action === "focus-url") {
			state.addOpen = true;
			state.addOpenTouched = true;
			renderAddState();
			urlInput.focus();
		} else if (action === "configure") {
			const item = findItem(id);
			if (item && !state.addSubmitting) configureSubscription(item);
		} else if (action === "toggle") {
			toggleEnabled(id);
		} else if (action === "check") {
			checkNow(id);
		} else if (action === "scan") {
			scanForVideos(id);
		} else if (action === "scan-page") {
			const scan = state.scans.get(id);
			scan.page = Number(button.dataset.page);
			scanPanelRoot(id).replaceWith(renderScanPanel(id));
			restoreFocus(button.dataset.focusKey);
		} else if (action === "close-scan") {
			state.scans.delete(String(id));
			api.discardScan(id).catch(console.error);
			renderList(`scan-${id}`);
		} else if (action === "scan-select-all" || action === "scan-select-none") {
			const scan = state.scans.get(String(id));
			if (!scan || !Array.isArray(scan.videos)) return;
			scan.selected = action === "scan-select-all"
				? new Set(scan.videos.map((_, index) => index))
				: new Set();
			syncScanControls(id);
			if (button.disabled) {
				const sibling = action === "scan-select-all"
					? scanPanelRoot(id)?.querySelector('[data-action="scan-select-none"]')
					: scanPanelRoot(id)?.querySelector('[data-action="scan-select-all"]');
				sibling?.focus({ preventScroll: true });
			}
		} else if (action === "backfill") {
			queueSelectedVideos(id);
		} else if (action === "browse-dir") {
			pickDirectoryForItem(id);
		} else if (action === "open-dir") {
			openDirectoryForItem(id);
		} else if (action === "save-dir") {
			const input = Array.from(listEl.querySelectorAll("input[data-dir-input]"))
				.find((node) => node.dataset.id === String(id));
			saveDirectory(id, input ? input.value : findItem(id)?.directory);
		} else if (action === "remove") {
			const item = findItem(id);
			if (item) openConfirmDialog(item, button);
		}
	});

	listEl.addEventListener("input", (event) => {
		const input = event.target.closest("input[data-dir-input]");
		if (!input) return;
		const id = String(input.dataset.id);
		state.drafts.set(id, input.value);
		const save = Array.from(listEl.querySelectorAll('button[data-action="save-dir"]'))
			.find((node) => node.dataset.id === id);
		if (save) {
			const busy = isBusy(id, "pick") || isBusy(id, "directory");
			save.disabled = busy || input.value.trim() === String(findItem(id)?.directory || "");
		}
	});

	listEl.addEventListener("keydown", (event) => {
		if (event.key !== "Enter") return;
		const input = event.target.closest("input[data-dir-input]");
		if (!input) return;
		event.preventDefault();
		saveDirectory(input.dataset.id, input.value);
	});

	listEl.addEventListener("change", (event) => {
		const checkbox = event.target.closest("input[data-scan-video]");
		if (!checkbox) return;
		const id = String(checkbox.dataset.id);
		const index = Number(checkbox.dataset.videoIndex);
		const scan = state.scans.get(id);
		if (!scan || !Array.isArray(scan.videos) || !Number.isInteger(index)) return;
		if (checkbox.checked) scan.selected.add(index);
		else scan.selected.delete(index);
		syncScanControls(id);
	});

	document.addEventListener("focusin", (event) => {
		state.focusKey = listEl.contains(event.target) ? (event.target.dataset?.focusKey || "") : "";
	});

	confirmCancelBtn.addEventListener("click", () => confirmDialog.close());
	confirmRemoveBtn.addEventListener("click", confirmRemove);
	confirmDialog.addEventListener("cancel", (event) => {
		if (state.confirmId !== null && isBusy(state.confirmId, "remove")) event.preventDefault();
	});
	confirmDialog.addEventListener("close", () => {
		state.confirmId = null;
		confirmRemoveBtn.disabled = false;
		confirmRemoveBtn.removeAttribute("aria-busy");
		confirmCancelBtn.disabled = false;
		const target = state.confirmReturnFocus;
		state.confirmReturnFocus = null;
		if (target?.isConnected) target.focus();
		else if (view.classList.contains("active")) listEl.focus({ preventScroll: true });
	});

	document.addEventListener("translations-loaded", () => {
		window.i18n.translatePage(view);
		updateFormatFields();
		render();
	});
}

if (view && listEl) {
	updateFormatFields();
	bindEvents();
	view.addEventListener("view-hidden", () => listEl.replaceChildren());
	let refreshFrame = null;
	api.onChange(() => {
		if (refreshFrame !== null || !view.classList.contains("active")) return;
		refreshFrame = requestAnimationFrame(() => {
			refreshFrame = null;
			if (view.classList.contains("active")) loadSubscriptions({ silent: true });
		});
	});
	render();
	window.loadSubscriptions = () => loadSubscriptions({ silent: state.loaded });
}
