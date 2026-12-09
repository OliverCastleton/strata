# Keyboard

Show a shortcut in a tooltip or menu **only if it works today**.

| Keys | Action | Status |
| --- | --- | --- |
| `Ctrl T` `Ctrl W` `Ctrl L` `Ctrl Shift T` | new, close, address, reopen | Chromium |
| `Alt S` | open the sidebar | exists |
| `Ctrl Shift S` | open Soros | exists |
| `Ctrl F` (focus in sidebar) | search tabs | exists |
| `F2` (focus in sidebar) | rename | exists |
| `Ctrl Shift O` | library | new, works through the bookmarks override |
| `Ctrl D` | save with the card | **patch**: Chromium owns it |
| `Ctrl Shift A` | search open tabs and saved | **patch**: Chromium uses it for tab search |
| `Ctrl B` | collapse or expand the sidebar | **patch** |
| `Ctrl Shift 1…3` | switch workspace | **patch**, later |

Extensions are not auto-assigned keys that Chromium already uses. Until patched, offer an extension
command with no suggested key for saving, so the owner can bind one at `chrome://extensions/shortcuts`.

## Inside our pages
| Where | Keys |
| --- | --- |
| Sidebar tree | `↑ ↓ ← → Home End Enter F2 Delete` · `[ ]` outdent, indent · `Ctrl Shift PgUp/PgDn` move · `Shift F10` menu |
| Menus | `↑ ↓ Home End → ← Enter Esc`, type a letter |
| Save card | `Tab` through fields · `Enter` done (in the note) · `Esc` close and keep |
| Finder | `↑ ↓ Enter` · `Ctrl Enter` new tab · `Tab` saved only · `Esc` |
| Library | `/` search · arrows · `Enter` · `Ctrl Enter` · `Space` · `M F2 E A Del` · `X Ctrl A` (list) · `Ctrl Z` |
| Tidy | `K A D O M` · `Ctrl Z` · `Esc` |

## Focus rules
- Every interactive element shows the accent focus ring on keyboard focus.
- Closing a menu, card or picker returns focus to what opened it.
- After deleting or moving a row, focus the next row (previous if it was last).
- Respect `prefers-reduced-motion`: no slides or collapses, only instant changes.
- Undo notes are announced (`aria-live="polite"`) and their button is reachable with `Tab`.
