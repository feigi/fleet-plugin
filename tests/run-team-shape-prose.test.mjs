// run-team's SKILL.md is a wake-to-command table: its sections run in the order
// the controller needs them, each opens with its exit condition, and what the
// controller reads only when a member needs the why lives under references/.
// These pins hold what only the runbook carries about that shape:
//
//   - the section order, by heading text, and the shape of the section list
//     the ticket names: invariants, phase 0, the wake table, the tick's rows,
//     the Pull, dispatch, the finisher gate, the judgement rules, then the
//     failure table, red flags and the report;
//   - every `## ` section's first paragraph states what the controller does and
//     when it is done with the section, and no section's table is followed by
//     prose;
//   - the invariants are at most ten lines, one line each, and the tick's rows
//     are one line each, each row name the tick prints present once;
//   - nothing the rewrite took out was lost: the fixture
//     tests/fixtures/run-team-moved-text/skill-before-shape-rewrite.md is the
//     whole SKILL.md as it read before the rewrite, owned by this test, and
//     every sentence of it is found in SKILL.md or across references/ as often
//     as it was said, but for the sentences CHANGED and DELETED below, each
//     named with what stands in its place, a CHANGED sentence's old half said
//     nowhere now and a DELETED one said fewer times than the fixture said it,
//     by at least the times it is listed;
//   - the three blocks the rewrite moved whole — Shell traps, the invariants'
//     full statements, the tick rows' full text — are found across references/
//     as often as they were said, and not at all in SKILL.md.
//
// THE CEILING shared with every prose pin here: this proves text is PRESENT,
// not that no sentence beside it negates it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { Pin } from "./support/prose-pin.mjs";

const RUN_TEAM_DIR = join(import.meta.dirname, "..", "plugin", "skills", "run-team");
const REFERENCES = join(RUN_TEAM_DIR, "references");
const FIXTURE = join(import.meta.dirname, "fixtures", "run-team-moved-text", "skill-before-shape-rewrite.md");
const SKILL = readFileSync(join(RUN_TEAM_DIR, "SKILL.md"), "utf8");

const flat = (text) => text.replace(/\s+/g, " ").trim();
const occurrences = (haystack, needle) => {
  let n = 0;
  for (let at = haystack.indexOf(needle); at !== -1; at = haystack.indexOf(needle, at + 1)) n += 1;
  return n;
};

// --- the blocks of a document -------------------------------------------------

const FENCE = /^\s*(?:```|~~~)/;
// The document's units, each whitespace-flattened: a paragraph, a top-level
// list item with whatever hangs off it, one table row, a fenced block. A
// heading carries no sentence. A unit that ends without a full stop (a table
// row, a code span, a colon before a block) would otherwise run into the next
// unit's first sentence, so units are what sentences are cut from.
export const units = (text) => {
  const out = [];
  let cur = [];
  let fence = false;
  const push = () => {
    if (cur.length > 0) out.push(flat(cur.join("\n")));
    cur = [];
  };
  for (const line of text.split("\n")) {
    if (fence) {
      cur.push(line);
      if (FENCE.test(line)) {
        push();
        fence = false;
      }
      continue;
    }
    if (FENCE.test(line)) {
      push();
      cur.push(line);
      fence = true;
      continue;
    }
    if (line.trim() === "" || /^#{1,6}\s/.test(line)) {
      push();
      continue;
    }
    if (/^(?:[-*]|\d+\.)\s/.test(line) || /^\s*\|/.test(line)) push();
    cur.push(line);
  }
  push();
  return out;
};

// A moved list item's marker and a numbered step's ordinal claim nothing.
const sentencesOf = (text) =>
  units(text)
    .flatMap((u) => Pin.sentences(u))
    .map((s) => s.replace(/^(?:\d+\.|-)\s+/, ""))
    .filter((s) => s !== "" && !/^\d+\.$/.test(s));

const counted = (sentences) => {
  const m = new Map();
  for (const s of sentences) m.set(s, (m.get(s) ?? 0) + 1);
  return m;
};

// Every reference file, whitespace-flattened, joined by a character no sentence
// holds, so a sentence cannot be matched across two files.
const referenceCorpus = () =>
  readdirSync(REFERENCES)
    .filter((f) => f.endsWith(".md"))
    .sort()
    .map((f) => flat(readFileSync(join(REFERENCES, f), "utf8")))
    .join("\u0000");

// --- the section order --------------------------------------------------------

// Every `## ` heading, in order, fences skipped.
export const headingsOf = (text) => {
  const out = [];
  let fence = false;
  for (const line of text.split("\n")) {
    if (FENCE.test(line)) fence = !fence;
    else if (!fence && /^## /.test(line)) out.push(line);
  }
  return out;
};

// The ticket's ten, in its order — the sections the controller acts from.
const TICKET_ORDER = [
  "## Invariants",
  "## Phase 0 — shortlist",
  "## The wake table",
  "## The tick's rows",
  "## Phase 1 — Pull: judge, then claim or relabel",
  "## The finisher gate",
  "## Judgement rules the drivers stop for",
  "## Failure handling",
  "## Red flags",
  "## Report",
];

// The four standing sections the ticket did not name — Rules that fail silently,
// Worktree and claim model, Why the implementer body carries what it does, Fix
// the tooling mid-run — left the file (#3544), so the ticket's ten are the whole
// list.
test("the sections run in the order the ticket names, and no other `## ` section stands between them", () => {
  assert.deepEqual(headingsOf(SKILL), TICKET_ORDER);
});

test("no `## ` heading is a section this file did not have a reason to keep: Shell traps live in references/", () => {
  assert.ok(!headingsOf(SKILL).includes("## Shell traps"));
  assert.match(readFileSync(join(REFERENCES, "shell-traps.md"), "utf8"), /^## Shell traps$/m);
});

// --- the first paragraph is the exit condition --------------------------------

const EXIT_VERBS = ["run", "dispatch", "answer", "act", "hold", "report", "stop"];
// Refuses a listed word that directly follows a determiner (a, an, the, one, this,
// that, each, every, its, their, your) or is followed by 's or ’s (possessive). A
// determiner lookbehind cannot catch every noun use (e.g. "a single run" or "the
// team's run"), and a full part-of-speech parser is deliberately not used. This
// keeps the check honest rather than claiming paraphrase-proofness.
const EXIT_VERB = new RegExp(`(?<!\\b(?:a|an|the|one|this|that|each|every|its|their|your)\\s+)\\b(?:${EXIT_VERBS.join("|")})\\b(?![’']s)`, "i");

// A `## ` section as its top-level blocks: the text between its heading and the
// next `## ` heading, cut into paragraphs, lists, tables, code blocks and
// headings by the blank lines and markers a reader sees.
export const sectionsOf = (text) => {
  const out = [];
  let cur = null;
  let fence = false;
  for (const line of text.split("\n")) {
    if (FENCE.test(line)) fence = !fence;
    if (!fence && /^## /.test(line)) {
      cur = { heading: line, lines: [] };
      out.push(cur);
    } else if (cur !== null) cur.lines.push(line);
  }
  return out.map(({ heading, lines }) => ({ heading, blocks: blocksOf(lines) }));
};

// Each block is {kind, text}: heading, table, fence, list or para.
export const blocksOf = (lines) => {
  const blocks = [];
  let cur = null;
  let fence = false;
  const close = () => {
    if (cur !== null) blocks.push(cur);
    cur = null;
  };
  const open = (kind, line) => {
    close();
    cur = { kind, text: line };
  };
  for (const line of lines) {
    if (fence) {
      cur.text += `\n${line}`;
      if (FENCE.test(line)) {
        close();
        fence = false;
      }
      continue;
    }
    if (FENCE.test(line)) {
      open("fence", line);
      fence = true;
    } else if (line.trim() === "") close();
    else if (/^#{1,6}\s/.test(line)) {
      open("heading", line);
      close();
    } else if (cur === null) {
      open(/^\|/.test(line) ? "table" : /^(?:[-*]|\d+\.)\s/.test(line) ? "list" : "para", line);
    } else if (cur.kind === "table" && !/^\|/.test(line)) {
      open("para", line);
    } else if (cur.kind === "para" && /^\|/.test(line)) {
      open("table", line);
    } else cur.text += `\n${line}`;
  }
  close();
  return blocks;
};

// The first paragraph of a section: its first block that is not a heading.
export const firstParagraph = ({ blocks }) => blocks.find((b) => b.kind !== "heading");

test("every `## ` section opens with a paragraph that states what the controller does and when it is done", () => {
  const sections = sectionsOf(SKILL);
  assert.ok(sections.length >= 10, `${sections.length} sections read — the splitter is broken`);
  for (const section of sections) {
    const first = firstParagraph(section);
    assert.ok(first !== undefined && first.kind === "para", `${section.heading} does not open with a paragraph`);
    assert.match(first.text, EXIT_VERB, `${section.heading}'s first paragraph names none of ${EXIT_VERBS.join(", ")}: it states no exit condition`);
  }
});

test("a first paragraph naming none of the exit verbs, or no paragraph at all, is refused; one naming any is accepted", () => {
  const sec = (md) => sectionsOf(`## S\n\n${md}\n`)[0];
  for (const verb of EXIT_VERBS) {
    const p = firstParagraph(sec(`Done when you ${verb} it.\n\nMore.`));
    assert.match(p.text, EXIT_VERB, verb);
  }
  // Test determiners that should be rejected
  assert.doesNotMatch(firstParagraph(sec("Something happens inside one run.\n\nMore.")).text, EXIT_VERB, "word after 'one ' should be rejected");
  assert.doesNotMatch(firstParagraph(sec("Through the run's own merge queue.\n\nMore.")).text, EXIT_VERB, "word followed by 's should be rejected");
  assert.doesNotMatch(firstParagraph(sec("A dispatch is started.\n\nMore.")).text, EXIT_VERB, "word after 'A ' should be rejected");
  // Test determiners with different exit verbs
  assert.doesNotMatch(firstParagraph(sec("Inside the dispatch.\n\nMore.")).text, EXIT_VERB, "word after 'the ' should be rejected");
  assert.doesNotMatch(firstParagraph(sec("Inside each answer.\n\nMore.")).text, EXIT_VERB, "word after 'each ' should be rejected");
  assert.doesNotMatch(firstParagraph(sec("Inside an act.\n\nMore.")).text, EXIT_VERB, "word after 'an ' should be rejected");
  assert.doesNotMatch(firstParagraph(sec("Inside this stop.\n\nMore.")).text, EXIT_VERB, "word after 'this ' should be rejected");
  assert.doesNotMatch(firstParagraph(sec("Inside that hold.\n\nMore.")).text, EXIT_VERB, "word after 'that ' should be rejected");
  assert.doesNotMatch(firstParagraph(sec("Inside every report.\n\nMore.")).text, EXIT_VERB, "word after 'every ' should be rejected");
  assert.doesNotMatch(firstParagraph(sec("Inside its run.\n\nMore.")).text, EXIT_VERB, "word after 'its ' should be rejected");
  assert.doesNotMatch(firstParagraph(sec("Inside their dispatch.\n\nMore.")).text, EXIT_VERB, "word after 'their ' should be rejected");
  assert.doesNotMatch(firstParagraph(sec("Inside your answer.\n\nMore.")).text, EXIT_VERB, "word after 'your ' should be rejected");
  assert.doesNotMatch(firstParagraph(sec("The act's details.\n\nMore.")).text, EXIT_VERB, "word followed by 's should be rejected");
  assert.doesNotMatch(firstParagraph(sec("Inside the  run.\n\nMore.")).text, EXIT_VERB, "word after a determiner and more than one space should be rejected");
  assert.doesNotMatch(firstParagraph(sec("Team run’s ledger.\n\nMore.")).text, EXIT_VERB, "word followed by ’s should be rejected");
  // Verify verbs without determiners still match
  assert.match(firstParagraph(sec("Report it to the maintainer.\n\nMore.")).text, EXIT_VERB, "verb without determiner should match");
  assert.match(firstParagraph(sec("You can stop when green.\n\nMore.")).text, EXIT_VERB, "verb after a word merely ending in a determiner's letters should match");
  assert.doesNotMatch(firstParagraph(sec("Report's header is long.\n\nMore.")).text, EXIT_VERB, "word followed by 's with no determiner before it should be rejected");
  assert.doesNotMatch(firstParagraph(sec("Nothing to see here, move along.\n\nStop.")).text, EXIT_VERB);
  assert.equal(firstParagraph(sec("- a list first\n\nStop.")).kind, "list");
  assert.equal(firstParagraph(sec("| a | b |\n|---|---|\n| 1 | 2 |\n\nStop.")).kind, "table");
});

// --- no table is followed by prose --------------------------------------------

// A top-level table is the last thing before a heading or the end of its
// section. A table nested in a list item is part of that item.
export const proseAfterTable = (section) => {
  const hits = [];
  section.blocks.forEach((b, i) => {
    if (b.kind !== "table") return;
    const next = section.blocks[i + 1];
    if (next !== undefined && next.kind !== "heading") hits.push(`${section.heading}: a table is followed by ${next.kind}: ${flat(next.text).slice(0, 60)}`);
  });
  return hits;
};

test("no section has a table followed by prose: every table closes its section or the block under its heading", () => {
  const sections = sectionsOf(SKILL);
  const tables = sections.flatMap((s) => s.blocks.filter((b) => b.kind === "table"));
  assert.ok(tables.length >= 5, `${tables.length} tables read — the splitter is broken`);
  assert.deepEqual(sections.flatMap(proseAfterTable), []);
});

test("a table followed by a paragraph, a list or a second table is refused; one that ends its section or precedes a heading is accepted", () => {
  const sec = (md) => sectionsOf(`## S\n\nFirst.\n\n${md}\n`)[0];
  assert.equal(proseAfterTable(sec("| a |\n|---|\n| 1 |\n\nTrailing prose.")).length, 1);
  assert.equal(proseAfterTable(sec("| a |\n|---|\n| 1 |\n\n- trailing item")).length, 1);
  assert.equal(proseAfterTable(sec("| a |\n|---|\n| 1 |\n\n| b |\n|---|\n| 2 |")).length, 1);
  assert.equal(proseAfterTable(sec("| a |\n|---|\n| 1 |")).length, 0);
  assert.equal(proseAfterTable(sec("| a |\n|---|\n| 1 |\n\n### Next\n\nProse under it.")).length, 0);
  assert.equal(proseAfterTable(sec("A table with no blank line before the prose:\n| a |\n|---|\n| 1 |\nTrailing prose.")).length, 1);
});

// --- the invariants and the rows are one line each ----------------------------

test("the invariants are at most ten lines, one line each", () => {
  const section = sectionsOf(SKILL).find((s) => s.heading === "## Invariants");
  const lines = section.blocks.flatMap((b) => b.text.split("\n")).filter((l) => l.trim() !== "");
  assert.ok(lines.length <= 10, `${lines.length} lines`);
  const items = section.blocks.filter((b) => b.kind === "list").flatMap((b) => b.text.split("\n"));
  assert.ok(items.length >= 6, "the invariants list is gone");
  for (const line of items) assert.match(line, /^- /, `an invariant runs over a line: ${line}`);
});

const ROW_NAMES = [
  "`PULL #<N> …`",
  "`REFRESHED shortlist: <n> entries; <k> lifted`",
  "`SUGGEST /triage, hold idle`",
  "`specs-dropped=#<N> …`",
  "`DISPATCH fix-pr PR#<M> …`",
  "`DISPATCH review PR#<M> …`",
  "`DISPATCH merge-bot`",
  "`DISPATCH finisher PR#<M> …`",
  "`ESCALATE unlabelled PR#<M> …`",
  "`CONFLICT PR#<M> …`",
  "`ESCALATE conflict PR#<M> …`",
  "`ESCALATE fix-failed PR#<M> …`",
  "`ESCALATE pr-closed #<N> PR#<M>`, `… pr-unchecked …`",
  "`HOLD (…)`",
  "`AT CAP`, `IDLE OK`",
  "`IDLE (merging off)`",
  "`MAIN-CHECKOUT-DIRTY …`",
  "`MAIN-CHECKOUT-UNKNOWN …`",
  "`MAIN-CHECKOUT-NO-BASELINE …`",
  "`PHASE0-INCOMPLETE <step>…`",
  "`CHECK-LIVENESS <member> (…)`",
  "`UNRECORDED <stem> (…)`",
  "`NO-TRANSCRIPT <member> (…)`",
  "`SETTLE <member> (report on disk …)`",
];

test("the tick's rows are one line each, each row the tick prints named once, with what it asks and where its full text is", () => {
  const section = sectionsOf(SKILL).find((s) => s.heading === "## The tick's rows");
  const list = section.blocks.filter((b) => b.kind === "list");
  assert.equal(list.length, 1, "the rows are one list");
  const lines = list[0].text.split("\n");
  assert.deepEqual(
    lines.map((l) => ROW_NAMES.find((n) => l.startsWith(`- ${n} — `)) ?? l),
    ROW_NAMES,
    "a row line is missing, repeated, out of order, or runs over a line",
  );
  assert.match(firstParagraph(section).text, Pin.phrase("The full text of each row is in references/tick-rows.md."));
});

// The reference carries each row's full text: its bullets are the fixture's rows.
test("references/tick-rows.md names every row the tick's list names", () => {
  const ref = readFileSync(join(REFERENCES, "tick-rows.md"), "utf8");
  for (const name of ROW_NAMES) {
    const lead = name.replace(/^`([^`]*?)(?: …| \(…\)|…)?`.*$/, "$1").replace(/ <.*$/, "");
    assert.ok(ref.includes(`- \`${lead}`), `references/tick-rows.md has no row for ${name}`);
  }
});

