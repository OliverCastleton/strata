import { describe, expect, it } from "vitest";
import { assignTab, buildTree, createGroup, emptyState, toggleCollapsed, type State, type TabInfo } from "../src/model";
import {
  allRows, blockMovePlan, canNest, containerAt, depthRange, dropZone, movePlan, nextItem, reorder, siblingsOf, subgroupsOf, tabsBelow,
  treeKey, typeAhead, visibleRows,
} from "../src/tree";

const W = 1;
const tab = (id: number, index: number, extra: Partial<TabInfo> = {}): TabInfo => ({
  id, windowId: W, index, title: `Tab ${id}`, url: `https://site${id}.example/`, ...extra,
});

// Top level: 1, group A [2, group B [3, 4], 5], 6
function fixture(): { state: State; tabs: TabInfo[] } {
  const tabs = [tab(1, 0), tab(2, 1), tab(3, 2, { active: true }), tab(4, 3), tab(5, 4), tab(6, 5)];
  let s = emptyState();
  s = createGroup(s, { id: "A", name: "A", windowId: W });
  s = createGroup(s, { id: "B", name: "B", windowId: W, parentId: "A" });
  s = assignTab(s, tabs[1], "A");
  s = assignTab(s, tabs[2], "B");
  s = assignTab(s, tabs[3], "B");
  s = assignTab(s, tabs[4], "A");
  return { state: s, tabs };
}

describe("reorder and movePlan", () => {
  it("moves a block before, after and to the end", () => {
    expect(reorder([1, 2, 3, 4, 5], [4, 2], { before: 1 })).toEqual([2, 4, 1, 3, 5]);
    expect(reorder([1, 2, 3, 4, 5], [1, 2], { after: 4 })).toEqual([3, 4, 1, 2, 5]);
    expect(reorder([1, 2, 3, 4, 5], [2], null)).toEqual([1, 3, 4, 5, 2]);
  });

  it("does nothing when the anchor is being moved", () => {
    expect(reorder([1, 2, 3], [2, 3], { before: 3 })).toEqual([1, 2, 3]);
  });

  it("plans moves that produce the desired order when applied one by one", () => {
    const apply = (cur: number[], steps: { id: number; index: number }[]) => {
      const a = [...cur];
      for (const s of steps) {
        a.splice(a.indexOf(s.id), 1);
        a.splice(s.index, 0, s.id);
      }
      return a;
    };
    const cur = [10, 11, 12, 13, 14, 15];
    for (const want of [[12, 13, 10, 11, 14, 15], [15, 14, 13, 12, 11, 10], [10, 11, 12, 13, 14, 15], [11, 10, 12, 13, 15, 14]]) {
      expect(apply(cur, movePlan(cur, want))).toEqual(want);
    }
    expect(movePlan(cur, cur)).toEqual([]);
  });

  it("moves only the moving tabs, and still reaches the desired order", () => {
    const apply = (cur: number[], steps: { id: number; index: number }[]) => {
      const a = [...cur];
      for (const s of steps) {
        a.splice(a.indexOf(s.id), 1);
        a.splice(s.index, 0, s.id);
      }
      return a;
    };
    const cur = [1, 2, 3, 4, 5, 6, 7];
    const cases: [number[], Parameters<typeof reorder>[2]][] = [
      [[2, 3, 4], { after: 6 }], [[5, 1], { before: 2 }], [[7], { before: 1 }], [[1, 2], null], [[3, 6], { after: 4 }], [[4], { after: 1 }],
    ];
    for (const [moving, anchor] of cases) {
      const want = reorder(cur, moving, anchor);
      const steps = blockMovePlan(cur, moving, want);
      expect(apply(cur, steps)).toEqual(want);
      expect(steps.every((s) => moving.includes(s.id))).toBe(true);
    }
  });
});

