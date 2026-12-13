#!/usr/bin/env node
// The cost report: what each merged PR cost and whether its review passed, by
// the implementer Cell that first took it, from the committed records and GitHub.
// It advises a human and decides nothing: no verdict, no exit status carries a
// finding, and nothing reads it to route. It reads none of the Router's records
// (`ticket-features.tsv`, `router-fit.json`, `cost-guard.json`) and applies none
// of the guard's filters: no Ruling gate, no attribution filter.
//
//   cost-report.mjs [--repo <dir>] [--json]
//
//   --repo   the directory whose `docs/metrics/` is read; default the main
//            checkout of the repository the cwd is in, as metrics-refresh.mjs
//   --json   the report as JSON, as `.fleet/cost-report.json` holds it (less its
//            `computed_at`), in place of the TSV
//
// THE UNIT is a merged PR with a member-outcomes.tsv implementer row (an
// `impl-<N>` member, retries `impl-<N>-b` included) whose `subagent_type` is
// `fleet-implementer-<cell>`, <cell> a Cell, and that names the PR in `pr`.
// `fleet-implementer-alt` names no Cell, and `fix-pr-<N>-b` is no implementer.
// The PR's Cell is the first such row's in dispatch order (the session, then
// `impl-<N>` before its retries); its generation is that row's `dispatch_model`,
// blank read as "not on record". A later such row at another Cell books to the
// same PR and counts it rescued, so a rescued PR books once, to its first Cell.
// A PR is merged when GitHub says so: `gh pr list` read through pr-cost.mjs's
// `readPrs` and `listPrSlice`, which refuse a slice they cannot prove whole.
//
// SPEND is the recorded `cost` of every omp row booked to the PR, merge-bot,
// memory and advisor rows aside:
//   - an implementer row whose `pr` is the PR;
//   - a member whose name carries the PR (`review-pr-<N>`, `fix-pr-<N>`,
//     `finisher-pr-<N>`, `finish-<N>`) or is a review fan-out specialist named
//     for it;
//   - a member nested under one of those, with its nearest booked ancestor.
// It is split by what that booked ancestor is: implementer, review (the review
// member and its fan-out), fix-applier, finisher, or other. A row whose
// `cost` is blank leaves its PR unpriced: that PR is counted, and left out of
// the $ figures, which carry the n they are over. A blank is never free.
// A row that repeats an earlier session's row in every column but `session`
// and `run_date` is that dispatch copied into the later session, not a second
// dispatch: it is booked once, as the earliest session's row.
//
// WORK TIME is CONTEXT.md's: the `work_s` summed over the PR's booked rows whose
// `agent` names no parent, a nested member adding nothing for its time lies
// inside its parent's. A PR with one of those blank is untimed and left out of
// the Work time figure, which carries its own n.
//
// NOT MERGED. The spend of work that merged nothing is a figure of its own per
// Cell, never folded into a generation's: every implementer row naming a Cell
// with no PR, with the members nested under it, and every PR closed unmerged,
// with all the spend booked to it, under the Cell of its first such row. A PR
// still open, or one GitHub's list does not hold, is counted in neither and
// named by its own count.
//
// FAIL RATE. A PR's Ruling is its newest `tier-outcomes.tsv` row with verdicts.
// It fails on `closed_own_ticket=no` or `minted_false_claim=yes`. The rate is
// the failing Rulings over the ruled merged PRs, `ruled` of the generation's
// merged PRs; a merged PR with no Ruling counts everywhere else and is out of
// its denominator.
//
// THE WINDOW opens at the earliest `run_date` of an omp implementer row naming a
// Cell. GitHub is read from the day the earliest such row's session opened (its
// id opens with its start time) to today: `run_date` is the day the session's
// newest transcript was written, which can fall days after a PR its implementer
// created. Figures are per Cell generation, newest first (by the session of the
// PR's first row), never pooled: points and counts only, no interval and no
// trend.

