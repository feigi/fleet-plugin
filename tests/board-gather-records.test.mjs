import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tempDir } from "./support/temp-dir.mjs";
import { writeExecStub } from "./support/exec-stub.mjs";
import { gather, readHeldImplementers, receiptSpendDir } from "../plugin/scripts/board-gather.mjs";
import { costReport, writeCostReport } from "../plugin/scripts/cost-report.mjs";
import { RECEIPT, RECEIPT_HELD } from "../plugin/scripts/ledger-grammar.mjs";
import { computeBoard } from "../plugin/scripts/compute-board.mjs";
import { seededRepo } from "./support/label-map-seed.mjs";

// What gather() reads for the Cost tab and the cards: the cost report beside the
// receipts, and each implementer's dispatch record off the transcripts.

const receipt = (steps) => ({ run: null, session: "/s", scratch: "/x", inFlight: 5, steps });

// A cockpit workspace in a temp repository seeded with the identity Label map:
// `.fleet/` beside `scripts/`, and a `gh` that fails every read.
function workspace(t) {
  const root = seededRepo("board-gather-");
  const stateDir = join(root, ".fleet");
  const scriptDir = join(root, "scripts");
  const bin = join(root, "bin");
  for (const d of [stateDir, scriptDir, bin]) mkdirSync(d, { recursive: true });
  writeExecStub(join(bin, "gh"), "#!/bin/sh\nexit 1\n");
  const saved = process.env.PATH;
  t.after(() => { process.env.PATH = saved; });
  process.env.PATH = `${bin}:${saved}`;
  return { root, stateDir, scriptDir, opts: { ledgerFile: join(root, "none.md"), prevFile: join(root, "prev.json"), scriptDir, stateDir, interval: 15, spendDir: null, cwd: root } };
}

async function quiet(fn) {
  const write = process.stderr.write;
  process.stderr.write = (chunk, ...rest) => { rest.find((a) => typeof a === "function")?.(); return true; };
  try { return await fn(); } finally { process.stderr.write = write; }
}

test("gather: reads the cost report in the state directory every tick, and the board draws the Cost tab from it", async (t) => {
  const w = workspace(t);
  const before = await quiet(() => gather(w.opts));
  assert.deepEqual(before.costReport, { status: "missing" });
  assert.equal(computeBoard(before).cost.state, "missing");
  writeCostReport(w.root, costReport({ members: [], tiers: [], prs: [] }), new Date("2026-12-01T08:00:00.000Z"));
  const r = await quiet(() => gather(w.opts));
  assert.equal(r.costReport.status, "ok", r.costReport.why);
  const cost = computeBoard(r).cost;
  assert.equal(cost.state, "ok");
  assert.equal(cost.source, ".fleet/cost-report.json, computed 2026-12-01T08:00:00.000Z · window from no implementer row naming a Cell");
  const { stateDir, ...rest } = w.opts;
  assert.deepEqual((await quiet(() => gather(rest))).costReport, { status: "missing" }, "no state directory, no workspace's report read");
});

test("gather: between runs the board's Baseline Cell is the held receipt's, over the saved value", async (t) => {
  const w = workspace(t);
  writeFileSync(join(w.stateDir, "baseline-cell.json"), JSON.stringify({ cell: "smol-high" }));
  writeFileSync(join(w.stateDir, RECEIPT_HELD), JSON.stringify({ ...receipt({}), baselineCell: "task-high" }));
  assert.equal((await quiet(() => gather(w.opts))).baselineCell, "task-high");
});

// -- the cards' Cell lines: each implementer's dispatch record ---------------------------------

// The scripts the cockpit runs: the real ledger reader.
const SCRIPTS = join(import.meta.dirname, "..", "plugin", "scripts");
const SESSION = "2026-10-28T08-00-00-000Z_01a08126-ee04-7095-a695-14e3249f1127";

// An omp member transcript: its `session_init` (definition and dispatch model),
// its thinking level, and one turn on `last`.
const transcript = ({ agent, model, thinking, last = model }) => [
  { type: "session", version: 3, id: "s1", timestamp: "2026-10-28T08:00:01.000Z", cwd: "/w" },
  { type: "session_init", id: "i1", parentId: null, timestamp: "2026-10-28T08:00:02.000Z", task: "Implement ticket", agent, resolvedModelIdentity: `anthropic/${model}` },
  { type: "thinking_level_change", id: "t1", parentId: "i1", timestamp: "2026-10-28T08:00:03.000Z", thinkingLevel: thinking, configured: null },
  { type: "message", id: "m1", parentId: "t1", timestamp: "2026-10-28T08:00:04.000Z",
    message: { role: "assistant", content: [{ type: "text", text: "ok" }], model: last, usage: { input: 1, output: 2, cacheRead: 3, cacheWrite: 4, totalTokens: 10, cost: { total: 0.01 } } } },
].map((l) => JSON.stringify(l)).join("\n") + "\n";

