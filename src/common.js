import { getId } from "./utils.js";

const viewModules = {
	"view-history": () => import("./history_ui.js"),
	"view-compressor": () => import("./compressor.js"),
	"view-preferences": () => import("./preferences.js"),
	"view-subscriptions": () => import("./subscriptions_ui.js"),
};

export async function switchView(targetViewId) {
	const target = getId(targetViewId);
	if (!target?.classList.contains("page-view")) return;
	const previous = document.querySelector(".page-view.active");
	if (previous && previous !== target) previous.dispatchEvent(new Event("view-hidden"));
	const template = target.querySelector(":scope > template");
	if (template) {
		template.replaceWith(template.content);
		window.i18n?.translatePage(target);
		if (targetViewId === "view-playlist") window.playlistDownloader.init();
		if (targetViewId === "view-logs") window.initLogsUI();
	}

	const views = document.querySelectorAll(".page-view");
	const navItems = document.querySelectorAll(".nav-item");

	views.forEach((view) => {
		if (view.id === targetViewId) {
			view.classList.remove("hidden");
			view.classList.add("active");
		} else {
			view.classList.remove("active");
			view.classList.add("hidden");
		}
	});

	navItems.forEach((item) => {
		if (item.dataset.target === targetViewId) {
			item.classList.add("active");
			item.setAttribute("aria-current", "page");
		} else {
			item.classList.remove("active");
			item.removeAttribute("aria-current");
		}
	});

	if (viewModules[targetViewId]) {
		await viewModules[targetViewId]();
		if (!target.classList.contains("active")) return;
	}

	if (targetViewId === "view-history" && typeof window.loadHistory === "function") {
		window.loadHistory();
	}

	if (targetViewId === "view-compressor" && typeof window.initCompressorGPU === "function") {
		window.initCompressorGPU();
	}

	if (targetViewId === "view-subscriptions" && typeof window.loadSubscriptions === "function") {
		window.loadSubscriptions();
	}

	if (targetViewId === "view-logs" && typeof window.updateLogsUI === "function") {
		window.updateLogsUI();
	}

	if (targetViewId === "view-playlist" && window.playlistDownloader) {
		if (!template) window.playlistDownloader.loadInitialConfig();
		window.playlistDownloader.updateVisibleItems();
		if (typeof window.playlistDownloader._updateEmptyStateUI === "function") {
			window.playlistDownloader._updateEmptyStateUI();
		}
	}
}
window.switchView = switchView;

if (window.electronAPI?.ipcRenderer) {
	window.electronAPI.ipcRenderer.on("navigate-view", (_event, targetViewId) => {
		switchView(targetViewId);
	});
}

export function toggleSidebar(collapse) {
	const classes = document.documentElement.classList;
	const shouldCollapse = collapse ?? !classes.contains("sidebar-collapsed");
	classes.toggle("sidebar-collapsed", shouldCollapse);
	getId("sidebarCollapseBtn").setAttribute("aria-expanded", String(!shouldCollapse));
	localStorage.setItem("sidebarCollapsed", String(shouldCollapse));
}
window.toggleSidebar = toggleSidebar;

