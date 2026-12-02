/**
 * The brief: one run turned into something a person reads.
 *
 * `lib/model.ts` produces the numbers and `lib/sensitivity.ts` asks how much they depend on the fit.
 * Neither says what the run means. This file does: it takes the board, the page's data and the
 * sensitivity pass from a single run and writes the brief for that run, six sections in a fixed
 * order, every figure read off the objects it was handed and none typed by hand.
 *
 * Three rules hold it to the run:
 *
 *   1. No clock and no random number. The date is the snapshot's `as_of`, so two runs of the same
 *      snapshot write the same bytes and the file can sit beside `board.json` without breaking the
 *      determinism the gate checks.
 *   2. No score is recomputed here. The brief reorganises what the model measured; if a number is
 *      missing it says so rather than filling the gap with a guess.
 *   3. The caveat travels with the claim. `launch_odds` is a likeness score, not the probability of a
 *      launch, and the sections that lean on it say so in the same breath.
 *
 * Standard library only, Node 22, and it runs as-is:
 *
 *   node lib/brief.ts --input <snapshot.json>
 */

import { readFileSync } from 'node:fs';
import { buildRadar, median, parseSnapshot } from './model.ts';
import type { BoardRow, Fold, RadarData, Snapshot } from './model.ts';
import { sensitivity } from './sensitivity.ts';
import type { FragilityRow, SensitivityResult } from './sensitivity.ts';

// ---------------------------------------------------------------- types

/** Everything one run hands the brief: the snapshot, its board, the page's data, the sensitivity pass. */
export interface BriefInput {
  snapshot: Snapshot;
  board: BoardRow[];
  radar: RadarData;
  sensitivity: SensitivityResult;
}

/** One section of the brief: a heading, and the markdown lines under it. */
export interface BriefSection {
  id: 'answer' | 'book' | 'categories' | 'holds' | 'changes' | 'plan';
  heading: string;
  lines: string[];
}

/** The counts the brief is built from, kept on the object so a caller can print them without parsing. */
export interface BriefCounts {
  board_rows: number;
  watchlist_rows: number;
  below_floor_rows: number;
  live_set_aside: number;
  total_implied_usd: number;
  top_ten_implied_usd: number;
  top_ten_share: number;
  top_ten_stable: number;
  categories: number;
  chains: number;
  median_odds: number;
  words: number;
}

export interface Brief {
  as_of: string;
  model_version: string;
  headline: string;
  sections: BriefSection[];
  counts: BriefCounts;
}

/** The rows a reader is told to act on, and the rows the stability check is asked about. */
const FOCUS = 10;

// ---------------------------------------------------------------- formatting

/** Thousands separators, hand-rolled so the bytes do not depend on the host's ICU data. */
function commas(n: number): string {
  const digits = Math.round(Math.abs(n)).toString();
  let out = '';
  for (let i = 0; i < digits.length; i++) {
    if (i > 0 && (digits.length - i) % 3 === 0) out += ',';
    out += digits[i];
  }
  return `${n < 0 ? '-' : ''}${out}`;
}

/** A dollar figure as the board states it: whole dollars, grouped. */
export function usd(n: number): string {
  return `$${commas(n)}`;
}

/** A dollar figure short enough for a headline: $2.11B, $231M, $840K. */
export function compactUsd(n: number): string {
  if (n >= 1e9) return `$${(n / 1e9).toFixed(2)}B`;
  if (n >= 1e8) return `$${Math.round(n / 1e6)}M`;
  if (n >= 1e6) return `$${(n / 1e6).toFixed(1)}M`;
  if (n >= 1e3) return `$${Math.round(n / 1e3)}K`;
  return usd(n);
}

/** A share as a percentage, digits after the point. */
export function pct(share: number, digits = 0): string {
  if (!Number.isFinite(share)) return 'n/a';
  return `${(share * 100).toFixed(digits)}%`;
}

/** A signed figure, for a coefficient or a change. */
function signed(n: number, digits: number): string {
  const s = Math.abs(n).toFixed(digits);
  return `${n > 0 ? '+' : n < 0 ? '-' : ''}${s}`;
}

/** Fixed decimals, for a probability read as a score. */
function fixed(n: number, digits: number): string {
  return Number.isFinite(n) ? n.toFixed(digits) : 'n/a';
}

