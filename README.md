# Chip Stocks Led the Last 4 Rebounds

A free static page that asks a simple question: after each of the last four S&P 500 crashes, which stocks led the bounce?

Live site: https://djancom.github.io/chip-rebounds/

Prices are pulled in the browser, on each page load only, from Yahoo Finance through the existing Cloudflare Worker `atalaya-data` (`https://atalaya-data.djancom.workers.dev`). There is no paid feed and no scheduled job.

## What the table shows

For S&P 500 (SPY), a group of six that led three or more rebounds, and six widely held stocks, the page computes:

- The 3-month price gain after each SPY low (close on the low date to the close three calendar months later — about 61–64 trading days, price only, no dividends)
- The average of those four gains
- How often each name beat SPY (“x of 4”)
- The latest close versus the 52-week high (highest daily high of the past 365 days)

Sales year-on-year and 2027 P/E are **not** live. They are hand-entered from the TSY screen dated 23 Nov 2026, and can be edited in [`fundamentals.json`](fundamentals.json).

The exact SPY low dates are found in the data (around 23 Mar 2020, 12 Oct 2022, 8 Apr 2025 and the March 2026 low) and shown in the column headers.

## Worker route

The page first calls `GET /chip/chart?symbol=SPY` on the Worker (allow-listed symbols, 10-year daily close and high). If that route is not deployed yet, it tries `GET /s/chart?t=SPY&range=10y`, and if that is also unavailable it uses the baked [`history-snapshot.json`](history-snapshot.json).

A ready-to-paste Worker snippet is in [`worker-snippet.js`](worker-snippet.js). It only adds a `/chip/chart` route and a `10y` daily range; it does not change existing shipping or dashboard routes.

## Credit

Inspired by [@TickerSymbolYOU](https://www.youtube.com/@TickerSymbolYOU). This is our own page and our own calculations, not affiliated with TSY.

Not investment advice. Past rebounds are not a forecast.
