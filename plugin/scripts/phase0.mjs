#!/usr/bin/env node
// Phase 0 as one command: the run's start sequence, in order, with a receipt.
//
//   phase0.mjs [--session <dir>] [--in-flight n] [--baseline-cell <cell>]
//              [--merge | --no-merge] [--spend-dir <dir>]
//
// `--objective <word>`, which a run once used to choose what the router minimises, is accepted and ignored: it
// prints a one-line notice on stderr, once, and the run goes on. Every run minimises Spend per merged PR.
//
// The session directory is `--session`, else `PI_ARTIFACTS_DIR`, which omp
// exports to its Python eval kernel and the processes that kernel starts (the
// bash tool's environment does not carry it); with neither, exit 2. It is
// accepted when `<dir>.jsonl` exists beside it and the path is a directory or
// does not exist yet — omp creates the directory when the session's first
// subagent writes there. An existing directory with no `<dir>.jsonl` beside
// it names no session (the directory holding every session of a checkout is
// one): from either source it exits 2 naming the path, writing no receipt.
//
// Reached through the Resolver and run from the MAIN checkout's work tree (a submodule's own folder, not its git
// dir; a linked worktree refuses: the checks below judge the checkout the controller reads
// its rules from). The steps, each a named entry in the receipt, run in
// this order because the order is the point — the pin is recorded after the
// fast-forward, the rotation comes before the fold-in, the catch-up straight
// after the rotation and the scratch reclaim straight after the catch-up, the
// metrics refresh before the first Pull is routed:
//
//   alarm         `~/.fleet/alarm/<pid>.json` names this omp's pid and start time
//                 and this `.fleet/`. Missing, malformed or mismatched, or no omp
//                 above the script, refuses: restart omp.
//   branch        `git symbolic-ref -q HEAD` is refs/heads/main. A checkout left
//                 on a branch whose PR has merged would fast-forward that branch
//                 and the baseline would record it as the run's ref.
//   fast-forward  `git fetch origin`, `rev-list --count main..origin/main`,
//                 `merge --ff-only origin/main`. HEAD moving is ok, the count
//                 in the output. It still runs because the workspace's own
//                 tracked files (`docs/metrics/*`, its docs and CI-facing
//                 files) must be at origin/main and the baseline is recorded
//                 after it; the rules come from the installed package, which
//                 a fast-forward does not touch.
//   pin           `instruments.sh --pin`, which certifies the Install root; the
//                 ok line names its kind, root and version. A linked
//                 checkout refuses: a fleet run executes an installed package.
//                 The `version=` line the pin writes to
//                 `.fleet/instruments.sha` is the receipt's `pluginVersion`.
//   baseline      `main-checkout.mjs --record`; its refusals fail the step.
//   labels        `label-map.mjs ensure`, the Label map derivation step. Exit 0
//                 is ok, its output the map ensure printed. Exit 3 is pending,
//                 the question payload as one JSON line and then
//                 `NEED answer-label-map`; nothing after it runs, the
//                 pre-flight included, until the map is written. Exit 1 (the
//                 triage-label table breaks the string rules), exit 2 (no
//                 repository, or `gh` could not answer), any other exit, and
//                 an exit 3 that printed no question payload — a `certain`
//                 record and at least one `uncertain` entry, each a record
//                 naming its `role` — fail the step with ensure's own words.
//   ci-workflows  `ci-workflows.mjs ensure`, the CI selector step: which workflow
//                 files gate pull requests. Exit 0 is ok, its last output line
//                 the selection ensure printed. Exit 3 is pending, the question
//                 payload as one JSON line and then `NEED answer-ci-workflows`;
//                 nothing after it runs, the pre-flight included, until the
//                 selection is written with `ci-workflows.mjs set`. Any other
//                 exit (2: no repository, `git fetch origin` failed, or
//                 origin/main could not be read) and an exit 3 that printed no
//                 question payload — a `candidates` list, each a record
//                 naming its `path` — fail the step with ensure's own words.
//   preflight     `preflight.mjs`. A non-zero exit fails the step; the FAIL, WARN
//                 and PREFLIGHT lines of an exit 1 are printed.
//   ruleset       `.github/scripts/apply-ruleset.sh --check`, when the workspace
//                 checks a ruleset spec in. Exit 3 is `drift` (the diff is the
//                 output), exit 2 or anything else `unanswered`; neither stops
//                 the run — reconciling is a write to the gate and the
//                 maintainer's.
//   tier-roles    `tier-roles.mjs --check --in-flight <B>`. <B> is `--in-flight`
//                 when given, else the In-flight bound's default
//                 (IN_FLIGHT_DEFAULT in phase0-receipt.mjs). A notice
//                 tier-roles prints on a pass is part of
//                 the step's output.
//   recursion-depth  omp's `task.maxRecursionDepth`, read live with `omp config get
//                 task.maxRecursionDepth --json`, straight after tier-roles. A
//                 value of 2 or more, or a negative one (omp's unlimited), is ok.
//                 0 or 1 fails: a `fleet-review-runner` dispatched at depth 1
//                 cannot spawn its specialists or refuters at depth 2. So does
//                 a value that is no integer. Either failure prints a `NEED`
//                 line for the maintainer to set it once in omp config; the run
//                 never writes it. A value that cannot be read fails too, naming
//                 the cause with no `NEED`: a gate that cannot read the setting
//                 cannot certify it, and setting it would not cure the read.
//                 Like `alarm`, it is re-run on resume.
//   effort-cap    omp's `task.capEffortAtParent`, read the same way, straight
//                 after recursion-depth. Only `false` is ok. `true` fails: omp
//                 then caps a subagent at its spawner's thinking level, so
//                 review specialists run at the runner's, and nothing reports
//                 it. The failure prints a `NEED` line for the maintainer to
//                 turn it off; the run never writes it. A value that cannot be
//                 read or is no boolean fails too, naming the cause, and an omp
//                 without the setting is told to upgrade. Re-run on resume.
//   metrics       `metrics-refresh.mjs`. A non-zero exit fails the step.
//   cockpit       `board.mjs serve --open` launched detached, `--spend-dir`
//                 passed through. Recorded; never fails the run.
//   rotate        `ledger.mjs rotate --session <dir>`, so that a `dead`
//                 rotation retires the names the session's transcripts show
//                 as used. Exit 2 is a refusal and fails the step.
//   catch-up      run-records.mjs's gather() copies every run archive in
//                 `.fleet/` (the previous run's, which the rotation has just
//                 filed, and any earlier one) and every review evidence file
//                 under the scratch root into `docs/metrics/runs/` and
//                 `docs/metrics/reviews/`; when that leaves main lacking a
//                 record of a run that never closed out — no
//                 `closeout.<stamp>.json` beside its ledger archive —
//                 closeout.mjs's commitAndPr() commits every file main lacks
//                 alone on `chore/run-records-<UTC date>` (lettered while
//                 taken), pushes it and opens a PR, then switches back to
//                 main. The commit skips the workspace's pre-commit and
//                 commit-msg hooks. A failure before it exists, a gather that
//                 stops part way included, moves the record files off main to
//                 `.fleet/held-records/` until `origin/main` holds them; what
//                 cannot be moved stays, and the output names why. A run that
//                 closed out leaves its records to this run's close-out, which
//                 gathers them again, so the catch-up opens no second PR
//                 carrying the same files. Before the
//                 reclaim, so a close-out that never ran loses nothing: the
//                 reclaim keeps a merged PR's evidence until main holds it.
//                 Recorded, and never fails the run but for a checkout it
//                 could not switch back to main; what it could not commit,
//                 the close-out gathers again, and its output names the
//                 command that failed and how far the flow got — a branch
//                 pushed with no PR included.
//   reclaim       `reclaim-scratch.mjs --root <scratch> --after-rotate --apply`,
//                 then `reclaim-scratch.mjs --siblings --root <scratch> --apply`
//                 for the other keys under the scratch parent, which runs
//                 whatever the first answered. What either receipt's failed[]
//                 names is listed, and so, from the sibling pass's receipt, is
//                 each key removed and each kept with nothing modified within
//                 7 days, with its reason. Recorded; never fails the run.
//   evict         `evict.mjs --after-rotate --apply`, straight after the
//                 reclaim: the claim trees idle past evict.mjs's bound lose
//                 their installed dependencies. A non-zero exit, and each
//                 tree its receipt's failed[] names, is listed. Recorded;
//                 never fails the run.
//   recipe        `derive-testcmd.sh . install`, `. check` and `. test`, each
//                 `--at origin/main` (recipe-read.mjs, which the settle wakes of
//                 fleet-event.mjs read the cache through as well). Any read
//                 exiting neither 0 nor 1 — exit 3, a tool the reader could not
//                 run, or any other failure — fails the step whatever the other
//                 reads answered: deriving would not help. Otherwise any
//                 exiting 1 is a cache with nothing valid in it: pending,
//                 `NEED derive-recipe`. All three exiting 0, it reads
//                 `derive-testcmd.sh . onDemand` too, the advisory inventory:
//                 `null` is a cache that predates it (or holds a malformed
//                 one), pending, `NEED derive-recipe-ondemand <commit>`,
//                 `<commit>` the one `origin/main` resolves to — unless
//                 `.fleet/recipe-ondemand-attempt` already holds that commit,
//                 the mark a failed migration derivation leaves, which is ok
//                 with a note, as is a mark that cannot be read. Any other
//                 answer is ok: a failed read of advice is a note, never a
//                 refusal.
//   fold-in       every Owned PR (owned-pr.mjs: open, not a draft, authored by
//                 the login `gh api user` answers to) that no carried ledger
//                 row names gets a `#<pr>` row from `ledger.mjs row`, closing an
//                 issue or not (the tick queues its review off it). A PR that
//                 is not owned gets no row and no line, whatever it closes. A
//                 login read that fails fails the step.
//   stranded      `stranded.mjs`. A `resume` entry whose ticket has no ledger row
//                 yet is pending: `NEED resume #<n> <worktree> <branch>`. A
//                 `report` entry is printed as `report #<n> — <why>`, and the step
//                 stays ok: it covers the claims a dead run left under
//                 `in-progress`, and every implementer claim on the disk whose
//                 open issue holds no `in-progress` label and no open PR, whatever
//                 `prior` says and whatever the ledger holds. Resuming a claim
//                 writes its row, so a re-run after the dispatch finds the need met.
//   shortlist     `shortlist.mjs`. A non-zero exit fails the step.
//
// THE RECEIPT is `.fleet/phase0.json` (resolved through fleet-dir.mjs, so a
// worktree and the main checkout name one file):
//
//   { run, session, scratch, inFlight, spendDir, baselineCell, merge,
//     pluginVersion, handover, omp, steps: { <name>: { status, at, output } } }
//
// `status` is ok, pending, failed, drift or unanswered; `at` an ISO time;
// `output` the step's own words — the refusal for a failure, the NEED lines for
// a pending step. Every step name is always present: one not yet run is
// `pending`. `run` is the `at` that `ledger.mjs rotate` wrote into the
// controller record in `.fleet/heartbeat.json`, null until the rotation has
// run. `session` is the session directory, from `--session` or
// `PI_ARTIFACTS_DIR`. `scratch` is what `scratch-root.mjs` prints. `inFlight`
// is the In-flight bound this run used and `spendDir` the `--spend-dir` its
// cockpit was given, null for none. A resume that does not name one keeps what
// its receipt records, so the command the alarm gives a restarted controller,
// which carries neither flag, changes neither; a receipt that records no
// `inFlight` gives the default.
// A receipt written before the Objective retired may record an `objective`;
// a resume reads it without comment, compares it with nothing and writes none.
// `baselineCell` is the run's Baseline Cell, the Cell every Pull dispatches and the
// quality floor reads, worked out once, when the receipt is written: `--baseline-cell` when it is valid
// (a Cell with an implementer definition), else the value saved in
// `.fleet/baseline-cell.json`, else `task-<level>`, <level> the level suffix of
// the operator's omp `modelRoles.task`, an omp abbreviation of a level (`:med`)
// counting as the full level it runs at (task-role-baseline.mjs's taskRoleBaseline;
// always the `task` role, never `default`), read only when neither of the first
// two gives a Cell. A role whose level cannot form a Cell — `auto`, no suffix,
// no `task-<level>` implementer definition, an absent role, an `omp` that
// cannot be read — gives `task-high` and a notice saying why. A valid argument
// is saved and binds every later run until a run names another; there is no
// reset flag, and deleting `.fleet/baseline-cell.json` is the way back to the
// role-derived Cell. Phase 0 never refuses a Baseline Cell argument or
// saved value and never asks about it: an invalid argument is a notice, is not
// saved, and the run goes on to the saved value; an invalid saved value is a
// notice, the run uses the role-derived Cell and the file is left as it is;
// implementer definitions that cannot be listed are a notice naming that as the
// cause. A Baseline Cell the install cannot run, a derived one included, is
// replaced for the run by the nearest level of its role the install runs and
// has a definition for (baseline-cell.mjs's defaultCellOf), a notice naming
// both Cells, a saved value unchanged. Every phase 0 prints the Baseline Cell it runs and where it
// came from. A resumed receipt keeps its `baselineCell` — `slow-high` when it
// records none, even after the `task` role's level changes — for the
// rest of the run; a valid argument is still saved, and a notice says it applies from the
// next run. A resumed receipt recording a value that is no Cell exits 3 naming it.
// `merge` is whether the run's merge bot merges: `false` under `--no-merge`,
// `true` under `--merge` or with neither (MERGE_DEFAULT in
// phase0-receipt.mjs). `--merge` and `--no-merge` together exit 2. It is
// fixed for the run: a resumed receipt keeps the one it
// records — `true` when it records none — and a resume that names the other
// one exits 2 naming both, leaving the receipt as it was. A resumed receipt
// recording a value that is not a boolean exits 3 naming it. The tick reads
// it from this receipt and from no flag of its own.
// `pluginVersion` is the version the pin recorded, null when it recorded
// none; a resumed receipt keeps it.
//
// `handover` is `{ pid, lstart }` of the controller process this run was last
// handed to, null when the rotation wrote no controller record: the `rotate`
// step sets it, and after a restart a call that exits 0 moves it on.
//
// `omp` is `{ pid, lstart }` of the omp process above the latest call, null
// when none is found or the process table cannot be read. The Label map and CI
// selector writers read it while `rotate` is not yet `ok`: it is how they tell
// this phase 0's answers from another session's over a dead run's record.
//
// RESUMABLE. A re-run reads the receipt. It continues it — skipping every `ok`
// step but `alarm`, `recursion-depth`, `effort-cap` and, after a restart,
// `cockpit`, and re-running the rest — only when
// its `run` equals the `at` the controller record holds now AND its `session`
// equals this run's session. That comparison alone does not separate two runs
// before the new run's rotation: the record still carries the previous run's
// `at` until `ledger.mjs rotate` writes the next, so the previous run's receipt
// still matches it, and a re-run that trusted `run` alone would skip `rotate`.
// The session rule closes a new session. `alarm` is re-run on every invocation,
// `ok` or not: it proves something about the omp running this invocation, and
// a resumed receipt may have been written under another. So is
// `recursion-depth`: the setting can be lowered, or an omp upgrade can change
// its default, after the pass was recorded, and the read is cheap; `effort-cap`
// for the same reason. A receipt of any other run (a `run` that is set and does
// not match, or a different session) is held as `phase0.previous.json`, where
// `closeout.mjs finish` also leaves a finished run's receipt, and the script starts at `alarm`; this run's own
// receipt is written at `phase0.json` after every step. A receipt whose
// rotation has not run is simply overwritten: every step before `rotate` is
// idempotent and is re-run on every invocation until the rotation has run.
//
// A RESTARTED CONTROLLER. omp can be restarted with its session kept: the run
// is the same one, and the members it dispatched outlive the process, so it is
// resumed, never rotated. Every resume first runs `ledger.mjs adopt`, before
// any step; a refusal exits 3 with its words, the receipt and the controller
// record as they were. A receipt that has no `handover` gains one with the
// adoption, so a call that dies after it still leaves the restart on record.
// While the record names a process other than `handover`, `cockpit` runs again,
// and the run's `NEED rearm-watchers` and `NEED census` lines are printed, on every call up
// to and including the first that exits 0. They name the work a restart leaves
// to the controller and change no exit code. `pin` is not re-run: the pin
// holds the run to the instruments it began with.
//
// THE ROTATION FILES THE PREVIOUS RUN'S RECEIPT. The `rotate` step takes this
// run's partial receipt off disk, puts the held one back at `phase0.json` and
// runs `ledger.mjs rotate`, which archives it as `phase0.<UTC stamp>.json`
// beside `ledger.<UTC stamp>.md`, one stamp for both. A rotation that refused
// leaves it held for the next attempt; one that archived the ledger and not
// the receipt files it under a stamp of this script's own. A rotation that
// writes no controller record (the ledger finds no omp above itself) leaves
// `run` null; a receipt whose `rotate` step is `ok` is then resumed on the
// session alone.
//
// A step that fails stops the script; so does a pending one — nothing after
// the Label map or the CI selector may run before they are written, nothing
// after the recipe before it is proven, and the shortlist waits for the
// stranded claims. The steps after it stay `pending` in the receipt.
//
// A `session <dir> (from --session|PI_ARTIFACTS_DIR)` line first on stdout,
// then one `phase0: <step>: <status> …` line per step, a step's further
// output indented under it when there is any, and the `NEED` lines last.
// Exit 0 every step ok, or `drift`/`unanswered` — advice the run goes on past;
// 2 a usage error; 3 a step failed, or the run could not start or record itself
// (the scratch root, the controller record and its adoption, the receipt); 4 a
// step needs the controller — dispatch what the NEED line names, then run this
// again.
//
// Zero deps: node builtins and sibling scripts only.

