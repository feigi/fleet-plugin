// The fleet's claim names: `claim-ticket.sh --fleet <id>` makes
// `implementer/<id>` in `.worktrees/<id>`, and `release-ticket.sh --fleet <id>`
// releases that or the older `implementer/<id>-impl-<id>`, against a real
// repository and bare origin with a `gh` stub that logs every call.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { writeExecStub } from "./support/exec-stub.mjs";
import { seedLabelMap } from "./support/label-map-seed.mjs";

const CLAIM = fileURLToPath(new URL("../plugin/scripts/claim-ticket.sh", import.meta.url));
const RELEASE = fileURLToPath(new URL("../plugin/scripts/release-ticket.sh", import.meta.url));

const ENV = {
  ...process.env,
  BASE_REF: undefined,
  GIT_DIR: undefined,
  GIT_WORK_TREE: undefined,
  GIT_AUTHOR_NAME: "t",
  GIT_AUTHOR_EMAIL: "t@example.com",
  GIT_COMMITTER_NAME: "t",
  GIT_COMMITTER_EMAIL: "t@example.com",
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_SYSTEM: "/dev/null",
};

// `gh issue view` answers the in-progress label; `gh pr list` answers one
// closed PR, in the `number:state` lines release-ticket.sh's `--jq` prints.
const GH = `#!/bin/sh
printf '%s\\n' "$*" >> "$GH_LOG"
case "$1 $2" in
  "issue view") echo in-progress ;;
  "pr list") echo 12:CLOSED ;;
esac
exit 0
`;

function fixture(t) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "fleet-claim-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const origin = join(root, "origin.git");
  const w = join(root, "w");
  const bin = join(root, "bin");
  mkdirSync(bin);
  const log = join(root, "gh.log");
  writeFileSync(log, "");
  writeExecStub(join(bin, "gh"), GH);
  const env = { ...ENV, PATH: `${bin}:${process.env.PATH}`, GH_LOG: log };
  const git = (...args) => execFileSync("git", ["-C", w, ...args], { env, encoding: "utf8" }).trim();
  execFileSync("git", ["init", "-q", "--bare", "-b", "main", origin], { env });
  execFileSync("git", ["clone", "-q", origin, w], { env, stdio: "ignore" });
  writeFileSync(join(w, "README.md"), "fixture\n");
  git("add", "-A");
  git("commit", "-q", "-m", "root");
  git("branch", "-M", "main");
  git("push", "-q", "-u", "origin", "main");
  mkdirSync(join(w, ".fleet"));
  writeFileSync(join(w, ".fleet", "recipe.json"), JSON.stringify({ install: "true", check: true, test: "true", derivedAt: git("rev-parse", "HEAD"), installClean: true, testCount: 1, uncovered: [] }));
  seedLabelMap(w);
  const run = (script, ...args) => spawnSync("sh", [script, ...args], { cwd: w, env, encoding: "utf8" });
  const claimed = (name) => git("worktree", "add", "-q", "--no-track", join(w, ".worktrees", name), "-b", `implementer/${name}`, "origin/main");
  const branches = () => git("for-each-ref", "--format=%(refname:short)", "refs/heads/implementer").split("\n").filter(Boolean);
  const gh = () => readFileSync(log, "utf8").split("\n").filter(Boolean);
  return { root, w, git, run, claimed, branches, gh };
}

test("--fleet claims implementer/<id> in .worktrees/<id>", (t) => {
  const f = fixture(t);
  const r = f.run(CLAIM, "--fleet", "7", "--apply");
  assert.equal(r.status, 0, r.stderr);
  const receipt = JSON.parse(r.stdout);
  assert.equal(receipt.branch, "implementer/7");
  assert.equal(receipt.worktree, ".worktrees/7");
  assert.deepEqual(f.branches(), ["implementer/7"]);
  assert.ok(existsSync(join(f.w, ".worktrees", "7", "agent-test")));
});

