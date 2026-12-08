// The side panel: Strata's vertical tab sidebar for the window it's open in.
// Markup and classes follow the Strata design kit (design/, st- prefix).

import {
  COLORS,
  buildTree,
  countSavedTabs,
  filterTree,
  restoreSteps,
  type Color,
  type GroupId,
  type Node,
  type SavedGroup,
  type State,
  type TabInfo,
} from "./model";
import { MUTATE, type MutateMessage, type Op } from "./ops";
import { SOROS_ID } from "../../shared/ids";
import { allTabs, load, newId, onChange } from "./store";
import { SLEEP_CHOICES, SLEEP_KEY, canSleep, hostOf, normalizeSleep, sleepLabel, toggleNever, type SleepPrefs } from "./sleep";

let sleepPrefs: SleepPrefs = normalizeSleep(undefined);
const saveSleep = (p: SleepPrefs) => chrome.storage.local.set({ [SLEEP_KEY]: p });
function sleepTabs(list: TabInfo[]): void {
  for (const t of list) if (canSleep(t, sleepPrefs)) void chrome.tabs.discard(t.id).catch(() => {});
}
import {
  SKINS,
  SKIN_LABELS,
  THEMES,
  THEME_LABELS,
  applyKit,
  h,
  icon,
  layersMark,
  loadPrefs,
  savePrefs,
  type IconName,
} from "../../shared/ui";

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
let savedOpen = true;

// ---------------------------------------------------------------- helpers

function favicon(url: string): string {
  const u = new URL(chrome.runtime.getURL("/_favicon/"));
  u.searchParams.set("pageUrl", url);
  u.searchParams.set("size", "32");
  return u.toString();
}

function fav(url: string): HTMLImageElement {
  return h("img", { className: "st-fav", src: favicon(url), alt: "", attrs: { "aria-hidden": "true" } });
}

function iconBtn(name: IconName, label: string, className = "st-iconbtn", size = 15): HTMLButtonElement {
  return h("button", { type: "button", className, title: label, attrs: { "aria-label": label } }, icon(name, size));
}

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
    void render();
  };
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter") finish(input.value);
    if (e.key === "Escape") finish(null);
    e.stopPropagation();
  });
  input.addEventListener("blur", () => finish(input.value));
}

// ---------------------------------------------------------------- menus

type MenuEntry =
  | { label: string; icon?: IconName; action?: () => void; submenu?: () => MenuEntry[]; danger?: boolean; checked?: boolean; kbd?: string }
  | { sep: true }
  | { head: string }
  | { swatches: Color; pick: (c: Color) => void };

function closeMenu(level = 0): void {
  document.querySelectorAll<HTMLElement>(".st-menu").forEach((m) => {
    if (Number(m.dataset.level) >= level) m.remove();
  });
}

function menuOpen(): boolean {
  return !!document.querySelector(".st-menu");
}

