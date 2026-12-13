# TraderMonty Lab

Source of the TraderMonty Lab Claude artifact: in-browser backtesting, a strategy builder (rules from words),
strategy cards, a dividend-aware portfolio backtest and a Playground of data-free calculators.

- Live page: https://claude.ai/artifact/LHAtMkqQJebsXiZw4Cy1Da
- Storage engine: [Ake](https://github.com/shiguredo/ake) by Shiguredo (browser Iceberg storage on OPFS; falls back to IndexedDB)
- Methods: [Claude Trading Skills](https://github.com/tradermonty/claude-trading-skills)

- `index.html`, `app.js` — page and engine
- `rules.js` — rule DSL (checker, signals, word renderer, Claude prompt)
- `reader.js` — "Read this result with Claude" prompts and parsing
- `i18n.js` — Japanese → English translation of the rendered page
- `data/` — strategy cards, idea notebook, breadth CSV, `cts-skills.json` (strategy-design notes condensed from Claude Trading Skills, used by My cards); no price data is bundled
- `ake/` — self-hosted build of [@shiguredo/ake](https://github.com/shiguredo/ake) 2026.1.0-canary.6 (see `ake/LICENSE.txt`)
- `tests/regression.py` — engine regression checks on the synthetic SAMPLE series

## Language editions

The page has a ja/en toggle. Two artifacts are published from the same source:

- Japanese: this repo as it is (`data-default-lang="ja"`): opens in Japanese, whatever the browser's language.
- English: `tools/build-edition.sh en <folder>` writes a copy whose `<html>` has `data-default-lang="en"`. It opens in English and keeps the reader's choice under its own key (`cts-lang-en`), so a choice made in the other edition does not carry over. Each edition reads the reader's own choice first (`cts-lang-ja` / `cts-lang-en`), then its default language; the browser's language is not used.

Published artifacts ignore URL parameters such as `?lang=en`, so the edition, not the URL, sets the first language.

## Tests

```
python3 -m http.server 8765 &
python3 tests/regression.py            # needs Playwright
```
