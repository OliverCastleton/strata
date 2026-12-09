import { describe, expect, it } from "vitest";
import historyJson from "./fixtures/history.json";
import wlJson from "./fixtures/wl.json";
import playlistsJson from "./fixtures/playlists.json";
import { initialData, items, playlists, signedOut, ALL, DEFAULT_CATEGORIES, UNSORTED, addCategory, channelsIn, moveCategory, parseRoute, removeCategory, renameCategory, setCategory, addChannels, ago, channelFromPage, normalizeYt, pool, stale, isYouTubeHome, latest, parseChannelInput, parseFeed, parseTakeoutCsv, views } from "../src/yt";

const FEED = `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns:yt="http://www.youtube.com/xml/schemas/2015" xmlns:media="http://search.yahoo.com/mrss/" xmlns="http://www.w3.org/2005/Atom">
 <link rel="self" href="http://www.youtube.com/feeds/videos.xml?channel_id=UCabcdefghijklmnopqrstuv"/>
 <id>yt:channel:abcdefghijklmnopqrstuv</id>
 <yt:channelId>abcdefghijklmnopqrstuv</yt:channelId>
 <title>Rocks &amp; Layers</title>
 <author><name>Rocks &amp; Layers</name><uri>https://www.youtube.com/channel/UCabcdefghijklmnopqrstuv</uri></author>
 <entry>
  <id>yt:video:vid1</id>
  <yt:videoId>vid00000001</yt:videoId>
  <yt:channelId>UCabcdefghijklmnopqrstuv</yt:channelId>
  <title>How strata form</title>
  <link rel="alternate" href="https://www.youtube.com/watch?v=vid00000001"/>
  <author><name>Rocks &amp; Layers</name></author>
  <published>2026-12-05T10:00:00+00:00</published>
  <media:group><media:community><media:statistics views="12345"/></media:community></media:group>
 </entry>
 <entry>
  <yt:videoId>vid00000002</yt:videoId>
  <yt:channelId>UCabcdefghijklmnopqrstuv</yt:channelId>
  <title>60 seconds of basalt</title>
  <link rel="alternate" href="https://www.youtube.com/shorts/vid00000002"/>
  <author><name>Rocks &amp; Layers</name></author>
  <published>2026-12-06T09:00:00+00:00</published>
 </entry>
</feed>`;

describe("feeds", () => {
  it("parses a channel feed, marking Shorts", () => {
    const { channel, videos } = parseFeed(FEED);
    expect(channel).toEqual({ id: "UCabcdefghijklmnopqrstuv", title: "Rocks & Layers" });
    expect(videos.map((v) => [v.id, v.title, v.short, v.views])).toEqual([
      ["vid00000001", "How strata form", false, 12345],
      ["vid00000002", "60 seconds of basalt", true, undefined],
    ]);
    expect(videos[0].channel).toBe("Rocks & Layers");
  });
  it("merges newest first, drops duplicates and hides Shorts", () => {
    const { videos } = parseFeed(FEED);
    expect(latest([videos, videos], { hideShorts: false }).map((v) => v.id)).toEqual(["vid00000002", "vid00000001"]);
    expect(latest([videos], { hideShorts: true }).map((v) => v.id)).toEqual(["vid00000001"]);
  });
});

describe("adding channels", () => {
  it("understands ids, links and handles", () => {
    expect(parseChannelInput("UCabcdefghijklmnopqrstuv")).toEqual({ id: "UCabcdefghijklmnopqrstuv" });
    expect(parseChannelInput("https://www.youtube.com/channel/UCabcdefghijklmnopqrstuv/videos")).toEqual({ id: "UCabcdefghijklmnopqrstuv" });
    expect(parseChannelInput("@veritasium")).toEqual({ handle: "veritasium" });
    expect(parseChannelInput("https://www.youtube.com/@veritasium/videos")).toEqual({ handle: "veritasium" });
    expect("error" in parseChannelInput("hello world")).toBe(true);
  });
  it("reads the channel from its page", () => {
    const html = `<html><link rel="canonical" href="https://www.youtube.com/channel/UCabcdefghijklmnopqrstuv"><meta property="og:title" content="Rocks &amp; Layers">`;
    expect(channelFromPage(html)).toEqual({ id: "UCabcdefghijklmnopqrstuv", title: "Rocks & Layers" });
    expect(channelFromPage("<html>consent</html>")).toBeNull();
  });
  it("imports Takeout's subscriptions.csv", () => {
    const csv = 'Channel Id,Channel Url,Channel Title\nUCabcdefghijklmnopqrstuv,http://www.youtube.com/channel/UCabcdefghijklmnopqrstuv,"Rocks, Layers"\n\n';
    expect(parseTakeoutCsv(csv)).toEqual([{ id: "UCabcdefghijklmnopqrstuv", title: "Rocks, Layers" }]);
  });
});

