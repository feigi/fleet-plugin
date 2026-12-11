// Regression gate for ci-workflows.mjs: the CI selector's cache format, its
// reader, and the `ensure`, `set` and `show` verbs. Zero deps:
//   node --test tests/ci-workflows.test.mjs
//
// The CLI runs as a child process against a real temporary git repository with
// a real bare `origin`, because the property under test is that `ensure` and
// `set` read the workflow files at the origin/main they have just FETCHED, not
// at a local ref that may lag. A second clone pushes the commits that move
// origin ahead of the checkout under test.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { tempDir } from "./support/temp-dir.mjs";
import { seedCiWorkflows, WF_DIR } from "./support/ci-workflows-seed.mjs";
import {
  CI_WORKFLOWS_FILE,
  CiWorkflowsUnreadable,
  cacheFault,
  describeWorkflow,
  readCiWorkflows,
  writeCiWorkflows,
} from "../plugin/scripts/ci-workflows.mjs";
import { FleetDirUnresolvable } from "../plugin/scripts/fleet-dir.mjs";
import { gitEnv } from "../plugin/scripts/git-env.mjs";

const SCRIPT = fileURLToPath(new URL("../plugin/scripts/ci-workflows.mjs", import.meta.url));
const ENV = gitEnv({}, process.env);

const git = (cwd, ...args) => {
  const r = spawnSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", ...args], { cwd, encoding: "utf8", env: ENV });
  assert.equal(r.status, 0, `git ${args.join(" ")}: ${r.stderr}`);
  return r.stdout;
};

const TEST_YML = ["name: Test", "on:", "  push:", "  pull_request:", "jobs:", "  unit:", "    runs-on: x", "  lint:", "    runs-on: x", ""].join("\n");
const BUILD_YML = ["name: 'Build'  # ships", "on:", "  pull_request:", "    branches-ignore:", "      - main", "# a comment", "", "permissions:", "  contents: read", "jobs:", "  build:", "    runs-on: x", ""].join("\n");

const put = (dir, files) => {
  for (const [rel, text] of Object.entries(files)) {
    mkdirSync(join(dir, rel, ".."), { recursive: true });
    writeFileSync(join(dir, rel), text);
  }
};

// A checkout `ws` whose origin/main holds `files`, and a second clone `other`
// whose pushes advance origin without touching `ws`.
function world(files) {
  const root = realpathSync(tempDir("ci-workflows-"));
  const origin = join(root, "origin.git");
  const ws = join(root, "ws");
  const other = join(root, "other");
  git(root, "init", "-q", "--bare", "-b", "main", origin);
  git(root, "clone", "-q", origin, other);
  git(other, "checkout", "-q", "-b", "main");
  put(other, { README: "x\n", ...files });
  git(other, "add", "-A");
  git(other, "commit", "-q", "-m", "init");
  git(other, "push", "-q", "origin", "main");
  git(root, "clone", "-q", origin, ws);
  return { root, origin, ws, other };
}

const advance = ({ other }, files, remove = []) => {
  put(other, files);
  for (const rel of remove) rmSync(join(other, rel));
  git(other, "add", "-A");
  git(other, "commit", "-q", "-m", "advance");
  git(other, "push", "-q", "origin", "main");
};

const cli = (cwd, ...args) => spawnSync(process.execPath, [SCRIPT, ...args], { cwd, env: ENV, encoding: "utf8" });
const cache = (ws) => JSON.parse(readFileSync(join(ws, ".fleet", CI_WORKFLOWS_FILE), "utf8"));
const cachePath = (ws) => join(ws, ".fleet", CI_WORKFLOWS_FILE);

const TEST = `${WF_DIR}/test.yml`;
const BUILD = `${WF_DIR}/build.yml`;
const LINT = `${WF_DIR}/lint.yaml`;

test("ensure with no workflow file at origin/main: exit 0, nothing written", () => {
  const w = world({});
  const r = cli(w.ws, "ensure");
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /no workflow file/);
  assert.equal(existsSync(cachePath(w.ws)), false);
});

