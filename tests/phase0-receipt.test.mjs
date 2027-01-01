import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { baselineCellFromReceipt, boardBaselineCell, MERGE_DEFAULT, mergingOf, readReceipt, phase0Gate, sessionFromReceipt, STEP_NAMES } from "../plugin/scripts/phase0-receipt.mjs";
import { gitEnv } from "../plugin/scripts/git-env.mjs";

const STEPS = ["alarm", "branch", "fast-forward", "pin", "baseline", "labels", "ci-workflows", "preflight", "ruleset", "tier-roles", "recursion-depth", "effort-cap", "metrics",
  "cockpit", "rotate", "catch-up", "reclaim", "evict", "recipe", "fold-in", "stranded", "shortlist"];
const receipt = ({ run = 5, session = "/s/run", steps = {}, ...rest } = {}) => ({
  run, session, scratch: "/scratch", ...rest,
  steps: Object.fromEntries(STEPS.map((n) => [n, { status: "ok", at: "t", output: "", ...steps[n] }])),
});
const ok = (r) => ({ state: "ok", receipt: r });
const PATH = "/w/.fleet/phase0.json";
const EVAL_CELL = "phase0.mjs from a Python eval cell in the main checkout, without --session (run-team SKILL.md phase 0 step 0)";

function dir(t) {
  const d = realpathSync(mkdtempSync(join(tmpdir(), "phase0-receipt-")));
  t.after(() => rmSync(d, { recursive: true, force: true }));
  return d;
}

test("readReceipt: missing, not JSON, not a receipt, a step with no status, and a receipt", (t) => {
  const d = dir(t);
  const at = (name, text) => { const p = join(d, name); writeFileSync(p, text); return p; };
  assert.deepEqual(readReceipt(join(d, "absent.json")), { state: "missing" });
  assert.match(readReceipt(at("junk.json", "{")).why, /^not JSON/);
  for (const shape of [[], { steps: {}, session: "/s" }, { run: null, session: 3, steps: {} }, { run: null, session: "/s", steps: [] }]) {
    assert.equal(readReceipt(at("shape.json", JSON.stringify(shape))).state, "unreadable", JSON.stringify(shape));
  }
  assert.deepEqual(readReceipt(at("step.json", JSON.stringify({ run: null, session: "/s", steps: { recipe: {} } }))),
    { state: "unreadable", why: "step recipe has no status" });
  const r = receipt();
  assert.deepEqual(readReceipt(at("ok.json", JSON.stringify(r))), ok(r));
});

test("phase0Gate: every step ok on this run's receipt holds nothing and says nothing", () => {
  assert.deepEqual(phase0Gate(ok(receipt()), { path: PATH, controllerAt: 5 }), { held: false, line: null, session: "/s/run" });
  // No controller record and a rotation that wrote none: `run` null matches.
  assert.equal(phase0Gate(ok(receipt({ run: null })), { path: PATH, controllerAt: null }).held, false);
});

test("phase0Gate: missing, unreadable and another run's receipt hold, naming why", () => {
  const cmd = `dispatch held: run ${EVAL_CELL} and act on what it prints`;
  assert.deepEqual(phase0Gate({ state: "missing" }, { path: PATH, controllerAt: 5 }),
    { held: true, line: `PHASE0-INCOMPLETE no receipt at ${PATH} — ${cmd}`, session: null });
  assert.deepEqual(phase0Gate({ state: "unreadable", why: "EACCES" }, { path: PATH, controllerAt: 5 }),
    { held: true, line: `PHASE0-INCOMPLETE receipt ${PATH} unreadable: EACCES — ${cmd}`, session: null });
  assert.deepEqual(phase0Gate(ok(receipt({ run: 4 })), { path: PATH, controllerAt: 5 }),
    { held: true, line: `PHASE0-INCOMPLETE receipt ${PATH} is another run's: run 4, controller record 5 — ${cmd}`, session: null });
  assert.match(phase0Gate(ok(receipt({ run: 4 })), { path: PATH, controllerAt: null }).line, /run 4, controller record none — /);
  assert.match(phase0Gate(ok(receipt({ run: null })), { path: PATH, controllerAt: 5 }).line, /run none, controller record 5 — /);
});

test("phase0Gate: failed, pending and unknown statuses hold, every one named in step order", () => {
  const g = phase0Gate(ok(receipt({ steps: { baseline: { status: "failed" }, recipe: { status: "pending" }, stranded: { status: "skipped" } } })),
    { path: PATH, controllerAt: 5 });
  assert.deepEqual(g, {
    held: true,
    line: "PHASE0-INCOMPLETE baseline, recipe, stranded — dispatch held: run ~/.omp/plugins/node_modules/@feigi/fleet-ctl/scripts/fleet-run phase0.mjs --session /s/run and act on what it prints",
    session: "/s/run",
  });
});