describe("rows and keyboard", () => {
  it("lists rows with depth, hiding collapsed children but keeping the active tab", () => {
    const { state, tabs } = fixture();
    const open = visibleRows(buildTree(state, W, tabs));
    expect(open.map((r) => `${r.key}@${r.depth}`)).toEqual(["t:1@0", "g:A@0", "t:2@1", "g:B@1", "t:3@2", "t:4@2", "t:5@1", "t:6@0"]);
    const closed = visibleRows(buildTree(toggleCollapsed(state, "A"), W, tabs));
    expect(closed.map((r) => r.key)).toEqual(["t:1", "g:A", "t:3", "t:6"]);
    expect(closed[2].peek).toBe(true);
  });

  it("moves with arrows, opens with right, goes to the parent with left", () => {
    const { state, tabs } = fixture();
    const rows = visibleRows(buildTree(state, W, tabs));
    expect(treeKey(rows, "t:1", "ArrowDown")).toEqual({ focus: "g:A" });
    expect(treeKey(rows, "t:1", "ArrowUp")).toBeNull();
    expect(treeKey(rows, "g:A", "ArrowRight")).toEqual({ focus: "t:2" });
    expect(treeKey(rows, "g:A", "ArrowLeft")).toEqual({ toggle: "g:A" });
    expect(treeKey(rows, "t:3", "ArrowLeft")).toEqual({ focus: "g:B" });
    expect(treeKey(rows, "t:6", "Home")).toEqual({ focus: "t:1" });
    expect(treeKey(rows, "t:1", "End")).toEqual({ focus: "t:6" });
    const closed = visibleRows(buildTree(toggleCollapsed(state, "A"), W, tabs));
    expect(treeKey(closed, "g:A", "ArrowRight")).toEqual({ toggle: "g:A" });
  });

  it("finds siblings and subgroups", () => {
    const { state, tabs } = fixture();
    const tree = buildTree(state, W, tabs);
    const sib = siblingsOf(tree, "g:B")!;
    expect(sib.parent).toBe("A");
    expect(sib.index).toBe(1);
    expect(subgroupsOf(state, "A")).toEqual(["B"]);
  });
});

describe("drag and drop", () => {
  it("splits tab rows in halves and group headers in quarters", () => {
    expect(dropZone("tab", 0.3)).toBe("before");
    expect(dropZone("tab", 0.6)).toBe("after");
    expect(dropZone("group", 0.1)).toBe("before");
    expect(dropZone("group", 0.5)).toBe("into");
    expect(dropZone("group", 0.9)).toBe("after");
  });

  it("offers shallower depths below the last row of a nested group", () => {
    const { state, tabs } = fixture();
    const rows = visibleRows(buildTree(state, W, tabs));
    const i4 = rows.findIndex((r) => r.key === "t:4"); // last in B, then 5 at depth 1
    expect(depthRange(rows, i4)).toEqual({ min: 1, max: 2 });
    expect(containerAt(rows[i4], 2)).toBe("B");
    expect(containerAt(rows[i4], 1)).toBe("A");
    const i5 = rows.findIndex((r) => r.key === "t:5"); // last in A, then 6 at top level
    expect(depthRange(rows, i5)).toEqual({ min: 0, max: 1 });
    expect(containerAt(rows[i5], 0)).toBeNull();
  });

  it("never nests a group inside itself", () => {
    const { state } = fixture();
    expect(canNest(state, "A", "B")).toBe(false);
    expect(canNest(state, "A", "A")).toBe(false);
    expect(canNest(state, "B", "A")).toBe(true);
    expect(canNest(state, "B", null)).toBe(true);
  });
});

describe("close tabs below", () => {
  it("closes later tabs in the same group, including later subgroups", () => {
    const { state, tabs } = fixture();
    const tree = buildTree(state, W, tabs);
    expect(tabsBelow(tree, 2)).toEqual([3, 4, 5]);
    expect(tabsBelow(tree, 3)).toEqual([4]);
    expect(tabsBelow(tree, 1)).toEqual([2, 3, 4, 5, 6]);
    expect(tabsBelow(tree, 6)).toEqual([]);
  });

  it("ignores collapse and never includes pinned tabs", () => {
    const { state, tabs } = fixture();
    const withPin = [...tabs, tab(7, 6, { pinned: true })];
    expect(tabsBelow(buildTree(toggleCollapsed(state, "A"), W, withPin), 2)).toEqual([3, 4, 5]);
    expect(allRows(buildTree(state, W, withPin)).some((r) => r.key === "t:7")).toBe(false);
  });
});

describe("menu keys", () => {
  it("wraps and skips separators", () => {
    const items = ["a", null, "b", "c"];
    expect(nextItem(items, 0, 1)).toBe(2);
    expect(nextItem(items, 3, 1)).toBe(0);
    expect(nextItem(items, 0, -1)).toBe(3);
  });

  it("jumps by first letter, wrapping", () => {
    const labels = ["Rename", null, "Duplicate", "Reset title"];
    expect(typeAhead(labels, 0, "r")).toBe(3);
    expect(typeAhead(labels, 3, "r")).toBe(0);
    expect(typeAhead(labels, 0, "x")).toBe(0);
  });
});
