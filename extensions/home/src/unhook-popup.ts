// The toolbar popup for distraction-free YouTube.

import { OPTIONS, UNHOOK_KEY, normalizeUnhook, showSuggestions, suggestionsShown, untilText, type Unhook } from "./unhook";
import { applyKit, h, layersMark } from "../../shared/ui";

let state: Unhook;
const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

async function save(u: Unhook): Promise<void> {
  state = u;
  await chrome.storage.local.set({ [UNHOOK_KEY]: u });
  render();
}

function render(): void {
  const shown = suggestionsShown(state, Date.now());
  const btn = (label: string, primary: boolean, minutes: number) => {
    const b = h("button", { type: "button", className: "st-btn" + (primary ? " st-btn-primary" : ""), textContent: label });
    b.addEventListener("click", () => void save(showSuggestions(state, minutes, Date.now())));
    return b;
  };
  $("suggest").replaceChildren(
    h("div", { className: "uh-suggest-title", textContent: shown ? `Suggested videos on until ${untilText(state.suggestionsUntil)}` : "Suggested videos are hidden" }),
    h("div", {
      className: "uh-suggest-text",
      textContent: shown
        ? "They hide again by themselves when the time is up."
        : "Next to videos, at the end of videos, and on YouTube's home feed. Autoplay stays off.",
    }),
    h("div", { className: "uh-suggest-actions" }, ...(shown ? [btn("Hide now", true, 0)] : [btn("Show for 1 hour", false, 60), btn("15 min", false, 15)])),
  );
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
  $("open-home").addEventListener("click", (e) => {
    e.preventDefault();
    void chrome.tabs.create({ url: chrome.runtime.getURL("yt.html") });
    close();
  });
  render();
}

void main();
