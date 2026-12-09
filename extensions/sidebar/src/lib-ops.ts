// The library's changes, made only here in the background worker (design/spec/03, 04, 09): saving a page,
// moving, archiving and restoring, deleting with a snapshot that Undo puts back exactly, renaming and
// notes. Pages send LIB_OP messages (libproto.ts).

import { load } from "./store";
import { META_KEY, normalizeMeta, normalizeUrl, urlIndex, type Meta, type MetaStore } from "./library";
import { canSave, flattenLib, isPage, resolvePath, type Lib, type LibFolder } from "./libview";
import { CARD_KEY, RECENT_KEY, type Dest, type LibRequest, type LibResponse, type Place, type SaveCard, type Snap } from "./libproto";
import { addIds, ensureIds, newSyncId } from "./sync-worker";
import { forgetIndex, updateMeta } from "./library-worker";
import { delThumbs, getThumb, putThumb, shrink, thumbKeys } from "./thumbs";
import type { Color } from "./model";
import type { BNode } from "./sync";

async function readMetaStore(): Promise<MetaStore> {
  return normalizeMeta((await chrome.storage.local.get(META_KEY))[META_KEY]);
}

async function readLib(): Promise<{ lib: Lib; map: Record<string, string>; tree: BNode[] }> {
  const map = await ensureIds();
  const tree = (await chrome.bookmarks.getTree()) as BNode[];
  const meta = await readMetaStore();
  return { lib: flattenLib(tree, map, meta), map, tree };
}

async function create(parentId: string, title: string, url?: string, index?: number): Promise<{ id: string; sid: string }> {
  const n = await chrome.bookmarks.create({ parentId, title, ...(url ? { url } : {}), ...(index !== undefined ? { index } : {}) });
  const sid = newSyncId();
  await addIds({ [n.id]: sid });
  forgetIndex();
  return { id: n.id, sid };
}

/** The folder for a path of names, creating what is missing (new top-level groups go under Other bookmarks). */
async function ensureFolder(path: string[], colors: (Color | undefined)[] = []): Promise<string> {
  const { lib } = await readLib();
  const r = resolvePath(lib, path);
  if (r.folderId) return r.folderId;
  let parent = r.parentId;
  const offset = path.length - r.missing.length;
  for (let i = 0; i < r.missing.length; i++) {
    const made = await create(parent, r.missing[i]);
    const color = colors[offset + i];
    if (color) await setMeta(made.sid, { color });
    parent = made.id;
  }
  return parent;
}

/** The Archive folder (found by its meta role), created under Other bookmarks if missing. Duplicates from sync are merged. */
async function ensureArchive(): Promise<string> {
  const { lib } = await readLib();
  const all = lib.folders.filter((f) => f.isArchive);
  if (all.length) {
    const [keep, ...extra] = all;
    for (const x of extra) {
      for (const k of lib.kids.get(x.id) ?? []) await chrome.bookmarks.move(k.id, { parentId: keep.id });
      await chrome.bookmarks.remove(x.id).catch(() => {});
    }
    return keep.id;
  }
  const made = await create(lib.roots["root-other"], "Archive");
  await setMeta(made.sid, { role: "archive" });
  return made.id;
}

async function destFolder(dest: Dest): Promise<string> {
  if ("folderId" in dest) return dest.folderId;
  if ("archive" in dest) return ensureArchive();
  if ("unsorted" in dest) return (await readLib()).lib.roots["root-other"];
  return ensureFolder(dest.path, dest.colors);
}

async function setMeta(sid: string, patch: { [K in keyof Meta]?: Meta[K] | null }): Promise<void> {
  if (!sid) return;
  await updateMeta((s) => {
    const cur: Record<string, unknown> = { ...(s[sid] ?? {}) };
    let changed = false;
    for (const [k, v] of Object.entries(patch)) {
      if (v === null || v === undefined || v === "") {
        if (k in cur) {
          delete cur[k];
          changed = true;
        }
      } else if (cur[k] !== v) {
        cur[k] = v;
        changed = true;
      }
    }
    if (!changed) return s;
    const next = { ...s };
    if (Object.keys(cur).length) next[sid] = cur as Meta;
    else delete next[sid];
    return next;
  });
}

