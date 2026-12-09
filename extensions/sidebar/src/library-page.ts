// The library page (design/spec/04, 05; screens 13-layers, 14-list, 15-tidy). It replaces Chromium's
// bookmark manager (chrome_url_overrides.bookmarks), so Ctrl Shift O lands here. Every change goes to the
// background worker (lib-ops.ts); this page only draws and asks.

import { META_KEY, normalizeMeta, type Meta, type MetaStore, LIB_KEY, normalizeLib } from "./library";
import {
  UndoStack, columnItems, countUnder, flattenLib, fold, folderNode, groupPaths, groupProfiles, isPage, openedText, pagesUnder,
  parsePath, reasonShort, reasonText, searchPages, shortUrl, siteOf, suggestGroup, tidyPages, tidyQueue, whenText, SESSION_SIZE,
  type GroupProfile, type Lib, type Prepared, type LibFolder, type LibPage, type TidyReason,
} from "./libview";
import { GOTO_KEY, RECENT_KEY, VIEW_KEY, libOp, type Dest, type Place, type Snap } from "./libproto";
import { SYNC_STATE_KEY, type BNode } from "./sync";
import { COLORS, type Color } from "./model";
import { openGroup, openUrl } from "./open";
import { getThumb } from "./thumbs";
import { closeMenu, menuOpen, openMenu, type MenuEntry } from "./menu";
import { applyKit, h, icon, layersMark } from "../../shared/ui";

const $ = <T extends HTMLElement>(sel: string) => document.querySelector(sel) as T;

// ---------------------------------------------------------------- data

let L: Lib = flattenLib([], {}, {});
let meta: MetaStore = {};
let trackingStart = Date.now();
let recent: string[] = [];
let profiles: GroupProfile[] = [];
const suggestions = new Map<string, string | null>();
const prepared = new Map<string, Prepared>();
let tidyN: number | null = null;
let searchMemo: { q: string; rows: SearchRow[] } | null = null;
let windowId = -1;

async function loadData(): Promise<void> {
  const got = await chrome.storage.local.get([META_KEY, SYNC_STATE_KEY, RECENT_KEY, LIB_KEY]);
  meta = normalizeMeta(got[META_KEY]);
  const map = (got[SYNC_STATE_KEY] as { map?: Record<string, string> } | undefined)?.map ?? {};
  recent = (got[RECENT_KEY] as string[] | undefined) ?? [];
  trackingStart = normalizeLib(got[LIB_KEY], Date.now()).trackingStart;
  const tree = (await chrome.bookmarks.getTree()) as BNode[];
  L = flattenLib(tree, map, meta);
  profiles = groupProfiles(L);
  suggestions.clear();
  prepared.clear();
  tidyN = null;
  searchMemo = null;
}

const live = (p: LibPage) => !p.archived;
const metaOf = (id: string): Meta | undefined => meta[L.byId.get(id)?.sid ?? ""];
const nameOfPath = (path: string[]) => (path.length ? path[path.length - 1] : "Unsorted");

function suggestionFor(p: LibPage): LibFolder | undefined {
  if (p.archived) return undefined;
  let s = suggestions.get(p.id);
  if (s === undefined) {
    s = suggestGroup(p, profiles) ?? null;
    if (s === p.parentId) s = null;
    suggestions.set(p.id, s);
  }
  return s ? (L.byId.get(s) as LibFolder | undefined) : undefined;
}

// ---------------------------------------------------------------- view state

type View = "layers" | "list";
let view: View = "layers";
let mode: "browse" | "search" | "tidy" = "browse";
let query = "";

/** Layers: the selected id in each column ("unsorted" for the Unsorted row). */
let colPath: string[] = [];
let activeCol = 0;

/** List */
let listFolder = "all";
let sel = new Set<string>();
let cursor: string | undefined;
let anchor: string | undefined;
let sort: { col: "title" | "saved" | "opened"; dir: 1 | -1 } = { col: "saved", dir: -1 };
let previewBig = false;

const scrolls = new Map<string, number>();

// ---------------------------------------------------------------- small UI helpers

function favicon(url: string): HTMLImageElement {
  const u = new URL(chrome.runtime.getURL("/_favicon/"));
  u.searchParams.set("pageUrl", url);
  u.searchParams.set("size", "32");
  return h("img", { className: "st-fav", src: u.toString(), alt: "", attrs: { "aria-hidden": "true" } });
}

const stack = (color: Color) => h("span", { className: `st-stack st-g-${color}`, attrs: { "aria-hidden": "true" } }, h("i"), h("i"), h("i"));
const chip = (name: string, color: Color) => h("span", { className: `st-path st-g-${color}`, textContent: name });

function pathChips(p: { pathIds: string[]; path: string[] }): HTMLElement[] {
  if (!p.pathIds.length) return [chip("Unsorted", "grey")];
  return p.pathIds.map((id, i) => chip(p.path[i], (L.byId.get(id) as LibFolder | undefined)?.color ?? "grey"));
}

let flashTimer: ReturnType<typeof setTimeout> | undefined;
function flash(text: string, undo?: () => void): void {
  const f = $("#flash");
  f.replaceChildren(h("span", { textContent: text }));
  if (undo) {
    const b = h("button", { type: "button", className: "st-flash-undo", textContent: "Undo" });
    b.addEventListener("click", () => {
      f.classList.remove("is-shown");
      undo();
    });
    f.append(" · ", b);
  }
  f.classList.add("is-shown");
  clearTimeout(flashTimer);
  flashTimer = setTimeout(() => f.classList.remove("is-shown"), undo ? 8000 : 1800);
}

/** A small modal question. Resolves true for the main button. */
function ask(text: string, ok: string): Promise<boolean> {
  return new Promise((resolve) => {
    const prev = document.activeElement as HTMLElement | null;
    const yes = h("button", { type: "button", className: "st-btn st-btn-primary", textContent: ok });
    const no = h("button", { type: "button", className: "st-btn", textContent: "Cancel" });
    const box = h("div", { className: "st-modal", attrs: { role: "alertdialog", "aria-label": text } },
      h("div", { className: "st-modal-card" }, h("p", { textContent: text }), h("div", { className: "st-actions" }, h("span", { className: "st-grow" }), no, yes)));
    const end = (v: boolean) => {
      box.remove();
      prev?.focus();
      resolve(v);
    };
    yes.addEventListener("click", () => end(true));
    no.addEventListener("click", () => end(false));
    box.addEventListener("keydown", (e) => {
      e.stopPropagation();
      if (e.key === "Escape") end(false);
    });
    document.body.append(box);
    yes.focus();
  });
}

/** Fixed-height rows; only the visible ones exist in the page, so 5 000 bookmarks stay smooth. */
class VList {
  readonly el: HTMLElement;
  private inner: HTMLElement;
  private count = 0;
  private drawn = "";
  constructor(private rowH: number, private row: (i: number) => HTMLElement, className: string, private key: string) {
    this.el = h("div", { className });
    this.inner = h("div", { className: "st-vinner" });
    this.el.append(this.inner);
    this.el.addEventListener("scroll", () => {
      scrolls.set(this.key, this.el.scrollTop);
      this.draw();
    });
  }
  set(count: number): void {
    this.count = count;
    this.inner.style.height = `${count * this.rowH}px`;
    this.drawn = "";
  }
  draw(force = false): void {
    const top = this.el.scrollTop;
    const hgt = this.el.clientHeight || 900;
    const a = Math.max(0, Math.floor(top / this.rowH) - 10);
    const b = Math.min(this.count, Math.ceil((top + hgt) / this.rowH) + 10);
    const key = `${a}:${b}`;
    if (!force && key === this.drawn) return;
    this.drawn = key;
    const frag = document.createDocumentFragment();
    for (let i = a; i < b; i++) {
      const r = this.row(i);
      r.style.position = "absolute";
      r.style.top = `${i * this.rowH}px`;
      r.style.left = "0";
      r.style.right = "0";
      frag.append(r);
    }
    this.inner.replaceChildren(frag);
  }
  restore(): void {
    this.el.scrollTop = scrolls.get(this.key) ?? 0;
    this.draw(true);
  }
  reveal(i: number): void {
    if (i < 0) return;
    const top = i * this.rowH;
    if (top < this.el.scrollTop) this.el.scrollTop = top;
    else if (top + this.rowH > this.el.scrollTop + this.el.clientHeight) this.el.scrollTop = top + this.rowH - this.el.clientHeight;
    scrolls.set(this.key, this.el.scrollTop);
    this.draw();
  }
}

// ---------------------------------------------------------------- undo (about 20 steps while open)

interface Step {
  label: string;
  undo: () => Promise<void>;
}
const undos = new UndoStack<Step>(20);

function did(label: string, undo: () => Promise<void>, toast = true): void {
  const step = { label, undo };
  undos.push(step);
  if (toast) flash(label, () => void undoStep(step));
}

async function undoStep(step?: Step): Promise<void> {
  const s = step ?? undos.pop();
  if (!s) {
    flash("Nothing to undo");
    return;
  }
  if (step) {
    // Undo from the note: drop it from the stack too.
    const rest: Step[] = [];
    let x: Step | undefined;
    while ((x = undos.pop())) if (x !== step) rest.unshift(x);
    for (const r of rest) undos.push(r);
  }
  await s.undo();
  flash(`Undone: ${s.label.replace(/ · .*$/, "")}`);
}

