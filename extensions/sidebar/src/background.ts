// Background service worker: opens the side panel from the toolbar button and
// keeps the stored model in step with the browser's tabs.

import { autoCollapse, sidebarApi, type AutoState } from "./hosted";
import { assignTab, createGroup, forgetTab, noteUrl, pruneClosed, reconcile, renameGroup, replaceTab, setGroupColor, tabChangedWindow } from "./model";
import { MUTATE, applyOps, type MutateMessage } from "./ops";
import { allTabs, load, newId, update } from "./store";
import { MIRROR_KEY, MIRROR_MAP_KEY, QUIET, adopt, groupEditedNatively, normalizeMirror, pathOf, plan, tabMovedNatively, type MirrorMap, type NTab } from "./mirror";
import { canon, SYNC_KEY, SYNC_NOW, SYNC_STATE_KEY } from "./sync";
import { ensureIds, isApplying, markBookmark, markGroup, markMeta, syncIfOn, syncNow } from "./sync-worker";
import { SAVE_GROUP, forgetIndex, markLoad, migrateSaved, noteVisit, saveGroupToLibrary, trackingStart } from "./library-worker";
import { handleLibOp, saveWithCard, thumbsGc } from "./lib-ops";
import { FIND_KEY, LIB_OP, type LibRequest } from "./libproto";
import { META_KEY, normalizeMeta, normalizeUrl } from "./library";
import { flattenLib, folderNode, pickupGroups } from "./libview";
import { openGroup } from "./open";
import { WORKSPACE_KEY, normalizeWorkspaces, syncWorkspaceId, workspacesApi } from "./workspace";
import { HOME_ID } from "../../shared/ids";
import { GOTO_KEY } from "./libproto";
import { SERP_MATCH, SERP_SWITCH, libraryHits, savedMarks } from "./serp-core";
import type { SavedGroup } from "./model";
import { SEEN_KEY, SLEEP_KEY, dueForSleep, normalizeSleep, trackSeen } from "./sleep";
import { startUiSync } from "../../shared/ui-sync";
import { startBrowserTheme } from "./browser-theme";
import { startOmnibox } from "./omnibox";
import { startOmarchy } from "./omarchy-watch";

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

chrome.tabs.onUpdated.addListener((tabId, change, tab) => {
  if (change.url) {
    void update((s) => noteUrl(s, { id: tabId, url: change.url! }));
    // Opening a saved page from anywhere counts (at most once a day).
    void noteVisit(change.url, tab.incognito);
  }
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

// Library: every bookmark gets a stable id; the address index is rebuilt after any change.
let idsTimer: ReturnType<typeof setTimeout> | undefined;
function libraryChanged(): void {
  forgetIndex();
  clearTimeout(idsTimer);
  idsTimer = setTimeout(() => void ensureIds(), 1_000);
}
for (const ev of [chrome.bookmarks.onCreated, chrome.bookmarks.onRemoved, chrome.bookmarks.onChanged, chrome.bookmarks.onMoved]) {
  (ev as unknown as { addListener(cb: () => void): void }).addListener(libraryChanged);
}
async function startLibrary(): Promise<void> {
  await trackingStart();
  await ensureIds();
  await migrateSaved();
}
chrome.runtime.onStartup.addListener(() => void startLibrary());
chrome.runtime.onInstalled.addListener(() => void startLibrary());

chrome.runtime.onMessage.addListener((msg: { type?: string; node?: import("./model").SavedNode }, _sender, sendResponse) => {
  if (msg?.type !== SAVE_GROUP || !msg.node) return false;
  saveGroupToLibrary(msg.node).then((added) => sendResponse({ ok: true, added }), (e: unknown) => sendResponse({ ok: false, error: String(e) }));
  return true;
});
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
  // Saved groups that came from an older build go into the library too.
  void migrateSaved();
});

