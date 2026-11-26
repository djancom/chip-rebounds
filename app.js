/* Chip rebounds: live Yahoo daily history via David's Cloudflare Worker, with a baked snapshot fallback. */
const WORKER = "https://atalaya-data.djancom.workers.dev";
const CHIP_SYMS = ["SPY", "NVDA", "AVGO", "TSM", "AMD", "SMH", "VGT", "TSLA", "AMZN", "META", "MSFT", "AAPL", "GOOGL"];
const WINDOWS = [
  { key: "mar2020", label: "MAR 2020", start: "2020-02-15", end: "2020-04-15" },
  { key: "oct2022", label: "OCT 2022", start: "2022-09-01", end: "2022-11-15" },
  { key: "apr2025", label: "APR 2025", start: "2025-03-01", end: "2025-05-15" },
  { key: "mar2026", label: "MAR 2026", start: "2026-02-01", end: "2026-04-15" }
];
const GROUPS = [
  { id: "spy", label: null, rows: [{ symbol: "SPY", name: "S&P 500" }] },
  {
    id: "six",
    label: "The Six: led 3+ rebounds and pass the business test",
    rows: [
      { symbol: "NVDA", name: "NVIDIA" },
      { symbol: "AVGO", name: "Broadcom" },
      { symbol: "TSM", name: "TSMC" },
      { symbol: "AMD", name: "AMD" },
      { symbol: "SMH", name: "SMH chip ETF" },
      { symbol: "VGT", name: "VGT tech ETF" }
    ]
  },
  {
    id: "popular",
    label: "The most popular stocks",
    rows: [
      { symbol: "TSLA", name: "Tesla" },
      { symbol: "AMZN", name: "Amazon" },
      { symbol: "META", name: "Meta" },
      { symbol: "MSFT", name: "Microsoft" },
      { symbol: "AAPL", name: "Apple" },
      { symbol: "GOOGL", name: "Google" }
    ]
  }
];
const SIX = new Set(["NVDA", "AVGO", "TSM", "AMD", "SMH", "VGT"]);

function $(id) { return document.getElementById(id); }

function addMonths(iso, months) {
  const [y, m, d] = iso.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1 + months, 1));
  const last = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate();
  t.setUTCDate(Math.min(d, last));
  return t.toISOString().slice(0, 10);
}

function fmtUK(iso) {
  const [y, m, d] = iso.split("-").map(Number);
  const mon = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][m - 1];
  return `${d} ${mon} ${y}`;
}

function fmtUKDateTime(d) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/London",
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false
  }).formatToParts(d);
  const get = t => parts.find(p => p.type === t).value;
  return `${Number(get("day"))} ${get("month")} ${get("year")}, ${get("hour")}:${get("minute")} UK time`;
}

function pct(n, digits) {
  if (n == null || Number.isNaN(n)) return null;
  const sign = n > 0 ? "+" : n < 0 ? "−" : "";
  return sign + Math.abs(n).toFixed(digits) + "%";
}

function pe(n) {
  if (n == null) return "—";
  return Math.round(n) + "×";
}

function salesTxt(n) {
  if (n == null) return "—";
  const sign = n > 0 ? "▲" : n < 0 ? "▼" : "";
  const body = Number.isInteger(n) || Math.abs(n - Math.round(n)) < 0.05
    ? String(Math.abs(Math.round(n)))
    : Math.abs(n).toFixed(1);
  return sign + body + "%";
}

function idxOnOrAfter(rows, iso) {
  for (let i = 0; i < rows.length; i++) if (rows[i].d >= iso) return i;
  return rows.length - 1;
}
function idxOnOrBefore(rows, iso) {
  let last = 0;
  for (let i = 0; i < rows.length; i++) {
    if (rows[i].d <= iso) last = i;
    else break;
  }
  return last;
}

function parsePts(pts, fromUnix) {
  // pts: [t or iso, close, high?]
  return pts.map(p => {
    const d = fromUnix && typeof p[0] === "number"
      ? new Date(p[0] * 1000).toISOString().slice(0, 10)
      : String(p[0]).slice(0, 10);
    const c = Number(p[1]);
    const h = p[2] == null ? c : Number(p[2]);
    return { d, c, h };
  }).filter(r => Number.isFinite(r.c));
}

async function fetchWorker(sym) {
  const url = `${WORKER}/chip/chart?symbol=${encodeURIComponent(sym)}`;
  const r = await fetch(url);
  if (!r.ok) throw new Error(`chip/chart ${sym} HTTP ${r.status}`);
  const j = await r.json();
  if (!j || !j.pts || !j.pts.length) throw new Error(`chip/chart ${sym} empty`);
  return parsePts(j.pts, true);
}

async function fetchWorkerFallback(sym) {
  // Existing any-stock route, if 10y daily has been added to RANGES.
  const url = `${WORKER}/s/chart?t=${encodeURIComponent(sym)}&range=10y`;
  const r = await fetch(url);
  if (!r.ok) throw new Error(`/s/chart ${sym} HTTP ${r.status}`);
  const j = await r.json();
  if (!j || !j.pts || !j.pts.length) throw new Error(`/s/chart ${sym} empty`);
  return parsePts(j.pts, true);
}

