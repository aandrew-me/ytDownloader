import { getId, formatTime, formatBytes, getFfmpegPath, getFfprobePath, timeToSeconds } from "./utils.js";
import { clearError, showError } from "./errors.js";

const {
	spawn,
	path,
	ipcRenderer,
	os,
	si,
	fs,
	isMissingSync,
	crypto,
	webUtils,
} = window.electronAPI;

const getFilePath = (file) =>
	(file && (webUtils?.getPathForFile ? webUtils.getPathForFile(file) : null)) ||
	file?.path ||
	"";

const dom = {
	fileInput: getId("fileInput"),
	selectedFilesDiv: getId("selected-files"),
	customFolderSelect: getId("custom-folder-select"),
	customFolderPath: getId("custom-folder-path"),
	compressBtn: getId("compress-btn"),
	cancelBtn: getId("cancel-btn"),
	encoder: getId("encoder"),
	compressionSpeed: getId("compression-speed"),
	videoQuality: getId("video-quality"),
	audioFormat: getId("audio-format"),
	fileExtension: getId("file_extension"),
	outputSuffix: getId("output-suffix"),
	targetSizeInput: getId("target-size-input"),
	qualitySlider: getId("quality-slider"),
	customQualityContainer: getId("custom-quality-container"),
	targetSizeContainer: getId("target-size-container"),
	targetPercentInput: getId("target-percent-input"),
	advancedToggleBtn: getId("advanced-toggle-btn"),
	advancedSettingsCollapse: getId("advanced-settings-collapse"),
};

const vaapi_device = "/dev/dri/renderD128";

let gpuChecked = false;
let gpuChecking = false;

export function initCompressorGPU() {
	if (gpuChecked || gpuChecking) return;
	gpuChecking = true;

	// Checking GPU
	si.graphics()
		.then((info) => {
			console.log({gpuInfo: info});
			const platform = os.platform();

			const selectorMap = {
				nvidia: ".nvidia_opt",
				amf: platform === "win32" ? ".amf_opt" : ".vaapi_opt",
				qsv:
					platform === "win32"
						? ".qsv_opt"
						: platform !== "darwin"
							? ".vaapi_opt"
							: null,
				videotoolbox: platform === "darwin" ? ".videotoolbox_opt" : null,
			};

			info.controllers.forEach((gpu) => {
				const gpuName = (gpu.vendor || "").toLowerCase();
				const gpuModel = (gpu.model || "").toLowerCase();
				let selector = null;

				if (platform === "darwin") {
					selector = selectorMap.videotoolbox;
				} else if (gpuName.includes("nvidia") || gpuModel.includes("nvidia")) {
					selector = selectorMap.nvidia;
				} else if (
					gpuName.includes("advanced micro devices") ||
					gpuModel.includes("amd")
				) {
					selector = selectorMap.amf;
				} else if (gpuName.includes("intel")) {
					selector = selectorMap.qsv;
				}

				if (selector) {
					document.querySelectorAll(selector).forEach((opt) => {
						opt.style.display = "block";
					});
				}
			});
			gpuChecked = true;
		})
		.catch((err) => {
			console.error("Failed to check GPU options:", err);
			gpuChecked = false;
		})
		.finally(() => {
			gpuChecking = false;
		});
}
window.initCompressorGPU = initCompressorGPU;

const jobs = [];
const completedOutputPaths = new Map();
const codecs = new WeakMap();
const dropZone = document.querySelector(".drop-zone");
const options = getId("compression-options");
const choose = getId("choose-videos");
const clear = getId("clear-files");
const batch = getId("batch-progress");
const t = key => window.i18n.__(key);
let isCompressing = false;
let isCancelled = false;
let activeProcess;
let outputFolder = "";

function addFiles(files) {
	if (isCompressing) return;
	for (const file of files) {
		const source = getFilePath(file);
		if (source && jobs.some(job => job.source === source)) continue;
		const row = document.createElement("div");
		row.className = "status-item";
		row.innerHTML = `
			<div class="file-thumb" aria-hidden="true">▷</div>
			<div class="file-info">
				<strong dir="auto"></strong>
				<small></small>
				<div class="file-state" role="status"></div>
			</div>
			<div class="file-actions"></div>
			<div class="file-error"></div>`;
		const job = {
			file, source, row, state: "ready",
			name: row.querySelector("strong"),
			meta: row.querySelector("small"),
			status: row.querySelector(".file-state"),
			actions: row.querySelector(".file-actions"),
			error: row.querySelector(".file-error"),
		};
		job.name.textContent = file.name;
		job.name.title = source || file.name;
		job.meta.textContent = formatBytes(file.size);
		job.error.dataset.suffix = crypto.randomUUID();
		jobs.push(job);
		dom.selectedFilesDiv.append(row);
		thumbnails.observe(row);
	}
	refresh();
}

