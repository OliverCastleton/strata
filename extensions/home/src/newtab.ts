// Strata's new tab page, on the Strata design kit.

import { ENGINES, clockText, destination, focusLine, greetingText, normalizeHome, tileLabel, tiles, type EngineId, type HomePrefs } from "./home";
import { SIDEBAR_ID, SOROS_ID } from "../../shared/ids";
import { skinChoices, THEMES, THEME_LABELS, applyKit, h, icon, loadPrefs, savePrefs } from "../../shared/ui";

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
    { label: "Greeting", checked: prefs.greeting, action: () => void saveHome({ ...prefs, greeting: !prefs.greeting }).then(tick) },
    { label: prefs.name ? "Change your name in the greeting" : "Add your name to the greeting", action: editName },
    { label: "Pick up where you left off", checked: prefs.pickup, action: () => void saveHome({ ...prefs, pickup: !prefs.pickup }).then(render) },
    { label: "Focus line", checked: prefs.focus, action: () => void saveHome({ ...prefs, focus: !prefs.focus }).then(render) },
    ...(prefs.hidden.length
      ? [{ label: `Show ${prefs.hidden.length} hidden site${prefs.hidden.length > 1 ? "s" : ""}`, action: () => void saveHome({ ...prefs, hidden: [] }).then(render) }]
      : []),
    { sep: true },
    { head: "Skin" },
    ...skinChoices(ui).map((s): Entry => ({ label: s.label, checked: ui.skin === s.value, action: () => void savePrefs({ ...ui, skin: s.value }) })),
    { sep: true },
    { head: "Theme" },
    ...THEMES.map((t): Entry => ({ label: THEME_LABELS[t], checked: ui.theme === t, action: () => void savePrefs({ ...ui, theme: t }) })),
  ]);
}

// ---------------------------------------------------------------- page

function editName(): void {
  const input = $<HTMLInputElement>("greet-edit");
  $("greet").hidden = true;
  input.hidden = false;
  input.value = prefs.name;
  input.focus();
  const finish = (keep: boolean) => {
    input.onkeydown = input.onblur = null;
    input.hidden = true;
    if (keep) void saveHome({ ...prefs, name: input.value.trim().slice(0, 40), greeting: true }).then(tick);
    else tick();
  };
  input.onkeydown = (e) => {
    if (e.key === "Enter") finish(true);
    else if (e.key === "Escape") finish(false);
  };
  input.onblur = () => finish(true);
}

function tick(): void {
  const now = new Date();
  $("clock").textContent = clockText(now, prefs.clock24);
  const greet = $("greet");
  if ($("greet-edit").hidden) {
    greet.hidden = !prefs.greeting;
    greet.textContent = greetingText(now, prefs.name);
  }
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

// ---------------------------------------------------------------- cards from the other Strata extensions

/** Ask another bundled Strata extension (fixed id). Undefined if it is missing, off or doesn't answer. */
async function askPeer<T>(id: string, msg: object): Promise<T | undefined> {
  try {
    return (await Promise.race([chrome.runtime.sendMessage(id, msg), new Promise((r) => setTimeout(() => r(undefined), 1500))])) as T | undefined;
  } catch {
    return undefined;
  }
}

interface Pickup { id: string; name: string; count: number; color: string }

async function renderPickup(): Promise<void> {
  const box = $("pickup-box");
  const got = prefs.pickup ? await askPeer<{ groups?: Pickup[] }>(SIDEBAR_ID, { type: "strata.pickup" }) : undefined;
  const groups = (got?.groups ?? []).filter((g) => g && typeof g.name === "string").slice(0, 4);
  box.hidden = !groups.length;
  const me = await chrome.tabs.getCurrent();
  const open = (g: Pickup, all: boolean) => void askPeer(SIDEBAR_ID, { type: "strata.pickup.open", id: g.id, all, tabId: me?.id });
  $("pickup").style.gridTemplateColumns = `repeat(${Math.min(Math.max(groups.length, 1), 4) === 4 ? 4 : 3}, minmax(0, 1fr))`;
  $("pickup").replaceChildren(
    ...groups.map((g) => {
      const stack = h("span", { className: `st-stack st-g-${/^[a-z]+$/.test(g.color) ? g.color : "grey"}`, attrs: { "aria-hidden": "true" } }, h("i"), h("i"), h("i"));
      const count = Math.max(0, Math.floor(Number(g.count) || 0));
      const main = h(
        "button",
        { type: "button", className: "ho-pick-main", title: `Open ${g.name} in the library` },
        stack,
        h("strong", { textContent: g.name }),
      );
      main.addEventListener("click", () => open(g, false));
      const all = h("button", { type: "button", className: "st-btn st-btn-quiet", textContent: "Open all", title: `Open all ${count} as a tab group` });
      all.addEventListener("click", () => open(g, true));
      return h("div", { className: "st-card ho-pick" }, main, h("div", { className: "ho-pick-foot" }, h("span", { className: "st-muted", textContent: `${count} ${count === 1 ? "page" : "pages"}` }), all));
    }),
  );
}

interface FocusToday { configured: boolean; now: { name: string; until: number | null } | null; onTaskMinutes: number | null }

async function renderFocus(): Promise<void> {
  const box = $("focus-box");
  const f = prefs.focus ? await askPeer<FocusToday | null>(SOROS_ID, { type: "strata.focus.today" }) : undefined;
  box.hidden = !f?.configured;
  if (!f?.configured) return;
  $("focus-text").textContent = focusLine(f, Date.now());
  const btn = $("focus-start");
  btn.hidden = !!f.now?.until;
  btn.replaceChildren(icon("play", 13), "Start focus");
}

async function render(): Promise<void> {
  $("engine").textContent = ENGINES[prefs.engine].name;
  $<HTMLInputElement>("q").placeholder = `Search ${ENGINES[prefs.engine].name} or type an address`;
  await Promise.all([renderTiles(), renderClosed(), renderPickup(), renderFocus()]);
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
  $("focus-start").addEventListener("click", async () => {
    const ok = await askPeer<boolean>(SOROS_ID, { type: "strata.focus.open" });
    if (!ok) $("focus-text").textContent = "Open Soros from the toolbar (Ctrl Shift S) to start";
  });
  tick();
  setInterval(tick, 1000);
  setInterval(() => void renderFocus(), 60_000);
  await render();
  $("q").focus();
}

void main();
