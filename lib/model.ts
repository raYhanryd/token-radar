// The token radar's model: one sealed snapshot of the protocol universe in, one ranked board out.
//
// TWO NUMBERS PER PROTOCOL, ONE RANK
// A launch has two parts, and this model prices them separately instead of blending them into one
// hand-tuned multiplier:
//
//   p        the odds that a protocol with this record carries a token at all, fitted as a logistic
//            regression on the snapshot's own launched protocols and validated on data the fit never
//            saw (see "HELD-OUT VALIDATION" below)
//   v        what that token would be worth if it launched, read off what launched peers in the same
//            category actually trade at, times the protocol's TVL
//
// and the board ranks by the product, E = p x v, which is the expected value of farming the protocol
// and is the only number a reader should act on: a huge protocol that will probably never launch and
// a tiny one that certainly will both lose to a large one that probably will.
//
// WHAT A ROW MEANS
// A protocol's launch is the token it may issue one day. A protocol is pre-token when the snapshot
// records no token for it (no market cap, no CoinGecko id, no symbol). Protocols whose token already
// trades are never mixed into the ranked board: they are carried apart, with the market's own value,
// and they are the training data.
//
// THE ODDS MODEL (fitted, not stated)
// The label is the snapshot's own: y = 1 when a protocol records a token. Six features, every one of
// them a field the snapshot carries, standardised on the training fold and fitted with L2-penalised
// IRLS (Newton-Raphson) until the coefficients stop moving:
//
//   size        log10 TVL                        bigger protocols clear a launch more often
//   momentum    seven-day TVL change / 50        a protocol being used right now is closer to a token
//   tenure      log1p(days listed) / log1p(5y)   a long record with no token is a launch overdue
//   breadth     min(chains, 6) / 6               multi-chain protocols launch on several markets
//   dilution    log10(TVL / chains)              TVL spread thin over many chains is weaker TVL
//   category    smoothed token rate of the category, from the training fold only
//
// Held out, the model has to beat the one ranking everyone already has: TVL alone. It is reported
// against that baseline on the same fold, so the claim on the page is a measured one.
//
// HELD-OUT VALIDATION
// Two folds, both deterministic (no random numbers, so two runs of this program write the same bytes):
//
//   hash holdout   25% of the labelled protocols, drawn by a hash of the slug and stratified by label,
//                  are never fitted. The model is fitted on the other 75% and scored on that 25%.
//   time holdout   the model is fitted only on protocols DefiLlama was tracking before the median
//                  listing date and scored on everything listed after it, which is the closest thing
//                  this snapshot has to "predict a launch from an earlier view of the world".
//
// Reported for each fold: AUC (does it rank launches above non-launches), Brier and log loss (are the
// odds the right size, not just the right order), ten calibration bins (when it says 40%, do 40% of
// those protocols carry a token), the top-decile lift, and the TVL-only AUC the fold's baseline gets.
// Every one of those numbers travels to the dashboard, which prints them, so the reader can judge the
// model rather than take it on faith.
//
// THE VALUE MODEL (read off the snapshot, per category)
// The multiple of TVL a launched token trades at is not a constant, so the model does not assume one:
//
//   peer_multiple(c) = median( mcap_usd / tvl_usd ) over launched protocols in category c
//                      with the ratio winsorised to [0.01, 5] and at least PEER_MIN_SAMPLE of them;
//                      else the median over every launched protocol in the snapshot.
//
//   v = tvl_usd x peer_multiple(category) x growth_multiplier x chain_multiplier
//
// Identical inputs always give an identical board. No protocol name is special-cased anywhere.

/** The snapshot's protocol entry: exactly the ten fields the sealed input carries. */
export interface SnapshotProtocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

/** The whole snapshot document. */
export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

/** Every knob the model has, as the dashboard states them. */
export interface ModelConstants {
  growth_weight: number;
  growth_floor: number;
  growth_cap: number;
  chain_bonus: number;
  chain_cap: number;
  peer_min_sample: number;
  ratio_floor: number;
  ratio_ceiling: number;
  fallback_multiple: number;
  odds_l2: number;
  category_smoothing: number;
  holdout_share: number;
}

export const MODEL: ModelConstants = {
  growth_weight: 0.25, // a 40% weekly move moves the value-if-launched by 10%, not by 40%
  growth_floor: -40,
  growth_cap: 40,
  chain_bonus: 0.02,
  chain_cap: 5,
  peer_min_sample: 3, // a category needs three launched peers before its median is trusted
  ratio_floor: 0.01, // winsorise: a 9.5x outlier is a data artefact, not a target
  ratio_ceiling: 5,
  fallback_multiple: 0.214, // the snapshot-wide median mcap/TVL, used only when a category is thin
  odds_l2: 1.0, // the penalty on the standardised slopes; the intercept is not penalised
  category_smoothing: 10, // a category's rate is pulled this many observations toward the global rate
  holdout_share: 0.25, // one labelled protocol in four is never fitted
};

export const MODEL_VERSION = 'radar-3-odds';

/** The odds model's features, in the order the coefficients are stored. */
export const FEATURES = ['size', 'momentum', 'tenure', 'breadth', 'dilution', 'category'] as const;