// Decode only visible previews and release the media resource after the first frame.
const thumbnails = new IntersectionObserver(entries => {
	for (const entry of entries) {
		if (!entry.isIntersecting) continue;
		thumbnails.unobserve(entry.target);
		const job = jobs.find(item => item.row === entry.target);
		if (job) loadThumbnail(job);
	}
});

function loadThumbnail(job) {
	const info = [formatBytes(job.file.size)];
	const renderInfo = () => {
		job.meta.textContent = [...info, job.codec].filter(Boolean).join(" · ");
	};
	if (job.source) {
		probeCodec(job.file).then(codec => {
			job.codec = codec.toUpperCase();
			renderInfo();
		});
	}
	const video = document.createElement("video");
	const url = URL.createObjectURL(job.file);
	const release = () => {
		clearTimeout(timer);
		job.release = null;
		video.onloadedmetadata = video.onseeked = video.onerror = null;
		video.removeAttribute("src");
		video.load();
		URL.revokeObjectURL(url);
	};
	const timer = setTimeout(release, 10000);
	job.release = release;
	video.muted = true;
	video.onerror = release;
	video.onloadedmetadata = () => {
		video.currentTime = Math.min(1, video.duration / 4) || 0;
	};
	video.onseeked = () => {
		const {videoWidth: w, videoHeight: h, duration} = video;
		if (w && h) {
			info.push(w + " × " + h);
			const canvas = document.createElement("canvas");
			canvas.width = 160;
			canvas.height = 90;
			const scale = Math.min(160 / w, 90 / h);
			canvas.getContext("2d").drawImage(video, (160 - w * scale) / 2, (90 - h * scale) / 2, w * scale, h * scale);
			job.row.querySelector(".file-thumb").replaceChildren(canvas);
		}
		if (Number.isFinite(duration)) info.push(formatTime(Math.ceil(duration)));
		renderInfo();
		release();
	};
	video.src = url;
}

function removeJob(job) {
	thumbnails.unobserve(job.row);
	job.release?.();
	job.row.remove();
	jobs.splice(jobs.indexOf(job), 1);
}

function action(job, key, handler, label = t(key)) {
	const button = document.createElement("button");
	button.dataset.action = key;
	button.textContent = label;
	button.title = t(key);
	button.setAttribute("aria-label", t(key) + " " + job.name.textContent);
	button.onclick = handler;
	job.actions.append(button);
}

function pendingJobs() {
	return jobs.filter(job => job.state !== "success");
}

function addOutputActions(job) {
	action(job, "open", () => window.electronAPI.shell.openPath(job.output));
	action(job, "showInFolder", () => ipcRenderer.send("show-file", job.output));
}

function refresh({preserveError = false} = {}) {
	if (!preserveError) clearError(getId("compressorError"));
	const count = jobs.length;
	const pending = pendingJobs();
	const complete = count && !pending.length;
	dropZone.classList.toggle("populated", !!count);
	getId("file-summary").textContent = count
		? t("fileCount") + " (" + count + ") · " + formatBytes(jobs.reduce((sum, job) => sum + job.file.size, 0))
		: t("dropVideos");
	choose.textContent = count ? "+ " + t("addVideos") : t("chooseFiles");
	choose.disabled = dom.fileInput.disabled = options.disabled = isCompressing;
	options.hidden = !!complete;
	document.querySelector(".compress-actions").hidden = !count;
	dom.cancelBtn.hidden = !isCompressing;
	clear.hidden = dom.compressBtn.hidden = isCompressing;
	dom.compressBtn.textContent = complete ? t("compressMore")
		: pending.every(job => ["cancelled", "error"].includes(job.state)) ? t("retry")
		: pending.length === 1 ? t("compressVideo") : t("compressFiles") + " (" + pending.length + ")";
	for (const job of jobs) {
		job.actions.replaceChildren();
		if (job.state === "success") {
			addOutputActions(job);
		} else if (!isCompressing && ["cancelled", "error"].includes(job.state)) {
			action(job, "retry", () => startCompression([job]));
		}
		if (!isCompressing) action(job, "remove", () => {
			removeJob(job);
			refresh();
		}, "×");
	}
	updatePreview();
}

