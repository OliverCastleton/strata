// Deciding whether a site may be shown, from Soros' /apps/time/policy.
// A port of the Android Time app's Engine (verdict, limit windows, decide), for
// sites only. Pure functions: no chrome.* calls.

import type { Stretch } from "./tracking";

export interface Current {
  slug: string;
  name: string;
  icon?: string | null;
  kind?: string;
  since: string;
  until?: string | null;
  block?: boolean;
}

export interface Rule {
  activity: string | null;
  match: "title" | "domain" | "app" | "category";
  pattern: string;
  verdict: string;
}

export interface Limit {
  id: number;
  match: "category" | "app" | "domain";
  target: string;
  minutes: number;
  mode: "nudge" | "block";
  days: number[];
  activity: string | null;
  name: string;
  from_time?: string | null;
  until_time?: string | null;
  used_minutes?: number;
}

export interface Activity {
  slug: string;
  name: string;
  icon?: string | null;
  kind?: string;
}

export interface Policy {
  current: Current | null;
  activities: Activity[];
  verdicts: Record<string, Record<string, string>>;
  rules: Rule[];
  categories: Record<string, string>;
  names: Record<string, string>;
  limits: Limit[];
  overrides: { limit_id: number; until: string }[];
  settings?: { nudge_after_s?: number };
}

const domainHit = (domain: string, pattern: string) => domain === pattern || domain.endsWith("." + pattern);

/** A site's category: its own entry, else a parent domain's (m.youtube.com -> youtube.com), else "other". */
export function category(p: Policy, domain: string): string {
  const parts = domain.split(".");
  for (let i = 0; i < parts.length - 1; i++) {
    const c = p.categories[parts.slice(i).join(".")];
    if (c) return c;
  }
  return "other";
}

export function siteName(p: Policy, domain: string): string {
  const parts = domain.split(".");
  for (let i = 0; i < parts.length - 1; i++) {
    const n = p.names[parts.slice(i).join(".")];
    if (n) return n;
  }
  return domain;
}

/** on_task / break / distraction / neutral for a site during an activity (none -> neutral). */
export function verdict(p: Policy, activity: string | null, domain: string, title?: string): string {
  if (!activity) return "neutral";
  const cat = category(p, domain);
  for (const scope of [activity, null]) {
    const rs = p.rules.filter((r) => r.activity === scope);
    for (const m of ["title", "domain", "app", "category"] as const) {
      for (const r of rs) {
        if (r.match !== m) continue;
        const pat = r.pattern.toLowerCase();
        const hit =
          m === "title" ? !!title && title.toLowerCase().includes(pat) : m === "domain" ? domainHit(domain, pat) : m === "category" ? cat === pat : false;
        if (hit) return r.verdict;
      }
    }
  }
  return p.verdicts[activity]?.[cat] ?? "neutral";
}

function parseTime(t: string | null | undefined): [number, number] | null {
  const m = /^(\d{1,2}):(\d{2})/.exec(t ?? "");
  return m ? [Number(m[1]), Number(m[2])] : null;
}

/** When a limit applies on the day of `now` (local time): all day, or its window (across midnight when until < from). */
export function windows(l: Limit, now: Date): [number, number][] {
  const day0 = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const day1 = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime();
  const f = parseTime(l.from_time);
  const u = parseTime(l.until_time);
  if (!f || !u || (f[0] === u[0] && f[1] === u[1])) return [[day0, day1]];
  const at = ([h, m]: [number, number]) => new Date(now.getFullYear(), now.getMonth(), now.getDate(), h, m).getTime();
  const fm = f[0] * 60 + f[1];
  const um = u[0] * 60 + u[1];
  return fm < um ? [[at(f), at(u)]] : [[day0, at(u)], [at(f), day1]];
}

export function inWindow(l: Limit, now: Date): boolean {
  const t = now.getTime();
  return windows(l, now).some(([s, e]) => t >= s && t < e);
}

