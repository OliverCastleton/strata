// Sync between two Strata browsers through a real Soros server (design/spec/09). Opt-in: needs a Soros
// core you can write to, e.g. a throwaway one, and a token with browser:read and browser:write:
//   SOROS_TEST_URL=http://127.0.0.1:8700 SOROS_TEST_TOKEN=... npx playwright test sync
// The server must allow the sidebar's origin (SOROS_CORS_ORIGINS=chrome-extension://dbfeglhhacjlleaobblehlgidplpjdfg),
// because a test cannot click the "allow access to this server" prompt.
import { test as base, chromium, expect, type BrowserContext, type Page } from "@playwright/test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { extensionFolders, url } from "./fixtures";

const SERVER = process.env.SOROS_TEST_URL ?? "";
const TOKEN = process.env.SOROS_TEST_TOKEN ?? "";

async function browser(device: string): Promise<{ ctx: BrowserContext; page: Page }> {
  const dirs = extensionFolders().join(",");
  const ctx = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), "strata-sync-")), {
    channel: "chromium",
    headless: true,
    executablePath: process.env.CHROMIUM_PATH || undefined,
    args: [`--disable-extensions-except=${dirs}`, `--load-extension=${dirs}`],
  });
  // Let every extension start (Soros for Strata opens its options page on first run), then open ours.
  const want = extensionFolders().length;
  for (let i = 0; i < 50 && ctx.serviceWorkers().length < want; i++) await new Promise((r) => setTimeout(r, 200));
  await new Promise((r) => setTimeout(r, 500));
  const page = await ctx.newPage();
  await page.goto(url("sidebar", "panel.html"));
  await page.evaluate(async ([server, token, device]) => {
    await chrome.storage.local.set({ "strata.sync": { server, token, device, enabled: true } });
  }, [SERVER, TOKEN, device]);
  return { ctx, page };
}

const sync = (p: Page) => p.evaluate(() => chrome.runtime.sendMessage({ type: "strata.sync.now" }));

/** Titles and addresses under the bar folder called `folder`, or null when there is no such folder. */
const listing = (p: Page, folder: string) => p.evaluate(async (folder) => {
  const bar = (await chrome.bookmarks.getChildren("1"));
  const found = bar.filter((n) => !n.url && n.title === folder);
  if (found.length === 0) return null;
  if (found.length > 1) return `${found.length} folders called ${folder}`;
  return (await chrome.bookmarks.getChildren(found[0].id)).map((n) => `${n.title} ${n.url ?? "(folder)"}`);
}, folder);

base("two browsers keep one library through Soros", async () => {
  base.skip(!SERVER || !TOKEN, "set SOROS_TEST_URL and SOROS_TEST_TOKEN");
  base.setTimeout(120_000);
  const run = Date.now().toString(36);
  const folder = `Sync test ${run}`;
  const a = await browser(`A ${run}`);
  const b = await browser(`B ${run}`);
  try {
    // A: a folder with two pages. B already has the same folder and one of the pages, made by hand.
    await a.page.evaluate(async (folder) => {
      const f = await chrome.bookmarks.create({ parentId: "1", title: folder });
      await chrome.bookmarks.create({ parentId: f.id, title: "Example", url: "https://example.com/" });
      await chrome.bookmarks.create({ parentId: f.id, title: "Example org", url: "https://example.org/" });
    }, folder);
    await b.page.evaluate(async (folder) => {
      const f = await chrome.bookmarks.create({ parentId: "1", title: folder });
      await chrome.bookmarks.create({ parentId: f.id, title: "Example", url: "https://example.com/" });
    }, folder);

    expect(await sync(a.page)).toMatchObject({ ok: true });
    expect(await sync(b.page)).toMatchObject({ ok: true });
    // B's first sync merges: one folder, no second copy of the page both had.
    expect(await listing(b.page, folder)).toEqual(["Example https://example.com/", "Example org https://example.org/"]);

    // B renames a page; A picks it up.
    await b.page.evaluate(async (folder) => {
      const f = (await chrome.bookmarks.getChildren("1")).find((n) => n.title === folder)!;
      const page = (await chrome.bookmarks.getChildren(f.id)).find((n) => n.url === "https://example.org/")!;
      await chrome.bookmarks.update(page.id, { title: "Renamed on B" });
    }, folder);
    expect(await sync(b.page)).toMatchObject({ ok: true });
    expect(await sync(a.page)).toMatchObject({ ok: true });
    expect(await listing(a.page, folder)).toEqual(["Example https://example.com/", "Renamed on B https://example.org/"]);

    // A deletes a page; B loses it too.
    await a.page.evaluate(async (folder) => {
      const f = (await chrome.bookmarks.getChildren("1")).find((n) => n.title === folder)!;
      const page = (await chrome.bookmarks.getChildren(f.id)).find((n) => n.url === "https://example.com/")!;
      await chrome.bookmarks.remove(page.id);
    }, folder);
    expect(await sync(a.page)).toMatchObject({ ok: true });
    expect(await sync(b.page)).toMatchObject({ ok: true });
    expect(await listing(b.page, folder)).toEqual(["Renamed on B https://example.org/"]);

    // Nothing left to do: a second round sends and gets nothing.
    expect(await sync(a.page)).toMatchObject({ ok: true, sent: 0, got: 0 });
    expect(await sync(b.page)).toMatchObject({ ok: true, sent: 0, got: 0 });
  } finally {
    await a.ctx.close();
    await b.ctx.close();
  }
});
