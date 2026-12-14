// metrics-refresh.mjs: the widen of a member-outcomes corpus written before its latest columns, and the cost
// report beside it, run as the CLI against a fixture workspace — a git checkout carrying the metrics corpus, and a
// stub `gh` that answers pr-cost's `pr list` slices from a fixture file as GitHub's search would
// (tests/support/gh-pr-search.mjs) and logs every call it gets. The widen's own rules are member-outcomes-widen.test.mjs's.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { tempDir } from "./support/temp-dir.mjs";
import { writeExecStub } from "./support/exec-stub.mjs";
import { submoduleWorktree } from "./support/git-layouts.mjs";
import { COLUMNS as MEMBER_COLUMNS, formatTsv } from "../plugin/scripts/member-outcomes.mjs";
import { COLUMNS as TIER_COLUMNS, formatRow } from "../plugin/scripts/tier-outcomes.mjs";
import { SEARCH_STUB_SRC } from "./support/gh-pr-search.mjs";
import { WINDOW_START } from "../plugin/scripts/pr-cost.mjs";

const SCRIPT = fileURLToPath(new URL("../plugin/scripts/metrics-refresh.mjs", import.meta.url));
const DAY = WINDOW_START;
const SESSION = "2026-10-03T10-00-00-000Z_01a00000-0000-7000-8000-000000000000";
const COST_REPORT = join(".fleet", "cost-report.json");
const MODEL_OF = { slow: "claude-opus-5", task: "claude-sonnet-5", smol: "claude-haiku-4-5" };

// Pinned identity, no developer config, no inherited repo pointers.
const ENV = {
  ...process.env,
  GIT_DIR: undefined, GIT_WORK_TREE: undefined, GIT_INDEX_FILE: undefined, GIT_TEMPLATE_DIR: undefined,
  GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com",
  GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_SYSTEM: "/dev/null",
};
const git = (cwd, args) => execFileSync("git", ["-C", cwd, ...args], { env: ENV, encoding: "utf8" }).trim();

const member = (o) => ({
  session: SESSION, run_date: DAY, role: "implementer", member: o.agent, model: "claude-opus-5", effort: "high",
  ticket: "", pr: "", tokensCacheCreate: 0, tokensOut: 0, wallS: 0, turns: 1, harness: "omp", subagentType: "",
  tokensIn: 0, tokensCacheRead: 0, tokensCacheWrite1h: 0, cost: 0, dispatchModel: o.model ?? "claude-opus-5", workS: 60, ...o,
});
const tier = (o) => ({
  run_date: DAY, class: "", tier: "", closed_own_ticket: "yes", minted_false_claim: "no", note: "n",
  sizing: "light", profile: "small", loc: "10", files: "1", ...o,
});
const corpus = () => ({ members: [], tiers: [] });
// One ruled PR at `cell`: its admissible member row that opened the PR, and its verdict.
function ruled(rows, { ticket, cell = "slow-high", fail = false }) {
  const [role, level] = cell.split("-");
  rows.members.push(member({
    agent: `impl-${ticket}`, ticket: String(ticket), pr: String(ticket + 5000), effort: level, model: MODEL_OF[role], subagentType: `fleet-implementer-${cell}`,
  }));
  rows.tiers.push(tier({ ticket: String(ticket), pr: String(ticket + 5000), minted_false_claim: fail ? "yes" : "no" }));
}

const membersTsv = (rows) => `# ${MEMBER_COLUMNS.join("\t")}\n${rows.length ? formatTsv(rows) : ""}`;
const tiersTsv = (rows) => `# ${TIER_COLUMNS.join("\t")}\n${rows.map((r) => `${formatRow(r)}\n`).join("")}`;

// Answers the cost report's `pr list` from GH_FIXTURE, as the search would (its `created:` window, cut at 1,000), or with
// the fixture's `raw` text as it stands when it has one; logs each argv to GH_LOG.
const GH_STUB = `#!/usr/bin/env node
const fs = require("node:fs");
${SEARCH_STUB_SRC}
const args = process.argv.slice(2);
fs.appendFileSync(process.env.GH_LOG, JSON.stringify(args) + "\\n");
const fx = JSON.parse(fs.readFileSync(process.env.GH_FIXTURE, "utf8"));
if (args.slice(0, 2).join(" ") === "pr list") process.stdout.write(fx.raw ?? JSON.stringify(searchPrs(fx.prs, args, FIRST_DAY)));
else { process.stderr.write("gh stub: unexpected " + args.join(" ")); process.exit(9); }
`;

function write(root, rel, text) {
  mkdirSync(dirname(join(root, rel)), { recursive: true });
  writeFileSync(join(root, rel), text);
}