import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { makeDie, defineFlags, isDigits } from "./arg.mjs";
import { alarmFile } from "./controller-alarm.mjs";
import { commitAndPr } from "./closeout.mjs";
import { ownClosingIssues } from "./closing-refs.mjs";
import { FleetDirUnresolvable, fleetFile } from "./fleet-dir.mjs";
import { readState, stateFileIn } from "./fleet-state.mjs";
import { ghHost } from "./gh-host.mjs";
import { gitEnv } from "./git-env.mjs";
import { requireMainCheckout } from "./main-checkout.mjs";
import { isCLI } from "./is-cli.mjs";
import { GH_LOGIN_ARGS, isOwnedPr, loginOf, ownershipReadable } from "./owned-pr.mjs";
import { CELL, DEFAULT_BASELINE_CELL, RECEIPT, RECEIPT_HELD, archiveStamp, receiptArchiveName, rowNums } from "./ledger-grammar.mjs";
import { ancestry, controllerOf, processSource, ProcUnreadable } from "./proc.mjs";
import { IN_FLIGHT_DEFAULT, MERGE_DEFAULT, OBJECTIVE_RETIRED_NOTICE } from "./phase0-receipt.mjs";
import { defaultCellOf, definedCells, isBaselineCell, readInstall, readSavedBaseline, resolveBaselineCell, saveBaseline } from "./baseline-cell.mjs";
import { taskRoleBaseline } from "./task-role-baseline.mjs";
import { readRecipe } from "./recipe-read.mjs";
import { OMP_READ_TIMEOUT_MS, RECURSION_DEPTH_KEY, EFFORT_CAP_KEY, effortCapVerdict, readOmpConfigValue, readSetting, recursionDepthVerdict } from "./tier-roles.mjs";
import { gather, holdRecords, recordChanges, refusedLine, unclosedRecords } from "./run-records.mjs";

