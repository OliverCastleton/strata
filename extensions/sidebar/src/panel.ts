// The side panel: Strata's vertical tab sidebar for the window it's open in.

import {
  buildTree,
  countSavedTabs,
  filterTree,
  restoreSteps,
  type GroupId,
  type Node,
  type SavedGroup,
  type State,
  type TabInfo,
} from "./model";
import { MUTATE, type MutateMessage, type Op } from "./ops";
import { allTabs, load, newId, onChange } from "./store";

/** Send changes to the background worker, which owns all writes. */
async function mutate(...ops: Op[]): Promise<void> {
  if (!ops.length) return;
  const res = await chrome.runtime.sendMessage<MutateMessage, { ok: boolean; error?: string }>({ type: MUTATE, ops });
  if (!res?.ok) throw new Error(res?.error ?? "update failed");
}

const $ = <T extends HTMLElement>(sel: string) => document.querySelector(sel) as T;

let windowId = -1;
let state: State;
let tabs: TabInfo[] = [];
let query = "";
let editing = false;
let savedOpen = false;

// ---------------------------------------------------------------- helpers

function favicon(url: string): string {
  const u = new URL(chrome.runtime.getURL("/_favicon/"));
  u.searchParams.set("pageUrl", url);
  u.searchParams.set("size", "32");
  return u.toString();
}

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Partial<HTMLElementTagNameMap[K]> & { className?: string } = {},
  ...children: (Node_ | string | null)[]
): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  Object.assign(e, props);
  for (const c of children) if (c !== null) e.append(c);
  return e;
}
type Node_ = globalThis.Node;

function tabById(id: number): TabInfo | undefined {
  return tabs.find((t) => t.id === id);
}

function windowGroups() {
  return Object.values(state.groups)
    .filter((g) => g.windowId === windowId)
    .sort((a, b) => a.order - b.order);
}

function groupPath(id: GroupId): string {
  const parts: string[] = [];
  let g: (typeof state.groups)[string] | undefined = state.groups[id];
  while (g) {
    parts.unshift(g.name);
    g = g.parentId ? state.groups[g.parentId] : undefined;
  }
  return parts.join(" / ");
}

/** Tabs in a group and all its subgroups. */
function tabsUnder(id: GroupId): TabInfo[] {
  const ids = new Set([id]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const g of Object.values(state.groups)) {
      if (g.parentId && ids.has(g.parentId) && !ids.has(g.id)) {
        ids.add(g.id);
        grew = true;
      }
    }
  }
  return tabs.filter((t) => {
    const gid = state.tabs[String(t.id)]?.groupId;
    return gid !== undefined && ids.has(gid);
  });
}

// ---------------------------------------------------------------- inline editing

function editInline(target: HTMLElement, initial: string, onDone: (value: string | null) => void): void {
  editing = true;
  const input = el("input", { className: "inline-edit", value: initial });
  target.replaceWith(input);
  input.focus();
  input.select();
  let finished = false;
  const finish = (value: string | null) => {
    if (finished) return;
    finished = true;
    editing = false;
    onDone(value);
    void render();
  };
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter") finish(input.value);
    if (e.key === "Escape") finish(null);
    e.stopPropagation();
  });
  input.addEventListener("blur", () => finish(input.value));
}

// ---------------------------------------------------------------- context menu

interface MenuItem {
  label: string;
  action?: () => void;
  submenu?: MenuItem[];
  danger?: boolean;
}

function closeMenu(): void {
  document.querySelectorAll(".menu").forEach((m) => m.remove());
}

function openMenu(x: number, y: number, items: MenuItem[]): void {
  closeMenu();
  const menu = el("div", { className: "menu" });
  for (const item of items) {
    const row = el("button", { className: "menu-item" + (item.danger ? " danger" : ""), textContent: item.label });
    if (item.submenu) {
      row.textContent = item.label + " ›";
      row.addEventListener("click", (e) => {
        e.stopPropagation();
        const r = row.getBoundingClientRect();
        openMenu(r.left + 12, r.bottom, item.submenu!);
      });
    } else {
      row.addEventListener("click", () => {
        closeMenu();
        item.action?.();
      });
    }
    menu.append(row);
  }
  document.body.append(menu);
  const r = menu.getBoundingClientRect();
  menu.style.left = Math.min(x, window.innerWidth - r.width - 4) + "px";
  menu.style.top = Math.min(y, window.innerHeight - r.height - 4) + "px";
}

