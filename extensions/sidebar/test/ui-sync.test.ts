import { describe, expect, it } from "vitest";
import { isNewer, stampOf } from "../../shared/ui-sync";

describe("shared skin sync", () => {
  it("ranks none < saved before stamps < stamped", () => {
    expect(stampOf(undefined)).toBe(0);
    expect(stampOf(null)).toBe(0);
    expect(stampOf({ skin: "slate", theme: "dark" })).toBe(1);
    expect(stampOf({ skin: "slate", theme: "dark", updatedAt: 1700000000000 })).toBe(1700000000000);
  });
  it("adopts a peer's older-style preference only when this one has none", () => {
    expect(isNewer({ skin: "slate" }, undefined)).toBe(true);
    expect(isNewer({ skin: "slate" }, { skin: "dune" })).toBe(false);
  });
  it("lets the newest change win", () => {
    expect(isNewer({ skin: "mica", updatedAt: 20 }, { skin: "dune", updatedAt: 10 })).toBe(true);
    expect(isNewer({ skin: "mica", updatedAt: 10 }, { skin: "dune", updatedAt: 20 })).toBe(false);
    expect(isNewer({ skin: "mica", updatedAt: 10 }, { skin: "dune" })).toBe(true);
    expect(isNewer(null, undefined)).toBe(false);
  });
});
