const getIpcRenderer = () =>
	window.electronAPI ? window.electronAPI.ipcRenderer : null;

function validLocale(locale) {
	try {
		return Intl.getCanonicalLocales(locale.split(/[.@]/)[0].replaceAll("_", "-"))[0] || "en";
	} catch {
		return "en";
	}
}

function normalizeLocale(locale) {
	locale = validLocale(locale);
	if (locale.includes("-")) return locale;

	const defaultRegions = {
		zh: "CN",
		en: "US",
		ru: "RU",
		pt: "BR",
		fi: "FI",
		fr: "FR",
		es: "ES",
		de: "DE",
		it: "IT",
		ja: "JP",
		ar: "SA",
	};

	return defaultRegions[locale] ? `${locale}-${defaultRegions[locale]}` : locale;
}

async function getLocale() {
	try {
		const saved = localStorage.getItem("locale");
		if (saved) {
			const locale = validLocale(saved);
			if (locale !== saved) localStorage.setItem("locale", locale);
			return locale;
		}
	} catch (e) {}

	let locale = null;
	try {
		const ipc = getIpcRenderer();
		if (ipc) locale = await ipc.invoke("get-system-locale");
	} catch (e) {
		console.log(e);
	}

	if (!locale && typeof navigator !== "undefined") {
		locale =
			navigator.language ||
			(navigator.languages && navigator.languages[0]);
	}

	const normalized = normalizeLocale(locale || "en");

	try {
		localStorage.setItem("locale", normalized);
	} catch (e) {}

	return normalized;
}

function I18n() {
	this.loadedLanguage = {};
	this.locale = "en";

	this.init = async () => {
		try {
			this.locale = await getLocale();
			const ipc = getIpcRenderer();
			if (ipc) {
				this.loadedLanguage = await ipc.invoke(
					"get-translation",
					this.locale,
				);
			}
		} catch (error) {
			console.error("Error loading translations:", error);
			this.loadedLanguage = {};
		}
	};

	this.__ = function (phrase) {
		return this.loadedLanguage[phrase] !== undefined
			? this.loadedLanguage[phrase]
			: phrase;
	};

	this.translatePage = (root = document) => {
		root.querySelectorAll("[data-translate]").forEach((element) => {
			const key = element.getAttribute("data-translate");
			element.textContent = this.__(key);
		});

		root
			.querySelectorAll("[data-translate-placeholder]")
			.forEach((element) => {
				const key = element.getAttribute("data-translate-placeholder");
				element.placeholder = this.__(key);
			});

		root
			.querySelectorAll("[data-translate-title]")
			.forEach((element) => {
				const key = element.getAttribute("data-translate-title");
				element.title = this.__(key);
			});
	};

	this.setLocale = async function (newLocale) {
		const normalized = normalizeLocale(newLocale);
		localStorage.setItem("locale", normalized);
		const ipc = getIpcRenderer();
		if (ipc) {
			this.loadedLanguage = await ipc.invoke(
				"get-translation",
				normalized,
			);
		}
		this.locale = normalized;

		this.translatePage();
		document.dispatchEvent(new Event("translations-loaded"));
	};
}

window.I18n = I18n;
if (typeof module !== "undefined") {
	module.exports = I18n;
}
