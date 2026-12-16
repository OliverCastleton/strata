// Soros in Strata, background worker:
//  - records which site is in front and sends it to Soros Time (as Soros' own extension does)
//  - fetches Soros' policy every minute and blocks sites during a Focus session that blocks,
//    or once a blocking limit is used up; nudges with a notification for nudge limits
//  - starts and stops Focus sessions and asks for more time, for the popup and the block page

import { decide, dur, type Decision, type Policy } from "./policy";
import { browserName, IDLE_S, siteOf, step, batch, type Stretch, type TrackState } from "./tracking";
import type { Fetched, Msg, Status } from "./messages";
import { HOME_ID } from "../../shared/ids";
import { startUiSync } from "../../shared/ui-sync";

startUiSync();

const NAME = browserName(navigator.userAgent, (navigator as { userAgentData?: { brands: { brand: string }[] } }).userAgentData?.brands);
const nowS = () => Math.floor(Date.now() / 1000);
const BLOCKED = chrome.runtime.getURL("blocked.html");

interface Config {
  server: string;
  token: string;
  device: string;
  enabled: boolean;
  blocking: boolean;
}

interface Stored {
  config?: Partial<Config>;
  state?: TrackState;
  /** Finished stretches of the last 24 h, sent or not, for counting toward limits. */
  log?: Stretch[];
  policy?: { data: Policy; fetchedAt: number };
  /** More time given here: limit id -> until (ms). */
  granted?: Record<string, number>;
  /** Overrides not yet accepted by Soros. */
  outbox?: { limit_id: number; minutes: number; reason: string; uuid: string; at: string }[];
  /** Nudged limits: limit id -> day (YYYY-MM-DD). */
  nudged?: Record<string, string>;
  last?: { at: number; ok: boolean; sent?: number; error?: string; pending: number };
}

async function get<K extends keyof Stored>(...keys: K[]): Promise<Pick<Stored, K>> {
  return (await chrome.storage.local.get(keys)) as Pick<Stored, K>;
}
const set = (v: Partial<Stored>) => chrome.storage.local.set(v);

async function config(): Promise<Config> {
  const c = (await get("config")).config ?? {};
  return {
    server: (c.server ?? "").replace(/\/+$/, ""),
    token: c.token ?? "",
    device: c.device || "Strata",
    enabled: c.enabled !== false,
    blocking: c.blocking !== false,
  };
}

async function api(path: string, init: RequestInit = {}): Promise<Response> {
  return root(`/apps/time${path}`, init);
}

async function root(path: string, init: RequestInit = {}): Promise<Response> {
  const c = await config();
  if (!c.server || !c.token) throw new Error("not set up");
  return fetch(`${c.server}${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${c.token}`, "Content-Type": "application/json", ...(init.headers ?? {}) },
  });
}

// ---------------------------------------------------------------- tracking

async function away(): Promise<boolean> {
  const st = await chrome.idle.queryState(IDLE_S).catch(() => "active");
  return st !== "active";
}

async function front(): Promise<string | null> {
  const win = await chrome.windows.getLastFocused({ populate: false }).catch(() => null);
  if (!win || !win.focused || win.incognito) return null;
  const [tab] = await chrome.tabs.query({ active: true, windowId: win.id });
  if (!tab || (tab.url ?? "").startsWith(BLOCKED)) return null;
  return tab ? siteOf(tab.url || tab.pendingUrl || "") : null;
}

let busy: Promise<unknown> = Promise.resolve();
/** Run storage read-modify-writes of the tracking state one at a time. */
function serial(fn: () => Promise<void>): Promise<unknown> {
  busy = busy.then(fn).catch(() => {});
  return busy;
}

