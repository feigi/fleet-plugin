// #784. The degraded-watcher snippet, `run-team/references/ci-watcher.md`'s block, is prescriptive
// shell a controller copies verbatim, and it has now shipped a defect that its
// OWN surrounding prose already ruled out — three times. So this pin RUNS the
// block rather than matching strings in it: it lifts the fenced snippet out of
// the document, stubs `gh`, `ci-state.mjs` and `sleep` on PATH, and drives it
// through the states the prose promises: every probe latched at the level its
// cause lives at, each latch one-shot in both directions, one sleep per tick
// whatever went wrong, an ordinary not-green left alone, and the per-PR loop
// splitting per PR under zsh as well as sh.
//
// THE CEILING: the stubs cover only the four probes the block makes, and
// `sleep` is counted rather than taken, so this measures the block's control
// flow and nothing about real GitHub or real timing. The CI-edge extraction is
// measured only against `runs[]` payloads this file writes by hand in the shape
// the document states — a drift of `ci-state.mjs`'s real payload from that
// shape is not seen here — and what the controller does with the `CI TERMINAL`
// line (running `fleet-event.mjs ci <pr>`) is outside the block and outside
// this file. It also assumes the block stays a `while :; do` tick loop — that
// string is how the harness caps the run, and a rewrite to another loop form
// must update this test rather than the document.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { tempDir } from "./support/temp-dir.mjs";
import { join } from "node:path";
import { writeExecStub } from "./support/exec-stub.mjs";

// The stubs shell out to jq, and so does the block under test. Without it every
// gate would fail identically and the suite would go green on a block that
// never ran — the vacuous pass this file exists to prevent.
try {
  execFileSync("jq", ["--version"], { stdio: "ignore" });
} catch {
  throw new Error("jq is required to exercise the watcher block; install it before running this suite");
}

const DOC = readFileSync(join(import.meta.dirname, "..", "plugin", "skills", "run-team", "references", "ci-watcher.md"), "utf8");

// Anchored on what the block CONTAINS, never on its ordinal: a fence inserted
// ahead of it would re-rot an index. Exactly one block may say WATCHER DEGRADED.
const blocks = [...DOC.matchAll(/```sh\n([\s\S]*?)```/g)]
  .map((m) => m[1])
  .filter((b) => b.includes("WATCHER DEGRADED"));
assert.equal(blocks.length, 1, `expected exactly one sh block emitting WATCHER DEGRADED, found ${blocks.length} — update this test`);
const BLOCK = blocks[0];

const DIR = tempDir("watcher-block-");
const BIN = join(DIR, "bin");
mkdirSync(BIN);

const stub = (name, body) => writeExecStub(join(BIN, name), body);

// Every *SEQ variable names a file of one value per line, consumed one per
// invocation, so a scenario can change what a probe returns between ticks. The
// matching fixed variable is the alternative. `gh` needs this for RL too: a
// latch is one-shot only if it stays quiet across a SUSTAINED outage and speaks
// once on recovery, and neither is observable from a single static budget.
// PRSSEQ is the same for the open-PR list, one space-separated list per line.
//
// `pr list` stops at `--limit` — 30 when the flag is absent — the way gh does
// (#2108): exit 0, no warning, the rest simply not printed. A block that lost
// its --limit is therefore cut at 30 here exactly as it would be on GitHub.
stub("gh", `#!/bin/sh
next() {
  if [ -n "$1" ]; then
    n=$(cat "$1.n" 2>/dev/null || echo 0); n=$((n+1)); echo "$n" > "$1.n"
    sed -n "\${n}p" "$1"
  else
    printf '%s\\n' "$2"
  fi
}
case "$2" in
  list)
    if [ "$(next "$LISTSEQ" "\${LISTMODE-ok}")" = err ]; then exit 1; fi
    limit=30
    while [ $# -gt 0 ]; do [ "$1" = --limit ] && limit=$2; shift; done
    i=0
    for p in $(next "$PRSSEQ" "$PRS"); do
      i=$((i+1)); [ "$i" -le "$limit" ] || break
      echo "$p"
    done ;;
  # The host lookup: HOSTSEQ is one answer per call: a url, or "err:<reason>",
  # which fails with the reason below another stderr line.
  view) u=$(next "$HOSTSEQ" https://ghe.example/o/r)
    case "$u" in err:*) printf 'HTTP 401\\n\\n%s\\n' "\${u#err:}" >&2; exit 1 ;; esac; echo "$u" ;;
  -i)
    [ -n "$HOSTLOG" ] && echo "\${GH_HOST-unset}" >> "$HOSTLOG"
    # The unreported-bucket probe: gh api -i <actions route>. Headers first, then
    # a body, the way gh prints them; HRL/HRLSEQ is the remaining count it reads,
    # and "nohdr" is a response with no rate-limit header at all. HLOG, when set,
    # records one line per call so a scenario can count probes.
    [ -n "$HLOG" ] && echo "$3" >> "$HLOG"
    h=$(next "$HRLSEQ" "\${HRL-5000}")
    if [ "$h" = nohdr ]; then echo '{"message":"Server Error"}'; exit 1; fi
    printf 'HTTP/2.0 200 OK\\r\\nX-Ratelimit-Limit: 5000\\r\\nX-Ratelimit-Remaining: %s\\r\\nX-Ratelimit-Resource: core\\r\\n\\r\\n{"total_count":1,"workflows":[]}\\n' "$h" ;;
  *) [ -n "$HOSTLOG" ] && echo "\${GH_HOST-unset}" >> "$HOSTLOG"; next "$RLSEQ" "\${RL-5000}" ;;
esac
`);

// $SEQ names a global sequence file; $SEQ.<pr>, when it exists, overrides it for
// that PR with its own file and its own counter. Without that per-PR override no
// scenario can hold two PRs in DIFFERENT states across more than one tick, which
// is the shape every multi-PR latch mutation lives in.
stub("ci-state.mjs", `#!/bin/sh
pr=$2
seq=$SEQ
[ -n "$seq" ] && [ -f "$seq.$pr" ] && seq="$seq.$pr"
if [ -n "$seq" ]; then
  n=$(cat "$seq.n" 2>/dev/null || echo 0); n=$((n+1)); echo "$n" > "$seq.n"
  mode=$(sed -n "\${n}p" "$seq")
else
  mode=$MODE
fi
case "$mode" in
  empty) exit 1 ;;
  garbage) echo '<html>429</html>'; exit 1 ;;
  ratelimited) printf '{"pr":%s,"verdict":"rate-limited","reasons":["refused"]}\\n' "$pr"; exit 1 ;;
  emptyobj) echo '{}'; exit 1 ;;
  nulldoc) echo 'null'; exit 1 ;;
  runs:*) printf '{"pr":%s,"verdict":"not-green","runs":%s}\\n' "$pr" "\${mode#runs:}"; exit 1 ;;
  err:*) printf 'noise\\n%s\\n\\n' "\${mode#err:}" >&2; exit 2 ;;
  nullverdict) printf '{"pr":%s,"verdict":null}\\n' "$pr"; exit 1 ;;
  blind42) [ "$pr" = 42 ] && exit 1; printf '{"pr":%s,"verdict":"not-green"}\\n' "$pr"; exit 1 ;;
  *) printf '{"pr":%s,"verdict":"not-green"}\\n' "$pr"; exit 1 ;;
esac
`);

