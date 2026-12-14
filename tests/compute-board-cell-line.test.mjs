// The card's Cell line: compute-board.mjs's cellLine, pure, and the Cell lines
// computeBoard puts on its cards. A Pull no longer writes a Routing, so the line
// is the Cell, a rescue, and the model · level the Pull's first implementer
// ran at; a ledger an earlier version wrote still says, in `## Routed`, where
// the latest Pull begins and which Cell it ran at.
//   node --test tests/compute-board-cell-line.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { cellLine, computeBoard } from "../plugin/scripts/compute-board.mjs";
import { formatRouting } from "./support/routing-line.mjs";
import { identityRoles } from "./support/label-map-seed.mjs";

// A part list as one string: each part after its separator, a hole in _…_.
const says = (parts) => parts.map((p) => `${p.sep}${p.dim ? `_${p.text}_` : p.text}`).join("");
const lines = (l) => l.lines.map(says);

// A Routing line an earlier version's Router printed, as a `## Routed` entry holds it.
const routing = (o = {}) => formatRouting({
  policy: "slow-high", cell: "slow-high", draw: null, by: null, stratum: "*", brief: 9658, criteria: 8, parent: null,
  sized: null, tripped: [], unrunnable: [], reason: "ok", ...o,
});
// An implementer's member record, as gather() keeps it.
const rec = (cell, { model = "claude-haiku-5-5", thinking = cell.split("-")[1], last = model, definition = `fleet-implementer-${cell}` } = {}) => ({
  model: last, resolvedModelIdentity: `anthropic/${model}`, thinking, subagent_type: definition,
});
const members = (o) => new Map(Object.entries(o));

// -- the line --------------------------------------------------------------------

test("cellLine: a row's Cell, then the model and level its Pull's first implementer ran at", () => {
  const l = cellLine({
    row: "#3747 impl-3747 · cell=smol-high", issue: 3747,
    members: members({ "impl-3747": rec("smol-high") }),
  });
  assert.deepEqual(lines(l), ["smol-high", "claude-haiku-5-5 · high"]);
  assert.equal(l.cell, "smol-high");
  assert.equal(l.mark, null);
});

test("cellLine: a Pull with no Routing entry reads no hole where the Routing was", () => {
  const l = cellLine({ row: "#12 impl-12 · tier=task-high", issue: 12, members: members({ "impl-12": rec("task-high") }) });
  assert.deepEqual(lines(l), ["task-high", "claude-haiku-5-5 · high"]);
  assert.ok(l.lines.flat().every((p) => !p.dim), "every word is on record");
});

test("cellLine: a row with neither tier= nor cell= runs the bare row's Cell, slow-high", () => {
  assert.equal(cellLine({ row: "#9 impl-9", issue: 9 }).cell, "slow-high");
});

test("cellLine: a last turn on another model adds fell back to it", () => {
  const l = cellLine({ row: "#9 impl-9", issue: 9, members: members({ "impl-9": rec("slow-high", { model: "claude-opus-5", last: "claude-sonnet-5" }) }) });
  assert.equal(lines(l)[1], "claude-opus-5 · high · fell back to claude-sonnet-5");
});

test("cellLine: no transcript reads the model not on record", () => {
  const l = cellLine({ row: "#9 impl-9", issue: 9 });
  assert.deepEqual(lines(l), ["slow-high", "_not on record_"]);
  assert.equal(l.mark, null, "nothing says it ran off its Cell");
  const noLevel = cellLine({ row: "#9 impl-9", issue: 9, members: members({ "impl-9": rec("slow-high", { thinking: "-" }) }) });
  assert.equal(lines(noLevel)[1], "claude-haiku-5-5 · _not on record_");
});

test("cellLine: a tier= that names no Cell is still the row's Cell as written", () => {
  const l = cellLine({ row: "#12 impl-12 · tier=bogus", issue: 12 });
  assert.equal(lines(l)[0], "bogus");
});

