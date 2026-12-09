import { describe, expect, it } from "vitest";
import { clockText, destination, focusLine, greetingText, normalizeHome, tileLabel, tiles } from "../src/home";

describe("search box", () => {
  it("opens things that look like addresses", () => {
    expect(destination("github.com/OliverCastleton", "duckduckgo")).toBe("https://github.com/OliverCastleton");
    expect(destination("localhost:3000", "duckduckgo")).toBe("http://localhost:3000");
    expect(destination("192.168.1.10:8080/x", "duckduckgo")).toBe("http://192.168.1.10:8080/x");
    expect(destination("https://example.org", "duckduckgo")).toBe("https://example.org");
  });
  it("searches everything else with the chosen engine", () => {
    expect(destination("rock cycle", "duckduckgo")).toBe("https://duckduckgo.com/?q=rock%20cycle");
    expect(destination("ungoogled", "kagi")).toBe("https://kagi.com/search?q=ungoogled");
    expect(destination("hello", "brave")).toBe("https://search.brave.com/search?q=hello");
    expect(destination("   ", "duckduckgo")).toBeNull();
  });
});

describe("tiles", () => {
  const s = (url: string, title = "") => ({ url, title });
  it("skips hidden sites and repeats of a host", () => {
    const got = tiles([s("https://a.com/1"), s("https://a.com/2"), s("https://b.com/"), s("https://c.com/")], ["https://b.com/"]);
    expect(got.map((x) => x.url)).toEqual(["https://a.com/1", "https://c.com/"]);
  });
  it("labels with a short title or the host", () => {
    expect(tileLabel(s("https://www.github.com/", "GitHub · Build software"))).toBe("GitHub");
    expect(tileLabel(s("https://www.example.com/", "A very long page title that goes on"))).toBe("example.com");
  });
});

describe("prefs and clock", () => {
  it("normalizes garbage", () => {
    expect(normalizeHome({ engine: "bing", hidden: [1, "x"], clock24: "yes" })).toEqual({ engine: "duckduckgo", hidden: ["x"], clock24: true, greeting: true, name: "", pickup: true, focus: true });
  });
  it("formats the clock", () => {
    const d = new Date(2026, 11, 6, 21, 5);
    expect(clockText(d, true)).toBe("21:05");
    expect(clockText(d, false)).toBe("9:05");
  });
});

describe("greeting and focus line", () => {
  it("greets by time of day, with the typed name only", () => {
    expect(greetingText(new Date(2026, 11, 9, 8), "")).toBe("Good morning");
    expect(greetingText(new Date(2026, 11, 9, 13), "  Sam ")).toBe("Good afternoon, Sam");
    expect(greetingText(new Date(2026, 11, 9, 2), "")).toBe("Good evening");
  });
  it("keeps names short and off by default", () => {
    expect(normalizeHome({ name: "x".repeat(60) }).name).toHaveLength(40);
    expect(normalizeHome(undefined).name).toBe("");
  });
  it("says what is running, else time on task", () => {
    const t = Date.UTC(2026, 11, 9, 12);
    expect(focusLine({ now: { name: "Thesis", until: t + 31 * 60000 + 5 }, onTaskMinutes: 0 }, t)).toBe("Focusing on Thesis · 32 min left");
    expect(focusLine({ now: null, onTaskMinutes: 100 }, t)).toBe("On task today · 1 h 40");
    expect(focusLine({ now: null, onTaskMinutes: 25 }, t)).toBe("On task today · 25 min");
    expect(focusLine({ now: null, onTaskMinutes: null }, t)).toBe("Nothing focused on yet today");
  });
});
