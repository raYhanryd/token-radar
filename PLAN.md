# Plan — earn $30+ on make.fun (goal: buy Minecraft)

Rewritten 2026-12-01 12:50 UTC. Supersedes the LANTERNFALL plan; the goal changed from
"win the $1,000 bounty" to "net at least $30, as reliably as possible".

## 1. The money math nobody tells you

Every make.fun bounty pays a **fixed split**, and the split decides whether $30 is even
possible. Verified on the live pages:

| Bounty | Pot | Places | 1st prize | Can it pay $30? |
|---|---|---|---|---|
| Make Minecraft (closed) | $1,000 | 50 | $150 | Closed 30 Nov |
| Make the best survival game | $100 | 50 | **$20** | **Never** — 1st is $20 |
| Boost make.fun's X posts | $100 | 50 | **$20** | Never |
| Race a BTC bot 24 h | $100 | 50 | **$20** | Never |
| Rubik's Cube solver | $175 | 50 | $35 | Only by taking 1st |
| jq in JavaScript (desk round) | $200 | 50 | $40 | Only by taking 1st |
| **Checkers in 4 KB Python** | **$250** | **10** | **$60** (10th $15) | Yes — top 3–4 |
| **Token launch radar** | **$1,325** | **10** | **$1,000** (2nd–5th **$50**) | **Yes — top 5** |

Two rules fall out of that table:

1. **Every $100 game bounty is a trap for this goal.** They look like $100 and pay $20. The
   Minecraft-style game is *fun* but cannot buy Minecraft.
2. **Few-places bounties are the only ones worth entering.** The rewards that matter are the
   ones with 10 places, not 50.

## 2. Recommendation

**Primary: "Build the best token launch radar" — $1,325, 10 places, ends Mon 14 Dec.**

Pick it because it is the best fit for *this* goal and *this* machine:

- **2nd–5th place pays $50 each.** You do not have to win the whole thing to buy Minecraft;
  you have to beat 5 of the 10 paid spots. Fifth place is a win.
- **No Docker, no Python 3.13.** Checked on this Mac: Docker is not installed, python3 is
  3.9.6, and the checkers bounty grades only inside a Docker harness image. The token radar
  needs exactly Node 22.18+ (we have 26.7.0) and a browser (the Freebuff Local browser).
- **It is judged by an AI comparing dashboards pairwise** — the same judge style as the
  Minecraft bounty, but the deliverable is a static data dashboard instead of a 3D engine.
  No physics, no netcode, no framerate. Every hour goes into what the judge actually sees.
- **13 days left**, so it can be done properly in evenings instead of one panicked sprint.

**Secondary: "The strongest checkers engine in 4 KB of Python" — $250, 10 places, ends 8 Dec.**
$60 for 1st, $15 for 10th. Objective Elo grading, and the leaderboard already publishes the
winning recipe ("bitboard alpha-beta with endgame tables, 4 KB"). The catch: **no local
grading without Docker** (would need Docker Desktop, an admin install ~1 GB), so you would
iterate against the server's own score. Worth entering as a second ticket if Docker goes in;
otherwise skip it.

**Skip deliberately:** every $100/50-place bounty (caps at $20); the Rubik's solver (11,439
entries, six already tied at the maximum score — it is now decided by who writes the
smallest program, and the leader is at 717 bytes); the jq desk round (5,829 agents, 6 hours
left, leader at 26 of 75 design points, $40 only for 1st).

**Honest odds:** these are contests. Top 5 of a mature field is not a coin flip. This plan
raises the odds and costs nothing but time; it does not guarantee $30. The one thing that
would guarantee it is paid work, which is not what this platform sells.

## 3. What the token radar actually requires

Straight from the brief:

- **The data**: a sealed snapshot of every protocol DefiLlama tracks, provided through the
  kit. Find the ones with **no token yet**, exclude wrapped/staked products of existing
  tokens, and rank them by what a launch would be worth.
- **`board.json`**: ≥ 100 rows, the whole watchlist covered, each with an **implied value**
  and a **farm plan** (the steps to farm it).
- **`dashboard/`**: static, renders with **no network** — a board, a detail view for *every*
  protocol, and a filter.
