#!/usr/bin/env node
// The run's metrics duties that keep the router's inputs current: move the
// pending ticket-features rows into the tracked corpus, widen a member-outcomes
// corpus written before its latest columns, refresh the cost guard over it, then
// write the Fit beside that guard.
//
//   metrics-refresh.mjs [--repo <dir>] [--no-fit] [--model-roles <path>] [--catalog <path>]
//
//   --repo   the one directory whose `.fleet/` and `docs/metrics/` the duties read
//            and write; default the repository the cwd is in, split in two: the
//            workspace's `.fleet/`, where the router script appends its pending
//            rows, and the main checkout's work tree's `docs/metrics/`. They are
//            one directory in an ordinary checkout and two for a submodule,
//            whose `.fleet/` is in its git dir
//   --no-fit the duties only, no Fit: close-out passes it, so a run computes
//            one Fit, at its phase 0, and each close-out's rows route the next run
//   --model-roles, --catalog
//            the files holding `modelRoles` and omp's model catalog, read in
//            place of omp's own, as for `ticket-router.mjs route`; the Fit
//            reads them to count the starting Cells the install runs
//
// DRAIN. `ticket-router.mjs route` appends one row per Pull to
// `.fleet/ticket-features.pending.tsv`; this moves them into
// `docs/metrics/ticket-features.tsv`, deduped on `session` + `agent`, and
// deletes the pending file. A crash between the write and the delete leaves
// rows the next drain finds already there, so a second run changes nothing.
// A corpus written before a column the pending file carries — one the row
// grammar names, `parent`, `named_paths`, `named_lines`, `dirs`,
// `title`, `plugin_version` or `assignment_prob` — gains that column, blank on every row it
// already holds. A pending file begun before one of them drains its rows
// blank in it. A pending file an older plugin began may carry `objective`, a
// retired column: a corpus that has it keeps it, and the pending rows' values
// go in; one that lacks it does not gain it, and the values are dropped.
// A pending file that is empty, or blank lines only, is removed with its own
// line: an append created it and never wrote.
// The drain takes no lock by design: it assumes only the run's controller
// appends to the pending file and drains it, serially, so nothing appends
// between the read and either unlink. One controller per checkout is the
// rule, but phase 0 refuses a second one at its ledger rotation, which runs
// after its drain step, so a second controller's drain is not guarded.
//
// MEMBER-OUTCOMES WIDEN. `member-outcomes.mjs` refuses a row that is not exactly
// as wide as its current columns, so a consumer's `docs/metrics/member-outcomes.tsv`
// written before `ending`, `dispatch_model` or `work_s` shipped (20, 21 or 22
// columns; the file has no header row, so width is all that tells) could not be
// read by phase 0, the close-out scrape or `tier-outcomes.mjs append`. This
// appends the missing columns to every row, so every consumer widens at its next
// run start. Cells already there and the leading comments stay as written; an
// added cell is blank (unknown), except `ending` on an implementer's row, which
// is `unknown`, because blank there means "not an implementer". A file at the
// current width is not touched, so a second run changes nothing. Rows of any
// other width, rows of mixed widths and git conflict markers fail the duty,
// naming the file, and the file is left as it was; the cost guard after it does
// not run. So does a row whose cell breaks its column's grammar at the file's
// width (`run_date` blank or a date; the token, time, `turns` and `cost`
// columns blank or a non-negative decimal; `harness` omp or claude; `report`
// blank or a reportStatus() value; `ending` one of endingOf()'s values on an
// implementer's row, blank on any other), the failure naming the line and the
// leftmost column that breaks, with its value: a tab inside a cell on every
// row, or on the only one, makes the file look one column wider and moves each
// cell after it one column right. Its limit: a tab whose split halves still fit
// their columns' grammar is widened — a trailing tab in the last cell of a
// reviewer row is byte for byte a real row one column wider.
//
// COST GUARD. `pr-cost.mjs --guard` rewrites `.fleet/cost-guard.json`, which
// the router reads and fails closed without. It needs all three metrics TSVs;
// a workspace that lacks one has no corpus to guard yet (its first run), so the
// guard is skipped with a line naming the missing file and
// `.fleet/cost-guard.json` is left as it is. Its exit 3 (a cell tripped) and 4
// (no verdict yet — the baseline cell has too few merged PRs) are verdicts the
// router and `fleet-tick.mjs` consume, not failures; any other non-zero exit is.
//
// FIT. After the cost guard wrote a guard, and only then, the Router's fit
// (`ticket-router.mjs`'s fitTree) runs in-process over the working-tree TSVs
// the guard just read and the guard just written, with the starting table
// (`router-table.json` beside the scripts) as its prior. It
// writes the Fit, `.fleet/router-fit.json`, through a temp file and a rename:
// `computed_at`, `guard_computed_at` (the guard's own `computed_at`),
// `guard` (the guard it used, as the router reads it: its `computed_at`,
// `tripped`, per-Cell `n` and `window_start`), `tsv_blobs` (the git blob id of
// each TSV it read, keyed by path as the guard keys its own), `prior` (the
// starting table's `cells`, `classifier`, `splits` and `window_start`, and
// the install's `package.json` `version`), the
// fitted `table` and `gate`, the split gate's record: a digest of the Cells
// and Pulls it searched (`records`), the Pulls it scored and those it left
// out for want of a recorded assignment probability, the best split it found
// with its figures, `passed`, the inputs of the split that passed both its
// tests, and `stands`, those of the split that stands. `ticket-router.mjs
// route` routes by that `table`, read beside the guard; nothing commits the
// file. A split stands in the `table` once it has passed at two consecutive
// Fits on the same input or inputs, and is gone at the first Fit it fails;
// the next Fit reads the previous one's `gate` from the file this one
// replaces, which is all it carries forward. Burn-in holds until every
// starting Cell the install runs has its merged PRs, and the `table` records
// that set as `starting_cells`: the install is read as `ticket-router.mjs
// route` reads it — live, or from the files `--model-roles <path>` and
// `--catalog <path>` name — and a read that fails warns on stderr and counts
// all three starting Cells. The Fit is a pure function of the records, the
// guard, the prior, that set and that `gate`: the TSVs at the recorded blob
// ids, the guard, the prior and the recorded set fit to the same table again.
// So a Fit whose `records` are the previous one's is no look at the gate: it
// keeps that one's `passed` and `stands`, and a phase 0 run again over records
// that have not changed neither advances a split's count nor resets it. With
// no records it is the starting table's fit, as any other. It is called
// in-process because a fit has no verdict for an exit status to carry. It
// never fails the run: an error prints `metrics-refresh: fit: failed — <why>`,
// leaves the old file in place, so the run routes by the last Fit that
// computed, and leaves the exit status as the other duties set it. A Fit that
// failed is no look at the gate either: the old file's `gate` is still what
// the next Fit reads, so its count neither advances nor resets. That line
// stays on stdout: the cockpit reads it off the receipts' `metrics` step, and
// close-out's receipt keeps only stdout from a run that exits 0.
//
// COST REPORT. Last, once no duty has failed, at phase 0 and at close-out alike
// (`--no-fit` leaves it on): a failed duty ends the run before it, and the old
// file stays. `cost-report.mjs`'s report is built in-process from
// `docs/metrics/member-outcomes.tsv` and `tier-outcomes.tsv` and GitHub's
// merged state, and written to `.fleet/cost-report.json` with its
// `computed_at`, through a temp file and a rename. It reads none of the guard,
// the Fit or `ticket-features.tsv`, so a skipped guard or no Fit does not skip
// it. A checkout whose `docs/metrics/` lacks either TSV skips it with a line
// naming the file. Like the Fit it is not one of the duties: it never sets the
// exit status, and blocks neither the guard nor the Fit. An error prints
// `metrics-refresh: cost report: failed — <why>` and leaves the old file in
// place.
//
// One `metrics-refresh: <duty>: …` line per duty on stdout. Exit 0 when no
// duty failed; 1 when one failed — named on stderr, and the duties after
// it did not run (each is safe to run again); 2 on a usage error. Neither the
// Fit nor the cost report is one of those duties: they never set the exit status.

