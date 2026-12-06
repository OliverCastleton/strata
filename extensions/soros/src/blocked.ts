import { dur } from "./policy";
import { ask } from "./messages";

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

if (q.get("kind") === "focus") {
  const until = Number(q.get("until"));
  document.title = `Focus: ${q.get("activity")}`;
  $("emoji").textContent = "🎯";
  $("title").textContent = `${name} can wait`;
  $("why").textContent = `You're in a Focus session for ${q.get("activity")}.`;
  const timer = $("timer");
  timer.hidden = false;
  const tick = () => {
    const left = until - Date.now();
    if (left <= 0) {
      // The session is over: the site is allowed again.
      if (back) location.replace(back);
      return;
    }
    const m = Math.floor(left / 60000);
    const s = Math.floor((left % 60000) / 1000);
    timer.textContent = `${m}:${String(s).padStart(2, "0")}`;
  };
  tick();
  setInterval(tick, 1000);
} else {
  const minutes = Number(q.get("minutes"));
  const used = Number(q.get("used"));
  const win = q.get("window");
  document.title = `${name}: limit reached`;
  $("emoji").textContent = "⏳";
  $("title").textContent = minutes === 0 ? `No ${name} now` : `${name} is done for today`;
  $("why").textContent =
    minutes === 0
      ? `Your limit says no ${name}${win ? ` between ${win}` : ""}.`
      : `You've used ${dur(used)} of your ${dur(minutes)}${win ? ` (${win})` : ""}.`;
  $("more").hidden = false;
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
