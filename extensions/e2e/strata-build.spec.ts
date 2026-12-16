// Tests of a real Strata build: what Strata's C++ patches add, seen from the outside. They skip in plain
// Chromium (CI's Playwright browser). Run them against a release with scripts/test_release.sh, or point
// CHROMIUM_PATH at a Strata binary.
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Page } from "@playwright/test";
import { collectErrors, expect, test, url } from "./fixtures";

async function sidebar(ctx: import("@playwright/test").BrowserContext): Promise<Page> {
  const p = await ctx.newPage();
  await p.goto(url("sidebar", "panel.html"));
  return p;
}

const isStrata = (p: Page) => p.evaluate(() => "strata" in chrome);

/** Visible text of a settings page, shadow roots included. */
async function settingsText(p: Page, address: string): Promise<string> {
  await p.goto(address);
  await p.waitForTimeout(1000);
  return p.locator("body").evaluate((b) => {
    const out: string[] = [];
    const walk = (n: Node) => {
      if (n.nodeType === Node.TEXT_NODE && n.textContent!.trim()) {
        const el = n.parentElement;
        if (el && el.checkVisibility()) out.push(n.textContent!.trim());
      }
      const root = (n as Element).shadowRoot;
      if (root) walk(root);
      n.childNodes.forEach(walk);
    };
    walk(b);
    return out.join(" | ");
  });
}

test.beforeEach(async ({ ctx }) => {
  const p = await sidebar(ctx);
  const strata = await isStrata(p);
  await p.close();
  test.skip(!strata, "needs a Strata build (CHROMIUM_PATH); see scripts/test_release.sh");
});

test("named Strata, DuckDuckGo by default, vertical tabs by default", async ({ ctx }) => {
  const p = await ctx.newPage();
  expect(await settingsText(p, "chrome://settings/help")).toContain("About Strata");
  expect(await p.title()).toBe("Settings - About Strata");
  expect(await settingsText(p, "chrome://settings/search")).toContain("| DuckDuckGo | Change |");
  await p.goto("chrome://settings/appearance");
  const position = p.locator("settings-appearance-page").locator("select").filter({ has: p.locator("option", { hasText: "Vertical" }) });
  await expect(position).toHaveCount(1);
  expect(await position.evaluate((s: HTMLSelectElement) => s.selectedOptions[0]?.textContent?.trim())).toBe("Vertical");
  await p.close();
});

test("keeps its profile in its own folder on Linux", async () => {
  test.skip(process.platform !== "linux", "Linux only");
  const home = mkdtempSync(join(tmpdir(), "strata-home-"));
  const r = spawnSync(process.env.CHROMIUM_PATH!, ["--headless", "--no-first-run", "--dump-dom", "about:blank"], {
    env: { HOME: home, PATH: process.env.PATH ?? "/usr/bin:/bin" },
    timeout: 30_000,
  });
  expect(r.status).toBe(0);
  expect(existsSync(join(home, ".config", "strata"))).toBe(true);
  expect(existsSync(join(home, ".config", "chromium"))).toBe(false);
});

test("the sidebar shows workspaces and can create one", async ({ ctx }) => {
  const p = await sidebar(ctx);
  const errors = collectErrors(p);
  const bar = p.locator("#spaces");
  await expect(bar).toBeVisible();
  await expect(bar.locator(".st-space")).toHaveCount(1);
  const me = await p.evaluate(async () => (await chrome.strata.getWorkspaces()).find((w) => w.current)!.name);
  await expect(p.locator("#side-title")).toHaveText(me);

  await bar.getByRole("button", { name: "New workspace" }).click();
  await p.getByRole("textbox", { name: "New workspace name" }).fill("Work");
  await p.keyboard.press("Enter");
  await expect.poll(() => p.evaluate(async () => (await chrome.strata.getWorkspaces()).map((w) => w.name).sort())).toEqual([me, "Work"].sort());
  // Back in this window, the bar lists both.
  await p.evaluate(() => dispatchEvent(new Event("focus")));
  await expect(bar.locator(".st-space")).toHaveCount(2);
  expect(errors).toEqual([]);
});

test("custom shortcuts are kept and given back", async ({ ctx }) => {
  const p = await sidebar(ctx);
  const got = await p.evaluate(async () => {
    const before = await chrome.strata.getShortcuts();
    const newTab = 34014; // IDC_NEW_TAB
    const ctrlShiftY = { keyCode: 89, modifiers: 2 | 4 }; // Y with Shift and Ctrl (ui::EventFlags)
    await chrome.strata.setShortcuts([{ command: newTab, keys: [ctrlShiftY] }]);
    const after = await chrome.strata.getShortcuts();
    await chrome.strata.setShortcuts([]);
    const reset = await chrome.strata.getShortcuts();
    return { defaults: before.defaults.length, custom: after.custom, reset: reset.custom };
  });
  expect(got.defaults).toBeGreaterThan(20);
  expect(got.custom).toEqual([{ command: 34014, keys: [{ keyCode: 89, modifiers: 6 }] }]);
  expect(got.reset).toEqual([]);
});

test("the browser theme follows a seed colour", async ({ ctx }) => {
  const p = await sidebar(ctx);
  const res = await p.evaluate(async () => {
    try {
      await chrome.strata.setBrowserTheme({ color: 0x3366cc, colorScheme: "dark", variant: "tonal_spot" });
      await chrome.strata.setBrowserTheme({ color: 0x3366cc, colorScheme: "system" });
      return "ok";
    } catch (e) {
      return String(e);
    }
  });
  expect(res).toBe("ok");
});
