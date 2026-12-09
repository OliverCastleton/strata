// Pure helpers for the sidebar tree: keyboard navigation, drop zones, tab order and "close tabs below".
// No chrome.* calls, so all of it is unit tested.

import type { GroupId, Node, State } from "./model";

// ---------------------------------------------------------------- tab order

export type Anchor = { before: number } | { after: number } | null;

/**
 * The window's tab order after moving `moving` (kept in their current relative order) before or after
 * `anchor`, or to the end when anchor is null. Unchanged if the anchor is one of the moving tabs.
 */
export function reorder(order: number[], moving: number[], anchor: Anchor): number[] {
  const set = new Set(moving);
  const anchorId = anchor && ("before" in anchor ? anchor.before : anchor.after);
  if (anchorId !== null && anchorId !== undefined && set.has(anchorId)) return order;
  const moved = order.filter((id) => set.has(id));
  const rest = order.filter((id) => !set.has(id));
  if (!moved.length) return order;
  let at = rest.length;
  if (anchor) {
    const i = rest.indexOf(anchorId as number);
    if (i < 0) return order;
    at = "before" in anchor ? i : i + 1;
  }
  return [...rest.slice(0, at), ...moved, ...rest.slice(at)];
}

/**
 * chrome.tabs.move calls that turn `current` into `desired`, applied in order. Each puts one tab at its
 * final index, left to right, so earlier moves never disturb positions already settled.
 */
export function movePlan(current: number[], desired: number[]): { id: number; index: number }[] {
  const cur = [...current];
  const steps: { id: number; index: number }[] = [];
  for (let k = 0; k < desired.length; k++) {
    if (cur[k] === desired[k]) continue;
    const from = cur.indexOf(desired[k]);
    if (from < 0) continue;
    cur.splice(from, 1);
    cur.splice(k, 0, desired[k]);
    steps.push({ id: desired[k], index: k });
  }
  return steps;
}

/**
 * Like movePlan, but only the `moving` tabs are ever moved (moving any other tab could pull it out of its
 * native group). Each moving tab, in final order, goes right after whatever precedes it in `desired`.
 */
export function blockMovePlan(current: number[], moving: number[], desired: number[]): { id: number; index: number }[] {
  const pending = new Set(moving);
  const cur = [...current];
  const steps: { id: number; index: number }[] = [];
  const order = desired.filter((id) => pending.has(id));
  for (const id of order) {
    const d = desired.indexOf(id);
    let prev: number | undefined;
    for (let k = d - 1; k >= 0; k--) {
      if (!pending.has(desired[k]) || desired[k] === id) {
        prev = desired[k];
        break;
      }
    }
    const from = cur.indexOf(id);
    cur.splice(from, 1);
    const at = prev === undefined ? 0 : cur.indexOf(prev) + 1;
    cur.splice(at, 0, id);
    pending.delete(id);
    if (at !== from) steps.push({ id, index: at });
  }
  return steps;
}

// ---------------------------------------------------------------- the tree as rows

export interface Row {
  /** "t:<tabId>" or "g:<groupId>". */
  key: string;
  kind: "tab" | "group";
  depth: number;
  /** Enclosing groups, outermost first. */
  ancestors: GroupId[];
  /** Groups: open (children shown). */
  open?: boolean;
  /** The active tab shown under a collapsed group. */
  peek?: boolean;
}

export const tabKey = (id: number) => `t:${id}`;
export const groupKey = (id: GroupId) => `g:${id}`;

/** All tab ids under a node, in tree order. */
export function tabsIn(node: Node): number[] {
  if (node.kind === "tab") return [node.tab.id];
  return node.children.flatMap(tabsIn);
}

/** The active tab somewhere under a group, if any. */
export function activeUnder(node: Node): Extract<Node, { kind: "tab" }> | undefined {
  if (node.kind === "tab") return node.tab.active ? node : undefined;
  for (const c of node.children) {
    const hit = activeUnder(c);
    if (hit) return hit;
  }
  return undefined;
}

/**
 * The rows as shown, top to bottom: children of collapsed groups are hidden, except the active tab, which
 * stays visible under its collapsed group's header.
 */
export function visibleRows(nodes: Node[]): Row[] {
  const out: Row[] = [];
  const walk = (list: Node[], ancestors: GroupId[]) => {
    for (const n of list) {
      if (n.kind === "tab") {
        out.push({ key: tabKey(n.tab.id), kind: "tab", depth: ancestors.length, ancestors });
        continue;
      }
      const open = !n.group.collapsed;
      out.push({ key: groupKey(n.group.id), kind: "group", depth: ancestors.length, ancestors, open });
      const inner = [...ancestors, n.group.id];
      if (open) walk(n.children, inner);
      else {
        const act = activeUnder(n);
        if (act) out.push({ key: tabKey(act.tab.id), kind: "tab", depth: inner.length, ancestors: inner, peek: true });
      }
    }
  };
  walk(nodes, []);
  return out;
}

/** Every row, ignoring collapse. */
export function allRows(nodes: Node[]): Row[] {
  const open = (list: Node[]): Node[] =>
    list.map((n) => (n.kind === "group" ? { ...n, group: { ...n.group, collapsed: false }, children: open(n.children) } : n));
  return visibleRows(open(nodes));
}

