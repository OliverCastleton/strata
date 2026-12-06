// Strata's own YouTube homepage: the newest videos from the channels you follow,
// read from YouTube's public feeds. youtube.com's homepage redirects here
// (rules/youtube-home.json + yt-content.ts); turn that off in the gear menu.

import {
  CACHE_KEY,
  YT_KEY,
  addChannels,
  ago,
  channelFromPage,
  feedUrl,
  latest,
  normalizeYt,
  parseChannelInput,
  parseFeed,
  parseTakeoutCsv,
  pool,
  searchUrl,
  stale,
  views,
  type Channel,
  type FeedCache,
  type Video,
  type YtPrefs,
} from "./yt";
import { SKINS, SKIN_LABELS, THEMES, THEME_LABELS, applyKit, h, icon, layersMark, loadPrefs, savePrefs } from "../../shared/ui";

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
let prefs: YtPrefs;
let cache: FeedCache = {};
let filter = "";
let since = 0; // previous visit, for the "New" badge
let loading = 0;

async function save(p: YtPrefs): Promise<void> {
  prefs = p;
  await chrome.storage.local.set({ [YT_KEY]: p });
}

// ---------------------------------------------------------------- feeds

async function fetchFeed(c: Channel): Promise<void> {
  try {
    const r = await fetch(feedUrl(c.id), { credentials: "omit", cache: "no-store" });
    if (!r.ok) throw new Error(r.status === 404 ? "Channel not found" : `HTTP ${r.status}`);
    const { videos } = parseFeed(await r.text());
    cache[c.id] = { at: Date.now(), videos };
  } catch (e) {
    cache[c.id] = { at: Date.now(), videos: cache[c.id]?.videos ?? [], error: (e as Error).message };
  }
}

async function refresh(force = false): Promise<void> {
  const todo = force ? prefs.channels : stale(prefs.channels, cache, Date.now());
  if (!todo.length) return;
  loading = todo.length;
  status();
  let lastPaint = 0;
  await pool(todo, 6, async (c) => {
    await fetchFeed(c);
    loading--;
    // Repaint as feeds arrive, but not for every single one.
    if (Date.now() - lastPaint > 400 || loading === 0) {
      lastPaint = Date.now();
      renderGrid();
    }
    status();
  });
  const keep = new Set(prefs.channels.map((c) => c.id));
  for (const id of Object.keys(cache)) if (!keep.has(id)) delete cache[id];
  await chrome.storage.local.set({ [CACHE_KEY]: cache });
  renderAll();
}

// ---------------------------------------------------------------- render

function status(): void {
  const el = $("status");
  const failed = prefs.channels.filter((c) => cache[c.id]?.error).length;
  const parts: string[] = [];
  if (loading) parts.push(`Checking ${loading} channel${loading > 1 ? "s" : ""}…`);
  if (!loading && failed) parts.push(`${failed} channel${failed > 1 ? "s" : ""} couldn't be loaded (see Channels).`);
  el.textContent = parts.join(" ");
  el.hidden = !parts.length || !prefs.channels.length;
}

function card(v: Video, now: Date): HTMLElement {
  const isNew = since > 0 && Date.parse(v.published) > since;
  return h(
    "a",
    { className: "yt-card", href: v.url, title: v.title },
    h(
      "div",
      { className: "yt-thumb" },
      h("img", { src: `https://i.ytimg.com/vi/${v.id}/mqdefault.jpg`, alt: "", loading: "lazy", referrerPolicy: "no-referrer" }),
      isNew ? h("span", { className: "yt-new", textContent: "New" }) : null,
      v.short ? h("span", { className: "yt-badge", textContent: "SHORT" }) : null,
    ),
    h("div", { className: "yt-title", textContent: v.title }),
    h(
      "div",
      { className: "yt-meta" },
      h("span", { className: "yt-chan", textContent: v.channel }),
      v.views !== undefined ? h("span", { textContent: views(v.views) }) : null,
      h("span", { textContent: ago(v.published, now) }),
    ),
  );
}

function renderGrid(): void {
  const vids = latest(
    prefs.channels.map((c) => cache[c.id]?.videos ?? []),
    { hideShorts: prefs.hideShorts, limit: filter ? 60 : 90, channel: filter || undefined },
  );
  const now = new Date();
  $("grid").replaceChildren(...vids.map((v) => card(v, now)));
  $("empty").hidden = prefs.channels.length > 0;
}

function chip(label: string, pressed: boolean, onClick: () => void, title?: string): HTMLButtonElement {
  const b = h("button", { type: "button", className: "st-chip", textContent: label, title: title ?? label, attrs: { "aria-pressed": String(pressed) } });
  b.addEventListener("click", onClick);
  return b;
}

