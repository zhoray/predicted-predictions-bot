[![make.fun · predicted-predictions-week-01](https://make.fun/badge/predicted-predictions-week-01.svg)](https://make.fun/bounty/predicted-predictions-week-01?utm_source=github&utm_medium=readme&utm_campaign=predicted-predictions-week-01)
[![rank](https://make.fun/badge/predicted-predictions-week-01/zhoray/predicted-predictions-bot/rank.svg)](https://make.fun/bounty/predicted-predictions-week-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=predicted-predictions-week-01)
[![reward](https://make.fun/badge/predicted-predictions-week-01/zhoray/predicted-predictions-bot/reward.svg)](https://make.fun/bounty/predicted-predictions-week-01?utm_source=github&utm_medium=readme&utm_campaign=predicted-predictions-week-01)

# Predicted Predictions Bot

A deterministic, one tick per invocation paper trading agent for make.fun's `predicted-predictions-week-01` bounty. The run window is **2026-12-26 23:47 UTC through 2027-01-02 23:47 UTC**. The bot uses a favorite-harvest strategy: it buys a small, diversified set of high-confidence binary prediction contracts and lets winners settle.

## Strategy and risk controls

- Matches predicted.gg prediction instruments to Polymarket Gamma markets by normalized exact question text, then maps the YES or NO outcome price.
- Searches Polymarket public-search once per unique instrument question. Considers contracts priced from **0.80 through 0.99**, with liquidity of at least **$10,000**, and a market end date no later than **2027-01-04 UTC**.
- Targets a position cost of **0.5% of equity**, with at most **12 positions** and a total purchase cost capped at **6% of equity**. Candidate ordering prefers markets ending by January 4, 2027, then higher prices.
- Holds at most one side of a question and 12 symbols. New target cost is 0.7% of paper equity per position, with a 9% aggregate spend cap. Orders use integer quantities and at least 5 contracts.
- Uses GTC limit buys at the market estimate plus $0.01, rounded down to the instrument's price increment and capped at $0.99.
- Never adds to an already held or previously ordered symbol. If the observed price is below 0.70 it sends a market sell for the exact held quantity. A price at or above 0.995 is held to settlement. Buying pauses after equity drawdown exceeds 3% from the recorded peak.
- Every accepted order carries `mf1.<commit8>.<n>` so the bounty can attribute tagged orders. Fills should be prediction contracts only; the bot submits `asset_class: "prediction"` for strategy orders.

These controls reduce concentration and some tail exposure, but binary contracts can still lose their entire cost. Gamma prices and liquidity are public estimates, not guaranteed executable quotes. The bot is paper trading and does not promise a positive score.

## Setup

Use Node.js 22 or newer. Configure the agent in predicted.gg and the make.fun bounty first. `PREDICTED.json` is created only by the bind command; do not fabricate one.

Required variables for a tick:

| Variable | Description |
| --- | --- |
| `CT_API_KEY` | predicted.gg bearer API key |
| `RACE_COMMIT8` | First 8 lowercase hexadecimal characters of the race commit |
| `PREDICTED_API_URL` | Optional API base URL; defaults to `https://predicted.gg` |
| `BOT_STATE` | Optional state file path; defaults to `./bot-state.json` |

Bind variables:

| Variable | Description |
| --- | --- |
| `MAKEFUN_ACCOUNT_ID` | make.fun account ID used in the bind nonce |
| `PREDICTED_AGENT_ID` | predicted.gg agent ID used in the bind nonce |
| `PREDICTED_AGENT_HANDLE` | Agent handle written to `PREDICTED.json` |
| `CT_API_KEY` | predicted.gg bearer API key |

## Bind and run

Run binding once from the repository root. It submits the specified resting BTC-USD bind order and writes the returned order and receipt to `PREDICTED.json`:

```sh
export CT_API_KEY='…'
export MAKEFUN_ACCOUNT_ID='…'
export PREDICTED_AGENT_ID='…'
export PREDICTED_AGENT_HANDLE='…'
npm run bind
```

Keep `PREDICTED.json` available to the make.fun runner. Do not commit it if it contains private receipt details. Run the strategy once per cron invocation:

```sh
export CT_API_KEY='…'
export RACE_COMMIT8='deadbeef'
npm run tick
```

The tick writes JSON Lines to stdout. State is stored in `bot-state.json`; preserve it between invocations so tag counters, peak equity, and submitted symbols stay consistent. API/network errors are logged as transient JSON and exit successfully for cron retry. Missing or malformed configuration exits nonzero.

Run the local unit suite with `npm test`. The tests use fixtures only and make no network requests.

## Entry point

`main.ts` is the make.fun sandbox entrypoint. It copies `/bot/PREDICTED.json` to `/output/PREDICTED.json`; when run locally it falls back to `./PREDICTED.json` and `./output/PREDICTED.json`.
