# New tab, Soros panel, blocked page

Screens: `06-newtab`, `07-soros`, `08-panels`, `09-blocked`. All three exist in the code. Restyle and fill
gaps; keep every current feature.

## New tab (`extensions/home`)
Keep: clock, date, search with the chosen engine, top-site tiles and their menu, recently closed,
settings, the YouTube homepage work.

The design adds, each optional in settings:
- **Greeting.** The name is a setting typed by the user, stored locally, empty by default. Never put a
  name in the code or the build.
- **"Pick up where you left off":** up to four recent library groups with counts. Click opens the library there;
  an explicit button opens all. Needs data from the Sidebar extension (see below).
- **Focus line:** today's focused time and **Start focus**. Needs data from the Soros extension.

Reading another extension's data needs `externally_connectable` and messages between fixed extension
IDs. Allow only our own IDs, expose only what the card shows, and hide the card if the other extension
does not answer. If the IDs cannot be made stable, skip these cards rather than copying data around.

## Soros side panel (`extensions/soros`)
Keep: setup, start with activity and 25/50/90, "Block distractions", End, limits today, the time pane,
the assistant. Restyle to the screens: pill tabs, large timer, strata progress bar, lists.

The screens draw some things the extension does not have: **Pause**, **+5 min**, a custom activity text
field, "Block list · 6 sites", "Mute other tabs", the weekly bars and "Track something else". Add one only
if Soros already supports it; otherwise leave it out and say which you left out.

The assistant conversation in `08-panels` is **illustration only**. It shows the assistant reading tab
groups and saving one. Do not give the assistant any access to tabs or the library as part of this work.

## Blocked page
Keep both variants (focus session and daily limit) with their current buttons: **Leave**, and
"I need more time" with its written reason, only where it appears today. Apply the new layout and type.

`09-blocked` draws **Allow for 5 minutes** and **End the session**. **Do not add them.** They would make a
focus session easier to get out of, and that is the owner's decision, not a styling one.

**Do not change what gets blocked, for how long, or how it can be overridden** unless the owner asks.
This work is visual.
