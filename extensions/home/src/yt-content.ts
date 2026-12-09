// Runs on youtube.com.
// 1. The network rule (rules/youtube-home.json) catches the homepage when it is
//    loaded; this catches YouTube's in-page navigation to it (logo, Home).
// 2. Distraction-free YouTube (unhook.ts): marks <html> for static/unhook.css,
//    keeps autoplay off and opens Shorts in the normal player. Suggested videos
//    stay hidden; YouTube's own homepage offers "Show suggestions for 1 hour".
// 3. youtube.com in the Strata skin (yt-skin.ts, static/yt-skin.css).
// 4. In the listen bar's player tab, it reports what's playing and obeys
//    play/pause/next/previous/seek from Strata's YouTube page.

import { YT_KEY, isYouTubeHome, normalizeYt } from "./yt";
import { startYtSkin } from "./yt-skin";
import type { NowPlaying, ToBackground, ToPlayer } from "./player";
import { SHOW_FOR_MIN, UNHOOK_KEY, hideTokens, normalizeUnhook, shortsRedirect, showSuggestions, suggestionsShown, untilText, type Unhook } from "./unhook";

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
const hidingSuggestions = () => !suggestionsShown(unhook, Date.now());

function applyUnhook(): void {
  const tokens = hideTokens(unhook, Date.now());
  if (document.documentElement.dataset.strataHide !== tokens) document.documentElement.dataset.strataHide = tokens;
  const to = shortsRedirect(location.href, unhook);
  if (to) location.replace(to);
  suggestBar();
}

function autoplayOff(): void {
  if (!hidingSuggestions()) return;
  const t = document.querySelector<HTMLElement>('.ytp-autonav-toggle-button[aria-checked="true"]');
  if (t) t.click();
}

const saveUnhook = (u: Unhook) => chrome.storage.local.set({ [UNHOOK_KEY]: u });

/** On YouTube's own homepage: say why the feed is empty, and offer it for a while. */
function suggestBar(): void {
  const onHome = location.pathname === "/" || location.pathname === "";
  let bar = document.getElementById("strata-suggest");
  if (!onHome && !(bar && !hidingSuggestions())) {
    bar?.remove();
    return;
  }
  if (!document.body) return;
  const key = `${hidingSuggestions()}|${unhook.suggestionsUntil}`;
  if (bar && bar.dataset.key === key) return;
  if (!bar) {
    bar = document.createElement("div");
    bar.id = "strata-suggest";
    document.body.append(bar);
  }
  const btn = (label: string, quiet: boolean, fn: () => void) => {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = label;
    if (quiet) b.className = "is-quiet";
    b.addEventListener("click", fn);
    return b;
  };
  bar.dataset.key = key;
  const text = document.createElement("span");
  if (hidingSuggestions()) {
    bar.className = "";
    text.innerHTML = "<b>Suggested videos are hidden.</b> Search, or open your subscriptions.";
    bar.replaceChildren(
      text,
      ...SHOW_FOR_MIN.slice()
        .reverse()
        .map((m, i) => btn(m === 60 ? "Show suggestions for 1 hour" : `${m} min`, i > 0, () => void saveUnhook(showSuggestions(unhook, m, Date.now())))),
    );
  } else {
    bar.className = "is-on";
    text.textContent = `Suggestions on until ${untilText(unhook.suggestionsUntil)}`;
    bar.replaceChildren(text, btn("Hide now", false, () => void saveUnhook(showSuggestions(unhook, 0, Date.now()))));
  }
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
  document.addEventListener("DOMContentLoaded", applyUnhook);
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
  // Keeps autoplay off, and hides suggestions again when their time is up.
  setInterval(() => {
    applyUnhook();
    autoplayOff();
  }, 2000);
}

startYtSkin();
void redirect();
void distractionFree();
void player();
