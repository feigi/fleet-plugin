// #258. The dictated refuter prompt orders filesystem writes — "compile it, run
// the test, apply the mutation" — and named no location. Three measured
// instances: a refuter's mutation matrix collided with a sibling's in a shared
// scratchpad; a probe built a throwaway git repo at the maintainer's checkout
// root while its own report claimed a different path; and a fixture's `cd`
// silently failed, leaving the following `git` commands running in the live
// checkout, where they committed an uncommitted settings.json edit.
//
// A fourth measured instance is deliberately NOT cited above: fix-appliers on
// different PRs colliding on `unv1`/`unv2`/`unv7`/`unv11`, because finding ids
// restart at 1 every review. The clause pinned below binds only the REFUTER's
// own writes — it opens "Everything you write" — and #258 is refuter-shaped, so
// a fix-applier's own scratch path is out of scope. Citing that failure as
// motivation here would claim coverage these pins do not have.
//
// The instruction is quoted VERBATIM in two documents — the fix-applier's
// member prompt (its agent body's dispatch block), and review-and-fix.md step 2 — and neither carried
// a scratch clause. A fix added to only one is the one that does not reach
// whichever path a given caller takes, so both slices are pinned here.
//
// THE CEILING, same as fleet-tick-prose.test.mjs and issue-tracker-prose.test.mjs:
// these are PRESENCE pins over a bounded slice. Every one is a single regex —
// one contiguous span, or `.{0,40}` joins between anchors — so text spliced
// INSIDE a pinned clause reddens them (measured both ways). What they still
// cannot catch is a WHOLE NEW sentence appended AFTER the clause that carves out
// an exception: nothing pins the clause's neighbourhood. A reflow of the same
// words (line wraps, `**bold**` moved) stays green by design — the words are
// what is pinned, not their layout.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { Pin } from "./support/prose-pin.mjs";
import { memberPrompt } from "./support/render-brief.mjs";

const REPO = join(import.meta.dirname, "..", "plugin");
const FIX_APPLIER = () => memberPrompt("fix-applier", "review");
const REVIEW_AND_FIX = Pin.file(join(REPO, "commands", "review-and-fix.md"));

// The fix-applier member prompt's copy sits inside a nested `> ` blockquote, so a hard
// wrap can land INSIDE a phrase with the quote gutter, not whitespace, at the
// break — `\s+` does not span it, `>` is not whitespace. Strip the gutter per
// line and rejoin with a single space, which restores exactly the original
// inter-word space at a wrap point (markdown only ever wraps AT one). Harmless
// on review-and-fix.md's copy, which carries no `>` prefix to strip.
function stripQuoteGutter(text) {
  return text
    .split("\n")
    .map((l) => l.replace(/^(>\s?)+/, ""))
    .join(" ");
}

const runTeamPrompt = () =>
  stripQuoteGutter(
    Pin.of(FIX_APPLIER(), "the fix-applier member prompt").between("Try to REFUTE this finding", "Survives → apply it, with one hold", "the fix-applier member prompt").text,
  );
const reviewAndFixPrompt = () =>
  stripQuoteGutter(
    REVIEW_AND_FIX.between(
      "Try to REFUTE this finding",
      "That last clause is the whole mechanism",
      "review-and-fix.md",
    ).text,
  );

