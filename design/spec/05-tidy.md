# Tidy

Screen: `15-tidy`. A short review of saved pages that have probably done their job. One card, one
decision, one key. It is offered, never pushed: no notification, no schedule, only the count on its button.

## What qualifies
A page qualifies if it is not archived, not in a group marked "Never suggest in Tidy", not kept in the
last 180 days, and at least one is true (the first that matches is the reason shown):

| Order | Condition | Reason line |
| --- | --- | --- |
| 1 | it failed to load when you last visited | "Didn't load last time you tried" |
| 2 | its "Good until" date has passed | "Good until 3 Nov, now past" |
| 3 | never opened and saved at least 60 days ago | "Never opened in 5 months" |
| 4 | opened once, 120+ days ago | "Opened once, in July" |
| 5 | not opened for 120+ days | "Not opened in 6 months" |

**Honesty about old bookmarks.** Strata only knows about opens from the day it starts counting. For a
bookmark saved before that, use Chromium's `dateLastUsed` if present; if not, say "Saved 8 months ago"
and never "Never opened". Such a page qualifies on age only after Strata has been watching it for 60 days.

"Opened" means a top-level navigation to a saved address from anywhere (not only from the library),
counted at most once per day.

"Failed to load" comes only from a real visit (`webNavigation.onErrorOccurred`, ignoring offline,
cancelled and blocked-by-Strata errors). A later successful load clears it. A site's own 404 page is not
detected. **Never check links in the background.**

## The session
- Button shows **Tidy · N**; disabled and without a number when N is 0.
- A session is at most 12 pages, strongest reasons first, then oldest. The rest wait for next time.
- Card: reason line, preview, title, address, note, path.
- Right side: the queue. Done items are marked with what was chosen. Click any item to jump to it.
- Progress: one block per page and "3 of 12".

| Key | Button | Does |
| --- | --- | --- |
| `K` | Keep | stays; not suggested again for 180 days |
| `A` | Archive | moves to Archive |
| `D` | Delete | deletes |
| `O` | Open | opens in the background; the card stays so you can decide |
| `M` | Move | move picker; moving counts as keeping |
| `Ctrl Z` | | undoes the last decision and goes back to that card |
| `Esc` | Later | leaves |

Each decision applies at once, so leaving halfway keeps what was done. Delete here does not ask:
`Ctrl Z` covers it for as long as the session is open, and the end screen offers it too.

Opening a page with `O` records an open, but the card does not vanish from this session.

## End
"Done. 7 kept, 3 archived, 2 deleted." with **Back to library** and, if anything was deleted,
**Undo deletions**. If more pages qualify, "N more when you feel like it". No streaks, no scores.

## Empty
"Nothing to tidy." and one line saying what would show up here.

## Tests
Put eligibility and ordering in a pure function taking `(bookmarks, meta, now)`. Cover each reason, the
180-day snooze, "Never suggest" on a parent group (applies to its subgroups), and old bookmarks with no
tracking data.