// Library metadata changed: remember which entries, for sync.
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local" || !changes[META_KEY] || isApplying()) return;
  const before = (changes[META_KEY].oldValue ?? {}) as Record<string, unknown>;
  const after = (changes[META_KEY].newValue ?? {}) as Record<string, unknown>;
  const touched = new Set<string>();
  for (const k of new Set([...Object.keys(before), ...Object.keys(after)])) if (canon(before[k]) !== canon(after[k])) touched.add(k);
  if (!touched.size) return;
  touched.forEach(markMeta);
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

// ---------------------------------------------------------------- native tab groups mirror Strata groups

async function mirrorOn(): Promise<boolean> {
  return normalizeMirror((await chrome.storage.local.get(MIRROR_KEY))[MIRROR_KEY]).on;
}
async function readMap(): Promise<MirrorMap> {
  return ((await chrome.storage.session.get(MIRROR_MAP_KEY))[MIRROR_MAP_KEY] as MirrorMap | undefined) ?? {};
}
const writeMap = (map: MirrorMap) => chrome.storage.session.set({ [MIRROR_MAP_KEY]: map });
const ntab = (t: chrome.tabs.Tab): NTab => ({ id: t.id!, windowId: t.windowId, pinned: t.pinned, groupId: t.groupId ?? -1 });

let mirrorTimer: ReturnType<typeof setTimeout> | undefined;
let mirroring = false;
/** Native groups we just created and haven't titled yet: their first events aren't edits by the person. */
const settling = new Set<number>();
let creating = 0;
let mirrorAgain = false;
function mirrorSoon(): void {
  clearTimeout(mirrorTimer);
  mirrorTimer = setTimeout(() => void runMirror(), Math.max(250, quietUntil - Date.now() + 50));
}

async function runMirror(): Promise<void> {
  if (mirroring) {
    mirrorAgain = true;
    return;
  }
  mirroring = true;
  try {
    if (!(await mirrorOn())) return;
    const raw = (await chrome.tabs.query({})).filter((t) => t.id !== undefined && t.id !== chrome.tabs.TAB_ID_NONE);
    const state = await load();
    // After a restart tab ids change: match the stored tabs first, or every group would look empty.
    const open = new Set(raw.map((t) => String(t.id)));
    if (Object.keys(state.tabs).some((k) => !open.has(k))) {
      await update((s) => reconcile(s, raw.map((t) => ({ id: t.id!, windowId: t.windowId, index: t.index, title: t.title ?? "", url: t.url || t.pendingUrl || "" }))));
      mirrorAgain = true;
      return;
    }
    const tabs = raw.map(ntab);
    const groups = await chrome.tabGroups.query({});
    const a = adopt(state, groups, tabs, await readMap());
    let map = a.map;
    if (a.imports.length) {
      // Groups made in the native strip become Strata groups.
      await update((s) => {
        let next = s;
        for (const imp of a.imports) {
          const id = newId();
          next = createGroup(next, { id, name: imp.name, color: imp.color, windowId: imp.windowId });
          for (const tid of imp.tabIds) next = assignTab(next, { id: tid, url: raw.find((t) => t.id === tid)?.url ?? "", windowId: imp.windowId }, id);
          map = { ...map, [id]: imp.nativeId };
        }
        return next;
      });
      await writeMap(map);
      mirrorAgain = true;
      return;
    }
    await writeMap(map);
    const p = plan(state, groups, tabs, map);
    if (p.ungroup.length) await chrome.tabs.ungroup(p.ungroup as [number, ...number[]]).catch(() => {});
    for (const g of p.group) {
      if (g.nativeId === undefined) creating++;
      try {
        const tabIds = g.tabIds as [number, ...number[]];
        const nid: number = await chrome.tabs.group(
          g.nativeId !== undefined ? { groupId: g.nativeId, tabIds } : { tabIds, createProperties: { windowId: g.windowId } },
        );
        if (g.nativeId === undefined) {
          settling.add(nid);
          map = { ...map, [g.strataId]: nid };
          await writeMap(map);
          await chrome.tabGroups.update(nid, { title: pathOf(state, g.strataId), color: state.groups[g.strataId].color });
          setTimeout(() => settling.delete(nid), 500);
        }
      } catch {
        // A tab closed or moved meanwhile: the next run sorts it out.
      } finally {
        if (g.nativeId === undefined) setTimeout(() => creating--, 500);
      }
    }
    for (const u of p.update) await chrome.tabGroups.update(u.nativeId, { title: u.title, color: u.color }).catch(() => {});
  } finally {
    mirroring = false;
    if (mirrorAgain) {
      mirrorAgain = false;
      mirrorSoon();
    }
  }
}

