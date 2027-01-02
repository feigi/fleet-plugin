// `reclaim-scratch.mjs`: the scratch root's steady-state reclaim. Every case
// runs the real script against a fixture root, a fixture ledger in a
// throwaway repository's `.fleet/`, and a `gh` stub on PATH that answers the
// GraphQL batch from a per-case table and logs every call. No case names a
// real scratch root: `--root` is the fixture repository's own scratch root
// under the fixture's HOME, which every run is given.

import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import {
  appendFileSync, chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync,
  symlinkSync, utimesSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { writeExecStub } from "./support/exec-stub.mjs";
import { gitIn, makeTree } from "./support/run-tree.mjs";
import { submodule } from "./support/git-layouts.mjs";
import { freshUnder } from "../plugin/scripts/reclaim-scratch.mjs";
import { scratchRoot } from "../plugin/scripts/fleet-dir.mjs";

const SCRIPT = fileURLToPath(new URL("../plugin/scripts/reclaim-scratch.mjs", import.meta.url));
const DAY = 24 * 60 * 60 * 1000;
const DARWIN = process.platform === "darwin";

// Answers every `n<N>:issueOrPullRequest` alias in the query from GH_STATES
// (number -> node, null for a number that names nothing, or `{error}` for a
// lookup GitHub failed), the way GitHub and gh do: every requested alias
// present, a null alias carrying a NOT_FOUND error at its path, and gh
// exiting 1 with the whole body whenever there is an error. GH_ERRORS adds
// errors of its own, GH_RAW replaces the body outright.
const GH_STUB = `#!${process.execPath}
const fs = require("fs");
if (process.argv[2] === "repo") {
  if (process.env.GH_NO_HOST) { process.stderr.write("no git remotes found\\n"); process.exit(1); }
  process.stdout.write('{"url":"https://ghe.example/o/r"}');
  process.exit(0);
}
fs.appendFileSync(process.env.GH_LOG, JSON.stringify(process.argv.slice(2)) + "\\n");
if (process.env.GH_ENV_LOG) fs.appendFileSync(process.env.GH_ENV_LOG, "GH_REPO=" + (process.env.GH_REPO ?? "<unset>") + "\\n");
if (process.env.GH_FAIL) { process.stderr.write("gh: could not reach api.github.com\\n"); process.exit(1); }
if (process.env.GH_RAW) { process.stdout.write(process.env.GH_RAW); process.exit(0); }
const q = process.argv.find((a) => a.startsWith("query="));
const states = JSON.parse(fs.readFileSync(process.env.GH_STATES, "utf8"));
const repo = {};
const errors = [];
for (const [, n] of q.matchAll(/n(\\d+):issueOrPullRequest/g)) {
  const v = states[n] ?? null;
  repo["n" + n] = v && v.error ? null : v;
  if (v === null) errors.push({ type: "NOT_FOUND", path: ["repository", "n" + n], message: "Could not resolve to an issue or pull request with the number of " + n + "." });
  else if (v.error) errors.push({ path: ["repository", "n" + n], ...v.error });
}
if (process.env.GH_ERRORS) errors.push(...JSON.parse(process.env.GH_ERRORS));
process.stdout.write(JSON.stringify(errors.length ? { data: { repository: repo }, errors } : { data: { repository: repo } }));
if (errors.length) { process.stderr.write("gh: " + errors[0].message + "\\n"); process.exit(1); }
`;

// A `chmod` with GNU's reach: a symlink given as an operand is dereferenced
// even under -R, as coreutils does and darwin's does not. Put ahead of the
// real one on PATH, it lets a darwin run see what a Linux run would.
const GNU_CHMOD = `#!/bin/sh
mode=
for a in "$@"; do
  case $a in
    -*) ;;
    *) if [ -z "$mode" ]; then mode=$a; elif [ -L "$a" ]; then /bin/chmod "$mode" "$a"; fi ;;
  esac
done
exec /bin/chmod "$@"
`;

const GIT_ENV = { ...process.env };
delete GIT_ENV.GIT_DIR;
delete GIT_ENV.GIT_WORK_TREE;

const PR = (state) => ({ __typename: "PullRequest", state });
const ISSUE = (state) => ({ __typename: "Issue", state });

// Owner rwx and darwin's user flags back on everything under `dir`, so the
// teardown can remove what a case left locked.
function unlock(dir) {
  spawnSync("sh", ["-c", 'chmod -R u+rwx "$1" 2>/dev/null; if command -v chflags >/dev/null; then find "$1" -type d -exec chflags nouchg,nouappnd {} ";" -exec chmod u+rwx {} ";" 2>/dev/null; chflags -R nouchg,nouappnd "$1" 2>/dev/null; fi; :', "sh", dir]);
}

function fixture(t, { layout = null } = {}) {
  const dir = layout === null ? realpathSync(mkdtempSync(join(tmpdir(), "reclaim-scratch-"))) : layout.root;
  t.after(() => {
    unlock(dir);
    rmSync(dir, { recursive: true, force: true });
  });
  const repo = layout === null ? join(dir, "repo") : layout.main;
  // The run's files: the checkout's own `.fleet/`, or a submodule's git dir's.
  const workspace = layout === null ? repo : layout.gitDir;
  mkdirSync(join(workspace, ".fleet"), { recursive: true });
  if (layout === null) {
    const g = spawnSync("git", ["init", "-q", repo], { env: GIT_ENV, encoding: "utf8" });
    assert.equal(g.status, 0, g.stderr);
  }
  const home = join(dir, "home");
  const root = scratchRoot({ cwd: repo, home });
  mkdirSync(root, { recursive: true });
  const bin = join(dir, "bin");
  mkdirSync(bin);
  writeExecStub(join(bin, "gh"), GH_STUB);
  const ghLog = join(dir, "gh.log");
  const statesFile = join(dir, "gh-states.json");
  writeFileSync(ghLog, "");
  writeFileSync(statesFile, "{}");
  const ledgerPath = join(workspace, ".fleet", "ledger.md");

  const f = {
    base: dir, repo, home, root, ledgerPath,
    states(table) {
      writeFileSync(statesFile, JSON.stringify(table));
    },
    // A ledger whose live tokens are `rows` (row lines, `- ` added) and
    // `dispatched` (`## Dispatched` entries).
    ledger(rows = [], dispatched = []) {
      writeFileSync(ledgerPath, [
        "# Fleet run ledger", "", "## Rows", "", ...rows.map((r) => `- ${r}`),
        "", "## Dispatched", "", ...dispatched.map((d) => `- ${d}`),
        "", "## Filed", "", "", "## Ruled", "", "",
      ].join("\n"));
    },
    // A file at `rel` under the root (directories made), aged `days`.
    file(rel, days = 0) {
      const p = join(root, rel);
      mkdirSync(dirname(p), { recursive: true });
      writeFileSync(p, "x");
      return f.age(p, days);
    },
    dir(rel, days = 0) {
      const p = join(root, rel);
      mkdirSync(p, { recursive: true });
      return f.age(p, days);
    },
    // Every node under `p`, and `p` itself, aged `days`.
    age(p, days) {
      const when = (Date.now() - days * DAY) / 1000;
      const walk = (q) => {
        if (lstatSync(q).isDirectory()) for (const n of readdirSync(q)) walk(join(q, n));
        utimesSync(q, when, when);
      };
      walk(p);
      return p;
    },
    run(args, { env = {}, cwd = repo, timeout } = {}) {
      const r = spawnSync(process.execPath, [SCRIPT, ...args], {
        cwd, encoding: "utf8", timeout,
        env: { ...GIT_ENV, PATH: `${bin}:${process.env.PATH}`, HOME: home, GH_LOG: ghLog, GH_STATES: statesFile, ...env },
      });
      r.gh = readFileSync(ghLog, "utf8").split("\n").filter(Boolean);
      r.out = r.status === 0 && r.stdout.trim() ? JSON.parse(r.stdout) : null;
      return r;
    },
  };
  return f;
}

const paths = (list) => list.map((e) => e.path).sort();
const reasonOf = (list, path) => list.find((e) => e.path === path)?.reason;

test("(1) MERGED pr<M> and its dispositions files are removed, OPEN kept, CLOSED-unmerged removed — in one gh call", (t) => {
  const f = fixture(t);
  f.ledger();
  f.states({ 5: PR("MERGED"), 6: PR("OPEN"), 7: PR("CLOSED") });
  const merged = f.dir("pr5/run-abcdefgh");
  const mergedDisp = [f.file("dispositions-fix-pr-5.json"), f.file("dispositions-fix-pr-5-b.json")];
  f.dir("pr6/run-bcdefghi");
  const openDisp = f.file("dispositions-fix-pr-6.json");
  f.dir("pr7");

  const r = f.run(["--root", f.root, "--apply"]);

  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.out.applied, true);
  assert.equal(r.out.ledger, f.ledgerPath);
  assert.deepEqual(paths(r.out.removed), [...mergedDisp, join(f.root, "pr5"), join(f.root, "pr7")].sort());
  assert.ok(!existsSync(dirname(merged)), "a MERGED PR's pr<M>/ survived");
  for (const p of mergedDisp) assert.ok(!existsSync(p), `${p} survived its PR's merge`);
  assert.ok(!existsSync(join(f.root, "pr7")), "a CLOSED PR's pr<M>/ survived");
  assert.ok(existsSync(join(f.root, "pr6", "run-bcdefghi")), "an OPEN PR's pr<M>/ was removed");
  assert.ok(existsSync(openDisp), "an OPEN PR's dispositions file was removed");
  assert.equal(reasonOf(r.out.kept, join(f.root, "pr6")), "PR #6 is OPEN");
  assert.deepEqual(r.out.failed, []);
  assert.equal(r.gh.length, 1, `expected one gh call for every number, got ${r.gh.length}`);
});