// ---------------------------------------------------------------- actions

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
function describe(ids: string[]): string {
  const pages = ids.filter((id) => isPage(L.byId.get(id))).length;
  const groups = ids.length - pages;
  return [pages ? plural(pages, "page") : "", groups ? plural(groups, "group") : ""].filter(Boolean).join(" and ");
}

async function doMove(ids: string[], dest: Dest, index?: number): Promise<void> {
  if (!ids.length) return;
  if ("archive" in dest) return doArchive(ids);
  const res = await libOp({ op: "move", ids, dest, index });
  if (!res.ok) return flash("Couldn't move");
  const before: Place[] = res.before ?? [];
  const where = "unsorted" in dest ? "Unsorted" : "folderId" in dest ? (L.byId.get(dest.folderId)?.title ?? "group") : nameOfPath(dest.path);
  did(`Moved ${describe(ids)} to ${where}`, async () => void (await libOp({ op: "place", places: before })));
}

async function doArchive(ids: string[]): Promise<void> {
  const res = await libOp({ op: "archive", ids });
  if (!res.ok || !res.ids?.length) return;
  const done = res.ids;
  did(`Archived ${describe(done)}`, async () => void (await libOp({ op: "restore", ids: done })));
}

async function doRestore(ids: string[]): Promise<void> {
  const res = await libOp({ op: "restore", ids });
  if (!res.ok || !res.ids?.length) return;
  const done = res.ids;
  did(`Restored ${describe(done)}`, async () => void (await libOp({ op: "archive", ids: done })));
}

async function doDelete(ids: string[], askAbove = 20): Promise<Snap[] | undefined> {
  if (!ids.length) return;
  const n = ids.reduce((k, id) => k + (isPage(L.byId.get(id)) ? 1 : countUnder(L, id).pages + 1), 0);
  if (n > askAbove && !(await ask(`Delete ${describe(ids)} (${n} items)?`, "Delete"))) return;
  const label = `Deleted ${describe(ids)}`;
  const res = await libOp({ op: "delete", ids });
  if (!res.ok || !res.snaps) return void flash("Couldn't delete");
  const snaps = res.snaps;
  did(label, async () => void (await libOp({ op: "undelete", snaps })));
  return snaps;
}

async function doRename(id: string, title: string): Promise<void> {
  const item = L.byId.get(id);
  const t = title.trim();
  if (!item || !t || t === item.title) return;
  const old = item.title;
  await libOp({ op: "rename", id, title: t });
  did("Renamed", async () => void (await libOp({ op: "rename", id, title: old })), false);
}

async function doMeta(id: string, patch: { [K in keyof Meta]?: Meta[K] | null }, label?: string): Promise<void> {
  const sid = L.byId.get(id)?.sid;
  if (!sid) return;
  const m = meta[sid] ?? {};
  const back: Record<string, unknown> = {};
  for (const k of Object.keys(patch)) back[k] = (m as Record<string, unknown>)[k] ?? null;
  await libOp({ op: "meta", sid, patch });
  if (label) did(label, async () => void (await libOp({ op: "meta", sid, patch: back as typeof patch })), false);
}

async function openPage(p: LibPage, background = false): Promise<void> {
  await openUrl(p.url, { background, windowId });
}

async function openAll(folderId: string): Promise<void> {
  const n = countUnder(L, folderId).pages;
  if (!n) return flash("Nothing to open");
  if (n > 20 && !(await ask(`Open ${n} pages as a group?`, "Open all"))) return;
  await openGroup(folderNode(L, folderId), windowId);
}

async function openMany(ids: string[]): Promise<void> {
  const pages = ids.map((id) => L.byId.get(id)).filter(isPage);
  if (pages.length > 15 && !(await ask(`Open ${pages.length} pages?`, "Open"))) return;
  for (const p of pages) await openPage(p, true);
}

async function newGroupInside(parentId: string | undefined): Promise<void> {
  const res = await libOp({ op: "folder", dest: parentId ? { folderId: parentId } : { unsorted: true }, title: "New group" });
  if (!res.folderId) return;
  await reload();
  goTo(res.folderId);
  render();
  startRename(res.folderId);
}

// ---------------------------------------------------------------- move picker (everywhere)

function movePicker(ids: string[], onMoved?: (dest: Dest) => void): void {
  if (!ids.length) return;
  const prev = document.activeElement as HTMLElement | null;
  const input = h("input", { type: "text", placeholder: "Move to… type a group, or A / B to create", attrs: { "aria-label": "Move to group" } });
  const list = h("div", { className: "st-pick st-picker-list", attrs: { role: "listbox" } });
  const card = h("div", { className: "st-modal-card st-picker" },
    h("div", { className: "st-save-head" }, h("span", { className: "st-grow", textContent: `Move ${describe(ids)}` }), h("span", { className: "st-kbd", textContent: "Esc" })),
    h("span", { className: "st-input is-focus-in" }, icon("search", 14), input), list);
  const box = h("div", { className: "st-modal" }, card);
  const moving = new Set(ids);
  const paths = groupPaths(L).filter((g) => !moving.has(g.id) && !L.byId.get(g.id)?.pathIds.some((x) => moving.has(x)));
  const recentPaths = recent.map((sid) => paths.find((p) => p.sid === sid)).filter((x): x is (typeof paths)[number] => !!x);
  let opts: { label: string; color: Color; dest: Dest; note?: string }[] = [];
  let at = 0;
  const end = () => {
    box.remove();
    prev?.focus();
  };
  const choose = async (i: number) => {
    const o = opts[i];
    if (!o) return;
    end();
    if (onMoved) onMoved(o.dest);
    else await doMove(ids, o.dest);
  };
  const draw = () => {
    const q = fold(input.value.trim());
    const typed = parsePath(input.value);
    const seen = new Set<string>();
    opts = [];
    for (const g of [...recentPaths, ...paths]) {
      if (seen.has(g.id)) continue;
      if (q && !fold(g.path.join(" / ")).includes(q)) continue;
      seen.add(g.id);
      opts.push({ label: g.path.join(" / "), color: g.color, dest: { folderId: g.id }, note: recentPaths.includes(g) && !q ? "recent" : undefined });
    }
    if (!q || "unsorted".includes(q)) opts.push({ label: "Unsorted", color: "grey", dest: { unsorted: true } });
    if (!q || "archive".includes(q)) opts.push({ label: "Archive", color: "grey", dest: { archive: true } });
    if (typed.length && !paths.some((p) => p.path.join("/") === typed.join("/"))) opts.push({ label: `Create “${typed.join(" / ")}”`, color: "grey", dest: { path: typed } });
    at = Math.min(at, Math.max(0, opts.length - 1));
    list.replaceChildren(
      ...opts.slice(0, 60).map((o, i) => {
        const b = h("button", { type: "button", className: `st-pick-row st-g-${o.color}`, attrs: { role: "option", "aria-selected": String(i === at) } },
          h("span", { className: "st-dot" }), h("span", { className: "st-grow st-ellipsis", textContent: o.label }), h("span", { className: "st-kbd", textContent: o.note ?? "" }));
        b.addEventListener("click", () => void choose(i));
        return b;
      }),
    );
    list.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
  };
  input.addEventListener("input", () => {
    at = 0;
    draw();
  });
  box.addEventListener("keydown", (e) => {
    e.stopPropagation();
    if (e.key === "Escape") end();
    else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      at = (at + (e.key === "ArrowDown" ? 1 : -1) + opts.length) % Math.max(1, opts.length);
      draw();
    } else if (e.key === "Enter") {
      e.preventDefault();
      // With a typed name and nothing better, Enter creates it.
      void choose(at);
    }
  });
  box.addEventListener("pointerdown", (e) => {
    if (e.target === box) end();
  });
  draw();
  document.body.append(box);
  input.focus();
}

// ---------------------------------------------------------------- menus (spec 02)

function pageMenu(p: LibPage): MenuEntry[] {
  return [
    { label: "Open", icon: "reopen", kbd: "Enter", action: () => void openPage(p) },
    { label: "Open in background", icon: "reopen", kbd: "Ctrl Enter", action: () => void openPage(p, true) },
    { sep: true },
    { label: "Move…", icon: "folder", kbd: "M", action: () => movePicker([p.id]) },
    { label: "Rename", icon: "pencil", kbd: "F2", action: () => startRename(p.id) },
    { label: "Edit note", icon: "pencil", kbd: "E", action: () => startNote(p.id) },
    { label: "Copy address", icon: "copy", action: () => void navigator.clipboard.writeText(p.url).then(() => flash("Copied"), () => flash("Couldn't copy")) },
    { label: "Set “good until” date…", icon: "clock", action: () => focusUntil(p.id) },
    { sep: true },
    p.archived
      ? { label: "Restore", icon: "reset", kbd: "A", action: () => void doRestore([p.id]) }
      : { label: "Archive", icon: "folder", kbd: "A", action: () => void doArchive([p.id]) },
    { label: "Delete", icon: "trash", kbd: "Del", danger: true, action: () => void doDelete([p.id]) },
  ];
}

