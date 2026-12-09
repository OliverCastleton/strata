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
