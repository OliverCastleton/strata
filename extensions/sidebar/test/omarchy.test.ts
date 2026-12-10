import { describe, expect, it } from "vitest";
import { normalizePalette, omarchyTokens, paletteFromHost, seedOf } from "../../shared/omarchy";
import { baseSkin, normalizePrefs, skinChoices, themeOf, tokenOverrides } from "../../shared/ui";
import { nextPrefs } from "../src/omarchy-watch";
import { browserThemeFor } from "../src/browser-theme";

// What packaging/arch/strata-omarchy-host answers for Omarchy's Rose Pine (light) theme.
const HOST = {
  omarchy: true, name: "rose-pine", light: true, chromium: "#d2c4db",
  colors: { accent: "#56949f", foreground: "#575279", background: "#faf4ed", color0: "#f2e9e1", color1: "#b4637a", color2: "#286983",
    color3: "#ea9d34", color4: "#56949f", color5: "#907aa9", color6: "#d7827e", color7: "#575279", color8: "#9893a5" },
};

describe("paletteFromHost", () => {
  it("reads the host's answer", () => {
    expect(paletteFromHost(HOST)).toEqual({
      name: "rose-pine", light: true, accent: "#56949f", background: "#faf4ed", foreground: "#575279", chromium: "#d2c4db",
      ansi: ["#f2e9e1", "#b4637a", "#286983", "#ea9d34", "#56949f", "#907aa9", "#d7827e", "#575279", "#9893a5"],
    });
  });
  it("refuses non-Omarchy and broken answers", () => {
    expect(paletteFromHost({ omarchy: false })).toBeUndefined();
    expect(paletteFromHost(null)).toBeUndefined();
    expect(paletteFromHost({ omarchy: true, colors: { background: "red", foreground: "#000000" } })).toBeUndefined();
  });
  it("falls back to the background for the browser colour and to color4 for the accent", () => {
    const p = paletteFromHost({ omarchy: true, colors: { background: "#101010", foreground: "#EEEEEE", color0: "#000000", color1: "#111111", color2: "#222222", color3: "#333333", color4: "#444444" } })!;
    expect(p.chromium).toBe("#101010");
    expect(p.accent).toBe("#444444");
    expect(p.foreground).toBe("#eeeeee");
    expect(seedOf(p)).toBe(0x101010);
  });
});

describe("tokens and prefs", () => {
  const palette = paletteFromHost(HOST)!;
  it("maps the palette to kit tokens", () => {
    const t = omarchyTokens(palette);
    expect(t["--st-page"]).toBe("#faf4ed");
    expect(t["--st-text"]).toBe("#575279");
    expect(t["--st-accent"]).toBe("#56949f");
    expect(t["--st-g-red"]).toBe("#b4637a");
    expect(t["--st-surface"]).toMatch(/^color-mix\(in srgb, #faf4ed \d+%, #575279\)$/);
  });
  it("keeps the palette in the shared preference and rejects junk", () => {
    const p = normalizePrefs({ skin: "omarchy", theme: "dark", palette });
    expect(p.palette).toEqual(palette);
    expect(normalizePrefs({ skin: "omarchy", palette: { background: "x" } }).palette).toBeUndefined();
    expect(normalizePalette({ background: "#000000", foreground: "#ffffff", ansi: ["#123456", "nope"] })?.ansi).toEqual(["#123456"]);
  });
  it("sits on Slate and follows the theme's light/dark", () => {
    const p = normalizePrefs({ skin: "omarchy", theme: "dark", palette });
    expect(baseSkin(p)).toBe("slate");
    expect(themeOf(p, true)).toBe("light");
    expect(tokenOverrides(p)["--st-page"]).toBe("#faf4ed");
    expect(tokenOverrides(normalizePrefs({ skin: "dune", palette }))).toEqual({});
  });
  it("offers Omarchy only where its colours are known", () => {
    expect(skinChoices(normalizePrefs({})).map((c) => c.value)).toEqual(["dune", "basalt", "slate", "mica"]);
    expect(skinChoices(normalizePrefs({ palette })).map((c) => c.value)).toContain("omarchy");
  });
  it("seeds the browser with Omarchy's browser colour", () => {
    expect(browserThemeFor(normalizePrefs({ skin: "omarchy", palette }))).toEqual({ color: 0xd2c4db, variant: "tonal_spot", colorScheme: "light" });
  });
});

describe("nextPrefs", () => {
  const palette = paletteFromHost(HOST)!;
  it("switches to the Omarchy skin the first time only", () => {
    expect(nextPrefs(normalizePrefs({ skin: "mica" }), palette, false)?.skin).toBe("omarchy");
    expect(nextPrefs(normalizePrefs({ skin: "mica" }), palette, true)).toEqual({ skin: "mica", theme: "system", palette });
  });
  it("does nothing when nothing changed", () => {
    expect(nextPrefs(normalizePrefs({ skin: "omarchy", palette }), palette, true)).toBeNull();
  });
  it("updates the colours when the Omarchy theme changes", () => {
    const other = { ...palette, name: "tokyo-night", background: "#1a1b26" };
    expect(nextPrefs(normalizePrefs({ skin: "omarchy", palette }), other, true)?.palette?.background).toBe("#1a1b26");
  });
});
