// Sync of bookmarks and saved groups through your Soros server (POST /apps/browser/sync).
// Pure logic only; sync-worker.ts does the chrome.* calls.
//
// Every synced thing is an item (kind, id, data). The browser keeps a "base": a fingerprint of each item as
// it was at the last agreed sync. A sync:
//   1. diffs the browser's items against the base and pushes what changed (with when it changed),
//   2. pulls everything the server got since the cursor and applies what differs from the base.
// The server keeps the newest change of each item, so two browsers editing the same bookmark settle on the
// later edit. Deleted items are sent as tombstones.

import type { SavedGroup } from "./model";

export const SYNC_KEY = "strata.sync";             // settings
export const SYNC_STATE_KEY = "strata.sync.state"; // cursor, base, bookmark id map, dirty times, last result
export const SYNC_NOW = "strata.sync.now";

export type Kind = "bookmark" | "group" | "meta";

/**
 * The kinds this build understands. Rows of any other kind (written by a newer Strata) are left alone:
 * never applied, never kept in the base and never sent back as deleted, so an older build can't erase them.
 */
export const KNOWN_KINDS: readonly Kind[] = ["bookmark", "group", "meta"];
export const isKnownKind = (k: unknown): k is Kind => (KNOWN_KINDS as readonly unknown[]).includes(k);
const knownKey = (key: string) => isKnownKind(key.slice(0, key.indexOf(":")));

export interface SyncSettings {
  server: string;
  token: string;
  device: string;
  enabled: boolean;
}

export interface SyncResult {
  at: number;
  ok: boolean;
  error?: string;
  sent: number;
  got: number;
}

export interface SyncState {
  cursor: number;
  /** "kind:id" -> fingerprint of the item at the last agreed sync. */
  base: Record<string, string>;
  /** Local bookmark id -> sync id (local ids differ on every browser). */
  map: Record<string, string>;
  /** "kind:id" -> when it changed locally, for changes not pushed yet. */
  dirty: Record<string, number>;
  last?: SyncResult;
  /** The Soros workspace (library) this state belongs to; "" = the first one. */
  workspace?: string;
}

export interface Item {
  kind: Kind;
  id: string;
  data: unknown;
}

export interface Change {
  kind: Kind;
  id: string;
  data?: unknown;
  deleted: boolean;
  changed_at: string;
}

export interface Row extends Change {
  device: string;
  seq: number;
}

export interface BookmarkData {
  parent: string;
  index: number;
  title: string;
  url?: string;
}

/** The slice of chrome.bookmarks.BookmarkTreeNode we use. */
export interface BNode {
  id: string;
  parentId?: string;
  index?: number;
  title: string;
  url?: string;
  folderType?: string;
  unmodifiable?: string;
  children?: BNode[];
}

export function normalizeSettings(raw: unknown): SyncSettings {
  const r = (raw ?? {}) as Partial<SyncSettings>;
  return {
    server: typeof r.server === "string" ? r.server : "",
    token: typeof r.token === "string" ? r.token : "",
    device: typeof r.device === "string" ? r.device : "",
    enabled: r.enabled === true,
  };
}

export function normalizeSyncState(raw: unknown): SyncState {
  const r = (raw ?? {}) as Partial<SyncState>;
  const obj = (v: unknown) => (v && typeof v === "object" && !Array.isArray(v) ? { ...(v as object) } : {});
  return {
    cursor: typeof r.cursor === "number" && r.cursor >= 0 ? r.cursor : 0,
    base: obj(r.base) as Record<string, string>,
    map: obj(r.map) as Record<string, string>,
    dirty: obj(r.dirty) as Record<string, number>,
    last: r.last,
    workspace: typeof r.workspace === "string" ? r.workspace : "",
  };
}

