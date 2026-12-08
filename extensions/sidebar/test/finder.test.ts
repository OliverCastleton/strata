import { describe, expect, it } from "vitest";
import { asAddress, find, flatRows, groupLine, mergeGroups, type FindTab } from "../src/finder";
import { flattenLib } from "../src/libview";
import type { BNode } from "../src/sync";

const tree = (other: BNode[]): BNode[] => [{ id: "0", title: "", children: [
  { id: "1", title: "Bookmarks bar", folderType: "bookmarks-bar", children: [] },
  { id: "2", title: "Other bookmarks", folderType: "other", children: other },
] }];
const T = tree([
  { id: "10", title: "Thesis", children: [
    { id: "11", title: "Sources", children: [
      { id: "12", title: "Primary sources archive", url: "https://archive.example/p" },
      { id: "13", title: "How to cite a source", url: "https://library.example/cite" },
      { id: "14", title: "Source tracker", url: "https://tracker.example/" },
    ] },
  ] },
  { id: "20", title: "Archive", children: [{ id: "21", title: "Old source list", url: "https://old.example/" }] },
  { id: "30", title: "Le café du coin", url: "https://cafe.example/" },
]);
const MAP: Record<string, string> = { "10": "s10", "11": "s11", "12": "s12", "13": "s13", "14": "s14", "20": "s20", "21": "s21", "30": "s30" };
const META = { s20: { role: "archive" as const }, s12: { note: "Compare before booking" } };
const lib = flattenLib(T, MAP, META);
const tabs: FindTab[] = [
  { id: 1, title: "Sources used in chapter 2", custom: "Source tracker", url: "https://tracker.example", path: ["Thesis", "Sources"] },
  { id: 2, title: "Mail", url: "https://mail.example/", path: [] },
];
const groups = mergeGroups(
  [{ id: "g1", path: ["Thesis", "Sources"], color: "yellow", open: 3 }],
  lib.folders.filter((f) => !f.archived).map((f) => ({ id: f.id, path: [...f.path, f.title], color: f.color, saved: 3 })),
);
const run = (query: string, savedOnly = false) => find({ query, tabs, pages: lib.pages, meta: META, groups, savedOnly });

describe("finder", () => {
  it("sections in order, empty ones hidden", () => {
    const s = run("sourc");
    expect(s.map((x) => x.title)).toEqual(["Open now", "Saved", "Groups", "Web"]);
    expect(run("zzzz").map((x) => x.title)).toEqual(["Web"]);
  });
  it("offers the open tab instead of the saved copy (no duplicate opens)", () => {
    const s = run("tracker");
    const titles = flatRows(s).map((r) => (r.kind === "tab" ? `tab:${r.tab.id}` : r.kind === "saved" ? `saved:${r.page.id}` : r.kind));
    expect(titles[0]).toBe("tab:1");
    expect(titles).not.toContain("saved:14");
  });
  it("a saved page that matches is shown as its open tab even when the tab itself doesn't match", () => {
    const t2: FindTab[] = [{ id: 9, title: "Untitled", url: "https://archive.example/p", path: [] }];
    const s = find({ query: "primary", tabs: t2, pages: lib.pages, meta: META, groups: [] });
    expect(s[0].title).toBe("Open now");
    expect(flatRows(s).some((r) => r.kind === "saved")).toBe(false);
  });
  it("ignores accents", () => {
    expect(flatRows(run("cafe")).some((r) => r.kind === "saved" && r.page.id === "30")).toBe(true);
  });
  it("leaves archived pages out", () => {
    expect(flatRows(run("old source")).some((r) => r.kind === "saved")).toBe(false);
  });
  it("searches notes", () => {
    const rows = flatRows(run("booking"));
    expect(rows[0].kind === "saved" && rows[0].page.id === "12").toBe(true);
  });
  it("Saved only", () => {
    const s = run("sourc", true);
    expect(s.map((x) => x.title)).toEqual(["Saved"]);
  });
  it("merges live and saved groups by path", () => {
    const g = groups.find((x) => x.path.join("/") === "Thesis/Sources")!;
    expect(g.liveId).toBe("g1");
    expect(g.folderId).toBe("11");
    expect(groupLine(g)).toBe("3 open · 3 saved");
  });
  it("a clear address gets a Go to row first", () => {
    expect(run("archive.example/p")[0].title).toBe("Go to");
    expect(asAddress("example.com")).toBe("https://example.com");
    expect(asAddress("localhost:3000/x")).toBe("http://localhost:3000/x");
    expect(asAddress("http://a.b")).toBe("http://a.b");
    expect(asAddress("source tracker")).toBeUndefined();
    expect(asAddress("v1.2")).toBeUndefined();
    expect(asAddress("3.14")).toBeUndefined();
  });
});
