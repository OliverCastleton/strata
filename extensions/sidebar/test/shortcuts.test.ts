import { describe, expect, it } from "vitest";
import { ALT, CTRL, SHIFT, effective, keyFromEvent, keyLabel, keyProblem, resetCommand, rows, setKeys, usedBy, type ShortcutLists } from "../src/shortcuts";

const NEW_TAB = 34014, CLOSE_TAB = 34015, FIND = 37000, HISTORY = 40010;
const k = (keyCode: number, modifiers: number) => ({ keyCode, modifiers });
const T = 0x54, W = 0x57, F = 0x46, H = 0x48, F3 = 0x72;
const base: ShortcutLists = {
  defaults: [
    { command: NEW_TAB, keys: [k(T, CTRL)] },
    { command: CLOSE_TAB, keys: [k(W, CTRL), k(0x73, CTRL)] },
    { command: FIND, keys: [k(F, CTRL), k(F3, 0)] },
    { command: HISTORY, keys: [k(H, CTRL)] },
  ],
  custom: [],
};

describe("keys", () => {
  it("reads key events", () => {
    expect(keyFromEvent({ code: "KeyT", ctrlKey: true, shiftKey: true, altKey: false, metaKey: false })).toEqual(k(T, CTRL | SHIFT));
    expect(keyFromEvent({ code: "ShiftLeft", ctrlKey: false, shiftKey: true, altKey: false, metaKey: false })).toBeUndefined();
    expect(keyFromEvent({ code: "F3", ctrlKey: false, shiftKey: false, altKey: false, metaKey: false })).toEqual(k(F3, 0));
  });
  it("labels keys", () => {
    expect(keyLabel(k(T, CTRL | SHIFT))).toBe("Ctrl Shift T");
    expect(keyLabel(k(0xbb, CTRL))).toBe("Ctrl =");
    expect(keyLabel(k(0x25, ALT))).toBe("Alt Left");
  });
  it("refuses keys that would break typing", () => {
    expect(keyProblem(k(T, 0))).toBeTruthy();
    expect(keyProblem(k(T, SHIFT))).toBeTruthy();
    expect(keyProblem(k(F3, 0))).toBeUndefined();
    expect(keyProblem(k(T, ALT))).toBeUndefined();
  });
});

describe("changing shortcuts", () => {
  it("moves a key from its old command", () => {
    const next = setKeys(base, HISTORY, [k(T, CTRL)]);
    const eff = effective(next);
    expect(eff.get(HISTORY)).toEqual([k(T, CTRL)]);
    expect(eff.get(NEW_TAB)).toEqual([]);
    expect(next.custom).toEqual([{ command: NEW_TAB, keys: [] }, { command: HISTORY, keys: [k(T, CTRL)] }]);
    expect(usedBy(next, k(T, CTRL))).toBe(HISTORY);
  });
  it("drops a command set back to its defaults", () => {
    const changed = setKeys(base, FIND, [k(F, CTRL | ALT)]);
    expect(changed.custom).toHaveLength(1);
    expect(resetCommand(changed, FIND).custom).toEqual([]);
  });
  it("removes a key", () => {
    const next = setKeys(base, CLOSE_TAB, [k(W, CTRL)]);
    expect(effective(next).get(CLOSE_TAB)).toEqual([k(W, CTRL)]);
  });
  it("lists rows by group with names", () => {
    const r = rows(setKeys(base, FIND, [k(F, ALT)]));
    expect(r.map((x) => x.name)).toEqual(["New tab", "Close tab", "Find in page", "History"]);
    expect(r.find((x) => x.command === FIND)?.changed).toBe(true);
  });
});

import { parseKeyText } from "../src/shortcuts";
describe("parseKeyText", () => {
  it("reads typed keys", () => {
    expect(parseKeyText("Ctrl+T")).toEqual({ keyCode: 0x54, modifiers: CTRL });
    expect(parseKeyText("alt shift left")).toEqual({ keyCode: 0x25, modifiers: ALT | SHIFT });
    expect(parseKeyText("F6")).toEqual({ keyCode: 0x75, modifiers: 0 });
    expect(parseKeyText("Ctrl+=")).toEqual({ keyCode: 0xbb, modifiers: CTRL });
    expect(parseKeyText("Ctrl+Esc")).toEqual({ keyCode: 0x1b, modifiers: CTRL });
    expect(parseKeyText("Hyper+T")).toBeUndefined();
    expect(parseKeyText("Ctrl+Banana")).toBeUndefined();
  });
});
