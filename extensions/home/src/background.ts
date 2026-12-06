// Keeps the youtube.com redirect rule in step with the setting on Strata's
// YouTube page (Chromium can reset enabled rulesets when the extension updates).

import { YT_KEY, normalizeYt } from "./yt";

async function sync(): Promise<void> {
  const prefs = normalizeYt((await chrome.storage.local.get(YT_KEY))[YT_KEY]);
  await chrome.declarativeNetRequest.updateEnabledRulesets(
    prefs.replace ? { enableRulesetIds: ["youtube-home"] } : { disableRulesetIds: ["youtube-home"] },
  );
}

chrome.runtime.onInstalled.addListener(() => void sync());
chrome.runtime.onStartup.addListener(() => void sync());
