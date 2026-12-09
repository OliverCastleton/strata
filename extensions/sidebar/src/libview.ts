// The library as the save card, the library page and Tidy see it (design/spec/03, 04, 05).
// Pure functions only: flattening the bookmark tree into pages and groups, folder paths, search matching,
// the suggested group, and Tidy eligibility.

import { DAY, folderColor, openInfo, watchedSince, type Meta, type MetaStore } from "./library";
import { localRoots, type BNode } from "./sync";
import type { Color, SavedNode } from "./model";

export interface LibPage {
  id: string;
  sid: string;
  title: string;
  url: string;
  parentId: string;
  index: number;
  dateAdded?: number;
  dateLastUsed?: number;
  /** Group names from the top of the library; [] for Unsorted. */
  path: string[];
  /** Local ids of the folders on the path. */
  pathIds: string[];
  archived: boolean;
}

export interface LibFolder {
  id: string;
  sid: string;
  title: string;
  parentId: string;
  index: number;
  path: string[];
  pathIds: string[];
  color: Color;
  archived: boolean;
  /** This is the Archive folder itself. */
  isArchive: boolean;
  dateAdded?: number;
  dateGroupModified?: number;
}

export interface Lib {
  pages: LibPage[];
  folders: LibFolder[];
  byId: Map<string, LibPage | LibFolder>;
  /** Folder id -> direct children in bookmark order. */
  kids: Map<string, (LibPage | LibFolder)[]>;
  /** Unsorted pages (directly under either root), newest first. */
  unsorted: LibPage[];
  tops: LibFolder[];
  archive?: LibFolder;
  roots: Record<string, string>;
}

export const isPage = (x: LibPage | LibFolder | undefined): x is LibPage => !!x && "url" in x;

type RawNode = BNode & { index?: number; dateAdded?: number; dateLastUsed?: number; dateGroupModified?: number };

/**
 * Pages and groups under the Bookmarks bar and Other bookmarks. The Archive is the folder whose meta has
 * role "archive"; everything inside it is archived. Mobile bookmarks are left out.
 */
export function flattenLib(tree: BNode[], map: Record<string, string>, meta: MetaStore): Lib {
  const roots = localRoots(tree);
  const lib: Lib = { pages: [], folders: [], byId: new Map(), kids: new Map(), unsorted: [], tops: [], roots };
  const top = tree[0]?.children ?? [];
  const walk = (n: RawNode, path: string[], pathIds: string[], archived: boolean, parentIsRoot: boolean) => {
    const kids: (LibPage | LibFolder)[] = [];
    (n.children ?? []).forEach((c0, i) => {
      const c = c0 as RawNode;
      const sid = map[c.id] ?? "";
      if (c.url) {
        const p: LibPage = {
          id: c.id, sid, title: c.title, url: c.url, parentId: n.id, index: c.index ?? i,
          dateAdded: c.dateAdded, dateLastUsed: c.dateLastUsed, path, pathIds, archived,
        };
        lib.pages.push(p);
        lib.byId.set(c.id, p);
        kids.push(p);
        if (parentIsRoot) lib.unsorted.push(p);
      } else {
        const isArchive = meta[sid]?.role === "archive";
        const f: LibFolder = {
          id: c.id, sid, title: c.title, parentId: n.id, index: c.index ?? i, path, pathIds,
          color: isArchive ? "grey" : folderColor(c.title, meta[sid]), archived: archived || isArchive, isArchive,
          dateAdded: c.dateAdded, dateGroupModified: c.dateGroupModified,
        };
        lib.folders.push(f);
        lib.byId.set(c.id, f);
        kids.push(f);
        if (parentIsRoot) {
          if (isArchive) lib.archive ??= f;
          else lib.tops.push(f);
        }
        const inside = isArchive ? [] : [...path, c.title];
        walk(c, inside, isArchive ? [] : [...pathIds, c.id], archived || isArchive, false);
      }
    });
    lib.kids.set(n.id, kids);
  };
  for (const r of top) {
    if (r.id !== roots["root-bar"] && r.id !== roots["root-other"]) continue;
    walk(r as RawNode, [], [], false, true);
  }
  lib.unsorted.sort((a, b) => (b.dateAdded ?? 0) - (a.dateAdded ?? 0));
  return lib;
}