test("ensure with exactly one candidate writes it with origin single, exit 0", () => {
  const w = world({ [TEST]: TEST_YML });
  const r = cli(w.ws, "ensure");
  assert.equal(r.status, 0, r.stderr);
  const c = cache(w.ws);
  assert.deepEqual(c.candidates, [TEST]);
  assert.deepEqual(c.selected, [TEST]);
  assert.equal(c.origin, "single");
  assert.equal(typeof c.derivedAt, "string");
});

test("ensure counts only YAML files directly under the workflows directory", () => {
  const w = world({
    [TEST]: TEST_YML,
    [`${WF_DIR}/README.md`]: "not a workflow\n",
    [`${WF_DIR}/nested/other.yml`]: TEST_YML,
    ".github/other.yml": TEST_YML,
  });
  const r = cli(w.ws, "ensure");
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(cache(w.ws).candidates, [TEST]);
});

test("ensure with several candidates and no cache: exit 3, the question payload, nothing written", () => {
  const w = world({ [TEST]: TEST_YML, [BUILD]: BUILD_YML, [LINT]: TEST_YML.replace("name: Test", "name: Lint") });
  const r = cli(w.ws, "ensure");
  assert.equal(r.status, 3, r.stderr);
  assert.equal(r.stdout.trim().split("\n").length, 1, "the payload is one JSON line");
  const p = JSON.parse(r.stdout);
  assert.equal(p.reason, "no-cache");
  assert.deepEqual(p.preselected, []);
  assert.deepEqual(p.candidates.map((c) => c.path), [BUILD, LINT, TEST]);
  const build = p.candidates.find((c) => c.path === BUILD);
  assert.equal(build.name, "Build");
  assert.equal(build.on, "on:\n  pull_request:\n    branches-ignore:\n      - main");
  assert.deepEqual(build.jobs, ["build"]);
  const test_ = p.candidates.find((c) => c.path === TEST);
  assert.equal(test_.name, "Test");
  assert.deepEqual(test_.jobs, ["unit", "lint"]);
  assert.equal(existsSync(cachePath(w.ws)), false);
});

test("set writes origin maintainer from a fresh read; ensure then exits 0 without asking", () => {
  const w = world({ [TEST]: TEST_YML, [BUILD]: BUILD_YML });
  const s = cli(w.ws, "set", TEST);
  assert.equal(s.status, 0, s.stderr);
  const c = cache(w.ws);
  assert.deepEqual(c.candidates, [BUILD, TEST]);
  assert.deepEqual(c.selected, [TEST]);
  assert.equal(c.origin, "maintainer");
  const e = cli(w.ws, "ensure");
  assert.equal(e.status, 0, e.stderr);
  assert.deepEqual(JSON.parse(e.stdout), { selected: [TEST], origin: "maintainer" });
});

test("set accepts every candidate at once, and a path named twice once", () => {
  const w = world({ [TEST]: TEST_YML, [BUILD]: BUILD_YML });
  const s = cli(w.ws, "set", BUILD, TEST, BUILD);
  assert.equal(s.status, 0, s.stderr);
  assert.deepEqual(cache(w.ws).selected, [BUILD, TEST]);
});

test("set refuses a path that is not a current candidate, exit 1, nothing written", () => {
  const w = world({ [TEST]: TEST_YML, [BUILD]: BUILD_YML });
  for (const bad of [`${WF_DIR}/missing.yml`, "test.yml", `${WF_DIR}/README.md`]) {
    const r = cli(w.ws, "set", TEST, bad);
    assert.equal(r.status, 1, `${bad}: ${r.stderr}`);
    assert.ok(r.stderr.includes(bad), r.stderr);
    assert.match(r.stderr, new RegExp(TEST.replaceAll(".", "\\.")));
    assert.equal(existsSync(cachePath(w.ws)), false);
  }
});

