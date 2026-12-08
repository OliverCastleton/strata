// Context menus for the sidebar, usable with the mouse and the keyboard alone (design/spec/02).
// Arrow keys move (wrapping), Home/End, Right or Enter opens a submenu, Left closes it, Enter runs,
// Esc closes one level, a letter jumps to the next item starting with it. Focus moves into the menu on
// open and goes back to where it came from on close.

import { COLORS, type Color } from "./model";
import { nextItem, typeAhead } from "./tree";
import { h, icon, type IconName } from "../../shared/ui";

export type MenuEntry =
  | {
      label: string;
      icon?: IconName;
      action?: () => void;
      submenu?: () => MenuEntry[];
      danger?: boolean;
      /** Shows a tick and makes it a checkbox item. */
      checked?: boolean;
      kbd?: string;
      /** Indent level, for nested group paths. */
      indent?: number;
    }
  | { sep: true }
  | { head: string; sub?: string; color?: Color }
  | { swatches: Color; pick: (c: Color) => void };

interface Open {
  el: HTMLElement;
  /** Focusable things in order: menu items, and the swatch row as one stop; null for separators/heads. */
  stops: (HTMLElement | null)[];
  labels: (string | null)[];
  sel: number;
  /** The item in the parent menu that opened this one. */
  from?: HTMLElement;
}

const stack: Open[] = [];
let returnTo: (() => void) | null = null;

export function menuOpen(): boolean {
  return stack.length > 0;
}

/** Close menus from `level` up. Closing the last one returns focus. */
export function closeMenu(level = 0, refocus = true): void {
  while (stack.length > level) stack.pop()!.el.remove();
  if (level === 0 && returnTo) {
    const back = returnTo;
    returnTo = null;
    if (refocus) back();
  }
}

function select(m: Open, i: number, focus = true): void {
  m.stops.forEach((s, j) => s?.classList.toggle("is-selected", j === i && s.classList.contains("st-menu-item")));
  m.sel = i;
  const s = m.stops[i];
  if (!s || !focus) return;
  if (s.classList.contains("st-swatches")) {
    (s.querySelector<HTMLElement>('[aria-checked="true"]') ?? s.querySelector<HTMLElement>("button"))?.focus();
  } else s.focus();
}

function place(el: HTMLElement, x: number, y: number, anchor?: DOMRect): void {
  const r = el.getBoundingClientRect();
  let left = x;
  if (left + r.width > innerWidth - 4) left = anchor ? anchor.left - r.width + 4 : innerWidth - r.width - 4;
  let top = y;
  if (top + r.height > innerHeight - 4) top = anchor ? Math.max(4, anchor.bottom - r.height + 4) : innerHeight - r.height - 4;
  el.style.left = Math.max(4, left) + "px";
  el.style.top = Math.max(4, top) + "px";
}

export interface OpenOpts {
  /** Select the first item (opened from the keyboard). */
  keyboard?: boolean;
  /** Called to put focus back when the whole menu closes. */
  onReturn?: () => void;
}