test("cellLine: a row naming none of its own ticket's impl tokens takes the others in attempt order, by number then retry", () => {
  const l = cellLine({
    row: "#20 impl-31-b impl-30 impl-31 · tier=slow-high", issue: 20,
    members: members({
      "impl-30": rec("slow-high", { model: "claude-opus-5" }),
      "impl-31": rec("slow-high", { model: "claude-sonnet-5" }),
      "impl-31-b": rec("slow-high", { model: "claude-haiku-5-5" }),
    }),
  });
  assert.equal(lines(l)[1], "claude-haiku-5-5 · high", "the latest attempt, impl-31-b, is the Pull");
});

test("cellLine: a row with no impl token has no Cell line", () => {
  assert.equal(cellLine({ row: "#3901 PR#3901 · inherited (closes #3859)", issue: 3901 }), null);
});

// -- the mark ----------------------------------------------------------------------

// #3777: the Pull's Cell is task-high, its first implementer dispatched as slow-high and
// stopped by the tier check, impl-3777-b ran as task-high.
const shape3777 = (routed) => cellLine({
  row: "#3777 impl-3777=tier-mismatch impl-3777-b=PR#3790 · tier=task-high",
  issue: 3777,
  routed: routed ? [`impl-3777 ${routing({ cell: "task-high" })}`] : [],
  agents: { "impl-3777": "fleet-implementer-slow-high", "impl-3777-b": "fleet-implementer-task-high" },
  members: members({ "impl-3777": rec("slow-high", { model: "claude-opus-5" }), "impl-3777-b": rec("task-high", { model: "claude-sonnet-5" }) }),
});

test("cellLine: with a Routing entry, the first implementer off the Cell is marked and the one that ran at the Cell is shown", () => {
  const l = shape3777(true);
  assert.deepEqual(l.mark, { text: "⚑ first ran as fleet-implementer-slow-high", severity: "amber" });
  assert.deepEqual(lines(l), ["task-high", "claude-sonnet-5 · high"], "impl-3777-b ran at the Pull's own Cell: no rescue");
});

test("cellLine: with no Routing entry the Pull is the row's latest impl token, so an earlier implementer is never marked", () => {
  // tier= is rewritten to each later implementer's Cell, so on a row with no
  // `## Routed` entry an earlier implementer off it reads the same as a rescue.
  const l = shape3777(false);
  assert.equal(l.mark, null);
  assert.deepEqual(lines(l), ["task-high", "claude-sonnet-5 · high"]);
});

test("cellLine: a first implementer at another level, with a later Admissible row, is marked at its level", () => {
  const l = cellLine({
    row: "#5 impl-5=killed impl-5-b", issue: 5, routed: [`impl-5 ${routing({ cell: "task-high", policy: "task-high" })}`],
    members: members({ "impl-5": rec("task-high", { thinking: "medium" }), "impl-5-b": rec("task-high") }),
  });
  assert.deepEqual(l.mark, { text: "⚑ first ran at medium, not high", severity: "amber" });
});

test("cellLine: no Admissible row marks the Pull red: it counts in no Cell's figures", () => {
  const offDef = cellLine({
    row: "#3885 impl-3885 · tier=task-high", issue: 3885,
    agents: { "impl-3885": "fleet-implementer-slow-high" }, members: members({ "impl-3885": rec("slow-high") }),
  });
  assert.deepEqual(offDef.mark, { text: "⚑ ran as fleet-implementer-slow-high: no Admissible row, so it counts in no Cell's figures", severity: "red" });

  const noModel = cellLine({
    row: "#6 impl-6", issue: 6,
    members: members({ "impl-6": { ...rec("slow-high"), resolvedModelIdentity: null } }),
  });
  assert.deepEqual(noModel.mark, { text: "⚑ no model on record: no Admissible row, so it counts in no Cell's figures", severity: "red" });

  const offLevel = cellLine({ row: "#7 impl-7", issue: 7, members: members({ "impl-7": rec("slow-high", { thinking: "low" }) }) });
  assert.deepEqual(offLevel.mark, { text: "⚑ ran at low, not high: no Admissible row, so it counts in no Cell's figures", severity: "red" });
});

