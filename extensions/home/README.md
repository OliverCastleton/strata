# Strata Home

Strata's new tab page, built on the Strata design kit (`design/`):

- A big clock and the date (24-hour by default)
- A search box that opens addresses directly and searches everything else with DuckDuckGo, Startpage,
  Brave Search or Kagi (no Google)
- Your most visited sites as tiles (right-click to remove one)
- The last three closed tabs or windows, one click to reopen
- Skin and theme from the gear menu (top right)

## Your own YouTube homepage

Opening youtube.com shows Strata's page (`yt.html`) instead of YouTube's recommendations:

- The landing view is only a search bar. Scroll down for your categories: Tech (digital), Engineering
  (electronic and mechanical), Startups, Training, Formula 1, Travel, Vlogs, plus any you add, rename, reorder or
  remove (Channels > Categories). Each card shows its latest thumbnails and how many videos are new.
- A category opens its newest videos, newest first, with its channels as filter chips. Shorts hidden by default.
- Add a channel by link or @handle (optionally straight into a category), or import Google Takeout's
  `subscriptions.csv`; imported channels land in Unsorted, which opens a one-click sorting page.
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
