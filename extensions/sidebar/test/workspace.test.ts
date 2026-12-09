import { describe, expect, it } from "vitest";
import { normalizeWorkspaces, syncWorkspaceId, workspaceColor } from "../src/workspace";

describe("workspaces", () => {
  it("keeps the first profile on the library synced before workspaces", () => {
    expect(syncWorkspaceId({ id: "Default", name: "Work", current: true })).toBe("");
    expect(syncWorkspaceId(undefined)).toBe("");
  });
  it("links other profiles across computers by name, in the server's allowed characters", () => {
    expect(syncWorkspaceId({ id: "Profile 1", name: "Università & Co", current: true })).toBe("w-universita-co");
    expect(syncWorkspaceId({ id: "Profile 7", name: "Università & Co", current: false })).toBe("w-universita-co");
    expect(syncWorkspaceId({ id: "Profile 2", name: "日本", current: true })).toBe("w-profile-2");
    expect(syncWorkspaceId({ id: "Profile 3", name: "x".repeat(80), current: true })).toMatch(/^w-x{36}$/);
    for (const n of ["A b", "--", "Ünï", "a_b"]) expect(syncWorkspaceId({ id: "P", name: n, current: true })).toMatch(/^[A-Za-z0-9_-]{0,40}$/);
  });
  it("gives each name the same colour everywhere", () => {
    expect(workspaceColor("Work")).toBe(workspaceColor("work"));
  });
  it("drops malformed entries", () => {
    expect(normalizeWorkspaces([{ id: "Default", name: " ", current: true }, { id: 3 }, null])).toEqual([{ id: "Default", name: "Default", current: true }]);
    expect(normalizeWorkspaces("nope")).toEqual([]);
  });
});
