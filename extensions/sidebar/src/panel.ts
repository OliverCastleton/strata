// The side panel: Strata's vertical tab sidebar for the window it's open in.
// Markup and classes follow the Strata design kit (design/, st- prefix); behaviour follows
// design/spec/01-sidebar.md and 02-context-menus.md.

import {
  buildTree,
  countSavedTabs,
  snapshotGroup,
  restoreSteps,
  type Color,
  type Group,
  type GroupId,
  type Node,
  type SavedNode,
  type State,
  type TabInfo,
} from "./model";
import { MUTATE, type MutateMessage, type Op } from "./ops";
import { SOROS_ID } from "../../shared/ids";
import { allTabs, load, newId, onChange } from "./store";
import { SLEEP_CHOICES, SLEEP_KEY, canSleep, hostOf, normalizeSleep, sleepLabel, toggleNever, type SleepPrefs } from "./sleep";
import { MIRROR_KEY, QUIET, normalizeMirror } from "./mirror";
import { META_KEY, SAVE_GROUP, countPages, folderToNode, normalizeMeta, topGroups, unsortedPages, folderColor, type MetaStore } from "./library";
import { SYNC_STATE_KEY, type BNode } from "./sync";
import { canSave, countUnder, flattenLib, shortUrl, siteOf, type Lib } from "./libview";
import { CARD_KEY, FIND_KEY, libOp, openLibrary, type SaveCard } from "./libproto";
import { find, flatRows, groupLine, mergeGroups, type FindRow, type FindSection, type FindTab } from "./finder";
import { openUrl } from "./open";
import type { Prepared } from "./libview";
import { openGroup } from "./open";
import { SERP_KEY, normalizeSerp } from "./serp-core";
import { normalizeUrl } from "./library";
import { cardOpen, initCard } from "./card";
import { normalizeWorkspaces, workspaceColor, workspacesApi } from "./workspace";

import { closeMenu, menuOpen, openMenu, type MenuEntry, type OpenOpts } from "./menu";
import {
  blockMovePlan, canNest, containerAt, depthRange, dropZone, findNode, groupKey, reorder, siblingsOf, subgroupsOf, tabKey,
  tabsBelow, tabsIn, treeKey, visibleRows, activeUnder, type Anchor, type Row, type TreeKey,
} from "./tree";
import {
  skinChoices, THEMES, THEME_LABELS, applyKit, h, icon, layersMark, loadPrefs, savePrefs, type IconName,
} from "../../shared/ui";
import { hostParams } from "./host";
import { showsRail, sidebarApi, takeKeyboard } from "./hosted";

let sleepPrefs: SleepPrefs = normalizeSleep(undefined);
let mirrorOn = true;
const saveSleep = (p: SleepPrefs) => chrome.storage.local.set({ [SLEEP_KEY]: p });
function sleepTabs(list: TabInfo[]): void {
  for (const t of list) if (canSleep(t, sleepPrefs)) void chrome.tabs.discard(t.id).catch(() => {});
}

/** Send changes to the background worker, which owns all writes. */
async function mutate(...ops: Op[]): Promise<void> {
  if (!ops.length) return;
  const res = await chrome.runtime.sendMessage<MutateMessage, { ok: boolean; error?: string }>({ type: MUTATE, ops });
  if (!res?.ok) throw new Error(res?.error ?? "update failed");
}

const $ = <T extends HTMLElement>(sel: string) => document.querySelector(sel) as T;
const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");

let windowId = -1;
/** In the browser's tab strip column (Strata's host-sidebar patch) rather than the side panel. */
let hosted = false;
/** The browser's collapse state for this window's column, when hosted with the sidebar API. */
let hostCollapsed = false;
const hostApi = sidebarApi();
let state: State;
let tabs: TabInfo[] = [];
let tree: Node[] = [];
let rows: Row[] = [];
let query = "";
let editing = false;
let savedOpen = true;
/** The tree's single tab stop. */
let focusKey: string | undefined;
let lastActive: number | undefined;
let lastSig = "";

// ---------------------------------------------------------------- helpers

function favicon(url: string, version?: string): string {
  const u = new URL(chrome.runtime.getURL("/_favicon/"));
  u.searchParams.set("pageUrl", url);
  u.searchParams.set("size", "32");
  if (version) u.searchParams.set("v", shortHash(version));
  return u.toString();
}

/**
 * Chromium's favicon service answers with a globe until it has stored the page's icon, and the image
 * cache keeps that answer. The tab reports its icon a moment before the service has it, so a tab's icon is
 * asked for again when its address changes and once more when it has settled.
 */
const FAV_SETTLE_MS = 1500;
const favSeen = new Map<string, number>();
let favTimer: ReturnType<typeof setTimeout> | undefined;

function tabIconVersion(t: TabInfo): string | undefined {
  if (!t.favIconUrl) return undefined;
  const key = `${t.id} ${t.favIconUrl}`;
  const now = Date.now();
  let at = favSeen.get(key);
  if (at === undefined) {
    if (favSeen.size > 500) for (const [k, v] of favSeen) if (now - v > 60_000) favSeen.delete(k);
    favSeen.set(key, (at = now));
  }
  if (now - at >= FAV_SETTLE_MS) return `${t.favIconUrl} settled`;
  favTimer ??= setTimeout(() => {
    favTimer = undefined;
    void render();
  }, FAV_SETTLE_MS - (now - at) + 50);
  return t.favIconUrl;
}

function shortHash(text: string): string {
  let h = 5381;
  for (let i = 0; i < text.length; i++) h = ((h << 5) + h + text.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}

function fav(url: string, version?: string): HTMLImageElement {
  return h("img", { className: "st-fav", src: favicon(url, version), alt: "", attrs: { "aria-hidden": "true" } });
}

function iconBtn(name: IconName, label: string, className = "st-iconbtn", size = 15): HTMLButtonElement {
  return h("button", { type: "button", className, title: label, attrs: { "aria-label": label } }, icon(name, size));
}

function tabById(id: number): TabInfo | undefined {
  return tabs.find((t) => t.id === id);
}

/** Groups of this window in tree order, with their depth. */
function groupsInTreeOrder(): { g: Group; depth: number }[] {
  const out: { g: Group; depth: number }[] = [];
  const walk = (list: Node[], depth: number) => {
    for (const n of list) if (n.kind === "group") {
      out.push({ g: n.group, depth });
      walk(n.children, depth + 1);
    }
  };
  walk(tree, 0);
  // Empty groups are in the tree too (buildTree keeps them); anything missing goes last.
  for (const g of Object.values(state.groups)) if (g.windowId === windowId && !out.some((x) => x.g.id === g.id)) out.push({ g, depth: 0 });
  return out;
}

function groupPath(id: GroupId): string {
  const parts: string[] = [];
  let g: Group | undefined = state.groups[id];
  while (g) {
    parts.unshift(g.name);
    g = g.parentId ? state.groups[g.parentId] : undefined;
  }
  return parts.join(" / ");
}

function isUnder(id: GroupId, ancestor: GroupId): boolean {
  let g = state.groups[id];
  while (g?.parentId) {
    if (g.parentId === ancestor) return true;
    g = state.groups[g.parentId];
  }
  return false;
}

/** Tabs in a group and all its subgroups. */
function tabsUnder(id: GroupId): TabInfo[] {
  return tabs.filter((t) => {
    const gid = state.tabs[String(t.id)]?.groupId;
    return gid !== undefined && (gid === id || isUnder(gid, id));
  });
}

function windowOrder(): number[] {
  return tabs.filter((t) => t.windowId === windowId).sort((a, b) => a.index - b.index).map((t) => t.id);
}

/** The row element for a key that is actually shown (an active tab can be in two places: inside its
 * collapsed group, hidden, and in the peek row under the header). */
function rowEl(key: string): HTMLElement | null {
  const all = Array.from(document.querySelectorAll<HTMLElement>(`#tabs [data-key="${CSS.escape(key)}"]`));
  const hidden = (e: HTMLElement) =>
    !!e.closest(".st-group.is-collapsed > .st-group-wrap") || !!e.closest(".st-group:not(.is-collapsed) > .st-group-peek");
  return all.find((e) => !hidden(e)) ?? all[0] ?? null;
}

// ---------------------------------------------------------------- moving things (tabs and whole groups)

/** Tabs that move with an item: the tab, or every tab under a group. */
function movingTabs(key: string): number[] {
  const n = findNode(tree, key);
  return n ? tabsIn(n) : [];
}

/**
 * Put an item (tab or group) into `container` at `anchor`, keeping the real tab order in step with the
 * tree. A group moves all its tabs with it. With no anchor (undefined) tabs stay where they are.
 */
async function moveItem(key: string, container: GroupId | null, anchor: Anchor | undefined): Promise<void> {
  const moving = movingTabs(key);
  if (key.startsWith("g:")) {
    const id = key.slice(2);
    if (!canNest(state, id, container) || container === id) return;
  }
  if (moving.length && anchor !== undefined) {
    const before = windowOrder();
    const want = reorder(before, moving, anchor);
    const steps = blockMovePlan(before, moving, want);
    // Moving tabs can take them in or out of native groups for a moment: tell the worker not to
    // read that as the person regrouping them. It puts the native groups right afterwards.
    if (steps.length) await chrome.runtime.sendMessage({ type: QUIET, ms: 1500 }).catch(() => {});
    for (const step of steps) await chrome.tabs.move(step.id, { index: step.index }).catch(() => {});
  }
  if (key.startsWith("g:")) {
    const id = key.slice(2);
    if ((state.groups[id]?.parentId ?? null) !== container) await mutate(["moveGroup", id, container]);
  } else {
    const t = tabById(Number(key.slice(2)));
    if (t && (state.tabs[String(t.id)]?.groupId ?? null) !== container) await mutate(["assignTab", t, container]);
  }
}

const firstTab = (n: Node | undefined) => (n ? tabsIn(n)[0] : undefined);
const lastTabOf = (n: Node | undefined, skip: number[] = []) => (n ? tabsIn(n).filter((x) => !skip.includes(x)).pop() : undefined);
const after = (id: number | undefined): Anchor => (id === undefined ? null : { after: id });

/** `]`: into the group just above, at its end. */
async function indent(key: string): Promise<void> {
  const sib = siblingsOf(tree, key);
  const prev = sib && sib.list[sib.index - 1];
  if (!prev || prev.kind !== "group") return;
  const last = lastTabOf(prev);
  await moveItem(key, prev.group.id, last === undefined ? undefined : { after: last });
  if (prev.group.collapsed) await mutate(["toggleCollapsed", prev.group.id]);
}

/** `[`: out of its group, just after it. */
async function outdent(key: string): Promise<void> {
  const sib = siblingsOf(tree, key);
  if (!sib || sib.parent === null) return;
  const parent = state.groups[sib.parent];
  const parentNode = findNode(tree, groupKey(sib.parent));
  const last = lastTabOf(parentNode, movingTabs(key));
  await moveItem(key, parent?.parentId ?? null, last === undefined ? undefined : { after: last });
}

/** Ctrl Shift PgUp / PgDn: swap with the sibling above or below. */
async function shift(key: string, dir: -1 | 1): Promise<void> {
  const sib = siblingsOf(tree, key);
  const other = sib && sib.list[sib.index + dir];
  if (!sib || !other) return;
  const anchor: Anchor = dir < 0 ? (firstTab(other) !== undefined ? { before: firstTab(other)! } : null) : after(lastTabOf(other));
  if (!anchor) return;
  await moveItem(key, sib.parent, anchor);
}

// ---------------------------------------------------------------- inline editing

/**
 * Swap a row's button for a same-looking div holding a text field (a field
 * inside a button would swallow keys), then re-render when done.
 */
function editInline(button: HTMLElement, titleSel: string, initial: string, onDone: (value: string | null) => void): void {
  editing = true;
  const box = h("div", { className: button.className });
  for (const c of Array.from(button.childNodes)) box.append(c.cloneNode(true));
  const input = h("input", { className: "st-inline-edit", value: initial, type: "text" });
  const title = box.querySelector(titleSel);
  if (title) title.replaceWith(input);
  else box.append(input);
  box.querySelectorAll(".st-renamed-mark, .st-count").forEach((x) => x.remove());
  button.replaceWith(box);
  input.focus();
  input.select();
  let finished = false;
  const finish = (value: string | null) => {
    if (finished) return;
    finished = true;
    editing = false;
    onDone(value);
    lastSig = "";
    void render(true);
  };
  input.addEventListener("keydown", (e) => {
    e.stopPropagation();
    // preventDefault stops the key from also pressing the row button that gets focus back.
    if (e.key === "Enter") {
      e.preventDefault();
      finish(input.value);
    }
    if (e.key === "Escape") {
      e.preventDefault();
      finish(null);
    }
  });
  input.addEventListener("blur", () => finish(input.value));
}

function startTabRename(tabId: number): void {
  const btn = document.querySelector<HTMLElement>(`#side [data-tab="${tabId}"] > .st-tab-main`);
  const tab = tabById(tabId);
  if (!btn || !tab) return;
  focusKey = tabKey(tabId);
  const current = btn.querySelector(".st-tab-title")?.textContent ?? "";
  editInline(btn, ".st-tab-title", current, (v) => {
    if (v !== null) void mutate(["renameTab", tab, v.trim() === "" || v === tab.title ? null : v]);
  });
}

function startGroupRename(id: GroupId): void {
  const btn = document.querySelector<HTMLElement>(`#side [data-group="${id}"] > .st-group-head`);
  if (!btn) return;
  focusKey = groupKey(id);
  editInline(btn, ".st-group-name", state.groups[id]?.name ?? "", (v) => {
    if (v !== null && v.trim()) void mutate(["renameGroup", id, v.trim()]);
  });
}

// ---------------------------------------------------------------- notes (with Undo)

let flashTimer: ReturnType<typeof setTimeout> | undefined;
/** A short note at the bottom, optionally with an Undo button (8 s). Announced politely. */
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
  flashTimer = setTimeout(() => {
    if (!f.contains(document.activeElement)) f.classList.remove("is-shown");
    else f.addEventListener("focusout", () => f.classList.remove("is-shown"), { once: true });
  }, undo ? 8000 : 1600);
}

