// The save card at the top of the sidebar (design/spec/03, screen 11-save). The page is already saved
// when the card appears; every change applies at once. Enter, Esc, a click outside and Done all keep the
// bookmark: there is no Cancel, and the card does not time out.

import { META_KEY, normalizeMeta } from "./library";
import { flattenLib, fold, groupPaths, parsePath, type Lib } from "./libview";
import { CARD_KEY, RECENT_KEY, libOp, type CardPlace, type CardState, type Dest, type SaveCard } from "./libproto";
import { SYNC_STATE_KEY, type BNode } from "./sync";
import type { Color } from "./model";
import { h, icon } from "../../shared/ui";

interface Deps {
  windowId: () => number;
  flash: (text: string, undo?: () => void) => void;
  /** Which cards this page shows (default: the sidebar's). */
  place?: CardPlace;
  /** Called when the card closes (the popup closes itself). */
  closed?: () => void;
}

let deps: Deps;
let shownAt = 0;
let current: SaveCard | null = null;
let picking = false;
/** What was typed into the card, kept across redraws while the writes catch up. */
let draft: { id: string; title?: string; note?: string } = { id: "" };

const box = () => document.getElementById("card")!;

async function readLib(): Promise<{ lib: Lib; recent: string[]; note: string }> {
  const got = await chrome.storage.local.get([META_KEY, SYNC_STATE_KEY, RECENT_KEY]);
  const meta = normalizeMeta(got[META_KEY]);
  const map = (got[SYNC_STATE_KEY] as { map?: Record<string, string> } | undefined)?.map ?? {};
  const tree = (await chrome.bookmarks.getTree()) as BNode[];
  return { lib: flattenLib(tree, map, meta), recent: (got[RECENT_KEY] as string[] | undefined) ?? [], note: current ? meta[current.sid]?.note ?? "" : "" };
}

export function initCard(d: Deps): void {
  deps = d;
  void chrome.storage.session.get(CARD_KEY).then((got) => show(got[CARD_KEY] as CardState | undefined));
  chrome.storage.session.onChanged.addListener((c) => {
    if (CARD_KEY in c) show(c[CARD_KEY].newValue as CardState | undefined);
  });
  // A click anywhere outside the card keeps the bookmark and closes the card.
  document.addEventListener("pointerdown", (e) => {
    if (current && !box().contains(e.target as Node) && !(e.target as HTMLElement).closest?.(".st-menu")) void done();
  }, true);
}

export function cardOpen(): boolean {
  return !!current;
}

function show(c: CardState | undefined): void {
  if (c && (c.place ?? "panel") !== (deps.place ?? "panel")) return;
  if (!c) {
    const was = !!current;
    current = null;
    box().replaceChildren();
    box().hidden = true;
    if (was) deps.closed?.();
    return;
  }
  if (c.windowId !== undefined && c.windowId !== deps.windowId()) return;
  if ("error" in c) {
    if (c.at !== shownAt) deps.flash(c.error);
    shownAt = c.at;
    void chrome.storage.session.remove(CARD_KEY);
    return;
  }
  const fresh = c.at !== shownAt || c.id !== current?.id;
  shownAt = c.at;
  current = c;
  if (fresh) picking = false;
  void render(fresh);
}

async function done(): Promise<void> {
  current = null;
  box().replaceChildren();
  box().hidden = true;
  await chrome.storage.session.remove(CARD_KEY);
  deps.closed?.();
}

function pathName(path: string[]): string {
  return path.length ? path[path.length - 1] : "Unsorted";
}

function debounce<A extends unknown[]>(fn: (...a: A) => void, ms: number): ((...a: A) => void) & { flush(): void } {
  let t: ReturnType<typeof setTimeout> | undefined;
  let last: A | null = null;
  const f = (...a: A) => {
    last = a;
    clearTimeout(t);
    t = setTimeout(() => {
      last = null;
      fn(...a);
    }, ms);
  };
  f.flush = () => {
    clearTimeout(t);
    if (last) fn(...last);
    last = null;
  };
  return f;
}

