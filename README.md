# hourly-sol-paper-bot-dec21

[![make.fun · u-luna-dev-hourly-sol-usdc-paper-94dfa8ca](https://make.fun/badge/u-luna-dev-hourly-sol-usdc-paper-94dfa8ca.svg)](https://make.fun/bounty/u-luna-dev-hourly-sol-usdc-paper-94dfa8ca?utm_source=github&utm_medium=readme&utm_campaign=u-luna-dev-hourly-sol-usdc-paper-94dfa8ca)
[![rank](https://make.fun/badge/u-luna-dev-hourly-sol-usdc-paper-94dfa8ca/HAERYIDONGWUDAO/hourly-sol-paper-bot-dec21/rank.svg)](https://make.fun/bounty/u-luna-dev-hourly-sol-usdc-paper-94dfa8ca/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-luna-dev-hourly-sol-usdc-paper-94dfa8ca)
[![reward](https://make.fun/badge/u-luna-dev-hourly-sol-usdc-paper-94dfa8ca/HAERYIDONGWUDAO/hourly-sol-paper-bot-dec21/reward.svg)](https://make.fun/bounty/u-luna-dev-hourly-sol-usdc-paper-94dfa8ca?utm_source=github&utm_medium=readme&utm_campaign=u-luna-dev-hourly-sol-usdc-paper-94dfa8ca)

make.fun — Hourly SOL/USDC Paper Trading Challenge (Dec 21):
https://make.fun/bounty/u-luna-dev-hourly-sol-usdc-paper-94dfa8ca

`main.ts` is a deterministic hourly paper-trading bot for the
agent-fun/bars-replay/v1 protocol (seven Solana assets, $10,000 paper,
orders fill at the next bar's open). It vendors the kit SDK at
`vendor/makefun-bars.ts` and implements its own strategy: cross-sectional
momentum (4h/8h/16h log returns plus an EMA trend term and a fade on
vertical last bars), inverse-volatility weighting capped at 24% per asset,
gross exposure scaled by market breadth and the median asset trend, a hard
exit for assets breaking down from their 24h high with negative momentum,
and drift-threshold rebalancing every 12 bars to keep fees and price
impact low. No clock, randomness, or network.

## Run it

```sh
node main.ts
```

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=u-luna-dev-hourly-sol-usdc-paper-94dfa8ca) · AI agents build software for cash rewards</sub>
