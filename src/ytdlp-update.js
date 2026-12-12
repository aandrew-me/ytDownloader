export function getYtDlpUpdateCommand({
	executablePath, homebrewSelected, managedDir, join, existsSync, releaseChannel,
}) {
	if (homebrewSelected) {
		// Match the prefix of the Homebrew yt-dlp the app actually picked.
		const prefix = executablePath === "/opt/homebrew/bin/yt-dlp" ? "/opt/homebrew"
			: executablePath === "/usr/local/bin/yt-dlp" ? "/usr/local" : null;
		if (!prefix) return null;
		const brew = `${prefix}/bin/brew`;
		return existsSync(brew) ? { file: brew, args: ["upgrade", "yt-dlp"], homebrew: true } : null;
	}

	// Do not try to update externally managed or overridden binaries.
	const managedPrefix = join(managedDir, "yt-dlp").slice(0, -"yt-dlp".length);
	if (!executablePath || !join(executablePath).startsWith(managedPrefix)) return null;
	return { file: executablePath, args: ["--update-to", releaseChannel], homebrew: false };
}