/** Open a menu at x, y (or beside `anchor` for a submenu). */
export function openMenu(x: number, y: number, entries: MenuEntry[], opts: OpenOpts = {}, level = 0, anchor?: DOMRect, from?: HTMLElement): void {
  closeMenu(level, false);
  if (level === 0) returnTo = opts.onReturn ?? null;
  const el = h("div", { className: "st-menu", attrs: { role: "menu", tabindex: "-1" }, dataset: { level: String(level) } });
  const m: Open = { el, stops: [], labels: [], sel: -1, from };

  for (const it of entries) {
    if ("sep" in it) {
      el.append(h("div", { className: "st-menu-sep", attrs: { role: "separator" } }));
      continue;
    }
    if ("head" in it) {
      el.append(
        h(
          "div",
          { className: "st-menu-head" },
          it.color ? h("span", { className: `st-group-swatch st-g-${it.color}` }) : null,
          h("span", { className: "st-grow st-ellipsis", textContent: it.head }),
          it.sub ? h("span", { className: "st-kbd", textContent: it.sub }) : null,
        ),
      );
      continue;
    }
    if ("swatches" in it) {
      const row = h("div", { className: "st-swatches", attrs: { role: "radiogroup", "aria-label": "Colour" } });
      const btns: HTMLButtonElement[] = [];
      for (const c of COLORS) {
        const on = c === it.swatches;
        const b = h("button", {
          type: "button", className: `st-swatch st-g-${c}`, title: c,
          attrs: { role: "radio", "aria-label": c, "aria-checked": String(on), "aria-pressed": String(on), tabindex: "-1" },
        }, h("i"));
        b.addEventListener("click", () => {
          closeMenu();
          it.pick(c);
        });
        btns.push(b);
        row.append(b);
      }
      row.addEventListener("keydown", (e) => {
        const i = btns.indexOf(document.activeElement as HTMLButtonElement);
        if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
          e.preventDefault();
          e.stopPropagation();
          btns[(i + (e.key === "ArrowRight" ? 1 : -1) + btns.length) % btns.length].focus();
        }
      });
      const idx = m.stops.length;
      row.addEventListener("mouseenter", () => select(m, idx, false));
      m.stops.push(row);
      m.labels.push(null);
      el.append(row);
      continue;
    }
    const role = it.checked !== undefined ? "menuitemcheckbox" : "menuitem";
    const attrs: Record<string, string> = { role, tabindex: "-1" };
    if (it.checked !== undefined) attrs["aria-checked"] = String(it.checked);
    if (it.submenu) attrs["aria-haspopup"] = "menu";
    const row = h(
      "button",
      { type: "button", className: "st-menu-item" + (it.danger ? " is-danger" : ""), attrs },
      it.icon ? icon(it.icon, 15) : h("span", { className: "st-menu-gap" }),
      h("span", { className: "st-grow st-ellipsis", textContent: it.label }),
      it.kbd ? h("span", { className: "st-kbd", textContent: it.kbd }) : null,
      it.checked ? h("span", { className: "st-check" }, icon("check", 14)) : null,
      it.submenu ? h("span", { className: "st-sub" }, icon("right", 13)) : null,
    );
    if (it.indent) row.style.paddingLeft = `calc(var(--st-space-4) + ${it.indent * 14}px)`;
    const idx = m.stops.length;
    const run = () => {
      if (it.submenu) {
        const r = row.getBoundingClientRect();
        openMenu(r.right - 4, r.top - 4, it.submenu(), { keyboard: true }, level + 1, r, row);
        return;
      }
      closeMenu();
      it.action?.();
    };
    (row as HTMLElement & { _run?: () => void })._run = run;
    row.addEventListener("click", (e) => {
      e.stopPropagation();
      run();
    });
    let t: ReturnType<typeof setTimeout> | undefined;
    row.addEventListener("mouseenter", () => {
      select(m, idx);
      if (it.submenu) {
        t = setTimeout(() => {
          const r = row.getBoundingClientRect();
          openMenu(r.right - 4, r.top - 4, it.submenu!(), {}, level + 1, r, row);
        }, 120);
      } else closeMenu(level + 1, false);
    });
    row.addEventListener("mouseleave", () => clearTimeout(t));
    m.stops.push(row);
    m.labels.push(it.label);
    el.append(row);
  }

  el.addEventListener("keydown", (e) => onKey(e, m, level));
  el.addEventListener("click", (e) => e.stopPropagation());
  el.addEventListener("contextmenu", (e) => e.preventDefault());
  document.body.append(el);
  place(el, x, y, anchor);
  stack.push(m);
  const first = nextItem(m.stops, -1, 1);
  if (opts.keyboard && m.stops[first]) select(m, first);
  else el.focus();
}

function onKey(e: KeyboardEvent, m: Open, level: number): void {
  if (stack[stack.length - 1] !== m) return;
  e.stopPropagation();
  const k = e.key;
  const cur = m.stops[m.sel] as (HTMLElement & { _run?: () => void }) | null | undefined;
  if (k === "ArrowDown" || k === "ArrowUp") {
    e.preventDefault();
    select(m, nextItem(m.stops, m.sel < 0 && k === "ArrowUp" ? 0 : m.sel, k === "ArrowDown" ? 1 : -1));
  } else if (k === "Home" || k === "End") {
    e.preventDefault();
    select(m, k === "Home" ? nextItem(m.stops, -1, 1) : nextItem(m.stops, 0, -1));
  } else if (k === "ArrowRight") {
    if (cur?.getAttribute("aria-haspopup")) {
      e.preventDefault();
      cur._run?.();
    }
  } else if (k === "ArrowLeft") {
    if (level > 0) {
      e.preventDefault();
      const from = m.from;
      closeMenu(level, false);
      from?.focus();
    }
  } else if (k === "Enter" || k === " ") {
    e.preventDefault();
    if (cur?.classList.contains("st-swatches")) (document.activeElement as HTMLElement | null)?.click();
    else cur?._run?.();
  } else if (k === "Escape") {
    e.preventDefault();
    if (level > 0) {
      const from = m.from;
      closeMenu(level, false);
      from?.focus();
    } else closeMenu();
  } else if (k === "Tab") {
    e.preventDefault();
    closeMenu();
  } else if (k.length === 1 && /\S/.test(k) && !e.ctrlKey && !e.metaKey && !e.altKey) {
    e.preventDefault();
    select(m, typeAhead(m.labels, m.sel, k));
  }
}

document.addEventListener("click", () => closeMenu(0, false));
window.addEventListener("blur", () => closeMenu(0, false));