async function noteRecent(folderId: string): Promise<void> {
  const map = await ensureIds();
  const sid = map[folderId];
  if (!sid) return;
  const got = ((await chrome.storage.local.get(RECENT_KEY))[RECENT_KEY] as string[] | undefined) ?? [];
  await chrome.storage.local.set({ [RECENT_KEY]: [sid, ...got.filter((x) => x !== sid)].slice(0, 6) });
}

// ---------------------------------------------------------------- saving

/** The tab's group path and colours in the sidebar model, outermost first. */
async function tabGroupPath(tabId: number): Promise<{ path: string[]; colors: Color[]; custom?: string }> {
  const s = await load();
  const meta = s.tabs[String(tabId)];
  const path: string[] = [];
  const colors: Color[] = [];
  let g = meta?.groupId ? s.groups[meta.groupId] : undefined;
  const seen = new Set<string>();
  while (g && !seen.has(g.id)) {
    seen.add(g.id);
    path.unshift(g.name);
    colors.unshift(g.color);
    g = g.parentId ? s.groups[g.parentId] : undefined;
  }
  return { path, colors, custom: meta?.customTitle };
}

async function save(req: Extract<LibRequest, { op: "save" }>): Promise<LibResponse> {
  let url = req.url;
  let title = req.title;
  let windowId = req.windowId;
  let tabPath: string[] = [];
  let tabColors: Color[] = [];
  if (req.tabId !== undefined) {
    const tab = await chrome.tabs.get(req.tabId);
    const g = await tabGroupPath(req.tabId);
    tabPath = g.path;
    tabColors = g.colors;
    windowId ??= tab.windowId;
    if (!url) {
      url = tab.url || tab.pendingUrl;
      title ??= g.custom || tab.title;
    }
  }
  if (!canSave(url)) return { ok: false, error: "This page can't be saved" };
  url = url!;
  title = (title || url).trim();

  const { lib, map, tree } = await readLib();
  const sids = urlIndex(tree, map).get(normalizeUrl(url)) ?? [];
  const bySid = new Map(Object.entries(map).map(([l, s]) => [s, l]));
  const copies = sids
    .map((s) => lib.byId.get(bySid.get(s) ?? ""))
    .filter(isPage)
    .filter((p) => !p.archived)
    .sort((a, b) => (b.dateAdded ?? 0) - (a.dateAdded ?? 0));

  let card: SaveCard;
  if (copies.length) {
    const [newest, ...rest] = copies;
    card = {
      at: Date.now(), id: newest.id, sid: newest.sid, title: newest.title, url: newest.url, path: newest.path, already: true,
      others: rest.map((p) => p.path), tabId: req.tabId, windowId, tabPath, tabColors,
    };
  } else {
    const dest: Dest = req.dest ?? (tabPath.length ? { path: tabPath, colors: tabColors } : { unsorted: true });
    const parentId = await destFolder(dest);
    // New saves go to the top of the group's pages.
    const made = await create(parentId, title, url, 0);
    const after = (await readLib()).lib.byId.get(made.id);
    card = {
      at: Date.now(), id: made.id, sid: made.sid, title, url, path: after?.path ?? [], already: false, others: [],
      tabId: req.tabId, windowId, tabPath, tabColors,
    };
  }
  if (req.capture && windowId !== undefined && !(await getThumb(card.sid).catch(() => undefined))) {
    try {
      const shot = await chrome.tabs.captureVisibleTab(windowId, { format: "jpeg", quality: 85 });
      await putThumb(card.sid, await shrink(shot));
    } catch {
      // No activeTab grant or a page Chromium won't capture: no preview.
    }
  }
  return { ok: true, card };
}