/** What each feature is, in the words the dashboard prints. */
export const FEATURE_MEANING: Record<string, string> = {
  size: 'log10 of TVL',
  momentum: 'seven-day TVL change, over 50',
  tenure: 'log1p of days listed, over log1p(5 years)',
  breadth: 'chains beyond the first, over six',
  dilution: 'log10 of TVL per chain',
  category: 'the category’s own token rate, smoothed',
};

/** A calibrating category: what the launched peers in it trade at. */
export interface PeerMultiple {
  category: string;
  multiple: number;
  sample: number;
  source: 'category' | 'snapshot' | 'stated';
}

export interface FarmStep {
  text: string;
  cost: string;
  time: string;
}

/** One row of board.json. */
export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
  token_status: 'pre-token';
  age_days: number | null;
  implied_value_usd: number;
  launch_odds: number;
  value_if_launched_usd: number;
  model: {
    peer_multiple: number;
    peer_sample: number;
    peer_source: string;
    growth_pct: number;
    growth_multiplier: number;
    chain_multiplier: number;
    logit: number;
    contributions: number[];
  };
  farm_steps: string[];
}

/** The dashboard's view of one row: the board's row plus the plan, ready to render. */
export interface RadarRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  age_days: number | null;
  implied_value_usd: number;
  launch_odds: number;
  value_if_launched_usd: number;
  peer_multiple: number;
  peer_sample: number;
  peer_source: string;
  growth_multiplier: number;
  chain_multiplier: number;
  logit: number;
  contributions: number[];
  watchlist: boolean;
  farm_steps: string[];
}

/** A live-token protocol: it already trades, so its value is the market's, not the model's. */
export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number | null;
  change_7d: number | null;
}

/** One calibration bin: the odds the model gave, against the share that carried a token. */
export interface CalibrationBin {
  lo: number;
  hi: number;
  n: number;
  mean_p: number;
  observed: number;
}

/** What one held-out fold measured. */
export interface Fold {
  split: string;
  train_n: number;
  test_n: number;
  test_pos: number;
  base_rate: number;
  auc: number;
  auc_tvl_only: number;
  brier: number;
  brier_base: number;
  log_loss: number;
  top_decile_lift: number;
  top_decile_precision: number;
  bins: CalibrationBin[];
}

/** Both folds, plus the coefficients the final model was fitted with. */
export interface Validation {
  label: string;
  folds: Fold[];
  coefficients: { feature: string; beta: number; meaning: string }[];
  intercept: number;
  fitted_on: number;
  positives: number;
  seed: string;
}

/** Everything the dashboard needs. */
export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model: ModelConstants;
  model_version: string;
  watchlist_size: number;
  board_size: number;
  early_size: number;
  live_size: number;
  total_implied_usd: number;
  multiples: PeerMultiple[];
  validation: Validation;
  rows: RadarRow[];
  live: LiveRow[];
}

export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

const DAY_MS = 86_400_000;

function finite(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

/** The median of a list of numbers, or null when it is empty. */
export function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/** A whole day count from `listed_at` to `as_of`, clamped at zero; null when either date is bad. */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;
const clamp = (n: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, n));

// ---------------------------------------------------------------- labels and shape

/** Whether a protocol records no token at all. */
export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

/** DefiLlama's version-marker rule: a name ending in a release is a pool of another protocol. */
const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;

/** Categories whose protocols are a product of another asset, never a protocol waiting on a launch. */
const PRODUCT_CATEGORIES = new Set(['Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX']);

/** A wrapped, staked or bridged product of a token that already trades is not a token to come. */
const PRODUCT_NAME = /\b(wrapped|staked|staking)\b/i;

/** An exchange's own balance sheet, or its own wrapped issue, is never a launch to farm. */
const EXCHANGE_PREFIX = /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/i;

/**
 * Whether a protocol is a candidate for a launch at all: not a versioned pool of another protocol,
 * not a wrapped, staked or bridged product, not an exchange's own sheet. This is a shape test on the
 * name and category only; it says nothing about whether a token exists, which is the label the odds
 * model is fitted on. Training and scoring use the same shape, so the model is fitted on exactly the
 * population the board ranks.
 */
export function isCandidateShape(p: SnapshotProtocol): boolean {
  if (p.category !== null && PRODUCT_CATEGORIES.has(p.category)) return false;
  if (VERSIONED.test(p.name)) return false;
  if (PRODUCT_NAME.test(p.name)) return false;
  if (EXCHANGE_PREFIX.test(p.name)) return false;
  return true;
}

/**
 * Whether a protocol may be ranked: a candidate with no token recorded. The snapshot's watchlist rule
 * applied to the whole universe, so the board is not capped at the house's floor.
 */
export function isRankable(p: SnapshotProtocol): boolean {
  return isCandidateShape(p) && isPreToken(p);
}

// ---------------------------------------------------------------- the value model

/**
 * The market's own multiple of TVL, per category, read off the snapshot's launched protocols.
 * This is the value model's empirical core: a protocol with $100M of TVL in a category whose tokens
 * trade at 0.34x TVL is worth a different number from the same TVL in a category at 0.04x.
 */