document.addEventListener("click", closeMenu);
window.addEventListener("blur", closeMenu);

function groupChoices(onPick: (id: GroupId) => void): MenuItem[] {
  const items: MenuItem[] = windowGroups()
    .map((g) => ({ label: groupPath(g.id), action: () => onPick(g.id) }));
  items.push({ label: "New group…", action: () => onPick("__new__") });
  return items;
}

async function newGroup(opts: { parentId?: GroupId | null; withTab?: TabInfo; name?: string } = {}): Promise<GroupId> {
  const id = newId();
  const ops: Op[] = [["createGroup", { id, name: opts.name ?? "New group", windowId, parentId: opts.parentId ?? null }]];
  if (opts.withTab) ops.push(["assignTab", opts.withTab, id]);
  await mutate(...ops);
  pendingRename = id;
  return id;
}

let pendingRename: GroupId | null = null;

function tabMenu(tab: TabInfo): MenuItem[] {
  const inGroup = !!state.tabs[String(tab.id)]?.groupId;
  const items: MenuItem[] = [
    { label: "Rename tab", action: () => startTabRename(tab.id) },
    {
      label: "Move to group",
      submenu: groupChoices((gid) => {
        if (gid === "__new__") void newGroup({ withTab: tab });
        else void mutate(["assignTab", tab, gid]);
      }),
    },
  ];
  if (inGroup) items.push({ label: "Remove from group", action: () => void mutate(["assignTab", tab, null]) });
  if (state.tabs[String(tab.id)]?.customTitle) {
    items.push({ label: "Reset title", action: () => void mutate(["renameTab", tab, null]) });
  }
  items.push(
    { label: "Duplicate", action: () => void chrome.tabs.duplicate(tab.id) },
    { label: tab.pinned ? "Unpin" : "Pin", action: () => void chrome.tabs.update(tab.id, { pinned: !tab.pinned }) },
    { label: "Close", danger: true, action: () => void chrome.tabs.remove(tab.id) },
  );
  return items;
}

function groupMenu(id: GroupId): MenuItem[] {
  const g = state.groups[id];
  const self = new Set([id]);
  return [
    { label: "Rename", action: () => startGroupRename(id) },
    { label: "Change colour", action: () => void mutate(["cycleGroupColor", id]) },
    { label: "New subgroup", action: () => void newGroup({ parentId: id }) },
    { label: "New tab in group", action: () => void newTabIn(id) },
    { label: "Save group", action: () => void saveGroupNow(id) },
    {
      label: "Move into",
      submenu: [
        ...(g.parentId ? [{ label: "Top level", action: () => void mutate(["moveGroup", id, null]) }] : []),
        ...windowGroups()
          .filter((x) => !self.has(x.id) && x.id !== g.parentId)
          .map((x) => ({ label: groupPath(x.id), action: () => void mutate(["moveGroup", id, x.id]) })),
      ],
    },
    { label: "Ungroup (keep tabs)", action: () => void mutate(["deleteGroup", id]) },
    {
      label: "Save and close",
      action: async () => {
        await saveGroupNow(id);
        await closeGroup(id);
      },
    },
    { label: "Close group and its tabs", danger: true, action: () => void closeGroup(id) },
  ];
}

async function closeGroup(id: GroupId): Promise<void> {
  const ids = tabsUnder(id).map((t) => t.id);
  const doomed = [id, ...Object.values(state.groups).filter((g) => isUnder(g.id, id)).map((g) => g.id)];
  if (ids.length) await chrome.tabs.remove(ids);
  await mutate(...doomed.map((gid): Op => ["deleteGroup", gid]));
}

function isUnder(id: GroupId, ancestor: GroupId): boolean {
  let g = state.groups[id];
  while (g?.parentId) {
    if (g.parentId === ancestor) return true;
    g = state.groups[g.parentId];
  }
  return false;
}

async function newTabIn(id: GroupId): Promise<void> {
  const inGroup = tabsUnder(id);
  const index = inGroup.length ? Math.max(...inGroup.map((t) => t.index)) + 1 : undefined;
  const t = await chrome.tabs.create({ windowId, index, active: true });
  if (t.id !== undefined) await mutate(["assignTab", { id: t.id!, url: t.pendingUrl ?? "", windowId }, id]);
}