test("cellLine: with no transcript to read, whether it counts is not checked", () => {
  const l = cellLine({
    row: "#3885 impl-3885 · tier=task-high", issue: 3885,
    agents: { "impl-3885": "fleet-implementer-slow-high" },
  });
  assert.deepEqual(l.mark, { text: "⚑ ran as fleet-implementer-slow-high: not checked", severity: "amber" });
});

test("cellLine: ran as reads agent=, else tier-ok=, else the transcript", () => {
  const base = { row: "#8 impl-8 · tier=task-high · tier-ok=impl-8:fleet-implementer-smol-high", issue: 8 };
  assert.equal(cellLine({ ...base, agents: { "impl-8": "fleet-implementer-slow-high" } }).mark.text, "⚑ ran as fleet-implementer-slow-high: not checked");
  assert.equal(cellLine(base).mark.text, "⚑ ran as fleet-implementer-smol-high: not checked");
  assert.equal(cellLine({ ...base, row: "#8 impl-8 · tier=task-high", members: members({ "impl-8": rec("slow-medium") }) }).mark.text,
    "⚑ ran as fleet-implementer-slow-medium: no Admissible row, so it counts in no Cell's figures");
});

// -- rescue, and which Pull ------------------------------------------------------

test("cellLine: a later implementer at another Cell is a rescue: its Cell and its own model, and no mark", () => {
  const l = cellLine({
    row: "#4 impl-4=killed impl-4-b=PR#40 · tier=slow-high", issue: 4,
    routed: [`impl-4 ${routing({ cell: "smol-high", draw: { k: 2, K: 3 }, by: "burn-in" })}`],
    agents: { "impl-4": "fleet-implementer-smol-high", "impl-4-b": "fleet-implementer-slow-high" },
    members: members({ "impl-4": rec("smol-high"), "impl-4-b": rec("slow-high", { model: "claude-opus-5" }) }),
  });
  assert.equal(lines(l)[0], "smol-high · rescue at slow-high claude-opus-5 · high");
  assert.equal(lines(l)[1], "claude-haiku-5-5 · high", "the model is the Pull's first implementer's");
  assert.equal(l.mark, null);

  const unread = cellLine({
    row: "#4 impl-4=killed impl-4-b · tier=slow-high", issue: 4, routed: [`impl-4 ${routing({ cell: "smol-high" })}`],
    agents: { "impl-4": "fleet-implementer-smol-high", "impl-4-b": "fleet-implementer-slow-high" }, members: members({ "impl-4": rec("smol-high") }),
  });
  assert.match(lines(unread)[0], / · rescue at slow-high _not on record_$/);
});

test("cellLine: the latest Pull is the last implementer with a Routing; one with none is under it", () => {
  const l = cellLine({
    row: "#3 impl-3=released impl-3-b=killed impl-3-c", issue: 3,
    routed: [`impl-3 ${routing({ cell: "slow-high" })}`, `impl-3-b ${routing({ cell: "task-high", policy: "task-high", draw: { k: 1, K: 2 }, by: "every-5th" })}`],
    members: members({ "impl-3-b": rec("task-high", { thinking: "medium" }), "impl-3-c": rec("task-high") }),
  });
  assert.equal(lines(l)[0], "task-high");
  assert.deepEqual(l.mark, { text: "⚑ first ran at medium, not high", severity: "amber" }, "judged: impl-3-b, the Pull's first, not impl-3");
});

test("cellLine: an entry that is no Routing starts no Pull's Cell, and its row's Cell stands", () => {
  const l = cellLine({ row: "#3 impl-3 · tier=task-high", issue: 3, routed: ["impl-3 recorded-as-nothing"] });
  assert.equal(l.cell, "task-high");
});

