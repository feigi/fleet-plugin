// #1433. Three PRs reviewed back-to-back from one omp `eval` cell left FOUR
// files modified in the checkout that cell was standing in — one specialist's
// mutation-test experiment per review reaching the repository through a
// RELATIVE path. Review specialists have no assigned worktree to fall back to,
// and the controller reads every gate decision — instruments.sh, ci-state.mjs,
// any local `node --test` — out of that same tree, so a modified instrument
// silently changes what a later gate check reads.
//
// No dispatch primitive takes a per-call cwd (review-eval.mjs's header holds
// that determination), so the rule is prompt prose plus member-write-guard: a
// review agent's `bash` command opens `cd <dir> &&` over a literal directory
// (#4702), and every command block a prompt emits already does. The specialist
// and the refuter also report a `CWD-AUDIT:` line on the directory their
// dispatch inherited, so a CLEAN run says so: an audit reported only when it
// finds something is indistinguishable from one never run.
//
// WHY THESE PINS RENDER RATHER THAN GREP, and why the slice is the pin: same
// two reasons review-core-specialist-scratch.test.mjs states. The rules live
// inside template literals whose backticks are written escaped (`` \` ``), so
// a source-text pin passes just as happily on a prompt showing the agent a
// literal `\`; and the prompts here carry the SAME wording, so a pin matched
// against the whole file would be satisfied by any one of them. Each prompt is
// extracted by its own `agent()` call's anchors through prompt-renderer.mjs and
// rendered, so the others are outside it by construction.
//
// THE CEILING, same as the sibling scratch pins': nothing here reaches the
// agent's own obedience. These pins settle what a dispatch is TOLD and what
// the schema can carry back — never where a specialist actually writes.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Pin } from "./support/prose-pin.mjs";
import { promptRenderer } from "./support/prompt-renderer.mjs";
import { AUDIT_STATES, CD_FIRST, CONTROLLER_CHECKOUT, CWD_AUDIT_MARKER, EVERY_RUN, REPORT_FIELD, auditCommand, auditLine } from "./support/cwd-isolation-pins.mjs";
import { DEFAULT_DIMENSIONS, FINDINGS_SCHEMA, VERDICT_SCHEMA, VERIFIER_AGENT_TYPE, STRAY_WRITE_RULE, copyRule, cwdAuditFrom, runReview } from "../plugin/scripts/review-core.mjs";
import { agentBody } from "./support/render-brief.mjs";
import { decide } from "../plugin/scripts/member-write-guard.mjs";

const FILE = "scripts/review-core.mjs";
const SNAP = { path: "/scr/run-1/snapshot-abc1234", head: "abc1234", runRoot: "/scr/run-1" };

// One specialist's, one refuter's and the snapshot agent's prompt. Every
// argument is fixed: these pins are about what the prompts SAY, not about how
// they vary, so nothing here needs to. `sharedRunNote`/`readRules`/
// `usable`/`environmentNote` are stubs for the sibling pins' reason —
// binding them keeps a render that stops passing one throwing a
// ReferenceError instead of dropping a paragraph silently. `copyRule` is the
// real one: it carries a command the agent runs.
const specialist = promptRenderer({
  file: FILE,
  start: "`Review PR #${pr} (branch ${branch}) for: ",
  end: "label: `review:",
  scope: ["pr", "branch", "d", "snap", "worktree", "scratch", "stats", "sharedRunNote", "sharedRun", "failureOwner", "readRules", "usable", "environmentNote", "copyRule", "PATTERN_KILL_RULE", "STRAY_WRITE_RULE"],
  what: "review-core.mjs's specialist prompt (opening `Review PR #${pr} (branch ${branch}) for: `, labelled `review:`)",
})(7, "feature/x", { key: "correctness", prompt: "does it do what it says" }, SNAP, "/repo/.worktrees/7-x", "/scr", null, () => "SHARED RUN NOTE", {}, "correctness", () => "READ RULES", null, () => "TEST ENVIRONMENT", copyRule, "PATTERN KILL RULE", STRAY_WRITE_RULE);