interface ClosedTab {
  url: string;
  index: number;
  groupId?: GroupId;
  customTitle?: string;
}

/**
 * Close tabs, and offer Undo that brings them back with their groups and names. `groups` are groups that
 * are deleted along with them (closing a whole group) and get recreated on Undo.
 */
async function closeWithUndo(ids: number[], groups: Group[] = []): Promise<void> {
  if (!ids.length && !groups.length) return;
  const snap: ClosedTab[] = ids.map((id) => tabById(id)).filter((t): t is TabInfo => !!t).map((t) => ({
    url: t.url, index: t.index, groupId: state.tabs[String(t.id)]?.groupId, customTitle: state.tabs[String(t.id)]?.customTitle,
  }));
  if (ids.length) await chrome.tabs.remove(ids).catch(() => {});
  if (groups.length) await mutate(...groups.map((g): Op => ["deleteGroup", g.id]));
  const n = snap.length;
  flash(n ? `Closed ${n} tab${n === 1 ? "" : "s"}` : "Closed group", () => void undoClose(snap, groups));
}

async function undoClose(snap: ClosedTab[], groups: Group[]): Promise<void> {
  // Groups first, parents before children, with their old ids so tabs can go back in.
  const ops: Op[] = [];
  const pending = [...groups];
  const made = new Set(Object.keys(state.groups));
  while (pending.length) {
    const i = pending.findIndex((g) => !g.parentId || made.has(g.parentId));
    const g = pending.splice(i < 0 ? 0 : i, 1)[0];
    ops.push(["createGroup", { id: g.id, name: g.name, color: g.color, windowId, parentId: g.parentId && made.has(g.parentId) ? g.parentId : null }]);
    made.add(g.id);
    if (g.collapsed) ops.push(["toggleCollapsed", g.id]);
  }
  if (ops.length) await mutate(...ops);
  // Restore from the browser's recently closed list (keeps each tab's history), else reopen the address.
  const recent = await chrome.sessions.getRecentlyClosed({ maxResults: 25 }).catch(() => [] as chrome.sessions.Session[]);
  const used = new Set<string>();
  const back: { tab: chrome.tabs.Tab; s: ClosedTab }[] = [];
  for (const s of [...snap].sort((a, b) => a.index - b.index)) {
    const hit = recent.find((r) => r.tab?.sessionId && !used.has(r.tab.sessionId) && r.tab.url === s.url);
    let tab: chrome.tabs.Tab | undefined;
    if (hit?.tab?.sessionId) {
      used.add(hit.tab.sessionId);
      tab = (await chrome.sessions.restore(hit.tab.sessionId).catch(() => undefined))?.tab;
    }
    tab ??= await chrome.tabs.create({ windowId, url: s.url, index: s.index, active: false }).catch(() => undefined);
    if (tab?.id !== undefined) back.push({ tab, s });
  }
  // Restored tabs don't always land where they were: put them back, left to right.
  for (const { tab, s } of [...back].sort((a, b) => a.s.index - b.s.index)) {
    await chrome.tabs.move(tab.id!, { index: s.index }).catch(() => {});
  }
  const tabOps: Op[] = [];
  for (const { tab, s } of back) {
    const info = { id: tab.id!, url: tab.url || tab.pendingUrl || s.url, windowId: tab.windowId };
    if (s.groupId && made.has(s.groupId)) tabOps.push(["assignTab", info, s.groupId]);
    if (s.customTitle) tabOps.push(["renameTab", info, s.customTitle]);
  }
  await mutate(...tabOps);
}

// ---------------------------------------------------------------- menus

function menuAt(e: MouseEvent | null, row: HTMLElement | null, entries: MenuEntry[], back?: () => void): void {
  const opts: OpenOpts = { keyboard: !e, onReturn: back };
  if (e) openMenu(e.clientX, e.clientY, entries, opts);
  else {
    const r = (row ?? document.body).getBoundingClientRect();
    openMenu(r.left + 16, r.bottom, entries, opts);
  }
}

const refocusTree = () => focusRow(focusKey);

function groupChoices(onPick: (id: GroupId | "__new__") => void, exclude?: GroupId | null): MenuEntry[] {
  const items: MenuEntry[] = groupsInTreeOrder()
    .filter(({ g }) => g.id !== exclude)
    .map(({ g, depth }): MenuEntry => ({ label: g.name, icon: "folder", indent: depth, action: () => onPick(g.id) }));
  if (items.length) items.push({ sep: true });
  items.push({ label: "New group", icon: "plus", action: () => onPick("__new__") });
  return items;
}

async function newGroup(opts: { parentId?: GroupId | null; withTab?: TabInfo; name?: string } = {}): Promise<GroupId> {
  const id = newId();
  const used = new Set(Object.values(state.groups).filter((g) => g.windowId === windowId).map((g) => g.color));
  const color = (["blue", "red", "yellow", "green", "pink", "purple", "cyan", "orange", "grey"] as Color[]).find((c) => !used.has(c));
  const ops: Op[] = [["createGroup", { id, name: opts.name ?? "New group", windowId, parentId: opts.parentId ?? null, ...(color ? { color } : {}) }]];
  if (opts.withTab) ops.push(["assignTab", opts.withTab, id]);
  await mutate(...ops);
  pendingRename = id;
  return id;
}

let pendingRename: GroupId | null = null;

async function newTabBelow(tab: TabInfo): Promise<void> {
  const t = await chrome.tabs.create({ windowId, index: tab.index + 1, active: true });
  const gid = state.tabs[String(tab.id)]?.groupId;
  if (t.id !== undefined && gid) await mutate(["assignTab", { id: t.id, url: t.pendingUrl ?? "", windowId }, gid]);
}

async function duplicate(tab: TabInfo): Promise<void> {
  const t = await chrome.tabs.duplicate(tab.id);
  const gid = state.tabs[String(tab.id)]?.groupId;
  if (t?.id !== undefined && gid) await mutate(["assignTab", { id: t.id, url: t.url ?? tab.url, windowId }, gid]);
}

async function copyAddress(tab: TabInfo): Promise<void> {
  try {
    await navigator.clipboard.writeText(tab.url);
    flash("Copied");
  } catch {
    flash("Couldn't copy");
  }
}

function sleepItems(tab: TabInfo): MenuEntry[] {
  const out: MenuEntry[] = [];
  if (canSleep(tab, sleepPrefs)) out.push({ label: "Sleep now", icon: "moon", action: () => sleepTabs([tab]) });
  const host = hostOf(tab.url);
  if (host) out.push({ label: `Never sleep ${host}`, icon: "moon", checked: sleepPrefs.never.includes(host), action: () => void saveSleep(toggleNever(sleepPrefs, host)) });
  return out;
}