function look(): Promise<unknown> {
  return serial(async () => {
      const c = await config();
      const on = c.enabled && !!c.server && !!c.token;
      const gone = on && (await away());
      const site = on && !gone ? await front() : null;
      const t = nowS();
      const { state = { open: null, queue: [] }, log = [] } = await get("state", "log");
      const next = step(state, site, t, gone ? t - IDLE_S : undefined);
      // Newly finished stretches are the ones step() added at the end of the queue.
      const before = (state.queue ?? []).length;
      const fresh = next.queue.length > before ? next.queue.slice(before) : [];
      const cutoff = t - 86400;
      await set({ state: next, log: [...log.filter((s) => s.end > cutoff), ...fresh] });
  });
}

async function send(): Promise<{ ok: boolean; sent?: number; error?: string }> {
  await look();
  const c = await config();
  if (!c.server || !c.token) return { ok: false, error: "not set up" };
  const { state = { open: null, queue: [] } } = await get("state");
  const { spans, n } = batch(state);
  let result: { ok: boolean; sent?: number; error?: string } = { ok: true, sent: 0 };
  if (spans.length) {
    try {
      const r = await api("/usage", {
        method: "POST",
        body: JSON.stringify({
          device: { name: c.device, kind: "browser", platform: NAME },
          spans: spans.map((s) => ({
            app: NAME,
            domain: s.domain,
            start: new Date(s.start * 1000).toISOString(),
            end: new Date(s.end * 1000).toISOString(),
          })),
        }),
      });
      if (r.ok) {
        await serial(async () => {
          const latest = (await get("state")).state ?? { open: null, queue: [] };
          latest.queue = latest.queue.slice(n);
          await set({ state: latest });
        });
        result = { ok: true, sent: spans.length };
      } else result = { ok: false, error: `Soros refused (${r.status})` };
    } catch {
      result = { ok: false, error: "can't reach Soros (offline?)" };
    }
  }
  await flushOverrides();
  const pending = ((await get("state")).state ?? { queue: [] }).queue.length;
  await set({ last: { at: Date.now(), ...result, pending } });
  return result;
}

// ---------------------------------------------------------------- policy and blocking

async function fetchPolicy(): Promise<void> {
  try {
    const r = await api("/policy");
    if (r.ok) await set({ policy: { data: (await r.json()) as Policy, fetchedAt: Date.now() } });
  } catch {
    // offline: keep using the last policy
  }
}

async function decision(domain: string): Promise<Decision> {
  const { policy, log = [], state, granted = {} } = await get("policy", "log", "state", "granted");
  if (!policy) return { kind: "fine" };
  const local = [...log, ...(state?.open ? [state.open] : [])];
  const g: Record<number, number> = {};
  for (const [k, v] of Object.entries(granted)) g[Number(k)] = v;
  return decide(policy.data, domain, { now: new Date(), local, fetchedAt: policy.fetchedAt, granted: g });
}

const today = () => new Date().toLocaleDateString("sv"); // YYYY-MM-DD

async function guard(tab: chrome.tabs.Tab): Promise<void> {
  if (tab.id === undefined || tab.incognito) return;
  const url = tab.pendingUrl || tab.url || "";
  const domain = siteOf(url);
  if (!domain) return;
  const c = await config();
  if (!c.enabled || !c.blocking) return;
  const d = await decision(domain);
  if (d.kind === "fine") return;
  if (d.kind === "nudge") {
    const { nudged = {} } = await get("nudged");
    if (nudged[d.limit.id] === today()) return;
    await set({ nudged: { ...nudged, [d.limit.id]: today() } });
    chrome.notifications.create(`limit-${d.limit.id}`, {
      type: "basic",
      iconUrl: "icon-128.png",
      title: d.limit.minutes === 0 ? `${d.name} isn't for now` : `Your ${dur(d.limit.minutes)} of ${d.name} today is used up`,
      message: "Soros Time",
    });
    return;
  }
  const q = new URLSearchParams({ site: domain, name: d.name, back: url });
  if (d.kind === "focus") {
    q.set("kind", "focus");
    q.set("activity", d.activity);
    q.set("since", String(d.since));
    q.set("until", String(d.until));
  } else {
    q.set("kind", "limit");
    q.set("limit", String(d.limit.id));
    q.set("minutes", String(d.limit.minutes));
    q.set("used", String(d.usedMin));
    if (d.limit.from_time && d.limit.until_time) q.set("window", `${d.limit.from_time}–${d.limit.until_time}`);
  }
  await chrome.tabs.update(tab.id, { url: `${BLOCKED}?${q}` });
}