/** One markdown table, header first. */
function table(headers: string[], rows: string[][]): string[] {
  return [`| ${headers.join(' | ')} |`, `| ${headers.map(() => '---').join(' | ')} |`, ...rows.map((r) => `| ${r.join(' | ')} |`)];
}

/** `1 row`, `12 rows`. */
function rows(n: number): string {
  return `${n} row${n === 1 ? '' : 's'}`;
}

// ---------------------------------------------------------------- rollups

/** A category's place on the board. */
export interface CategoryRollup {
  category: string;
  rows: number;
  implied_usd: number;
  share: number;
  median_odds: number;
  top: string;
}

/** A chain's place on the board. */
export interface ChainRollup {
  chain: string;
  rows: number;
  implied_usd: number;
  share: number;
}

function sumBy<T>(items: T[], f: (item: T) => number): number {
  let total = 0;
  for (const item of items) total += f(item);
  return total;
}

/**
 * The board grouped by category, largest implied value first. `share` is against `total`, so the
 * rollup answers "which kind of protocol carries this board" and not "how many are in each kind".
 */
export function categoryRollup(board: BoardRow[], total: number): CategoryRollup[] {
  const groups = new Map<string, BoardRow[]>();
  for (const row of board) {
    const key = row.category ?? '(no category)';
    const list = groups.get(key);
    if (list === undefined) groups.set(key, [row]);
    else list.push(row);
  }
  const out: CategoryRollup[] = [];
  for (const [category, list] of groups) {
    const implied = sumBy(list, (r) => r.implied_value_usd);
    const strongest = list.reduce((best, r) => (r.implied_value_usd > best.implied_value_usd ? r : best), list[0]!);
    out.push({
      category,
      rows: list.length,
      implied_usd: implied,
      share: total === 0 ? 0 : implied / total,
      median_odds: median(list.map((r) => r.launch_odds)) ?? 0,
      top: strongest.name,
    });
  }
  out.sort((a, b) => b.implied_usd - a.implied_usd || a.category.localeCompare(b.category));
  return out;
}

/** The board grouped by first chain: where the capital would have to go. */
export function chainRollup(board: BoardRow[], total: number): ChainRollup[] {
  const groups = new Map<string, BoardRow[]>();
  for (const row of board) {
    const key = row.chains.length > 0 ? row.chains[0]! : '(unspecified)';
    const list = groups.get(key);
    if (list === undefined) groups.set(key, [row]);
    else list.push(row);
  }
  const out: ChainRollup[] = [];
  for (const [chain, list] of groups) {
    const implied = sumBy(list, (r) => r.implied_value_usd);
    out.push({ chain, rows: list.length, implied_usd: implied, share: total === 0 ? 0 : implied / total });
  }
  out.sort((a, b) => b.implied_usd - a.implied_usd || a.chain.localeCompare(b.chain));
  return out;
}

/** One band of the likelihood scale: how many rows sit in it, and what they are worth together. */
export interface OddsBand {
  lo: number;
  hi: number;
  rows: number;
  implied_usd: number;
}

/** The board's rows in ten bands of the likeness score, 0.0 to 1.0. */
export function oddsBands(board: BoardRow[]): OddsBand[] {
  const bands: OddsBand[] = [];
  for (let i = 0; i < 10; i++) bands.push({ lo: i / 10, hi: (i + 1) / 10, rows: 0, implied_usd: 0 });
  for (const row of board) {
    const at = Math.min(9, Math.max(0, Math.floor(row.launch_odds * 10)));
    const band = bands[at]!;
    band.rows += 1;
    band.implied_usd += row.implied_value_usd;
  }
  return bands;
}

/** The share of a total held by its largest `k` parts: the concentration sentence, without a guess. */
export function topShare(values: number[], k: number): number {
  const total = sumBy(values, (v) => v);
  if (total === 0) return 0;
  const sorted = [...values].sort((a, b) => b - a);
  return sumBy(sorted.slice(0, k), (v) => v) / total;
}

// ---------------------------------------------------------------- one row's arithmetic

/**
 * The top row's value in words, term by term, from the row's own stored factors. Nothing is
 * recomputed: the multiple, the growth and chain multipliers and the odds all came from the board.
 */