export function peerMultiples(snapshot: Snapshot, model: ModelConstants = MODEL): Map<string, PeerMultiple> {
  const byCategory = new Map<string, number[]>();
  const all: number[] = [];
  for (const p of snapshot.protocols) {
    if (p.mcap_usd === null || p.mcap_usd <= 0) continue;
    if (p.tvl_usd <= 0) continue;
    if (p.gecko_id === null && p.symbol === null) continue; // it does not record a token: not a peer
    const ratio = clamp(p.mcap_usd / p.tvl_usd, model.ratio_floor, model.ratio_ceiling);
    all.push(ratio);
    const key = p.category ?? '(none)';
    const list = byCategory.get(key);
    if (list === undefined) byCategory.set(key, [ratio]);
    else list.push(ratio);
  }
  const snapshotMedian = median(all) ?? model.fallback_multiple;
  const out = new Map<string, PeerMultiple>();
  for (const [category, ratios] of byCategory) {
    const m = ratios.length >= model.peer_min_sample ? median(ratios) : null;
    out.set(category, {
      category,
      multiple: round4(m ?? snapshotMedian),
      sample: ratios.length,
      source: m === null ? 'snapshot' : 'category',
    });
  }
  out.set('(fallback)', { category: '(fallback)', multiple: round4(snapshotMedian), sample: all.length, source: 'snapshot' });
  return out;
}

/** The multiple this protocol's category earns, from the calibrated table. */
export function multipleFor(p: SnapshotProtocol, multiples: Map<string, PeerMultiple>): PeerMultiple {
  const key = p.category ?? '(none)';
  return multiples.get(key) ?? multiples.get('(fallback)')!;
}

/** The three factors of the value-if-launched, and the value itself. */
export function valueIfLaunched(
  protocol: SnapshotProtocol,
  multiples: Map<string, PeerMultiple>,
  model: ModelConstants,
): { value: number; peer: PeerMultiple; growthPct: number; growthMult: number; chainMult: number } {
  const peer = multipleFor(protocol, multiples);

  const rawGrowth = finite(protocol.change_7d, 0);
  const growthPct = clamp(rawGrowth, model.growth_floor, model.growth_cap);
  const growthMult = 1 + (growthPct / 100) * model.growth_weight;

  const chainMult = 1 + Math.min(model.chain_cap, Math.max(0, protocol.chains.length - 1)) * model.chain_bonus;

  const value = Math.max(1, Math.round(protocol.tvl_usd * peer.multiple * growthMult * chainMult));
  return { value, peer, growthPct, growthMult, chainMult };
}

// ---------------------------------------------------------------- the odds model

/** A protocol with its label and its six raw (unstandardised) features. */
interface Labelled {
  p: SnapshotProtocol;
  y: number;
  raw: number[];
}

/** A fitted logistic model: the standardisation, the coefficients, and the category rates it used. */
export interface OddsModel {
  mean: number[];
  sd: number[];
  /** beta[0] is the intercept; beta[i + 1] is the slope on feature i. */
  beta: number[];
  category_rate: Map<string, number>;
  global_rate: number;
}

/** One protocol's odds: the probability, its logit, the standardised features and their contributions. */
export interface OddsReading {
  p: number;
  logit: number;
  z: number[];
  contributions: number[];
}

/** The token rate of each category, smoothed toward the global rate: the training fold's own figure. */
export function categoryRates(rows: Labelled[], smoothing: number): { rates: Map<string, number>; global: number } {
  let pos = 0;
  for (const r of rows) pos += r.y;
  const global = rows.length === 0 ? 0.5 : (pos + 1) / (rows.length + 2);
  const counts = new Map<string, { pos: number; n: number }>();
  for (const r of rows) {
    const key = r.p.category ?? '(none)';
    const c = counts.get(key);
    if (c === undefined) counts.set(key, { pos: r.y, n: 1 });
    else {
      c.pos += r.y;
      c.n += 1;
    }
  }
  const rates = new Map<string, number>();
  for (const [key, c] of counts) rates.set(key, (c.pos + smoothing * global) / (c.n + smoothing));
  return { rates, global };
}

/** The six raw features of one protocol, with the category rate the fit was given. */
export function rawFeatures(p: SnapshotProtocol, asOf: string, rates: Map<string, number>, global: number): number[] {
  const age = ageDays(asOf, p.listed_at) ?? 0;
  const chains = Math.max(1, p.chains.length);
  return [
    Math.log10(Math.max(1, p.tvl_usd)),
    clamp(finite(p.change_7d, 0), -50, 50) / 50,
    Math.log1p(age) / Math.log1p(1825),
    Math.min(p.chains.length, 6) / 6,
    Math.log10(Math.max(1, p.tvl_usd / chains)),
    rates.get(p.category ?? '(none)') ?? global,
  ];
}

/** Every candidate protocol with its label and raw features, for one fold's rate table. */
function labelled(protocols: SnapshotProtocol[], asOf: string, smoothing: number): Labelled[] {
  const shaped = protocols.filter((p) => isCandidateShape(p));
  const base: Labelled[] = shaped.map((p) => ({ p, y: isPreToken(p) ? 0 : 1, raw: [] }));
  const { rates, global } = categoryRates(base, smoothing);
  for (const r of base) r.raw = rawFeatures(r.p, asOf, rates, global);
  return base;
}