import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { makeDie, defineFlags } from "./arg.mjs";
import { canonicalMemberName } from "./compute-spend.mjs";
import { isCLI } from "./is-cli.mjs";
import { CELL } from "./ledger-grammar.mjs";
import { resolveMainCheckout } from "./main-checkout.mjs";
import { isImplementer, parseTsv as parseMemberTsv } from "./member-outcomes.mjs";
import { parseMemberName } from "./member-record.mjs";
import { listPrSlice, readPrs } from "./pr-cost.mjs";
import { EXCLUDED_MEMBER, lastSegment } from "./pull-attribution.mjs";
import { DATE, parseTierOutcomes, shortName } from "./tier-outcomes.mjs";

const NAME = "cost-report";
export const COST_REPORT_FILE = "cost-report.json";
const MEMBERS_FILE = join("docs", "metrics", "member-outcomes.tsv");
const TIERS_FILE = join("docs", "metrics", "tier-outcomes.tsv");
export const CATEGORIES = Object.freeze(["implementer", "review", "fix_applier", "finisher", "other"]);

// A row the report cannot read: a booked `cost` or `work_s` that is neither blank nor a number.
export class CostReportError extends Error {}

const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const round = (x, d) => (x === null || !Number.isFinite(x) ? null : Number(x.toFixed(d)));
const key = (session, agent) => `${session}\0${agent}`;
const mean = (sum, n) => (n === 0 ? null : sum / n);

// An implementer leaf's retry suffix: "" for `impl-<N>`, "b" for `impl-<N>-b`.
const retryOf = (row) => /^impl-\d+(?:-([a-z0-9]+))?$/.exec(String(row.member).split("/").pop())?.[1] ?? "";
// Implementer rows in dispatch order: by session (an omp session id opens with its start time), then the bare
// name before its retries, a shorter suffix before a longer one.
const dispatchOrder = (rows) => [...rows].sort((a, b) => {
  const [x, y] = [retryOf(a), retryOf(b)];
  return cmp(a.session, b.session) || x.length - y.length || cmp(x, y);
});

// The Cell an implementer row names, or null: its `subagent_type` is `fleet-implementer-<cell>`, <cell> a Cell.
const cellOf = (row) => {
  if (!isImplementer(row.member)) return null;
  const short = shortName(row.subagentType);
  return short !== null && CELL.test(short) ? short : null;
};

// A booked row's recorded number: null when blank, refused naming the row when neither blank nor a number.
function numberOf(row, field, column = field) {
  const c = String(row[field] ?? "");
  if (c === "") return null;
  const n = Number(c);
  if (c.trim() === "" || !Number.isFinite(n)) throw new CostReportError(`member-outcomes row session ${row.session} agent ${row.agent}: ${column} '${c}' is not a number`);
  return n;
}

// What a booked anchor (the row that carried the PR to its rows) is, and so what its spend is split under.
function categoryOf(anchor) {
  if (isImplementer(anchor.member)) return "implementer";
  const leaf = canonicalMemberName(String(anchor.member).split("/").pop());
  if (/^review-pr-\d/.test(leaf)) return "review";
  if (/^fix-pr-\d/.test(leaf)) return "fix_applier";
  if (/^finish(?:er)?-/.test(leaf)) return "finisher";
  return anchor.role === "reviewer" || anchor.role === "specialist" ? "review" : "other";
}

/**
 * The earliest `run_date` of an omp implementer row naming a Cell, or null when none has one: where the window
 * opens. The PR read opens at `readStartOf`.
 */
export const windowStartOf = (members) => earliestOf(members, (r) => (DATE.test(r.run_date) ? r.run_date : null));

/**
 * The day the GitHub read opens, or null when no omp implementer row names a Cell: the earliest day such a row's
 * session opened, off the start time its id opens with, else that row's `run_date`. A PR is created inside the
 * session of the implementer that opened it, so never before that day, while `run_date` can fall days after it.
 */
const readStartOf = (members) => earliestOf(members, (r) => /^(\d{4}-\d{2}-\d{2})T/.exec(r.session)?.[1] ?? (DATE.test(r.run_date) ? r.run_date : null));

