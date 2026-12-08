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
- Soros inside the sidebar (the Soros button in the header or rail): Focus, Time and the assistant from Soros for
  Strata, shown in place of the tab list, so you don't lose the sidebar to a second side panel. The back arrow returns
  to your tabs
- Four skins (Dune, Basalt, Slate, Mica), each dark or light or following the system: the palette button in the header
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

Strata's tab bar is Chromium's own vertical tab strip (on by default in Strata, collapsed
to icons and expanding on hover: `patches/strata/defaults/vertical-tabs.patch`). This
sidebar sits next to it in the side panel for what Chromium can't do: groups inside
groups, renamed tabs, saved groups, sync and Soros. Its width is set by dragging the
panel's edge.
