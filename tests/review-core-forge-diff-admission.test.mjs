import { test } from "node:test";
import assert from "node:assert/strict";
import { admitForgeDiff, readRules, selectDimensions, snapshotMissing, usableDiff, DEFAULT_DIMENSIONS, runReview } from "../plugin/scripts/review-core.mjs";
import { scriptedHost, SNAP as HOST_SNAP, ARGS, pipeline, parallel, review, finding, vote } from "./support/review-host-fixture.mjs";

// The forge's diff (`gh pr diff`) and file list (`diff-stats.mjs --pr`) describe
// the forge's current PR head. `snapshotMissing` compares the snapshot head with
// `refHead` only, which is read over git transport; with that read empty the
// compare is skipped and `prHead` (the PR object's head, read over the forge
// API) is the only evidence left. `admitForgeDiff` decides, per row of the
// truth table below, whether the forge diff and file list reach a prompt.
//
//   refHead  | prHead vs head | outcome
//   present, matches  | any     | accepted; prHead ignored (it can lag the ref)
//   present, differs  | any     | refused by snapshotMissing
//   absent            | absent  | accepted, head check skipped
//   absent            | matches | accepted on the PR head
//   absent            | differs| withheld: no diff path, no file list

const HEAD = "abc1234" + "0".repeat(33);
const OTHER = "9e8ee3d" + "0".repeat(33);
const PREFIX = "/scr/pr7/run-";
const ROOT = HOST_SNAP.runRoot;
const DIFF = `${ROOT}/pr.diff`;
const PATHS = { files: 1, loc: 5, docsOnly: false, hasSrc: true, hasTests: false, hasConfig: false, profile: "single-file", paths: [{ path: "a.js", loc: 5 }] };

// The snapshot as `runReview` hands it on, already normalized (lower case, trimmed).
const snapOf = (heads) => ({
  ...HOST_SNAP,
  head: HEAD,
  path: `${ROOT}/snapshot-tree`,
  diffPath: DIFF,
  diffLines: 40,
  diffStats: JSON.stringify(PATHS),
  ...heads,
});

const NO_FILE_LIST_CLAIM = /touched exactly these files and no others/;

// What every consumer is handed: the admission, then the read rules built from it.
const rulesOf = (snap) => {
  const admitted = admitForgeDiff(snap);
  return { admitted, rules: readRules(admitted.diffPath, admitted.stats, snap) };
};

function assertAccepted(snap, headCheck, why) {
  const { admitted, rules } = rulesOf(snap);
  assert.equal(admitted.headCheck, headCheck, why);
  assert.equal(admitted.diffPath, DIFF, `${why}: the diff path was dropped`);
  assert.deepEqual(admitted.stats, PATHS, `${why}: the file list was dropped`);
  assert.ok(rules.includes(DIFF), `${why}: the read rules do not name the diff`);
}

function assertWithheld(snap, why) {
  const { admitted, rules } = rulesOf(snap);
  assert.equal(admitted.headCheck, "withheld", why);
  assert.equal(admitted.diffPath, null, `${why}: the diff path survived`);
  assert.equal(admitted.stats, null, `${why}: the file list survived`);
  assert.ok(!rules.includes(DIFF), `${why}: the read rules name the diff path`);
  assert.doesNotMatch(rules, NO_FILE_LIST_CLAIM, `${why}: the read rules claim a complete file list`);
  assert.doesNotMatch(rules, /REJECTED/, `${why}: withholding is not the empty-or-uncounted rejection`);
  assert.doesNotMatch(rules, /a\.js/, `${why}: the forge's file list leaked into the read rules`);
  assert.match(rules, /Locate the files your\s+dimension covers by searching the snapshot/, `${why}: no snapshot-search read rules`);
}

// Row 1
test("refHead matching head: diff and file list accepted, a differing prHead ignored", () => {
  for (const prHead of [undefined, "", HEAD, OTHER]) {
    const snap = snapOf({ refHead: HEAD, prHead });
    assert.equal(snapshotMissing(snap, PREFIX), null);
    assertAccepted(snap, "ref", `prHead=${JSON.stringify(prHead)}`);
  }
});

