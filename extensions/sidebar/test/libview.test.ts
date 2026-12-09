import { describe, expect, it } from "vitest";
import { DAY, type MetaStore } from "../src/library";
import {
  UndoStack, canSave, columnItems, flattenLib, fold, groupProfiles, matchRank, openedText, parsePath, pickupGroups, reasonText, resolvePath,
  searchPages, suggestGroup, tidyPages, tidyQueue, tidyReason, type TidyPage,
} from "../src/libview";
import type { BNode } from "../src/sync";

const NOW = new Date(2026, 11, 8, 12).getTime();
const START = NOW - 400 * DAY; // Strata began counting long ago, unless a test says otherwise

type N = BNode & { dateAdded?: number; dateLastUsed?: number };
const page = (id: string, title: string, url: string, extra: Partial<N> = {}): N => ({ id, title, url, ...extra });
const folder = (id: string, title: string, children: N[]): N => ({ id, title, children });

function tree(bar: N[], other: N[]): BNode[] {
  return [{ id: "0", title: "", children: [
    { id: "1", title: "Bookmarks bar", folderType: "bookmarks-bar", children: bar },
    { id: "2", title: "Other bookmarks", folderType: "other", children: other },
  ] }];
}
const ids = (t: BNode[]) => {
  const map: Record<string, string> = {};
  const walk = (n: BNode) => {
    if (n.id !== "0" && n.id !== "1" && n.id !== "2") map[n.id] = `s${n.id}`;
    (n.children ?? []).forEach(walk);
  };
  t.forEach(walk);
  return map;
};

const T = tree(
  [page("10", "Loose bar page", "https://bar.example/", { dateAdded: NOW - 2 * DAY })],
  [
    folder("20", "Trip planning", [
      folder("21", "Lodging", [page("22", "Hostels near centre", "https://stay.example/rooms")]),
      page("23", "Train times", "https://rail.example/times"),
    ]),
    folder("30", "Archive", [page("31", "Old thing", "https://old.example/")]),
    page("40", "Loose other page", "https://other.example/", { dateAdded: NOW - DAY }),
  ],
);
const MAP = ids(T);
const META: MetaStore = { s30: { role: "archive" } };

describe("flattenLib", () => {
  const lib = flattenLib(T, MAP, META);
  it("finds groups, Unsorted (newest first) and the Archive by role", () => {
    expect(lib.tops.map((f) => f.title)).toEqual(["Trip planning"]);
    expect(lib.unsorted.map((p) => p.title)).toEqual(["Loose other page", "Loose bar page"]);
    expect(lib.archive?.title).toBe("Archive");
    expect(lib.pages.find((p) => p.id === "31")?.archived).toBe(true);
    expect(lib.pages.find((p) => p.id === "22")?.path).toEqual(["Trip planning", "Lodging"]);
  });
  it("lists subgroups before pages", () => {
    expect(columnItems(lib, "20").map((x) => x.title)).toEqual(["Lodging", "Train times"]);
  });
  it("does not treat a folder named Archive as the Archive without the role", () => {
    expect(flattenLib(T, MAP, {}).archive).toBeUndefined();
  });
});

describe("paths", () => {
  const lib = flattenLib(T, MAP, META);
  it("parses A / B", () => expect(parsePath(" Trip planning / Lodging /")).toEqual(["Trip planning", "Lodging"]));
  it("resolves existing and missing parts", () => {
    expect(resolvePath(lib, ["Trip planning", "Lodging"]).folderId).toBe("21");
    expect(resolvePath(lib, ["Trip planning", "Food"])).toEqual({ parentId: "20", missing: ["Food"] });
    expect(resolvePath(lib, ["New"])).toEqual({ parentId: "2", missing: ["New"] });
    expect(resolvePath(lib, ["Archive"]).missing).toEqual(["Archive"]); // never inside the Archive
  });
  it("refuses browser and extension pages", () => {
    expect(canSave("https://a.example/")).toBe(true);
    expect(canSave("chrome://newtab/")).toBe(false);
    expect(canSave("chrome-extension://abc/library.html")).toBe(false);
    expect(canSave(undefined)).toBe(false);
  });
});

