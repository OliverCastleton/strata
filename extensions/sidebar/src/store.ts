// Persistence for the sidebar model in chrome.storage.local.
// Updates are serialized within one context; the background worker and the
// panel touch different things (cleanup vs. user edits), so cross-context
// races are rare and harmless (the next change re-renders from storage).

import { normalizeState, type State } from "./model";

const KEY = "strata.sidebar.state";

let queue: Promise<unknown> = Promise.resolve();

export async function load(): Promise<State> {
  const got = await chrome.storage.local.get(KEY);
  return normalizeState(got[KEY]);
}

export async function save(state: State): Promise<void> {
  await chrome.storage.local.set({ [KEY]: state });
}

/** Read, apply fn, write back if it changed. Calls are run one at a time. */
export function update(fn: (s: State) => State | Promise<State>): Promise<State> {
  const run = queue.then(async () => {
    const before = await load();
    const after = await fn(before);
    if (after !== before) await save(after);
    return after;
  });
  queue = run.catch(() => undefined);
  return run;
}

export function onChange(cb: () => void): void {
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && KEY in changes) cb();
  });
}

export function newId(): string {
  return crypto.randomUUID().slice(0, 8);
}

/** Convert a chrome tab to the model's TabInfo (skips tabs without an id). */
export function toTabInfo(t: chrome.tabs.Tab): import("./model").TabInfo | null {
  if (t.id === undefined || t.id === chrome.tabs.TAB_ID_NONE) return null;
  return {
    id: t.id,
    windowId: t.windowId,
    index: t.index,
    title: t.title ?? "",
    url: t.url || t.pendingUrl || "",
    favIconUrl: t.favIconUrl,
    active: t.active,
    pinned: t.pinned,
    audible: t.audible,
    muted: t.mutedInfo?.muted,
    discarded: t.discarded,
  };
}

export async function allTabs(): Promise<import("./model").TabInfo[]> {
  const tabs = await chrome.tabs.query({});
  return tabs.map(toTabInfo).filter((t): t is NonNullable<typeof t> => t !== null);
}