test("set refuses zero paths and an unknown flag, exit 2, nothing written", () => {
  const w = world({ [TEST]: TEST_YML, [BUILD]: BUILD_YML });
  const none = cli(w.ws, "set");
  assert.equal(none.status, 2);
  assert.match(none.stderr, /at least one workflow path/);
  const flag = cli(w.ws, "set", "--all");
  assert.equal(flag.status, 2);
  assert.match(flag.stderr, /unknown flag "--all"/);
  assert.equal(existsSync(cachePath(w.ws)), false);
});

test("ensure with a cache whose candidates equal the current set: exit 0, the file untouched", () => {
  const w = world({ [TEST]: TEST_YML, [BUILD]: BUILD_YML });
  seedCiWorkflows(w.ws, { candidates: [TEST, BUILD], selected: [BUILD] });
  const before = readFileSync(cachePath(w.ws), "utf8");
  const r = cli(w.ws, "ensure");
  assert.equal(r.status, 0, r.stderr);
  assert.equal(readFileSync(cachePath(w.ws), "utf8"), before);
});

test("ensure on drift: a candidate added at origin is fetched, asked about with the previous selection preselected", () => {
  const w = world({ [TEST]: TEST_YML, [BUILD]: BUILD_YML });
  assert.equal(cli(w.ws, "set", BUILD).status, 0);
  const before = readFileSync(cachePath(w.ws), "utf8");
  // The checkout's own origin/main predates this commit: only a fetch sees it.
  advance(w, { [LINT]: TEST_YML.replace("name: Test", "name: Lint") });
  assert.equal(git(w.ws, "ls-tree", "-r", "--name-only", "origin/main").includes("lint.yaml"), false);
  const r = cli(w.ws, "ensure");
  assert.equal(r.status, 3, r.stderr);
  const p = JSON.parse(r.stdout);
  assert.equal(p.reason, "drift");
  assert.deepEqual(p.preselected, [BUILD]);
  assert.deepEqual(p.candidates.map((c) => c.path), [BUILD, LINT, TEST]);
  assert.equal(readFileSync(cachePath(w.ws), "utf8"), before, "a question writes nothing");
  // set answers it, and the same ensure is now satisfied.
  assert.equal(cli(w.ws, "set", BUILD, LINT).status, 0);
  const again = cli(w.ws, "ensure");
  assert.equal(again.status, 0, again.stderr);
});

test("ensure on drift preselects only the previous paths that are still candidates", () => {
  const w = world({ [TEST]: TEST_YML, [BUILD]: BUILD_YML, [LINT]: TEST_YML });
  assert.equal(cli(w.ws, "set", BUILD, TEST).status, 0);
  advance(w, {}, [BUILD]);
  const r = cli(w.ws, "ensure");
  assert.equal(r.status, 3, r.stderr);
  const p = JSON.parse(r.stdout);
  assert.equal(p.reason, "drift");
  assert.deepEqual(p.preselected, [TEST]);
});

test("ensure on drift down to a single candidate writes it as single", () => {
  const w = world({ [TEST]: TEST_YML, [BUILD]: BUILD_YML });
  assert.equal(cli(w.ws, "set", BUILD).status, 0);
  advance(w, {}, [BUILD]);
  const r = cli(w.ws, "ensure");
  assert.equal(r.status, 0, r.stderr);
  const c = cache(w.ws);
  assert.deepEqual(c.candidates, [TEST]);
  assert.deepEqual(c.selected, [TEST]);
  assert.equal(c.origin, "single");
});

test("ensure treats a cache it cannot make sense of as absent, and asks", () => {
  const w = world({ [TEST]: TEST_YML, [BUILD]: BUILD_YML });
  for (const raw of ["{not json", JSON.stringify({ candidates: [TEST, BUILD], selected: [] }), JSON.stringify({ derivedAt: "x", candidates: [TEST], selected: [BUILD], origin: "maintainer" })]) {
    seedCiWorkflows(w.ws, { raw });
    const r = cli(w.ws, "ensure");
    assert.equal(r.status, 3, `${raw}: ${r.stderr}`);
    assert.equal(JSON.parse(r.stdout).reason, "no-cache");
    assert.equal(readFileSync(cachePath(w.ws), "utf8"), raw, "the question leaves the broken cache where it was");
  }
});