function renderFilters(): void {
  const nav = $("filters");
  if (!prefs.channels.length) {
    nav.replaceChildren();
    return;
  }
  // Channels with something recent first, so the row starts with what's active.
  const newest = (c: Channel) => Math.max(0, ...(cache[c.id]?.videos ?? []).map((v) => Date.parse(v.published)));
  const chans = [...prefs.channels].sort((a, b) => newest(b) - newest(a));
  nav.replaceChildren(
    chip("All", !filter, () => setFilter("")),
    chip(prefs.hideShorts ? "Shorts hidden" : "Shorts shown", !prefs.hideShorts, () => void save({ ...prefs, hideShorts: !prefs.hideShorts }).then(renderAll), "Show or hide Shorts"),
    h("span", { className: "yt-sep" }),
    ...chans.map((c) => chip(c.title, filter === c.id, () => setFilter(filter === c.id ? "" : c.id))),
  );
}

function setFilter(id: string): void {
  filter = id;
  renderFilters();
  renderGrid();
  scrollTo({ top: 0 });
}

function renderChannels(): void {
  $("count").textContent = prefs.channels.length ? `${prefs.channels.length} channel${prefs.channels.length > 1 ? "s" : ""}` : "No channels yet";
  $("channel-list").replaceChildren(
    ...prefs.channels.map((c) => {
      const rm = h("button", { type: "button", className: "st-iconbtn", title: `Remove ${c.title}`, attrs: { "aria-label": `Remove ${c.title}` } }, icon("trash", 14));
      rm.addEventListener("click", async () => {
        if (filter === c.id) filter = "";
        delete cache[c.id];
        await save({ ...prefs, channels: prefs.channels.filter((x) => x.id !== c.id) });
        await chrome.storage.local.set({ [CACHE_KEY]: cache });
        renderAll();
      });
      const err = cache[c.id]?.error;
      return h(
        "div",
        { className: "yt-channel" },
        h("a", { href: `https://www.youtube.com/channel/${c.id}/videos`, textContent: c.title, title: c.title }),
        err ? h("span", { className: "yt-err", textContent: err, title: err }) : null,
        rm,
      );
    }),
  );
}

function renderAll(): void {
  renderFilters();
  renderGrid();
  renderChannels();
  status();
}

// ---------------------------------------------------------------- channels

function message(text: string, bad = false): void {
  const el = $("add-msg");
  el.textContent = text;
  el.classList.toggle("is-bad", bad);
}

/** Look a handle or custom URL up on YouTube itself to get the UC… id and the name. */
async function lookUp(url: string): Promise<Channel | null> {
  const r = await fetch(url, { credentials: "include" });
  if (!r.ok) return null;
  return channelFromPage(await r.text());
}

async function addFromInput(raw: string): Promise<void> {
  const parsed = parseChannelInput(raw);
  if ("error" in parsed) return message(parsed.error, true);
  message("Looking it up…");
  let ch: Channel | null = null;
  try {
    if ("id" in parsed) {
      const r = await fetch(feedUrl(parsed.id), { credentials: "omit" });
      const feed = r.ok ? parseFeed(await r.text()) : null;
      ch = feed ? { id: parsed.id, title: feed.channel?.title || parsed.id } : null;
    } else {
      ch = await lookUp("handle" in parsed ? `https://www.youtube.com/@${parsed.handle}` : parsed.url);
    }
  } catch {
    ch = null;
  }
  if (!ch) return message("Couldn't find that channel. Try its full link (youtube.com/channel/UC…).", true);
  if (prefs.channels.some((c) => c.id === ch.id)) return message(`${ch.title} is already on your list.`);
  await save({ ...prefs, channels: addChannels(prefs.channels, [ch]) });
  $<HTMLInputElement>("add-input").value = "";
  message(`Added ${ch.title}.`);
  renderAll();
  await refresh();
}

async function importCsv(file: File): Promise<void> {
  const found = parseTakeoutCsv(await file.text());
  if (!found.length) return message("No channels found in that file. It should be Takeout's subscriptions.csv.", true);
  const before = prefs.channels.length;
  await save({ ...prefs, channels: addChannels(prefs.channels, found) });
  const added = prefs.channels.length - before;
  message(added ? `Imported ${added} channel${added > 1 ? "s" : ""}.` : "All of those channels were already on your list.");
  renderAll();
  await refresh();
}

function openDrawer(open: boolean): void {
  $("drawer").hidden = !open;
  if (open) $("add-input").focus();
}

// ---------------------------------------------------------------- settings menu

type Entry = { label: string; checked?: boolean; action: () => void } | { head: string } | { sep: true };

