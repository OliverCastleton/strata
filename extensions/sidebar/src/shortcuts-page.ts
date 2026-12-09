// Keyboard shortcuts page (opened from the sidebar's skin menu). Lists the browser's own shortcuts and lets
// each be changed; the rules live in shortcuts.ts, the browser side is chrome.strata.getShortcuts /
// setShortcuts (Strata builds only).

import { applyKit, h, layersMark } from "../../shared/ui";
import { GROUPS, parseKeyText, keyFromEvent, keyLabel, keyProblem, resetCommand, rows, setKeys, usedBy, commandInfo, type Key, type ShortcutLists } from "./shortcuts";

interface StrataShortcutsApi {
  getShortcuts(): Promise<ShortcutLists>;
  setShortcuts(custom: ShortcutLists["custom"]): Promise<void>;
}
const api = (chrome as unknown as { strata?: Partial<StrataShortcutsApi> }).strata;
const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

let lists: ShortcutLists = { defaults: [], custom: [] };
let recording: { command: number; index: number } | null = null;

function status(text: string, bad = false): void {
  const s = $("status");
  s.textContent = text;
  s.className = bad ? "bad" : "st-muted";
}

async function save(next: ShortcutLists, note: string): Promise<void> {
  try {
    await api!.setShortcuts!(next.custom);
    lists = next;
    status(note);
  } catch (e) {
    status(`Couldn't save: ${(e as Error).message}`, true);
  }
  render();
}

function render(): void {
  const q = $<HTMLInputElement>("filter").value.trim().toLowerCase();
  const list = $("list");
  list.replaceChildren();
  const all = rows(lists).filter((r) => !q || r.name.toLowerCase().includes(q) || r.keys.some((k) => keyLabel(k).toLowerCase().includes(q)));
  for (const group of GROUPS) {
    const mine = all.filter((r) => r.group === group);
    if (!mine.length) continue;
    const box = h("div", { className: "sk-rows" });
    for (const r of mine) {
      const keys = h("div", { className: "sk-keys" });
      const slots = r.keys.length ? r.keys : [];
      slots.forEach((k, i) => keys.append(keyButton(r.command, i, keyLabel(k))));
      if (r.keys.length < 2) keys.append(keyButton(r.command, r.keys.length, r.keys.length ? "+" : "Add", true));
      if (r.changed) {
        const reset = h("button", { className: "sk-reset", type: "button", textContent: "Reset", title: "Back to the default" });
        reset.addEventListener("click", () => void save(resetCommand(lists, r.command), `${r.name}: back to the default.`));
        keys.append(reset);
      }
      box.append(h("div", { className: `sk-row${r.changed ? " changed" : ""}` }, h("span", { className: "sk-name", textContent: r.name }), keys));
    }
    list.append(h("div", { className: "sk-group" }, h("h2", { textContent: group }), box));
  }
}

function keyButton(command: number, index: number, label: string, empty = false): HTMLElement {
  const rec = recording?.command === command && recording.index === index;
  if (rec) {
    // Keys the browser keeps for itself (Ctrl T, Ctrl W...) never reach the page, so they can be typed too.
    const input = h("input", { className: "sk-key rec", placeholder: "Press keys, or type Ctrl+T and Enter", size: 30 });
    setTimeout(() => input.focus());
    return input;
  }
  const b = h("button", { className: `sk-key${empty ? " empty" : ""}`, type: "button", textContent: label });
  b.addEventListener("click", () => {
    recording = { command, index };
    render();
  });
  return b;
}

document.addEventListener(
  "keydown",
  (e) => {
    if (!recording) return;
    const { command, index } = recording;
    const cur = rows(lists).find((r) => r.command === command)?.keys ?? [];
    const typed = e.target instanceof HTMLInputElement ? e.target : null;
    if (typed && e.code === "Enter" && typed.value.trim()) {
      const parsed = parseKeyText(typed.value);
      if (!parsed) return status(`"${typed.value}" isn't a key Strata knows. Try something like Ctrl+Shift+K.`, true);
      return assign(command, index, cur, parsed);
    }
    if (typed && !e.ctrlKey && !e.altKey && !e.metaKey && e.key.length === 1) {
      // Plain typing goes into the box.
      return;
    }
    if (typed && (e.code === "Backspace" || e.code === "Delete") && typed.value) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.code === "Escape") {
      recording = null;
      return render();
    }
    if (e.code === "Backspace" && !e.ctrlKey && !e.altKey && !e.metaKey) {
      recording = null;
      const keys = cur.filter((_, i) => i !== index);
      return void save(setKeys(lists, command, keys), `${commandInfo(command).name}: shortcut removed.`);
    }
    const key = keyFromEvent(e);
    if (!key) return; // a lone modifier: keep waiting
    assign(command, index, cur, key);
  },
  true,
);

function assign(command: number, index: number, cur: Key[], key: Key): void {
  const problem = keyProblem(key);
  if (problem) return status(`${keyLabel(key)}: ${problem}.`, true);
  recording = null;
  const before = usedBy(lists, key, command);
  const keys: Key[] = [...cur];
  keys[index] = key;
  const note = before !== undefined ? `${keyLabel(key)} now runs ${commandInfo(command).name} (it was ${commandInfo(before).name}).` : `${commandInfo(command).name}: ${keyLabel(key)}.`;
  void save(setKeys(lists, command, keys.filter(Boolean)), note);
}

async function main(): Promise<void> {
  await applyKit();
  $("mark").append(layersMark(22));
  $("ext-keys").addEventListener("click", (e) => {
    e.preventDefault();
    void chrome.tabs.create({ url: "chrome://extensions/shortcuts" });
  });
  if (!api?.getShortcuts || !api.setShortcuts) {
    $("missing").hidden = false;
    $("filter").hidden = true;
    $("reset-all").hidden = true;
    return;
  }
  lists = await api.getShortcuts();
  $("filter").addEventListener("input", render);
  $("reset-all").addEventListener("click", () => void save({ defaults: lists.defaults, custom: [] }, "All shortcuts are back to the defaults."));
  render();
}

void main();
