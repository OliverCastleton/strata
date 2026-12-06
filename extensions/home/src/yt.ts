// Pure logic for Strata's own YouTube homepage (tested in test/yt.test.ts).
// Videos come from YouTube's public per-channel feeds
// (https://www.youtube.com/feeds/videos.xml?channel_id=UC...): no account, no API key.

export interface Channel {
  id: string; // UC… channel id
  title: string;
}

export interface Video {
  id: string;
  title: string;
  channelId: string;
  channel: string;
  published: string; // ISO
  url: string;
  short: boolean;
  views?: number;
}

export const CHANNEL_ID = /^UC[\w-]{22}$/;

export function feedUrl(channelId: string): string {
  return `https://www.youtube.com/feeds/videos.xml?channel_id=${channelId}`;
}

/** What someone typed or pasted: a channel id, a /channel/ URL, or a handle to look up. */
export function parseChannelInput(raw: string): { id: string } | { handle: string } | { url: string } | { error: string } {
  const s = raw.trim();
  if (!s) return { error: "Paste a channel link or @handle." };
  if (CHANNEL_ID.test(s)) return { id: s };
  const m = s.match(/youtube\.com\/channel\/(UC[\w-]{22})/);
  if (m) return { id: m[1] };
  const h = s.match(/^@([\w.-]{3,30})$/) ?? s.match(/youtube\.com\/@([\w.-]{3,30})/);
  if (h) return { handle: h[1] };
  if (/youtube\.com\/(c|user)\/[\w.-]+/.test(s)) return { url: s.startsWith("http") ? s : `https://${s}` };
  return { error: "That doesn't look like a YouTube channel. Paste its link or @handle." };
}

/** The channel id and name from a channel page's HTML. */
export function channelFromPage(html: string): Channel | null {
  const id =
    html.match(/<link rel="canonical" href="https:\/\/www\.youtube\.com\/channel\/(UC[\w-]{22})"/)?.[1] ??
    html.match(/"externalId":"(UC[\w-]{22})"/)?.[1] ??
    html.match(/"channelId":"(UC[\w-]{22})"/)?.[1];
  if (!id) return null;
  const title = decodeEntities(html.match(/<meta property="og:title" content="([^"]*)"/)?.[1] ?? "") || id;
  return { id, title };
}

/** Channels from Google Takeout's subscriptions.csv (Channel Id,Channel Url,Channel Title). */
export function parseTakeoutCsv(csv: string): Channel[] {
  const out: Channel[] = [];
  for (const line of csv.split(/\r?\n/)) {
    const cells = splitCsv(line);
    if (cells.length < 1 || !CHANNEL_ID.test(cells[0]?.trim() ?? "")) continue;
    out.push({ id: cells[0].trim(), title: (cells[2] ?? cells[0]).trim() });
  }
  return out;
}

function splitCsv(line: string): string[] {
  const cells: string[] = [];
  let cur = "";
  let q = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (q) {
      if (c === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (c === '"') q = false;
      else cur += c;
    } else if (c === '"') q = true;
    else if (c === ",") {
      cells.push(cur);
      cur = "";
    } else cur += c;
  }
  cells.push(cur);
  return cells;
}

