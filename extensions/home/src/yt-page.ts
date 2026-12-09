// Strata's own YouTube homepage. The landing view is just a search bar; your
// categories (Tech, Engineering, Startups, Training, Formula 1, Travel, Vlogs
// and any you add) are below it, and each opens the newest videos from the
// channels sorted into it. Videos come from YouTube's public channel feeds.
// youtube.com's homepage redirects here (rules/youtube-home.json + yt-content.ts).

import {
  ALL,
  CACHE_KEY,
  UNSORTED,
  YT_KEY,
  addCategory,
  addChannels,
  ago,
  channelFromPage,
  channelsIn,
  feedUrl,
  latest,
  moveCategory,
  normalizeYt,
  parseChannelInput,
  parseFeed,
  parseRoute,
  parseTakeoutCsv,
  pool,
  removeCategory,
  renameCategory,
  searchUrl,
  setCategory,
  stale,
  views,
  ACCOUNT_PAGES,
  initialData,
  items as pageItems,
  playlists as pagePlaylists,
  playlistUrl,
  signedOut,
  type Item,
  type PlaylistInfo,
  type Channel,
  type FeedCache,
  type Video,
  type YtPrefs,
} from "./yt";
import { NOW_KEY, clock, type NowPlaying, type QueueItem } from "./player";
import { skinChoices, THEMES, THEME_LABELS, applyKit, h, icon, layersMark, loadPrefs, savePrefs } from "../../shared/ui";

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
let prefs: YtPrefs;
let cache: FeedCache = {};
let chanFilter = ""; // channel chip on a category page
let listFilter = ALL; // which channels the drawer lists
let since = 0; // previous visit, for the "New" badge
let loading = 0;
let catVideos: Video[] = [];

async function save(p: YtPrefs): Promise<void> {
  prefs = p;
  await chrome.storage.local.set({ [YT_KEY]: p });
}

const catName = (id: string) =>
  id === ALL ? "All videos" : id === UNSORTED ? "Unsorted" : (prefs.categories.find((c) => c.id === id)?.name ?? "");
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
const videosOf = (chans: Channel[]) => chans.map((c) => cache[c.id]?.videos ?? []);
const isNew = (v: Video) => since > 0 && Date.parse(v.published) > since;
const thumb = (id: string) => `https://i.ytimg.com/vi/${id}/mqdefault.jpg`;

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
    if (Date.now() - lastPaint > 400 || loading === 0) {
      lastPaint = Date.now();
      render();
    }
    status();
  });
  const keep = new Set(prefs.channels.map((c) => c.id));
  for (const id of Object.keys(cache)) if (!keep.has(id)) delete cache[id];
  await chrome.storage.local.set({ [CACHE_KEY]: cache });
  render();
}

function status(): void {
  const failed = prefs.channels.filter((c) => cache[c.id]?.error).length;
  let text = "";
  if (loading) text = `Checking ${plural(loading, "channel")}…`;
  else if (failed) text = `${plural(failed, "channel")} couldn't be loaded (see Channels).`;
  for (const id of ["status", "status-home"]) {
    $(id).textContent = text;
    $(id).hidden = !text || !prefs.channels.length;
  }
}

// ---------------------------------------------------------------- landing

function catCard(id: string, opts: { unsorted?: boolean } = {}): HTMLElement {
  const chans = channelsIn(prefs.channels, id);
  const vids = latest(videosOf(chans), { hideShorts: prefs.hideShorts, limit: 50 });
  const fresh = vids.filter(isNew).length;
  const mosaic = vids.length
    ? h("div", { className: "yt-mosaic" }, ...vids.slice(0, 3).map((v) => h("img", { src: thumb(v.id), alt: "", loading: "lazy", referrerPolicy: "no-referrer" })))
    : h("div", { className: "yt-mosaic is-empty", textContent: chans.length ? "Nothing new yet" : "No channels yet" });
  const sub = opts.unsorted ? `${plural(chans.length, "channel")} to sort` : plural(chans.length, "channel");
  return h(
    "a",
    { className: "yt-catcard" + (opts.unsorted ? " is-unsorted is-small" : ""), href: `#c=${id}`, dataset: { cat: id } },
    opts.unsorted ? null : mosaic,
    h(
      "div",
      { className: "yt-catcard-foot" },
      h("span", { className: "yt-catcard-name", textContent: catName(id) }),
      h("span", { className: "yt-catcard-sub", textContent: sub }),
      fresh && !opts.unsorted ? h("span", { className: "yt-catcard-new", textContent: `${fresh} new` }) : null,
    ),
  );
}

