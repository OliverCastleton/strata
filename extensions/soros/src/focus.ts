import { dur, limitText, localUseS, verdict, type Limit, type Policy } from "./policy";
import { ask, type Status } from "./messages";
import { clock, hhmm, strata } from "./view";
import { h } from "../../shared/ui";

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

let ticker: number | undefined;

/** Sites Soros knows whose category is a distraction for this activity. */
export function distractingSites(p: Policy, activity: string): string[] {
  return Object.entries(p.categories)
    .filter(([d]) => verdict(p, activity, d) === "distraction")
    .map(([d]) => d)
    .sort();
}

function favImg(domain: string): HTMLImageElement {
  const u = new URL(chrome.runtime.getURL("/_favicon/"));
  u.searchParams.set("pageUrl", `https://${domain}/`);
  u.searchParams.set("size", "32");
  return h("img", { className: "st-fav", src: u.toString(), alt: "" });
}

function drawStrata(box: HTMLElement, since: number, until: number): void {
  const layers = strata(until - since, Date.now() - since);
  box.replaceChildren(
    ...layers.map((l) => {
      const i = h("i", { className: l.state === "done" ? "is-done" : l.state === "now" ? "is-now" : "" });
      if (l.p !== undefined) i.style.setProperty("--p", `${l.p}%`);
      return i;
    }),
  );
  const doneMin = Math.round(Math.min(until - since, Date.now() - since) / 60000);
  box.setAttribute("aria-label", `${doneMin} of ${Math.round((until - since) / 60000)} minutes done`);
}

export function render(s: Status): void {
  $("setup").hidden = s.configured;
  $("main").hidden = !s.configured;
  const sync = $("sync");
  const last = s.last;
  sync.hidden = !s.configured || !last;
  if (last) {
    sync.textContent = last.ok ? `synced ${hhmm(last.at)}` : "offline";
    sync.title = last.ok ? "" : last.error ?? "";
    sync.className = "st-chip " + (last.ok ? "is-ok" : "is-bad");
  }
  if (!s.configured) return;

  const p = s.policy?.data;
  const cur = p?.current;
  const since = cur ? Date.parse(cur.since) : NaN;
  const until = cur?.until ? Date.parse(cur.until) : NaN;
  const timed = !!cur && until > Date.now();
  $("running").hidden = !cur;
  $("start-label").textContent = cur ? "Start something else" : "Focus session";
  clearInterval(ticker);
  if (cur) {
    $("now-label").textContent = timed ? (cur.block ? "Focus session" : "Session") : "Now";
    $("now").textContent = `${cur.icon ?? ""} ${cur.name}`.trim();
    $("timer-box").hidden = !timed;
    $("strata").hidden = !timed;
    $("now-detail").hidden = timed;
    $("now-detail").textContent = `since ${hhmm(since)}`;
    if (timed) {
      const tick = () => {
        $("timer").textContent = clock(until - Date.now());
        $("timer-detail").textContent =
          `left of ${dur(Math.round((until - since) / 60000))} · ends ${hhmm(until)}` + (cur.block ? " · blocking distractions" : "");
        drawStrata($("strata"), since, until);
        if (Date.now() >= until) void refresh();
      };
      tick();
      ticker = setInterval(tick, 1000) as unknown as number;
    }
  }

  const list = document.getElementById("blocked-list");
  if (list) {
    const sites = cur?.block && timed && p ? distractingSites(p, cur.slug) : [];
    list.hidden = !sites.length;
    list.replaceChildren(
      h("div", { className: "st-label", attrs: { style: "padding:0" }, textContent: "Blocked while focusing" }),
      ...sites.slice(0, 4).map((d) => h("div", { className: "st-row" }, favImg(d), h("span", { className: "st-grow st-ellipsis", textContent: d }))),
      ...(sites.length > 4 ? [h("span", { className: "st-muted", textContent: `and ${sites.length - 4} more` })] : []),
    );
  }

  const sel = $<HTMLSelectElement>("activity");
  const chosen = sel.value;
  sel.replaceChildren(...(p?.activities ?? []).map((a) => h("option", { value: a.slug, textContent: `${a.icon ?? ""} ${a.name}`.trim() })));
  if (chosen) sel.value = chosen;
  else if (cur) sel.value = cur.slug;

  const limits = $("limits");
  const day = ((new Date().getDay() + 6) % 7) + 1;
  const todays = (p?.limits ?? []).filter((l: Limit) => l.days.includes(day) && l.match !== "app");
  if (!todays.length) {
    limits.className = "st-muted";
    limits.textContent = p ? "No limits for sites today." : "Waiting for Soros…";
    return;
  }
  limits.className = "st-list";
  limits.replaceChildren(
    ...todays.map((l) => {
      const used = Math.floor(((l.used_minutes ?? 0) * 60 + localUseS(l, p!, s.local, s.policy!.fetchedAt, new Date())) / 60);
      const pct = l.minutes ? Math.min(100, (used / l.minutes) * 100) : 100;
      const bar = h("i");
      bar.style.width = pct + "%";
      return h(
        "div",
        { className: "so-limit" },
        h(
          "div",
          { className: "st-row", attrs: { style: "min-height:0" } },
          h("span", { className: "st-grow st-ellipsis", textContent: limitText(l) + (l.mode === "block" ? "" : " (nudge)") }),
          h("span", { className: "st-mono st-muted", textContent: l.minutes ? `${dur(used)} / ${dur(l.minutes)}` : "not now" }),
        ),
        h("div", { className: "so-meter" + (used >= l.minutes ? " is-full" : "") }, bar),
      );
    }),
  );
}

export async function refresh(): Promise<void> {
  render(await ask<Status>({ type: "status" }));
}

/** Wire up the Focus controls (same ids in the popup and the side panel). */
export function initFocus(): void {
  document.querySelectorAll<HTMLButtonElement>("#durations button").forEach((b) =>
    b.addEventListener("click", async () => {
      $("error").textContent = "";
      const activity = $<HTMLSelectElement>("activity").value;
      if (!activity) return;
      const r = await ask<{ ok: boolean; error?: string }>({
        type: "focus",
        activity,
        minutes: Number(b.dataset.min),
        block: $<HTMLInputElement>("block").checked,
      });
      if (!r.ok) $("error").textContent = r.error ?? "Couldn't start.";
      await refresh();
    }),
  );
  $("stop").addEventListener("click", async () => {
    const r = await ask<{ ok: boolean; error?: string }>({ type: "stop" });
    if (!r.ok) $("error").textContent = r.error ?? "Couldn't stop.";
    await refresh();
  });
  $("open-setup").addEventListener("click", () => void chrome.runtime.openOptionsPage());
}
