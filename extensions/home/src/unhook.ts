// Distraction-free YouTube. Suggested videos (next to a video, end screens,
// the pause screen, autoplay, YouTube's own home feed) are always hidden; the
// only way to see them is "Show suggestions for 1 hour" on YouTube's original
// homepage or in the popup, and they hide again by themselves. The other
// switches (comments, Shorts…) are ordinary on/off settings.
// The content script puts the active parts on <html data-strata-hide="…">,
// and static/unhook.css hides by it.

export const UNHOOK_KEY = "strata.unhook";
export const SHOW_FOR_MIN = [15, 60] as const;

export const OPTIONS = [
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
  hide: Record<OptionId, boolean>;
  /** Suggestions are shown until this time (ms); 0 or past means hidden. */
  suggestionsUntil: number;
}

const DEFAULTS: Record<OptionId, boolean> = {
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
  return { hide, suggestionsUntil: typeof r.suggestionsUntil === "number" ? r.suggestionsUntil : 0 };
}

export function suggestionsShown(u: Unhook, now: number): boolean {
  return u.suggestionsUntil > now;
}

/** Show suggestions for a while (capped at 2 hours), or hide them now (0). */
export function showSuggestions(u: Unhook, minutes: number, now: number): Unhook {
  return { ...u, suggestionsUntil: minutes > 0 ? now + Math.min(minutes, 120) * 60_000 : 0 };
}

/** The value for <html data-strata-hide>. */
export function hideTokens(u: Unhook, now: number): string {
  const t: string[] = suggestionsShown(u, now) ? [] : ["suggestions"];
  for (const o of OPTIONS) if (u.hide[o.id]) t.push(o.id);
  return t.join(" ");
}

/** /shorts/ID → the normal watch page, when that switch is on. */
export function shortsRedirect(url: string, u: Unhook): string | null {
  if (!u.hide.shortsToWatch) return null;
  const m = url.match(/^https:\/\/(www\.|m\.)?youtube\.com\/shorts\/([\w-]{11})/);
  return m ? `https://${m[1] ?? ""}youtube.com/watch?v=${m[2]}` : null;
}

export function untilText(until: number): string {
  return new Date(until).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
}
