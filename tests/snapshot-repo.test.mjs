// #1056. The review snapshot was cut with `git archive HEAD | tar -x` and
// nothing more, so it was not a git repository — and this repo's suite has
// whole files that ask git what ships rather than walking the directory, which
// need a `.git` at or above them. Measured at `ffa9026`, one commit three ways,
// `env -u FORCE_COLOR node --test` from each tree's root:
//
//   a worktree                           tests 2401  pass 2401  fail 0  skipped 0
//   a bare `git archive` extraction      tests 2401  pass 2382  fail 0  skipped 19
//   an extraction this block initialized  tests 2401  pass 2401  fail 0  skipped 0
//
// The middle row is what every dimension used to report: the same `tests`
// total, `fail 0`, and 19 checks that never ran — invisible, because a total
// that matches reads as a suite that ran. Before those files learned to decline
// (#1149) the same cause hard-FAILED them instead, and two dimensions in one
// run filed nothing at all over a red they could not attribute.
//
// EXECUTED, not text-pinned, and that distinction is the whole point of this
// file: `review-core-snapshot-path.test.mjs` pins the block's lines and their
// ORDER as text, which stays green on a sequence that is spelled right and does
// not work — a `git add` that skips a tracked-but-ignored file, an init that a
// stale `GIT_DIR` sends elsewhere, a commit an unconfigured identity refuses.
// Each of those is a real environment an unattended snapshot agent runs in, and
// none of them is visible in the source text. So every test below RUNS the
// block's own lines, lifted from review-core.mjs, against a fixture
// repository it builds itself.
//
// Fixtures only: every test here builds its own repository under `$TMPDIR`, so
// none of them needs an ambient working tree and none declines in an extraction
// (the condition this ticket is about). The one thing they need is `git`.
//
// Zero deps: `node --test tests/snapshot-repo.test.mjs`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { environmentNote } from "../plugin/scripts/review-core.mjs";
import { Pin } from "./support/prose-pin.mjs";
import { stripComments } from "./support/strip-comments.mjs";
import { writeExecStub } from "./support/exec-stub.mjs";
import { makeTree } from "./support/run-tree.mjs";

const REPO = join(import.meta.dirname, "..", "plugin");
const SOURCES = [["scripts/review-core.mjs", join(REPO, "scripts", "review-core.mjs")]];

// Every git identity is scrubbed — both config files and all four `GIT_*` name
// and email variables — so the commit the block takes can only be the one the
// block's own `-c user.name`/`-c user.email` supply. That does NOT make the
// commit impossible without them: measured here, git auto-detects an identity
// from the OS and committed as `Christian Ziegler <chris@Mac.fritz.box>` with
// both config files pointed at /dev/null
// (`env -u GIT_AUTHOR_NAME … GIT_CONFIG_GLOBAL=/dev/null git commit`). So the
// flags are pinned by the AUTHOR assertion below rather than by a refusal:
// unflagged, a review stamps whoever's machine ran it onto a commit nobody
// wrote, and on a host whose name gives git no address it can form the commit
// fails outright instead.
//
// `GIT_DIR`/`GIT_WORK_TREE`/`GIT_INDEX_FILE` are cleared for a different
// reason: inherited, `git init` exits 0 and creates nothing in the target, so a
// fixture built under an ambient GIT_DIR would be no repository at all while
// every status check passed (repo-root.test.mjs's own measurement).
// `GIT_TEMPLATE_DIR` joins them (#1056): an ambient template directory is the
// host's, not the fixture's, so every fixture below would be measuring the
// ambient host's template instead of the hazard this file exists to catch.
const ENV = {
  ...process.env,
  GIT_DIR: undefined,
  GIT_WORK_TREE: undefined,
  GIT_INDEX_FILE: undefined,
  GIT_TEMPLATE_DIR: undefined,
  GIT_AUTHOR_NAME: undefined,
  GIT_AUTHOR_EMAIL: undefined,
  GIT_COMMITTER_NAME: undefined,
  GIT_COMMITTER_EMAIL: undefined,
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_SYSTEM: "/dev/null",
};

const git = (dir, ...args) => execFileSync("git", ["-C", dir, ...args], { env: ENV, encoding: "utf8" }).trim();

function scratch(t, prefix) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), prefix)));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/**
 * A repository standing in for the worktree under review. Deliberately carries
 * the three shapes that separate a faithful snapshot from a plausible one: a
 * nested path, an executable bit, and a file this repo's own `.gitignore`
 * covers while git tracks it anyway — legal, present in `git archive`'s output,
 * and skipped by a plain `git add`.
 *
 * `exportIgnore` marks one tracked file `export-ignore`, which is the one way a
 * `git archive` legitimately does NOT carry the whole tree. That fixture is the
 * honest-refusal case, not a bug to fix: the snapshot really is not the
 * reviewed tree, and the block has to say so rather than report a match.
 */
function reviewedRepo(t, { exportIgnore = false } = {}) {
  const dir = scratch(t, "snapshot-repo-src-");
  git(dir, "init", "-q");
  mkdirSync(join(dir, "nested"), { recursive: true });
  writeFileSync(join(dir, "nested", "run.sh"), "#!/bin/sh\necho ran\n", { mode: 0o755 });
  writeFileSync(join(dir, "plain.txt"), "content\n");
  writeFileSync(join(dir, ".gitignore"), "ignored.txt\n");
  writeFileSync(join(dir, "ignored.txt"), "tracked anyway\n");
  if (exportIgnore) writeFileSync(join(dir, ".gitattributes"), "plain.txt export-ignore\n");
  git(dir, "add", "-A", "-f");
  git(dir, "-c", "user.name=fixture", "-c", "user.email=fixture@invalid", "commit", "-q", "-m", "fixture");
  return dir;
}

/** Commits the tree as the commit the Recipe was proven on, `origin/main`. */
function commitAsOriginMain(dir) {
  git(dir, "add", "-A");
  git(dir, "-c", "user.name=fixture", "-c", "user.email=fixture@invalid", "commit", "-q", "-m", "recipe");
  git(dir, "update-ref", "refs/remotes/origin/main", "HEAD");
}

/** Writes a proven Recipe cache with these Install and Test steps, derived at `origin/main`. */
function writeRecipe(dir, { install, test }) {
  mkdirSync(join(dir, ".fleet"), { recursive: true });
  const recipe = { install, check: true, test, derivedAt: git(dir, "rev-parse", "origin/main"), installClean: true, testCount: 1, uncovered: [] };
  writeFileSync(join(dir, ".fleet", "recipe.json"), `${JSON.stringify(recipe)}\n`);
}

/** The Install step every `installedRepo` writes unless a case names its own. */
const DEPS_INSTALL = "mkdir -p .deps && echo ok > .deps/marker";

/**
 * `reviewedRepo`, plus a proven Recipe cache at the repository's workspace
 * root, where derive-testcmd.sh reads it. Its Install step runs `install.sh`,
 * whose body is `install` — by default it writes an in-tree dependency
 * directory that is NOT `node_modules`, `.deps/`, which the repository's own
 * `.gitignore` covers — and its Test entrypoint runs `check.sh`, which passes
 * only when `.deps/marker` is there. So the suite is green exactly where the
 * Install step ran, in whatever layout it installs. `origin/main` names the
 * commit the Recipe was proven on, which is the tree the snapshot block reads
 * the Install step against.
 */
function installedRepo(t, { install = DEPS_INSTALL } = {}) {
  const dir = reviewedRepo(t);
  writeFileSync(join(dir, ".gitignore"), "ignored.txt\n.deps/\n");
  writeFileSync(join(dir, "install.sh"), `${install}\n`);
  writeFileSync(join(dir, "check.sh"), "test -f .deps/marker\n");
  commitAsOriginMain(dir);
  writeRecipe(dir, { install: "sh ./install.sh", test: "sh ./check.sh" });
  return dir;
}

/**
 * A repository whose Recipe Install step is the repo-relative script
 * `./install.sh`, executable on `origin/main`, and whose HEAD — the PR head —
 * is `origin/main` plus whatever `change` does to the tree, committed. The
 * Recipe cache names `install` as its Install step.
 */
function scriptInstallRepo(t, change, { install = "./install.sh" } = {}) {
  const dir = reviewedRepo(t);
  writeFileSync(join(dir, ".gitignore"), "ignored.txt\n.deps/\n");
  writeFileSync(join(dir, "install.sh"), `#!/bin/sh\n${DEPS_INSTALL}\n`, { mode: 0o755 });
  commitAsOriginMain(dir);
  change(dir);
  git(dir, "add", "-A");
  git(dir, "-c", "user.name=fixture", "-c", "user.email=fixture@invalid", "commit", "-q", "--allow-empty", "-m", "pr");
  writeRecipe(dir, { install, test: "true" });
  return dir;
}

/** The Test entrypoint `installedRepo` proves, run from `snap`'s root as the shared test run runs it. */
const runSuite = (snap) => spawnSync("sh", ["-c", "sh ./check.sh"], { cwd: snap, env: ENV, encoding: "utf8" }).status;

/**
 * The lines under test, lifted from review-core.mjs's snapshot prompt and rendered
 * with the same `${worktree}` interpolation the script performs: the archive,
 * the emptiness probe, the init/commit, the tree compare, the Install step and
 * the status read after it. `$SNAP`, `$SHA` and `$RUN` are the shell's,
 * supplied by `cut` below — the lines that mint them are pinned by
 * `review-core-snapshot-path.test.mjs`'s own executed mint test, and repeating
 * that here would test its subject twice while testing this one no better.
 */
function cutLines(path) {
  const code = stripComments(readFileSync(path, "utf8"));
  const from = code.search(/^ *git -C \$\{worktree\} archive HEAD/m);
  const to = code.search(UNTRACKED_LINE);
  assert.ok(
    from !== -1 && to > from,
    `${path} no longer runs from a \`git archive\` down to the status read after the Install step — the block was reshaped past what this test lifts; update it or restore the block`,
  );
  return code.slice(from, code.indexOf("\n", to));
}

/** The block's last line: the snapshot's status, read after the Install step. */
const UNTRACKED_LINE = /^ *if \[ -d "\$SNAP\/\.git" \] && git -C "\$SNAP" status --porcelain --untracked-files=all/m;

