# Strata Sidebar

Strata's vertical tab sidebar, built as a Chromium extension so it can be used
today in any Chromium browser (Omarchy's Chromium, Chrome, Brave). In a later
phase Strata hosts the same code as its native sidebar and hides the tab strip.

## Features

- Vertical tabs for the current window, with pinned tabs as an icon row
- Groups inside groups, with names and colours (right-click a group to pick its colour)
- Rename any tab (double-click it, or press F2 for the current tab); renamed tabs show in italics
- Save a group, close it, and reopen it later with its subgroups and tab names
- Search tabs and groups (Ctrl+F)
- Icons-only rail: hover it to peek at the full sidebar
- Four skins (Dune, Basalt, Slate, Mica), each dark or light or following the system: the palette button in the header.
  The choice is shared: picking a skin here, on the new tab page, on the YouTube page or in Soros options changes all of them
  and, in Strata builds, the browser's own frame, tabs and toolbar too (a theme picked by hand in the browser stays until
  the skin changes)
- Drag tabs onto groups or other tabs, drag groups into groups, drop at the bottom to ungroup
- Right-click a tab, group or saved group for every action
- Groups and tab names survive a browser restart (tabs are re-matched by URL)
- Tab sleep: tabs left in the background for 30 minutes (15 min to 4 h, or off: palette button > Tab sleep) are
  unloaded to free memory and reload when you open them. Playing and pinned tabs stay awake, sites can be kept awake
  from the tab menu, and a tab or a whole group can be put to sleep by hand. Sleeping tabs are greyed out.
- Sync through your own Soros server (palette button > Sync bookmarks and groups): bookmarks and saved groups
  stay the same in every Strata. Needs a Soros token with `browser:read,browser:write`. Syncs a few seconds after
  a change and every 5 minutes; the newest edit of a bookmark wins and deletions sync too. The first sync on a
  browser merges, matching bookmarks that already exist in the same folder instead of adding copies.

Limits as an extension: the side panel's width is set by dragging its edge and
it can't auto-expand on hover; Chromium's own tab strip stays visible. Both go
away when the sidebar moves into Strata itself.

## Install

1. Download `strata-sidebar.zip` from the
   [sidebar-latest release](https://github.com/OliverCastleton/strata/releases/tag/sidebar-latest)
   and unzip it somewhere permanent.
2. Open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked**
   and pick the unzipped folder.
3. Pin the extension and click it, or press **Alt+S**, to open the sidebar.

To update, replace the folder's contents with a newer zip and click the reload
icon on the extension's card.

## Develop

```sh
npm ci
npm run build     # bundles into dist/ (load dist/ unpacked)
npm run watch     # rebuild on change
npm test          # model unit tests
npm run typecheck
```

`src/model.ts` holds all the logic as pure functions (tested in `test/`).
`src/background.ts` owns every write to storage; the panel (`src/panel.ts`)
sends it named operations (`src/ops.ts`), so the two never overwrite each other.

The look comes from the Strata design kit in `design/` (tokens, `st-` components,
bundled fonts), which `build.mjs` copies into `dist/kit/`. Skin and theme code
shared with the other bundled extensions is in `extensions/shared/ui.ts`.
