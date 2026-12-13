import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { COLUMNS as MEMBER_COLUMNS, formatTsv } from "../plugin/scripts/member-outcomes.mjs";
import { COLUMNS as TIER_COLUMNS, formatRow } from "../plugin/scripts/tier-outcomes.mjs";
import { CostReportError, buildCostReport, costReport, formatReport, windowStartOf } from "../plugin/scripts/cost-report.mjs";
import { tempDir } from "./support/temp-dir.mjs";

const SCRIPT = fileURLToPath(new URL("../plugin/scripts/cost-report.mjs", import.meta.url));
const S1 = "2026-11-01T10-00-00-000Z_01a00000-0000-7000-8000-000000000001";
const S2 = "2026-11-02T10-00-00-000Z_01a00000-0000-7000-8000-000000000002";

const row = (o) => ({
  session: S1, run_date: "2026-11-01", role: "other", member: o.agent, model: "m", effort: "high", ticket: "", pr: "",
  tokensCacheCreate: 0, tokensOut: 0, wallS: 0, turns: 1, harness: "omp", subagentType: "", tokensIn: 0, tokensCacheRead: 0,
  tokensCacheWrite1h: 0, cost: 1, ending: "", dispatchModel: "model-a", workS: 60, ...o,
});
// An implementer at `cell` that opened `pr`.
const impl = (n, pr, cell = "slow-high", o = {}) => row({
  agent: `impl-${n}`, role: "implementer", ticket: String(n), pr: pr === null ? "" : String(pr), subagentType: `fleet-implementer-${cell}`, ending: "pr", cost: 10, ...o,
});
const review = (pr, o = {}) => row({ agent: `review-pr-${pr}`, role: "reviewer", cost: 2, ...o });
const fixer = (pr, o = {}) => row({ agent: `fix-pr-${pr}`, cost: 3, ...o });
const finisher = (pr, o = {}) => row({ agent: `finisher-pr-${pr}`, role: "finisher", cost: 4, ...o });
const tier = (pr, o = {}) => ({ run_date: "2026-11-01", pr: String(pr), ticket: "1", closed_own_ticket: "yes", minted_false_claim: "no", note: "n", ...o });
const merged = (...nums) => nums.map((number) => ({ number, state: "MERGED" }));

const only = (r, cell) => r.cells.find((c) => c.cell === cell);

test("a merged PR books its implementer, review, fix-applier, finisher, fan-out and nested spend, split by what carried it, and leaves merge-bot, memory and advisor out", () => {
  const members = [
    impl(1, 100),
    review(100), row({ agent: "review-pr-100/review-pr-100.ColdSquirrel", role: "specialist", cost: 0.5 }),
    fixer(100), row({ agent: "fix-pr-100/fix-pr-100.RefuteU1", cost: 0.25 }),
    finisher(100),
    row({ agent: "reviewcorrectnesspr100", role: "specialist", cost: 0.125 }),
    row({ agent: "memory-100", role: "memory", cost: 99 }), row({ agent: "merge-bot-100", role: "merge-bot", cost: 99 }),
    row({ agent: "__advisor", cost: 99 }), row({ agent: "review-pr-100/review-pr-100.merge-bot-1", cost: 99 }),
    review(200), // another PR's review is no spend of this one
  ];
  const r = costReport({ members, tiers: [], prs: merged(100) });
  const g = only(r, "slow-high").generations[0];
  assert.equal(g.merged_prs, 1);
  assert.deepEqual(g.usd, { n: 1, mean: 10 + 2.5 + 3.25 + 4 + 0.125, implementer: 10, review: 2.625, fix_applier: 3.25, finisher: 4, other: 0 });
});

test("a rescued PR books once, to its first Cell and generation, carrying the rescuer's spend and a rescued count", () => {
  const members = [
    impl(1, 100, "smol-high", { dispatchModel: "haiku" }),
    impl(1, 100, "slow-high", { agent: "impl-1-b", session: S2, dispatchModel: "opus", cost: 20 }),
    review(100),
  ];
  const r = costReport({ members, tiers: [], prs: merged(100) });
  assert.deepEqual(r.cells.map((c) => c.cell), ["smol-high"], "the rescuer's Cell books nothing of its own");
  const g = only(r, "smol-high").generations[0];
  assert.equal(g.generation, "haiku");
  assert.equal(g.merged_prs, 1);
  assert.equal(g.rescued, 1);
  assert.equal(g.usd.implementer, 30, "both implementers' spend books to the PR");
});

