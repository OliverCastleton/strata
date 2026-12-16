// Content script on https://duckduckgo.com/* (design/spec/06): Strata's look for the results page, with the
// library box, "Saved in" chips, site rules and the Tune panel. Fail safe: nothing changes unless results
// are found with the selectors in serp-selectors.ts, and "Use DuckDuckGo's look" turns it all off.
// Our boxes live in closed shadow roots. Library data never goes into the page outside them.

import { SEL } from "./serp-selectors";
import { PALETTES, type SerpPalette } from "./serp-palette";
import { normalizePrefs } from "../../shared/ui";
import { omarchyTokens, type OmarchyPalette } from "../../shared/omarchy";
import {
  DEFAULT_SERP, SERP_KEY, SERP_MATCH, SERP_SWITCH, arrange, ddgParams, hostOf, normalizeSerp, ruleCounts, ruleFor, toggleRule,
  type RuleMode, type SerpPrefs,
} from "./serp-core";

const UI_KEY = "strata.ui";
const HOST_ATTR = "data-strata";

let prefs: SerpPrefs = DEFAULT_SERP;
let skin = "dune";
let themePref = "system";
let omarchy: OmarchyPalette | undefined;
let found = 0;
let showHidden = false;
let match: MatchReply | null = null;
let matchKey = "";

interface MatchReply {
  library: { title: string; url: string; path: string[]; note?: string; tabId?: number }[];
  saved: Record<string, string>;
}

const dark = () =>
  skin === "omarchy" && omarchy ? !omarchy.light : themePref === "system" ? matchMedia("(prefers-color-scheme: dark)").matches : themePref === "dark";
const palette = (): SerpPalette => {
  const theme = dark() ? "dark" : "light";
  if (skin === "omarchy" && omarchy) {
    const t = omarchyTokens(omarchy);
    const pick = (k: string) => t[`--st-${k}`];
    return {
      ...PALETTES.slate[theme],
      page: pick("page"), surface: pick("surface"), raised: pick("raised"), text: pick("text"), "text-2": pick("text-2"),
      "text-3": pick("text-3"), accent: pick("accent"), "accent-text": pick("accent-text"), border: pick("border"),
      "border-strong": pick("border-strong"), hover: pick("hover"), "on-accent": pick("on-accent"),
    };
  }
  return (PALETTES[skin] ?? PALETTES.dune)[theme];
};

// ---------------------------------------------------------------- layer 1: DuckDuckGo's own settings

/**
 * DuckDuckGo applies its documented settings parameters from the address. If ours are missing, reload once
 * with them (once per tab and settings, so a page that drops them can never loop).
 */
function ensureParams(): boolean {
  const u = new URL(location.href);
  if (!u.searchParams.get("q") || u.pathname !== "/") return false;
  const want = prefs.off ? ddgParams(DEFAULT_SERP, null, null) : ddgParams(prefs, palette(), dark() ? "dark" : "light");
  if (prefs.off) {
    // Off: drop our colour parameters, keep everything else as DuckDuckGo has it.
    let changed = false;
    for (const k of ["kae", "k7", "k8", "k9", "kx", "kaa", "kj"]) if (u.searchParams.has(k)) {
      u.searchParams.delete(k);
      changed = true;
    }
    for (const [k, v] of Object.entries(want)) if (u.searchParams.has(k) && u.searchParams.get(k) !== v) {
      u.searchParams.delete(k);
      changed = true;
    }
    if (changed) location.replace(u.toString());
    return changed;
  }
  const missing = Object.entries(want).filter(([k, v]) => u.searchParams.get(k) !== v);
  if (!missing.length) return false;
  const sig = `strata-params:${JSON.stringify(want)}:${u.searchParams.get("q")}`;
  if (sessionStorage.getItem(sig)) return false;
  sessionStorage.setItem(sig, "1");
  for (const [k, v] of missing) u.searchParams.set(k, v);
  location.replace(u.toString());
  return true;
}

// ---------------------------------------------------------------- layer 2: our stylesheet