// With `layout` (tests/support/git-layouts.mjs's submodule) the corpus is committed in the submodule's work tree, `repo`,
// and `workspace`, the home of `.fleet/`, is its git dir; otherwise they are one directory.
function fixture({ rows = corpus(), prs = [], layout = null } = {}) {
  const root = layout === null ? tempDir("metrics-refresh-") : layout.root;
  const repo = layout === null ? join(root, "repo") : layout.main;
  const workspace = layout === null ? repo : layout.gitDir;
  if (layout === null) git(root, ["init", "--quiet", "-b", "main", repo]);
  write(repo, ".gitignore", ".fleet/\n");
  write(repo, "docs/metrics/member-outcomes.tsv", membersTsv(rows.members));
  write(repo, "docs/metrics/tier-outcomes.tsv", tiersTsv(rows.tiers));
  git(repo, ["add", "-A"]);
  git(repo, ["commit", "--quiet", "-m", "corpus"]);
  mkdirSync(join(root, "bin"));
  writeExecStub(join(root, "bin", "gh"), GH_STUB);
  writeFileSync(join(root, "gh.json"), JSON.stringify({ prs }));
  const log = join(root, "gh.log");
  return {
    root, repo, workspace,
    run({ cwd = repo, args = ["--repo", repo] } = {}) {
      return spawnSync(process.execPath, [SCRIPT, ...args], {
        cwd, encoding: "utf8",
        env: { ...ENV, PATH: `${join(root, "bin")}:${process.env.PATH}`, GH_FIXTURE: join(root, "gh.json"), GH_LOG: log },
      });
    },
    ghCalls: () => (existsSync(log) ? readFileSync(log, "utf8").trim().split("\n").map((l) => JSON.parse(l)) : []),
  };
}

const merged = (number) => ({ number, state: "MERGED", mergedAt: `${DAY}T12:00:00Z` });

test("with no --repo it works on the main checkout of the cwd's repository, and a second run changes nothing", () => {
  const rows = corpus();
  ruled(rows, { ticket: 1 });
  const f = fixture({ rows, prs: [merged(5001)] });
  const wt = join(f.root, "wt");
  git(f.repo, ["worktree", "add", "--quiet", wt]);
  const r = f.run({ cwd: wt, args: [] });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /metrics-refresh: member-outcomes: already \d+ columns/);
  assert.match(r.stdout, /metrics-refresh: cost report: 1 merged PR; \.fleet\/cost-report\.json computed /);
  assert.equal(existsSync(join(f.repo, COST_REPORT)), true);
  assert.equal(existsSync(join(wt, ".fleet")), false, "nothing is written under the linked worktree");
  const members = readFileSync(join(f.repo, "docs", "metrics", "member-outcomes.tsv"), "utf8");

  const again = f.run({ cwd: wt, args: [] });
  assert.equal(again.status, 0, again.stderr);
  assert.equal(readFileSync(join(f.repo, "docs", "metrics", "member-outcomes.tsv"), "utf8"), members);
});

test("in a submodule with no --repo, .fleet/ stays in its git dir and docs/metrics/ is the work tree's, from the work tree or a linked worktree of it", (t) => {
  const rows = corpus();
  ruled(rows, { ticket: 1 });
  const layout = submoduleWorktree(t);
  const f = fixture({ rows, prs: [merged(5001)], layout });
  const r = f.run({ cwd: layout.main, args: [] });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(existsSync(join(f.workspace, COST_REPORT)), true, "the report is written in the workspace");
  assert.equal(existsSync(join(f.repo, ".fleet")), false, "no .fleet/ under the work tree");
  assert.equal(existsSync(join(f.workspace, "docs")), false, "no docs/ under the git dir");

  // The same answer from a linked worktree: the corpus is the main checkout's, the report the workspace's.
  rmSync(join(f.workspace, COST_REPORT));
  const again = f.run({ cwd: layout.cwd, args: [] });
  assert.equal(again.status, 0, again.stderr);
  assert.equal(existsSync(join(f.workspace, COST_REPORT)), true);
  assert.equal(existsSync(join(layout.cwd, "docs")), false, "nothing is written under the linked worktree");
  assert.equal(existsSync(join(layout.cwd, ".fleet")), false);
});

test("--repo from a cwd outside the repository works inside it", () => {
  const f = fixture();
  const r = f.run({ cwd: f.root });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /metrics-refresh: cost report: 0 merged PRs; /);
  assert.equal(existsSync(join(f.repo, COST_REPORT)), true);
});

test("a workspace an earlier plugin left Router files in finishes with no error, and reads and removes none of them", () => {
  const f = fixture();
  const files = {
    ".fleet/router-fit.json": "{ not a fit",
    ".fleet/cost-guard.json": "{\"verdict\":\"tripped\"}\n",
    ".fleet/ticket-features.pending.tsv": "run_date\tsession\n2026-10-03\ts\n",
    "docs/metrics/ticket-features.tsv": "run_date\tsession\tagent\n",
  };
  for (const [rel, text] of Object.entries(files)) write(f.repo, rel, text);
  const r = f.run();
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stderr, "");
  for (const [rel, text] of Object.entries(files)) assert.equal(readFileSync(join(f.repo, rel), "utf8"), text, `${rel} is as it was`);
});

