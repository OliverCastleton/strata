import { describe, expect, it } from "vitest";
import { clock, follow, step, watchUrl, type Queue } from "../src/player";

const q: Queue = { items: [{ id: "a", title: "A", channel: "" }, { id: "b", title: "B", channel: "" }, { id: "c", title: "C", channel: "" }], index: 0 };

describe("listen queue", () => {
  it("builds watch URLs, with the playlist when there is one", () => {
    expect(watchUrl(q)).toBe("https://www.youtube.com/watch?v=a");
    expect(watchUrl({ ...q, index: 1, list: "WL" })).toBe("https://www.youtube.com/watch?v=b&list=WL&index=2");
  });
  it("steps and stops at the ends", () => {
    expect(step(q, 1)?.index).toBe(1);
    expect(step(q, -1)).toBeNull();
    expect(step({ ...q, index: 2 }, 1)).toBeNull();
  });
  it("follows YouTube inside a playlist", () => {
    expect(follow(q, "c").index).toBe(2);
    expect(follow(q, "zzz")).toBe(q);
  });
  it("formats time", () => {
    expect(clock(65)).toBe("1:05");
    expect(clock(3725)).toBe("1:02:05");
    expect(clock(NaN)).toBe("0:00");
  });
});
