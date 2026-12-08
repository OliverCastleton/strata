import { describe, expect, it } from "vitest";
import {
  canon, checkServer, flattenBookmarks, groupItems, lastSyncText, localChanges, localRoots, nextBase,
  isKnownKind, metaItems, normalizeSyncState, parentsFirst, remoteToApply, type BNode, type Row,
} from "../src/sync";

const tree: BNode[] = [{
  id: "0", title: "", children: [
    { id: "1", title: "Bookmarks bar", folderType: "bookmarks-bar", children: [
      { id: "10", title: "Soros", url: "https://soros.local", index: 0 },
      { id: "11", title: "Uni", index: 1, children: [{ id: "12", title: "Moodle", url: "https://m.uni", index: 0 }] },
    ] },
    { id: "2", title: "Other bookmarks", folderType: "other", children: [{ id: "20", title: "Managed", url: "https://x", unmodifiable: "managed" }] },
    { id: "3", title: "Mobile bookmarks", children: [] },
  ],
}];

let n = 0;
const ids = () => `s${++n}`;
const row = (id: string, data: unknown, extra: Partial<Row> = {}): Row =>
  ({ kind: "bookmark", id, data, deleted: false, changed_at: "2026-12-07T10:00:00Z", device: "PC", seq: 1, ...extra });

describe("sync", () => {
  it("flattens bookmarks under the three roots and keeps sync ids stable", () => {
    n = 0;
    const a = flattenBookmarks(tree, {}, ids);
    expect(a.items.map((i) => i.data)).toEqual([
      { parent: "root-bar", index: 0, title: "Soros", url: "https://soros.local" },
      { parent: "root-bar", index: 1, title: "Uni" },
      { parent: "s2", index: 0, title: "Moodle", url: "https://m.uni" },
    ]);
    expect(a.map).toEqual({ "10": "s1", "11": "s2", "12": "s3" });
    expect(flattenBookmarks(tree, a.map, ids).map).toEqual(a.map);
    expect(localRoots(tree)).toEqual({ "root-bar": "1", "root-other": "2", "root-mobile": "3" });
  });

  it("fingerprints ignore key order (the server's jsonb reorders keys)", () => {
    expect(canon({ b: 1, a: [{ y: 2, x: null }] })).toBe(canon({ a: [{ x: null, y: 2 }], b: 1 }));
    expect(canon({ a: 1, u: undefined })).toBe(canon({ a: 1 }));
  });

  it("pushes only what changed, with the time it changed, and tombstones for what's gone", () => {
    n = 0;
    const { items } = flattenBookmarks(tree, {}, ids);
    const st = normalizeSyncState({ base: { "bookmark:s1": canon(items[0].data), "bookmark:gone": "x" }, dirty: { "bookmark:s2": 0 } });
    const ch = localChanges(items, st, Date.parse("2026-12-07T12:00:00Z"));
    expect(ch.map((c) => [c.id, c.deleted, c.changed_at])).toEqual([
      ["s2", false, "1970-01-01T00:00:00.000Z"],
      ["s3", false, "2026-12-07T12:00:00.000Z"],
      ["gone", true, "2026-12-07T12:00:00.000Z"],
    ]);
  });

  it("applies only server rows that differ from what we have", () => {
    const base = { "bookmark:a": canon({ title: "A" }), "bookmark:b": canon({ title: "B" }) };
    const rows = [row("a", { title: "A" }), row("b", { title: "B2" }), row("c", null, { deleted: true }), row("a2", null, { deleted: true, id: "a" })];
    expect(remoteToApply(rows, base).map((r) => r.id)).toEqual(["b", "a"]);
  });

  it("works out the new base, leaving out pushes that lost", () => {
    const pushed = [
      { kind: "bookmark" as const, id: "a", data: { t: 1 }, deleted: false, changed_at: "" },
      { kind: "bookmark" as const, id: "b", data: { t: 2 }, deleted: false, changed_at: "" },
      { kind: "group" as const, id: "g", deleted: true, changed_at: "" },
    ];
    const out = nextBase({ "group:g": "x", "bookmark:b": "old" }, pushed, ["bookmark:b"], [row("c", { t: 3 })]);
    expect(out).toEqual({ "bookmark:a": canon({ t: 1 }), "bookmark:b": "old", "bookmark:c": canon({ t: 3 }) });
  });

  it("creates folders before what's inside them", () => {
    const rows = [
      row("child", { parent: "folder", index: 0, title: "c", url: "u" }),
      row("orphan", { parent: "nowhere", index: 0, title: "o", url: "u" }),
      row("b2", { parent: "root-bar", index: 2, title: "b2", url: "u" }),
      row("folder", { parent: "root-bar", index: 1, title: "f" }),
      row("dead", null, { deleted: true }),
      row("inKnown", { parent: "known", index: 0, title: "k", url: "u" }),
    ];
    expect(parentsFirst(rows, (s) => s === "known").map((r) => r.id)).toEqual(["inKnown", "folder", "b2", "child", "orphan"]);
  });

  it("saved groups sync as whole items", () => {
    const g = { id: "g1", savedAt: 5, root: { name: "Uni", color: "blue" as const, tabs: [], children: [] } };
    expect(groupItems([g])).toEqual([{ kind: "group", id: "g1", data: g }]);
  });

  it("checks the server address", () => {
    expect(checkServer("soros.example.ts.net/")).toEqual({ ok: true, server: "https://soros.example.ts.net" });
    expect(checkServer("http://localhost:8000")).toEqual({ ok: true, server: "http://localhost:8000" });
    expect(checkServer("http://soros.example").ok).toBe(false);
    expect(checkServer(" ").ok).toBe(false);
  });

  it("describes the last sync", () => {
    const now = 10 * 60_000;
    expect(lastSyncText(undefined, now)).toBe("Not synced yet");
    expect(lastSyncText({ at: now - 3 * 60_000, ok: true, sent: 1, got: 0 }, now)).toBe("Synced 3 min ago");
    expect(lastSyncText({ at: now, ok: false, error: "offline", sent: 0, got: 0 }, now)).toBe("Sync failed just now: offline");
  });
});

