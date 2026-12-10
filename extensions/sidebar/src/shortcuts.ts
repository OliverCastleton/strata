// Keyboard shortcuts page (pure part): names for the browser's commands, key codes, and the rules for
// changing them. The browser side is chrome.strata.getShortcuts / setShortcuts
// (patches/strata/keys/custom-shortcuts.patch). Strata's own extension keys (Ctrl B, Alt S, ...) are
// changed at chrome://extensions/shortcuts, which the page links to.

export interface Key {
  keyCode: number;
  modifiers: number;
}
export interface Shortcut {
  command: number;
  keys: Key[];
}
export interface ShortcutLists {
  defaults: Shortcut[];
  custom: Shortcut[];
}

export const SHIFT = 2;
export const CTRL = 4;
export const ALT = 8;
export const META = 16;

export const GROUPS = ["Tabs", "Groups", "Windows", "Page", "Saved", "Browser", "Focus", "Developer", "Other"] as const;
export type Group = (typeof GROUPS)[number];

/** IDC_* command ids (chrome/app/chrome_command_ids.h, Chromium 158) that the browser binds keys to. */
export const COMMANDS: Record<number, { name: string; group: Group }> = {
  33000: { name: "Back", group: "Page" },
  33001: { name: "Forward", group: "Page" },
  33002: { name: "Reload", group: "Page" },
  33003: { name: "Home page", group: "Page" },
  33006: { name: "Stop loading", group: "Page" },
  33007: { name: "Hard reload", group: "Page" },
  34000: { name: "New window", group: "Windows" },
  34001: { name: "New incognito window", group: "Windows" },
  34012: { name: "Close window", group: "Windows" },
  34014: { name: "New tab", group: "Tabs" },
  34015: { name: "Close tab", group: "Tabs" },
  34016: { name: "Next tab", group: "Tabs" },
  34017: { name: "Previous tab", group: "Tabs" },
  34018: { name: "Tab 1", group: "Tabs" },
  34019: { name: "Tab 2", group: "Tabs" },
  34020: { name: "Tab 3", group: "Tabs" },
  34021: { name: "Tab 4", group: "Tabs" },
  34022: { name: "Tab 5", group: "Tabs" },
  34023: { name: "Tab 6", group: "Tabs" },
  34024: { name: "Tab 7", group: "Tabs" },
  34025: { name: "Tab 8", group: "Tabs" },
  34026: { name: "Last tab", group: "Tabs" },
  34028: { name: "Reopen closed tab", group: "Tabs" },
  34030: { name: "Full screen", group: "Windows" },
  34031: { name: "Quit Strata", group: "Windows" },
  34032: { name: "Move tab right", group: "Tabs" },
  34033: { name: "Move tab left", group: "Tabs" },
  34050: { name: "Window layout menu", group: "Windows" },
  34057: { name: "Split view", group: "Tabs" },
  34061: { name: "Collapse or expand vertical tabs", group: "Tabs" },
  34062: { name: "Next tab (recent order)", group: "Tabs" },
  34063: { name: "Previous tab (recent order)", group: "Tabs" },
  34064: { name: "Select several tabs", group: "Tabs" },
  34065: { name: "Tab menu", group: "Tabs" },
  34066: { name: "Move tab or group left", group: "Tabs" },
  34067: { name: "Move tab or group right", group: "Tabs" },
  34100: { name: "New tab in this group", group: "Groups" },
  34101: { name: "New tab group", group: "Groups" },
  34102: { name: "Next tab group", group: "Groups" },
  34103: { name: "Previous tab group", group: "Groups" },
  34104: { name: "Close tab group", group: "Groups" },
  35000: { name: "Save page (Strata)", group: "Saved" },
  35001: { name: "Save all tabs", group: "Saved" },
  35002: { name: "View source", group: "Page" },
  35003: { name: "Print", group: "Page" },
  35004: { name: "Save page as", group: "Page" },
  35007: { name: "Print with system dialog", group: "Page" },
  37000: { name: "Find in page", group: "Page" },
  37001: { name: "Find next", group: "Page" },
  37002: { name: "Find previous", group: "Page" },
  37003: { name: "Close find bar", group: "Page" },
  38001: { name: "Zoom in", group: "Page" },
  38002: { name: "Reset zoom", group: "Page" },
  38003: { name: "Zoom out", group: "Page" },
  39000: { name: "Toolbar", group: "Focus" },
  39001: { name: "Address bar", group: "Focus" },
  39002: { name: "Address bar (search)", group: "Focus" },
  39003: { name: "Menu", group: "Focus" },
  39004: { name: "Next pane", group: "Focus" },
  39005: { name: "Previous pane", group: "Focus" },
  39006: { name: "Bookmarks bar", group: "Focus" },
  39007: { name: "Popup (accessibility)", group: "Focus" },
  39009: { name: "Page", group: "Focus" },
  40000: { name: "Open file", group: "Page" },
  40004: { name: "Developer tools", group: "Developer" },
  40005: { name: "Console", group: "Developer" },
  40008: { name: "Feedback", group: "Browser" },
  40009: { name: "Bookmarks bar", group: "Saved" },
  40010: { name: "History", group: "Browser" },
  40011: { name: "Library", group: "Saved" },
  40012: { name: "Downloads", group: "Browser" },
  40013: { name: "Clear browsing data", group: "Browser" },
  40019: { name: "Help", group: "Browser" },
  40021: { name: "Browser menu", group: "Browser" },
  40023: { name: "Inspect element", group: "Developer" },
  40134: { name: "Profile menu", group: "Browser" },
  40237: { name: "Developer tools (toggle)", group: "Developer" },
  40260: { name: "Caret browsing", group: "Page" },
  40286: { name: "Task manager", group: "Browser" },
  40303: { name: "Reading mode", group: "Page" },
  52500: { name: "Search tabs", group: "Tabs" },
};

