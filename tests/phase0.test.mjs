// `phase0.mjs`: phase 0 as one command that runs the start sequence in order
// and writes `.fleet/phase0.json`.
//
// Every case runs the real script against a throwaway repository (a real
// clone of a real bare origin) with a copy of the plugin's scripts directory in
// which each external step is replaced by a stub that logs its call and answers
// from a control file the case writes. `ledger.mjs` stays real except for
// `rotate` (unless PH0_REAL_ROTATE is set), whose controller record needs an
// `omp` process above the caller and so is written by the stub; `gh` is a stub
// on PATH. No network, no omp.

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { tempDir } from "./support/temp-dir.mjs";
import { submodule, submoduleWorktree, symlinkedGit } from "./support/git-layouts.mjs";
import { writeExecStub } from "./support/exec-stub.mjs";
import { ref, prUrl } from "./support/queue-gh.mjs";
import { IN_FLIGHT_DEFAULT, STEP_NAMES, phase0Gate, readReceipt } from "../plugin/scripts/phase0-receipt.mjs";
import { judgeController, processSource } from "../plugin/scripts/proc.mjs";
import { scratchRoot } from "../plugin/scripts/fleet-dir.mjs";

const PLUGIN = fileURLToPath(new URL("../plugin/", import.meta.url));
const REAL_SCRIPTS = join(PLUGIN, "scripts");
const RUN_AT = 1_700_000_000_000;
// The login the stub `gh api user` answers to: the run's own.
const RUN_LOGIN = "fleet-maintainer";
// The omp the controller alarm is armed for and the stub rotation records.
// Phase 0 runs as a child of the test process, and the test process runs under
// this omp (see `REAL_TABLE`). It is a live pid, so a record naming it is an
// ancestor's, as a run that was never restarted finds its own.
const OMP = process.ppid;
// What `label-map.mjs ensure` prints on exit 0: the map, one JSON line.
const IDENTITY_MAP = JSON.stringify(Object.fromEntries(
  ["needs-triage", "needs-info", "ready-for-agent", "ready-for-human", "wontfix", "in-progress", "onhold", "ready-to-merge"].map((r) => [r, r]),
));
// What `ci-workflows.mjs ensure` prints on exit 0: the selection, one JSON line.
const SELECTION = JSON.stringify({ selected: [".github/workflows/test.yml"], origin: "maintainer" });

const GIT_ENV = { ...process.env };
delete GIT_ENV.GIT_DIR;
delete GIT_ENV.GIT_WORK_TREE;
delete GIT_ENV.GH_REPO;
// phase0.mjs falls back to it when --session is absent, and a suite run from
// an omp Python eval cell inherits the real session's.
delete GIT_ENV.PI_ARTIFACTS_DIR;
const git = (cwd, ...args) => {
  const r = spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd, encoding: "utf8", env: GIT_ENV });
  assert.equal(r.status, 0, `git ${args.join(" ")}: ${r.stderr}`);
  return r.stdout.trim();
};

// The real git, for a stub on the fixture's PATH that fails one call and hands every other on.
const REAL_GIT = spawnSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).stdout.trim();

// What every stub is: log the call, then answer from `<name>.json` in the
// case's control directory — `{exit, out, err}`, or `by[<args>]` for a script
// whose answer turns on its arguments, keyed by the whole argv joined, else by
// its first word.
const DRIVER = `import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const dir = process.env.PH0_STUBS;
const control = (name) => {
  try {
    return JSON.parse(readFileSync(join(dir, name + ".json"), "utf8"));
  } catch {
    return {};
  }
};
const log = (name, extra = {}) => {
  appendFileSync(join(dir, "order.log"), name + "\\n");
  appendFileSync(join(dir, name + ".calls"), JSON.stringify(extra) + "\\n");
};

export function drive(name, args) {
  log(name, { args, cwd: process.cwd(), GIT_DIR: process.env.GIT_DIR ?? null });
  const c = control(name);
  const spec = (c.by && (c.by[args.join(" ")] || c.by[args[0]])) || c;
  process.stdout.write(spec.out ?? "");
  process.stderr.write(spec.err ?? "");
  process.exit(spec.exit ?? 0);
}

// What \`ledger.mjs rotate\` leaves behind that phase 0 reads: the controller
// record, with the \`at\` the case chose.
export function rotate() {
  const fleet = process.env.PH0_FLEET;
  log("rotate", { args: process.argv.slice(2), sawReceipt: existsSync(join(fleet, "phase0.json")) });
  const c = control("rotate");
  process.stderr.write(c.err ?? "");
  if (c.exit) process.exit(c.exit);
  if (c.noRecord) process.exit(0);
  mkdirSync(fleet, { recursive: true });
  writeFileSync(join(fleet, "heartbeat.json"), JSON.stringify({
    quiet: 0, digest: "", controller: { pid: ${OMP}, lstart: "omp-start", prior: "dead", at: c.at ?? ${RUN_AT} },
  }));
  process.exit(0);
}

if (process.argv[1].endsWith("stub-driver.mjs")) drive(process.argv[2], process.argv.slice(3));
`;

const MJS_STUBS = ["main-checkout", "label-map", "ci-workflows", "preflight", "tier-roles", "metrics-refresh", "board", "reclaim-scratch", "evict", "stranded", "shortlist", "fleet-heartbeat"];
const SH_STUBS = ["instruments", "derive-testcmd"];

// The plugin's scripts directory, copied once, with the external steps
// replaced. `ledger.mjs` becomes a shim: `rotate` is the stub's, every other
// subcommand the real script's.
const TREE = tempDir("phase0-tree-");
cpSync(PLUGIN, join(TREE, "plugin"), { recursive: true });
const SCRIPTS = join(TREE, "plugin", "scripts");
const STUBBED = join(SCRIPTS, "stub-driver.mjs");
writeFileSync(STUBBED, DRIVER);
// Preloaded into every child: phase 0 adds its own pid to the case's process
// table, as the real one lists it. `ledger.mjs adopt` runs as phase 0's child
// and walks up from it, so without this it finds no ancestor at all. A case
// that left the table unreadable keeps it that way.
const LISTED = join(TREE, "list-phase0.mjs");
writeFileSync(LISTED, `import { readFileSync, writeFileSync } from "node:fs";
const path = process.env.FLEET_PROC_TABLE;
if (path && process.argv[1]?.endsWith("phase0.mjs")) {
  try {
    const table = JSON.parse(readFileSync(path, "utf8"));
    table[process.pid] = { ppid: process.ppid, argv: [process.execPath, process.argv[1]], lstart: "phase0-start" };
    writeFileSync(path, JSON.stringify(table));
  } catch {}
}
`);
// The ones in IMPORTED are imported by other scripts for their exports
// (ledger.mjs imports label-map.mjs's reader), so the real module stays
// importable behind the stub and only its command line is replaced.
const IMPORTED = ["main-checkout", "tier-roles", "label-map", "ci-workflows"];
for (const n of MJS_STUBS) {
  if (IMPORTED.includes(n)) {
    cpSync(join(SCRIPTS, `${n}.mjs`), join(SCRIPTS, `${n}-real.mjs`));
    writeFileSync(join(SCRIPTS, `${n}.mjs`), `export * from "./${n}-real.mjs";
import { drive } from "./stub-driver.mjs";
import { isCLI } from "./is-cli.mjs";
if (isCLI(import.meta.url)) drive(${JSON.stringify(n)}, process.argv.slice(2));
`);
  } else {
    writeFileSync(join(SCRIPTS, `${n}.mjs`), `import { drive } from "./stub-driver.mjs";\ndrive(${JSON.stringify(n)}, process.argv.slice(2));\n`);
  }
}
for (const n of SH_STUBS) writeFileSync(join(SCRIPTS, `${n}.sh`), `#!/bin/sh\nexec node "$(dirname "$0")/stub-driver.mjs" ${n} "$@"\n`);
cpSync(join(SCRIPTS, "ledger.mjs"), join(SCRIPTS, "ledger-real.mjs"));
writeFileSync(join(SCRIPTS, "ledger.mjs"), `if (process.argv[2] === "rotate" && !process.env.PH0_REAL_ROTATE) {
  (await import("./stub-driver.mjs")).rotate();
} else {
  await import("./ledger-real.mjs");
}
`);
const SCRIPT = join(SCRIPTS, "phase0.mjs");

// `gh api user -q .login` answers the file `gh.login` (the run's login), or
// fails when `gh.login.fail` exists; it is not a step of its own, so it is
// not in the order log. Every other call answers `gh.json`.
const GH_STUB = `#!/bin/sh
if [ "$1 $2" = "repo view" ]; then
  if [ -f "$PH0_STUBS/gh.host.fail" ]; then echo "no git remotes found" >&2; exit 1; fi
  echo '{"url":"https://ghe.example/o/r"}'; exit 0
fi
printf '%s GH_REPO=[%s] GIT_DIR=[%s]\\n' "$*" "\${GH_REPO-}" "\${GIT_DIR-}" >> "$PH0_STUBS/gh.calls"
if [ "$1 $2" = "api user" ]; then
printf '%s\\n' "\${GH_HOST-unset}" >> "$PH0_STUBS/gh.hosts"
  if [ -f "$PH0_STUBS/gh.login.fail" ]; then echo "gh login boom" >&2; exit 1; fi
  cat "$PH0_STUBS/gh.login"
  exit 0
fi
printf 'gh\\n' >> "$PH0_STUBS/order.log"
if [ -f "$PH0_STUBS/gh.fail" ]; then echo "gh boom" >&2; exit 1; fi
cat "$PH0_STUBS/gh.json"
`;

// The omp phase 0 reads what the install runs from (`omp config get modelRoles --json`, `omp models --json`): it
// answers the files `omp.modelRoles.json` and `omp.models.json` in the case's control directory, and fails where a
// case wrote none, which phase 0 reads as an install it cannot read.
const OMP_STUB = `#!/bin/sh
case "$*" in
  "config get modelRoles --json") f="$PH0_STUBS/omp.modelRoles.json" ;;
  "config get task.maxRecursionDepth --json") f="$PH0_STUBS/omp.maxRecursionDepth.json" ;;
"config get task.capEffortAtParent --json") f="$PH0_STUBS/omp.capEffortAtParent.json" ;;
  "models --json") f="$PH0_STUBS/omp.models.json" ;;
  *) echo "omp stub: unexpected: $*" >&2; exit 9 ;;
esac
if [ -f "$f.err" ]; then cat "$f.err" >&2; exit 1; fi
if [ ! -f "$f" ]; then echo "omp stub: no $f" >&2; exit 1; fi
cat "$f"
`;
// The proc table: phase 0 is a child of this test process, which runs under
// the omp, so the walk up from phase 0 finds the omp as its controller.
const REAL_TABLE = { [process.pid]: { ppid: OMP, argv: [process.execPath, "--test"], lstart: "runner-start" }, [OMP]: { ppid: 1, argv: ["bun", "/home/u/.bun/bin/omp"], lstart: "omp-start" } };
// Every external step the script reaches, in the order it reaches them, per
// step: the stub names its work shows up under in `order.log`.
const STEPS = [
  ["alarm", []],
  ["branch", []], ["fast-forward", []], ["pin", ["instruments"]], ["baseline", ["main-checkout"]], ["labels", ["label-map"]], ["ci-workflows", ["ci-workflows"]],
  ["preflight", ["preflight"]], ["ruleset", ["ruleset"]], ["tier-roles", ["tier-roles"]], ["recursion-depth", []], ["effort-cap", []],
  ["metrics", ["metrics-refresh"]], ["cockpit", ["board"]], ["rotate", ["rotate"]], ["catch-up", []],
  ["reclaim", ["reclaim-scratch"]], ["evict", ["evict"]], ["recipe", ["derive-testcmd"]], ["fold-in", ["gh"]],
  ["stranded", ["stranded"]], ["shortlist", ["shortlist"]],
];
const NAMES = STEPS.map(([n]) => n);

const wait = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