describe("rows of kinds this build doesn't know", () => {
  // A newer Strata may sync other kinds. This build must leave them alone, never send them back as deleted.
  const meta = { kind: "future", id: "abc", data: { note: "n" }, deleted: false, changed_at: "2026-12-07T10:00:00Z", device: "PC", seq: 2 } as unknown as Row;

  it("knows bookmark, group and meta only", () => {
    expect(isKnownKind("bookmark")).toBe(true);
    expect(isKnownKind("group")).toBe(true);
    expect(isKnownKind("meta")).toBe(true);
    expect(isKnownKind("future")).toBe(false);
  });

  it("pulls an unknown row, then pushes no change for it", () => {
    const state = normalizeSyncState({});
    const todo = remoteToApply([meta], state.base);
    expect(todo).toEqual([]);
    const base = nextBase(state.base, [], [], [meta]);
    expect(base).toEqual({});
    expect(localChanges([], { ...state, base }, Date.now())).toEqual([]);
  });

  it("never tombstones an unknown kind an earlier build already recorded", () => {
    const state = normalizeSyncState({ base: { "future:abc": canon({ note: "n" }) } });
    expect(localChanges([], state, Date.now())).toEqual([]);
    expect(nextBase(state.base, [], [], [])).toEqual({});
  });

  it("ignores an unknown tombstone", () => {
    const gone = { ...meta, deleted: true } as Row;
    expect(remoteToApply([gone], { "future:abc": "x" })).toEqual([]);
  });
});

describe("library metadata items", () => {
  it("syncs non-empty entries by sync id", () => {
    expect(metaItems({ a: { note: "x" }, b: {} })).toEqual([{ kind: "meta", id: "a", data: { note: "x" } }]);
  });
});
