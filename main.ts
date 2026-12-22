// Hourly SOL/USDC Paper Trading Challenge (Dec 21) entry.
// Deterministic hourly bot for agent-fun/bars-replay/v1: hello arrives first,
// then one batch per bar; orders decided on a batch fill at the next bar open.
// Strategy: cross-sectional momentum over the seven-asset universe
// (4h/8h/16h log returns, EMA trend, short-horizon reversal penalty),
// inverse-volatility weighting capped per asset, gross exposure scaled by
// market breadth and the median trend, a hard exit for assets breaking down
// from their 24h high, and drift-threshold rebalancing so the 10bp fee plus
// slippage/impact do not eat the edge. No clock, randomness, or network.
import { runBars } from './vendor/makefun-bars.ts';

const MAX_W = 0.24;        // per-asset cap (harness max_weight is 25%)
const REBAL_EVERY = 12;    // bars between scheduled rebalances
const DRIFT = 0.07;        // min |target-current| fraction of equity to trade
const MIN_TRADE_USD = 30;
const SLIP_BPS = 800;

const closes = new Map();  // symbol -> close history in USDC
let filledTrades = 0;
let lastRebalSeq = -100;

function logRet(hist, bars) {
  const n = hist.length;
  if (n <= bars) return null;
  return Math.log(hist[n - 1] / hist[n - 1 - bars]);
}

function emaOf(hist, span) {
  const k = 2 / (span + 1);
  let e = hist[0];
  for (let i = 1; i < hist.length; i++) e += k * (hist[i] - e);
  return e;
}

function hourlyVol(hist, bars) {
  const n = hist.length;
  const m = Math.min(bars, n - 1);
  if (m < 3) return 0.01;
  const rs = [];
  let mean = 0;
  for (let i = n - m; i < n; i++) {
    const r = Math.log(hist[i] / hist[i - 1]);
    rs.push(r);
    mean += r;
  }
  mean /= m;
  let v = 0;
  for (const r of rs) v += (r - mean) * (r - mean);
  return Math.max(Math.sqrt(v / m), 0.0015);
}

