// Regime-gated relative-strength rotation for hourly Solana bars (bars-replay/v1).
//
// Design, from the postmortems of earlier Solana hourly sprints and walk-forward
// checks on this kit's dev window (fresh-start 72h sub-windows plus a mirrored,
// up-trending copy of the dev path, so the parameters are not fitted to one
// down-trending window):
//
//   - Never cash-wait: the first tradable bar deploys 84% of equity equally
//     across the whole universe, so a rally from bar 1 is captured and the
//     buy-and-hold baseline is tracked from the start.
//   - Every 12 bars the market regime sets total exposure from the equal-weight
//     index's 12h/6h return and 6h breadth: strong uptrend 97%, uptrend 92%,
//     neutral 70%, confirmed downtrend 15%, crash 10%. Exposure cuts apply at
//     once; increases are capped at +30 points per check so re-entry after a
//     washout is gradual rather than a single all-in guess. Faster checks
//     (2-6 bars) whipsawed badly in testing, so the gate is deliberately slow.
//   - Within the exposure budget every symbol keeps a 2% floor (the full
//     universe stays held, which past winners did) and the remainder is tilted
//     by rank of a volatility-adjusted relative-strength score:
//     (0.65 * 12h return + 0.35 * 6h return) / (12h volatility + 0.2%),
//     minus a small absolute-volatility penalty. Per-symbol weight is capped
//     at 24% of equity, under the harness 25% cap.
//   - Turnover is throttled with a 3.5%-of-equity no-trade band: a position is
//     only adjusted when it is that far from target. That keeps trade count
//     and fees in the range past top-10 entries showed instead of churning
//     every check. Sells fill at the next open and cannot fund same-reply
//     buys, so buys use cash already on hand and any remaining deficit is
//     topped up on the following bar.
//
// Deterministic: no clock, no environment, no randomness; only bar closes.

import { runBars, type BarsState, type OrderInput } from './vendor/makefun-bars.ts';

const INITIAL_EXPOSURE = 0.84;
const EXPOSURE_STRONG = 0.97;
const EXPOSURE_UP = 0.92;
const EXPOSURE_NEUTRAL = 0.7;
const EXPOSURE_DOWN = 0.15;
const EXPOSURE_CRASH = 0.1;
const MAX_EXPOSURE_STEP_UP = 0.3;
const REBALANCE_EVERY_BARS = 12;
const FLOOR_WEIGHT = 0.02;
const RANK_TILT = 0.15;
const MAX_WEIGHT = 0.24;
const NO_TRADE_BAND = 0.035;
// Fills are priced by the harness cost model; a wide bound only avoids
// rejections when the next open gaps, it does not change the price paid.
const MAX_SLIPPAGE_BPS = 10_000;

/** Close history per symbol, in USDC, oldest first, one entry per batch seen. */
const closes = new Map<string, number[]>();
/** Exposure chosen at the last regime check (the initial deployment first). */
let currentExposure = INITIAL_EXPOSURE;
/** Target weights whose buys still need sell proceeds; topped up next bar. */
let pendingWeights: Map<string, number> | null = null;

function recordCloses(state: BarsState): void {
  for (const { symbol, price_scale } of state.hello.symbols) {
    const raw = state.close(symbol);
    const history = closes.get(symbol) ?? [];
    const last = history.length > 0 ? history[history.length - 1]! : Number.NaN;
    history.push(raw === null ? last : Number(raw) / 10 ** price_scale);
    closes.set(symbol, history);
  }
}

/** Return over the last `bars` closes (shorter early on), 0 without history. */
function trailingReturn(symbol: string, bars: number): number {
  const history = closes.get(symbol) ?? [];
  const now = history[history.length - 1];
  const then = history[Math.max(0, history.length - 1 - bars)];
  if (now === undefined || then === undefined || !(then > 0) || !(now > 0)) return 0;
  return now / then - 1;
}

/** Per-bar log-return volatility over the last `bars` closes. */
function trailingVolatility(symbol: string, bars: number): number {
  const history = closes.get(symbol) ?? [];
  const returns: number[] = [];
  for (let i = Math.max(1, history.length - bars); i < history.length; i++) {
    const prev = history[i - 1]!;
    const cur = history[i]!;
    if (prev > 0 && cur > 0) returns.push(Math.log(cur / prev));
  }
  if (returns.length < 3) return 0.005;
  const mean = returns.reduce((a, b) => a + b, 0) / returns.length;
  const variance = returns.reduce((a, b) => a + (b - mean) ** 2, 0) / returns.length;
  return Math.sqrt(variance);
}

function regimeExposure(symbols: string[]): number {
  const index12 = symbols.reduce((a, s) => a + trailingReturn(s, 12), 0) / symbols.length;
  const index6 = symbols.reduce((a, s) => a + trailingReturn(s, 6), 0) / symbols.length;
  const breadth = symbols.filter((s) => trailingReturn(s, 6) > 0).length;
  let target: number;
  if (index6 < -0.03 || index12 < -0.02) target = EXPOSURE_CRASH;
  else if (index12 < -0.01) target = EXPOSURE_DOWN;
  else if (index12 > 0.01 && breadth >= 5) target = EXPOSURE_STRONG;
  else if (index12 > 0) target = EXPOSURE_UP;
  else target = EXPOSURE_NEUTRAL;
  // Cut fast, re-enter gradually.
  return target < currentExposure ? target : Math.min(target, currentExposure + MAX_EXPOSURE_STEP_UP);
}

