// `closeout.mjs`: the end of a run as `begin` and `finish`, each a list of
// named steps with a receipt in `.fleet/closeout.json`.
//
// Every case runs the real script against a throwaway repository (a real clone
// of a real bare origin) with a copy of the plugin's scripts directory in
// which the external steps that need a live run (`fleet-tick.mjs`,
// `member-outcomes.mjs`, `metrics-refresh.mjs`, `fleet-heartbeat.mjs`,
// `release-ticket.sh`) are stubs that log their call and answer from a control
// file the case writes. `ledger.mjs` and `tier-outcomes.mjs` stay real, so the
// ledger the release step reads and the warning the tier-outcomes step parses
// are the scripts' own; `gh` is a stub on PATH. No network, no omp.

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, linkSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { tempDir } from "./support/temp-dir.mjs";
import { writeExecStub } from "./support/exec-stub.mjs";
import { ref, prUrl } from "./support/queue-gh.mjs";
import { encodeProjectDir } from "../plugin/scripts/member-record.mjs";
import { COLUMNS } from "../plugin/scripts/tier-outcomes.mjs";
import { scratchRoot } from "../plugin/scripts/fleet-dir.mjs";
import { inertVerdict } from "../plugin/scripts/finisher-scope.mjs";
import { commitAndPr } from "../plugin/scripts/closeout.mjs";

const PLUGIN = fileURLToPath(new URL("../plugin/", import.meta.url));
const REAL_SCRIPTS = join(PLUGIN, "scripts");
const RUN_AT = 1_700_000_000_000;

// closeout.mjs runs `git commit` itself, so the fixture supplies the identity:
// a CI runner has none configured, and git there cannot guess a name.
const GIT_ENV = {
  ...process.env,
  GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com",
  GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com",
};
delete GIT_ENV.GIT_DIR;
delete GIT_ENV.GIT_WORK_TREE;
delete GIT_ENV.GH_REPO;
const git = (cwd, ...args) => {
  const r = spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd, encoding: "utf8", env: GIT_ENV });
  assert.equal(r.status, 0, `git ${args.join(" ")}: ${r.stderr}`);
  return r.stdout.trim();
};

const METRICS = ["docs/metrics/member-outcomes.tsv", "docs/metrics/tier-outcomes.tsv"];
const TICK_OVER = 'ACTION: run over → fleet-heartbeat.mjs --stop "<reason>"\n';
const SESSION = "2026-10-01T10-00-00-000Z_0a1b2c3d-0000-4000-8000-000000000001";
const SESSION_B = "2026-10-02T10-00-00-000Z_0a1b2c3d-0000-4000-8000-000000000002";
const TODAY = new Date().toISOString().slice(0, 10).replaceAll("-", "");
const BRANCH = `chore/run-artifacts-${TODAY}`;

// What every stub is: log the call, write what the control file says to write,
// then answer from `<name>.json` in the case's control directory — `{exit, out,
// err, write}`, `by[<args>]` for a script whose answer turns on its arguments,
// or `seq[<k>]` for its k-th call, the last entry answering every later one.
// `@HEAD@` in an answer is the head origin holds for the receipt's branch.
const DRIVER = `import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join } from "node:path";

const dir = process.env.CLOSEOUT_STUBS;
const control = (name) => {
  try {
    return JSON.parse(readFileSync(join(dir, name + ".json"), "utf8"));
  } catch {
    return {};
  }
};

const originHead = () => {
  const { branch } = JSON.parse(readFileSync(join(process.cwd(), ".fleet", "closeout.json"), "utf8"));
  const r = spawnSync("git", ["ls-remote", "origin", "refs/heads/" + branch], { encoding: "utf8" });
  return r.stdout.split("\\t")[0];
};

// \`order\` false: the caller already logged itself to order.log (gh does).
export function drive(name, args, order = true) {
  if (order) appendFileSync(join(dir, "order.log"), name + "\\n");
  const callsFile = join(dir, name + ".calls");
  const k = existsSync(callsFile) ? readFileSync(callsFile, "utf8").split("\\n").filter(Boolean).length : 0;
  appendFileSync(callsFile, JSON.stringify({ args, cwd: process.cwd(), GIT_DIR: process.env.GIT_DIR ?? null }) + "\\n");
  const c = control(name);
  const spec = (c.seq && c.seq[Math.min(k, c.seq.length - 1)]) || (c.by && c.by[args.join(" ")]) || c;
  for (const w of spec.write ?? []) appendFileSync(join(process.cwd(), w.file), w.text);
  const out = spec.out ?? "";
  process.stdout.write(out.includes("@HEAD@") ? out.replaceAll("@HEAD@", originHead()) : out);
  process.stderr.write(spec.err ?? "");
  process.exit(spec.exit ?? 0);
}

if (process.argv[1].endsWith("stub-driver.mjs")) {
  if (process.argv[2] === "--answer") drive(process.argv[3], process.argv.slice(4), false);
  else drive(process.argv[2], process.argv.slice(3));
}
`;

const MJS_STUBS = ["fleet-tick", "member-outcomes", "metrics-refresh", "fleet-heartbeat"];

// The plugin's scripts directory, copied once, with the external steps
// replaced. `ledger.mjs` becomes a shim: a subcommand the case names in
// `ledger-fail.json` is refused, every other is the real script's.
const TREE = tempDir("closeout-tree-");
cpSync(PLUGIN, join(TREE, "plugin"), { recursive: true });
const SCRIPTS = join(TREE, "plugin", "scripts");
writeFileSync(join(SCRIPTS, "stub-driver.mjs"), DRIVER);
// Other scripts import some of them for their exports (ledger.mjs takes the
// tick's), so the real module stays importable behind the stub and only its
// command line is replaced.
for (const n of MJS_STUBS) {
  cpSync(join(SCRIPTS, `${n}.mjs`), join(SCRIPTS, `${n}-real.mjs`));
  writeFileSync(join(SCRIPTS, `${n}.mjs`), `export * from "./${n}-real.mjs";
import { drive } from "./stub-driver.mjs";
import { isCLI } from "./is-cli.mjs";
if (isCLI(import.meta.url)) drive(${JSON.stringify(n)}, process.argv.slice(2));
`);
}
writeFileSync(join(SCRIPTS, "release-ticket.sh"), `#!/bin/sh\nexec node "$(dirname "$0")/stub-driver.mjs" release-ticket "$@"\n`);
// ci-state.mjs runs its query on import and nothing imports it, so its stub is
// the driver alone.
writeFileSync(join(SCRIPTS, "ci-state.mjs"), `import { drive } from "./stub-driver.mjs";\ndrive("ci-state", process.argv.slice(2));\n`);
cpSync(join(SCRIPTS, "ledger.mjs"), join(SCRIPTS, "ledger-real.mjs"));
writeFileSync(join(SCRIPTS, "ledger.mjs"), `import { readFileSync } from "node:fs";
import { join } from "node:path";
let fail = {};
try {
  fail = JSON.parse(readFileSync(join(process.env.CLOSEOUT_STUBS, "ledger-fail.json"), "utf8"));
} catch {
  // No control file: nothing is refused.
}
if (fail[process.argv[2]]) {
  process.stderr.write(fail[process.argv[2]]);
  process.exit(2);
}
await import("./ledger-real.mjs");
`);
const SCRIPT = join(SCRIPTS, "closeout.mjs");

// `gh pr view <n> --json closingIssuesReferences,url` answers PR <n>'s url and
// the references in gh.refs, when the test wrote one. The merge step's two
// calls answer from the driver: `gh pr view <n> --json
// state,headRefOid,mergeStateStatus` as `gh-view`, `gh pr merge` as
// `gh-merge`. Every other call is answered with gh.json.
const GH_STUB = `#!/bin/sh
printf 'gh\\n' >> "$CLOSEOUT_STUBS/order.log"
printf '%s GH_REPO=[%s] GIT_DIR=[%s]\\n' "$(printf '%s' "$*" | tr '\\n' '|')" "\${GH_REPO-unset}" "\${GIT_DIR-}" >> "$CLOSEOUT_STUBS/gh.calls"
if [ -f "$CLOSEOUT_STUBS/gh.fail" ]; then echo "gh boom" >&2; exit 1; fi
if [ "$1 $2 $4 $5" = "pr view --json closingIssuesReferences,url" ] && [ -f "$CLOSEOUT_STUBS/gh.refs" ]; then
  printf '{"closingIssuesReferences":%s,"url":"%s%s"}\\n' "$(cat "$CLOSEOUT_STUBS/gh.refs")" "${prUrl("")}" "$3"
  exit 0
fi
if [ "$1 $2 $4 $5" = "pr view --json state,headRefOid,mergeStateStatus" ]; then exec node "${join(SCRIPTS, "stub-driver.mjs")}" --answer gh-view "$@"; fi
if [ "$1 $2" = "pr merge" ]; then exec node "${join(SCRIPTS, "stub-driver.mjs")}" --answer gh-merge "$@"; fi
cat "$CLOSEOUT_STUBS/gh.json"
if [ -f "$CLOSEOUT_STUBS/gh.dirty" ]; then printf 'late\\n' >> docs/metrics/member-outcomes.tsv; fi
`;

// The merge step's answers. `view` is the PR as `gh pr view` reads it, its
// head the one origin holds unless `head` names another; `ci` is
// `ci-state.mjs`'s payload at exit 0 (green), or at exit 1 (not green) with a
// run that has or has not completed.
const view = (state, mergeStateStatus, head = "@HEAD@") => ({ out: JSON.stringify({ state, headRefOid: head, mergeStateStatus }) + "\n" });
const RUN = (status) => ({ workflowFile: "ci.yml", event: "pull_request", runId: 1, attempt: 1, runHeadSha: "@HEAD@", status, conclusion: status === "completed" ? "failure" : "" });
const ciGreen = { out: JSON.stringify({ pr: 7, prHead: "@HEAD@", selector: "cache", runs: [{ ...RUN("completed"), conclusion: "success" }], verdict: "green", reasons: [] }) + "\n" };
const ciNotGreen = (status, reason) => ({ exit: 1, out: JSON.stringify({ pr: 7, prHead: "@HEAD@", selector: "cache", runs: [RUN(status)], verdict: "not-green", reasons: [reason] }) + "\n" });
const ciPending = ciNotGreen("in_progress", "run status is in_progress, not completed");

const HEADER = `# ${COLUMNS.join("\t")}\n`;
const tierRow = (pr, ticket) => [new Date().toISOString().slice(0, 10), pr, ticket, "routine", "", "", "", "a note", "", "", "", ""].join("\t");
const ledgerText = (rows = []) => `# Fleet run ledger\n\n## Rows\n${rows.map((r) => `- ${r}\n`).join("")}\n## Dispatched\n\n## Filed\n\n## Ruled\n`;

// A main checkout cloned from a bare origin with the two metrics files
// committed, a home directory of its own holding one omp session directory for
// the checkout, and control files that make every stub answer as a run that is
// over, whose metrics refresh grew both files, and whose Close-out PR is
// CLEAN on green CI and reads MERGED once merged.
function fixture() {
  const dir = realpathSync(tempDir("closeout-"));
  const origin = join(dir, "origin.git");
  const repo = join(dir, "repo");
  const home = join(dir, "home");
  const stubs = join(dir, "stubs");
  const bin = join(dir, "bin");
  for (const d of [home, stubs, bin]) mkdirSync(d);
  git(dir, "init", "-q", "--bare", "-b", "main", origin);
  git(dir, "clone", "-q", origin, repo);
  mkdirSync(join(repo, "docs", "metrics"), { recursive: true });
  writeFileSync(join(repo, "README"), "x\n");
  writeFileSync(join(repo, ".gitignore"), ".fleet/\n");
  writeFileSync(join(repo, METRICS[0]), "# member facts\n");
  writeFileSync(join(repo, METRICS[1]), HEADER);
  git(repo, "add", "-A");
  git(repo, "commit", "-q", "-m", "root");
  git(repo, "push", "-q", "-u", "origin", "main");
  writeExecStub(join(bin, "gh"), GH_STUB);
  const sessions = join(home, ".omp", "agent", "sessions", encodeProjectDir(repo, { home }));
  mkdirSync(join(sessions, SESSION), { recursive: true });
  const fleet = join(repo, ".fleet");
  mkdirSync(fleet);
  writeFileSync(join(fleet, "ledger.md"), ledgerText());
  const receiptPath = join(fleet, "closeout.json");
  const f = {
    dir, repo, home, stubs, origin, sessions, fleet, receiptPath,
    control: (name, value) => writeFileSync(join(stubs, `${name}.json`), JSON.stringify(value)),
    calls: (name) => (existsSync(join(stubs, `${name}.calls`)) ? readFileSync(join(stubs, `${name}.calls`), "utf8").trim().split("\n").map((l) => JSON.parse(l)) : []),
    ghCalls: () => (existsSync(join(stubs, "gh.calls")) ? readFileSync(join(stubs, "gh.calls"), "utf8").trim().split("\n") : []),
    order: () => (existsSync(join(stubs, "order.log")) ? readFileSync(join(stubs, "order.log"), "utf8").trim().split("\n") : []),
    receipt: () => JSON.parse(readFileSync(receiptPath, "utf8")),
    setLedger: (rows) => writeFileSync(join(fleet, "ledger.md"), ledgerText(rows)),
    ledgerRead: () => {
      const r = spawnSync(process.execPath, [join(SCRIPTS, "ledger.mjs"), "read"], { cwd: repo, encoding: "utf8", env: { ...GIT_ENV, CLOSEOUT_STUBS: stubs } });
      assert.equal(r.status, 0, r.stderr);
      return JSON.parse(r.stdout);
    },
    ledgerRows: () => f.ledgerRead().rows,
    run: (cmd, args = [], { env = {}, cwd = repo, script = SCRIPT } = {}) => {
      const r = spawnSync(process.execPath, [script, ...(cmd === null ? [] : [cmd]), ...args], {
        cwd, encoding: "utf8",
        env: { ...GIT_ENV, HOME: home, PATH: `${bin}:${process.env.PATH}`, CLOSEOUT_STUBS: stubs, ...env },
      });
      return { status: r.status, out: r.stdout.split("\n").filter(Boolean), err: r.stderr, stdout: r.stdout };
    },
  };
  f.control("fleet-tick", { out: `ACTION: dispatch\n${TICK_OVER}` });
  f.control("member-outcomes", { err: "member-outcomes: scraped 3 of 4 members (1 dropped); docs/metrics/member-outcomes.tsv now holds 9 rows\n" });
  f.control("metrics-refresh", { write: METRICS.map((file) => ({ file, text: "a\tb\n" })) });
  f.control("fleet-heartbeat", { out: "stopped\n" });
  f.control("release-ticket", {});
  writeFileSync(join(stubs, "gh.json"), "https://example.test/o/r/pull/7\n");
  f.control("gh-view", { seq: [view("OPEN", "CLEAN"), view("MERGED", "CLEAN")] });
  f.control("ci-state", ciGreen);
  f.control("gh-merge", {});
  return f;
}

