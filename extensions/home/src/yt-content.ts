// Runs on youtube.com. The network rule (rules/youtube-home.json) catches the
// homepage when it is loaded; this catches YouTube's in-page navigation to it
// (the logo, the Home button), which never reaches the network.

import { YT_KEY, isYouTubeHome, normalizeYt } from "./yt";

const page = chrome.runtime.getURL("yt.html");

function home(href: string | null): boolean {
  if (!href) return false;
  try {
    return isYouTubeHome(new URL(href, location.href).href);
  } catch {
    return false;
  }
}

async function start(): Promise<void> {
  const prefs = normalizeYt((await chrome.storage.local.get(YT_KEY))[YT_KEY]);
  if (!prefs.replace) return;
  if (isYouTubeHome(location.href)) return location.replace(page);

  document.addEventListener(
    "click",
    (e) => {
      if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = (e.target as Element | null)?.closest?.("a");
      if (!a || !home(a.getAttribute("href"))) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      location.assign(page);
    },
    true,
  );
  const check = () => isYouTubeHome(location.href) && location.replace(page);
  document.addEventListener("yt-navigate-start", check);
  document.addEventListener("yt-navigate-finish", check);
  addEventListener("popstate", check);
}

void start();
