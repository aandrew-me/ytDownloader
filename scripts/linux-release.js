const { execFileSync } = require("node:child_process")
const { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } = require("node:fs")
const { tmpdir } = require("node:os")
const path = require("node:path")
const { Arch, build, createTargets, Platform } = require("electron-builder")
const { getAppImageTools } = require("app-builder-lib/out/toolsets/linux")
const { build: config, publish: { owner, repo }, version } = require("../package.json")

function embedUpdateInfo(runtime, info) {
	const sections = execFileSync("readelf", ["-SW", runtime], { encoding: "utf8" })
	const section = sections.match(/\.upd_info\s+PROGBITS\s+\w+\s+([\da-f]+)\s+([\da-f]+)/i)
	if (!section) throw new Error("Missing AppImage .upd_info section")
	const offset = parseInt(section[1], 16)
	const size = parseInt(section[2], 16)
	const data = readFileSync(runtime)
	if (offset + size > data.length || Buffer.byteLength(info) >= size) {
		throw new Error("Invalid AppImage update information size")
	}
	data.fill(0, offset, offset + size)
	data.write(info, offset)
	writeFileSync(runtime, data)
}

async function main(arch, publish) {
	const machine = { x64: "x86_64", arm64: "aarch64" }[arch]
	if (!machine) throw new Error("Expected x64 or arm64")
	const homepage = `https://github.com/${owner}/${repo}`
	const name = config.productName
	const base = `${name}_Linux${arch === "arm64" ? "_arm64" : ""}`
	const image = `${base}.AppImage`
	// Some AppImageUpdate versions match the entire download URL (AppImageUpdate#252).
	const info = `gh-releases-zsync|${owner}|${repo}|latest|*${image}.zsync`
	const entry = {
		"X-AppImage-Homepage": homepage,
		"X-AppImage-Name": name,
		"X-AppImage-Version": version,
		"X-AppImage-Arch": machine,
		"X-AppImage-UpdateURL": homepage,
	}

	// Embed before electron-builder computes the block map and SHA-512. Leave its cache intact.
	const tools = await getAppImageTools(config.toolsets.appimage, Arch[arch])
	const dir = mkdtempSync(path.join(tmpdir(), "ytd-appimage-"))
	try {
		cpSync(path.dirname(tools.mksquashfs), dir, { recursive: true, verbatimSymlinks: true })
		embedUpdateInfo(path.join(dir, "runtimes", path.basename(tools.runtime)), info)
		process.env.APPIMAGE_TOOLS_PATH = dir
		await build({
			targets: createTargets([Platform.LINUX], null, arch),
			publish: publish === "--publish=always" ? "always" : "never",
			config: {
				linux: { artifactName: base + ".${ext}" },
				appImage: { desktop: { entry } },
			},
		})
	} finally {
		rmSync(dir, { recursive: true, force: true })
	}

	const cwd = config.directories.output
	const embedded = execFileSync(`./${image}`, ["--appimage-updateinformation"], { cwd, encoding: "utf8" })
	if (embedded.trim() !== info) throw new Error("Unexpected AppImage update information")
	execFileSync("zsyncmake", ["-u", image, image], { cwd, stdio: "inherit" })
}

main(...process.argv.slice(2)).catch(error => {
	console.error(error)
	process.exitCode = 1
})