const refuter = promptRenderer({
  file: FILE,
  start: "`Try to REFUTE this finding from PR #",
  end: "{ label: `verify:",
  scope: ["pr", "f", "snap", "worktree", "scratch", "stats", "d", "i", "fi", "n", "readRules", "usable", "environmentNote", "testCmd", "KILL_RULES", "copyRule", "PATTERN_KILL_RULE", "STRAY_WRITE_RULE"],
  what: "review-core.mjs's refuter prompt (opening `Try to REFUTE this finding from PR #`, labelled `verify:`)",
})(7, { claim: "the guard fails open", file: "a.js", line: 12, evidence: "line 12 has no else" }, SNAP, "/repo/.worktrees/7-x", "/scr", null, { key: "correctness" }, 0, 0, 2, () => "READ RULES", null, () => "TEST ENVIRONMENT", "node --test", "KILL RULES", copyRule, "PATTERN KILL RULE", STRAY_WRITE_RULE);

const snapshot = promptRenderer({
  file: FILE,
  start: "`In ${worktree}, cut an immutable review snapshot",
  end: "{ label: `snapshot${forPr}`",
  scope: ["worktree", "scratch", "runRootParent", "runRootPrefix", "pr", "harness"],
  what: "review-core.mjs's snapshot prompt (opening `In ${worktree}, cut an immutable review snapshot`, labelled `snapshot:pr<N>`)",
})("/repo/.worktrees/7-x", "/scr", "/scr/pr7", "/scr/pr7/run-", 7, "omp");

// --- Part 1: the form every command opens with, and why ---------------------
for (const [name, prompt, dirs] of [
  ["specialist", specialist, "the snapshot /scr/run-1/snapshot-abc1234 or your scratch dir /scr/run-1/correctness/."],
  ["refuter", refuter, "the snapshot /scr/run-1/snapshot-abc1234 or your scratch dir above."],
]) {
  test(`the rendered ${name} prompt opens every command with cd into the snapshot or its scratch dir`, () => {
    assert.match(prompt, Pin.phrase(`${CD_FIRST}: ${dirs}`), `review-core.mjs's ${name} prompt no longer says which directories a command opens into (#4702)`);
    assert.match(prompt, Pin.phrase(CONTROLLER_CHECKOUT), `review-core.mjs's ${name} prompt no longer says where a shell starts without the cd (#1433)`);
  });
}

// A scratch dir does not exist until something makes it, and the guard refuses
// a `cd` into a missing one.
for (const [name, prompt, dir] of [
  ["specialist", specialist, "/scr/run-1/correctness"],
  ["refuter", refuter, "/scr/run-1/verify-correctness/f1-l1"],
]) {
  test(`the rendered ${name} prompt makes its scratch dir from a directory that exists`, () => {
    assert.match(prompt, Pin.phrase(`\`cd /scr/run-1/snapshot-abc1234 && mkdir -p ${dir}\``), `review-core.mjs's ${name} prompt sends the agent into a directory nothing made (#4702)`);
  });
}

// --- Part 2: the positive self-check, into a field the schema carries ------
// The audit command and the report contract are separate spans, each
// contiguous, for the reasons cwd-isolation-pins.mjs gives.
for (const [name, prompt] of [
  ["specialist", specialist],
  ["refuter", refuter],
]) {
  test(`the rendered ${name} prompt audits the directory its dispatch inherited, with the explicit untracked mode`, () => {
    assert.match(
      prompt,
      Pin.phrase(auditCommand(SNAP.path, process.cwd())),
      `review-core.mjs's ${name} prompt dropped the stray-write audit, audits a directory other than the inherited one, or asks for bare \`--porcelain\` (#1433)`,
    );
  });
}