dropZone.addEventListener("dragover", event => {
	event.preventDefault();
	if (!isCompressing) dropZone.classList.add("dragover");
});
dropZone.addEventListener("dragleave", () => dropZone.classList.remove("dragover"));
dropZone.addEventListener("drop", event => {
	event.preventDefault();
	dropZone.classList.remove("dragover");
	addFiles(event.dataTransfer.files);
});
choose.onclick = () => dom.fileInput.click();
dom.fileInput.onchange = () => {
	addFiles(dom.fileInput.files);
	dom.fileInput.value = "";
};
clear.onclick = () => {
	for (const job of [...jobs]) removeJob(job);
	refresh();
	choose.focus();
};
dom.customFolderSelect.onclick = () => ipcRenderer.send("get-directory", "");
ipcRenderer.on("directory-path", (_event, paths) => {
	outputFolder = Array.isArray(paths) ? paths[0] : paths;
	updatePreview();
});
getId("reset-folder").onclick = () => {
	outputFolder = "";
	updatePreview();
	dom.customFolderSelect.focus();
};

function showSizes(container, before, after, estimated = false) {
	const sizes = document.createElement("bdi");
	sizes.dir = "ltr";
	sizes.textContent = formatBytes(before) + " → " + (estimated ? "~" : "") + formatBytes(Math.round(after));
	container.append(sizes);
	if (!before || before === after) return;
	const percent = Math.abs(100 * (1 - after / before));
	const change = document.createElement("span");
	if (after < before) change.className = "size-saving";
	change.textContent = (percent < 1 ? "<1" : Math.round(percent)) + "% " + t(after < before ? "sizeReduced" : "sizeIncreased");
	container.append(change);
}

async function runJob(job, settings) {
	job.row.className = "status-item processing";
	job.error.replaceChildren();
	job.status.innerHTML = '<div class="progressBarCompress" role="progressbar"></div><small></small>';
	job.status.firstChild.setAttribute("aria-label", job.file.name);
	job.status.lastChild.textContent = t("processing");
	job.row.scrollIntoView({block: "nearest"});
	try {
		job.output = generateOutputPath(job.file, settings);
		await compressVideo(job.file, settings, job.status, job.output);
		if (!isCancelled) {
			const {size} = await fs.promises.stat(job.output);
			completedOutputPaths.set(pathKey(job.output), job.output);
			job.state = "success";
			job.name.textContent = path.basename(job.output);
			job.name.title = job.output;
			job.meta.hidden = true;
			const saved = document.createElement("span");
			saved.textContent = "✓ " + t("fileSaved");
			job.status.replaceChildren(saved);
			showSizes(job.status, job.file.size, size);
			addOutputActions(job);
		}
	} catch (error) {
		if (!isCancelled) {
			job.state = "error";
			job.status.replaceChildren();
			showError(job.error, error, {fallback: "errorCompression"});
		}
	} finally {
		activeProcess = null;
		if (isCancelled && job.state !== "success") {
			job.state = "cancelled";
			job.status.textContent = t("compressionCancelled");
		}
		job.row.className = "status-item " + job.state;
	}
}

function pathKey(value) {
	const resolved = path.resolve(value);
	return ["win32", "darwin"].includes(os.platform()) ? resolved.toLowerCase() : resolved;
}

async function startCompression(queue) {
	if (isCompressing || !queue.length) return;
	if (activeInput && !activeInput.reportValidity()) return;
	const settings = getEncoderSettings();
	// FFmpeg uses -y. Never let a batch replace another source or completed result.
	const reserved = new Set(jobs.map(job => pathKey(job.source)));
	for (const job of queue) {
		const key = pathKey(generateOutputPath(job.file, settings));
		const completed = completedOutputPaths.get(key);
		if (completed && isMissingSync(completed)) completedOutputPaths.delete(key);
		if (reserved.has(key) || completedOutputPaths.has(key)) {
			showError(getId("compressorError"), "", {fallback: "outputConflict"});
			return;
		}
		reserved.add(key);
	}
	isCompressing = true;
	isCancelled = false;
	dom.cancelBtn.disabled = false;
	getId("compressionActivity").hidden = false;
	refresh();
	try {
		for (const [index, job] of queue.entries()) {
			batch.textContent = t("processing") + " " + (index + 1) + " / " + queue.length;
			await runJob(job, settings);
			if (isCancelled) break;
		}
	} finally {
		isCompressing = false;
		getId("compressionActivity").hidden = true;
		batch.textContent = "";
		refresh();
	}
}

dom.compressBtn.onclick = () => {
	const queue = pendingJobs();
	if (queue.length) startCompression(queue);
	else dom.fileInput.click();
};
dom.cancelBtn.onclick = () => {
	isCancelled = true;
	dom.cancelBtn.disabled = true;
	activeProcess?.kill();
};

/**
 * @param {File} file
 * @param {{ extension: string; audioFormat: string; outputPath: string; outputSuffix: string }} settings
 */
