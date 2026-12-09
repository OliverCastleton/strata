# Sidebar: tabs and groups

Screens: `01-main`, `02-sidebar`, `03-collapsed`, `04-peek`, `10-horizontal`.

## Layout, top to bottom
1. Header: workspace dot and name (until workspaces exist, "Strata"), New group, Collapse. The existing
   skin button stays.
2. Search field (`03`).
3. Pinned tabs: icon grid, four across at 264 px.
4. Tab tree, the only part that scrolls.
5. "New tab" row at the end of the tree.
6. Saved layer (`03`).
7. Workspace bar (hidden until workspaces exist; do not ship a dead control).

When the tree is taller than its space, scroll the active tab into view on activation, not on every
re-render (do not fight the user's scrolling).

## Tab row (30 px)
| State | Shows | Notes |
| --- | --- | --- |
| Default | favicon, title | one line, ellipsis |
| Hover | close button at right | middle click also closes |
| Active | filled row, medium weight | |
| Keyboard focus | 2 px accent ring | never removed |
| Renamed | italic and a small ring | tooltip gives the original title |
| Audio | three bars | click mutes; muted shows the muted icon |
| Sleeping | dimmed | loads on click |

Tooltip: title, address, and "Asleep" when relevant. A tab that is saved in the library gets no extra
mark in the sidebar; the address bar and library show that.

Rename: double-click or `F2`. Edit in place with the text selected. `Enter` or blur commits, `Esc`
cancels. Empty, or equal to the page title, removes the custom name.

## Groups
- Header: arrow, colour bar, name, count. The count includes subgroups.
- Click toggles. Double-click renames.
- A collapsed group that contains the active tab still shows that one row under its header.
  (The CSS currently hides the whole body; this needs doing.)
- Collapse animates `grid-template-rows` 1fr to 0fr, 240 ms ease-in-out; arrow 160 ms. Today the
  list is rebuilt on every change, so nothing animates: when only `collapsed` changed, toggle the class
  on the existing element instead of replacing the tree.
- Nine colours. A new group takes the next unused colour.
- Nesting has no fixed limit. Indent stops growing after four levels so titles stay readable.

## Drag and drop
Today: drop before a tab, or into a group. Target:

- Drag starts after 5 px.
- Over a tab: top half inserts above, bottom half below.
- Over a group header: top quarter above the group, middle half into it, bottom quarter below it.
- At the last item of a nested group, moving the pointer left chooses a shallower depth. The insertion
  line's indent shows the target depth.
- Hovering a closed group for 550 ms opens it.
- Auto-scroll within 32 px of the tree's top or bottom.
- `Esc` cancels. A group cannot be dropped inside itself.
- Dragging onto the Saved layer: see `03`.
- Keep the real tab order in step with the tree order (`chrome.tabs.move`), including when a whole
  group moves.
- Drop-into shows a dashed outline in the group's colour; the ghost follows the pointer.

## Keyboard in the tree
Standard tree behaviour with one tab stop for the whole tree:
`↑ ↓` move, `→` expand or go to first child, `←` collapse or go to parent, `Home` `End`,
`Enter` activate or toggle, `F2` rename, `Delete` close tab (a group asks first),
`Shift F10` or the menu key opens the context menu, `[` outdent, `]` indent into the group above,
`Ctrl Shift PgUp / PgDn` move the item up or down.

## Collapsed rail (56 px)
Built already. Keep: open on hover after 140 ms, slide 160 ms ease-out, close 320 ms after leaving;
stays open while it has focus, an open menu or a drag; `Esc` closes; the page never reflows.
Collapsed groups are a short colour bar; expanded groups have a colour line down the left of their icons.
An extension side panel cannot change its own width, so the true overlay rail, and auto-collapse below
a 900 px window, wait for the patch that hosts the sidebar.

## Horizontal tabs
Design only (`10-horizontal`). Needs the hosted UI. Do not start it before the plan's Phase 1.

## Existing behaviour to keep
Tab sleep (default 30 minutes, per-site "never", keep pinned awake), matching groups and names back to
tabs by address after a restart, and filtering the tree while searching.
