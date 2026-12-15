// pr-cost.mjs: the merged-state read of the PRs created in a window, as the cost report uses it — `readPrs` slicing
// the window below GitHub's search cap, and `listPrSlice` reading each slice through a stub `gh` that answers as
// GitHub's search would (tests/support/gh-pr-search.mjs).
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { tempDir } from "./support/temp-dir.mjs";
import { writeExecStub } from "./support/exec-stub.mjs";
import { SEARCH_STUB_SRC } from "./support/gh-pr-search.mjs";
import { PrListIncomplete, WINDOW_START, readPrs } from "../plugin/scripts/pr-cost.mjs";

const MODULE = fileURLToPath(new URL("../plugin/scripts/pr-cost.mjs", import.meta.url));

// `listPrSlice(created)` run in a child whose PATH holds a stub `gh`: the stub answers from `prs`, can hang or fail,
// and records the GIT_DIR it saw. Returns the child and the slice it read, as JSON.
function listSlice(prs, created, env = {}) {
  const dir = tempDir("pr-cost-");
  writeExecStub(join(dir, "gh"), `#!/usr/bin/env node
const fs = require("node:fs");
${SEARCH_STUB_SRC}
const args = process.argv.slice(2);
fs.writeFileSync(${JSON.stringify(join(dir, "gitdir"))}, process.env.GIT_DIR ?? "unset");
if (process.env.FIXTURE_HANG_S) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, Number(process.env.FIXTURE_HANG_S) * 1000);
if (process.env.FIXTURE_FAIL) { process.stderr.write("gh stub: refused"); process.exit(1); }
process.stdout.write(JSON.stringify(searchPrs(${JSON.stringify(prs)}, args, FIRST_DAY)));
`);
  const r = spawnSync(process.execPath, ["--input-type=module", "-e",
    `import { listPrSlice } from ${JSON.stringify(MODULE)};\nprocess.stdout.write(JSON.stringify(listPrSlice(${JSON.stringify(created)})));`], {
    encoding: "utf8", env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, ...env },
  });
  return { ...r, dir };
}

test("listPrSlice: the rows of one created: window, as gh answers them", () => {
  const prs = [{ number: 1, state: "MERGED", mergedAt: "2026-10-04T00:00:00Z", createdAt: "2026-10-04T08:00:00Z" }, { number: 2, state: "OPEN", mergedAt: null, createdAt: "2026-10-09T08:00:00Z" }];
  const r = listSlice(prs, `${WINDOW_START}..2026-10-05`);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout).map((p) => p.number), [1]);
});

test("listPrSlice: a failed gh is an error naming the exit, never an empty slice", () => {
  const r = listSlice([], `>=${WINDOW_START}`, { FIXTURE_FAIL: "1" });
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /gh pr list failed: exit 1/);
  assert.equal(r.stdout, "");
});

// Each slice's read is bounded: FIXTURE_HANG_S stalls the stub before it answers, and under a 1 s PR_COST_GH_TIMEOUT a
// read that lost its bound would wait the 30 s out and read the slice whole, which the refusal below is not.
test("listPrSlice: a gh pr list that never answers fails at the bound, naming ETIMEDOUT", () => {
  const r = listSlice([], `>=${WINDOW_START}`, { FIXTURE_HANG_S: "30", PR_COST_GH_TIMEOUT: "1" });
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /gh pr list failed: ETIMEDOUT/);
});

test("listPrSlice: a gh pr list that answers slowly, inside the bound, is read as usual", () => {
  const r = listSlice([{ number: 7, state: "OPEN", mergedAt: null }], `>=${WINDOW_START}`, { FIXTURE_HANG_S: "2", PR_COST_GH_TIMEOUT: "10" });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout).map((p) => p.number), [7]);
});

test("an ambient GIT_DIR does not reach the gh child that reads merged state", () => {
  const r = listSlice([], `>=${WINDOW_START}`, { GIT_DIR: "/elsewhere/.git" });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(readFileSync(join(r.dir, "gitdir"), "utf8"), "unset");
  // The stub does echo an injected GIT_DIR back when it is not scrubbed.
  const probe = spawnSync(join(r.dir, "gh"), ["pr", "list"], { env: { ...process.env, GIT_DIR: "probe" } });
  assert.equal(probe.status, 0);
  assert.equal(readFileSync(join(r.dir, "gitdir"), "utf8"), "probe");
});

test("readPrs: a full slice is halved by day until every slice is short, the top one open-ended, and each PR kept once", () => {
  const rows = [3, 4, 5, 6, 6].map((d, i) => ({ number: 100 + i, state: "MERGED", mergedAt: null, day: `2026-10-0${d}` }));
  // #100 again on a later day, so two slices both list it: it is kept once.
  rows.push({ ...rows[0], day: "2026-10-05" });
  const calls = [];
  // A search that answers at most `cap` rows, as GitHub's does.
  const listAt = (cap) => (created) => {
    calls.push(created);
    const [lo, hi] = created.startsWith(">=") ? [created.slice(2), "9999"] : created.split("..");
    return rows.filter((r) => r.day >= lo && r.day <= hi).slice(0, cap);
  };
  assert.deepEqual(readPrs(listAt(3), { windowStart: "2026-10-03", today: "2026-10-06", limit: 3 }).map((p) => p.number).sort(), [100, 101, 102, 103, 104]);
  assert.equal(calls[0], ">=2026-10-03");
  assert.equal(calls.at(-1), ">=2026-10-06", "the slice that reaches today stays open-ended");
  assert.equal(new Set(calls).size, calls.length);
  // A day that is still full at the cap is the one refusal.
  assert.throws(() => readPrs(listAt(2), { windowStart: "2026-10-03", today: "2026-10-06", limit: 2 }), PrListIncomplete);
  // A slice that fills the cap on a day after `today` (a clock behind GitHub's) cannot be split either.
  assert.throws(() => readPrs(() => [{ number: 1, state: "OPEN" }], { windowStart: "2026-10-03", today: "2026-10-01", limit: 1 }), PrListIncomplete);
});

test("readPrs: when a bounded slice is itself full, the short slices tile the window by day with no overlap", () => {
  const rows = [3, 3, 4, 4, 5, 6].map((d, i) => ({ number: 200 + i, state: "MERGED", mergedAt: null, day: `2026-10-0${d}` }));
  const leaves = [];
  const list = (created) => {
    const [lo, hi] = created.startsWith(">=") ? [created.slice(2), "9999-12-31"] : created.split("..");
    const hit = rows.filter((r) => r.day >= lo && r.day <= hi);
    if (hit.length < 3) leaves.push([lo, hi]);
    return hit.slice(0, 3);
  };
  assert.deepEqual(readPrs(list, { windowStart: "2026-10-03", today: "2026-10-06", limit: 3 }).map((p) => p.number).sort(), [200, 201, 202, 203, 204, 205]);
  leaves.sort((a, b) => (a[0] < b[0] ? -1 : 1));
  assert.equal(leaves[0][0], "2026-10-03");
  assert.equal(leaves.at(-1)[1], "9999-12-31", "the top slice stays open-ended");
  for (let i = 1; i < leaves.length; i++) {
    assert.equal(leaves[i][0], new Date(Date.parse(leaves[i - 1][1]) + 86_400_000).toISOString().slice(0, 10), `${leaves[i - 1]} and ${leaves[i]} are not adjacent and disjoint`);
  }
});