function initSidebarHints() {
	const tooltip = getId("sidebarTooltip");
	const nav = getId("sidebarNav");
	const theme = getId("themeToggle");
	let activeItem;
	let timer;
	function hide() {
		clearTimeout(timer);
		activeItem = null;
		tooltip.hidePopover();
	}

	for (const item of [...nav.querySelectorAll(".nav-item"), theme]) {
		function show() {
			hide();
			const label = item === theme ? getId("themeLabel") : item.querySelector("span");
			if (!document.documentElement.classList.contains("sidebar-collapsed") &&
				(item === theme || label.scrollWidth <= label.clientWidth)) return;
			const rect = item.getBoundingClientRect();
			const detail = item === theme ? theme.selectedOptions[0]?.textContent : item.querySelector(".nav-badge, .nav-dot:not([hidden])")?.textContent;
			tooltip.textContent = [label.textContent, detail].filter(Boolean).join(" · ");
			tooltip.style.left = getId("sidebar").getBoundingClientRect().right + 8 + "px";
			activeItem = item;
			tooltip.showPopover();
			tooltip.style.top = rect.top + (rect.height - tooltip.offsetHeight) / 2 + "px";
		}
		const activity = item.querySelector(".nav-badge, .nav-dot");
		if (activity) {
			new MutationObserver(() => {
				if (activeItem === item) show();
			}).observe(activity, { childList: true, attributeFilter: ["hidden"] });
		}
		if (item === theme) {
			theme.addEventListener("change", () => {
				if (activeItem === theme) show();
			});
		}
		item.addEventListener("pointerenter", () => {
			hide();
			timer = setTimeout(show, 250);
		});
		item.addEventListener("focus", () => {
			if (item.matches(":focus-visible")) show();
		});
		for (const event of ["blur", "pointerleave", "pointerdown", "click"]) {
			item.addEventListener(event, hide);
		}
	}
	nav.addEventListener("scroll", hide);
	window.addEventListener("resize", hide);
	// The outgoing view emits a non-bubbling event.
	document.addEventListener("view-hidden", hide, { capture: true });
	document.addEventListener("translations-loaded", hide);
	document.addEventListener("keydown", event => {
		if (event.key === "Escape") hide();
	});
}

document.addEventListener("DOMContentLoaded", () => {
	initSidebarHints();
	getId("sidebarCollapseBtn").setAttribute("aria-expanded",
		String(!document.documentElement.classList.contains("sidebar-collapsed")));
	getId("sidebarCollapseBtn")?.addEventListener("click", () => toggleSidebar());
	document.querySelector(".sidebar-brand-left")?.addEventListener("click", () => {
		if (document.documentElement.classList.contains("sidebar-collapsed")) {
			toggleSidebar(false);
		}
	});

	document.querySelectorAll(".nav-item").forEach((btn) => {
		btn.addEventListener("click", (e) => {
			e.preventDefault();
			const target = btn.getAttribute("data-target");
			if (target) {
				switchView(target);
			}
		});
	});
});

getId("menuIcon")?.addEventListener("click", () => {
	const menuDisplay = getId("menu")?.style.display;
	if (menuDisplay != "none" && menuDisplay != "" && menuDisplay != undefined) {
		getId("menuIcon").style.transform = "rotate(0deg)";
		let count = 0;
		let opacity = 1;
		const fade = setInterval(() => {
			if (count >= 10) {
				if (getId("menu")) getId("menu").style.display = "none";
				clearInterval(fade);
			} else {
				opacity -= 0.1;
				if (getId("menu")) getId("menu").style.opacity = opacity.toFixed(3).toString();
				count++;
			}
		}, 50);
	} else if (getId("menu")) {
		getId("menuIcon").style.transform = "rotate(90deg)";

		setTimeout(() => {
			getId("menu").style.display = "flex";
			getId("menu").style.opacity = "1";
		}, 150);
	}
});

function syncWindowBackground() {
	const color = getComputedStyle(document.documentElement).getPropertyValue("--background").trim();
	window.electronAPI.ipcRenderer.send("set-window-background", color);
}

getId("themeToggle")?.addEventListener("change", () => {
	const val = getId("themeToggle").value;
	localStorage.setItem("theme", val);

	const x = window.innerWidth;
	const y = 0;
	const maxRadius = Math.hypot(window.innerWidth, window.innerHeight);
	const applyTheme = () => {
		document.documentElement.setAttribute("theme", val);
		syncWindowBackground();
	};

	if (document.startViewTransition) {
		const transition = document.startViewTransition(applyTheme);

		transition.ready.then(() => {
			document.documentElement.animate(
				{
					clipPath: [
						`circle(0px at ${x}px ${y}px)`,
						`circle(${maxRadius}px at ${x}px ${y}px)`
					]
				},
				{
					duration: 1100,
					easing: 'cubic-bezier(0.4, 0, 0.2, 1)',
					pseudoElement: '::view-transition-new(root)'
				}
			);
		});
	} else {
		applyTheme();
	}
});

