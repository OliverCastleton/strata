// Strata's keyboard shortcuts in a real window: Ctrl D (the save card under the toolbar), Ctrl B and
// Ctrl Shift A. Browser shortcuts only reach a windowed browser through the window system, so these need
// a Strata build, a display (Xvfb is enough) and xdotool:
//   Xvfb :77 & DISPLAY=:77 scripts/test_release.sh -- windowed
// They skip anywhere else, including CI.
import { chromium, type BrowserContext, type Page } from "@playwright/test";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, extensionFolders, firstRunSettled, test, url } from "./fixtures";

const hasXdotool = process.platform === "linux" && spawnSync("xdotool", ["version"]).status === 0;
const key = (combo: string) => execFileSync("xdotool", ["key", "--clearmodifiers", combo]);

let ctx: BrowserContext;
let page: Page;
/** A tab with one of the sidebar's own pages: chrome.extension.getViews() there sees its popup and panel. */
let probe: Page;

test.describe.configure({ mode: "serial" });

test.beforeAll(async () => {
  test.skip(!process.env.DISPLAY || !hasXdotool || !process.env.CHROMIUM_PATH, "needs DISPLAY, xdotool and a Strata build");
  const dirs = extensionFolders().join(",");
  ctx = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), "strata-windowed-")), {
    headless: false,
    executablePath: process.env.CHROMIUM_PATH,
    viewport: null,
    args: [`--disable-extensions-except=${dirs}`, `--load-extension=${dirs}`, "--window-size=1300,800", "--window-position=0,0"],
  });
  const want = extensionFolders().length;
  for (let i = 0; i < 50 && ctx.serviceWorkers().length < want; i++) await new Promise((r) => setTimeout(r, 200));
  await firstRunSettled(ctx);
  probe = await ctx.newPage();
  await probe.goto(url("sidebar", "library.html"));
  const strata = await probe.evaluate(() => "strata" in chrome);
  test.skip(!strata, "needs a Strata build");
  page = await ctx.newPage();
  await page.goto("https://example.com/");
});

test.afterAll(async () => {
  await ctx?.close();
});

/** Bring the test page to the front and give the page (not the toolbar) keyboard focus. */
async function focusPage(): Promise<void> {
  await page.bringToFront();
  await page.mouse.click(300, 300);
}

const views = () =>
  probe.evaluate(() =>
    chrome.extension.getViews().map((w) => ({
      path: w.location.pathname,
      search: w.location.search,
      height: w.innerHeight,
      width: w.innerWidth,
      content: w.document.documentElement.scrollHeight,
      // The element with focus inside that page (a bare X server has no window manager to say which
      // window is focused, so document.hasFocus() is not reliable here).
      focused: w.document.activeElement?.id || w.document.activeElement?.tagName || "",
    })),
  );

test("Ctrl D saves the page and shows the whole save card under the toolbar", async () => {
  await focusPage();
  key("ctrl+d");
  await expect.poll(async () => (await views()).find((v) => v.path === "/card.html")?.content ?? 0, { timeout: 10_000 }).toBeGreaterThan(200);
  const card = (await views()).find((v) => v.path === "/card.html")!;
  // Not cut off: the popup is as tall as its content (r9 showed 120 px of a ~300 px card).
  expect(card.height).toBeGreaterThanOrEqual(card.content - 1);
  expect(card.width).toBe(360);
  const saved = await probe.evaluate(async () => (await chrome.bookmarks.search({ url: "https://example.com/" })).length);
  expect(saved).toBe(1);
  key("Escape");
  await expect.poll(async () => (await views()).some((v) => v.path === "/card.html")).toBe(false);
});

test("Ctrl B opens the sidebar and Ctrl Shift A puts the cursor in its search", async () => {
  await focusPage();
  key("ctrl+b");
  const panel = async () => (await views()).find((v) => v.path === "/panel.html");
  await expect.poll(async () => (await panel())?.height ?? 0, { timeout: 10_000 }).toBeGreaterThan(300);
  await focusPage();
  key("ctrl+shift+a");
  await expect.poll(async () => (await panel())?.focused, { timeout: 5000 }).toBe("search");
});