export function commandInfo(id: number): { name: string; group: Group } {
  return COMMANDS[id] ?? { name: `Command ${id}`, group: "Other" };
}

// KeyboardEvent.code -> Windows virtual-key code (what Chromium's ui::KeyboardCode uses).
const CODES: Record<string, number> = {
  Backspace: 0x08, Tab: 0x09, Enter: 0x0d, Escape: 0x1b, Space: 0x20, PageUp: 0x21, PageDown: 0x22, End: 0x23, Home: 0x24,
  ArrowLeft: 0x25, ArrowUp: 0x26, ArrowRight: 0x27, ArrowDown: 0x28, Insert: 0x2d, Delete: 0x2e,
  Semicolon: 0xba, Equal: 0xbb, Comma: 0xbc, Minus: 0xbd, Period: 0xbe, Slash: 0xbf, Backquote: 0xc0,
  BracketLeft: 0xdb, Backslash: 0xdc, BracketRight: 0xdd, Quote: 0xde,
  NumpadMultiply: 0x6a, NumpadAdd: 0x6b, NumpadSubtract: 0x6d, NumpadDecimal: 0x6e, NumpadDivide: 0x6f,
  BrowserBack: 0xa6, BrowserForward: 0xa7, BrowserRefresh: 0xa8, MediaPlayPause: 0xb3,
};
for (let i = 0; i < 26; i++) CODES[`Key${String.fromCharCode(65 + i)}`] = 65 + i;
for (let i = 0; i < 10; i++) {
  CODES[`Digit${i}`] = 0x30 + i;
  CODES[`Numpad${i}`] = 0x60 + i;
}
for (let i = 1; i <= 24; i++) CODES[`F${i}`] = 0x6f + i;

const NAMES: Record<number, string> = {};
for (const [code, vk] of Object.entries(CODES)) {
  if (NAMES[vk]) continue;
  NAMES[vk] = code
    .replace(/^Key|^Digit/, "")
    .replace(/^Arrow(.*)$/, "$1")
    .replace(/^Numpad(\d)$/, "Num $1")
    .replace(/^Numpad/, "Num ");
}
Object.assign(NAMES, { 0xba: ";", 0xbb: "=", 0xbc: ",", 0xbd: "-", 0xbe: ".", 0xbf: "/", 0xc0: "`", 0xdb: "[", 0xdc: "\\", 0xdd: "]", 0xde: "'", 0x20: "Space", 0x1b: "Esc" });

/** The key a keydown describes, or undefined for a lone modifier or a key Chromium can't bind. */
export function keyFromEvent(e: { code: string; ctrlKey: boolean; shiftKey: boolean; altKey: boolean; metaKey: boolean }): Key | undefined {
  const keyCode = CODES[e.code];
  if (!keyCode) return undefined;
  const modifiers = (e.shiftKey ? SHIFT : 0) | (e.ctrlKey ? CTRL : 0) | (e.altKey ? ALT : 0) | (e.metaKey ? META : 0);
  return { keyCode, modifiers };
}

export function keyLabel(k: Key): string {
  const parts: string[] = [];
  if (k.modifiers & CTRL) parts.push("Ctrl");
  if (k.modifiers & ALT) parts.push("Alt");
  if (k.modifiers & SHIFT) parts.push("Shift");
  if (k.modifiers & META) parts.push("Super");
  parts.push(NAMES[k.keyCode] ?? `Key ${k.keyCode}`);
  return parts.join(" ");
}