function renderHome(): void {
  if (!prefs.channels.length) {
    const add = h("button", { type: "button", className: "st-btn st-btn-primary", textContent: "Add your channels" });
    add.addEventListener("click", () => openDrawer(true, "channels"));
    $("cats").replaceChildren(
      h(
        "div",
        { className: "yt-welcome" },
        h("h1", { textContent: "Your YouTube, by category" }),
        h("p", {
          className: "st-muted",
          textContent:
            "Add the channels you follow (or import them all from Google Takeout), sort them into categories, and each category shows its newest videos. No algorithm, no Google account.",
        }),
        add,
      ),
    );
    return;
  }
  const unsorted = channelsIn(prefs.channels, UNSORTED).length;
  $("cats").replaceChildren(
    ...prefs.categories.map((c) => catCard(c.id)),
    catCard(ALL),
    ...(unsorted ? [catCard(UNSORTED, { unsorted: true })] : []),
  );
}

// ---------------------------------------------------------------- category page

function card(v: Video, now: Date, list: Video[], index: number): HTMLElement {
  return h(
    "a",
    { className: "yt-card", href: v.url, title: v.title, dataset: { vid: v.id } },
    h(
      "div",
      { className: "yt-thumb" },
      h("img", { src: thumb(v.id), alt: "", loading: "lazy", referrerPolicy: "no-referrer" }),
      isNew(v) ? h("span", { className: "yt-new", textContent: "New" }) : null,
      v.short ? h("span", { className: "yt-badge", textContent: "SHORT" }) : null,
      v.short ? null : listenButton(() => listen(list.filter((x) => !x.short), list.filter((x) => !x.short).indexOf(v))),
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

function chip(label: string, pressed: boolean, onClick: () => void, title?: string): HTMLButtonElement {
  const b = h("button", { type: "button", className: "st-chip", textContent: label, title: title ?? label, attrs: { "aria-pressed": String(pressed) } });
  b.addEventListener("click", onClick);
  return b;
}

function renderCat(cat: string): void {
  const chans = channelsIn(prefs.channels, cat);
  if (chanFilter && !chans.some((c) => c.id === chanFilter)) chanFilter = "";
  $("cat-name").textContent = catName(cat) || "Category";
  $("cat-count").textContent = plural(chans.length, "channel");
  document.title = `${catName(cat)} · YouTube`;

  const newest = (c: Channel) => Math.max(0, ...(cache[c.id]?.videos ?? []).map((v) => Date.parse(v.published)));
  $("filters").replaceChildren(
    chip("All", !chanFilter, () => setChan("")),
    chip(prefs.hideShorts ? "Shorts hidden" : "Shorts shown", !prefs.hideShorts, () => void save({ ...prefs, hideShorts: !prefs.hideShorts }).then(render), "Show or hide Shorts"),
    ...(chans.length ? [h("span", { className: "yt-sep" })] : []),
    ...[...chans].sort((a, b) => newest(b) - newest(a)).map((c) => chip(c.title, chanFilter === c.id, () => setChan(chanFilter === c.id ? "" : c.id))),
  );

  const vids = latest(videosOf(chans), { hideShorts: prefs.hideShorts, limit: 90, channel: chanFilter || undefined });
  const now = new Date();
  $("grid").replaceChildren(...vids.map((v, i) => card(v, now, vids, i)));
  catVideos = vids;
  $<HTMLButtonElement>("cat-listen").disabled = !vids.some((v) => !v.short);
  const none = $("cat-none");
  none.hidden = vids.length > 0 || loading > 0;
  none.replaceChildren();
  if (!chans.length) {
    const b = h("button", { type: "button", className: "st-btn", textContent: "Sort channels into it" });
    b.addEventListener("click", () => {
      listFilter = UNSORTED;
      openDrawer(true, "channels");
    });
    none.append(h("p", { textContent: `No channels in ${catName(cat)} yet.` }), b);
  } else none.append(h("p", { textContent: "No videos yet." }));
}

function setChan(id: string): void {
  chanFilter = id;
  render();
  scrollTo({ top: 0 });
}

// ---------------------------------------------------------------- your account

type Loaded = { items: Item[]; lists: PlaylistInfo[]; title?: string; error?: string; signedOut?: boolean };
const accountCache = new Map<string, Promise<Loaded>>();

async function loadPage(url: string): Promise<Loaded> {
  try {
    const r = await fetch(url, { credentials: "include", cache: "no-store" });
    if (!r.ok) return { items: [], lists: [], error: `YouTube answered ${r.status}.` };
    const html = await r.text();
    const data = initialData(html);
    if (!data) return { items: [], lists: [], error: "Couldn't read this page. YouTube may have changed it.", signedOut: signedOut(html) };
    const title = html.match(/<meta property="og:title" content="([^"]*)"/)?.[1];
    return { items: pageItems(data), lists: pagePlaylists(data), title, signedOut: signedOut(html) };
  } catch (e) {
    return { items: [], lists: [], error: `Couldn't reach YouTube (${(e as Error).message}).` };
  }
}

function load(url: string, force = false): Promise<Loaded> {
  if (force || !accountCache.has(url)) accountCache.set(url, loadPage(url));
  return accountCache.get(url)!;
}

function itemCard(it: Item, list: Item[], index: number, playlist?: string): HTMLElement {
  const href = playlist ? `${it.url}&list=${encodeURIComponent(playlist)}&index=${index + 1}` : it.url;
  const a = h(
    "a",
    { className: "yt-card", href, title: it.title, dataset: { vid: it.id } },
    h(
      "div",
      { className: "yt-thumb" },
      h("img", { src: thumb(it.id), alt: "", loading: "lazy", referrerPolicy: "no-referrer" }),
      it.short ? h("span", { className: "yt-badge", textContent: "SHORT" }) : it.meta[0] && /^\d+:\d/.test(it.meta[0]) ? h("span", { className: "yt-badge", textContent: it.meta[0] }) : null,
      listenButton(() => listen(list, index, playlist)),
    ),
    h("div", { className: "yt-title", textContent: it.title }),
    h(
      "div",
      { className: "yt-meta" },
      it.channel ? h("span", { className: "yt-chan", textContent: it.channel }) : null,
      ...it.meta.filter((m) => !/^\d+:\d/.test(m)).map((m) => h("span", { textContent: m })),
    ),
  );
  return a;
}

function playlistCard(p: PlaylistInfo): HTMLElement {
  return h(
    "a",
    { className: "yt-card", href: `#list=${p.id}`, title: p.title },
    h(
      "div",
      { className: "yt-thumb" },
      p.thumb ? h("img", { src: p.thumb, alt: "", loading: "lazy", referrerPolicy: "no-referrer" }) : null,
      p.count ? h("span", { className: "yt-badge", textContent: p.count }) : null,
    ),
    h("div", { className: "yt-title", textContent: p.title }),
  );
}

let acctToken = 0;

async function renderAccount(route: { page: "history" | "wl" | "playlists" } | { list: string }): Promise<void> {
  const token = ++acctToken;
  const isList = "list" in route;
  const listId = isList ? route.list : route.page === "wl" ? "WL" : "";
  const url = isList ? playlistUrl(route.list) : ACCOUNT_PAGES[route.page].url;
  const title = isList ? "Playlist" : ACCOUNT_PAGES[route.page].title;
  $("acct-title").textContent = title;
  $("acct-count").textContent = "";
  $<HTMLAnchorElement>("acct-open").href = url;
  $("acct-play").hidden = true;
  $("acct-grid").replaceChildren();
  $("pl-grid").replaceChildren();
  const note = $("acct-note");
  note.hidden = false;
  note.textContent = "Loading from your YouTube account…";
  document.title = `${title} · YouTube`;

  const got = await load(url);
  if (token !== acctToken) return; // the person moved on
  if (isList && got.title) {
    $("acct-title").textContent = got.title;
    document.title = `${got.title} · YouTube`;
  }
  const showLists = !isList && route.page === "playlists";
  const count = showLists ? got.lists.length : got.items.length;
  if (!count) {
    note.replaceChildren();
    if (got.signedOut) {
      note.append(
        h("p", { textContent: "You're not signed in to YouTube in this profile, so there's nothing to show here." }),
        h("a", { className: "st-btn st-btn-primary", href: "https://accounts.google.com/ServiceLogin?service=youtube&continue=https%3A%2F%2Fwww.youtube.com%2Ffeed%2Fhistory", textContent: "Sign in to YouTube" }),
      );
    } else if (got.error) {
      note.append(h("p", { textContent: got.error }), h("a", { href: url, textContent: "Open it on YouTube instead" }));
    } else note.append(h("p", { textContent: showLists ? "No playlists yet." : "Nothing here yet." }));
    return;
  }
  note.hidden = true;
  $("acct-count").textContent = showLists ? plural(count, "playlist") : plural(count, "video");
  if (showLists) {
    $("pl-grid").replaceChildren(...got.lists.map(playlistCard));
    return;
  }
  $("acct-grid").replaceChildren(...got.items.map((it, i) => itemCard(it, got.items, i, listId || undefined)));
  const play = $<HTMLAnchorElement>("acct-play");
  play.hidden = false;
  play.textContent = "Listen";
  play.onclick = (e) => {
    e.preventDefault();
    listen(got.items, 0, listId || undefined);
  };
}

// ---------------------------------------------------------------- sorting

function renderSort(): void {
  const left = channelsIn(prefs.channels, UNSORTED);
  $("sort-count").textContent = left.length ? `${left.length} left` : "";
  document.title = "Sort your channels · YouTube";
  if (!left.length) {
    const done = h("a", { className: "st-btn st-btn-primary", href: "#", textContent: "See your categories" });
    $("sort-list").replaceChildren(h("div", { className: "yt-sort-done" }, h("p", { textContent: "Every channel has a category." }), done));
    return;
  }
  $("sort-list").replaceChildren(
    ...left.map((c) => {
      const last = latest([cache[c.id]?.videos ?? []], { hideShorts: true, limit: 1 })[0];
      return h(
        "div",
        { className: "yt-sortrow", dataset: { id: c.id } },
        last ? h("img", { src: thumb(last.id), alt: "", loading: "lazy", referrerPolicy: "no-referrer" }) : h("img", { alt: "" }),
        h(
          "div",
          { className: "yt-sortrow-main" },
          h("span", { className: "yt-sortrow-name", textContent: c.title }),
          h("span", { className: "yt-sortrow-last", textContent: last ? `Latest: ${last.title}` : cache[c.id]?.error ?? "" }),
          h(
            "div",
            { className: "yt-sortrow-cats" },
            ...prefs.categories.map((cat) => {
              const b = h("button", { type: "button", textContent: cat.name });
              b.addEventListener("click", () => void assign(c.id, cat.id));
              return b;
            }),
          ),
        ),
      );
    }),
  );
}

async function assign(channelId: string, cat: string | undefined): Promise<void> {
  await save({ ...prefs, channels: setCategory(prefs.channels, channelId, cat) });
  render();
}

// ---------------------------------------------------------------- listen bar

const SVG = (d: string, size = 16) => {
  const t = document.createElement("template");
  t.innerHTML = `<svg width="${size}" height="${size}" viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;
  return t.content.firstChild as SVGSVGElement;
};
const PLAY = '<path d="M8 5.5v13l10.5-6.5z"/>';
const PAUSE = '<rect x="6.5" y="5" width="4" height="14" rx="1"/><rect x="13.5" y="5" width="4" height="14" rx="1"/>';
const NEXT = '<path d="M6 6v12l8.5-6zM16 6h2.2v12H16z"/>';
const PREV = '<path d="M18 6v12l-8.5-6zM5.8 6H8v12H5.8z"/>';

function listenButton(onClick: () => void): HTMLButtonElement {
  const b = h("button", { type: "button", className: "yt-listen", title: "Listen from here" }, SVG(PLAY, 12), "Listen");
  b.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    onClick();
  });
  return b;
}

function listen(list: { id: string; title: string; channel: string; short?: boolean }[], index: number, playlist?: string): void {
  const items: QueueItem[] = list.map((v) => ({ id: v.id, title: v.title, channel: v.channel }));
  if (!items.length) return;
  void chrome.runtime.sendMessage({ type: "listen", items, index: Math.max(0, index), list: playlist });
}

const control = (action: "toggle" | "next" | "prev" | "seek", value?: number) => void chrome.runtime.sendMessage({ type: "control", action, value });
let seeking = false;

function renderBar(now: NowPlaying | null): void {
  $("bar").hidden = !now;
  document.body.classList.toggle("has-bar", !!now);
  document.querySelectorAll(".yt-card.is-playing").forEach((e) => e.classList.remove("is-playing"));
  if (!now) return;
  document.querySelectorAll(`.yt-card[data-vid="${CSS.escape(now.videoId)}"]`).forEach((e) => e.classList.add("is-playing"));
  $<HTMLImageElement>("bar-thumb").src = thumb(now.videoId);
  $("bar-title").textContent = now.title || "Loading…";
  $("bar-title").title = now.title;
  $("bar-sub").textContent = [now.channel, now.total > 1 ? `${now.index + 1} of ${now.total}` : ""].filter(Boolean).join(" · ");
  $("bar-play").replaceChildren(SVG(now.paused ? PLAY : PAUSE, 18));
  $<HTMLButtonElement>("bar-prev").disabled = now.index <= 0 && now.current < 3;
  $<HTMLButtonElement>("bar-next").disabled = now.index >= now.total - 1;
  $("bar-cur").textContent = clock(now.current);
  $("bar-dur").textContent = clock(now.duration);
  const seek = $<HTMLInputElement>("bar-seek");
  seek.max = String(Math.max(1, Math.floor(now.duration)));
  if (!seeking) seek.value = String(Math.floor(now.current));
}

async function initBar(): Promise<void> {
  $("bar-prev").append(SVG(PREV));
  $("bar-next").append(SVG(NEXT));
  $("bar-stop").append(icon("close", 14));
  $("bar-play").addEventListener("click", () => control("toggle"));
  $("bar-next").addEventListener("click", () => control("next"));
  $("bar-prev").addEventListener("click", () => control("prev"));
  $("bar-show").addEventListener("click", () => void chrome.runtime.sendMessage({ type: "show" }));
  $("bar-stop").addEventListener("click", () => void chrome.runtime.sendMessage({ type: "stop" }));
  const seek = $<HTMLInputElement>("bar-seek");
  seek.addEventListener("input", () => (seeking = true));
  seek.addEventListener("change", () => {
    seeking = false;
    control("seek", Number(seek.value));
  });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "session" && changes[NOW_KEY]) renderBar((changes[NOW_KEY].newValue as NowPlaying | null) ?? null);
  });
  renderBar(((await chrome.storage.session.get(NOW_KEY))[NOW_KEY] as NowPlaying | undefined) ?? null);
}

// ---------------------------------------------------------------- drawer

function catOptions(sel: HTMLSelectElement, value: string, extra: [string, string][]): void {
  sel.replaceChildren(
    ...extra.map(([v, l]) => h("option", { value: v, textContent: l })),
    ...prefs.categories.map((c) => h("option", { value: c.id, textContent: c.name })),
  );
  sel.value = value;
}

function renderChannels(): void {
  catOptions($<HTMLSelectElement>("add-cat"), $<HTMLSelectElement>("add-cat").value || "", [["", "Unsorted"]]);
  catOptions($<HTMLSelectElement>("list-filter"), listFilter, [
    [ALL, "All"],
    [UNSORTED, "Unsorted"],
  ]);
  const shown = channelsIn(prefs.channels, listFilter);
  $("count").textContent = prefs.channels.length ? plural(shown.length, "channel") : "No channels yet";
  $("channel-list").replaceChildren(
    ...shown.map((c) => {
      const sel = h("select", { className: "yt-field yt-select", title: "Category", attrs: { "aria-label": `Category for ${c.title}` } });
      catOptions(sel, c.category ?? "", [["", "Unsorted"]]);
      sel.addEventListener("change", () => void assign(c.id, sel.value || undefined));
      const rm = h("button", { type: "button", className: "st-iconbtn yt-hover", title: `Remove ${c.title}`, attrs: { "aria-label": `Remove ${c.title}` } }, icon("trash", 14));
      rm.addEventListener("click", async () => {
        delete cache[c.id];
        await save({ ...prefs, channels: prefs.channels.filter((x) => x.id !== c.id) });
        await chrome.storage.local.set({ [CACHE_KEY]: cache });
        render();
      });
      const err = cache[c.id]?.error;
      return h(
        "div",
        { className: "yt-channel" },
        h("a", { href: `https://www.youtube.com/channel/${c.id}/videos`, textContent: c.title, title: c.title }),
        err ? h("span", { className: "yt-err", textContent: "!", title: err }) : null,
        sel,
        rm,
      );
    }),
  );
}

