import { dur } from "./policy";
import { ask } from "./messages";
import { clock, strata, type Layer } from "./view";
import { applyKit, h, icon, layersMark } from "../../shared/ui";
import { hhmm } from "./view";

void applyKit();

const q = new URLSearchParams(location.search);
const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const name = q.get("name") ?? q.get("site") ?? "This site";
const back = q.get("back") ?? "";

// Going "back" would usually land on the blocked site again, so leave to a new tab page instead.
function goBack(): void {
  void chrome.tabs.getCurrent().then((t) => {
    if (t?.id !== undefined) void chrome.tabs.update(t.id, { url: "chrome://newtab" });
  });
}
$("back").addEventListener("click", goBack);
$("mark").append(layersMark(40));
$("back-icon").append(icon("back", 14));

function drawStrata(layers: Layer[], label: string): void {
  const box = $("strata");
  box.hidden = false;
  box.setAttribute("aria-label", label);
  box.replaceChildren(
    ...layers.map((l) => {
      const i = h("i", { className: l.state === "done" ? "is-done" : l.state === "now" ? "is-now" : "" });
      if (l.p !== undefined) i.style.setProperty("--p", `${l.p}%`);
      return i;
    }),
  );
}

if (q.get("kind") === "focus") {
  const until = Number(q.get("until"));
  const since = Number(q.get("since")) || until - 25 * 60_000;
  document.title = `Focus: ${q.get("activity")}`;
  $("title").textContent = `${name} can wait`;
  $("why").replaceChildren("You're in a Focus session for ", h("b", { textContent: q.get("activity") ?? "" }), ".");
  if (until > 0) {
    $("opens").hidden = false;
    $("opens").textContent = `Opens again at ${hhmm(until)}`;
  }
  const timer = $("timer");
  timer.hidden = false;
  const tick = () => {
    const left = until - Date.now();
    if (left <= 0) {
      // The session is over: the site is allowed again.
      if (back) location.replace(back);
      return;
    }
    timer.textContent = clock(left);
    drawStrata(strata(until - since, Date.now() - since), `${clock(left)} left of the session`);
  };
  tick();
  setInterval(tick, 1000);
} else {
  const minutes = Number(q.get("minutes"));
  const used = Number(q.get("used"));
  const win = q.get("window");
  document.title = `${name}: limit reached`;
  $("title").textContent = minutes === 0 ? `No ${name} now` : `${name} is done for today`;
  $("why").textContent =
    minutes === 0
      ? `Your limit says no ${name}${win ? ` between ${win}` : ""}.`
      : `You've used ${dur(used)} of your ${dur(minutes)}${win ? ` (${win})` : ""}.`;
  $("more").hidden = false;
  if (minutes > 0) {
    const n = Math.min(12, Math.max(4, Math.round(minutes / 10)));
    drawStrata(strata(n * 5 * 60_000, Math.min(used, minutes) / minutes * n * 5 * 60_000), `${dur(used)} of ${dur(minutes)} used`);
  }
  let chosen = 5;
  document.querySelectorAll<HTMLButtonElement>("#more-form button").forEach((b) =>
    b.addEventListener("click", () => (chosen = Number(b.dataset.min))),
  );
  $<HTMLFormElement>("more-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    await ask({ type: "more", limitId: Number(q.get("limit")), minutes: chosen, reason: $<HTMLInputElement>("reason").value.trim() });
    if (back) location.replace(back);
  });
}
