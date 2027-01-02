// member-write-guard.mjs, exercised the way omp runs it: the factory is handed
// a stand-in `pi`, and every call goes through the `tool_call` handler it
// registers — which resolves the main checkout with real git, and for a path
// writer the Install root from the fixture HOME's package entry, and hands
// both to `decide()`. The fixture is a real repository with a claimed-style
// worktree under `.worktrees/`, a `.gitignore` carrying the fleet's ignored
// directories, and a scratch directory outside it. On macOS `tmpdir()` lives
// behind the `/var` → `/private/var` symlink, so every row below also crosses
// the symlink the handler canonicalises away.
//
// Both halves are pinned: what the guard must refuse (a main-checkout write,
// relative or absolute, from a member or a member's child; a write into the
// Install root however it is spelled or linked; a member's `bash` that does not open with `cd <dir> &&`, an implementer's into
// the inherited cwd; a git or a package entry that cannot answer) and what it
// must let through (the member's worktree, gitignored run state, scratch,
// internal URLs, every session that is not a fleet member's).
//
// Zero deps: `node --test tests/member-write-guard.test.mjs`.

import { after, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {   existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { gitEnv } from "../plugin/scripts/git-env.mjs";
import memberWriteGuard, { decide } from "../plugin/scripts/member-write-guard.mjs";
import { DEFAULT_DIMENSIONS, SNAPSHOT_AGENT_TYPE, TEST_RUN_AGENT_TYPE, VERIFIER_AGENT_TYPE } from "../plugin/scripts/review-core.mjs";
import { implementerDefinitions } from "./support/implementer-definitions.mjs";

const ENV = gitEnv({
  GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com",
});
const sh = (cwd, ...args) => execFileSync("git", args, { cwd, env: ENV, stdio: "pipe" });

function repo(dir) {
  mkdirSync(dir, { recursive: true });
  sh(dir, "init", "-q", "-b", "main");
  writeFileSync(join(dir, ".gitignore"), ".worktrees/\n.fleet/\n.agent-brain/\n");
  mkdirSync(join(dir, "plugin"));
  writeFileSync(join(dir, "plugin", "tool.mjs"), "export {};\n");
  sh(dir, "add", "-A");
  sh(dir, "commit", "-q", "-m", "init");
  assert.ok(existsSync(join(dir, ".git")), `fixture: ${dir} has no .git — git init answered for some other repository`);
  return dir;
}

const BASE = mkdtempSync(join(tmpdir(), "member-write-guard-"));
after(() => rmSync(BASE, { recursive: true, force: true }));
// The spelling a session would carry: NOT canonicalised, so the /var symlink stays in it.
const ROOT = repo(join(BASE, "main"));
const REAL_ROOT = realpathSync(ROOT);
const WT = join(ROOT, ".worktrees", "42-slug");
sh(ROOT, "worktree", "add", "-q", WT, "-b", "implementer/42");
const SCRATCH = join(BASE, "scratch");
mkdirSync(SCRATCH);
const ELSEWHERE = repo(join(BASE, "elsewhere"));

// The Install root is the realpath of the package entry under `os.homedir()`,
// which is $HOME, and the guard resolves it on every guarded path-writer call.
// Every row in this file runs under a fixture HOME, so none reads a real omp
// install and the file answers the same in CI, which has none, as on a
// machine that has one. NO_INSTALL has no package entry: the Install-root rule
// is off there, so every main-checkout row keeps its verdict.
const NO_INSTALL = join(BASE, "home-none");
mkdirSync(NO_INSTALL);
process.env.HOME = NO_INSTALL;
const ENTRY = [".omp", "plugins", "node_modules", "@feigi", "fleet-ctl"];
/** A fixture HOME named `name` whose package entry `make(entryPath)` creates. */
function installHome(name, make) {
  const home = join(BASE, name);
  const entry = join(home, ...ENTRY);
  mkdirSync(dirname(entry), { recursive: true });
  make(entry);
  return { home, entry };
}
async function underHome(home, fn) {
  process.env.HOME = home;
  try {
    await fn();
  } finally {
    process.env.HOME = NO_INSTALL;
  }
}
const pluginTree = (dir) => {
  for (const sub of ["commands", "scripts", "skills", "agents", "workflows"]) mkdirSync(join(dir, sub), { recursive: true });
  writeFileSync(join(dir, "scripts", "fleet-tick.mjs"), "export {};\n");
};

const IMPL = { kind: "sub", id: "impl-42", name: "fleet-implementer-slow-high", depth: 1, parentId: "Main" };
// Every other Cell's definition on disk, so a Cell added later is held to the rule the day it lands.
const OTHER_CELLS = implementerDefinitions()
  .filter((name) => name !== IMPL.name)
  .map((name) => ({ ...IMPL, name }));
const REVIEWER = { kind: "sub", id: "review-pr-9.Correctness", name: "fleet-review-correctness", depth: 2, parentId: "review-pr-9" };
const FINISHER = { kind: "sub", id: "finisher-pr-9", name: "fleet-finisher", depth: 1, parentId: "Main" };
// The review's own dispatch list, so a dimension added there is held to the rules here.
const COVERED = [...DEFAULT_DIMENSIONS.map((d) => d.agentType), VERIFIER_AGENT_TYPE];
const reviewAgent = (name) => ({ ...REVIEWER, id: `review-pr-9.${name}`, name });
const CHILD = { kind: "sub", id: "impl-42.Probe", name: "task", depth: 2, parentId: "impl-42" };
const UNRELATED = { kind: "sub", id: "0-Explore", name: "explore", depth: 1, parentId: "Main" };
const MAIN = { kind: "main", id: "Main", name: "main", depth: 0 };
// A fix-applier is dispatched as `fleet-fix-applier`; the untyped one is the
// same member under a generic `task` definition, which only its own id names.
const FIX_APPLIER = { kind: "sub", id: "fix-pr-2246", name: "fleet-fix-applier", depth: 0, parentId: "Main" };
const FIX_APPLIER_UNTYPED = { ...FIX_APPLIER, name: "task" };
const IMPL_UNTYPED = { ...IMPL, name: "task" };
const MERGE_BOT = { kind: "sub", id: "merge-bot-3", name: "fleet-merge-bot", depth: 1, parentId: "Main" };
// Every guarded role, and the two the main checkout is closed to.
const OWN_TREE = [IMPL, IMPL_UNTYPED, FIX_APPLIER, FIX_APPLIER_UNTYPED, ...OTHER_CELLS];
const GUARDED = [...OWN_TREE, FINISHER, MERGE_BOT, REVIEWER, CHILD];

let handler;
memberWriteGuard({ on: (event, fn) => { if (event === "tool_call") handler = fn; } });
const call = (agent, toolName, input, cwd) => handler({ type: "tool_call", toolCallId: "t", toolName, input }, { cwd, agent });

async function refused(agent, toolName, input, cwd, what) {
  const r = await call(agent, toolName, input, cwd);
  assert.equal(r?.block, true, `${what}: expected a refusal, got ${JSON.stringify(r)}`);
  assert.match(r.reason, /member-write-guard/, `${what}: the refusal does not name the guard`);
  // A review specialist or refuter has no worktree to be sent to.
  assert.match(r.reason, COVERED.includes(agent.name) ? /inside your scratch directory/ : /\.worktrees\/<id>\//, `${what}: the refusal does not tell the member where to re-issue it`);
  return r.reason;
}
/** A `bash` refusal: it teaches the `cd <dir> &&` form and never names a `cwd`. */
async function refusedBash(agent, command, cwd, what, input = {}) {
  const r = await call(agent, "bash", { command, ...input }, cwd);
  assert.equal(r?.block, true, `${what}: expected a refusal, got ${JSON.stringify(r)}`);
  assert.match(r.reason, /member-write-guard/, `${what}: the refusal does not name the guard`);
  assert.ok(r.reason.includes("`cd <dir> && `"), `${what}: the refusal does not show the form: ${r.reason}`);
  assert.doesNotMatch(r.reason, /\bcwd\b/i, `${what}: the refusal names a cwd: ${r.reason}`);
  return r.reason;
}
const allowedBash = (agent, command, cwd, what) => allowed(agent, "bash", { command }, cwd, what);
async function allowed(agent, toolName, input, cwd, what) {
  assert.equal(await call(agent, toolName, input, cwd), undefined, `${what}: expected the call to run`);
}
/** A refusal by the Install-root rule, naming the root it refused for. */
async function refusedInstall(agent, toolName, input, cwd, root, what) {
  const r = await refused(agent, toolName, input, cwd, what);
  assert.ok(r.includes(`inside the Install root ${root}`), `${what}: the refusal does not name the Install root ${root}: ${r}`);
  assert.match(r, /the installed plugin the fleet executes/, `${what}: the refusal does not say what the Install root is`);
  return r;
}

test("a member's relative and absolute writes into the main checkout are refused, naming the resolved path", async () => {
  const rel = await refused(IMPL, "write", { path: "plugin/new.mjs", content: "x" }, ROOT, "relative write");
  assert.ok(rel.includes(join(REAL_ROOT, "plugin", "new.mjs")), `the refusal does not name the resolved path: ${rel}`);
  assert.match(rel, /"plugin\/new\.mjs" resolved against the session cwd/, "a relative refusal does not say what it resolved against");
  await refused(IMPL, "write", { path: join(ROOT, "plugin", "tool.mjs"), content: "x" }, ROOT, "absolute write to a tracked file");
  await refused(IMPL, "write", { path: join(ROOT, "README.md"), content: "x" }, ROOT, "absolute write to a new file at the root");
  await refused(REVIEWER, "write", { path: "plugin/tool.mjs" }, ROOT, "a review specialist's relative write");
  await refused(FINISHER, "write", { path: "plugin/tool.mjs" }, ROOT, "the finisher's relative write");
});

test("edit is refused on any target in the main checkout — header, omp's derived paths, a MV destination", async () => {
  await refused(IMPL, "edit", { input: "[plugin/tool.mjs#ABCD]\nPUT 1.=1:\n+x\n" }, ROOT, "hashline header, unnormalised");
  await refused(IMPL, "edit", { input: "…", path: "plugin/tool.mjs", paths: ["plugin/tool.mjs"] }, ROOT, "omp-normalised path");
  await refused(IMPL, "edit", { input: `[${join(WT, "plugin", "tool.mjs")}#ABCD]\nMV "plugin/moved.mjs"\n` }, ROOT, "a worktree file moved into the main checkout");
  await refused(IMPL, "edit", { input: "*** Begin Patch\n*** Update File: plugin/tool.mjs\n*** End Patch\n" }, ROOT, "apply_patch-mode header");
  await refused(IMPL, "edit", { _path: join(ROOT, "plugin", "tool.mjs") }, ROOT, "a host-added _path key, un-normalised");
  await refused(IMPL, "edit", { _input: `[${join(ROOT, "plugin", "tool.mjs")}#ABCD]\nPUT 1.=1:\n+x\n` }, ROOT, "a host-added _input key, un-normalised");
  await allowed(IMPL, "edit", { input: `[${join(WT, "plugin", "tool.mjs")}#ABCD]\nPUT 1.=1:\n+x\n` }, ROOT, "a worktree edit");
});

test("ast_edit is refused on a main-checkout path or glob and allowed in the worktree", async () => {
  await refused(IMPL, "ast_edit", { ops: [{ pat: "a", out: "b" }], paths: ["plugin/**/*.mjs"] }, ROOT, "a relative glob");
  await refused(IMPL, "ast_edit", { ops: [{ pat: "a", out: "b" }], paths: [join(WT, "plugin"), "plugin/tool.mjs"] }, ROOT, "one bad path among good ones");
  await allowed(IMPL, "ast_edit", { ops: [{ pat: "a", out: "b" }], paths: [join(WT, "plugin", "**", "*.mjs")] }, ROOT, "a worktree glob");
});

test("writes the guard must let through: the worktree, gitignored run state, scratch, internal URLs", async () => {
  await allowed(IMPL, "write", { path: join(WT, "plugin", "new.mjs") }, ROOT, "absolute write into the worktree");
  await allowed(IMPL, "write", { path: ".worktrees/42-slug/plugin/new.mjs" }, ROOT, "relative write into the worktree");
  await allowed(IMPL, "write", { path: ".fleet/ledger.md" }, ROOT, "gitignored .fleet/");
  await allowed(IMPL, "write", { path: join(ROOT, ".agent-brain", "index.md") }, ROOT, "gitignored .agent-brain/");
  await allowed(IMPL, "write", { path: join(SCRATCH, "impl-42", "probe.mjs") }, ROOT, "scratch outside the repository");
  await allowed(IMPL, "write", { path: "local://notes.md" }, ROOT, "a local:// artifact");
  await allowed(IMPL, "write", { path: "xd://ast_edit", content: "{}" }, ROOT, "an xd:// device");
  // From the worktree itself — the cwd a member would have if omp ever gave it one.
  await allowed(IMPL, "write", { path: "plugin/new.mjs" }, WT, "relative write from a worktree cwd");
});

test("only fleet members and their children are guarded — nothing else in the session", async () => {
  await allowed(UNRELATED, "write", { path: "plugin/tool.mjs" }, ROOT, "a non-fleet subagent");
  await allowed(MAIN, "write", { path: "plugin/tool.mjs" }, ROOT, "the top-level session");
  await allowed(MAIN, "bash", { command: "true" }, ROOT, "the top-level session's bash");
  await allowed(undefined, "write", { path: "plugin/tool.mjs" }, ROOT, "a context with no agent");
  await refused(CHILD, "write", { path: "plugin/tool.mjs" }, ROOT, "a child of impl-42");
  await refused({ ...CHILD, parentId: "impl-42-b" }, "write", { path: "plugin/tool.mjs" }, ROOT, "a child of a recovery member");
  for (const parentId of ["fix-pr-7", "review-pr-2245", "finisher-pr-3"]) {
    await refused({ ...CHILD, parentId }, "write", { path: "plugin/tool.mjs" }, ROOT, `a child of ${parentId}`);
  }
  // The pattern is anchored at both ends: near-misses are someone else's agents.
  for (const parentId of ["impl-42x", "impl-", "myimpl-42", "impl-42.Probe", "Main"]) {
    await allowed({ ...CHILD, parentId }, "write", { path: "plugin/tool.mjs" }, ROOT, `a subagent whose parent is ${parentId}`);
  }
});

test("a fix-applier is guarded by its definition name or by its own id, whichever says so", async () => {
  for (const [agent, label] of [[FIX_APPLIER, "a fleet-fix-applier"], [FIX_APPLIER_UNTYPED, "an untyped fix-applier"]]) {
    await refused(agent, "write", { path: "plugin/tool.mjs" }, ROOT, `${label}'s relative write`);
    await refused(agent, "edit", { input: "[plugin/tool.mjs#ABCD]\nPUT 1.=1:\n+x\n" }, ROOT, `${label}'s edit`);
    await refusedBash(agent, `cd ${ROOT} && true`, WT, `${label}'s bash into the main checkout root`);
    await refusedBash(agent, "true", WT, `${label}'s bash with no cd`);
    await allowedBash(agent, `cd ${WT} && true`, ROOT, `${label}'s bash into its worktree`);
    await allowed(agent, "write", { path: "plugin/tool.mjs" }, WT, `${label}'s write from its worktree`);
  }
  // A recovery member (`-b`, `-c`, …) is the same fix-applier under a new name.
  for (const id of ["fix-pr-88-b", "fix-pr-88-z"]) {
    await refusedBash({ ...FIX_APPLIER_UNTYPED, id }, `cd ${ROOT} && true`, ROOT, `an untyped fix-applier recovery member ${id}'s bash into the main checkout`);
  }
  // omp names a repeated id `<id>-2`, which no member id pattern matches: the
  // definition name alone holds that one.
  await refusedBash({ ...FIX_APPLIER, id: "fix-pr-88-2" }, `cd ${ROOT} && true`, ROOT, "a fleet-fix-applier under omp's repeated-id suffix");
  // The pattern is anchored at both ends and the suffix is one letter: a
  // generic `task` agent whose own id merely resembles `fix-pr-<n>` is nobody's
  // fix-applier and keeps its inherited cwd.
  for (const id of ["fix-pr-7x", "xfix-pr-7", "myfix-pr-7", "fix-pr-", "fix-pr-7-bb", "fix-pr-7-"]) {
    await allowedBash({ ...FIX_APPLIER_UNTYPED, id }, "true", ROOT, `a task agent named ${id}'s bash`);
  }
});

test("bash: every guarded agent must open with `cd <dir> &&` over a literal directory that exists", async () => {
  const missing = join(BASE, "no-such-dir");
  const file = join(SCRATCH, "a-regular-file");
  writeFileSync(file, "");
  for (const agent of GUARDED) {
    const who = `${agent.name} ${agent.id}`;
    for (const command of [
      "true",
      `cd ${WT}; true`,
      `cd ${WT}\ntrue`,
      `cd ${WT} || true`,
      `cd ${WT} & true`,
      `cd ${WT} 2>/dev/null && true`,
      `cd ${missing} && true`,
      `cd ${file} && true`,
      "cd $T && true",
    ]) {
      await refusedBash(agent, command, WT, `${who}: ${JSON.stringify(command)}`);
    }
    await refusedBash(agent, "true", ROOT, `${who}: only a cwd argument`, { cwd: WT });
    await allowedBash(agent, `cd ${WT} && git status`, ROOT, `${who}: into the worktree`);
    await allowed(agent, "bash", { command: `cd ${SCRATCH} && true`, cwd: ROOT }, ROOT, `${who}: into scratch, the cwd argument ignored`);
  }
  await refusedBash(IMPL, "cd . && true", ROOT, "a relative cd resolves against the session cwd, not a cwd argument", { cwd: WT });
});

// Judged with every directory existing: on a real disk each of these names no
// directory either, and that refusal would hide a word the form let through.
test("bash: the directory must be a literal word the shell does not expand", async () => {
  const judge = (command) => decide({ toolName: "bash", input: { command }, cwd: WT, agent: IMPL, mainRoot: REAL_ROOT, isDirectory: () => true });
  assert.equal(await judge("cd plain && true"), undefined, "control: a literal word is let through here");
  for (const command of [
    "cd $D && true",
    'cd "$D" && true',
    "cd '$D' && true",
    "cd `pwd` && true",
    'cd "`pwd`" && true',
    "cd '`pwd`' && true",
    "cd $(pwd) && true",
    "cd (a && true",
    "cd scr* && true",
    "cd scratc? && true",
    "cd scratc[h] && true",
    "cd {scratch} && true",
    "cd a;b && true",
    "cd a&b && true",
    "cd a|b && true",
    "cd a<b && true",
    "cd a>b && true",
    "cd a\\b && true",
    'cd "a\\b" && true',
    "cd ~nobody && true",
    "cd ~+ && true",
    "cd - && true",
    "cd -P . && true",
    "cd && true",
    'cd "" && true',
    "cd #x && true",
    ` cd ${WT} && true`,
    `true && cd ${WT} && true`,
    `pushd ${WT} && true`,
    `cd ${WT} extra && true`,
    "cd skill://x && true",
  ]) {
    assert.equal((await judge(command))?.block, true, `${JSON.stringify(command)}: expected a refusal`);
  }
  assert.match((await judge("cd skill://x && true")).reason, /opens with a `cd` into skill:\/\/x, which is not a filesystem path/, "a URL refused as if the command had no cd");
  await refusedBash(IMPL, undefined, WT, "a call with no command");
});

test("bash: what the form accepts — quotes, ~, relative paths, spacing, a multi-line command", async () => {
  const spaced = join(SCRATCH, "with space");
  mkdirSync(spaced, { recursive: true });
  for (const command of [
    `cd ${WT}&&true`,
    `cd\t${WT}\t&&\ttrue`,
    `cd ${WT} &&\n  git status\ngit log`,
    `cd "${spaced}" && true`,
    `cd '${spaced}' && true`,
    `cd ${SCRATCH}/"with space" && true`,
    "cd ~ && true",
    "cd ~/ && true",
    "cd .worktrees/42-slug && true",
    `cd ${WT} && cd "$D" && git init`,
  ]) {
    await allowedBash(IMPL, command, ROOT, JSON.stringify(command));
  }
  await allowedBash(IMPL, "cd . && true", WT, "relative to a session already in the worktree");
});

test("bash: an implementer, fix-applier, review specialist or refuter may not cd into the main checkout; the other members may", async () => {
  const link = join(BASE, "bash-link");
  symlinkSync(ROOT, link);
  for (const [command, what] of [
    [`cd ${ROOT} && true`, "the root"],
    [`cd ${join(ROOT, "plugin")} && true`, "a directory inside"],
    [`cd ${join(ROOT, ".worktrees")} && true`, "the bare .worktrees directory, no worktree under it"],
    [`cd ${link} && true`, "through a symlink"],
    ["cd . && true", "a relative path"],
    ["cd .worktrees/42-slug/../.. && true", "out of the worktree again"],
  ]) {
    for (const agent of OWN_TREE) await refusedBash(agent, command, ROOT, `${agent.name} ${agent.id}: ${what}`);
  }
  const r = await refusedBash(IMPL, "cd plugin && git status", ROOT, "implementer into the main checkout");
  assert.ok(r.includes(join(REAL_ROOT, "plugin")), `the refusal does not name the directory it resolved: ${r}`);
  const others = ["fleet-review-runner", SNAPSHOT_AGENT_TYPE, TEST_RUN_AGENT_TYPE].map(reviewAgent);
  for (const agent of [FINISHER, MERGE_BOT, ...others, CHILD, { ...IMPL, id: "probe-1", name: "fleet-implementer-probe" }]) {
    await allowedBash(agent, `cd ${ROOT} && git status`, ROOT, `${agent.name} ${agent.id} names the checkout`);
  }
});

test("every review specialist and the refuter declare the restricted tool list; the runner, snapshot and test-run definitions declare none", () => {
  const toolsOf = (name) => {
    const [frontmatter] = readFileSync(join(import.meta.dirname, "..", "plugin", "agents", `${name}.agent.md`), "utf8").split("\n---\n");
    return /^tools:[ \t]*(.*)$/m.exec(frontmatter)?.[1];
  };
  for (const name of COVERED) assert.equal(toolsOf(name), "read, grep, glob, bash, edit, write", name);
  for (const name of ["fleet-review-runner", SNAPSHOT_AGENT_TYPE, TEST_RUN_AGENT_TYPE]) assert.equal(toolsOf(name), undefined, name);
});

test("a review specialist or refuter is kept out of the main checkout and sent to the snapshot or its scratch directory", async () => {
  const link = join(BASE, "reviewer-link");
  symlinkSync(ROOT, link);
  const run = join(SCRATCH, "pr9", "run-ab");
  const snapshot = join(run, "snapshot-abc");
  const own = join(run, "correctness");
  const copy = join(own, "copy");
  for (const dir of [snapshot, copy]) mkdirSync(dir, { recursive: true });
  for (const agent of COVERED.map(reviewAgent)) {
    for (const [command, what] of [
      [`cd ${ROOT} && true`, "the root"],
      [`cd ${join(ROOT, "plugin")} && true`, "a subdirectory"],
      [`cd ${link} && true`, "a symlink"],
      ["cd plugin && true", "a relative path"],
      ["true", "no cd"],
    ]) {
      const reason = await refusedBash(agent, command, ROOT, `${agent.name}: ${what}`);
      assert.match(reason, /the snapshot or your scratch directory/, `${agent.name}: ${what}`);
      assert.doesNotMatch(reason, /worktree/i, `${agent.name}: ${what}`);
    }
    for (const dir of [snapshot, own, copy]) await allowedBash(agent, `cd ${dir} && true`, ROOT, `${agent.name} into ${dir}`);
    const reason = await refused(agent, "write", { path: "plugin/tool.mjs" }, ROOT, `${agent.name}'s relative write`);
    assert.doesNotMatch(reason, /worktree/i, `${agent.name}'s path-writer refusal`);
  }
});

test("a review specialist's or refuter's other path-writer refusals send it to its scratch directory", async () => {
  const file = join(SCRATCH, "reviewer-a-file");
  writeFileSync(file, "");
  const { home } = installHome("home-reviewer", pluginTree);
  for (const agent of COVERED.map(reviewAgent)) {
    const unresolved = await refused(agent, "write", { path: join(file, "child.txt") }, ROOT, `${agent.name}: an unresolvable target`);
    await underHome(home, async () => {
      const scan = await refused(agent, "ast_edit", { ops: [{ pat: "a", out: "b" }], paths: [join(home, ".omp", "plugins")] }, SCRATCH, `${agent.name}: a scan over the Install root`);
      assert.match(scan, /holds the Install root/);
      assert.doesNotMatch(scan, /worktree/i);
    });
    const ignore = await decide({
      toolName: "write", input: { path: "plugin/tool.mjs" }, cwd: REAL_ROOT, agent, mainRoot: REAL_ROOT,
      isIgnored: async () => { throw new Error("boom"); },
    });
    assert.match(ignore.reason, /inside your scratch directory/, `${agent.name}: a check-ignore failure`);
    assert.doesNotMatch(unresolved + ignore.reason, /worktree/i, agent.name);
  }
});

test("bash: the controller and non-fleet subagents are unaffected", async () => {
  for (const agent of [MAIN, UNRELATED, undefined]) await allowedBash(agent, "true", ROOT, `${agent?.name}'s bare command`);
});

test("when git cannot answer, the guard refuses; when there is no repository at all, it allows", async () => {
  await allowed(IMPL, "write", { path: "x.txt" }, SCRATCH, "cwd outside any repository");
  for (const agent of [IMPL, FINISHER]) await allowedBash(agent, "true", SCRATCH, `${agent.name}'s bare bash outside any repository`);

  const broken = join(BASE, "broken");
  mkdirSync(broken);
  writeFileSync(join(broken, ".git"), `gitdir: ${join(BASE, "gone")}\n`);
  const r = await refused(IMPL, "write", { path: "x.txt" }, broken, "a gitfile naming a missing git dir");
  assert.match(r, /git rev-parse --git-common-dir exited/, `the refusal does not name the git failure: ${r}`);
  await refused(IMPL, "bash", { command: `cd ${WT} && true` }, broken, "implementer bash when git cannot name the checkout");
  await allowedBash(FINISHER, "true", broken, "a finisher's bash, which never needed the checkout");
  for (const [toolName, input] of [["bash", { command: `cd ${WT} && true` }], ["write", { path: "x.txt" }]]) {
    const reason = await refused(REVIEWER, toolName, input, broken, `a reviewer's ${toolName} when git cannot name the checkout`);
    assert.doesNotMatch(reason, /your worktree/, `a reviewer's ${toolName} refusal`);
  }
  await refused(IMPL, "write", { path: "x.txt" }, join(BASE, "no-such-dir"), "a session cwd that does not exist");

  const failing = await decide({
    toolName: "write", input: { path: "plugin/tool.mjs" }, cwd: REAL_ROOT, agent: IMPL, mainRoot: REAL_ROOT,
    isIgnored: async () => { throw new Error("git check-ignore exited 128: fatal: boom"); },
  });
  assert.equal(failing?.block, true, "a check-ignore failure let the write through");
  assert.match(failing.reason, /fatal: boom/, "the refusal does not carry the check-ignore failure");

  // decide() is exported and callable directly (as this test does), so a
  // mainRoot outside its null/Error/non-empty-string contract must fail
  // closed rather than let `within()`'s empty-prefix match everything.
  const emptyRoot = await decide({
    toolName: "write", input: { path: "/etc/passwd" }, cwd: "/tmp", agent: IMPL, mainRoot: "",
    isIgnored: async () => false,
  });
  assert.equal(emptyRoot?.block, true, "an empty-string mainRoot let an arbitrary absolute path through");
});

test("an ambient GIT_DIR naming another repository does not change the answer", async () => {
  const saved = process.env.GIT_DIR;
  process.env.GIT_DIR = join(ELSEWHERE, ".git");
  try {
    await refused(IMPL, "write", { path: "plugin/tool.mjs" }, ROOT, "main-checkout write under an ambient GIT_DIR");
    await allowed(IMPL, "write", { path: ".fleet/ledger.md" }, ROOT, "ignored write under an ambient GIT_DIR");
    await refusedBash(IMPL, `cd ${ROOT} && true`, ROOT, "implementer bash into the checkout under an ambient GIT_DIR");
  } finally {
    if (saved === undefined) delete process.env.GIT_DIR;
    else process.env.GIT_DIR = saved;
  }
});

test("a symlinked route into the main checkout is the main checkout", async () => {
  const link = join(BASE, "link");
  symlinkSync(ROOT, link);
  await refused(IMPL, "write", { path: "plugin/tool.mjs" }, link, "relative write from a symlinked cwd");
  await refused(IMPL, "write", { path: join(link, "plugin", "tool.mjs") }, ROOT, "absolute write through the symlink");
  await allowed(IMPL, "write", { path: join(link, ".worktrees", "42-slug", "a.mjs") }, ROOT, "worktree write through the symlink");
});

// The run's stores follow a symlinked `.git` into the git dir it points at;
// the checkout a member must not write into is still the folder holding the link.
test("a checkout whose .git is a symlink to a git dir elsewhere is still the main checkout", async () => {
  const proj = repo(join(BASE, "symproj"));
  const gitDir = join(BASE, "symproj-g.git");
  renameSync(join(proj, ".git"), gitDir);
  symlinkSync(gitDir, join(proj, ".git"));
  await refused(IMPL, "write", { path: "plugin/tool.mjs" }, proj, "relative write into a symlinked-.git checkout");
  await refusedBash(IMPL, `cd ${proj} && true`, proj, "implementer bash into a symlinked-.git checkout");
  await allowed(IMPL, "write", { path: ".fleet/ledger.md" }, proj, "gitignored .fleet/ in a symlinked-.git checkout");
});

test("a package install: a guarded write into the Install root is refused however the path is spelled", async () => {
  const { home, entry } = installHome("home-npm", pluginTree);
  const root = realpathSync(entry);
  await underHome(home, async () => {
    const r = await refusedInstall(IMPL, "write", { path: join(entry, "scripts", "fleet-tick.mjs") }, ROOT, root, "an absolute write into the Install root");
    assert.ok(r.includes(join(root, "scripts", "fleet-tick.mjs")), `the refusal does not name the resolved path: ${r}`);
    await refusedInstall(IMPL, "write", { path: "~/.omp/plugins/node_modules/@feigi/fleet-ctl/commands/run-merge-bot.md" }, ROOT, root, "a ~/ write into the Install root");
    // SCRATCH is in no repository, so only the Install-root rule can refuse this.
    await refusedInstall(IMPL, "write", { path: "../home-npm/.omp/plugins/node_modules/@feigi/fleet-ctl/skills/x.md" }, SCRATCH, root, "a relative ../ write into the Install root");
    await refusedInstall(IMPL, "write", { path: entry }, ROOT, root, "a write to the Install root itself");
    // The one measured stray: a `scheme://` tail after an absolute path is a file under it.
    await refusedInstall(IMPL, "write", { path: `${entry}/commands/xd://mcp__agent_brain_memory_get` }, ROOT, root, "an internal-URL tail under the Install root");
    await refusedInstall(FINISHER, "write", { path: join(root, "scripts", "x.mjs") }, ROOT, root, "the finisher's write into the Install root");
    await refusedInstall(REVIEWER, "write", { path: join(root, "scripts", "x.mjs") }, ROOT, root, "a review specialist's write into the Install root");
    await refusedInstall(CHILD, "write", { path: join(root, "scripts", "x.mjs") }, ROOT, root, "a member's child's write into the Install root");
    // Beside the Install root is not inside it.
    await allowed(IMPL, "write", { path: join(home, ".omp", "plugins", "node_modules", "@feigi", "fleet-ctl-other", "x.mjs") }, ROOT, "a sibling package sharing the root's name as a prefix");
    await allowed(IMPL, "write", { path: join(WT, "plugin", "new.mjs") }, ROOT, "the worktree, with a package install present");
  });
});

test("a linked entry: a write through the entry path or through its realpath is refused", async () => {
  const market = join(BASE, "cache-home", ".omp", "plugins", "cache", "fleet-ctl", "3.0.0");
  pluginTree(market);
  const OTHER = repo(join(BASE, "other"));
  const fixtures = [
    ["marketplace-style, outside any repository", installHome("home-market", (e) => symlinkSync(market, e))],
    ["another repository's plugin/", installHome("home-other", (e) => symlinkSync(join(OTHER, "plugin"), e))],
  ];
  for (const [kind, { home, entry }] of fixtures) {
    const root = realpathSync(entry);
    await underHome(home, async () => {
      await refusedInstall(IMPL, "write", { path: join(entry, "scripts", "x.mjs") }, ROOT, root, `${kind}: a write through the entry path`);
      await refusedInstall(IMPL, "write", { path: join(root, "scripts", "x.mjs") }, ROOT, root, `${kind}: a write through the realpath`);
    });
  }
  // The other repository is not the session's main checkout: outside its plugin/ it is not protected.
  await underHome(fixtures[1][1].home, async () => {
    await allowed(IMPL, "write", { path: join(OTHER, "README.md") }, ROOT, "another repository's file outside the Install root");
  });
});

test("every edit shape that names the Install root is refused", async () => {
  const { home, entry } = installHome("home-edit", pluginTree);
  const root = realpathSync(entry);
  await underHome(home, async () => {
    await refusedInstall(IMPL, "edit", { input: `[${join(entry, "scripts", "fleet-tick.mjs")}#ABCD]\nPUT 1.=1:\n+x\n` }, ROOT, root, "a hashline header");
    await refusedInstall(IMPL, "edit", { input: `[${join(WT, "plugin", "tool.mjs")}#ABCD]\nMV ${join(root, "scripts", "moved.mjs")}\n` }, ROOT, root, "an MV destination");
    await refusedInstall(IMPL, "edit", { input: "...", paths: [join(root, "scripts", "fleet-tick.mjs")] }, ROOT, root, "omp-normalised paths");
    await refusedInstall(IMPL, "ast_edit", { ops: [{ pat: "a", out: "b" }], paths: [join(WT, "plugin"), join(entry, "scripts")] }, ROOT, root, "an ast_edit path among good ones");
    await allowed(IMPL, "edit", { input: `[${join(WT, "plugin", "tool.mjs")}#ABCD]\nPUT 1.=1:\n+x\n` }, ROOT, "a worktree edit");
  });
});

test("an Install root linked into the session's own repository has no gitignore exemption", async () => {
  const own = repo(join(BASE, "own"));
  writeFileSync(join(own, ".gitignore"), ".worktrees/\n.fleet/\n.agent-brain/\nplugin/*.log\n");
  const ownWt = join(own, ".worktrees", "7-slug");
  sh(own, "worktree", "add", "-q", ownWt, "-b", "implementer/7");
  // The main-checkout rule alone would let this file through.
  sh(own, "check-ignore", "-q", join(own, "plugin", "debug.log"));
  const { home, entry } = installHome("home-own", (e) => symlinkSync(join(own, "plugin"), e));
  const root = realpathSync(entry);
  await underHome(home, async () => {
    await refusedInstall(IMPL, "write", { path: "plugin/debug.log" }, own, root, "a gitignored file under the linked plugin/");
    await allowed(IMPL, "write", { path: join(ownWt, "plugin", "tool.mjs") }, own, "a write under .worktrees/<n>-<slug>/");
    await allowed(IMPL, "write", { path: ".fleet/ledger.md" }, own, "gitignored run state beside the Install root");
  });
});

test("with the session cwd in no repository, a write into the Install root is still refused", async () => {
  const { home, entry } = installHome("home-norepo", pluginTree);
  const root = realpathSync(entry);
  await underHome(home, async () => {
    await refusedInstall(IMPL, "write", { path: join(entry, "commands", "x.md") }, SCRATCH, root, "an absolute write from outside any repository");
    await allowed(IMPL, "write", { path: "x.txt" }, SCRATCH, "scratch, outside any repository");
  });
});

test("no package entry: the Install-root rule is off and the main-checkout rule still refuses", async () => {
  // NO_INSTALL has no `.omp` at all; this HOME has the directories up to the entry and no entry.
  const { home } = installHome("home-partial", () => {});
  for (const h of [NO_INSTALL, home]) {
    await underHome(h, async () => {
      const r = await refused(IMPL, "write", { path: "plugin/tool.mjs" }, ROOT, `no entry under ${h}: a main-checkout write`);
      assert.match(r, /inside the main checkout/, `the main-checkout rule did not answer: ${r}`);
      await allowed(IMPL, "write", { path: join(SCRATCH, "x.mjs") }, ROOT, `no entry under ${h}: a scratch write`);
    });
  }
});

test("an entry that does not resolve refuses every guarded path writer, and no bash", async () => {
  const dangling = installHome("home-dangling", (e) => symlinkSync(join(BASE, "gone-install"), e));
  // A file where a directory of the entry's path should be: lstat answers ENOTDIR, not ENOENT.
  const notDir = join(BASE, "home-notdir");
  mkdirSync(join(notDir, ".omp", "plugins"), { recursive: true });
  writeFileSync(join(notDir, ".omp", "plugins", "node_modules"), "");
  const rows = [
    [dangling.home, dangling.entry, /dangling: ENOENT/],
    [notDir, join(notDir, ...ENTRY), /ENOTDIR/],
  ];
  for (const [home, entry, error] of rows) {
    await underHome(home, async () => {
      for (const [toolName, input] of [
        ["write", { path: join(SCRATCH, "x.txt") }],
        ["edit", { input: `[${join(WT, "plugin", "tool.mjs")}#ABCD]\nPUT 1.=1:\n+x\n` }],
        ["ast_edit", { ops: [{ pat: "a", out: "b" }], paths: [join(WT, "plugin")] }],
      ]) {
        const r = (await call(IMPL, toolName, input, SCRATCH))?.reason;
        assert.match(r ?? "", /^member-write-guard: refused/, `${entry}: expected a ${toolName} refusal, got ${r}`);
        assert.ok(r.includes(entry), `${entry}: the ${toolName} refusal does not name the entry: ${r}`);
        assert.match(r, error, `${entry}: the ${toolName} refusal does not name the error: ${r}`);
        // No path the member picks clears a broken entry, so the refusal must not send it to re-issue one.
        assert.doesNotMatch(r, /\.worktrees\/<id>\//, `${entry}: the ${toolName} refusal tells the member to re-issue it: ${r}`);
        assert.match(r, /needs repair/, `${entry}: the ${toolName} refusal does not say the entry needs repair: ${r}`);
      }
      await allowedBash(IMPL, `cd ${WT} && true`, ROOT, `${entry}: implementer bash into its worktree`);
      await allowedBash(FIX_APPLIER, `cd ${SCRATCH} && true`, ROOT, `${entry}: fix-applier bash into scratch`);
      await allowed(MAIN, "write", { path: join(SCRATCH, "x.txt") }, SCRATCH, `${entry}: the top-level session's write`);
      await allowed(UNRELATED, "write", { path: join(SCRATCH, "x.txt") }, SCRATCH, `${entry}: a non-fleet subagent's write`);
    });
  }
});

// On a case-insensitive filesystem (macOS's default) one directory answers to
// every letter case of its name; the probe below decides whether this one does.
const CASE_INSENSITIVE = existsSync(join(BASE, "MAIN"));
test("a letter-case variant of a protected path is refused on a case-insensitive filesystem", { skip: !CASE_INSENSITIVE && "this filesystem is case-sensitive" }, async () => {
  const { home, entry } = installHome("home-case", pluginTree);
  const root = realpathSync(entry);
  await underHome(home, async () => {
    const variant = join(home, ".OMP", "plugins", "node_modules", "@FEIGI", "FLEET-CTL", "scripts", "fleet-tick.mjs");
    await refusedInstall(IMPL, "write", { path: variant }, SCRATCH, root, "a case-variant spelling of the Install root");
    const r = await refused(IMPL, "write", { path: join(BASE, "MAIN", "plugin", "tool.mjs") }, ROOT, "a case-variant spelling of the main checkout");
    assert.match(r, /inside the main checkout/, `the main-checkout rule did not answer: ${r}`);
    await allowed(IMPL, "write", { path: join(BASE, "MAIN", ".worktrees", "42-slug", "plugin", "tool.mjs") }, ROOT, "a case-variant spelling of the worktree");
    await refusedBash(IMPL, `cd ${join(BASE, "MAIN")} && true`, ROOT, "a case-variant cd into the main checkout");
  });
});

test("an ast_edit that scans from above the Install root is refused, and one scanning beside it is not", async () => {
  const { home, entry } = installHome("home-scan", pluginTree);
  const root = realpathSync(entry);
  await underHome(home, async () => {
    for (const [path, what] of [
      [join(home, ".omp", "plugins"), "an ancestor directory"],
      [join(home, ".omp", "**", "*.mjs"), "a recursive glob above the root"],
      [join(home, ".omp", "plugins", "node_modules", "@feigi", "*", "scripts", "*.mjs"), "a wildcard segment standing for the root"],
    ]) {
      const r = await refused(IMPL, "ast_edit", { ops: [{ pat: "a", out: "b" }], paths: [path] }, SCRATCH, what);
      assert.ok(r.includes(`holds the Install root ${root}`), `${what}: the refusal does not name the Install root: ${r}`);
    }
    await allowed(IMPL, "ast_edit", { ops: [{ pat: "a", out: "b" }], paths: [join(WT, "plugin", "**", "*.mjs")] }, ROOT, "a worktree glob");
    await allowed(IMPL, "ast_edit", { ops: [{ pat: "a", out: "b" }], paths: [join(home, ".omp", "plugins", "cache", "*.mjs")] }, SCRATCH, "a glob beside the root");
    // A write names one file: an ancestor of the root is no target of it.
    await allowed(IMPL, "write", { path: join(home, ".omp", "plugins", "notes.md") }, SCRATCH, "a write beside the root");
  });
});

test("bash: a directory the guard cannot look at is refused, naming the error", async () => {
  const r = await decide({
    toolName: "bash",
    input: { command: "cd /x && true" },
    cwd: "/tmp",
    agent: FINISHER,
    mainRoot: "/repo",
    isDirectory: () => {
      throw Object.assign(new Error("denied"), { code: "EACCES" });
    },
  });
  assert.equal(r?.block, true);
  assert.match(r.reason, /could not look at \/x \(EACCES\)/);
});

test("a target the guard cannot canonicalise is refused, naming the error", async () => {
  // A regular file where a directory of the target's path should be: realpath answers ENOTDIR.
  const file = join(SCRATCH, "a-file");
  writeFileSync(file, "");
  const { home } = installHome("home-notdir-target", pluginTree);
  for (const [h, cwd, what] of [[home, SCRATCH, "with a package entry, outside any repository"], [NO_INSTALL, ROOT, "with no package entry, inside the main checkout"]]) {
    await underHome(h, async () => {
      const r = await refused(IMPL, "write", { path: join(file, "child.txt") }, cwd, what);
      assert.match(r, /could not resolve it \(ENOTDIR\)/, `${what}: the refusal does not name the error: ${r}`);
    });
  }
  // No package entry and no repository: nothing to compare the target against, so nothing canonicalises it.
  await allowed(IMPL, "write", { path: join(file, "child.txt") }, SCRATCH, "with no package entry, outside any repository");
});

test("unchanged: bash run in the Install root, and every unguarded session's write into it", async () => {
  const { home, entry } = installHome("home-unchanged", pluginTree);
  const root = realpathSync(entry);
  await underHome(home, async () => {
    await allowedBash(IMPL, `cd ${root} && cat commands/x.md`, ROOT, "an implementer's bash in the Install root");
    await allowedBash(FIX_APPLIER, `cd ${entry} && cat commands/review-and-fix.md`, ROOT, "a fix-applier's bash at the entry");
    await allowed(MAIN, "write", { path: join(root, "scripts", "x.mjs") }, ROOT, "the top-level session's write into the Install root");
    await allowed(UNRELATED, "write", { path: join(root, "scripts", "x.mjs") }, ROOT, "a non-fleet subagent's write into the Install root");
    await allowed(IMPL, "read", { path: join(root, "scripts", "fleet-tick.mjs") }, ROOT, "a read from the Install root");
  });
});

test("decide() takes the Install root as a path, null or an Error, and reads it for path writers only", async () => {
  const base = { cwd: "/tmp", agent: IMPL, mainRoot: null };
  const inside = await decide({ ...base, toolName: "write", input: { path: "/opt/fleet/scripts/x.mjs" }, installRoot: "/opt/fleet" });
  assert.equal(inside?.block, true, "a write inside a string Install root went through");
  assert.equal(await decide({ ...base, toolName: "write", input: { path: "/opt/fleetx/a" }, installRoot: "/opt/fleet" }), undefined, "a path sharing the root as a prefix was refused");
  assert.equal(await decide({ ...base, toolName: "write", input: { path: "/opt/fleet/a" }, installRoot: null }), undefined, "a null Install root refused a write");
  const err = await decide({ ...base, toolName: "write", input: { path: "/elsewhere" }, installRoot: new Error("the omp plugin link /h/e is dangling: ENOENT") });
  assert.equal(err?.block, true, "an unresolvable Install root let a write through");
  assert.match(err.reason, /\/h\/e is dangling: ENOENT/, "the refusal does not carry the resolution error");
  const empty = await decide({ ...base, toolName: "write", input: { path: "/elsewhere" }, installRoot: "" });
  assert.equal(empty?.block, true, "an empty-string Install root let a write through");
  assert.match(empty.reason, /unusable value/, "an empty-string Install root was refused by something other than the unusable-root check");
  assert.equal(await decide({ ...base, toolName: "bash", input: { command: "true" }, installRoot: new Error("x") }), undefined, "bash read the Install root");
});

test("a local ticket's implementer and its children are guarded as a GitHub ticket's are", async () => {
  const local = { ...IMPL, id: "impl-L7", name: "task" };
  for (const agent of [local, { ...CHILD, id: "impl-L7.Probe", parentId: "impl-L7" }]) {
    await refused(agent, "write", { path: join(ROOT, "plugin", "new.mjs") }, ROOT, `${agent.id}'s write`);
  }
  await refusedBash(local, "git status", ROOT, "impl-L7's bare command");
  await refusedBash(local, `cd ${ROOT} && git status`, ROOT, "impl-L7 into the main checkout");
});
