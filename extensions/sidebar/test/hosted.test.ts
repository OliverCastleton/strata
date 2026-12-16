import { afterEach, describe, expect, it } from "vitest";
import { autoCollapse, showsRail, sidebarApi, takeKeyboard, type AutoState } from "../src/hosted";

describe("showsRail", () => {
  it("is the rail at the collapsed width only", () => {
    expect(showsRail(56)).toBe(true);
    expect(showsRail(126)).toBe(false);
    expect(showsRail(240)).toBe(false);
    expect(showsRail(0)).toBe(false); // not laid out yet
  });
});

describe("autoCollapse", () => {
  const run = (steps: [number, boolean][]) => {
    let s: AutoState | undefined;
    return steps.map(([w, collapsed]) => {
      const r = autoCollapse(s, w, collapsed);
      s = r.next;
      return r.action;
    });
  };
  it("collapses when the window becomes narrow and expands again when it widens", () => {
    expect(run([[1400, false], [850, false], [851, true], [1200, true]])).toEqual([null, "collapse", null, "expand"]);
  });
  it("collapses a window that opens narrow", () => {
    expect(run([[800, false]])).toEqual(["collapse"]);
  });
  it("never expands a sidebar the user collapsed", () => {
    expect(run([[1400, true], [800, true], [1400, true]])).toEqual([null, null, null]);
  });
  it("leaves a sidebar the user expanded in a narrow window alone", () => {
    expect(run([[1400, false], [800, false], [800, false], [820, false], [1400, false]])).toEqual([null, "collapse", null, null, null]);
  });
  it("does not expand after the user collapsed it again themselves", () => {
    // auto-collapsed, user expanded, user collapsed: widening must not expand
    expect(run([[1400, false], [800, false], [800, false], [800, true], [1400, true]])).toEqual([null, "collapse", null, null, null]);
  });
  it("ignores an unknown width", () => {
    expect(run([[0, false]])).toEqual([null]);
  });
});

describe("sidebarApi", () => {
  const g = globalThis as unknown as { chrome?: unknown };
  const saved = g.chrome;
  afterEach(() => {
    g.chrome = saved;
  });
  it("is missing without Strata's patch", () => {
    g.chrome = { strata: { getWorkspaces: () => Promise.resolve([]) } };
    expect(sidebarApi()).toBeUndefined();
  });
  it("is found with it", () => {
    g.chrome = { strata: { getSidebarState: () => Promise.resolve(), setSidebarCollapsed: () => Promise.resolve() } };
    expect(sidebarApi()).toBeDefined();
  });
});

describe("takeKeyboard", () => {
  const g = globalThis as unknown as { chrome?: unknown };
  const saved = g.chrome;
  afterEach(() => {
    g.chrome = saved;
  });
  it("does nothing without Strata's patch", async () => {
    g.chrome = { strata: {} };
    expect(await takeKeyboard()).toBe(false);
  });
  it("asks the browser for the keyboard with it", async () => {
    let asked = 0;
    g.chrome = { strata: { focusSidebar: () => Promise.resolve(void asked++) } };
    expect(await takeKeyboard()).toBe(true);
    expect(asked).toBe(1);
  });
  it("reports a refusal instead of throwing", async () => {
    g.chrome = { strata: { focusSidebar: () => Promise.reject(new Error("Only a page can take the focus")) } };
    expect(await takeKeyboard()).toBe(false);
  });
});
