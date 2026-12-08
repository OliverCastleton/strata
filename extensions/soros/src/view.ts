// Pure helpers for drawing Soros state with the Strata kit.

export type Layer = { state: "done" | "now" | "todo"; p?: number };

/**
 * A session as strata: one layer per `step` minutes (at least 5, at most
 * `max` layers), filled from the bottom as time passes.
 */
export function strata(totalMs: number, elapsedMs: number, max = 12): Layer[] {
  const totalMin = Math.max(1, totalMs / 60000);
  const step = Math.max(5, Math.ceil(totalMin / max / 5) * 5);
  const n = Math.max(1, Math.ceil(totalMin / step));
  const done = Math.max(0, Math.min(totalMin, elapsedMs / 60000)) / step;
  const layers: Layer[] = [];
  for (let i = 0; i < n; i++) {
    if (i + 1 <= done) layers.push({ state: "done" });
    else if (i < done) layers.push({ state: "now", p: Math.round((done - i) * 100) });
    else layers.push({ state: "todo" });
  }
  return layers;
}

/** "31:12" for ms left (floors to the second, never negative). */
export function clock(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
}

export function hhmm(t: number | Date): string {
  return new Date(t).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

export interface Bar {
  label: string;
  minutes: number;
  pct: number;
  today: boolean;
  future: boolean;
}

/** Seven bars for /apps/time/week days: computer + phone screen minutes. */
export function weekBars(days: { day: string; future?: boolean; screen_minutes?: number; computer_minutes?: number }[], today: string): Bar[] {
  const mins = days.map((d) => (d.future ? 0 : (d.screen_minutes ?? 0) + (d.computer_minutes ?? 0)));
  const max = Math.max(60, ...mins);
  return days.map((d, i) => ({
    label: new Date(d.day + "T12:00:00").toLocaleDateString(undefined, { weekday: "narrow" }),
    minutes: mins[i],
    pct: Math.round((mins[i] / max) * 100),
    today: d.day === today,
    future: !!d.future,
  }));
}

/** Local YYYY-MM-DD. */
export function localDay(d = new Date()): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
