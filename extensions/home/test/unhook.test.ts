import { describe, expect, it } from "vitest";
import { hideTokens, normalizeUnhook, shortsRedirect, showSuggestions, suggestionsShown } from "../src/unhook";

const now = 1_000_000_000;

describe("distraction-free YouTube", () => {
  it("always hides suggestions, plus Shorts and search extras by default", () => {
    const u = normalizeUnhook(undefined);
    expect(hideTokens(u, now)).toBe("suggestions shorts shortsToWatch searchExtras");
  });
  it("has no lasting switch for suggestions", () => {
    const u = normalizeUnhook({ hide: { suggestions: false, related: false, comments: true }, on: false });
    expect(hideTokens(u, now).split(" ")).toContain("suggestions");
    expect(hideTokens(u, now).split(" ")).toContain("comments");
  });
  it("shows suggestions for a while, then hides them again", () => {
    const u = showSuggestions(normalizeUnhook(undefined), 60, now);
    expect(suggestionsShown(u, now + 59 * 60_000)).toBe(true);
    expect(hideTokens(u, now + 30 * 60_000)).not.toContain("suggestions");
    expect(hideTokens(u, now + 61 * 60_000)).toContain("suggestions");
    expect(suggestionsShown(showSuggestions(u, 0, now), now)).toBe(false);
    expect(showSuggestions(u, 999, now).suggestionsUntil).toBe(now + 120 * 60_000);
  });
  it("sends Shorts to the normal player", () => {
    const u = normalizeUnhook(undefined);
    expect(shortsRedirect("https://www.youtube.com/shorts/abcdefghijk?feature=share", u)).toBe("https://www.youtube.com/watch?v=abcdefghijk");
    expect(shortsRedirect("https://www.youtube.com/watch?v=abcdefghijk", u)).toBeNull();
    expect(shortsRedirect("https://www.youtube.com/shorts/abcdefghijk", normalizeUnhook({ hide: { shortsToWatch: false } }))).toBeNull();
  });
});