/** Subgroups first, then pages, keeping bookmark order within each (new saves go to the top). */
export function columnItems(lib: Lib, folderId: string | "unsorted"): (LibPage | LibFolder)[] {
  if (folderId === "unsorted") return lib.unsorted;
  const kids = lib.kids.get(folderId) ?? [];
  return [...kids.filter((k) => !isPage(k)), ...kids.filter(isPage)];
}

/** Pages inside a folder, including subgroups. */
export function pagesUnder(lib: Lib, folderId: string): LibPage[] {
  const out: LibPage[] = [];
  const walk = (id: string) => {
    for (const k of lib.kids.get(id) ?? []) {
      if (isPage(k)) out.push(k);
      else walk(k.id);
    }
  };
  walk(folderId);
  return out;
}

export function countUnder(lib: Lib, folderId: string): { pages: number; groups: number } {
  let pages = 0, groups = 0;
  const walk = (id: string) => {
    for (const k of lib.kids.get(id) ?? []) {
      if (isPage(k)) pages++;
      else {
        groups++;
        walk(k.id);
      }
    }
  };
  walk(folderId);
  return { pages, groups };
}

/** Every live (not archived) group with its full path, in tree order, for pickers. */
export function groupPaths(lib: Lib): { id: string; sid: string; path: string[]; color: Color }[] {
  return lib.folders.filter((f) => !f.archived).map((f) => ({ id: f.id, sid: f.sid, path: [...f.path, f.title], color: f.color }));
}

/** "A / B" -> ["A", "B"]. Empty parts are dropped. */
export function parsePath(text: string): string[] {
  return text.split("/").map((s) => s.trim()).filter(Boolean);
}

/**
 * Where a path of names lands: the deepest existing folder (searched under Other bookmarks, then the
 * Bookmarks bar, never inside the Archive) and the names still to create under it.
 */
export function resolvePath(lib: Lib, path: string[]): { parentId: string; missing: string[]; folderId?: string } {
  const other = lib.roots["root-other"];
  if (!path.length) return { parentId: other, missing: [] };
  const live = (id: string) => (lib.kids.get(id) ?? []).filter((k): k is LibFolder => !isPage(k) && !k.isArchive);
  const first = [...live(other), ...live(lib.roots["root-bar"] ?? "")].find((f) => f.title === path[0]);
  if (!first) return { parentId: other, missing: path };
  let cur = first;
  for (let i = 1; i < path.length; i++) {
    const next = live(cur.id).find((f) => f.title === path[i]);
    if (!next) return { parentId: cur.id, missing: path.slice(i) };
    cur = next;
  }
  return { parentId: cur.parentId, missing: [], folderId: cur.id };
}

/** Pages that can be saved: web and file pages, not browser or extension pages. */
export function canSave(url: string | undefined): boolean {
  return !!url && /^(https?|file|ftp):/i.test(url);
}

export function siteOf(url: string): string {
  try {
    const u = new URL(url);
    return u.hostname.replace(/^www\./, "") || u.protocol.replace(":", "");
  } catch {
    return url;
  }
}

/** Address without the scheme, for display. */
export function shortUrl(url: string): string {
  return url.replace(/^https?:\/\/(www\.)?/i, "").replace(/\/$/, "");
}

// ---------------------------------------------------------------- search (spec 03)

/** Lower case, accents removed: "Café" -> "cafe". */
export function fold(s: string): string {
  return s.normalize("NFD").replace(/\p{M}+/gu, "").toLowerCase();
}

export interface Searchable {
  title: string;
  custom?: string;
  note?: string;
  url?: string;
  group?: string;
}

/** Fields folded once, so searching 5 000 pages stays fast while typing. */
export interface Prepared {
  title: string;
  titles: string[];
  note: string;
  group: string;
  url: string;
  all: string;
}

export function prepare(item: Searchable): Prepared {
  const title = fold(`${item.custom ?? ""} ${item.title}`.trim());
  const note = fold(item.note ?? "");
  const group = fold(item.group ?? "");
  const url = fold(item.url ?? "");
  return { title, titles: [fold(item.title), fold(item.custom ?? "")].filter(Boolean), note, group, url, all: `${title}\n${note}\n${group}\n${url}` };
}

/**
 * Rank of a match (lower is better), or -1. Every word must appear in title, custom name, note, address or
 * group path. Rank: title starts with the text, a title word starts with it, title contains it, note,
 * group path, address.
 */