// --- nothing the rewrite took out is lost -------------------------------------

// Sentences the rewrite changed: the pre-rewrite sentence and the sentence that
// stands in SKILL.md (or the reference file named) now. A positional pointer
// whose target moved names where the target is; a sentence a split paragraph
// left dangling is finished; a lead-in whose block moved says so.
//
// The cut that removed `## Phase 3 — event loop` (#3540) keeps its own pairs in
// tests/fixtures/run-team-moved-text/phase-3-dispositions.json, `changed` and
// `deleted` in this file's shape: a pointer retargeted at the section that now
// owns its wake, and each sentence that restated a script, or that a
// references/ file or an agent body already carries, named with what stands
// in its place.
const PHASE_3 = JSON.parse(readFileSync(join(import.meta.dirname, "fixtures", "run-team-moved-text", "phase-3-dispositions.json"), "utf8"));
// The cut that removed `## Phase 2 — dispatch every member` keeps its own pairs in
// tests/fixtures/run-team-moved-text/phase-2-dispositions.json, in the same shape.
const PHASE_2 = JSON.parse(readFileSync(join(import.meta.dirname, "fixtures", "run-team-moved-text", "phase-2-dispositions.json"), "utf8"));
// The cut that removed `## Queue depth`, `## Tier outcomes guard` and `## Guards`
// keeps its own pairs in
// tests/fixtures/run-team-moved-text/queue-tier-guards-dispositions.json, in the same shape.
const QUEUE_TIER_GUARDS = JSON.parse(readFileSync(join(import.meta.dirname, "fixtures", "run-team-moved-text", "queue-tier-guards-dispositions.json"), "utf8"));
// The cut that removed `## Rules that fail silently`, `## Worktree and claim
// model`, `## Why the implementer body carries what it does` and `## Fix the
// tooling mid-run` keeps its own pairs in
// tests/fixtures/run-team-moved-text/standing-sections-dispositions.json, in the same shape.
const STANDING_SECTIONS = JSON.parse(readFileSync(join(import.meta.dirname, "fixtures", "run-team-moved-text", "standing-sections-dispositions.json"), "utf8"));
// The compression of the retained sections toward the 75,000-byte target (#3545)
// keeps its own pairs in
// tests/fixtures/run-team-moved-text/compress-dispositions.json, in the same shape.
const COMPRESS = JSON.parse(readFileSync(join(import.meta.dirname, "fixtures", "run-team-moved-text", "compress-dispositions.json"), "utf8"));
// The Router's retirement: a Pull dispatches the run's Baseline Cell and runs no route step, so the sentences that
// described the step go, in tests/fixtures/run-team-moved-text/router-retired-dispositions.json, in the same shape.
const ROUTER_RETIRED = JSON.parse(readFileSync(join(import.meta.dirname, "fixtures", "run-team-moved-text", "router-retired-dispositions.json"), "utf8"));
const FIXTURED_CHANGED = [
  ...PHASE_2.changed,
  ...PHASE_3.changed,
  ...QUEUE_TIER_GUARDS.changed,
  ...STANDING_SECTIONS.changed,
  ...COMPRESS.changed,
  ...ROUTER_RETIRED.changed,
  // The exploration draw's retirement: the rate was this one sentence of the pre-rewrite SKILL.md's,
  // and the deliberate control it fed is no longer produced by a draw.
  ["Restoring a cheap tier is still the maintainer's call and still a change to the dispatch rule — but the deliberate control it used to require is no longer something anyone has to authorize one ticket at a time: the exploration draw above produces one in every five Pulls by construction.", "Restoring a cheap tier is still the maintainer's call and still a change to the dispatch rule."],
  // The finisher's dispatch refuses an implementer's PR until its tier-outcomes
  // row exists, so the guard appends that row before the finisher and a NEED
  // at close-out is one that never reached it; in the finisher gate a "ruling"
  // is only that row, and the answer owed to a fix-applier is a reply.
  [
    "**Append one row to `docs/metrics/tier-outcomes.tsv` when you rule each PR's review, with `~/.omp/plugins/node_modules/@feigi/fleet-ctl/scripts/fleet-run tier-outcomes.mjs append <pr> --closed-own-ticket yes|no --minted-false-claim yes|no --note \"<text>\"`, never by hand** (that file's header carries the column meanings).",
    "**Append one row to `docs/metrics/tier-outcomes.tsv` when you rule each PR's review, before its finisher, with `~/.omp/plugins/node_modules/@feigi/fleet-ctl/scripts/fleet-run tier-outcomes.mjs append <pr>`, never by hand** (that file's header carries the column meanings).",
  ],
  [
    "A `NEED tier-outcomes append <pr>` is a PR the ledger marks reviewed with no verdict row: append it with the verdict you rule (**Guard: accumulate per PR**) and run `finish` again.",
    "A `NEED tier-outcomes append <pr>` is a reviewed PR with no verdict row — for an implementer's, one that never reached its finisher: run `append <pr>` (**Guard: accumulate per PR**) and run `finish` again.",
  ],
  [
    "**The outbox is the last test, not the only one, and it stands wherever a fix-applier exists** — that is exactly where a ruling you still owe it is outstanding, so never dispatch off it while you do.",
    "**The outbox is the last test, not the only one, and it stands wherever a fix-applier exists** — that is exactly where a reply you still owe it is outstanding, so never dispatch off it while you do.",
  ],
  [
    "Dispatch the finisher off the reviewer's final verdict instead, the moment it lands — and, same as above, never while you still owe it a ruling — or hold anything else it has not received, a ruling you have withdrawn or reversed included.",
    "Dispatch the finisher off the reviewer's final verdict instead, the moment it lands — and, same as above, never while you still owe it a reply — or hold anything else it has not received, a reply you have withdrawn or reversed included.",
  ],
  [
    "**Never dispatch one while you still owe the fix-applier a ruling**: the pinned SHA is only as good as the guarantee nothing else is inbound.",
    "**Never dispatch one while you still owe the fix-applier a reply**: the pinned SHA is only as good as the guarantee nothing else is inbound.",
  ],
  [
    "**The test is your OUTBOX, not the member's last message** — anything you have decided that it has not received, including a ruling you have since **withdrawn or reversed**.",
    "**The test is your OUTBOX, not the member's last message** — anything you have decided that it has not received, including a reply you have since **withdrawn or reversed**.",
  ],
  [
    "**An unanswered question from the member is an outbox item, and it blocks dispatch with the same weight as a ruling you have already made.**",
    "**An unanswered question from the member is an outbox item, and it blocks dispatch with the same weight as a reply you have already decided on.**",
  ],
  [
    "No harness supplies a scratch directory to a member, so a member left to name its own invents one — and the liveness read below, which looks at the files under the directory a member's own prompt assigned it, then watches a directory nobody else can find.",
    "No harness supplies a scratch directory to a member, so a member left to name its own invents one — and the liveness read in **The tick's rows**, which looks at the files under the directory a member's own prompt assigned it, then watches a directory nobody else can find."
  ],
  [
    "Monitor and Bash commands run under **zsh**, and the shell in this file is prescriptive — copied verbatim into a watcher or into the merge bot's agent body.",
    "Monitor and Bash commands run under **zsh**, and the shell in references/ci-watcher.md is prescriptive — copied verbatim into a watcher or into the merge bot's agent body."
  ],
  [
    "Stated in full at *A probe that cannot read is a transition event, not silence* in Phase 3, and it binds every watcher in this file rather than that one block: the third value beside pass and fail is what turns a broken loop into a loud failure instead of a quiet one.",
    "Stated in full at *A probe that cannot read is a transition event, not silence* in references/ci-watcher.md, and it binds every watcher rather than that one block: the third value beside pass and fail is what turns a broken loop into a loud failure instead of a quiet one."
  ],
  [
    "Listed first because it is the only wake with no trigger — every other row above arrives; this one is the absence of one.",
    "Listed on its own because it is the only wake that is not an event — every other row of SKILL.md's wake list reports something that happened; this one is the beat falling due."
  ],
  [
    "The diff-validating `check` job green with no heavy job (the diff-validating suites, not the `rebase-check` currency gate) in `failure` → a finisher CANDIDATE (gated below), a `check` **failure** that is not solely staleness → the **red-check fixer** (**Then dispatch a red-check fixer**, below), behind the same review-returned and fix-applier-reported gate as a finisher.",
    "The diff-validating `check` job green with no heavy job (the diff-validating suites, not the `rebase-check` currency gate) in `failure` → a finisher CANDIDATE (gated by *The fix-applier pushes and exits; the finisher is dispatched fresh*), a `check` **failure** that is not solely staleness → the **red-check fixer** (SKILL.md's **Then dispatch a red-check fixer**), behind the same review-returned and fix-applier-reported gate as a finisher."
  ],
  [
    "**A fix-applier reports `no-op`, or a SHA you have already bound** → dispatch the finisher **now**, against the existing head — when that head's bound conclusion is red, the red-check fixer instead (**Then dispatch a red-check fixer**, below), never a finisher and never a wait.",
    "**A fix-applier reports `no-op`, or a SHA you have already bound** → dispatch the finisher **now**, against the existing head — when that head's bound conclusion is red, the red-check fixer instead (SKILL.md's **Then dispatch a red-check fixer**), never a finisher and never a wait."
  ],
  [
    "**Then iterate with the inline `$(printf '%s\\n' \"$prs\")` form, never a bare `for pr in $prs`** — the assigned-variable trap in **Shell traps**, which carries the mechanism, with its measurements in references/shell-traps.md.",
    "**Then iterate with the inline `$(printf '%s\\n' \"$prs\")` form, never a bare `for pr in $prs`** — the assigned-variable trap in **Shell traps**, in references/shell-traps.md, which carries the mechanism and its measurements."
  ],
  [
    "When the diff-validating `check` job is green **and no heavy job is in `failure`** (the heavy diff-validating suites — not the `rebase-check` currency gate; a `skipped` heavy job is behind-count staleness and fine — **solely** off that count, which is a condition to establish rather than infer, see the five-condition note in the fix-applier body) — or `ci-state.mjs` reads `verdict: \"no-ci\"`, see below — **and once the PR's review has returned and its fix-applier, if one was dispatched, has sent its report, which the CI-completes edge above states in full** — dispatch a **finisher** — a fresh small agent, not the fix-applier resumed.",
    "When the diff-validating `check` job is green **and no heavy job is in `failure`** (the heavy diff-validating suites — not the `rebase-check` currency gate; a `skipped` heavy job is behind-count staleness and fine — **solely** off that count, which is a condition to establish rather than infer, see the five-condition note in the fix-applier body) — or `ci-state.mjs` reads `verdict: \"no-ci\"`, its bullet in **The finisher gate's tests, in full** — **and once the PR's review has returned and its fix-applier, if one was dispatched, has sent its report, which the CI-completes edge in that section states in full** — dispatch a **finisher** — a fresh small agent, not the fix-applier resumed."
  ],
  [
    "Its four duties are a checklist — audit the worktree, confirm every deferral has a tracker home and re-run the acceptance mutation, apply one release label, report — and the merge gate downstream still catches whatever it gets wrong, the same argument that puts the merge bot on the same tier below.",
    "Its four duties are a checklist — audit the worktree, confirm every deferral has a tracker home and re-run the acceptance mutation, apply one release label, report — and the merge gate downstream still catches whatever it gets wrong."
  ],
  [
    "A bot already looping cannot be corrected — the loop consumes the turns a correction would land in — so `agents/fleet-merge-bot.agent.md` carries **every entry in Shell traps**, each written out in full: the rules in that section with the measurements from `references/shell-traps.md` beside them, and the bot has them before its first turn.",
    "A bot already looping cannot be corrected — the loop consumes the turns a correction would land in — so `agents/fleet-merge-bot.agent.md` carries **every entry in `references/shell-traps.md`'s Shell traps**, each written out in full: the rules with the measurements from that file beside them, and the bot has them before its first turn."
  ],
  [
    "An edit to Shell traps or to `references/shell-traps.md` lands in that body in the same change.",
    "An edit to `references/shell-traps.md` lands in that body in the same change."
  ],
  [
    "`~/.omp/plugins/node_modules/@feigi/fleet-ctl/scripts/fleet-run closeout.mjs finish --reason \"<reason>\"` — scrapes the run's member facts, checks the tier-outcomes rows, refreshes the metrics, commits the three metrics files and opens their PR, then records `fleet-heartbeat.mjs --stop` last, because every reader takes a recorded stop as the end of the run.",
    "`~/.omp/plugins/node_modules/@feigi/fleet-ctl/scripts/fleet-run closeout.mjs finish --reason \"<reason>\"` — scrapes the run's member facts, checks the tier-outcomes rows, refreshes the metrics, gathers the earlier runs' records and the review evidence, commits them with the two metrics files and opens their PR, sets the phase-0 receipt aside as `.fleet/phase0.previous.json`, records `fleet-heartbeat.mjs --stop`, because every reader takes a recorded stop as the end of the run, and then merges the Close-out PR."
  ],
  [
    "`heartbeat not beating, controller alive (pid N)`, or `(this session's earlier run)` — a controller that stopped beating and kept going.",
    "`heartbeat not beating, controller alive (pid N)` — a controller that stopped beating and kept going."
  ],
  [
    "Read the report's `git cherry <pin> HEAD origin/main`: only `-` lines is a clean rebase, and a `+` line is a conflict resolution that changed content or a commit past the pin.",
    "The report's `evidence.replay` reads `pure` only when `git range-diff origin/main <pin> HEAD` pairs every pinned commit with an unchanged one; `changed` (a commit dropped, edited or added, or a stale `origin/main`) or `unknown` means read `evidence.rangeDiff` before acting, and `evidence.remote.state` says whether that head is on the PR."
  ],
  [
    "`jq '{pr, head, resume, testEnvironment, dimensionsRun, dimensionsUnrun, cwdAudit, counts}' <scratch>/pr<pr>/<run>/review.json` is the whole of your read, and it is what you record: `reviewed=<head>:<survived>/<refuted>/<unverified>:<run>`, off `head`, `counts` and the run root's name — the runner's `ledger` field — on the PR's row, with `ledger.mjs review <pr>`.",
    "`jq '{pr, head, resume, testEnvironment, suiteVerdict, dimensionsRun, dimensionsUnrun, cwdAudit, counts}' <scratch>/pr<pr>/<run>/review.json` is the whole of your read."
  ],
  [
    "The tick prints `DISPATCH review PR#<M>` for a PR whose latest finisher is `halted:past-pin` and whose latest `reviewed=<head>` is not its current head, until a review of it is running or has returned; record that review's tokens as any review's, with `ledger.mjs review <M>` onto the PR's row, its runner under the next letter the PR's rows do not carry yet (`review-pr-<M>-b`, or `-c` where a retry already took `-b`) — `review` refuses a second `review-pr-<M>` and names the free one — and its result reaches a fresh finisher through the same gate.",
    "The tick prints `DISPATCH review PR#<M>` for a PR whose latest finisher is `halted:past-pin` and whose latest `reviewed=<head>` is not its current head, until a review of it is running or has returned; record that review's launch as any review's, with `ledger.mjs review <M>` onto the PR's row, its runner under the next letter the PR's rows do not carry yet (`review-pr-<M>-b`, or `-c` where a retry already took `-b`) — `review` refuses a second `review-pr-<M>` and names the free one — and its result, recorded by the `review-result` wake, reaches a fresh finisher through the same gate."
  ],
  [
    "A specialist that dies contributes zero findings while its key stays in `dimensionsRun`; a review whose one shared test run executed nothing — the review runs the test command once, and every specialist reads that run instead of running its own — leaves every key there with no suite behind it.",
    "A specialist that dies contributes zero findings while its key stays in `dimensionsRun`."
  ],
  [
    "A key in `dimensionsRun` and NOT in `dimensionsUnrun` ran a suite; every `dimensionsUnrun` entry is `{dimension, reason}` naming which failure it was.",
    "A key in `dimensionsRun` and NOT in `dimensionsUnrun` returned a review; every `dimensionsUnrun` entry is `{dimension, reason}` naming a specialist that returned nothing, its `reason` the crash."
  ],
  [
    "In a review it leaves every dimension unrun, for the reason \"no suite slot within <n> s — the host is at its suite bound; not a test failure\", with no retry inside the run: re-review it under the next runner letter (`review-pr-<pr#>-b` after a first runner), as for a runner that reported `failed`.",
    "In a review it makes `suiteVerdict` not usable, `suiteVerdict.reason` beginning \"no suite slot within <n> s — the host is at its suite bound; not a test failure\", with no retry inside the run: read that `reason` off the digest and re-review it under the next runner letter (`review-pr-<pr#>-b` after a first runner), as for a runner that reported `failed`."
  ],
  [
    "No ledger refuses this call (exit 2, nothing removed): mid-run there is always one, so its absence is a fault to look at, never permission.",
    "Without `--after-rotate` — the per-pass sweep `tick --apply` runs after each merge pass — no ledger refuses the call (exit 2, nothing removed): mid-run there is always one, so its absence is a fault to look at, never permission."
  ],
  [
    "**Implementer bails before implementing** → `fleet-event.mjs impl-report impl-<N>` settles `impl-<N>=bailed` and demotes by cause:",
    "**Implementer bails before implementing** → `fleet-event.mjs impl-report impl-<N>` settles `impl-<N>=bailed` and acts by `bailCause`, never by parsing `bailDetail`; no cause opens a PR:"
  ],
  [
    "| Cause | Label |",
    "| Cause | `bailCause` | `bailDetail` format | Issue action | Ledger |"
  ],
  [
    "| brief does not decide *what* to build | `needs-triage` |",
    "| brief does not decide *what* to build | `undecided` | `<one line>` | relabel `needs-triage` | `=bailed` |"
  ],
  [
    "| genuine fork — options named, none ruled | `ready-for-human` |",
    "| genuine fork — options named, none ruled | `fork` | `<options>` | relabel `ready-for-human` | `=bailed` |"
  ],
  [
    "| needs human hands — external access, manual testing, judgment during the work | `ready-for-human` |",
    "| needs human hands — external access, manual testing, judgment during the work | `hands` | `<cause>: <line>` | relabel `ready-for-human` | `=bailed` |"
  ],
  [
    "The call relabels, comments the cause and releases the claim, then ticks: the head the tick names next is a *different* ticket.",
    "The call comments the cause and releases the claim — never when `fixed` neither closes nor relabels N — then ticks: the head the tick names next is a *different* ticket."
  ],
  [
    "| Implementer bails before implementing | → `needs-triage` if under-specified, `ready-for-human` if it needs human hands or leaves a fork open; drop `in-progress`, comment the cause, release the claim, refill (phase 3) |",
    "| Implementer bails before implementing | Act by the report's `bailCause` as the **Relabel causes** table says, then refill (**What a wake owes beyond its call**) |"
  ],
  // A block mid-implementation is settled from the implementer's own report;
  // the manual settle stays for one that exits with no report.
  [
    "| Implementer blocked or ambiguous *mid-implementation* | Free the slot, `ledger.mjs settle impl-<N> blocked`, leave `in-progress`, report — the ticket is not In flight and waits for a human; the row above is the pre-code bail, not this one |",
    "Leave `in-progress`, report — the ticket is not In flight and waits for a human; its `NEED derive-recipe` is phase 0's mid-run trigger |"
  ],
  // A fix-applier or red-check fixer settled `failed` is read by the settle
  // wake's Recipe read: a refusal there is phase 0's mid-run trigger. A
  // second `failed` fix-applier since the PR's latest review escalates.
  [
    "| Reviewer, fix-applier or red-check fixer cannot reach green | Report, leave the PR unlabeled, free the slot — a fix-applier or red-check fixer settles `failed` |",
    "| Reviewer, fix-applier or red-check fixer cannot reach green | Report, leave the PR unlabeled, free the slot — the last two settle `failed`; a wake's `NEED derive-recipe` is phase 0's mid-run trigger; a second `failed` fix-applier since review escalates |"
  ],
  [
    "Run `~/.omp/plugins/node_modules/@feigi/fleet-ctl/scripts/fleet-run phase0.mjs --session <session-dir>` from this main checkout, `<session-dir>` being this run's own session directory.",
    "Run phase 0 from a Python eval cell in this main checkout, without `--session`: `subprocess.run([os.path.expanduser(\"~/.omp/plugins/node_modules/@feigi/fleet-ctl/scripts/fleet-run\"), \"phase0.mjs\", …], stderr=subprocess.STDOUT)`."
  ],
  [
    "| 1 `LEFT #N: excluded · behind-…` | `collision` answered `behind-pr:#M` or `behind-issue:#M` | next entry |",
    "| 1 `LEFT #N: excluded …` | `collision` answered `behind-pr:#M` or `behind-issue:#M`, or its ledger exclusion stands | next entry |"
  ],
  [
    "| 1 `LEFT #N: relabelled <label>: …` | `decided` answered with a cause | next entry |",
    "| 1 `LEFT #N: relabelled <label>: …` | `decided` answered with a cause, or a stranded ruling | next entry |"
  ],
  [
    "The deficit is then *computed, not remembered*, which is the whole point: a table you must remember to consult is one you will not consult under a merge-side event storm, and that is how implementers reached 0/target with one approved ticket waiting and ~57 `ready-for-agent` in supply while nobody noticed (#3).",
    "The deficit is then *computed, not remembered*, which is the whole point: a table you must remember to consult is one you will not consult under a merge-side event storm, and that is how implementers reached 0/target with ~57 `ready-for-agent` in supply while nobody noticed."
  ],
  [
    "**A finisher failed or was killed** → `ledger.mjs settle finisher-pr-<M>=failed` for a finisher that crashed or gave up, `=killed` for one that was killed; no label, and the tick prints no dispatch for it.",
    "**A finisher failed or was killed** → the **Member confirmed dead or never dispatched** wake (`member-died finisher-pr-<M>`), which settles it `failed` or `killed`; no label, and the tick prints no dispatch for it."
  ],
  [
    "Make the `task` call, or settle the token `killed`.",
    "Make the `task` call, or run the **Member confirmed dead or never dispatched** wake (`fleet-event.mjs member-died <member>`), which settles the token `killed` once the first-seen stamp is past five minutes."
  ],
  [
    "| Member **killed** (spend limit, API error, crash) | Confirm it is dead first — a frozen transcript does not establish that; see below — then new member, new name, prompt carries inherited state |",
    "| Member **killed** (spend limit, API error, crash) | Confirm it is dead first — a frozen transcript does not establish that; see below — then run the **Member confirmed dead or never dispatched** wake, then new member, new name, prompt carries inherited state |"
  ],
  [
    "A `running` row → the mtime discriminator below, two polls: moved means BLOCKED and alive; frozen at both polls **and** no artifact movement → `write proc://<member>/kill`, `ledger.mjs settle <member> killed`, fresh name.",
    "A `running` row → the mtime discriminator below, two polls: moved means BLOCKED and alive; frozen at both polls **and** no artifact movement → `write proc://<member>/kill`, the **Member confirmed dead or never dispatched** wake, fresh name."
  ],
  [
    "`NEED resume #<n> <worktree> <branch>` — a dead run's claim with no PR.",
    "`NEED resume #<n> <worktree> <branch>` — a dead run's claim: no PR, or not only `CLOSED` ones."
  ],
  ["Never rotate mid-run: it is phase 0's step alone.", "Never rotate the ledger mid-run: it is phase 0's step alone."],
  ["Gate on the field, not on the warning.", "Gate on the `ledger.ok` field of `check`, not on the stderr warning."],
  [
    "That is not a guarantee against duplicates at large; the tracker query below is what covers those.",
    "That is not a guarantee against duplicates at large; the tracker query, described under `check`'s exits and its `verdict` above, is what covers those."
  ],
  [
    "A wait that expired with exit 75 names each wedged file — remove it by hand once no suite run is running, the way references/ledger.md removes `<file>.lock`.",
    "A wait that expired with exit 75 names each wedged file — remove it by hand once no suite run is running, the way the Writer policy section above removes `<file>.lock`."
  ],
  // #3608: a main-gain refusal now writes a park onto the PR's row.
  [
    "PR stays queued, label untouched, nothing written to the ledger, and no member is dispatched to restore the lines — the removal may be deliberate.",
    "PR stays queued, label untouched, and no member is dispatched to restore the lines — the removal may be deliberate."
  ],
  // The main-gain-hit row puts the question to the maintainer itself: it reads the hunks, drafts the acknowledgement lines and asks.
  [
    "| Merge bot's gate finds the merge would remove lines `main` gained after the PR's work began (`main-gain-removed:<path>`, exit 1) | Relay `main-gain-removed:<path>-#<pr>` to a human with the hit list and the acknowledgement keys the bot printed.",
    "| Merge bot's gate finds the merge would remove lines `main` gained after the PR's work began (`main-gain-removed:<path>`, exit 1) | In the same turn, read each hit group's `hunks[]` from the bot's gate reading `<scratch>/pr<pr>/merge-bot-<n>/ci.json` — each hunk's `added` lines and `missing` tokens (a blank line is `\"\\n\"`)."
  ],
  // Phase 0's `alarm` step is re-run on every invocation, an `ok` one included.
  [
    "Once `rotate` has run, a re-run skips every `ok` step and resumes where the last one stopped; before it, a re-run runs every step again.",
    "Once `rotate` has run, a re-run resumes where the last one stopped; before it, it runs every step again."
  ],
  // The controller ends its turn on a drained queue and the alarm starts the
  // next one: fleet-heartbeat.mjs holds nothing and returns at once.
  [
    "| Heartbeat | `fleet-event.mjs heartbeat` |",
    "| Alarm (a [fleet-alarm] turn naming it) | `fleet-event.mjs heartbeat` |"
  ],
  [
    "Act on every line the call prints, the tick's last, and arm the beat.",
    "Act on every line the call prints, the tick's last, and mark the beat."
  ],
  [
    "**Nothing to do right now** → **do not end your turn.**",
    "**Nothing to do right now** → mark the beat, then end your turn."
  ],
  [
    "**Beat when there is nothing to do, and never end your turn on a drained queue.**",
    "**Mark the beat when there is nothing to do, and end your turn.**"
  ],
  [
    "```bash ~/.omp/plugins/node_modules/@feigi/fleet-ctl/scripts/fleet-run fleet-heartbeat.mjs \\ [--base 300] [--ceiling 1200] [--multiplier 2] [--hold 240] ```",
    "```bash ~/.omp/plugins/node_modules/@feigi/fleet-ctl/scripts/fleet-run fleet-heartbeat.mjs \\ [--base 300] [--ceiling 1200] [--multiplier 2] ```"
  ],
  [
    "It blocks, then prints one line.",
    "It returns at once and prints one line."
  ],
  [
    "`… interval elapsed (quiet=<n>) → run fleet-event.mjs heartbeat` — the level-check is due.",
    "`… beat marked, alarm due in <N>s (quiet=<n>) → end your turn` — the mark is recorded."
  ],
  [
    "Run that command and act on what the tick it ends in prints.",
    "The alarm's turn arrives as a user message that starts `[fleet-alarm]` and names `fleet-event.mjs heartbeat`, or `phase0.mjs` after a restart: run that command and act on what it prints."
  ],
  [
    "Then arm the beat again.",
    "Then mark the beat again."
  ],
  [
    "The beat leaves a dated mark on every hold, so a run that dies abruptly (a crashed harness, a closed terminal, an OOM kill) is detected by its mark going stale.",
    "The beat leaves a dated mark on every call, so a run that dies abruptly (a crashed harness, a closed terminal, an OOM kill) is detected by its mark going stale."
  ],
  // `/run-team` takes a second optional argument, Merging, which phase 0 takes
  // as `--merge` or `--no-merge`: the merge bot is at most one, and none under
  // `no-merge`. A run's Objective was once an argument too; it retired, and a
  // `cost` or `speed` word now draws a notice and no refusal.
  [
    "argument-hint: \"[in-flight]\" disable-model-invocation: true ---",
    "argument-hint: \"[in-flight] [merge|no-merge]\" disable-model-invocation: true ---",
  ],
  [
    "`$ARGUMENTS` = `[in-flight]`, optional, one positive integer, default 5: the In-flight bound, the most tickets between Claim and merge at once.",
    "`$ARGUMENTS` = `[in-flight] [merge|no-merge]`, all optional: the In-flight bound, a positive integer, default 5, and Merging, default `merge`.",
  ],
  [
    "Merge bot is at most one, not configurable.",
    "Merge bot is at most one, none under `no-merge`.",
  ],
  [
    "Add `--in-flight <n>` when `$ARGUMENTS` gave one, `--plugin-checkout <dir>` when this workspace tracks no `plugin/…` of its own, `--spend-dir <dir>` to name the directory the cockpit's spend panel reads, and `--workflow <name>` or `--declare-no-ci` when the repository has no workflow named CI.",
    "Add `--in-flight <n>`, `--baseline-cell <c>` and `--merge` or `--no-merge` as `$ARGUMENTS` gave them, `--spend-dir <dir>` for the spend panel.",
  ],
  // The instrument pin certifies the Install root, and phase 0 lost its
  // `--plugin-checkout` flag with the `--audit` it passed through (#3845).
  [
    "It covers every tracked file under this repo's own plugin component directories — `plugin/commands/`, `plugin/scripts/`, `plugin/skills/`, `plugin/agents/`, `plugin/workflows/` — the probes, the libraries they source, and these runbooks, which you also read from that tree.",
    "It covers the Install root's plugin component directories — `commands/`, `scripts/`, `skills/`, `agents/`, `workflows/` — the probes, the libraries they source, and these runbooks, which you also read from that tree: every file of the installed package.",
  ],
  // A routed-but-undrawn row names its cell with `cell=`, so the policy cell is
  // what a row with neither token runs.
  [
    "The tier lives in that definition's frontmatter (`agents/fleet-implementer-<cell>.agent.md`; `slow-high`, the policy cell, for a row with no `tier=`), which is what an omitted `model` takes first — the session's tier applies only when the definition names none, and a member dispatched with `model` set does not get the declared tier back.",
    "The tier lives in that definition's frontmatter (`agents/fleet-implementer-<cell>.agent.md`; `slow-high`, the Cell a bare row runs, for a row with no `tier=` or `cell=`), which is what an omitted `model` takes first — the session's tier applies only when the definition names none, and a member dispatched with `model` set does not get the declared tier back.",
  ],
  // The merge bot holds no PR behind a lower one (#4029): a merge hold is a
  // conflict hold, and the example row carries no held-behind token.
  [
    "`HOLD (…)` — the row is held and says why: draining, a tier mismatch, an unchecked tier, the In-flight bound reached (`HOLD (in-flight <n>/<B>)` — nothing to do unless its detail names a replacement to dispatch, else a merge brings n below B), or every queued merge candidate held behind a lower PR or on a conflict hold no fix-applier has cleared.",
    "`HOLD (…)` — the row is held and says why: draining, a tier mismatch, an unchecked tier, the In-flight bound reached (`HOLD (in-flight <n>/<B>)` — nothing to do unless its detail names a replacement to dispatch, else a merge brings n below B), or every queued merge candidate held on a conflict hold no fix-applier has cleared.",
  ],
  [
    "``` #<t1> impl-<t1>=PR#<p1> → PR#<p1> → MERGED 73b356de #<t2> impl-<t2>=PR#<p2> → PR#<p2> · fix-pr-<p2> · ports=16<t2> · ruled:6-applies · held-behind:#<t3> #<t3> impl-<t3> · tier=task-high #<t4> excluded · behind-pr:#<p2> #<t5> excluded · behind-issue:#<t3> ```",
    "``` #<t1> impl-<t1>=PR#<p1> → PR#<p1> → MERGED 73b356de #<t2> impl-<t2>=PR#<p2> → PR#<p2> · fix-pr-<p2> · ports=16<t2> · ruled:6-applies #<t3> impl-<t3> · tier=task-high #<t4> excluded · behind-pr:#<p2> #<t5> excluded · behind-issue:#<t3> ```",
  ],
  // A dispositions escalate whose check printed no violations clears with the
  // maintainer's answers (#4030): the gate clause names both exits, and the
  // reference carries what the controller posts and asks.
  [
    "`dispositions escalate` — no finisher, no retry and no further fix-applier: either a `critical` or `important` finding was deferred `remedy-outside-diff`, or a second mismatch was drawn on one review, and only a human can rule on either.",
    "`dispositions escalate` — no finisher, no `fix-due` row: a finding above `suggestion` deferred `remedy-outside-diff` clears with the maintainer's answers, a second mismatch only with a new review (**Dispositions escalation**).",
  ],
  [
    "Post the check's output, which names each escalated finding or violating entry, with `gh pr comment <M>`, and flag the PR for a human; re-running the check reprints it.",
    "Post the verb's output with `gh pr comment <M>`: it names each escalated finding, and running `ledger.mjs dispositions <member> --scratch <scratch>` again for the escalated member reprints it.",
  ],
  [
    "A second failure on the same review is written as `dispositions-escalate=fix-pr-<M>-b:<run>` in place of a mismatch: the tick prints no `DISPATCH fix-pr` for it, `dispatch` refuses the finisher naming `dispositions escalate`, and you post the check's output with `gh pr comment <M>` and flag the PR for a human.",
    "A second failure on the same review is written as `dispositions-escalate=fix-pr-<M>-b:<run>` in place of a mismatch: the tick prints no `DISPATCH fix-pr` for it.",
  ],
  // A merge bot's `head-moved-after-label` refusal ends the label: its report's
  // settle takes it off before the fresh finisher, so no sentence says the PR
  // stays queued with the label untouched.
  [
    "Any other move is `head-moved-after-label-#<pr>`, PR stays queued, label untouched.",
    "Any other move is `head-moved-after-label-#<pr>`: the bot leaves the label alone, and its report's settle takes it off (`label-off=` on the row, then one PR comment).",
  ],
  [
    "On a PR carrying `ready-to-merge`, the push moves the head after the label, so the next merge bot refuses it `head-moved-after-label-#<M>`: a fresh finisher, per **Failure handling**.",
    "On a PR carrying `ready-to-merge`, the push moves the head after the label, so the next merge bot refuses it `head-moved-after-label-#<M>` and its report's settle takes the label off; then a fresh finisher, per **Failure handling**.",
  ],
  // The review refuses a missing test command too: nothing in it derives one.
  [
    "The review throws on missing `args.pr`/`args.worktree` and on a snapshot agent that returned no tree, and a failure surfaces mid-loop, where \"react, never block\" makes it easy to log and carry on — leaving a PR that *reads* as reviewed and is not.",
    "The review throws on missing `args.pr`/`args.worktree`/`args.testCmd` and on a snapshot agent that returned no tree, and a failure surfaces mid-loop, where \"react, never block\" makes it easy to log and carry on — leaving a PR that *reads* as reviewed and is not.",
  ],
  // The Pull can print a retry name (`impl-<N>-b`, …) when this session already
  // used `impl-<N>`, so the tier section keeps the name `DISPATCH` printed.
  [
    "Keep `name: impl-<N>`: the name is what makes a member, and both the spend classifier and `member-outcomes.mjs` read it.",
    "Keep the `name` `DISPATCH` printed (`impl-<N>`, or the retry name the Pull chose when this session already used `impl-<N>`): the name is what makes a member, and both the spend classifier and `member-outcomes.mjs` read it.",
  ],
  // Files at the PR's base commit alone are `no-ci`, so a missing selection is a
  // misconfiguration only where the base tip holds workflow files too.
  [
    "A repo whose CI is merely misconfigured — workflow files present with no selection written for them (`ci-workflows.mjs ensure`), or `.github/workflows/` not a directory — exits 2 there rather than reading no-ci, so this is the check that separates real absence from misconfiguration, the case that must never ship silently.",
    "A repo whose CI is merely misconfigured — workflow files at the PR's base commit and at the base tip with no selection written for them (`ci-workflows.mjs ensure`), or `.github/workflows/` not a directory — exits 2 there rather than reading no-ci, so this is the check that separates real absence from misconfiguration, the case that must never ship silently.",
  ],
  // The watcher block's placeholder for the CI edge became the extraction itself: the block seeds `seen` with its latches, and its last sentence now ends on the loop that prints `CI TERMINAL`.
  [
    "```sh budget_out= hidden_out= list_out= cap_out= blind= # seed the latches: set -u reads each below before tick 1 ever assigns one pr_cap=200 # the open-PR read's --limit; gh stops there with exit 0 and no warning while :; do # one tick rl=$(gh api rate_limit --jq '.resources.core.remaining' 2>/dev/null || echo ERR) case \"$rl\" in ''|*[!0-9]*) rl=ERR;; esac # a non-numeric read is an outage, not a budget nf=$(~/.omp/plugins/node_modules/@feigi/fleet-ctl/scripts/fleet-run ci-workflows.mjs show 2>/dev/null | jq -r '.selected | length' 2>/dev/null) || nf= case \"$nf\" in ''|*[!0-9]*|0) nf=1;; esac # an unreadable selection reads as one file: ci-state refuses it per PR below per=$((6 * nf)) # core REST units one PR's pass can spend: 6 per selected workflow file if [ \"$rl\" = ERR ] || [ \"$rl\" -lt 200 ]; then if [ -z \"$budget_out\" ]; then # ONE global latch: a quota outage hits every PR echo \"WATCHER DEGRADED: core REST budget=$rl — CI polling paused, silence is NOT green\" budget_out=1 fi else # every RECOVERED waits for the pass gates below prs=$(gh pr list --state open --limit \"$pr_cap\" --json number --jq '.[].number' 2>/dev/null) || prs=ERR if [ \"$prs\" = ERR ]; then if [ -z \"$list_out\" ]; then # global latch: this cause is account-level too echo \"WATCHER DEGRADED: cannot list open PRs — CI polling paused, silence is NOT green\" list_out=1 fi else # a list or cap RECOVERED waits for the pass gates too count=$(printf '%s\\n' \"$prs\" | grep -c .)",
    "```sh unset GH_HOST GH_REPO # the checkout decides gh's host and repository, never an ambient value budget_out= hidden_out= host_out= list_out= cap_out= seen= # seed the latches and the seen-set: set -u reads each below before tick 1 ever assigns one pr_cap=200 # the open-PR read's --limit; gh stops there with exit 0 and no warning nl=' ' # a newline: splits ci-state's payload from its reason below while :; do # one tick if [ -z \"${GH_HOST-}\" ]; then # `gh api` takes no host from the checkout: name it before the first call url=$({ { gh repo view --json url -q .url 2>&1 >&3; } | awk 'NF { said = said sep $0; sep = \"; \" } END { print \"\\nwhy:\" said }'; } 3>&1) || : # stdout, then why:<gh's stderr on one line> why=${url##*\"${nl}why:\"} url=${url%\"${nl}why:\"*} case \"$url\" in https://?*/*) url=${url#https://}; export GH_HOST=\"${url%%/*}\" ;; esac fi if [ -z \"${GH_HOST-}\" ]; then if [ -z \"$host_out\" ]; then # global latch: every `gh api` read needs the host printf '%s\\n' \"WATCHER DEGRADED: cannot resolve the checkout's GitHub host — CI polling paused, silence is NOT green${why:+ — $why}\" # printf: echo reads backslashes in the reason host_out=1 fi else rl=$(gh api rate_limit --jq '.resources.core.remaining' 2>/dev/null || echo ERR) case \"$rl\" in ''|*[!0-9]*) rl=ERR;; esac # a non-numeric read is an outage, not a budget nf=$(~/.omp/plugins/node_modules/@feigi/fleet-ctl/scripts/fleet-run ci-workflows.mjs show 2>/dev/null | jq -r '.selected | length' 2>/dev/null) || nf= case \"$nf\" in ''|*[!0-9]*|0) nf=1;; esac # an unreadable selection reads as one file: ci-state refuses it per PR below per=$((6 * nf)) # core REST units one PR's pass can spend: 6 per selected workflow file if [ \"$rl\" = ERR ] || [ \"$rl\" -lt 200 ]; then if [ -z \"$budget_out\" ]; then # ONE global latch: a quota outage hits every PR echo \"WATCHER DEGRADED: core REST budget=$rl — CI polling paused, silence is NOT green\" budget_out=1 fi else # every RECOVERED waits for the pass gates below prs=$(gh pr list --state open --limit \"$pr_cap\" --json number --jq '.[].number' 2>/dev/null) || prs=ERR if [ \"$prs\" = ERR ]; then if [ -z \"$list_out\" ]; then # global latch: this cause is account-level too echo \"WATCHER DEGRADED: cannot list open PRs — CI polling paused, silence is NOT green\" list_out=1 fi else # a list or cap RECOVERED waits for the pass gates too count=$(printf '%s\\n' \"$prs\" | grep -c .)",
  ],
  [
    "printf '%s' \"$st\" | jq -e '.verdict and .verdict != \"rate-limited\"' >/dev/null 2>&1; then case \" $blind \" in *\" $pr \"*) ;; *) # latch keyed BY PR: this cause is per-PR echo \"WATCHER DEGRADED: no usable ci-state reading for #$pr — silence is NOT green\" blind=\"$blind $pr\" ;; esac continue # inner continue — still reaches the tick sleep fi case \" $blind \" in *\" $pr \"*) echo \"WATCHER RECOVERED: ci-state reading #$pr again — CI polling resumed\" keep=; for b in $(printf '%s\\n' \"$blind\"); do [ \"$b\" = \"$pr\" ] || keep=\"$keep $b\"; done; blind=$keep ;; esac : # your normal handling of $st for this PR; a run at a terminal state is the CI wake: fleet-event.mjs ci \"$pr\" done fi fi fi fi sleep 120 # the block's only pacing, once per tick done ```",
    "| select(.status == \"completed\") | \"\\(.runId):\\(.attempt):\\(.conclusion)\"'); do case \" $seen \" in *\" $pr:$key \"*) ;; *) seen=\"$seen $pr:$key\"; echo \"CI TERMINAL #$pr $key\" ;; esac done done fi fi fi fi fi sleep 120 # the block's only pacing, once per tick done ```",
  ],
  // The watcher block keeps ci-state's stderr and latches each PR by its cause,
  // so its per-PR loop is rewritten and no longer keeps a list to remove from.
  [
    "hrl=$(gh api -i 'repos/{owner}/{repo}/actions/workflows?per_page=1' 2>/dev/null | awk 'tolower($1)==\"x-ratelimit-remaining:\" {sub(/\\r$/, \"\", $2); print $2; exit}') case \"$hrl\" in ''|*[!0-9]*) hrl=ERR;; esac # a missing header is an outage, not a budget if [ \"$hrl\" = ERR ] || [ \"$hrl\" -lt $((200 + per * count)) ]; then if [ -z \"$hidden_out\" ]; then need=; [ \"$hrl\" = ERR ] || need=\" < $((200 + per * count)) needed for $count PRs\" # an unreadable header has no amount to compare echo \"WATCHER DEGRADED: unreported Actions core REST bucket=$hrl$need — CI polling paused, silence is NOT green\" hidden_out=1 fi else if [ -n \"$list_out\" ]; then echo \"WATCHER RECOVERED: open-PR list readable again — CI polling resumed\" list_out= fi if [ -n \"$cap_out\" ] && [ \"$count\" -lt \"$pr_cap\" ]; then echo \"WATCHER RECOVERED: open-PR list under its --limit $pr_cap — every open PR watched again\" cap_out= fi if [ -n \"$budget_out\" ]; then echo \"WATCHER RECOVERED: core budget=$rl — CI polling resumed\" budget_out= fi if [ -n \"$hidden_out\" ]; then echo \"WATCHER RECOVERED: unreported Actions core REST bucket=$hrl — CI polling resumed\" hidden_out= fi for pr in $(printf '%s\\n' \"$prs\"); do # inline $(...): `for pr in $prs` is ONE iteration under zsh st=$(~/.omp/plugins/node_modules/@feigi/fleet-ctl/scripts/fleet-run ci-state.mjs --pr \"$pr\" 2>/dev/null) || : # not-green exits non-zero; the payload is the verdict if !",
    "hrl=$(gh api -i 'repos/{owner}/{repo}/actions/workflows?per_page=1' 2>/dev/null | awk 'tolower($1)==\"x-ratelimit-remaining:\" {sub(/\\r$/, \"\", $2); print $2; exit}') case \"$hrl\" in ''|*[!0-9]*) hrl=ERR;; esac # a missing header is an outage, not a budget if [ \"$hrl\" = ERR ] || [ \"$hrl\" -lt $((200 + per * count)) ]; then if [ -z \"$hidden_out\" ]; then need=; [ \"$hrl\" = ERR ] || need=\" < $((200 + per * count)) needed for $count PRs\" # an unreadable header has no amount to compare echo \"WATCHER DEGRADED: unreported Actions core REST bucket=$hrl$need — CI polling paused, silence is NOT green\" hidden_out=1 fi else if [ -n \"$host_out\" ]; then echo \"WATCHER RECOVERED: GitHub host $GH_HOST resolved — CI polling resumed\" host_out= fi if [ -n \"$list_out\" ]; then echo \"WATCHER RECOVERED: open-PR list readable again — CI polling resumed\" list_out= fi if [ -n \"$cap_out\" ] && [ \"$count\" -lt \"$pr_cap\" ]; then echo \"WATCHER RECOVERED: open-PR list under its --limit $pr_cap — every open PR watched again\" cap_out= fi if [ -n \"$budget_out\" ]; then echo \"WATCHER RECOVERED: core budget=$rl — CI polling resumed\" budget_out= fi if [ -n \"$hidden_out\" ]; then echo \"WATCHER RECOVERED: unreported Actions core REST bucket=$hrl — CI polling resumed\" hidden_out= fi for pr in $(printf '%s\\n' \"$prs\"); do # inline $(...): `for pr in $prs` is ONE iteration under zsh # stdout, then a last line `why:<last non-empty stderr line>`, why a reading is unusable; # without the inner braces zsh sends stdout down the pipe as well st=$({ { ~/.omp/plugins/node_modules/@feigi/fleet-ctl/scripts/fleet-run ci-state.mjs --pr \"$pr\" 2>&1 >&3; } | awk 'NF { last = $0 } END { print \"\\nwhy:\" last }'; } 3>&1) || : # not-green exits non-zero; the payload is the verdict why=${st##*\"${nl}why:\"} st=${st%\"${nl}why:\"*} eval \"said=\\${blind_$pr-}\" # latch keyed BY PR: blind_<pr> is the line its outage last printed if !",
  ],
  // The controller records a conflict hold off a CI watcher line too.
  [
    "| `CONFLICT` line | `fleet-event.mjs conflict <pr>` |",
    "| `CONFLICT` line, or a watcher's rebase line (references/ci-watcher.md) | `fleet-event.mjs conflict <pr>` |",
  ],
  [
    "It applies to **every** loop in this block, the `blind`-latch removal included: under a bare `for b in $blind` a recovered PR never leaves the list and the block emits a fresh RECOVERED every tick thereafter — the per-tick volume the latch exists to prevent, wearing a latch's clothes again.",
    "It applies to **every** loop in this block: under a bare parameter the whole list is one word.",
  ],
  // A fix-applier spawns nothing, so no refuter report of its own surfaces to the controller.
  [
    "It holds every finding and you hold none, so there is nothing for you to rank, relay or pre-rule — and a report from a refuter it spawns that surfaces to you is its to retrieve, never yours to scan or pass on.",
    "It holds every finding and you hold none, so there is nothing for you to rank, relay or pre-rule.",
  ],
  // The review gives every suggestion one refuter, so no band skips the verify pass by policy.
  [
    "It cuts one immutable snapshot, verifies every critical/important finding adversarially, re-dispatches each crashed specialist and each crashed refuter pair once before it assembles the result, and has `agent()` return **into the script**, so no report can go undelivered and you relay nothing — the delivery failure that cost one fleet five reports on one PR and four on another.",
    "It cuts one immutable snapshot, verifies every finding adversarially — a `suggestion` with one refuter — re-dispatches each crashed specialist and each finding's crashed refuters once before it assembles the result, and has `agent()` return **into the script**, so no report can go undelivered and you relay nothing — the delivery failure that cost one fleet five reports on one PR and four on another.",
  ],
  [
    "`unverified` is *not* \"checked and cleared\" — a `suggestion` skips the pass by policy, and a finding whose refuters all crashed or abstained lands there too.",
    "`unverified` is *not* \"checked and cleared\" — every `suggestion` lands there whatever its refuter made of it, and so does a finding whose refuters all crashed or abstained.",
  ],
  [
    "**`refutersDispatched`, carried on every finding, is what tells the skip apart** — zero is the policy skip, above zero with no deciding vote is a refuter pass that decided nothing — and `refutersInconclusive` splits that one: the refuters it counts abstained, every other one dispatched crashed.",
    "**`suggestionVerdict`, on a suggestion, is what its refuter made of it** — `survived`, `refuted` or `undecided`.",
  ],
  [
    "`resume` is non-null exactly when a specialist or a refuter pair crashed again after the review's own in-run retry, and **resume beats handing a crash-heavy review on**: a deferred crash is a finding nobody ever looked at.",
    "`resume` is non-null exactly when a specialist or a finding's refuters crashed again after the review's own in-run retry, and **resume beats handing a crash-heavy review on**: a deferred crash is a finding nobody ever looked at.",
  ],
];