describe("homepage and labels", () => {
  it("only takes over the bare homepage", () => {
    expect(isYouTubeHome("https://www.youtube.com/")).toBe(true);
    expect(isYouTubeHome("https://m.youtube.com")).toBe(true);
    expect(isYouTubeHome("https://www.youtube.com/?app=desktop")).toBe(false);
    expect(isYouTubeHome("https://www.youtube.com/watch?v=x")).toBe(false);
    expect(isYouTubeHome("https://music.youtube.com/")).toBe(false);
  });
  it("formats age and views", () => {
    const now = new Date("2026-12-06T12:00:00Z");
    expect(ago("2026-12-06T11:30:00Z", now)).toBe("30 min ago");
    expect(ago("2026-12-05T10:00:00Z", now)).toBe("yesterday");
    expect(ago("2026-12-01T10:00:00Z", now)).toBe("5 days ago");
    expect(views(12345)).toBe("12K views");
    expect(views(2_340_000)).toBe("2.3M views");
  });
});

describe("prefs and cache", () => {
  const a = { id: "UC" + "a".repeat(22), title: "beta" };
  const b = { id: "UC" + "b".repeat(22), title: "Alpha" };
  it("normalizes with safe defaults", () => {
    expect(normalizeYt(undefined)).toEqual({ channels: [], categories: DEFAULT_CATEGORIES, hideShorts: true, replace: true, background: true, skin: true, lastVisit: 0 });
    const p = normalizeYt({ channels: [a, { id: "nope", title: "x" }, b, a], hideShorts: false });
    expect(p.channels.map((c) => c.title)).toEqual(["Alpha", "beta"]);
    expect(p.hideShorts).toBe(false);
  });
  it("adds without duplicates", () => {
    expect(addChannels([a], [a, b]).length).toBe(2);
  });
  it("finds stale feeds", () => {
    const now = 10_000_000;
    expect(stale([a, b], { [a.id]: { at: now - 1000, videos: [] } }, now)).toEqual([b]);
    expect(stale([a], { [a.id]: { at: 0, videos: [] } }, now)).toEqual([a]);
  });
  it("limits concurrency", async () => {
    let live = 0;
    let peak = 0;
    const done: number[] = [];
    await pool([1, 2, 3, 4, 5, 6, 7], 3, async (n) => {
      live++;
      peak = Math.max(peak, live);
      await new Promise((r) => setTimeout(r, 5));
      done.push(n);
      live--;
    });
    expect(peak).toBe(3);
    expect(done.length).toBe(7);
  });
});