for (const [name, getPrompt] of [
  ["the fix-applier member prompt", runTeamPrompt],
  ["review-and-fix.md", reviewAndFixPrompt],
]) {
  // `\s+` between every word, never a literal space — a wrap point can land
  // INSIDE a pinned phrase, not just between clauses, and dropped this whole
  // group to 4/8 the first time it was measured (see the mutation-test note
  // at the top of this file). The words are pinned, not the exact bytes.
  test(`${name}: refuter prompt names a two-level scratch path and forbids checkout writes`, () => {
    const prompt = getPrompt();
    // ONE contiguous span, not two independent `assert.match` calls. Two
    // regexes with no bound on the gap between them let a spliced sentence
    // carve an exception INTO the write-ban and stay 8/8 green — measured on
    // this exact pair, and the same defect PR #488 fixed in
    // finisher-pin-race-prose.test.mjs. The real gap here is `; the `, so
    // pinning it costs nothing and closes the splice.
    assert.match(
      prompt,
      /`<scratch>\/pr<N>\/<finding>\/`\s+and\s+nowhere\s+else;\s+the\s+checkout\s+and\s+any\s+worktree\s+are\s+never\s+write\s+targets/,
      "the scratch-path clause is broken — either the two-level path is gone (a refuter falls back to a generic name and collides with a sibling, or with a fix-applier on another PR, since finding ids restart at 1 every review), or the write ban is gone, or a sentence was spliced BETWEEN them carving out an exception",
    );
  });

  test(`${name}: refuter prompt still permits reading the PR at a pinned ref`, () => {
    assert.match(
      getPrompt(),
      /`git\s+show`\/`git\s+archive`\s+at\s+a\s+pinned\s+ref\s+read\s+fine\s+anywhere/,
      "the write ban reads as a blanket ban — a refuter that cannot read the PR's own object store cannot verify anything",
    );
  });

  test(`${name}: refuter prompt chains cd into the git command, never semicolon`, () => {
    assert.match(
      getPrompt(),
      /cd\s+"\$D"\s+&&\s+git\s+….{0,40}never.{0,40}cd\s+"\$D";\s+git\s+…/s,
      'no cd-chaining rule — a fixture\'s silently failed `cd` can leave a `git` command running in the checkout, the actual failure during the PR #488 run',
    );
  });

  test(`${name}: refuter prompt requires a toplevel assertion around git init/commit, including the realpath remedy for a symlinked parent`, () => {
    assert.match(
      getPrompt(),
      /`git\s+rev-parse\s+--show-toplevel`.{0,40}before\s+`git\s+init`\s+it\s+must\s+NOT\s+resolve\s+to\s+the\s+host\s+repository.{0,40}`fatal:\s+not\s+a\s+git\s+repository`.{0,40}usual\s+pass.{0,80}outer\s+repository\s+whose\s+ignore\s+rules\s+cover\s+your\s+scratch\s+dir.{0,40}before\s+any\s+`git\s+commit`\s+it\s+must\s+resolve\s+to\s+your\s+scratch\s+path.{0,80}forgotten\s+`git\s+init`.{0,80}compare\s+resolved\s+forms.{0,60}realpath/s,
      "no toplevel assertion around git init/commit, or the realpath remedy for a symlinked parent is gone — the observed failure is the agent BELIEVING it is already in scratch and being wrong, which naming a path alone does not catch. Both halves are pinned because they have OPPOSITE expected outcomes: a single `resolves to your scratch path` guard is unsatisfiable before `git init` (a fresh scratch dir has no toplevel and exits 128), and a guard that cannot pass on the clean path gets ignored",
    );
  });
}

// #1150. The clause above names `<scratch>/pr<N>/<finding>/` inside the
// instruction the REFUTER reads, which left the refuter to resolve it — a
// child deriving its own path. The ruling is that the parent assigns it: the
// fix-applier resolves the placeholder to an absolute path (its own `pr<N>`,
// the finding's id) and writes that path into the refuter's prompt. That
// clause sits in the lead-in the FIX-APPLIER reads, ahead of the quoted
// instruction, so it is sliced from the dispatch line to the instruction's
// opening words — both copies, one phrase, for this file's two-copies reason.
const SUBSTITUTION =
  "with one substitution: resolve `<scratch>/pr<N>/<finding>/` in it to an absolute path under your own run root — `mktemp -d` once per round for `<scratch>/pr<N>/fix-XXXXXXXX/`, never bare `pr<N>`, since finding ids restart at 1 each round too — and write that absolute path into the refuter's prompt in its place; a refuter never derives its own path";
for (const [name, getLeadIn] of [
  ["the fix-applier member prompt", () => stripQuoteGutter(Pin.of(FIX_APPLIER(), "the fix-applier member prompt").between("In scope → dispatch ONE refuter", "Try to REFUTE this finding", "the fix-applier member prompt").text)],
  ["review-and-fix.md", () => REVIEW_AND_FIX.between("In scope → dispatch one refuter", "Try to REFUTE this finding", "review-and-fix.md").text],
]) {
  test(`${name}: the fix-applier resolves the refuter's scratch path to an absolute one and writes it into the refuter's prompt`, () => {
    assert.match(
      getLeadIn(),
      Pin.phrase(SUBSTITUTION),
      "the fix-applier is no longer told to resolve `<scratch>/pr<N>/<finding>/` to an absolute path of its own and write it into the refuter's prompt — the refuter is back to deriving its own path from a placeholder",
    );
  });
}

