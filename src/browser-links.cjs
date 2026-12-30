// Isolated guest preload. Keep native link handling (including preventDefault)
// while opening deliberate new-tab links in the single browser view.
window.addEventListener("click", event => {
	if (!event.isTrusted || event.button !== 0) return;
	const link = event.composedPath().find(node =>
		node instanceof HTMLAnchorElement || node instanceof HTMLAreaElement);
	if (!link || link.hasAttribute("download") || !["http:", "https:"].includes(link.protocol)) return;
	const target = link.getAttribute("target");
	const effective = target ?? document.querySelector("base[target]")?.target;
	if (!effective || ["_self", "_parent", "_top"].includes(effective.toLowerCase())) return;

	link.target = "_self";
	setTimeout(() => {
		if (link.target !== "_self") return;
		if (target === null) link.removeAttribute("target");
		else link.target = target;
	}, 0);
}, true);