describe("categories", () => {
  const a = { id: "UC" + "a".repeat(22), title: "A", category: "tech" };
  const b = { id: "UC" + "b".repeat(22), title: "B" };
  it("has the defaults, keeps custom ones, drops unknown channel categories", () => {
    expect(normalizeYt({}).categories.map((c) => c.name)).toEqual(["Tech", "Engineering", "Startups", "Training", "Formula 1", "Travel", "Vlogs"]);
    const p = normalizeYt({ categories: [{ id: "cars", name: "Cars" }], channels: [a, b] });
    expect(p.categories).toEqual([{ id: "cars", name: "Cars" }]);
    expect(p.channels.every((c) => !c.category)).toBe(true);
  });
  it("filters channels", () => {
    expect(channelsIn([a, b], "tech")).toEqual([a]);
    expect(channelsIn([a, b], UNSORTED)).toEqual([b]);
    expect(channelsIn([a, b], ALL).length).toBe(2);
  });
  it("sorts a channel and unsorts it", () => {
    const s = setCategory([a, b], b.id, "f1");
    expect(s[1].category).toBe("f1");
    expect("category" in setCategory(s, b.id, undefined)[1]).toBe(false);
  });
  it("adds, renames, moves and removes categories", () => {
    let cats = addCategory(DEFAULT_CATEGORIES, "Science & Space");
    expect(cats.at(-1)).toEqual({ id: "science-space", name: "Science & Space" });
    expect(addCategory(cats, "tech")).toBe(cats);
    expect(addCategory(cats, "  ")).toBe(cats);
    expect(addCategory([], "All")[0].id).toBe("all-2");
    cats = renameCategory(cats, "vlogs", "Blogs");
    expect(cats.find((c) => c.id === "vlogs")?.name).toBe("Blogs");
    expect(renameCategory(cats, "vlogs", "Tech")).toBe(cats);
    expect(moveCategory(cats, "engineering", -1)[0].id).toBe("engineering");
    const p = removeCategory(normalizeYt({ channels: [a, b] }), "tech");
    expect(p.categories.some((c) => c.id === "tech")).toBe(false);
    expect(p.channels.every((c) => !c.category)).toBe(true);
  });
  it("routes", () => {
    expect(parseRoute("")).toEqual({ view: "home" });
    expect(parseRoute("#c=f1")).toEqual({ view: "cat", cat: "f1" });
    expect(parseRoute("#c=unsorted")).toEqual({ view: "sort" });
    expect(parseRoute("#you=history")).toEqual({ view: "account", page: "history" });
    expect(parseRoute("#list=WL")).toEqual({ view: "account", page: "wl" });
    expect(parseRoute("#list=PLabc_-1")).toEqual({ view: "playlist", list: "PLabc_-1" });
  });
});

const FIXTURES: Record<string, unknown> = { history: historyJson, wl: wlJson, playlists: playlistsJson };
const page = (name: string, loggedIn = true) =>
  `<html><script>var ytcfg={"LOGGED_IN":${loggedIn}};</script><script nonce="x">var ytInitialData = ${JSON.stringify(FIXTURES[name])};</script><script>var x = "}";</script></html>`;

describe("your account pages", () => {
  it("extracts ytInitialData, including braces inside strings", () => {
    expect(initialData('<script>var ytInitialData = {"a":"}{","b":{"c":1}};</script>')).toEqual({ a: "}{", b: { c: 1 } });
    expect(initialData("<html></html>")).toBeNull();
  });
  it("reads history in order, lockups and old renderers, Shorts, no duplicates", () => {
    const h = items(initialData(page("history")));
    expect(h.map((i) => i.id)).toEqual(["hist0000001", "hist0000002", "short000001", "hist0000003", "hist0000004"]);
    expect(h[0]).toMatchObject({ title: "Monaco onboard lap, explained", channel: "Pit Wall", meta: ["14:02", "1.2M views", "3 days ago"], short: false });
    expect(h[2]).toMatchObject({ short: true, url: "https://www.youtube.com/shorts/short000001" });
    expect(h[3]).toMatchObject({ channel: "Tri Lab", meta: ["32:10", "120K views"] });
  });
  it("reads a playlist", () => {
    const w = items(initialData(page("wl")));
    expect(w.length).toBe(4);
    expect(w[1]).toMatchObject({ id: "wl000000001", title: "CNC router build, part 3", channel: "Bench Lab", meta: ["22:05"] });
  });
  it("reads your playlists", () => {
    const p = playlists(initialData(page("playlists")));
    expect(p.map((x) => x.title)).toEqual(["Watch later", "Liked videos", "Ironman prep", "Focus music"]);
    expect(p[2]).toMatchObject({ id: "PLtrain0000000000000000000000000001", count: "23 videos", thumb: "https://i.ytimg.com/vi/hist0000003/hqdefault.jpg" });
  });
  it("notices a signed-out page", () => {
    expect(signedOut(page("history", false))).toBe(true);
    expect(signedOut(page("history"))).toBe(false);
  });
});