async function guardAll(): Promise<void> {
  const tabs = await chrome.tabs.query({ active: true });
  for (const t of tabs) await guard(t);
}

// ---------------------------------------------------------------- more time and focus

async function flushOverrides(): Promise<void> {
  const { outbox = [] } = await get("outbox");
  if (!outbox.length) return;
  const c = await config();
  const left = [];
  for (const o of outbox) {
    try {
      const r = await api("/overrides", { method: "POST", body: JSON.stringify({ ...o, device: c.device }) });
      if (!r.ok && r.status >= 500) left.push(o);
    } catch {
      left.push(o);
    }
  }
  await set({ outbox: left });
}

async function moreTime(limitId: number, minutes: number, reason: string): Promise<void> {
  const { granted = {}, outbox = [] } = await get("granted", "outbox");
  const until = Date.now() + minutes * 60_000;
  const g = Object.fromEntries(Object.entries(granted).filter(([, v]) => v > Date.now()));
  g[limitId] = until;
  outbox.push({ limit_id: limitId, minutes, reason, uuid: crypto.randomUUID(), at: new Date().toISOString() });
  await set({ granted: g, outbox });
  void flushOverrides();
}

async function setNow(body: { activity: string | null; minutes?: number; block?: boolean }): Promise<{ ok: boolean; error?: string }> {
  try {
    const r = await api("/now", { method: "POST", body: JSON.stringify({ ...body, via: "strata" }) });
    if (r.status === 403) return { ok: false, error: "Your Soros token needs the time:write scope to start Focus sessions." };
    if (!r.ok) return { ok: false, error: `Soros refused (${r.status})` };
    await fetchPolicy();
    await guardAll();
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error && e.message === "not set up" ? "Set up Soros first." : "Can't reach Soros." };
  }
}

async function status(): Promise<Status> {
  const c = await config();
  const { policy, last, log = [], state } = await get("policy", "last", "log", "state");
  const local = [...log, ...(state?.open ? [state.open] : [])];
  return { configured: !!(c.server && c.token), enabled: c.enabled, blocking: c.blocking, server: c.server, policy: policy ?? null, last: last ?? null, local };
}

// ---------------------------------------------------------------- wiring

/** A Soros read for the side panel, with errors as data. */
async function fetched(req: Promise<Response>): Promise<Fetched<unknown>> {
  try {
    const r = await req;
    if (r.ok) return { ok: true, data: await r.json() };
    let detail = "";
    try {
      detail = String(((await r.json()) as { detail?: unknown }).detail ?? "");
    } catch {
      /* not JSON */
    }
    const why = r.status === 401 || r.status === 403 ? "the token can't do this" : `Soros answered ${r.status}`;
    return { ok: false, status: r.status, error: detail ? `${why}: ${detail}` : why };
  } catch (e) {
    return { ok: false, error: e instanceof Error && e.message === "not set up" ? "Soros isn't set up" : "Soros didn't answer" };
  }
}

chrome.runtime.onMessage.addListener((msg: Msg, _sender, reply) => {
  const run = async (): Promise<unknown> => {
    switch (msg.type) {
      case "send":
        await send();
        await fetchPolicy();
        return status();
      case "status":
        return status();
      case "focus":
        return setNow({ activity: msg.activity, minutes: msg.minutes, block: msg.block });
      case "stop":
        return setNow({ activity: null });
      case "more":
        await moreTime(msg.limitId, msg.minutes, msg.reason);
        return { ok: true };
      case "configChanged":
        await fetchPolicy();
        await look();
        return status();
      case "report":
        return fetched(api("?timeline=false"));
      case "week":
        return fetched(api("/week"));
      case "chat":
        return fetched(root("/ai/chat", { method: "POST", body: JSON.stringify({ prompt: msg.prompt, history: msg.history.slice(-20) }) }));
    }
  };
  run().then(reply, (e) => reply({ ok: false, error: String(e) }));
  return true;
});

