# Library (bookmark manager)

Screens: `13-layers`, `14-list`. One page, two views of the same data. Storage is in `09`.

## Opening it
`Ctrl Shift O`, the "Saved" label, or a rail icon. It is a tab. If one is already open, switch to it.
Register it with `chrome_url_overrides.bookmarks` so Chromium's own entry points land here too.

## Header
"Library" · search · **Layers | List** (remember the choice) · **Tidy · N** (`05`).
`/` focuses search.

## Layers (default)
Columns, like file layers: each column is the contents of the group selected to its left.

- First column: **Unsorted**, then top-level groups, then **Archive** last and dimmed.
- Within a column: subgroups first, then pages. New saves appear at the top of the pages. Manual drag
  order is kept.
- Selection path stays highlighted in each parent column; the current item has the accent fill.
- Rows: pages show favicon and title; groups show colour, name, count including subgroups, chevron.
- Three columns are visible next to the detail pane; deeper levels scroll horizontally, keeping the
  newest column in view.
- A breadcrumb is not needed; the highlighted path is the breadcrumb.

### Detail pane: a page
Preview (or placeholder with the site initial) · title · full address · note · "In" path chips ·
Saved date · Last opened · **Open** · **Move** · **Delete** · "Open all of `<group>` as a group".
A small optional **Good until** date sits with the dates (not drawn): a page you only need until then.

Title and note edit in place; they save on blur or `Enter` (`Shift Enter` for a new line in the note),
`Esc` reverts. The address is shown, not edited, in this version.

### Detail pane: a group
Name (editable) · swatches · "6 pages, 2 groups inside" · Open all · New group inside.

### Keys
| Key | Does |
| --- | --- |
| `↑ ↓` | move in the column |
| `→ ←` | into the group / back to parent |
| `Enter` | page: open in a new tab, or switch to it · group: go in |
| `Ctrl Enter` | open in the background |
| `Space` | enlarge the preview |
| `M` | move picker |
| `F2` | rename |
| `E` | edit note |
| `A` | archive or restore |
| `Del` | delete |
| `Ctrl Z` | undo |

Letter keys do nothing while a text field has focus.

### Drag
Onto a group (any column) moves it in. Between rows reorders. Onto Archive archives. Hovering a group
550 ms opens it. A group cannot go inside itself.

## List (for cleaning up)
Left: tree of **All saved**, Unsorted, groups (indented), Archive, each with a count. "All saved" does
not include Archive.

Table columns: checkbox · Page (favicon, title, site) · Suggested group · Saved · Opened.
- Opened: "Never", "Once", or when it was last opened. Show "—" when there is no data (`09`).
- Click a column header to sort. Default: newest saved first.
- Single click selects, double click or `Enter` opens.

### Suggested group
Computed on this machine, no AI, no network. For each candidate group score the page:
3 points if the group already holds a page from the same host, plus 1 for each meaningful word (4+
letters, not a stopword) shared between the page title and the group's name or titles.
Suggest only if the best score is 3 or more and at least 1.5 times the second best. Show it as a chip;
clicking moves the page there (with Undo). Otherwise leave the cell empty.

### Selection and bulk bar
`X` toggle · `Shift ↑↓` or `Shift click` range · `Ctrl click` add · `Ctrl A` all · `Esc` clear.
With a selection, a bar shows "N selected": **Move** (M) · **Open** (ask above 15) · **Archive** (A) ·
**Delete** (Del).

## Move picker (everywhere)
A small searchable list of group paths, recent ones first, plus Unsorted and Archive.
Typing a new name offers "Create `<name>`"; "A / B" creates a nested group. `Enter` moves, `Esc` closes.

## Archive, delete, undo
- **Archive** removes it from the sidebar, finder and Tidy, and remembers where it came from.
- **Restore** returns it there, recreating the group if it is gone.
- **Delete** is immediate with "Deleted 3 pages · Undo" (8 s). `Ctrl Z` works after the note has gone;
  keep about 20 steps while the page is open.
- Ask first only when deleting more than 20 items at once.
- Undo brings back title, address, position, note and counters.

## Search
Searches the whole library whatever view is showing, with the matching rules of `03`. Results use the
List table with a path column. Archived matches appear under their own "Archived" heading. `Esc` returns
to where you were, with the same selection.

## Empty states
- No bookmarks at all: "Nothing saved yet. Save a page from its tab menu." (mention `Ctrl D` once it works)
- Empty group: "Empty. Drag pages here."
- Unsorted empty: "All sorted."
- No search result: "Nothing saved matches", with a button to search the web.

## Size
Must stay smooth with 5 000 bookmarks: render only visible rows in the table and columns, and filter
without blocking typing.