test("(1) a MERGED PR's review evidence is kept until origin/main holds it under docs/metrics/reviews/<M>/ — kept on a lookup that fails, removed once every file is there; a CLOSED PR's is not held", (t) => {
  const f = fixture(t);
  f.ledger();
  f.states({ 41: PR("MERGED"), 42: PR("CLOSED") });
  const run = "run-a1B2c3D4";
  const charges = JSON.stringify({ run, entries: [] });
  const review = f.file(`pr41/${run}/review.json`, 8);
  const disp = f.file("dispositions-fix-pr-41.json", 8);
  writeFileSync(disp, charges);
  f.file(`pr42/${run}/review.json`);
  writeFileSync(f.file("dispositions-fix-pr-42.json"), JSON.stringify({ run, entries: [] }));
  const g = (...args) => {
    const r = spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: f.repo, env: GIT_ENV, encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
  };
  const onMain = (rels) => {
    for (const [rel, text] of rels) {
      mkdirSync(join(f.repo, dirname(rel)), { recursive: true });
      writeFileSync(join(f.repo, rel), text);
      g("add", rel);
    }
    g("commit", "-q", "--allow-empty", "-m", "close-out");
    g("update-ref", "refs/remotes/origin/main", "HEAD");
  };

  // No origin/main at all: the lookup fails, and the evidence stays.
  let r = f.run(["--root", f.root, "--apply"]);
  assert.equal(r.status, 0, r.stderr);
  assert.match(reasonOf(r.out.kept, join(f.root, "pr41")), /^PR #41 is MERGED, but whether origin\/main holds its review evidence cannot be told: git ls-tree/);
  assert.match(reasonOf(r.out.kept, disp), /cannot be told/);
  assert.ok(existsSync(review) && existsSync(disp));
  assert.deepEqual(paths(r.out.removed), [join(f.root, "dispositions-fix-pr-42.json"), join(f.root, "pr42")], "a CLOSED PR keeps today's rule");

  // origin/main holds none of it yet.
  onMain([]);
  r = f.run(["--root", f.root, "--apply"]);
  assert.equal(reasonOf(r.out.kept, join(f.root, "pr41")), `PR #41 is MERGED, but origin/main does not hold its review evidence yet: docs/metrics/reviews/41/${run}/review.json`);
  assert.equal(reasonOf(r.out.kept, disp), `PR #41 is MERGED, but origin/main does not hold its review evidence yet: docs/metrics/reviews/41/${run}/dispositions-fix-pr-41.json`);

  // The review there, the Charges file not yet: only pr41/ goes.
  onMain([[`docs/metrics/reviews/41/${run}/review.json`, "x"]]);
  r = f.run(["--root", f.root, "--apply"]);
  assert.deepEqual(paths(r.out.removed), [join(f.root, "pr41")]);
  assert.ok(existsSync(disp), "the Charges file main does not hold yet stays");

  onMain([[`docs/metrics/reviews/41/${run}/dispositions-fix-pr-41.json`, charges]]);
  r = f.run(["--root", f.root, "--apply"]);
  assert.deepEqual(paths(r.out.removed), [disp]);
  assert.equal(r.out.failed.length, 0);
});

test("(1) more than 100 keyed numbers are asked of GitHub in batches of at most 100", (t) => {
  const f = fixture(t);
  f.ledger();
  const states = {};
  for (let n = 1; n <= 101; n++) {
    states[n] = PR("MERGED");
    f.dir(`pr${n}`);
  }
  f.states(states);

  const r = f.run(["--root", f.root, "--apply"]);

  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.out.removed.length, 101, "a number in the second batch was left unanswered");
  assert.deepEqual(r.out.failed, []);
  assert.equal(r.gh.length, 2, `101 numbers are two gh calls, got ${r.gh.length}`);
  const sizes = r.gh.map((line) => JSON.parse(line).find((a) => a.startsWith("query=")).match(/issueOrPullRequest\(/g).length);
  assert.deepEqual(sizes, [100, 1]);
});

test("(1) an OPEN PR keeps pr<M>/ whole except run-* roots idle past 7 days", (t) => {
  const f = fixture(t);
  f.ledger();
  f.states({ 6: PR("OPEN") });
  const stale = f.dir("pr6/run-staleaaa");
  const sibling = f.dir("pr6/merge-bot-1");
  f.age(join(f.root, "pr6"), 8);
  const fresh = f.dir("pr6/run-freshbbb", 1);

  const r = f.run(["--root", f.root, "--apply"]);

  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(paths(r.out.removed), [stale]);
  assert.ok(!existsSync(stale));
  assert.ok(existsSync(fresh), "a run root modified a day ago was removed");
  assert.ok(existsSync(sibling), "an OPEN PR's non-run-* entry was removed");
});

test("(2) a live fix-pr-<M>, finisher-pr-<M> or review-pr-<M> keeps a MERGED pr<M>/; a settled one does not", (t) => {
  const f = fixture(t);
  f.ledger(
    [
      "#10 impl-10=PR#11 → PR#11 · fix-pr-11",
      "#12 impl-12=PR#13 → PR#13 · finisher-pr-13",
      "#14 impl-14=PR#15 → PR#15 · review=member:review-pr-15",
      "#16 impl-16=PR#17 → PR#17 · fix-pr-17=no-op",
    ],
    ["impl-10=PR#11", "fix-pr-11", "impl-12=PR#13", "finisher-pr-13", "impl-14=PR#15", "impl-16=PR#17", "fix-pr-17=no-op"],
  );
  f.states({ 11: PR("MERGED"), 13: PR("MERGED"), 15: PR("CLOSED"), 17: PR("MERGED") });
  for (const n of [11, 13, 15, 17]) f.dir(`pr${n}`);
  const disp = f.file("dispositions-fix-pr-11.json");

  const r = f.run(["--root", f.root, "--apply"]);

  assert.equal(r.status, 0, r.stderr);
  assert.match(reasonOf(r.out.kept, join(f.root, "pr11")), /live fix-pr-11/);
  assert.match(reasonOf(r.out.kept, join(f.root, "pr13")), /live finisher-pr-13/);
  assert.match(reasonOf(r.out.kept, join(f.root, "pr15")), /live review-pr-15/);
  assert.match(reasonOf(r.out.kept, disp), /live fix-pr-11/);
  for (const n of [11, 13, 15]) assert.ok(existsSync(join(f.root, `pr${n}`)), `pr${n} was removed under a live member`);
  assert.deepEqual(paths(r.out.removed), [join(f.root, "pr17")]);
});

test("(2) a live merge-bot-<n> keeps every pr<N>, merged or closed, and their dispositions files", (t) => {
  const f = fixture(t);
  f.ledger([], ["merge-bot-2"]);
  f.states({ 5: PR("MERGED"), 7: PR("CLOSED"), 8: ISSUE("CLOSED") });
  f.dir("pr5");
  f.dir("pr7");
  f.file("dispositions-fix-pr-5.json");
  const impl = f.dir("impl-8");

  const r = f.run(["--root", f.root, "--apply"]);

  assert.equal(r.status, 0, r.stderr);
  for (const p of ["pr5", "pr7", "dispositions-fix-pr-5.json"]) {
    assert.equal(reasonOf(r.out.kept, join(f.root, p)), "live merge-bot-2 holds every pr<N>");
    assert.ok(existsSync(join(f.root, p)), `${p} was removed while a merge bot is live`);
  }
  assert.deepEqual(paths(r.out.removed), [impl], "a live merge bot holds pr<N> reclamation only");
});

test("(3) impl-<N>: CLOSED removed; OPEN + live token kept; OPEN, no token, idle 8 d removed; idle 1 d kept", (t) => {
  const f = fixture(t);
  f.ledger(["#21 impl-21-b"], ["impl-21-b"]);
  f.states({ 20: ISSUE("CLOSED"), 21: ISSUE("OPEN"), 22: ISSUE("OPEN"), 23: ISSUE("OPEN") });
  const closed = f.dir("impl-20/work", 0);
  const held = f.dir("impl-21", 8);
  const idle = f.file("impl-22/deep/note.txt", 8);
  f.age(join(f.root, "impl-22"), 8);
  const young = f.dir("impl-23", 1);

  const r = f.run(["--root", f.root, "--apply"]);

  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(paths(r.out.removed), [join(f.root, "impl-20"), join(f.root, "impl-22")]);
  assert.ok(!existsSync(dirname(closed)) && !existsSync(idle));
  assert.match(reasonOf(r.out.kept, held), /live impl-21-b/);
  assert.match(reasonOf(r.out.kept, young), /issue #23 is OPEN; modified within 7 days/);
  assert.ok(existsSync(held) && existsSync(young));
});

// A linked worktree at `.worktrees/<rel>` of the fixture repository, on a
// branch of its own. The repository has no commit until this makes one.
function worktree(f, rel, branch) {
  const env = { ...GIT_ENV, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" };
  if (spawnSync("git", ["-C", f.repo, "rev-parse", "--verify", "-q", "HEAD"], { env }).status !== 0) {
    const c = spawnSync("git", ["-C", f.repo, "commit", "-q", "--allow-empty", "-m", "init"], { env, encoding: "utf8" });
    assert.equal(c.status, 0, c.stderr);
  }
  const p = join(f.repo, ".worktrees", rel);
  const w = spawnSync("git", ["-C", f.repo, "worktree", "add", "-q", "-b", branch, p], { env, encoding: "utf8" });
  assert.equal(w.status, 0, w.stderr);
  return p;
}

test("(3b) OPEN impl-<N>/ idle 8 d is kept while .worktrees/<N>-impl-<N> stands, and removed once that directory is gone", (t) => {
  const f = fixture(t);
  f.ledger();
  f.states({ 22: ISSUE("OPEN"), 23: ISSUE("OPEN") });
  worktree(f, "22-impl-22", "implementer/22-impl-22");
  const gone = worktree(f, "23-impl-23", "implementer/23-impl-23");
  rmSync(gone, { recursive: true, force: true });
  const standing = f.dir("impl-22", 8);
  const absent = f.dir("impl-23", 8);

  const r = f.run(["--root", f.root, "--apply"]);

  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(paths(r.out.removed), [join(f.root, "impl-23")]);
  assert.match(reasonOf(r.out.removed, absent), /issue #23 is OPEN, no live impl-23 token, idle past 7 days/);
  assert.equal(reasonOf(r.out.kept, standing), "claim worktree stands");
  assert.ok(existsSync(standing) && !existsSync(absent));
});

test("(3b) in a submodule an OPEN impl-<N>/ idle 8 d is kept while .worktrees/<N>-impl-<N> stands in the work tree, and removed once that directory is gone", (t) => {
  const f = fixture(t, { layout: submodule(t) });
  f.ledger();
  f.states({ 22: ISSUE("OPEN"), 23: ISSUE("OPEN") });
  worktree(f, "22-impl-22", "implementer/22-impl-22");
  const gone = worktree(f, "23-impl-23", "implementer/23-impl-23");
  rmSync(gone, { recursive: true, force: true });
  const standing = f.dir("impl-22", 8);
  const absent = f.dir("impl-23", 8);

  const r = f.run(["--root", f.root, "--apply"]);

  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.out.ledger, f.ledgerPath, "the ledger is the workspace's");
  assert.deepEqual(paths(r.out.removed), [join(f.root, "impl-23")]);
  assert.match(reasonOf(r.out.removed, absent), /issue #23 is OPEN, no live impl-23 token, idle past 7 days/);
  assert.equal(reasonOf(r.out.kept, standing), "claim worktree stands");
  assert.ok(existsSync(standing) && !existsSync(absent));
});

test("(3c) CLOSED impl-<N>/ is removed with its claim worktree standing; OPEN with a live token is kept with the token's reason", (t) => {
  const f = fixture(t);
  f.ledger(["#25 impl-25"], ["impl-25"]);
  f.states({ 24: ISSUE("CLOSED"), 25: ISSUE("OPEN") });
  worktree(f, "24-impl-24", "implementer/24-impl-24");
  worktree(f, "25-impl-25", "implementer/25-impl-25");
  const closed = f.dir("impl-24", 0);
  const held = f.dir("impl-25", 8);

  const r = f.run(["--root", f.root, "--apply"]);

  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(paths(r.out.removed), [join(f.root, "impl-24")]);
  assert.match(reasonOf(r.out.removed, closed), /issue #24 is CLOSED/);
  assert.match(reasonOf(r.out.kept, held), /live impl-25/);
  assert.ok(existsSync(held) && !existsSync(closed));
});

test("(3d) a worktree for another issue does not keep impl-<N>/: .worktrees/129-impl-129 leaves impl-12 idle and removable", (t) => {
  const f = fixture(t);
  f.ledger();
  f.states({ 12: ISSUE("OPEN") });
  worktree(f, "129-impl-129", "implementer/129-impl-129");
  const idle = f.dir("impl-12", 8);

  const r = f.run(["--root", f.root, "--apply"]);

  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(paths(r.out.removed), [join(f.root, "impl-12")]);
  assert.match(reasonOf(r.out.removed, idle), /issue #12 is OPEN, no live impl-12 token, idle past 7 days/);
  assert.ok(!existsSync(idle));
});

test("(3e) an undeterminable .worktrees/ keeps an idle OPEN impl-<N>/ with the reason it could not be checked", (t) => {
  const f = fixture(t);
  f.ledger();
  f.states({ 13: ISSUE("OPEN") });
  worktree(f, "13-impl-13", "implementer/13-impl-13");
  const idle = f.dir("impl-13", 8);
  chmodSync(join(f.repo, ".worktrees"), 0o000);

  const r = f.run(["--root", f.root, "--apply"]);

  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(paths(r.out.removed), []);
  assert.match(reasonOf(r.out.kept, idle), /its claim worktree cannot be checked: cannot tell whether .*13-impl-13 exists/);
  assert.ok(existsSync(idle));
});

test("(3f) an ambient GIT_DIR naming another repository does not change which claim worktree stands for impl-<N>/", (t) => {
  const f = fixture(t);
  f.ledger();
  f.states({ 26: ISSUE("OPEN") });
  worktree(f, "26-impl-26", "implementer/26-impl-26");
  const standing = f.dir("impl-26", 8);
  const other = join(f.repo, "elsewhere");
  mkdirSync(other);
  const init = spawnSync("git", ["init", "-q", other], { env: GIT_ENV, encoding: "utf8" });
  assert.equal(init.status, 0, init.stderr);

  const r = f.run(["--root", f.root, "--apply"], { env: { GIT_DIR: join(other, ".git") } });

  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(paths(r.out.removed), []);
  assert.equal(reasonOf(r.out.kept, standing), "claim worktree stands");
  assert.ok(existsSync(standing));
});

test("(3g) N must start a segment: .worktrees/112-impl-112 leaves impl-12 idle and removable", (t) => {
  const f = fixture(t);
  f.ledger();
  f.states({ 12: ISSUE("OPEN") });
  worktree(f, "112-impl-112", "implementer/112-impl-112");
  const idle = f.dir("impl-12", 8);

  const r = f.run(["--root", f.root, "--apply"]);

  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(paths(r.out.removed), [join(f.root, "impl-12")]);
  assert.match(reasonOf(r.out.removed, idle), /issue #12 is OPEN, no live impl-12 token, idle past 7 days/);
});

test("(3h) N as a later segment of the worktree's name keeps impl-<N>/: .worktrees/impl-27 and .worktrees/fix-28-x stand", (t) => {
  const f = fixture(t);
  f.ledger();
  f.states({ 27: ISSUE("OPEN"), 28: ISSUE("OPEN") });
  worktree(f, "impl-27", "implementer/impl-27");
  worktree(f, "fix-28-x", "implementer/fix-28-x");
  const trailing = f.dir("impl-27", 8);
  const middle = f.dir("impl-28", 8);

  const r = f.run(["--root", f.root, "--apply"]);

  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(paths(r.out.removed), []);
  assert.equal(reasonOf(r.out.kept, trailing), "claim worktree stands");
  assert.equal(reasonOf(r.out.kept, middle), "claim worktree stands");
});

test("(3i) a .worktrees/ that cannot be resolved keeps an idle OPEN impl-<N>/ with the reason it could not be checked", (t) => {
  const f = fixture(t);
  f.ledger();
  f.states({ 14: ISSUE("OPEN") });
  symlinkSync(".worktrees", join(f.repo, ".worktrees"));
  const idle = f.dir("impl-14", 8);

  const r = f.run(["--root", f.root, "--apply"]);

  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(paths(r.out.removed), []);
  assert.match(reasonOf(r.out.kept, idle), /^its claim worktree cannot be checked: cannot resolve .*\.worktrees \(ELOOP\)$/);
  assert.ok(existsSync(idle));
});

test("(3j) a `git worktree list` that fails keeps an idle OPEN impl-<N>/ with the reason it could not be checked", (t) => {
  const f = fixture(t);
  f.ledger();
  f.states({ 15: ISSUE("OPEN") });
  const realGit = spawnSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).stdout.trim();
  assert.ok(realGit, "no git on PATH");
  writeExecStub(join(f.base, "bin", "git"), `#!/bin/sh
if [ "$1" = worktree ]; then echo "fatal: injected worktree failure" >&2; exit 128; fi
exec '${realGit}' "$@"
`);
  const idle = f.dir("impl-15", 8);

  const r = f.run(["--root", f.root, "--apply"]);

  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(paths(r.out.removed), []);
  assert.match(reasonOf(r.out.kept, idle), /^its claim worktree cannot be checked: git worktree list failed \(.*injected worktree failure/);
  assert.ok(existsSync(idle));
});

test("(3k) a worktree nested below .worktrees/ does not keep impl-<N>/: .worktrees/nest/40-impl-40 leaves impl-40 idle and removable", (t) => {
  const f = fixture(t);
  f.ledger();
  f.states({ 40: ISSUE("OPEN") });
  worktree(f, "nest/40-impl-40", "implementer/40-impl-40");
  const idle = f.dir("impl-40", 8);

  const r = f.run(["--root", f.root, "--apply"]);

  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(paths(r.out.removed), [join(f.root, "impl-40")]);
  assert.match(reasonOf(r.out.removed, idle), /issue #40 is OPEN, no live impl-40 token, idle past 7 days/);
});

test("(3l) a directory under .worktrees/ named for N that git no longer lists keeps an idle OPEN impl-<N>/ as unchecked", (t) => {
  const f = fixture(t);
  f.ledger();
  f.states({ 32: ISSUE("OPEN") });
  const dropped = worktree(f, "32-impl-32", "implementer/32-impl-32");
  writeFileSync(join(f.repo, ".git", "worktrees", "32-impl-32", "gitdir"), "");
  const idle = f.dir("impl-32", 8);

  const r = f.run(["--root", f.root, "--apply"]);

  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(paths(r.out.removed), []);
  assert.equal(reasonOf(r.out.kept, idle), `its claim worktree cannot be checked: ${dropped} is there but git does not list it as a worktree`);
  assert.ok(existsSync(idle));
});

test("(4) an unkeyed entry idle 8 d is removed; one fresh file nested three levels down keeps it", (t) => {
  const f = fixture(t);
  f.ledger();
  const idle = f.file("derive-recipe/a/b/c.txt", 8);
  f.age(join(f.root, "derive-recipe"), 8);
  const loose = f.file("controller-notes.md", 8);
  const fresh = f.file("review-pr-40/a/b/fresh.txt", 0);
  f.age(join(f.root, "review-pr-40"), 8);
  utimesSync(fresh, new Date(), new Date());
  const young = f.file("scratch-today.json", 1);

  const r = f.run(["--root", f.root, "--apply"]);

  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(paths(r.out.removed), [join(f.root, "controller-notes.md"), join(f.root, "derive-recipe")]);
  assert.ok(!existsSync(dirname(dirname(dirname(idle)))) && !existsSync(loose));
  assert.ok(existsSync(join(f.root, "review-pr-40")), "an entry with a fresh file three levels down was removed — its top-level mtime decided");
  assert.equal(reasonOf(r.out.kept, join(f.root, "review-pr-40")), "modified within 7 days");
  assert.ok(existsSync(young));
  assert.equal(r.gh.length, 0, "no keyed entry, so gh has nothing to answer");
});

test("(4) an idle unkeyed entry whose name carries a live token's name is kept", (t) => {
  const f = fixture(t);
  f.ledger(["#30 impl-30=PR#31 → PR#31 · fix-pr-31"], ["impl-30=PR#31", "fix-pr-31"]);
  const named = f.dir("fix-pr-31", 8);

  const r = f.run(["--root", f.root, "--apply"]);

  assert.equal(r.status, 0, r.stderr);
  assert.equal(reasonOf(r.out.kept, named), "live token fix-pr-31 appears in its name");
  assert.ok(existsSync(named));
});

test("(4) a keyed name of the wrong type, or naming nothing, is judged by age with the mismatch as its kept reason", (t) => {
  const f = fixture(t);
  f.ledger();
  f.states({ 50: ISSUE("CLOSED"), 51: PR("MERGED"), 52: null, 53: ISSUE("OPEN") });
  const issueAsPr = f.dir("pr50", 1);
  const prAsImpl = f.dir("impl-51", 1);
  const nothing = f.dir("pr52", 8);
  const oldIssueAsPr = f.dir("pr53", 8);

  const r = f.run(["--root", f.root, "--apply"]);

  assert.equal(r.status, 0, r.stderr);
  assert.equal(reasonOf(r.out.kept, issueAsPr), "#50 is a Issue, not a pull request; modified within 7 days");
  assert.equal(reasonOf(r.out.kept, prAsImpl), "#51 is a PullRequest, not an issue; modified within 7 days");
  assert.deepEqual(paths(r.out.removed), [nothing, oldIssueAsPr]);
  assert.ok(existsSync(issueAsPr) && existsSync(prAsImpl));
});

test("(4) a PR whose state GitHub did not give as MERGED or CLOSED is kept, never removed", (t) => {
  const f = fixture(t);
  f.ledger();
  f.states({ 5: { __typename: "PullRequest" }, 7: PR("OPENISH"), 9: PR("MERGED") });
  const noState = f.dir("pr5", 8);
  const odd = f.dir("pr7", 8);
  const merged = f.dir("pr9", 8);

  const r = f.run(["--root", f.root, "--apply"]);

  assert.equal(r.status, 0, r.stderr);
  assert.ok(existsSync(noState) && existsSync(odd), "a PR with an unrecognised state was removed");
  assert.match(reasonOf(r.out.kept, noState), /unrecognised state/);
  assert.match(reasonOf(r.out.kept, odd), /unrecognised state/);
  assert.deepEqual(paths(r.out.removed), [merged]);
});

test("(5) gh failing keeps every keyed entry with the reason; unkeyed entries are still swept", (t) => {
  const f = fixture(t);
  f.ledger();
  f.states({ 5: PR("MERGED"), 20: ISSUE("CLOSED") });
  const keyed = [f.dir("pr5", 8), f.dir("impl-20", 8), f.file("dispositions-fix-pr-5.json", 8)];
  const loose = f.dir("stray", 8);

  const r = f.run(["--root", f.root, "--apply"], { env: { GH_FAIL: "1" } });

  assert.equal(r.status, 0, r.stderr);
  for (const p of keyed) {
    assert.match(reasonOf(r.out.kept, p) ?? "", /^gh api graphql gave no answer for #\d+ \(exit 1: gh: could not reach api\.github\.com\)$/, `${p} was not kept with gh's failure`);
    assert.ok(existsSync(p), `${p} was removed with gh unreachable`);
  }
  assert.deepEqual(paths(r.out.removed), [loose]);
});

test("(5) an unresolved host removes no keyed entry, counts each as unanswered with the reason, and asks no gh api", (t) => {
  const f = fixture(t);
  f.ledger();
  f.states({ 5: PR("MERGED"), 6: ISSUE("CLOSED") });
  const keyed = [f.dir("pr5", 8), f.dir("impl-6", 8)];
  const loose = f.file("old.log", 8);

  const r = f.run(["--root", f.root, "--apply"], { env: { GH_NO_HOST: "1" } });

  assert.equal(r.status, 0, r.stderr);
  const why = "cannot resolve the checkout's GitHub host: gh repo view --json url: exit 1: no git remotes found";
  assert.equal(r.out.unanswered, 2);
  for (const p of keyed) {
    const row = r.out.kept.find((k) => k.path === p);
    assert.equal(row?.unanswered, true, `${p} carries no marker`);
    assert.equal(row.why, why);
    assert.ok(existsSync(p), `${p} was removed with no host to ask`);
  }
  assert.deepEqual(r.gh, [], "gh api was called with no host");
  assert.deepEqual(paths(r.out.removed), [loose]);
});

test("(5) unanswered counts only the entries whose lookup GitHub did not answer", (t) => {
  const f = fixture(t);
  f.ledger();
  f.states({ 5: PR("OPEN"), 6: { error: { type: "FORBIDDEN", message: "no" } } });
  f.dir("pr5", 8);
  const refused = f.dir("pr6", 8);

  const r = f.run(["--root", f.root]);

  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.out.unanswered, 1);
  assert.deepEqual(r.out.kept.filter((k) => k.unanswered).map((k) => [k.path, k.why]), [[refused, "FORBIDDEN: no"]]);
});

test("(5) gh is asked with no GH_REPO however the parent's environment names a repository", (t) => {
  const f = fixture(t);
  f.ledger();
  f.states({ 5: PR("OPEN") });
  f.dir("pr5", 8);
  const envLog = join(f.base, "gh-env.log");

  const r = f.run(["--root", f.root], { env: { GH_REPO: "someone/else", GH_ENV_LOG: envLog } });

  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(readFileSync(envLog, "utf8").split("\n").filter(Boolean), ["GH_REPO=<unset>"], "gh inherited the parent's GH_REPO, which outranks the repository the cwd is bound to");
});

test("freshUnder: an entry modified exactly at the cutoff is fresh, one a millisecond older is not", (t) => {
  const f = fixture(t);
  const p = f.file("edge.txt", 8);
  const mtime = lstatSync(p).mtimeMs;

  assert.equal(freshUnder(p, mtime), p, "an mtime equal to the cutoff counted as idle");
  assert.equal(freshUnder(p, mtime + 1), null);
});

test("(5) a lookup GitHub failed for one number keeps that entry; its batch-mates are still judged", (t) => {
  const f = fixture(t);
  f.ledger();
  f.states({ 5: { error: { type: "FORBIDDEN", message: "Resource protected by organization SAML enforcement" } }, 6: PR("OPEN"), 7: PR("MERGED") });
  const refused = f.dir("pr5", 10);
  const open = f.dir("pr6", 10);
  const merged = f.dir("pr7", 10);

  const r = f.run(["--root", f.root, "--apply"]);

  assert.equal(r.status, 0, r.stderr);
  assert.match(reasonOf(r.out.kept, refused) ?? "", /^gh api graphql gave no answer for #5 \(FORBIDDEN: Resource protected by organization SAML enforcement\)$/);
  assert.ok(existsSync(refused), "a pr<N> GitHub errored on was removed on its age");
  assert.ok(existsSync(open));
  assert.deepEqual(paths(r.out.removed), [merged]);
  assert.deepEqual(r.out.failed, []);
});

test("(5) an error naming no alias keeps every keyed entry in its batch; unkeyed entries are still swept", (t) => {
  const f = fixture(t);
  f.ledger();
  f.states({ 5: PR("MERGED"), 20: ISSUE("CLOSED") });
  const keyed = [f.dir("pr5", 10), f.dir("impl-20", 10)];
  const loose = f.dir("stray", 10);

  const r = f.run(["--root", f.root, "--apply"], { env: { GH_ERRORS: JSON.stringify([{ type: "RATE_LIMITED", message: "API rate limit exceeded" }]) } });

  assert.equal(r.status, 0, r.stderr);
  for (const p of keyed) {
    assert.match(reasonOf(r.out.kept, p) ?? "", /^gh api graphql gave no answer for #\d+ \(RATE_LIMITED: API rate limit exceeded\)$/);
    assert.ok(existsSync(p), `${p} was removed under a batch-wide error`);
  }
  assert.deepEqual(paths(r.out.removed), [loose]);
});

for (const [shape, body] of [
  ["no error at all", { data: { repository: { n5: null } } }],
  ["a NOT_FOUND error naming a field inside the alias, not the alias", { data: { repository: { n5: null } }, errors: [{ type: "NOT_FOUND", path: ["repository", "n5", "state"], message: "no such field" }] }],
]) {
  test(`(5) a null alias with ${shape} is no answer, not 'names nothing'`, (t) => {
    const f = fixture(t);
    f.ledger();
    const aged = f.dir("pr5", 10);

    const r = f.run(["--root", f.root, "--apply"], { env: { GH_RAW: JSON.stringify(body) } });

    assert.equal(r.status, 0, r.stderr);
    assert.match(reasonOf(r.out.kept, aged) ?? "", /^gh api graphql gave no answer for #5 \((null with no NOT_FOUND error|NOT_FOUND: no such field)\)$/);
    assert.ok(existsSync(aged));
    assert.deepEqual(r.out.removed, []);
  });
}

test("(5) a body gh exited 0 with that is not JSON keeps the entry, and the reason says the body was unparseable", (t) => {
  const f = fixture(t);
  f.ledger();
  const aged = f.dir("pr5", 10);

  const r = f.run(["--root", f.root, "--apply"], { env: { GH_RAW: "<html>proxy login</html>" } });

  assert.equal(r.status, 0, r.stderr);
  assert.match(reasonOf(r.out.kept, aged) ?? "", /^gh api graphql gave no answer for #5 \(exit 0: unparseable body: .+\)$/);
  assert.ok(existsSync(aged));
  assert.deepEqual(r.out.removed, []);
});

test("(4) a directory that can be listed but not searched counts its own mtime and does not stop the sweep", { skip: process.getuid?.() === 0 && "root searches any directory" }, (t) => {
  const f = fixture(t);
  f.ledger();
  const unsearchable = f.dir("stray/sub", 10);
  writeFileSync(join(unsearchable, "file.txt"), "x");
  f.age(join(f.root, "stray"), 10);
  const other = f.dir("other-old", 10);
  chmodSync(unsearchable, 0o600);

  const r = f.run(["--root", f.root, "--apply"]);

  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(paths(r.out.removed), [other, join(f.root, "stray")].sort());
  assert.ok(!existsSync(join(f.root, "stray")) && !existsSync(other));
});

test("(6) a chmod 000 directory and a flagged file inside a removable entry do not wedge its removal", (t) => {
  const f = fixture(t);
  f.ledger();
  f.states({ 5: PR("MERGED") });
  const locked = f.dir("pr5/run-lockedaa/locked/deeper");
  writeFileSync(join(locked, "inner.txt"), "x");
  const flagged = f.file("pr5/run-lockedaa/flagged.txt");
  if (DARWIN) spawnSync("chflags", ["uchg", flagged]);
  chmodSync(locked, 0);
  chmodSync(dirname(locked), 0);

  const r = f.run(["--root", f.root, "--apply"]);

  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(r.out.failed, []);
  assert.deepEqual(paths(r.out.removed), [join(f.root, "pr5")]);
  assert.ok(!existsSync(join(f.root, "pr5")), "a chmod 000 directory or a uchg file wedged the removal");
});

for (const [shape, setup] of [
  ["a directory that is both uchg and chmod 000", (d) => { chmodSync(d, 0); spawnSync("chflags", ["uchg", d]); }],
  ["an uappnd file whose own mode leaves chmod nothing to change", (d) => { const p = join(d, "log"); writeFileSync(p, ""); chmodSync(p, 0o700); spawnSync("chflags", ["uappnd", p]); }],
  ["its own uchg over a chmod 000 directory", (d) => { chmodSync(d, 0); spawnSync("chflags", ["uchg", dirname(d)]); }],
]) {
  test(`(6) on darwin a removable entry with ${shape} is removed`, { skip: !DARWIN && "chflags/uchg/uappnd are darwin's" }, (t) => {
    const f = fixture(t);
    f.ledger();
    f.states({ 20: ISSUE("CLOSED") });
    const d = f.dir("impl-20/locked");
    writeFileSync(join(d, "inner.txt"), "x");
    setup(d);

    const r = f.run(["--root", f.root, "--apply"]);

    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(r.out.failed, []);
    assert.ok(!existsSync(join(f.root, "impl-20")), `${shape} wedged the removal`);
  });
}

test("(6) a symlink entry is unlinked and its target left alone", (t) => {
  const f = fixture(t);
  f.ledger();
  const target = join(f.base, "outside");
  mkdirSync(target);
  chmodSync(target, 0o500);
  const link = join(f.root, "linked");
  symlinkSync(target, link);
  f.age(target, 8);
  writeExecStub(join(f.base, "bin", "chmod"), GNU_CHMOD);
  spawnSync("touch", ["-h", "-t", "200001010000", link]);

  const r = f.run(["--root", f.root, "--apply"]);

  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(paths(r.out.removed), [link]);
  assert.ok(!existsSync(link) && existsSync(target), "the symlink's target was removed");
  assert.equal(spawnSync("stat", DARWIN ? ["-f", "%Lp", target] : ["-c", "%a", target], { encoding: "utf8" }).stdout.trim(), "500", "the removal changed the target's mode through the link");
});

test("(6) on darwin a symlink entry's target keeps its flags", { skip: !DARWIN && "chflags/uchg are darwin's" }, (t) => {
  const f = fixture(t);
  f.ledger();
  const target = join(f.base, "outside");
  mkdirSync(target);
  const link = join(f.root, "linked");
  symlinkSync(target, link);
  f.age(target, 8);
  spawnSync("chflags", ["uchg", target]);
  spawnSync("touch", ["-h", "-t", "200001010000", link]);

  const r = f.run(["--root", f.root, "--apply"]);

  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(paths(r.out.removed), [link]);
  assert.ok(!existsSync(link) && existsSync(target), "the symlink's target was removed");
  assert.equal(spawnSync("stat", ["-f", "%Sf", target], { encoding: "utf8" }).stdout.trim(), "uchg", "the removal cleared the target's flags through the link");
});

test("(6) a fresh target behind a symlink inside an idle entry does not keep it", (t) => {
  const f = fixture(t);
  f.ledger();
  const freshFile = join(f.base, "outside-file");
  writeFileSync(freshFile, "x");
  const freshDir = join(f.base, "outside-dir");
  mkdirSync(freshDir);
  writeFileSync(join(freshDir, "inner"), "x");
  const entry = join(f.root, "derive-linked");
  mkdirSync(entry);
  const toFile = join(entry, "to-file");
  const toDir = join(entry, "to-dir");
  symlinkSync(freshFile, toFile);
  symlinkSync(freshDir, toDir);
  for (const l of [toFile, toDir]) spawnSync("touch", ["-h", "-t", "200001010000", l]);
  f.age(entry, 8);
  for (const l of [toFile, toDir]) spawnSync("touch", ["-h", "-t", "200001010000", l]);

  const r = f.run(["--root", f.root, "--apply"]);

  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(paths(r.out.removed), [entry], "a symlink's fresh target kept the entry — freshUnder followed the link");
  assert.ok(!existsSync(entry) && existsSync(freshFile) && existsSync(join(freshDir, "inner")), "the removal reached a link's target");
});

test("(7) a dry run touches nothing and prints the receipt --apply then acts on, with \"applied\":false", (t) => {
  const f = fixture(t);
  f.ledger();
  f.states({ 5: PR("MERGED"), 6: PR("OPEN") });
  const all = [f.dir("pr5", 8), f.dir("pr6", 8), f.dir("stray", 8), f.file("young.txt", 0)];

  const dry = f.run(["--root", f.root]);

  assert.equal(dry.status, 0, dry.stderr);
  assert.equal(dry.out.applied, false);
  for (const p of all) assert.ok(existsSync(p), `the dry run removed ${p}`);
  const wet = f.run(["--root", f.root, "--apply"]);
  assert.equal(wet.status, 0, wet.stderr);
  assert.deepEqual({ ...dry.out, applied: true }, wet.out);
  assert.deepEqual(paths(dry.out.removed), [all[0], all[2]]);
});

test("(8) --pr <N> with no ledger: run-* idle 8 d removed, fresh kept, non-run-* siblings untouched, gh never asked", (t) => {
  const f = fixture(t);
  const stale = f.file("pr7/run-staleaaa/snapshot-abc/file.txt", 8);
  f.age(join(f.root, "pr7", "run-staleaaa"), 8);
  const fresh = f.dir("pr7/run-freshbbb", 0);
  const young = f.dir("pr7/run-youngccc", 1);
  const siblings = [f.dir("pr7/snap-ro1", 30), f.dir("pr7/fix-abcdefgh", 30), f.file("pr7/run-notadir", 30), f.dir("pr7/merge-bot-1", 30)];
  const nested = f.dir("pr7/pr7/run-nestedcc", 30);
  const other = f.dir("pr8/run-otherddd", 30);

  const r = f.run(["--pr", "7", "--root", f.root, "--apply"]);

  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.out.ledger, null);
  assert.deepEqual(paths(r.out.removed), [join(f.root, "pr7", "run-staleaaa")]);
  assert.ok(!existsSync(dirname(dirname(stale))));
  assert.deepEqual(paths(r.out.kept), [fresh, young].sort());
  for (const p of [fresh, young, ...siblings, nested, other]) assert.ok(existsSync(p), `--pr 7 removed ${p}`);
  assert.deepEqual(r.gh, []);
});

test("(8) --pr <N> on a PR with no pr<N>/ yet answers an empty receipt", (t) => {
  const f = fixture(t);
  const r = f.run(["--pr", "9", "--root", f.root, "--apply"]);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(r.out, { applied: true, ledger: null, removed: [], evicted: [], kept: [], failed: [], skipped: [] });
});

// ----------------------------------------------------------------------------
// `--pr <N>` also evicts the trees in the run roots it keeps: every directory
// that holds a .git of its own loses every path git ignores in it.

// A PR's run root of the shape a review leaves: the snapshot, a specialist's
// copy, a refuter's copy two levels down — each a tree with an installed
// directory — and the run root's own files. One copy holds a mutant, an
// untracked file git does not ignore.
function reviewRunRoot(f, pr = 7, name = "run-abcdefgh") {
  const run = join(f.root, `pr${pr}`, name);
  mkdirSync(run, { recursive: true });
  const trees = [
    makeTree(join(run, "snapshot-abc1234")),
    makeTree(join(run, "correctness", "copy"), { untracked: ["mutant.txt"] }),
    makeTree(join(run, "verify-correctness", "finding-1", "copy")),
  ];
  const files = ["review.json", "install.log", "status.txt"].map((n) => join(run, n));
  for (const p of files) writeFileSync(p, "kept\n");
  return { run, trees, files };
}
const installedDir = (tree) => join(tree, "node_modules");

test("(8) --pr <N> --apply evicts the ignored paths of every tree in a run root it keeps, and nothing else", (t) => {
  const f = fixture(t);
  const { run, trees, files } = reviewRunRoot(f);

  const r = f.run(["--pr", "7", "--root", f.root, "--apply"]);

  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(r.out.failed, []);
  assert.deepEqual(r.out.removed, []);
  assert.deepEqual(paths(r.out.evicted), [...trees].sort());
  for (const e of r.out.evicted) assert.deepEqual(e.ignored, ["node_modules/"]);
  for (const tree of trees) {
    assert.ok(!existsSync(installedDir(tree)), `${tree} kept its installed directory`);
    for (const kept of [".git", ".gitignore", "tracked.txt", join("sub", "tracked.txt")]) assert.ok(existsSync(join(tree, kept)), `${join(tree, kept)} was removed`);
    assert.equal(gitIn(tree, "status", "--porcelain", "--ignored").replace("?? mutant.txt", "").trim(), "", "a tracked file changed");
  }
  assert.ok(existsSync(join(trees[1], "mutant.txt")), "an untracked file git does not ignore was removed");
  for (const p of files) assert.ok(existsSync(p), `${p} was removed`);
  assert.deepEqual(paths(r.out.kept), [run]);
});

test("(8) --pr <N> without --apply changes nothing and names what --apply would evict", (t) => {
  const f = fixture(t);
  const { trees, files } = reviewRunRoot(f);

  const dry = f.run(["--pr", "7", "--root", f.root]);

  assert.equal(dry.status, 0, dry.stderr);
  assert.equal(dry.out.applied, false);
  for (const tree of trees) assert.ok(existsSync(join(installedDir(tree), "pkg", "index.js")), `the dry run removed in ${tree}`);
  for (const p of files) assert.ok(existsSync(p));
  assert.deepEqual(paths(dry.out.evicted), [...trees].sort());
  const wet = f.run(["--pr", "7", "--root", f.root, "--apply"]);
  assert.deepEqual({ ...dry.out, applied: true }, wet.out);
  for (const tree of trees) assert.ok(!existsSync(installedDir(tree)));
});

test("(8) --pr <N>: a run root idle 8 d is removed whole, its trees never named as evicted, and a fresh one beside it is evicted", (t) => {
  const f = fixture(t);
  const old = reviewRunRoot(f, 7, "run-oldoldol");
  f.age(old.run, 8);
  const fresh = reviewRunRoot(f, 7, "run-freshfre");

  const r = f.run(["--pr", "7", "--root", f.root, "--apply"]);

  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(paths(r.out.removed), [old.run]);
  assert.ok(!existsSync(old.run));
  assert.deepEqual(paths(r.out.evicted), [...fresh.trees].sort());
  assert.deepEqual(r.out.failed, []);
});

test("(8) --pr <N> touches only the PR's run-* roots: a fix round root, a mutate copy, a finish tree and another PR's run root keep their installed directories", (t) => {
  const f = fixture(t);
  const mine = reviewRunRoot(f, 7);
  const others = [
    makeTree(join(f.root, "pr7", "fix-abcdefgh", "round-1")),
    makeTree(join(f.root, "pr7", "mutate")),
    makeTree(join(f.root, "pr7", "finish-impl-4076")),
    makeTree(join(f.root, "pr7", "merge-bot-1", "copy")),
    ...reviewRunRoot(f, 8, "run-otherppp").trees,
    makeTree(join(f.root, "pr70", "run-abcdefgh", "snapshot-abc1234")),
  ];

  const r = f.run(["--pr", "7", "--root", f.root, "--apply"]);

  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(paths(r.out.evicted), [...mine.trees].sort());
  for (const tree of others) assert.ok(existsSync(join(installedDir(tree), "pkg", "index.js")), `--pr 7 evicted ${tree}`);
});

test("(8) --pr <N> strips no directory that resolves to an enclosing repository", (t) => {
  const f = fixture(t);
  // pr7/ is itself a repository whose rules ignore node_modules/ at any depth
  // and whose own installed directory sits beside the run roots.
  const partition = join(f.root, "pr7");
  mkdirSync(partition, { recursive: true });
  gitIn(partition, "init", "-q");
  writeFileSync(join(partition, ".gitignore"), "node_modules/\n");
  mkdirSync(join(partition, "node_modules", "own"), { recursive: true });
  writeFileSync(join(partition, "node_modules", "own", "i.js"), "x");
  const run = join(partition, "run-abcdefgh");
  // A directory with no .git of its own, and one whose .git git cannot read:
  // each resolves to the enclosing repository.
  const plain = join(run, "plain");
  const broken = join(run, "broken");
  for (const d of [plain, broken]) {
    mkdirSync(join(d, "node_modules", "x"), { recursive: true });
    writeFileSync(join(d, "node_modules", "x", "i.js"), "x");
  }
  mkdirSync(join(broken, ".git"));

  const r = f.run(["--pr", "7", "--root", f.root, "--apply"]);

  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(r.out.evicted, []);
  assert.deepEqual(r.out.failed, []);
  assert.deepEqual(paths(r.out.skipped), [broken], "the directory git resolved to the enclosing repository was not named");
  for (const d of [plain, broken, partition]) assert.ok(existsSync(join(d, "node_modules")), `${d} lost its node_modules`);
  assert.ok(existsSync(join(partition, "node_modules", "own", "i.js")));
});

test("(8) --pr <N> removes an ignored symlink and leaves its target, and never follows a link out of the run root", (t) => {
  const f = fixture(t);
  const { run, trees } = reviewRunRoot(f);
  const outside = join(f.base, "outside");
  mkdirSync(outside);
  writeFileSync(join(outside, "keep.txt"), "kept");
  // `*.log` ignores the link; the second link is no ignored path of anyone's
  // and reaches a tree that holds an installed directory.
  symlinkSync(outside, join(trees[0], "ignored.log"));
  const elsewhere = makeTree(join(f.base, "elsewhere"));
  symlinkSync(elsewhere, join(run, "link-to-a-tree"));

  const r = f.run(["--pr", "7", "--root", f.root, "--apply"]);

  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(r.out.failed, []);
  assert.equal(lstatSyncOrNull(join(trees[0], "ignored.log")), null, "the ignored link survived");
  assert.ok(existsSync(join(outside, "keep.txt")), "the link's target was removed");
  assert.ok(existsSync(join(elsewhere, "node_modules", "pkg", "index.js")), "a link out of the run root was followed");
  assert.ok(lstatSyncOrNull(join(run, "link-to-a-tree")) !== null, "a link that is no ignored path was removed");
});

test("(8) --pr <N>: a repository inside an ignored directory goes with that directory, and is no tree of its own", (t) => {
  const f = fixture(t);
  const tree = makeTree(join(f.root, "pr7", "run-abcdefgh", "snapshot-abc1234"));
  const dep = join(tree, "node_modules", "from-git");
  mkdirSync(dep, { recursive: true });
  gitIn(dep, "init", "-q");
  writeFileSync(join(dep, ".gitignore"), "build/\n");
  mkdirSync(join(dep, "build"));
  writeFileSync(join(dep, "build", "out.js"), "x");

  const dry = f.run(["--pr", "7", "--root", f.root]);
  assert.deepEqual(paths(dry.out.evicted), [tree]);
  assert.deepEqual(dry.out.failed, []);
  const r = f.run(["--pr", "7", "--root", f.root, "--apply"]);

  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(paths(r.out.evicted), [tree]);
  assert.deepEqual(r.out.evicted[0].ignored, ["node_modules/"]);
  assert.deepEqual(r.out.failed, []);
  assert.ok(!existsSync(join(tree, "node_modules")));
});

test("(8) --pr <N>: a tree whose ignored path cannot be removed is named in failed with its error, and the other trees are still evicted", { skip: process.getuid?.() === 0 && "root ignores the read-only parent" }, (t) => {
  const f = fixture(t);
  const { trees } = reviewRunRoot(f);
  const stuck = makeTree(join(f.root, "pr7", "run-abcdefgh", "zz-stuck"), { installed: ["sub/node_modules/pkg/index.js"] });
  chmodSync(join(stuck, "sub"), 0o555);

  const r = f.run(["--pr", "7", "--root", f.root, "--apply"]);
  chmodSync(join(stuck, "sub"), 0o755);

  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(paths(r.out.failed), [stuck]);
  assert.match(r.out.failed[0].error, /^could not remove sub\/node_modules\//);
  assert.deepEqual(paths(r.out.evicted), [...trees].sort());
  for (const tree of trees) assert.ok(!existsSync(installedDir(tree)), `${tree} was not evicted after another tree failed`);
  assert.ok(existsSync(join(stuck, "sub", "node_modules")));
});

test("(8) --pr <N>: a second pass over an evicted run root evicts nothing and reports no failure", (t) => {
  const f = fixture(t);
  reviewRunRoot(f);
  const first = f.run(["--pr", "7", "--root", f.root, "--apply"]);
  assert.equal(first.out.evicted.length, 3);

  const second = f.run(["--pr", "7", "--root", f.root, "--apply"]);

  assert.equal(second.status, 0, second.stderr);
  assert.deepEqual(second.out.evicted, []);
  assert.deepEqual(second.out.failed, []);
});

// #4336. A directory evictTrees cannot evaluate is named under the receipt's
// `skipped`, after `failed`, and never in `failed`: the snapshot step's marker
// greps `"failed":[]` and must stay quiet about it.
test("(8) --pr <N> names a tree git will not answer for and a directory it cannot list under skipped, with failed [], and still evicts the other trees", { skip: process.getuid?.() === 0 && "root reads a mode-000 directory" }, (t) => {
  const f = fixture(t);
  const { run, trees } = reviewRunRoot(f);
  const broken = makeTree(join(run, "zz-broken"));
  chmodSync(join(broken, ".git"), 0);
  const locked = join(run, "zz-locked");
  mkdirSync(locked);
  chmodSync(locked, 0);

  const dry = f.run(["--pr", "7", "--root", f.root]);
  const r = f.run(["--pr", "7", "--root", f.root, "--apply"]);

  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(r.out.failed, []);
  assert.ok(r.stdout.includes('"failed":[]'), `the snapshot step's marker would fire: ${r.stdout}`);
  assert.deepEqual(Object.keys(r.out), ["applied", "ledger", "removed", "evicted", "kept", "failed", "skipped"]);
  assert.deepEqual(paths(r.out.skipped), [broken, locked]);
  assert.match(reasonOf(r.out.skipped, broken), /^git rev-parse --show-toplevel did not answer for it \(exit 128: /);
  assert.match(reasonOf(r.out.skipped, locked), /\((EACCES|EPERM)\)/);
  assert.deepEqual(paths(r.out.evicted), [...trees].sort());
  assert.ok(existsSync(installedDir(broken)), "a tree git would not answer for was evicted");
  assert.deepEqual(dry.out.skipped, r.out.skipped, "a dry run names different skips than --apply");
});

test("(8) --pr <N> and the root sweep print evicted and an empty skipped when nothing was skipped, and the sibling pass's receipt carries no such key", (t) => {
  const f = fixture(t);
  f.ledger();
  f.states({});
  reviewRunRoot(f);

  const pr = f.run(["--pr", "7", "--root", f.root, "--apply"]);
  const sweep = f.run(["--root", f.root]);
  const siblings = f.run(["--siblings", "--root", f.root]);

  assert.deepEqual(pr.out.skipped, []);
  assert.deepEqual(Object.keys(pr.out), ["applied", "ledger", "removed", "evicted", "kept", "failed", "skipped"]);
  assert.deepEqual(Object.keys(sweep.out), ["applied", "ledger", "removed", "evicted", "kept", "failed", "skipped", "unanswered"]);
  assert.deepEqual(Object.keys(siblings.out), ["applied", "ledger", "removed", "kept", "failed"]);
});

test("(8) --pr <N>: the runner a tree tracks or ignores is never listed as an ignored path", (t) => {
  const f = fixture(t);
  const tree = makeTree(join(f.root, "pr7", "run-abcdefgh", "snapshot-abc1234"), { installed: ["agent-test"] });
  appendFileSync(join(tree, ".gitignore"), "agent-test\n");

  const r = f.run(["--pr", "7", "--root", f.root, "--apply"]);

  assert.deepEqual(r.out.evicted, []);
  assert.ok(existsSync(join(tree, "agent-test")));
});

const lstatSyncOrNull = (p) => {
  try {
    return lstatSync(p);
  } catch (e) {
    if (e.code === "ENOENT") return null;
    throw e;
  }
};

test("(9) every refused invocation exits 2 and touches nothing", (t) => {
  const f = fixture(t);
  f.states({ 5: PR("MERGED") });
  const entry = f.dir("pr5", 8);
  const notDir = f.file("plain", 0);
  for (const [args, re] of [
    [["--apply"], /--root is required/],
    [["--root", "relative/root", "--apply"], /--root must be an absolute path/],
    [["--root", notDir, "--apply"], /is not a directory/],
    [["--root", join(f.base, "missing"), "--apply"], /is not a directory/],
    [["--root", f.root, "--pr", "x7", "--apply"], /--pr must be a PR number/],
    [["--root", f.root, "--pr", "7", "--after-rotate", "--apply"], /--after-rotate is the root sweep's/],
    [["--root", f.root, "--apply"], /no \.fleet\/ledger\.md/],
  ]) {
    const r = f.run(args);
    assert.equal(r.status, 2, `${args.join(" ")}: ${r.stdout}${r.stderr}`);
    assert.match(r.stderr, re);
    assert.equal(r.stdout, "", "a refusal printed a receipt");
    assert.ok(existsSync(entry), `${args.join(" ")} removed an entry`);
  }
  assert.deepEqual(f.run(["--root", f.root, "--apply"]).gh, [], "a refused root sweep asked gh");
});

// Another workspace's scratch root under the fixture's HOME: the key a second
// repository beside the fixture's own is given.
function otherWorkspaceKey(f) {
  const other = join(f.base, "other");
  const init = spawnSync("git", ["init", "-q", other], { env: GIT_ENV, encoding: "utf8" });
  assert.equal(init.status, 0, init.stderr);
  return scratchRoot({ cwd: other, home: f.home });
}

test("(9) a root sweep given another workspace's scratch root refuses, naming both, before reading the ledger or asking GitHub", (t) => {
  const f = fixture(t);
  const otherKey = otherWorkspaceKey(f);
  const pr5 = join(otherKey, "pr5");
  mkdirSync(pr5, { recursive: true });
  f.age(pr5, 8);
  // This workspace's #5 is MERGED: judged here, the other key's pr5/ would go.
  f.states({ 5: PR("MERGED") });
  for (const [ledger, setUp] of [
    ["a readable ledger", () => f.ledger()],
    ["no ledger", () => rmSync(f.ledgerPath, { recursive: true, force: true })],
    ["a ledger that cannot be read", () => mkdirSync(f.ledgerPath)],
  ]) {
    setUp();
    for (const args of [["--root", otherKey], ["--root", otherKey, "--apply"], ["--root", otherKey, "--after-rotate", "--apply"]]) {
      const r = f.run(args);
      const what = `${args.join(" ")} with ${ledger}`;
      assert.equal(r.status, 2, `${what}: ${r.stdout}${r.stderr}`);
      assert.match(r.stderr, /the root sweep .*--root must be this workspace's scratch root/, what);
      assert.ok(r.stderr.includes(f.root) && r.stderr.includes(otherKey), `${what}: the refusal does not name both roots: ${r.stderr}`);
      assert.doesNotMatch(r.stderr, /ledger\.md|ledger\.mjs/, `${what}: the ledger was looked at before the refusal`);
      assert.equal(r.stdout, "", `${what}: a refusal printed a receipt`);
      assert.ok(existsSync(pr5), `${what}: another workspace's pr5/ was removed`);
      assert.deepEqual(r.gh, [], `${what}: a refused root sweep asked gh`);
    }
  }
});

test("(9) `--pr` reads no ledger and asks GitHub nothing, so it does not check that `--root` is this workspace's own", (t) => {
  const f = fixture(t);
  const otherKey = otherWorkspaceKey(f);
  const run = join(otherKey, "pr5", "run-staleaaa");
  mkdirSync(run, { recursive: true });
  f.age(run, 8);
  const p = f.run(["--pr", "5", "--root", otherKey, "--apply"]);
  assert.equal(p.status, 0, p.stderr);
  assert.deepEqual(paths(p.out.removed), [run]);
});

test("(9) a root sweep whose own scratch root cannot be resolved refuses", (t) => {
  const f = fixture(t);
  f.ledger();
  f.states({ 5: PR("MERGED") });
  const entry = f.dir("pr5", 8);
  const nowhere = join(f.base, "nowhere");
  mkdirSync(nowhere);
  for (const args of [["--root", f.root], ["--root", f.root, "--apply"], ["--root", f.root, "--after-rotate", "--apply"]]) {
    const r = f.run(args, { cwd: nowhere, env: { GIT_CEILING_DIRECTORIES: f.base } });
    assert.equal(r.status, 2, `${args.join(" ")}: ${r.stdout}${r.stderr}`);
    assert.match(r.stderr, /the root sweep .*this workspace's scratch root, which could not be resolved/);
    assert.equal(r.stdout, "", "a refusal printed a receipt");
    assert.ok(existsSync(entry), `${args.join(" ")} removed an entry`);
    assert.deepEqual(r.gh, [], "a refused root sweep asked gh");
  }
});

test("(9) a root sweep or sibling pass under an empty HOME refuses, naming HOME, rather than comparing against a relative scratch root", (t) => {
  const f = fixture(t);
  f.ledger();
  f.states({ 5: PR("MERGED") });
  const entry = f.dir("pr5", 8);
  for (const args of [["--root", f.root], ["--root", f.root, "--apply"], ["--siblings", "--root", f.root, "--apply"]]) {
    const r = f.run(args, { env: { HOME: "" } });
    const what = args.join(" ");
    assert.equal(r.status, 2, `${what}: ${r.stdout}${r.stderr}`);
    assert.match(r.stderr, /this workspace's scratch root, which could not be resolved: \S+ is not absolute, so HOME is empty or relative/, what);
    assert.equal(r.stdout, "", `${what}: a refusal printed a receipt`);
    assert.ok(existsSync(entry), `${what} removed an entry`);
    assert.deepEqual(r.gh, [], `${what}: a refused invocation asked gh`);
  }
});

test("(9) a root sweep accepts its own scratch root however the caller reaches it: a trailing slash, or a linked worktree's cwd", (t) => {
  const f = fixture(t);
  f.ledger();
  f.states({ 5: PR("MERGED") });
  const entry = f.dir("pr5", 8);
  const linked = worktree(f, "7-impl-7", "implementer/7-impl-7");
  for (const [how, args, cwd] of [
    ["a trailing slash", ["--root", `${f.root}/`], f.repo],
    ["a linked worktree's cwd", ["--root", f.root], linked],
  ]) {
    const r = f.run(args, { cwd });
    assert.equal(r.status, 0, `${how}: ${r.stderr}`);
    assert.deepEqual(paths(r.out.removed), [entry], how);
  }
});

test("(9) a ledger that exists but cannot be read refuses under --after-rotate too", (t) => {
  const f = fixture(t);
  f.states({ 5: PR("MERGED") });
  const entry = f.dir("pr5");
  mkdirSync(f.ledgerPath);
  for (const args of [["--root", f.root, "--apply"], ["--root", f.root, "--after-rotate", "--apply"]]) {
    const r = f.run(args);
    assert.equal(r.status, 2, `${args.join(" ")}: ${r.stdout}${r.stderr}`);
    assert.match(r.stderr, /ledger\.mjs read .* failed/);
    assert.ok(existsSync(entry));
  }
});

test("(9) --after-rotate with no ledger judges keyed entries with no live token, receipt \"ledger\":null", (t) => {
  const f = fixture(t);
  f.states({ 5: PR("MERGED"), 6: PR("OPEN") });
  const merged = f.dir("pr5");
  const open = f.dir("pr6");

  const r = f.run(["--root", f.root, "--after-rotate", "--apply"]);

  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.out.ledger, null);
  assert.deepEqual(paths(r.out.removed), [merged]);
  assert.ok(!existsSync(merged) && existsSync(open));
});

test("(9) --after-rotate with a ledger holding a live merge-bot-<n> keeps every pr<N> and names the ledger", (t) => {
  const f = fixture(t);
  f.ledger([], ["merge-bot-3"]);
  f.states({ 5: PR("MERGED"), 7: PR("CLOSED") });
  const prs = [f.dir("pr5"), f.dir("pr7")];

  const r = f.run(["--root", f.root, "--after-rotate", "--apply"]);

  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.out.ledger, f.ledgerPath);
  assert.deepEqual(r.out.removed, []);
  for (const p of prs) assert.ok(existsSync(p), `${p} was removed under a carried merge bot`);
});

test("(9) a removal that fails lands in failed[], the sweep continues, and the receipt still reaches stdout at exit 0", { skip: process.getuid?.() === 0 && "root ignores the read-only parent" }, (t) => {
  const f = fixture(t);
  f.states({ 7: PR("OPEN") });
  const wedged = f.dir("pr7/run-wedgedaa", 8);
  f.dir("pr7/run-otherbbb", 8);
  chmodSync(join(f.root, "pr7"), 0o555);

  const r = f.run(["--pr", "7", "--root", f.root, "--apply"]);

  assert.equal(r.status, 0, r.stderr);
  assert.ok(r.out, `no receipt on stdout: ${r.stdout}`);
  assert.deepEqual(paths(r.out.failed), [join(f.root, "pr7", "run-otherbbb"), wedged].sort());
  assert.ok(r.out.failed.every((e) => typeof e.error === "string" && e.error.length > 0));
  assert.deepEqual(r.out.removed, []);
  assert.ok(existsSync(wedged));
});

// ---------------------------------------------------------------------------
// reports/<member>.json goes with the entry its member belongs to
// ---------------------------------------------------------------------------

test("(10) each report family goes with its anchor: PR reports with pr<M>/, impl reports with impl-<N>/, a bot's after 7 idle days", (t) => {
  const f = fixture(t);
  f.ledger();
  f.states({ 5: PR("MERGED"), 6: PR("OPEN"), 7: PR("CLOSED"), 30: ISSUE("CLOSED"), 31: ISSUE("OPEN"), 32: ISSUE("OPEN") });
  const rep = (name, days = 1) => f.file(`reports/${name}`, days);
  const gone = [
    rep("fix-pr-5.json"), rep("fix-pr-5-b.json"), rep("finisher-pr-5.json"), rep("review-pr-5.json"),
    rep("finisher-pr-7.json"),
    rep("impl-30.json"), rep("impl-30-b.json"),
    rep("impl-32.json", 8),
    rep("merge-bot-9.json", 8),
    rep("notes.txt", 8),
  ];
  const stays = [
    rep("fix-pr-6.json", 8), // PR #6 is OPEN, however old the file is
    rep("impl-31.json"), // issue #31 is OPEN and the file is young
    rep("merge-bot-10.json", 1),
    rep("scratch-today.txt", 1),
  ];

  const r = f.run(["--root", f.root, "--apply"]);

  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(paths(r.out.removed), [...gone].sort());
  for (const p of gone) assert.ok(!existsSync(p), `${p} survived`);
  for (const p of stays) assert.ok(existsSync(p), `${p} was removed`);
  assert.ok(existsSync(join(f.root, "reports")), "reports/ itself was removed");
  assert.equal(reasonOf(r.out.removed, join(f.root, "reports", "fix-pr-5.json")), "PR #5 is MERGED");
  assert.equal(reasonOf(r.out.removed, join(f.root, "reports", "impl-30.json")), "issue #30 is CLOSED");
  assert.match(reasonOf(r.out.kept, join(f.root, "reports", "fix-pr-6.json")), /PR #6 is OPEN/);
  assert.match(reasonOf(r.out.kept, join(f.root, "reports", "impl-31.json")), /issue #31 is OPEN; modified within 7 days/);
  assert.match(reasonOf(r.out.kept, join(f.root, "reports", "merge-bot-10.json")), /modified within 7 days/);
});

test("(10) a report goes with its anchor although no pr<M>/ or impl-<N>/ directory exists, and a dry run removes nothing", (t) => {
  const f = fixture(t);
  f.ledger();
  f.states({ 5: PR("MERGED"), 30: ISSUE("CLOSED") });
  const pr = f.file("reports/fix-pr-5.json");
  const impl = f.file("reports/impl-30.json");

  const dry = f.run(["--root", f.root]);
  assert.equal(dry.status, 0, dry.stderr);
  assert.equal(dry.out.applied, false);
  assert.deepEqual(paths(dry.out.removed), [impl, pr].sort());
  assert.ok(existsSync(pr) && existsSync(impl), "a dry run removed a report");

  const r = f.run(["--root", f.root, "--apply"]);
  assert.deepEqual(paths(r.out.removed), [impl, pr].sort());
  assert.ok(!existsSync(pr) && !existsSync(impl));
});

test("(10) a live token keeps its member's report: a PR's and an OPEN ticket's", (t) => {
  const f = fixture(t);
  f.ledger(
    ["#40 impl-40=PR#41 → PR#41 · fix-pr-41", "#50 impl-50-b", "#60 impl-60=PR#61 → PR#61 · review=member:review-pr-61"],
    ["impl-40=PR#41", "fix-pr-41", "impl-50-b", "impl-60=PR#61"],
  );
  f.states({ 41: PR("MERGED"), 51: PR("MERGED"), 61: PR("CLOSED"), 50: ISSUE("OPEN"), 70: ISSUE("OPEN") });
  const held = {
    "fix-pr-41.json": /live fix-pr-41/,
    "review-pr-61.json": /live review-pr-61/,
    "impl-50.json": /issue #50 is OPEN and live impl-50-b/,
    "impl-50-b.json": /issue #50 is OPEN and live impl-50-b/,
  };
  for (const name of Object.keys(held)) f.file(`reports/${name}`, 8);
  // The same files with no live member: gone, so the holds above are what kept them.
  const idleBot = f.file("reports/merge-bot-8.json", 8);
  const idleImpl = f.file("reports/impl-70.json", 8);

  const r = f.run(["--root", f.root, "--apply"]);

  assert.equal(r.status, 0, r.stderr);
  for (const [name, why] of Object.entries(held)) {
    const p = join(f.root, "reports", name);
    assert.ok(existsSync(p), `${name} was removed while its member is live`);
    assert.match(reasonOf(r.out.kept, p), why);
  }
  assert.deepEqual(paths(r.out.removed), [idleBot, idleImpl].sort());
});

test("(10) a live merge-bot holds every PR-bound report, as it holds every pr<N>", (t) => {
  const f = fixture(t);
  f.ledger([], ["merge-bot-2"]);
  f.states({ 5: PR("MERGED"), 30: ISSUE("CLOSED") });
  const pr = f.file("reports/fix-pr-5.json");
  const impl = f.file("reports/impl-30.json");

  const r = f.run(["--root", f.root, "--apply"]);

  assert.equal(r.status, 0, r.stderr);
  assert.equal(reasonOf(r.out.kept, pr), "live merge-bot-2 holds every pr<N>");
  assert.ok(existsSync(pr));
  assert.deepEqual(paths(r.out.removed), [impl], "a live merge bot holds pr<N> reclamation only");
});

test("(10) reports/ is never aged out whole: an idle directory holding a live bot's report keeps it", (t) => {
  const f = fixture(t);
  f.ledger([], ["merge-bot-9"]);
  f.states({});
  const bot = f.file("reports/merge-bot-9.json", 8);
  f.age(join(f.root, "reports"), 8);

  const r = f.run(["--root", f.root, "--apply"]);

  assert.equal(r.status, 0, r.stderr);
  assert.ok(existsSync(bot), "the live bot's report went with its idle reports/ directory");
  assert.match(reasonOf(r.out.kept, bot), /live token merge-bot-9 appears in its name/);
  assert.deepEqual(r.out.removed, []);
});

test("(10) a lookup GitHub could not answer keeps the reports that name that number", (t) => {
  const f = fixture(t);
  f.ledger();
  f.states({ 5: { error: { message: "boom" } } });
  const pr = f.file("reports/fix-pr-5.json", 8);
  const unkeyed = f.file("reports/notes.txt", 8);

  const r = f.run(["--root", f.root, "--apply"]);

  assert.equal(r.status, 0, r.stderr);
  assert.ok(existsSync(pr), "a report was removed on a lookup that gave no answer");
  assert.deepEqual(paths(r.out.removed), [unkeyed], "the age rule still runs on an unkeyed file");
});

// ---------------------------------------------------------------------------
// reports/<member>.check.json goes with <member>.json, under the same verdict
// ---------------------------------------------------------------------------

test("(10) a member's check record goes with its report: PR check records with pr<M>/, impl check records with impl-<N>/", (t) => {
  const f = fixture(t);
  f.ledger();
  f.states({ 5: PR("MERGED"), 6: PR("OPEN"), 7: PR("CLOSED"), 30: ISSUE("CLOSED"), 31: ISSUE("OPEN") });
  const rep = (name, days = 1) => f.file(`reports/${name}`, days);
  const gone = [
    rep("fix-pr-5.json"), rep("fix-pr-5.check.json"), rep("fix-pr-5-b.check.json"),
    rep("finisher-pr-5.check.json"), rep("review-pr-5.check.json"), rep("finisher-pr-7.check.json"),
    rep("impl-30.json"), rep("impl-30.check.json"), rep("impl-30-b.check.json"),
  ];
  const stays = [
    rep("fix-pr-6.check.json", 8), // PR #6 is OPEN, however old the record is
    rep("impl-31.check.json"), // issue #31 is OPEN and the record is young
  ];

  const r = f.run(["--root", f.root, "--apply"]);

  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(paths(r.out.removed), [...gone].sort());
  for (const p of gone) assert.ok(!existsSync(p), `${p} survived`);
  for (const p of stays) assert.ok(existsSync(p), `${p} was removed`);
  assert.equal(reasonOf(r.out.removed, join(f.root, "reports", "fix-pr-5.check.json")), "PR #5 is MERGED");
  assert.equal(reasonOf(r.out.removed, join(f.root, "reports", "impl-30.check.json")), "issue #30 is CLOSED");
  assert.match(reasonOf(r.out.kept, join(f.root, "reports", "fix-pr-6.check.json")), /PR #6 is OPEN/);
  assert.match(reasonOf(r.out.kept, join(f.root, "reports", "impl-31.check.json")), /issue #31 is OPEN; modified within 7 days/);
});

test("(10) a live token keeps its member's check record as it keeps its report", (t) => {
  const f = fixture(t);
  f.ledger(
    ["#40 impl-40=PR#41 → PR#41 · fix-pr-41", "#50 impl-50-b", "#60 impl-60=PR#61 → PR#61 · review=member:review-pr-61"],
    ["impl-40=PR#41", "fix-pr-41", "impl-50-b", "impl-60=PR#61"],
  );
  f.states({ 41: PR("MERGED"), 61: PR("CLOSED"), 50: ISSUE("OPEN"), 70: ISSUE("OPEN") });
  const held = {
    "fix-pr-41.check.json": /live fix-pr-41/,
    "review-pr-61.check.json": /live review-pr-61/,
    "impl-50.check.json": /issue #50 is OPEN and live impl-50-b/,
    "impl-50-b.check.json": /issue #50 is OPEN and live impl-50-b/,
  };
  for (const name of Object.keys(held)) f.file(`reports/${name}`, 8);
  // The same records with no live member: gone, so the holds above are what kept them.
  const idleImpl = f.file("reports/impl-70.check.json", 8);

  const r = f.run(["--root", f.root, "--apply"]);

  assert.equal(r.status, 0, r.stderr);
  for (const [name, why] of Object.entries(held)) {
    const p = join(f.root, "reports", name);
    assert.ok(existsSync(p), `${name} was removed while its member is live`);
    assert.match(reasonOf(r.out.kept, p), why);
  }
  assert.deepEqual(paths(r.out.removed), [idleImpl]);
});

test("(10) a live merge-bot holds every PR-bound check record, and a lookup GitHub could not answer keeps it", (t) => {
  const bot = fixture(t);
  bot.ledger([], ["merge-bot-2"]);
  bot.states({ 5: PR("MERGED"), 30: ISSUE("CLOSED") });
  const pr = bot.file("reports/fix-pr-5.check.json");
  const impl = bot.file("reports/impl-30.check.json");

  const r = bot.run(["--root", bot.root, "--apply"]);

  assert.equal(r.status, 0, r.stderr);
  assert.equal(reasonOf(r.out.kept, pr), "live merge-bot-2 holds every pr<N>");
  assert.ok(existsSync(pr));
  assert.deepEqual(paths(r.out.removed), [impl], "a live merge bot holds pr<N> reclamation only");

  const down = fixture(t);
  down.ledger();
  down.states({ 5: { error: { message: "boom" } }, 30: { error: { message: "boom" } } });
  const kept = [down.file("reports/fix-pr-5.check.json", 8), down.file("reports/impl-30.check.json", 8)];

  const d = down.run(["--root", down.root, "--apply"]);

  assert.equal(d.status, 0, d.stderr);
  for (const p of kept) assert.ok(existsSync(p), "a check record was removed on a lookup that gave no answer");
});

test("(10) a check record is judged on the resolved type of its number, as its report is", (t) => {
  const f = fixture(t);
  f.ledger();
  f.states({ 5: ISSUE("CLOSED"), 30: PR("OPEN") });
  const prAsIssue = f.file("reports/fix-pr-5.check.json", 8);
  const implAsPr = f.file("reports/impl-30.check.json", 8);
  const youngPrAsIssue = f.file("reports/finisher-pr-5.check.json", 1);

  const r = f.run(["--root", f.root, "--apply"]);

  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(paths(r.out.removed), [prAsIssue, implAsPr].sort(), "a mistyped number falls to age");
  assert.ok(existsSync(youngPrAsIssue));
  assert.match(reasonOf(r.out.kept, youngPrAsIssue), /#5 is a Issue, not a pull request; modified within 7 days/);
});

test("(10) merge-bot and unkeyed check records, and names with another or a repeated infix, are judged by age alone", (t) => {
  const f = fixture(t);
  f.ledger();
  // PR #5 is OPEN, so a keyed verdict would keep its idle files; age alone removes them. Issue #30
  // is CLOSED, so a keyed verdict would remove its young files; age alone keeps them.
  f.states({ 5: PR("OPEN"), 30: ISSUE("CLOSED") });
  const gone = [
    f.file("reports/merge-bot-9.check.json", 8),
    f.file("reports/notes.check.json", 8),
    f.file("reports/fix-pr-5.check.check.json", 8),
    f.file("reports/fix-pr-5.checkx.json", 8),
  ];
  const stays = [
    f.file("reports/merge-bot-10.check.json", 1),
    f.file("reports/impl-30.check.check.json", 1),
    f.file("reports/impl-30.checkx.json", 1),
  ];

  const r = f.run(["--root", f.root, "--apply"]);

  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(paths(r.out.removed), [...gone].sort());
  for (const p of stays) assert.ok(existsSync(p), `${p} was removed`);
  assert.match(reasonOf(r.out.kept, join(f.root, "reports", "merge-bot-10.check.json")), /modified within 7 days/);
});

test("(10) a `reports` that is a file, not a directory, is judged as any other entry", (t) => {
  const f = fixture(t);
  f.ledger();
  f.states({});
  const lone = f.file("reports", 8);

  const r = f.run(["--root", f.root, "--apply"]);

  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(paths(r.out.removed), [lone]);
});

test("(10) a `reports` that is a link is unlinked as any other entry, never read through into its target", (t) => {
  const f = fixture(t);
  f.ledger();
  f.states({});
  const target = join(f.base, "outside");
  mkdirSync(target);
  const inside = join(target, "merge-bot-9.json");
  writeFileSync(inside, "x");
  const link = join(f.root, "reports");
  symlinkSync(target, link);
  f.age(target, 8);
  spawnSync("touch", ["-h", "-t", "200001010000", link]);

  const r = f.run(["--root", f.root, "--apply"]);

  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(paths(r.out.removed), [link]);
  assert.ok(!existsSync(link) && existsSync(inside), "a report under the link's target was reached through the link");
});

test("(10) a `reports` whose type cannot be read is kept, never aged out whole", { skip: process.getuid?.() === 0 && "root ignores the unsearchable root" }, (t) => {
  const f = fixture(t);
  f.ledger();
  f.states({});
  const bot = f.file("reports/merge-bot-9.json", 8);
  f.age(join(f.root, "reports"), 8);
  // Listable but not searchable: the names read, an lstat of any of them fails EACCES.
  chmodSync(f.root, 0o444);
  let r;
  try {
    r = f.run(["--root", f.root, "--apply"]);
  } finally {
    chmodSync(f.root, 0o755);
  }

  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(r.out.removed, []);
  assert.match(reasonOf(r.out.kept, join(f.root, "reports")), /its type cannot be read: EACCES/);
  assert.ok(existsSync(bot));
});

// The sibling pass: `--root` names the live key, the fixture's own scratch
// root `f.root`. Returns the fixture with that root aged 8 d, plus the scratch
// parent, `dev`, the device the fixture's directories are on (a bigint, add
// `1n` for another device), and `key()`, which makes a sibling key the way
// scratchRoot() names one: `<folder>-<first 8 hex of the sha256 of checkout>`,
// its `checkout-path` holding `content` (none when null; by default the
// checkout and `dev`), everything under it aged `days`.
function siblingFixture(t) {
  const f = fixture(t);
  f.age(f.root, 8);
  const parent = dirname(f.root);
  const dev = lstatSync(f.base, { bigint: true }).dev;
  const key = (checkout, { days = 8, content = `${checkout}\n${dev}\n`, name = null } = {}) => {
    const path = join(parent, name ?? `${basename(checkout)}-${createHash("sha256").update(checkout).digest("hex").slice(0, 8)}`);
    mkdirSync(path, { recursive: true });
    if (content !== null) writeFileSync(join(path, "checkout-path"), content);
    f.age(path, days);
    return path;
  };
  // A checkout path with nothing at it, the directory that held it present.
  const gone = (name) => {
    mkdirSync(join(f.base, "gone"), { recursive: true });
    return join(f.base, "gone", name);
  };
  return { ...f, parent, key, gone, dev };
}

test("(11) a sibling key whose checkout still exists is kept however idle, with its pr<N> partition, the reason naming the checkout", (t) => {
  const f = siblingFixture(t);
  const checkout = join(f.base, "elsewhere");
  mkdirSync(checkout);
  const key = f.key(checkout, { days: 0 });
  mkdirSync(join(key, "pr7", "run-1"), { recursive: true });
  writeFileSync(join(key, "pr7", "run-1", "review.json"), "x");
  f.age(key, 8);

  const r = f.run(["--siblings", "--root", f.root, "--apply"]);

  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(r.out.removed, []);
  assert.deepEqual(paths(r.out.kept), [key]);
  assert.equal(reasonOf(r.out.kept, key), `its checkout ${checkout} still exists, so its own phase 0 reclaims it`);
  assert.equal(r.out.kept[0].idle, true, "nothing under the key was modified in 7 days");
  assert.ok(existsSync(join(key, "pr7", "run-1", "review.json")), "a key whose checkout exists lost its partition");
  assert.equal(r.gh.length, 0, "the sibling pass asks GitHub nothing");
});

test("(11) a sibling key whose checkout is gone, the directory that held it present, is removed whole after 8 d idle and kept after 6; non-key entries and the live key are untouched", (t) => {
  const f = siblingFixture(t);
  const old = f.key(f.gone("old"), { days: 0 });
  mkdirSync(join(old, "pr7", "run-1"), { recursive: true });
  writeFileSync(join(old, "pr7", "run-1", "review.json"), "x");
  f.age(old, 8);
  const young = f.key(f.gone("young"), { days: 6 });
  const legacy = join(f.parent, "pr1234");
  mkdirSync(legacy);
  f.age(legacy, 8);
  const loose = join(f.parent, "loose.json");
  writeFileSync(loose, "x");
  f.age(loose, 8);
  const liveFile = join(f.root, "pr40", "run-1", "review.json");
  mkdirSync(dirname(liveFile), { recursive: true });
  writeFileSync(liveFile, "x");
  f.age(f.root, 8);

  const dry = f.run(["--siblings", "--root", f.root]);

  assert.equal(dry.status, 0, dry.stderr);
  assert.equal(dry.out.applied, false);
  assert.equal(dry.out.ledger, null, "the sibling pass reads no ledger");
  assert.deepEqual(paths(dry.out.removed), [old]);
  assert.equal(reasonOf(dry.out.removed, old), `its checkout ${f.gone("old")} is gone and nothing under it changed in 7 days`);
  assert.deepEqual(paths(dry.out.kept), [young]);
  assert.equal(reasonOf(dry.out.kept, young), "sibling key modified within 7 days");
  assert.equal(dry.out.kept[0].idle, false);
  assert.ok(existsSync(old), "a dry run removed");

  const r = f.run(["--siblings", "--root", f.root, "--apply"]);

  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.out.applied, true);
  assert.deepEqual(paths(r.out.removed), [old]);
  assert.deepEqual(paths(r.out.kept), [young]);
  assert.deepEqual(r.out.failed, []);
  assert.ok(!existsSync(old), "the idle key whose checkout is gone survived --apply");
  assert.ok(existsSync(young), "a key modified 6 days ago was removed");
  assert.ok(existsSync(legacy) && existsSync(loose), "a non-key entry under the scratch parent was touched");
  assert.ok(existsSync(liveFile), "the live key was touched by the sibling pass");
  assert.equal(r.gh.length, 0, "the sibling pass asks GitHub nothing");
});

test("(11) a sibling key whose checkout and the directory that held it are both gone is kept, the reason naming both", (t) => {
  const f = siblingFixture(t);
  const checkout = join(f.base, "unplugged", "repo");
  const key = f.key(checkout);

  const r = f.run(["--siblings", "--root", f.root, "--apply"]);

  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(r.out.removed, []);
  assert.equal(reasonOf(r.out.kept, key), `neither its checkout ${checkout} nor ${dirname(checkout)}, the directory that held it, exists`);
  assert.equal(r.out.kept[0].idle, true);
  assert.ok(existsSync(key), "a key whose checkout's parent is gone was removed");
});

test("(11) a sibling key with no checkout-path, one holding a path alone, a relative path, a non-numeric device or a third line, or one whose path does not hash to the key's suffix is kept as having no checkout file", (t) => {
  const f = siblingFixture(t);
  const checkout = f.gone("repo");
  // Named for the sha256 of exactly what each file holds, so the hash check
  // passes and only the path-and-device rule can keep them.
  const hex8 = (s) => createHash("sha256").update(s).digest("hex").slice(0, 8);
  const none = f.key(checkout, { content: null, name: "none-11111111" });
  const pathOnly = f.key(checkout, { content: `${checkout}\n`, name: `path-only-${hex8(checkout)}` });
  const relative = f.key(checkout, { content: `gone/repo\n${f.dev}\n`, name: `relative-${hex8("gone/repo")}` });
  const oneLineRelative = f.key(checkout, { content: "gone/repo\n", name: `one-line-relative-${hex8("gone/repo")}` });
  const letters = f.key(checkout, { content: `${checkout}\nsdb1\n`, name: `letters-${hex8(checkout)}` });
  const empty = f.key(checkout, { content: "", name: "empty-44444444" });
  assert.ok(!createHash("sha256").update(checkout).digest("hex").startsWith("33333333"));
  const mismatch = f.key(checkout, { name: "mismatch-33333333" });
  const threeLines = f.key(checkout, { content: `${checkout}\n${f.dev}\n${f.dev}\n`, name: `three-lines-${hex8(checkout)}` });
  const twoPaths = f.key(checkout, { content: `${checkout}\n${checkout}\n`, name: `two-paths-${hex8(checkout)}` });

  const r = f.run(["--siblings", "--root", f.root, "--apply"]);

  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(r.out.removed, []);
  const all = [none, pathOnly, relative, oneLineRelative, letters, empty, mismatch, threeLines, twoPaths];
  assert.deepEqual(paths(r.out.kept), [...all].sort());
  assert.equal(reasonOf(r.out.kept, none), "no checkout file: checkout-path is missing");
  assert.equal(reasonOf(r.out.kept, pathOnly), "no checkout file: checkout-path records no device");
  for (const k of [relative, oneLineRelative, letters, empty, threeLines, twoPaths]) {
    assert.equal(reasonOf(r.out.kept, k), "no checkout file: checkout-path holds no absolute path and device number", k);
  }
  assert.equal(reasonOf(r.out.kept, mismatch), `no checkout file: ${checkout} does not hash to the key's suffix 33333333`);
  for (const k of all) assert.ok(existsSync(k), `${k} was removed`);
  assert.ok(r.out.kept.every((e) => e.idle === true));
});

test("(11) a sibling key whose checkout-path ends without a newline is read the same", (t) => {
  const f = siblingFixture(t);
  const checkout = f.gone("bare");
  const key = f.key(checkout, { content: `${checkout}\n${f.dev}` });

  const r = f.run(["--siblings", "--root", f.root, "--apply"]);

  assert.equal(r.status, 0, r.stderr);
  assert.equal(reasonOf(r.out.removed, key), `its checkout ${checkout} is gone and nothing under it changed in 7 days`);
});

test("(11) a sibling key whose checkout is gone, the directory that held it on another device than the one recorded, is kept whole with the reason, however idle", (t) => {
  const f = siblingFixture(t);
  const checkout = f.gone("repo");
  const key = f.key(checkout, { content: `${checkout}\n${f.dev + 1n}\n` });
  mkdirSync(join(key, "pr7", "run-1"), { recursive: true });
  writeFileSync(join(key, "pr7", "run-1", "review.json"), "x");
  f.age(key, 8);

  const r = f.run(["--siblings", "--root", f.root, "--apply"]);

  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(r.out.removed, []);
  assert.deepEqual(paths(r.out.kept), [key]);
  assert.equal(reasonOf(r.out.kept, key), `its checkout ${checkout} is gone, but ${dirname(checkout)}, the directory that held it, is on device ${f.dev} and the checkout was on device ${f.dev + 1n}: its drive may not be mounted`);
  assert.equal(r.out.kept[0].idle, true);
  assert.ok(existsSync(join(key, "pr7", "run-1", "review.json")), "a key whose drive may not be mounted lost its partition");
});

test("(11) --siblings --apply writes the live key's checkout-path holding the workspace's canonical path and its device, rewrites only one that says anything else, and a dry run writes nothing", (t) => {
  const f = siblingFixture(t);
  const file = join(f.root, "checkout-path");
  const link = join(f.base, "route");
  symlinkSync(f.repo, link);
  const canonical = realpathSync(f.repo);
  const right = `${canonical}\n${f.dev}\n`;

  const dry = f.run(["--siblings", "--root", f.root]);
  assert.equal(dry.status, 0, dry.stderr);
  assert.ok(!existsSync(file), "a dry run wrote the checkout file");

  const r = f.run(["--siblings", "--root", f.root, "--apply"], { cwd: link });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(r.out.failed, []);
  assert.equal(readFileSync(file, "utf8"), right);
  assert.deepEqual(readdirSync(f.root), ["checkout-path"], "the temp file was left behind");

  f.age(file, 8);
  const before = lstatSync(file).mtimeMs;
  const again = f.run(["--siblings", "--root", f.root, "--apply"]);
  assert.equal(again.status, 0, again.stderr);
  assert.equal(readFileSync(file, "utf8"), right);
  assert.equal(lstatSync(file).mtimeMs, before, "a checkout file already right was rewritten");

  // Another path, another device, a path alone and a device alone each have it rewritten.
  for (const stale of ["/somewhere/else\n", `${canonical}\n${f.dev + 1n}\n`, `${canonical}\n`, `/somewhere/else\n${f.dev}\n`]) {
    writeFileSync(file, stale);
    const fixed = f.run(["--siblings", "--root", f.root, "--apply"]);
    assert.equal(fixed.status, 0, fixed.stderr);
    assert.equal(readFileSync(file, "utf8"), right, `${JSON.stringify(stale)} was not rewritten`);
  }
});

test("(11) a checkout-path write that fails is listed in failed[] and the other keys are still judged", { skip: process.getuid?.() === 0 && "root writes the read-only key" }, (t) => {
  const f = siblingFixture(t);
  const old = f.key(f.gone("old"));
  chmodSync(f.root, 0o555);
  let r;
  try {
    r = f.run(["--siblings", "--root", f.root, "--apply"]);
  } finally {
    chmodSync(f.root, 0o755);
  }

  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.out.failed.length, 1, JSON.stringify(r.out.failed));
  assert.equal(r.out.failed[0].path, join(f.root, "checkout-path"));
  assert.match(r.out.failed[0].error, /EACCES/);
  assert.deepEqual(paths(r.out.removed), [old]);
  assert.ok(!existsSync(join(f.root, "checkout-path")));
});

test("(11) a checkout-path rename that fails leaves no temp file behind", (t) => {
  const f = siblingFixture(t);
  // A non-empty directory where the file goes: the temp file is written, and
  // the rename over it fails.
  mkdirSync(join(f.root, "checkout-path", "held"), { recursive: true });

  const r = f.run(["--siblings", "--root", f.root, "--apply"]);

  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.out.failed.length, 1, JSON.stringify(r.out.failed));
  assert.equal(r.out.failed[0].path, join(f.root, "checkout-path"));
  assert.deepEqual(readdirSync(f.root), ["checkout-path"], "the temp file was left behind");
});

test("(11) a sibling key whose checkout-path is not a regular file is kept as having no checkout file, and the pass does not block reading it", (t) => {
  const f = siblingFixture(t);
  const key = f.key(f.gone("fifo"), { content: null });
  const made = spawnSync("mkfifo", [join(key, "checkout-path")]);
  if (made.status !== 0) return t.skip("mkfifo unavailable");

  const r = f.run(["--siblings", "--root", f.root, "--apply"], { timeout: 20_000 });

  assert.equal(r.signal, null, "the sibling pass blocked reading a FIFO checkout-path");
  assert.equal(r.status, 0, r.stderr);
  assert.equal(reasonOf(r.out.kept, key), "no checkout file: checkout-path is not a regular file");
  assert.ok(existsSync(key), "a key whose checkout-path is a FIFO was removed");
});

test("(11) a sibling key whose checkout-path cannot be read is kept as having no checkout file", { skip: process.getuid?.() === 0 && "root reads the unreadable file" }, (t) => {
  const f = siblingFixture(t);
  const key = f.key(f.gone("locked"));
  chmodSync(join(key, "checkout-path"), 0o000);

  const r = f.run(["--siblings", "--root", f.root, "--apply"]);

  assert.equal(r.status, 0, r.stderr);
  assert.equal(reasonOf(r.out.kept, key), "no checkout file: checkout-path cannot be read (EACCES)");
  assert.ok(existsSync(key), "a key whose checkout-path cannot be read was removed");
});

test("(11) a sibling key whose checkout is a dangling symlink is kept, since something is at the path", (t) => {
  const f = siblingFixture(t);
  const checkout = f.gone("link");
  symlinkSync(join(f.base, "nowhere"), checkout);
  const key = f.key(checkout);

  const r = f.run(["--siblings", "--root", f.root, "--apply"]);

  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(r.out.removed, []);
  assert.equal(reasonOf(r.out.kept, key), `its checkout ${checkout} still exists, so its own phase 0 reclaims it`);
  assert.ok(existsSync(key), "a key whose checkout is a dangling symlink was removed");
});

test("(11) a sibling key whose checkout sat under what is now a file reads as gone, the file present, and is removed after 8 d idle", (t) => {
  const f = siblingFixture(t);
  const held = f.gone("now-a-file");
  writeFileSync(held, "x");
  const checkout = join(held, "repo");
  const key = f.key(checkout);

  const r = f.run(["--siblings", "--root", f.root, "--apply"]);

  assert.equal(r.status, 0, r.stderr);
  assert.equal(reasonOf(r.out.removed, key), `its checkout ${checkout} is gone and nothing under it changed in 7 days`);
  assert.ok(!existsSync(key), "a key whose checkout's path runs through a file survived --apply");
});

test("(11) a sibling key whose checkout cannot be looked at is kept, with the error", { skip: process.getuid?.() === 0 && "root searches the unsearchable directory" }, (t) => {
  const f = siblingFixture(t);
  const locked = join(f.base, "locked");
  mkdirSync(locked);
  const checkout = join(locked, "repo");
  const key = f.key(checkout);
  chmodSync(locked, 0o600);
  let r;
  try {
    r = f.run(["--siblings", "--root", f.root, "--apply"]);
  } finally {
    chmodSync(locked, 0o755);
  }

  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(r.out.removed, []);
  const reason = reasonOf(r.out.kept, key);
  assert.ok(reason.startsWith(`whether its checkout ${checkout} exists cannot be told: EACCES`), reason);
  assert.ok(existsSync(key), "a key whose checkout cannot be looked at was removed");
});

test("(11) the root sweep neither removes nor lists an 8-day-old checkout-path in the live key", (t) => {
  const f = fixture(t);
  f.ledger();
  f.states({});
  const file = f.file("checkout-path", 8);
  const stray = f.file("stray.txt", 8);

  const r = f.run(["--root", f.root, "--apply"]);

  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(paths(r.out.removed), [stray], "the sweep ran");
  assert.ok(![...r.out.removed, ...r.out.kept].some((e) => e.path === file), "the root sweep judged checkout-path");
  assert.ok(existsSync(file), "the root sweep removed checkout-path");
});

test("(11) a key-shaped file or a symlink under the scratch parent is never removed by the sibling pass", (t) => {
  const f = siblingFixture(t);
  const file = join(f.parent, "dump-deadbeef");
  writeFileSync(file, "x");
  f.age(file, 8);
  const target = join(f.base, "elsewhere");
  mkdirSync(target);
  f.age(target, 8);
  const link = join(f.parent, "link-cafebabe");
  symlinkSync(target, link);
  // Aged too, so a pass that admitted links as keys would find nothing fresh and remove it.
  spawnSync("touch", ["-h", "-t", "200001010000", link]);

  const r = f.run(["--siblings", "--root", f.root, "--apply"]);

  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(r.out.removed, []);
  assert.ok(existsSync(file) && existsSync(link) && existsSync(target), "a non-directory or a link was judged as a key");
});

test("(11) the sibling pass refuses a root that is not this workspace's own scratch root", (t) => {
  const f = siblingFixture(t);
  const stale = join(f.parent, "impl-tool-aaaaaaaa");
  mkdirSync(stale);
  f.age(stale, 8);
  const notKey = join(f.parent, "not-a-key");
  mkdirSync(notKey);
  const outside = join(f.base, "outside-abcdef12");
  mkdirSync(outside);
  f.age(outside, 8);
  const plain = join(f.base, "root");
  mkdirSync(plain);

  const bad = [
    ["--siblings", "--root", notKey],
    ["--siblings", "--root", outside],
    ["--siblings", "--root", plain],
    // Another key under the same parent: accepted, it would judge the live key.
    ["--siblings", "--root", stale, "--apply"],
    ["--siblings", "--pr", "5", "--root", f.root],
    ["--siblings", "--after-rotate", "--root", f.root],
  ];
  for (const args of bad) {
    const r = f.run(args);
    assert.equal(r.status, 2, `${args.join(" ")} was accepted: ${r.stdout}`);
  }
  assert.ok(existsSync(stale) && existsSync(outside) && existsSync(f.root), "a refused invocation removed something");
});

test("(11) a sibling key judged removable is judged again just before removal: kept once its checkout reappears, its checkout file changes, or it is written to", (t) => {
  const cases = [
    ["its checkout reappears", (k, c) => c, (k, c) => `its checkout ${c} still exists, so its own phase 0 reclaims it`],
    ["its checkout file changes", (k) => join(k, "checkout-path"), () => /^no checkout file: /],
    ["it is written to", (k) => join(k, "fresh.txt"), () => "sibling key modified within 7 days"],
  ];
  for (const [what, target, reason] of cases) {
    const f = siblingFixture(t);
    const [earlier, later] = [f.gone("first"), f.gone("second")].map((c) => ({ c, k: f.key(c) })).sort((x, y) => (x.k < y.k ? -1 : 1));
    // An `rm` that, removing the earlier key, has another run touch the later one.
    writeExecStub(join(f.base, "bin", "rm"), `#!/bin/sh\nfor a in "$@"; do [ "$a" = "$RACE_ON" ] && : > "$RACE_WRITE"; done\nexec /bin/rm "$@"\n`);

    const r = f.run(["--siblings", "--root", f.root, "--apply"], { env: { RACE_ON: earlier.k, RACE_WRITE: target(later.k, later.c) } });

    assert.equal(r.status, 0, `${what}: ${r.stderr}`);
    assert.deepEqual(paths(r.out.removed), [earlier.k], what);
    assert.deepEqual(paths(r.out.kept), [later.k], what);
    const want = reason(later.k, later.c);
    if (want instanceof RegExp) assert.match(reasonOf(r.out.kept, later.k), want, what);
    else assert.equal(reasonOf(r.out.kept, later.k), want, what);
    assert.ok(existsSync(later.k), `${what}: a key judged again was removed`);
  }
});

test("(11) a sibling key with a part that cannot be read is kept whole, with that part named", { skip: process.getuid?.() === 0 && "root reads the locked directory" }, (t) => {
  const f = siblingFixture(t);
  const key = f.key(f.gone("locked"), { days: 0 });
  const locked = join(key, "locked");
  mkdirSync(locked, { recursive: true });
  writeFileSync(join(locked, "fresh.txt"), "x");
  f.age(key, 8);
  chmodSync(locked, 0o000);

  const r = f.run(["--siblings", "--root", f.root, "--apply"]);

  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(r.out.removed, []);
  assert.deepEqual(paths(r.out.kept), [key]);
  assert.equal(reasonOf(r.out.kept, key), `sibling key could not be read whole (${locked}: EACCES)`);
  assert.equal(r.out.kept[0].idle, true, "nothing found modified within 7 days");
  assert.ok(existsSync(key), "a key with an unreadable part was removed");
});

// ----------------------------------------------------------------------------
// The root sweep evicts the trees of every pr<N>/ it keeps, by the kind of
// member that made them, once none of that kind is live on the ledger.

// An open PR's directory as a fix round, a review and a finisher leave it: two
// fix-applier round roots whose trees each hold an installed directory and a
// mutant with a verdict file beside each tree, a pr<N>/mutate/ left from
// before, a review run root, and a finisher's detached worktree.
function prDirectory(f, pr = 7) {
  const base = join(f.root, `pr${pr}`);
  const fixes = [
    makeTree(join(base, "fix-aaaaaaaa", "finding-1", "tree"), { untracked: ["mutant.txt"] }),
    makeTree(join(base, "fix-bbbbbbbb", "tree"), { untracked: ["mutant.txt"] }),
  ];
  const verdicts = [join(base, "fix-aaaaaaaa", "finding-1", "verdict.json"), join(base, "fix-bbbbbbbb", "verdict.json")];
  for (const v of verdicts) writeFileSync(v, "{}\n");
  const mutate = makeTree(join(base, "mutate"), { untracked: ["mutant.txt"] });
  const review = reviewRunRoot(f, pr, "run-ddddddd1");
  const origin = makeTree(join(f.base, `finisher-origin-${pr}`));
  const finish = join(base, "finish-finisher-pr-" + pr);
  gitIn(origin, "worktree", "add", "-q", "--detach", finish);
  mkdirSync(join(finish, "node_modules", "pkg"), { recursive: true });
  writeFileSync(join(finish, "node_modules", "pkg", "index.js"), "x\n");
  return { base, fixes, verdicts, mutate, review, finish };
}
const installed = (tree) => existsSync(join(tree, "node_modules", "pkg", "index.js"));

test("(12) an OPEN PR's fix round roots, pr<N>/mutate/, dead review run root and dead finisher tree lose their ignored paths — and only those", (t) => {
  const f = fixture(t);
  f.ledger();
  f.states({ 7: PR("OPEN") });
  const d = prDirectory(f);

  const r = f.run(["--root", f.root, "--apply"]);

  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(r.out.failed, []);
  const trees = [...d.fixes, d.mutate, ...d.review.trees, d.finish].sort();
  assert.deepEqual(paths(r.out.evicted), trees);
  for (const e of r.out.evicted) assert.deepEqual(e.ignored, ["node_modules/"], e.path);
  for (const tree of trees) assert.ok(!installed(tree), `${tree} kept its installed directory`);
  for (const tree of [...d.fixes, d.mutate, ...d.review.trees]) assert.ok(existsSync(join(tree, ".git", "HEAD")), `${tree} lost its .git`);
  assert.ok(lstatSync(join(d.finish, ".git")).isFile(), "the finisher's gitfile went");
  for (const tree of [...d.fixes, d.mutate, ...d.review.trees, d.finish]) {
    assert.ok(existsSync(join(tree, "tracked.txt")), `${tree} lost a tracked file`);
  }
  for (const tree of [...d.fixes, d.mutate, d.review.trees[1]]) assert.ok(existsSync(join(tree, "mutant.txt")), `${tree} lost its mutant`);
  for (const v of [...d.verdicts, ...d.review.files]) assert.ok(existsSync(v), `${v} was removed`);
  assert.match(reasonOf(r.out.evicted, d.fixes[0]), /fix-applier round root.*no live fix-pr-7/);
  assert.match(reasonOf(r.out.evicted, d.mutate), /pr7\/mutate\/.*no live fix-pr-7/);
  assert.match(reasonOf(r.out.evicted, d.review.trees[0]), /review run root.*no open review launch of PR #7/);
  assert.match(reasonOf(r.out.evicted, d.finish), /finisher tree.*no live finisher-pr-7/);
  assert.ok(existsSync(d.base), "an OPEN PR's directory was removed");
});

test("(12) a dry run names the trees the sweep would evict and changes none", (t) => {
  const f = fixture(t);
  f.ledger();
  f.states({ 7: PR("OPEN") });
  const d = prDirectory(f);

  const dry = f.run(["--root", f.root]);

  assert.equal(dry.out.applied, false);
  assert.deepEqual(paths(dry.out.evicted), [...d.fixes, d.mutate, ...d.review.trees, d.finish].sort());
  for (const tree of [...d.fixes, d.mutate, ...d.review.trees, d.finish]) assert.ok(installed(tree), `the dry run evicted ${tree}`);
  const wet = f.run(["--root", f.root, "--apply"]);
  assert.deepEqual({ ...dry.out, applied: true }, wet.out);
});

test("(12) a live fix-pr-<N>-b keeps the fix round roots and pr<N>/mutate/ — and only those", (t) => {
  const f = fixture(t);
  f.ledger(["#6 impl-6=PR#7 → PR#7 · fix-pr-7-b"], ["impl-6=PR#7", "fix-pr-7-b"]);
  f.states({ 7: PR("OPEN") });
  const d = prDirectory(f);

  const r = f.run(["--root", f.root, "--apply"]);

  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(paths(r.out.evicted), [...d.review.trees, d.finish].sort());
  for (const tree of [...d.fixes, d.mutate]) assert.ok(installed(tree), `${tree} was evicted under a live fix-applier`);
});

test("(12) an open review launch of PR <N> keeps the run-* trees — and only those", (t) => {
  const f = fixture(t);
  f.ledger(["#6 impl-6=PR#7 → PR#7 · review=member:review-pr-7"], ["impl-6=PR#7"]);
  f.states({ 7: PR("OPEN") });
  const d = prDirectory(f);

  const r = f.run(["--root", f.root, "--apply"]);

  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(paths(r.out.evicted), [...d.fixes, d.mutate, d.finish].sort());
  for (const tree of d.review.trees) assert.ok(installed(tree), `${tree} was evicted under an open review launch`);
});

test("(12) an open workflow review launch of PR <N>, named by its runId, keeps the run-* trees too", (t) => {
  const f = fixture(t);
  f.ledger(["#6 impl-6=PR#7 → PR#7 · review=wf:abc123"], ["impl-6=PR#7"]);
  f.states({ 7: PR("OPEN") });
  const d = prDirectory(f);

  const r = f.run(["--root", f.root, "--apply"]);

  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(paths(r.out.evicted), [...d.fixes, d.mutate, d.finish].sort());
  for (const tree of d.review.trees) assert.ok(installed(tree), `${tree} was evicted under an open workflow review launch`);
});

test("(12) a review launch that ended =failed no longer keeps the run-* trees", (t) => {
  const f = fixture(t);
  f.ledger(["#6 impl-6=PR#7 → PR#7 · review=member:review-pr-7=failed"], ["impl-6=PR#7"]);
  f.states({ 7: PR("OPEN") });
  const d = prDirectory(f);

  const r = f.run(["--root", f.root, "--apply"]);

  assert.equal(r.status, 0, r.stderr);
  for (const tree of d.review.trees) assert.ok(!installed(tree), `${tree} kept its install after its launch failed`);
});

test("(12) a live finisher-pr-<N> keeps the finish-* tree — and only that", (t) => {
  const f = fixture(t);
  f.ledger(["#6 impl-6=PR#7 → PR#7 · finisher-pr-7"], ["impl-6=PR#7", "finisher-pr-7"]);
  f.states({ 7: PR("OPEN") });
  const d = prDirectory(f);

  const r = f.run(["--root", f.root, "--apply"]);

  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(paths(r.out.evicted), [...d.fixes, d.mutate, ...d.review.trees].sort());
  assert.ok(installed(d.finish), "the finisher's tree was evicted under a live finisher");
});

test("(12) a member of another PR holds nothing of this one's", (t) => {
  const f = fixture(t);
  f.ledger(
    ["#6 impl-6=PR#8 → PR#8 · fix-pr-8 · review=wf:abc123", "#9 impl-9=PR#70 → PR#70 · finisher-pr-70"],
    ["impl-6=PR#8", "fix-pr-8", "impl-9=PR#70", "finisher-pr-70"],
  );
  f.states({ 7: PR("OPEN") });
  const d = prDirectory(f);

  const r = f.run(["--root", f.root, "--apply"]);

  assert.deepEqual(paths(r.out.evicted), [...d.fixes, d.mutate, ...d.review.trees, d.finish].sort());
});

test("(12) a live merge bot keeps every pr<N> whole, and its trees are still evicted by the rules above", (t) => {
  const f = fixture(t);
  f.ledger([], ["merge-bot-2"]);
  f.states({ 7: PR("MERGED") });
  const d = prDirectory(f);
  const botFile = join(d.base, "merge-bot-2", "notes.txt");
  mkdirSync(dirname(botFile));
  writeFileSync(botFile, "x\n");
  const botTree = makeTree(join(d.base, "merge-bot-2", "copy"));

  const r = f.run(["--root", f.root, "--apply"]);

  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(r.out.removed, []);
  assert.match(reasonOf(r.out.kept, d.base), /live merge-bot-2 holds every pr<N>/);
  assert.deepEqual(paths(r.out.evicted), [...d.fixes, d.mutate, ...d.review.trees, d.finish].sort());
  assert.ok(existsSync(botFile), "the bot's own file was removed");
  assert.ok(installed(botTree), "a tree under the bot's own directory was evicted");
});

test("(12) a merged PR kept for its review evidence has its trees evicted, and its review.json and disposition records stay", (t) => {
  const f = fixture(t);
  f.ledger();
  f.states({ 7: PR("MERGED") });
  const d = prDirectory(f);
  const disp = f.file("dispositions-fix-pr-7.json");
  writeFileSync(join(d.review.run, "review.json"), "{}\n");
  writeFileSync(disp, JSON.stringify({ run: "run-ddddddd1", entries: [] }));

  const r = f.run(["--root", f.root, "--apply"]);

  assert.equal(r.status, 0, r.stderr);
  assert.match(reasonOf(r.out.kept, d.base), /MERGED, but .*review evidence/);
  assert.deepEqual(paths(r.out.evicted), [...d.fixes, d.mutate, ...d.review.trees, d.finish].sort());
  assert.ok(existsSync(join(d.review.run, "review.json")), "review.json was removed");
  assert.ok(existsSync(disp), "the disposition record was removed");
});

test("(12) a PR kept for a live holder has the trees of every kind that holder is not evicted", (t) => {
  const f = fixture(t);
  f.ledger(["#6 impl-6=PR#7 → PR#7 · finisher-pr-7"], ["impl-6=PR#7", "finisher-pr-7"]);
  f.states({ 7: PR("MERGED") });
  const d = prDirectory(f);

  const r = f.run(["--root", f.root, "--apply"]);

  assert.match(reasonOf(r.out.kept, d.base), /MERGED, but live finisher-pr-7 names it/);
  assert.deepEqual(paths(r.out.evicted), [...d.fixes, d.mutate, ...d.review.trees].sort());
  assert.ok(installed(d.finish));
});

test("(12) a pr<N>/ GitHub did not answer for, or whose number is an issue, has nothing evicted", (t) => {
  const f = fixture(t);
  f.ledger();
  f.states({ 7: { error: { type: "FORBIDDEN", message: "no" } }, 8: ISSUE("OPEN") });
  const unknown = prDirectory(f, 7);
  const issue = prDirectory(f, 8);

  const r = f.run(["--root", f.root, "--apply"]);

  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(r.out.evicted, []);
  for (const d of [unknown, issue]) for (const tree of [...d.fixes, d.mutate, ...d.review.trees, d.finish]) assert.ok(installed(tree), `${tree} was evicted without a PR state`);
});

test("(12) a tree already evicted is not named again, and a second sweep changes nothing", (t) => {
  const f = fixture(t);
  f.ledger();
  f.states({ 7: PR("OPEN") });
  prDirectory(f);
  f.run(["--root", f.root, "--apply"]);

  const again = f.run(["--root", f.root, "--apply"]);

  assert.deepEqual(again.out.evicted, []);
  assert.deepEqual(again.out.failed, []);
});

test("(12) the root sweep with no ledger after a rotate evicts with no live member", (t) => {
  const f = fixture(t);
  f.states({ 7: PR("OPEN") });
  const d = prDirectory(f);

  const r = f.run(["--root", f.root, "--after-rotate", "--apply"]);

  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(paths(r.out.evicted), [...d.fixes, d.mutate, ...d.review.trees, d.finish].sort());
});

test("(12) an OPEN PR's run root idle 8 d is removed whole and never named as evicted, and a fresh one beside it is evicted", (t) => {
  const f = fixture(t);
  f.ledger();
  f.states({ 7: PR("OPEN") });
  const old = reviewRunRoot(f, 7, "run-oldoldol");
  f.age(old.run, 8);
  const fresh = reviewRunRoot(f, 7, "run-freshfre");

  const r = f.run(["--root", f.root, "--apply"]);

  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(paths(r.out.removed), [old.run]);
  assert.deepEqual(paths(r.out.evicted), [...fresh.trees].sort());
  assert.deepEqual(r.out.failed, []);
  assert.ok(!existsSync(old.run));
});

test("impl-L<n>/ is never judged by GitHub issue <n>: kept while its claim worktree stands, aged out without one, and gh is not asked", (t) => {
  const f = fixture(t);
  f.ledger();
  // Issue 7 is CLOSED: judged by it, both partitions would go at once.
  f.states({ 7: ISSUE("CLOSED"), 8: ISSUE("CLOSED") });
  worktree(f, "L7", "implementer/L7");
  const standing = f.dir("impl-L7", 8);
  const idle = f.dir("impl-L8", 8);
  const young = f.dir("impl-L9", 1);
  const r = f.run(["--root", f.root, "--apply"]);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(paths(r.out.removed), [idle]);
  assert.equal(reasonOf(r.out.kept, standing), "claim worktree stands");
  assert.match(reasonOf(r.out.kept, young), /^L9: local tickets are not supported yet, so its state is unread; modified within 7 days$/);
  assert.deepEqual(r.gh, []);
});