function tabMenu(tab: TabInfo): MenuEntry[] {
  if (tab.pinned) return pinnedMenu(tab);
  const meta = state.tabs[String(tab.id)];
  const items: MenuEntry[] = [
    { label: "New tab below", icon: "plus", action: () => void newTabBelow(tab) },
    { label: "Rename", icon: "pencil", kbd: "F2", action: () => startTabRename(tab.id) },
  ];
  if (meta?.customTitle) items.push({ label: "Reset title", icon: "reset", action: () => void mutate(["renameTab", tab, null]) });
  items.push(
    { label: "Duplicate", icon: "copy", action: () => void duplicate(tab) },
    { label: "Pin tab", icon: "pin", action: () => void chrome.tabs.update(tab.id, { pinned: true }) },
    { label: tab.muted ? "Unmute tab" : "Mute tab", icon: tab.muted ? "sound" : "mute", action: () => void chrome.tabs.update(tab.id, { muted: !tab.muted }) },
    { sep: true },
    {
      label: meta?.groupId ? "Move to group" : "Add to group",
      icon: "folder",
      submenu: () =>
        groupChoices((gid) => {
          if (gid === "__new__") void newGroup({ withTab: tab });
          else void moveItem(tabKey(tab.id), gid, after(lastTabOf(findNode(tree, groupKey(gid)), [tab.id])));
        }, meta?.groupId),
    },
  );
  if (meta?.groupId) items.push({ label: "Remove from group", icon: "ungroup", action: () => void mutate(["assignTab", tab, null]) });
  if (canSave(tab.url)) items.push({ label: "Save to library", icon: "save", action: () => void saveTab(tab) });
  items.push({ label: "Copy address", icon: "copy", action: () => void copyAddress(tab) });
  const sleep = sleepItems(tab);
  if (sleep.length) items.push({ sep: true }, ...sleep);
  items.push({ sep: true }, { label: "Close tab", icon: "close", kbd: "Ctrl W", danger: true, action: () => void chrome.tabs.remove(tab.id) });
  const below = tabsBelow(tree, tab.id);
  if (below.length) items.push({ label: "Close tabs below", icon: "close", danger: true, action: () => void closeWithUndo(below) });
  return items;
}

function pinnedMenu(tab: TabInfo): MenuEntry[] {
  const sleep = sleepItems(tab);
  return [
    { label: "Duplicate", icon: "copy", action: () => void chrome.tabs.duplicate(tab.id) },
    { label: "Unpin tab", icon: "pin", action: () => void chrome.tabs.update(tab.id, { pinned: false }) },
    { label: tab.muted ? "Unmute tab" : "Mute tab", icon: tab.muted ? "sound" : "mute", action: () => void chrome.tabs.update(tab.id, { muted: !tab.muted }) },
    { label: "Copy address", icon: "copy", action: () => void copyAddress(tab) },
    ...(canSave(tab.url) ? [{ label: "Save to library", icon: "save", action: () => void saveTab(tab) } as MenuEntry] : []),
    ...(sleep.length ? [{ sep: true } as MenuEntry, ...sleep] : []),
    { sep: true },
    { label: "Close tab", icon: "close", kbd: "Ctrl W", danger: true, action: () => void chrome.tabs.remove(tab.id) },
  ];
}

function groupMenu(id: GroupId): MenuEntry[] {
  const g = state.groups[id];
  const under = tabsUnder(id);
  const subs = subgroupsOf(state, id);
  const items: MenuEntry[] = [
    { head: g.name, sub: `${under.length} tab${under.length === 1 ? "" : "s"}`, color: g.color },
    { swatches: g.color, pick: (c) => void mutate(["setGroupColor", id, c]) },
    { label: "Rename group", icon: "pencil", kbd: "F2", action: () => startGroupRename(id) },
    { label: "New tab in group", icon: "plus", action: () => void newTabIn(id) },
    { label: "New subgroup", icon: "folder", action: () => void newGroup({ parentId: id }) },
  ];
  if (subs.length) {
    items.push({
      label: "Collapse all inside",
      icon: "chevron",
      action: () => void mutate(...subs.filter((s) => !state.groups[s].collapsed).map((s): Op => ["toggleCollapsed", s])),
    });
  }
  const targets: MenuEntry[] = [];
  if (g.parentId) targets.push({ label: "Top level", icon: "ungroup", action: () => void moveItem(groupKey(id), null, null) });
  for (const { g: x, depth } of groupsInTreeOrder()) {
    if (x.id === id || x.id === g.parentId || isUnder(x.id, id)) continue;
    targets.push({ label: x.name, icon: "folder", indent: depth, action: () => void moveItem(groupKey(id), x.id, after(lastTabOf(findNode(tree, groupKey(x.id)), movingTabs(groupKey(id))))) });
  }
  if (targets.length) items.push({ label: "Move into", icon: "right", submenu: () => targets });
  items.push(
    { sep: true },
    { label: "Save group", icon: "save", action: () => void saveGroupNow(id) },
    {
      label: "Save and close",
      icon: "save",
      action: async () => {
        await saveGroupNow(id);
        await closeGroup(id, false);
      },
    },
  );
  if (under.some((t) => canSleep(t, sleepPrefs))) items.push({ label: "Sleep group", icon: "moon", action: () => sleepTabs(under) });
  items.push(
    { label: "Ungroup (keep tabs)", icon: "ungroup", action: () => void mutate(["deleteGroup", id]) },
    { sep: true },
    { label: "Close group and its tabs", icon: "trash", danger: true, action: () => void closeGroup(id) },
  );
  return items;
}

function emptySpaceMenu(): MenuEntry[] {
  return [
    { label: "New tab", icon: "plus", kbd: "Ctrl T", action: () => void chrome.tabs.create({ windowId }) },
    { label: "New group", icon: "folder", action: () => void newGroup() },
    { label: "Reopen closed tab", icon: "reopen", kbd: "Ctrl Shift T", action: () => void chrome.sessions.restore().catch(() => flash("Nothing to reopen")) },
  ];
}

function libraryGroupMenu(folder: BNode): MenuEntry[] {
  const sid = lib.map[folder.id];
  const color = folderColor(folder.title, lib.meta[sid]);
  return [
    { head: folder.title, sub: `${countPages(folder)} saved`, color },
    { swatches: color, pick: (c) => void libOp({ op: "meta", sid, patch: { color: c } }) },
    { label: "Open all as a group", icon: "reopen", action: () => void openFolder(folder) },
    { label: "Open in library", icon: "folder", action: () => void openLibrary({ id: folder.id }, windowId) },
    {
      label: "New group inside",
      icon: "plus",
      action: async () => {
        const res = await libOp({ op: "folder", dest: { folderId: folder.id }, title: "New group" });
        if (res.folderId) void openLibrary({ id: res.folderId }, windowId);
      },
    },
    { label: "Rename", icon: "pencil", action: () => startSavedRename(folder) },
    { sep: true },
    {
      label: "Archive group",
      icon: "folder",
      action: async () => {
        const res = await libOp({ op: "archive", ids: [folder.id] });
        if (res.ok) flash(`Archived “${folder.title}”`, () => void libOp({ op: "restore", ids: [folder.id] }));
      },
    },
    {
      label: "Delete group",
      icon: "trash",
      danger: true,
      action: async () => {
        const res = await libOp({ op: "delete", ids: [folder.id] });
        if (res.ok && res.snaps) {
          const snaps = res.snaps;
          flash(`Deleted “${folder.title}”`, () => void libOp({ op: "undelete", snaps }));
        }
      },
    },
  ];
}

function startSavedRename(folder: BNode): void {
  const btn = document.querySelector<HTMLElement>(`#saved [data-folder="${CSS.escape(folder.id)}"]`);
  if (!btn) return;
  editInline(btn, ".st-grow", folder.title, (v) => {
    if (v !== null && v.trim() && v.trim() !== folder.title) void libOp({ op: "rename", id: folder.id, title: v.trim() });
  });
}

async function skinMenu(x: number, y: number): Promise<void> {
  const p = await loadPrefs();
  const serp = normalizeSerp((await chrome.storage.local.get(SERP_KEY))[SERP_KEY]);
  openMenu(x, y, [
    { head: "Skin" },
    ...skinChoices(p).map((s): MenuEntry => ({ label: s.label, checked: p.skin === s.value, action: () => void savePrefs({ ...p, skin: s.value }) })),
    { sep: true },
    { head: "Theme" },
    ...THEMES.map((t): MenuEntry => ({ label: THEME_LABELS[t], checked: p.theme === t, action: () => void savePrefs({ ...p, theme: t }) })),
    { sep: true },
    {
      label: `Tab sleep: ${sleepLabel(sleepPrefs.after).replace("After ", "")}`,
      icon: "moon",
      submenu: () => [
        { head: "Unload tabs left in the background" },
        ...SLEEP_CHOICES.map((m): MenuEntry => ({ label: sleepLabel(m), checked: sleepPrefs.after === m, action: () => void saveSleep({ ...sleepPrefs, after: m }) })),
        { sep: true },
        { label: "Keep pinned tabs awake", checked: sleepPrefs.keepPinned, action: () => void saveSleep({ ...sleepPrefs, keepPinned: !sleepPrefs.keepPinned }) },
        { label: "Sleep other tabs now", icon: "moon", action: () => sleepTabs(tabs.filter((t) => t.windowId === windowId && !(sleepPrefs.keepPinned && t.pinned))) },
        ...(sleepPrefs.never.length ? [{ sep: true } as MenuEntry, { head: "Never sleep" } as MenuEntry, ...sleepPrefs.never.map((h): MenuEntry => ({ label: h, checked: true, action: () => void saveSleep(toggleNever(sleepPrefs, h)) }))] : []),
      ],
    },
    {
      label: "Show groups in the tab strip",
      icon: "folder",
      checked: mirrorOn,
      action: () => void chrome.storage.local.set({ [MIRROR_KEY]: { on: !mirrorOn } }),
    },
    {
      label: "Strata look on DuckDuckGo",
      icon: "search",
      checked: !serp.off,
      action: () => void chrome.storage.local.set({ [SERP_KEY]: { ...serp, off: !serp.off } }),
    },
    { label: "Sync bookmarks and groups…", icon: "reset", action: () => void chrome.runtime.openOptionsPage() },
    { label: "Keyboard shortcuts…", icon: "settings", action: () => void chrome.tabs.create({ url: chrome.runtime.getURL("shortcuts.html") }) },
  ], { onReturn: () => $("#skin").focus() });
}

/** Close a group with its tabs. Above 20 tabs, ask first. */
async function closeGroup(id: GroupId, ask = true): Promise<void> {
  const ids = tabsUnder(id).map((t) => t.id);
  const doomed = [id, ...Object.values(state.groups).filter((g) => isUnder(g.id, id)).map((g) => g.id)].map((gid) => state.groups[gid]).filter(Boolean);
  if (ask && ids.length > 20) {
    const row = rowEl(groupKey(id));
    menuAt(null, row, [
      { head: `Close ${ids.length} tabs?` },
      { label: "Close group and its tabs", icon: "trash", danger: true, action: () => void closeWithUndo(ids, doomed) },
      { label: "Cancel", icon: "close", action: () => undefined },
    ], refocusTree);
    return;
  }
  await closeWithUndo(ids, doomed);
}

async function newTabIn(id: GroupId): Promise<void> {
  const inGroup = tabsUnder(id);
  const index = inGroup.length ? Math.max(...inGroup.map((t) => t.index)) + 1 : undefined;
  const t = await chrome.tabs.create({ windowId, index, active: true });
  if (t.id !== undefined) await mutate(["assignTab", { id: t.id!, url: t.pendingUrl ?? "", windowId }, id]);
}

