# Saving and finding

Screens: `11-save`, `12-find`.

## Saving a page

### What happens
1. The page is saved **immediately**. No dialog stands between the key and the bookmark.
2. Destination: the library group matching the tab's group (same path of names, created if missing).
   An ungrouped tab goes to **Unsorted**.
3. The card appears: "Saved to Earth science".
4. If the address is already saved, nothing is duplicated. The card says "Already in Earth science" and
   edits that bookmark. If it is saved in several places, show the newest and list the others.

"Already saved" compares addresses with: lower-case host, no trailing slash, no `utm_*` parameters, no
`#fragment` (unless it starts `#/` or `#!`). Store the original address untouched.

The new tab page, browser pages and Strata's own pages are not saved; say "This page can't be saved".

### The card
| Part | Behaviour |
| --- | --- |
| Name | the custom tab name if renamed, else the page title |
| Why keep it? | the note. **Has focus when the card opens**, so type a reason and press `Enter` |
| Where | the tab's group (preselected, labelled "this tab's group"), up to two recent destinations, Unsorted |
| Type to find or create a group | filters all groups; "A / B" creates B inside A |
| Remove | deletes what was just saved (or the existing bookmark) |
| Close tab | keeps the bookmark, closes the tab |
| Done | closes the card |

Changes apply as they are made. `Enter`, `Esc`, click outside and **Done** all keep the bookmark. There
is no Cancel. The card does not time out.

### Where it appears
- **Now (extension):** triggered by "Save to library" in the tab menu, the page menu, or an extension
  shortcut. The card is drawn at the top of the sidebar, full width. If the sidebar is closed, open it
  where Chromium allows that from the trigger; otherwise save and show the card next time it opens.
  Chromium's own `Ctrl D` bubble is left alone.
- **With a patch:** `Ctrl D` and the address bar star call the same save, and the card hangs under the
  address bar as drawn. The address bar shows a filled bookmark mark on saved pages.

An extension is not given `Ctrl D` automatically, because Chromium already uses it. Do not work around
that.

### Preview thumbnail
When the save came from a keyboard command or the page menu (which grant `activeTab`), capture the
visible page, shrink to 480 px wide JPEG, and keep it in IndexedDB on this machine only. Otherwise
there is none. Delete it with the bookmark. Never capture later or in the background.

## The Saved layer (bottom of the sidebar)
- Label "Saved" (some screens still say "Saved groups") with the library shortcut. Clicking it opens the library. A chevron collapses it.
- Rows: Unsorted first, then top-level groups by most recently used, at most five, then "All groups".
  Each row: stack mark in the group's colour, name, count including subgroups.
- Click a row: open the library at that group.
- **Drag a tab onto a row:** save it there and close it. Onto the label: into Unsorted. Show
  "Saved to Trip planning · Undo"; Undo reopens the tab and removes the bookmark.
- **Drag a whole group onto the layer:** same as Save and close.
- **Drag a row up into the tree:** open all of it as a live group at that spot. The saved copy stays.
- Pinned tabs cannot be dropped.

## Opening saved things
- Opening a page that already has a tab switches to that tab.
- **Open all** creates a live group with the same name, colour and subgroups, linked to the library
  group. Skip pages already open in it. Ask first above 20 pages. Load the first; the others may
  sleep once they have a title.
- Opening never removes anything from the library.

## Finding

### Where
- **Now:** the sidebar's search field. With text in it, the tree is replaced by the sectioned results;
  clearing it brings the tree back. This replaces plain tree filtering, whose matches become "Open now".
- **With a patch:** the same list under the address bar, as drawn. This is the most expensive patch in
  the design and comes last. Chromium's address bar already suggests bookmarks and open tabs.

### Sections, in this order
| Section | Up to | Row | `Enter` |
| --- | --- | --- | --- |
| Open now | 3 | title, "Switch to this tab", group chip | switch |
| Saved | 5 | title, note · site, path chip | open |
| Groups | 2 | name, "3 open · 6 saved", "Open all" | open all |
| Web | 1 | the typed text, "Search DuckDuckGo" (the engine chosen in settings) | search |

Hide empty sections. Preselect the first row. If the text is clearly an address, a "Go to" row comes
first and is preselected.

In the 264 px sidebar, chips show only the last part of the path.

### Matching and order
- Split into words. Every word must appear somewhere in title, custom name, note, site and path of the
  address, or group path. Ignore case and accents ("cafe" finds "café").
- Rank: title starts with the text, then a title word starts with it, then title contains it, then note,
  group path, address. Ties: most recently opened, then most recently saved.
- A saved page that is already open appears only under Open now.
- Archived pages are left out.
- Nothing leaves the machine while typing, until a Web row is chosen. No remote suggestions.

### Keys
`↑ ↓` across sections · `Enter` go · `Ctrl Enter` in a new tab · `Tab` search only saved (a "Saved" chip
appears in the field; `Backspace` on an empty field removes it) · `Esc` clears, then leaves.