// The pairs the fixtures above still carry for text the S2 prose cut changed again: each is read to
// its new `to`, or, with null, not read as a change at all because DELETED lists it below.
const SUPERSEDED = new Map([
  // The mid-run release names the claim by its ticket alone.
  [
    "Run it over every claimed ticket with no PR when the run ends or the maintainer drains, and on the spot for a claim abandoned mid-run (a bail before implementing, a collision found after the claim).",
    "| A claim abandoned mid-run (a collision found after the claim) | `~/.omp/plugins/node_modules/@feigi/fleet-ctl/scripts/fleet-run release-ticket.sh --fleet <N> --apply` on the spot — and over every claimed ticket with no PR when the run ends or the maintainer drains.",
  ],
  // A conflict hold is also recorded off a watcher line saying the PR needs a rebase.
  ["`DISPATCH fix-pr PR#<M> …` — a fix-applier per PR, for a review's survived or unverified findings, a dispositions mismatch no retry has answered, or a `conflict-hold:#<M>` — the merge bot's, or one you recorded off a `CONFLICT` line (**Reviewers**).", "`DISPATCH fix-pr PR#<M> …` — a fix-applier per PR, for a review's survived or unverified findings, a dispositions mismatch no retry has answered, or a `conflict-hold:#<M>` — the merge bot's, or one you recorded off a `CONFLICT` line or a watcher line saying the PR needs a rebase (**The fix-applier**)."],
  ["`ci=<run-id>:<attempt>:<conclusion>` and `held-behind:#<lower>` are row tokens the same way (Phase 3), and so is `conflict-hold:#<pr>` — written by the merge bot itself (`run-merge-bot.md` step 1), or by you off the tick's `CONFLICT` line, naming the row's own PR.", "`ci=<workflow file>:<event>:<run-id>:<attempt>:<conclusion>` is a row token the same way — one per run `ci-state.mjs` binds, so a row carries several, one per selected workflow file and event, the file as its basename and the conclusion `-` while the run is in progress — and so is `conflict-hold:#<pr>` — written by the merge bot itself (`run-merge-bot.md` step 1) when its rebase conflicts, or by you with `fleet-event.mjs conflict <pr>`, off the tick's `CONFLICT` line or off a CI watcher line saying the PR needs a rebase (references/ci-watcher.md), naming the row's own PR."],
  ["A head whose Pull already ended in this run — the ticket left, or the router refused it and its claim was released — gets no row: `next` without `--head` skips it, `next --head <N>` would start the ticket over, and the next head fills the slot.", "A head whose Pull already ended in this run — the ticket left, or an earlier version's Pull released its claim — gets no row: `next` without `--head` skips it, `next --head <N>` would start the ticket over, and the next head fills the slot."],
  ["Count them per cell, never pooled across cells, and stop until there are at least ten of them across five or more distinct `run_date`s; below that, a comparison count is a number, not evidence, and the last guard fired with n=1 on the control side.", null],
  ["The pre-cell pair query counted pairs that are no cell's comparisons, and the query before that one counted every session whose implementers merely differed, so it cleared this floor by an order of magnitude while the controlled comparison did not exist yet.", null],
]);
const CHANGED = FIXTURED_CHANGED.flatMap(([from, to]) => (SUPERSEDED.has(from) ? (SUPERSEDED.get(from) === null ? [] : [[from, SUPERSEDED.get(from)]]) : [[from, to]]));

