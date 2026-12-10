# Strata Home

Strata's new tab page, built on the Strata design kit (`design/`):

- A big clock and the date (24-hour by default)
- A search box that opens addresses directly and searches everything else with DuckDuckGo, Startpage,
  Brave Search or Kagi (no Google)
- Your most visited sites as tiles (right-click to remove one)
- The last three closed tabs or windows, one click to reopen
- A greeting under the clock ("Good evening"), with your name only if you type one in the gear menu (kept on
  this computer, never in the code)
- "Pick up where you left off": your four most recently used library groups from Strata Sidebar, with page
  counts. Click one to open the library there, or "Open all" to open it as a tab group
- A focus line from Soros for Strata: the session running now, or time on task today, and Start focus (opens
  Soros's popup). Each of these three can be turned off in the gear menu, and a card hides itself when the
  other extension is missing or doesn't answer. Only Strata's own extension ids are answered, with only what
  the card shows
- Skin and theme from the gear menu (top right)

## Your own YouTube homepage

Opening youtube.com shows Strata's page (`yt.html`) instead of YouTube's recommendations:

- The landing view is only a search bar. Scroll down for your categories: Tech (digital), Engineering
  (electronic and mechanical), Startups, Training, Formula 1, Travel, Vlogs, plus any you add, rename, reorder or
  remove (Channels > Categories). Each card shows its latest thumbnails and how many videos are new.
- A category opens its newest videos, newest first, with its channels as filter chips. Shorts hidden by default.
- Add a channel by link or @handle (optionally straight into a category), or import Google Takeout's
  `subscriptions.csv`; imported channels land in Unsorted, which opens a one-click sorting page.
- **Your account:** History, Watch later and Playlists tabs show the same lists as the YouTube app, read from the
  YouTube pages you're signed in to (watch history and Watch later aren't in YouTube's official API). Videos still
  open on youtube.com, so everything counts in your watch history as usual. "Open YouTube" goes to YouTube's own homepage.
- **Listen:** the Listen button on a category, playlist or any thumbnail plays a queue in a real YouTube tab (so
  plays count in your history) and shows a player bar on this page: play/pause, previous/next, seek, Show video.
  Inside a YouTube playlist (Watch later, your playlists) YouTube moves through it; elsewhere Strata does.
- **youtube.com in your skin** (on by default, gear menu "YouTube in your skin"): YouTube's own pages use the
  Strata skin's colours (`yt-skin.ts`, `static/yt-skin.css` map YouTube's `--yt-spec-*` colour variables to the
  skin tokens). Light or dark still follows YouTube's own appearance setting. Checked against a stand-in page;
  YouTube serves the cloud a robot check, so the real pages need a look.
- **Background play** (on by default, gear menu): YouTube keeps playing when its tab is hidden or the window is
  minimised, and "Video paused. Continue watching?" is answered for you. Media keys work as usual.
- **Distraction-free YouTube** everywhere on youtube.com, including the video pages Strata's page opens: suggested
  videos are always hidden (next to the video, end screens, the pause screen, YouTube's home feed) and autoplay stays
  off. There is no lasting switch for them: "Show suggestions for 1 hour" (or 15 min) on YouTube's original
  homepage or in the toolbar popup shows them, and they hide again by themselves. The popup also has switches for
  Shorts (hidden, and Shorts links open as normal videos), search-result extras (hidden), comments, live chat, the
  left sidebar, the notifications bell and the description.
- Videos come from YouTube's public channel feeds (`/feeds/videos.xml?channel_id=…`): no Google account,
  no API key. Feeds are cached for 30 minutes.
- The redirect is a network rule (`static/rules/youtube-home.json`, bare homepage only) plus a content script
  for YouTube's in-page navigation (logo, Home). Turn it off in the gear menu, or open
  `youtube.com/?app=desktop` to reach YouTube's own homepage once.

Everything stays in the browser: top sites and recently closed come from Chromium's own history.

## Install

Download `strata-home.zip` from the
[home-latest release](https://github.com/OliverCastleton/strata/releases/tag/home-latest), unzip it,
then **Load unpacked** in `chrome://extensions` (Developer mode on). Chromium asks once whether to keep the
new tab page: choose Keep.

## Develop

```sh
npm ci && npm run build   # load dist/ unpacked
npm test
npm run typecheck
```
