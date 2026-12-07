// Runs a sync with the Soros server: chrome.bookmarks and the sidebar's saved groups on one side,
// POST {server}/apps/browser/sync on the other. The rules are in sync.ts.

import { deleteSaved, putSaved, type SavedGroup } from "./model";
import { load, update } from "./store";
import {
  SYNC_KEY, SYNC_STATE_KEY, flattenBookmarks, groupItems, itemKey, localChanges, localRoots, nextBase,
  normalizeSettings, normalizeSyncState, parentsFirst, remoteToApply, sameBookmark,
  type BNode, type BookmarkData, type Change, type Row, type SyncResult, type SyncSettings, type SyncState,
} from "./sync";

const newSyncId = () => crypto.randomUUID().replace(/-/g, "").slice(0, 16);

let running: Promise<SyncResult> | null = null;
/** True while remote changes are being written, so our own bookmark listeners ignore them. */
let applying = false;

export async function settings(): Promise<SyncSettings> {
  return normalizeSettings((await chrome.storage.local.get(SYNC_KEY))[SYNC_KEY]);
}

async function readState(): Promise<SyncState> {
  return normalizeSyncState((await chrome.storage.local.get(SYNC_STATE_KEY))[SYNC_STATE_KEY]);
}

// The state is touched by listeners and by sync; run those writes one at a time.
let queue: Promise<unknown> = Promise.resolve();
function updateState(fn: (s: SyncState) => SyncState): Promise<SyncState> {
  const run = queue.then(async () => {
    const next = fn(await readState());
    await chrome.storage.local.set({ [SYNC_STATE_KEY]: next });
    return next;
  });
  queue = run.catch(() => undefined);
  return run;
}

/** Remember when a bookmark changed, so an offline edit keeps its real time. */
export function markBookmark(localId: string): void {
  if (applying) return;
  void updateState((s) => {
    const id = s.map[localId];
    return id ? { ...s, dirty: { ...s.dirty, [itemKey("bookmark", id)]: Date.now() } } : s;
  });
}

export function markGroup(savedId: string): void {
  void updateState((s) => ({ ...s, dirty: { ...s.dirty, [itemKey("group", savedId)]: Date.now() } }));
}

export function isApplying(): boolean {
  return applying;
}

export async function syncIfOn(): Promise<void> {
  if ((await settings()).enabled) await syncNow();
}

/** Run one sync (or join the one already running). */
export function syncNow(): Promise<SyncResult> {
  running ??= run().finally(() => (running = null));
  return running;
}

async function run(): Promise<SyncResult> {
  const cfg = await settings();
  const at = Date.now();
  if (!cfg.enabled || !cfg.server || !cfg.token) return { at, ok: false, error: "sync is off", sent: 0, got: 0 };
  let result: SyncResult;
  try {
    result = await exchange(cfg);
  } catch (e) {
    result = { at, ok: false, error: e instanceof Error ? e.message : String(e), sent: 0, got: 0 };
  }
  await updateState((s) => ({ ...s, last: result }));
  return result;
}