/** ISO weekday, 1 = Monday ... 7 = Sunday. */
export const isoDay = (d: Date) => ((d.getDay() + 6) % 7) + 1;

export function limitHits(l: Limit, p: Policy, domain: string): boolean {
  if (l.match === "domain") return domainHit(domain, l.target);
  if (l.match === "category") return category(p, domain) === l.target;
  return false; // app limits are for the phone and computer
}

/**
 * Seconds of local use that count toward a limit but that Soros hasn't
 * counted yet: stretches since the policy was fetched (sent or not), inside
 * the limit's window today.
 */
export function localUseS(l: Limit, p: Policy, stretches: Stretch[], sinceMs: number, now: Date): number {
  const wins = windows(l, now);
  let total = 0;
  for (const s of stretches) {
    if (!limitHits(l, p, s.domain)) continue;
    const a = Math.max(s.start * 1000, sinceMs);
    const b = s.end * 1000;
    for (const [ws, we] of wins) total += Math.max(0, Math.min(b, we) - Math.max(a, ws));
  }
  return Math.floor(total / 1000);
}

export type Decision =
  | { kind: "fine" }
  | { kind: "focus"; name: string; activity: string; since: number; until: number }
  | { kind: "block"; limit: Limit; name: string; usedMin: number }
  | { kind: "nudge"; limit: Limit; name: string; usedMin: number };

export interface Context {
  now: Date;
  /** Stretches recorded since the policy was fetched. */
  local: Stretch[];
  /** When the policy was fetched (ms). */
  fetchedAt: number;
  /** More time given on this browser: limit id -> until (ms). */
  granted: Record<number, number>;
}

/** What to do about a site that is about to be shown. */
export function decide(p: Policy, domain: string, ctx: Context): Decision {
  const now = ctx.now.getTime();
  const name = siteName(p, domain);
  const cur = p.current;
  const activity = cur?.slug ?? null;
  const focusUntil = cur?.block && cur.until ? Date.parse(cur.until) : NaN;
  if (cur && now < focusUntil && verdict(p, activity, domain) === "distraction") {
    return { kind: "focus", name, activity: cur.name, since: Date.parse(cur.since), until: focusUntil };
  }
  const grantedBy = new Map<number, number>();
  for (const o of p.overrides) grantedBy.set(o.limit_id, Math.max(grantedBy.get(o.limit_id) ?? 0, Date.parse(o.until)));
  for (const [id, until] of Object.entries(ctx.granted)) grantedBy.set(Number(id), Math.max(grantedBy.get(Number(id)) ?? 0, until));

  const dow = isoDay(ctx.now);
  const hits = p.limits
    .filter(
      (l) =>
        l.days.includes(dow) &&
        limitHits(l, p, domain) &&
        inWindow(l, ctx.now) &&
        (l.activity === null || l.activity === activity) &&
        (grantedBy.get(l.id) ?? 0) <= now,
    )
    .sort((a, b) => (a.mode === "block" ? 0 : 1) - (b.mode === "block" ? 0 : 1));
  for (const l of hits) {
    const usedS = (l.used_minutes ?? 0) * 60 + localUseS(l, p, ctx.local, ctx.fetchedAt, ctx.now);
    if (usedS < l.minutes * 60) continue;
    const usedMin = Math.floor(usedS / 60);
    return l.mode === "block" ? { kind: "block", limit: l, name, usedMin } : { kind: "nudge", limit: l, name, usedMin };
  }
  return { kind: "fine" };
}

/** "1 h 30 min", "45 min" */
export function dur(min: number): string {
  const h = Math.floor(min / 60);
  const m = min % 60;
  return h && m ? `${h} h ${m} min` : h ? `${h} h` : `${m} min`;
}

export function limitText(l: Limit): string {
  const what = l.match === "category" ? `${l.target} sites` : l.name || l.target;
  const when = l.from_time && l.until_time ? ` (${l.from_time}–${l.until_time})` : "";
  return l.minutes === 0 ? `No ${what}${when}` : `${dur(l.minutes)} of ${what} a day${when}`;
}