// The earliest of `dayOf`'s days over the omp implementer rows naming a Cell, null when it gives none.
function earliestOf(members, dayOf) {
  let first = null;
  for (const r of members) {
    if (r.harness !== "omp" || cellOf(r) === null) continue;
    const day = dayOf(r);
    if (day !== null && (first === null || day < first)) first = day;
  }
  return first;
}

// The dispatch a row records: every column but `session` and `run_date`, which a copy into a later session changes.
const dispatchKey = (r) => JSON.stringify({ ...r, session: "", run_date: "" });

// Every omp row but the merge bot's, memory's and the advisor's to its anchor: the nearest of its own and its
// ancestors' rows that is an implementer or carries a PR in its name. `byPr` maps a PR to `{ rows, impls }`, its
// booked rows (anchors' categories beside them) and its implementer rows; `orphans` the implementer rows with
// no PR, each with the rows booked to it. A row copied into a later session is booked once, as its earliest
// session's row, and a copy that is an ancestor stands for that row.
function book(members) {
  const omp = members.filter((r) => r.harness === "omp" && !EXCLUDED_MEMBER.test(lastSegment(r.member)));
  const keys = omp.map(dispatchKey);
  const earliest = new Map();
  omp.forEach((r, i) => {
    const e = earliest.get(keys[i]);
    if (e === undefined || r.session < e.session) earliest.set(keys[i], r);
  });
  const byKey = new Map(omp.map((r, i) => [key(r.session, r.agent), earliest.get(keys[i])]));
  const byPr = new Map();
  const orphans = new Map();
  const slot = (pr) => byPr.get(pr) ?? byPr.set(pr, { rows: [], impls: [] }).get(pr);
  for (const [j, r] of omp.entries()) {
    if (earliest.get(keys[j]) !== r) continue;
    const segs = String(r.agent).split("/");
    for (let i = segs.length; i > 0; i--) {
      const anchor = byKey.get(key(r.session, segs.slice(0, i).join("/")));
      if (!anchor) continue;
      if (isImplementer(anchor.member)) {
        if (anchor.pr) slot(anchor.pr).rows.push({ row: r, category: "implementer" });
        else {
          const k = key(anchor.session, anchor.agent);
          (orphans.get(k) ?? orphans.set(k, { anchor, rows: [] }).get(k)).rows.push(r);
        }
        break;
      }
      const { pr } = parseMemberName(anchor.member);
      if (pr) {
        slot(pr).rows.push({ row: r, category: categoryOf(anchor) });
        break;
      }
    }
    if (isImplementer(r.member) && r.pr) slot(r.pr).impls.push(r);
  }
  return { byPr, orphans };
}

// One merged PR's spend by category and its work time, each null when a booked row leaves it unknown.
function spendOf(rows) {
  const usd = Object.fromEntries(CATEGORIES.map((c) => [c, 0]));
  let priced = true, workS = 0, timed = true;
  for (const { row, category } of rows) {
    const c = numberOf(row, "cost");
    if (c === null) priced = false;
    else usd[category] += c;
    const w = numberOf(row, "workS", "work_s");
    if (String(row.agent).includes("/")) continue;
    if (w === null) timed = false;
    else workS += w;
  }
  return { usd: priced ? usd : null, workS: timed ? workS : null };
}

// The PR's Ruling: its newest `tier-outcomes.tsv` row holding verdicts, by file order.
function rulingsByPr(tiers) {
  const by = new Map();
  for (const t of tiers) if (t.closed_own_ticket !== "" && t.minted_false_claim !== "") by.set(t.pr, t);
  return by;
}
const failsFloor = (r) => r.closed_own_ticket === "no" || r.minted_false_claim === "yes";