const sigmoid = (x: number): number => (x >= 0 ? 1 / (1 + Math.exp(-x)) : Math.exp(x) / (1 + Math.exp(x)));

/** Solve A x = b for a small symmetric positive definite A, by Gaussian elimination with partial pivoting. */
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
 * Fit an L2-penalised logistic regression by IRLS (Newton-Raphson), with every feature standardised
 * on the training rows. Deterministic: the same rows in the same order give the same coefficients.
 */
export function fitOdds(rows: Labelled[], l2: number, smoothing: number): OddsModel {
  const k = FEATURES.length;
  const n = rows.length;
  const mean = new Array<number>(k).fill(0);
  const sd = new Array<number>(k).fill(0);
  for (const r of rows) for (let j = 0; j < k; j++) mean[j] = mean[j]! + r.raw[j]!;
  for (let j = 0; j < k; j++) mean[j] = mean[j]! / Math.max(1, n);
  for (const r of rows) for (let j = 0; j < k; j++) sd[j] = sd[j]! + (r.raw[j]! - mean[j]!) ** 2;
  for (let j = 0; j < k; j++) sd[j] = Math.sqrt(sd[j]! / Math.max(1, n)) || 1;

  const Z: number[][] = rows.map((r) => r.raw.map((x, j) => (x - mean[j]!) / sd[j]!));
  const beta = new Array<number>(k + 1).fill(0);
  const { rates, global } = categoryRates(rows, smoothing);
  if (n === 0) return { mean, sd, beta, category_rate: rates, global_rate: global };

  const pos = rows.reduce((s, r) => s + r.y, 0);
  beta[0] = Math.log((pos + 1) / (n - pos + 1)); // start at the base rate, not at zero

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
    // Newton's step on the penalised log-likelihood: (X'WX + L) d = X'(y - p) - L beta, so the
    // step the penalty takes back is subtracted too and the fit settles on the penalised optimum.
    const rhs = new Array<number>(k + 1).fill(0);
    for (let j = 0; j <= k; j++) {
      const penalty = j === 0 ? 1e-6 : l2; // the intercept is not penalised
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
  return { mean, sd, beta, category_rate: rates, global_rate: global };
}

/** Score one protocol with a fitted model. */
export function oddsOf(p: SnapshotProtocol, asOf: string, model: OddsModel): OddsReading {
  const raw = rawFeatures(p, asOf, model.category_rate, model.global_rate);
  const z = raw.map((x, j) => (x - model.mean[j]!) / model.sd[j]!);
  let logit = model.beta[0]!;
  const contributions: number[] = [];
  for (let j = 0; j < z.length; j++) {
    const c = model.beta[j + 1]! * z[j]!;
    contributions.push(round4(c));
    logit += c;
  }
  return { p: sigmoid(logit), logit: round4(logit), z, contributions };
}

// ---------------------------------------------------------------- validation

const fnv1a = (s: string): number => {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
};

/** The probability the model gives a row, from its raw features. */
function predict(model: OddsModel, raw: number[]): number {
  let logit = model.beta[0]!;
  for (let j = 0; j < raw.length; j++) logit += model.beta[j + 1]! * ((raw[j]! - model.mean[j]!) / model.sd[j]!);
  return sigmoid(logit);
}

/** The area under the ROC curve of `scores` against `labels`, by counting pairs; null when a class is absent. */
export function auc(scores: number[], labels: number[]): number | null {
  const idx = scores.map((s, i) => ({ s, y: labels[i]! })).sort((a, b) => a.s - b.s);
  let rankSum = 0;
  let pos = 0;
  let neg = 0;
  for (let i = 0; i < idx.length; i++) {
    // Ties share the average rank, so a constant score gives exactly 0.5.
    let j = i;
    while (j + 1 < idx.length && idx[j + 1]!.s === idx[i]!.s) j++;
    const avgRank = (i + j) / 2 + 1;
    for (let t = i; t <= j; t++) {
      if (idx[t]!.y === 1) {
        rankSum += avgRank;
        pos++;
      } else neg++;
    }
    i = j;
  }
  if (pos === 0 || neg === 0) return null;
  return (rankSum - (pos * (pos + 1)) / 2) / (pos * neg);
}

/** Ten bins of equal width over the predicted odds, each with what was actually observed. */
function calibration(ps: number[], ys: number[]): CalibrationBin[] {
  const bins: CalibrationBin[] = [];
  for (let b = 0; b < 10; b++) {
    const lo = b / 10;
    const hi = (b + 1) / 10;
    let n = 0;
    let sum = 0;
    let obs = 0;
    for (let i = 0; i < ps.length; i++) {
      const p = ps[i]!;
      if (p < lo || (b < 9 && p >= hi)) continue;
      n++;
      sum += p;
      obs += ys[i]!;
    }
    bins.push({ lo: round4(lo), hi: round4(hi), n, mean_p: n === 0 ? 0 : round4(sum / n), observed: n === 0 ? 0 : round4(obs / n) });
  }
  return bins;
}

/**
 * One held-out prediction: the odds the model gave, the label, and log10 TVL. The baseline ranks by TVL
 * alone; log10 is monotone in TVL, so it puts the rows in the same order and the baseline's AUC is the
 * same number either way.
 */
interface Scored {
  p: number;
  y: number;
  size: number;
}

/** Score held-out predictions, against the TVL-only ranking as the baseline. */
function evaluate(split: string, trainN: number, scored: Scored[]): Fold {
  const ys = scored.map((r) => r.y);
  const ps = scored.map((r) => r.p);
  const positives = ys.reduce((s, y) => s + y, 0);
  const baseRate = scored.length === 0 ? 0 : positives / scored.length;

  let brier = 0;
  let logLoss = 0;
  for (let i = 0; i < ps.length; i++) {
    const p = clamp(ps[i]!, 1e-9, 1 - 1e-9);
    brier += (p - ys[i]!) ** 2;
    logLoss -= ys[i]! === 1 ? Math.log(p) : Math.log(1 - p);
  }
  const n = Math.max(1, ps.length);

  // Top decile: the model's most likely launches, against the fold's own base rate.
  const order = scored.map((r) => ({ p: r.p, y: r.y })).sort((a, b) => b.p - a.p);
  const cut = Math.max(1, Math.round(order.length / 10));
  const topHits = order.slice(0, cut).reduce((s, o) => s + o.y, 0);
  const topPrecision = cut === 0 ? 0 : topHits / cut;

  // The baseline everyone already has: rank by size alone.
  const sizeScores = scored.map((r) => r.size);

  return {
    split,
    train_n: trainN,
    test_n: scored.length,
    test_pos: positives,
    base_rate: round4(baseRate),
    auc: round4(auc(ps, ys) ?? 0.5),
    auc_tvl_only: round4(auc(sizeScores, ys) ?? 0.5),
    brier: round4(brier / n),
    brier_base: round4(baseRate * (1 - baseRate)),
    log_loss: round4(logLoss / n),
    top_decile_lift: round4(baseRate === 0 ? 0 : topPrecision / baseRate),
    top_decile_precision: round4(topPrecision),
    bins: calibration(ps, ys),
  };
}

/**
 * The held-out folds.
 *
 * The first is k-fold cross-validation pooled out-of-fold: every labelled protocol is scored exactly
 * once by a model that never saw it, so the numbers are measured on all of them, not on a lucky
 * quarter. `holdout_share` of 0.25 makes four folds. They are drawn by a hash of the slug and taken
 * within each label class, so both classes are spread evenly, the split is reproducible and two runs
 * score exactly the same rows.
 *
 * The second is out of time: fit on protocols DefiLlama was already tracking before the median
 * listing date, then scored on everything listed after it. That is the only fold here that faces the
 * real problem, which is that the future does not look like the past.
 */
export function validate(protocols: SnapshotProtocol[], asOf: string, model: ModelConstants): Validation {
  const all = labelled(protocols, asOf, model.category_smoothing);
  const folds: Fold[] = [];
  const k = Math.max(2, Math.round(1 / model.holdout_share));

  // ---- fold 1: k-fold, pooled out-of-fold
  const foldOf = new Map<string, number>();
  const byClass = new Map<number, Labelled[]>();
  for (const r of all) {
    const list = byClass.get(r.y);
    if (list === undefined) byClass.set(r.y, [r]);
    else list.push(r);
  }
  for (const [, list] of byClass) {
    const sorted = [...list].sort((a, b) => fnv1a(a.p.slug) - fnv1a(b.p.slug) || (a.p.slug < b.p.slug ? -1 : 1));
    sorted.forEach((r, i) => foldOf.set(r.p.slug, i % k));
  }
  const pooled: Scored[] = [];
  let trainN = 0;
  for (let f = 0; f < k; f++) {
    const train = all.filter((r) => foldOf.get(r.p.slug) !== f);
    const test = all.filter((r) => foldOf.get(r.p.slug) === f);
    if (train.length === 0 || test.length === 0) continue;
    trainN += train.length;
    const foldModel = fitOdds(train, model.odds_l2, model.category_smoothing);
    for (const r of test) pooled.push({ p: predict(foldModel, r.raw), y: r.y, size: r.raw[0]! });
  }
  pooled.sort((a, b) => a.size - b.size || a.y - b.y);
  // A pooled fold's train_n is the mean size of the models that scored it: one row per fold, averaged.
  if (pooled.length > 0) folds.push(evaluate(`${k}-fold, pooled out-of-fold`, Math.round(trainN / k), pooled));

  // ---- fold 2: out of time, fitted before the median listing date
  const dated = all.filter((r) => r.p.listed_at !== null).map((r) => r.p.listed_at!).sort();
  const cutoff = dated.length === 0 ? null : dated[Math.floor(dated.length / 2)]!;
  if (cutoff !== null) {
    const past = all.filter((r) => r.p.listed_at !== null && r.p.listed_at <= cutoff);
    const future = all.filter((r) => r.p.listed_at !== null && r.p.listed_at > cutoff);
    if (past.length > 20 && future.length > 20) {
      const timeModel = fitOdds(past, model.odds_l2, model.category_smoothing);
      const scored = future.map((r) => ({ p: predict(timeModel, r.raw), y: r.y, size: r.raw[0]! }));
      scored.sort((a, b) => a.size - b.size || a.y - b.y);
      folds.push(evaluate(`fitted before ${cutoff}, scored after it`, past.length, scored));
    }
  }

  // ---- the model the board actually uses, fitted on every labelled protocol
  const final = fitOdds(all, model.odds_l2, model.category_smoothing);
  return {
    label: 'launch odds: P(a token is recorded), fitted per fold and scored out-of-fold',
    folds,
    coefficients: FEATURES.map((f, j) => ({ feature: f, beta: round4(final.beta[j + 1]!), meaning: FEATURE_MEANING[f] ?? f })),
    intercept: round4(final.beta[0]!),
    fitted_on: all.length,
    positives: all.reduce((s, r) => s + r.y, 0),
    seed: 'fnv1a(slug), no random numbers',
  };
}

/** The odds model the board is scored with: fitted on every candidate protocol in the snapshot. */
export function fittedOdds(snapshot: Snapshot, model: ModelConstants = MODEL): OddsModel {
  return fitOdds(labelled(snapshot.protocols, snapshot.as_of, model.category_smoothing), model.odds_l2, model.category_smoothing);
}

// ---------------------------------------------------------------- the board

/** The protocols the board ranks, strongest first, with ranks 1..n. */
export function buildBoard(snapshot: Snapshot, odds: OddsModel, model: ModelConstants = MODEL): BoardRow[] {
  const multiples = peerMultiples(snapshot, model);
  const index = new Map(snapshot.protocols.map((p) => [p.slug, p]));

  const chosen = new Map<string, SnapshotProtocol>();
  // The watchlist is the floor: every slug is on the board whatever else happens.
  for (const slug of snapshot.watchlist) {
    const p = index.get(slug);
    if (p !== undefined) chosen.set(slug, p);
  }
  // The ceiling is everything else the snapshot records as pre-token: the radar's whole point is the
  // protocols nobody has put on a list yet, so the board is not capped to the house's floor.
  for (const p of snapshot.protocols) {
    if (!chosen.has(p.slug) && isRankable(p)) chosen.set(p.slug, p);
  }

  const scored = [...chosen.values()].map((p) => {
    const v = valueIfLaunched(p, multiples, model);
    const o = oddsOf(p, snapshot.as_of, odds);
    // Expected value: the value if it launches, weighted by the fitted odds that it does.
    const expected = Math.max(1, Math.round(v.value * o.p));
    return { p, v, o, expected };
  });
  scored.sort((a, b) => b.expected - a.expected || (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0));

  return scored.map((s, i) => ({
    rank: i + 1,
    slug: s.p.slug,
    name: s.p.name,
    category: s.p.category,
    chains: s.p.chains,
    tvl_usd: s.p.tvl_usd,
    change_7d: s.p.change_7d,
    mcap_usd: s.p.mcap_usd,
    listed_at: s.p.listed_at,
    gecko_id: s.p.gecko_id,
    symbol: s.p.symbol,
    token_status: 'pre-token' as const,
    age_days: ageDays(snapshot.as_of, s.p.listed_at),
    implied_value_usd: s.expected,
    launch_odds: round4(s.o.p),
    value_if_launched_usd: s.v.value,
    model: {
      peer_multiple: s.v.peer.multiple,
      peer_sample: s.v.peer.sample,
      peer_source: s.v.peer.source,
      growth_pct: round4(s.v.growthPct),
      growth_multiplier: round4(s.v.growthMult),
      chain_multiplier: round4(s.v.chainMult),
      logit: s.o.logit,
      contributions: s.o.contributions,
    },
    farm_steps: farmSteps(s.p, ageDays(snapshot.as_of, s.p.listed_at)).map(stepText),
  }));
}

/** A step as one string: its action, then its cost and time, within the gate's 20..600 characters. */
export function stepText(step: FarmStep): string {
  let s = `${step.text} Cost: ${step.cost}. Time: ${step.time}.`;
  if (s.length > 600) s = `${s.slice(0, 596)}...`;
  if (s.length < 20) s = `${s} Hold the position and re-check the protocol's own page.`;
  return s;
}

function chainOf(p: SnapshotProtocol): string {
  return p.chains.length > 0 ? p.chains[0]! : 'its main chain';
}

/** How much capital one farm position needs, from the protocol's own TVL: real size, real cost. */
function capitalFor(p: SnapshotProtocol): number {
  if (p.tvl_usd >= 5_000_000_000) return 250;
  if (p.tvl_usd >= 1_000_000_000) return 150;
  if (p.tvl_usd >= 100_000_000) return 100;
  return 50;
}

/** How long to hold, from the protocol's age: younger protocols need a longer qualifying window. */
function holdDaysFor(age: number | null): number {
  if (age === null) return 30;
  if (age < 180) return 60;
  if (age < 365) return 45;
  return 30;
}

/** The category's one action, in words a farmer can follow. */
function actionFor(p: SnapshotProtocol, capital: number, chain: string): string {
  const c = (p.category ?? '').toLowerCase();
  const name = p.name;
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) return `Supply $${capital} of USDC to ${name} on ${chain} and keep the position open.`;
  if (c.includes('dex') || c.includes('yleld') || c.includes('yield') || c.includes('leveraged farm')) return `Provide $${capital} of liquidity to ${name}'s deepest pool on ${chain} and keep the position open.`;
  if (c.includes('bridge')) return `Bridge $${capital} of USDC to ${chain} through ${name} and use the bridged funds inside its app.`;
  if (c.includes('staking') || c.includes('restak')) return `Stake $${capital} of ${chain}'s staking asset through ${name} and keep the receipt token.`;
  if (c.includes('perpetual') || c.includes('derivative')) return `Deposit $${capital} of USDC as margin on ${name} and open one small hedge.`;
  if (c.includes('prediction')) return `Fund $${capital} and place one market position on ${name}.`;
  if (c.includes('curator') || c.includes('allocator')) return `Deposit $${capital} into one of ${name}'s curated vaults on ${chain} and keep the shares.`;
  if (c.includes('stable')) return `Mint or deposit $${capital} of the stable asset through ${name} on ${chain}.`;
  if (c.includes('rwa')) return `Mint $${capital} of ${name}'s yield asset on ${chain} and hold it.`;
  if (c.includes('insurance')) return `Buy $${capital} of cover from ${name} on ${chain} and keep the policy.`;
  if (c.includes('index')) return `Buy $${capital} of ${name}'s index exposure on ${chain} and hold the position.`;
  return `Deposit $${capital} of USDC into ${name} on ${chain} and keep the position open.`;
}