// ---------------------------------------------------------------- moving, archiving

async function placeOf(id: string): Promise<Place | undefined> {
  const [n] = await chrome.bookmarks.get(id).catch(() => [] as chrome.bookmarks.BookmarkTreeNode[]);
  return n ? { id, parentId: n.parentId!, index: n.index ?? 0 } : undefined;
}

/** Folders can't go inside themselves. */
function insideItself(lib: Lib, id: string, target: string): boolean {
  if (id === target) return true;
  const t = lib.byId.get(target);
  return !!t && t.pathIds.includes(id);
}

async function move(ids: string[], dest: Dest, index?: number): Promise<LibResponse> {
  if ("archive" in dest) return archive(ids);
  const parentId = await destFolder(dest);
  const { lib } = await readLib();
  const before: Place[] = [];
  let i = index;
  for (const id of ids) {
    const item = lib.byId.get(id);
    if (!item || insideItself(lib, id, parentId)) continue;
    const p = await placeOf(id);
    if (p) before.push(p);
    await chrome.bookmarks.move(id, { parentId, ...(i !== undefined ? { index: i } : {}) });
    if (i !== undefined) {
      // Moving down within the same folder shifts the target index.
      const now = await placeOf(id);
      if (now) i = now.index + 1;
    }
    if (item.archived && item.sid) await setMeta(item.sid, { archivedFrom: null });
  }
  if (!("unsorted" in dest)) await noteRecent(parentId);
  return { ok: true, before };
}

/** Put items back where they were (Undo of a move), lowest index first per folder. */
async function place(places: Place[]): Promise<LibResponse> {
  const sorted = [...places].sort((a, b) => a.index - b.index);
  for (const p of sorted) await chrome.bookmarks.move(p.id, { parentId: p.parentId, index: p.index }).catch(() => {});
  return { ok: true };
}

async function archive(ids: string[]): Promise<LibResponse> {
  const arch = await ensureArchive();
  const { lib } = await readLib();
  const done: string[] = [];
  for (const id of ids) {
    const item = lib.byId.get(id);
    if (!item || item.archived || (item as LibFolder).isArchive) continue;
    await setMeta(item.sid, { archivedFrom: item.path.length ? item.path : [] });
    await chrome.bookmarks.move(id, { parentId: arch, index: 0 });
    done.push(id);
  }
  return { ok: true, ids: done };
}

async function restore(ids: string[]): Promise<LibResponse> {
  const { lib } = await readLib();
  const meta = await readMetaStore();
  const done: string[] = [];
  for (const id of ids) {
    const item = lib.byId.get(id);
    if (!item || !item.archived) continue;
    const from: string[] = meta[item.sid]?.archivedFrom ?? [];
    const parentId = from.length ? await ensureFolder(from) : lib.roots["root-other"];
    await chrome.bookmarks.move(id, { parentId, index: 0 });
    await setMeta(item.sid, { archivedFrom: null });
    done.push(id);
  }
  return { ok: true, ids: done };
}

// ---------------------------------------------------------------- delete and undo

async function snapshot(n: chrome.bookmarks.BookmarkTreeNode, map: Record<string, string>, meta: Record<string, Meta>): Promise<Snap> {
  const sid = map[n.id] ?? newSyncId();
  return {
    sid,
    title: n.title,
    url: n.url,
    parentId: n.parentId!,
    parentSid: map[n.parentId!],
    index: n.index ?? 0,
    meta: meta[sid],
    children: n.url ? undefined : await Promise.all((n.children ?? []).map((c) => snapshot(c, map, meta))),
  };
}

const sidsOf = (s: Snap): string[] => [s.sid, ...(s.children ?? []).flatMap(sidsOf)];

