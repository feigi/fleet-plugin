import { test } from "node:test";
import assert from "node:assert";
import { readFileSync, writeFileSync, existsSync, rmSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { tempDir } from "./support/temp-dir.mjs";
import { join } from "node:path";
import { stripComments } from "./support/strip-comments.mjs";
import { writeExecStub } from "./support/exec-stub.mjs";
import { seededRepo } from "./support/label-map-seed.mjs";

const ARG_MODULE = fileURLToPath(new URL("../plugin/scripts/arg.mjs", import.meta.url));

// #367 replaced seven private copies of die() with arg.mjs's makeDie(), and
// that migration is the load-bearing half of the change: board.mjs and
// ledger.mjs were still on the async console.error shape #176/#328/#363 exist
// to kill, and the other five on writeSync variants that had drifted apart.
// Nothing pinned the wiring. Reverting board.mjs and ledger.mjs to their
// pre-#367 console.error die() left the whole suite green at 640/640
// (measured), so the bug this refactor closes could walk straight back in on
// the next edit or merge resolution.
//
// THREE assertions per consumer, because each alone is vacuous:
//   - the WIRING line alone pins a NAME, not a module. candidates.mjs can
//     declare its own local console.error makeDie(), keep the wiring line
//     byte-identical, and the suite stays green at 640/640 (measured).
//   - the IMPORT alone leaves a script free to import makeDie and then bind
//     die to something else entirely.
//   - both together still miss a wrong NAME CONSTANT: `const NAME =
//     "wrongname"` makes every refusal claim to come from another script, and
//     the full suite stays green for six of the seven (measured — only
//     candidates is covered, by its own `/^candidates: …/m` assertions).
//
// The SHAPE makeDie() itself must have — the try around the write, with
// process.exit(2) unconditionally after it — is pinned in candidates.test.mjs,
// next to the EAGAIN race that motivates it. The write LOOP it delegates to is
// arg.mjs's writeAll(), pinned and EXECUTED once further down this file
// (#1549); until then it was hand-copied into three scripts and its regex into
// three test files. This file pins that every consumer actually reaches die()
// — a source text-lift pin tests a COPY, so the call site is what makes the
// lifted shape load-bearing.
//
// Line-anchored under /m where an anchor helps, but deliberately WITHOUT `$`
// terminators: a trailing comment on a pinned line is a legitimate edit and
// must not turn these red (measured).
//
// The list is spelled out rather than discovered by globbing for files that
// import arg.mjs: a discovered set silently SHRINKS when a consumer drops the
// import, which is precisely the regression being pinned. A consumer added
// later has to be added here deliberately.
const CONSUMERS = ["board", "candidates", "ci-state", "diff-stats", "fleet-event", "fleet-tick", "ledger", "report-schema"];
// board.mjs takes NAME and die() from board-common.mjs, which its gather and
// server halves share, so that is where board's wiring is read.
const WIRED_IN = { board: "board-common" };

test("every fleet script wires die() to arg.mjs's makeDie under its own NAME — the #367 migration, pinned", () => {
  for (const name of CONSUMERS) {
    const src = stripComments(readFileSync(fileURLToPath(new URL(`../plugin/scripts/${WIRED_IN[name] ?? name}.mjs`, import.meta.url)), "utf8"));
    assert.match(
      src,
      /^import \{[^}]*\bmakeDie\b[^}]*\} from "\.\/arg\.mjs";/m,
      `${name}.mjs must import makeDie from ./arg.mjs, not define its own die()`,
    );
    assert.match(
      src,
      /^(?:export )?const die = makeDie\(NAME\);/m,
      `${name}.mjs must bind die to makeDie(NAME) at module scope`,
    );
    assert.match(
      src,
      new RegExp(`const NAME = "${name}";`),
      `${name}.mjs's NAME must be its own script name, or its refusals misidentify themselves`,
    );
    if (WIRED_IN[name]) {
      assert.match(
        stripComments(readFileSync(fileURLToPath(new URL(`../plugin/scripts/${name}.mjs`, import.meta.url)), "utf8")),
        new RegExp(`^import \\{[^}]*\\bdie\\b[^}]*\\} from "\\./${WIRED_IN[name]}\\.mjs";`, "m"),
        `${name}.mjs must take die from ./${WIRED_IN[name]}.mjs`,
      );
    }
  }
});

// The leading newline in makeDie()'s writeSync is documented there as
// "load-bearing, not formatting", and nothing pinned it: dropping it left all
// 640 tests green (measured). Every existing refusal assertion matches
// line-anchored against stderr that carries no concurrently-draining child
// output — which is the exact condition the newline exists for, so none of
// them can see it.
//
// Pinned behaviourally rather than as another source regex: the harm is a
// runtime property (the refusal landing mid-line behind a partial line already
// on fd 2), and a regex over the template literal would pin the spelling while
// still proving nothing about what reaches the fd.
test("die()'s refusal starts its own line even when a partial line is already on fd 2", () => {
  const dir = tempDir("arg-die-");
  writeFileSync(join(dir, "arg.mjs"), readFileSync(ARG_MODULE));
  writeFileSync(join(dir, "run.mjs"), [
    'import { writeSync } from "node:fs";',
    'import { makeDie } from "./arg.mjs";',
    'writeSync(2, "forwarded child stderr with no trailing newline");',
    'makeDie("probe")("refused");',
    "",
  ].join("\n"));

  const r = spawnSync(process.execPath, [join(dir, "run.mjs")], { encoding: "utf8" });
  assert.equal(r.status, 2, r.stderr);
  assert.match(r.stderr, /^probe: refused$/m);
});

// ── #299/#328: the guard around die()'s own writeSync, EXECUTED ───────────
//
// makeDie()'s try/catch exists because fd 2 goes non-blocking once enough
// forwarded child stderr is queued on a pipe: writeSync then throws EAGAIN,
// and uncaught that throw skips process.exit(2), leaving Node's default exit
// 1. For ci-state.mjs the inversion is not a confusing failure but a WRONG
// ANSWER — its own vocabulary spends 1 on "gate not satisfied", so a tool that
// could not read reads as a legitimate verdict the fleet then gates on.
//
// candidates.test.mjs already pins the guard's source SHAPE, and that pin is
// deterministic — but it is a text pin, and it stops at `buf = buf.subarray(writeSync(2, buf));`.
// It says nothing about what the catch does or whether the exit below still
// runs: `catch { process.exit(1); }` satisfies it (measured, green) and is the
// whole defect back. Nothing in this repo EXECUTED the catch until here.
//
// Two tests, because neither covers the other and only one of them works on
// every platform — see each for its own measurements.

test("die() keeps exit 2 when its own writeSync throws — the guard executed, not lifted", () => {
  // The write is made to fail deterministically instead of by racing a pipe:
  // fd 2 is closed, so writeSync throws EBADF. A different errno from the
  // EAGAIN in the field, the same and only thing die() promises about it — the
  // message may be lost, the exit code may not.
  //
  // Measured on darwin: guarded, exit 2; with the try/catch reverted, exit 1.
  // That is the #299 inversion itself, reproduced without the race, so this is
  // the assertion that discriminates on a machine where EAGAIN never fires.
  const dir = tempDir("arg-die-throw-");
  writeFileSync(join(dir, "arg.mjs"), readFileSync(ARG_MODULE));
  writeFileSync(join(dir, "run.mjs"), [
    'import { closeSync } from "node:fs";',
    'import { makeDie } from "./arg.mjs";',
    "closeSync(2);",
    'makeDie("probe")("refused");',
    "",
  ].join("\n"));

  const r = spawnSync(process.execPath, [join(dir, "run.mjs")], { encoding: "utf8" });
  // No stderr to quote in the message — the fd this process would report on is
  // the one the test closed.
  assert.equal(r.status, 2, `exit ${r.status}: die()'s writeSync threw and took the exit code with it`);
});

// die()'s EAGAIN retry loop resumes short writes and waits out transient
// backpressure, but #889's loop originally had no cap: a stderr reader that
// stays open but never drains — not just a slow one — left writeSync
// throwing EAGAIN forever, so process.exit(2) never ran and the guarantee
// this file exists to keep was traded for an indefinite hang.
// MAX_EAGAIN_RETRIES bounds it: past the cap the loop gives up on the
// message and falls through to exit 2 anyway, same as a non-EAGAIN error
// already did.
//
// Reproduced with a real non-blocking pipe, not a mock: fcntl sets O_NONBLOCK
// on the write end before the child ever touches it, so the OS — not a stub
// — is what throws EAGAIN. The read end is held open but never read, which is
// the case this pins: closing it instead would make every write EPIPE, a
// different (already-handled) failure this loop's cap is not needed for.
test("die() exits 2 within a bound even when stderr is a saturated pipe whose reader never drains — #889's retry cap", (t) => {
  if (spawnSync("python3", ["-c", ""]).status !== 0) return t.skip("needs python3");
  const dir = tempDir("arg-die-stall-");
  writeFileSync(join(dir, "arg.mjs"), readFileSync(ARG_MODULE));
  writeFileSync(join(dir, "run.mjs"), [
    'import { makeDie } from "./arg.mjs";',
    'makeDie("probe")("refused");',
    "",
  ].join("\n"));

  const harness = [
    "import fcntl, os, subprocess, sys, time",
    "r, w = os.pipe()",
    "fcntl.fcntl(w, fcntl.F_SETFL, fcntl.fcntl(w, fcntl.F_GETFL) | os.O_NONBLOCK)",
    "try:",
    "    while True:",
    "        os.write(w, b'x' * 65536)",
    "except BlockingIOError:",
    "    pass",
    "start = time.time()",
    "proc = subprocess.Popen(sys.argv[1:], stderr=w, stdout=subprocess.DEVNULL)",
    "os.close(w)",
    "try:",
    "    code = proc.wait(timeout=5)",
    "except subprocess.TimeoutExpired:",
    "    proc.kill()",
    "    proc.wait()",
    "    print('TIMEOUT')",
    "    sys.exit(1)",
    "print(f'EXIT={code} ELAPSED={time.time() - start:.3f}')",
  ].join("\n");

  const r = spawnSync("python3", ["-c", harness, process.execPath, join(dir, "run.mjs")], { encoding: "utf8" });
  assert.match(
    r.stdout,
    /^EXIT=2 ELAPSED=\d/m,
    `die() must exit 2 within the bound against a permanently saturated pipe; got stdout=${r.stdout} stderr=${r.stderr}`,
  );
});

