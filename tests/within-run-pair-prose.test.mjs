import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { Pin } from "./support/prose-pin.mjs";

// The exploration draw is retired: a Pull dispatches the run's Baseline Cell and
// draws nothing, so SKILL.md gives the rule as retired beside a pointer, and
// references/pull.md keeps only how an earlier run's `tier=` and `cell=` rows read.
const REPO = join(import.meta.dirname, "..", "plugin");
const RUN_TEAM = Pin.file(join(REPO, "skills", "run-team", "SKILL.md"));
// Phase 1's step paragraphs moved into references/pull.md.
const PULL_MD = Pin.file(join(REPO, "skills", "run-team", "references", "pull.md"));

// The controller's per-member dispatch rules: the `### Dispatching the Pull's
// member` subsection alone, so the absence pins below read the dispatch rules
// and nothing else of the Pull.
const dispatch = () => RUN_TEAM.section("### Dispatching the Pull's member", "run-team dispatch section").text;

const rowReading = () => PULL_MD.section("## How a row's `tier=` and `cell=` read", "run-team references/pull.md row-cell reading").text;

test("the dispatch section gives the every-5th-Pull rule as retired, beside its pointer to references/pull.md", () => {
  const slice = dispatch();
  assert.match(slice, Pin.phrase("**The exploration rule is retired.** No Pull draws an exploration cell; references/pull.md says"));
  assert.doesNotMatch(slice, /Every 5th Pull by ledger count goes at an exploration cell/, "the dispatch section states the retired exploration rule as live again");
});

test("the row-reading section says a Pull draws nothing, and how a row's cell is read", () => {
  const slice = rowReading();
  assert.match(slice, /dispatches\s+the\s+run's\s+Baseline\s+Cell\s+\(step\s+7\)\s+and\s+draws\s+nothing/, "the section no longer says a Pull draws nothing");
  assert.match(slice, /`tier=<cell>`,\s+the\s+cell\s+an\s+exploration\s+draw\s+picked/, "the section no longer says what an earlier run's `tier=` is");
  assert.match(slice, /A\s+`tier=`\s+on\s+the\s+row\s+decides\s+over\s+a\s+`cell=`/, "the section no longer says `tier=` decides over `cell=`");
  assert.match(slice, /A\s+row\s+with\s+neither\s+runs\s+`slow-high`/, "the section no longer says what a row with neither runs");
  assert.match(slice, /A\s+replacement\s+inherits\s+the\s+row's\s+cell/, "the section no longer says a replacement inherits the row's cell");
  assert.match(slice, /refuse\s+a\s+write\s+that\s+changes\s+it\s+until\s+that\s+implementer\s+has\s+settled/, "the section no longer says the Pull's cell binds its implementer until it settles");
  assert.match(slice, /`ledger\.mjs\s+token\s+<N>\s+tier=<cell>`/, "the section no longer names how a replacement's cell is set");
  assert.doesNotMatch(slice, /burn_in|sha256|router\s+drew|Exploration\s+Pull/i, "the section describes the retired draw as live again");
});

test("the dispatch section does NOT ask the controller to label the control", () => {
  // A hand-set control column would not survive the metrics file's
  // regeneration, and one derived against today's declared tiers would
  // mislabel every historical row.
  const slice = dispatch();
  assert.doesNotMatch(
    slice,
    /control=yes|mark .{0,20}control/i,
    "the dispatch section asks for a hand-set control label — it cannot survive a regeneration",
  );
});

// The Pull's own write: the run's Baseline Cell decides the row, and `cell=` is on it exactly when that Cell is not
// the one a bare row runs. No Routing is filed.
const pullStep7 = () => PULL_MD.between("7. **Row, then dispatch**", "**The Pull table**", "run-team references/pull.md Pull step 7").text;

test("Pull step 7 writes the receipt's Baseline Cell as cell= unless it is the bare row's Cell, and files no Routing", () => {
  const slice = pullStep7();
  assert.match(slice, /ledger\.mjs\s+row\s+<N>\s+"<member>\[\s+·\s+cell=<CELL>\]"/, "step 7 no longer writes cell= on the row");
  assert.match(slice, /`<member>`\s+the\s+name\s+the\s+Pull\s+printed/, "step 7 no longer says which name the row carries");
  assert.match(slice, /phase-0\s+receipt\s+records\s+it\s+\(`baselineCell`;/, "step 7 no longer takes the Cell from the receipt");
  assert.match(slice, /written\s+only\s+when\s+it\s+is\s+not\s+`slow-high`/, "step 7 no longer leaves the bare row's Cell off the row");
  assert.match(slice, /writes\s+no\s+`## Routed`\s+entry,\s+and\s+`ledger\.mjs\s+row`\s+takes\s+no\s+`--routing`/, "step 7 no longer says the Pull files no Routing");
  assert.doesNotMatch(slice, /ticket-router|--impl-row|--chain-head|release-ticket/, "step 7 names the retired router step again");
  // The Pull's one read is the file the brief is judged from.
  const step3 = PULL_MD.between("3. **Read the ticket in full, once**", "Record the ticket's real", "run-team references/pull.md Pull step 3").text;
  assert.match(step3, /--json\s+title,body,comments,labels,createdAt`\s+written\s+to\s+`<scratch>\/impl-<N>\/issue\.json`/, "step 3 no longer writes the Pull's one read");
});
