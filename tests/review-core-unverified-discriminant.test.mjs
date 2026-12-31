import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { stripComments } from "./support/strip-comments.mjs";
import { Pin } from "./support/prose-pin.mjs";
import { verdictFor, resumeFor } from "../plugin/scripts/review-core.mjs";

// The band `unverified` had two producers and one shape. A finding given a
// budget of 0 refuters skips the adversarial pass, and a
// finding whose refuters were all dispatched and all died reaches the same band
// with the same empty vote list — so a consumer read "nothing looked, on
// purpose" and "nothing looked, by accident" off byte-identical objects (#591).
//
// Nothing in this suite could see that: both shapes were produced inside the
// verify closure, which no test can reach, and the two were equal anyway, so
// even a test that reached them would have had nothing to assert a difference
// against. This file is that missing eye — it drives BOTH shapes and asserts
// they differ.
//
// Pins that read source read CODE, not SOURCE: `stripComments` exists because
// pins in this directory were measured vacuous against a field commented out
// (see strip-comments.mjs), and a pin written against raw source passes with
// the thing it pins dead.
const REPO = join(import.meta.dirname, "..", "plugin");
const SOURCE = readFileSync(join(REPO, "scripts", "review-core.mjs"), "utf8");
const CODE = stripComments(SOURCE);

// --- the discriminant -----------------------------------------------------

// #591's case, and the only assertion that would have caught the defect: both
// calls are the `unverified` band, both carry no surviving vote, and a consumer
// must still be able to tell them apart from the payload alone.
test("a policy skip and a crash reach the same band and differ on refutersDispatched", () => {
  const skipped = verdictFor(0, []);
  const crashed = verdictFor(2, [null, null]);

  assert.equal(skipped.verdict, "unverified", "a band with 0 refuters budgeted is not unverified");
  assert.equal(crashed.verdict, "unverified", "every refuter died and the finding did not land in unverified");

  // The vote list is what a consumer had BEFORE this field, and it is equal on
  // both — pinned here so the discriminant cannot quietly become "read the
  // votes", which is the read that could not tell them apart.
  assert.deepEqual(skipped.votes, [], "a policy skip carries votes that were never cast");
  assert.deepEqual(crashed.votes, [], "a crashed refuter left a vote behind — `votes` no longer filters the dead");

  assert.equal(skipped.refutersDispatched, 0, "a policy skip reports refuters it never dispatched");
  assert.ok(
    crashed.refutersDispatched > 0,
    "a finding whose refuters all crashed reports none dispatched — indistinguishable from a policy skip again (#591)",
  );
  assert.notDeepEqual(
    skipped,
    crashed,
    "the two populations are byte-identical again — this is the defect #591 fixed, restored",
  );
});

// The other half, and the one a suite of only-crashed fixtures would not pin:
// what this must still ACCEPT. Routing both `unverified` producers through one
// function is a restructure, and a restructure that changed the majority rule
// would pass every assertion above while silently re-banding real findings.
test("the majority rule survives the extraction — a live vote list still bands as it did", () => {
  const yes = { refuted: false };
  const no = { refuted: true };

  assert.equal(verdictFor(2, [yes, yes]).verdict, "survived", "an unrefuted finding no longer survives");
  assert.equal(verdictFor(2, [no, no]).verdict, "refuted", "a unanimously refuted finding no longer refutes");
  // The tie is `refuted * 2 >= live.length`, so a 1-1 split refutes. Pinned
  // because it is the branch an inverted comparison keeps green on every other
  // input, and because it is the one the controller is told to read the votes
  // on rather than the band.
  assert.equal(verdictFor(2, [yes, no]).verdict, "refuted", "a 1-1 split no longer refutes");
  // A dead refuter alongside live ones is filtered, so it neither votes nor
  // changes the denominator: one live unrefuted vote out of two dispatched is
  // survived, not a tie.
  assert.equal(verdictFor(2, [yes, null]).verdict, "survived", "a crashed refuter is being counted as a vote");
  assert.equal(
    verdictFor(3, [yes, null]).refutersDispatched,
    3,
    "refutersDispatched reports the surviving votes rather than the dispatch — the count that makes a crash visible",
  );
});

// --- the resume path ------------------------------------------------------

