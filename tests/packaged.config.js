const { defineConfig } = require("@playwright/test");

module.exports = defineConfig({
	testDir: __dirname,
	testMatch: "app.packaged.js",
	workers: 1,
	timeout: 180_000,
	expect: { timeout: 30_000 },
	reporter: "list",
	outputDir: "../test-results/packaged",
});