function groupMenuFor(f: LibFolder): MenuEntry[] {
  const m = meta[f.sid];
  const c = countUnder(L, f.id);
  if (f.isArchive) return [{ head: "Archive", sub: `${c.pages} pages` }];
  return [
    { head: f.title, sub: `${c.pages} saved`, color: f.color },
    { label: "Open all as a group", icon: "reopen", action: () => void openAll(f.id) },
    { label: "New group inside", icon: "plus", action: () => void newGroupInside(f.id) },
    { label: "Rename", icon: "pencil", kbd: "F2", action: () => startRename(f.id) },
    { swatches: f.color, pick: (col) => void doMeta(f.id, { color: col }, "Colour changed") },
    { label: "Move…", icon: "folder", kbd: "M", action: () => movePicker([f.id]) },
    { label: "Never suggest in Tidy", icon: "check", checked: !!m?.noTidy, action: () => void doMeta(f.id, { noTidy: m?.noTidy ? null : true }) },
    { sep: true },
    f.archived
      ? { label: "Restore group", icon: "reset", kbd: "A", action: () => void doRestore([f.id]) }
      : { label: "Archive group", icon: "folder", kbd: "A", action: () => void doArchive([f.id]) },
    { label: "Delete group", icon: "trash", kbd: "Del", danger: true, action: () => void doDelete([f.id]) },
  ];
}

function manyMenu(ids: string[]): MenuEntry[] {
  return [
    { head: `${ids.length} selected` },
    { label: "Open", icon: "reopen", action: () => void openMany(ids) },
    { label: "Move…", icon: "folder", kbd: "M", action: () => movePicker(ids) },
    { label: "Archive", icon: "folder", kbd: "A", action: () => void doArchive(ids) },
    { label: "Delete", icon: "trash", kbd: "Del", danger: true, action: () => void doDelete(ids) },
  ];
}

function menuFor(id: string): MenuEntry[] {
  const it = L.byId.get(id);
  if (!it) return [];
  return isPage(it) ? pageMenu(it) : groupMenuFor(it);
}

function showMenu(e: MouseEvent | null, anchorEl: HTMLElement, entries: MenuEntry[]): void {
  if (!entries.length) return;
  const r = anchorEl.getBoundingClientRect();
  openMenu(e ? e.clientX : r.left + 24, e ? e.clientY : r.bottom, entries, { keyboard: !e, onReturn: () => $("#main").focus() });
}

// ---------------------------------------------------------------- navigation

/** The Layers column path to an item. */
function pathTo(id: string): string[] {
  if (id === "unsorted") return ["unsorted"];
  const it = L.byId.get(id);
  if (!it) return [];
  if (isPage(it)) {
    if (!it.pathIds.length && !it.archived) return ["unsorted", id];
    if (it.archived) return archivePath(it);
    return [...it.pathIds, id];
  }
  if (it.archived && !it.isArchive) return archivePath(it);
  return [...it.pathIds, id];
}

function archivePath(it: LibPage | LibFolder): string[] {
  const out = [it.id];
  let p = L.byId.get(it.parentId);
  while (p && !isPage(p)) {
    out.unshift(p.id);
    if (p.isArchive) break;
    p = L.byId.get(p.parentId);
  }
  return out;
}

function goTo(id: string): void {
  if (view === "list") {
    const it = L.byId.get(id);
    if (id === "unsorted") listFolder = "unsorted";
    else if (it && !isPage(it)) listFolder = it.id;
    else if (it) {
      listFolder = it.archived ? (L.archive?.id ?? "all") : it.pathIds.length ? it.pathIds[it.pathIds.length - 1] : "unsorted";
      sel = new Set([it.id]);
      cursor = it.id;
    }
    return;
  }
  colPath = pathTo(id);
  activeCol = Math.max(0, colPath.length - 1);
}

/** Items in Layers column i. Column 0: Unsorted, groups, Archive. */
function column(i: number): string[] {
  if (i === 0) return ["unsorted", ...L.tops.map((f) => f.id), ...(L.archive ? [L.archive.id] : [])];
  const parent = colPath[i - 1];
  if (!parent) return [];
  if (parent !== "unsorted" && isPage(L.byId.get(parent))) return [];
  return columnItems(L, parent).map((x) => x.id);
}

function fixPath(): void {
  // Drop selections that no longer exist (deleted, moved elsewhere).
  const out: string[] = [];
  for (let i = 0; i < colPath.length; i++) {
    if (!column(i).includes(colPath[i])) break;
    out.push(colPath[i]);
  }
  colPath = out;
  if (!colPath.length) colPath = [column(0)[0] ?? "unsorted"];
  activeCol = Math.min(activeCol, colPath.length - 1);
}

function current(): string | undefined {
  if (mode === "search" || view === "list") return cursor;
  return colPath[activeCol];
}

// ---------------------------------------------------------------- render

function render(): void {
  closeMenu(0, false);
  renderHead();
  const main = $("#main");
  if (mode === "tidy") return renderTidy();
  if (mode === "search") {
    main.replaceChildren();
    renderTable(main, true);
  }
  else if (view === "layers") renderLayers(main);
  else renderList(main);
  renderKeys();
}

function tidyCount(): number {
  tidyN ??= tidyQueue(tidyPages(L), meta, Date.now(), trackingStart).length;
  return tidyN;
}

function renderHead(): void {
  const head = $("#head");
  if (mode === "tidy") {
    const later = h("button", { type: "button", className: "st-btn", textContent: "Later" });
    later.addEventListener("click", () => leaveTidy());
    head.replaceChildren(
      h("h1", { textContent: "Tidy" }),
      h("span", { className: "st-muted", id: "tidy-sub", textContent: tidySub() }),
      h("span", { className: "st-grow" }),
      later,
    );
    return;
  }
  if (head.dataset.built === "1") {
    const n = tidyCount();
    const tb = $<HTMLButtonElement>("#tidy-btn");
    tb.disabled = n === 0;
    tb.lastChild!.textContent = n ? `Tidy · ${n}` : "Tidy";
    document.querySelectorAll<HTMLButtonElement>("#views button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.view === view && mode !== "search")));
    return;
  }
  head.dataset.built = "1";
  const input = h("input", { type: "text", id: "search", placeholder: "Search saved pages and notes", value: query, autocomplete: "off", attrs: { "aria-label": "Search library" } });
  let t: ReturnType<typeof setTimeout> | undefined;
  input.addEventListener("input", () => {
    clearTimeout(t);
    // Filtering waits for a pause, so typing never stutters.
    t = setTimeout(() => setQuery(input.value), 90);
  });
  input.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      input.value = "";
      setQuery("");
      $("#main").focus();
    } else if (e.key === "ArrowDown" || e.key === "Enter") {
      e.preventDefault();
      if (mode === "search") {
        cursor ??= searchRows().find((r) => typeof r === "string") as string | undefined;
        render();
      }
      $("#main").focus();
    }
  });
  input.addEventListener("focus", () => input.parentElement?.classList.add("is-focus-in"));
  input.addEventListener("blur", () => input.parentElement?.classList.remove("is-focus-in"));
  const views = h("div", { className: "st-views", id: "views", attrs: { role: "group", "aria-label": "View" } });
  for (const v of ["layers", "list"] as const) {
    const b = h("button", { type: "button", textContent: v === "layers" ? "Layers" : "List", dataset: { view: v }, attrs: { "aria-pressed": String(view === v) } });
    b.addEventListener("click", () => setView(v));
    views.append(b);
  }
  const n = tidyCount();
  const tidy = h("button", { type: "button", className: "st-btn", id: "tidy-btn", disabled: n === 0, title: "Review pages that have probably done their job" }, icon("check", 15), h("span", { textContent: n ? `Tidy · ${n}` : "Tidy" }));
  tidy.addEventListener("click", () => startTidy());
  head.replaceChildren(
    h("span", { className: "st-lib-mark" }, layersMark(18)),
    h("h1", { textContent: "Library" }),
    h("label", { className: "st-input" }, icon("search", 14), input, h("span", { className: "st-kbd", textContent: "/" })),
    h("span", { className: "st-grow" }),
    views,
    tidy,
  );
}

function setQuery(q: string): void {
  query = q;
  const was = mode;
  mode = q.trim() ? "search" : "browse";
  if (mode === "search") {
    cursor = undefined;
    scrolls.delete("search");
  } else if (was === "search") {
    // Esc returns to where you were, with the same selection.
    cursor = listCursorBefore;
  }
  if (was !== "search" && mode === "search") listCursorBefore = cursor;
  render();
}
let listCursorBefore: string | undefined;

function setView(v: View): void {
  if (mode === "search") {
    const input = $<HTMLInputElement>("#search");
    input.value = "";
    query = "";
    mode = "browse";
  }
  const cur = current();
  view = v;
  void chrome.storage.local.set({ [VIEW_KEY]: v });
  if (cur) goTo(cur);
  render();
}

// ---------- Layers