function css(p: SerpPalette): string {
  // An attribute, not a class: DuckDuckGo replaces the html element's whole class list as it loads.
  const s = "html[data-strata-serp]";
  return `
${s} { --sx-page:${p.page}; --sx-surface:${p.surface}; --sx-raised:${p.raised}; --sx-text:${p.text}; --sx-text-2:${p["text-2"]}; --sx-text-3:${p["text-3"]};
  --sx-accent:${p.accent}; --sx-accent-text:${p["accent-text"]}; --sx-border:${p.border}; --sx-hover:${p.hover}; --sx-radius:${p["radius-lg"]}; color-scheme:${dark() ? "dark" : "light"}; }
${s} body { background: var(--sx-page) !important; color: var(--sx-text-2); }
${s} ${SEL.mainline} > ol { display: flex !important; flex-direction: column; }
${s} ${SEL.organic} ${SEL.title}, ${s} ${SEL.organic} ${SEL.title} span { color: var(--sx-text) !important; font-weight: 700; text-decoration: none; }
${s} ${SEL.organic} ${SEL.title}:hover span { color: var(--sx-accent-text) !important; text-decoration: underline; }
${s} ${SEL.organic} ${SEL.title}:visited span { color: var(--sx-text-3) !important; }
${s} ${SEL.organic} ${SEL.url}, ${s} ${SEL.organic} ${SEL.url} * { color: var(--sx-text-3) !important; }
${s} ${SEL.organic} ${SEL.snippet} { color: var(--sx-text-2) !important; line-height: 1.5; }
${s} ${SEL.organic} { position: relative; margin-bottom: 22px !important; }
${s}[data-sx-density="compact"] ${SEL.organic} { margin-bottom: 10px !important; }
${s}[data-sx-density="compact"] ${SEL.organic} ${SEL.snippet} { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
${s}[data-sx-layout="cards"] ${SEL.organic} ${SEL.article} { background: var(--sx-surface) !important; border: 1px solid var(--sx-border); border-radius: var(--sx-radius); padding: 10px 16px !important; }
${s}[data-sx-width="wide"] ${SEL.mainline} { max-width: 860px !important; }
${s}[data-sx-icons="off"] ${SEL.organic} ${SEL.article} img[width="16"], ${s}[data-sx-icons="off"] ${SEL.organic} ${SEL.article} img[height="16"] { display: none !important; }
${s} ${SEL.organic}.strata-hidden { display: none !important; }
${s} ${SEL.organic}[data-sx-higher] ${SEL.article} { box-shadow: inset 3px 0 0 var(--sx-accent); padding-left: 10px; }
`;
}

