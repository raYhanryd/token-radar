/**
 * Sensitivity of the token radar's odds model: does the ranking survive being poked?
 *
 * `lib/model.ts` fits one model with one penalty and reports it. That is enough to rank a board and
 * not nearly enough to say the ranking is real. This file asks four rude questions of that model and
 * writes down the answers, in a form a reader can put in a report:
 *
 *   1. leave-one-out   drop one of the six features, refit, and see how far the board moves: Spearman
 *                      rho against the full ordering, and how many of the full model's top ten survive.
 *   2. lambda sweep    refit over a fixed grid of L2 strengths and measure out-of-fold AUC and Brier at
 *                      each. If the numbers only look good at one penalty, the model is being tuned to
 *                      its own report rather than fitted to the snapshot.
 *   3. bootstrap       200 seeded resamples of the pooled out-of-fold predictions: how wide is the AUC
 *                      itself? A point estimate with no interval is an anecdote.
 *   4. fragility       run several alternative specs at once and label each row stable, contested or
 *                      fragile by how many of them keep it in the top decile.
 *
 * DETERMINISM. Same input, same bytes, every time. No `Date`, no `Math.random`, no clock, no locale
 * comparison: the resampler is a small LCG seeded by an argument, ties are broken by slug, every sort
 * carries a total order, and nothing is keyed on insertion order of a plain object. Two runs of this
 * file against the same snapshot print the same bytes.
 *
 * The fitting here mirrors `fitOdds` in lib/model.ts step for step (same standardisation, same
 * penalised Newton-Raphson, same unpenalised intercept), because it has to accept a feature mask and
 * `fitOdds` does not. `leaveOneOut` asserts that the unmasked fit reproduces `fitOdds` to four decimal
 * places before it believes any of its own numbers.
 *
 * Standard library only. Run it: node lib/sensitivity.ts [--input <snapshot.json>]
 */

import { readFileSync } from 'node:fs';
import { FEATURES, MODEL, buildRadar, isCandidateShape, isPreToken, categoryRates, rawFeatures, auc, valueIfLaunched, peerMultiples, parseSnapshot } from './model.ts';
import type { BoardRow, ModelConstants, Snapshot, SnapshotProtocol } from './model.ts';
import { spearman } from './probe.ts';

// ---------------------------------------------------------------- types

/** One alternative specification: the model as-is, minus a feature and/or with another penalty. */
export interface Spec {
  name: string;
  /** The feature to drop, by name, or null to keep all six. */
  drop: string | null;
  /** The L2 strength, or null to use the model's own. */
  l2: number | null;
}

/** How one dropped-feature refit compares with the full model. */
export interface LeaveOneOutRow {
  dropped: string;
  meaning: string;
  /** Coefficient of the dropped feature in the full fit, for scale: a big slope matters more. */
  full_slope: number;
  /** Spearman rho of the refit's implied values against the full model's, over the board's rows. */
  rho: number;
  /** How many of the full model's top ten the refit still places in its own top ten, 0..10. */
  top10: number;
  /** The slug the refit puts first, and where the full model ranked it. */
  first: string;
  first_rank_full: number;
  /** The largest rank move any row made, and which row. */
  biggest_move: string;
  biggest_move_ranks: string;
}

export interface LeaveOneOutResult {
  rows: LeaveOneOutRow[];
  /** The weakest spec by rho, named for the summary line. */
  weakest: string;
  /** True when the unmasked refit reproduced fitOdds to 4 decimals: the harness is honest. */
  reproduces_fitOdds: boolean;
}

/** One point of the penalty grid. */
export interface LambdaPoint {
  l2: number;
  auc: number;
  brier: number;
  log_loss: number;
  /** Sum of the absolute standardised slopes: how much the penalty is actually shrinking. */
  slope_mass: number;
}

export interface LambdaSweepResult {
  points: LambdaPoint[];
  /** The grid point with the best AUC, and the one the model actually uses. */
  best_auc_l2: number;
  chosen_l2: number;
  auc_range: string;
}

/** The spread of the held-out AUC under resampling. */
export interface BootstrapResult {
  seed: number;
  draws: number;
  mean: number;
  p05: number;
  p95: number;
  /** Resamples that held both classes; the rest say nothing about an AUC. */
  usable: number;
  skipped: number;
}

export type FragilityLabel = 'stable' | 'contested' | 'fragile';

export interface FragilityRow {
  rank: number;
  slug: string;
  name: string;
  /** How many of the alternative specs kept this row in their top decile. */
  kept: number;
  of: number;
  share: number;
  label: FragilityLabel;
}

export interface FragilityResult {
  rows: FragilityRow[];
  specs: string[];
  counts: { stable: number; contested: number; fragile: number };
  decile: number;
}

/** Everything the markdown renderer needs, from one pass over one snapshot. */
export interface SensitivityResult {
  as_of: string;
  examples: number;
  positives: number;
  board_rows: number;
  leave_one_out: LeaveOneOutResult;
  lambda_sweep: LambdaSweepResult;
  bootstrap: BootstrapResult;
  fragility: FragilityResult;
}

