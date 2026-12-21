const { createHash } = require("node:crypto");

const YOUTUBE_HOSTS = new Set(["youtube.com", "www.youtube.com", "m.youtube.com", "music.youtube.com"]);
const YOUTUBE_VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;
const ENTRY_ID = /^(?:[A-Za-z0-9_-]{11}|source-[a-f0-9]{32})$/;

function isYouTubeHost(hostname) {
	return YOUTUBE_HOSTS.has(hostname.replace(/\.$/, ""));
}

function itemUrl(value) {
	if (typeof value !== "string" || !/^https?:\/\//i.test(value.trim())) return null;
	try {
		const url = new URL(value);
		return url.username || url.password ? null : url.href;
	} catch {
		return null;
	}
}

function sourceEntryId(rawId, url) {
	// Scope extractor IDs by host and keep the filename marker portable.
	const hostname = new URL(url).hostname;
	const hash = createHash("sha256").update(JSON.stringify([hostname, rawId])).digest("hex");
	return `source-${hash.slice(0, 32)}`;
}

module.exports = { ENTRY_ID, YOUTUBE_VIDEO_ID, isYouTubeHost, itemUrl, sourceEntryId };