// One generation's figures over its merged PRs `units`: `{ usd, workS, ruling, rescued }` each.
function figuresOf(generation, units) {
  const priced = units.filter((u) => u.usd !== null);
  const timed = units.filter((u) => u.workS !== null);
  const ruled = units.filter((u) => u.ruling !== null);
  const sums = CATEGORIES.map((c) => priced.reduce((s, u) => s + u.usd[c], 0));
  const meanUsd = Object.fromEntries(CATEGORIES.map((c, i) => [c, round(mean(sums[i], priced.length), 4)]));
  const failed = ruled.filter((u) => failsFloor(u.ruling)).length;
  const workS = mean(timed.reduce((s, u) => s + u.workS, 0), timed.length);
  return {
    generation,
    merged_prs: units.length,
    usd: { n: priced.length, mean: round(mean(sums.reduce((s, x) => s + x, 0), priced.length), 4), ...meanUsd },
    fail_rate: { failed, ruled: ruled.length, merged: units.length, rate: round(mean(failed, ruled.length), 4) },
    work_time: { n: timed.length, mean_s: round(workS, 1), mean_minutes: round(workS === null ? null : workS / 60, 2) },
    unpriced: units.length - priced.length,
    untimed: units.length - timed.length,
    rescued: units.filter((u) => u.rescued).length,
  };
}

/**
 * The report over `members` (member-outcomes rows), `tiers` (tier-outcomes rows) and `prs`, `gh pr list`'s
 * `{ number, state }` rows read from `windowStartOf(members)` on: `{ window_start, cells }`, one entry per Cell
 * in name order, `{ cell, generations, not_merged }`, its generations newest first. Throws `CostReportError`
 * on a booked `cost` or `work_s` it cannot read.
 */
export function costReport({ members, tiers, prs }) {
  const state = new Map(prs.map((p) => [String(p.number), p.state]));
  const rulings = rulingsByPr(tiers);
  const { byPr, orphans } = book(members);
  const cells = new Map();
  const cellOfName = (c) => cells.get(c) ?? cells.set(c, { gens: new Map(), notMerged: { closed_prs: 0, no_pr_rows: 0, priced: 0, usd: 0, unpriced: 0, open_prs: 0, unlisted_prs: 0 } }).get(c);
  const unmerged = (cell, rows) => {
    const m = cellOfName(cell).notMerged;
    const { usd } = spendOf(rows.map((row) => ({ row, category: "other" })));
    if (usd === null) m.unpriced++;
    else {
      m.priced++;
      m.usd += usd.other;
    }
  };
  for (const [pr, { rows, impls }] of byPr) {
    const named = dispatchOrder(impls.filter((r) => cellOf(r) !== null));
    if (named.length === 0) continue;
    const first = named[0];
    const cell = cellOf(first);
    const s = state.get(pr);
    const c = cellOfName(cell);
    if (s === "MERGED") {
      const gen = first.dispatchModel || null;
      const g = c.gens.get(gen) ?? c.gens.set(gen, { units: [], latest: "" }).get(gen);
      if (first.session > g.latest) g.latest = first.session;
      const { usd, workS } = spendOf(rows);
      g.units.push({ usd, workS, ruling: rulings.get(pr) ?? null, rescued: named.some((r) => cellOf(r) !== cell) });
    } else if (s === "CLOSED") {
      c.notMerged.closed_prs++;
      unmerged(cell, rows.map((b) => b.row));
    } else if (s === "OPEN") c.notMerged.open_prs++;
    else c.notMerged.unlisted_prs++;
  }
  for (const { anchor, rows } of orphans.values()) {
    const cell = cellOf(anchor);
    if (cell === null) continue;
    cellOfName(cell).notMerged.no_pr_rows++;
    unmerged(cell, rows);
  }
  return {
    window_start: windowStartOf(members),
    cells: [...cells].sort(([a], [b]) => cmp(a, b)).map(([cell, c]) => ({
      cell,
      // Newest first; on a tie, the generation met last first: the reverse of the order met, kept by a stable sort.
      generations: [...c.gens].reverse().sort(([, a], [, b]) => cmp(b.latest, a.latest)).map(([gen, g]) => figuresOf(gen, g.units)),
      not_merged: { ...c.notMerged, usd: round(c.notMerged.usd, 4) },
    })),
  };
}

// ---------------------------------------------------------------------------
// records and files
// ---------------------------------------------------------------------------

/**
 * The report over the records in `tree`'s `docs/metrics/` and GitHub's merged state, which `listSlice` answers
 * (`gh pr list` by default). Throws on a file it cannot read or parse, a row `costReport` refuses, and a slice of
 * the window that cannot be proven fully read.
 */