// The report contract, and the half a prose pin usually cannot reach: the
// field each prompt names has to be one its SCHEMA declares. Both schemas are
// `additionalProperties: false`, so a rule pointing at any other name is inert
// — the agent's audit is dropped in validation and the prompt still reads
// correct. The field name is EXTRACTED from the rendered prompt by
// REPORT_FIELD's capture group rather than transcribed here, so the pin fails
// in either direction: the prompt renaming the field, or the schema losing it.
for (const [name, prompt, schema, schemaName] of [
  ["specialist", specialist, FINDINGS_SCHEMA, "FINDINGS_SCHEMA"],
  ["refuter", refuter, VERDICT_SCHEMA, "VERDICT_SCHEMA"],
]) {
  test(`the rendered ${name} prompt reports its audit into a field ${schemaName} actually carries, every run`, () => {
    const named = prompt.match(REPORT_FIELD);
    assert.ok(
      named,
      `review-core.mjs's ${name} prompt no longer names a report field for the CWD-AUDIT line — an audit the agent has nowhere to put is an audit the caller never sees (#1433)`,
    );
    assert.equal(schema.additionalProperties, false, `${schemaName} no longer refuses undeclared fields — this pin's premise (a wrongly-named field is DROPPED, not passed through) no longer holds; re-derive it`);
    assert.ok(
      Object.hasOwn(schema.properties, named[1]),
      `review-core.mjs's ${name} prompt reports the audit in \`${named[1]}\`, which ${schemaName} does not declare — \`additionalProperties: false\` drops it, so the audit dies in validation with the prompt still reading correct`,
    );
    assert.ok(
      schema.required.includes(named[1]),
      `${schemaName} no longer REQUIRES \`${named[1]}\`, so an agent that omits the audit omits the whole field and validates anyway — the report has to ride a field the schema already insists on`,
    );
    // All three states, and the always clause. Two of the states are what keep
    // the check POSITIVE: a prompt that spells out only `dirty` leaves a clean
    // run and a never-run check reporting the same nothing, and `unrepo` is
    // what stops a `fatal: not a git repository` — the honest answer whenever
    // the inherited cwd is not a checkout — being read as a reason to report
    // nothing at all.
    for (const state of AUDIT_STATES) {
      assert.match(
        prompt,
        auditLine(state),
        `review-core.mjs's ${name} prompt no longer spells the \`${state}\` form of the audit line — the state it cannot spell is the state it will not report (#1433)`,
      );
    }
    assert.match(
      prompt,
      EVERY_RUN,
      `review-core.mjs's ${name} prompt no longer demands the audit line on a CLEAN run — an audit reported only when it finds something is indistinguishable from one never run, which is exactly how #1433's four files went unrecorded`,
    );
  });
}

// Checked against each prompt individually (CWD_AUDIT_MARKER,
// cwd-isolation-pins.mjs) — a capture group around a fixed literal with no
// alternation inside it can only ever capture that same literal, so comparing
// `inSpecialist[1]` against `inRefuter[1]` (the prior shape of this test)
// could never fail as long as both prompts matched at all; the `assert.ok`
// above already covers that.
for (const [name, prompt] of [
  ["specialist", specialist],
  ["refuter", refuter],
]) {
  test(`the rendered ${name} prompt names the CWD-AUDIT marker as a code span`, () => {
    assert.match(
      prompt,
      CWD_AUDIT_MARKER,
      `review-core.mjs's ${name} prompt no longer names the CWD-AUDIT marker as a code span — a reader cannot tell the literal from the prose around it`,
    );
  });
}

// --- The snapshot dispatch ------------------------------------------------
// It CREATES the scratch tree, so it opens into the worktree and addresses
// everything past that absolutely or with `-C`.
test("the rendered snapshot prompt says every command opens with cd and the rest is absolute", () => {
  assert.match(snapshot, Pin.phrase(`${CD_FIRST} as each block here does`), "review-core.mjs's snapshot prompt no longer asks for the form the guard holds it to (#4702)");
  assert.match(
    snapshot,
    Pin.phrase("a relative path — a `tar -x` with no `-C`, a bare `git` — reads or writes THERE"),
    "review-core.mjs's snapshot prompt no longer says why its paths are absolute (#1433)",
  );
});

// The commands are what the agent actually runs, so each has to pass the guard
// as written: handed to `decide()`, not pattern-matched.
const guardRefusal = (command, name = "fleet-review-snapshot") => decide({
  toolName: "bash",
  input: { command },
  cwd: "/repo",
  agent: { kind: "sub", id: "review-pr-7.Review", name },
  mainRoot: "/repo",
  isDirectory: () => true,
});

test("every command block in the snapshot prompt is one member-write-guard lets through", async () => {
  const blocks = snapshot.match(/(?:^ {4} *\S.*(?:\n|$))+/gm) ?? [];
  assert.ok(blocks.length >= 4, `only ${blocks.length} command blocks found in the snapshot prompt — the block was reshaped past what this pin scans`);
  for (const block of blocks) {
    const command = block.replace(/^ {4}/gm, "");
    assert.equal(await guardRefusal(command), undefined, `a snapshot block is refused: ${command.split("\n")[0]}`);
  }
});