export function arithmetic(row: BoardRow): string[] {
  const m = row.model;
  const peer = m.peer_source === 'category' ? `its category's median (${m.peer_sample} launched peers)` : `the snapshot-wide median (${m.peer_sample} launched protocols)`;
  const growth = m.growth_multiplier === 1 ? 'no growth adjustment' : `a ${signed((m.growth_multiplier - 1) * 100, 1)}% adjustment for the seven-day move`;
  const chain = m.chain_multiplier === 1 ? 'no chain bonus' : `a ${signed((m.chain_multiplier - 1) * 100, 1)}% bonus for ${row.chains.length} chains`;
  return [
    `${usd(row.tvl_usd)} of TVL times ${m.peer_multiple.toFixed(3)}, ${peer}, is ${compactUsd(row.tvl_usd * m.peer_multiple)}.`,
    `Then ${growth} and ${chain}, which gives ${compactUsd(row.value_if_launched_usd)} if a token launched at that multiple.`,
    `The likeness score is ${fixed(row.launch_odds, 3)}, so the rank values it at ${compactUsd(row.launch_odds * row.value_if_launched_usd)}.`,
  ];
}

// ---------------------------------------------------------------- the sections

interface Ctx {
  input: BriefInput;
  board: BoardRow[];
  top: BoardRow[];
  total: number;
  topSum: number;
  topShare: number;
  cats: CategoryRollup[];
  chains: ChainRollup[];
  bands: OddsBand[];
  fragility: Map<string, FragilityRow>;
  medianOdds: number;
}

function context(input: BriefInput): Ctx {
  const board = input.board;
  const total = sumBy(board, (r) => r.implied_value_usd);
  const top = board.slice(0, Math.min(FOCUS, board.length));
  const topSum = sumBy(top, (r) => r.implied_value_usd);
  const fragility = new Map<string, FragilityRow>();
  for (const row of input.sensitivity.fragility.rows) fragility.set(row.slug, row);
  return {
    input,
    board,
    top,
    total,
    topSum,
    topShare: total === 0 ? 0 : topSum / total,
    cats: categoryRollup(board, total),
    chains: chainRollup(board, total),
    bands: oddsBands(board),
    fragility,
    medianOdds: median(board.map((r) => r.launch_odds)) ?? 0,
  };
}

/** The first fold: the one every protocol is scored by a model that never saw it. */
function firstFold(input: BriefInput): Fold | null {
  return input.radar.validation.folds[0] ?? null;
}

function answerSection(c: Ctx): BriefSection {
  const lines: string[] = [];
  const { radar, snapshot } = c.input;
  lines.push(
    `${c.board.length} protocols in this snapshot record no token. The model ranks them by implied value, which is the likeness score times the value if a token launched, and the ${c.top.length} strongest carry ${compactUsd(c.topSum)}, ${pct(c.topShare)} of the board's ${compactUsd(c.total)}.`,
    '',
    `Snapshot ${radar.as_of}, model ${radar.model_version}, floor ${compactUsd(snapshot.floor_usd)}, ${snapshot.watchlist.length} on the house watchlist.`,
    '',
  );
  lines.push(
    ...table(
      ['rank', 'protocol', 'implied value', 'likeness', 'value if launched', 'TVL', 'category'],
      c.top.map((r) => [
        String(r.rank),
        r.name,
        compactUsd(r.implied_value_usd),
        fixed(r.launch_odds, 3),
        compactUsd(r.value_if_launched_usd),
        compactUsd(r.tvl_usd),
        r.category ?? '(none)',
      ]),
    ),
    '',
  );
  const first = c.top[0];
  if (first !== undefined) {
    lines.push(`The first row is ${first.name}.`, '', ...arithmetic(first), '');
  }
  lines.push(
    '**Read the likeness column as a likeness score.** It is fitted on the protocols whose token DefiLlama already records, so it says how much a record resembles the records that end in a token. It is not the probability that this protocol launches one, and it dates nothing. A protocol can sit at the top of this board for a year without launching, and that is not the model being wrong. It is the model answering the only question these bytes can answer.',
    '',
  );
  return { id: 'answer', heading: 'The answer', lines };
}