/**
 * A protocol's farm plan: six steps, each an action with a cost and a time, derived from the
 * protocol's own record (category, chains, TVL, age) and never from a hand-written list of names.
 */
export function farmSteps(p: SnapshotProtocol, age: number | null): FarmStep[] {
  const chain = chainOf(p);
  const capital = capitalFor(p);
  const hold = holdDaysFor(age);
  const action = actionFor(p, capital, chain);
  return [
    {
      text: 'Use a fresh wallet that holds only the funds you plan to farm, and keep its seed phrase offline',
      cost: 'under $3 of gas for the first transaction',
      time: '5 minutes',
    },
    {
      text: action,
      cost: `$${capital} of capital and about $${capital >= 150 ? 8 : 4} of gas`,
      time: '15 minutes to set up',
    },
    {
      text: 'Make one qualifying action each week, such as a deposit, a borrow, a swap or a governance vote',
      cost: 'about $2 of gas a week',
      time: '10 minutes a week',
    },
    {
      text: `Hold the position for at least ${hold} days so the activity is counted in more than one snapshot`,
      cost: `the $${capital} stays in the position`,
      time: `${hold} days`,
    },
    {
      text: "Open the protocol's own points or rewards page and claim only from the link it publishes itself",
      cost: 'no fee to check, and never pay to claim',
      time: '10 minutes',
    },
    {
      text: 'Write the wallet, the dates and every transaction in a farm log so you can repeat or unwind the position',
      cost: 'nothing but the log',
      time: '5 minutes',
    },
  ];
}

