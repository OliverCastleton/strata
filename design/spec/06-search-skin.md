# DuckDuckGo skin

Screens: `16-search`, `17-search-tune`.

**Read this first.** The screens are our own markup. DuckDuckGo's page is different and changes without
notice, so `../css/strata-search.css` cannot be applied to it as is. Use it for colours, spacing and
type, and write a separate adapter stylesheet against the real page.

## Layers of the skin
1. **DuckDuckGo's own settings.** Colours and fonts through its documented URL parameters
   (https://duckduckgo.com/duckduckgo-help-pages/settings/params). Works even if layer 2 breaks.
   Read that page before choosing parameters; do not rely on remembered names.
2. **Our stylesheet,** from a content script on `https://duckduckgo.com/*` in the Sidebar extension.
3. **Our additions:** site rules, the library box, "Saved in" marks, the Tune panel.

## Fail safe
- All rules are scoped under `html[data-strata-serp]`. Add that attribute only after finding result
  elements. If none are found, DuckDuckGo shows untouched. (Not a class: DuckDuckGo replaces the html
  element's class list while it loads, which turned the skin off at random.)
- A **Use DuckDuckGo's look** switch in Tune turns everything off immediately, and stays off.
- Re-apply on page changes with a `MutationObserver` (debounced). Never loop on our own changes.
- Injected boxes live in closed shadow roots so page CSS and ours do not mix.
- Keep selectors in one file with the date they were checked.

Selectors, checked on the live page on 16 Dec 2026 (`serp-selectors.ts`):
`[data-testid="mainline"]`, `li[data-layout="organic"]`, `article[data-testid="result"]`,
`[data-testid="result-title-a"]`, `[data-testid="result-extras-url-link"]`.

## Privacy
The content script sends the query and result addresses to the background worker, which matches them
against the library and returns the matches. Nothing goes anywhere else. Library data is never written
into the page outside the closed shadow roots.

## Your library, in the results
- Box titled "From your library · added by Strata", with the line "Matched on this computer.": up to 3
  saved pages matching the query. A page that is also open says "Open in a tab now" and switches to it.
- Match: drop stopwords; need at least 2 query words matching (1 if the query has one word). Rank as in
  `03`. No matches, no box.
- Each result whose address is already saved gets a "Saved in `<group>`" chip (compare as in `03`).

## Site rules
Set from the "…" or right-click menu on a result (`02`), matched on host including subdomains.
- **Higher:** moved to the top of the organic results, with a small mark.
- **Lower:** moved to the bottom.
- **Hide:** removed, with one line "2 results hidden · show".
A small "Your site rules" box under the library box lists them ("higher", "hidden (2)"); clicking one
offers to remove it. They apply to organic results only, never to ads or answer boxes.

## Tune panel
| Option | Values | Default |
| --- | --- | --- |
| Layout | List, Cards | List |
| Density | Airy, Compact | Airy |
| Width | Column, Wide | Column |
| Full addresses | on/off | off |
| Site icons | on/off | on |
| Your library beside results | on/off | on |
| AI answers | on/off | off, through DuckDuckGo's own setting; verify it exists |
| Ads | on/off | on, through DuckDuckGo's own setting only |

Never hide ads with CSS and never remove DuckDuckGo's name or logo. Its help page on URL parameters asks
apps and extensions not to strip branding or ads.

## Manual check list after any change
Results, images and news tabs · an instant answer · a query with no results · next page / more results ·
light and dark · the off switch · DuckDuckGo with JavaScript-loaded results.

## Tests
Use a small hand-written fixture that mimics the result structure, or a saved page for a neutral query
with nothing personal in it. A passing fixture does not prove the live page works; say so.
