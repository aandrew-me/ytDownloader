const { createHash } = require("node:crypto");

const YOUTUBE_HOSTS = new Set([
	"youtube.com",
	"www.youtube.com",
	"m.youtube.com",
	"music.youtube.com",
]);
const YOUTUBE_VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;
const ENTRY_ID = /^(?:[A-Za-z0-9_-]{11}|source-[a-f0-9]{32})$/;

function isYouTubeHost(hostname) {
	return YOUTUBE_HOSTS.has(hostname.replace(/\.$/, ""));
}

function itemUrl(value) {
	if (typeof value !== "string" || !/^https?:\/\//i.test(value.trim())) return null;

	try {
		const url = new URL(value);

		if (url.username || url.password) return null;

		return url.href;
	} catch {
		return null;
	}
}

function sourceEntryId(extractorId, url) {
	// Different sites can reuse the same ID. Hash it with the host for a filename-safe marker.
	const hostname = new URL(url).hostname;
	const hash = createHash("sha256")
		.update(JSON.stringify([hostname, extractorId]))
		.digest("hex");

	return `source-${hash.slice(0, 32)}`;
}

module.exports = { ENTRY_ID, YOUTUBE_VIDEO_ID, isYouTubeHost, itemUrl, sourceEntryId };
