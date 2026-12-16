// Strata design kit glue shared by the bundled extensions: skin and theme
// preferences, and the kit's line icons. The CSS and fonts come from
// design/ and are copied into each extension's dist/kit/ by build.mjs.

import { UI_KEY, broadcastPrefs } from "./ui-sync";
import { OMARCHY_BASE_SKIN, normalizePalette, omarchyTokens, type OmarchyPalette } from "./omarchy";

export const SKINS = ["dune", "basalt", "slate", "mica"] as const;
export type Skin = (typeof SKINS)[number];
export const THEMES = ["system", "dark", "light"] as const;
export type ThemePref = (typeof THEMES)[number];

export const SKIN_LABELS: Record<Skin, string> = {
  dune: "Dune",
  basalt: "Basalt",
  slate: "Slate",
  mica: "Mica",
};
export const THEME_LABELS: Record<ThemePref, string> = {
  system: "Match system",
  dark: "Dark",
  light: "Light",
};

/** A kit skin, or "omarchy": colours from the current Omarchy theme (see omarchy.ts). */
export type SkinPref = Skin | "omarchy";

export interface UiPrefs {
  skin: SkinPref;
  theme: ThemePref;
  /** The Omarchy theme's colours, kept current by the sidebar where Omarchy is installed. */
  palette?: OmarchyPalette;
}

const KEY = UI_KEY;
export const DEFAULT_PREFS: UiPrefs = { skin: "dune", theme: "system" };

export function normalizePrefs(raw: unknown): UiPrefs {
  const r = (raw ?? {}) as Partial<UiPrefs>;
  const palette = normalizePalette(r.palette);
  return {
    skin: SKINS.includes(r.skin as Skin) || r.skin === "omarchy" ? (r.skin as SkinPref) : DEFAULT_PREFS.skin,
    theme: THEMES.includes(r.theme as ThemePref) ? (r.theme as ThemePref) : DEFAULT_PREFS.theme,
    ...(palette ? { palette } : {}),
  };
}

export async function loadPrefs(): Promise<UiPrefs> {
  const got = await chrome.storage.local.get(KEY);
  return normalizePrefs(got[KEY]);
}

/** Save the skin/theme here and in the other Strata extensions. */
export async function savePrefs(p: UiPrefs): Promise<void> {
  const raw = { ...normalizePrefs(p), updatedAt: Date.now() };
  await chrome.storage.local.set({ [KEY]: raw });
  await broadcastPrefs(raw);
}

export function resolveTheme(pref: ThemePref, systemDark: boolean): "dark" | "light" {
  if (pref === "system") return systemDark ? "dark" : "light";
  return pref;
}

function osName(): "windows" | "linux" {
  return /Win/i.test(navigator.userAgent) ? "windows" : "linux";
}

/** The kit skin whose CSS applies (the Omarchy skin sits on Slate). */
export function baseSkin(p: UiPrefs): Skin {
  return p.skin === "omarchy" ? OMARCHY_BASE_SKIN : p.skin;
}

/** Light or dark: the Omarchy skin follows the Omarchy theme, the others the preference. */
export function themeOf(p: UiPrefs, systemDark: boolean): "dark" | "light" {
  if (p.skin === "omarchy" && p.palette) return p.palette.light ? "light" : "dark";
  return resolveTheme(p.theme, systemDark);
}

/** Skins to offer: the kit's four, plus Omarchy where its colours are known. */
export function skinChoices(p: UiPrefs): { value: SkinPref; label: string }[] {
  const out: { value: SkinPref; label: string }[] = SKINS.map((s) => ({ value: s, label: SKIN_LABELS[s] }));
  if (p.palette || p.skin === "omarchy") out.push({ value: "omarchy", label: "Omarchy" });
  return out;
}

/** Token overrides (inline custom properties) for the Omarchy skin; empty for the others. */
export function tokenOverrides(p: UiPrefs): Record<string, string> {
  return p.skin === "omarchy" && p.palette ? omarchyTokens(p.palette) : {};
}

const painted = new WeakMap<HTMLElement, string[]>();

/** Set data-skin / data-theme and the Omarchy colours on `root`. */
export function paintKit(root: HTMLElement, p: UiPrefs, systemDark: boolean): void {
  root.dataset.skin = baseSkin(p);
  root.dataset.theme = themeOf(p, systemDark);
  for (const name of painted.get(root) ?? []) root.style.removeProperty(name);
  const vars = tokenOverrides(p);
  for (const [name, value] of Object.entries(vars)) root.style.setProperty(name, value);
  painted.set(root, Object.keys(vars));
}

/**
 * Put data-skin / data-theme / data-os on `root` and keep them current when
 * the stored preference or the system theme changes.
 */
