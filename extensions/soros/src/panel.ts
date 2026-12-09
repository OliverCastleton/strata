// The Soros side panel: Focus (same as the popup), Time today, and the Soros assistant.

import { dur } from "./policy";
import { ask, type ChatTurn, type Fetched, type Status } from "./messages";
import { initFocus, refresh, render } from "./focus";
import { localDay, weekBars } from "./view";
import { applyKit, h, icon, layersMark } from "../../shared/ui";

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
type Tab = "focus" | "time" | "ai";
let tab: Tab = "focus";
let configured = false;

// ---------------------------------------------------------------- tabs

function show(t: Tab): void {
  tab = t;
  document.querySelectorAll<HTMLButtonElement>(".st-seg button").forEach((b) => b.setAttribute("aria-selected", String(b.dataset.tab === t)));
  document.querySelectorAll<HTMLElement>("[data-pane]").forEach((p) => {
    if (p.dataset.pane !== t) p.hidden = true;
  });
  if (t === "focus") void refresh();
  else if (t === "time") {
    document.querySelector<HTMLElement>('[data-pane="time"]')!.hidden = false;
    void loadTime();
  } else {
    $("chat").hidden = false;
    $("ask").hidden = false;
    $("prompt").focus();
  }
  void chrome.storage.session.set({ "panel.tab": t });
}

// ---------------------------------------------------------------- time

interface Report {
  totals: Record<string, number>;
  activities: { slug: string; name: string; icon?: string | null; color?: string | null; net_minutes: number; target_minutes?: number | null }[];
  apps: { key: string; name: string; device: string; minutes: number; category?: string | null }[];
}
interface Week {
  days: { day: string; future?: boolean; screen_minutes?: number; computer_minutes?: number }[];
}

function stat(label: string, minutes: number | undefined): HTMLElement {
  return h("div", { className: "pa-stat" }, h("b", { textContent: minutes === undefined || minutes === null ? "–" : dur(minutes) }), h("span", { textContent: label }));
}

function favImg(domain: string): HTMLImageElement {
  const u = new URL(chrome.runtime.getURL("/_favicon/"));
  u.searchParams.set("pageUrl", `https://${domain}/`);
  u.searchParams.set("size", "32");
  return h("img", { className: "st-fav", src: u.toString(), alt: "" });
}

async function loadTime(): Promise<void> {
  const err = $("time-error");
  if (!configured) {
    err.hidden = false;
    err.textContent = "Set up Soros first (the gear above).";
    return;
  }
  const [rep, week] = await Promise.all([ask<Fetched<Report>>({ type: "report" }), ask<Fetched<Week>>({ type: "week" })]);
  err.hidden = rep.ok;
  if (!rep.ok) {
    err.textContent = rep.status === 403 || rep.status === 401 ? "The token needs the time:read scope to show this." : `Couldn't load today: ${rep.error}.`;
    return;
  }
  const r = rep.data;
  $("totals").replaceChildren(
    stat("Computer", r.totals.computer_minutes),
    stat("Phone", r.totals.screen_minutes),
    stat("On task", r.totals.on_task_minutes),
    stat("Distracted", r.totals.distraction_minutes),
  );
  if (week.ok) {
    const bars = weekBars(week.data.days, localDay());
    $("bars").setAttribute("aria-label", bars.map((b) => `${b.label} ${dur(b.minutes)}`).join(", "));
    $("bars").replaceChildren(
      ...bars.map((b) => {
        const i = h("i");
        i.style.height = `${b.pct}%`;
        return h("span", { className: b.today ? "is-today" : "", title: b.future ? "" : dur(b.minutes) }, i, b.label);
      }),
    );
  }
  const acts = r.activities.filter((a) => a.net_minutes > 0);
  $("acts").replaceChildren(
    h("div", { className: "st-label", attrs: { style: "padding:0" }, textContent: "Activities today" }),
    ...(acts.length
      ? acts.slice(0, 6).map((a) => {
          const dot = h("span", { className: "pa-dot" });
          if (a.color) dot.style.setProperty("--c", a.color);
          const target = a.target_minutes ? ` / ${dur(a.target_minutes)}` : "";
          return h(
            "div",
            { className: "st-row" },
            dot,
            h("span", { className: "st-grow st-ellipsis", textContent: `${a.icon ?? ""} ${a.name}`.trim() }),
            h("span", { className: "st-mono st-muted", textContent: dur(a.net_minutes) + target }),
          );
        })
      : [h("span", { className: "st-muted", textContent: "Nothing logged yet today." })]),
  );
  const sites = r.apps.filter((a) => a.device === "computer").slice(0, 8);
  $("sites").replaceChildren(
    h("div", { className: "st-label", attrs: { style: "padding:0" }, textContent: "Computer today" }),
    ...(sites.length
      ? sites.map((a) =>
          h(
            "div",
            { className: "st-row" },
            a.key.includes(".") ? favImg(a.key) : h("span", { className: "st-fav", textContent: (a.name || a.key)[0]?.toUpperCase() ?? "?" }),
            h("span", { className: "st-grow st-ellipsis", textContent: a.name || a.key }),
            h("span", { className: "st-mono st-muted", textContent: dur(a.minutes) }),
          ),
        )
      : [h("span", { className: "st-muted", textContent: "No computer time yet today." })]),
  );
}