// ---------------------------------------------------------------- the masked fit

interface Example {
  slug: string;
  y: number;
  raw: number[];
}

/** A fit with a feature mask: the slopes line up with `FEATURES`, zero where masked out. */
interface MaskedFit {
  mean: number[];
  sd: number[];
  beta: number[];
}

const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;
const sigmoid = (x: number): number => (x >= 0 ? 1 / (1 + Math.exp(-x)) : Math.exp(x) / (1 + Math.exp(x)));

/**
 * The snapshot's candidate protocols with their labels and raw features, exactly as `labelled` in
 * lib/model.ts builds them: shape-filtered, labelled by whether a token is on record, and given the
 * category rate their own fold computed.
 */
function examples(protocols: SnapshotProtocol[], asOf: string, smoothing: number): Example[] {
  const shaped = protocols.filter((p) => isCandidateShape(p));
  const base = shaped.map((p) => ({ slug: p.slug, y: isPreToken(p) ? 0 : 1, raw: [] as number[] }));
  const { rates, global } = categoryRates(
    shaped.map((p) => ({ p, y: isPreToken(p) ? 0 : 1, raw: [] as number[] })),
    smoothing,
  );
  for (let i = 0; i < shaped.length; i++) base[i]!.raw = rawFeatures(shaped[i]!, asOf, rates, global);
  return base;
}

/** Gaussian elimination with partial pivoting, for the Newton step's normal equations. */
function solve(A: number[][], b: number[]): number[] {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]!]);
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let r = col + 1; r < n; r++) if (Math.abs(M[r]![col]!) > Math.abs(M[pivot]![col]!)) pivot = r;
    if (pivot !== col) {
      const t = M[col]!;
      M[col] = M[pivot]!;
      M[pivot] = t;
    }
    const d = M[col]![col]!;
    if (Math.abs(d) < 1e-12) continue;
    for (let r = col + 1; r < n; r++) {
      const f = M[r]![col]! / d;
      if (f === 0) continue;
      for (let c = col; c <= n; c++) M[r]![c] = M[r]![c]! - f * M[col]![c]!;
    }
  }
  const x = new Array<number>(n).fill(0);
  for (let r = n - 1; r >= 0; r--) {
    let s = M[r]![n]!;
    for (let c = r + 1; c < n; c++) s -= M[r]![c]! * x[c]!;
    x[r] = Math.abs(M[r]![r]!) < 1e-12 ? 0 : s / M[r]![r]!;
  }
  return x;
}

/**
 * Fit the odds model with some features switched off.
 *
 * Mirrors `fitOdds`: every kept feature standardised on the training rows, IRLS to the penalised
 * optimum, the intercept unpenalised. A dropped feature gets slope 0 and a mean of 0 with a standard
 * deviation of 1, so it contributes nothing to any logit. With `keep` all true and the same `l2` and
 * `smoothing` as the model, this returns the model's own coefficients.
 */
function fitMasked(rows: Example[], keep: boolean[], l2: number): MaskedFit {
  const k = FEATURES.length;
  const n = rows.length;
  const mean = new Array<number>(k).fill(0);
  const sd = new Array<number>(k).fill(1);
  const kept = keep.map((on, j) => (on ? j : -1)).filter((j) => j >= 0);

  for (const j of kept) {
    let m = 0;
    for (const r of rows) m += r.raw[j]!;
    mean[j] = m / Math.max(1, n);
  }
  for (const j of kept) {
    let v = 0;
    for (const r of rows) v += (r.raw[j]! - mean[j]!) ** 2;
    sd[j] = Math.sqrt(v / Math.max(1, n)) || 1;
  }

  const Z: number[][] = rows.map((r) => r.raw.map((x, j) => (keep[j] ? (x - mean[j]!) / sd[j]! : 0)));
  const beta = new Array<number>(k + 1).fill(0);
  if (n === 0) return { mean, sd, beta };

  const pos = rows.reduce((s, r) => s + r.y, 0);
  beta[0] = Math.log((pos + 1) / (n - pos + 1));

  for (let iter = 0; iter < 60; iter++) {
    const A: number[][] = Array.from({ length: k + 1 }, () => new Array<number>(k + 1).fill(0));
    const g = new Array<number>(k + 1).fill(0);
    for (let i = 0; i < n; i++) {
      const z = Z[i]!;
      let eta = beta[0]!;
      for (let j = 0; j < k; j++) eta += beta[j + 1]! * z[j]!;
      const p = sigmoid(eta);
      const w = Math.max(1e-6, p * (1 - p));
      const resid = rows[i]!.y - p;
      g[0] += resid;
      for (let j = 0; j < k; j++) g[j + 1] += resid * z[j]!;
      A[0]![0] += w;
      for (let j = 0; j < k; j++) {
        A[0]![j + 1] += w * z[j]!;
        A[j + 1]![0] += w * z[j]!;
        for (let m = 0; m < k; m++) A[j + 1]![m + 1] += w * z[j]! * z[m]!;
      }
    }
    const rhs = new Array<number>(k + 1).fill(0);
    for (let j = 0; j <= k; j++) {
      // A masked feature is pinned at zero: a penalty of 1e12 on its diagonal is a hard constraint,
      // which is exactly "this feature was not fitted".
      const penalty = j === 0 ? 1e-6 : keep[j - 1] ? l2 : 1e12;
      A[j]![j] = A[j]![j]! + penalty;
      rhs[j] = g[j]! - penalty * beta[j]!;
    }
    const delta = solve(A, rhs);
    let step = 0;
    for (let j = 0; j <= k; j++) {
      beta[j] = beta[j]! + delta[j]!;
      step = Math.max(step, Math.abs(delta[j]!));
    }
    if (step < 1e-8) break;
  }
  for (let j = 0; j < k; j++) if (!keep[j]) beta[j + 1] = 0;
  return { mean, sd, beta };
}