export async function applyKit(root: HTMLElement = document.documentElement): Promise<UiPrefs> {
  const media = matchMedia("(prefers-color-scheme: dark)");
  // Listen before reading: a change saved while the first read is under way (the Omarchy colours arrive
  // right as Strata starts) would otherwise be lost until the next one.
  let prefs: UiPrefs | undefined;
  let changed = false;
  const apply = () => {
    if (!prefs) return;
    paintKit(root, prefs, media.matches);
    root.dataset.os = osName();
  };
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && changes[KEY]) {
      prefs = normalizePrefs(changes[KEY].newValue);
      changed = true;
      apply();
    }
  });
  media.addEventListener("change", apply);
  const loaded = await loadPrefs();
  if (!changed) prefs = loaded;
  apply();
  return prefs!;
}

// ------------------------------------------------------------------ icons
// Paths from the kit's examples (24 px grid, 1.7 stroke).

const PATHS = {
  folder: '<path d="M3 6h6l2 2h10v11H3z"/>',
  sidebar: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16"/>',
  search: '<circle cx="11" cy="11" r="6.5"/><path d="M16 16l4 4"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  chevron: '<path d="M6 9l6 6 6-6"/>',
  right: '<path d="M9 18l6-6-6-6"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  reopen: '<path d="M14 5h5v5M19 5l-8 8M18 14v5H5V6h5"/>',
  more: '<circle cx="12" cy="5" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="12" cy="19" r="1"/>',
  pencil: '<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="M13 7l4 4"/>',
  pin: '<path d="M9 4h6l-1 6 3 3H7l3-3z"/><path d="M12 13v7"/>',
  copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V4H4v12h4"/>',
  save: '<path d="M5 4h11l3 3v13H5z"/><path d="M8 4v5h7V4M8 20v-6h8v6"/>',
  ungroup: '<path d="M3 6h6l2 2h10v11H3z"/><path d="M9 13h6"/>',
  trash: '<path d="M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13"/>',
  palette: '<circle cx="12" cy="12" r="8.5"/><circle cx="8.5" cy="10" r="1"/><circle cx="12" cy="7.5" r="1"/><circle cx="15.5" cy="10" r="1"/><path d="M12 20.5c-1.5 0-2-1-2-2s1-2 2.5-2H15a5 5 0 0 0 5-5"/>',
  check: '<path d="M5 12l5 5 9-10"/>',
  expand: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16M13 10l2 2-2 2"/>',
  reset: '<path d="M4 11a8 8 0 1 1 2.3 6.3"/><path d="M4 4v7h7"/>',
  sound: '<path d="M4 9h4l5-4v14l-5-4H4z"/><path d="M17 9a4 4 0 0 1 0 6"/>',
  mute: '<path d="M4 9h4l5-4v14l-5-4H4z"/><path d="M17 9l4 6M21 9l-4 6"/>',
  play: '<path d="M7 5l12 7-12 7z"/>',
  stop: '<rect x="6" y="6" width="12" height="12" rx="1.5"/>',
  moon: '<path d="M19.5 14.5A7.5 7.5 0 1 1 9.5 4.5a6 6 0 0 0 10 10z"/>',
  clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
  soros: '<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="4.5"/><circle cx="12" cy="12" r="1"/>',
  back: '<path d="M15 18l-6-6 6-6"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M5.6 18.4l2.1-2.1M16.3 7.7l2.1-2.1"/>',
} as const;
export type IconName = keyof typeof PATHS;

export function icon(name: IconName, size = 15): SVGSVGElement {
  const t = document.createElement("template");
  t.innerHTML =
    `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" ` +
    `stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${PATHS[name]}</svg>`;
  return t.content.firstChild as SVGSVGElement;
}

/** The Strata/Soros layer mark (filled, 16 px grid). */
export function layersMark(size = 16): SVGSVGElement {
  const t = document.createElement("template");
  t.innerHTML =
    `<svg width="${size}" height="${size}" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">` +
    `<rect x="6" y="3" width="8" height="2" rx="0.5"/><rect x="2" y="7" width="12" height="2" rx="0.5"/>` +
    `<rect x="2" y="11" width="8" height="2" rx="0.5" opacity="0.7"/></svg>`;
  return t.content.firstChild as SVGSVGElement;
}

/** Small DOM builder used by the extension pages. */
export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Partial<HTMLElementTagNameMap[K]> & { className?: string; dataset?: Record<string, string>; attrs?: Record<string, string> } = {},
  ...children: (Node | string | null | undefined | false)[]
): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  const { dataset, attrs, ...rest } = props;
  Object.assign(e, rest);
  if (dataset) Object.assign(e.dataset, dataset);
  if (attrs) for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  for (const c of children) if (c !== null && c !== undefined && c !== false) e.append(c);
  return e;
}