/** Save group: its tabs go into the library (a bookmark folder with the same name), adding only new pages. */
async function saveGroupNow(id: GroupId): Promise<void> {
  const node = snapshotGroup(state, id, tabs);
  const res = await chrome.runtime.sendMessage<{ type: string; node: SavedNode }, { ok: boolean; added?: number; error?: string }>({ type: SAVE_GROUP, node });
  if (!res?.ok) {
    flash("Couldn't save the group");
    return;
  }
  flash(res.added ? `Saved “${node.name}”` : `“${node.name}” is already saved`);
}

/** Open a library folder as a live group. Above 20 pages, ask first. */
async function openFolder(folder: BNode, ask = true): Promise<void> {
  const node = folderToNode(folder, lib.map, lib.meta);
  const n = countSavedTabs(node);
  if (ask && n > 20) {
    menuAt(null, document.querySelector<HTMLElement>("#saved .st-label"), [
      { head: `Open ${n} pages?` },
      { label: "Open all as a group", icon: "reopen", action: () => void openFolder(folder, false) },
      { label: "Cancel", icon: "close", action: () => undefined },
    ]);
    return;
  }
  await restoreSaved(node);
}

async function openFolderAt(folder: BNode, container: GroupId | null, anchor: Anchor | undefined): Promise<void> {
  const id = await restoreSaved(folderToNode(folder, lib.map, lib.meta));
  if (!id) return;
  [state, tabs] = await Promise.all([load(), allTabs()]);
  tree = buildTree(state, windowId, tabs);
  await moveItem(groupKey(id), container, anchor);
}

async function restoreSaved(root: SavedNode): Promise<GroupId | undefined> {
  return openGroup(root, windowId);
}

/** Save a tab into the library and show the card (spec 03). */
async function saveTab(tab: TabInfo): Promise<void> {
  const res = await libOp({ op: "save", tabId: tab.id, windowId });
  if (!res.ok) flash(res.error ?? "Couldn't save");
}

// ---------------------------------------------------------------- drag and drop

type Drop = { el: HTMLElement; key?: string; zone: "before" | "into" | "after"; container: GroupId | null; anchor: Anchor | undefined; depth: number };

let dragKey: string | null = null;
let drop: Drop | null = null;
let openTimer: ReturnType<typeof setTimeout> | undefined;
let openTarget: string | null = null;

function line(): HTMLElement {
  let l = document.getElementById("drop-line");
  if (!l) {
    l = h("div", { className: "st-drop-line is-float", id: "drop-line", attrs: { "aria-hidden": "true" } });
    $("#tabs").append(l);
  }
  return l;
}

function clearDrop(): void {
  drop = null;
  document.getElementById("drop-line")?.remove();
  document.querySelectorAll(".is-drop-target").forEach((x) => x.classList.remove("is-drop-target"));
  clearTimeout(openTimer);
  openTarget = null;
}

/** Left edge of the row at `depth` among `row`'s ancestors, for the insertion line and depth choice. */
function leftAt(row: Row, el: HTMLElement, depth: number): number {
  if (depth >= row.depth) return el.getBoundingClientRect().left;
  if (depth === 0) return $("#tabs").getBoundingClientRect().left + 6;
  return rowEl(groupKey(row.ancestors[depth]))?.getBoundingClientRect().left ?? el.getBoundingClientRect().left;
}

function computeDrop(e: DragEvent): Drop | null {
  if (!dragKey) return null;
  // The whole row counts: a tab's row div, or a group's header.
  const target = (e.target as HTMLElement).closest<HTMLElement>("[data-drag]");
  if (!target || !$("#tabs").contains(target)) {
    // Below everything: to the top level, at the end.
    const end = (e.target as HTMLElement).closest(".st-tabs-end, .st-newtab");
    return end ? { el: end as HTMLElement, zone: "before", container: null, anchor: null, depth: 0 } : null;
  }
  const key = target.dataset.drag!;
  const i = target.classList.contains("st-peek-row") ? rows.findIndex((r) => r.key === key && r.peek) : rows.findIndex((r) => r.key === key && !r.peek);
  if (i < 0 || key === dragKey) return null;
  const row = rows[i];
  if (dragKey.startsWith("g:") && (key === dragKey || row.ancestors.includes(dragKey.slice(2)))) return null;
  const r = target.getBoundingClientRect();
  const zone = dropZone(row.kind, (e.clientY - r.top) / r.height);
  const node = findNode(tree, key);
  const skip = movingTabs(dragKey);
  const container0 = row.ancestors[row.ancestors.length - 1] ?? null;

  if (zone === "into" && row.kind === "group") {
    const gid = key.slice(2);
    const last = lastTabOf(node, skip);
    return { el: target, key, zone, container: gid, anchor: last === undefined ? undefined : { after: last }, depth: row.depth + 1 };
  }
  if (zone === "before") {
    const first = firstTab(node);
    return { el: target, key, zone, container: container0, anchor: first === undefined || skip.includes(first) ? undefined : { before: first }, depth: row.depth };
  }
  // After: below the last row of nested groups, moving left picks a shallower depth.
  const range = row.peek ? { min: row.depth, max: row.depth } : depthRange(rows, i);
  let depth = range.max;
  while (depth > range.min && e.clientX < leftAt(row, target, depth)) depth--;
  const container = containerAt(row, depth);
  const outer = depth < row.depth ? findNode(tree, groupKey(row.ancestors[depth])) : node;
  const last = lastTabOf(outer, skip);
  return { el: target, key, zone, container, anchor: last === undefined ? undefined : { after: last }, depth };
}

function showDrop(d: Drop): void {
  document.querySelectorAll(".is-drop-target").forEach((x) => x.classList.remove("is-drop-target"));
  if (d.zone === "into" && d.container) {
    document.getElementById("drop-line")?.remove();
    document.querySelector(`#tabs [data-group="${CSS.escape(d.container)}"]`)?.classList.add("is-drop-target");
    return;
  }
  const l = line();
  const list = $("#tabs").getBoundingClientRect();
  const r = d.el.getBoundingClientRect();
  const row = rows.find((x) => x.key === d.key);
  const left = row ? leftAt(row, d.el, d.depth) : r.left;
  const box = d.zone === "before" ? r.top : (d.depth < (row?.depth ?? 0) || row?.kind === "group" ? groupBottom(d.el) : r.bottom);
  l.style.top = `${box - list.top + $("#tabs").scrollTop - 1}px`;
  l.style.left = `${left - list.left + 6}px`;
}

/** Bottom edge of a group (header plus open body) that a header belongs to. */
function groupBottom(el: HTMLElement): number {
  const box = el.closest(".st-group");
  return (box ?? el).getBoundingClientRect().bottom;
}

function setupDrag(): void {
  const list = $("#tabs");
  list.addEventListener("dragstart", (e) => {
    const src = (e.target as HTMLElement).closest<HTMLElement>("[data-drag]");
    if (!src) return;
    dragKey = src.dataset.drag!;
    e.dataTransfer?.setData("text/plain", dragKey);
    if (e.dataTransfer) e.dataTransfer.effectAllowed = "move";
    src.classList.add("is-dragging");
    closeMenu(0, false);
  });
  list.addEventListener("dragend", (e) => {
    (e.target as HTMLElement).closest?.("[data-drag]")?.classList.remove("is-dragging");
    dragKey = null;
    clearDrop();
  });
  list.addEventListener("dragover", (e) => {
    if (!dragKey) return;
    // Auto-scroll near the edges.
    const r = list.getBoundingClientRect();
    if (e.clientY - r.top < 32) list.scrollTop -= 8;
    else if (r.bottom - e.clientY < 32) list.scrollTop += 8;
    const d = computeDrop(e);
    if (!d) {
      clearDrop();
      return;
    }
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = dragKey.startsWith("lib:") ? "copy" : "move";
    drop = d;
    showDrop(d);
    // Hovering a closed group for 550 ms opens it.
    const key = d.key ?? null;
    const row = rows.find((x) => x.key === key);
    if (key !== openTarget) {
      clearTimeout(openTimer);
      openTarget = key;
      if (row?.kind === "group" && !row.open) {
        openTimer = setTimeout(() => void mutate(["toggleCollapsed", key!.slice(2)]), 550);
      }
    }
  });
  list.addEventListener("dragleave", (e) => {
    if (!list.contains(e.relatedTarget as globalThis.Node | null)) clearDrop();
  });
  list.addEventListener("drop", (e) => {
    e.preventDefault();
    const d = drop;
    const key = dragKey;
    clearDrop();
    if (!d || !key) return;
    if (key.startsWith("lib:")) {
      // A saved group dragged up into the tree opens as a live group at that spot; the saved copy stays.
      const folder = findBNode(lib.tree, key.slice(4));
      if (folder) void openFolderAt(folder, d.container, d.anchor);
      return;
    }
    void moveItem(key, d.container, d.anchor);
  });
}

// ---------------------------------------------------------------- sidebar rendering

function activate(t: TabInfo): void {
  void chrome.tabs.update(t.id, { active: true });
}

function renderTab(n: Extract<Node, { kind: "tab" }>, peek = false): HTMLElement {
  const t = n.tab;
  const key = tabKey(t.id);
  const custom = state.tabs[String(t.id)]?.customTitle;
  const cls = ["st-tab", t.active && "is-active", custom && "is-renamed", (t.audible || t.muted) && "is-audio", t.discarded && "is-asleep"].filter(Boolean).join(" ");
  const main = h(
    "button",
    {
      type: "button", className: "st-tab-main",
      title: `${n.title}\n${t.url}${t.discarded ? "\nAsleep" : ""}${custom ? `\nOriginal title: ${t.title}` : ""}`,
      attrs: { tabindex: "-1" },
      dataset: { key },
    },
    fav(t.url, tabIconVersion(t)),
    h("span", { className: "st-tab-title", textContent: n.title }),
    custom ? h("span", { className: "st-renamed-mark" }) : null,
  );
  const row = h("div", { className: cls + (peek ? " st-peek-row" : ""), attrs: { role: "treeitem", "aria-selected": String(!!t.active) }, dataset: { tab: String(t.id), drag: key } }, main);
  if (t.audible || t.muted) {
    const label = t.muted ? "Unmute tab" : "Mute tab";
    const audio = h(
      "button",
      { type: "button", className: "st-tab-btn st-audio", title: label, attrs: { "aria-label": label, tabindex: "-1" } },
      t.muted ? icon("mute", 13) : h("span", { className: "st-eq", attrs: { "aria-hidden": "true" } }, h("i"), h("i"), h("i")),
    );
    audio.addEventListener("click", () => void chrome.tabs.update(t.id, { muted: !t.muted }));
    row.append(audio);
  }
  const close = iconBtn("close", "Close tab", "st-tab-btn st-close", 13);
  close.tabIndex = -1;
  close.addEventListener("click", () => void chrome.tabs.remove(t.id));
  row.append(close);

  main.addEventListener("click", () => {
    focusKey = key;
    activate(t);
  });
  row.addEventListener("auxclick", (e) => {
    if (e.button === 1) void chrome.tabs.remove(t.id);
  });
  main.addEventListener("dblclick", () => startTabRename(t.id));
  row.addEventListener("contextmenu", (e) => {
    e.preventDefault();
    e.stopPropagation();
    focusKey = key;
    menuAt(e, row, tabMenu(t), refocusTree);
  });
  row.draggable = true;
  return row;
}