// The copy a refuter measures in is built by one script, and the fix-applier
// writes the whole command into the refuter's prompt. Both copies of the
// instruction carry the command, the rule that a non-zero exit is no usable
// run, and the lead-in the fix-applier reads carries the substitution that
// makes the command absolute. PRESENCE pins, one contiguous span each.
const COPY_COMMAND =
  "`cd <abs-path> && ~/.omp/plugins/node_modules/@feigi/fleet-ctl/scripts/fleet-run measure-copy.mjs --worktree <abs-path> --pin <head> --dest <scratch>/pr<N>/<finding>/copy --pr <N> --scratch <scratch>`";
const NO_USABLE_RUN = "Any non-zero exit is no usable run: inconclusive, never a kill, and `refuted` stays true.";
const COPY_LEAD_IN =
  "and write the copy command in it the same way, as one absolute command: `<abs-path>` is your own worktree, `<head>` the review file's `head`, `<scratch>` the scratch directory your brief names and `<N>` the PR number";
const COPY_LEAD_IN_REVIEW_AND_FIX =
  "write the copy command in the same way — `<abs-path>` your own worktree, `<head>` the review file's `head`, the rest resolved likewise";

for (const [name, getPrompt] of [
  ["the fix-applier member prompt", runTeamPrompt],
  ["review-and-fix.md", reviewAndFixPrompt],
]) {
  test(`${name}: the refuter instruction carries the copy command, builds nothing for a refuter that only reads, and calls a non-zero exit no usable run`, () => {
    const prompt = getPrompt();
    assert.match(prompt, Pin.phrase(COPY_COMMAND), "the refuter instruction no longer carries the command that builds its own copy");
    assert.match(prompt, Pin.phrase(NO_USABLE_RUN), "the refuter instruction no longer says a copy that did not build is no usable run");
    assert.match(prompt, Pin.phrase("Never make a copy by hand, and a refuter that only reads builds none."));
    assert.match(prompt, Pin.phrase("run it as ONE blocking foreground command with a command deadline of 3600 seconds"), "the Install step's minutes of runtime are no longer allowed for");
    assert.match(prompt, Pin.phrase("each `--dest` another new directory under `<scratch>/pr<N>/<finding>/`"), "a further copy no longer names its own destination under the finding's directory");
  });
}

test("the fix-applier member prompt tells the fix-applier to write the copy command in absolute, with its worktree, the review file's head and the scratch", () => {
  const lead = stripQuoteGutter(Pin.of(FIX_APPLIER(), "the fix-applier member prompt").between("In scope → dispatch ONE refuter", "Try to REFUTE this finding", "the fix-applier member prompt").text);
  assert.match(lead, Pin.phrase(COPY_LEAD_IN));
});

test("review-and-fix.md step 2 tells the fix-applier to write the copy command in absolute, with its worktree, the review file's head and the scratch", () => {
  const lead = REVIEW_AND_FIX.between("In scope → dispatch one refuter", "Try to REFUTE this finding", "review-and-fix.md").text;
  assert.match(lead, Pin.phrase(COPY_LEAD_IN_REVIEW_AND_FIX));
});

test("review-and-fix.md's last numbered step runs the root sweep standalone, and under the fleet runs no eviction step", () => {
  const step = REVIEW_AND_FIX.between("7. **Standalone, as the last step, run the root sweep:**", "## The review result file", "review-and-fix.md").text;
  assert.match(step, Pin.phrase("`~/.omp/plugins/node_modules/@feigi/fleet-ctl/scripts/fleet-run reclaim-scratch.mjs --root <scratch> --apply`"));
  assert.match(step, Pin.phrase("With no ledger it refuses and evicts nothing"));
  assert.match(step, Pin.phrase("Under the fleet run no eviction step: the tick runs the sweep."));
});

test("the fix-applier body builds its own mutation copy with the script, pinned to its own commit and inside its round root, and makes no pr<N>/mutate/", () => {
  const body = stripQuoteGutter(FIX_APPLIER());
  assert.match(body, Pin.phrase("**Every kind of dispatch makes its round root before its first copy**: `mktemp -d` once per round for `<scratch>/pr<N>/fix-XXXXXXXX/`"));
  assert.match(body, Pin.phrase("fleet-run measure-copy.mjs --worktree <abs-path> --pin <your commit> --dest <round root>/mutate-<k> --pr <pr> --scratch <scratch>"));
  assert.match(body, Pin.phrase("a copy at a later commit is another new directory"));
  assert.match(body, Pin.phrase("never make `<scratch>/pr<N>/mutate/`"));
  assert.match(body, Pin.phrase("run no eviction step"));
  assert.doesNotMatch(body, /mutate a copy under\s+`<scratch>\/pr<N>\/mutate\/`/, "the fix-applier is told to mutate in pr<N>/mutate/ again");
});
