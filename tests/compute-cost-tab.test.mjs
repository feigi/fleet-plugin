import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { costReport, writeCostReport } from "../plugin/scripts/cost-report.mjs";
import { computeCostTab, costReportFault } from "../plugin/scripts/compute-cost-tab.mjs";
import { readCostReportFile } from "../plugin/scripts/board-gather.mjs";
import { computeBoard } from "../plugin/scripts/compute-board.mjs";
import { identityRoles } from "./support/label-map-seed.mjs";
import { tempDir } from "./support/temp-dir.mjs";

// The Cost tab's read and model. Reports are built by cost-report.mjs itself and
// written by writeCostReport, so a report the producer writes and the reader
// refuses fails here.
const S1 = "2026-11-01T10-00-00-000Z_01a00000-0000-7000-8000-000000000001";
const S2 = "2026-11-02T10-00-00-000Z_01a00000-0000-7000-8000-000000000002";
const row = (o) => ({
  session: S1, run_date: "2026-11-01", role: "other", member: o.agent, model: "m", effort: "high", ticket: "", pr: "",
  tokensCacheCreate: 0, tokensOut: 0, wallS: 0, turns: 1, harness: "omp", subagentType: "", tokensIn: 0, tokensCacheRead: 0,
  tokensCacheWrite1h: 0, cost: 1, ending: "", dispatchModel: "model-a", workS: 60, ...o,
});
const impl = (n, pr, cell, o = {}) => row({
  agent: `impl-${n}`, role: "implementer", ticket: String(n), pr: pr === null ? "" : String(pr), subagentType: `fleet-implementer-${cell}`, ending: "pr", cost: 10, ...o,
});
const review = (pr, o = {}) => row({ agent: `review-pr-${pr}`, role: "reviewer", cost: 2, ...o });
const tier = (pr, o = {}) => ({ run_date: "2026-11-01", pr: String(pr), ticket: "1", closed_own_ticket: "yes", minted_false_claim: "no", note: "n", ...o });

// slow-high in two generations, the newer one failing its Ruling; task-high with one unpriced, unruled, unmerged-elsewhere PR.
const REPORT = costReport({
  members: [
    impl(1, 100, "slow-high", { session: S2, dispatchModel: "opus-5" }), review(100, { session: S2 }),
    impl(2, 101, "slow-high", { dispatchModel: "opus-4" }),
    impl(3, 102, "task-high", { dispatchModel: "", cost: "" }),
    impl(4, null, "task-high", { cost: 5 }),
    impl(5, 103, "task-high"),
  ],
  tiers: [tier(100, { closed_own_ticket: "no" }), tier(101)],
  prs: [{ number: 100, state: "MERGED" }, { number: 101, state: "MERGED" }, { number: 102, state: "MERGED" }, { number: 103, state: "CLOSED" }],
});

// The `.fleet` directory of a workspace writeCostReport wrote `report` into.
function written(report = REPORT) {
  const ws = tempDir("cost-tab-");
  writeCostReport(ws, report, new Date("2026-12-01T08:00:00.000Z"));
  return join(ws, ".fleet");
}

test("readCostReportFile reads what writeCostReport writes, an empty report included", () => {
  for (const report of [REPORT, costReport({ members: [], tiers: [], prs: [] })]) {
    const dir = written(report);
    const read = readCostReportFile(dir);
    assert.equal(read.status, "ok", read.why);
    assert.deepEqual(read.report, JSON.parse(readFileSync(join(dir, "cost-report.json"), "utf8")));
  }
});

// REPORT as written, with `edit` applied: `r` the whole report, `c` slow-high's entry, `g` its newer generation, `m` its not_merged.
function reportWith(edit) {
  const r = structuredClone({ computed_at: "x", ...REPORT });
  edit({ r, c: r.cells[0], g: r.cells[0].generations[0], m: r.cells[0].not_merged });
  return r;
}
const broken = (edit) => JSON.stringify(reportWith(edit));

