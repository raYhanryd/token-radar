# token-radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/raYhanryd/token-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/raYhanryd/token-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

A launch radar for protocols that record no token. It reads a sealed snapshot of every protocol
DefiLlama tracks, prices two separate things for each one — a **fitted likeness score** (how much the
record resembles the protocols that carry a token; not a launch probability), and **what that token
would be worth** — ranks by their product, and shows the farm plan for every row.

## Run it

```sh
# the grader mounts the sealed snapshot at /input and writes /output
node main.ts

# anywhere else, point it at a snapshot and an output directory
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input /path/to/snapshot.json
```

Node 22.18 or later, no dependencies, no network. Two runs write the same bytes.

## What it produces

| Path | What it is |
|---|---|
| `out/board.json` | the ranked board: one row per protocol with no token, carrying the odds, the value if it launches, the expected value and a farm plan |
| `out/dashboard/` | the page, static, rendering from `data.js` with no request of any kind |
| `out/dashboard/model.md` | the model's measured numbers, written by the run itself rather than typed |
| `out/screenshots/` | the board, a detail view, a filtered view and the model's validation |
| `out/dossier.json` | the image-and-source bundle the judge reads, built by `vendor/makefun-board.ts` |

## The model

Two numbers, one rank. A launch has two parts, and blending them into one hand-tuned multiplier
hides which one is doing the work.

**The likelihood score** is fitted, not asserted. A logistic regression on six fields the snapshot
already carries — log TVL, seven-day TVL change, days listed with no token, chain breadth, TVL per
chain, and the category's own token rate — fitted by L2-penalised Newton–Raphson on the protocols
whose token already trades (the label) against the ones with no token. No protocol name is
special-cased. It is a likeness score, not a launch probability: the label is *a token is on record*,
not *a token appeared on a date*, so the page and the drawer say exactly that.

**Value if it launches** is read off the snapshot's own launched peers: TVL times the median
market-cap-to-TVL multiple of the launched protocols in the same category, winsorised to 0.01–5× and
used only where at least three peers exist, then adjusted a quarter of the way for seven-day growth
and 2% per extra chain.

**The rank** is `likeness score × value-if-launched`, the expected value of farming the protocol. Every factor
travels with the row, so the detail view shows the whole arithmetic and what moved that row's odds.

### Held-out validation

Both folds are drawn without a random number, so two runs measure the same rows. The figures below
are the 2026-11-14 snapshot's; the run rewrites them from its own validation data into
`out/dashboard/model.md`, and that file is the authority if a snapshot moves them.

| Fold | Fitted on | Scored on | AUC | AUC by TVL alone | Brier | Top decile |
|---|---|---|---|---|---|---|
| 4-fold, pooled out-of-fold | 332 | 442 | **0.760** | 0.562 | 0.197 | 84% (×1.52) |
| fitted before 2025-05-05, scored after | 192 | 191 | 0.630 | 0.669 | 0.227 | 63% (×2.01) |

The first fold scores every protocol with a model that never saw it; the odds are calibrated, not
just ordered — the page prints the ten calibration bins. The second fold is the warning and it is
printed rather than hidden: out of time the model ranks *worse* than size alone, because within one
listing cohort the other features are nearly constant and the prior itself moves.

### What it is not

The snapshot records when tracking began, not when a token launched, so a launch's event time is
unobserved and a hazard model is not identifiable from these bytes. This is a discriminant: the odds
say a protocol's record is the kind that usually ends in a token, which is what makes a tokenless
protocol scoring high *early*. It is not a promise, not a date, and not investment advice.

Protocols whose token already trades are carried apart with the market's own numbers, never ranked
beside a protocol that has not launched — and they are the odds model's training data.

## Layout

```
main.ts                 the entrypoint: snapshot in, board + dashboard + dossier out
lib/model.ts            the odds model, the value model, the farm plans, the gate's own validity checks
dashboard/              index.html, app.css, app.js — no framework, no fetches; model.md is written by the run
screenshots/            real renders of the dashboard running (1440x810, headless Firefox)
vendor/makefun-board.ts the kit's dossier builder, unchanged
```

---

<sub>Entered on [make.fun](https://make.fun?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