// -- on the board -------------------------------------------------------------------

// A ledger the Pull step wrote: `cell=` where the Baseline Cell is not the bare row's, `tier-ok=` and a `## Dispatched`
// agent=, and no `## Routed` entry.
const liveInputs = () => ({
  ledger: {
    rows: [
      "#3862 impl-3862 · tier-ok=impl-3862:fleet-implementer-slow-high",
      "#3865 impl-3865=PR#3949 · cell=task-high · tier-ok=impl-3865:fleet-implementer-task-high · review=member:review-pr-3949",
      "#3898 impl-3898 · cell=task-high · tier-ok=impl-3898:fleet-implementer-task-high",
      "#3901 PR#3901 · inherited (closes #3859) · review=member:review-pr-3901",
      "#3907 excluded · behind-pr:#3949",
    ],
    dispatched: ["impl-3865=PR#3949", "impl-3862", "impl-3898"],
    agents: { "impl-3865": "fleet-implementer-task-high", "impl-3862": "fleet-implementer-slow-high", "impl-3898": "fleet-implementer-task-high" },
    routed: [],
    filed: [], ruled: [],
  },
  issues: [{ number: 4000, title: "a pooled ticket", labels: ["ready-for-agent"] }],
  prs: [{ number: 3949, state: "OPEN", labels: [], title: "t" }, { number: 3901, state: "OPEN", labels: [], title: "t" }],
  ci: {},
  prev: null,
  roles: identityRoles(),
  now: 1000,
  implementers: [
    { member: "impl-3862", ...rec("slow-high", { model: "claude-opus-5" }) },
    { member: "impl-3865", ...rec("task-high", { model: "claude-sonnet-5" }) },
    { member: "impl-3898", ...rec("task-high", { model: "claude-sonnet-5" }) },
  ],
});

test("computeBoard: a Pull's card shows its Cell and its model and level, with no hole for the Routing it has none of", () => {
  const b = computeBoard(liveInputs());
  const line = (n) => b.tickets.find((t) => t.issue === n).cellLine;
  assert.deepEqual(lines(line(3862)), ["slow-high", "claude-opus-5 · high"]);
  assert.deepEqual(lines(line(3865)), ["task-high", "claude-sonnet-5 · high"]);
  assert.deepEqual(lines(line(3898)), ["task-high", "claude-sonnet-5 · high"]);
});

test("computeBoard: POOL cards and PR-only rows carry no Cell line", () => {
  const b = computeBoard(liveInputs());
  const t = (n) => b.tickets.find((x) => x.issue === n);
  assert.equal(t(3901).column, "REVIEW");
  assert.equal(t(3901).cellLine, null, "a PR-only row");
  assert.equal(t(3907).column, "POOL");
  assert.equal(t(3907).cellLine, null, "an Exclusion");
  assert.equal(t(4000).column, "POOL");
  assert.equal(t(4000).cellLine, null, "an unrowed ready issue");
});

test("computeBoard: the =tier-mismatch attention flag is unchanged by the mark", () => {
  const inputs = liveInputs();
  inputs.ledger.rows = ["#3777 impl-3777=tier-mismatch · tier=task-high"];
  inputs.ledger.agents = { "impl-3777": "fleet-implementer-slow-high" };
  const t = computeBoard(inputs).tickets.find((x) => x.issue === 3777);
  assert.deepEqual(t.flags, ["tier-mismatch"]);
  assert.equal(t.cellLine.mark.text, "⚑ ran as fleet-implementer-slow-high: not checked");
});

test("computeBoard: the board carries no Cell evidence and none of the Router's reads", () => {
  const b = computeBoard(liveInputs());
  for (const key of ["cellEvidence", "modelRoles", "catalog", "mainMetrics"]) assert.equal(Object.hasOwn(b, key), false, key);
});