const stepLines = (out) => out.filter((l) => l.startsWith("closeout: "));
const FINISH_STEPS = ["tick", "scrape", "tier-outcomes", "metrics", "gather", "commit-and-pr", "phase0-receipt", "heartbeat-stop", "merge"];
const BEGIN_STEPS = ["drain", "release"];
const statusOf = (receipt, names) => Object.fromEntries(names.map((n) => [n, receipt.steps[n].status]));
const allOk = (names) => Object.fromEntries(names.map((n) => [n, "ok"]));

const releaseReceipt = (blockers) => JSON.stringify({ issue: 1, released: false, applied: true, blockers });

// ── begin ────────────────────────────────────────────────────────────────────

test("begin: drains the ledger, finds nothing to release, writes the receipt in .fleet/ and exits 0", () => {
  const f = fixture();
  const r = f.run("begin", ["--reason", "wrap up"]);
  assert.equal(r.status, 0, r.err + r.stdout);
  assert.deepEqual(stepLines(r.out), ["closeout: drain: ok", "closeout: release: ok"]);
  const receipt = f.receipt();
  assert.deepEqual(statusOf(receipt, BEGIN_STEPS), allOk(BEGIN_STEPS));
  assert.equal(receipt.reason, "wrap up");
  assert.match(receipt.begun, /^\d{4}-\d\d-\d\dT/);
  assert.equal(f.ledgerRead().drain, "wrap up");
  assert.deepEqual(f.order(), [], "no claim, so release-ticket.sh was never asked");
});

test("begin: the receipt lands in the main checkout's .fleet/ whatever directory the command runs from", () => {
  const f = fixture();
  const sub = join(f.repo, "docs");
  const r = f.run("begin", ["--reason", "wrap up"], { cwd: sub });
  assert.equal(r.status, 0, r.err + r.stdout);
  assert.equal(existsSync(f.receiptPath), true);
  assert.equal(existsSync(join(sub, "closeout.json")), false, "no cwd-relative receipt");
  assert.equal(existsSync(join(f.repo, "closeout.json")), false);
});

test("begin: a second drain is the standing marker at exit 0, so the step is ok and the reason stays", () => {
  const f = fixture();
  assert.equal(f.run("begin", ["--reason", "first"]).status, 0);
  writeFileSync(f.receiptPath, "{}\n");
  const r = f.run("begin", ["--reason", "second"]);
  assert.equal(r.status, 0, r.err + r.stdout);
  assert.deepEqual(stepLines(r.out), ["closeout: drain: ok", "closeout: release: ok"]);
  assert.equal(f.ledgerRead().drain, "first");
});