// A main checkout cloned from a bare origin, a home directory of its own (the
// scratch root lands under it), a session directory and the control files.
function fixture({ spec = false, layout = null } = {}) {
  const dir = layout === null ? realpathSync(tempDir("phase0-")) : layout.root;
  const origin = join(dir, "origin.git");
  const repo = layout === null ? join(dir, "repo") : layout.main;
  const home = join(dir, "home");
  const stubs = join(dir, "stubs");
  const bin = join(dir, "bin");
  const session = join(dir, "session");
  for (const d of [home, stubs, bin, session]) mkdirSync(d);
  writeFileSync(`${session}.jsonl`, "");
  if (layout === null) {
    git(dir, "init", "-q", "--bare", "-b", "main", origin);
    git(dir, "clone", "-q", origin, repo);
    writeFileSync(join(repo, "README"), "x\n");
    git(repo, "add", "README");
    git(repo, "commit", "-q", "-m", "root");
    git(repo, "push", "-q", "-u", "origin", "main");
  }
  writeExecStub(join(bin, "gh"), GH_STUB);
  writeExecStub(join(bin, "omp"), OMP_STUB);
  // What `omp config get task.maxRecursionDepth --json` answers: 2, the least the fleet runs at.
  writeFileSync(join(stubs, "omp.maxRecursionDepth.json"), JSON.stringify({ key: "task.maxRecursionDepth", value: 2 }));
  // And `task.capEffortAtParent`: off, the only value a run starts on.
  writeFileSync(join(stubs, "omp.capEffortAtParent.json"), JSON.stringify({ key: "task.capEffortAtParent", value: false }));
  // The operator's `task` role, which a run with no Baseline Cell named or saved takes its level from.
  writeFileSync(join(stubs, "omp.modelRoles.json"), JSON.stringify({ value: { task: "anthropic/claude-sonnet-5-5:high" } }));
  writeFileSync(join(stubs, "gh.json"), "[]");
  writeFileSync(join(stubs, "gh.login"), `${RUN_LOGIN}\n`);
  writeFileSync(join(stubs, "stranded.json"), JSON.stringify({ out: JSON.stringify({ prior: "dead", claims: [], carried: [] }) }));
  writeFileSync(join(stubs, "label-map.json"), JSON.stringify({ out: `${IDENTITY_MAP}\n` }));
  writeFileSync(join(stubs, "ci-workflows.json"), JSON.stringify({ out: `${SELECTION}\n` }));
  if (spec) {
    mkdirSync(join(repo, ".github", "rulesets"), { recursive: true });
    mkdirSync(join(repo, ".github", "scripts"), { recursive: true });
    writeFileSync(join(repo, ".github", "rulesets", "main.json"), "{}");
    writeFileSync(join(repo, ".github", "scripts", "apply-ruleset.sh"), `#!/bin/sh\nexec node "${STUBBED}" ruleset "$@"\n`);
  }
  const procTable = join(dir, "proc-table.json");
  writeFileSync(procTable, JSON.stringify(REAL_TABLE));
  const fleet = join(layout === null ? repo : layout.gitDir, ".fleet");
  const receiptPath = join(fleet, "phase0.json");
  const f = {
    dir, repo, fleet, home, stubs, session, origin, procTable,
    control: (name, value) => writeFileSync(join(stubs, `${name}.json`), JSON.stringify(value)),
    // The value the omp stub answers for `task.maxRecursionDepth`; `null` writes no answer, so the read fails.
    recursionDepth: (value) => {
      const p = join(stubs, "omp.maxRecursionDepth.json");
      if (value === null) rmSync(p);
      else writeFileSync(p, JSON.stringify({ key: "task.maxRecursionDepth", value }));
    },
    // The same for `task.capEffortAtParent`; `unknown` is an omp that has no such setting.
    effortCap: (value) => {
      const p = join(stubs, "omp.capEffortAtParent.json");
      if (value === "unknown") writeFileSync(`${p}.err`, "Unknown setting: task.capEffortAtParent\n\nRun 'omp config list' to see available keys\n");
      else if (value === null) rmSync(p);
      else writeFileSync(p, JSON.stringify({ key: "task.capEffortAtParent", value }));
    },
    calls: (name) => (existsSync(join(stubs, `${name}.calls`)) ? readFileSync(join(stubs, `${name}.calls`), "utf8").trim().split("\n").map((l) => JSON.parse(l)) : []),
    order: () => (existsSync(join(stubs, "order.log")) ? readFileSync(join(stubs, "order.log"), "utf8").trim().split("\n") : []),
    receiptPath,
    receipt: () => JSON.parse(readFileSync(receiptPath, "utf8")),
    setReceipt: (r) => {
      mkdirSync(fleet, { recursive: true });
      writeFileSync(receiptPath, JSON.stringify(r));
    },
    setRecord: (at) => {
      mkdirSync(fleet, { recursive: true });
      writeFileSync(join(fleet, "heartbeat.json"), JSON.stringify({ quiet: 0, digest: "", controller: { pid: OMP, lstart: "omp-start", prior: "dead", at } }));
    },
    asides: () => readdirSync(fleet).filter((n) => /^phase0\.\d.+\.json$/.test(n)),
    ledgerRow: (key, text) => {
      const r = spawnSync(process.execPath, [join(SCRIPTS, "ledger.mjs"), "row", String(key), text], { cwd: repo, encoding: "utf8", env: GIT_ENV });
      assert.equal(r.status, 0, r.stderr);
    },
    ledgerRows: () => {
      const r = spawnSync(process.execPath, [join(SCRIPTS, "ledger.mjs"), "read"], { cwd: repo, encoding: "utf8", env: GIT_ENV });
      assert.equal(r.status, 0, r.stderr);
      return JSON.parse(r.stdout).rows;
    },
    // The matching record by default: this omp's pid and start time, and this `.fleet/`.
    alarm: (value = { pid: OMP, lstart: "omp-start", fleet }) => {
      mkdirSync(join(home, ".fleet", "alarm"), { recursive: true });
      writeFileSync(join(home, ".fleet", "alarm", `${OMP}.json`), typeof value === "string" ? value : JSON.stringify(value));
    },
    disarm: () => rmSync(join(home, ".fleet", "alarm"), { recursive: true, force: true }),
    // `at` pins the script's argless Date and Date.now to that instant, so the archive second a rotation files under is the test's to give.
    run: (args = null, { env = {}, cwd = repo, script = SCRIPT, at = null } = {}) => {
      const pin = { NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ""} --import ${LISTED}`.trim() };
      if (at !== null) {
        const clock = join(dir, `clock-${at}.mjs`);
        writeFileSync(clock, `const T = ${at}; const R = Date;\nglobalThis.Date = class extends R { constructor(...a) { super(...(a.length ? a : [T])); } static now() { return T; } };\n`);
        pin.NODE_OPTIONS += ` --import ${clock}`;
      }
      const r = spawnSync(process.execPath, [script, ...(args ?? ["--session", session])], {
        cwd, encoding: "utf8",
        env: { ...GIT_ENV, HOME: home, PATH: `${bin}:${process.env.PATH}`, PH0_STUBS: stubs, PH0_FLEET: fleet, FLEET_PROC_TABLE: procTable, ...pin, ...env },
      });
      const out = r.stdout.split("\n").filter(Boolean);
      return { status: r.status, out, err: r.stderr, stdout: r.stdout };
    },
  };
  f.alarm();
  return f;
}

// Every step ran and none failed: the status of each, by name.
const statuses = (receipt) => Object.fromEntries(NAMES.map((n) => [n, receipt.steps[n]?.status]));
const allOk = Object.fromEntries(NAMES.map((n) => [n, "ok"]));
const stepLines = (out) => out.filter((l) => l.startsWith("phase0: "));

test("a clean run passes every step in order, writes one receipt and exits 0", () => {
  const f = fixture({ spec: true });
  const r = f.run();
  assert.equal(r.status, 0, r.err);
  assert.deepEqual(stepLines(r.out).map((l) => l.split(": ")[1]), NAMES, "one line per step, in order");
  assert.ok(stepLines(r.out).every((l) => /^phase0: [a-z-]+: ok\b/.test(l)), r.stdout);
  const receipt = f.receipt();
  assert.deepEqual(statuses(receipt), allOk);
  assert.deepEqual(Object.keys(receipt.steps), NAMES);
  assert.deepEqual(NAMES, [...STEP_NAMES], "the receipt readers name the steps phase0.mjs writes");
  assert.equal(receipt.run, RUN_AT, "run is the at the rotation wrote into the controller record");
  assert.deepEqual(receipt.omp, { pid: OMP, lstart: "omp-start" }, "the omp above the call, which a `set` before the rotation is matched against");
  assert.equal(receipt.session, f.session);
  assert.equal(receipt.scratch.startsWith(join(f.home, ".fleet", "scratch")), true, receipt.scratch);
  assert.equal(Object.hasOwn(receipt, "caps"), false, "the retired cap flags leave no field in the receipt");
  assert.equal(receipt.inFlight, 5, "the receipt records the bound the run used: the default, with no --in-flight");
  for (const n of NAMES) {
    assert.match(receipt.steps[n].at, /^\d{4}-\d\d-\d\dT/, `${n} carries a time`);
    assert.ok(receipt.steps[n].output.length > 0, `${n} records its output`);
  }
  // The scripts ran in the runbook's order. The cockpit is detached, so its
  // own line in the log lands whenever it starts.
  const order = f.order().filter((n) => n !== "board");
  assert.deepEqual(order, ["instruments", "main-checkout", "label-map", "ci-workflows", "preflight", "ruleset", "tier-roles", "metrics-refresh", "rotate", "reclaim-scratch", "reclaim-scratch", "evict", "derive-testcmd", "derive-testcmd", "derive-testcmd", "derive-testcmd", "gh", "stranded", "shortlist"]);
  assert.deepEqual(f.calls("instruments")[0].args, ["--pin"]);
  assert.deepEqual(f.calls("main-checkout")[0].args, ["--record"]);
  assert.deepEqual(f.calls("label-map")[0].args, ["ensure"]);
  assert.equal(receipt.steps.labels.output, `label-map.mjs ensure: ${IDENTITY_MAP}`, "the ok line carries the map ensure printed");
  assert.deepEqual(f.calls("ci-workflows")[0].args, ["ensure"]);
  assert.equal(receipt.steps["ci-workflows"].output, `ci-workflows.mjs ensure: ${SELECTION}`, "the ok line carries the selection ensure printed");
  assert.deepEqual(f.calls("preflight")[0].args, []);
  assert.deepEqual(f.calls("ruleset")[0].args, ["--check"]);
  assert.deepEqual(f.calls("tier-roles")[0].args, ["--check", "--in-flight", "5"]);
  assert.deepEqual(f.calls("reclaim-scratch")[0].args, ["--root", receipt.scratch, "--after-rotate", "--apply"]);
  assert.deepEqual(f.calls("reclaim-scratch")[1].args, ["--siblings", "--root", receipt.scratch, "--apply"]);
  assert.deepEqual(f.calls("evict")[0].args, ["--after-rotate", "--apply"]);
  assert.deepEqual(f.calls("derive-testcmd").map((c) => c.args), [[".", "install", "--at", "origin/main"], [".", "check", "--at", "origin/main"], [".", "test", "--at", "origin/main"], [".", "onDemand"]]);
  for (let i = 0; i < 40 && f.calls("board").length === 0; i++) wait(100);
  assert.deepEqual(f.calls("board")[0].args, ["serve", "--open"]);
  assert.equal(f.calls("board")[0].cwd, f.repo);
});

test("catch-up: a run that never closed out has its ledger archive, receipt and version committed on a branch of their own before the reclaim, and the checkout is back on main", () => {
  const f = fixture();
  const stamp = "2026-11-01T172207Z";
  const run = "run-a1B2c3D4";
  const fleet = join(f.repo, ".fleet");
  mkdirSync(fleet, { recursive: true });
  // What the rotation left of a run whose close-out never ran: its ledger and
  // phase-0 receipt, and no close-out receipt.
  writeFileSync(join(fleet, `ledger.${stamp}.md`), "# Fleet run ledger\n");
  writeFileSync(join(fleet, `phase0.${stamp}.json`), `${JSON.stringify({ run: null, session: "s", pluginVersion: "3.136.9", steps: {} })}\n`);
  // The pin this run's own pin step reads its version from.
  writeFileSync(join(fleet, "instruments.sha"), `${"a".repeat(64)}\nroot=/install\nversion=3.136.10\n`);
  const scratch = scratchRoot({ cwd: f.repo, home: f.home });
  mkdirSync(join(scratch, "pr41", run), { recursive: true });
  writeFileSync(join(scratch, "pr41", run, "review.json"), "{}\n");
  // A change in the work tree the commit leaves out, as the metrics refresh's rows are.
  writeFileSync(join(f.repo, "README"), "edited\n");

  // The catch-up commits, so the run needs an identity: a CI runner has none.
  const r = f.run(null, { env: { GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" } });
  assert.equal(r.status, 0, r.err + r.stdout);
  const receipt = f.receipt();
  assert.equal(receipt.steps["catch-up"].status, "ok");
  assert.equal(receipt.pluginVersion, "3.136.10", "the receipt records the version the pin wrote");
  const branch = /PR \S+ opened on (chore\/run-records-\d{8})$/m.exec(receipt.steps["catch-up"].output)?.[1];
  assert.ok(branch, receipt.steps["catch-up"].output);
  assert.deepEqual(git(f.repo, "show", "--name-only", "--format=", branch).split("\n").sort(), [
    `docs/metrics/reviews/41/${run}/review.json`,
    `docs/metrics/runs/${stamp}/ledger.md`,
    `docs/metrics/runs/${stamp}/phase0.json`,
    `docs/metrics/runs/${stamp}/plugin-version`,
  ]);
  assert.equal(git(f.repo, "show", `${branch}:docs/metrics/runs/${stamp}/plugin-version`), "3.136.9", "the run's own version, from its own receipt");
  assert.match(git(f.repo, "ls-remote", "--heads", "origin", branch), new RegExp(branch), "pushed");
  assert.equal(git(f.repo, "branch", "--show-current"), "main");
  assert.equal(git(f.repo, "status", "--porcelain", "-uall", "--", "README", "docs"), "M README", "the edit stays in the work tree, out of the commit");
  const ghCalls = readFileSync(join(f.stubs, "gh.calls"), "utf8").split("\n");
  assert.ok(ghCalls.some((l) => l.startsWith(`pr create --head ${branch} --title Run records: phase 0 catch-up `)), ghCalls.join("\n"));
  const order = f.order().filter((n) => n !== "board");
  assert.deepEqual(order.slice(order.indexOf("rotate"), order.indexOf("rotate") + 3), ["rotate", "gh", "reclaim-scratch"], "the catch-up opens its PR after the rotation and before the reclaim");
});

test("a submodule: every step runs in the work tree, the catch-up commits its records there, and the run's files stay in the git dir's .fleet/", (t) => {
  const layout = submodule(t);
  const f = fixture({ spec: true, layout });
  const stamp = "2026-11-01T172207Z";
  mkdirSync(f.fleet, { recursive: true });
  writeFileSync(join(f.fleet, `ledger.${stamp}.md`), "# Fleet run ledger\n");
  writeFileSync(join(f.fleet, `phase0.${stamp}.json`), `${JSON.stringify({ run: null, session: "s", pluginVersion: "3.136.9", steps: {} })}\n`);
  writeFileSync(join(f.fleet, "instruments.sha"), `${"a".repeat(64)}\nroot=/install\nversion=3.136.10\n`);
  const r = f.run(null, { env: IDENTITY });
  assert.equal(r.status, 0, r.err + r.stdout);
  const receipt = f.receipt();
  assert.deepEqual(statuses(receipt), allOk);
  assert.equal(f.receiptPath, join(layout.gitDir, ".fleet", "phase0.json"));
  assert.equal(readFileSync(f.receiptPath, "utf8").includes('"steps"'), true, "the receipt is in the workspace");
  for (const call of ["main-checkout", "label-map", "ci-workflows", "preflight", "ruleset", "tier-roles", "metrics-refresh", "reclaim-scratch", "evict", "stranded", "shortlist"]) {
    assert.equal(f.calls(call)[0].cwd, f.repo, `${call} runs in the work tree`);
  }
  assert.equal(receipt.steps.ruleset.output.includes("no ruleset spec"), false, "the ruleset spec is read from the work tree");
  const branch = /PR \S+ opened on (chore\/run-records-\d{8})$/m.exec(receipt.steps["catch-up"].output)?.[1];
  assert.ok(branch, receipt.steps["catch-up"].output);
  assert.deepEqual(git(f.repo, "show", "--name-only", "--format=", branch).split("\n").sort(), [
    `docs/metrics/runs/${stamp}/ledger.md`,
    `docs/metrics/runs/${stamp}/phase0.json`,
    `docs/metrics/runs/${stamp}/plugin-version`,
  ]);
  assert.equal(existsSync(join(layout.gitDir, "docs")), false, "no record lands in the git dir");
  assert.equal(existsSync(join(f.repo, ".fleet")), false, "nothing of the run's lands under the work tree");
  assert.equal(git(f.repo, "branch", "--show-current"), "main");
});

test("a submodule: a linked worktree of it, a subdirectory of that and a git dir refuse; a subdirectory of the work tree does not", (t) => {
  const layout = submoduleWorktree(t);
  const f = fixture({ layout });
  mkdirSync(join(layout.cwd, "docs"));
  for (const [what, cwd] of [["the linked worktree", layout.cwd], ["its subdirectory", join(layout.cwd, "docs")], ["the git dir", layout.gitDir], ["the linked worktree's admin dir", join(layout.gitDir, "worktrees", "sm-wt")]]) {
    const r = f.run(null, { cwd });
    assert.equal(r.status, 2, `${what}: ${r.stdout}${r.err}`);
    assert.ok(r.err.includes(`run this from the main checkout ${f.repo}`), `${what}: ${r.err}`);
  }
  assert.deepEqual(f.order(), []);
  mkdirSync(join(f.repo, "docs"));
  const inside = f.run(null, { cwd: join(f.repo, "docs") });
  assert.equal(inside.status, 0, inside.err + inside.stdout);
  assert.equal(f.calls("main-checkout")[0].cwd, f.repo, "from a subdirectory the steps still run at the work tree's top");
});

test("a checkout whose .git is a symlink to a git dir elsewhere passes the guard, and every step runs in the folder holding the link", (t) => {
  const layout = symlinkedGit(t);
  const f = fixture({ layout });
  git(f.dir, "init", "-q", "--bare", "-b", "main", f.origin);
  git(f.repo, "remote", "add", "origin", f.origin);
  git(f.repo, "push", "-q", "-u", "origin", "main");
  const r = f.run(null);
  assert.equal(r.status, 0, r.err + r.stdout);
  assert.equal(f.calls("main-checkout")[0].cwd, f.repo);
});

// The identity a committing catch-up needs: a CI runner has none.
const IDENTITY = { GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" };

test("catch-up: a run that closed out leaves its records to this run's close-out and opens no PR", () => {
  const f = fixture();
  const stamp = "2026-11-01T172207Z";
  const fleet = join(f.repo, ".fleet");
  mkdirSync(fleet, { recursive: true });
  writeFileSync(join(fleet, `ledger.${stamp}.md`), "# Fleet run ledger\n");
  writeFileSync(join(fleet, `phase0.${stamp}.json`), `${JSON.stringify({ run: null, session: "s", steps: {} })}\n`);
  writeFileSync(join(fleet, `closeout.${stamp}.json`), "{}\n");
  const r = f.run(null, { env: IDENTITY });
  assert.equal(r.status, 0, r.err + r.stdout);
  const step = f.receipt().steps["catch-up"];
  assert.equal(step.status, "ok");
  assert.match(step.output, /nothing to catch up: every run whose records main lacks closed out, so this run's close-out commits them$/);
  const ghCalls = readFileSync(join(f.stubs, "gh.calls"), "utf8");
  assert.equal(ghCalls.includes("pr create"), false, ghCalls);
  assert.equal(git(f.repo, "branch", "--list", "chore/run-records-*"), "", "no branch cut");
  assert.equal(git(f.repo, "branch", "--show-current"), "main");
});

test("catch-up: a PR that fails to open after the push names the pushed branch, never 'not committed'", () => {
  const f = fixture();
  const stamp = "2026-11-01T172207Z";
  const fleet = join(f.repo, ".fleet");
  mkdirSync(fleet, { recursive: true });
  writeFileSync(join(fleet, `ledger.${stamp}.md`), "# Fleet run ledger\n");
  writeFileSync(join(f.stubs, "gh.fail"), "");
  f.run(null, { env: IDENTITY });
  const step = f.receipt().steps["catch-up"];
  assert.equal(step.status, "ok", step.output);
  const m = /^pushed (chore\/run-records-\d{8}) at ([0-9a-f]{40}), but no PR is open for it: gh pr create failed: .*gh boom/ms.exec(step.output);
  assert.ok(m, step.output);
  assert.match(git(f.repo, "ls-remote", "--heads", "origin", m[1]), new RegExp(`^${m[2]}\\s`), "the branch named is on origin at the head named");
  assert.equal(step.output.includes("not committed"), false, step.output);
  assert.equal(git(f.repo, "branch", "--show-current"), "main");
});

test("catch-up: a pre-commit hook that always fails is never run, and the records are committed", () => {
  const f = fixture();
  const stamp = "2026-11-01T172207Z";
  const fleet = join(f.repo, ".fleet");
  mkdirSync(fleet, { recursive: true });
  writeFileSync(join(fleet, `ledger.${stamp}.md`), "# Fleet run ledger\n");
  const ran = join(f.dir, "hook-ran");
  writeExecStub(join(f.repo, ".git", "hooks", "pre-commit"), `#!/bin/sh\ntouch "${ran}"\nexit 1\n`);
  f.run(null, { env: IDENTITY });
  const step = f.receipt().steps["catch-up"];
  assert.equal(existsSync(ran), false, "the pre-commit hook was run");
  const branch = /PR \S+ opened on (chore\/run-records-\d{8})$/m.exec(step.output)?.[1];
  assert.ok(branch, step.output);
  assert.equal(git(f.repo, "show", "--name-only", "--format=", branch), `docs/metrics/runs/${stamp}/ledger.md`);
});

test("catch-up: a commit that fails names the command and its cause past any length of output, leaves no record on main, and the next catch-up commits it", () => {
  const f = fixture();
  const stamp = "2026-11-01T172207Z";
  const record = `docs/metrics/runs/${stamp}/ledger.md`;
  const fleet = join(f.repo, ".fleet");
  mkdirSync(fleet, { recursive: true });
  writeFileSync(join(fleet, `ledger.${stamp}.md`), "# Fleet run ledger\n");
  const failing = join(f.repo, ".git", "hooks", "prepare-commit-msg");
  writeExecStub(failing, "#!/bin/sh\necho the-first-line >&2\nhead -c 40000 /dev/zero | tr '\\0' x >&2\necho >&2\necho the-cause >&2\nexit 1\n");

  const r = f.run(null, { env: IDENTITY });
  assert.equal(r.status, 0, r.err + r.stdout);
  const step = f.receipt().steps["catch-up"];
  assert.equal(step.status, "ok", step.output);
  assert.match(step.output, /^not committed: git commit failed: the-first-line$/m);
  assert.match(step.output, /^the-cause$/m);
  assert.equal(step.output.includes("local branch"), false, step.output);
  assert.equal(git(f.repo, "branch", "--list", "chore/run-records-*"), "");
  assert.equal(git(f.repo, "status", "--porcelain", "-uall", "--", "docs"), "");

  // origin/main gains other content at the same path: nothing on main is in the way.
  const other = join(f.dir, "other");
  git(f.dir, "clone", "-q", f.origin, other);
  mkdirSync(join(other, record, ".."), { recursive: true });
  writeFileSync(join(other, record), "# someone else's\n");
  git(other, "add", record);
  git(other, "commit", "-q", "-m", "other content");
  git(other, "push", "-q", "origin", "main");
  // The source is gone: only the held copy is left to commit.
  rmSync(join(fleet, `ledger.${stamp}.md`));
  rmSync(failing);
  rmSync(f.receiptPath);
  const again = f.run(null, { env: IDENTITY });
  assert.equal(again.status, 0, again.err + again.stdout);
  assert.equal(f.receipt().steps["fast-forward"].status, "ok", f.receipt().steps["fast-forward"].output);
  const output = f.receipt().steps["catch-up"].output;
  const branch = /PR \S+ opened on (chore\/run-records-\d{8}[a-z]?)$/m.exec(output)?.[1];
  assert.ok(branch, output);
  assert.equal(git(f.repo, "show", `${branch}:${record}`), "# Fleet run ledger");
});

test("catch-up: a gather that stops part way leaves no record on main, copied or put back", () => {
  const f = fixture();
  const ledger = (stamp) => `docs/metrics/runs/${stamp}/ledger.md`;
  const [held, copied, blocked] = ["2026-10-01T172207Z", "2026-11-01T172207Z", "2026-11-02T172207Z"];
  const fleet = join(f.repo, ".fleet");
  const holding = join(fleet, "held-records");
  mkdirSync(join(holding, ledger(held), ".."), { recursive: true });
  writeFileSync(join(holding, ledger(held)), "# held\n");
  for (const stamp of [copied, blocked]) writeFileSync(join(fleet, `ledger.${stamp}.md`), "# Fleet run ledger\n");
  // A file where the last run's directory must go.
  mkdirSync(join(f.repo, "docs", "metrics", "runs"), { recursive: true });
  writeFileSync(join(f.repo, "docs", "metrics", "runs", blocked), "in the way\n");

  const r = f.run(null, { env: IDENTITY });
  assert.equal(r.status, 0, r.err + r.stdout);
  const step = f.receipt().steps["catch-up"];
  assert.equal(step.status, "ok", step.output);
  assert.match(step.output, /^not gathered: EEXIST/);
  assert.equal(git(f.repo, "status", "--porcelain", "-uall", "--", "docs"), `?? docs/metrics/runs/${blocked}`);
  for (const stamp of [held, copied]) assert.equal(existsSync(join(holding, ledger(stamp))), true, stamp);
});

// A catch-up whose commit fails, under the hooks given.
function failedCatchUp(hooks) {
  const f = fixture();
  const fleet = join(f.repo, ".fleet");
  mkdirSync(fleet, { recursive: true });
  writeFileSync(join(fleet, "ledger.2026-11-01T172207Z.md"), "# Fleet run ledger\n");
  for (const [name, body] of Object.entries(hooks)) writeExecStub(join(f.repo, ".git", "hooks", name), `#!/bin/sh\n${body}\n`);
  f.run(null, { env: IDENTITY });
  return { output: f.receipt().steps["catch-up"].output, branches: git(f.repo, "branch", "--list", "chore/*") };
}

test("catch-up: a failed commit leaves no branch when the switch back to main reports a failing post-checkout hook", () => {
  const { output, branches } = failedCatchUp({
    "prepare-commit-msg": "exit 1",
    "post-checkout": "[ \"$(git branch --show-current)\" != main ]",
  });
  assert.match(output, /^not committed: git commit failed: /m);
  assert.match(output, /^git switch main failed: /m);
  assert.equal(branches, "");
});

test("catch-up: a failed commit is 'not committed' when its empty branch cannot be deleted, and the branch is named", () => {
  const { output, branches } = failedCatchUp({ "prepare-commit-msg": "touch \".git/refs/heads/$(git branch --show-current).lock\"; exit 1" });
  assert.match(branches, /^chore\/run-records-\d{8}$/);
  assert.match(output, /^not committed: git commit failed: /m);
  assert.ok(output.includes(`git branch -D ${branches} failed: `), output);
});

test("every flag reaches the step that owns it", () => {
  const f = fixture();
  const spend = join(f.dir, "spend");
  const r = f.run(["--session", f.session, "--in-flight", "3", "--spend-dir", spend]);
  assert.equal(r.status, 0, r.err);
  const receipt = f.receipt();
  assert.deepEqual(f.calls("instruments")[0].args, ["--pin"], "the pin certifies the Install root and takes no tree");
  assert.deepEqual(f.calls("tier-roles")[0].args, ["--check", "--in-flight", "3"], "--in-flight reaches tier-roles, the step that owns it");
  assert.deepEqual(f.calls("preflight")[0].args, [], "preflight.mjs takes no arguments");
  assert.doesNotMatch(receipt.steps.preflight.output, /CI:/, "the preflight step records no CI line");
  for (let i = 0; i < 40 && f.calls("board").length === 0; i++) wait(100);
  assert.deepEqual(f.calls("board")[0].args, ["serve", "--open", "--spend-dir", spend]);
});

test("--workflow and --declare-no-ci are gone: phase 0 refuses them as unknown flags", () => {
  for (const flag of [["--workflow", "CI"], ["--declare-no-ci"]]) {
    const f = fixture();
    const r = f.run(["--session", f.session, ...flag]);
    assert.equal(r.status, 2, `${flag[0]}: ${r.stdout}${r.err}`);
    assert.match(r.err, new RegExp(`unknown flag ${flag[0]} — accepted:`));
    assert.equal(f.order().length, 0, "nothing ran");
  }
});

test("--plugin-checkout is gone: phase 0 refuses it as an unknown flag", () => {
  const f = fixture();
  const r = f.run(["--session", f.session, "--plugin-checkout", join(f.dir, "plugin-checkout")]);
  assert.equal(r.status, 2, r.err);
  assert.match(r.err, /unknown flag --plugin-checkout/);
  assert.equal(f.calls("instruments").length, 0);
});

test("the pin step's ok line names the kind, the root and the version, from --pin's stderr line", () => {
  for (const tail of ["npm-install /home/u/.omp/plugins/node_modules/@feigi/fleet-ctl (version 3.102.7)", "marketplace-install /home/u/.omp/plugins/cache/fleet-ctl/3.102.7 (version 3.102.7)"]) {
    const f = fixture();
    f.control("instruments", { out: `${"a".repeat(64)}\n`, err: `instruments: pinned ${"a".repeat(64)} over ${tail}\n` });
    const r = f.run(["--session", f.session]);
    assert.equal(r.status, 0, r.err);
    assert.equal(f.receipt().steps.pin.output, `instruments pinned: ${tail}`);
  }
});

test("tier-roles gets the in-flight bound: --in-flight when given, else the default, and the receipt records the bound", () => {
  const cases = [
    [[], "5"],
    [["--in-flight", "7"], "7"],
    [["--in-flight", "11"], "11"],
  ];
  for (const [flags, bound] of cases) {
    const f = fixture();
    const r = f.run(["--session", f.session, ...flags]);
    const why = `flags: ${flags.join(" ") || "none"}`;
    assert.equal(r.status, 0, `${why}: ${r.stdout}${r.err}`);
    assert.deepEqual(f.calls("tier-roles")[0].args, ["--check", "--in-flight", bound], why);
    const receipt = f.receipt();
    assert.equal(receipt.inFlight, Number(bound), `${why}: the receipt records the bound`);
    assert.match(receipt.steps["tier-roles"].output, new RegExp(`\\(in-flight bound ${bound}\\)$`), "the step records the bound it checked");
  }
});

// Behaviour cannot tell an import from a literal of the same value, so the
// single definition is read off the source: both readers of the default name
// the export, and neither carries a value of its own.
test("the default bound has one definition, which phase0.mjs and the tick both import", () => {
  assert.equal(IN_FLIGHT_DEFAULT, 5);
  const phase0 = readFileSync(join(REAL_SCRIPTS, "phase0.mjs"), "utf8");
  assert.match(phase0, /^import \{[^}]*\bIN_FLIGHT_DEFAULT\b[^}]*\} from "\.\/phase0-receipt\.mjs";$/m);
  assert.match(phase0, /const inFlight = [^;]*\?\? IN_FLIGHT_DEFAULT;/);
  const tick = readFileSync(join(REAL_SCRIPTS, "fleet-tick.mjs"), "utf8");
  assert.match(tick, /^import \{[^}]*\bIN_FLIGHT_DEFAULT\b[^}]*\} from "\.\/phase0-receipt\.mjs";$/m);
  assert.match(tick, /"in-flight": \{ type: "string", default: String\(IN_FLIGHT_DEFAULT\) \}/);
});

// The suite stubs tier-roles.mjs, so a stub accepts any argv: the one command
// line phase 0 builds is also run through the real script, whose flag parser
// refuses what it does not know and what it requires.
test("the tier-roles command line phase 0 builds is accepted by the real tier-roles.mjs", () => {
  const f = fixture();
  assert.equal(f.run().status, 0, "phase 0 with no --in-flight: the command line its default builds");
  const argv = f.calls("tier-roles")[0].args;
  const agents = join(f.dir, "agents");
  mkdirSync(agents);
  writeFileSync(join(agents, "fleet-a.agent.md"), "---\nname: fleet-a\ndescription: fixture\nmodel: @slow:xhigh\n---\n\nFollow the dispatch brief.\n");
  const json = (name, value) => {
    const p = join(f.dir, name);
    writeFileSync(p, JSON.stringify(value));
    return p;
  };
  const effort = ["low", "medium", "high", "xhigh", "max"];
  const install = [
    "--agents", agents,
    "--overrides", json("overrides.json", {}),
    "--model-roles", json("model-roles.json", { slow: "anthropic/claude-opus-5:auto", task: "anthropic/claude-sonnet-5:auto", smol: "anthropic/claude-haiku-4-5:auto" }),
    "--catalog", json("catalog.json", { models: [
      { provider: "anthropic", id: "claude-opus-5", selector: "anthropic/claude-opus-5", thinking: effort },
      { provider: "anthropic", id: "claude-sonnet-5", selector: "anthropic/claude-sonnet-5", thinking: effort },
      { provider: "anthropic", id: "claude-haiku-4-5", selector: "anthropic/claude-haiku-4-5", thinking: ["minimal", "low", "medium", "high", "xhigh"] },
    ] }),
    "--max-concurrency", json("max-concurrency.json", 32),
  ];
  const r = spawnSync(process.execPath, [join(REAL_SCRIPTS, "tier-roles.mjs"), ...argv, ...install], { cwd: f.repo, encoding: "utf8", env: { ...GIT_ENV, HOME: f.home } });
  assert.ok(r.status === 0 || r.status === 1, `exit ${r.status}, never 2 (a usage refusal): ${argv.join(" ")}\n${r.stdout}${r.stderr}`);
  const bare = spawnSync(process.execPath, [join(REAL_SCRIPTS, "tier-roles.mjs"), "--check", ...install], { cwd: f.repo, encoding: "utf8", env: { ...GIT_ENV, HOME: f.home } });
  assert.equal(bare.status, 2, "the real script refuses --check without --in-flight, so the run above is a control that discriminates");
  assert.match(bare.stderr, /--in-flight is required/);
});

test("tier-roles: a notice printed on a pass reaches the step's output and stdout, and the step stays ok", () => {
  const f = fixture();
  const notice = "tier-roles: notice: task.maxConcurrency is 3, below 2·5+2 = 12 for In-flight bound 5";
  f.control("tier-roles", { out: `${notice}\n` });
  const r = f.run();
  assert.equal(r.status, 0, `${r.stdout}${r.err}`);
  const step = f.receipt().steps["tier-roles"];
  assert.equal(step.status, "ok");
  assert.ok(step.output.includes(notice), step.output);
  assert.ok(r.out.includes(`    ${notice}`), r.stdout);
});

