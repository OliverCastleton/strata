import { chromium } from "@playwright/test";
const b = await chromium.connectOverCDP("http://127.0.0.1:9333");
for (const p of b.contexts()[0].pages()) if (p.url().includes("jdfg/panel.html")) console.log(JSON.stringify(await p.evaluate(() => ({ v: document.querySelector("#search")?.value, active: document.activeElement?.id }))));
await b.close().catch(() => {});
