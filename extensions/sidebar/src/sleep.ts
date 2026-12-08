// Tab sleep: tabs you haven't looked at for a while are unloaded
// (chrome.tabs.discard) to free memory. They stay in the sidebar and reload
// when you open them. Pure logic, tested in test/sleep.test.ts.

export const SLEEP_KEY = "strata.sleep";
export const SEEN_KEY = "strata.sleep.seen"; // storage.session: { [tabId]: ms when it was last in front }

export const SLEEP_CHOICES = [0, 15, 30, 60, 120, 240] as const; // minutes; 0 = off

export interface SleepPrefs {
  /** Minutes in the background before a tab sleeps; 0 turns sleep off. */
  after: number;
  keepPinned: boolean;
  /** Sites that never sleep (host names, "www." dropped). */
  never: string[];
}

export function normalizeSleep(raw: unknown): SleepPrefs {
  const r = (raw ?? {}) as Partial<SleepPrefs>;
  return {
    after: typeof r.after === "number" && r.after >= 0 ? r.after : 30,
    keepPinned: r.keepPinned !== false,
    never: Array.isArray(r.never) ? [...new Set(r.never.filter((x) => typeof x === "string" && x))].sort() : [],
  };
}

export function hostOf(url: string): string {
  try {
    const u = new URL(url);
    return /^https?:$/.test(u.protocol) ? u.hostname.replace(/^www\./, "") : "";
  } catch {
    return "";
  }
}

export function toggleNever(p: SleepPrefs, host: string): SleepPrefs {
  if (!host) return p;
  return normalizeSleep({ ...p, never: p.never.includes(host) ? p.never.filter((h) => h !== host) : [...p.never, host] });
}

export interface SleepTab {
  id: number;
  url: string;
  active?: boolean;
  pinned?: boolean;
  audible?: boolean;
  discarded?: boolean;
}

/** Can this tab be put to sleep at all (now, by hand)? */
export function canSleep(t: SleepTab, p: SleepPrefs): boolean {
  if (t.active || t.discarded || t.audible) return false;
  const host = hostOf(t.url);
  return !!host && !p.never.includes(host);
}

/** Tabs that have been in the background longer than the setting allows. */
export function dueForSleep(tabs: SleepTab[], seen: Record<string, number>, now: number, p: SleepPrefs): number[] {
  if (!p.after) return [];
  const limit = p.after * 60_000;
  return tabs
    .filter((t) => canSleep(t, p) && !(p.keepPinned && t.pinned))
    .filter((t) => {
      const at = seen[String(t.id)];
      return at !== undefined && now - at >= limit;
    })
    .map((t) => t.id);
}

/** Start the clock for tabs we haven't seen yet, and drop closed ones. */
export function trackSeen(seen: Record<string, number>, tabs: SleepTab[], now: number): Record<string, number> {
  const out: Record<string, number> = {};
  for (const t of tabs) out[String(t.id)] = t.active ? now : (seen[String(t.id)] ?? now);
  return out;
}

export function sleepLabel(min: number): string {
  if (!min) return "Off";
  return min < 60 ? `After ${min} min` : `After ${min / 60} h`;
}