async function saveGroupNow(id: GroupId): Promise<void> {
  await mutate(["saveGroup", id, tabs, newId(), Date.now()]);
  flash(`Saved “${state.groups[id]?.name ?? "group"}”`);
}

async function restoreSaved(saved: SavedGroup): Promise<void> {
  const steps = restoreSteps(saved.root);
  const groupIds = new Map<string, GroupId>();
  const created: { groupKey: string; tab: chrome.tabs.Tab; customTitle?: string }[] = [];
  for (const step of steps) {
    const k = step.path.join(".");
    groupIds.set(k, newId());
    for (const st of step.node.tabs) {
      const tab = await chrome.tabs.create({ windowId, url: st.url, active: false });
      created.push({ groupKey: k, tab, customTitle: st.customTitle });
    }
  }
  const ops: Op[] = [];
  for (const step of steps) {
    const k = step.path.join(".");
    const parentKey = step.path.slice(0, -1).join(".");
    ops.push([
      "createGroup",
      {
        id: groupIds.get(k)!,
        name: step.node.name,
        color: step.node.color,
        windowId,
        parentId: step.path.length ? groupIds.get(parentKey)! : null,
      },
    ]);
  }
  for (const c of created) {
    if (c.tab.id === undefined) continue;
    const info = { id: c.tab.id, url: c.tab.pendingUrl ?? c.tab.url ?? "", windowId };
    ops.push(["assignTab", info, groupIds.get(c.groupKey)!]);
    if (c.customTitle) ops.push(["renameTab", info, c.customTitle]);
  }
  await mutate(...ops);
  const first = created[0]?.tab.id;
  if (first !== undefined) await chrome.tabs.update(first, { active: true });
}

function startTabRename(tabId: number): void {
  const span = document.querySelector<HTMLElement>(`[data-tab="${tabId}"] .title`);
  const tab = tabById(tabId);
  if (!span || !tab) return;
  editInline(span, span.textContent ?? "", (v) => {
    if (v !== null) void mutate(["renameTab", tab, v === tab.title ? null : v]);
  });
}

function startGroupRename(id: GroupId): void {
  const span = document.querySelector<HTMLElement>(`[data-group="${id}"] > .group-header .title`);
  if (!span) return;
  editInline(span, state.groups[id]?.name ?? "", (v) => {
    if (v !== null) void mutate(["renameGroup", id, v]);
  });
}

function flash(text: string): void {
  const f = $("#flash");
  f.textContent = text;
  f.classList.add("show");
  setTimeout(() => f.classList.remove("show"), 1600);
}

// ---------------------------------------------------------------- drag and drop

type Drag = { kind: "tab"; id: number } | { kind: "group"; id: GroupId };
let drag: Drag | null = null;

function makeDraggable(row: HTMLElement, d: Drag): void {
  row.draggable = true;
  row.addEventListener("dragstart", (e) => {
    drag = d;
    e.dataTransfer?.setData("text/plain", JSON.stringify(d));
    row.classList.add("dragging");
  });
  row.addEventListener("dragend", () => {
    drag = null;
    row.classList.remove("dragging");
    document.querySelectorAll(".drop-target").forEach((x) => x.classList.remove("drop-target"));
  });
}

function makeDropTarget(row: HTMLElement, onDrop: (d: Drag) => void, accepts: (d: Drag) => boolean = () => true): void {
  row.addEventListener("dragover", (e) => {
    if (!drag || !accepts(drag)) return;
    e.preventDefault();
    row.classList.add("drop-target");
  });
  row.addEventListener("dragleave", () => row.classList.remove("drop-target"));
  row.addEventListener("drop", (e) => {
    e.preventDefault();
    e.stopPropagation();
    row.classList.remove("drop-target");
    if (drag && accepts(drag)) onDrop(drag);
  });
}

async function dropOnGroup(d: Drag, groupId: GroupId): Promise<void> {
  if (d.kind === "group") {
    await mutate(["moveGroup", d.id, groupId]);
    return;
  }
  const tab = tabById(d.id);
  if (!tab) return;
  // Keep group members next to each other in the window too.
  const members = tabsUnder(groupId).filter((t) => t.id !== tab.id);
  if (members.length) {
    const last = Math.max(...members.map((t) => t.index));
    await chrome.tabs.move(tab.id, { index: tab.index > last ? last + 1 : last });
  }
  await mutate(["assignTab", tab, groupId]);
}