// While the panel moves tabs, native group changes are side effects, not the person regrouping.
let quietUntil = 0;
chrome.runtime.onMessage.addListener((msg: { type?: string; ms?: number }, _sender, sendResponse) => {
  if (msg?.type !== QUIET) return false;
  quietUntil = Date.now() + Math.min(msg.ms ?? 1500, 5000);
  clearTimeout(mirrorTimer);
  mirrorTimer = setTimeout(() => void runMirror(), quietUntil - Date.now() + 50);
  sendResponse({ ok: true });
  return false;
});

// The person moved a tab into or out of a group in the native strip: follow it.
chrome.tabs.onUpdated.addListener((tabId, change, t) => {
  if (change.pinned !== undefined) mirrorSoon();
  if (change.groupId === undefined) return;
  if (Date.now() < quietUntil) return;
  void (async () => {
    if (!(await mirrorOn())) return;
    const [state, map] = await Promise.all([load(), readMap()]);
    const to = tabMovedNatively(state, map, ntab(t));
    if (to !== undefined) await update((s) => assignTab(s, { id: tabId, url: t.url ?? "", windowId: t.windowId }, to));
    mirrorSoon();
  })();
});

chrome.tabGroups.onUpdated.addListener((g) => {
  if (settling.has(g.id)) return;
  void (async () => {
    if (!(await mirrorOn())) return;
    const [state, map] = await Promise.all([load(), readMap()]);
    // Checked again after the reads: a group we are creating fires events before it gets its title.
    if (creating || settling.has(g.id)) return;
    const edit = groupEditedNatively(state, map, g);
    if (!edit) return;
    await update((s) => {
      let next = s;
      if (edit.name) next = renameGroup(next, edit.id, edit.name);
      if (edit.color) next = setGroupColor(next, edit.id, edit.color);
      return next;
    });
  })();
});
chrome.tabGroups.onCreated.addListener(mirrorSoon);
chrome.tabGroups.onRemoved.addListener(mirrorSoon);
chrome.tabs.onCreated.addListener(mirrorSoon);
chrome.tabs.onAttached.addListener(mirrorSoon);
chrome.tabs.onReplaced.addListener(mirrorSoon);
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && ("strata.sidebar.state" in changes || MIRROR_KEY in changes)) mirrorSoon();
});
chrome.runtime.onStartup.addListener(mirrorSoon);
chrome.runtime.onInstalled.addListener(mirrorSoon);

// ---------------------------------------------------------------- library: saving, page menu, Tidy signals

chrome.runtime.onMessage.addListener((msg: { type?: string; req?: LibRequest }, sender, sendResponse) => {
  if (msg?.type !== LIB_OP || !msg.req) return false;
  const req = msg.req;
  // A save from a page (the DuckDuckGo skin) shows its card in that page's window.
  if (req.op === "save" && req.windowId === undefined && sender.tab) req.windowId = sender.tab.windowId;
  (req.op === "save" && req.card !== false ? saveWithCard(req) : handleLibOp(req)).then(sendResponse, (e: unknown) => sendResponse({ ok: false, error: String(e) }));
  return true;
});

function setupMenus(): void {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({ id: "strata-save-page", title: "Save page to Strata", contexts: ["page"], documentUrlPatterns: ["http://*/*", "https://*/*", "file:///*"] });
    chrome.contextMenus.create({ id: "strata-save-link", title: "Save link to Strata", contexts: ["link"], targetUrlPatterns: ["http://*/*", "https://*/*"] });
  });
}
chrome.runtime.onInstalled.addListener(setupMenus);
chrome.runtime.onStartup.addListener(setupMenus);

