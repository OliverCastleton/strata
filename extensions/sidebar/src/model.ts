// Strata sidebar data model. Pure functions only: no chrome.* calls, so it can be
// unit tested and later reused by the native Strata sidebar.
//
// Chromium's own tab groups are one level deep and can't rename tabs, so Strata
// keeps its own model on top of the browser's tabs:
//   - groups form a tree (a group may have a parent group) per window
//   - a tab belongs to at most one group
//   - a tab may have a custom title
//   - a group can be saved (snapshot of its tabs and subgroups) and reopened later

export type GroupId = string;

export const COLORS = ["grey", "blue", "red", "yellow", "green", "pink", "purple", "cyan", "orange"] as const;
export type Color = (typeof COLORS)[number];

export interface Group {
  id: GroupId;
  name: string;
  color: Color;
  parentId: GroupId | null;
  collapsed: boolean;
  windowId: number;
  /** Creation order, used to sort empty groups. */
  order: number;
}

export interface TabMeta {
  groupId?: GroupId;
  customTitle?: string;
  /** Last known URL, used to re-match tabs after a browser restart (tab ids change). */
  url: string;
}

export interface SavedTab {
  url: string;
  title: string;
  customTitle?: string;
}

export interface SavedNode {
  name: string;
  color: Color;
  tabs: SavedTab[];
  children: SavedNode[];
}

export interface SavedGroup {
  id: string;
  savedAt: number;
  root: SavedNode;
}

export interface State {
  version: 1;
  groups: Record<GroupId, Group>;
  /** Keyed by String(tabId). */
  tabs: Record<string, TabMeta>;
  saved: SavedGroup[];
  compact: boolean;
  nextOrder: number;
}

/** The parts of a browser tab the model needs. */
export interface TabInfo {
  id: number;
  windowId: number;
  index: number;
  title: string;
  url: string;
  favIconUrl?: string;
  active?: boolean;
  pinned?: boolean;
  audible?: boolean;
  muted?: boolean;
  /** Asleep: unloaded to save memory, reloads when opened. */
  discarded?: boolean;
}

export function emptyState(): State {
  return { version: 1, groups: {}, tabs: {}, saved: [], compact: false, nextOrder: 0 };
}

/** Accept whatever is in storage and return a valid State. */
export function normalizeState(raw: unknown): State {
  const s = emptyState();
  if (!raw || typeof raw !== "object") return s;
  const r = raw as Partial<State>;
  if (r.groups && typeof r.groups === "object") s.groups = r.groups;
  if (r.tabs && typeof r.tabs === "object") s.tabs = r.tabs;
  if (Array.isArray(r.saved)) s.saved = r.saved;
  s.compact = !!r.compact;
  s.nextOrder = typeof r.nextOrder === "number" ? r.nextOrder : Object.keys(s.groups).length;
  // Drop references to groups that no longer exist.
  for (const g of Object.values(s.groups)) {
    if (g.parentId && !s.groups[g.parentId]) g.parentId = null;
  }
  for (const m of Object.values(s.tabs)) {
    if (m.groupId && !s.groups[m.groupId]) delete m.groupId;
  }
  return s;
}

function clone(s: State): State {
  return structuredClone(s);
}

function key(tabId: number): string {
  return String(tabId);
}

// ---------------------------------------------------------------- groups

export function createGroup(
  state: State,
  opts: { id: GroupId; name: string; windowId: number; parentId?: GroupId | null; color?: Color },
): State {
  const s = clone(state);
  const parentId = opts.parentId ?? null;
  if (parentId) {
    const parent = s.groups[parentId];
    if (!parent) throw new Error(`no group ${parentId}`);
    if (parent.windowId !== opts.windowId) throw new Error("parent group is in another window");
  }
  const color = opts.color ?? COLORS[s.nextOrder % COLORS.length];
  s.groups[opts.id] = {
    id: opts.id,
    name: opts.name,
    color,
    parentId,
    collapsed: false,
    windowId: opts.windowId,
    order: s.nextOrder++,
  };
  return s;
}

export function renameGroup(state: State, id: GroupId, name: string): State {
  const s = clone(state);
  const g = s.groups[id];
  if (g) g.name = name.trim() || g.name;
  return s;
}

export function cycleGroupColor(state: State, id: GroupId): State {
  const s = clone(state);
  const g = s.groups[id];
  if (g) g.color = COLORS[(COLORS.indexOf(g.color) + 1) % COLORS.length];
  return s;
}

