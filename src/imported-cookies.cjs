const fs = require("node:fs/promises");
const path = require("node:path");
const { randomUUID } = require("node:crypto");

async function readOptional(file) {
	try {
		return await fs.readFile(file);
	} catch (error) {
		if (error.code !== "ENOENT") throw error;
	}
}

function legacyBlocks({ blocks, combined }, disk) {
	if (blocks) {
		try {
			const items = JSON.parse(blocks).map(item => typeof item === "string" ? item : item.content);
			if (items.every(item => typeof item === "string") && items.some(item => item.trim())) return items;
			if (items.every(item => typeof item === "string") && !combined && !disk?.length) return [];
		} catch {
			// Earlier versions also saved a combined copy.
		}
		if (!combined && !disk?.length) throw new Error("Invalid legacy cookie blocks");
	}
	const text = combined?.trim() ? combined : disk?.toString("utf8");
	return text ? [text] : [];
}

function createImportedCookies(directory, storage) {
	const file = path.join(directory, "imported-cookies.enc");
	const legacy = path.join(directory, "cookies.txt");
	let blocks;
	let temporary = false;
	let pending = Promise.resolve();

	// Keep exports and deletion ordered with edits even when the keyring is slow.
	function enqueue(operation) {
		const result = pending.then(operation);
		pending = result.catch(() => {});
		return result;
	}

	async function persist(items) {
		if (!await storage.isAsyncEncryptionAvailable() ||
			(process.platform === "linux" && storage.getSelectedStorageBackend() === "basic_text")) {
			throw new Error("Secure storage unavailable");
		}
		const text = JSON.stringify(items);
		const encrypted = await storage.encryptStringAsync(text);
		const temp = file + "." + randomUUID();
		try {
			await fs.writeFile(temp, encrypted, { flag: "wx", mode: 0o600 });
			const verified = await storage.decryptStringAsync(await fs.readFile(temp));
			if (verified.result !== text) throw new Error("Cookie verification failed");
			await fs.rename(temp, file);
		} finally {
			await fs.rm(temp, { force: true });
		}
	}

	async function save(items) {
		if (!Array.isArray(items) || !items.every(item => typeof item === "string")) throw new Error("Invalid cookies");
		if (!items.some(item => item.trim())) {
			await fs.rm(legacy, { force: true });
			await fs.rm(file, { force: true });
			temporary = false;
		} else {
			try {
				await persist(items);
				await fs.rm(legacy, { force: true });
				temporary = false;
			} catch {
				// Keep the previous copy intact. Never fall back to writing plaintext.
				temporary = true;
			}
		}
		blocks = items;
		return { temporary };
	}

	async function readEncrypted() {
		const encrypted = await readOptional(file);
		if (!encrypted) return;
		const { result } = await storage.decryptStringAsync(encrypted);
		const items = JSON.parse(result);
		if (!Array.isArray(items) || !items.every(item => typeof item === "string")) throw new Error("Invalid cookie store");
		return items;
	}

	return {
		initialize: data => enqueue(async () => {
			if (blocks && (blocks.length || (!data.blocks && !data.combined))) return { temporary };
			const items = await readEncrypted();
			if (items) {
				await fs.rm(legacy, { force: true });
				blocks = items;
			} else {
				const disk = await readOptional(legacy);
				if (disk || data.blocks || data.combined) return save(legacyBlocks(data, disk));
				blocks = [];
			}
			return { temporary };
		}),
		read: () => enqueue(() => {
			if (!blocks) throw new Error("Cookie store unavailable");
			return blocks;
		}),
		readForDownload: () => enqueue(async () => {
			if (blocks) return blocks;
			// Startup checks can precede the renderer's higher-priority legacy imports.
			// Read a snapshot without committing a migration or unlocking edits.
			try {
				return await readEncrypted() ?? legacyBlocks({}, await readOptional(legacy));
			} catch {
				return [];
			}
		}),
		write: items => enqueue(() => {
			if (!blocks && items.some(item => item.trim())) throw new Error("Cookie store unavailable");
			return save(items);
		}),
	};
}

module.exports = { createImportedCookies };
