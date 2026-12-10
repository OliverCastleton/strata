// youtube.com in the Strata skin. YouTube colours almost everything through its own CSS variables
// (--yt-spec-*); static/yt-skin.css points them at the skin's tokens when <html> carries the attributes set
// here. Light or dark follows YouTube's own setting (its `dark` attribute), so images and icons YouTube
// draws for that mode still fit; only the colours come from the skin. Off switch: the gear menu on Strata's
// YouTube page ("YouTube in your skin").

import { baseSkin, normalizePrefs, tokenOverrides, type UiPrefs } from "../../shared/ui";
import { UI_KEY } from "../../shared/ui-sync";
import { YT_KEY, normalizeYt } from "./yt";

export interface SkinAttrs {
  skin: string;
  theme: "dark" | "light";
  /** Token overrides (the Omarchy skin's colours). */
  vars: Record<string, string>;
}

/** The attributes <html> should carry, or null when YouTube keeps its own colours. */
export function skinAttrs(ui: UiPrefs, on: boolean, ytDark: boolean): SkinAttrs | null {
  if (!on) return null;
  return { skin: baseSkin(ui), theme: ytDark ? "dark" : "light", vars: tokenOverrides(ui) };
}

let varNames: string[] = [];

export function applySkinAttrs(root: HTMLElement, a: SkinAttrs | null): void {
  const d = root.dataset;
  for (const n of varNames) root.style.removeProperty(n);
  varNames = [];
  if (!a) {
    if (d.strataSkin === undefined) return;
    delete d.strataSkin;
    delete d.skin;
    delete d.theme;
    return;
  }
  if (d.skin !== a.skin) d.skin = a.skin;
  if (d.theme !== a.theme) d.theme = a.theme;
  if (d.strataSkin !== "") d.strataSkin = "";
  for (const [n, v] of Object.entries(a.vars)) root.style.setProperty(n, v);
  varNames = Object.keys(a.vars);
}

/** Content script side: keep <html> in step with the skin, the switch and YouTube's dark mode. */
export function startYtSkin(): void {
  const root = document.documentElement;
  let ui = normalizePrefs(undefined);
  let on = true;
  const apply = () => applySkinAttrs(root, skinAttrs(ui, on, root.hasAttribute("dark")));
  void chrome.storage.local.get([UI_KEY, YT_KEY]).then((got) => {
    ui = normalizePrefs(got[UI_KEY]);
    on = normalizeYt(got[YT_KEY]).skin;
    apply();
  });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local") return;
    if (UI_KEY in changes) ui = normalizePrefs(changes[UI_KEY].newValue);
    if (YT_KEY in changes) on = normalizeYt(changes[YT_KEY].newValue).skin;
    if (UI_KEY in changes || YT_KEY in changes) apply();
  });
  new MutationObserver(apply).observe(root, { attributes: true, attributeFilter: ["dark"] });
}
