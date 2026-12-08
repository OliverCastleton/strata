// Settings page for sync (opened from the sidebar's palette menu).
import { applyKit, layersMark } from "../../shared/ui";
import { SYNC_KEY, SYNC_NOW, SYNC_STATE_KEY, checkServer, lastSyncText, normalizeSettings, normalizeSyncState, type SyncResult } from "./sync";

const $ = <T extends HTMLElement = HTMLInputElement>(id: string) => document.getElementById(id) as T;
function status(text: string, cls = ""): void {
  const s = $<HTMLParagraphElement>("status");
  s.className = cls || "st-muted";
  s.textContent = text;
}

async function showLast(): Promise<void> {
  const st = normalizeSyncState((await chrome.storage.local.get(SYNC_STATE_KEY))[SYNC_STATE_KEY]);
  if (st.last) status(lastSyncText(st.last, Date.now()), st.last.ok ? "ok" : "bad");
}

async function load(): Promise<void> {
  const cfg = normalizeSettings((await chrome.storage.local.get(SYNC_KEY))[SYNC_KEY]);
  $("server").value = cfg.server;
  $("token").value = cfg.token;
  $("device").value = cfg.device;
  $("enabled").checked = cfg.server ? cfg.enabled : true;
  await showLast();
}

async function syncAndReport(): Promise<void> {
  status("Syncing…");
  const r = (await chrome.runtime.sendMessage({ type: SYNC_NOW })) as SyncResult;
  if (r.ok) status(`Synced: sent ${r.sent}, received ${r.got}.`, "ok");
  else status(`Sync failed: ${r.error}.`, "bad");
}

$<HTMLFormElement>("f").addEventListener("submit", async (e) => {
  e.preventDefault();
  const checked = checkServer($("server").value);
  if (!checked.ok) return status(checked.error, "bad");
  // Permission to reach your server, and only it.
  const origin = new URL(checked.server).origin;
  const granted = await chrome.permissions.request({ origins: [origin + "/*"] }).catch(() => false);
  if (!granted) return status("Strata needs permission to reach your Soros server.", "bad");
  const device = $("device").value.trim() || `Strata on ${(await chrome.runtime.getPlatformInfo()).os}`;
  $("device").value = device;
  await chrome.storage.local.set({ [SYNC_KEY]: { server: checked.server, token: $("token").value.trim(), device, enabled: $("enabled").checked } });
  if ($("enabled").checked) await syncAndReport();
  else status("Saved. Sync is off.");
});

$("now").addEventListener("click", () => void syncAndReport());

document.getElementById("mark")!.append(layersMark(22));
void applyKit();
void load();
