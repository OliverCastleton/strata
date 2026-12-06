// The toolbar popup for distraction-free YouTube.

import { OPTIONS, UNHOOK_KEY, normalizeUnhook, type Unhook } from "./unhook";
import { applyKit, h, layersMark } from "../../shared/ui";

let state: Unhook;
const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

async function save(u: Unhook): Promise<void> {
  state = u;
  await chrome.storage.local.set({ [UNHOOK_KEY]: u });
  render();
}

function render(): void {
  $<HTMLInputElement>("on").checked = state.on;
  $("options").classList.toggle("is-off", !state.on);
  $("options").replaceChildren(
    ...OPTIONS.map((o) => {
      const input = h("input", { type: "checkbox", checked: state.hide[o.id], attrs: { "aria-label": `Hide ${o.label}` } });
      input.addEventListener("change", () => void save({ ...state, hide: { ...state.hide, [o.id]: input.checked } }));
      return h(
        "label",
        { className: "uh-row" },
        h("span", { className: "uh-text" }, h("span", { className: "uh-label", textContent: o.label }), o.hint ? h("span", { className: "uh-hint", textContent: o.hint }) : null),
        h("span", { className: "uh-switch" }, input, h("span")),
      );
    }),
  );
}

async function main(): Promise<void> {
  await applyKit();
  state = normalizeUnhook((await chrome.storage.local.get(UNHOOK_KEY))[UNHOOK_KEY]);
  $("mark").append(layersMark(16));
  $<HTMLInputElement>("on").addEventListener("change", (e) => void save({ ...state, on: (e.target as HTMLInputElement).checked }));
  $("open-home").addEventListener("click", (e) => {
    e.preventDefault();
    void chrome.tabs.create({ url: chrome.runtime.getURL("yt.html") });
    close();
  });
  render();
}

void main();