const NAME = "phase0";
const SCRIPTS = dirname(fileURLToPath(import.meta.url));
const MAX_BUFFER = 64 * 1024 * 1024;
const isRecord = (x) => x !== null && typeof x === "object" && !Array.isArray(x);
const NETWORK_TIMEOUT_MS = 120_000;
const PR_LIMIT = 1000;
// The tail of a child's output is the part that says why it stopped.
const OUTPUT_MAX = 16_000;
const RULESET_SPEC = join(".github", "rulesets", "main.json");
const RULESET_CHECK = join(".github", "scripts", "apply-ruleset.sh");

const script = (name) => join(SCRIPTS, name);

function how(r) {
  if (r.error) return r.error.code ?? r.error.message;
  if (r.signal) return `killed by ${r.signal}`;
  return `exit ${r.status}`;
}

const trimmed = (s) => String(s ?? "").trim();
const lines = (s) => trimmed(s).split("\n").filter((l) => l.trim() !== "");

/**
 * Runs a child to completion from `cwd`. `status` is the exit status, null
 * when the child never ran or was killed (`how` says which); `text` is its
 * stdout then stderr, trimmed.
 */
function run(cmd, args, { cwd, env, timeoutMs } = {}) {
  const r = spawnSync(cmd, args, {
    cwd, encoding: "utf8", maxBuffer: MAX_BUFFER, env: gitEnv(env), timeout: timeoutMs,
  });
  const stdout = trimmed(r.stdout);
  const stderr = trimmed(r.stderr);
  return { status: r.error ? null : r.status, stdout, stderr, text: [stdout, stderr].filter(Boolean).join("\n"), how: how(r) };
}

const node = (name, args, opts) => run(process.execPath, [script(name), ...args], opts);
const sh = (name, args, opts) => run("sh", [script(name), ...args], opts);

const ok = (output) => ({ status: "ok", output });
const failed = (output) => ({ status: "failed", output });
const withText = (head, r) => (r.text ? `${head}\n${r.text}` : head);
const refusal = (what, r) => failed(withText(`${what} ${r.how}`, r));

// ── the steps ────────────────────────────────────────────────────────────────

function branch({ cwd }) {
  const r = run("git", ["symbolic-ref", "-q", "HEAD"], { cwd });
  if (r.status === 0 && r.stdout === "refs/heads/main") return ok("HEAD is refs/heads/main");
  const now = r.status === 0 ? r.stdout : r.status === 1 ? "detached" : `unreadable (${r.how})`;
  return failed(`HEAD is ${now}, not refs/heads/main — switch the checkout to main before the run starts`);
}

function fastForward({ cwd }) {
  const fetch = run("git", ["fetch", "origin"], { cwd, timeoutMs: NETWORK_TIMEOUT_MS });
  if (fetch.status !== 0) return refusal("git fetch origin failed:", fetch);
  const count = run("git", ["rev-list", "--count", "main..origin/main"], { cwd });
  if (count.status !== 0 || !isDigits(count.stdout)) return refusal("git rev-list --count main..origin/main failed:", count);
  const behind = Number(count.stdout);
  if (behind === 0) return ok("main is level with origin/main");
  const merge = run("git", ["merge", "--ff-only", "origin/main"], { cwd });
  if (merge.status !== 0) return refusal("git merge --ff-only origin/main failed:", merge);
  return ok(`fast-forwarded ${behind} commits to origin/main`);
}

function pin({ cwd, fleetDir, receipt }) {
  const r = sh("instruments.sh", ["--pin"], { cwd });
  if (r.status !== 0) return refusal("instruments.sh --pin failed:", r);
  receipt.pluginVersion = pinnedVersion(fleetDir);
  // `instruments: pinned <digest> over <kind> <root> (version <v>)`
  const m = /^instruments: pinned [0-9a-f]+ over (.+)$/m.exec(r.stderr);
  return ok(`instruments pinned: ${m ? m[1] : r.stderr || "?"}`);
}

// The `version=` line of the pin `instruments.sh --pin` just wrote, or null
// when it wrote none or the file cannot be read.
export function pinnedVersion(fleetDir) {
  let text;
  try {
    text = readFileSync(join(fleetDir, "instruments.sha"), "utf8");
  } catch {
    return null;
  }
  const m = /^version=(\S+)$/m.exec(text);
  return m === null ? null : m[1];
}

function baseline({ cwd }) {
  const r = node("main-checkout.mjs", ["--record"], { cwd });
  if (r.status !== 0) return refusal("main-checkout.mjs --record refused:", r);
  return ok("main-checkout baseline recorded");
}