function initTheme() {
	const themeToggleEl = getId("themeToggle");
	if (themeToggleEl) {
		themeToggleEl.value = document.documentElement.getAttribute("theme");
	}
	syncWindowBackground();
}

export function applyZoom(zoom) {
	const factor = parseFloat(zoom) || 1;
	if (window.electronAPI?.webFrame?.setZoomFactor) {
		window.electronAPI.webFrame.setZoomFactor(factor);
	}
	const zoomSelect = getId("zoomLevelSelect");
	if (zoomSelect && zoomSelect.value !== String(zoom)) {
		zoomSelect.value = String(zoom);
	}
}
window.applyZoom = applyZoom;

export function initZoom() {
	const savedZoom = localStorage.getItem("zoomLevel") || "1";
	applyZoom(savedZoom);
}
window.initZoom = initZoom;

const ZOOM_STEPS = [0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2];

window.addEventListener("keydown", (e) => {
	if (!e.ctrlKey && !e.metaKey) return;
	if (e.key === "=" || e.key === "+") {
		e.preventDefault();
		const current = parseFloat(localStorage.getItem("zoomLevel") || "1");
		const next = ZOOM_STEPS.find((s) => s > current + 0.01) ?? 2;
		localStorage.setItem("zoomLevel", String(next));
		applyZoom(next);
	} else if (e.key === "-") {
		e.preventDefault();
		const current = parseFloat(localStorage.getItem("zoomLevel") || "1");
		const prev = [...ZOOM_STEPS].reverse().find((s) => s < current - 0.01) ?? 0.75;
		localStorage.setItem("zoomLevel", String(prev));
		applyZoom(prev);
	} else if (e.key === "0") {
		e.preventDefault();
		localStorage.setItem("zoomLevel", "1");
		applyZoom(1);
	}
});

if (document.readyState === "loading") {
	document.addEventListener("DOMContentLoaded", () => {
		initTheme();
		initZoom();
	});
} else {
	initTheme();
	initZoom();
}

////
let advancedHidden = true;

export function advancedToggle() {
	const advEl = getId("advanced");
	const arrowVideo = getId("arrowLeftVideo");
	const arrowAudio = getId("arrowLeftAudio");

	if (advancedHidden) {
		if (advEl) {
			advEl.style.display = "block";
			void advEl.offsetHeight;
			advEl.classList.add("open");
		}
		if (arrowVideo) arrowVideo.style.transform = "rotate(-90deg)";
		if (arrowAudio) arrowAudio.style.transform = "rotate(-90deg)";
		advancedHidden = false;
	} else {
		if (advEl) {
			advEl.classList.remove("open");
			setTimeout(() => {
				if (advancedHidden && advEl) {
					advEl.style.display = "none";
				}
			}, 320);
		}
		if (arrowVideo) arrowVideo.style.transform = "rotate(0deg)";
		if (arrowAudio) arrowAudio.style.transform = "rotate(0deg)";
		advancedHidden = true;
	}
}
window.advancedToggle = advancedToggle;

// Check scroll go to top

window.onscroll = function () {
	scrollFunction();
};

function scrollFunction() {
	if (
		document.body.scrollTop > 50 ||
		document.documentElement.scrollTop > 50
	) {
		if (getId("goToTop")) getId("goToTop").style.display = "block";
	} else {
		if (getId("goToTop")) getId("goToTop").style.display = "none";
	}
}

// Function to scroll go to top

getId("goToTop")?.addEventListener("click", () => {
	window.scrollTo({top: 0, behavior: "smooth"});
});

getId("advancedVideoToggle")?.addEventListener("click", advancedToggle);
getId("advancedAudioToggle")?.addEventListener("click", advancedToggle);

