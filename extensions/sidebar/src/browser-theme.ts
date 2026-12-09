// Theme the browser itself (frame, tab strip, toolbar, menus) to match the
// Strata skin. Uses chrome.strata.setBrowserTheme, which only Strata builds
// with patches/strata/theme/browser-theme-api.patch have; elsewhere this does
// nothing. The browser builds its palette from one seed color per skin.
//
// The theme is set when the skin or light/dark choice changes, and once when
// a browser that has the API first runs this. It is not set on every start,
// so a theme picked by hand in the browser stays until the skin changes.

import { UI_KEY } from "../../shared/ui-sync";
import { baseSkin, normalizePrefs, type Skin, type UiPrefs } from "../../shared/ui";
import { seedOf } from "../../shared/omarchy";

export type ColorScheme = "system" | "light" | "dark";
export type ColorVariant = "tonal_spot" | "neutral" | "vibrant" | "expressive";

export interface BrowserTheme {
  color: number; // 0xRRGGBB
  colorScheme: ColorScheme;
  variant: ColorVariant;
}

// Seeds picked to land near each skin's chrome colors in the browser's palette.
export const SKIN_SEEDS: Record<Skin, { color: number; variant: ColorVariant }> = {
  dune: { color: 0xc8955a, variant: "neutral" }, // warm sand greys
  basalt: { color: 0x5f6368, variant: "neutral" }, // plain charcoal / stone
  slate: { color: 0x56708f, variant: "neutral" }, // cool blue-greys
  mica: { color: 0x7b6fb0, variant: "tonal_spot" }, // soft lavender glass
};

export const APPLIED_KEY = "strata.browserTheme";

export function browserThemeFor(prefs: UiPrefs): BrowserTheme {
  // The Omarchy skin seeds the browser with Omarchy's own browser colour (chromium.theme), as Omarchy does
  // for Chromium. On Omarchy its BrowserThemeColor policy usually themes the frame anyway; this keeps the
  // two the same and also works where that policy isn't set.
  if (prefs.skin === "omarchy" && prefs.palette) {
    return { color: seedOf(prefs.palette), variant: "tonal_spot", colorScheme: prefs.palette.light ? "light" : "dark" };
  }
  const seed = SKIN_SEEDS[baseSkin(prefs)];
  return { color: seed.color, variant: seed.variant, colorScheme: prefs.theme };
}

export function sameTheme(a: unknown, b: BrowserTheme): boolean {
  const x = a as Partial<BrowserTheme> | null | undefined;
  return !!x && x.color === b.color && x.colorScheme === b.colorScheme && x.variant === b.variant;
}

interface StrataApi {
  setBrowserTheme(theme: BrowserTheme): Promise<void>;
}

function api(): StrataApi | undefined {
  return (chrome as unknown as { strata?: StrataApi }).strata;
}

async function applyIfChanged(): Promise<void> {
  const strata = api();
  if (!strata) return;
  const got = await chrome.storage.local.get([UI_KEY, APPLIED_KEY]);
  const want = browserThemeFor(normalizePrefs(got[UI_KEY]));
  if (sameTheme(got[APPLIED_KEY], want)) return;
  try {
    await strata.setBrowserTheme(want);
    await chrome.storage.local.set({ [APPLIED_KEY]: want });
  } catch (e) {
    console.warn("Strata: could not set the browser theme", e);
  }
}

/** Call once from the sidebar's background. */
export function startBrowserTheme(): void {
  void applyIfChanged();
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && changes[UI_KEY]) void applyIfChanged();
  });
}