function renderGroup(n: Extract<Node, { kind: "group" }>): HTMLElement {
  const g = n.group;
  const key = groupKey(g.id);
  const head = h(
    "button",
    {
      type: "button", className: "st-group-head", title: `${g.name} (${n.tabCount} tabs)`,
      attrs: { "aria-expanded": String(!g.collapsed), tabindex: "-1" }, dataset: { key, drag: key },
    },
    h("span", { className: "st-group-arrow" }, icon("chevron", 12)),
    h("span", { className: "st-group-swatch" }),
    h("span", { className: "st-group-name", textContent: g.name }),
    h("span", { className: "st-count", textContent: String(n.tabCount) }),
  );
  const body = h("div", { className: "st-group-body" });
  for (const c of n.children) body.append(renderNode(c));
  const box = h(
    "div",
    { className: `st-group st-g-${g.color}` + (g.collapsed ? " is-collapsed" : ""), attrs: { role: "group", "aria-label": g.name }, dataset: { group: g.id } },
    head,
    h("div", { className: "st-group-wrap" }, h("div", { className: "st-group-clip" }, body)),
  );
  // The active tab stays visible under a collapsed header.
  const act = activeUnder(n);
  if (act) box.append(h("div", { className: "st-group-peek" }, renderTab(act, true)));
  head.addEventListener("click", () => {
    focusKey = key;
    toggleGroup(g.id);
  });
  head.addEventListener("dblclick", (e) => {
    e.preventDefault();
    startGroupRename(g.id);
  });
  head.addEventListener("contextmenu", (e) => {
    e.preventDefault();
    e.stopPropagation();
    focusKey = key;
    menuAt(e, head, groupMenu(g.id), refocusTree);
  });
  head.draggable = true;
  return box;
}

/** Open or close a group: flip the class at once so it animates, then store it. */
function toggleGroup(id: GroupId): void {
  const box = document.querySelector<HTMLElement>(`#tabs [data-group="${CSS.escape(id)}"]`);
  if (box) {
    const closed = box.classList.toggle("is-collapsed");
    box.querySelector(":scope > .st-group-head")?.setAttribute("aria-expanded", String(!closed));
  }
  void mutate(["toggleCollapsed", id]);
}

function renderNode(n: Node): HTMLElement {
  return n.kind === "tab" ? renderTab(n) : renderGroup(n);
}

function pinnedTabs(): TabInfo[] {
  return tabs.filter((t) => t.windowId === windowId && t.pinned).sort((a, b) => a.index - b.index);
}

function renderPins(): void {
  const box = $("#pins");
  box.replaceChildren();
  for (const t of pinnedTabs()) {
    const b = h("button", { type: "button", className: "st-pin" + (t.active ? " is-active" : "") + (t.discarded ? " is-asleep" : ""), title: t.title, attrs: { "aria-label": t.title } }, fav(t.url, tabIconVersion(t)));
    b.addEventListener("click", () => activate(t));
    b.addEventListener("contextmenu", (e) => {
      e.preventDefault();
      menuAt(e, b, pinnedMenu(t), () => b.isConnected && b.focus());
    });
    b.addEventListener("keydown", (e) => {
      if (e.key === "ContextMenu" || (e.shiftKey && e.key === "F10")) {
        e.preventDefault();
        menuAt(null, b, pinnedMenu(t), () => b.isConnected && b.focus());
      }
    });
    box.append(b);
  }
}

/** Without collapse state: if this is unchanged, only open/closed classes need updating. */
function signature(): string {
  const strip = (list: Node[]): unknown =>
    list.map((n) => (n.kind === "tab" ? [n.tab.id, n.title, n.tab.url, tabIconVersion(n.tab), n.tab.active, n.tab.audible, n.tab.muted, n.tab.discarded, state.tabs[String(n.tab.id)]?.customTitle] : [n.group.id, n.group.name, n.group.color, n.tabCount, strip(n.children)]));
  return JSON.stringify(strip(tree));
}

function focusRow(key: string | undefined): void {
  const el = key ? rowEl(key) : null;
  if (el) {
    setTabStop(key!);
    el.focus();
  }
}

function setTabStop(key: string): void {
  focusKey = key;
  const stop = rowEl(key);
  document.querySelectorAll<HTMLElement>("#tabs [data-key]").forEach((e) => (e.tabIndex = e === stop ? 0 : -1));
}

function renderTabs(): void {
  const list = $("#tabs");
  const hadFocus = list.contains(document.activeElement);
  const scroll = list.scrollTop;
  tree = buildTree(state, windowId, tabs);
  rows = visibleRows(tree);
  const sig = signature();
  if (sig === lastSig) {
    // Only open/closed changed: keep the elements so the change animates.
    for (const g of Object.values(state.groups)) {
      const box = list.querySelector<HTMLElement>(`[data-group="${CSS.escape(g.id)}"]`);
      if (!box) continue;
      box.classList.toggle("is-collapsed", g.collapsed);
      box.querySelector(":scope > .st-group-head")?.setAttribute("aria-expanded", String(!g.collapsed));
    }
  } else {
    lastSig = sig;
    list.replaceChildren();
    for (const n of tree) list.append(renderNode(n));
    const add = h(
      "div",
      { className: "st-tab st-newtab" },
      h(
        "button",
        { type: "button", className: "st-tab-main", attrs: { tabindex: "-1" } },
        icon("plus", 16),
        h("span", { className: "st-tab-title", textContent: "New tab" }),
        h("span", { className: "st-kbd", textContent: "Ctrl T" }),
      ),
    );
    add.firstElementChild!.addEventListener("click", () => void chrome.tabs.create({ windowId }));
    list.append(add, h("div", { className: "st-tabs-end" }));
    list.scrollTop = scroll;
  }
  // One tab stop for the whole tree: the focused row, else the active tab, else the first row.
  const visible = new Set(rows.map((r) => r.key));
  const active = tabs.find((t) => t.windowId === windowId && t.active);
  if (!focusKey || !visible.has(focusKey)) focusKey = active && visible.has(tabKey(active.id)) ? tabKey(active.id) : rows[0]?.key;
  if (focusKey) setTabStop(focusKey);
  if (hadFocus && !list.contains(document.activeElement)) focusRow(focusKey);
}

/** The library, as far as the sidebar needs it. */
const lib: { tree: BNode[]; map: Record<string, string>; meta: MetaStore } = { tree: [], map: {}, meta: {} };

async function loadLibrary(): Promise<void> {
  const got = await chrome.storage.local.get([META_KEY, SYNC_STATE_KEY]);
  lib.tree = (await chrome.bookmarks.getTree()) as BNode[];
  lib.meta = normalizeMeta(got[META_KEY]);
  lib.map = ((got[SYNC_STATE_KEY] as { map?: Record<string, string> } | undefined)?.map) ?? {};
}

/** Newest change of anything inside a folder. */
function touched(n: BNode & { dateGroupModified?: number; dateAdded?: number }): number {
  return Math.max(n.dateGroupModified ?? 0, n.dateAdded ?? 0, ...(n.children ?? []).map((c) => touched(c)));
}

function renderSaved(): void {
  const box = $("#saved");
  box.className = "st-saved" + (savedOpen ? "" : " is-closed");
  const view: Lib = flattenLib(lib.tree, lib.map, lib.meta);
  const groups = view.tops
    .map((f) => findBNode(lib.tree, f.id))
    .filter((f): f is BNode => !!f)
    .sort((a, b) => touched(b) - touched(a));
  const loose = view.unsorted;
  // The label opens the library (and takes drops into Unsorted); the chevron collapses the layer.
  const name = h("button", { type: "button", className: "st-label st-saved-name", title: "Open the library (Ctrl Shift O)", dataset: { savedDrop: "unsorted" } },
    h("span", { className: "st-grow", textContent: "Saved" }),
    h("span", { className: "st-kbd", textContent: "Ctrl Shift O" }),
  );
  name.addEventListener("click", () => void openLibrary(undefined, windowId));
  const fold = h("button", { type: "button", className: "st-iconbtn st-saved-fold", title: savedOpen ? "Hide saved groups" : "Show saved groups", attrs: { "aria-expanded": String(savedOpen), "aria-label": "Saved groups" } }, icon("chevron", 12));
  fold.addEventListener("click", () => {
    savedOpen = !savedOpen;
    renderSaved();
  });
  box.replaceChildren(h("div", { className: "st-saved-head" }, name, fold));
  if (!savedOpen) return;
  if (!groups.length && !loose.length) {
    box.append(h("div", { className: "st-empty", textContent: "Nothing saved yet. Save a page from its tab menu, or drag a tab here." }));
    return;
  }
  const row = (label: string, color: string, count: number, title: string, onOpen: () => void, opts: { folder?: BNode; drop?: string } = {}) => {
    const r = h(
      "button",
      { type: "button", className: "st-saved-row", title, attrs: { "aria-label": `${label}, ${count} saved` } },
      h("span", { className: `st-stack st-g-${color}`, attrs: { "aria-hidden": "true" } }, h("i"), h("i"), h("i")),
      h("span", { className: "st-grow st-ellipsis", textContent: label }),
      h("span", { className: "st-kbd", textContent: String(count) }),
    );
    if (opts.drop) r.dataset.savedDrop = opts.drop;
    r.addEventListener("click", onOpen);
    const folder = opts.folder;
    if (folder) {
      r.dataset.folder = folder.id;
      r.draggable = true;
      r.addEventListener("dragstart", (e) => {
        dragKey = `lib:${folder.id}`;
        e.dataTransfer?.setData("text/plain", folder.title);
        if (e.dataTransfer) e.dataTransfer.effectAllowed = "copy";
        closeMenu(0, false);
      });
      r.addEventListener("dragend", () => {
        dragKey = null;
        clearDrop();
      });
      const open = (e: MouseEvent | null) => menuAt(e, r, libraryGroupMenu(folder), () => r.isConnected && r.focus());
      r.addEventListener("contextmenu", (e) => {
        e.preventDefault();
        open(e);
      });
      r.addEventListener("keydown", (e) => {
        if (e.key === "ContextMenu" || (e.shiftKey && e.key === "F10")) {
          e.preventDefault();
          open(null);
        }
        if (e.key === "F2") {
          e.preventDefault();
          startSavedRename(folder);
        }
      });
    }
    box.append(r);
  };
  if (loose.length) row("Unsorted", "grey", loose.length, "Pages saved outside any group", () => void openLibrary({ unsorted: true }, windowId), { drop: "unsorted" });
  for (const f of groups.slice(0, 5)) {
    const color = folderColor(f.title, lib.meta[lib.map[f.id]]);
    const n = countUnder(view, f.id).pages;
    row(f.title, color, n, `Show “${f.title}” in the library. Drag into the tabs to open it.`, () => void openLibrary({ id: f.id }, windowId), { folder: f, drop: f.id });
  }
  if (groups.length > 5) row("All groups", "grey", groups.length, "Show every saved group", () => void openLibrary(undefined, windowId));
}