/** Shared styles inside our closed shadow roots. */
function boxCss(p: SerpPalette): string {
  return `
:host { all: initial; font: 13px/1.4 "Instrument Sans", "Segoe UI Variable Text", system-ui, sans-serif; color: ${p.text}; }
* { box-sizing: border-box; }
button { font: inherit; color: inherit; background: none; border: 0; cursor: pointer; padding: 0; }
.box { display: flex; flex-direction: column; gap: 4px; padding: 12px 14px; margin: 0 0 18px; border-radius: ${p["radius-lg"]}; border: 1px solid color-mix(in srgb, ${p.accent} 45%, transparent); background: ${p.surface}; max-width: 640px; }
.box.plain { border-color: ${p.border}; }
.head { display: flex; align-items: baseline; gap: 8px; font-weight: 700; }
.muted { color: ${p["text-3"]}; font-size: 12px; font-weight: 400; }
.hit { display: flex; flex-direction: column; text-align: left; padding: 6px 8px; margin: 0 -8px; border-radius: 8px; text-decoration: none; color: inherit; }
.hit:hover, .hit:focus-visible { background: ${p.hover}; outline: none; }
.hit b { font-weight: 600; color: ${p.text}; }
.hit span { color: ${p["text-3"]}; font-size: 12px; }
.open { color: ${p["accent-text"]}; font-size: 12px; font-weight: 600; }
.chip { display: inline-flex; align-items: center; height: 18px; padding: 0 7px; border-radius: 5px; font-size: 11px; font-weight: 700; color: ${p["accent-text"]}; background: color-mix(in srgb, ${p.accent} 14%, transparent); margin-left: 8px; vertical-align: middle; }
.more { width: 24px; height: 24px; border-radius: 6px; color: ${p["text-3"]}; display: inline-flex; align-items: center; justify-content: center; }
.more:hover, .more:focus-visible { background: ${p.hover}; color: ${p.text}; outline: none; }
.menu { position: absolute; right: 0; top: 26px; z-index: 50; min-width: 220px; padding: 4px; background: ${p.raised}; border: 1px solid ${p.border}; border-radius: 10px; box-shadow: 0 8px 28px rgb(0 0 0 / .25); }
.menu .mh { padding: 6px 10px 4px; font-size: 12px; color: ${p["text-3"]}; }
.menu button { display: flex; width: 100%; align-items: center; gap: 8px; height: 30px; padding: 0 10px; border-radius: 6px; text-align: left; }
.menu button:hover, .menu button:focus-visible { background: ${p.hover}; outline: none; }
.menu .tick { margin-left: auto; color: ${p["accent-text"]}; }
.menu hr { border: 0; border-top: 1px solid ${p.border}; margin: 4px 0; }
.line { color: ${p["text-3"]}; font-size: 12px; margin: -8px 0 18px; }
.line button { color: ${p["accent-text"]}; font-weight: 600; }
.rule { display: flex; justify-content: space-between; gap: 8px; text-align: left; padding: 3px 0; }
.rule:hover b { text-decoration: underline; }
.tunebtn { position: fixed; right: 18px; bottom: 18px; z-index: 2147483000; height: 34px; padding: 0 14px; border-radius: 999px; background: ${p.raised}; border: 1px solid ${p.border}; box-shadow: 0 4px 16px rgb(0 0 0 / .18); font-weight: 600; display: inline-flex; align-items: center; gap: 6px; }
.tune { position: fixed; right: 18px; bottom: 60px; z-index: 2147483000; width: 300px; display: flex; flex-direction: column; gap: 6px; padding: 14px 16px; background: ${p.raised}; border: 1px solid ${p.border}; border-radius: 16px; box-shadow: 0 12px 40px rgb(0 0 0 / .3); }
.opt { display: flex; align-items: center; gap: 8px; min-height: 30px; }
.opt > span:first-child { flex: 1; }
.seg { display: inline-flex; gap: 2px; padding: 2px; border-radius: 8px; background: ${p.page}; border: 1px solid ${p.border}; }
.seg button { height: 24px; padding: 0 9px; border-radius: 6px; font-size: 12px; color: ${p["text-3"]}; }
.seg button[aria-pressed="true"] { background: ${p.raised}; color: ${p.text}; font-weight: 700; }
.sw { position: relative; width: 34px; height: 20px; border-radius: 999px; box-shadow: inset 0 0 0 1px ${p["text-3"]}; }
.sw::after { content: ""; position: absolute; top: 4px; left: 4px; width: 12px; height: 12px; border-radius: 999px; background: ${p["text-3"]}; }
.sw[aria-checked="true"] { background: ${p.accent}; box-shadow: none; }
.sw[aria-checked="true"]::after { left: 18px; background: ${p["on-accent"]}; }
`;
}

/** A host element with a closed shadow root. */
function host(kind: string, tag = "div"): { el: HTMLElement; root: ShadowRoot } {
  const el = document.createElement(tag);
  el.setAttribute(HOST_ATTR, kind);
  const root = el.attachShadow({ mode: "closed" });
  const st = document.createElement("style");
  st.textContent = boxCss(palette());
  root.append(st);
  return { el, root };
}

function mk<K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, string> = {}, ...kids: (Node | string | null)[]): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === "text") e.textContent = v;
    else if (k === "class") e.className = v;
    else e.setAttribute(k, v);
  }
  for (const k of kids) if (k !== null) e.append(k);
  return e;
}