export function rankPrepared(p: Prepared, query: string): number {
  const q = fold(query.trim());
  if (!q) return -1;
  const words = q.split(/\s+/).filter(Boolean);
  if (!words.every((w) => p.all.includes(w))) return -1;
  if (p.titles.some((t) => t.startsWith(q))) return 0;
  if (p.titles.some((t) => t.split(/[^\p{L}\p{N}]+/u).some((w) => w.startsWith(q)))) return 1;
  if (p.titles.some((t) => t.includes(q))) return 2;
  if (p.note.includes(q)) return 3;
  if (p.group.includes(q)) return 4;
  if (p.url.includes(q)) return 5;
  return 6; // words matched across fields
}

export function matchRank(item: Searchable, query: string): number {
  return rankPrepared(prepare(item), query);
}

/** Library search: matching pages, best first; ties by last opened, then newest saved. */
export function searchPages(pages: LibPage[], meta: MetaStore, query: string, cache?: Map<string, Prepared>): LibPage[] {
  const scored: { p: LibPage; r: number; o: number; s: number }[] = [];
  for (const p of pages) {
    const m = meta[p.sid];
    let prep = cache?.get(p.id);
    if (!prep) {
      prep = prepare({ title: p.title, note: m?.note, url: p.url, group: p.path.join(" / ") });
      cache?.set(p.id, prep);
    }
    const r = rankPrepared(prep, query);
    if (r < 0) continue;
    scored.push({ p, r, o: m?.lastOpenedAt ?? p.dateLastUsed ?? 0, s: p.dateAdded ?? 0 });
  }
  scored.sort((a, b) => a.r - b.r || b.o - a.o || b.s - a.s);
  return scored.map((x) => x.p);
}

// ---------------------------------------------------------------- suggested group (spec 04)

const STOP = new Set(
  ("that this with from your what have will about there their which when where into more than them they then " +
    "these those just like some only over also very been were here page home best guide free news blog what " +
    "della delle degli dello come sono questo questa nella nelle anche")
    .split(" "),
);

/** Meaningful words: 4+ letters, not a stopword, accents folded. */
export function meaningfulWords(s: string): Set<string> {
  return new Set(fold(s).split(/[^\p{L}\p{N}]+/u).filter((w) => w.length >= 4 && !STOP.has(w) && !/^\d+$/.test(w)));
}

export interface GroupProfile {
  id: string;
  /** Pages per site among the pages directly in the group. */
  hosts: Map<string, number>;
  /** Pages per meaningful word in their titles. */
  words: Map<string, number>;
  nameWords: Set<string>;
  pageIds: Set<string>;
}

const bump = (m: Map<string, number>, k: string) => m.set(k, (m.get(k) ?? 0) + 1);

/** What a group is about: sites and title words of the pages directly in it, plus its name. */
export function groupProfiles(lib: Lib): GroupProfile[] {
  return lib.folders
    .filter((f) => !f.archived)
    .map((f) => {
      const pages = (lib.kids.get(f.id) ?? []).filter(isPage);
      const hosts = new Map<string, number>();
      const words = new Map<string, number>();
      for (const p of pages) {
        bump(hosts, siteOf(p.url));
        for (const w of meaningfulWords(p.title)) bump(words, w);
      }
      return { id: f.id, hosts, words, nameWords: meaningfulWords(f.title), pageIds: new Set(pages.map((p) => p.id)) };
    });
}

/**
 * The group a page probably belongs in: 3 points if the group already holds a page from the same site,
 * plus 1 per meaningful title word shared with the group's name or titles. Only when the best scores 3 or
 * more and at least 1.5 times the second best. A page's own copy is not evidence.
 */
export function suggestGroup(page: { id?: string; url: string; title: string }, profiles: GroupProfile[]): string | undefined {
  const host = siteOf(page.url);
  const words = meaningfulWords(page.title);
  const scores = profiles.map((g) => {
    const own = page.id !== undefined && g.pageIds.has(page.id) ? 1 : 0;
    let s = 0;
    if ((g.hosts.get(host) ?? 0) - own > 0) s += 3;
    for (const w of words) if (g.nameWords.has(w) || (g.words.get(w) ?? 0) - own > 0) s++;
    return { id: g.id, s };
  });
  scores.sort((a, b) => b.s - a.s);
  const [best, second] = scores;
  if (!best || best.s < 3) return undefined;
  if (second && best.s < 1.5 * second.s) return undefined;
  return best.id;
}

// ---------------------------------------------------------------- Tidy (spec 05)

