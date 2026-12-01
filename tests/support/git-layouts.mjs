// Real git fixtures for the layouts whose common git dir is not `<checkout>/.git`
// and for the ordinary ones they are told apart from — built with git itself,
// never a hand-written `.git` file or config, so what a test reads is what git
// answers. Each builder returns the work tree a command runs from (`cwd`) and
// the work tree the main checkout is (`main`), so a case asserts one against
// the other whatever the layout.
//
// Every directory is a realpath under one temp root removed with the test, and
// git runs with no user or system config and a fixed identity, so a developer's
// own `core.excludesfile`, hooks or `protocol.file.allow` cannot change a
// fixture.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { bareProject } from "./bare-project.mjs";

/** The environment a fixture's git (and a script under test) runs in: no ambient repository. */
export function layoutEnv(extra = {}) {
  const env = {
    ...process.env,
    GIT_AUTHOR_NAME: "t",
    GIT_AUTHOR_EMAIL: "t@example.com",
    GIT_COMMITTER_NAME: "t",
    GIT_COMMITTER_EMAIL: "t@example.com",
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_CONFIG_SYSTEM: "/dev/null",
    ...extra,
  };
  for (const v of ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_TEMPLATE_DIR"]) delete env[v];
  return env;
}

/** Runs git in `cwd`, asserting success; the trimmed stdout. */
export function git(cwd, ...args) {
  const r = spawnSync("git", args, { cwd, encoding: "utf8", env: layoutEnv() });
  assert.equal(r.status, 0, `fixture: git ${args.join(" ")} (in ${cwd}) failed: ${r.stderr}`);
  return r.stdout.trim();
}

/** A fresh realpath'd temp directory, removed after the test. */
export function tempRoot(t, prefix = "git-layout-") {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), prefix)));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

// A repository on `main` with one commit, at `dir`.
function initRepo(dir, ...initArgs) {
  mkdirSync(dir, { recursive: true });
  git(dir, "init", "-q", "-b", "main", ...initArgs);
  writeFileSync(join(dir, "README.md"), "fixture\n");
  git(dir, "add", "-A");
  git(dir, "commit", "-qm", "fixture");
}

// A linked worktree of the repository at `from`, beside it under `root`.
function linkedWorktree(root, from, name) {
  const dir = join(root, name);
  git(from, "worktree", "add", "-q", "-b", name, dir);
  return dir;
}

/**
 * A superproject with one submodule, `sm`: from the submodule git's common dir
 * is `<super>/.git/modules/sm`, whose config carries `core.worktree`.
 * `{ super, main: <super>/sm, cwd: <super>/sm, gitDir }`.
 */
export function submodule(t) {
  const root = tempRoot(t, "layout-submodule-");
  const origin = join(root, "sm-origin");
  initRepo(origin);
  const sup = join(root, "super");
  initRepo(sup);
  git(sup, "-c", "protocol.file.allow=always", "submodule", "add", "-q", origin, "sm");
  git(sup, "commit", "-qm", "add the submodule");
  const main = join(sup, "sm");
  return { root, super: sup, main, cwd: main, gitDir: join(sup, ".git", "modules", "sm") };
}

/** A linked worktree of the submodule, outside the superproject. `cwd` is that worktree. */
export function submoduleWorktree(t) {
  const f = submodule(t);
  return { ...f, cwd: linkedWorktree(f.root, f.main, "sm-wt") };
}

/**
 * The submodule after `git sparse-checkout set` in it: git turns
 * `extensions.worktreeConfig` on in the git dir's `config` and moves
 * `core.worktree` out of it into the `config.worktree` beside it.
 */
export function sparseSubmodule(t) {
  const f = submodule(t);
  git(f.main, "sparse-checkout", "set");
  return f;
}

/**
 * An ordinary clone, with the `origin/main` ref a run's baselines read.
 * `{ main, cwd: main }`.
 */
export function ordinary(t) {
  const root = tempRoot(t, "layout-ordinary-");
  const main = join(root, "clone");
  initRepo(main);
  git(main, "update-ref", "refs/remotes/origin/main", "HEAD");
  return { root, main, cwd: main, gitDir: join(main, ".git") };
}

/** A linked worktree of an ordinary clone. `cwd` is that worktree, `main` the clone. */
export function ordinaryWorktree(t) {
  const f = ordinary(t);
  return { ...f, cwd: linkedWorktree(f.root, f.main, "clone-wt") };
}

/**
 * A checkout whose `.git` is a symlink to a git dir elsewhere: git spells the
 * common dir through the link, so the work tree stays the folder holding it.
 */
export function symlinkedGit(t) {
  const root = tempRoot(t, "layout-symlink-");
  const main = join(root, "checkout");
  initRepo(main);
  const store = join(root, "stores", "checkout.git");
  mkdirSync(join(root, "stores"));
  renameSync(join(main, ".git"), store);
  symlinkSync(store, join(main, ".git"));
  return { root, main, cwd: main, gitDir: store };
}

/**
 * The `.bare` layout, bare-project.mjs's shared fixture: a bare repository in
 * `.bare`, a `.git` gitfile naming it, and a linked worktree beside them.
 * `main` is the folder holding `.bare` and the gitfile — the parent of the
 * common dir — and `cwd` is the worktree.
 */
export function dotBare(t) {
  const root = tempRoot(t, "layout-dotbare-");
  const { proj, worktrees: [cwd] } = bareProject(root, layoutEnv(), ["wt"]);
  return { root, main: proj, cwd, gitDir: join(proj, ".bare") };
}

/**
 * A clone made with `--separate-git-dir`: its git dir lives elsewhere and
 * declares no `core.worktree`, so the rule falls back to the git dir's parent,
 * which is not the work tree (an unsupported layout).
 */
export function separateGitDir(t) {
  const root = tempRoot(t, "layout-separate-");
  const seed = join(root, "seed");
  initRepo(seed);
  const main = join(root, "work");
  const store = join(root, "stores", "work.git");
  mkdirSync(join(root, "stores"));
  git(root, "clone", "-q", "--separate-git-dir", store, seed, main);
  return { root, main, cwd: main, gitDir: store };
}

/** Every directory named `name` under `dir`, `.git` directories included. */
export function dirsNamed(dir, name) {
  const found = [];
  const walk = (d) => {
    let entries;
    try {
      entries = readdirSync(d, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      if (!e.isDirectory()) continue;
      const p = join(d, e.name);
      if (e.name === name) found.push(p);
      walk(p);
    }
  };
  walk(dir);
  return found.sort();
}