// ---------------------------------------------------------------- results

interface Result {
  li: HTMLElement;
  url: string;
  title: string;
  host: string;
}

function results(): Result[] {
  const out: Result[] = [];
  for (const li of document.querySelectorAll<HTMLElement>(SEL.organic)) {
    const a = li.querySelector<HTMLAnchorElement>(SEL.title);
    if (!a || !/^https?:/i.test(a.href)) continue;
    out.push({ li, url: a.href, title: (a.textContent ?? "").trim(), host: hostOf(a.href) });
  }
  return out;
}

function query(): string {
  return new URL(location.href).searchParams.get("q") ?? "";
}

function clearAll(): void {
  document.documentElement.removeAttribute("data-strata-serp");
  for (const a of ["data-sx-layout", "data-sx-density", "data-sx-width", "data-sx-icons"]) document.documentElement.removeAttribute(a);
  document.querySelectorAll(`[${HOST_ATTR}]`).forEach((e) => e.remove());
  document.querySelectorAll<HTMLElement>(".strata-hidden, [data-sx-higher]").forEach((e) => {
    e.classList.remove("strata-hidden");
    e.removeAttribute("data-sx-higher");
  });
  document.querySelectorAll<HTMLElement>(`${SEL.mainline} > ol > li`).forEach((li) => (li.style.order = ""));
  document.getElementById("strata-serp-style")?.remove();
}

async function getMatch(list: Result[]): Promise<MatchReply | null> {
  const key = JSON.stringify([query(), list.map((r) => r.url)]);
  if (key === matchKey) return match;
  matchKey = key;
  try {
    match = await chrome.runtime.sendMessage({ type: SERP_MATCH, query: query(), urls: list.map((r) => r.url) });
  } catch {
    match = null;
  }
  return match;
}

let applying = false;
async function apply(): Promise<void> {
  if (applying) return;
  applying = true;
  try {
    if (prefs.off) {
      clearAll();
      tuneButton();
      return;
    }
    const list = results();
    found = list.length;
    if (!list.length) {
      // Nothing recognisable: DuckDuckGo stays exactly as it is. The off switch is also in the sidebar's
      // skin menu.
      clearAll();
      return;
    }
    const html = document.documentElement;
    html.setAttribute("data-strata-serp", "");
    html.setAttribute("data-sx-layout", prefs.layout);
    html.setAttribute("data-sx-density", prefs.density);
    html.setAttribute("data-sx-width", prefs.width);
    html.setAttribute("data-sx-icons", prefs.icons ? "on" : "off");
    let style = document.getElementById("strata-serp-style");
    if (!style) {
      style = document.createElement("style");
      style.id = "strata-serp-style";
      document.head.append(style);
    }
    const text = css(palette());
    if (style.textContent !== text) style.textContent = text;

    applyRules(list);
    const m = await getMatch(list);
    libraryBox(list, m);
    savedChips(list, m);
    moreButtons(list);
    tuneButton();
  } finally {
    applying = false;
  }
}