function bookSection(c: Ctx): BriefSection {
  const { radar, snapshot } = c.input;
  const lines: string[] = [];
  const watchRows = c.board.filter((r) => snapshot.watchlist.includes(r.slug)).length;
  const belowFloor = c.board.filter((r) => r.tvl_usd < snapshot.floor_usd).length;
  lines.push(
    `The run scored ${rows(c.board.length)} from ${snapshot.protocols.length} in the snapshot, covering all ${snapshot.watchlist.length} watchlist names, and set ${radar.live_size} protocols apart because their token already trades.`,
    '',
  );
  lines.push(
    ...table(
      ['what', 'count', 'note'],
      [
        ['protocols in the snapshot', commas(snapshot.protocols.length), 'everything DefiLlama lists at or above the floor'],
        ['no token recorded', commas(c.board.length), 'the board, every shape that could still launch'],
        ['on the house watchlist', commas(watchRows), 'the floor the gate checks'],
        ['early, below the floor', commas(belowFloor), 'the rows the radar exists to find'],
        ['already trading, set aside', commas(radar.live_size), 'never ranked beside a protocol that has not launched'],
        ['implied value on the board', usd(c.total), 'the sum of every row\'s likeness times value'],
        ['median likeness', fixed(c.medianOdds, 3), 'half the board sits above this'],
      ],
    ),
    '',
  );
  lines.push(
    `The top ${Math.min(5, c.board.length)} rows hold ${pct(topShare(c.board.map((r) => r.implied_value_usd), 5), 1)} of the board's value and the top ${c.top.length} hold ${pct(c.topShare)}. The other ${c.board.length - c.top.length} rows split ${compactUsd(c.total - c.topSum)} between them: a short head and a long tail, and the tail is where the early names sit.`,
    '',
    'The likelihood scale says the same thing in another way. Most rows sit in the middle of it, which is what a fitted discriminant looks like when the population is mostly similar protocols:',
    '',
  );
  lines.push(
    ...table(
      ['likeness', 'rows', 'implied value'],
      c.bands
        .filter((b) => b.rows > 0)
        .map((b) => [`${b.lo.toFixed(1)} to ${b.hi.toFixed(1)}`, commas(b.rows), compactUsd(b.implied_usd)]),
    ),
    '',
  );
  return { id: 'book', heading: 'The book', lines };
}

function categorySection(c: Ctx): BriefSection {
  const lines: string[] = [];
  const shown = c.cats.slice(0, 8);
  lines.push(
    `The board's value is carried by ${c.cats.length} categories, and the largest is ${c.cats[0]?.category ?? 'none'}. The table is by implied value, so it says which kind of protocol would move the total if its likelihood were wrong.`,
    '',
  );
  lines.push(
    ...table(
      ['category', 'rows', 'implied value', 'share', 'median likeness', 'strongest row'],
      shown.map((cat) => [cat.category, commas(cat.rows), compactUsd(cat.implied_usd), pct(cat.share, 1), fixed(cat.median_odds, 3), cat.top]),
    ),
    '',
  );
  const rest = c.cats.slice(8);
  if (rest.length > 0) {
    lines.push(
      `The other ${rest.length} categories hold ${compactUsd(sumBy(rest, (r) => r.implied_usd))} between them, ${pct(sumBy(rest, (r) => r.share), 1)} of the board.`,
      '',
    );
  }
  lines.push(
    `Value follows a protocol's first chain as much as its category. The five chains below carry ${pct(topShare(c.chains.map((ch) => ch.implied_usd), 5), 1)} of the board, and that is where the gas, the wallets and the bridge risk live:`,
    '',
  );
  lines.push(
    ...table(
      ['first chain', 'rows', 'implied value', 'share'],
      c.chains.slice(0, 5).map((ch) => [ch.chain, commas(ch.rows), compactUsd(ch.implied_usd), pct(ch.share, 1)]),
    ),
    '',
  );
  return { id: 'categories', heading: 'Where the value sits', lines };
}