async function loadSnapshot() {
  const r = await fetch("history-snapshot.json");
  if (!r.ok) throw new Error("snapshot missing");
  const j = await r.json();
  const out = { asof: j.asof_utc, series: {} };
  for (const s of CHIP_SYMS) {
    out.series[s] = (j.series[s] || []).map(([d, c, h]) => ({ d, c, h: h == null ? c : h }));
  }
  return out;
}

async function loadOne(sym) {
  try { return await fetchWorker(sym); }
  catch (e) { return await fetchWorkerFallback(sym); }
}

async function loadLive() {
  const series = {};
  const errors = [];
  // Probe one symbol first so a missing 10-year route falls back to the snapshot quickly.
  try {
    series.SPY = await loadOne("SPY");
  } catch (e) {
    return { series: {}, live: 0, errors: [String(e.message || e)], routeMissing: true };
  }
  await Promise.all(CHIP_SYMS.filter(s => s !== "SPY").map(async (sym) => {
    try { series[sym] = await loadOne(sym); }
    catch (e) { errors.push(String(e.message || e)); }
  }));
  return { series, live: Object.keys(series).length, errors, routeMissing: false };
}

function findLow(spy, win) {
  let best = null;
  for (const row of spy) {
    if (row.d < win.start || row.d > win.end) continue;
    if (!best || row.c < best.c) best = row;
  }
  return best;
}

function gainFrom(rows, lowDate) {
  const i0 = idxOnOrAfter(rows, lowDate);
  const end = addMonths(lowDate, 3);
  const i1 = idxOnOrBefore(rows, end);
  if (i1 <= i0) return null;
  const g = (rows[i1].c / rows[i0].c - 1) * 100;
  return { gain: g, start: rows[i0].d, end: rows[i1].d, sessions: i1 - i0 };
}

function offHigh(rows) {
  if (!rows.length) return null;
  const last = rows[rows.length - 1];
  const cutoff = addMonths(last.d, -12);
  let hi = -Infinity, source = "high";
  for (const r of rows) {
    if (r.d < cutoff) continue;
    if (r.h > hi) hi = r.h;
  }
  if (!Number.isFinite(hi) || hi <= 0) return null;
  return { pct: (last.c / hi - 1) * 100, last: last.c, lastDate: last.d, high: hi, source };
}

function compute(series, fundamentals) {
  const spy = series.SPY;
  if (!spy || !spy.length) throw new Error("No SPY history");
  const lows = WINDOWS.map(w => {
    const low = findLow(spy, w);
    if (!low) throw new Error("No SPY low for " + w.label);
    return { ...w, date: low.d, spyClose: low.c };
  });
  const rows = {};
  for (const sym of CHIP_SYMS) {
    const hist = series[sym];
    if (!hist || !hist.length) continue;
    const windows = lows.map(low => {
      const g = gainFrom(hist, low.date);
      return { ...low, ...g };
    });
    const gains = windows.map(w => w.gain);
    const valid = gains.filter(g => g != null);
    const avg = valid.length ? valid.reduce((a, b) => a + b, 0) / valid.length : null;
    rows[sym] = {
      symbol: sym,
      windows,
      avg,
      off: offHigh(hist),
      lastDate: hist[hist.length - 1].d,
      last: hist[hist.length - 1].c,
      sales: fundamentals.sales_yoy_pct[sym],
      pe: fundamentals.pe_2027[sym],
      tag: (fundamentals.tags || {})[sym] || null
    };
  }
  const spyGains = rows.SPY.windows.map(w => w.gain);
  for (const sym of CHIP_SYMS) {
    if (!rows[sym] || sym === "SPY") { if (rows[sym]) rows[sym].beats = null; continue; }
    rows[sym].beats = rows[sym].windows.reduce((n, w, i) => n + (w.gain != null && spyGains[i] != null && w.gain > spyGains[i] ? 1 : 0), 0);
    rows[sym].windowBeats = rows[sym].windows.map((w, i) => w.gain != null && spyGains[i] != null && w.gain > spyGains[i]);
  }
  return { lows, rows };
}

