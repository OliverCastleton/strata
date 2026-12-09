// The DuckDuckGo skin (design/spec/06): pure rules shared by the content script, the worker and the tests.
// Settings, site rules, library matching on a results page, and DuckDuckGo's own documented settings
// parameters (https://duckduckgo.com/duckduckgo-help-pages/settings/params, read 9 Dec 2026).

import { normalizeUrl, type MetaStore } from "./library";
import { fold, prepare, rankPrepared, type LibPage, type Prepared } from "./libview";
import type { SerpPalette } from "./serp-palette";

export const SERP_KEY = "strata.serp";
/** Content script -> worker: match a results page against the library. */
export const SERP_MATCH = "strata.serp.match";
/** Content script -> worker: switch to an open tab. */
export const SERP_SWITCH = "strata.serp.switch";
/** Content script -> worker: the page's colour scheme, for "follow the system" skins. */
export const SERP_SCHEME = "strata.serp.scheme";

export type RuleMode = "higher" | "lower" | "hide";
export interface SiteRule {
  host: string;
  mode: RuleMode;
}

export interface SerpPrefs {
  /** "Use DuckDuckGo's look": everything off. */
  off: boolean;
  layout: "list" | "cards";
  density: "airy" | "compact";
  width: "column" | "wide";
  fullUrls: boolean;
  icons: boolean;
  library: boolean;
  /** Through DuckDuckGo's own k1 setting only; never hidden with CSS. */
  ads: boolean;
  rules: SiteRule[];
}

export const DEFAULT_SERP: SerpPrefs = {
  off: false, layout: "list", density: "airy", width: "column", fullUrls: false, icons: true, library: true, ads: true, rules: [],
};

export function normalizeSerp(raw: unknown): SerpPrefs {
  const r = (raw ?? {}) as Partial<SerpPrefs>;
  const pick = <T extends string>(v: unknown, ok: readonly T[], d: T): T => (ok.includes(v as T) ? (v as T) : d);
  const bool = (v: unknown, d: boolean) => (typeof v === "boolean" ? v : d);
  const rules = Array.isArray(r.rules)
    ? r.rules
        .filter((x): x is SiteRule => !!x && typeof x.host === "string" && ["higher", "lower", "hide"].includes(x.mode))
        .map((x) => ({ host: cleanHost(x.host), mode: x.mode }))
        .filter((x) => x.host)
    : [];
  return {
    off: bool(r.off, false),
    layout: pick(r.layout, ["list", "cards"] as const, "list"),
    density: pick(r.density, ["airy", "compact"] as const, "airy"),
    width: pick(r.width, ["column", "wide"] as const, "column"),
    fullUrls: bool(r.fullUrls, false),
    icons: bool(r.icons, true),
    library: bool(r.library, true),
    ads: bool(r.ads, true),
    rules,
  };
}

export function cleanHost(h: string): string {
  return h.trim().toLowerCase().replace(/^\*\./, "").replace(/^www\./, "").replace(/\.$/, "");
}

export function hostOf(url: string): string {
  try {
    return cleanHost(new URL(url).hostname);
  } catch {
    return "";
  }
}

/** The rule for a host: same host or a subdomain of it; the most specific rule wins. */
export function ruleFor(host: string, rules: SiteRule[]): SiteRule | undefined {
  const h = cleanHost(host);
  let best: SiteRule | undefined;
  for (const r of rules) {
    if (h === r.host || h.endsWith(`.${r.host}`)) if (!best || r.host.length > best.host.length) best = r;
  }
  return best;
}

/** Add, change or (choosing the same mode again) remove a site rule. */
export function toggleRule(rules: SiteRule[], host: string, mode: RuleMode): SiteRule[] {
  const h = cleanHost(host);
  const had = rules.find((r) => r.host === h);
  const rest = rules.filter((r) => r.host !== h);
  return had?.mode === mode ? rest : [...rest, { host: h, mode }];
}

/**
 * Order of organic results after site rules: higher ones first, lower ones last, hidden ones left out
 * (listed separately). Order is otherwise kept.
 */
