import { checkServer } from "./tracking";
import { ask } from "./messages";

const $ = <T extends HTMLElement = HTMLInputElement>(id: string) => document.getElementById(id) as T;
const status = (text: string, cls = "") => {
  const s = $<HTMLParagraphElement>("status");
  s.className = cls;
  s.textContent = text;
};

async function load(): Promise<void> {
  const { config = {} } = (await chrome.storage.local.get("config")) as { config?: Record<string, unknown> };
  $("server").value = String(config.server ?? "");
  $("token").value = String(config.token ?? "");
  $("device").value = String(config.device ?? "");
  $("enabled").checked = config.enabled !== false;
  $("blocking").checked = config.blocking !== false;
}

$<HTMLFormElement>("f").addEventListener("submit", async (e) => {
  e.preventDefault();
  const checked = checkServer($("server").value);
  if (!checked.ok) return status(checked.error, "bad");
  const origin = new URL(checked.server).origin;
  // Permission to talk to your server, and only to it.
  const granted = await chrome.permissions.request({ origins: [origin + "/*"] }).catch(() => false);
  if (!granted) return status("The extension needs permission to reach your Soros server.", "bad");
  await chrome.storage.local.set({
    config: {
      server: checked.server,
      token: $("token").value.trim(),
      device: $("device").value.trim(),
      enabled: $("enabled").checked,
      blocking: $("blocking").checked,
    },
  });
  status("Saved. Checking Soros…");
  const s = await ask<{ policy: unknown; last: { ok: boolean; error?: string } | null }>({ type: "send" });
  if (s.policy) status("Connected to Soros.", "ok");
  else status(s.last?.error ? `Saved, but ${s.last.error}.` : "Saved, but Soros didn't answer. Check the address and token.", "bad");
});

void load();