import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { makeDie, defineFlags } from "./arg.mjs";
import { gitEnv } from "./git-env.mjs";
import { resolveMainCheckout } from "./main-checkout.mjs";
import { isCLI } from "./is-cli.mjs";
import { COLUMNS as MEMBER_COLUMNS, ENDINGS, isImplementer, parseTsv as parseMemberTsv } from "./member-outcomes.mjs";
import { COST_REPORT_FILE, buildCostReport, writeCostReport } from "./cost-report.mjs";
import { DEFAULT_BASELINE_CELL } from "./ledger-grammar.mjs";
import { baselineIn } from "./phase0-receipt.mjs";
import { blobId } from "./pr-cost.mjs";
import { FEATURE_COLUMNS, RETIRED_COLUMNS, parseFeatures } from "./pull-attribution.mjs";
import { REPORT_STATUSES } from "./report-files.mjs";
import { readInstall } from "./baseline-cell.mjs";
import { DEFAULT_TABLE, FIT_FILE, INSTALL_PACKAGE, fitBaselineOf, fitTree, installVersion, readGuard, startingCellsOf, startingTableOf, validateTable } from "./ticket-router.mjs";
import { parseTierOutcomes } from "./tier-outcomes.mjs";
import { tripWords, trips } from "./trip-reasons.mjs";