// How large a first write must be to come back SHORT from the fd a spawnSync
// child sees as stderr. That fd is a Unix SOCKET on both platforms (fstat:
// isSocket()), and what one non-blocking write to it takes differs. darwin's
// is 65,536 bytes, every time. Linux has a floor and no ceiling: a write at or
// under 146,176 bytes went through whole in every trial, and past it one
// usually takes exactly 146,176 — but the parent drains the socket while the
// write is still in the kernel, so a write that races a quick enough reader
// goes through WHOLE at any size (measured for #1730; ci-state.test.mjs
// carries the table).
// #1722 sized this fixture against 584,704, the largest first write in its
// own sample, and that was never a bound: on CI a 2 MiB first write has gone
// through whole, on main among other branches
// (https://github.com/feigi/fleet-plugin/actions/runs/36019414829).
// So no size makes one spawn's short write certain, and this one is not what
// the tests rely on for it — SHORT_WRITE_ATTEMPTS is. 2 MiB stays because it
// is the size CI's whole-write rate was measured at, and it stays under the
// 8 MiB maxBuffer the probes spawn with.
const SHORT_WRITE_BYTES = 2 * 1024 * 1024;
// What the fixture guards compare against: the floor above, measured and
// independent of SHORT_WRITE_BYTES (#1722) — a guard compared against the
// constant a fixture is built from can never be false. A payload at or under
// it goes out in one write on Linux however it is written, so a probe that
// small could never short-write there at all. Same name and number as
// ci-state.test.mjs's own constant, which carries the measurement.
const LINUX_FIRST_WRITE_BYTES = 146_176;
// How many spawns a probe gets to see its first write come back short. A whole
// first write on Linux is the race above, not a defect, so the probe is run
// again rather than failed on it. The cap is what keeps the short-write
// assertion able to fail: an fd that no longer short-writes at all — a Node
// release that initialises streams blocking, say — goes through whole on
// every spawn, and the test still reds, after this many.
const SHORT_WRITE_ATTEMPTS = 10;

// Spawns a #1548 probe until the first write it recorded came back short, at
// most SHORT_WRITE_ATTEMPTS times, and returns that last spawn and its record.
// Only a whole first write is retried: anything else — a short write, EAGAIN,
// a failed write, a probe that died before recording — is the test's own to
// judge, so it stops there too. The record is removed before each spawn so a
// probe that dies cannot be judged on the previous spawn's numbers.
function spawnUntilShortWrite(runScript, recordPath) {
  for (let attempts = 1; ; attempts++) {
    rmSync(recordPath, { force: true });
    const r = spawnSync(process.execPath, [runScript], { encoding: null, maxBuffer: 8 * 1024 * 1024 });
    const record = existsSync(recordPath) ? JSON.parse(readFileSync(recordPath, "utf8")) : undefined;
    if (!record || record.firstWriteBytes !== record.payloadBytes || attempts === SHORT_WRITE_ATTEMPTS) {
      return { r, record, attempts };
    }
  }
}

// ── #1548: die()'s writeSync loop delivers the FULL message, EXECUTED ────
//
// The retry-cap test above only proves the loop gives up in time against a
// pipe that never drains at all; it says nothing about what a loop that DOES
// keep draining actually delivers. #889's source-shape pin has the same gap,
// and it is not candidates.mjs that holds it: the pin lives in
// candidates.test.mjs and matches arg.mjs's own source, read through that
// file's ARG_MODULE. candidates.mjs only CALLS die() — makeDie(NAME) moved
// the shape out of it in #367, as the comment sitting beside that pin in
// candidates.test.mjs records. A mutant that collapses the whole while loop
// to one bare `writeSync(2, buf)` still matches a pin anchored on the try
// block's shape, and a short write from that single call would silently
// truncate the message with nothing here to catch it.
//
// fd 2's non-blocking state is forced deterministically, no fcntl or python3
// needed: `console.error("")` lazily initialises Node's own stream object for
// fd 2, and that initialisation is what puts a pipe fd into O_NONBLOCK — the
// exact mechanism ci-state.mjs's own vlog relies on. Once fd 2
// is non-blocking, a single writeSync of a buffer larger than one pipe buffer
// SHORT-WRITES rather than blocking until spawnSync's reader drains it —
// always on darwin, and on Linux on all but the spawns that lose the race
// SHORT_WRITE_ATTEMPTS exists for.
//
// Neither half of that precondition shows up in the delivered bytes, so both
// are ASSERTED here rather than assumed. A fixture that stopped outgrowing
// one pipe buffer, a Node release that initialises streams blocking, or a
// maintainer swapping `console.error("")` for a direct `writeSync(2, "\n")`
// would each retire this pin silently — measured against that last shape,
// one write took the whole payload and the collapsed-loop mutant passed. So
// the fixture records what its own first write returned and the test asserts
// it came back SHORT on one of its spawns, the same standard
// ci-state.test.mjs holds its pipe fixtures to when it asserts they still
// outgrow the buffer.
//
// die()'s own catch swallows the message but never the exit code, so exit 2
// is not what discriminates the loop from a bare call — both reach it. What
// discriminates them is whether every byte after the first short write ever
// arrives: a bare call stops at the first short write, the loop resumes from
// writeSync's own return value until the buffer is empty or the retry cap
// gives up, and spawnSync's default draining is fast enough that the cap is
// never the limiting factor here (measured: every run delivered the message
// whole).
test("die() resumes from a genuine short write and delivers the full message, not just the first pipe buffer", (t) => {
  const dir = tempDir("arg-die-short-");
  // The fixture embeds the message, so this is the largest dir this file
  // creates; reaped here the way staleness.test.mjs reaps its own repos.
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(join(dir, "arg.mjs"), readFileSync(ARG_MODULE));
  const msg = "x".repeat(SHORT_WRITE_BYTES);
  // die()'s own write, whole: its leading newline, the bound name, the message.
  const expected = Buffer.from(`\nprobe: ${msg}\n`);
  const firstWrite = join(dir, "first-write.json");
  writeFileSync(join(dir, "run.mjs"), [
    'import { writeFileSync, writeSync } from "node:fs";',
    'import { makeDie } from "./arg.mjs";',
    '// Lazily touching fd 2 through console.error puts it in O_NONBLOCK.',
    'console.error("");',
    '// Measure that state before die() runs instead of trusting it: with fd 2',
    '// non-blocking this comes back SHORT, and with fd 2 blocking it takes',
    '// every byte in this one call. EAGAIN is recorded as 0 — a blocking fd',
    '// never raises it. The unwritten remainder is deliberately never retried,',
    '// so stderr is the newline console.error printed, exactly the recorded',
    "// count of filler, then die()'s own write and nothing else.",
    `const filler = Buffer.alloc(${expected.length}, 0x70);`,
    "let firstWriteBytes;",
    "try {",
    "  firstWriteBytes = writeSync(2, filler);",
    "} catch (e) {",
    '  firstWriteBytes = e.code === "EAGAIN" ? 0 : -1;',
    "}",
    `writeFileSync(${JSON.stringify(firstWrite)}, JSON.stringify({ payloadBytes: filler.length, firstWriteBytes }));`,
    `makeDie("probe")(${JSON.stringify(msg)});`,
    "",
  ].join("\n"));

  const { r, record, attempts } = spawnUntilShortWrite(join(dir, "run.mjs"), firstWrite);
  assert.equal(r.status, 2, `die() must still exit 2: stderr had ${r.stderr?.length} bytes`);
  // Guarded on the size of the write die() has to make, not on the bytes that
  // arrived: a truncated delivery is itself about one buffer long, so a guard
  // over the captured stderr would fire on a real defect and blame the
  // fixture for it — the trap ci-state.test.mjs documents above its own
  // stderr-completeness pin.
  assert.ok(
    expected.length > LINUX_FIRST_WRITE_BYTES,
    `fixture no longer outgrows one write on Linux (${expected.length} bytes, floor ${LINUX_FIRST_WRITE_BYTES}), so this test would pass without proving anything`,
  );
  const { payloadBytes, firstWriteBytes } = record;
  assert.ok(
    firstWriteBytes >= 0 && firstWriteBytes < payloadBytes,
    `fd 2 took all ${payloadBytes} bytes in one write on each of ${attempts} spawns, so nothing short-wrote and a collapsed loop would pass this test too (last first write returned ${firstWriteBytes})`,
  );
  // Reverting the loop to one bare writeSync leaves die()'s own write stopped
  // at its first short write (measured: one pipe buffer's worth arrived in
  // place of the whole message), so this is false on that shape and true only
  // once every retried write lands.
  assert.ok(
    r.stderr.subarray(1 + firstWriteBytes).equals(expected),
    `die() dropped bytes across a short write: got ${r.stderr.length - 1 - firstWriteBytes}, expected ${expected.length}`,
  );
  assert.equal(
    r.stderr.length,
    1 + firstWriteBytes + expected.length,
    `stderr must be the newline console.error printed, the filler that landed, then die()'s message and nothing else`,
  );
});