function renderCategories(): void {
  $("category-list").replaceChildren(
    ...prefs.categories.map((c, i) => {
      const input = h("input", { className: "yt-field", value: c.name, attrs: { "aria-label": `Rename ${c.name}` } });
      const commit = async () => {
        const next = renameCategory(prefs.categories, c.id, input.value);
        if (next === prefs.categories) {
          if (input.value.trim() !== c.name) catMessage("That name is empty or already used.", true);
          input.value = c.name;
          return;
        }
        await save({ ...prefs, categories: next });
        render();
      };
      input.addEventListener("change", () => void commit());
      input.addEventListener("keydown", (e) => e.key === "Enter" && input.blur());
      const up = h("button", { type: "button", className: "st-iconbtn yt-hover", title: "Move up", attrs: { "aria-label": `Move ${c.name} up` } }, icon("chevron", 14));
      (up.firstChild as SVGElement).style.transform = "rotate(180deg)";
      up.disabled = i === 0;
      up.addEventListener("click", () => void save({ ...prefs, categories: moveCategory(prefs.categories, c.id, -1) }).then(render));
      const rm = h("button", { type: "button", className: "st-iconbtn yt-hover", title: `Remove ${c.name}`, attrs: { "aria-label": `Remove ${c.name}` } }, icon("trash", 14));
      rm.addEventListener("click", () => void save(removeCategory(prefs, c.id)).then(render));
      return h(
        "div",
        { className: "yt-channel" },
        input,
        h("span", { className: "yt-n", textContent: String(channelsIn(prefs.channels, c.id).length) }),
        up,
        rm,
      );
    }),
  );
}