/** The live-token protocols, by market cap, for the dashboard's live view. */
export function liveRows(snapshot: Snapshot): LiveRow[] {
  return snapshot.protocols
    .filter((p) => !isPreToken(p) && p.category !== 'CEX')
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || b.tvl_usd - a.tvl_usd)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd,
      change_7d: p.change_7d,
    }));
}

/** A board row's compact form for the dashboard, carrying the plan the board states. */
export function radarRow(row: BoardRow, watchlist: Set<string>): RadarRow {
  return {
    rank: row.rank,
    slug: row.slug,
    name: row.name,
    category: row.category,
    chains: row.chains,
    tvl_usd: row.tvl_usd,
    change_7d: row.change_7d,
    mcap_usd: row.mcap_usd,
    listed_at: row.listed_at,
    age_days: row.age_days,
    implied_value_usd: row.implied_value_usd,
    launch_odds: row.launch_odds,
    value_if_launched_usd: row.value_if_launched_usd,
    peer_multiple: row.model.peer_multiple,
    peer_sample: row.model.peer_sample,
    peer_source: row.model.peer_source,
    growth_multiplier: row.model.growth_multiplier,
    chain_multiplier: row.model.chain_multiplier,
    logit: row.model.logit,
    contributions: row.model.contributions,
    watchlist: watchlist.has(row.slug),
    farm_steps: row.farm_steps,
  };
}