// What `ci-workflows.mjs show` prints, so the block can size its reserve by the
// selected workflow files: $NFILES of them (one by default), or `fail` /
// `garbage` / `empty` for a selection it cannot read.
stub("ci-workflows.mjs", `#!/bin/sh
case "$NFILES" in
  fail) exit 1 ;;
  garbage) echo 'not json' ;;
  empty) echo '{"selected":[]}' ;;
  *) n=\${NFILES:-1}; i=0; out=; while [ "$i" -lt "$n" ]; do out="$out\${out:+,}\\"f$i.yml\\""; i=$((i+1)); done
     printf '{"selected":[%s]}\\n' "$out" ;;
esac
`);

// Counted, never taken — the block's pacing is the thing under test and a real
// 120s sleep would make the suite unrunnable.
stub("sleep", `#!/bin/sh
echo "SLEEP $1"
`);

const TICK_LOOP = "while :; do";
assert.ok(BLOCK.includes(TICK_LOOP), `the block no longer opens with '${TICK_LOOP}'; the harness caps the run on that line — update this test`);

function runFull(env, ticks, shell = "sh", { strict = false } = {}) {
  const harness = BLOCK
    .replace("~/.omp/plugins/node_modules/@feigi/fleet-ctl/scripts/fleet-run ci-state.mjs", "ci-state.mjs")
    .replace("~/.omp/plugins/node_modules/@feigi/fleet-ctl/scripts/fleet-run ci-workflows.mjs", "ci-workflows.mjs")
    .replace(TICK_LOOP, `tick=0\nwhile tick=$((tick+1)); [ "$tick" -le ${ticks} ]; do`);
  const path = join(DIR, "harness.sh");
  // #1334: `strict` prefixes `set -eu` onto the harness so a regression to an
  // unseeded latch (unbound under -u) or an unguarded `st=$(...)` (killed
  // under -e by ci-state.mjs's ordinary non-zero not-green exit) fails LOUD
  // here instead of shipping silent again.
  writeFileSync(path, strict ? `set -eu\n${harness}` : harness);
  const res = spawnSync(shell, [path], {
    encoding: "utf8",
    env: { ...process.env, ...env, PATH: `${BIN}:${process.env.PATH}` },
  });
  if (res.error || res.status !== 0) {
    throw new Error(`${shell} exited ${res.status} (${res.error ?? "no spawn error"})\n--- stdout\n${res.stdout}\n--- stderr\n${res.stderr}`);
  }
  return { stdout: res.stdout, stderr: res.stderr };
}

const run = (...args) => runFull(...args).stdout;

