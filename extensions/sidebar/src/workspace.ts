// Workspaces (design/spec/00, 01, 09): each workspace is a Chromium profile with its own windows, accounts,
// cookies and library. Strata builds list, open and create them through chrome.strata (patch
// workspaces-api.patch); without it the workspace bar stays hidden and sync behaves as before.

import { COLORS, type Color } from "./model";

export interface Workspace {
  /** The profile's folder name on this computer ("Default", "Profile 1"). */
  id: string;
  name: string;
  current: boolean;
}

interface StrataWorkspacesApi {
  getWorkspaces(): Promise<Workspace[]>;
  openWorkspace(id: string): Promise<void>;
  createWorkspace(name: string): Promise<void>;
}

export function workspacesApi(): StrataWorkspacesApi | undefined {
  const s = (chrome as unknown as { strata?: Partial<StrataWorkspacesApi> }).strata;
  return s?.getWorkspaces && s.openWorkspace && s.createWorkspace ? (s as StrataWorkspacesApi) : undefined;
}

export function normalizeWorkspaces(raw: unknown): Workspace[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((w): w is Workspace => !!w && typeof w.id === "string" && typeof w.name === "string")
    .map((w) => ({ id: w.id, name: w.name.trim() || w.id, current: w.current === true }));
}

/**
 * Which library this profile syncs with Soros. Profile folder names differ between computers, so the
 * workspace's name is the link: "Work" on the PC and "Work" on the laptop share a library. Chromium's first
 * profile ("Default") keeps the library synced before workspaces existed (""), so nothing moves for it.
 */
export function syncWorkspaceId(w: Workspace | undefined): string {
  if (!w || w.id === "Default") return "";
  const slug = w.name
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 36);
  return slug ? `w-${slug}` : `w-${w.id.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 36)}`;
}

/** A stable colour per workspace name, the same in every profile and on every computer. */
export function workspaceColor(name: string): Color {
  let h = 0;
  for (const ch of name.toLowerCase()) h = (h * 31 + ch.codePointAt(0)!) >>> 0;
  return COLORS[h % COLORS.length];
}

/** chrome.storage.local: this profile's workspace as last seen ({id, name}), read by sync. */
export const WORKSPACE_KEY = "strata.workspace";
