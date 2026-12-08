// Library jobs in the background worker (design/spec/09): stable ids, writing groups into bookmarks,
// moving the old saved groups in once, and counting opens. The pure rules are in library.ts.

import type { SavedNode } from "./model";
import { load } from "./store";
import {
  BACKUP_KEY, LIB_KEY, META_KEY, normalizeLib, normalizeMeta, normalizeUrl, planGroup, planMigration, recordOpen, urlIndex,
  type LibPlan, type MetaStore,
} from "./library";
import { addIds, ensureIds, newSyncId, settings, syncNow } from "./sync-worker";
import type { BNode } from "./sync";

import { SAVE_GROUP } from "./library";
export { SAVE_GROUP };

async function readMeta(): Promise<MetaStore> {
  return normalizeMeta((await chrome.storage.local.get(META_KEY))[META_KEY]);
}

// Metadata writes from this worker go through one queue.
let metaQueue: Promise<unknown> = Promise.resolve();
export function updateMeta(fn: (s: MetaStore) => MetaStore): Promise<MetaStore> {
  const run = metaQueue.then(async () => {
    const before = await readMeta();
    const after = fn(before);
    if (after !== before) await chrome.storage.local.set({ [META_KEY]: after });
    return after;
  });
  metaQueue = run.catch(() => undefined);
  return run;
}

/** Create what a plan asks for, recording each new bookmark's sync id and the folder colours. */
async function applyPlan(plan: LibPlan, map: Record<string, string>): Promise<number> {
  const bySid = new Map(Object.entries(map).map(([l, s]) => [s, l]));
  let made = 0;
  for (const op of plan.ops) {
    const parentId = "local" in op.parent ? op.parent.local : bySid.get(op.parent.sid);
    if (!parentId) continue;
    const node = await chrome.bookmarks.create(op.kind === "folder" ? { parentId, title: op.title } : { parentId, title: op.title, url: op.url });
    bySid.set(op.sid, node.id);
    await addIds({ [node.id]: op.sid });
    made++;
  }
  const colors = Object.entries(plan.colors);
  if (colors.length) {
    await updateMeta((s) => {
      let changed = false;
      const next = { ...s };
      for (const [sid, color] of colors) {
        if (next[sid]?.color === color) continue;
        next[sid] = { ...next[sid], color };
        changed = true;
      }
      return changed ? next : s;
    });
  }
  return made;
}

/** "Save group": write a live group's tabs into the library. Adds missing pages, never removes any. */
export async function saveGroupToLibrary(node: SavedNode): Promise<number> {
  const map = await ensureIds();
  const tree = (await chrome.bookmarks.getTree()) as BNode[];
  return applyPlan(planGroup(tree, map, node, () => newSyncId()), map);
}

let migrating: Promise<void> | null = null;

/** Move the old saved groups into the library, once (and later any that arrive from an older build). */
export function migrateSaved(): Promise<void> {
  migrating ??= runMigration().finally(() => (migrating = null));
  return migrating;
}

async function runMigration(): Promise<void> {
  const now = Date.now();
  const lib = normalizeLib((await chrome.storage.local.get(LIB_KEY))[LIB_KEY], now);
  const saved = (await load()).saved;
  const todo = saved.filter((g) => !lib.migrated.includes(g.id));
  if (!todo.length) {
    await chrome.storage.local.set({ [LIB_KEY]: lib });
    return;
  }
  // Sync first, so groups already moved in on another machine arrive as bookmarks and aren't doubled.
  if ((await settings()).enabled) await syncNow().catch(() => undefined);
  // Keep a copy of the old saved groups.
  const backup = ((await chrome.storage.local.get(BACKUP_KEY))[BACKUP_KEY] as typeof saved | undefined) ?? [];
  const backed = new Set(backup.map((g) => g.id));
  const add = saved.filter((g) => !backed.has(g.id));
  if (add.length || !backup.length) await chrome.storage.local.set({ [BACKUP_KEY]: [...backup, ...add] });

  for (const g of todo) {
    // One group at a time against the current tree, so groups with the same name share a folder.
    const map = await ensureIds();
    const tree = (await chrome.bookmarks.getTree()) as BNode[];
    const { plans } = planMigration(tree, map, [g], []);
    for (const p of plans) await applyPlan(p.plan, map);
    lib.migrated = [...lib.migrated, g.id];
    await chrome.storage.local.set({ [LIB_KEY]: lib });
  }
}

/** When Strata began counting opens (set once). */
export async function trackingStart(): Promise<number> {
  const now = Date.now();
  const got = (await chrome.storage.local.get(LIB_KEY))[LIB_KEY];
  const lib = normalizeLib(got, now);
  if (!got) await chrome.storage.local.set({ [LIB_KEY]: lib });
  return lib.trackingStart;
}

// ---------------------------------------------------------------- opens

let index: Map<string, string[]> | null = null;
export function forgetIndex(): void {
  index = null;
}

async function idsFor(url: string): Promise<string[]> {
  if (!index) {
    const map = await ensureIds();
    index = urlIndex((await chrome.bookmarks.getTree()) as BNode[], map);
  }
  return index.get(normalizeUrl(url)) ?? [];
}

/** A tab went to an address: if it is saved, count an open (at most once a day). */
export async function noteVisit(url: string, incognito: boolean): Promise<void> {
  if (incognito || !/^https?:/i.test(url)) return;
  const sids = await idsFor(url);
  if (!sids.length) return;
  const now = Date.now();
  await updateMeta((s) => sids.reduce((acc, sid) => recordOpen(acc, sid, now), s));
}

/** A top-level load of a saved address failed (time) or succeeded (null): Tidy's "Didn't load" reason. */
export async function markLoad(url: string, brokenAt: number | null): Promise<void> {
  if (!/^https?:/i.test(url)) return;
  const sids = await idsFor(url);
  if (!sids.length) return;
  await updateMeta((s) => {
    let next = s;
    for (const sid of sids) {
      const m = next[sid];
      if (brokenAt === null ? !m?.brokenAt : m?.brokenAt) continue;
      const copy = { ...m };
      if (brokenAt === null) delete copy.brokenAt;
      else copy.brokenAt = brokenAt;
      next = { ...next, [sid]: copy };
    }
    return next;
  });
}