/** Focus pane "Today": minutes on task, when the token can read time (time:read). Hidden otherwise. */
async function loadToday(): Promise<void> {
  if (!configured) return;
  const rep = await ask<Fetched<Report>>({ type: "report" });
  const on = rep.ok ? rep.data.totals.on_task_minutes : undefined;
  $("today").hidden = !on;
  if (on) $("today-on").textContent = dur(on);
}

// ---------------------------------------------------------------- assistant

let history: ChatTurn[] = [];

function bubble(turn: ChatTurn, meta?: string, err = false): HTMLElement {
  const b = h("div", { className: "st-msg" + (turn.role === "user" ? " is-me" : "") + (err ? " is-err" : ""), textContent: turn.content });
  if (meta) b.append(h("div", { className: "pa-meta", textContent: meta }));
  return b;
}

function drawChat(): void {
  const box = $("chat");
  box.replaceChildren(...(history.length ? history.map((t) => bubble(t)) : [$("chat-empty") ?? h("div")]));
  box.scrollTop = box.scrollHeight;
}

async function sendChat(prompt: string): Promise<void> {
  const box = $("chat");
  $("chat-empty")?.remove();
  const before = history.slice();
  history.push({ role: "user", content: prompt });
  box.append(bubble({ role: "user", content: prompt }));
  const wait = h("div", { className: "st-msg is-thinking", textContent: "Thinking…" });
  box.append(wait);
  box.scrollTop = box.scrollHeight;
  const r = await ask<Fetched<{ answer: string; provider?: string; model?: string; tools_used?: unknown[] }>>({ type: "chat", prompt, history: before });
  wait.remove();
  if (r.ok) {
    history.push({ role: "assistant", content: r.data.answer });
    const tools = r.data.tools_used?.length ? ` · ${r.data.tools_used.length} tool${r.data.tools_used.length > 1 ? "s" : ""}` : "";
    box.append(bubble({ role: "assistant", content: r.data.answer }, [r.data.provider, r.data.model].filter(Boolean).join(" · ") + tools));
  } else {
    history.pop();
    const why = r.status === 403 || r.status === 401 ? "The token needs the ai:chat scope for the assistant." : `Couldn't ask Soros: ${r.error}.`;
    box.append(bubble({ role: "assistant", content: why }, undefined, true));
  }
  box.scrollTop = box.scrollHeight;
  void chrome.storage.session.set({ "panel.chat": history.slice(-40) });
}

// ---------------------------------------------------------------- start

async function main(): Promise<void> {
  await applyKit();
  $("mark").append(layersMark(16));
  $("settings").append(icon("settings", 16));
  $("send").append(icon("right", 16));
  $("settings").addEventListener("click", () => void chrome.runtime.openOptionsPage());
  document.querySelectorAll<HTMLButtonElement>(".st-seg button").forEach((b) => b.addEventListener("click", () => show(b.dataset.tab as Tab)));
  $<HTMLFormElement>("ask").addEventListener("submit", (e) => {
    e.preventDefault();
    const input = $<HTMLInputElement>("prompt");
    const q = input.value.trim();
    if (!q) return;
    input.value = "";
    void sendChat(q);
  });
  initFocus();

  const saved = await chrome.storage.session.get(["panel.tab", "panel.chat"]);
  history = Array.isArray(saved["panel.chat"]) ? saved["panel.chat"] : [];
  if (history.length) drawChat();

  const s = await ask<Status>({ type: "status" });
  configured = s.configured;
  render(s);
  show((saved["panel.tab"] as Tab) ?? "focus");
  // Fresh numbers, then keep Focus current while the panel is open.
  void ask<Status>({ type: "send" }).then((st) => {
    configured = st.configured;
    if (tab === "focus") render(st);
  });
  void loadToday();
  setInterval(() => {
    if (tab === "focus") void refresh();
  }, 60_000);
}

void main();