function renderTable(model) {
  const head = $("head-row");
  const ths = [
    `<th class="name"></th>`,
    ...model.lows.map(w => `<th class="win">${w.label}<span class="lowdate">Low ${fmtUK(w.date)}</span></th>`),
    `<th>Average</th><th>Beat S&amp;P</th><th>Sales Y/Y</th><th>Off high<span class="lowdate">52-week</span></th><th>2027 P/E</th>`
  ];
  head.innerHTML = ths.join("");

  const parts = [];
  for (const group of GROUPS) {
    if (group.label) {
      parts.push(`<tr class="group"><td class="name" colspan="10">${group.label}</td></tr>`);
    }
    for (const row of group.rows) {
      const r = model.rows[row.symbol];
      if (!r) {
        parts.push(`<tr><td class="name">${row.name}<span class="ticker">${row.symbol}</span></td><td colspan="9">No data</td></tr>`);
        continue;
      }
      const tag = r.tag ? `<span class="tag">${r.tag}</span>` : "";
      const ticker = row.symbol === "SPY" ? `<span class="ticker">(SPY)</span>` : `<span class="ticker">${row.symbol}</span>`;
      const cells = r.windows.map((w, i) => {
        const beat = row.symbol !== "SPY" && r.windowBeats[i];
        const neg = w.gain != null && w.gain < 0;
        const cls = ["cell", beat ? "beat" : "", neg ? "neg" : ""].filter(Boolean).join(" ");
        return `<td><span class="${cls}">${w.gain == null ? "—" : pct(w.gain, 1)}</span></td>`;
      });
      const avgDigits = 1;
      const beats = r.beats == null ? `<span class="dash">—</span>` : `${r.beats} of 4`;
      const salesCls = r.sales == null ? "dash" : (r.sales < 0 ? "sales down" : "sales up");
      const offCls = r.off && r.off.pct < 0 ? "off neg" : "off";
      const offDisp = r.off ? (r.off.pct >= 0 ? pct(r.off.pct, 1) : "−" + Math.abs(r.off.pct).toFixed(1) + "%") : "—";
      parts.push(
        `<tr class="${row.symbol === "SPY" ? "spy" : ""}">` +
        `<td class="name">${row.name}${ticker}${tag}</td>` +
        cells.join("") +
        `<td>${r.avg == null ? "—" : pct(r.avg, avgDigits)}</td>` +
        `<td>${beats}</td>` +
        `<td class="${salesCls}">${salesTxt(r.sales)}</td>` +
        `<td class="${offCls}">${offDisp}</td>` +
        `<td>${pe(r.pe)}</td>` +
        `</tr>`
      );
    }
  }
  $("tbody").innerHTML = parts.join("");
}

function renderLeaders(model) {
  const list = CHIP_SYMS.filter(s => s !== "SPY" && model.rows[s] && model.rows[s].avg != null)
    .map(s => model.rows[s])
    .sort((a, b) => (b.avg - a.avg) || ((b.beats || 0) - (a.beats || 0)));
  const names = {
    NVDA: "NVIDIA", AVGO: "Broadcom", TSM: "TSMC", AMD: "AMD",
    SMH: "SMH chip ETF", VGT: "VGT tech ETF", TSLA: "Tesla",
    AMZN: "Amazon", META: "Meta", MSFT: "Microsoft", AAPL: "Apple", GOOGL: "Google"
  };
  $("leader-list").innerHTML = list.map((r, i) => {
    const six = SIX.has(r.symbol) ? `<small>The Six</small>` : "";
    return `<li class="${SIX.has(r.symbol) ? "six" : ""}">` +
      `<span class="rank">${i + 1}</span>` +
      `<span class="leader-name">${names[r.symbol] || r.symbol}${six}</span>` +
      `<span class="leader-stats">${pct(r.avg, 1)}` +
      `<span class="beats">${r.beats} of 4 beat the S&amp;P</span></span>` +
      `</li>`;
  }).join("");
}

async function main() {
  const status = $("status");
  try {
    const fundamentals = await (await fetch("fundamentals.json")).json();
    let source = "live";
    let series, liveCount = 0, errors = [];
    try {
      const live = await loadLive();
      liveCount = live.live;
      errors = live.errors;
      if (liveCount === CHIP_SYMS.length) {
        series = live.series;
        source = "live";
      } else {
        const snap = await loadSnapshot();
        series = { ...snap.series, ...live.series };
        source = liveCount ? "mixed" : "snapshot";
      }
    } catch (e) {
      const snap = await loadSnapshot();
      series = snap.series;
      source = "snapshot";
      errors = [String(e.message || e)];
    }
    const model = compute(series, fundamentals);
    renderTable(model);
    renderLeaders(model);
    const last = series.SPY[series.SPY.length - 1].d;
    const now = fmtUKDateTime(new Date());
    const srcLabel = source === "live"
      ? "Yahoo Finance via Cloudflare Worker, refreshed on this page load"
      : source === "mixed"
        ? `Yahoo Finance, ${liveCount} of ${CHIP_SYMS.length} live, the rest from a stored snapshot`
        : "Yahoo Finance from a stored snapshot (the Worker does not yet serve 10-year chip history, so figures use the latest close we already have)";
    const errBit = (source === "mixed" && errors.length) ? ` ${errors.length} symbol(s) used the snapshot.` : "";
    status.innerHTML =
      `Last updated ${now}. Last price close ${fmtUK(last)}. ${srcLabel}. ` +
      `Sales Y/Y and 2027 P/E as of ${fmtUK(fundamentals.as_of)} (TSY).` +
      errBit;
  } catch (e) {
    status.textContent = "Could not load the table: " + (e.message || e);
    $("tbody").innerHTML = `<tr><td class="name" colspan="10">Failed to load data.</td></tr>`;
    $("leader-list").innerHTML = `<li class="pending">Unavailable</li>`;
    console.error(e);
  }
}

main();