function findBNode(nodes: BNode[], id: string): BNode | undefined {
  for (const n of nodes) {
    if (n.id === id) return n;
    const hit = findBNode(n.children ?? [], id);
    if (hit) return hit;
  }
  return undefined;
}

// ---------------------------------------------------------------- dropping onto the Saved layer (spec 03)

function setupSavedDrop(): void {
  const box = $("#saved");
  const target = (e: DragEvent) => (e.target as HTMLElement).closest<HTMLElement>("[data-saved-drop]");
  const accepts = () => !!dragKey && (dragKey.startsWith("t:") || dragKey.startsWith("g:"));
  box.addEventListener("dragover", (e) => {
    if (!accepts()) return;
    const t = target(e) ?? (dragKey!.startsWith("g:") ? box : null);
    box.querySelectorAll(".is-hover").forEach((x) => x.classList.remove("is-hover"));
    if (!t) return;
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
    t.classList.add("is-hover");
  });
  box.addEventListener("dragleave", (e) => {
    if (!box.contains(e.relatedTarget as globalThis.Node | null)) box.querySelectorAll(".is-hover").forEach((x) => x.classList.remove("is-hover"));
  });
  box.addEventListener("drop", (e) => {
    box.querySelectorAll(".is-hover").forEach((x) => x.classList.remove("is-hover"));
    const key = dragKey;
    if (!key || !accepts()) return;
    e.preventDefault();
    if (key.startsWith("g:")) {
      // A whole group onto the layer: same as Save and close.
      const id = key.slice(2);
      void (async () => {
        await saveGroupNow(id);
        await closeGroup(id, false);
      })();
      return;
    }
    const t = target(e);
    if (!t) return;
    const tab = tabById(Number(key.slice(2)));
    if (!tab || tab.pinned) return;
    const where = t.dataset.savedDrop!;
    void dropTabOnSaved(tab, where);
  });
}

async function dropTabOnSaved(tab: TabInfo, where: string): Promise<void> {
  if (!canSave(tab.url)) {
    flash("This page can't be saved");
    return;
  }
  const res = await libOp({ op: "save", tabId: tab.id, windowId, card: false, dest: where === "unsorted" ? { unsorted: true } : { folderId: where } });
  if (!res.ok || !res.card) {
    flash(res.error ?? "Couldn't save");
    return;
  }
  const card = res.card;
  const meta = state.tabs[String(tab.id)];
  const snap = { url: tab.url, index: tab.index, groupId: meta?.groupId, customTitle: meta?.customTitle };
  await chrome.tabs.remove(tab.id).catch(() => {});
  const place = card.path.length ? card.path[card.path.length - 1] : "Unsorted";
  flash(`${card.already ? "Already in" : "Saved to"} ${place}`, () => {
    void undoClose([snap], []);
    if (!card.already) void libOp({ op: "delete", ids: [card.id], purge: true });
  });
}

// ---------------------------------------------------------------- finder (spec 03)

let savedOnly = false;
let findSections: FindSection[] = [];
let findSel = 0;
let libView: Lib | null = null;
const findCache = new Map<string, Prepared>();

function view(): Lib {
  libView ??= flattenLib(lib.tree, lib.map, lib.meta);
  return libView;
}

function findTabs(): FindTab[] {
  return tabs
    .map((t) => {
      const m = state.tabs[String(t.id)];
      const g = m?.groupId ? state.groups[m.groupId] : undefined;
      return { id: t.id, title: t.title, custom: m?.customTitle, url: t.url, path: g ? groupPath(g.id).split(" / ") : [], color: g?.color, lastAccessed: (t as TabInfo & { lastAccessed?: number }).lastAccessed };
    });
}

function findGroups() {
  const v = view();
  const live = Object.values(state.groups).map((g) => ({ id: g.id, path: groupPath(g.id).split(" / "), color: g.color, open: tabsUnder(g.id).length }));
  const folders = v.folders.filter((f) => !f.archived).map((f) => ({ id: f.id, path: [...f.path, f.title], color: f.color, saved: countUnder(v, f.id).pages }));
  return mergeGroups(live, folders);
}

function clearFinder(): void {
  const input = $<HTMLInputElement>("#search");
  input.value = query = "";
  savedOnly = false;
  renderFinder();
}

function renderFinder(): void {
  const box = $("#find");
  const input = $<HTMLInputElement>("#search");
  $("#saved-chip").hidden = !savedOnly;
  input.placeholder = savedOnly ? "Search saved pages" : "Search tabs and saved";
  const on = !!query.trim();
  box.hidden = !on;
  $("#tabs").hidden = on;
  input.setAttribute("aria-expanded", String(on));
  if (!on) {
    findSections = [];
    box.replaceChildren();
    input.removeAttribute("aria-activedescendant");
    return;
  }
  const v = view();
  findSections = find({ query, tabs: findTabs(), pages: v.pages, meta: lib.meta, groups: findGroups(), savedOnly, cache: findCache });
  const flat = flatRows(findSections);
  findSel = Math.max(0, Math.min(findSel, flat.length - 1));
  box.replaceChildren();
  let i = 0;
  if (!flat.length) box.append(h("div", { className: "st-empty", textContent: "Nothing saved matches." }));
  for (const sec of findSections) {
    if (sec.title !== "Go to") box.append(h("div", { className: "st-label", textContent: sec.title, attrs: { role: "presentation" } }));
    for (const row of sec.rows) box.append(findRow(row, i++));
  }
  const sel = document.getElementById(`find-${findSel}`);
  if (sel) {
    input.setAttribute("aria-activedescendant", sel.id);
    sel.scrollIntoView({ block: "nearest" });
  }
}

function lastChip(path: string[], color: string | undefined): HTMLElement | null {
  if (!path.length) return null;
  return h("span", { className: `st-path st-g-${color ?? "grey"}`, textContent: path[path.length - 1], title: path.join(" / ") });
}

function findRow(row: FindRow, i: number): HTMLElement {
  let lead: HTMLElement | SVGSVGElement;
  let main: string;
  let sub: string;
  let tail: HTMLElement | null = null;
  switch (row.kind) {
    case "go":
      lead = icon("reopen", 15);
      main = shortUrl(row.url);
      sub = "Go to this address";
      break;
    case "tab":
      lead = fav(row.tab.url);
      main = row.tab.custom || row.tab.title || shortUrl(row.tab.url);
      sub = "Switch to this tab";
      tail = lastChip(row.tab.path, row.tab.color);
      break;
    case "saved": {
      lead = fav(row.page.url);
      main = row.page.title || shortUrl(row.page.url);
      sub = [row.note ? `“${row.note}”` : "", siteOf(row.page.url)].filter(Boolean).join(" · ");
      const color = (view().byId.get(row.page.pathIds[row.page.pathIds.length - 1] ?? "") as { color?: string } | undefined)?.color;
      tail = lastChip(row.page.path, color) ?? lastChip(["Unsorted"], "grey");
      break;
    }
    case "group":
      lead = h("span", { className: `st-stack st-g-${row.group.color}`, attrs: { "aria-hidden": "true" } }, h("i"), h("i"), h("i"));
      main = row.group.path[row.group.path.length - 1];
      sub = groupLine(row.group);
      tail = h("span", { className: "st-kbd", textContent: row.group.open ? "Switch" : "Open all" });
      break;
    case "web":
      lead = icon("search", 15);
      main = row.text;
      sub = "Search DuckDuckGo";
      break;
  }
  const b = h("button", { type: "button", id: `find-${i}`, className: `st-hit${i === findSel ? " is-selected" : ""}`, tabIndex: -1, attrs: { role: "option", "aria-selected": String(i === findSel) } },
    lead, h("span", { className: "st-two" }, h("span", { textContent: main }), h("span", { className: "st-sub", textContent: sub })), tail);
  b.addEventListener("mousedown", (e) => e.preventDefault()); // keep focus in the field
  b.addEventListener("click", (e) => void goRow(row, e.ctrlKey || e.metaKey));
  b.addEventListener("mousemove", () => {
    if (findSel === i) return;
    findSel = i;
    document.querySelectorAll("#find .st-hit").forEach((x, j) => {
      x.classList.toggle("is-selected", j === i);
      x.setAttribute("aria-selected", String(j === i));
    });
  });
  b.addEventListener("contextmenu", (e) => {
    e.preventDefault();
    findSel = i;
    menuAt(e, b, findMenu(row), () => $("#search").focus());
  });
  return b;
}

/** Open an address: reuse this window's new tab page if it is the active tab, else a new tab. */
async function openHere(url: string, background: boolean): Promise<void> {
  const active = tabs.find((t) => t.windowId === windowId && t.active);
  if (!background && active && /^(chrome|edge):\/\/newtab|^chrome-extension:\/\/[^/]+\/(newtab|home)\.html|^about:blank/.test(active.url)) {
    await chrome.tabs.update(active.id, { url });
    return;
  }
  await chrome.tabs.create({ windowId, url, active: !background });
}

async function goRow(row: FindRow, newTab: boolean): Promise<void> {
  switch (row.kind) {
    case "go":
      await openHere(row.url, newTab);
      break;
    case "tab":
      await chrome.tabs.update(row.tab.id, { active: true });
      await chrome.windows.update((tabById(row.tab.id)?.windowId ?? windowId), { focused: true }).catch(() => {});
      break;
    case "saved": {
      // An open copy always wins (find() already lists it as a tab); openUrl checks again.
      const open = tabs.find((t) => normalizeUrl(t.url) === normalizeUrl(row.page.url));
      if (open) await chrome.tabs.update(open.id, { active: true });
      else if (newTab) await chrome.tabs.create({ windowId, url: row.page.url, active: false });
      else await openHere(row.page.url, false);
      break;
    }
    case "group": {
      const g = row.group;
      const first = g.liveId ? tabsUnder(g.liveId).sort((a, b) => a.index - b.index)[0] : undefined;
      if (first) {
        await chrome.tabs.update(first.id, { active: true });
        if (state.groups[g.liveId!]?.collapsed) await mutate(["toggleCollapsed", g.liveId!]);
      } else if (g.folderId) {
        const f = findBNode(lib.tree, g.folderId);
        if (f) await openFolder(f);
      }
      break;
    }
    case "web":
      await openHere(`https://duckduckgo.com/?q=${encodeURIComponent(row.text)}`, newTab);
      break;
  }
  if (!newTab) clearFinder();
}

