// The library (design/spec/09): Chromium's bookmarks are the store; Strata keeps extra fields beside them,
// keyed by each bookmark's stable sync id (local bookmark ids differ between machines). Pure logic only.

import { COLORS, type Color, type SavedGroup, type SavedNode } from "./model";
import { localRoots, type BNode } from "./sync";

export const META_KEY = "strata.library.meta";
/** { trackingStart, migrated: saved group ids already moved into bookmarks } */
export const LIB_KEY = "strata.library.state";
/** Copy of the old saved groups, written once before migrating and kept. */
export const BACKUP_KEY = "strata.library.savedBackup";

export const DAY = 86_400_000;

/** Message to the worker: write a live group into the library. */
export const SAVE_GROUP = "strata.library.saveGroup";

export interface Meta {
  note?: string;
  color?: Color;
  opens?: number;
  lastOpenedAt?: number;
  /** When Strata began counting opens of this bookmark. */
  trackedSince?: number;
  /** Tidy "Keep". */
  keptAt?: number;
  /** YYYY-MM-DD: only needed until then. */
  until?: string;
  brokenAt?: number;
  /** Folder path to restore to, for archived items. */
  archivedFrom?: string[];
  noTidy?: boolean;
  role?: "archive";
}
export type MetaStore = Record<string, Meta>;

export interface LibState {
  trackingStart: number;
  migrated: string[];
}

export function normalizeLib(raw: unknown, now: number): LibState {
  const r = (raw ?? {}) as Partial<LibState>;
  return {
    trackingStart: typeof r.trackingStart === "number" ? r.trackingStart : now,
    migrated: Array.isArray(r.migrated) ? r.migrated.filter((x): x is string => typeof x === "string") : [],
  };
}

export function normalizeMeta(raw: unknown): MetaStore {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out: MetaStore = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) if (v && typeof v === "object") out[k] = { ...(v as Meta) };
  return out;
}

// ---------------------------------------------------------------- addresses

/**
 * The form used to decide whether an address is already saved: lower-case host, no trailing slash, no
 * utm_* parameters, no #fragment unless it is a route (#/ or #!). The original address is stored untouched.
 */
export function normalizeUrl(url: string): string {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return url.trim();
  }
  if (u.hash && !u.hash.startsWith("#/") && !u.hash.startsWith("#!")) u.hash = "";
  for (const k of [...u.searchParams.keys()]) if (k.toLowerCase().startsWith("utm_")) u.searchParams.delete(k);
  u.hostname = u.hostname.toLowerCase();
  let s = u.toString();
  if (!u.search && !u.hash) s = s.replace(/\/+$/, "");
  return s;
}

/** Stable ids of saved pages by normalized address. */
export function urlIndex(tree: BNode[], map: Record<string, string>): Map<string, string[]> {
  const out = new Map<string, string[]>();
  const walk = (n: BNode) => {
    for (const c of n.children ?? []) {
      if (c.url) {
        const sid = map[c.id];
        if (sid) {
          const k = normalizeUrl(c.url);
          out.set(k, [...(out.get(k) ?? []), sid]);
        }
      } else walk(c);
    }
  };
  for (const t of tree) walk(t);
  return out;
}

// ---------------------------------------------------------------- opens

/** Same calendar day on this machine. */
export function sameDay(a: number, b: number): boolean {
  const x = new Date(a), y = new Date(b);
  return x.getFullYear() === y.getFullYear() && x.getMonth() === y.getMonth() && x.getDate() === y.getDate();
}

/** Count an open, at most once a day per bookmark. Returns the same store when nothing changes. */
export function recordOpen(store: MetaStore, sid: string, now: number): MetaStore {
  const m = store[sid] ?? {};
  if (m.lastOpenedAt && sameDay(m.lastOpenedAt, now)) return store;
  const next: Meta = { ...m, opens: (m.opens ?? 0) + 1, lastOpenedAt: now };
  if (next.trackedSince === undefined) next.trackedSince = now;
  if (next.brokenAt) delete next.brokenAt;
  return { ...store, [sid]: next };
}

