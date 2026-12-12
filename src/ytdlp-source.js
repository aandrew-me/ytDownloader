export const CUSTOM_YTDLP_PATH_KEY = "ytdlpCustomPath";

export function getYtDlpSource(value, platform) {
	if (value === "system" || value === "custom") return value;
	// Keep Homebrew/PATH as the default on a fresh macOS install.
	return !value && platform === "darwin" ? "system" : "bundled";
}

export function getYtDlpChannel(value, legacySource) {
	const isChannel = (candidate) => ["stable", "nightly", "master"].includes(candidate);
	return isChannel(value) ? value : isChannel(legacySource) ? legacySource : "nightly";
}

export function getManagedYtDlpPath(join, home, platform) {
	return join(home, ".ytDownloader", platform === "win32" ? "ytdlp.exe" : "ytdlp");
}

export function findSystemYtDlp({ platform, execFileSync, existsSync }) {
	try {
		const output = platform === "win32"
			? execFileSync("where.exe", ["yt-dlp.exe"])
			: execFileSync("/bin/sh", ["-c", "command -v yt-dlp"]);
		const detected = output.toString().split(/\r?\n/)[0].trim();
		if (detected && existsSync(detected)) return detected;
	} catch (_) {}
	// Finder launches need not inherit the user's shell PATH.
	if (platform === "darwin") {
		return ["/opt/homebrew/bin/yt-dlp", "/usr/local/bin/yt-dlp"].find(existsSync);
	}
}

export function resolveYtDlpSelection({
	platform, source, overridePath, customPath, managedPath, existsSync, execFileSync,
}) {
	if (overridePath) {
		if (!existsSync(overridePath)) throw new Error("YTDOWNLOADER_YTDLP_PATH is set, but the file does not exist.");
		return { source: "override", path: overridePath };
	}
	const selected = getYtDlpSource(source, platform);
	if (selected === "custom") {
		if (!customPath || !existsSync(customPath)) {
			throw new Error("Custom yt-dlp was not found. Choose an executable in Preferences → Dependencies.");
		}
		return { source: selected, path: customPath };
	}
	if (selected === "system") {
		const path = findSystemYtDlp({ platform, execFileSync, existsSync });
		if (!path) {
			throw new Error("System yt-dlp was not found. Install it or select another source in Preferences → Dependencies.");
		}
		return { source: selected, path };
	}
	return { source: "bundled", path: managedPath };
}

export function getYtDlpUpdateArgs(selection, channel) {
	return selection.source === "bundled" ? ["--update-to", channel] : null;
}