export const KEEP_DAYS = 180;
export const SESSION_SIZE = 12;

export type TidyReason =
  | { code: 1; kind: "broken" }
  | { code: 2; kind: "until"; until: string }
  | { code: 3; kind: "never"; since: number }
  | { code: 3; kind: "old"; savedAt?: number }
  | { code: 4; kind: "once"; at: number }
  | { code: 5; kind: "stale"; at: number };

export interface TidyPage {
  sid: string;
  dateAdded?: number;
  dateLastUsed?: number;
  /** Stable ids of the groups it sits in, outermost first. */
  groupSids: string[];
  archived: boolean;
}

/** Local calendar date as YYYY-MM-DD. */
export function isoDay(t: number): string {
  const d = new Date(t);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** Why a page qualifies for Tidy, or undefined. The first matching reason wins. */
export function tidyReason(p: TidyPage, meta: MetaStore, now: number, trackingStart: number): TidyReason | undefined {
  if (p.archived) return undefined;
  const m: Meta | undefined = meta[p.sid];
  if (m?.noTidy || p.groupSids.some((g) => meta[g]?.noTidy)) return undefined;
  if (m?.keptAt && now - m.keptAt < KEEP_DAYS * DAY) return undefined;
  if (m?.brokenAt) return { code: 1, kind: "broken" };
  if (m?.until && m.until < isoDay(now)) return { code: 2, kind: "until", until: m.until };
  const info = openInfo(p, m, trackingStart);
  if (info.kind === "never") {
    if (p.dateAdded !== undefined && now - p.dateAdded >= 60 * DAY) return { code: 3, kind: "never", since: p.dateAdded };
    return undefined;
  }
  if (info.kind === "unknown") {
    // Saved before Strata started counting: only after watching it for 60 days, and never "never opened".
    if (now - watchedSince(p, m, trackingStart) >= 60 * DAY) return { code: 3, kind: "old", savedAt: p.dateAdded };
    return undefined;
  }
  if (info.kind === "once" && now - info.at >= 120 * DAY) return { code: 4, kind: "once", at: info.at };
  if (info.kind === "last" && now - info.at >= 120 * DAY) return { code: 5, kind: "stale", at: info.at };
  return undefined;
}

/** Everything that qualifies, strongest reason first, then oldest. A session takes the first 12. */
export function tidyQueue<T extends TidyPage>(pages: T[], meta: MetaStore, now: number, trackingStart: number): { page: T; reason: TidyReason }[] {
  const out: { page: T; reason: TidyReason }[] = [];
  for (const page of pages) {
    const reason = tidyReason(page, meta, now, trackingStart);
    if (reason) out.push({ page, reason });
  }
  out.sort((a, b) => a.reason.code - b.reason.code || (a.page.dateAdded ?? 0) - (b.page.dateAdded ?? 0));
  return out;
}

/** Tidy input for library pages: group stable ids from the path. */
export function tidyPages(lib: Lib): (LibPage & TidyPage)[] {
  return lib.pages.map((p) => ({ ...p, groupSids: p.pathIds.map((id) => lib.byId.get(id)?.sid ?? "").filter(Boolean) }));
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MONTHS_LONG = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** "5 months", "3 weeks", "1 year". */
export function ago(ms: number): string {
  const d = Math.max(0, Math.floor(ms / DAY));
  if (d < 14) return d <= 1 ? "1 day" : `${d} days`;
  if (d < 60) return `${Math.round(d / 7)} weeks`;
  if (d < 365) return `${Math.round(d / 30)} months`;
  const y = Math.round(d / 365);
  return y === 1 ? "1 year" : `${y} years`;
}

export function reasonText(r: TidyReason, now: number): string {
  switch (r.kind) {
    case "broken":
      return "Didn't load last time you tried";
    case "until": {
      const [y, m, d] = r.until.split("-").map(Number);
      const yr = y !== new Date(now).getFullYear() ? ` ${y}` : "";
      return `Good until ${d} ${MONTHS[m - 1] ?? ""}${yr}, now past`;
    }
    case "never":
      return `Never opened in ${ago(now - r.since)}`;
    case "old":
      return r.savedAt ? `Saved ${ago(now - r.savedAt)} ago` : "Saved a long time ago";
    case "once": {
      const d = new Date(r.at);
      const yr = d.getFullYear() !== new Date(now).getFullYear() ? ` ${d.getFullYear()}` : "";
      return `Opened once, in ${MONTHS_LONG[d.getMonth()]}${yr}`;
    }
    case "stale":
      return `Not opened in ${ago(now - r.at)}`;
  }
}

/** Short form for the queue. */
export function reasonShort(r: TidyReason, now: number): string {
  switch (r.kind) {
    case "broken":
      return "page didn't load";
    case "until":
      return "date has passed";
    case "never":
      return `${ago(now - r.since)}, never opened`;
    case "old":
      return r.savedAt ? `saved ${ago(now - r.savedAt)} ago` : "saved long ago";
    case "once":
      return `${ago(now - r.at)}, once`;
    case "stale":
      return `${ago(now - r.at)} unopened`;
  }
}

/** "Today", "Yesterday", "3 days ago", "2 weeks ago", "4 Mar", "4 Mar 2025". */
export function whenText(t: number | undefined, now: number, suffix = true): string {
  if (!t) return "—";
  const days = Math.floor((startOfDay(now) - startOfDay(t)) / DAY);
  if (days <= 0) return "Today";
  if (days === 1) return "Yesterday";
  if (days < 7) return `${days} days${suffix ? " ago" : ""}`;
  if (days < 30) {
    const w = Math.round(days / 7);
    return `${w} week${w === 1 ? "" : "s"}${suffix ? " ago" : ""}`;
  }
  const d = new Date(t);
  const yr = d.getFullYear() !== new Date(now).getFullYear() ? ` ${d.getFullYear()}` : "";
  return `${d.getDate()} ${MONTHS[d.getMonth()]}${yr}`;
}

function startOfDay(t: number): number {
  const d = new Date(t);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/** The "Opened" column: Never, Once, when last opened, or "—" with no data. */
export function openedText(p: { dateAdded?: number; dateLastUsed?: number }, m: Meta | undefined, trackingStart: number, now: number): string {
  const info = openInfo(p, m, trackingStart);
  if (info.kind === "never") return "Never";
  if (info.kind === "unknown") return "—";
  if (info.kind === "once") return "Once";
  return whenText(info.at, now);
}

// ---------------------------------------------------------------- undo

/** A bounded undo stack (about 20 steps while the page is open). */
export class UndoStack<T> {
  private items: T[] = [];
  constructor(private limit = 20) {}
  push(x: T): void {
    this.items.push(x);
    if (this.items.length > this.limit) this.items.shift();
  }
  pop(): T | undefined {
    return this.items.pop();
  }
  get size(): number {
    return this.items.length;
  }
}

/** A library group as a group tree, for "Open all as a group". */
export function folderNode(lib: Lib, id: string): SavedNode {
  const f = lib.byId.get(id) as LibFolder | undefined;
  const kids = lib.kids.get(id) ?? [];
  return {
    name: f?.title ?? "Saved",
    color: f?.color ?? "grey",
    tabs: kids.filter(isPage).map((p) => ({ url: p.url, title: p.title })),
    children: kids.filter((k): k is LibFolder => !isPage(k)).map((k) => folderNode(lib, k.id)),
  };
}

// ---------------------------------------------------------------- new tab: "Pick up where you left off"

/** What the new tab page may see of one library group (design/spec/07): nothing more than the card shows. */
export interface Pickup {
  id: string;
  name: string;
  /** Pages in the group and its subgroups. */
  count: number;
  color: Color;
}

/**
 * The library groups used most recently: groups that hold pages themselves, ranked by the latest time one of
 * those pages was opened (Strata's own record, then Chromium's), or saved. Archived groups are left out.
 */
export function pickupGroups(lib: Lib, meta: MetaStore, limit = 4): Pickup[] {
  const seen = (p: LibPage) => Math.max(meta[p.sid]?.lastOpenedAt ?? 0, p.dateLastUsed ?? 0, p.dateAdded ?? 0);
  const ranked: { f: LibFolder; at: number }[] = [];
  for (const f of lib.folders) {
    if (f.archived) continue;
    const direct = (lib.kids.get(f.id) ?? []).filter(isPage);
    if (!direct.length) continue;
    ranked.push({ f, at: Math.max(...direct.map(seen)) });
  }
  ranked.sort((a, b) => b.at - a.at);
  return ranked.slice(0, limit).map(({ f }) => ({ id: f.id, name: f.title, count: pagesUnder(lib, f.id).length, color: f.color }));
}