function labels({ cwd }) {
  const r = node("label-map.mjs", ["ensure"], { cwd });
  if (r.status === 0) return ok(`label-map.mjs ensure: ${lines(r.stdout).at(-1) ?? "no output"}`);
  if (r.status !== 3) return failed(withText(`label-map.mjs ensure ${r.how}`, r));
  // The payload is the controller's question, read off the step's output, so
  // it travels as one line: a pretty-printed one would split across lines.
  let payload;
  try {
    payload = JSON.parse(r.stdout);
  } catch {
    payload = null;
  }
  const question = isRecord(payload) && isRecord(payload.certain) && Array.isArray(payload.uncertain) &&
    payload.uncertain.length > 0 && payload.uncertain.every((entry) => isRecord(entry) && typeof entry.role === "string");
  if (!question) return failed(withText(`label-map.mjs ensure ${r.how} printed no question payload`, r));
  return { status: "pending", output: [JSON.stringify(payload), "NEED answer-label-map"].join("\n") };
}

function ciWorkflows({ cwd }) {
  const r = node("ci-workflows.mjs", ["ensure"], { cwd });
  if (r.status === 0) return ok(`ci-workflows.mjs ensure: ${lines(r.stdout).at(-1) ?? "no output"}`);
  if (r.status !== 3) return failed(withText(`ci-workflows.mjs ensure ${r.how}`, r));
  // The payload is the controller's question, read off the step's output, so
  // it travels as one line, as the Label map's does.
  let payload;
  try {
    payload = JSON.parse(r.stdout);
  } catch {
    payload = null;
  }
  const question = isRecord(payload) && Array.isArray(payload.candidates) && payload.candidates.length > 0 &&
    payload.candidates.every((entry) => isRecord(entry) && typeof entry.path === "string");
  if (!question) return failed(withText(`ci-workflows.mjs ensure ${r.how} printed no question payload`, r));
  return { status: "pending", output: [JSON.stringify(payload), "NEED answer-ci-workflows"].join("\n") };
}

function preflight({ cwd }) {
  const r = node("preflight.mjs", [], { cwd });
  if (r.status !== 0) {
    // Exit 1 is a row that failed, and its FAIL, WARN and PREFLIGHT lines are
    // the report; exit 2 is a script that could not run, whose own words are
    // all there is, as are an exit 1 that printed none of those lines.
    const fails = r.status === 1 ? lines(r.text).filter((l) => /^(FAIL|WARN|PREFLIGHT)/.test(l)) : [];
    const keep = fails.length > 0 ? fails : lines(r.text);
    return failed([`preflight.mjs ${r.how}`, ...keep].join("\n"));
  }
  return ok(`preflight.mjs passed (${lines(r.stdout).at(-1) ?? "no output"})`);
}

function ruleset({ cwd }) {
  if (!existsSync(join(cwd, RULESET_SPEC))) return ok(`no ruleset spec at ${RULESET_SPEC} — nothing to check`);
  const r = run("bash", [join(cwd, RULESET_CHECK), "--check"], { cwd, timeoutMs: NETWORK_TIMEOUT_MS });
  if (r.status === 0) return ok("the live gate matches the ruleset spec");
  if (r.status === 3) return { status: "drift", output: withText("the live gate differs from the ruleset spec", r) };
  return { status: "unanswered", output: withText(`apply-ruleset.sh --check could not answer (${r.how})`, r) };
}

function tierRoles({ cwd, receipt }) {
  const r = node("tier-roles.mjs", ["--check", "--in-flight", String(receipt.inFlight)], { cwd });
  if (r.status !== 0) return refusal("tier-roles.mjs --check failed:", r);
  return ok(withText(`every tier route resolves (in-flight bound ${receipt.inFlight})`, r));
}

// A step on one omp setting, read live through the merged `omp config get` the
// tier-roles step reads through, and worded by `verdict`. A read that throws, or
// that omp does not answer in OMP_READ_TIMEOUT_MS, is a `readSetting` result the
// verdict words, not a crash and not a hang.
function settingGate(key, verdict) {
  const v = verdict({ read: readSetting(() => readOmpConfigValue(key, { timeout: OMP_READ_TIMEOUT_MS })) });
  return v.ok ? ok(v.line) : failed(v.lines.join("\n"));
}

// omp's `task.maxRecursionDepth`. Below 2 the step fails and holds the run: a
// review runner dispatched at depth 1 cannot spawn its specialists or
// refuters.
const recursionDepth = () => settingGate(RECURSION_DEPTH_KEY, recursionDepthVerdict);

// omp's `task.capEffortAtParent`. Anything but `false` fails the step and holds
// the run.
const effortCap = () => settingGate(EFFORT_CAP_KEY, effortCapVerdict);

function metrics({ cwd }) {
  const r = node("metrics-refresh.mjs", [], { cwd });
  if (r.status !== 0) return refusal("metrics-refresh.mjs failed:", r);
  return ok(withText("metrics-refresh.mjs ran", r));
}

function cockpit({ cwd, spendDir }) {
  const args = [script("board.mjs"), "serve", "--open", ...(spendDir ? ["--spend-dir", spendDir] : [])];
  let child;
  try {
    child = spawn(process.execPath, args, { cwd, detached: true, stdio: "ignore", env: gitEnv() });
  } catch (e) {
    return ok(`not launched: ${e.message}`);
  }
  // A launch that fails does so after this returns; nobody reads the event.
  child.on("error", () => {});
  child.unref();
  return ok(child.pid === undefined ? "not launched" : `launched board.mjs serve, pid ${child.pid}`);
}

function rotate(ctx) {
  // This run's own partial receipt is off disk while the rotation runs, so the
  // archive cannot file it under the previous run's stamp. What the rotation
  // finds beside the ledger is the previous run's receipt, held since startup.
  rmSync(ctx.receiptPath, { force: true });
  const restored = existsSync(ctx.held);
  if (restored) renameSync(ctx.held, ctx.receiptPath);
  const r = node("ledger.mjs", ["rotate", "--session", ctx.receipt.session], { cwd: ctx.cwd });
  if (restored && existsSync(ctx.receiptPath)) {
    // Not archived. After a refusal it waits, held, for the next attempt; after
    // a rotation that moved the ledger and not the receipt it is filed here,
    // unless that name is taken.
    const filed = join(ctx.fleetDir, receiptArchiveName(archiveStamp()));
    renameSync(ctx.receiptPath, r.status === 0 && !existsSync(filed) ? filed : ctx.held);
  }
  if (r.status !== 0) return refusal("ledger.mjs rotate refused:", r);
  const { controller } = readState(stateFileIn(ctx.fleetDir), NAME);
  ctx.receipt.run = controller?.at ?? null;
  ctx.receipt.handover = processOf(controller);
  const head = ctx.receipt.run === null ? "ledger rotated; no omp process above this run, so no controller record — a re-run is keyed on the session alone" : `ledger rotated, run ${ctx.receipt.run}`;
  // What rotate says on stderr is the only account of rows it did not carry
  // and a receipt it could not archive.
  return ok([head, ...lines(r.stderr).map((l) => l.trim())].join("\n"));
}