const NAME = "metrics-refresh";
const PR_COST = fileURLToPath(new URL("./pr-cost.mjs", import.meta.url));
const PENDING = join(".fleet", "ticket-features.pending.tsv");
const FEATURES = join("docs", "metrics", "ticket-features.tsv");
const MEMBERS = join("docs", "metrics", "member-outcomes.tsv");
const TIERS = join("docs", "metrics", "tier-outcomes.tsv");
const CORPUS = [MEMBERS, TIERS, FEATURES];
const GUARD = join(".fleet", "cost-guard.json");
const FIT = join(".fleet", FIT_FILE);
const COST_REPORT = join(".fleet", COST_REPORT_FILE);
// pr-cost.mjs --guard: 0 no cell tripped, 3 a cell tripped, 4 no verdict yet —
// all three are verdicts its readers consume; anything else is a failure.
const GUARD_VERDICT_EXITS = new Set([0, 3, 4]);
const MAX_BUFFER = 64 * 1024 * 1024;

const say = (line) => process.stdout.write(`${NAME}: ${line}\n`);
const headerOf = (text) => String(text).split("\n").find((l) => l.trim() && !l.startsWith("#")).split("\t");
const pullKey = (r) => `${r.session}\0${r.agent}`;

// `text`, a features TSV, with `columns` appended: named on its header line, blank on each row.
function widen(text, columns) {
  let header = true;
  return text.split("\n").map((l) => {
    if (!l.trim() || l.startsWith("#")) return l;
    const added = header ? columns : columns.map(() => "");
    header = false;
    return [l, ...added].join("\t");
  }).join("\n");
}

// The first width a member-outcomes.tsv was ever written at that a later column widened: the
// width before `ending` shipped (merged 2026-10-22). Every width from it up to the current
// one is a file of this corpus written before the columns past that width existed.
const MEMBER_FIRST_WIDTH = MEMBER_COLUMNS.indexOf("ending");
const MEMBER_NAME_AT = MEMBER_COLUMNS.indexOf("member");

