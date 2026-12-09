import { checkServer } from "./tracking";
import { ask } from "./messages";
import { THEMES, THEME_LABELS, applyKit, h, layersMark, loadPrefs, savePrefs, skinChoices, type SkinPref, type ThemePref } from "../../shared/ui";

const $ = <T extends HTMLElement = HTMLInputElement>(id: string) => document.getElementById(id) as T;
const status = (text: string, cls = "") => {
  const s = $<HTMLParagraphElement>("status");
  s.className = cls === "bad" ? "so-bad" : cls === "ok" ? "so-ok" : "st-muted";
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

document.getElementById("mark")!.append(layersMark(22));
void applyKit().then((prefs) => {
  const skin = document.getElementById("skin") as HTMLSelectElement;
  const theme = document.getElementById("theme") as HTMLSelectElement;
  skin.append(...skinChoices(prefs).map((k) => h("option", { value: k.value, textContent: k.label })));
  theme.append(...THEMES.map((k) => h("option", { value: k, textContent: THEME_LABELS[k] })));
  skin.value = prefs.skin;
  theme.value = prefs.theme;
  // Keep the stored Omarchy colours (and anything else) when only the skin or theme changes.
  const save = () => void loadPrefs().then((now) => savePrefs({ ...now, skin: skin.value as SkinPref, theme: theme.value as ThemePref }));
  skin.addEventListener("change", save);
  theme.addEventListener("change", save);
});