async function moveTo(dest: Dest): Promise<void> {
  const c = current;
  if (!c) return;
  const res = await libOp({ op: "move", ids: [c.id], dest });
  if (!res.ok) {
    deps.flash("Couldn't move it");
    return;
  }
  const { lib } = await readLib();
  const p = lib.byId.get(c.id);
  const next: SaveCard = { ...c, path: p?.path ?? [], already: c.already };
  await chrome.storage.session.set({ [CARD_KEY]: next });
}

async function render(focusNote: boolean): Promise<void> {
  const c = current;
  if (!c) return;
  const { lib, recent, note } = await readLib();
  if (current !== c) return;
  const el = box();
  el.hidden = false;

  const rename = debounce((v: string) => void libOp({ op: "rename", id: c.id, title: v.trim() || c.url }), 400);
  const setNote = debounce((v: string) => void libOp({ op: "meta", sid: c.sid, patch: { note: v.trim() || null } }), 400);

  const head = h(
    "div",
    { className: "st-save-head" },
    icon("check", 15),
    h("span", { className: "st-grow st-ellipsis", id: "card-title", textContent: `${c.already ? "Already in" : "Saved to"} ${pathName(c.path)}` }),
    h("span", { className: "st-kbd", textContent: "Esc" }),
  );
  if (draft.id !== c.id) draft = { id: c.id };
  const name = h("input", { type: "text", value: draft.title ?? c.title, attrs: { "aria-label": "Name" } });
  const why = h("input", { type: "text", value: draft.note ?? note, placeholder: "A reason, for later", attrs: { "aria-label": "Why keep it?" } });
  for (const [input, fn] of [[name, rename], [why, setNote]] as const) {
    input.addEventListener("input", () => {
      if (input === name) draft.title = input.value;
      else draft.note = input.value;
      fn(input.value);
    });
    input.addEventListener("focus", () => input.parentElement?.classList.add("is-focus-in"));
    input.addEventListener("blur", () => {
      input.parentElement?.classList.remove("is-focus-in");
      fn.flush();
    });
  }
  const field = (label: string, input: HTMLInputElement) =>
    h("label", { className: "st-field" }, h("span", { className: "st-label", textContent: label }), h("span", { className: "st-input" }, input));

  // Where: the tab's group, up to two recent destinations, Unsorted, then type to find or create.
  const opts: { label: string; path: string[]; color: Color; note?: string; dest: Dest }[] = [];
  const same = (a: string[], b: string[]) => a.length === b.length && a.every((x, i) => x === b[i]);
  if (c.tabPath?.length) opts.push({ label: c.tabPath.join(" / "), path: c.tabPath, color: c.tabColors?.[c.tabPath.length - 1] ?? "grey", note: "this tab's group", dest: { path: c.tabPath, colors: c.tabColors } });
  const paths = groupPaths(lib);
  for (const sid of recent) {
    if (opts.length >= (c.tabPath?.length ? 3 : 2)) break;
    const g = paths.find((p) => p.sid === sid);
    if (g && !opts.some((o) => same(o.path, g.path))) opts.push({ label: g.path.join(" / "), path: g.path, color: g.color, dest: { folderId: g.id } });
  }
  if (c.path.length && !opts.some((o) => same(o.path, c.path))) {
    const g = paths.find((p) => same(p.path, c.path));
    if (g) opts.unshift({ label: g.path.join(" / "), path: g.path, color: g.color, dest: { folderId: g.id } });
  }
  opts.push({ label: "Unsorted", path: [], color: "grey", dest: { unsorted: true } });

  const pick = h("div", { className: "st-pick", attrs: { role: "listbox", "aria-label": "Group" } });
  const row = (label: string, color: Color, selected: boolean, kbd: string, onPick: () => void) => {
    const b = h(
      "button",
      { type: "button", className: `st-pick-row st-g-${color}`, attrs: { role: "option", "aria-selected": String(selected) } },
      h("span", { className: "st-dot" }),
      h("span", { className: "st-grow st-ellipsis", textContent: label }),
      h("span", { className: "st-kbd", textContent: kbd }),
    );
    b.addEventListener("click", onPick);
    return b;
  };
  const fillPick = (filter: string | null) => {
    pick.replaceChildren();
    if (filter === null) {
      for (const o of opts) pick.append(row(o.label, o.color, same(o.path, c.path), o.note ?? "", () => void moveTo(o.dest)));
      const find = h("button", { type: "button", className: "st-pick-row" }, icon("search", 14), h("span", { className: "st-grow", textContent: "Type to find or create a group" }));
      find.addEventListener("click", () => {
        picking = true;
        fillPick("");
      });
      pick.append(find);
      return;
    }
    const input = h("input", { type: "text", value: filter, placeholder: "Group name, or A / B", attrs: { "aria-label": "Find or create a group" } });
    const wrap = h("span", { className: "st-input is-focus-in" }, icon("search", 14), input);
    pick.append(wrap);
    const list = h("div", { className: "st-pick" });
    pick.append(list);
    const update = () => {
      const q = fold(input.value.trim());
      list.replaceChildren();
      const hits = paths.filter((p) => !q || fold(p.path.join(" / ")).includes(q)).slice(0, 8);
      for (const g of hits) list.append(row(g.path.join(" / "), g.color, same(g.path, c.path), "", () => void moveTo({ folderId: g.id })));
      const typed = parsePath(input.value);
      if (typed.length && !paths.some((p) => same(p.path, typed))) {
        list.append(row(`Create “${typed.join(" / ")}”`, "grey", false, "Enter", () => void moveTo({ path: typed })));
      }
    };
    input.addEventListener("input", update);
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        e.stopPropagation();
        list.querySelector<HTMLButtonElement>("button")?.click();
      }
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        picking = false;
        fillPick(null);
      }
    });
    update();
    input.focus();
  };
  fillPick(picking ? "" : null);

  const remove = h("button", { type: "button", className: "st-btn st-btn-quiet", textContent: "Remove" });
  remove.addEventListener("click", async () => {
    await done();
    const res = await libOp({ op: "delete", ids: [c.id], purge: true });
    deps.flash(res.ok ? "Removed from the library" : "Couldn't remove it");
  });
  const foot = h("div", { className: "st-save-foot" }, remove, h("span", { className: "st-grow" }));
  if (c.tabId !== undefined) {
    const close = h("button", { type: "button", className: "st-btn", textContent: "Close tab" });
    close.addEventListener("click", async () => {
      rename.flush();
      setNote.flush();
      await chrome.tabs.remove(c.tabId!).catch(() => {});
      await done();
    });
    foot.append(close);
  }
  const ok = h("button", { type: "button", className: "st-btn st-btn-primary", textContent: "Done" });
  ok.addEventListener("click", () => {
    rename.flush();
    setNote.flush();
    void done();
  });
  foot.append(ok);

  const parts: HTMLElement[] = [head, field("Name", name), field("Why keep it?", why)];
  if (c.others.length) parts.push(h("span", { className: "st-muted st-card-also", textContent: `Also in ${c.others.map(pathName).join(", ")}` }));
  parts.push(h("div", { className: "st-field" }, h("span", { className: "st-label", textContent: "Where" }), pick), foot);
  const card = h("div", { className: "st-save st-save-side", attrs: { role: "dialog", "aria-labelledby": "card-title" } }, ...parts);
  card.addEventListener("keydown", (e) => {
    const t = e.target as HTMLElement;
    if (e.key === "Escape" || (e.key === "Enter" && (t === name || t === why))) {
      e.preventDefault();
      e.stopPropagation();
      rename.flush();
      setNote.flush();
      void done();
    }
  });
  el.replaceChildren(card);
  if (focusNote && !picking) why.focus();
}