/** `cutLines`, rendered for one worktree. */
const render = (path, worktree) => new Function("worktree", "return `" + cutLines(path) + "`")(worktree);

const DAY = 24 * 60 * 60 * 1000;

/**
 * The stale-run-root prune, lifted by its own named marker rather than by the
 * command that currently implements it. The marker is the line's identity in
 * this block's output vocabulary, so a rewrite of the command still lifts and
 * only a prune that is GONE reds the assertion here — the distinction
 * `review-core-snapshot-path.test.mjs`'s own needle comment draws about
 * pinning "the shape that decides behaviour and nothing else".
 *
 * The line carries no shell variables, only the script's `${pr}` and
 * `${scratch}`, so it renders to a standalone command and needs none of
 * `cut`'s scaffolding.
 */
function pruneLine(path) {
  const code = stripComments(readFileSync(path, "utf8"));
  const m = code.match(/^ *[^\n]*SNAPSHOT_PRUNE_FAILED[^\n]*$/m);
  assert.ok(
    m,
    `${path} no longer prunes stale run roots out of the per-PR parent — #1083's growth half is back, and every review leaves a tree nothing ever removes`,
  );
  return m[0].trim();
}

/** `pruneLine`, rendered for one PR under one scratch root. */
const renderPrune = (path, scratchRoot, pr) =>
  new Function("scratch", "pr", "return `" + pruneLine(path) + "`")(scratchRoot, pr);

/**
 * A HOME whose `~/.omp/plugins/node_modules/@feigi/fleet-ctl/scripts/fleet-run` runs this checkout's own plugin
 * scripts, so the prune line's `fleet-run reclaim-scratch.mjs` and the Install
 * step's `fleet-run derive-testcmd.sh` reach the scripts under test and never
 * an installed plugin, a real scratch root or a real Recipe cache. A `.sh`
 * runs under `sh`, with this node first on PATH for the `node -e` it reads
 * the cache with.
 */
function fleetHome(t) {
  const home = scratch(t, "snapshot-repo-home-");
  const entry = join(home, ".omp", "plugins", "node_modules", "@feigi", "fleet-ctl", "scripts");
  mkdirSync(entry, { recursive: true });
  const scripts = join(REPO, "scripts");
  writeExecStub(
    join(entry, "fleet-run"),
    `#!/bin/sh\ns=$1; shift\ncase $s in *.sh) PATH="${dirname(process.execPath)}:$PATH" exec sh "${scripts}/$s" "$@" ;; esac\nexec "${process.execPath}" "${scripts}/$s" "$@"\n`,
  );
  return home;
}

/** ENV with HOME at a `fleetHome`. */
const pruneEnv = (t) => ({ ...ENV, HOME: fleetHome(t) });

/**
 * A `run-` root under `parent` holding a `locked` directory with no permission
 * bits at all, everything in it aged `days`. `nested` puts a second such
 * directory, `deeper`, inside `locked`, and the file moves into it. On darwin,
 * optionally, the file carries `fileFlag` (`uchg` or `uappnd`), and every
 * locked directory carries `dirFlag` — set after the mode, so a directory's
 * mode cannot be changed back until the flag is gone. `rootFlag` locks the run
 * root itself the same way, with no permission bits and that flag.
 * `fileMode` is the file's own mode: one that already grants owner rwx leaves
 * `chmod -R u+rwx` nothing to change on the file, so that pass exits 0 over a
 * flagged file. Aged before anything is locked: the prune reads the newest
 * mtime anywhere under a run root, a flagged entry refuses `utimes`, and a
 * mode-000 directory hides what is inside it.
 */
function lockedRunRoot(parent, name, days, { fileFlag = null, fileMode = 0o644, dirFlag = null, rootFlag = null, nested = false } = {}) {
  const root = join(parent, name);
  const locked = join(root, "locked");
  const dirs = nested ? [join(locked, "deeper"), locked] : [locked];
  mkdirSync(dirs[0], { recursive: true });
  const file = join(dirs[0], "inner.txt");
  writeFileSync(file, "");
  const when = (Date.now() - days * DAY) / 1000;
  for (const p of [file, ...dirs, root]) utimesSync(p, when, when);
  chmodSync(file, fileMode);
  if (fileFlag) execFileSync("chflags", [fileFlag, file]);
  // Deepest first: once a directory is 000, nothing below it can be reached.
  for (const dir of dirs) {
    chmodSync(dir, 0);
    if (dirFlag) execFileSync("chflags", [dirFlag, dir]);
  }
  if (rootFlag) {
    chmodSync(root, 0);
    execFileSync("chflags", [rootFlag, root]);
  }
  return root;
}

/**
 * Undoes `lockedRunRoot` so the scratch teardown can remove what a prune left.
 * A flagged directory's mode is only changeable once its flag is gone, and a
 * directory below it only reachable once that mode is back, so each directory
 * is unlocked before `find` descends into it.
 */
function unlock(parent) {
  spawnSync("sh", ["-c", 'chmod -R u+rwx "$1"; if command -v chflags >/dev/null; then find "$1" -type d -exec chflags nouchg,nouappnd {} ";" -exec chmod u+rwx {} ";"; chflags -R nouchg,nouappnd "$1"; fi; :', "sh", parent], { env: ENV });
}

/**
 * The snapshot block's whole first shell block — from the ambient-var clearing
 * line down to the status read after the Install step, the prune and
 * everything around it —
 * rendered with the script's own `${runRootParent}`/`${runRootPrefix}`
 * derivation lifted from the source, so a stray mutation anywhere in it runs
 * here rather than only one on the lines `pruneLine` lifts.
 */
function snapshotBlock(path, scratchRoot, pr, worktree) {
  const code = stripComments(readFileSync(path, "utf8"));
  const derive = code.match(/^\s*const runRootParent = .+\n\s*const runRootPrefix = .+$/m);
  assert.ok(derive, `${path} no longer derives \`runRootParent\` and \`runRootPrefix\` as adjacent statements — reshaped past what this test lifts`);
  const { runRootParent, runRootPrefix } = new Function("scratch", "pr", `${derive[0]}\nreturn { runRootParent, runRootPrefix };`)(scratchRoot, pr);
  const from = code.search(/^ *unset GIT_DIR GIT_WORK_TREE GIT_INDEX_FILE GIT_TEMPLATE_DIR *$/m);
  const to = code.search(UNTRACKED_LINE);
  assert.ok(from !== -1 && to > from, `${path} no longer runs from the ambient-var clearing line down to the status read after the Install step — the block was reshaped past what this test lifts`);
  const script = new Function("scratch", "pr", "runRootParent", "runRootPrefix", "worktree", "return `" + code.slice(from, code.indexOf("\n", to)) + "`")(
    scratchRoot,
    pr,
    runRootParent,
    runRootPrefix,
    worktree,
  );
  return { runRootParent, script };
}

/**
 * `cutLines`'s slice, prefixed with the block's own ambient-var clearing
 * line — pulled from the source by its literal text rather than assumed, so
 * a rewrap or a dropped var still fails this the same way
 * review-core-snapshot-path.test.mjs's own sequence pin would. Neither
 * `cutLines` nor `render` widen to include it: in the real script the
 * clearing line sits ABOVE `${scratch}`/`${runRootParent}`, and pulling it
 * into `render`'s narrow, worktree-only `new Function` would need those too.
 */
function withUnset(path) {
  const code = stripComments(readFileSync(path, "utf8"));
  const m = code.match(/^ *unset GIT_DIR GIT_WORK_TREE GIT_INDEX_FILE GIT_TEMPLATE_DIR *$/m);
  assert.ok(m, `${path} no longer clears the ambient git vars before the snapshot block — the hoist this test depends on is gone (#1056)`);
  return `${m[0]}\n${cutLines(path)}`;
}

/** `withUnset`, rendered for one worktree. */
const renderWithUnset = (path, worktree) => new Function("worktree", "return `" + withUnset(path) + "`")(worktree);

/**
 * The ref-selection lines and the line that prints their answer, lifted from
 * review-core.mjs's snapshot prompt (#1616). `$branch` and `$crossRepo` are the
 * shell's, minted by the `gh pr view` lines just above them — supplied by
 * `readRef` below, because `gh` cannot run against a fixture and those two
 * values are the only things these lines take from it.
 */
function refLines(path) {
  const code = stripComments(readFileSync(path, "utf8"));
  const from = code.search(/^ *ref=""$/m);
  const to = code.search(/^ *echo "\$ref"$/m);
  assert.ok(
    from !== -1 && to > from,
    `${path} no longer selects the ref by crossRepo and echoes the result — the reads were reshaped past what this test lifts; update it or restore them`,
  );
  return code.slice(from, code.indexOf("\n", to));
}

/** `refLines`, rendered for one worktree and PR number. */
const renderRefs = (path, worktree, pr) => new Function("worktree", "pr", "return `" + refLines(path) + "`")(worktree, pr);

const REAL_GIT = execFileSync("sh", ["-c", "command -v git"], { env: ENV, encoding: "utf8" }).trim();
const BRANCH = "contributor/fork-feature";
const PR = 1616;

/**
 * A bare repository standing in for `origin`, carrying whichever of the two
 * refs the case under test needs, plus a worktree whose `origin` remote points
 * at it.
 *
 * The two refs hold DIFFERENT commits deliberately. That is what makes "which
 * ref answered" observable at all: with one sha under both names every
 * ordering of the two reads prints the same thing, and the same-repo case
 * could not be told apart from the fork case by the value.
 */
function remoteFixture(t, { branchRef = true, pullRef = true } = {}) {
  const src = scratch(t, "snapshot-refs-src-");
  const commit = (m) => git(src, "-c", "user.name=fixture", "-c", "user.email=fixture@invalid", "commit", "-q", "-m", m);
  git(src, "init", "-q");
  writeFileSync(join(src, "a.txt"), "the branch head\n");
  git(src, "add", "-A");
  commit("branch head");
  const branchSha = git(src, "rev-parse", "HEAD");
  writeFileSync(join(src, "a.txt"), "the PR head\n");
  git(src, "add", "-A");
  commit("pull head");
  const pullSha = git(src, "rev-parse", "HEAD");
  assert.notEqual(branchSha, pullSha, "the fixture minted one sha for both refs, so every case below would prove nothing");

  const origin = scratch(t, "snapshot-refs-origin-");
  git(origin, "init", "-q", "--bare");
  git(src, "remote", "add", "origin", origin);
  git(src, "push", "-q", "origin", "HEAD:refs/fixture/objects");
  if (branchRef) git(origin, "update-ref", `refs/heads/${BRANCH}`, branchSha);
  if (pullRef) git(origin, "update-ref", `refs/pull/${PR}/head`, pullSha);

  const worktree = scratch(t, "snapshot-refs-wt-");
  git(worktree, "init", "-q");
  git(worktree, "remote", "add", "origin", origin);
  return { worktree, branchSha, pullSha };
}