// Row 2
test("refHead differing from head is still refused by snapshotMissing, whatever prHead says", () => {
  for (const prHead of [undefined, HEAD, OTHER]) {
    const reason = snapshotMissing(snapOf({ refHead: OTHER, prHead }), PREFIX);
    assert.match(reason, /refusing to review a commit that is not the PR/);
  }
});

// Row 3
test("refHead and prHead both absent: diff accepted if captured, head check skipped", () => {
  for (const heads of [{}, { refHead: "", prHead: "" }, { refHead: undefined, prHead: "" }]) {
    assertAccepted(snapOf(heads), "skipped", JSON.stringify(heads));
  }
  // Nothing captured is still nothing captured, and not a withholding.
  const bare = rulesOf(snapOf({ diffPath: undefined, diffLines: undefined, diffStats: undefined }));
  assert.equal(bare.admitted.headCheck, "skipped");
  assert.equal(bare.admitted.diffPath, null);
  assert.equal(bare.admitted.stats, null);
});

// Row 4
test("refHead absent, prHead matching head: diff and file list accepted on the PR head", () => {
  assertAccepted(snapOf({ prHead: HEAD }), "pr", "full sha");
  assertAccepted(snapOf({ refHead: "", prHead: HEAD }), "pr", "empty refHead");
});

// Row 5
test("refHead absent, prHead differing from head: diff and file list withheld", () => {
  assertWithheld(snapOf({ prHead: OTHER }), "full sha");
  assertWithheld(snapOf({ refHead: "", prHead: OTHER }), "empty refHead");
  // The withholding does not depend on a diff having been captured: the file
  // list alone is forge-sourced too.
  assertWithheld(snapOf({ prHead: OTHER, diffPath: undefined, diffLines: undefined }), "no diff captured");
  assertWithheld(snapOf({ prHead: OTHER, diffStats: undefined }), "no file list captured");
});

// Prefix tolerance, both directions, and the refusal of a different sha of any length.
test("the prHead compare is prefix-tolerant in both directions and no wider", () => {
  assertAccepted(snapOf({ prHead: HEAD.slice(0, 7) }), "pr", "abbreviated prHead");
  assertAccepted(snapOf({ head: HEAD.slice(0, 7), prHead: HEAD }), "pr", "abbreviated head");
  for (const [head, prHead] of [
    [HEAD, OTHER],
    [HEAD, OTHER.slice(0, 7)],
    [HEAD.slice(0, 7), OTHER],
    [HEAD.slice(0, 7), OTHER.slice(0, 7)],
    // One character past the shared prefix is a different commit.
    [HEAD, HEAD.slice(0, 7) + "f"],
  ]) {
    assertWithheld(snapOf({ head, prHead }), `head=${head.length} chars, prHead=${prHead.length} chars`);
  }
});

test("usableDiff stays free of any head check", () => {
  assert.equal(usableDiff(snapOf({ refHead: OTHER, prHead: OTHER })), DIFF);
});

// --- through runReview -----------------------------------------------------

const ALL = DEFAULT_DIMENSIONS.map((d) => d.key);

async function drive(snapFields, { dimensions, findings = [], statsProfile } = {}) {
  const snap = snapOf({ diffStats: JSON.stringify({ ...PATHS, ...(statsProfile ? { profile: statsProfile } : {}) }), ...snapFields });
  const script = { snapshot: [snap], "verify:correctness": [vote(false)] };
  for (const key of ALL) script[`review:${key}`] = [review(key === "correctness" ? findings : [])];
  const { host, prompts, calls } = scriptedHost(script);
  const logs = [];
  const args = { ...ARGS, dimensions };
  const out = await runReview({ ...host, log: (m) => logs.push(m), pipeline, parallel }, args);
  return { out, logs, prompts, calls };
}

const snapshotLine = (logs) => logs.find((l) => l.startsWith("snapshot "));
const dimensionsLine = (logs) => logs.find((l) => l.startsWith("dimensions "));

test("row 3's log line names the skipped head check", async () => {
  const { logs } = await drive({}, { dimensions: ["correctness"] });
  assert.match(snapshotLine(logs), /head ref \(absent\): head check SKIPPED/);
});

