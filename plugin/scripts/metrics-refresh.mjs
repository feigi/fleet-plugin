#!/usr/bin/env node
// The run's metrics duties: widen a member-outcomes corpus written before its
// latest columns, then write the cost report.
//
//   metrics-refresh.mjs [--repo <dir>]
//
//   --repo   the one directory whose `.fleet/` and `docs/metrics/` the duties read
//            and write; default the repository the cwd is in, split in two: the
//            workspace's `.fleet/` and the main checkout's work tree's
//            `docs/metrics/`. They are one directory in an ordinary checkout and
//            two for a submodule, whose `.fleet/` is in its git dir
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
// naming the file, and the file is left as it was; the cost report after it does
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
// COST REPORT. Last, once the widen has not failed, at phase 0 and at close-out
// alike: a failed widen ends the run before it, and the old file stays.
// `cost-report.mjs`'s report is built in-process from
// `docs/metrics/member-outcomes.tsv` and `tier-outcomes.tsv` and GitHub's
// merged state, and written to `.fleet/cost-report.json` with its
// `computed_at`, through a temp file and a rename. A checkout whose
// `docs/metrics/` lacks either TSV skips it with a line naming the file. It is
// not one of the duties: it never sets the exit status. An error prints
// `metrics-refresh: cost report: failed — <why>` and leaves the old file in
// place.
//
// One `metrics-refresh: <duty>: …` line per duty on stdout. Exit 0 when the
// widen did not fail; 1 when it failed — named on stderr and safe to run again;
// 2 on a usage error. The cost report never sets the exit status.

import { existsSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { makeDie, defineFlags } from "./arg.mjs";
import { resolveMainCheckout } from "./main-checkout.mjs";
import { isCLI } from "./is-cli.mjs";
import { COLUMNS as MEMBER_COLUMNS, ENDINGS, isImplementer } from "./member-outcomes.mjs";
import { COST_REPORT_FILE, buildCostReport, writeCostReport } from "./cost-report.mjs";
import { REPORT_STATUSES } from "./report-files.mjs";

const NAME = "metrics-refresh";
const MEMBERS = join("docs", "metrics", "member-outcomes.tsv");
const TIERS = join("docs", "metrics", "tier-outcomes.tsv");
const COST_REPORT = join(".fleet", COST_REPORT_FILE);

const say = (line) => process.stdout.write(`${NAME}: ${line}\n`);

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
  const F = defineFlags(die, { flags: { repo: "value" } });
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
  try {
    widenMemberOutcomes(dirs);
  } catch (e) {
    process.stderr.write(`${NAME}: member-outcomes failed: ${e.message}\n`);
    process.exitCode = 1;
    return;
  }
  costReport(dirs);
}

if (isCLI(import.meta.url)) main();