// The grammar of every member-outcomes column the widen checks, as [test(cell, cells), what it
// expected]. The free-text columns (`model`, `effort`, `member`, `agent`, `subagent_type`,
// `dispatch_model`) and `role` have none here, and neither does `work_s`: it is the current
// width's last column, so no width the widen reads reaches it. A blank `run_date` is unknown —
// rowsForSession() writes one when no transcript's mtime can be read, or every one is the epoch.
const DECIMAL = [(v) => /^(?:\d+(?:\.\d+)?)?$/.test(v), "blank or a non-negative decimal"];
const MEMBER_GRAMMAR = {
  run_date: [(v) => /^(?:\d{4}-\d{2}-\d{2})?$/.test(v), "blank or a YYYY-MM-DD date"],
  tokens_cache_create: DECIMAL, tokens_out: DECIMAL, wall_s: DECIMAL, turns: DECIMAL, tokens_in: DECIMAL,
  tokens_cache_read: DECIMAL, tokens_cache_write_1h: DECIMAL, cost: DECIMAL,
  harness: [(v) => v === "omp" || v === "claude", "omp or claude"],
  report: [(v) => v === "" || REPORT_STATUSES.includes(v), `blank or one of ${REPORT_STATUSES.join(", ")}`],
  ending: [
    (v, cells) => (isImplementer(cells[MEMBER_NAME_AT]) ? ENDINGS.has(v) : v === ""),
    "one of endingOf()'s values on an implementer's row, blank on any other",
  ],
};
// In column order, so a row that breaks several columns is refused naming the leftmost.
const MEMBER_CHECKED = Object.entries(MEMBER_GRAMMAR)
  .map(([c, [ok, what]]) => ({ c, at: MEMBER_COLUMNS.indexOf(c), ok, what }))
  .sort((a, b) => a.at - b.at);

// `text`, a member-outcomes TSV at an earlier width, at the current one, with the columns it
// lacks appended to every row. The file has no header row, so a row's width is the only thing
// that says which columns it holds; leading comments and every cell already there are kept.
// An appended cell is blank, which that file's own rule reads as unknown — except `ending` on
// an implementer's row, where blank means "not an implementer": that reads `unknown`. Rows of
// one width other than the current or an earlier one, and a file whose rows are not all of
// one width, throw: parseTsv's refusal to guess a row's columns stands, and this does not
// widen what it would not read. So does a row with a cell that breaks MEMBER_GRAMMAR for the
// column it sits in at that width, the error naming the leftmost such column: a tab inside a
// cell, on every row or the only one, makes a file look one column wider than it is and moves
// each cell after it one column right, where `agent` lands in `harness` and `cost` in
// `ending`. Its limit: a tab whose split halves still fit the grammar of the columns they land
// in is widened — a trailing tab in the last cell of a reviewer row is byte for byte a real row
// one column wider. A row ending in a CR (a CRLF file) is checked without that CR, and gains
// its cells before it, so the CR stays the row's last byte. A file with no rows comes back as
// `{ rows: 0 }`, and one already at the current width as null, unchecked: neither has anything
// to write.
function widenMembers(text) {
  const lines = text.split("\n");
  const rows = [];
  lines.forEach((l, i) => { if (l.trim() && !l.startsWith("#")) rows.push(i); });
  if (!rows.length) return { rows: 0 };
  const markerAt = rows.find((i) => /^(<{7}|={7}|>{7})( |\r?$)/.test(lines[i]));
  if (markerAt !== undefined) throw new Error(`git conflict marker — ${lines[markerAt].slice(0, 60)}`);
  const widths = [...new Set(rows.map((i) => lines[i].split("\t").length))].sort((a, b) => a - b);
  if (widths.length > 1) throw new Error(`rows of different widths (${widths.join(", ")}) — a file is written at one width`);
  const [width] = widths;
  if (width === MEMBER_COLUMNS.length) return null;
  if (width < MEMBER_FIRST_WIDTH || width > MEMBER_COLUMNS.length) {
    const row = lines[rows[0]];
    throw new Error(`malformed row: ${width} fields, expected ${MEMBER_COLUMNS.length} (or an earlier ${MEMBER_FIRST_WIDTH} to ${MEMBER_COLUMNS.length - 1}) — ${row.slice(0, 60)}`);
  }
  const checked = MEMBER_CHECKED.filter(({ at }) => at < width);
  const added = MEMBER_COLUMNS.slice(width);
  for (const i of rows) {
    const eol = lines[i].endsWith("\r") ? "\r" : "";
    const cells = lines[i].slice(0, lines[i].length - eol.length).split("\t");
    const bad = checked.find(({ at, ok }) => !ok(cells[at], cells));
    if (bad) {
      throw new Error(`line ${i + 1}: \`${bad.c}\` is ${JSON.stringify(cells[bad.at])}, expected ${bad.what}, read at ${width} columns`
        + ` — a tab inside a cell, or a hand edit, moves every cell after it one column — ${lines[i].slice(0, 60)}`);
    }
    lines[i] = [...cells, ...added.map((c) => (c === "ending" && isImplementer(cells[MEMBER_NAME_AT]) ? "unknown" : ""))].join("\t") + eol;
  }
  return { text: lines.join("\n"), width, rows: rows.length };
}