export function decodeEntities(s: string): string {
  return s
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

const tag = (xml: string, name: string) => {
  const m = xml.match(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`));
  return m ? decodeEntities(m[1].trim()) : "";
};

/** Videos in a channel feed (Atom). */
export function parseFeed(xml: string): { channel: Channel | null; videos: Video[] } {
  const head = xml.split("<entry>")[0];
  const channelId = tag(head, "yt:channelId");
  const channelTitle = tag(head.replace(/<author>[\s\S]*?<\/author>/, ""), "title") || tag(head, "name");
  const channel = channelId ? { id: channelId.startsWith("UC") ? channelId : `UC${channelId}`, title: channelTitle } : null;
  const videos: Video[] = [];
  for (const part of xml.split("<entry>").slice(1)) {
    const entry = part.split("</entry>")[0];
    const id = tag(entry, "yt:videoId");
    if (!id) continue;
    const url = entry.match(/<link rel="alternate" href="([^"]+)"/)?.[1] ?? `https://www.youtube.com/watch?v=${id}`;
    const views = entry.match(/<media:statistics views="(\d+)"/)?.[1];
    videos.push({
      id,
      title: tag(entry, "title"),
      channelId: tag(entry, "yt:channelId") || channel?.id || "",
      channel: tag(entry.match(/<author>[\s\S]*?<\/author>/)?.[0] ?? "", "name") || channel?.title || "",
      published: tag(entry, "published"),
      url: decodeEntities(url),
      short: /\/shorts\//.test(url),
      views: views ? Number(views) : undefined,
    });
  }
  return { channel, videos };
}

/** Newest first across channels, without duplicates, optionally without Shorts. */
export function latest(feeds: Video[][], opts: { hideShorts: boolean; limit?: number; channel?: string }): Video[] {
  const seen = new Set<string>();
  const all: Video[] = [];
  for (const v of feeds.flat()) {
    if (seen.has(v.id) || (opts.hideShorts && v.short) || (opts.channel && v.channelId !== opts.channel)) continue;
    seen.add(v.id);
    all.push(v);
  }
  all.sort((a, b) => Date.parse(b.published) - Date.parse(a.published));
  return all.slice(0, opts.limit ?? 60);
}

export function ago(iso: string, now: Date): string {
  const s = Math.max(0, (now.getTime() - Date.parse(iso)) / 1000);
  if (s < 3600) return `${Math.max(1, Math.floor(s / 60))} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  const d = Math.floor(s / 86400);
  if (d < 7) return d === 1 ? "yesterday" : `${d} days ago`;
  if (d < 35) return `${Math.floor(d / 7)} wk ago`;
  return new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short" });
}

export function views(n?: number): string {
  if (n === undefined) return "";
  if (n >= 1e6) return `${(n / 1e6).toFixed(n >= 1e7 ? 0 : 1)}M views`;
  if (n >= 1e3) return `${Math.round(n / 1e3)}K views`;
  return `${n} views`;
}

/** Is this the YouTube homepage (where Strata shows its own page instead)? */
export function isYouTubeHome(url: string): boolean {
  try {
    const u = new URL(url);
    return /^(www\.|m\.)?youtube\.com$/.test(u.hostname) && (u.pathname === "/" || u.pathname === "") && !u.search;
  } catch {
    return false;
  }
}

export function searchUrl(q: string): string | null {
  const s = q.trim();
  return s ? `https://www.youtube.com/results?search_query=${encodeURIComponent(s)}` : null;
}

// ------------------------------------------------------------- prefs + cache

export interface YtPrefs {
  channels: Channel[];
  hideShorts: boolean;
  /** Send youtube.com's homepage to this page. */
  replace: boolean;
  /** When the page was last opened (ms), for the "New" badge. */
  lastVisit: number;
}

export interface FeedCache {
  [channelId: string]: { at: number; videos: Video[]; error?: string };
}

export const YT_KEY = "strata.yt";
export const CACHE_KEY = "strata.yt.cache";
export const MAX_AGE_MS = 30 * 60 * 1000;

export function normalizeYt(raw: unknown): YtPrefs {
  const r = (raw ?? {}) as Partial<YtPrefs>;
  const channels = Array.isArray(r.channels)
    ? r.channels.filter((c): c is Channel => !!c && CHANNEL_ID.test(String((c as Channel).id)))
    : [];
  return {
    channels: addChannels([], channels),
    hideShorts: r.hideShorts !== false,
    replace: r.replace !== false,
    lastVisit: typeof r.lastVisit === "number" ? r.lastVisit : 0,
  };
}

/** Add channels, skipping ones already there, sorted by name. */
export function addChannels(have: Channel[], add: Channel[]): Channel[] {
  const byId = new Map(have.map((c) => [c.id, c]));
  for (const c of add) if (!byId.has(c.id)) byId.set(c.id, { id: c.id, title: c.title || c.id });
  return [...byId.values()].sort((a, b) => a.title.localeCompare(b.title, undefined, { sensitivity: "base" }));
}

/** Channels whose cached feed is missing or older than maxAge. */
export function stale(channels: Channel[], cache: FeedCache, now: number, maxAge = MAX_AGE_MS): Channel[] {
  return channels.filter((c) => {
    const e = cache[c.id];
    return !e || now - e.at > maxAge;
  });
}

/** Run `fn` over `items` with at most `n` at a time. */
export async function pool<T>(items: T[], n: number, fn: (item: T) => Promise<void>): Promise<void> {
  let i = 0;
  const worker = async () => {
    while (i < items.length) await fn(items[i++]);
  };
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, worker));
}