/** Open the sidebar where the card will show. Must run before any await, while the click still counts. */
function openPanel(windowId: number | undefined): void {
  if (windowId === undefined || windowId < 0) return;
  if (hostApi) {
    // With Strata's patch the sidebar is usually already shown in the tab strip column; a second copy in the
    // side panel is only for windows with horizontal tabs. (Asking first costs the key press, so with
    // horizontal tabs the side panel may stay closed; the toolbar button still opens it.)
    void hostApi.getSidebarState(windowId).then(
      (s) => (s.hosted ? undefined : chrome.sidePanel.open({ windowId })),
      () => chrome.sidePanel.open({ windowId }),
    ).catch(() => {});
    return;
  }
  chrome.sidePanel.open({ windowId }).catch(() => {});
}

// ---------------------------------------------------------------- hosted column (spec 11)

const hostApi = sidebarApi();

/** Ctrl B: collapse or expand the tab strip column when the sidebar is hosted there. */
async function toggleHosted(windowId: number): Promise<boolean> {
  if (!hostApi) return false;
  const s = await hostApi.getSidebarState(windowId).catch(() => undefined);
  if (!s?.hosted) return false;
  await hostApi.setSidebarCollapsed(windowId, !s.collapsed).catch(() => {});
  return true;
}

// Auto-collapse below a 900 px window. Kept per window in session storage so a restarted worker remembers
// which collapses were its own.
const AUTO_KEY = "strata.sidebar.auto";
async function checkWindowWidth(win: chrome.windows.Window): Promise<void> {
  if (!hostApi || win.id === undefined || win.type !== "normal" || win.state === "minimized" || !win.width) return;
  const s = await hostApi.getSidebarState(win.id).catch(() => undefined);
  if (!s?.hosted) return;
  const all = ((await chrome.storage.session.get(AUTO_KEY))[AUTO_KEY] ?? {}) as Record<string, AutoState>;
  const { next, action } = autoCollapse(all[win.id], win.width, s.collapsed);
  all[win.id] = next;
  await chrome.storage.session.set({ [AUTO_KEY]: all });
  if (action) await hostApi.setSidebarCollapsed(win.id, action === "collapse").catch(() => {});
}
if (hostApi) {
  chrome.windows.onBoundsChanged?.addListener((w) => void checkWindowWidth(w));
  chrome.windows.onCreated.addListener((w) => void checkWindowWidth(w));
  chrome.windows.onRemoved.addListener((id) => {
    void chrome.storage.session.get(AUTO_KEY).then((got) => {
      const all = (got[AUTO_KEY] ?? {}) as Record<string, AutoState>;
      if (!(id in all)) return;
      delete all[id];
      return chrome.storage.session.set({ [AUTO_KEY]: all });
    });
  });
}

chrome.contextMenus.onClicked.addListener((info, tab) => {
  openPanel(tab?.windowId);
  if (info.menuItemId === "strata-save-page" && tab?.id !== undefined) {
    // The page menu grants activeTab, so the preview can be taken now.
    void saveWithCard({ op: "save", tabId: tab.id, capture: true });
  } else if (info.menuItemId === "strata-save-link" && info.linkUrl) {
    const title = info.selectionText?.trim() || undefined;
    void (async () => {
      // The link is saved into the group of the tab it was found in, like a page from that tab.
      const res = await saveWithCard({ op: "save", url: info.linkUrl, title, windowId: tab?.windowId, tabId: tab?.id });
      void res;
    })();
  }
});

// Which windows have the sidebar open, for Ctrl B (onOpened/onClosed exist from Chromium 141).
const panelOpen = new Set<number>();
const sp = chrome.sidePanel as typeof chrome.sidePanel & {
  onOpened?: chrome.events.Event<(i: { windowId: number }) => void>;
  onClosed?: chrome.events.Event<(i: { windowId: number }) => void>;
  close?: (o: { windowId: number }) => Promise<void>;
};
sp.onOpened?.addListener((i) => panelOpen.add(i.windowId));
sp.onClosed?.addListener((i) => panelOpen.delete(i.windowId));