export function setGroupColor(state: State, id: GroupId, color: Color): State {
  const s = clone(state);
  const g = s.groups[id];
  if (g && COLORS.includes(color)) g.color = color;
  return s;
}

export function toggleCollapsed(state: State, id: GroupId): State {
  const s = clone(state);
  const g = s.groups[id];
  if (g) g.collapsed = !g.collapsed;
  return s;
}

/** All groups below `id` (not including it). */
export function descendants(state: State, id: GroupId): GroupId[] {
  const out: GroupId[] = [];
  const stack = [id];
  while (stack.length) {
    const cur = stack.pop()!;
    for (const g of Object.values(state.groups)) {
      if (g.parentId === cur) {
        out.push(g.id);
        stack.push(g.id);
      }
    }
  }
  return out;
}

/** Move a group under another group (or to the top level with null). Refuses cycles. */
export function moveGroup(state: State, id: GroupId, newParentId: GroupId | null): State {
  const g = state.groups[id];
  if (!g) return state;
  if (newParentId !== null) {
    const parent = state.groups[newParentId];
    if (!parent || newParentId === id || descendants(state, id).includes(newParentId)) return state;
    if (parent.windowId !== g.windowId) return state;
  }
  const s = clone(state);
  s.groups[id].parentId = newParentId;
  return s;
}

/**
 * Remove a group. Its tabs and subgroups move up to its parent. The tabs
 * themselves stay open; the caller closes them first if that's wanted.
 */
export function deleteGroup(state: State, id: GroupId): State {
  const g = state.groups[id];
  if (!g) return state;
  const s = clone(state);
  for (const child of Object.values(s.groups)) {
    if (child.parentId === id) child.parentId = g.parentId;
  }
  for (const m of Object.values(s.tabs)) {
    if (m.groupId === id) {
      if (g.parentId) m.groupId = g.parentId;
      else delete m.groupId;
    }
  }
  delete s.groups[id];
  return s;
}

// ---------------------------------------------------------------- tabs

function meta(s: State, tab: Pick<TabInfo, "id" | "url">): TabMeta {
  const k = key(tab.id);
  if (!s.tabs[k]) s.tabs[k] = { url: tab.url };
  return s.tabs[k];
}

function pruneMeta(s: State, tabId: number): void {
  const m = s.tabs[key(tabId)];
  if (m && !m.groupId && !m.customTitle) delete s.tabs[key(tabId)];
}

export function assignTab(state: State, tab: Pick<TabInfo, "id" | "url" | "windowId">, groupId: GroupId | null): State {
  if (groupId !== null) {
    const g = state.groups[groupId];
    if (!g || g.windowId !== tab.windowId) return state;
  }
  const s = clone(state);
  const m = meta(s, tab);
  if (groupId) m.groupId = groupId;
  else delete m.groupId;
  pruneMeta(s, tab.id);
  return s;
}

/** Set a custom title, or clear it with null / an empty string. */
export function renameTab(state: State, tab: Pick<TabInfo, "id" | "url">, title: string | null): State {
  const s = clone(state);
  const m = meta(s, tab);
  const t = title?.trim();
  if (t) m.customTitle = t;
  else delete m.customTitle;
  pruneMeta(s, tab.id);
  return s;
}

export function displayTitle(state: State, tab: Pick<TabInfo, "id" | "title" | "url">): string {
  return state.tabs[key(tab.id)]?.customTitle || tab.title || tab.url;
}

export function groupOf(state: State, tabId: number): GroupId | undefined {
  return state.tabs[key(tabId)]?.groupId;
}

/** Keep the stored URL current so restart matching works. */
export function noteUrl(state: State, tab: Pick<TabInfo, "id" | "url">): State {
  const m = state.tabs[key(tab.id)];
  if (!m || m.url === tab.url) return state;
  const s = clone(state);
  s.tabs[key(tab.id)].url = tab.url;
  return s;
}

export function forgetTab(state: State, tabId: number): State {
  if (!state.tabs[key(tabId)]) return state;
  const s = clone(state);
  delete s.tabs[key(tabId)];
  return s;
}

/** A tab got a new id (Chromium does this when a tab is put to sleep): keep its group and title. */
export function replaceTab(state: State, oldId: number, newId: number): State {
  const m = state.tabs[key(oldId)];
  if (!m || oldId === newId) return state;
  const s = clone(state);
  delete s.tabs[key(oldId)];
  s.tabs[key(newId)] = m;
  return s;
}