export function findNode(nodes: Node[], key: string): Node | undefined {
  for (const n of nodes) {
    const k = n.kind === "tab" ? tabKey(n.tab.id) : groupKey(n.group.id);
    if (k === key) return n;
    if (n.kind === "group") {
      const hit = findNode(n.children, key);
      if (hit) return hit;
    }
  }
  return undefined;
}

/** The list a node sits in and its position there. */
export function siblingsOf(nodes: Node[], key: string, parent: GroupId | null = null): { list: Node[]; index: number; parent: GroupId | null } | undefined {
  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i];
    const k = n.kind === "tab" ? tabKey(n.tab.id) : groupKey(n.group.id);
    if (k === key) return { list: nodes, index: i, parent };
    if (n.kind === "group") {
      const hit = siblingsOf(n.children, key, n.group.id);
      if (hit) return hit;
    }
  }
  return undefined;
}

// ---------------------------------------------------------------- keyboard

export type TreeKey = "ArrowUp" | "ArrowDown" | "ArrowLeft" | "ArrowRight" | "Home" | "End";

export type TreeMove = { focus: string } | { toggle: string } | null;

/** Standard tree keys: where focus goes, or which group to open or close. */
export function treeKey(rows: Row[], current: string | undefined, key: TreeKey): TreeMove {
  if (!rows.length) return null;
  const i = rows.findIndex((r) => r.key === current);
  if (i < 0) return { focus: rows[0].key };
  const r = rows[i];
  switch (key) {
    case "ArrowUp":
      return i > 0 ? { focus: rows[i - 1].key } : null;
    case "ArrowDown":
      return i < rows.length - 1 ? { focus: rows[i + 1].key } : null;
    case "Home":
      return { focus: rows[0].key };
    case "End":
      return { focus: rows[rows.length - 1].key };
    case "ArrowRight":
      if (r.kind !== "group") return null;
      if (!r.open) return { toggle: r.key };
      return rows[i + 1] && rows[i + 1].depth > r.depth ? { focus: rows[i + 1].key } : null;
    case "ArrowLeft":
      if (r.kind === "group" && r.open) return { toggle: r.key };
      if (!r.ancestors.length) return null;
      return { focus: groupKey(r.ancestors[r.ancestors.length - 1]) };
  }
}

// ---------------------------------------------------------------- drag and drop

export type Zone = "before" | "into" | "after";

/** Where a drop lands, from how far down the row the pointer is (0 = top, 1 = bottom). */
export function dropZone(kind: "tab" | "group", fraction: number): Zone {
  if (kind === "tab") return fraction < 0.5 ? "before" : "after";
  if (fraction < 0.25) return "before";
  if (fraction > 0.75) return "after";
  return "into";
}

/**
 * Dropping below the last row of a nested group: the depths the item may land at, from the row's own depth
 * down to the depth of whatever comes next. Moving the pointer left picks a shallower one.
 */
export function depthRange(rows: Row[], index: number): { min: number; max: number } {
  const r = rows[index];
  const max = r.depth;
  const next = rows[index + 1];
  const min = next ? Math.min(next.depth, max) : 0;
  return { min, max };
}

/** The group to drop into at a given depth after `row` (null = top level). */
export function containerAt(row: Row, depth: number): GroupId | null {
  return depth <= 0 ? null : row.ancestors[depth - 1] ?? null;
}

/** May group `dragged` be put inside `target`? Not into itself or anything below it. */
export function canNest(state: State, dragged: GroupId, target: GroupId | null): boolean {
  let g = target === null ? undefined : state.groups[target];
  while (g) {
    if (g.id === dragged) return false;
    g = g.parentId ? state.groups[g.parentId] : undefined;
  }
  return true;
}

// ---------------------------------------------------------------- close tabs below

/**
 * Tabs after `tabId` in the same container (its group, or the top level), including tabs of subgroups that
 * come after it. Pinned tabs are never in the tree, so never included.
 */
export function tabsBelow(nodes: Node[], tabId: number): number[] {
  const rows = allRows(nodes);
  const i = rows.findIndex((r) => r.key === tabKey(tabId));
  if (i < 0) return [];
  const container = rows[i].ancestors[rows[i].ancestors.length - 1];
  const out: number[] = [];
  for (const r of rows.slice(i + 1)) {
    if (container !== undefined && !r.ancestors.includes(container)) break;
    if (r.kind === "tab") out.push(Number(r.key.slice(2)));
  }
  return out;
}

/** Groups below `id` that have subgroups of their own, or none: for "Collapse all inside". */
export function subgroupsOf(state: State, id: GroupId): GroupId[] {
  const out: GroupId[] = [];
  const walk = (p: GroupId) => {
    for (const g of Object.values(state.groups)) if (g.parentId === p) {
      out.push(g.id);
      walk(g.id);
    }
  };
  walk(id);
  return out;
}

/** Type-ahead in menus: the next enabled label after `from` starting with `letter`, wrapping. */
export function typeAhead(labels: (string | null)[], from: number, letter: string): number {
  const l = letter.toLowerCase();
  for (let step = 1; step <= labels.length; step++) {
    const i = (from + step + labels.length) % labels.length;
    if (labels[i]?.toLowerCase().startsWith(l)) return i;
  }
  return from;
}

/** Arrow keys in menus: the next item, wrapping, skipping non-items (null). */
export function nextItem(items: (unknown | null)[], from: number, dir: 1 | -1): number {
  const n = items.length;
  for (let step = 1; step <= n; step++) {
    const i = (((from + dir * step) % n) + n) % n;
    if (items[i] !== null) return i;
  }
  return from;
}