function catMessage(text: string, bad = false): void {
  $("category-msg").textContent = text;
  $("category-msg").classList.toggle("is-bad", bad);
}

function message(text: string, bad = false): void {
  $("add-msg").textContent = text;
  $("add-msg").classList.toggle("is-bad", bad);
}

function showTab(tab: "channels" | "categories"): void {
  document.querySelectorAll<HTMLButtonElement>(".yt-tabs button").forEach((b) => b.setAttribute("aria-selected", String(b.dataset.tab === tab)));
  $("tab-channels").hidden = tab !== "channels";
  $("tab-categories").hidden = tab !== "categories";
  if (tab === "categories") renderCategories();
}

function openDrawer(open: boolean, tab?: "channels" | "categories"): void {
  $("drawer").hidden = !open;
  if (open) renderChannels();
  if (tab) showTab(tab);
  if (open && tab !== "categories") $("add-input").focus();
}

/** Look a handle or custom URL up on YouTube itself to get the UC… id and the name. */
async function lookUp(url: string): Promise<Channel | null> {
  const r = await fetch(url, { credentials: "include" });
  if (!r.ok) return null;
  return channelFromPage(await r.text());
}

async function addFromInput(raw: string, category: string): Promise<void> {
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
  const found = ch;
  if (prefs.channels.some((c) => c.id === found.id)) return message(`${found.title} is already on your list.`);
  await save({ ...prefs, channels: addChannels(prefs.channels, [category ? { ...found, category } : found]) });
  $<HTMLInputElement>("add-input").value = "";
  message(`Added ${found.title}${category ? ` to ${catName(category)}` : ""}.`);
  render();
  await refresh();
}

