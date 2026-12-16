// The sidebar hosted in the browser's tab strip column (design/spec/11-hosted-sidebar.md, steps 2 and 3).
// Strata's sidebar-api patch adds chrome.strata.getSidebarState / setSidebarCollapsed; without it every
// helper here reports "not available" and the sidebar keeps working as a side panel.

export interface SidebarState {
  /** The window shows the vertical tab strip, where the sidebar is hosted. */
  hosted: boolean;
  /** Collapsed to the rail (it may still be open over the page on hover). */
  collapsed: boolean;
  /** Width when expanded, in pixels. */
  width: number;
}

export interface StrataSidebarApi {
  getSidebarState(windowId: number): Promise<SidebarState>;
  setSidebarCollapsed(windowId: number, collapsed: boolean): Promise<void>;
}

export function sidebarApi(): StrataSidebarApi | undefined {
  const s = (chrome as unknown as { strata?: Partial<StrataSidebarApi> }).strata;
  return s?.getSidebarState && s.setSidebarCollapsed ? (s as StrataSidebarApi) : undefined;
}

/**
 * Give this page the keyboard (chrome.strata.focusSidebar, sidebar-api patch). Focusing an element from
 * script moves only the caret: typed keys keep going to the window's focused view until the page itself is
 * focused. False without the API.
 */
export async function takeKeyboard(): Promise<boolean> {
  const focus = (chrome as unknown as { strata?: { focusSidebar?: () => Promise<void> } }).strata?.focusSidebar;
  if (!focus) return false;
  try {
    await focus();
    return true;
  } catch {
    return false;
  }
}

/** Chromium's collapsed column is 56 px and the narrowest expanded one 126 px. */
export const RAIL_MAX_WIDTH = 100;

/** Whether a hosted page this wide shows the icon rail rather than the full tree. */
export function showsRail(width: number): boolean {
  return width > 0 && width < RAIL_MAX_WIDTH;
}

/** Below this window width the sidebar collapses by itself (spec 01, "auto-collapse below a 900 px window"). */
export const NARROW_WINDOW = 900;

export interface AutoState {
  /** The window was narrow last time it was seen. */
  narrow: boolean;
  /** Strata collapsed it because the window became narrow, so it may expand it again. */
  auto: boolean;
}

export type AutoAction = "collapse" | "expand" | null;

/**
 * What to do when a window's width changes. Acts only when the width crosses NARROW_WINDOW, so it never fights
 * the user: a sidebar they expand in a narrow window stays expanded, and one they collapsed is never expanded.
 */
export function autoCollapse(prev: AutoState | undefined, windowWidth: number, collapsed: boolean): { next: AutoState; action: AutoAction } {
  const was = prev ?? { narrow: false, auto: false };
  const narrow = windowWidth > 0 && windowWidth < NARROW_WINDOW;
  if (narrow && !was.narrow) {
    return collapsed ? { next: { narrow, auto: false }, action: null } : { next: { narrow, auto: true }, action: "collapse" };
  }
  if (!narrow && was.narrow) {
    return collapsed && was.auto ? { next: { narrow, auto: false }, action: "expand" } : { next: { narrow, auto: false }, action: null };
  }
  // No crossing: forget the automatic collapse once the user has expanded the sidebar themselves.
  return { next: { narrow, auto: was.auto && collapsed }, action: null };
}