export type OpenInfo = { kind: "never" } | { kind: "once"; at: number } | { kind: "last"; at: number } | { kind: "unknown"; savedAt?: number };

/**
 * What can honestly be said about opens. Strata only knows opens from the day it starts counting: a
 * bookmark saved before that, with no count and no Chromium dateLastUsed, is "unknown", never "never".
 */
export function openInfo(bm: { dateAdded?: number; dateLastUsed?: number }, meta: Meta | undefined, trackingStart: number): OpenInfo {
  const opens = meta?.opens ?? 0;
  if (opens === 1 && meta?.lastOpenedAt) return { kind: "once", at: meta.lastOpenedAt };
  if (opens > 1 && meta?.lastOpenedAt) return { kind: "last", at: meta.lastOpenedAt };
  if (bm.dateLastUsed) return { kind: "last", at: bm.dateLastUsed };
  const since = meta?.trackedSince ?? trackingStart;
  if (bm.dateAdded !== undefined && bm.dateAdded >= since) return { kind: "never" };
  return { kind: "unknown", savedAt: bm.dateAdded };
}

/** The first time Strata could have seen this bookmark opened. */
export function watchedSince(bm: { dateAdded?: number }, meta: Meta | undefined, trackingStart: number): number {
  return Math.max(bm.dateAdded ?? 0, meta?.trackedSince ?? trackingStart);
}

// ---------------------------------------------------------------- folders

/** A stored colour, else one derived from the name, so it is stable everywhere. */
export function folderColor(name: string, meta?: Meta): Color {
  if (meta?.color && (COLORS as readonly string[]).includes(meta.color)) return meta.color;
  let h = 2166136261;
  for (const ch of name.trim().toLowerCase()) h = Math.imul(h ^ ch.codePointAt(0)!, 16777619);
  const palette = COLORS.filter((c) => c !== "grey");
  return palette[(h >>> 0) % palette.length];
}

/** Move metadata to a new stable id (first sync adopted a remote bookmark). */
export function rekey(store: MetaStore, from: string, to: string): MetaStore {
  if (from === to || !store[from]) return store;
  const next = { ...store, [to]: { ...store[from], ...store[to] } };
  delete next[from];
  return next;
}

/** Folders marked as the Archive (by meta role, never by name). */
export function archiveFolders(tree: BNode[], map: Record<string, string>, store: MetaStore): BNode[] {
  const out: BNode[] = [];
  const walk = (n: BNode) => {
    for (const c of n.children ?? []) {
      if (c.url) continue;
      if (map[c.id] && store[map[c.id]]?.role === "archive") out.push(c);
      walk(c);
    }
  };
  for (const t of tree) walk(t);
  return out;
}

/** Top-level library groups: folders directly under Bookmarks bar or Other bookmarks, minus the Archive. */
export function topGroups(tree: BNode[], map: Record<string, string>, store: MetaStore): BNode[] {
  const roots = localRoots(tree);
  const out: BNode[] = [];
  for (const top of tree[0]?.children ?? []) {
    if (top.id !== roots["root-bar"] && top.id !== roots["root-other"]) continue;
    for (const c of top.children ?? []) if (!c.url && store[map[c.id]]?.role !== "archive") out.push(c);
  }
  return out;
}

export function countPages(n: BNode): number {
  return (n.children ?? []).reduce((k, c) => k + (c.url ? 1 : countPages(c)), 0);
}

// ---------------------------------------------------------------- writing groups into bookmarks

/** A folder or bookmark to create. `parent` is a local bookmark id, or the sync id of a planned folder. */
export type LibOp =
  | { kind: "folder"; sid: string; parent: { local: string } | { sid: string }; title: string }
  | { kind: "bookmark"; sid: string; parent: { local: string } | { sid: string }; title: string; url: string };

export interface LibPlan {
  ops: LibOp[];
  /** Colours to keep in meta, by sync id (existing folders and new ones). */
  colors: Record<string, Color>;
}