/** A tab moved to another window: it leaves its group, which belongs to the old window. */
export function tabChangedWindow(state: State, tab: Pick<TabInfo, "id" | "url" | "windowId">): State {
  const gid = groupOf(state, tab.id);
  if (!gid || state.groups[gid]?.windowId === tab.windowId) return state;
  return assignTab(state, tab, null);
}

/**
 * After a browser restart every tab and window has a new id. Re-attach stored
 * tab metadata to the open tabs by URL, move groups to the window their tabs
 * ended up in, and drop metadata and groups that can no longer be matched.
 */
export function reconcile(state: State, tabs: TabInfo[]): State {
  const s = clone(state);
  const open = new Map(tabs.map((t) => [key(t.id), t]));
  const stale = Object.entries(s.tabs).filter(([k]) => !open.has(k));
  if (stale.length === 0) return s;

  const claimed = new Set(Object.keys(s.tabs).filter((k) => open.has(k)));
  const byUrl = new Map<string, TabInfo[]>();
  for (const t of tabs) {
    if (claimed.has(key(t.id))) continue;
    const list = byUrl.get(t.url) ?? [];
    list.push(t);
    byUrl.set(t.url, list);
  }
  for (const list of byUrl.values()) list.sort((a, b) => a.windowId - b.windowId || a.index - b.index);

  // Vote for each group's new window.
  const votes = new Map<GroupId, Map<number, number>>();
  for (const [oldKey, m] of stale) {
    delete s.tabs[oldKey];
    const match = byUrl.get(m.url)?.shift();
    if (!match) continue;
    s.tabs[key(match.id)] = m;
    if (m.groupId) {
      const v = votes.get(m.groupId) ?? new Map<number, number>();
      v.set(match.windowId, (v.get(match.windowId) ?? 0) + 1);
      votes.set(m.groupId, v);
    }
  }

  const liveWindows = new Set(tabs.map((t) => t.windowId));
  for (const g of Object.values(s.groups)) {
    const v = votes.get(g.id);
    if (v) {
      g.windowId = [...v.entries()].sort((a, b) => b[1] - a[1])[0][0];
    }
  }
  // A subgroup follows its parent's window if it has no tabs of its own.
  for (const g of Object.values(s.groups)) {
    if (!votes.has(g.id) && g.parentId && s.groups[g.parentId]) {
      let root = s.groups[g.parentId];
      while (root.parentId && s.groups[root.parentId] && !votes.has(root.id)) root = s.groups[root.parentId];
      g.windowId = root.windowId;
    }
  }
  // Groups still pointing at a window that no longer exists, with nothing inside, are dropped.
  let s2 = s;
  for (const g of Object.values(s.groups)) {
    if (!liveWindows.has(g.windowId)) s2 = deleteGroup(s2, g.id);
  }
  // Tabs whose group ended up in a different window leave the group.
  for (const t of tabs) s2 = tabChangedWindow(s2, t);
  return s2;
}

/**
 * A window was closed while the browser keeps running: forget metadata of
 * tabs that are no longer open and groups whose window is gone. (Not used at
 * shutdown, where everything is kept for reconcile() at the next start.)
 */
export function pruneClosed(state: State, tabs: TabInfo[]): State {
  const open = new Set(tabs.map((t) => key(t.id)));
  const windows = new Set(tabs.map((t) => t.windowId));
  let s = clone(state);
  for (const k of Object.keys(s.tabs)) if (!open.has(k)) delete s.tabs[k];
  for (const g of Object.values(state.groups)) if (!windows.has(g.windowId)) s = deleteGroup(s, g.id);
  return s;
}

// ---------------------------------------------------------------- tree

export type Node =
  | { kind: "tab"; tab: TabInfo; title: string }
  | { kind: "group"; group: Group; children: Node[]; tabCount: number };

/**
 * The sidebar tree for one window. Items are ordered by the position of their
 * first tab in the window; empty groups go last, in creation order. Pinned tabs
 * are left out (the panel shows them separately).
 */