function openMenu(x: number, y: number, entries: MenuEntry[], level = 0, anchor?: DOMRect): void {
  closeMenu(level);
  const menu = h("div", { className: "st-menu", attrs: { role: "menu" }, dataset: { level: String(level) } });
  for (const it of entries) {
    if ("sep" in it) {
      menu.append(h("div", { className: "st-menu-sep", attrs: { role: "separator" } }));
    } else if ("head" in it) {
      menu.append(h("div", { className: "st-menu-head st-ellipsis", textContent: it.head }));
    } else if ("swatches" in it) {
      const row = h("div", { className: "st-swatches" });
      for (const c of COLORS) {
        const b = h(
          "button",
          { type: "button", className: `st-swatch st-g-${c}`, title: c, attrs: { "aria-label": c, "aria-pressed": String(c === it.swatches) } },
          h("i"),
        );
        b.addEventListener("click", () => {
          closeMenu();
          it.pick(c);
        });
        row.append(b);
      }
      menu.append(row);
    } else {
      const row = h(
        "button",
        { type: "button", className: "st-menu-item" + (it.danger ? " is-danger" : ""), attrs: { role: "menuitem" } },
        it.icon ? icon(it.icon, 15) : h("span", { className: "st-menu-gap" }),
        h("span", { className: "st-grow st-ellipsis", textContent: it.label }),
        it.kbd ? h("span", { className: "st-kbd", textContent: it.kbd }) : null,
        it.checked ? h("span", { className: "st-check" }, icon("check", 14)) : null,
        it.submenu ? h("span", { className: "st-sub" }, icon("right", 13)) : null,
      );
      if (it.submenu) {
        const sub = it.submenu;
        const open = () => {
          const r = row.getBoundingClientRect();
          openMenu(r.right - 4, r.top - 4, sub(), level + 1, r);
        };
        row.addEventListener("click", (e) => {
          e.stopPropagation();
          open();
        });
        let t: number | undefined;
        row.addEventListener("mouseenter", () => {
          t = setTimeout(open, 120) as unknown as number;
        });
        row.addEventListener("mouseleave", () => clearTimeout(t));
      } else {
        row.addEventListener("mouseenter", () => closeMenu(level + 1));
        row.addEventListener("click", () => {
          closeMenu();
          it.action?.();
        });
      }
      menu.append(row);
    }
  }
  menu.addEventListener("click", (e) => e.stopPropagation());
  menu.addEventListener("contextmenu", (e) => e.preventDefault());
  document.body.append(menu);
  const r = menu.getBoundingClientRect();
  let left = x;
  if (left + r.width > innerWidth - 4) left = anchor ? anchor.left - r.width + 4 : innerWidth - r.width - 4;
  menu.style.left = Math.max(4, left) + "px";
  menu.style.top = Math.max(4, Math.min(y, innerHeight - r.height - 4)) + "px";
}

document.addEventListener("click", () => closeMenu());
window.addEventListener("blur", () => closeMenu());