// ── #1549: writeAll(), the one loop the three callers now share ──────────
//
// die() here, staleness.mjs's verdict() and ci-state.mjs's verdict writes each
// hand-rolled this loop, held in step by a comment reading "mirrors emit()"
// and by nothing executable — and they HAD already drifted: emit() was the one
// that never grew #889's retry cap, so the copy nobody re-read was the copy
// that could hang. The loop is arg.mjs's writeAll() now, pinned ONCE here at
// its definition rather than as three near-identical regexes in three files.
//
// The shape pin and the executed tests below are not redundant. The pin
// cannot see what the loop DELIVERS. The executed tests cannot see a loop
// rewritten behaviourally-identically but hand-copied back into a caller,
// which is the regression this ticket exists to prevent.
test("writeAll()'s loop consumes writeSync's return value, resets its EAGAIN retry count on progress, and caps the retry — the single definition the three callers share", () => {
  const source = stripComments(readFileSync(ARG_MODULE, "utf8"));
  // Names the FILE when writeAll is renamed or deleted: the regex alone would
  // then fail as an opaque match-against-undefined. The same standard
  // ci-state.test.mjs holds its own pin to.
  assert.equal(
    source.match(/^\s*export function writeAll\(/gm)?.length,
    1,
    "arg.mjs declares writeAll() more than once, or not at all — every caller's write loop is meant to be this one definition",
  );
  assert.match(
    source,
    /^\s*export function writeAll\(fd, text\) \{\s*^\s*let buf = Buffer\.from\(text\);\s*^\s*let retries = 0;\s*^\s*while \(buf\.length\) \{\s*^\s*try \{\s*^\s*const written = writeSync\(fd, buf\);\s*^\s*if \(written > 0\) retries = 0;\s*^\s*buf = buf\.subarray\(written\);/m,
  );
  // The cap and the wait, which the fragment above stops short of — #889's
  // whole content, and the clause emit() was missing before #1549 merged the
  // three copies. Measured: collapsing the loop to a bare `writeSync(fd,
  // Buffer.from(text))` reds the regex above while leaving candidates.test.mjs's
  // die() wiring pin GREEN, and hoisting die()'s template out of its try reds
  // that one while leaving these green — the two pins discriminate different
  // defects and neither substitutes for the other.
  assert.match(
    source,
    /^\s*if \(e\.code !== "EAGAIN" \|\| \+\+retries > MAX_EAGAIN_RETRIES\) return false;\s*^\s*Atomics\.wait\(IDLE, 0, 0, 1\);/m,
  );
});

// The half that a suite feeding this function only FAILING fds can never pin:
// what writeAll must ACCEPT. Its false return is a positive claim that bytes
// were lost, and staleness.mjs's verdict() turns that claim straight into a
// could-not-check downgrade and exit 2 — so a writeAll that answered false
// after a merely SHORT write would convert healthy verdicts into failures on
// exactly the saturated-pipe caller the loop was written for. A short write is
// the ordinary case on a non-blocking fd, not an error, and nothing else in
// this suite says so: every other test here asserts the BYTES arrive, which a
// loop returning a wrong `false` would still satisfy.
//
// Same fixture as the die() short-write test above — console.error puts fd 2
// in O_NONBLOCK, and the first write's own return value is recorded to prove
// the fd really did short-write rather than take everything at once, retried
// the same way when a spawn loses the race.
test("writeAll() returns true and delivers every byte across a genuine short write — the case it must never refuse", (t) => {
  const dir = tempDir("arg-writeall-short-");
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(join(dir, "arg.mjs"), readFileSync(ARG_MODULE));
  const payload = "w".repeat(SHORT_WRITE_BYTES);
  const expected = Buffer.from(payload);
  const result = join(dir, "result.json");
  writeFileSync(join(dir, "run.mjs"), [
    'import { writeFileSync, writeSync } from "node:fs";',
    'import { writeAll } from "./arg.mjs";',
    '// Lazily touching fd 2 through console.error puts it in O_NONBLOCK.',
    'console.error("");',
    `const filler = Buffer.alloc(${expected.length}, 0x70);`,
    "let firstWriteBytes;",
    "try {",
    "  firstWriteBytes = writeSync(2, filler);",
    "} catch (e) {",
    '  firstWriteBytes = e.code === "EAGAIN" ? 0 : -1;',
    "}",
    `const ok = writeAll(2, ${JSON.stringify(payload)});`,
    `writeFileSync(${JSON.stringify(result)}, JSON.stringify({ payloadBytes: filler.length, firstWriteBytes, ok }));`,
    "",
  ].join("\n"));

  const { r, record, attempts } = spawnUntilShortWrite(join(dir, "run.mjs"), result);
  assert.equal(r.status, 0, `the probe itself failed: ${r.stderr?.subarray(0, 400)}`);
  assert.ok(
    expected.length > LINUX_FIRST_WRITE_BYTES,
    `fixture no longer outgrows one write on Linux (${expected.length} bytes, floor ${LINUX_FIRST_WRITE_BYTES}), so this test would pass without proving anything`,
  );
  const { payloadBytes, firstWriteBytes, ok } = record;
  assert.ok(
    firstWriteBytes >= 0 && firstWriteBytes < payloadBytes,
    `fd 2 took all ${payloadBytes} bytes in one write on each of ${attempts} spawns, so nothing short-wrote and this proves nothing about resuming (last first write returned ${firstWriteBytes})`,
  );
  assert.equal(
    ok,
    true,
    "writeAll reported a lost write after a survivable short write — verdict() would downgrade a healthy verdict to could-not-check on this",
  );
  assert.ok(
    r.stderr.subarray(1 + firstWriteBytes).equals(expected),
    `writeAll dropped bytes across a short write: got ${r.stderr.length - 1 - firstWriteBytes}, expected ${expected.length}`,
  );
});

// The other direction, and the one verdict()'s downgrade is actually built on:
// a write that is genuinely lost has to come back false, or a caller that
// promised "a failed write is a could-not-check" silently reports success.
test("writeAll() returns false when the write is genuinely lost, not merely delayed", (t) => {
  const dir = tempDir("arg-writeall-lost-");
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(join(dir, "arg.mjs"), readFileSync(ARG_MODULE));
  writeFileSync(join(dir, "run.mjs"), [
    'import { closeSync } from "node:fs";',
    'import { writeAll } from "./arg.mjs";',
    "// fd 2 closed, so writeSync throws EBADF — a non-EAGAIN errno, the shape",
    "// that loses the bytes outright rather than the one worth waiting out.",
    "closeSync(2);",
    'const ok = writeAll(2, "this cannot land");',
    "process.stdout.write(JSON.stringify({ ok }));",
    "",
  ].join("\n"));

  const r = spawnSync(process.execPath, [join(dir, "run.mjs")], { encoding: "utf8" });
  assert.equal(r.status, 0, `the probe itself failed: ${r.stdout}`);
  assert.deepEqual(
    JSON.parse(r.stdout),
    { ok: false },
    "writeAll must report a lost write rather than swallow it — verdict()'s could-not-check downgrade is built on this return",
  );
});

// Read out of arg.mjs rather than written down twice. The test below claims
// its transfer crosses this cap; a cap that moved and a fixture that did not
// must red there rather than pass quietly on a payload that no longer
// reaches it.
const MAX_EAGAIN_RETRIES = Number(
  stripComments(readFileSync(ARG_MODULE, "utf8")).match(/^const MAX_EAGAIN_RETRIES = (\d+);/m)?.[1],
);

// #1549 regression: retries must reset on forward progress, or the cap bounds
// CUMULATIVE EAGAINs across the whole transfer instead of a no-progress
// stall. A reader that is merely slow — alive, busy, but still draining —
// must get its full payload; only a reader that never drains at all should
// ever hit the cap.
//
// Reproduced with a real O_NONBLOCK pipe, not a mock: the child inherits the
// write end (via `pass_fds`, not fd 2, so writeAll's own fd argument is
// exercised directly), and the parent drains it a page at a time, reading
// ONLY from a pipe FIONREAD reports FULL. That pacing is what makes the
// stall count a measurement rather than a hope (#1689): a full pipe the
// writer still holds payload for is an EAGAIN it has already taken, so every
// paced read is one CONFIRMED stall. The payload is sized off the pipe's own
// measured capacity — capacity, plus a page for each stall wanted — so how
// many stalls the transfer takes is arithmetic, not a property of how this
// machine happened to schedule the two processes.
//
// STALLS is asserted past MAX_EAGAIN_RETRIES because that is what makes the
// green mean anything. The first version of this test paced its reader with
// 1ms sleeps and asserted only the delivered bytes; it did kill the mutant
// (measured 10/10 on darwin), but the number of stalls it produced was an
// accident of the machine and nothing looked at it — a bigger pipe, a faster
// reader or a cheaper Atomics.wait could have dropped the transfer under the
// cap and left it passing while pinning nothing. Below the cap, a retry
// counter that resets and one that accumulates deliver the same payload.
//
// Nothing here starves the writer: the reader reads the instant FIONREAD
// says full, with no sleep in between, and the worst gap between paced reads
// is REPORTED rather than asserted — a green run already implies every stall
// stayed under the cap, so the number's job is to separate "the reset is
// gone" from "this machine starved the writer past the cap" when this reds.
// Measured 3.1ms against a 200ms budget.
//
// The reader frees a PAGE per read, not a token 256 bytes, and that is
// load-bearing on both platforms: a write of at most PIPE_BUF — 512 on
// darwin, 4096 on Linux, per each one's limits.h — is ATOMIC, so a writer
// holding a tail that small takes EAGAIN rather than a partial write
// whenever the reader has freed less room than the tail needs. At 256-byte
// reads the two deadlock at the end of the payload, measured on darwin at
// exactly `payload - capacity - 256` bytes delivered, 8/8 runs — the writer
// spending its whole cap on a reader that is itself waiting for a pipe that
// can never fill again. A page always leaves room for an atomic tail.
//
// Measured against the pre-fix shape (`if (written > 0) retries = 0;`
// deleted): ok:false at 184-190 confirmed stalls of the 300 this transfer
// takes, around 63% of the payload delivered, 3/3 runs.
test("writeAll() delivers the full payload across more confirmed EAGAIN stalls than MAX_EAGAIN_RETRIES — progress must RESET the retry count, not merely extend it", (t) => {
  if (spawnSync("python3", ["-c", ""]).status !== 0) return t.skip("needs python3");
  assert.ok(
    Number.isFinite(MAX_EAGAIN_RETRIES),
    "arg.mjs no longer declares `const MAX_EAGAIN_RETRIES = <digits>;` — this test cannot say what its transfer has to cross",
  );
  const dir = tempDir("arg-writeall-slowdrain-");
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(join(dir, "arg.mjs"), readFileSync(ARG_MODULE));
  // Half again the cap: far enough past it that an accumulating counter
  // cannot reach the end of the payload, near enough that the whole transfer
  // — one 1ms Atomics.wait per stall — still runs in well under a second.
  const stallTarget = MAX_EAGAIN_RETRIES + Math.ceil(MAX_EAGAIN_RETRIES / 2);
  const chunkBytes = 4096;
  writeFileSync(join(dir, "run.mjs"), [
    'import { writeAll } from "./arg.mjs";',
    "const [fd, bytes] = process.argv.slice(2).map(Number);",
    'const ok = writeAll(fd, "z".repeat(bytes));',
    "process.stdout.write(JSON.stringify({ ok }));",
    "",
  ].join("\n"));

  const harness = [
    "import array, fcntl, os, select, subprocess, sys, termios, time",
    "chunk, wanted = int(sys.argv[1]), int(sys.argv[2])",
    "r, w = os.pipe()",
    "fcntl.fcntl(w, fcntl.F_SETFL, fcntl.fcntl(w, fcntl.F_GETFL) | os.O_NONBLOCK)",
    "# Calibrate what this pipe actually holds, then hand it back empty: a",
    "# later FIONREAD reading that same number is the writer sitting on a",
    "# pipe with nowhere to put its next byte. Measured 65536 on darwin,",
    "# which is also Linux's default pipe capacity — but read rather than",
    "# assumed, so a platform holding some other amount still buys the number",
    "# of stalls this transfer asks for instead of timing out against a level",
    "# its pipe never reaches.",
    "capacity = 0",
    "try:",
    "    while True:",
    "        capacity += os.write(w, b'x' * 4096)",
    "except BlockingIOError:",
    "    pass",
    "left = capacity",
    "while left:",
    "    left -= len(os.read(r, left))",
    "payload = capacity + chunk * wanted",
    "proc = subprocess.Popen(sys.argv[3:] + [str(w), str(payload)], pass_fds=(w,), stdout=subprocess.PIPE)",
    "os.close(w)",
    "pending = array.array('i', [0])",
    "got, stalls, worst_gap, last_read, done = 0, 0, 0.0, None, False",
    "# 20s against a transfer measured at 0.5s. It bounds the one shape this",
    "# harness cannot assert its way out of: a platform whose pipe never",
    "# reports the calibrated level again, leaving the reader waiting for a",
    "# fullness that cannot arrive. That exits DRAIN_TIMEOUT — loud, and not",
    "# mistakable for a delivered payload.",
    "deadline = time.time() + 20",
    "while time.time() < deadline:",
    "    paced = False",
    "    if got + capacity < payload:",
    "        # The writer still holds bytes that cannot fit, so a full pipe",
    "        # here is an EAGAIN it has already taken. Read only from one.",
    "        full = exited = False",
    "        while time.time() < deadline:",
    "            fcntl.ioctl(r, termios.FIONREAD, pending)",
    "            if pending[0] >= capacity:",
    "                full = True",
    "                break",
    "            if proc.poll() is not None:",
    "                exited = True",
    "                break",
    "            time.sleep(0.001)",
    "        if not full and not exited:",
    "            break",
    "        paced = full",
    "        if paced:",
    "            stalls += 1",
    "    if not select.select([r], [], [], 1)[0]:",
    "        continue",
    "    piece = os.read(r, chunk)",
    "    now = time.time()",
    "    if paced and last_read is not None and now - last_read > worst_gap:",
    "        worst_gap = now - last_read",
    "    last_read = now",
    "    if not piece:",
    "        done = True",
    "        break",
    "    got += len(piece)",
    "if not done:",
    "    proc.kill()",
    "    proc.communicate()",
    "    print('DRAIN_TIMEOUT')",
    "    sys.exit(1)",
    "try:",
    "    out, _ = proc.communicate(timeout=30)",
    "except subprocess.TimeoutExpired:",
    "    proc.kill()",
    "    proc.communicate()",
    "    print('TIMEOUT')",
    "    sys.exit(1)",
    "print(out.decode())",
    "print(f'BYTES_RECEIVED={got} PAYLOAD={payload} STALLS={stalls} WORST_GAP_MS={worst_gap * 1000:.1f} CAPACITY={capacity}')",
  ].join("\n");

  const r = spawnSync(
    "python3",
    ["-c", harness, String(chunkBytes), String(stallTarget), process.execPath, join(dir, "run.mjs")],
    { encoding: "utf8" },
  );
  assert.doesNotMatch(
    r.stdout,
    /TIMEOUT/,
    `the transfer never finished: either writeAll hung against a reader that never stopped draining, or (DRAIN_TIMEOUT) the harness never saw the pipe reach the level it calibrated, so it stopped freeing room. ${r.stdout} ${r.stderr}`,
  );
  const stalls = Number(r.stdout.match(/STALLS=(\d+)/)?.[1]);
  const worstGapMs = Number(r.stdout.match(/WORST_GAP_MS=([\d.]+)/)?.[1]);
  const received = Number(r.stdout.match(/BYTES_RECEIVED=(\d+)/)?.[1]);
  const payloadBytes = Number(r.stdout.match(/PAYLOAD=(\d+)/)?.[1]);
  assert.match(
    r.stdout,
    /\{"ok":true\}/,
    `writeAll reported a lost write against a reader that kept draining the whole time — an un-reset retry counter gives up around stall ${MAX_EAGAIN_RETRIES} of the ${stallTarget} this transfer takes, and this one got to ${stalls}. The worst gap between paced reads was ${worstGapMs}ms; past ${MAX_EAGAIN_RETRIES}ms that is this machine starving the writer for longer than the cap, not the reset going missing: ${r.stdout}`,
  );
  assert.equal(
    received,
    payloadBytes,
    `the reader received ${received} of ${payloadBytes} bytes — writeAll gave up before the slow reader finished draining`,
  );
  // The green above says nothing unless the transfer really did cross the
  // cap: under it, a counter that resets on progress and one that accumulates
  // across the whole call deliver the very same payload.
  assert.ok(
    stalls > MAX_EAGAIN_RETRIES,
    `the harness confirmed ${stalls} stalls against a cap of ${MAX_EAGAIN_RETRIES} — an accumulating retry counter survives a transfer that never crosses it, so this pins nothing: ${r.stdout}`,
  );
});

// The three scripts #328 names plus fleet-tick, end to end. Each forwards gh's
// own stderr (execFileSync with no `stdio`, so Node re-emits it through the
// ASYNC process.stderr) and only then refuses through die() — so the flood has
// to come from gh, not from the test, or fd 2 is never the one under pressure.
// That FORWARDS-then-refuses shape is the entry rule for this table, not
// "reaches die()", which every consumer does.
//
// Spelled out rather than derived from CONSUMERS above, because each consumer
// that is absent is absent for its own reason and none of them is "has no
// gh-failure path": candidates carries its own copy of this row already
// (candidates.test.mjs, at the JQ_OVERRIDE that motivated the fix); ledger
// CAPTURES gh's stderr (`stdio: ["ignore", "pipe", "pipe"]` on ledger.mjs's gh
// search call) instead of forwarding it, so fd 2 is never the fd under
// pressure; board LOGS a failed gh and returns null (board-gather.mjs's `tryRun`)
// rather than refusing, so it has no exit 2 to invert in the first place.
// fleet-tick is here because it does forward and does refuse (fleet-tick.mjs's
// `openPrs`) — measured at 65,613 B forwarded and exit 2 — and since #1803 it
// reaches gh with no argv at all, the gh read being the first thing it does
// that can refuse once its Label map has been read.
// A consumer added later belongs here deliberately.
const GH_FLOOD = [
  { script: "ci-state", argv: ["--pr", "42"] },
  { script: "diff-stats", argv: ["--pr", "42"] },
  { script: "fleet-tick", argv: [] },
];

// A `gh` that writes exactly `bytes` to stderr and then fails, so the script
// under test takes its execFileSync catch. The payload is a file the stub
// `cat`s rather than shell-generated, to keep the byte count exact.
function runWithFloodingGh(script, argv, bytes) {
  // The tick reads the Label map before any gh call, so it runs in a repo that
  // has one; the other scripts need no workspace.
  const dir = script === "fleet-tick" ? seededRepo("arg-die-flood-") : tempDir("arg-die-flood-");
  writeFileSync(join(dir, "flood"), "z".repeat(bytes));
  writeExecStub(join(dir, "gh"), `#!/bin/sh\ncat "${join(dir, "flood")}" >&2\nexit 1\n`);
  return spawnSync(
    process.execPath,
    [fileURLToPath(new URL(`../plugin/scripts/${script}.mjs`, import.meta.url)), ...argv],
    { cwd: dir, encoding: "utf8", env: { ...process.env, PATH: `${dir}:${process.env.PATH}` } },
  );
}

for (const { script, argv } of GH_FLOOD) {
  test(`${script}.mjs still exits 2 when gh fails behind a stderr larger than the pipe buffer`, () => {
    // The row the guard must NOT change. A catch around the write could just as
    // easily swallow the refusal on the ordinary path, or return before the
    // exit — so the small case pins both halves: the line lands, the code is 2.
    // Anchored on the script's own NAME and on the refusal being the last line,
    // not on the wording after the name, so rephrasing a refusal is not this
    // test's business.
    const ordinary = runWithFloodingGh(script, argv, 64);
    assert.equal(ordinary.status, 2, `expected exit 2 on the ordinary path, got ${ordinary.status}: ${ordinary.stderr}`);
    assert.match(ordinary.stderr, new RegExp(`\n${script}: [^\n]*\n$`), `${script}.mjs refused without saying so, as the last line: ${ordinary.stderr}`);

    // The row that inverted. Platform-bound and therefore a CI gate, not a
    // local one: measured on darwin, all four of these still exit 2 with the
    // try/catch reverted (4/4) — EAGAIN never fires there, which is why the
    // deterministic test above exists.
    //
    // The Linux rates are #328's, read off that issue's body rather than
    // measured here: the #322 review recorded the unfixed inversion per script
    // at 5/10, 6/10, 7/10; a second pass at 4/10, 3/10, 0/10 and then 6/10,
    // 4/10; a third harness at 1/40, 0/40, 0/40 against a self-validating 32/40
    // control. So the unfixed span is 0/10 to 7/10 — one script read 0/10 in a
    // pass that read 4/10 and 3/10 for its siblings — and the guard drops all
    // three to 0/10 in the passes that measured it. #328's own conclusion is
    // that the RATE is machine-dependent and only the MECHANISM is confirmed,
    // so a single green Linux run is not evidence the guard is present; the
    // deterministic test above is what pins that, on every platform.
    //
    // candidates.test.mjs's 7/15 unfixed / 0/20 fixed is a DIFFERENT
    // experiment — candidates.mjs under JQ_OVERRIDE (#299) — not these scripts
    // under a gh stub. The two are not one series; neither figure carries over.
    const flooded = runWithFloodingGh(script, argv, 200_000);
    assert.ok(
      flooded.stderr.length > 60_000,
      `gh's forwarded stderr must exceed the pipe buffer or this pins nothing, got ${flooded.stderr.length}`,
    );
    assert.equal(flooded.status, 2, `expected exit 2 behind ${flooded.stderr.length} B of forwarded stderr, got ${flooded.status}`);
    // The refusal must be stderr's LAST line, not merely present somewhere in it.
    // This row kills a different mutant from the EAGAIN inversion the size and
    // status asserts above pin: die() written through console.error and then
    // process.exit(2). The refusal queues behind the forwarded flood, and
    // process.exit() discards whatever is still queued, so the status stays 2
    // while the line is gone. End-anchored on purpose: fleet-tick prints
    // `fleet-tick: WARNING ...` lines before gh, so an unanchored match passes
    // with the refusal lost.
    //
    // Measured under the #3077 ruling, mutant vs shipped, refusal-is-last-line:
    // darwin arm64 0/30 vs 30/30 on every flooded row; Linux isolated shots 0/30
    // vs 30/30 (diff-stats 1/30 under the mutant); Linux back-to-back 0/30 vs
    // 30/30.
    //
    // runWithFloodingGh's spawnSync must keep stderr a pipe, the default: on a
    // file fd the same mutant keeps the refusal 100/100 (ubuntu-24.04, node
    // 26.5.0, measured on board-cli.test.mjs's old harness, readable at
    // 0eacb958), so a file-backed stdio would make this assertion vacuous.
    assert.match(
      flooded.stderr,
      new RegExp(`\n${script}: [^\n]*\n$`),
      `${script}.mjs lost its refusal behind ${flooded.stderr.length} B of forwarded stderr`,
    );
  });
}

// ── #365: a flag name no script reads ────────────────────────────────────────
//
// The guards above answer "was this flag given well?". Nothing answered "was a
// flag given that nothing reads?" — a misspelled name is never looked for, so
// `ci-state.mjs --pr 5 --basee main` compared against the DEFAULT base and
// returned a real, wrong verdict at exit 0/1. The fleet gates PR-green on that
// verdict.
//
// Driven per script rather than only against sweep(), because the unit
// contract below passes just as well with the call site missing: what has to
// hold is that each script REACHES it, with a set that contains the name it
// misspelled. The matrix is spelled out for the same reason CONSUMERS above is
// — a discovered set shrinks silently when a caller drops the call.
//
// candidates.mjs is in the matrix but is NOT a sweep() caller: it refuses
// through its own parseArgs (#173), which additionally rejects a bare
// positional the shared sweep must accept (board.mjs's subcommands are that
// shape). Pinned on the OUTCOME both mechanisms owe — exit 2, the stray named,
// no query — so the row stays honest either way.
const STRAYS = [
  { script: "board", argv: ["build", "--ledgerr", "x"], stray: "--ledgerr" },
  { script: "candidates", argv: ["--require-labell", "x"], stray: "--require-labell" },
  { script: "ci-state", argv: ["--pr", "42", "--basee", "main"], stray: "--basee" },
  { script: "diff-stats", argv: ["--pr", "42", "--basee", "main"], stray: "--basee" },
];

// A `gh` that records the fact of being called and then fails. Two jobs: it
// keeps a regressed sweep off this repo's live GitHub data, and its receipt
// file is what pins "before any gh call" — assert.doesNotMatch on stderr would
// pass just as well for a script that queried and stayed quiet about it.
function stubGhBin() {
  // The prefix holds a space on purpose (#880): this path reaches a shell
  // redirect inside the stub, and an unquoted one word-splits on it and
  // silently writes no receipt. Baked in here rather than left to the ambient
  // `TMPDIR` so every machine runs the hazardous shape, not just one whose
  // TMPDIR happens to contain a space.
  const dir = tempDir("arg sweep-");
  const receipt = join(dir, "gh-was-called");
  // `>> "$GH_LOG"`, not the interpolated path: ci-state.test.mjs's GH_STUB
  // form, which keeps the path out of the generated script text entirely so
  // there is no interpolation left to quote wrongly.
  writeExecStub(join(dir, "gh"), `#!/bin/sh\necho "$@" >> "$GH_LOG"\nexit 1\n`);
  // The env is built HERE, beside the path it carries. `GH_LOG` is now what
  // makes the receipt work at all, so handing callers a ready env is what
  // keeps the two from drifting apart — a caller assembling its own would be
  // one omission away from reinstating the vacuous pass.
  return { dir, receipt, env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, GH_LOG: receipt } };
}

for (const { script, argv, stray } of STRAYS) {
  test(`${script}.mjs refuses the unknown flag ${stray} by name, before any query`, () => {
    const { dir, receipt, env } = stubGhBin();
    const r = spawnSync(
      process.execPath,
      [fileURLToPath(new URL(`../plugin/scripts/${script}.mjs`, import.meta.url)), ...argv],
      { cwd: dir, encoding: "utf8", env },
    );
    assert.equal(r.status, 2, `expected exit 2, got ${r.status}: ${r.stderr}`);
    assert.ok(
      r.stderr.includes(stray),
      `${script}.mjs refused without naming ${stray} — a caller cannot fix a typo it is not shown: ${r.stderr}`,
    );
    // `if` rather than assert.ok(!existsSync(...), msg): a template message is
    // built eagerly, so reading the receipt inline throws ENOENT on the PASSING
    // path — the failure this file hit on its first run.
    if (existsSync(receipt)) assert.fail(`${script}.mjs reached gh before refusing ${stray}: ${readFileSync(receipt, "utf8")}`);
  });
}

// ── #880: the receipt is only evidence if the stub can WRITE it ───────────
//
// Every assertion in the loop above reads the receipt's NON-EXISTENCE, which
// is the one direction a BROKEN stub satisfies too. The stub interpolated its
// path into an unquoted redirect, so under a `TMPDIR` holding a space the
// shell redirected into the path's FIRST word and handed the remainder to
// `echo` as an argument: the receipt was never created, and all five rows
// above passed BECAUSE the stub misfired rather than because the script
// refused. Measured against the byte-identical template — `gh` ran, exited 1,
// receipt absent.
//
// This is the must-ACCEPT half, and the only test here that would red on that
// bug: feed the stub the one input it must record, and prove it recorded.
// Deliberately spaced via `stubGhBin()`'s own prefix rather than the ambient
// `TMPDIR`, so the quoting stays pinned on a machine whose TMPDIR is clean.
//
// It also pins the ENV threading, which is the new failure mode the `$GH_LOG`
// form introduces in place of the old one: with `GH_LOG` unset the redirect
// is `>> ""`, which writes no receipt and reds nothing else in this file
// (measured). A caller that builds its own env and omits the variable
// reintroduces the vacuous pass in a new spelling, so `stubGhBin()` hands the
// env back already carrying it and this test fails if that stops being true.
test("#880: the gh stub records a real call, from a directory whose path holds a space", () => {
  const { dir, receipt, env } = stubGhBin();
  assert.match(dir, / /, "fixture: the stub's directory must hold a space, or this pins nothing");
  assert.equal(existsSync(receipt), false, "fixture: the receipt must not pre-exist, or its presence proves nothing");

  const r = spawnSync("sh", ["-c", "gh pr view 42"], { cwd: dir, encoding: "utf8", env });

  assert.equal(r.status, 1, `fixture: the stub must be the gh on PATH, and it refuses: ${r.stderr}`);
  assert.equal(
    existsSync(receipt),
    true,
    "the stub swallowed a real `gh` call — every \"before any gh call\" pin above is passing vacuously",
  );
  assert.equal(
    readFileSync(receipt, "utf8"),
    "pr view 42\n",
    "and it records the argv, so a call that was reached can be named rather than merely counted",
  );
});

// ── #878: a required argument that must be a PR number ───────────────────
//
// #840 closed this in ci-state.mjs alone. The identical shape stayed live in
// its siblings, and the class is NOT bounded by the `arg("pr")` spelling.
// Measured on the pre-fix tree against a `gh` that ANSWERS, the way a real one
// does for a branch ref: `diff-stats.mjs --pr abc` reached `gh pr view abc`
// and printed `{"pr":null,…}` at exit 0. The payload's only identifying field
// was built with `Number()`, and `JSON.stringify(NaN)` is `null`.
//
// Driven per script, for the reason the matrices above are: numArg()'s own
// verdicts are covered by shared-refusal.test.mjs, and that unit contract
// passes just as well with a call site left on plain arg(). What has to hold
// is that each script REACHES it.
//
// The receipt is the load-bearing assertion, not the exit code. Exit 2, an
// empty stdout and a matching stderr line are each reproducible by a LATER
// guard: downgrade this one and the script runs on to a gh that fails, whose
// die() reproduces all three. Only a refusal reached BEFORE the query can show
// gh was never asked — and reaching gh is half the harm here, since it can
// answer for the branch the value names.
//
// Both anchors per script, separately: a guard that loses `$` still matches
// "42x" on its digit prefix and one that loses `^` still matches "x42" on its
// suffix, so neither mutant survives the pair. ci-state.mjs's rows are its
// own test file's (`a non-numeric --pr refuses before any query`); these are
// the two scripts #840 left open, plus ci-state.mjs once for the routing.
const NON_NUMERIC = [
  { script: "ci-state", argv: ["--pr", "abc"], flag: "--pr" },
  { script: "diff-stats", argv: ["--pr", "abc"], flag: "--pr" },
  { script: "diff-stats", argv: ["--pr", "42x"], flag: "--pr" },
  { script: "diff-stats", argv: ["--pr", "x42"], flag: "--pr" },
];

for (const { script, argv, flag } of NON_NUMERIC) {
  test(`${script}.mjs refuses a non-numeric ${flag} (${argv.join(" ")}) by name, before any query`, () => {
    const { dir, receipt, env } = stubGhBin();
    const r = spawnSync(
      process.execPath,
      [fileURLToPath(new URL(`../plugin/scripts/${script}.mjs`, import.meta.url)), ...argv],
      { cwd: dir, encoding: "utf8", env },
    );
    assert.equal(r.status, 2, `expected exit 2, got ${r.status}: ${r.stderr}`);
    assert.match(
      r.stderr,
      new RegExp(`${flag} needs a number`),
      `${script}.mjs refused without naming ${flag} as the non-numeric one: ${r.stderr}`,
    );
    assert.equal(r.stdout.trim(), "", `a refusal ships no payload, and stdout reads ${r.stdout}`);
    if (existsSync(receipt)) assert.fail(`${script}.mjs reached gh before refusing ${flag}: ${readFileSync(receipt, "utf8")}`);
  });
}

// A `gh` that ANSWERS the shape diff-stats.mjs asks for, so the accepting
// path can be measured rather than inferred from a refusal that did not
// happen. `$2` is the subcommand (`gh pr view <n> --json …`).
function stubGhAnswering() {
  const dir = tempDir("arg num-");
  const receipt = join(dir, "gh-was-called");
  writeExecStub(
    join(dir, "gh"),
    '#!/bin/sh\necho "$@" >> "$GH_LOG"\ncase "$2" in\n' +
      "  view) echo '{\"files\":[{\"path\":\"a.ts\",\"additions\":1,\"deletions\":0}],\"changedFiles\":1}' ;;\n" +
      "  *) exit 1 ;;\n" +
      "esac\n",
  );
  return { dir, receipt, env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, GH_LOG: receipt } };
}

const runAnswering = (script, argv, env, dir) =>
  spawnSync(
    process.execPath,
    [fileURLToPath(new URL(`../plugin/scripts/${script}.mjs`, import.meta.url)), ...argv],
    { cwd: dir, encoding: "utf8", env },
  );

// The direction a new guard gets wrong on its own: what it wrongly REFUSES.
// The matrix above feeds it nothing but invalid input, and a guard tightened
// past the digits every real caller sends would refuse a working invocation —
// the outcome #365's own AC calls worse than the bug.
//
// `strictEqual`, because the TYPE is the contract #878 settles and this file's
// `assert` is the loose one. numArg() returns a NUMBER so that no payload site
// restates `Number(pr)`, and those restatements are exactly where `NaN` became
// `null`: a payload reading back the string "42" would satisfy a loose check
// while telling every consumer that keys on a number something else.
test("#878: a digits value is accepted, and the payload names its PR as a number", () => {
  const { dir, receipt, env } = stubGhAnswering();

  const stats = runAnswering("diff-stats", ["--pr", "42"], env, dir);
  assert.equal(stats.status, 0, stats.stdout + stats.stderr);
  assert.strictEqual(JSON.parse(stats.stdout).pr, 42, `diff-stats.mjs's payload lost its PR number: ${stats.stdout}`);

  // The stub really answered, so the exit-0 row above is the accepting
  // path and not a script that refused quietly at code 0.
  assert.match(readFileSync(receipt, "utf8"), /^pr view 42 /m, "diff-stats.mjs never asked gh for PR 42");
});

// `--pr 0` is the row the `=== null` absence check exists for, and the one a
// later "simplification" back to `!pr` silently breaks: numArg() returns a
// NUMBER, so `!pr` is true for a zero the caller plainly GAVE, and the script
// would answer it with a usage line claiming --pr is required. gh answers it
// truthfully instead, as no such PR. Measured through the receipt, since a
// usage die and a gh refusal both exit 2 and only the query tells them apart.
test("#878: `--pr 0` reaches gh rather than drawing the usage line for an absent flag", () => {
  const { dir, receipt, env } = stubGhAnswering();
  const r = runAnswering("diff-stats", ["--pr", "0"], env, dir);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.strictEqual(JSON.parse(r.stdout).pr, 0, `a zero PR must survive to the payload as 0: ${r.stdout}`);
  assert.doesNotMatch(r.stderr, /usage:/, `--pr 0 was answered as an absent flag: ${r.stderr}`);
  assert.match(readFileSync(receipt, "utf8"), /^pr view 0 /m, "diff-stats.mjs never asked gh for PR 0");
});

// ── #463: a bare or single-dash token nothing reads ──────────────────────
//
// The matrix above pins sweep()'s bound: it only ever refuses a
// `--`-prefixed token, by design (its own comment, and #365's triage ruling
// that board.mjs's `build`/`serve` must stay out of reach). A bare word or a
// single dash — the likelier typo, since the caller plainly meant a flag —
// rode through in total silence: `ci-state.mjs --pr 42 basee main` computed
// a real, wrong verdict at exit 0/1 against the default base, the same
// fail-open harm as #365 reached from the positional side. stray() closes
// it because the script's flag table says which names take a value, so `-1` on
// `--spend-since` is not mistaken for one of these.
//
// board.mjs is the one row here with a positional of its own, so its cases
// pair a valid subcommand with an EXTRA stray, rather than replacing the
// subcommand — an unrecognised subcommand on its own (`board.mjs junk`) is
// the pre-existing "usage: board.mjs build|serve" die and not this fix's
// business, per board.mjs's own comment on where stray() is called from.
// Its second row makes that extra token a DECLARED positional, which is the
// only shape reaching stray()'s `usedPositional` gate; the token is `serve`
// after `build` rather than the reverse, because a guard deleted from under
// the reverse spelling starts a real server and hangs spawnSync instead of
// failing.
//
// staleness.mjs queries git, not gh, so its row's receipt assertion is
// vacuous and the named token is what discriminates: with the guard deleted
// the script runs on to a git call that also exits 2, and only the wording
// tells the two apart.
const STRAY_POSITIONALS = [
  { script: "board", argv: ["build", "--ledger", "x", "junk"], stray: "junk" },
  { script: "ci-state", argv: ["--pr", "42", "basee", "main"], stray: "basee" },
  { script: "ci-state", argv: ["--pr", "42", "-basee", "main"], stray: "-basee" },
  { script: "diff-stats", argv: ["--pr", "42", "stray"], stray: "stray" },
  { script: "board", argv: ["build", "--ledger", "x", "serve"], stray: "serve" },
  { script: "staleness", argv: ["--path", "README.md", "--present", "needle", "JUNKTOKEN"], stray: "JUNKTOKEN" },
];

for (const { script, argv, stray } of STRAY_POSITIONALS) {
  test(`${script}.mjs refuses the stray positional '${stray}' by name, before any query`, () => {
    const { dir, receipt, env } = stubGhBin();
    const r = spawnSync(
      process.execPath,
      [fileURLToPath(new URL(`../plugin/scripts/${script}.mjs`, import.meta.url)), ...argv],
      { cwd: dir, encoding: "utf8", env },
    );
    assert.equal(r.status, 2, `expected exit 2, got ${r.status}: ${r.stderr}`);
    assert.ok(
      r.stderr.includes(stray),
      `${script}.mjs refused without naming ${stray}: ${r.stderr}`,
    );
    if (existsSync(receipt)) assert.fail(`${script}.mjs reached gh before refusing ${stray}: ${readFileSync(receipt, "utf8")}`);
  });
}

// The unit-level rules stray() itself must hold, driven against a throwaway
// consumer the same way runSweep() drives sweep() — the real call sites are
// pinned by the STRAY_POSITIONALS matrix and by board.test.mjs's serve-side
// sibling ("CLI: serve refuses a stray positional the same way build does").
// Neither half names a position in the file, deliberately: the runSweep()
// half of this sentence used to say "above", and was wrong.
//
// `body` is the probe's own statements against the bound readers `f` and the
// caller's own `table` object, so the same harness drives defineFlags()'s
// wrong-kind refusals and its construction-time snapshot further down.
function runFlags(argv, flags, positionals, body) {
  const dir = tempDir("arg-stray-unit-");
  writeFileSync(join(dir, "arg.mjs"), readFileSync(ARG_MODULE));
  writeFileSync(join(dir, "run.mjs"), [
    'import { makeDie, defineFlags } from "./arg.mjs";',
    'const die = makeDie("probe");',
    `const table = ${JSON.stringify(flags)};`,
    `const f = defineFlags(die, { flags: table, positionals: ${JSON.stringify(positionals)} });`,
    body,
    'console.log("ok");',
    "",
  ].join("\n"));
  return spawnSync(process.execPath, [join(dir, "run.mjs"), ...argv], { encoding: "utf8" });
}

function runStray(argv, flags, positionals) {
  return runFlags(argv, flags, positionals, "f.stray();");
}

// The pin the naive widenings both fail, named in #463's own AC: a value that
// looks like a flag (`startsWith("-")` would refuse it) on a name stray()
// was TOLD takes one.
test("stray() accepts a negative value on a declared value flag", () => {
  const r = runStray(["--spend-since", "-1"], { "spend-since": "value" }, []);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^ok$/m);
});

test("stray() accepts the one declared positional and refuses an unrelated extra token", () => {
  const ok = runStray(["build"], {}, ["build", "serve"]);
  assert.equal(ok.status, 0, ok.stderr);
  const extra = runStray(["build", "junk"], {}, ["build", "serve"]);
  assert.equal(extra.status, 2, extra.stderr);
  assert.match(extra.stderr, /unexpected argument 'junk'/);
});

// The case the test above cannot reach, and the only one that exercises the
// `usedPositional` gate at all: `junk` is refused by the ordinary
// unknown-token path, which holds just as well with the gate gone. Measured
// — dropping `!usedPositional` from stray() left arg.test.mjs,
// board.test.mjs and board-cli.test.mjs entirely green, while
// `board.mjs serve --port 0 build` went from exit 2 to exit 0 with the
// server actually starting and `build` silently swallowed.
test("stray() refuses a second declared positional, not only an unrelated token", () => {
  const r = runStray(["build", "serve"], {}, ["build", "serve"]);
  assert.equal(r.status, 2, r.stderr);
  assert.match(r.stderr, /unexpected argument 'serve'/);
});

// #1077: `valueFlags` naming exactly the flags that take a value used to be
// stated only in prose at each call site, and the dangerous drift — a BOOLEAN
// flag's name listed there — bought the token after it an unconditional skip,
// hiding the very stray this guard exists to catch. The list is now derived
// from the script's flag table, so what is pinned here is that a "bool" entry
// consumes nothing, and — below — that the table cannot disagree with the
// reads the script makes.
test("stray() skips only after a \"value\" name — a \"bool\" flag consumes nothing", () => {
  const skipped = runStray(["--since", "junk"], { since: "value" }, []);
  assert.equal(skipped.status, 0, skipped.stderr);
  const caught = runStray(["--quiet", "junk"], { quiet: "bool" }, []);
  assert.equal(caught.status, 2, caught.stderr);
  assert.match(caught.stderr, /unexpected argument 'junk'/);
});

// The guarantee that replaced the pin above it (#1077): a read that
// contradicts the table refuses, so a boolean typed as "value" — or the
// reverse — cannot survive the first run that reaches the read. Exit 2 via
// die(), never an uncaught Error: exit 1 is a verdict in ci-state.mjs,
// merge-gate.mjs and tier-roles.mjs.
const WRONG_KIND = [
  { read: 'f.has("quiet");', flags: { quiet: "value" }, message: "bug: --quiet read as bool but declared value" },
  { read: 'f.arg("quiet");', flags: { quiet: "bool" }, message: "bug: --quiet read as value but declared bool" },
  { read: 'f.numArg("pr");', flags: { pr: "bool" }, message: "bug: --pr read as value but declared bool" },
  { read: 'f.arg("base");', flags: { quiet: "bool" }, message: "bug: --base read as value but not declared" },
  { read: 'f.has("toString");', flags: {}, message: "bug: --toString read as bool but not declared" },
];

for (const { read, flags, message } of WRONG_KIND) {
  test(`defineFlags(): ${read} against ${JSON.stringify(flags)} exits 2 naming the bug`, () => {
    const r = runFlags([], flags, [], read);
    assert.equal(r.status, 2, r.stderr);
    assert.ok(r.stderr.includes(`\nprobe: ${message}\n`), r.stderr);
    assert.doesNotMatch(r.stdout, /^ok$/m);
  });
}

// #1077 follow-up: a declared kind that is neither "value" nor "bool" — an
// author typo in the table itself, not a caller's mistake — used to
// construct successfully and surface only the first time (if ever) a reader
// for that name ran, worded as though the CALLER had misused it rather than
// pointing at the table that is actually wrong. Refused here, at
// construction, regardless of which flags a given run happens to touch.
test("defineFlags(): a declared kind other than \"value\" or \"bool\" refuses at construction", () => {
  const r = runFlags([], { pr: "number" }, [], "");
  assert.equal(r.status, 2, r.stderr);
  assert.ok(r.stderr.includes('\nprobe: bug: --pr declared number, not "value" or "bool"\n'), r.stderr);
  assert.doesNotMatch(r.stdout, /^ok$/m);
});

// #2172 review: `flags` itself, not just each entry's declared kind, is
// refused at construction when it is not a plain object — `null`, or
// `undefined` from a caller typo like `{ flag: {...} }` instead of
// `{ flags: {...} }`. Before #2172 the copy quietly spread either into `{}`,
// trading the old `Object.keys(undefined)` TypeError for a silently empty
// flag table whose reads all fail later with no mention of the table itself.
test("defineFlags(): a missing or null flags table refuses at construction instead of silently building an empty one", () => {
  const missing = runFlags([], undefined, [], "");
  assert.equal(missing.status, 2, missing.stderr);
  assert.ok(missing.stderr.includes("\nprobe: bug: defineFlags() needs a flags table, got undefined\n"), missing.stderr);
  assert.doesNotMatch(missing.stdout, /^ok$/m);
  const nullTable = runFlags([], null, [], "");
  assert.equal(nullTable.status, 2, nullTable.stderr);
  assert.ok(nullTable.stderr.includes("\nprobe: bug: defineFlags() needs a flags table, got null\n"), nullTable.stderr);
  assert.doesNotMatch(nullTable.stdout, /^ok$/m);
});

// The half a new guard can get wrong the other way: refusing a read the
// table DOES declare. Every reader is driven with its own kind, given and
// absent, so a check that compared the wrong way round reds here.
test("defineFlags(): a read of the declared kind answers exactly as before", () => {
  const flags = { base: "value", pr: "value", quiet: "bool" };
  const body = 'console.log(JSON.stringify([f.arg("base"), f.numArg("pr"), f.has("quiet")]));';
  const given = runFlags(["--base", "main", "--pr", "7", "--quiet"], flags, [], body);
  assert.equal(given.status, 0, given.stderr);
  assert.match(given.stdout, /^\["main",7,true\]$/m);
  const absent = runFlags([], flags, [], body);
  assert.equal(absent.status, 0, absent.stderr);
  assert.match(absent.stdout, /^\[null,null,false\]$/m);
});

// #2114: the table is snapshotted at construction, so a caller mutating its own
// `flags` object afterwards is seen by NO reader. Before the snapshot,
// arg()/numArg()/has() and stray() read the caller's object live at call
// time, so a key added to it after construction was readable by arg() even
// though sweep() never validated it — the copy closes that gap by binding
// all four to the same construction-time snapshot. sweep() itself is NOT in
// this regression matrix: it took its accepted names once at construction,
// via `Object.keys(flags)`, in both the pre- and post-#2114 code, so that
// array is a fixed snapshot either way and a later mutation to the caller's
// table can never reach it — a `f.sweep();` row here passed whether or not
// the table itself was copied (measured: reverting the copy alone leaves it
// green while every row below goes red), proving nothing about this fix.
// The standalone test right after this array pins that existing sweep()
// invariant on its own terms, as documentation rather than regression.
const LATE_ADDITION = [
  { kind: "value", read: "f.stray();", message: "unexpected argument '5'" },
  { kind: "value", read: 'f.arg("late");', message: "bug: --late read as value but not declared" },
  { kind: "value", read: 'f.numArg("late");', message: "bug: --late read as value but not declared" },
  { kind: "bool", read: 'f.has("late");', message: "bug: --late read as bool but not declared" },
];

for (const { kind, read, message } of LATE_ADDITION) {
  // `argv` is fully determined by `kind` — "value" needs the flag AND its
  // value token, "bool" only the flag itself — so it is derived here rather
  // than duplicated by hand in every row above.
  const argv = kind === "value" ? ["--late", "5"] : ["--late"];
  test(`defineFlags(): a ${kind} flag added to the caller's table after construction is unknown to ${read}`, () => {
    const r = runFlags(argv, { base: "value" }, [], `table.late = ${JSON.stringify(kind)};\n${read}`);
    assert.equal(r.status, 2, r.stderr);
    assert.ok(r.stderr.includes(`\nprobe: ${message}\n`), r.stderr);
    assert.doesNotMatch(r.stdout, /^ok$/m);
  });
}

// sweep()'s own accepted-name snapshot is unrelated to #2114: it passes
// identically whether or not the table itself is copied, because
// `Object.keys(flags)` already returns a fixed array at construction in
// both versions of the code — a later mutation to the caller's table cannot
// reach an array that was built before the mutation ran. This documents
// that existing invariant; it is deliberately NOT part of the LATE_ADDITION
// matrix above, since it cannot discriminate this fix either way.
test("defineFlags(): a value flag added to the caller's table after construction stays unknown to f.sweep(), independent of the table copy", () => {
  const r = runFlags(["--late", "5"], { base: "value" }, [], 'table.late = "value";\nf.sweep();');
  assert.equal(r.status, 2, r.stderr);
  assert.ok(r.stderr.includes("\nprobe: unknown flag --late — accepted: --base\n"), r.stderr);
  assert.doesNotMatch(r.stdout, /^ok$/m);
});

// The half the snapshot must ACCEPT: every name declared at construction stays
// readable with its declared kind however the caller's object changes after —
// deleted, flipped to the other kind, or set to a kind the construction-time
// check would have refused. Read live, stray() would refuse `main` behind a
// now-"bool" --base and arg("base") would die on the flipped kind.
test("defineFlags(): later deletes and kind changes to the caller's table leave every reader on the declared table", () => {
  const flags = { base: "value", pr: "value", quiet: "bool" };
  const body = [
    'table.base = "bool";',
    "delete table.pr;",
    'table.quiet = "number";',
    "f.sweep();",
    "f.stray();",
    'console.log(JSON.stringify([f.arg("base"), f.numArg("pr"), f.has("quiet")]));',
  ].join("\n");
  const r = runFlags(["--base", "main", "--pr", "7", "--quiet"], flags, [], body);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^\["main",7,true\]$/m);
});

