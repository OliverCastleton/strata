import { describe, expect, it } from "vitest";
import {
  replaceTab,
  assignTab,
  buildTree,
  countSavedTabs,
  createGroup,
  deleteGroup,
  descendants,
  displayTitle,
  emptyState,
  filterTree,
  moveGroup,
  normalizeState,
  pruneClosed,
  reconcile,
  renameTab,
  restoreSteps,
  saveGroup,
  setGroupColor,
  tabChangedWindow,
  type Node,
  type State,
  type TabInfo,
} from "../src/model";

const W = 1;
const tab = (id: number, index: number, url = `https://site${id}.test/`, windowId = W): TabInfo => ({
  id,
  windowId,
  index,
  title: `Tab ${id}`,
  url,
});

function names(nodes: Node[]): unknown[] {
  return nodes.map((n) => (n.kind === "tab" ? n.tab.id : { [n.group.name]: names(n.children) }));
}

function setup(): { s: State; tabs: TabInfo[] } {
  let s = emptyState();
  s = createGroup(s, { id: "uni", name: "Uni", windowId: W });
  s = createGroup(s, { id: "math", name: "Math", windowId: W, parentId: "uni" });
  s = createGroup(s, { id: "soros", name: "Soros", windowId: W });
  const tabs = [tab(1, 0), tab(2, 1), tab(3, 2), tab(4, 3), tab(5, 4)];
  s = assignTab(s, tabs[1], "uni");
  s = assignTab(s, tabs[2], "math");
  s = assignTab(s, tabs[4], "soros");
  return { s, tabs };
}

describe("groups", () => {
  it("builds a nested tree ordered by tab position", () => {
    const { s, tabs } = setup();
    expect(names(buildTree(s, W, tabs))).toEqual([1, { Uni: [2, { Math: [3] }] }, 4, { Soros: [5] }]);
  });

  it("sets a group colour from the palette and ignores unknown ones", () => {
    const { s } = setup();
    const t = setGroupColor(s, "uni", "orange");
    expect(t.groups.uni.color).toBe("orange");
    expect(setGroupColor(t, "uni", "magenta" as never).groups.uni.color).toBe("orange");
  });

  it("counts tabs in subgroups", () => {
    const { s, tabs } = setup();
    const uni = buildTree(s, W, tabs)[1];
    expect(uni.kind === "group" && uni.tabCount).toBe(2);
  });

  it("puts empty groups last and ignores other windows", () => {
    let { s, tabs } = setup();
    s = createGroup(s, { id: "empty", name: "Empty", windowId: W });
    s = createGroup(s, { id: "other", name: "Other", windowId: 2 });
    expect(names(buildTree(s, W, tabs)).at(-1)).toEqual({ Empty: [] });
    expect(JSON.stringify(buildTree(s, W, tabs))).not.toContain("Other");
  });

  it("refuses to nest a group inside itself or its descendants", () => {
    const { s } = setup();
    expect(moveGroup(s, "uni", "math")).toBe(s);
    expect(moveGroup(s, "uni", "uni")).toBe(s);
    const moved = moveGroup(s, "soros", "math");
    expect(descendants(moved, "uni").sort()).toEqual(["math", "soros"]);
  });

  it("refuses a parent in another window", () => {
    let { s } = setup();
    s = createGroup(s, { id: "w2", name: "W2", windowId: 2 });
    expect(moveGroup(s, "soros", "w2")).toBe(s);
    expect(() => createGroup(s, { id: "x", name: "X", windowId: W, parentId: "w2" })).toThrow();
  });

  it("deleting a group moves its tabs and subgroups up", () => {
    const { s, tabs } = setup();
    const after = deleteGroup(s, "uni");
    expect(names(buildTree(after, W, tabs))).toEqual([1, 2, { Math: [3] }, 4, { Soros: [5] }]);
    const after2 = deleteGroup(s, "math");
    expect(names(buildTree(after2, W, tabs))).toEqual([1, { Uni: [2, 3] }, 4, { Soros: [5] }]);
  });

  it("won't assign a tab to a group in another window", () => {
    let { s } = setup();
    s = createGroup(s, { id: "w2", name: "W2", windowId: 2 });
    expect(assignTab(s, tab(1, 0), "w2")).toBe(s);
  });

  it("a tab moved to another window leaves its group", () => {
    const { s } = setup();
    const moved = tabChangedWindow(s, tab(2, 0, "https://site2.test/", 2));
    expect(moved.tabs["2"]).toBeUndefined();
  });
});

describe("tab titles", () => {
  it("custom titles override and can be cleared", () => {
    const { s, tabs } = setup();
    const renamed = renameTab(s, tabs[0], "  Inbox  ");
    expect(displayTitle(renamed, tabs[0])).toBe("Inbox");
    const cleared = renameTab(renamed, tabs[0], "");
    expect(displayTitle(cleared, tabs[0])).toBe("Tab 1");
    expect(cleared.tabs["1"]).toBeUndefined();
  });
});

describe("search", () => {
  it("keeps matching tabs and their groups, expanded", () => {
    let { s, tabs } = setup();
    s = { ...s, groups: { ...s.groups, uni: { ...s.groups.uni, collapsed: true } } };
    const tree = filterTree(buildTree(s, W, tabs), "site3");
    expect(names(tree)).toEqual([{ Uni: [{ Math: [3] }] }]);
    expect(tree[0].kind === "group" && tree[0].group.collapsed).toBe(false);
  });

  it("a group name match keeps the whole group", () => {
    const { s, tabs } = setup();
    expect(names(filterTree(buildTree(s, W, tabs), "uni"))).toEqual([{ Uni: [2, { Math: [3] }] }]);
  });
});