// Each prompt's commands, for the definition that runs them: the lines and code
// spans that open into an absolute directory. A `cd "$D"` span is the form of a
// later change of directory, or the one being forbidden.
for (const [name, prompt, definition, dir] of [
  ["specialist", specialist, "fleet-review-correctness", "/scr/run-1/correctness/."],
  ["refuter", refuter, VERIFIER_AGENT_TYPE, "above."],
]) {
  test(`every command in the rendered ${name} prompt is one member-write-guard lets through`, async () => {
    const commands = [...prompt.matchAll(/^cd \/.+$|`(cd \/[^`]+)`/gm)].map((m) => m[1] ?? m[0]);
    for (const needed of ["fleet-run measure-copy.mjs --worktree", "mkdir -p", "git -C"]) {
      assert.ok(commands.some((c) => c.includes(needed)), `the ${name} prompt's \`${needed}\` command no longer opens with a \`cd\` of its own`);
    }
    for (const command of commands) assert.equal(await guardRefusal(command, definition), undefined, `the ${name} prompt's command is refused: ${command}`);
  });

  test(`the rendered ${name} prompt holds edit and write to absolute paths in its scratch dir`, () => {
    assert.match(prompt, Pin.phrase(`give both an absolute path inside your scratch dir ${dir}`), `review-core.mjs's ${name} prompt no longer requires an absolute path for edit and write`);
  });

  test(`the rendered ${name} prompt forbids undoing a stray write in the inherited checkout`, () => {
    assert.match(
      prompt,
      Pin.phrase("change nothing there — no `git checkout`, `git restore`, `git stash`, `git clean` or hand edit — and name the path in the `CWD-AUDIT:` line."),
      `review-core.mjs's ${name} prompt no longer forbids reverting a stray write, which discards anyone else's uncommitted work in the file`,
    );
  });
}

// The review definitions' own commands, placeholders filled with the
// directories they stand for.
test("every command in the review agent bodies is one member-write-guard lets through", async () => {
  const stand = { "<snapshot>": SNAP.path, "<copy>": "/scr/run-1/tests/copy", "<audited dir>": "/repo" };
  const found = [];
  for (const definition of [...DEFAULT_DIMENSIONS.map((d) => d.agentType), VERIFIER_AGENT_TYPE]) {
    for (const [, span] of agentBody(definition).matchAll(/`(cd [^`]+)`/g)) {
      const command = span.replace(/<snapshot>|<copy>|<audited dir>/g, (m) => stand[m]);
      found.push(command);
      assert.equal(await guardRefusal(command, definition), undefined, `${definition}'s command is refused: ${command}`);
    }
  }
  assert.ok(found.some((c) => c.includes("derive-testcmd.sh /repo onDemand")), `the on-demand lookup is no longer a command of its own: ${found.join(" | ")}`);
});

// Past the leading `cd`, nothing is relative: the block really is anchored.
// Command lines are the 4-space-indented ones.
test("every command line in the snapshot prompt is -C-anchored, cd-chained, or path-free", () => {
  const lines = snapshot.split("\n").filter((l) => /^ {4}\S/.test(l));
  assert.ok(lines.length >= 15, `only ${lines.length} indented command lines found in the snapshot prompt — the block was reshaped past what this pin scans; update it or restore the block`);
  for (const line of lines) {
    const cdChained = /cd\s+"\$\w+"\s+&&/.test(line);
    for (const m of line.matchAll(/(?<![-\w])git\s+(?!-C\b)(\S+)/g)) {
      assert.ok(
        cdChained,
        `the snapshot block runs \`git ${m[1]}\` with neither \`-C\` nor a chained \`cd\` on the same line — it answers about the directory the dispatch inherited, the controller's own checkout: ${line.trim()}`,
      );
    }
    for (const m of line.matchAll(/(?<![-\w])tar\s+(\S+)/g)) {
      assert.match(
        line,
        /tar\s[^|]*-C\s/,
        `the snapshot block runs \`tar ${m[1]}\` with no \`-C\` — an extraction with no destination unpacks into the inherited cwd: ${line.trim()}`,
      );
    }
  }
});

