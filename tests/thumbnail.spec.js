const { test, expect } = require("@playwright/test");
const { thumbnailArgs, createThumbnailAttempt } = require("../src/thumbnail.cjs");
const { mkdir, mkdtemp, rename, writeFile, rm } = require("node:fs/promises");
const { tmpdir } = require("node:os");
const { dirname, join } = require("node:path");
const YTDlpWrap = require("yt-dlp-wrap-plus").default;
const { createSubscriptionDownloads } = require("../src/subscription-downloads.cjs");

const error = "ERROR: Postprocessing: Conversion failed!\n";
const stage = (index, status = "started", file = __filename) =>
	"YT_ART EmbedThumbnail " + status + " " + index + " " + JSON.stringify([file, "vid" + index, "Youtube"]) + "\n";

test("the artwork preference covers supported formats only", () => {
	for (const ext of ["mp4", "mkv", "mp3", "m4a", "alac", "flac", "opus", "ogg", "auto"]) {
		expect(thumbnailArgs(ext, true)).toContain("--embed-thumbnail");
		expect(thumbnailArgs(ext, false)).toEqual([]);
	}
	for (const ext of ["wav", "aac", "webm", "srt", ""]) {
		expect(thumbnailArgs(ext, true)).toEqual([]);
	}
});

test("split stage markers recover only unfinished playlist items, once", () => {
	const args = ["--yes-playlist", "-I", "1:10", ...thumbnailArgs("mp4", true)];
	const attempt = createThumbnailAttempt(args);
	const output = stage(2) + stage(3) + stage(3, "finished") + stage(5);
	attempt.read("stdout", output.slice(0, 9));
	attempt.read("stdout", output.slice(9));
	attempt.read("stderr", error + error);
	const retry = attempt.finish(true, { batch: true });
	expect(retry.slice(0, 5)).toEqual(["--yes-playlist", "-I", "2,5", "--no-embed-thumbnail", "--no-overwrites"]);
	expect(retry).toContain("playlist_index=2 & id=vid2 & extractor_key=Youtube");
	expect(retry).toContain("playlist_index=5 & id=vid5 & extractor_key=Youtube");
	expect(retry.filter(arg => arg === "--break-match-filters")).toHaveLength(2);
	expect(retry).not.toContain("--no-match-filters");
	const saved = index => stage(index, "finished").replace("EmbedThumbnail", "MoveFiles");
	attempt.read("stdout", saved(2) + saved(5).replace("vid5", "other"));
	expect(attempt.recovered()).toBe(false);
	attempt.read("stdout", saved(5));
	expect(attempt.recovered()).toBe(true);
	expect(attempt.finish(true, { batch: true })).toBeNull();
	expect(createThumbnailAttempt(retry)).toBeNull();
});

test("batch retry updates -I=... in place without overwriting the next argument", () => {
	const url = "https://example.com/playlist";
	const args = ["--yes-playlist", "-I=1:10", url, ...thumbnailArgs("mp4", true)];
	const attempt = createThumbnailAttempt(args);
	attempt.read("stdout", stage(2) + stage(5));
	attempt.read("stderr", error + error);
	const retry = attempt.finish(true, { batch: true });
	expect(retry.slice(0, 5)).toEqual(["--yes-playlist", "-I=2,5", url, "--no-embed-thumbnail", "--no-overwrites"]);
});

test("a move from a temporary directory credits only the original media", async () => {
	const final = test.info().outputPath("video.mp4");
	const temp = test.info().outputPath("temp", "video.mp4");
	await mkdir(dirname(temp));
	await writeFile(temp, "media");
	const attempt = createThumbnailAttempt(["--yes-playlist", "-I", "3", "-P", "temp:" + dirname(temp), ...thumbnailArgs("mp4", true)]);
	attempt.read("stderr", stage(3, "started", temp) + error);
	expect(attempt.finish(true, { batch: true })).toBeTruthy();
	await rename(temp, final);
	const moved = stage(3, "finished", final).replace("EmbedThumbnail", "MoveFiles");
	attempt.read("stdout", moved.replace("Youtube", "Vimeo") + moved.replace("vid3", "other"));
	expect(attempt.recovered(["3"])).toBe(false);
	attempt.read("stdout", moved);
	expect(attempt.recovered(["3"])).toBe(true);
});

