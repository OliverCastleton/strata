// DuckDuckGo's markup, in one place (design/spec/06). DuckDuckGo changes its page without notice.
//
// Checked: NOT YET ON THE LIVE PAGE. On 9 Dec 2026 DuckDuckGo answered this build machine with its
// bot page (HTTP 418), so these come from community styles and are only tested against a hand-written
// fixture (test/fixtures/ddg-results.html). The skin turns itself on only when it finds results with
// them; otherwise DuckDuckGo shows untouched. The Tune panel says how many results it found.
//
// 16 Dec 2026, live page in headless Chromium from a server: DuckDuckGo showed its "bots use DuckDuckGo
// too" challenge instead of results. `[data-testid="mainline"]` exists on that page; no result elements
// did, and the skin correctly stayed off (no `strata-serp` class). The result selectors still need checking
// in a real browser with a person searching.

export const SEL = {
  /** The column of results. */
  mainline: '[data-testid="mainline"]',
  /** One organic (non-ad, non-answer) result. */
  organic: 'li[data-layout="organic"]',
  article: 'article[data-testid="result"]',
  title: '[data-testid="result-title-a"]',
  url: '[data-testid="result-extras-url-link"]',
  snippet: '[data-result="snippet"]',
} as const;

export const SEL_CHECKED = "not verified on the live page (9 Dec 2026)";