/** Site rules on organic results only, with flex order (no moving DuckDuckGo's own nodes). */
function applyRules(list: Result[]): void {
  const ol = list[0].li.parentElement;
  if (!ol) return;
  const items = Array.from(ol.children) as HTMLElement[];
  const firstOrganic = items.indexOf(list[0].li);
  items.forEach((li, i) => {
    if (!(li as HTMLElement).hasAttribute(HOST_ATTR)) li.style.order = String(i * 10);
  });
  const { order, hidden, higher } = arrange(list.map((r) => r.host), prefs.rules);
  // Higher ones go just above the first organic result, lower ones after everything.
  higher.forEach((idx, k) => {
    list[idx].li.style.order = String(firstOrganic * 10 - 5 + k * 0.01);
    list[idx].li.setAttribute("data-sx-higher", "");
  });
  const lowStart = items.length * 10;
  order.forEach((idx, k) => {
    const r = ruleFor(list[idx].host, prefs.rules);
    if (r?.mode === "lower") list[idx].li.style.order = String(lowStart + k);
    if (r?.mode !== "higher") list[idx].li.removeAttribute("data-sx-higher");
  });
  list.forEach((r, i) => r.li.classList.toggle("strata-hidden", hidden.includes(i) && !showHidden));

  // "2 results hidden · show"
  const section = ol.parentElement;
  let line = section?.querySelector<HTMLElement>(`:scope > [${HOST_ATTR}="hidden-line"]`) ?? null;
  if (!hidden.length) {
    line?.remove();
    return;
  }
  if (!line && section) {
    const h = host("hidden-line");
    line = h.el;
    (line as HTMLElement & { _root?: ShadowRoot })._root = h.root;
    section.insertBefore(line, ol.nextSibling);
  }
  const root = (line as HTMLElement & { _root?: ShadowRoot })?._root;
  if (!root) return;
  root.querySelector(".line")?.remove();
  const btn = mk("button", { text: showHidden ? "hide again" : "show" });
  btn.addEventListener("click", () => {
    showHidden = !showHidden;
    void apply();
  });
  root.append(mk("div", { class: "line" }, `${hidden.length} result${hidden.length === 1 ? "" : "s"} hidden by your site rules · `, btn));
}

/** "From your library · added by Strata" and "Your site rules", above the results. */
function libraryBox(list: Result[], m: MatchReply | null): void {
  const ol = list[0].li.parentElement;
  const section = ol?.parentElement;
  if (!ol || !section) return;
  let el = section.querySelector<HTMLElement>(`:scope > [${HOST_ATTR}="library"]`);
  const hits = prefs.library ? m?.library ?? [] : [];
  const counts = ruleCounts(list.map((r) => r.host), prefs.rules);
  const shownRules = prefs.rules.filter((r) => counts.has(r.host));
  if (!hits.length && !shownRules.length) {
    el?.remove();
    return;
  }
  const sig = JSON.stringify([hits, shownRules, [...counts]]);
  if (el?.dataset.sig === sig) return;
  el?.remove();
  const h = host("library");
  el = h.el;
  el.dataset.sig = sig;
  if (hits.length) {
    const box = mk("div", { class: "box" }, mk("div", { class: "head" }, "From your library", mk("span", { class: "muted", text: "added by Strata" })), mk("div", { class: "muted", text: "Matched on this computer." }));
    for (const x of hits) {
      const a = mk("a", { class: "hit", href: x.url },
        mk("b", { text: x.title || x.url }),
        mk("span", { text: [x.note ? `“${x.note}”` : "", x.path.length ? x.path.join(" / ") : "Unsorted"].filter(Boolean).join(" · ") }),
        x.tabId !== undefined ? mk("span", { class: "open", text: "Open in a tab now" }) : null);
      if (x.tabId !== undefined) {
        a.addEventListener("click", (e) => {
          e.preventDefault();
          void chrome.runtime.sendMessage({ type: SERP_SWITCH, tabId: x.tabId });
        });
      }
      box.append(a);
    }
    h.root.append(box);
  }
  if (shownRules.length) {
    const box = mk("div", { class: "box plain" }, mk("div", { class: "head" }, "Your site rules"));
    for (const r of shownRules) {
      const n = counts.get(r.host) ?? 0;
      const b = mk("button", { class: "rule", title: "Remove this rule" }, mk("b", { text: r.host }), mk("span", { class: "muted", text: r.mode === "hide" ? `hidden (${n})` : r.mode }));
      b.addEventListener("click", () => {
        if (b.dataset.confirm) void saveRules(prefs.rules.filter((x) => x.host !== r.host));
        else {
          b.dataset.confirm = "1";
          b.lastElementChild!.textContent = "remove?";
        }
      });
      box.append(b);
    }
    h.root.append(box);
  }
  section.insertBefore(el, ol);
}

