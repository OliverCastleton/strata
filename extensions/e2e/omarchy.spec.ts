// The Omarchy skin end to end: the sidebar asks packaging/arch/strata-omarchy-host (the real script) for the
// current Omarchy theme over native messaging, switches the skin to Omarchy the first time, and paints its
// pages with the theme's colours. A fake home folder holds the theme; the host is registered in the test
// profile's own NativeMessagingHosts folder, where Chromium looks for user-level hosts.
import { test as base, chromium, expect } from "@playwright/test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { IDS, collectErrors, extensionFolders, url } from "./fixtures";

const HOST = resolve(import.meta.dirname, "../../packaging/arch/strata-omarchy-host");

base("the sidebar follows the current Omarchy theme", async () => {
  base.skip(process.platform !== "linux", "Omarchy is Linux only");
  const home = mkdtempSync(join(tmpdir(), "strata-omarchy-home-"));
  const theme = join(home, ".config/omarchy/current/theme");
  mkdirSync(theme, { recursive: true });
  writeFileSync(join(theme, "colors.toml"), 'accent = "#7aa2f7"\nforeground = "#a9b1d6"\nbackground = "#1a1b26"\ncolor1 = "#f7768e"\n');
  writeFileSync(join(home, ".config/omarchy/current/theme.name"), "tokyo-night");

  const profile = mkdtempSync(join(tmpdir(), "strata-omarchy-profile-"));
  mkdirSync(join(profile, "NativeMessagingHosts"));
  writeFileSync(join(profile, "NativeMessagingHosts", "dev.strata.omarchy.json"), JSON.stringify({
    name: "dev.strata.omarchy",
    description: "test",
    path: HOST,
    type: "stdio",
    allowed_origins: [`chrome-extension://${IDS.sidebar}/`],
  }));

  const dirs = extensionFolders().join(",");
  const ctx = await chromium.launchPersistentContext(profile, {
    channel: "chromium",
    headless: true,
    executablePath: process.env.CHROMIUM_PATH || undefined,
    args: [`--disable-extensions-except=${dirs}`, `--load-extension=${dirs}`],
    env: { ...process.env, HOME: home },
  });
  try {
    const page = await ctx.newPage();
    const errors = collectErrors(page);
    await page.goto(url("sidebar", "panel.html"));
    const root = page.locator("html");
    await expect(root).toHaveAttribute("data-skin", /.+/);
    await expect.poll(() => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--st-page").trim()), { timeout: 10_000 })
      .toBe("#1a1b26");
    expect(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--st-accent").trim())).toBe("#7aa2f7");
    const prefs = await page.evaluate(async () => (await chrome.storage.local.get("strata.ui"))["strata.ui"]);
    expect(prefs.skin).toBe("omarchy");
    expect(errors).toEqual([]);
  } finally {
    await ctx.close();
  }
});
