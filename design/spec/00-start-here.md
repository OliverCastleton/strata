# Strata: behaviour spec

Written 8 Dec 2026 for Claude Code, against the repo at commit `c1af62f`. It says how each designed
feature should behave. The screens show how it looks. "The owner" means the person who gave you this
kit. If the code has moved on since that commit, check each "today" statement before relying on it.

## Read in this order
| File | Covers |
| --- | --- |
| `00-start-here.md` | principles, rules for building, what exists, decisions |
| `01-sidebar.md` | tabs, groups, drag and drop, rail |
| `02-context-menus.md` | every right-click menu |
| `03-saving-and-finding.md` | save card, the Saved layer, search results |
| `04-library.md` | the bookmark manager: Layers and List |
| `05-tidy.md` | the review flow |
| `06-search-skin.md` | DuckDuckGo |
| `07-new-tab-and-focus.md` | new tab, Soros panel, blocked page |
| `08-keyboard.md` | all shortcuts |
| `09-data-and-sync.md` | storage, migration, sync. **Read before writing any code** |
| `10-build-order.md` | milestones and acceptance checks |
| `11-hosted-sidebar.md` | milestone 6: the sidebar replaces the tab strip (C++ patch) |

## When sources disagree
1. This spec decides behaviour.
2. `../reference/*.html` and `../screenshots/` decide appearance. Names and numbers in them are invented.
3. `../css/` is the source for tokens and classes.
4. Existing code wins over all three wherever this spec is silent. Do not remove a working feature
   because a screen does not show it, and do not add one only because a screen shows it.

## Principles
1. **A bookmark is a tab that is asleep.** Same rows, colours and nesting as live tabs.
2. **One library.** Saved groups and bookmarks are the same thing. Pins stay separate.
3. **Act first, ask later.** Saving is instant; the card is only for changes.
4. **Nothing is archived or deleted without the owner.** No expiry, no auto-clean.
5. **Every destructive act can be undone,** or asks first when it cannot.
6. **Keyboard complete.** Everything a mouse can do has a key or a menu reachable by keyboard.
7. **Quiet.** No badges or nags beyond the Tidy count on its own button.
8. **Local first.** No new network requests. No link checking, no remote suggestions, no AI for sorting.

## Rules for building
- Extend `extensions/*`; do not rewrite them. Keep the current split: pure logic in `model.ts`-style
  files with tests, `chrome.*` calls in thin wrappers, the background worker owning all writes.
- Run each extension's `typecheck`, `test` and `build` before calling a task done.
- Fonts and icons come from `design/`. Never fetch from Google.
- This repo is public. No personal names, sites, schools, server addresses or tokens in code,
  fixtures, screenshots or commit messages. Use `*.example` data.
- If an API behaves differently from what this spec assumes, stop and say so. Do not fake it.
- Claude Code cannot see the browser's real UI from tests. For anything visual or keyboard related,
  give the owner a short manual check list with the change.

## What exists and what is new
"Extension" means no Chromium rebuild. "Patch" means C++ and a full build.

| Feature | Today | Work | Route |
| --- | --- | --- | --- |
| Vertical tabs, nested groups, colours, rename, tab sleep | built | polish (`01`) | Extension |
| Drag and drop | basic | complete it | Extension |
| Context menus | built, mouse only | new items, keyboard (`02`) | Extension |
| Saved groups | built, flat list of snapshots | becomes the library | Extension |
| Bookmark sync | built | **guard first**, then metadata (`09`) | Extension + check Soros |
| Library page and Tidy | none | new | Extension (replaces `chrome://bookmarks`) |
| Save card | none | new | Extension in the sidebar; on `Ctrl D` needs Patch |
| Sectioned search results | tab filter only | new | Extension in the sidebar; in the address bar needs Patch |
| DuckDuckGo skin | none | new | Extension (content script) |
| New tab, Soros panel, blocked page | built | restyle gaps (`07`) | Extension |
| Sidebar hosted by the browser, no tab strip, global keys | none | plan's Phase 1 | Patch |
| Horizontal tabs, hover rail over the page, auto-collapse by window width | none | later | Patch |
| Workspaces (one Chromium profile each) | none | later; see the sync warning in `09` | Patch |

The top bar in the screens (back, address, toolbar icons) is a picture of the target. Until patches say
otherwise it stays Chromium's own toolbar. Do not try to imitate it from an extension.

## Decisions the owner can overrule
These are design calls, not requirements he stated.

1. One library per workspace (it falls out of workspaces being profiles).
2. Saved groups and bookmarks merge; the library is stored as ordinary Chromium bookmarks.
3. `Esc` on the save card keeps the bookmark; only **Remove** undoes the save.
4. Tidy thresholds: never opened for 60 days, or not opened for 120; **Keep** hides it for 180.
5. Menu item is **Mute tab**, not "Mute site" as one screen says. Where `05-menus` and `02` differ,
   `02` is right.
6. Previews are a thumbnail taken at save time when allowed, otherwise a placeholder.
7. Blocking rules in Soros are not changed by this work.