function findMenu(row: FindRow): MenuEntry[] {
  switch (row.kind) {
    case "tab":
      return [
        { label: "Switch to tab", icon: "reopen", kbd: "Enter", action: () => void goRow(row, false) },
        { label: "Close tab", icon: "close", danger: true, action: () => void chrome.tabs.remove(row.tab.id) },
      ];
    case "saved":
      return [
        { label: "Open", icon: "reopen", kbd: "Enter", action: () => void goRow(row, false) },
        { label: "Open in background", icon: "reopen", kbd: "Ctrl Enter", action: () => void goRow(row, true) },
        { label: "Show in library", icon: "folder", action: () => void openLibrary({ id: row.page.id }, windowId) },
        { label: "Edit", icon: "pencil", action: () => void editSaved(row.page) },
      ];
    case "group":
      return [
        { label: row.group.open ? "Switch to group" : "Open all", icon: "reopen", kbd: "Enter", action: () => void goRow(row, false) },
        ...(row.group.folderId ? [{ label: "Show in library", icon: "folder", action: () => void openLibrary({ id: row.group.folderId }, windowId) } as MenuEntry] : []),
      ];
    default:
      return [{ label: "Open", icon: "reopen", kbd: "Enter", action: () => void goRow(row, false) }];
  }
}

/** Edit a saved page in the save card. */
async function editSaved(p: { id: string; sid: string; title: string; url: string; path: string[] }): Promise<void> {
  const card: SaveCard = { at: Date.now(), id: p.id, sid: p.sid, title: p.title, url: p.url, path: p.path, already: true, others: [], windowId };
  clearFinder();
  await chrome.storage.session.set({ [CARD_KEY]: card });
}

function setupFinder(): void {
  const input = $<HTMLInputElement>("#search");
  input.setAttribute("role", "combobox");
  input.setAttribute("aria-controls", "find");
  input.setAttribute("aria-autocomplete", "list");
  input.addEventListener("input", () => {
    query = input.value;
    findSel = 0;
    renderFinder();
  });
  input.addEventListener("keydown", (e) => {
    const flat = flatRows(findSections);
    if (e.key === "Tab" && !e.shiftKey && (query.trim() || savedOnly)) {
      // Tab: search only saved pages (a chip shows in the field).
      e.preventDefault();
      savedOnly = !savedOnly;
      findSel = 0;
      renderFinder();
      return;
    }
    if (e.key === "Backspace" && !input.value && savedOnly) {
      e.preventDefault();
      savedOnly = false;
      renderFinder();
      return;
    }
    if (!flat.length) {
      if (e.key === "ArrowDown" && rows.length) {
        e.preventDefault();
        focusRow(rows[0].key);
      }
      return;
    }
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      findSel = (findSel + (e.key === "ArrowDown" ? 1 : -1) + flat.length) % flat.length;
      renderFinder();
    } else if (e.key === "Enter") {
      e.preventDefault();
      void goRow(flat[findSel], e.ctrlKey || e.metaKey);
    } else if (e.key === "ContextMenu" || (e.shiftKey && e.key === "F10")) {
      e.preventDefault();
      const el = document.getElementById(`find-${findSel}`);
      if (el) menuAt(null, el, findMenu(flat[findSel]), () => input.focus());
    }
  });
}

// ---------------------------------------------------------------- tree keyboard