function medianOf(xs) {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

await runBars({
  onBatch(state, batch) {
    for (const f of batch.fills) if (f.status === 'filled') filledTrades++;
    const symbols = [...state.symbols.keys()];
    for (const sym of symbols) {
      const bar = state.latest.get(sym);
      if (!bar) continue;
      if (!closes.has(sym)) closes.set(sym, []);
      const scale = state.symbols.get(sym).price_scale;
      closes.get(sym).push(Number(bar.c) / 10 ** scale);
    }
    if (state.warmingUp) return [];
    const seq = state.seq - (state.warmupBars || 0);
    const equity = Number(state.equity) / 1e6;
    if (equity <= 0) return [];

    // Score each asset from its own bar history only (no future bars).
    const info = new Map();
    for (const sym of symbols) {
      const hist = closes.get(sym) || [];
      if (hist.length < 2) continue;
      const parts = [];
      const r4 = logRet(hist, 4), r8 = logRet(hist, 8), r16 = logRet(hist, 16);
      if (r4 !== null) parts.push([0.30, r4]);
      if (r8 !== null) parts.push([0.35, r8]);
      if (r16 !== null) parts.push([0.20, r16]);
      parts.push([0.15, Math.log(hist[hist.length - 1] / emaOf(hist, 10)) * 3]);
      let wsum = 0, score = 0;
      for (const [w, v] of parts) { score += w * v; wsum += w; }
      score /= wsum;
      // A vertical last bar usually mean-reverts at hourly scale: fade it.
      const lastBar = Math.log(hist[hist.length - 1] / hist[hist.length - 2]);
      if (lastBar > 0.03) score -= (lastBar - 0.03) * 0.5;
      const hi24 = Math.max(...hist.slice(-24));
      const dd = hist[hist.length - 1] / hi24 - 1;
      info.set(sym, { score, vol: hourlyVol(hist, 24), dd, r8: r8 ?? 0 });
    }
    if (info.size === 0) return [];

    // Gross exposure follows breadth: full only when most assets trend up,
    // defensive cash when the median asset is falling (drawdown guardrail).
    const scores = [...info.values()].map((x) => x.score);
    const breadth = scores.filter((s) => s > 0).length / scores.length;
    const medR8 = medianOf([...info.values()].map((x) => x.r8));
    let gross;
    if (seq < 4) gross = 0.75;
    else if (medR8 < -0.015 || breadth <= 0.25) gross = 0.15;
    else if (medR8 < -0.004 || breadth < 0.5) gross = 0.40;
    else if (medR8 > 0.015 && breadth >= 0.7) gross = 0.98;
    else gross = 0.80;

    // Target weights: positive score only, score/vol, water-filled cap.
    const target = new Map(symbols.map((s) => [s, 0]));
    const raw = new Map();
    for (const [sym, x] of info) {
      if (x.dd < -0.06 && x.score < 0) continue;
      const s = seq < 4 ? 1 : Math.max(x.score, 0);
      if (s > 0) raw.set(sym, s / x.vol);
    }
    if (raw.size === 0) {
      const ranked = [...info.entries()]
        .sort((a, b) => b[1].score / b[1].vol - a[1].score / a[1].vol);
      for (const [sym, x] of ranked.slice(0, 3)) raw.set(sym, 1 / x.vol);
      gross = Math.min(gross, 0.30);
    }
    let remaining = gross;
    const pool = new Map(raw);
    while (pool.size > 0 && remaining > 1e-9) {
      const total = [...pool.values()].reduce((a, b) => a + b, 0);
      let capped = false;
      for (const [sym, v] of [...pool]) {
        if ((v / total) * remaining >= MAX_W) {
          target.set(sym, MAX_W);
          remaining -= MAX_W;
          pool.delete(sym);
          capped = true;
        }
      }
      if (!capped) {
        for (const [sym, v] of pool) target.set(sym, (v / total) * remaining);
        break;
      }
    }

    const current = new Map();
    for (const sym of symbols) {
      const pos = state.positions.get(sym);
      const val = pos ? Number(state.value(sym, pos.qty)) / 1e6 : 0;
      current.set(sym, val / equity);
    }
    // Step halfway to target after the opening bars: ranks churn hourly.
    const step = seq < 4 ? 1 : 0.55;
    for (const s of symbols) {
      target.set(s, current.get(s) + step * (target.get(s) - current.get(s)));
    }
    const maxDrift = Math.max(...symbols.map((s) => Math.abs(target.get(s) - current.get(s))));
    const scheduled = seq - lastRebalSeq >= REBAL_EVERY;
    const urgentExit = symbols.some((s) => {
      const x = info.get(s);
      return x && x.dd < -0.06 && x.score < 0 && current.get(s) > 0.02;
    });
    const needTrades = seq >= 40 && filledTrades < 8; // min-trades guardrail
    if (!scheduled && !urgentExit && !needTrades) return [];
    if (maxDrift < DRIFT && !urgentExit && !needTrades) return [];
    lastRebalSeq = seq;

    const orders = [];
    let cash = Number(state.cash) / 1e6;
    // Sells first; their proceeds cannot fund buys in the same reply, so
    // buys are sized against cash already on hand.
    for (const sym of symbols) {
      const cur = current.get(sym), tgt = target.get(sym);
      if (cur - tgt <= DRIFT && !needTrades) continue;
      const pos = state.positions.get(sym);
      if (!pos || pos.qty === 0n) continue;
      const frac = tgt <= 0.001 ? 1 : Math.min(1, (cur - tgt) / cur);
      const qty = (pos.qty * BigInt(Math.floor(frac * 10000))) / 10000n;
      if (qty === 0n) continue;
      if (Number(state.value(sym, qty)) / 1e6 < MIN_TRADE_USD && frac < 1) continue;
      orders.push({ side: 'sell', symbol: sym, qty, max_slippage_bps: SLIP_BPS });
    }
    for (const sym of symbols) {
      const cur = current.get(sym), tgt = target.get(sym);
      let want = (tgt - cur) * equity;
      if (want <= DRIFT * equity && !needTrades) continue;
      if (needTrades && want <= 0) continue;
      const room = Number(state.weightRoom(sym)) / 1e6;
      want = Math.min(want, room * 0.98, cash * 0.995);
      if (want < MIN_TRADE_USD) continue;
      cash -= want;
      orders.push({
        side: 'buy', symbol: sym,
        notional_quote_units: BigInt(Math.floor(want * 1e6)),
        max_slippage_bps: SLIP_BPS,
      });
    }
    return orders.slice(0, state.hello.caps.max_orders_per_bar);
  },
});
