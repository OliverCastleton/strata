import { describe, expect, it } from "vitest";
import {
  DAY, archiveFolders, folderColor, normalizeUrl, openInfo, planGroup, planMigration, recordOpen, rekey, topGroups, urlIndex,
  type LibOp, type MetaStore,
} from "../src/library";
import { flattenBookmarks, type BNode } from "../src/sync";
import type { SavedGroup } from "../src/model";

// ---------------------------------------------------------------- a tiny fake browser

interface Client {
  tree: BNode[];
  map: Record<string, string>; // local id -> sync id
  next: number;
}

function client(): Client {
  return {
    tree: [{ id: "0", title: "", children: [
      { id: "1", title: "Bookmarks bar", folderType: "bookmarks-bar", children: [] },
      { id: "2", title: "Other bookmarks", folderType: "other", children: [] },
    ] }],
    map: {},
    next: 100,
  };
}

function find(tree: BNode[], id: string): BNode | undefined {
  for (const n of tree) {
    if (n.id === id) return n;
    const hit = find(n.children ?? [], id);
    if (hit) return hit;
  }
  return undefined;
}

function apply(c: Client, ops: LibOp[]): void {
  const bySid = new Map(Object.entries(c.map).map(([l, s]) => [s, l]));
  for (const op of ops) {
    const parentId = "local" in op.parent ? op.parent.local : bySid.get(op.parent.sid)!;
    const parent = find(c.tree, parentId)!;
    const id = String(c.next++);
    const node: BNode = op.kind === "folder" ? { id, title: op.title, children: [] } : { id, title: op.title, url: op.url };
    (parent.children ??= []).push(node);
    c.map[id] = op.sid;
    bySid.set(op.sid, id);
  }
}

function migrate(c: Client, saved: SavedGroup[], done: string[] = []): number {
  let n = 0;
  // One group at a time against the current tree, as the worker does.
  for (const g of saved) {
    const { plans } = planMigration(c.tree, c.map, [g], done);
    for (const p of plans) {
      apply(c, p.plan.ops);
      n += p.plan.ops.length;
    }
  }
  return n;
}

/** Everything a client would sync, as "sid:title:parentSid". */
function items(c: Client): string[] {
  const { items } = flattenBookmarks(c.tree, c.map, () => "new");
  return items.map((i) => `${i.id}:${(i.data as { title: string }).title}`).sort();
}

/** Pull a server's items into a client by sync id (what sync-worker does). */
function pull(c: Client, from: Client): void {
  const have = new Set(Object.values(c.map));
  const walk = (src: BNode, dstParent: BNode) => {
    for (const ch of src.children ?? []) {
      const sid = from.map[ch.id];
      let dst = Object.entries(c.map).find(([, s]) => s === sid)?.[0];
      if (!dst || !have.has(sid)) {
        const id = String(c.next++);
        const node: BNode = ch.url ? { id, title: ch.title, url: ch.url } : { id, title: ch.title, children: [] };
        (dstParent.children ??= []).push(node);
        c.map[id] = sid;
        have.add(sid);
        dst = id;
      }
      if (!ch.url) walk(ch, find(c.tree, dst)!);
    }
  };
  walk(find(from.tree, "2")!, find(c.tree, "2")!);
  walk(find(from.tree, "1")!, find(c.tree, "1")!);
}

const saved: SavedGroup[] = [
  {
    id: "g1", savedAt: 1,
    root: {
      name: "Thesis", color: "blue",
      tabs: [{ url: "https://a.example/x", title: "A" }, { url: "https://b.example/", title: "B", customTitle: "Bee" }],
      children: [{ name: "Sources", color: "yellow", tabs: [{ url: "https://c.example/", title: "C" }], children: [] }],
    },
  },
  { id: "g2", savedAt: 2, root: { name: "Trip", color: "green", tabs: [{ url: "https://d.example/", title: "D" }], children: [] } },
];

describe("addresses", () => {
  it("normalizes for 'already saved' and keeps routes", () => {
    expect(normalizeUrl("https://Example.COM/path/?utm_source=x&a=1#top")).toBe("https://example.com/path/?a=1");
    expect(normalizeUrl("https://example.com/path/")).toBe("https://example.com/path");
    expect(normalizeUrl("https://app.example/#/inbox")).toBe("https://app.example/#/inbox");
    expect(normalizeUrl("https://app.example/#!/x")).toBe("https://app.example/#!/x");
  });

  it("indexes saved pages by normalized address", () => {
    const c = client();
    migrate(c, saved);
    const idx = urlIndex(c.tree, c.map);
    expect(idx.get("https://a.example/x")).toEqual(["m-g1--t0"]);
    expect(idx.get(normalizeUrl("https://b.example/?utm_medium=y"))).toEqual(["m-g1--t1"]);
  });
});