async function dropOnTab(d: Drag, target: TabInfo): Promise<void> {
  if (d.kind !== "tab" || d.id === target.id) return;
  const tab = tabById(d.id);
  if (!tab) return;
  await chrome.tabs.move(tab.id, { index: target.index });
  const gid = state.tabs[String(target.id)]?.groupId ?? null;
  await mutate(["assignTab", tab, gid]);
}

async function dropOnRoot(d: Drag): Promise<void> {
  if (d.kind === "group") await mutate(["moveGroup", d.id, null]);
  else {
    const tab = tabById(d.id);
    if (tab) await mutate(["assignTab", tab, null]);
  }
}

// ---------------------------------------------------------------- rendering

function renderTab(n: Extract<Node, { kind: "tab" }>, depth: number): HTMLElement {
  const t = n.tab;
  const row = el(
    "div",
    { className: "tab" + (t.active ? " active" : ""), title: `${n.title}\n${t.url}` },
    el("img", { className: "icon", src: favicon(t.url), alt: "" }),
    el("span", { className: "title", textContent: n.title }),
    t.audible ? el("span", { className: "audible", textContent: "♪" }) : null,
    el("button", { className: "close", title: "Close tab", textContent: "×" }),
  );
  row.dataset.tab = String(t.id);
  row.style.setProperty("--depth", String(depth));
  if (state.tabs[String(t.id)]?.customTitle) row.classList.add("renamed");
  row.addEventListener("click", (e) => {
    if ((e.target as HTMLElement).classList.contains("close")) {
      void chrome.tabs.remove(t.id);
      return;
    }
    void chrome.tabs.update(t.id, { active: true });
  });
  row.addEventListener("auxclick", (e) => {
    if (e.button === 1) void chrome.tabs.remove(t.id);
  });
  row.addEventListener("dblclick", () => startTabRename(t.id));
  row.addEventListener("contextmenu", (e) => {
    e.preventDefault();
    openMenu(e.clientX, e.clientY, tabMenu(t));
  });
  makeDraggable(row, { kind: "tab", id: t.id });
  makeDropTarget(row, (d) => void dropOnTab(d, t), (d) => d.kind === "tab");
  return row;
}

function renderGroup(n: Extract<Node, { kind: "group" }>, depth: number): HTMLElement {
  const g = n.group;
  const header = el(
    "div",
    { className: "group-header", title: `${g.name} (${n.tabCount} tabs)` },
    el("span", { className: "chevron", textContent: g.collapsed ? "▸" : "▾" }),
    el("span", { className: "dot" }),
    el("span", { className: "title", textContent: g.name }),
    el("span", { className: "count", textContent: String(n.tabCount) }),
    el("button", { className: "more", title: "Group actions", textContent: "⋯" }),
  );
  header.style.setProperty("--depth", String(depth));
  const box = el("div", { className: `group color-${g.color}` + (g.collapsed ? " collapsed" : "") }, header);
  box.dataset.group = g.id;
  box.style.setProperty("--depth", String(depth));
  header.addEventListener("click", (e) => {
    const target = e.target as HTMLElement;
    if (target.classList.contains("more")) {
      e.stopPropagation();
      const r = target.getBoundingClientRect();
      openMenu(r.left, r.bottom, groupMenu(g.id));
      return;
    }
    if (target.classList.contains("dot")) {
      void mutate(["cycleGroupColor", g.id]);
      return;
    }
    void mutate(["toggleCollapsed", g.id]);
  });
  header.addEventListener("dblclick", (e) => {
    e.preventDefault();
    startGroupRename(g.id);
  });
  header.addEventListener("contextmenu", (e) => {
    e.preventDefault();
    openMenu(e.clientX, e.clientY, groupMenu(g.id));
  });
  makeDraggable(header, { kind: "group", id: g.id });
  makeDropTarget(header, (d) => void dropOnGroup(d, g.id), (d) => !(d.kind === "group" && d.id === g.id));
  if (!g.collapsed) {
    const kids = el("div", { className: "children" });
    for (const c of n.children) kids.append(renderNode(c, depth + 1));
    box.append(kids);
  }
  return box;
}

function renderNode(n: Node, depth: number): HTMLElement {
  return n.kind === "tab" ? renderTab(n, depth) : renderGroup(n, depth);
}