// A workspace whose ledger holds a row from before the Routing, or one with the
// `## Routed` entries given, and an omp session holding its implementer's
// transcript and a reviewer's. `entry` is the implementer's `## Dispatched`
// entry. The real scripts read the ledger; every `gh` read degrades.
function cardsWorkspace(t, { routed = [], entry = "impl-3862 brief=7f685cae agent=fleet-implementer-slow-high" } = {}) {
  const root = tempDir("cell-line-gather-");
  const stateDir = join(root, ".fleet");
  const session = join(root, "sessions", SESSION);
  const bin = join(root, "bin");
  for (const d of [stateDir, session, bin]) mkdirSync(d, { recursive: true });
  writeFileSync(join(session, "impl-3862.jsonl"), transcript({ agent: "fleet-implementer-slow-high", model: "claude-opus-5", thinking: "high", last: "claude-sonnet-5" }));
  writeFileSync(join(session, "review-pr-9.jsonl"), transcript({ agent: "fleet-reviewer", model: "claude-sonnet-5", thinking: "high" }));
  const ledgerFile = join(root, "ledger.md");
  writeFileSync(ledgerFile, `# Fleet run ledger\n\n## Rows\n\n- #3862 impl-3862 · tier=slow-high\n\n## Dispatched\n\n- ${entry}\n`
    + (routed.length ? `\n## Routed\n\n${routed.map((e) => `- ${e}`).join("\n")}\n` : ""));
  writeExecStub(join(bin, "gh"), "#!/bin/sh\nexit 1\n");
  const saved = process.env.PATH;
  t.after(() => { process.env.PATH = saved; });
  process.env.PATH = `${bin}:${saved}`;
  return { root, stateDir, session, opts: { ledgerFile, prevFile: join(root, "prev.json"), scriptDir: SCRIPTS, stateDir, interval: 15 } };
}

const IMPL_3862 = { member: "impl-3862", model: "claude-sonnet-5", resolvedModelIdentity: "anthropic/claude-opus-5", thinking: "high", subagent_type: "fleet-implementer-slow-high" };

test("gather: keeps each implementer's dispatch-time model, thinking level and definition off the transcripts the spend reads, and the card reads them", async (t) => {
  const w = cardsWorkspace(t);
  writeFileSync(join(w.stateDir, RECEIPT), JSON.stringify({ ...receipt({}), session: w.session }));
  const r = await quiet(() => gather({ ...w.opts, spendDir: receiptSpendDir(w.stateDir) }));
  assert.deepEqual(r.implementers, [IMPL_3862], "implementers only: the reviewer's transcript is not kept");
  assert.equal(r.spend.ok, true, "the spend panel reads the same session, unchanged");
  const line = computeBoard(r).tickets.find((x) => x.issue === 3862).cellLine;
  assert.deepEqual(line.lines.map((ps) => ps.map((p) => p.sep + p.text).join("")), [
    "slow-high",
    "claude-opus-5 · high · fell back to claude-sonnet-5",
  ]);
});

test("gather: between runs, with no phase0.json, the cards read the session phase0.previous.json names, and the spend panel does not", async (t) => {
  const w = cardsWorkspace(t);
  writeFileSync(join(w.stateDir, RECEIPT_HELD), JSON.stringify({ ...receipt({}), session: w.session }));
  const r = await quiet(() => gather({ ...w.opts, spendDir: receiptSpendDir(w.stateDir) }));
  assert.deepEqual(r.implementers, [IMPL_3862]);
  assert.equal(r.spend.ok, false, "the Tokens panel is unchanged by this: it still names no session");

  // While phase0.json is there, the held receipt is not read.
  writeFileSync(join(w.stateDir, RECEIPT), JSON.stringify(receipt({})));
  const live = await quiet(() => gather({ ...w.opts, spendDir: receiptSpendDir(w.stateDir) }));
  assert.deepEqual(live.implementers, []);
});

test("gather: with --spend-dir named, a held receipt is not read: the operator's directory is the one session read", async (t) => {
  const w = cardsWorkspace(t);
  writeFileSync(join(w.stateDir, RECEIPT_HELD), JSON.stringify({ ...receipt({}), session: w.session }));
  const r = await quiet(() => gather({ ...w.opts, spendDir: tempDir("cell-line-spend-dir-"), spendDirExplicit: true }));
  assert.deepEqual(r.implementers, []);
});

