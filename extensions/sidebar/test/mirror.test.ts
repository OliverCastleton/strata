import { describe, expect, it } from "vitest";
import { assignTab, createGroup, emptyState, type State } from "../src/model";
import { NONE, adopt, groupEditedNatively, isEmptyPlan, normalizeMirror, pathOf, plan, tabMovedNatively, type NGroup, type NTab } from "../src/mirror";

const W = 1;
const t = (id: number, groupId = NONE, extra: Partial<NTab> = {}): NTab => ({ id, windowId: W, groupId, ...extra });

// A [tab 1, B [tab 2]], tab 3 ungrouped
function fixture(): State {
  let s = emptyState();
  s = createGroup(s, { id: "A", name: "Thesis", windowId: W, color: "blue" });
  s = createGroup(s, { id: "B", name: "Sources", windowId: W, parentId: "A", color: "yellow" });
  s = assignTab(s, { id: 1, url: "", windowId: W }, "A");
  s = assignTab(s, { id: 2, url: "", windowId: W }, "B");
  return s;
}

describe("mirror plan", () => {
  it("is on by default", () => {
    expect(normalizeMirror(undefined).on).toBe(true);
    expect(normalizeMirror({ on: false }).on).toBe(false);
  });

  it("titles a nested group with its path", () => {
    expect(pathOf(fixture(), "B")).toBe("Thesis / Sources");
  });

  it("creates one native group per Strata group, with path titles", () => {
    const s = fixture();
    const p = plan(s, [], [t(1), t(2), t(3)], {});
    expect(p.group).toEqual([
      { strataId: "A", nativeId: undefined, windowId: W, tabIds: [1] },
      { strataId: "B", nativeId: undefined, windowId: W, tabIds: [2] },
    ]);
    expect(p.ungroup).toEqual([]);
  });

  it("does nothing once the native groups match", () => {
    const s = fixture();
    const groups: NGroup[] = [{ id: 10, windowId: W, title: "Thesis", color: "blue" }, { id: 11, windowId: W, title: "Thesis / Sources", color: "yellow" }];
    expect(isEmptyPlan(plan(s, groups, [t(1, 10), t(2, 11), t(3)], { A: 10, B: 11 }))).toBe(true);
  });

  it("fixes titles and colours, and ungroups tabs that left Strata groups", () => {
    const s = assignTab(fixture(), { id: 1, url: "", windowId: W }, null);
    const groups: NGroup[] = [{ id: 10, windowId: W, title: "Old", color: "red" }, { id: 11, windowId: W, title: "Thesis / Sources", color: "yellow" }];
    const p = plan(s, groups, [t(1, 10), t(2, 11), t(3)], { A: 10, B: 11 });
    expect(p.ungroup).toEqual([1]);
    expect(p.update).toEqual([{ nativeId: 10, title: "Thesis", color: "blue" }]);
  });

  it("leaves pinned tabs and native groups that aren't ours alone", () => {
    const s = fixture();
    const p = plan(s, [], [t(1, NONE, { pinned: true }), t(3, 50)], {});
    expect(p.group.find((g) => g.strataId === "A")).toBeUndefined();
    expect(p.ungroup).toEqual([]);
  });
});

describe("adopting native groups", () => {
  it("relinks by path after a restart and imports unknown groups", () => {
    const s = fixture();
    const groups: NGroup[] = [
      { id: 20, windowId: W, title: "Thesis / Sources", color: "yellow" },
      { id: 21, windowId: W, title: "Shopping", color: "green" },
    ];
    const a = adopt(s, groups, [t(2, 20), t(5, 21), t(6, 21)], { A: 99 });
    expect(a.map).toEqual({ B: 20 });
    expect(a.imports).toEqual([{ nativeId: 21, windowId: W, name: "Shopping", color: "green", tabIds: [5, 6] }]);
  });

  it("drops links to groups that moved to another window", () => {
    const s = fixture();
    const a = adopt(s, [{ id: 10, windowId: 2, title: "Thesis", color: "blue" }], [], { A: 10 });
    expect(a.map).toEqual({});
    expect(a.imports[0].windowId).toBe(2);
  });
});

describe("changes made in the native strip", () => {
  const map = { A: 10, B: 11 };

  it("moves a tab between Strata groups", () => {
    const s = fixture();
    expect(tabMovedNatively(s, map, t(1, 11))).toBe("B");
    expect(tabMovedNatively(s, map, t(3, 10))).toBe("A");
    expect(tabMovedNatively(s, map, t(1, NONE))).toBeNull();
  });

  it("ignores echoes of its own changes and unknown groups", () => {
    const s = fixture();
    expect(tabMovedNatively(s, map, t(1, 10))).toBeUndefined();
    expect(tabMovedNatively(s, map, t(3, NONE))).toBeUndefined();
    expect(tabMovedNatively(s, map, t(3, 77))).toBeUndefined();
  });

  it("takes a new name from the last part of the title, and the colour", () => {
    const s = fixture();
    expect(groupEditedNatively(s, map, { id: 11, windowId: W, title: "Thesis / Papers", color: "yellow" })).toEqual({ id: "B", name: "Papers" });
    expect(groupEditedNatively(s, map, { id: 10, windowId: W, title: "Thesis", color: "red" })).toEqual({ id: "A", color: "red" });
    expect(groupEditedNatively(s, map, { id: 10, windowId: W, title: "Thesis", color: "blue" })).toBeUndefined();
  });
});
