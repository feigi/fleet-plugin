// Regression gate for the no-CI portability fix (#111): a repo with no
// workflow file must get its own `no-ci` verdict rather than sharing exit 2
// with "the question could not be answered", the workflow file must be
// discovered by the workflow's `name:` rather than assumed to be
// `.github/workflows/ci.yml`, and absence must never silently pass — only
// `--declare-no-ci` flips the gate.
//
// `gh` is stubbed on PATH and logs every call it receives, so a test can
// assert `run list`/`run view` were never reached under no-ci — the point of
// skipping them (#262's REST budget) is unverifiable without that log. The
// workflow trees are served by that stub too, as the GraphQL reply the
// script reads them from at the PR's head and base commits: `repoFiles`
// paths under `.github/workflows/` become both trees unless `headFiles` or
// `baseFiles` says otherwise, and nothing is read off the fixture's disk.
// The repository and its host come from the stub's `gh repo view` reply, as
// the script takes them from gh's own resolution rather than from git.

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, chmodSync, rmSync, readFileSync, statSync, openSync, closeSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { stripComments } from "./support/strip-comments.mjs";
import { writeExecStub } from "./support/exec-stub.mjs";
import { seedCiWorkflows } from "./support/ci-workflows-seed.mjs";
import { ciToken } from "../plugin/scripts/ledger-grammar.mjs";

const SCRIPT = fileURLToPath(new URL("../plugin/scripts/ci-state.mjs", import.meta.url));

// A `gh` failure carries a MESSAGE, not just an exit code, and the cause a
// caller can act on lives only in that message. `$GH_FAIL_MSG` is how a test
// picks which cause this stub refuses with; empty — the default every fixture
// above already relies on — keeps the bare `exit 1` with a silent stderr.
//
// Two more behaviours of the real gh are reproduced because the script
// depends on them. A GraphQL reply carrying `errors` is printed on stdout all
// the same and exits 1 (measured: a `file(path:)` on a missing path). And gh
// resolves the repository by running git, so an ambient GIT_DIR or
// GIT_WORK_TREE reaching it would answer for another repository — the stub
// logs either one it receives, so a test can assert none ever does.
//
// `$GH_HANG`, set, names the call (`$1 $2`) that sleeps `$GH_HANG_S` seconds
// before answering as usual — a GitHub that stalls — with its stdio off the
// pipes, so the sleep holds none open once the script kills this shell.
const GH_STUB = `#!/bin/sh
[ -n "\${GIT_DIR+x}\${GIT_WORK_TREE+x}" ] && echo "ambient GIT_DIR=\${GIT_DIR-} GIT_WORK_TREE=\${GIT_WORK_TREE-}" >> "$GH_LOG"
echo "$*" >> "$GH_LOG"
[ -n "$GH_HANG" ] && [ "$1 $2" = "$GH_HANG" ] && sleep "$GH_HANG_S" </dev/null >/dev/null 2>&1
fail() { [ -n "$GH_FAIL_MSG" ] && echo "$GH_FAIL_MSG" >&2; exit 1; }
case "$1 $2" in
  "api graphql") case "$*" in *baseExpr=*) f="$BASE_READ_FILE" ;; *) f="$PR_READ_FILE" ;; esac
    [ -f "$f" ] || fail
    cat "$f"
    if grep -q '"errors":' "$f"; then echo "gh: Could not resolve file for path" >&2; exit 1; fi ;;
  "api repos/{owner}/{repo}/rules/branches/"*) [ -f "$RULES_FILE" ] && cat "$RULES_FILE" || fail ;;
  "api repos/{owner}/{repo}/branches/"*) [ -f "$PROTECTION_FILE" ] && cat "$PROTECTION_FILE" || fail ;;
  "run list") wf=; prev=; for a in "$@"; do [ "$prev" = "--workflow" ] && wf=$a; prev=$a; done
    if [ -n "$wf" ] && [ -f "$RUN_LIST_DIR/$wf.json" ]; then cat "$RUN_LIST_DIR/$wf.json"; else [ -f "$RUN_LIST_FILE" ] && cat "$RUN_LIST_FILE" || fail; fi ;;
  "run view") if [ -f "$RUN_VIEW_DIR/$3.json" ]; then cat "$RUN_VIEW_DIR/$3.json"; else [ -f "$RUN_VIEW_FILE" ] && cat "$RUN_VIEW_FILE" || fail; fi ;;
  "repo view") [ -f "$REPO_VIEW_FILE" ] && cat "$REPO_VIEW_FILE" || fail ;;
  "api --hostname") case "$*" in *" -q "*) f="$COMPARE_Q_FILE" ;; *) f="$COMPARE_FILE" ;; esac
    [ -f "$f" ] && cat "$f" || fail ;;
  *) fail ;;
esac
`;

const PR_HEAD = "abc123def";
const BASE_OID = "bbb000bbb";
const BRANCH = "fix/1";
const PR_VIEW = JSON.stringify({
  headRefName: BRANCH,
  headRefOid: PR_HEAD,
  baseRefName: "main",
  baseRefOid: BASE_OID,
  state: "OPEN",
  mergeStateStatus: "CLEAN",
});
const RUN_LIST = JSON.stringify([
  { databaseId: 1, headSha: PR_HEAD, status: "completed", conclusion: "success", event: "pull_request", createdAt: "2026-01-01T00:00:00Z" },
]);
const RUN_VIEW = JSON.stringify({
  jobs: [{ name: "check", status: "completed", conclusion: "success" }],
  attempt: 1,
  status: "completed",
  conclusion: "success",
  headSha: PR_HEAD,
});
const REPO_VIEW = JSON.stringify({ nameWithOwner: "acme/repo", url: "https://github.com/acme/repo" });

const WF = ".github/workflows";
const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

// The GraphQL tree for `.github/workflows` at one commit, built from a
// `{ path: content }` map: null when no path lies under it (the directory
// does not exist there). A content that is an object stands for a blob the
// API could not hand back whole — `{ text: null }` (binary or absent) or
// `{ truncated: true }` — and `{ dir: true }` for a subdirectory entry.
function treeOf(files) {
  const entries = Object.entries(files)
    .filter(([p]) => p.startsWith(`${WF}/`))
    .map(([p, c]) => {
      const name = p.slice(WF.length + 1);
      if (isObj(c) && c.dir) return { name, type: "tree", object: { __typename: "Tree" } };
      if (isObj(c)) return { name, type: "blob", object: { __typename: "Blob", text: c.truncated ? "name: CI\n" : (c.text ?? null), isTruncated: !!c.truncated } };
      return { name, type: "blob", object: { __typename: "Blob", text: c, isTruncated: false } };
    });
  return entries.length ? { __typename: "Tree", entries } : null;
}

// One commit's `file(path: ".github/workflows")` entry around such a tree, and
// the error GitHub sends beside the null where the path does not exist.
const entryOf = (tree) => (tree === null ? null : { type: "tree", object: tree });
const notFoundAt = (...path) => ({ type: "NOT_FOUND", path, message: `Could not resolve file for path '${WF}'.` });
const withErrors = (data, errors) => JSON.stringify(errors.length ? { data, errors } : { data });

// The required-checks replies: `rules` is the contexts every ruleset requires,
// `classic` the classic branch protection's own list.
const rulesReply = (contexts) =>
  JSON.stringify([[{ type: "deletion" }, { type: "required_status_checks", parameters: { required_status_checks: contexts.map((context) => ({ context, integration_id: 15368 })) } }]]);
const protectionReply = (contexts) =>
  JSON.stringify({ name: "main", protected: contexts.length > 0, protection: { enabled: contexts.length > 0, required_status_checks: { enforcement_level: contexts.length ? "non_admins" : "off", contexts, checks: [] } } });

// repoFiles: { "relative/path": "content" } — the workflow files at BOTH
// commits unless headFiles/baseFiles replaces one side. A side with none gets
// a null `file` entry plus GitHub's NOT_FOUND for it, as the real API sends.
// baseEntryRaw: the base's `file` entry verbatim, with no error beside it.
// baseTip: the oid the base branch's tip reports; anything but BASE_OID sends
// the script to its second, oid-bound base read, which answers baseReadOid.
// headOid: what `refs/pull/N/head` resolves to.
// prErrors: extra entries for the first GraphQL reply's `errors`.
// rules/classic: required contexts (ruleset / classic protection); pass
// rulesRaw/protectionRaw to serve a reply verbatim, `null` to make it fail.
// cwd: repo-relative directory to run from.
// pr: the `--pr` value, defaulting to the digits every other fixture wants;
// `null` omits the flag entirely, for the tests that probe how the argument
// itself is refused rather than what it selects.
// gh responses default to the green fixtures above; pass `null` to make that gh
// subcommand fail (exit 1) if reached, so an unexpected call surfaces as a
// crash rather than silently serving the wrong fixture. `prView` is the
// pullRequest object inside the first GraphQL reply; null fails that read.
// compareRaw / compareQRaw: the behind-count compare's full reply, and the reply
// to the same call with `-q`; null, the default, makes that call fail.
// `repoView` is gh's own resolution of the cwd's repository, which is where
// the script takes the host from; `remotes` ({ name: url }) are added to the
// fixture's git repository, which the script must never read a host from.
function run(args, { repoFiles = {}, headFiles = null, baseFiles = null, tipFiles = null, baseEntryRaw, baseTip = BASE_OID, baseReadOid = BASE_OID, headOid = PR_HEAD, prErrors = [], rules = [], classic = [], rulesRaw, protectionRaw, cwd = ".", localFiles = {}, pr = "42", prView = PR_VIEW, runList = RUN_LIST, runView = RUN_VIEW, ghFailMsg = "", tolerateUnparsedStdout = false, readOnlyStdout = false, nonBlockingStdout = false, repoView = REPO_VIEW, remotes = {}, spawnEnv = {}, selected = "all", selectorRaw, candidates = null, runLists = null, runViews = null, compareRaw = null, compareQRaw = null } = {}) {
  const repoDir = mkdtempSync(join(tmpdir(), "ci-state-repo-"));
  spawnSync("git", ["init", "-q", repoDir], { stdio: "ignore" });
  for (const [name, url] of Object.entries(remotes)) spawnSync("git", ["remote", "add", name, url], { cwd: repoDir, stdio: "ignore" });
  // The CI selector cache, `.fleet/ci-workflows.json`, which a call with no
  // `--workflow-file` reads. `selected` "all" selects every workflow file the
  // base tip holds (`candidates` defaults to those same files), an array
  // selects those basenames, and `null` leaves no cache at all.
  const tipSide = tipFiles ?? baseFiles ?? repoFiles;
  const yamlPaths = Object.entries(tipSide)
    .filter(([p, c]) => p.startsWith(`${WF}/`) && !p.slice(WF.length + 1).includes("/") && /\.ya?ml$/.test(p) && !(isObj(c) && c.dir))
    .map(([p]) => p);
  if (selected !== null && (candidates ?? yamlPaths).length > 0) {
    seedCiWorkflows(repoDir, {
      candidates: candidates ?? yamlPaths,
      selected: selected === "all" ? yamlPaths : selected.map((s) => (s.includes("/") ? s : `${WF}/${s}`)),
    });
  }
  if (selectorRaw !== undefined) seedCiWorkflows(repoDir, { raw: selectorRaw });
  const binDir = mkdtempSync(join(tmpdir(), "ci-state-bin-"));
  // localFiles: written into the caller's working tree, which the script must
  // never read — the cwd-independence tests put a DIFFERENT workflow here.
  for (const [rel, content] of Object.entries(localFiles)) {
    const full = join(repoDir, rel);
    mkdirSync(join(full, ".."), { recursive: true });
    writeFileSync(full, content);
  }
  mkdirSync(join(repoDir, cwd), { recursive: true });
  const gh = join(binDir, "gh");
  writeExecStub(gh, GH_STUB);
  const ghLog = join(binDir, "gh.log");
  writeFileSync(ghLog, "");

  const baseEntry = baseEntryRaw !== undefined ? baseEntryRaw : entryOf(treeOf(baseFiles ?? repoFiles));
  const baseAbsent = baseEntryRaw === undefined && baseEntry === null;
  const tipEntry = tipFiles === null ? baseEntry : entryOf(treeOf(tipFiles));
  const tipAbsent = tipFiles === null ? baseAbsent : tipEntry === null;
  const headEntry = entryOf(treeOf(headFiles ?? repoFiles));
  let firstReply = null;
  if (prView !== null) {
    const pull = JSON.parse(prView);
    const errors = [...prErrors];
    if (isObj(pull) && !Object.hasOwn(pull, "baseRef")) {
      pull.baseRef = { target: { oid: baseTip, file: tipEntry } };
      if (tipAbsent) errors.push(notFoundAt("repository", "pullRequest", "baseRef", "target", "file"));
    }
    if (headEntry === null) errors.push(notFoundAt("repository", "head", "file"));
    firstReply = withErrors({ repository: { pullRequest: pull, head: { oid: headOid, file: headEntry } } }, errors);
  }
  const fixtureFile = (name, content) => {
    if (content === null) return "";
    const p = join(binDir, name);
    writeFileSync(p, content);
    return p;
  };
  const keyedFixtures = (dirName, byKey) => {
    const dir = join(binDir, dirName);
    mkdirSync(dir);
    for (const [key, value] of Object.entries(byKey ?? {})) writeFileSync(join(dir, `${key}.json`), typeof value === "string" ? value : JSON.stringify(value));
    return dir;
  };
  const env = {
    ...process.env,
    PATH: `${binDir}:${process.env.PATH}`,
    GH_LOG: ghLog,
    GH_FAIL_MSG: ghFailMsg,
    PR_READ_FILE: fixtureFile("pr-read.json", firstReply),
    BASE_READ_FILE: fixtureFile("base-read.json", withErrors({ repository: { base: { oid: baseReadOid, file: baseEntry } } }, baseAbsent ? [notFoundAt("repository", "base", "file")] : [])),
    RULES_FILE: fixtureFile("rules.json", rulesRaw === undefined ? rulesReply(rules) : rulesRaw),
    PROTECTION_FILE: fixtureFile("protection.json", protectionRaw === undefined ? protectionReply(classic) : protectionRaw),
    RUN_LIST_FILE: fixtureFile("run-list.json", runList),
    RUN_VIEW_FILE: fixtureFile("run-view.json", runView),
    // Per-workflow answers, for a call that judges several files: a run list is
    // looked up by the `--workflow` value it was asked for, a run view by its
    // run id, and either falls back to the single fixture above.
    RUN_LIST_DIR: keyedFixtures("run-lists", runLists),
    RUN_VIEW_DIR: keyedFixtures("run-views", runViews),
    REPO_VIEW_FILE: fixtureFile("repo-view.json", repoView),
    COMPARE_FILE: fixtureFile("compare.json", compareRaw),
    COMPARE_Q_FILE: fixtureFile("compare-q.json", compareQRaw),
    // Last, so a test can deliberately put back a var spawn()'s gitEnv()
    // scrub removes — that is the whole point of the ambient GIT_DIR test
    // below.
    ...spawnEnv,
  };
  // readOnlyStdout: hand the child a stdout it cannot write to, so its first
  // write fails with EBADF rather than by racing a reader. CLOSING fd 1 does
  // not do it — libuv reopens a closed standard fd onto /dev/null and the write
  // then succeeds (measured), which is why this opens /dev/null read-only and
  // passes that fd instead. spawnSync then reports no stdout for the child at
  // all, so the eager parse below has nothing to read and skips.
  const roStdout = readOnlyStdout ? openSync("/dev/null", "r") : null;
  // nonBlockingStdout: the child's fd 1 starts out blocking and the script
  // never opens a stream on it, so its writes there wait for the reader and
  // cannot raise EAGAIN. This preloads a module whose whole body touches
  // process.stdout, which opens that stream and puts fd 1 in O_NONBLOCK, the
  // same as one console.log anywhere in the script would.
  const preload = nonBlockingStdout ? ["--import", "data:text/javascript,process.stdout"] : [];
  let r;
  try {
    // maxBuffer: spawnSync's default 1 MiB kills the child mid-write once its
    // output passes it, and the pipe-survival fixtures below write past it on
    // purpose.
    r = spawnSync(process.execPath, [...preload, SCRIPT, ...(pr === null ? [] : ["--pr", pr]), ...args], {
      cwd: join(repoDir, cwd),
      encoding: "utf8",
      env,
      maxBuffer: 8 * 1024 * 1024,
      ...(roStdout === null ? {} : { stdio: ["ignore", roStdout, "pipe"] }),
    });
  } finally {
    if (roStdout !== null) closeSync(roStdout);
  }
  const log = readFileSync(ghLog, "utf8");
  // Parsing eagerly is what lets every other test assert straight off `payload`,
  // and a parse failure throwing here is the right default: it names a malformed
  // payload at the test that produced it. The pipe-survival tests are the one
  // exception — unparsed stdout is precisely their subject, so they opt out and
  // assert on the raw bytes themselves.
  let payload = null;
  if (r.stdout && r.stdout.trim()) {
    try {
      payload = JSON.parse(r.stdout.trim().split("\n").pop());
    } catch (e) {
      if (!tolerateUnparsedStdout) throw e;
    }
  }
  rmSync(repoDir, { recursive: true, force: true });
  rmSync(binDir, { recursive: true, force: true });
  return { ...r, payload, log };
}

const CI_WORKFLOW = `name: CI
on: [pull_request]
jobs:
  check:
    runs-on: ubuntu-latest
    steps:
      - run: echo hi
`;
const OTHER_WORKFLOW = `name: Release Label
on: [push]
jobs:
  label:
    runs-on: ubuntu-latest
    steps:
      - run: echo hi
`;

test("no .github/workflows directory: no-ci verdict, exit 1, never reads run list/view", () => {
  const r = run([]);
  assert.equal(r.status, 1);
  assert.equal(r.payload.verdict, "no-ci");
  assert.equal(r.payload.reasons.length, 1);
  assert.match(r.payload.reasons[0], /declare-no-ci/);
  assert.doesNotMatch(r.log, /run list/);
  assert.doesNotMatch(r.log, /run view/);
});