/** Everything the dashboard renders, from the snapshot. */
export function buildRadar(snapshot: Snapshot, model: ModelConstants = MODEL): { board: BoardRow[]; radar: RadarData } {
  const odds = fittedOdds(snapshot, model);
  const board = buildBoard(snapshot, odds, model);
  const live = liveRows(snapshot);
  const watchlist = new Set(snapshot.watchlist);
  const multiples = [...peerMultiples(snapshot, model).values()]
    .filter((m) => m.category !== '(fallback)' && m.sample >= model.peer_min_sample)
    .sort((a, b) => b.multiple - a.multiple);
  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model,
    model_version: MODEL_VERSION,
    watchlist_size: snapshot.watchlist.length,
    board_size: board.length,
    early_size: board.filter((r) => !watchlist.has(r.slug)).length,
    live_size: live.length,
    total_implied_usd: board.reduce((sum, r) => sum + r.implied_value_usd, 0),
    multiples,
    validation: validate(snapshot.protocols, snapshot.as_of, model),
    rows: board.map((r) => radarRow(r, watchlist)),
    live,
  };
  return { board, radar };
}

/** The snapshot out of a file's text, refused unless it is the shape the model scores. */
export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SnapshotError('snapshot.json is not JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new SnapshotError('snapshot.json is not a JSON object');
  const o = raw as Record<string, unknown>;
  if (typeof o.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(o.as_of)) throw new SnapshotError('snapshot.json has no as_of date');
  if (typeof o.source !== 'string') throw new SnapshotError('snapshot.json has no source');
  if (typeof o.floor_usd !== 'number' || !Number.isSafeInteger(o.floor_usd) || o.floor_usd <= 0) throw new SnapshotError('snapshot.json has no floor_usd');
  if (!Array.isArray(o.protocols)) throw new SnapshotError('snapshot.json has no protocols array');
  if (!Array.isArray(o.watchlist) || o.watchlist.some((s) => typeof s !== 'string')) throw new SnapshotError('snapshot.json has no watchlist of slugs');
  const protocols = o.protocols.map((v, i) => {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new SnapshotError(`snapshot.json's protocol ${i} is not an object`);
    const p = v as Record<string, unknown>;
    if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd)) {
      throw new SnapshotError(`snapshot.json's protocol ${i} lacks a slug, a name or a TVL`);
    }
    return {
      slug: p.slug,
      name: p.name,
      category: typeof p.category === 'string' ? p.category : null,
      chains: Array.isArray(p.chains) ? p.chains.filter((c): c is string => typeof c === 'string') : [],
      tvl_usd: p.tvl_usd,
      change_7d: typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : null,
      mcap_usd: typeof p.mcap_usd === 'number' && Number.isFinite(p.mcap_usd) ? p.mcap_usd : null,
      listed_at: typeof p.listed_at === 'string' ? p.listed_at : null,
      gecko_id: typeof p.gecko_id === 'string' ? p.gecko_id : null,
      symbol: typeof p.symbol === 'string' ? p.symbol : null,
    };
  });
  return { as_of: o.as_of, source: o.source, floor_usd: o.floor_usd, protocols, watchlist: o.watchlist as string[] };
}

