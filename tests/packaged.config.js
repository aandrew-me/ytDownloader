const { defineConfig } = require("@playwright/test");

module.exports = defineConfig({
	testDir: __dirname,
	testMatch: "app.packaged.js",
	workers: 1,
	// Allow the Windows ZIP extractor up to 3 minutes without consuming the whole test budget.
	timeout: process.platform === "win32" ? 360_000 : 180_000,
	expect: { timeout: 30_000 },
	reporter: "list",
	outputDir: "../test-results/packaged",
});
