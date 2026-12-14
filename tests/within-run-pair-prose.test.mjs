import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { Pin } from "./support/prose-pin.mjs";

// #864's finding is that tier is entangled with calendar date and therefore
// with prompt evolution — 8 of 9 sonnet rows in one week, 23 of 24 opus rows in
// the next. Dispatching every 5th Pull at an exploration cell (ADR 0013 §6 and
// its 2026-09-28 Amendment, which replaced the alternate tier with the cell
// draw) makes the cell orthogonal to date BY CONSTRUCTION, which is the only
// thing that lets the accumulated rows ever answer the question they are
// collected for.
//
// This is the one part of the change that costs something on every run, so it
// is also the part a compression pass is likeliest to quietly drop. These pins
// are what notices.
const REPO = join(import.meta.dirname, "..", "plugin");
const RUN_TEAM = Pin.file(join(REPO, "skills", "run-team", "SKILL.md"));
// Phase 1's step paragraphs moved into references/pull.md.
const PULL_MD = Pin.file(join(REPO, "skills", "run-team", "references", "pull.md"));

// The controller's per-member dispatch rules: the `### Dispatching the Pull's
// member` subsection alone, so the absence pins below read the dispatch rules
// and nothing else of the Pull.
const dispatch = () => RUN_TEAM.section("### Dispatching the Pull's member", "run-team dispatch section").text;

// The exploration rule's text lives in references/pull.md; the dispatch
// section says the rule is retired, beside the pointer.
const exploration = () => PULL_MD.section("## Every 5th Pull goes at an exploration cell", "run-team references/pull.md exploration cell").text;

test("the dispatch section gives the every-5th-Pull rule as retired, beside its pointer to references/pull.md", () => {
  const slice = dispatch();
  assert.match(slice, Pin.phrase("**The exploration rule is retired.** No Pull draws an exploration cell; references/pull.md says"));
  assert.doesNotMatch(slice, /Every 5th Pull by ledger count goes at an exploration cell/, "the dispatch section states the retired exploration rule as live again");
});

test("the exploration section dispatches an exploration cell's implementer on every 5th Pull", () => {
  const slice = exploration();
  assert.match(slice, /fleet-implementer-<cell>/, "the exploration section no longer dispatches an exploration cell at all");
  // The RATE, not just the existence. "Dispatch some at an exploration cell"
  // reproduces the block design the pairing exists to replace.
  //
  // Bound to `exploration cell` inside one sentence: an unbound rate pin once
  // stayed GREEN through exactly that mutation, because the "**Why one … and
  // not a week…**" rationale below satisfied it on its own. The rate has to be
  // pinned where the rate is ORDERED, not wherever the words co-occur. Order is
  // not assumed — the mirrored phrasing binds the same rate.
  assert.match(
    slice,
    /every 5th Pull[^.]{0,60}exploration cell|exploration cell[^.]{0,60}every 5th Pull/i,
    "the exploration section no longer orders the rate — every 5th Pull is what makes the pair within-run",
  );
});

// The RATE pin above catches "every 5th Pull" going missing or reworded to a
// different fraction, but not the MECHANISM that fraction is measured
// against. Confirmed live: a contradicting cadence ("row 2, 4, 6 …") stays
// green through every existing run-team prose test, because nothing reads
// the concrete row-count claim — only the "every 5th Pull" phrase two
// sentences above it.
test("the exploration section counts the exploration cell by ledger row 5, 10, 15 …, not by any other cadence", () => {
  const slice = exploration();
  assert.match(
    slice,
    /the Pull that creates row 5, 10, 15 …/,
    "the exploration section no longer names row 5, 10, 15 … as the concrete exploration-cell cadence",
  );
});

test("the exploration section does not tell the exploration member it is a control", () => {
  // A member that knows it is being measured is not measuring the same thing.
  assert.match(
    exploration(),
    /do not tell the member it is a control/i,
    "the exploration section no longer withholds the control status from the member",
  );
});

test("the dispatch section does NOT ask the controller to label the control", () => {
  // A hand-set control column would not survive the metrics file's
  // regeneration, and one derived against today's declared tiers would
  // mislabel every historical row. The pairing is a QUERY over
  // member-outcomes.tsv: a session+role carrying more than one distinct model.
  const slice = dispatch();
  assert.doesNotMatch(
    slice,
    /control=yes|mark .{0,20}control/i,
    "the dispatch section asks for a hand-set control label — it cannot survive a regeneration",
  );
});

test("the within-run rationale says why the pairing is within-run and not week-by-week", () => {
  // Without the reason, the every-5th-Pull rate reads as arbitrary overhead and the next
  // cost-trimming pass converts it back into a block design — which is the
  // state #864 documents.
  assert.match(
  PULL_MD.section("## Why the exploration pairing is within-run", "run-team references/pull.md within-run rationale").text,
  /confounded with calendar date|confounded with the calendar/i,
  "the within-run rationale no longer says what within-run pairing buys — the rate reads as arbitrary cost",
  );
});