test("stray() refuses a bare positional on a script that declares none", () => {
  const r = runStray(["junk"], {}, []);
  assert.equal(r.status, 2, r.stderr);
  assert.match(r.stderr, /unexpected argument 'junk'/);
});

test("stray() refuses a single-dash token the same way as a bare word", () => {
  const r = runStray(["-basee"], {}, []);
  assert.equal(r.status, 2, r.stderr);
  assert.match(r.stderr, /unexpected argument '-basee'/);
});

test("stray() refuses a stray that arrives BEFORE a known value flag, not only after", () => {
  const r = runStray(["junk", "--pr", "42"], { pr: "value" }, []);
  assert.equal(r.status, 2, r.stderr);
  assert.match(r.stderr, /unexpected argument 'junk'/);
});

// `--`-prefixed tokens are never this guard's business, known or not — that
// is sweep()'s bound, unchanged (#463's own comment on refuseStrays()). Run
// without sweep() ahead of it, same as runSweep()'s own probe convention, so
// this proves stray()'s OWN bound rather than sweep() having caught it first.
test("stray() leaves a `--`-prefixed token alone, even an unknown one", () => {
  const r = runStray(["--bogus"], {}, []);
  assert.equal(r.status, 0, r.stderr);
});

// The other half, and the one the ticket calls worse than the bug: a sweep
// that refuses a working invocation. Each script's own suite drives its full
// known set through its own stub rig (ci-state.test.mjs, board-cli.test.mjs);
// what belongs HERE is the shape rule those sets are read by, because getting
// it wrong refuses every caller of every script at once.
//
// Written against a throwaway consumer rather than a real script so the four
// cases are visible in one place — the real call sites are pinned by the
// matrix above and by their own suites' accept tests.
//
// The probe calls sweep BEFORE arg(), which is the reverse of what the call
// sites do, and deliberately: with arg() first it dies on `--base=main` on its
// own, so the `=` case below asserts arg()'s behaviour and pins nothing about
// the sweep — measured, it stayed green with the `=` split deleted. Sweep-first
// is also the real ordering wherever the flag's own arg() runs later, which is
// every board.mjs flag and ci-state's --workflow-file.
//
// The below-the-guards ordering the call sites use is not pinned here but
// behaviourally, by diff-stats.test.mjs's `--pr --json` case: measured, hoisting
// diff-stats.mjs's sweep above its `if (!pr)` guard turns that red.
function runSweep(argv) {
  const dir = tempDir("arg-sweep-unit-");
  writeFileSync(join(dir, "arg.mjs"), readFileSync(ARG_MODULE));
  writeFileSync(join(dir, "run.mjs"), [
    'import { makeDie, defineFlags } from "./arg.mjs";',
    'const die = makeDie("probe");',
    'const f = defineFlags(die, { flags: { base: "value", quiet: "bool" } });',
    'f.sweep();',
    'const value = f.arg("base");',
    'console.log(`ok base=${value}`);',
    "",
  ].join("\n"));
  return spawnSync(process.execPath, [join(dir, "run.mjs"), ...argv], { encoding: "utf8" });
}