for (const [what, leave] of [
  ["branch", (f) => f.git("branch", "implementer/7-impl-7")],
  ["retry-letter branch", (f) => f.git("branch", "implementer/7-impl-7-b")],
  ["worktree directory", (f) => mkdirSync(join(f.w, ".worktrees", "7-impl-7"), { recursive: true })],
]) {
  test(`--fleet refuses a claim while the ticket's older ${what} stands, before anything is created`, (t) => {
    const f = fixture(t);
    leave(f);
    const r = f.run(CLAIM, "--fleet", "7", "--apply");
    assert.equal(r.status, 2, r.stdout);
    assert.match(r.stderr, /#7 is already claimed/);
    assert.deepEqual(f.gh(), []);
    assert.equal(existsSync(join(f.w, ".worktrees", "7")), false);
    assert.equal(f.branches().includes("implementer/7"), false);
  });
}

test("claiming or releasing a local ticket is refused before any gh call", (t) => {
  const f = fixture(t);
  for (const args of [[CLAIM, "--fleet", "L7", "--apply"], [CLAIM, "L7", "impl-L7", "implementer"], [RELEASE, "--fleet", "L7", "--apply"]]) {
    const r = f.run(...args);
    assert.equal(r.status, 2, args.join(" "));
    assert.match(r.stderr, /local tickets are not supported yet/);
  }
  assert.deepEqual(f.gh(), []);
});

for (const name of ["7", "7-impl-7"]) {
  test(`release --fleet releases a claim named ${name}`, (t) => {
    const f = fixture(t);
    f.claimed(name);
    const r = f.run(RELEASE, "--fleet", "7", "--apply");
    assert.equal(r.status, 0, r.stderr);
    assert.equal(JSON.parse(r.stdout).branch, `implementer/${name}`);
    assert.deepEqual(f.branches(), []);
    assert.equal(existsSync(join(f.w, ".worktrees", name)), false);
    assert.ok(f.gh().includes("issue edit 7 --remove-label in-progress"));
  });

  test(`release --fleet finishes a closed-PR claim named ${name} left only on origin`, (t) => {
    const f = fixture(t);
    f.git("push", "-q", "origin", `main:refs/heads/implementer/${name}`);
    const r = f.run(RELEASE, "--fleet", "7", "--apply");
    assert.equal(r.status, 0, r.stderr);
    assert.equal(f.git("ls-remote", "--heads", "origin", "refs/heads/implementer/*"), "");
  });
}

test("with both names standing, release --fleet changes nothing and names both; the three-argument form releases the older", (t) => {
  const f = fixture(t);
  f.claimed("7");
  f.claimed("7-impl-7");
  const r = f.run(RELEASE, "--fleet", "7", "--apply");
  assert.equal(r.status, 1, r.stderr);
  const [blocker] = JSON.parse(r.stdout).blockers;
  assert.match(blocker, /implementer\/7 and implementer\/7-impl-7/);
  assert.deepEqual(f.branches(), ["implementer/7", "implementer/7-impl-7"]);
  assert.deepEqual(f.gh(), []);

  const old = f.run(RELEASE, "7", "impl-7", "implementer", "--apply");
  assert.equal(old.status, 0, old.stderr);
  assert.deepEqual(f.branches(), ["implementer/7"]);
});

test("release --fleet 8 leaves a worktree outside .worktrees/ whose folder is also named 8", (t) => {
  const f = fixture(t);
  const other = join(f.root, "elsewhere", "8");
  f.git("worktree", "add", "-q", "--detach", other, "origin/main");
  f.claimed("8");
  const r = f.run(RELEASE, "--fleet", "8", "--apply");
  assert.equal(r.status, 0, r.stderr);
  assert.ok(existsSync(other));
  assert.deepEqual(f.branches(), []);
});

test("release --fleet with no claim under either name releases nothing", (t) => {
  const f = fixture(t);
  f.git("worktree", "add", "-q", "--detach", join(f.root, "elsewhere", "8"), "origin/main");
  f.claimed("8-impl-8-b");
  const r = f.run(RELEASE, "--fleet", "8", "--apply");
  assert.equal(r.status, 2, r.stdout);
  assert.match(r.stderr, /no fleet claim for #8/);
  assert.deepEqual(f.branches(), ["implementer/8-impl-8-b"]);
  assert.deepEqual(f.gh(), []);
});