export function buildTree(state: State, windowId: number, tabs: TabInfo[]): Node[] {
  const winTabs = tabs.filter((t) => t.windowId === windowId && !t.pinned).sort((a, b) => a.index - b.index);
  const groups = Object.values(state.groups).filter((g) => g.windowId === windowId);
  const childrenOf = new Map<GroupId | null, Group[]>();
  for (const g of groups) {
    const p = g.parentId && state.groups[g.parentId]?.windowId === windowId ? g.parentId : null;
    const list = childrenOf.get(p) ?? [];
    list.push(g);
    childrenOf.set(p, list);
  }
  const tabsOf = new Map<GroupId | null, TabInfo[]>();
  for (const t of winTabs) {
    let gid = groupOf(state, t.id) ?? null;
    if (gid && state.groups[gid]?.windowId !== windowId) gid = null;
    const list = tabsOf.get(gid) ?? [];
    list.push(t);
    tabsOf.set(gid, list);
  }

  const build = (parent: GroupId | null): { nodes: Node[]; first: number; count: number } => {
    const items: { node: Node; first: number; order: number }[] = [];
    let count = 0;
    for (const t of tabsOf.get(parent) ?? []) {
      items.push({ node: { kind: "tab", tab: t, title: displayTitle(state, t) }, first: t.index, order: 0 });
      count++;
    }
    for (const g of childrenOf.get(parent) ?? []) {
      const sub = build(g.id);
      count += sub.count;
      items.push({
        node: { kind: "group", group: g, children: sub.nodes, tabCount: sub.count },
        first: sub.first,
        order: g.order,
      });
    }
    items.sort((a, b) => a.first - b.first || a.order - b.order);
    const first = items.length ? Math.min(...items.map((i) => i.first)) : Infinity;
    return { nodes: items.map((i) => i.node), first, count };
  };
  return build(null).nodes;
}

/** Keep only tabs whose title or URL contains the query, and the groups that hold them. */
export function filterTree(nodes: Node[], query: string): Node[] {
  const q = query.trim().toLowerCase();
  if (!q) return nodes;
  const out: Node[] = [];
  for (const n of nodes) {
    if (n.kind === "tab") {
      if (n.title.toLowerCase().includes(q) || n.tab.url.toLowerCase().includes(q)) out.push(n);
    } else {
      const nameHit = n.group.name.toLowerCase().includes(q);
      const children = nameHit ? n.children : filterTree(n.children, q);
      if (nameHit || children.length) {
        out.push({ ...n, group: { ...n.group, collapsed: false }, children });
      }
    }
  }
  return out;
}

// ---------------------------------------------------------------- saved groups

/** Tabs directly in a group, in window order. */
function directTabs(state: State, id: GroupId, tabs: TabInfo[]): TabInfo[] {
  return tabs.filter((t) => groupOf(state, t.id) === id).sort((a, b) => a.index - b.index);
}

export function snapshotGroup(state: State, id: GroupId, tabs: TabInfo[]): SavedNode {
  const g = state.groups[id];
  if (!g) throw new Error(`no group ${id}`);
  return {
    name: g.name,
    color: g.color,
    tabs: directTabs(state, id, tabs).map((t) => {
      const st: SavedTab = { url: t.url, title: t.title };
      const custom = state.tabs[key(t.id)]?.customTitle;
      if (custom) st.customTitle = custom;
      return st;
    }),
    children: Object.values(state.groups)
      .filter((c) => c.parentId === id)
      .sort((a, b) => a.order - b.order)
      .map((c) => snapshotGroup(state, c.id, tabs)),
  };
}

export function saveGroup(state: State, id: GroupId, tabs: TabInfo[], savedId: string, now: number): State {
  const s = clone(state);
  s.saved.unshift({ id: savedId, savedAt: now, root: snapshotGroup(state, id, tabs) });
  return s;
}

export function deleteSaved(state: State, savedId: string): State {
  const s = clone(state);
  s.saved = s.saved.filter((x) => x.id !== savedId);
  return s;
}

/** A saved group from another browser (sync): add it, or replace the one with the same id. Newest first. */
export function putSaved(state: State, group: SavedGroup): State {
  const s = clone(state);
  s.saved = [...s.saved.filter((x) => x.id !== group.id), group].sort((a, b) => b.savedAt - a.savedAt);
  return s;
}

export function countSavedTabs(node: SavedNode): number {
  return node.tabs.length + node.children.reduce((n, c) => n + countSavedTabs(c), 0);
}

/** Every tab and group in a saved snapshot, parents before children. */
export interface RestoreStep {
  /** Path of group indexes from the root, e.g. [] for the root group, [0, 2] for a grandchild. */
  path: number[];
  node: SavedNode;
}

export function restoreSteps(root: SavedNode): RestoreStep[] {
  const out: RestoreStep[] = [];
  const walk = (node: SavedNode, path: number[]) => {
    out.push({ path, node });
    node.children.forEach((c, i) => walk(c, [...path, i]));
  };
  walk(root, []);
  return out;
}

export function setCompact(state: State, compact: boolean): State {
  const s = clone(state);
  s.compact = compact;
  return s;
}