test("phase0Gate: a receipt that records no session holds naming the eval-cell run, no --session placeholder, and hands out none", () => {
  const g = phase0Gate(ok(receipt({ session: "", steps: { recipe: { status: "failed" } } })), { path: PATH, controllerAt: 5 });
  assert.deepEqual(g, {
    held: true,
    line: `PHASE0-INCOMPLETE recipe — dispatch held: run ${EVAL_CELL} and act on what it prints`,
    session: null,
  });
  assert.deepEqual(phase0Gate(ok(receipt({ session: "" })), { path: PATH, controllerAt: 5 }), { held: false, line: null, session: null });
});

test("phase0Gate: a step the receipt does not carry holds, named after the steps it does carry", () => {
  const none = phase0Gate(ok({ ...receipt(), steps: {} }), { path: PATH, controllerAt: 5 });
  assert.deepEqual(none, {
    held: true,
    line: `PHASE0-INCOMPLETE ${STEPS.join(", ")} — dispatch held: run ~/.omp/plugins/node_modules/@feigi/fleet-ctl/scripts/fleet-run phase0.mjs --session /s/run and act on what it prints`,
    session: "/s/run",
  });
  const { recipe: _recipe, ...rest } = receipt({ steps: { baseline: { status: "failed" } } }).steps;
  const some = phase0Gate(ok({ ...receipt(), steps: rest }), { path: PATH, controllerAt: 5 });
  assert.match(some.line, /^PHASE0-INCOMPLETE baseline, recipe — dispatch held: /);
  // An entry beyond the known steps is read like any other.
  assert.equal(phase0Gate(ok(receipt({ steps: { extra: { status: "ok" } } })), { path: PATH, controllerAt: 5 }).held, false);
  assert.deepEqual(STEP_NAMES, STEPS);
});

test("phase0Gate: a finished receipt whose controller has exited or cannot be judged is the run before's and holds", () => {
  const cmd = `dispatch held: run ${EVAL_CELL} and act on what it prints`;
  assert.deepEqual(phase0Gate(ok(receipt()), { path: PATH, controllerAt: 5, controller: "dead" }), {
    held: true,
    line: `PHASE0-INCOMPLETE receipt ${PATH} is run 5's and its controller has exited: not this session's finished phase 0 — ${cmd}`,
    session: null,
  });
  assert.deepEqual(phase0Gate(ok(receipt()), { path: PATH, controllerAt: 5, controller: "unreadable" }), {
    held: true,
    line: `PHASE0-INCOMPLETE receipt ${PATH} is run 5's and its controller cannot be judged: not this session's finished phase 0 — ${cmd}`,
    session: null,
  });
  for (const controller of ["none", "alive", "ancestor"]) {
    assert.deepEqual(phase0Gate(ok(receipt()), { path: PATH, controllerAt: 5, controller }), { held: false, line: null, session: "/s/run" }, controller);
  }
});

test("phase0Gate: drift and unanswered are advice — on the ADVICE line alone, after the steps when one holds; a fold-in line is none", () => {
  const steps = {
    ruleset: { status: "unanswered" }, preflight: { status: "drift" },
    "fold-in": { status: "ok", output: "queued 1 PR(s)\nNEED review PR#7 (closes no issue)" },
  };
  assert.deepEqual(phase0Gate(ok(receipt({ steps })), { path: PATH, controllerAt: 5 }), {
    held: false,
    line: "PHASE0-ADVICE preflight drift, ruleset unanswered",
    session: "/s/run",
  });
  const held = phase0Gate(ok(receipt({ steps: { ...steps, shortlist: { status: "pending" } } })), { path: PATH, controllerAt: 5 });
  assert.equal(held.held, true);
  assert.match(held.line, /^PHASE0-INCOMPLETE shortlist — dispatch held: .*; advice: preflight drift, ruleset unanswered$/);
  const quiet = phase0Gate(ok(receipt({ steps: { "fold-in": { status: "ok", output: "NEED review PR#7 (closes no issue)" } } })), { path: PATH, controllerAt: 5 });
  assert.deepEqual(quiet, { held: false, line: null, session: "/s/run" }, "a NEED in the fold-in's output is not advice");
});

