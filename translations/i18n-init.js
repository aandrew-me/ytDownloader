const I18nClass = window.I18n;
const i18nInstance = new I18nClass();
window.i18n = i18nInstance;

document.addEventListener("translations-loaded", () => {
	const saved = localStorage.getItem("rightToLeft");
	const rtl = saved === null ? /^(fa|ar)(-|$)/.test(i18nInstance.locale) : saved === "true";
	document.body.classList.toggle("rtl", rtl);
});

window.i18nReady = (async () => {
	await i18nInstance.init();
	i18nInstance.translatePage();
	document.dispatchEvent(new Event("translations-loaded"));
})();