function nodeRow(id: string, col: number): HTMLElement {
  const onPath = colPath[col] === id;
  const selected = onPath && col === activeCol;
  const cls = `st-node${selected ? " is-selected" : onPath ? " is-path" : ""}`;
  let b: HTMLElement;
  if (id === "unsorted") {
    b = h("button", { type: "button", className: `${cls} st-g-grey` }, stack("grey"), h("span", { className: "st-grow st-ellipsis", textContent: "Unsorted" }), h("span", { className: "st-kbd", textContent: String(L.unsorted.length) }), icon("right", 13));
    b.dataset.drop = "unsorted";
  } else {
    const it = L.byId.get(id)!;
    if (isPage(it)) {
      b = h("button", { type: "button", className: cls, title: `${it.title}\n${shortUrl(it.url)}` }, favicon(it.url), h("span", { className: "st-grow st-ellipsis", textContent: it.title || shortUrl(it.url) }));
    } else {
      const c = countUnder(L, id);
      b = h("button", { type: "button", className: `${cls} st-g-${it.color}${it.isArchive ? " is-archive" : ""}` },
        stack(it.color), h("span", { className: "st-grow st-ellipsis", textContent: it.title }), h("span", { className: "st-kbd", textContent: String(c.pages) }), icon("right", 13));
      b.dataset.drop = id;
    }
    if (!(it as LibFolder).isArchive) {
      b.draggable = true;
      b.dataset.drag = id;
    }
  }
  b.dataset.id = id;
  b.dataset.col = String(col);
  b.tabIndex = -1;
  b.addEventListener("click", () => {
    colPath = [...colPath.slice(0, col), id];
    activeCol = col;
    render();
    $("#main").focus();
  });
  b.addEventListener("dblclick", () => {
    const it = L.byId.get(id);
    if (isPage(it)) void openPage(it);
  });
  b.addEventListener("contextmenu", (e) => {
    e.preventDefault();
    colPath = [...colPath.slice(0, col), id];
    activeCol = col;
    render();
    showMenu(e, b, id === "unsorted" ? [] : menuFor(id));
  });
  return b;
}

const COL_ROW = 34;

function renderLayers(main: HTMLElement): void {
  fixPath();
  const cols = h("div", { className: "st-cols-scroll" });
  const lastSel = colPath[colPath.length - 1];
  const showNext = lastSel === "unsorted" || (lastSel !== undefined && !isPage(L.byId.get(lastSel)));
  const count = colPath.length + (showNext ? 1 : 0);
  const lists: VList[] = [];
  for (let i = 0; i < count; i++) {
    const ids = column(i);
    const label = i === 0 ? "Library" : colPath[i - 1] === "unsorted" ? "Unsorted" : (L.byId.get(colPath[i - 1])?.title ?? "");
    const col = h("div", { className: "st-col", dataset: { col: String(i) } }, h("div", { className: "st-label", textContent: label }));
    if (!ids.length) {
      const parent = colPath[i - 1];
      col.append(h("div", { className: "st-empty", textContent: parent === "unsorted" ? "All sorted." : "Empty. Drag pages here." }));
      col.dataset.drop = parent ?? "";
    } else {
      const vl = new VList(COL_ROW, (k) => nodeRow(ids[k], i), "st-col-list", `col:${i}:${colPath[i - 1] ?? "root"}`);
      vl.set(ids.length);
      col.append(vl.el);
      lists.push(vl);
      (col as HTMLElement & { _vl?: VList; _ids?: string[] })._vl = vl;
      (col as HTMLElement & { _ids?: string[] })._ids = ids;
    }
    cols.append(col);
  }
  const detail = h("div", { className: "st-detail", id: "detail" });
  const wrap = h("div", { className: "st-cols" }, cols, detail);
  main.replaceChildren(wrap);
  for (const vl of lists) vl.restore();
  // Keep the selected row of the active column in view, and the newest column visible.
  const active = cols.children[activeCol] as (HTMLElement & { _vl?: VList; _ids?: string[] }) | undefined;
  active?._vl?.reveal(active._ids!.indexOf(colPath[activeCol]));
  cols.scrollLeft = cols.scrollWidth;
  renderDetail(detail, colPath[activeCol]);
  setupDrag(cols);
}

// ---------- detail pane

function editable(el: HTMLElement, value: string, onSave: (v: string) => void, multiline = false): void {
  el.contentEditable = "plaintext-only";
  el.spellcheck = false;
  el.textContent = value;
  el.tabIndex = 0;
  el.addEventListener("keydown", (e) => {
    e.stopPropagation();
    if (e.key === "Enter" && !(multiline && e.shiftKey)) {
      e.preventDefault();
      el.blur();
    } else if (e.key === "Escape") {
      e.preventDefault();
      el.textContent = value;
      el.dataset.reverted = "1";
      el.blur();
    }
  });
  el.addEventListener("blur", () => {
    if (el.dataset.reverted) {
      delete el.dataset.reverted;
      $("#main").focus();
      return;
    }
    const v = (el.textContent ?? "").replace(/ /g, " ");
    if (v.trim() !== value.trim()) onSave(v);
    $("#main").focus({ preventScroll: true });
  });
}

function preview(p: LibPage): HTMLElement {
  const box = h("div", { className: "st-preview st-preview-live", attrs: { role: "img", "aria-label": "Page preview" } });
  const initial = (siteOf(p.url)[0] ?? "?").toUpperCase();
  box.append(h("span", { className: "st-preview-initial", textContent: initial }));
  void getThumb(p.sid).then((blob) => {
    if (!blob || !box.isConnected) return;
    const img = h("img", { src: URL.createObjectURL(blob), alt: "" });
    img.addEventListener("load", () => URL.revokeObjectURL(img.src), { once: true });
    box.replaceChildren(img);
    box.classList.add("has-thumb");
  }).catch(() => {});
  box.addEventListener("click", () => {
    previewBig = !previewBig;
    box.classList.toggle("is-big", previewBig);
  });
  if (previewBig) box.classList.add("is-big");
  return box;
}

function renderDetail(el: HTMLElement, id: string | undefined): void {
  if (!id) {
    el.append(h("p", { className: "st-muted", textContent: L.pages.length ? "Choose a page or group." : "Nothing saved yet. Save a page from its tab menu." }));
    return;
  }
  if (id === "unsorted") {
    el.append(
      h("h2", { textContent: "Unsorted" }),
      h("p", { className: "st-muted", textContent: L.unsorted.length ? `${plural(L.unsorted.length, "page")} saved outside any group. The List view suggests where they could go.` : "All sorted." }),
    );
    if (L.unsorted.length) {
      const b = h("button", { type: "button", className: "st-btn", textContent: "Sort them in the List view" });
      b.addEventListener("click", () => {
        listFolder = "unsorted";
        setView("list");
      });
      el.append(h("div", { className: "st-actions" }, b));
    }
    return;
  }
  const it = L.byId.get(id);
  if (!it) return;
  if (isPage(it)) return pageDetail(el, it);
  groupDetail(el, it);
}

function pageDetail(el: HTMLElement, p: LibPage): void {
  const m = meta[p.sid] ?? {};
  const title = h("h2", { className: "st-edit", id: "d-title", attrs: { "aria-label": "Title" } });
  editable(title, p.title, (v) => void doRename(p.id, v));
  const note = h("p", { className: `st-note st-edit${m.note ? "" : " is-empty"}`, id: "d-note", attrs: { "aria-label": "Note", "data-placeholder": "Why keep it? Add a note" } });
  editable(note, m.note ?? "", (v) => void doMeta(p.id, { note: v.trim() || null }, "Note changed"), true);
  const until = h("input", { type: "date", className: "st-date", id: "d-until", value: m.until ?? "", attrs: { "aria-label": "Good until" } });
  until.addEventListener("change", () => void doMeta(p.id, { until: until.value || null }, "Date changed"));
  until.addEventListener("keydown", (e) => e.stopPropagation());
  const btn = (label: string, ic: Parameters<typeof icon>[0], fn: () => void, cls = "st-btn") => {
    const b = h("button", { type: "button", className: cls }, icon(ic, 15), label);
    b.addEventListener("click", fn);
    return b;
  };
  el.append(
    preview(p),
    h("div", { className: "st-detail-titles" }, title, h("a", { className: "st-muted st-ellipsis st-url", href: p.url, textContent: shortUrl(p.url), title: p.url, target: "_blank" })),
    note,
    h("dl", { className: "st-meta" },
      h("dt", { textContent: p.archived ? "Was in" : "In" }), h("dd", {}, ...(p.archived ? archivedFromChips(p) : pathChips(p))),
      h("dt", { textContent: "Saved" }), h("dd", { textContent: whenText(p.dateAdded, Date.now()) }),
      h("dt", { textContent: "Last opened" }), h("dd", { textContent: openedText(p, m, trackingStart, Date.now()) }),
      h("dt", {}, h("label", { htmlFor: "d-until", textContent: "Good until" })), h("dd", {}, until),
    ),
    h("div", { className: "st-actions" },
      btn("Open", "reopen", () => void openPage(p), "st-btn st-btn-primary"),
      btn("Move", "folder", () => movePicker([p.id])),
      p.archived ? btn("Restore", "reset", () => void doRestore([p.id])) : btn("Archive", "folder", () => void doArchive([p.id])),
      btn("Delete", "trash", () => void doDelete([p.id]), "st-btn st-btn-quiet"),
    ),
    h("span", { className: "st-grow" }),
  );
  const parent = p.pathIds[p.pathIds.length - 1];
  if (parent && !p.archived) el.append(btn(`Open all of ${p.path[p.path.length - 1]} as a group`, "reopen", () => void openAll(parent)));
}

function archivedFromChips(p: LibPage | LibFolder): HTMLElement[] {
  const from = meta[p.sid]?.archivedFrom ?? [];
  return from.length ? from.map((n) => chip(n, "grey")) : [chip("Unsorted", "grey")];
}

