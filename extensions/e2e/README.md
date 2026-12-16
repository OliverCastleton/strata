# Strata smoke tests

Playwright tests that load every bundled extension (Sidebar, Home, Soros for Strata,
uBlock Origin Lite) into a real Chromium and check that:

- each one starts with its pinned id,
- every extension page renders with no console errors,
- the new tab page is Strata Home and youtube.com opens your own YouTube page,
- the sidebar lists tabs and shows the Soros panel inside itself.

CI runs them in `.github/workflows/extensions.yml` before publishing `extensions-latest`.

Run locally:

```sh
scripts/bundle_extensions.sh          # builds out/strata-extensions
cd extensions/e2e
npm ci && npx playwright install chromium
npx playwright test
```

Set `STRATA_EXTENSIONS` to test another folder, and `CHROMIUM_PATH` to use another Chromium
(for example a Strata build).

## In a real Strata build

`strata-build.spec.ts` checks what Strata's own patches add: the name, DuckDuckGo and vertical tabs by
default, the Linux profile folder, workspaces, custom shortcuts and the browser theme API. It skips in
plain Chromium. To run everything in the latest Linux release, headless:

```sh
scripts/test_release.sh                    # or: scripts/test_release.sh v159.0.8154.58-r9
scripts/test_release.sh --binary ~/src/out/Default/chrome   # a local build
```

`windowed.spec.ts` presses Strata's shortcuts (`Ctrl D`, `Ctrl B`, `Ctrl Shift A`) in a real window, which
needs a display and `xdotool`; the script starts a virtual one (Xvfb) when there is none.

## Opt-in

- `omarchy.spec.ts` runs the Arch package's Omarchy theme host for real (Linux only).
- `sync.spec.ts` syncs two browsers through a Soros server: set `SOROS_TEST_URL` and `SOROS_TEST_TOKEN`
  (see the file).