// The previous runs' archives and the review evidence in scratch, committed on
// a branch of their own when main lacks a record of a run that never closed
// out. A run that closed out leaves its records to the next close-out, this
// run's, which gathers everything again, so committing them here too would
// open a second PR carrying the same files. The work tree may hold the metrics
// refresh's rows, which the commit leaves out, so the branch is cut from the
// main the fast-forward just brought level and is not rebased.
function catchUp({ cwd, fleetDir, scratch }) {
  const git = (args, timeoutMs) => run("git", args, { cwd, timeoutMs });
  const hold = () => holdRecords({ git, cwd, fleetDir, tsvs: [] });
  let gathered;
  try {
    gathered = gather({ git, cwd, fleetDir, scratch });
  } catch (e) {
    return ok([`not gathered: ${e.message} — the close-out gathers them`, ...hold()].join("\n"));
  }
  const records = recordChanges(git, cwd);
  if (records.error) return ok([...gathered, `not committed: ${records.error} — the close-out commits them`, ...hold()].join("\n"));
  const refused = records.refused.map(refusedLine);
  if (records.allowed.length === 0) {
    return ok([...gathered, ...refused, "nothing to catch up: main holds every run record and review evidence file"].join("\n"));
  }
  if (unclosedRecords(fleetDir, records.allowed).length === 0) {
    return ok([...gathered, ...refused, "nothing to catch up: every run whose records main lacks closed out, so this run's close-out commits them"].join("\n"));
  }
  const state = { branch: null, pr: null, pin: null, rebase: null };
  const result = commitAndPr({ cwd, fleetDir, stem: "chore/run-records-", title: "Run records: phase 0 catch-up", tsvs: [], rebase: false, state, save: () => {} });
  if (result.status === "ok") return ok([...gathered, result.output].join("\n"));
  const head = git(["symbolic-ref", "-q", "HEAD"]);
  if (head.status === 0 && head.stdout === "refs/heads/main") {
    // How far the flow got before it failed.
    const left = state.pin !== null
      ? `pushed ${state.branch} at ${state.pin}, but no PR is open for it`
      : result.committed ? `not pushed; the commit stays on the local branch ${state.branch}` : "not committed";
    return ok([...gathered, `${left}: ${result.output} — the close-out commits them`].join("\n"));
  }
  return failed([...gathered, result.output, "the checkout is not back on main — switch it to main before the run goes on"].join("\n"));
}

function reclaim({ cwd, scratch }) {
  const live = node("reclaim-scratch.mjs", ["--root", scratch, "--after-rotate", "--apply"], { cwd });
  // The sibling pass runs whatever the live sweep answered: a failure there is recorded beside it, never a reason to skip it.
  const siblings = node("reclaim-scratch.mjs", ["--siblings", "--root", scratch, "--apply"], { cwd });
  return ok([
    live.status === 0 ? "scratch reclaimed" : withText(`reclaim-scratch.mjs ${live.how}, not enforced`, live),
    ...unreclaimed("scratch root", live),
    ...(siblings.status === 0 ? unreclaimed("sibling keys", siblings, { named: true }) : [withText(`sibling keys: reclaim-scratch.mjs ${siblings.how}, not enforced`, siblings)]),
  ].join("\n"));
}

function evict({ cwd }) {
  const r = node("evict.mjs", ["--after-rotate", "--apply"], { cwd });
  return ok([
    r.status === 0 ? "idle claim trees evicted" : withText(`evict.mjs ${r.how}, not enforced`, r),
    ...unreclaimed("claim trees", r, { script: "evict.mjs", verb: "evict" }),
  ].join("\n"));
}

// A pass that exited 0 still lists in its receipt's `failed[]` what it could
// not judge or remove: each is named here, and none fails the step. So is the
// count of entries the root sweep kept because GitHub gave no usable answer
// (`unanswered`), with the first one's reason. `named`
// (the sibling pass) also names each entry the receipt's `removed[]` holds and
// each in `kept[]` whose `idle` is true: a key kept while it is still being
// written to is not news.
function unreclaimed(what, r, { script = "reclaim-scratch.mjs", verb = "reclaim", named = false } = {}) {
  if (r.status !== 0) return [];
  let receipt;
  try {
    receipt = JSON.parse(r.stdout);
  } catch (e) {
    return [`${what}: could not read ${script}'s receipt: ${e.message}`];
  }
  const { failed: entries, removed, kept, unanswered } = receipt ?? {};
  const out = [];
  if (unanswered > 0) out.push(`${what}: unanswered ${unanswered} (${kept?.find((k) => k?.unanswered)?.why})`);
  if (named) {
    if (!Array.isArray(removed) || !Array.isArray(kept)) out.push(`${what}: ${script}'s receipt holds no removed[] or kept[]`);
    else {
      out.push(...removed.map((x) => `${what}: removed ${x?.path} (${x?.reason})`));
      out.push(...kept.filter((x) => x?.idle === true).map((x) => `${what}: kept ${x.path} (${x.reason})`));
    }
  }
  if (!Array.isArray(entries)) return [...out, `${what}: ${script}'s receipt holds no failed[]`];
  return [...out, ...entries.map((x) => `${what}: could not ${verb} ${x?.path} (${x?.error})`)];
}

// The mark a failed migration derivation leaves beside the cache: the
// `origin/main` commit it failed at, so phase 0 tries once per commit.
const ONDEMAND_ATTEMPT = "recipe-ondemand-attempt";

function recipe({ cwd, fleetDir }) {
  const { state, output } = readRecipe(cwd);
  if (state === "broken") return failed(output);
  if (state === "refused") return { status: "pending", output: `${output}\nNEED derive-recipe` };
  const read = sh("derive-testcmd.sh", [".", "onDemand"], { cwd });
  if (read.status !== 0) return ok(withText(`${output}\nonDemand inventory not read: derive-testcmd.sh . onDemand ${read.how} — it is advice, so the run goes on without it`, read));
  if (lines(read.stdout).at(-1) !== "null") return ok(output);
  const at = run("git", ["rev-parse", "--verify", "origin/main^{commit}"], { cwd });
  if (at.status !== 0) return refusal("git rev-parse --verify origin/main^{commit} failed:", at);
  const mark = join(fleetDir, ONDEMAND_ATTEMPT);
  let tried = null;
  try {
    tried = trimmed(readFileSync(mark, "utf8"));
  } catch (e) {
    if (e.code !== "ENOENT") return ok(withText(`${output}\nonDemand inventory not derived: cannot read ${mark} (${e.code ?? e.message}) — it is advice, so the run goes on without it`, { text: read.stderr }));
  }
  if (tried === at.stdout) {
    return ok(withText(`${output}\nonDemand inventory not derived: the migration derivation already failed at origin/main ${at.stdout} (${mark}); a moved origin/main allows another attempt`, { text: read.stderr }));
  }
  return { status: "pending", output: withText(`${output}\nonDemand reads null: the cache predates the inventory, so it gets one migration derivation for origin/main ${at.stdout}`, { text: read.stderr }) + `\nNEED derive-recipe-ondemand ${at.stdout}` };
}

// The ledger's rows, read through `ledger.mjs read` so the ledger keeps one
// parser. `{ error }` when the read did not answer, `{ rows }` otherwise.
function ledgerRows(cwd) {
  const r = node("ledger.mjs", ["read"], { cwd });
  if (r.status !== 0) return { error: withText(`ledger.mjs read ${r.how}`, r) };
  try {
    const { rows } = JSON.parse(r.stdout);
    if (Array.isArray(rows) && rows.every((x) => typeof x === "string")) return { rows };
  } catch {
    // Falls through to the refusal below.
  }
  return { error: "ledger.mjs read printed no {rows}" };
}

const rowKey = (row) => row.split(/\s/)[0];

