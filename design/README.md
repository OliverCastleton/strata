# Strata UI kit

From Claude Design (6 Dec 2026). Used by the bundled extensions: their `build.mjs` copies `css/` and
`fonts/` into `dist/kit/`. `css/strata-fonts.css` (added here) loads the bundled fonts from `fonts/`
(SIL OFL 1.1, licences next to them; taken from the @fontsource npm packages). Load it before the tokens.

- `css/strata-tokens.css`: every design token. Load first.
- `css/strata-components.css`: sidebar, rail, groups, top bar, menus, new tab, Soros panel, blocked page, horizontal strip.
- `examples/`: open `main-window.html` in a Chromium browser. Add `?skin=basalt&theme=light&os=linux` to switch.
- `spec/`: how Strata should behave, start at [`spec/00-start-here.md`](spec/00-start-here.md). `reference/` and
  `screenshots/` show how it should look; `css/strata-library.css` and `css/strata-search.css` style the library and search.
- `icons/`: app icon as SVG and PNG at 16 to 512 px, `strata.ico` (16 to 256), mark and wordmark SVGs.

Attributes on the window root: `data-skin` = dune | basalt | slate | mica, `data-theme` = dark | light,
`data-os` = windows | linux (linux hides the window buttons).

## Before shipping
- **Fonts**: bundle them in the app with `@font-face` (Instrument Sans, JetBrains Mono, IBM Plex Sans and Mono,
  Figtree; all SIL OFL). Never load them from Google. The example pages do not fetch any: without the fonts
  installed they use system fallbacks.
- **Overlays**: if the web page is a separate native view, HTML cannot be drawn over it with z-index. The hover
  sidebar, menus and drag ghost need a transparent view above the page, or native menus.
- **Mica**: `backdrop-filter` blurs only content in the same document. Desktop blur comes from Windows 11
  (Mica / Acrylic) or Hyprland blur on a transparent window.

## Interactions
- Rail hover: open after 140 ms, slide 160 ms ease-out, close 320 ms after leaving. Stays open with focus,
  an open menu or a drag. Esc closes. The page never reflows.
- Auto-collapse below 900 px window width (`data-auto-collapse` on the window, with a `.st-rail` present).
- Drag: starts after 5 px. Tab: top half = above, bottom half = below. Group header: middle half = into.
  Move left at the end of a nested group to outdent. Closed group opens after 550 ms. Auto-scroll 32 px from
  edges. Esc cancels.
- Collapse: `grid-template-rows` 1fr to 0fr, 240 ms ease-in-out; arrow 160 ms. Keep the active tab's row
  visible under a collapsed header (behaviour to implement; the CSS hides the whole body).
- Menus: 100 ms fade and 4 px rise; submenu after 120 ms. (Entry animations to implement.)
- Keys: Ctrl T / W / L, Ctrl Shift A search tabs, Ctrl B sidebar, Ctrl Shift S Soros, Ctrl Shift 1-3
  workspaces, arrows / Enter / F2 / Delete in the tree, Ctrl Shift PgUp / PgDn move tab, [ ] outdent / indent.
