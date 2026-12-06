// Runs on youtube.com.
// 1. The network rule (rules/youtube-home.json) catches the homepage when it is
//    loaded; this catches YouTube's in-page navigation to it (logo, Home).
// 2. Distraction-free switches (unhook.ts): marks <html> for static/unhook.css,
//    opens Shorts in the normal player and keeps autoplay off.
// 3. In the listen bar's player tab, it reports what's playing and obeys
//    play/pause/next/previous/seek from Strata's YouTube page.

import { YT_KEY, isYouTubeHome, normalizeYt } from "./yt";
import type { NowPlaying, ToBackground, ToPlayer } from "./player";
import { UNHOOK_KEY, hideTokens, normalizeUnhook, shortsRedirect, type Unhook } from "./unhook";

const page = chrome.runtime.getURL("yt.html");

function home(href: string | null): boolean {
  if (!href) return false;
  try {
    return isYouTubeHome(new URL(href, location.href).href);
  } catch {
    return false;
  }
}

async function redirect(): Promise<void> {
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

// ---------------------------------------------------------------- player tab

const send = (m: ToBackground | { type: "whoami" }) => chrome.runtime.sendMessage(m).catch(() => undefined);
const video = () => document.querySelector<HTMLVideoElement>("#movie_player video, video.html5-main-video, video");
const videoId = () => new URLSearchParams(location.search).get("v") ?? "";
const click = (sel: string) => document.querySelector<HTMLElement>(sel)?.click();
let isPlayer = false;
let hooked: HTMLVideoElement | null = null;

function status(): void {
  const v = video();
  if (!isPlayer || !v || location.pathname !== "/watch") return;
  if (hooked !== v) {
    hooked = v;
    v.addEventListener("ended", () => void send({ type: "ended", videoId: videoId() }));
  }
  const now: Omit<NowPlaying, "index" | "total"> = {
    videoId: videoId(),
    title: (document.querySelector("ytd-watch-metadata h1")?.textContent || document.title.replace(/ - YouTube$/, "")).trim(),
    channel: (document.querySelector("ytd-watch-metadata ytd-channel-name a, #owner ytd-channel-name a")?.textContent ?? "").trim(),
    current: v.currentTime,
    duration: isFinite(v.duration) ? v.duration : 0,
    paused: v.paused,
  };
  void send({ type: "status", now });
}

async function player(): Promise<void> {
  isPlayer = (await send({ type: "whoami" })) === true;
  document.addEventListener("yt-navigate-finish", async () => {
    isPlayer = (await send({ type: "whoami" })) === true;
  });
  setInterval(status, 1000);
  chrome.runtime.onMessage.addListener((m: ToPlayer) => {
    if (m?.type !== "player") return;
    const v = video();
    if (m.action === "toggle" && v) void (v.paused ? v.play() : v.pause());
    else if (m.action === "seek" && v && typeof m.value === "number") v.currentTime = m.value;
    else if (m.action === "next") click(".ytp-next-button");
    else if (m.action === "prev") click(".ytp-prev-button");
    setTimeout(status, 150);
  });
}

// ---------------------------------------------------------------- distraction-free

let unhook: Unhook = normalizeUnhook(undefined);

function applyUnhook(): void {
  const tokens = hideTokens(unhook);
  if (tokens) document.documentElement.dataset.strataHide = tokens;
  else delete document.documentElement.dataset.strataHide;
  const to = shortsRedirect(location.href, unhook);
  if (to) location.replace(to);
}

function autoplayOff(): void {
  if (!unhook.on || !unhook.hide.autoplay) return;
  const t = document.querySelector<HTMLElement>('.ytp-autonav-toggle-button[aria-checked="true"]');
  if (t) t.click();
}

async function distractionFree(): Promise<void> {
  unhook = normalizeUnhook((await chrome.storage.local.get(UNHOOK_KEY))[UNHOOK_KEY]);
  applyUnhook();
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && changes[UNHOOK_KEY]) {
      unhook = normalizeUnhook(changes[UNHOOK_KEY].newValue);
      applyUnhook();
      autoplayOff();
    }
  });
  document.addEventListener("yt-navigate-finish", applyUnhook);
  // A click on a Shorts link goes straight to the normal player.
  document.addEventListener(
    "click",
    (e) => {
      if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = (e.target as Element | null)?.closest?.("a");
      const to = a && shortsRedirect(new URL(a.getAttribute("href") ?? "", location.href).href, unhook);
      if (!to) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      location.assign(to);
    },
    true,
  );
  setInterval(autoplayOff, 2000);
}

void redirect();
void distractionFree();
void player();