test("no CI + --declare-no-ci: still no-ci verdict, but gate satisfied — exit 0", () => {
  const r = run(["--declare-no-ci"]);
  assert.equal(r.status, 0);
  assert.equal(r.payload.verdict, "no-ci");
  assert.match(r.payload.reasons[0], /gating on the caller's verified suite run/);
});

// The files judged are the cache's `selected` ones, bound to runs by FILE: the
// workflow's own `name:` plays no part, so a repo whose workflow is called
// `Test` is read as readily as one called `CI`.
const TEST_WORKFLOW = CI_WORKFLOW.replace("name: CI", "name: Test");
const DEPENDABOT_WORKFLOW = OTHER_WORKFLOW.replace("Release Label", "Dependabot auto-merge");

test("a repo whose only gating workflow is test.yml (name: Test): a green run listed by --workflow test.yml is green from the cache, never refused for lacking a CI name", () => {
  const r = run([], {
    repoFiles: { ".github/workflows/test.yml": TEST_WORKFLOW, ".github/workflows/dependabot-auto-merge.yml": DEPENDABOT_WORKFLOW },
    selected: ["test.yml"],
  });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(r.payload.verdict, "green");
  assert.equal(r.payload.selector, "cache");
  assert.deepEqual(r.payload.reasons, []);
  assert.deepEqual(r.payload.runs, [{ workflowFile: "test.yml", event: "pull_request", runId: 1, attempt: 1, runHeadSha: PR_HEAD, status: "completed", conclusion: "success" }]);
  assert.match(r.log, /run list --branch fix\/1 --workflow test\.yml --limit 30/);
  assert.doesNotMatch(r.log, /dependabot-auto-merge/, "an unselected workflow is never listed");
});

test("workflow files are bound by file, not discovered by name: a selected pipeline.yml is judged and its unselected sibling is not", () => {
  const r = run([], {
    repoFiles: {
      ".github/workflows/pipeline.yml": CI_WORKFLOW, // not named ci.yml
      ".github/workflows/release-label.yml": OTHER_WORKFLOW, // sibling, different job — must not be expected
    },
    selected: ["pipeline.yml"],
  });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(r.payload.verdict, "green");
  assert.deepEqual(r.payload.reasons, []);
  assert.deepEqual(r.payload.runs.map((x) => x.workflowFile), ["pipeline.yml"]);
  assert.doesNotMatch(r.log, /release-label\.yml/);
});

test("two workflow files sharing one name are no ambiguity: the selector says which, and both are judged when both are selected", () => {
  const r = run([], {
    repoFiles: { ".github/workflows/a.yml": CI_WORKFLOW, ".github/workflows/b.yml": CI_WORKFLOW },
    selected: ["a.yml", "b.yml"],
  });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.deepEqual(r.payload.runs.map((x) => x.workflowFile), ["a.yml", "b.yml"]);
});

// Both routes to a workflow blob the API could not hand back whole refuse with
// exit 2: discovery has to read every YAML blob to learn which one carries the
// workflow's name, and an explicit --workflow-file names its target outright.
// A text that is absent (binary) and one that is truncated are both cases: a
// truncated text is not a shorter workflow, and parsing it would derive a job
// set from half a file.
for (const [route, args] of [
  ["the discovery scan", []],
  ["an explicit --workflow-file", ["--workflow-file", ".github/workflows/ci.yml"]],
]) {
  for (const [what, blob] of [["absent", { text: null }], ["truncated", { truncated: true }]]) {
    test(`a workflow blob whose text came back ${what}, reached through ${route}: exit 2, never no-ci`, () => {
      for (const extra of [[], ["--declare-no-ci"]]) {
        const r = run([...args, ...extra], { repoFiles: { ".github/workflows/ci.yml": blob } });
        assert.equal(r.status, 2, r.stdout + r.stderr);
        assert.match(r.stderr, /cannot read \.github\/workflows\/ci\.yml at the base commit/);
        assert.equal(r.payload, null);
      }
    });
  }
}

// --- Error policy (#111): only a genuinely absent workflow set is `no-ci` ---
// The verdict must be reachable through absence only: `.github/workflows/`
// absent, or present and holding no workflow files, at the PR's base commit or
// at the base tip. Every other outcome — the path not a directory, a blob not
// read whole, files present under other names — is exit 2, "the question could
// not be answered", and `--declare-no-ci` must not convert any of them to exit 0.

const CI_WORKFLOW_COMMENTED = CI_WORKFLOW.replace("name: CI", `name: "CI"  # main pipeline`);

// Absence is what GitHub says NOT_FOUND about; anything else standing at the
// path is not it. A submodule there reads back with a null `object` exactly
// as a missing path does, so only the entry's `type` tells them apart.
for (const [what, entry] of [
  ["a file", { type: "blob", object: { __typename: "Blob", text: "x", isTruncated: false } }],
  ["a submodule", { type: "commit", object: null }],
  ["a null entry GitHub sent no NOT_FOUND for", null],
]) {
  test(`\`.github/workflows\` at the base that is ${what}: exit 2, never no-ci — --declare-no-ci cannot let it through`, () => {
    for (const args of [[], ["--declare-no-ci"]]) {
      const r = run(args, { repoFiles: { ".github/workflows/ci.yml": CI_WORKFLOW }, baseEntryRaw: entry });
      assert.equal(r.status, 2, r.stdout + r.stderr);
      assert.match(r.stderr, /\.github\/workflows at the base commit is not a readable directory/);
      assert.equal(r.payload, null);
    }
  });
}

// gh exits 1 on a reply carrying a NOT_FOUND for a missing path, so the
// absence a no-ci verdict rests on arrives as a failed read — on either base
// read, the tip's or the oid-bound second one.
for (const [route, opts] of [
  ["the base tip's", {}],
  ["the oid-bound second", { baseTip: "ccc111ccc", tipFiles: { ".github/workflows/ci.yml": CI_WORKFLOW } }],
]) {
  test(`no workflows directory at the base, as ${route} read reports it (NOT_FOUND, gh exit 1): no-ci`, () => {
    const r = run([], { ...opts, baseFiles: {}, headFiles: { ".github/workflows/ci.yml": CI_WORKFLOW } });
    assert.equal(r.status, 1, r.stdout + r.stderr);
    assert.equal(r.payload.verdict, "no-ci");
  });
}

for (const [what, err] of [
  ["a NOT_FOUND somewhere other than a workflow directory", { type: "NOT_FOUND", path: ["repository", "pullRequest"] }],
  ["another error on the head's workflow directory", { type: "FORBIDDEN", path: ["repository", "head", "file"] }],
  ["an error with no path", { type: "NOT_FOUND" }],
]) {
  test(`a GraphQL reply carrying ${what} fails the read (exit 2), whatever data came with it`, () => {
    const r = run([], { repoFiles: { ".github/workflows/ci.yml": CI_WORKFLOW }, prErrors: [err] });
    assert.equal(r.status, 2, r.stdout + r.stderr);
    assert.match(r.stderr, /ci-state: gh failed: exit 1/);
    assert.equal(r.payload, null);
  });
}

test("a workflows directory holding no YAML at the base is a genuine no-ci", () => {
  const r = run([], { repoFiles: { ".github/workflows/README.md": "nothing here" } });
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.equal(r.payload.verdict, "no-ci");
});

test("workflow files present with no selector written: exit 2 naming ci-workflows.mjs ensure, never a declarable no-ci, whatever their names", () => {
  for (const args of [[], ["--declare-no-ci"]]) {
    for (const repoFiles of [
      { ".github/workflows/ci.yml": CI_WORKFLOW },
      { ".github/workflows/release-label.yml": OTHER_WORKFLOW, ".github/workflows/release.yml": OTHER_WORKFLOW },
    ]) {
      const r = run(args, { repoFiles, selected: null });
      assert.equal(r.status, 2, r.stdout + r.stderr);
      assert.match(r.stderr, /ci-workflows\.mjs ensure/);
      assert.equal(r.payload, null);
      // The false statement an earlier wording made: "no workflows configured
      // under .github/workflows/" said of a directory full of workflows. The
      // second alternative is today's wording of the no-ci reason.
      assert.doesNotMatch(r.stderr, /no workflow(?:s configured| files) under/);
      assert.doesNotMatch(r.log, /run list|run view/, "nothing was bound to a run");
    }
  }
});

test("an invalid or unreadable selector refuses the same way: exit 2 naming ensure, the cause shown", () => {
  for (const [raw, shows] of [
    ["{not json", /does not parse/],
    [JSON.stringify({ derivedAt: "x", candidates: [".github/workflows/ci.yml"], selected: [], origin: "single" }), /invalid/],
    [JSON.stringify({ derivedAt: "x", candidates: [".github/workflows/ci.yml"], selected: [".github/workflows/other.yml"], origin: "single" }), /not in `candidates`/],
  ]) {
    const r = run([], { repoFiles: { ".github/workflows/ci.yml": CI_WORKFLOW }, selected: null, selectorRaw: raw });
    assert.equal(r.status, 2, r.stdout + r.stderr);
    assert.match(r.stderr, shows);
    assert.match(r.stderr, /ci-workflows\.mjs ensure/);
  }
});

// Only the files judged are read whole. A SELECTED blob that came back
// truncated or binary refuses; an unselected sibling's text is nobody's
// business, so it cannot stall a PR the selector never asked about.
test("an unreadable blob of a selected file refuses, and one of an unselected sibling is not read", () => {
  const repoFiles = { ".github/workflows/ci.yml": CI_WORKFLOW, ".github/workflows/zz-other.yml": { truncated: true } };
  const both = run([], { repoFiles });
  assert.equal(both.status, 2, both.stdout + both.stderr);
  assert.match(both.stderr, /cannot read \.github\/workflows\/zz-other\.yml/);
  const one = run([], { repoFiles, selected: ["ci.yml"] });
  assert.equal(one.status, 0, one.stdout + one.stderr);
  assert.equal(one.payload.verdict, "green");
});

// A non-YAML entry and a subdirectory are neither workflows nor unreadable
// workflows: they must not refuse a repo whose CI workflow reads fine.
test("a non-YAML file or a subdirectory in the workflows directory does not disturb discovery", () => {
  const r = run([], {
    repoFiles: {
      ".github/workflows/ci.yml": CI_WORKFLOW,
      ".github/workflows/README.md": { text: null },
      ".github/workflows/shared.yml": { dir: true },
    },
  });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(r.payload.verdict, "green");
});

// The verdict is a property of the PR and its run, not of whoever asks. The
// caller's working tree used to supply the expected set, so a `main` checkout
// and the PR's own worktree read the same run differently. Here the working
// tree carries a CI workflow with a job the run never had, and the answer from
// it, from a subdirectory, and from an empty tree must be identical.
test("the same PR and run give the same verdict whatever the caller's working tree holds", () => {
  const repoFiles = { ".github/workflows/ci.yml": CI_WORKFLOW };
  const stale = { ".github/workflows/ci.yml": `${CI_WORKFLOW}  stale-job:\n    runs-on: ubuntu-latest\n    steps:\n      - run: echo hi\n` };
  const answers = [
    run([], { repoFiles }),
    run([], { repoFiles, localFiles: stale }),
    run([], { repoFiles, localFiles: stale, cwd: "scripts" }),
  ];
  for (const r of answers) assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.deepEqual(answers[1].payload, answers[0].payload);
  assert.deepEqual(answers[2].payload, answers[0].payload);
});

test("a cwd gh resolves no repository from refuses (exit 2) before any other read", () => {
  const r = run([], { repoFiles: { ".github/workflows/ci.yml": CI_WORKFLOW }, repoView: null });
  assert.equal(r.status, 2, r.stdout + r.stderr);
  assert.match(r.stderr, /no GitHub repository resolves from this cwd's git remotes/);
  assert.equal(r.log, "repo view --json nameWithOwner,url\n", "nothing may be read for a repository that was never resolved");
});

for (const [what, view, said] of [
  ["a url with no host", { nameWithOwner: "acme/repo", url: "not a url" }, /url carries no host \(got "not a url"\)/],
  ["no nameWithOwner", { url: "https://github.com/acme/repo" }, /nameWithOwner is not owner\/name \(the key is absent\)/],
]) {
  test(`gh's repository resolution answering with ${what} refuses (exit 2) before any other read`, () => {
    const r = run([], { repoFiles: { ".github/workflows/ci.yml": CI_WORKFLOW }, repoView: JSON.stringify(view) });
    assert.equal(r.status, 2, r.stdout + r.stderr);
    assert.match(r.stderr, said);
    assert.equal(r.log, "repo view --json nameWithOwner,url\n");
  });
}

// The host is gh's resolution of the repository, never a parse of a remote
// URL: credentials in the URL, an ssh host alias and a remote not named
// `origin` each made that parse name a host gh could not reach, or none.
// Every `gh api` read names it — the rules and protection reads included,
// which only a dropped-and-absent job reaches.
const GHE_VIEW = JSON.stringify({ nameWithOwner: "acme/repo", url: "https://ghe-real.example/acme/repo" });
for (const [what, remotes] of [
  ["an origin URL carrying credentials", { origin: "https://x-access-token:tok@ghe-real.example/acme/repo.git" }],
  ["an origin through an ssh host alias", { origin: "git@ghe-work:acme/repo.git" }],
  ["no remote named origin", { upstream: "ssh://git@ghe-real.example/acme/repo.git" }],
]) {
  test(`${what}: every gh api read names the host gh resolved`, () => {
    const r = run([], {
      remotes,
      repoView: GHE_VIEW,
      baseFiles: { ".github/workflows/ci.yml": TWO_JOB_WORKFLOW },
      headFiles: { ".github/workflows/ci.yml": CI_WORKFLOW },
      classic: ["integration"],
    });
    assert.equal(r.status, 1, r.stdout + r.stderr);
    const reads = r.log.split("\n").filter((l) => l.startsWith("api "));
    for (const read of [/^api graphql /, /^api repos\/\{owner\}\/\{repo\}\/rules\/branches\/main /, /^api repos\/\{owner\}\/\{repo\}\/branches\/main /, /^api --hostname \S+ repos\/acme\/repo\/compare\//]) {
      assert.ok(reads.some((l) => read.test(l)), `expected a read matching ${read}, the log reads: ${r.log}`);
    }
    for (const l of reads) assert.match(l, /--hostname ghe-real\.example( |$)/, `a gh api read without the resolved host: ${l}`);
  });
}

// gh resolves the repository by running git, and an ambient GIT_DIR or
// GIT_WORK_TREE (a git hook, `rebase --exec`, `bisect run`) outranks its cwd —
// measured, `gh repo view` and `gh api repos/{owner}/{repo}` then answer for
// the repository GIT_DIR names. So neither may reach any gh call; the stub
// logs either one it receives.
test("an inherited GIT_DIR or GIT_WORK_TREE never reaches gh", () => {
  const other = mkdtempSync(join(tmpdir(), "ci-state-other-"));
  try {
    const r = run([], {
      repoFiles: { ".github/workflows/ci.yml": CI_WORKFLOW },
      spawnEnv: { GIT_DIR: join(other, ".git"), GIT_WORK_TREE: other },
    });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.match(r.log, /^repo view /m);
    assert.doesNotMatch(r.log, /ambient GIT_DIR/, `an ambient git variable reached gh: ${r.log}`);
  } finally {
    rmSync(other, { recursive: true, force: true });
  }
});

// expectedJobs() maps each job key to the name GitHub reports for it, and
// refuses what it cannot read; a refusal has to land before the run query —
// the answer it would otherwise spend a REST read on is one it has already
// decided it cannot give. Nothing else in this file reaches the derivation's
// die() at all, so the gh log is what pins the order rather than the refusal
// alone.
const wfOf = (jobs) => `name: CI\non: [pull_request]\njobs:\n${jobs}`;
const jobOf = (key, props = "") => `  ${key}:\n${props}    runs-on: ubuntu-latest\n    steps:\n      - run: echo hi\n`;
const viewOf = (...names) => JSON.stringify({ ...JSON.parse(RUN_VIEW), jobs: names.map((name) => ({ name, status: "completed", conclusion: "success" })) });
const refusedBefore = (r, pattern) => {
  assert.equal(r.status, 2, r.stdout + r.stderr);
  assert.match(r.stderr, pattern);
  assert.doesNotMatch(r.log, /run list/, `the derivation must refuse before the query, and gh was asked: ${r.log}`);
};

test("a job-level `name:` is the name the run reports it under: green on it, missing without it", () => {
  const repoFiles = { ".github/workflows/lint.yml": wfOf(jobOf("lint", "    name: Lint & Format\n")) };
  const green = run([], { repoFiles, runView: viewOf("Lint & Format") });
  assert.equal(green.status, 0, green.stdout + green.stderr);
  assert.equal(green.payload.verdict, "green");
  const other = run([], { repoFiles, runView: viewOf("lint") });
  assert.equal(other.status, 1, other.stdout + other.stderr);
  assert.equal(other.payload.verdict, "not-green");
  assert.deepEqual(other.payload.missing, ["lint.yml:Lint & Format"]);
  assert.match(other.payload.reasons.join("; "), /expected jobs absent from the run: Lint & Format/);
});

for (const spelling of ['"Lint"', "'Lint'", "Lint # c", "Lint\t# c", '"Lint" # c', "'Lint'   # c", "  Lint  "]) {
  test(`name: ${JSON.stringify(spelling)} maps to Lint, never to the job key`, () => {
    const repoFiles = { ".github/workflows/ci.yml": wfOf(jobOf("check", `    name: ${spelling}\n`)) };
    const green = run([], { repoFiles, runView: viewOf("Lint") });
    assert.equal(green.status, 0, green.stdout + green.stderr);
    const byKey = run([], { repoFiles, runView: viewOf("check") });
    assert.equal(byKey.status, 1, byKey.stdout + byKey.stderr);
    assert.deepEqual(byKey.payload.missing, ["ci.yml:Lint"]);
  });
}

for (const [value, reason] of [
  ["${{ matrix.x }}", /\(a `\$\{\{` expression\)/],
  ["|", /block scalar/],
  [">", /block scalar/],
  ["{a: b}", /\(a flow value\)/],
  ["[a]", /\(a flow value\)/],
  ["&a x", /anchor/],
  ["*a", /alias/],
  ["!!str x", /tag/],
  ["", /\(empty\)/],
  ["null", /\(empty\)/],
  ["Null", /\(empty\)/],
  ["NULL", /\(empty\)/],
  ["~", /\(empty\)/],
  ["null # c", /\(empty\)/],
  ["# only a comment", /empty/],
  ['""', /empty/],
  ['"a #b"', /\(a quoted value containing ' #'\)/],
  ['"a\\"b"', /backslash/],
  ["'it''s'", /\(a quoted value containing ''\)/],
  ["'a #b'", /\(a quoted value containing ' #'\)/],
  ['"a" b', /after the closing quote/],
  ['"a', /unterminated/],
  ["a: b", /\(a plain value containing ': '\)/],
  ["a:", /\(a plain value containing ': '\)/],
  ["%x", /reserved indicator/],
  ["@x", /reserved indicator/],
  ["`x`", /reserved indicator/],
  ["- x", /reserved indicator/],
  ["? x", /reserved indicator/],
  [": x", /reserved indicator/],
]) {
  test(`name: ${JSON.stringify(value)} is refused, naming the job, before the run list`, () => {
    const r = run([], { repoFiles: { ".github/workflows/ci.yml": wfOf(jobOf("check", `    name:${value === "" ? "" : ` ${value}`}\n`)) } });
    refusedBefore(r, /job 'check'/);
    assert.match(r.stderr, reason);
  });
}

test("a `name:` continued on a deeper line is refused, naming the job, before the run list", () => {
  const r = run([], { repoFiles: { ".github/workflows/ci.yml": wfOf(jobOf("check", "    name: Lint\n      and Format\n")) } });
  refusedBefore(r, /'name:' of job 'check' on a deeper line/);
});

test("a job that sets `name:` twice is refused, naming the job, before the run list", () => {
  const r = run([], { repoFiles: { ".github/workflows/ci.yml": wfOf(jobOf("check", "    name: A\n    name: B\n")) } });
  refusedBefore(r, /job 'check' sets 'name:' twice/);
});

test("a job with `strategy:` is refused as a matrix job, a job with `uses:` as a reusable-workflow job", () => {
  const strategy = run([], { repoFiles: { ".github/workflows/ci.yml": wfOf(jobOf("check") + jobOf("build", "    strategy:\n      matrix:\n        os: [a, b]\n")) } });
  refusedBefore(strategy, /job 'build'.*matrix/);
  const uses = run([], { repoFiles: { ".github/workflows/ci.yml": wfOf(jobOf("call", "    uses: ./.github/workflows/x.yml\n")) } });
  refusedBefore(uses, /job 'call'.*reusable workflow/);
});

test("two jobs reporting the same name are refused, a `name:` equal to another job's key included", () => {
  const same = run([], { repoFiles: { ".github/workflows/ci.yml": wfOf(jobOf("a", "    name: X\n") + jobOf("b", "    name: X\n")) } });
  refusedBefore(same, /'a' and 'b'.*'X'/);
  const key = run([], { repoFiles: { ".github/workflows/ci.yml": wfOf(jobOf("a", "    name: b\n") + jobOf("b")) } });
  refusedBefore(key, /'a' and 'b'.*'b'/);
});

test("the same name in two different workflow files is not a duplicate", () => {
  const r = run([], {
    repoFiles: { ".github/workflows/ci.yml": wfOf(jobOf("check")), ".github/workflows/lint.yml": wfOf(jobOf("lint", "    name: check\n")) },
    runView: viewOf("check"),
  });
  assert.equal(r.status, 0, r.stdout + r.stderr);
});

for (const [spelling, jobs] of [
  ["a job key with a trailing comment", "  check:\n    runs-on: x\n  b: # x\n    runs-on: x\n"],
  ["a quoted job key", "  check:\n    runs-on: x\n  \"b\":\n    runs-on: x\n"],
  ["a space before the colon of name", jobOf("check", "    name : Check\n")],
  ["a quoted name key", jobOf("check", "    \"name\": Check\n")],
  ["a merge key", jobOf("check", "    <<: *x\n")],
]) {
  test(`scanner strictness: ${spelling} is refused, naming the line, before the run list`, () => {
    const r = run([], { repoFiles: { ".github/workflows/ci.yml": wfOf(jobs) } });
    refusedBefore(r, /line/);
  });
}

for (const [shape, indent] of [["three spaces", "   "], ["six spaces", "      "], ["a tab", "\t"]]) {
  test(`scanner strictness: a job whose properties sit at ${shape} is refused, naming the job, before the run list`, () => {
    const r = run([], { repoFiles: { ".github/workflows/ci.yml": wfOf(`  check:\n${indent}name: Lint\n${indent}runs-on: x\n`) } });
    refusedBefore(r, /line 5 .*first line under job 'check'/);
  });
}

test("scanner strictness: a job property line before any job key is refused, naming the line, before the run list", () => {
  const r = run([], { repoFiles: { ".github/workflows/ci.yml": wfOf("    check:\n      runs-on: x\n") } });
  refusedBefore(r, /line 4 .*before any job key/);
});

for (const [shape, text] of [
  ["a `jobs:` block with no job keys", wfOf("")],
  ["a flow `jobs: {}`", "name: CI\non: [pull_request]\njobs: {}\n"],
  ["a key that only begins with `jobs`", "name: CI\non: [pull_request]\njobsx:\n  a:\n    runs-on: x\n"],
  ["a `jobs:` header carrying a comment", "name: CI\non: [pull_request]\njobs: # c\n  a:\n    runs-on: x\n"],
]) {
  test(`${shape} derives zero jobs and is refused before the run list`, () => {
    const r = run([], { repoFiles: { ".github/workflows/ci.yml": text } });
    refusedBefore(r, /derived zero jobs .* refusing to answer/);
  });
}

test("scanner strictness: comments, blank lines and an unindented `steps:` list are accepted", () => {
  const jobs = "  # c\n\n  check:\n    # c\n\n    runs-on: ubuntu-latest\n    steps:\n    - run: x\n      # deeper\n    - run: y\n";
  const r = run([], { repoFiles: { ".github/workflows/ci.yml": wfOf(jobs) } });
  assert.equal(r.status, 0, r.stdout + r.stderr);
});

test("CRLF line endings read like LF", () => {
  const r = run([], { repoFiles: { ".github/workflows/ci.yml": wfOf(jobOf("check", "    name: Check\n")).replaceAll("\n", "\r\n") }, runView: viewOf("Check") });
  assert.equal(r.status, 0, r.stdout + r.stderr);
});

test("this repo's own CI workflow derives its jobs with no refusal", () => {
  const text = readFileSync(fileURLToPath(new URL("../.github/workflows/ci.yml", import.meta.url)), "utf8");
  const r = run([], { repoFiles: { ".github/workflows/ci.yml": text }, runView: viewOf("rebase-check", "check", "proc-macos", "smoke-omp", "install-and-smoke") });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stderr, /head jobs \(5\): rebase-check, check, proc-macos, smoke-omp, install-and-smoke/);
});

// A PR that only renames a job drops the old name, and the old name is what a
// ruleset requires: reported names, not keys, decide what is dropped.
const RENAME = {
  baseFiles: { ".github/workflows/ci.yml": wfOf(jobOf("check", "    name: Check\n")) },
  headFiles: { ".github/workflows/ci.yml": wfOf(jobOf("check", "    name: Checks\n")) },
  runView: viewOf("Checks"),
};

test("a rename-only PR whose old name a base rule still requires: not-green, naming the old name", () => {
  const r = run([], { ...RENAME, rules: ["Check"] });
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.equal(r.payload.verdict, "not-green");
  assert.deepEqual(r.payload.missing, ["ci.yml:Check"]);
  assert.match(r.payload.reasons.join("; "), /Check \(dropped by the head's workflow, still required by the base ruleset\)/);
});

test("a rename-only PR whose old name no rule requires: green, the old name in `dropped`", () => {
  const r = run([], RENAME);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(r.payload.verdict, "green");
  assert.deepEqual(r.payload.dropped, ["ci.yml:Check"]);
  assert.deepEqual(r.payload.missing, []);
});

// --- The not-green detectors, one negative case each ------------------------
// No fixture above enters the `reasons.push` branches in the `else` arm, so
// none of them can catch one being deleted — and each such deletion is a silent
// false green reaching board.mjs's mapCi() and the merge bot's gate.

const TWO_JOB_WORKFLOW = `name: CI
on: [pull_request]
jobs:
  check:
    runs-on: ubuntu-latest
    steps:
      - run: echo hi
  integration:
    runs-on: ubuntu-latest
    steps:
      - run: echo hi
`;

const notGreen = (overrides, repoFiles = { ".github/workflows/ci.yml": CI_WORKFLOW }) =>
  run([], { repoFiles, runView: JSON.stringify({ ...JSON.parse(RUN_VIEW), ...overrides }) });

test("run bound to another commit: not-green, exit 1 — the cancelled-run-on-a-superseded-SHA case", () => {
  const r = notGreen({ headSha: "0000000" });
  assert.equal(r.status, 1);
  assert.equal(r.payload.verdict, "not-green");
  assert.match(r.payload.reasons.join("; "), /run headSha 0000000 != PR head abc123def/);
});

test("run still in progress: not-green, exit 1 — an incomplete run is not a pass", () => {
  const r = notGreen({ status: "in_progress" });
  assert.equal(r.status, 1);
  assert.equal(r.payload.verdict, "not-green");
  assert.match(r.payload.reasons.join("; "), /run status is in_progress, not completed/);
});

test("expected job absent from the run: not-green, exit 1 — an absent job reads as pending, never as green", () => {
  const r = notGreen({}, { ".github/workflows/ci.yml": TWO_JOB_WORKFLOW });
  assert.equal(r.status, 1);
  assert.equal(r.payload.verdict, "not-green");
  assert.match(r.payload.reasons.join("; "), /expected jobs absent from the run: integration/);
});

test("`skipped` is not `passed`: a skipped job is not-green, exit 1", () => {
  const r = notGreen({ jobs: [{ name: "check", status: "completed", conclusion: "skipped" }] });
  assert.equal(r.status, 1);
  assert.equal(r.payload.verdict, "not-green");
  assert.match(r.payload.reasons.join("; "), /job check is skipped, not success/);
});

// gh's REAL shape for an in-progress job is conclusion:"" (empty string),
// never null — the same shape #1566 fixed in rank()'s tie-break. `??`
// only falls through on null/undefined, so `j.conclusion ?? j.status`
// would print the unreadable "job check is , not success" instead of
// naming the job's actual status.
test("in-progress job (conclusion \"\") not success: reason names the status, not an empty string", () => {
  const r = notGreen({ jobs: [{ name: "check", status: "in_progress", conclusion: "" }] });
  assert.equal(r.status, 1);
  assert.equal(r.payload.verdict, "not-green");
  assert.match(r.payload.reasons.join("; "), /job check is in_progress, not success/);
});

// The fifth reasons.push site in this arm — the one the "one negative case
// each" comment above missed (#930). It fires before notGreen's override even
// applies: matching.length === 0 short-circuits past the run-view read
// entirely, so this needs the run LIST overridden, not the run VIEW —
// notGreen only overrides the latter and cannot reach this branch at all.
test("no run in the list matches the PR head at all: not-green, exit 1 — the unbound-PR case", () => {
  const [current] = JSON.parse(RUN_LIST);
  const r = run([], {
    repoFiles: { ".github/workflows/ci.yml": CI_WORKFLOW },
    runList: JSON.stringify([{ ...current, headSha: "0000000" }]),
  });
  assert.equal(r.status, 1);
  assert.equal(r.payload.verdict, "not-green");
  assert.match(r.payload.reasons.join("; "), /^ci\.yml: no run whose headSha equals the PR head abc123def$/);
});

// --- Expected = H ∪ (D ∩ required): a PR may drop a job no rule requires ----
// H is the head's CI job set, B the base's, D = B − H the jobs the PR drops.
// The base here runs `check` and `integration`, the head only `check`, and the
// run (the default fixture) carries `check` alone, succeeded — so whether
// `integration` may be absent is decided by the base branch's rules alone.
const DROPS_INTEGRATION = {
  baseFiles: { ".github/workflows/ci.yml": TWO_JOB_WORKFLOW },
  headFiles: { ".github/workflows/ci.yml": CI_WORKFLOW },
};
const RULES_READ = /^api repos\/\{owner\}\/\{repo\}\/rules\/branches\/main /m;
const PROTECTION_READ = /^api repos\/\{owner\}\/\{repo\}\/branches\/main /m;

test("a job the head drops and no rule requires: green, named in `dropped`, never in `missing`", () => {
  const r = run([], DROPS_INTEGRATION);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(r.payload.verdict, "green");
  assert.deepEqual(r.payload.dropped, ["ci.yml:integration"]);
  assert.deepEqual(r.payload.missing, []);
  assert.match(r.log, RULES_READ, "an allowed drop has to be established against the rules, never assumed");
  assert.match(r.log, PROTECTION_READ);
});

for (const [authority, opts] of [
  ["a ruleset", { rules: ["check", "integration"] }],
  ["classic branch protection alone", { classic: ["integration"] }],
]) {
  test(`a job the head drops that ${authority} still requires: not-green, in \`missing\`, annotated`, () => {
    const r = run([], { ...DROPS_INTEGRATION, ...opts });
    assert.equal(r.status, 1, r.stdout + r.stderr);
    assert.equal(r.payload.verdict, "not-green");
    assert.deepEqual(r.payload.missing, ["ci.yml:integration"]);
    assert.deepEqual(r.payload.dropped, []);
    assert.match(r.payload.reasons.join("; "), /expected jobs absent from the run: integration \(dropped by the head's workflow, still required by the base ruleset\)/);
  });
}

// What the rule must ACCEPT: a required context is matched to a job id by
// exact string, so a context that only resembles the dropped job — another
// workflow's job, a display name — does not keep it expected.
test("a required context that merely resembles the dropped job does not keep it expected", () => {
  const r = run([], { ...DROPS_INTEGRATION, rules: ["CI / integration", "Integration"], classic: ["integration-docker"] });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.deepEqual(r.payload.dropped, ["ci.yml:integration"]);
});

test("no dropped job absent from the run: the rules are never read", () => {
  for (const opts of [
    { repoFiles: { ".github/workflows/ci.yml": CI_WORKFLOW } },
    // The head drops `integration`, but the run reports it anyway — its own
    // conclusion is judged like any job's, so the rules cannot matter.
    { ...DROPS_INTEGRATION, runView: JSON.stringify({ ...JSON.parse(RUN_VIEW), jobs: [{ name: "check", status: "completed", conclusion: "success" }, { name: "integration", status: "completed", conclusion: "success" }] }) },
  ]) {
    const r = run([], { ...opts, rulesRaw: null, protectionRaw: null });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.deepEqual(r.payload.dropped, []);
    assert.doesNotMatch(r.log, RULES_READ);
    assert.doesNotMatch(r.log, PROTECTION_READ);
  }
});

test("a job the head adds and the run lacks is missing like any other, and reads no rules", () => {
  const r = run([], {
    baseFiles: { ".github/workflows/ci.yml": CI_WORKFLOW },
    headFiles: { ".github/workflows/ci.yml": TWO_JOB_WORKFLOW },
    rulesRaw: null,
    protectionRaw: null,
  });
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.deepEqual(r.payload.missing, ["ci.yml:integration"]);
  assert.match(r.payload.reasons.join("; "), /expected jobs absent from the run: integration$|expected jobs absent from the run: integration;/);
  assert.doesNotMatch(r.log, RULES_READ);
});

// A head with no CI workflow contributes no jobs (H = ∅): every base job is a
// drop, and the still-required ones stay expected. Removed outright and
// renamed away (YAML present, none named CI) are both that case at the head,
// where at the base the second one is a refusal.
for (const [shape, headFiles] of [
  ["no CI workflow at all", {}],
  ["only workflows under other names", { ".github/workflows/release-label.yml": OTHER_WORKFLOW }],
]) {
  test(`a head with ${shape}: its still-required base jobs stay expected`, () => {
    const r = run([], { baseFiles: { ".github/workflows/ci.yml": TWO_JOB_WORKFLOW }, headFiles, rules: ["integration"] });
    assert.equal(r.status, 1, r.stdout + r.stderr);
    assert.deepEqual(r.payload.missing, ["ci.yml:integration"]);
  });
}

test("the base tree is the one at baseRefOid, never the base branch's newer tip", () => {
  // The tip has since gained `integration`, which the rules require; the
  // commit the PR is based on never had it. Judged against the tip, the PR
  // would "drop" a job it never had and read not-green.
  const r = run([], {
    baseTip: "ccc111ccc",
    tipFiles: { ".github/workflows/ci.yml": TWO_JOB_WORKFLOW },
    baseFiles: { ".github/workflows/ci.yml": CI_WORKFLOW },
    headFiles: { ".github/workflows/ci.yml": CI_WORKFLOW },
    rules: ["integration"],
  });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(r.payload.verdict, "green");
  assert.match(r.log, /baseExpr=bbb000bbb/, "the base has to be read at baseRefOid itself");
});

test("a base branch that no longer exists still reads the base at baseRefOid for an explicit file, and refuses the cache for lack of a tip to compare it with", () => {
  const gone = { repoFiles: { ".github/workflows/ci.yml": CI_WORKFLOW }, prView: JSON.stringify({ ...JSON.parse(PR_VIEW), baseRef: null }) };
  const flagged = run(["--workflow-file", ".github/workflows/ci.yml"], gone);
  assert.equal(flagged.status, 0, flagged.stdout + flagged.stderr);
  assert.match(flagged.log, /baseExpr=bbb000bbb/);
  const cached = run([], gone);
  assert.equal(cached.status, 2, cached.stdout + cached.stderr);
  assert.match(cached.stderr, /the base branch's tip carries no read of \.github\/workflows/);
  assert.equal(cached.payload, null);
});

// A base branch that dropped its last workflow has no CI left to run, though
// the PR's base commit still holds the files.
const REMOVED_FROM_TIP = {
  baseTip: "ccc111ccc",
  repoFiles: { ".github/workflows/ci.yml": CI_WORKFLOW, ".github/workflows/release-label.yml": OTHER_WORKFLOW },
};
const STALE_CACHE = { candidates: Object.keys(REMOVED_FROM_TIP.repoFiles), selected: ["ci.yml"] };

for (const [tip, tipFiles] of [
  ["no workflows directory", {}],
  ["a directory holding no workflow file", { ".github/workflows/README.md": "gone", ".github/workflows/old.yml": { dir: true } }],
]) {
  for (const [cache, cacheOpts] of [
    ["a stale selector", STALE_CACHE],
    ["no selector", { selected: null }],
  ]) {
    test(`base commit with workflows, ${tip} at the base tip, ${cache}: no-ci, exit 1, or 0 under --declare-no-ci`, () => {
      for (const [args, status] of [[[], 1], [["--declare-no-ci"], 0]]) {
        const r = run(args, { ...REMOVED_FROM_TIP, tipFiles, ...cacheOpts });
        assert.equal(r.status, status, r.stdout + r.stderr);
        assert.equal(r.payload.verdict, "no-ci");
        assert.equal(r.payload.selector, null);
        assert.deepEqual(r.payload.runs, []);
        assert.match(r.payload.reasons[0], /^no workflow files under \.github\/workflows\/ at the base tip — /);
        assert.match(r.stderr, /at the base tip — no-ci verdict/);
        assert.doesNotMatch(r.log, /run list|run view/);
      }
    });
  }
}

test("no workflow file at the base tip, --workflow-file naming one the base commit holds: judged on that file", () => {
  const r = run(["--workflow-file", ".github/workflows/ci.yml"], { ...REMOVED_FROM_TIP, tipFiles: {}, ...STALE_CACHE });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(r.payload.verdict, "green");
  assert.equal(r.payload.selector, "flag");
});

// The tip's absence has to be read, never inferred from a tip that could not be.
const tipReading = (baseRef) => JSON.stringify({ ...JSON.parse(PR_VIEW), baseRef });
for (const [what, baseRef, said] of [
  ["is a file at the workflows path", { target: { oid: "ccc111ccc", file: { type: "blob", object: { __typename: "Blob", text: "x", isTruncated: false } } } }, /at the base tip commit is not a readable directory/],
  ["is null with no NOT_FOUND", { target: { oid: "ccc111ccc", file: null } }, /at the base tip commit is not a readable directory/],
  ["is a tree entry with a null object", { target: { oid: "ccc111ccc", file: { type: "tree", object: null } } }, /at the base tip commit is not a readable directory/],
  ["belongs to a base branch that is gone", null, /the base branch's tip carries no read of \.github\/workflows/],
]) {
  test(`base commit with workflows and a tip whose directory ${what}: exit 2, never no-ci`, () => {
    for (const cacheOpts of [STALE_CACHE, { selected: null }]) {
      const r = run(["--declare-no-ci"], { ...REMOVED_FROM_TIP, ...cacheOpts, prView: tipReading(baseRef) });
      assert.equal(r.status, 2, r.stdout + r.stderr);
      assert.match(r.stderr, said);
      assert.equal(r.payload, null);
    }
  });
}

test("a base commit with no workflow file is no-ci without the tip being read", () => {
  const r = run([], { baseFiles: {}, headFiles: { ".github/workflows/ci.yml": CI_WORKFLOW }, prView: tipReading(null) });
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.equal(r.payload.verdict, "no-ci");
  assert.match(r.payload.reasons[0], /^no workflow files under \.github\/workflows\/ at the base commit — /);
  assert.match(r.stderr, /at the base commit — no-ci verdict/);
});

// Every way the expected set's sources can fail to answer is exit 2 (or the
// rate-limited payload) — never the base set alone, never green.
for (const [what, opts, said] of [
  ["the head ref answering for another commit", { headOid: "fff999fff" }, /refs\/pull\/42\/head resolves to fff999fff, not the PR head abc123def/],
  ["the base read answering for another commit", { baseTip: "ccc111ccc", baseReadOid: "ddd222ddd" }, /base commit bbb000bbb reads back as ddd222ddd/],
  ["a head CI blob that is no file", { headFiles: { ".github/workflows/ci.yml": { dir: true } } }, /cannot read \.github\/workflows\/ci\.yml at the head commit/],
  ["a head CI blob truncated", { headFiles: { ".github/workflows/ci.yml": { truncated: true } } }, /cannot read \.github\/workflows\/ci\.yml at the head commit/],
  ["the PR read missing baseRefOid", { prView: JSON.stringify({ headRefName: BRANCH, headRefOid: PR_HEAD, baseRefName: "main" }) }, /baseRefOid \(the base sha\) is not a non-empty string \(the key is absent\)/],
  ["the ruleset read failing", { ...DROPS_INTEGRATION, rulesRaw: null }, /gh failed/],
  ["the classic protection read failing", { ...DROPS_INTEGRATION, protectionRaw: null }, /gh failed/],
  ["the ruleset read the wrong shape", { ...DROPS_INTEGRATION, rulesRaw: JSON.stringify([[{ type: "required_status_checks", parameters: {} }]]) }, /required_status_checks rule without a list of contexts/],
  ["the protection read without a protection object", { ...DROPS_INTEGRATION, protectionRaw: JSON.stringify({ name: "main" }) }, /protection object \(the key is absent\)/],
]) {
  test(`${what}: exit 2, never a verdict on the base set or green`, () => {
    const r = run([], { repoFiles: { ".github/workflows/ci.yml": CI_WORKFLOW }, ...opts });
    assert.equal(r.status, 2, r.stdout + r.stderr);
    assert.match(r.stderr, said);
    assert.equal(r.payload, null);
  });
}

test("a quota refusal on the rules read is the rate-limited payload, naming that read", () => {
  const r = run([], { ...DROPS_INTEGRATION, rulesRaw: null, ghFailMsg: "API rate limit exceeded for user ID 1." });
  assert.equal(r.status, 2, r.stdout + r.stderr);
  assert.equal(r.payload.verdict, "rate-limited");
  assert.match(r.payload.reasons.join("; "), /gh api repos\/\{owner\}\/\{repo\}\/rules\/branches\/main/);
});

// --workflow-file names a repo-relative path read at both commits. Missing at
// the base it refuses — an explicit target is never no-ci; missing at the head
// it contributes no jobs, like any head without its CI workflow.
test("--workflow-file absent at the base: exit 2 even under --declare-no-ci", () => {
  const r = run(["--workflow-file", ".github/workflows/ci.yml", "--declare-no-ci"], {
    baseFiles: { ".github/workflows/other.yml": CI_WORKFLOW },
    headFiles: { ".github/workflows/ci.yml": CI_WORKFLOW },
  });
  assert.equal(r.status, 2, r.stdout + r.stderr);
  assert.match(r.stderr, /\.github\/workflows\/ci\.yml does not exist at the base commit bbb000bbb/);
});

test("--workflow-file absent at the head: the head contributes no jobs and the drop rule decides", () => {
  const r = run(["--workflow-file", "./.github/workflows/ci.yml"], {
    baseFiles: { ".github/workflows/ci.yml": TWO_JOB_WORKFLOW },
    headFiles: { ".github/workflows/other.yml": CI_WORKFLOW },
  });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.deepEqual(r.payload.dropped, ["ci.yml:integration"]);
});

for (const bad of ["/abs/.github/workflows/ci.yml", ".github/../ci.yml", ".github/./ci.yml", "ci.yml", ".github/workflows/"]) {
  test(`--workflow-file ${bad}: refused before any read — not a repo-relative file path`, () => {
    const r = run(["--workflow-file", bad], { repoFiles: { ".github/workflows/ci.yml": CI_WORKFLOW } });
    assert.equal(r.status, 2, r.stdout + r.stderr);
    assert.match(r.stderr, /--workflow-file takes a repo-relative path/);
    assert.equal(r.log, "");
  });
}

// --- #1410: two runs tied on head SHA AND createdAt to the second ----------
// A stable sort with no tie-break keeps gh's own (unspecified) API order on
// an exact createdAt tie. Measured live on PR #1402: two runs on the same
// head, started the same second, one cancelled and one completed, both 6
// jobs green — the tool bound to the cancelled duplicate. Recency (createdAt,
// truncated to the second) stays the PRIMARY key; conclusion only breaks a
// tie, so a newer in-progress run on an unrelated pair still beats an older
// completed one (see the untied-path test below) — promoting conclusion to
// primary would be a fresh regression, not a fix.
//
// Fixtures use gh's REAL run shape: a cancelled run reports
// status:"completed", conclusion:"cancelled" — its LIFECYCLE (status) is
// "completed", same as a successful run; only its OUTCOME (conclusion)
// differs. A comparator ranking on status alone (an earlier draft of this
// fix did exactly that) can never tell them apart, since both share
// status:"completed" — the original #1402 bug would stay unfixed for real
// GitHub data.

test("two runs share head SHA and createdAt to the second, one cancelled one completed: the completed run wins and a tie-break note reaches stderr — PR #1402, cancelled listed first", () => {
  const createdAt = "2026-03-01T10:00:00Z";
  const cancelled = { databaseId: 2, headSha: PR_HEAD, status: "completed", conclusion: "cancelled", event: "pull_request", createdAt };
  const completed = { databaseId: 1, headSha: PR_HEAD, status: "completed", conclusion: "success", event: "pull_request", createdAt };
  const r = run([], {
    repoFiles: { ".github/workflows/ci.yml": CI_WORKFLOW },
    // Cancelled listed FIRST: with no tie-break, a stable sort on an exact
    // createdAt tie keeps this API order and picks it — the exact shape
    // measured on PR #1402.
    runList: JSON.stringify([cancelled, completed]),
  });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(r.payload.verdict, "green");
  assert.equal(r.payload.runs[0].runId, completed.databaseId, "must bind to the completed run, not the cancelled sibling sharing its head and createdAt");
  assert.match(r.log, new RegExp(`run view ${completed.databaseId}\\b`));
  assert.match(r.stderr, new RegExp(`run selection tie-break.*chose #${completed.databaseId} \\(completed/success\\) over #${cancelled.databaseId} \\(completed/cancelled\\)`));
});

test("two runs share head SHA and createdAt to the second, one cancelled one completed: the completed run wins regardless of array order — mirrored order", () => {
  const createdAt = "2026-03-01T10:00:00Z";
  const cancelled = { databaseId: 2, headSha: PR_HEAD, status: "completed", conclusion: "cancelled", event: "pull_request", createdAt };
  const completed = { databaseId: 1, headSha: PR_HEAD, status: "completed", conclusion: "success", event: "pull_request", createdAt };
  const r = run([], {
    repoFiles: { ".github/workflows/ci.yml": CI_WORKFLOW },
    // Completed listed FIRST this time. A stable sort would already pick it
    // by accident in this order alone, so this test never proves the
    // comparator does anything by itself — it only proves the reversed-order
    // test above isn't vacuously passing because of array order.
    runList: JSON.stringify([completed, cancelled]),
  });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(r.payload.verdict, "green");
  assert.equal(r.payload.runs[0].runId, completed.databaseId, "must bind to the completed run regardless of gh's response order");
});

test("two runs share head SHA, createdAt to the second, and conclusion rank: the numerically higher databaseId wins, not the lexicographically greater one", () => {
  const createdAt = "2026-03-01T10:00:00Z";
  // databaseId 9 and 10: "9" sorts ahead of "10" under a STRING compare
  // (localeCompare), backwards from the numerically higher/newer id. Listed
  // with the lexicographically-winning id first so a lingering string
  // compare would pick it by accident too.
  const lowerId = { databaseId: 9, headSha: PR_HEAD, status: "completed", conclusion: "success", event: "pull_request", createdAt };
  const higherId = { databaseId: 10, headSha: PR_HEAD, status: "completed", conclusion: "success", event: "pull_request", createdAt };
  const r = run([], {
    repoFiles: { ".github/workflows/ci.yml": CI_WORKFLOW },
    runList: JSON.stringify([lowerId, higherId]),
  });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(r.payload.verdict, "green");
  assert.equal(r.payload.runs[0].runId, higherId.databaseId, "the numerically higher databaseId must win the final tie-break, not the lexicographically greater one");
  assert.match(r.stderr, new RegExp(`run selection tie-break.*chose #${higherId.databaseId} \\(completed/success\\) over #${lowerId.databaseId} \\(completed/success\\)`));
});

test("two runs' createdAt differs only in the fractional-second component: still treated as a tie, not two distinct instants", () => {
  // GitHub's createdAt is documented as whole-second precision, but the
  // comparator truncates via bySecond() defensively. If the comparator
  // instead compared full-precision strings, these two would never be
  // grouped as tied — the cancelled run's fractionally-LATER createdAt would
  // win on recency alone, and conclusion would never even be consulted.
  const cancelled = { databaseId: 2, headSha: PR_HEAD, status: "completed", conclusion: "cancelled", event: "pull_request", createdAt: "2026-03-01T10:00:00.900Z" };
  const completed = { databaseId: 1, headSha: PR_HEAD, status: "completed", conclusion: "success", event: "pull_request", createdAt: "2026-03-01T10:00:00.100Z" };
  const r = run([], {
    repoFiles: { ".github/workflows/ci.yml": CI_WORKFLOW },
    runList: JSON.stringify([cancelled, completed]),
  });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(r.payload.verdict, "green");
  assert.equal(r.payload.runs[0].runId, completed.databaseId, "sub-second createdAt drift must not hide a genuine tie; conclusion still decides");
  assert.match(r.stderr, /run selection tie-break/);
});

test("untied path: a newer non-completed run still beats an older completed one on the same head — conclusion never outranks recency", () => {
  const older = { databaseId: 5, headSha: PR_HEAD, status: "completed", conclusion: "success", event: "pull_request", createdAt: "2026-01-01T00:00:00Z" };
  const newer = { databaseId: 6, headSha: PR_HEAD, status: "in_progress", conclusion: null, event: "pull_request", createdAt: "2026-01-02T00:00:00Z" };
  const r = run([], {
    repoFiles: { ".github/workflows/ci.yml": CI_WORKFLOW },
    runList: JSON.stringify([older, newer]),
    runView: JSON.stringify({ jobs: [{ name: "check", status: "in_progress", conclusion: null }], attempt: 1, status: "in_progress", conclusion: null, headSha: PR_HEAD }),
  });
  assert.equal(r.status, 1);
  assert.equal(r.payload.verdict, "not-green");
  assert.equal(r.payload.runs[0].runId, newer.databaseId, "recency stays primary: a newer in-progress run must still beat an older completed one when createdAt is NOT tied");
  assert.doesNotMatch(r.stderr, /run selection tie-break/, "createdAt differs here, so no tie-break note should fire");
});

// --- #1566: rank()'s middle tier must match live gh data --------------------
// `gh run list --json conclusion` reports an empty string `""` for a
// non-completed run, never `null`. An earlier version of rank()'s middle
// tier required `r.conclusion === null`, so it silently never matched real
// data and a still-running run fell into the SAME bottom tier as a
// failed/cancelled one, losing an exact-createdAt tie it should win.
test("two runs share head SHA and createdAt to the second, one in-progress (conclusion \"\") one cancelled: the in-progress run wins the tie-break, not the cancelled one", () => {
  const createdAt = "2026-03-01T10:00:00Z";
  // In-progress listed with the LOWER databaseId: under the pre-fix bug both
  // runs fall to the bottom tier (conclusion:"" never matches `=== null`),
  // so the final databaseId tie-break picks the cancelled run (higher id) —
  // the wrong winner. Only the fixed middle tier makes the in-progress run
  // win despite its lower id.
  const inProgress = { databaseId: 1, headSha: PR_HEAD, status: "in_progress", conclusion: "", event: "pull_request", createdAt };
  const cancelled = { databaseId: 2, headSha: PR_HEAD, status: "completed", conclusion: "cancelled", event: "pull_request", createdAt };
  const r = run([], {
    repoFiles: { ".github/workflows/ci.yml": CI_WORKFLOW },
    runList: JSON.stringify([cancelled, inProgress]),
    runView: JSON.stringify({ jobs: [{ name: "check", status: "in_progress", conclusion: "" }], attempt: 1, status: "in_progress", conclusion: "", headSha: PR_HEAD }),
  });
  assert.equal(r.status, 1);
  assert.equal(r.payload.verdict, "not-green");
  assert.equal(r.payload.runs[0].runId, inProgress.databaseId, "still-running (conclusion \"\") must outrank a settled cancelled run in the tie-break, not lose to it on databaseId");
  assert.match(r.stderr, new RegExp(`run selection tie-break.*chose #${inProgress.databaseId} \\(in_progress/\\) over #${cancelled.databaseId} \\(completed/cancelled\\)`));
});

// --- #169: a flag given with no value must die, never read as absent -------
// `base`/`workflow`/`workflow-file` all read via `arg(name) || default`, so a
// trailing flag previously fell straight through to the DEFAULT — the caller
// asked to gate on a specific base/workflow and silently got a real verdict
// against the wrong one instead of a refusal. Pinned as the priority site
// (feigi's PR #167 review comment): `ci-state.mjs --pr 5 --base` used to
// compare against `main` with no signal anything was wrong.

test("trailing --base (no value) dies (exit 2) rather than silently comparing against the default base", () => {
  const r = run(["--base"]);
  assert.equal(r.status, 2);
  assert.match(r.stderr, /--base needs a value/);
  assert.equal(r.log, "", "must die before ever asking gh anything");
});

test("--workflow-file=<path> form dies by name, not silently read as absent (indexOf cannot see it)", () => {
  const r = run(["--workflow-file=.github/workflows/ci.yml"], { repoFiles: { ".github/workflows/ci.yml": CI_WORKFLOW } });
  assert.equal(r.status, 2);
  assert.match(r.stderr, /--workflow-file needs a space-separated value/);
  assert.equal(r.log, "", "must die before ever asking gh anything");
});

test("--workflow is gone: it is refused as an unknown flag, in both spellings, before any read", () => {
  for (const argv of [["--workflow", "CI"], ["--workflow=CI"]]) {
    const r = run(argv, { repoFiles: { ".github/workflows/ci.yml": CI_WORKFLOW } });
    assert.equal(r.status, 2, r.stdout + r.stderr);
    assert.match(r.stderr, new RegExp(`unknown flag ${argv[0]}.* accepted: --pr, --base, --workflow-file, --declare-no-ci, --quiet`));
    assert.equal(r.log, "");
  }
});

// #364: has() used exact argv.includes, so a boolean flag written --name=value
// (in ANY form the value takes) silently read as absent — dropping the
// caller's declared no-CI opt-out with no signal. The wording has to say
// "boolean flag", distinct from arg()'s "needs a space-separated value" above:
// a boolean has no value to give in the first place.
for (const flag of ["declare-no-ci", "quiet"]) {
  for (const v of ["=true", "=false", "="]) {
    test(`--${flag}${v} dies as a boolean flag, never silently read as absent`, () => {
      const r = run([`--${flag}${v}`]);
      assert.equal(r.status, 2);
      assert.match(r.stderr, new RegExp(`--${flag} is a boolean flag, not --${flag}=`));
      assert.equal(r.log, "", "must die before ever asking gh anything");
    });
  }
}

// Position, not just spelling — and run()'s fixed `--pr 42` prepend does NOT
// supply it: a fixed prepend gives a FIXED offset, so all six cases in the
// loop above land their flag at process.argv[4] and a guard narrowed to that
// one index passes every one of them. Robustness needs the flag at DIFFERENT offsets across
// cases (#462 review); this is the only case that supplies one. --declare-no-ci
// is the flag worth spending it on: read as absent, it drops the caller's
// opt-out and the gate answers on a suite nobody ran.
test("--declare-no-ci=true dies behind another flag too, not only at the front of argv", () => {
  const r = run(["--quiet", "--declare-no-ci=true"]);
  assert.equal(r.status, 2);
  assert.match(r.stderr, /--declare-no-ci is a boolean flag, not --declare-no-ci=/);
  assert.equal(r.log, "", "must die before ever asking gh anything");
});

// The control: the new `=` guard must not touch the bare spelling. --quiet's
// STDERR effect is what pins it here (--declare-no-ci's bare form is already
// pinned above, by its effect on verdict/exit code): vlog's command echoes
// vanish from stderr, though the same gh calls still ran (r.log is written by
// the stub itself, unconditionally). Its PAYLOAD effect is the next test's.
test("--quiet still reads as present in its bare spelling — the = refusal is not a blanket one", () => {
  const loud = run([], { repoFiles: { ".github/workflows/ci.yml": CI_WORKFLOW } });
  assert.equal(loud.status, 0, loud.stdout + loud.stderr);
  assert.match(loud.stderr, /\$ gh api graphql/);

  const quiet = run(["--quiet"], { repoFiles: { ".github/workflows/ci.yml": CI_WORKFLOW } });
  assert.equal(quiet.status, 0, quiet.stdout + quiet.stderr);
  assert.doesNotMatch(quiet.stderr, /\$ gh api graphql/);
  assert.match(quiet.log, /api graphql/, "gh still ran despite the quieter stderr");
});

// #677. The other half of what `--quiet` does, and the half the flag exists for:
// `jobs`, `missing` and `dropped` leave the JSON payload with it and are present without
// it. Same fixture both ways, so the flag is the only difference. The field
// names are spelled out rather than derived from ci-state.mjs — deriving them
// from the assignment under test would make this pass vacuously if that
// assignment changed, which is the one thing it must not do. The deriving is
// `quiet-payload-prose.test.mjs`'s job, over the prose that has to agree.
test("--quiet drops `jobs`, `missing` and `dropped` from the payload; without it they are there", () => {
  const opts = { repoFiles: { ".github/workflows/ci.yml": CI_WORKFLOW } };
  const loud = run([], opts);
  const quiet = run(["--quiet"], opts);
  assert.equal(loud.status, 0, loud.stdout + loud.stderr);
  assert.equal(quiet.status, 0, quiet.stdout + quiet.stderr);
  for (const field of ["jobs", "missing", "dropped"]) {
    assert.ok(field in loud.payload, `without --quiet the payload must carry \`${field}\`, and it reads ${JSON.stringify(loud.payload)}`);
    assert.ok(!(field in quiet.payload), `--quiet must drop \`${field}\` from the payload, and it reads ${JSON.stringify(quiet.payload)}`);
  }
});

test("trailing --pr (no value, the entry flag itself) still dies naming the flag", () => {
  const r = spawnSync(process.execPath, [SCRIPT, "--pr"], { encoding: "utf8" });
  assert.equal(r.status, 2);
  assert.match(r.stderr, /--pr needs a value/);
});

// The other two branches of the same guard: a flag eating the NEXT FLAG as its
// value, and an explicit whitespace-only value. Deleting either clause from
// arg() left this suite 18/18 green before these two existed.
test("--base followed by another flag is rejected, not read as the string \"--workflow\"", () => {
  const r = run(["--base", "--workflow", "CI"]);
  assert.equal(r.status, 2);
  assert.match(r.stderr, /--base needs a value/);
  assert.equal(r.log, "", "must die before ever asking gh anything");
});

// #463 fallout: `--workflow-file` is the one flag this file used to read below
// its guards, in discoverWorkflowFile()'s caller. With the read there, this
// invocation refused with `unexpected argument 'main'` — --base's innocent
// value — instead of naming the flag given wrong (measured). The read is a
// statement above sweep() for that reason; putting it back reds this.
test("trailing --workflow-file names --workflow-file, not the innocent value of the flag behind it", () => {
  const r = run(["--workflow-file", "--base", "main"]);
  assert.equal(r.status, 2);
  assert.match(r.stderr, /--workflow-file needs a value/);
  assert.equal(r.log, "", "must die before ever asking gh anything");
});

test("--base given a whitespace-only value dies rather than comparing against the default base", () => {
  const r = run(["--base", "   "]);
  assert.equal(r.status, 2);
  assert.match(r.stderr, /--base needs a value/);
});

// --- #269: parsing a gh reply is not the same as it being the right shape --
// A reply that parses cleanly but is the wrong shape (an error object where
// an array is expected, a run view missing its jobs) previously flowed on
// unchecked until the first dereference threw — and an uncaught throw exits
// 1, this script's code for "not bound-green". Each case below pins the
// class: exit 2, naming the query and the field, before the crash site is
// ever reached. #232's caution is why the row-level cases exist too — a
// guard that checks the array but not its elements is itself a partial
// guard, and jobs/runs rows are read (`j.name`, `r.headSha`) unguarded.

// Every assertion in this section is about the REFUSAL LINE, not about stderr
// as a whole: the diagnostic stream echoes each gh command before running it,
// and that echo carries `api graphql`, `run view` and every field name the
// query asks for — `$ gh api graphql … headRefName headRefOid baseRefName …`
// (measured). `assert.match(r.stderr, /headRefName/)` is therefore satisfied
// by a refusal that names nothing at all, which leaves the exit status as the
// only load-bearing half of such a case. Asserting on the line itself is what
// makes the field name — and, for #926, what the line says gh actually SENT —
// load-bearing.
const refusal = (r) => r.stderr.split("\n").find((l) => l.includes("not the expected shape")) ?? "";

// #926. Each of these guards covers three distinct faults — the key absent,
// the value an empty string, the value not a string — and "missing <field>"
// asserted absence for all of them: measured, `{"headRefName":""}`,
// `{"headRefName":42}` and the key omitted printed one identical line, so a
// reader hunted for a key gh had in fact returned as `""`, `42` or `null`.
// Each row pins its own fault's rendering AND that the line does not tell
// another fault's story: a present value is never reported as an absent key,
// and an absent key never quotes a value nothing sent.
//
// The clause-level reachability these rows also carry: an empty string
// satisfies the type check and a number satisfies the emptiness check, so
// those rows are what keep each clause from being deletable. The absent rows
// are refused by both clauses at once and so pin neither — they are here for
// what the line SAYS, which is this ticket. What a lost clause costs is the
// field flowing on: `branch` becomes the empty string or a number and
// `gh run list --branch` asks for the wrong branch, while `prHead` becomes a
// value no run's headSha can equal, which reads as the superseded-SHA case
// rather than as a reply that could not be trusted.
for (const [what, field, prFields, saw, notSaw] of [
  ["an absent branch name", "headRefName", { headRefOid: PR_HEAD }, /the key is absent/, /got /],
  ["an empty branch name", "headRefName", { headRefName: "", headRefOid: PR_HEAD }, /got ""/, /absent/],
  ["a non-string branch name", "headRefName", { headRefName: 42, headRefOid: PR_HEAD }, /got 42/, /absent/],
  ["a null branch name", "headRefName", { headRefName: null, headRefOid: PR_HEAD }, /got null/, /absent/],
  ["an absent head sha", "headRefOid", { headRefName: BRANCH }, /the key is absent/, /got /],
  ["an empty head sha", "headRefOid", { headRefName: BRANCH, headRefOid: "" }, /got ""/, /absent/],
  ["a non-string head sha", "headRefOid", { headRefName: BRANCH, headRefOid: 42 }, /got 42/, /absent/],
  ["a null head sha", "headRefOid", { headRefName: BRANCH, headRefOid: null }, /got null/, /absent/],
]) {
  test(`PR info carrying ${what}: exit 2 naming the field and what gh sent, never a verdict built on it`, () => {
    const r = run([], {
      repoFiles: { ".github/workflows/ci.yml": CI_WORKFLOW },
      prView: JSON.stringify({ state: "OPEN", mergeStateStatus: "CLEAN", ...prFields }),
    });
    assert.equal(r.status, 2, r.stdout + r.stderr);
    assert.match(r.stderr, /api graphql/);
    assert.match(refusal(r), new RegExp(field));
    assert.match(refusal(r), saw);
    assert.doesNotMatch(refusal(r), notSaw);
    assert.doesNotMatch(r.log, /run list/, "must die before ever asking gh for runs");
  });
}

test("run list returns an error object, not an array: exit 2, never the crash from runs.filter", () => {
  // The ticket's own reproduction: gh exits 0 printing an error body where
  // --json databaseId,headSha,... normally produces an array.
  const r = run([], {
    repoFiles: { ".github/workflows/ci.yml": CI_WORKFLOW },
    runList: JSON.stringify({ error: "rate limited" }),
  });
  assert.equal(r.status, 2, r.stdout + r.stderr);
  assert.match(r.stderr, /run list/);
  assert.match(r.stderr, /expected an array of runs/);
});

test("run list row is null: exit 2, never the crash reading r.headSha off null", () => {
  const r = run([], {
    repoFiles: { ".github/workflows/ci.yml": CI_WORKFLOW },
    runList: JSON.stringify([null]),
  });
  assert.equal(r.status, 2, r.stdout + r.stderr);
  assert.match(r.stderr, /run list row 0 is not an object/);
});

// The same #926 split at the run-view guard, whose faults are two rather than
// three: the `jobs` key absent, and a `jobs` present but not an array.
// "missing jobs array" asserted the first for both of them (measured), and the
// second is the shape an error body or a partial run view takes — the value is
// right there to be quoted. `absent` stays a row of its own because it is the
// shape this guard was added for: it is the only thing between a missing key
// and `view.jobs.map(...)`, and an uncaught throw there exits 1 — "could not
// be read" rendered as a CI verdict, the whole #269 class.
for (const [what, runFields, saw, notSaw] of [
  ["absent", {}, /the key is absent/, /got /],
  ["an error object", { jobs: { error: "rate limited" } }, /got \{"error":"rate limited"\}/, /absent/],
  ["a string", { jobs: "none" }, /got "none"/, /absent/],
  ["null", { jobs: null }, /got null/, /absent/],
]) {
  test(`run view whose jobs is ${what}: exit 2 naming the field and what gh sent, never read as zero jobs`, () => {
    const r = run([], {
      repoFiles: { ".github/workflows/ci.yml": CI_WORKFLOW },
      runView: JSON.stringify({ attempt: 1, status: "completed", conclusion: "success", headSha: PR_HEAD, ...runFields }),
    });
    assert.equal(r.status, 2, r.stdout + r.stderr);
    assert.match(refusal(r), /run view/);
    assert.match(refusal(r), /jobs/);
    assert.match(refusal(r), saw);
    assert.doesNotMatch(refusal(r), notSaw);
  });
}

// #926's own new hazard: the value a refusal quotes is gh's, so its length is
// gh's too — a `jobs` that came back as an error body carries however much
// text that body had, onto a stderr the fleet's CI monitor polls. So it is
// cut short, and says that it was: a tail dropped with no marker reads as the
// whole value, the same class of lie "missing" was. Asserted against whether
// the value's own unbroken run survives the cut, not against the cap's
// number, so tuning the cap does not red this — a smaller cap only cuts the
// run shorter, it does not make it survive.
test("a refusal quoting an unbounded value is cut short and says that it was", () => {
  const huge = "x".repeat(400);
  const r = run([], {
    repoFiles: { ".github/workflows/ci.yml": CI_WORKFLOW },
    runView: JSON.stringify({ jobs: { error: huge }, attempt: 1, status: "completed", conclusion: "success", headSha: PR_HEAD }),
  });
  assert.equal(r.status, 2, r.stdout + r.stderr);
  assert.match(refusal(r), /jobs/);
  assert.match(refusal(r), /\(truncated\)/);
  assert.doesNotMatch(
    refusal(r),
    /x{400}/,
    `the refusal must not carry the whole value, and it reads ${refusal(r)}`,
  );
});

// The direction this guard gets wrong on its own: what it wrongly REFUSES.
// Every jobs fixture above is malformed by construction, so none of them can
// show that the legitimate empty reply still reaches a verdict — and an empty
// `jobs` is legitimate: the guard's whole question is array-ness, a run with
// no job rows answers it, and the job-presence check below is what has an
// opinion about how many. A guard tightened from "is an array" onto
// truthiness or length would refuse it, and refusing a working invocation
// costs more than any diagnostic above gains. The verdict it must reach is
// not-green, by that job-presence check rather than by the shape check —
// which is also where the word "absent" belongs: about a job expected and
// missing from the run, never about a key gh did send.
test("run view whose jobs is an empty array is accepted — a verdict, never a shape refusal", () => {
  const r = run([], {
    repoFiles: { ".github/workflows/ci.yml": CI_WORKFLOW },
    runView: JSON.stringify({ jobs: [], attempt: 1, status: "completed", conclusion: "success", headSha: PR_HEAD }),
  });
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.equal(r.payload.verdict, "not-green");
  assert.doesNotMatch(r.stderr, /not the expected shape/);
  assert.match(r.stderr, /expected jobs absent from the run: check/);
});

test("a job entry in the run view is null: exit 2, never the crash reading j.name off null", () => {
  const r = run([], {
    repoFiles: { ".github/workflows/ci.yml": CI_WORKFLOW },
    runView: JSON.stringify({ jobs: [null], attempt: 1, status: "completed", conclusion: "success", headSha: PR_HEAD }),
  });
  assert.equal(r.status, 2, r.stdout + r.stderr);
  assert.match(r.stderr, /job entry 0 is not an object/);
});

// The refusal names a POSITION, and a fixture whose malformed element sits
// first is satisfied by a guard that only answers "is one of them bad". Each
// site carries a well-formed element ahead of the bad one so the reported
// index has to be derived rather than guessed. Nothing reads the index today;
// it is the diagnostic a human gets for a reply gh really sent, so being wrong
// about which element was malformed sends them to the wrong one.
test("a run list row after a well-formed one is malformed: the refusal names that row's position", () => {
  const [current] = JSON.parse(RUN_LIST);
  const r = run([], {
    repoFiles: { ".github/workflows/ci.yml": CI_WORKFLOW },
    runList: JSON.stringify([current, null]),
  });
  assert.equal(r.status, 2, r.stdout + r.stderr);
  assert.match(r.stderr, /run list row 1 is not an object/);
});

test("a job entry after a well-formed one is malformed: the refusal names that entry's position", () => {
  const view = JSON.parse(RUN_VIEW);
  const r = run([], {
    repoFiles: { ".github/workflows/ci.yml": CI_WORKFLOW },
    runView: JSON.stringify({ ...view, jobs: [...view.jobs, null] }),
  });
  assert.equal(r.status, 2, r.stdout + r.stderr);
  assert.match(r.stderr, /job entry 1 is not an object/);
});

// The direction these guards get wrong on their own: what they wrongly REFUSE.
// Every fixture above is malformed by construction, so none of them can show
// that a well-formed reply carrying more than one row still reaches a verdict
// — and more than one row is the shape gh returns for any branch with a run
// history, the normal case rather than an edge one. A guard tightened past it
// refuses a working invocation, which costs more than the diagnostic above.
test("a run list whose rows are all well-formed still reaches a verdict, superseded rows included", () => {
  const [current] = JSON.parse(RUN_LIST);
  const r = run([], {
    repoFiles: { ".github/workflows/ci.yml": CI_WORKFLOW },
    runList: JSON.stringify([
      { ...current, databaseId: 2, headSha: "0000000", createdAt: "2025-12-31T00:00:00Z" },
      current,
    ]),
  });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(r.payload.verdict, "green");
});

// isObject is the whole refusal at the row and job level, so each of its
// clauses is load-bearing alone — at both sites, which take the same two shapes
// here. Every other malformed row and job fixture in this file is `null`, which
// the null clause already refuses on its own; an array and a scalar are what
// separate the other two clauses from decoration. Both degrade quietly rather
// than crashing, which is why they need pinning: either one yields `undefined`
// for every field read off it, so the run reports runs and jobs it never saw
// instead of refusing the reply.
for (const [what, malformed] of [
  ["an array", []],
  ["a scalar", "check"],
]) {
  test(`a job entry that is ${what}: exit 2, never read as a job with no fields`, () => {
    const r = run([], {
      repoFiles: { ".github/workflows/ci.yml": CI_WORKFLOW },
      runView: JSON.stringify({ jobs: [malformed], attempt: 1, status: "completed", conclusion: "success", headSha: PR_HEAD }),
    });
    assert.equal(r.status, 2, r.stdout + r.stderr);
    assert.match(r.stderr, /job entry 0 is not an object/);
  });

  test(`a run list row that is ${what}: exit 2, never read as a run with no fields`, () => {
    const r = run([], {
      repoFiles: { ".github/workflows/ci.yml": CI_WORKFLOW },
      runList: JSON.stringify([malformed]),
    });
    assert.equal(r.status, 2, r.stdout + r.stderr);
    assert.match(r.stderr, /run list row 0 is not an object/);
  });
}

// The false-positive class the guard must NOT create: an in-progress job's
// `conclusion` is legitimately `null`, not a missing/wrong-shaped field. If
// the shape check validated field types instead of just object-ness, this
// well-formed reply would itself start being refused.
test("in-progress job with conclusion:null is accepted — not refused as malformed shape", () => {
  const r = run([], {
    repoFiles: { ".github/workflows/ci.yml": CI_WORKFLOW },
    runView: JSON.stringify({
      jobs: [{ name: "check", status: "in_progress", conclusion: null }],
      attempt: 1,
      status: "in_progress",
      conclusion: null,
      headSha: PR_HEAD,
    }),
  });
  assert.equal(r.status, 1, r.stdout + r.stderr); // not-green (still running) — never exit 2
  assert.equal(r.payload.verdict, "not-green");
  assert.doesNotMatch(r.stderr, /not the expected shape/);
});

// #365's other half. The sweep refuses any `--` token not in this script's
// known set, so a name missing from that set refuses an invocation this script
// accepts — "worse than the bug" by the ticket's own words. Measured, dropping
// `base` or `workflow` reddens THIS test and nothing else; the other four names
// also redden tests above, which happen to pass them.
//
// So: every flag ci-state.mjs accepts, in ONE green run. --workflow-file is the
// one that would not otherwise be here, because its value is first needed far
// below the sweep, where the workflow trees are read — the sweep needs the
// NAME, and a set built by reading down to the first gh call would miss it.
//
// A repo-relative path: the script reads it at the PR's head and base
// commits, which run() serves from the same files.
test("every flag ci-state.mjs accepts survives the unknown-flag sweep in one invocation", () => {
  const r = run(["--base", "main", "--workflow-file", ".github/workflows/ci.yml", "--declare-no-ci", "--quiet"], {
    repoFiles: { ".github/workflows/ci.yml": CI_WORKFLOW },
  });
  assert.equal(r.status, 0, `a working invocation was refused: ${r.stderr}`);
  // Live, not subsumed by the status assertion above: the behind-count block
  // TOLERATES its child — tryRun() swallows the failure and returns null
  // while execFileSync has already forwarded the child's stderr — so a child
  // refusing a flag lands here at exit 0 with `behind` silently null.
  assert.doesNotMatch(r.stderr, /unknown (flag|option)/);
  assert.equal(r.payload.verdict, "green");
});

// --- #262: a quota refusal is a distinguishable cause, not a generic failure -
// Every `gh` read failure landed on one arm that reported the exit code and
// nothing a caller could act on — an exhausted REST quota, a repo that cannot
// be resolved and a revoked token were one undifferentiated cause. The correct
// responses differ: a quota refusal recovers on its own and is worth re-probing
// shortly, the others need someone to look, so the cause is named in the
// PAYLOAD. That is where the fleet's gates read this script — `merge-gate.mjs`
// gates every merge on the payload's own fields, and an empty payload, which is
// all this arm produced, is `ci-unreadable` there: a probe that could not look,
// never a reading about the PR.
//
// No test reached this arm before: every other exit-2 case here dies in
// workflow discovery or in a shape check, never in the subprocess failure path.
// `$GH_FAIL_MSG` is what makes the two causes drivable, and the pair below is
// the point — either test alone passes a script that ignores the cause entirely.

// The quota refusal as `gh` actually words it, wrapping the REST body.
const RATE_LIMIT_STDERR =
  "couldn't fetch workflows for feigi/claude-config: HTTP 403: API rate limit exceeded for user ID 1234.";
// A failure that is NOT a quota refusal and never recovers by waiting.
const MISSING_REPO_STDERR = "could not resolve to a Repository with the name 'feigi/nope'";

const ghFailure = (ghFailMsg) =>
  run([], { repoFiles: { ".github/workflows/ci.yml": CI_WORKFLOW }, runList: null, ghFailMsg });

test("a rate-limited gh read names the quota as its cause in the payload, at the unchanged exit 2", () => {
  const r = ghFailure(RATE_LIMIT_STDERR);
  assert.equal(r.status, 2, r.stdout + r.stderr);
  assert.ok(r.payload, "a quota refusal must emit a payload — the cause is unreadable to a gate that only sees stderr");
  assert.equal(r.payload.verdict, "rate-limited");
  assert.match(r.payload.reasons.join("; "), /rate limit/i);
  // `pr` is the payload's only identifying field, and the fleet polls this
  // script for several PRs at once — an outage attributed to the wrong one, or
  // carrying a string where every other payload here carries a number, is
  // indistinguishable from a correct report at the point a caller reads it.
  // assert/strict, so this pins the type as well as the value.
  assert.equal(r.payload.pr, 42);
  // The refused query, not merely that a quota was mentioned: the PR read is
  // GraphQL and `run list`/`run view` are REST, so which one was refused is
  // what separates an exhausted REST quota from a token or repo problem. The
  // fixture refuses `run list` — keep this literal in step with it.
  assert.match(r.payload.reasons.join("; "), /gh run list/);
});

// GitHub's older spelling of the same self-clearing secondary limit, still
// emitted by a GHE Server predating the rename. Without this the alternation in
// RATE_LIMITED is unpinned: dropping it leaves every test above green, because
// they all drive the current wording.
const LEGACY_ABUSE_STDERR =
  "HTTP 403: You have triggered an abuse detection mechanism. Please wait a few minutes before you try again.";

test("the pre-rename secondary-limit wording is read as a quota refusal too", () => {
  const r = ghFailure(LEGACY_ABUSE_STDERR);
  assert.equal(r.status, 2, r.stdout + r.stderr);
  assert.ok(r.payload, "the abuse-detection spelling is the same self-clearing limit under its old name");
  assert.equal(r.payload.verdict, "rate-limited");
});

// The bound on that alternation: `abuse` alone appears in refusals no wait
// clears, so matching the short form would tell a caller to re-probe a
// repository that has been disabled outright.
const DISABLED_REPO_STDERR =
  "HTTP 403: Repository access blocked. This repository has been disabled for abuse of GitHub's terms of service.";

test("a repository disabled for abuse is NOT a quota refusal", () => {
  const r = ghFailure(DISABLED_REPO_STDERR);
  assert.equal(r.status, 2, r.stdout + r.stderr);
  assert.equal(r.payload, null, "a permanent block must not be reported as an outage that clears on its own");
});

test("a gh read failing for any other reason reports exactly as it did before: exit 2, no payload", () => {
  const r = ghFailure(MISSING_REPO_STDERR);
  assert.equal(r.status, 2, r.stdout + r.stderr);
  assert.equal(r.payload, null, "only a quota refusal earns a payload; every other cause is unchanged");
  assert.match(r.stderr, /gh failed/);
});

// The outage payload must not be mistaken for a reading. A quota refusal is a
// probe that could not look, so it reports no CI state at all. Emitting these
// as nulls or empty arrays would let unobserved state read as observed: an
// empty `missing` says "nothing is missing", which is a reading, where an
// absent one is what `merge-gate.mjs`, which gates every merge on this
// payload's own fields, reads as a probe that could not look rather than as
// observed state.
test("the outage payload reports no CI state it could not observe", () => {
  const r = ghFailure(RATE_LIMIT_STDERR);
  for (const field of ["runs", "selector", "jobs", "missing", "dropped"]) {
    assert.ok(
      !(field in r.payload),
      `a probe that never read CI must not report \`${field}\`, and the payload reads ${JSON.stringify(r.payload)}`,
    );
  }
});

// #927: `jobs`/`missing` used to ship as `[]` on the no-ci arm too — module
// scope initialises `const jobs = []`/`const missing = []` and the no-ci branch
// never reaches the run-binding code that pushes to them, so every no-ci
// payload carried them empty. An empty `missing` is a READING — "nothing is
// missing" — and no-ci never took a reading: there was no workflow file to
// derive an expected-job set from, let alone a run to check it against.
// `emitRateLimited()` above already answers the identical "nothing was read"
// question by omitting `jobs`/`missing` rather than shipping them empty —
// covered by "the outage payload reports no CI state it could not observe"
// above, which this test does not duplicate — and this pins that the no-ci
// arm now answers it the same way.
test("a payload for a question never asked — no-ci — omits `jobs`/`missing` rather than shipping them empty", () => {
  const noCi = run([]);
  assert.equal(noCi.status, 1, noCi.stdout + noCi.stderr);
  assert.equal(noCi.payload.verdict, "no-ci");

  for (const field of ["jobs", "missing", "dropped"]) {
    assert.ok(
      !(field in noCi.payload),
      `no-ci never binds a run, so \`${field}\` must be absent, not an empty array — and the payload reads ${JSON.stringify(noCi.payload)}`,
    );
  }
});

// The declared-away flip only moves the exit code (#111) — it must not start
// shipping `jobs`/`missing` back in, since `--declare-no-ci` still never binds
// a run for this script to read either field from.
test("no CI + --declare-no-ci: `jobs`/`missing` stay absent — the flag changes the gate, not what was read", () => {
  const r = run(["--declare-no-ci"]);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  for (const field of ["jobs", "missing", "dropped"]) {
    assert.ok(!(field in r.payload), `\`${field}\` must stay absent under --declare-no-ci too — got ${JSON.stringify(r.payload)}`);
  }
});

// #890: the same one-line/one-terminator contract the verdict payload is held to
// below, at the other call site that writes a payload to stdout. writeAll() appends
// no newline of its own, so each site supplies its own: supplying none runs this
// payload together with whatever the caller polling a rate-limited PR prints
// next, and supplying two ends the output early for a reader that treats a blank
// line as the end of it. Both were green here before this assertion — the
// quota-refusal tests above all read `payload`, and the harness parses that from
// a TRIMMED stdout, so every one of them is blind to the terminator by
// construction.
//
// Compared against a re-serialisation of the payload this very run emitted
// rather than against a literal copy of it, which is what keeps the assertion
// about the terminator alone: rewording a reason, or adding a field, changes
// both sides together and stays green, while any change to the trailing bytes
// reds. A literal would instead have to be re-typed every time the refusal text
// moved, and would red for the wrong reason when it was.
test("the rate-limited payload is emitted byte for byte too: one line, one trailing newline", () => {
  const r = ghFailure(RATE_LIMIT_STDERR);
  assert.equal(r.status, 2, r.stdout + r.stderr);
  assert.equal(r.stdout, `${JSON.stringify(r.payload)}\n`);
});

// The CI watcher and `fleet-event.mjs ci` print the last non-empty stderr line
// as why a reading is unusable, so that line has to name the cause.
const lastLine = (r) => r.stderr.trim().split("\n").at(-1);

test("a quota refusal's last stderr line names the quota, whichever read was refused", () => {
  const list = ghFailure(RATE_LIMIT_STDERR);
  assert.equal(lastLine(list), "ci-state: gh run list was refused by the GitHub API rate limit");
  const view = run([], { repoView: null, ghFailMsg: RATE_LIMIT_STDERR });
  assert.equal(view.payload.verdict, "rate-limited");
  assert.equal(lastLine(view), "ci-state: gh repo view was refused by the GitHub API rate limit");
});

test("a multi-line non-JSON reply is refused on a last line that names the read and holds none of the body", () => {
  const html = "<html>\n<body>ray 52606</body>\n</html>\n";
  const r = run([], { repoFiles: { ".github/workflows/ci.yml": CI_WORKFLOW }, runList: html });
  assert.equal(r.status, 2, r.stdout + r.stderr);
  assert.equal(lastLine(r), "ci-state: gh run list returned no JSON");
  assert.match(r.stderr, /ray 52606/, "the body is still on stderr");
});

test("an uncaught error ends stderr on its own message, at the exit 1 Node gives a crash", () => {
  // ci-state calls Object.entries on its way to the PR read, so a preload that
  // breaks it is an error no refusal catches.
  const crash = 'Object.entries = () => { throw new TypeError("two\\nlines"); };';
  const r = run([], {
    repoFiles: { ".github/workflows/ci.yml": CI_WORKFLOW },
    spawnEnv: { NODE_OPTIONS: `--import=data:text/javascript,${encodeURIComponent(crash)}` },
  });
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.equal(lastLine(r), "ci-state: crashed — TypeError: two lines");
});

// --- #840: a non-numeric --pr must refuse, never ship an unnamed payload -----
// `--pr` was validated for truthiness alone, so `--pr abc` reached both payload
// sites. Each builds `pr: Number(pr)`, and `JSON.stringify(NaN)` is `null` — the
// normal path shipped a payload with no identifying field at exit 0 under
// `verdict: "green"`, the verdict the fleet gates on.
//
// The gh receipt below is the load-bearing assertion, not decoration. Exit 2, an
// empty stdout and a matching stderr line are each reproducible by a LATER
// guard: downgrade this one to a warning and the script runs on, gh fails, and
// die() reproduces all three while the warning still sits in stderr. Only a
// refusal reached BEFORE the first query can show gh was never asked, so the
// receipt is what pins fatality and the other three merely describe the refusal.
//
// `prView: null` is what keeps that argument true, and is not tidiness. Under
// the green fixture the downgraded guard reaches a gh that ANSWERS, so the run
// gets further than the refusal it is being compared against and diverges on
// its exit code first — the assertion that reds is the status one, and the
// receipt is never what caught it. A gh that fails when reached is what makes
// exit 2, an empty stdout and a matching stderr line reproducible by the later
// guard too, leaving the receipt as the only assertion that separates them.
//
// The stub also keeps a regressed guard off this repo's live GitHub data —
// arg.test.mjs's own stubGhBin() gives the same two jobs, for the same shape of
// guard.
test("a non-numeric --pr refuses before any query, rather than reporting `pr: null`", () => {
  const r = run([], { pr: "abc", prView: null });
  assert.equal(r.status, 2, r.stdout + r.stderr);
  assert.match(r.stderr, /--pr needs a number/);
  assert.equal(r.stdout.trim(), "", `a refusal ships no payload, and stdout reads ${r.stdout}`);
  assert.equal(r.log, "", `the refusal must land before the first gh read, and gh was asked: ${r.log}`);
});

// Both anchors, separately. A guard that loses `$` still matches "42x" on its
// digit prefix, and one that loses `^` still matches "x42" on its digit suffix,
// so each value refuses only while its own anchor is present and neither mutant
// survives the pair. What a surviving mutant lets through is this block's whole
// defect back: Number("42x") is NaN, the payload's only identifying field
// serializes to null, and the PR read would build `refs/pull/42x/head` out of it — the
// ambiguity the digits-only shape is chosen to forfeit against. Every other
// --pr this suite feeds the guard is all digits or none, and both mutants agree
// with the real guard on those.
for (const pr of ["42x", "x42"]) {
  test(`a --pr mixing digits with non-digits refuses as \`abc\` does: ${pr}`, () => {
    const r = run([], { pr, prView: null });
    assert.equal(r.status, 2, r.stdout + r.stderr);
    assert.match(r.stderr, /--pr needs a number/);
    assert.equal(r.stdout.trim(), "", `a refusal ships no payload, and stdout reads ${r.stdout}`);
    assert.equal(r.log, "", `the refusal must land before the first gh read, and gh was asked: ${r.log}`);
  });
}

// The direction a new guard gets wrong on its own: what it wrongly REFUSES. A
// suite that only feeds it invalid input pins nothing about the callers it must
// keep working. board.mjs's runCiState() sends `String(pr)` off a numeric board
// record, which is exactly the digits this harness defaults to — so a guard
// tightened past them refuses a working invocation, the outcome #365's own AC
// calls worse than the bug being fixed.
//
// assert/strict pins the TYPE as well as the value: `pr` reading back as the
// string "42" would satisfy a loose check while breaking every consumer that
// keys on a number, and reading back as `null` is the defect itself. Nothing
// else covers the normal-path payload's `pr` — the sibling assertion in the
// quota section covers the outage payload's.
test("the numeric shape board.mjs sends is accepted, and the payload names its PR", () => {
  const r = run([], { repoFiles: { ".github/workflows/ci.yml": CI_WORKFLOW } });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(r.payload.verdict, "green");
  assert.equal(r.payload.pr, 42);
});

// `--pr 0` is the row the `=== null` absence check exists for, and the one a
// later "simplification" back to `!pr` silently breaks: numArg() returns a
// NUMBER, so `!pr` is true for a zero the caller plainly GAVE, and this file's
// own usage die above would then answer it with "--pr is required" instead of
// letting gh answer as no such PR. Companion to arg.test.mjs's identical row
// for diff-stats.mjs, which had this row first.
//
// `strictEqual`, same reason as the "42" test above: a payload reading `pr`
// back as the string "0" would satisfy a loose check while breaking every
// consumer that keys on a number.
test("#878: `--pr 0` reaches gh rather than drawing the usage line for an absent flag", () => {
  const r = run([], { pr: "0", repoFiles: { ".github/workflows/ci.yml": CI_WORKFLOW } });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.doesNotMatch(r.stderr, /usage:/, `--pr 0 was answered as an absent flag: ${r.stderr}`);
  assert.equal(r.payload.verdict, "green");
  assert.strictEqual(r.payload.pr, 0, `a zero PR must survive to the payload as 0: ${JSON.stringify(r.payload)}`);
});

// What the new guard's PLACEMENT could newly break. It sits below the usage die
// on purpose: RegExp.test coerces a null argument to the string "null", so a
// guard merged into that die — or hoisted above it — answers an omitted --pr
// with a complaint about a number and never prints the usage line at all. Both
// spellings exit 2, so the exit code cannot tell them apart.
test("--pr omitted still answers with the usage line, not the numeric complaint", () => {
  const r = run([], { pr: null, prView: null });
  assert.equal(r.status, 2, r.stdout + r.stderr);
  assert.match(r.stderr, /usage: ci-state\.mjs --pr <number>/);
  assert.doesNotMatch(r.stderr, /needs a number/, "an omitted --pr is a different mistake from a malformed one");
  assert.equal(r.log, "", `a usage refusal must also precede any gh read, and gh was asked: ${r.log}`);
});

// --- The verdict payload has to survive a pipe ------------------------------
// `console.log` + `process.exit()` loses whatever is still queued: on a pipe the
// stdout write is asynchronous, the kernel accepts one buffer's worth
// synchronously, and process.exit() discards the remainder rather than draining
// it. The payload is then cut mid-JSON while the exit code arrives intact, so a
// caller that reads the code sees a normal verdict and a caller that parses
// stdout gets nothing it can use. emitRateLimited() already writes its payload
// with writeSync for this reason; these tests hold the verdict payload to the
// same standard.
//
// The mode under test is a stream the parent drains as the child writes, which
// a file is not: the same payload reaches a file fd whole and is cut on
// spawnSync's default stdio (measured), which is why these can reuse run() — a
// harness that captured stdout to a file would pass whether or not the script
// was ever fixed. That default stdio is not a FIFO but a Unix-domain SOCKET, on
// darwin and Linux alike (#1730, fstat: isSocket() on fds 1 and 2). It starts
// out blocking, and Node puts it in O_NONBLOCK once it opens a stream on it
// (Linux /proc/self/fdinfo): console.log does that to fd 1, and fd 2 has been
// through it by the time the verdict line is written, quiet or verbose.
//
// How far past "one buffer" a fixture has to reach is what that socket takes
// in ONE non-blocking write, and that is not 64 KiB everywhere. Measured for
// #1730 on 2026-09-24 with #1722's harness — a spawnSync child opens the fd's
// stream, then makes one writeSync of N bytes — 200 trials per N per fd, Linux
// being node:26-slim under Docker:
//
//   darwin  65,536 bytes, every time.
//   Linux   N up to 146,176 went through whole every time, on both fds. Past
//           it the first write took exactly 146,176 at the minimum and the
//           median of every N tried, up to 2 MiB — yet it also took the WHOLE
//           N some of the time, at every N: fd 2 took all of 146,177 38/200,
//           all of 200,000 4/200, all of 1 MiB 1/200.
//
// So Linux has a floor and no ceiling. The parent drains the socket while the
// write is still in the kernel, and a write that races a quick enough reader
// goes through whole at any size. #1722's 584,704 was the largest first write
// in its sample, not a bound.
//
// These tests used to size themselves past 65,536 alone, and on Linux that
// proved nothing. Against the regressions two of them exist to catch — the
// payload back on console.log + process.exit, the stderr line back on one bare
// writeSync — the 131,323-byte payload and 131,165-byte line they built went
// out whole 200/200 times, so on Linux both passed the very defect they are
// named for while their `> 65536` guards held. The green payload, 317,606
// bytes, caught it 198/200.
//
// What the guards compare against is that floor: a payload at or under it goes
// out in one write on Linux however the script writes it, so the test cannot
// fail there, and it covers darwin's 65,536 too. It is measured rather than
// derived from the fixture sizes below, which is what lets it catch the
// fixture itself: the pre-#1730 one fails it, on darwin as well. A guard
// against the constant a fixture is built from can never fail, and
// arg.test.mjs's was exactly that until #1722.
const LINUX_FIRST_WRITE_BYTES = 146_176;

// The fixture size is the other half, chosen from how often each regression
// still got through at each size on Linux — not from the floor, and not on
// "bigger is safer", which the runs refuted. Interleaved, 200 runs per size
// per regression: the bare writeSync got the stderr line through whole 15
// times at 2 MiB, against 0–1 from 292,352 to 1 MiB, with short first writes
// at 2 MiB as large as 2,046,464; console.log got the payload through twice at
// 292,352 and never from 584,704 up. 1 MiB is where both were lowest. A single
// write is still unbounded — the race above — so on Linux these tests catch a
// regression with high probability, not certainty; darwin, whose first write
// is always 65,536, catches it every time.
const SHORT_WRITE_BYTES = 1024 * 1024;

const jobId = (i) => `generated-job-${String(i).padStart(6, "0")}-padding-padding`;

// Derived rather than written as a literal number of jobs: the property that
// matters is "past SHORT_WRITE_BYTES", and a hardcoded count silently stops
// clearing it the moment the id shape or the payload's other fields change. The
// ids are shaped the way expectedJobs() derives them, and carry no job-level
// `name:`, so each one is reported under its key.
function jobsClearingShortWrite() {
  const ids = [];
  for (let joined = 0; joined <= SHORT_WRITE_BYTES; ) {
    const id = jobId(ids.length);
    ids.push(id);
    joined += id.length + ", ".length; // how the absent-jobs reason joins them
  }
  return ids;
}

const workflowWithJobs = (ids) =>
  `name: CI\non: [pull_request]\njobs:\n${ids.map((id) => `  ${id}:\n    runs-on: ubuntu-latest\n    steps:\n      - run: echo hi\n`).join("")}`;

const succeededJob = (name) => ({ name, status: "completed", conclusion: "success" });

const runViewAllSucceeded = (ids) =>
  JSON.stringify({
    jobs: ids.map(succeededJob),
    attempt: 1,
    status: "completed",
    conclusion: "success",
    headSha: PR_HEAD,
  });

// The green fixture cannot follow the other two to SHORT_WRITE_BYTES. Its jobs
// arrive through `gh run view`, which ci-state.mjs reads with execFileSync's
// default 1 MiB maxBuffer — one job past it and the read dies ENOBUFS, and the
// script exits 2 with no verdict at all (measured: 11,397 jobs). So it carries
// as many jobs as one run-view reply holds, and since the payload echoes the
// same jobs back, that lands it at 1 MiB as well, by a different road.
const GH_READ_BYTES = 1024 * 1024;
function jobsFillingOneGhRead() {
  const ids = [];
  // One comma counted per job, one more than the reply carries: errs under.
  for (let bytes = runViewAllSucceeded([]).length; ; ) {
    const id = jobId(ids.length);
    bytes += JSON.stringify(succeededJob(id)).length + ",".length;
    if (bytes > GH_READ_BYTES) return ids;
    ids.push(id);
  }
}

// --quiet is the mode the controller's CI Monitor polls in, and it drops `jobs`
// and `missing` — so this also pins that the payload still outgrows one write
// on the hot path, through `reasons` alone, where the absent-job reason names
// every job it could not find.
test("a not-green verdict payload too large for one non-blocking write reaches the caller whole", () => {
  const ids = jobsClearingShortWrite();
  const r = run(["--quiet"], {
    repoFiles: { ".github/workflows/ci.yml": workflowWithJobs(ids) },
    tolerateUnparsedStdout: true,
  });
  let payload;
  try {
    payload = JSON.parse(r.stdout);
  } catch (e) {
    assert.fail(`verdict payload did not survive the pipe: ${r.stdout.length} bytes, ${e.message}`);
  }
  assert.ok(
    r.stdout.length > LINUX_FIRST_WRITE_BYTES,
    `fixture no longer outgrows one write on Linux (${r.stdout.length} bytes, floor ${LINUX_FIRST_WRITE_BYTES}), so on Linux this test would pass without proving anything`,
  );
  assert.equal(payload.verdict, "not-green");
  assert.equal(r.status, 1, r.stderr);
});

// The other direction, and the one a fix for the above can newly break. writeSync
// throws where console.log swallows — on a saturated non-blocking pipe it raises
// EAGAIN — and an uncaught throw here would skip the exit call entirely, dropping
// the process to exit 1: the code this script reserves for not-green. A green PR
// would then be reported as failing CI, which is worse than the truncation being
// fixed. Green is also the only verdict that can carry a large payload without
// `reasons`, so this is what exercises the write with `jobs` doing the growing.
//
// That throw needs fd 1 non-blocking, and on run()'s default stdio it never
// is. The script opens no stream on fd 1, so the payload write blocks until
// the reader has taken all of it and cannot raise EAGAIN (measured: 1 MiB in
// one writeSync, 0/100 EAGAIN on darwin and on Linux). A Node caller passing
// its own non-blocking stdout through changes nothing: the child still took
// the whole MiB in one write, 20/20 on both. So without nonBlockingStdout,
// deleting writeAll()'s EAGAIN catch left this test green every time, 20/20 on
// darwin and 50/50 on Linux, while the other two --quiet tests here, the
// not-green payload above and the stderr line below, went red through the
// verdict line on fd 2.
//
// nonBlockingStdout opens the stream, and then this payload write meets EAGAIN
// on its own. With the catch deleted it throws there: red 20/20 on darwin,
// where the sampled runs exited 1 with the payload cut at 65,536 bytes. On
// Linux fd 1 is non-blocking at that write too (fdinfo, 30/30), but the 1 MiB
// usually goes out whole anyway, the no-ceiling race above, so this test caught
// the same mutant only 19/150 times there. On Linux the two fd 2 tests are what
// catch it, 50/50 each.
test("a green verdict payload too large for one non-blocking write still exits 0, gate not inverted", () => {
  const ids = jobsFillingOneGhRead();
  const r = run([], {
    repoFiles: { ".github/workflows/ci.yml": workflowWithJobs(ids) },
    runView: runViewAllSucceeded(ids),
    nonBlockingStdout: true,
    tolerateUnparsedStdout: true,
  });
  let payload;
  try {
    payload = JSON.parse(r.stdout);
  } catch (e) {
    assert.fail(`verdict payload did not survive the pipe: ${r.stdout.length} bytes, ${e.message}`);
  }
  assert.ok(
    r.stdout.length > LINUX_FIRST_WRITE_BYTES,
    `fixture no longer outgrows one write on Linux (${r.stdout.length} bytes, floor ${LINUX_FIRST_WRITE_BYTES}), so on Linux this test would pass without proving anything`,
  );
  assert.equal(payload.verdict, "green");
  assert.equal(r.status, 0, r.stderr);
});

// What the write must NOT change on every payload that was never at risk. console.log
// appends exactly one newline and writeSync appends none of its own, so the
// replacement has to supply it — supplying none concatenates the payload with
// whatever a caller prints next, and supplying two breaks a reader that treats a
// blank line as end of output. Pinned as exact bytes rather than "parses", which
// all three spellings would satisfy.
test("a payload that never reaches the buffer is emitted byte for byte as before: one line, one trailing newline", () => {
  const r = run([], { repoFiles: { ".github/workflows/ci.yml": CI_WORKFLOW } });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, `${JSON.stringify(r.payload)}\n`);
});

// The guard writeAll() puts around its write is what arg.mjs calls not
// optional, and until here nothing in this repo EXECUTED it from this script:
// deleting the try/catch outright and running this file, and then the whole
// fleet suite, left both green (measured). The two tests above prove a
// SUCCESSFUL oversized write survives; neither makes the write fail, so the
// mechanism was pinned by prose alone. arg.test.mjs pins the same guard from
// die()'s side — and since #1549 it is literally the same code, which is why
// this test stays: it is the only one that executes it through THIS script's
// exit-code contract.
//
// The failure is forced deterministically rather than by racing a reader: the
// child's stdout is /dev/null opened READ-only, so the first writeSync raises
// EBADF. A different errno from the EAGAIN in the field, and the same and only
// thing writeAll() promises about either — the message may be lost, the exit code
// may not.
//
// Green is the discriminating verdict, and the only one that discriminates: with
// the guard, the payload is lost and exit 0 still lands; without it the EBADF
// propagates, skips the process.exit() the tail is about to make, and Node falls
// through to its default exit 1 — a green PR reported to the fleet's merge gate
// as failing CI. That is the #299/#328 inversion itself, reproduced without the
// race, so this discriminates on a machine where EAGAIN never fires. Measured
// both ways: guarded exit 0, guard removed exit 1.
test("the verdict write keeps the green exit code when it throws — the guard executed, not lifted", () => {
  const r = run([], { repoFiles: { ".github/workflows/ci.yml": CI_WORKFLOW }, readOnlyStdout: true });
  assert.equal(r.status, 0, `exit ${r.status}: the verdict write threw and took the green verdict with it`);
});

// The verdict SUMMARY goes to fd 2, and fd 2 already has a Node stream open on
// it by then — vlog's console.error, or under --quiet the git stderr
// execFileSync forwards — which is what puts it in O_NONBLOCK. A
// non-blocking write to a full pipe SHORT-WRITES: it returns the count it
// managed and throws nothing, so the catch above never fires and nothing is
// logged. Measured against this same fixture before the write loop consumed that
// value: the line arrived cut at one buffer with its trailing newline gone, in
// this quiet mode and in the verbose one, while stdout and the exit code came
// through untouched — the one channel the tests above cannot speak for.
//
// Completeness is asserted by CONTENT, before the size guard rather than after.
// The absent-job reason ends with the last id it joined, so a cut line simply
// does not end with it; a truncated line is also one first write long — 65,535
// bytes on darwin, most often 146,175 on Linux (measured, #1730) — which would
// fail the size guard and blame the fixture for a defect in the script. Ordered
// this way each failure names its own cause.
test("the verdict line on stderr, too large for one non-blocking write, survives with its reasons whole", () => {
  const ids = jobsClearingShortWrite();
  const r = run(["--quiet"], {
    repoFiles: { ".github/workflows/ci.yml": workflowWithJobs(ids) },
    tolerateUnparsedStdout: true,
  });
  const line = r.stderr.split("\n").find((l) => l.includes("verdict="));
  assert.ok(line, `no verdict line on stderr at all, in ${r.stderr.length} bytes`);
  assert.ok(
    line.endsWith(ids[ids.length - 1]),
    `verdict line cut mid-reason at ${Buffer.byteLength(line)} bytes: it does not reach the last job it names`,
  );
  assert.ok(
    Buffer.byteLength(line) > LINUX_FIRST_WRITE_BYTES,
    `fixture no longer outgrows one write on Linux on stderr (${Buffer.byteLength(line)} bytes, floor ${LINUX_FIRST_WRITE_BYTES}), so on Linux this test would pass without proving anything`,
  );
  assert.equal(r.status, 1, "the exit code must survive the write it follows");
});

// #901: the verdict summary is the writeAll() call site on fd 2, and the
// terminator contract already held at the payload sites on stdout was never
// pinned here. writeAll() appends no newline of its own, so each call site
// supplies its own: supplying none runs this line together with whatever the
// caller prints next, and supplying an extra ends the output early for a
// reader that treats a blank line as the end of it.
//
// The completeness assertion covering this same line cannot stand in for that.
// It locates the line by splitting stderr on "\n", and splitting on the
// terminator is what discards it — every segment that yields is the content
// BETWEEN newlines, so no wording of an assertion over that segment can see
// whether the line was terminated at all. Measured before this test existed:
// dropping the trailing newline left this file green.
//
// fd 2 also carries the vlog trace stream and gh's own forwarded stderr, so it
// has no single expected byte string and the whole-stream equality the stdout
// pins use has no equivalent here. This isolates the line instead — it locates
// the summary by the verdict and reasons THIS run reported, then reads the
// bytes on either side of it. Deriving the expected text from the emitted
// payload rather than from a literal copy is what keeps the assertions about
// the newlines alone: rewording a reason or adding a payload field moves both
// sides together and stays green, as does rewording any trace.
//
// The LEADING newline is insurance for forwarded child stderr still draining
// through the async stream without having ended its line — arg.mjs's die()
// documents the same shape for the same reason. That RACE is what does not
// reproduce here: the text before the summary has already ended its own line,
// in this fixture a vlog trace. The BYTE is another matter — against already-ended
// text the leading newline leaves a blank line and dropping it leaves none —
// so it is pinned below, doubled as well as missing. What that leaves
// untested is the mid-line landing the newline exists to prevent, not the
// newline itself.
test("the verdict summary on stderr carries exactly one newline of its own on each side", () => {
  const r = run([]);
  assert.ok(
    r.payload.reasons.length,
    "fixture no longer produces a reason, so the summary derived below would carry an em dash the script omits when reasons is empty, and this test would fail on the lookup rather than on the terminator",
  );
  const summary = `ci-state: verdict=${r.payload.verdict} — ${r.payload.reasons.join("; ")}`;
  const at = r.stderr.indexOf(summary);
  assert.ok(at >= 0, `the verdict summary is not on stderr as emitted, in ${JSON.stringify(r.stderr)}`);
  const before = r.stderr.slice(0, at);
  assert.equal(
    before.match(/\n*$/)[0].length,
    2,
    `the summary's own leading newline must leave exactly one blank line after the already-ended text before it, which runs ${JSON.stringify(before.slice(-40))}`,
  );
  const after = r.stderr.slice(at + summary.length);
  assert.ok(
    after.startsWith("\n"),
    `the verdict summary is unterminated: it runs straight into ${JSON.stringify(after.slice(0, 40))}`,
  );
  assert.ok(
    !after.startsWith("\n\n"),
    "the verdict summary's terminator is doubled, ending the stream early for a reader that stops at a blank line",
  );
});

// The shape pin. The test above executes the guard, and this one pins that the
// write still goes through the SHARED loop — the two are independent: a body
// that catches faithfully and still calls writeSync once satisfies the
// behavioural test and reintroduces the short write, because a short write
// never throws.
//
// #1549: this file used to pin its own copy of that loop, with a regex
// differing from candidates.test.mjs's and staleness.test.mjs's only in head
// line, Buffer.from argument and fd. Three near-copies pinning three
// hand-mirrored loops is exactly what that ticket removed — the loop's shape,
// its EAGAIN cap and its short-write resume are now pinned AND executed once,
// in arg.test.mjs, against arg.mjs's writeAll().
//
// What is left for this file to pin is the half arg.test.mjs cannot see: that
// ci-state.mjs still ROUTES through it. emit() was this script's own copy and
// the only one of the three that never grew #889's retry cap, so the copy
// coming BACK is the specific regression here — and it is invisible to every
// behavioural test in this file, because a freshly hand-rolled loop behaves
// identically on the day it is written and drifts only afterwards.
//
// Derived through stripComments() rather than matched against raw source: a
// /m regex over raw source is satisfied by the correct shape sitting in a
// block comment, and `^(?!\s*//)` closes neither escape (both measured, and
// strip-comments.mjs's own header records them).
test("ci-state.mjs routes every outbound write through arg.mjs's writeAll(), with no re-inlined loop of its own", () => {
  const source = stripComments(readFileSync(SCRIPT, "utf8"));
  assert.match(
    source,
    /^import \{[^}]*\bwriteAll\b[^}]*\} from "\.\/arg\.mjs";/m,
    "ci-state.mjs must import writeAll from ./arg.mjs rather than hand-rolling its own write loop",
  );
  // Measured: re-inlining an emit()-shaped loop into this file reds exactly
  // this assertion and nothing else in the suite.
  assert.equal(
    source.match(/\bwriteSync\(/g),
    null,
    "ci-state.mjs calls writeSync directly again — every write here must go through writeAll(), whose loop and EAGAIN cap are pinned once in arg.test.mjs",
  );
  // ...and the write is actually THERE: without this, deleting the verdict
  // write outright would satisfy the assertion above.
  assert.match(
    source,
    /^writeAll\(1, `\$\{JSON\.stringify\(payload\)\}\\n`\);/m,
    "the verdict payload must go out through writeAll() on fd 1 — the write every pipe-buffer test above is about",
  );
});

// --- #4431: every gh read is bounded --------------------------------------
// Each case stalls one gh call for 30 s under a 1 s CI_STATE_GH_TIMEOUT, so a
// read that lost its bound waits the stall out, reads the stub's normal reply,
// and passes as green — the assertions below fail on exactly that.
const ciHang = (call, seconds = "30", budget = "1") => ({ GH_HANG: call, GH_HANG_S: seconds, CI_STATE_GH_TIMEOUT: budget });
const GREEN_REPO = { ".github/workflows/ci.yml": CI_WORKFLOW };

for (const call of ["repo view", "api graphql", "run list"]) {
  test(`a gh ${call} that never answers dies at the bound, naming ETIMEDOUT — never a verdict`, () => {
    const r = run([], { repoFiles: GREEN_REPO, spawnEnv: ciHang(call) });
    assert.equal(r.status, 2, r.stderr);
    assert.equal(r.payload, null, "a read that timed out printed a verdict");
    assert.match(r.stderr, /gh failed: ETIMEDOUT/);
  });
}

// The behind-count is the one read allowed to fail: a compare that timed out
// is the documented unknown (null), never 0, which reads as "not behind".
test("a behind-count compare that never answers is unknown at the bound, and the verdict stands", () => {
  const r = run([], { repoFiles: GREEN_REPO, spawnEnv: ciHang("api --hostname") });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.payload.verdict, "green");
  assert.equal(r.payload.behind, null);
  assert.match(r.stderr, /gh failed: ETIMEDOUT/);
});

// The behind-count's `-q` projection keeps the child's stdout small: a full
// compare reply past execFileSync's 1 MiB default must still read behind_by,
// and the projection must name the fields the script reads.
test("a behind-count compare whose full reply outgrows the 1 MiB default still reads behind_by", () => {
  const r = run([], {
    repoFiles: GREEN_REPO,
    compareRaw: JSON.stringify({ commits: [{ message: "x".repeat(1024 * 1024) }], behind_by: 3, status: "behind" }),
    compareQRaw: JSON.stringify({ behind_by: 3, status: "behind" }),
  });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.payload.verdict, "green");
  assert.equal(r.payload.behind, 3);
  // The fake serves the projected fixture for any `-q`, so what the projection
  // selects is pinned here: real gh answers only the fields it names.
  const compare = r.log.split("\n").find((l) => /^api --hostname \S+ repos\/\S+\/compare\//.test(l));
  const projection = compare?.match(/ -q (\{.*\})$/)?.[1];
  assert.ok(projection, `the compare read passes no -q projection: ${compare}`);
  for (const field of ["behind_by", "status"]) assert.match(projection, new RegExp(`\\b${field}\\b`), `the -q projection drops ${field}: ${projection}`);
});

// A null behind_by is what gh's projection prints for a reply lacking the
// field. A projection with no behind_by key would read as `undefined`, which
// JSON.stringify drops from the payload, so the number guard is what turns
// that case into null.
for (const [what, projection] of [
  ["has a null behind_by", { behind_by: null, status: "behind" }],
  ["has no behind_by key", { status: "behind" }],
  ["has a behind_by that is not a number", { behind_by: "3", status: "behind" }],
]) {
  test(`a behind-count compare whose projection ${what} leaves behind null, and the verdict stands`, () => {
    const r = run([], { repoFiles: GREEN_REPO, compareQRaw: JSON.stringify(projection) });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.payload.verdict, "green");
    assert.equal(r.payload.behind, null);
  });
}

// What the bound must ACCEPT: a gh that answers slowly, inside it, is read.
test("a slow gh that answers inside the bound is read as usual", () => {
  const r = run([], { repoFiles: GREEN_REPO, spawnEnv: ciHang("run list", "2", "10") });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.payload.verdict, "green");
  assert.doesNotMatch(r.stderr, /ETIMEDOUT/);
});

// --- The CI selector: selection order, several files, drift -----------------

const run_ = (id, over = {}) => ({ databaseId: id, headSha: PR_HEAD, status: "completed", conclusion: "success", event: "pull_request", createdAt: "2026-01-01T00:00:00Z", ...over });
const view_ = (job, over = {}) => ({ jobs: [{ name: job, status: "completed", conclusion: "success" }], attempt: 1, status: "completed", conclusion: "success", headSha: PR_HEAD, ...over });
const LINT_WORKFLOW = CI_WORKFLOW.replace("name: CI", "name: Lint").replace("  check:", "  lint:");
const TWO_FILES = { ".github/workflows/test.yml": TEST_WORKFLOW, ".github/workflows/lint.yml": LINT_WORKFLOW };
const lists = (testRuns, lintRuns) => ({ runLists: { "test.yml": testRuns, "lint.yml": lintRuns }, runViews: { 11: view_("check"), 22: view_("lint") } });

test("--workflow-file a.yml: a run of another workflow (CI-named) never satisfies the file — not green", () => {
  const r = run(["--workflow-file", ".github/workflows/a.yml"], {
    repoFiles: { ".github/workflows/a.yml": CI_WORKFLOW, ".github/workflows/ci.yml": CI_WORKFLOW },
    runLists: { "a.yml": [] },
    runList: JSON.stringify([run_(1)]),
  });
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.equal(r.payload.selector, "flag");
  assert.deepEqual(r.payload.runs.map((x) => [x.workflowFile, x.runId]), [["a.yml", null]]);
  assert.match(r.payload.reasons[0], /^a\.yml: no run whose headSha equals/);
});

test("two selected files: green only when both are green, each bound to its own run", () => {
  const r = run([], { repoFiles: TWO_FILES, ...lists([run_(11)], [run_(22, { event: "push" })]) });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.deepEqual(r.payload.runs.map((x) => [x.workflowFile, x.event, x.runId]), [["test.yml", "pull_request", 11], ["lint.yml", "push", 22]]);
  assert.match(r.log, /--workflow test\.yml/);
  assert.match(r.log, /--workflow lint\.yml/);
});

test("two selected files: one red, or one still running, or one with no run, is not-green and the reason names the file", () => {
  for (const [what, lintRuns, runViews, shows] of [
    ["red", [run_(22)], { 11: view_("check"), 22: view_("lint", { jobs: [{ name: "lint", status: "completed", conclusion: "failure" }] }) }, /^lint\.yml \(pull_request\): job lint is failure, not success$/],
    ["running", [run_(22, { status: "in_progress", conclusion: "" })], { 11: view_("check"), 22: view_("lint", { status: "in_progress", conclusion: "" }) }, /^lint\.yml \(pull_request\): run status is in_progress, not completed$/],
    ["unbound", [], { 11: view_("check") }, /^lint\.yml: no run whose headSha equals/],
  ]) {
    const r = run([], { repoFiles: TWO_FILES, runLists: { "test.yml": [run_(11)], "lint.yml": lintRuns }, runViews });
    assert.equal(r.status, 1, `${what}: ${r.stdout}${r.stderr}`);
    assert.equal(r.payload.verdict, "not-green");
    assert.ok(r.payload.reasons.some((x) => shows.test(x)), `${what}: ${JSON.stringify(r.payload.reasons)}`);
    assert.equal(r.payload.reasons.filter((x) => x.startsWith("test.yml")).length, 0, "the green file is not blamed");
    assert.equal(r.payload.runs.length, 2);
  }
});

// --- #4609: one run per (file, event) -----------------------------------------
// A workflow triggered on both `push` and `pull_request` starts two runs on one
// head: the push run builds the head commit, the pull_request run the merge with
// the base. Both carry the same jobs, so only the event tells them apart.

const redJobs = view_("check", { jobs: [{ name: "check", status: "completed", conclusion: "failure" }], conclusion: "failure" });
const bothEvents = (runList, runViews) => run([], { repoFiles: GREEN_REPO, runLists: { "ci.yml": runList }, runViews });

test("a green push run does not hide a red pull_request run, started in the same second or later, whatever order gh lists them", () => {
  for (const [when, prAt] of [["the same second", "2026-01-01T00:00:00Z"], ["later", "2026-01-01T00:00:30Z"], ["earlier", "2025-12-31T23:59:30Z"]]) {
    for (const order of ["push first", "pull_request first"]) {
      const push = run_(1, { event: "push" });
      const pr = run_(2, { event: "pull_request", createdAt: prAt, conclusion: "failure" });
      const r = bothEvents(order === "push first" ? [push, pr] : [pr, push], { 1: view_("check"), 2: redJobs });
      const what = `${when}, ${order}`;
      assert.equal(r.status, 1, `${what}: ${r.stdout}${r.stderr}`);
      assert.equal(r.payload.verdict, "not-green", what);
      assert.deepEqual(r.payload.reasons, ["ci.yml (pull_request): job check is failure, not success"], what);
      assert.deepEqual(r.payload.runs.map((x) => [x.workflowFile, x.event, x.runId, x.conclusion]).sort(), [["ci.yml", "pull_request", 2, "failure"], ["ci.yml", "push", 1, "success"]], what);
    }
  }
});

test("two pull_request runs in one second, one cancelled and one green, beside a green push run: green, one run per event", () => {
  const createdAt = "2026-03-01T10:00:00Z";
  const cancelled = run_(3, { event: "pull_request", conclusion: "cancelled", createdAt });
  const green = run_(2, { event: "pull_request", createdAt });
  const push = run_(1, { event: "push", createdAt });
  const r = bothEvents([cancelled, green, push], { 1: view_("check"), 2: view_("check") });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(r.payload.verdict, "green");
  assert.deepEqual(r.payload.reasons, []);
  assert.deepEqual(r.payload.runs.map((x) => [x.event, x.runId]).sort(), [["pull_request", 2], ["push", 1]]);
  assert.match(r.stderr, /run selection tie-break — ci\.yml \(pull_request\): 2 runs .* chose #2 /);
  assert.doesNotMatch(r.log, /run view 3\b/, "the cancelled sibling is never the run read");
  const tokens = r.payload.runs.map((x) => ciToken(x));
  assert.deepEqual(tokens.map((t) => t?.split(":")[1]).sort(), ["pull_request", "push"], "the ledger carries one ci= token per (file, event)");
  assert.equal(new Set(tokens).size, 2);
});

test("a completed green push run beside a pull_request run still running is not done, never green, naming pull_request", () => {
  for (const order of ["push first", "pull_request first"]) {
    const push = run_(1, { event: "push" });
    const pr = run_(2, { event: "pull_request", status: "in_progress", conclusion: "" });
    const r = bothEvents(order === "push first" ? [push, pr] : [pr, push], { 1: view_("check"), 2: view_("check", { status: "in_progress", conclusion: "" }) });
    assert.equal(r.status, 1, `${order}: ${r.stdout}${r.stderr}`);
    assert.equal(r.payload.verdict, "not-green");
    assert.ok(r.payload.reasons.some((x) => /^ci\.yml \(pull_request\): run status is in_progress, not completed$/.test(x)), JSON.stringify(r.payload.reasons));
    assert.equal(r.payload.reasons.filter((x) => x.includes("(push)")).length, 0, "the completed event is not blamed");
    assert.equal(r.payload.runs.find((x) => x.event === "pull_request").status, "in_progress");
  }
});

test("a workflow with only push runs on the head is green when that run is green", () => {
  const r = bothEvents([run_(1, { event: "push" })], { 1: view_("check") });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(r.payload.verdict, "green");
  assert.deepEqual(r.payload.runs.map((x) => [x.workflowFile, x.event, x.runId]), [["ci.yml", "push", 1]]);
});

test("only each event's newest run counts: an older red run of an event whose newest run is green is not blamed", () => {
  const r = bothEvents(
    [
      run_(4, { event: "pull_request", createdAt: "2026-01-01T00:00:10Z" }),
      run_(3, { event: "pull_request", createdAt: "2026-01-01T00:00:00Z", conclusion: "failure" }),
      run_(2, { event: "push", createdAt: "2026-01-01T00:00:10Z" }),
      run_(1, { event: "push", createdAt: "2026-01-01T00:00:00Z", conclusion: "failure" }),
    ],
    { 2: view_("check"), 4: view_("check") },
  );
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(r.payload.verdict, "green");
  assert.deepEqual(r.payload.runs.map((x) => x.runId).sort(), [2, 4]);
});

test("a job both events' runs lack is one `missing` entry, and a drop both lack one `dropped` entry, while `reasons` names each event", () => {
  const both = [run_(1, { event: "push" }), run_(2, { event: "pull_request" })];
  const lacking = bothEvents(both, { 1: view_("lint"), 2: view_("lint") });
  assert.equal(lacking.status, 1, lacking.stdout + lacking.stderr);
  assert.equal(lacking.payload.verdict, "not-green");
  assert.deepEqual(lacking.payload.missing, ["ci.yml:check"]);
  assert.deepEqual(
    lacking.payload.reasons.filter((x) => x.endsWith("expected jobs absent from the run: check")).sort(),
    ["ci.yml (pull_request): expected jobs absent from the run: check", "ci.yml (push): expected jobs absent from the run: check"],
  );
  const drops = run([], { ...DROPS_INTEGRATION, runLists: { "ci.yml": both }, runViews: { 1: view_("check"), 2: view_("check") } });
  assert.equal(drops.status, 0, drops.stdout + drops.stderr);
  assert.equal(drops.payload.verdict, "green");
  assert.deepEqual(drops.payload.dropped, ["ci.yml:integration"]);
  assert.deepEqual(drops.payload.missing, []);
});

test("a selected file the PR's base commit lacks is judged on the other file alone; with both at the base, both are expected", () => {
  const lacking = run([], { repoFiles: TWO_FILES, baseFiles: { ".github/workflows/test.yml": TEST_WORKFLOW }, tipFiles: TWO_FILES, baseTip: "ccc111ccc", ...lists([run_(11)], []) });
  assert.equal(lacking.status, 0, lacking.stdout + lacking.stderr);
  assert.deepEqual(lacking.payload.runs.map((x) => x.workflowFile), ["test.yml"]);
  assert.doesNotMatch(lacking.log, /--workflow lint\.yml/);
  const both = run([], { repoFiles: TWO_FILES, tipFiles: TWO_FILES, ...lists([run_(11)], []) });
  assert.equal(both.status, 1, both.stdout + both.stderr);
  assert.deepEqual(both.payload.runs.map((x) => x.workflowFile), ["test.yml", "lint.yml"]);
  const none = run([], { repoFiles: TWO_FILES, baseFiles: { ".github/workflows/other.yml": CI_WORKFLOW }, tipFiles: TWO_FILES, baseTip: "ccc111ccc", selected: ["test.yml", "lint.yml"] });
  assert.equal(none.status, 2, none.stdout + none.stderr);
  assert.match(none.stderr, /none of the selected ones \(\.github\/workflows\/test\.yml, \.github\/workflows\/lint\.yml\)/);
});

test("every selected file renamed on the base branch: a PR whose base commit holds none of them is refused naming the rebase, and reads green once its base is the tip", () => {
  const RENAMED = { ".github/workflows/check.yml": TEST_WORKFLOW };
  const stale = run([], { repoFiles: RENAMED, baseFiles: { ".github/workflows/test.yml": TEST_WORKFLOW }, tipFiles: RENAMED, baseTip: "ccc111ccc", selected: ["check.yml"] });
  assert.equal(stale.status, 2, stale.stdout + stale.stderr);
  assert.equal(stale.stdout, "");
  assert.match(stale.stderr, /holds workflow files but none of the selected ones \(\.github\/workflows\/check\.yml\) — the PR needs a rebase onto its base branch and a push/);
  assert.doesNotMatch(stale.stderr.trim().split("\n").at(-1), /ensure/);

  const rebased = run([], { repoFiles: RENAMED, selected: ["check.yml"], runLists: { "check.yml": [run_(11)] }, runViews: { 11: view_("check") } });
  assert.equal(rebased.status, 0, rebased.stdout + rebased.stderr);
  assert.equal(rebased.payload.verdict, "green");
});

test("drift: a workflow added at the base tip and absent from the cache's candidates is exit 2 naming ensure; a current cache on a PR cut earlier is not refused", () => {
  const drift = run([], { repoFiles: { ".github/workflows/test.yml": TEST_WORKFLOW }, tipFiles: TWO_FILES, candidates: [".github/workflows/test.yml"], selected: ["test.yml"] });
  assert.equal(drift.status, 2, drift.stdout + drift.stderr);
  assert.match(drift.stderr, /ci-workflows\.mjs ensure/);
  assert.match(drift.stderr, /differ from the workflow files at the base tip/);
  assert.doesNotMatch(drift.log, /run list/);
  const current = run([], { repoFiles: { ".github/workflows/test.yml": TEST_WORKFLOW }, tipFiles: TWO_FILES, candidates: Object.keys(TWO_FILES), selected: ["test.yml"] });
  assert.equal(current.status, 0, current.stdout + current.stderr);
  assert.equal(current.payload.verdict, "green");
});

test("drift: a cache listing a workflow the base tip no longer has, or one the tip renamed, is exit 2 naming ensure", () => {
  for (const [what, tipFiles] of [
    ["gone from the tip", { ".github/workflows/lint.yml": LINT_WORKFLOW }],
    ["renamed at the tip", { ".github/workflows/check.yml": LINT_WORKFLOW, ".github/workflows/test.yml": TEST_WORKFLOW }],
  ]) {
    const r = run([], { repoFiles: TWO_FILES, tipFiles, candidates: Object.keys(TWO_FILES), selected: ["lint.yml"], ...lists([run_(11)], [run_(22)]) });
    assert.equal(r.status, 2, `${what}: ${r.stdout}${r.stderr}`);
    assert.match(r.stderr, /ci-workflows\.mjs ensure/, what);
    assert.match(r.stderr, /differ from the workflow files at the base tip/, what);
  }
});

test("no workflow files at the base: no-ci whatever the cache holds, and --workflow-file x.yml there is still exit 2", () => {
  const stale = run([], { repoFiles: {}, selectorRaw: JSON.stringify({ derivedAt: "x", candidates: [".github/workflows/x.yml"], selected: [".github/workflows/x.yml"], origin: "single" }) });
  assert.equal(stale.status, 1, stale.stdout + stale.stderr);
  assert.equal(stale.payload.verdict, "no-ci");
  assert.deepEqual(stale.payload.runs, []);
  assert.equal(stale.payload.selector, null);
  const flagged = run(["--workflow-file", ".github/workflows/x.yml"], { repoFiles: {} });
  assert.equal(flagged.status, 2, flagged.stdout + flagged.stderr);
});

test("--workflow-file is repeatable, takes the files of one directory, and refuses a second directory", () => {
  const r = run(["--workflow-file", ".github/workflows/test.yml", "--workflow-file", ".github/workflows/lint.yml"], { repoFiles: TWO_FILES, selected: null, ...lists([run_(11)], [run_(22)]) });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(r.payload.selector, "flag");
  assert.equal(r.payload.runs.length, 2);
  const two = run(["--workflow-file", ".github/workflows/test.yml", "--workflow-file", "ci/lint.yml"], { repoFiles: TWO_FILES });
  assert.equal(two.status, 2);
  assert.match(two.stderr, /two directories/);
});