function widenMemberOutcomes({ tree }) {
  const file = join(tree, MEMBERS);
  if (!existsSync(file)) return say(`member-outcomes: skipped, ${MEMBERS} not found — no corpus to widen yet`);
  let widened;
  try {
    widened = widenMembers(readFileSync(file, "utf8"));
  } catch (e) {
    throw new Error(`${MEMBERS}: ${e.message}`);
  }
  if (widened === null) return say(`member-outcomes: already ${MEMBER_COLUMNS.length} columns`);
  if (widened.rows === 0) return say("member-outcomes: no rows to widen");
  writeFileSync(`${file}.tmp`, widened.text);
  renameSync(`${file}.tmp`, file);
  say(`member-outcomes: widened ${widened.rows} row${widened.rows === 1 ? "" : "s"} from ${widened.width} to ${MEMBER_COLUMNS.length} columns`);
}

function drain({ workspace, tree }) {
  const pending = join(workspace, PENDING);
  if (!existsSync(pending)) return say(`drain: nothing pending in ${PENDING}`);
  const pendingText = readFileSync(pending, "utf8");
  if (pendingText.trim() === "") {
    unlinkSync(pending);
    return say(`drain: ${PENDING} was empty — removed (an append created it and never wrote: crash or full disk)`);
  }
  let incoming;
  try {
    incoming = parseFeatures(pendingText);
  } catch (e) {
    throw new Error(`${PENDING}: ${e.message}`);
  }
  const target = join(tree, FEATURES);
  let text = existsSync(target) ? readFileSync(target, "utf8") : `${FEATURE_COLUMNS.join("\t")}\n`;
  const seen = new Set(parseFeatures(text).map(pullKey));
  const had = headerOf(text);
  const newer = headerOf(pendingText).filter((c) => !had.includes(c) && !RETIRED_COLUMNS.includes(c));
  const unknown = newer.filter((c) => !FEATURE_COLUMNS.includes(c));
  if (unknown.length) throw new Error(`${PENDING} carries ${unknown.join(", ")}, which ${FEATURES} has no column for`);
  if (newer.length) text = widen(text, newer);
  const header = [...had, ...newer];
  const added = [];
  for (const r of incoming) {
    if (seen.has(pullKey(r))) continue;
    seen.add(pullKey(r));
    added.push(header.map((c) => r[c] ?? "").join("\t"));
  }
  if (added.length || newer.length) {
    if (!text.endsWith("\n")) text += "\n";
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(`${target}.tmp`, `${text}${added.map((l) => `${l}\n`).join("")}`);
    renameSync(`${target}.tmp`, target);
  }
  unlinkSync(pending);
  say(`drain: ${added.length} row${added.length === 1 ? "" : "s"} from ${PENDING} into ${FEATURES} (${incoming.length - added.length} already there)`);
}

// The guard file it wrote, parsed, or null when it skipped and wrote none. `baseline` is the run's Baseline Cell.
function costGuard({ workspace, tree }, baseline) {
  const missing = CORPUS.filter((f) => !existsSync(join(tree, f)));
  if (missing.length) {
    say(`cost guard: skipped, ${missing.join(", ")} not found — no corpus to guard yet; ${GUARD} left as it is`);
    return null;
  }
  const out = join(workspace, GUARD);
  const r = spawnSync(process.execPath, [PR_COST, "--guard", "--baseline-cell", baseline, "--out", out], {
    cwd: tree, encoding: "utf8", env: gitEnv(), maxBuffer: MAX_BUFFER,
  });
  if (!GUARD_VERDICT_EXITS.has(r.status)) {
    throw new Error(`pr-cost.mjs --guard exited ${r.error?.code ?? r.status ?? r.signal}: ${String(r.stderr ?? "").trim()}`);
  }
  const g = JSON.parse(readFileSync(out, "utf8"));
  const tripped = trips(g.tripped).map(tripWords);
  say(`cost guard: verdict ${g.verdict}${tripped.length ? ` (tripped: ${tripped.join(", ")})` : ""}, pr-cost.mjs exit ${r.status}; ${GUARD} computed ${g.computed_at}`);
  return g;
}

