// Strata groups in the address bar (design/spec/03 "Finding", "With a patch"). Strata's omnibox patches put
// the browser's own suggestions under "Open now", "Saved", "History" and "Web" headers; this module answers
// for the "Groups" section. Chromium sends what is typed through chrome.omnibox ("omnibox.directInput",
// enabled by patches/strata/omnibox/extension-suggestions.patch), and "@groups <text>" searches only groups.
// Nothing here touches the network.

import { countUnder, prepare, rankPrepared, type Lib } from "./libview";
import { groupLine, mergeGroups, type FindGroup } from "./finder";
import { pathOf } from "./mirror";
import type { State, TabInfo } from "./model";

/** Rows Chromium shows for the Groups section (its patch caps it at the same number). */
export const OMNIBOX_GROUPS = 2;

export interface OmniboxRow {
  /** What the address bar shows when the row is selected, and what comes back on Enter: the group's path. */
  content: string;
  /** Chromium's XML description: the name as the match, the rest dimmed. */
  description: string;
}

export function escapeXml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" })[c]!);
}

/** Every open tab under a live group, its subgroups included. */
function openUnder(state: State, tabs: TabInfo[], id: string): number {
  let n = 0;
  for (const t of tabs) {
    let g = state.tabs[String(t.id)]?.groupId;
    const seen = new Set<string>();
    while (g && !seen.has(g)) {
      if (g === id) {
        n++;
        break;
      }
      seen.add(g);
      g = state.groups[g]?.parentId ?? undefined;
    }
  }
  return n;
}

/** Live Strata groups and saved library groups, merged by path (the sidebar's finder does the same). */
export function omniboxGroups(state: State, tabs: TabInfo[], lib: Lib): FindGroup[] {
  const live = Object.values(state.groups).map((g) => ({ id: g.id, path: pathOf(state, g.id).split(" / "), color: g.color, open: openUnder(state, tabs, g.id) }));
  const folders = lib.folders
    .filter((f) => !f.archived && !f.isArchive)
    .map((f) => ({ id: f.id, path: [...f.path, f.title], color: f.color, saved: countUnder(lib, f.id).pages }));
  return mergeGroups(live, folders);
}

const pathText = (g: FindGroup) => g.path.join(" / ");

/** Groups matching the text, best first. */
export function rankGroups(text: string, groups: FindGroup[]): FindGroup[] {
  const q = text.trim();
  if (!q) return [];
  return groups
    .map((g) => ({ g, r: rankPrepared(prepare({ title: g.path[g.path.length - 1] ?? "", group: pathText(g) }), q) }))
    .filter((x) => x.r >= 0)
    .sort((a, b) => a.r - b.r || b.g.open - a.g.open || b.g.saved - a.g.saved)
    .map((x) => x.g);
}

export function omniboxRows(text: string, groups: FindGroup[], limit = OMNIBOX_GROUPS): OmniboxRow[] {
  return rankGroups(text, groups)
    .slice(0, limit)
    .map((g) => {
      const name = g.path[g.path.length - 1] ?? "";
      const parent = g.path.slice(0, -1).join(" / ");
      const dim = [parent, groupLine(g)].filter(Boolean).join(" · ");
      return { content: pathText(g), description: `<match>${escapeXml(name)}</match> <dim>${escapeXml(dim)}</dim>` };
    });
}

/** The group Enter means: the exact path that came back, else the best match for typed "@groups" text. */
export function pickGroup(text: string, groups: FindGroup[]): FindGroup | undefined {
  const t = text.trim();
  if (!t) return undefined;
  const exact = groups.find((g) => pathText(g) === t);
  return exact ?? rankGroups(t, groups)[0];
}

// ---------------------------------------------------------------- wiring (background only)

export interface OmniboxDeps {
  load: () => Promise<State>;
  allTabs: () => Promise<TabInfo[]>;
  readLib: () => Promise<Lib>;
  /** Open a saved group's pages into a window as a Strata group. */
  openSaved: (lib: Lib, folderId: string, windowId: number) => Promise<unknown>;
  /** Expand a collapsed live group. */
  expand: (id: string) => Promise<unknown>;
}

async function current(deps: OmniboxDeps) {
  const [state, tabs, lib] = await Promise.all([deps.load(), deps.allTabs(), deps.readLib()]);
  return { state, tabs, lib, groups: omniboxGroups(state, tabs, lib) };
}

/** Enter on a Groups row: switch to the group if it is open, else open the saved pages ("open all"). */
export async function openFromOmnibox(text: string, deps: OmniboxDeps): Promise<boolean> {
  const { state, tabs, lib, groups } = await current(deps);
  const g = pickGroup(text, groups);
  if (!g) return false;
  if (g.liveId) {
    const under = tabs.filter((t) => {
      let id = state.tabs[String(t.id)]?.groupId;
      const seen = new Set<string>();
      while (id && !seen.has(id)) {
        if (id === g.liveId) return true;
        seen.add(id);
        id = state.groups[id]?.parentId ?? undefined;
      }
      return false;
    });
    const first = under.sort((a, b) => a.windowId - b.windowId || a.index - b.index)[0];
    if (first) {
      await chrome.tabs.update(first.id, { active: true });
      await chrome.windows.update(first.windowId, { focused: true }).catch(() => {});
      if (state.groups[g.liveId]?.collapsed) await deps.expand(g.liveId);
      return true;
    }
  }
  if (g.folderId) {
    const win = await chrome.windows.getLastFocused().catch(() => undefined);
    if (win?.id === undefined) return false;
    await deps.openSaved(lib, g.folderId, win.id);
    return true;
  }
  return false;
}

export function startOmnibox(deps: OmniboxDeps): void {
  const api = chrome.omnibox;
  if (!api?.onInputChanged) return;
  let latest = 0;
  api.onInputChanged.addListener((text, suggest) => {
    const ticket = ++latest;
    void current(deps)
      .then(({ groups }) => (ticket === latest ? omniboxRows(text, groups) : []))
      .catch(() => [] as OmniboxRow[])
      // Always answer, even with nothing, so the address bar doesn't wait for us.
      .then((rows) => suggest(rows));
  });
  api.onInputEntered.addListener((text) => {
    void openFromOmnibox(text, deps).catch(() => false);
  });
}