describe("saved groups", () => {
  it("snapshots a group with subgroups and custom titles", () => {
    let { s, tabs } = setup();
    s = renameTab(s, tabs[2], "Calculus notes");
    s = saveGroup(s, "uni", tabs, "saved1", 1000);
    const saved = s.saved[0];
    expect(saved.root.name).toBe("Uni");
    expect(saved.root.tabs.map((t) => t.url)).toEqual(["https://site2.test/"]);
    expect(saved.root.children[0].tabs[0]).toEqual({
      url: "https://site3.test/",
      title: "Tab 3",
      customTitle: "Calculus notes",
    });
    expect(countSavedTabs(saved.root)).toBe(2);
    expect(restoreSteps(saved.root).map((r) => [r.path, r.node.name])).toEqual([
      [[], "Uni"],
      [[0], "Math"],
    ]);
  });
});

describe("restart", () => {
  it("re-attaches groups and titles to the new tab ids by URL", () => {
    let { s, tabs } = setup();
    s = renameTab(s, tabs[3], "Renamed");
    // After a restart: same URLs, new tab ids, new window id.
    const W2 = 77;
    const fresh = tabs.map((t) => ({ ...t, id: t.id + 100, windowId: W2 }));
    const r = reconcile(s, fresh);
    expect(names(buildTree(r, W2, fresh))).toEqual([101, { Uni: [102, { Math: [103] }] }, 104, { Soros: [105] }]);
    expect(displayTitle(r, fresh[3])).toBe("Renamed");
    expect(Object.keys(r.tabs).every((k) => Number(k) > 100)).toBe(true);
  });

  it("matches duplicate URLs one to one", () => {
    let s = emptyState();
    s = createGroup(s, { id: "g", name: "G", windowId: W });
    const a = tab(1, 0, "https://same.test/");
    s = assignTab(s, a, "g");
    const fresh = [tab(10, 0, "https://same.test/", 5), tab(11, 1, "https://same.test/", 5)];
    const r = reconcile(s, fresh);
    expect(Object.keys(r.tabs)).toEqual(["10"]);
  });

  it("drops groups whose tabs are all gone", () => {
    const { s } = setup();
    const r = reconcile(s, [tab(200, 0, "https://unrelated.test/", 9)]);
    expect(Object.keys(r.groups)).toEqual([]);
    expect(Object.keys(r.tabs)).toEqual([]);
  });
});

describe("closing a window", () => {
  it("forgets that window's groups and tabs but keeps other windows", () => {
    let { s, tabs } = setup();
    s = createGroup(s, { id: "w2", name: "W2", windowId: 2 });
    const t9 = tab(9, 0, "https://w2.test/", 2);
    s = assignTab(s, t9, "w2");
    const r = pruneClosed(s, [t9]);
    expect(Object.keys(r.groups)).toEqual(["w2"]);
    expect(Object.keys(r.tabs)).toEqual(["9"]);
    void tabs;
  });
});

describe("normalizeState", () => {
  it("survives garbage and dangling references", () => {
    expect(normalizeState(null)).toEqual(emptyState());
    const s = normalizeState({
      groups: { a: { id: "a", name: "A", color: "blue", parentId: "gone", collapsed: false, windowId: 1, order: 0 } },
      tabs: { "1": { url: "x", groupId: "gone" } },
    });
    expect(s.groups.a.parentId).toBeNull();
    expect(s.tabs["1"].groupId).toBeUndefined();
  });
});

import { applyOps } from "../src/ops";
import { putSaved } from "../src/model";

describe("synced saved groups", () => {
  it("adds or replaces by id, newest first", () => {
    const g = (id: string, savedAt: number, name = id) => ({ id, savedAt, root: { name, color: "blue" as const, tabs: [], children: [] } });
    let s: State = { ...emptyState(), saved: [g("a", 1), g("b", 3)] };
    s = putSaved(s, g("c", 2));
    s = putSaved(s, g("a", 5, "renamed"));
    expect(s.saved.map((x) => `${x.id}:${x.root.name}`)).toEqual(["a:renamed", "b:b", "c:c"]);
  });
});

describe("applyOps", () => {
  it("applies a batch in order", () => {
    const s = applyOps(emptyState(), [
      ["createGroup", { id: "a", name: "A", windowId: W }],
      ["createGroup", { id: "b", name: "B", windowId: W, parentId: "a" }],
      ["assignTab", tab(1, 0), "b"],
      ["deleteGroup", "a"],
    ]);
    expect(Object.keys(s.groups)).toEqual(["b"]);
    expect(s.groups.b.parentId).toBeNull();
    expect(s.tabs["1"].groupId).toBe("b");
  });
});

describe("sleeping tabs", () => {
  it("keeps a tab's group and title when it gets a new id", () => {
    const s0 = { ...emptyState(), tabs: { "5": { groupId: "g1", customTitle: "Inbox", url: "https://mail.x" } } };
    const s1 = replaceTab(s0, 5, 77);
    expect(s1.tabs).toEqual({ "77": { groupId: "g1", customTitle: "Inbox", url: "https://mail.x" } });
    expect(replaceTab(s1, 1, 2)).toBe(s1);
  });
});
