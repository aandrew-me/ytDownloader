const { spawn } = require("node:child_process");
const { existsSync } = require("node:fs");
const { cp, mkdir, mkdtemp, rename, rm } = require("node:fs/promises");
const path = require("node:path");
const { flipFuses, FuseVersion, FuseV1Options, getCurrentFuseWire } = require("@electron/fuses");

// electron-builder flips the fuse only for packaged apps. Keep a separate
// development runtime so the original Electron installation stays intact.
async function developmentElectron() {
	const electron = require("electron");
	const { version } = require("electron/package.json");
	const source = process.platform === "darwin" ? path.resolve(electron, "../../../..") : path.dirname(electron);
	const relative = path.relative(source, electron);
	const cache = path.join(__dirname, "../node_modules/.cache/ytdownloader");
	const target = path.join(cache, `electron-${version}-${process.platform}-${process.arch}-encrypted`);
	const executable = path.join(target, relative);
	if (existsSync(executable)) return executable;

	await mkdir(cache, { recursive: true });
	const temp = await mkdtemp(path.join(cache, "runtime-"));
	try {
		await cp(source, temp, { recursive: true, verbatimSymlinks: true });
		const binary = path.join(temp, relative);
		const fuse = FuseV1Options.EnableCookieEncryption;
		await flipFuses(binary, {
			version: FuseVersion.V1,
			[fuse]: true,
			resetAdHocDarwinSignature: process.platform === "darwin",
		});
		if ((await getCurrentFuseWire(binary))[fuse] !== "1".charCodeAt(0)) {
			throw new Error("Could not enable Electron cookie encryption");
		}
		await rename(temp, target);
	} catch (error) {
		await rm(temp, { recursive: true, force: true });
		if (!existsSync(executable)) throw error;
	}
	return executable;
}

if (require.main === module) {
	developmentElectron().then(executable => {
		const child = spawn(executable, process.argv.slice(2), { stdio: "inherit" });
		for (const signal of ["SIGINT", "SIGTERM", "SIGUSR2"]) {
			process.on(signal, () => child.kill(signal));
		}
		child.on("close", code => { process.exitCode = code ?? 1; });
	}).catch(error => {
		console.error(error);
		process.exitCode = 1;
	});
}

module.exports = { developmentElectron };
