// pull-attribution.mjs: the member-row reads the cost report and the Board share.
import { test } from "node:test";
import assert from "node:assert/strict";
import { EXCLUDED_MEMBER, admissibleRow, lastSegment } from "../plugin/scripts/pull-attribution.mjs";

test("admissibleRow: the cell's own definition at its level with a dispatch model on record, and nothing short of all three", () => {
  const row = { subagentType: "fleet-implementer-task-high", effort: "high", model: "m", dispatchModel: "m" };
  assert.equal(admissibleRow(row, "task-high"), true);
  assert.equal(admissibleRow({ ...row, effort: "medium" }, "task-high"), false);
  assert.equal(admissibleRow({ ...row, dispatchModel: "" }, "task-high"), false, "a blank dispatch model is unknown");
  assert.equal(admissibleRow({ ...row, model: "" }, "task-high"), true, "the last turn's model is not what admits a row");
  assert.equal(admissibleRow({ ...row, model: "ollama" }, "task-high"), true, "nor is a fallback's");
  assert.equal(admissibleRow({ ...row, subagentType: "fleet-implementer" }, "task-high"), false);
  assert.equal(admissibleRow(row, "smol-high"), false);
});

test("lastSegment names a nested member by its last id segment after either separator", () => {
  assert.equal(lastSegment("impl-1"), "impl-1");
  assert.equal(lastSegment("impl-1/impl-1.review-pr-9"), "review-pr-9");
  assert.equal(lastSegment("a.b.c"), "c");
});

test("EXCLUDED_MEMBER matches the merge bot, memory and the advisor, and no implementer", () => {
  for (const name of ["merge-bot", "mergebot-2", "memory", "__advisor"]) assert.equal(EXCLUDED_MEMBER.test(name), true, name);
  for (const name of ["Merge-Bot", "MERGEBOT-3", "Memory", "__ADVISOR"]) assert.equal(EXCLUDED_MEMBER.test(name), true, `${name}: a member name in any case`);
  for (const name of ["impl-1", "memory-keeper", "review-pr-4"]) assert.equal(EXCLUDED_MEMBER.test(name), false, name);
});
