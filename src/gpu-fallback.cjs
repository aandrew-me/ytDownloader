function gpuVendor(model) {
	if (/amd|radeon|advanced micro devices/i.test(model)) return "Advanced Micro Devices";
	if (/nvidia/i.test(model)) return "NVIDIA";
	if (/intel/i.test(model)) return "Intel";
	if (/apple/i.test(model)) return "Apple";
	return model;
}

// Chromium may expose only a software renderer when acceleration is disabled.
module.exports = async function gpuFallback(spawn, platform = process.platform, fs = require("node:fs/promises")) {
	try {
		if (platform === "linux") {
			const vendors = { "0x10de": "NVIDIA", "0x8086": "Intel", "0x1002": "Advanced Micro Devices" };
			const controllers = [];
			for (const card of await fs.readdir("/sys/class/drm")) {
				if (!/^card\d+$/.test(card)) continue;
				const id = await fs.readFile(`/sys/class/drm/${card}/device/vendor`, "utf8").catch(() => "");
				const vendor = vendors[id.trim().toLowerCase()];
				if (vendor) controllers.push({ vendor, model: "" });
			}
			return controllers;
		}
		if (platform !== "darwin" && platform !== "win32") return [];
		const mac = platform === "darwin";
		const child = mac
			? spawn("/usr/sbin/system_profiler", ["SPDisplaysDataType", "-json"], { timeout: 10000 })
			: spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command",
				"[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false); Get-CimInstance Win32_VideoController | Select-Object -ExpandProperty Name"],
			{ windowsHide: true, timeout: 10000 });
		let output = "";
		child.stdout.setEncoding("utf8");
		child.stdout.on("data", chunk => { output += chunk; });
		const code = await new Promise((resolve, reject) => {
			child.once("error", reject);
			child.once("close", resolve);
		});
		if (code !== 0) return [];
		const names = mac
			? JSON.parse(output).SPDisplaysDataType.map(device => device.sppci_model || device._name)
			: output.trim().split(/\r?\n/);
		return names.filter(Boolean).map(model => ({ vendor: gpuVendor(model), model }));
	} catch {
		return [];
	}
};
