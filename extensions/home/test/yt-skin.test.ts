import { describe, expect, it } from "vitest";
import { skinAttrs } from "../src/yt-skin";
import { normalizeYt } from "../src/yt";

describe("skinAttrs", () => {
  it("follows the skin and YouTube's own dark mode", () => {
    expect(skinAttrs({ skin: "mica", theme: "light" }, true, true)).toEqual({ skin: "mica", theme: "dark", vars: {} });
    expect(skinAttrs({ skin: "slate", theme: "dark" }, true, false)).toEqual({ skin: "slate", theme: "light", vars: {} });
  });
  it("puts the Omarchy colours on the Slate skin", () => {
    const palette = { name: "t", light: false, accent: "#7aa2f7", background: "#1a1b26", foreground: "#a9b1d6", chromium: "#1a1b26", ansi: [] };
    const a = skinAttrs({ skin: "omarchy", theme: "system", palette }, true, true)!;
    expect(a.skin).toBe("slate");
    expect(a.vars["--st-page"]).toBe("#1a1b26");
    expect(a.vars["--st-accent"]).toBe("#7aa2f7");
  });
  it("leaves YouTube alone when switched off", () => {
    expect(skinAttrs({ skin: "dune", theme: "system" }, false, true)).toBeNull();
  });
  it("is on by default", () => {
    expect(normalizeYt(undefined).skin).toBe(true);
    expect(normalizeYt({ skin: false }).skin).toBe(false);
  });
});