async function remove(ids: string[], purge: boolean): Promise<LibResponse> {
  const map = await ensureIds();
  const meta = await readMetaStore();
  const snaps: Snap[] = [];
  for (const id of ids) {
    const [n] = await chrome.bookmarks.getSubTree(id).catch(() => [] as chrome.bookmarks.BookmarkTreeNode[]);
    if (!n || !n.parentId) continue;
    snaps.push(await snapshot(n, map, meta));
    await chrome.bookmarks.removeTree(id);
  }
  const gone = snaps.flatMap(sidsOf);
  await updateMeta((s) => {
    if (!gone.some((g) => g in s)) return s;
    const next = { ...s };
    for (const g of gone) delete next[g];
    return next;
  });
  forgetIndex();
  if (purge) await delThumbs(gone).catch(() => {});
  else chrome.alarms.create("strata.thumbs.gc", { delayInMinutes: 15 });
  return { ok: true, snaps };
}

async function undelete(snaps: Snap[]): Promise<LibResponse> {
  const ids: string[] = [];
  const put = async (s: Snap, parentId: string) => {
    const kids = await chrome.bookmarks.getChildren(parentId).catch(() => []);
    const n = await chrome.bookmarks.create({ parentId, title: s.title, ...(s.url ? { url: s.url } : {}), index: Math.min(s.index, kids.length) });
    // The same stable id as before, so sync and metadata line up again.
    await addIds({ [n.id]: s.sid });
    if (s.meta) await updateMeta((m) => ({ ...m, [s.sid]: s.meta! }));
    ids.push(n.id);
    for (const c of [...(s.children ?? [])].sort((a, b) => a.index - b.index)) await put(c, n.id);
  };
  const map = await ensureIds();
  const bySid = new Map(Object.entries(map).map(([l, s]) => [s, l]));
  const { lib } = await readLib();
  for (const s of [...snaps].sort((a, b) => a.index - b.index)) {
    let parent = (s.parentSid && bySid.get(s.parentSid)) || s.parentId;
    if (!lib.byId.has(parent) && parent !== lib.roots["root-other"] && parent !== lib.roots["root-bar"]) parent = lib.roots["root-other"];
    await put(s, parent);
  }
  forgetIndex();
  return { ok: true, ids };
}

/** Drop thumbnails whose bookmark is gone (after the Undo window). */
export async function thumbsGc(): Promise<void> {
  const live = new Set(Object.values(await ensureIds()));
  const dead = (await thumbKeys()).filter((k) => !live.has(k));
  await delThumbs(dead);
}

// ---------------------------------------------------------------- entry

export async function handleLibOp(req: LibRequest): Promise<LibResponse> {
  switch (req.op) {
    case "save":
      return save(req);
    case "move":
      return move(req.ids, req.dest, req.index);
    case "place":
      return place(req.places);
    case "archive":
      return archive(req.ids);
    case "restore":
      return restore(req.ids);
    case "delete":
      return remove(req.ids, !!req.purge);
    case "undelete":
      return undelete(req.snaps);
    case "rename":
      await chrome.bookmarks.update(req.id, { title: req.title });
      return { ok: true };
    case "meta":
      await setMeta(req.sid, req.patch);
      return { ok: true };
    case "folder": {
      let id: string;
      if (req.title !== undefined) {
        const parent = await destFolder(req.dest);
        const made = await create(parent, req.title);
        if (req.color) await setMeta(made.sid, { color: req.color });
        id = made.id;
      } else id = await destFolder(req.dest);
      return { ok: true, folderId: id };
    }
  }
}

/** Save and show the card: used by the page menu, the command and the sidebar's tab menu. */
export async function saveWithCard(req: Extract<LibRequest, { op: "save" }>): Promise<LibResponse> {
  const res = await save(req);
  if (res.ok && res.card) await chrome.storage.session.set({ [CARD_KEY]: { ...res.card, place: req.place } });
  else await chrome.storage.session.set({ [CARD_KEY]: { at: Date.now(), error: res.error ?? "Couldn't save", windowId: req.windowId, place: req.place } });
  return res;
}