function generateOutputPath(file, settings) {
	const outputExtension = settings.extension;
	const inputPath = getFilePath(file) || file.name;
	const parsedFile = path.parse(inputPath);
	const outputDir = settings.outputPath || parsedFile.dir;
	const suffix = settings.outputSuffix ?? "_compressed";
	const ext = outputExtension === "no-video"
		? (settings.audioFormat === "mp3" ? ".mp3" : ".aac")
		: outputExtension === "unchanged" ? parsedFile.ext : "." + outputExtension;

	let outputPath = path.join(
		outputDir,
		`${parsedFile.name}${suffix}${ext}`,
	);

	// Guard against overwriting source file if output path equals input file
	if (pathKey(outputPath) === pathKey(inputPath)) {
		outputPath = path.join(
			outputDir,
			`${parsedFile.name}_compressed${ext}`,
		);
	}

	return outputPath;
}

/**
 * @param {File} file
 * @param {{ encoder: any; speed: any; videoQuality: any; audioQuality?: any; audioFormat: string, extension: string }} settings
 * @param {HTMLElement} status
 * @param {string} outputPath
 */
async function compressVideo(file, settings, status, outputPath) {
	const args = await buildFFmpegArgs(file, settings, outputPath);
	if (isCancelled) return;

	return new Promise((resolve, reject) => {
		const isTestMode = Boolean(window.electronAPI && window.electronAPI.isTest);
		const mockSpawn = isTestMode ? (window.__mockSpawn || window.__mockFfmpeg) : null;
		const spawnFn = mockSpawn || spawn;
		const ffmpegPath = getFfmpegPath();
		const child = spawnFn(ffmpegPath, args);

		activeProcess = child;

		let video_info = {duration: ""};
		let stderrOutput = "";

		child.stderr.on("data", (data) => {
			const dataStr = data.toString();

			stderrOutput += dataStr;
			if (stderrOutput.length > 50000) {
				stderrOutput = stderrOutput.slice(-30000);
			}

			// Parse duration
			const duration_match = dataStr.match(/Duration:\s*([\d:.]+)/);
			if (duration_match) {
				video_info.duration = duration_match[1];
			}

			// Parse progress
			const progressTime = dataStr.match(/time=\s*(\d+(?::\d+){1,2}(?:\.\d+)?)/);
			const totalSeconds = timeToSeconds(video_info.duration);
			const currentSeconds =
				progressTime && progressTime.length > 1
					? timeToSeconds(progressTime[1])
					: null;

			if (currentSeconds !== null && totalSeconds > 0 && !isCancelled) {
				const fraction = Math.min(1, currentSeconds / totalSeconds);
				const progress = Math.round(fraction * 100);
				const bar = status.firstChild;
				bar.style.setProperty("--progress", fraction);
				bar.setAttribute("aria-valuenow", progress);
				const speed = Number(dataStr.match(/speed=\s*([\d.]+)x/)?.[1]);
				status.lastChild.textContent = progress + "%" + (speed > 0
					? " · " + Number(speed.toFixed(2)) + "× · " + t("remainingTime") + " " + formatTime(Math.max(0, totalSeconds - currentSeconds) / speed)
					: "");
			}
		});

		child.on("error", reject);

		child.on("close", (code) => {
			if (code !== 0 && !isCancelled) {
				reject(
					new Error(
						`FFmpeg exited with code ${code}\n\n${stderrOutput.trim()}`,
					),
				);
			} else {
				resolve();
			}
		});
	});
}

function getCRFValue(settings) {
	const isHEVC =
		settings.encoder === "x265" ||
		settings.encoder === "hevc_qsv" ||
		settings.encoder === "hevc_amf" ||
		settings.encoder === "hevc_nvenc" ||
		settings.encoder === "hevc_vaapi" ||
		settings.encoder === "hevc_videotoolbox";

	if (settings.videoQuality === "small") {
		return isHEVC ? "32" : "28";
	}
	if (settings.videoQuality === "balanced") {
		return isHEVC ? "28" : "23";
	}
	if (settings.videoQuality === "high") {
		return isHEVC ? "23" : "18";
	}

	const num = parseInt(settings.videoQuality, 10);
	return isNaN(num) ? "23" : num.toString();
}

/**
 * @param {File} file
 * @param {{ encoder: string; speed: string; videoQuality: string; audioQuality: string; audioFormat: string }} settings
 * @param {string} outputPath
 */