test("gather: the Tokens window bounds the spend alone: an implementer transcript older than --spend-since still reaches its card", async (t) => {
  const w = cardsWorkspace(t);
  writeFileSync(join(w.stateDir, RECEIPT), JSON.stringify({ ...receipt({}), session: w.session }));
  const r = await quiet(() => gather({ ...w.opts, spendDir: receiptSpendDir(w.stateDir), spendSince: Date.now() + 3_600_000 }));
  assert.deepEqual(r.implementers, [IMPL_3862]);
  assert.equal(r.spend, null, "the spend panel still books nothing from before its window");
  const line = computeBoard(r).tickets.find((x) => x.issue === 3862).cellLine;
  assert.equal(line.lines[1].map((p) => p.sep + p.text).join(""), "claude-opus-5 · high · fell back to claude-sonnet-5");
});

// -- a carried row's implementer, in the session its entry's session= names -----------------

const NEW_SESSION = "2026-10-29T09-00-00-000Z_02b19237-ff15-7106-b7a6-25f435a02238";
const STAMPED_ENTRY = `impl-3862 brief=7f685cae agent=fleet-implementer-slow-high session=${SESSION}`;
const CELL_LINE_3862 = "claude-opus-5 · high · fell back to claude-sonnet-5";
const cellLine2 = (r) => computeBoard(r).tickets.find((x) => x.issue === 3862).cellLine.lines[1].map((p) => p.sep + p.text).join("");

// The next run's phase0.json, naming its own session — empty, or holding `files`.
function nextRun(w, files = {}) {
  const next = join(w.root, "sessions", NEW_SESSION);
  mkdirSync(next);
  for (const [name, text] of Object.entries(files)) writeFileSync(join(next, name), text);
  writeFileSync(join(w.stateDir, RECEIPT), JSON.stringify({ ...receipt({}), session: next }));
  return next;
}

test("gather: with a new phase0.json naming a new, empty session, a carried row whose entry names session= reads its implementer's record there, and the card shows its model and level", async (t) => {
  const w = cardsWorkspace(t, { entry: STAMPED_ENTRY });
  nextRun(w);
  const r = await quiet(() => gather({ ...w.opts, spendDir: receiptSpendDir(w.stateDir) }));
  assert.deepEqual(r.implementers, [IMPL_3862]);
  assert.equal(cellLine2(r), CELL_LINE_3862);

  // Without the word, the same tick reads nothing for it, as before.
  const unstamped = cardsWorkspace(t);
  nextRun(unstamped);
  const before = await quiet(() => gather({ ...unstamped.opts, spendDir: receiptSpendDir(unstamped.stateDir) }));
  assert.deepEqual(before.implementers, []);
});

test("gather: a stamped session adds the stamped members' records only, not every implementer's transcript in it", async (t) => {
  const w = cardsWorkspace(t, { entry: STAMPED_ENTRY });
  writeFileSync(join(w.session, "impl-3900.jsonl"), transcript({ agent: "fleet-implementer-task-high", model: "claude-sonnet-5", thinking: "high" }));
  nextRun(w);
  const r = await quiet(() => gather({ ...w.opts, spendDir: receiptSpendDir(w.stateDir) }));
  assert.deepEqual(r.implementers, [IMPL_3862]);
});

test("gather: a member found both in the stamped session and in the session a receipt names takes the stamped session's record", async (t) => {
  const w = cardsWorkspace(t, { entry: STAMPED_ENTRY });
  // The current run's session holds a transcript under the same name, run at another level.
  nextRun(w, { "impl-3862.jsonl": transcript({ agent: "fleet-implementer-smol-high", model: "claude-haiku-5-5", thinking: "low" }) });
  const live = await quiet(() => gather({ ...w.opts, spendDir: receiptSpendDir(w.stateDir) }));
  assert.deepEqual(live.implementers, [IMPL_3862]);

  // Between runs alike: the held receipt names that session, and the stamp still wins.
  const between = cardsWorkspace(t, { entry: STAMPED_ENTRY });
  const held = nextRun(between, { "impl-3862.jsonl": transcript({ agent: "fleet-implementer-smol-high", model: "claude-haiku-5-5", thinking: "low" }) });
  rmSync(join(between.stateDir, RECEIPT));
  writeFileSync(join(between.stateDir, RECEIPT_HELD), JSON.stringify({ ...receipt({}), session: held }));
  const r = await quiet(() => gather({ ...between.opts, spendDir: receiptSpendDir(between.stateDir) }));
  assert.deepEqual(r.implementers, [IMPL_3862]);
  assert.equal(cellLine2(r), CELL_LINE_3862);
});

