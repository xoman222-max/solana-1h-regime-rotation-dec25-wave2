# Strategy

Regime-gated relative-strength rotation, long only, hourly bars.

- Bar 0: deploy 84% of equity equally across all symbols (baseline exposure
  from the first bar; never cash-wait through a rally).
- Every 12 bars: total exposure from the equal-weight index regime —
  strong uptrend (12h > +1%, 6h breadth >= 5/7) 97%, uptrend (12h > 0) 92%,
  neutral 70%, downtrend (12h < -1%) 15%, crash (6h < -3% or 12h < -2%) 10%.
  Cuts are immediate; increases are capped at +30 points per check.
- Weights: 2% floor per symbol, remainder tilted by rank of
  (0.65*12h + 0.35*6h return) / (12h volatility + 0.2%) - 8*volatility,
  capped at 24% per symbol.
- A 3.5%-of-equity no-trade band throttles turnover; buys that need sell
  proceeds are topped up on the next bar.

Parameters were checked on the kit dev window as fresh-start 72h
sub-windows and on a mirrored (up-trending) copy of the dev path, not just
the full down-trending dev window; faster regime checks (2-6 bars) and
high-turnover rebalancing both tested worse in both regimes.