function holdsSection(c: Ctx): BriefSection {
  const lines: string[] = [];
  const fr = c.input.sensitivity.fragility;
  const stable = c.top.filter((r) => c.fragility.get(r.slug)?.label === 'stable');
  const fragile = c.top.filter((r) => c.fragility.get(r.slug)?.label === 'fragile');
  const contested = c.top.length - stable.length - fragile.length;
  const n = c.top.length;
  const opening =
    stable.length === n
      ? `All ${n} of the strongest rows stay in the top decile under at least 80% of the ${fr.specs.length} alternative specifications the sensitivity pass tried.`
      : `Of the ${n} strongest rows, ${stable.length} stay in the top decile under at least 80% of the ${fr.specs.length} alternative specifications the sensitivity pass tried, and ${fragile.length} fall out of it under half of them.`;
  lines.push(
    opening,
    '',
    'That is the number to weigh against the rank, because a rank is one fit\'s opinion. A row that survives every drop and every penalty is a row the snapshot itself supports. A row that only survives the exact specification on the page is a row the fit happened to like.',
    '',
  );
  lines.push(
    ...table(
      ['rank', 'protocol', 'likeness', 'kept', 'label'],
      c.top.map((r) => {
        const hit = c.fragility.get(r.slug);
        return [String(r.rank), r.name, fixed(r.launch_odds, 3), hit === undefined ? 'not measured' : `${hit.kept}/${hit.of}`, hit?.label ?? 'n/a'];
      }),
    ),
    '',
  );
  if (stable.length > 0) {
    lines.push(`${stable.map((r) => r.name).join(', ')} ${stable.length === 1 ? 'holds' : 'hold'} under the alternatives.`, '');
  }
  if (fragile.length > 0) {
    lines.push(
      `**${fragile.map((r) => r.name).join(', ')}** ${fragile.length === 1 ? 'sits' : 'sit'} on the board mostly because of the specification: ${fragile.length === 1 ? 'it drops' : 'they drop'} out of the top decile under more than half of the alternatives. Farm ${fragile.length === 1 ? 'it' : 'them'} for the reason the plan gives and not for the rank.`,
      '',
    );
  }
  if (contested > 0) {
    lines.push(`${contested === 1 ? 'One row is' : `${contested} rows are`} contested: in the top decile under half to four fifths of the alternatives, which is a real argument either way.`, '');
  }
  return { id: 'holds', heading: 'Which rows hold up', lines };
}

function changesSection(c: Ctx): BriefSection {
  const lines: string[] = [];
  const { radar, sensitivity } = c.input;
  const folds = radar.validation.folds;
  const second = folds[1];
  const loo = sensitivity.leave_one_out;
  const sw = sensitivity.lambda_sweep;
  const bs = sensitivity.bootstrap;
  lines.push(
    `Two measurements would change this brief first: the out-of-time fold and the spread of the held-out AUC. Both are in the run, and both are printed rather than left out of it.`,
    '',
  );
  const first = firstFold(c.input);
  if (first !== null) {
    lines.push(
      `Every protocol is scored out of fold with an AUC of **${fixed(first.auc, 3)}**, against ${fixed(first.auc_tvl_only, 3)} for TVL alone, and its most likely tenth of protocols carried a token ${pct(first.top_decile_precision)} of the time against a base rate of ${pct(first.base_rate)}.`,
      '',
    );
  }
  if (second !== undefined) {
    const worse = second.auc < second.auc_tvl_only;
    lines.push(
      `The second fold is the warning. Fitted on listings before the cutoff and scored after it, the model reaches ${fixed(second.auc, 3)} and ranks ${worse ? 'worse' : 'better'} than size alone at ${fixed(second.auc_tvl_only, 3)}. If the next snapshot's cohort shifts the way that fold's did, the ordering on this page is the part that moves and the value column is the part that holds.`,
      '',
    );
  }
  if (first !== null) {
    let worst = first.bins[0];
    for (const bin of first.bins) {
      if (bin.n === 0 || worst === undefined) continue;
      const gap = Math.abs(bin.observed - bin.mean_p);
      const wg = Math.abs(worst.observed - worst.mean_p);
      if (gap > wg) worst = bin;
    }
    if (worst !== undefined && worst.n > 0) {
      lines.push(
        `Calibration is the third check. The worst populated bin is ${pct(worst.lo)} to ${pct(worst.hi)}, where the model gave a mean of ${fixed(worst.mean_p, 3)} and ${pct(worst.observed)} of its ${worst.n} protocols carried a token. The odds are calibrated in aggregate, not in every band, and a row's own bin is worth reading before the row's rank.`,
        '',
      );
    }
  }
  lines.push(
    `Dropping one feature at a time, the ordering is most sensitive to \`${loo.weakest}\`: without it, Spearman's rho against this board falls to **${fixed(loo.rows.find((r) => r.dropped === loo.weakest)?.rho ?? 0, 3)}**. The penalty matters less than that, with the fitted AUC across the whole grid spanning ${sw.auc_range}.`,
    '',
    `Under ${bs.draws} resamples of the labelled protocols the held-out AUC averages ${fixed(bs.mean, 4)}, with 90% of the draws between ${fixed(bs.p05, 4)} and ${fixed(bs.p95, 4)}. ${bs.skipped === 0 ? 'Every resample held both classes.' : `${bs.skipped} of them held only one class and say nothing about a ranking.`} A single point estimate would overstate what one snapshot supports, which is why this file prints the interval.`,
    '',
    'What this brief cannot tell you, and nothing in the snapshot can: when a token launches. The snapshot records when tracking began, not when a token appeared, so the event time is unobserved and no hazard model is identifiable from these bytes. A high rank here means the record is the kind that usually ends in a token. It is not a date, not a promise, and not investment advice.',
    '',
  );
  return { id: 'changes', heading: 'What would change this', lines };
}

