// Regression gate for shortlist.mjs — the Shortlist as a script (ADR 0013 §1,
// §3): candidates.mjs's oldest-first rows, minus open blockers, minus live
// Exclusions, minus whatever inflight.sh reports taken or cannot answer,
// written to `.fleet/shortlist.json` under the git common dir.
//
// What is real and what is stubbed, and why:
//
//   - candidates.mjs and ledger.mjs are the REAL scripts, copied beside the
//     script under test. candidates.mjs is what orders the rows and extracts
//     `d` from a body, so a stub there would pin a sort and a dependency scan
//     this file never ran; ledger.mjs is the only writer of the `excluded ·`
//     rows the exclusion rule reads, so every row below is written by it
//     rather than hand-spelled in a format that could drift from the real one.
//   - `gh` is a PATH stub. `issue list` applies the jq expression gh was
//     handed to a fixture (the fleet-tick.test.mjs pattern), and answers `[]`
//     unless the search carries `label:"<WANT_LABEL>"`, `ready-for-agent`
//     unless a case remaps it — so every case that expects rows back also
//     proves the label was asked for. `issue view` and
//     `pr view` answer `{"state": …}` from a per-case state table, and fail the
//     way real gh does for a number or branch the table does not name. It is
//     NOT env-blind: `issue view`/`pr view` ask `git rev-parse --git-common-dir`
//     of their own inherited env first, the way real gh's remote resolution
//     follows an ambient GIT_DIR too (#1811 review), and answer from a SECOND
//     table when that resolves to a decoy repository — so a probe call that
//     forgot to scrub GIT_DIR/GIT_WORK_TREE answers for the wrong one here
//     exactly as it would for the real gh.
//   - inflight.sh is a stub, because the real one needs a remote, a PR list and
//     python3 to say anything; its own suite is inflight.test.mjs. The stub
//     keeps the real exit contract: 0 free, 1 taken, 2 could not answer.
//   - The repository holds the identity Label map (label-map-seed.mjs), which
//     the real candidates.mjs reads; a case that remaps it or removes it says so.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  mkdtempSync, mkdirSync, writeFileSync, readFileSync, copyFileSync, chmodSync, existsSync, rmSync, realpathSync, readdirSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { gitEnv } from "../plugin/scripts/git-env.mjs";
import { writeExecStub } from "./support/exec-stub.mjs";
import { seedLabelMap } from "./support/label-map-seed.mjs";

const HERE = fileURLToPath(new URL("../plugin/scripts", import.meta.url));
// Every file the copied shortlist.mjs reaches at run time: its own imports,
// and the two sibling scripts it spawns for real. A missing import is a
// MODULE_NOT_FOUND at startup, so add a row whenever any of these gains one.
const COPIED = ["shortlist.mjs", "candidates.mjs", "ledger.mjs", "ledger-grammar.mjs", "arg.mjs", "fleet-dir.mjs", "git-env.mjs", "is-cli.mjs",
  // ledger.mjs reads the tick's conflict hold for the finisher gate off fleet-tick.mjs's deriveRun (#2299).
  "fleet-tick.mjs", "gh-aliased-read.mjs", "gh-host.mjs", "fleet-state.mjs", "main-checkout.mjs", "phase0-receipt.mjs", "pid-lock.mjs", "proc.mjs", "status-contexts.mjs", "json-shape.mjs",
  // phase0-receipt.mjs reads the Baseline Cell the run saved, which reads what the install runs through tier-roles.mjs,
  "baseline-cell.mjs", "tier-roles.mjs",
  // ledger.mjs and fleet-tick.mjs count a PR's closing references by its rule.
  "closing-refs.mjs",
  // ledger.mjs counts a finisher's PR's release labels by their shared vocabulary.
  "release-labels.mjs",
  // fleet-tick.mjs reads a PR's owner by one rule, and ledger.mjs asks the Ticketless test of a finisher's PR.
  "owned-pr.mjs", "ticketless.mjs",
  // ledger.mjs reads a member's report for `settle --from-report`.
  "report-files.mjs", "report-schema.mjs",
  // main-checkout.mjs leaves the run records out of its snapshot by their allowlist.
  "run-records.mjs",
  // candidates.mjs resolves its roles through the Label map's reader.
  "label-map.mjs",
  // label-map.mjs's `set` asks whether a fleet run is live.
  "live-run.mjs"];