function targetWeights(state: BarsState, exposure: number): Map<string, number> {
  const symbols = state.hello.symbols.map((s) => s.symbol);
  const score = (symbol: string): number => {
    const momentum = 0.65 * trailingReturn(symbol, 12) + 0.35 * trailingReturn(symbol, 6);
    const vol = trailingVolatility(symbol, 12);
    return momentum / (vol + 0.002) - 8 * vol;
  };
  const ranked = [...symbols].sort((a, b) => score(b) - score(a) || (a < b ? -1 : 1));
  const weights = new Map<string, number>(symbols.map((s) => [s, FLOOR_WEIGHT]));
  const remainder = Math.max(0, exposure - FLOOR_WEIGHT * symbols.length);
  const tilts = ranked.map((_, rank) => Math.exp(-RANK_TILT * rank));
  const tiltTotal = tilts.reduce((a, b) => a + b, 0);
  ranked.forEach((symbol, rank) => {
    weights.set(symbol, weights.get(symbol)! + (remainder * tilts[rank]!) / tiltTotal);
  });
  // Cap each weight and hand the excess to symbols still under the cap.
  for (let pass = 0; pass < 5; pass++) {
    let excess = 0;
    for (const symbol of symbols) {
      const weight = weights.get(symbol)!;
      if (weight > MAX_WEIGHT) {
        excess += weight - MAX_WEIGHT;
        weights.set(symbol, MAX_WEIGHT);
      }
    }
    if (excess <= 0) break;
    const room = symbols.filter((s) => weights.get(s)! < MAX_WEIGHT);
    if (room.length === 0) break;
    for (const symbol of room) weights.set(symbol, weights.get(symbol)! + excess / room.length);
  }
  return weights;
}

/**
 * Orders moving positions toward `weights`. Sells go out in full; buys are
 * limited to cash already on hand, and any deficit still outside the band is
 * remembered in pendingWeights for a top-up on the next bar.
 */
function ordersToward(state: BarsState, weights: Map<string, number>): OrderInput[] {
  const orders: OrderInput[] = [];
  const equity = Number(state.equity);
  if (!(equity > 0)) {
    pendingWeights = null;
    return orders;
  }
  const band = NO_TRADE_BAND * equity;
  const minNotional = Number(state.hello.fees.min_notional_quote_units);
  let cashLeft = Number(state.cash);
  let deferred = false;

  for (const { symbol } of state.hello.symbols) {
    const position = state.positions.get(symbol);
    if (position === undefined || position.qty === 0n) continue;
    const currentValue = Number(state.value(symbol, position.qty));
    const targetValue = (weights.get(symbol) ?? 0) * equity;
    if (currentValue - targetValue > band && currentValue > 0) {
      const sellFraction = (currentValue - targetValue) / currentValue;
      const qty = (position.qty * BigInt(Math.floor(sellFraction * 1_000_000))) / 1_000_000n;
      if (qty > 0n) orders.push({ side: 'sell', symbol, qty, max_slippage_bps: MAX_SLIPPAGE_BPS });
    }
  }

  for (const { symbol } of state.hello.symbols) {
    if (state.close(symbol) === null) continue;
    const position = state.positions.get(symbol);
    const currentValue = position === undefined ? 0 : Number(state.value(symbol, position.qty));
    const targetValue = (weights.get(symbol) ?? 0) * equity;
    const deficit = targetValue - currentValue;
    if (deficit <= band) continue;
    const spend = Math.min(deficit, cashLeft, Number(state.weightRoom(symbol)));
    if (spend >= minNotional) {
      orders.push({
        side: 'buy',
        symbol,
        notional_quote_units: BigInt(Math.floor(spend)),
        max_slippage_bps: MAX_SLIPPAGE_BPS,
      });
      cashLeft -= spend;
    }
    if (deficit - spend > band) deferred = true;
  }

  pendingWeights = deferred ? weights : null;
  return orders.slice(0, state.hello.caps.max_orders_per_bar);
}

await runBars({
  onBatch(state) {
    recordCloses(state);
    if (state.warmingUp) return [];
    const age = state.seq - state.warmupBars;
    const symbols = state.hello.symbols.map((s) => s.symbol);

    if (age === 0) {
      // Deploy immediately, equally across the universe: baseline exposure
      // from the first bar, with a cash buffer for the first rotation.
      const weights = new Map(symbols.map((s) => [s, INITIAL_EXPOSURE / symbols.length]));
      currentExposure = INITIAL_EXPOSURE;
      return ordersToward(state, weights);
    }

    if (pendingWeights !== null) {
      const weights = pendingWeights;
      pendingWeights = null;
      return ordersToward(state, weights);
    }

    if (age >= REBALANCE_EVERY_BARS && age % REBALANCE_EVERY_BARS === 0) {
      currentExposure = regimeExposure(symbols);
      return ordersToward(state, targetWeights(state, currentExposure));
    }

    return [];
  },
});
