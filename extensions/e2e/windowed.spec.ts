// Strata's keyboard shortcuts in a real window: Ctrl D (the save card under the toolbar), Ctrl B and
// Ctrl Shift A. Browser shortcuts only reach a windowed browser through the window system, so these need
// a Strata build, a display (Xvfb is enough) and xdotool:
//   Xvfb :77 & DISPLAY=:77 scripts/test_release.sh -- windowed
// They skip anywhere else, including CI.
import type { BrowserContext, Page } from "@playwright/test";
import { expect, launchWindowed, pressKeys as key, test, windowedUnavailable } from "./fixtures";

let ctx: BrowserContext;
let page: Page;
let probe: Page;

test.describe.configure({ mode: "serial" });

test.beforeAll(async () => {
  const why = windowedUnavailable();
  test.skip(!!why, why);
  let strata: boolean;
  ({ ctx, probe, strata } = await launchWindowed());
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
  // With the sidebar hosted in the tab strip, Ctrl B folds the column instead: hosted.spec.ts.
  test.skip(await probe.evaluate(() => "getSidebarState" in chrome.strata), "hosted sidebar: see hosted.spec.ts");
  await focusPage();
  key("ctrl+b");
  const panel = async () => (await views()).find((v) => v.path === "/panel.html");
  await expect.poll(async () => (await panel())?.height ?? 0, { timeout: 10_000 }).toBeGreaterThan(300);
  await focusPage();
  key("ctrl+shift+a");
  await expect.poll(async () => (await panel())?.focused, { timeout: 5000 }).toBe("search");
  // The keys typed next land in that search, not in the page: the caret alone is not enough. Only the
  // browser can move the window's focus (chrome.strata.focusSidebar, sidebar-api patch); r9 has not got it.
  if (!(await probe.evaluate(() => "focusSidebar" in chrome.strata))) {
    test.info().annotations.push({ type: "known gap", description: "typed keys miss the search without chrome.strata.focusSidebar" });
    key("Escape");
    return;
  }
  key("v");
  key("o");
  key("l");
  const typed = () =>
    probe.evaluate(() => {
      const w = chrome.extension.getViews().find((v) => v.location.pathname === "/panel.html");
      return w?.document.querySelector<HTMLInputElement>("#search")?.value ?? "";
    });
  await expect.poll(typed, { timeout: 5000 }).toBe("vol");
  key("Escape");
});
