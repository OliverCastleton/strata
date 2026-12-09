# Context menus

Screens: `05-menus`, `17-search-tune`. Menus not drawn there are specified here in the same style.

## How every menu behaves
- Opens at the pointer; from the keyboard, under the focused row. Flips to stay inside its view.
- 100 ms fade with a 4 px rise. Submenus open after 120 ms of hover and flip to the left if needed.
- The keyboard selection is the filled accent row. `↑ ↓` move (wrapping), `Home` `End`, `→` or `Enter`
  opens a submenu, `←` closes it, `Enter` runs, `Esc` closes one level, typing a letter jumps.
- Focus moves into the menu on open and returns to the row it came from on close.
- Closes on outside click, window blur, scroll, or when its target disappears.
- Order: create or change, then organise, then destructive last behind a separator in the danger colour.
- An item that cannot apply is **hidden**, not greyed. Toggle items change their label (Pin / Unpin).
- Labels use sentence case. Show a shortcut only if it works today.
- Roles: `menu`, `menuitem`, `menuitemcheckbox`; submenu parents have `aria-haspopup`.

`▸` = submenu. *(later)* = hide until the feature exists. *(have)* = already in the code.

## Tab
Also used for rail icons.

| Item | Shown | Does |
| --- | --- | --- |
| New tab below | always | opens after this tab, in the same group |
| Rename · F2 *(have)* | always | edit in place |
| Reset title *(have)* | renamed | back to the page title |
| Duplicate *(have)* | always | copy lands below, same group, no custom name |
| Pin tab / Unpin *(have)* | always | |
| Mute tab / Unmute *(have)* | always | |
| — | | |
| Add to group ▸ / Move to group ▸ *(have)* | always | group paths, then New group |
| Remove from group *(have)* | in a group | to top level |
| Move to workspace ▸ *(later)* | 2+ workspaces | |
| Save to library | web page | same as `Ctrl D` (`03`) |
| Copy address | always | confirm with a short "Copied" note |
| — | | |
| Sleep now *(have)* | can sleep | |
| Never sleep `<site>` ✓ *(have)* | web page | |
| — | | |
| Close tab · Ctrl W *(have)* | always | |
| Close tabs below | has tabs below | see below |

**Close tabs below** closes the tabs after this one in the same container (its group, or the top level),
including tabs in subgroups that come after it. Never pinned tabs. No confirmation; show
"Closed 7 tabs · Undo" for 8 s. Undo restores them with their groups and names.

**Add to group ▸** lists groups in tree order, nested ones indented under their parent. Choosing
**New group** creates it with this tab inside and starts renaming it.

## Pinned tab
Duplicate · Unpin · Mute · Copy address · Save to library — Sleep items — Close tab.

## Group

Header: colour mark, name, "N tabs". Then the nine swatches as a radio group (`← →` move, `Enter` picks).

| Item | Shown | Does |
| --- | --- | --- |
| Rename group · F2 *(have)* | always | |
| New tab in group *(have)* | always | at the end of the group |
| New subgroup *(have)* | always | starts renaming |
| Collapse all inside | has subgroups | collapses every subgroup, not this one |
| Move into ▸ *(have)* | another target exists | includes Top level |
| — | | |
| Save group *(have)* | always | writes its tabs into the library (`09`) |
| Save and close *(have)* | always | |
| Move to workspace ▸ *(later)* | 2+ workspaces | |
| Sleep group *(have)* | something can sleep | |
| Ungroup (keep tabs) *(have)* | always | children move up one level |
| — | | |
| Close group and its tabs *(have)* | always | Undo note; ask first above 20 tabs |

## Empty space in the tree
New tab · New group · Reopen closed tab.

## Saved layer row (a library group in the sidebar)
Header: name, "N saved". Swatches. Then: Open all as a group · Open in library · New group inside ·
Rename — Archive group · Delete group.

## Library: page
Open · Open in background — Move… (M) · Rename (F2) · Edit note (E) · Copy address · Set "good until" date…
— Archive (A) *or* Restore · Delete (Del).

## Library: group
Open all as a group · New group inside · Rename · swatches · Move… · Never suggest in Tidy ✓ —
Archive group · Delete group.

## Library: several selected
Header "N selected". Open · Move… · Archive · Delete. Right-clicking an unselected row first selects
just that row.

## Search result (finder, `03`)
Open tab: Switch to tab · Close tab. Saved page: Open · Open in background · Show in library · Edit.
Group: Open all · Show in library.

## DuckDuckGo result (`06`)
Header: the site. Show this site higher ✓ · Show it lower ✓ · Hide this site — Save this result ·
Copy address. A ticked rule can be chosen again to remove it.

## New tab tile *(have)*
Open in new tab · Remove from here.

## On web pages (Chromium's own menu, via `chrome.contextMenus`)
"Save page to Strata" and "Save link to Strata". Needs the `contextMenus` and `activeTab` permissions.
Using this also lets Strata take the preview thumbnail.
