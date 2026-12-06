import { describe, expect, it } from "vitest";
import { hideTokens, normalizeUnhook, shortsRedirect } from "../src/unhook";

describe("distraction-free YouTube", () => {
  it("defaults to hiding the algorithmic parts only", () => {
    const u = normalizeUnhook(undefined);
    expect(u.on).toBe(true);
    expect(hideTokens(u)).toBe("related endscreen autoplay shorts shortsToWatch searchExtras");
  });
  it("keeps saved switches and ignores junk", () => {
    const u = normalizeUnhook({ on: true, hide: { comments: true, related: false, bogus: true } });
    expect(u.hide.comments).toBe(true);
    expect(hideTokens(u)).not.toContain("related");
    expect(hideTokens(u)).not.toContain("bogus");
  });
  it("hides nothing when switched off", () => {
    expect(hideTokens(normalizeUnhook({ on: false }))).toBe("");
  });
  it("sends Shorts to the normal player", () => {
    const u = normalizeUnhook(undefined);
    expect(shortsRedirect("https://www.youtube.com/shorts/abcdefghijk?feature=share", u)).toBe("https://www.youtube.com/watch?v=abcdefghijk");
    expect(shortsRedirect("https://www.youtube.com/watch?v=abcdefghijk", u)).toBeNull();
    expect(shortsRedirect("https://www.youtube.com/shorts/abcdefghijk", normalizeUnhook({ hide: { shortsToWatch: false } }))).toBeNull();
  });
});