// A crash-heavy `unverified` is DEFERRED: omp's eval has no cached-replay
// mechanism (ADR 0004/0005, #1349 gap 1), so a relaunch re-dispatches every
// agent() live rather than resuming only the calls that died — the response
// is defer, reported and not acted on. That was true before this ticket and
// was written down nowhere a reader of the result would meet it.
test("the returned object carries resume alongside the three bands", () => {
  const tail = CODE.slice(CODE.lastIndexOf("return {"));
  for (const key of ["survived", "refuted", "unverified"]) {
    assert.match(tail, new RegExp(`\\b${key}\\b`), `the return no longer surfaces ${key} — an existing consumer just broke`);
  }
  assert.match(tail, /\bresume\b/, "the return never surfaces resume — the recovery path dies in the script (#591)");
  assert.match(
    CODE,
    /reported, not acted on/,
    "the resume string no longer tells the reader what to do with a crashed population — omp has no cached-replay mechanism, so the instruction is defer, not relaunch",
  );
});

// The field being present is not the field being right. This drives the real
// classification over both populations of the band — the half `resume` exists
// for and the half it must stay quiet on — because a source-text pin on the
// predicate that separates them passes against its own deletion: measured while
// the filter was still inline at the report block, deleting it left this file's
// tests green.
test("the crash population is the dispatched-refuter half of unverified, and only it arms resume", () => {
  const skipped = { severity: "suggestion", verdict: "unverified", votes: [], refutersDispatched: 0 };
  const crashed = { severity: "critical", verdict: "unverified", votes: [], refutersDispatched: 2 };

  // A suggestion its refuter decided is dispatched and in the band too.
  const decided = { severity: "suggestion", verdict: "unverified", suggestionVerdict: "refuted", votes: [{ refuted: true }], refutersDispatched: 1, refutersInconclusive: 0 };
  const quiet = resumeFor([skipped, decided]);
  assert.deepEqual(quiet.crashed, [], "a policy skip or a decided suggestion counts as a crashed refuter");
  assert.equal(quiet.resume, null, "a run where nothing died is told to relaunch — the instruction is boilerplate, not a signal");

  const armed = resumeFor([skipped, crashed]);
  assert.deepEqual(armed.crashed, [crashed], "the crash population no longer separates a dead refuter from a policy skip (#591)");
  assert.match(
    armed.resume,
    /reported, not acted on/,
    "refuters died and the payload names no way to recover them — the findings nobody looked at get deferred instead",
  );

  // The classification above is reachable from a test whether or not the report
  // block still calls it, so the call is pinned too — dropping the call is the
  // mutation this file stayed green against.
  assert.match(
    CODE,
    /const \{ crashed, resume \} = resumeFor\(unverified\);/,
    "the report no longer derives its crash population and resume from resumeFor (#591)",
  );
});

// --- the reading rules ----------------------------------------------------

// The rule that saves a reader — a finding whose refuters ran and crashed
// always defers — predates the field it can now be checked against, and it
// lived in more than one file. A rule re-expressed in one copy and left resting
// on the reader in the other is the defect moved, not fixed.
const RULE_FILES = [
  ["commands/review-and-fix.md", "A finding in `unverified` with no `suggestionVerdict`", "Only a finding its refuters decided"],
  ["agents/fleet-fix-applier.agent.md", "Apply `survived` findings. A finding in `unverified`", "Severity records how much"],
];

for (const [rel, from, to] of RULE_FILES) {
  test(`${rel}'s crashed-refuter rule cites the discriminant`, () => {
    const doc = readFileSync(join(REPO, rel), "utf8");
    const rule = Pin.of(doc, "doc").between(from, to, rel).text;
    assert.match(
      rule,
      Pin.phrase("refutersDispatched"),
      `${rel} still asks the reader to remember which population a finding is in — the rule names no field to check (#591)`,
    );
  });
}

// The controller is the other reader, and it meets the return shape rather than
// the apply rule. A field nobody is told to read is a field nobody reads. Each
// digest field in full is references/reviewers.md's, which SKILL.md's digest
// reading points at.
test("run-team's digest reading documents the discriminant and the resume path", () => {
  const doc = readFileSync(join(REPO, "skills/run-team/references/reviewers.md"), "utf8");
  const shape = Pin.of(doc, "doc").between("**`testEnvironment` says what the review's shared test run is evidence about**", "**`dimensionsRun` is the dispatch", "run-team/references/reviewers.md").text;
  assert.match(shape, Pin.phrase("refutersDispatched"), "run-team/references/reviewers.md reads a digest whose two unverified populations still read alike");
  assert.match(shape, Pin.phrase("resume"), "run-team/references/reviewers.md reads the crashed band without the recovery it has");
});
