// The Strata Sidebar hosted in the browser's tab strip column (design/spec/11), in a real window: the
// first-build checks of spec 11 that can be automated. They need a Strata build with the host-sidebar and
// sidebar-api patches (chrome.strata.getSidebarState), a display and xdotool, and skip anywhere else.
// Run: scripts/test_release.sh -- hosted     (it starts a virtual display)
import type { BrowserContext, Page } from "@playwright/test";
import { expect, launchWindowed, pointerTo, pressKeys, test, windowedUnavailable } from "./fixtures";

let ctx: BrowserContext;
let probe: Page;
let page: Page;
let windowId: number;

test.describe.configure({ mode: "serial" });

test.beforeAll(async () => {
  const why = windowedUnavailable();
  test.skip(!!why, why);
  let strata: boolean;
  ({ ctx, probe, strata } = await launchWindowed());
  test.skip(!strata || !(await probe.evaluate(() => "getSidebarState" in chrome.strata)), "needs the host-sidebar patches");
  page = await ctx.newPage();
  await page.goto("https://example.com/");
  windowId = await probe.evaluate(async () => (await chrome.windows.getCurrent()).id!);
});

test.afterAll(async () => {
  await ctx?.close();
});

interface Hosted { window: number; width: number; compact: boolean; rows: string[]; focused: string }

/** Every sidebar page hosted in a tab strip column, as that page sees itself. */
const hostedViews = () =>
  probe.evaluate(() =>
    chrome.extension
      .getViews()
      .filter((w) => new URLSearchParams(w.location.search).get("host") === "strip")
      .map((w) => ({
        window: Number(new URLSearchParams(w.location.search).get("window")),
        width: w.innerWidth,
        compact: !!w.document.querySelector("#app.is-compact"),
        rows: [...w.document.querySelectorAll("#tabs [data-key] .st-tab-title")].map((e) => e.textContent ?? ""),
        focused: w.document.activeElement?.id ?? "",
      })),
  ) as Promise<Hosted[]>;

const hosted = async (id = windowId) => (await hostedViews()).find((v) => v.window === id);
const state = (id = windowId) => probe.evaluate((id) => chrome.strata.getSidebarState(id), id);
const setCollapsed = (collapsed: boolean, id = windowId) => probe.evaluate(([id, c]) => chrome.strata.setSidebarCollapsed(id, c), [id, collapsed] as const);
const resize = (width: number, id = windowId) => probe.evaluate(([id, width]) => chrome.windows.update(id, { width, state: "normal" }), [id, width] as const);

async function focusPage(): Promise<void> {
  await page.bringToFront();
  await page.mouse.click(400, 300);
}

test("each window's tab list is the Strata Sidebar, showing that window's tabs", async () => {
  await expect.poll(async () => (await state()).hosted).toBe(true);
  await expect.poll(async () => (await hosted())?.rows ?? []).toContain("Example Domain");
  // A second window gets its own sidebar with only its own tab.
  const other = await probe.evaluate(async () => (await chrome.windows.create({ url: "data:text/html,<title>Second window</title>", focused: false }))!.id!);
  await expect.poll(async () => (await hosted(other))?.rows ?? []).toEqual(["Second window"]);
  expect((await hosted())?.rows).not.toContain("Second window");
  await probe.evaluate((id) => chrome.windows.remove(id), other);
});

test("Ctrl B folds the column to the rail and opens it again", async () => {
  await setCollapsed(false);
  await expect.poll(async () => (await hosted())?.width ?? 0).toBeGreaterThanOrEqual(126);
  await focusPage();
  pressKeys("ctrl+b");
  await expect.poll(async () => (await state()).collapsed).toBe(true);
  await expect.poll(async () => (await hosted())?.compact).toBe(true);
  expect((await hosted())!.width).toBeLessThan(100);
  await focusPage();
  pressKeys("ctrl+b");
  await expect.poll(async () => (await state()).collapsed).toBe(false);
  await expect.poll(async () => (await hosted())?.compact).toBe(false);
});

test("hovering the rail opens the tree over the page; leaving closes it", async () => {
  await setCollapsed(true);
  await expect.poll(async () => (await hosted())?.compact).toBe(true);
  const pageWidth = await page.evaluate(() => innerWidth);
  pointerTo(28, 400);
  await expect.poll(async () => (await hosted())?.width ?? 0, { timeout: 5000 }).toBeGreaterThanOrEqual(126);
  expect((await hosted())!.compact).toBe(false);
  // Over the page, not beside it: the page keeps its width.
  expect(await page.evaluate(() => innerWidth)).toBe(pageWidth);
  pointerTo(800, 400);
  await expect.poll(async () => (await hosted())?.width ?? 999, { timeout: 5000 }).toBeLessThan(100);
});

test("a narrow window folds the column, widening opens it, a fold by hand stays", async () => {
  await setCollapsed(false);
  await resize(1300);
  await expect.poll(async () => (await state()).collapsed).toBe(false);
  await resize(800);
  await expect.poll(async () => (await state()).collapsed, { timeout: 5000 }).toBe(true);
  await resize(1300);
  await expect.poll(async () => (await state()).collapsed, { timeout: 5000 }).toBe(false);
  // Folded by hand: shrinking and widening leave it folded.
  await setCollapsed(true);
  await resize(800);
  await resize(1300);
  await new Promise((r) => setTimeout(r, 1000));
  expect((await state()).collapsed).toBe(true);
  await setCollapsed(false);
});

test("Ctrl Shift A puts the cursor in the hosted sidebar's search", async () => {
  await setCollapsed(false);
  await focusPage();
  pressKeys("ctrl+shift+a");
  await expect.poll(async () => (await hosted())?.focused, { timeout: 5000 }).toBe("search");
  pressKeys("Escape");
});
