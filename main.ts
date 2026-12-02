// A working token-radar-01 entry (Node 22, standard library only).
//
// The program reads the sealed snapshot from /input/snapshot.json (or --input <file|dir>), scores every
// pre-token protocol with the model in lib/model.ts, writes the ranked board to /output/board.json, and
// copies this repository's dashboard/ and screenshots/ to /output. Last, it writes /output/dossier.json,
// the summary the judge reads, with the vendored make.fun library.
//
// The dashboard is a static page, no framework and no network: dashboard/index.html, dashboard/app.css
// and dashboard/app.js read /output/data.js, which this program writes from the same board. A starting
// point, not a winner: it covers the watchlist, states the model and gives every protocol a farm plan.
// Change the model, the page or the plan; keep the gate's shape.
//
// Outside the grader's container, MAKEFUN_OUTPUT_DIR stands in for /output:
//   mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input ../input/snapshot.json

import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { boardIssue, buildRadar, dataScript, parseSnapshot, type RadarData } from './lib/model.ts';
import { sensitivity, sensitivityMarkdown } from './lib/sensitivity.ts';
import { brief, briefHeadline } from './lib/brief.ts';
import { buildDossier } from './vendor/makefun-board.ts';

const here = fileURLToPath(new URL('.', import.meta.url));

/** The scorer's own caps (reference/gate.json): the text cap shapes the bytes, the rest refuse. */
const TEXT_MAX_BYTES = 65_536;
const SCREENSHOT_CAPS = { max: 4, max_bytes: 524_288 };
const IMAGE_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;

/** --name <value> out of the arguments, or the fallback. */
function arg(name: string, fallback: string): string {
  const at = process.argv.indexOf(`--${name}`);
  if (at >= 0 && at + 1 < process.argv.length) return process.argv[at + 1]!;
  const withEquals = process.argv.find((a) => a.startsWith(`--${name}=`));
  return withEquals === undefined ? fallback : withEquals.slice(name.length + 3);
}

const inputArg = arg('input', '/input');
const inputFile = inputArg.endsWith('.json') ? inputArg : join(inputArg, 'snapshot.json');
if (!existsSync(inputFile)) {
  process.stderr.write(`token radar: no snapshot at ${inputFile}: pass --input <snapshot.json|directory> or mount the sealed /input\n`);
  process.exit(2);
}
const out = arg('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');

const snapshot = parseSnapshot(readFileSync(inputFile, 'utf8'));
const { board, radar } = buildRadar(snapshot);
const issue = boardIssue(board, snapshot);
if (issue !== null) {
  process.stderr.write(`token radar: the model wrote a board the gate refuses: ${issue}\n`);
  process.exit(1);
}

mkdirSync(out, { recursive: true });
writeFileSync(join(out, 'board.json'), `${JSON.stringify({ rows: board })}\n`);
writeFileSync(join(out, 'data.js'), dataScript(radar));

/** Copy one directory's regular files into `to`, skipping names that start with a dot. */
function copyFiles(from: string, to: string): string[] {
  if (!existsSync(from)) return [];
  mkdirSync(to, { recursive: true });
  const copied: string[] = [];
  for (const name of readdirSync(from)) {
    if (name.startsWith('.')) continue;
    const path = join(from, name);
    if (!statSync(path).isFile()) continue;
    copyFileSync(path, join(to, name));
    copied.push(name);
  }
  return copied;
}

/**
 * dashboard/model.md: the model's own measurements, written from the run rather than typed by hand, so
 * the dossier's text carries the held-out numbers and not just the code that renders them.
 */
