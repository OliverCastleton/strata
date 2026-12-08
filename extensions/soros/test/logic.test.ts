import { describe, expect, it } from "vitest";
import { batch, browserName, checkServer, siteOf, step, type TrackState } from "../src/tracking";
import { category, decide, inWindow, limitText, localUseS, verdict, windows, type Limit, type Policy } from "../src/policy";
import { clock, strata, weekBars } from "../src/view";

// Same cases as Soros' browser-extension/test.js, so the port behaves the same.
describe("tracking (ported)", () => {
  it("finds the site", () => {
    expect(siteOf("https://www.youtube.com/watch?v=1&t=3")).toBe("youtube.com");
    expect(siteOf("https://m.reddit.com/r/x")).toBe("reddit.com");
    expect(siteOf("chrome://settings")).toBeNull();
    expect(siteOf("file:///home/x.pdf")).toBeNull();
    expect(browserName("Chrome", [{ brand: "Chromium" }])).toBe("chromium");
    expect(browserName("Chrome", [{ brand: "Google Chrome" }, { brand: "Chromium" }])).toBe("chrome");
  });

  it("keeps stretches", () => {
    let s: TrackState = { open: null, queue: [] };
    s = step(s, "github.com", 100);
    s = step(s, "github.com", 130);
    s = step(s, "youtube.com", 140);
    expect(s.queue).toEqual([{ domain: "github.com", start: 100, end: 140 }]);
    s = step(s, null, 150);
    expect(s.queue[1]).toEqual({ domain: "youtube.com", start: 140, end: 150 });
    s = step(s, "github.com", 200);
    s = step(s, "github.com", 1000);
    expect(s.queue.length).toBe(2);
    expect(s.open?.start).toBe(1000);
    s = step(s, "github.com", 1010);
    const b = batch(s);
    expect(b.n).toBe(2);
    expect(b.spans[2]).toEqual({ domain: "github.com", start: 1000, end: 1010 });
  });

  it("ends a stretch at the last input when you're away", () => {
    let a: TrackState = { open: null, queue: [] };
    for (let t = 0; t <= 600; t += 30) a = step(a, "youtube.com", t);
    a = step(a, null, 630, 630 - 300);
    expect(a.queue).toEqual([{ domain: "youtube.com", start: 0, end: 330 }]);
  });

  it("checks the server address", () => {
    expect(checkServer("https://soros.example.ts.net/")).toEqual({ ok: true, server: "https://soros.example.ts.net" });
    expect(checkServer("http://localhost:8000").ok).toBe(true);
    expect(checkServer("http://soros.example.com").ok).toBe(false);
    expect(checkServer("nonsense").ok).toBe(false);
  });
});

const NOW = new Date(2026, 11, 7, 10, 0); // Monday 7 Dec 2026, 10:00 local

function policy(over: Partial<Policy> = {}): Policy {
  return {
    current: null,
    activities: [{ slug: "studying", name: "Studying" }],
    verdicts: { "": {}, studying: { social: "distraction", video: "distraction", study: "on_task" } },
    rules: [],
    categories: { "youtube.com": "video", "instagram.com": "social", "wikipedia.org": "reading" },
    names: { "youtube.com": "YouTube" },
    limits: [],
    overrides: [],
    ...over,
  };
}

const limit = (over: Partial<Limit> = {}): Limit => ({
  id: 1,
  match: "domain",
  target: "youtube.com",
  minutes: 30,
  mode: "block",
  days: [1, 2, 3, 4, 5, 6, 7],
  activity: null,
  name: "YouTube",
  used_minutes: 0,
  ...over,
});

const ctx = (over = {}) => ({ now: NOW, local: [], fetchedAt: NOW.getTime() - 60_000, granted: {}, ...over });

describe("verdicts", () => {
  it("uses parent domains for categories", () => {
    expect(category(policy(), "music.youtube.com")).toBe("video");
    expect(category(policy(), "unknown.test")).toBe("other");
  });

  it("rules beat category defaults, activity rules beat global ones", () => {
    const p = policy({
      rules: [
        { activity: null, match: "domain", pattern: "youtube.com", verdict: "break" },
        { activity: "studying", match: "domain", pattern: "youtube.com", verdict: "on_task" },
      ],
    });
    expect(verdict(p, "studying", "youtube.com")).toBe("on_task");
    expect(verdict(policy(), "studying", "youtube.com")).toBe("distraction");
    expect(verdict(policy(), null, "youtube.com")).toBe("neutral");
  });
});