async function post(cfg: SyncSettings, since: number, changes: Change[]): Promise<{ cursor: number; changes: Row[]; ignored: string[] }> {
  const device = cfg.device || "Strata";
  const res = await fetch(`${cfg.server}/apps/browser/sync`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${cfg.token}` },
    body: JSON.stringify({ device, since, changes }),
  });
  if (res.status === 401) throw new Error("Soros didn't accept the token");
  if (res.status === 403) throw new Error("the token needs the browser:read and browser:write scopes");
  if (res.status === 404) throw new Error("this Soros server has no browser sync yet (update Soros)");
  if (!res.ok) throw new Error(`Soros answered ${res.status}`);
  return res.json();
}

async function exchange(cfg: SyncSettings): Promise<SyncResult> {
  let state = await readState();
  const first = state.cursor === 0 && Object.keys(state.base).length === 0;
  let got = 0;

  // First sync on this browser: take what the server has before pushing, matching bookmarks that already
  // exist here, so two browsers with the same bookmarks don't end up with two copies.
  if (first) {
    const pulled = await post(cfg, 0, []);
    const todo = remoteToApply(pulled.changes, state.base);
    state = await applyRemote(state, todo, true);
    state = { ...state, cursor: pulled.cursor, base: nextBase(state.base, [], [], todo) };
    got += todo.length;
  }

  // Push what changed here, then apply what changed elsewhere.
  const tree = (await chrome.bookmarks.getTree()) as BNode[];
  const flat = flattenBookmarks(tree, state.map, newSyncId);
  const saved = (await load()).saved;
  state = { ...state, map: flat.map };
  const changes = localChanges([...flat.items, ...groupItems(saved)], state, Date.now());
  let res = await post(cfg, state.cursor, changes);
  // A change of ours lost to a newer one the cursor already passed: fetch everything to get the winner.
  if (res.ignored.length && !res.ignored.every((k) => res.changes.some((r) => itemKey(r.kind, r.id) === k))) {
    res = { ...(await post(cfg, 0, [])), ignored: res.ignored };
  }
  const base = nextBase(state.base, changes, res.ignored, []);
  const todo = remoteToApply(res.changes, base);
  state = await applyRemote({ ...state, base }, todo, false);
  got += todo.length;
  const pushed = new Set(changes.map((c) => itemKey(c.kind, c.id)));
  const dirty = Object.fromEntries(Object.entries(state.dirty).filter(([k]) => !pushed.has(k)));
  const final = { ...state, cursor: res.cursor, base: nextBase(base, [], [], todo), dirty };
  await updateState((s) => ({ ...final, dirty: { ...dirty, ...newer(s.dirty, state.dirty) } }));
  return { at: Date.now(), ok: true, sent: changes.length - res.ignored.length, got };
}

// Marks made by listeners while the sync was running.
function newer(now: Record<string, number>, before: Record<string, number>): Record<string, number> {
  return Object.fromEntries(Object.entries(now).filter(([k, v]) => before[k] !== v));
}

async function applyRemote(state: SyncState, rows: Row[], adopt: boolean): Promise<SyncState> {
  if (!rows.length) return state;
  applying = true;
  try {
    const map = { ...state.map };
    await applyBookmarks(map, rows.filter((r) => r.kind === "bookmark"), adopt);
    await applyGroups(rows.filter((r) => r.kind === "group"));
    return { ...state, map };
  } finally {
    // Bookmark events arrive asynchronously; let them drain before listening again.
    setTimeout(() => (applying = false), 500);
  }
}

async function applyBookmarks(map: Record<string, string>, rows: Row[], adopt: boolean): Promise<void> {
  if (!rows.length) return;
  const tree = (await chrome.bookmarks.getTree()) as BNode[];
  const roots = localRoots(tree);
  const local = new Map<string, string>(Object.entries(map).map(([l, s]) => [s, l])); // sync id -> local id
  const exists = async (id: string) => (await chrome.bookmarks.get(id).catch(() => [])).length > 0;

  for (const r of rows.filter((r) => r.deleted)) {
    const id = local.get(r.id);
    if (id) await chrome.bookmarks.removeTree(id).catch(() => {});
    if (id) delete map[id];
    local.delete(r.id);
  }

  for (const r of parentsFirst(rows, (s) => local.has(s))) {
    const d = r.data as BookmarkData;
    const parentId = roots[d.parent] ?? local.get(d.parent) ?? roots["root-other"];
    const siblings = (await chrome.bookmarks.getChildren(parentId).catch(() => [])) as BNode[];
    const index = Math.min(Math.max(d.index, 0), siblings.length);
    let id = local.get(r.id);
    if (id && !(await exists(id))) id = undefined;
    if (!id && adopt) {
      const taken = new Set(local.values());
      id = siblings.find((s) => !taken.has(s.id) && sameBookmark(s, d))?.id;
    }
    if (id) {
      const changes: { title: string; url?: string } = { title: d.title };
      if (d.url !== undefined) changes.url = d.url;
      await chrome.bookmarks.update(id, changes).catch(() => {});
      const now = (await chrome.bookmarks.get(id))[0];
      if (now.parentId !== parentId || now.index !== index) await chrome.bookmarks.move(id, { parentId, index }).catch(() => {});
    } else {
      const made = await chrome.bookmarks.create({ parentId, index, title: d.title, url: d.url });
      id = made.id;
    }
    map[id] = r.id;
    local.set(r.id, id);
  }
}

async function applyGroups(rows: Row[]): Promise<void> {
  if (!rows.length) return;
  await update((s) => {
    let next = s;
    for (const r of rows) next = r.deleted ? deleteSaved(next, r.id) : putSaved(next, r.data as SavedGroup);
    return next;
  });
}

