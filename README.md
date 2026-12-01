# token-radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/raYhanryd/token-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/raYhanryd/token-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

A launch radar for pre-token protocols. It reads a sealed snapshot of every protocol DefiLlama
tracks, keeps the ones that record **no token**, prices each one against what its launched peers
actually trade at, and shows the board with a farm plan for every row.

## Run it

```sh
# the grader mounts the sealed snapshot at /input and writes /output
node main.ts

# anywhere else, point it at a snapshot and an output directory
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input /path/to/snapshot.json
```

Node 22.18 or later, no dependencies, no network.

## What it produces

| Path | What it is |
|---|---|
| `out/board.json` | the ranked board: one row per pre-token protocol, with an implied value and a farm plan |
| `out/dashboard/` | the page, static, rendering from `data.js` with no request of any kind |
| `out/screenshots/` | the board, a detail view and a filtered view |
| `out/dossier.json` | the image-and-source bundle the judge reads, built by `vendor/makefun-board.ts` |

## The model

The multiple of TVL that a launched token trades at is not a constant, so the model does not assume
one. It reads the median market-cap-to-TVL ratio of the snapshot's own launched protocols, per
category, winsorised to 0.01–5x and used only where at least three peers exist. That multiple is
applied to a pre-token protocol's TVL, then adjusted for its seven-day TVL change (damped), how
long it has run with no token, and how many chains it runs on. Every factor travels with the row, so
the dashboard can show the arithmetic of any rank. No protocol name is special-cased anywhere.

Protocols whose token already trades are carried apart with the market's own numbers and are never
ranked beside a protocol that has not launched.

## Layout

```
main.ts                 the entrypoint: snapshot in, board + dashboard + dossier out
lib/model.ts            the value model, the farm plans, and the gate's own validity checks
dashboard/              index.html, app.css, app.js — no framework, no fetches
screenshots/            real renders of the dashboard running
vendor/makefun-board.ts the kit's dossier builder, unchanged
```

---

<sub>Entered on [make.fun](https://make.fun?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
