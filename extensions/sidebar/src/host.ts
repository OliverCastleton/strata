// Where the sidebar page is shown (design/spec/11-hosted-sidebar.md). Strata's host-sidebar patch loads
// panel.html inside the browser's vertical tab strip as panel.html?host=strip&window=<id>. Without those
// parameters the page is in Chromium's side panel, as on releases without the patch.

export interface HostParams {
  /** Shown in the browser's tab strip column instead of the side panel. */
  hosted: boolean;
  /** The window the browser gave the page, when it did. */
  windowId?: number;
}

export function hostParams(search: string): HostParams {
  const q = new URLSearchParams(search);
  const raw = q.get("window");
  const id = raw !== null && /^\d+$/.test(raw) ? Number(raw) : undefined;
  return { hosted: q.get("host") === "strip", ...(id !== undefined && Number.isSafeInteger(id) ? { windowId: id } : {}) };
}
