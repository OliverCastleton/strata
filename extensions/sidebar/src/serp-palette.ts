// Skin colours for the DuckDuckGo skin, copied from design/css/strata-tokens.css (test/serp.test.ts checks
// they still match). Content scripts can't load the kit's [data-skin] rules into DuckDuckGo's page.

export type SerpTheme = "dark" | "light";
export interface SerpPalette {
  "page": string;
  "surface": string;
  "raised": string;
  "text": string;
  "text-2": string;
  "text-3": string;
  "accent": string;
  "accent-text": string;
  "border": string;
  "border-strong": string;
  "hover": string;
  "on-accent": string;
  "radius-lg": string;
  "radius-md": string;
  "radius-sm": string;
}

export const PALETTES: Record<string, Record<SerpTheme, SerpPalette>> = {
  "dune": {
    "dark": {
      "page": "#171514",
      "surface": "#2a2522",
      "raised": "#38312c",
      "text": "#f1ebe3",
      "text-2": "#c4bab0",
      "text-3": "#a39a91",
      "accent": "#e3a857",
      "accent-text": "#ecba74",
      "border": "rgb(255 240 220 / 0.09)",
      "border-strong": "rgb(255 240 220 / 0.18)",
      "hover": "rgb(255 240 220 / 0.07)",
      "on-accent": "#1d1409",
      "radius-lg": "16px",
      "radius-md": "12px",
      "radius-sm": "9px"
    },
    "light": {
      "page": "#fffdf9",
      "surface": "#f8f4ee",
      "raised": "#ffffff",
      "text": "#241e18",
      "text-2": "#4f463d",
      "text-3": "#645a50",
      "accent": "#96570a",
      "accent-text": "#854c06",
      "border": "rgb(70 45 20 / 0.11)",
      "border-strong": "rgb(70 45 20 / 0.24)",
      "hover": "rgb(70 45 20 / 0.07)",
      "on-accent": "#ffffff",
      "radius-lg": "16px",
      "radius-md": "12px",
      "radius-sm": "9px"
    }
  },
  "basalt": {
    "dark": {
      "page": "#0a0b0c",
      "surface": "#141518",
      "raised": "#191b1f",
      "text": "#e6e7e9",
      "text-2": "#b6b9bf",
      "text-3": "#8f939b",
      "accent": "#e3a857",
      "accent-text": "#ecba74",
      "border": "#2a2d33",
      "border-strong": "#484d57",
      "hover": "#1c1e23",
      "on-accent": "#1d1409",
      "radius-lg": "0px",
      "radius-md": "0px",
      "radius-sm": "0px"
    },
    "light": {
      "page": "#fbfcf8",
      "surface": "#f4f5f1",
      "raised": "#fbfcf8",
      "text": "#16171a",
      "text-2": "#3c3f45",
      "text-3": "#565a61",
      "accent": "#96570a",
      "accent-text": "#854c06",
      "border": "#c9cbc3",
      "border-strong": "#8e9188",
      "hover": "#e0e1db",
      "on-accent": "#ffffff",
      "radius-lg": "0px",
      "radius-md": "0px",
      "radius-sm": "0px"
    }
  },
  "slate": {
    "dark": {
      "page": "#131517",
      "surface": "#212428",
      "raised": "#2a2e33",
      "text": "#e4e7eb",
      "text-2": "#b9bfc7",
      "text-3": "#969da7",
      "accent": "#e3a857",
      "accent-text": "#ecba74",
      "border": "rgb(230 238 250 / 0.09)",
      "border-strong": "rgb(230 238 250 / 0.2)",
      "hover": "rgb(230 238 250 / 0.06)",
      "on-accent": "#1d1409",
      "radius-lg": "10px",
      "radius-md": "7px",
      "radius-sm": "5px"
    },
    "light": {
      "page": "#ffffff",
      "surface": "#f4f5f7",
      "raised": "#ffffff",
      "text": "#1b2027",
      "text-2": "#434b55",
      "text-3": "#59616c",
      "accent": "#96570a",
      "accent-text": "#854c06",
      "border": "rgb(20 35 55 / 0.11)",
      "border-strong": "rgb(20 35 55 / 0.26)",
      "hover": "rgb(20 35 55 / 0.06)",
      "on-accent": "#ffffff",
      "radius-lg": "10px",
      "radius-md": "7px",
      "radius-sm": "5px"
    }
  },
  "mica": {
    "dark": {
      "page": "#151418",
      "surface": "rgb(34 33 41 / 0.82)",
      "raised": "rgb(48 46 56 / 0.94)",
      "text": "#f4f2f7",
      "text-2": "#d3d0da",
      "text-3": "#b7b3c0",
      "accent": "#e3a857",
      "accent-text": "#ecba74",
      "border": "rgb(255 255 255 / 0.11)",
      "border-strong": "rgb(255 255 255 / 0.24)",
      "hover": "rgb(255 255 255 / 0.08)",
      "on-accent": "#1d1409",
      "radius-lg": "18px",
      "radius-md": "11px",
      "radius-sm": "8px"
    },
    "light": {
      "page": "#fdfcff",
      "surface": "rgb(255 255 255 / 0.84)",
      "raised": "rgb(255 255 255 / 0.96)",
      "text": "#1d1926",
      "text-2": "#3b3546",
      "text-3": "#4f485b",
      "accent": "#96570a",
      "accent-text": "#854c06",
      "border": "rgb(30 20 50 / 0.11)",
      "border-strong": "rgb(30 20 50 / 0.26)",
      "hover": "rgb(30 20 50 / 0.07)",
      "on-accent": "#ffffff",
      "radius-lg": "18px",
      "radius-md": "11px",
      "radius-sm": "8px"
    }
  }
};