test("sweep accepts a subcommand, a value and every known flag — the invocations it must not break", () => {
  // board.mjs's `build`/`serve` are argv[2] positionals and `main` is a value
  // that would read as a flag name if the sweep looked past the `--` prefix.
  // One case each, plus a boolean known flag, so a sweep narrowed to any one
  // of the three goes red here.
  const r = runSweep(["build", "--base", "main", "--quiet"]);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^ok base=main$/m);
});

test("sweep refuses a stray flag even when every required flag is well-formed", () => {
  // The live shape: nothing else is wrong, so no other guard fires and the
  // script would otherwise run to a confident verdict on its defaults.
  const r = runSweep(["--base", "main", "--bogus", "x"]);
  assert.equal(r.status, 2, r.stderr);
  assert.match(r.stderr, /^probe: unknown flag --bogus — accepted: --base, --quiet$/m);
});

test("sweep leaves --known=value to arg()'s wording and still catches --unknown=value", () => {
  // Looked up by NAME, so `--base=main` falls through to the #169/#364 guards
  // that have the specific thing to say about it. Reversing that would replace
  // "needs a space-separated value" with a generic unknown-flag line, and the
  // caller would go hunting a typo that is not there.
  const known = runSweep(["--base=main"]);
  assert.equal(known.status, 2, known.stderr);
  assert.match(known.stderr, /--base needs a space-separated value/);

  // The same form on a name nothing reads is still the sweep's, and it echoes
  // the token as typed rather than the parsed name.
  const unknown = runSweep(["--base", "main", "--basee=x"]);
  assert.equal(unknown.status, 2, unknown.stderr);
  assert.match(unknown.stderr, /unknown flag --basee=x/);
});

