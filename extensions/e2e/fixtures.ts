import { test as base, chromium, type BrowserContext, type Page } from "@playwright/test";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";

export const IDS = {
  sidebar: "dbfeglhhacjlleaobblehlgidplpjdfg",
  home: "hbmmfcklpgpdbfknjhgileofcmefanhp",
  soros: "hecgimlechlkknoemokhdjidaajaddia",
  pip: "phmhflkkkkhmapogjjdecdkcpicbmklp",
  ubol: "ajoibhlkgbpidobfedbbdddbicmeialo",
  webstore: "cfapkdmfmeodanleikbgmkkecmeedkkk",
} as const;

export const extensionsDir = resolve(process.env.STRATA_EXTENSIONS ?? join(import.meta.dirname, "../../out/strata-extensions"));

export function extensionFolders(): string[] {
  if (!existsSync(extensionsDir)) throw new Error(`No extensions at ${extensionsDir}: run scripts/bundle_extensions.sh or set STRATA_EXTENSIONS`);
  return readdirSync(extensionsDir)
    .map((n) => join(extensionsDir, n))
    .filter((d) => existsSync(join(d, "manifest.json")));
}

/** Errors and warnings a page logs while a test runs. */
export function collectErrors(page: Page): string[] {
  const out: string[] = [];
  page.on("console", (m) => { if (m.type() === "error") out.push(`console: ${m.text()}`); });
  page.on("pageerror", (e) => out.push(`pageerror: ${e.message}`));
  return out;
}

/**
 * Soros for Strata opens its options page once, on install. Chromium may load it into the blank tab a test
 * is about to use, interrupting that test's navigation: wait for it before any test runs.
 */
export async function firstRunSettled(ctx: BrowserContext): Promise<void> {
  if (!extensionFolders().some((d) => basename(d) === "soros")) return;
  const options = `chrome-extension://${IDS.soros}/options.html`;
  for (let i = 0; i < 25 && !ctx.pages().some((p) => p.url().startsWith(options)); i++) await new Promise((r) => setTimeout(r, 200));
}

export const test = base.extend<{}, { ctx: BrowserContext }>({
  ctx: [
    async ({}, use) => {
      const dirs = extensionFolders().join(",");
      const ctx = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), "strata-e2e-")), {
        channel: "chromium",
        headless: true,
        executablePath: process.env.CHROMIUM_PATH || undefined,
        args: [`--disable-extensions-except=${dirs}`, `--load-extension=${dirs}`],
      });
      // Wait for every extension's service worker to start.
      const want = extensionFolders().length;
      for (let i = 0; i < 50 && ctx.serviceWorkers().length < want; i++) await new Promise((r) => setTimeout(r, 200));
      await firstRunSettled(ctx);
      await use(ctx);
      await ctx.close();
    },
    { scope: "worker" },
  ],
});
export const expect = test.expect;
export const url = (ext: keyof typeof IDS, page: string) => `chrome-extension://${IDS[ext]}/${page}`;

// ---------------------------------------------------------------- a real window (windowed.spec, hosted.spec)

/** Why windowed tests cannot run here, or "" when they can: a display, xdotool and a Strata build. */
export function windowedUnavailable(): string {
  if (process.platform !== "linux") return "windowed tests run on Linux (X11)";
  if (!process.env.DISPLAY) return "needs a display (Xvfb is enough)";
  if (spawnSync("xdotool", ["version"]).status !== 0) return "needs xdotool";
  if (!process.env.CHROMIUM_PATH) return "needs a Strata build (CHROMIUM_PATH)";
  return "";
}

/** Press keys through the window system: the only way they reach the browser's own shortcuts. */
export const pressKeys = (combo: string) => execFileSync("xdotool", ["key", "--clearmodifiers", combo]);
/** Move the pointer to screen coordinates (the window is at 0,0). */
export const pointerTo = (x: number, y: number) => execFileSync("xdotool", ["mousemove", String(x), String(y)]);

/**
 * A windowed browser at the top left of the screen, with a tab showing one of the sidebar's own pages:
 * chrome.extension.getViews() there reaches the sidebar's popup, side panel and hosted pages.
 */
export async function launchWindowed(): Promise<{ ctx: BrowserContext; probe: Page; strata: boolean }> {
  const dirs = extensionFolders().join(",");
  const ctx = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), "strata-windowed-")), {
    headless: false,
    executablePath: process.env.CHROMIUM_PATH,
    viewport: null,
    args: [`--disable-extensions-except=${dirs}`, `--load-extension=${dirs}`, "--window-size=1300,800", "--window-position=0,0"],
  });
  const want = extensionFolders().length;
  for (let i = 0; i < 50 && ctx.serviceWorkers().length < want; i++) await new Promise((r) => setTimeout(r, 200));
  await firstRunSettled(ctx);
  const probe = await ctx.newPage();
  await probe.goto(url("sidebar", "library.html"));
  const strata = await probe.evaluate(() => "strata" in chrome);
  return { ctx, probe, strata };
}
