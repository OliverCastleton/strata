import { ask, type Status } from "./messages";
import { initFocus, refresh, render } from "./focus";
import { applyKit, icon, layersMark } from "../../shared/ui";

const $ = (id: string) => document.getElementById(id)!;
$("mark").append(layersMark(16));
$("settings").append(icon("settings", 16));
$("settings").addEventListener("click", () => void chrome.runtime.openOptionsPage());
$("open-panel").append(icon("sidebar", 16));
$("open-panel").addEventListener("click", async () => {
  const w = await chrome.windows.getCurrent();
  if (w.id !== undefined) await chrome.sidePanel.open({ windowId: w.id });
  window.close();
});
initFocus();
void applyKit()
  .then(refresh)
  .then(() => ask<Status>({ type: "send" }).then(render));