const GH_STUB = `#!/bin/sh
case "$1 $2" in
  "issue list")
    [ -n "$ISSUE_LIST_FAIL" ] && { echo "gh: HTTP 502" >&2; exit 1; }
    expr=""
    search=""
    while [ $# -gt 0 ]; do
      case "$1" in
        --jq) shift; expr="$1" ;;
        --search) shift; search="$1" ;;
      esac
      shift
    done
    case "$search" in
      *"label:\\"\${WANT_LABEL:-ready-for-agent}\\""*) exec jq -c "$expr" "$FIXTURE_ISSUES" ;;
      *) echo '[]' ;;
    esac ;;
  "issue view"|"pr view")
    # Real gh's own remote resolution follows an ambient GIT_DIR/GIT_WORK_TREE
    # exactly as git's does (#1811 review) — so this stub asks git too, with
    # the identical probe shortlistPath() uses, --git-common-dir (measured:
    # unlike --show-toplevel, it DOES follow GIT_DIR alone, no GIT_WORK_TREE
    # needed) — and answers from FIXTURE_OTHER_STATES instead of
    # FIXTURE_STATES whenever that resolves to FIXTURE_OTHER_GITDIR, the way
    # a genuinely unscrubbed gh call would silently answer for the wrong
    # repository.
    gitdir=$(git rev-parse --git-common-dir 2>/dev/null)
    if [ -n "$FIXTURE_OTHER_GITDIR" ] && [ "$gitdir" = "$FIXTURE_OTHER_GITDIR" ]; then
      states="$FIXTURE_OTHER_STATES"
    else
      states="$FIXTURE_STATES"
    fi
    state=$(jq -r --arg k "$1" --arg id "$3" '.[$k][$id] // ""' "$states")
    case "$state" in
      "") echo "GraphQL: Could not resolve to an issue or pull request with the number of $3." >&2; exit 1 ;;
      FAIL) echo "gh: HTTP 502 Bad Gateway" >&2; exit 1 ;;
    esac
    printf '{"state":"%s"}\\n' "$state" ;;
  *) echo "unexpected gh $*" >&2; exit 1 ;;
esac
`;

const INFLIGHT_STUB = `#!/bin/sh
for t in $INFLIGHT_SLOW; do [ "$t" = "$1" ] && sleep 1; done
for t in $INFLIGHT_TAKEN; do
  [ "$t" = "$1" ] && { printf '{"issue":%s,"taken":true,"hits":["pr"],"unknown":[]}\\n' "$1"; exit 1; }
done
for t in $INFLIGHT_UNKNOWN; do
  [ "$t" = "$1" ] && { printf '{"issue":%s,"taken":false,"hits":[],"unknown":["gh pr list failed"]}\\n' "$1"; exit 2; }
done
printf '{"issue":%s,"taken":false,"hits":[],"unknown":[]}\\n' "$1"
`;

const git = (cwd, ...args) => {
  const r = spawnSync("git", args, { cwd, encoding: "utf8", env: gitEnv() });
  assert.equal(r.status, 0, `git ${args.join(" ")}: ${r.stderr}`);
  return r.stdout;
};

// `blockedBy` becomes a `## Blocked by` list in the body — the shape
// to-tickets publishes — so the real candidates.mjs extracts `d` from it.
const issue = (number, blockedBy = []) => ({
  number,
  title: `t${number}`,
  labels: [{ name: "ready-for-agent" }],
  body: blockedBy.length ? `## Blocked by\n\n${blockedBy.map((b) => `- #${b}`).join("\n")}\n` : "",
});
// to-spec's signature heading: candidates.mjs drops this row before `scanned`
// is counted.
const spec = (number) => ({ ...issue(number), body: "## User Stories\n\n1. As a user, I want…\n" });
const TO_SPEC = "to-spec: User Stories heading";

