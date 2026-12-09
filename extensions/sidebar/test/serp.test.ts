import { describe, expect, it } from "vitest";
// @ts-expect-error: Node types are not installed; vitest runs in Node.
import { readFileSync } from "node:fs";
import {
  DEFAULT_SERP, arrange, ddgParams, libraryHits, normalizeSerp, queryWords, ruleCounts, ruleFor, savedMarks, toggleRule, type SiteRule,
} from "../src/serp-core";
import { PALETTES } from "../src/serp-palette";
import { flattenLib } from "../src/libview";
import type { BNode } from "../src/sync";

const rules: SiteRule[] = [
  { host: "wiki.example", mode: "higher" },
  { host: "spam.example", mode: "hide" },
  { host: "slow.example", mode: "lower" },
];

describe("site rules", () => {
  it("match the host and its subdomains, most specific first", () => {
    expect(ruleFor("docs.wiki.example", rules)?.mode).toBe("higher");
    expect(ruleFor("www.spam.example", rules)?.mode).toBe("hide");
    expect(ruleFor("notwiki.example", rules)).toBeUndefined();
    expect(ruleFor("a.wiki.example", [...rules, { host: "a.wiki.example", mode: "lower" }])?.mode).toBe("lower");
  });
  it("higher first, lower last, hidden left out, order otherwise kept", () => {
    const hosts = ["a.example", "slow.example", "spam.example", "b.example", "docs.wiki.example"];
    const r = arrange(hosts, rules);
    expect(r.order).toEqual([4, 0, 3, 1]);
    expect(r.hidden).toEqual([2]);
    expect(ruleCounts(hosts, rules).get("spam.example")).toBe(1);
  });
  it("choosing the same rule again removes it", () => {
    const a = toggleRule([], "www.Spam.example", "hide");
    expect(a).toEqual([{ host: "spam.example", mode: "hide" }]);
    expect(toggleRule(a, "spam.example", "higher")).toEqual([{ host: "spam.example", mode: "higher" }]);
    expect(toggleRule(a, "spam.example", "hide")).toEqual([]);
  });
  it("settings are normalized", () => {
    expect(normalizeSerp({ layout: "weird", rules: [{ host: "*.X.example", mode: "hide" }, { host: 1 }] })).toEqual({ ...DEFAULT_SERP, rules: [{ host: "x.example", mode: "hide" }] });
  });
});

const T: BNode[] = [{ id: "0", title: "", children: [
  { id: "1", title: "Bookmarks bar", folderType: "bookmarks-bar", children: [] },
  { id: "2", title: "Other bookmarks", folderType: "other", children: [
    { id: "10", title: "Geology", children: [
      { id: "11", title: "Volcano types explained", url: "https://encyclopedia.example/volcano" },
      { id: "12", title: "Plate tectonics animation", url: "https://geo.example/plates" },
    ] },
    { id: "13", title: "Bread baking guide", url: "https://bakery.example/" },
    { id: "20", title: "Archive", children: [{ id: "21", title: "Old volcano list", url: "https://old.example/volcano-types" }] },
  ] },
] }];
const MAP: Record<string, string> = { "10": "a", "11": "b", "12": "c", "13": "d", "20": "e", "21": "f" };
const META = { e: { role: "archive" as const }, c: { note: "volcano chapter figure" } };
const lib = flattenLib(T, MAP, META);

describe("library on the results page", () => {
  it("drops stopwords", () => expect(queryWords("What are the types of volcano")).toEqual(["types", "volcano"]));
  it("needs 2 matching words for longer queries, 1 for one word", () => {
    expect(libraryHits("volcano types", lib.pages, META).map((p) => p.id)).toEqual(["11"]);
    expect(libraryHits("volcano", lib.pages, META).map((p) => p.id).sort()).toEqual(["11", "12"]);
    expect(libraryHits("bread volcano", lib.pages, META)).toEqual([]);
  });
  it("leaves archived pages out and finds notes", () => {
    expect(libraryHits("volcano types", lib.pages, META).some((p) => p.id === "21")).toBe(false);
    expect(libraryHits("chapter figure", lib.pages, META).map((p) => p.id)).toEqual(["12"]);
  });
  it("marks results that are already saved", () => {
    expect(savedMarks(["https://encyclopedia.example/volcano/?utm_source=x", "https://new.example/", "https://old.example/volcano-types"], lib.pages)).toEqual({
      "https://encyclopedia.example/volcano/?utm_source=x": "Geology",
    });
  });
});

describe("DuckDuckGo settings parameters", () => {
  it("only documented names, ads untouched by default", () => {
    const p = ddgParams(DEFAULT_SERP, PALETTES.dune.dark, "dark");
    expect(Object.keys(p).sort()).toEqual(["k1", "k7", "k8", "k9", "kaa", "kae", "kaf", "kf", "kj", "kw", "kx"].sort());
    expect(p.k1).toBe("1");
    expect(p.kae).toBe("d");
    expect(p.k7).toBe("171514");
    expect(ddgParams({ ...DEFAULT_SERP, ads: false, width: "wide" }, null, null)).toEqual({ kaf: "-1", kf: "1", kw: "w", k1: "-1" });
  });
});

describe("palette copy", () => {
  it("matches design/css/strata-tokens.css", () => {
    const css = readFileSync(new URL("../../../design/css/strata-tokens.css", import.meta.url), "utf8");
    const blocks = [...css.matchAll(/(\[[^{]+)\{([^}]*)\}/g)].map((m) => [m[1].trim(), m[2]] as const);
    for (const [skin, themes] of Object.entries(PALETTES)) {
      for (const [theme, pal] of Object.entries(themes)) {
        const v: Record<string, string> = {};
        for (const [sel, body] of blocks) {
          if ([`[data-skin]`, `[data-theme="${theme}"]`, `[data-skin="${skin}"]`, `[data-skin="${skin}"][data-theme="${theme}"]`].includes(sel)) {
            for (const m of body.matchAll(/--st-([\w-]+)\s*:\s*([^;]+);/g)) v[m[1]] = m[2].trim();
          }
        }
        for (const [k, val] of Object.entries(pal)) expect(`${skin}/${theme}/${k}=${v[k]}`).toBe(`${skin}/${theme}/${k}=${val}`);
      }
    }
  });
});