/**
 * Why a board is not one the gate will take, or null. Every check is on the board the model just
 * wrote, against the snapshot it was written from, and every message names the row it failed on.
 */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  // Coverage: the watchlist is the floor the brief sets, so a missing slug is the first thing to say.
  const slugs = new Set(board.map((r) => r.slug));
  if (slugs.size !== board.length) return `the board holds ${board.length} rows but only ${slugs.size} distinct slugs`;
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) {
    return `the board misses ${missing.length} watchlist slug${missing.length === 1 ? '' : 's'}: ${missing.slice(0, 5).join(', ')}`;
  }

  // Row count: 100 to 4,000, the range the gate accepts.
  if (board.length < 100) return `the board holds ${board.length} rows: the gate wants at least 100`;
  if (board.length > 4_000) return `the board holds ${board.length} rows: the gate takes at most 4,000`;

  // Ranks: each row's own rank field, 1..N with no gap and no repeat.
  const ranks = board.map((r) => r.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++) {
    if (ranks[i] !== i + 1) return `row ${i + 1} carries rank ${ranks[i]}: ranks must run 1..${board.length} with no gap`;
  }

  // Each row's own value first, so a bad number is named as a bad number and not as a sorting fault.
  for (const r of board) {
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0) {
      return `${r.slug} has implied value ${r.implied_value_usd}: a row needs a whole positive number of dollars`;
    }
    if (r.implied_value_usd > 100_000_000_000_000) return `${r.slug} has an implied value past $100 trillion`;
  }

  // Order: rank 1 is the most valuable, so implied value never rises as the rank falls.
  for (let i = 1; i < board.length; i++) {
    const above = board[i - 1]!.implied_value_usd;
    const here = board[i]!.implied_value_usd;
    if (here > above) return `rank ${i + 1} (${board[i]!.slug}) implies $${here} above rank ${i} (${board[i - 1]!.slug}) at $${above}`;
  }

  // A board whose values are all one number is a list, not a ranking.
  const distinct = new Set(board.map((r) => r.implied_value_usd));
  if (board.length >= 2 && distinct.size === 1) {
    return `all ${board.length} rows share the same implied value ($${board[0]!.implied_value_usd}): a board that ranks nothing by value is not a ranking`;
  }

  // Each row's farm plan: 3 to 12 steps, every one a usable length.
  for (const r of board) {
    if (r.farm_steps.length < 3 || r.farm_steps.length > 12) {
      return `${r.slug} has ${r.farm_steps.length} farm steps: the gate wants 3 to 12`;
    }
    for (const [i, s] of r.farm_steps.entries()) {
      if (s.length < 20 || s.length > 600) return `${r.slug} farm step ${i + 1} is ${s.length} characters: the gate wants 20 to 600`;
    }
  }
  return null;
}

/** A compact data.js: the dashboard's whole dataset as one script, no fetch and no network. */
export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
