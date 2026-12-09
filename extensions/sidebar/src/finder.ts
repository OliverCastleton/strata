// The finder (design/spec/03 "Finding"): the sidebar search turns into sectioned results. Pure logic only:
// matching, sections, the address row, and the rule that an open tab is always offered before a saved
// copy would open a duplicate. Nothing here touches the network.

import { normalizeUrl, type MetaStore } from "./library";
import { fold, prepare, rankPrepared, searchPages, type LibPage, type Prepared } from "./libview";
import type { Color } from "./model";

export interface FindTab {
  id: number;
  title: string;
  custom?: string;
  url: string;
  /** Strata group path, outermost first. */
  path: string[];
  color?: Color;
  lastAccessed?: number;
}

export interface FindGroup {
  /** Full path, outermost first; groups with the same path (live and saved) are one row. */
  path: string[];
  color: Color;
  open: number;
  saved: number;
  liveId?: string;
  folderId?: string;
}

export type FindRow =
  | { kind: "go"; url: string }
  | { kind: "tab"; tab: FindTab }
  | { kind: "saved"; page: LibPage; note?: string }
  | { kind: "group"; group: FindGroup }
  | { kind: "web"; text: string };

export interface FindSection {
  title: "Go to" | "Open now" | "Saved" | "Groups" | "Web";
  rows: FindRow[];
}

export const LIMITS = { tabs: 3, saved: 5, groups: 2, savedOnly: 30 };

const TLD = /^[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$/i;

/**
 * The text as an address, if it clearly is one: a scheme, localhost, an IP, or host.tld with no spaces.
 * Returns the address to open, or undefined.
 */
export function asAddress(text: string): string | undefined {
  const t = text.trim();
  if (!t || /\s/.test(t)) return undefined;
  if (/^(https?|file|ftp):\/\//i.test(t)) return t;
  if (/^(chrome|about|edge):/i.test(t)) return undefined;
  const host = t.split(/[/?#]/)[0];
  const bare = host.replace(/:\d+$/, "");
  if (bare === "localhost" || /^\d{1,3}(\.\d{1,3}){3}$/.test(bare)) return `http://${t}`;
  if (TLD.test(bare) && !/^\d+(\.\d+)+$/.test(bare)) return `https://${t}`;
  return undefined;
}

export interface FindInput {
  query: string;
  tabs: FindTab[];
  pages: LibPage[];
  meta: MetaStore;
  groups: FindGroup[];
  /** "Saved" chip: search only saved pages. */
  savedOnly?: boolean;
  /** Prepared search fields by page id (kept between keystrokes). */
  cache?: Map<string, Prepared>;
}

/** Sections in the spec's order, empty ones left out. The first row is the one Enter takes. */
export function find(input: FindInput): FindSection[] {
  const q = input.query.trim();
  if (!q) return [];
  const live = input.pages.filter((p) => !p.archived);
  const saved = searchPages(live, input.meta, q, input.cache);
  if (input.savedOnly) {
    const rows = saved.slice(0, LIMITS.savedOnly).map((page): FindRow => ({ kind: "saved", page, note: input.meta[page.sid]?.note }));
    return rows.length ? [{ title: "Saved", rows }] : [];
  }

  // Open tabs, best match first; ties by most recently used.
  const tabHits = input.tabs
    .map((tab) => ({ tab, r: rankPrepared(prepare({ title: tab.title, custom: tab.custom, url: tab.url, group: tab.path.join(" / ") }), q) }))
    .filter((x) => x.r >= 0)
    .sort((a, b) => a.r - b.r || (b.tab.lastAccessed ?? 0) - (a.tab.lastAccessed ?? 0))
    .map((x) => x.tab);

  // A saved page that is already open shows only as its tab, and always does, so opening never duplicates it.
  const openByUrl = new Map<string, FindTab>();
  for (const t of input.tabs) if (!openByUrl.has(normalizeUrl(t.url))) openByUrl.set(normalizeUrl(t.url), t);
  const shown = new Set(tabHits.map((t) => t.id));
  const savedRows: FindRow[] = [];
  const extraTabs: FindTab[] = [];
  for (const page of saved) {
    const open = openByUrl.get(normalizeUrl(page.url));
    if (open) {
      if (!shown.has(open.id)) {
        shown.add(open.id);
        extraTabs.push(open);
      }
      continue;
    }
    if (savedRows.length < LIMITS.saved) savedRows.push({ kind: "saved", page, note: input.meta[page.sid]?.note });
  }
  const tabs = [...tabHits.slice(0, LIMITS.tabs), ...extraTabs.slice(0, LIMITS.saved)];

  const groups = input.groups
    .map((g) => ({ g, r: rankPrepared(prepare({ title: g.path[g.path.length - 1] ?? "", group: g.path.join(" / ") }), q) }))
    .filter((x) => x.r >= 0)
    .sort((a, b) => a.r - b.r || b.g.open - a.g.open || b.g.saved - a.g.saved)
    .slice(0, LIMITS.groups)
    .map((x): FindRow => ({ kind: "group", group: x.g }));

  const out: FindSection[] = [];
  const addr = asAddress(q);
  if (addr) out.push({ title: "Go to", rows: [{ kind: "go", url: addr }] });
  if (tabs.length) out.push({ title: "Open now", rows: tabs.map((tab): FindRow => ({ kind: "tab", tab })) });
  if (savedRows.length) out.push({ title: "Saved", rows: savedRows });
  if (groups.length) out.push({ title: "Groups", rows: groups });
  out.push({ title: "Web", rows: [{ kind: "web", text: q }] });
  return out;
}

/** Live groups and library folders as one list, merged by path. */
export function mergeGroups(
  live: { id: string; path: string[]; color: Color; open: number }[],
  folders: { id: string; path: string[]; color: Color; saved: number }[],
): FindGroup[] {
  const byKey = new Map<string, FindGroup>();
  const key = (p: string[]) => p.map(fold).join("\u0000");
  for (const f of folders) byKey.set(key(f.path), { path: f.path, color: f.color, open: 0, saved: f.saved, folderId: f.id });
  for (const g of live) {
    const k = key(g.path);
    const had = byKey.get(k);
    if (had) byKey.set(k, { ...had, color: g.color, open: had.open + g.open, liveId: had.liveId ?? g.id });
    else byKey.set(k, { path: g.path, color: g.color, open: g.open, saved: 0, liveId: g.id });
  }
  return [...byKey.values()];
}

/** "3 open · 6 saved". */
export function groupLine(g: FindGroup): string {
  return [g.open ? `${g.open} open` : "", g.saved ? `${g.saved} saved` : ""].filter(Boolean).join(" · ") || "Empty";
}

/** Every row in order, for arrow keys across sections. */
export function flatRows(sections: FindSection[]): FindRow[] {
  return sections.flatMap((s) => s.rows);
}
