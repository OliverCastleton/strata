import { defineConfig } from "@playwright/test";

// Smoke tests of the bundled extensions in a real Chromium. The extensions come
// from STRATA_EXTENSIONS (one folder per extension, as built by
// scripts/bundle_extensions.sh into out/strata-extensions).
export default defineConfig({
  testDir: ".",
  timeout: 60_000,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["list"], ["github"]] : "list",
});
