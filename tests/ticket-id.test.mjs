// The ticket id grammar: ticket-id.mjs and ticket-id.sh state one grammar, and
// the readers of member names, row keys and claim names hold a local id apart
// from a GitHub number of the same digits.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { isLocalTicket, isTicketId } from "../plugin/scripts/ticket-id.mjs";
import { parseMember, rowNums } from "../plugin/scripts/ledger-grammar.mjs";
import { CLAIM_BRANCH, CLAIM_WORKTREE } from "../plugin/scripts/stranded.mjs";
import { canonicalMemberName } from "../plugin/scripts/compute-spend.mjs";
import { parseMemberName } from "../plugin/scripts/member-record.mjs";

const SH = fileURLToPath(new URL("../plugin/scripts/ticket-id.sh", import.meta.url));
const shellReads = (word) => spawnSync("sh", ["-c", '. "$1"; is_issue_number "$2" || is_local_ticket "$2"', "sh", SH, word]).status === 0;

test("the id grammar accepts 7 and L7 and refuses look-alikes, the same in node and in shell", () => {
  for (const [word, ok] of [["7", true], ["L7", true], ["120", true], ["07", false], ["L07", false], ["L0", false], ["0", false], ["L", false], ["l7", false], ["7L", false], ["", false], ["L7 ", false]]) {
    assert.equal(isTicketId(word), ok, `node: '${word}'`);
    assert.equal(shellReads(word), ok, `shell: '${word}'`);
  }
});

test("a local ticket reads back as L7 from its members, row key and claim names, never as 7", () => {
  for (const name of ["impl-L7", "impl-L7-b"]) {
    assert.equal(parseMember(name)?.number, "L7", name);
    assert.equal(parseMemberName(name).ticket, "L7", name);
  }
  assert.equal(canonicalMemberName("ImplL7"), "impl-L7");
  assert.equal(canonicalMemberName("impl-l7"), "impl-l7");
  assert.deepEqual(rowNums("#L7 impl-L7"), { keyNum: "L7", pr: null });
  assert.equal(CLAIM_BRANCH.exec("implementer/L7")?.[1], "L7");
  assert.equal(CLAIM_WORKTREE.exec("L7")?.[1], "L7");
  assert.equal(isLocalTicket(7), false);
});

test("a PR-bound member takes no local id, and a look-alike claim name is no claim", () => {
  assert.equal(parseMember("fix-pr-L7"), null);
  assert.equal(parseMember("finisher-pr-L7"), null);
  assert.equal(parseMember("impl-7").number, 7);
  for (const name of ["07", "l7", "7-impl-8", "7-b", "L7-impl-7"]) assert.equal(CLAIM_WORKTREE.test(name), false, name);
});