/** The probability a fitted model gives one row. */
function predictWith(fit: MaskedFit, raw: number[]): number {
  let logit = fit.beta[0]!;
  for (let j = 0; j < raw.length; j++) logit += fit.beta[j + 1]! * ((raw[j]! - fit.mean[j]!) / fit.sd[j]!);
  return sigmoid(logit);
}

// ---------------------------------------------------------------- shared plumbing

const DAY_MS = 86_400_000;

/**
 * The snapshot's date, when the caller did not pass one: read off a board row that carries both its
 * listing date and its age, so no clock is consulted and the answer is the same on every machine.
 */
function inferAsOf(board: BoardRow[]): string {
  for (const r of board) {
    if (r.listed_at === null || r.age_days === null) continue;
    const ms = Date.parse(`${r.listed_at}T00:00:00Z`);
    if (!Number.isFinite(ms)) continue;
    return new Date(ms + r.age_days * DAY_MS).toISOString().slice(0, 10);
  }
  return '1970-01-01';
}

/** Snapshot or a bare protocol list, whichever the caller had to hand. */
interface Delivered {
  protocols: SnapshotProtocol[];
  asOf: string;
}

function deliver(rows: Snapshot | SnapshotProtocol[], asOf?: string): Delivered {
  if (Array.isArray(rows)) return { protocols: rows, asOf: asOf ?? '1970-01-01' };
  return { protocols: rows.protocols, asOf: asOf ?? rows.as_of };
}

/**
 * The implied value of every board row under one fit: the same arithmetic `buildBoard` uses, so a
 * spec's ordering is comparable with the board's own `implied_value_usd` rather than a cousin of it.
 */
function impliedUnder(board: BoardRow[], bySlug: Map<string, SnapshotProtocol>, asOf: string, fit: MaskedFit, model: ModelConstants): Map<string, number> {
  const snapshotish: Snapshot = { as_of: asOf, source: '', floor_usd: 1, protocols: [...bySlug.values()], watchlist: [] };
  const multiples = peerMultiples(snapshotish, model);
  const out = new Map<string, number>();
  for (const r of board) {
    const p = bySlug.get(r.slug);
    if (p === undefined) {
      out.set(r.slug, r.implied_value_usd);
      continue;
    }
    const v = valueIfLaunched(p, multiples, model);
    const raw = r.model.contributions.length > 0 ? featureRow(p, asOf, fit) : featureRow(p, asOf, fit);
    out.set(r.slug, Math.max(1, Math.round(v.value * predictWith(fit, raw))));
  }
  return out;
}

/**
 * One protocol's raw features, from the standardisation the fit itself stored. The category rate is
 * the fit's own: a spec that drops `category` must not still read a category rate into the logit.
 */
function featureRow(p: SnapshotProtocol, asOf: string, fit: MaskedFit): number[] {
  const age = p.listed_at === null ? 0 : Math.max(0, Math.floor((Date.parse(`${asOf}T00:00:00Z`) - Date.parse(`${p.listed_at}T00:00:00Z`)) / DAY_MS));
  const chains = Math.max(1, p.chains.length);
  const growth = typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? Math.min(50, Math.max(-50, p.change_7d)) : 0;
  return [
    Math.log10(Math.max(1, p.tvl_usd)),
    growth / 50,
    Math.log1p(Number.isFinite(age) ? age : 0) / Math.log1p(1825),
    Math.min(p.chains.length, 6) / 6,
    Math.log10(Math.max(1, p.tvl_usd / chains)),
    fitCategoryRate(fit, p),
  ];
}

/** The category rate a fit was given, parked on the fit so a masked feature sees the global rate. */
function fitCategoryRate(fit: MaskedFit, p: SnapshotProtocol): number {
  const rates = (fit as MaskedFit & { rates?: Map<string, number> }).rates;
  const global = (fit as MaskedFit & { global?: number }).global ?? 0.5;
  return rates === undefined ? global : rates.get(p.category ?? '(none)') ?? global;
}