function renderPinned(): HTMLElement | null {
  const pinned = tabs.filter((t) => t.windowId === windowId && t.pinned).sort((a, b) => a.index - b.index);
  if (!pinned.length) return null;
  const row = el("div", { className: "pinned" });
  for (const t of pinned) {
    const b = el("button", { className: "pin" + (t.active ? " active" : ""), title: t.title });
    b.append(el("img", { src: favicon(t.url), alt: "" }));
    b.addEventListener("click", () => void chrome.tabs.update(t.id, { active: true }));
    b.addEventListener("contextmenu", (e) => {
      e.preventDefault();
      openMenu(e.clientX, e.clientY, tabMenu(t));
    });
    row.append(b);
  }
  return row;
}

function renderSaved(): HTMLElement {
  const box = el("div", { className: "saved" + (savedOpen ? " open" : "") });
  const head = el("button", {
    className: "saved-header",
    textContent: `${savedOpen ? "▾" : "▸"} Saved groups (${state.saved.length})`,
  });
  head.addEventListener("click", () => {
    savedOpen = !savedOpen;
    void render();
  });
  box.append(head);
  if (savedOpen) {
    if (!state.saved.length) {
      box.append(el("div", { className: "empty", textContent: "Save a group from its ⋯ menu to reopen it later." }));
    }
    for (const sv of state.saved) {
      const when = new Date(sv.savedAt).toLocaleDateString(undefined, { day: "numeric", month: "short" });
      const row = el(
        "div",
        { className: `saved-row color-${sv.root.color}`, title: "Click to reopen in this window" },
        el("span", { className: "dot" }),
        el("span", { className: "title", textContent: sv.root.name }),
        el("span", { className: "count", textContent: `${countSavedTabs(sv.root)} · ${when}` }),
        el("button", { className: "close", title: "Delete saved group", textContent: "×" }),
      );
      row.addEventListener("click", (e) => {
        if ((e.target as HTMLElement).classList.contains("close")) {
          void mutate(["deleteSaved", sv.id]);
          return;
        }
        void restoreSaved(sv);
      });
      box.append(row);
    }
  }
  return box;
}

async function render(): Promise<void> {
  if (editing) return;
  document.body.classList.toggle("compact", state.compact);
  $<HTMLButtonElement>("#compact").setAttribute("aria-pressed", String(state.compact));

  const list = $("#list");
  const scroll = list.scrollTop;
  list.replaceChildren();
  const pinned = renderPinned();
  if (pinned) list.append(pinned);

  const tree = filterTree(buildTree(state, windowId, tabs), query);
  const root = el("div", { className: "tree" });
  for (const n of tree) root.append(renderNode(n, 0));
  if (!tree.length && query) root.append(el("div", { className: "empty", textContent: "No tabs match." }));
  list.append(root);

  const tail = el("div", { className: "drop-root", textContent: "Drop here to ungroup" });
  makeDropTarget(tail, (d) => void dropOnRoot(d));
  list.append(tail);
  list.append(renderSaved());
  list.scrollTop = scroll;

  if (pendingRename && state.groups[pendingRename]) {
    const id = pendingRename;
    pendingRename = null;
    startGroupRename(id);
  }
  // Keep the active tab in view.
  document.querySelector(".tab.active")?.scrollIntoView({ block: "nearest" });
}

let timer: number | undefined;
function refresh(): void {
  clearTimeout(timer);
  timer = setTimeout(async () => {
    [state, tabs] = await Promise.all([load(), allTabs()]);
    await render();
  }, 30) as unknown as number;
}

// ---------------------------------------------------------------- start

async function main(): Promise<void> {
  windowId = (await chrome.windows.getCurrent()).id ?? -1;
  [state, tabs] = await Promise.all([load(), allTabs()]);

  $<HTMLInputElement>("#search").addEventListener("input", (e) => {
    query = (e.target as HTMLInputElement).value;
    void render();
  });
  $("#new-tab").addEventListener("click", () => void chrome.tabs.create({ windowId }));
  $("#new-group").addEventListener("click", async () => {
    const active = tabs.find((t) => t.windowId === windowId && t.active && !state.tabs[String(t.id)]?.groupId);
    await newGroup({ withTab: active });
  });
  $("#compact").addEventListener("click", () => void mutate(["setCompact", !state.compact]));
  document.addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key === "f") {
      e.preventDefault();
      $<HTMLInputElement>("#search").focus();
    }
    if (e.key === "F2") {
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
  await render();
}

void main();
