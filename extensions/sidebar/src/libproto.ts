// Messages between the library's pages (save card, library page, Tidy) and the background worker, which
// makes every change (design/spec/09 section 2).

import type { Meta } from "./library";
import type { Color } from "./model";

export const LIB_OP = "strata.library.op";
/** chrome.storage.session: the save card waiting to be shown in the sidebar. */
export const CARD_KEY = "strata.library.card";
/** chrome.storage.session: where the library page should go when it opens or is switched to. */
export const GOTO_KEY = "strata.library.goto";
/** chrome.storage.session: Ctrl Shift A asks the sidebar to focus its search ({at, windowId}). */
export const FIND_KEY = "strata.finder.focus";
/** chrome.storage.local: stable ids of recently used destination groups, newest first. */
export const RECENT_KEY = "strata.library.recent";
/** chrome.storage.local: library page view ("layers" | "list"). */
export const VIEW_KEY = "strata.library.view";

export type Dest = { folderId: string } | { path: string[]; colors?: (Color | undefined)[] } | { unsorted: true } | { archive: true };

/** Everything needed to put a deleted page or group back exactly: same stable id, place, note, counters. */
export interface Snap {
  sid: string;
  title: string;
  url?: string;
  parentId: string;
  parentSid?: string;
  index: number;
  meta?: Meta;
  children?: Snap[];
}

export interface Place {
  id: string;
  parentId: string;
  index: number;
}

export type LibRequest =
  | { op: "save"; tabId?: number; url?: string; title?: string; capture?: boolean; dest?: Dest; windowId?: number; card?: boolean; place?: CardPlace }
  | { op: "move"; ids: string[]; dest: Dest; index?: number }
  | { op: "place"; places: Place[] }
  | { op: "archive"; ids: string[] }
  | { op: "restore"; ids: string[] }
  | { op: "delete"; ids: string[]; purge?: boolean }
  | { op: "undelete"; snaps: Snap[] }
  | { op: "rename"; id: string; title: string }
  | { op: "meta"; sid: string; patch: { [K in keyof Meta]?: Meta[K] | null } }
  | { op: "folder"; dest: Dest; title?: string; color?: Color };

/** Where a save card shows: the sidebar, or the popup under the toolbar (Ctrl D and the star, with the patch). */
export type CardPlace = "panel" | "popup";

export interface SaveCard {
  at: number;
  place?: CardPlace;
  id: string;
  sid: string;
  title: string;
  url: string;
  /** Group path it is in ([] = Unsorted). */
  path: string[];
  already: boolean;
  /** Other places the same address is saved. */
  others: string[][];
  tabId?: number;
  windowId?: number;
  /** The tab's own group path, offered first as "this tab's group". */
  tabPath?: string[];
  tabColors?: Color[];
}

/** What the sidebar shows: a card, or why nothing could be saved. */
export type CardState = SaveCard | { at: number; error: string; windowId?: number; place?: CardPlace };

export interface LibResponse {
  ok: boolean;
  error?: string;
  card?: SaveCard;
  /** Where moved items were, for Undo. */
  before?: Place[];
  snaps?: Snap[];
  folderId?: string;
  ids?: string[];
}

export async function libOp(req: LibRequest): Promise<LibResponse> {
  const res = await chrome.runtime.sendMessage<{ type: string; req: LibRequest }, LibResponse>({ type: LIB_OP, req });
  return res ?? { ok: false, error: "no answer" };
}

/** Open the library page (or switch to it), optionally at a group or page. */
export async function openLibrary(target?: { id?: string; unsorted?: boolean; tidy?: boolean }, windowId?: number): Promise<void> {
  if (target) await chrome.storage.session.set({ [GOTO_KEY]: { ...target, at: Date.now() } });
  const own = chrome.runtime.getURL("library.html");
  const open = (await chrome.tabs.query({})).find((t) => (t.url ?? t.pendingUrl ?? "").startsWith(own) || (t.url ?? "").startsWith("chrome://bookmarks"));
  if (open?.id !== undefined) {
    await chrome.tabs.update(open.id, { active: true });
    await chrome.windows.update(open.windowId, { focused: true }).catch(() => {});
    return;
  }
  await chrome.tabs.create({ url: own, ...(windowId !== undefined && windowId >= 0 ? { windowId } : {}) });
}