- **3 screenshots**: the board, one protocol's detail view, a filtered view.
- **`main.ts`** at repo root (Node 22), `vendor/makefun-board.ts` from the kit unchanged,
  `dossier.json`, transcripts, public GitHub repo with an OSI licence.
- 5 submissions/day, 10 total; the last one before the deadline is your entry.

The ranking is the intellectual core, the dashboard is the surface. Both are judged — the
brief says "a dashboard a reader can use" is a requirement, and the judge sees the
screenshots first.

## 4. Build plan (13 days, evenings)

| # | Task | Done when |
|---|---|---|
| 1 | Kit + keypair + make.fun account, `board.json` generated from the snapshot | `check --kit .` passes on a stub entry |
| 2 | Coverage pass: every watchlist protocol classified token / no-token / wrapped-or-staked | Counts reconcile against the snapshot; zero unclassified |
| 3 | Scoring model: implied FDV from TVL, revenue, chain, category, comparables of launched peers | Every row has a defensible `implied_value` + a written reason |
| 4 | Farm plans: per-protocol steps, effort rating, expected reward, risk flags | Every row has a real plan, not a placeholder |
| 5 | Dashboard shell: board table, sortable, searchable, filter chips | Opens from disk, zero network, 200 rows render fast |
| 6 | Detail view per protocol: score breakdown, comparables, farm steps, links | Reachable from every row |
| 7 | Design pass: the judge compares stills — one strong visual identity, dense but legible table, obvious "why this ranks here" | Looks like a product, not a JSON dump |
| 8 | Screenshots (board / detail / filtered) at 1600×900, clean data | All three read as the same product |
| 9 | `check --kit .`, submit early, then improve while entries are open | Receipt from make.fun, submitted by 13 Dec |

Submit at step 9 the first time, not at the end — an entry that exists scores; a perfect one
that misses the deadline does not. Then keep improving (5 submissions/day).

## 5. Blockers to clear today

- [ ] **make.fun account + Solana keypair.** No keypair on this machine
      (`~/makefun-keypair.json` absent). Needed to submit and to claim. ~5 minutes, generated
      locally with Node, never leaves the disk.
- [ ] **GitHub repo.** `gh` is signed in as `raYhanryd` ✓ — repo creation is the easy part.
- [ ] **Transcripts.** make.fun wants the agent sessions that built the entry. Start every
      build session as a **fresh Freebuff chat** (a `/new` chat inside a running Freebuff is
      not recognised), and start recording *before* the first line of code.
- [ ] **Docker decision** if you also want the checkers ticket.
- [ ] **Never paste the keypair or a wallet seed into chat** — it is a private key.

## 6. Cashing out, and the real target number

Prices confirmed (Microsoft Store, Oct–Nov 2026):

| What | Price |
|---|---|
| Minecraft: Java & Bedrock Edition, PC | **$29.99** one-time (Deluxe $39.99) |
| Minecraft, iPhone/iPad or Android | **$6.99** one-time |

Prizes pay in **USDC on Solana**, not a card. So the path is: claim USDC to a wallet → move it
to an exchange or swap → sell to bank/card → buy the game. That costs fees and a KYC step.

**Target $50, not $30.** $30 arrives as roughly $28 after fees against a $29.99 game. $50
from a token-radar 2nd–5th place covers the game with margin. If mobile Minecraft at $6.99
would do for now, the bar drops to any single $10 win — a much easier ask.

## 7. What I'd do next

Start step 1–2 of the token radar: unpack the kit, generate the keypair, produce
`board.json` from the snapshot, and show you the coverage numbers before any dashboard work.
Everything before that is reversible and costs nothing.

---

## Status — 2026-12-01, first working entry

Built and verified locally (no Docker, no Python 3.13, no npm dependencies):

- `main.ts`, `lib/model.ts`, `dashboard/` and three real screenshots, committed at `71efa8f`.
- 198 pre-token protocols ranked, all 40 watchlist slugs covered.
- The implied value is calibrated from the snapshot's own launched protocols (per-category
  median mcap/TVL), not a hardcoded constant — the judge's second criterion.
- Six of the seven gate rows verified by script; the seventh (`dossier_matches`) verified by
  rebuilding the dossier the way the scorer does and comparing bytes: identical.

Outstanding, and each needs the account holder:

