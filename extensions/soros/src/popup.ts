import { dur, limitText, localUseS, type Limit } from "./policy";
import { ask, type Status } from "./messages";

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

function render(s: Status): void {
  $("setup").hidden = s.configured;
  $("main").hidden = !s.configured;
  if (!s.configured) return;
  const p = s.policy?.data;
  const cur = p?.current;
  const until = cur?.until ? Date.parse(cur.until) : NaN;
  if (cur) {
    $("now").textContent = `${cur.icon ?? ""} ${cur.name}`.trim();
    const parts = [`since ${new Date(cur.since).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`];
    if (until > Date.now()) parts.push(`${Math.ceil((until - Date.now()) / 60000)} min left${cur.block ? ", blocking distractions" : ""}`);
    $("now-detail").textContent = parts.join(" · ");
  } else {
    $("now").textContent = "Nothing running";
    $("now-detail").textContent = "";
  }
  $("stop").hidden = !cur;

  const sel = $<HTMLSelectElement>("activity");
  const chosen = sel.value;
  sel.replaceChildren(
    ...(p?.activities ?? []).map((a) => {
      const o = document.createElement("option");
      o.value = a.slug;
      o.textContent = `${a.icon ?? ""} ${a.name}`.trim();
      return o;
    }),
  );
  if (chosen) sel.value = chosen;
  else if (cur) sel.value = cur.slug;

  const limits = $("limits");
  const day = ((new Date().getDay() + 6) % 7) + 1;
  const todays = (p?.limits ?? []).filter((l: Limit) => l.days.includes(day) && (l.match !== "app"));
  if (!todays.length) limits.textContent = p ? "No limits for sites today." : "Waiting for Soros…";
  else {
    limits.replaceChildren(
      ...todays.map((l) => {
        const used = Math.floor(((l.used_minutes ?? 0) * 60 + localUseS(l, p!, s.local, s.policy!.fetchedAt, new Date())) / 60);
        const div = document.createElement("div");
        div.className = "limit";
        const pct = l.minutes ? Math.min(100, (used / l.minutes) * 100) : 100;
        div.innerHTML = `<div class="row"><span></span><span class="muted"></span></div><div class="bar"><i></i></div>`;
        div.querySelector(".row span")!.textContent = limitText(l) + (l.mode === "block" ? "" : " (nudge)");
        div.querySelector(".row .muted")!.textContent = l.minutes ? `${dur(used)} used` : "";
        (div.querySelector(".bar i") as HTMLElement).style.width = pct + "%";
        if (used >= l.minutes) div.querySelector(".bar")!.classList.add("full");
        return div;
      }),
    );
  }
  const last = s.last;
  $("last").textContent = last
    ? last.ok
      ? `Synced ${new Date(last.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`
      : last.error ?? ""
    : "";
  $("last").className = last && !last.ok ? "bad" : "muted";
}

async function refresh(): Promise<void> {
  render(await ask<Status>({ type: "status" }));
}

document.querySelectorAll<HTMLButtonElement>(".durations button").forEach((b) =>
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
$("settings").addEventListener("click", () => void chrome.runtime.openOptionsPage());
$("open-setup").addEventListener("click", () => void chrome.runtime.openOptionsPage());

void refresh().then(() => ask<Status>({ type: "send" }).then(render));
