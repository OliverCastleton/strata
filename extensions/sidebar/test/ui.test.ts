import { describe, expect, it } from "vitest";
import { normalizePrefs, resolveTheme } from "../../shared/ui";

describe("ui prefs", () => {
  it("falls back to Dune and the system theme", () => {
    expect(normalizePrefs(undefined)).toEqual({ skin: "dune", theme: "system" });
    expect(normalizePrefs({ skin: "neon", theme: "blue" })).toEqual({ skin: "dune", theme: "system" });
    expect(normalizePrefs({ skin: "basalt", theme: "light" })).toEqual({ skin: "basalt", theme: "light" });
  });
  it("resolves the system theme", () => {
    expect(resolveTheme("system", true)).toBe("dark");
    expect(resolveTheme("system", false)).toBe("light");
    expect(resolveTheme("dark", false)).toBe("dark");
  });
});
