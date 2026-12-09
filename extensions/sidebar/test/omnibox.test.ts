import { describe, expect, it } from "vitest";
import { escapeXml, omniboxGroups, omniboxRows, pickGroup, rankGroups } from "../src/omnibox";
import { flattenLib } from "../src/libview";
import { emptyState, type State, type TabInfo } from "../src/model";
import type { BNode } from "../src/sync";

const T: BNode[] = [{ id: "0", title: "", children: [
  { id: "1", title: "Bookmarks bar", folderType: "bookmarks-bar", children: [] },
  { id: "2", title: "Other bookmarks", folderType: "other", children: [
    { id: "10", title: "Thesis", children: [
      { id: "11", title: "Sources", children: [
        { id: "12", title: "Primary sources archive", url: "https://archive.example/p" },
        { id: "13", title: "How to cite a source", url: "https://library.example/cite" },
      ] },
    ] },
    { id: "20", title: "Archive", children: [{ id: "21", title: "Old trip", children: [{ id: "22", title: "x", url: "https://x.example/" }] }] },
    { id: "30", title: "Trips & <plans>", children: [{ id: "31", title: "Rome", url: "https://rome.example/" }] },
  ] },
] }];
const MAP: Record<string, string> = { "10": "s10", "11": "s11", "12": "s12", "13": "s13", "20": "s20", "21": "s21", "22": "s22", "30": "s30", "31": "s31" };
const lib = flattenLib(T, MAP, { s20: { role: "archive" as const } });

function state(): State {
  const s = emptyState();
  s.groups = {
    g1: { id: "g1", name: "Thesis", color: "yellow", parentId: null, collapsed: true, windowId: 1, order: 0 },
    g2: { id: "g2", name: "Sources", color: "blue", parentId: "g1", collapsed: false, windowId: 1, order: 1 },
    g3: { id: "g3", name: "Shopping", color: "red", parentId: null, collapsed: false, windowId: 1, order: 2 },
  };
  s.tabs = { "1": { groupId: "g2", url: "" }, "2": { groupId: "g2", url: "" }, "3": { groupId: "g1", url: "" } };
  return s;
}
const tab = (id: number): TabInfo => ({ id, windowId: 1, index: id, title: `t${id}`, url: `https://t${id}.example/`, active: false, pinned: false });
const tabs = [tab(1), tab(2), tab(3), tab(4)];
const groups = omniboxGroups(state(), tabs, lib);

describe("omniboxGroups", () => {
  it("merges live and saved groups by path and counts subgroup tabs", () => {
    const thesis = groups.find((g) => g.path.join("/") === "Thesis")!;
    expect(thesis.open).toBe(3);
    expect(thesis.liveId).toBe("g1");
    expect(thesis.folderId).toBe("10");
    const sources = groups.find((g) => g.path.join("/") === "Thesis/Sources")!;
    expect(sources).toMatchObject({ open: 2, saved: 2, liveId: "g2", folderId: "11" });
  });
  it("leaves out the archive", () => {
    expect(groups.some((g) => g.path.includes("Archive") || g.path.includes("Old trip"))).toBe(false);
  });
});

describe("omniboxRows", () => {
  it("returns nothing for empty text", () => {
    expect(omniboxRows("  ", groups)).toEqual([]);
  });
  it("caps at two rows, best match first", () => {
    const rows = omniboxRows("s", groups);
    expect(rows.length).toBeLessThanOrEqual(2);
    expect(rankGroups("sources", groups)[0].path).toEqual(["Thesis", "Sources"]);
  });
  it("uses the path as content and escapes the description", () => {
    const [row] = omniboxRows("trips", groups);
    expect(row.content).toBe("Trips & <plans>");
    expect(row.description).toBe("<match>Trips &amp; &lt;plans&gt;</match> <dim>1 saved</dim>");
    const [src] = omniboxRows("sources", groups);
    expect(src.description).toBe("<match>Sources</match> <dim>Thesis · 2 open · 2 saved</dim>");
  });
});

describe("pickGroup", () => {
  it("takes the exact path first, else the best match", () => {
    expect(pickGroup("Thesis / Sources", groups)?.liveId).toBe("g2");
    expect(pickGroup("shop", groups)?.liveId).toBe("g3");
    expect(pickGroup("nothing like it", groups)).toBeUndefined();
    expect(pickGroup("", groups)).toBeUndefined();
  });
});

describe("escapeXml", () => {
  it("escapes all five characters", () => {
    expect(escapeXml(`<a href="x">'&'</a>`)).toBe("&lt;a href=&quot;x&quot;&gt;&apos;&amp;&apos;&lt;/a&gt;");
  });
});