test("batch identity checks preserve CLI filters and reject external config", () => {
	const base = ["--yes-playlist", "-I", "1:10", ...thumbnailArgs("auto", true)];
	const custom = ["--match-filters", "duration > 100"];
	const attempt = createThumbnailAttempt([...base, ...custom]);
	attempt.read("stderr", stage(3) + error);
	const retry = attempt.finish(true, { batch: true });
	expect(retry.slice(-custom.length)).toEqual(custom);
	expect(retry).not.toContain("--no-match-filters");
	expect(retry.filter(arg => arg === "--match-filters")).toHaveLength(1);
	expect(retry[retry.indexOf("--break-match-filters") + 1]).toBe("playlist_index=3 & id=vid3 & extractor_key=Youtube");

	expect(retry).toContain("--ignore-config");
	const configured = createThumbnailAttempt([...base, "--config-locations", "user.conf"]);
	configured.read("stderr", stage(3) + error);
	expect(configured.finish(true, { batch: true })).toBeNull();

	const conflict = createThumbnailAttempt([...base, "--break-match-filters", "duration > 100"]);
	conflict.read("stderr", stage(3) + error);
	expect(conflict.finish(true, { batch: true })).toBeNull();
});

test("do not recover cancelled, missing, unrelated or mixed failures", () => {
	for (const [output, failed] of [
		[stage("NA") + error, false],
		[stage("NA", "started", __filename + ".missing") + error, true],
		[stage("NA").replace("EmbedThumbnail", "Merger") + error, true],
		[stage("NA") + stage("NA", "finished") + error, true],
		[stage("NA") + error + "ERROR: unavailable", true],
		[stage("NA") + error + error, true],
	]) {
		const attempt = createThumbnailAttempt(thumbnailArgs("mp3", true));
		attempt.read("stderr", output);
		expect(attempt.finish(failed)).toBeNull();
	}
});

test("artwork retry preserves option-like metadata values", () => {
	for (const title of ["--yes-playlist", "--no-embed-thumbnail", "--embed-thumbnail", "--force-overwrites", "--yes-overwrites", "--no-force-overwrites"]) {
		const metadata = ["--replace-in-metadata", "title", "^.*$", title];
		const attempt = createThumbnailAttempt([...thumbnailArgs("mp3", true), ...metadata]);
		attempt.read("stderr", stage("NA") + error);
		expect(attempt.finish(true).slice(-4)).toEqual(metadata);
	}
});

const singleFilter = ["--ignore-config", "--break-match-filters", "id=vidNA & extractor_key=Youtube"];

test("single retries reject unverified identities and conflicting filters", () => {
	for (const [custom, marker] of [
		[["--break-match-filters", "live"], stage("NA")],
		[["--config-locations=user.conf"], stage("NA")],
		[[], stage("NA").replace("vidNA", "NA")],
		[[], stage("NA").replace("Youtube", "Youtube | live")],
	]) {
		const attempt = createThumbnailAttempt([...custom, ...thumbnailArgs("auto", true)]);
		attempt.read("stderr", marker + error);
		expect(attempt.finish(true)).toBeNull();
	}
});

test("flag-like network, archive and cookie values do not block playlist recovery", () => {
	for (const option of ["--user-agent", "--referer", "--download-archive", "--cookies", "--cookies-from-browser", "--add-headers", "-u"]) {
		const args = ["--yes-playlist", "-I", "1:10", option, "--config-locations", ...thumbnailArgs("auto", true)];
		const retry = command => {
			const attempt = createThumbnailAttempt(command);
			attempt.read("stderr", stage(3) + error);
			return attempt.finish(true, { batch: true });
		};
		expect(retry(args).slice(3, 5)).toEqual([option, "--config-locations"]);
		expect(retry([...args, "--config-locations", "user.conf"])).toBeNull();
	}
});

test("Auto ignores extraction and merge flags used as metadata values", async () => {
	const media = test.info().outputPath("video.mkv");
	await writeFile(media, "media");
	for (const value of ["-x", "--extract-audio", "--merge-output-format", "--merge-output-format=mp4"]) {
		const metadata = ["--replace-in-metadata", "title", "^.*$", value];
		const attempt = createThumbnailAttempt([...thumbnailArgs("auto", true), ...metadata]);
		attempt.read("stderr", stage("NA", "started", media) + error);
		expect(attempt.finish(true)).toEqual([
			"--no-embed-thumbnail", "--no-overwrites", "--merge-output-format", "mkv", ...singleFilter, ...metadata,
		]);
	}
	for (const option of ["-x", "--extract-audio", "--merge-output-format=mp4"]) {
		const attempt = createThumbnailAttempt([option, ...thumbnailArgs("auto", true)]);
		attempt.read("stderr", stage("NA", "started", media) + error);
		expect(attempt.finish(true)).toEqual([option, "--no-embed-thumbnail", "--no-overwrites", ...singleFilter]);
	}
});