async function buildFFmpegArgs(file, settings, outputPath) {
	const inputPath = getFilePath(file);
	console.log("Output path: " + outputPath);

	const resolvedSettings = {...settings};

	if (resolvedSettings.encoder === "auto") {
		try {
			const codec = await probeCodec(file);

			if (["hevc", "h265", "av1", "av01", "vp9"].includes(codec)) {
				resolvedSettings.encoder = "x265";
			} else {
				resolvedSettings.encoder = "x264";
			}
		} catch (error) {
			console.error(
				"Failed to detect input codec, falling back to x264",
				error,
			);
			resolvedSettings.encoder = "x264";
		}
	}

	const args = ["-hide_banner", "-y", "-stats", "-stats_period", "0.2", "-i", inputPath];

	let useBitrate = false;
	let videoBitrate = 0;
	let audioBitrate = 128000;

	const containerOverheadFactor = 0.985;

	if (resolvedSettings.videoQuality === "target-size") {
		try {
			const duration = await getVideoDuration(inputPath);
			if (duration > 0) {
				const targetSizeMB = parseFloat(resolvedSettings.targetSize);
				if (!isNaN(targetSizeMB) && targetSizeMB > 0) {
					const containerOverheadFactor = 0.985;
					const targetSizeBytes =
						targetSizeMB * 1024 * 1024 * containerOverheadFactor;
					const totalTargetBitrate = (targetSizeBytes * 8) / duration;

					if (totalTargetBitrate < 250000) {
						audioBitrate = 64000;
					}

					videoBitrate = totalTargetBitrate - audioBitrate;

					if (videoBitrate < 100000) {
						videoBitrate = Math.max(
							50000,
							totalTargetBitrate * 0.8,
						);
					}

					useBitrate = true;
				}
			}
		} catch (error) {
			console.error(
				"Failed to estimate duration for bitrate calculation, falling back to CRF 23",
				error,
			);
		}
	}

	if (resolvedSettings.videoQuality === "target-percent") {
		try {
			const duration = await getVideoDuration(inputPath);
			if (duration > 0) {
				const targetPercent = parseFloat(
					resolvedSettings.targetPercent,
				);
				if (
					!isNaN(targetPercent) &&
					targetPercent > 0 &&
					targetPercent <= 100
				) {
					const targetSizeBytes =
						file.size *
						(targetPercent / 100) *
						containerOverheadFactor;
					const targetBitrateBits = (targetSizeBytes * 8) / duration;

					audioBitrate = targetBitrateBits < 250000 ? 64000 : 128000;
					videoBitrate = targetBitrateBits - audioBitrate;

					if (videoBitrate < 100000) {
						videoBitrate = Math.max(50000, targetBitrateBits * 0.8);
						audioBitrate = Math.max(
							32000,
							targetBitrateBits - videoBitrate,
						);
					}
					useBitrate = true;
				}
			}
		} catch (error) {
			console.error(
				"Failed to estimate duration for percentage calculation, falling back to CRF 23",
				error,
			);
		}
	}

	const quality = getCRFValue(resolvedSettings);

    if (resolvedSettings.extension !== "no-video") {
	switch (resolvedSettings.encoder) {
		case "copy":
			args.push("-c:v", "copy");
			break;
		case "x264":
			args.push(
				"-c:v",
				"libx264",
				"-preset",
				resolvedSettings.speed,
				"-vf",
				"format=yuv420p",
			);
			if (useBitrate) {
				args.push("-b:v", Math.round(videoBitrate).toString());
			} else {
				args.push("-crf", quality);
			}
			break;
		case "x265":
			args.push(
				"-c:v",
				"libx265",
				"-vf",
				"format=yuv420p",
				"-preset",
				resolvedSettings.speed,
			);
			if (useBitrate) {
				args.push("-b:v", Math.round(videoBitrate).toString());
			} else {
				args.push("-crf", quality);
			}
			break;
		case "qsv":
		case "hevc_qsv": {
			const codec =
				resolvedSettings.encoder === "qsv" ? "h264_qsv" : "hevc_qsv";

			args.push(
				"-c:v",
				codec,
				"-vf",
				"format=yuv420p",
				"-preset",
				resolvedSettings.speed,
			);

			switch (resolvedSettings.speed) {
				case "medium":
					args.push(
						"-extbrc",
						"1",
						"-adaptive_i",
						"1",
						"-adaptive_b",
						"1",
					);
					break;

				case "slow":
					args.push(
						"-extbrc",
						"1",
						"-look_ahead_depth",
						"40",
						"-adaptive_i",
						"1",
						"-adaptive_b",
						"1",
						"-rdo",
						"1",
						"-mbbrc",
						"1",
					);
					break;
			}

			if (useBitrate) {
				args.push(
					"-b:v",
					Math.round(videoBitrate).toString(),
					"-rc_mode",
					"vbr",
				);
			} else {
				args.push("-global_quality", quality);
			}

			break;
		}
		case "vaapi":
		case "hevc_vaapi": {
			const codec =
				resolvedSettings.encoder === "vaapi"
					? "h264_vaapi"
					: "hevc_vaapi";

			args.push(
				"-vaapi_device",
				vaapi_device,
				"-vf",
				"format=nv12,hwupload",
				"-c:v",
				codec,
			);

			switch (resolvedSettings.speed) {
				case "medium":
					args.push("-async_depth", "4");
					break;

				case "slow":
					args.push("-async_depth", "4", "-b_depth", "2");
					break;
			}

			if (useBitrate) {
				args.push(
					"-rc_mode",
					"VBR",
					"-b:v",
					Math.round(videoBitrate).toString(),
				);
			} else {
				args.push("-qp", quality);
			}

			break;
		}
		case "nvenc":
		case "hevc_nvenc": {
			const codec =
				resolvedSettings.encoder === "nvenc"
					? "h264_nvenc"
					: "hevc_nvenc";

			args.push(
				"-c:v",
				codec,
				"-vf",
				"format=yuv420p",
				"-preset",
				getNvencPreset(resolvedSettings.speed),
			);

			switch (resolvedSettings.speed) {
				case "medium":
					args.push("-spatial_aq", "1", "-aq-strength", "8");
					break;

				case "slow":
					args.push(
						"-spatial_aq",
						"1",
						"-temporal_aq",
						"1",
						"-aq-strength",
						"8",
						"-rc-lookahead",
						"32",
					);
					break;
			}

			if (useBitrate) {
				args.push(
					"-rc",
					"vbr_hq",
					"-b:v",
					Math.round(videoBitrate).toString(),
				);

				if (resolvedSettings.speed === "medium") {
					args.push("-multipass", "qres");
				} else if (resolvedSettings.speed === "slow") {
					args.push("-multipass", "fullres");
				}
			} else {
				args.push("-rc", "vbr", "-cq", quality);
			}

			break;
		}
		case "amf": {
			const speedToQuality = {
				fast: "speed",
				medium: "balanced",
				slow: "quality",
			};

			const amfQuality =
				speedToQuality[resolvedSettings.speed] || "balanced";

			args.push(
				"-c:v",
				"h264_amf",
				"-vf",
				"format=yuv420p",
				"-quality",
				amfQuality,
			);

			switch (resolvedSettings.speed) {
				case "medium":
					args.push("-vbaq", "true");
					break;

				case "slow":
					args.push(
						"-usage",
						"high_quality",
						"-preanalysis",
						"true",
						"-preencode",
						"true",
						"-vbaq",
						"true",
						"-pa_lookahead_buffer_depth",
						"41",
						"-pa_paq_mode",
						"caq",
						"-pa_taq_mode",
						"2",
						"-pa_scene_change_detection_enable",
						"true",
						"-pa_high_motion_quality_boost_mode",
						"auto",
					);
					break;
			}

			if (useBitrate) {
				args.push(
					"-rc",
					resolvedSettings.speed === "fast" ? "cbr" : "hqcbr",
					"-b:v",
					Math.round(videoBitrate).toString(),
				);
			} else {
				args.push(
					"-rc",
					"cqp",
					"-qp_i",
					quality,
					"-qp_p",
					quality,
					"-qp_b",
					quality,
				);
			}

			break;
		}

		case "hevc_amf": {
			const speedToQuality = {
				fast: "speed",
				medium: "balanced",
				slow: "quality",
			};

			const amfQuality =
				speedToQuality[resolvedSettings.speed] || "balanced";

			args.push(
				"-c:v",
				"hevc_amf",
				"-vf",
				"format=yuv420p",
				"-quality",
				amfQuality,
			);

			switch (resolvedSettings.speed) {
				case "medium":
					args.push("-vbaq", "true");
					break;

				case "slow":
					args.push(
						"-usage",
						"high_quality",
						"-preanalysis",
						"true",
						"-preencode",
						"true",
						"-vbaq",
						"true",
						"-pa_lookahead_buffer_depth",
						"41",
						"-pa_paq_mode",
						"caq",
						"-pa_taq_mode",
						"2",
						"-pa_scene_change_detection_enable",
						"true",
						"-pa_high_motion_quality_boost_mode",
						"auto",
					);
					break;
			}

			if (useBitrate) {
				args.push(
					"-rc",
					resolvedSettings.speed === "fast" ? "cbr" : "hqcbr",
					"-b:v",
					Math.round(videoBitrate).toString(),
				);
			} else {
				args.push("-rc", "cqp", "-qp_i", quality, "-qp_p", quality);
			}

			break;
		}
		case "videotoolbox":
			args.push("-c:v", "h264_videotoolbox", "-vf", "format=yuv420p");
			if (useBitrate) {
				args.push("-b:v", Math.round(videoBitrate).toString());
			} else {
				args.push("-q:v", quality);
			}
			break;
		case "hevc_videotoolbox":
			args.push("-c:v", "hevc_videotoolbox", "-vf", "format=yuv420p");
			if (useBitrate) {
				args.push("-b:v", Math.round(videoBitrate).toString());
			} else {
				args.push("-q:v", quality);
			}
			break;
	}}

	if (resolvedSettings.extension === "no-video") {
		const audioFormat =
			resolvedSettings.audioFormat === "copy"
				? "aac"
				: resolvedSettings.audioFormat;
		const audioBitrateString = `${Math.round(audioBitrate / 1000)}k`;
		args.push("-vn", "-c:a", audioFormat);
		if (audioFormat !== "copy") {
			args.push("-b:a", audioBitrateString);
		}
	} else {
			const audioFormat =
			useBitrate && resolvedSettings.audioFormat === "copy"
			    ? "aac"
			    : resolvedSettings.audioFormat;
			
			args.push("-c:a", audioFormat);
			
			if (audioFormat !== "copy") {
				const audioBitrateString = `${Math.round(audioBitrate / 1000)}k`;
				args.push("-b:a", audioBitrateString);
			}
		}

	args.push(outputPath);

	return args;
}

