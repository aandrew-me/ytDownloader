import {formatTime, getId as $, showPopup} from "./utils.js";
import {clearError, showError} from "./errors.js";

const PAGE_SIZE = 12;
const HISTORY_KEY = "recentYoutubeSearches";
const t = key => window.i18n.__(key);

function element(tag, className, text) {
	const node = document.createElement(tag);
	node.className = className;
	if (text) node.textContent = text;
	return node;
}

function icon(path) {
	const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
	svg.setAttribute("viewBox", "0 0 24 24");
	svg.setAttribute("aria-hidden", "true");
	const shape = document.createElementNS(svg.namespaceURI, "path");
	shape.setAttribute("d", path);
	svg.append(shape);
	return svg;
}

function action(label, path, handler) {
	const button = element("button", "searchAction");
	button.title = label;
	button.setAttribute("aria-label", label);
	button.append(icon(path));
	button.onclick = handler;
	return button;
}

function published(item) {
	if (item.timestamp) return item.timestamp * 1000;
	if (/^\d{8}$/.test(item.upload_date)) {
		const date = item.upload_date;
		return Date.UTC(+date.slice(0, 4), +date.slice(4, 6) - 1, +date.slice(6));
	}
	return 0;
}

function matchesDuration(item, filter) {
	if (filter === "all") return true;
	const seconds = item.duration ?? (item.duration_string?.split(":").reduce((s, n) => s * 60 + Number(n), 0));
	if (!Number.isFinite(seconds)) return false;
	return filter === (seconds < 240 ? "short" : seconds <= 1200 ? "medium" : "long");
}