async function importCsv(file: File): Promise<void> {
  const found = parseTakeoutCsv(await file.text());
  if (!found.length) return message("No channels found in that file. It should be Takeout's subscriptions.csv.", true);
  const before = prefs.channels.length;
  await save({ ...prefs, channels: addChannels(prefs.channels, found) });
  const added = prefs.channels.length - before;
  message(added ? `Imported ${plural(added, "channel")}. Sort them from the Unsorted card.` : "All of those channels were already on your list.");
  render();
  await refresh();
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
    { label: "Keep playing in the background", checked: prefs.background, action: () => void save({ ...prefs, background: !prefs.background }) },
    { label: "YouTube in your skin", checked: prefs.skin, action: () => void save({ ...prefs, skin: !prefs.skin }) },
    { label: "Hide Shorts", checked: prefs.hideShorts, action: () => void save({ ...prefs, hideShorts: !prefs.hideShorts }).then(render) },
    { label: "Edit categories", action: () => openDrawer(true, "categories") },
    { label: "YouTube's own homepage", action: () => (location.href = "https://www.youtube.com/?app=desktop") },
    { sep: true },
    { head: "Skin" },
    ...skinChoices(ui).map((s): Entry => ({ label: s.label, checked: ui.skin === s.value, action: () => void savePrefs({ ...ui, skin: s.value }) })),
    { sep: true },
    { head: "Theme" },
    ...THEMES.map((t): Entry => ({ label: THEME_LABELS[t], checked: ui.theme === t, action: () => void savePrefs({ ...ui, theme: t }) })),
  ]);
}