test("begin: a pristine claim is released and settled `released` on the ledger", () => {
  const f = fixture();
  f.setLedger(["#12 impl-12 · some prose", "#13 impl-13=PR#40"]);
  const r = f.run("begin", ["--reason", "wrap up"]);
  assert.equal(r.status, 0, r.err + r.stdout);
  assert.deepEqual(f.calls("release-ticket").map((c) => c.args), [["12", "impl-12", "implementer", "--apply"]], "the claim with a PR is not released");
  assert.deepEqual(f.ledgerRows(), ["#12 impl-12=released · some prose", "#13 impl-13=PR#40"]);
  assert.match(r.stdout, /released #12/);
  assert.equal(f.receipt().steps.release.status, "ok");
});

test("begin: a claim with a commit is a NEED hand-release line and the next claim is still released", () => {
  const f = fixture();
  f.setLedger(["#12 impl-12", "#13 impl-13"]);
  f.control("release-ticket", { by: { "12 impl-12 implementer --apply": { exit: 1, out: releaseReceipt(["1 commit ahead of origin/main", "a worktree with changes"]) } } });
  const r = f.run("begin", ["--reason", "wrap up"]);
  assert.equal(r.status, 4, r.err + r.stdout);
  assert.match(r.stdout, /^NEED hand-release #12 1 commit ahead of origin\/main; a worktree with changes$/m);
  assert.deepEqual(f.calls("release-ticket").map((c) => c.args[0]), ["12", "13"], "the loop went on past the refusal");
  assert.deepEqual(f.ledgerRows(), ["#12 impl-12", "#13 impl-13=released"], "only the released claim is settled");
  const receipt = f.receipt();
  assert.equal(receipt.steps.release.status, "pending");
  assert.match(receipt.steps.release.output, /NEED hand-release #12/);
  assert.match(receipt.begun, /^\d{4}-\d\d-\d\dT/, "begin's steps ran to the end");
});

test("begin: a refusal in prose, before release-ticket.sh could write its receipt, names the first line it printed", () => {
  const f = fixture();
  f.setLedger(["#12 impl-12"]);
  f.control("release-ticket", { exit: 2, err: "release-ticket: cannot read json.sh\nsecond line\n" });
  const r = f.run("begin", ["--reason", "wrap up"]);
  assert.equal(r.status, 4, r.err + r.stdout);
  assert.match(r.stdout, /^NEED hand-release #12 release-ticket: cannot read json\.sh$/m);
});

test("begin: a re-run after the NEED is met skips the ok drain and releases the claim", () => {
  const f = fixture();
  f.setLedger(["#12 impl-12"]);
  f.control("release-ticket", { exit: 1, out: releaseReceipt(["1 commit ahead"]) });
  assert.equal(f.run("begin", ["--reason", "wrap up"]).status, 4);
  f.control("release-ticket", {});
  const r = f.run("begin", ["--reason", "wrap up"]);
  assert.equal(r.status, 0, r.err + r.stdout);
  assert.deepEqual(statusOf(f.receipt(), BEGIN_STEPS), allOk(BEGIN_STEPS));
  assert.deepEqual(f.ledgerRows(), ["#12 impl-12=released"]);
  assert.equal(f.calls("release-ticket").length, 2, "release ran again; drain, being ok, did not");
});

test("begin: a `bailed` token and a retry member are released, a settled `bailed` one is left as it is", () => {
  const f = fixture();
  f.setLedger(["#20 impl-20=bailed", "#21 impl-21=bailed impl-21-b", "#22 impl-22=PR#40", "#23 impl-23=released", "#24 impl-24-c · replacement"]);
  const r = f.run("begin", ["--reason", "wrap up"]);
  assert.equal(r.status, 0, r.err + r.stdout);
  assert.deepEqual(f.calls("release-ticket").map((c) => c.args.slice(0, 2)), [["20", "impl-20"], ["21", "impl-21"], ["24", "impl-24"]], "the claim is the pair impl-<N>, whatever the member that worked it was called");
  assert.deepEqual(f.ledgerRows(), ["#20 impl-20=bailed", "#21 impl-21=bailed impl-21-b=released", "#22 impl-22=PR#40", "#23 impl-23=released", "#24 impl-24-c=released · replacement"]);
});

test("begin: a settle that fails after the release is shown, not dropped", () => {
  const f = fixture();
  f.setLedger(["#12 impl-12"]);
  f.control("ledger-fail", { settle: "ledger: ledger is locked\n" });
  const r = f.run("begin", ["--reason", "wrap up"]);
  assert.equal(r.status, 4, r.err + r.stdout);
  assert.match(r.stdout, /^NEED hand-release #12 released, but ledger\.mjs settle impl-12=released failed: ledger: ledger is locked$/m);
  assert.equal(f.receipt().steps.release.status, "pending");
});

test("begin: a drain the ledger refuses fails the step, exits 3 and never reaches the release", () => {
  const f = fixture();
  f.setLedger(["#12 impl-12"]);
  f.control("ledger-fail", { drain: "ledger: no drain today\n" });
  const r = f.run("begin", ["--reason", "wrap up"]);
  assert.equal(r.status, 3, r.err + r.stdout);
  assert.match(r.stdout, /^closeout: drain: failed$/m);
  assert.match(r.stdout, /no drain today/);
  assert.deepEqual(f.order(), []);
  const receipt = f.receipt();
  assert.deepEqual(statusOf(receipt, BEGIN_STEPS), { drain: "failed", release: "pending" });
  assert.equal(receipt.begun, null);
});

test("begin and finish share one receipt: a finish after a begin runs every step", () => {
  const f = fixture();
  assert.equal(f.run("begin", ["--reason", "wrap up"]).status, 0);
  const r = f.run("finish", ["--reason", "wrap up"]);
  assert.equal(r.status, 0, r.err + r.stdout);
  const receipt = f.receipt();
  assert.deepEqual(Object.keys(receipt.steps), [...BEGIN_STEPS, ...FINISH_STEPS]);
  assert.deepEqual(statusOf(receipt, [...BEGIN_STEPS, ...FINISH_STEPS]), allOk([...BEGIN_STEPS, ...FINISH_STEPS]));
});

test("finish over a receipt that holds only begin's two steps adds the rest and runs them", () => {
  const f = fixture();
  const at = new Date().toISOString();
  writeFileSync(f.receiptPath, JSON.stringify({ reason: "wrap up", begun: at, steps: { drain: { status: "ok", at, output: "" }, release: { status: "ok", at, output: "" } } }));
  const r = f.run("finish", ["--reason", "wrap up"]);
  assert.equal(r.status, 0, r.err + r.stdout);
  assert.deepEqual(Object.keys(f.receipt().steps), [...BEGIN_STEPS, ...FINISH_STEPS]);
  assert.deepEqual(statusOf(f.receipt(), [...BEGIN_STEPS, ...FINISH_STEPS]), allOk([...BEGIN_STEPS, ...FINISH_STEPS]));
});

test("a finish before any begin leaves begin's steps pending in the receipt, and a later begin runs them", () => {
  const f = fixture();
  assert.equal(f.run("finish", ["--reason", "wrap up"]).status, 0);
  assert.deepEqual(statusOf(f.receipt(), BEGIN_STEPS), { drain: "pending", release: "pending" });
  const r = f.run("begin", ["--reason", "wrap up"]);
  assert.equal(r.status, 0, r.err + r.stdout);
  assert.deepEqual(statusOf(f.receipt(), BEGIN_STEPS), allOk(BEGIN_STEPS));
});

// ── finish ───────────────────────────────────────────────────────────────────

test("finish: runs the steps in order, one status line each, heartbeat --stop before the merge, and exits 0", () => {
  const f = fixture();
  const r = f.run("finish", ["--reason", "wrap up"]);
  assert.equal(r.status, 0, r.err + r.stdout);
  assert.deepEqual(stepLines(r.out), FINISH_STEPS.map((n) => `closeout: ${n}: ok`));
  assert.deepEqual(statusOf(f.receipt(), FINISH_STEPS), allOk(FINISH_STEPS));
  assert.deepEqual(f.order(), ["fleet-tick", "member-outcomes", "metrics-refresh", "gh", "fleet-heartbeat", "gh", "ci-state", "gh", "gh"], "pr create, the stop, then pr view, ci-state, pr merge and the pr view that confirms it");
  assert.deepEqual(f.calls("fleet-heartbeat")[0].args, ["--stop", "wrap up"]);
  assert.deepEqual(f.calls("metrics-refresh")[0].args, [], "close-out runs the metrics refresh with no flag");
  assert.equal(git(f.repo, "branch", "--show-current"), "main", "the checkout is back on main");
});

test("finish: the tick runs with the In-flight bound phase0.json records, and with none when there is no phase0.json or it records none — the caps play no part", () => {
  const f = fixture();
  writeFileSync(join(f.fleet, "phase0.json"), JSON.stringify({ caps: { impl: 3, review: 5 }, inFlight: 4 }));
  assert.equal(f.run("finish", ["--reason", "wrap up"]).status, 0);
  assert.deepEqual(f.calls("fleet-tick")[0].args, ["--in-flight", "4"]);

  const k = fixture();
  writeFileSync(join(k.fleet, "phase0.json"), JSON.stringify({ caps: { impl: 3, review: 5 } }));
  assert.equal(k.run("finish", ["--reason", "wrap up"]).status, 0);
  assert.deepEqual(k.calls("fleet-tick")[0].args, [], "caps recorded without a bound pass no bound");

  const h = fixture();
  assert.equal(h.run("finish", ["--reason", "wrap up"]).status, 0);
  assert.deepEqual(h.calls("fleet-tick")[0].args, []);

  const bad = fixture();
  writeFileSync(join(bad.fleet, "phase0.json"), "{not json");
  const r = bad.run("finish", ["--reason", "wrap up"]);
  assert.equal(r.status, 3, r.err + r.stdout);
  assert.match(r.stdout, /closeout: tick: failed\n\s+cannot read .*phase0\.json/);
  assert.deepEqual(bad.order(), []);
});

test("finish: merges the Close-out PR whatever the receipt's merge reads — a run whose merge bot is off closes out as any other", () => {
  const orders = [];
  for (const merge of [true, false]) {
    const f = fixture();
    writeFileSync(join(f.fleet, "phase0.json"), JSON.stringify({ inFlight: 4, merge }));
    const r = f.run("finish", ["--reason", "wrap up"]);
    assert.equal(r.status, 0, `merge ${merge}: ${r.err}${r.stdout}`);
    assert.equal(f.calls("gh-merge").length, 1, `merge ${merge}: finish merges its own PR`);
    assert.deepEqual(stepLines(r.out), FINISH_STEPS.map((n) => `closeout: ${n}: ok`), `merge ${merge}`);
    orders.push(f.order());
  }
  assert.deepEqual(orders[1], orders[0], "the same calls in the same order");
});

test("finish: exits 3 and runs nothing after it unless the tick's last line is `ACTION: run over`", () => {
  for (const out of ["ACTION: dispatch\nACTION: HOLD (draining)\n", "ACTION: run over\nACTION: dispatch\n", ""]) {
    const f = fixture();
    f.control("fleet-tick", { out });
    const r = f.run("finish", ["--reason", "wrap up"]);
    assert.equal(r.status, 3, JSON.stringify(out) + r.err + r.stdout);
    assert.match(r.stdout, /^closeout: tick: failed$/m);
    assert.deepEqual(f.order(), ["fleet-tick"]);
    assert.deepEqual(statusOf(f.receipt(), FINISH_STEPS), { tick: "failed", scrape: "pending", "tier-outcomes": "pending", metrics: "pending", gather: "pending", "commit-and-pr": "pending", "phase0-receipt": "pending", "heartbeat-stop": "pending", merge: "pending" });
  }
  const f = fixture();
  f.control("fleet-tick", { exit: 1, err: "fleet-tick: cannot read the ledger\n" });
  const r = f.run("finish", ["--reason", "wrap up"]);
  assert.equal(r.status, 3);
  assert.match(r.stdout, /fleet-tick: cannot read the ledger/);
});

test("finish: scrapes every session directory for this cwd, prints each yield line, and leaves loose transcripts alone", () => {
  const f = fixture();
  mkdirSync(join(f.sessions, SESSION_B));
  writeFileSync(join(f.sessions, "2026-10-03T10-00-00-000Z_main.jsonl"), "{}\n");
  const r = f.run("finish", ["--reason", "wrap up"]);
  assert.equal(r.status, 0, r.err + r.stdout);
  assert.deepEqual(f.calls("member-outcomes").map((c) => c.args), [[join(f.sessions, SESSION)], [join(f.sessions, SESSION_B)]]);
  assert.equal(f.calls("member-outcomes")[0].cwd, f.repo);
  assert.match(r.stdout, new RegExp(`${SESSION}: member-outcomes: scraped 3 of 4 members \\(1 dropped\\)`));
  assert.match(r.stdout, new RegExp(`${SESSION_B}: member-outcomes: scraped 3 of 4 members`));
});

test("finish: a scraper that exits non-zero fails the step, and nothing after it runs", () => {
  const f = fixture();
  f.control("member-outcomes", { exit: 2, err: "member-outcomes: cannot read the session directory\n" });
  const r = f.run("finish", ["--reason", "wrap up"]);
  assert.equal(r.status, 3, r.err + r.stdout);
  assert.match(r.stdout, /closeout: scrape: failed\n\s+member-outcomes\.mjs .* failed: member-outcomes: cannot read the session directory/);
  assert.deepEqual(f.order(), ["fleet-tick", "member-outcomes"]);
});

test("finish: no session directory for this cwd is said so, in the step's output", () => {
  const f = fixture();
  rmSync(f.sessions, { recursive: true });
  const r = f.run("finish", ["--reason", "wrap up"]);
  assert.equal(r.status, 0, r.err + r.stdout);
  assert.match(r.stdout, /closeout: scrape: ok\n\s+no session directory at /);
  assert.deepEqual(f.calls("member-outcomes"), []);
});

// The ledger rows the real tier-outcomes check --live reads: PR 23 and PR 30
// are reviewed, PR 20 is reviewed and has its row.
const REVIEWED = [
  "#10 impl-10=PR#20 · reviewed=abcdef1:0/0/0:run-abcdef1r",
  "#13 impl-13=PR#23 · reviewed=abcdef2:1/0/0:run-abcdef2r",
  "#30 review=member:review-pr-30 · reviewed=abcdef3:0/1/0:run-abcdef3r",
  "#14 impl-14=PR#24 · review=member:review-pr-24",
];

test("finish: exits 4 naming each reviewed= PR without a tier-outcomes row, and a re-run after the rows are appended proceeds from that step", () => {
  const f = fixture();
  writeFileSync(join(f.repo, METRICS[1]), HEADER + tierRow(20, 10) + "\n");
  git(f.repo, "commit", "-q", "-am", "a row");
  git(f.repo, "push", "-q");
  f.setLedger(REVIEWED);
  const r = f.run("finish", ["--reason", "wrap up"]);
  assert.equal(r.status, 4, r.err + r.stdout);
  assert.deepEqual(r.out.filter((l) => l.startsWith("NEED ")), ["NEED tier-outcomes append 23", "NEED tier-outcomes append 30"]);
  assert.match(r.stdout, /^closeout: tier-outcomes: pending$/m);
  assert.deepEqual(f.order().filter((n) => n !== "gh"), ["fleet-tick", "member-outcomes"], "the metrics refresh and everything after it waits");
  assert.deepEqual(f.ghCalls().filter((l) => !l.startsWith("pr view ")), [], "the step only reads PRs; nothing was created or edited");
  assert.deepEqual(statusOf(f.receipt(), FINISH_STEPS), { tick: "ok", scrape: "ok", "tier-outcomes": "pending", metrics: "pending", gather: "pending", "commit-and-pr": "pending", "phase0-receipt": "pending", "heartbeat-stop": "pending", merge: "pending" });

  writeFileSync(join(f.repo, METRICS[1]), HEADER + [tierRow(20, 10), tierRow(23, 13), tierRow(30, 30)].join("\n") + "\n");
  const again = f.run("finish", ["--reason", "wrap up"]);
  assert.equal(again.status, 0, again.err + again.stdout);
  assert.deepEqual(statusOf(f.receipt(), FINISH_STEPS), allOk(FINISH_STEPS));
  assert.deepEqual(f.order().filter((n) => n === "fleet-tick" || n === "member-outcomes"), ["fleet-tick", "member-outcomes"], "the ok steps were not run again");
  assert.deepEqual(f.calls("metrics-refresh").length, 1);
});

// #3611: a reviewed PR that closes no issue and that no settled impl token names
// (a `Refs`-only step) takes no tier-outcomes row, so it never holds the close-out up.
test("finish: reviewed= PRs that close no issue and name no implementer need no tier-outcomes row, and the run closes", () => {
  const f = fixture();
  writeFileSync(join(f.repo, METRICS[1]), HEADER + tierRow(20, 10) + "\n");
  git(f.repo, "commit", "-q", "-am", "a row");
  git(f.repo, "push", "-q");
  f.setLedger([REVIEWED[0], "#13 PR#23 · reviewed=abcdef2:1/0/0:run-abcdef2r", REVIEWED[2]]);
  writeFileSync(join(f.stubs, "gh.refs"), "[]");
  const r = f.run("finish", ["--reason", "wrap up"]);
  assert.equal(r.status, 0, r.err + r.stdout);
  assert.deepEqual(r.out.filter((l) => l.startsWith("NEED ")), []);
  assert.deepEqual(statusOf(f.receipt(), FINISH_STEPS), allOk(FINISH_STEPS));
  assert.deepEqual(f.ghCalls().filter((l) => l.includes(" --json closingIssuesReferences,url ")).map((l) => l.split(" GH_REPO=")[0]), ["pr view 23 --json closingIssuesReferences,url", "pr view 30 --json closingIssuesReferences,url"]);
});

// #3664: a reviewed PR that closes several issues and that no settled impl token
// names (a fold-in of review deferrals) takes no row either, and the run closes.
test("finish: reviewed= PRs that close several issues and name no implementer need no tier-outcomes row, and the run closes", () => {
  const f = fixture();
  writeFileSync(join(f.repo, METRICS[1]), HEADER + tierRow(20, 10) + "\n");
  git(f.repo, "commit", "-q", "-am", "a row");
  git(f.repo, "push", "-q");
  f.setLedger([REVIEWED[0], "#13 PR#23 · reviewed=abcdef2:1/0/0:run-abcdef2r", REVIEWED[2]]);
  writeFileSync(join(f.stubs, "gh.refs"), JSON.stringify([ref(14), ref(15)]));
  const r = f.run("finish", ["--reason", "wrap up"]);
  assert.equal(r.status, 0, r.err + r.stdout);
  assert.deepEqual(r.out.filter((l) => l.startsWith("NEED ")), []);
  assert.deepEqual(statusOf(f.receipt(), FINISH_STEPS), allOk(FINISH_STEPS));
});

// A PR that closes no issue but that a settled impl token names is asked for a row:
// append takes its ticket from that token.
test("finish: a reviewed= PR that closes no issue and that a settled impl token names is a NEED", () => {
  const f = fixture();
  writeFileSync(join(f.repo, METRICS[1]), HEADER + tierRow(20, 10) + "\n");
  git(f.repo, "commit", "-q", "-am", "a row");
  git(f.repo, "push", "-q");
  f.setLedger(REVIEWED);
  writeFileSync(join(f.stubs, "gh.refs"), "[]");
  const r = f.run("finish", ["--reason", "wrap up"]);
  assert.equal(r.status, 4, r.err + r.stdout);
  assert.deepEqual(r.out.filter((l) => l.startsWith("NEED ")), ["NEED tier-outcomes append 23"]);
});

test("finish: a tier-outcomes table the check refuses fails the step and prints what it said", () => {
  const f = fixture();
  writeFileSync(join(f.repo, METRICS[1]), HEADER + "not\ta row\n");
  const r = f.run("finish", ["--reason", "wrap up"]);
  assert.equal(r.status, 3, r.err + r.stdout);
  assert.match(r.stdout, /closeout: tier-outcomes: failed\n\s+tier-outcomes\.mjs check --live failed: .*malformed row/);
  assert.deepEqual(f.order(), ["fleet-tick", "member-outcomes"]);
});

test("finish: a metrics refresh that exits 1 or 2 fails the step with its own words, and --stop never runs", () => {
  for (const exit of [1, 2]) {
    const f = fixture();
    f.control("metrics-refresh", { exit, err: "metrics-refresh: member-outcomes failed: malformed row\n" });
    const r = f.run("finish", ["--reason", "wrap up"]);
    assert.equal(r.status, 3, r.err + r.stdout);
    assert.match(r.stdout, /closeout: metrics: failed\n\s+metrics-refresh\.mjs failed: metrics-refresh: member-outcomes failed: malformed row/);
    assert.deepEqual(f.calls("fleet-heartbeat"), [], "heartbeat-stop is the last step and is not run after a failed one");
    assert.deepEqual(f.ghCalls(), []);
    assert.equal(git(f.repo, "branch", "--list", "chore/*"), "", "no branch was made");
  }
});

// ── commit and PR ────────────────────────────────────────────────────────────

test("finish: the metrics branch carries one commit of exactly the two metrics files, is pushed, and the PR names the reason and the rows", () => {
  const f = fixture();
  writeFileSync(join(f.repo, "README"), "staged and unrelated\n");
  git(f.repo, "add", "README");
  const r = f.run("finish", ["--reason", "budget exhausted"]);
  assert.equal(r.status, 0, r.err + r.stdout);
  assert.deepEqual(git(f.repo, "show", "--name-only", "--format=", BRANCH).split("\n").sort(), METRICS);
  assert.equal(git(f.repo, "log", "-1", "--format=%s", BRANCH), "Closeout: budget exhausted");
  assert.equal(git(f.repo, "rev-list", "--count", `main..${BRANCH}`), "1");
  assert.match(git(f.dir, "--git-dir", f.origin, "branch", "--list", BRANCH), new RegExp(BRANCH), "pushed to origin");
  assert.equal(git(f.repo, "branch", "--show-current"), "main");
  assert.equal(git(f.repo, "diff", "--cached", "--name-only"), "README", "the unrelated staged file is still staged, in no commit");
  const create = f.ghCalls().filter((l) => l.startsWith("pr create"));
  assert.equal(create.length, 1);
  assert.match(create[0], new RegExp(`--head ${BRANCH} `));
  assert.match(create[0], /--title Closeout: budget exhausted /);
  assert.match(create[0], /--label patch /);
  assert.match(create[0], /Closeout: budget exhausted/);
  for (const file of METRICS) assert.match(create[0], new RegExp(`- ${file.replaceAll(".", "\\.")}: \\+1 -0`), `${file} row count`);
  assert.equal(f.receipt().pr, "https://example.test/o/r/pull/7");
  assert.equal(f.receipt().branch, BRANCH);
});

test("finish: a ticket-features.tsv an earlier plugin's drain grew before the update is committed with the run's metrics, not left on main", () => {
  const f = fixture();
  const features = "docs/metrics/ticket-features.tsv";
  writeFileSync(join(f.repo, features), "run_date\tsession\n");
  git(f.repo, "add", features);
  git(f.repo, "commit", "-q", "-m", "features history");
  git(f.repo, "push", "-q");
  writeFileSync(join(f.repo, features), "run_date\tsession\n2026-10-01\ts\n");
  const r = f.run("finish", ["--reason", "budget exhausted"]);
  assert.equal(r.status, 0, r.err + r.stdout);
  assert.deepEqual(git(f.repo, "show", "--name-only", "--format=", BRANCH).split("\n").sort(), [...METRICS, features].sort());
  assert.equal(git(f.repo, "status", "--porcelain", "--", features), "", "the drained rows are not left modified on main");
});

test("finish: a first-ever close-out with no docs/metrics/ corpus stages the one file the scrape wrote, and the check and the commit pass on the two that never existed", () => {
  const f = fixture();
  git(f.repo, "rm", "-q", "--", ...METRICS);
  git(f.repo, "commit", "-q", "-m", "no corpus yet");
  git(f.repo, "push", "-q", "origin", "main");
  mkdirSync(join(f.repo, "docs", "metrics"), { recursive: true });
  assert.equal(existsSync(join(f.repo, METRICS[1])), false);
  f.control("metrics-refresh", { write: [{ file: METRICS[0], text: "# member facts\n" }] });
  const r = f.run("finish", ["--reason", "stalled in phase 0"]);
  assert.equal(r.status, 0, r.err + r.stdout);
  assert.match(r.stdout, /closeout: tier-outcomes: ok/);
  assert.deepEqual(git(f.repo, "show", "--name-only", "--format=", BRANCH).split("\n"), [METRICS[0]]);
  assert.equal(git(f.repo, "rev-list", "--count", `main..${BRANCH}`), "1");
  assert.equal(f.receipt().pr, "https://example.test/o/r/pull/7");
});

test("finish: a tracked metrics file deleted from disk is committed as its deletion, not left unstaged on main", () => {
  const f = fixture();
  f.control("metrics-refresh", { write: [{ file: METRICS[1], text: HEADER + tierRow(20, 10) + "\n" }] });
  rmSync(join(f.repo, METRICS[0]));
  const r = f.run("finish", ["--reason", "budget exhausted"]);
  assert.equal(r.status, 0, r.err + r.stdout);
  assert.deepEqual(git(f.repo, "show", "--name-status", "--format=", BRANCH).split("\n").sort(), [`D\t${METRICS[0]}`, `M\t${METRICS[1]}`]);
  assert.equal(git(f.repo, "status", "--porcelain", "--", METRICS[0]), "");
});

test("finish: a tracked tier-outcomes.tsv deleted from disk fails the tier-outcomes step instead of passing 0 rows", () => {
  const f = fixture();
  rmSync(join(f.repo, METRICS[1]));
  const r = f.run("finish", ["--reason", "budget exhausted"]);
  assert.equal(r.status, 3, r.err + r.stdout);
  assert.match(r.stdout, /closeout: tier-outcomes: failed/);
  assert.match(r.stdout, /tier-outcomes\.tsv, which git tracks/);
});

// The archives `ledger.mjs rotate` leaves in `.fleet/` for one earlier run,
// and one review's evidence in the case's scratch root, beside what neither
// gathers: the run's recipe cache, its briefs, an archive of another name,
// a member report and the review's snapshot.
const STAMP = "2026-11-01T172207Z";
const RUN_RUN = "run-a1B2c3D4";
function earlierRun(f) {
  writeFileSync(join(f.fleet, `ledger.${STAMP}.md`), "# Fleet run ledger\n");
  writeFileSync(join(f.fleet, `phase0.${STAMP}.json`), `${JSON.stringify({ run: null, pluginVersion: "3.136.10", steps: {} })}\n`);
  writeFileSync(join(f.fleet, `closeout.${STAMP}.json`), "{}\n");
  writeFileSync(join(f.fleet, "ledger.2026-08-13-run442.md"), "# an old hand-named archive\n");
  writeFileSync(join(f.fleet, "recipe.json"), "{\"test\":\"./agent-test\"}\n");
  mkdirSync(join(f.fleet, `briefs.${STAMP}`));
  writeFileSync(join(f.fleet, `briefs.${STAMP}`, "impl-1.md"), "a brief\n");
  const scratch = scratchRoot({ cwd: f.repo, home: f.home });
  mkdirSync(join(scratch, "pr41", RUN_RUN, "snapshot"), { recursive: true });
  writeFileSync(join(scratch, "pr41", RUN_RUN, "review.json"), "{\"head\":\"abc\"}\n");
  writeFileSync(join(scratch, "pr41", RUN_RUN, "snapshot", "x.mjs"), "export {};\n");
  writeFileSync(join(scratch, "dispositions-fix-pr-41.json"), `${JSON.stringify({ run: RUN_RUN, entries: [] })}\n`);
  writeFileSync(join(scratch, "dispositions-fix-pr-41-b.json"), `${JSON.stringify({ run: RUN_RUN, entries: [] })}\n`);
  mkdirSync(join(scratch, "reports"));
  writeFileSync(join(scratch, "reports", "impl-1.json"), "{}\n");
}
const GATHERED = [
  `docs/metrics/reviews/41/${RUN_RUN}/dispositions-fix-pr-41-b.json`,
  `docs/metrics/reviews/41/${RUN_RUN}/dispositions-fix-pr-41.json`,
  `docs/metrics/reviews/41/${RUN_RUN}/review.json`,
  `docs/metrics/runs/${STAMP}/closeout.json`,
  `docs/metrics/runs/${STAMP}/ledger.md`,
  `docs/metrics/runs/${STAMP}/phase0.json`,
  `docs/metrics/runs/${STAMP}/plugin-version`,
];

test("finish: the gather and the commit carry an earlier run's records and a review's evidence as new files, the branch holds only docs/metrics/, and its diff is inert", () => {
  const f = fixture();
  earlierRun(f);
  const r = f.run("finish", ["--reason", "wrap up"]);
  assert.equal(r.status, 0, r.err + r.stdout);
  assert.match(r.stdout, /closeout: gather: ok\n\s+4 run record file\(s\) from .*\n\s+3 review evidence file\(s\) from /);
  assert.deepEqual(git(f.repo, "show", "--name-only", "--format=", BRANCH).split("\n").sort(), [...GATHERED, ...METRICS].sort());
  assert.deepEqual(git(f.repo, "diff", "--name-only", `main...${BRANCH}`).split("\n").filter((p) => !p.startsWith("docs/metrics/")), [], "the branch carries docs/metrics/ alone");
  assert.equal(git(f.repo, "show", `${BRANCH}:docs/metrics/runs/${STAMP}/plugin-version`), "3.136.10");
  assert.equal(git(f.repo, "show", `${BRANCH}:docs/metrics/reviews/41/${RUN_RUN}/review.json`), "{\"head\":\"abc\"}");
  assert.deepEqual(git(f.repo, "ls-tree", "-r", BRANCH, "--", "docs/metrics/").split("\n").map((l) => l.split(" ")[0]).filter((m) => m !== "100644"), [], "every file plain");
  const verdict = inertVerdict({ worktree: f.repo, pin: f.receipt().pin });
  assert.equal(verdict.verdict, "inert", JSON.stringify(verdict));
  assert.equal(git(f.repo, "branch", "--show-current"), "main");
  assert.equal(git(f.repo, "status", "--porcelain", "-uall"), "", "nothing gathered is left in main's work tree");
  const create = f.ghCalls().find((l) => l.startsWith("pr create"));
  assert.match(create, /- docs\/metrics\/runs\/: 4 file\(s\) added/);
  assert.match(create, /- docs\/metrics\/reviews\/: 3 file\(s\) added/);
});

test("finish: a file main already holds is gathered again byte for byte and adds nothing to the commit", () => {
  const f = fixture();
  earlierRun(f);
  mkdirSync(join(f.repo, "docs", "metrics", "runs", STAMP), { recursive: true });
  writeFileSync(join(f.repo, `docs/metrics/runs/${STAMP}/ledger.md`), "# Fleet run ledger\n");
  git(f.repo, "add", `docs/metrics/runs/${STAMP}/ledger.md`);
  git(f.repo, "commit", "-q", "-m", "an earlier close-out");
  git(f.repo, "push", "-q", "origin", "main");
  const r = f.run("finish", ["--reason", "wrap up"]);
  assert.equal(r.status, 0, r.err + r.stdout);
  const committed = git(f.repo, "show", "--name-only", "--format=", BRANCH).split("\n");
  assert.equal(committed.includes(`docs/metrics/runs/${STAMP}/ledger.md`), false, "the ledger main holds is not committed again");
  assert.equal(committed.includes(`docs/metrics/runs/${STAMP}/phase0.json`), true);
});

test("finish: nothing outside the allowlist is ever staged — a recipe, a transcript, a brief, a symlink and an executable under the record directories stay out and are named", () => {
  const f = fixture();
  const other = "2026-10-31T202750Z";
  const strays = [
    `docs/metrics/runs/${STAMP}/recipe.json`,
    `docs/metrics/runs/${STAMP}/session.jsonl`,
    `docs/metrics/runs/${STAMP}/briefs/impl-1.md`,
    `docs/metrics/reviews/41/${RUN_RUN}/brief.md`,
    `docs/metrics/runs/${other}/ledger.md`,
    `docs/metrics/runs/${other}/phase0.json`,
  ];
  for (const rel of strays) {
    mkdirSync(join(f.repo, rel, ".."), { recursive: true });
    if (rel.endsWith("ledger.md")) symlinkSync("../../../../README", join(f.repo, rel));
    else writeFileSync(join(f.repo, rel), "{}\n");
  }
  chmodSync(join(f.repo, `docs/metrics/runs/${other}/phase0.json`), 0o755);
  const r = f.run("finish", ["--reason", "wrap up"]);
  assert.equal(r.status, 0, r.err + r.stdout);
  assert.deepEqual(git(f.repo, "show", "--name-only", "--format=", BRANCH).split("\n").sort(), METRICS, "the metrics files alone");
  for (const rel of strays) assert.match(r.stdout, new RegExp(`not staged, not a run record isRunRecord\\(\\) allows: ${rel.replaceAll(".", "\\.")}`), rel);
  assert.equal(readFileSync(join(f.repo, "README"), "utf8"), "x\n", "the symlink's target is untouched");
});

test("commitAndPr switches back to main when the flow throws on its branch", () => {
  const f = fixture();
  git(f.repo, "config", "user.name", "t");
  git(f.repo, "config", "user.email", "t@example.com");
  mkdirSync(join(f.repo, "docs", "metrics", "runs", STAMP), { recursive: true });
  writeFileSync(join(f.repo, "docs", "metrics", "runs", STAMP, "ledger.md"), "# ledger\n");
  // The first save records the branch it cut; the second, after the push, is on the branch.
  let saves = 0;
  const save = () => { if (++saves === 2) throw new Error("receipt write failed"); };
  const state = { branch: null, pr: null, pin: null, rebase: null };
  assert.throws(() => commitAndPr({ cwd: f.repo, fleetDir: f.fleet, given: "chore/x", stem: "chore/x-", title: "t", tsvs: [], rebase: false, state, save }), /receipt write failed/);
  assert.equal(saves, 2, "the throw came from the save on the branch");
  assert.equal(git(f.repo, "branch", "--show-current"), "main");
});

const hook = (f, name, body) => writeExecStub(join(f.repo, ".git", "hooks", name), `#!/bin/sh\n${body}\n`);
const heldPath = (f, rel) => join(f.fleet, "held-records", rel);

test("finish: commits with a pre-commit hook that always fails, which is never run, record files left staged on main included", () => {
  const f = fixture();
  earlierRun(f);
  const ran = join(f.dir, "hook-ran");
  hook(f, "pre-commit", `touch "${ran}"; exit 1`);
  const staged = "docs/metrics/runs/2026-10-31T202750Z/ledger.md";
  mkdirSync(join(f.repo, staged, ".."), { recursive: true });
  writeFileSync(join(f.repo, staged), "# left staged\n");
  git(f.repo, "add", staged);
  const r = f.run("finish", ["--reason", "wrap up"]);
  assert.equal(r.status, 0, r.err + r.stdout);
  assert.equal(existsSync(ran), false, "the pre-commit hook was run");
  assert.deepEqual(git(f.repo, "show", "--name-only", "--format=", BRANCH).split("\n").sort(), [...GATHERED, staged, ...METRICS].sort());
  assert.equal(git(f.repo, "status", "--porcelain", "-uall"), "");
});

test("finish: a commit that fails leaves nothing staged, no record file on main and every metrics row, and a second finish commits all of it", () => {
  const f = fixture();
  earlierRun(f);
  const tracked = "docs/metrics/runs/2026-10-31T202750Z/ledger.md";
  mkdirSync(join(f.repo, tracked, ".."), { recursive: true });
  writeFileSync(join(f.repo, tracked), "# committed\n");
  git(f.repo, "add", tracked);
  git(f.repo, "commit", "-q", "-m", "a record main holds");
  git(f.repo, "push", "-q", "origin", "main");
  writeFileSync(join(f.repo, tracked), "# changed since\n");
  // --no-verify does not skip this hook.
  hook(f, "prepare-commit-msg", "echo no commit today >&2; exit 1");

  const r = f.run("finish", ["--reason", "wrap up"]);
  assert.equal(r.status, 3, r.err + r.stdout);
  assert.match(r.stdout, /closeout: commit-and-pr: failed\n\s+git commit failed: no commit today/);
  assert.equal(git(f.repo, "branch", "--show-current"), "main");
  assert.equal(git(f.repo, "branch", "--list", "chore/*"), "", "a branch holding no commit is not left behind");
  assert.equal(f.receipt().branch, null);
  assert.equal(git(f.repo, "status", "--porcelain", "-uall"), METRICS.map((m) => `M ${m}`).join("\n "), "only the metrics tables differ, unstaged");
  assert.equal(git(f.repo, "diff", "--cached", "--name-only"), "");
  for (const file of METRICS) assert.match(readFileSync(join(f.repo, file), "utf8"), /a\tb\n$/);
  for (const rel of [...GATHERED, tracked]) assert.equal(existsSync(heldPath(f, rel)), true, rel);

  rmSync(join(f.repo, ".git", "hooks", "prepare-commit-msg"));
  const again = f.run("finish", ["--reason", "wrap up"]);
  assert.equal(again.status, 0, again.err + again.stdout);
  assert.deepEqual(git(f.repo, "show", "--name-only", "--format=", BRANCH).split("\n").sort(), [...GATHERED, tracked, ...METRICS].sort());
  assert.equal(git(f.repo, "show", `${BRANCH}:${tracked}`), "# changed since");
  for (const file of METRICS) assert.match(git(f.repo, "show", `${BRANCH}:${file}`), /a\tb$/);
});

test("finish: a held record whose scratch source was overwritten is committed beside the record that replaced it, and dropped once origin/main holds it", () => {
  const f = fixture();
  earlierRun(f);
  // The metrics tables stay as committed: each run's tier check reads them.
  f.control("metrics-refresh", {});
  hook(f, "prepare-commit-msg", "exit 1");
  assert.equal(f.run("finish", ["--reason", "wrap up"]).status, 3);

  // A later run reuses the fix-applier name for another review run.
  const next = "run-Z9y8X7w6";
  writeFileSync(join(scratchRoot({ cwd: f.repo, home: f.home }), "dispositions-fix-pr-41.json"), `${JSON.stringify({ run: next, entries: [] })}\n`);
  rmSync(join(f.repo, ".git", "hooks", "prepare-commit-msg"));
  rmSync(f.receiptPath);
  const r = f.run("finish", ["--reason", "next run"]);
  assert.equal(r.status, 0, r.err + r.stdout);
  const both = [`docs/metrics/reviews/41/${RUN_RUN}/dispositions-fix-pr-41.json`, `docs/metrics/reviews/41/${next}/dispositions-fix-pr-41.json`];
  const committed = git(f.repo, "show", "--name-only", "--format=", f.receipt().branch).split("\n");
  for (const rel of both) assert.ok(committed.includes(rel), `${rel} in ${committed.join(" ")}`);
  assert.equal(existsSync(heldPath(f, both[0])), true, "kept while origin/main does not hold it");

  git(f.repo, "push", "-q", "origin", `${f.receipt().branch}:main`);
  git(f.repo, "fetch", "-q", "origin");
  git(f.repo, "merge", "-q", "--ff-only", "origin/main");
  rmSync(f.receiptPath);
  f.run("finish", ["--reason", "a third run"]);
  assert.equal(existsSync(heldPath(f, both[0])), false, "dropped once origin/main holds it");
});

test("finish: a held record whose source changed since is committed with the source's content", () => {
  const f = fixture();
  earlierRun(f);
  // The metrics tables stay as committed: each run's tier check reads them.
  f.control("metrics-refresh", {});
  hook(f, "prepare-commit-msg", "exit 1");
  assert.equal(f.run("finish", ["--reason", "wrap up"]).status, 3);
  const rel = `docs/metrics/reviews/41/${RUN_RUN}/review.json`;
  assert.equal(readFileSync(heldPath(f, rel), "utf8"), "{\"head\":\"abc\"}\n");

  writeFileSync(join(scratchRoot({ cwd: f.repo, home: f.home }), "pr41", RUN_RUN, "review.json"), "{\"head\":\"def\"}\n");
  rmSync(join(f.repo, ".git", "hooks", "prepare-commit-msg"));
  rmSync(f.receiptPath);
  const r = f.run("finish", ["--reason", "next run"]);
  assert.equal(r.status, 0, r.err + r.stdout);
  assert.equal(git(f.repo, "show", `${f.receipt().branch}:${rel}`), "{\"head\":\"def\"}");
});

test("finish: a gather that stops part way holds the record files it copied", () => {
  const f = fixture();
  earlierRun(f);
  // A file where the later run's directory must go: its copy fails after the earlier run's.
  const blocker = "docs/metrics/runs/2026-11-02T172207Z";
  writeFileSync(join(f.fleet, "ledger.2026-11-02T172207Z.md"), "# Fleet run ledger\n");
  mkdirSync(join(f.repo, "docs", "metrics", "runs"), { recursive: true });
  writeFileSync(join(f.repo, blocker), "in the way\n");
  const r = f.run("finish", ["--reason", "wrap up"]);
  assert.equal(r.status, 3, r.err + r.stdout);
  assert.match(r.stdout, /closeout: gather: failed\n\s+gather failed: EEXIST/);
  assert.equal(git(f.repo, "status", "--porcelain", "-uall", "--", "docs/metrics/runs", "docs/metrics/reviews"), `?? ${blocker}`);
  assert.equal(existsSync(heldPath(f, `docs/metrics/runs/${STAMP}/ledger.md`)), true);
});

test("commitAndPr holds the record files when the flow fails before it stages any", () => {
  const record = `docs/metrics/runs/${STAMP}/ledger.md`;
  const blocker = "docs/metrics/runs/2026-10-31T202750Z";
  const cases = [
    { what: "git ls-remote origin", break: (f) => git(f.repo, "remote", "set-url", "origin", join(f.dir, "no-such-origin.git")), says: /^git ls-remote origin .* failed: / },
    { what: "git switch -c", given: "bad..name", says: /^git switch -c bad\.\.name failed: / },
    { what: "git switch to a resumed branch", branch: "chore/gone", says: /^git switch chore\/gone failed: / },
    {
      what: "restoring a held record",
      break: (f) => {
        mkdirSync(heldPath(f, blocker), { recursive: true });
        writeFileSync(heldPath(f, `${blocker}/ledger.md`), "# held\n");
        writeFileSync(join(f.repo, blocker), "in the way\n");
      },
      says: /^cannot restore the held record files: EEXIST/,
      left: `?? ${blocker}`,
    },
  ];
  for (const c of cases) {
    const f = fixture();
    mkdirSync(join(f.repo, record, ".."), { recursive: true });
    writeFileSync(join(f.repo, record), "# ledger\n");
    c.break?.(f);
    const state = { branch: c.branch ?? null, pr: null, pin: null, rebase: null };
    const r = commitAndPr({ cwd: f.repo, fleetDir: f.fleet, given: c.given, stem: "chore/x-", title: "t", tsvs: [], rebase: false, state, save: () => {} });
    assert.equal(r.status, "failed", c.what);
    assert.match(r.output, c.says, c.what);
    assert.equal(git(f.repo, "branch", "--show-current"), "main", c.what);
    assert.equal(git(f.repo, "status", "--porcelain", "-uall"), c.left ?? "", c.what);
    assert.equal(readFileSync(heldPath(f, record), "utf8"), "# ledger\n", c.what);
  }
});

test("commitAndPr names an empty branch git does not delete, and keeps it in the state", () => {
  const f = fixture();
  git(f.repo, "config", "user.name", "t");
  git(f.repo, "config", "user.email", "t@example.com");
  hook(f, "prepare-commit-msg", "touch .git/refs/heads/chore/x.lock; exit 1");
  const record = `docs/metrics/runs/${STAMP}/ledger.md`;
  mkdirSync(join(f.repo, record, ".."), { recursive: true });
  writeFileSync(join(f.repo, record), "# ledger\n");
  const state = { branch: null, pr: null, pin: null, rebase: null };
  const r = commitAndPr({ cwd: f.repo, fleetDir: f.fleet, given: "chore/x", stem: "chore/x-", title: "t", tsvs: [], rebase: false, state, save: () => {} });
  assert.equal(r.status, "failed");
  assert.match(r.output, /^git commit failed: /);
  assert.match(r.output, /^git branch -D chore\/x failed: /m);
  assert.equal(r.committed, false);
  assert.equal(state.branch, "chore/x");
});

test("finish: the branch letter suffix increments past a dated name taken locally and one taken only on origin", () => {
  const f = fixture();
  git(f.repo, "branch", BRANCH);
  const other = join(f.dir, "other");
  git(f.dir, "clone", "-q", f.origin, other);
  git(other, "push", "-q", "origin", `main:refs/heads/${BRANCH}b`);
  const r = f.run("finish", ["--reason", "wrap up"]);
  assert.equal(r.status, 0, r.err + r.stdout);
  assert.equal(f.receipt().branch, `${BRANCH}c`);
  assert.match(f.ghCalls().find((l) => l.startsWith("pr create")), new RegExp(`--head ${BRANCH}c `));
  assert.equal(git(f.repo, "rev-parse", "--verify", `${BRANCH}c`) !== "", true);
  assert.equal(git(f.repo, "rev-parse", "--verify", BRANCH), git(f.repo, "rev-parse", "main"), "the taken names are untouched");
});

test("finish: --branch names the branch as given", () => {
  const f = fixture();
  const r = f.run("finish", ["--reason", "wrap up", "--branch", "chore/mine"]);
  assert.equal(r.status, 0, r.err + r.stdout);
  assert.equal(f.receipt().branch, "chore/mine");
  assert.match(f.ghCalls().find((l) => l.startsWith("pr create")), /--head chore\/mine /);
});

test("finish: an origin that cannot be asked is a failed step, not a name that is free", () => {
  const f = fixture();
  git(f.repo, "remote", "set-url", "origin", join(f.dir, "no-such-origin.git"));
  const r = f.run("finish", ["--reason", "wrap up"]);
  assert.equal(r.status, 3, r.err + r.stdout);
  assert.match(r.stdout, /closeout: commit-and-pr: failed\n\s+git ls-remote origin chore\/run-artifacts-\d+ failed: .*no-such-origin/);
  assert.equal(git(f.repo, "branch", "--list", "chore/*"), "", "no branch was made");
  assert.deepEqual(f.calls("fleet-heartbeat"), []);
});

test("finish: a failed `gh pr create` shows gh's stderr, leaves the checkout on main, and a re-run resumes the same branch and opens the PR once", () => {
  const f = fixture();
  writeFileSync(join(f.stubs, "gh.fail"), "");
  const r = f.run("finish", ["--reason", "wrap up"]);
  assert.equal(r.status, 3, r.err + r.stdout);
  assert.match(r.stdout, /closeout: commit-and-pr: failed\n\s+gh pr create failed: gh boom/);
  assert.equal(git(f.repo, "branch", "--show-current"), "main", "the checkout is back on main");
  assert.equal(git(f.repo, "rev-list", "--count", `main..${BRANCH}`), "1", "the metrics commit is on the branch");
  assert.deepEqual(f.calls("fleet-heartbeat"), []);
  assert.equal(f.receipt().branch, BRANCH);
  assert.equal(f.receipt().pr, null);

  rmSync(join(f.stubs, "gh.fail"));
  const again = f.run("finish", ["--reason", "wrap up"]);
  assert.equal(again.status, 0, again.err + again.stdout);
  assert.equal(git(f.repo, "branch", "--list", "chore/*").split("\n").length, 1, "no second branch");
  assert.equal(git(f.repo, "rev-list", "--count", `main..${BRANCH}`), "1", "no second commit");
  assert.equal(f.ghCalls().filter((l) => l.startsWith("pr create")).length, 2, "the failed call and the one that opened it");
  assert.deepEqual(f.calls("fleet-tick").length, 1, "the ok steps were not run again");
  assert.deepEqual(f.calls("fleet-heartbeat").length, 1);
});

test("finish: a checkout that cannot go back to main fails the step with the PR kept in the receipt, and a re-run does not open a second one", () => {
  const f = fixture();
  writeFileSync(join(f.stubs, "gh.dirty"), "");
  const r = f.run("finish", ["--reason", "wrap up"]);
  assert.equal(r.status, 3, r.err + r.stdout);
  assert.match(r.stdout, /closeout: commit-and-pr: failed\n\s+git switch main failed: /);
  assert.equal(f.receipt().pr, "https://example.test/o/r/pull/7");
  assert.equal(f.ghCalls().filter((l) => l.startsWith("pr create")).length, 1);

  rmSync(join(f.stubs, "gh.dirty"));
  git(f.repo, "checkout", "--", METRICS[0]);
  const again = f.run("finish", ["--reason", "wrap up"]);
  assert.equal(again.status, 0, again.err + again.stdout);
  assert.equal(f.ghCalls().filter((l) => l.startsWith("pr create")).length, 1, "the PR is not opened twice");
  assert.equal(git(f.repo, "branch", "--show-current"), "main");
  assert.equal(f.calls("fleet-heartbeat").length, 1);
});

test("finish: a failed push shows git's stderr, and a re-run pushes the same commit and goes on", () => {
  const f = fixture();
  git(f.repo, "remote", "set-url", "--push", "origin", join(f.dir, "no-such-origin.git"));
  const r = f.run("finish", ["--reason", "wrap up"]);
  assert.equal(r.status, 3, r.err + r.stdout);
  assert.match(r.stdout, /closeout: commit-and-pr: failed\n\s+git push failed: .*no-such-origin/);
  assert.equal(git(f.repo, "branch", "--show-current"), "main");
  assert.deepEqual(f.ghCalls(), []);

  git(f.repo, "remote", "set-url", "--push", "origin", f.origin);
  const again = f.run("finish", ["--reason", "wrap up"]);
  assert.equal(again.status, 0, again.err + again.stdout);
  assert.equal(git(f.repo, "rev-list", "--count", `main..${BRANCH}`), "1");
  assert.match(git(f.dir, "--git-dir", f.origin, "branch", "--list", BRANCH), new RegExp(BRANCH));
});

test("finish: a push that fails again on a re-run keeps the branch and its commit", () => {
  const f = fixture();
  git(f.repo, "remote", "set-url", "--push", "origin", join(f.dir, "no-such-origin.git"));
  assert.equal(f.run("finish", ["--reason", "wrap up"]).status, 3);
  const commit = git(f.repo, "rev-parse", BRANCH);
  const again = f.run("finish", ["--reason", "wrap up"]);
  assert.equal(again.status, 3, again.err + again.stdout);
  assert.match(again.stdout, /git push failed: /);
  assert.equal(git(f.repo, "branch", "--list", "--format=%(refname:short) %(objectname)", "chore/*"), `${BRANCH} ${commit}`);
  assert.equal(f.receipt().branch, BRANCH);
});

test("finish: metrics files that did not change are a failed step, never an empty PR", () => {
  const f = fixture();
  f.control("metrics-refresh", {});
  const r = f.run("finish", ["--reason", "wrap up"]);
  assert.equal(r.status, 3, r.err + r.stdout);
  assert.match(r.stdout, /closeout: commit-and-pr: failed\n\s+nothing to commit: /);
  assert.deepEqual(f.ghCalls(), []);
  assert.equal(git(f.repo, "branch", "--show-current"), "main");
});

test("finish: a re-run after commit-and-pr succeeded does not open a second PR, and runs only the step that is left", () => {
  const f = fixture();
  f.control("fleet-heartbeat", { exit: 1, err: "fleet-heartbeat: cannot write the state\n" });
  const r = f.run("finish", ["--reason", "wrap up"]);
  assert.equal(r.status, 3, r.err + r.stdout);
  assert.match(r.stdout, /closeout: heartbeat-stop: failed\n\s+fleet-heartbeat\.mjs --stop failed: fleet-heartbeat: cannot write the state/);
  assert.equal(f.ghCalls().filter((l) => l.startsWith("pr create")).length, 1);

  f.control("fleet-heartbeat", { out: "stopped\n" });
  const again = f.run("finish", ["--reason", "wrap up"]);
  assert.equal(again.status, 0, again.err + again.stdout);
  assert.deepEqual(stepLines(again.out), FINISH_STEPS.map((n) => `closeout: ${n}: ok`));
  assert.equal(f.ghCalls().filter((l) => l.startsWith("pr create")).length, 1, "still one PR");
  assert.equal(f.calls("fleet-tick").length, 1);
  assert.equal(f.calls("metrics-refresh").length, 1);
  assert.equal(f.calls("fleet-heartbeat").length, 2);
});

// ── the rebase and the merge ─────────────────────────────────────────────────

// What origin holds, read from the bare repository itself.
const originRev = (f, rev) => git(f.dir, "--git-dir", f.origin, "rev-parse", rev);
// Another clone appends `text` to `file` and pushes it to origin's main, which
// leaves the checkout's own main behind. Answers origin's new tip.
let clones = 0;
const moveOriginMain = (f, file, text) => {
  const other = join(f.dir, `other-${++clones}`);
  git(f.dir, "clone", "-q", f.origin, other);
  writeFileSync(join(other, file), readFileSync(join(other, file), "utf8") + text);
  git(other, "commit", "-q", "-am", `main moved: ${file}`);
  git(other, "push", "-q", "origin", "main");
  return git(other, "rev-parse", "HEAD");
};
// A call bound short enough for a test to wait it out, read every 100 ms.
const FAST = { env: { CLOSEOUT_CALL_MS: "6000", CLOSEOUT_POLL_MS: "100" } };
// Two merge-step passes, read 100 ms apart, under the default call bound: the
// count, not a clock, ends the wait.
const COUNTED = { env: { CLOSEOUT_POLLS: "2", CLOSEOUT_POLL_MS: "100" } };
const leftOpenLine = (r) => r.out.map((l) => l.trim()).find((l) => l.startsWith("left open: "));
const armedOrDeleting = (f) => f.ghCalls().filter((l) => /--auto|--delete-branch/.test(l));

test("finish: the pushed branch's one commit sits on the origin/main tip fetched at push time, also when local main is behind it, and keeps the rows main gained", () => {
  const f = fixture();
  f.control("metrics-refresh", { write: [{ file: METRICS[0], text: "a\tb\n" }] });
  const localMain = git(f.repo, "rev-parse", "main");
  const tip = moveOriginMain(f, METRICS[1], tierRow(20, 10) + "\n");
  const r = f.run("finish", ["--reason", "wrap up"]);
  assert.equal(r.status, 0, r.err + r.stdout);
  const pushed = originRev(f, BRANCH);
  assert.equal(originRev(f, `${BRANCH}^`), tip, "its parent is the tip origin/main had at push time");
  assert.equal(git(f.dir, "--git-dir", f.origin, "rev-list", "--count", `main..${BRANCH}`), "1");
  assert.equal(git(f.dir, "--git-dir", f.origin, "show", "--name-only", "--format=", BRANCH), METRICS[0]);
  assert.ok(git(f.dir, "--git-dir", f.origin, "show", `${BRANCH}:${METRICS[1]}`).includes(tierRow(20, 10).trimEnd()), "the row main gained during the run is on the branch");
  assert.equal(git(f.repo, "rev-parse", "main"), localMain, "local main did not move");
  assert.equal(f.receipt().pin, pushed, "the pin is the head pushed");
  assert.equal(f.receipt().rebase, null);
  assert.deepEqual(f.calls("gh-merge").map((c) => c.args), [["pr", "merge", "7", "--merge", "--match-head-commit", pushed]]);
});

test("finish: a rebase that conflicts is aborted, the branch pushed as it was and its PR opened, no merge attempted, and finish exits 0 naming the files", () => {
  const f = fixture();
  const root = git(f.repo, "rev-parse", "main");
  moveOriginMain(f, METRICS[1], "x\ty\n");
  const r = f.run("finish", ["--reason", "wrap up"]);
  assert.equal(r.status, 0, r.err + r.stdout);
  const line = "left open: PR #7 — rebase conflict: docs/metrics/tier-outcomes.tsv";
  assert.equal(leftOpenLine(r), line);
  assert.equal(f.receipt().mergeOutcome, line);
  assert.deepEqual(statusOf(f.receipt(), FINISH_STEPS), allOk(FINISH_STEPS));
  assert.equal(originRev(f, `${BRANCH}^`), root, "pushed on the main it was cut from");
  assert.equal(originRev(f, BRANCH), git(f.repo, "rev-parse", BRANCH), "pushed unchanged");
  assert.equal(f.ghCalls().filter((l) => l.startsWith("pr create")).length, 1, "the PR is opened all the same");
  assert.deepEqual([f.calls("gh-view"), f.calls("ci-state"), f.calls("gh-merge")], [[], [], []], "the merge step asked nothing");
  assert.equal(git(f.repo, "status", "--porcelain", "--untracked-files=no"), "", "no rebase is left half done");
  assert.equal(git(f.repo, "branch", "--show-current"), "main");
});

test("finish: a rebase git refuses leaves the PR open, named, with the change that blocked it untouched", () => {
  const f = fixture();
  moveOriginMain(f, "README", "moved on\n");
  writeFileSync(join(f.repo, "README"), "an edit in progress\n");
  const r = f.run("finish", ["--reason", "wrap up"]);
  assert.equal(r.status, 0, r.err + r.stdout);
  assert.match(leftOpenLine(r), /^left open: PR #7 — rebase refused: \S/);
  assert.equal(readFileSync(join(f.repo, "README"), "utf8"), "an edit in progress\n");
  assert.equal(f.ghCalls().filter((l) => l.startsWith("pr create")).length, 1);
  assert.deepEqual(f.calls("gh-merge"), []);
  assert.equal(git(f.repo, "branch", "--show-current"), "main");
});

test("finish: a rebase git refuses over untracked files names every file it would overwrite, and leaves them untouched", () => {
  const f = fixture();
  const other = join(f.dir, `other-${++clones}`);
  git(f.dir, "clone", "-q", f.origin, other);
  for (const name of ["NEW-A", "NEW-B"]) writeFileSync(join(other, name), "from main\n");
  git(other, "add", "NEW-A", "NEW-B");
  git(other, "commit", "-q", "-m", "main gained two files");
  git(other, "push", "-q", "origin", "main");
  for (const name of ["NEW-A", "NEW-B"]) writeFileSync(join(f.repo, name), "untracked here\n");
  const r = f.run("finish", ["--reason", "wrap up"]);
  assert.equal(r.status, 0, r.err + r.stdout);
  assert.match(leftOpenLine(r), /^left open: PR #7 — rebase refused: .+: NEW-A, NEW-B$/);
  assert.equal(readFileSync(join(f.repo, "NEW-A"), "utf8"), "untracked here\n");
  assert.deepEqual(f.calls("gh-merge"), []);
});

test("finish: a re-run whose branch is already on origin rebases onto the new tip and re-pushes it with --force-with-lease", () => {
  const f = fixture();
  writeFileSync(join(f.stubs, "gh.fail"), "");
  assert.equal(f.run("finish", ["--reason", "wrap up"]).status, 3);
  const first = originRev(f, BRANCH);
  rmSync(join(f.stubs, "gh.fail"));
  const tip = moveOriginMain(f, "README", "moved on\n");
  const again = f.run("finish", ["--reason", "wrap up"]);
  assert.equal(again.status, 0, again.err + again.stdout);
  const pushed = originRev(f, BRANCH);
  assert.notEqual(pushed, first, "the branch on origin was replaced");
  assert.equal(originRev(f, `${BRANCH}^`), tip);
  assert.equal(f.receipt().pin, pushed);
  assert.deepEqual(f.calls("gh-merge").map((c) => c.args.at(-1)), [pushed], "merged at the head re-pushed");
});

test("finish: a re-run whose branch on origin holds a commit it never pushed refuses the push and leaves that commit on origin", () => {
  const f = fixture();
  writeFileSync(join(f.stubs, "gh.fail"), "");
  assert.equal(f.run("finish", ["--reason", "wrap up"]).status, 3);
  const pushed = f.receipt().pin;
  const other = join(f.dir, `other-${++clones}`);
  git(f.dir, "clone", "-q", "-b", BRANCH, f.origin, other);
  writeFileSync(join(other, "README"), "someone else's\n");
  git(other, "commit", "-q", "-am", "pushed by someone else");
  git(other, "push", "-q", "origin", BRANCH);
  const foreign = originRev(f, BRANCH);
  rmSync(join(f.stubs, "gh.fail"));
  const again = f.run("finish", ["--reason", "wrap up"]);
  assert.equal(again.status, 3, again.err + again.stdout);
  assert.match(again.stdout, /^closeout: commit-and-pr: failed$/m);
  assert.match(again.stdout, /git push failed: /);
  assert.equal(originRev(f, BRANCH), foreign, "the commit someone else pushed is still origin's head");
  assert.equal(f.receipt().pin, pushed, "the pin stays the head this step pushed");
  assert.deepEqual(f.calls("gh-merge"), []);
});

for (const state of ["CLEAN", "HAS_HOOKS"]) {
  test(`finish: green CI on a ${state} PR at the pin is one gh pr merge --merge --match-head-commit <pin>, confirmed MERGED, at exit 0`, () => {
    const f = fixture();
    f.control("gh-view", { seq: [view("OPEN", state), view("MERGED", state)] });
    const r = f.run("finish", ["--reason", "wrap up"]);
    assert.equal(r.status, 0, r.err + r.stdout);
    const pin = originRev(f, BRANCH);
    assert.equal(f.receipt().pin, pin);
    assert.deepEqual(f.calls("ci-state").map((c) => c.args), [["--pr", "7", "--declare-no-ci"]]);
    assert.deepEqual(f.calls("gh-merge").map((c) => c.args), [["pr", "merge", "7", "--merge", "--match-head-commit", pin]]);
    assert.equal(f.calls("gh-view").length, 2, "a read before the merge and one that confirms it");
    assert.match(r.stdout, new RegExp(`^ {2}merged PR #7 at ${pin}$`, "m"));
    assert.equal(f.receipt().mergeOutcome, `merged PR #7 at ${pin}`);
    assert.deepEqual(armedOrDeleting(f), []);
    assert.notEqual(git(f.repo, "branch", "--list", BRANCH), "", "the local branch stays");
    assert.equal(git(f.repo, "branch", "--show-current"), "main");
  });
}

test("finish: heartbeat-stop is recorded before the merge step's first gh call", () => {
  const f = fixture();
  assert.equal(f.run("finish", ["--reason", "wrap up"]).status, 0);
  const order = f.order();
  const stop = order.indexOf("fleet-heartbeat");
  assert.deepEqual(order.slice(0, stop).filter((n) => n === "gh"), ["gh"], "only pr create comes before the stop");
  assert.deepEqual(f.ghCalls().slice(0, 1).map((l) => l.split(" ").slice(0, 2).join(" ")), ["pr create"]);
  const receipt = f.receipt();
  assert.ok(receipt.steps["heartbeat-stop"].at <= receipt.mergeStarted, "the stop is in the receipt before the merge step first ran");
});

test("finish: pending CI returns within the call's bound at exit 4 with NEED merge-wait, and the next call resumes with no second push, PR or merge", () => {
  const f = fixture();
  f.control("ci-state", ciPending);
  f.control("gh-view", view("OPEN", "BLOCKED"));
  const r = f.run("finish", ["--reason", "wrap up"], COUNTED);
  assert.equal(r.status, 4, r.err + r.stdout);
  assert.deepEqual(r.out.filter((l) => l.startsWith("NEED ")), ["NEED merge-wait PR #7"]);
  assert.match(r.stdout, /^closeout: merge: pending$/m);
  assert.ok(f.calls("ci-state").length >= 2, "it read CI again inside the call");
  assert.ok(f.calls("ci-state").length <= Number(COUNTED.env.CLOSEOUT_POLLS), "the pass cap, not the call's deadline, ended the wait");
  const first = f.receipt();
  assert.equal(first.steps["heartbeat-stop"].status, "ok");
  assert.equal(first.steps.merge.status, "pending");
  assert.equal(first.mergeOutcome, null);
  assert.deepEqual(f.calls("gh-merge"), []);

  const t0 = Date.now();
  const bounded = f.run("finish", ["--reason", "wrap up"], FAST);
  const took = Date.now() - t0;
  assert.equal(bounded.status, 4, bounded.err + bounded.stdout);
  assert.ok(took < Number(FAST.env.CLOSEOUT_CALL_MS), `the call took ${took} ms`);
  assert.deepEqual(bounded.out.filter((l) => l.startsWith("NEED ")), ["NEED merge-wait PR #7"]);
  const pin = originRev(f, BRANCH);

  rmSync(join(f.stubs, "gh-view.calls"));
  f.control("gh-view", { seq: [view("OPEN", "CLEAN"), view("MERGED", "CLEAN")] });
  f.control("ci-state", ciGreen);
  const again = f.run("finish", ["--reason", "wrap up"]);
  assert.equal(again.status, 0, again.err + again.stdout);
  const second = f.receipt();
  assert.equal(second.steps["commit-and-pr"].at, first.steps["commit-and-pr"].at, "commit-and-pr did not run again");
  assert.equal(second.mergeStarted, first.mergeStarted, "the bound still counts from the step's first run");
  assert.equal(originRev(f, BRANCH), pin, "nothing was pushed again");
  assert.equal(f.ghCalls().filter((l) => l.startsWith("pr create")).length, 1);
  assert.deepEqual(f.calls("gh-merge").map((c) => c.args), [["pr", "merge", "7", "--merge", "--match-head-commit", pin]]);
  assert.equal(f.calls("fleet-heartbeat").length, 1);
});

test("finish: a failed gh pr merge is asked once in the call, and its own words stay the NEED line's reason on every later poll", () => {
  const f = fixture();
  f.control("gh-view", view("OPEN", "CLEAN"));
  f.control("gh-merge", { exit: 1, err: "GraphQL: Base branch was modified\n" });
  const r = f.run("finish", ["--reason", "wrap up"], COUNTED);
  assert.equal(r.status, 4, r.err + r.stdout);
  assert.equal(f.calls("gh-merge").length, 1);
  assert.ok(f.calls("ci-state").length >= 2, "it polled again after the merge failed");
  const need = r.out.indexOf("NEED merge-wait PR #7");
  assert.notEqual(need, -1, r.stdout);
  assert.equal(r.out[need + 1].trim(), "gh pr merge failed: GraphQL: Base branch was modified");
});

test("finish: green CI at the pin with mergeStateStatus neither CLEAN nor HAS_HOOKS waits at exit 4 and asks no gh pr merge", () => {
  for (const state of ["BLOCKED", "UNKNOWN", "DRAFT"]) {
    const f = fixture();
    f.control("gh-view", view("OPEN", state));
    const r = f.run("finish", ["--reason", "wrap up"], COUNTED);
    assert.equal(r.status, 4, `${state}: ${r.err}${r.stdout}`);
    const need = r.out.indexOf("NEED merge-wait PR #7");
    assert.notEqual(need, -1, r.stdout);
    assert.equal(r.out[need + 1].trim(), `CI green, mergeStateStatus ${state}`);
    assert.deepEqual(f.calls("gh-merge"), [], state);
  }
});

// Every outcome but merged: ok, exit 0, one `left open` line, nothing merged.
const LEFT_OPEN = [
  ["a failed check", { "ci-state": ciNotGreen("completed", "job check is failure, not success") }, "a check failed: job check is failure, not success"],
  ["an UNSTABLE PR", { "gh-view": view("OPEN", "UNSTABLE") }, "a check failed: UNSTABLE"],
  ["a head off the pin", { "gh-view": view("OPEN", "CLEAN", "f".repeat(40)) }, /^head moved off the pin [0-9a-f]{40}: f{40}$/],
  ["a CI head off the pin", { "ci-state": { out: ciGreen.out.replace("@HEAD@", "f".repeat(40)) } }, /^head moved off the pin [0-9a-f]{40}: f{40}$/],
  ["a BEHIND PR", { "gh-view": view("OPEN", "BEHIND") }, "BEHIND"],
  ["a DIRTY PR", { "gh-view": view("OPEN", "DIRTY") }, "DIRTY"],
];
for (const [what, controls, reason] of LEFT_OPEN) {
  test(`finish: ${what} leaves the PR open, merges nothing, names the reason and exits 0`, () => {
    const f = fixture();
    for (const [name, value] of Object.entries(controls)) f.control(name, value);
    const r = f.run("finish", ["--reason", "wrap up"]);
    assert.equal(r.status, 0, r.err + r.stdout);
    const line = leftOpenLine(r);
    assert.ok(line, r.stdout);
    const why = line.slice("left open: PR #7 — ".length);
    if (typeof reason === "string") assert.equal(why, reason);
    else assert.match(why, reason);
    assert.equal(f.receipt().mergeOutcome, line);
    assert.deepEqual(statusOf(f.receipt(), FINISH_STEPS), allOk(FINISH_STEPS));
    assert.deepEqual(f.calls("gh-merge"), []);
    assert.deepEqual(armedOrDeleting(f), []);
  });
}

test("finish: a PR someone else merged is merged, and one closed unmerged is `closed: PR #<n>`, neither merged again, at exit 0", () => {
  const f = fixture();
  f.control("gh-view", view("MERGED", "CLEAN"));
  const r = f.run("finish", ["--reason", "wrap up"]);
  assert.equal(r.status, 0, r.err + r.stdout);
  assert.match(r.stdout, new RegExp(`^ {2}merged PR #7 at ${originRev(f, BRANCH)}$`, "m"));
  assert.deepEqual([f.calls("ci-state"), f.calls("gh-merge")], [[], []]);

  const g = fixture();
  g.control("gh-view", view("CLOSED", "CLEAN"));
  const closed = g.run("finish", ["--reason", "wrap up"]);
  assert.equal(closed.status, 0, closed.err + closed.stdout);
  assert.match(closed.stdout, /^ {2}closed: PR #7$/m);
  assert.equal(g.receipt().mergeOutcome, "closed: PR #7");
  assert.deepEqual(g.calls("gh-merge"), []);
});

test("finish: the 30-min bound leaves the PR open at exit 0, naming the last state read: CI pending, a failed gh pr merge, or gh or CI unreadable until the bound", () => {
  const cases = [
    [{ "ci-state": ciPending, "gh-view": view("OPEN", "BLOCKED") }, "the 30-min bound: CI pending: run status is in_progress, not completed", 0],
    [{ "gh-view": view("OPEN", "CLEAN"), "gh-merge": { exit: 1, err: "GraphQL: Base branch was modified\n" } }, "the 30-min bound: gh pr merge failed: GraphQL: Base branch was modified", 2],
    [{ "gh-view": { exit: 1, err: "HTTP 502\n" } }, "gh unreadable until the bound: gh pr view failed: HTTP 502", 0],
    [{ "ci-state": { exit: 2, err: "boom\n" }, "gh-view": view("OPEN", "CLEAN") }, "CI unreadable until the bound: ci-state.mjs answered nothing readable: boom", 0],
  ];
  for (const [controls, reason, merges] of cases) {
    const f = fixture();
    for (const [name, value] of Object.entries(controls)) f.control(name, value);
    const r = f.run("finish", ["--reason", "wrap up"], COUNTED);
    assert.equal(r.status, 4, r.err + r.stdout);
    const receipt = f.receipt();
    receipt.mergeStarted = new Date(Date.now() - 31 * 60_000).toISOString();
    writeFileSync(f.receiptPath, JSON.stringify(receipt));
    const again = f.run("finish", ["--reason", "wrap up"], COUNTED);
    assert.equal(again.status, 0, again.err + again.stdout);
    assert.equal(leftOpenLine(again), `left open: PR #7 — ${reason}`);
    assert.equal(f.receipt().steps.merge.status, "ok");
    assert.equal(f.calls("gh-merge").length, merges, "one gh pr merge per call, and only on a mergeable PR");
  }
});

test("finish: a receipt whose pin, mergeStarted or rebase the merge step could not have written fails the step at exit 3, merging nothing", () => {
  const cases = [
    [{ pin: "abc" }, "no pushed head in the receipt to pin the merge to: abc"],
    [{ mergeStarted: "garbage" }, 'the receipt\'s mergeStarted is not a past time: "garbage"'],
    [{ mergeStarted: false }, "the receipt's mergeStarted is not a past time: false"],
    [{ mergeStarted: new Date(Date.now() + 60 * 60_000).toISOString() }, /^the receipt's mergeStarted is not a past time: "\d{4}-/],
    [{ rebase: "" }, 'the receipt\'s rebase is neither null nor a reason: ""'],
    [{ rebase: false }, "the receipt's rebase is neither null nor a reason: false"],
  ];
  for (const [fields, message] of cases) {
    const f = fixture();
    f.control("gh-view", view("OPEN", "BLOCKED"));
    f.control("ci-state", ciNotGreen("completed", "job check is failure, not success"));
    assert.equal(f.run("finish", ["--reason", "wrap up"]).status, 0, "a failed check settles the step at once");
    const receipt = f.receipt();
    Object.assign(receipt, fields);
    receipt.steps.merge = { status: "pending", at: null, output: "" };
    writeFileSync(f.receiptPath, JSON.stringify(receipt));
    rmSync(join(f.stubs, "gh-view.calls"));
    const r = f.run("finish", ["--reason", "wrap up"]);
    assert.equal(r.status, 3, `${JSON.stringify(fields)}: ${r.err}${r.stdout}`);
    assert.match(r.stdout, /^closeout: merge: failed$/m);
    const said = r.out.map((l) => l.trim());
    assert.ok(typeof message === "string" ? said.includes(message) : said.some((l) => message.test(l)), `${JSON.stringify(fields)}: ${r.stdout}`);
    assert.deepEqual([f.calls("gh-view"), f.calls("gh-merge")], [[], []], "no gh call after the receipt is refused");
  }
});

test("finish: short of the 30-min bound, CI still pending keeps the step pending at exit 4 and leaves nothing open", () => {
  const f = fixture();
  f.control("ci-state", ciPending);
  f.control("gh-view", view("OPEN", "BLOCKED"));
  assert.equal(f.run("finish", ["--reason", "wrap up"], FAST).status, 4);
  const receipt = f.receipt();
  receipt.mergeStarted = new Date(Date.now() - 29 * 60_000).toISOString();
  writeFileSync(f.receiptPath, JSON.stringify(receipt));
  const again = f.run("finish", ["--reason", "wrap up"], FAST);
  assert.equal(again.status, 4, again.err + again.stdout);
  assert.equal(leftOpenLine(again), undefined, again.stdout);
  assert.deepEqual(again.out.filter((l) => l.startsWith("NEED ")), ["NEED merge-wait PR #7"]);
  assert.equal(f.receipt().steps.merge.status, "pending");
  assert.equal(f.receipt().mergeOutcome, null);
});

test("finish: a verdict other than inert at the pin leaves the PR open with no further gh call", () => {
  const cases = [
    [(f, root) => git(f.repo, "update-ref", "refs/remotes/origin/main", root), /^left open: PR #7 — verdict not-inert: README \(.+\)$/],
    [(f) => git(f.repo, "update-ref", "-d", "refs/remotes/origin/main"), /^left open: PR #7 — verdict unknown: no origin\/main to take the merge base against$/],
  ];
  for (const [breakIt, line] of cases) {
    const f = fixture();
    const root = git(f.repo, "rev-parse", "main");
    moveOriginMain(f, "README", "moved on\n");
    f.control("ci-state", ciPending);
    f.control("gh-view", view("OPEN", "BLOCKED"));
    assert.equal(f.run("finish", ["--reason", "wrap up"], FAST).status, 4, "inert at first, so the step waits");
    const asked = f.ghCalls().length;
    breakIt(f, root);
    const r = f.run("finish", ["--reason", "wrap up"]);
    assert.equal(r.status, 0, r.err + r.stdout);
    assert.match(leftOpenLine(r), line);
    assert.equal(f.ghCalls().length, asked, "no gh call after the verdict");
    assert.deepEqual(f.calls("gh-merge"), []);
  }
});

// ── the phase-0 receipt is set aside ─────────────────────────────────────────

const PHASE0 = '{"run": 1700000000000, "session": "/s", "caps": {"impl": 3, "review": null}, "inFlight": 6}\n';
// Where phase0.mjs holds a previous run's receipt until the next rotation files it.
const HELD = "phase0.previous.json";
// Every phase-0 file beside the ledger but the live receipt.
const aside = (f) => readdirSync(f.fleet).filter((n) => /^phase0\./.test(n) && n !== "phase0.json");

test("finish: moves phase0.json to the name phase0.mjs holds a previous run's receipt under, after the tick and before heartbeat --stop", () => {
  const f = fixture();
  writeFileSync(join(f.fleet, "phase0.json"), PHASE0);
  const r = f.run("finish", ["--reason", "wrap up"]);
  assert.equal(r.status, 0, r.err + r.stdout);
  assert.equal(existsSync(join(f.fleet, "phase0.json")), false, "no receipt is left for the next run to resume");
  assert.deepEqual(aside(f), [HELD]);
  assert.equal(readFileSync(join(f.fleet, HELD), "utf8"), PHASE0, "kept byte for byte");
  assert.deepEqual(f.calls("fleet-tick")[0].args, ["--in-flight", "6"], "the tick still read the bound from it");
  assert.deepEqual(stepLines(r.out), FINISH_STEPS.map((n) => `closeout: ${n}: ok`));

  // The move is before --stop: a stop that fails finds the receipt already moved.
  const g = fixture();
  writeFileSync(join(g.fleet, "phase0.json"), PHASE0);
  g.control("fleet-heartbeat", { exit: 1, err: "fleet-heartbeat: cannot write the state\n" });
  assert.equal(g.run("finish", ["--reason", "wrap up"]).status, 3);
  assert.equal(existsSync(join(g.fleet, "phase0.json")), false);
  assert.deepEqual(aside(g), [HELD]);
  assert.equal(g.receipt().steps["phase0-receipt"].status, "ok");
});

test("finish: a step that fails or waits before the move leaves phase0.json where it was", () => {
  const arrangements = [
    ["tick", 3, (f) => f.control("fleet-tick", { out: "ACTION: dispatch\n" })],
    ["metrics", 3, (f) => f.control("metrics-refresh", { exit: 1, err: "metrics-refresh: member-outcomes failed\n" })],
    ["commit-and-pr", 3, (f) => f.control("metrics-refresh", {})],
    ["tier-outcomes", 4, (f) => {
      writeFileSync(join(f.repo, METRICS[1]), HEADER + tierRow(20, 10) + "\n");
      git(f.repo, "commit", "-q", "-am", "a row");
      git(f.repo, "push", "-q");
      f.setLedger(REVIEWED);
    }],
  ];
  for (const [step, status, arrange] of arrangements) {
    const f = fixture();
    writeFileSync(join(f.fleet, "phase0.json"), PHASE0);
    arrange(f);
    const r = f.run("finish", ["--reason", "wrap up"]);
    assert.equal(r.status, status, `${step}: ${r.err}${r.stdout}`);
    assert.equal(readFileSync(join(f.fleet, "phase0.json"), "utf8"), PHASE0, `${step}: the receipt stays`);
    assert.deepEqual(aside(f), [], `${step}: nothing was moved`);
    assert.equal(f.receipt().steps["phase0-receipt"].status, "pending", step);
  }
});

test("finish: a receipt that cannot be parsed is moved all the same, and no phase0.json at all is a step that is ok", () => {
  const f = fixture();
  // The tick refuses to read it, so the step is reached through a receipt whose earlier steps are already ok;
  // the receipt names no PR for the merge step after it to merge, so that step is ok too.
  const at = new Date().toISOString();
  const done = Object.fromEntries(["drain", "release", "tick", "scrape", "tier-outcomes", "metrics", "gather", "commit-and-pr", "merge"].map((n) => [n, { status: "ok", at, output: "" }]));
  writeFileSync(f.receiptPath, JSON.stringify({ reason: "wrap up", begun: at, steps: done }));
  writeFileSync(join(f.fleet, "phase0.json"), "{not json");
  const r = f.run("finish", ["--reason", "wrap up"]);
  assert.equal(r.status, 0, r.err + r.stdout);
  assert.equal(existsSync(join(f.fleet, "phase0.json")), false);
  assert.equal(readFileSync(join(f.fleet, HELD), "utf8"), "{not json");

  const g = fixture();
  const none = g.run("finish", ["--reason", "wrap up"]);
  assert.equal(none.status, 0, none.err + none.stdout);
  assert.equal(g.receipt().steps["phase0-receipt"].status, "ok");
  assert.deepEqual(aside(g), [], "nothing to move, nothing made");
});

test("finish: a re-run after the move neither fails nor moves again, including after a crash between the move and the receipt", () => {
  const f = fixture();
  writeFileSync(join(f.fleet, "phase0.json"), PHASE0);
  f.control("fleet-heartbeat", { exit: 1, err: "fleet-heartbeat: cannot write the state\n" });
  assert.equal(f.run("finish", ["--reason", "wrap up"]).status, 3);
  assert.deepEqual(aside(f), [HELD]);
  const at = f.receipt().steps["phase0-receipt"].at;

  f.control("fleet-heartbeat", { out: "stopped\n" });
  const again = f.run("finish", ["--reason", "wrap up"]);
  assert.equal(again.status, 0, again.err + again.stdout);
  assert.deepEqual(aside(f), [HELD], "still the one held receipt");
  assert.equal(f.receipt().steps["phase0-receipt"].at, at, "the step was skipped, not run again");

  // The crash: the file moved, the receipt never said so.
  const receipt = f.receipt();
  receipt.steps["phase0-receipt"] = { status: "pending", at: null, output: "" };
  receipt.steps["heartbeat-stop"] = { status: "pending", at: null, output: "" };
  writeFileSync(f.receiptPath, JSON.stringify(receipt));
  const third = f.run("finish", ["--reason", "wrap up"]);
  assert.equal(third.status, 0, third.err + third.stdout);
  assert.deepEqual(aside(f), [HELD], "an absent phase0.json is not moved a second time");
  assert.equal(readFileSync(join(f.fleet, HELD), "utf8"), PHASE0);
  assert.equal(f.receipt().steps["phase0-receipt"].status, "ok");
});

test("finish: a crash between the link and the unlink leaves one file under two names, and the re-run finishes the move", () => {
  const f = fixture();
  writeFileSync(join(f.fleet, "phase0.json"), PHASE0);
  linkSync(join(f.fleet, "phase0.json"), join(f.fleet, HELD));
  const r = f.run("finish", ["--reason", "wrap up"]);
  assert.equal(r.status, 0, r.err + r.stdout);
  assert.equal(existsSync(join(f.fleet, "phase0.json")), false);
  assert.equal(readFileSync(join(f.fleet, HELD), "utf8"), PHASE0);
  assert.equal(f.receipt().steps["phase0-receipt"].status, "ok");
});

test("finish: a held receipt that is another file fails the step and leaves phase0.json and the held receipt where they were", () => {
  const f = fixture();
  writeFileSync(join(f.fleet, "phase0.json"), PHASE0);
  writeFileSync(join(f.fleet, HELD), "older receipt\n");
  const r = f.run("finish", ["--reason", "wrap up"]);
  assert.equal(r.status, 3, r.err + r.stdout);
  assert.match(r.stdout, /closeout: phase0-receipt: failed\n\s+.*already holds another receipt/);
  assert.equal(readFileSync(join(f.fleet, "phase0.json"), "utf8"), PHASE0);
  assert.equal(readFileSync(join(f.fleet, HELD), "utf8"), "older receipt\n", "the held receipt was not overwritten");
  assert.deepEqual(f.calls("fleet-heartbeat"), [], "--stop is not run after a failed step");
});

test("an ambient GIT_DIR or GH_REPO naming another repository does not change what any step reads or runs", () => {
  const f = fixture();
  const elsewhere = fixture();
  git(elsewhere.repo, "switch", "-q", "-c", "not-main");
  f.setLedger(["#12 impl-12"]);
  const env = { GIT_DIR: join(elsewhere.repo, ".git"), GH_REPO: "someone/else" };
  const begin = f.run("begin", ["--reason", "wrap up"], { env });
  assert.equal(begin.status, 0, begin.err + begin.stdout);
  const r = f.run("finish", ["--reason", "wrap up"], { env });
  assert.equal(r.status, 0, r.err + r.stdout);
  assert.equal(git(f.repo, "rev-list", "--count", `main..${BRANCH}`), "1", "the branch went on this repository");
  assert.equal(git(elsewhere.repo, "branch", "--list", "chore/*"), "", "and none went on the other");
  for (const call of ["release-ticket", "fleet-tick", "member-outcomes", "metrics-refresh", "fleet-heartbeat", "ci-state", "gh-merge"]) {
    assert.equal(f.calls(call)[0].GIT_DIR, null, `${call} inherited GIT_DIR`);
  }
  const gh = readFileSync(join(f.stubs, "gh.calls"), "utf8").trim().split("\n");
  assert.deepEqual(gh.filter((l) => !l.endsWith(" GH_REPO=[unset] GIT_DIR=[]")), [], "every gh call ran with GH_REPO dropped and no GIT_DIR");
});

// ── the command line ─────────────────────────────────────────────────────────

const refuses = (f, cmd, args, shows) => {
  const r = f.run(cmd, args);
  assert.equal(r.status, 2, `${cmd} ${args.join(" ")} → ${r.status}\n${r.stdout}${r.err}`);
  assert.match(r.err, shows);
  assert.deepEqual(f.order(), [], "a refused command line ran nothing");
  assert.equal(existsSync(f.receiptPath), false, "nor wrote a receipt");
};

test("usage: every malformed command line exits 2 before a step runs", () => {
  const f = fixture();
  refuses(f, null, [], /usage: closeout\.mjs begin/);
  refuses(f, "start", ["--reason", "r"], /unexpected argument 'start'/);
  refuses(f, "begin", [], /--reason is required/);
  refuses(f, "finish", ["--reason"], /--reason needs a value/);
  refuses(f, "begin", ["--reason", "r", "--bogus"], /--bogus/);
  refuses(f, "begin", ["--reason", "r", "--branch", "x"], /--branch belongs to finish/);
  refuses(f, "finish", ["--reason", "r", "--branch"], /--branch needs a value/);
  refuses(f, "finish", ["--reason", "r", "stray"], /unexpected argument 'stray'/);
});

test("a command run outside a repository refuses naming what git could not resolve", () => {
  const f = fixture();
  const r = f.run("begin", ["--reason", "r"], { cwd: tempDir("closeout-nogit-") });
  assert.equal(r.status, 2, r.err + r.stdout);
  assert.match(r.err, /^closeout: could not resolve --git-common-dir/m);
  assert.deepEqual(f.order(), []);
});

// ── arg.mjs and the instruments pin cover the script ─────────────────────────

test("arg.mjs: the script binds defineFlags and refuses an unknown flag in the shared wording, before it looks at git", () => {
  assert.match(readFileSync(join(REAL_SCRIPTS, "closeout.mjs"), "utf8"), /^import \{[^}]*\bdefineFlags\b[^}]*\} from "\.\/arg\.mjs";$/m);
  const r = spawnSync(process.execPath, [join(REAL_SCRIPTS, "closeout.mjs"), "--bogus"], { cwd: tempDir("closeout-nogit-"), encoding: "utf8", env: GIT_ENV });
  assert.equal(r.status, 2);
  assert.match(r.stderr, /^closeout: unknown flag --bogus/m);
});

test("the instruments pin covers closeout.mjs: a rewrite of it is a changed instrument set", () => {
  const dir = realpathSync(tempDir("closeout-pin-"));
  git(dir, "init", "-q", "-b", "main");
  // The pin certifies the Install root: a fixture HOME whose package entry is
  // a real directory, so the real install is never read.
  const home = realpathSync(tempDir("closeout-home-"));
  const pkg = join(home, ".omp", "plugins", "node_modules", "@feigi", "fleet-ctl");
  mkdirSync(join(pkg, "scripts"), { recursive: true });
  cpSync(join(REAL_SCRIPTS, "closeout.mjs"), join(pkg, "scripts", "closeout.mjs"));
  const pin = (...a) => spawnSync("sh", [join(REAL_SCRIPTS, "instruments.sh"), ...a], { cwd: dir, encoding: "utf8", env: { ...GIT_ENV, HOME: home } });
  const pinned = pin("--pin");
  assert.equal(pinned.status, 0, pinned.stderr);
  assert.equal(pin().status, 0, "unchanged");
  writeFileSync(join(pkg, "scripts", "closeout.mjs"), `${readFileSync(join(pkg, "scripts", "closeout.mjs"), "utf8")}\n// edited\n`);
  const changed = pin();
  assert.equal(changed.status, 1);
  assert.notEqual(changed.stdout, pinned.stdout);
});

// ── the rotation archives the receipt ────────────────────────────────────────

const OMP = 2_000_000_002;
const REAL_TABLE = { [process.pid]: { ppid: OMP, argv: [process.execPath, "--test"], lstart: "runner-start" }, [OMP]: { ppid: 1, argv: ["bun", "/home/u/.bun/bin/omp"], lstart: "omp-start" } };

function rotateFixture() {
  const f = fixture();
  // The recorded controller is this test runner: alive, started when recorded, and an ancestor of the rotation.
  writeFileSync(join(f.fleet, "heartbeat.json"), JSON.stringify({ quiet: 0, digest: "", controller: { pid: process.pid, lstart: "runner-start", prior: "dead", at: RUN_AT } }));
  const table = join(f.dir, "proc-table.json");
  writeFileSync(table, JSON.stringify(REAL_TABLE));
  const rotate = () => spawnSync(process.execPath, [join(REAL_SCRIPTS, "ledger.mjs"), "rotate"], {
    cwd: f.repo, encoding: "utf8", env: { ...GIT_ENV, FLEET_PROC_TABLE: table },
  });
  return { f, rotate };
}

const namesIn = (dir) => readdirSync(dir);

test("ledger.mjs rotate archives closeout.json beside the ledger under the ledger archive's own timestamp", () => {
  const { f, rotate } = rotateFixture();
  writeFileSync(f.receiptPath, '{"reason": "r"}\n');
  const r = rotate();
  assert.equal(r.status, 0, r.stderr);
  const names = namesIn(f.fleet);
  const ledger = names.filter((n) => /^ledger\..+\.md$/.test(n));
  const receipt = names.filter((n) => /^closeout\..+\.json$/.test(n));
  assert.equal(ledger.length, 1, names.join());
  assert.equal(receipt.length, 1, names.join());
  assert.equal(receipt[0], ledger[0].replace(/^ledger\./, "closeout.").replace(/\.md$/, ".json"), "one timestamp names both");
  assert.equal(readFileSync(join(f.fleet, receipt[0]), "utf8"), '{"reason": "r"}\n', "the receipt is archived byte for byte");
  assert.equal(existsSync(f.receiptPath), false, "no receipt is left for the next run to resume");
  assert.match(r.stderr, /archived .*closeout\.json -> .*closeout\..+\.json/);
});

test("ledger.mjs rotate files phase0.json and closeout.json under one stamp together", () => {
  const { f, rotate } = rotateFixture();
  writeFileSync(f.receiptPath, "{}\n");
  writeFileSync(join(f.fleet, "phase0.json"), "{}\n");
  const r = rotate();
  assert.equal(r.status, 0, r.stderr);
  const names = namesIn(f.fleet);
  const stamp = names.find((n) => /^ledger\..+\.md$/.test(n)).slice("ledger.".length, -".md".length);
  assert.deepEqual(names.filter((n) => /^(closeout|phase0)\./.test(n)).sort(), [`closeout.${stamp}.json`, `phase0.${stamp}.json`]);
});

test("ledger.mjs rotate with no closeout.json archives the ledger exactly as before", () => {
  const { f, rotate } = rotateFixture();
  const r = rotate();
  assert.equal(r.status, 0, r.stderr);
  assert.equal(namesIn(f.fleet).filter((n) => /^ledger\..+\.md$/.test(n)).length, 1);
  assert.deepEqual(namesIn(f.fleet).filter((n) => /^closeout\./.test(n)), []);
  assert.doesNotMatch(r.stderr, /could not archive|refusing/);
});

test("ledger.mjs rotate refuses when closeout.json's archive name is taken, moving nothing", () => {
  const { f, rotate } = rotateFixture();
  writeFileSync(f.receiptPath, '{"reason": "r"}\n');
  const ledgerBefore = readFileSync(join(f.fleet, "ledger.md"), "utf8");
  const now = Date.now();
  // Every second this call can plausibly land on is taken.
  for (let s = -2; s < 30; s++) writeFileSync(join(f.fleet, `closeout.${new Date(now + s * 1000).toISOString().replace(/\.\d{3}Z$/, "Z").replaceAll(":", "")}.json`), "older receipt\n");
  const r = rotate();
  assert.equal(r.status, 2, r.stderr);
  assert.match(r.stderr, /refusing to rotate .*closeout\..*\.json already exists/);
  assert.equal(readFileSync(f.receiptPath, "utf8"), '{"reason": "r"}\n', "the receipt stays where it was");
  assert.equal(readFileSync(join(f.fleet, "ledger.md"), "utf8"), ledgerBefore, "the ledger stays where it was");
  assert.deepEqual(namesIn(f.fleet).filter((n) => /^ledger\..+\.md$/.test(n)), [], "no ledger archive was made");
});

test("ledger.mjs rotate that cannot move closeout.json warns and still succeeds", () => {
  const { f } = rotateFixture();
  writeFileSync(f.receiptPath, "{}\n");
  const preload = join(f.dir, "fail-receipt-rename.cjs");
  writeFileSync(preload, `const fs = require("node:fs");
const real = fs.renameSync;
fs.renameSync = (from, to) => {
  if (/closeout\\.json$/.test(String(from))) throw Object.assign(new Error("EXDEV: injected"), { code: "EXDEV" });
  return real(from, to);
};
require("node:module").syncBuiltinESMExports();
`);
  const table = join(f.dir, "proc-table.json");
  const r = spawnSync(process.execPath, ["--require", preload, join(REAL_SCRIPTS, "ledger.mjs"), "rotate"], {
    cwd: f.repo, encoding: "utf8", env: { ...GIT_ENV, FLEET_PROC_TABLE: table },
  });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stderr, /could not archive .*closeout\.json -> .*closeout\..+\.json: EXDEV: injected/);
  assert.equal(existsSync(f.receiptPath), true, "the receipt is left where it was");
});

// ── reopen ───────────────────────────────────────────────────────────────────

test("reopen: refuses with exit 2 once a finish step is ok, and changes neither the receipt nor the marker", () => {
  const f = fixture();
  assert.equal(f.run("begin", ["--reason", "wrap up"]).status, 0);
  const receipt = f.receipt();
  receipt.steps.tick = { status: "ok", at: new Date().toISOString(), output: "" };
  writeFileSync(f.receiptPath, JSON.stringify(receipt));
  const before = readFileSync(f.receiptPath, "utf8");
  const r = f.run("reopen", ["--reason", "mistake"]);
  assert.equal(r.status, 2, r.err + r.stdout);
  assert.match(r.err, /reopen refused: finish step tick is already ok/);
  assert.equal(readFileSync(f.receiptPath, "utf8"), before);
  assert.equal(f.ledgerRead().drain, "wrap up");
});

test("reopen: a finish whose tick failed blocks nothing; the marker clears and begin's two steps go back to pending", () => {
  const f = fixture();
  f.setLedger(["#12 impl-12"]);
  assert.equal(f.run("begin", ["--reason", "wrap up"]).status, 0);
  f.control("fleet-tick", { out: "" });
  assert.equal(f.run("finish", ["--reason", "wrap up"]).status, 3);
  assert.equal(f.receipt().steps.tick.status, "failed");
  const r = f.run("reopen", ["--reason", "mistake"]);
  assert.equal(r.status, 0, r.err + r.stdout);
  assert.match(r.stdout, /^closeout: reopen: ok$/m);
  assert.equal(f.ledgerRead().drain, null);
  const receipt = f.receipt();
  assert.deepEqual(statusOf(receipt, BEGIN_STEPS), { drain: "pending", release: "pending" });
  assert.equal(receipt.begun, null);
  assert.equal(receipt.steps.tick.status, "failed", "a finish step is left as it was");
});

test("reopen: a second begin drains again and releases the claim a re-dispatched member took under its retry name", () => {
  const f = fixture();
  f.setLedger(["#12 impl-12"]);
  assert.equal(f.run("begin", ["--reason", "first"]).status, 0);
  assert.equal(f.run("reopen", ["--reason", "mistake"]).status, 0);
  f.setLedger(["#12 impl-12-b"]);
  const r = f.run("begin", ["--reason", "second"]);
  assert.equal(r.status, 0, r.err + r.stdout);
  assert.deepEqual(statusOf(f.receipt(), BEGIN_STEPS), allOk(BEGIN_STEPS));
  assert.equal(f.ledgerRead().drain, "second");
  assert.deepEqual(f.ledgerRows(), ["#12 impl-12-b=released"]);
  assert.equal(f.order().filter((l) => l.startsWith("release-ticket")).length, 2);
});

test("reopen: an undrain that fails leaves begin's steps pending under the standing marker, so the next begin drains again", () => {
  const f = fixture();
  assert.equal(f.run("begin", ["--reason", "wrap up"]).status, 0);
  f.control("ledger-fail", { undrain: "ledger: boom\n" });
  const r = f.run("reopen", ["--reason", "mistake"]);
  assert.equal(r.status, 2, r.err + r.stdout);
  assert.match(r.err, /ledger\.mjs undrain failed: .*boom/);
  assert.doesNotMatch(r.stdout, /reopen: ok/);
  assert.equal(f.ledgerRead().drain, "wrap up");
  assert.deepEqual(statusOf(f.receipt(), BEGIN_STEPS), { drain: "pending", release: "pending" });
  assert.equal(f.receipt().begun, null);
  f.control("ledger-fail", {});
  const again = f.run("begin", ["--reason", "wrap up"]);
  assert.equal(again.status, 0, again.err + again.stdout);
  assert.match(f.receipt().steps.drain.output, /"created":false/, "begin ran ledger.mjs drain again, which answered with the standing marker");
});

test("reopen: a receipt whose drain is ok over a ledger with no marker still goes back before the refusal, so the next begin drains", () => {
  const f = fixture();
  assert.equal(f.run("begin", ["--reason", "wrap up"]).status, 0);
  const byHand = spawnSync(process.execPath, [join(SCRIPTS, "ledger.mjs"), "undrain", "by hand"], { cwd: f.repo, encoding: "utf8", env: { ...GIT_ENV, CLOSEOUT_STUBS: f.stubs } });
  assert.equal(byHand.status, 0, byHand.stderr);
  const r = f.run("reopen", ["--reason", "mistake"]);
  assert.equal(r.status, 2, r.err + r.stdout);
  assert.match(r.err, /nothing to undrain/);
  assert.deepEqual(statusOf(f.receipt(), BEGIN_STEPS), { drain: "pending", release: "pending" });
  assert.equal(f.receipt().begun, null);
  assert.equal(f.run("begin", ["--reason", "wrap up"]).status, 0);
  assert.equal(f.ledgerRead().drain, "wrap up");
});

test("reopen: with no marker set, refuses with exit 2 and writes no receipt", () => {
  const f = fixture();
  const r = f.run("reopen", ["--reason", "mistake"]);
  assert.equal(r.status, 2, r.err + r.stdout);
  assert.match(r.err, /nothing to undrain/);
  assert.equal(existsSync(f.receiptPath), false);
});

test("reopen: with no closeout receipt, a bare ledger drain is undrained and no receipt is written", () => {
  const f = fixture();
  const drain = spawnSync(process.execPath, [join(SCRIPTS, "ledger.mjs"), "drain", "bare"], { cwd: f.repo, encoding: "utf8", env: { ...GIT_ENV, CLOSEOUT_STUBS: f.stubs } });
  assert.equal(drain.status, 0, drain.stderr);
  const r = f.run("reopen", ["--reason", "mistake"]);
  assert.equal(r.status, 0, r.err + r.stdout);
  assert.equal(f.ledgerRead().drain, null);
  assert.equal(existsSync(f.receiptPath), false);
});