test("sweep refuses a stray that arrives BEFORE the good flags, not only after them", () => {
  // Position must not decide it. A loop that stopped at the first known flag,
  // or one anchored at a fixed argv index, passes the case above and fails
  // this one — the shape #462 caught in has().
  const r = runSweep(["--bogus", "--base", "main"]);
  assert.equal(r.status, 2, r.stderr);
  assert.match(r.stderr, /unknown flag --bogus/);
});

// args(): a value flag that may repeat. Every occurrence is read in order and
// held to the rule arg() holds the first to.
function runArgs(argv) {
  const dir = tempDir("arg-args-unit-");
  writeFileSync(join(dir, "arg.mjs"), readFileSync(ARG_MODULE));
  writeFileSync(join(dir, "run.mjs"), [
    'import { makeDie, defineFlags } from "./arg.mjs";',
    'const die = makeDie("probe");',
    'const f = defineFlags(die, { flags: { file: "value", base: "value", quiet: "bool" } });',
    'f.sweep();',
    'f.stray();',
    'console.log(JSON.stringify(f.args("file")));',
    "",
  ].join("\n"));
  return spawnSync(process.execPath, [join(dir, "run.mjs"), ...argv], { encoding: "utf8" });
}

test("args() reads every occurrence of a repeatable value flag, in order, and [] when absent", () => {
  const many = runArgs(["--file", "a.yml", "--base", "main", "--file", "b.yml", "--quiet", "--file", "c.yml"]);
  assert.equal(many.status, 0, many.stderr);
  assert.deepEqual(JSON.parse(many.stdout), ["a.yml", "b.yml", "c.yml"]);
  assert.deepEqual(JSON.parse(runArgs(["--base", "main"]).stdout), []);
});

test("args() refuses a repeat that is bare, blank or a flag, and the --flag=value spelling, never skipping it", () => {
  for (const argv of [["--file", "a.yml", "--file"], ["--file", "a.yml", "--file", " "], ["--file", "a.yml", "--file", "--quiet"]]) {
    const r = runArgs(argv);
    assert.equal(r.status, 2, argv.join(" "));
    assert.match(r.stderr, /--file needs a value/);
  }
  const eq = runArgs(["--file=a.yml"]);
  assert.equal(eq.status, 2);
  assert.match(eq.stderr, /unknown flag --file=a\.yml|--file needs a space-separated value/);
});