chrome.tabs.onActivated.addListener(({ tabId }) => {
  void look();
  void chrome.tabs.get(tabId).then(guard).catch(() => {});
});
chrome.tabs.onUpdated.addListener((_id, change, tab) => {
  if (change.url) {
    if (tab.active) void look();
    void guard(tab);
  }
});
chrome.windows.onFocusChanged.addListener(() => void look());
chrome.idle.setDetectionInterval(IDLE_S);
chrome.idle.onStateChanged.addListener(() => void look());
chrome.alarms.create("look", { periodInMinutes: 0.5 });
chrome.alarms.create("send", { periodInMinutes: 1 });
chrome.alarms.onAlarm.addListener((a) => {
  if (a.name === "send") void send().then(fetchPolicy).then(guardAll);
  else void look().then(guardAll);
});
chrome.runtime.onStartup.addListener(() => void fetchPolicy());
chrome.runtime.onInstalled.addListener((d) => {
  void fetchPolicy();
  if (d.reason === "install") void welcomeOnce();
});

/**
 * Show the options page the first time only. Strata loads its bundled extensions from the command line,
 * and Chromium reports every start of such an extension as an install: without the note this opened at
 * every launch.
 */
async function welcomeOnce(): Promise<void> {
  const got = (await chrome.storage.local.get(["config", "welcomed"])) as { config?: Partial<Config>; welcomed?: boolean };
  if (got.welcomed || got.config?.server) return;
  await chrome.storage.local.set({ welcomed: true });
  await chrome.runtime.openOptionsPage();
}
void look();

// Ctrl+Shift+S (the kit's binding) opens the Soros side panel in this window.
chrome.commands.onCommand.addListener((command, tab) => {
  if (command === "open-panel" && tab?.windowId !== undefined) void chrome.sidePanel.open({ windowId: tab.windowId });
});

// ---------------------------------------------------------------- new tab (design/spec/07)

// Strata Home's focus line. Only Strata Home (fixed id) is answered, and only with what the line shows:
// whether Soros is set up, the session running now, and minutes on task today (cached for a minute).
let onTaskCache: { at: number; minutes: number | null } | null = null;

async function focusToday(): Promise<{ configured: boolean; now: { name: string; until: number | null } | null; onTaskMinutes: number | null }> {
  const s = await status();
  if (!s.configured) return { configured: false, now: null, onTaskMinutes: null };
  const cur = s.policy?.data.current;
  const until = cur?.until ? Date.parse(cur.until) : NaN;
  const now = cur ? { name: `${cur.icon ?? ""} ${cur.name}`.trim(), until: until > Date.now() ? until : null } : null;
  if (!onTaskCache || Date.now() - onTaskCache.at > 60_000) {
    const r = (await fetched(api("?timeline=false"))) as Fetched<{ totals?: Record<string, number> }>;
    onTaskCache = { at: Date.now(), minutes: r.ok ? r.data.totals?.on_task_minutes ?? null : null };
  }
  return { configured: true, now, onTaskMinutes: onTaskCache.minutes };
}

chrome.runtime.onMessageExternal.addListener((msg: { type?: string }, sender, reply) => {
  if (sender.id !== HOME_ID || !msg || typeof msg !== "object") return;
  if (msg.type === "strata.focus.today") {
    void focusToday().then(reply, () => reply(null));
    return true;
  }
  if (msg.type === "strata.focus.open") {
    // "Start focus" on the new tab opens Soros's own popup, where a session is started as usual.
    void chrome.action.openPopup().then(() => reply(true), () => reply(false));
    return true;
  }
});
