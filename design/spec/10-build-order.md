# Build order

One milestone at a time, each releasable. Stop after each so the owner can try it in the browser.
This fits inside the project plan's phases; it does not replace the plan, and where the two disagree
about order or scope, ask the owner.

## 0. Safety (small, first)
- Sync guard (`09` section 0).
- Replace `design/examples/*.html` with the neutral ones from this kit.

Done when: the new test passes, both machines run the build, no personal data in the examples.

## 1. Menus and sidebar
Menu component with keyboard support, new items, tree keys, drag and drop, collapsed-group active tab.

Done when: every menu in `02` for tabs, groups and empty space can be used with the keyboard only;
Close tabs below undoes with groups and names intact; dragging a group moves the real tabs with it.

## 2. Library data
Stable IDs, metadata store, open counting, saved-group migration. Pure functions with tests.

Done when: migration run twice changes nothing; two simulated clients end with one copy of each group;
old bookmarks never report "Never opened".

## 3. Saving and the library
Save card in the sidebar, page menu, Saved layer, library page (Layers, then List), Tidy.

Done when: `Ctrl Shift O` opens it; save then undo leaves no trace; delete then `Ctrl Z` restores note
and position; Tidy tests from `05` pass; 5 000 bookmarks stay smooth.

## 4. Finder
Sectioned results in the sidebar search.

Done when: an open tab is always offered before a duplicate is opened; accents are ignored; archived
pages do not appear.

## 5. DuckDuckGo skin
Selectors verified on the live page first.

Done when: with selectors deliberately broken the page looks like plain DuckDuckGo; the off switch
works; the manual list in `06` passes.

## 6. Patches (the plan's Phase 1 and after)
Host the sidebar and hide the tab strip, then shortcuts (`Ctrl D`, `Ctrl B`, `Ctrl Shift A`), the save
card under the address bar, the hover rail and auto-collapse, horizontal tabs.
The shortcuts are done. Hosting, the rail and auto-collapse: `11-hosted-sidebar.md`. C++ work is built and
tried on a local Windows machine (`scripts/laptop/README.md`) before it lands, because a CI build takes over a day.

## Seen in the real build (r9, 16 Dec 2026)
`scripts/test_release.sh` runs the e2e tests in a release, headless. In r9 the name, DuckDuckGo, vertical
tabs, the profile folder, workspaces, shortcuts and the theme API work. Still Chromium's or Google's:
- the app logo (window, Settings, About, Windows executable): now `scripts/brand_icons.py`, which the
  build runs right after the patches (`scripts/overlay.py` adds the step to both platform builds);
- in Settings: "You and Google" with "Google services", "Chrome Colors", and the side panel rows
  "Google Search" and "Chrome Panels": now renamed by `rebrand-strings.patch` (Profile, Services, Colors,
  Side panels), and the Google Search row is gone.

Both wait for their first build (branch `a1/branding`): check the window, taskbar and About logo, and
Settings > Appearance, on Windows and Linux.

## Later
Sectioned address-bar dropdown (costly patch), workspaces.

## Alongside any milestone
Restyling the new tab, Soros panel and blocked page (`07`).
