// Opening saved things (design/spec/03): a page that already has a tab switches to it; "Open all" makes a
// live group with the same name, colour and subgroups. Opening never removes anything from the library.

import { restoreSteps, type GroupId, type SavedNode } from "./model";
import { MUTATE, type MutateMessage, type Op } from "./ops";
import { newId } from "./store";
import { normalizeUrl } from "./library";

async function mutate(...ops: Op[]): Promise<void> {
  if (!ops.length) return;
  const res = await chrome.runtime.sendMessage<MutateMessage, { ok: boolean; error?: string }>({ type: MUTATE, ops });
  if (!res?.ok) throw new Error(res?.error ?? "update failed");
}

/** Switch to a tab already showing this address, or open it. */
export async function openUrl(url: string, opts: { background?: boolean; windowId?: number } = {}): Promise<void> {
  const key = normalizeUrl(url);
  const open = (await chrome.tabs.query({})).find((t) => normalizeUrl(t.url || t.pendingUrl || "") === key);
  if (open?.id !== undefined) {
    if (opts.background) return;
    await chrome.tabs.update(open.id, { active: true });
    await chrome.windows.update(open.windowId, { focused: true }).catch(() => {});
    return;
  }
  await chrome.tabs.create({ url, active: !opts.background, ...(opts.windowId !== undefined && opts.windowId >= 0 ? { windowId: opts.windowId } : {}) });
}

/** Open a group tree as a live group in a window. Returns the new top group's id. */
export async function openGroup(root: SavedNode, windowId: number, opts: { activate?: boolean } = {}): Promise<GroupId | undefined> {
  const steps = restoreSteps(root);
  if (!steps.length) return undefined;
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
      { id: groupIds.get(k)!, name: step.node.name, color: step.node.color, windowId, parentId: step.path.length ? groupIds.get(parentKey)! : null },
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
  if (first !== undefined && opts.activate !== false) {
    await chrome.tabs.update(first, { active: true });
    await chrome.windows.update(windowId, { focused: true }).catch(() => {});
  }
  return groupIds.get("");
}