describe("search", () => {
  it("ignores case and accents and needs every word", () => {
    expect(fold("Café ÉTÉ")).toBe("cafe ete");
    expect(matchRank({ title: "Le café du coin" }, "cafe")).toBeGreaterThanOrEqual(0);
    expect(matchRank({ title: "Le café du coin" }, "cafe tea")).toBe(-1);
    expect(matchRank({ title: "Hostels", note: "near the station", url: "https://stay.example" }, "station stay")).toBeGreaterThanOrEqual(0);
  });
  it("ranks title start, title word, title, note, group, address", () => {
    const q = "rail";
    expect(matchRank({ title: "Rail times" }, q)).toBe(0);
    expect(matchRank({ title: "Night rail" }, q)).toBe(1);
    expect(matchRank({ title: "Guardrails" }, q)).toBe(2);
    expect(matchRank({ title: "x", note: "by rail" }, q)).toBe(3);
    expect(matchRank({ title: "x", group: "Trip / rail" }, q)).toBe(4);
    expect(matchRank({ title: "x", url: "https://rail.example" }, q)).toBe(5);
  });
  it("orders ties by last opened, then newest saved", () => {
    const lib = flattenLib(tree([], [
      page("1a", "Rail A", "https://a.example", { dateAdded: 5 }),
      page("1b", "Rail B", "https://b.example", { dateAdded: 9 }),
      page("1c", "Rail C", "https://c.example", { dateAdded: 1 }),
    ]), { "1a": "a", "1b": "b", "1c": "c" }, { c: { lastOpenedAt: 100 } });
    expect(searchPages(lib.pages, { c: { lastOpenedAt: 100 } }, "rail").map((p) => p.title)).toEqual(["Rail C", "Rail B", "Rail A"]);
  });
});

describe("suggested group", () => {
  const t = tree([], [
    folder("g1", "Thesis", [page("p1", "Statistics primer", "https://stats.example/a"), page("p2", "Regression notes", "https://notes.example/r")]),
    folder("g2", "Cooking", [page("p3", "Bread recipes", "https://food.example/bread")]),
    page("u1", "Statistics lecture series", "https://stats.example/lectures"),
    page("u2", "Something unrelated", "https://random.example/"),
  ]);
  const lib = flattenLib(t, ids(t), {});
  const prof = groupProfiles(lib);
  it("suggests the group with the same site and shared words", () => {
    expect(suggestGroup({ id: "u1", url: "https://stats.example/lectures", title: "Statistics lecture series" }, prof)).toBe("g1");
  });
  it("suggests nothing below 3 points", () => {
    expect(suggestGroup({ id: "u2", url: "https://random.example/", title: "Something unrelated" }, prof)).toBeUndefined();
  });
  it("needs 1.5 times the second best", () => {
    const t2 = tree([], [
      folder("a", "Bread", [page("a1", "x", "https://food.example/1")]),
      folder("b", "Baking", [page("b1", "y", "https://food.example/2")]),
    ]);
    expect(suggestGroup({ url: "https://food.example/3", title: "zzz" }, groupProfiles(flattenLib(t2, ids(t2), {})))).toBeUndefined();
  });
  it("doesn't count a page's own copy", () => {
    expect(suggestGroup({ id: "p3", url: "https://food.example/bread", title: "Bread recipes" }, prof)).toBeUndefined();
  });
});

describe("Tidy eligibility", () => {
  const base = (over: Partial<TidyPage> = {}): TidyPage => ({ sid: "x", dateAdded: NOW - 300 * DAY, groupSids: [], archived: false, ...over });

  it("1: failed to load", () => {
    expect(tidyReason(base(), { x: { brokenAt: NOW - DAY, opens: 3, lastOpenedAt: NOW - DAY } }, NOW, START)?.kind).toBe("broken");
  });
  it("2: good-until date passed (not on the day itself)", () => {
    expect(tidyReason(base(), { x: { until: "2026-11-03", opens: 2, lastOpenedAt: NOW - DAY } }, NOW, START)?.kind).toBe("until");
    expect(tidyReason(base(), { x: { until: "2026-12-08", opens: 2, lastOpenedAt: NOW - DAY } }, NOW, START)).toBeUndefined();
  });
  it("3: never opened and saved 60+ days ago", () => {
    expect(tidyReason(base({ dateAdded: NOW - 61 * DAY }), {}, NOW, START)?.kind).toBe("never");
    expect(tidyReason(base({ dateAdded: NOW - 59 * DAY }), {}, NOW, START)).toBeUndefined();
  });
  it("4: opened once, 120+ days ago", () => {
    expect(tidyReason(base(), { x: { opens: 1, lastOpenedAt: NOW - 121 * DAY } }, NOW, START)?.kind).toBe("once");
    expect(tidyReason(base(), { x: { opens: 1, lastOpenedAt: NOW - 100 * DAY } }, NOW, START)).toBeUndefined();
  });
  it("5: not opened for 120+ days", () => {
    expect(tidyReason(base(), { x: { opens: 4, lastOpenedAt: NOW - 130 * DAY } }, NOW, START)?.kind).toBe("stale");
    expect(tidyReason(base({ dateLastUsed: NOW - 130 * DAY }), {}, NOW, START)?.kind).toBe("stale");
  });
  it("Keep snoozes for 180 days", () => {
    expect(tidyReason(base(), { x: { keptAt: NOW - 179 * DAY } }, NOW, START)).toBeUndefined();
    expect(tidyReason(base(), { x: { keptAt: NOW - 181 * DAY } }, NOW, START)?.kind).toBe("never");
  });
  it("Never suggest on a parent group applies to its subgroups", () => {
    expect(tidyReason(base({ groupSids: ["top", "sub"] }), { top: { noTidy: true } }, NOW, START)).toBeUndefined();
    expect(tidyReason(base({ groupSids: ["top", "sub"] }), { other: { noTidy: true } }, NOW, START)?.kind).toBe("never");
  });
  it("archived pages never qualify", () => {
    expect(tidyReason(base({ archived: true }), { x: { brokenAt: 1 } }, NOW, START)).toBeUndefined();
  });
  it("old bookmarks without tracking data: not before 60 watched days, and never 'Never opened'", () => {
    const start = NOW - 30 * DAY; // Strata started counting a month ago
    const old = base({ dateAdded: NOW - 240 * DAY });
    expect(tidyReason(old, {}, NOW, start)).toBeUndefined();
    const later = NOW + 31 * DAY;
    const r = tidyReason(old, {}, later, start);
    expect(r?.kind).toBe("old");
    expect(reasonText(r!, later)).toMatch(/^Saved .* ago$/);
    expect(reasonText(r!, later)).not.toMatch(/Never/);
    // Chromium's own last-used date wins when there is one.
    expect(tidyReason(base({ dateAdded: NOW - 240 * DAY, dateLastUsed: NOW - 200 * DAY }), {}, NOW, start)?.kind).toBe("stale");
  });
  it("orders by reason, then oldest", () => {
    const pages = [
      base({ sid: "a", dateAdded: NOW - 70 * DAY }),
      base({ sid: "b", dateAdded: NOW - 90 * DAY }),
      base({ sid: "c" }),
    ];
    const q = tidyQueue(pages, { c: { brokenAt: 1, opens: 1, lastOpenedAt: NOW } }, NOW, START);
    expect(q.map((x) => x.page.sid)).toEqual(["c", "b", "a"]);
  });
  it("uses group stable ids from the library", () => {
    const lib = flattenLib(T, MAP, { ...META, s20: { noTidy: true } });
    const pages = tidyPages(lib);
    expect(pages.find((p) => p.id === "22")?.groupSids).toEqual(["s20", "s21"]);
    expect(tidyQueue(pages, { ...META, s20: { noTidy: true } }, NOW, START).some((x) => x.page.id === "22")).toBe(false);
  });
});