export function buildCostReport(tree, { listSlice = listPrSlice } = {}) {
  const parse = (rel, fn) => {
    let text;
    try { text = readFileSync(join(tree, rel), "utf8"); }
    catch (e) { throw new Error(`cannot read ${rel}: ${e.code ?? e.message}`); }
    try { return fn(text); }
    catch (e) { throw new Error(`${rel}: ${e.message}`); }
  };
  const members = parse(MEMBERS_FILE, parseMemberTsv);
  const tiers = parse(TIERS_FILE, parseTierOutcomes);
  const readStart = readStartOf(members);
  const prs = readStart === null ? [] : readPrs(listSlice, { windowStart: readStart });
  return costReport({ members, tiers, prs });
}

/**
 * `report` written to `.fleet/cost-report.json` in `workspace` with its `computed_at`, through a temp file and a
 * rename, so a write that fails leaves the old file and no temp file. Returns what it wrote.
 */
export function writeCostReport(workspace, report, now = new Date()) {
  const file = join(workspace, ".fleet", COST_REPORT_FILE);
  const tmp = `${file}.tmp`;
  const record = { computed_at: now.toISOString(), ...report };
  mkdirSync(dirname(file), { recursive: true });
  try {
    writeFileSync(tmp, `${JSON.stringify(record, null, 2)}\n`);
    renameSync(tmp, file);
  } finally {
    rmSync(tmp, { force: true });
  }
  return record;
}

// ---------------------------------------------------------------------------
// TSV
// ---------------------------------------------------------------------------

const GENERATION_COLUMNS = [
  "cell", "generation", "merged_prs", "usd_n", "usd_mean", ...CATEGORIES.map((c) => `usd_${c}`),
  "ruled", "failed", "fail_rate", "timed_n", "mean_minutes", "unpriced", "untimed", "rescued",
];
const NOT_MERGED_COLUMNS = ["cell", "closed_prs", "no_pr_rows", "usd_n", "usd", "unpriced", "open_prs", "unlisted_prs"];

/** The report as TSV: a line per Cell generation, newest first, then a line per Cell for the work that merged nothing. */
export function formatReport(report) {
  const cell = (v) => String(v ?? "");
  const lines = [`# window_start ${report.window_start ?? "none"}`, GENERATION_COLUMNS.join("\t")];
  for (const c of report.cells) {
    for (const g of c.generations) {
      lines.push([
        c.cell, g.generation ?? "not on record", g.merged_prs, g.usd.n, g.usd.mean, ...CATEGORIES.map((k) => g.usd[k]),
        `${g.fail_rate.ruled} of ${g.fail_rate.merged}`, g.fail_rate.failed, g.fail_rate.rate, g.work_time.n, g.work_time.mean_minutes,
        g.unpriced, g.untimed, g.rescued,
      ].map(cell).join("\t"));
    }
  }
  lines.push("", "# not merged", NOT_MERGED_COLUMNS.join("\t"));
  for (const c of report.cells) {
    const m = c.not_merged;
    lines.push([c.cell, m.closed_prs, m.no_pr_rows, m.priced, m.usd, m.unpriced, m.open_prs, m.unlisted_prs].map(cell).join("\t"));
  }
  return `${lines.join("\n")}\n`;
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

function main() {
  const die = makeDie(NAME);
  const F = defineFlags(die, { flags: { repo: "value", json: "bool" } });
  F.sweep();
  F.stray();
  let tree;
  if (F.arg("repo") !== null) tree = resolve(F.arg("repo"));
  else {
    const main = resolveMainCheckout();
    if (!main.ok) die(`cannot find the main checkout: ${main.why} — pass --repo <dir>`);
    tree = main.root;
  }
  let report;
  try { report = buildCostReport(tree); }
  catch (e) { die(e.message); }
  process.stdout.write(F.has("json") ? `${JSON.stringify(report, null, 2)}\n` : formatReport(report));
}

if (isCLI(import.meta.url)) main();
