import { IDS, collectErrors, expect, extensionFolders, test, url } from "./fixtures";
import { basename } from "node:path";

test("every bundled extension loads with its pinned id", async ({ ctx }) => {
  const running = new Set(ctx.serviceWorkers().map((w) => new URL(w.url()).host));
  for (const dir of extensionFolders()) {
    const name = basename(dir) as keyof typeof IDS;
    expect(IDS[name], `unknown extension folder ${name}`).toBeTruthy();
    expect(running, `${name} is not running`).toContain(IDS[name]);
  }
});

const pages: [keyof typeof IDS, string, RegExp][] = [
  ["sidebar", "panel.html", /New tab/],
  ["sidebar", "sync.html", /Sync/],
  ["home", "newtab.html", /DuckDuckGo/],
  ["home", "yt.html", /by category/i],
  ["home", "unhook.html", /Suggested videos are hidden/],
  ["soros", "popup.html", /Soros/],
  ["soros", "panel.html", /Focus/],
  ["soros", "options.html", /Soros for Strata/],
  ["soros", "blocked.html", /Leave/],
];

for (const [ext, path, text] of pages) {
  test(`${ext}/${path} renders without errors`, async ({ ctx }) => {
    const page = await ctx.newPage();
    const errors = collectErrors(page);
    await page.goto(url(ext, path));
    await expect(page.locator("body")).toContainText(text);
    await page.waitForTimeout(300);
    expect(errors).toEqual([]);
    await page.close();
  });
}

test("the new tab page is Strata Home", async ({ ctx }) => {
  const page = await ctx.newPage();
  await page.goto("chrome://newtab");
  await expect(page).toHaveURL(url("home", "newtab.html"));
  await page.close();
});

test("youtube.com opens your own YouTube homepage", async ({ ctx }) => {
  const page = await ctx.newPage();
  await page.goto("https://www.youtube.com/").catch(() => {});
  await expect(page).toHaveURL(new RegExp(`^chrome-extension://${IDS.home}/yt\\.html`));
  await page.close();
});

test("the sidebar lists tabs and opens Soros inside itself", async ({ ctx }) => {
  const other = await ctx.newPage();
  await other.goto(url("soros", "options.html"));
  const panel = await ctx.newPage();
  const errors = collectErrors(panel);
  await panel.goto(url("sidebar", "panel.html"));
  await expect(panel.locator("#tabs")).toContainText("Soros for Strata");

  await panel.click("#soros");
  await expect(panel.locator("#soros")).toHaveAttribute("aria-pressed", "true");
  await expect(panel.locator("#side")).toBeHidden();
  const frame = panel.frameLocator("#soros-view iframe");
  await expect(frame.locator("body")).toContainText("Focus");
  await expect(panel.locator("#soros-missing")).toBeHidden();

  await panel.click("#soros-back");
  await expect(panel.locator("#side")).toBeVisible();
  await expect(panel.locator("#soros-view")).toBeHidden();
  expect(errors).toEqual([]);
  await panel.close();
  await other.close();
});