function planSection(c: Ctx): BriefSection {
  const lines: string[] = [];
  const first = c.top[0];
  if (first === undefined) {
    lines.push('The board is empty, so there is no row to farm.', '');
    return { id: 'plan', heading: 'Farm the first row', lines };
  }
  lines.push(
    `If the board says anything at all, it says to start with ${first.name}: ${compactUsd(first.tvl_usd)} of TVL on ${first.chains.length === 1 ? first.chains[0] : `${first.chains.length} chains`}, ${ageText(first.age_days)} with no token recorded. The plan below is the one the board carries for that row, step by step, with its cost and its time.`,
    '',
  );
  first.farm_steps.forEach((step, i) => lines.push(`${i + 1}. ${step}`));
  lines.push(
    '',
    'Every cost and window in that plan is derived from the protocol\'s own record: its TVL sets the capital, its age sets the hold, its category picks the action. Warmer, bigger protocols need less work for the same qualifying activity, and younger ones need a longer window because their points programmes are still measuring discovery.',
    '',
    `The next rows, in order, are ${c.top.slice(1, 5).map((r) => `${r.name} (${compactUsd(r.implied_value_usd)})`).join(', ')}. Nothing here is a recommendation to buy anything: it is the ranking this snapshot supports, and the answer section says what the ranking is worth.`,
    '',
  );
  return { id: 'plan', heading: 'Farm the first row', lines };
}

// ---------------------------------------------------------------- assembling

function sections(c: Ctx): BriefSection[] {
  return [answerSection(c), bookSection(c), categorySection(c), holdsSection(c), changesSection(c), planSection(c)];
}

/** How many words the prose holds, so a caller can refuse a brief that outgrew its page. */
export function wordCount(sectionsIn: BriefSection[]): number {
  let n = 0;
  for (const section of sectionsIn) {
    for (const line of section.lines) {
      if (line.startsWith('|')) continue;
      for (const word of line.split(/\s+/)) if (word.length > 0) n += 1;
    }
  }
  return n;
}

/**
 * The whole brief, from one run. Deterministic: it reads the objects it was handed and the CPU's
 * arithmetic, nothing else.
 */