test("a retry at the same Cell, an unnamed definition and a fix-applier retry are not rescues or first implementers", () => {
  const members = [
    impl(1, 100, "slow-high", { agent: "impl-1-b", session: S2 }),
    impl(1, 100),
    impl(2, 100, "alt"),
    fixer(100, { agent: "fix-pr-100-b", subagentType: "fleet-implementer-task-high" }),
    impl(3, 300, "alt"), review(300),
  ];
  const r = costReport({ members, tiers: [], prs: merged(100, 300) });
  assert.equal(only(r, "slow-high").generations[0].rescued, 0);
  assert.deepEqual(r.cells.map((c) => c.cell), ["slow-high"], "a PR whose only implementer is `alt` names no Cell and is no unit");
  assert.equal(only(r, "slow-high").generations[0].merged_prs, 1);
});

test("a merged PR with no Ruling is counted in merged PRs and $ and is left out of the fail rate's denominator", () => {
  const members = [impl(1, 100), impl(2, 101), impl(3, 102), impl(4, 103)];
  const tiers = [
    tier(100), tier(101, { minted_false_claim: "yes" }), tier(102, { closed_own_ticket: "no" }),
    tier(102, { closed_own_ticket: "yes" }), // a later row for the same PR is the Ruling
    tier(103, { closed_own_ticket: "", minted_false_claim: "" }), // never ruled
  ];
  const g = only(costReport({ members, tiers, prs: merged(100, 101, 102, 103) }), "slow-high").generations[0];
  assert.equal(g.merged_prs, 4);
  assert.equal(g.usd.n, 4);
  assert.deepEqual(g.fail_rate, { failed: 1, ruled: 3, merged: 4, rate: 0.3333 });
});

test("a PR with no ruled merged PRs has a null fail rate, not zero", () => {
  const g = only(costReport({ members: [impl(1, 100)], tiers: [], prs: merged(100) }), "slow-high").generations[0];
  assert.deepEqual(g.fail_rate, { failed: 0, ruled: 0, merged: 1, rate: null });
});

test("a blank cost leaves its PR unpriced and out of the $ figures, never free; a blank work_s of a top-level row leaves it untimed, a nested one's nothing", () => {
  const members = [
    impl(1, 100), review(100, { cost: "" }),
    impl(2, 101), review(101, { workS: "" }),
    impl(3, 102), row({ agent: "review-pr-102/review-pr-102.ColdSquirrel", role: "specialist", workS: "" }), review(102),
  ];
  const g = only(costReport({ members, tiers: [], prs: merged(100, 101, 102) }), "slow-high").generations[0];
  assert.equal(g.merged_prs, 3);
  assert.equal(g.unpriced, 1);
  assert.equal(g.usd.n, 2);
  assert.equal(g.usd.mean, 12.5, "(12 + 13) / 2: the unpriced PR is out of it");
  assert.equal(g.untimed, 1);
  assert.equal(g.work_time.n, 2);
  assert.equal(g.work_time.mean_minutes, 2, "implementer plus review, 60 s each; the nested specialist adds nothing");
});

test("a booked cost or work_s that is not a number is refused, naming the row", () => {
  assert.throws(() => costReport({ members: [impl(1, 100, "slow-high", { cost: "abc" })], tiers: [], prs: merged(100) }), (e) => e instanceof CostReportError && /agent impl-1: cost 'abc' is not a number/.test(e.message));
  assert.throws(() => costReport({ members: [impl(1, 100, "slow-high", { workS: "x" })], tiers: [], prs: merged(100) }), /work_s 'x' is not a number/);
});

test("work that merged nothing is a figure of its own per Cell: no-PR implementers, closed PRs; open and unlisted PRs are only counted", () => {
  const members = [
    impl(1, 100), review(100),
    impl(2, null, "slow-high", { cost: 7 }), row({ agent: "impl-2/impl-2.Scout", cost: 1 }),
    impl(3, 101, "slow-high", { cost: 5 }), review(101, { cost: 1 }),
    impl(4, 102), impl(5, 103), impl(6, null, "slow-high", { cost: "" }),
  ];
  const prs = [{ number: 100, state: "MERGED" }, { number: 101, state: "CLOSED" }, { number: 102, state: "OPEN" }];
  const c = only(costReport({ members, tiers: [], prs }), "slow-high");
  assert.equal(c.generations[0].merged_prs, 1);
  assert.equal(c.generations[0].usd.mean, 12, "only the merged PR's own spend");
  assert.deepEqual(c.not_merged, { closed_prs: 1, no_pr_rows: 2, priced: 2, usd: 14, unpriced: 1, open_prs: 1, unlisted_prs: 1 });
});

