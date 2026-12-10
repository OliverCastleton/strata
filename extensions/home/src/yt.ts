// Pure logic for Strata's own YouTube homepage (tested in test/yt.test.ts).
// Videos come from YouTube's public per-channel feeds
// (https://www.youtube.com/feeds/videos.xml?channel_id=UC...): no account, no API key.

export interface Channel {
  id: string; // UC… channel id
  title: string;
  /** Category id; missing means not sorted yet. */
  category?: string;
}

export interface Category {
  id: string;
  name: string;
}

/** Tech is digital; Engineering is electronic and mechanical. */
export const DEFAULT_CATEGORIES: Category[] = [
  { id: "tech", name: "Tech" },
  { id: "engineering", name: "Engineering" },
  { id: "startups", name: "Startups" },
  { id: "training", name: "Training" },
  { id: "f1", name: "Formula 1" },
  { id: "travel", name: "Travel" },
  { id: "vlogs", name: "Vlogs" },
];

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
  categories: Category[];
  hideShorts: boolean;
  /** Send youtube.com's homepage to this page. */
  replace: boolean;
  /** Keep YouTube playing when its tab is hidden or the window is minimised. */
  background: boolean;
  /** Colour youtube.com with the Strata skin. */
  skin: boolean;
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
  const categories: Category[] = [];
  for (const c of Array.isArray(r.categories) ? r.categories : DEFAULT_CATEGORIES) {
    if (c && typeof c.id === "string" && typeof c.name === "string" && c.name.trim() && !categories.some((x) => x.id === c.id))
      categories.push({ id: c.id, name: c.name.trim() });
  }
  const known = new Set(categories.map((c) => c.id));
  const channels = (Array.isArray(r.channels) ? r.channels : [])
    .filter((c): c is Channel => !!c && CHANNEL_ID.test(String((c as Channel).id)))
    .map((c) => (c.category && known.has(c.category) ? c : { id: c.id, title: c.title }));
  return {
    channels: addChannels([], channels),
    categories,
    hideShorts: r.hideShorts !== false,
    replace: r.replace !== false,
    background: r.background !== false,
    skin: r.skin !== false,
    lastVisit: typeof r.lastVisit === "number" ? r.lastVisit : 0,
  };
}

/** Add channels, skipping ones already there, sorted by name. */
export function addChannels(have: Channel[], add: Channel[]): Channel[] {
  const byId = new Map(have.map((c) => [c.id, c]));
  for (const c of add) if (!byId.has(c.id)) byId.set(c.id, { ...c, title: c.title || c.id });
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

// ------------------------------------------------------------- categories

export const ALL = "all";
export const UNSORTED = "unsorted";

/** Channels in a category, or every channel (ALL), or the ones not sorted yet (UNSORTED). */
export function channelsIn(channels: Channel[], cat: string): Channel[] {
  if (cat === ALL) return channels;
  if (cat === UNSORTED) return channels.filter((c) => !c.category);
  return channels.filter((c) => c.category === cat);
}

export function setCategory(channels: Channel[], channelId: string, cat: string | undefined): Channel[] {
  return channels.map((c) => {
    if (c.id !== channelId) return c;
    const { category: _old, ...rest } = c;
    return cat ? { ...rest, category: cat } : rest;
  });
}

function slug(name: string): string {
  return (
    name
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "") || "category"
  );
}

/** Add a category; returns the list unchanged when the name is empty or already used. */
export function addCategory(cats: Category[], name: string): Category[] {
  const n = name.trim();
  if (!n || cats.some((c) => c.name.toLowerCase() === n.toLowerCase())) return cats;
  let id = slug(n);
  for (let i = 2; cats.some((c) => c.id === id) || id === ALL || id === UNSORTED; i++) id = `${slug(n)}-${i}`;
  return [...cats, { id, name: n }];
}

export function renameCategory(cats: Category[], id: string, name: string): Category[] {
  const n = name.trim();
  if (!n || cats.some((c) => c.id !== id && c.name.toLowerCase() === n.toLowerCase())) return cats;
  return cats.map((c) => (c.id === id ? { ...c, name: n } : c));
}

/** Remove a category; its channels go back to unsorted. */
export function removeCategory(p: YtPrefs, id: string): YtPrefs {
  return {
    ...p,
    categories: p.categories.filter((c) => c.id !== id),
    channels: p.channels.map((c) => (c.category === id ? { id: c.id, title: c.title } : c)),
  };
}