test("playlist retry distinguishes metadata operands from conflicting options", () => {
	const base = ["--yes-playlist", "-I", "1:10", ...thumbnailArgs("auto", true)];
	const retry = args => {
		const attempt = createThumbnailAttempt([...base, ...args]);
		attempt.read("stderr", stage(3) + error);
		return attempt.finish(true, { batch: true, customArgCount: args.length });
	};
	for (const value of ["--config-locations", "--break-match-filters", "--no-break-match-filters", "--config-locations=user.conf"]) {
		const metadata = ["--replace-in-metadata", "album", "^.*$", value];
		expect(retry(metadata).slice(3, 7)).toEqual(metadata);
		expect(retry([...metadata, value, "user.conf"])).toBeNull();
	}
	expect(retry(["--replace-in-metadata=album", "^.*$", "--break-match-filters"])).toBeTruthy();
	expect(retry(["--alias", "stop", "--break-match-filters live", "--stop"])).toBeNull();
	expect(retry(["--alias", "quietly", "--quiet", "--replace-in-metadata", "title", "^.*$", "--break-match-filters"])).toBeTruthy();
});

test("Auto retries keep the original merge container and output template", async () => {
	const media = test.info().outputPath("video.mkv");
	await writeFile(media, "media");
	const output = ["-o", "%(title)s.%(ext)s"];
	const attempt = createThumbnailAttempt([...output, ...thumbnailArgs("auto", true)]);
	attempt.read("stdout", stage("NA", "started", media));
	attempt.read("stderr", error);
	expect(attempt.finish(true)).toEqual([
		...output, "--no-embed-thumbnail", "--no-overwrites", "--merge-output-format", "mkv", ...singleFilter,
	]);

	const explicit = ["--merge-output-format", "mkv"];
	const pinned = createThumbnailAttempt([...explicit, ...thumbnailArgs("mkv", true)]);
	pinned.read("stdout", stage("NA", "started", media));
	pinned.read("stderr", error);
	expect(pinned.finish(true)).toEqual([...explicit, "--no-embed-thumbnail", "--no-overwrites", ...singleFilter]);
});

test("subscriptions recover duplicated wrapper diagnostics and record history once", async () => {
	const directory = await mkdtemp(join(tmpdir(), "artwork-test-"));
	const file = join(directory, "video.mp4");
	const original = YTDlpWrap.prototype.execPromise;
	const calls = [];
	const history = [];
	try {
		YTDlpWrap.prototype.execPromise = async args => {
			calls.push(args);
			await writeFile(file, "media");
			if (args.includes("--embed-thumbnail")) {
				const diagnostic = stage("NA", "started", file) + error;
				throw new Error(diagnostic + "\nStderr:\n" + diagnostic);
			}
			if (args.includes("--no-embed-thumbnail")) {
				const marker = stage("NA", "finished", file).replace("EmbedThumbnail", "MoveFiles");
				return calls.length === 2 ? marker : marker.replace("vidNA", "replacement");
			}
			return JSON.stringify(file);
		};
		const worker = createSubscriptionDownloads({ userData: directory, addToHistory: async item => history.push(item) });
		const entry = { id: "V1234567890", title: "Test", url: "https://vimeo.com/123456" };
		const subscription = { directory, downloadOptions: { format: "mp4" } };
		const { signal } = new AbortController();
		worker.configure({ ytDlpPath: "test", embedThumbnail: true });
		await worker.download(subscription, entry, signal);
		expect(calls).toHaveLength(2);
		expect(calls[1]).toContain("--no-embed-thumbnail");
		expect(calls[1][calls[1].indexOf("--break-match-filters") + 1]).toBe("id=vidNA & extractor_key=Youtube");
		expect(history).toHaveLength(1);
		await expect(worker.download(subscription, entry, signal)).rejects.toThrow();
		expect(history).toHaveLength(1);
		worker.configure({ ytDlpPath: "test", embedThumbnail: false });
		await worker.download(subscription, entry, signal);
		expect(calls).toHaveLength(5);
		expect(calls[4]).not.toContain("--embed-thumbnail");
	} finally {
		YTDlpWrap.prototype.execPromise = original;
		await rm(directory, { recursive: true, force: true });
	}
});
