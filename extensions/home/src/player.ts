// The listen bar: a queue of videos played in a real YouTube tab (so plays
// count in your watch history and YouTube's own player is used), controlled
// from Strata's YouTube page. Shared message and state shapes.

export interface QueueItem {
  id: string;
  title: string;
  channel: string;
}

export interface Queue {
  items: QueueItem[];
  index: number;
  /** A YouTube playlist id: YouTube itself moves through it (Watch later, your playlists). */
  list?: string;
  tabId?: number;
}

export interface NowPlaying {
  videoId: string;
  title: string;
  channel: string;
  current: number;
  duration: number;
  paused: boolean;
  index: number;
  total: number;
}

export type Action = "toggle" | "next" | "prev" | "seek";

export type ToBackground =
  | { type: "listen"; items: QueueItem[]; index: number; list?: string }
  | { type: "control"; action: Action; value?: number }
  | { type: "show" }
  | { type: "stop" }
  // from the content script in the player tab
  | { type: "status"; now: Omit<NowPlaying, "index" | "total"> }
  | { type: "ended"; videoId: string };

export type ToPlayer = { type: "player"; action: Action; value?: number };

export const NOW_KEY = "strata.yt.now"; // storage.session: NowPlaying | null
export const QUEUE_KEY = "strata.yt.queue"; // storage.session: Queue | null

export function watchUrl(q: Queue): string {
  const it = q.items[q.index];
  const base = `https://www.youtube.com/watch?v=${it.id}`;
  return q.list ? `${base}&list=${encodeURIComponent(q.list)}&index=${q.index + 1}` : base;
}

/** The queue after next/prev, or null at either end. */
export function step(q: Queue, by: 1 | -1): Queue | null {
  const index = q.index + by;
  if (index < 0 || index >= q.items.length) return null;
  return { ...q, index };
}

/** Where the queue is when YouTube moved by itself (inside a playlist). */
export function follow(q: Queue, videoId: string): Queue {
  const index = q.items.findIndex((i) => i.id === videoId);
  return index < 0 || index === q.index ? q : { ...q, index };
}

export function clock(s: number): string {
  if (!isFinite(s) || s < 0) return "0:00";
  const t = Math.floor(s);
  const hh = Math.floor(t / 3600);
  const mm = Math.floor((t % 3600) / 60);
  const ss = String(t % 60).padStart(2, "0");
  return hh ? `${hh}:${String(mm).padStart(2, "0")}:${ss}` : `${mm}:${ss}`;
}
