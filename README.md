# TraderMonty Lab

Source of the TraderMonty Lab Claude artifact: in-browser backtesting, a strategy builder (rules from words),
strategy cards, a dividend-aware portfolio backtest and a Playground of data-free calculators.

- Live page: https://claude.ai/artifact/LHAtMkqQJebsXiZw4Cy1Da
- Storage engine: [Ake](https://github.com/shiguredo/ake) by Shiguredo (browser Iceberg storage on OPFS; falls back to IndexedDB)
  - `ake/` is Ake 2026.1.0-canary.7 built from the GitHub source (commit 4b23722; not on npm yet), with `index-classic.js` patched to start `worker-classic.js` (classic SharedWorker) or `worker-dedicated.js` (iOS). Data lives in OPFS directory `cts-lab-v2`; every table is split by a value column (identity partition), because canary.7 always deletes time-partitioned data 30 days after it was written.
  - `ake-legacy/` is the old canary.6 copy, used only once per browser to copy the old store (`cts-lab`, old file layout canary.7 cannot open) into the new one. The old store is left untouched.
  - `package.json` declares `@shiguredo/ake` 2026.1.0-canary.6 so GitHub's dependency graph sees it. The app itself loads the copy in `ake/` (some files patched for the iPad dedicated-worker mode); no build step or `npm install` is needed to run it.
- Methods: [Claude Trading Skills](https://github.com/tradermonty/claude-trading-skills)

- `index.html`, `app.js` — page and engine
- `alloc.js` — engine for allocation cards (TM-001): weekly target mixes, next-week-open fills, dividends, costs; pure functions, also loaded by Node tests
- `rules.js` — rule DSL (checker, signals, word renderer, Claude prompt)
- `reader.js` — "Read this result with Claude" prompts and parsing
- `i18n.js` — Japanese → English translation of the rendered page
- `data/` — strategy cards, idea notebook, breadth CSV, `cts-skills.json` (strategy-design notes condensed from Claude Trading Skills, used by My cards); no price data is bundled
- `ake/` — self-hosted build of [@shiguredo/ake](https://github.com/shiguredo/ake) 2026.1.0-canary.7 (see `ake/LICENSE.txt`); `ake-legacy/` holds canary.6 for the one-time migration
- `tests/regression.py` — engine regression checks on the synthetic SAMPLE series
- `tests/migration.py` — Ake canary.6 → canary.7 store migration: transient OPFS failure, partial copy, two tabs at once, no double writes
- `tests/alloc_test.js` — TM-001 acceptance cases with hand-computed expectations (Node, no browser)
- `tests/alloc_reference.py` — compares `alloc.js` with a separate Python implementation of the TM-001 spec on random synthetic data
- `tests/tm_ui.py` — screen checks for the TM-001 card and its Portfolio mode with synthetic data

## Tests

```
python3 -m http.server 8765 &
python3 tests/regression.py            # needs Playwright
python3 tests/migration.py             # needs Playwright; serve the repo at http://localhost:8765/
node tests/alloc_test.js               # TM-001 engine, no browser
python3 tests/alloc_reference.py       # TM-001 vs an independent Python implementation (needs node)
python3 tests/tm_ui.py                 # TM-001 screens, needs Playwright; optional 2nd arg = screenshot folder
```

All tests use synthetic data only. No FMP key, real prices or breadth are needed.

## TM-001 | QLD + Gold + Market Breadth (educational card, spec 1.0)

Public, educational allocation model defined in `data/strategies.json` (`kind: "allocation"`, `model: "qld-gld-breadth-v1"`).
The card holds the rule and the test conditions only, no performance numbers. Status stays "Educational · Untested":
a run in the page is labeled "Estimate on this device" and never changes the card's status.

| State | Week-end Breadth 200 | QLD | GLD | BIL |
|---|---|---:|---:|---:|
| Risk On | ≥ 55% | 50% | 50% | 0% |
| Risk Off | ≤ 45% | 25% | 50% | 25% |
| Keep | between | previous | previous | previous |

Reproduce:

1. In the page, open Strategy cards → TM-001 → "Test in Portfolio".
2. Fetch QLD, GLD, BIL (and optionally QQQ) from FMP in that panel; dividends are fetched with the prices. Load the breadth with "Fetch the latest breadth".
3. Press "Run TM-001 and the control". Export the daily and weekly logs as CSV.

Method (see the comments at the top of `alloc.js`): decide after the close of each week's last trading day (the next
trading day in the data falls in another week); trade at the next week's first open, every week; value existing shares
at that open; after-trade value X solves X = V − c·Σ|wᵢX − Hᵢ| (first trade X = V/(1+c)); dividend entitlement from the
previous close's shares, reinvested at the ex-date close in the same ETF (cash if that ETF was fully sold that morning);
value at every close. Control: QLD 50 / GLD 50 rebalanced at the same opens. QQQ buy and hold is optional.

Data rules and limits:

- Prices must be split-adjusted and dividend-unadjusted with per-share dividends (FMP). Dividend-adjusted or unknown-basis CSVs are refused.
- Missing, failed or stale dividend histories stop the run; an empty BIL history is never read as "no dividends".
- A date that only some ETFs have stops the run. A day missing from every series at once cannot be told from a holiday.
- A missing or invalid week-end breadth value keeps the state and holdings, skips that week's rebalance and marks the run "data incomplete"; the control keeps rebalancing.
- Breadth is computed from today's S&P 500 members (survivorship and look-ahead bias) and may be revised; week-end values are assumed available before the next open.
- The engine is verified on synthetic data only. The model has not been verified with real data, and passing tests say nothing about whether the hypothesis holds.