test("ensure exits 2 when git fetch origin fails, writing nothing", () => {
  const w = world({ [TEST]: TEST_YML });
  rmSync(w.origin, { recursive: true });
  const r = cli(w.ws, "ensure");
  assert.equal(r.status, 2);
  assert.match(r.stderr, /git fetch origin/);
  assert.equal(existsSync(cachePath(w.ws)), false);
  const s = cli(w.ws, "set", TEST);
  assert.equal(s.status, 2);
  assert.match(s.stderr, /git fetch origin/);
});

test("ensure exits 2 outside a repository, and when the cache exists and cannot be read", () => {
  const nowhere = realpathSync(tempDir("ci-workflows-none-"));
  const out = cli(nowhere, "ensure");
  assert.equal(out.status, 2);
  const w = world({ [TEST]: TEST_YML, [BUILD]: BUILD_YML });
  mkdirSync(cachePath(w.ws), { recursive: true });
  const r = cli(w.ws, "ensure");
  assert.equal(r.status, 2);
  assert.match(r.stderr, /filesystem fault/);
});

test("ensure reads the checkout from a subdirectory the same way", () => {
  const w = world({ [TEST]: TEST_YML });
  mkdirSync(join(w.ws, "sub", "dir"), { recursive: true });
  const r = cli(join(w.ws, "sub", "dir"), "ensure");
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(cache(w.ws).selected, [TEST]);
});

test("show prints the cache; exit 1 naming ensure when it is absent or invalid", () => {
  const w = world({ [TEST]: TEST_YML });
  const none = cli(w.ws, "show");
  assert.equal(none.status, 1);
  assert.match(none.stderr, /ci-workflows\.mjs ensure/);
  seedCiWorkflows(w.ws, { selected: [TEST], candidates: [TEST, BUILD] });
  const r = cli(w.ws, "show");
  assert.equal(r.status, 0, r.stderr);
  const c = JSON.parse(r.stdout);
  assert.deepEqual(c.selected, [TEST]);
  assert.deepEqual(c.candidates, [TEST, BUILD]);
  seedCiWorkflows(w.ws, { raw: JSON.stringify({ derivedAt: "x", candidates: [TEST], selected: [], origin: "single" }) });
  const bad = cli(w.ws, "show");
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /invalid/);
  assert.match(bad.stderr, /ci-workflows\.mjs ensure/);
});

test("an unknown verb, no verb, and arguments a verb does not take are usage refusals, exit 2", () => {
  const w = world({ [TEST]: TEST_YML });
  for (const argv of [[], ["bogus"], ["ensure", "x"], ["show", "x"]]) {
    const r = cli(w.ws, ...argv);
    assert.equal(r.status, 2, argv.join(" "));
    assert.match(r.stderr, /usage: ci-workflows\.mjs/);
  }
});

// --- the cache's own rules ---------------------------------------------------

const valid = () => ({ derivedAt: "2026-12-10T00:00:00.000Z", candidates: [TEST, BUILD], selected: [TEST], origin: "maintainer" });

test("cacheFault accepts a valid cache, and names the rule each invalid one breaks", () => {
  assert.equal(cacheFault(valid()), null);
  assert.equal(cacheFault({ ...valid(), selected: [TEST, BUILD] }), null, "every candidate may be selected");
  assert.equal(cacheFault({ ...valid(), origin: "single", candidates: [TEST], selected: [TEST] }), null);
  const cases = [
    [null, /not a JSON object/],
    [[], /not a JSON object/],
    [{ ...valid(), derivedAt: "" }, /derivedAt/],
    [{ ...valid(), candidates: "x" }, /candidates/],
    [{ ...valid(), candidates: [TEST, TEST] }, /candidates/],
    [{ ...valid(), candidates: [".github/workflows/sub/x.yml"] }, /candidates/],
    [{ ...valid(), candidates: ["ci.yml"] }, /candidates/],
    [{ ...valid(), selected: [] }, /non-empty/],
    [{ ...valid(), selected: [`${WF_DIR}/other.yml`] }, /not in `candidates`/],
    [{ ...valid(), origin: "guess" }, /origin/],
  ];
  for (const [cache_, why] of cases) assert.match(cacheFault(cache_) ?? "valid", why);
});