function savedChips(list: Result[], m: MatchReply | null): void {
  for (const r of list) {
    const group = m?.saved[r.url];
    const art = r.li.querySelector<HTMLElement>(SEL.title)?.parentElement ?? r.li;
    let chip = art.querySelector<HTMLElement>(`[${HOST_ATTR}="chip"]`);
    if (!group) {
      chip?.remove();
      continue;
    }
    if (chip?.dataset.group === group) continue;
    chip?.remove();
    const h = host("chip", "span");
    h.el.dataset.group = group;
    h.root.append(mk("span", { class: "chip", text: `Saved in ${group}` }));
    art.append(h.el);
  }
}

// ---------------------------------------------------------------- "…" menu per result (spec 02)

function moreButtons(list: Result[]): void {
  for (const r of list) {
    if (r.li.querySelector(`[${HOST_ATTR}="more"]`)) continue;
    const h = host("more");
    h.el.style.cssText = "position:absolute;top:0;right:-30px;";
    const btn = mk("button", { class: "more", title: "Strata: site rules and saving", "aria-label": "More for this result", "aria-haspopup": "menu" }, "⋯");
    const wrap = mk("div", { style: "position:relative" }, btn);
    h.root.append(wrap);
    btn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      const open = wrap.querySelector(".menu");
      if (open) return open.remove();
      wrap.append(resultMenu(r, () => wrap.querySelector(".menu")?.remove()));
      (wrap.querySelector(".menu button") as HTMLElement | null)?.focus();
    });
    r.li.append(h.el);
  }
}

function resultMenu(r: Result, close: () => void): HTMLElement {
  const rule = prefs.rules.find((x) => x.host === r.host)?.mode;
  const menu = mk("div", { class: "menu", role: "menu" }, mk("div", { class: "mh", text: r.host }));
  const item = (label: string, fn: () => void, tick = false) => {
    const b = mk("button", { role: "menuitem" }, label, tick ? mk("span", { class: "tick", text: "✓" }) : null);
    b.addEventListener("click", () => {
      fn();
      close();
    });
    menu.append(b);
  };
  const set = (mode: RuleMode) => () => void saveRules(toggleRule(prefs.rules, r.host, mode));
  item("Show this site higher", set("higher"), rule === "higher");
  item("Show it lower", set("lower"), rule === "lower");
  item("Hide this site", set("hide"), rule === "hide");
  menu.append(mk("hr"));
  item("Save this result", () => void chrome.runtime.sendMessage({ type: "strata.library.op", req: { op: "save", url: r.url, title: r.title } }));
  item("Copy address", () => void navigator.clipboard.writeText(r.url).catch(() => {}));
  menu.addEventListener("keydown", (e) => {
    const items = Array.from(menu.querySelectorAll<HTMLElement>("button"));
    const i = items.indexOf(e.target as HTMLElement);
    if (e.key === "Escape") close();
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      items[(i + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length]?.focus();
    }
  });
  return menu;
}

async function saveRules(rules: typeof prefs.rules): Promise<void> {
  prefs = { ...prefs, rules };
  await chrome.storage.local.set({ [SERP_KEY]: prefs });
}

// ---------------------------------------------------------------- Tune panel

let tuneOpen = false;
function tuneButton(): void {
  let el = document.querySelector<HTMLElement>(`[${HOST_ATTR}="tune"]`);
  const sig = JSON.stringify([prefs, tuneOpen, found, skin, dark(), omarchy?.name, omarchy?.accent, omarchy?.background]);
  if (el?.dataset.sig === sig) return;
  el?.remove();
  const h = host("tune");
  el = h.el;
  el.dataset.sig = sig;
  const btn = mk("button", { class: "tunebtn", "aria-expanded": String(tuneOpen), title: "Strata: tune this page" }, "Tune");
  btn.addEventListener("click", () => {
    tuneOpen = !tuneOpen;
    tuneButton();
  });
  h.root.append(btn);
  if (tuneOpen) h.root.append(tunePanel());
  document.body.append(el);
}