/**
 * Save the current tab with the card in the popup under the toolbar. Strata's patch sends Ctrl D and the
 * address bar star here (as the "save-page" command, with no tab). The popup has to be opened before any
 * await, while the key press still counts; if it can't open, the card shows in the sidebar instead.
 */
function saveFromKey(tab: chrome.tabs.Tab | undefined): void {
  void chrome.action.setPopup({ popup: "card.html" });
  const opening = chrome.action.openPopup().then(() => "popup" as const, () => {
    void chrome.action.setPopup({ popup: "" });
    return "panel" as const;
  });
  void (async () => {
    const t = tab?.id !== undefined ? tab : (await chrome.tabs.query({ active: true, lastFocusedWindow: true }))[0];
    if (t?.id === undefined) return;
    const place = await opening;
    await saveWithCard({ op: "save", tabId: t.id, capture: true, place });
  })();
}

chrome.commands.onCommand.addListener((command, tab) => {
  if (command === "save-page") {
    saveFromKey(tab);
  } else if (command === "toggle-sidebar") {
    const windowId = tab?.windowId;
    if (windowId === undefined || windowId < 0) return;
    const sidePanel = () => {
      if (panelOpen.has(windowId) && sp.close) void sp.close({ windowId }).catch(() => {});
      else chrome.sidePanel.open({ windowId }).catch(() => {});
    };
    if (hostApi) void toggleHosted(windowId).then((done) => done || sidePanel());
    else sidePanel();
  } else if (command === "find") {
    // Open the sidebar and put the cursor in its search (the panel reads this key, also when it opens).
    openPanel(tab?.windowId);
    void chrome.storage.session.set({ [FIND_KEY]: { at: Date.now(), windowId: tab?.windowId } });
  }
});

// "Didn't load last time": only from a real visit, ignoring offline, cancelled and blocked loads.
const IGNORED_ERRORS = /ERR_(ABORTED|INTERNET_DISCONNECTED|NETWORK_CHANGED|BLOCKED_BY_CLIENT|BLOCKED_BY_ADMINISTRATOR|BLOCKED_BY_RESPONSE|NETWORK_IO_SUSPENDED|CACHE_MISS)/;
chrome.webNavigation.onErrorOccurred.addListener((d) => {
  if (d.frameId !== 0 || IGNORED_ERRORS.test(d.error)) return;
  void markLoad(d.url, Date.now());
});
chrome.webNavigation.onCompleted.addListener((d) => {
  if (d.frameId === 0) void markLoad(d.url, null);
});
chrome.alarms.onAlarm.addListener((a) => {
  if (a.name === "strata.thumbs.gc") void thumbsGc();
});
chrome.runtime.onStartup.addListener(() => void thumbsGc().catch(() => {}));

// ---------------------------------------------------------------- DuckDuckGo skin (spec 06)

