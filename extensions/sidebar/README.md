# Strata Sidebar

Strata's vertical tab sidebar, built as a Chromium extension so it can be used
today in any Chromium browser (Omarchy's Chromium, Chrome, Brave). In a later
phase Strata hosts the same code as its native sidebar and hides the tab strip.

## Features

- Vertical tabs for the current window, with pinned tabs as an icon row
- Groups inside groups, with names and colours (right-click a group to pick its colour)
- Rename any tab (double-click it, or press F2 for the current tab); renamed tabs show in italics
- Save a group, close it, and reopen it later with its subgroups and tab names (saved groups are bookmark folders)
- Save a page: "Save to library" in the tab menu, "Save page to Strata" / "Save link to Strata" in the page's own
  right-click menu, or the "Save page to Strata library" shortcut (no key by default: set one at
  chrome://extensions/shortcuts). It is saved at once into the library group matching the tab's group (or
  Unsorted) and a card at the top of the sidebar takes a note, the name and the place. Remove undoes it. Saves
  from the page menu or the shortcut keep a small preview on this machine only.
- Saved layer: click a row to open it in the library, drag a tab onto a row to save and close it (with Undo),
  drag a whole group onto it to save and close the group, drag a row up into the tabs to open it as a live group
- Library (Ctrl+Shift+O, replaces the bookmark manager): Layers and List views, notes, "good until" dates, a move
  picker (M), archive and restore (A), delete with Undo and Ctrl+Z (about 20 steps), suggested groups for unsorted
  pages, search across titles, notes, sites and groups, and Tidy: a short review of pages that have probably done
  their job (never opened, not opened for months, failed to load, or past their date). Smooth with 5 000 bookmarks.
- Search (Ctrl+F) shows sectioned results instead of the tree: Open now, Saved, Groups, Web (DuckDuckGo), with a
  Go to row for addresses. An open tab is always offered before a saved copy would open twice. Tab searches only
  saved pages, Esc clears and then leaves. Nothing leaves the machine until you pick the Web row.
- Icons-only rail: hover it to peek at the full sidebar
- Soros inside the sidebar (the Soros button in the header or rail): Focus, Time and the assistant from Soros for
  Strata, shown in place of the tab list, so you don't lose the sidebar to a second side panel. The back arrow returns
  to your tabs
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
- DuckDuckGo in the Strata look: results pages use the current skin's colours (through DuckDuckGo's own
  documented settings in the address, plus a light stylesheet), with a "From your library" box for saved pages
  that match the search (matched on this computer), "Saved in ..." chips, and a "⋯" menu per result to show a site
  higher, lower or hide it (hidden results leave a one-line note to show them). "Tune" (bottom right) sets layout,
  density, width, full addresses, icons, the library box and ads (DuckDuckGo's own ads setting only; ads are never
  hidden with CSS), and turns the whole thing off ("Use DuckDuckGo's look", also in the palette menu). If
  DuckDuckGo changes its page so results aren't recognised, Strata styles nothing and Tune says so. The selectors
  are in `src/serp-selectors.ts`.

- Workspaces (Strata builds): each workspace is a Chromium profile with its own windows, accounts, cookies and
  library. The bar at the bottom of the sidebar switches between them and "+" creates one (it opens in a new
  window); the header shows the current one. Sync keeps one library per workspace: the first profile keeps the
  library it always had, and others are linked across computers by name ("Work" on the PC and "Work" on the
  laptop share one). Needs a Soros server with workspace support; an older one gets a clear error instead of
  mixing libraries. In plain Chromium the bar is hidden and sync works as before.
- Keys: `Ctrl B` shows or hides the sidebar, `Alt S` opens it. In Strata (with its patches) `Ctrl D` and the
  star in the address bar save through Strata and show the save card in a popup under the toolbar (incognito
  windows keep Chromium's bookmark bubble), and `Ctrl Shift A` opens the sidebar's search instead of Chromium's
  tab search. In plain Chromium those two keep their Chromium meaning; set any key at
  chrome://extensions/shortcuts.
- Omarchy skin (Strata's Arch package on Omarchy): a fifth skin, "Omarchy", takes its colours from the current
  Omarchy theme and follows it when you switch themes (checked on window focus and every 5 minutes). Strata picks
  it the first time it finds Omarchy; after that the skin menu is yours. The sidebar reads the theme through
  the package's native host (`packaging/arch/strata-omarchy-host`, reads `~/.config/omarchy/current/theme`
  only) and passes the colours to Home and Soros with the shared skin. The window frame follows Omarchy's own
  browser-colour policy, which Strata reads like Chromium; a `theme-set` hook refreshes a running Strata.
- Address bar (Strata only): typed text gets sections like the sidebar's search, each under a header:
  the first row (what Enter opens), then "Open now" (up to 3), "Saved" (5), "Groups" (2), "History" (3)
  and "Web" (1). Chromium does the sorting (`patches/strata/omnibox/sectioned-dropdown.patch`); this
  extension supplies the Groups rows through `chrome.omnibox` ("omnibox.directInput", enabled by
  `extension-suggestions.patch`). Enter on a group switches to it if it's open, else opens its saved pages.
  Type `@groups` and a space to search only groups. Plain Chromium ignores all of this.
- Keyboard shortcuts (sidebar menu, "Keyboard shortcuts…"): every Chromium command with a key, grouped
  (Tabs, Windows, Page, Find, Tools, Strata…). Click a key and press a new one, or type it (`Ctrl+T`, Enter)
  for keys the browser keeps to itself. A key moved from another command is taken off that command. Reset one
  command or all. Saved in the profile pref `strata.shortcuts` through `chrome.strata.setShortcuts`, which
  Strata applies when a window opens (`patches/strata/keys/custom-shortcuts.patch`); new keys work in new
  windows. Plain Chromium shows the list read-only.

Strata's tab bar is Chromium's own vertical tab strip (on by default in Strata, collapsed
to icons and expanding on hover: `patches/strata/defaults/vertical-tabs.patch`). This
sidebar sits next to it in the side panel for what Chromium can't do: groups inside
groups, renamed tabs, saved groups, sync and Soros. Its width is set by dragging the
panel's edge.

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

`src/model.ts` holds all the logic as pure functions (tested in `test/`); so do `src/tree.ts` (tree keys and
drag and drop), `src/library.ts` and `src/libview.ts` (library data, search, suggestions, Tidy rules).
Library changes are made by the worker in `src/lib-ops.ts`; the save card is `src/card.ts`, the library page
`src/library-page.ts`.
`src/background.ts` owns every write to storage; the panel (`src/panel.ts`)
sends it named operations (`src/ops.ts`), so the two never overwrite each other.

The look comes from the Strata design kit in `design/` (tokens, `st-` components,
bundled fonts), which `build.mjs` copies into `dist/kit/`. Skin and theme code
shared with the other bundled extensions is in `extensions/shared/ui.ts`.