/**
 * @returns {{ encoder: string; speed: string; videoQuality: string; audioQuality?: string; audioFormat: string, extension: string, outputPath:string, outputSuffix: string }} settings
 */
function getEncoderSettings() {
	return {
		encoder: dom.encoder.value,
		speed: dom.compressionSpeed.value,
		videoQuality: dom.videoQuality.value,
		audioFormat: dom.audioFormat.value,
		extension: dom.fileExtension.value,
		outputPath: outputFolder,
		outputSuffix: dom.outputSuffix ? dom.outputSuffix.value : "_compressed",
		targetSize: dom.targetSizeInput ? dom.targetSizeInput.value : "25",
		targetPercent: dom.targetPercentInput
			? dom.targetPercentInput.value
			: "50",
	};
}

/**
 * @param {string | number} speed
 */
function getNvencPreset(speed) {
	const presets = {fast: "p3", medium: "p4", slow: "p5"};
	return presets[speed] || "p4";
}

function getVideoDuration(filePath) {
	const ffprobe = getFfprobePath();
	return new Promise((resolve, reject) => {
		const isTestMode = Boolean(window.electronAPI && window.electronAPI.isTest);
		const mockSpawn = isTestMode ? (window.__mockSpawn || window.__mockFfmpeg) : null;
		const spawnFn = mockSpawn || spawn;
		const child = spawnFn(ffprobe, [
			"-v",
			"error",
			"-show_entries",
			"format=duration",
			"-of",
			"default=noprint_wrappers=1:nokey=1",
			filePath,
		]);

		let output = "";
		const timeout = setTimeout(() => {
			child.kill();
			reject(new Error("ffprobe timeout"));
		}, 10000);
		child.stdout.on("data", (data) => {
			output += data.toString();
		});
		child.on("close", (code) => {
			clearTimeout(timeout);
			if (code === 0) {
				const duration = parseFloat(output.trim());
				if (!isNaN(duration)) {
					resolve(duration);
				} else {
					reject(new Error("Invalid duration format"));
				}
			} else {
				reject(new Error(`ffprobe exited with code ${code}`));
			}
		});
		child.on("error", (err) => {
			clearTimeout(timeout);
			reject(err);
		});
	});
}

