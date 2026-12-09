import { describe, expect, it } from "vitest";
import { skinAttrs } from "../src/yt-skin";
import { normalizeYt } from "../src/yt";

describe("skinAttrs", () => {
  it("follows the skin and YouTube's own dark mode", () => {
    expect(skinAttrs({ skin: "mica", theme: "light" }, true, true)).toEqual({ skin: "mica", theme: "dark" });
    expect(skinAttrs({ skin: "slate", theme: "dark" }, true, false)).toEqual({ skin: "slate", theme: "light" });
  });
  it("leaves YouTube alone when switched off", () => {
    expect(skinAttrs({ skin: "dune", theme: "system" }, false, true)).toBeNull();
  });
  it("is on by default", () => {
    expect(normalizeYt(undefined).skin).toBe(true);
    expect(normalizeYt({ skin: false }).skin).toBe(false);
  });
});
