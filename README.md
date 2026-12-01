# token-radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/raYhanryd/token-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/raYhanryd/token-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

A launch radar for protocols that record no token. It reads a sealed snapshot of every protocol
DefiLlama tracks, prices two separate things for each one — a **fitted likeness score** (how much the
record resembles the protocols that carry a token; not a launch probability) and **what that token
would be worth** — ranks by their product, and shows a farm plan for every row.

## Run it

```sh
# the grader mounts the sealed snapshot at /input and writes /output
node main.ts

# anywhere else, point it at a snapshot and an output directory
MAKEFUN_OUTPUT_DIR=out node main.ts --input .kit/token-radar-01-kit/input/snapshot.json
```

`--input` takes a snapshot file or a directory holding `snapshot.json`. `--output` and
`MAKEFUN_OUTPUT_DIR` both set where the files go. Node 22.18 or later, standard library only, no
dependencies, no network. A missing snapshot exits 2, and a board the gate would refuse exits 1
before anything is written. Two runs write the same bytes.

## What it produces

| Path | What it is |
|---|---|
| `out/board.json` | the ranked board, one row per protocol with no token: slug, name, rank, expected value, the odds, the value if it launches, the factors behind it, and a farm plan |
| `out/data.js` | the same board as `window.RADAR`, which the page reads; no fetch and no network address |
| `out/dashboard/` | the page: the ranked board, the protocols already trading, and the model tab |
| `out/dashboard/model.md` | the model's measured numbers, written by the run itself rather than typed |
| `out/screenshots/` | the board, a detail view, a filtered view and the model's validation |
| `out/dossier.json` | the text-and-image bundle the judge reads, built by `vendor/makefun-board.ts` |

## What the run prints

From the 2026-11-14 snapshot this run scores **198 protocols with no token**, 158 of them below the
house floor, sets **402 protocols apart** whose token already trades, covers all **40 watchlist**
slugs, and sums to **$2.11B** of expected value across the board. The strongest rows are Veda at
$231M, Steakhouse Financial at $187M and BitFi Basis at $127M.

## The model

Two numbers, one rank. A launch has two parts, and blending them into one hand-tuned multiplier
hides which one is doing the work.

**The likeness score** is fitted, not asserted. A logistic regression on six fields the snapshot
already carries — log10 TVL, seven-day TVL change, days listed with no token, chain breadth, TVL per
chain and the category's own token rate — fitted by L2-penalised Newton–Raphson (lambda 1, the
intercept unpenalised) on the protocols whose token already trades (label 1) against the ones that
record none (label 0). No protocol name is special-cased. The 442 candidate protocols split 244 with
a token and 198 without.

**Value if it launches** is read off the snapshot's own launched peers: TVL times the median
market-cap-to-TVL multiple of the launched protocols in the same category, winsorised to 0.01–5× and
used only where at least three peers exist (otherwise the snapshot-wide median of 0.214), then
adjusted a quarter of the way for seven-day growth and 2% per extra chain.

**The rank** is `likeness score × value-if-launched`, the expected value of farming the protocol.
Every factor travels with the row, so the detail drawer shows the whole arithmetic and the four
contributions that moved that row's score.

### Held-out validation

Both folds are drawn without a random number, so two runs measure the same rows. These figures are
the run's own; `out/dashboard/model.md` is rewritten from the validation data on every run and is
the authority for them, and the page prints the same numbers.

| Fold | Fitted on | Scored on | Base rate | AUC | AUC by TVL alone | Brier | Brier at base rate | Top decile |
|---|---|---|---|---|---|---|---|---|
| 4-fold, pooled out-of-fold | 332 | 442 | 55% | **0.760** | 0.562 | 0.197 | 0.247 | 84% (×1.52) |
| fitted before 2025-05-05, scored after it | 192 | 191 | 31% | **0.630** | 0.669 | 0.227 | 0.215 | 63% (×2.01) |

The first fold scores every protocol with a model that never saw it, and the odds are calibrated
rather than merely ordered: the page prints all ten calibration bins, where each says the share that
actually carried a token against the odds the model gave. The second fold is the warning, printed
rather than hidden: out of time the model ranks worse than size alone (0.630 against 0.669), because
within one listing cohort the other features are nearly constant and the prior itself moves.

### What it is not

The snapshot records when tracking began, not when a token launched, so a launch's event time is
unobserved and a hazard model is not identifiable from these bytes. This is a discriminant: a high
score says a protocol's record is the kind that usually ends in a token, which is what makes a
tokenless protocol scoring high early. It is not a promise, not a date, and not investment advice.
The page says so in the masthead, in the column label and in the drawer that opens on any row.

Protocols whose token already trades are carried apart with the market's own numbers, never ranked
beside a protocol that has not launched, and they are the odds model's training data.

## The page

`dashboard/index.html`, `app.css` and `app.js`, 47.5 KB together, no framework and no network: no
`http://` or `https://` in any attribute, CSS rule or import specifier. It renders from `data.js`
written beside it.

- **Ranked board**: sortable by expected value, likeness score, value if it launches, TVL, seven-day
  growth, age or name, through the select or the column headers; filterable by category, chain, text
  and watchlist membership.
- **Detail drawer**: the arithmetic of the expected value, the peer multiple with its sample size and
  whether it is the category's or the snapshot's, the four contributions that moved the score, and
  the farm plan with each step's cost and time.
- **Already trading**: every protocol that records a token, with its own market-cap-to-TVL ratio.
- **The model**: the coefficients as bars, both folds, the calibration table, the peer multiples by
  category, and the limits of what the snapshot can support.

The page is keyboard reachable throughout: rows take focus and open on Enter or Space, the drawer
closes on Escape, and every control is a labelled input or select.

## Layout

```
main.ts                  the entrypoint: snapshot in, board + page data + dossier out
lib/model.ts             the odds model, the value model, the farm plans, validation and the gate checks
dashboard/index.html     the page: board, live set, model tab, drawer
dashboard/app.css        the look: ink ground, mint signal, mono figures
dashboard/app.js         the behaviour: filters, sort, drawer, tabs
screenshots/             real renders of the dashboard (1440x810)
vendor/makefun-board.ts  the kit's dossier builder, unchanged
```

## Check it

```sh
node .kit/token-radar-01-kit/cli/makefun.mjs check --kit .kit/token-radar-01-kit --repo .
```

Passes competition open, snapshot caps, the OSI licence and the entrypoint. Fails
`transcripts_present` until the session bundle is uploaded, and the repository checks (public, owner,
commit pushed, creation date) run at submission.

---

<sub>Entered on [make.fun](https://make.fun?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