describe("texts", () => {
  it("reason lines", () => {
    expect(reasonText({ code: 2, kind: "until", until: "2026-11-03" }, NOW)).toBe("Good until 3 Nov, now past");
    expect(reasonText({ code: 3, kind: "never", since: NOW - 150 * DAY }, NOW)).toBe("Never opened in 5 months");
    expect(reasonText({ code: 4, kind: "once", at: new Date(2026, 6, 10).getTime() }, NOW)).toBe("Opened once, in July");
  });
  it("Opened column is honest about old bookmarks", () => {
    expect(openedText({ dateAdded: START - DAY }, undefined, START, NOW)).toBe("—");
    expect(openedText({ dateAdded: START + DAY }, undefined, START, NOW)).toBe("Never");
    expect(openedText({ dateAdded: START + DAY }, { opens: 1, lastOpenedAt: NOW }, START, NOW)).toBe("Once");
  });
});

describe("UndoStack", () => {
  it("keeps the last 20", () => {
    const u = new UndoStack<number>(20);
    for (let i = 0; i < 25; i++) u.push(i);
    expect(u.size).toBe(20);
    expect(u.pop()).toBe(24);
  });
});

describe("pick up where you left off", () => {
  const t = tree([], [
    folder("g1", "Trip", [page("p1", "Trains", "https://rail.example/", { dateAdded: 10 }), folder("g2", "Lodging", [page("p2", "Hostel", "https://stay.example/", { dateAdded: 20 })])]),
    folder("g3", "Thesis", [page("p3", "Stats", "https://stats.example/", { dateAdded: 5 })]),
    folder("g4", "Empty", []),
    folder("ar", "Archive", [folder("g5", "Old", [page("p5", "Old", "https://old.example/", { dateAdded: 99 })])]),
  ]);
  const map = ids(t);
  it("ranks groups with pages by their latest opened or saved page, skips empty and archived groups", () => {
    const meta: MetaStore = { sar: { role: "archive" } };
    const lib = flattenLib(t, map, meta);
    expect(pickupGroups(lib, meta).map((g) => [g.name, g.count])).toEqual([["Lodging", 1], ["Trip", 2], ["Thesis", 1]]);
  });
  it("uses Strata's opened time and stops at the limit", () => {
    const meta: MetaStore = { sar: { role: "archive" }, sp3: { lastOpenedAt: 1000 } };
    const lib = flattenLib(t, map, meta);
    expect(pickupGroups(lib, meta, 2).map((g) => g.name)).toEqual(["Thesis", "Lodging"]);
  });
  it("shares only id, name, count and colour", () => {
    const lib = flattenLib(t, map, {});
    expect(Object.keys(pickupGroups(lib, {})[0]).sort()).toEqual(["color", "count", "id", "name"]);
  });
});
