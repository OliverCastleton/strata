// Mirror Strata's nested groups into Chromium's own tab groups, so the native tab strip (vertical or
// horizontal) shows the same groups as the sidebar. Pure planning only; background.ts does the calls.
//
// Chromium groups are one level deep, so each Strata group becomes one native group holding the tabs
// directly in it, titled with its path ("Thesis / Sources") and given the same colour (both use the
// same nine colour names). Changes made in the native strip come back:
//   - a tab dragged into or out of a mirrored group joins or leaves that Strata group,
//   - a group made in the native strip becomes a Strata group,
//   - renaming or recolouring a mirrored group renames or recolours the Strata group.

import { COLORS, type Color, type GroupId, type State } from "./model";

export const MIRROR_KEY = "strata.sidebar.mirror";        // setting: { on: boolean }, default on
export const MIRROR_MAP_KEY = "strata.sidebar.mirror.map"; // session: Strata group id -> native group id

/** Message from the panel: it is about to move tabs, ignore native group changes for `ms`. */
export const QUIET = "strata.sidebar.quiet";

export const NONE = -1; // chrome.tabGroups.TAB_GROUP_ID_NONE

export interface NTab {
  id: number;
  windowId: number;
  pinned?: boolean;
  /** Native group id, NONE when ungrouped. */
  groupId: number;
}

export interface NGroup {
  id: number;
  windowId: number;
  title?: string;
  color: string;
}

export type MirrorMap = Record<GroupId, number>;

export function normalizeMirror(raw: unknown): { on: boolean } {
  return { on: (raw as { on?: unknown } | undefined)?.on !== false };
}

export function pathOf(state: State, id: GroupId): string {
  const parts: string[] = [];
  let g: State["groups"][string] | undefined = state.groups[id];
  const seen = new Set<GroupId>();
  while (g && !seen.has(g.id)) {
    seen.add(g.id);
    parts.unshift(g.name);
    g = g.parentId ? state.groups[g.parentId] : undefined;
  }
  return parts.join(" / ");
}

const asColor = (c: string): Color => ((COLORS as readonly string[]).includes(c) ? (c as Color) : "grey");

export interface Adopt {
  /** Links kept or made: Strata group -> native group. */
  map: MirrorMap;
  /** Native groups that match no Strata group: create these (then assign their tabs). */
  imports: { nativeId: number; windowId: number; name: string; color: Color; tabIds: number[] }[];
}

/**
 * Step 1: match native groups to Strata groups. Links to native groups that are gone, or in another window,
 * are dropped. An unlinked native group whose title is a Strata group's path in the same window is linked
 * to it (after a restart native ids change); any other is imported.
 */
export function adopt(state: State, groups: NGroup[], tabs: NTab[], map: MirrorMap): Adopt {
  const byId = new Map(groups.map((g) => [g.id, g]));
  const next: MirrorMap = {};
  for (const [sid, nid] of Object.entries(map)) {
    const n = byId.get(nid);
    if (n && state.groups[sid] && state.groups[sid].windowId === n.windowId) next[sid] = nid;
  }
  const linked = new Set(Object.values(next));
  const imports: Adopt["imports"] = [];
  for (const n of groups) {
    if (linked.has(n.id)) continue;
    const match = Object.values(state.groups).find(
      (g) => g.windowId === n.windowId && next[g.id] === undefined && pathOf(state, g.id) === (n.title ?? ""),
    );
    if (match) {
      next[match.id] = n.id;
      linked.add(n.id);
      continue;
    }
    imports.push({
      nativeId: n.id,
      windowId: n.windowId,
      name: n.title?.trim() || "Group",
      color: asColor(n.color),
      tabIds: tabs.filter((t) => t.groupId === n.id).map((t) => t.id),
    });
  }
  return { map: next, imports };
}

export interface Plan {
  /** Put these tabs in a native group: the linked one, or a new one when nativeId is undefined. */
  group: { strataId: GroupId; nativeId?: number; windowId: number; tabIds: number[] }[];
  /** Set title and colour where they differ. */
  update: { nativeId: number; title: string; color: Color }[];
  /** Take these tabs out of their (mirrored) native group: they're in no Strata group. */
  ungroup: number[];
}

/** Step 2: what to change in the native groups so they match Strata. */
export function plan(state: State, groups: NGroup[], tabs: NTab[], map: MirrorMap): Plan {
  const byId = new Map(groups.map((g) => [g.id, g]));
  const ours = new Set(Object.values(map));
  const out: Plan = { group: [], update: [], ungroup: [] };
  const want = new Map<GroupId, number[]>();
  for (const t of tabs) {
    if (t.pinned) continue;
    const sid = state.tabs[String(t.id)]?.groupId;
    const g = sid ? state.groups[sid] : undefined;
    if (g && g.windowId === t.windowId) {
      const nid = map[g.id];
      if (nid === undefined || t.groupId !== nid) want.set(g.id, [...(want.get(g.id) ?? []), t.id]);
    } else if (t.groupId !== NONE && ours.has(t.groupId)) {
      out.ungroup.push(t.id);
    }
  }
  for (const [sid, tabIds] of want) {
    out.group.push({ strataId: sid, nativeId: map[sid], windowId: state.groups[sid].windowId, tabIds });
  }
  for (const [sid, nid] of Object.entries(map)) {
    const n = byId.get(nid);
    const g = state.groups[sid];
    if (!n || !g) continue;
    const title = pathOf(state, sid);
    if (n.title !== title || n.color !== g.color) out.update.push({ nativeId: nid, title, color: g.color });
  }
  return out;
}

export const isEmptyPlan = (p: Plan) => !p.group.length && !p.update.length && !p.ungroup.length;

/**
 * A tab's native group changed. If that disagrees with Strata, the person did it in the native strip:
 * return the Strata group the tab should now be in (null = none), or undefined to leave it.
 */
export function tabMovedNatively(state: State, map: MirrorMap, tab: NTab): GroupId | null | undefined {
  const current = state.tabs[String(tab.id)]?.groupId ?? null;
  if (tab.groupId === NONE) {
    // Out of a native group: only matters if Strata still has it in a group.
    return current !== null && map[current] !== undefined ? null : undefined;
  }
  const sid = Object.keys(map).find((k) => map[k] === tab.groupId);
  if (sid === undefined) return undefined; // a native group we don't know yet: adopt() imports it
  return sid === current ? undefined : sid;
}

/**
 * A mirrored native group was renamed or recoloured in the native strip. The title holds the path; the
 * last part is the name. Returns the change to make, or undefined if it already matches.
 */
export function groupEditedNatively(state: State, map: MirrorMap, n: NGroup): { id: GroupId; name?: string; color?: Color } | undefined {
  const sid = Object.keys(map).find((k) => map[k] === n.id);
  const g = sid ? state.groups[sid] : undefined;
  if (!g || !sid) return undefined;
  const out: { id: GroupId; name?: string; color?: Color } = { id: sid };
  const title = (n.title ?? "").trim();
  if (title && title !== pathOf(state, sid)) {
    const name = title.split(" / ").pop()!.trim();
    if (name && name !== g.name) out.name = name;
  }
  const color = asColor(n.color);
  if (color !== g.color) out.color = color;
  return out.name || out.color ? out : undefined;
}
