import { describe, expect, it } from "vitest";
import { SKIN_SEEDS, browserThemeFor, sameTheme } from "../src/browser-theme";
import { SKINS } from "../../shared/ui";

describe("browser theme from the skin", () => {
  it("has a seed for every skin, in 0xRRGGBB range", () => {
    for (const s of SKINS) {
      expect(SKIN_SEEDS[s].color).toBeGreaterThanOrEqual(0);
      expect(SKIN_SEEDS[s].color).toBeLessThanOrEqual(0xffffff);
    }
  });
  it("passes the light/dark choice through", () => {
    expect(browserThemeFor({ skin: "slate", theme: "dark" })).toEqual({ color: 0x56708f, variant: "neutral", colorScheme: "dark" });
    expect(browserThemeFor({ skin: "mica", theme: "system" }).colorScheme).toBe("system");
  });
  it("only re-applies when something changed", () => {
    const t = browserThemeFor({ skin: "dune", theme: "light" });
    expect(sameTheme({ ...t }, t)).toBe(true);
    expect(sameTheme({ ...t, colorScheme: "dark" }, t)).toBe(false);
    expect(sameTheme(undefined, t)).toBe(false);
  });
});
