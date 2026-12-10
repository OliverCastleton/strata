// The "Omarchy" skin: Strata takes its colours from the current Omarchy theme. The sidebar reads the theme
// through a small native host that ships with the Arch package (packaging/arch/strata-omarchy-host); the
// colours travel to the other extensions inside the shared skin preference (ui-sync), and every page turns
// them into skin tokens here. Structure (radii, fonts, spacing) comes from the Slate skin.

export const OMARCHY_HOST = "dev.strata.omarchy";
/** Skin whose structure the Omarchy colours sit on. */
export const OMARCHY_BASE_SKIN = "slate";

export interface OmarchyPalette {
  /** Theme folder name, e.g. "tokyo-night". */
  name: string;
  light: boolean;
  accent: string;
  background: string;
  foreground: string;
  /** Omarchy's browser colour (chromium.theme), else the background. */
  chromium: string;
  /** color0 to color15 where the theme has them. */
  ansi: string[];
}

const HEX = /^#[0-9a-f]{6}$/i;
const hex = (v: unknown): string | undefined => (typeof v === "string" && HEX.test(v) ? v.toLowerCase() : undefined);

/** What the native host answered, as a palette, or undefined when this isn't Omarchy or the answer is unusable. */
export function paletteFromHost(raw: unknown): OmarchyPalette | undefined {
  const r = raw as { omarchy?: unknown; name?: unknown; light?: unknown; chromium?: unknown; colors?: Record<string, unknown> } | null;
  if (!r || r.omarchy !== true || !r.colors || typeof r.colors !== "object") return undefined;
  const c = r.colors;
  const background = hex(c.background);
  const foreground = hex(c.foreground);
  if (!background || !foreground) return undefined;
  const ansi: string[] = [];
  for (let i = 0; i < 16; i++) {
    const v = hex(c[`color${i}`]);
    if (!v) break;
    ansi.push(v);
  }
  return {
    name: typeof r.name === "string" ? r.name.slice(0, 60) : "",
    light: r.light === true,
    accent: hex(c.accent) ?? ansi[4] ?? foreground,
    background,
    foreground,
    chromium: hex(r.chromium) ?? background,
    ansi,
  };
}

/** Palette stored inside the shared preference (already normalized once; this guards old or odd values). */
export function normalizePalette(raw: unknown): OmarchyPalette | undefined {
  const p = raw as Partial<OmarchyPalette> | null | undefined;
  if (!p || typeof p !== "object") return undefined;
  const background = hex(p.background);
  const foreground = hex(p.foreground);
  if (!background || !foreground) return undefined;
  return {
    name: typeof p.name === "string" ? p.name.slice(0, 60) : "",
    light: p.light === true,
    accent: hex(p.accent) ?? foreground,
    background,
    foreground,
    chromium: hex(p.chromium) ?? background,
    ansi: Array.isArray(p.ansi) ? p.ansi.map(hex).filter((x): x is string => !!x).slice(0, 16) : [],
  };
}

export function samePalette(a: OmarchyPalette | undefined, b: OmarchyPalette | undefined): boolean {
  return JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
}

const mix = (a: string, pct: number, b: string) => `color-mix(in srgb, ${a} ${pct}%, ${b})`;

/** Kit tokens (--st-*) for a palette. Surfaces step from the background toward the foreground. */
export function omarchyTokens(p: OmarchyPalette): Record<string, string> {
  const { background: bg, foreground: fg, accent } = p;
  const lift = p.light ? 0 : 1; // dark themes raise surfaces a little more
  const a = p.ansi;
  const group = (i: number, fallback: string) => a[i] ?? fallback;
  return {
    "--st-page": bg,
    "--st-chrome": mix(bg, 94 - lift * 2, fg),
    "--st-surface": mix(bg, 92 - lift * 2, fg),
    "--st-raised": mix(bg, 86 - lift * 2, fg),
    "--st-field": mix(bg, 90 - lift * 2, fg),
    "--st-hover": mix(fg, 8, "transparent"),
    "--st-active-bg": mix(bg, 80, fg),
    "--st-active-text": fg,
    "--st-active-ring": mix(fg, 10, "transparent"),
    "--st-border": mix(fg, 12, "transparent"),
    "--st-border-strong": mix(fg, 24, "transparent"),
    "--st-text": fg,
    "--st-text-2": mix(fg, 78, bg),
    "--st-text-3": mix(fg, 60, bg),
    "--st-accent": accent,
    "--st-accent-hover": mix(accent, 85, fg),
    "--st-on-accent": bg,
    "--st-accent-text": accent,
    "--st-focus": accent,
    "--st-danger": group(1, "#e06c75"),
    "--st-g-grey": group(8, mix(fg, 60, bg)),
    "--st-g-red": group(1, "#e06c75"),
    "--st-g-green": group(2, "#98c379"),
    "--st-g-yellow": group(3, "#e5c07b"),
    "--st-g-blue": group(4, "#61afef"),
    "--st-g-purple": group(5, "#c678dd"),
    "--st-g-cyan": group(6, "#56b6c2"),
    "--st-g-pink": group(13, group(5, "#c678dd")),
    "--st-g-orange": group(11, group(3, "#d19a66")),
    "--st-g-on": bg,
  };
}

/** Browser seed colour (0xRRGGBB) for chrome.strata.setBrowserTheme. */
export function seedOf(p: OmarchyPalette): number {
  return parseInt(p.chromium.slice(1), 16);
}