// One throwaway workspace: a git repository (the run's workspace), a
// directory of scripts (shortlist.mjs and what it reaches), and a bin/ holding
// the gh stub. realpath, because on macOS tmpdir() sits behind a symlink and
// git answers --git-common-dir with the resolved path.
function fixture(t) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "shortlist-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const repo = join(root, "repo");
  mkdirSync(repo);
  git(repo, "init", "-q");
  git(repo, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--allow-empty", "-m", "init");
  seedLabelMap(repo);
  const scripts = join(root, "scripts");
  mkdirSync(scripts);
  for (const f of COPIED) copyFileSync(join(HERE, f), join(scripts, f));
  writeFileSync(join(scripts, "inflight.sh"), INFLIGHT_STUB);
  const bin = join(root, "bin");
  mkdirSync(bin);
  const gh = join(bin, "gh");
  // No warm-up exec: `writeExecStub` links the trampoline exec-stub.mjs already
  // exec'd at import, so the first gh probe pays no OS scan inside the bound
  // shortlist.mjs puts on it.
  writeExecStub(gh, GH_STUB);
  const issuesFile = join(root, "issues.json");
  const statesFile = join(root, "states.json");
  const shortlistFile = join(repo, ".fleet", "shortlist.json");

  return {
    root, repo, shortlistFile,
    run({ issues = [], states = {}, env = {}, cwd = repo, args = [] } = {}) {
      writeFileSync(issuesFile, JSON.stringify(issues));
      writeFileSync(statesFile, JSON.stringify({ issue: {}, pr: {}, ...states }));
      const r = spawnSync(process.execPath, [join(scripts, "shortlist.mjs"), ...args], {
        cwd, encoding: "utf8",
        env: {
          ...gitEnv(), PATH: `${bin}:${process.env.PATH}`,
          FIXTURE_ISSUES: issuesFile, FIXTURE_STATES: statesFile, ...env,
        },
      });
      return r;
    },
    // Written by the real ledger.mjs, into the real default ledger the
    // workspace resolves — the same file shortlist.mjs has to find.
    row(ticket, text) {
      const r = spawnSync(process.execPath, [join(scripts, "ledger.mjs"), "row", String(ticket), text], {
        cwd: repo, encoding: "utf8", env: gitEnv(),
      });
      assert.equal(r.status, 0, `ledger.mjs row ${ticket}: ${r.stderr}`);
    },
    written() {
      return JSON.parse(readFileSync(shortlistFile, "utf8"));
    },
  };
}

const numbers = (payload) => payload.shortlist.map((e) => e.n);
const ok = (r) => assert.equal(r.status, 0, `exit ${r.status}\n${r.stderr}`);

test("writes the oldest-first survivors and the scanned count to .fleet/shortlist.json", (t) => {
  const f = fixture(t);
  // #1730 is dropped (an unreadable blocker) so `scanned` and
  // `shortlist.length` diverge — otherwise a `scanned: survivors.length` bug
  // would still pass this test (#1811 review).
  const r = f.run({ issues: [issue(1720), issue(1701), issue(1710), issue(1730, [99])] });
  ok(r);
  assert.deepEqual(f.written(), {
    scanned: 4,
    shortlist: [{ n: 1701, t: "t1701" }, { n: 1710, t: "t1710" }, { n: 1720, t: "t1720" }],
    dropped: [],
  });
  // stdout is the same payload, plus where it was written.
  assert.deepEqual(JSON.parse(r.stdout), { file: f.shortlistFile, ...f.written() });
});

test("a linked worktree writes the workspace's one shortlist, not a copy of its own", (t) => {
  const f = fixture(t);
  const wt = join(f.repo, ".worktrees", "1701-x");
  git(f.repo, "worktree", "add", "-q", "-b", "x", wt);
  const r = f.run({ issues: [issue(1701)], cwd: wt });
  ok(r);
  assert.deepEqual(numbers(f.written()), [1701]);
  assert.equal(existsSync(join(wt, ".fleet", "shortlist.json")), false, "the worktree grew its own shortlist");
});

