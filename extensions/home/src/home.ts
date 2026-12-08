// Pure logic for the new tab page (tested in test/home.test.ts).

export const ENGINES = {
  duckduckgo: { name: "DuckDuckGo", url: "https://duckduckgo.com/?q=%s" },
  startpage: { name: "Startpage", url: "https://www.startpage.com/do/search?q=%s" },
  brave: { name: "Brave Search", url: "https://search.brave.com/search?q=%s" },
  kagi: { name: "Kagi", url: "https://kagi.com/search?q=%s" },
} as const;
export type EngineId = keyof typeof ENGINES;

export interface HomePrefs {
  engine: EngineId;
  /** Top-site URLs hidden from the tiles. */
  hidden: string[];
  clock24: boolean;
}

export const DEFAULT_HOME: HomePrefs = { engine: "duckduckgo", hidden: [], clock24: true };

export function normalizeHome(raw: unknown): HomePrefs {
  const r = (raw ?? {}) as Partial<HomePrefs>;
  return {
    engine: r.engine && r.engine in ENGINES ? r.engine : DEFAULT_HOME.engine,
    hidden: Array.isArray(r.hidden) ? r.hidden.filter((x): x is string => typeof x === "string").slice(0, 200) : [],
    clock24: typeof r.clock24 === "boolean" ? r.clock24 : DEFAULT_HOME.clock24,
  };
}

/**
 * Where the search box should go: an address if it looks like one
 * (has a scheme, or is a bare host like "github.com/foo" or "localhost:3000"),
 * otherwise a search with the chosen engine. Never null for non-empty input.
 */
export function destination(input: string, engine: EngineId): string | null {
  const q = input.trim();
  if (!q) return null;
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(q) || /^(about|chrome|view-source):/i.test(q)) return q;
  if (!/\s/.test(q)) {
    const host = q.split(/[/?#]/)[0];
    const isHost =
      /^localhost(:\d+)?$/i.test(host) ||
      /^(\d{1,3}\.){3}\d{1,3}(:\d+)?$/.test(host) ||
      /^([a-z0-9-]+\.)+[a-z]{2,}(:\d+)?$/i.test(host);
    if (isHost) return (/^(localhost|\d)/i.test(host) ? "http://" : "https://") + q;
  }
  return ENGINES[engine].url.replace("%s", encodeURIComponent(q));
}

export interface Site {
  url: string;
  title: string;
}

/** Up to `n` top sites, skipping hidden ones and duplicates by host. */
export function tiles(sites: Site[], hidden: string[], n = 8): Site[] {
  const out: Site[] = [];
  const hosts = new Set<string>();
  for (const s of sites) {
    if (hidden.includes(s.url)) continue;
    let host = s.url;
    try {
      host = new URL(s.url).host;
    } catch {
      continue;
    }
    if (hosts.has(host)) continue;
    hosts.add(host);
    out.push(s);
    if (out.length >= n) break;
  }
  return out;
}

/** Short label for a tile: the title's first part, or the host without "www.". */
export function tileLabel(s: Site): string {
  const t = s.title.split(/\s[|\-–—·:]\s/)[0].trim();
  if (t && t.length <= 24) return t;
  try {
    return new URL(s.url).host.replace(/^www\./, "");
  } catch {
    return t || s.url;
  }
}

export function clockText(d: Date, h24: boolean): string {
  let h = d.getHours();
  if (!h24) h = h % 12 || 12;
  return `${h24 ? String(h).padStart(2, "0") : h}:${String(d.getMinutes()).padStart(2, "0")}`;
}