test("readCostReportFile: missing, unreadable and malformed are each their own state, and none throws", () => {
  const dir = tempDir("cost-tab-");
  assert.deepEqual(readCostReportFile(dir), { status: "missing" });
  mkdirSync(join(dir, "cost-report.json"));
  assert.deepEqual(readCostReportFile(dir), { status: "unreadable", why: "EISDIR" });
  const bad = tempDir("cost-tab-");
  assert.equal(JSON.parse(broken(() => {})).cells[0].cell, "slow-high", "every row below breaks slow-high's entry of a report the reader accepts");
  const usd = "slow-high: a generation's usd is not the report's";
  const failRate = "slow-high: a generation's fail_rate is not the report's";
  const workTime = "slow-high: a generation's work_time is not the report's";
  const notMerged = "slow-high: not_merged is not the report's";
  for (const [text, why] of [
    ["{", "not JSON"],
    ["[]", "not a JSON object"],
    [broken(({ r }) => { delete r.computed_at; }), "no computed_at"],
    [broken(({ r }) => { r.window_start = 20261101; }), "window_start is neither a date nor null"],
    [broken(({ r }) => { delete r.cells; }), "no cells list"],
    [broken(({ r }) => { r.cells[0] = null; }), "a Cell entry names no Cell"],
    [broken(({ c }) => { c.cell = ""; }), "a Cell entry names no Cell"],
    [broken(({ c }) => { c.cell = 7; }), "a Cell entry names no Cell"],
    [broken(({ c }) => { delete c.generations; }), "slow-high has no generations list"],
    [broken(({ c }) => { c.generations[0] = null; }), "slow-high: a generation is not an object"],
    [broken(({ g }) => { g.generation = 5; }), "slow-high: a generation's name is neither a string nor null"],
    [broken(({ g }) => { g.merged_prs = -1; }), "slow-high: a generation's merged_prs is not a count"],
    [broken(({ g }) => { g.usd = null; }), usd],
    [broken(({ g }) => { g.usd.n = 1.5; }), usd],
    [broken(({ g }) => { g.usd.mean = "12.00"; }), usd],
    [broken(({ g }) => { g.usd.mean = "1e999"; }).replace('"1e999"', "1e999"), usd],
    ...["implementer", "review", "fix_applier", "finisher", "other"].map((k) => [broken(({ g }) => { g.usd[k] = "0"; }), usd]),
    [broken(({ g }) => { g.fail_rate = null; }), failRate],
    [broken(({ g }) => { g.fail_rate.failed = 1.5; }), failRate],
    [broken(({ g }) => { g.fail_rate.ruled = -1; }), failRate],
    [broken(({ g }) => { g.fail_rate.merged = "1"; }), failRate],
    [broken(({ g }) => { g.fail_rate.rate = "1.0"; }), failRate],
    [broken(({ g }) => { g.work_time = null; }), workTime],
    [broken(({ g }) => { g.work_time.n = -1; }), workTime],
    [broken(({ g }) => { g.work_time.mean_minutes = "2.0"; }), workTime],
    [broken(({ g }) => { g.unpriced = 1.5; }), "slow-high: a generation's unpriced is not a count"],
    [broken(({ g }) => { g.untimed = -1; }), "slow-high: a generation's untimed is not a count"],
    [broken(({ g }) => { g.rescued = "0"; }), "slow-high: a generation's rescued is not a count"],
    [broken(({ c }) => { delete c.not_merged; }), notMerged],
    [broken(({ m }) => { m.usd = "15.00"; }), notMerged],
    ...["closed_prs", "no_pr_rows", "priced", "unpriced", "open_prs", "unlisted_prs"].map((k) => [broken(({ m }) => { m[k] = -1; }), notMerged]),
  ]) {
    writeFileSync(join(bad, "cost-report.json"), text);
    assert.deepEqual(readCostReportFile(bad), { status: "malformed", why }, text);
  }
});

test("costReportFault accepts every report cost-report.mjs builds, nulls and empty Cells included", () => {
  assert.equal(costReportFault({ computed_at: "x", ...REPORT }), null);
  assert.equal(costReportFault({ computed_at: "x", ...costReport({ members: [], tiers: [], prs: [] }) }), null);
});

