// Strata Home's service worker:
// - keeps the youtube.com redirect rule and background play in step with the
//   settings on Strata's YouTube page;
// - runs the listen bar's queue in a real YouTube tab (see player.ts).

import { YT_KEY, normalizeYt } from "./yt";
import { NOW_KEY, QUEUE_KEY, follow, step, watchUrl, type NowPlaying, type Queue, type ToBackground, type ToPlayer } from "./player";
import { startUiSync } from "../../shared/ui-sync";

startUiSync();

// ---------------------------------------------------------------- settings

async function sync(): Promise<void> {
  const prefs = normalizeYt((await chrome.storage.local.get(YT_KEY))[YT_KEY]);
  await chrome.declarativeNetRequest.updateEnabledRulesets(
    prefs.replace ? { enableRulesetIds: ["youtube-home"] } : { disableRulesetIds: ["youtube-home"] },
  );
  // Background play: a page-world script that keeps YouTube from noticing the tab is hidden.
  const have = await chrome.scripting.getRegisteredContentScripts({ ids: ["yt-bg"] });
  if (prefs.background && !have.length) {
    await chrome.scripting.registerContentScripts([
      { id: "yt-bg", js: ["yt-bg.js"], matches: ["https://www.youtube.com/*", "https://m.youtube.com/*"], runAt: "document_start", world: "MAIN", allFrames: false },
    ]);
  } else if (!prefs.background && have.length) {
    await chrome.scripting.unregisterContentScripts({ ids: ["yt-bg"] });
  }
}

chrome.runtime.onInstalled.addListener(() => void sync());
chrome.runtime.onStartup.addListener(() => void sync());
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && changes[YT_KEY]) void sync();
});

// ---------------------------------------------------------------- listen queue

let returnTo: number | undefined; // the tab to go back to once playback has started

async function getQueue(): Promise<Queue | null> {
  return ((await chrome.storage.session.get(QUEUE_KEY))[QUEUE_KEY] as Queue | undefined) ?? null;
}
async function setQueue(q: Queue | null): Promise<void> {
  await chrome.storage.session.set({ [QUEUE_KEY]: q });
}
async function setNow(n: NowPlaying | null): Promise<void> {
  await chrome.storage.session.set({ [NOW_KEY]: n });
}

async function tabAlive(id?: number): Promise<boolean> {
  if (id === undefined) return false;
  try {
    await chrome.tabs.get(id);
    return true;
  } catch {
    return false;
  }
}

async function go(q: Queue, opener?: chrome.tabs.Tab): Promise<void> {
  if (await tabAlive(q.tabId)) {
    await chrome.tabs.update(q.tabId!, { url: watchUrl(q) });
  } else {
    // Chromium won't start media in a tab that has never been shown, so the
    // player tab opens in front and we switch back once it's playing.
    const tab = await chrome.tabs.create({ url: watchUrl(q), active: true, windowId: opener?.windowId, index: opener ? opener.index + 1 : undefined });
    q = { ...q, tabId: tab.id };
    returnTo = opener?.id;
    if (returnTo !== undefined) setTimeout(() => back(), 8000);
  }
  await setQueue(q);
  const it = q.items[q.index];
  await setNow({ videoId: it.id, title: it.title, channel: it.channel, current: 0, duration: 0, paused: false, index: q.index, total: q.items.length });
}

function back(): void {
  if (returnTo === undefined) return;
  const id = returnTo;
  returnTo = undefined;
  chrome.tabs.update(id, { active: true }).catch(() => {});
}

async function tell(q: Queue, msg: ToPlayer): Promise<void> {
  if (q.tabId !== undefined) await chrome.tabs.sendMessage(q.tabId, msg).catch(() => {});
}

async function handle(msg: ToBackground | { type: "whoami" }, sender: chrome.runtime.MessageSender): Promise<unknown> {
  const q = await getQueue();
  const fromPlayer = q?.tabId !== undefined && sender.tab?.id === q.tabId;
  switch (msg.type) {
    case "whoami":
      return fromPlayer;
    case "listen": {
      if (!msg.items.length) return;
      await go({ items: msg.items, index: Math.max(0, Math.min(msg.index, msg.items.length - 1)), list: msg.list, tabId: q?.tabId }, sender.tab);
      return;
    }
    case "control": {
      if (!q) return;
      if (msg.action === "toggle" || msg.action === "seek") return tell(q, { type: "player", action: msg.action, value: msg.value });
      const by = msg.action === "next" ? 1 : -1;
      if (q.list) return tell(q, { type: "player", action: msg.action }); // YouTube moves through its own playlist
      const n = step(q, by);
      if (n) await go(n);
      return;
    }
    case "show": {
      if (!q?.tabId || !(await tabAlive(q.tabId))) return;
      const tab = await chrome.tabs.update(q.tabId, { active: true });
      if (tab?.windowId !== undefined) await chrome.windows.update(tab.windowId, { focused: true });
      return;
    }
    case "stop": {
      if (q?.tabId !== undefined) await chrome.tabs.remove(q.tabId).catch(() => {});
      await setQueue(null);
      await setNow(null);
      return;
    }
    case "status": {
      if (!q || !fromPlayer) return;
      const f = q.list ? follow(q, msg.now.videoId) : q;
      if (f !== q) await setQueue(f);
      await setNow({ ...msg.now, index: f.index, total: f.items.length });
      if (!msg.now.paused && msg.now.current > 0.5) back();
      return;
    }
    case "ended": {
      if (!q || !fromPlayer || q.list) return;
      if (q.items[q.index]?.id !== msg.videoId) return;
      const n = step(q, 1);
      if (n) await go(n);
      return;
    }
  }
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  handle(msg, sender).then(sendResponse, () => sendResponse(undefined));
  return true;
});

chrome.tabs.onRemoved.addListener(async (tabId) => {
  const q = await getQueue();
  if (q?.tabId === tabId) {
    await setQueue(null);
    await setNow(null);
  }
});