function groupChoices(onPick: (id: GroupId) => void): MenuEntry[] {
  const items: MenuEntry[] = windowGroups().map((g): MenuEntry => ({ label: groupPath(g.id), icon: "folder", action: () => onPick(g.id) }));
  if (items.length) items.push({ sep: true });
  items.push({ label: "New group", icon: "plus", action: () => onPick("__new__") });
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

function tabMenu(tab: TabInfo): MenuEntry[] {
  const meta = state.tabs[String(tab.id)];
  const items: MenuEntry[] = [
    { label: "Rename tab", icon: "pencil", kbd: "F2", action: () => startTabRename(tab.id) },
    {
      label: "Move to group",
      icon: "folder",
      submenu: () =>
        groupChoices((gid) => {
          if (gid === "__new__") void newGroup({ withTab: tab });
          else void mutate(["assignTab", tab, gid]);
        }),
    },
  ];
  if (meta?.groupId) items.push({ label: "Remove from group", icon: "ungroup", action: () => void mutate(["assignTab", tab, null]) });
  if (meta?.customTitle) items.push({ label: "Reset title", icon: "reset", action: () => void mutate(["renameTab", tab, null]) });
  items.push(
    { sep: true },
    { label: "Duplicate", icon: "copy", action: () => void chrome.tabs.duplicate(tab.id) },
    { label: tab.pinned ? "Unpin" : "Pin", icon: "pin", action: () => void chrome.tabs.update(tab.id, { pinned: !tab.pinned }) },
    { label: tab.muted ? "Unmute" : "Mute", icon: tab.muted ? "sound" : "mute", action: () => void chrome.tabs.update(tab.id, { muted: !tab.muted }) },
  );
  if (canSleep(tab, sleepPrefs)) items.push({ label: "Sleep now", icon: "moon", action: () => sleepTabs([tab]) });
  const host = hostOf(tab.url);
  if (host) items.push({ label: `Never sleep ${host}`, icon: "moon", checked: sleepPrefs.never.includes(host), action: () => void saveSleep(toggleNever(sleepPrefs, host)) });
  items.push(
    { sep: true },
    { label: "Close tab", icon: "close", danger: true, action: () => void chrome.tabs.remove(tab.id) },
  );
  return items;
}

function groupMenu(id: GroupId): MenuEntry[] {
  const g = state.groups[id];
  return [
    { head: g.name },
    { swatches: g.color, pick: (c) => void mutate(["setGroupColor", id, c]) },
    { label: "Rename group", icon: "pencil", action: () => startGroupRename(id) },
    { label: "New tab in group", icon: "plus", action: () => void newTabIn(id) },
    { label: "New subgroup", icon: "folder", action: () => void newGroup({ parentId: id }) },
    {
      label: "Move into",
      icon: "right",
      submenu: () => {
        const items: MenuEntry[] = [];
        if (g.parentId) items.push({ label: "Top level", icon: "ungroup", action: () => void mutate(["moveGroup", id, null]) });
        for (const x of windowGroups()) {
          if (x.id === id || x.id === g.parentId || isUnder(x.id, id)) continue;
          items.push({ label: groupPath(x.id), icon: "folder", action: () => void mutate(["moveGroup", id, x.id]) });
        }
        if (!items.length) items.push({ head: "No other groups" });
        return items;
      },
    },
    { sep: true },
    { label: "Save group", icon: "save", action: () => void saveGroupNow(id) },
    {
      label: "Save and close",
      icon: "save",
      action: async () => {
        await saveGroupNow(id);
        await closeGroup(id);
      },
    },
    { label: "Sleep group", icon: "moon", action: () => sleepTabs(tabsUnder(id)) },
    { label: "Ungroup (keep tabs)", icon: "ungroup", action: () => void mutate(["deleteGroup", id]) },
    { sep: true },
    { label: "Close group and its tabs", icon: "trash", danger: true, action: () => void closeGroup(id) },
  ];
}

function savedMenu(sv: SavedGroup): MenuEntry[] {
  return [
    { label: "Reopen in this window", icon: "reopen", action: () => void restoreSaved(sv) },
    { sep: true },
    { label: "Delete saved group", icon: "trash", danger: true, action: () => void mutate(["deleteSaved", sv.id]) },
  ];
}

async function skinMenu(x: number, y: number): Promise<void> {
  const p = await loadPrefs();
  openMenu(x, y, [
    { head: "Skin" },
    ...SKINS.map((s): MenuEntry => ({ label: SKIN_LABELS[s], checked: p.skin === s, action: () => void savePrefs({ ...p, skin: s }) })),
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
    { label: "Sync bookmarks and groups…", icon: "reset", action: () => void chrome.runtime.openOptionsPage() },
  ]);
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
  const btn = document.querySelector<HTMLElement>(`#side [data-tab="${tabId}"] > .st-tab-main`);
  const tab = tabById(tabId);
  if (!btn || !tab) return;
  const current = btn.querySelector(".st-tab-title")?.textContent ?? "";
  editInline(btn, ".st-tab-title", current, (v) => {
    if (v !== null) void mutate(["renameTab", tab, v.trim() === "" || v === tab.title ? null : v]);
  });
}

function startGroupRename(id: GroupId): void {
  const btn = document.querySelector<HTMLElement>(`#side [data-group="${id}"] > .st-group-head`);
  if (!btn) return;
  editInline(btn, ".st-group-name", state.groups[id]?.name ?? "", (v) => {
    if (v !== null && v.trim()) void mutate(["renameGroup", id, v.trim()]);
  });
}

let flashTimer: number | undefined;
function flash(text: string): void {
  const f = $("#flash");
  f.textContent = text;
  f.classList.add("is-shown");
  clearTimeout(flashTimer);
  flashTimer = setTimeout(() => f.classList.remove("is-shown"), 1600) as unknown as number;
}

// ---------------------------------------------------------------- drag and drop

type Drag = { kind: "tab"; id: number } | { kind: "group"; id: GroupId };
let drag: Drag | null = null;

function clearDropMarks(): void {
  document.querySelectorAll(".is-drop-before, .is-drop-target").forEach((x) => x.classList.remove("is-drop-before", "is-drop-target"));
}

function makeDraggable(row: HTMLElement, d: Drag): void {
  row.draggable = true;
  row.addEventListener("dragstart", (e) => {
    e.stopPropagation();
    drag = d;
    e.dataTransfer?.setData("text/plain", JSON.stringify(d));
    if (e.dataTransfer) e.dataTransfer.effectAllowed = "move";
    row.classList.add("is-dragging");
  });
  row.addEventListener("dragend", () => {
    drag = null;
    row.classList.remove("is-dragging");
    clearDropMarks();
  });
}

function makeDropTarget(row: HTMLElement, mark: HTMLElement, cls: string, onDrop: (d: Drag) => void, accepts: (d: Drag) => boolean = () => true): void {
  row.addEventListener("dragover", (e) => {
    if (!drag || !accepts(drag)) return;
    e.preventDefault();
    e.stopPropagation();
    if (!mark.classList.contains(cls)) {
      clearDropMarks();
      mark.classList.add(cls);
    }
  });
  row.addEventListener("dragleave", (e) => {
    if (!row.contains(e.relatedTarget as globalThis.Node | null)) mark.classList.remove(cls);
  });
  row.addEventListener("drop", (e) => {
    e.preventDefault();
    e.stopPropagation();
    clearDropMarks();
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
  // The line is drawn above the target, so land just before it.
  await chrome.tabs.move(tab.id, { index: tab.index < target.index ? target.index - 1 : target.index });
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

// ---------------------------------------------------------------- sidebar rendering

function activate(t: TabInfo): void {
  void chrome.tabs.update(t.id, { active: true });
}

function renderTab(n: Extract<Node, { kind: "tab" }>): HTMLElement {
  const t = n.tab;
  const custom = state.tabs[String(t.id)]?.customTitle;
  const cls = ["st-tab", t.active && "is-active", custom && "is-renamed", (t.audible || t.muted) && "is-audio", t.discarded && "is-asleep"].filter(Boolean).join(" ");
  const main = h(
    "button",
    { type: "button", className: "st-tab-main", title: `${n.title}\n${t.url}${t.discarded ? "\nAsleep: reloads when you open it" : ""}` },
    fav(t.url),
    h("span", { className: "st-tab-title", textContent: n.title }),
    custom ? h("span", { className: "st-renamed-mark", title: `Renamed. Original: ${t.title}` }) : null,
  );
  const row = h("div", { className: cls, attrs: { role: "treeitem", "aria-selected": String(!!t.active) }, dataset: { tab: String(t.id) } }, main);
  if (t.audible || t.muted) {
    const label = t.muted ? "Unmute tab" : "Mute tab";
    const audio = h(
      "button",
      { type: "button", className: "st-tab-btn st-audio", title: label, attrs: { "aria-label": label } },
      t.muted ? icon("mute", 13) : h("span", { className: "st-eq", attrs: { "aria-hidden": "true" } }, h("i"), h("i"), h("i")),
    );
    audio.addEventListener("click", () => void chrome.tabs.update(t.id, { muted: !t.muted }));
    row.append(audio);
  }
  const close = iconBtn("close", "Close tab", "st-tab-btn st-close", 13);
  close.addEventListener("click", () => void chrome.tabs.remove(t.id));
  row.append(close);

  main.addEventListener("click", () => activate(t));
  row.addEventListener("auxclick", (e) => {
    if (e.button === 1) void chrome.tabs.remove(t.id);
  });
  main.addEventListener("dblclick", () => startTabRename(t.id));
  row.addEventListener("contextmenu", (e) => {
    e.preventDefault();
    e.stopPropagation();
    openMenu(e.clientX, e.clientY, tabMenu(t));
  });
  makeDraggable(row, { kind: "tab", id: t.id });
  makeDropTarget(row, row, "is-drop-before", (d) => void dropOnTab(d, t), (d) => d.kind === "tab" && d.id !== t.id);
  return row;
}

function renderGroup(n: Extract<Node, { kind: "group" }>): HTMLElement {
  const g = n.group;
  const head = h(
    "button",
    { type: "button", className: "st-group-head", title: `${g.name} (${n.tabCount} tabs)`, attrs: { "aria-expanded": String(!g.collapsed) } },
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
  head.addEventListener("click", () => void mutate(["toggleCollapsed", g.id]));
  head.addEventListener("dblclick", (e) => {
    e.preventDefault();
    startGroupRename(g.id);
  });
  head.addEventListener("contextmenu", (e) => {
    e.preventDefault();
    e.stopPropagation();
    openMenu(e.clientX, e.clientY, groupMenu(g.id));
  });
  makeDraggable(head, { kind: "group", id: g.id });
  makeDropTarget(head, box, "is-drop-target", (d) => void dropOnGroup(d, g.id), (d) => !(d.kind === "group" && (d.id === g.id || isUnder(g.id, d.id))));
  return box;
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
    const b = h("button", { type: "button", className: "st-pin" + (t.active ? " is-active" : "") + (t.discarded ? " is-asleep" : ""), title: t.title, attrs: { "aria-label": t.title } }, fav(t.url));
    b.addEventListener("click", () => activate(t));
    b.addEventListener("contextmenu", (e) => {
      e.preventDefault();
      openMenu(e.clientX, e.clientY, tabMenu(t));
    });
    box.append(b);
  }
}

function renderTabs(): void {
  const list = $("#tabs");
  const scroll = list.scrollTop;
  list.replaceChildren();
  const tree = filterTree(buildTree(state, windowId, tabs), query);
  for (const n of tree) list.append(renderNode(n));
  if (!tree.length && query) list.append(h("div", { className: "st-empty", textContent: "No tabs match." }));

  const add = h(
    "div",
    { className: "st-tab st-newtab" },
    h(
      "button",
      { type: "button", className: "st-tab-main" },
      icon("plus", 16),
      h("span", { className: "st-tab-title", textContent: "New tab" }),
      h("span", { className: "st-kbd", textContent: "Ctrl T" }),
    ),
  );
  add.firstElementChild!.addEventListener("click", () => void chrome.tabs.create({ windowId }));
  list.append(add);
  // Dropping on "New tab" or the space below moves the item to the top level.
  const end = h("div", { className: "st-tabs-end", title: "Drop here to ungroup" });
  makeDropTarget(end, add, "is-drop-before", (d) => void dropOnRoot(d));
  makeDropTarget(add, add, "is-drop-before", (d) => void dropOnRoot(d));
  list.append(end);
  list.scrollTop = scroll;
}

function renderSaved(): void {
  const box = $("#saved");
  box.className = "st-saved" + (savedOpen ? "" : " is-closed");
  const label = h(
    "button",
    { type: "button", className: "st-label", attrs: { "aria-expanded": String(savedOpen) } },
    h("span", { className: "st-grow", textContent: "Saved groups" }),
    h("span", { className: "st-kbd", textContent: String(state.saved.length) }),
    icon("chevron", 12),
  );
  label.addEventListener("click", () => {
    savedOpen = !savedOpen;
    renderSaved();
  });
  box.replaceChildren(label);
  if (!savedOpen) return;
  if (!state.saved.length) {
    box.append(h("div", { className: "st-empty", textContent: "Right-click a group and choose Save group to reopen it later." }));
  }
  for (const sv of state.saved) {
    const n = countSavedTabs(sv.root);
    const when = new Date(sv.savedAt).toLocaleDateString(undefined, { day: "numeric", month: "short" });
    const row = h(
      "button",
      {
        type: "button",
        className: "st-saved-row",
        title: `Reopen “${sv.root.name}” (${n} tabs, saved ${when})`,
        attrs: { "aria-label": `Reopen ${sv.root.name}, ${n} tabs` },
      },
      h("span", { className: `st-stack st-g-${sv.root.color}`, attrs: { "aria-hidden": "true" } }, h("i"), h("i"), h("i")),
      h("span", { className: "st-grow st-ellipsis", textContent: sv.root.name }),
      h("span", { className: "st-kbd", textContent: String(n) }),
      icon("reopen", 13),
    );
    row.addEventListener("click", () => void restoreSaved(sv));
    row.addEventListener("contextmenu", (e) => {
      e.preventDefault();
      openMenu(e.clientX, e.clientY, savedMenu(sv));
    });
    box.append(row);
  }
}

// ---------------------------------------------------------------- icons-only rail

function displayName(t: TabInfo): string {
  return state.tabs[String(t.id)]?.customTitle || t.title || t.url;
}

function railTab(t: TabInfo): HTMLElement {
  const name = displayName(t);
  const b = h("button", { type: "button", className: "st-rail-item" + (t.active ? " is-active" : "") + (t.discarded ? " is-asleep" : ""), title: name, attrs: { "aria-label": name } }, fav(t.url));
  b.addEventListener("click", () => activate(t));
  b.addEventListener("contextmenu", (e) => {
    e.preventDefault();
    e.stopPropagation();
    openMenu(e.clientX, e.clientY, tabMenu(t));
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
    openMenu(e.clientX, e.clientY, groupMenu(g.id));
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
  expand.addEventListener("click", () => void mutate(["setCompact", false]));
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
let peekTimer: number | undefined;
function setPeek(on: boolean, delay: number): void {
  clearTimeout(peekTimer);
  peekTimer = setTimeout(() => {
    const side = $("#side");
    if (!on && (menuOpen() || editing || drag || side.contains(document.activeElement))) return;
    side.classList.toggle("is-peek", on && state.compact);
  }, delay) as unknown as number;
}

// ---------------------------------------------------------------- Soros view

// Chromium shows one side panel at a time, so the Soros panel lives inside the
// sidebar instead of replacing it: Soros for Strata lets this extension frame
// its panel.html (web_accessible_resources), and the frame keeps Soros's own
// permissions and storage.
const SOROS_PANEL = `chrome-extension://${SOROS_ID}/panel.html`;
const sorosViewKey = () => `sidebar.view.${windowId}`;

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

// ---------------------------------------------------------------- render loop

async function render(): Promise<void> {
  if (editing) return;
  $("#app").classList.toggle("is-compact", state.compact);
  if (!state.compact) $("#side").classList.remove("is-peek");
  $<HTMLButtonElement>("#compact").setAttribute("aria-pressed", String(state.compact));
  renderPins();
  renderTabs();
  renderSaved();
  if (state.compact) renderRail();

  if (pendingRename && state.groups[pendingRename]) {
    const id = pendingRename;
    pendingRename = null;
    startGroupRename(id);
  }
  // Keep the active tab in view.
  document.querySelector("#tabs .st-tab.is-active")?.scrollIntoView({ block: "nearest" });
}

let timer: number | undefined;
function refresh(): void {
  clearTimeout(timer);
  timer = setTimeout(async () => {
    [state, tabs] = await Promise.all([load(), allTabs()]);
  sleepPrefs = normalizeSleep((await chrome.storage.local.get(SLEEP_KEY))[SLEEP_KEY]);
  chrome.storage.onChanged.addListener((c, area) => {
    if (area === "local" && c[SLEEP_KEY]) sleepPrefs = normalizeSleep(c[SLEEP_KEY].newValue);
  });
    await render();
  }, 30) as unknown as number;
}

// ---------------------------------------------------------------- start

function fillIcons(): void {
  document.querySelectorAll<HTMLElement>("[data-icon]").forEach((e) => {
    const name = e.dataset.icon!;
    e.append(name === "layers" ? layersMark(16) : icon(name as IconName, Number(e.dataset.size ?? 15)));
  });
}

async function main(): Promise<void> {
  await applyKit();
  fillIcons();
  windowId = (await chrome.windows.getCurrent()).id ?? -1;
  [state, tabs] = await Promise.all([load(), allTabs()]);
  sleepPrefs = normalizeSleep((await chrome.storage.local.get(SLEEP_KEY))[SLEEP_KEY]);
  chrome.storage.onChanged.addListener((c, area) => {
    if (area === "local" && c[SLEEP_KEY]) sleepPrefs = normalizeSleep(c[SLEEP_KEY].newValue);
  });

  $<HTMLInputElement>("#search").addEventListener("input", (e) => {
    query = (e.target as HTMLInputElement).value;
    renderTabs();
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
  $("#compact").addEventListener("click", () => void mutate(["setCompact", !state.compact]));
  $("#soros").addEventListener("click", () => void showSoros(true));
  $("#soros-back").addEventListener("click", () => void showSoros(false));
  if ((await chrome.storage.session.get(sorosViewKey()))[sorosViewKey()] === "soros") void showSoros(true);
  $("#rail").addEventListener("mouseenter", () => setPeek(true, 140));
  $("#rail").addEventListener("mouseleave", () => setPeek(false, 320));
  $("#side").addEventListener("mouseenter", () => {
    if ($("#side").classList.contains("is-peek")) setPeek(true, 0);
  });
  $("#side").addEventListener("mouseleave", () => setPeek(false, 320));

  document.addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "f") {
      e.preventDefault();
      if ($("#app").classList.contains("is-soros")) void showSoros(false);
      if (state.compact) $("#side").classList.add("is-peek");
      $<HTMLInputElement>("#search").focus();
    }
    if (e.key === "Escape") {
      if (menuOpen()) closeMenu();
      else if (document.activeElement === $("#search") && query) {
        $<HTMLInputElement>("#search").value = query = "";
        renderTabs();
      } else {
        (document.activeElement as HTMLElement | null)?.blur();
        $("#side").classList.remove("is-peek");
      }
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