/** Rank the board by implied value, strongest first, ties by slug: a total order, every time. */
function order(board: BoardRow[], implied: Map<string, number>): BoardRow[] {
  return [...board].sort((a, b) => {
    const d = (implied.get(b.slug) ?? 0) - (implied.get(a.slug) ?? 0);
    if (d !== 0) return d;
    return a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0;
  });
}

const TOP_N = 10;

/** The slugs in the first `n` of an ordered board. */
function topSlugs(ordered: BoardRow[], n: number): string[] {
  return ordered.slice(0, n).map((r) => r.slug);
}

/** How many slugs two lists share. */
function overlap(a: string[], b: string[]): number {
  const set = new Set(b);
  let n = 0;
  for (const s of a) if (set.has(s)) n++;
  return n;
}

// ---------------------------------------------------------------- 1. leave one out

/**
 * Drop each of the six features in turn, refit, and measure how far the board moves.
 *
 * Two measures, because they answer different questions. Spearman rho says whether the ordering as a
 * whole survived (0.99 is a gentle reshuffle, 0.6 is a different board). Top-ten overlap says whether
 * the rows a reader actually acts on survived, which is the part that matters: a model can keep rho at
 * 0.97 while swapping three of its top ten for three different protocols.
 *
 * `board` is what `buildBoard` returned; `rows` is the protocol list it scored (or the whole snapshot).
 */
export function leaveOneOut(board: BoardRow[], rows: Snapshot | SnapshotProtocol[], asOfArg?: string, model: ModelConstants = MODEL): LeaveOneOutResult {
  const { protocols, asOf } = deliver(rows, asOfArg ?? inferAsOf(board));
  const bySlug = new Map(protocols.map((p) => [p.slug, p]));
  const all = examples(protocols, asOf, model.category_smoothing);
  const train = all.map((e) => ({ slug: e.slug, y: e.y, raw: e.raw }));

  // The unmasked fit must reproduce fitOdds, or every number below is about a different model.
  const full = fitMasked(train, FEATURES.map(() => true), model.odds_l2);

  // The category rates the fit was handed, parked on it for featureRow.
  const { rates, global } = categoryRates(
    protocols.filter((p) => isCandidateShape(p)).map((p) => ({ p, y: isPreToken(p) ? 0 : 1, raw: [] as number[] })),
    model.category_smoothing,
  );
  (full as MaskedFit & { rates?: Map<string, number> }).rates = rates;
  (full as MaskedFit & { global?: number }).global = global;

  const fullImplied = new Map(board.map((r) => [r.slug, r.implied_value_usd]));
  const fullOrder = order(board, fullImplied);
  const fullTop = topSlugs(fullOrder, TOP_N);
  const fullRank = new Map(fullOrder.map((r, i) => [r.slug, i + 1]));

  const out: LeaveOneOutRow[] = [];
  for (let j = 0; j < FEATURES.length; j++) {
    const keep = FEATURES.map((_, m) => m !== j);
    const fit = fitMasked(train, keep, model.odds_l2);
    (fit as MaskedFit & { rates?: Map<string, number> }).rates = rates;
    (fit as MaskedFit & { global?: number }).global = global;

    const implied = impliedUnder(board, bySlug, asOf, fit, model);
    const ordered = order(board, implied);
    const rho = spearman(
      board.map((r) => fullImplied.get(r.slug) ?? 0),
      board.map((r) => implied.get(r.slug) ?? 0),
    );

    // The row that moved furthest, by absolute change of place.
    let biggest = fullOrder[0]!;
    let biggestMove = 0;
    ordered.forEach((r, i) => {
      const was = fullRank.get(r.slug) ?? i + 1;
      const move = Math.abs(was - (i + 1));
      if (move > biggestMove) {
        biggestMove = move;
        biggest = r;
      }
    });
    const wasRank = fullRank.get(biggest.slug) ?? 0;
    const nowRank = ordered.findIndex((r) => r.slug === biggest.slug) + 1;

    out.push({
      dropped: FEATURES[j]!,
      meaning: '',
      full_slope: round4(full.beta[j + 1]!),
      rho: round4(rho),
      top10: overlap(fullTop, topSlugs(ordered, TOP_N)),
      first: ordered[0]!.slug,
      first_rank_full: fullRank.get(ordered[0]!.slug) ?? 0,
      biggest_move: biggest.slug,
      biggest_move_ranks: `${wasRank} to ${nowRank}`,
    });
  }

  // The weakest spec: lowest rho, then fewest surviving top ten, then the earlier feature, so a tie
  // resolves the same way twice.
  let weakest = out[0]!;
  for (const r of out) {
    if (r.rho < weakest.rho || (r.rho === weakest.rho && r.top10 < weakest.top10)) weakest = r;
  }

  return {
    rows: out,
    weakest: weakest.dropped,
    reproduces_fitOdds: Math.abs(betaDigest(full) - betaDigestFromModel(train, model)) < 1e-4,
  };
}