describe("focus sessions", () => {
  const focusing = (until: Date, block = true) =>
    policy({ current: { slug: "studying", name: "Studying", since: NOW.toISOString(), until: until.toISOString(), block } });

  it("blocks distractions until the session ends", () => {
    const d = decide(focusing(new Date(NOW.getTime() + 25 * 60_000)), "instagram.com", ctx());
    expect(d.kind).toBe("focus");
    expect(decide(focusing(new Date(NOW.getTime() + 25 * 60_000)), "wikipedia.org", ctx()).kind).toBe("fine");
  });

  it("doesn't block once the session is over or when it only nudges", () => {
    expect(decide(focusing(new Date(NOW.getTime() - 1)), "instagram.com", ctx()).kind).toBe("fine");
    expect(decide(focusing(new Date(NOW.getTime() + 60_000), false), "instagram.com", ctx()).kind).toBe("fine");
  });
});

describe("limits", () => {
  it("blocks when Soros' count plus local unsent use reaches the limit", () => {
    const p = policy({ limits: [limit({ used_minutes: 29 })] });
    expect(decide(p, "youtube.com", ctx()).kind).toBe("fine");
    const local = [{ domain: "youtube.com", start: NOW.getTime() / 1000 - 70, end: NOW.getTime() / 1000 }];
    const d = decide(p, "youtube.com", ctx({ local }));
    expect(d.kind).toBe("block");
  });

  it("only counts local use since the policy was fetched", () => {
    const l = limit();
    const t = NOW.getTime() / 1000;
    const local = [{ domain: "youtube.com", start: t - 600, end: t }];
    expect(localUseS(l, policy(), local, NOW.getTime() - 120_000, NOW)).toBe(120);
  });

  it("zero minutes blocks right away, a nudge limit nudges", () => {
    expect(decide(policy({ limits: [limit({ minutes: 0 })] }), "youtube.com", ctx()).kind).toBe("block");
    expect(decide(policy({ limits: [limit({ minutes: 0, mode: "nudge" })] }), "youtube.com", ctx()).kind).toBe("nudge");
  });

  it("category limits cover every site in the category", () => {
    const p = policy({ limits: [limit({ match: "category", target: "social", minutes: 0 })] });
    expect(decide(p, "instagram.com", ctx()).kind).toBe("block");
    expect(decide(p, "youtube.com", ctx()).kind).toBe("fine");
  });

  it("respects days, activity and more time given", () => {
    expect(decide(policy({ limits: [limit({ minutes: 0, days: [6, 7] })] }), "youtube.com", ctx()).kind).toBe("fine");
    expect(decide(policy({ limits: [limit({ minutes: 0, activity: "studying" })] }), "youtube.com", ctx()).kind).toBe("fine");
    const later = new Date(NOW.getTime() + 10 * 60_000).toISOString();
    expect(decide(policy({ limits: [limit({ minutes: 0 })], overrides: [{ limit_id: 1, until: later }] }), "youtube.com", ctx()).kind).toBe("fine");
    expect(decide(policy({ limits: [limit({ minutes: 0 })] }), "youtube.com", ctx({ granted: { 1: NOW.getTime() + 1 } })).kind).toBe("fine");
  });

  it("time windows, including across midnight (bedtime)", () => {
    const bedtime = limit({ minutes: 0, from_time: "23:00", until_time: "06:00" });
    expect(inWindow(bedtime, NOW)).toBe(false);
    expect(inWindow(bedtime, new Date(2026, 11, 7, 23, 30))).toBe(true);
    expect(inWindow(bedtime, new Date(2026, 11, 7, 5, 59))).toBe(true);
    expect(windows(bedtime, NOW).length).toBe(2);
    expect(inWindow(limit({ from_time: "09:00", until_time: "12:00" }), NOW)).toBe(true);
    expect(limitText(bedtime)).toBe("No YouTube (23:00–06:00)");
  });
});

describe("view helpers", () => {
  it("draws a 50 min session as 10 five-minute layers", () => {
    const l = strata(50 * 60_000, 18 * 60_000);
    expect(l).toHaveLength(10);
    expect(l.filter((x) => x.state === "done")).toHaveLength(3);
    expect(l[3]).toEqual({ state: "now", p: 60 });
    expect(l[4].state).toBe("todo");
  });
  it("caps long sessions at 12 layers", () => {
    expect(strata(180 * 60_000, 0)).toHaveLength(12);
    expect(strata(180 * 60_000, 999 * 60_000).every((x) => x.state === "done")).toBe(true);
  });
  it("formats a countdown", () => {
    expect(clock(31 * 60_000 + 12_000)).toBe("31:12");
    expect(clock(3_725_000)).toBe("1:02:05");
    expect(clock(-5)).toBe("0:00");
  });
});

describe("week bars", () => {
  it("scales to the busiest day and marks today", () => {
    const bars = weekBars(
      [
        { day: "2026-11-30", screen_minutes: 60, computer_minutes: 60 },
        { day: "2026-12-01", screen_minutes: 30, computer_minutes: 0 },
        { day: "2026-12-02", future: true },
      ],
      "2026-12-01",
    );
    expect(bars.map((b) => [b.minutes, b.pct, b.today, b.future])).toEqual([
      [120, 100, false, false],
      [30, 25, true, false],
      [0, 0, false, true],
    ]);
  });
});