// Sentences deleted outright, each named with what stands in its place.
const DELETED = [
  ...PHASE_2.deleted,
  ...PHASE_3.deleted,
  ...QUEUE_TIER_GUARDS.deleted,
  ...STANDING_SECTIONS.deleted,
  ...COMPRESS.deleted,
  ...ROUTER_RETIRED.deleted,
  // The exploration draw and the readout it fed (S2): references/pull.md keeps only how a row's
  // `tier=` and `cell=` read.
  ...[
    "**Every 5th Pull by ledger count goes at an exploration cell.**",
    "**Count the rate against the ledger, because a Pull is the dispatch unit.**",
    "One Pull is one member, so a rate counted per Pull is a rate counted per member — one implementer in five, however the Pulls fall across the run — and the ledger, not your memory, is what still holds the count after a compaction.",
    "**The readout counts DELIBERATE comparisons.**",
    "**Why one in five within the run, not a week of one tier then a week of the other:** tier would then be confounded with calendar date and therefore with prompt evolution, which is exactly the state the rows already on disk are in, and why they cannot answer the question they were collected for.",
    "The raw split still favours the top tier — 3 failures in 11 `routine`/`sonnet` rows against 3 in 55 `routine`/`opus`.",
    "**Do not read that as a tier result.**",
    "Tier remains largely confounded with calendar date and therefore with prompt evolution: 8 of the 11 `sonnet` rows fall on 2026-08-13 to 08-17, before the window in which 54 of the 55 `opus` rows were run, and the dispatch prompts gained rules throughout.",
    "The confound is **weakened, not resolved.**",
    "Three `sonnet` rows now break it rather than one — a maintainer-authorized deliberate control (2026-08-20) and two more (2026-08-21) — all three run against prompts of the same vintage as the `opus` rows, and **all three passed**, which is the direction opposite the raw split.",
    "Three is still not a result.",
    "**What replaces this argument going forward is the within-run pairing above**: one implementer in five at the alternate tier makes tier orthogonal to date by construction, so the question stops depending on whichever rows history happened to leave.",
    "**Orthogonal to date, and to nothing else** — the alternate member is whichever ticket the 5th Pull draws, rolling past every ticket another open one sequences after, while the top tier absorbs all of those, so the pairing trades the calendar confound for a difficulty one that runs in a known direction.",
    "That is why the four covariates exist: condition a pair comparison on `sizing`/`profile`/`loc`/`files` before reading it as a tier result, never on the raw split.",
    "What fixes it is the exploration draw in the dispatch rule above: one implementer in every five — every one, during burn-in — runs at a drawn cell beside the policy cell's, against the same prompts on the same day, so the comparison stops depending on which tier history happened to leave in which week.",
    "Read each cell's comparisons, not the whole-file split, once there are enough of them.",
    "**Do not read a cell early.**",
    "A cell's comparison is one session holding an admissible row at that cell — its tier check passed and its resolved effort is the cell's level — and one at `slow-high` whose resolved model and effort differ.",
    ...[...SUPERSEDED].filter(([, to]) => to === null).map(([from]) => from),
  ].map((s) => [s, "nothing: the exploration draw is retired, and references/pull.md's \"How a row's `tier=` and `cell=` read\" says how an earlier run's rows read"]),
  [
    "**Report the count the per-cell readout prints, never one from any other query:** `~/.omp/plugins/node_modules/@feigi/fleet-ctl/scripts/fleet-run cell-readout.mjs` prints `<cell> <comparisons> <run_dates> <resolved models>` for each cell past that floor and a cell below it only as a count on stderr; a `mixed (…)` models column means the cell's history spans more than one model behind its role.",
    "retired with cell-readout.mjs: no script counts a cell's comparisons now"
  ],
  [
    "**`impl-<N>/`** goes once issue #N is CLOSED, or when it is OPEN, no live `impl-<N>` token names it and nothing under it has changed in 7 days.",
    "reclaim-scratch.mjs's header, which `tick --apply` runs after the reap, and tests/reclaim-scratch.test.mjs"
  ],
  [
    "A duty 1 halt's report carries the verdict as printed, the JSON line, so a `rebase` halt's report carries the output of `git cherry <pin> HEAD origin/main` that its `evidence` holds.",
    "agents/fleet-finisher.agent.md's report paragraph, which has a duty 1 halt's `evidence` carry the verdict as printed, `replay`, `rangeDiff` and `remote` included"
  ],
  [
    "See references/shell-traps.md.",
    "nothing: each Shell traps rule now sits in references/shell-traps.md, with its evidence under its own heading there, so the pointer named the file it was in"
  ],
  [
    "Its duties, in this order:",
    "agents/fleet-finisher.agent.md, which states each duty and is the finisher's system prompt; phase 2's **The finisher** points at references/finisher.md"
  ],
  [
    "It returns `{pr, head, resume, testEnvironment, dimensionsRun, dimensionsUnrun, cwdAudit, counts, snapshot, survived, refuted, unverified}` — the **digest** first, then the snapshot and the findings — and it lands as one artefact, `<scratch>/pr<pr>/<run>/review.json`, holding that bare object.",
    "review-core.mjs's result file, whose fields **Reading a review result**'s `jq` read names and tests/review-path-default.test.mjs checks against the function's actual return"
  ],
  [
    "`needs-triage` routes back to `/triage`, which can return it as `ready-for-agent`; `ready-for-human` for hands or a fork; `needs-triage` for a brief that names no *what*.",
    "the bail table's Issue action column, which names each cause's label, and references/pull.md's **Relabel by cause**, which routes `needs-triage` and `ready-for-human`"
  ],
  [
    "The same causes relabel an unclaimed ticket at the Pull (phase 1), where there is no `in-progress` to drop — the causes and labels are one table, applied at whichever point the ticket fails them.",
    "references/pull.md's Pull table and **Relabel by cause**, which carry the Pull's own relabels and its close of a fixed ticket; the bail table gained `fixed` and `covered`, which the Pull does not apply"
  ],
  [
    "`hub cancel` leaves a peer hard-aborted and unmessageable, but a `failed` job's peer can stay `idle` and answer normally.",
    "references/member-lifecycle.md's two-axes paragraph, which says the same — `hub cancel` → `cancelled`, the peer hard-aborted and unmessageable, and a `failed` job's peer can stay `idle` and resumable — and which SKILL.md's Recovery section points at"
  ],
  [
    "The instrument-set rule is stated once, at the top of this file, which no finisher is dispatched to read, so it reaches one through that body.",
    "agents/fleet-finisher.agent.md, which carries the instrument-set rule a finisher reads"
  ],
  [
    "An entry that names neither `session` nor `transcript` takes the session directory phase 0's receipt `.fleet/phase0.json` records, and is exit 2 naming the receipt when it records none; the check reads the member's own `<session>/<member>.jsonl` directly, so a member with no assistant turn yet still resolves off its dispatch-time record.",
    "closeout.mjs's transcript lookup, which tests/closeout.test.mjs pins"
  ],
  [
    "Its `conflict` brief carries the same worktree and branch identity paragraph, but in place of the review paragraphs: bring `<branch>` current with `origin/main`, resolving every conflict by `run-merge-bot.md`'s **No-undo audit**, run `<testCmd>`, push, report the new head.",
    "dispatch-prompt.mjs's `conflict` kind, which renders the identity paragraph; tests/dispatch-prompt.test.mjs pins the render"
  ],
  [
    "Its `red-check` brief carries the same worktree and branch identity paragraph, but in place of the review paragraphs: read the failing job's log, fix the cause, run `<testCmd>`, push, report the new head, and **stop**.",
    "dispatch-prompt.mjs's `red-check` kind, which renders the identity paragraph; tests/dispatch-prompt.test.mjs pins the render"
  ],
  [
    "The brief carries what varies, and the renderer prints it: `~/.omp/plugins/node_modules/@feigi/fleet-ctl/scripts/fleet-run dispatch-prompt.mjs render fix-applier --kind <review|conflict|dispositions-retry|red-check> --member <name> --worktree <abs-path> --branch <branch> --testCmd <testCmd> --scratch <scratch>`, plus `--pr <pr#> --run <run>` for a review or a dispositions retry and `--mismatched-record <path> --violations <list>` for a retry.",
    "dispatch-prompt.mjs's render flags, printed by its usage; tests/dispatch-prompt.test.mjs pins the render"
  ],
  [
    "test --at origin/main` prints it — and the one you hand specialists per **Give specialists a stack-free test command** above.",
    "plugin/commands/review-and-fix.md's **Give specialists a stack-free test command**, which carries the rule"
  ],
  ["`→ PR#M` stays as the human-readable arrow; the tick reads only the `=` tokens.", "ledger.mjs's token grammar, ledger-grammar.mjs"],
  ["`DISPATCH finisher PR#<M> …` — a finisher settled `labelled`, yet the open list shows PR M without `ready-to-merge`, and no `label-off=` (**Run ledger**) accounts for the removal.", "fleet-tick.mjs's printed line; references/tick-rows.md"],
  ["`dispatch merge-bot` names the next bot itself.", "ledger.mjs dispatch merge-bot; tests/ledger-dispatch.test.mjs"],
  ["`label-off=<finisher-pr-M[-x]>` is yours, written before you take `ready-to-merge` off PR M on purpose (taking it off before you approve a push, or clearing one left on a moved head), naming that PR's latest finisher attempt: the tick reads a missing label as a finisher's miss only after the last attempt a `label-off=` names, so without it your own removal reads as one.", "references/ledger.md's label-off section; SKILL.md's wake section"],
  ["**`ledger.mjs dispatch <ticket|pr> <member>`** — before the dispatch call, marks the member live on its row and appends it to `## Dispatched` with `brief=<first 8 hex of its brief's sha256>`.", "ledger.mjs dispatch; tests/ledger-dispatch.test.mjs"],
  ["**`ledger.mjs review <pr> <token>…`** — the only writer of `review=` and `reviewed=` (below): appends each to the PR's row — the ticket row once `settle impl-<N>=PR#M` has run, else `#M`, created when neither exists — and prints `{pr, row, line, created, next}`, `row` the key written and `next` the runner name the PR's next launch takes, null with every letter taken.", "ledger.mjs review; tests/ledger-row-review.test.mjs"],
  ["**`ledger.mjs rotate`** — phase 0's first ledger write, every run: moves the file as-is to `ledger.<UTC YYYY-MM-DDTHHMMSSZ>.md` beside it under the same `<file>.lock`, and the next write starts the empty skeleton — unless the previous run was this session's own, when it first writes the rows and `## Dispatched` entries still live into a new ledger, and every other settled name, or name given an out-of-vocabulary outcome, into its `## Retired` (references/phase-0.md, \"Rotate the ledger\", says which).", "ledger.mjs rotate; tests/ledger-rotate.test.mjs; references/phase-0.md's Rotate the ledger"],
  ["**`ledger.mjs settle <member> <outcome>`** — rewrites the token to `<member>=<outcome>` in both places.", "ledger.mjs settle; tests/ledger-settle-report.test.mjs"],
  ["**`ledger.mjs settle <member> --from-report [--reports <dir>]`** — the settle for a member that wrote a report: reads `<dir>/<member>.json` (`<dir>` defaults to `<scratch>/reports`), derives the outcome from it and, before writing, checks what that outcome claims — `PR#M`: `verify-sha.sh` on the report's branch and head, and PR M OPEN and closing N; `bailed`: a `bailCause`, which the receipt names; `applied:<head>`: origin's branch at that head; `no-op`: origin's branch at the head the PR's latest `reviewed=` names; `labelled`: `ready-to-merge` on the PR and in the read-back; `halted:<cause>`: a cause and non-empty evidence; `done`: every PR the bot merged reads MERGED.", "ledger.mjs settle --from-report; tests/ledger-settle-report.test.mjs"],
  ["`review` holds a PR's review record to these rules, read across every row that maps to the PR — its settled `impl-<N>=PR#<M>` token, else its first `PR#` mention, else its key — in ledger order.", "ledger.mjs review; tests/ledger-row-review.test.mjs"],
  ["`row` and `token` refuse a `label-off=` naming no `finisher-pr` member that `## Dispatched` or some row already carries.", "ledger.mjs row and token; tests/ledger.test.mjs"],
  ["`row` holds the rest: a launch open before the write is still on one of the PR's rows after it, `=failed` allowed, and a member name appears once on the line, whatever its outcome.", "ledger.mjs row; tests/ledger.test.mjs"],
  ["`row` refuses a malformed member token anywhere in its text — one whose outcome is outside the vocabulary above, e.g. `merge-bot-1=dispatched` — at exit 2, naming the token and writing nothing, because every reader would take it as a permanent settle.", "ledger-grammar.mjs; tests/ledger-grammar.test.mjs"],
  ["`settle impl-N=PR#M` also folds a `#M` row a PR-bound dispatch or a `review` made before the settle into `#N`'s row, so the PR's row is the one row naming each PR from then on — but only when `#N`'s row named no PR before this write (a second `PR#` on it would misattribute the fold, or bury `#N`'s own fresher `review=` state under an older one) and no implementer claims `#M`'s row as its own.", "ledger.mjs settle; tests/ledger-settle-report.test.mjs"],
  ["`settle impl-N=PR#M` refuses a settle after which a PR maps to more than one row when it did not before, judged after the fold — a PR has one row, the PR's row; a split already on disk is carried.", "ledger.mjs settle; tests/ledger-settle-report.test.mjs"],
  ["A `review=<launch>=failed` whose `review=<launch>` the row holds settles that launch in place, alone or with the next launch in the same call.", "ledger.mjs review; tests/ledger-row-review.test.mjs"],
  ["A filer whose `filed` failed twice reports `unrecorded: #N <subject>` instead — an `unrecorded` entry of its report file — and `settle <member> --from-report` runs `filed` for it.", "ledger.mjs settle --from-report; tests/ledger-settle-report.test.mjs"],
  ["A launch identity (a workflow's runId, or a runner's name, `=failed` aside) appears once, and no launch takes a runner name the ledger's `## Retired` holds — an earlier run of this session launched it — naming the next free reviewer name instead.", "ledger.mjs review's launch check; tests/ledger-row-review.test.mjs"],
  ["**A member's token is `<member>` while it is live and `<member>=<outcome>` once it settles** — the grammar is `ledger-grammar.mjs`'s, and the tick derives every live count from it, so nobody states one.", "ledger-grammar.mjs; tests/ledger-grammar.test.mjs"],
  ["Any other token is refused.", "ledger-grammar.mjs; tests/ledger-grammar.test.mjs"],
  ["A second launch refused for an open one waits for that one's `reviewed=`, or — once the Member-killed row confirms its runner dead — settles it `=failed` in the same `review` call as the new launch.", "ledger.mjs review; tests/ledger-row-review.test.mjs"],
  ["A settled member stays settled.", "ledger.mjs settle; tests/ledger.test.mjs"],
  ["A write that adds a violation is refused, exit 2, nothing written; one already on the ledger and carried forward is not.", "ledger.mjs; tests/ledger.test.mjs"],
  ["Every `review=`/`reviewed=` parses.", "ledger-grammar.mjs; tests/ledger-grammar.test.mjs"],
  ["Every `reviewed=` answers the nearest earlier launch that is neither answered nor `=failed`.", "ledger.mjs review; tests/ledger-row-review.test.mjs"],
  ["Every record goes through `ledger.mjs` (**Run ledger**), which `fleet-event.mjs` drives — never a hand edit.", "SKILL.md's wake section; ledger.mjs; tests/ledger.test.mjs"],
  ["Exit 2: the report is absent or invalid, or a check could not look, and nothing is written; a check that could not look is run again once `gh` and `git` answer.", "ledger.mjs settle --from-report; SKILL.md's failure table"],
  ["Exit 3: a check failed — the member's claim and the world disagree — and nothing is written; you rule.", "ledger.mjs settle --from-report; SKILL.md's failure table"],
  ["**filed** (`ledger.mjs filed <issue> <subject>`, checked with `ledger.mjs check <subject>` before every `gh issue create`) — so a finding already recorded this run is not filed twice.", "references/ledger.md's filed-and-ruled section; ledger.mjs filed"],
  ["It lives in this run's ledger, so the next run's rotation retires it with everything else.", "references/phase-0.md's Rotate the ledger"],
  ["It refuses a member whose `briefs/<member>.json` beside the ledger is missing, names another role or carries no sha256, a brief file beside it that is missing or does not hash to that sha256, a name this session already used — on the ledger or in its `## Retired` — and names the replacement (`-b`, `-c` …), a second live member on one ticket or PR, any implementer once the run is draining, an implementer whose row's `tier=` names no single definition or one with no file under `agents/`, and a finisher on a ledger the tick itself refuses.", "ledger.mjs dispatch; tests/ledger-dispatch.test.mjs"],
  ["It refuses a write that adds a `review=`/`reviewed=` token (one the row already holds is carried), and one after which a PR maps to more than one row when it did not before — `row <M>` creating `#M` for a PR a ticket row maps, or a rewrite adding a `PR#M` mention to another row — naming the PR's row (`settle impl-N=PR#M` applies the same rule after its fold).", "ledger.mjs row and review; tests/ledger-row-review.test.mjs"],
  ["It then records each `unrecorded` filing in **filed** and, for a fix-applier, each refutation the report defers in **ruled**, once however often it runs, and prints `{member, outcome, checks, filed, ruled}`.", "ledger.mjs filed and ruled; references/ledger.md"],
  ["No launch appears while an earlier one is open — unanswered and not `=failed`.", "ledger.mjs review; tests/ledger-row-review.test.mjs"],
  ["One git-ignored `.fleet/ledger.md` per run, updated at **every** state change via `~/.omp/plugins/node_modules/@feigi/fleet-ctl/scripts/fleet-run ledger.mjs` subcommands (`row`, `filed`, `ruled`, `check`, `read`, `dispatch`, `settle`, `review`, `drain`, `rotate`).", "references/ledger.md; ledger.mjs"],
  ["Outcomes: `impl-N` = `PR#M | bailed | released | killed | tier-mismatch | blocked`; `fix-pr-M` = `applied:<head> | no-op | failed | killed`; `finisher-pr-M` = `labelled | failed | killed | halted:<cause>`, `<cause>` one of `live-editor | rebase | past-pin | unreadable | missing | absent | other` (**Resolving a finisher halt**); `merge-bot-n` = `done | killed`.", "ledger-grammar.mjs's outcome vocabulary; tests/ledger-grammar.test.mjs"],
  ["Phase 0 rotates it before anything reads it, so no exclusion, filing, ruling or drain marker outlives the run that wrote it, and no row does either — except, when the previous run was this session's own, a row still carrying a live token, which rotate carries forward with its live `## Dispatched` entries (phase 0).", "references/phase-0.md's Rotate the ledger"],
  ["Plus two append-only lists:", "ledger.mjs rotate; tests/ledger-rotate.test.mjs"],
  ["Refused while the recorded controller is alive and not this run's ancestor, ledger or none — or, with no record and a ledger to move, while the heartbeat mark is still beating, or a tick or ledger write is inside its window with no beat — or when the archive name already exists, the process table cannot be read, or `.fleet/heartbeat.json` exists but cannot be used (unreadable, not JSON, not an object, or a `controller` it cannot judge); with no ledger and no such refusal it moves nothing and exits 0.", "ledger.mjs rotate; tests/ledger-rotate.test.mjs"],
  ["**ruled** (`ledger.mjs ruled <pr> <decision>`) — PR + decision + one-line reason, so a replacement controller does not re-litigate a settled call.", "references/ledger.md's filed-and-ruled section; ledger.mjs ruled"],
  ["The bare form above, for an outcome a report carries, warns `settled without --from-report` on stderr.", "ledger.mjs settle; tests/ledger-settle-report.test.mjs"],
  ["The FILER writes this one, not you: `review-and-fix.md` step 5 and finisher duty 2 each run `filed` immediately after their own `gh issue create`, with the subject they passed to `check`, and report `filed: #N <subject>`.", "review-and-fix.md step 5; finisher duty 2"],
  ["The guard is stated in references/phase-0.md, \"Rotate the ledger\".", "references/phase-0.md's Rotate the ledger"],
  ["Then it records this run's controller in `.fleet/heartbeat.json`.", "references/phase-0.md's Rotate the ledger"],
  ["Write `label-off=<latest finisher attempt>` onto the PR's row first (`ledger.mjs token <PR number> label-off=<latest finisher attempt>`, which keeps every token the row already has — **Run ledger**), then remove `ready-to-merge`, then approve.", "SKILL.md's wake section (Once the label is on)"],
  ["Write neither by hand:", "references/ledger.md's writer policy"],
  ["**`ledger.mjs drain \"<reason>\"`** — the one drain marker per run; supply stops, the review and merge sides keep going.", "ledger.mjs drain; tests/ledger-dispatch.test.mjs"],
  ["**The file lives one run.**", "references/ledger.md's one git-ignored `.fleet/ledger.md` per run sentence"],
  ["See references/ledger.md.", "the pointers now inline in SKILL.md's wake section and failure table"],
  // The hold: fleet-heartbeat.mjs returns at once, so nothing is re-issued.
  ["`… Ns of Ms remain → re-issue this command now, do not end your turn` — no command blocks for a whole interval (omp backgrounds one at 60s, which is why the CI gate holds its wait in one `eval` cell polling `gh run view`).", "nothing: fleet-heartbeat.mjs no longer blocks, so it has no partial line"],
  ["Issue it again.", "nothing: fleet-heartbeat.mjs no longer blocks, so it has no partial line"],
  ["That is still one blocking call per turn, never an idle turn.", "nothing: the controller ends its turn and the alarm starts the next one"],
  // The Close-out PR's exemption: closeout.mjs finish merges that PR itself.
  ["**The run's own artifact PR is exempt, and it is exempt because this invariant does not reach it:** what the line forbids is a fleet member signing off its own ticket work, which presupposes an issue, an implementer, a `review-pr` run and a finisher, and the metrics PR you author has none of them.", "nothing: closeout.mjs finish merges the Close-out PR"],
  ["Label and merge that one yourself instead of re-deriving a blocker from this line and stranding the rows behind it.", "nothing: closeout.mjs finish merges the Close-out PR"],
  ["The exemption belongs to the run that authors the PR and does not outlive it: one still open when the run ends is a PR a prior run left open, which phase 0 folds into the next run's review queue as ticket work — and a PR is not exempt from being wrong, only from waiting on a reviewer no phase of this run will ever dispatch against it.", "references/close-out.md's End of run step 3: a PR finish leaves open is the next run's"],
  // The merge bot holds no PR behind a lower one (#4029).
  ["| Merge bot hits the hold rule | Report `held-behind-#<lower>`, PR stays queued |", "nothing: the merge bot holds no PR behind a lower one"],
  // A dispositions escalate whose check printed no violations clears with the
  // maintainer's answers (#4030).
  [
    "Dispatch no fix-applier and no finisher for that review, and expect no `fix-due` row for it; a new review of the PR starts the check again.",
    "the gate clause's `no finisher, no fix-due row` and **Dispositions escalation**'s exits: the maintainer's answers clear an outside-diff escalate, and after a second failure a new review of the PR counts again from none",
  ],
  // The dispositions check's ledger mode became the ledger.mjs verb that writes
  // the verdict (#4211): the gate and retry sentences name the verb.
  [
    "Its prompt is the first one's with the retry paragraph added: `--mismatched-record`, the mismatched member's record `<scratch>/dispositions-<member>.json` it starts from, and `--violations`, the check's violation list as printed — the lines `dispositions-check.mjs` printed, each naming a bucket, an index and a rule; re-run the check for the mismatched member to reprint them.",
    "the same sentence naming `ledger.mjs dispositions` as the verb that printed the lines and is run again",
  ],
  ["It writes its own record, and when it reports you run the check for it exactly as for the first one.", "the same sentence naming the verb"],
  [
    "`dispositions unchecked` — no verdict answers that review: run `dispositions-check.mjs` for the fix-applier that answered the review, as `fleet-event.mjs`'s `fix-report` entry states, then dispatch again.",
    "the same sentence running `ledger.mjs dispositions`",
  ],
  [
    "It names a `dispositions-unchecked=` verdict too — no rule broke, but the check could not read where a deferral was filed, `gh` unreachable or an issue unreadable: run the check again for that fix-applier once `gh` answers (an issue that does not exist is unreadable too, and no re-run answers that one: the check's stderr names it, and the record's issue number needs correcting); the tick offers no fix-applier for it.",
    "the same sentence naming the verb and its stderr",
  ],
  [
    "**On any PR with a returned review, `0/<n>/0` included, it refuses too while a fix-applier on the PR is still live, verdict or not** — `fix-pr-<M>[-x] still live`: settle it, run the check for it, then dispatch again.",
    "the same sentence running `ledger.mjs dispositions` for it",
  ],
  // tier-check.mjs dropped `--repo` and the definition file it read (#4705).
  [
    "`transcript`/`session` resolve relative to `--repo` (defaults to the plugin's own root), and the check reads and writes the run's own ledger unless `--ledger` names another.",
    "the same sentence resolving them from the working directory: tier-check.mjs takes no `--repo`",
  ],
];

