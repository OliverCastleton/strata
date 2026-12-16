// DuckDuckGo's markup, in one place (design/spec/06). DuckDuckGo changes its page without notice.
//
// Checked on the live page on 16 Dec 2026, in Strata r9 (a windowed browser, results for a neutral query):
// every selector below matched all 10 organic results. Other <li data-layout> seen: wikinlp,
// related_searches, about (left alone). A headless browser gets DuckDuckGo's bot challenge instead, where
// none of the result selectors match and the skin correctly stays off. The skin turns itself on only when
// it finds results with these; the Tune panel says how many it found.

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

export const SEL_CHECKED = "checked on the live page on 16 Dec 2026";