// The content script sends the query and the result addresses; they are matched here against the library
// and the answer goes back to that page only. Nothing else leaves the browser.
chrome.runtime.onMessage.addListener((msg: { type?: string; query?: string; urls?: string[]; tabId?: number }, sender, sendResponse) => {
  if (msg?.type === SERP_SWITCH && typeof msg.tabId === "number") {
    void chrome.tabs.get(msg.tabId).then(async (t) => {
      await chrome.tabs.update(msg.tabId!, { active: true });
      await chrome.windows.update(t.windowId, { focused: true }).catch(() => {});
    }).catch(() => {});
    return false;
  }
  if (msg?.type !== SERP_MATCH || !sender.tab || !/^https:\/\/duckduckgo\.com\//.test(sender.url ?? "")) return false;
  void (async () => {
    const got = await chrome.storage.local.get([META_KEY, SYNC_STATE_KEY]);
    const meta = normalizeMeta(got[META_KEY]);
    const map = (got[SYNC_STATE_KEY] as { map?: Record<string, string> } | undefined)?.map ?? {};
    const lib = flattenLib((await chrome.bookmarks.getTree()) as import("./sync").BNode[], map, meta);
    const open = new Map((await chrome.tabs.query({})).map((t) => [normalizeUrl(t.url || ""), t.id!]));
    const hits = libraryHits(msg.query ?? "", lib.pages, meta, 3).map((p) => ({
      title: p.title, url: p.url, path: p.path, note: meta[p.sid]?.note, tabId: open.get(normalizeUrl(p.url)),
    }));
    sendResponse({ library: hits, saved: savedMarks(msg.urls ?? [], lib.pages) });
  })().catch(() => sendResponse({ library: [], saved: {} }));
  return true;
});

// ---------------------------------------------------------------- new tab (design/spec/07)

// Strata Home asks for "Pick up where you left off". Only Strata Home (fixed id) is answered, and only with
// what its cards show: group name, page count and colour.
async function readLibrary() {
  const got = await chrome.storage.local.get([META_KEY, SYNC_STATE_KEY]);
  const meta = normalizeMeta(got[META_KEY]);
  const map = (got[SYNC_STATE_KEY] as { map?: Record<string, string> } | undefined)?.map ?? {};
  return { lib: flattenLib((await chrome.bookmarks.getTree()) as never, map, meta), meta };
}

chrome.runtime.onMessageExternal.addListener((msg: { type?: string; id?: string; all?: boolean; tabId?: number }, sender, reply) => {
  if (sender.id !== HOME_ID || !msg || typeof msg !== "object") return;
  if (msg.type === "strata.pickup") {
    void readLibrary().then(({ lib, meta }) => reply({ groups: pickupGroups(lib, meta) }), () => reply({ groups: [] }));
    return true;
  }
  if (msg.type === "strata.pickup.open" && typeof msg.id === "string") {
    const id = msg.id;
    void (async () => {
      const { lib } = await readLibrary();
      if (!lib.byId.has(id)) return reply(false);
      const tab = typeof msg.tabId === "number" ? await chrome.tabs.get(msg.tabId).catch(() => undefined) : undefined;
      if (msg.all) {
        if (tab?.windowId !== undefined) await openGroup(folderNode(lib, id), tab.windowId);
      } else {
        // Open the library at that group, in the new tab it was clicked from.
        await chrome.storage.session.set({ [GOTO_KEY]: { id, at: Date.now() } });
        if (tab?.id !== undefined) await chrome.tabs.update(tab.id, { url: chrome.runtime.getURL("library.html") });
      }
      reply(true);
    })();
    return true;
  }
});

// The Omarchy skin: colours from the current Omarchy theme (Strata's Arch package on Omarchy only).
startOmarchy();

// Strata groups in the address bar's "Groups" section (needs Strata's omnibox patches; plain Chromium
// ignores it). Enter switches to an open group or opens a saved one.
startOmnibox({
  load,
  allTabs,
  readLib: async () => (await readLibrary()).lib,
  openSaved: (lib, folderId, windowId) => openGroup(folderNode(lib, folderId), windowId),
  expand: (id) => update((s) => applyOps(s, [["toggleCollapsed", id]])),
});

// ---------------------------------------------------------------- workspaces (Chromium profiles)

/** Note which workspace this profile is, for sync (its library) and the sidebar header. */
async function refreshWorkspace(): Promise<void> {
  const api = workspacesApi();
  if (!api) return;
  const list = normalizeWorkspaces(await api.getWorkspaces().catch(() => []));
  const me = list.find((w) => w.current);
  if (!me) return;
  const prev = (await chrome.storage.local.get(WORKSPACE_KEY))[WORKSPACE_KEY] as { sync?: string; name?: string } | undefined;
  const sync = syncWorkspaceId(me);
  if (prev?.sync === sync && prev?.name === me.name) return;
  await chrome.storage.local.set({ [WORKSPACE_KEY]: { id: me.id, name: me.name, sync } });
}
chrome.runtime.onStartup.addListener(() => void refreshWorkspace());
chrome.runtime.onInstalled.addListener(() => void refreshWorkspace());
void refreshWorkspace();