test("row 4: the diff reaches the specialist and the log says the PR head was used", async () => {
  const { logs, prompts } = await drive({ prHead: HEAD.slice(0, 9) }, { dimensions: ["correctness"] });
  const line = snapshotLine(logs);
  assert.doesNotMatch(line, /SKIPPED|WITHHELD/);
  assert.match(line, /head checked against the PR head instead/);
  assert.ok(prompts["review:correctness"][0].includes(DIFF), "the specialist was not given the diff");
});

test("row 5: the review runs, no prompt carries the diff or a file list, and the log names both heads", async () => {
  const { logs, prompts, calls } = await drive(
    { prHead: OTHER },
    { dimensions: ["correctness"], findings: [finding("critical")] },
  );
  const line = snapshotLine(logs);
  assert.doesNotMatch(line, /SKIPPED/);
  assert.match(line, /WITHHELD/);
  assert.ok(line.includes(`head ${HEAD} differs from prHead ${OTHER}`), line);
  assert.ok(logs.some((l) => l.startsWith("no diff — ") && l.includes("withheld")), "the diff decision is not logged as a withholding");
  assert.equal(calls["review:correctness"], 1, "a head skew must not refuse the review");
  assert.equal(calls["verify:correctness"], 2, "the refuter pair was not dispatched");
  for (const label of ["review:correctness", "verify:correctness"]) {
    for (const prompt of prompts[label]) {
      assert.ok(!prompt.includes(DIFF), `${label} prompt carries the diff path`);
      assert.doesNotMatch(prompt, NO_FILE_LIST_CLAIM, `${label} prompt claims a complete file list`);
      assert.doesNotMatch(prompt, /REJECTED/, `${label} prompt calls the diff rejected`);
      assert.match(prompt, /Locate the files your\s+dimension covers by searching the snapshot/, `${label} prompt lacks the snapshot-search read rules`);
    }
  }
});

test("row 1 through runReview: a lagging prHead does not withhold a diff the ref confirms", async () => {
  const { logs, prompts } = await drive({ refHead: HEAD, prHead: OTHER }, { dimensions: ["correctness"], findings: [finding("critical")] });
  assert.doesNotMatch(snapshotLine(logs), /WITHHELD|SKIPPED/);
  for (const label of ["review:correctness", "verify:correctness"])
    for (const prompt of prompts[label]) assert.ok(prompt.includes(DIFF), `${label} prompt lost the diff`);
});

test("row 5: withheld stats are an unknown profile, so an unset dimension list gets the full set", async () => {
  const { logs, calls } = await drive({ prHead: OTHER }, { dimensions: undefined, statsProfile: "single-file" });
  assert.match(dimensionsLine(logs), new RegExp(`^dimensions ${ALL.length}/${ALL.length} `));
  assert.match(dimensionsLine(logs), /profile unknown, full set/);
  assert.doesNotMatch(dimensionsLine(logs), /size tier/);
  for (const key of ALL) assert.equal(calls[`review:${key}`], 1, `${key} was not dispatched`);
});

test("control: the same single-file stats on a matching prHead do pick the size tier", async () => {
  const { logs } = await drive({ prHead: HEAD }, { dimensions: undefined, statsProfile: "single-file" });
  assert.match(dimensionsLine(logs), /profile=single-file/);
  assert.match(dimensionsLine(logs), /size tier/);
  assert.ok(selectDimensions(DEFAULT_DIMENSIONS, PATHS).length < ALL.length, "the fixture's stats no longer narrow the set — the control above proves nothing");
});

// An admitted row whose file list does not parse keeps its diff and runs as
// one that captured no file list — it neither throws nor drops the diff.
test("an unparseable file list on an admitted row is no file list: the diff is kept and the review runs", async () => {
  const admitted = admitForgeDiff(snapOf({ refHead: HEAD, diffStats: "{not json" }));
  assert.equal(admitted.headCheck, "ref");
  assert.equal(admitted.diffPath, DIFF, "an unparseable file list dropped the diff with it");
  assert.equal(admitted.stats, null, "an unparseable file list was handed on as one");
  const { logs, calls } = await drive({ diffStats: "{not json" }, { dimensions: undefined });
  assert.match(dimensionsLine(logs), /profile unknown, full set/);
  for (const key of ALL) assert.equal(calls[`review:${key}`], 1, `${key} was not dispatched`);
});