function probeCodec(file) {
	if (!codecs.has(file)) {
		codecs.set(file, getVideoCodec(getFilePath(file)).catch(() => ""));
	}
	return codecs.get(file);
}

function getVideoCodec(filePath) {
	const ffprobe = getFfprobePath();
	return new Promise((resolve) => {
		const isTestMode = Boolean(window.electronAPI && window.electronAPI.isTest);
		const mockSpawn = isTestMode ? (window.__mockSpawn || window.__mockFfmpeg) : null;
		const spawnFn = mockSpawn || spawn;
		const child = spawnFn(ffprobe, [
			"-v",
			"error",
			"-select_streams",
			"v:0",
			"-show_entries",
			"stream=codec_name",
			"-of",
			"default=noprint_wrappers=1:nokey=1",
			filePath,
		]);
		let output = "";
		const timeout = setTimeout(() => {
			child.kill();
			resolve("");
		}, 5000);

		child.stdout.on("data", (data) => {
			output += data.toString();
		});
		child.on("close", (code) => {
			clearTimeout(timeout);
			if (code === 0) {
				resolve(output.trim().toLowerCase());
			} else {
				resolve("");
			}
		});
		child.on("error", () => {
			clearTimeout(timeout);
			resolve("");
		});
	});
}

const crf = getId("crf-val");
const unit = getId("target-unit");
const presets = document.querySelector(".quality-presets");
const modes = document.querySelector(".compression-modes");
let mode = "quality";
let preset = "balanced";
let activeInput;