// The cells' definitions — named for their routes, bodies byte-identical — are
// pinned in implementer-model-tier.test.mjs, over every
// `fleet-implementer-<cell>` file on disk. The old two-definition pins here
// (#1801's body identity, and the alternate differing from the default in
// ROLE ONLY) went with the pair: the grid varies role, level, or both by
// design (spec 2026-09-28 § 2).

test("the exploration section counts the rate off the ledger's impl- rows, and a replacement does not count again", () => {
  // The pin above binds the WORDS, not a countable rule — the same gap the old
  // one-per-staged-set rate had, measured then: appending either explicit
  // resolution of its wording left every assertion GREEN while the two readings
  // differed by an order of magnitude in how much of the fleet ran off the
  // default.
  //
  // Under Pull the count is the ledger's (ADR 0013 §6), and what disambiguates
  // it is what a row IS: one `impl-` row per pulled ticket, so a replacement
  // member inherits its row's tier instead of drawing a Pull number of its
  // own. Without that clause a killed-and-replaced member shifts every later
  // exploration assignment by one, silently.
  const slice = exploration();
  assert.match(
    slice,
    /Count\s+the\s+`impl-`\s+rows\s+in\s+`\.fleet\/ledger\.md`\s+at\s+Pull\s+time/,
    "the exploration section no longer says what the every-5th count is counted over — the rate is ambiguous again",
  );
  assert.match(
    slice,
    /records\s+`tier=<cell>`\s+in\s+the\s+row,\s+and\s+a\s+replacement\s+inherits\s+the\s+row's\s+tier/,
    "the exploration section no longer records the cell on the row, or no longer says a replacement inherits it rather than counting as a Pull",
  );
  // The cell is the router's draw, never one this prose names: a cell
  // written here is a second copy of the routing, free to disagree with the
  // table the router reads.
  assert.match(slice, /the\s+router\s+drew\s+its\s+cell/, "the exploration section no longer says the router drew the exploration cell");
  assert.doesNotMatch(`${dispatch()}\n${slice}`, /Until\s+the\s+router\s+draws/, "the dispatch or exploration section names a stand-in exploration cell again");
  assert.match(
    slice,
    /While\s+the\s+table's\s+`burn_in`\s+is\s+true\s+every\s+Pull\s+draws,\s+over\s+the\s+starting\s+cells\s+\(the\s+three\s+models\s+at\s+`high`\)\s+the\s+guard\s+has\s+not\s+tripped,\s+the\s+policy\s+cell\s+included/,
    "the exploration section no longer says burn-in draws on every Pull, over the starting cells the guard has not tripped",
  );
  assert.match(
    slice,
    /a\s+cell\s+the\s+table\s+lists\s+beyond\s+them\s+is\s+never\s+drawn/,
    "the exploration section no longer says burn-in never draws a cell the table lists beyond the starting ones",
  );
  // The roll: a Pull that lands on a chain head passes the exploration cell to
  // the next Pull rather than skipping it, which is the rule ADR 0013 §6 states
  // and the difficulty caveat below depends on.
  assert.match(
    slice,
    /assignment\s+rolls\s+to\s+the\s+next\s+Pull\s+when\s+another\s+open\s+ticket\s+sequences\s+after\s+it/,
    "the exploration section no longer rolls the exploration cell past chain heads",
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

// The difficulty caveat lives in pull.md's rate rationale, past the dispatch
// section, so it needs its own anchor pair.
const counterEvidence = () =>
  PULL_MD.between("within-run pairing above**", "`minted_false_claim` **discriminates", "run-team references/pull.md counter-evidence").text;

test("the orthogonality claim is scoped — date only, not difficulty", () => {
  // The claim itself is literally true and narrowly scoped, so this is not a
  // false-claim pin. It is the caveat that goes missing: the alternate member
  // rolls past every chain head, while the top tier absorbs all of those. That
  // makes tier SYSTEMATICALLY correlated with ticket
  // kind, in a known direction — a different hazard from the "difficulty adds
  // noise" the covariates are elsewhere sold as handling, and the one a reader
  // who trusts "by construction" will skip.
  const slice = counterEvidence();
  assert.match(
    slice,
    /rolling\s+past\s+every\s+ticket\s+another\s+open\s+one\s+sequences\s+after[\s\S]{0,120}the\s+top\s+tier\s+absorbs\s+all\s+of\s+those/,
    "the counter-evidence section no longer says which tickets the alternate tier skips and the top tier absorbs",
  );
  assert.match(
    slice,
    /difficulty/i,
    "the orthogonality claim no longer names difficulty as the confound it does NOT remove",
  );
  assert.match(
    slice,
    /`sizing`\/`profile`\/`loc`\/`files`|condition a pair comparison/i,
    "the caveat no longer routes the reader to the covariates before reading a pair",
  );
});
