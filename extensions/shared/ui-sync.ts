// One skin for all of Strata. Each bundled extension keeps the skin/theme
// preference in its own chrome.storage.local, so a change in one is sent to the
// others, and each background asks the others for theirs when it starts. The
// newest change wins (updatedAt); a preference saved before this existed
// counts as older than any stamped one but newer than none at all.

import { HOME_ID, SIDEBAR_ID, SOROS_ID } from "./ids";

export const UI_KEY = "strata.ui";
export const PEERS = [SIDEBAR_ID, HOME_ID, SOROS_ID];

export interface UiMessage {
  type: "strata.ui.set" | "strata.ui.get";
  prefs?: unknown;
}

/** How new a stored preference is: 0 = none stored, 1 = stored before stamps. */
export function stampOf(raw: unknown): number {
  if (raw == null || typeof raw !== "object") return 0;
  const t = (raw as { updatedAt?: unknown }).updatedAt;
  return typeof t === "number" && t > 1 ? t : 1;
}

/** True when `incoming` should replace `local`. */
export function isNewer(incoming: unknown, local: unknown): boolean {
  return incoming != null && typeof incoming === "object" && stampOf(incoming) > stampOf(local);
}

function peers(): string[] {
  return PEERS.filter((id) => id !== chrome.runtime.id);
}

async function send(id: string, msg: UiMessage): Promise<unknown> {
  try {
    return await chrome.runtime.sendMessage(id, msg);
  } catch {
    return undefined; // that extension is missing or disabled
  }
}

async function adopt(incoming: unknown): Promise<boolean> {
  const got = await chrome.storage.local.get(UI_KEY);
  if (!isNewer(incoming, got[UI_KEY])) return false;
  await chrome.storage.local.set({ [UI_KEY]: incoming });
  return true;
}

/** Send this extension's preference to the other Strata extensions. */
export async function broadcastPrefs(raw: unknown): Promise<void> {
  await Promise.all(peers().map((id) => send(id, { type: "strata.ui.set", prefs: raw })));
}

/** Call once from each background: answer peers and catch up with them. */
export function startUiSync(): void {
  chrome.runtime.onMessageExternal.addListener((msg: UiMessage, sender, reply) => {
    if (!sender.id || !PEERS.includes(sender.id) || !msg || typeof msg !== "object") return;
    if (msg.type === "strata.ui.set") {
      void adopt(msg.prefs).then(() => reply(true));
      return true;
    }
    if (msg.type === "strata.ui.get") {
      void chrome.storage.local.get(UI_KEY).then((got) => reply(got[UI_KEY] ?? null));
      return true;
    }
  });
  void (async () => {
    for (const id of peers()) await adopt(await send(id, { type: "strata.ui.get" }));
  })();
}
