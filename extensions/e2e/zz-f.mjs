import { chromium } from "@playwright/test";
import { execFileSync } from "node:child_process";
const b = await chromium.connectOverCDP("http://127.0.0.1:9333");
const lib = b.contexts()[0].pages().find((p) => p.url().includes("library.html") || p.url().includes("bookmarks"));
const how = process.argv[2];
await lib.evaluate(async (how) => {
  if (how === "reopen") { const w = await chrome.windows.getLastFocused(); await chrome.sidePanel.open({ windowId: w.id }); }
  const v = chrome.extension.getViews().find((v) => v.location.pathname === "/panel.html");
  if (how === "winfocus") v.focus();
  const i = v.document.querySelector("#search"); i.value = ""; i.focus();
}, how);
execFileSync("xdotool", ["key", "--clearmodifiers", "q", "r"], { env: process.env });
await new Promise((r) => setTimeout(r, 700));
console.log(how, JSON.stringify(await lib.evaluate(() => chrome.extension.getViews().find((v) => v.location.pathname === "/panel.html").document.querySelector("#search").value)));
await b.close().catch(() => {});