test("the tab words each state it cannot draw, naming the file", () => {
  assert.match(computeCostTab({}).note, /^no cost report: \.fleet\/cost-report\.json is not there yet/);
  assert.equal(computeCostTab({ read: { status: "missing" } }).state, "missing");
  assert.equal(computeCostTab({ read: { status: "unreadable", why: "EACCES" } }).note, "cost report not read: .fleet/cost-report.json: EACCES");
  assert.equal(computeCostTab({ read: { status: "malformed", why: "not JSON" } }).note, "cost report not read: .fleet/cost-report.json is malformed: not JSON");
  for (const status of ["missing", "unreadable", "malformed"]) assert.deepEqual(computeCostTab({ read: { status, why: "w" } }).cells, []);
});

test("each Cell generation is its own entry, newest first, never pooled, with the report's figures worded", () => {
  const tab = computeCostTab({ read: readCostReportFile(written()), baselineCell: "slow-high" });
  assert.equal(tab.state, "ok");
  assert.equal(tab.source, ".fleet/cost-report.json, computed 2026-12-01T08:00:00.000Z · window from 2026-11-01");
  const slow = tab.cells.find((c) => c.cell === "slow-high");
  assert.deepEqual(slow.entries.map((e) => e.title), ["slow-high · opus-5", "slow-high · opus-4"]);
  const fig = Object.fromEntries(slow.entries[0].figures.map((f) => [f.label, f.text]));
  assert.deepEqual(fig, {
    "merged PRs": "1",
    "$ per merged PR": "$12.00 over 1 priced: implementer $10.00 · review $2.00 · fix-applier $0.00 · finisher $0.00 · other $0.00",
    "first review failed": "100.0%: 1 failed, ruled 1 of 1",
    "Work time per merged PR": "2.0 min over 1 timed",
    counts: "0 unpriced · 0 untimed · 0 rescued",
  });
  assert.equal(Object.fromEntries(slow.entries[1].figures.map((f) => [f.label, f.text]))["first review failed"], "0.0%: 0 failed, ruled 1 of 1");
});

test("a generation not on record, an unpriced and unruled PR, and the spend that merged nothing read as such", () => {
  const tab = computeCostTab({ read: readCostReportFile(written()), baselineCell: "slow-high" });
  const task = tab.cells.find((c) => c.cell === "task-high");
  assert.equal(task.entries[0].title, "task-high · generation not on record");
  const fig = Object.fromEntries(task.entries[0].figures.map((f) => [f.label, f.text]));
  assert.equal(fig["$ per merged PR"], "no priced merged PR");
  assert.equal(fig["first review failed"], "no Ruling yet, ruled 0 of 1");
  assert.equal(fig.counts, "1 unpriced · 0 untimed · 0 rescued");
  assert.deepEqual(task.notMerged, [
    { label: "spend that merged nothing", text: "$15.00 over 2 priced (1 PR closed unmerged, 1 implementer run with no PR)" },
    { label: "not counted", text: "0 PRs still open · 0 PRs not in GitHub's list" },
  ]);
});

test("a window with no start, a generation with no priced PR, and each not_merged count are worded from their own field", () => {
  const report = reportWith(({ r, g, m }) => {
    r.window_start = null;
    g.usd = { ...g.usd, n: 0 };
    Object.assign(m, { usd: 15, closed_prs: 1, no_pr_rows: 2, priced: 3, unpriced: 4, open_prs: 5, unlisted_prs: 1 });
  });
  assert.equal(costReportFault(report), null, "the edited report is still the report's shape");
  const tab = computeCostTab({ read: { status: "ok", report }, baselineCell: "slow-high" });
  assert.equal(tab.source, ".fleet/cost-report.json, computed x · window from no implementer row naming a Cell");
  const slow = tab.cells.find((c) => c.cell === "slow-high");
  assert.equal(slow.entries[0].figures.find((f) => f.label === "$ per merged PR").text, "no priced merged PR", "usd.n 0 with a mean still on record");
  assert.deepEqual(slow.notMerged, [
    { label: "spend that merged nothing", text: "$15.00 over 3 priced (1 PR closed unmerged, 2 implementer runs with no PR); 4 unpriced" },
    { label: "not counted", text: "5 PRs still open · 1 PR not in GitHub's list" },
  ]);
});