function groupDetail(el: HTMLElement, f: LibFolder): void {
  const c = countUnder(L, f.id);
  const m = meta[f.sid] ?? {};
  if (f.isArchive) {
    el.append(h("h2", { textContent: "Archive" }), h("p", { className: "st-muted", textContent: `${plural(c.pages, "page")}${c.groups ? `, ${plural(c.groups, "group")}` : ""}. Archived pages stay out of the sidebar, search and Tidy. Restore puts them back where they came from.` }));
    return;
  }
  const title = h("h2", { className: "st-edit", id: "d-title", attrs: { "aria-label": "Name" } });
  editable(title, f.title, (v) => void doRename(f.id, v));
  const sw = h("div", { className: "st-swatches st-detail-swatches", attrs: { role: "radiogroup", "aria-label": "Colour" } });
  for (const col of COLORS) {
    const b = h("button", { type: "button", className: `st-swatch st-g-${col}`, title: col, attrs: { role: "radio", "aria-checked": String(col === f.color), "aria-pressed": String(col === f.color) } }, h("i"));
    b.addEventListener("click", () => void doMeta(f.id, { color: col }, "Colour changed"));
    sw.append(b);
  }
  const noTidy = h("input", { type: "checkbox", className: "st-check", checked: !!m.noTidy, id: "d-notidy" });
  noTidy.addEventListener("change", () => void doMeta(f.id, { noTidy: noTidy.checked ? true : null }));
  const btn = (label: string, ic: Parameters<typeof icon>[0], fn: () => void, cls = "st-btn") => {
    const b = h("button", { type: "button", className: cls }, icon(ic, 15), label);
    b.addEventListener("click", fn);
    return b;
  };
  el.append(
    title,
    f.archived ? h("dl", { className: "st-meta" }, h("dt", { textContent: "Was in" }), h("dd", {}, ...archivedFromChips(f))) : sw,
    h("p", { className: "st-muted", textContent: `${plural(c.pages, "page")}${c.groups ? `, ${plural(c.groups, "group")} inside` : ""}` }),
    h("div", { className: "st-actions" },
      btn("Open all", "reopen", () => void openAll(f.id), "st-btn st-btn-primary"),
      btn("New group inside", "plus", () => void newGroupInside(f.id)),
      f.archived ? btn("Restore", "reset", () => void doRestore([f.id])) : btn("Archive", "folder", () => void doArchive([f.id])),
      btn("Delete", "trash", () => void doDelete([f.id]), "st-btn st-btn-quiet"),
    ),
    h("label", { className: "st-check-row" }, noTidy, h("span", { textContent: "Never suggest in Tidy (includes the groups inside)" })),
  );
}

function startRename(id: string): void {
  const t = document.getElementById("d-title");
  if (!t || current() !== id) {
    goTo(id);
    render();
  }
  const el = document.getElementById("d-title");
  if (!el) return;
  el.focus();
  const r = document.createRange();
  r.selectNodeContents(el);
  getSelection()?.removeAllRanges();
  getSelection()?.addRange(r);
}

function startNote(id: string): void {
  if (current() !== id) {
    goTo(id);
    render();
  }
  const el = document.getElementById("d-note");
  if (!el) return;
  el.focus();
  const r = document.createRange();
  r.selectNodeContents(el);
  r.collapse(false);
  getSelection()?.removeAllRanges();
  getSelection()?.addRange(r);
}

function focusUntil(id: string): void {
  if (current() !== id) {
    goTo(id);
    render();
  }
  const el = document.getElementById("d-until") as HTMLInputElement | null;
  el?.focus();
  el?.showPicker?.();
}

// ---------- List

function listPages(): LibPage[] {
  let pages: LibPage[];
  if (listFolder === "all") pages = L.pages.filter(live);
  else if (listFolder === "unsorted") pages = L.unsorted;
  else pages = pagesUnder(L, listFolder);
  const key = (p: LibPage): number | string => {
    if (sort.col === "title") return fold(p.title);
    if (sort.col === "saved") return p.dateAdded ?? 0;
    const m = meta[p.sid];
    return m?.lastOpenedAt ?? p.dateLastUsed ?? -1;
  };
  return [...pages].sort((a, b) => {
    const x = key(a), y = key(b);
    return (x < y ? -1 : x > y ? 1 : 0) * sort.dir;
  });
}

type SearchRow = string | { heading: string };
function searchRows(): SearchRow[] {
  if (searchMemo?.q === query) return searchMemo.rows;
  const rows = computeSearchRows();
  searchMemo = { q: query, rows };
  return rows;
}

function computeSearchRows(): SearchRow[] {
  const hits = searchPages(L.pages, meta, query, prepared);
  const liveHits = hits.filter(live).map((p) => p.id);
  const arch = hits.filter((p) => p.archived).map((p) => p.id);
  return arch.length ? [...liveHits, { heading: "Archived" }, ...arch] : liveHits;
}

function treeNode(id: string, label: string, color: Color | null, count: number, depth: number): HTMLElement {
  const on = listFolder === id;
  const b = h("button", { type: "button", className: `st-node${on ? " is-path" : ""}${color ? ` st-g-${color}` : ""}`, attrs: { style: `padding-left:${8 + depth * 14}px` } },
    color ? stack(color) : h("span", { className: "st-fav f-grey", textContent: "∗", attrs: { "aria-hidden": "true" } }),
    h("span", { className: "st-grow st-ellipsis", textContent: label }),
    h("span", { className: "st-kbd", textContent: String(count) }));
  b.dataset.drop = id === "all" ? "" : id;
  b.addEventListener("click", () => {
    listFolder = id;
    sel.clear();
    cursor = undefined;
    scrolls.delete("list");
    render();
  });
  if (id !== "all" && id !== "unsorted") {
    b.addEventListener("contextmenu", (e) => {
      e.preventDefault();
      showMenu(e, b, menuFor(id));
    });
  }
  return b;
}

function renderList(main: HTMLElement): void {
  if (listFolder !== "all" && listFolder !== "unsorted" && !L.byId.has(listFolder)) listFolder = "all";
  const tree = h("div", { className: "st-lib-tree" });
  tree.append(treeNode("all", "All saved", null, L.pages.filter(live).length, 0), treeNode("unsorted", "Unsorted", "grey", L.unsorted.length, 0));
  for (const f of L.folders.filter((x) => !x.archived)) tree.append(treeNode(f.id, f.title, f.color, countUnder(L, f.id).pages, f.path.length));
  if (L.archive) tree.append(treeNode(L.archive.id, "Archive", "grey", countUnder(L, L.archive.id).pages, 0));
  const split = h("div", { className: "st-lib-split" }, tree);
  main.replaceChildren(split);
  renderTable(split, false);
  setupDrag(split);
}

const TABLE_ROW = 50;

function renderTable(host: HTMLElement, search: boolean): void {
  const rows: SearchRow[] = search ? searchRows() : listPages().map((p) => p.id);
  const ids = rows.filter((r): r is string => typeof r === "string");
  if (cursor && !ids.includes(cursor)) cursor = undefined;
  for (const s of [...sel]) if (!L.byId.has(s)) sel.delete(s);
  const table = h("div", { className: "st-table", attrs: { role: "table", "aria-label": search ? "Search results" : "Saved pages" } });
  const headCell = (label: string, col?: "title" | "saved" | "opened") => {
    if (!col || search) return h("span", { textContent: label });
    const b = h("button", { type: "button", className: "st-sort", textContent: label + (sort.col === col ? (sort.dir < 0 ? " ↓" : " ↑") : "") });
    b.addEventListener("click", () => {
      sort = sort.col === col ? { col, dir: (sort.dir * -1) as 1 | -1 } : { col, dir: col === "title" ? 1 : -1 };
      render();
    });
    return b;
  };
  table.append(h("div", { className: "st-tr is-head", attrs: { role: "row" } }, h("span"), headCell("Page", "title"), headCell(search ? "In" : "Suggested group"), headCell("Saved", "saved"), headCell("Opened", "opened")));
  if (!rows.length) {
    const empty = h("div", { className: "st-lib-empty" });
    if (search) {
      const web = h("button", { type: "button", className: "st-btn", textContent: `Search the web for “${query.trim()}”` });
      web.addEventListener("click", () => void chrome.tabs.create({ url: `https://duckduckgo.com/?q=${encodeURIComponent(query.trim())}` }));
      empty.append(h("p", { textContent: "Nothing saved matches." }), web);
    } else {
      empty.append(h("p", { textContent: !L.pages.length ? "Nothing saved yet. Save a page from its tab menu." : listFolder === "unsorted" ? "All sorted." : "Empty. Drag pages here." }));
    }
    table.append(empty);
    host.append(table);
    return;
  }
  const now = Date.now();
  const row = (i: number): HTMLElement => {
    const r = rows[i];
    if (typeof r !== "string") return h("div", { className: "st-tr is-heading", attrs: { role: "row" } }, h("span"), h("span", { className: "st-label", textContent: r.heading }));
    const p = L.byId.get(r) as LibPage;
    const m = meta[p.sid];
    const selected = sel.has(p.id);
    const check = h("input", { type: "checkbox", className: "st-check", checked: selected, tabIndex: -1, attrs: { "aria-label": `Select ${p.title}` } });
    check.addEventListener("click", (e) => {
      e.stopPropagation();
      toggle(p.id);
    });
    let third: HTMLElement;
    if (search) third = h("span", {}, ...(p.archived ? archivedFromChips(p) : pathChips(p).slice(-1)));
    else {
      const s = suggestionFor(p);
      if (s) {
        const c = h("button", { type: "button", className: `st-path st-g-${s.color} st-suggest`, textContent: s.title, title: `Move to ${[...s.path, s.title].join(" / ")}` });
        c.addEventListener("click", (e) => {
          e.stopPropagation();
          void doMove([p.id], { folderId: s.id });
        });
        third = h("span", {}, c);
      } else third = h("span", {}, h("span", { className: "st-muted", textContent: "—" }));
    }
    const sub = [m?.note ? `“${m.note}”` : "", siteOf(p.url)].filter(Boolean).join(" · ");
    const tr = h("div", { className: `st-tr${selected ? " is-selected" : ""}${cursor === p.id ? " is-cursor" : ""}`, attrs: { role: "row" }, dataset: { id: p.id, drag: p.id } },
      check,
      h("span", { className: "st-title-cell" }, favicon(p.url), h("span", { className: "st-two" }, h("span", { textContent: p.title || shortUrl(p.url) }), h("span", { className: "st-sub", textContent: sub }))),
      third,
      h("span", { className: "st-when", textContent: whenText(p.dateAdded, now, false) }),
      h("span", { className: "st-when", textContent: openedText(p, m, trackingStart, now) }),
    );
    tr.draggable = true;
    tr.addEventListener("click", (e) => clickRow(p.id, e, ids));
    tr.addEventListener("dblclick", () => void openPage(p));
    tr.addEventListener("contextmenu", (e) => {
      e.preventDefault();
      if (!sel.has(p.id)) {
        sel = new Set([p.id]);
        anchor = cursor = p.id;
        render();
      }
      const many = [...sel];
      showMenu(e, tr, many.length > 1 ? manyMenu(many) : pageMenu(p));
    });
    return tr;
  };
  const vl = new VList(TABLE_ROW, row, "st-table-body", search ? "search" : `list:${listFolder}`);
  vl.set(rows.length);
  table.append(vl.el);
  const box = h("div", { className: "st-table-wrap" }, table);
  host.append(box);
  vl.restore();
  if (cursor) vl.reveal(rows.indexOf(cursor));
  (table as HTMLElement & { _vl?: VList })._vl = vl;
  if (sel.size) box.append(bulkBar());
  if (search) setupDrag(box);
}