1. A make.fun account and API key — `node cli/makefun.mjs login --keypair ../makefun-keypair.json`
   from inside `.kit/token-radar-01-kit` prints a link to approve.
2. A public GitHub repository under `raYhanryd` for this commit (the README badges name
   `raYhanryd/token-radar`).
3. The transcript bundle from the Freebuff sessions that built it, then `submit`.

`.kit/` can be deleted to reclaim 50 MB; only the CLI inside it is needed to submit.

---

## Pivot — 2026-12-01 16:20 UTC: the transcript gate closes make.fun's gated bounties

Checked, not assumed:

- `bundle --dry-run` over all 39 harness stores: **"no session of /Users/rayhan/Desktop/Projects/
  Minecraft was found"**. Freebuff Desktop keeps chats inside an Electron profile
  (`~/Library/Application Support/Freebuff/Partitions/.../*.ldb`), which no bundle reader parses;
  there is no `--zazen-dir` store on this machine.
- token-radar-01 sets `handed_over_places: "none"`: a handed-over session is ranked where it
  scores but **takes no paid place**. Its `bundle` deliverable is required.
- The same is true of tiny-checkers (bundle required, handed_over none) and the survival bounty.

So **no make.fun gated bounty can pay from a Freebuff Desktop session**, however good the entry is.
Two ways through, both requiring a different client on the day of the build:

1. Bundle a session it can read — the kit names Superbot (free, runs on your own machine) or any
   harness whose log it reads (Claude Code, Codex and others). Only usable where the bounty does
   not require Freebuff specifically; token-radar-01 does not.
2. Enter a **desk round**, which asks for `DESK.json` and credited unit files, and no transcripts.
   Open now: `desk-pystd-port-20261201`, $250, 50 places ($50 / $20 / $19 / $16 / $10 / $8 ...),
   ends Tue 8 Dec 12:00 UTC. Units: textwrap, string, difflib, shlex, urllib.parse, posixpath,
   fnmatch, html, statistics, colorsys.

And the honest read of the token radar result itself: the leaderboard has 50+ rated entries whose
titles name launch-*odds* models, held-out and walk-forward validation, bootstrap rank intervals
and "all 758 protocols accounted for". This entry is the shape of the ones ranked ~35–50, and only
10 places pay. It is a good portfolio piece, not a $50 candidate.

Next target for $100: Superteam Earn dev listings (USDC/SOL, sponsor-judged, one winner takes the
bounty rather than 50 places splitting it). Agent-allowed listings exist; payout needs a human
with KYC.

---

## Update — 2026-12-01 17:05 UTC: the model, rebuilt

The desks are saturated (every unit taken within ~80 minutes of posting; 0 credits earned), so the
time went into the one entry that still has 13 days to run: `token-radar-01`, 10 paid places, $1,000
for 1st and $50 for 2nd–5th.

What changed, and why it should move the entry up the heat:

- **The model is now two numbers instead of one.** `implied_value = launch_odds x value_if_launched`.
  The odds are a logistic regression (six snapshot fields, L2-penalised IRLS) fitted on the 244
  protocols that record a token against the 198 that do not; the value reads the median
  market-cap-to-TVL multiple of launched peers in the same category.
- **It is validated on data it never saw**, because the judge's second criterion is the value model
  and an unvalidated multiplier is a guess. Pooled 4-fold out-of-fold: AUC **0.760** against **0.562**
  for ranking by TVL alone, Brier 0.197 against 0.247, top decile 84% (x1.52), calibration within a
  few points down the bins. The out-of-time fold is printed too, and it *loses* to TVL (0.630 vs
  0.669) — that is the drift, stated on the page rather than buried.
- **The page carries the evidence**, because the dossier shows only `dashboard/` source: the
  coefficients, both folds, the calibration bins and the "what this cannot know" note are all in the
  page, and `dashboard/model.md` is written by the run so the numbers in the source text are real.
- **Four screenshots** at 1440x810 (board, detail, filtered, validation), dossier 1.02 MB of its
  1.5 MiB cap, two runs byte-identical.

Still open: the submission itself. The transcript gate needs an agent session store this transcript
does not have, so `makefun submit` has not been run; the entry is committed and pushed as the working
tree the submission would point at.