const oldSentences = () => counted(sentencesOf(readFileSync(FIXTURE, "utf8")));
const referenceFiles = () => readdirSync(REFERENCES).filter((f) => f.endsWith(".md")).sort().map((f) => readFileSync(join(REFERENCES, f), "utf8"));
const newSentences = () => counted([...sentencesOf(SKILL), ...referenceFiles().flatMap(sentencesOf)]);

test("every sentence of the pre-rewrite SKILL.md is in SKILL.md or across references/ as often as it was said, but for the changed and the deleted", () => {
  const was = oldSentences();
  assert.ok(was.size > 1000, `the fixture read as ${was.size} distinct sentences — the fixture or the splitter is broken`);
  const now = newSentences();
  const excused = new Set([...CHANGED.map(([from]) => from), ...DELETED.map(([from]) => from)]);
  const lost = [];
  for (const [s, n] of was) {
    if (excused.has(s)) continue;
    const found = now.get(s) ?? 0;
    if (found < n) lost.push(`${found}× (said ${n}×) ${s}`);
  }
  assert.deepEqual(lost, [], "sentences the rewrite lost");
  const missing = CHANGED.filter(([, to]) => (now.get(to) ?? 0) < 1).map(([from]) => from);
  assert.deepEqual(missing, [], "changed sentences whose replacement is not in SKILL.md or across references/");
  for (const [from] of [...CHANGED, ...DELETED]) assert.ok(was.has(from), `a changed or deleted sentence the fixture never said: ${from}`);
});

