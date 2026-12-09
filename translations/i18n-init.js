const I18nClass = window.I18n;
const i18nInstance = new I18nClass();
window.i18n = i18nInstance;

window.i18nReady = (async () => {
	await i18nInstance.init();
	document.dispatchEvent(new Event("translations-loaded"));
})();