function foldIn({ cwd }) {
  const list = run("gh", ["pr", "list", "--state", "open", "--json", "number,closingIssuesReferences,url,author,isDraft", "--limit", String(PR_LIMIT)], {
    cwd, timeoutMs: NETWORK_TIMEOUT_MS,
  });
  if (list.status !== 0) return refusal("gh pr list failed:", list);
  let prs;
  try {
    prs = JSON.parse(list.stdout);
  } catch (e) {
    return failed(`could not parse gh pr list: ${e.message}`);
  }
  if (!Array.isArray(prs)) return failed("gh pr list did not print a JSON array");
  if (prs.length >= PR_LIMIT) return failed(`gh pr list came back at its cap of ${PR_LIMIT} — it may hold more PRs than it showed, so none is folded in`);
  // Which PRs are the fleet's to fold in is decided by the login the `gh`
  // credentials answer to. A read that failed or printed none is a refusal,
  // never "owns nothing": that would fold nothing in and say ok.
  const { host, why } = ghHost({ cwd, timeoutMs: NETWORK_TIMEOUT_MS });
  if (host === undefined) return failed(`gh ${GH_LOGIN_ARGS.join(" ")} failed: ${why}`);
  const who = run("gh", GH_LOGIN_ARGS, { cwd, env: { GH_HOST: host }, timeoutMs: NETWORK_TIMEOUT_MS });
  if (who.status !== 0) return refusal(`gh ${GH_LOGIN_ARGS.join(" ")} failed:`, who);
  const login = loginOf(who.stdout);
  if (login === null) return failed(`gh ${GH_LOGIN_ARGS.join(" ")} printed no login — which PRs are owned is unknown, so none is folded in`);
  // A null author is a PR whose account GitHub no longer has: no login of the
  // run's, so not owned. A row with no `author` key, or no draft flag, is not
  // what was asked for, and whether it is owned is unknown.
  const unreadable = prs.find((pr) => !ownershipReadable(pr));
  if (unreadable !== undefined) {
    return failed(`gh pr list answered PR #${unreadable?.number} without an author and a draft flag — whether it is owned is unknown, so none is folded in`);
  }
  const owned = prs.filter((pr) => isOwnedPr(pr, login));
  // The issues each owned PR closes in its own repository, by
  // ownClosingIssues()'s rule — another repository's reference closes none of
  // this one's — read for every one before any row is written, so one that
  // cannot be read folds nothing in.
  const closing = new Map();
  for (const pr of owned) {
    try {
      closing.set(pr, ownClosingIssues(pr.number, pr.url, pr.closingIssuesReferences ?? []));
    } catch (e) {
      return failed(`gh pr list answered PR #${pr.number} with ${e.message} — which issues it closes is unknown, so none is folded in`);
    }
  }
  const ledger = ledgerRows(cwd);
  if (ledger.error) return failed(`${ledger.error} — which PRs a carried row names is unknown`);

  // A PR a carried row names is queued by that row already, and a `row` write
  // replaces the whole line, wiping the live tokens carried on it.
  const named = new Set();
  for (const row of ledger.rows) {
    const { keyNum, pr } = rowNums(row);
    if (keyNum !== null) named.add(keyNum);
    if (pr !== null) named.add(pr);
  }
  const queued = [];
  let carried = 0;
  for (const pr of [...owned].sort((a, b) => a.number - b.number)) {
    if (named.has(pr.number)) {
      carried += 1;
      continue;
    }
    const issues = closing.get(pr);
    const closes = issues.length === 0 ? "closes no issue" : `closes ${issues.map((n) => `#${n}`).join(", ")}`;
    const w = node("ledger.mjs", ["row", String(pr.number), `PR#${pr.number} · inherited (${closes})`], { cwd });
    if (w.status !== 0) return refusal(`ledger.mjs row ${pr.number} failed:`, w);
    queued.push(`queued PR#${pr.number} for review (${closes})`);
  }
  const head = `${queued.length} PR(s) queued, ${carried} already on a carried row`;
  return ok([head, ...queued].join("\n"));
}

function stranded({ cwd }) {
  const r = node("stranded.mjs", [], { cwd });
  if (r.status !== 0) return refusal("stranded.mjs could not answer:", r);
  let verdict;
  try {
    verdict = JSON.parse(r.stdout);
  } catch (e) {
    return failed(`could not parse stranded.mjs output: ${e.message}`);
  }
  if (!Array.isArray(verdict?.claims) || !Array.isArray(verdict?.carried)) return failed("stranded.mjs printed no {claims, carried}");
  const ledger = ledgerRows(cwd);
  if (ledger.error) return failed(`${ledger.error} — which claims are already resumed is unknown`);
  const rowed = new Set(ledger.rows.map(rowKey));

  const body = [];
  const needs = [];
  for (const c of verdict.claims) {
    if (c.action !== "resume") body.push(`report #${c.n} — ${c.why}`);
    else if (rowed.has(`#${c.n}`)) body.push(`#${c.n} resumed: its ledger row is there`);
    else needs.push(`NEED resume #${c.n} ${c.worktree} ${c.branch}`);
  }
  for (const t of verdict.carried) body.push(`carried ${t.name} ${t.token} (row ${t.row ?? "none"})`);
  const head = `prior ${verdict.prior}: ${verdict.claims.length} claim(s), ${verdict.carried.length} live token(s) carried`;
  return { status: needs.length > 0 ? "pending" : "ok", output: [head, ...body, ...needs].join("\n") };
}

function shortlist({ cwd }) {
  const r = node("shortlist.mjs", [], { cwd });
  if (r.status !== 0) return refusal("shortlist.mjs refused:", r);
  return ok("shortlist built");
}

// The alarm step accepts a `fleet` spelling only when the OS resolves it to
// this checkout's `.fleet/`. So the OS stats the part that must exist (the
// path itself when its last name is `.` or `..`, else the checkout holding it,
// the directory part), and then resolves that checkout through symlinks. A
// `..` after a directory that does not exist, after a file, or out of a
// directory the OS may not search is refused by that stat, though darwin's
// realpath folds `file/..` and `unsearchable/..` and `join` folds a trailing
// `..` as text; a `..` after a directory or a symlink to one resolves where
// the OS takes it; and on a case-insensitive volume a letter-case variant of
// the checkout path is the same checkout. The `.fleet` name is compared as
// given, so it works before `.fleet/` exists and `.FLEET` is another name. A
// path that is not absolute, or that the OS does not resolve, stays as given.
function fleetIdentity(path) {
  if (typeof path !== "string" || !isAbsolute(path)) return path;
  try {
    const checkout = dirname(path);
    const name = basename(path);
    statSync(name === "." || name === ".." ? path : checkout);
    return join(realpathSync.native(checkout), name);
  } catch {
    return path;
  }
}

// The controller alarm: this omp's own record that its timer is armed against
// this checkout's `.fleet/` (controller-alarm.mjs writes it at session_start).
// The record is read, not trusted: it must name this omp's pid and start time
// and this `.fleet/` — the same directory, whichever way omp and this process
// each spell the path to it. Messages print both as spelled.
function alarm({ fleetDir, omp: controller, ompUnreadable }) {
  const tail = " — restart omp";
  if (ompUnreadable !== null) return failed(`${ompUnreadable}${tail}`);
  if (controller === null) return failed(`no omp process above phase 0: the controller alarm cannot be checked${tail}`);
  const path = alarmFile(controller.pid);
  let text;
  try {
    text = readFileSync(path, "utf8");
  } catch (e) {
    if (e.code === "ENOENT") return failed(`controller alarm is not armed: ${path} does not exist${tail}`);
    return failed(`controller alarm file ${path} cannot be read (${e.code ?? e.message})${tail}`);
  }
  let rec;
  try {
    rec = JSON.parse(text);
  } catch (e) {
    return failed(`controller alarm file ${path} is not JSON (${e.message})${tail}`);
  }
  if (!isRecord(rec)) return failed(`controller alarm file ${path} is not an object${tail}`);
  const missing = ["pid", "lstart", "fleet"].filter((k) => !Object.hasOwn(rec, k));
  if (missing.length > 0) return failed(`controller alarm file ${path} lacks ${missing.join(", ")}${tail}`);
  if (rec.pid !== controller.pid) return failed(`controller alarm file ${path} names pid ${rec.pid}, but this omp is pid ${controller.pid}${tail}`);
  if (rec.lstart !== controller.lstart) return failed(`controller alarm file ${path} was written by a process started at "${rec.lstart}", but this omp started at "${controller.lstart}"${tail}`);
  if (fleetIdentity(rec.fleet) !== fleetIdentity(fleetDir)) return failed(`controller alarm file ${path} names fleet "${rec.fleet}", not ${fleetDir}${tail}`);
  return ok(`controller alarm armed: pid ${controller.pid}, ${fleetDir}`);
}

const STEPS = {
  "alarm": alarm, "branch": branch, "fast-forward": fastForward, "pin": pin, "baseline": baseline, "labels": labels, "ci-workflows": ciWorkflows,
  "preflight": preflight, "ruleset": ruleset, "tier-roles": tierRoles, "recursion-depth": recursionDepth, "effort-cap": effortCap, "metrics": metrics, "cockpit": cockpit, "rotate": rotate,
  "catch-up": catchUp, "reclaim": reclaim, "evict": evict, "recipe": recipe, "fold-in": foldIn, "stranded": stranded, "shortlist": shortlist,
};

const STEP_NAMES = Object.keys(STEPS);

// ── a restarted controller ───────────────────────────────────────────────────