// The changed and the deleted are only excused above, which says nothing about
// one coming back. A changed sentence's pre-rewrite half is said nowhere now. A
// deleted sentence is said at most as often as the fixture said it, less once
// for each time it is listed deleted, so a pointer dropped at one site while
// other sites keep saying it still counts.
test("no changed sentence's pre-rewrite half is in SKILL.md or across references/, and no deleted sentence is said as often as before", () => {
  const was = oldSentences();
  const now = newSentences();
  const back = [];
  for (const [from] of CHANGED) if ((now.get(from) ?? 0) > 0) back.push(`changed, still said ${now.get(from)}×: ${from}`);
  const listed = counted(DELETED.map(([from]) => from));
  for (const [from, k] of listed) {
    const allowed = (was.get(from) ?? 0) - k;
    if ((now.get(from) ?? 0) > allowed) back.push(`deleted, said ${now.get(from)}× (fixture ${was.get(from)}×, listed ${k}×): ${from}`);
  }
  assert.deepEqual(back, [], "changed or deleted sentences said again");
});

// A rationale moved to references/ leaves its rule in SKILL.md with a pointer
// beside it, so a reader of the rule can still reach the why. Each row is the
// rule's closing words, its pointer, and the reference section the rationale
// now lives under; the pointer pin holds once, the heading holds the target.
const MOVED_RATIONALE_POINTERS = [
  ["That append is the whole duty.", "pull.md", "## Accumulate per PR, never conclude a tier result inside one run"],
  ["re-check measurements by timestamp rather than by who you think was running.", "isolation.md", "## Do not guess the victim — the blast radius is the machine, not the Pull"],
  ["and do not attribute the gap to the member until it answers.**", "member-lifecycle.md", "## A missing report is not evidence the member failed to send one"],
  ["After any ruling you cannot confirm was received, re-check the artifacts it governed.", "member-lifecycle.md", "## Never read a member's silence as assent"],
  ["A member whose prompt names no path asks you by name and never makes one up.", "isolation.md", "## The scratch root is computed, never invented and never recorded"],
  ["**The controller's own cwd stays the main checkout, unchanged.**", "isolation.md", "## The controller's own cwd stays the main checkout"],
  ["**Then. Report it, and never fix it yourself: the defect stays live for the rest of this run.**", "instruments.md", "## Reporting a tooling defect"],
  ["and its literal-path and `grep -F` settling rules, before you edit them.", "correction-tickets.md", "## Every implementer body carries the claim discipline"],
];
for (const [rule, file, heading] of MOVED_RATIONALE_POINTERS) {
  test(`SKILL.md keeps "${rule.slice(0, 50)}…" with See references/${file} beside it`, () => {
    const pinned = SKILL.match(new RegExp(Pin.phrase(`${rule} See references/${file}.`).source, "g")) ?? [];
    assert.equal(pinned.length, 1, `SKILL.md does not say "${rule}" once with See references/${file} beside it`);
    const target = readFileSync(join(REFERENCES, file), "utf8").split("\n");
    assert.ok(target.includes(heading), `references/${file} no longer has the section the pointer sends the reader to: ${heading}`);
  });
}