/**
 * A `git` that records every invocation before delegating to the real one, so
 * "the PR ref is not consulted" is measured as a READ COUNT rather than
 * inferred from the value. The value cannot carry that claim on its own: a
 * block that ran both reads and kept the first prints exactly what one that
 * stopped after the first prints, and the second network round-trip a
 * same-repo PR must not pay is invisible in the output.
 */
function tracingGit(t) {
  const dir = scratch(t, "snapshot-refs-bin-");
  const log = join(dir, "calls.log");
  writeExecStub(join(dir, "git"), `#!/bin/sh\nprintf '%s\\n' "$*" >> ${JSON.stringify(log)}\nexec ${JSON.stringify(REAL_GIT)} "$@"\n`);
  return {
    dir,
    reads: () => (existsSync(log) ? readFileSync(log, "utf8").split("\n").filter((l) => l.includes("ls-remote")) : []),
  };
}

/** Runs the rendered ref reads with `$branch` and `$crossRepo` supplied and the tracing git first on PATH. */
function readRef(script, bin, branch = BRANCH, crossRepo = "false") {
  const r = spawnSync(
    "sh",
    ["-c", [`branch=${JSON.stringify(branch)}`, `crossRepo=${JSON.stringify(crossRepo)}`, script].join("\n")],
    { env: { ...ENV, PATH: `${bin}:${process.env.PATH}` }, encoding: "utf8" },
  );
  return { out: (r.stdout ?? "").trim(), err: r.stderr ?? "", status: r.status };
}

/**
 * Runs a rendered block and returns what it printed plus where it wrote. The
 * status is returned rather than asserted: two tests below are about a block
 * whose `git archive` FAILS, and that is a scenario, not a test failure. The
 * block runs with `$RUN` at the run root holding the snapshot, as the real
 * block mints it, and HOME at a `fleetHome`, so its Install step reads the
 * fixture's own Recipe cache through this checkout's derive-testcmd.sh.
 */
function cut(t, script, { snapName = "snapshot-deadbee", env = ENV } = {}) {
  const runRoot = scratch(t, "snapshot-repo-run-");
  const snap = join(runRoot, snapName);
  const r = spawnSync(
    "sh",
    ["-c", ["SHA=deadbee", `RUN=${JSON.stringify(runRoot)}`, `SNAP=${JSON.stringify(snap)}`, 'mkdir -p "$SNAP"', script].join("\n")],
    { env: { ...env, HOME: fleetHome(t) }, encoding: "utf8" },
  );
  return { runRoot, snap, out: r.stdout ?? "", err: r.stderr ?? "", status: r.status };
}