/**
 * A key typed as text ("Ctrl+T", "alt shift left", "F6"), for keys the browser keeps for itself while you
 * press them (Ctrl T, Ctrl W, Ctrl N... never reach a page). Undefined when it isn't a key.
 */
export function parseKeyText(text: string): Key | undefined {
  const parts = text.trim().split(/[\s+]+/).filter(Boolean);
  if (!parts.length) return undefined;
  let modifiers = 0;
  for (const m of parts.slice(0, -1)) {
    const w = m.toLowerCase();
    if (w === "ctrl" || w === "control") modifiers |= CTRL;
    else if (w === "alt" || w === "option") modifiers |= ALT;
    else if (w === "shift") modifiers |= SHIFT;
    else if (w === "super" || w === "meta" || w === "win" || w === "cmd") modifiers |= META;
    else return undefined;
  }
  const last = parts[parts.length - 1].toLowerCase();
  const alias: Record<string, string> = { escape: "esc", return: "enter", del: "delete", ins: "insert", pgup: "pageup", pgdn: "pagedown", plus: "=", arrowleft: "left", arrowright: "right", arrowup: "up", arrowdown: "down" };
  const want = alias[last] ?? last;
  for (const [vk, name] of Object.entries(NAMES)) if (name.toLowerCase() === want) return { keyCode: Number(vk), modifiers };
  return undefined;
}

const same = (a: Key, b: Key) => a.keyCode === b.keyCode && a.modifiers === b.modifiers;

/** Why a key can't be used alone, or undefined when it's fine. */
export function keyProblem(k: Key): string | undefined {
  const plain = k.modifiers === 0 || k.modifiers === SHIFT;
  const fnKey = k.keyCode >= 0x70 && k.keyCode <= 0x87;
  const media = k.keyCode >= 0xa6 && k.keyCode <= 0xb7;
  if (plain && !fnKey && !media) return "Add Ctrl or Alt, or the key would stop working for typing";
  return undefined;
}

/** Effective keys per command: defaults with the custom changes applied (a custom key leaves its old command). */
export function effective(lists: ShortcutLists): Map<number, Key[]> {
  const out = new Map<number, Key[]>();
  for (const s of lists.defaults) out.set(s.command, [...s.keys]);
  for (const c of lists.custom) {
    for (const [cmd, keys] of out) out.set(cmd, keys.filter((k) => !c.keys.some((x) => same(x, k))));
    out.set(c.command, [...c.keys]);
  }
  return out;
}

/** The command a key currently runs, other than `except`. */
export function usedBy(lists: ShortcutLists, key: Key, except?: number): number | undefined {
  for (const [cmd, keys] of effective(lists)) if (cmd !== except && keys.some((k) => same(k, key))) return cmd;
  return undefined;
}

function defaultsOf(lists: ShortcutLists, command: number): Key[] {
  return lists.defaults.find((s) => s.command === command)?.keys ?? [];
}

const sameKeys = (a: Key[], b: Key[]) => a.length === b.length && a.every((k, i) => same(k, b[i]));

/**
 * Set a command's keys. Another command that had one of these keys loses it (it becomes custom too, so the
 * browser knows). A command set back to its defaults is dropped from the custom list.
 */
export function setKeys(lists: ShortcutLists, command: number, keys: Key[]): ShortcutLists {
  const eff = effective(lists);
  let custom = lists.custom.filter((c) => c.command !== command);
  for (const [cmd, cur] of eff) {
    if (cmd === command) continue;
    const left = cur.filter((k) => !keys.some((x) => same(x, k)));
    if (left.length !== cur.length) {
      custom = custom.filter((c) => c.command !== cmd);
      custom.push({ command: cmd, keys: left });
    }
  }
  if (!sameKeys(keys, defaultsOf(lists, command))) custom.push({ command, keys });
  return { defaults: lists.defaults, custom: custom.sort((a, b) => a.command - b.command) };
}

export function resetCommand(lists: ShortcutLists, command: number): ShortcutLists {
  return setKeys(lists, command, defaultsOf(lists, command));
}

/** Rows to show: every command with a default or custom key, grouped, in the order of GROUPS then by name. */
export function rows(lists: ShortcutLists): { command: number; name: string; group: Group; keys: Key[]; changed: boolean }[] {
  const eff = effective(lists);
  const changed = new Set(lists.custom.map((c) => c.command));
  return [...eff.entries()]
    .filter(([cmd]) => !(cmd >= 52510 && cmd <= 52520)) // debug-only commands
    .map(([command, keys]) => ({ command, ...commandInfo(command), keys, changed: changed.has(command) }))
    .sort((a, b) => GROUPS.indexOf(a.group) - GROUPS.indexOf(b.group) || a.command - b.command);
}