// --- The specialist's audit reaching the payload (PR #1671 review, gap 1) --
// Part 3 above pins that the audit is NAMED and has somewhere valid to land;
// it does not pin that `runReview` ever reads it back out once it lands
// there. Measured against the PR #1671 review's own reproduction: a
// specialist that dutifully reported `CWD-AUDIT: dirty <checkout>` into
// `scope_searched` had that fact dropped before `runReview`'s return —
// `scope_searched` fed only the shared run's verdict, which never reads
// it, so the audit dead-ended inside a field nothing else looked at.
// `cwdAuditFrom` extracts the line; the tests below pin that `runReview`
// folds its result into the payload under `cwdAudit`, and that a missing or
// misspelled line is flagged there rather than silently read as clean.
test("cwdAuditFrom reads each of the audit line's states, and flags its own absence", () => {
  assert.deepEqual(cwdAuditFrom("grepped src/**/*.js for auth checks. CWD-AUDIT: clean /repo/.worktrees/7-x"), {
    state: "clean",
    line: "CWD-AUDIT: clean /repo/.worktrees/7-x",
  });
  assert.deepEqual(cwdAuditFrom("CWD-AUDIT: dirty /repo/.worktrees/7-x — M src/foo.js"), {
    state: "dirty",
    line: "CWD-AUDIT: dirty /repo/.worktrees/7-x — M src/foo.js",
  });
  assert.deepEqual(cwdAuditFrom("CWD-AUDIT: unrepo /repo/.worktrees/7-x"), {
    state: "unrepo",
    line: "CWD-AUDIT: unrepo /repo/.worktrees/7-x",
  });
  // No line at all.
  assert.deepEqual(cwdAuditFrom("grepped src/**/*.js for auth checks"), { state: "missing", line: null });
  // Misspelled — the ticket's own failure mode: a schema-valid string that
  // never actually reports, because FINDINGS_SCHEMA has no pattern over it.
  assert.deepEqual(cwdAuditFrom("CWD AUDIT: clean /repo/.worktrees/7-x"), { state: "missing", line: null });
  assert.deepEqual(cwdAuditFrom(undefined), { state: "missing", line: null });
});

// A minimal fake host: every fact `runReview` otherwise gets from `gh`/`git`
// arrives inside the snapshot agent's own structured response — review-
// core.js never shells out itself, every command lives in a dispatched
// prompt (grep finds no `child_process` import in this file) — so a scripted
// `agent()` stub returning one canned object per dispatch label is a
// complete double for the whole pipeline, no real repository needed.
function fakeReviewHost(scopeSearched) {
  return {
    agent: async (_prompt, opts) => {
      if (opts.label === "snapshot:pr7")
        return {
          runRoot: "/scr/pr7/run-ab12",
          path: "/scr/pr7/run-ab12/snapshot-abc123",
          head: "abc123",
          pathVerified: true,
          repoVerified: true,
        };
      if (opts.label === "test-run:pr7") return { exitCode: 0, tests: 5, pass: 5, fail: 0 };
      if (opts.label === "review:correctness:pr7")
        return {
          dimension: "correctness",
          scope_searched: scopeSearched,
          findings: [],
        };
      throw new Error(`fakeReviewHost: unexpected dispatch ${opts.label}`);
    },
    phase: () => {},
    log: () => {},
  };
}

test("runReview carries a specialist's dirty CWD-AUDIT into the payload's cwdAudit field", async () => {
  const host = fakeReviewHost("CWD-AUDIT: dirty /repo/.worktrees/7-x — M src/foo.js");
  const result = await runReview(host, {
    pr: 7,
    worktree: "/repo/.worktrees/7-x",
    scratch: "/scr",
    testCmd: "node --test",
    dimensions: ["correctness"],
  });
  assert.deepEqual(
    result.cwdAudit,
    [{ dimension: "correctness", state: "dirty", line: "CWD-AUDIT: dirty /repo/.worktrees/7-x — M src/foo.js" }],
    "a specialist that reported a dirty checkout must have that fact reach the payload — silently dropping it is the exact defect PR #1671's review found (#1433)",
  );
});

test("runReview flags a specialist's missing CWD-AUDIT line rather than reading it as clean", async () => {
  const host = fakeReviewHost("grepped the diff for auth checks — nothing else searched");
  const result = await runReview(host, {
    pr: 7,
    worktree: "/repo/.worktrees/7-x",
    scratch: "/scr",
    testCmd: "node --test",
    dimensions: ["correctness"],
  });
  assert.deepEqual(
    result.cwdAudit,
    [{ dimension: "correctness", state: "missing", line: null }],
    "a specialist that satisfied FINDINGS_SCHEMA without ever emitting a CWD-AUDIT line must be flagged, not read as an unreported-but-clean run",
  );
});