for (const [name, path] of SOURCES) {
  // The accept case, and the property the whole ticket turns on: the snapshot
  // is a repository, and it is a repository holding the REVIEWED tree. The tree
  // hash is what settles the second half — two commits whose trees hash the
  // same hold byte-identical content, every file, which is strictly more than
  // the "confirm a couple of the diff's files" spot check this replaced.
  test(`${name}: the block leaves a repository whose commit holds the reviewed tree`, (t) => {
    const worktree = reviewedRepo(t);
    const { snap, out, status } = cut(t, render(path, worktree));

    assert.match(out, /SNAPSHOT_NONEMPTY/, `the extraction came back empty: ${out}`);
    assert.doesNotMatch(out, /SNAPSHOT_INIT_FAILED/, `the init or the commit failed: ${out}`);
    assert.match(out, /SNAPSHOT_TREE_MATCH/, `the block did not settle that the snapshot is the reviewed tree: ${out}`);
    assert.equal(status, 0, "the block exited non-zero — a snapshot agent reads that as a failed cut");

    assert.ok(existsSync(join(snap, ".git")), "there is no `.git` in the snapshot — every suite that asks git what ships declines or fails there");
    assert.equal(
      git(snap, "rev-parse", "HEAD^{tree}"),
      git(worktree, "rev-parse", "HEAD^{tree}"),
      "the snapshot's commit does not hold the reviewed tree",
    );
    // The identity flags, pinned where they have an observable effect. The
    // snapshot commit is a mechanism, not a contribution, and nothing about it
    // is the operator's: unflagged, git auto-detects a name and address off the
    // machine (measured in the header) and every review in the fleet stamps
    // whoever ran it onto a commit nobody wrote.
    assert.equal(
      git(snap, "log", "-1", "--format=%an <%ae>"),
      "fleet <fleet@invalid>",
      "the snapshot commit is not attributed to the block's own synthetic identity",
    );
    // The `-f` on `git add`, measured rather than read off the flag: this file
    // is tracked at HEAD, so `git archive` carries it, and the extraction's own
    // `.gitignore` is what would make a plain `git add -A` skip it. Dropping
    // `-f` also breaks the tree compare above — but this assertion names the
    // cause, and the hash comparison cannot.
    assert.equal(
      git(snap, "ls-files", "--error-unmatch", "ignored.txt"),
      "ignored.txt",
      "a tracked file the repo's own .gitignore covers did not make it into the snapshot's index",
    );
    // The exec bit is part of the tree object, so a mode the extraction lost
    // would already have reddened the hash. Asserted anyway because it is the
    // one property a reader checks by hand when a suite behaves differently in
    // the snapshot, and a named assertion beats re-deriving it from a hash.
    assert.match(git(snap, "ls-files", "-s", "nested/run.sh"), /^100755 /, "the executable bit did not survive into the snapshot");
  });

  // The negative control for the test above. Without it, "there is a repository
  // at the snapshot" is satisfiable by an ambient repository ABOVE the snapshot
  // — `$TMPDIR` inside a checkout, a stray `.git` in a temp root — and the pin
  // would pass with the init deleted.
  test(`${name}: without the block's init the same extraction is not a repository`, (t) => {
    const worktree = reviewedRepo(t);
    const lines = render(path, worktree).split("\n");
    const extractOnly = lines.filter((l) => /archive HEAD/.test(l) || /ls -A/.test(l));
    assert.equal(extractOnly.length, 2, "the archive and the probe are no longer one line each — update this control");
    const { snap, out } = cut(t, extractOnly.join("\n"));

    assert.match(out, /SNAPSHOT_NONEMPTY/, "the control's own extraction failed, so it controls nothing");
    assert.ok(!existsSync(join(snap, ".git")), "the control extraction has a `.git` — it is not the pre-fix shape and proves nothing");
    const probe = spawnSync("git", ["-C", snap, "rev-parse", "--show-toplevel"], {
      env: { ...ENV, GIT_CEILING_DIRECTORIES: dirname(snap) },
      encoding: "utf8",
    });
    assert.notEqual(probe.status, 0, "git answered for a bare extraction — the ceiling is wrong, or this environment nests the snapshot inside a repository");
    assert.match(
      probe.stderr,
      /not a git repository/,
      "the bare extraction failed for some reason OTHER than having no repository, so it is not the condition #1056 describes",
    );
  });

  // The ordering, executed. `review-core-snapshot-path.test.mjs` pins that the
  // probe sits above the init as TEXT; this is why that order is load-bearing.
  // A `git archive` that produced nothing — no auth, a dead HEAD — leaves the
  // directory `mkdir -p` made, and `.git` is enough to make it look populated,
  // in every repo.
  test(`${name}: the emptiness probe still sees an empty extraction, and would not above the init`, (t) => {
    const notARepo = scratch(t, "snapshot-repo-norepo-");
    const lines = render(path, notARepo).split("\n");
    const probeAt = lines.findIndex((l) => /ls -A/.test(l));
    const initAt = lines.findIndex((l) => /git init -q/.test(l));
    assert.ok(probeAt !== -1 && initAt > probeAt, "the block no longer probes above its init — the text pin in review-core-snapshot-path.test.mjs is the one to read first");

    const real = cut(t, lines.join("\n"));
    assert.match(
      real.out,
      /SNAPSHOT_EMPTY/,
      `a failed archive must report SNAPSHOT_EMPTY so the caller refuses the tree (#140): ${real.out}`,
    );
    assert.doesNotMatch(real.out, /SNAPSHOT_NONEMPTY/, "the probe called a failed extraction non-empty");
    assert.match(real.out, /SNAPSHOT_TREE_MISMATCH/, "a failed archive is also not the reviewed tree, and the block must say so");

    const moved = [...lines];
    moved.splice(initAt, 1);
    moved.splice(probeAt, 0, lines[initAt]);
    const swapped = cut(t, moved.join("\n"));
    assert.match(
      swapped.out,
      /SNAPSHOT_NONEMPTY/,
      "moving the init above the probe no longer fools the probe — if that is genuinely true the order is free, but it was measured false and the pin above rests on it",
    );
  });

  // What this change can wrongly REFUSE, and the answer it must give when it
  // does: `export-ignore` keeps a tracked file out of `git archive`, so the
  // snapshot genuinely is not the reviewed tree. The block reports that rather
  // than a match — and the review still RUNS, because refusing would trade a
  // wrong test count for no coverage at all, which is this defect's own
  // expensive half (two dimensions in one run filed nothing over a suite they
  // could not attribute).
  test(`${name}: a snapshot the archive could not fill reports the mismatch and does not cancel the review`, (t) => {
    const worktree = reviewedRepo(t, { exportIgnore: true });
    const { snap, out } = cut(t, render(path, worktree));

    assert.ok(!existsSync(join(snap, "plain.txt")), "the export-ignore fixture did not actually drop a file, so it exercises nothing");
    assert.match(out, /SNAPSHOT_TREE_MISMATCH/, `an archive missing a tracked file must not report a match: ${out}`);
    assert.doesNotMatch(out, /SNAPSHOT_TREE_MATCH/, "the block reported both outcomes");
    assert.match(out, /SNAPSHOT_TREE_MISMATCH=snapshot [0-9a-f]{40} vs commit [0-9a-f]{40}/, "the mismatch names neither hash — a reader cannot tell which tree was measured");
  });

  // Both prompts that order a suite run, and the payload. A fact reported to
  // the caller and never told to the agent measuring in that environment is
  // half a fix: the specialist is the one deciding whether a red is a finding.
  test(`${name}: both suite-running prompts and the payload carry what the run is evidence about`, () => {
    const code = stripComments(readFileSync(path, "utf8"));
    const specialist = Pin.of(code, "code").between("READ ONLY FROM THE SNAPSHOT", "Report only what you RAN", "the specialist prompt").text;
    const refuter = Pin.of(code, "code").between("Try to REFUTE this finding", "{ label: `verify:", "the refuter prompt").text;
    assert.match(specialist, /\$\{environmentNote\(snap\)\}/, "the specialist prompt no longer says what its own suite run is evidence about — a dimension then reads a skip or a red as a fact about the tree");
    assert.match(refuter, /\$\{environmentNote\(snap\)\}/, "the refuter prompt no longer carries it — a refuter that runs the suite to check a finding draws the same wrong conclusion");
    assert.match(code, /testEnvironment: environmentNote\(snap\)/, "the returned payload no longer carries the measurement environment — the controller is back to reading a count with nothing saying where it was taken");
  });

  // #1056 Finding 3: `unset GIT_DIR GIT_WORK_TREE GIT_INDEX_FILE` used to sit
  // INSIDE the init's own subshell, so the SHA capture, the archive and the
  // tree-hash compare — all of them OUTSIDE that subshell — ran with an
  // ambient GIT_DIR still outranking every `-C`. Measured: pointed at an
  // unrelated repository, the old block archived and compared THAT repo
  // instead of the worktree, and reported SNAPSHOT_TREE_MATCH for it. The
  // fix hoists the clearing to the top of the whole block.
  test(`${name}: an ambient GIT_DIR naming an unrelated repository does not retarget the snapshot`, (t) => {
    const worktree = reviewedRepo(t);
    const stranger = scratch(t, "snapshot-repo-stranger-");
    git(stranger, "init", "-q");
    writeFileSync(join(stranger, "stranger.txt"), "stranger\n");
    git(stranger, "add", "-A");
    git(stranger, "-c", "user.name=fixture", "-c", "user.email=fixture@invalid", "commit", "-q", "-m", "stranger");

    const { snap, out } = cut(t, renderWithUnset(path, worktree), { env: { ...ENV, GIT_DIR: join(stranger, ".git") } });

    assert.ok(!existsSync(join(snap, "stranger.txt")), `an ambient GIT_DIR retargeted the archive at the unrelated repository: ${out}`);
    assert.ok(existsSync(join(snap, "plain.txt")), `the archive did not pull from the worktree under review: ${out}`);
    assert.match(out, /SNAPSHOT_TREE_MATCH\b/, `an ambient GIT_DIR pointed at an unrelated repository must not stop the block from settling the real tree: ${out}`);
  });

  // #1056 Finding 4: an ambient GIT_TEMPLATE_DIR with no `info/` subdirectory
  // makes `git init` skip populating `.git/info`. Nothing in the block writes
  // there: what the Install step leaves behind reads clean by the repository's
  // own `.gitignore`, which the archive carries, so a snapshot cut under such
  // a template still settles the tree and still reads clean after the install.
  test(`${name}: an ambient GIT_TEMPLATE_DIR with no info/ still leaves the snapshot clean after the Install step`, (t) => {
    const worktree = installedRepo(t);
    const emptyTemplate = scratch(t, "snapshot-repo-template-");
    const { snap, out } = cut(t, renderWithUnset(path, worktree), { env: { ...ENV, GIT_TEMPLATE_DIR: emptyTemplate } });

    assert.match(out, /SNAPSHOT_TREE_MATCH/, `an ambient GIT_TEMPLATE_DIR must not stop the init from settling the tree: ${out}`);
    assert.match(out, /^SNAPSHOT_INSTALL_EXIT=0$/m, `the Install step did not run to exit 0 under the ambient template: ${out}`);
    assert.ok(existsSync(join(snap, ".deps", "marker")), "the Install step wrote nothing, so the clean status below proves nothing about what it installs");
    assert.equal(
      git(snap, "status", "--porcelain", "--untracked-files=all"),
      "",
      "an ambient GIT_TEMPLATE_DIR left the snapshot reading dirty after the Install step",
    );
  });

  // #1083's remaining half, executed. #1129 gave every run its own root and
  // said in the same breath that nothing removes it; this is the line that
  // does — `reclaim-scratch.mjs --pr`, reached through a HOME whose
  // `fleet-run` runs this checkout's scripts — and every fixture below pins
  // one property of it:
  //
  //   the line DELETED            -> `run-staleaa` survives
  //   the age rule dropped        -> `run-recentb` is deleted
  //   a descent past `pr<N>/`     -> the nested `run-` under a LIVE root goes
  //   the `run-*` filter dropped  -> `snapshot-keep-me` goes
  //   the directory filter dropped -> the stale FILE goes
  //
  // Nine days and five, rather than one age and a fresh directory: the pair
  // BRACKETS the cutoff, so widening it to a decade (a prune that never fires
  // again) reds on the nine-day root and tightening it to a day reds on the
  // five-day one. A fresh directory would pin neither, and this run's OWN root
  // is excluded by the same gate the five-day fixture measures, at four orders
  // of magnitude more margin — `mktemp -d` creates it milliseconds earlier —
  // so it is not a sixth fixture here.
  test(`${name}: the prune takes run roots nothing has touched for a week and leaves every other entry standing`, (t) => {
    const root = scratch(t, "snapshot-repo-prune-");
    const parent = join(root, "pr7");
    const stale = join(parent, "run-staleaa");
    const recent = join(parent, "run-recentb");
    const nested = join(recent, "verify-types", "run-nestedc");
    const foreign = join(parent, "snapshot-keep-me");
    const staleFile = join(parent, "run-stalefile");

    mkdirSync(nested, { recursive: true });
    mkdirSync(stale, { recursive: true });
    mkdirSync(foreign, { recursive: true });
    writeFileSync(staleFile, "");
    // Deepest first. Creating a child sets its parent's mtime to now, so each
    // directory is aged after its children exist, or the fixture ages nothing
    // and the depth assertion below passes vacuously.
    const age = (p, days) => {
      const when = (Date.now() - days * DAY) / 1000;
      utimesSync(p, when, when);
    };
    age(nested, 9);
    age(stale, 9);
    age(foreign, 9);
    age(staleFile, 9);
    age(dirname(nested), 5);
    age(recent, 5);

    const r = spawnSync("sh", ["-c", renderPrune(path, root, 7)], { env: pruneEnv(t), encoding: "utf8" });

    assert.equal(r.status, 0, `the prune exited non-zero on a healthy per-PR parent: ${r.stderr}`);
    assert.doesNotMatch(
      r.stdout ?? "",
      /SNAPSHOT_PRUNE_FAILED/,
      `the prune named a failure on a parent it could read and write: ${r.stderr}`,
    );
    assert.equal(
      r.stdout ?? "",
      "",
      `a healthy prune printed to the snapshot step's stdout (a \`grep -c\` count or the receipt itself instead of a quiet \`grep -q\`) — the agent running this block reads that output: ${r.stdout}`,
    );

    assert.ok(
      !existsSync(stale),
      "a run root nothing has touched for nine days survived the prune — #1083's growth half is back and the tree grows without bound",
    );
    assert.ok(
      existsSync(recent),
      "a five-day-old run root was removed — a fix-applier outlives the review that produced its findings and reads absolute paths into that tree (#1129), which is the trade that ticket refused",
    );
    assert.ok(
      existsSync(nested),
      "the prune descended into a live run root and took a refuter's own `run-`-named fixture with it — the depth bound is gone, so the prune now reaches inside trees it must not touch",
    );
    assert.ok(
      existsSync(foreign),
      "the prune removed an entry outside the `run-` namespace this script mints — its blast radius is no longer the roots it owns, and the per-PR parent holds whatever the caller put there",
    );
    assert.ok(
      existsSync(staleFile),
      "the prune removed a stale FILE named like a run root — a run root is a directory `mktemp -d` created",
    );
  });

  // The mapping's other half: the line reads the receipt, not the exit
  // status, so a prune that prints no receipt at all — a `fleet-run` that
  // cannot find the script — names its failure like one that failed a
  // removal, and the step still goes on.
  test(`${name}: a prune that prints no receipt prints SNAPSHOT_PRUNE_FAILED and the step continues`, (t) => {
    const root = scratch(t, "snapshot-repo-prune-noreceipt-");
    const r = spawnSync("sh", ["-c", `${renderPrune(path, root, 7)}\necho AFTER_PRUNE`], {
      env: { ...ENV, HOME: scratch(t, "snapshot-repo-emptyhome-") }, encoding: "utf8",
    });

    assert.match(r.stdout ?? "", /SNAPSHOT_PRUNE_FAILED/, `a prune that printed no receipt went unreported: ${r.stdout}${r.stderr}`);
    assert.match(r.stdout ?? "", /AFTER_PRUNE/, "a failed prune stopped the snapshot step");
  });

  // #2322. A fixture that drops its own read bit, or a darwin file carrying the
  // user-immutable flag, made the plain `rm -rf` fail on that root — so it
  // stayed forever and every later review of the PR printed
  // SNAPSHOT_PRUNE_FAILED. The prune now restores owner rwx and clears darwin's
  // user flags on the roots it SELECTED, then removes them.
  test(`${name}: the prune removes an aged run root a chmod 000 directory used to wedge`, (t) => {
    const root = scratch(t, "snapshot-repo-prune-perm-");
    const parent = join(root, "pr7");
    const stale = lockedRunRoot(parent, "run-staleaa", 9);
    try {
      const r = spawnSync("sh", ["-c", renderPrune(path, root, 7)], { env: pruneEnv(t), encoding: "utf8" });

      assert.doesNotMatch(r.stdout ?? "", /SNAPSHOT_PRUNE_FAILED/, `the prune named a failure on a root it can normalise: ${r.stderr}`);
      assert.equal(r.status, 0, `the prune exited non-zero: ${r.stderr}`);
      assert.ok(!existsSync(stale), "an aged run root holding a chmod 000 directory survived the prune — it now stays forever and every later review prints SNAPSHOT_PRUNE_FAILED");
    } finally {
      unlock(parent);
    }
  });

  // The other half: normalising is a mutation, and one applied before
  // selection, or to the whole parent, would rewrite modes in trees a
  // fix-applier still reads — pinned by mode rather than by existence. Run
  // through the whole first shell block, not the prune line alone: a stray
  // `chmod -R` on the parent on a line of its own never runs in a test that
  // lifts only the prune. SNAPSHOT_TREE_MATCH is the control that the block
  // ran to its end, past every line that could have done it.
  test(`${name}: the snapshot block leaves the modes inside a run root younger than the cut-off alone`, (t) => {
    const worktree = reviewedRepo(t);
    const { runRootParent, script } = snapshotBlock(path, scratch(t, "snapshot-repo-block-"), 7, worktree);
    const stale = lockedRunRoot(runRootParent, "run-staleaa", 9);
    const recent = lockedRunRoot(runRootParent, "run-recentb", 5);
    try {
      const r = spawnSync("sh", ["-c", script], { env: pruneEnv(t), encoding: "utf8" });

      assert.match(r.stdout ?? "", /SNAPSHOT_TREE_MATCH/, `the block did not run to its end, so it measured nothing past the line it stopped on: ${r.stdout}${r.stderr}`);
      assert.doesNotMatch(r.stdout ?? "", /SNAPSHOT_PRUNE_FAILED/, `the prune named a failure on a root it can normalise: ${r.stderr}`);
      assert.ok(!existsSync(stale), "the aged run root survived the block, so its prune selected nothing and the young root's modes prove nothing");
      assert.equal(
        statSync(join(recent, "locked")).mode & 0o777,
        0,
        "the snapshot block changed a mode inside a run root younger than the cut-off — normalisation reached a tree the prune did not select",
      );
    } finally {
      unlock(runRootParent);
    }
  });

  // #2322, #2370. On darwin a user flag wedges the removal too: `uchg` refuses
  // every change and `uappnd` refuses the unlink, and on a directory either
  // one also refuses the `chmod` that makes a `000` directory readable again —
  // while `chflags -R` cannot read a `000` directory it has just unflagged. So
  // a directory's flag and mode have to come off together, before anything
  // inside it is read, at every depth and on the run root itself. The `uappnd`
  // file whose mode already grants owner rwx is the shape where `chmod -R`
  // exits 0 over a flag.
  for (const [shape, opts] of [
    ["a uchg file inside a chmod 000 directory", { fileFlag: "uchg" }],
    ["a uappnd file whose own mode leaves chmod nothing to change", { fileFlag: "uappnd", fileMode: 0o700 }],
    ["a directory that is both uchg and chmod 000", { dirFlag: "uchg" }],
    ["a directory that is both uappnd and chmod 000", { dirFlag: "uappnd" }],
    ["a uchg file inside a directory that is both uchg and chmod 000", { fileFlag: "uchg", dirFlag: "uchg" }],
    ["a uchg, chmod 000 directory inside another", { dirFlag: "uchg", nested: true }],
    ["its own uchg and chmod 000 bits", { rootFlag: "uchg" }],
    ["its own uappnd and chmod 000 bits", { rootFlag: "uappnd" }],
    ["its own uchg and chmod 000 bits over a uchg, chmod 000 directory", { rootFlag: "uchg", dirFlag: "uchg" }],
  ]) {
    test(`${name}: on darwin the prune removes an aged run root with ${shape}`, { skip: process.platform !== "darwin" && "chflags/uchg/uappnd are darwin's" }, (t) => {
      const root = scratch(t, "snapshot-repo-prune-flags-");
      const parent = join(root, "pr7");
      const stale = lockedRunRoot(parent, "run-staleaa", 9, opts);
      try {
        const r = spawnSync("sh", ["-c", renderPrune(path, root, 7)], { env: pruneEnv(t), encoding: "utf8" });

        assert.doesNotMatch(r.stdout ?? "", /SNAPSHOT_PRUNE_FAILED/, `the prune named a failure on a root it can normalise: ${r.stderr}`);
        assert.equal(r.status, 0, `the prune exited non-zero: ${r.stderr}`);
        assert.ok(!existsSync(stale), `an aged run root with ${shape} survived the prune — it now stays forever and every later review prints SNAPSHOT_PRUNE_FAILED`);
      } finally {
        unlock(parent);
      }
    });
  }

  // The accept case on a host without `chflags`: the flag step is skipped, not
  // treated as a failure, so the permission case still succeeds there.
  test(`${name}: without chflags on PATH the prune still removes an aged run root holding a chmod 000 directory`, (t) => {
    const root = scratch(t, "snapshot-repo-prune-noflags-");
    const parent = join(root, "pr7");
    const stale = lockedRunRoot(parent, "run-staleaa", 9);
    const bin = scratch(t, "snapshot-repo-prune-bin-");
    for (const tool of ["sh", "find", "chmod", "rm", "grep"]) {
      const real = execFileSync("sh", ["-c", `command -v ${tool}`], { env: ENV, encoding: "utf8" }).trim();
      symlinkSync(real, join(bin, tool));
    }
    const env = { ...pruneEnv(t), PATH: bin };
    try {
      const probe = spawnSync(join(bin, "sh"), ["-c", "command -v chflags"], { env, encoding: "utf8" });
      assert.notEqual(probe.status, 0, "chflags is still reachable on the narrowed PATH, so this case measures nothing");

      const r = spawnSync(join(bin, "sh"), ["-c", renderPrune(path, root, 7)], { env, encoding: "utf8" });

      assert.doesNotMatch(r.stdout ?? "", /SNAPSHOT_PRUNE_FAILED/, `a host without chflags reported a prune failure: ${r.stderr}`);
      assert.equal(r.status, 0, `the prune exited non-zero without chflags: ${r.stderr}`);
      assert.ok(!existsSync(stale), "without chflags the prune left an aged run root holding a chmod 000 directory");
    } finally {
      unlock(parent);
    }
  });

  // A removal normalisation cannot rescue still refuses by name, and the
  // snapshot step goes on: a parent the prune cannot write is outside what it
  // normalises, so `rm -rf` genuinely fails there and the receipt's
  // `failed[]` names it.
  test(`${name}: a removal that still fails prints SNAPSHOT_PRUNE_FAILED and the step continues`, { skip: process.getuid?.() === 0 && "root ignores the read-only parent" }, (t) => {
    const root = scratch(t, "snapshot-repo-prune-fail-");
    const parent = join(root, "pr7");
    const stale = lockedRunRoot(parent, "run-staleaa", 9);
    chmodSync(parent, 0o555);
    try {
      const r = spawnSync("sh", ["-c", `${renderPrune(path, root, 7)}\necho AFTER_PRUNE`], { env: pruneEnv(t), encoding: "utf8" });

      assert.match(r.stdout ?? "", /SNAPSHOT_PRUNE_FAILED/, `a run root the prune could not remove went unreported: ${r.stdout}`);
      assert.match(r.stdout ?? "", /AFTER_PRUNE/, "a failed prune stopped the snapshot step");
      assert.equal(r.status, 0, `a failed prune ended the step non-zero: ${r.stderr}`);
      assert.ok(existsSync(stale), "the fixture's run root was removed, so this case exercised no failure");
    } finally {
      unlock(parent);
    }
  });

  // The prune also evicts the trees in a run root it keeps: a tree whose
  // ignored path cannot be removed is named in `failed[]`, so the step prints
  // SNAPSHOT_PRUNE_FAILED and goes on — and the other trees are still evicted.
  test(`${name}: an eviction that fails in a kept run root prints SNAPSHOT_PRUNE_FAILED, the step continues and the other trees are evicted`, { skip: process.getuid?.() === 0 && "root ignores the read-only parent" }, (t) => {
    const root = scratch(t, "snapshot-repo-evict-fail-");
    const run = join(root, "pr7", "run-recentaa");
    const healthy = makeTree(join(run, "snapshot-abc1234"));
    const stuck = makeTree(join(run, "correctness", "copy"), { installed: ["sub/node_modules/pkg/index.js"] });
    chmodSync(join(stuck, "sub"), 0o555);
    try {
      const r = spawnSync("sh", ["-c", `${renderPrune(path, root, 7)}\necho AFTER_PRUNE`], { env: pruneEnv(t), encoding: "utf8" });

      assert.match(r.stdout ?? "", /SNAPSHOT_PRUNE_FAILED/, `a tree the prune could not evict went unreported: ${r.stdout}`);
      assert.match(r.stdout ?? "", /AFTER_PRUNE/, "a failed eviction stopped the snapshot step");
      assert.equal(r.status, 0, `a failed eviction ended the step non-zero: ${r.stderr}`);
      assert.ok(existsSync(join(stuck, "sub", "node_modules")), "the fixture's ignored path was removed, so this case exercised no failure");
      assert.ok(!existsSync(join(healthy, "node_modules")), "a tree beside the failing one was not evicted");
    } finally {
      chmodSync(join(stuck, "sub"), 0o755);
    }
  });

  test(`${name}: a healthy prune over a kept run root evicts its trees and prints nothing`, (t) => {
    const root = scratch(t, "snapshot-repo-evict-ok-");
    const tree = makeTree(join(root, "pr7", "run-recentaa", "snapshot-abc1234"));

    const r = spawnSync("sh", ["-c", renderPrune(path, root, 7)], { env: pruneEnv(t), encoding: "utf8" });

    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout ?? "", "", "a healthy prune printed to the snapshot step's stdout");
    assert.ok(!existsSync(join(tree, "node_modules")), "the prune left an installed directory in a kept run root's tree");
    assert.ok(existsSync(join(tree, "tracked.txt")));
  });

  // A directory the eviction cannot evaluate — a tree whose .git git will not
  // answer for, and a directory nobody can list — is named in the receipt's
  // `skipped`, never `failed`, so the step stays quiet about it.
  test(`${name}: a kept run root holding a tree git will not answer for and a mode-000 directory prints nothing, and the other trees are evicted`, { skip: process.getuid?.() === 0 && "root reads a mode-000 directory" }, (t) => {
    const root = scratch(t, "snapshot-repo-evict-skip-");
    const run = join(root, "pr7", "run-recentaa");
    const healthy = makeTree(join(run, "snapshot-abc1234"));
    const broken = makeTree(join(run, "correctness", "copy"));
    chmodSync(join(broken, ".git"), 0);
    const locked = join(run, "locked");
    mkdirSync(locked, { recursive: true });
    chmodSync(locked, 0);
    try {
      const r = spawnSync("sh", ["-c", `${renderPrune(path, root, 7)}\necho AFTER_PRUNE`], { env: pruneEnv(t), encoding: "utf8" });

      assert.equal(r.status, 0, r.stderr);
      assert.equal(r.stdout ?? "", "AFTER_PRUNE\n", `a skipped directory made the prune print: ${r.stdout}`);
      assert.ok(!existsSync(join(healthy, "node_modules")), "a tree beside the skipped ones was not evicted");
      assert.ok(existsSync(join(broken, "node_modules")), "a tree git would not answer for was evicted");
    } finally {
      unlock(root);
    }
  });

  // #1616. The ref-head operand, measured where it is PRODUCED rather than
  // where it is consumed — the two guards that compare against it were never
  // the defect, and this ticket changed neither. Six shapes, because the
  // class is neither the fork/same-repo binary it first reads as, nor the
  // resolves/resolves-nowhere binary the original fallback assumed: a
  // same-repo PR, whose branch ref resolves; a cross-repo PR whose branch
  // NAME collides with an unrelated branch `origin` already carries (this
  // fix's own target — the old empty-triggered fallback let that collision
  // silently answer with the wrong repository's commit); a cross-repo PR
  // whose branch simply resolves nowhere, the ordinary case; a same-repo PR
  // whose branch ref resolves nowhere (a branch since deleted on `origin`,
  // unrelated to crossRepo); a PR where neither ref answers; and an origin
  // that cannot be reached at all. The last two are the accept-on-absent path
  // this ticket deliberately left alone, pinned here so "the fallback fires"
  // cannot quietly become "something is always reported".
  test(`${name}: a PR whose branch ref resolves reports it, and never reads the PR ref`, (t) => {
    const { worktree, branchSha, pullSha } = remoteFixture(t);
    const bin = tracingGit(t);
    const r = readRef(renderRefs(path, worktree, PR), bin.dir);

    assert.equal(r.status, 0, `the reads exited non-zero against a healthy origin: ${r.err}`);
    assert.equal(
      r.out,
      branchSha,
      "a same-repo PR no longer reports the branch ref — #1513 chose that operand and the fallback was not allowed to move it",
    );
    const reads = bin.reads();
    assert.equal(
      reads.length,
      1,
      `a PR whose branch ref answered paid ${reads.length} ref reads instead of 1 — the fallback is either unguarded or runs first, and every same-repo review now pays a second network round-trip: ${reads.join(" | ")}`,
    );
    assert.match(reads[0], /refs\/heads\//, `the one read was not the branch ref: ${reads[0]}`);
  });

  // #1616's actual defect, reproduced directly: `isCrossRepository` was never
  // read, so a fork PR whose branch happens to share a NAME with something
  // `origin` can already resolve — a real base-repo branch, not a
  // hypothetical — silently answered with THAT commit instead of the fork's
  // own head. GitHub does not require a fork's branch name to be unique
  // against the base repository, so this fixture (the SAME one the accept
  // test above uses — `refs/heads/<branch>` on `origin` carrying an unrelated
  // commit, plus the base repo's own copy of the fork's real head under
  // `refs/pull/<pr>/head`) is exactly what a colliding fork PR looks like on
  // the base repo's remote, not a contrived edge case.
  test(`${name}: a cross-repo PR whose branch collides with a base-repo branch reports the PR's own head, never the collision`, (t) => {
    const { worktree, branchSha, pullSha } = remoteFixture(t);
    const bin = tracingGit(t);
    const r = readRef(renderRefs(path, worktree, PR), bin.dir, BRANCH, "true");

    assert.equal(r.status, 0, `the reads exited non-zero against a colliding origin: ${r.err}`);
    assert.notEqual(
      r.out,
      branchSha,
      "a cross-repo PR reported the base repo's same-named branch instead of its own head — the collision this ticket exists to close",
    );
    assert.equal(r.out, pullSha, "a cross-repo PR did not report its own head from refs/pull/<pr>/head");
    const reads = bin.reads();
    assert.equal(
      reads.length,
      1,
      `a cross-repo PR paid ${reads.length} ref reads instead of 1 — the branch-ref read must not run at all once the PR is cross-repo, colliding name or not: ${reads.join(" | ")}`,
    );
    assert.match(reads[0], new RegExp(`refs/pull/${PR}/head`), `the one read was not the PR's own ref on the base repo: ${reads[0]}`);
  });

  // The ordinary fork, no collision: `refs/heads/<branch>` does not exist on
  // `origin` at all. `isCrossRepository` gates on the repository relationship,
  // not on whether a collision happens to be present, so this case must also
  // skip the branch-ref read entirely rather than attempt-then-fall-back.
  test(`${name}: a cross-repo PR with no colliding branch skips the branch-ref read entirely`, (t) => {
    const { worktree, pullSha } = remoteFixture(t, { branchRef: false });
    const bin = tracingGit(t);
    const r = readRef(renderRefs(path, worktree, PR), bin.dir, BRANCH, "true");

    assert.equal(r.status, 0, `the reads exited non-zero against a fork-shaped origin: ${r.err}`);
    assert.equal(r.out, pullSha, "a cross-repo PR did not report its own head from refs/pull/<pr>/head");
    const reads = bin.reads();
    assert.equal(
      reads.length,
      1,
      `a cross-repo PR paid ${reads.length} ref reads instead of 1 — the branch-ref read must not even be attempted once the PR is cross-repo: ${reads.join(" | ")}`,
    );
    assert.match(reads[0], new RegExp(`refs/pull/${PR}/head`), `the one read was not the PR's own ref on the base repo: ${reads[0]}`);
  });

  // The residual empty-triggered fallback, unrelated to crossRepo: a
  // same-repo PR (`isCrossRepository` false) whose branch was deleted on
  // `origin` after the PR opened. This is the shape the ORIGINAL #1616 fix
  // covered and this ticket's own fix must not have narrowed.
  test(`${name}: a same-repo PR whose branch ref resolves nowhere falls back to the PR's own ref on the base repo`, (t) => {
    const { worktree, pullSha } = remoteFixture(t, { branchRef: false });
    const bin = tracingGit(t);
    const r = readRef(renderRefs(path, worktree, PR), bin.dir);

    assert.equal(r.status, 0, `the reads exited non-zero against a fork-shaped origin: ${r.err}`);
    assert.equal(
      r.out,
      pullSha,
      "a same-repo PR whose branch ref resolves nowhere still reports no ref head — the operand stays permanently absent and the wrong-commit backstop cannot fire",
    );
    const reads = bin.reads();
    assert.equal(reads.length, 2, `expected the branch read and then the PR-ref read, got: ${reads.join(" | ")}`);
    assert.match(reads[0], /refs\/heads\//, `the branch ref was not read FIRST: ${reads[0]}`);
    assert.match(reads[1], new RegExp(`refs/pull/${PR}/head`), `the fallback did not read the PR's own ref on the base repo: ${reads[1]}`);
  });

  test(`${name}: neither ref resolving reports nothing, and does not fail the cut`, (t) => {
    const { worktree } = remoteFixture(t, { branchRef: false, pullRef: false });
    const r = readRef(renderRefs(path, worktree, PR), tracingGit(t).dir);

    assert.equal(r.out, "", `a PR neither ref names reported something as its ref head: ${r.out}`);
    assert.equal(r.status, 0, `the reads exited non-zero with both refs absent: ${r.err}`);
  });

  // The reason the compares treat an absent operand as "no opinion" in the
  // first place, and the one this ticket must not have turned into a refusal:
  // an unreachable origin has to come back empty, never as a value and never as
  // a non-zero exit the snapshot agent reads as a failed cut.
  test(`${name}: an unreachable origin reports nothing rather than failing the cut`, (t) => {
    const worktree = scratch(t, "snapshot-refs-wt-");
    git(worktree, "init", "-q");
    git(worktree, "remote", "add", "origin", join(worktree, "no-such-remote.git"));
    const r = readRef(renderRefs(path, worktree, PR), tracingGit(t).dir);

    assert.equal(r.out, "", `a failed read put a value in the operand: ${r.out}`);
    assert.equal(
      r.status,
      0,
      "a failed ref read exits non-zero out of the block — an unreachable origin now cancels a runnable review instead of skipping the compare",
    );
  });
}

// `environmentNote`'s two regimes, read as a consumer reads them.
test("environmentNote says a verified snapshot measures the tree, and an unverified one does not", () => {
  const verified = environmentNote({ repoVerified: true });
  assert.doesNotMatch(verified, /UNVERIFIED/, "a verified environment is reported as unverified — every run now reads as degraded, and a reader who sees that on healthy runs stops reading it");
  // `phrase()`, not a literal: this prose is hard-wrapped at ~78 columns, so
  // every inter-word gap in it may be a newline, and a pin that reds on a
  // rewrap is one the next reader edits around.
  assert.match(verified, Pin.phrase("what a checkout at that commit does"), "the verified branch no longer says the suite measures what a checkout does, which is the whole claim the tree-hash compare buys");

  const failed = environmentNote({ repoVerified: false, repoError: "SNAPSHOT_INIT_FAILED" });
  assert.match(failed, /UNVERIFIED/, "a degraded environment is not announced");
  assert.match(failed, /SNAPSHOT_INIT_FAILED/, "the reason is dropped — the payload says the environment differs without saying why, which is what a reader needs to tell an artifact from a regression");
  assert.match(failed, Pin.phrase("NOT a validation of the tree"), "the consequence is dropped — a reader is left to infer that the counts mean less than they look like");

  // Absent, not false: an agent that omitted the field must not read as a
  // verified environment. The schema's `required` is what should prevent it;
  // this is the same belt-and-braces `snapshotMissing` applies to
  // `pathVerified`, at the layer that has to be right if that one is bypassed.
  assert.match(environmentNote({}), /UNVERIFIED/, "an omitted repoVerified reads as a verified environment");
  assert.match(environmentNote(null), /UNVERIFIED/, "a dead snapshot agent reads as a verified environment");
  // A string is not a boolean: `=== true` is deliberate, since a schema bypass
  // or a hand-built fixture can carry the word rather than the value.
  assert.match(environmentNote({ repoVerified: "true" }), /UNVERIFIED/, "a non-boolean truthy value reads as a verified environment");

  // #1056 Finding 5: SNAPSHOT_TREE_MISMATCH means the init SUCCEEDED — the
  // snapshot IS a git repository, just not one holding the reviewed tree —
  // which is a different cause than SNAPSHOT_INIT_FAILED (no repository at
  // all). Repo-gated tests behave differently under it: they actually RUN
  // there, so a failure is a real measurement of a DIFFERENT tree, not the
  // "every test that needs one skips or fails" story the init-failed case
  // tells.
  const mismatched = environmentNote({ repoVerified: false, repoError: "SNAPSHOT_TREE_MISMATCH=snapshot aaa vs commit bbb" });
  assert.match(mismatched, /UNVERIFIED/, "a mismatched tree is not announced as degraded");
  assert.match(mismatched, /SNAPSHOT_TREE_MISMATCH=snapshot aaa vs commit bbb/, "the mismatch reason is dropped — a reader cannot tell which tree was measured");
  assert.match(mismatched, Pin.phrase("the snapshot IS a git repository"), "the mismatch case no longer says the init succeeded — it reads as no repository at all, which is the wrong cause");
  assert.doesNotMatch(
    mismatched,
    Pin.phrase("NOT a validation of the tree"),
    "the mismatch case still carries the init-failed consequence, which claims repo-gated tests skip or fail there when they actually RUN against the wrong tree",
  );
});

// The snapshot's dependencies are whatever the Recipe's Install step writes,
// run in the snapshot from its root, after the commit and the tree compare.
// The fixture installs into `.deps/` — not `node_modules`, the one layout the
// block used to provision by hand — and its suite passes only where that
// directory exists, so a green run here is a snapshot the Install step
// provisioned and nothing else. The control cuts the same fixture with the
// block's Install step lines taken out, which is the block before the Install
// step existed for any layout but `node_modules`: the same suite is red there.
test("an Install step that writes an ignored dependency directory other than node_modules gives a snapshot whose suite passes, and reads clean", (t) => {
  const worktree = installedRepo(t);
  const lines = render(SOURCES[0][1], worktree).split("\n");
  const { snap, out, status } = cut(t, lines.join("\n"));

  assert.equal(status, 0, `the block exited non-zero — a snapshot agent reads that as a failed cut: ${out}`);
  assert.match(out, /SNAPSHOT_TREE_MATCH/, `the fixture's own cut failed: ${out}`);
  assert.match(out, /^SNAPSHOT_INSTALL_STEP=sh \.\/install\.sh$/m, `the block did not read the fixture's Install step off its Recipe cache: ${out}`);
  assert.match(out, /^SNAPSHOT_INSTALL_EXIT=0$/m, `the Install step did not run to exit 0 in the snapshot: ${out}`);
  assert.ok(existsSync(join(snap, ".deps", "marker")), "the Install step did not run from the snapshot's root — nothing it installs is there");
  assert.equal(runSuite(snap), 0, "the Test entrypoint fails in the snapshot the Install step provisioned");
  // The repository's own `.gitignore` covers what the install wrote, so the
  // snapshot reads clean and the block reports nothing untracked — and the
  // commit, taken before the install, still holds the reviewed tree.
  assert.doesNotMatch(out, /SNAPSHOT_UNTRACKED=/, `the block reported an untracked path the repository's own ignore rules cover: ${out}`);
  assert.equal(git(snap, "status", "--porcelain", "--untracked-files=all"), "", "the snapshot reads dirty after the Install step");
  assert.equal(git(snap, "rev-parse", "HEAD^{tree}"), git(worktree, "rev-parse", "HEAD^{tree}"), "the snapshot's commit no longer holds the reviewed tree after the Install step");

  const control = cut(t, lines.filter((l) => !l.includes("$INSTALL")).join("\n"));
  assert.match(control.out, /SNAPSHOT_TREE_MATCH/, `the control's own cut failed, so it controls nothing: ${control.out}`);
  assert.notEqual(runSuite(control.snap), 0, "the suite passes in a snapshot no Install step ran in — the fixture does not need its install, so the case above proves nothing");
});

// The omp agent shell sets `CI=true` (#3445), and an install script that skips under it
// installs no git hooks in a fresh worktree. The block runs the Install step
// with `CI` unset, in the subshell that runs it and nowhere else. EXECUTED: the
// fixture's Install step writes a marker only when `CI` is empty, the block is
// cut with `CI=true` exported, and the marker has to be there. The control runs
// the same Install step under the same `CI=true` outside the block, where the
// marker must NOT appear, and once more with `CI` unset, where it must — a
// fixture whose marker did not turn on `CI` would prove nothing. The emitted
// command text is pinned too: that is the line a snapshot agent runs.
//
// The ceiling of the executed half: `cut()` runs the block under plain `sh`,
// where `unset CI && sh -c "$INSTALL"` and `env -u CI sh -c "$INSTALL"` both
// clear `CI` in the child, so the marker is written for either form and a
// revert to `unset CI` leaves it green. The hazard is in the agent's bash
// tool, where one `unset CI` exposes an inherited `CI=true` and `env -u CI`
// does not. The text pins on the emitted Install line, this regex and the
// ones in review-core-testcmd.test.mjs and review-core-snapshot-path.test.mjs,
// are therefore the only guard against that revert, and they must stay exact.
// The tool's shell is not modelled here, and no `bash` is spawned.
test("the Install step runs with CI unset: an install that skips under CI still writes its marker when the block is cut under CI=true", (t) => {
  const install = `${DEPS_INSTALL} && { test -z "$CI" && echo hooks > .deps/hook-marker || true; }`;
  const worktree = installedRepo(t, { install });
  const lines = render(SOURCES[0][1], worktree);
  const installLine = lines.split("\n").find((l) => l.includes('sh -c "$INSTALL"'));
  assert.ok(installLine, "the block has no line that runs the Install step");
  assert.match(installLine, /env -u CI sh -c "\$INSTALL"/, `the emitted Install line does not run the Install step with CI removed from its environment: ${installLine}`);

  // A line after the block reads `CI` back: the `env -u` is the Install step's
  // own, so the block's shell still holds the inherited value once it has run.
  const { snap, out } = cut(t, `${lines}\necho "CI_AFTER_BLOCK=\${CI-unset}"`, { env: { ...ENV, CI: "true" } });
  assert.match(out, /^SNAPSHOT_INSTALL_EXIT=0$/m, `the Install step did not run to exit 0 in the snapshot: ${out}`);
  assert.ok(existsSync(join(snap, ".deps", "hook-marker")), "the Install step saw CI under the block, so the install that skips under CI skipped");
  assert.match(out, /^CI_AFTER_BLOCK=true$/m, `the block unset CI outside the Install subshell — a later command in the block no longer sees it: ${out}`);

  const control = scratch(t, "snapshot-repo-ci-control-");
  const runInstall = (cwd, ci) => spawnSync("sh", ["-c", `mkdir -p .deps && ${install}`], { cwd, env: { ...ENV, CI: ci }, encoding: "utf8" });
  const underCi = runInstall(control, "true");
  assert.equal(underCi.status, 0, `the control's Install step did not run to exit 0, so it controls nothing: ${underCi.stderr}`);
  assert.ok(!existsSync(join(control, ".deps", "hook-marker")), "the fixture's Install step writes its marker under CI=true, so the case above proves nothing");
  const unset = scratch(t, "snapshot-repo-ci-unset-");
  const withoutCi = runInstall(unset, undefined);
  assert.equal(withoutCi.status, 0, `the Install step did not run to exit 0 with CI unset: ${withoutCi.stderr}`);
  assert.ok(existsSync(join(unset, ".deps", "hook-marker")), "the fixture's Install step writes no marker even with CI unset, so the marker is not conditional on CI and the case above proves nothing");
});

// The list runReview checks the installed files against (#4584): every path git
// ignores in the snapshot right after the Install step but the `agent-test`
// runner, a directory once as a whole. `ignored.txt` is ignored but tracked, so
// it is not one of them. The listing's stderr is kept beside it.
test("the block saves the paths git ignores after the Install step to a list in the run root", (t) => {
  const worktree = installedRepo(t);
  const { runRoot, out } = cut(t, render(SOURCES[0][1], worktree));

  assert.match(out, /^SNAPSHOT_INSTALL_EXIT=0$/m, `the Install step did not run to exit 0 in the snapshot: ${out}`);
  assert.deepEqual(JSON.parse(readFileSync(join(runRoot, "ignored.json"), "utf8")), { paths: [".deps/"] });
  assert.ok(existsSync(join(runRoot, "ignored.err")), "the block does not keep the listing's stderr");
});

// What the repository's own ignore rules leave untracked after the Install
// step is a fact about the repository: the block names it on a line of its
// own, which the snapshot agent reports as `untracked` and the payload carries
// in `testEnvironment`, and it adds nothing to the snapshot's exclude file to
// hide it.
test("an Install step that leaves an un-ignored file gets it named, and nothing excluded", (t) => {
  const worktree = installedRepo(t, { install: `${DEPS_INSTALL} && echo stray > stray.txt` });
  const { snap, out } = cut(t, render(SOURCES[0][1], worktree));
  const fresh = scratch(t, "snapshot-repo-fresh-");
  git(fresh, "init", "-q");
  const exclude = (dir) => (existsSync(join(dir, ".git", "info", "exclude")) ? readFileSync(join(dir, ".git", "info", "exclude"), "utf8") : null);

  assert.match(out, /^SNAPSHOT_INSTALL_EXIT=0$/m, `the Install step did not run to exit 0 in the snapshot: ${out}`);
  assert.match(out, /^SNAPSHOT_UNTRACKED=\?\? stray\.txt$/m, `the block did not name the file the Install step left un-ignored: ${out}`);
  assert.doesNotMatch(out, /SNAPSHOT_UNTRACKED=.*\.deps/, `the block named a path the repository's own .gitignore covers: ${out}`);
  assert.equal(exclude(snap), exclude(fresh), "the block changed the snapshot's exclude file from what `git init` writes — an untracked path is hidden instead of reported");
  assert.match(
    environmentNote({ repoVerified: true, untracked: ["?? stray.txt"] }),
    /After the Install step the snapshot reads untracked under the repository's own ignore rules: \?\? stray\.txt\./,
    "the payload's testEnvironment no longer names what the snapshot reads untracked after the Install step",
  );
  assert.doesNotMatch(environmentNote({ repoVerified: true }), /After the Install step/, "a snapshot that reads clean is reported as carrying untracked paths");
});

// A PR that drops its dependency directory from `.gitignore` leaves one
// status entry per installed file. The block prints the first twenty and the
// count, and keeps the whole status in the run root, so no prompt carries the
// lot.
test("an Install step that leaves many un-ignored files gets twenty of them named, the count, and the whole status kept in the run root", (t) => {
  const worktree = installedRepo(t, { install: `${DEPS_INSTALL} && for i in $(seq 1 30); do echo x > extra$i.txt; done` });
  const { runRoot, out } = cut(t, render(SOURCES[0][1], worktree));

  assert.match(out, /^SNAPSHOT_INSTALL_EXIT=0$/m, `the Install step did not run to exit 0 in the snapshot: ${out}`);
  assert.equal(out.match(/^SNAPSHOT_UNTRACKED=/gm)?.length, 20, `the block did not name exactly twenty of the thirty files the Install step left: ${out}`);
  assert.match(out, /^SNAPSHOT_UNTRACKED_COUNT=30$/m, `the block did not count the whole status: ${out}`);
  assert.equal(readFileSync(join(runRoot, "status.txt"), "utf8").split("\n").filter(Boolean).length, 30, "the run root does not hold the whole status");

  const entries = Array.from({ length: 30 }, (_, i) => `?? extra${i + 1}.txt`);
  const note = environmentNote({ repoVerified: true, runRoot: "/scr/run", untracked: entries.slice(0, 20), untrackedCount: 30 });
  assert.match(note, /\?\? extra20\.txt, and 10 more \(the whole status is in \/scr\/run\/status\.txt\)\./, "the note does not carry the count of what it left out");
  assert.doesNotMatch(note, /extra21\.txt/, "the note carries more than twenty entries");
  // A snapshot agent that transcribes more than it was told to is capped here too.
  assert.doesNotMatch(environmentNote({ repoVerified: true, runRoot: "/scr/run", untracked: entries }), /extra21\.txt/, "the note trusts the agent to have stopped at twenty");
});

// A status the block cannot read is not an empty status: an Install step that
// removes or corrupts the snapshot's `.git` must reach the payload as a status
// failure, where the old line printed nothing and read as nothing untracked.
for (const [what, install] of [
  ["removes the snapshot's .git", `${DEPS_INSTALL} && rm -rf .git`],
  ["corrupts the snapshot's .git/HEAD", `${DEPS_INSTALL} && echo garbage > .git/HEAD`],
]) {
  test(`an Install step that ${what} gets the status read reported as failed, not as empty`, (t) => {
    const worktree = installedRepo(t, { install });
    const { out, status } = cut(t, render(SOURCES[0][1], worktree));

    assert.equal(status, 0, `the block exited non-zero — a snapshot agent reads that as a failed cut: ${out}`);
    assert.match(out, /^SNAPSHOT_INSTALL_EXIT=0$/m, `the Install step did not run to exit 0 in the snapshot: ${out}`);
    assert.match(out, /^SNAPSHOT_STATUS_FAILED$/m, `the block read a vanished or broken repository as an empty status: ${out}`);
    assert.doesNotMatch(out, /SNAPSHOT_UNTRACKED/, `the block printed a status for a repository it could not read: ${out}`);
  });
}

test("a status that reads cleanly never reports a failed read, and a failed one is said in the note", (t) => {
  const worktree = installedRepo(t);
  const { out } = cut(t, render(SOURCES[0][1], worktree));
  assert.doesNotMatch(out, /SNAPSHOT_STATUS_FAILED/, `a repository that reads clean is reported as unreadable — the failure cases above would pass for any block: ${out}`);
  assert.match(out, /^SNAPSHOT_UNTRACKED_COUNT=0$/m, `the block did not count an empty status: ${out}`);
  assert.match(
    environmentNote({ repoVerified: true, statusError: "SNAPSHOT_STATUS_FAILED" }),
    /the snapshot's status could not be read \(SNAPSHOT_STATUS_FAILED\), so what it left untracked is not known\./,
    "the payload's testEnvironment does not say the status could not be read",
  );
  assert.doesNotMatch(environmentNote({ repoVerified: true, uncovered: "[]" }), /could not be read/, "a snapshot whose status read fine is reported as unreadable");
});

// A PR that breaks its own install is the PR's defect: the block reports the
// exit and runs on to its end — the caller turns the exit into a finding and
// an unusable suite verdict — and the Recipe cache, proven on the base, is left
// exactly as it was.
test("an Install step that exits non-zero is reported with its exit, the block runs on, and the Recipe cache is untouched", (t) => {
  const worktree = installedRepo(t, { install: "echo install-broke; exit 3" });
  const cache = join(worktree, ".fleet", "recipe.json");
  const before = readFileSync(cache, "utf8");
  const { runRoot, out, status } = cut(t, render(SOURCES[0][1], worktree));

  assert.equal(status, 0, `the block exited non-zero on a failed install — a snapshot agent reads that as a failed cut: ${out}`);
  assert.match(out, /SNAPSHOT_TREE_MATCH/, `the fixture's own cut failed: ${out}`);
  assert.match(out, /^SNAPSHOT_INSTALL_EXIT=3$/m, `the Install step's own exit status is not what the block printed: ${out}`);
  assert.match(readFileSync(join(runRoot, "install.log"), "utf8"), /install-broke/, "the Install step's output did not reach the log the finding names");
  assert.equal(readFileSync(cache, "utf8"), before, "a failed Install step in the snapshot changed the Recipe cache");
});

// No Recipe cache: derive-testcmd.sh refuses, the block says so by name, and
// nothing is run in the snapshot — the Install step is never guessed.
test("an Install step the Recipe cache cannot supply is reported unread, and nothing runs", (t) => {
  const worktree = reviewedRepo(t);
  const { runRoot, out, status } = cut(t, render(SOURCES[0][1], worktree));

  assert.equal(status, 0, `the block exited non-zero with no Recipe cache: ${out}`);
  assert.match(out, /^SNAPSHOT_INSTALL_UNREAD$/m, `the block did not report an unreadable Install step: ${out}`);
  assert.doesNotMatch(out, /SNAPSHOT_INSTALL_EXIT=/, `the block ran something as the Install step with no Recipe cache to read it from: ${out}`);
  assert.ok(!existsSync(join(runRoot, "install.log")), "an install log exists, so something ran as the Install step");
});

// #4046: the Install step is read against `origin/main`, the tree the Recipe
// was proven on, never against the PR's own tree. A PR that deletes, renames
// or de-executes the Install step's path therefore reads valid, runs the step
// in the snapshot and fails it there — the exit the review files as its
// Install finding — rather than reading as an invalid Recipe cache.
for (const [what, change, exit] of [
  ["deletes", (dir) => rmSync(join(dir, "install.sh")), 127],
  ["renames", (dir) => git(dir, "mv", "install.sh", "setup.sh"), 127],
  ["removes the exec bit of", (dir) => chmodSync(join(dir, "install.sh"), 0o644), 126],
]) {
  test(`a PR head that ${what} the Install step's path reads the step off origin/main and runs it to exit ${exit}`, (t) => {
    const worktree = scriptInstallRepo(t, change);
    const { runRoot, out, err, status } = cut(t, render(SOURCES[0][1], worktree));

    assert.equal(status, 0, `the block exited non-zero on a broken Install path: ${out}`);
    assert.match(out, /SNAPSHOT_TREE_MATCH/, `the fixture's own cut failed: ${out}`);
    assert.match(out, /^SNAPSHOT_INSTALL_STEP=\.\/install\.sh$/m, `the Install step was not read off origin/main: ${out}${err}`);
    assert.doesNotMatch(out, /SNAPSHOT_INSTALL_UNREAD/, `the PR's own change read as an invalid Recipe cache: ${out}`);
    assert.match(out, new RegExp(`^SNAPSHOT_INSTALL_EXIT=${exit}$`, "m"), `the Install step did not run and exit ${exit} in the snapshot: ${out}`);
    assert.ok(existsSync(join(runRoot, "install.log")), "no install log, so nothing ran as the Install step");
  });
}

// The accept direction of the same read: a PR head that leaves the Install
// step's path alone reads it and runs it to exit 0.
test("a PR head that keeps the Install step's path runs the step read off origin/main to exit 0", (t) => {
  const worktree = scriptInstallRepo(t, (dir) => writeFileSync(join(dir, "plain.txt"), "changed\n"));
  const { snap, out } = cut(t, render(SOURCES[0][1], worktree));

  assert.match(out, /^SNAPSHOT_INSTALL_STEP=\.\/install\.sh$/m, `the Install step was not read: ${out}`);
  assert.match(out, /^SNAPSHOT_INSTALL_EXIT=0$/m, `the Install step did not run to exit 0: ${out}`);
  assert.ok(existsSync(join(snap, ".deps", "marker")), "the Install step ran somewhere other than the snapshot");
});

// A path `origin/main` lacks is a Recipe cache invalid on `origin/main`:
// derive-testcmd.sh refuses, the block reports the step unread, and nothing
// runs — the same verdict the controller's own `--at origin/main` reads give.
test("an Install step whose path origin/main lacks is reported unread, with derive-testcmd.sh's refusal, and nothing runs", (t) => {
  const worktree = scriptInstallRepo(t, () => {}, { install: "./missing.sh" });
  const { runRoot, out, err, status } = cut(t, render(SOURCES[0][1], worktree));

  assert.equal(status, 0, `the block exited non-zero on an unreadable Install step: ${out}`);
  assert.match(out, /^SNAPSHOT_INSTALL_UNREAD$/m, `the block did not report an unreadable Install step: ${out}`);
  assert.match(err, /derive-testcmd/, `derive-testcmd.sh's refusal did not reach the block's stderr: ${err}`);
  assert.doesNotMatch(out, /SNAPSHOT_INSTALL_EXIT=/, `the block ran something as the Install step: ${out}`);
  assert.ok(!existsSync(join(runRoot, "install.log")), "an install log exists, so something ran as the Install step");
});