describe("opens", () => {
  const now = new Date(2026, 11, 8, 12).getTime();

  it("counts at most once a day", () => {
    let s: MetaStore = {};
    s = recordOpen(s, "b", now);
    const same = recordOpen(s, "b", now + 3_600_000);
    expect(same).toBe(s);
    s = recordOpen(s, "b", now + DAY);
    expect(s.b.opens).toBe(2);
    expect(s.b.trackedSince).toBe(now);
  });

  it("never says 'never opened' about a bookmark older than the counting", () => {
    const start = now - 10 * DAY;
    expect(openInfo({ dateAdded: now - 300 * DAY }, undefined, start)).toEqual({ kind: "unknown", savedAt: now - 300 * DAY });
    expect(openInfo({ dateAdded: now - 300 * DAY, dateLastUsed: now - 2 * DAY }, undefined, start)).toEqual({ kind: "last", at: now - 2 * DAY });
    expect(openInfo({ dateAdded: now - DAY }, undefined, start)).toEqual({ kind: "never" });
    expect(openInfo({ dateAdded: now - 300 * DAY }, { opens: 1, lastOpenedAt: now }, start)).toEqual({ kind: "once", at: now });
    expect(openInfo({ dateAdded: now - 300 * DAY }, { opens: 4, lastOpenedAt: now }, start)).toEqual({ kind: "last", at: now });
  });
});

describe("folders and meta", () => {
  it("derives a stable colour from the name unless one is stored", () => {
    expect(folderColor("Thesis")).toBe(folderColor(" thesis "));
    expect(folderColor("Thesis", { color: "red" })).toBe("red");
    expect(folderColor("Anything")).not.toBe("grey");
  });

  it("re-keys metadata", () => {
    expect(rekey({ a: { note: "n" } }, "a", "b")).toEqual({ b: { note: "n" } });
    expect(rekey({ a: { note: "n" } }, "x", "b")).toEqual({ a: { note: "n" } });
  });

  it("finds the Archive by role, not by name", () => {
    const c = client();
    apply(c, [{ kind: "folder", sid: "arch", parent: { local: "2" }, title: "Archive" }, { kind: "folder", sid: "fake", parent: { local: "2" }, title: "Archive" }]);
    const meta: MetaStore = { arch: { role: "archive" } };
    expect(archiveFolders(c.tree, c.map, meta).map((f) => c.map[f.id])).toEqual(["arch"]);
    expect(topGroups(c.tree, c.map, meta).map((f) => c.map[f.id])).toEqual(["fake"]);
  });
});

describe("saved groups move into the library", () => {
  it("creates folders and pages, custom titles winning, colours kept", () => {
    const c = client();
    const { plans } = planMigration(c.tree, c.map, saved.slice(0, 1), []);
    expect(plans[0].plan.ops.map((o) => `${o.kind}:${o.title}`)).toEqual(["folder:Thesis", "bookmark:A", "bookmark:Bee", "folder:Sources", "bookmark:C"]);
    expect(plans[0].plan.colors).toEqual({ "m-g1-": "blue", "m-g1-0": "yellow" });
  });

  it("running it twice changes nothing", () => {
    const c = client();
    expect(migrate(c, saved)).toBe(7);
    const before = items(c);
    expect(migrate(c, saved)).toBe(0); // even without the "done" list
    expect(migrate(c, saved, ["g1", "g2"])).toBe(0);
    expect(items(c)).toEqual(before);
  });

  it("merges into an existing folder with the same path, adding only missing addresses", () => {
    const c = client();
    apply(c, [
      { kind: "folder", sid: "old", parent: { local: "1" }, title: "Thesis" },
      { kind: "bookmark", sid: "oldA", parent: { sid: "old" }, title: "A (kept)", url: "https://a.example/x/" },
    ]);
    migrate(c, saved.slice(0, 1));
    const thesis = find(c.tree, "1")!.children![0];
    expect(thesis.children!.map((x) => x.title)).toEqual(["A (kept)", "Bee", "Sources"]);
    expect(find(c.tree, "2")!.children).toEqual([]);
  });

  it("two machines end with one copy of each group, whichever migrates first", () => {
    // Both migrate offline, then sync: the same ids merge.
    const a = client(), b = client();
    migrate(a, saved);
    migrate(b, saved);
    expect(items(a)).toEqual(items(b));
    pull(b, a);
    expect(items(b)).toEqual(items(a));

    // One migrates and syncs, the other pulls first and then migrates: nothing new.
    const c = client(), d = client();
    migrate(c, saved);
    pull(d, c);
    expect(migrate(d, saved)).toBe(0);
    expect(items(d)).toEqual(items(c));
  });

  it("plans a live group with fresh ids when saving", () => {
    const c = client();
    let n = 0;
    const plan = planGroup(c.tree, c.map, saved[1].root, () => `s${++n}`);
    expect(plan.ops.map((o) => o.sid)).toEqual(["s1", "s2"]);
  });
});

describe("reading the library back", () => {
  it("turns a folder into a group tree and finds loose pages", async () => {
    const { folderToNode, unsortedPages } = await import("../src/library");
    const c = client();
    migrate(c, saved.slice(0, 1));
    apply(c, [{ kind: "bookmark", sid: "loose", parent: { local: "2" }, title: "Loose", url: "https://e.example/" }]);
    const thesis = find(c.tree, "2")!.children![0];
    const node = folderToNode(thesis, c.map, { "m-g1-": { color: "blue" } });
    expect(node).toMatchObject({ name: "Thesis", color: "blue", tabs: [{ title: "A" }, { title: "Bee" }], children: [{ name: "Sources", tabs: [{ title: "C" }] }] });
    expect(unsortedPages(c.tree).map((p) => p.title)).toEqual(["Loose"]);
  });
});