function tunePanel(): HTMLElement {
  const panel = mk("div", { class: "tune", role: "dialog", "aria-label": "Tune" });
  const seg = <K extends "layout" | "density" | "width">(label: string, key: K, opts: [SerpPrefs[K], string][], reload = false) => {
    const s = mk("span", { class: "seg" });
    for (const [v, name] of opts) {
      const b = mk("button", { "aria-pressed": String(prefs[key] === v), text: name });
      b.addEventListener("click", () => void change({ [key]: v } as Partial<SerpPrefs>, reload));
      s.append(b);
    }
    panel.append(mk("div", { class: "opt" }, mk("span", { text: label }), s));
  };
  const sw = (label: string, on: boolean, fn: (v: boolean) => void) => {
    const b = mk("button", { class: "sw", role: "switch", "aria-checked": String(on), "aria-label": label });
    b.addEventListener("click", () => fn(!on));
    panel.append(mk("div", { class: "opt" }, mk("span", { text: label }), b));
  };
  panel.append(mk("div", { class: "head" }, "Tune", mk("span", { class: "muted", text: prefs.off ? "off" : found ? `${found} results styled` : "results not recognised, page left as is" })));
  if (!prefs.off) {
    seg("Layout", "layout", [["list", "List"], ["cards", "Cards"]]);
    seg("Density", "density", [["airy", "Airy"], ["compact", "Compact"]]);
    seg("Width", "width", [["column", "Column"], ["wide", "Wide"]], true);
    sw("Full addresses", prefs.fullUrls, (v) => void change({ fullUrls: v }, true));
    sw("Site icons", prefs.icons, (v) => void change({ icons: v }, true));
    sw("Your library beside results", prefs.library, (v) => void change({ library: v }));
    sw("Ads (DuckDuckGo's own setting)", prefs.ads, (v) => void change({ ads: v }, true));
  }
  sw("Use DuckDuckGo's look", prefs.off, (v) => void change({ off: v }, true));
  return panel;
}

async function change(patch: Partial<SerpPrefs>, reload = false): Promise<void> {
  prefs = normalizeSerp({ ...prefs, ...patch });
  await chrome.storage.local.set({ [SERP_KEY]: prefs });
  if (patch.off === true) clearAll();
  if (reload) ensureParams();
}

// ---------------------------------------------------------------- start

function onDom(): void {
  void apply();
  let t: ReturnType<typeof setTimeout> | undefined;
  // DuckDuckGo loads results with JavaScript and replaces them on "More results": re-apply, debounced,
  // ignoring changes that are only our own boxes.
  new MutationObserver((muts) => {
    const ours = muts.every((m) => [...m.addedNodes, ...m.removedNodes].every((n) => n instanceof HTMLElement && n.hasAttribute(HOST_ATTR)) || (m.target instanceof HTMLElement && !!m.target.closest(`[${HOST_ATTR}]`)));
    if (ours) return;
    clearTimeout(t);
    t = setTimeout(() => void apply(), 150);
  }).observe(document.body, { childList: true, subtree: true });
  addEventListener("popstate", () => void apply());
}

async function start(): Promise<void> {
  const got = await chrome.storage.local.get([SERP_KEY, UI_KEY]);
  prefs = normalizeSerp(got[SERP_KEY]);
  const ui = normalizePrefs(got[UI_KEY]);
  skin = ui.skin;
  themePref = ui.theme;
  omarchy = ui.palette;
  if (ensureParams()) return;
  chrome.storage.onChanged.addListener((c, area) => {
    if (area !== "local") return;
    if (c[SERP_KEY]) prefs = normalizeSerp(c[SERP_KEY].newValue);
    if (c[UI_KEY]) {
      const u = normalizePrefs(c[UI_KEY].newValue);
      skin = u.skin;
      themePref = u.theme;
      omarchy = u.palette;
      document.getElementById("strata-serp-style")?.remove();
      document.querySelectorAll(`[${HOST_ATTR}]`).forEach((e) => e.remove());
    }
    if (c[SERP_KEY] || c[UI_KEY]) void apply();
  });
  if (document.body) onDom();
  else addEventListener("DOMContentLoaded", onDom, { once: true });
}

void start();
