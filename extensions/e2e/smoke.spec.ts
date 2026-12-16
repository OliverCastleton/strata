import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { chromium } from "@playwright/test";
import { IDS, collectErrors, expect, extensionFolders, test, url } from "./fixtures";
import { basename, join, resolve } from "node:path";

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

test("hosted in the tab strip column, the sidebar follows its width (spec 11)", async ({ ctx }) => {
  const other = await ctx.newPage();
  await other.goto(url("soros", "options.html"));
  const windowId = await other.evaluate(async () => (await chrome.windows.getCurrent()).id);
  const panel = await ctx.newPage();
  const errors = collectErrors(panel);
  // Collapsed column: the browser makes it 56 px wide.
  await panel.setViewportSize({ width: 56, height: 700 });
  await panel.goto(url("sidebar", `panel.html?host=strip&window=${windowId}`));
  await expect(panel.locator("#app")).toHaveClass(/is-hosted/);
  await expect(panel.locator("#app")).toHaveClass(/is-compact/);
  await expect(panel.locator("#rail")).toBeVisible();
  // Expanded (or open over the page on hover): the full tree, listing the window it was given.
  await panel.setViewportSize({ width: 300, height: 700 });
  await expect(panel.locator("#app")).not.toHaveClass(/is-compact/);
  await expect(panel.locator("#tabs")).toContainText("Soros for Strata");
  await panel.setViewportSize({ width: 56, height: 700 });
  await expect(panel.locator("#app")).toHaveClass(/is-compact/);
  expect(errors).toEqual([]);
  await panel.close();
  await other.close();
});

test("the save card popup grows with its card (it was cut to 120 px in r9)", async ({ ctx }) => {
  // Chromium sizes an action popup from its page's content. The card page shares panel.css, which pins the
  // side panel to the window's height: in the popup that kept the page at its first, smallest size.
  const p = await ctx.newPage();
  await p.setViewportSize({ width: 360, height: 120 });
  await p.goto(url("sidebar", "card.html"));
  const got = await p.evaluate(() => {
    const card = document.getElementById("card")!;
    card.hidden = false;
    card.style.height = "400px"; // as tall as a full card
    return {
      overflow: getComputedStyle(document.body).overflow,
      page: document.documentElement.getBoundingClientRect().height,
    };
  });
  expect(got.overflow).toBe("visible");
  expect(got.page).toBeGreaterThanOrEqual(400);
  await p.close();
});

test("the DuckDuckGo skin styles results and stays on when DuckDuckGo resets html's classes", async ({ ctx }) => {
  // The hand-written fixture stands in for DuckDuckGo (a server gets its bot challenge). DuckDuckGo
  // replaces the html element's class list while it loads; a class marking the skin was wiped with it.
  const page = readFileSync(resolve(import.meta.dirname, "../sidebar/test/fixtures/ddg-results.html"), "utf8");
  await ctx.route("https://duckduckgo.com/**", (r) => r.fulfill({ contentType: "text/html", body: page }));
  try {
    const p = await ctx.newPage();
    const errors = collectErrors(p);
    await p.goto("https://duckduckgo.com/?q=volcano");
    const html = p.locator("html");
    await expect(html).toHaveAttribute("data-strata-serp", "");
    await expect(p.locator("#strata-serp-style")).toHaveCount(1);
    await p.evaluate(() => { document.documentElement.className = "js react has-footer"; });
    await p.waitForTimeout(300);
    await expect(html).toHaveAttribute("data-strata-serp", "");
    expect(errors).toEqual([]);
    await p.close();
  } finally {
    await ctx.unroute("https://duckduckgo.com/**");
  }
});

test("Soros for Strata shows its options page on the first start only", async () => {
  // Strata loads its extensions from the command line, and Chromium reports each start as an install.
  const profile = mkdtempSync(join(tmpdir(), "strata-restart-"));
  const options = `chrome-extension://${IDS.soros}/options.html`;
  const start = async () => {
    const dirs = extensionFolders().join(",");
    const ctx = await chromium.launchPersistentContext(profile, {
      channel: "chromium",
      headless: true,
      executablePath: process.env.CHROMIUM_PATH || undefined,
      args: [`--disable-extensions-except=${dirs}`, `--load-extension=${dirs}`],
    });
    await new Promise((r) => setTimeout(r, 3000));
    const shown = ctx.pages().some((p) => p.url().startsWith(options));
    await ctx.close();
    return shown;
  };
  expect(await start()).toBe(true);
  expect(await start()).toBe(false);
});

test("a tab's icon replaces the globe once the page has one", async ({ ctx }) => {
  // The sidebar is open before the page loads, so the browser's favicon service first answers with its
  // globe; the row must not keep showing that cached answer. The page's icon is solid red.
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAAFklEQVR4nGO4KyhIEmIY1TCqYfhqAABd+f8BJ3/PcwAAAABJRU5ErkJggg==", "base64");
  await ctx.route("https://icon.test/**", (r) =>
    r.request().url().endsWith("/icon.png")
      ? r.fulfill({ contentType: "image/png", body: png })
      : r.fulfill({ contentType: "text/html", body: '<!doctype html><title>Icon test</title><link rel="icon" href="/icon.png"><p>hi' }),
  );
  try {
    const panel = await ctx.newPage();
    await panel.goto(url("sidebar", "panel.html"));
    const site = await ctx.newPage();
    await site.goto("https://icon.test/");
    await panel.bringToFront();
    // The centre pixel of the icon the row shows, as drawn.
    const shown = () =>
      panel.evaluate(() => {
        const row = [...document.querySelectorAll<HTMLElement>("#tabs [data-key]")].find((r) => r.textContent?.includes("Icon test"));
        const img = row?.querySelector<HTMLImageElement>("img.st-fav");
        if (!img?.complete || !img.naturalWidth) return "none";
        const c = document.createElement("canvas");
        c.width = c.height = 32;
        const g = c.getContext("2d")!;
        g.drawImage(img, 0, 0, 32, 32);
        const [r, gr, b] = g.getImageData(16, 16, 1, 1).data;
        return r > 180 && gr < 80 && b < 80 ? "red" : `rgb(${r},${gr},${b})`;
      });
    await expect.poll(shown, { timeout: 15_000 }).toBe("red");
    await site.close();
    await panel.close();
  } finally {
    await ctx.unroute("https://icon.test/**");
  }
});