// The process a controller record names, as the receipt's `handover` holds it.
const processOf = (controller) => (controller ? { pid: controller.pid, lstart: controller.lstart } : null);

// What a restart of the controller's process takes with it and no step can put
// back: the CI watcher and, unless the run merges nothing, the merge one; and
// every live member, which omp holds as parked until it is looked at.
const handoverNeeds = (merge) => [
  `NEED rearm-watchers — the controller's process was restarted, which ended ${merge ? "both watchers: re-arm the CI watcher and the ready-to-merge watcher" : "the CI watcher: re-arm it"}`,
  "NEED census — apply the Member unaccounted row of Failure handling to every live token before trusting it",
];

// ── the receipt ──────────────────────────────────────────────────────────────

// Null when there is no receipt; a receipt that is there and cannot be read or
// is not one throws, naming the file and why.
function readReceipt(path) {
  let text;
  try {
    text = readFileSync(path, "utf8");
  } catch (e) {
    if (e.code === "ENOENT") return null;
    throw new Error(`cannot read the receipt ${path} (${e.code ?? e.message}) — move it aside and re-run`);
  }
  let r;
  try {
    r = JSON.parse(text);
  } catch (e) {
    throw new Error(`the receipt ${path} is not JSON (${e.message}) — move it aside and re-run`);
  }
  if (!(isRecord(r) && isRecord(r.steps) && Object.hasOwn(r, "run") && typeof r.session === "string")) {
    throw new Error(`the receipt ${path} has no steps, run and session — move it aside and re-run`);
  }
  return r;
}

// The receipt written out in full beside `path`, for a rename to put in place.
function stageReceipt(path, receipt) {
  const tmp = `${path}.${process.pid}.tmp`;
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(tmp, `${JSON.stringify(receipt, null, 2)}\n`);
  return tmp;
}

const writeReceipt = (path, receipt) => renameSync(stageReceipt(path, receipt), path);

const capped = (s) => (s.length > OUTPUT_MAX ? `…${s.slice(-(OUTPUT_MAX - 1))}` : s);

/**
 * The run's Baseline Cell, worked out once: `{ cell, source, notices }`. A new run resolves it
 * (baseline-cell.mjs's resolveBaselineCell) off `named`, `--baseline-cell`'s value or null, the value saved in
 * `fleetDir`, the `task` role's level and what the install runs, and saves a valid argument. A resumed run keeps its receipt's
 * (`slow-high` when it records none); a valid argument is still saved, and a notice says it applies from the
 * next run. Never refuses and never asks: what it has to say is a notice.
 */
function baselineCellOf({ resumed, previous, named, fleetDir }) {
  const { cells: defined, why: unlisted } = definedCells();
  const saved = readSavedBaseline(fleetDir, defined);
  const save = (cell) => {
    try {
      saveBaseline(fleetDir, cell);
      return null;
    } catch (e) {
      return `could not save ${cell} as the Baseline Cell (${e.code ?? e.message}): it binds this run only`;
    }
  };
  let result;
  if (resumed) {
    const cell = previous.baselineCell ?? DEFAULT_BASELINE_CELL;
    result = { cell, source: "this run's receipt", notices: [] };
    if (named !== null && !isBaselineCell(named, defined)) {
      result.notices.push(`--baseline-cell ${JSON.stringify(named)} is not a Cell with an implementer definition: ignored, and not saved`);
    } else if (named !== null && !(saved.state === "ok" && saved.cell === named)) {
      const failed = save(named);
      result.notices.push(failed ?? `--baseline-cell ${named} is saved and applies from the next run: this run keeps ${cell}, as its receipt records`);
    }
  } else {
    // What the install runs is read live; a read that fails leaves the configured Cell.
    const { install } = readInstall();
    const resolved = resolveBaselineCell({
      arg: named, saved, defined,
      derive: () => taskRoleBaseline({ defined, listed: unlisted === null }),
      substitute: (cell) => defaultCellOf(install, cell),
    });
    result = { cell: resolved.cell, source: resolved.source, notices: resolved.notices };
    if (resolved.save !== null) {
      const failed = save(resolved.save);
      if (failed !== null) result.notices.push(failed);
    }
  }
  // Listed first: the notices after it blame a value for what is the install's.
  if (unlisted !== null) result.notices.unshift(`the implementer definitions cannot be listed (${unlisted}): no Cell counts as having one, so this run takes no --baseline-cell or saved value`);
  return result;
}