function updatePreview() {
	const settings = getEncoderSettings();
	const pending = pendingJobs();
	const first = pending[0];
	dom.customFolderPath.textContent = outputFolder || t("outputInSameFolder");
	dom.customFolderSelect.title = outputFolder || t("changeFolder");
	getId("reset-folder").hidden = !outputFolder;
	getId("encoder-summary").textContent = [dom.fileExtension, dom.encoder, dom.compressionSpeed]
		.map(select => select.selectedOptions[0].textContent).join(" · ");
	getId("output-preview").textContent = first
		? path.basename(generateOutputPath(first.file, settings)) + (pending.length > 1 ? " +" + (pending.length - 1) : "")
		: "";
	getId("target-label").textContent = t(unit.value === "target-percent" ? "percentOriginal" : "sizePerFile");
	const preview = getId("target-preview");
	preview.textContent = "";
	if (mode === "target-size" && first && activeInput.validity.valid) {
		const before = pending.reduce((total, job) => total + job.file.size, 0);
		const after = unit.value === "target-size"
			? activeInput.valueAsNumber * 1024 * 1024 * pending.length
			: before * activeInput.valueAsNumber / 100;
		if (pending.length > 1) preview.append(t("totalSize"));
		showSizes(preview, before, after, true);
	}
}

function updateMode() {
	for (const button of modes.children) button.setAttribute("aria-pressed", button.dataset.quality === mode);
	for (const button of presets.children) button.setAttribute("aria-pressed", button.dataset.quality === preset);
	presets.hidden = mode !== "quality";
	dom.customQualityContainer.hidden = mode !== "custom";
	dom.targetSizeContainer.hidden = mode !== "target-size";
	const percent = unit.value === "target-percent";
	dom.targetSizeInput.hidden = percent;
	dom.targetPercentInput.hidden = !percent;
	const target = percent ? dom.targetPercentInput : dom.targetSizeInput;
	getId("target-label").htmlFor = target.id;
	activeInput = mode === "quality" ? null : mode === "custom" ? crf : target;
	dom.videoQuality.value = mode === "quality" ? preset : mode === "custom" ? crf.value : unit.value;
	const {valueAsNumber, min, max} = dom.qualitySlider;
	dom.qualitySlider.style.setProperty("--fill", (valueAsNumber - min) / (max - min) * 100 + "%");
	updatePreview();
}

const modePanels = {quality: presets, "target-size": dom.targetSizeContainer, custom: dom.customQualityContainer};
const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
let modeAnimation;
for (const button of modes.children) button.onclick = () => {
	if (mode === button.dataset.quality) return;
	const previousHeight = modePanels[mode].offsetHeight;
	modeAnimation?.cancel();
	mode = button.dataset.quality;
	updateMode();
	if (reducedMotion.matches) return;
	const panel = modePanels[mode];
	modeAnimation = panel.animate({
		boxSizing: ["border-box", "border-box"],
		height: [previousHeight + "px", panel.offsetHeight + "px"],
		overflow: ["clip", "clip"],
		opacity: [0.35, 1],
	}, {duration: 180, easing: "cubic-bezier(.2, .8, .2, 1)"});
};
for (const button of presets.children) button.onclick = () => {
	preset = button.dataset.quality;
	updateMode();
};
options.oninput = event => {
	if (event.target === dom.qualitySlider) crf.value = dom.qualitySlider.value;
	if (event.target === crf && crf.validity.valid) dom.qualitySlider.value = crf.value;
	clearError(getId("compressorError"));
	updateMode();
};
dom.advancedToggleBtn.onclick = () => {
	const panel = dom.advancedSettingsCollapse;
	panel.hidden = !panel.hidden;
	panel.inert = panel.hidden;
	dom.advancedToggleBtn.setAttribute("aria-expanded", !panel.hidden);
};
getId("reset-encoding").onclick = () => {
	for (const select of dom.advancedSettingsCollapse.querySelectorAll("select")) {
		select.value = Array.from(select.options).find(option => option.defaultSelected)?.value ?? select.options[0].value;
	}
	updatePreview();
};
document.addEventListener("translations-loaded", () => refresh({preserveError: true}));
updateMode();
refresh();