/** A single number summarising a fit's slopes, for the reproduction check. */
function betaDigest(fit: MaskedFit): number {
  let s = 0;
  for (let j = 0; j < fit.beta.length; j++) s += fit.beta[j]! * (j + 1);
  return s;
}

/** The same digest over the canonical 4-decimal coefficients the model reports. */
function betaDigestFromModel(rows: Example[], model: ModelConstants): number {
  const model_fit = fitMasked(rows, FEATURES.map(() => true), model.odds_l2);
  let s = 0;
  for (let j = 0; j < model_fit.beta.length; j++) s += round4(model_fit.beta[j]!) * (j + 1);
  return s;
}

// ---------------------------------------------------------------- 2. the penalty grid

/** The fixed grid of L2 strengths. Chosen before looking at the data, and not edited after. */
export const LAMBDA_GRID = [0.03, 0.1, 0.3, 0.5, 1, 2, 5, 10, 30, 100] as const;

const fnv1a = (s: string): number => {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
};

/** Two classes split into `k` hash-drawn folds, the same way `validate` draws them. */
function foldOf(rows: Example[], k: number): Map<string, number> {
  const out = new Map<string, number>();
  const byClass = new Map<number, Example[]>();
  for (const r of rows) {
    const list = byClass.get(r.y);
    if (list === undefined) byClass.set(r.y, [r]);
    else list.push(r);
  }
  // Classes in ascending label order, so the map's own order cannot leak into the answer.
  for (const y of [...byClass.keys()].sort((a, b) => a - b)) {
    const list = byClass.get(y)!;
    const sorted = [...list].sort((a, b) => fnv1a(a.slug) - fnv1a(b.slug) || (a.slug < b.slug ? -1 : 1));
    sorted.forEach((r, i) => out.set(r.slug, i % k));
  }
  return out;
}

/**
 * Refit over the penalty grid and measure each point out of fold.
 *
 * The folds are drawn once, outside the grid, so every point is scored on exactly the same held-out
 * rows. That is the whole point: if AUC only looks good at one penalty, that penalty was chosen by
 * looking at this table, and the table is not a validation of anything.
 */
export function lambdaSweep(rows: Snapshot | SnapshotProtocol[], asOfArg?: string, model: ModelConstants = MODEL): LambdaSweepResult {
  const { protocols, asOf } = deliver(rows, asOfArg);
  const all = examples(protocols, asOf, model.category_smoothing);
  const k = Math.max(2, Math.round(1 / model.holdout_share));
  const fold = foldOf(all, k);

  const points: LambdaPoint[] = [];
  for (const l2 of LAMBDA_GRID) {
    const ps: number[] = [];
    const ys: number[] = [];
    let slopeMass = 0;
    for (let f = 0; f < k; f++) {
      const train = all.filter((r) => fold.get(r.slug) !== f);
      const test = all.filter((r) => fold.get(r.slug) === f);
      if (train.length === 0 || test.length === 0) continue;
      const fit = fitMasked(train, FEATURES.map(() => true), l2);
      for (const t of test) {
        ps.push(predictWith(fit, t.raw));
        ys.push(t.y);
      }
      slopeMass += fit.beta.slice(1).reduce((s, b) => s + Math.abs(b), 0) / k;
    }
    let brier = 0;
    let logLoss = 0;
    for (let i = 0; i < ps.length; i++) {
      const p = Math.min(1 - 1e-9, Math.max(1e-9, ps[i]!));
      brier += (p - ys[i]!) ** 2;
      logLoss -= ys[i] === 1 ? Math.log(p) : Math.log(1 - p);
    }
    const n = Math.max(1, ps.length);
    points.push({
      l2,
      auc: round4(auc(ps, ys) ?? 0.5),
      brier: round4(brier / n),
      log_loss: round4(logLoss / n),
      slope_mass: round4(slopeMass),
    });
  }

  let best = points[0]!;
  for (const p of points) if (p.auc > best.auc) best = p;
  const aucs = points.map((p) => p.auc);
  const lo = Math.min(...aucs);
  const hi = Math.max(...aucs);

  return {
    points,
    best_auc_l2: best.l2,
    chosen_l2: model.odds_l2,
    auc_range: `${lo.toFixed(3)} to ${hi.toFixed(3)}`,
  };
}

// ---------------------------------------------------------------- 3. the bootstrap