const hasShell = (s) => {
  try {
    execFileSync(s, ["-c", "exit 0"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
};

const count = (out, needle) => out.split("\n").filter((l) => l.includes(needle)).length;

// The WATCHER lines in order, as "D42"/"R42" — for the multi-PR cases, where
// which PR spoke and when both matter and a bare count hides a reordering.
const events = (out) =>
  out
    .split("\n")
    .filter((l) => l.startsWith("WATCHER"))
    .map((l) => `${l.includes("DEGRADED") ? "D" : "R"}${l.match(/#(\d+)/)?.[1] ?? "*"}`);

test("a self-named rate-limited payload is an outage, not a reading", () => {
  // ci-state emits {"verdict":"rate-limited"} on stdout and exits non-zero. It
  // is parseable JSON, so a gate testing parseability alone clears the latch,
  // prints RECOVERED, and hands the outage payload downstream as CI state.
  const seq = join(DIR, "seq-ratelimited");
  writeFileSync(seq, "empty\nratelimited\n");
  const out = run({ SEQ: seq, PRS: "7" }, 2);
  assert.equal(count(out, "WATCHER DEGRADED"), 1, `expected one DEGRADED line, got:\n${out}`);
  assert.equal(
    count(out, "WATCHER RECOVERED"),
    0,
    `a rate-limited payload cleared the latch — the gate is testing parseability, not the verdict:\n${out}`,
  );
});

test("unparseable and empty payloads are outages too", () => {
  for (const MODE of ["empty", "garbage"]) {
    const out = run({ MODE, PRS: "7" }, 1);
    assert.equal(count(out, "WATCHER DEGRADED"), 1, `${MODE}: expected one DEGRADED line, got:\n${out}`);
  }
});

test("the payload latch is keyed by PR, not shared across them", () => {
  // One persistently blind PR beside one healthy PR. A shared scalar latch is
  // re-cleared by the healthy PR every tick, so the pair repeats forever — the
  // per-tick volume the latch exists to prevent, and every RECOVERED in it
  // falsely asserts the watch is alive for a PR that is still blind.
  const out = run({ MODE: "blind42", PRS: "42 43" }, 3);
  assert.equal(count(out, "WATCHER DEGRADED"), 1, `expected one DEGRADED across three ticks, got:\n${out}`);
  assert.equal(count(out, "WATCHER RECOVERED"), 0, `a healthy PR cleared another PR's latch:\n${out}`);
});

test("one PR recovers without disturbing a sibling that is still blind", () => {
  // Two PRs, four ticks, blind at different times — the only shape in which the
  // per-PR latch's bookkeeping is observable at all. #4 is healthy on tick 1 and
  // blind thereafter; #42 is blind from tick 1 and readable from tick 3. Each
  // must announce itself exactly once in each direction.
  //
  // Two latch mutations die here: one variable shared by every PR in place of
  // `blind_<pr>` (each PR's line overwrites the other's, so both speak again
  // on every tick they share), and a recovery that leaves its `blind_<pr>` set
  // (#42 announces its recovery again on tick 4).
  const seq = join(DIR, "seq-siblings");
  writeFileSync(`${seq}.4`, "normal\nempty\nempty\nempty\n");
  writeFileSync(`${seq}.42`, "empty\nempty\nnormal\nnormal\n");
  const out = run({ SEQ: seq, PRS: "4 42" }, 4);
  // The ordered sequence, not four counts: a line that fires for the wrong PR,
  // or a tick late, can land on the same totals the real block does.
  assert.deepEqual(events(out), ["D42", "D4", "R42"], `wrong events, or in the wrong order:\n${out}`);
});

test("pacing lives in one place — a budget outage does not multiply by open PRs", () => {
  // A sleep inside the per-PR pass turns 8 open PRs into 8 pauses per tick,
  // against this section's own measured 24s outage reset.
  const budget = run({ RL: "5", PRS: "1 2 3 4 5 6 7 8" }, 1);
  assert.equal(count(budget, "SLEEP"), 1, `budget outage: expected one sleep per tick regardless of PR count, got:\n${budget}`);
  assert.equal(count(budget, "WATCHER DEGRADED"), 1, budget);
  // Same property one level down: a sleep in the per-PR degraded branch
  // multiplies the same way, and the budget case above cannot see it because
  // the per-PR pass never runs under a budget outage.
  const payload = run({ MODE: "empty", PRS: "1 2 3 4 5 6 7 8" }, 1);
  assert.equal(count(payload, "SLEEP"), 1, `payload outage: expected one sleep per tick regardless of PR count, got:\n${payload}`);
  // And once more on the healthy path, which neither case above reaches: both
  // route around the block's normal-handling line — the budget outage never
  // enters the per-PR pass, the payload outage `continue`s before it. A sleep
  // planted on that line is invisible to every other test in this file.
  const healthy = run({ MODE: "normal", PRS: "1 2 3 4 5 6 7 8" }, 1);
  assert.equal(count(healthy, "SLEEP"), 1, `healthy path: expected one sleep per tick regardless of PR count, got:\n${healthy}`);
});

test("a degraded payload tick still reaches the loop's own pacing", () => {
  // A degraded branch that continues the OUTER loop skips the tail sleep and
  // busy-spins probe pairs during exactly the outage it is reporting.
  const out = run({ MODE: "empty", PRS: "7" }, 3);
  assert.equal(count(out, "SLEEP"), 3, `every tick must reach the tail sleep, got:\n${out}`);
});

test("a non-numeric budget read is an outage, not a budget", () => {
  // `.resources.core.remaining` missing from the response yields `null`, and
  // `[ null -lt 200 ]` errors — silently, under the block's own 2>/dev/null.
  for (const RL of ["null", ""]) {
    const out = run({ RL, PRS: "7" }, 1);
    assert.equal(count(out, "WATCHER DEGRADED"), 1, `RL=${RL || "(empty)"} fell through to polling with no degraded line:\n${out}`);
  }
});

test("an ordinary not-green PR never trips the outage path", () => {
  const out = run({ MODE: "normal", PRS: "7" }, 3);
  assert.equal(count(out, "WATCHER"), 0, `not-green is a frequent, ordinary state that exits non-zero:\n${out}`);
});

test("#1334: the block survives set -eu on tick 1, on every probe path", () => {
  // budget_out/list_out/blind were read before ever being assigned — unbound
  // under set -u — and `st=$(ci-state.mjs ...)` was an unguarded assignment
  // from a command that exits non-zero on the ordinary not-green state,
  // killing the shell under set -e before the block's own payload-gate logic
  // ever ran. Both reintroduced the exact silence #784 exists to remove, and
  // neither is visible to any test above since none of them run under -eu.
  const healthy = run({ MODE: "normal", PRS: "7" }, 2, "sh", { strict: true });
  assert.equal(count(healthy, "SLEEP"), 2, `set -eu: an ordinary not-green payload died before tick 2:\n${healthy}`);
  const budget = run({ RL: "5", PRS: "7" }, 2, "sh", { strict: true });
  assert.equal(count(budget, "SLEEP"), 2, `set -eu: a budget outage died before tick 2:\n${budget}`);
  const list = run({ LISTMODE: "err", PRS: "7" }, 2, "sh", { strict: true });
  assert.equal(count(list, "SLEEP"), 2, `set -eu: an open-PR list outage died before tick 2:\n${list}`);
  const payload = run({ MODE: "empty", PRS: "7" }, 2, "sh", { strict: true });
  assert.equal(count(payload, "SLEEP"), 2, `set -eu: an unparseable payload died before tick 2:\n${payload}`);
});

test("a payload with no verdict at all is an outage, not a reading", () => {
  // `.verdict != "rate-limited"` never tests that a verdict EXISTS: {}, null and
  // an explicit null field all evaluate `null != "rate-limited"` -> true and
  // clear the gate, handing an empty or error object downstream as CI state.
  for (const MODE of ["emptyobj", "nulldoc", "nullverdict"]) {
    const out = run({ MODE, PRS: "7" }, 1);
    assert.equal(count(out, "WATCHER DEGRADED"), 1, `${MODE} cleared the gate — it tests inequality, not presence:\n${out}`);
  }
});

test("a failing `gh pr list` is an outage, not zero open PRs", () => {
  // The third probe, with the budget healthy: a non-quota failure (secondary
  // limit, 5xx, token error) never lowers .resources.core.remaining, so the
  // budget gate clears and an unguarded `for pr in $(gh pr list …)` iterates
  // zero times over the empty substitution — no error, no latch, no line. Total
  // silence per tick, which is the exact state this section exists to remove.
  const out = run({ LISTMODE: "err", PRS: "7" }, 3);
  assert.equal(count(out, "WATCHER DEGRADED"), 1, `expected one DEGRADED across three ticks, got:\n${out}`);
  assert.equal(count(out, "SLEEP"), 3, `an unreadable PR list must still reach the tail sleep, got:\n${out}`);
});

test("the open-PR list latch clears once on recovery, not once per tick", () => {
  const seq = join(DIR, "seq-list");
  writeFileSync(seq, "err\nok\nok\n");
  const out = run({ LISTSEQ: seq, MODE: "normal", PRS: "7" }, 3);
  assert.equal(count(out, "WATCHER DEGRADED"), 1, out);
  assert.equal(count(out, "WATCHER RECOVERED"), 1, `expected exactly one RECOVERED, got:\n${out}`);
});

// #2108. `n` open PRs, numbered from 1, as the space-separated list $PRS takes.
const openPrs = (n) => Array.from({ length: n }, (_, i) => i + 1).join(" ");
const CAPPED = "hit its --limit";

test("#2108: an open-PR list that fills its --limit is a degraded cause, and the PRs it did return are still polled", () => {
  // Every ci-state read is blind, so each PR the pass reached speaks once: the
  // count of those lines is the count of PRs the block polled. 200 of 250 is
  // the explicit limit at work; 30 would be gh's bare default.
  const out = run({ MODE: "empty", PRS: openPrs(250) }, 1);
  assert.equal(count(out, CAPPED), 1, `a full page of open PRs went unreported:\n${out}`);
  assert.equal(count(out, "no usable ci-state reading"), 200, "the block no longer polls the 200 PRs its capped read returned");
  assert.equal(count(out, "SLEEP"), 1);
});

test("#2108: the cap latch is one-shot across ticks, and clears once when the list comes back under it", () => {
  const seq = join(DIR, "seq-prs-cap");
  writeFileSync(seq, `${openPrs(250)}\n${openPrs(250)}\n7\n7\n`);
  const out = run({ PRSSEQ: seq, MODE: "normal" }, 4);
  assert.equal(count(out, CAPPED), 1, `expected one capped DEGRADED across two capped ticks, got:\n${out}`);
  assert.equal(count(out, "under its --limit"), 1, `expected exactly one RECOVERED for the cap, got:\n${out}`);
});

test("#2108: a list one short of the cap, and past gh's bare default of 30, is complete and says nothing", () => {
  // The input the guard must ACCEPT: 199 is a whole answer, not a capped one,
  // and every one of them is polled — not the 30 a missing --limit yields.
  const out = run({ MODE: "empty", PRS: openPrs(199) }, 1);
  assert.equal(count(out, CAPPED), 0, `a list under its limit was reported as capped:\n${out}`);
  assert.equal(count(out, "no usable ci-state reading"), 199, "the block polled fewer PRs than the list returned");
});

test("the budget latch is one-shot across a sustained outage", () => {
  // Its own semantics, not the payload latch's: a budget branch that lost its
  // `[ -z "$budget_out" ]` guard spams a DEGRADED every tick during exactly the
  // outage it is reporting, and no per-PR test can see it — the per-PR pass
  // never runs while the budget is out.
  const out = run({ RL: "5", PRS: "7" }, 3);
  assert.equal(count(out, "WATCHER DEGRADED"), 1, `expected one DEGRADED across three ticks, got:\n${out}`);
});

test("the budget latch clears once on recovery, not once per tick", () => {
  // The mirror mutation: a RECOVERED branch that never resets budget_out re-fires
  // on every later tick, so the recovery line stops meaning "the watch is alive
  // again" and becomes the per-tick volume the latch exists to prevent.
  const seq = join(DIR, "seq-rl");
  writeFileSync(seq, "5\n5000\n5000\n");
  const out = run({ RLSEQ: seq, MODE: "normal", PRS: "7" }, 3);
  assert.equal(count(out, "WATCHER DEGRADED"), 1, out);
  assert.equal(count(out, "WATCHER RECOVERED"), 1, `expected exactly one RECOVERED, got:\n${out}`);
});

// The pre-tick floor of 200 says nothing about the pass that follows it: every
// listed PR costs its own ci-state read, so the budget the tick needs scales
// with the list. The gate after the list reserves 200 + 6 per listed PR; one
// unit short of that must pause polling through the same one-shot budget latch,
// and do no per-PR work at all — MODE "empty" makes every ci-state call that
// does run print a blind line, so a zero count of those is a zero count of reads.
const BUDGET = "core REST budget=";
const BLIND = "no usable ci-state reading";

test("a budget under 200 + 6 per listed PR pauses the pass once, before any per-PR read", () => {
  const out = run({ RL: "229", MODE: "empty", PRS: openPrs(5) }, 3);
  assert.equal(count(out, BUDGET), 1, `expected one budget DEGRADED across three ticks, got:\n${out}`);
  assert.equal(count(out, "WATCHER RECOVERED"), 0, `a sustained shortfall flapped the budget latch:\n${out}`);
  assert.equal(count(out, BLIND), 0, `the per-PR pass ran on a budget that cannot pay for it:\n${out}`);
  assert.equal(count(out, "SLEEP"), 3, `every tick must reach the tail sleep, got:\n${out}`);
});

test("a budget at 200 + 6 per listed PR polls every listed PR and says nothing about the budget", () => {
  const out = run({ RL: "230", MODE: "empty", PRS: openPrs(5) }, 1);
  assert.equal(count(out, BUDGET), 0, `a budget that covers the pass was reported short:\n${out}`);
  assert.equal(count(out, BLIND), 5, `expected every listed PR polled, got:\n${out}`);
});

test("the reserve scales 6 per listed PR at every list size, not at one", () => {
  // One boundary at five PRs fits any floor-and-slope pair that crosses 230 there;
  // a second and third size, one of them past any small cap, fix both numbers.
  for (const [n, rl, paused] of [[1, 205, true], [1, 206, false], [20, 319, true], [20, 320, false], [60, 559, true], [60, 560, false]]) {
    const out = run({ RL: String(rl), MODE: "empty", PRS: openPrs(n) }, 1);
    assert.equal(count(out, BUDGET), paused ? 1 : 0, `n=${n} rl=${rl}:\n${out}`);
    assert.equal(count(out, BLIND), paused ? 0 : n, `n=${n} rl=${rl}:\n${out}`);
  }
});

test("the reserve scales with the selected workflow files: 6 per file per listed PR, at both gates", () => {
  // Two files, five PRs: 200 + 2 * 6 * 5 = 260. One unit short pauses; the
  // exact reserve polls — the single-file pair of boundaries is 229/230 above.
  for (const [nfiles, rl, paused] of [[2, 259, true], [2, 260, false], [3, 289, true], [3, 290, false]]) {
    const out = run({ NFILES: String(nfiles), RL: String(rl), MODE: "empty", PRS: openPrs(5) }, 1);
    assert.equal(count(out, BUDGET), paused ? 1 : 0, `files=${nfiles} rl=${rl}:\n${out}`);
    assert.equal(count(out, BLIND), paused ? 0 : 5, `files=${nfiles} rl=${rl}:\n${out}`);
    const hidden = run({ NFILES: String(nfiles), HRL: String(rl), MODE: "empty", PRS: openPrs(5) }, 1);
    assert.equal(count(hidden, "unreported Actions core REST bucket="), paused ? 1 : 0, `files=${nfiles} hrl=${rl}:\n${hidden}`);
  }
  const out = run({ NFILES: "2", RL: "259", MODE: "empty", PRS: openPrs(5) }, 1);
  assert.ok(out.includes("core REST budget=259 < 260 needed for 5 PRs"), out);
});

test("a selection the block cannot read reserves for one file, and ci-state's own refusal speaks per PR", () => {
  for (const nfiles of ["fail", "garbage", "empty", "0"]) {
    const paused = run({ NFILES: nfiles, RL: "229", MODE: "empty", PRS: openPrs(5) }, 1);
    assert.equal(count(paused, BUDGET), 1, `${nfiles}:\n${paused}`);
    const polled = run({ NFILES: nfiles, RL: "230", MODE: "empty", PRS: openPrs(5) }, 1);
    assert.equal(count(polled, BUDGET), 0, `${nfiles}:\n${polled}`);
    assert.equal(count(polled, BLIND), 5, `${nfiles}:\n${polled}`);
    const strict = run({ NFILES: nfiles, RL: "230", MODE: "empty", PRS: openPrs(5) }, 1, "sh", { strict: true });
    assert.equal(count(strict, BLIND), 5, `${nfiles} under set -eu:\n${strict}`);
  }
});

test("the pass gate's DEGRADED line names the amount it needed and the list it needed it for", () => {
  const out = run({ RL: "229", MODE: "empty", PRS: openPrs(5) }, 1);
  assert.ok(out.includes("core REST budget=229 < 230 needed for 5 PRs"), `the line does not say what the pass needed:\n${out}`);
});

test("the per-PR budget latch recovers once, on the tick the budget covers the pass again", () => {
  const seq = join(DIR, "seq-rl-per-pr");
  writeFileSync(seq, "229\n229\n230\n230\n");
  const out = run({ RLSEQ: seq, MODE: "empty", PRS: openPrs(5) }, 4);
  assert.equal(count(out, BUDGET), 1, `expected one budget DEGRADED, got:\n${out}`);
  assert.equal(count(out, "WATCHER RECOVERED: core budget="), 1, `expected exactly one budget RECOVERED, got:\n${out}`);
  assert.equal(count(out, BLIND), 5, `expected the pass to resume on recovery and each PR to latch once, got:\n${out}`);
});

test("an empty open-PR list needs only the 200 floor and survives set -eu", () => {
  const out = run({ RL: "200", PRS: "" }, 2, "sh", { strict: true });
  assert.equal(count(out, "SLEEP"), 2, `set -eu: an empty open-PR list died before tick 2:\n${out}`);
  assert.equal(count(out, "WATCHER"), 0, `an empty list at the floor was reported degraded:\n${out}`);
});

test("the per-PR loop splits per PR under zsh too, not once over the whole blob", () => {
  // zsh word-splits a command substitution's RESULT but not a bare parameter
  // expansion, so `for pr in $prs` runs ONE iteration there with every number
  // glued into a single value (measured) while sh and bash split it correctly.
  // A regression to the bare form is therefore invisible to every sh-only case
  // above.
  for (const shell of ["sh", "bash", "zsh"]) {
    if (!hasShell(shell)) continue;
    const out = run({ MODE: "empty", PRS: "42 43" }, 1, shell);
    assert.equal(count(out, "WATCHER DEGRADED"), 2, `${shell}: expected one DEGRADED per PR, got:\n${out}`);
    assert.ok(out.includes("#42") && out.includes("#43"), `${shell}: PR numbers were not split individually:\n${out}`);
  }
});

test("a recovered PR leaves the blind latch under zsh too", () => {
  for (const shell of ["sh", "bash", "zsh"]) {
    if (!hasShell(shell)) continue;
    const seq = join(DIR, `seq-blind-${shell}`);
    // One PR, blind on tick 1, readable on ticks 2 and 3.
    writeFileSync(seq, "empty\nnormal\nnormal\n");
    const out = run({ SEQ: seq, PRS: "42" }, 3, shell);
    assert.equal(count(out, "WATCHER RECOVERED"), 1, `${shell}: the PR's latch was never cleared, so RECOVERED repeats:\n${out}`);
  }
});

// The second core bucket. `ci-state` bills it on the workflow and run lookups,
// and `gh api rate_limit` never lists it, so its remaining count is read from
// the X-Ratelimit-Remaining header of one probe per tick. The stub's `-i` case
// is that probe; HRL/HRLSEQ is the count it returns.
const HIDDEN = "unreported Actions core REST bucket=";
const hiddenLines = (out) => out.split("\n").filter((l) => l.includes(HIDDEN));

test("the unreported bucket under 200 + 6 per listed PR pauses the pass once, names itself, and costs one probe per tick", () => {
  const log = join(DIR, "probe-log-pause");
  writeFileSync(log, "");
  for (const shell of ["sh", "bash", "zsh"]) {
    if (!hasShell(shell)) continue;
    writeFileSync(log, "");
    const out = run({ HRL: "229", MODE: "empty", PRS: openPrs(5), HLOG: log }, 3, shell);
    assert.equal(count(out, "WATCHER DEGRADED"), 1, `${shell}: expected one DEGRADED across three ticks, got:\n${out}`);
    assert.ok(
      out.includes(`WATCHER DEGRADED: ${HIDDEN}229 < 230 needed for 5 PRs`),
      `${shell}: the line does not name the bucket or what the pass needed:\n${out}`,
    );
    assert.equal(count(out, "WATCHER RECOVERED"), 0, `${shell}: a sustained shortfall flapped the latch:\n${out}`);
    assert.equal(count(out, BLIND), 0, `${shell}: the per-PR pass ran on a bucket that cannot pay for it:\n${out}`);
    assert.equal(count(out, "SLEEP"), 3, `${shell}: every tick must reach the tail sleep, got:\n${out}`);
    assert.equal(readFileSync(log, "utf8").split("\n").filter(Boolean).length, 3, `${shell}: expected exactly one probe per tick`);
  }
});

test("an unreported bucket that covers the pass says nothing and the pass runs, at every list size", () => {
  // The input the gate must ACCEPT, at both sides of each boundary: the same
  // 6-per-PR slope and 200 floor as the reported bucket.
  for (const [n, hrl, paused] of [[1, 205, true], [1, 206, false], [20, 319, true], [20, 320, false], [60, 559, true], [60, 560, false]]) {
    const out = run({ HRL: String(hrl), MODE: "empty", PRS: openPrs(n) }, 1);
    assert.equal(count(out, HIDDEN), paused ? 1 : 0, `n=${n} hrl=${hrl}:\n${out}`);
    assert.equal(count(out, BLIND), paused ? 0 : n, `n=${n} hrl=${hrl}:\n${out}`);
  }
});

test("the unreported-bucket latch recovers once, on the tick that bucket covers the pass again", () => {
  const seq = join(DIR, "seq-hrl-recover");
  writeFileSync(seq, "229\n229\n230\n230\n");
  const out = run({ HRLSEQ: seq, MODE: "empty", PRS: openPrs(5) }, 4);
  assert.equal(count(out, "WATCHER DEGRADED: " + HIDDEN), 1, `expected one DEGRADED, got:\n${out}`);
  assert.equal(count(out, "WATCHER RECOVERED: " + HIDDEN + "230"), 1, `expected exactly one RECOVERED naming the bucket, got:\n${out}`);
  assert.equal(count(out, BLIND), 5, `expected the pass to resume on recovery and each PR to latch once, got:\n${out}`);
});

test("a probe with no rate-limit header is an outage, and recovers when the header returns", () => {
  for (const shell of ["sh", "bash", "zsh"]) {
    if (!hasShell(shell)) continue;
    // A fresh file per shell: the stub counts consumption in `<file>.n`.
    const seq = join(DIR, `seq-hrl-nohdr-${shell}`);
    writeFileSync(seq, "nohdr\nnohdr\n5000\n");
    const out = run({ HRLSEQ: seq, MODE: "normal", PRS: "7" }, 3, shell, { strict: true });
    assert.deepEqual(
      hiddenLines(out).map((l) => l.split(" ").slice(0, 2).join(" ")),
      ["WATCHER DEGRADED:", "WATCHER RECOVERED:"],
      `${shell}: an unreadable probe was silent or repeated:\n${out}`,
    );
    // The value and the absent comparison: an unreadable header is ERR with no
    // "< N needed" clause, never a number the gate then compares.
    assert.ok(
      out.includes(`WATCHER DEGRADED: ${HIDDEN}ERR — CI polling paused`),
      `${shell}: the line does not read the header as ERR with no comparison:\n${out}`,
    );
    assert.equal(count(out, "SLEEP"), 3, `${shell}: set -eu: an unreadable probe died before the tail sleep:\n${out}`);
  }
});

test("no probe is spent while the reported bucket already pauses the pass", () => {
  const log = join(DIR, "probe-log-reported");
  writeFileSync(log, "");
  const out = run({ RL: "5", HRL: "5", PRS: "7", HLOG: log }, 3);
  assert.equal(count(out, HIDDEN), 0, `the unreported bucket was reported while the floor already paused polling:\n${out}`);
  assert.equal(readFileSync(log, "utf8"), "", "the floor paused the tick and the probe was still spent");
});

test("neither bucket announces recovery while the other still pauses the pass", () => {
  // Tick 1: reported bucket low. Tick 2: it recovers but the unreported one is
  // low. Tick 3: both cover the pass. A RECOVERED for the reported bucket on
  // tick 2 would claim polling resumed on a tick the other gate then pauses.
  const rl = join(DIR, "seq-both-rl");
  const hrl = join(DIR, "seq-both-hrl");
  writeFileSync(rl, "5\n5000\n5000\n");
  writeFileSync(hrl, "5\n5000\n");
  const out = run({ RLSEQ: rl, HRLSEQ: hrl, MODE: "normal", PRS: "7" }, 3);
  const lines = out.split("\n").filter((l) => l.startsWith("WATCHER"));
  assert.deepEqual(
    lines.map((l) => l.replace(/ — .*/, "").replace(/=\d+.*/, "=")),
    ["WATCHER DEGRADED: core REST budget=", `WATCHER DEGRADED: ${HIDDEN}`, "WATCHER RECOVERED: core budget=", `WATCHER RECOVERED: ${HIDDEN}`],
    `wrong lines, or in the wrong order:\n${out}`,
  );
});

test("a PR already blind is reported by its own latch alone across an unreported-bucket pause", () => {
  // #42 is blind on tick 1. Tick 2 is paused by the unreported bucket, so no
  // per-PR line may appear for it (it is not polled). Tick 3 resumes and the
  // PR reads fine: the bucket recovers, then #42 recovers through its own latch.
  const seq = join(DIR, "seq-hrl-blind");
  writeFileSync(`${seq}.42`, "empty\nnormal\n");
  const hrl = join(DIR, "seq-hrl-blind-hrl");
  writeFileSync(hrl, "5000\n5\n5000\n");
  const out = run({ SEQ: seq, HRLSEQ: hrl, PRS: "42" }, 3);
  assert.deepEqual(events(out), ["D42", "D*", "R*", "R42"], `wrong events, or in the wrong order:\n${out}`);
});

// The WATCHER lines of each tick, as "D:<cause>"/"R:<cause>", sorted within the
// tick: these cases are about WHICH tick a recovery speaks on, not the order of
// lines inside one. A tick ends at its tail sleep.
const cause = (l) =>
  l.includes(CAPPED) || l.includes("under its --limit") ? "cap"
  : l.includes("open-PR list") || l.includes("cannot list open PRs") ? "list"
  : l.includes(HIDDEN) ? "hidden"
  : l.includes(BUDGET) || l.includes("core budget=") ? "budget"
  : "pr";
const perTick = (out) => {
  const ticks = [[]];
  for (const l of out.split("\n")) {
    if (l.startsWith("SLEEP")) ticks.push([]);
    else if (l.startsWith("WATCHER")) ticks.at(-1).push(`${l.includes("DEGRADED") ? "D" : "R"}:${cause(l)}`);
  }
  ticks.pop();
  return ticks.map((t) => t.sort());
};

// The list and cap latches recover on the tick the pass runs, never on the
// tick that reads the list back while a pass gate still pauses the pass.
// Tick 3 of each is the held latch's other half: the list fails again, or the
// list fills its limit again, while still latched, and must say nothing.
// One sequence value per probe the block makes: `rate_limit` is read every
// tick, the unreported-bucket probe only on a tick that read the list and
// cleared the reported gate — so the list case, whose ticks 1 and 3 fail the
// list, probes on ticks 2 and 4 alone.
const PAUSES = [
  // The reported bucket: a floor-clearing 201 is under 200 + 4 for any non-empty list.
  { gate: "the reported bucket", paused: "budget", env: "RLSEQ", list: "5000\n201\n5000\n5000\n", cap: "5000\n201\n5000\n5000\n" },
  { gate: "the unreported bucket", paused: "hidden", env: "HRLSEQ", list: "5\n5000\n", cap: "5000\n5\n5000\n5000\n" },
];

for (const { gate, paused, env, ...seqs } of PAUSES) {
  const files = (scenario) => {
    const f = join(DIR, `seq-${scenario}-${env}-pause-${paused}`);
    writeFileSync(f, seqs[scenario]);
    return { [env]: f };
  };

  test(`the open-PR list announces recovery only on the tick the pass runs, not while ${gate} pauses it`, () => {
    const list = join(DIR, `seq-list-pause-${paused}`);
    writeFileSync(list, "err\nok\nerr\nok\n");
    const out = run({ LISTSEQ: list, ...files("list"), MODE: "normal", PRS: "7" }, 4, "sh", { strict: true });
    assert.deepEqual(
      perTick(out),
      [["D:list"], [`D:${paused}`], [], ["R:list", `R:${paused}`].sort()],
      `the list recovery spoke on the wrong tick, or a held latch spoke again:\n${out}`,
    );
  });

  test(`the list cap announces recovery only on the tick the pass runs, not while ${gate} pauses it`, () => {
    const prs = join(DIR, `seq-prs-cap-pause-${paused}`);
    writeFileSync(prs, `${openPrs(250)}\n7\n${openPrs(250)}\n7\n`);
    const out = run({ PRSSEQ: prs, ...files("cap"), MODE: "normal" }, 4, "sh", { strict: true });
    assert.deepEqual(
      perTick(out),
      // Tick 3 runs its pass on a full page: the cap is still out, so it stays
      // latched and silent rather than recovering.
      [["D:cap"], [`D:${paused}`], [`R:${paused}`], ["R:cap"]],
      `the cap recovery spoke on the wrong tick, or a held latch spoke again:\n${out}`,
    );
  });
}

test("a list outage followed by a tick whose pass runs recovers on that very tick", () => {
  // The input the deferral must ACCEPT: nothing pauses the pass, so the
  // recovery is not held back a tick.
  const seq = join(DIR, "seq-list-run");
  writeFileSync(seq, "err\nok\n");
  const out = run({ LISTSEQ: seq, MODE: "normal", PRS: "7" }, 2);
  assert.deepEqual(perTick(out), [["D:list"], ["R:list"]], out);
});

// The CI edge. `ci-state` prints `runs[]` entries, never a top-level status, so
// the block must read terminal runs out of that array; a watcher reading
// `.status` off the payload matches nothing and fires no edge at all while its
// verdict latch looks healthy. One MODE value is one tick's payload: `runs:` and
// the array, which the stub prints as the payload's `runs` field.
const RUN = (runId, attempt, status, conclusion) => ({
  workflowFile: "ci.yml",
  event: "pull_request",
  runId,
  attempt,
  runHeadSha: "abc123",
  status,
  conclusion,
});
// What `ci-state` records for a workflow file that has no run on the head.
const NO_RUN = { workflowFile: "ci.yml", event: null, runId: null, attempt: null, runHeadSha: null, status: null, conclusion: null };
const runsTick = (...runs) => `runs:${JSON.stringify(runs)}`;
const EDGE = "CI TERMINAL";
const edges = (out) => out.split("\n").filter((l) => l.includes(EDGE));
let edgeSeqs = 0;
// One payload per tick, written one per line. A fresh file per call: the stub's
// counter lives beside it and a reused file would resume mid-sequence.
const edgeSeq = (...ticks) => {
  const seq = join(DIR, `seq-edge-${(edgeSeqs += 1)}`);
  writeFileSync(seq, `${ticks.join("\n")}\n`);
  return seq;
};
const shells = ["sh", "bash", "zsh"].filter(hasShell);

test("a completed run fires its CI edge once, and not again on the next tick", () => {
  for (const shell of shells) {
    for (const strict of [false, true]) {
      const done = runsTick(RUN(101, 1, "completed", "success"));
      const out = run({ SEQ: edgeSeq(done, done, done), PRS: "7" }, 3, shell, { strict });
      assert.deepEqual(edges(out), ["CI TERMINAL #7 101:1:success"], `${shell}${strict ? " under set -eu" : ""}: expected the edge once across three ticks, got:\n${out}`);
      assert.equal(count(out, "SLEEP"), 3, `${shell}: the edge path lost a tick's sleep:\n${out}`);
    }
  }
});

test("the CI edge line is not a WATCHER line, so it cannot be read as a latch event", () => {
  const out = run({ SEQ: edgeSeq(runsTick(RUN(101, 1, "completed", "failure"))), PRS: "7" }, 1);
  assert.deepEqual(edges(out), ["CI TERMINAL #7 101:1:failure"]);
  assert.equal(count(out, "WATCHER"), 0, out);
  assert.equal(count(out, "RECOVERED"), 0, out);
});

test("a run that is not completed never fires, and neither does the all-null entry of a file with no run", () => {
  for (const shell of shells) {
    const inProgress = runsTick(RUN(101, 1, "in_progress", ""), NO_RUN, RUN(102, 1, "queued", ""));
    const out = run({ SEQ: edgeSeq(inProgress, inProgress), PRS: "7" }, 2, shell, { strict: true });
    assert.deepEqual(edges(out), [], `${shell}: a non-terminal entry fired an edge:\n${out}`);
  }
});

test("a run that completes after being seen in progress fires on the tick it completes, once", () => {
  const out = run(
    {
      SEQ: edgeSeq(
        runsTick(RUN(101, 1, "in_progress", "")),
        runsTick(RUN(101, 1, "completed", "success")),
        runsTick(RUN(101, 1, "completed", "success")),
      ),
      PRS: "7",
    },
    3,
  );
  assert.deepEqual(edges(out), ["CI TERMINAL #7 101:1:success"], out);
  // Tick 2's edge sits between the second and third sleeps, not before the first.
  assert.ok(out.indexOf("SLEEP") < out.indexOf(EDGE), `the edge fired on tick 1, while the run was still in progress:\n${out}`);
});

test("a rerun — the same run id, a higher attempt — fires again", () => {
  const first = runsTick(RUN(101, 1, "completed", "failure"));
  const rerun = runsTick(RUN(101, 2, "completed", "success"));
  const out = run({ SEQ: edgeSeq(first, first, rerun, rerun), PRS: "7" }, 4, "sh", { strict: true });
  assert.deepEqual(edges(out), ["CI TERMINAL #7 101:1:failure", "CI TERMINAL #7 101:2:success"], out);
});

test("every completed run in one payload fires, each once, under zsh as under sh", () => {
  // Two workflow files, or two events, finish on one head: the loop splits the
  // jq output per run, never once over the whole blob.
  for (const shell of shells) {
    const both = runsTick(RUN(101, 1, "completed", "success"), RUN(102, 1, "completed", "failure"));
    const out = run({ SEQ: edgeSeq(both, both), PRS: "7" }, 2, shell, { strict: true });
    assert.deepEqual(edges(out), ["CI TERMINAL #7 101:1:success", "CI TERMINAL #7 102:1:failure"], `${shell}: got:\n${out}`);
  }
});

test("each open PR's terminal run fires under its own PR number", () => {
  for (const shell of shells) {
    const seq = edgeSeq(runsTick());
    writeFileSync(`${seq}.7`, `${runsTick(RUN(101, 1, "completed", "success"))}\n`);
    writeFileSync(`${seq}.9`, `${runsTick(RUN(202, 1, "completed", "failure"))}\n`);
    const out = run({ SEQ: seq, PRS: "7 9" }, 2, shell, { strict: true });
    assert.deepEqual(edges(out), ["CI TERMINAL #7 101:1:success", "CI TERMINAL #9 202:1:failure"], `${shell}: got:\n${out}`);
  }
});

test("a run two open PRs share fires under each PR's number, once each", () => {
  // Two open PRs from one head branch into different bases list the same runs:
  // ci-state reads runs by branch. `seen` is keyed by PR as well, so one PR's
  // edge never silences the other's.
  for (const shell of shells) {
    const shared = runsTick(RUN(101, 1, "completed", "success"));
    const seq = edgeSeq(runsTick());
    writeFileSync(`${seq}.7`, `${shared}\n${shared}\n`);
    writeFileSync(`${seq}.9`, `${shared}\n${shared}\n`);
    const out = run({ SEQ: seq, PRS: "7 9" }, 2, shell, { strict: true });
    assert.deepEqual(edges(out), ["CI TERMINAL #7 101:1:success", "CI TERMINAL #9 101:1:success"], `${shell}: got:\n${out}`);
  }
});

test("a payload with no runs at all fires nothing, writes nothing to stderr, and raises no degraded line", () => {
  // Defensive: every ci-state payload carries `runs` except the rate-limited
  // one, which the verdict guard skips first. A payload missing `runs` must
  // still fire nothing, and `.runs[]?` must not turn the missing field into
  // an error.
  for (const shell of shells) {
    const { stdout, stderr } = runFull({ MODE: "normal", PRS: "7" }, 2, shell, { strict: true });
    assert.deepEqual(edges(stdout), [], `${shell}: got:\n${stdout}`);
    assert.equal(count(stdout, "WATCHER"), 0, `${shell}: a runs-less payload raised a WATCHER line:\n${stdout}`);
    assert.equal(stderr, "", `${shell}: a runs-less payload wrote to stderr:\n${stderr}`);
  }
});

// The per-PR line carries ci-state's reason, the last non-empty line of its
// stderr, and the latch is per PR and cause.
const reasonLines = (out) => out.split("\n").filter((l) => l.startsWith("WATCHER"));
const blindLine = (pr, why) => `WATCHER DEGRADED: no usable ci-state reading for #${pr} — silence is NOT green — ${why}`;
const recoveredLine = (pr) => `WATCHER RECOVERED: ci-state reading #${pr} again — CI polling resumed`;
const DRIFT = "ci-state: the cache's candidates (a.yml) differ from the workflow files at the base tip (b.yml)";
const REBASE = "ci-state: the base commit abc holds workflow files but none of the selected ones (b.yml) — the PR needs a rebase";

test("a changed cause speaks again, a lasting one once, and one RECOVERED follows", () => {
  for (const shell of shells) {
    const seq = join(DIR, `seq-cause-${shell}`);
    writeFileSync(seq, [DRIFT, DRIFT, REBASE, REBASE].map((w) => `err:${w}\n`).join("") + "normal\nnormal\n");
    const out = run({ SEQ: seq, PRS: "42" }, 6, shell, { strict: true });
    assert.deepEqual(reasonLines(out), [blindLine(42, DRIFT), blindLine(42, REBASE), recoveredLine(42)], `${shell}:\n${out}`);
  }
});

test("two PRs blind for different causes each keep their own latch, whatever the reason holds", () => {
  const odd = `ci-state: gh said "no" to 'x' * \\c $HOME \`id\``;
  for (const shell of shells) {
    const seq = join(DIR, `seq-odd-${shell}`);
    writeFileSync(`${seq}.4`, `err:${odd}\nerr:${odd}\nerr:${odd}\nnormal\n`);
    writeFileSync(`${seq}.42`, `err:${REBASE}\nerr:${REBASE}\nerr:${REBASE}\nerr:${REBASE}\n`);
    const out = run({ SEQ: seq, PRS: "4 42" }, 4, shell, { strict: true });
    assert.deepEqual(reasonLines(out), [blindLine(4, odd), blindLine(42, REBASE), recoveredLine(4)], `${shell}:\n${out}`);
  }
});

test("an unusable reading with nothing on stderr prints the line with no reason, neither an earlier PR's nor its own stdout", () => {
  const bare = (pr) => `WATCHER DEGRADED: no usable ci-state reading for #${pr} — silence is NOT green`;
  for (const shell of shells) {
    const seq = join(DIR, `seq-bare-${shell}`);
    writeFileSync(`${seq}.4`, `err:${REBASE}\nerr:${REBASE}\n`);
    writeFileSync(`${seq}.7`, "empty\nempty\n");
    writeFileSync(`${seq}.9`, "garbage\ngarbage\n");
    const out = run({ SEQ: seq, PRS: "4 7 9" }, 2, shell, { strict: true });
    assert.deepEqual(reasonLines(out), [blindLine(4, REBASE), bare(7), bare(9)], `${shell}:\n${out}`);
  }
});

// #4725. `gh api` takes no host from the checkout, so the block names it one
// before its first call, whatever GH_HOST it inherited.
test("an unresolved host is reported once with gh's reason, polls nothing, and recovers without a re-arm", () => {
  for (const shell of shells) {
    const hosts = join(DIR, `seq-host-${shell}`);
    writeFileSync(hosts, "err:run \\new gh auth login\nhttp://ghe.example/o/r\nhttps://ghe.example/o/r\n");
    const hlog = join(DIR, `host-${shell}.log`);
    writeFileSync(hlog, "");
    const out = run({ HOSTSEQ: hosts, HOSTLOG: hlog, PRS: "7", GH_HOST: "elsewhere.example" }, 4, shell, { strict: true });
    assert.deepEqual(reasonLines(out), [
      "WATCHER DEGRADED: cannot resolve the checkout's GitHub host — CI polling paused, silence is NOT green — HTTP 401; run \\new gh auth login",
      "WATCHER RECOVERED: GitHub host ghe.example resolved — CI polling resumed",
    ], `${shell}:\n${out}`);
    assert.equal(count(out, "SLEEP 120"), 4, `${shell}: the unresolved ticks must still pace, got:\n${out}`);
    const asked = readFileSync(hlog, "utf8").split("\n").filter(Boolean);
    assert.equal(asked.length, 4, `${shell}: two resolved ticks make two api calls each, the unresolved ones none, got ${asked}`);
    assert.deepEqual([...new Set(asked)], ["ghe.example"], `${shell}: every api call asks the checkout's host`);
    assert.equal(readFileSync(`${hosts}.n`, "utf8").trim(), "3", `${shell}: a resolved host is looked up again`);
  }
});
