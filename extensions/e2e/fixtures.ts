import { test as base, chromium, type BrowserContext, type Page } from "@playwright/test";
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