test("gather: a stamped session that no longer exists, or cannot be listed, adds nothing and the tick still answers; only the one that cannot be listed says why", async (t) => {
  const gone = cardsWorkspace(t, { entry: STAMPED_ENTRY });
  rmSync(gone.session, { recursive: true });
  nextRun(gone);
  const r = await stderrOfAsync(() => gather({ ...gone.opts, spendDir: receiptSpendDir(gone.stateDir) }));
  assert.deepEqual(r.value.implementers, []);
  assert.equal(cellLine2(r.value), "not on record", "no transcript: the model is a hole");
  assert.doesNotMatch(r.err, /no card reads/, "a stamped session that is gone is the ordinary end of one, and says nothing");

  const locked = cardsWorkspace(t, { entry: STAMPED_ENTRY });
  nextRun(locked);
  chmodSync(locked.session, 0o000);
  t.after(() => chmodSync(locked.session, 0o755));
  const l = await stderrOfAsync(() => gather({ ...locked.opts, spendDir: receiptSpendDir(locked.stateDir) }));
  assert.deepEqual(l.value.implementers, []);
  assert.match(l.err, /no card reads .*: EACCES/);
});

test("gather: with both receipts naming a session, a stamped session resolves under the current receipt's root, not the held receipt's", async (t) => {
  const w = cardsWorkspace(t, { entry: STAMPED_ENTRY });
  nextRun(w);
  // A held receipt whose session sits under another root, where the stamped session is not.
  const elsewhere = join(tempDir("cell-line-elsewhere-"), NEW_SESSION);
  mkdirSync(elsewhere);
  writeFileSync(join(w.stateDir, RECEIPT_HELD), JSON.stringify({ ...receipt({}), session: elsewhere }));
  const r = await quiet(() => gather({ ...w.opts, spendDir: receiptSpendDir(w.stateDir) }));
  assert.deepEqual(r.implementers, [IMPL_3862]);
});

test("gather: with --spend-dir named, a stamped session is not read either: the operator's directory is the one session read", async (t) => {
  const w = cardsWorkspace(t, { entry: STAMPED_ENTRY });
  nextRun(w);
  const r = await quiet(() => gather({ ...w.opts, spendDir: tempDir("cell-line-spend-dir-"), spendDirExplicit: true }));
  assert.deepEqual(r.implementers, []);
});

// What `fn` writes to stderr, beside what it returns.
function stderrOf(fn) {
  const write = process.stderr.write;
  let err = "";
  process.stderr.write = (chunk, ...rest) => { err += chunk; rest.find((a) => typeof a === "function")?.(); return true; };
  try { return { value: fn(), err }; } finally { process.stderr.write = write; }
}

// The same, for an `fn` that returns a promise.
async function stderrOfAsync(fn) {
  const write = process.stderr.write;
  let err = "";
  process.stderr.write = (chunk, ...rest) => { err += chunk; rest.find((a) => typeof a === "function")?.(); return true; };
  try { const value = await fn(); return { value, err }; } finally { process.stderr.write = write; }
}

test("readHeldImplementers: a held receipt that is absent, unreadable or names no session directory adds nothing, and an unreadable one says why", () => {
  const dir = tempDir("cell-line-held-");
  const into = new Map();
  assert.equal(stderrOf(() => readHeldImplementers(dir, into)).err, "", "no held receipt is the ordinary state, and says nothing");
  writeFileSync(join(dir, RECEIPT_HELD), "{ nope");
  assert.match(stderrOf(() => readHeldImplementers(dir, into)).err, /no card reads .*: not JSON/);
  // A directory holding an implementer's transcript, named as no omp session is.
  const notSession = join(dir, "not-a-session");
  mkdirSync(notSession);
  writeFileSync(join(notSession, "impl-3862.jsonl"), transcript({ agent: "fleet-implementer-slow-high", model: "claude-opus-5", thinking: "high" }));
  writeFileSync(join(dir, RECEIPT_HELD), JSON.stringify({ ...receipt({}), session: notSession }));
  readHeldImplementers(dir, into);
  writeFileSync(join(dir, RECEIPT_HELD), JSON.stringify({ ...receipt({}), session: join(dir, SESSION) }));
  readHeldImplementers(dir, into);
  assert.equal(into.size, 0);
});

test("readHeldImplementers: a transcript with a malformed middle line is still read, and said to be suspect", () => {
  const dir = tempDir("cell-line-held-damaged-");
  const session = join(dir, SESSION);
  mkdirSync(session);
  const lines = transcript({ agent: "fleet-implementer-slow-high", model: "claude-opus-5", thinking: "high" }).split("\n");
  lines.splice(2, 0, "{garbage");
  writeFileSync(join(session, "impl-3862.jsonl"), lines.join("\n"));
  writeFileSync(join(dir, RECEIPT_HELD), JSON.stringify({ ...receipt({}), session }));
  const into = new Map();
  const { err } = stderrOf(() => readHeldImplementers(dir, into));
  assert.equal(into.get("impl-3862")?.subagent_type, "fleet-implementer-slow-high");
  assert.match(err, /impl-3862\.jsonl: 1 malformed line\(s\) before its last, so its card's model and level may be wrong/);
});