test("an ambient GIT_DIR naming another repository cannot move the shortlist there", (t) => {
  const f = fixture(t);
  const other = join(f.root, "other");
  mkdirSync(other);
  git(other, "init", "-q");
  const r = f.run({ issues: [issue(1701)], env: { GIT_DIR: join(other, ".git") } });
  ok(r);
  assert.deepEqual(numbers(f.written()), [1701]);
  assert.equal(existsSync(join(other, ".fleet")), false, "the shortlist followed GIT_DIR into another repository");
});

// Regression (#1811 review): probeState()'s own `gh … view` call must be
// scrubbed exactly as shortlistPath()'s git call above is — gh's own remote
// resolution follows an ambient GIT_DIR/GIT_WORK_TREE too (ledger.mjs's
// tracker-query probe measured this first), so an unscrubbed probeState
// could answer a blocker or exclusion-premise check from a DIFFERENT
// repository while `.fleet/shortlist.json` still landed in the right one.
test("an inherited GIT_DIR cannot retarget probeState's gh calls to another repository", (t) => {
  const f = fixture(t);
  const other = join(f.root, "other");
  mkdirSync(other);
  git(other, "init", "-q");
  const otherStates = join(f.root, "other-states.json");
  // In `other`, PR #60 reads MERGED — the opposite of `repo`'s OPEN — so a
  // gh call retargeted there would wrongly lift #1702's exclusion.
  writeFileSync(otherStates, JSON.stringify({ issue: {}, pr: { 60: "MERGED" } }));
  f.row(1702, "excluded · behind-pr:#60");
  const r = f.run({
    issues: [issue(1701), issue(1702)],
    states: { pr: { 60: "OPEN" } },
    env: { GIT_DIR: join(other, ".git"), FIXTURE_OTHER_GITDIR: join(other, ".git"), FIXTURE_OTHER_STATES: otherStates },
  });
  ok(r);
  assert.deepEqual(numbers(f.written()), [1701]);
  assert.match(r.stderr, /#1702 dropped — excluded · behind-pr:#60, which is OPEN/);
});

test("dependency scan: an open blocker drops the ticket; a closed or merged one does not", (t) => {
  const f = fixture(t);
  const r = f.run({
    issues: [
      issue(1701, [50]), // open issue
      issue(1702, [51]), // closed issue
      issue(1703, [52]), // merged PR — `gh issue view` answers a PR's state too
      issue(1704, [53]), // state unreadable
      issue(1705, [1707]), // blocked by another candidate, which is open by construction
      issue(1706, [1706]), // names itself: not a blocker
      issue(1707),
    ],
    states: { issue: { 50: "OPEN", 51: "CLOSED", 52: "MERGED", 53: "FAIL" } },
  });
  ok(r);
  assert.deepEqual(f.written(), {
    scanned: 7,
    shortlist: [1702, 1703, 1706, 1707].map((n) => ({ n, t: `t${n}` })),
    dropped: [],
  });
  assert.match(r.stderr, /#1701 dropped — open blocker #50\b/);
  assert.match(r.stderr, /#1704 dropped — blocker #53's state could not be read/);
  assert.match(r.stderr, /#1705 dropped — open blocker #1707\b/);
});

test("inflight.sh exit 1 (taken) and exit 2 (unanswered) drop the ticket; exit 2 is logged by number", (t) => {
  const f = fixture(t);
  const r = f.run({
    issues: [issue(1701), issue(1702), issue(1703), issue(1704), issue(1705)],
    // The probes run concurrently and 1701 and 1703 answer last, so verdicts
    // gathered in completion order rather than candidate order either hand
    // 1701's `taken` to a free ticket or put 1703 at the tail — both red.
    env: { INFLIGHT_TAKEN: "1701", INFLIGHT_UNKNOWN: "1702", INFLIGHT_SLOW: "1701 1703" },
  });
  ok(r);
  assert.deepEqual(numbers(f.written()), [1703, 1704, 1705]);
  assert.equal(f.written().scanned, 5);
  assert.match(r.stderr, /#1701 dropped — taken \(inflight\.sh exit 1/);
  assert.match(r.stderr, /#1702 dropped — in-flight check could not answer \(inflight\.sh exit 2\): gh pr list failed/);
});

test("a live exclusion drops the ticket, and it re-enters in its oldest-first slot once the premise closes", (t) => {
  const f = fixture(t);
  f.row(1702, "excluded · behind-pr:#60");
  f.row(1703, "excluded · behind-pr:#62");
  f.row(1704, "excluded · behind-issue:#61");
  const issues = [1701, 1702, 1703, 1704, 1705].map((n) => issue(n));

  const held = f.run({ issues, states: { pr: { 60: "OPEN", 62: "CLOSED" }, issue: { 61: "OPEN" } } });
  ok(held);
  // An abandoned (CLOSED, unmerged) PR lifts a behind-pr premise as surely
  // as a merge does, so #1703 is admitted from the start.
  assert.deepEqual(numbers(f.written()), [1701, 1703, 1705]);
  assert.equal(f.written().scanned, 5);
  assert.match(held.stderr, /#1702 dropped — excluded · behind-pr:#60, which is OPEN/);
  assert.match(held.stderr, /#1704 dropped — excluded · behind-issue:#61, which is OPEN/);

  const lifted = f.run({ issues, states: { pr: { 60: "MERGED", 62: "CLOSED" }, issue: { 61: "CLOSED" } } });
  ok(lifted);
  assert.deepEqual(numbers(f.written()), [1701, 1702, 1703, 1704, 1705]);
  assert.match(lifted.stderr, /#1702 lifted — behind-pr:#60 is MERGED/);
  assert.match(lifted.stderr, /#1704 lifted — behind-issue:#61 is CLOSED/);
});

// The other half of the exclusion rule: what it must ADMIT. Only a row whose
// text opens with `excluded` is an exclusion, and a premise may name the
// branch a PR is not yet open for (ADR 0013 §3), which gh resolves by name.
test("only an `excluded` row excludes; a branch premise resolves through gh pr view; an unreadable premise stands", (t) => {
  const f = fixture(t);
  f.row(1701, "impl-1701 · class=routine");
  f.row(1702, "excluded · behind-pr:#implementer/1690-slug");
  f.row(1703, "excluded · behind-pr:#implementer/1691-slug");
  f.row(1704, "excluded · collides with something, no premise recorded");
  f.row(1705, "impl-1705 · previously excluded · behind-pr:#60");
  f.row(9999, "excluded · behind-pr:#60");
  const r = f.run({
    issues: [1701, 1702, 1703, 1704, 1705, 1706].map((n) => issue(n)),
    // No entry for implementer/1691-slug: gh answers "no pull requests found",
    // which is a premise nobody could read, not one that closed.
    states: { pr: { "implementer/1690-slug": "MERGED", 60: "OPEN" } },
  });
  ok(r);
  assert.deepEqual(numbers(f.written()), [1701, 1702, 1705, 1706]);
  assert.match(r.stderr, /#1702 lifted — behind-pr:#implementer\/1690-slug is MERGED/);
  assert.match(r.stderr, /#1703 dropped — excluded · behind-pr:#implementer\/1691-slug, whose state could not be read/);
  assert.match(r.stderr, /#1704 dropped — excluded with no behind-pr:\/behind-issue: premise/);
});

test("an empty queue is an answer: exit 0, and the file says so", (t) => {
  const f = fixture(t);
  writeFileSync(f.shortlistFile, JSON.stringify({ scanned: 1, shortlist: [{ n: 1, t: "stale" }] }));
  const r = f.run({ issues: [] });
  ok(r);
  assert.deepEqual(f.written(), { scanned: 0, shortlist: [], dropped: [] });
});

// candidates.mjs's exit 3: every row was a to-spec spec. The queue reads empty,
// so the file is the only place a reader that never sees stderr can learn the
// ticket is there at all.
test("a queue the to-spec filter emptied is written empty and names every drop by number and reason", (t) => {
  const f = fixture(t);
  const r = f.run({ issues: [spec(2151)] });
  ok(r);
  assert.deepEqual(f.written(), { scanned: 0, shortlist: [], dropped: [{ n: 2151, reason: TO_SPEC }] });
  assert.deepEqual(JSON.parse(r.stdout), { file: f.shortlistFile, ...f.written() });
  assert.match(r.stderr, /dropped #2151 — to-spec spec/);
});

test("a partial drop keeps the survivors and names the drops beside them", (t) => {
  const f = fixture(t);
  const r = f.run({ issues: [spec(1702), issue(1701), spec(1700)] });
  ok(r);
  assert.deepEqual(f.written(), {
    scanned: 1, shortlist: [{ n: 1701, t: "t1701" }],
    dropped: [{ n: 1700, reason: TO_SPEC }, { n: 1702, reason: TO_SPEC }],
  });
});

// Every refusal leaves the previous file exactly as it was: an empty
// shortlist written in its place would read as "no work" to the tick.
test("a failed scan, an unreadable ledger or a stray argument refuses at exit 2 and leaves the file untouched", (t) => {
  const f = fixture(t);
  const before = JSON.stringify({ scanned: 1, shortlist: [{ n: 1701, t: "t1701" }] });
  writeFileSync(f.shortlistFile, before);
  const issues = [issue(1701)];

  const scan = f.run({ issues, env: { ISSUE_LIST_FAIL: "1" } });
  assert.equal(scan.status, 2, scan.stderr);
  assert.match(scan.stderr, /shortlist: candidates\.mjs exited 2/);
  assert.equal(readFileSync(f.shortlistFile, "utf8"), before);

  const stray = f.run({ issues, args: ["--bogus"] });
  assert.equal(stray.status, 2, stray.stderr);
  assert.match(stray.stderr, /shortlist: takes no arguments, got --bogus/);
  assert.equal(readFileSync(f.shortlistFile, "utf8"), before);

  if (process.getuid?.() === 0) return t.skip("root reads a mode-000 file, so the ledger refusal cannot be staged");
  f.row(1701, "excluded · behind-pr:#60");
  const ledger = join(f.repo, ".fleet", "ledger.md");
  chmodSync(ledger, 0o000);
  const unread = f.run({ issues, states: { pr: { 60: "OPEN" } } });
  assert.equal(unread.status, 2, unread.stderr);
  assert.match(unread.stderr, /shortlist: ledger\.mjs read exited 2/);
  assert.equal(readFileSync(f.shortlistFile, "utf8"), before);
});

// shortlist.mjs passes the ROLE; candidates.mjs resolves it, so a remapped
// map reaches gh without shortlist.mjs naming any string.
test("a remapped Label map's ready-for-agent string is the one the scan asks gh for", (t) => {
  const f = fixture(t);
  seedLabelMap(f.repo, { roles: { "ready-for-agent": "agent-ready" } });
  const r = f.run({ issues: [issue(1701)], env: { WANT_LABEL: "agent-ready" } });
  ok(r);
  assert.deepEqual(f.written(), { scanned: 1, shortlist: [{ n: 1701, t: "t1701" }], dropped: [] });
});

// No valid map is a scan that did not answer — exit 2, never the empty
// shortlist that would read as "no work" — and the reader's message, which
// names `ensure`, reaches stderr through candidates.mjs. It also ends the
// refusal line itself, the last line, which is all of this stderr the tick's
// REFRESH FAILED row keeps.
test("no Label map refuses at exit 2, naming ensure, and leaves the file untouched", (t) => {
  const f = fixture(t);
  const before = JSON.stringify({ scanned: 1, shortlist: [{ n: 1701, t: "t1701" }], dropped: [] });
  writeFileSync(f.shortlistFile, before);
  rmSync(join(f.repo, ".fleet", "labels.json"));
  const r = f.run({ issues: [issue(1701)] });
  assert.equal(r.status, 2, r.stderr);
  assert.match(r.stderr, /^candidates: no Label map at .*label-map\.mjs ensure/m);
  assert.match(r.stderr.trim().split("\n").at(-1), /^shortlist: candidates\.mjs exited 2 — .*: candidates: no Label map at .*label-map\.mjs ensure/);
  assert.equal(readFileSync(f.shortlistFile, "utf8"), before);
});

// candidates.mjs's `dropped` is carried into the file as the only record of
// what the filter removed, so a malformed one is a scan that did not answer:
// the refusal leaves the previous file whole rather than writing drops that
// name nothing.
test("a candidates.mjs answer whose dropped is not a list of {n, reason} refuses at exit 2 and leaves the file untouched", (t) => {
  const f = fixture(t);
  const before = JSON.stringify({ scanned: 1, shortlist: [{ n: 1701, t: "t1701" }], dropped: [] });
  writeFileSync(f.shortlistFile, before);
  const stub = join(f.root, "scripts", "candidates.mjs");
  const cases = [
    ["dropped is not an array", { rows: [], dropped: "x" }, /candidates\.mjs did not return \{rows, dropped\}/],
    ["an entry's n is not an integer", { rows: [], dropped: [{ n: "1", reason: "r" }] }, /dropped entry 0 is not \{n, reason\}/],
    ["an entry has no reason", { rows: [], dropped: [{ n: 1 }] }, /dropped entry 0 is not \{n, reason\}/],
  ];
  for (const [name, answer, message] of cases) {
    writeFileSync(stub, `process.stdout.write(${JSON.stringify(JSON.stringify(answer))});\n`);
    const r = f.run({ issues: [issue(1701)] });
    assert.equal(r.status, 2, `${name}: ${r.stderr}`);
    assert.match(r.stderr, message, name);
    assert.equal(readFileSync(f.shortlistFile, "utf8"), before, name);
  }
});

// The refusal names what failed: an operator watching a stalled run has to be
// able to tell "outside a repository" from "no candidates yet", and the reason
// is fleet-dir.mjs's message, which carries git's own.
test("outside any repository the shortlist refuses at exit 2 naming the failed resolution and git's reason", (t) => {
  const f = fixture(t);
  const outside = join(f.root, "bin");
  const r = f.run({ cwd: outside, env: { GIT_CEILING_DIRECTORIES: dirname(f.root) } });
  assert.equal(r.status, 2, r.stderr);
  assert.match(r.stderr, /shortlist: could not resolve --git-common-dir: \S/);
});

test("a shortlist directory that cannot be created is reported as the write failure, not an unexpected one", (t) => {
  const f = fixture(t);
  // A regular file where `.fleet/` belongs: mkdirSync fails, and the cleanup of
  // the temp file under it fails too (ENOTDIR) — the first error must survive.
  // The real candidates.mjs reads its Label map out of `.fleet/` and would
  // refuse first, so a stub answers the scan in its place.
  rmSync(join(f.repo, ".fleet"), { recursive: true, force: true });
  writeFileSync(join(f.repo, ".fleet"), "not a directory");
  writeFileSync(
    join(f.root, "scripts", "candidates.mjs"),
    `process.stdout.write(${JSON.stringify(JSON.stringify({ rows: [{ n: 1701, t: "t1701", d: [] }], dropped: [] }))});\n`,
  );
  const r = f.run({ issues: [issue(1701)] });
  assert.equal(r.status, 2, r.stderr);
  assert.match(r.stderr, /shortlist: cannot write .*shortlist\.json: /);
  assert.doesNotMatch(r.stderr, /unexpected failure/);
});

test("a rename that fails after the temp file is written removes the temp file", (t) => {
  const f = fixture(t);
  // A directory where shortlist.json belongs: mkdir and the write succeed, the rename fails.
  mkdirSync(f.shortlistFile, { recursive: true });
  const r = f.run({ issues: [issue(1701)] });
  assert.equal(r.status, 2, r.stderr);
  assert.match(r.stderr, /shortlist: cannot write .*shortlist\.json: /);
  assert.deepEqual(readdirSync(join(f.repo, ".fleet")).filter((n) => n.endsWith(".tmp")), []);
});
