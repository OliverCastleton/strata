// Keeps the Omarchy skin's colours current (sidebar background only). Asks the native host from Strata's
// Arch package for the current Omarchy theme when Strata starts, when a window gains focus (picking a theme
// in Omarchy's menu and coming back is enough), and every 5 minutes. New colours go into the shared skin
// preference, which every Strata extension already follows. The first time Omarchy is found, the skin
// switches to Omarchy; after that the choice stays yours. Elsewhere (Windows, no host) nothing happens.

import { loadPrefs, savePrefs, type UiPrefs } from "../../shared/ui";
import { OMARCHY_HOST, paletteFromHost, samePalette, type OmarchyPalette } from "../../shared/omarchy";

export const OMARCHY_SEEN_KEY = "strata.omarchy.seen";
const ALARM = "omarchy";

/** The preference to save after the host answered, or null when nothing changes. */
export function nextPrefs(now: UiPrefs, palette: OmarchyPalette, seen: boolean): UiPrefs | null {
  const skin = seen ? now.skin : "omarchy";
  if (skin === now.skin && samePalette(now.palette, palette)) return null;
  return { ...now, skin, palette };
}

async function ask(): Promise<OmarchyPalette | undefined> {
  if (/Win|Mac/i.test(navigator.userAgent) || !chrome.runtime.sendNativeMessage) return undefined;
  try {
    return paletteFromHost(await chrome.runtime.sendNativeMessage(OMARCHY_HOST, { get: "theme" }));
  } catch {
    return undefined; // no host installed, or not Omarchy
  }
}

let running: Promise<void> | null = null;

export function refreshOmarchy(): Promise<void> {
  running ??= (async () => {
    const palette = await ask();
    if (!palette) return;
    const seen = (await chrome.storage.local.get(OMARCHY_SEEN_KEY))[OMARCHY_SEEN_KEY] === true;
    const next = nextPrefs(await loadPrefs(), palette, seen);
    if (!seen) await chrome.storage.local.set({ [OMARCHY_SEEN_KEY]: true });
    if (next) await savePrefs(next);
  })().finally(() => {
    running = null;
  });
  return running;
}

export function startOmarchy(): void {
  if (/Win|Mac/i.test(navigator.userAgent)) return;
  void refreshOmarchy();
  chrome.alarms.create(ALARM, { periodInMinutes: 5 });
  chrome.alarms.onAlarm.addListener((a) => {
    if (a.name === ALARM) void refreshOmarchy();
  });
  let last = 0;
  chrome.windows.onFocusChanged.addListener((id) => {
    if (id === chrome.windows.WINDOW_ID_NONE || Date.now() - last < 3000) return;
    last = Date.now();
    void refreshOmarchy();
  });
}