function bulkBar(): HTMLElement {
  const ids = [...sel];
  const b = (label: string, key: string, fn: () => void, cls = "st-btn") => {
    const x = h("button", { type: "button", className: cls }, label, h("span", { className: "st-key", textContent: key }));
    x.addEventListener("click", fn);
    return x;
  };
  const clear = h("button", { type: "button", className: "st-iconbtn", title: "Clear selection (Esc)", attrs: { "aria-label": "Clear selection" } }, icon("close", 14));
  clear.addEventListener("click", () => {
    sel.clear();
    render();
  });
  return h("div", { className: "st-bulk", attrs: { role: "toolbar", "aria-label": "Selection" } },
    h("span", { className: "st-grow", textContent: `${ids.length} selected` }),
    b("Move", "M", () => movePicker(ids)),
    b("Open", "", () => void openMany(ids)),
    b("Archive", "A", () => void doArchive(ids)),
    b("Delete", "Del", () => void doDelete(ids), "st-btn st-btn-quiet"),
    clear,
  );
}

function toggle(id: string): void {
  if (sel.has(id)) sel.delete(id);
  else sel.add(id);
  anchor = cursor = id;
  render();
}

function clickRow(id: string, e: MouseEvent, ids: string[]): void {
  if (e.shiftKey && anchor) {
    const a = ids.indexOf(anchor), b = ids.indexOf(id);
    if (a >= 0 && b >= 0) {
      sel = new Set(ids.slice(Math.min(a, b), Math.max(a, b) + 1));
      cursor = id;
      render();
      return;
    }
  }
  if (e.ctrlKey || e.metaKey) return toggle(id);
  sel = new Set([id]);
  anchor = cursor = id;
  render();
  $("#main").focus();
}

// ---------------------------------------------------------------- drag (Layers columns and the List tree)

let dragIds: string[] = [];
let hoverTimer: ReturnType<typeof setTimeout> | undefined;
let hoverId: string | null = null;

function setupDrag(root: HTMLElement): void {
  root.addEventListener("dragstart", (e) => {
    const src = (e.target as HTMLElement).closest<HTMLElement>("[data-drag]");
    if (!src) return;
    const id = src.dataset.drag!;
    dragIds = view === "list" || mode === "search" ? (sel.has(id) ? [...sel] : [id]) : [id];
    e.dataTransfer?.setData("text/plain", dragIds.map((x) => (L.byId.get(x) as LibPage | undefined)?.url ?? L.byId.get(x)?.title ?? "").join("\n"));
    if (e.dataTransfer) e.dataTransfer.effectAllowed = "move";
  });
  root.addEventListener("dragend", () => {
    dragIds = [];
    clearDropUi();
  });
  root.addEventListener("dragover", (e) => {
    if (!dragIds.length) return;
    const d = dropAt(e);
    clearDropUi(false);
    if (!d) return;
    e.preventDefault();
    if (d.el) d.el.classList.add(d.into ? "is-drop-into" : d.before ? "is-drop-before" : "is-drop-after");
    // Hovering a group for 550 ms opens it (Layers).
    if (d.into && d.target !== hoverId) {
      clearTimeout(hoverTimer);
      hoverId = d.target ?? null;
      const col = Number(d.el?.dataset.col ?? -1);
      if (view === "layers" && mode === "browse" && col >= 0 && d.target) {
        hoverTimer = setTimeout(() => {
          colPath = [...colPath.slice(0, col), d.target!];
          activeCol = col;
          render();
        }, 550);
      }
    }
  });
  root.addEventListener("drop", (e) => {
    const d = dropAt(e);
    const ids = dragIds;
    dragIds = [];
    clearDropUi();
    if (!d || !ids.length) return;
    e.preventDefault();
    if (d.into) {
      if (d.target === "unsorted") void doMove(ids, { unsorted: true });
      else if (d.target && L.archive && d.target === L.archive.id) void doArchive(ids);
      else if (d.target) void doMove(ids, { folderId: d.target });
    } else if (d.parent) {
      void doMove(ids, d.parent === "unsorted" ? { unsorted: true } : { folderId: d.parent }, d.index);
    }
  });
}

function clearDropUi(all = true): void {
  document.querySelectorAll(".is-drop-into, .is-drop-before, .is-drop-after").forEach((x) => x.classList.remove("is-drop-into", "is-drop-before", "is-drop-after"));
  if (all) {
    clearTimeout(hoverTimer);
    hoverId = null;
  }
}

/** Into a group (any column or the tree), or between rows of a group's column to reorder. */
function dropAt(e: DragEvent): { el?: HTMLElement; into: boolean; before?: boolean; target?: string; parent?: string; index?: number } | null {
  const el = (e.target as HTMLElement).closest<HTMLElement>("[data-drop], [data-id], .st-col");
  if (!el) return null;
  const id = el.dataset.id ?? el.dataset.drop;
  const it = id ? L.byId.get(id) : undefined;
  const r = el.getBoundingClientRect();
  const y = (e.clientY - r.top) / Math.max(1, r.height);
  const canInto = (target: string) => target === "unsorted" || (!!L.byId.get(target) && !isPage(L.byId.get(target)) && !dragIds.some((x) => x === target || L.byId.get(target)!.pathIds.includes(x)));
  // An empty column or the tree: into that group.
  if (!el.dataset.id || el.classList.contains("st-col")) {
    const t = el.dataset.drop;
    if (t === undefined || t === "") return null;
    return canInto(t) ? { el, into: true, target: t } : null;
  }
  if (id === "unsorted") return { el, into: true, target: "unsorted" };
  if (!it) return null;
  const isFolder = !isPage(it);
  if (isFolder && (y > 0.25 && y < 0.75) && canInto(it.id)) return { el, into: true, target: it.id };
  if (isFolder && (it as LibFolder).isArchive) return { el, into: true, target: it.id };
  // Reorder inside a real folder (not Unsorted's merged list, not search results).
  if (view !== "layers" || mode !== "browse") return isFolder && canInto(it.id) ? { el, into: true, target: it.id } : null;
  if (dragIds.includes(it.id)) return null;
  const parent = it.parentId;
  if (it.pathIds.length === 0 && isPage(it)) return { el, into: true, target: "unsorted" };
  const before = y < 0.5;
  return { el, into: false, before, parent, index: it.index + (before ? 0 : 1) };
}

// ---------------------------------------------------------------- keys

function renderKeys(): void {
  const k = (key: string, what: string) => h("span", {}, h("b", { textContent: key }), what);
  const keys = $("#keys");
  if (mode === "search") keys.replaceChildren(k("↑ ↓", "move"), k("Enter", "open"), k("Ctrl Enter", "background"), k("M", "move"), k("Del", "delete"), k("Esc", "back"));
  else if (view === "layers") keys.replaceChildren(k("← →", "up / down a layer"), k("Enter", "open"), k("Space", "preview"), k("M", "move"), k("F2", "rename"), k("E", "edit note"), k("A", "archive"), k("Del", "delete, Ctrl Z undoes"));
  else keys.replaceChildren(k("↑ ↓", "move"), k("X", "select"), k("Shift ↑ ↓", "range"), k("Ctrl A", "all"), k("Enter", "open"), k("M", "move"), k("A", "archive"), k("Del", "delete"), k("Ctrl Z", "undo"));
}