function onTreeKey(e: KeyboardEvent): void {
  if (editing || menuOpen()) return;
  const key = (document.activeElement as HTMLElement | null)?.closest<HTMLElement>("[data-key]")?.dataset.key ?? focusKey;
  if (!key) return;
  const row = rows.find((r) => r.key === key);
  const node = findNode(tree, key);
  const isGroup = key.startsWith("g:");
  const ctrlShift = (e.ctrlKey || e.metaKey) && e.shiftKey;

  if (["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key) && !e.ctrlKey && !e.altKey) {
    e.preventDefault();
    const m = treeKey(rows, key, e.key as TreeKey);
    if (m && "focus" in m) focusRow(m.focus);
    else if (m && "toggle" in m) toggleGroup(m.toggle.slice(2));
    return;
  }
  if (ctrlShift && (e.key === "PageUp" || e.key === "PageDown")) {
    e.preventDefault();
    void shift(key, e.key === "PageUp" ? -1 : 1);
    return;
  }
  switch (e.key) {
    case "Enter":
      e.preventDefault();
      if (isGroup) toggleGroup(key.slice(2));
      else if (node?.kind === "tab") activate(node.tab);
      break;
    case "F2":
      e.preventDefault();
      e.stopPropagation();
      if (isGroup) startGroupRename(key.slice(2));
      else startTabRename(Number(key.slice(2)));
      break;
    case "Delete":
      e.preventDefault();
      if (isGroup) {
        const id = key.slice(2);
        const n = tabsUnder(id).length;
        menuAt(null, rowEl(key), [
          { head: `Close “${state.groups[id].name}” and ${n} tab${n === 1 ? "" : "s"}?` },
          { label: "Close group and its tabs", icon: "trash", danger: true, action: () => void closeGroup(id, false) },
          { label: "Cancel", icon: "close", action: () => undefined },
        ], refocusTree);
      } else if (node?.kind === "tab") {
        const next = rows[rows.findIndex((r) => r.key === key) + 1] ?? rows[rows.findIndex((r) => r.key === key) - 1];
        if (next) focusKey = next.key;
        void chrome.tabs.remove(node.tab.id);
      }
      break;
    case "ContextMenu":
      e.preventDefault();
      openRowMenu(key);
      break;
    case "F10":
      if (e.shiftKey) {
        e.preventDefault();
        openRowMenu(key);
      }
      break;
    case "[":
      e.preventDefault();
      void outdent(key);
      break;
    case "]":
      e.preventDefault();
      void indent(key);
      break;
  }
  void row;
}

function openRowMenu(key: string): void {
  const el = rowEl(key);
  if (key.startsWith("g:")) menuAt(null, el, groupMenu(key.slice(2)), refocusTree);
  else {
    const t = tabById(Number(key.slice(2)));
    if (t) menuAt(null, el, tabMenu(t), refocusTree);
  }
}

// ---------------------------------------------------------------- icons-only rail

function displayName(t: TabInfo): string {
  return state.tabs[String(t.id)]?.customTitle || t.title || t.url;
}

function railTab(t: TabInfo): HTMLElement {
  const name = displayName(t);
  const b = h("button", { type: "button", className: "st-rail-item" + (t.active ? " is-active" : "") + (t.discarded ? " is-asleep" : ""), title: name, attrs: { "aria-label": name } }, fav(t.url, tabIconVersion(t)));
  b.addEventListener("click", () => activate(t));
  b.addEventListener("contextmenu", (e) => {
    e.preventDefault();
    e.stopPropagation();
    menuAt(e, b, tabMenu(t));
  });
  return b;
}

function railNode(n: Node): HTMLElement {
  if (n.kind === "tab") return railTab(n.tab);
  const g = n.group;
  const box = h("div", { className: `st-rail-group st-g-${g.color}`, title: g.name, attrs: { role: "group", "aria-label": g.name } });
  box.addEventListener("contextmenu", (e) => {
    e.preventDefault();
    e.stopPropagation();
    menuAt(e, box, groupMenu(g.id));
  });
  if (g.collapsed || !n.children.length) {
    const bar = h("button", { type: "button", className: "st-rail-bar", title: `${g.name} (${n.tabCount} tabs)`, attrs: { "aria-label": `Open ${g.name}` } });
    bar.addEventListener("click", () => void mutate(["toggleCollapsed", g.id]));
    box.append(bar);
  } else {
    for (const c of n.children) box.append(railNode(c));
  }
  return box;
}

function renderRail(): void {
  const rail = $("#rail");
  rail.replaceChildren();
  const expand = iconBtn("expand", "Show full sidebar", "st-rail-item", 16);
  expand.addEventListener("click", () => void setCollapsed(false));
  rail.append(expand);
  for (const t of pinnedTabs()) rail.append(railTab(t));
  rail.append(h("div", { className: "st-rail-sep" }));
  for (const n of buildTree(state, windowId, tabs)) rail.append(railNode(n));
  const add = iconBtn("plus", "New tab", "st-rail-item", 16);
  add.addEventListener("click", () => void chrome.tabs.create({ windowId }));
  rail.append(add);
  const soros = iconBtn("soros", "Soros", "st-rail-item", 16);
  soros.addEventListener("click", () => void showSoros(true));
  rail.append(soros);
}

// Hover the rail to peek at the full sidebar: open after 140 ms, close 320 ms after leaving.
let peekTimer: ReturnType<typeof setTimeout> | undefined;
function setPeek(on: boolean, delay: number): void {
  clearTimeout(peekTimer);
  peekTimer = setTimeout(() => {
    const side = $("#side");
    if (!on && (menuOpen() || editing || dragKey || side.contains(document.activeElement))) return;
    // Hosted, the browser itself opens the collapsed column over the page.
    side.classList.toggle("is-peek", on && !hosted && state.compact);
  }, delay);
}

// ---------------------------------------------------------------- Soros view

// Chromium shows one side panel at a time, so the Soros panel lives inside the
// sidebar instead of replacing it: Soros for Strata lets this extension frame
// its panel.html (web_accessible_resources), and the frame keeps Soros's own
// permissions and storage.
const SOROS_PANEL = `chrome-extension://${SOROS_ID}/panel.html`;
const sorosViewKey = (id = windowId) => `sidebar.view.${id}`;

async function sorosInstalled(): Promise<boolean> {
  try {
    return (await fetch(SOROS_PANEL, { method: "HEAD" })).ok;
  } catch {
    return false;
  }
}

async function showSoros(on: boolean): Promise<void> {
  $("#app").classList.toggle("is-soros", on);
  $("#soros-view").hidden = !on;
  $("#soros").setAttribute("aria-pressed", String(on));
  void chrome.storage.session.set({ [sorosViewKey()]: on ? "soros" : "tabs" });
  if (!on || $("#soros-view").querySelector("iframe")) return;
  const ok = await sorosInstalled();
  $("#soros-missing").hidden = ok;
  if (ok) $("#soros-view").append(h("iframe", { src: SOROS_PANEL, title: "Soros", attrs: { allow: "clipboard-write" } }));
}

// ---------------------------------------------------------------- hosted column (spec 11)

/** Rail or full tree: hosted, the column's width decides (the browser collapses it); otherwise the stored choice. */
function compactNow(): boolean {
  return hosted ? showsRail(window.innerWidth) : state.compact;
}

/** The header's Icons only button and the rail's expand button: the browser's column when hosted. */
async function setCollapsed(collapsed: boolean): Promise<void> {
  if (hosted && hostApi) {
    await hostApi.setSidebarCollapsed(windowId, collapsed).catch(() => {});
    await refreshHostState();
  } else {
    await mutate(["setCompact", collapsed]);
  }
}

async function refreshHostState(): Promise<void> {
  if (!hosted || !hostApi) return;
  const s = await hostApi.getSidebarState(windowId).catch(() => undefined);
  if (s) hostCollapsed = s.collapsed;
  $<HTMLButtonElement>("#compact").setAttribute("aria-pressed", String(hostCollapsed));
}

function setupHosted(): void {
  if (!hosted) return;
  // Collapsing, expanding, the hover overlay and dragging the edge all change the page's width.
  let lastCompact = compactNow();
  let pending: ReturnType<typeof requestAnimationFrame> | undefined;
  window.addEventListener("resize", () => {
    if (pending !== undefined) return;
    pending = requestAnimationFrame(() => {
      pending = undefined;
      if (compactNow() !== lastCompact) {
        lastCompact = compactNow();
        void render(true);
      }
      void refreshHostState();
    });
  });
  void refreshHostState();
}

// ---------------------------------------------------------------- render loop

async function render(force = false): Promise<void> {
  if (editing) return;
  if (force) lastSig = "";
  const compact = compactNow();
  $("#app").classList.toggle("is-compact", compact);
  if (!compact) $("#side").classList.remove("is-peek");
  $<HTMLButtonElement>("#compact").setAttribute("aria-pressed", String(hosted ? hostCollapsed : state.compact));
  renderPins();
  renderTabs();
  renderSaved();
  if (query.trim()) renderFinder();
  if (compact) renderRail();

  if (pendingRename && state.groups[pendingRename]) {
    const id = pendingRename;
    pendingRename = null;
    startGroupRename(id);
  }
  // A menu whose row is gone closes.
  if (menuOpen() && focusKey && !rowEl(focusKey) && !document.querySelector("#side .st-pin:focus")) closeMenu(0, false);
  // Bring the active tab into view when it changes, not on every re-render.
  const active = tabs.find((t) => t.windowId === windowId && t.active);
  if (active && active.id !== lastActive) {
    lastActive = active.id;
    document.querySelector<HTMLElement>(`#tabs [data-tab="${active.id}"]:not(.st-peek-row), #tabs .st-peek-row[data-tab="${active.id}"]`)
      ?.scrollIntoView({ block: "nearest", behavior: reducedMotion.matches ? "auto" : "smooth" });
  }
}

let timer: ReturnType<typeof setTimeout> | undefined;
function refresh(): void {
  clearTimeout(timer);
  timer = setTimeout(async () => {
    [state, tabs] = await Promise.all([load(), allTabs()]);
    await render();
  }, 30);
}

let libTimer: ReturnType<typeof setTimeout> | undefined;
function refreshLibrary(): void {
  clearTimeout(libTimer);
  libTimer = setTimeout(async () => {
    await loadLibrary();
    libView = null;
    findCache.clear();
    renderSaved();
    if (query.trim()) renderFinder();
  }, 150);
}

// ---------------------------------------------------------------- start

function fillIcons(): void {
  document.querySelectorAll<HTMLElement>("[data-icon]").forEach((e) => {
    const name = e.dataset.icon!;
    e.append(name === "layers" ? layersMark(16) : icon(name as IconName, Number(e.dataset.size ?? 15)));
  });
}

async function main(): Promise<void> {
  // Ask for everything the first render needs at once rather than one answer after another: hosted in
  // the tab strip, this page is the first thing drawn in every new window.
  const host = hostParams(location.search);
  // In the tab strip the browser names the window; getCurrent() would be the focused one.
  const windowP = host.windowId !== undefined ? Promise.resolve(host.windowId) : chrome.windows.getCurrent().then((w) => w.id ?? -1);
  const kitP = applyKit();
  const dataP = Promise.all([load(), allTabs(), loadLibrary()]);
  const prefsP = chrome.storage.local.get([SLEEP_KEY, MIRROR_KEY]);
  const sorosP = windowP.then((id) => chrome.storage.session.get(sorosViewKey(id)).then((g) => g[sorosViewKey(id)] === "soros"));
  await kitP;
  fillIcons();
  $("#app").classList.toggle("is-hosted", host.hosted);
  windowId = await windowP;
  hosted = host.hosted;
  [state, tabs] = await dataP;
  const got = await prefsP;
  sleepPrefs = normalizeSleep(got[SLEEP_KEY]);
  mirrorOn = normalizeMirror(got[MIRROR_KEY]).on;
  chrome.storage.onChanged.addListener((c, area) => {
    if (area !== "local") return;
    if (c[SLEEP_KEY]) sleepPrefs = normalizeSleep(c[SLEEP_KEY].newValue);
    if (c[MIRROR_KEY]) mirrorOn = normalizeMirror(c[MIRROR_KEY].newValue).on;
    if (c[META_KEY] || c[SYNC_STATE_KEY]) refreshLibrary();
  });
  for (const ev of [chrome.bookmarks.onCreated, chrome.bookmarks.onRemoved, chrome.bookmarks.onChanged, chrome.bookmarks.onMoved, chrome.bookmarks.onChildrenReordered]) {
    (ev as unknown as { addListener(cb: () => void): void }).addListener(refreshLibrary);
  }

  setupFinder();
  setupHosted();
  void setupWorkspaces();
  // Ctrl Shift A (with Strata's patch): focus the search, also when that key press just opened the sidebar.
  const focusFind = (raw: unknown) => {
    const v = raw as { at?: number; windowId?: number } | undefined;
    if (!v?.at || Date.now() - v.at > 5000 || (v.windowId !== undefined && v.windowId !== windowId)) return;
    void chrome.storage.session.remove(FIND_KEY);
    const input = $<HTMLInputElement>("#search");
    const caret = () => {
      input.focus();
      input.select();
    };
    caret();
    // The keys typed next must reach the search too, not only the caret.
    void takeKeyboard().then((took) => took && caret());
  };
  void chrome.storage.session.get(FIND_KEY).then((g) => focusFind(g[FIND_KEY]));
  chrome.storage.session.onChanged.addListener((c) => {
    if (FIND_KEY in c) focusFind(c[FIND_KEY].newValue);
  });
  $("#new-group").addEventListener("click", async () => {
    const active = tabs.find((t) => t.windowId === windowId && t.active && !state.tabs[String(t.id)]?.groupId);
    await newGroup({ withTab: active });
  });
  $("#skin").addEventListener("click", (e) => {
    e.stopPropagation();
    const r = $("#skin").getBoundingClientRect();
    void skinMenu(r.left, r.bottom + 4);
  });
  $("#compact").addEventListener("click", () => void setCollapsed(hosted ? !hostCollapsed : !state.compact));
  $("#soros").addEventListener("click", () => void showSoros(true));
  $("#soros-back").addEventListener("click", () => void showSoros(false));
  if (await sorosP) void showSoros(true);
  $("#rail").addEventListener("mouseenter", () => setPeek(true, 140));
  $("#rail").addEventListener("mouseleave", () => setPeek(false, 320));
  $("#side").addEventListener("mouseenter", () => {
    if ($("#side").classList.contains("is-peek")) setPeek(true, 0);
  });
  $("#side").addEventListener("mouseleave", () => setPeek(false, 320));

  const list = $("#tabs");
  list.addEventListener("keydown", onTreeKey);
  list.addEventListener("focusin", (e) => {
    const k = (e.target as HTMLElement).closest<HTMLElement>("[data-key]")?.dataset.key;
    if (k) setTabStop(k);
  });
  list.addEventListener("scroll", () => closeMenu(0, false));
  list.addEventListener("contextmenu", (e) => {
    if ((e.target as HTMLElement).closest("[data-key], .st-newtab")) return;
    e.preventDefault();
    menuAt(e, null, emptySpaceMenu(), refocusTree);
  });
  setupDrag();
  setupSavedDrop();
  initCard({ windowId: () => windowId, flash });

  document.addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === "f") {
      e.preventDefault();
      if ($("#app").classList.contains("is-soros")) void showSoros(false);
      if (!hosted && state.compact) $("#side").classList.add("is-peek");
      $<HTMLInputElement>("#search").focus();
    }
    if (e.key === "Escape" && !menuOpen()) {
      if (document.activeElement === $("#search") && (query || savedOnly)) {
        clearFinder();
      } else {
        (document.activeElement as HTMLElement | null)?.blur();
        $("#side").classList.remove("is-peek");
      }
    }
    // F2 outside the tree renames the active tab.
    if (e.key === "F2" && !list.contains(document.activeElement)) {
      const active = tabs.find((t) => t.windowId === windowId && t.active);
      if (active) startTabRename(active.id);
    }
  });

  onChange(refresh);
  for (const ev of [
    chrome.tabs.onCreated,
    chrome.tabs.onRemoved,
    chrome.tabs.onUpdated,
    chrome.tabs.onMoved,
    chrome.tabs.onActivated,
    chrome.tabs.onAttached,
    chrome.tabs.onDetached,
    chrome.tabs.onReplaced,
  ] as unknown as { addListener(cb: () => void): void }[]) {
    ev.addListener(refresh);
  }
  await render(true);
}

void main();

// ---------------------------------------------------------------- workspaces

/** Header name and the workspace bar (design/spec/01). Hidden unless Strata's workspaces API is there. */
async function setupWorkspaces(): Promise<void> {
  const api = workspacesApi();
  if (!api) return;
  const bar = $("#spaces");
  const draw = async () => {
    if (bar.querySelector(".st-space-new")) return; // typing a new name: leave it alone
    const list = normalizeWorkspaces(await api.getWorkspaces().catch(() => []));
    const me = list.find((w) => w.current);
    if (!me) return;
    const dot = $("#space-dot");
    dot.hidden = false;
    dot.className = `st-space-dot st-g-${workspaceColor(me.name)}`;
    $("#side-title").textContent = me.name;
    bar.hidden = false;
    const add = h("button", { type: "button", className: "st-iconbtn", title: "New workspace", attrs: { "aria-label": "New workspace" } }, icon("plus", 14));
    add.addEventListener("click", () => {
      const input = h("input", { type: "text", className: "st-space-new", placeholder: "Workspace name", attrs: { maxlength: "40", "aria-label": "New workspace name" } });
      bar.replaceChildren(input);
      input.focus();
      let done = false;
      const finish = async (create: boolean) => {
        if (done) return;
        done = true;
        const name = input.value.trim();
        input.remove();
        if (create && name) {
          try {
            await api.createWorkspace(name);
            flash(`Opening ${name} in a new window`);
          } catch (e) {
            flash(e instanceof Error ? e.message : "Couldn't create the workspace");
          }
        }
        void draw();
      };
      input.addEventListener("keydown", (e) => {
        if (e.key === "Enter") void finish(true);
        else if (e.key === "Escape") void finish(false);
      });
      input.addEventListener("blur", () => void finish(false));
    });
    bar.replaceChildren(
      ...list.map((w) => {
        const b = h(
          "button",
          { type: "button", className: `st-space st-g-${workspaceColor(w.name)}`, title: w.current ? `${w.name} (this window)` : `Switch to ${w.name}`, attrs: { "aria-pressed": String(w.current) } },
          h("span", { className: "st-space-dot" }),
          h("span", { textContent: w.name }),
        );
        if (!w.current) b.addEventListener("click", () => void api.openWorkspace(w.id).catch(() => flash("Couldn't open that workspace")));
        return b;
      }),
      add,
    );
  };
  await draw();
  // Profiles can be added or renamed in Chromium's own menu meanwhile.
  addEventListener("focus", () => void draw());
}