test("readCiWorkflows returns a valid cache and throws CiWorkflowsUnreadable, naming ensure, for every other state", () => {
  const w = world({ [TEST]: TEST_YML });
  assert.throws(() => readCiWorkflows({ cwd: w.ws }), (e) => e instanceof CiWorkflowsUnreadable && /ci-workflows\.mjs ensure/.test(e.message));
  writeCiWorkflows(valid(), { cwd: w.ws });
  assert.deepEqual(readCiWorkflows({ cwd: w.ws }), valid());
  for (const raw of ["{not json", JSON.stringify({ ...valid(), selected: [] })]) {
    seedCiWorkflows(w.ws, { raw });
    assert.throws(() => readCiWorkflows({ cwd: w.ws }), (e) => e instanceof CiWorkflowsUnreadable && /ci-workflows\.mjs ensure/.test(e.message));
  }
  rmSync(cachePath(w.ws));
  mkdirSync(cachePath(w.ws));
  assert.throws(() => readCiWorkflows({ cwd: w.ws }), (e) => e instanceof CiWorkflowsUnreadable && e.cause && /filesystem fault/.test(e.message));
  const nowhere = realpathSync(tempDir("ci-workflows-none-"));
  assert.throws(() => readCiWorkflows({ cwd: nowhere }), FleetDirUnresolvable);
});

test("writeCiWorkflows leaves no temp file and replaces the cache whole", () => {
  const w = world({ [TEST]: TEST_YML });
  writeCiWorkflows(valid(), { cwd: w.ws });
  writeCiWorkflows({ ...valid(), selected: [TEST, BUILD] }, { cwd: w.ws });
  assert.deepEqual(cache(w.ws).selected, [TEST, BUILD]);
  assert.deepEqual(readdirSync(join(w.ws, ".fleet")), [CI_WORKFLOWS_FILE], "the temp file is renamed away, not left beside the cache");
  assert.equal(readFileSync(cachePath(w.ws), "utf8").split("\n").length, 2, "one JSON line");
});

test("describeWorkflow reads name, the raw on: block and the job keys without parsing the YAML", () => {
  const d = describeWorkflow(BUILD_YML);
  assert.equal(d.name, "Build");
  assert.equal(d.on, "on:\n  pull_request:\n    branches-ignore:\n      - main");
  assert.deepEqual(d.jobs, ["build"]);
  assert.deepEqual(describeWorkflow("jobs:\n  a:\n    steps: []\n"), { name: null, on: null, jobs: ["a"] });
  assert.equal(describeWorkflow('name: "Quoted"\n"on": push\njobs:\n  a:\n').on, '"on": push');
  assert.equal(describeWorkflow("name: X\non: [push, pull_request]\njobs:\n  a:\n").on, "on: [push, pull_request]");
});

test("describeWorkflow reads no name off a bare `name:` line, never the line after it", () => {
  assert.equal(describeWorkflow("name:\non:\n  push:\njobs:\n  a:\n").name, null);
  assert.equal(describeWorkflow("name:   \non: push\njobs:\n  a:\n").name, null);
  assert.equal(describeWorkflow("name: CI # gate\non: push\n").name, "CI");
});

test("an ambient GIT_DIR naming another repository does not change what ensure fetches or reads", () => {
  const w = world({ [TEST]: TEST_YML });
  const elsewhere = world({ [BUILD]: BUILD_YML });
  const r = spawnSync(process.execPath, [SCRIPT, "ensure"], {
    cwd: w.ws,
    encoding: "utf8",
    env: { ...process.env, GIT_DIR: join(elsewhere.ws, ".git"), GIT_WORK_TREE: elsewhere.ws },
  });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(cache(w.ws).selected, [TEST]);
});