// What the last Fit that computed recorded of the split gate (its `gate`), or null where there is no such Fit to read:
// no file, one that will not parse, one written before the gate, or one computed under another Baseline Cell than
// `baseline`, the run's (a Fit that records none was computed under `slow-high`): a gate over another Cell's
// records says nothing of this one's. Any other failure to read the file throws, as a Fit that cannot read what it
// replaces cannot write it either.
function previousGate(workspace, baseline) {
  let text;
  try {
    text = readFileSync(join(workspace, FIT), "utf8");
  } catch (e) {
    if (e.code === "ENOENT") return null;
    throw e;
  }
  let fit;
  try {
    fit = JSON.parse(text);
  } catch {
    return null;
  }
  const table = validateTable(fit?.table);
  if (!(table instanceof Error) && fitBaselineOf(table) !== baseline) return null;
  return fit?.gate ?? null;
}

// The Fit over the working-tree TSVs in `tree` (default `workspace`: one directory in an ordinary checkout) and
// `written`, the guard file the guard duty just wrote (parsed), with the router table at `tablePath` as its
// prior, filled in for `baseline`, the run's Baseline Cell (`slow-high` when none is named), written to
// `.fleet/router-fit.json` in `workspace` through a temp file and a rename.
// Burn-in counts `startingCells`, the starting Cells the install runs — the whole starting set of
// `baseline` when none is named — which the Fit's `table` records. Throws on anything
// it cannot read, fit or write, before the rename, so the
// old file stays as it was: a Fit that throws is no look at the split gate,
// and the next one reads the gate the old file holds.
export function writeFit(workspace, written, { tree = workspace, tablePath = DEFAULT_TABLE, packagePath = INSTALL_PACKAGE, now = new Date(), baseline = DEFAULT_BASELINE_CELL, startingCells } = {}) {
  const guard = readGuard(written);
  if (guard === null) throw new Error(`${GUARD} is not a guard the router reads`);
  let prior;
  try {
    prior = validateTable(startingTableOf(JSON.parse(readFileSync(tablePath, "utf8")), baseline));
  } catch (e) {
    throw new Error(`cannot read the starting router table ${tablePath}: ${e.code ?? e.message}`);
  }
  if (prior instanceof Error) throw new Error(`${tablePath}: ${prior.message}`);
  const previous = previousGate(workspace, baseline);
  // Keyed by the path as the guard keys its own (pr-cost.mjs reads these, relative to the work tree).
  const tsvBlobs = {};
  const read = (rel, parse) => {
    const bytes = readFileSync(join(tree, rel));
    tsvBlobs[rel] = blobId(bytes);
    try { return parse(bytes.toString("utf8")); } catch (e) { throw new Error(`${rel}: ${e.message}`); }
  };
  const members = read(MEMBERS, parseMemberTsv);
  const verdicts = read(TIERS, parseTierOutcomes);
  const features = read(FEATURES, parseFeatures);
  const { table, gate } = fitTree({ prior, features, members, verdicts, guard, previous, baseline, startingCells });
  // The tree the gate grew is the one `route` will read it through.
  const valid = validateTable(table);
  if (valid instanceof Error) throw valid;
  const record = {
    computed_at: now.toISOString(),
    guard_computed_at: written.computed_at,
    guard: { computed_at: written.computed_at, tripped: guard.tripped, n: guard.n, shared: guard.shared, window_start: guard.window_start },
    tsv_blobs: Object.fromEntries(Object.entries(tsvBlobs).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))),
    prior: {
      version: installVersion(packagePath),
      cells: prior.cells,
      classifier: prior.classifier,
      splits: prior.splits,
      window_start: prior.window_start,
    },
    table,
    gate,
  };
  const file = join(workspace, FIT);
  writeFileSync(`${file}.tmp`, `${JSON.stringify(record, null, 2)}\n`);
  renameSync(`${file}.tmp`, file);
  return record;
}