function typing(): boolean {
  const a = document.activeElement as HTMLElement | null;
  return !!a && (a.tagName === "INPUT" || a.tagName === "TEXTAREA" || a.isContentEditable);
}

function targets(): string[] {
  if ((view === "list" || mode === "search") && sel.size) return [...sel];
  const c = current();
  return c && c !== "unsorted" && !(L.byId.get(c) as LibFolder | undefined)?.isArchive ? [c] : [];
}

function onKey(e: KeyboardEvent): void {
  if (document.querySelector(".st-modal")) return;
  if (menuOpen()) return;
  const ctrl = e.ctrlKey || e.metaKey;
  if (ctrl && e.key.toLowerCase() === "z" && !typing()) {
    e.preventDefault();
    if (mode === "tidy") void tidyUndo();
    else void undoStep();
    return;
  }
  if (mode === "tidy") return tidyKey(e);
  if (typing()) return;
  if (e.key === "/") {
    e.preventDefault();
    $<HTMLInputElement>("#search").focus();
    return;
  }
  if (e.key === "Escape" && mode === "search") {
    const input = $<HTMLInputElement>("#search");
    input.value = "";
    setQuery("");
    return;
  }
  const t = targets();
  const cur = current();
  const it = cur ? L.byId.get(cur) : undefined;
  switch (e.key) {
    case "Delete":
    case "Backspace":
      if (e.key === "Backspace" && !e.ctrlKey) break;
      e.preventDefault();
      void doDelete(t);
      return;
    case "m":
    case "M":
      if (ctrl) break;
      e.preventDefault();
      movePicker(t);
      return;
    case "a":
    case "A":
      if (ctrl) {
        if (view === "list" || mode === "search") {
          e.preventDefault();
          sel = new Set(mode === "search" ? (searchRows().filter((r) => typeof r === "string") as string[]) : listPages().map((p) => p.id));
          render();
        }
        return;
      }
      e.preventDefault();
      if (t.length && t.every((id) => L.byId.get(id)?.archived)) void doRestore(t);
      else void doArchive(t);
      return;
    case "F2":
      e.preventDefault();
      if (cur && cur !== "unsorted") startRename(cur);
      return;
    case "e":
    case "E":
      if (ctrl) break;
      if (isPage(it)) {
        e.preventDefault();
        startNote(it.id);
      }
      return;
    case " ":
      if (isPage(it)) {
        e.preventDefault();
        previewBig = !previewBig;
        document.querySelector(".st-preview-live")?.classList.toggle("is-big", previewBig);
      }
      return;
  }
  if (mode === "search" || view === "list") return listKey(e);
  layersKey(e);
}

function layersKey(e: KeyboardEvent): void {
  const ctrl = e.ctrlKey || e.metaKey;
  const ids = column(activeCol);
  const cur = colPath[activeCol];
  const i = ids.indexOf(cur);
  const select = (id: string | undefined) => {
    if (!id) return;
    colPath = [...colPath.slice(0, activeCol), id];
    render();
  };
  switch (e.key) {
    case "ArrowDown":
      e.preventDefault();
      select(ids[Math.min(ids.length - 1, i + 1)]);
      break;
    case "ArrowUp":
      e.preventDefault();
      select(ids[Math.max(0, i - 1)]);
      break;
    case "Home":
      e.preventDefault();
      select(ids[0]);
      break;
    case "End":
      e.preventDefault();
      select(ids[ids.length - 1]);
      break;
    case "ArrowRight":
    case "Enter": {
      e.preventDefault();
      const it = L.byId.get(cur);
      if (isPage(it)) {
        if (e.key === "Enter") void openPage(it, ctrl);
        break;
      }
      if (e.key === "Enter" && ctrl && cur !== "unsorted") {
        void openAll(cur);
        break;
      }
      const kids = column(activeCol + 1);
      if (!kids.length) break;
      activeCol++;
      colPath = [...colPath.slice(0, activeCol), colPath[activeCol] && kids.includes(colPath[activeCol]) ? colPath[activeCol] : kids[0]];
      render();
      break;
    }
    case "ArrowLeft":
      e.preventDefault();
      if (activeCol > 0) {
        activeCol--;
        colPath = colPath.slice(0, activeCol + 1);
        render();
      }
      break;
    case "ContextMenu": {
      e.preventDefault();
      const el = document.querySelector<HTMLElement>(`.st-node.is-selected`);
      if (el && cur !== "unsorted") showMenu(null, el, menuFor(cur));
      break;
    }
  }
}

function listKey(e: KeyboardEvent): void {
  const ctrl = e.ctrlKey || e.metaKey;
  const ids = mode === "search" ? (searchRows().filter((r) => typeof r === "string") as string[]) : listPages().map((p) => p.id);
  const i = cursor ? ids.indexOf(cursor) : -1;
  const moveTo = (j: number, extend: boolean) => {
    const id = ids[Math.max(0, Math.min(ids.length - 1, j))];
    if (!id) return;
    if (extend) {
      anchor ??= cursor ?? id;
      const a = ids.indexOf(anchor), b = ids.indexOf(id);
      sel = new Set(ids.slice(Math.min(a, b), Math.max(a, b) + 1));
    } else if (!ctrl) {
      anchor = id;
    }
    cursor = id;
    render();
  };
  switch (e.key) {
    case "ArrowDown":
      e.preventDefault();
      moveTo(i + 1, e.shiftKey);
      break;
    case "ArrowUp":
      e.preventDefault();
      if (i <= 0 && mode === "search" && !e.shiftKey) $<HTMLInputElement>("#search").focus();
      else moveTo(i - 1, e.shiftKey);
      break;
    case "Home":
      e.preventDefault();
      moveTo(0, e.shiftKey);
      break;
    case "End":
      e.preventDefault();
      moveTo(ids.length - 1, e.shiftKey);
      break;
    case "x":
    case "X":
      if (cursor) {
        e.preventDefault();
        toggle(cursor);
      }
      break;
    case "Enter": {
      e.preventDefault();
      const p = cursor ? L.byId.get(cursor) : undefined;
      if (isPage(p)) void openPage(p, ctrl);
      break;
    }
    case "Escape":
      if (sel.size) {
        e.preventDefault();
        sel.clear();
        render();
      }
      break;
    case "ContextMenu": {
      e.preventDefault();
      const el = document.querySelector<HTMLElement>(".st-tr.is-cursor");
      if (!el || !cursor) break;
      const many = sel.size > 1 ? [...sel] : [];
      showMenu(null, el, many.length ? manyMenu(many) : menuFor(cursor));
      break;
    }
  }
}

// ---------------------------------------------------------------- Tidy (spec 05)

interface TidyItem {
  id: string;
  sid: string;
  title: string;
  url: string;
  path: string[];
  pathIds: string[];
  dateAdded?: number;
  reason: TidyReason;
  done?: "kept" | "archived" | "deleted" | "moved";
  snaps?: Snap[];
  movedFrom?: Place[];
}
let session: TidyItem[] = [];
let tidyAt = 0;
let tidyMore = 0;
const tidyUndos: { i: number; undo: () => Promise<void> }[] = [];

function startTidy(): void {
  const q = tidyQueue(tidyPages(L), meta, Date.now(), trackingStart);
  session = q.slice(0, SESSION_SIZE).map(({ page, reason }) => ({ id: page.id, sid: page.sid, title: page.title, url: page.url, path: page.path, pathIds: page.pathIds, dateAdded: page.dateAdded, reason }));
  tidyMore = Math.max(0, q.length - SESSION_SIZE);
  tidyAt = 0;
  tidyUndos.length = 0;
  mode = "tidy";
  render();
}

function leaveTidy(): void {
  mode = query.trim() ? "search" : "browse";
  delete $("#head").dataset.built;
  render();
}

function tidySub(): string {
  const n = session.length;
  if (!n) return "";
  const done = session.filter((s) => s.done).length;
  return done >= n ? "All reviewed." : `${Math.min(tidyAt + 1, n)} of ${n} · old or never opened. Nothing is removed unless you say so.`;
}

