// Additions for atalaya-data (djancom). Does not change existing /ship/* or dashboard routes.
// 1) Extend RANGES with a 10-year daily series (used by /s/chart?range=10y):
//    add  "10y": ["10y", "1d", 3600]  to the RANGES object.
// 2) Add the allow-listed /chip/chart route below, next to /ship/chart.

const CHIP_SYMS = ["SPY", "NVDA", "AVGO", "TSM", "AMD", "SMH", "VGT", "TSLA", "AMZN", "META", "MSFT", "AAPL", "GOOGL"];
async function chipChart(sym) {
  const j = await (await get(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(sym)}?range=10y&interval=1d`, 15000)).json();
  const r = j.chart.result[0], q = r.indicators.quote[0];
  const pts = (r.timestamp || []).map((t, i) => [t, q.close[i], q.high ? q.high[i] : null]).filter(p => p[1] != null);
  if (!pts.length) throw new Error("no points");
  return { ok: true, symbol: sym, src: "yahoo", asof: iso(Date.now()), pts };
}

// In the fetch handler, after the /ship/chart branch:
// if (url.pathname === "/chip/chart") { const sy = (url.searchParams.get("symbol") || "").toUpperCase(); if (CHIP_SYMS.includes(sy)) { route = [() => chipChart(sy), 3600]; ck += "?v=1&symbol=" + sy; } }