function modelNote(radar: RadarData): string {
  const v = radar.validation;
  const pctOf = (n: number): string => `${(n * 100).toFixed(0)}%`;
  const lines: string[] = [
    '# The model, measured',
    '',
    `Snapshot ${radar.as_of}. Model ${radar.model_version}. Every figure below is written by the program`,
    'that writes the board, from that run: nothing here is typed by hand.',
    '',
    '## The rank',
    '',
    '    implied_value = launch_odds x value_if_launched',
    '',
    '`value_if_launched` is the protocol\'s TVL times the median market-cap-to-TVL multiple of the launched',
    'protocols in its category, times a damped seven-day growth adjustment and a small breadth bonus.',
    '`launch_odds` is a logistic regression fitted on the snapshot\'s own protocols, one row per candidate,',
    'labelled 1 when the protocol records a token and 0 when it records none. Read the number as a',
    '**likeness score**: it says how much a protocol\'s record resembles the records that carry a token.',
    'It is not the probability that this protocol launches a token, and it does not date a launch. The',
    'page labels the column that way and says so in the same words.',
    '',
    `## Coefficients, fitted on ${v.fitted_on} candidate protocols (${v.positives} with a token)`,
    '',
    '| feature | what it is | slope |',
    '| --- | --- | --- |',
    ...v.coefficients.map((c) => `| \`${c.feature}\` | ${c.meaning} | ${c.beta > 0 ? '+' : ''}${c.beta.toFixed(3)} |`),
    '',
    `Intercept ${v.intercept.toFixed(3)}. Features are standardised per fold; the penalty is L2 with lambda`,
    `${radar.model.odds_l2}, the intercept unpenalised. Fitted by Newton-Raphson on ${v.fitted_on} rows and ${v.coefficients.length} parameters.`,
    '',
    '## Held-out folds',
    '',
    '| fold | fitted on | scored on | base rate | AUC | AUC by TVL alone | Brier | Brier at the base rate | top decile |',
    '| --- | --- | --- | --- | --- | --- | --- | --- | --- |',
    ...v.folds.map((f) =>
      `| ${f.split} | ${f.train_n} | ${f.test_n} | ${pctOf(f.base_rate)} | **${f.auc.toFixed(3)}** | ${f.auc_tvl_only.toFixed(3)} | ${f.brier.toFixed(3)} | ${f.brier_base.toFixed(3)} | ${pctOf(f.top_decile_precision)} (x${f.top_decile_lift.toFixed(2)}) |`,
    ),
    '',
    'The first fold is the number to read for this board: every protocol is scored by a model that never saw',
    'it. The split is drawn by a hash of the slug, so two runs of the program measure the same rows.',
    '',
  ];
  const second = v.folds[1];
  if (second !== undefined) {
    // The comparison is read off the fold's own numbers, so the warning cannot say the wrong thing if a
    // later snapshot moves the model either side of its baseline.
    const worse = second.auc < second.auc_tvl_only;
    lines.push(
      `The second fold is the warning: fit on listings before the cutoff and scored after it, the model ranks ${worse ? 'worse' : 'better'} than size alone (AUC ${second.auc.toFixed(3)} against ${second.auc_tvl_only.toFixed(3)}), because within one listing cohort the other features are nearly constant and the prior itself moves. The page prints both folds rather than hiding the second.`,
      '',
    );
  }
  const first = v.folds[0];
  if (first !== undefined) {
    lines.push('## Calibration of the out-of-fold odds', '', '| odds given | protocols | mean odds | carried a token |', '| --- | --- | --- | --- |');
    for (const b of first.bins) {
      if (b.n === 0) continue;
      lines.push(`| ${pctOf(b.lo)}–${pctOf(b.hi)} | ${b.n} | ${pctOf(b.mean_p)} | ${pctOf(b.observed)} |`);
    }
    lines.push('');
  }
  lines.push(
    '## What it is not',
    '',
    'The snapshot records the day tracking began, not the day a token launched, so the event time of a',
    'launch is unobserved and a hazard model is not identifiable from these bytes. This is a discriminant:',
    'the number says a protocol\'s record is the kind that usually ends in a token. For a protocol that',
    'records none, that is what makes it early. So the board\'s `launch_odds` is a likeness score, not a',
    'launch probability. It is not a promise, not a date, and not investment advice.',
    '',
  );
  return lines.join('\n');
}

copyFiles(join(here, 'dashboard'), join(out, 'dashboard'));

// The model note says what the model measures; lib/sensitivity.ts asks it the ruder questions — does the
// ranking survive a dropped feature, another penalty, another resample — and its report goes in after.
const sensitivityReport = sensitivity(snapshot, board);
writeFileSync(join(out, 'dashboard', 'model.md'), `${modelNote(radar)}\n${sensitivityMarkdown(sensitivityReport)}`);

// The brief is the run in words: one page, six sections, written from the board, the page's data and
// the sensitivity pass above. It goes inside dashboard/ beside model.md, because the dossier's text
// shows the source whole and stops at 65,536 bytes: the two notes and the page fit, with room to spare.
const briefText = brief(snapshot, board, radar, sensitivityReport);
writeFileSync(join(out, 'dashboard', 'brief.md'), briefText);
const shots = copyFiles(join(here, 'screenshots'), join(out, 'screenshots'));
if (shots.length < 3) {
  process.stderr.write(`token radar: screenshots/ holds ${shots.length} image${shots.length === 1 ? '' : 's'}: hand in 3, the board, a detail view and a filtered view\n`);
  process.exit(1);
}
for (const name of shots) {
  if (!IMAGE_NAME.test(name)) {
    process.stderr.write(`token radar: screenshots/${name}: a name is letters, digits and . _ -, 1 to 128 characters\n`);
    process.exit(1);
  }
}

// The dossier is written last: the scorer rebuilds it from this /output and compares bytes.
writeFileSync(join(out, 'dossier.json'), buildDossier(out, { text_max_bytes: TEXT_MAX_BYTES, screenshots: SCREENSHOT_CAPS, dashboard: { max_files: 400, max_bytes: 4_194_304 } }));

process.stdout.write(
  `${briefHeadline(briefText)}\n` +
    `token radar: sensitivity: bootstrap AUC ${sensitivityReport.bootstrap.mean.toFixed(3)} (${sensitivityReport.bootstrap.p05.toFixed(3)}-${sensitivityReport.bootstrap.p95.toFixed(3)}), ${sensitivityReport.fragility.counts.stable} stable, ${sensitivityReport.fragility.counts.contested} contested and ${sensitivityReport.fragility.counts.fragile} fragile rows\n` +
    `token radar: ${snapshot.protocols.length} protocols, ${snapshot.watchlist.length} on the watchlist, ${board.length} rows scored (${radar.early_size} early, ${radar.live_size} live set aside)\n` +
    `token radar: wrote ${join(out, 'board.json')}, ${join(out, 'data.js')}, ${join(out, 'dashboard')} with model.md and brief.md, ${join(out, 'screenshots')} (${shots.length} images) and ${join(out, 'dossier.json')} (${radar.validation.folds.length} held-out folds, best AUC ${Math.max(...radar.validation.folds.map((f) => f.auc)).toFixed(3)})\n`,
);
