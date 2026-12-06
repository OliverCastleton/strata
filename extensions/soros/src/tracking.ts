// Site time tracking, ported from Soros' browser-extension/background.js.
// Only the site (youtube.com) leaves the browser: never the address, the page
// title or anything in the page. Nothing is recorded while the browser isn't
// the window in front, while you're away, on browser pages or in private windows.

export const MIN_S = 2;
export const GAP_S = 90;
export const IDLE_S = 300;

export interface Stretch {
  domain: string;
  /** Seconds since the epoch. */
  start: number;
  end: number;
}

export interface TrackState {
  open: Stretch | null;
  /** Stretches not yet accepted by Soros. */
  queue: Stretch[];
}

/** "https://www.youtube.com/watch?v=1" -> "youtube.com"; null for browser pages and files. */
export function siteOf(url: string | undefined | null): string | null {
  try {
    const u = new URL(url ?? "");
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    return u.hostname.replace(/^www\./, "").replace(/^m\./, "") || null;
  } catch {
    return null;
  }
}

export function browserName(ua: string, brands?: { brand: string }[] | null): string {
  if (/firefox/i.test(ua)) return "firefox";
  const b = (brands ?? []).map((x) => x.brand);
  if (b.includes("Microsoft Edge")) return "msedge";
  if (b.includes("Brave")) return "brave";
  if (b.includes("Google Chrome")) return "chrome";
  return "chromium";
}

/**
 * One step of bookkeeping: the state after seeing `site` (null = nothing to
 * record) at `now` (seconds). `lastInput` (seconds) is given once you're found
 * away: the open stretch then ends there, since the browser only says "idle"
 * after IDLE_S without input.
 */
export function step(state: TrackState, site: string | null, now: number, lastInput?: number): TrackState {
  const s: TrackState = { open: state.open ? { ...state.open } : null, queue: [...(state.queue ?? [])] };
  if (s.open && lastInput != null) {
    s.open.end = Math.max(s.open.start, Math.min(s.open.end, lastInput));
    if (s.open.end - s.open.start >= MIN_S) s.queue.push(s.open);
    s.open = null;
  }
  if (s.open) {
    const fresh = now - s.open.end <= GAP_S;
    if (site && site === s.open.domain && fresh) {
      s.open.end = now;
      return s;
    }
    if (fresh) s.open.end = now;
    if (s.open.end - s.open.start >= MIN_S) s.queue.push(s.open);
    s.open = null;
  }
  if (site) s.open = { domain: site, start: now, end: now };
  if (s.queue.length > 20000) s.queue = s.queue.slice(-15000);
  return s;
}

/** What to send: waiting stretches plus the one still open (Soros keeps the longest copy, so resending is harmless). */
export function batch(state: TrackState): { spans: Stretch[]; n: number } {
  const spans = state.queue.slice(0, 2000);
  const n = spans.length;
  if (state.open && state.open.end - state.open.start >= MIN_S) spans.push(state.open);
  return { spans, n };
}

/** Which server addresses are allowed: https, or http only for this computer. */
export function checkServer(input: string): { ok: true; server: string } | { ok: false; error: string } {
  const server = String(input || "").trim().replace(/\/+$/, "");
  let u: URL;
  try {
    u = new URL(server);
  } catch {
    return { ok: false, error: "That address isn't valid." };
  }
  const local = u.hostname === "localhost" || u.hostname === "127.0.0.1";
  if (u.protocol === "https:" || (u.protocol === "http:" && local)) return { ok: true, server };
  return { ok: false, error: "The address must start with https:// (http:// is only allowed for localhost)." };
}
