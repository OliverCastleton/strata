# Strata Home

Strata's new tab page, built on the Strata design kit (`design/`):

- A big clock and the date (24-hour by default)
- A search box that opens addresses directly and searches everything else with DuckDuckGo, Startpage,
  Brave Search or Kagi (no Google)
- Your most visited sites as tiles (right-click to remove one)
- The last three closed tabs or windows, one click to reopen
- Skin and theme from the gear menu (top right)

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