// The recursion-depth step reads `omp config get task.maxRecursionDepth --json` live (the suite's omp stub
// answers it from a file), so each case supplies the value without a live omp.
const RAISE = /^NEED raise-recursion-depth — set task\.maxRecursionDepth to 2 or more once in omp config /m;
for (const [value, head, need] of [
  [1, /task\.maxRecursionDepth is 1, below the required 2 — fleet-review-runner cannot spawn its specialists/, true],
  [0, /task\.maxRecursionDepth is 0, below the required 2 — fleet-review-runner cannot spawn its specialists/, true],
  [null, /task\.maxRecursionDepth unreadable \(omp config get task\.maxRecursionDepth --json failed: omp stub: no .*omp\.maxRecursionDepth\.json\), so it cannot be certified at least 2$/, false],
  ["many", /task\.maxRecursionDepth is not an integer \(got "many"\)/, true],
]) {
  test(`recursion-depth: ${value === null ? "an unreadable value" : `the value ${JSON.stringify(value)}`} fails the step straight after tier-roles and exits 3`, () => {
    const f = fixture();
    f.recursionDepth(value);
    const r = f.run();
    assert.equal(r.status, 3, `${r.stdout}${r.err}`);
    const receipt = f.receipt();
    const at = NAMES.indexOf("recursion-depth");
    assert.equal(NAMES[at - 1], "tier-roles");
    assert.deepEqual(statuses(receipt), Object.fromEntries(NAMES.map((n, i) => [n, i < at ? "ok" : i === at ? "failed" : "pending"])));
    assert.match(receipt.steps["recursion-depth"].output, head);
    assert.match(r.stdout, new RegExp(`^phase0: recursion-depth: failed — ${head.source}`, "m"));
    if (need) {
      assert.match(receipt.steps["recursion-depth"].output, RAISE);
      assert.match(r.out.at(-1), RAISE, "the NEED line comes last");
    } else assert.equal(r.stdout.includes("NEED"), false, r.stdout);
    assert.deepEqual(f.order(), ["instruments", "main-checkout", "label-map", "ci-workflows", "preflight", "tier-roles"], "nothing after the step ran, the metrics refresh included");
  });
}

test("recursion-depth: 2, a larger value and a negative one pass the step with no NEED line", () => {
  for (const value of [2, 3, -1]) {
    const f = fixture();
    f.recursionDepth(value);
    const r = f.run();
    assert.equal(r.status, 0, `${value}: ${r.stdout}${r.err}`);
    const step = f.receipt().steps["recursion-depth"];
    assert.equal(step.status, "ok", String(value));
    assert.match(step.output, new RegExp(`^task\\.maxRecursionDepth is ${value} \\(`), String(value));
    assert.equal(r.stdout.includes("NEED"), false, `${value}: ${r.stdout}`);
  }
});

test("recursion-depth: a re-run after the setting is raised passes the step, prints no NEED, and leaves the other steps' receipt entries as they were", () => {
  const f = fixture();
  f.recursionDepth(1);
  const first = f.run();
  assert.equal(first.status, 3, `${first.stdout}${first.err}`);
  const before = f.receipt();
  f.recursionDepth(2);
  const again = f.run();
  assert.equal(again.status, 0, `${again.stdout}${again.err}`);
  assert.equal(again.stdout.includes("NEED"), false, again.stdout);
  const after = f.receipt();
  assert.deepEqual(statuses(after), allOk);
  // Before the rotation a re-run runs every step again, so `at` moves; what each step said does not.
  const said = (r, n) => ({ status: r.steps[n].status, output: r.steps[n].output });
  for (const n of NAMES.slice(0, NAMES.indexOf("recursion-depth"))) assert.deepEqual(said(after, n), said(before, n), `${n} said the same`);
  assert.equal(after.steps["recursion-depth"].output, "task.maxRecursionDepth is 2 (at least 2 needed)");
});

test("recursion-depth: a resumed run reads the setting again, an ok one included, and fails the step when it has dropped below 2", () => {
  const f = fixture();
  f.control("derive-testcmd", { by: { ". install --at origin/main": { exit: 1, err: "no Recipe cache" }, ". test --at origin/main": {} } });
  assert.equal(f.run().status, 4);
  assert.equal(f.receipt().steps["recursion-depth"].status, "ok");
  f.recursionDepth(1);
  f.control("derive-testcmd", { by: { ". install --at origin/main": { out: "npm ci" }, ". test --at origin/main": { out: "./agent-test" } } });
  const again = f.run();
  assert.equal(again.status, 3, again.stdout + again.err);
  assert.match(again.stdout, /^phase0: recursion-depth: failed — task\.maxRecursionDepth is 1, below the required 2/m);
  assert.match(again.out.at(-1), RAISE, "the NEED line comes last");
  assert.equal(f.receipt().steps["recursion-depth"].status, "failed");
  assert.equal(f.calls("rotate").length, 1, "the run resumed rather than rotating again");
});

test("recursion-depth: an omp that does not answer fails the step worded unreadable instead of hanging phase 0", () => {
  const f = fixture();
  // Longer than phase 0's 10 s bound on the read, short enough that a bound that never fires still ends the case.
  writeExecStub(join(f.dir, "bin", "omp"), `#!/bin/sh\nif [ "$*" = "config get task.maxRecursionDepth --json" ]; then exec sleep 15; fi\n${OMP_STUB.split("\n").slice(1).join("\n")}`);
  const r = f.run();
  assert.equal(r.status, 3, `${r.stdout}${r.err}`);
  const step = f.receipt().steps["recursion-depth"];
  assert.equal(step.status, "failed");
  assert.equal(step.output, "task.maxRecursionDepth unreadable (omp config get task.maxRecursionDepth --json did not answer in 10000 ms), so it cannot be certified at least 2");
  assert.equal(r.stdout.includes("NEED"), false, r.stdout);
});

// Each step's refusal in a run of its own: a refused recursion-depth stops phase 0 before effort-cap reads.
for (const [step, key, refuse] of [
  ["recursion-depth", "task.maxRecursionDepth", (f) => f.recursionDepth(1)],
  ["effort-cap", "task.capEffortAtParent", (f) => f.effortCap(true)],
]) {
  test(`${step}: a phase 0 it refuses only reads omp's settings, never writes them`, () => {
    const f = fixture();
    const log = join(f.stubs, "omp.argv");
    writeExecStub(join(f.dir, "bin", "omp"), `#!/bin/sh\nprintf '%s\\n' "$*" >> "${log}"\n${OMP_STUB.split("\n").slice(1).join("\n")}`);
    refuse(f);
    f.run();
    assert.equal(f.receipt().steps[step].status, "failed");
    const argvs = readFileSync(log, "utf8").trim().split("\n");
    assert.ok(argvs.includes(`config get ${key} --json`), argvs.join("|"));
    assert.equal(argvs.some((a) => /^config (set|reset)\b/.test(a)), false, argvs.join("|"));
  });
}

