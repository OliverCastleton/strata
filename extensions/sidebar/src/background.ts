// Background service worker: opens the side panel from the toolbar button and
// keeps the stored model in step with the browser's tabs.

import { forgetTab, noteUrl, pruneClosed, reconcile, replaceTab, tabChangedWindow } from "./model";
import { MUTATE, applyOps, type MutateMessage } from "./ops";
import { allTabs, update } from "./store";
import { canon, SYNC_KEY, SYNC_NOW } from "./sync";
import { isApplying, markBookmark, markGroup, syncIfOn, syncNow } from "./sync-worker";
import type { SavedGroup } from "./model";
import { SEEN_KEY, SLEEP_KEY, dueForSleep, normalizeSleep, trackSeen } from "./sleep";
import { startUiSync } from "../../shared/ui-sync";
import { startBrowserTheme } from "./browser-theme";

startUiSync();
startBrowserTheme();

chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(console.error);

async function reconcileAll(): Promise<void> {
  const tabs = await allTabs();
  await update((s) => reconcile(s, tabs));
}

// Tab and window ids change when the browser restarts or the extension reloads.
chrome.runtime.onStartup.addListener(() => void reconcileAll());
chrome.runtime.onInstalled.addListener(() => void reconcileAll());

chrome.tabs.onRemoved.addListener((tabId, info) => {
  // When a whole window closes with the browser still running, its tabs and
  // groups are gone for good; when the browser itself is shutting down, keep
  // them so they can be matched again at the next start.
  if (info.isWindowClosing) return;
  void update((s) => forgetTab(s, tabId));
});

// Sleeping a tab can give it a new id; its group, title and sleep clock move with it.
chrome.tabs.onReplaced.addListener((added, removed) => {
  void update((s) => replaceTab(s, removed, added));
});

chrome.tabs.onUpdated.addListener((tabId, change) => {
  if (change.url) void update((s) => noteUrl(s, { id: tabId, url: change.url! }));
});

chrome.tabs.onAttached.addListener((tabId, info) => {
  void chrome.tabs.get(tabId).then((t) =>
    update((s) => tabChangedWindow(s, { id: tabId, url: t.url ?? "", windowId: info.newWindowId })),
  );
});

chrome.windows.onRemoved.addListener(async () => {
  // A window closed while others stay open: its groups are gone. If no window
  // is left the browser is quitting, so keep everything for the next start.
  const windows = await chrome.windows.getAll();
  if (windows.length === 0) return;
  const tabs = await allTabs();
  await update((s) => pruneClosed(s, tabs));
});

// The panel sends every change here, so all writes share one queue.
chrome.runtime.onMessage.addListener((msg: MutateMessage, _sender, sendResponse) => {
  if (msg?.type !== MUTATE) return false;
  update((s) => applyOps(s, msg.ops)).then(
    () => sendResponse({ ok: true }),
    (e: unknown) => sendResponse({ ok: false, error: String(e) }),
  );
  return true; // respond asynchronously
});

// ---------------------------------------------------------------- tab sleep


async function sleepTick(): Promise<void> {
  const prefs = normalizeSleep((await chrome.storage.local.get(SLEEP_KEY))[SLEEP_KEY]);
  const tabs = await chrome.tabs.query({});
  const list = tabs.filter((t) => t.id !== undefined).map((t) => ({ id: t.id!, url: t.url ?? "", active: t.active, pinned: t.pinned, audible: t.audible, discarded: t.discarded }));
  const seen = trackSeen(((await chrome.storage.session.get(SEEN_KEY))[SEEN_KEY] as Record<string, number>) ?? {}, list, Date.now());
  await chrome.storage.session.set({ [SEEN_KEY]: seen });
  for (const id of dueForSleep(list, seen, Date.now(), prefs)) await chrome.tabs.discard(id).catch(() => {});
}

chrome.alarms.create("sleep", { periodInMinutes: 1 });
chrome.alarms.onAlarm.addListener((a) => {
  if (a.name === "sleep") void sleepTick();
});
// A tab you leave starts its clock from now, not from the last minute tick.
chrome.tabs.onActivated.addListener(() => void sleepTick());

// ---------------------------------------------------------------- sync through Soros

let soon: ReturnType<typeof setTimeout> | undefined;
/** Sync a few seconds after the last change, so a burst of edits goes in one request. */
function syncSoon(): void {
  clearTimeout(soon);
  soon = setTimeout(() => void syncIfOn(), 5_000);
}

const bookmarkChanged = (id: string) => {
  if (isApplying()) return;
  markBookmark(id);
  syncSoon();
};
chrome.bookmarks.onCreated.addListener(() => !isApplying() && syncSoon());
chrome.bookmarks.onChanged.addListener(bookmarkChanged);
chrome.bookmarks.onMoved.addListener(bookmarkChanged);
chrome.bookmarks.onRemoved.addListener(bookmarkChanged);

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local") return;
  if (SYNC_KEY in changes) syncSoon();
  const st = changes["strata.sidebar.state"];
  if (!st || isApplying()) return;
  const before = new Map((((st.oldValue as { saved?: SavedGroup[] } | undefined)?.saved ?? []) as SavedGroup[]).map((g) => [g.id, canon(g)]));
  const after = new Map((((st.newValue as { saved?: SavedGroup[] } | undefined)?.saved ?? []) as SavedGroup[]).map((g) => [g.id, canon(g)]));
  const touched = [...after].filter(([id, c]) => before.get(id) !== c).map(([id]) => id)
    .concat([...before.keys()].filter((id) => !after.has(id)));
  if (!touched.length) return;
  touched.forEach(markGroup);
  syncSoon();
});

chrome.alarms.create("sync", { periodInMinutes: 5 });
chrome.alarms.onAlarm.addListener((a) => {
  if (a.name === "sync") void syncIfOn();
});
chrome.runtime.onStartup.addListener(() => syncSoon());

chrome.runtime.onMessage.addListener((msg: { type?: string }, _sender, sendResponse) => {
  if (msg?.type !== SYNC_NOW) return false;
  syncNow().then(sendResponse, (e: unknown) => sendResponse({ ok: false, error: String(e) }));
  return true;
});