/** Move a category one place up (-1) or down (+1). */
export function moveCategory(cats: Category[], id: string, by: -1 | 1): Category[] {
  const i = cats.findIndex((c) => c.id === id);
  const j = i + by;
  if (i < 0 || j < 0 || j >= cats.length) return cats;
  const out = [...cats];
  [out[i], out[j]] = [out[j], out[i]];
  return out;
}

export type Route =
  | { view: "home" }
  | { view: "cat"; cat: string }
  | { view: "sort" }
  | { view: "account"; page: "history" | "wl" | "playlists" }
  | { view: "playlist"; list: string };

export function parseRoute(hash: string): Route {
  const a = hash.match(/^#you=(history|wl|playlists)$/);
  if (a) return { view: "account", page: a[1] as "history" | "wl" | "playlists" };
  const p = hash.match(/^#list=([\w-]+)$/);
  if (p) return p[1] === "WL" ? { view: "account", page: "wl" } : { view: "playlist", list: p[1] };
  const m = hash.match(/^#c=([\w-]+)$/);
  if (!m) return { view: "home" };
  return m[1] === UNSORTED ? { view: "sort" } : { view: "cat", cat: m[1] };
}

// ------------------------------------------------------------- your account
// Watch history and Watch later aren't in YouTube's official API any more, so
// these read the ytInitialData JSON from the pages you're signed in to
// (/feed/history, /playlist?list=…, /feed/playlists). YouTube changes these
// shapes now and then, so the walk below looks for several renderer kinds.

export interface Item {
  id: string;
  title: string;
  channel: string;
  url: string;
  /** Short facts such as "12:04" or "1.2M views". */
  meta: string[];
  short: boolean;
}

export interface PlaylistInfo {
  id: string;
  title: string;
  count: string;
  thumb: string;
}

export function initialData(html: string): unknown | null {
  const m = html.match(/(?:var ytInitialData|window\["ytInitialData"\])\s*=\s*/);
  if (!m || m.index === undefined) return null;
  const start = m.index + m[0].length;
  // Find the end of the JSON object by matching braces outside strings.
  let depth = 0;
  let inStr = false;
  for (let i = start; i < html.length; i++) {
    const c = html[i];
    if (inStr) {
      if (c === "\\") i++;
      else if (c === '"') inStr = false;
    } else if (c === '"') inStr = true;
    else if (c === "{") depth++;
    else if (c === "}" && --depth === 0) {
      try {
        return JSON.parse(html.slice(start, i + 1));
      } catch {
        return null;
      }
    }
  }
  return null;
}

/** Is the page served to a signed-out visitor? */
export function signedOut(html: string): boolean {
  return /"LOGGED_IN":false/.test(html) || /"loggedIn":false/.test(html);
}

type J = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const text = (t: J | undefined): string =>
  !t ? "" : typeof t === "string" ? t : t.simpleText ?? t.content ?? (Array.isArray(t.runs) ? t.runs.map((r: J) => r.text).join("") : "");

function walk(node: unknown, visit: (key: string, value: J) => boolean | void): void {
  const stack: unknown[] = [node];
  while (stack.length) {
    const n = stack.pop();
    if (Array.isArray(n)) {
      for (let i = n.length - 1; i >= 0; i--) stack.push(n[i]);
    } else if (n && typeof n === "object") {
      for (const [k, v] of Object.entries(n as J)) {
        if (v && typeof v === "object" && !Array.isArray(v) && visit(k, v as J) === true) continue; // handled; don't descend
        stack.push(v);
      }
    }
  }
}

function lockupMeta(v: J): { channel: string; meta: string[] } {
  const rows: J[] = v.metadata?.lockupMetadataViewModel?.metadata?.contentMetadataViewModel?.metadataRows ?? [];
  const parts = rows.flatMap((r) => (r.metadataParts ?? []).map((p: J) => text(p.text)).filter(Boolean));
  return { channel: parts[0] ?? "", meta: parts.slice(1) };
}

function lockupBadge(v: J): string {
  let badge = "";
  walk(v.contentImage, (k, val) => {
    if (k === "thumbnailBadgeViewModel" && !badge) badge = text(val.text);
  });
  return badge;
}

/** Videos on a history, playlist or feed page, in page order, without duplicates. */
export function items(data: unknown): Item[] {
  const out: Item[] = [];
  const seen = new Set<string>();
  const push = (it: Item) => {
    if (!it.id || seen.has(it.id)) return;
    seen.add(it.id);
    out.push(it);
  };
  walk(data, (k, v) => {
    if (["videoRenderer", "playlistVideoRenderer", "compactVideoRenderer", "gridVideoRenderer", "playlistPanelVideoRenderer"].includes(k) && v.videoId) {
      push({
        id: v.videoId,
        title: text(v.title),
        channel: text(v.shortBylineText ?? v.ownerText ?? v.longBylineText),
        url: `https://www.youtube.com/watch?v=${v.videoId}`,
        meta: [text(v.lengthText), text(v.viewCountText ?? v.shortViewCountText), text(v.publishedTimeText)].filter(Boolean),
        short: false,
      });
      return true;
    }
    if (k === "reelItemRenderer" && v.videoId) {
      push({ id: v.videoId, title: text(v.headline), channel: "", url: `https://www.youtube.com/shorts/${v.videoId}`, meta: [text(v.viewCountText)].filter(Boolean), short: true });
      return true;
    }
    if (k === "shortsLockupViewModel") {
      const id = v.onTap?.innertubeCommand?.reelWatchEndpoint?.videoId ?? String(v.entityId ?? "").replace(/^shorts-shelf-item-/, "");
      if (id) push({ id, title: text(v.overlayMetadata?.primaryText), channel: "", url: `https://www.youtube.com/shorts/${id}`, meta: [text(v.overlayMetadata?.secondaryText)].filter(Boolean), short: true });
      return true;
    }
    if (k === "lockupViewModel" && v.contentType === "LOCKUP_CONTENT_TYPE_VIDEO" && v.contentId) {
      const { channel, meta } = lockupMeta(v);
      const badge = lockupBadge(v);
      push({
        id: v.contentId,
        title: text(v.metadata?.lockupMetadataViewModel?.title),
        channel,
        url: `https://www.youtube.com/watch?v=${v.contentId}`,
        meta: [badge, ...meta].filter(Boolean),
        short: false,
      });
      return true;
    }
  });
  return out.filter((i) => i.title);
}

/** Your playlists on /feed/playlists (Watch later and Liked videos included). */
export function playlists(data: unknown): PlaylistInfo[] {
  const out: PlaylistInfo[] = [];
  const seen = new Set<string>();
  const push = (p: PlaylistInfo) => {
    if (!p.id || !p.title || seen.has(p.id)) return;
    seen.add(p.id);
    out.push(p);
  };
  walk(data, (k, v) => {
    if ((k === "gridPlaylistRenderer" || k === "playlistRenderer") && v.playlistId) {
      push({
        id: v.playlistId,
        title: text(v.title),
        count: text(v.videoCountShortText ?? v.videoCountText) || (v.videoCount ? `${v.videoCount} videos` : ""),
        thumb: v.thumbnail?.thumbnails?.at?.(-1)?.url ?? v.thumbnails?.[0]?.thumbnails?.at?.(-1)?.url ?? "",
      });
      return true;
    }
    if (k === "lockupViewModel" && v.contentType === "LOCKUP_CONTENT_TYPE_PLAYLIST" && v.contentId) {
      let thumb = "";
      walk(v.contentImage, (kk, vv) => {
        if (kk === "thumbnailViewModel" && !thumb) thumb = vv.image?.sources?.at?.(-1)?.url ?? "";
      });
      push({ id: v.contentId, title: text(v.metadata?.lockupMetadataViewModel?.title), count: lockupBadge(v), thumb });
      return true;
    }
  });
  return out;
}

export const ACCOUNT_PAGES = {
  history: { title: "History", url: "https://www.youtube.com/feed/history" },
  wl: { title: "Watch later", url: "https://www.youtube.com/playlist?list=WL" },
  playlists: { title: "Playlists", url: "https://www.youtube.com/feed/playlists" },
} as const;
export type AccountPage = keyof typeof ACCOUNT_PAGES;

export const playlistUrl = (id: string) => `https://www.youtube.com/playlist?list=${encodeURIComponent(id)}`;