test("a figure the report holds no value for reads as none, whichever of its count and its figure says so", () => {
  const figures = (edit) => {
    const tab = computeCostTab({ read: { status: "ok", report: reportWith(edit) } });
    return Object.fromEntries(tab.cells[0].entries[0].figures.map((f) => [f.label, f.text]));
  };
  const priced = figures(({ g }) => { g.usd.mean = null; })["$ per merged PR"];
  assert.equal(priced, "no priced merged PR", "usd.n 1 with no mean");
  const ruled = figures(({ g }) => { g.fail_rate = { ...g.fail_rate, ruled: 0, rate: 0 }; })["first review failed"];
  assert.equal(ruled, "no Ruling yet, ruled 0 of 1", "ruled 0 with a rate on record");
  assert.match(figures(({ g }) => { g.fail_rate.rate = null; })["first review failed"], /^no Ruling yet/, "ruled 1 with no rate");
  assert.equal(figures(({ g }) => { g.work_time.n = 0; })["Work time per merged PR"], "no timed merged PR", "work_time.n 0 with a mean on record");
  assert.equal(figures(({ g }) => { g.work_time.mean_minutes = null; })["Work time per merged PR"], "no timed merged PR", "work_time.n 1 with no mean");
  const unpriced = computeCostTab({ read: { status: "ok", report: reportWith(({ m }) => { Object.assign(m, { priced: 0, unpriced: 0 }); }) } });
  assert.equal(unpriced.cells[0].notMerged[0].text, "nothing priced (0 PRs closed unmerged, 0 implementer runs with no PR)");
});

test("a Cell with no generation, and a report with no Cell, are said in words", () => {
  const tab = computeCostTab({ read: { status: "ok", report: reportWith(({ c }) => { c.generations = []; }) } });
  assert.deepEqual(tab.cells.map((c) => [c.cell, c.none]), [["slow-high", "no merged PR in the window"], ["task-high", null]], "task-high holds one generation");
  assert.equal(tab.note, null);
  const empty = computeCostTab({ read: { status: "ok", report: reportWith(({ r }) => { r.cells = []; }) } });
  assert.equal(empty.state, "ok");
  assert.equal(empty.note, "no implementer Cell in the report's window");
  assert.equal(empty.baselineNote, null, "no Cell at all is the note's to say, not the Baseline Cell's");
});

test("the run's Baseline Cell carries the mark and no other Cell does; a Baseline Cell with no entry is said", () => {
  const read = readCostReportFile(written());
  const marks = (tab) => tab.cells.map((c) => [c.cell, c.mark]);
  assert.deepEqual(marks(computeCostTab({ read, baselineCell: "task-high" })), [["slow-high", null], ["task-high", "Baseline Cell"]]);
  const unknown = computeCostTab({ read, baselineCell: null });
  assert.deepEqual(marks(unknown), [["slow-high", null], ["task-high", null]], "no Baseline Cell known: no mark");
  assert.equal(unknown.baselineNote, null, "and no note about a Cell nobody named");
  assert.equal(computeCostTab({ read, baselineCell: "smol-high" }).baselineNote, "the Baseline Cell smol-high has no entry in the report");
  assert.equal(computeCostTab({ read, baselineCell: "slow-high" }).baselineNote, null);
});

// The board as computeBoard builds it: a cost report and a Baseline Cell are its only cost inputs.
// Its Baseline Cell is not the default one, so the mark shows the run's own reached the tab.
const board = (costRead) => computeBoard({
  ledger: { rows: ["#332 impl-332=PR#344", "#340 impl-340"], filed: [], ruled: [] },
  roles: identityRoles(), issues: [], prs: [{ number: 344, state: "OPEN", labels: [], title: "t" }], ci: {}, prev: null, now: Date.UTC(2026, 11, 1),
  baselineCell: "task-high", costReport: costRead,
});

test("the tab draws from the report alone: no router-fit.json, cost-guard.json or ticket-features.tsv beside it", () => {
  const b = board(readCostReportFile(written()));
  assert.equal(b.cost.state, "ok");
  assert.deepEqual(b.cost.cells.map((c) => [c.cell, c.mark]), [["slow-high", null], ["task-high", "Baseline Cell"]]);
});

test("no figure moves a card, flags the attention strip or touches the liveness the board reports", () => {
  const none = board({ status: "missing" });
  const read = board(readCostReportFile(written()));
  for (const k of ["tickets", "attention", "liveness", "queue", "capNotice", "cellEvidence"]) assert.deepEqual(read[k], none[k], k);
});