test("sessionFromReceipt: the receipt's session, or a refusal naming the receipt", (t) => {
  const d = dir(t);
  assert.equal(spawnSync("git", ["init", "-q", d], { env: gitEnv() }).status, 0);
  mkdirSync(join(d, ".fleet"));
  const file = join(d, ".fleet", "phase0.json");
  assert.throws(() => sessionFromReceipt({ cwd: d }), (e) => e.message.includes(`phase-0 receipt ${file} (no receipt) — give one, or run ${EVAL_CELL} first`));
  writeFileSync(file, JSON.stringify(receipt({ session: "" })));
  assert.throws(() => sessionFromReceipt({ cwd: d }), /\(it records no session\)/);
  writeFileSync(file, "{");
  assert.throws(() => sessionFromReceipt({ cwd: d }), /\(unreadable: not JSON/);
  writeFileSync(file, JSON.stringify(receipt({ session: "/sessions/run-1" })));
  assert.equal(sessionFromReceipt({ cwd: d }), "/sessions/run-1");
});

test("a receipt that records an objective is read like any other: the session reader takes its session and nothing refuses the objective", (t) => {
  const d = dir(t);
  assert.equal(spawnSync("git", ["init", "-q", d], { env: gitEnv() }).status, 0);
  mkdirSync(join(d, ".fleet"));
  const file = join(d, ".fleet", "phase0.json");
  for (const objective of ["speed", "cost", "fast", 7, null]) {
    writeFileSync(file, JSON.stringify(receipt({ session: "/sessions/run-1", objective })));
    assert.equal(readReceipt(file).state, "ok", JSON.stringify(objective));
    assert.equal(sessionFromReceipt({ cwd: d }), "/sessions/run-1", JSON.stringify(objective));
  }
});

// A `.fleet/` in a temporary repository holding the files given, each a receipt's extra fields or the raw text.
function fleetState(t, { current, held, saved } = {}) {
  const d = dir(t);
  assert.equal(spawnSync("git", ["init", "-q", d], { env: gitEnv() }).status, 0);
  const fleetDir = join(d, ".fleet");
  mkdirSync(fleetDir);
  const put = (name, value) => {
    if (value !== undefined) writeFileSync(join(fleetDir, name), typeof value === "string" ? value : JSON.stringify(value));
  };
  put("phase0.json", current === undefined || typeof current === "string" ? current : receipt(current));
  put("phase0.previous.json", held === undefined || typeof held === "string" ? held : receipt(held));
  put("baseline-cell.json", saved === undefined ? undefined : { cell: saved });
  return { cwd: d, fleetDir };
}

test("boardBaselineCell: the current receipt, else with none the held one, else the saved value, else none", (t) => {
  const TASK = { baselineCell: "task-high" };
  const SLOW = { baselineCell: "slow-high" };
  for (const [why, files, cell] of [
    ["the held receipt's, over the saved value", { held: TASK, saved: "smol-high" }, "task-high"],
    ["a held receipt that records none is slow-high", { held: {}, saved: "smol-high" }, "slow-high"],
    ["the current receipt's over the held one's", { current: TASK, held: SLOW }, "task-high"],
    ["an unreadable current receipt does not fall to the held one", { current: "{", held: TASK }, null],
    ["an unreadable current receipt falls to the saved value", { current: "{", held: TASK, saved: "smol-high" }, "smol-high"],
    ["a current receipt naming no Cell does not fall to the held one", { current: { baselineCell: "bogus" }, held: TASK }, null],
    ["an unreadable held receipt falls to the saved value", { held: "{", saved: "smol-high" }, "smol-high"],
    ["a held receipt naming no Cell gives none", { held: { baselineCell: 7 } }, null],
    ["no receipt: the saved value", { saved: "smol-high" }, "smol-high"],
    ["nothing at all", {}, null],
  ]) {
    assert.equal(boardBaselineCell(fleetState(t, files).fleetDir), cell, why);
  }
});

test("baselineCellFromReceipt: the held receipt is a previous run's and is not read", (t) => {
  const { cwd } = fleetState(t, { held: { baselineCell: "task-high" } });
  assert.deepEqual(baselineCellFromReceipt({ cwd }), { cell: "slow-high", source: "the default" });
});

test("mergingOf: the receipt's merge, merging when there is no receipt or it records none, and only a true is read as merging", () => {
  assert.equal(MERGE_DEFAULT, true);
  assert.equal(mergingOf(ok(receipt({ merge: true }))), true);
  assert.equal(mergingOf(ok(receipt({ merge: false }))), false);
  assert.equal(mergingOf(ok(receipt())), true, "a receipt written before it recorded one");
  assert.equal(mergingOf({ state: "missing" }), true);
  assert.equal(mergingOf({ state: "unreadable", why: "not JSON" }), true);
  for (const merge of ["true", "no-merge", 1, 0, null]) assert.equal(mergingOf(ok(receipt({ merge }))), false, JSON.stringify(merge));
});

for (const [step, before] of [["recursion-depth", "tier-roles"], ["effort-cap", "recursion-depth"]]) {
  test(`phase0Gate: a failed, pending or missing ${step} step holds, named, and the step sits straight after ${before}`, () => {
    const at = { path: PATH, controllerAt: 5 };
    const held = new RegExp(`^PHASE0-INCOMPLETE ${step} — dispatch held: `);
    for (const status of ["failed", "pending"]) {
      const g = phase0Gate(ok(receipt({ steps: { [step]: { status } } })), at);
      assert.equal(g.held, true, status);
      assert.match(g.line, held, status);
    }
    const { [step]: _gone, ...old } = receipt().steps;
    assert.match(phase0Gate(ok({ ...receipt(), steps: old }), at).line, held, "a receipt written before the step existed is incomplete");
    assert.equal(STEP_NAMES.indexOf(step), STEP_NAMES.indexOf(before) + 1);
  });
}