// The Fit as the run calls it: only beside a guard the guard duty wrote, and
// never a failure of the run — its error is a line, and the exit stays as it was.
// `sources` name the files the install read takes in place of omp's own (ticket-router.mjs's
// readInstall): burn-in counts the starting Cells that install runs, the whole starting set of
// `baseline` when it cannot be read.
function fit({ workspace, tree }, written, sources, baseline) {
  if (written === null) return say(`fit: skipped, no guard written — ${FIT} left as it is`);
  const { install, why } = readInstall(sources);
  if (install === null) {
    process.stderr.write(`${NAME}: WARNING cannot read what this install runs: ${why} — burn-in counts every starting Cell of ${baseline}\n`);
  }
  let p;
  try {
    p = writeFit(workspace, written, { tree, baseline, startingCells: startingCellsOf(install, baseline) });
  } catch (e) {
    return say(`fit: failed — ${e.message}`);
  }
  say(`fit: fitted ${p.table.n_rows} Pull${p.table.n_rows === 1 ? "" : "s"}${p.table.burn_in ? ", in burn-in" : ""}; ${FIT} computed ${p.computed_at}`);
}

// Whether `path` exists: false only when it is not there, any other failure to look (EACCES) thrown.
function present(path) {
  try {
    statSync(path);
    return true;
  } catch (e) {
    if (e.code === "ENOENT") return false;
    throw e;
  }
}

// The cost report as the run calls it: never a failure of the run — its error is a line, and the exit stays as it
// was, the old file in place.
function costReport({ workspace, tree }) {
  try {
    const missing = [MEMBERS, TIERS].filter((f) => !present(join(tree, f)));
    if (missing.length) return say(`cost report: skipped, ${missing.join(", ")} not found — ${COST_REPORT} left as it is`);
    const r = writeCostReport(workspace, buildCostReport(tree));
    const merged = r.cells.reduce((s, c) => s + c.generations.reduce((t, g) => t + g.merged_prs, 0), 0);
    say(`cost report: ${merged} merged PR${merged === 1 ? "" : "s"}; ${COST_REPORT} computed ${r.computed_at}`);
  } catch (e) {
    say(`cost report: failed — ${String(e.message).split("\n")[0]}`);
  }
}

function main() {
  const die = makeDie(NAME);
  const F = defineFlags(die, { flags: { repo: "value", "no-fit": "bool", "model-roles": "value", catalog: "value" } });
  F.sweep();
  F.stray();
  let dirs;
  if (F.arg("repo") !== null) {
    const repo = resolve(F.arg("repo"));
    dirs = { workspace: repo, tree: repo };
  } else {
    const main = resolveMainCheckout();
    if (!main.ok) die(`cannot find the main checkout: ${main.why} — pass --repo <dir>`);
    dirs = { workspace: main.workspace, tree: main.root };
  }
  // The run's Baseline Cell, once: the receipt's, else the saved value, else `slow-high`.
  const baseline = baselineIn(join(dirs.workspace, ".fleet")).cell;
  let written = null;
  for (const [name, duty] of [["drain", drain], ["member-outcomes", widenMemberOutcomes], ["cost guard", costGuard]]) {
    try {
      const out = duty(dirs, baseline);
      if (duty === costGuard) written = out;
    } catch (e) {
      process.stderr.write(`${NAME}: ${name} failed: ${e.message}\n`);
      process.exitCode = 1;
      return;
    }
  }
  if (!F.has("no-fit")) fit(dirs, written, { modelRoles: F.arg("model-roles"), catalog: F.arg("catalog") }, baseline);
  costReport(dirs);
}

if (isCLI(import.meta.url)) main();
