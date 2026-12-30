// Match explicit cookie failures, not yt-dlp's generic suggestion to use --cookies.
const cookieCauses = [
	[/could not copy .*cookies? database|cookies? database (?:is )?(?:locked|busy)/i, "errorCookieCopy"],
	[/failed to decrypt (?:with DPAPI|(?:\w+ )?cookies?)|could not decrypt .*cookies?|failed to read from keyring|could not find local state file/i, "errorCookieDecrypt"],
	[/could not find .*cookies? database|could not find firefox container|(?:browser profile|cookies? database) not found/i, "errorCookieMissing"],
	[/cookies? file must be Netscape|does not look like a Netscape format cookies? file|skipping cookie file entry|invalid Netscape format cookies?/i, "errorCookieFile"],
	[/cookies? (?:are |have |has |is )?(?:no longer valid|expired|invalid|stale)|(?:expired|invalid) (?:account )?cookies?\b/i, "errorCookieExpired"],
	[/failed to (?:load|extract|read) cookies?|(?:permission denied|access is denied|no such file).*cookies?\b|cookies? database.*(?:denied|unable to open)|unsupported browser.*cookies/i, "errorCookieAccess"],
];

// Keep diagnostics separate from the short, localized explanation.
const causes = [
	[/no such option.*js-runtimes/i, "ytDlpUpdateRequired"],
	[/yt-dlp binary not configured|spawn .*yt-dlp.*ENOENT/i, "invalidBinarySelected"],
	[/ENOSPC|no space left|disk (?:is )?full/i, "errorDiskFull"],
	[/ENAMETOOLONG|file ?name (?:or extension )?(?:is )?too long|path (?:is )?too long|WinError 206\b/i, "errorPathLength"],
	[/EACCES|EPERM|permission denied|read-only file system|access is denied/i, "errorPermission"],
	[/destination unavailable/i, "unableToAccessDir"],
	[/\bff(?:mpeg|probe)(?:\.exe)? (?:is )?not (?:installed|found|available)|spawn .*ff(?:mpeg|probe).*ENOENT/i, "errorMissingFfmpeg"],
	[/unsupported URL|no suitable extractor/i, "errorUnsupported"],
	[/\bDRM[- ]protected|protected (?:with|by) DRM\b/i, "errorDrm"],
	[/not (?:made .* )?(?:available|accessible) in your (?:country|region|location)|geo[- ]restricted|blocked (?:it )?in your (?:country|region)/i, "errorRegion"],
	[/live (?:event|stream) (?:will begin|will start|has not started)|premieres? (?:in \d|on |at )|premiere will begin/i, "errorUpcoming"],
	[/rate[- ]limited by YouTube|\[youtube[^\]]*\].*this content isn['’]t available,? try again later/i, "errorYouTubeLimit"],
	[/HTTP (?:Error )?429|too many requests/i, "errorRateLimit"],
	[/HTTP (?:Error )?407\b|proxy(?: authentication required|error| connection failed)|(?:unable|failed) to connect to (?:the )?proxy|tunnel connection failed/i, "errorProxy"],
	[/certificate[_ ]verify[_ ]failed|certificate has expired|self[- ]signed certificate/i, "errorCertificate"],
	[/\[youtube(?:[+:][^\]]*)?\].*sign in to confirm you(?:['’]re| are) not a bot/i, "errorYouTubeVerification"],
	[/HTTP (?:Error )?401\b|private (?:video|playlist)|sign in|login required|log in|authentication required|members.only|join this channel to get access/i, "errorSignIn"],
	[/HTTP (?:Error )?5\d\d\b/i, "errorServer"],
	[/unable to download (?:video )?subtitles?\b/i, "errorSubtitles"],
	[/fragment \d+ not found|(?:\d+ )?bytes read, \d+ more expected|downloaded file is empty|incomplete read/i, "errorInterrupted"],
	[/requested format (?:is )?not available|no (?:video )?formats found/i, "errorFormat"],
	[/HTTP (?:Error )?403|forbidden/i, "errorForbidden"],
	[/HTTP (?:Error )?404|(?:video|playlist|content) (?:is )?(?:unavailable|not available|removed|deleted)|has been removed/i, "errorUnavailable"],
	[/timed? out|timeout|ENOTFOUND|EAI_AGAIN|ECONN\w+|network (?:is )?(?:unreachable|unavailable)|failed to resolve|name resolution|getaddrinfo|name or service not known|connection (?:refused|reset|aborted)|unable to connect/i, "errorConnection"],
	[/an extractor error has occurred|unable to extract (?:video|player|initial|webpage|title|metadata)\b|signature extraction failed/i, "errorExtractor"],
];

const cookieSettings = {label: "cookieSettings", tab: "advanced", selector: "#cookieSource"};
const downloaderSettings = {label: "dependencies", tab: "dependencies", selector: "#depYtdlpSegmented .active"};
const recoverySettings = {
	errorMissingFfmpeg: {label: "dependencies", tab: "dependencies", selector: "#depFfmpegSegmented .active"},
	errorPathLength: {label: "outputTemplates", tab: "advanced", selector: "#outputTemplateBox"},
	errorProxy: {label: "networkProxy", tab: "advanced", selector: "#proxyMode"},
	errorExtractor: downloaderSettings,
	errorYouTubeFormats: downloaderSettings,
	ytDlpUpdateRequired: downloaderSettings,
	invalidBinarySelected: downloaderSettings,
};

export function explainError(error, fallback = "errorDownload") {
	// yt-dlp can echo the contents of a malformed cookie row, including session data.
	const detail = String(error?.message ?? error ?? "").trim()
		.replace(/(skipping cookie file entry[^:\r\n]*:).*/gi, "$1 …");
	// Prefer the actual failure over warnings from earlier retries.
	const failure = detail.split(/\r?\n/).findLast(line => /^\s*ERROR:/i.test(line)) || detail;
	let cause = causes.find(([pattern]) => pattern.test(failure))?.[1];
	// A player warning can explain a missing format, but not a later network or disk failure.
	const formatDiagnostic = cause === "errorFormat" || cause === "errorExtractor" ? detail : failure;
	if (/\[youtube[^\]]*\].*(?:challenge solving failed|no supported JavaScript runtime|signature extraction failed)/i.test(formatDiagnostic)) {
		cause = "errorYouTubeFormats";
	}
	// A site may ask for sign-in after yt-dlp has already reported unusable cookies.
	const needsSignIn = cause === "errorSignIn" || cause === "errorYouTubeVerification";
	const diagnostic = needsSignIn || cause === "errorForbidden" || !cause ? detail : failure;
	const cookieCause = cookieCauses.find(([pattern]) => pattern.test(diagnostic))?.[1];
	const key = cookieCause || cause || fallback;
	// Each translation has a title and an optional second line with recovery steps.
	const [title, hint] = window.i18n.__(key).split("\n");
	const showCookieSettings = Boolean(cookieCause) || needsSignIn;
	const settings = showCookieSettings ? cookieSettings : recoverySettings[key];
	return { key, title, hint, detail, showCookieSettings, settings };
}

async function openSettings({tab, selector}) {
	await window.switchView("view-preferences");
	if (!document.getElementById("view-preferences").classList.contains("active")) return;
	const search = document.getElementById("settingsSearch");
	if (search.value) {
		search.value = "";
		search.dispatchEvent(new Event("input"));
	}
	const tabButton = document.querySelector('#view-preferences [data-tab="' + tab + '"]');
	tabButton.click();
	const target = document.querySelector(selector) || tabButton;
	target.focus({preventScroll: true});
	target.scrollIntoView({block: "center"});
}

export function settingsButton(settings, closeDialog) {
	const button = document.createElement("button");
	button.type = "button";
	button.className = closeDialog ? "cmd-modal-btn cmd-modal-btn-close" : "error-settings";
	button.textContent = window.i18n.__(settings.label);
	button.onclick = () => {
		if (!closeDialog) return openSettings(settings);
		button.closest("dialog").addEventListener("close", () => openSettings(settings), {once: true});
		closeDialog();
	};
	return button;
}

export function showInputError(container, text) {
	const url = String(text ?? "").trim();
	if (url) showError(container, window.i18n.__("invalidUrl"), {url, fallback: "errorInvalidLink"});
	else showError(container, "", {fallback: "errorEmptyClipboard"});
}

// A signed link can grant access through its path alone. Keep it local, including
// when yt-dlp repeats it in stderr alongside credentials or request headers.
function clipboardDiagnostics(text) {
	return text
		.replace(/\b[a-z][\w+.-]*:\/\/[^\s<>"]+/gi, "[URL]")
		.replace(/\b((?:proxy-)?authorization|(?:set-)?cookie|x-api-key):[^\r\n]*/gi, "$1: …")
		.replace(/(--(?:password|video-password|username|proxy|add-headers?|cookies)\b[= \t]+)(?:"[^"]*"|'[^']*'|\S+)/gi, "$1…");
}

export function bindCopy(button, text) {
	const label = button.querySelector("span");
	const reset = () => { label.textContent = window.i18n.__("copyDetails"); };
	reset();
	let timer;
	button.onclick = async () => {
		clearTimeout(timer);
		try {
			const copied = await window.electronAPI.clipboard.writeText(clipboardDiagnostics(text));
			label.textContent = copied ? window.i18n.__("copiedText") : window.i18n.__("tryAgain");
		} catch {
			label.textContent = window.i18n.__("tryAgain");
		}
		timer = setTimeout(reset, 2000);
	};
}

export function clearError(container) {
	container.replaceChildren();
}

export function showError(container, error, {url, fallback} = {}) {
	const {title, hint, detail, settings} = explainError(error, fallback);
	const panel = document.getElementById("errorTemplate").content.cloneNode(true);
	panel.querySelector(".error-notice").dir = "auto";
	const suffix = container.dataset.suffix ?? container.id;
	const message = panel.querySelector(".error-message");
	message.id = "incorrectMsg" + suffix;
	message.querySelector("b").textContent = title;
	if (hint) message.querySelector("span").textContent = hint;

	const toggle = panel.querySelector(".error-toggle");
	if (settings) toggle.before(settingsButton(settings));
	const drawer = panel.querySelector(".error-drawer");
	const details = panel.querySelector("pre");
	if (detail || url) {
		toggle.id = "errorBtn" + suffix;
		details.id = "errorDetails" + suffix;
		drawer.id = details.id + "Panel";
		toggle.setAttribute("aria-controls", drawer.id);
		toggle.querySelector("span").textContent = window.i18n.__("errorDetails");
		if (url) {
			const link = document.createElement("strong");
			link.textContent = `${window.i18n.__("errorUrlLabel")} ${url}`;
			details.append(link, "\n");
		}
		details.append(detail);
		bindCopy(panel.querySelector(".error-copy"), details.textContent);
		toggle.onclick = () => {
			drawer.inert = !drawer.inert;
			toggle.setAttribute("aria-expanded", String(!drawer.inert));
		};
	} else {
		toggle.parentElement.remove();
		drawer.remove();
	}
	container.replaceChildren(panel);
}
