import { bridgeAbortSignal } from "./utils.js";

export function thumbnailArgs(format) {
	return window.electronAPI.thumbnailArgs(format, localStorage.getItem("embedThumbnail") !== "false");
}

// The wrapper emits either error or close. Both need the same recovery check.
export function startMediaDownload(runner, args, signal, recovery = null) {
	const attempt = recovery ?? window.electronAPI.createThumbnailAttempt(args);
	const proc = runner.exec(args, { shell: false }, bridgeAbortSignal(signal));
	if (attempt) {
		for (const stream of ["stdout", "stderr"]) {
			proc.ytDlpProcess?.[stream]?.on("data", data => attempt.read(stream, data.toString()));
		}
	}
	return {
		proc,
		attempt,
		finish: (failed, options) => attempt?.finish(failed && !signal.aborted, options),
		async finishSingle(failed, customArgCount) {
			const retry = attempt?.finish(failed && !signal.aborted, { verifyRetry: true, customArgCount });
			if (!retry) return null;
			const safe = await runner.canUseBreakMatchFilters(args, bridgeAbortSignal(signal));
			return safe && !signal.aborted ? retry : null;
		},
	};
}
