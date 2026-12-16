import { describe, expect, it } from "vitest";
import { hostParams } from "../src/host";

describe("hostParams", () => {
  it("is the side panel without parameters", () => {
    expect(hostParams("")).toEqual({ hosted: false });
  });
  it("reads the strip host and window", () => {
    expect(hostParams("?host=strip&window=1234")).toEqual({ hosted: true, windowId: 1234 });
  });
  it("ignores a window that is not a plain number", () => {
    expect(hostParams("?host=strip&window=-1")).toEqual({ hosted: true });
    expect(hostParams("?window=12abc")).toEqual({ hosted: false });
    expect(hostParams("?window=99999999999999999999")).toEqual({ hosted: false });
  });
  it("only knows the strip host", () => {
    expect(hostParams("?host=panel&window=7")).toEqual({ hosted: false, windowId: 7 });
  });
});