function renderTidy(): void {
  const main = $("#main");
  const keys = $("#keys");
  if (!session.length) {
    main.replaceChildren(h("div", { className: "st-tidy" }, h("div", { className: "st-tidy-main" },
      h("h2", { textContent: "Nothing to tidy." }),
      h("p", { className: "st-muted", textContent: "Pages show up here when they haven't been opened for months, never were, stopped loading, or passed their “good until” date." }))));
    keys.replaceChildren();
    return;
  }
  const allDone = session.every((s) => s.done);
  const progress = h("div", { className: "st-progress", attrs: { role: "img", "aria-label": `${session.filter((s) => s.done).length} of ${session.length} reviewed` } },
    ...session.map((s) => h("i", { className: s.done ? "is-done" : "" })));
  let center: HTMLElement;
  if (allDone) {
    const kept = session.filter((s) => s.done === "kept" || s.done === "moved").length;
    const archived = session.filter((s) => s.done === "archived").length;
    const deleted = session.filter((s) => s.done === "deleted");
    const back = h("button", { type: "button", className: "st-btn st-btn-primary", textContent: "Back to library" });
    back.addEventListener("click", () => leaveTidy());
    const actions = h("div", { className: "st-actions" }, back);
    if (deleted.length) {
      const und = h("button", { type: "button", className: "st-btn", textContent: "Undo deletions" });
      und.addEventListener("click", async () => {
        for (const d of deleted) await undoTidyDelete(d);
        render();
      });
      actions.append(und);
    }
    center = h("div", { className: "st-tidy-card st-tidy-end" },
      h("h2", { textContent: `Done. ${kept} kept, ${archived} archived, ${deleted.length} deleted.` }),
      tidyMore ? h("p", { className: "st-muted", textContent: `${tidyMore} more when you feel like it.` }) : null,
      actions);
  } else {
    const it = session[tidyAt];
    const now = Date.now();
    const m = meta[it.sid];
    const live = L.byId.get(it.id);
    const btn = (label: string, key: string, ic: Parameters<typeof icon>[0], fn: () => void, primary = false) => {
      const b = h("button", { type: "button", className: `st-btn${primary ? " st-btn-primary" : ""}`, attrs: { style: "flex:1" } }, icon(ic, 15), `${label} `, h("span", { className: "st-key", textContent: key }));
      b.addEventListener("click", fn);
      return b;
    };
    const pv = isPage(live) ? preview(live) : h("div", { className: "st-preview" }, h("i"), h("i"), h("i"), h("i"), h("i"));
    center = h("div", { className: "st-tidy-card" },
      h("span", { className: "st-tidy-reason", textContent: reasonText(it.reason, now) }),
      pv,
      h("div", { className: "st-detail-titles" }, h("h2", { textContent: it.title || shortUrl(it.url) }), h("span", { className: "st-muted st-ellipsis", textContent: shortUrl(it.url) })),
      m?.note ? h("p", { className: "st-note", textContent: m.note }) : null,
      h("span", { className: "st-muted", textContent: `Saved ${whenText(it.dateAdded, now)} · in ${nameOfPath(it.path)}` }),
      it.done ? h("span", { className: "st-tidy-done", textContent: `Chosen: ${it.done}` }) : null,
      h("div", { className: "st-actions" },
        btn("Keep", "K", "check", () => void tidyDecide("kept"), true),
        btn("Archive", "A", "folder", () => void tidyDecide("archived")),
        btn("Delete", "D", "trash", () => void tidyDecide("deleted")),
      ),
      h("div", { className: "st-actions" },
        btn("Open", "O", "reopen", () => void openUrl(it.url, { background: true, windowId })),
        btn("Move", "M", "folder", () => tidyMove()),
      ),
    );
  }
  const queue = h("div", { className: "st-queue" }, h("div", { className: "st-label", textContent: "This session" }),
    ...session.map((s, i) => {
      const b = h("button", { type: "button", className: `st-hit${i === tidyAt && !allDone ? " is-selected" : ""}${s.done ? " is-done" : ""}` },
        favicon(s.url),
        h("span", { className: "st-two" }, h("span", { textContent: s.title || shortUrl(s.url) }), h("span", { className: "st-sub", textContent: s.done ? s.done : reasonShort(s.reason, Date.now()) })));
      b.addEventListener("click", () => {
        tidyAt = i;
        render();
      });
      return b;
    }));
  main.replaceChildren(h("div", { className: "st-tidy" }, h("div", { className: "st-tidy-main" }, progress, center), queue));
  const k = (key: string, what: string) => h("span", {}, h("b", { textContent: key }), what);
  keys.replaceChildren(k("K", "keep"), k("A", "archive"), k("D", "delete"), k("O", "open"), k("M", "move"), k("Ctrl Z", "undo"), k("Esc", "leave"));
  const sub = document.getElementById("tidy-sub");
  if (sub) sub.textContent = tidySub();
}

function nextUndecided(from: number): number {
  for (let j = 1; j <= session.length; j++) {
    const k = (from + j) % session.length;
    if (!session[k].done) return k;
  }
  return from;
}

async function tidyDecide(choice: "kept" | "archived" | "deleted"): Promise<void> {
  const i = tidyAt;
  const it = session[i];
  if (!it || it.done) {
    tidyAt = nextUndecided(i);
    return render();
  }
  if (choice === "kept") {
    const prev = meta[it.sid]?.keptAt ?? null;
    await libOp({ op: "meta", sid: it.sid, patch: { keptAt: Date.now() } });
    tidyUndos.push({ i, undo: async () => void (await libOp({ op: "meta", sid: it.sid, patch: { keptAt: prev } })) });
  } else if (choice === "archived") {
    await libOp({ op: "archive", ids: [it.id] });
    tidyUndos.push({ i, undo: async () => void (await libOp({ op: "restore", ids: [it.id] })) });
  } else {
    // No question here: Ctrl Z covers it for the whole session, and the end screen offers it too.
    const res = await libOp({ op: "delete", ids: [it.id] });
    it.snaps = res.snaps;
    tidyUndos.push({ i, undo: () => undoTidyDelete(it) });
  }
  it.done = choice;
  tidyAt = nextUndecided(i);
  await reload();
  render();
}

async function undoTidyDelete(it: TidyItem): Promise<void> {
  if (!it.snaps) return;
  const res = await libOp({ op: "undelete", snaps: it.snaps });
  if (res.ids?.[0]) it.id = res.ids[0];
  it.snaps = undefined;
  it.done = undefined;
  await reload();
}

function tidyMove(): void {
  const i = tidyAt;
  const it = session[i];
  if (!it || it.done) return;
  movePicker([it.id], async (dest) => {
    if ("archive" in dest) return void tidyDecide("archived");
    const res = await libOp({ op: "move", ids: [it.id], dest });
    // Moving counts as keeping.
    const prev = meta[it.sid]?.keptAt ?? null;
    await libOp({ op: "meta", sid: it.sid, patch: { keptAt: Date.now() } });
    const before = res.before ?? [];
    tidyUndos.push({ i, undo: async () => {
      await libOp({ op: "place", places: before });
      await libOp({ op: "meta", sid: it.sid, patch: { keptAt: prev } });
    } });
    it.done = "moved";
    tidyAt = nextUndecided(i);
    await reload();
    render();
  });
}

async function tidyUndo(): Promise<void> {
  const u = tidyUndos.pop();
  if (!u) return flash("Nothing to undo");
  await u.undo();
  session[u.i].done = undefined;
  tidyAt = u.i;
  await reload();
  render();
}

function tidyKey(e: KeyboardEvent): void {
  if (typing()) return;
  const k = e.key.toLowerCase();
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.key === "Escape") {
    e.preventDefault();
    return leaveTidy();
  }
  if (session.every((s) => s.done)) return;
  const it = session[tidyAt];
  if (k === "k") void tidyDecide("kept");
  else if (k === "a") void tidyDecide("archived");
  else if (k === "d") void tidyDecide("deleted");
  else if (k === "o" && it) void openUrl(it.url, { background: true, windowId });
  else if (k === "m") tidyMove();
  else if (e.key === "ArrowDown" || e.key === "ArrowRight") tidyAt = Math.min(session.length - 1, tidyAt + 1);
  else if (e.key === "ArrowUp" || e.key === "ArrowLeft") tidyAt = Math.max(0, tidyAt - 1);
  else return;
  e.preventDefault();
  if (e.key.startsWith("Arrow")) render();
}

// ---------------------------------------------------------------- start

let reloadTimer: ReturnType<typeof setTimeout> | undefined;
let reloading: Promise<void> | null = null;
async function reload(): Promise<void> {
  reloading ??= loadData().finally(() => (reloading = null));
  await reloading;
}
function reloadSoon(): void {
  clearTimeout(reloadTimer);
  reloadTimer = setTimeout(async () => {
    await reload();
    // Don't redraw under someone typing in the detail pane.
    if (typing() && !document.activeElement?.closest("#head")) return;
    render();
  }, 120);
}

async function handleGoto(): Promise<void> {
  const got = (await chrome.storage.session.get(GOTO_KEY))[GOTO_KEY] as { id?: string; unsorted?: boolean; tidy?: boolean } | undefined;
  if (!got) return;
  await chrome.storage.session.remove(GOTO_KEY);
  if (mode === "search") {
    $<HTMLInputElement>("#search").value = "";
    query = "";
    mode = "browse";
  }
  if (got.tidy) return startTidy();
  if (mode === "tidy") mode = "browse";
  goTo(got.unsorted ? "unsorted" : got.id ?? "unsorted");
  render();
}

async function main(): Promise<void> {
  await applyKit();
  windowId = (await chrome.windows.getCurrent()).id ?? -1;
  const v = (await chrome.storage.local.get(VIEW_KEY))[VIEW_KEY];
  view = v === "list" ? "list" : "layers";
  await loadData();
  colPath = ["unsorted"];
  render();
  await handleGoto();
  const m = $("#main");
  m.focus();
  document.addEventListener("keydown", onKey);
  for (const ev of [chrome.bookmarks.onCreated, chrome.bookmarks.onRemoved, chrome.bookmarks.onChanged, chrome.bookmarks.onMoved, chrome.bookmarks.onChildrenReordered]) {
    (ev as unknown as { addListener(cb: () => void): void }).addListener(reloadSoon);
  }
  chrome.storage.onChanged.addListener((c, area) => {
    if (area === "local" && (c[META_KEY] || c[SYNC_STATE_KEY] || c[RECENT_KEY])) reloadSoon();
    if (area === "session" && c[GOTO_KEY]?.newValue) void handleGoto();
  });
  addEventListener("resize", () => render());
}

void main();