/**
 * Write a group tree into the library: under a folder with the same name (found under Other bookmarks or
 * the Bookmarks bar; a new one goes under Other bookmarks), with subfolders by name, adding only pages
 * whose address isn't there yet. Never removes anything. `sidFor` names new items: a path of child
 * indexes, plus the tab's index for pages.
 */
export function planGroup(tree: BNode[], map: Record<string, string>, node: SavedNode, sidFor: (path: number[], tab?: number) => string): LibPlan {
  const roots = localRoots(tree);
  const other = roots["root-other"];
  const bar = roots["root-bar"];
  const plan: LibPlan = { ops: [], colors: {} };
  const byId = new Map<string, BNode>();
  const index = (n: BNode) => {
    byId.set(n.id, n);
    (n.children ?? []).forEach(index);
  };
  tree.forEach(index);
  const childrenOf = (id: string) => byId.get(id)?.children ?? [];

  const findFolder = (parents: string[], title: string) => {
    for (const p of parents) {
      const hit = childrenOf(p).find((c) => !c.url && c.title === title);
      if (hit) return hit;
    }
    return undefined;
  };

  const walk = (n: SavedNode, path: number[], existing: BNode | undefined, parent: { local: string } | { sid: string }) => {
    let ref: { local: string } | { sid: string };
    let have: Set<string>;
    if (existing) {
      ref = { local: existing.id };
      have = new Set(childrenOf(existing.id).filter((c) => c.url).map((c) => normalizeUrl(c.url!)));
      const sid = map[existing.id];
      if (sid) plan.colors[sid] = n.color;
    } else {
      const sid = sidFor(path);
      plan.ops.push({ kind: "folder", sid, parent, title: n.name });
      plan.colors[sid] = n.color;
      ref = { sid };
      have = new Set();
    }
    n.tabs.forEach((t, i) => {
      const key = normalizeUrl(t.url);
      if (!t.url || have.has(key)) return;
      have.add(key);
      plan.ops.push({ kind: "bookmark", sid: sidFor(path, i), parent: ref, title: t.customTitle || t.title || t.url, url: t.url });
    });
    n.children.forEach((c, i) => {
      const sub = existing ? findFolder([existing.id], c.name) : undefined;
      walk(c, [...path, i], sub, ref);
    });
  };
  const top = findFolder([other, bar].filter(Boolean), node.name);
  walk(node, [], top, { local: other });
  return plan;
}

/**
 * Move the old saved groups into the library, once. Ids are derived from each saved group's id, so two
 * machines migrating the same synced group create the same items, which sync merges into one copy.
 */
export function planMigration(tree: BNode[], map: Record<string, string>, saved: SavedGroup[], done: string[]): { plans: { id: string; plan: LibPlan }[] } {
  const skip = new Set(done);
  return {
    plans: saved
      .filter((g) => !skip.has(g.id))
      .map((g) => ({ id: g.id, plan: planGroup(tree, map, g.root, (path, tab) => `m-${g.id}-${path.join(".")}${tab === undefined ? "" : `-t${tab}`}`) })),
  };
}

/** A library folder as a group tree, for "Open all as a group". */
export function folderToNode(folder: BNode, map: Record<string, string>, store: MetaStore): SavedNode {
  const kids = folder.children ?? [];
  return {
    name: folder.title,
    color: folderColor(folder.title, store[map[folder.id]]),
    tabs: kids.filter((c) => c.url).map((c) => ({ url: c.url!, title: c.title })),
    children: kids.filter((c) => !c.url).map((c) => folderToNode(c, map, store)),
  };
}

/** Loose pages directly under Bookmarks bar or Other bookmarks: "Unsorted". */
export function unsortedPages(tree: BNode[]): BNode[] {
  const roots = localRoots(tree);
  const out: BNode[] = [];
  for (const top of tree[0]?.children ?? []) {
    if (top.id !== roots["root-bar"] && top.id !== roots["root-other"]) continue;
    for (const c of top.children ?? []) if (c.url) out.push(c);
  }
  return out;
}