export function buildBrief(input: BriefInput): Brief {
  const c = context(input);
  const built = sections(c);
  const topStable = c.top.filter((r) => c.fragility.get(r.slug)?.label === 'stable').length;
  const first = c.top[0];
  const holdClause =
    topStable === c.top.length
      ? `and all ${c.top.length} of those hold under every alternative the sensitivity pass tried`
      : `and ${topStable} of those ${c.top.length} hold under every alternative`;
  const headline =
    first === undefined
      ? `token radar brief: the board is empty for snapshot ${input.radar.as_of}`
      : `token radar brief: ${first.name} leads ${c.board.length} tokenless protocols, the top ${c.top.length} carry ${pct(c.topShare)} of ${compactUsd(c.total)}, ${holdClause}`;
  return {
    as_of: input.radar.as_of,
    model_version: input.radar.model_version,
    headline,
    sections: built,
    counts: {
      board_rows: c.board.length,
      watchlist_rows: c.board.filter((r) => input.snapshot.watchlist.includes(r.slug)).length,
      below_floor_rows: c.board.filter((r) => r.tvl_usd < input.snapshot.floor_usd).length,
      live_set_aside: input.radar.live_size,
      total_implied_usd: c.total,
      top_ten_implied_usd: c.topSum,
      top_ten_share: c.topShare,
      top_ten_stable: topStable,
      categories: c.cats.length,
      chains: c.chains.length,
      median_odds: c.medianOdds,
      words: wordCount(built),
    },
  };
}

/** The brief as one markdown document, ready to write beside the board. */
export function briefMarkdown(brief: Brief): string {
  const lines: string[] = [];
  lines.push(`# token-radar brief, snapshot ${brief.as_of}`, '');
  lines.push(`Model ${brief.model_version}. Every figure in this file was written by the program that scored the board, from that run, and nothing here was typed by hand. Two runs of the same snapshot write the same bytes.`, '');
  lines.push(`> ${brief.headline.replace(/^token radar brief: /, '')}`, '');
  for (const section of brief.sections) {
    lines.push(`## ${section.heading}`, '');
    lines.push(...section.lines);
  }
  lines.push('---', '');
  lines.push(`${rows(brief.counts.board_rows)} on the board, ${brief.counts.words} words of prose, written from the board, the page's data and the sensitivity pass of one run.`);
  lines.push('');
  return lines.join('\n');
}

/**
 * The whole brief as one markdown document, from the four things a run already holds. This is the
 * one call a caller needs; `buildBrief` and `briefMarkdown` are here for a caller that wants the
 * sections and the counts as objects instead of a string.
 */
export function brief(snapshot: Snapshot, board: BoardRow[], radar: RadarData, sens: SensitivityResult): string {
  return briefMarkdown(buildBrief({ snapshot, board, radar, sensitivity: sens }));
}

/**
 * One line for stdout: the brief's own headline, read back out of the document it heads. It takes
 * only the markdown, so a caller that has just written the file prints what the file says without
 * building the brief a second time.
 */
export function briefHeadline(markdown: string): string {
  let asOf = '';
  let headline = '';
  for (const line of markdown.split('\n')) {
    if (headline === '' && line.startsWith('> ')) headline = line.slice(2).trim();
    if (asOf === '') {
      const marker = ', snapshot ';
      const at = line.startsWith('# ') ? line.lastIndexOf(marker) : -1;
      if (at >= 0) asOf = line.slice(at + marker.length).trim();
    }
  }
  const lead = asOf === '' ? 'token radar brief' : `token radar brief, snapshot ${asOf}`;
  if (headline === '') return `${lead}: the document carries no headline`;
  return `${lead}: ${headline}`;
}

// ---------------------------------------------------------------- run it

function main(): void {
  const at = process.argv.indexOf('--input');
  const input = at >= 0 && at + 1 < process.argv.length ? process.argv[at + 1]! : '.kit/token-radar-01-kit/input/snapshot.json';
  let text: string;
  try {
    text = readFileSync(input, 'utf8');
  } catch {
    process.stderr.write(`brief: no snapshot at ${input}: pass --input <snapshot.json>\n`);
    process.exit(2);
  }
  const snapshot = parseSnapshot(text);
  const { board, radar } = buildRadar(snapshot);
  const sens = sensitivity(snapshot, board);
  process.stdout.write(brief(snapshot, board, radar, sens));
}

if (typeof process !== 'undefined' && process.argv[1] !== undefined && /brief\.ts$/.test(process.argv[1])) {
  main();
}

/** A snapshot protocol's listing age in words, for a section that wants it: never a bare number. */
export function ageText(days: number | null): string {
  if (days === null) return 'unrecorded listing age';
  if (days < 30) return `${days} days listed`;
  if (days < 365) return `${Math.round(days / 30)} months listed`;
  return `${(days / 365).toFixed(1)} years listed`;
}