// --- the three blocks that moved whole ----------------------------------------

const fixtureText = () => readFileSync(FIXTURE, "utf8");
const cut = (text, start, stop) => Pin.of(text, "the fixture").between(start, stop, "the moved block").text;
// The lines SKILL.md keeps word for word as its one-liner: already one line, or
// one line once the rest of its statement was deleted.
const KEPT_VERBATIM = new Set([
  "A reviewer never reviews a PR it implemented.",
  "`AT CAP`, `IDLE OK` — nothing to do on that row.",
  "`ready-to-merge` is added by a reviewer only — never an implementer, never you.",
]);
const MOVED_BLOCKS = [
  ["Shell traps", () => cut(fixtureText(), "## Shell traps\n", "\n## Phase 0 — shortlist")],
  ["the invariants' full statements", () => cut(fixtureText(), "## Invariants\n", "\n## Guards")],
  ["the tick rows' full text", () => cut(fixtureText(), "- `PULL #<N> …`", "\n**Tier guards under Pull.**")],
];

for (const [what, block] of MOVED_BLOCKS) {
  test(`${what}: every sentence is across references/ as often as it was said, and none is in SKILL.md`, () => {
    const was = counted(sentencesOf(block()));
    assert.ok(was.size >= 5, `${what} read as ${was.size} sentences — the fixture or the splitter is broken`);
    const refs = counted(referenceFiles().flatMap(sentencesOf));
    const skill = counted(sentencesOf(SKILL));
    const excused = new Set([...CHANGED, ...DELETED].map(([from]) => from));
    const lost = [];
    const stayed = [];
    for (const [s, n] of was) {
      if (excused.has(s)) continue;
      if ((refs.get(s) ?? 0) < n) lost.push(s);
      if ((skill.get(s) ?? 0) > 0 && !KEPT_VERBATIM.has(s)) stayed.push(s);
    }
    assert.deepEqual(lost, [], `sentences of ${what} the references lost`);
    assert.deepEqual(stayed, [], `sentences of ${what} SKILL.md still says`);
  });
}

