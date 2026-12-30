import { setupPicker } from "./media.js";

const ipc = window.electronAPI.ipcRenderer;
const request = (action, arg) => ipc.invoke("browser", action, arg);

// Keep watch IDs and hash routes in history without saving signed credentials.
function historyUrl(value) {
	const page = new URL(value);
	const sensitive = /token|signature|password|session|secret|credential|hdnts|hdnea|hmac|cookie|(?:access|api|private)key|keypairid|^(?:.*[-_])?(?:sig|auth|authorization|key|policy|expires|code|jwt)$/i;
	function filter(query) {
		// Keep the site's original escaping, ordering and repeated parameters.
		return query.split("&").filter(pair => !sensitive.test(new URLSearchParams(pair).keys().next().value)).join("&");
	}
	page.search = filter(page.search.slice(1));
	const hash = page.hash.slice(1);
	const index = hash.indexOf("?");
	if (index >= 0) {
		const query = filter(hash.slice(index + 1));
		page.hash = hash.slice(0, index) + (query ? "?" + query : "");
	} else if (hash.includes("=")) page.hash = filter(hash);
	return page.href;
}

function finishImport({ temporary }) {
	if (!temporary) {
		localStorage.removeItem("netscapeCookies");
		localStorage.removeItem("netscapeCookieBlocks");
	}
	return temporary;
}

export const importsReady = request("initializeImports", {
	blocks: localStorage.getItem("netscapeCookieBlocks"),
	combined: localStorage.getItem("netscapeCookies"),
}).then(finishImport).catch(() => true);

export async function readImports() {
	await importsReady;
	return request("readImports");
}

export async function saveImports(items) {
	return finishImport(await request("saveImports", items));
}

// Wrap exactly one execution. Saved commands and retry plans never contain a temporary path.
export async function browserRunner(runner, url, source = "builtin") {
	if (source !== "builtin" && source !== "file") return runner;
	if (source === "file") await importsReady;
	const file = source === "file" ? await request("exportImports") : await request("export", url);
	if (!file) return runner;
	return {
		canUseBreakMatchFilters: (...args) => runner.canUseBreakMatchFilters(...args),
		exec(args, ...options) {
			const release = () => request("release", file).catch(console.error);
			try {
				const process = runner.exec(["--cookies", file, ...args], ...options);
				process.on("close", release);
				process.on("error", release);
				return process;
			} catch (error) {
				release();
				throw error;
			}
		},
	};
}

export function initBrowser(download, enqueue) {
	const $ = id => document.getElementById(id);
	const view = $("view-browser");
	const viewport = $("browserViewport");
	const address = $("browserAddress");
	const message = $("browserMessage");
	const cookieOption = $("browserCookieOption");
	const privacy = $("browserPrivacy");
	function revealPrivacy() {
		if (privacy.open) privacy.scrollIntoView({ block: "nearest" });
	}
	privacy.addEventListener("toggle", revealPrivacy);
	privacy.addEventListener("transitionend", event => {
		if (event.propertyName === "height") revealPrivacy();
	});
	let suspendTimer;
	let suspended = false;
	let started = false;
	let current = "";
	function layout(action = "bounds") {
		if (!started || !view.classList.contains("active") || $("mediaPicker").open) return;
		const { x, y, width, height } = viewport.getBoundingClientRect();
		return request(action, [x, y, width, height]);
	}
	new ResizeObserver(() => layout()).observe(viewport);
	view.parentElement.addEventListener("scroll", () => layout());
	view.addEventListener("view-hidden", () => {
		if (!started) return;
		request("hide");
		// Avoid reloading the site on a quick trip to another app page.
		suspendTimer = setTimeout(async function suspend() {
			if (!started || view.classList.contains("active")) return;
			suspended = true;
			if (await request("suspend") === "playing") {
				suspended = false;
				if (!view.classList.contains("active")) suspendTimer = setTimeout(suspend, 30_000);
			}
		}, 30_000);
	});
	view.addEventListener("view-shown", () => {
		clearTimeout(suspendTimer);
		if (suspended) {
			suspended = false;
			restoreSite();
		} else if (started) layout();
		else address.focus();
	});
	async function restoreSite() {
		update({ url: current, loading: true });
		await showSite(true);
		if (!await request("restore") && started) {
			message.textContent = i18n.__("errorLoad");
		}
	}
	function showSite(visible) {
		privacy.open = false;
		started = visible;
		viewport.inert = visible;
		if (visible) return layout("open");
	}
	function update({url, back, forward, loading, failed}) {
		if (url !== current) address.value = url || "";
		current = url || "";
		$("browserBack").disabled = !back;
		$("browserForward").disabled = !forward;
		$("browserReload").disabled = !url;
		$("browserExternal").disabled = !url;
		cookieOption.hidden = !url;
		$("browserMedia").disabled = !url || failed;
		$("browserDownload").disabled = !url || loading || failed;
		$("browserBar").classList.toggle("loading", !!loading);
		if (failed) message.textContent = i18n.__("errorLoad");
	}
	ipc.on("browser-state", (_event, state) => {
		if (started) update(state);
	});
	for (const action of ["Back", "Forward", "Reload", "External"]) {
		$("browser" + action).onclick = () => {
			message.textContent = "";
			if (!started && action === "Back") return restoreSite();
			request(action.toLowerCase());
		};
	}
	$("browserHome").onclick = async () => {
		message.textContent = "";
		address.value = "";
		address.focus();
		if (!started) return;
		showSite(false);
		update({});
		const back = await request("home");
		if (!started) update({ back });
	};
	for (const shortcut of $("browserShortcuts").querySelectorAll("[data-site]")) {
		shortcut.onclick = () => {
			address.value = shortcut.dataset.site;
			$("browserBar").requestSubmit();
		};
	}
	address.onfocus = () => address.select();
	address.onkeydown = event => { if (event.key === "Escape") address.value = current; };
	$("browserBar").onsubmit = async event => {
		event.preventDefault();
		const input = address.value.trim();
		const url = URL.parse(input.includes("://") ? input : "https://" + input);
		if (!url || !["http:", "https:"].includes(url.protocol) || url.username || url.password) {
			message.textContent = i18n.__("invalidUrl");
			return;
		}
		message.textContent = "";
		await showSite(true);
		if (!await request("go", url.href)) message.textContent = i18n.__("errorLoad");
	};
	$("browserClear").title = i18n.__("browserClear");
	$("browserClear").onclick = async () => {
		if (!confirm(i18n.__("browserConfirm"))) return;
		await request("clear");
		showSite(false);
		update({});
		address.value = "";
		message.textContent = "";
		address.focus();
	};
	const picker = setupPicker(enqueue, () => layout());
	async function capture() {
		const url = await request("url");
		if (!url || url !== current) return;
		const cookies = $("browserCookies").checked;
		const attempt = await request("mediaSnapshot", { url, cookies });
		if (!attempt?.id) return;
		return { ...attempt, url, pageUrl: historyUrl(url), cookies };
	}
	$("browserMedia").onclick = async () => {
		const attempt = await capture();
		if (!picker(attempt) && attempt) request("mediaRelease", attempt);
	};
	$("browserDownload").onclick = async () => {
		const attempt = await capture();
		if (!attempt) return;
		if (!download(attempt.url, attempt.cookies ? "builtin" : "none", attempt)) {
			request("mediaRelease", attempt);
			message.textContent = i18n.__("browserBusy");
		}
	};
	return picker;
}
