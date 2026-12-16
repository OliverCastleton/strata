# Hosted sidebar (milestone 6, the plan's Phase 1)

Written 16 Dec 2026 against Chromium 159.0.8154.58. Goal: the Strata Sidebar is the browser's only tab list.
It sits on the left where the tab strip was, collapses to a 56 px rail, opens over the page on hover, and
the side panel is free for other things (Soros, the save card, extensions).

## Approach: put the sidebar inside Chromium's vertical tab strip
Chromium 159 already has a vertical tab strip, and Strata turns it on (`defaults/vertical-tabs.patch`).
Its container, `VerticalTabStripRegionView` (`chrome/browser/ui/views/frame/`), provides what the hosted
sidebar needs and what an extension cannot do:

| Need | Already in `VerticalTabStripRegionView` |
| --- | --- |
| Left of the page, under the frame, themed | yes, placed by `BrowserView`'s layout |
| Collapse to 56 px, expanded width 126 to 400 px, kept per window | `tabs::VerticalTabStripStateController` |
| Drag the edge to resize, snap to collapsed | `views::ResizeArea`, `OnResize` |
| Open over the page on hover, close after leaving, locks while a menu or drag is open | expand-on-hover timers and `ExpandOnHoverLock` |
| Animated collapse and expand | `BrowserAnimationController` |

So the patch does not build a new panel. It keeps this region and replaces only what is inside it: where
`AddTabStripView` inserts the native tab list, it hides that list and inserts the sidebar page in its place.
The native list stays in the view tree, hidden, so the code that assumes it exists (drag bounds, `OnResize`'s
`CHECK(tab_strip_view())`, the animation subscription) keeps working.

The page is hosted the way Chromium hosts an extension side panel:
`ExtensionViewHostFactory::CreateSidePanelHost(extension, url, browser, nullptr)` gives an
`ExtensionViewHost` tied to the window (so `chrome.windows.getCurrent()` and every `chrome.*` API work),
shown by an `ExtensionViewViews` (see `chrome/browser/ui/extensions/extension_side_panel_coordinator_views.cc`).

## Patch `strata/sidebar/host-sidebar.patch`
New `chrome/browser/ui/views/strata/strata_sidebar_view.{h,cc}`:
- `StrataSidebarView : views::View`. Owns the `ExtensionViewHost` and its `ExtensionViewViews` child, filling
  its bounds. Destroys the view before the host (the side panel's use-after-free, crbug.com/40062350).
- URL: `chrome-extension://dbfeglhhacjlleaobblehlgidplpjdfg/panel.html?host=strip&window=<id>`, where `<id>`
  is `browser->GetSessionID().id()`, the window's ID in the extension APIs.
- Watches `ExtensionRegistry`. If Strata Sidebar is unloaded (update, reload, disabled) it drops the host and
  shows the native list again; when the sidebar loads again it creates a new host.
- If the renderer crashes, reloads the page once, then falls back to the native list.

`vertical_tab_strip_region_view.cc`:
- `AddTabStripView`: after inserting the native list, if the sidebar extension is enabled for this profile
  and `--strata-native-tabs` is not on the command line, hide the native list and insert
  `StrataSidebarView` after it, with unbounded flex so it fills the column.
- Hide the bottom container (its New tab button is in the page) while the sidebar is hosted. Keep the top
  container for now (its collapse button and the window caption area); revisit after the first visual check.
- `HandleDragUpdate`, `GetLinkDropArrowPosition`: while hosted, do nothing (the page handles its own drops).
  Otherwise the native drop arrow would point into a hidden list.
- `OnCollapseStateChanged`: also tell `StrataSidebarView` so the page gets the event (below).

Right-clicking the tab strip to switch to horizontal tabs still works and shows Chromium's horizontal tabs.
That is the escape hatch until Strata's own horizontal mode exists.

## `chrome.strata` additions (same API, in `strata.idl`)
```
dictionary SidebarState { boolean hosted; boolean collapsed; long width; };
static void getSidebarState(long windowId, SidebarStateCallback callback);
static void setSidebarCollapsed(long windowId, boolean collapsed, optional VoidCallback callback);
static void onSidebarStateChanged(long windowId, SidebarState state);   // event
```
Backed by the window's `tabs::VerticalTabStripStateController::From(browser)` (`RequestCollapse`, `IsCollapsed`,
`GetUncollapsedWidth`). Only Strata Sidebar gets the API, like the rest of `chrome.strata`.

## Extension changes (Strata Sidebar)
- `panel.ts`: read `?window=` and use it instead of `chrome.windows.getCurrent()` when present; `?host=strip`
  turns on hosted mode. Without the parameters nothing changes, so the side panel keeps working on
  releases without the patch.
- Hosted mode: the rail or the full list follows the page width (`ResizeObserver`, rail below 100 px), not
  `state.compact`. The header's Collapse button and `Ctrl B` call `setSidebarCollapsed`. Hide the
  "open in side panel" action, and do not open the side panel on start.
- The peek (`is-peek`) is not used when hosted: Chromium's expand on hover opens the real sidebar over the page.
- Auto-collapse below a 900 px window (`01-sidebar.md`): the background worker watches
  `chrome.windows.onBoundsChanged` and calls `setSidebarCollapsed`. It never expands a sidebar the user collapsed.

## Order of work (each step builds and is tried on the laptop before the next)
1. **Host**: `StrataSidebarView`, the `AddTabStripView` change, the `?window=` reading in `panel.ts`.
   Done when: a new window shows the Strata tree on the left with no native tab list, and tabs, groups,
   menus, drag and drop and `Ctrl Shift A` work as they do in the side panel. Two windows each show their own tabs.
   Unloading the extension at `chrome://extensions` brings the native list back.
2. **Collapse**: the API, rail by width, Collapse button, `Ctrl B`, hover over the page, auto-collapse.
   Done when: the rail-to-expanded hover never reflows the page, and the state survives a restart.
3. **Polish**: drop handling, top container, focus (`F6` reaches the sidebar; `Esc` returns to the page),
   theme colours under the page background, caption dragging on Windows and Hyprland.
4. **Later**: Strata's own horizontal mode (`10-horizontal`), still hosted in web code.

## Risks to check first on a real build
- `ExtensionViewViews` was written for popups and the side panel. Check that it lays out to the size it is
  given and does not resize itself to the page's preferred size.
- Hit testing: `IsPositionInWindowCaption` must not treat the sidebar as caption (dragging would then
  move the window instead of a tab).
- The region view is on its own layer and repaints during the collapse animation. Check that the page
  does not flicker or lag. If it does, freeze its width during the animation.
- Hyprland (Wayland) and Windows 11 both draw the frame themselves. Try both.

## Not in this milestone
Strata's horizontal mode, workspaces in the header (they already work through `chrome.strata`), the
address-bar save card. Soros blocking rules are not touched.