test("SKILL.md's invariant for ready-to-merge carves out no PR the controller labels and merges itself", () => {
  const line = SKILL.split("\n").find((l) => l.startsWith("- `ready-to-merge` is added by a reviewer only"));
  assert.equal(line, "- `ready-to-merge` is added by a reviewer only — never an implementer, never you.");
});

// A one-line row is the rule's whole meaning for a controller that reads only
// SKILL.md: the qualifier the full row carries goes on the line too.
const rowLine = (name) => SKILL.split("\n").find((l) => l.startsWith(`- ${name} — `));

test("the MAIN-CHECKOUT-UNKNOWN row keeps the exception to never recording over it", () => {
  const line = rowLine("`MAIN-CHECKOUT-UNKNOWN …`");
  assert.match(line, Pin.phrase("never `--record` over it unless the line itself says re-record"));
});

test("the SETTLE row sends the controller to the report wake, which does the work a bare settle does not", () => {
  const line = rowLine("`SETTLE <member> (report on disk …)`");
  assert.match(line, Pin.phrase("run that member's report wake from the wake table"));
});

test("the DISPATCH fix-pr row names the next suffix when the member name is already on record", () => {
  const line = rowLine("`DISPATCH fix-pr PR#<M> …`");
  assert.match(line, Pin.phrase("`ledger.mjs dispatch <M> fix-pr-<M>` (the next suffix when that name is already on record)"));
});