function main() {
  const die = makeDie(NAME);
  const F = defineFlags(die, {
    flags: {
      session: "value", "in-flight": "value", objective: "value", "baseline-cell": "value", merge: "bool", "no-merge": "bool",
      "spend-dir": "value",
    },
  });
  F.sweep();
  F.stray();
  const absent = (name) => F.arg(name) === null;
  // The session directory: --session, else PI_ARTIFACTS_DIR, which omp exports
  // to its Python eval kernel and that kernel's children — not to the bash
  // tool. Never a guess at the newest session for this cwd: a concurrent
  // session in the same cwd can be newer.
  const given = F.arg("session");
  const fromEnv = process.env.PI_ARTIFACTS_DIR || null;
  if (given === null && fromEnv === null) {
    die("no session directory: pass --session <dir>, or run phase 0 from a Python eval cell (PI_ARTIFACTS_DIR); the bash tool's environment carries none");
  }
  const source = given === null ? "PI_ARTIFACTS_DIR" : "--session";
  const session = resolve(given ?? fromEnv);
  // A session is named by its transcript, `<session>.jsonl`, beside the
  // directory: an existing directory with none beside it — the one holding
  // every session of a checkout, say — names no session. The directory itself
  // may not exist yet: omp creates it when the session's first subagent writes
  // there.
  const transcript = existsSync(`${session}.jsonl`);
  try {
    if (!statSync(session).isDirectory()) die(`${source} ${session} is not a directory`);
    if (!transcript) die(`${source} ${session} has no ${session}.jsonl beside it, so it names no session`);
  } catch (e) {
    if (e.code === undefined) throw e;
    if (e.code !== "ENOENT") die(`${source} ${session} is not readable (${e.code})`);
    if (!transcript) die(`${source} ${session} does not exist, and no ${session}.jsonl beside it names a session`);
  }
  const positive = (name) => {
    const n = F.numArg(name);
    if (n !== null && n < 1) die(`--${name} needs a positive number, got ${n}`);
    return n;
  };
  const inFlightNamed = positive("in-flight");
  if (F.arg("objective") !== null) process.stderr.write(`${NAME}: ${OBJECTIVE_RETIRED_NOTICE}\n`);
  if (F.has("merge") && F.has("no-merge")) die("--merge and --no-merge are alternatives, not a pair");
  const mergeNamed = F.has("no-merge") ? false : F.has("merge") ? true : null;
  const spendDirNamed = absent("spend-dir") ? null : resolve(F.arg("spend-dir"));

  let fleetDir;
  try {
    fleetDir = fleetFile(null);
  } catch (e) {
    if (!(e instanceof FleetDirUnresolvable)) throw e;
    die(e.message);
  }
  // Every step runs in the main checkout's work tree — a submodule's own folder, not its git dir. The run's files
  // (`fleetDir`) stay in the workspace, which parts from the work tree for a submodule.
  const main = requireMainCheckout();
  if (!main.ok) die(main.why);
  const cwd = main.root;
  const root = node("scratch-root.mjs", [], { cwd });
  if (root.status !== 0) {
    process.stderr.write(`${NAME}: scratch-root.mjs ${root.how}\n${root.text}\n`);
    process.exitCode = 3;
    return;
  }
  const scratch = root.stdout;

  const receiptPath = join(fleetDir, RECEIPT);
  const held = join(fleetDir, RECEIPT_HELD);
  const state = readState(stateFileIn(fleetDir), NAME);
  if (state.degraded) {
    // The record decides whether a receipt is the previous run's, and a record
    // that could not be read says nothing about that.
    process.stderr.write(`${NAME}: ${stateFileIn(fleetDir)} ${state.degraded} — repair it so the controller record is intact; a receipt is not set aside on a record that could not be read\n`);
    process.exitCode = 3;
    return;
  }
  const record = state.controller;
  const now = new Date().toISOString();
  let previous;
  try {
    previous = readReceipt(receiptPath);
  } catch (e) {
    // A receipt that is there and cannot be used may record a rotation already
    // done; starting over would run it a second time.
    process.stderr.write(`${NAME}: ${e.message}\n`);
    process.exitCode = 3;
    return;
  }
  // A receipt belongs to a rotated run when the rotation wrote a controller
  // record it can be keyed on, or, when it wrote none, when its rotation is
  // recorded `ok`. Either way it is this run's only if the record now holds
  // the `at` it names and the session is the same.
  const rotated = previous !== null && (previous.run !== null || previous.steps.rotate?.status === "ok");
  const resumed = rotated && previous.run === (record?.at ?? null) && previous.session === session;
  // The merge switch is fixed for the run: a resumed receipt's stands, and
  // one that records none resumes as merge. One recording anything but a
  // boolean is refused, never read as merge.
  if (resumed && previous.merge !== undefined && typeof previous.merge !== "boolean") {
    process.stderr.write(`${NAME}: this run's receipt ${receiptPath} records merge ${JSON.stringify(previous.merge)}, which is not true or false — set it to the value this run began with and re-run\n`);
    process.exitCode = 3;
    return;
  }
  const keptMerge = resumed ? previous.merge ?? MERGE_DEFAULT : null;
  if (keptMerge !== null && mergeNamed !== null && mergeNamed !== keptMerge) {
    const flag = (m) => (m ? "--merge" : "--no-merge");
    die(`${flag(mergeNamed)}: this run's receipt ${receiptPath} records ${keptMerge ? "merge" : "no-merge"}, fixed for the run — run phase 0 again without ${flag(mergeNamed)}, or with ${flag(keptMerge)}`);
  }
  const merge = keptMerge ?? mergeNamed ?? MERGE_DEFAULT;
  const inFlight = inFlightNamed ?? (resumed ? previous.inFlight : null) ?? IN_FLIGHT_DEFAULT;
  const spendDir = spendDirNamed ?? (resumed ? previous.spendDir : null) ?? null;
  // The Baseline Cell is fixed for the run too: a resumed receipt's stands, and one that records none
  // resumes as `slow-high`. One recording anything but a Cell is refused. It never refuses and never asks
  // otherwise: what it has to say is a notice.
  if (resumed && previous.baselineCell !== undefined && !(typeof previous.baselineCell === "string" && CELL.test(previous.baselineCell))) {
    process.stderr.write(`${NAME}: this run's receipt ${receiptPath} records the Baseline Cell ${JSON.stringify(previous.baselineCell)}, which is not a Cell — set it to the Cell this run began with and re-run\n`);
    process.exitCode = 3;
    return;
  }
  const cannotWrite = (e) => {
    process.stderr.write(`${NAME}: cannot write ${receiptPath}: ${e.message}\n`);
    process.exitCode = 3;
  };
  // A resumed run may be in a new controller process: `ledger.mjs adopt` moves
  // the record to it. `handover` is the process this run was last handed to —
  // for a receipt that names none, the one the record named before the
  // adoption — and while the record names another, the controller has work the
  // receipt cannot show as done.
  let handover = null;
  let current = null;
  let restarted = false;
  if (resumed) {
    handover = previous.handover ?? processOf(record);
    // Once the record is moved, only the receipt can still name the process
    // before it. A receipt that does not is written out with it ahead of the
    // adoption, where a full disk stops the call with nothing moved, and put in
    // place after it, so a refusal never touches the receipt.
    let staged = null;
    if (!previous.handover && handover !== null) {
      try {
        staged = stageReceipt(receiptPath, { ...previous, handover });
      } catch (e) {
        cannotWrite(e);
        return;
      }
    }
    const adopt = node("ledger.mjs", ["adopt"], { cwd });
    if (adopt.status !== 0) {
      if (staged !== null) rmSync(staged, { force: true });
      process.stderr.write(`${NAME}: ledger.mjs adopt ${adopt.how}\n${adopt.text}\n`);
      process.exitCode = 3;
      return;
    }
    if (staged !== null) {
      try {
        renameSync(staged, receiptPath);
      } catch (e) {
        cannotWrite(e);
        return;
      }
    }
    current = processOf(readState(stateFileIn(fleetDir), NAME).controller);
    restarted = handover !== null && current !== null && (current.pid !== handover.pid || current.lstart !== handover.lstart);
  }
  const baseline = baselineCellOf({ resumed, previous, named: F.arg("baseline-cell"), fleetDir });
  if (rotated && !resumed) {
    if (existsSync(held)) {
      process.stderr.write(`${NAME}: cannot hold the previous run's receipt for the rotation: ${held} already holds another\n`);
      process.exitCode = 3;
      return;
    }
    renameSync(receiptPath, held);
  }

  const pluginVersion = resumed && typeof previous.pluginVersion === "string" ? previous.pluginVersion : null;
  // The omp process above this call: the alarm checks it, and the receipt names it.
  let omp = null;
  let ompUnreadable = null;
  try {
    const source = processSource();
    omp = controllerOf(source, ancestry(source));
  } catch (e) {
    if (!(e instanceof ProcUnreadable)) throw e;
    ompUnreadable = e.message;
  }
  const receipt = { run: resumed ? previous.run : null, session, scratch, inFlight, spendDir, baselineCell: baseline.cell, merge, pluginVersion, handover, omp, steps: {} };
  for (const name of STEP_NAMES) {
    // `alarm` checks the omp running this invocation, `recursion-depth` and
    // `effort-cap` a setting that can change mid-run, so none of their `ok`s is
    // ever carried. The cockpit exits with its controller, so after a restart it is launched
    // again; a launch beside one still serving exits by itself.
    const rerun = ["alarm", "recursion-depth", "effort-cap"].includes(name) || (name === "cockpit" && restarted);
    const was = resumed && !rerun ? previous.steps[name] : undefined;
    receipt.steps[name] = was?.status === "ok" ? was : { status: "pending", at: now, output: "not run" };
  }

  const ctx = { cwd, fleetDir, held, receipt, receiptPath, scratch, spendDir, omp, ompUnreadable };
  const say = (line) => process.stdout.write(`${line}\n`);
  say(`session ${session} (from ${source})`);
  say(`baseline cell ${baseline.cell} (from ${baseline.source})`);
  for (const notice of baseline.notices) say(`notice: ${notice}`);
  // Said on every call until one exits 0, so a failed step, a receipt that
  // cannot be written or a crash loses neither line.
  const sayHandover = () => {
    if (restarted) for (const l of handoverNeeds(merge)) say(l);
  };
  let stop = null;
  for (const name of STEP_NAMES) {
    if (receipt.steps[name].status === "ok") {
      say(`phase0: ${name}: ok (done earlier in this run)`);
      continue;
    }
    let result;
    try {
      result = STEPS[name](ctx);
    } catch (e) {
      result = failed(`${name} threw: ${e.message}`);
    }
    receipt.steps[name] = { status: result.status, at: new Date().toISOString(), output: capped(result.output) };
    try {
      writeReceipt(receiptPath, receipt);
    } catch (e) {
      say(`phase0: ${name}: ${result.status}`);
      cannotWrite(e);
      sayHandover();
      return;
    }
    const [head, ...rest] = lines(result.output).filter((l) => !l.startsWith("NEED "));
    say(`phase0: ${name}: ${result.status}${head ? ` — ${head}` : ""}`);
    for (const l of rest) say(`    ${l}`);
    if (result.status === "failed" || result.status === "pending") {
      stop = result.status;
      break;
    }
  }

  for (const name of STEP_NAMES) {
    for (const l of lines(receipt.steps[name].output)) if (l.startsWith("NEED ")) say(l);
  }
  process.exitCode = stop === "failed" ? 3 : stop === "pending" ? 4 : 0;
  sayHandover();
  // Only a call that exits 0 hands the run to the process in the record.
  if (!restarted || stop !== null) return;
  receipt.handover = current;
  try {
    writeReceipt(receiptPath, receipt);
  } catch (e) {
    cannotWrite(e);
  }
}

if (isCLI(import.meta.url)) main();