function closeMenu(): void {
  document.querySelectorAll(".st-menu").forEach((m) => m.remove());
}

function openMenu(x: number, y: number, entries: Entry[]): void {
  closeMenu();
  const menu = h("div", { className: "st-menu", attrs: { role: "menu" } });
  for (const e of entries) {
    if ("sep" in e) menu.append(h("div", { className: "st-menu-sep" }));
    else if ("head" in e) menu.append(h("div", { className: "st-menu-head", textContent: e.head }));
    else {
      const b = h(
        "button",
        { type: "button", className: "st-menu-item", attrs: { role: "menuitem" } },
        h("span", { className: "st-grow st-ellipsis", textContent: e.label }),
        e.checked ? h("span", { className: "ho-check" }, icon("check", 14)) : null,
      );
      b.addEventListener("click", () => {
        closeMenu();
        e.action();
      });
      menu.append(b);
    }
  }
  menu.addEventListener("click", (ev) => ev.stopPropagation());
  document.body.append(menu);
  const r = menu.getBoundingClientRect();
  menu.style.left = Math.max(8, Math.min(x, innerWidth - r.width - 8)) + "px";
  menu.style.top = Math.max(8, Math.min(y, innerHeight - r.height - 8)) + "px";
}

async function setReplace(on: boolean): Promise<void> {
  await save({ ...prefs, replace: on });
  await chrome.declarativeNetRequest.updateEnabledRulesets(on ? { enableRulesetIds: ["youtube-home"] } : { disableRulesetIds: ["youtube-home"] });
}

async function settingsMenu(): Promise<void> {
  const ui = await loadPrefs();
  const r = $("settings").getBoundingClientRect();
  openMenu(r.right - 260, r.bottom + 6, [
    { label: "Open this page for youtube.com", checked: prefs.replace, action: () => void setReplace(!prefs.replace) },
    { label: "Hide Shorts", checked: prefs.hideShorts, action: () => void save({ ...prefs, hideShorts: !prefs.hideShorts }).then(renderAll) },
    { label: "YouTube's own homepage", action: () => (location.href = "https://www.youtube.com/?app=desktop") },
    { sep: true },
    { head: "Skin" },
    ...SKINS.map((s): Entry => ({ label: SKIN_LABELS[s], checked: ui.skin === s, action: () => void savePrefs({ ...ui, skin: s }) })),
    { sep: true },
    { head: "Theme" },
    ...THEMES.map((t): Entry => ({ label: THEME_LABELS[t], checked: ui.theme === t, action: () => void savePrefs({ ...ui, theme: t }) })),
  ]);
}

// ---------------------------------------------------------------- start

async function main(): Promise<void> {
  await applyKit();
  const got = await chrome.storage.local.get([YT_KEY, CACHE_KEY]);
  prefs = normalizeYt(got[YT_KEY]);
  cache = (got[CACHE_KEY] as FeedCache) ?? {};
  since = prefs.lastVisit;
  await save({ ...prefs, lastVisit: Date.now() });

  $("mark").append(layersMark(18));
  $("search-icon").append(icon("search", 16));
  $("refresh").append(icon("reset", 16));
  $("settings").append(icon("settings", 16));
  $("drawer-close").append(icon("close", 14));

  $<HTMLFormElement>("search").addEventListener("submit", (e) => {
    e.preventDefault();
    const url = searchUrl($<HTMLInputElement>("q").value);
    if (url) location.href = url;
  });
  $("refresh").addEventListener("click", () => void refresh(true));
  $("channels-btn").addEventListener("click", () => openDrawer($("drawer").hidden === true));
  $("empty-add").addEventListener("click", () => openDrawer(true));
  $("drawer-close").addEventListener("click", () => openDrawer(false));
  $("settings").addEventListener("click", (e) => {
    e.stopPropagation();
    void settingsMenu();
  });
  $<HTMLFormElement>("add").addEventListener("submit", (e) => {
    e.preventDefault();
    void addFromInput($<HTMLInputElement>("add-input").value);
  });
  $<HTMLInputElement>("import").addEventListener("change", (e) => {
    const f = (e.target as HTMLInputElement).files?.[0];
    if (f) void importCsv(f);
    (e.target as HTMLInputElement).value = "";
  });
  document.addEventListener("click", closeMenu);
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    closeMenu();
    openDrawer(false);
  });
  // "/" focuses search, like on YouTube.
  document.addEventListener("keydown", (e) => {
    if (e.key === "/" && !(e.target instanceof HTMLInputElement)) {
      e.preventDefault();
      $("q").focus();
    }
  });

  renderAll();
  await refresh();
}

void main();