/** "soros.example.com" -> "https://soros.example.com"; refuses anything that isn't http(s). */
export function checkServer(input: string): { ok: true; server: string } | { ok: false; error: string } {
  let s = input.trim().replace(/\/+$/, "");
  if (!s) return { ok: false, error: "Enter your Soros server's address." };
  if (!/^https?:\/\//i.test(s)) s = "https://" + s;
  try {
    const u = new URL(s);
    const local = u.hostname === "localhost" || u.hostname === "127.0.0.1";
    if (u.protocol === "http:" && !local) return { ok: false, error: "Use https:// (http only works for localhost)." };
    return { ok: true, server: u.origin + u.pathname.replace(/\/+$/, "") };
  } catch {
    return { ok: false, error: "That doesn't look like an address." };
  }
}

export const itemKey = (kind: Kind, id: string) => `${kind}:${id}`;

/** JSON with object keys sorted, so the server's jsonb (which reorders keys) fingerprints the same. */
export function canon(v: unknown): string {
  if (Array.isArray(v)) return "[" + v.map(canon).join(",") + "]";
  if (v && typeof v === "object") {
    const o = v as Record<string, unknown>;
    return "{" + Object.keys(o).filter((k) => o[k] !== undefined).sort().map((k) => JSON.stringify(k) + ":" + canon(o[k])).join(",") + "}";
  }
  return JSON.stringify(v ?? null);
}

// ---------------------------------------------------------------- bookmarks

const ROOT_BY_TYPE: Record<string, string> = { "bookmarks-bar": "root-bar", other: "root-other", mobile: "root-mobile" };
const ROOT_BY_ID: Record<string, string> = { "1": "root-bar", "2": "root-other", "3": "root-mobile" };
export const ROOTS = ["root-bar", "root-other", "root-mobile"];

/** Sync id of a top-level bookmark folder (Bookmarks bar, Other, Mobile), or null. */
export function rootOf(node: BNode): string | null {
  return (node.folderType && ROOT_BY_TYPE[node.folderType]) || ROOT_BY_ID[node.id] || null;
}

/** Local ids of the top-level folders, by sync id. */
export function localRoots(tree: BNode[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const top of tree[0]?.children ?? []) {
    const r = rootOf(top);
    if (r) out[r] = top.id;
  }
  return out;
}

/**
 * Every bookmark and folder as an item, giving new ones a sync id. Returns the items and the id map,
 * keeping only bookmarks that still exist.
 */
export function flattenBookmarks(tree: BNode[], map: Record<string, string>, newId: () => string): { items: Item[]; map: Record<string, string> } {
  const items: Item[] = [];
  const next: Record<string, string> = {};
  const walk = (node: BNode, parent: string) => {
    (node.children ?? []).forEach((c, i) => {
      if (c.unmodifiable) return; // managed by policy: not ours to sync
      const id = map[c.id] ?? newId();
      next[c.id] = id;
      const data: BookmarkData = { parent, index: c.index ?? i, title: c.title };
      if (c.url !== undefined) data.url = c.url;
      items.push({ kind: "bookmark", id, data });
      walk(c, id);
    });
  };
  for (const top of tree[0]?.children ?? []) {
    const r = rootOf(top);
    if (r) walk(top, r);
  }
  return { items, map: next };
}

/** Library metadata, one item per bookmark or folder (by its sync id). Empty entries aren't synced. */
export function metaItems(store: Record<string, object>): Item[] {
  return Object.entries(store)
    .filter(([, m]) => m && Object.keys(m).length > 0)
    .map(([id, data]) => ({ kind: "meta" as const, id, data }));
}

export function groupItems(saved: SavedGroup[]): Item[] {
  return saved.map((g) => ({ kind: "group" as const, id: g.id, data: g }));
}

/** What changed since the base: edits, new items, and tombstones for items that are gone. */
export function localChanges(items: Item[], state: SyncState, now: number): Change[] {
  const when = (key: string) => new Date(state.dirty[key] ?? now).toISOString();
  const seen = new Set<string>();
  const out: Change[] = [];
  for (const it of items) {
    const key = itemKey(it.kind, it.id);
    seen.add(key);
    if (state.base[key] !== canon(it.data)) out.push({ kind: it.kind, id: it.id, data: it.data, deleted: false, changed_at: when(key) });
  }
  for (const key of Object.keys(state.base)) {
    if (seen.has(key) || !knownKey(key)) continue;
    const [kind, id] = splitKey(key);
    out.push({ kind, id, deleted: true, changed_at: when(key) });
  }
  return out;
}

export function splitKey(key: string): [Kind, string] {
  const i = key.indexOf(":");
  return [key.slice(0, i) as Kind, key.slice(i + 1)];
}

/** Server rows that differ from what this browser already has (its own pushes come back equal and are skipped). */
export function remoteToApply(rows: Row[], base: Record<string, string>): Row[] {
  return rows.filter((r) => {
    if (!isKnownKind(r.kind)) return false;
    const have = base[itemKey(r.kind, r.id)];
    return r.deleted ? have !== undefined : have !== canon(r.data);
  });
}

/** The base after a sync: pushed changes that the server kept, then everything applied from the server. */
export function nextBase(base: Record<string, string>, pushed: Change[], ignored: string[], applied: Row[]): Record<string, string> {
  // Unknown kinds are dropped, including any an earlier build recorded.
  const out = Object.fromEntries(Object.entries(base).filter(([k]) => knownKey(k)));
  const lost = new Set(ignored);
  for (const c of pushed) {
    const key = itemKey(c.kind, c.id);
    if (lost.has(key) || !isKnownKind(c.kind)) continue;
    if (c.deleted) delete out[key];
    else out[key] = canon(c.data);
  }
  for (const r of applied) {
    if (!isKnownKind(r.kind)) continue;
    const key = itemKey(r.kind, r.id);
    if (r.deleted) delete out[key];
    else out[key] = canon(r.data);
  }
  return out;
}

/**
 * Order bookmark rows so a folder comes before what's inside it. Rows whose parent isn't known locally or
 * among the rows come last (the worker puts those in "Other bookmarks").
 */
export function parentsFirst(rows: Row[], known: (syncId: string) => boolean): Row[] {
  const pending = rows.filter((r) => !r.deleted);
  const out: Row[] = [];
  const have = new Set<string>();
  const ok = (p: string) => ROOTS.includes(p) || have.has(p) || known(p);
  let progress = true;
  while (pending.length && progress) {
    progress = false;
    for (let i = 0; i < pending.length; ) {
      const r = pending[i];
      if (ok((r.data as BookmarkData).parent)) {
        out.push(r);
        have.add(r.id);
        pending.splice(i, 1);
        progress = true;
      } else i++;
    }
  }
  // Within that, shallow before deep and by position, so siblings land at the right index.
  const depth = new Map<string, number>();
  for (const r of out) depth.set(r.id, (depth.get((r.data as BookmarkData).parent) ?? -1) + 1);
  const d = (r: Row) => depth.get(r.id)!;
  const idx = (r: Row) => (r.data as BookmarkData).index;
  return [...out.sort((a, b) => d(a) - d(b) || idx(a) - idx(b)), ...pending];
}

/** A local folder child that matches a server bookmark (first sync: adopt instead of duplicating). */
export function sameBookmark(local: BNode, data: BookmarkData): boolean {
  return local.title === data.title && (local.url ?? undefined) === (data.url ?? undefined);
}

export function lastSyncText(last: SyncResult | undefined, now: number): string {
  if (!last) return "Not synced yet";
  const mins = Math.round((now - last.at) / 60_000);
  const ago = mins < 1 ? "just now" : mins < 60 ? `${mins} min ago` : `${Math.round(mins / 60)} h ago`;
  return last.ok ? `Synced ${ago}` : `Sync failed ${ago}: ${last.error ?? "unknown error"}`;
}