// ---------------------------------------------------------------- routing

let lastView = "";

function render(): void {
  const route = parseRoute(location.hash);
  const key = route.view === "cat" ? `cat:${route.cat}` : route.view === "account" ? `you:${route.page}` : route.view === "playlist" ? `list:${route.list}` : route.view;
  const changed = key !== lastView;
  if (changed && route.view === "cat") chanFilter = "";
  $("home").hidden = route.view !== "home";
  $("cat").hidden = route.view !== "cat";
  $("sort").hidden = route.view !== "sort";
  $("acct").hidden = route.view !== "account" && route.view !== "playlist";
  document.body.classList.toggle("is-home", route.view === "home");
  document.querySelectorAll<HTMLAnchorElement>(".yt-you a").forEach((a) => {
    const on = (route.view === "account" && a.dataset.you === route.page) || (route.view === "playlist" && a.dataset.you === "playlists");
    if (on) a.setAttribute("aria-current", "page");
    else a.removeAttribute("aria-current");
  });
  if (route.view === "home") {
    document.title = "YouTube";
    renderHome();
  } else if (route.view === "cat") renderCat(route.cat);
  else if (route.view === "sort") renderSort();
  else if (changed) void renderAccount(route.view === "account" ? { page: route.page } : { list: route.list });
  if (!$("drawer").hidden) {
    renderChannels();
    if (!$("tab-categories").hidden) renderCategories();
  }
  status();
  if (changed) {
    // Coming back from a category lands on the categories, not the search bar.
    if (route.view === "home" && lastView) $("cats-wrap").scrollIntoView();
    else if (lastView) scrollTo({ top: 0 });
    lastView = key;
  }
}

