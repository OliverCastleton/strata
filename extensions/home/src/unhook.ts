// Distraction-free YouTube: switches that hide parts of YouTube (recommended
// videos, end screens, comments, Shorts…). The content script puts the active
// switches on <html data-strata-hide="…">, and static/unhook.css hides by it.

export const UNHOOK_KEY = "strata.unhook";

export const OPTIONS = [
  { id: "related", label: "Recommended videos", hint: "The column of suggestions next to a video" },
  { id: "endscreen", label: "End screens", hint: "Suggested videos and cards over the end of a video" },
  { id: "autoplay", label: "Autoplay", hint: "Turns YouTube's autoplay off so the next video doesn't start by itself" },
  { id: "shorts", label: "Shorts", hint: "Shorts shelves, tabs and links everywhere" },
  { id: "shortsToWatch", label: "Open Shorts as normal videos", hint: "A Shorts link opens in the normal player" },
  { id: "searchExtras", label: "Extras in search results", hint: "\"People also watched\", \"For you\" and similar shelves" },
  { id: "comments", label: "Comments", hint: "" },
  { id: "chat", label: "Live chat", hint: "" },
  { id: "guide", label: "Left sidebar", hint: "YouTube's menu of Home, Explore, Trending and so on" },
  { id: "notifications", label: "Notifications bell", hint: "" },
  { id: "description", label: "Video description", hint: "The description box under a video" },
] as const;

export type OptionId = (typeof OPTIONS)[number]["id"];

export interface Unhook {
  on: boolean;
  hide: Record<OptionId, boolean>;
}

const DEFAULTS: Record<OptionId, boolean> = {
  related: true,
  endscreen: true,
  autoplay: true,
  shorts: true,
  shortsToWatch: true,
  searchExtras: true,
  comments: false,
  chat: false,
  guide: false,
  notifications: false,
  description: false,
};

export function normalizeUnhook(raw: unknown): Unhook {
  const r = (raw ?? {}) as Partial<Unhook>;
  const hide = { ...DEFAULTS };
  for (const o of OPTIONS) if (typeof r.hide?.[o.id] === "boolean") hide[o.id] = r.hide[o.id];
  return { on: r.on !== false, hide };
}

/** The value for <html data-strata-hide>, or "" when switched off. */
export function hideTokens(u: Unhook): string {
  return u.on ? OPTIONS.filter((o) => u.hide[o.id]).map((o) => o.id).join(" ") : "";
}

/** /shorts/ID → the normal watch page, when that switch is on. */
export function shortsRedirect(url: string, u: Unhook): string | null {
  if (!u.on || !u.hide.shortsToWatch) return null;
  const m = url.match(/^https:\/\/(www\.|m\.)?youtube\.com\/shorts\/([\w-]{11})/);
  return m ? `https://${m[1] ?? ""}youtube.com/watch?v=${m[2]}` : null;
}
