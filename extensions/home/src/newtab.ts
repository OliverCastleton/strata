// Strata's new tab page, on the Strata design kit.

import { ENGINES, clockText, destination, normalizeHome, tileLabel, tiles, type EngineId, type HomePrefs } from "./home";
import { SKINS, SKIN_LABELS, THEMES, THEME_LABELS, applyKit, h, icon, loadPrefs, savePrefs } from "../../shared/ui";

const KEY = "strata.home";
const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
let prefs: HomePrefs;

async function loadHome(): Promise<HomePrefs> {
  return normalizeHome((await chrome.storage.local.get(KEY))[KEY]);
}
async function saveHome(p: HomePrefs): Promise<void> {
  prefs = p;
  await chrome.storage.local.set({ [KEY]: p });
}

function favicon(url: string, size = 64): string {
  const u = new URL(chrome.runtime.getURL("/_favicon/"));
  u.searchParams.set("pageUrl", url);
  u.searchParams.set("size", String(size));
  return u.toString();
}

// ---------------------------------------------------------------- menu

type Entry = { label: string; checked?: boolean; danger?: boolean; action: () => void } | { head: string } | { sep: true };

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
        { type: "button", className: "st-menu-item" + (e.danger ? " is-danger" : ""), attrs: { role: "menuitem" } },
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
document.addEventListener("click", closeMenu);
document.addEventListener("keydown", (e) => e.key === "Escape" && closeMenu());

async function settingsMenu(): Promise<void> {
  const ui = await loadPrefs();
  const r = $("settings").getBoundingClientRect();
  openMenu(r.right - 248, r.bottom + 6, [
    { head: "Search with" },
    ...(Object.keys(ENGINES) as EngineId[]).map((id): Entry => ({
      label: ENGINES[id].name,
      checked: prefs.engine === id,
      action: () => void saveHome({ ...prefs, engine: id }).then(render),
    })),
    { sep: true },
    { label: "24-hour clock", checked: prefs.clock24, action: () => void saveHome({ ...prefs, clock24: !prefs.clock24 }).then(tick) },
    ...(prefs.hidden.length
      ? [{ label: `Show ${prefs.hidden.length} hidden site${prefs.hidden.length > 1 ? "s" : ""}`, action: () => void saveHome({ ...prefs, hidden: [] }).then(render) }]
      : []),
    { sep: true },
    { head: "Skin" },
    ...SKINS.map((s): Entry => ({ label: SKIN_LABELS[s], checked: ui.skin === s, action: () => void savePrefs({ ...ui, skin: s }) })),
    { sep: true },
    { head: "Theme" },
    ...THEMES.map((t): Entry => ({ label: THEME_LABELS[t], checked: ui.theme === t, action: () => void savePrefs({ ...ui, theme: t }) })),
  ]);
}

// ---------------------------------------------------------------- page

function tick(): void {
  const now = new Date();
  $("clock").textContent = clockText(now, prefs.clock24);
  $("date").textContent = now.toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" });
}

async function renderTiles(): Promise<void> {
  const top = await chrome.topSites.get();
  const box = $("tiles");
  box.replaceChildren(
    ...tiles(top, prefs.hidden).map((s) => {
      const a = h(
        "a",
        { className: "st-tile", href: s.url, title: `${s.title}\n${s.url}` },
        h("img", { className: "st-fav", src: favicon(s.url), alt: "" }),
        h("span", { textContent: tileLabel(s) }),
      );
      a.addEventListener("contextmenu", (e) => {
        e.preventDefault();
        openMenu(e.clientX, e.clientY, [
          { label: "Open in new tab", action: () => void chrome.tabs.create({ url: s.url, active: false }) },
          { label: "Remove from here", danger: true, action: () => void saveHome({ ...prefs, hidden: [...prefs.hidden, s.url] }).then(render) },
        ]);
      });
      return a;
    }),
  );
}

async function renderClosed(): Promise<void> {
  const sessions = await chrome.sessions.getRecentlyClosed({ maxResults: 10 });
  const cards: HTMLElement[] = [];
  for (const s of sessions) {
    if (cards.length >= 3) break;
    const tab = s.tab ?? s.window?.tabs?.[0];
    const id = s.tab?.sessionId ?? s.window?.sessionId;
    if (!tab?.url || !id || tab.url.startsWith("chrome")) continue;
    let host = tab.url;
    try {
      host = new URL(tab.url).host.replace(/^www\./, "");
    } catch {
      /* keep url */
    }
    const sub = s.window ? `Window, ${s.window.tabs?.length ?? 0} tabs` : host;
    const card = h(
      "button",
      { type: "button", className: "st-card", title: tab.url },
      h(
        "span",
        { className: "ho-card-top" },
        h("img", { className: "st-fav", src: favicon(tab.url, 32), alt: "" }),
        h("span", { className: "ho-card-title", textContent: s.window ? `${tab.title ?? host} and more` : tab.title || host }),
      ),
      h("span", { className: "ho-card-sub", textContent: sub }),
    );
    card.addEventListener("click", () => void chrome.sessions.restore(id));
    cards.push(card);
  }
  $("closed").replaceChildren(...cards);
  $("closed-box").hidden = !cards.length;
}

async function render(): Promise<void> {
  $("engine").textContent = ENGINES[prefs.engine].name;
  $<HTMLInputElement>("q").placeholder = `Search ${ENGINES[prefs.engine].name} or type an address`;
  await Promise.all([renderTiles(), renderClosed()]);
}

async function main(): Promise<void> {
  await applyKit();
  prefs = await loadHome();
  $("search-icon").append(icon("search", 18));
  $("settings").append(icon("settings", 16));
  $("settings").addEventListener("click", (e) => {
    e.stopPropagation();
    void settingsMenu();
  });
  $<HTMLFormElement>("search").addEventListener("submit", (e) => {
    e.preventDefault();
    const url = destination($<HTMLInputElement>("q").value, prefs.engine);
    if (url) location.href = url;
  });
  tick();
  setInterval(tick, 1000);
  await render();
  $("q").focus();
}

void main();