// ---------------------------------------------------------------- start

const queryInput = (form: string) => $<HTMLFormElement>(form).elements.namedItem("q") as HTMLInputElement;

async function main(): Promise<void> {
  await applyKit();
  const got = await chrome.storage.local.get([YT_KEY, CACHE_KEY]);
  prefs = normalizeYt(got[YT_KEY]);
  cache = (got[CACHE_KEY] as FeedCache) ?? {};
  since = prefs.lastVisit;
  await save({ ...prefs, lastVisit: Date.now() });

  $("mark").append(layersMark(18));
  document.querySelectorAll(".yt-search-icon").forEach((e, i) => e.append(icon("search", i === 0 ? 16 : 22)));
  $("refresh").append(icon("reset", 16));
  $("settings").append(icon("settings", 16));
  $("drawer-close").append(icon("close", 14));
  $("down-icon").append(icon("chevron", 18));
  for (const id of ["back", "back-sort", "back-acct"]) {
    const ic = icon("right", 16);
    ic.style.transform = "rotate(180deg)";
    $(id).append(ic);
  }

  for (const id of ["search", "search-top"]) {
    $<HTMLFormElement>(id).addEventListener("submit", (e) => {
      e.preventDefault();
      const url = searchUrl(queryInput(id).value);
      if (url) location.href = url;
    });
  }
  $("down").addEventListener("click", () => $("cats-wrap").scrollIntoView({ behavior: "smooth" }));
  $("refresh").addEventListener("click", () => {
    const r = parseRoute(location.hash);
    if (r.view === "account" || r.view === "playlist") {
      accountCache.clear();
      lastView = "";
      render();
    } else void refresh(true);
  });
  $("cat-listen").addEventListener("click", () => listen(catVideos.filter((v) => !v.short), 0));
  $("channels-btn").addEventListener("click", () => openDrawer($("drawer").hidden === true, "channels"));
  $("drawer-close").addEventListener("click", () => openDrawer(false));
  document.querySelectorAll<HTMLButtonElement>(".yt-tabs button").forEach((b) =>
    b.addEventListener("click", () => showTab(b.dataset.tab as "channels" | "categories")),
  );
  $("settings").addEventListener("click", (e) => {
    e.stopPropagation();
    void settingsMenu();
  });
  $<HTMLFormElement>("add").addEventListener("submit", (e) => {
    e.preventDefault();
    void addFromInput($<HTMLInputElement>("add-input").value, $<HTMLSelectElement>("add-cat").value);
  });
  $<HTMLSelectElement>("list-filter").addEventListener("change", (e) => {
    listFilter = (e.target as HTMLSelectElement).value;
    renderChannels();
  });
  $<HTMLFormElement>("add-category").addEventListener("submit", async (e) => {
    e.preventDefault();
    const input = $<HTMLInputElement>("category-input");
    const next = addCategory(prefs.categories, input.value);
    if (next === prefs.categories) return catMessage(input.value.trim() ? "You already have a category with that name." : "Type a name first.", true);
    await save({ ...prefs, categories: next });
    catMessage(`Added ${input.value.trim()}.`);
    input.value = "";
    render();
  });
  $<HTMLInputElement>("import").addEventListener("change", (e) => {
    const f = (e.target as HTMLInputElement).files?.[0];
    if (f) void importCsv(f);
    (e.target as HTMLInputElement).value = "";
  });
  document.addEventListener("click", closeMenu);
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      closeMenu();
      openDrawer(false);
    } else if (e.key === "/" && !(e.target instanceof HTMLInputElement)) {
      // "/" focuses search, like on YouTube.
      e.preventDefault();
      const home = parseRoute(location.hash).view === "home" && scrollY < innerHeight / 2;
      queryInput(home ? "search" : "search-top").focus();
    }
  });
  addEventListener("hashchange", render);

  render();
  if (parseRoute(location.hash).view === "home") queryInput("search").focus();
  await initBar();
  await refresh();
}

void main();