test("a Cell's generations are never pooled and come newest first, a blank dispatch model its own, not on record", () => {
  const members = [
    impl(1, 100, "slow-high", { dispatchModel: "old", session: S1 }),
    impl(2, 101, "slow-high", { dispatchModel: "new", session: S2 }),
    impl(3, 102, "slow-high", { dispatchModel: "", session: "2026-10-30T10-00-00-000Z_01a00000-0000-7000-8000-000000000000" }),
  ];
  const gens = only(costReport({ members, tiers: [], prs: merged(100, 101, 102) }), "slow-high").generations;
  assert.deepEqual(gens.map((g) => [g.generation, g.merged_prs]), [["new", 1], ["old", 1], [null, 1]]);
});

test("the window opens at the earliest run_date of an implementer row naming a Cell", () => {
  assert.equal(windowStartOf([row({ agent: "review-pr-1", run_date: "2026-01-01" }), impl(1, 1, "alt", { run_date: "2026-02-01" }), impl(2, 2, "slow-high", { run_date: "2026-11-05" }), impl(3, 3, "task-high", { run_date: "2026-11-03" }), impl(4, 4, "task-high", { run_date: "" })]), "2026-11-03");
  assert.equal(windowStartOf([]), null);
});

test("the TSV carries ruled k of n, the counts and each Cell's not-merged line", () => {
  const out = formatReport(costReport({ members: [impl(1, 100), impl(2, 101)], tiers: [tier(100, { minted_false_claim: "yes" })], prs: merged(100, 101) }));
  const [window, header, line] = out.split("\n");
  assert.equal(window, "# window_start 2026-11-01");
  const cols = header.split("\t");
  const at = (name) => line.split("\t")[cols.indexOf(name)];
  assert.equal(at("ruled"), "1 of 2");
  assert.equal(at("failed"), "1");
  assert.equal(at("fail_rate"), "1");
  assert.match(out, /# not merged\ncell\tclosed_prs\t.*\nslow-high\t0\t0\t0\t0\t0\t0\t0\n$/);
});

// ---------------------------------------------------------------------------
// records
// ---------------------------------------------------------------------------

function repoWith({ members, tiers }) {
  const repo = tempDir("cost-report-");
  mkdirSync(join(repo, "docs", "metrics"), { recursive: true });
  writeFileSync(join(repo, "docs", "metrics", "member-outcomes.tsv"), `# ${MEMBER_COLUMNS.join("\t")}\n${members.length ? formatTsv(members) : ""}`);
  writeFileSync(join(repo, "docs", "metrics", "tier-outcomes.tsv"), `# ${TIER_COLUMNS.join("\t")}\n${tiers.map((t) => `${formatRow(t)}\n`).join("")}`);
  return repo;
}

test("the records are read with no ticket-features.tsv, router-fit.json or cost-guard.json beside them, the PRs from the window's opening day", () => {
  const repo = repoWith({ members: [impl(1, 100, "slow-high", { run_date: "2026-11-03" })], tiers: [tier(100)] });
  const asked = [];
  const r = buildCostReport(repo, { listSlice: (created) => { asked.push(created); return [{ number: 100, state: "MERGED", mergedAt: "2026-11-03T00:00:00Z" }]; } });
  assert.deepEqual(asked, [">=2026-11-03"]);
  assert.equal(only(r, "slow-high").generations[0].merged_prs, 1);
});

test("a window with no implementer row naming a Cell reads no PRs", () => {
  const repo = repoWith({ members: [impl(1, 100, "alt")], tiers: [] });
  const r = buildCostReport(repo, { listSlice: () => { throw new Error("read GitHub"); } });
  assert.deepEqual(r, { window_start: null, cells: [] });
});

test("a slice that cannot be read is an error, never an empty slice", () => {
  const repo = repoWith({ members: [impl(1, 100)], tiers: [] });
  assert.throws(() => buildCostReport(repo, { listSlice: () => { throw new Error("gh pr list failed: exit 1"); } }), /gh pr list failed/);
  const full = Array.from({ length: 1000 }, (_, i) => ({ number: 900 + i, state: "CLOSED" }));
  assert.throws(() => buildCostReport(repo, { listSlice: () => full }), /one day cannot be split further/);
});

test("the CLI refuses a missing record naming the file, exit 2", () => {
  const repo = tempDir("cost-report-");
  const r = spawnSync(process.execPath, [SCRIPT, "--repo", repo], { encoding: "utf8" });
  assert.equal(r.status, 2);
  assert.match(r.stderr, /cannot read docs\/metrics\/member-outcomes\.tsv: ENOENT/);
});