export function initSearch(fetchPage, download) {
	const input = $("searchQuery");
	const scroll = $("searchScroll");
	const view = $("view-search");
	const results = $("searchResults");
	const recent = $("searchRecent");
	const duration = $("searchDuration");
	const order = $("searchOrder");
	const more = $("searchMore");
	const menu = $("searchMenu");
	let views, dates;
	let moreLabel = "searchLoadMore";
	let entries = null; // An empty array represents a completed search with no matches.
	let history = [];
	let query = "";
	let offset = 0;
	let request = 0;
	let selectedUrl;
	let savedScroll = 0;

	const reset = action("", "M6 6l12 12M18 6 6 18", () => {
		input.value = "";
		search("");
		input.focus();
	});
	reset.type = "button";
	reset.id = "searchReset";
	reset.hidden = true;
	input.after(reset);
	try {
		const saved = JSON.parse(localStorage.getItem(HISTORY_KEY));
		if (Array.isArray(saved)) history = saved.filter(q => typeof q === "string").slice(0, 8);
	} catch {
		// Ignore invalid or unavailable local storage.
	}

	function saveHistory(items) {
		history = items;
		try {
			if (items.length) localStorage.setItem(HISTORY_KEY, JSON.stringify(items));
			else localStorage.removeItem(HISTORY_KEY);
		} catch {
			// Keep searches available for this session.
		}
	}

	function renderHistory() {
		recent.replaceChildren();
		if (!history.length) {
			recent.append(element("p", "searchHint", t("searchHint")));
			return;
		}
		const header = element("div", "recentRow");
		const clear = element("button", "", t("searchClear"));
		clear.onclick = () => {
			saveHistory([]);
			renderHistory();
			input.focus();
		};
		header.append(element("h2", "", t("searchRecent")), clear);
		recent.append(header);
		for (const term of history) {
			const row = element("div", "recentRow");
			const reuse = element("button", "recentTerm", term);
			reuse.prepend(icon("M3 11a9 9 0 1 1 2 7M3 4v7h6M12 7v5l4 2"));
			reuse.onclick = () => {
				input.value = term;
				search(term);
			};
			row.append(reuse, action(t("remove") + " · " + term, "M6 6l12 12M18 6 6 18", () => {
				saveHistory(history.filter(q => q !== term));
				renderHistory();
				input.focus();
			}));
			recent.append(row);
		}
	}

	function resultRow(item) {
		const row = element("div", "searchResultItem");
		const main = element("button", "searchMain");
		main.onclick = () => download(item.url);
		const thumb = element("span", "searchThumb");
		const img = document.createElement("img");
		img.alt = "";
		img.loading = "lazy";
		img.onerror = () => {
			img.onerror = null;
			img.src = "../assets/images/icon.png";
		};
		img.src = item.thumbnail || item.thumbnails?.at(-1)?.url || "../assets/images/icon.png";
		thumb.append(img);
		if (item.duration_string || item.duration) {
			thumb.append(element("span", "", item.duration_string || formatTime(item.duration)));
		}
		const info = element("span", "searchInfo");
		const title = item.title || item.url;
		info.title = title;
		info.append(element("strong", "", title));
		const meta = [item.channel || item.uploader];
		if (Number.isFinite(item.view_count)) meta.push(t("searchViews") + " " + views.format(item.view_count));
		if (published(item)) meta.push(dates.format(published(item)));
		info.append(element("span", "", meta.filter(Boolean).join(" · ")));
		main.append(thumb, info);
		const save = action(t("download"), "M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5", main.onclick);
		const options = action(t("moreOptions"), "M5 12h.5m6.25 0h.5m6.25 0h.5", () => {
			selectedUrl = item.url;
		});
		options.popoverTargetElement = menu;
		save.setAttribute("aria-label", t("download") + " · " + title);
		options.setAttribute("aria-label", t("moreOptions") + " · " + title);
		row.append(main, save, options);
		return row;
	}

	function render(resetScroll = true) {
		if (!entries) return;
		const shown = entries.filter(item => matchesDuration(item, duration.value));
		if (order.value === "views") shown.sort((a, b) => (b.view_count ?? -1) - (a.view_count ?? -1));
		if (order.value === "date") shown.sort((a, b) => published(b) - published(a));
		$("searchTools").hidden = !entries.length;
		order.querySelector('[value="date"]').disabled = !entries.some(published);
		order.querySelector('[value="views"]').disabled = !entries.some(item => Number.isFinite(item.view_count));
		const count = duration.value === "all" ? entries.length : shown.length + " / " + entries.length;
		$("searchCount").textContent = t("searchResultsLabel") + " · " + count;
		if (!view.classList.contains("active")) {
			results.replaceChildren();
			if (resetScroll) savedScroll = 0;
			return;
		}
		results.replaceChildren(...shown.map(resultRow));
		if (!shown.length) results.append(element("p", "searchHint", t("noResultsFound")));
		if (resetScroll) scroll.scrollTop = 0;
	}

	async function search(term, append = false) {
		const id = ++request;
		clearError($("searchError"));
		more.hidden = true;
		if (!append) {
			reset.hidden = !input.value;
			query = term;
			entries = null;
			offset = 0;
			duration.value = "all";
			order.value = "relevance";
			results.replaceChildren();
			$("searchTools").hidden = true;
			recent.hidden = Boolean(term);
			scroll.scrollTop = 0;
			if (!term) {
				$("searchLoading").hidden = true;
				renderHistory();
				return;
			}
			saveHistory([term, ...history.filter(q => q !== term)].slice(0, 8));
		}
		$("searchLoading").hidden = false;
		try {
			const page = await fetchPage(query, offset + 1, offset + PAGE_SIZE);
			if (id !== request) return;
			offset += page.length;
			entries ??= [];
			const seen = new Set(entries.map(item => item.url));
			for (const item of page) {
				const url = item.id ? "https://www.youtube.com/watch?v=" + encodeURIComponent(item.id) : item.url;
				if (!/^https:\/\/(www\.)?youtube\.com\//i.test(url) || seen.has(url)) continue;
				entries.push({...item, url});
				seen.add(url);
			}
			render(!append);
			moreLabel = "searchLoadMore";
			more.hidden = page.length < PAGE_SIZE;
		} catch (error) {
			if (id !== request) return;
			showError($("searchError"), error, {fallback: "errorSearch"});
			moreLabel = "retry";
			more.hidden = false;
		} finally {
			if (id === request) {
				more.textContent = t(moreLabel);
				$("searchLoading").hidden = true;
			}
		}
	}

	$("searchForm").onsubmit = event => {
		event.preventDefault();
		search(input.value.trim());
	};
	input.oninput = () => {
		reset.hidden = !input.value;
		if (!input.value) search("");
	};
	more.onclick = () => search(query, true);
	duration.onchange = order.onchange = () => render();
	$("searchOpen").onclick = () => {
		menu.hidePopover();
		window.electronAPI.shell.openExternal(selectedUrl).catch(() => showPopup(t("tryAgain"), true));
	};
	$("searchCopy").onclick = async () => {
		menu.hidePopover();
		const copied = await window.electronAPI.clipboard.writeText(selectedUrl).catch(() => false);
		showPopup(t(copied ? "urlCopiedToClipboard" : "tryAgain"), !copied);
	};
	scroll.addEventListener("scroll", () => menu.hidePopover());
	view.addEventListener("view-hidden", () => {
		menu.hidePopover();
		savedScroll = scroll.scrollTop;
		results.replaceChildren();
	});
	view.addEventListener("view-shown", () => {
		if (!entries || results.hasChildNodes()) return;
		render(false);
		scroll.scrollTop = savedScroll;
	});
	function refreshTranslations() {
		views = new Intl.NumberFormat(window.i18n.locale, {notation: "compact"});
		dates = new Intl.DateTimeFormat(window.i18n.locale, {timeZone: "UTC"});
		input.setAttribute("aria-label", t("youtubeSearch"));
		duration.setAttribute("aria-label", t("duration"));
		order.setAttribute("aria-label", t("searchSort"));
		reset.title = t("remove") + " · " + t("navSearch");
		reset.setAttribute("aria-label", reset.title);
		more.textContent = t(moreLabel);
		renderHistory();
		if (results.hasChildNodes()) render(false);
	}

	document.addEventListener("translations-loaded", refreshTranslations);
	refreshTranslations();
}
