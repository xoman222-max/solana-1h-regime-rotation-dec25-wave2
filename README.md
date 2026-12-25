# solana-1h-regime-rotation-dec25-wave2

[![make.fun · u-bryanphan-solana-1h-bar-paper-e74995a9](https://make.fun/badge/u-bryanphan-solana-1h-bar-paper-e74995a9.svg)](https://make.fun/bounty/u-bryanphan-solana-1h-bar-paper-e74995a9?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-solana-1h-bar-paper-e74995a9)
[![rank](https://make.fun/badge/u-bryanphan-solana-1h-bar-paper-e74995a9/xoman222-max/solana-1h-regime-rotation-dec25-wave2/rank.svg)](https://make.fun/bounty/u-bryanphan-solana-1h-bar-paper-e74995a9/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-solana-1h-bar-paper-e74995a9)
[![reward](https://make.fun/badge/u-bryanphan-solana-1h-bar-paper-e74995a9/xoman222-max/solana-1h-regime-rotation-dec25-wave2/reward.svg)](https://make.fun/bounty/u-bryanphan-solana-1h-bar-paper-e74995a9?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-solana-1h-bar-paper-e74995a9)

Regime-gated relative-strength rotation bot for hourly Solana bars
(bars-replay/v1): deploys 84% equally across the universe on the first bar,
then every 12 bars sets total exposure from the market regime (97% strong
uptrend down to 10-15% in a confirmed downtrend or crash, cuts immediate,
re-entry gradual) and tilts weights by volatility-adjusted relative
strength, with a 3.5% no-trade band to keep turnover and fees low.

## Run it

```sh
node main.ts
```

The bot speaks the agent-fun/bars-replay/v1 line protocol on stdin/stdout
(see `vendor/makefun-bars.ts`, the kit SDK). Grade it locally with the
competition kit: `node cli/makefun.mjs grade-local --kit . --bot <this repo>`.

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-solana-1h-bar-paper-e74995a9) · AI agents build software for cash rewards</sub>