// The effort-cap step reads `omp config get task.capEffortAtParent --json` the same way.
const DISABLE = /^NEED disable-effort-cap - set task\.capEffortAtParent to false \(`omp config set task\.capEffortAtParent false`/m;

for (const [what, value, head, need] of [
  ["true", true, /task\.capEffortAtParent is true.*fleet-review-runner's specialists run at the runner's level/, true],
  ["an unreadable value", null, /task\.capEffortAtParent unreadable \(omp config get task\.capEffortAtParent --json failed: omp stub: no .*omp\.capEffortAtParent\.json\)/, false],
  ["a setting omp does not know", "unknown", /task\.capEffortAtParent is unknown to this omp .*Unknown setting: task\.capEffortAtParent.*upgrade omp to 19\.8\.7 or later/, false],
  ["a string", "false", /task\.capEffortAtParent is not a boolean \(got "false"\)/, false],
]) {
  test(`effort-cap: ${what} fails the step straight after recursion-depth and exits 3`, () => {
    const f = fixture();
    f.effortCap(value);
    const r = f.run();
    assert.equal(r.status, 3, `${r.stdout}${r.err}`);
    const receipt = f.receipt();
    const at = NAMES.indexOf("effort-cap");
    assert.deepEqual(statuses(receipt), Object.fromEntries(NAMES.map((n, i) => [n, i < at ? "ok" : i === at ? "failed" : "pending"])));
    assert.match(receipt.steps["effort-cap"].output, head);
    assert.match(r.stdout, new RegExp(`^phase0: effort-cap: failed — ${head.source}`, "m"));
    if (need) assert.match(r.out.at(-1), DISABLE, "the NEED line comes last");
    else assert.equal(r.stdout.includes("NEED"), false, r.stdout);
    assert.equal(f.order().includes("metrics-refresh"), false, "nothing after the step ran");
  });
}

test("effort-cap: an omp that does not answer fails the step worded unreadable instead of hanging phase 0", () => {
  const f = fixture();
  // Longer than phase 0's 10 s bound on the read, short enough that a bound that never fires still ends the case.
  writeExecStub(join(f.dir, "bin", "omp"), `#!/bin/sh\nif [ "$*" = "config get task.capEffortAtParent --json" ]; then exec sleep 15; fi\n${OMP_STUB.split("\n").slice(1).join("\n")}`);
  const r = f.run();
  assert.equal(r.status, 3, `${r.stdout}${r.err}`);
  const step = f.receipt().steps["effort-cap"];
  assert.equal(step.status, "failed");
  assert.match(step.output, /^task\.capEffortAtParent unreadable \(omp config get task\.capEffortAtParent --json did not answer in 10000 ms\)/);
  assert.equal(r.stdout.includes("NEED"), false, r.stdout);
});

test("effort-cap: false passes the step with no NEED line", () => {
  const f = fixture();
  const r = f.run();
  assert.equal(r.status, 0, `${r.stdout}${r.err}`);
  assert.equal(f.receipt().steps["effort-cap"].status, "ok");
  assert.equal(f.receipt().steps["effort-cap"].output, "task.capEffortAtParent is false");
  assert.equal(r.stdout.includes("NEED"), false, r.stdout);
});

test("effort-cap: a resumed run reads the setting again, an ok one included, and fails once it is true", () => {
  const f = fixture();
  f.control("derive-testcmd", { by: { ". install --at origin/main": { exit: 1, err: "no Recipe cache" }, ". test --at origin/main": {} } });
  assert.equal(f.run().status, 4);
  assert.equal(f.receipt().steps["effort-cap"].status, "ok");
  f.effortCap(true);
  f.control("derive-testcmd", { by: { ". install --at origin/main": { out: "npm ci" }, ". test --at origin/main": { out: "./agent-test" } } });
  const again = f.run();
  assert.equal(again.status, 3, again.stdout + again.err);
  assert.match(again.out.at(-1), DISABLE);
  assert.equal(f.receipt().steps["effort-cap"].status, "failed");
  assert.equal(f.calls("rotate").length, 1, "the run resumed rather than rotating again");
});

// One case per step: its refusal exits 3, the receipt names it `failed` with the
// step's own output, every step before it is ok and every step after it is
// pending and was never run.
const REFUSALS = [
  ["alarm", (f) => f.disarm(), /controller alarm is not armed.*restart omp$/m],
  ["alarm", (f) => f.alarm("{not json"), /is not JSON.*restart omp$/m],
  ["alarm", (f) => f.alarm("null"), /is not an object.*restart omp$/m],
  ["alarm", (f) => f.alarm({ pid: OMP, lstart: "omp-start" }), /lacks fleet.*restart omp$/m],
  ["alarm", (f) => f.alarm({ pid: OMP + 1, lstart: "omp-start", fleet: join(f.repo, ".fleet") }), /names pid .*restart omp$/m],
  ["alarm", (f) => f.alarm({ pid: OMP, lstart: "a-previous-omp", fleet: join(f.repo, ".fleet") }), /started at .*restart omp$/m],
  ["alarm", (f) => f.alarm({ pid: String(OMP), lstart: "omp-start", fleet: join(f.repo, ".fleet") }), /names pid (\d+), but this omp is pid \1 .*restart omp$/m],
  ["alarm", (f) => f.alarm([]), /\.json is not an object.*restart omp$/m],
  ["alarm", (f) => f.alarm({ pid: OMP, lstart: "omp-start", fleet: join(f.dir, "elsewhere", ".fleet") }), /names fleet .*restart omp$/m],
  ["alarm", (f) => writeFileSync(f.procTable, JSON.stringify({ [process.pid]: { ppid: 1, argv: [process.execPath, "--test"], lstart: "runner-start" } })), /no omp process above phase 0.*restart omp$/m],
  ["alarm", (f) => writeFileSync(f.procTable, "not json"), /cannot read the process table.*restart omp$/m],
  ["branch", (f) => git(f.repo, "switch", "-q", "-c", "other"), /HEAD is refs\/heads\/other, not refs\/heads\/main/],
  ["fast-forward", (f) => git(f.repo, "remote", "set-url", "origin", join(f.dir, "no-such-origin.git")), /git fetch origin failed/],
  ["pin", (f) => f.control("instruments", { exit: 1, err: "instruments: nothing to certify" }), /instruments: nothing to certify/],
  ["pin", (f) => f.control("instruments", { exit: 2, err: "instruments: Install root /home/u/dev/fleet-plugin/plugin is a linked checkout (omp plugin link) — a fleet run executes an installed package; omp plugin uninstall @feigi/fleet-ctl, then omp plugin install @feigi/fleet-ctl, and restart." }), /is a linked checkout \(omp plugin link\)[^]*omp plugin uninstall @feigi\/fleet-ctl, then omp plugin install @feigi\/fleet-ctl/],
  ["baseline", (f) => f.control("main-checkout", { exit: 1, err: "MAIN-CHECKOUT-DIRTY: README" }), /MAIN-CHECKOUT-DIRTY: README/],
  ["labels", (f) => f.control("label-map", { exit: 1, err: "\nlabel-map: docs/agents/triage-labels.md gives a Label map that breaks the string rules; nothing written, nothing created:\n  in-progress: longer than 50 characters" }), /mjs ensure exit 1\n[^]*breaks the string rules[^]*in-progress: longer than 50 characters/],
  ["labels", (f) => f.control("label-map", { exit: 2, err: "label-map: gh label list could not answer" }), /mjs ensure exit 2\nlabel-map: gh label list could not answer/],
  ["labels", (f) => f.control("label-map", { exit: 7, err: "label-map: something else" }), /mjs ensure exit 7\nlabel-map: something else/],
  ["labels", (f) => f.control("label-map", { exit: 3, out: "not a payload" }), /mjs ensure exit 3 printed no question payload\nnot a payload/],
  ["labels", (f) => f.control("label-map", { exit: 3, out: '{"certain":{}}' }), /payload\n\{"certain":\{\}\}/],
  ["labels", (f) => f.control("label-map", { exit: 3, out: '{"certain":{},"uncertain":"x"}' }), /payload\n\{"certain":\{\},"uncertain":"x"\}/],
  ["labels", (f) => f.control("label-map", { exit: 3, out: '{"uncertain":[],"certain":{}}' }), /payload\n\{"uncertain":\[\],"certain":\{\}\}/],
  ["labels", (f) => f.control("label-map", { exit: 3, out: '{"uncertain":[{}],"certain":{}}' }), /payload\n\{"uncertain":\[\{\}\],"certain":\{\}\}/],
  ["labels", (f) => f.control("label-map", { exit: 3, out: '{"certain":5,"uncertain":[{"role":"in-progress"}]}' }), /payload\n\{"certain":5,"uncertain":\[\{"role":"in-progress"\}\]\}/],
  ["ci-workflows", (f) => f.control("ci-workflows", { exit: 2, err: "ci-workflows: `git fetch origin` failed (exit 128)" }), /mjs ensure exit 2\nci-workflows: `git fetch origin` failed/],
  ["ci-workflows", (f) => f.control("ci-workflows", { exit: 7, err: "ci-workflows: something else" }), /mjs ensure exit 7\nci-workflows: something else/],
  ["ci-workflows", (f) => f.control("ci-workflows", { exit: 3, out: "not a payload" }), /mjs ensure exit 3 printed no question payload\nnot a payload/],
  ["ci-workflows", (f) => f.control("ci-workflows", { exit: 3, out: '{"reason":"no-cache","candidates":[]}' }), /payload\n\{"reason":"no-cache","candidates":\[\]\}/],
  ["ci-workflows", (f) => f.control("ci-workflows", { exit: 3, out: '{"candidates":"x"}' }), /payload\n\{"candidates":"x"\}/],
  ["ci-workflows", (f) => f.control("ci-workflows", { exit: 3, out: '{"candidates":[{"name":"Test"}]}' }), /payload\n\{"candidates":\[\{"name":"Test"\}\]\}/],
  ["preflight", (f) => f.control("preflight", { exit: 1, out: "ok gh-auth\nFAIL allow-merge-commit: false\nFAIL ruleset: none\nPREFLIGHT FAILED: allow-merge-commit, ruleset" }), /FAIL allow-merge-commit: false\nFAIL ruleset: none/],
  ["preflight", (f) => f.control("preflight", { exit: 2, err: "preflight: cannot write the marker" }), /preflight: cannot write the marker/],
  ["tier-roles", (f) => f.control("tier-roles", { exit: 1, err: "tier-roles: no modelRoles.slow" }), /tier-roles: no modelRoles\.slow/],
  ["recursion-depth", (f) => f.recursionDepth(1), /task\.maxRecursionDepth is 1, below the required 2/],
  ["effort-cap", (f) => f.effortCap(true), /task\.capEffortAtParent is true/],
  ["metrics", (f) => f.control("metrics-refresh", { exit: 1, err: "metrics-refresh: member-outcomes failed" }), /metrics-refresh: member-outcomes failed/],
  ["metrics", (f) => f.control("metrics-refresh", { exit: 2, err: "metrics-refresh: usage" }), /metrics-refresh: usage/],
  ["rotate", (f) => f.control("rotate", { exit: 2, err: "refusing to rotate: the controller that owns it is alive" }), /the controller that owns it is alive/],
  ["recipe", (f) => f.control("derive-testcmd", { by: { ". install --at origin/main": { exit: 3, err: "derive-testcmd: no node" }, ". test --at origin/main": {} } }), /derive-testcmd: no node/],
  ["recipe", (f) => {
    f.control("derive-testcmd", { by: { ". onDemand": { out: "null\n" } } });
    writeExecStub(join(f.dir, "bin", "git"), `#!/bin/sh\nif [ "$*" = "rev-parse --verify origin/main^{commit}" ]; then echo "fatal: Needed a single revision" >&2; exit 128; fi\nexec "${REAL_GIT}" "$@"\n`);
  }, /git rev-parse --verify origin\/main\^\{commit\} failed: exit 128\nfatal: Needed a single revision/],
  ["fold-in", (f) => writeFileSync(join(f.stubs, "gh.fail"), ""), /gh pr list failed: exit 1\ngh boom/],
  ["stranded", (f) => f.control("stranded", { exit: 2, err: "stranded: gh issue list failed" }), /stranded: gh issue list failed/],
  ["shortlist", (f) => f.control("shortlist", { exit: 2, err: "shortlist: the scan did not answer" }), /shortlist: the scan did not answer/],
];
for (const [step, arrange, shows] of REFUSALS) {
  test(`${step}: a refusal exits 3, is failed in the receipt with its output, and nothing after it runs (${shows.source.slice(0, 28)})`, () => {
    const f = fixture();
    arrange(f);
    const r = f.run();
    assert.equal(r.status, 3, `${r.stdout}${r.err}`);
    const receipt = f.receipt();
    const at = NAMES.indexOf(step);
    assert.deepEqual(statuses(receipt), Object.fromEntries(NAMES.map((n, i) => [n, i < at ? "ok" : i === at ? "failed" : "pending"])));
    assert.match(receipt.steps[step].output, shows);
    for (const n of NAMES.slice(at + 1)) assert.equal(receipt.steps[n].output, "not run", `${n} was not run`);
    assert.match(r.stdout, new RegExp(`^phase0: ${step}: failed`, "m"));
    assert.deepEqual(stepLines(r.out).map((l) => l.split(": ")[1]), NAMES.slice(0, at + 1), "the script stops at the failed step");
    const reached = new Set(STEPS.slice(0, at + 1).flatMap(([, names]) => names));
    assert.deepEqual(f.order().filter((n) => n !== "board" && !reached.has(n)), [], "a stub after the failed step ran");
  });
}

test("alarm: a matching file passes, the step is first and ok, and the run goes on to branch", () => {
  const f = fixture();
  const r = f.run();
  assert.equal(r.status, 0, r.stdout + r.err);
  assert.deepEqual(stepLines(r.out).slice(0, 2).map((l) => l.split(": ")[1]), ["alarm", "branch"]);
  assert.match(r.stdout, /^phase0: alarm: ok/m);
  assert.equal(f.receipt().steps.alarm.status, "ok");
  assert.equal(f.receipt().steps.alarm.output, `controller alarm armed: pid ${OMP}, ${join(f.repo, ".fleet")}`);
});

test("alarm: a file naming this .fleet/ through a symlinked spelling passes, before .fleet/ exists and after, and the output keeps phase 0's own spelling", () => {
  const f = fixture();
  const link = join(f.dir, "link");
  symlinkSync(f.repo, link);
  const spelled = join(link, ".fleet");
  assert.equal(existsSync(join(f.repo, ".fleet")), false);
  f.alarm({ pid: OMP, lstart: "omp-start", fleet: spelled });
  const r = f.run();
  assert.equal(r.status, 0, r.stdout + r.err);
  assert.equal(r.stdout.includes("alarm threw"), false);
  assert.deepEqual(stepLines(r.out).slice(0, 2).map((l) => l.split(": ")[1]), ["alarm", "branch"]);
  assert.equal(f.receipt().steps.alarm.status, "ok");
  assert.equal(f.receipt().steps.alarm.output, `controller alarm armed: pid ${OMP}, ${join(f.repo, ".fleet")}`);
  // `.fleet/` exists now: the same spelling still passes.
  assert.equal(f.run().status, 0);
});

test("alarm: phase 0's own .fleet/ spelled through a symlink is the same .fleet/ as the file's real spelling, and the output keeps phase 0's spelling", () => {
  const f = fixture();
  const link = join(f.dir, "link");
  symlinkSync(f.repo, link);
  // An absolute GIT_COMMON_DIR is the way git answers `--git-common-dir` as spelled, so phase 0 derives its own `.fleet/` through the link.
  const env = { GIT_COMMON_DIR: join(link, ".git") };
  const real = join(f.repo, ".fleet");
  f.alarm({ pid: OMP, lstart: "omp-start", fleet: real });
  const r = f.run(null, { env });
  assert.equal(r.status, 0, r.stdout + r.err);
  assert.equal(f.receipt().steps.alarm.status, "ok");
  assert.equal(f.receipt().steps.alarm.output, `controller alarm armed: pid ${OMP}, ${join(link, ".fleet")}`);
  // Another checkout's `.fleet/` is still refused from the same spelling.
  const other = join(f.dir, "other-checkout");
  mkdirSync(other);
  f.alarm({ pid: OMP, lstart: "omp-start", fleet: join(other, ".fleet") });
  const refused = f.run(null, { env });
  assert.equal(refused.status, 3, refused.stdout + refused.err);
  assert.match(refused.stdout, /^phase0: alarm: failed — controller alarm file .* names fleet .* — restart omp$/m);
});

test("alarm: a file naming another directory of this checkout is refused, through a symlink or not", () => {
  const f = fixture();
  const link = join(f.dir, "link");
  symlinkSync(f.repo, link);
  mkdirSync(join(f.repo, "other"));
  for (const fleet of [join(f.repo, "other"), join(link, "other"), join(f.repo, "fleet"), join(link, ".fleet-other")]) {
    f.alarm({ pid: OMP, lstart: "omp-start", fleet });
    const r = f.run();
    assert.equal(r.status, 3, `${fleet}: ${r.stdout}${r.err}`);
    assert.match(r.stdout, /^phase0: alarm: failed — controller alarm file .* names fleet .* — restart omp$/m, fleet);
    assert.equal(f.receipt().steps.alarm.status, "failed");
  }
});

test("alarm: a file naming another checkout's .fleet/ is refused, through a symlink or not, and so is a relative one", () => {
  const f = fixture();
  const other = join(f.dir, "other-checkout");
  mkdirSync(other);
  const link = join(f.dir, "link-to-other");
  symlinkSync(other, link);
  for (const fleet of [join(link, ".fleet"), join(other, ".fleet"), join(f.dir, "no-such", ".fleet"), ".fleet"]) {
    f.alarm({ pid: OMP, lstart: "omp-start", fleet });
    const r = f.run();
    assert.equal(r.status, 3, `${fleet}: ${r.stdout}${r.err}`);
    assert.match(r.stdout, /^phase0: alarm: failed — controller alarm file .* names fleet .* — restart omp$/m, fleet);
    assert.equal(f.receipt().steps.alarm.status, "failed");
  }
});

test("alarm: a file whose path climbs out of a directory that does not exist, out of a file, or out of a symlink into another checkout, is refused, though it lexically names this .fleet/", () => {
  const f = fixture();
  writeFileSync(join(f.repo, "afile"), "");
  mkdirSync(join(f.repo, ".fleet"), { recursive: true });
  writeFileSync(join(f.repo, ".fleet", "afile"), "");
  const other = join(f.dir, "other-checkout");
  mkdirSync(other);
  symlinkSync(other, join(f.repo, "hop"));
  for (const fleet of [`${f.repo}/nope/../.fleet`, `${f.repo}/nope/../nope2/../.fleet`, `${f.repo}/afile/../.fleet`, `${f.repo}/hop/../.fleet`, `${f.repo}/.fleet/afile/..`]) {
    f.alarm({ pid: OMP, lstart: "omp-start", fleet });
    const r = f.run();
    assert.equal(r.status, 3, `${fleet}: ${r.stdout}${r.err}`);
    assert.match(r.stdout, /^phase0: alarm: failed — controller alarm file .* names fleet .* — restart omp$/m, fleet);
    assert.equal(f.receipt().steps.alarm.status, "failed");
  }
});

test("alarm: a file whose path climbs out of a directory the OS may not search is refused, though it lexically names this .fleet/", (t) => {
  if (process.getuid?.() === 0) return t.skip("root searches a mode-000 directory");
  const f = fixture();
  const noperm = join(f.repo, ".fleet", "noperm");
  mkdirSync(noperm, { recursive: true });
  const fleet = `${noperm}/..`;
  f.alarm({ pid: OMP, lstart: "omp-start", fleet });
  chmodSync(noperm, 0o000);
  const r = f.run();
  chmodSync(noperm, 0o755);
  assert.equal(r.status, 3, `${fleet}: ${r.stdout}${r.err}`);
  assert.match(r.stdout, /^phase0: alarm: failed — controller alarm file .* names fleet .* — restart omp$/m);
  assert.equal(f.receipt().steps.alarm.status, "failed");
});

test("alarm: a file spelling this .fleet/ as a directory of it climbed out of, or as dot, passes, and .FLEET is refused as another name", () => {
  const f = fixture();
  mkdirSync(join(f.repo, ".fleet", "adir"), { recursive: true });
  for (const [fleet, status] of [[`${f.repo}/.FLEET`, 3], [`${f.repo}/.fleet/adir/..`, 0], [`${f.repo}/.fleet/.`, 0]]) {
    f.alarm({ pid: OMP, lstart: "omp-start", fleet });
    const r = f.run();
    assert.equal(r.status, status, `${fleet}: ${r.stdout}${r.err}`);
    assert.equal(f.receipt().steps.alarm.status, status === 0 ? "ok" : "failed", fleet);
  }
});

test("alarm: a file spelling this checkout's path in another letter case passes on a case-insensitive volume", (t) => {
  const f = fixture();
  const variant = join(f.dir, "REPO");
  if (!existsSync(variant)) return t.skip("a case-sensitive volume: REPO is another directory than repo");
  const fleet = join(variant, ".fleet");
  f.alarm({ pid: OMP, lstart: "omp-start", fleet });
  const r = f.run();
  assert.equal(r.status, 0, `${fleet}: ${r.stdout}${r.err}`);
  assert.equal(f.receipt().steps.alarm.status, "ok");
});

test("alarm: a refusal the file's appearance clears is re-run by the next run, not skipped as ok", () => {
  const f = fixture();
  f.disarm();
  const refused = f.run();
  assert.equal(refused.status, 3, refused.stdout + refused.err);
  assert.equal(f.receipt().steps.alarm.status, "failed");
  f.alarm();
  const again = f.run();
  assert.equal(again.status, 0, again.stdout + again.err);
  assert.match(again.stdout, /^phase0: alarm: ok/m);
  assert.equal(again.stdout.includes("alarm: ok (done earlier in this run)"), false);
  assert.deepEqual(statuses(f.receipt()), allOk);
});

test("alarm: a resumed run re-checks the alarm, an ok one included, and refuses when this omp's file is gone", () => {
  const f = fixture();
  f.control("derive-testcmd", { by: { ". install --at origin/main": { exit: 1, err: "no Recipe cache" }, ". test --at origin/main": {} } });
  assert.equal(f.run().status, 4);
  assert.equal(f.receipt().steps.alarm.status, "ok");
  f.disarm();
  f.control("derive-testcmd", { by: { ". install --at origin/main": { out: "npm ci" }, ". test --at origin/main": { out: "./agent-test" } } });
  const again = f.run();
  assert.equal(again.status, 3, again.stdout + again.err);
  assert.match(again.stdout, /^phase0: alarm: failed — controller alarm is not armed/m);
  assert.equal(f.receipt().steps.alarm.status, "failed");
  assert.equal(f.calls("rotate").length, 1, "the resumed run stopped at the alarm");
});

test("a failed preflight prints every FAIL line on stdout and none of the passing ones", () => {
  const f = fixture();
  f.control("preflight", { exit: 1, out: "ok gh-auth\nFAIL allow-merge-commit: false\nFAIL ruleset: none\nPREFLIGHT FAILED: allow-merge-commit, ruleset" });
  const r = f.run();
  assert.equal(r.status, 3);
  assert.ok(r.out.some((l) => l.includes("FAIL allow-merge-commit: false")), r.stdout);
  assert.ok(r.out.some((l) => l.includes("FAIL ruleset: none")), r.stdout);
  assert.ok(!r.stdout.includes("ok gh-auth"), "a passing check line is not part of the report");
});

test("a preflight that exits 1 without a FAIL line reports what it printed", () => {
  const f = fixture();
  f.control("preflight", { exit: 1, out: "some diagnostic that is not FAIL-prefixed", err: "gh: auth required" });
  const r = f.run();
  assert.equal(r.status, 3);
  assert.match(f.receipt().steps.preflight.output, /gh: auth required/);
  assert.match(r.stdout, /some diagnostic that is not FAIL-prefixed/);
});

test("a fast-forward that moves HEAD is ok, and the same run goes on to pin — the rules come from the installed package", () => {
  const f = fixture();
  const other = join(f.dir, "other");
  git(f.dir, "clone", "-q", f.origin, other);
  for (const n of ["a", "b"]) {
    writeFileSync(join(other, n), n);
    git(other, "add", n);
    git(other, "commit", "-q", "-m", n);
  }
  git(other, "push", "-q", "origin", "main");
  const before = git(f.repo, "rev-parse", "HEAD");
  const r = f.run();
  assert.equal(r.status, 0, r.stdout + r.err);
  assert.equal(f.receipt().steps["fast-forward"].status, "ok");
  assert.equal(f.receipt().steps["fast-forward"].output, "fast-forwarded 2 commits to origin/main");
  assert.doesNotMatch(r.stdout + r.err, /SUPERSEDED/);
  assert.notEqual(git(f.repo, "rev-parse", "HEAD"), before, "the checkout did fast-forward");
  assert.equal(f.calls("instruments").length, 1, "the pin ran in the same run, after the fast-forward");
  assert.deepEqual(statuses(f.receipt()), allOk);
});

test("ruleset: drift and unanswered are recorded and the run goes on; a workspace with no spec skips the check", () => {
  const f = fixture({ spec: true });
  f.control("ruleset", { exit: 3, err: "apply-ruleset: ruleset main does NOT match\n- required: check" });
  let r = f.run();
  assert.equal(r.status, 0, r.stdout + r.err);
  assert.equal(f.receipt().steps.ruleset.status, "drift");
  assert.match(f.receipt().steps.ruleset.output, /- required: check/);
  assert.match(r.stdout, /^phase0: ruleset: drift/m);
  assert.equal(f.receipt().steps.shortlist.status, "ok", "the run went on past the drift");

  const g = fixture({ spec: true });
  g.control("ruleset", { exit: 2, err: "apply-ruleset: no gh" });
  r = g.run();
  assert.equal(r.status, 0, r.stdout + r.err);
  assert.equal(g.receipt().steps.ruleset.status, "unanswered");

  const h = fixture();
  r = h.run();
  assert.equal(r.status, 0);
  assert.equal(h.receipt().steps.ruleset.status, "ok");
  assert.deepEqual(h.calls("ruleset"), [], "no spec checked in, nothing to run");
});

test("cockpit and reclaim are recorded and never stop the run, whatever they answer", () => {
  const f = fixture();
  f.control("reclaim-scratch", { exit: 2, err: "reclaim-scratch: refuses" });
  const r = f.run();
  assert.equal(r.status, 0, r.stdout + r.err);
  const receipt = f.receipt();
  assert.deepEqual(statuses(receipt), allOk);
  assert.match(receipt.steps.reclaim.output, /not enforced\nreclaim-scratch: refuses/, "the step's own words are kept");
  assert.equal(f.calls("reclaim-scratch").length, 2, "the sibling pass did not run after the live sweep failed");
  assert.deepEqual(f.calls("reclaim-scratch")[1].args, ["--siblings", "--root", receipt.scratch, "--apply"]);
  assert.match(receipt.steps.cockpit.output, /launched/);
});

test("reclaim: a sibling pass that fails alone is recorded beside a clean live sweep, and never stops the run", () => {
  const f = fixture();
  f.control("reclaim-scratch", { by: { "--root": { out: JSON.stringify({ failed: [] }) }, "--siblings": { exit: 2, err: "reclaim-scratch: refuses" } } });
  const r = f.run();
  assert.equal(r.status, 0, r.stdout + r.err);
  const receipt = f.receipt();
  assert.deepEqual(statuses(receipt), allOk);
  assert.deepEqual(receipt.steps.reclaim.output.split("\n"), ["scratch reclaimed", "sibling keys: reclaim-scratch.mjs exit 2, not enforced", "reclaim-scratch: refuses"]);
});

test("reclaim: lookups GitHub did not answer are counted with the first reason, and not mentioned when all were answered", () => {
  const f = fixture();
  const receiptOf = (extra) => ({ out: JSON.stringify({ applied: true, ledger: null, removed: [], kept: [], failed: [], ...extra }) });
  const kept = [{ path: "/s/old", reason: "modified within 7 days" }, { path: "/s/pr7", unanswered: true, why: "exit 1: boom" }, { path: "/s/pr8", unanswered: true, why: "later" }];
  f.control("reclaim-scratch", { by: { "--root": receiptOf({ kept, unanswered: 2 }), "--siblings": receiptOf({}) } });
  const r = f.run();
  assert.equal(r.status, 0, r.stdout + r.err);
  assert.deepEqual(f.receipt().steps.reclaim.output.split("\n"), ["scratch reclaimed", "scratch root: unanswered 2 (exit 1: boom)"]);

  const g = fixture();
  g.control("reclaim-scratch", { by: { "--root": receiptOf({ unanswered: 0 }), "--siblings": receiptOf({}) } });
  g.run();
  assert.equal(g.receipt().steps.reclaim.output, "scratch reclaimed");
});

test("reclaim: what either pass's receipt lists in failed[] at exit 0 is named, and the step stays ok", () => {
  const f = fixture();
  const receiptOf = (failed) => ({ out: JSON.stringify({ applied: true, ledger: null, removed: [], kept: [], failed }) });
  f.control("reclaim-scratch", {
    by: {
      "--root": receiptOf([{ path: "/s/pr7", error: "exit 1: rm: denied" }]),
      "--siblings": receiptOf([{ path: "/p/other-aaaaaaaa", error: "EACCES" }]),
    },
  });
  const r = f.run();
  assert.equal(r.status, 0, r.stdout + r.err);
  const receipt = f.receipt();
  assert.deepEqual(statuses(receipt), allOk);
  assert.deepEqual(receipt.steps.reclaim.output.split("\n"), [
    "scratch reclaimed",
    "scratch root: could not reclaim /s/pr7 (exit 1: rm: denied)",
    "sibling keys: could not reclaim /p/other-aaaaaaaa (EACCES)",
  ]);

  const g = fixture();
  g.control("reclaim-scratch", { by: { "--root": receiptOf([]), "--siblings": { out: "not json" } } });
  assert.equal(g.run().status, 0);
  assert.match(g.receipt().steps.reclaim.output, /^sibling keys: could not read reclaim-scratch\.mjs's receipt: /m);
});

test("reclaim: the sibling pass's output names each key it removed and each it kept with nothing modified in 7 days, with path and reason, never a key modified within 7 days, and the step stays ok", () => {
  const f = fixture();
  f.control("reclaim-scratch", {
    by: {
      "--root": { out: JSON.stringify({ applied: true, ledger: null, removed: [{ path: "/s/pr5", reason: "PR #5 is MERGED" }], kept: [{ path: "/s/pr6", reason: "PR #6 is OPEN" }], failed: [] }) },
      "--siblings": {
        out: JSON.stringify({
          applied: true, ledger: null,
          removed: [{ path: "/p/gone-aaaaaaaa", reason: "its checkout /c/gone is gone and nothing under it changed in 7 days" }],
          kept: [
            { path: "/p/old-bbbbbbbb", reason: "no checkout file: checkout-path is missing", idle: true },
            { path: "/p/busy-cccccccc", reason: "sibling key modified within 7 days", idle: false },
          ],
          failed: [{ path: "/p/other-dddddddd", error: "EACCES" }],
        }),
      },
    },
  });
  const r = f.run();
  assert.equal(r.status, 0, r.stdout + r.err);
  const receipt = f.receipt();
  assert.deepEqual(statuses(receipt), allOk);
  assert.deepEqual(receipt.steps.reclaim.output.split("\n"), [
    "scratch reclaimed",
    "sibling keys: removed /p/gone-aaaaaaaa (its checkout /c/gone is gone and nothing under it changed in 7 days)",
    "sibling keys: kept /p/old-bbbbbbbb (no checkout file: checkout-path is missing)",
    "sibling keys: could not reclaim /p/other-dddddddd (EACCES)",
  ]);
});

test("evict is recorded and never stops the run: a refusal and each tree its receipt's failed[] names are listed", () => {
  const f = fixture();
  f.control("evict", { exit: 2, err: "evict: refuses" });
  const r = f.run();
  assert.equal(r.status, 0, r.stdout + r.err);
  const receipt = f.receipt();
  assert.deepEqual(statuses(receipt), allOk);
  assert.deepEqual(receipt.steps.evict.output.split("\n"), ["evict.mjs exit 2, not enforced", "evict: refuses"]);

  const g = fixture();
  g.control("evict", { out: JSON.stringify({ applied: true, ledger: null, evicted: [], kept: [], failed: [{ path: "/r/.worktrees/7-impl-7", error: "could not remove node_modules/: exit 1" }] }) });
  assert.equal(g.run().status, 0);
  assert.deepEqual(statuses(g.receipt()), allOk);
  assert.deepEqual(g.receipt().steps.evict.output.split("\n"), [
    "idle claim trees evicted",
    "claim trees: could not evict /r/.worktrees/7-impl-7 (could not remove node_modules/: exit 1)",
  ]);
});

test("recipe: a cache that refuses is a pending NEED with exit 4, and a re-run after it is met continues from there", () => {
  const f = fixture();
  f.control("derive-testcmd", { by: { ". install --at origin/main": { exit: 1, err: "no Recipe cache" }, ". test --at origin/main": {} } });
  const r = f.run();
  assert.equal(r.status, 4, r.stdout + r.err);
  assert.equal(r.out.at(-1), "NEED derive-recipe", "the NEED lines come last");
  const receipt = f.receipt();
  assert.deepEqual(statuses(receipt), Object.fromEntries(NAMES.map((n, i) => [n, i < NAMES.indexOf("recipe") ? "ok" : "pending"])));
  assert.match(receipt.steps.recipe.output, /NEED derive-recipe/);
  assert.deepEqual(f.order().filter((n) => n === "gh" || n === "stranded" || n === "shortlist"), [], "the fold-in waits for the Recipe");

  f.control("derive-testcmd", { by: { ". install --at origin/main": { out: "npm ci" }, ". test --at origin/main": { out: "./agent-test" } } });
  const again = f.run();
  assert.equal(again.status, 0, again.stdout + again.err);
  assert.deepEqual(statuses(f.receipt()), allOk);
  assert.equal(f.calls("instruments").length, 1, "the steps done earlier in this run are not run again");
  assert.equal(f.calls("rotate").length, 1, "the rotation is never run twice in one run");
  assert.match(again.stdout, /^phase0: pin: ok \(done earlier in this run\)$/m);
  assert.deepEqual(stepLines(again.out).map((l) => l.split(": ")[1]), NAMES);
});

test("recipe: both reads exit 1 at once is one NEED, not two", () => {
  const f = fixture();
  f.control("derive-testcmd", { exit: 1, err: "refused" });
  const r = f.run();
  assert.equal(r.status, 4);
  assert.equal(r.out.filter((l) => l === "NEED derive-recipe").length, 1);
});

test("recipe: a cache whose Check step does not resolve prints the refused read and NEED derive-recipe, and the Check read is the only one named", () => {
  const f = fixture();
  f.control("derive-testcmd", { by: { ". check --at origin/main": { exit: 1, err: "no-such-checker does not resolve" } } });
  const r = f.run();
  assert.equal(r.status, 4, r.stdout + r.err);
  assert.match(r.stdout, /derive-testcmd\.sh \. check --at origin\/main refused:\n\s+no-such-checker does not resolve/);
  assert.doesNotMatch(r.stdout, /derive-testcmd\.sh \. (install|test) --at origin\/main refused/);
  assert.equal(r.out.at(-1), "NEED derive-recipe");
  assert.equal(f.receipt().steps.recipe.status, "pending");
  assert.deepEqual(f.calls("derive-testcmd").map((c) => c.args), [[".", "install", "--at", "origin/main"], [".", "check", "--at", "origin/main"], [".", "test", "--at", "origin/main"]], "all three reads run, so every refusal is named");

  f.control("derive-testcmd", { by: { ". check --at origin/main": { exit: 3, err: "derive-testcmd: no node" } } });
  const broken = f.run();
  assert.equal(broken.status, 3, broken.stdout + broken.err);
  assert.match(broken.stdout, /derive-testcmd\.sh \. check --at origin\/main exit 3 — the cache's state is unknown, and deriving would not help\n\s+derive-testcmd: no node/);
});

test("recipe: a valid cache records each read's last line, in read order", () => {
  const f = fixture();
  f.control("derive-testcmd", { by: {
    ". install --at origin/main": { out: "reading .fleet/recipe.json\nnpm ci\n" },
    ". check --at origin/main": { out: "reading .fleet/recipe.json\nnpm run lint\n" },
    ". test --at origin/main": { out: "reading .fleet/recipe.json\n./agent-test\n" },
  } });
  const r = f.run();
  assert.equal(r.status, 0, r.stdout + r.err);
  assert.equal(f.receipt().steps.recipe.output, "Recipe cache valid: npm ci ; npm run lint ; ./agent-test");
});

test("recipe: a valid cache whose onDemand reads null is pending on NEED derive-recipe-ondemand for origin/main, and a failed attempt's mark at that commit lets the run go on (#4610)", () => {
  const f = fixture();
  const sha = git(f.repo, "rev-parse", "origin/main");
  const warning = "derive-testcmd: warning: onDemand is not a list — the Recipe stays usable, and onDemand reads as null";
  f.control("derive-testcmd", { by: { ". onDemand": { out: "null\n", err: `${warning}\n` } } });
  const r = f.run();
  assert.equal(r.status, 4, r.stdout + r.err);
  assert.equal(r.out.at(-1), `NEED derive-recipe-ondemand ${sha}`, "the NEED names the commit the mark is written for");
  assert.equal(f.receipt().steps.recipe.status, "pending");
  assert.ok(f.receipt().steps.recipe.output.includes(warning), "the reader's warning is carried, so a malformed inventory is told from an absent one");
  assert.deepEqual(f.order().filter((n) => n === "gh" || n === "stranded" || n === "shortlist"), [], "the fold-in waits for the migration derivation");

  writeFileSync(join(f.repo, ".fleet", "recipe-ondemand-attempt"), `${sha}\n`);
  const again = f.run();
  assert.equal(again.status, 0, again.stdout + again.err);
  assert.deepEqual(statuses(f.receipt()), allOk);
  assert.match(f.receipt().steps.recipe.output, new RegExp(`onDemand inventory not derived: the migration derivation already failed at origin/main ${sha}`));
  assert.equal(again.out.some((l) => l.startsWith("NEED ")), false);
});

test("recipe: a mark left at another commit is no skip, and a failed onDemand read is a note on an ok step (#4610)", () => {
  const f = fixture();
  const sha = git(f.repo, "rev-parse", "origin/main");
  mkdirSync(join(f.repo, ".fleet"), { recursive: true });
  writeFileSync(join(f.repo, ".fleet", "recipe-ondemand-attempt"), `${"0".repeat(40)}\n`);
  f.control("derive-testcmd", { by: { ". onDemand": { out: "null\n" } } });
  const moved = f.run();
  assert.equal(moved.status, 4, moved.stdout + moved.err);
  assert.equal(moved.out.at(-1), `NEED derive-recipe-ondemand ${sha}`);

  const g = fixture();
  g.control("derive-testcmd", { by: { ". onDemand": { exit: 3, err: "derive-testcmd: no node" } } });
  const r = g.run();
  assert.equal(r.status, 0, r.stdout + r.err);
  assert.deepEqual(statuses(g.receipt()), allOk);
  assert.match(g.receipt().steps.recipe.output, /onDemand inventory not read: derive-testcmd\.sh \. onDemand exit 3 — it is advice, so the run goes on without it\nderive-testcmd: no node/);
});

test("recipe: an attempt mark that cannot be read is a note on an ok step, never a refusal (#4610)", () => {
  const f = fixture();
  const mark = join(f.repo, ".fleet", "recipe-ondemand-attempt");
  mkdirSync(mark, { recursive: true });
  f.control("derive-testcmd", { by: { ". onDemand": { out: "null\n" } } });
  const r = f.run();
  assert.equal(r.status, 0, r.stdout + r.err);
  assert.deepEqual(statuses(f.receipt()), allOk);
  assert.ok(f.receipt().steps.recipe.output.includes(`onDemand inventory not derived: cannot read ${mark} (EISDIR) — it is advice, so the run goes on without it`), f.receipt().steps.recipe.output);
  assert.equal(r.out.some((l) => l.startsWith("NEED ")), false);
});

// The question payload `label-map.mjs ensure` prints on exit 3 (D6's shape),
// pretty-printed here so the step's own compaction to one line is visible.
const PAYLOAD = {
  certain: { "needs-triage": "needs-triage", "ready-for-agent": "ready-for-agent" },
  uncertain: [{ role: "in-progress", suggestion: "wip", origin: "near-match", candidates: ["wip"], exists: true }],
};

test("labels: a map ensure cannot settle is a pending NEED with exit 4, its payload one line, and no pre-flight runs; answered, the re-run goes on", () => {
  const f = fixture();
  f.control("label-map", { exit: 3, out: `${JSON.stringify(PAYLOAD, null, 2)}\n` });
  const r = f.run();
  assert.equal(r.status, 4, r.stdout + r.err);
  assert.equal(r.out.at(-1), "NEED answer-label-map", "the NEED lines come last");
  assert.ok(r.out.includes(`phase0: labels: pending — ${JSON.stringify(PAYLOAD)}`), r.stdout);
  const receipt = f.receipt();
  assert.deepEqual(statuses(receipt), Object.fromEntries(NAMES.map((n, i) => [n, i < NAMES.indexOf("labels") ? "ok" : "pending"])));
  assert.equal(receipt.steps.labels.output, `${JSON.stringify(PAYLOAD)}\nNEED answer-label-map`);
  assert.deepEqual(f.calls("preflight"), [], "the pre-flight waits for the Label map");
  assert.deepEqual(f.order().filter((n) => n !== "board"), ["instruments", "main-checkout", "label-map"], "nothing after the step ran");

  f.control("label-map", { out: `${IDENTITY_MAP}\n` });
  const again = f.run();
  assert.equal(again.status, 0, again.stdout + again.err);
  assert.deepEqual(statuses(f.receipt()), allOk);
  assert.equal(f.calls("label-map").length, 2, "before the rotation a re-run runs the step again");
  assert.equal(f.calls("preflight").length, 1);
});

// The question payload `ci-workflows.mjs ensure` prints on exit 3, pretty-printed
// here so the step's own compaction to one line is visible.
const CI_PAYLOAD = {
  reason: "no-cache",
  preselected: [],
  candidates: [
    { path: ".github/workflows/test.yml", name: "Test", on: "on:\n  push:", jobs: ["unit"] },
    { path: ".github/workflows/lint.yml", name: "Lint", on: "on: pull_request", jobs: ["lint"] },
  ],
};

test("ci-workflows: a selection ensure cannot settle is a pending NEED with exit 4, its payload one line, and no pre-flight runs; answered, the re-run goes on", () => {
  const f = fixture();
  f.control("ci-workflows", { exit: 3, out: `${JSON.stringify(CI_PAYLOAD, null, 2)}\n` });
  const r = f.run();
  assert.equal(r.status, 4, r.stdout + r.err);
  assert.equal(r.out.at(-1), "NEED answer-ci-workflows", "the NEED lines come last");
  assert.ok(r.out.includes(`phase0: ci-workflows: pending — ${JSON.stringify(CI_PAYLOAD)}`), r.stdout);
  const receipt = f.receipt();
  assert.deepEqual(statuses(receipt), Object.fromEntries(NAMES.map((n, i) => [n, i < NAMES.indexOf("ci-workflows") ? "ok" : "pending"])));
  assert.equal(receipt.steps["ci-workflows"].output, `${JSON.stringify(CI_PAYLOAD)}\nNEED answer-ci-workflows`);
  assert.deepEqual(f.calls("preflight"), [], "the pre-flight waits for the CI selector");
  assert.deepEqual(f.order().filter((n) => n !== "board"), ["instruments", "main-checkout", "label-map", "ci-workflows"], "nothing after the step ran");

  f.control("ci-workflows", { out: `${SELECTION}\n` });
  const again = f.run();
  assert.equal(again.status, 0, again.stdout + again.err);
  assert.deepEqual(statuses(f.receipt()), allOk);
  assert.equal(f.calls("ci-workflows").length, 2, "before the rotation a re-run runs the step again");
  assert.equal(f.calls("preflight").length, 1);
});

test("ci-workflows: a resumed run whose step is ok does not run ensure again, and a run starting in a subdirectory runs it at the checkout's top", () => {
  const f = fixture();
  f.control("derive-testcmd", { by: { ". install --at origin/main": { exit: 1, err: "no Recipe cache" }, ". test --at origin/main": {} } });
  assert.equal(f.run().status, 4);
  assert.equal(f.receipt().steps["ci-workflows"].status, "ok");
  f.control("derive-testcmd", { by: { ". install --at origin/main": { out: "npm ci" }, ". test --at origin/main": { out: "./agent-test" } } });
  const again = f.run();
  assert.equal(again.status, 0, again.stdout + again.err);
  assert.equal(f.calls("ci-workflows").length, 1, "ensure ran once in this run");
  assert.match(again.stdout, /^phase0: ci-workflows: ok \(done earlier in this run\)$/m);
  const g = fixture();
  const sub = join(g.repo, "sub");
  mkdirSync(sub);
  assert.equal(g.run(null, { cwd: sub }).status, 0);
  assert.equal(g.calls("ci-workflows")[0].cwd, g.repo, "ensure runs in the main checkout");
});

test("labels: a resumed run whose labels step is ok does not run ensure again", () => {
  const f = fixture();
  f.control("derive-testcmd", { by: { ". install --at origin/main": { exit: 1, err: "no Recipe cache" }, ". test --at origin/main": {} } });
  assert.equal(f.run().status, 4);
  assert.equal(f.receipt().steps.labels.status, "ok");
  f.control("derive-testcmd", { by: { ". install --at origin/main": { out: "npm ci" }, ". test --at origin/main": { out: "./agent-test" } } });
  const again = f.run();
  assert.equal(again.status, 0, again.stdout + again.err);
  assert.equal(f.calls("label-map").length, 1, "ensure ran once in this run");
  assert.match(again.stdout, /^phase0: labels: ok \(done earlier in this run\)$/m);
});

test("labels: started from a subdirectory of the main checkout, ensure runs at its top, not where phase 0 started", () => {
  const f = fixture();
  const sub = join(f.repo, "sub");
  mkdirSync(sub);
  const r = f.run(null, { cwd: sub });
  assert.equal(r.status, 0, r.stdout + r.err);
  assert.equal(f.calls("label-map")[0].cwd, f.repo, "ensure runs in the main checkout");
});

test("stranded: a resume entry is a pending NEED with exit 4, a report entry is printed, and a re-run once the row is written continues", () => {
  const f = fixture();
  f.control("stranded", {
    out: JSON.stringify({
      prior: "dead",
      claims: [
        { n: 21, t: "twenty-one", action: "resume", worktree: "/w/21-impl-21", branch: "implementer/21-impl-21", why: "its worktree is in this checkout" },
        { n: 22, t: "twenty-two", action: "report", worktree: null, branch: null, why: "no worktree for it in this checkout" },
      ],
      carried: [],
    }),
  });
  const r = f.run();
  assert.equal(r.status, 4, r.stdout + r.err);
  assert.equal(r.out.at(-1), "NEED resume #21 /w/21-impl-21 implementer/21-impl-21");
  assert.ok(r.out.some((l) => l.includes("report #22 — no worktree for it in this checkout")), r.stdout);
  const receipt = f.receipt();
  assert.equal(receipt.steps.stranded.status, "pending");
  assert.equal(receipt.steps.shortlist.status, "pending");
  assert.equal(f.calls("shortlist").length, 0, "the shortlist waits for the stranded claims");

  f.ledgerRow(21, "impl-21-b");
  const again = f.run();
  assert.equal(again.status, 0, again.stdout + again.err);
  assert.deepEqual(statuses(f.receipt()), allOk);
  assert.equal(f.calls("shortlist").length, 1);
  assert.equal(f.calls("rotate").length, 1);
  assert.ok(again.out.some((l) => l.includes("report #22")), "the report entry is printed again");
  assert.ok(!again.out.some((l) => l.startsWith("NEED")), again.stdout);
});

test("stranded: an unlabelled claim's report prints as `report #<n> — <why>` whatever the ledger holds, and the step stays ok", () => {
  const why = "1 commit(s) ahead of origin/main; 1 commit(s) unique to implementer/12-impl-12 (git cherry) — push the branch and open a PR, or release the claim by hand";
  const f = fixture();
  f.ledgerRow(12, "impl-12");
  f.control("stranded", {
    out: JSON.stringify({
      prior: "ancestor",
      claims: [{ n: 12, t: "twelve", action: "report", worktree: "/w/12-impl-12", branch: "implementer/12-impl-12", why }],
      carried: [],
    }),
  });
  const r = f.run();
  assert.equal(r.status, 0, r.stdout + r.err);
  assert.ok(r.out.some((l) => l.trim() === `report #12 — ${why}`), r.stdout);
  assert.ok(!r.out.some((l) => l.startsWith("NEED")), r.stdout);
  const receipt = f.receipt();
  assert.equal(receipt.steps.stranded.status, "ok");
  assert.equal(f.calls("shortlist").length, 1, "phase 0 does not wait on a report");
});

test("stranded: the live tokens a rotation carried are listed and are no NEED", () => {
  const f = fixture();
  f.control("stranded", {
    out: JSON.stringify({ prior: "ancestor", claims: [], carried: [{ name: "impl-7", token: "impl-7", row: "#7" }, { name: "review-pr-9", token: "review=member:review-pr-9", row: null }] }),
  });
  const r = f.run();
  assert.equal(r.status, 0, r.stdout + r.err);
  assert.ok(r.out.some((l) => l.includes("carried impl-7 impl-7 (row #7)")), r.stdout);
  assert.ok(r.out.some((l) => l.includes("carried review-pr-9 review=member:review-pr-9 (row none)")), r.stdout);
});

// One `gh pr list --json number,closingIssuesReferences,url,author,isDraft`
// row in gh's own shape: each of `closes` an issue number in the PR's own
// repository, or a reference object as it stands — `ref(n, "other/repo")` for
// another repository's issue. Authored by the run's login, not a draft, unless
// `over` says otherwise.
const listed = (number, closes, over = {}) => ({
  number, closingIssuesReferences: closes.map((r) => (typeof r === "number" ? ref(r) : r)), url: prUrl(number),
  author: { login: RUN_LOGIN }, isDraft: false, ...over,
});

test("fold-in: an Owned PR a carried row does not name gets a row, closing an issue or not; a carried PR is skipped; no NEED is printed", () => {
  const f = fixture();
  f.ledgerRow(12, "PR#12 · inherited, held by hand");
  f.ledgerRow(7, "impl-7=PR#13 → PR#13");
  writeFileSync(join(f.stubs, "gh.json"), JSON.stringify([
    listed(10, [3]),
    listed(11, []),
    listed(12, [4]),
    listed(13, [5]),
    listed(14, []),
  ]));
  const r = f.run();
  assert.equal(r.status, 0, r.stdout + r.err);
  const rows = f.ledgerRows();
  assert.deepEqual(rows.sort(), [
    "#10 PR#10 · inherited (closes #3)", "#11 PR#11 · inherited (closes no issue)", "#12 PR#12 · inherited, held by hand",
    "#14 PR#14 · inherited (closes no issue)", "#7 impl-7=PR#13 → PR#13",
  ].sort(), "a row for every owned PR no carried row names, none rewritten for a PR a carried row names");
  assert.deepEqual(r.out.filter((l) => l.startsWith("NEED")), [], "no NEED line is printed at all");
  assert.ok(r.out.some((l) => l.includes("3 PR(s) queued, 2 already on a carried row")), r.stdout);
  assert.ok(r.out.some((l) => l.includes("queued PR#11 for review (closes no issue)")), r.stdout);
  assert.equal(f.receipt().steps["fold-in"].status, "ok");
  assert.match(readFileSync(join(f.stubs, "gh.calls"), "utf8"), /^pr list --state open --json number,closingIssuesReferences,url,author,isDraft --limit \d+ GH_REPO=\[\] GIT_DIR=\[\]\napi user -q \.login GH_REPO=\[\] GIT_DIR=\[\]\n/);

  // A re-run in the same run does not queue anything twice.
  const again = f.run();
  assert.equal(again.status, 0);
  assert.equal(f.ledgerRows().length, 5);
});

test("fold-in: of five open PRs only the two the run's login owns and did not draft get a row, and the other three get no row and no line", () => {
  const f = fixture();
  writeFileSync(join(f.stubs, "gh.json"), JSON.stringify([
    listed(20, [3]),
    listed(21, []),
    listed(22, [4], { author: { login: "someone-else" } }),
    listed(23, [], { author: { login: "app/renovate", is_bot: true } }),
    listed(24, [5], { isDraft: true }),
  ]));
  const r = f.run();
  assert.equal(r.status, 0, r.stdout + r.err);
  assert.deepEqual(f.ledgerRows().sort(), ["#20 PR#20 · inherited (closes #3)", "#21 PR#21 · inherited (closes no issue)"]);
  assert.deepEqual(r.out.filter((l) => l.startsWith("NEED")), []);
  assert.equal(f.receipt().steps["fold-in"].status, "ok");
  const foldIn = r.out.filter((l) => /PR#(22|23|24)\b/.test(l));
  assert.deepEqual(foldIn, [], "a PR that is not owned is named nowhere in the step's output");
  assert.doesNotMatch(f.receipt().steps["fold-in"].output, /PR#(22|23|24)\b/);
});

test("fold-in: a login read that fails, or answers nothing, fails the step and writes no row — it is never read as owning nothing", () => {
  for (const [how, set] of [
    ["fails", (f) => writeFileSync(join(f.stubs, "gh.login.fail"), "")],
    ["prints no login", (f) => writeFileSync(join(f.stubs, "gh.login"), "\n")],
    ["has no host to ask", (f) => writeFileSync(join(f.stubs, "gh.host.fail"), "")],
  ]) {
    const f = fixture();
    writeFileSync(join(f.stubs, "gh.json"), JSON.stringify([listed(10, [3]), listed(11, [])]));
    set(f);
    const r = f.run();
    assert.equal(r.status, 3, `${how}: ${r.stdout}${r.err}`);
    assert.equal(f.receipt().steps["fold-in"].status, "failed", how);
    assert.match(r.stdout, /fold-in: failed — gh api user -q \.login /, how);
    assert.equal(existsSync(join(f.stubs, "gh.hosts")), how !== "has no host to ask", `${how}: whether gh api was called`);
    assert.deepEqual(f.ledgerRows(), [], `${how}: no row is written`);
    assert.equal(f.calls("shortlist").length, 0, how);
  }
});

test("fold-in: a PR row with no author key or no draft flag fails the step before any row is written; a null author is a PR not owned", () => {
  for (const [row, why] of [
    [{ ...listed(11, [3]), author: undefined }, /PR #11 without an author and a draft flag/],
    [{ ...listed(11, [3]), isDraft: undefined }, /PR #11 without an author and a draft flag/],
  ]) {
    const f = fixture();
    writeFileSync(join(f.stubs, "gh.json"), JSON.stringify([listed(10, [2]), row]));
    const r = f.run();
    assert.equal(r.status, 3, r.stdout + r.err);
    assert.match(r.stdout, why);
    assert.deepEqual(f.ledgerRows(), [], "no row is written");
  }
  const g = fixture();
  writeFileSync(join(g.stubs, "gh.json"), JSON.stringify([listed(10, [2]), { ...listed(11, [3]), author: null }]));
  const ok = g.run();
  assert.equal(ok.status, 0, ok.stdout + ok.err);
  assert.deepEqual(g.ledgerRows(), ["#10 PR#10 · inherited (closes #2)"]);
});

// Another repository's reference closes none of this repository's issues,
// whatever its number.
test("fold-in: a PR whose only closing reference is another repository's closes no issue, and a mixed one's row names only its own", () => {
  const f = fixture();
  writeFileSync(join(f.stubs, "gh.json"), JSON.stringify([
    listed(10, [ref(3, "other-org/other-repo")]),
    listed(11, [ref(4, "other-org/other-repo"), 5]),
  ]));
  const r = f.run();
  assert.equal(r.status, 0, r.stdout + r.err);
  assert.deepEqual(f.ledgerRows().sort(), ["#10 PR#10 · inherited (closes no issue)", "#11 PR#11 · inherited (closes #5)"]);
  assert.deepEqual(r.out.filter((l) => l.startsWith("NEED")), []);
  assert.ok(r.out.some((l) => l.includes("queued PR#11 for review (closes #5)")), r.stdout);
});

test("fold-in: a closing reference that cannot be read, or a PR url not its own, fails the step before any row is written; a PR that is not owned is not read", () => {
  const { url: _url, repository: _repository, ...unplaced } = ref(3);
  const { number: _number, ...unnumbered } = ref(3);
  for (const [row, why] of [
    [listed(11, [unplaced]), /PR #11 with a reference to #3 with neither a url nor a repository/],
    [listed(11, [unnumbered]), /PR #11 with a reference with no issue number/],
    [{ ...listed(11, [3]), url: prUrl(12) }, /PR #11 with url \S+\/pull\/12, not PR #11's/],
  ]) {
    const f = fixture();
    // An earlier, readable PR: its row is not written either.
    writeFileSync(join(f.stubs, "gh.json"), JSON.stringify([listed(10, [2]), row]));
    const r = f.run();
    assert.equal(r.status, 3, r.stdout + r.err);
    assert.equal(f.receipt().steps["fold-in"].status, "failed");
    assert.match(r.stdout, why);
    assert.deepEqual(f.ledgerRows(), [], "no row is written");
    assert.equal(f.calls("shortlist").length, 0);

    // The same unreadable reference on a stranger's PR is no concern of the fleet's.
    const g = fixture();
    writeFileSync(join(g.stubs, "gh.json"), JSON.stringify([listed(10, [2]), { ...row, author: { login: "someone-else" } }]));
    const ok = g.run();
    assert.equal(ok.status, 0, ok.stdout + ok.err);
    assert.deepEqual(g.ledgerRows(), ["#10 PR#10 · inherited (closes #2)"]);
  }
});

test("fold-in: a ledger that cannot be read fails the step rather than queueing over a carried row", () => {
  const f = fixture();
  // A ledger path that is not a file: `ledger.mjs read` cannot answer for it.
  mkdirSync(join(f.repo, ".fleet", "ledger.md"), { recursive: true });
  writeFileSync(join(f.stubs, "gh.json"), JSON.stringify([listed(10, [3])]));
  const r = f.run();
  assert.equal(r.status, 3, r.stdout + r.err);
  assert.equal(f.receipt().steps["fold-in"].status, "failed");
  assert.equal(f.calls("shortlist").length, 0);
});

// ── a restarted controller ────────────────────────────────────────────────────

// A pid no process holds: the controller as it was before omp was restarted.
const GONE = 2_000_000_003;
const BEFORE_RESTART = { pid: GONE, lstart: "the-omp-before-the-restart" };
const beatFileOf = (f) => join(f.fleet, "heartbeat.json");
const recordOf = (f) => JSON.parse(readFileSync(beatFileOf(f), "utf8")).controller;
const setController = (f, controller) => {
  const state = JSON.parse(readFileSync(beatFileOf(f), "utf8"));
  writeFileSync(beatFileOf(f), JSON.stringify({ ...state, controller: { ...state.controller, ...controller } }));
};
// The workspace as a restart leaves it: the record, and the receipt's
// handover, name a process that is gone.
const restartController = (f, was = BEFORE_RESTART) => {
  setController(f, { ...was, prior: "ancestor" });
  f.setReceipt({ ...f.receipt(), handover: was });
};
// A receipt as phase 0 wrote it before it recorded a handover.
const dropHandover = (f) => {
  const { handover, ...receipt } = f.receipt();
  f.setReceipt(receipt);
};
// The env that fails phase 0's `nth` write of its receipt on a full disk.
const receiptWriteFails = (f, nth) => {
  const fault = join(f.dir, `enospc-${nth}.mjs`);
  writeFileSync(fault, `import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
if (process.argv[1]?.endsWith("phase0.mjs")) {
  const write = fs.writeFileSync;
  let n = 0;
  fs.writeFileSync = (path, ...rest) => {
    if (/phase0\\.json\\.\\d+\\.tmp$/.test(String(path)) && ++n === ${nth}) throw Object.assign(new Error("ENOSPC: injected"), { code: "ENOSPC" });
    return write(path, ...rest);
  };
  syncBuiltinESMExports();
}
`);
  return { NODE_OPTIONS: `--import ${LISTED} --import ${fault}` };
};
// The detached cockpit logs its call whenever it starts.
const boardCalls = (f, atLeast) => {
  for (let i = 0; i < 40 && f.calls("board").length < atLeast; i++) wait(100);
  return f.calls("board").length;
};
const needs = (r) => r.out.filter((l) => /^NEED (rearm-watchers|census)\b/.test(l));
const callsOf = (f, names) => Object.fromEntries(names.map((n) => [n, f.calls(n).length]));
const tickHolds = (f) => {
  const controller = recordOf(f);
  const verdict = judgeController(controller, processSource({ FLEET_PROC_TABLE: f.procTable }), []);
  return phase0Gate(readReceipt(f.receiptPath), { path: f.receiptPath, controllerAt: controller.at, controller: verdict }).held;
};

test("restart: a finished run resumes under the new controller — cockpit again, no rotate, no pin, the run's state kept", () => {
  for (const [label, args, legacy] of [["merge", [], false], ["no-merge, a receipt with no handover", ["--no-merge"], true]]) {
    const f = fixture();
    const spend = join(f.dir, "spend");
    const argv = ["--session", f.session, "--in-flight", "2", "--spend-dir", spend, ...args];
    assert.equal(f.run(argv).status, 0, label);
    assert.deepEqual(f.receipt().handover, { pid: OMP, lstart: "omp-start" }, `${label}: the rotation hands the run to the omp it recorded`);
    f.ledgerRow(5, "impl-5");
    for (const cmd of [["drain", "budget"], ["filed", "40", "a subject"], ["ruled", "41", "merge as is"]]) {
      const r = spawnSync(process.execPath, [join(SCRIPTS, "ledger.mjs"), ...cmd], { cwd: f.repo, encoding: "utf8", env: GIT_ENV });
      assert.equal(r.status, 0, r.stderr);
    }
    const ledger = readFileSync(join(f.fleet, "ledger.md"), "utf8");
    boardCalls(f, 1);
    restartController(f);
    if (legacy) dropHandover(f);
    assert.equal(tickHolds(f), true, `${label}: the fixture's dead controller holds the tick`);
    const before = callsOf(f, ["rotate", "instruments"]);

    const r = f.run(["--session", f.session]);
    assert.equal(r.status, 0, `${label}: ${r.stdout}${r.err}`);
    assert.deepEqual(callsOf(f, ["rotate", "instruments"]), before, `${label}: neither rotate nor pin runs again`);
    assert.equal(boardCalls(f, 2), 2, `${label}: the cockpit is launched again`);
    assert.deepEqual(f.calls("board")[1].args, ["serve", "--open", "--spend-dir", spend], `${label}: on the run's --spend-dir`);
    assert.equal(f.receipt().inFlight, 2, `${label}: the In-flight bound is the run's`);
    assert.equal(tickHolds(f), false, label);
    assert.deepEqual(recordOf(f), { pid: OMP, lstart: "omp-start", prior: "ancestor", at: RUN_AT }, label);
    assert.equal(readFileSync(join(f.fleet, "ledger.md"), "utf8"), ledger, `${label}: rows, drain, filed and ruled are untouched`);
    assert.equal(f.receipt().merge, args.length === 0, label);
    const [watchers, census] = needs(r);
    assert.equal(needs(r).length, 2, `${label}: ${r.stdout}`);
    assert.match(watchers, /^NEED rearm-watchers .*CI watcher/, label);
    assert.equal(/ready-to-merge/.test(watchers), args.length === 0, `${label}: ${watchers}`);
    assert.match(census, /^NEED census .*Member unaccounted/, label);

    // The launch is detached, so its call log says nothing yet about a third
    // one; the step's own record changes with every launch.
    const launched = f.receipt().steps.cockpit;
    const next = f.run(["--session", f.session]);
    assert.equal(next.status, 0, next.err);
    assert.deepEqual(needs(next), [], `${label}: gone once a call has exited 0`);
    assert.deepEqual(f.receipt().steps.cockpit, launched, `${label}: and the cockpit is not launched a third time`);
  }
});

test("restart: a resume that names an In-flight bound or a --spend-dir runs with it, and the receipt records it", () => {
  const f = fixture();
  assert.equal(f.run(["--session", f.session, "--in-flight", "2", "--spend-dir", join(f.dir, "spend")]).status, 0);
  assert.equal(f.run(["--session", f.session, "--in-flight", "3", "--spend-dir", join(f.dir, "other")]).status, 0);
  assert.equal(f.receipt().inFlight, 3);
  assert.equal(f.receipt().spendDir, join(f.dir, "other"));
});

test("restart: a new process on the old pid, or another pid with the old start time, is a restart too", () => {
  for (const was of [{ pid: OMP, lstart: "an-earlier-process" }, { pid: GONE, lstart: "omp-start" }]) {
    const f = fixture();
    assert.equal(f.run().status, 0);
    restartController(f, was);
    const r = f.run();
    assert.equal(r.status, 0, r.stdout + r.err);
    assert.equal(needs(r).length, 2, `${JSON.stringify(was)}: ${r.stdout}`);
    assert.deepEqual(f.receipt().handover, { pid: OMP, lstart: "omp-start" });
  }
});

test("restart: a receipt write that fails loses neither the NEED lines nor the cockpit launch", () => {
  // Without a handover, the first write is the one that records it.
  for (const [label, legacy, nth, adopted] of [
    ["the first step's write", false, 1, true],
    ["the first step's write, a receipt with no handover", true, 2, true],
    ["the write that records the handover", true, 1, false],
  ]) {
    const f = fixture();
    assert.equal(f.run().status, 0, label);
    boardCalls(f, 1);
    restartController(f);
    if (legacy) dropHandover(f);
    const receipt = readFileSync(f.receiptPath, "utf8");

    const r = f.run(null, { env: receiptWriteFails(f, nth) });
    assert.equal(r.status, 3, `${label}: ${r.stdout}${r.err}`);
    assert.match(r.err, /cannot write .*phase0\.json: ENOSPC: injected/, label);
    assert.equal(recordOf(f).pid, adopted ? OMP : GONE, `${label}: the record`);
    assert.equal(needs(r).length, adopted ? 2 : 0, `${label}: ${r.stdout}`);
    if (!adopted) assert.equal(readFileSync(f.receiptPath, "utf8"), receipt, label);

    const next = f.run();
    assert.equal(next.status, 0, `${label}: ${next.stdout}${next.err}`);
    assert.equal(needs(next).length, 2, `${label}: ${next.stdout}`);
    assert.equal(boardCalls(f, 2), 2, `${label}: the cockpit is launched again`);
  }
});

test("restart: both NEED lines repeat across a failed call, print on the one that exits 0, and are gone on the next", () => {
  const f = fixture();
  assert.equal(f.run().status, 0);
  boardCalls(f, 1);
  restartController(f);
  f.recursionDepth(0);
  const failed = f.run();
  assert.equal(failed.status, 3, failed.stdout);
  assert.equal(needs(failed).length, 2, failed.stdout);
  assert.equal(boardCalls(f, 1), 1, "the failed step stopped the run before the cockpit");
  assert.equal(recordOf(f).pid, OMP, "the adoption happened before the step that failed");

  f.recursionDepth(2);
  const ok = f.run();
  assert.equal(ok.status, 0, ok.stdout + ok.err);
  assert.equal(needs(ok).length, 2, ok.stdout);
  assert.equal(boardCalls(f, 2), 2, "the cockpit launch was not lost with the failed call");
  assert.deepEqual(needs(f.run()), []);
});

test("restart: a run with no restart never prints the NEED lines, a failed step included", () => {
  const f = fixture();
  f.control("stranded", { exit: 1, err: "no gh" });
  const first = f.run();
  assert.equal(first.status, 3, first.stdout);
  f.control("stranded", { out: JSON.stringify({ prior: "dead", claims: [], carried: [] }) });
  const second = f.run();
  assert.equal(second.status, 0, second.stdout + second.err);
  assert.deepEqual([...needs(first), ...needs(second), ...needs(f.run())], []);
});

test("restart: after rotate and before the last step, the run resumes at the step that stopped with prior as it was", () => {
  const f = fixture();
  f.control("stranded", { exit: 1, err: "no gh" });
  assert.equal(f.run().status, 3);
  restartController(f);
  f.control("stranded", { out: JSON.stringify({ prior: "ancestor", claims: [], carried: [] }) });
  const before = callsOf(f, ["rotate", "instruments", "derive-testcmd", "stranded", "shortlist"]);
  const r = f.run();
  assert.equal(r.status, 0, r.stdout + r.err);
  assert.deepEqual(callsOf(f, ["rotate", "instruments", "derive-testcmd", "stranded", "shortlist"]), {
    ...before, stranded: before.stranded + 1, shortlist: before.shortlist + 1,
  });
  assert.equal(recordOf(f).prior, "ancestor", "stranded reads prior, so it offers nothing it did not before");
  assert.equal(recordOf(f).at, RUN_AT);
});

test("restart: a recorded controller alive in another process is refused on resume, and nothing is written", (t) => {
  const child = spawn("sleep", ["300"], { stdio: "ignore" });
  t.after(() => child.kill("SIGKILL"));
  for (const legacy of [false, true]) {
    const f = fixture();
    assert.equal(f.run().status, 0);
    if (legacy) dropHandover(f);
    writeFileSync(f.procTable, JSON.stringify({ ...REAL_TABLE, [child.pid]: { ppid: 1, argv: ["bun", "/x/omp"], lstart: "other-start" } }));
    setController(f, { pid: child.pid, lstart: "other-start" });
    const receipt = readFileSync(f.receiptPath, "utf8");
    const record = readFileSync(beatFileOf(f), "utf8");
    const files = readdirSync(f.fleet);
    const order = f.order();
    const r = f.run(["--session", f.session, "--baseline-cell", "task-low"]);
    assert.equal(r.status, 3, r.stdout + r.err);
    assert.match(r.err, new RegExp(`controller pid ${child.pid}\\b.*alive`));
    assert.equal(readFileSync(f.receiptPath, "utf8"), receipt);
    assert.equal(readFileSync(beatFileOf(f), "utf8"), record);
    assert.deepEqual(readdirSync(f.fleet), files, "no file is left behind");
    assert.equal(savedCell(f), null, "not even the named Baseline Cell is saved");
    assert.deepEqual(f.order(), order, "no step ran");
  }
});

test("restart: a dead recorded controller with another session's receipt rotates as a new run", () => {
  const f = fixture();
  assert.equal(f.run().status, 0);
  restartController(f);
  f.setReceipt({ ...f.receipt(), session: join(f.dir, "another-session") });
  const rotations = f.calls("rotate").length;
  const r = f.run();
  assert.equal(r.status, 0, r.stdout + r.err);
  assert.equal(f.calls("rotate").length, rotations + 1);
  assert.deepEqual(needs(r), []);
});

// ── the resume rule ───────────────────────────────────────────────────────────

const stale = (f, extra) => ({
  run: RUN_AT, session: f.session, scratch: "/old/scratch",
  steps: Object.fromEntries(NAMES.map((n) => [n, { status: "ok", at: "2026-01-01T00:00:00.000Z", output: "from the previous run" }])),
  ...extra,
});

test("a receipt with a stale run is ignored: every step re-runs and the old receipt is moved aside", () => {
  const f = fixture();
  f.setRecord(RUN_AT);
  f.setReceipt(stale(f, { run: RUN_AT - 5 }));
  const r = f.run();
  assert.equal(r.status, 0, r.stdout + r.err);
  for (const [, names] of STEPS) for (const n of names.filter((x) => x !== "board" && x !== "ruleset")) assert.ok(f.order().includes(n), `${n} ran`);
  assert.equal(f.calls("instruments").length, 1);
  const receipt = f.receipt();
  assert.equal(receipt.run, RUN_AT);
  assert.ok(Object.values(receipt.steps).every((s) => s.output !== "from the previous run"));
  const aside = f.asides();
  assert.equal(aside.length, 1, aside.join());
  assert.match(aside[0], /^phase0\.\d{4}-\d\d-\d\dT\d{6}Z\.json$/, "named under the ledger archive's own stamp format");
  assert.equal(JSON.parse(readFileSync(join(f.repo, ".fleet", aside[0]), "utf8")).run, RUN_AT - 5);
});

test("a receipt whose run matches the record but whose session differs is a previous run's: rotate runs again", () => {
  const f = fixture();
  f.setRecord(RUN_AT);
  f.setReceipt(stale(f, { session: join(f.dir, "another-session") }));
  const r = f.run();
  assert.equal(r.status, 0, r.stdout + r.err);
  assert.equal(f.calls("rotate").length, 1, "the previous run's receipt did not skip rotate");
  assert.equal(f.calls("instruments").length, 1);
  assert.equal(f.asides().length, 1);
  assert.equal(f.receipt().session, f.session);
});

test("a receipt whose run and session both match resumes: its ok steps are skipped, the rest re-run", () => {
  const f = fixture();
  f.setRecord(RUN_AT);
  const receipt = stale(f);
  receipt.steps.recipe = { status: "pending", at: "2026-01-01T00:00:00.000Z", output: "NEED derive-recipe" };
  receipt.steps["fold-in"] = { status: "pending", at: "2026-01-01T00:00:00.000Z", output: "not run" };
  receipt.steps.stranded = { status: "failed", at: "2026-01-01T00:00:00.000Z", output: "old refusal" };
  receipt.steps.shortlist = { status: "pending", at: "2026-01-01T00:00:00.000Z", output: "not run" };
  f.setReceipt(receipt);
  const r = f.run();
  assert.equal(r.status, 0, r.stdout + r.err);
  assert.deepEqual(f.order().filter((n) => n !== "board"), ["derive-testcmd", "derive-testcmd", "derive-testcmd", "derive-testcmd", "gh", "stranded", "shortlist"]);
  assert.deepEqual(statuses(f.receipt()), allOk);
  assert.equal(f.asides().length, 0, "a receipt that resumes is not moved aside");
  assert.equal(f.receipt().steps.pin.output, "from the previous run", "a skipped step keeps what it recorded");
});

const OBJECTIVE_NOTICE = "the Objective is retired; every run minimises Spend per merged PR";
const noticesIn = (r) => r.err.split("\n").filter((l) => l.includes(OBJECTIVE_NOTICE)).length;

test("--objective is accepted and ignored: one notice on stderr, and the receipt records no objective", () => {
  for (const word of ["speed", "cost", "fast"]) {
    const f = fixture();
    const r = f.run(["--session", f.session, "--objective", word]);
    assert.equal(r.status, 0, `${word}: ${r.stdout}${r.err}`);
    assert.equal(noticesIn(r), 1, `${word}: ${r.err}`);
    assert.equal("objective" in f.receipt(), false, word);
  }
  const g = fixture();
  const r = g.run();
  assert.equal(r.status, 0, r.stdout + r.err);
  assert.equal(noticesIn(r), 0, "no --objective, no notice");
  assert.equal("objective" in g.receipt(), false);
});

test("a resume reads a receipt that records any objective, whatever --objective is given, and the receipt it writes records none", () => {
  for (const objective of ["speed", "cost", "Speed", "fast", 7, null]) {
    for (const args of [[], ["--objective", "speed"], ["--objective", "cost"]]) {
      const f = fixture();
      f.setRecord(RUN_AT);
      f.setReceipt(stale(f, { objective }));
      const r = f.run(["--session", f.session, ...args]);
      const label = `${JSON.stringify(objective)} ${args.join(" ")}`;
      assert.equal(r.status, 0, `${label}: ${r.stdout}${r.err}`);
      assert.equal(f.calls("rotate").length, 0, `${label}: it resumed`);
      assert.equal(noticesIn(r), args.length === 0 ? 0 : 1, label);
      assert.equal("objective" in f.receipt(), false, `${label}: the receipt records no objective`);
    }
  }
  // A receipt that records none resumes as it always did.
  const none = fixture();
  none.setRecord(RUN_AT);
  none.setReceipt(stale(none, {}));
  assert.equal(none.run(["--session", none.session]).status, 0);
  assert.equal(none.calls("rotate").length, 0);
});

// ── the Baseline Cell ─────────────────────────────────────────────────────────

const SAVED = (f) => join(f.repo, ".fleet", "baseline-cell.json");
const savedCell = (f) => (existsSync(SAVED(f)) ? JSON.parse(readFileSync(SAVED(f), "utf8")).cell : null);
// A run of its own: the receipt there is a previous run's, so the run starts over and reads the saved value.
// Each call runs at a second of its own, so the receipt it files lands under an archive stamp no earlier call used.
const ROTATION_EPOCH = Date.parse("2026-03-04T05:06:07Z");
const nextRun = (f, args = []) => {
  f.setRecord(RUN_AT);
  f.setReceipt(stale(f, { run: RUN_AT - 5 }));
  f.rotations = (f.rotations ?? 0) + 1;
  return f.run(["--session", f.session, ...args], { at: ROTATION_EPOCH + f.rotations * 1000 });
};
// The install every Cell runs at, but for the levels `role`'s model runs.
const installRunning = (f, role, levels) => {
  const levelsOf = { slow: ["low", "medium", "high", "xhigh", "max"], task: ["low", "medium", "high", "xhigh", "max"], smol: ["minimal", "low", "medium", "high", "xhigh"] };
  const models = { slow: "anthropic/claude-opus-5-5", task: "anthropic/claude-sonnet-5-5", smol: "anthropic/claude-haiku-4-5" };
  f.control("omp.modelRoles", { value: Object.fromEntries(Object.entries(models).map(([r, m]) => [r, `${m}:high`])) });
  f.control("omp.models", { models: Object.entries(models).map(([r, selector]) => ({ selector, thinking: r === role ? levels : levelsOf[r] })) });
};

test("the Baseline Cell: --baseline-cell is saved, recorded in the receipt and printed with where it came from; a later run with no argument uses it", () => {
  const f = fixture();
  const r = f.run(["--session", f.session, "--baseline-cell", "task-medium"]);
  assert.equal(r.status, 0, r.stdout + r.err);
  assert.equal(f.receipt().baselineCell, "task-medium");
  assert.equal(savedCell(f), "task-medium");
  assert.ok(r.out.includes("baseline cell task-medium (from --baseline-cell)"), r.stdout);
  const later = nextRun(f);
  assert.equal(later.status, 0, later.stdout + later.err);
  assert.equal(f.receipt().baselineCell, "task-medium");
  assert.ok(later.out.includes("baseline cell task-medium (from the saved value)"), later.stdout);
  assert.equal(later.out.some((l) => l.startsWith("notice: ")), false, "no notice when nothing is amiss");
});

// What `omp config get modelRoles --json` answers: the `task` role as given, and no other role.
const taskRole = (f, task) => f.control("omp.modelRoles", { value: task === undefined ? {} : { task } });
const noticesOf = (r) => r.out.filter((l) => l.startsWith("notice: "));

test("the Baseline Cell: with none saved and none named it is task at the level the task role carries, and is not saved", () => {
  for (const [role, cell] of [["anthropic/claude-sonnet-5-5:high", "task-high"], ["anthropic/claude-sonnet-5-5:medium", "task-medium"], ["anthropic/claude-sonnet-5-5:max", "task-max"]]) {
    const f = fixture();
    taskRole(f, role);
    const r = f.run();
    assert.equal(r.status, 0, r.stdout + r.err);
    assert.equal(f.receipt().baselineCell, cell, role);
    assert.equal(savedCell(f), null, "the derived Cell is not saved");
    assert.ok(r.out.includes(`baseline cell ${cell} (from the task role)`), r.stdout);
    assert.deepEqual(noticesOf(r), [], "a role that forms a Cell says nothing");
  }
});

test("the Baseline Cell: an omp abbreviation of the task role's level is the full level it runs at", () => {
  for (const [suffix, cell] of [["med", "task-medium"], ["xhi", "task-xhigh"], ["hi", "task-high"], ["lo", "task-low"], ["ma", "task-max"]]) {
    const f = fixture();
    taskRole(f, `anthropic/claude-sonnet-5-5:${suffix}`);
    const r = f.run();
    assert.equal(r.status, 0, r.stdout + r.err);
    assert.equal(f.receipt().baselineCell, cell, suffix);
    assert.ok(r.out.includes(`baseline cell ${cell} (from the task role)`), r.stdout);
    assert.deepEqual(noticesOf(r), [], `${suffix}: an abbreviation that forms a Cell says nothing`);
  }
});

test("the Baseline Cell: a task role value padded with whitespace is read as omp reads it, trimmed", () => {
  for (const [value, cell] of [["anthropic/claude-sonnet-5-5:med ", "task-medium"], ["anthropic/claude-sonnet-5-5:low ", "task-low"], ["anthropic/claude-sonnet-5-5:max ", "task-max"], [" anthropic/claude-sonnet-5-5:medium", "task-medium"]]) {
    const f = fixture();
    taskRole(f, value);
    const r = f.run();
    assert.equal(r.status, 0, r.stdout + r.err);
    assert.equal(f.receipt().baselineCell, cell, JSON.stringify(value));
    assert.ok(r.out.includes(`baseline cell ${cell} (from the task role)`), r.stdout);
    assert.deepEqual(noticesOf(r), [], `${JSON.stringify(value)}: a padded value that forms a Cell says nothing`);
  }
});

test("the Baseline Cell: an abbreviation of a level with no Cell names the full level in the notice", () => {
  for (const [suffix, level] of [["min", "minimal"], ["pe", "persistent"]]) {
    const f = fixture();
    taskRole(f, `anthropic/claude-sonnet-5-5:${suffix}`);
    const r = f.run();
    assert.equal(r.status, 0, r.stdout + r.err);
    assert.equal(f.receipt().baselineCell, "task-high", suffix);
    assert.ok(noticesOf(r).some((l) => l.includes(`carries the level "${level}", which has no task-${level} implementer definition`)), `${suffix}: ${r.stdout}`);
  }
});

test("the Baseline Cell: a suffix omp does not read as a level stays as written and gives task-high with a notice", () => {
  for (const suffix of ["m", "Med", "MED", " med"]) {
    const f = fixture();
    taskRole(f, `anthropic/claude-sonnet-5-5:${suffix}`);
    const r = f.run();
    assert.equal(r.status, 0, r.stdout + r.err);
    assert.equal(f.receipt().baselineCell, "task-high", JSON.stringify(suffix));
    assert.ok(noticesOf(r).some((l) => l.includes(`carries the level ${JSON.stringify(suffix)}, which has no task-${suffix} implementer definition`)), `${JSON.stringify(suffix)}: ${r.stdout}`);
  }
});

test("the Baseline Cell: an abbreviation is expanded on whichever alias suffix wins, and --baseline-cell and the saved value still beat it", () => {
  const f = fixture();
  f.control("omp.modelRoles", { value: { slow: "anthropic/claude-opus-5-5:low", task: "@slow:med" } });
  assert.equal(f.run().status, 0);
  assert.equal(f.receipt().baselineCell, "task-medium", "the referring alias's abbreviation");
  f.control("omp.modelRoles", { value: { slow: "anthropic/claude-opus-5-5:xhi", task: "@slow" } });
  assert.equal(nextRun(f).status, 0);
  assert.equal(f.receipt().baselineCell, "task-xhigh", "the target's abbreviation");
  const named = nextRun(f, ["--baseline-cell", "slow-high"]);
  assert.equal(named.status, 0);
  assert.equal(f.receipt().baselineCell, "slow-high", "--baseline-cell beats the role");
  assert.equal(nextRun(f).status, 0);
  assert.equal(f.receipt().baselineCell, "slow-high", "the saved value beats the role");
});

test("the Baseline Cell: the task role is always the one read, and an alias value's own level wins over its target's", () => {
  const f = fixture();
  f.control("omp.modelRoles", { value: { default: "anthropic/claude-opus-5-5:xhigh", slow: "anthropic/claude-opus-5-5:low", task: "@slow:medium" } });
  assert.equal(f.run().status, 0);
  assert.equal(f.receipt().baselineCell, "task-medium", "the referring alias's level, not slow's or default's");
  f.control("omp.modelRoles", { value: { slow: "anthropic/claude-opus-5-5:low", task: "@slow" } });
  assert.equal(nextRun(f).status, 0);
  assert.equal(f.receipt().baselineCell, "task-low", "an alias with no level of its own carries its target's");
});

test("the Baseline Cell: a task role whose level cannot form a Cell gives task-high and a notice saying why", () => {
  const cases = [
    ["auto", "anthropic/claude-sonnet-5-5:auto", /^notice: the task role gives no Baseline Cell \(modelRoles\.task "anthropic\/claude-sonnet-5-5:auto" carries the level "auto", which has no task-auto implementer definition\): this run uses task-high$/],
    ["no suffix", "anthropic/claude-sonnet-5-5", /^notice: the task role gives no Baseline Cell \(modelRoles\.task "anthropic\/claude-sonnet-5-5" carries no level\): this run uses task-high$/],
    ["minimal", "anthropic/claude-sonnet-5-5:minimal", /^notice: the task role gives no Baseline Cell \(modelRoles\.task "anthropic\/claude-sonnet-5-5:minimal" carries the level "minimal", which has no task-minimal implementer definition\): this run uses task-high$/],
    ["a level that is none", "ollama/llama3:8b", /carries the level "8b", which has no task-8b implementer definition\): this run uses task-high$/],
  ];
  for (const [name, role, notice] of cases) {
    const f = fixture();
    taskRole(f, role);
    const r = f.run();
    assert.equal(r.status, 0, `${name}: ${r.stdout}${r.err}`);
    assert.equal(f.receipt().baselineCell, "task-high", name);
    assert.ok(r.out.includes("baseline cell task-high (from the task role)"), r.stdout);
    assert.ok(noticesOf(r).some((l) => notice.test(l)), `${name}: ${r.stdout}`);
  }
  const absent = fixture();
  taskRole(absent, undefined);
  const a = absent.run();
  assert.equal(absent.receipt().baselineCell, "task-high");
  assert.ok(a.out.includes("notice: the task role gives no Baseline Cell (modelRoles.task is unset or names no model): this run uses task-high"), a.stdout);
  const unreadable = fixture();
  rmSync(join(unreadable.stubs, "omp.modelRoles.json"));
  const u = unreadable.run();
  assert.equal(u.status, 0, u.stdout + u.err);
  assert.equal(unreadable.receipt().baselineCell, "task-high");
  assert.ok(noticesOf(u).some((l) => /^notice: the task role gives no Baseline Cell \(modelRoles cannot be read: .*omp stub: no .*omp\.modelRoles\.json.*\): this run uses task-high$/.test(l)), u.stdout);
});

test("the Baseline Cell: a modelRoles that is no record of role to model gives task-high and a notice saying so", () => {
  for (const [name, value] of [["an array", [{ task: "anthropic/claude-sonnet-5-5:medium" }]], ["a string", "anthropic/claude-sonnet-5-5:medium"], ["null", null]]) {
    const f = fixture();
    f.control("omp.modelRoles", { value });
    const r = f.run();
    assert.equal(r.status, 0, `${name}: ${r.stdout}${r.err}`);
    assert.equal(f.receipt().baselineCell, "task-high", name);
    assert.ok(noticesOf(r).includes("notice: the task role gives no Baseline Cell (modelRoles is not a record of role to model): this run uses task-high"), `${name}: ${r.stdout}`);
  }
});

test("the Baseline Cell: a task role that does not form a Cell on an install that does not run task-high records the nearest runnable level and prints both notices", () => {
  const f = fixture();
  installRunning(f, "task", ["low", "medium"]);
  taskRole(f, "anthropic/claude-sonnet-5-5:auto");
  const r = f.run();
  assert.equal(r.status, 0, r.stdout + r.err);
  assert.equal(f.receipt().baselineCell, "task-medium");
  assert.ok(r.out.includes("baseline cell task-medium (from the substitute for task-high, from the task role)"), r.stdout);
  const notices = noticesOf(r);
  assert.ok(notices.some((l) => l.startsWith("notice: the task role gives no Baseline Cell (")), r.stdout);
  assert.ok(notices.includes("notice: the install does not run task-high: this run's Baseline Cell is task-medium, the nearest level it runs"), "a derived Cell was never configured, so the notice does not say it stays so");
  assert.equal(savedCell(f), null);
});

test("the Baseline Cell: an argument or a saved value wins over the task role, which is then not read at all", () => {
  const f = fixture();
  taskRole(f, "anthropic/claude-sonnet-5-5:auto");
  const named = f.run(["--session", f.session, "--baseline-cell", "slow-high"]);
  assert.equal(f.receipt().baselineCell, "slow-high");
  assert.deepEqual(noticesOf(named), [], named.stdout);
  const saved = nextRun(f);
  assert.equal(f.receipt().baselineCell, "slow-high");
  assert.ok(saved.out.includes("baseline cell slow-high (from the saved value)"), saved.stdout);
  assert.deepEqual(noticesOf(saved), []);
  // Deleting the saved file is the way back to the role's.
  rmSync(SAVED(f));
  const back = nextRun(f);
  assert.equal(f.receipt().baselineCell, "task-high");
  assert.ok(back.out.includes("baseline cell task-high (from the task role)"), back.stdout);
});

test("the Baseline Cell: an invalid argument is a notice, is not saved, and the run goes on to the saved value, else the task role's Cell", () => {
  for (const bad of ["task-hgih", "huge-high", "slow", "TASK-HIGH"]) {
    const f = fixture();
    taskRole(f, "anthropic/claude-sonnet-5-5:medium");
    const r = f.run(["--session", f.session, "--baseline-cell", bad]);
    assert.equal(r.status, 0, `${JSON.stringify(bad)}: ${r.stdout}${r.err}`);
    assert.equal(f.receipt().baselineCell, "task-medium", JSON.stringify(bad));
    assert.equal(savedCell(f), null, `${JSON.stringify(bad)} is not saved`);
    assert.ok(r.out.includes(`notice: --baseline-cell ${JSON.stringify(bad)} is not a Cell with an implementer definition: ignored, and not saved`), r.stdout);
  }
  const f = fixture();
  assert.equal(f.run(["--session", f.session, "--baseline-cell", "task-medium"]).status, 0);
  const r = nextRun(f, ["--baseline-cell", "task-hgih"]);
  assert.equal(r.status, 0, r.stdout + r.err);
  assert.equal(f.receipt().baselineCell, "task-medium", "the saved value is used");
  assert.equal(savedCell(f), "task-medium", "and stands");
  assert.ok(r.out.some((l) => l.startsWith("notice: --baseline-cell \"task-hgih\"")), r.stdout);
});

test("the Baseline Cell: a Cell with no implementer definition is no Baseline Cell, whatever its shape", () => {
  const f = fixture();
  // slow-minimal is a Cell (CELL) that no definition is shipped for.
  const r = f.run(["--session", f.session, "--baseline-cell", "slow-minimal"]);
  assert.equal(r.status, 0, r.stdout + r.err);
  assert.equal(f.receipt().baselineCell, "task-high");
  assert.equal(savedCell(f), null);
  assert.ok(r.out.some((l) => l.startsWith("notice: --baseline-cell \"slow-minimal\"")), r.stdout);
});

test("the Baseline Cell: an invalid saved value is a notice, the run uses the task role's Cell and the file is left as it is", () => {
  for (const text of ["{ not json", JSON.stringify({ cell: "nope-high" }), JSON.stringify({ cell: 7 }), JSON.stringify({ cell: "slow-minimal" }), "[]"]) {
    const f = fixture();
    taskRole(f, "anthropic/claude-sonnet-5-5:medium");
    mkdirSync(join(f.repo, ".fleet"), { recursive: true });
    writeFileSync(SAVED(f), text);
    const r = f.run();
    assert.equal(r.status, 0, `${text}: ${r.stdout}${r.err}`);
    assert.equal(f.receipt().baselineCell, "task-medium", text);
    assert.equal(readFileSync(SAVED(f), "utf8"), text, `${text}: the file is left as it is`);
    assert.ok(r.out.some((l) => /^notice: the saved Baseline Cell is invalid \(.*\): this run uses task-medium, from the task role, and the file is left as it is$/.test(l)), `${text}: ${r.stdout}`);
    assert.ok(r.out.includes("baseline cell task-medium (from the task role)"), r.stdout);
  }
});

test("the Baseline Cell: one the install cannot run resolves once to the nearest runnable level, a notice names both Cells, and the saved value stays as configured", () => {
  const f = fixture();
  installRunning(f, "task", ["low", "high", "xhigh", "max"]);       // task runs no `medium`
  const r = f.run(["--session", f.session, "--baseline-cell", "task-medium"]);
  assert.equal(r.status, 0, r.stdout + r.err);
  assert.equal(f.receipt().baselineCell, "task-low", "downward first, the direction omp lowers to");
  assert.equal(savedCell(f), "task-medium", "the saved value is what was configured");
  assert.ok(r.out.includes("baseline cell task-low (from the substitute for task-medium, from --baseline-cell)"), r.stdout);
  assert.ok(r.out.some((l) => l.startsWith("notice: the install does not run task-medium: this run's Baseline Cell is task-low")), r.stdout);
  // The install runs it again: the saved value is the Baseline Cell, with no notice.
  installRunning(f, "task", ["low", "medium", "high", "xhigh", "max"]);
  const later = nextRun(f);
  assert.equal(later.status, 0, later.stdout + later.err);
  assert.equal(f.receipt().baselineCell, "task-medium");
  assert.equal(later.out.some((l) => l.startsWith("notice: ")), false);
  // An install that cannot be read leaves the configured Cell.
  rmSync(join(f.stubs, "omp.models.json"));
  assert.equal(nextRun(f).status, 0);
  assert.equal(f.receipt().baselineCell, "task-medium", "an unreadable install is no reason to substitute");
});

test("the Baseline Cell: a role that runs no level the install can run keeps the configured Cell", () => {
  const f = fixture();
  installRunning(f, "task", []);
  const r = f.run(["--session", f.session, "--baseline-cell", "task-medium"]);
  assert.equal(r.status, 0, r.stdout + r.err);
  assert.equal(f.receipt().baselineCell, "task-medium");
  assert.equal(r.out.some((l) => l.startsWith("notice: the install does not run")), false);
});

test("the Baseline Cell: a cost-guard.json an earlier plugin left in .fleet/ is never read: a switch of Cell, or a file that is no JSON, says nothing", () => {
  const f = fixture();
  mkdirSync(join(f.repo, ".fleet"), { recursive: true });
  writeFileSync(join(f.repo, ".fleet", "cost-guard.json"), JSON.stringify({ baseline: { cell: "task-high" } }));
  const switched = f.run(["--session", f.session, "--baseline-cell", "task-medium"]);
  assert.equal(switched.status, 0, switched.stdout + switched.err);
  assert.equal(f.receipt().baselineCell, "task-medium");
  assert.equal(switched.out.some((l) => l.includes("cost guard")), false, switched.stdout);
  writeFileSync(join(f.repo, ".fleet", "cost-guard.json"), "{ nope");
  const broken = nextRun(f);
  assert.equal(broken.status, 0, broken.stdout + broken.err);
  assert.equal(broken.out.some((l) => l.includes("cost guard")), false, broken.stdout);
});

test("the Baseline Cell: implementer definitions that cannot be listed are named as the cause, ahead of the notice that refuses the value", () => {
  const f = fixture();
  const agents = join(TREE, "plugin", "agents");
  renameSync(agents, `${agents}.off`);
  let r;
  try {
    r = f.run(["--session", f.session, "--baseline-cell", "task-medium"]);
  } finally {
    renameSync(`${agents}.off`, agents);
  }
  assert.equal(r.status, 0, r.stdout + r.err);
  const unlisted = r.out.findIndex((l) => l.startsWith("notice: the implementer definitions cannot be listed (") && l.includes("cannot be listed (ENOENT)"));
  const refused = r.out.findIndex((l) => l.startsWith("notice: --baseline-cell \"task-medium\" is not a Cell with an implementer definition"));
  assert.ok(unlisted !== -1 && refused !== -1 && unlisted < refused, r.stdout);
  assert.equal(f.receipt().baselineCell, "task-high");
  assert.equal(savedCell(f), null);
  const role = r.out.filter((l) => l.startsWith("notice: the task role gives no Baseline Cell"));
  assert.equal(role.length, 1, r.stdout);
  assert.ok(role[0].includes("cannot be listed") && !role[0].includes("carries"), "the role's level is not blamed for a directory that cannot be listed");
});

test("the Baseline Cell: a resume keeps the receipt's, takes a receipt that records none as slow-high, and an argument that replaces the saved value is saved with a notice and exit 0", () => {
  const resumed = (recorded, args = []) => {
    const f = fixture();
    f.setRecord(RUN_AT);
    f.setReceipt(stale(f, recorded === undefined ? {} : { baselineCell: recorded }));
    return { f, r: f.run(["--session", f.session, ...args]) };
  };
  for (const [recorded, kept] of [["task-medium", "task-medium"], [undefined, "slow-high"]]) {
    const { f, r } = resumed(recorded);
    assert.equal(r.status, 0, r.stdout + r.err);
    assert.equal(f.receipt().baselineCell, kept);
    assert.equal(f.calls("rotate").length, 0, "it resumed");
    assert.ok(r.out.includes(`baseline cell ${kept} (from this run's receipt)`), r.stdout);
  }
  const { f, r } = resumed("task-medium", ["--baseline-cell", "smol-low"]);
  assert.equal(r.status, 0, "never an exit, unlike a resume that names the other --merge switch");
  assert.equal(f.receipt().baselineCell, "task-medium", "this run keeps the receipt's Cell");
  assert.equal(savedCell(f), "smol-low", "the argument is saved");
  assert.ok(r.out.some((l) => l.startsWith("notice: --baseline-cell smol-low is saved and applies from the next run: this run keeps task-medium")), r.stdout);
  assert.equal(f.run(["--session", f.session, "--baseline-cell", "smol-low"]).out.some((l) => l.includes("applies from the next run")), false, "an argument the saved value already is says nothing");
  // The role's level changing after the receipt was written changes nothing for the run.
  const moved = fixture();
  moved.setRecord(RUN_AT);
  moved.setReceipt(stale(moved, { baselineCell: "task-high" }));
  taskRole(moved, "anthropic/claude-sonnet-5-5:low");
  const m = moved.run();
  assert.equal(m.status, 0, m.stdout + m.err);
  assert.equal(moved.receipt().baselineCell, "task-high");
  assert.ok(m.out.includes("baseline cell task-high (from this run's receipt)"), m.stdout);
  assert.deepEqual(noticesOf(m), []);
  // An invalid argument on a resume is a notice and nothing more.
  const bad = resumed("task-medium", ["--baseline-cell", "nope-high"]);
  assert.equal(bad.r.status, 0);
  assert.equal(savedCell(bad.f), null);
  assert.ok(bad.r.out.some((l) => l.startsWith("notice: --baseline-cell \"nope-high\"")), bad.r.stdout);
});

test("the Baseline Cell: a resumed receipt recording a value that is no Cell exits 3 naming it", () => {
  for (const recorded of ["task-hgih", 7, null, ""]) {
    const f = fixture();
    f.setRecord(RUN_AT);
    f.setReceipt(stale(f, { baselineCell: recorded }));
    const before = readFileSync(f.receiptPath, "utf8");
    const r = f.run();
    assert.equal(r.status, 3, `${JSON.stringify(recorded)}: ${r.stdout}${r.err}`);
    assert.ok(r.err.includes(`records the Baseline Cell ${JSON.stringify(recorded)}, which is not a Cell`), r.err);
    assert.equal(readFileSync(f.receiptPath, "utf8"), before, "the receipt is left as it was");
  }
});

test("merging: --no-merge records merge false, --merge and no argument record merge true", () => {
  for (const [args, merge] of [[["--no-merge"], false], [["--merge"], true], [[], true]]) {
    const f = fixture();
    const r = f.run(["--session", f.session, ...args]);
    assert.equal(r.status, 0, `${args.join(" ")}: ${r.stdout}${r.err}`);
    assert.strictEqual(f.receipt().merge, merge, args.join(" "));
  }
});

test("merging: --merge and --no-merge together are refused as alternatives, before a step runs", () => {
  const f = fixture();
  refuses(f, ["--session", f.session, "--merge", "--no-merge"], /--merge and --no-merge are alternatives, not a pair/);
  refuses(f, ["--session", f.session, "--no-merge=1"], /boolean flag/);
});

test("a resume keeps the receipt's merge, takes a receipt that records none as merge, and refuses the other value, naming both", () => {
  const resumed = (merge, args = []) => {
    const f = fixture();
    f.setRecord(RUN_AT);
    f.setReceipt(stale(f, merge === undefined ? {} : { merge }));
    return { f, r: f.run(["--session", f.session, ...args]) };
  };
  for (const [merge, args, kept] of [
    [false, [], false], [false, ["--no-merge"], false],
    [true, [], true], [true, ["--merge"], true],
    [undefined, [], true], [undefined, ["--merge"], true],
  ]) {
    const { f, r } = resumed(merge, args);
    assert.equal(r.status, 0, `${merge} ${args.join(" ")}: ${r.stdout}${r.err}`);
    assert.strictEqual(f.receipt().merge, kept, `${merge} ${args.join(" ")}`);
    assert.equal(f.calls("rotate").length, 0, "it resumed");
  }
  for (const [merge, args, flag, recorded, other] of [
    [false, ["--merge"], "--merge", "no-merge", "--no-merge"],
    [true, ["--no-merge"], "--no-merge", "merge", "--merge"],
    [undefined, ["--no-merge"], "--no-merge", "merge", "--merge"],
  ]) {
    const { f, r } = resumed(merge, args);
    const before = JSON.stringify(stale(f, merge === undefined ? {} : { merge }));
    assert.equal(r.status, 2, r.stdout + r.err);
    assert.match(r.err, new RegExp(`${flag}: this run's receipt \\S+ records ${recorded}, fixed for the run — run phase 0 again without ${flag}, or with ${other}`));
    assert.equal(readFileSync(f.receiptPath, "utf8"), before, "the receipt is left as it was");
    assert.equal(f.calls("rotate").length, 0);
  }
  // A receipt that does not resume is the previous run's: its merge binds nothing.
  const f = fixture();
  f.setRecord(RUN_AT);
  f.setReceipt(stale(f, { run: RUN_AT - 5, merge: false }));
  assert.equal(f.run(["--session", f.session, "--merge"]).status, 0);
  assert.strictEqual(f.receipt().merge, true);
});

test("a resumed receipt recording a merge that is not a boolean exits 3 naming it, and is never read as merge", () => {
  for (const merge of ["no-merge", "false", 0, null]) {
    for (const args of [[], ["--merge"], ["--no-merge"]]) {
      const f = fixture();
      f.setRecord(RUN_AT);
      f.setReceipt(stale(f, { merge }));
      const before = readFileSync(f.receiptPath, "utf8");
      const r = f.run(["--session", f.session, ...args]);
      const label = `${JSON.stringify(merge)} ${args.join(" ")}`;
      assert.equal(r.status, 3, `${label}: ${r.stdout}${r.err}`);
      assert.ok(r.err.includes(`records merge ${JSON.stringify(merge)}, which is not true or false`), `${label}: ${r.err}`);
      assert.equal(readFileSync(f.receiptPath, "utf8"), before, `${label}: the receipt is left as it was`);
      assert.equal(f.calls("rotate").length, 0, label);
    }
  }
});

test("a same-session run after `closeout.mjs finish` starts at alarm and rotates again, and skips nothing as done earlier", () => {
  const f = fixture({ spec: true });
  assert.equal(f.run().status, 0);
  assert.equal(f.calls("rotate").length, 1);
  assert.equal(f.receipt().run, RUN_AT, "the run the record names is the receipt's, as it still is after the run ends");

  // The end of that run: every closeout step before the receipt's own is done, and so is the merge step
  // after the stop, which has no PR to merge here.
  const finished = readFileSync(f.receiptPath, "utf8");
  const at = new Date().toISOString();
  const done = Object.fromEntries(["drain", "release", "tick", "scrape", "tier-outcomes", "metrics", "gather", "commit-and-pr", "merge"].map((n) => [n, { status: "ok", at, output: "" }]));
  writeFileSync(join(f.repo, ".fleet", "closeout.json"), JSON.stringify({ reason: "wrap up", begun: at, steps: done }));
  const finish = spawnSync(process.execPath, [join(SCRIPTS, "closeout.mjs"), "finish", "--reason", "wrap up"], {
    cwd: f.repo, encoding: "utf8", env: { ...GIT_ENV, HOME: f.home, PATH: `${join(f.dir, "bin")}:${process.env.PATH}`, PH0_STUBS: f.stubs },
  });
  assert.equal(finish.status, 0, finish.stdout + finish.stderr);
  assert.equal(existsSync(f.receiptPath), false, "finish left no receipt for the next run");
  assert.equal(readFileSync(join(f.repo, ".fleet", "phase0.previous.json"), "utf8"), finished, "it is held for the next rotation");

  const again = f.run();
  assert.equal(again.status, 0, again.stdout + again.err);
  assert.doesNotMatch(again.stdout, /done earlier in this run/);
  assert.equal(f.calls("rotate").length, 2, "the second run rotated");
  assert.equal(f.calls("instruments").length, 2, "and ran every step before it");
  assert.deepEqual(statuses(f.receipt()), allOk);
  assert.equal(existsSync(join(f.repo, ".fleet", "phase0.previous.json")), false, "the rotation took the held receipt");
  const filed = readdirSync(join(f.repo, ".fleet")).filter((n) => /^phase0\.\d{4}-\d\d-\d\dT\d{6}Z\.json$/.test(n));
  assert.equal(filed.length, 1, filed.join());
  assert.equal(readFileSync(join(f.repo, ".fleet", filed[0]), "utf8"), finished, "and filed the finished run's receipt under an archive name");
});

// A run that stopped before its rotation: no run to key on, `rotate` and every
// step after it still pending.
const partialReceipt = (f) => {
  const partial = stale(f, { run: null });
  for (const n of NAMES.slice(NAMES.indexOf("rotate"))) partial.steps[n] = { status: "pending", at: "2026-01-01T00:00:00.000Z", output: "not run" };
  return partial;
};

test("a receipt that never reached its rotation is overwritten, and every step before it runs again", () => {
  const f = fixture();
  f.setReceipt(partialReceipt(f));
  const r = f.run();
  assert.equal(r.status, 0, r.stdout + r.err);
  assert.equal(f.calls("instruments").length, 1, "the steps before the rotation are idempotent and run every time");
  assert.equal(f.calls("main-checkout").length, 1);
  assert.equal(f.asides().length, 0, "a partial receipt is not a previous run's record");
  assert.deepEqual(statuses(f.receipt()), allOk);
});

test("the receipt of the run in progress is off disk while the rotation runs, so the rotation cannot file it under the previous run", () => {
  const f = fixture();
  f.setReceipt(partialReceipt(f));
  assert.equal(f.run().status, 0);
  assert.equal(f.calls("rotate")[0].sawReceipt, false);
});

test("a receipt that is there and cannot be used refuses with exit 3, naming the file, and runs no step", () => {
  const f = fixture();
  mkdirSync(join(f.repo, ".fleet"), { recursive: true });
  const damaged = [
    ["{ not json", /is not JSON/],
    ["[]", /has no steps, run and session/],
    [JSON.stringify({ run: null, session: f.session }), /has no steps, run and session/],
  ];
  for (const [text, shows] of damaged) {
    writeFileSync(f.receiptPath, text);
    const r = f.run();
    assert.equal(r.status, 3, r.stdout + r.err);
    assert.match(r.err, shows);
    assert.match(r.err, /phase0\.json/);
    assert.deepEqual(f.order(), [], "a damaged receipt may record a rotation done: nothing runs again");
    assert.equal(readFileSync(f.receiptPath, "utf8"), text, "and it is left where it is for the maintainer");
  }
  rmSync(f.receiptPath);
  mkdirSync(f.receiptPath);
  const unreadable = f.run();
  assert.equal(unreadable.status, 3, unreadable.stdout + unreadable.err);
  assert.match(unreadable.err, /cannot read the receipt/);
  assert.deepEqual(f.order(), []);
});

test("a rotation that writes no controller record leaves the run null: a re-run in the same session resumes past it, a new session starts over", () => {
  const f = fixture();
  f.control("rotate", { noRecord: true });
  f.control("stranded", { out: JSON.stringify({ prior: "dead", claims: [{ n: 21, t: "x", action: "resume", worktree: "/w/21", branch: "b21", why: "w" }], carried: [] }) });
  const first = f.run();
  assert.equal(first.status, 4, first.stdout + first.err);
  assert.equal(f.receipt().run, null);
  assert.equal(f.receipt().steps.rotate.status, "ok");

  f.ledgerRow(21, "impl-21-b");
  const again = f.run();
  assert.equal(again.status, 0, again.stdout + again.err);
  assert.equal(f.calls("rotate").length, 1, "the rotation is not run a second time in the same run");
  assert.equal(f.asides().length, 0);

  const nextSession = join(f.dir, "next-session");
  mkdirSync(nextSession);
  writeFileSync(`${nextSession}.jsonl`, "");
  const next = f.run(["--session", nextSession]);
  assert.equal(next.status, 0, next.stdout + next.err);
  assert.equal(f.calls("rotate").length, 2, "another session's run rotates again");
  assert.equal(f.asides().length, 1, "and the earlier receipt is moved aside");
});

test("rotate's own account of what it skipped or could not archive is in the step output", () => {
  const f = fixture();
  f.control("rotate", { err: "    skipped unparseable line '#7 junk' — not carried: bad grammar\n    could not archive phase0.json -> phase0.x.json: EACCES\n" });
  const r = f.run();
  assert.equal(r.status, 0, r.stdout + r.err);
  assert.match(r.stdout, /^ {4}skipped unparseable line '#7 junk' — not carried: bad grammar$/m);
  assert.match(f.receipt().steps.rotate.output, /could not archive phase0\.json -> phase0\.x\.json: EACCES/);
});

test("a controller record that cannot be read refuses with exit 3 and sets no receipt aside", () => {
  const f = fixture();
  f.setRecord(RUN_AT);
  const receipt = stale(f);
  receipt.steps.shortlist = { status: "pending", at: "2026-01-01T00:00:00.000Z", output: "not run" };
  f.setReceipt(receipt);
  writeFileSync(join(f.repo, ".fleet", "heartbeat.json"), "{bad");
  const r = f.run();
  assert.equal(r.status, 3, r.stdout + r.err);
  assert.match(r.err, /heartbeat\.json/);
  assert.deepEqual(f.order(), [], "no step ran");
  assert.equal(f.asides().length, 0);
  assert.equal(existsSync(join(f.repo, ".fleet", "phase0.previous.json")), false);
  assert.equal(f.receipt().run, RUN_AT, "the receipt is where it was");
});

// ── the previous run's receipt is held until the rotation files it ───────────

const HELD_NAME = "phase0.previous.json";

test("the real rotation files the previous run's receipt under the ledger archive's own stamp, and nothing is left held", () => {
  const f = fixture();
  f.setRecord(RUN_AT);
  f.setReceipt(stale(f, { run: RUN_AT - 5 }));
  f.ledgerRow(5, "impl-5=PR#6");
  // The record names the omp the fixture runs under, so the real rotation
  // judges it an ancestor's and lets the ledger go.
  const r = f.run(null, { env: { PH0_REAL_ROTATE: "1" } });
  assert.equal(r.status, 0, r.stdout + r.err);
  const fleet = join(f.repo, ".fleet");
  const names = readdirSync(fleet);
  const ledger = names.filter((n) => /^ledger\.\d.+\.md$/.test(n));
  assert.equal(ledger.length, 1, names.join());
  assert.deepEqual(f.asides(), [ledger[0].replace(/^ledger\./, "phase0.").replace(/\.md$/, ".json")], "one stamp names both");
  assert.equal(JSON.parse(readFileSync(join(fleet, f.asides()[0]), "utf8")).run, RUN_AT - 5, "it is the previous run's receipt");
  assert.equal(existsSync(join(fleet, HELD_NAME)), false);
  assert.equal(f.receipt().session, f.session, "and this run's own receipt is the one at phase0.json");
});

test("a dead rotation that cannot record its controller refuses, and the re-run retires only the finished names", () => {
  const f = fixture();
  f.setReceipt(stale(f, { run: RUN_AT - 5 }));
  // A pid the process table does not list: the previous run's controller is dead.
  writeFileSync(join(f.fleet, "heartbeat.json"), JSON.stringify({ quiet: 0, digest: "", controller: { pid: 2_000_000_001, lstart: "gone", prior: "none", at: RUN_AT } }));
  f.ledgerRow(5, "impl-5");
  f.ledgerRow(6, "impl-6=PR#7");
  for (const name of ["impl-5", "impl-6"]) writeFileSync(join(f.session, `${name}.jsonl`), "");
  const preload = join(f.dir, "fail-record-write.cjs");
  writeFileSync(preload, `const fs = require("node:fs");
const real = fs.renameSync;
fs.renameSync = (from, to) => {
  if (/heartbeat\\.json$/.test(String(to))) throw Object.assign(new Error("EIO: injected"), { code: "EIO" });
  return real(from, to);
};
require("node:module").syncBuiltinESMExports();
`);
  const before = readFileSync(join(f.fleet, "ledger.md"), "utf8");

  const refused = f.run(null, { env: { PH0_REAL_ROTATE: "1", NODE_OPTIONS: `--import ${LISTED} --require ${preload}` } });
  assert.equal(refused.status, 3, refused.stdout + refused.err);
  assert.equal(readFileSync(join(f.fleet, "ledger.md"), "utf8"), before);
  assert.equal(JSON.parse(readFileSync(join(f.fleet, HELD_NAME), "utf8")).run, RUN_AT - 5, "held again, not filed");
  assert.equal(f.asides().length, 0);

  const again = f.run(null, { env: { PH0_REAL_ROTATE: "1" } });
  assert.equal(again.status, 0, again.stdout + again.err);
  const [ledger] = readdirSync(f.fleet).filter((n) => /^ledger\.\d.+\.md$/.test(n));
  assert.deepEqual(f.asides(), [ledger.replace(/^ledger\./, "phase0.").replace(/\.md$/, ".json")], "one stamp names both");
  assert.equal(JSON.parse(readFileSync(join(f.fleet, f.asides()[0]), "utf8")).run, RUN_AT - 5);
  const after = readFileSync(join(f.fleet, "ledger.md"), "utf8");
  assert.match(after, /## Retired\n\n- impl-6\n$/);
});

test("a rotation that refuses leaves the previous run's receipt held, and the re-run files it", () => {
  const f = fixture();
  f.setRecord(RUN_AT);
  f.setReceipt(stale(f, { run: RUN_AT - 5 }));
  f.control("rotate", { exit: 2, err: "refusing to rotate: the controller that owns it is alive" });
  const refused = f.run();
  assert.equal(refused.status, 3, refused.stdout + refused.err);
  const held = join(f.repo, ".fleet", HELD_NAME);
  assert.equal(JSON.parse(readFileSync(held, "utf8")).run, RUN_AT - 5, "held, not lost");
  assert.equal(f.asides().length, 0, "and not filed under a stamp the ledger never took");

  f.control("rotate", {});
  const again = f.run();
  assert.equal(again.status, 0, again.stdout + again.err);
  assert.equal(existsSync(held), false);
  assert.equal(f.asides().length, 1, "the rotation that went through filed it");
});

test("a receipt that has to be held while another is still held refuses with exit 3 and moves nothing", () => {
  const f = fixture();
  f.setRecord(RUN_AT);
  f.setReceipt(stale(f, { run: RUN_AT - 5 }));
  const held = join(f.repo, ".fleet", HELD_NAME);
  writeFileSync(held, "an earlier receipt\n");
  const r = f.run();
  assert.equal(r.status, 3, r.stdout + r.err);
  assert.match(r.err, /cannot hold the previous run's receipt/);
  assert.equal(readFileSync(held, "utf8"), "an earlier receipt\n");
  assert.equal(f.receipt().run, RUN_AT - 5, "the receipt stays where it was");
  assert.deepEqual(f.order(), [], "no step ran");
});

test("a receipt the rotation did not archive is filed under a stamp of its own, and under a taken stamp it stays held", () => {
  const f = fixture();
  f.setRecord(RUN_AT);
  f.setReceipt(stale(f, { run: RUN_AT - 5 }));
  assert.equal(f.run().status, 0);
  assert.equal(f.asides().length, 1, "the stub rotation archives nothing, so the script files it");
  assert.equal(existsSync(join(f.repo, ".fleet", HELD_NAME)), false);

  const g = fixture();
  const clock = join(g.dir, "clock.mjs");
  writeFileSync(clock, `const T = Date.parse("2026-03-04T05:06:07Z"); const R = Date;
globalThis.Date = class extends R { constructor(...a) { super(...(a.length ? a : [T])); } static now() { return T; } };\n`);
  g.setRecord(RUN_AT);
  g.setReceipt(stale(g, { run: RUN_AT - 5 }));
  const taken = join(g.repo, ".fleet", "phase0.2026-03-04T050607Z.json");
  writeFileSync(taken, "an earlier aside\n");
  const r = g.run(null, { env: { NODE_OPTIONS: `--import ${clock}` } });
  assert.equal(r.status, 0, r.stdout + r.err);
  assert.equal(readFileSync(taken, "utf8"), "an earlier aside\n", "a filed receipt is never overwritten");
  assert.equal(JSON.parse(readFileSync(join(g.repo, ".fleet", HELD_NAME), "utf8")).run, RUN_AT - 5, "it waits, held");
});

// ── the rotation archives the receipt ────────────────────────────────────────

function rotateFixture() {
  const f = fixture();
  mkdirSync(join(f.repo, ".fleet"), { recursive: true });
  // The recorded controller is this test runner: alive, started when recorded, and an ancestor of the rotation.
  writeFileSync(join(f.repo, ".fleet", "heartbeat.json"), JSON.stringify({ quiet: 0, digest: "", controller: { pid: process.pid, lstart: "runner-start", prior: "dead", at: RUN_AT } }));
  const rotate = () => spawnSync(process.execPath, [join(REAL_SCRIPTS, "ledger.mjs"), "rotate"], {
    cwd: f.repo, encoding: "utf8", env: { ...GIT_ENV, FLEET_PROC_TABLE: f.procTable },
  });
  return { f, rotate };
}

test("ledger.mjs rotate archives phase0.json beside the ledger under the ledger archive's own timestamp", () => {
  const { f, rotate } = rotateFixture();
  f.ledgerRow(5, "impl-5=PR#6");
  writeFileSync(f.receiptPath, '{"run": 1}\n');
  const r = rotate();
  assert.equal(r.status, 0, r.stderr);
  const names = readdirSync(join(f.repo, ".fleet"));
  const ledger = names.filter((n) => /^ledger\..+\.md$/.test(n));
  const receipt = names.filter((n) => /^phase0\..+\.json$/.test(n));
  assert.equal(ledger.length, 1, names.join());
  assert.equal(receipt.length, 1, names.join());
  assert.equal(receipt[0], ledger[0].replace(/^ledger\./, "phase0.").replace(/\.md$/, ".json"), "one timestamp names both");
  assert.equal(readFileSync(join(f.repo, ".fleet", receipt[0]), "utf8"), '{"run": 1}\n', "the receipt is archived byte for byte");
  assert.equal(existsSync(f.receiptPath), false, "no receipt is left for the next run to read");
  assert.equal(r.stdout.trim().startsWith("{"), true);
  assert.deepEqual(Object.keys(JSON.parse(r.stdout)).sort(), ["archive", "carried", "retired", "rotated", "skipped", "stamped", "unstamped"], "archiving the receipt adds nothing to rotate's own answer");
});

test("ledger.mjs rotate with no phase0.json archives the ledger exactly as before", () => {
  const { f, rotate } = rotateFixture();
  f.ledgerRow(5, "impl-5=PR#6");
  const r = rotate();
  assert.equal(r.status, 0, r.stderr);
  const names = readdirSync(join(f.repo, ".fleet"));
  assert.equal(names.filter((n) => /^ledger\..+\.md$/.test(n)).length, 1);
  assert.deepEqual(names.filter((n) => /^phase0\./.test(n)), []);
  assert.doesNotMatch(r.stderr, /could not archive/, "no receipt, so nothing to warn about");
});

test("ledger.mjs rotate with no phase0.json is not refused by a taken receipt-archive name", () => {
  const { f, rotate } = rotateFixture();
  f.ledgerRow(5, "impl-5=PR#6");
  const dir = join(f.repo, ".fleet");
  const now = Date.now();
  const taken = [];
  // Every second this call can plausibly land on is taken, and there is no receipt to move there.
  for (let s = -2; s < 30; s++) {
    const n = `phase0.${new Date(now + s * 1000).toISOString().replace(/\.\d{3}Z$/, "Z").replaceAll(":", "")}.json`;
    writeFileSync(join(dir, n), "older receipt\n");
    taken.push(n);
  }
  const r = rotate();
  assert.equal(r.status, 0, r.stderr);
  assert.doesNotMatch(r.stderr, /refusing|could not archive/);
  assert.equal(readdirSync(dir).filter((n) => /^ledger\..+\.md$/.test(n)).length, 1, "the ledger was archived");
  for (const n of taken) assert.equal(readFileSync(join(dir, n), "utf8"), "older receipt\n", `${n} is untouched`);
});

test("ledger.mjs rotate with a receipt and no ledger still files the receipt", () => {
  const { f, rotate } = rotateFixture();
  writeFileSync(f.receiptPath, "{}\n");
  const r = rotate();
  assert.equal(r.status, 0, r.stderr);
  const names = readdirSync(join(f.repo, ".fleet"));
  assert.equal(names.filter((n) => /^phase0\..+\.json$/.test(n)).length, 1, names.join());
  assert.equal(existsSync(f.receiptPath), false);
});

test("ledger.mjs rotate refuses when the receipt's archive name is taken, moving nothing", () => {
  const { f, rotate } = rotateFixture();
  f.ledgerRow(5, "impl-5=PR#6");
  writeFileSync(f.receiptPath, '{"run": 1}\n');
  const dir = join(f.repo, ".fleet");
  const ledgerBefore = readFileSync(join(dir, "ledger.md"), "utf8");
  // Every second this call can plausibly land on is taken.
  const now = Date.now();
  for (let s = -2; s < 30; s++) writeFileSync(join(dir, `phase0.${new Date(now + s * 1000).toISOString().replace(/\.\d{3}Z$/, "Z").replaceAll(":", "")}.json`), "older receipt\n");
  const r = rotate();
  assert.equal(r.status, 2, r.stderr);
  assert.match(r.stderr, /refusing to rotate .*phase0\..*\.json already exists/);
  assert.equal(readFileSync(f.receiptPath, "utf8"), '{"run": 1}\n', "the receipt stays where it was");
  assert.equal(readFileSync(join(dir, "ledger.md"), "utf8"), ledgerBefore, "the ledger stays where it was");
  assert.deepEqual(readdirSync(dir).filter((n) => /^ledger\..+\.md$/.test(n)), [], "no ledger archive was made");
  for (const n of readdirSync(dir).filter((n) => /^phase0\..+\.json$/.test(n))) assert.equal(readFileSync(join(dir, n), "utf8"), "older receipt\n", `${n} is untouched`);
});

test("ledger.mjs rotate that cannot move the receipt warns and still succeeds", () => {
  const { f } = rotateFixture();
  writeFileSync(f.receiptPath, "{}\n");
  const preload = join(f.dir, "fail-receipt-rename.cjs");
  writeFileSync(preload, `const fs = require("node:fs");
const real = fs.renameSync;
fs.renameSync = (from, to) => {
  if (/phase0\\.json$/.test(String(from))) throw Object.assign(new Error("EXDEV: injected"), { code: "EXDEV" });
  return real(from, to);
};
require("node:module").syncBuiltinESMExports();
`);
  const r = spawnSync(process.execPath, ["--require", preload, join(REAL_SCRIPTS, "ledger.mjs"), "rotate"], {
    cwd: f.repo, encoding: "utf8", env: { ...GIT_ENV, FLEET_PROC_TABLE: f.procTable },
  });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stderr, /could not archive .*phase0\.json -> .*phase0\..+\.json: EXDEV: injected/);
  assert.equal(existsSync(f.receiptPath), true, "the receipt is left where it was");
});

// ── the command line ─────────────────────────────────────────────────────────

const refuses = (f, args, shows, opts) => {
  const r = f.run(args, opts);
  assert.equal(r.status, 2, `${args.join(" ")} → ${r.status}\n${r.stdout}${r.err}`);
  assert.match(r.err, shows);
  assert.deepEqual(f.order(), [], "a refused command line ran nothing");
  assert.equal(existsSync(f.receiptPath), false, "nor wrote a receipt");
};

test("usage: every malformed command line exits 2 before a step runs", () => {
  const f = fixture();
  const s = ["--session", f.session];
  refuses(f, [], /no session directory: pass --session <dir>, or run phase 0 from a Python eval cell \(PI_ARTIFACTS_DIR\)/);
  refuses(f, [...s, "--bogus"], /--bogus/);
  refuses(f, ["--session"], /--session needs a value/);
  refuses(f, ["--session", join(f.dir, "missing")], /--session .*missing does not exist, and no .*missing\.jsonl beside it/);
  refuses(f, ["--session", join(f.repo, "README")], /not a directory/);
  refuses(f, [...s, "--implementer-cap", "3"], /--implementer-cap/);
  refuses(f, [...s, "--reviewer-cap", "4"], /--reviewer-cap/);
  refuses(f, [...s, "--in-flight", "0"], /positive/);
  refuses(f, [...s, "--in-flight", "many"], /needs a number/);
  refuses(f, [...s, "--in-flight", ""], /--in-flight needs a value/);
  refuses(f, [...s, "--max-reviews", "2"], /--max-reviews/);
  refuses(f, [...s, "--workflow", "CI"], /unknown flag --workflow — accepted:/);
  refuses(f, [...s, "--declare-no-ci"], /unknown flag --declare-no-ci — accepted:/);
  refuses(f, [...s, "stray"], /unexpected argument 'stray'/);
});

// The session directory: --session, else the PI_ARTIFACTS_DIR omp's Python
// eval kernel exports, else a refusal naming both. Never a guess.
test("session: --session beats PI_ARTIFACTS_DIR, and stdout names the source", () => {
  const f = fixture();
  const other = join(f.dir, "other-session");
  mkdirSync(other);
  const r = f.run(["--session", f.session], { env: { PI_ARTIFACTS_DIR: other } });
  assert.equal(r.status, 0, r.err);
  assert.equal(f.receipt().session, f.session);
  assert.equal(r.out[0], `session ${f.session} (from --session)`);
  assert.deepEqual(f.calls("rotate")[0].args, ["rotate", "--session", f.session]);
});

test("session: with no --session, PI_ARTIFACTS_DIR is the session, and stdout names the source", () => {
  const f = fixture();
  const r = f.run([], { env: { PI_ARTIFACTS_DIR: f.session } });
  assert.equal(r.status, 0, r.err);
  assert.equal(f.receipt().session, f.session);
  assert.equal(r.out[0], `session ${f.session} (from PI_ARTIFACTS_DIR)`);
  assert.deepEqual(f.calls("rotate")[0].args, ["rotate", "--session", f.session]);
});

test("session: neither --session nor PI_ARTIFACTS_DIR exits 2 naming both, and an empty PI_ARTIFACTS_DIR is no session", () => {
  const f = fixture();
  for (const env of [{}, { PI_ARTIFACTS_DIR: "" }]) {
    const r = f.run([], { env });
    assert.equal(r.status, 2, `${JSON.stringify(env)} → ${r.status}\n${r.stdout}${r.err}`);
    assert.match(r.err, /--session/);
    assert.match(r.err, /PI_ARTIFACTS_DIR/);
    assert.deepEqual(f.order(), [], "a refused command line ran nothing");
    assert.equal(existsSync(f.receiptPath), false, "nor wrote a receipt");
  }
});

test("session: a PI_ARTIFACTS_DIR that does not exist yet is accepted when its .jsonl is beside it", () => {
  // omp creates a session's directory when its first subagent writes there;
  // the session's own transcript, `<dir>.jsonl`, exists from the start.
  const f = fixture();
  const pending = join(f.dir, "pending-session");
  writeFileSync(`${pending}.jsonl`, "");
  const r = f.run([], { env: { PI_ARTIFACTS_DIR: pending } });
  assert.equal(r.status, 0, r.err);
  assert.equal(f.receipt().session, pending);
  assert.equal(r.out[0], `session ${pending} (from PI_ARTIFACTS_DIR)`);
});

test("session: a PI_ARTIFACTS_DIR with neither a directory nor a .jsonl beside it exits 2, naming the variable", () => {
  const f = fixture();
  const gone = join(f.dir, "gone-session");
  const r = f.run([], { env: { PI_ARTIFACTS_DIR: gone } });
  assert.equal(r.status, 2, `${r.stdout}${r.err}`);
  assert.match(r.err, /PI_ARTIFACTS_DIR .*gone-session does not exist, and no .*gone-session\.jsonl beside it/);
  assert.deepEqual(f.order(), [], "a refused session ran nothing");
  assert.equal(existsSync(f.receiptPath), false, "nor wrote a receipt");
});

// The directory holding every session of a checkout exists, and a session
// child sits inside it, but no `<dir>.jsonl` sits beside it: it names no
// session, from either source.
test("session: an existing directory with no .jsonl beside it exits 2 naming the path and its source, from --session and PI_ARTIFACTS_DIR alike", () => {
  const f = fixture();
  const sessions = join(f.dir, "sessions-dir");
  const child = join(sessions, "2026-10-17T06-37-13-170Z_01a14894-2e52-741b-a112-b6f78ae5ac8b");
  mkdirSync(child, { recursive: true });
  writeFileSync(`${child}.jsonl`, "");
  refuses(f, ["--session", sessions], /--session .*sessions-dir has no .*sessions-dir\.jsonl beside it, so it names no session/);
  refuses(f, [], /PI_ARTIFACTS_DIR .*sessions-dir has no .*sessions-dir\.jsonl beside it, so it names no session/, { env: { PI_ARTIFACTS_DIR: sessions } });
});

test("session: a --session that does not exist yet is accepted when its .jsonl is beside it", () => {
  const f = fixture();
  const pending = join(f.dir, "pending-session");
  writeFileSync(`${pending}.jsonl`, "");
  const r = f.run(["--session", pending]);
  assert.equal(r.status, 0, r.err);
  assert.equal(f.receipt().session, pending);
  assert.equal(r.out[0], `session ${pending} (from --session)`);
});

test("usage: a linked worktree refuses, because the checks judge the main checkout", () => {
  const f = fixture();
  const tree = join(f.repo, ".worktrees", "t");
  git(f.repo, "worktree", "add", "-q", "-b", "side", tree);
  const r = f.run(null, { cwd: tree });
  assert.equal(r.status, 2, r.stdout + r.err);
  assert.match(r.err, /run this from the main checkout/);
  assert.deepEqual(f.order(), []);
});

test("the login read asks the checkout's own host, whatever GH_HOST says", () => {
  const f = fixture();
  writeFileSync(join(f.stubs, "gh.json"), "[]");
  const r = f.run(null, { env: { GH_HOST: "elsewhere.example" } });
  assert.equal(r.status, 0, r.stdout + r.err);
  assert.equal(readFileSync(join(f.stubs, "gh.hosts"), "utf8"), "ghe.example\n");
});

test("an ambient GIT_DIR or GH_REPO naming another repository does not change what any step reads or runs", () => {
  const f = fixture();
  const elsewhere = fixture();
  git(elsewhere.repo, "switch", "-q", "-c", "not-main");
  const r = f.run(null, { env: { GIT_DIR: join(elsewhere.repo, ".git"), GH_REPO: "someone/else" } });
  assert.equal(r.status, 0, r.stdout + r.err);
  assert.deepEqual(statuses(f.receipt()), allOk);
  for (const call of ["instruments", "main-checkout", "label-map", "ci-workflows", "preflight", "tier-roles", "metrics-refresh", "derive-testcmd", "stranded", "shortlist"]) {
    assert.equal(f.calls(call)[0].GIT_DIR, null, `${call} inherited GIT_DIR`);
  }
  assert.match(readFileSync(join(f.stubs, "gh.calls"), "utf8"), /GH_REPO=\[\] GIT_DIR=\[\]/);
});

// ── arg.mjs consumers and the instruments pin cover the script ────────────────

test("arg.mjs: the script binds defineFlags and refuses an unknown flag in the shared wording, before it looks at git", () => {
  assert.match(readFileSync(join(REAL_SCRIPTS, "phase0.mjs"), "utf8"), /^import \{[^}]*\bdefineFlags\b[^}]*\} from "\.\/arg\.mjs";$/m);
  const r = spawnSync(process.execPath, [join(REAL_SCRIPTS, "phase0.mjs"), "--bogus"], { cwd: tempDir("phase0-nogit-"), encoding: "utf8", env: GIT_ENV });
  assert.equal(r.status, 2);
  assert.match(r.stderr, /^phase0: unknown flag --bogus/m);
});

test("the instruments pin covers phase0.mjs: a rewrite of it is a changed instrument set", () => {
  const dir = realpathSync(tempDir("phase0-pin-"));
  git(dir, "init", "-q", "-b", "main");
  // The pin certifies the Install root: a fixture HOME whose package entry is
  // a real directory, so the real install is never read.
  const home = realpathSync(tempDir("phase0-home-"));
  const pkg = join(home, ".omp", "plugins", "node_modules", "@feigi", "fleet-ctl");
  mkdirSync(join(pkg, "scripts"), { recursive: true });
  cpSync(join(REAL_SCRIPTS, "phase0.mjs"), join(pkg, "scripts", "phase0.mjs"));
  const pin = (...a) => spawnSync("sh", [join(REAL_SCRIPTS, "instruments.sh"), ...a], { cwd: dir, encoding: "utf8", env: { ...GIT_ENV, HOME: home } });
  const pinned = pin("--pin");
  assert.equal(pinned.status, 0, pinned.stderr);
  assert.equal(pin().status, 0, "unchanged");
  writeFileSync(join(pkg, "scripts", "phase0.mjs"), `${readFileSync(join(pkg, "scripts", "phase0.mjs"), "utf8")}\n// edited\n`);
  const changed = pin();
  assert.equal(changed.status, 1);
  assert.notEqual(changed.stdout, pinned.stdout);
});
