# Soros for Strata

Soros Time inside Strata. It replaces Soros' own `browser-extension/` and adds blocking:

- **Site time tracking:** sends which site is in front (only the site, like `youtube.com`, never the address)
  to your Soros server, exactly like the Soros Time extension. It works offline and sends later.
- **Focus sessions:** start or stop one from the toolbar popup (25, 50 or 90 minutes, any activity). While a
  session that blocks is running, distracting sites (by Soros' rules and categories) show a "can wait" page
  with a countdown, and open again by themselves when the session ends. A session started from the phone,
  desktop app or AI blocks here too.
- **Limits:** domain and category limits from Soros Time, including days, activity-only limits and time
  windows such as bedtime (23:00–06:00). Block limits show a block page once used up. Use counts Soros'
  total (phone, computer and browsers) plus what this browser hasn't sent yet. Nudge limits show a
  notification once a day.
- **More time:** the block page can give 5 or 15 more minutes with a reason. It works at once, offline too,
  and is recorded in Soros as an override, like the phone's.
- **Popup:** what you're doing now, Focus controls, and today's limits with how much is used.
- **Side panel** (Ctrl+Shift+S, or the panel button in the popup):
  - **Focus:** the same controls, plus the sites a session blocks.
  - **Time:** today's computer, phone, on-task and distracted time, a week of bars, activities and top sites.
  - **Assistant:** chat with Soros' AI (`/ai/chat`, the model your server routes to), with Soros' tools.

The decisions follow the Soros Android Time app's `Engine.kt` (verdicts, limit windows, overrides).

Not yet: app limits (those are for the phone and computer).

## Set up

1. Create a token on the server:
   `docker compose -f /srv/soros/compose.yaml exec core soros token create strata --scopes time:usage,time:read,time:write,ai:chat` (drop ai:chat if you don't want the assistant)
   (`time:write` is only needed to start Focus sessions from the browser.)
2. Install the extension: download `soros-for-strata.zip` from the
   [soros-extension-latest release](https://github.com/OliverCastleton/strata/releases/tag/soros-extension-latest)
   and unzip it. Then open `chrome://extensions`, turn on Developer mode, click **Load unpacked** and pick the folder.
   Strata will bundle it later.
3. Its settings page opens by itself. Enter the Soros address, the token and a name for this browser, then
   allow it to reach your server (it asks for that one address only).

If you used Soros' own browser extension in this browser, remove it, or the time will be counted twice.

## Develop

```sh
npm ci && npm run build   # load dist/ unpacked
npm test                  # tracking and blocking logic
npm run typecheck
```

The pages use the Strata design kit (`design/`, copied into `dist/kit/` by
`build.mjs`). Pick the skin and theme at the bottom of the settings page; it's
stored per extension, so set it here and in the sidebar.