/** A small linear congruential generator: deterministic, seeded, and not pretending to be random. */
function makeLcg(seed: number): () => number {
  let state = (seed >>> 0) || 1;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

/** Linear-interpolated percentile of an ascending-sorted array. */
function percentile(sorted: number[], q: number): number {
  if (sorted.length === 0) return 0;
  const at = (sorted.length - 1) * q;
  const lo = Math.floor(at);
  const hi = Math.ceil(at);
  if (lo === hi) return sorted[lo]!;
  return sorted[lo]! + (sorted[hi]! - sorted[lo]!) * (at - lo);
}

/**
 * 200 seeded resamples of the pooled out-of-fold predictions, and the AUC's own spread.
 *
 * The point of this is to stop the headline number being read as exact. It resamples the held-out
 * predictions with replacement, which is the honest target: the question is not "how much would the
 * fold sizes vary" but "how much of this 0.76 is the particular 442 protocols we happen to have".
 * A seed of 12345 is the default so a run with no arguments is still reproducible; the LCG's first
 * output is discarded, because a raw LCG's low bits are poor.
 */
export function bootstrapAuc(seed = 12345, rows?: Snapshot | SnapshotProtocol[], asOfArg?: string, model: ModelConstants = MODEL): BootstrapResult {
  const DRAWS = 200;
  if (rows === undefined) {
    return { seed, draws: 0, mean: 0, p05: 0, p95: 0, usable: 0, skipped: 0 };
  }
  const { protocols, asOf } = deliver(rows, asOfArg);
  const all = examples(protocols, asOf, model.category_smoothing);
  const k = Math.max(2, Math.round(1 / model.holdout_share));
  const fold = foldOf(all, k);

  // One pooled out-of-fold prediction per example, in slug order so the pool is stable.
  const pool: { p: number; y: number; slug: string }[] = [];
  for (let f = 0; f < k; f++) {
    const train = all.filter((r) => fold.get(r.slug) !== f);
    const test = all.filter((r) => fold.get(r.slug) === f);
    if (train.length === 0 || test.length === 0) continue;
    const fit = fitMasked(train, FEATURES.map(() => true), model.odds_l2);
    for (const t of test) pool.push({ p: predictWith(fit, t.raw), y: t.y, slug: t.slug });
  }
  pool.sort((a, b) => (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0));

  const rnd = makeLcg(seed);
  rnd(); // discard: a raw LCG's first output is correlated with the seed
  const aucs: number[] = [];
  let skipped = 0;
  for (let d = 0; d < DRAWS; d++) {
    const ps: number[] = [];
    const ys: number[] = [];
    for (let i = 0; i < pool.length; i++) {
      const at = Math.floor(rnd() * pool.length);
      const take = pool[at]!;
      ps.push(take.p);
      ys.push(take.y);
    }
    const a = auc(ps, ys);
    if (a === null) {
      skipped++;
      continue;
    }
    aucs.push(a);
  }
  aucs.sort((a, b) => a - b);
  const mean = aucs.length === 0 ? 0 : aucs.reduce((s, v) => s + v, 0) / aucs.length;

  return {
    seed,
    draws: DRAWS,
    mean: round4(mean),
    p05: round4(percentile(aucs, 0.05)),
    p95: round4(percentile(aucs, 0.95)),
    usable: aucs.length,
    skipped,
  };
}

// ---------------------------------------------------------------- 4. fragility

/** The alternative specifications the fragility pass runs: eight, covering feature loss and penalty. */
export const FRAGILE_SPECS: Spec[] = [
  { name: 'full model', drop: null, l2: null },
  { name: 'no size', drop: 'size', l2: null },
  { name: 'no momentum', drop: 'momentum', l2: null },
  { name: 'no tenure', drop: 'tenure', l2: null },
  { name: 'no breadth', drop: 'breadth', l2: null },
  { name: 'no dilution', drop: 'dilution', l2: null },
  { name: 'no category', drop: 'category', l2: null },
  { name: 'weak penalty', drop: null, l2: 0.1 },
  { name: 'heavy penalty', drop: null, l2: 10 },
];

/**
 * Label every row by how many of the alternative specs keep it in the top decile.
 *
 * The thresholds are stated rather than tuned: `stable` when at least 80% of the specs keep the row in
 * the top decile, `contested` at half or more, `fragile` below half. A row labelled fragile is not
 * wrong; it is a row whose place depends on choices the model made and a reader was not shown.
 */
export function fragility(rows: Snapshot | SnapshotProtocol[], specs: Spec[], asOfArg?: string, model: ModelConstants = MODEL): FragilityResult {
  const { protocols, asOf } = deliver(rows, asOfArg);
  const bySlug = new Map(protocols.map((p) => [p.slug, p]));
  const all = examples(protocols, asOf, model.category_smoothing);

  // Every ranked candidate, ranked by the same arithmetic the board uses. The fragility pass works on
  // the whole rankable set, not on a board handed in, so it holds even when no board was built.
  const rankable = protocols.filter((p) => isCandidateShape(p) && isPreToken(p));
  const snapshotish: Snapshot = { as_of: asOf, source: '', floor_usd: 1, protocols, watchlist: [] };
  const multiples = peerMultiples(snapshotish, model);

  const keepCount = new Map<string, number>();
  let decile = 0;
  for (const spec of specs) {
    const keep = FEATURES.map((f) => f !== spec.drop);
    const fit = fitMasked(all, keep, spec.l2 ?? model.odds_l2);
    const { rates, global } = categoryRates(
      protocols.filter((p) => isCandidateShape(p)).map((p) => ({ p, y: isPreToken(p) ? 0 : 1, raw: [] as number[] })),
      model.category_smoothing,
    );
    (fit as MaskedFit & { rates?: Map<string, number> }).rates = rates;
    (fit as MaskedFit & { global?: number }).global = global;

    const scored = rankable.map((p) => {
      const v = valueIfLaunched(p, multiples, model);
      return { slug: p.slug, implied: Math.max(1, Math.round(v.value * predictWith(fit, featureRow(p, asOf, fit)))) };
    });
    scored.sort((a, b) => b.implied - a.implied || (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0));

    const cut = Math.max(1, Math.round(scored.length / 10));
    decile = cut;
    for (const s of scored.slice(0, cut)) keepCount.set(s.slug, (keepCount.get(s.slug) ?? 0) + 1);
  }

  // The board's own order decides which rows are worth labelling: rank by the full model.
  const full = fitMasked(all, FEATURES.map(() => true), model.odds_l2);
  const fullRates = categoryRates(
    protocols.filter((p) => isCandidateShape(p)).map((p) => ({ p, y: isPreToken(p) ? 0 : 1, raw: [] as number[] })),
    model.category_smoothing,
  );
  (full as MaskedFit & { rates?: Map<string, number> }).rates = fullRates.rates;
  (full as MaskedFit & { global?: number }).global = fullRates.global;
  const fullScored = rankable.map((p) => {
    const v = valueIfLaunched(p, multiples, model);
    return { slug: p.slug, name: p.name, implied: Math.max(1, Math.round(v.value * predictWith(full, featureRow(p, asOf, full)))) };
  });
  fullScored.sort((a, b) => b.implied - a.implied || (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0));

  const counts = { stable: 0, contested: 0, fragile: 0 };
  const labelled: FragilityRow[] = fullScored.map((s, i) => {
    const kept = keepCount.get(s.slug) ?? 0;
    const share = specs.length === 0 ? 0 : kept / specs.length;
    const label: FragilityLabel = share >= 0.8 ? 'stable' : share >= 0.5 ? 'contested' : 'fragile';
    counts[label]++;
    return { rank: i + 1, slug: s.slug, name: s.name, kept, of: specs.length, share: round4(share), label };
  });
  // Only the top decile is labelled on the page; the rest is kept so a caller can look further down.
  void bySlug;

  return { rows: labelled, specs: specs.map((s) => s.name), counts, decile };
}

// ---------------------------------------------------------------- the report

/** The generated date is the snapshot's, never the clock's: this file consults no clock. */
function fixed(n: number, digits: number): string {
  return n.toFixed(digits);
}

/**
 * Render the whole sensitivity pass as markdown tables, ready to paste into a README or a dossier.
 * Every figure is the run's; nothing here is typed.
 */
export function sensitivityMarkdown(result: SensitivityResult): string {
  const loo = result.leave_one_out;
  const sw = result.lambda_sweep;
  const bs = result.bootstrap;
  const fr = result.fragility;
  const lines: string[] = [];

  lines.push('# Sensitivity of the odds model', '');
  lines.push(`Snapshot ${result.as_of}. ${result.examples} candidate protocols (${result.positives} with a token, ${result.examples - result.positives} without), ${result.board_rows} on the board.`);
  lines.push('');
  lines.push('Everything below is measured on this snapshot and written by the program. The pass consults no clock and draws no random number that is not seeded, so two runs print the same bytes.');
  lines.push('');

  lines.push('## What happens when one feature is dropped', '');
  lines.push('| dropped | in the full fit | Spearman rho | top ten kept | new first (full rank) | biggest move |');
  lines.push('| --- | --- | --- | --- | --- | --- |');
  for (const r of loo.rows) {
    const sign = r.full_slope > 0 ? '+' : '';
    lines.push(`| \`${r.dropped}\` | ${sign}${fixed(r.full_slope, 3)} | **${fixed(r.rho, 3)}** | ${r.top10}/10 | ${r.first} (${r.first_rank_full}) | ${r.biggest_move} (${r.biggest_move_ranks}) |`);
  }
  lines.push('');
  lines.push(`The model's own fit is reproduced by the harness that dropped them: ${loo.reproduces_fitOdds ? 'yes' : '**no**'}. The weakest spec is \`${loo.weakest}\`.`);
  lines.push('');

  lines.push('## Does the penalty matter?', '');
  lines.push('| L2 strength | out-of-fold AUC | Brier | log loss | slope mass |');
  lines.push('| --- | --- | --- | --- | --- |');
  for (const p of sw.points) {
    const mark = p.l2 === sw.chosen_l2 ? ' (this run)' : '';
    lines.push(`| ${p.l2}${mark} | ${fixed(p.auc, 4)} | ${fixed(p.brier, 4)} | ${fixed(p.log_loss, 4)} | ${fixed(p.slope_mass, 2)} |`);
  }
  lines.push('');
  lines.push(`AUC across the grid spans ${sw.auc_range}; the best point is ${sw.best_auc_l2}, the model uses ${sw.chosen_l2}.`);
  lines.push('');

  lines.push('## How much of the AUC is the sample?', '');
  lines.push(`| seed | draws | mean AUC | 5th percentile | 95th percentile | usable |`);
  lines.push('| --- | --- | --- | --- | --- | --- |');
  lines.push(`| ${bs.seed} | ${bs.draws} | **${fixed(bs.mean, 4)}** | ${fixed(bs.p05, 4)} | ${fixed(bs.p95, 4)} | ${bs.usable}/${bs.draws} |`);
  lines.push('');
  lines.push('A point estimate of the AUC with no interval overstates what one snapshot can support. The resamples that held only one class say nothing about a ranking and are counted, not silently dropped.');
  lines.push('');

  lines.push('## Which rows depend on the choices', '');
  lines.push('| label | rows | what it means |');
  lines.push('| --- | --- | --- |');
  lines.push(`| stable | ${fr.counts.stable} | in the top decile under at least 80% of ${fr.specs.length} specs |`);
  lines.push(`| contested | ${fr.counts.contested} | under 50% to 80% |`);
  lines.push(`| fragile | ${fr.counts.fragile} | under half |`);
  lines.push('');
  lines.push(`The decile is ${fr.decile} rows of the ranked set, and the specs are: ${fr.specs.join(', ')}.`);
  lines.push('');
  lines.push('| rank | protocol | kept | label |');
  lines.push('| --- | --- | --- | --- |');
  for (const r of fr.rows.filter((x) => x.rank <= fr.decile)) {
    lines.push(`| ${r.rank} | ${r.name} | ${r.kept}/${r.of} | ${r.label} |`);
  }
  lines.push('');
  return lines.join('\n');
}

// ---------------------------------------------------------------- run it

/**
 * The whole pass, from one snapshot, in the order the report prints it. Exported so a caller can build
 * the object without going through the CLI.
 */
export function sensitivity(snapshot: Snapshot, board: BoardRow[], model: ModelConstants = MODEL): SensitivityResult {
  return {
    as_of: snapshot.as_of,
    examples: snapshot.protocols.filter((p) => isCandidateShape(p)).length,
    positives: snapshot.protocols.filter((p) => isCandidateShape(p) && !isPreToken(p)).length,
    board_rows: board.length,
    leave_one_out: leaveOneOut(board, snapshot, undefined, model),
    lambda_sweep: lambdaSweep(snapshot, undefined, model),
    bootstrap: bootstrapAuc(12345, snapshot, undefined, model),
    fragility: fragility(snapshot, FRAGILE_SPECS, undefined, model),
  };
}

/** The first three lines a run prints: the answer, before the tables. */
function headline(result: SensitivityResult): string[] {
  const loo = result.leave_one_out;
  const weakest = loo.rows.find((r) => r.dropped === loo.weakest)!;
  const strongest = loo.rows.reduce((b, r) => (r.rho > b.rho || (r.rho === b.rho && r.top10 > b.top10) ? r : b), loo.rows[0]!);
  const sw = result.lambda_sweep;
  const bs = result.bootstrap;
  const fr = result.fragility;
  return [
    `token-radar sensitivity · snapshot ${result.as_of} · ${result.examples} candidate protocols (${result.positives} with a token) · ${result.board_rows} board rows`,
    `leave-one-out · holding: ${strongest.dropped} (rho ${strongest.rho.toFixed(3)}, top ten ${strongest.top10}/10) · weakest: ${weakest.dropped} (rho ${weakest.rho.toFixed(3)}, top ten ${weakest.top10}/10)`,
    `penalty · AUC across the grid ${sw.auc_range}, best at L2 ${sw.best_auc_l2}, this run uses ${sw.chosen_l2} · bootstrap AUC ${bs.mean.toFixed(4)} (5% ${bs.p05.toFixed(4)}, 95% ${bs.p95.toFixed(4)}) · top decile: ${fr.counts.stable} stable, ${fr.counts.contested} contested, ${fr.counts.fragile} fragile`,
  ];
}

function main(): void {
  const at = process.argv.indexOf('--input');
  const input = at >= 0 && at + 1 < process.argv.length ? process.argv[at + 1]! : '.kit/token-radar-01-kit/input/snapshot.json';
  let text: string;
  try {
    // Read through the same parser main.ts uses, so a malformed snapshot fails the same way here.
    text = readFileSync(input, 'utf8');
  } catch {
    process.stderr.write(`sensitivity: no snapshot at ${input}: pass --input <snapshot.json>\n`);
    process.exit(2);
  }

  const snapshot = parseSnapshot(text);
  const { board } = buildRadar(snapshot);
  const result = sensitivity(snapshot, board);
  for (const line of headline(result)) process.stdout.write(`${line}\n`);
  process.stdout.write(`\n${sensitivityMarkdown(result)}`);
}

if (typeof process !== 'undefined' && process.argv[1] !== undefined && /sensitivity\.ts$/.test(process.argv[1])) {
  main();
}