export function arrange(hosts: string[], rules: SiteRule[]): { order: number[]; hidden: number[]; higher: number[] } {
  const top: number[] = [], mid: number[] = [], low: number[] = [], hidden: number[] = [];
  hosts.forEach((h, i) => {
    const r = ruleFor(h, rules);
    if (r?.mode === "hide") hidden.push(i);
    else if (r?.mode === "higher") top.push(i);
    else if (r?.mode === "lower") low.push(i);
    else mid.push(i);
  });
  return { order: [...top, ...mid, ...low], hidden, higher: top };
}

/** Hidden counts per rule, for the "Your site rules" box. */
export function ruleCounts(hosts: string[], rules: SiteRule[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const h of hosts) {
    const r = ruleFor(h, rules);
    if (r) out.set(r.host, (out.get(r.host) ?? 0) + 1);
  }
  return out;
}

// ---------------------------------------------------------------- library on the results page

const STOP = new Set(
  ("a an and are as at be by for from how i in is it of on or the to what when where who why with vs " +
    "di da del della e il la le lo per un una che come")
    .split(" "),
);

export function queryWords(q: string): string[] {
  return [...new Set(fold(q).split(/[^\p{L}\p{N}]+/u).filter((w) => w && !STOP.has(w)))];
}

/**
 * Saved pages for the "From your library" box: at least 2 query words must match (1 if the query has one
 * word), ranked as in the finder. Archived pages are left out.
 */
export function libraryHits(query: string, pages: LibPage[], meta: MetaStore, max = 3, cache?: Map<string, Prepared>): LibPage[] {
  const words = queryWords(query);
  if (!words.length) return [];
  const need = words.length === 1 ? 1 : 2;
  const hits: { p: LibPage; n: number; r: number; o: number }[] = [];
  for (const p of pages) {
    if (p.archived) continue;
    let prep = cache?.get(p.id);
    if (!prep) {
      prep = prepare({ title: p.title, note: meta[p.sid]?.note, url: p.url, group: p.path.join(" / ") });
      cache?.set(p.id, prep);
    }
    const n = words.filter((w) => prep!.all.includes(w)).length;
    if (n < need) continue;
    const r = rankPrepared(prep, words.join(" "));
    hits.push({ p, n, r: r < 0 ? 7 : r, o: meta[p.sid]?.lastOpenedAt ?? p.dateLastUsed ?? 0 });
  }
  hits.sort((a, b) => b.n - a.n || a.r - b.r || b.o - a.o);
  return hits.slice(0, max).map((x) => x.p);
}

/** "Saved in <group>" for result addresses that are already in the library (not archived). */
export function savedMarks(urls: string[], pages: LibPage[]): Record<string, string> {
  const by = new Map<string, LibPage>();
  for (const p of pages) if (!p.archived) by.set(normalizeUrl(p.url), p);
  const out: Record<string, string> = {};
  for (const u of urls) {
    const p = by.get(normalizeUrl(u));
    if (p) out[u] = p.path.length ? p.path[p.path.length - 1] : "Unsorted";
  }
  return out;
}

// ---------------------------------------------------------------- DuckDuckGo's own settings (layer 1)

const hex = (c: string | undefined) => (c && /^#[0-9a-f]{6}$/i.test(c) ? c.slice(1) : undefined);

/**
 * URL parameters from DuckDuckGo's documented settings page: theme and colours from the skin, width, full
 * addresses, favicons and ads. Layer 1 keeps working even when our stylesheet can't find the results.
 */
export function ddgParams(prefs: SerpPrefs, palette: SerpPalette | null, theme: "dark" | "light" | null): Record<string, string> {
  const p: Record<string, string> = {
    kaf: prefs.fullUrls ? "1" : "-1",
    kf: prefs.icons ? "1" : "-1",
    kw: prefs.width === "wide" ? "w" : "n",
    k1: prefs.ads ? "1" : "-1",
  };
  if (palette && theme) {
    p.kae = theme === "dark" ? "d" : "-1";
    const set = (k: string, v: string | undefined) => {
      if (v) p[k] = v;
    };
    set("k7", hex(palette.page));
    set("k8", hex(palette["text-2"]));
    set("k9", hex(palette.text));
    set("kx", hex(palette["text-3"]));
    set("kaa", hex(palette["text-3"]));
    set("kj", hex(palette.page));
  }
  return p;
}