test("the duties that routed the Pulls are gone: no drain, guard or Fit line, and their flags are usage errors", () => {
  const f = fixture();
  const r = f.run();
  assert.equal(r.status, 0, r.stderr);
  assert.doesNotMatch(r.stdout, /drain|cost guard|fit/);
  for (const args of [["--no-fit"], ["--model-roles", "x"], ["--catalog", "x"]]) {
    assert.equal(f.run({ args: ["--repo", f.repo, ...args] }).status, 2, args.join(" "));
  }
});

test("a member-outcomes corpus that cannot be widened fails the run before the cost report", () => {
  const f = fixture();
  write(f.repo, "docs/metrics/member-outcomes.tsv", "a\tb\tc\n");
  write(f.repo, COST_REPORT, "{\"computed_at\":\"2000-01-01T00:00:00.000Z\"}\n");
  const r = f.run();
  assert.equal(r.status, 1);
  assert.match(r.stderr, /metrics-refresh: member-outcomes failed: docs\/metrics\/member-outcomes\.tsv: malformed row/);
  assert.doesNotMatch(r.stdout, /cost report/);
  assert.equal(JSON.parse(readFileSync(join(f.repo, COST_REPORT), "utf8")).computed_at, "2000-01-01T00:00:00.000Z", "the old report stays");
});

test("usage: only the declared flag and no positional, else exit 2", () => {
  const f = fixture();
  for (const args of [["--bogus"], ["phase-0"], ["--repo"]]) {
    const r = f.run({ args });
    assert.equal(r.status, 2, `${args.join(" ")}: ${r.stderr}`);
  }
});

test("the cost report is computed and written where there is no ticket-features.tsv, router-fit.json or cost-guard.json, with its computed_at", () => {
  const rows = corpus();
  ruled(rows, { ticket: 1 });
  ruled(rows, { ticket: 2, cell: "task-high", fail: true });
  const f = fixture({ rows, prs: [merged(5001), merged(5002)] });
  const r = f.run();
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /metrics-refresh: cost report: 2 merged PRs; \.fleet\/cost-report\.json computed /);
  const report = JSON.parse(readFileSync(join(f.repo, COST_REPORT), "utf8"));
  assert.ok(Number.isFinite(Date.parse(report.computed_at)));
  assert.equal(report.window_start, DAY);
  assert.deepEqual(report.cells.map((c) => [c.cell, c.generations[0].merged_prs, c.generations[0].fail_rate.failed]), [["slow-high", 1, 0], ["task-high", 1, 1]]);
  assert.equal(existsSync(join(f.repo, `${COST_REPORT}.tmp`)), false, "written through a rename");
});

test("a cost report that cannot be computed is a line and leaves the old file and the exit status as they were", () => {
  const rows = corpus();
  ruled(rows, { ticket: 1 });
  rows.members.push(member({ agent: "impl-9", ticket: "9", pr: "9999", subagentType: "fleet-implementer-slow-high", workS: "abc" }));
  const f = fixture({ rows, prs: [5001, 9999].map(merged) });
  write(f.repo, COST_REPORT, "{\"computed_at\":\"2000-01-01T00:00:00.000Z\"}\n");
  const r = f.run();
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /metrics-refresh: cost report: failed — member-outcomes row session \S+ agent impl-9: work_s 'abc' is not a number/);
  assert.equal(JSON.parse(readFileSync(join(f.repo, COST_REPORT), "utf8")).computed_at, "2000-01-01T00:00:00.000Z");
});

test("a cost report failure whose message spans lines prints its first line only", () => {
  const rows = corpus();
  ruled(rows, { ticket: 1 });
  const f = fixture({ rows });
  writeFileSync(join(f.root, "gh.json"), JSON.stringify({ prs: [], raw: "abc\ndef" }));
  const r = f.run();
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^metrics-refresh: cost report: failed — gh pr list: .*"abc$/m);
  assert.doesNotMatch(r.stdout, /def" is not valid JSON/, "the message's later lines stay out of the line");
});

test("a workspace with no member-outcomes or tier-outcomes yet skips the cost report with a line naming the file and reads no PRs", () => {
  const f = fixture();
  rmSync(join(f.repo, "docs", "metrics", "tier-outcomes.tsv"));
  const r = f.run();
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /metrics-refresh: cost report: skipped, docs\/metrics\/tier-outcomes\.tsv not found — \.fleet\/cost-report\.json left as it is/);
  assert.equal(existsSync(join(f.repo, COST_REPORT)), false);
  assert.deepEqual(f.ghCalls(), []);
});
