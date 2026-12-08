import { describe, expect, it } from "vitest";
import { canSleep, dueForSleep, hostOf, normalizeSleep, sleepLabel, toggleNever, trackSeen } from "../src/sleep";

const p = normalizeSleep(undefined);
const MIN = 60_000;
const now = 1_000 * MIN;

describe("tab sleep", () => {
  it("defaults to 30 minutes, pinned tabs awake", () => {
    expect(p).toEqual({ after: 30, keepPinned: true, never: [] });
    expect(normalizeSleep({ after: 0 }).after).toBe(0);
  });
  it("never sleeps the open tab, playing tabs, pages that aren't websites, or excluded sites", () => {
    expect(canSleep({ id: 1, url: "https://a.com", active: true }, p)).toBe(false);
    expect(canSleep({ id: 1, url: "https://a.com", audible: true }, p)).toBe(false);
    expect(canSleep({ id: 1, url: "chrome://settings" }, p)).toBe(false);
    expect(canSleep({ id: 1, url: "https://www.a.com/x" }, toggleNever(p, "a.com"))).toBe(false);
    expect(canSleep({ id: 1, url: "https://a.com" }, p)).toBe(true);
  });
  it("sleeps tabs left in the background long enough", () => {
    const tabs = [
      { id: 1, url: "https://a.com" },
      { id: 2, url: "https://b.com" },
      { id: 3, url: "https://c.com", pinned: true },
      { id: 4, url: "https://d.com", discarded: true },
      { id: 5, url: "https://e.com" },
    ];
    const seen = { "1": now - 31 * MIN, "2": now - 5 * MIN, "3": now - 99 * MIN, "4": now - 99 * MIN };
    expect(dueForSleep(tabs, seen, now, p)).toEqual([1]);
    expect(dueForSleep(tabs, seen, now, { ...p, keepPinned: false })).toEqual([1, 3]);
    expect(dueForSleep(tabs, seen, now, { ...p, after: 0 })).toEqual([]);
  });
  it("tracks when tabs were last in front", () => {
    const seen = trackSeen({ "1": 5, "9": 5 }, [{ id: 1, url: "" }, { id: 2, url: "" }, { id: 3, url: "", active: true }], now);
    expect(seen).toEqual({ "1": 5, "2": now, "3": now });
  });
  it("labels and hosts", () => {
    expect(sleepLabel(0)).toBe("Off");
    expect(sleepLabel(15)).toBe("After 15 min");
    expect(sleepLabel(120)).toBe("After 2 h");
    expect(hostOf("https://www.youtube.com/watch")).toBe("youtube.com");
    expect(toggleNever(toggleNever(p, "x.com"), "x.com").never).toEqual([]);
  });
});
