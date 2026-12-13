// Regression gate for release-ticket.sh, which deletes a claim's worktree and
// branch. Zero deps: `node --test tests/release-ticket.test.mjs`.
//
// It is guarded by four preconditions and every one of them is the only thing
// standing between a member's work and a delete, so each has a case here that
// proves it blocks ON ITS OWN — asserting the blocker it emits, not merely that
// the script exited non-zero, since any other precondition firing would satisfy
// that. Deleting a check must fail the case named after it.
//
// Real git throughout: a shell script that reasons about git history can only be
// tested against real git history. `gh` is stubbed on PATH for every case. `git`,
// `sed` and `awk` are stubbed on PATH too, but only by the cases that simulate a
// specific failure, and each of those shims falls through to the real binary for
// every invocation it is not aimed at.

import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync, appendFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { slowTransport, SSH_URL } from "./support/slow-transport.mjs";
import { writeExecStub } from "./support/exec-stub.mjs";
import { hasAttribute } from "./support/worktree-porcelain.mjs";
import { argvRecords, recordArgv } from "./support/argv-log.mjs";
import { seedLabelMap } from "./support/label-map-seed.mjs";
import { submodule } from "./support/git-layouts.mjs";

const SCRIPT = fileURLToPath(new URL("../plugin/scripts/release-ticket.sh", import.meta.url));
const INFLIGHT = fileURLToPath(new URL("../plugin/scripts/inflight.sh", import.meta.url));

// Pin identity and cut the developer's ~/.gitconfig out of the fixtures, so a
// local pull.rebase or hook cannot change what these repos look like. BASE_REF
// is unset for the reason prove-merge.test.mjs unsets it: the fleet harness is
// exactly the caller that has it set, and inheriting it would point every
// fixture at a local main while the suite stayed green.
const ENV = {
  ...process.env,
  BASE_REF: undefined,
  GIT_DIR: undefined,
  GIT_WORK_TREE: undefined,
  GIT_TEMPLATE_DIR: undefined,
  GIT_INDEX_FILE: undefined,
  GIT_AUTHOR_NAME: "t",
  GIT_AUTHOR_EMAIL: "t@example.com",
  GIT_COMMITTER_NAME: "t",
  GIT_COMMITTER_EMAIL: "t@example.com",
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_SYSTEM: "/dev/null",
  // A non-stopping editor, exported on every run: it outranks a `-c` editor
  // setting, so a fixture that has to stop a rebase must pass its own editor in
  // the spawned env (`stopAtEditRebase`). Pinned here, a fixture that relies on
  // `-c` never stops, on every run, not only under a shell that exports one.
  GIT_SEQUENCE_EDITOR: "true",
};

// Every fixture below that reaches its condition through `chmod` rests on the
// bits being ENFORCED, and root ignores them: it searches an 0o000 directory
// and traverses an 0o400 one. Under euid 0 those fixtures do not test a weaker
// thing, they test a different one — `a stray worktree the script may not stat
// keeps the hand-release remedy` would go green under the very mutation it
// exists to catch (`gone "$stray"` -> `[ ! -e "$stray" ]`), silently ceasing to
// be the only case that tells the ancestor walk from a naive `-e`. CI is
// `ubuntu-latest` with no `container:` key, so this is not live today; moving
// the suite into a container is an ordinary thing to do, and this makes that
// loud instead of silent. (#184)
// Named once rather than inlined at every site, unlike the inlined
// `process.getuid?.() === 0` guards the sibling suites carry: a guard that
// fires unconditionally turns every one of those fixtures into a skip with
// nothing failing, and a single named predicate is the only thing
// `the euid-0 guard does not fire on a normal run, and the modes it guards
// really deny (#184)` can pin.
// Deliberately no count of those fixtures is written down here or below: this
// block carried a stale one once already, when a commit added a fixture and
// left the prose at the old number (#661). Re-derive rather than trust prose,
// with a pattern whose `^[[:space:]]+if` forces `if` to be the line's first
// non-space token, so a `//` prefix can never match and no comment quoting the
// guard is counted, at any indent. That exclusion is the requirement; pinning
// the guards to exactly two spaces of indent only ever met it by accident, and
// silently undercounts a guard nested one block deeper:
//   grep -cE '^[[:space:]]+if \(EUID0\)' scripts/release-ticket.test.mjs
// `geteuid`, not `getuid`, because the EFFECTIVE uid is what the kernel checks
// permissions against -- the two differ only under setuid, where getuid is the
// one that gets it wrong.
const EUID0 = process.geteuid?.() === 0;
const NO_DENIAL = "chmod denies nothing under euid 0";

// The real git behind every PATH shim below, resolved once at import so the
// bodies that need the binary before falling through can name it. `command -v`
// like the sed and awk shims further down, rather than the `which` these git
// shims each used: `which` is not POSIX and need not exist.
const REAL_GIT = execFileSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).trim();

// Same, for `awkShim` below. The #395 counter shim keeps its own inline body: it
// exits 1 with nothing on stderr, modelling an awk that could not run and had
// nothing to say, where `awkShim` exits 2 with a diagnostic.
const REAL_AWK = execFileSync("sh", ["-c", "command -v awk"], { encoding: "utf8" }).trim();

const git = (cwd, ...args) =>
  execFileSync("git", args, { cwd, env: ENV, encoding: "utf8" }).trim();

/** Commit `content` as f.txt on the current branch; returns its sha. */
const commit = (w, msg, content) => {
  writeFileSync(join(w, "f.txt"), content);
  git(w, "add", "f.txt");
  git(w, "commit", "-q", "-m", msg);
  return git(w, "rev-parse", "HEAD");
};

/**
 * Bare origin + working clone with one commit on main, its Label map seeded
 * through seedLabelMap() with `labelMap` (the identity map by default, none at
 * all when null), plus a `gh` stub on PATH. Returns the clone dir, the stub's
 * call log path, and an env builder.
 */
function repo(t, dir = "w", labelMap = {}, layout = null) {
  const root = layout === null ? mkdtempSync(join(tmpdir(), "release-ticket-")) : layout.root;
  // Restore the search bits before deleting, rather than trusting each fixture's
  // own restore to have run. A fixture that chmods a directory unsearchable and
  // then fails BEFORE restoring it -- `release()` throws on `JSON.parse` when a
  // regression emits a malformed payload, which is exactly when one of these
  // fixtures is most likely to be the one that fails -- leaves `rmSync` throwing
  // ENOTEMPTY (measured), and node drops that error on the floor: the temp dir
  // leaks with nothing said. Doing it here covers every permission fixture in
  // the file at once, including any added later, and leaves `release()` free to
  // propagate the real error instead of swallowing it into a null payload that
  // the `assert.equal(json, null)` cases would then accept as a clean refusal.
  // spawnSync, not execFileSync: a chmod that fails must not become a second
  // error masking the first. (#184)
  t.after(() => {
    spawnSync("chmod", ["-R", "u+rwX", root]);
    rmSync(root, { recursive: true, force: true });
  });
  const origin = join(root, "origin.git");
  const w = layout === null ? join(root, dir) : layout.main;
  if (layout === null) {
    execFileSync("git", ["-c", "init.defaultBranch=main", "init", "-q", "--bare", origin], { env: ENV });
    execFileSync("git", ["clone", "-q", origin, w], { env: ENV });
    commit(w, "root", "root\n");
    git(w, "branch", "-M", "main");
    git(w, "push", "-q", "-u", "origin", "main");
  }
  // `.fleet/` is gitignored in a real checkout; excluded here so the seeded
  // map never reads as an untracked file in the clone's own status. A submodule keeps
  // its `.fleet/` in its git dir, outside its status.
  if (labelMap !== null) {
    seedLabelMap(w, labelMap);
    if (layout === null) {
      mkdirSync(join(w, ".git", "info"), { recursive: true });
      appendFileSync(join(w, ".git", "info", "exclude"), ".fleet/\n");
    }
  }

  // The stub answers the two calls release-ticket.sh makes and the two
  // inflight.sh makes, keyed on the whole argument line because both scripts
  // reach GitHub through `gh issue view`. GH_RC turns any call into a failure.
  const bin = join(root, "bin");
  execFileSync("mkdir", ["-p", bin]);
  const log = join(root, "gh.log");
  // `calls()` flattens argv into one line; `edits()` keeps each `issue edit`
  // call's argv whole, through argv-log.mjs.
  const editLog = join(root, "gh-edit.log");
  writeExecStub(
    join(bin, "gh"),
    `#!/bin/sh
printf '%s\\n' "$*" >> "${log}"
case "$1 $2" in "issue edit") ${recordArgv(editLog)} ;; esac
[ "\${GH_RC:-0}" = 0 ] || { echo "gh: simulated failure" >&2; exit "\$GH_RC"; }
# GH_RC fails the label READ, which aborts before any delete. This one fails only
# the write, the single call that lands after both artefacts are already gone.
case "$*" in
  *"issue edit"*) [ "\${GH_EDIT_RC:-0}" = 0 ] || { echo "gh: HTTP 502" >&2; exit "\$GH_EDIT_RC"; } ;;
esac
[ -z "\${GH_STDERR:-}" ] || echo "\$GH_STDERR" >&2
# The check-then-act window: this call sits between the last precondition and
# the first delete, so writing here is a member committing during the round trip.
[ -z "\${GH_DIRTY:-}" ] || echo late > "\$GH_DIRTY"
# The same window, in the shape the dirty check cannot see: the member COMMITS.
# The worktree is clean again by delete time, so \`git worktree remove\` allows it
# and the branch carries a commit that exists nowhere else. Only the recount at
# the branch delete stands between that commit and \`-D\`.
[ -z "\${GH_COMMIT:-}" ] || { echo late > "\$GH_COMMIT/late.txt" && git -C "\$GH_COMMIT" add late.txt && git -C "\$GH_COMMIT" commit -q -m late; }
# Same window, a different appearance: the claim's directory is replaced by a
# symlink standing in for it. That is the shape \`git worktree remove\` clears the
# registration for and only THEN fails on, and the precondition that refuses a
# non-directory has already run by the time this call lands.
[ -z "\${GH_SYMLINK:-}" ] || { mv "\$GH_SYMLINK" "\$GH_SYMLINK.real" && ln -s "\$GH_SYMLINK.real" "\$GH_SYMLINK"; }
# The same window, for whatever else can land in it: a push to origin, origin
# going away, a commit on the branch. Fired on the label read alone, so it lands
# after every precondition and before the first delete, never mid-check.
case "$*" in *"--json labels"*) [ -z "\${GH_VIEW_RUN:-}" ] || sh -c "\$GH_VIEW_RUN" >&2 ;; esac
case "$*" in
  *closedByPullRequestsReferences*) ;;
  *"--json labels"*) printf '%s\\n' "\${GH_LABELS-in-progress}" ;;
  *"pr list"*"--jq"*) printf '%s\\n' "\${GH_PRS-}" ;;
  *"pr list"*) printf '[]\\n' ;;
esac
exit 0
`,
  );
  writeFileSync(log, "");
  writeFileSync(editLog, "");

  return {
    w,
    log,
    env: (extra = {}) => ({ ...ENV, PATH: `${bin}:${ENV.PATH ?? process.env.PATH}`, ...extra }),
    calls: () => readFileSync(log, "utf8").trim().split("\n").filter(Boolean),
    edits: () => argvRecords(editLog),
  };
}

/**
 * Re-point the registration for `wt` at `dest` and take the real directory away.
 *
 * `git worktree list --porcelain` derives the worktree path from the entry's
 * `gitdir` file, so rewriting that file is how a fixture gets git to name a
 * path whose FIRST component under `/` does not exist — the one shape
 * `git worktree add` cannot produce, since it has to create the directory. In
 * production this is the hand-added worktree outside the checkout whose
 * ancestor chain was removed (`git worktree add /scratch/wt`, then
 * `rm -rf /scratch`). The registry entry itself survives, so any
 * listed-vs-registered count stays balanced.
 */
function relocate(w, wt, dest) {
  const admin = join(w, ".git", "worktrees");
  // realpathSync: git canonicalises what it writes into `gitdir`, and on macOS
  // a tmpdir path reaches this suite as /var/... while git recorded
  // /private/var/... — the scan matches nothing without resolving first.
  const target = join(realpathSync(wt), ".git");
  const name = readdirSync(admin).find(
    (n) => readFileSync(join(admin, n, "gitdir"), "utf8").trim() === target,
  );
  assert.ok(name, `fixture: no registry entry points at ${wt}`);
  writeFileSync(join(admin, name, "gitdir"), `${dest}/.git\n`);
  rmSync(wt, { recursive: true, force: true });
  return dest;
}

/**
 * Leave an Orphaned worktree directory: the claim's directory on disk with its
 * registration cleared, its `.git` pointer gone, and its branch untouched.
 *
 * Built by taking the directory out of git's reach, pruning, and putting it
 * back — rather than by deleting the registry entry by hand, so the registry
 * is left in a state git itself produced and any listed-vs-registered count
 * stays balanced.
 *
 * The pointer is removed too, which is NOT what a `git worktree remove` that
 * fails partway leaves: that leaves the pointer standing, and worktree.sh's
 * `wt_counts` refuses on it before this script's orphan probe is reached —
 * "a live worktree whose registration was removed under it ..." and "a `git
 * worktree remove` that failed partway ..." below pin those shapes. This
 * fixture is the directory with neither registration nor pointer.
 */
function orphan(r, c) {
  const aside = `${c.wt}.aside`;
  renameSync(c.wt, aside);
  git(r.w, "worktree", "prune");
  renameSync(aside, c.wt);
  rmSync(join(c.wt, ".git"));
  assert.ok(
    !git(r.w, "worktree", "list", "--porcelain").includes(c.wt),
    "fixture: the registration must really be gone, or this is just a stray",
  );
}

// The registry removed outright under a live claim — whole, or the claim's own
// entry — with its `.git` pointer still standing. Both counts drop in step, so
// they agree, and git's own `branch -D` refusal reads the same admin state; the
// pointer is what worktree.sh's `wt_counts` refuses on.
for (const shape of ["registry", "entry"]) {
  test(`a live worktree whose registration was removed under it is refused, never released: ${shape}`, (t) => {
    const r = repo(t);
    const c = claim(r.w, 9, "release-ticket");
    // A sibling claim only where its entry survives: with the whole registry gone it is lost too, and could be the pointer named first.
    const other = shape === "entry" ? claim(r.w, 10, "other-member") : null;
    writeFileSync(join(c.wt, "untracked.txt"), "work that exists nowhere else\n");
    const admin = join(r.w, ".git", "worktrees", "9-release-ticket");
    assert.ok(existsSync(join(admin, "gitdir")), "fixture: the claim's admin entry");
    rmSync(shape === "registry" ? join(r.w, ".git", "worktrees") : admin, { recursive: true, force: true });

    for (const apply of [false, true]) {
      const { code, json, stderr } = release(r, c, { apply });
      assert.equal(code, 2, `refused, not released: ${stderr}`);
      assert.equal(json, null);
      assert.match(stderr, /worktree pointer \S*\/\.worktrees\/9-release-ticket\/\.git names admin dir \S*\/\.git\/worktrees\/9-release-ticket, /);
      assert.match(stderr, /which is missing from the worktree registry/);
    }
    assert.equal(readFileSync(join(c.wt, "untracked.txt"), "utf8"), "work that exists nowhere else\n");
    assert.deepEqual(artefacts(r, c), { dir: true, worktree: false, branch: true }, "the branch survives");
    assert.deepEqual(r.calls(), [], "and the tracker is never asked");
    if (other) assert.equal(artefacts(r, other).worktree, true, "fixture: the sibling's entry was left alone");
  });
}

test("a `git worktree remove` that failed partway leaves a pointer that refuses every later release, naming the remedy", (t) => {
  // The state a `git worktree remove` that failed partway leaves: git deletes
  // the registration BEFORE the directory, so when the directory delete fails
  // (rc 255 measured on git 2.50.1, for a subdirectory it may not unlink from)
  // the registration is gone and the directory -- `.git` pointer, tracked and
  // untracked files -- is still standing. wt_counts refuses on the pointer,
  // and it does so for the whole repo: a sibling's release is refused too,
  // not only the claim whose removal failed.
  //
  // Built directly rather than by provoking the failure. Which entry a failed
  // recursive delete reaches first is the filesystem's readdir order, so a
  // chmod 555 subdirectory left the pointer standing on macOS and took it away
  // on the Linux runner (git 2.55) -- and it denies nothing under euid 0. So
  // no EUID0 skip either: nothing here relies on a permission denial.
  const r = repo(t);
  mkdirSync(join(r.w, "sub"));
  writeFileSync(join(r.w, "sub", "tracked.txt"), "tracked\n");
  git(r.w, "add", "sub/tracked.txt");
  git(r.w, "commit", "-q", "-m", "a tracked file under a subdirectory");
  git(r.w, "push", "-q", "origin", "main");
  const c = claim(r.w, 9, "release-ticket");
  const other = claim(r.w, 10, "other-member");
  writeFileSync(join(c.wt, "sub", "untracked.txt"), "work that exists nowhere else\n");
  rmSync(join(r.w, ".git", "worktrees", "9-release-ticket"), { recursive: true, force: true });
  assert.ok(existsSync(join(c.wt, ".git")), "fixture: the pointer survives the failed removal");
  assert.ok(existsSync(join(c.wt, "sub", "tracked.txt")), "fixture: the directory is left partly populated");
  assert.ok(!git(r.w, "worktree", "list", "--porcelain").includes(`worktree ${c.wt}\n`), "fixture: the registration is gone");

  for (const [who, claimed] of [["the claim whose removal failed", c], ["a sibling", other]]) {
    const { code, json, stderr } = release(r, claimed);
    assert.equal(code, 2, `${who} is refused, not released: ${stderr}`);
    assert.equal(json, null);
    assert.match(stderr, /worktree pointer \S*\/\.worktrees\/9-release-ticket\/\.git names admin dir \S*\/\.git\/worktrees\/9-release-ticket, which is missing from the worktree registry/);
    assert.match(stderr, /inspect the directory and, once its work is saved, remove it by hand/, `${who}: the refusal names the remedy`);
  }
  assert.equal(artefacts(r, other).branch, true, "the sibling's branch survives");
  assert.deepEqual(r.calls(), [], "and the tracker is never asked");
});

/** What claim-ticket.sh leaves behind: a worktree on a fresh branch off origin/main. */
function claim(w, issue, slug, type = "fix") {
  const branch = `${type}/${issue}-${slug}`;
  const wt = join(w, ".worktrees", `${issue}-${slug}`);
  git(w, "worktree", "add", "-q", wt, "-b", branch, "origin/main");
  return { branch, wt, args: [String(issue), slug, type] };
}

/**
 * A `git` on the fixture's PATH — the same `bin` dir `repo` puts the `gh` stub
 * in — that runs `body` first and defers to real git for whatever `body` leaves
 * unhandled. `body` may interpolate `REAL_GIT` when it has to call the real
 * binary and then keep going (the #395 case appends a line to its listing).
 */
function gitShim(r, body) {
  writeExecStub(join(r.w, "..", "bin", "git"), `#!/bin/sh\n${body}\nexec '${REAL_GIT}' "$@"\n`);
}

/**
 * Fail `awk` on PATH for the one program whose text contains `marker`, and hand
 * every other invocation straight to the real binary. The marker is a substring
 * of the awk PROGRAM, never a count of invocations: release-ticket.sh runs
 * several awks over the same listing and only the program text tells them apart.
 */
function awkShim(r, marker) {
  writeExecStub(
    join(r.w, "..", "bin", "awk"),
    `#!/bin/sh\ncase "$*" in *'${marker}'*) echo "awk: simulated failure" >&2; exit 2 ;; esac\nexec '${REAL_AWK}' "$@"\n`,
  );
}

/**
 * `timeout` is a wall-clock ceiling for the bounded-lookup pair at the end of
 * this file and nothing else: those two runs are the only ones whose transport
 * can hang, and without a ceiling a watchdog that never fired would hang the
 * suite instead of failing the case. `error` is returned for the same pair — a
 * run killed by that ceiling has a null status, which would otherwise read as
 * a verdict rather than as a test that never got an answer.
 */
function release(r, c, { apply = true, env = {}, cwd = r.w, timeout = undefined } = {}) {
  const argv = apply ? [...c.args, "--apply"] : c.args;
  const res = spawnSync("sh", [SCRIPT, ...argv], {
    cwd,
    env: r.env(env),
    encoding: "utf8",
    timeout,
  });
  return {
    code: res.status,
    json: res.stdout.trim() ? JSON.parse(res.stdout) : null,
    // Raw, alongside the parsed form: a receipt that must not move with a
    // prose change can only be pinned by its bytes. Parsing and re-serialising
    // would accept a reordered or reformatted payload as identical.
    out: res.stdout,
    stderr: res.stderr,
    error: res.error,
  };
}

/** Does the claim still exist on disk and in git? */
const artefacts = (r, c) => ({
  dir: existsSync(c.wt),
  worktree: git(r.w, "worktree", "list", "--porcelain").includes(`branch refs/heads/${c.branch}`),
  branch: git(r.w, "for-each-ref", "--format=%(refname:short)", "refs/heads").split("\n").includes(c.branch),
});

test("a clean undispatched claim releases all three artefacts", (t) => {
  const r = repo(t);
  const c = claim(r.w, 9, "release-ticket");
  assert.deepEqual(artefacts(r, c), { dir: true, worktree: true, branch: true }, "fixture");

  const { code, json } = release(r, c);
  assert.equal(json.released, true);
  assert.deepEqual(json.blockers, []);
  assert.equal(code, 0);
  assert.deepEqual(artefacts(r, c), { dir: false, worktree: false, branch: false });
  assert.ok(
    r.calls().includes(`issue edit 9 --remove-label in-progress`),
    `the label is the half that hides the ticket from candidates.mjs: ${r.calls()}`,
  );
});

test("after a release the in-flight probe no longer reads the ticket as taken", (t) => {
  // The acceptance criterion, measured against the real consumer rather than
  // against this test's idea of one: inflight.sh, the script phase 0 runs.
  if (spawnSync("python3", ["-c", ""]).status !== 0) return t.skip("inflight.sh needs python3");
  const r = repo(t);
  const c = claim(r.w, 9, "release-ticket");

  const probe = () => spawnSync("sh", [INFLIGHT, "9"], { cwd: r.w, env: r.env(), encoding: "utf8" });
  assert.equal(probe().status, 1, "fixture: the claim really does read as taken first");

  assert.equal(release(r, c).code, 0);
  assert.equal(probe().status, 0, "a released ticket must go back into the pool");
});

// The in-progress string is the Label map's, never the role name: remapped to
// `wip`, the label scan finds `wip`, the dry run's `would:` line names it and
// the recorded `gh issue edit` removes it.
test("the release scans for and removes the in-progress string the Label map holds", (t) => {
  const r = repo(t, "w", { roles: { "in-progress": "wip" } });
  const c = claim(r.w, 9, "release-ticket");
  const env = { GH_LABELS: "bug\nwip" };

  const dry = release(r, c, { apply: false, env });
  assert.equal(dry.code, 0, dry.stderr);
  assert.equal(dry.json.label, true);
  assert.match(dry.stderr, /would: gh issue edit 9 --remove-label wip$/m);

  const { code, json, stderr } = release(r, c, { env });
  assert.equal(code, 0, stderr);
  assert.equal(json.label, true);
  assert.deepEqual(r.calls().filter((l) => l.startsWith("issue edit")), ["issue edit 9 --remove-label wip"]);
});

// A mapped string is matched as a fixed string: a `.` in it is a `.`, so
// `in.progress` finds only itself and never `inXprogress`.
test("a mapped in-progress string with a `.` in it matches only itself in the label scan", (t) => {
  const r = repo(t, "w", { roles: { "in-progress": "in.progress" } });
  const c = claim(r.w, 9, "release-ticket");

  const lookalike = release(r, c, { apply: false, env: { GH_LABELS: "inXprogress" } });
  assert.equal(lookalike.code, 0, lookalike.stderr);
  assert.equal(lookalike.json.label, false, "`inXprogress` is not the mapped string");

  const { code, json, stderr } = release(r, c, { env: { GH_LABELS: "inXprogress\nin.progress" } });
  assert.equal(code, 0, stderr);
  assert.equal(json.label, true);
  assert.deepEqual(r.calls().filter((l) => l.startsWith("issue edit")), ["issue edit 9 --remove-label in.progress"]);
});

// A mapped string that starts with `-` is the scan's pattern, never a grep
// option, and reaches `gh issue edit` as the `--remove-label` value.
test("a mapped in-progress string starting with `-` is found by the label scan and removed", (t) => {
  const r = repo(t, "w", { roles: { "in-progress": "-wip" } });
  const c = claim(r.w, 9, "release-ticket");
  const env = { GH_LABELS: "bug\n-wip" };

  const dry = release(r, c, { apply: false, env });
  assert.equal(dry.code, 0, dry.stderr);
  assert.equal(dry.json.label, true);

  const { code, json, stderr } = release(r, c, { env });
  assert.equal(code, 0, stderr);
  assert.equal(json.label, true);
  assert.deepEqual(r.edits(), [["issue", "edit", "9", "--remove-label", "-wip"]]);
});

// A mapped string with a space in it reaches `gh issue edit` as one argument.
test("a mapped in-progress string with a space in it is removed as one argument", (t) => {
  const r = repo(t, "w", { roles: { "in-progress": "in progress" } });
  const c = claim(r.w, 9, "release-ticket");

  const { code, json, stderr } = release(r, c, { env: { GH_LABELS: "bug\nin progress" } });
  assert.equal(code, 0, stderr);
  assert.equal(json.label, true);
  assert.deepEqual(r.edits(), [["issue", "edit", "9", "--remove-label", "in progress"]]);
});

test("no Label map refuses the release before anything is released, naming ensure", (t) => {
  const r = repo(t, "w", null);
  const c = claim(r.w, 9, "release-ticket");

  for (const apply of [false, true]) {
    const { code, stderr } = release(r, c, { apply });
    assert.equal(code, 2, stderr);
    assert.match(stderr, /label-map: no Label map at .*\/\.fleet\/labels\.json: run `label-map\.mjs ensure`/);
    assert.match(stderr, /release-ticket: could not read the in-progress label from the Label map/);
  }
  assert.deepEqual(artefacts(r, c), { dir: true, worktree: true, branch: true }, "nothing is released");
  assert.deepEqual(r.calls().filter((l) => l.includes("--json labels") || l.startsWith("issue edit")), [], "the label is neither read nor written");
});

test("a commit already upstream-equivalent still blocks: `ahead` catches what `git cherry` cannot", (t) => {
  // The case that proves the two commit checks are not one check written twice.
  // The branch's patch has been cherry-picked onto main, so `git cherry` calls it
  // equivalent and emits `-`; only the ahead count still sees the local commit.
  const r = repo(t);
  const c = claim(r.w, 9, "release-ticket");
  const sha = commit(c.wt, "the member's work", "work\n");
  // -x, so the upstream copy is a distinct commit. A plain cherry-pick here
  // reproduces the branch commit byte for byte — same tree, parent, message and
  // second — and lands on the same sha, which is a different fixture entirely.
  git(r.w, "cherry-pick", "-x", sha);
  git(r.w, "push", "-q", "origin", "main");
  git(r.w, "fetch", "-q", "origin");
  assert.equal(
    git(r.w, "cherry", "origin/main", `refs/heads/${c.branch}`).charAt(0),
    "-",
    "fixture: git cherry really does read this commit as upstream-equivalent",
  );

  const { code, json } = release(r, c);
  assert.equal(json.blockers.length, 1, `only the ahead check can fire here: ${json.blockers}`);
  assert.match(json.blockers[0], /1 commit\(s\) ahead of/);
  assert.equal(json.released, false);
  assert.equal(code, 1);
  assert.deepEqual(artefacts(r, c), { dir: true, worktree: true, branch: true }, "nothing may be deleted");
});

test("a commit that exists nowhere else blocks, and `git cherry` says so", (t) => {
  const r = repo(t);
  const c = claim(r.w, 9, "release-ticket");
  commit(c.wt, "the member's work", "work\n");

  const { code, json, stderr } = release(r, c);
  assert.ok(
    json.blockers.some((b) => /unique to .* \(git cherry\)/.test(b)),
    `the cherry check must report the commit as its own finding: ${json.blockers}`,
  );
  assert.equal(json.released, false);
  assert.equal(code, 1);
  // Refused BEFORE anything was attempted, which is a different finding from a
  // mutation refused mid-flight with nothing landed — same three artefacts
  // standing, different thing for the operator to do about it. The two prose
  // lines are what carry that distinction, so they may not collide.
  assert.match(stderr, /#9 NOT released — nothing was touched/);
  assert.doesNotMatch(stderr, /HALTED/, "nothing was attempted, so nothing halted");
  assert.deepEqual(artefacts(r, c), { dir: true, worktree: true, branch: true }, "nothing may be deleted");
});

// #387: a `die` firing after a `block` used to discard every accumulated
// blocker whole — exit 2, prose on stderr, and no JSON receipt on stdout at
// all, so a caller that already had a real finding computed got none of it.
// Drive exactly that shape: the ahead check blocks first (one real finding
// accumulated into `$blockers`), then `git cherry` itself fails, which is the
// die this fix reaches. The shim is matched on argv, never on content — `git
// cherry origin/main ...` is the only call this script makes whose first two
// words are "cherry refs/remotes/origin/main".
test("a die after a block still emits the accumulated blockers, not a bare exit 2 (#387)", (t) => {
  const r = repo(t);
  const c = claim(r.w, 9, "release-ticket");
  commit(c.wt, "the member's work", "work\n");
  gitShim(r, `case "$1 $2" in "cherry refs/remotes/origin/main") echo 'cherry shim failure' >&2; exit 1 ;; esac`);

  const { code, json, stderr } = release(r, c);
  const cause = `git cherry failed on ${c.branch} against origin/main, so whether it carries unique commits is unknown`;

  assert.equal(code, 2, "still a die, not the exit 1 a plain blocked verdict uses");
  assert.notEqual(json, null, "a receipt is still printed — die used to exit before any printf");
  assert.equal(json.released, false);
  assert.equal(json.label, null, "the label is read after every one of these dies can fire, so it cannot be known here");
  assert.equal(json.applied, true, "the flag value survives, even though nothing was attempted");
  // `die` has its OWN inlined printf, not shared with `halt`, the blocked
  // checkpoint or the success receipt, so nothing else in this file pins these
  // two fields for THIS emitter: hardcoding either here passed the whole suite.
  // `git worktree list --porcelain` reports the realpath, which on macOS is not
  // the /var symlink the fixture built.
  assert.equal(json.branch, c.branch, "the receipt names the claim's branch, not a literal from a copy-paste");
  assert.equal(json.worktree, realpathSync(c.wt), "and the worktree path git listed, likewise");
  assert.equal(json.blockers.length, 2, `the ahead finding and the die's own cause, both: ${json.blockers}`);
  assert.match(json.blockers[0], /^1 commit\(s\) ahead of origin\/main$/, "the finding computed before the die is not dropped");
  assert.equal(json.blockers[1], cause, "and the die's own cause is appended last, exactly where `block` would have put it");
  assert.match(stderr, new RegExp(cause.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")), "stderr prose is unchanged");
  assert.deepEqual(artefacts(r, c), { dir: true, worktree: true, branch: true }, "nothing may be deleted");
});

// The same die-after-block path with `--apply` withheld. Without it nothing in
// the suite discriminates the receipt's `applied` field from a hardcoded
// `true`: this path is reached exactly once, and `release` defaults the flag
// on, so a die printf that ignored `$apply` entirely stayed green across every
// case in this file.
test("the die receipt's applied field is the flag, not a constant (#387)", (t) => {
  const r = repo(t);
  const c = claim(r.w, 9, "release-ticket");
  commit(c.wt, "the member's work", "work\n");
  gitShim(r, `case "$1 $2" in "cherry refs/remotes/origin/main") echo 'cherry shim failure' >&2; exit 1 ;; esac`);

  const { code, json } = release(r, c, { apply: false });

  assert.equal(code, 2, "a dry run still dies here — the scan is what failed");
  assert.notEqual(json, null, "and still prints its receipt");
  assert.equal(json.applied, false, "the flag is reported as passed, not as the default the other case happens to use");
  assert.equal(json.blockers.length, 2, `the same two findings a dry run computes: ${json.blockers}`);
  assert.deepEqual(artefacts(r, c), { dir: true, worktree: true, branch: true }, "nothing may be deleted");
});

// #1080: the trailing-comma contract `block` and `die` depend on in OPPOSITE
// directions was stated only in the comment above `die` (`$blockers already
// ends in a trailing comma`) and verified correct exactly once, by hand, on
// PR #983 — nothing executable drove the composition. Two real `block()`
// calls (the main-checkout guard, then the ahead guard) land the accumulator
// at two entries with the trailing comma `block` always appends; a `git
// cherry` failure then reaches `die`, which splices a third entry onto that
// comma exactly as the blocked checkpoint's `${blockers%,}` assumes it is
// there to strip. If either half of the contract slips — `block` stops
// appending the comma, or appends two — the splice produces invalid JSON and
// this red the moment the payload is parsed, not merely on some field's value.
test("block() then die() compose a receipt that still parses as JSON, blockers in order (#1080)", (t) => {
  const r = repo(t);
  const branch = "fix/9-release-ticket";
  git(r.w, "checkout", "-q", "-b", branch, "origin/main");
  commit(r.w, "work checked out in the main checkout", "work\n");
  gitShim(r, `case "$1 $2" in "cherry refs/remotes/origin/main") echo 'cherry shim failure' >&2; exit 1 ;; esac`);

  const res = spawnSync("sh", [SCRIPT, "9", "release-ticket", "fix", "--apply"], {
    cwd: r.w,
    env: r.env(),
    encoding: "utf8",
  });

  assert.equal(res.status, 2, "die, not the blocked checkpoint's exit 1 — this is the splice, not the strip");
  let json;
  assert.doesNotThrow(() => {
    json = JSON.parse(res.stdout);
  }, `the receipt must parse as JSON — a missing or doubled comma in block() breaks exactly this: ${res.stdout}`);
  assert.equal(json.released, false);
  // Contents and order only, never the payload byte-for-byte — the other
  // fields (worktree, label, branch) are pinned by the main-checkout and
  // #387 cases above and would only rot a second pin here.
  assert.equal(json.blockers.length, 3, `two block() calls plus die's own splice: ${json.blockers}`);
  assert.match(json.blockers[0], /checked out in the main checkout/, "block()'s first call, first in the array");
  assert.match(json.blockers[1], /^1 commit\(s\) ahead of origin\/main$/, "block()'s second call, second in the array");
  assert.equal(
    json.blockers[2],
    `git cherry failed on ${branch} against origin/main, so whether it carries unique commits is unknown`,
    "die()'s own entry, spliced onto block()'s trailing comma, last",
  );
  assert.deepEqual(r.calls(), [], "die fires before gh is ever asked anything");
});

// A receipt printf that cannot WRITE is a second failure mode, separate from
// #387's: `set -e` used to kill `die` on it before the function reached its own
// `printf … >&2`, so the die reason vanished and the script exited 1 — a code
// this script DEFINES as `NOT released — nothing was touched`, fabricated out of
// a write error. Measured on /bin/sh (bash 3.2.57), /bin/dash and bash 5.3.15;
// only zsh survived it. The `||` arm closes it, but incidentally, so this pins
// it directly: closing fd 1 is the portable way to make the write fail with a
// healthy `jstr` (`stdio: "ignore"` opens /dev/null, whose writes succeed).
// Pinned on the prose and the exit code together — here the code IS the defect,
// unlike the inherited-`blockers` cases below where it is platform-asymmetric.
test("a receipt that cannot be written still leaves the die reason and exit 2 (#387)", (t) => {
  const r = repo(t);
  const c = claim(r.w, 9, "release-ticket");
  commit(c.wt, "the member's work", "work\n");
  gitShim(r, `case "$1 $2" in "cherry refs/remotes/origin/main") echo 'cherry shim failure' >&2; exit 1 ;; esac`);

  const res = spawnSync("sh", ["-c", 'exec >&-; exec sh "$@"', "sh", SCRIPT, ...c.args, "--apply"], {
    cwd: r.w,
    env: r.env(),
    encoding: "utf8",
  });

  const cause = `git cherry failed on ${c.branch} against origin/main, so whether it carries unique commits is unknown`;
  assert.equal(res.status, 2, "not the 1 this script uses for `NOT released`, which no write error may fabricate");
  assert.ok(
    res.stderr.includes(`release-ticket: ${cause}`),
    // Pinned WITH the script's own `$NAME:` prefix, not on the bare cause. bash
    // 3.2 as /bin/sh flushes the failed stdout receipt to stderr, and that
    // receipt embeds this same cause inside its `"blockers":[…]` — so a bare
    // `includes(cause)` is satisfied by the leaked JSON and stays green with
    // `die`'s own printf deleted. Measured: that mutant passes under macOS
    // /bin/sh unpinned, and fails under /bin/sh, dash and zsh once prefixed.
    `the die reason survives the failed write in the script's own voice: ${JSON.stringify(res.stderr)}`,
  );
  assert.deepEqual(artefacts(r, c), { dir: true, worktree: true, branch: true }, "nothing may be deleted");
});

// `die`'s guard is `[ -n "${blockers:-}" ]`, and `set -u` is satisfied by an
// INHERITED value just as well as by one the run computed. An ambient variable
// of that name therefore took the guard true on an early die — before `$issue`
// exists — and the receipt printf aborted on `issue: unbound variable`, losing
// the very diagnostic the die is there to print. Any non-empty value does it:
// `[ -n ]` tests non-emptiness, not JSON validity, so `[]` is as fatal as
// `[x]`.
//
// Two things are deliberately NOT pinned here, and the reasons differ:
//
// The EXIT CODE, because the code this defect produced is platform-asymmetric —
// bash-as-/bin/sh gives 1, dash gives 2, zsh gives 1 — so a code pin measured on
// one of them says nothing about CI running another. (The sibling
// write-failure test above does pin its code, correctly: there the code IS the
// defect. The two choices differ because the failures differ; do not unify them.)
//
// The WORDING, because it is not a discriminator at all (#991). This assertion
// used to be `/unbound variable|parameter not set/` — an alternation of the two
// shells the fix was measured against, which a third shell wording a nounset
// abort a third way slips silently. What every shell does agree on is the NAME
// of the variable it refused to expand, so the pin keys on `issue` and the
// alternation is gone. Measured on this file's own fixture, guard removed:
//
//   /bin/sh   bash 3.2.57  exit 1  `…/release-ticket.sh: line 156: issue: unbound variable`
//   /bin/dash              exit 2  `…/release-ticket.sh: 156: issue: parameter not set`
//   /bin/zsh  zsh 5.9      exit 1  `die:3: issue: parameter not set`
//   /bin/ksh  ksh 93u+     exit 1  `…/release-ticket.sh: line 156: issue: parameter not set`
//   bash 5.3.15 (brew)     exit 1  `…/release-ticket.sh: line 156: issue: unbound variable`
//
// Five shells, three position formats, two wordings, two exit codes — and one
// thing in common, the name. zsh makes the point twice over: it words the abort
// dash's way while exiting bash's, and its position prefix is the FUNCTION name
// rather than a script path and line, so a pin anchored on `line \d+` or on the
// script's own name would have missed it too. Note also that the wording does
// not track the shell family — ksh 93u+ says `parameter not set` where bash
// says `unbound variable` — which is precisely why enumerating wordings is a
// treadmill and the name is the only invariant.
//
// Anchored on the abort's SHAPE rather than matched as a bare substring,
// because unlike the `branch_rw`/`sha_j` siblings — machine-made names that
// appear nowhere else — `issue` is a word this script says on healthy paths:
// the usage diagnostic the positive assertion above requires literally reads
// `<issue>`, so a bare `/issue/` would red every run forever. Shells report a
// nounset abort as `<position>: <name>: <message>`, so the pin demands `issue`
// as its own colon-delimited field followed by a message — `(?:^|:)` tolerates
// zsh's prefix and a prefix-less abort alike, and the trailing `\s+\S` requires
// the message to exist. Verified non-firing against the usage line (with and
// without its angle brackets), the `could not read the worktree list for #$issue: $wt_why` die, the
// `no JSON receipt for #%s` arm, and a `{"issue":9,…}` receipt leaked to stderr
// by bash 3.2 — and firing on all five aborts above plus an invented sixth
// wording (`issue: is unset and no default given`) that the old alternation let
// through.
const NOUNSET_ABORT_ON_ISSUE = /(?:^|:)\s*issue:\s+\S/m;
for (const inherited of ["[]", "[x]", '"x",']) {
  test(`an inherited blockers=${inherited} does not silence an early die (#387)`, () => {
    const res = spawnSync("sh", [SCRIPT], {
      env: { ...process.env, blockers: inherited },
      encoding: "utf8",
    });
    // Ordered first: this mutation (deleting the script's own `blockers=""`
    // override) never reaches the usage printf at all — the receipt branch's
    // `"$issue"` reference aborts the shell under `set -u` before `die` falls
    // through to its unconditional `printf '%s: %s\n' "$NAME" "$1" >&2`. A
    // `node:test` body stops at its first failing assertion, so the check
    // that actually discriminates this regression must run before the one
    // that doesn't: the usage-diagnostic match below passes on both the
    // healthy run and a run mutated some OTHER way that still reaches the
    // printf, but on THIS mutation it is the NOUNSET check that fires.
    assert.doesNotMatch(
      res.stderr,
      NOUNSET_ABORT_ON_ISSUE,
      // The NAME, never the wording: five shells word this abort two ways on two
      // exit codes, and all five name `issue`. See the header above.
      `and the die is not itself killed by set -u: ${JSON.stringify(res.stderr)}`,
    );
    assert.match(res.stderr, /release-ticket: usage: release-ticket\.sh/, "the usage diagnostic still prints");
    assert.equal(res.stdout, "", "no half-written receipt: this die has nothing accumulated to report");
  });
}

// The control this fix must not break: a die with nothing accumulated stays
// exactly as it was — no `$blockers` reference reached at all, so the check is
// exercised by the existing "an unreachable remote" and ".git file" cases below
// (each asserts `json === null` for a die on a claim with no blocker computed
// yet), not repeated here.

test("a dirty worktree blocks on its own", (t) => {
  const r = repo(t);
  const c = claim(r.w, 9, "release-ticket");
  writeFileSync(join(c.wt, "scratch.txt"), "work that exists nowhere else\n");

  const { code, json } = release(r, c);
  assert.equal(json.blockers.length, 1, `no commit exists, so only the dirty check can fire: ${json.blockers}`);
  assert.match(json.blockers[0], /1 uncommitted change\(s\)/);
  assert.equal(code, 1);
  assert.deepEqual(artefacts(r, c), { dir: true, worktree: true, branch: true }, "nothing may be deleted");
});

// #730 (see reap.sh's branch sweep for the full explanation) — a bare
// `--porcelain` reads clean over a dirty tree under
// `status.showUntrackedFiles = no`, releasing a claim whose only copy of
// that work is the directory about to be deleted.
test("a dirty worktree blocks under status.showUntrackedFiles=no (#730)", (t) => {
  const r = repo(t);
  const c = claim(r.w, 9, "release-ticket");
  writeFileSync(join(c.wt, "scratch.txt"), "work that exists nowhere else\n");
  git(r.w, "config", "status.showUntrackedFiles", "no");
  assert.equal(git(c.wt, "status", "--porcelain"), "",
    "fixture: the config must really silence the unpinned probe, or this test measures nothing");

  const { code, json } = release(r, c);
  assert.equal(json.blockers.length, 1, `no commit exists, so only the dirty check can fire: ${json.blockers}`);
  assert.match(json.blockers[0], /1 uncommitted change\(s\)/);
  assert.equal(code, 1);
  assert.deepEqual(artefacts(r, c), { dir: true, worktree: true, branch: true }, "nothing may be deleted");
  assert.equal(readFileSync(join(c.wt, "scratch.txt"), "utf8"), "work that exists nowhere else\n",
    "the untracked file must survive the run");
});

// #119, the other direction: the library is present and its tools are not.
// `block()` used to splice `$(jstr "$1")` straight into the accumulator, which
// is not a simple command, so `set -e` read only the assignment — a failed
// escape aborted at exit 1, byte-identical to the blocked verdict below, with
// neither the receipt that verdict carries nor a line on stderr. Assigned
// first, the status is readable and the answer becomes a 2.
//
// The shim is selected on CONTENT, not on argv: `branch_j`/`wt_j` are escaped
// well before the precondition scan and go through the same `jstr`, so a sed
// that failed unconditionally would abort there instead and prove nothing about
// `block()`. Only a blocker string carries "uncommitted change".
test("a blocker that cannot be escaped is exit 2 with a cause, never the blocked verdict", (t) => {
  const r = repo(t);
  const c = claim(r.w, 9, "release-ticket");
  writeFileSync(join(c.wt, "scratch.txt"), "work that exists nowhere else\n");

  const bin = mkdtempSync(join(tmpdir(), "release-ticket-esc-"));
  t.after(() => rmSync(bin, { recursive: true, force: true }));
  const realSed = execFileSync("sh", ["-c", "command -v sed"], { encoding: "utf8" }).trim();
  writeExecStub(join(bin, "sed"), `#!/bin/sh
case " $* " in
  *:a*)
    in=$(cat)
    case "$in" in *'uncommitted change'*) exit 1 ;; esac
    printf '%s\\n' "$in" | exec ${realSed} "$@" ;;
esac
exec ${realSed} "$@"
`);

  const res = release(r, c, { env: { PATH: `${bin}:${r.env().PATH}` } });

  assert.equal(res.code, 2,
    "exit 1 is `NOT released — blocked`, and a run that could not render its blocker has not established one");
  assert.match(res.stderr, /could not escape the blocker for #9/,
    "and the cause names the field rather than leaving the operator with a silent 1");
  assert.equal(res.out, "", "no receipt: a blockers array missing an element is not the record this exit promises");
  assert.deepEqual(artefacts(r, c), { dir: true, worktree: true, branch: true }, "nothing may be deleted");
});

// --- #896: the same library, the OTHER `jstr` chain — the four receipt fields
// escaped once at the top, ahead of every precondition and every mutation. The
// case above pins `block()`'s guard; nothing pinned this one, and every case
// in this file that reaches the receipt asserts what a WORKING escaper
// produces. Measured, downgrading its `|| die` to a message-preserving warning
// left this whole file green.
//
// `halt()`'s own `jstr` escape (the `blocker_j` assignment) is the same class of
// defect on the halt/blocker path — seen, not missed: ticket #896 scoped it
// out as a different code path, not exercised by this file's matrix.
//
// The downgrade does not emit a malformed receipt. `branch_j`, `branch_rw`,
// `wt_j` and `wt_rw` are assigned by one `&&` chain, so the first `jstr` that
// fails short-circuits the rest and leaves those names unset; with the guard
// advisory the run continues through the precondition scan and through the
// mutations, and `set -u` aborts the shell only when the final receipt
// `printf` reads one of them.
//
// That is what makes the downgrade worse here than a lost receipt. Exit 1 out
// of THIS script is a verdict — `#<n> NOT released — nothing was touched` —
// and it is what a bash-family `sh` aborts with, AFTER the worktree, the
// branch and the label have all been released. The guard's whole placement is
// that it fires before the first mutation, which is what the artefact
// assertion below measures.
//
// Which abort it is, though, is the shell's to choose and not this script's,
// and dash's lands on 2 — the very status a firing guard returns, under the
// same message a message-preserving downgrade still prints. `release` spawns a
// bare `sh`, and `.github/workflows/ci.yml`'s `check` job runs on
// `ubuntu-latest`, where that name resolves to dash: an exit-code assertion
// therefore pins this guard on a developer's Mac and lets the mutant through
// on the runner that gates the merge, and a wording assertion pins nothing in
// either shell. `branch_rw` is what discriminates instead — both shells name
// it, and it reaches stderr only from that nounset abort.
//
// Selected on CONTENT for the reason the case above is, in the other
// direction: `branch_j` is the FIRST `jstr` a clean run reaches, so a marker
// carried by the claim's own slug fails exactly this chain and nothing later.
const REAL_SED = execFileSync("sh", ["-c", "command -v sed"], { encoding: "utf8" }).trim();

/** A dir holding a `sed` shim with the given body, prepended to PATH. */
function sedShim(t, body) {
  const bin = mkdtempSync(join(tmpdir(), "release-ticket-sed-shim-"));
  t.after(() => rmSync(bin, { recursive: true, force: true }));
  writeExecStub(join(bin, "sed"), `#!/bin/sh\n${body}\n`);
  return bin;
}

// For the `in-progress` label scan's own grep_probe-style fix (#1543).
const REAL_GREP = execFileSync("sh", ["-c", "command -v grep"], { encoding: "utf8" }).trim();

/** A dir holding a `grep` shim with the given body, prepended to PATH. */
function grepShim(t, body) {
  const bin = mkdtempSync(join(tmpdir(), "release-ticket-grep-shim-"));
  t.after(() => rmSync(bin, { recursive: true, force: true }));
  writeExecStub(join(bin, "grep"), `#!/bin/sh\n${body}\n`);
  return bin;
}

test("a receipt field that cannot be escaped is exit 2, never the `nothing was touched` verdict", (t) => {
  const r = repo(t);
  const c = claim(r.w, 9, "esc-boom");
  const bin = sedShim(t, `case " $* " in
  *:a*)
    in=$(cat)
    case "$in" in *esc-boom*) echo "sed: outage" >&2; exit 1 ;; esac
    printf '%s\\n' "$in" | exec ${REAL_SED} "$@" ;;
esac
exec ${REAL_SED} "$@"`);

  const res = release(r, c, { env: { PATH: `${bin}:${r.env().PATH}` } });

  // Whether this fixture measured the guard at all is settled before its
  // verdict is read: an assertion that fails masks every one after it, and
  // "the shim broke something else" and "the guard is not fatal" are not
  // interchangeable diagnoses.
  assert.match(res.stderr, /sed: outage/, "the escaper ran and failed, which is the failure under test");
  assert.match(res.stderr, /could not escape the receipt fields for #9/,
    "and it is the receipt chain that failed, not `block()`'s guard or a precondition");

  assert.equal(res.code, 2,
    "a receipt that could not be escaped is `the question could not be answered`. Exit 1 is this script's `NOT released — nothing was touched`, which a run that never reached a precondition may not claim.");
  assert.equal(res.out, "", "no receipt: a payload whose fields were never escaped is not a record of anything");
  assert.doesNotMatch(res.stderr, /branch_rw/,
    "the guard must stop the script, not warn and leave the receipt `printf` reading names the `&&` chain never assigned. The NAME, never the wording: bash says `branch_rw: unbound variable` at exit 1 and dash `branch_rw: parameter not set` at exit 2, so the exit-2 assertion above passes on the mutant under the shell CI actually runs, and the guard's own message survives a downgrade that preserves it.");
  assert.deepEqual(artefacts(r, c), { dir: true, worktree: true, branch: true },
    "and the guard fires ahead of the first mutation — warned instead of fatal, this run releases all three and then aborts with no receipt at all");
});

test("a shadowed `sed` that works releases normally — the guard refuses only a real outage", (t) => {
  // The false-positive half, and the control the case above needs: shadowing
  // `sed` on PATH is not by itself fatal to this script. Same fixture and the
  // same shadowed name, a passthrough body — so the exit 2 up there is the
  // escaper failing, not the shim's mere presence. Without this, that case
  // could be measuring a PATH it broke wholesale and still read green.
  const r = repo(t);
  const c = claim(r.w, 9, "esc-boom");
  const bin = sedShim(t, `exec ${REAL_SED} "$@"`);

  const { code, json } = release(r, c, { env: { PATH: `${bin}:${r.env().PATH}` } });

  assert.equal(code, 0);
  assert.equal(json.released, true, "a working escaper must not change the verdict");
  assert.equal(json.branch, "fix/9-esc-boom", "and the escaped fields carry the real values, not the empty slots a failed chain leaves");
  // The tail only: git reports the worktree through its realpath, and macOS
  // resolves the fixture's `/var` tmpdir to `/private/var`.
  assert.match(json.worktree, /\/\.worktrees\/9-esc-boom$/, "and the second escaped pair carries the worktree path");
  assert.deepEqual(artefacts(r, c), { dir: false, worktree: false, branch: false });
});

test("a pushed branch blocks on its own", (t) => {
  const r = repo(t);
  const c = claim(r.w, 9, "release-ticket");
  git(r.w, "push", "-q", "origin", c.branch);

  const { code, json } = release(r, c);
  assert.equal(json.blockers.length, 1, `the tree is clean and empty, so only the remote check can fire: ${json.blockers}`);
  assert.match(json.blockers[0], /exists on origin/);
  assert.equal(code, 1);
  assert.deepEqual(artefacts(r, c), { dir: true, worktree: true, branch: true }, "nothing may be deleted");
});

/** A claim whose work was pushed: the branch is on origin, at the tip the local one holds. */
function pushedClaim(r) {
  const c = claim(r.w, 9, "release-ticket");
  commit(c.wt, "work", "work\n");
  git(c.wt, "push", "-q", "origin", c.branch);
  return c;
}

test("a pushed branch whose only PR is CLOSED unmerged releases, its remote branch with it", (t) => {
  const r = repo(t);
  const c = pushedClaim(r);
  const env = { GH_PRS: "12:CLOSED" };

  const dry = release(r, c, { apply: false, env });
  assert.deepEqual([dry.code, dry.json.released, dry.json.applied, dry.json.blockers], [0, true, false, []], dry.stderr);
  assert.ok(dry.stderr.includes(`would: git push origin --delete refs/heads/${c.branch} `), `the dry run must list the remote delete: ${dry.stderr}`);
  assert.ok(dry.stderr.includes("PR states on"), `the dry run must list the PR states: ${dry.stderr}`);
  assert.deepEqual(artefacts(r, c), { dir: true, worktree: true, branch: true }, "a dry run deletes nothing");
  assert.notEqual(git(r.w, "ls-remote", "--heads", "origin", c.branch), "", "nor the remote branch");

  const { code, json } = release(r, c, { env });
  assert.equal(code, 0);
  assert.deepEqual([json.released, json.applied, json.blockers], [true, true, []]);
  assert.deepEqual(artefacts(r, c), { dir: false, worktree: false, branch: false });
  assert.equal(git(r.w, "ls-remote", "--heads", "origin", c.branch), "", "the remote branch is gone");
  assert.ok(r.calls().some((l) => l.includes("--remove-label in-progress")), "and the label drops");
});

test("a pushed branch with a PR that is not CLOSED unmerged blocks, and nothing is deleted", (t) => {
  for (const prs of ["12:OPEN", "12:MERGED", "12:CLOSED 13:OPEN"]) {
    const r = repo(t);
    const c = pushedClaim(r);
    const { code, json } = release(r, c, { env: { GH_PRS: prs } });
    assert.equal(code, 1, prs);
    assert.match(json.blockers[0], /not closed unmerged/, prs);
    assert.deepEqual(artefacts(r, c), { dir: true, worktree: true, branch: true }, `${prs}: nothing may be deleted`);
    assert.notEqual(git(r.w, "ls-remote", "--heads", "origin", c.branch), "", `${prs}: the remote branch stays`);
  }
});

test("a pushed branch no PR names blocks, and so does a PR list that cannot be read", (t) => {
  const r = repo(t);
  const c = pushedClaim(r);

  const none = release(r, c);
  assert.equal(none.code, 1, none.stderr);
  assert.match(none.json.blockers[0], /no PR names it/);

  const failed = release(r, c, { env: { GH_RC: "1" } });
  assert.equal(failed.code, 2, failed.stderr);
  assert.match(failed.stderr, /gh pr list failed/);
  assert.deepEqual(artefacts(r, c), { dir: true, worktree: true, branch: true }, "nothing may be deleted");
});

test("a CLOSED PR does not release a branch carrying a commit origin lacks", (t) => {
  const r = repo(t);
  const c = pushedClaim(r);
  commit(c.wt, "unpushed", "more\n");

  const { code, json } = release(r, c, { env: { GH_PRS: "12:CLOSED" } });
  assert.equal(code, 1);
  assert.match(json.blockers[0], /not at the tip origin holds/);
  assert.deepEqual(artefacts(r, c), { dir: true, worktree: true, branch: true }, "unpushed work must survive");
});

test("a pushed claim that is blocked locally reports every blocker without asking GitHub", (t) => {
  // The PR states are read only once nothing local blocks: asked first, an
  // unreachable tracker turned this claim into an exit 2 with no receipt, its
  // dirty worktree unreported.
  const r = repo(t);
  const c = pushedClaim(r);
  writeFileSync(join(c.wt, "scratch.txt"), "work that exists nowhere else\n");

  const { code, json, stderr } = release(r, c, { env: { GH_RC: "1" } });
  assert.equal(code, 1, `blocked, not unanswerable: ${stderr}`);
  assert.ok(json.blockers.some((b) => /uncommitted change/.test(b)), `the local blocker is reported: ${json.blockers}`);
  assert.ok(json.blockers.some((b) => /exists on origin/.test(b)), `and so is the pushed branch: ${json.blockers}`);
  assert.deepEqual(r.calls(), [], "no tracker call is needed to know this claim is blocked");
});

test("the PR lookup counts only PRs from this repository", (t) => {
  // `--head` matches a head branch NAME, so a fork's closed PR whose branch
  // happens to share this one's name would read as this branch's and lift the
  // block on a branch no PR of ours names. The stub cannot run gh's jq, so the
  // filter is pinned on the call the script makes.
  const r = repo(t);
  const c = pushedClaim(r);
  release(r, c, { apply: false, env: { GH_PRS: "12:CLOSED" } });
  const list = r.calls().find((l) => l.startsWith("pr list"));
  assert.ok(list, `the PR list was read: ${r.calls()}`);
  assert.match(list, /--json number,state,isCrossRepository /);
  assert.match(list, /select\(\.isCrossRepository \| not\)/, "and cross-repository PRs are filtered out before they are counted");
});

/** A second clone one commit ahead on the claim's branch, and the command that pushes it to origin. */
function latePush(r, c) {
  const late = join(r.w, "..", "late");
  execFileSync("git", ["clone", "-q", "-b", c.branch, join(r.w, "..", "origin.git"), late], { env: ENV });
  const sha = commit(late, "late", "late\n");
  return { sha, run: `git -C '${late}' push -q origin HEAD:refs/heads/${c.branch}` };
}

const originTip = (r, c) => git(r.w, "ls-remote", "--heads", "origin", c.branch).split("\t")[0];

test("a push landing on origin after the checks halts a closed-PR release before the remote delete", (t) => {
  const r = repo(t);
  const c = pushedClaim(r);
  const late = latePush(r, c);

  const { code, stderr } = release(r, c, { env: { GH_PRS: "12:CLOSED", GH_VIEW_RUN: late.run } });
  assert.equal(code, 2, stderr);
  assert.match(stderr, /PARTIALLY RELEASED — origin's \S+ moved since the checks — not deleted/);
  assert.equal(originTip(r, c), late.sha, "the late push survives on origin, and the local branch's commits with it");
  assert.ok(!r.calls().some((l) => l.includes("--remove-label")), "and the label stays");
});

test("a closed-PR claim whose local branch is already gone re-reads origin before the remote delete", (t) => {
  const r = repo(t);
  const c = pushedClaim(r);
  git(r.w, "worktree", "remove", c.wt);
  git(r.w, "update-ref", "-d", `refs/heads/${c.branch}`);
  const late = latePush(r, c);

  const halted = release(r, c, { env: { GH_PRS: "12:CLOSED", GH_VIEW_RUN: late.run } });
  assert.equal(halted.code, 2, halted.stderr);
  assert.match(halted.stderr, /origin's \S+ moved since the checks/);
  assert.equal(originTip(r, c), late.sha, "the late push is not deleted with the branch");

  // The control: with nothing landing in the window the same claim releases
  // from the remote alone, so the halt above was the re-read and not a fixture
  // that never reached the delete.
  const { code, json, stderr } = release(r, c, { env: { GH_PRS: "12:CLOSED" } });
  assert.equal(code, 0, stderr);
  assert.equal(json.released, true);
  assert.equal(git(r.w, "ls-remote", "--heads", "origin", c.branch), "", "the remote branch is gone");
});

test("an origin that cannot be re-read before the remote delete halts a closed-PR release", (t) => {
  const r = repo(t);
  const c = pushedClaim(r);
  const origin = join(r.w, "..", "origin.git");

  const { code, stderr } = release(r, c, { env: { GH_PRS: "12:CLOSED", GH_VIEW_RUN: `mv '${origin}' '${origin}.away'` } });
  renameSync(`${origin}.away`, origin);
  assert.equal(code, 2, stderr);
  assert.match(stderr, /PARTIALLY RELEASED — cannot re-read origin's \S+ before the delete — not deleted/);
  assert.notEqual(git(r.w, "ls-remote", "--heads", "origin", c.branch), "", "the remote branch is not deleted");
  assert.ok(!r.calls().some((l) => l.includes("--remove-label")), "and the label stays");
});

test("a commit on the local branch after the checks halts a closed-PR release before either branch delete", (t) => {
  const r = repo(t);
  const c = pushedClaim(r);

  const { code, stderr } = release(r, c, { env: { GH_PRS: "12:CLOSED", GH_VIEW_RUN: `git -C '${c.wt}' commit -q --allow-empty -m late` } });
  assert.equal(code, 2, stderr);
  assert.match(stderr, /\S+ is no longer at the tip origin holds — not deleted/);
  assert.equal(artefacts(r, c).branch, true, "the late commit survives on the local branch");
  assert.notEqual(git(r.w, "ls-remote", "--heads", "origin", c.branch), "", "and origin keeps its branch");
});

test("a pushed claim whose local tip cannot be read is unknown, never released", (t) => {
  const r = repo(t);
  const c = pushedClaim(r);
  // Only the tip read fails: the `--quiet` probe that sets has_branch, and every
  // other git call, reach real git.
  gitShim(r, `[ "$*" = "rev-parse --verify refs/heads/${c.branch}" ] && { echo "fatal: simulated" >&2; exit 128; }`);

  const { code, stderr } = release(r, c, { env: { GH_PRS: "12:CLOSED" } });
  assert.equal(code, 2, stderr);
  assert.match(stderr, /cannot read \S+'s tip, so whether it matches origin's is unknown/);
  assert.deepEqual(artefacts(r, c), { dir: true, worktree: true, branch: true }, "nothing may be deleted");
  assert.notEqual(git(r.w, "ls-remote", "--heads", "origin", c.branch), "", "nor the remote branch");
});

test("a remote delete origin refuses halts naming the branch origin still holds", (t) => {
  const r = repo(t);
  const c = pushedClaim(r);
  writeExecStub(
    join(r.w, "..", "origin.git", "hooks", "pre-receive"),
    "#!/bin/sh\nwhile read -r old new ref; do case $new in *[!0]*) ;; *) echo 'deletes refused' >&2; exit 1 ;; esac; done\n",
  );

  const { code, stderr } = release(r, c, { env: { GH_PRS: "12:CLOSED" } });
  assert.equal(code, 2, stderr);
  assert.match(stderr, /git push --delete refused \S+ on origin \(rc \d+\) — origin still holds it/);
  assert.notEqual(git(r.w, "ls-remote", "--heads", "origin", c.branch), "", "the remote branch is still there");
  assert.ok(!r.calls().some((l) => l.includes("--remove-label")), "and the label stays");
});

test("a remote delete killed after origin applied it is read back and the release completes", (t) => {
  // origin runs post-receive after the ref update, and the push waits for it,
  // so the watchdog kills a push whose delete already landed. Called a refusal,
  // that left the label on a ticket with nothing left to release.
  const r = repo(t);
  const c = pushedClaim(r);
  writeExecStub(join(r.w, "..", "origin.git", "hooks", "post-receive"), "#!/bin/sh\nsleep 4\n");

  const { code, json, stderr } = release(r, c, { env: { GH_PRS: "12:CLOSED", FLEET_NET_TIMEOUT: "1" } });
  assert.match(stderr, /\$ git ls-remote --heads origin/, `the push was killed and origin read back: ${stderr}`);
  assert.equal(code, 0, stderr);
  assert.equal(json.released, true);
  assert.equal(git(r.w, "ls-remote", "--heads", "origin", c.branch), "", "the remote branch is gone");
  assert.ok(r.calls().some((l) => l.includes("--remove-label in-progress")), "and the label drops");
});

test("a blocked claim reports its blocker without asking GitHub", (t) => {
  // Measured in a fresh clone whose origin is not a GitHub remote: reaching for
  // the tracker first turns every offline blocked claim into an unanswerable
  // one and buries the finding. The blockers already decided the answer.
  const r = repo(t);
  const c = claim(r.w, 9, "release-ticket");
  writeFileSync(join(c.wt, "scratch.txt"), "work that exists nowhere else\n");

  const { code, json } = release(r, c, { env: { GH_RC: "1" } });
  assert.equal(code, 1, "blocked, not unanswerable");
  assert.equal(json.blockers.length, 1);
  assert.equal(json.label, null, "the label was never read, and must not be reported as if it were");
  assert.deepEqual(r.calls(), [], "no tracker call is needed to know this claim is blocked");
});

test("the main checkout is never mistaken for the claim's worktree", (t) => {
  // Found in a fresh clone, where the claim branch is what HEAD points at. Match
  // the main worktree and `git worktree remove` refuses — but only after the
  // label has been dropped, leaving the ticket hidden from candidates.mjs with
  // both artefacts still on disk.
  const r = repo(t);
  git(r.w, "checkout", "-q", "-b", "fix/9-release-ticket", "origin/main");

  const { code, json } = release(r, { args: ["9", "release-ticket", "fix"] });
  assert.equal(json.worktree, "", "the main checkout is not a worktree this script may remove");
  assert.match(json.blockers.join(" "), /checked out in the main checkout/);
  assert.equal(code, 1);
  assert.deepEqual(r.calls(), [], "and the label is never touched");
  assert.ok(
    git(r.w, "for-each-ref", "--format=%(refname:short)", "refs/heads").split("\n").includes("fix/9-release-ticket"),
    "the branch survives",
  );
});

test("a worktree that is no longer on the branch blocks instead of releasing around it", (t) => {
  // `worktree list` locates the claim by its branch, and the worktree does not
  // stay on it: an interrupted rebase leaves it detached, a member can switch it.
  // Find nothing and the dirty check is skipped, so a claim whose worktree still
  // holds uncommitted work reports released — and the in-flight probe below still
  // reads the ticket as taken, which is the failure this script exists to fix.
  const r = repo(t);
  const c = claim(r.w, 9, "release-ticket");
  git(c.wt, "checkout", "-q", "--detach", "HEAD");
  writeFileSync(join(c.wt, "scratch.txt"), "work that exists nowhere else\n");

  const { code, json } = release(r, c);
  assert.equal(json.blockers.length, 1, `nothing is committed or pushed, so only the stray worktree can fire: ${json.blockers}`);
  // The name match and the branch mismatch, which is the whole of what the
  // suffix key established — not ownership, even here where the match really is
  // this claim's own directory. The case below is why (#1064).
  assert.match(json.blockers[0], /matches this claim's directory name 9-release-ticket but is not on fix\/9-release-ticket/);
  // The entry search belongs to the unresolved-HEAD arm alone (#455). Here git
  // resolved the branch, so there is no entry to go looking for and nothing to
  // search for it with.
  assert.doesNotMatch(json.blockers[0], /entry with: grep/, "a resolved branch leaves no entry to hunt for");
  assert.equal(json.released, false);
  assert.equal(code, 1);
  assert.deepEqual(r.calls(), [], "and the label is never touched");
  assert.equal(existsSync(join(c.wt, "scratch.txt")), true, "the member's work stays put");
  assert.ok(
    git(r.w, "for-each-ref", "--format=%(refname:short)", "refs/heads").split("\n").includes(c.branch),
    "the branch survives",
  );
});

test("a stranger's worktree sharing the claim's directory name is not called the claim's", (t) => {
  // The suffix key matches ANY linked worktree whose directory basename is
  // `<issue>-<slug>` and takes the first in porcelain order, so what it
  // establishes is a name collision, not ownership — which is what CONTEXT.md's
  // Stray already says: "matching this claim's directory name", not "this
  // claim's". Measured here: a decoy added FIRST takes the registry entry
  // `9-release-ticket` (the claim's own is then `9-release-ticket1`) and its
  // path sorts ahead of the claim's, so the key answers with the stranger while
  // the claim's own detached directory sits behind it.
  //
  // Refusing is still right — a same-basename directory under `.worktrees` is a
  // real collision an operator should look at — and the direction was never the
  // fault: rc 1, nothing deleted. The fault was the blocker asserting the
  // stranger's live tree was this claim's and sending the operator to
  // hand-release it. (#1064)
  const r = repo(t);
  // Under its own subdirectory, because `0-decoy` is what makes it sort ahead:
  // this is the fixture only while the stranger, not the claim, is the first
  // match.
  const decoy = join(r.w, ".worktrees", "0-decoy", "9-release-ticket");
  git(r.w, "worktree", "add", "-q", decoy, "-b", "decoy/9", "origin/main");
  const decoyReal = realpathSync(decoy);
  const c = claim(r.w, 9, "release-ticket");
  // The claim loses its `branch` line, so the branch lookup finds nothing and
  // the suffix key is what answers — the same route as the case above.
  git(c.wt, "checkout", "-q", "--detach", "HEAD");
  writeFileSync(join(c.wt, "scratch.txt"), "work that exists nowhere else\n");
  // realpathSync for the reason `relocate` gives: git canonicalises the paths it
  // records, so on macOS this suite's /var/... tmpdir reaches the listing as
  // /private/var/...
  const listing = git(r.w, "worktree", "list", "--porcelain");
  assert.ok(
    listing.indexOf(decoyReal) < listing.indexOf(realpathSync(c.wt)),
    `fixture: the stranger must sort ahead of the claim, or the key answers with the claim: ${listing}`,
  );

  const { code, json } = release(r, c);
  assert.equal(json.blockers.length, 1, `nothing is committed or pushed, so only the stray worktree can fire: ${json.blockers}`);
  assert.ok(
    json.blockers[0].startsWith(`worktree ${decoyReal} `),
    `the blocker is about the stranger, which is what makes what it says about it matter: ${json.blockers[0]}`,
  );
  // Additive, not a second opinion: the positive pin below already fails on
  // the exact #1064 wording, so this only earns its place if a blocker somehow
  // carried BOTH phrases — the positive match alone would let that through.
  assert.doesNotMatch(
    json.blockers[0],
    /is this claim's/,
    "ownership the suffix key never established, and on this fixture false outright",
  );
  assert.match(json.blockers[0], /matches this claim's directory name 9-release-ticket but is not on fix\/9-release-ticket/);
  assert.equal(json.released, false);
  assert.equal(code, 1);
  assert.deepEqual(r.calls(), [], "and the label is never touched");
  assert.equal(existsSync(join(c.wt, "scratch.txt")), true, "the claim's work stays put");
  assert.equal(existsSync(decoy), true, "and so does the stranger's tree");
  assert.deepEqual(
    git(r.w, "for-each-ref", "--format=%(refname:short)", "refs/heads").split("\n").sort(),
    ["decoy/9", "fix/9-release-ticket", "main"],
    "neither branch is deleted",
  );
});

test("a stray worktree whose directory is gone names the prune that clears it", (t) => {
  // Same guard, the other outcome: `stray` is matched on the worktree LIST, and
  // the registration outlives the directory — `worktree list --porcelain` keeps
  // the entry, annotated `prunable`, after an `rm -rf`. Asking only whether it is
  // registered sent every such claim to "release it by hand", which names an
  // action on a directory that is not there: nothing to release, so nothing the
  // operator does clears it, so the next run blocks identically — permanently,
  // with the label and the branch standing and the in-flight probe still reading
  // the ticket as taken.
  //
  // Still a blocker, not a release: the claim's branch is not what this worktree
  // has checked out, so releasing would delete a different ref and then reach the
  // `git worktree prune` every apply ends with — unanchoring a detached HEAD's
  // commits, which nothing else points at, as a side effect of releasing
  // something else. Naming that prune is handing the operator the same command
  // as a decision they make. It does clear the entry, and the run after it
  // releases (measured, git 2.50.1).
  const r = repo(t);
  const c = claim(r.w, 9, "release-ticket");
  git(c.wt, "checkout", "-q", "--detach", "HEAD");
  rmSync(c.wt, { recursive: true, force: true });

  const { code, json } = release(r, c);
  assert.equal(json.blockers.length, 1, `nothing is committed or pushed, so only the stray worktree can fire: ${json.blockers}`);
  assert.match(json.blockers[0], /git worktree prune/, "the remedy must be the one that clears a registration");
  assert.doesNotMatch(json.blockers[0], /by hand/, "there is no directory left for the operator to release");
  assert.equal(code, 1);
  assert.deepEqual(r.calls(), [], "and the label is never touched");
  // `artefacts().worktree` asks whether a worktree is registered ON THE BRANCH,
  // which a detached one never is — that is what makes it stray in the first
  // place. So the entry this case is about is measured by its path instead.
  assert.deepEqual(artefacts(r, c), { dir: false, worktree: false, branch: true }, "the branch survives");
  assert.ok(
    git(r.w, "worktree", "list", "--porcelain").includes("/.worktrees/9-release-ticket\n"),
    "and so does the stale entry: clearing it is the prune's job, not this blocked run's",
  );
});

test("a LOCKED stray worktree names the unlock, not a prune git silently skips", (t) => {
  // The remedy the guard above hands out has to be one git will actually
  // perform. `git worktree prune` SKIPS a locked entry — rc 0, nothing printed,
  // the registration still sitting there afterwards (measured, git 2.50.1) — so
  // naming it for a locked stray names no action the operator can take, and
  // every later run blocks identically. That is the permanent refusal this
  // script exists to clear, reintroduced by the remedy meant to clear it.
  const r = repo(t);
  const c = claim(r.w, 9, "release-ticket");
  git(c.wt, "checkout", "-q", "--detach", "HEAD");
  git(r.w, "worktree", "lock", c.wt, "--reason", "held by a review");
  rmSync(c.wt, { recursive: true, force: true });

  const { code, json } = release(r, c);
  assert.equal(json.blockers.length, 1, `nothing is committed or pushed, so only the stray worktree can fire: ${json.blockers}`);
  assert.match(json.blockers[0], /git worktree unlock/, "the lock is what makes both other remedies refuse, so it is named first");
  assert.doesNotMatch(json.blockers[0], /prune to clear the registration/, "a bare prune clears nothing here");
  assert.equal(code, 1);
  assert.deepEqual(r.calls(), [], "and the label is never touched");
  assert.ok(
    git(r.w, "worktree", "list", "--porcelain").includes("/.worktrees/9-release-ticket\n"),
    "the locked entry survives the blocked run: clearing it is the operator's decision",
  );
});

test("the locked-stray unlock hint survives a literal ' in the worktree path (#1554)", (t) => {
  // Sibling defect to #1100: the entry-search hint got routed through
  // `shquote`, but this arm's unlock hint — two arms above it in the same
  // if/elif chain — still interpolated `$stray` bare. An embedded `'` closes
  // the quote this hint has no quote of its own to reopen, so the shell
  // reading the pasted command silently drops both quote characters instead
  // of refusing to parse — the operator's `git worktree unlock` runs against
  // a truncated, different path and fails at rc 128 with nothing to explain
  // why. Pinned by RUNNING the emitted command against the real worktree, the
  // same discipline the entry-search fixture uses (#1100): a text match
  // cannot tell a correctly quoted path from a silently broken one.
  const r = repo(t, "w'q");
  const c = claim(r.w, 9, "release'ticket");
  git(c.wt, "checkout", "-q", "--detach", "HEAD");
  git(r.w, "worktree", "lock", c.wt, "--reason", "held by a review");
  rmSync(c.wt, { recursive: true, force: true });
  assert.ok(hasAttribute(git(r.w, "worktree", "list", "--porcelain"), "locked"), "fixture: the stray must really be locked before the remedy runs");

  const { code, json, stderr } = release(r, c);
  assert.equal(code, 1, stderr);
  assert.equal(json.blockers.length, 1, `nothing is committed or pushed, so only the stray worktree can fire: ${json.blockers}`);
  assert.match(json.blockers[0], /git worktree unlock/);

  const remedy = json.blockers[0].replace(/^[\s\S]*— /, "").replace(/, then prune or remove it$/, "");
  assert.notEqual(remedy, json.blockers[0], `the blocker names the remedy: ${json.blockers[0]}`);
  execFileSync("sh", ["-c", remedy], { cwd: r.w, encoding: "utf8", env: ENV });

  assert.ok(
    !hasAttribute(git(r.w, "worktree", "list", "--porcelain"), "locked"),
    `the pasted command actually unlocked the real entry, not a truncated one: ${remedy}`,
  );
});

test("the locked-stray unlock hint survives a plain space in the worktree path (#1537)", (t) => {
  // Sibling defect to #1554, same hint, a narrower trigger: a bare space needs
  // no embedded quote to break the pasted command — `git worktree unlock` reads
  // an unquoted path with a space as two separate arguments, so git refuses
  // outright at rc 129 with a bare `usage: git worktree unlock <worktree>` line
  // that names neither the path nor the reason — a pasted remedy that simply
  // cannot run, in contrast to #1554's embedded quote, which silently runs
  // against a wrong, truncated path instead of refusing at all.
  // shquote wraps the whole path in single quotes unconditionally, so it must
  // cover this case for free; pinned separately because a fix aimed only at
  // `'`-escaping (checking for a literal quote before quoting) would pass
  // #1554 while still breaking here.
  //
  // The space goes into the checkout root, not the slug: git refuses a space in
  // a branch name (measured, git 2.50.1, `fatal: '...' is not a valid branch
  // name`), so the branch this fixture needs cannot carry one — but nothing
  // about a worktree DIRECTORY name requires it, and the root the claim's
  // `.worktrees` entry hangs off is exactly the piece production sees vary
  // this way (a member's checkout under `~/dev/My Project`).
  const r = repo(t, "w s");
  const c = claim(r.w, 9, "release-ticket");
  git(c.wt, "checkout", "-q", "--detach", "HEAD");
  git(r.w, "worktree", "lock", c.wt, "--reason", "held by a review");
  rmSync(c.wt, { recursive: true, force: true });
  assert.ok(hasAttribute(git(r.w, "worktree", "list", "--porcelain"), "locked"), "fixture: the stray must really be locked before the remedy runs");

  const { code, json, stderr } = release(r, c);
  assert.equal(code, 1, stderr);
  assert.equal(json.blockers.length, 1, `nothing is committed or pushed, so only the stray worktree can fire: ${json.blockers}`);
  assert.match(json.blockers[0], /git worktree unlock/);

  const remedy = json.blockers[0].replace(/^[\s\S]*— /, "").replace(/, then prune or remove it$/, "");
  assert.notEqual(remedy, json.blockers[0], `the blocker names the remedy: ${json.blockers[0]}`);
  execFileSync("sh", ["-c", remedy], { cwd: r.w, encoding: "utf8", env: ENV });

  assert.ok(
    !hasAttribute(git(r.w, "worktree", "list", "--porcelain"), "locked"),
    `the pasted command actually unlocked the real entry, not a truncated one: ${remedy}`,
  );
});

test("a stray worktree the script may not stat keeps the hand-release remedy", (t) => {
  if (EUID0) return t.skip(NO_DENIAL);
  // -e is false for a directory that is gone and for one inside a prefix we may
  // not search, and only the first is an absence — the distinction the ancestor
  // walk exists to make, which a bare `[ -e "$stray" ]` would collapse. Read as
  // gone, this hands the operator `git worktree prune`: a command that discards
  // the registration of a worktree that is still sitting there with uncommitted
  // work in it, unregistering the only record of where that work lives.
  //
  // 0o000 on the PARENT, not on the worktree: the walk stops at the nearest
  // ancestor that exists, so making the worktree itself unsearchable leaves it
  // stat-able from outside and -e still answers true. Dropping the parent's bits
  // is what makes the entry unstattable while the ancestor that does answer is
  // the unsearchable one.
  const r = repo(t);
  const c = claim(r.w, 9, "release-ticket");
  git(c.wt, "checkout", "-q", "--detach", "HEAD");
  writeFileSync(join(c.wt, "precious.txt"), "work that exists nowhere else\n");
  const parent = join(r.w, ".worktrees");

  chmodSync(parent, 0o000);
  const { code, json } = release(r, c);
  // Restored before the first assert, for the reason "a worktree the script may
  // not look at is unknown, never a release" gives: the `precious.txt` read
  // below goes through this directory and gets EACCES while it is 0o000.
  chmodSync(parent, 0o755);

  assert.equal(code, 1);
  assert.equal(json.blockers.length, 1, `nothing is committed or pushed, so only the stray worktree can fire: ${json.blockers}`);
  assert.doesNotMatch(json.blockers[0], /prune/, "never a prune of a registration whose worktree may still be there");
  assert.match(json.blockers[0], /release it by hand/);
  assert.equal(readFileSync(join(c.wt, "precious.txt"), "utf8"), "work that exists nowhere else\n");
});

test("a stray worktree with no surviving ancestor below / still names the prune (#178)", (t) => {
  // The escalation of the two cases above, and the one the ancestor walk used
  // to lose: `${p%/*}` on `/x` yields the empty string rather than `/`, so a
  // path whose every ancestor below the root is gone fell out of the loop on
  // "" and `[ -x "" ]` answered unknown — for a path that is provably absent
  // with a searchable root. That sent it to the `else` and printed
  // "release it by hand" about a directory that is not there: nothing for the
  // operator to release, so nothing clears it, so every later run blocks the
  // same way. That is the #81 permanent refusal, reached through the one path
  // shape nobody tested.
  const r = repo(t);
  const c = claim(r.w, 9, "release-ticket");
  git(c.wt, "checkout", "-q", "--detach", "HEAD");
  // Ends in the claim's own `<issue>-<slug>`, because `stray` is matched on
  // that exact path suffix — a leaf of any other name is not this claim's.
  const dest = relocate(r.w, c.wt, "/nonexistent-top-level-178/9-release-ticket");

  const { code, json } = release(r, c);
  assert.equal(code, 1);
  assert.equal(json.blockers.length, 1, `nothing is committed or pushed, so only the stray worktree can fire: ${json.blockers}`);
  assert.match(json.blockers[0], /git worktree prune/, "the remedy must be the one that clears a registration");
  assert.doesNotMatch(json.blockers[0], /by hand/, "there is no directory left for the operator to release");
  assert.ok(json.blockers[0].includes(dest), "and it must name the path git listed");
  assert.deepEqual(r.calls(), [], "and the label is never touched");
});

test("a backslash in the argv slug does not make a real stray worktree read as absent (#799)", (t) => {
  // The stray lookup's needle is `/$issue-$slug`, built from argv rather than
  // read off disk, and it used to go in through `awk -v d=...`. POSIX awk
  // processes C-style escapes in a `-v` VALUE, so the two literal bytes `\n`
  // in <slug> decoded to one newline byte inside the needle while the
  // porcelain listing kept the two literal bytes verbatim — the length and
  // suffix comparison then both went wrong, awk still exited 0 having simply
  // matched nothing, and a real stray worktree read as absent.
  //
  // With `stray` empty AND `wt` empty (no branch named `fix/9-back\nslash`
  // exists to match), the run fell into the orphan probe instead, which
  // checked a path this stray never occupied and then died misdiagnosing it
  // as a mistyped <slug> — never naming the stray, never offering its prune
  // remedy, and refusing for a reason that was not the true one.
  const r = repo(t);
  const c = claim(r.w, 9, "release-ticket");
  // Not claim-ticket.sh's own route: git rejects a backslash in a refname, so
  // this needle only ever arrives through release-ticket.sh's own argv, as a
  // hand-invoked or scripted call naming a directory a normal claim never
  // would. The registration is retargeted at such a directory here — a real
  // path git's own porcelain will list, ending in the literal `9-back\nslash`
  // suffix the retyped needle must match byte for byte.
  const dest = relocate(r.w, c.wt, join(r.w, ".worktrees", "9-back\\nslash"));

  const { code, json, stderr } = release(r, { args: ["9", "back\\nslash", "fix"] });
  assert.equal(code, 1, `the suffix key must find the stray and block, not die misdiagnosing a typo: ${stderr}`);
  assert.ok(json, `no payload: the run refused before ever finding the stray — ${stderr}`);
  assert.equal(json.blockers.length, 1, `nothing is committed or pushed, so only the stray worktree can fire: ${json.blockers}`);
  assert.match(json.blockers[0], /git worktree prune/, "the remedy must be the one that clears a registration");
  assert.ok(json.blockers[0].includes(dest), "and it must name the path git listed, byte for byte");
  assert.doesNotMatch(stderr, /check the <slug> and <type> arguments/,
    "the old bug misdiagnosed this as a typo instead of finding the stray");
  assert.deepEqual(r.calls(), [], "and the label is never touched");
});

test("a stray worktree whose HEAD git could not resolve blocks without claiming a branch mismatch", (t) => {
  // A fourth way into the same `else`, distinct from the two above: the
  // worktree is sitting on exactly the claim's branch, present and readable,
  // but git could not resolve its admin HEAD file — so the branch lookup that
  // finds `wt` comes back empty and this worktree reads as `stray` too. The
  // old `else` then told the operator the worktree was on some OTHER branch,
  // which is false: it is on this one, and git simply could not say so.
  //
  // Garbage content is the fixture here — no permission bits, no symlink —
  // and it reproduces the exact porcelain shape all four broken-HEAD routes
  // produce: the null object id with no `branch` line. The four are enumerated
  // at `unresolved_head` in release-ticket.sh; the dangling-symlink and
  // directory routes are built in "the symlink and directory HEAD shapes reach
  // the same arm, `detached` line and all", and the `chmod 000` route in "the
  // chmod 000 HEAD shape reaches the same arm, and prints no `detached` line".
  //
  // No checkout call: this worktree never left the branch claim-ticket.sh put
  // it on. Only its admin HEAD file is broken.
  const r = repo(t);
  const c = claim(r.w, 9, "release-ticket");
  writeFileSync(join(r.w, ".git", "worktrees", "9-release-ticket", "HEAD"), "garbage\n");

  // The other half of `unresolved_head`'s parenthetical, and the fixture-shape
  // pin the `chmod 000` case carries too: this route is the second of the two
  // that print no `detached` line, and unlike `chmod 000` it needs no
  // permission bit, so it still measures under euid 0. Without it this fixture
  // can be quietly rebuilt as the dangling-symlink shape and the whole suite
  // stays green, leaving one of the four routes untested (measured).
  assert.doesNotMatch(git(r.w, "worktree", "list", "--porcelain"), /^detached$/m,
    "fixture: garbage content, like chmod, prints no detached line");

  const { code, json, stderr } = release(r, c);
  assert.ok(json, `no payload: the arm refused instead of blocking — ${stderr}`);
  assert.equal(json.blockers.length, 1, `nothing is committed or pushed, so only the stray worktree can fire: ${json.blockers}`);
  assert.match(json.blockers[0], /could not read its HEAD/);
  // Anchored against the exact branch-mismatch phrase, not a shared word: this
  // message and the `else`'s both contain "... by hand", so a bare /by hand/
  // check would pass whichever one fired.
  assert.doesNotMatch(json.blockers[0], /is not on fix\/9-release-ticket/, "the worktree IS on this branch — git just could not tell");
  assert.doesNotMatch(json.blockers[0], /release it by hand/, "distinct message from the branch-mismatch else");
  assert.doesNotMatch(json.blockers[0], /prune/, "not the directory-gone remedy either");
  assert.equal(json.released, false);
  assert.equal(code, 1);
  assert.deepEqual(r.calls(), [], "and the label is never touched");
  assert.deepEqual(
    artefacts(r, c),
    { dir: true, worktree: false, branch: true },
    "`artefacts().worktree` keys on the branch LINE, which the corrupt HEAD removed — the directory and branch both survive untouched",
  );
});

test("the symlink and directory HEAD shapes reach the same arm, `detached` line and all", (t) => {
  // The other two broken-HEAD routes enumerated at `unresolved_head` in
  // release-ticket.sh. The garbage fixture above pins that the arm fires; these
  // pin that it is keyed on the right FIELD, which nothing here could pin
  // before.
  //
  // All four routes produce the null object id with no `branch` line, but only
  // these two ALSO print a `detached` line (measured, git 2.50.1: chmod and
  // garbage do not). That makes them the only fixtures in this file whose
  // porcelain can tell `unresolved_head`'s `branch` key from a `detached` one —
  // adding `cur&&/^detached$/{hasbranch=1}` to it reds these and leaves every
  // other test in the file green (measured). Not because nothing else prints
  // the line — the genuine `--detach` fixtures elsewhere in this file do — but
  // because those carry a real sha, so the `nullhead` half of the guard never
  // fires for them and the added trigger has nothing left to flip. That
  // mutation is the exact misread the function's own comment warns about, and
  // until this fixture it was refuted by nothing.
  //
  // Neither shape touches a permission bit, so unlike the `chmod 000` route
  // built in "the chmod 000 HEAD shape reaches the same arm, and prints no
  // `detached` line", both reproduce as any user and mean the same thing
  // under euid 0, with no `EUID0` skip to carry.
  for (const shape of ["symlink", "dir"]) {
    const r = repo(t);
    const c = claim(r.w, 9, "release-ticket");
    const head = join(r.w, ".git", "worktrees", "9-release-ticket", "HEAD");
    rmSync(head);
    // Dangling INSIDE the fixture root, not at `/nonexistent`: the link only
    // has to fail to resolve, and one anchored in the temp repo cannot start
    // resolving because of something on the machine running the suite.
    if (shape === "symlink") symlinkSync(join(r.w, "no-such-head"), head);
    else mkdirSync(head);

    // The shape really reached the porcelain this test is named for, measured
    // on the repo rather than inferred from the prose above. A fixture that
    // quietly produced the garbage shape's output instead would duplicate the
    // test above and pin nothing new — the vacuous pass this whole case exists
    // to avoid. Only the claim's worktree can supply the line: the main
    // checkout is on `main` and carries a `branch` line.
    assert.match(git(r.w, "worktree", "list", "--porcelain"), /^detached$/m,
      `fixture: the ${shape} shape must really print the detached line`);

    const { code, json, stderr } = release(r, c);
    assert.ok(json, `no payload: the arm refused instead of blocking, ${shape} — ${stderr}`);
    assert.equal(json.blockers.length, 1, `nothing is committed or pushed, so only the stray worktree can fire: ${json.blockers}`);
    assert.match(json.blockers[0], /could not read its HEAD/, shape);
    assert.doesNotMatch(json.blockers[0], /is not on fix\/9-release-ticket/, `the worktree IS on this branch, ${shape}`);
    assert.doesNotMatch(json.blockers[0], /release it by hand/, `distinct message from the branch-mismatch else, ${shape}`);
    assert.equal(json.released, false, shape);
    assert.equal(code, 1, shape);
    // The sibling's two lines, not redundancy: a regression that blocked and
    // ALSO touched the tracker or deleted the worktree left this case green
    // while reddening the sibling (measured, both mutations). `worktree: false`
    // because `artefacts()` keys on the `branch` LINE, which the broken HEAD
    // removes — the directory and branch themselves both survive.
    assert.deepEqual(r.calls(), [], `and the label is never touched, ${shape}`);
    assert.deepEqual(artefacts(r, c), { dir: true, worktree: false, branch: true }, shape);
  }
});

test("the chmod 000 HEAD shape reaches the same arm, and prints no `detached` line", (t) => {
  // The fourth broken-HEAD route enumerated at `unresolved_head` in
  // release-ticket.sh, and the only one of the four needing a permission bit —
  // hence the skip below, which the garbage, symlink and directory routes do
  // not carry. Under euid 0 the mode denies nothing: git reads the HEAD, the
  // `branch` line comes back, the worktree stops being a stray at all and the
  // release proceeds. The fixture would build the HEALTHY shape and assert the
  // broken one's remedy.
  if (EUID0) return t.skip(NO_DENIAL);

  // A file's own bits do not gate its unlink, only its parent directory's do, so
  // a mode-000 HEAD costs `repo()`'s chmod-back teardown nothing — a naive
  // `rmSync` already clears it, where the fixtures putting a mode on a DIRECTORY
  // still rest on that chmod-back and get `ENOTEMPTY` without it (measured).
  // What this route does need is the in-body restore below, which the garbage,
  // symlink and directory routes have nothing to restore for.
  const r = repo(t);
  const c = claim(r.w, 9, "release-ticket");
  const head = join(r.w, ".git", "worktrees", "9-release-ticket", "HEAD");
  chmodSync(head, 0o000);

  // Both reads taken while the bit is off, asserted only after the restore
  // below: `artefacts()` runs `worktree list` itself, so an assert that fired
  // here would leave the mode at 000 for the rest of the case.
  const porcelain = git(r.w, "worktree", "list", "--porcelain");
  const { code, json, stderr } = release(r, c);
  // Guarded, because the restore runs before the first assert and must not
  // become the failure itself: strip this fixture's `chmodSync(head, 0o000)`
  // and the release SUCCEEDS, taking the whole worktree with it, so a bare
  // chmod here dies ENOENT and buries the shape assertion below that is the
  // real report (measured — it was the raw failure this case first produced).
  // Nothing leaks either way: a mode-000 FILE never blocks `rmSync`, and
  // `repo()`'s teardown chmods the root back regardless.
  if (existsSync(head)) chmodSync(head, 0o644);

  // The shape, measured on the repo rather than inferred from the enumeration.
  // Only the claim's worktree can supply either line: the main checkout is on
  // `main`, carrying a real sha and a `branch` line of its own.
  assert.match(porcelain, /^HEAD 0+$/m, "fixture: the mode alone must produce the null object id");
  assert.doesNotMatch(porcelain, /^branch refs\/heads\/fix\/9-release-ticket$/m, "fixture: and must take the branch line with it");
  // The half of the sibling's parenthetical that nothing in this file asserted
  // before: this route is one of the two that do NOT print `detached`, which is
  // why `unresolved_head` can key on that line in neither direction.
  assert.doesNotMatch(porcelain, /^detached$/m, "fixture: and chmod, unlike the symlink and directory shapes, prints no detached line");

  // Below the restore above, never before it: an assert that fired here while
  // the bit was still off would leave the mode at 000, the hazard that line's
  // own comment documents.
  assert.ok(json, `no payload: the arm refused instead of blocking — ${stderr}`);
  assert.equal(json.blockers.length, 1, `nothing is committed or pushed, so only the stray worktree can fire: ${json.blockers}`);
  assert.match(json.blockers[0], /could not read its HEAD/);
  assert.doesNotMatch(json.blockers[0], /is not on fix\/9-release-ticket/, "the worktree IS on this branch — the mode just stopped git reading it");
  assert.doesNotMatch(json.blockers[0], /release it by hand/, "distinct message from the branch-mismatch else");
  assert.equal(json.released, false);
  assert.equal(code, 1);
  assert.deepEqual(r.calls(), [], "and the label is never touched");
  // All three true, where the other three routes leave `worktree: false`: the
  // fault was the mode and nothing else, so the restore above puts the `branch`
  // line back. Nothing on disk was damaged, and nothing was released.
  assert.deepEqual(artefacts(r, c), { dir: true, worktree: true, branch: true });
});

test("a symlink over HEAD that RESOLVES never reaches the unresolved-HEAD arm — the linkage probe refuses first", (t) => {
  // What this case pins is the LINKAGE PROBE, not `unresolved_head`, and the
  // name says so because the obvious reading is wrong: point the link at the
  // real HEAD file and `worktree list --porcelain` reads straight through it —
  // a real sha with the `branch` line intact (measured, git 2.50.1). That
  // `branch` line is what sets `wt`, so the `[ -z "$wt" ] && [ -n "$stray" ]`
  // block that owns the unresolved-HEAD arm is skipped entirely and
  // `unresolved_head` is never called. Measured, not reasoned: mutating it to
  // `END{exit 0}` — unresolved for every input — leaves this case green while
  // reddening four others. The acceptance direction is pinned by the case
  // below, which detaches the worktree so the arm actually runs.
  //
  // What refuses this claim is git's own repository-validity check, which
  // rejects a symlinked HEAD where `worktree list` accepts it: the linkage
  // probe dies (measured) and the run emits no payload at all. This is the
  // only case in the suite that pins that die, so the phrase below is asserted
  // rather than the mere absence of a blocker — against a null payload every
  // `doesNotMatch` on a blocker would pass for the wrong reason.
  const r = repo(t);
  const c = claim(r.w, 9, "release-ticket");
  const head = join(r.w, ".git", "worktrees", "9-release-ticket", "HEAD");
  renameSync(head, `${head}.real`);
  symlinkSync(`${head}.real`, head);

  const listed = git(r.w, "worktree", "list", "--porcelain");
  assert.match(listed, /^branch refs\/heads\/fix\/9-release-ticket$/m,
    "fixture: a resolving symlink must leave the branch line git could not produce for the dangling one");
  assert.doesNotMatch(listed, /^HEAD 0+$/m, "and a real sha, not the null OID the four broken routes share");

  const { code, json, stderr } = release(r, c);
  assert.equal(json, null, "the linkage probe refuses before any payload is emitted");
  // The distinguishing prefix, not the shared tail: the `.git`-file refusal
  // ends in the same words, so a tail-only match could not tell them apart.
  assert.match(stderr, /cannot read the git repository at/);
  assert.doesNotMatch(stderr, /could not read its HEAD/, "HEAD resolved fine — this refusal is about the linkage");
  assert.doesNotMatch(stderr, /does not point at|cannot read the status of/,
    "the linkage die must END the run: neither the `does not point at` mismatch guard nor the `cannot read the status of` probe may be reached");
  assert.equal(code, 2);
  assert.deepEqual(artefacts(r, c), { dir: true, worktree: true, branch: true }, "and nothing is touched");
});

test("a RESOLVING symlink over HEAD is ACCEPTED by the unresolved-HEAD guard, not refused for being a symlink", (t) => {
  // The acceptance direction, and the arm the case above cannot reach. Detaching
  // the worktree drops the `branch` line, so `wt` comes back empty, `stray` is
  // set, and the block that owns `unresolved_head` runs for real — with a HEAD
  // git reads perfectly well, through a symlink.
  //
  // The guard has to key on the FAULT (git could not resolve HEAD) and not on
  // the file type. A guard keyed on "HEAD is a symlink" refuses this worktree
  // and tells the operator its branch is unknown, when git can read it and the
  // honest answer is the branch-mismatch `else` below the arm. Nothing pinned
  // that direction before: the case above asserts it in prose but never
  // executes the function.
  const r = repo(t);
  const c = claim(r.w, 9, "release-ticket");
  git(c.wt, "checkout", "-q", "--detach", "HEAD");
  const head = join(r.w, ".git", "worktrees", "9-release-ticket", "HEAD");
  renameSync(head, `${head}.real`);
  symlinkSync(`${head}.real`, head);

  // A real sha, so `nullhead` never fires — and the `detached` line present,
  // which is exactly the field `unresolved_head` must NOT key on. This fixture
  // is the counterexample to that misread as well as to the file-type one.
  const listed = git(r.w, "worktree", "list", "--porcelain");
  assert.doesNotMatch(listed, /^HEAD 0+$/m, "fixture: git reads through the symlink to a real sha");
  assert.match(listed, /^detached$/m, "fixture: and prints the line a `detached`-keyed guard would trip on");

  const { code, json } = release(r, c);
  assert.equal(json.blockers.length, 1, `nothing is committed or pushed, so only the stray worktree can fire: ${json.blockers}`);
  assert.match(json.blockers[0], /is not on fix\/9-release-ticket/, "git read HEAD fine — the worktree is simply elsewhere");
  assert.doesNotMatch(json.blockers[0], /could not read its HEAD/, "where a guard keyed on the file type rather than the fault would land");
  assert.equal(json.released, false);
  assert.equal(code, 1);
  assert.deepEqual(r.calls(), [], "and the label is never touched");
});

test("a stray worktree whose directory is gone still gets the prune remedy, even with an unresolvable HEAD", (t) => {
  // Arm order is locked, then gone, then unresolved-HEAD, then the
  // branch-mismatch else. This worktree qualifies for both of the middle two
  // — its directory is gone AND its admin HEAD is corrupted — and gone must
  // keep winning: the unresolved-HEAD fault is only interesting while there
  // is still a directory to talk about, and prune is right regardless of
  // what HEAD says.
  const r = repo(t);
  const c = claim(r.w, 9, "release-ticket");
  writeFileSync(join(r.w, ".git", "worktrees", "9-release-ticket", "HEAD"), "garbage\n");
  rmSync(c.wt, { recursive: true, force: true });

  const { code, json } = release(r, c);
  assert.equal(json.blockers.length, 1, `nothing is committed or pushed, so only the stray worktree can fire: ${json.blockers}`);
  assert.match(json.blockers[0], /git worktree prune/, "the directory-gone remedy outranks the HEAD one");
  assert.doesNotMatch(json.blockers[0], /could not read its HEAD/);
  assert.equal(code, 1);
});

test("an unborn-branch stray worktree is not swept into the unresolved-HEAD arm", (t) => {
  // A null object id is not by itself evidence git could not resolve HEAD: an
  // unborn branch (`git worktree add --orphan`) is a legitimate null OID that
  // DOES carry a `branch` line (measured, git 2.50.1). Sweeping it in would
  // refuse a healthy worktree the moment it is created, before it holds a
  // single commit — the false-positive class this arm must not open.
  //
  // Same directory, different branch: an orphan worktree cannot be added onto
  // an existing ref, so the claim's branch survives untouched and this is a
  // plain branch-mismatch case wearing a null OID.
  const r = repo(t);
  const c = claim(r.w, 9, "release-ticket");
  git(r.w, "worktree", "remove", "--force", c.wt);
  git(r.w, "worktree", "add", "-q", "--orphan", "-b", "orphan-9", c.wt);

  const { code, json } = release(r, c);
  assert.equal(json.blockers.length, 1, `nothing is committed or pushed, so only the stray worktree can fire: ${json.blockers}`);
  assert.match(json.blockers[0], /is not on fix\/9-release-ticket/);
  assert.equal(code, 1);
  assert.equal(artefacts(r, c).branch, true, "the claim's own branch survives untouched");
});

test("a SIBLING's unresolvable HEAD is not this claim's unresolvable HEAD", (t) => {
  // `unresolved_head` reads the whole porcelain listing, so the per-entry `cur`
  // reset is the only thing standing between a sibling's broken HEAD and this
  // claim. Every other fixture for this arm registers exactly one worktree,
  // which exercises none of it: making `cur` sticky (`{if(...)cur=1}`, set but
  // never reset), or dropping the `cur&&` guard off `nullhead=1`, leaves every
  // other fixture in this file green and reds only this one (measured, both).
  //
  // The sibling is 99, and the number is load-bearing for the same reason it is
  // in "a lock on a SIBLING worktree is not this claim's lock": `worktree list
  // --porcelain` orders entries LEXICOGRAPHICALLY, so a `10-` sibling sorts
  // BEFORE `9-release-ticket` and its lines have already gone by before
  // anything sets the flag. 99 sorts after, which is the order that exercises
  // the reset.
  //
  // The direction is chosen for the same reason: the claim is genuinely
  // detached (a real sha, no `branch` line) and the SIBLING is the one whose
  // admin HEAD is garbage. Both mutants then answer TRUE for this claim off the
  // sibling's null OID — asserting a HEAD fault about a worktree whose HEAD is
  // fine — where the honest answer is the ordinary branch mismatch the `else`
  // exists for.
  const r = repo(t);
  const c = claim(r.w, 9, "release-ticket");
  claim(r.w, 99, "other-claim");
  git(c.wt, "checkout", "-q", "--detach", "HEAD");
  writeFileSync(join(r.w, ".git", "worktrees", "99-other-claim", "HEAD"), "garbage\n");

  const { code, json } = release(r, c);
  assert.equal(json.blockers.length, 1, `nothing is committed or pushed, so only the stray worktree can fire: ${json.blockers}`);
  assert.match(json.blockers[0], /is not on fix\/9-release-ticket/);
  assert.doesNotMatch(json.blockers[0], /could not read its HEAD/, "the unreadable HEAD is the sibling's — this claim's resolved fine");
  assert.equal(code, 1);
});

test("a MOVED worktree with an unresolvable HEAD blocks instead of releasing silently (#453)", (t) => {
  // The two blindnesses of the same claim, arriving together. An unresolvable
  // admin HEAD drops the `branch` line, so `wt` is empty; `git worktree move`
  // changes the directory, so the `/<issue>-<slug>` suffix key is empty too.
  // Both empty, the `[ -z "$wt" ] && [ -n "$stray" ]` block never runs at all
  // and the script released the claim: branch deleted, label dropped,
  // `released:true` at rc 0, over a directory holding staged work and no longer
  // reachable as a repository. Either fault alone is already covered — a moved
  // worktree still on its branch is found by `wt`, an unmoved broken one by the
  // suffix key — so only the pair reaches this.
  //
  // The registry entry is what survives both, and the three fixture assertions
  // below pin exactly that: the entry keeps its name across the move while the
  // two porcelain keys the script used to rely on both go away. Without them a
  // later change to `claim` or to git's own naming could leave this case
  // passing for a reason that has nothing to do with the arm it is aimed at.
  const r = repo(t);
  const c = claim(r.w, 9, "release-ticket");
  writeFileSync(join(c.wt, "precious.txt"), "work that exists nowhere else\n");
  git(c.wt, "add", "precious.txt");
  const moved = join(r.w, ".worktrees", "9-release-ticket-renamed");
  git(r.w, "worktree", "move", c.wt, moved);
  writeFileSync(join(r.w, ".git", "worktrees", "9-release-ticket", "HEAD"), "garbage\n");

  const listing = git(r.w, "worktree", "list", "--porcelain");
  assert.deepEqual(readdirSync(join(r.w, ".git", "worktrees")), ["9-release-ticket"],
    "fixture: the move does not rename the registry entry — that is the key this arm is now reached by");
  assert.doesNotMatch(listing, /^branch refs\/heads\/fix\/9-release-ticket$/m,
    "fixture: the corrupt HEAD took the branch line away, so `wt` is empty");
  assert.doesNotMatch(listing, /^worktree .*\/9-release-ticket$/m,
    "fixture: the move took the directory suffix away, so the suffix key alone is empty");

  // BOTH modes. This script is dry-run by default and every other case in this
  // family passes `--apply`, so a regression reaching only the default mode
  // would ship green — and the dry run is the half an operator runs first.
  for (const apply of [false, true]) {
    const { code, json, stderr } = release(r, c, { apply });
    assert.ok(json, `apply=${apply}: no payload — the arm refused instead of blocking — ${stderr}`);
    assert.equal(json.released, false, `apply=${apply}: a claim git cannot identify is not released`);
    assert.equal(json.applied, apply, `apply=${apply}: the receipt reports the mode it ran in`);
    assert.equal(json.blockers.length, 1, `apply=${apply}: nothing is committed or pushed, so only the stray worktree can fire: ${json.blockers}`);
    assert.match(json.blockers[0], /could not read its HEAD/, `apply=${apply}`);
    assert.ok(json.blockers[0].includes(realpathSync(moved)),
      `apply=${apply}: the blocker names the worktree where it is NOW, not where it was claimed: ${json.blockers[0]}`);
    // The half of #455 this path already answers, and the reason the entry
    // search below it is not unconditional: the entry key READ the entry, so
    // the message says its name outright. Handing the operator a search for
    // something the script has in front of it would be the step backwards.
    assert.match(json.blockers[0], /registry entry name 9-release-ticket\b/,
      `apply=${apply}: the entry key names the entry it read: ${json.blockers[0]}`);
    assert.doesNotMatch(json.blockers[0], /entry with: grep/,
      `apply=${apply}: and never searches for what it already measured`);
    assert.equal(code, 1, `apply=${apply}: a blocked run is a verdict, not an unanswerable question`);
  }

  assert.equal(readFileSync(join(moved, "precious.txt"), "utf8"), "work that exists nowhere else\n",
    "the staged work this ticket exists for is still on disk");
  assert.equal(artefacts(r, c).branch, true, "the branch that work sits on is still alive");
});

test("a healthy claim in a MOVED worktree still releases (#453)", (t) => {
  // The control the widened key must not break, and the failure mode of the
  // alternative this fix was chosen over: a blanket refusal keyed on the
  // listing rather than on this claim would block here, where there is nothing
  // wrong at all. The worktree moved and is still on the claim's branch, so
  // `wt` finds it and the stray block is gated shut regardless of what the
  // widened key matched.
  const r = repo(t);
  const c = claim(r.w, 9, "release-ticket");
  const moved = join(r.w, ".worktrees", "9-release-ticket-renamed");
  git(r.w, "worktree", "move", c.wt, moved);

  const { code, json } = release(r, c);
  assert.deepEqual(json.blockers, [], "a moved worktree is not a broken one");
  assert.equal(json.released, true);
  assert.equal(code, 0);
  assert.equal(existsSync(moved), false, "the release removed the worktree at its current path");
  assert.equal(artefacts(r, c).branch, false, "and deleted the branch");
});

test("a MOVED sibling with an unresolvable HEAD does not block this claim's release (#453)", (t) => {
  // The other false-refusal direction, and the reason the rejected alternative
  // was rejected: a broken worktree somewhere in the listing must not refuse a
  // claim that has nothing to do with it. The widened key is anchored on this
  // claim's own registry entry, so the sibling's entry is never consulted.
  //
  // The sibling is 99 for the reason the sibling-lock and sibling-HEAD cases
  // give: `worktree list --porcelain` orders lexicographically, so a `10-`
  // sibling would have gone by before this claim's lines and a scan that
  // wrongly answered off the sibling would never be exercised.
  const r = repo(t);
  const c = claim(r.w, 9, "release-ticket");
  const s = claim(r.w, 99, "other-claim");
  git(r.w, "worktree", "move", s.wt, join(r.w, ".worktrees", "99-other-claim-renamed"));
  writeFileSync(join(r.w, ".git", "worktrees", "99-other-claim", "HEAD"), "garbage\n");

  const { code, json } = release(r, c);
  assert.deepEqual(json.blockers, [], "the broken worktree is the sibling's, and this claim is healthy");
  assert.equal(json.released, true);
  assert.equal(code, 0);
  assert.equal(artefacts(r, s).branch, true, "the sibling's branch is untouched by this claim's release");
});

test("a broken worktree elsewhere does not refuse a claim that has NO worktree of its own (#453)", (t) => {
  // The false refusal the rejected alternative actually carried, and the one
  // the sibling case above cannot reach. That alternative blocked whenever `wt`
  // and `stray` were both empty and ANY linked worktree showed the
  // unresolvable-HEAD shape — so it fired precisely here, on a claim already
  // released and pruned, over a worktree belonging to someone else. Measured:
  // building that sketch onto this file's script reds this case and leaves the
  // sibling case above green, because there `wt` is set and its gate never
  // opens.
  //
  // A key anchored on this claim's own registry entry cannot reach the
  // sibling's: the entry is gone with the worktree, so the lookup finds
  // nothing and the orphan probe answers, exactly as it does with no broken
  // worktree in the repo at all.
  const r = repo(t);
  const c = claim(r.w, 9, "release-ticket");
  const s = claim(r.w, 99, "other-claim");
  git(r.w, "worktree", "remove", c.wt);
  git(r.w, "worktree", "prune");
  git(r.w, "worktree", "move", s.wt, join(r.w, ".worktrees", "99-other-claim-renamed"));
  writeFileSync(join(r.w, ".git", "worktrees", "99-other-claim", "HEAD"), "garbage\n");
  assert.deepEqual(readdirSync(join(r.w, ".git", "worktrees")), ["99-other-claim"],
    "fixture: this claim has no registry entry left, and the only broken one is the sibling's");

  const { code, json } = release(r, c);
  assert.deepEqual(json.blockers, [], "nothing of this claim's is broken — the unreadable HEAD is somebody else's");
  assert.equal(json.released, true);
  assert.equal(code, 0);
  assert.equal(artefacts(r, s).branch, true, "the sibling's branch is untouched");
});

test("a claim whose registry entry git renamed is still found by the directory suffix (#453)", (t) => {
  // Why the entry key is a UNION with the suffix key and not a replacement.
  // The entry name is not guaranteed to be `<issue>-<slug>`: git derives it
  // from the directory's basename at `worktree add` and appends a digit when
  // that name is taken, so a worktree registered earlier under the same
  // basename leaves this claim as `9-release-ticket1` — and the entry named
  // `9-release-ticket` then points at the OTHER worktree entirely.
  //
  // The decoy sorts after the claim in the porcelain listing, so the suffix key
  // reaches the claim first. Drop that key and the entry key answers off the
  // decoy, whose HEAD is fine: the blocker becomes the branch-mismatch `else`
  // naming the wrong directory, which is what this case is here to red.
  const r = repo(t);
  const decoy = join(r.w, ".worktrees", "zz-decoy", "9-release-ticket");
  git(r.w, "worktree", "add", "-q", decoy, "-b", "decoy/9", "origin/main");
  const c = claim(r.w, 9, "release-ticket");
  assert.deepEqual(readdirSync(join(r.w, ".git", "worktrees")).sort(), ["9-release-ticket", "9-release-ticket1"],
    "fixture: the decoy took the claim's entry name, so git suffixed the claim's");
  assert.equal(readFileSync(join(r.w, ".git", "worktrees", "9-release-ticket", "gitdir"), "utf8").trim(),
    `${realpathSync(decoy)}/.git`, "fixture: the unsuffixed entry names the decoy, not the claim");
  writeFileSync(join(r.w, ".git", "worktrees", "9-release-ticket1", "HEAD"), "garbage\n");

  const { code, json, stderr } = release(r, c);
  assert.ok(json, `no payload: the arm refused instead of blocking — ${stderr}`);
  assert.equal(json.blockers.length, 1, `nothing is committed or pushed, so only the stray worktree can fire: ${json.blockers}`);
  assert.match(json.blockers[0], /could not read its HEAD/);
  assert.ok(json.blockers[0].includes(realpathSync(c.wt)),
    `the blocker names the claim's own worktree, not the decoy: ${json.blockers[0]}`);
  assert.equal(code, 1);
});

/**
 * A stranger that took this claim's registry entry name and was then MOVED.
 *
 * The one shape where the entry key reaches a worktree the suffix key never
 * would: registering the decoy first gives it the entry `<issue>-<slug>` and
 * suffixes the claim's to `<issue>-<slug>1`, and moving it takes the
 * `/<issue>-<slug>` directory suffix away, so nothing left in the listing
 * connects that path to this claim except a name git handed out first-come.
 * Returns the claim.
 */
function movedEntryThief(r) {
  const decoy = join(r.w, ".worktrees", "9-release-ticket");
  git(r.w, "worktree", "add", "-q", decoy, "-b", "decoy/9", "origin/main");
  git(r.w, "worktree", "move", decoy, join(r.w, ".worktrees", "00-moved-decoy"));
  const c = claim(r.w, 9, "release-ticket");
  assert.deepEqual(readdirSync(join(r.w, ".git", "worktrees")).sort(), ["9-release-ticket", "9-release-ticket1"],
    "fixture: the decoy took the claim's entry name, so git suffixed the claim's");
  assert.equal(readFileSync(join(r.w, ".git", "worktrees", "9-release-ticket", "gitdir"), "utf8").trim(),
    `${realpathSync(join(r.w, ".worktrees", "00-moved-decoy"))}/.git`,
    "fixture: the unsuffixed entry now names the MOVED decoy, whose basename the suffix key cannot match");
  return c;
}

test("a MOVED entry thief does not displace the claim's own broken worktree (#453)", (t) => {
  // The suffix key answers FIRST, and the entry key is a fallback. Shipped as a
  // plain union with porcelain order deciding between them, the moved decoy
  // sorts ahead of the claim and wins: the blocker named `00-moved-decoy` and
  // the branch-mismatch cause, hiding both the claim's own directory and the
  // real fault. Measured, on this fixture.
  const r = repo(t);
  const c = movedEntryThief(r);
  writeFileSync(join(r.w, ".git", "worktrees", "9-release-ticket1", "HEAD"), "garbage\n");

  const { code, json, stderr } = release(r, c);
  assert.ok(json, `no payload: the arm refused instead of blocking — ${stderr}`);
  assert.equal(json.blockers.length, 1, `nothing is committed or pushed, so only the stray worktree can fire: ${json.blockers}`);
  assert.match(json.blockers[0], /could not read its HEAD/, "the claim's own HEAD is the fault, not a branch mismatch");
  assert.ok(json.blockers[0].includes(realpathSync(c.wt)),
    `the blocker names the claim's own worktree: ${json.blockers[0]}`);
  assert.doesNotMatch(json.blockers[0], /00-moved-decoy/, "and never the stranger's");
  assert.equal(code, 1);
});

test("a MOVED entry thief does not refuse a claim with nothing left to release (#453)", (t) => {
  // The false refusal, and the one the suffix-key-first ordering alone does NOT
  // fix: here the suffix key is empty and the entry key is the only one
  // answering, so trusting it means blocking on a stranger sitting on its own
  // healthy branch. Measured as a plain union: rc 1, `released:false`, blocked
  // forever over `00-moved-decoy` — a claim with no worktree, no registration
  // and nothing to hand-release, permanently refused. That is the same
  // false-refusal class the sibling case above pins, reached through the entry
  // key instead of a blanket listing scan, and the sibling case cannot catch it
  // because its sibling's entry carries a different name.
  //
  // What makes the difference is corroboration: the decoy resolves cleanly to
  // `decoy/9`, so git can tell whose it is and the answer is "not this
  // claim's". Only an entry-key match whose HEAD git cannot read still blocks.
  const r = repo(t);
  const c = movedEntryThief(r);
  git(r.w, "worktree", "remove", c.wt);
  git(r.w, "worktree", "prune");
  assert.deepEqual(readdirSync(join(r.w, ".git", "worktrees")), ["9-release-ticket"],
    "fixture: nothing of this claim is left — the only entry is the decoy's, under this claim's name");

  const { code, json } = release(r, c);
  assert.deepEqual(json.blockers, [], "a worktree git resolves to somebody else's branch is not this claim's");
  assert.equal(json.released, true);
  assert.equal(code, 0);
  assert.equal(git(r.w, "for-each-ref", "--format=%(refname:short)", "refs/heads").split("\n").includes("decoy/9"), true,
    "the decoy's branch is untouched");
});

test("the unresolved-HEAD blocker hands over a search for the entry, never a name derived from the directory (#455)", (t) => {
  // The one arm with no remedy to name — measured against a corrupt-HEAD entry,
  // `git worktree repair` and `git worktree prune -v` both exit 0 with the entry
  // still there, and `git worktree remove` with and without `--force` both exit
  // 128 on `'.git' is not a .git file, error code 7`. So "by hand" stands, and
  // WHICH entry is the only thing this arm has left to hand over.
  //
  // It must not derive that from the directory. git takes the entry name from
  // the directory's basename at `worktree add`, appends a digit when the name is
  // already taken, and never rewrites it on `git worktree move` — so a name
  // built from the basename is a path the script never measured, which is the
  // defect class #179 was filed to remove. This fixture makes all three faults
  // bite at once: the moved thief holds `9-release-ticket`, so the basename
  // resolves to the WRONG entry, and two siblings straddle the claim's path in
  // both directions a substring match is wrong in — `-renamed`'s registered
  // path EXTENDS the claim's, and the tail sibling's ENDS WITH it, being
  // registered under a directory that carries the claim's whole path as a tail.
  // `gitdir` holds exactly one line whose whole content is `<path>/.git`, so
  // only whole-line equality lands on the claim's entry alone.
  const r = repo(t);
  const c = movedEntryThief(r);
  git(r.w, "worktree", "add", "-q", `${c.wt}-renamed`, "-b", "sib/9", "origin/main");
  git(r.w, "worktree", "add", "-q", join(r.w, ".worktrees", `tail${realpathSync(c.wt)}`), "-b", "tail/9", "origin/main");
  writeFileSync(join(r.w, ".git", "worktrees", "9-release-ticket1", "HEAD"), "garbage\n");
  assert.deepEqual(
    readdirSync(join(r.w, ".git", "worktrees")).sort(),
    ["9-release-ticket", "9-release-ticket-renamed", "9-release-ticket1", "9-release-ticket2"],
    "fixture: the basename `9-release-ticket` is the THIEF's entry, and this claim's own is `9-release-ticket1`",
  );
  assert.ok(
    readFileSync(join(r.w, ".git", "worktrees", "9-release-ticket2", "gitdir"), "utf8").trim()
      .endsWith(`${realpathSync(c.wt)}/.git`),
    "fixture: the tail sibling's entry ends with the claim's own gitdir line, which a substring search cannot tell apart",
  );

  const { code, json, stderr } = release(r, c);
  assert.equal(code, 1, stderr);
  assert.equal(json.blockers.length, 1, `nothing is committed or pushed, so only the stray worktree can fire: ${json.blockers}`);
  assert.match(json.blockers[0], /could not read its HEAD/);
  assert.ok(json.blockers[0].includes(realpathSync(c.wt)), `the blocker names this claim's own worktree: ${json.blockers[0]}`);

  // RUN what it printed rather than matching its text: an instruction that
  // stops working must red here whatever it says, and one that still works
  // must stay green however it is reworded.
  const search = json.blockers[0].replace(/^[\s\S]*entry with: /, "");
  assert.notEqual(search, json.blockers[0], `the blocker says how to find the entry: ${json.blockers[0]}`);
  assert.deepEqual(
    execFileSync("sh", ["-c", search], { encoding: "utf8" }).trim().split("\n")
      .map((p) => p.split("/").slice(-2).join("/")),
    ["9-release-ticket1/gitdir"],
    `the search lands on this claim's entry and no other: ${search}`,
  );
});

test("the entry search survives a `$` in the worktree path (#455)", (t) => {
  // `<slug>` is caller-supplied — the same reason the `#243` case pins a newline
  // in it — and this blocker is the one message in the script that hands over a
  // SHELL COMMAND. Every other fixture here uses a plain alnum slug, which
  // leaves the one thing a hand-over string can get wrong untested: interpolated
  // into DOUBLE quotes, a `$` in the path expands AGAIN when the operator pastes
  // it, so the search returns empty at rc 1 and reports no entry while the entry
  // is right there. That is a silent wrong answer, not a visible error, and it
  // is this arm's own defect one step further out — which is why it is pinned by
  // RUNNING the emitted command rather than by matching its text.
  //
  // git's refname rules accept `$`, `"`, a backtick and `;` alike (measured, git
  // 2.50.1), so this path is really reachable and not a hypothetical.
  const r = repo(t);
  const c = claim(r.w, 9, "release$ticket");
  writeFileSync(join(r.w, ".git", "worktrees", "9-release$ticket", "HEAD"), "garbage\n");

  const { code, json, stderr } = release(r, c);
  assert.equal(code, 1, stderr);
  assert.equal(json.blockers.length, 1, `nothing is committed or pushed, so only the stray worktree can fire: ${json.blockers}`);
  assert.match(json.blockers[0], /could not read its HEAD/);

  const search = json.blockers[0].replace(/^[\s\S]*entry with: /, "");
  assert.notEqual(search, json.blockers[0], `the blocker says how to find the entry: ${json.blockers[0]}`);
  assert.deepEqual(
    execFileSync("sh", ["-c", search], { encoding: "utf8" }).trim().split("\n")
      .map((p) => p.split("/").slice(-2).join("/")),
    ["9-release$ticket/gitdir"],
    `the search lands on this claim's entry and no other: ${search}`,
  );
});

test("the entry search survives a literal `'` in the worktree path (#1100)", (t) => {
  // The residual the `$` case above leaves standing, and the reason quoting the
  // paths is not the whole answer: an embedded `'` CLOSES the quote the hint
  // opened, so the operator is handed a command their shell refuses to parse at
  // all (`unexpected EOF while looking for matching ''`, rc 2, measured) — loud
  // where the `$` defect was silent, but still an instruction that cannot run,
  // and naming the entry is all this arm has left to hand over.
  //
  // git accepts `'` in a refname and in a worktree directory name (measured,
  // git 2.50.1), so this path is reachable for the same reason the `$` one is.
  // BOTH interpolations carry one here: the claim's own directory, through
  // <slug>, and the registry root, through the checkout it hangs off — which no
  // argument to this script controls, so an escape applied to one path only
  // still hands over a broken command.
  //
  // Pinned by RUNNING the command, which is the only thing that separates the
  // POSIX escape from a plausible-looking one: the quoted run ENDS, a
  // backslash-escaped quote stands on its own outside it, and a fresh quoted
  // run begins — so the shell reading it sees one literal quote character and
  // no unterminated quote.
  const r = repo(t, "w'q");
  const c = claim(r.w, 9, "release'ticket");
  writeFileSync(join(r.w, ".git", "worktrees", "9-release'ticket", "HEAD"), "garbage\n");

  const { code, json, stderr } = release(r, c);
  assert.equal(code, 1, stderr);
  assert.equal(json.blockers.length, 1, `nothing is committed or pushed, so only the stray worktree can fire: ${json.blockers}`);
  assert.match(json.blockers[0], /could not read its HEAD/);

  const search = json.blockers[0].replace(/^[\s\S]*entry with: /, "");
  assert.notEqual(search, json.blockers[0], `the blocker says how to find the entry: ${json.blockers[0]}`);
  assert.deepEqual(
    execFileSync("sh", ["-c", search], { encoding: "utf8" }).trim().split("\n")
      .map((p) => p.split("/").slice(-2).join("/")),
    ["9-release'ticket/gitdir"],
    `the search lands on this claim's entry and no other: ${search}`,
  );
});

test("the entry search treats a regex metacharacter in the path as a character (#455)", (t) => {
  // What `-F` is for, and nothing else in this file discriminates it: every
  // other fixture's path is alnum, hyphen and slash only, so grep's literal and
  // regex readings never diverge and the flag could be dropped with the whole
  // suite staying green (measured, both before and after the `-x` anchoring).
  // `-x` does not cover this — it kills the sibling that EXTENDS this path, not
  // the sibling a wildcard reaches.
  //
  // The dot is the metacharacter and `9-axb` is the sibling it reaches: under
  // regex semantics `9-a.b/.git` whole-line-matches `9-axb/.git`, and the
  // operator is handed two entries with nothing to choose between them.
  const r = repo(t);
  const c = claim(r.w, 9, "a.b");
  git(r.w, "worktree", "add", "-q", join(r.w, ".worktrees", "9-axb"), "-b", "sib/9", "origin/main");
  writeFileSync(join(r.w, ".git", "worktrees", "9-a.b", "HEAD"), "garbage\n");

  const { code, json, stderr } = release(r, c);
  assert.equal(code, 1, stderr);
  assert.equal(json.blockers.length, 1, `nothing is committed or pushed, so only the stray worktree can fire: ${json.blockers}`);
  assert.match(json.blockers[0], /could not read its HEAD/);

  const search = json.blockers[0].replace(/^[\s\S]*entry with: /, "");
  assert.notEqual(search, json.blockers[0], `the blocker says how to find the entry: ${json.blockers[0]}`);
  assert.deepEqual(
    execFileSync("sh", ["-c", search], { encoding: "utf8" }).trim().split("\n")
      .map((p) => p.split("/").slice(-2).join("/")),
    ["9-a.b/gitdir"],
    `the search lands on this claim's entry and no other: ${search}`,
  );
});

test("a LOCKED stray with a corrupt HEAD still names the unlock", (t) => {
  // Arm precedence between the top two, which nothing else reaches. The two
  // other locked-stray fixtures leave HEAD readable and `rmSync` the
  // directory, so `unresolved_head` is false there and the ordering is never
  // exercised; hoisting the HEAD arm above `locked` reds only the GONE test,
  // because that mutation jumps `gone` as well. Measured: gating the lock arm
  // on `! unresolved_head` survives the whole suite without this fixture.
  //
  // The lock has to win. `git worktree prune` SKIPS a locked entry at rc 0 and
  // `remove` rejects one, so every remedy stays unreachable until the operator
  // unlocks — telling them to go repair a HEAD file first is the two-round-trip
  // version of the refusal this script exists to clear.
  const r = repo(t);
  const c = claim(r.w, 9, "release-ticket");
  writeFileSync(join(r.w, ".git", "worktrees", "9-release-ticket", "HEAD"), "garbage\n");
  git(r.w, "worktree", "lock", c.wt, "--reason", "held by a review");

  const { code, json } = release(r, c);
  assert.equal(json.blockers.length, 1, `nothing is committed or pushed, so only the stray worktree can fire: ${json.blockers}`);
  assert.match(json.blockers[0], /git worktree unlock/);
  assert.doesNotMatch(json.blockers[0], /could not read its HEAD/, "the lock is what blocks both remedies, whatever HEAD says");
  assert.equal(code, 1);
});

test("a stray worktree taken out by rm -rf .worktrees still names the prune", (t) => {
  // The stray half of the guard reaching the WALK, not just the one-level lookup.
  // `rm -rf .worktrees` is how this usually happens and it takes the parent along
  // with the child — the case the predicate's own comment names as its motive —
  // yet the two cases above only ever remove the child. Without this, a
  // stray-only precondition like `[ -d "${stray%/*}" ] &&` on the guard leaves the
  // whole file green while handing back "release it by hand" for a directory that
  // is not there: the permanent refusal, reinstated, with nothing to catch it.
  // The dirty-check caller has this covered at "the whole .worktrees directory
  // deleted by hand still releases"; the stray caller did not.
  const r = repo(t);
  const c = claim(r.w, 9, "release-ticket");
  git(c.wt, "checkout", "-q", "--detach", "HEAD");
  rmSync(join(r.w, ".worktrees"), { recursive: true, force: true });

  const { code, json } = release(r, c);
  assert.equal(code, 1);
  assert.equal(json.blockers.length, 1, `nothing is committed or pushed, so only the stray worktree can fire: ${json.blockers}`);
  assert.match(json.blockers[0], /git worktree prune/, "the parent going too does not make the child unanswerable");
});

test("a repo path containing a space does not truncate the worktree it reads", (t) => {
  // `worktree list --porcelain` prints the path raw, so taking awk's $2 stops at
  // the first space — and every worktree under a directory like "My Repos", which
  // is ordinary on macOS, then reads as a different path. The dirty check either
  // dies on it or, if the truncation happens to name a clean directory, passes.
  const r = repo(t, "my repos");
  const c = claim(r.w, 9, "release-ticket");
  writeFileSync(join(c.wt, "scratch.txt"), "work that exists nowhere else\n");

  const { code, json } = release(r, c);
  // endsWith, not equal: macOS resolves the tmpdir through /private, so the
  // prefix legitimately differs. The part after the space is the whole point.
  assert.ok(
    json.worktree.endsWith("/my repos/.worktrees/9-release-ticket"),
    `the whole path, not the part before the space: ${json.worktree}`,
  );
  assert.equal(json.blockers.length, 1, `only the dirty check can fire: ${json.blockers}`);
  assert.match(json.blockers[0], /1 uncommitted change\(s\)/);
  assert.equal(code, 1);
  assert.deepEqual(artefacts(r, c), { dir: true, worktree: true, branch: true }, "nothing may be deleted");
});

test("a clean claim under a path with a space still releases", (t) => {
  // The other half: the space must not turn every release into a refusal either.
  const r = repo(t, "my repos");
  const c = claim(r.w, 9, "release-ticket");

  const { code, json } = release(r, c);
  assert.deepEqual([json.released, json.blockers, code], [true, [], 0]);
  assert.deepEqual(artefacts(r, c), { dir: false, worktree: false, branch: false });
});

test("an unreachable remote is an unknown answer, never a 'not pushed'", (t) => {
  // Swallowing this failure reads as "no remote branch" and releases a claim
  // whose work is already on the server.
  const r = repo(t);
  const c = claim(r.w, 9, "release-ticket");
  git(r.w, "remote", "set-url", "origin", join(r.w, "..", "definitely-not-a-repo"));

  const { code, json, stderr } = release(r, c);
  assert.equal(json, null);
  assert.equal(code, 2, "unanswerable is exit 2, not the exit 1 that means blocked");
  assert.match(stderr, /whether .* was pushed is unknown/);
  assert.deepEqual(artefacts(r, c), { dir: true, worktree: true, branch: true }, "nothing may be deleted");
});

test("a gh failure aborts before anything is deleted", (t) => {
  // The label is read first on purpose: a release that removes the worktree and
  // branch but leaves in-progress hides the ticket from candidates.mjs entirely.
  const r = repo(t);
  const c = claim(r.w, 9, "release-ticket");

  const { code, stderr } = release(r, c, { env: { GH_RC: "1" } });
  assert.equal(code, 2);
  assert.match(stderr, /in-progress label cannot be released/);
  assert.deepEqual(artefacts(r, c), { dir: true, worktree: true, branch: true }, "nothing may be deleted");
});

test("a grep scan failure over the label listing is unknown, never a clean 'label absent' (#1543)", (t) => {
  // Same defect class PR #1519 fixed in reap.sh's grep_probe: `grep -q` has
  // THREE outcomes and the bare `if … grep -qx …; then has_label=true; else
  // has_label=false; fi` this script used to run had room for only two — rc 0
  // matched, rc 1 none did, rc 2+ the scan itself broke — so grep's OWN
  // failure used to fold into `has_label=false`, letting the release below
  // proceed exactly as it does for a ticket that genuinely never carried the
  // label — the test above's own failure mode, one tool further down the
  // pipeline. The shim below matches only the `in-progress` scan, never the
  // unrelated `grep -c .` the dirty check runs earlier, so that precondition
  // still passes on real grep and this run reaches the label read at all.
  const r = repo(t);
  const c = claim(r.w, 9, "release-ticket");
  const bin = grepShim(
    t,
    `case " $* " in
  *" in-progress "*) echo "grep: illegal byte sequence" >&2; exit 2 ;;
esac
exec ${REAL_GREP} "$@"`,
  );

  const { code, stderr } = release(r, c, { env: { PATH: `${bin}:${r.env().PATH}` } });

  assert.equal(code, 2, "unanswerable is exit 2, not this script's clean-release exit 0");
  assert.match(stderr, /could not scan #9's labels for in-progress/,
    "grep's own scan failure must be named as the cause");
  assert.doesNotMatch(stderr, /in-progress label cannot be released/,
    "that is the gh-read failure's wording above — a different cause must not share it");
  assert.deepEqual(artefacts(r, c), { dir: true, worktree: true, branch: true }, "nothing may be deleted");
});

test("the agent-test runner claim-ticket.sh writes is not dirt", (t) => {
  // Every fleet worktree carries it, and it is gitignored. Treating an ignored
  // file as dirt would block every release the drain step exists to make.
  const r = repo(t);
  const c = claim(r.w, 9, "release-ticket");
  appendFileSync(join(r.w, ".git", "info", "exclude"), "agent-test\n");
  writeFileSync(join(c.wt, "agent-test"), "#!/bin/sh\nexec npm test -- \"$@\"\n", { mode: 0o755 });

  const { code, json } = release(r, c);
  assert.deepEqual(json.blockers, []);
  assert.equal(code, 0);
  assert.deepEqual(artefacts(r, c), { dir: false, worktree: false, branch: false });
});

test("a locked worktree blocks the same way in a dry run and under --apply", (t) => {
  // #86: the dirty check only looked at whether $wt is a directory, and lock
  // state is orthogonal to that — a locked, clean, present worktree cleared
  // every guard, the dry run predicted "released":true, and --apply reached
  // `git worktree remove`, which refuses a locked entry outright regardless of
  // how clean it is.
  const r = repo(t);
  const c = claim(r.w, 9, "release-ticket");
  git(r.w, "worktree", "lock", c.wt, "--reason", "held by a review");

  const dry = release(r, c, { apply: false });
  assert.equal(dry.json.released, false, "the dry run must not promise what --apply will refuse");
  assert.match(dry.json.blockers.join(" "), /is locked/);

  const apply = release(r, c);
  assert.equal(apply.code, 1, "blocked before any mutation, not the exit 2 a mid-flight refusal produces");
  assert.match(apply.json.blockers.join(" "), /is locked/);
  assert.deepEqual(artefacts(r, c), { dir: true, worktree: true, branch: true }, "nothing may be touched");
  assert.deepEqual(r.calls(), [], "and the tracker is never asked");
});

test("a locked worktree whose directory was removed by hand still blocks, not a mid-flight refusal", (t) => {
  // The measured #86 repro: lock, then `rm -rf` the directory. The registration
  // outlives the directory (same as the stray case above), so -d reads false and
  // the old dirty check never opened at all — nothing blocked, the dry run said
  // "released":true, and --apply's `git worktree remove` refused the locked
  // entry (rc 128) with the directory already gone, exit 2 PARTIALLY RELEASED.
  const r = repo(t);
  const c = claim(r.w, 9, "release-ticket");
  git(r.w, "worktree", "lock", c.wt, "--reason", "held by a review");
  rmSync(c.wt, { recursive: true, force: true });

  const dry = release(r, c, { apply: false });
  assert.equal(dry.json.released, false, "must not predict a release git worktree remove will refuse");
  assert.match(dry.json.blockers.join(" "), /is locked/);

  const apply = release(r, c);
  assert.equal(apply.code, 1, "blocked before any mutation, not the exit 2 #86 measured");
  assert.match(apply.json.blockers.join(" "), /is locked/);
  assert.deepEqual(r.calls(), [], "and the tracker is never asked");
});

test("a regular file at the worktree path blocks instead of promising a release", (t) => {
  // The other #86 case: `git worktree remove` validates $wt/.git before
  // touching anything else, and a plain file at $wt has none — refused at rc
  // 128 ("does not exist"), measured. The old dirty check only opened when -d
  // held, so a non-directory sitting at $wt cleared every guard silently and
  // only --apply found out.
  const r = repo(t);
  const c = claim(r.w, 9, "release-ticket");
  rmSync(c.wt, { recursive: true, force: true });
  writeFileSync(c.wt, "not a worktree\n");

  const dry = release(r, c, { apply: false });
  assert.equal(dry.json.released, false);
  assert.match(dry.json.blockers.join(" "), /exists but is not a directory/);

  const apply = release(r, c);
  assert.equal(apply.code, 1, "blocked before any mutation");
  assert.match(apply.json.blockers.join(" "), /exists but is not a directory/);
  assert.deepEqual(r.calls(), [], "and the tracker is never asked");
  assert.equal(readFileSync(c.wt, "utf8"), "not a worktree\n", "the stand-in file is untouched");
});

test("a symlink standing in for the worktree directory blocks instead of promising a release", (t) => {
  // The shape the -e/-d pair cannot see on its own: every `test` primary except
  // -L FOLLOWS the link, so a symlink pointing at the real worktree directory
  // reads as present-and-a-directory, clears every blocker, and the dry run
  // promises a release. --apply then reaches `git worktree remove`, which
  // unregisters the entry and only THEN fails ("Not a directory") — so the
  // receipt says the worktree was not removed for a run that had already
  // landed something. A false receipt is worse than the refusal it reports.
  const r = repo(t);
  const c = claim(r.w, 9, "release-ticket");
  const real = `${c.wt}-real`;
  renameSync(c.wt, real);
  symlinkSync(real, c.wt);

  const dry = release(r, c, { apply: false });
  assert.equal(dry.json.released, false, "the dry run must not promise what --apply will refuse");
  assert.match(dry.json.blockers.join(" "), /exists but is not a directory/);

  const apply = release(r, c);
  assert.equal(apply.code, 1, "blocked before any mutation, not the exit 2 a mid-flight refusal produces");
  assert.match(apply.json.blockers.join(" "), /exists but is not a directory/);
  assert.equal(lstatSync(c.wt).isSymbolicLink(), true, "the symlink is untouched");
  assert.equal(existsSync(join(real, ".git")), true, "and so is the real worktree behind it");
  assert.deepEqual(artefacts(r, c), { dir: true, worktree: true, branch: true }, "nothing may be touched");
  assert.deepEqual(r.calls(), [], "and the tracker is never asked");
});

// #2073. The `-L` guard above `block`s rather than `die`s, so a symlinked
// $wt (the shape the previous test drives) still reaches the linkage compare
// below — it does not stop at "not a directory". When the symlink's real
// target happens to end in a newline, `--show-toplevel` resolves through it to
// that same real, newline-suffixed directory, and the compare must see ONE
// directory: the link itself, followed. Any compare that does not follow it —
// the listed path's own bytes, or `toplevel` with its trailing newline
// stripped — turns the correct, already-blocked "not a directory" verdict
// into a second, fabricated "does not point at itself" blocker over one
// directory.
test("a symlink standing in for the worktree directory, whose real target ends in a newline, blocks at exit 1 alone (#2073)", (t) => {
  const r = repo(t);
  const c = claim(r.w, 9, "release-ticket");
  const real = `${c.wt}-real\n`;
  renameSync(c.wt, real);
  symlinkSync(real, c.wt);

  const dry = release(r, c, { apply: false });
  assert.equal(dry.json.released, false, "the dry run must not promise what --apply will refuse");
  assert.equal(dry.json.blockers.length, 1, "not a directory alone, no fabricated linkage mismatch");
  assert.match(dry.json.blockers[0], /exists but is not a directory/);

  const apply = release(r, c);
  assert.equal(apply.code, 1, "blocked before any mutation, not the exit 2 a fabricated linkage mismatch would produce");
  assert.equal(apply.json.blockers.length, 1);
  assert.match(apply.json.blockers[0], /exists but is not a directory/);
  assert.equal(lstatSync(c.wt).isSymbolicLink(), true, "the symlink is untouched");
  assert.equal(existsSync(join(real, ".git")), true, "and so is the real worktree behind it");
  assert.deepEqual(artefacts(r, c), { dir: true, worktree: true, branch: true }, "nothing may be touched");
  assert.deepEqual(r.calls(), [], "and the tracker is never asked");
});

// #2074's shape, reached through release-ticket.sh: the claim's worktree
// directory swapped for a symlink to ANOTHER claim's healthy worktree. `-ef`
// follows the link on both sides, so the linkage compare used to agree, and
// the dirty check then read the other claim's tree. worktree.sh's
// `wt_linkage` asks the back-pointer of a symlinked worktree, so this refuses
// as unknown, naming the worktree the link reaches — before any mutation.
test("a symlink to ANOTHER claim's worktree, standing in for this one, is refused by the linkage check (#2074)", (t) => {
  const r = repo(t);
  const c = claim(r.w, 9, "release-ticket");
  const other = claim(r.w, 10, "other-member");
  rmSync(c.wt, { recursive: true, force: true });
  symlinkSync(other.wt, c.wt);

  const { code, json, stderr } = release(r, c);
  assert.equal(code, 2, `unknown, not released and not merely blocked: ${stderr}`);
  assert.equal(json.released, false);
  assert.match(json.blockers[0], /exists but is not a directory/, "the -L blocker above still fires first");
  assert.match(json.blockers.at(-1), /is a symbolic link to another worktree's directory — its \.git linkage reaches the admin dir registered for .*10-other-member/);
  assert.deepEqual(artefacts(r, c), { dir: true, worktree: true, branch: true }, "nothing was touched");
  assert.equal(existsSync(join(other.wt, ".git")), true, "the other claim's worktree is untouched");
  assert.deepEqual(r.calls(), [], "and the tracker is never asked");
});

test("a dangling symlink at the worktree path blocks, not a mid-flight refusal", (t) => {
  // The other symlink shape, and the one the guard's own comment cites: -e is
  // false through a dangling link, so `gone` reports it established-absent and
  // the unknown-existence die above deliberately stands down. Nothing else
  // looked, the dry run said "released":true, and --apply got git's rc-128
  // `validation failed, cannot remove working tree: '.../.git' does not exist`.
  const r = repo(t);
  const c = claim(r.w, 9, "release-ticket");
  rmSync(c.wt, { recursive: true, force: true });
  symlinkSync(`${c.wt}-nowhere`, c.wt);

  const dry = release(r, c, { apply: false });
  assert.equal(dry.json.released, false, "must not predict a release git worktree remove will refuse");
  assert.match(dry.json.blockers.join(" "), /exists but is not a directory/);

  const apply = release(r, c);
  assert.equal(apply.code, 1, "blocked before any mutation");
  assert.match(apply.json.blockers.join(" "), /exists but is not a directory/);
  assert.equal(lstatSync(c.wt).isSymbolicLink(), true, "the symlink is untouched");
  assert.deepEqual(r.calls(), [], "and the tracker is never asked");
});

test("a real worktree directory is not mistaken for a stand-in", (t) => {
  // The other half of the guard above: what `git worktree add` actually creates
  // must walk through it. -L tests the final component only, and that component
  // is always a real directory, so no fleet worktree trips the new blocker.
  const r = repo(t);
  const c = claim(r.w, 9, "release-ticket");

  const dry = release(r, c, { apply: false });
  assert.deepEqual(dry.json.blockers, [], "an ordinary claim must clear the stand-in guard");
  assert.equal(dry.json.released, true);
});

test("a backslash in the worktree path does not make the lock probe answer `no`", (t) => {
  // POSIX has awk process escape sequences in a `-v` assignment, so the path
  // reached the lock probe mangled — this fixture's `back\slash` arriving as
  // `backslash` — and could never equal what the porcelain printed. The guard
  // then answered "not locked" for a locked worktree, which is the permissive
  // answer, and #86's split reopened underneath the fix for it: dry run
  // `"released":true` with no blockers, `--apply` exit 2 HALTED on git's
  // `cannot remove a locked working tree`.
  const r = repo(t, "back\\slash");
  const c = claim(r.w, 9, "release-ticket");
  git(r.w, "worktree", "lock", c.wt, "--reason", "held by a review");

  const dry = release(r, c, { apply: false });
  assert.equal(dry.json.released, false, "the dry run must not promise what --apply will refuse");
  assert.match(dry.json.blockers.join(" "), /is locked/);

  const apply = release(r, c);
  assert.equal(apply.code, 1, "blocked before any mutation, not the exit 2 a mid-flight refusal produces");
  assert.match(apply.json.blockers.join(" "), /is locked/);
  assert.deepEqual(artefacts(r, c), { dir: true, worktree: true, branch: true }, "nothing may be touched");
  assert.deepEqual(r.calls(), [], "and the tracker is never asked");
});

test("the dry run's plan names a backslashed worktree path verbatim", (t) => {
  // The plan is the operator's only chance to see what `--apply` would delete,
  // and it ran through `echo`, which expands escapes in its operand: a `\c` in
  // the path truncated the line at `back` and swallowed its newline, so the
  // plan named a directory that does not exist and its next line of output
  // collided onto the remains (#484).
  //
  // `back\clue`, not the `back\slash` the lock fixture above uses: `\s` is an
  // unknown escape and passes through `echo` untouched, which is what makes a
  // `\slash` fixture read as coverage while catching nothing. Only `\c`
  // truncates.
  //
  // Asserted on the tail rather than on `c.wt`: this file's `repo()` does not
  // realpath its mkdtemp root, while git reports the RESOLVED path, so on
  // macOS the two differ by a `/private` prefix. The leaf and the newline are
  // what the defect destroys anyway.
  const r = repo(t, "back\\clue");
  const c = claim(r.w, 9, "release-ticket");

  const dry = release(r, c, { apply: false });
  assert.equal(dry.code, 0, `an ordinary claim must plan cleanly: ${dry.stderr}`);
  assert.match(
    dry.stderr,
    /\n {4}would: git worktree remove \S*back\\clue\/\.worktrees\/9-release-ticket\n/,
    `the planned path must arrive verbatim and newline-terminated; got ${JSON.stringify(dry.stderr)}`,
  );
});

test("a lock on a SIBLING worktree is not this claim's lock", (t) => {
  // The lock probe reads the whole porcelain listing, so the per-entry `cur`
  // reset is the only thing standing between a sibling's `locked` line and this
  // claim. Every other lock fixture here registers exactly one worktree, which
  // exercises none of it: flipping the awk from "is THIS worktree locked" to
  // "is ANY worktree locked" passes all of them and fails only this one.
  //
  // The sibling is 99, and the number is load-bearing. `worktree list
  // --porcelain` orders entries LEXICOGRAPHICALLY, so a `10-other-claim` sorts
  // BEFORE `9-release-ticket` — and against that order the mutation that
  // matters most, a `cur` made sticky (`{if(...)cur=1}`, set but never reset),
  // passes: the sibling's `locked` line has already gone by before anything
  // sets the flag. Measured, 57/57 green on the sticky mutant with a `10-`
  // sibling. 99 sorts after, which is the order that exercises the reset.
  const r = repo(t);
  const c = claim(r.w, 9, "release-ticket");
  const other = claim(r.w, 99, "other-claim");
  git(r.w, "worktree", "lock", other.wt, "--reason", "held by a review");

  const dry = release(r, c, { apply: false });
  assert.deepEqual(dry.json.blockers, [], "someone else's lock may not block this claim");
  assert.equal(dry.json.released, true);

  const { code, json } = release(r, c);
  assert.equal(code, 0);
  assert.deepEqual(json.blockers, []);
  assert.deepEqual(artefacts(r, c), { dir: false, worktree: false, branch: false });
  assert.deepEqual(
    artefacts(r, other),
    { dir: true, worktree: true, branch: true },
    "and the locked sibling is left exactly as it was",
  );
});

test("a dry run reports the release without performing it", (t) => {
  const r = repo(t);
  const c = claim(r.w, 9, "release-ticket");

  const { code, json, stderr } = release(r, c, { apply: false });
  assert.deepEqual([json.released, json.applied, code], [true, false, 0]);
  assert.match(stderr, /DRY RUN/);
  assert.deepEqual(artefacts(r, c), { dir: true, worktree: true, branch: true });
  assert.ok(!r.calls().some((l) => l.startsWith("issue edit")), `dry run must not write: ${r.calls()}`);
});

test("a mistyped slug refuses instead of dropping the label off a live claim", (t) => {
  const r = repo(t);
  claim(r.w, 9, "release-ticket");

  const res = spawnSync("sh", [SCRIPT, "9", "relase-tikcet", "fix", "--apply"], {
    cwd: r.w, env: r.env(), encoding: "utf8",
  });
  assert.equal(res.status, 2);
  assert.match(res.stderr, /check the <slug> and <type> arguments/);
  assert.deepEqual(r.calls(), [], "not even a read, let alone the label edit");
});

test("an already-dropped label still releases the worktree and branch", (t) => {
  const r = repo(t);
  const c = claim(r.w, 9, "release-ticket");

  const { code, json } = release(r, c, { env: { GH_LABELS: "" } });
  assert.deepEqual([json.label, json.released, code], [false, true, 0]);
  assert.ok(!r.calls().some((l) => l.startsWith("issue edit")), "nothing to remove, so no write");
  assert.deepEqual(artefacts(r, c), { dir: false, worktree: false, branch: false });
});

test("the script carries no escape hatch", () => {
  // `git worktree remove --force` discards uncommitted work — the call that
  // makes commit-commands:clean_gone unusable here, and the one a future edit
  // would reach for the first time a precondition refuses. Still banned flat.
  //
  // `git branch -D` used to be the one authorized destructive call here, kept
  // narrow by the guards that made its premise false (`ahead` and `git
  // cherry`, both against `$base`, both blocking before any delete). #1325
  // replaced it outright with `git update-ref -d refs/heads/$branch $tip`: a
  // compare-and-swap on the SHA the delete-time recount itself reads, which
  // closes the window a plain recount-then-`-D` left open — a commit landing
  // between the recount and the call was still force-deleted at exit 0,
  // because `-D` deletes whatever the ref currently holds and carries no
  // memory of what it counted. `update-ref -d`'s oldvalue argument refuses
  // instead when the ref has moved off what was counted.
  //
  // `git branch`'s own delete flag is now banned FLAT, the same way
  // `--force` is: there is no guarded, narrow form of it left to authorize,
  // because the CAS replaced the call entirely rather than joining it.
  const src = readFileSync(fileURLToPath(new URL("../plugin/scripts/release-ticket.sh", import.meta.url)), "utf8")
    .split("\n")
    .filter((l) => !l.trimStart().startsWith("#"))
    .join("\n");
  assert.doesNotMatch(src, /--force/);
  // Match on a NORMALIZED line, not the source text — the same four evasions
  // #1333 measured against the old `-D` collector apply here unchanged:
  // quoted flags (`git branch "-D" "$x"`), spacing (`git  branch   -D`), and a
  // combined short-flag cluster (`-fd`, `-df`, `-Df`) that matches neither an
  // exact `-D\b` nor `--force`. Strip what the shell strips — quote
  // characters and runs of whitespace — and match a short-flag CLUSTER
  // carrying `d`, `D`, or `f` in any position, not one exact flag string.
  const norm = (l) => l.replace(/['"]/g, "").replace(/\s+/g, " ");
  const BRANCH_DELETE_RE = /\bgit branch (?:-[A-Za-z]*[dDf][A-Za-z]*|--delete)\b/;
  assert.ok(
    !src.split("\n").some((l) => BRANCH_DELETE_RE.test(norm(l))),
    "git branch's own delete flag must not appear anywhere: the CAS below replaced it, it did not join it",
  );
  assert.doesNotMatch(src.replace(/['"]/g, "").replace(/[^\S\n]+/g, " "), /\bgit branch -d\b/, "and no -d, which refuses on a stale local main");

  // The sole authorized destructive call, collected the same way the old `-D`
  // pin collected it: counted on the bare command in whatever syntax
  // surrounds it, a call separated from a mention by the mention's
  // `echo`/`printf`/`halt`/`die`/`block` prefix cut at the last separator
  // (`;`, `&&`, `||`, `|`), so the dry-run plan's own mention of the command
  // is excused but a real second delete reached through any of those is not.
  // `-d`/`--delete` is `update-ref`'s own exact flag with none of `-D`'s
  // cluster ambiguity, so the collector need not enumerate spellings here —
  // but the audited-form assertion below still reads the raw line, because a
  // bare `git update-ref -d refs/heads/$branch` with no oldvalue argument
  // deletes just as unconditionally as `-D` did, and the collector alone
  // cannot tell that call from the CAS.
  // `git update-ref --stdin` is a different way to delete a ref entirely —
  // fed `delete refs/heads/$branch\n` on stdin, it spells neither `-d` nor
  // `--delete` and so is invisible to the collector below, the same way
  // `-D`'s own cluster spellings needed enumerating for it. Banned flat
  // instead, the same way `--force` is above: there is no batch-mode form of
  // this call authorized anywhere in the script.
  assert.doesNotMatch(src, /git update-ref[^\n]*--stdin/, "no batch-mode update-ref: it can delete a ref the collector below cannot see");
  const CAS_RE = /\bgit update-ref (?:-d|--delete)\b/;
  const casDeletes = src
    .split("\n")
    .map((l) => ({ raw: l, n: norm(l) }))
    .filter(({ n }) => CAS_RE.test(n))
    .filter(({ n }) => !/^\s*(echo|printf|halt|die|block)\b/.test(n.slice(0, n.match(CAS_RE).index).split(/&&|[;|]/).pop()));
  assert.equal(casDeletes.length, 1, "exactly one authorized CAS delete");
  assert.match(
    casDeletes[0].raw,
    /\$\(git update-ref -d "refs\/heads\/\$branch" "\$tip" 2>&1\)/,
    "and it carries the oldvalue that makes it a compare-and-swap rather than an unconditional delete",
  );

  // The recount standing in for `-d`'s own delete-time refusal, now measured
  // against $tip — a SHA frozen before the recount runs — rather than the
  // mutable ref: the CAS above only closes the window if nothing after the
  // recount can move what it counted, and counting against the live ref name
  // here would leave that reopened even with the CAS in place below.
  //
  // The comparison, not just the assignment. A pin that only asserts the
  // recount EXISTS is satisfied by a recount nothing reads — `n` computed and
  // then never tested is the same vacuous guard with a line of evidence in
  // front of it — so the `-eq 0` refusal that follows it is matched in the
  // same expression.
  assert.match(
    src,
    /tip=\$\(git rev-parse --verify "refs\/heads\/\$branch"\)[\s\S]{0,200}?n=\$\(git rev-list --count "\$base_rev\.\.\$tip"\)[\s\S]{0,200}?\[ "\$n" -eq 0 \] \|\|\s*\n\s*halt/,
    "and the delete-time recount stands, measured against the frozen tip, with the zero comparison that enforces it",
  );
  assert.match(src, /ahead=\$\(git rev-list --count "\$base_rev\.\.refs\/heads\/\$branch"\)/, "the ahead guard authorizes it");
  assert.match(src, /cherry=\$\(git cherry "\$base_rev" "refs\/heads\/\$branch"\)/, "and so does the cherry guard");
  // Every guard MEASURES against the qualified ref, never the `origin/main`
  // shorthand: git resolves a shorthand through its own disambiguation order,
  // where a local tag named `origin/main` outranks refs/remotes/origin/main
  // and makes all three vacuous at once. The accept-list cannot catch that —
  // the hijack is spelled as the legitimate default — so the qualification is
  // the guard, and a revert to `"$base.."` here is the edit this pins.
  assert.doesNotMatch(src, /git rev-list --count "\$base\./, "no guard measures against the ambiguous shorthand");
  assert.doesNotMatch(src, /git cherry "\$base"/, "and neither does cherry");
});

test("usage errors exit 2", (t) => {
  const r = repo(t);
  // Assert the message, not just the code: a non-numeric issue falls through to
  // the mistyped-slug guard, which also exits 2, so deleting the numeric check
  // left this case green.
  const bad = (...a) => spawnSync("sh", [SCRIPT, ...a], { cwd: r.w, env: r.env(), encoding: "utf8" });
  assert.equal(bad("9").status, 2, "too few arguments");
  const nine = bad("nine", "slug", "fix");
  assert.equal(nine.status, 2);
  assert.match(nine.stderr, /issue must be a number/);
  // #121: all-digits is not a JSON number. A zero-padded `007` used to clear
  // the numeric check and reach all three payload printfs, each emitting
  // `{"issue":007,…}` — unparseable, at whatever exit the release earned. Two
  // widths, because one does not pin the guard: `0?*` narrowed to `0??*` still
  // refuses `007` and re-admits `01`, which is the same bug back.
  for (const p of ["007", "01"]) {
    const padded = bad(p, "slug", "fix");
    assert.equal(padded.status, 2, p);
    assert.match(padded.stderr, /issue must be a number/);
  }
});

test("a bare 0 clears the numeric guard", (t) => {
  // `0?*`, not `0*`: #121 lists `sh inflight.sh 0 -> parses` among its PASSING
  // cases, beside `42`. A bare `0` is a valid RFC 8259 number and `$((0))` is
  // `0`, so neither hazard the guard exists to close applies to it. Widening
  // the arm would refuse a value the ticket's own worked example shows working.
  const r = repo(t);
  const zero = spawnSync("sh", [SCRIPT, "0", "slug", "fix"], { cwd: r.w, env: r.env(), encoding: "utf8" });
  assert.doesNotMatch(zero.stderr, /issue must be a number/);
  // Positive, not just the absence of one string: `0` has to reach the *next*
  // precondition, and `fix/0-slug` shows it arrived there as the issue number.
  assert.match(zero.stderr, /no branch fix\/0-slug/);
});

test("a chatty but successful gh does not fake an already-dropped label", (t) => {
  // The label was read with 2>&1 and substring-matched, so gh's own upgrade
  // notice on a SUCCESSFUL call broke the match: the script deleted the worktree
  // and branch and left in-progress on the ticket — invisible to candidates.mjs
  // with no artefact left to explain it, and exit 0 identical to a real release.
  const r = repo(t);
  const c = claim(r.w, 9, "release-ticket");

  const { code, json } = release(r, c, {
    env: { GH_STDERR: "A new release of gh is available: 2.62.0 → 2.63.2" },
  });
  assert.equal(json.label, true, "the label is there and must be reported as there");
  assert.equal(code, 0);
  assert.ok(
    r.calls().includes("issue edit 9 --remove-label in-progress"),
    `the label must actually be dropped: ${r.calls()}`,
  );
});

test("a refused worktree removal leaves the label on the issue", (t) => {
  // The two local deletes run before the label edit, so a refusal — which is the
  // dirty check recomputed by git at delete time — leaves the claim exactly as
  // it was. Dropping the label first made every such refusal leave the ticket
  // reading free while re-claiming failed on the branch that was still there.
  const r = repo(t);
  const c = claim(r.w, 9, "release-ticket");
  // Clean at check time, dirty by delete time: the stub runs in between.
  const { code, json, stderr } = release(r, c, { env: { GH_DIRTY: join(c.wt, "late.txt") } });

  assert.equal(code, 2);
  // This script's own prose, not git's refusal text, which is git's to reword.
  assert.match(stderr, /#9 HALTED mid-release — nothing landed: git worktree remove refused/);
  assert.equal(json.released, false, "a receipt is still printed — die used to exit before any printf");
  assert.deepEqual(artefacts(r, c), { dir: true, worktree: true, branch: true }, "nothing may be deleted");
  assert.ok(
    !r.calls().some((l) => l.startsWith("issue edit")),
    `in-progress must survive so the ticket keeps reading as taken: ${r.calls()}`,
  );
});

test("a commit landing in the check-then-act window is not deleted", (t) => {
  // The half `git worktree remove` cannot cover. A commit makes the worktree
  // CLEAN, so the dirty check's delete-time second opinion allows the removal,
  // and the commit itself was measured only by the precondition block that ran
  // before the `gh issue view` above it. Under `-d` that commit was refused at
  // the delete ("not fully merged"); under `-D` nothing refuses, so the ahead
  // count is recomputed there instead. Without it the branch is destroyed at
  // exit 0 with "released":true and an empty blockers list.
  const r = repo(t);
  const c = claim(r.w, 9, "release-ticket");
  const { code, json, stderr } = release(r, c, { env: { GH_COMMIT: c.wt } });

  assert.equal(code, 2);
  assert.match(stderr, /#9 PARTIALLY RELEASED — fix\/9-release-ticket gained 1 commit\(s\) since the checks/);
  assert.equal(json.released, false);
  assert.equal(artefacts(r, c).branch, true, "the member's commit must survive the release");
  assert.ok(
    !r.calls().some((l) => l.startsWith("issue edit")),
    `in-progress must survive so the ticket keeps reading as taken: ${r.calls()}`,
  );
});

test("the CAS refuses a branch that gained a commit after its tip was read", (t) => {
  // #1325: a plain recount-then-`git branch -D` recounts against the mutable
  // ref and then deletes whatever the ref currently holds, so a commit
  // landing between the recount and the call — or during `-D`'s own, separate
  // invocation — was still force-deleted at exit 0. `git update-ref -d
  // refs/heads/$branch $tip` closes that: $tip is read once, the recount and
  // the delete both measure against that frozen SHA, and the delete itself
  // refuses unless the ref still equals it at that exact moment.
  //
  // The shim lands a commit in the one place nothing else in this script can
  // reach: immediately after its own `git rev-parse --verify
  // refs/heads/$branch` hands back $tip, simulating a sibling agent pushing
  // to the branch in that instant. The worktree is removed by hand first so
  // the run reaches the branch delete directly, isolating the SHA race from
  // the (separately guarded) worktree-removal step ahead of it.
  const r = repo(t);
  const c = claim(r.w, 9, "release-ticket");
  execFileSync("git", ["worktree", "remove", c.wt], { cwd: r.w, env: ENV });

  gitShim(
    r,
    `if [ "$1 $2 $3" = "rev-parse --verify refs/heads/${c.branch}" ]; then
  out=$('${REAL_GIT}' "$@")
  rc=$?
  printf '%s\\n' "$out"
  if [ $rc -eq 0 ]; then
    tree=$('${REAL_GIT}' -C '${r.w}' rev-parse "$out^{tree}") &&
      newc=$('${REAL_GIT}' -C '${r.w}' commit-tree "$tree" -p "$out" -m race) &&
      '${REAL_GIT}' -C '${r.w}' update-ref refs/heads/${c.branch} "$newc"
  fi
  exit $rc
fi`,
  );

  const { code, json, stderr } = release(r, c);
  assert.equal(code, 2);
  assert.match(stderr, /#9 HALTED mid-release — nothing landed: git update-ref -d refused fix\/9-release-ticket/);
  assert.match(
    stderr,
    /cannot lock ref 'refs\/heads\/fix\/9-release-ticket'/,
    "git's own compare-and-swap refusal, quoted rather than reworded",
  );
  assert.equal(json.released, false);
  assert.deepEqual(artefacts(r, c), { dir: false, worktree: false, branch: true }, "the branch, and the race commit on it, must survive");
  assert.equal(
    git(r.w, "log", "-1", "--format=%s", `refs/heads/${c.branch}`),
    "race",
    "the commit that landed in the window is still the branch's tip",
  );
});

test("a branch checked out in a registered worktree at the delete is still refused", (t) => {
  // `git update-ref` is ref-only plumbing: unlike `-D`, it consults no
  // worktree at all, so the CAS above trades away `-D`'s own delete-time
  // refusal on a branch checked out anywhere. #1325 replaces it with an
  // explicit re-read of the worktree listing immediately before the delete,
  // rather than trusting `$wt` (computed once, before the `gh issue view`
  // call) — because a `git worktree add` for this exact branch landing after
  // that scan and after this claim's OWN worktree is removed checks it out
  // somewhere neither `$wt` nor `-D` would ever have seen coming from there.
  const r = repo(t);
  const c = claim(r.w, 9, "release-ticket");
  const raceWt = join(r.w, "..", "race-wt");

  gitShim(
    r,
    `if [ "$1 $2" = "worktree remove" ]; then
  '${REAL_GIT}' "$@"
  rc=$?
  # A sibling checking the same branch out elsewhere the instant this claim's
  # own worktree is gone — the only moment git allows it, since a branch
  # cannot be checked out twice at once.
  [ $rc -eq 0 ] && '${REAL_GIT}' -C '${r.w}' worktree add -q '${raceWt}' '${c.branch}'
  exit $rc
fi`,
  );
  const wt = release(r, c, { apply: false }).json.worktree;

  const { code, json, stderr } = release(r, c);
  assert.equal(code, 2);
  assert.match(stderr, /#9 PARTIALLY RELEASED — fix\/9-release-ticket is checked out in worktree \S*race-wt — not deleted/);
  assert.ok(
    stderr.includes(`worktree ${wt} is Released — registration and directory both gone`),
    `this claim's own worktree removal really did land first: ${stderr}`,
  );
  assert.equal(json.released, false);
  assert.deepEqual(
    artefacts(r, c),
    { dir: false, worktree: true, branch: true },
    "the branch and the worktree that now holds it both survive; only this claim's original directory is gone",
  );
});

test("a branch checked out between the holder check and the delete is restored, and the release halts (#2275)", (t) => {
  // The window the holder check above cannot close: `git worktree add` of an
  // existing branch writes only the new worktree's `HEAD` and never moves the
  // ref, so the compare-and-swap succeeds under it. Unfixed, the release
  // reported success and left that worktree on a branch that no longer
  // existed. The shim lands the add the instant before the real delete runs.
  const r = repo(t);
  const c = claim(r.w, 9, "release-ticket");
  const tip = git(r.w, "rev-parse", c.branch);
  const raceWt = join(r.w, "..", "race-wt");
  gitShim(
    r,
    `if [ "$1 $2" = "update-ref -d" ]; then
  '${REAL_GIT}' -C '${r.w}' worktree add -q '${raceWt}' '${c.branch}' >/dev/null 2>&1 || exit 99
fi`,
  );

  const { code, json, stderr } = release(r, c);

  assert.equal(code, 2, stderr);
  assert.equal(json.released, false);
  assert.match(
    json.blockers[0],
    /^fix\/9-release-ticket was checked out in worktree \S*race-wt during the delete — branch restored, not deleted/,
  );
  assert.equal(git(r.w, "rev-parse", `refs/heads/${c.branch}`), tip, "the branch is back at the tip the delete compared against");
  assert.equal(git(raceWt, "rev-parse", "HEAD"), tip, "the worktree that raced the delete resolves its HEAD again");
  assert.equal(git(raceWt, "status", "--porcelain"), "", "and reads clean");
  assert.match(stderr, /branch deleted: false/);
});

test("a restore that fails after the race halts with the tip and the repair command (#2275)", (t) => {
  // The restore is a second ref write, and it can fail. The branch is then
  // really gone, so the receipt must say so and hand the operator the exact
  // command that puts it back.
  const r = repo(t);
  const c = claim(r.w, 9, "release-ticket");
  const tip = git(r.w, "rev-parse", c.branch);
  const raceWt = join(r.w, "..", "race-wt");
  gitShim(
    r,
    `if [ "$1 $2" = "update-ref -d" ]; then
  '${REAL_GIT}' -C '${r.w}' worktree add -q '${raceWt}' '${c.branch}' >/dev/null 2>&1 || exit 99
elif [ "$1" = update-ref ] && [ $# -eq 4 ]; then
  echo "fatal: simulated restore failure" >&2
  exit 128
fi`,
  );

  const { code, json, stderr } = release(r, c);

  assert.equal(code, 2, stderr);
  assert.equal(json.released, false);
  assert.ok(
    json.blockers[0].includes(
      `restoring it at ${tip} failed — the branch is deleted, restore it with: git update-ref refs/heads/${c.branch} ${tip} ${"0".repeat(40)}: fatal: simulated restore failure`,
    ),
    json.blockers[0],
  );
  assert.match(json.blockers[0], /^fix\/9-release-ticket was checked out in worktree \S*race-wt during the delete/);
  assert.match(stderr, /PARTIALLY RELEASED/);
  assert.match(stderr, /branch deleted: true/);
  assert.equal(artefacts(r, c).branch, false, "the branch really is gone");
});

test("a restore that finds the branch recreated since the delete halts naming it, and leaves it as it is (#2275)", (t) => {
  // The restore is create-only, so it never overwrites a ref someone else made
  // in the meantime. The branch then is not deleted, so the receipt must not
  // say it is, and the repair command that would fail the same way is not
  // offered. The shim recreates it at a different commit right before the
  // restore, which then runs for real and is refused by git.
  const r = repo(t);
  const c = claim(r.w, 9, "release-ticket");
  const tip = git(r.w, "rev-parse", c.branch);
  const other = git(r.w, "commit-tree", `${tip}^{tree}`, "-p", tip, "-m", "someone else");
  const raceWt = join(r.w, "..", "race-wt");
  gitShim(
    r,
    `if [ "$1 $2" = "update-ref -d" ]; then
  '${REAL_GIT}' -C '${r.w}' worktree add -q '${raceWt}' '${c.branch}' >/dev/null 2>&1 || exit 99
elif [ "$1" = update-ref ] && [ $# -eq 4 ]; then
  '${REAL_GIT}' -C '${r.w}' update-ref 'refs/heads/${c.branch}' '${other}'
fi`,
  );

  const { code, json, stderr } = release(r, c);

  assert.equal(code, 2, stderr);
  assert.equal(json.released, false);
  assert.ok(
    json.blockers[0].includes(`restoring it at ${tip} failed — the branch now exists at ${other}, recreated by something else and left as it is: `),
    json.blockers[0],
  );
  assert.match(json.blockers[0], /reference already exists/);
  assert.doesNotMatch(json.blockers[0], /the branch is deleted|restore it with/);
  assert.match(stderr, /PARTIALLY RELEASED/);
  assert.match(stderr, /branch deleted: false/);
  assert.equal(git(r.w, "rev-parse", `refs/heads/${c.branch}`), other, "the commit someone else put there is still the branch's tip");
});

/** A repo whose main is two commits deep and pushed, with ticket 9 claimed off it. */
function deepenedClaim(t) {
  const r = repo(t);
  for (const n of [1, 2]) commit(r.w, `main ${n}`, `main ${n}\n`);
  git(r.w, "push", "-q", "origin", "main");
  return { r, c: claim(r.w, 9, "release-ticket") };
}

/**
 * Stop a git operation that DETACHES HEAD in a sibling worktree holding the
 * claim's branch, the claim's own worktree already gone. `git worktree list
 * --porcelain` then prints `detached` for that sibling and no `branch` line at
 * all — while `git branch -D` would still refuse "used by worktree", because
 * git reads the operation's own state out of the sibling's admin dir. #2218
 *
 * main is deepened first so the claim, cut from origin/main, has history to
 * rebase or bisect over without being one commit ahead of it — ahead is a
 * precondition blocker of its own, and would answer before the delete does.
 */
function heldSibling(t, stop) {
  const { r, c } = deepenedClaim(t);
  git(r.w, "worktree", "remove", c.wt);
  const sib = join(r.w, "..", "held-wt");
  git(r.w, "worktree", "add", "-q", sib, c.branch);
  stop(sib);
  assert.match(
    git(r.w, "worktree", "list", "--porcelain"),
    /held-wt\nHEAD [0-9a-f]+\ndetached$/m,
    "fixture: the sibling must be detached, or the porcelain `branch` line already answers",
  );
  return { r, c, sib };
}

/** Real git with stdio captured, so a rebase's `Stopped at` prose stays out of the test output. */
const quietGit = (cwd, ...args) => execFileSync("git", args, { cwd, env: ENV, stdio: "pipe" });

/**
 * Stop `sib` mid-`rebase -i` at an `edit` on its tip commit. The editor goes in
 * as GIT_SEQUENCE_EDITOR in the spawned git's own env, never as `git -c`: an
 * exported GIT_SEQUENCE_EDITOR outranks a `-c` editor setting, so the one
 * already in the env (ENV pins one), not this one, would be handed the todo list.
 */
const stopAtEditRebase = (sib) =>
  execFileSync("git", ["rebase", "-i", "HEAD~1"], {
    cwd: sib,
    env: { ...ENV, GIT_SEQUENCE_EDITOR: "sed -i.bak s/^pick/edit/" },
    stdio: "pipe",
  });

/** The claim branch is still a local head. */
const branchSurvives = (r, c, msg) =>
  assert.ok(git(r.w, "for-each-ref", "--format=%(refname:short)", "refs/heads").split("\n").includes(c.branch), msg);

/** What a halted release must leave: the branch, and the sibling still registered. */
function assertHeldSurvives(r, c, sib) {
  branchSurvives(r, c, "the claim branch survives");
  assert.match(git(r.w, "worktree", "list", "--porcelain"), /held-wt\n/, "and the sibling that holds it is still registered");
  assert.ok(existsSync(sib), "with its directory");
}

test("a sibling worktree stopped mid-`rebase -i` on the claim branch halts the delete (#2218)", (t) => {
  // Measured on the unfixed script: the listing-only check saw no `branch`
  // line, `update-ref -d` went through at exit 0, and the sibling's `git
  // rebase --continue` then failed on `cannot lock ref`, the work left on a
  // detached HEAD with no branch.
  const { r, c, sib } = heldSibling(t, stopAtEditRebase);

  const { code, json, stderr } = release(r, c);
  assert.equal(code, 2, stderr);
  assert.equal(json.released, false);
  assert.match(stderr, /fix\/9-release-ticket is held by a rebase or bisect in progress in worktree \S*held-wt — not deleted/);
  assertHeldSurvives(r, c, sib);
  quietGit(sib, "rebase", "--continue");
  assert.equal(git(sib, "symbolic-ref", "HEAD"), `refs/heads/${c.branch}`, "the rebase can still finish onto its branch");
});

test("a sibling worktree mid-`bisect` started from the claim branch halts the delete (#2218)", (t) => {
  // `BISECT_START` holds the SHORT name the bisect started from, unlike a
  // rebase's `head-name`, which holds the full ref. Unfixed, `git bisect
  // reset` then failed on `invalid reference` and left the worktree detached.
  const { r, c, sib } = heldSibling(t, (sib) => quietGit(sib, "bisect", "start", "HEAD", "HEAD~2"));

  const { code, json, stderr } = release(r, c);
  assert.equal(code, 2, stderr);
  assert.equal(json.released, false);
  assert.match(stderr, /fix\/9-release-ticket is held by a rebase or bisect in progress in worktree \S*held-wt — not deleted/);
  assertHeldSurvives(r, c, sib);
  quietGit(sib, "bisect", "reset");
  assert.equal(git(sib, "symbolic-ref", "HEAD"), `refs/heads/${c.branch}`, "the bisect can still reset onto its branch");
});

test("a sibling mid-rebase of a DIFFERENT branch does not hold this claim's release (#2218)", (t) => {
  // The false-refusal half: an operation in progress is not by itself a hold.
  // Only the branch that operation names blocks the delete, so a sibling
  // rebasing unrelated work must leave this claim free to release in full.
  const { r, c } = deepenedClaim(t);
  const sib = join(r.w, "..", "other-wt");
  git(r.w, "worktree", "add", "-q", sib, "-b", "other", "origin/main");
  stopAtEditRebase(sib);
  assert.ok(existsSync(join(git(sib, "rev-parse", "--absolute-git-dir"), "rebase-merge")), "fixture: the rebase must really be stopped");

  const { code, json, stderr } = release(r, c);
  assert.equal(code, 0, stderr);
  assert.equal(json.released, true);
  assert.deepEqual(artefacts(r, c), { dir: false, worktree: false, branch: false });
});

test("a detached worktree whose git dir cannot be read halts the delete as unknown, never as free (#2218)", (t) => {
  if (EUID0) return t.skip(NO_DENIAL);
  // A detached worktree can hold a branch only through its admin state, and
  // one that cannot be read answers nothing — so the delete refuses rather
  // than reading silence as "not held". It halts even though this sibling
  // holds nothing, which is the price of failing closed.
  const r = repo(t);
  const c = claim(r.w, 9, "release-ticket");
  const sib = join(r.w, "..", "sealed-wt");
  git(r.w, "worktree", "add", "-q", "--detach", sib, "origin/main");
  chmodSync(sib, 0o000);

  const { code, json, stderr } = release(r, c);
  assert.equal(code, 2, stderr);
  assert.equal(json.released, false);
  assert.match(stderr, /cannot tell whether fix\/9-release-ticket is held by worktree \S*sealed-wt/);
  branchSurvives(r, c, "the branch survives an unanswerable check");
});

test("a sibling stopped mid-rebase whose admin HEAD is corrupted still halts the delete, resolved as held (#2218)", (t) => {
  // Measured on the unfixed script: `git worktree list --porcelain` for a
  // worktree whose admin `HEAD` holds garbage (not a ref, not a SHA) emits
  // NEITHER a `branch` line nor the literal `detached` line — the
  // listing-only loop matched neither case, fell through the record without
  // acting, and read a worktree still mid-rebase on this branch as "not
  // held" at all. The fix resolves this record through the same registry
  // route a gone worktree uses — the corruption is confined to that one
  // HEAD file, and the admin dir's rebase-merge state beside it is
  // untouched — so the delete halts on a DEFINITE answer, not merely
  // "unknown".
  const { r, c, sib } = heldSibling(t, stopAtEditRebase);
  const admin = join(r.w, ".git", "worktrees");
  const name = readdirSync(admin).find(
    (n) => readFileSync(join(admin, n, "gitdir"), "utf8").trim() === join(realpathSync(sib), ".git"),
  );
  assert.ok(name, "fixture: no registry entry points at the sibling");
  writeFileSync(join(admin, name, "HEAD"), "garbage not a ref\n");
  assert.doesNotMatch(
    git(r.w, "worktree", "list", "--porcelain"),
    /held-wt\nHEAD [0-9a-f]+\ndetached/m,
    "fixture: the corrupted HEAD must drop the `detached` line, or this is not the shape being tested",
  );

  const { code, json, stderr } = release(r, c);
  assert.equal(code, 2, stderr);
  assert.equal(json.released, false);
  assert.match(stderr, /fix\/9-release-ticket is held by a rebase or bisect in progress in worktree \S*held-wt — not deleted/);
  assertHeldSurvives(r, c, sib);
});

test("an unrelated prunable worktree does not block release of a branch it never held (#2218)", (t) => {
  // The false-refusal half of the prunable case: one leftover worktree
  // anywhere in the repo, its directory `rm -rf`'d without `git worktree
  // remove`, used to make every release halt as "cannot tell" regardless of
  // whether that worktree ever held the branch being released. `git branch
  // -D` itself never refuses here — nothing holds this claim at all.
  const r = repo(t);
  const c = claim(r.w, 9, "release-ticket");
  const stale = join(r.w, "..", "stale-wt");
  git(r.w, "worktree", "add", "-q", "--detach", stale, "origin/main");
  rmSync(stale, { recursive: true, force: true });
  assert.ok(hasAttribute(git(r.w, "worktree", "list", "--porcelain"), "prunable"), "fixture: the stale registration must still be listed");

  const { code, json, stderr } = release(r, c);
  assert.equal(code, 0, stderr);
  assert.equal(json.released, true);
  assert.deepEqual(artefacts(r, c), { dir: false, worktree: false, branch: false });
});

test("a prunable sibling that genuinely holds the claim via a stopped rebase still halts the delete (#2218)", (t) => {
  // The other half of the prunable case, and the one that must NOT regress:
  // if the worktree's directory is gone but its admin dir still shows a
  // stopped rebase naming this branch, `git branch -D` itself still refuses
  // — measured — so the delete must too, even though the worktree behind it
  // no longer exists to be entered.
  const { r, c, sib } = heldSibling(t, stopAtEditRebase);
  rmSync(sib, { recursive: true, force: true });
  assert.ok(hasAttribute(git(r.w, "worktree", "list", "--porcelain"), "prunable"), "fixture: the sibling's directory must be gone, its registration still there");

  const { code, json, stderr } = release(r, c);
  assert.equal(code, 2, stderr);
  assert.equal(json.released, false);
  assert.match(stderr, /is held by a rebase or bisect in progress in worktree \S*held-wt — not deleted/);
  branchSurvives(r, c, "the claim branch survives");
});

test("a sibling's rebase-merge admin subdirectory unsearchable halts the delete as unknown, too (#2218)", (t) => {
  if (EUID0) return t.skip(NO_DENIAL);
  // Distinct from the whole-admin-dir-unreadable case above: here the admin
  // dir itself is fine — `git -C <worktree> rev-parse --absolute-git-dir`
  // succeeds — and only the rebase-merge subdirectory this function has to
  // read INTO is chmod'd unsearchable: the second, narrower readability
  // guard `wt_op_state` carries for exactly this shape, untested until now.
  const { r, c, sib } = heldSibling(t, stopAtEditRebase);
  const admin = join(r.w, ".git", "worktrees");
  const name = readdirSync(admin).find(
    (n) => readFileSync(join(admin, n, "gitdir"), "utf8").trim() === join(realpathSync(sib), ".git"),
  );
  assert.ok(name, "fixture: no registry entry points at the sibling");
  const rebaseMerge = join(admin, name, "rebase-merge");
  chmodSync(rebaseMerge, 0o000);

  const { code, json, stderr } = release(r, c);
  assert.equal(code, 2, stderr);
  assert.equal(json.released, false);
  assert.match(stderr, /cannot tell whether fix\/9-release-ticket is held by worktree \S*held-wt/);
  assertHeldSurvives(r, c, sib);
});

test("BASE_REF must not name the claim's own branch", (t) => {
  // The hole the remote-tracking accept-list above does not close: `origin/$branch`
  // IS a remote-tracking ref and passes it. A stale remote-tracking ref left by a
  // pushed-then-deleted branch is how one exists locally with no branch on the
  // remote, so the pushed-branch precondition does not fire either — and both
  // commit guards then measure the branch against itself, reading ahead 0 and an
  // empty cherry whatever it carries. `-d` used to be the backstop for that.
  const r = repo(t);
  const c = claim(r.w, 9, "release-ticket");
  commit(c.wt, "work that exists nowhere else", "work\n");
  git(r.w, "update-ref", `refs/remotes/origin/${c.branch}`, `refs/heads/${c.branch}`);
  assert.equal(git(r.w, "rev-list", "--count", `origin/${c.branch}..refs/heads/${c.branch}`), "0", "fixture: vacuous");

  const { code, json, stderr } = release(r, c, { env: { BASE_REF: `origin/${c.branch}` } });
  assert.equal(code, 2);
  assert.equal(json, null);
  assert.match(stderr, /BASE_REF must not name the claim's own branch/);
  assert.deepEqual(artefacts(r, c), { dir: true, worktree: true, branch: true }, "nothing may be deleted");
});

test("a local ref shadowing `origin/main` cannot make the commit guards vacuous", (t) => {
  // The third route to a vacuous base, and the one neither guard above can see:
  // it is spelled as the legitimate DEFAULT. `origin/main` is a shorthand, and
  // git resolves it through its own disambiguation order — refs/tags/<name>
  // outranks refs/remotes/<name> — so a local TAG named `origin/main` pointing
  // at the claim's own tip answers every measurement against it. `ahead` 0,
  // `git cherry` empty, and the delete-time recount 0 as well: all three
  // vacuous at once, and `-D` refuses nothing. Measured on this fixture before
  // the fix: exit 0, "released":true, "blockers":[], the branch and its
  // unpushed commit destroyed. `-d` refused it ("not fully merged"), so this is
  // the one class #760's swap reopened.
  //
  // A tag, not a local branch, only because it's the cheapest way to plant a
  // colliding ref in the fixture — a same-named local branch would shadow it
  // identically, one rank higher even: `git branch origin/main` succeeds
  // (creates refs/heads/origin/main alongside refs/remotes/origin/main), and
  // refs/heads/<name> (gitrevisions rule 4) already outranks
  // refs/remotes/<name> (rule 5), same as refs/tags/<name> (rule 3) does.
  const r = repo(t);
  const c = claim(r.w, 9, "release-ticket");
  commit(c.wt, "work that exists nowhere else", "work\n");
  git(r.w, "tag", "origin/main", `refs/heads/${c.branch}`);
  assert.equal(
    git(r.w, "rev-parse", "origin/main").trim(),
    git(r.w, "rev-parse", `refs/heads/${c.branch}`).trim(),
    "fixture: the shorthand really does resolve to the claim's own tip",
  );
  assert.notEqual(
    git(r.w, "rev-parse", "refs/remotes/origin/main").trim(),
    git(r.w, "rev-parse", `refs/heads/${c.branch}`).trim(),
    "fixture: and the real upstream is a different commit, so the guards have something to find",
  );

  const { code, json } = release(r, c);
  assert.equal(json.released, false);
  assert.equal(code, 1);
  // BOTH, not either: the fix is that every measuring site was requalified, so
  // a half-applied one leaves the other still reading the tag.
  assert.equal(json.blockers.length, 2, `both commit guards must fire: ${json.blockers}`);
  assert.match(json.blockers[0], /1 commit\(s\) ahead of origin\/main/);
  assert.match(json.blockers[1], /1 commit\(s\) unique to fix\/9-release-ticket \(git cherry\)/);
  assert.deepEqual(artefacts(r, c), { dir: true, worktree: true, branch: true }, "nothing may be deleted");
});

test("a tracker that fails after both deletes still emits a receipt", (t) => {
  // The label edit runs last, so it is the one failure that ends with both
  // artefacts gone and in-progress still on the ticket — the single state a
  // caller cannot reconstruct by looking, and the one it must not guess at.
  // `die` printed prose and exited before every printf, so stdout was empty
  // exactly there. Of the other two halt() sites, the worktree removal is
  // reached with nothing deleted and `git update-ref -d` with the worktree
  // already gone — which is why this one is the only PARTIALLY RELEASED naming both.
  const r = repo(t);
  const c = claim(r.w, 9, "release-ticket");

  const { code, json, stderr } = release(r, c, { env: { GH_EDIT_RC: "1" } });
  assert.equal(code, 2);
  assert.notEqual(json, null, "a receipt is still printed — die exited before any printf");
  assert.equal(json.released, false);
  assert.equal(json.applied, true, "the mutations were attempted, unlike a blocked run");
  assert.equal(json.label, true, "in-progress survives, so the ticket keeps reading as taken");
  assert.match(stderr, /PARTIALLY RELEASED/);
  assert.deepEqual(artefacts(r, c), { dir: false, worktree: false, branch: false }, "both deletes landed");
});

test("the halt headline names what landed: nothing at all, or a partial release", (t) => {
  // Both forms against a git that refuses on command, so the two receipts are
  // deterministic to the byte and can be asserted whole: the headline is
  // operator-facing prose and the payload may not move with it. A refusal
  // provoked by a real dirty worktree quotes git's own message instead, which
  // is git's to reword.
  const r = repo(t);
  const c = claim(r.w, 9, "release-ticket");
  gitShim(r, `case "$1 $2" in "\${GIT_FAIL:-}") echo 'refused by the git shim' >&2; exit 1 ;; esac`);
  // The worktree path the SCRIPT reports, never the one node built: git resolves
  // symlinks, so the /var tmpdir node is handed comes back as /private/var
  // (measured, macOS). A dry run reads the same `wt` the halt receipt prints and
  // mutates nothing.
  const wt = release(r, c, { apply: false }).json.worktree;
  const receipt = (blocker) =>
    `{"issue":9,"branch":"fix/9-release-ticket","branchRewritten":false,"worktree":"${wt}","worktreeRewritten":false,` +
    `"label":true,"released":false,"applied":true,"blockers":["${blocker}"]}\n`;

  // The worktree removal is the first mutation attempted when there is a
  // worktree, so its refusal leaves zero of the three artefacts touched.
  const none = release(r, c, { env: { GIT_FAIL: "worktree remove" } });
  assert.equal(none.code, 2);
  assert.match(none.stderr, /#9 HALTED mid-release — nothing landed: git worktree remove refused/);
  assert.doesNotMatch(none.stderr, /PARTIALLY/, "no part of the release landed, so none was released");
  // The measured outcome, not the exit code: the shim refuses before real git
  // runs, so the registration and the directory really are both still there and
  // `Unreleased` is what the probe finds. The half that is a call log still
  // reads as one — the line is deliberately uneven, because `git update-ref -d`
  // lands atomically and `git worktree remove` does not.
  assert.ok(
    none.stderr.includes(`worktree ${wt} is Unreleased — registration and directory both still present`),
    `the detail line must name the measured state: ${none.stderr}`,
  );
  assert.match(none.stderr, /branch deleted: false, in-progress: still on the issue/, "and the branch half stays a boolean");
  assert.doesNotMatch(none.stderr, /worktree removed:/, "the worktree half is no longer a boolean");
  assert.equal(
    none.out,
    receipt(
      `git worktree remove refused ${wt}: refused by the git shim` +
        ` — worktree ${wt} is Unreleased — registration and directory both still present`,
    ),
    "and the receipt carries the outcome in the blocker, the one field a caller without stderr can read",
  );
  assert.deepEqual(artefacts(r, c), { dir: true, worktree: true, branch: true }, "and that headline is the truth");

  // One artefact gone and the next refused — one of the two shapes a partial
  // release takes, the other being both deletes landing and the label edit
  // refusing, pinned by the tracker case above. Runs second on purpose: it
  // consumes the worktree the case above left standing. Keyed on what landed
  // and not on the call site, since this same `git update-ref -d` refusal is
  // reached with nothing removed on a claim that has no worktree.
  const partial = release(r, c, { env: { GIT_FAIL: "update-ref -d" } });
  assert.equal(partial.code, 2);
  assert.match(partial.stderr, /#9 PARTIALLY RELEASED — git update-ref -d refused/);
  assert.ok(
    partial.stderr.includes(`worktree ${wt} is Released — registration and directory both gone`),
    `a removal that returned 0 really did both deletes: ${partial.stderr}`,
  );
  assert.match(partial.stderr, /branch deleted: false, in-progress: still on the issue/, "the detail line agrees");
  assert.equal(
    partial.out,
    receipt(
      "git update-ref -d refused fix/9-release-ticket: refused by the git shim" +
        ` — worktree ${wt} is Released — registration and directory both gone`,
    ),
  );
  assert.deepEqual(artefacts(r, c), { dir: false, worktree: false, branch: true }, "the removal really did land");
});

test("the headline is keyed on what landed, not on which call site halted", (t) => {
  // The two cases above leave the design's central claim unpinned: both reach
  // `git worktree remove` first, so keying the headline on the CALL SITE passes
  // them. A claim whose worktree was removed by hand separates the two — the
  // removal is skipped entirely, so `git update-ref -d` halts with nothing landed,
  // and the branch delete then halts with a branch gone and no worktree ever
  // touched. Without this the (false, true) row of the table is unreachable
  // too, and dropping `done_branch` from the condition survives the suite.
  const r = repo(t);
  const c = claim(r.w, 9, "release-ticket");
  gitShim(r, `case "$1 $2" in "\${GIT_FAIL:-}") echo 'refused by the git shim' >&2; exit 1 ;; esac`);
  // By hand, with real git: the registration goes, the branch stays.
  execFileSync("git", ["worktree", "remove", c.wt], { cwd: r.w, env: ENV });

  // Call site says "the branch delete refused"; what landed says nothing did.
  const none = release(r, c, { env: { GIT_FAIL: "update-ref -d" } });
  assert.equal(none.code, 2);
  assert.match(none.stderr, /#9 HALTED mid-release — nothing landed: git update-ref -d refused/);
  assert.doesNotMatch(none.stderr, /PARTIALLY/, "the same call site as the partial case above, and nothing landed");
  assert.match(none.stderr, /branch deleted: false, in-progress: still on the issue/, "the detail line agrees");
  // No worktree line at all. `Unreleased` means registration and directory both
  // still present, and this claim has no worktree of ours to say that about —
  // the starting value may not be reported as a measurement that was taken.
  assert.doesNotMatch(none.stderr, /is Unreleased/, "no state is asserted about a worktree that is not there");
  assert.equal(
    none.out,
    '{"issue":9,"branch":"fix/9-release-ticket","branchRewritten":false,"worktree":"","worktreeRewritten":false,"label":true,' +
      '"released":false,"applied":true,"blockers":["git update-ref -d refused fix/9-release-ticket: ' +
      'refused by the git shim"]}\n',
    "an empty worktree field, and the receipt still whole",
  );

  // Branch gone, worktree never ours to remove: the (false, true) row.
  const partial = release(r, c, { env: { GH_EDIT_RC: "1" } });
  assert.equal(partial.code, 2);
  assert.match(partial.stderr, /#9 PARTIALLY RELEASED — could not drop in-progress from issue 9/);
  assert.match(partial.stderr, /branch deleted: true, in-progress: still on the issue/, "the detail line agrees");
  assert.doesNotMatch(partial.stderr, /is Unreleased/, "still no worktree of ours to report a state for");
  assert.deepEqual(artefacts(r, c), { dir: false, worktree: false, branch: false }, "the branch really did go");
});

test("a removal that cleared the registration is a partial release, never `nothing landed`", (t) => {
  // #208 itself. `git worktree remove` deletes the registration BEFORE the
  // directory and does not put it back when that delete fails, so its exit code
  // answers for neither — and `done_wt=false` was rendered as the headline
  // `nothing landed`, a positive assertion that is false here.
  //
  // The symlink trigger, not `chmod`: it reproduces as any user, needs no
  // permission bits, and has no root-vacuity hole. The second reachable shape is
  // a subdirectory left at mode 555 mid-delete, which fails the same way (rc 255
  // with the registration already cleared, measured on git 2.50.1); it is named
  // here rather than built, because a mode-based fixture goes vacuous under
  // euid 0 (#184).
  //
  // Swapped in during the gh round trip, since the precondition that refuses a
  // non-directory worktree runs first and would otherwise block this before any
  // mutation — which is the check-then-act window, not a contrivance.
  const r = repo(t);
  const c = claim(r.w, 9, "release-ticket");
  const wt = release(r, c, { apply: false }).json.worktree;

  const { code, json, stderr } = release(r, c, { env: { GH_SYMLINK: wt } });

  // The fixture reached the state this test is named for, measured on the
  // repo rather than assumed from the prose the script printed.
  assert.equal(
    git(r.w, "worktree", "list", "--porcelain").includes(`worktree ${wt}\n`),
    false,
    "fixture: git must really have cleared the registration",
  );
  assert.ok(lstatSync(wt).isSymbolicLink(), "fixture: and really have left the path occupied");

  assert.equal(code, 2);
  assert.match(stderr, /#9 PARTIALLY RELEASED — git worktree remove refused/);
  assert.doesNotMatch(stderr, /nothing landed/, "the registration landed, so that headline is false");
  assert.ok(
    stderr.includes(`worktree ${wt} is Deregistered — the registration is cleared, the directory is still on disk`),
    `the detail line must name the measured state: ${stderr}`,
  );
  assert.equal(json.released, false);
  assert.match(json.blockers[0], /is Deregistered/, "and the receipt carries it where a caller without stderr can read it");
  assert.equal(json.label, true, "in-progress survives, so the ticket keeps reading as taken");
});

test("a registration probe that could not run asserts Indeterminate, never a false Deregistered (#798)", (t) => {
  // worktree.sh's `wt_outcome`, its middle arm: is $1 still listed in the FRESH
  // post-removal listing? Awk answers that through its own exit status alone —
  // 0 found, 1 not found — so an awk that could not run at all (rc >= 2:
  // killed, OOM, a broken interpreter) used to land on the same false side as
  // "ran fine, found nothing" and fall through to
  // `elif occupied "$1"; then wt_outcome=Deregistered`, asserting the
  // registration was CLEARED when nothing had established that. `{if (substr`
  // is this program's own marker and the only awk site in the file carrying it
  // (`grep -cF`), so every other awk this run makes still answers — the count
  // and the branch lookup above it, and the lock/HEAD predicates the
  // preconditions already ran before this point.
  //
  // The symlink-swap fixture from the Deregistered case above is the only
  // route that reaches this arm at all: a healthy `git worktree remove` never
  // calls `wt_outcome`, and a dirty refusal that DOES reach it with the
  // registration still intact — the "none"/GIT_FAIL:"worktree remove"
  // sub-case of "the halt headline names what landed" further up — measures
  // Unreleased there, not this arm; nothing else short of the symlink swap
  // clears the registration for this arm to probe.
  const r = repo(t);
  const c = claim(r.w, 9, "release-ticket");
  const wt = release(r, c, { apply: false }).json.worktree;
  awkShim(r, "{if (substr");

  const { code, json, stderr } = release(r, c, { env: { GH_SYMLINK: wt } });

  assert.equal(code, 2);
  assert.doesNotMatch(stderr, /PARTIALLY/, "an unmeasured landing may not assert a partial release");
  assert.match(stderr, /#9 HALTED mid-release — what landed could not be measured/);
  assert.ok(
    stderr.includes(`worktree ${wt} is Indeterminate — what the removal landed could not be measured`),
    `the detail line must name Indeterminate, not a guessed Deregistered: ${stderr}`,
  );
  assert.match(stderr, /could not tell whether .* is still registered/,
    "and it must name WHY, the same half #551 already guards for the listing-failure arm");
  assert.equal(json.released, false);
  assert.match(json.blockers[0], /is Indeterminate/, "and the receipt carries it for a caller without stderr");
  assert.doesNotMatch(json.blockers[0], /is Deregistered/, "the false answer this case exists to kill");
  assert.equal(json.label, true, "in-progress survives, so the ticket keeps reading as taken");
});

test("the run after a Deregistered halt refuses instead of releasing over the directory", (t) => {
  // The knock-on, end to end and through the real route rather than a
  // hand-built registry: run one halts with the registration cleared, and run
  // two used to find no `wt` and no `stray` — `stray` is awk over git's
  // registry, so an Orphaned worktree directory is invisible to it BY
  // CONSTRUCTION — delete the branch, drop the label, and exit 0 with
  // `"released":true,"blockers":[]` over a directory still on disk. The next
  // claim-ticket.sh for the slug then died on it with nothing left to explain
  // why.
  const r = repo(t);
  const c = claim(r.w, 9, "release-ticket");
  const wt = release(r, c, { apply: false }).json.worktree;
  assert.equal(release(r, c, { env: { GH_SYMLINK: wt } }).code, 2, "fixture: run one halts");

  const { code, json, stderr } = release(r, c);

  assert.equal(code, 1, "blocked, not released");
  assert.equal(json.released, false);
  assert.equal(json.blockers.length, 1, `only the orphan can fire — nothing is committed or pushed: ${json.blockers}`);
  assert.match(json.blockers[0], /has no registration/);
  assert.match(stderr, /#9 NOT released — nothing was touched/);
  assert.deepEqual(
    { dir: existsSync(wt), branch: artefacts(r, c).branch },
    { dir: true, branch: true },
    "the branch may not be deleted out from under a directory that is still there",
  );
  assert.ok(
    !r.calls().some((l) => l.startsWith("issue edit")),
    `and in-progress must stay on the ticket: ${r.calls()}`,
  );
});

test("an orphaned worktree directory names a manual removal, never a prune that cannot work", (t) => {
  // `git worktree prune` clears registrations, and the defining property of
  // this state is that there is no registration left to clear — so naming it
  // hands the operator a command that changes nothing and every later run
  // blocks identically: the permanent refusal this script exists to clear. The
  // mirror-image case one guard up has the opposite answer for the same reason.
  const r = repo(t);
  const c = claim(r.w, 9, "release-ticket");
  writeFileSync(join(c.wt, "precious.txt"), "work that exists nowhere else\n");
  orphan(r, c);

  const { code, json } = release(r, c);

  assert.equal(code, 1);
  assert.equal(json.blockers.length, 1, `nothing is committed or pushed: ${json.blockers}`);
  assert.doesNotMatch(json.blockers[0], /prune/, "there is no registration left for a prune to clear");
  assert.match(json.blockers[0], /remove the directory by hand/);
  assert.match(json.blockers[0], new RegExp(`${c.wt.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}|9-release-ticket`));
  assert.equal(
    readFileSync(join(c.wt, "precious.txt"), "utf8"),
    "work that exists nowhere else\n",
    "and nothing is deleted automatically — the contents were never inspected",
  );
  assert.equal(artefacts(r, c).branch, true, "the branch survives a blocked run");
});

// A submodule: git lists its main checkout by its git dir, `<super>/.git/modules/<name>`, and its `.worktrees/` is in its work tree.
test("in a submodule a clean claim releases, and a claim's orphaned directory under the work tree's .worktrees/ blocks the release", (t) => {
  const clean = repo(t, "w", {}, submodule(t));
  const c = claim(clean.w, 9, "release-ticket");
  assert.deepEqual(artefacts(clean, c), { dir: true, worktree: true, branch: true }, "fixture");
  const released = release(clean, c);
  assert.equal(released.code, 0, released.stderr);
  assert.equal(released.json.released, true);
  assert.deepEqual(artefacts(clean, c), { dir: false, worktree: false, branch: false });

  const r = repo(t, "w", {}, submodule(t));
  const o = claim(r.w, 9, "release-ticket");
  writeFileSync(join(o.wt, "precious.txt"), "work that exists nowhere else\n");
  orphan(r, o);
  for (const apply of [false, true]) {
    const { code, json } = release(r, o, { apply });
    assert.equal(code, 1, `apply=${apply}`);
    assert.equal(json.blockers.length, 1, `nothing is committed or pushed: ${json.blockers}`);
    assert.match(json.blockers[0], /has no registration/);
    assert.ok(json.blockers[0].includes(o.wt), `the orphan named is the work tree's: ${json.blockers[0]}`);
  }
  assert.equal(readFileSync(join(o.wt, "precious.txt"), "utf8"), "work that exists nowhere else\n");
  assert.equal(artefacts(r, o).branch, true, "the branch survives a blocked run");
});

test("in a submodule a live worktree whose registration was removed under it is refused, never released", (t) => {
  const layout = submodule(t);
  const r = repo(t, "w", {}, layout);
  const c = claim(r.w, 9, "release-ticket");
  writeFileSync(join(c.wt, "untracked.txt"), "work that exists nowhere else\n");
  rmSync(join(layout.gitDir, "worktrees"), { recursive: true, force: true });
  for (const apply of [false, true]) {
    const { code, json, stderr } = release(r, c, { apply });
    assert.equal(code, 2, `refused, not released: ${stderr}`);
    assert.equal(json, null);
    assert.match(stderr, /which is missing from the worktree registry/);
  }
  assert.equal(readFileSync(join(c.wt, "untracked.txt"), "utf8"), "work that exists nowhere else\n");
  assert.equal(artefacts(r, c).branch, true, "the branch survives");
  assert.deepEqual(r.calls(), [], "and the tracker is never asked");
});

test("the dry run and --apply report an orphaned directory identically", (t) => {
  // The check lives in the precondition block, not the mutation path, so the
  // dry run predicts it for free. Placed below, it would report only under
  // --apply and rebuild the dry/apply asymmetry class #86, #385 and #386 were
  // filed against — this case is what would fail if only one path saw it.
  const r = repo(t);
  const c = claim(r.w, 9, "release-ticket");
  orphan(r, c);

  const dry = release(r, c, { apply: false });
  const applied = release(r, c);

  assert.deepEqual(dry.json.blockers, applied.json.blockers, "the same blocker, word for word");
  assert.equal(dry.code, applied.code);
  assert.equal(dry.code, 1);
  // `applied` is the only field that may differ: it reports which mode ran, not
  // what was found. Everything else about a blocked run is the same verdict.
  assert.equal(dry.json.applied, false);
  assert.equal(applied.json.applied, true);
  assert.deepEqual({ ...dry.json, applied: null }, { ...applied.json, applied: null });
  assert.equal(existsSync(c.wt), true, "and --apply removed nothing either");
});

test("a branch already gone does not shadow the orphan sitting behind it (#624)", (t) => {
  // The state #208's pre-fix knock-on left: a run that deleted the branch and
  // dropped the label but never cleared the directory, because its
  // registration was already gone before that run even started. The next
  // release then had no branch and no registered worktree of its own — the
  // same input the "no branch and no worktree" die also answers for a
  // mistyped slug (see "a mistyped slug refuses...", above) — so the die fired
  // first and named the wrong cause, over a directory with a real remedy
  // sitting right there.
  const r = repo(t);
  const c = claim(r.w, 9, "release-ticket");
  orphan(r, c);
  git(r.w, "branch", "-D", c.branch);

  const dry = release(r, c, { apply: false });
  const applied = release(r, c);

  for (const { code, json } of [dry, applied]) {
    assert.equal(code, 1, "blocked with a receipt, not the usage-error die");
    assert.equal(json.released, false);
    assert.equal(json.blockers.length, 1, `only the orphan can fire: ${json.blockers}`);
    assert.match(json.blockers[0], /has no registration/);
    assert.match(json.blockers[0], /remove the directory by hand/);
    assert.doesNotMatch(json.blockers[0], /check the <slug> and <type> arguments/);
  }
  assert.deepEqual(dry.json.blockers, applied.json.blockers, "the same blocker, word for word");
  assert.equal(existsSync(c.wt), true, "nothing here touches the directory");
});

test("an orphan branch checked out on the main checkout does not also trip the usage-error die", (t) => {
  // `git checkout --orphan release/5-foo` on the MAIN checkout points HEAD at
  // refs/heads/release/5-foo before any commit exists on it. `main_branch`
  // (read off `git worktree list --porcelain`) already equals
  // `refs/heads/$branch`, so the earlier "branch ... is checked out in the
  // main checkout" guard blocks — but `git rev-parse --verify --quiet` fails
  // on the unborn ref, so `has_branch` still reads false. That contradicts the
  // "mutually exclusive" reasoning a prior round of the `has_branch = false`
  // guard relied on to drop its `-z "$blockers"` conjunct: both fire, and
  // without the conjunct the die appends its own usage-error prose to a
  // receipt that already named the real cause, and exits 2 instead of 1.
  const r = repo(t);
  git(r.w, "checkout", "-q", "--orphan", "release/5-foo");

  const { code, json } = release(r, { args: ["5", "foo", "release"] });
  assert.equal(code, 1, "blocked with a receipt, not the usage-error die");
  assert.equal(json.released, false);
  assert.equal(json.blockers.length, 1, `only the real blocker can fire: ${json.blockers}`);
  assert.match(json.blockers[0], /checked out in the main checkout/);
  assert.doesNotMatch(json.blockers[0], /check the <slug> and <type> arguments/);
});

test("a clean claim is not mistaken for an orphaned directory", (t) => {
  // The other half of the new precondition: it must not refuse a state that is
  // fine. A healthy claim's worktree sits at exactly the path the orphan probe
  // reconstructs, so a probe that asked the filesystem WITHOUT first asking
  // whether anything registered owns that path would block every release.
  const r = repo(t);
  const c = claim(r.w, 9, "release-ticket");
  assert.equal(c.wt, join(r.w, ".worktrees", "9-release-ticket"), "fixture: the same path the probe builds");

  const { code, json } = release(r, c);

  assert.deepEqual(json.blockers, [], "a registered directory is owned by the guards above, not this one");
  assert.equal(json.released, true);
  assert.equal(code, 0);
  assert.deepEqual(artefacts(r, c), { dir: false, worktree: false, branch: false });
});

test("the orphan probe is anchored at the checkout, never at the caller's cwd", (t) => {
  // Every other case in this file runs the script from the checkout root, where
  // $PWD and git's own listing agree — so the anchor is unpinned there and a
  // `main_wt=$PWD` regression stays green across the whole suite. This is the
  // caller the script actually has: run-team releases a ticket from wherever the
  // operator stands, routinely inside another member's worktree, where a
  // cwd-relative ".worktrees/..." names nothing and the orphan goes unseen.
  const r = repo(t);
  const c = claim(r.w, 9, "release-ticket");
  const elsewhere = claim(r.w, 10, "other-member");
  orphan(r, c);

  const { code, json } = release(r, c, { cwd: elsewhere.wt });

  assert.equal(code, 1, `blocked from a foreign cwd too: ${JSON.stringify(json)}`);
  assert.match(json.blockers[0], /has no registration/);
  assert.match(json.blockers[0], /9-release-ticket/);
  assert.equal(existsSync(c.wt), true, "and the orphan is still there to be inspected");
});

// The cwd guard worktree.sh's `wt_holds_cwd` gives this script (#2146): a
// member releasing its own claim from inside that claim's worktree would have
// the cwd every later git call needs deleted under it. Refused as a blocker
// before anything is touched — from the worktree itself and from a directory
// nested in it. The case above is the accept side: a cwd inside ANOTHER
// member's worktree releases as before.
for (const nested of [false, true]) {
  test(`a release run from inside the claim's own worktree${nested ? ", nested," : ""} is blocked, nothing touched`, (t) => {
    const r = repo(t);
    const c = claim(r.w, 9, "release-ticket");
    const cwd = nested ? join(c.wt, "sub") : c.wt;
    if (nested) mkdirSync(cwd);

    const { code, json, stderr } = release(r, c, { cwd });

    assert.equal(code, 1, `blocked, not released: ${stderr}`);
    assert.equal(json.released, false);
    assert.ok(
      json.blockers.some((b) => b.includes("holds the working directory this run was started in")),
      JSON.stringify(json.blockers),
    );
    assert.deepEqual(artefacts(r, c), { dir: true, worktree: true, branch: true }, "nothing was touched");
    assert.deepEqual(r.calls(), [], "and the tracker is never asked");
  });
}

// The guard fails closed when `[` cannot evaluate `-ef` at all, and that
// blocker is a compare that could not be made, not a cwd it matched. No input
// makes a real `[` answer 2 for `-ef`, so the run sources this script under an
// alias whose stand-in answers 2 for an `-ef` whose left side is the checkout
// the run starts in — so only the cwd guard's compare meets it — and is the
// real builtin for everything else.
test("a release whose cwd compare cannot be evaluated is blocked naming that compare, never a cwd match", (t) => {
  const r = repo(t);
  const c = claim(r.w, 9, "release-ticket");

  const res = spawnSync("sh", ["-c", `wt_stub() { case "$2" in -ef) case "$1" in "$WT_EF_FAULT") return 2 ;; esac ;; esac; command [ "$@"; }
alias [=wt_stub
. "$0"`, SCRIPT, ...c.args, "--apply"], { cwd: r.w, env: r.env({ WT_EF_FAULT: realpathSync(r.w) }), encoding: "utf8" });
  const json = JSON.parse(res.stdout);

  assert.equal(res.status, 1, `blocked, not released: ${res.stderr}`);
  assert.equal(json.released, false);
  assert.equal(json.blockers.length, 1, JSON.stringify(json.blockers));
  assert.match(json.blockers[0], /^could not compare .* \(test -ef exited 2\)/);
  assert.ok(json.blockers[0].includes(realpathSync(c.wt)), json.blockers[0]);
  assert.doesNotMatch(json.blockers[0], /holds the working directory/, "no match was established");
  assert.deepEqual(artefacts(r, c), { dir: true, worktree: true, branch: true }, "nothing was touched");
  assert.deepEqual(r.calls(), [], "and the tracker is never asked");
});

test("a worktree directory the script may not stat is unknown, never a release", (t) => {
  if (EUID0) return t.skip(NO_DENIAL);
  // -e is false for a directory that is not there and for one inside a prefix
  // we may not search, and only the first is an absence. Collapsed, an
  // unsearchable `.worktrees` reads as "no orphan" and the run releases the
  // claim — branch deleted, label dropped, exit 0 — over a directory that may
  // be sitting right there. `gone` is what establishes the absence instead.
  //
  // `chmod` is unavoidable here, unlike the Deregistered fixture above: being
  // unable to stat the path IS the condition under test, and no permission-free
  // shape produces it. Restored before the first assert like its neighbours,
  // though unlike them this case does not need it: it asserts `branch` alone,
  // which `for-each-ref` answers without searching `.worktrees` (measured —
  // dropping this line leaves this case green while four neighbours go red).
  // #184 owns the residual euid-0 vacuity this shares with them.
  const r = repo(t);
  const c = claim(r.w, 9, "release-ticket");
  execFileSync("git", ["worktree", "remove", c.wt], { cwd: r.w, env: ENV });
  const parent = join(r.w, ".worktrees");

  chmodSync(parent, 0o000);
  const { code, json } = release(r, c);
  chmodSync(parent, 0o755);

  assert.equal(code, 1);
  assert.equal(json.blockers.length, 1, `nothing is committed or pushed: ${json.blockers}`);
  assert.match(json.blockers[0], /cannot tell whether an orphaned worktree directory/);
  assert.equal(artefacts(r, c).branch, true, "an unknown answer may not delete the branch");
});

test("a removal whose effect cannot be measured asserts neither headline", (t) => {
  // Indeterminate: the probe could not establish which state holds, so the run
  // says so. `nothing landed` would be #208 with a different trigger, and a
  // partial release would invent an effect nothing measured.
  //
  // The listing is how the registration is read, so a listing git cannot
  // produce leaves it unknown. Failing it from the SECOND call on is what
  // isolates the re-measurement: the script's own first call, at the top, has
  // to succeed or the run dies long before any mutation.
  const r = repo(t);
  const c = claim(r.w, 9, "release-ticket");
  const seen = join(r.w, "..", "list.count");
  gitShim(
    r,
    `case "$1 $2" in
  "worktree list")
    n=$(cat "${seen}" 2>/dev/null || echo 0)
    n=$((n + 1)); echo "$n" > "${seen}"
    [ "$n" -le 1 ] || { echo 'listing refused by the git shim' >&2; exit 1; } ;;
  "worktree remove") echo 'refused by the git shim' >&2; exit 1 ;;
esac`,
  );

  const { code, json, stderr } = release(r, c);

  assert.equal(code, 2);
  assert.match(stderr, /#9 HALTED mid-release — what landed could not be measured/);
  assert.doesNotMatch(stderr, /nothing landed/, "nothing established that nothing landed");
  assert.doesNotMatch(stderr, /PARTIALLY/, "and nothing established that anything did");
  assert.match(stderr, /is Indeterminate — what the removal landed could not be measured/);
  assert.match(json.blockers[0], /is Indeterminate/);

  // And WHY it could not be measured, which is the half that used to be lost.
  // `wt_outcome` reads the listing through `wt_listing`, which captures
  // git's stderr into `$wt_err`; echoing the state out of a `$( )` put the whole
  // body in a subshell and that capture died with it. So the one halt whose
  // headline degrades to "could not be measured" was the one halt reaching the
  // operator with nothing to act on. Pinned on BOTH channels deliberately: the
  // receipt is the only one a caller that never sees stderr can read. #551
  assert.match(
    stderr,
    /listing refused by the git shim/,
    "the halt must name why the re-measurement failed, not only that it did",
  );
  assert.match(
    json.blockers[0],
    /listing refused by the git shim/,
    "and the receipt must carry that cause too — stderr is not machine-readable",
  );
});

test("a successful release survives a failing `git worktree prune`", (t) => {
  // prune ran unchecked as the last statement under `set -e`, so its failure
  // exited 1 — this script's code for "NOT released, nothing was touched" — out
  // of a release that had already dropped the label and deleted both artefacts.
  const r = repo(t);
  const c = claim(r.w, 9, "release-ticket");
  // A `git` shim on PATH that fails only on prune, and defers everything else.
  gitShim(r, `[ "$1" = worktree ] && [ "$2" = prune ] && exit 3`);
  // Alone among the shimmed cases, this one's assertions are satisfied by a
  // shim that does NOTHING: a git that never refuses prune releases cleanly,
  // which is what the case below expects. So the shim is pinned directly, in
  // both directions — a `gitShim` that dropped `body` would empty this case
  // rather than fail it, and the refusal it exists to survive would go untested
  // while the suite stayed green. `cwd` pins both probes to the fixture: on
  // the failure path the body stops matching and `exec` reaches real git,
  // which would then prune whatever repo the runner happens to stand in.
  const shim = join(r.w, "..", "bin", "git");
  assert.equal(spawnSync(shim, ["worktree", "prune"], { cwd: r.w }).status, 3, "the body really does refuse prune");
  assert.equal(spawnSync(shim, ["--version"], { cwd: r.w }).status, 0, "and everything else really does reach real git");

  const { code, json } = release(r, c);
  assert.equal(code, 0, "the release succeeded; prune is housekeeping");
  assert.equal(json.released, true);
  assert.deepEqual(artefacts(r, c), { dir: false, worktree: false, branch: false });
});

test("BASE_REF must be a remote-tracking ref", (t) => {
  // The fleet harness is exactly the caller that sets it. Pointed at the claim's
  // own branch, ahead is 0 and cherry is empty on a branch carrying unpushed
  // work, so both commit guards pass and the release proceeds.
  const r = repo(t);
  const c = claim(r.w, 9, "release-ticket");
  commit(c.wt, "unpushed work", "work\n");

  const { code, json, stderr } = release(r, c, { env: { BASE_REF: `refs/heads/${c.branch}` } });
  assert.equal(code, 2);
  assert.equal(json, null);
  assert.match(stderr, /BASE_REF must be a remote-tracking ref/);
  assert.deepEqual(artefacts(r, c), { dir: true, worktree: true, branch: true }, "nothing may be deleted");
});

test("a mistyped --apply is refused, never silently downgraded to a dry run", (t) => {
  // `--aply` matched nothing, so the run reported "released":true having deleted
  // nothing. A caller keying on that field marks the claim released while every
  // artefact survives: the silent queue shrink this script exists to undo.
  const r = repo(t);
  const c = claim(r.w, 9, "release-ticket");

  for (const arg of ["--aply", "--apply=true", "-n"]) {
    const res = spawnSync("sh", [SCRIPT, ...c.args, arg], { cwd: r.w, env: r.env(), encoding: "utf8" });
    assert.equal(res.status, 2, `${arg} must be refused`);
    assert.match(res.stderr, /unknown argument/);
    assert.equal(res.stdout.trim(), "", `${arg} must not report a release: ${res.stdout}`);
  }
  assert.deepEqual(artefacts(r, c), { dir: true, worktree: true, branch: true });
});

test("an unreadable worktree is an unknown answer, never a clean one", (t) => {
  // A worktree whose .git file points nowhere: the directory is there, still
  // registered and still on the branch, and its status cannot be read.
  // Swallowed, that reads as no uncommitted changes and the release proceeds.
  // The directory has to still exist for this to be the unknown case — a gone
  // one is answerable, and "a worktree directory deleted by hand releases
  // instead of blocking forever" is what proves it. Named, not "the case
  // below": the .git-is-gone case now sits between the two and asserts the
  // opposite, so a positional reference here points at the wrong test.
  const r = repo(t);
  const c = claim(r.w, 9, "release-ticket");
  writeFileSync(join(c.wt, ".git"), `gitdir: ${join(r.w, ".git", "worktrees", "nope")}\n`);

  const { code, json, stderr } = release(r, c);
  assert.equal(code, 2);
  assert.equal(json, null);
  assert.match(stderr, /whether it holds uncommitted work is unknown/);
  assert.deepEqual(r.calls(), [], "and the tracker is never asked");
});

test("a worktree whose .git file is gone is unknown, never clean", (t) => {
  // Disjoint from both cases around it: the directory EXISTS, so -d is true, and
  // the .git file is not broken but absent — so `git -C` does not fail either. It
  // walks UP and reports the PARENT repository at rc 0, and the guard that exists
  // to answer "does THIS worktree hold uncommitted work?" answers about a
  // different repo. With `.worktrees/` gitignored — the fleet's own layout — the
  // worktree never appears in that parent status, so a clean parent makes the
  // leaked answer EMPTY: a positive assertion of clean, produced without ever
  // having looked at the worktree.
  const r = repo(t);
  writeFileSync(join(r.w, ".gitignore"), ".worktrees/\n");
  git(r.w, "add", ".gitignore");
  git(r.w, "commit", "-q", "-m", "ignore the worktrees dir");
  const c = claim(r.w, 9, "release-ticket");
  writeFileSync(join(c.wt, "precious.txt"), "work that exists nowhere else\n");
  rmSync(join(c.wt, ".git"));
  assert.equal(git(r.w, "status", "--porcelain"), "", "fixture: the leaked answer really is an empty one");

  const { code, json, stderr } = release(r, c);
  assert.equal(code, 2);
  // `git worktree remove` refuses this on its own, so a run that believed the
  // leaked answer still reaches exit 2 — by `halt`, announcing nothing landed
  // and having asked the tracker. Pinning the die is what separates the guard
  // being right from a second, unrelated guard catching it downstream.
  assert.equal(json, null, "refused before any mutation, not halted after the delete refused");
  // The whole message, not the shared tail: all three dies end in "whether it
  // holds uncommitted work is unknown", so the tail alone cannot tell the new
  // guard firing from the status die firing — which is the distinction the
  // comment above claims this case makes.
  assert.match(stderr, /has no \.git file, so whether it holds uncommitted work is unknown/);
  assert.deepEqual(r.calls(), [], "and the tracker is never asked");
  assert.deepEqual(artefacts(r, c), { dir: true, worktree: true, branch: true }, "nothing may be touched");
  assert.equal(readFileSync(join(c.wt, "precious.txt"), "utf8"), "work that exists nowhere else\n");
});

test("a worktree directory deleted by hand releases instead of blocking forever", (t) => {
  // `worktree list --porcelain` keeps listing an entry whose directory is gone
  // (it marks it `prunable`), so the dirty check ran `git -C` against a path
  // that is not there and died at exit 2 — every run, permanently, leaving the
  // label and the branch behind for the in-flight probe to keep reading as
  // taken. That is the state this script exists to clear.
  const r = repo(t);
  const c = claim(r.w, 9, "release-ticket");
  rmSync(c.wt, { recursive: true, force: true });

  const { code, json } = release(r, c);
  assert.equal(code, 0, "a directory that does not exist holds no work to protect");
  assert.deepEqual(json.blockers, []);
  assert.equal(json.released, true);
  assert.deepEqual(artefacts(r, c), { dir: false, worktree: false, branch: false }, "including the stale entry");
  assert.ok(
    r.calls().includes("issue edit 9 --remove-label in-progress"),
    `the label is what had to come off: ${r.calls()}`,
  );
});

test("a worktree deleted by hand while its branch carries work still blocks", (t) => {
  // The gone directory is the only thing the case above makes answerable. Every
  // other refusal is measured on the branch ref or on the worktree LIST, never
  // on the directory, and none of them may weaken because it went missing.
  const r = repo(t);
  const c = claim(r.w, 9, "release-ticket");
  commit(c.wt, "work", "work that exists nowhere else\n");
  rmSync(c.wt, { recursive: true, force: true });

  const { code, json } = release(r, c);
  assert.equal(code, 1);
  assert.match(json.blockers.join(" "), /1 commit\(s\) ahead/);
  assert.deepEqual(
    artefacts(r, c),
    { dir: false, worktree: true, branch: true },
    "the branch, and the commit on it, survive",
  );
});

test("a worktree whose .git is a directory is unknown, never clean", (t) => {
  // Same leak as the absent .git, reached by a different input and missed by the
  // obvious predicate: `-e` is TRUE for a .git DIRECTORY, so an existence test
  // lets it through, git walks UP exactly as it does for an absent one, and the
  // parent's status is believed at rc 0. Only `-f` separates them, and it costs
  // nothing — `git worktree add` always writes .git as a regular file, so no
  // healthy linked worktree is refused by it.
  //
  // Left to `worktree remove` this ends the way the absent case does: a `halt`
  // exit 2 announcing nothing landed, after the tracker was already asked.
  const r = repo(t);
  writeFileSync(join(r.w, ".gitignore"), ".worktrees/\n");
  git(r.w, "add", ".gitignore");
  git(r.w, "commit", "-q", "-m", "ignore the worktrees dir");
  const c = claim(r.w, 9, "release-ticket");
  writeFileSync(join(c.wt, "precious.txt"), "work that exists nowhere else\n");
  rmSync(join(c.wt, ".git"));
  mkdirSync(join(c.wt, ".git"));
  assert.equal(git(r.w, "status", "--porcelain"), "", "fixture: the leaked answer really is an empty one");

  const { code, json, stderr } = release(r, c);
  assert.equal(code, 2);
  assert.equal(json, null, "refused before any mutation");
  assert.match(stderr, /has no \.git file, so whether it holds uncommitted work is unknown/);
  assert.deepEqual(r.calls(), [], "and the tracker is never asked");
  assert.equal(readFileSync(join(c.wt, "precious.txt"), "utf8"), "work that exists nowhere else\n");
});

test("an unsearchable worktree is not reported as having no .git", (t) => {
  if (EUID0) return t.skip(NO_DENIAL);
  // The .git-linkage guard tests `-e "$wt/.git"`, and -e is false for two
  // different reasons: the file is absent, or $wt is not searchable so the entry
  // cannot be stat'ed at all. Only the first is an absence. Without the `! -x`
  // clause the guard fires here and announces "has no .git" about a worktree
  // whose .git is sitting right there — the same inference from a failed stat
  // that the block above the guard exists to forbid, and it costs git's own
  // "Permission denied" on the way out, since git never runs.
  //
  // 0o644 and not 0o000: the directory must stay stat-able from its parent so
  // that -d is true and the run reaches the linkage guard at all. Only the
  // search bit is dropped, which is exactly what makes -e answer false.
  const r = repo(t);
  const c = claim(r.w, 9, "release-ticket");
  writeFileSync(join(c.wt, "precious.txt"), "work that exists nowhere else\n");

  chmodSync(c.wt, 0o644);
  const { code, json, stderr } = release(r, c);
  // Restored before the first assert, for the reason "a worktree the script may
  // not look at is unknown, never a release" gives: the `precious.txt` read
  // below is inside this directory and needs the search bit back.
  chmodSync(c.wt, 0o755);

  assert.equal(code, 2);
  assert.equal(json, null);
  // The negative is the whole point, so it is pinned even though "a worktree the
  // script may not look at is unknown, never a release" deliberately declines to
  // pin wording on a permission path: refusing is not in question here — both
  // versions refuse — and the only thing separating this fix from the bug it
  // replaces is WHICH refusal it is.
  assert.doesNotMatch(stderr, /has no \.git/, "never an absence nothing established");
  // The positive half. Excluding one wrong wording left every OTHER wrong
  // wording green: the linkage block below the guard was added ungated, so
  // `cd "$wt"` fired first and this path died with "cannot resolve $wt" — the
  // script's own invention — while the assert above still passed. That block
  // now opens with `git rev-parse`, which ungated would die with its own
  // "cannot read the git repository" instead. Pinning WHICH die fires is what
  // makes the `-f` gate on that block load-bearing, and it is the only
  // assertion that fails if the gate is removed again.
  assert.match(stderr, /cannot read the status of/, "git's own denial, not one this script invented");
  assert.deepEqual(r.calls(), [], "and the tracker is never asked");
  assert.equal(readFileSync(join(c.wt, "precious.txt"), "utf8"), "work that exists nowhere else\n");
});

test("a worktree the script may not look at is unknown, never a release", (t) => {
  if (EUID0) return t.skip(NO_DENIAL);
  // -d is false for a directory we are not permitted to stat as surely as for
  // one that is gone, and git cannot separate them either: it marks both
  // `prunable` and `worktree remove` ACCEPTS a prunable entry, so the delete
  // cannot recompute what this guard gets wrong. Read as "gone", this released
  // the claim outright — branch deleted, label dropped, exit 0 — with the
  // member's uncommitted work still sitting on disk, unregistered and with no
  // branch left pointing at it.
  const r = repo(t);
  const c = claim(r.w, 9, "release-ticket");
  writeFileSync(join(c.wt, "precious.txt"), "work that exists nowhere else\n");
  const parent = join(r.w, ".worktrees");

  chmodSync(parent, 0o000);
  const { code } = release(r, c);
  // Restored before the first assert, or `artefacts`'s `existsSync(c.wt)` reads
  // through a directory it still may not search, and "nothing may be touched"
  // fails over work that is sitting right there (measured).
  chmodSync(parent, 0o755);

  // The property, not this script's wording for it: the pre-fix code refused
  // here too, by a different route, and a case that pins the message would
  // call that safe version broken.
  assert.equal(code, 2);
  assert.deepEqual(artefacts(r, c), { dir: true, worktree: true, branch: true }, "nothing may be touched");
  assert.equal(readFileSync(join(c.wt, "precious.txt"), "utf8"), "work that exists nowhere else\n");
  assert.deepEqual(r.calls(), [], "and the tracker is never asked");
});

test("the whole .worktrees directory deleted by hand still releases", (t) => {
  // `rm -rf .worktrees` is how this usually happens, and it takes the parent
  // along with the child. Establishing absence one level up finds no parent
  // either and calls that unknown — which puts the case above straight back on
  // the permanent exit 2 this script was fixed to stop producing.
  const r = repo(t);
  const c = claim(r.w, 9, "release-ticket");
  rmSync(join(r.w, ".worktrees"), { recursive: true, force: true });

  const { code, json } = release(r, c);
  assert.equal(code, 0, "the parent going too does not make the child unanswerable");
  assert.deepEqual(json.blockers, []);
  assert.equal(json.released, true);
});

test("a worktree with no surviving ancestor below / still releases, never a permanent refusal (#178)", (t) => {
  // One rung past the case above: there the parent went too and the walk found
  // the repo root; here nothing below `/` survives at all. The walk ended on ""
  // rather than `/`, so `[ -x "" ]` was false, `gone` answered unknown, and this
  // guard died — "cannot tell whether ... exists", exit 2, forever, with the
  // label and the branch standing and the in-flight probe still reading the
  // ticket as taken. `/` is searchable and the path is provably absent, so
  // there is nothing here to protect and nothing to be unsure about.
  const r = repo(t);
  const c = claim(r.w, 9, "release-ticket");
  const dest = relocate(r.w, c.wt, "/nonexistent-top-level-178/wt");

  const { code, json, stderr } = release(r, c);
  // The guard's own marker, not just the exit code: a later refusal would
  // reproduce exit 2 with no JSON just as well, and asserting the pair alone
  // would pass with this guard still dying.
  assert.doesNotMatch(stderr, /cannot tell whether/, "an absent path with a searchable root is not an unknown one");
  assert.equal(code, 0);
  assert.deepEqual(json.blockers, []);
  assert.equal(json.released, true);
  assert.equal(json.worktree, dest, "the payload names the path git listed, not the one claim-ticket.sh would have written");
  // Reaching the delete is the half exit 0 alone does not prove. The guard
  // died BEFORE it, so a fix that merely downgraded that `die` to a warning
  // would exit 0 here too, with the stale registration still standing and the
  // claim reported released — the same false success from the other side.
  assert.ok(
    !git(r.w, "worktree", "list", "--porcelain").split("\n").includes(`worktree ${dest}`),
    "the registration must actually be gone, not merely un-refused",
  );
});

test("an unreadable worktree registry is unknown, never a release", (t) => {
  if (EUID0) return t.skip(NO_DENIAL);
  // `.git/worktrees` is a different directory from `.worktrees` above — git's
  // own admin dir, one subdir per linked worktree, which `worktree list
  // --porcelain` reads to produce its listing. Unreadable, git does not error:
  // it drops every entry it cannot read and still exits 0 (verified, git
  // 2.50.1), so `wt` and `stray` both come back empty for a claim that plainly
  // has one — the exact fail-open #84 exists to close.
  const r = repo(t);
  const c = claim(r.w, 9, "release-ticket");
  const wtroot = join(r.w, ".git", "worktrees");

  // 0o000 is the realistic fault. 0o400 is what tells the guard's `&&` from an
  // `||`: read-without-execute satisfies one half, and under `||` the guard
  // would pass — 0o000 alone zeroes both bits at once and cannot distinguish
  // them. The count check downstream does not cover this: with the registry
  // unreadable its glob finds nothing, so zero-on-disk AGREES with the empty
  // listing git returns for the same reason, and only this guard is left.
  for (const mode of [0o000, 0o400]) {
    chmodSync(wtroot, mode);
    const { code, json, stderr } = release(r, c);
    // Restored before the first assert — `artefacts` below runs `worktree list`
    // itself, and would read this claim's worktree as absent while the registry
    // is still unreadable.
    chmodSync(wtroot, 0o755);

    const at = `mode 0o${mode.toString(8).padStart(3, "0")}`;
    assert.equal(code, 2, at);
    assert.equal(json, null, `refused before any mutation, ${at}`);
    assert.match(stderr, /worktree registry .* could not be read/, at);
    assert.deepEqual(r.calls(), [], `and the tracker is never asked, ${at}`);
    assert.deepEqual(artefacts(r, c), { dir: true, worktree: true, branch: true }, `nothing may be touched, ${at}`);
  }
});

test("an entry git cannot read INSIDE is unknown too, not just an unreadable entry", (t) => {
  if (EUID0) return t.skip(NO_DENIAL);
  // #84 itself, and the case a permission test on the entry cannot reach:
  // naming an entry needs read+execute on the PARENT only, so this claim's
  // entry directory stays readable, executable and `ls`-able while the
  // `gitdir` file git opens inside it does not. `worktree list --porcelain`
  // drops the worktree and still exits 0 (verified, git 2.50.1) — so `wt` and
  // `stray` come back empty for a claim that has one, the branch is deleted as
  // unclaimed, and the member's uncommitted work is orphaned on disk.
  //
  // Which file git needs is git's business and changes between versions, so
  // the check does not guess: it counts entries on disk against the listing.
  const r = repo(t);
  const c = claim(r.w, 9, "release-ticket");
  const gitdir = join(r.w, ".git", "worktrees", `9-release-ticket`, "gitdir");

  chmodSync(gitdir, 0o000);
  const { code, json, stderr } = release(r, c);
  // Restored before the first assert — `artefacts` below runs `worktree list`
  // itself, and would read this claim's own worktree as absent while git still
  // cannot open the file.
  chmodSync(gitdir, 0o644);

  assert.equal(code, 2);
  assert.equal(json, null, "refused before any mutation");
  assert.match(stderr, /git listed 0 worktrees for 1 registry entries/);
  assert.deepEqual(r.calls(), [], "and the tracker is never asked");
  assert.deepEqual(artefacts(r, c), { dir: true, worktree: true, branch: true }, "nothing may be touched");
});

test("the euid-0 guard does not fire on a normal run, and the modes it guards really deny (#184)", (t) => {
  // The guard above is by construction unreachable wherever this suite actually
  // runs, so a green suite says nothing about it. What a green suite CAN say is
  // the half that matters here: that the guard is not firing, and that the modes
  // the EUID0 fixtures chmod really do deny when it does not. A guard that
  // fired unconditionally would turn every one of them into a skip with nothing
  // failing — indistinguishable, in the summary, from that many tests passing.
  if (process.geteuid?.() === 0) return t.skip(NO_DENIAL);
  assert.equal(EUID0, false, "a guard that fires here voids every permission fixture in this file, silently");

  const dir = mkdtempSync(join(tmpdir(), "release-ticket-euid-"));
  t.after(() => {
    chmodSync(dir, 0o755);
    rmSync(dir, { recursive: true, force: true });
  });
  writeFileSync(join(dir, "f"), "x");
  const read = () => readFileSync(join(dir, "f"), "utf8");

  chmodSync(dir, 0o000);
  assert.throws(read, { code: "EACCES" }, "an 0o000 DIRECTORY must deny the search — the EUID0 fixtures that chmod a DIRECTORY 0o000 rest on it");
  // 0o400 and 0o644 both drop the search bit while leaving the read -- the
  // asymmetry 0o000 cannot express, because it zeroes both bits at once. Each
  // mode is here for its own fixture: 0o400 is what lets `an unreadable
  // worktree registry is unknown, never a release` tell its guard's `&&` from
  // an `||`, and 0o644 is what `an unsearchable worktree is not reported as
  // having no .git` chmods its worktree to, keeping the directory stat-able
  // from its parent while -e on the .git inside it answers false. No other
  // `chmodSync(..., 0o644)` in this file is a further consumer: every one of
  // them RESTORES a FILE after that fixture's own 0o000 denial, and a file has
  // no search bit to drop.
  for (const mode of [0o400, 0o644]) {
    const at = `mode 0o${mode.toString(8).padStart(3, "0")}`;
    chmodSync(dir, mode);
    assert.throws(read, { code: "EACCES" }, `the search must be denied, ${at}`);
    assert.deepEqual(readdirSync(dir), ["f"], `while the read is still granted, ${at}`);
  }

  // Every fixture that chmods a FILE 0o000 rests on this assert rather than the
  // one above: a file's denial is its own read, which is a different
  // precondition from the 0o000-DIRECTORY fixtures' denied search.
  chmodSync(dir, 0o755);
  chmodSync(join(dir, "f"), 0o000);
  assert.throws(read, { code: "EACCES" }, "an 0o000 FILE must deny its own read");
});

test("repo()'s teardown deletes a root a fixture left unsearchable (#184)", (t) => {
  if (EUID0) return t.skip(NO_DENIAL);
  // The shape this pins cannot be reproduced by letting a test body throw: when
  // the BODY throws first — `release()` on a malformed payload, the very case
  // the restore-before-delete exists for — node reports only that error and
  // drops the teardown's ENOTEMPTY on the floor (measured), so the leak is
  // silent and no assertion anywhere can see it. `repo()` reaches the runner
  // only through `t.after`, so a stand-in `t` collects that teardown and runs
  // it here, in the body, where its effect IS assertable. Without the
  // `chmod -R u+rwX`, the `rmSync` below throws and this case is the one that
  // goes red.
  const afters = [];
  const r = repo({ after: (fn) => afters.push(fn) });
  const root = dirname(r.w);
  // Belt and braces: the stand-in's teardown is what is under test, so it must
  // not also be this case's only cleanup.
  t.after(() => {
    spawnSync("chmod", ["-R", "u+rwX", root]);
    rmSync(root, { recursive: true, force: true });
  });

  chmodSync(join(r.w, ".git"), 0o000);
  for (const after of afters) after();
  assert.equal(existsSync(root), false, "the temp root must not survive an unrestored chmod");
});

test("something that is not a registry entry is not counted as a dropped worktree", (t) => {
  // The count above globs the registry directory, so it sees whatever is in
  // there — and anything that is not a directory is not a worktree
  // registration. Counted, it would outnumber the listing and refuse every
  // release of every ticket with an "incomplete listing" naming a file that
  // reads fine — until someone works out that `git worktree prune` deletes it.
  const r = repo(t);
  const c = claim(r.w, 9, "release-ticket");
  writeFileSync(join(r.w, ".git", "worktrees", "stray-note"), "not a worktree\n");

  const { code, json } = release(r, c);
  assert.equal(code, 0);
  assert.deepEqual(json.blockers, []);
  assert.equal(json.released, true);
});

test("a stray DIRECTORY in the registry is not a worktree git failed to report (#395)", (t) => {
  // The case above covers a stray *file*, which the `-d` test skipped anyway —
  // which is exactly why the directory case shipped green. A stray *directory*
  // is the one that bites: git ignores it, a `-d`-only count sees it, and the
  // mismatch then turns EVERY release of every ticket in that repo into a hard
  // refusal until a human notices. One `mkdir` under `.git/worktrees` is all it
  // takes (measured, git 2.50.1: git lists 2, the bare `-d` count said 2
  // registered against 1 linked).
  const r = repo(t);
  const c = claim(r.w, 9, "release-ticket");
  mkdirSync(join(r.w, ".git", "worktrees", "stray-dir"), { recursive: true });

  const { code, json } = release(r, c);
  assert.equal(code, 0);
  assert.deepEqual(json.blockers, []);
  assert.equal(json.released, true);
});

test("a registry entry git cannot even open is unknown, not a stray to skip (#395)", (t) => {
  if (EUID0) return t.skip(NO_DENIAL);
  // The other half of that skip, and why the skip reads `ls`'s STATUS rather
  // than only its output: an entry chmod'd 000 answers "empty" to precisely the
  // same `ls -A` test a stray directory does. But git DROPS this one (measured:
  // listed 1, so linked 0), so skipping it as "not git's" would make the count
  // agree and release a claim whose checkout is still on disk — the wrong
  // "free" this whole check exists to rule out, reintroduced one layer in.
  const r = repo(t);
  const c = claim(r.w, 9, "release-ticket");
  const entry = join(r.w, ".git", "worktrees", "9-release-ticket");

  chmodSync(entry, 0o000);
  const { code, json, stderr } = release(r, c);
  // Restored before the first assert — `artefacts` below runs `worktree list`
  // itself and would otherwise read this claim's worktree as absent.
  chmodSync(entry, 0o755);

  assert.equal(code, 2, "a dropped entry is unanswerable, never the exit 0 that releases");
  assert.equal(json, null, "refused before any mutation");
  assert.match(stderr, /git listed 0 worktrees for 1 registry entries/);
  assert.deepEqual(r.calls(), [], "and the tracker is never asked");
  assert.deepEqual(artefacts(r, c), { dir: true, worktree: true, branch: true }, "nothing may be touched");
});

test("an entry that is searchable but UNREADABLE is unknown too, not an empty stray (#395)", (t) => {
  if (EUID0) return t.skip(NO_DENIAL);
  // The half an `-x` test cannot reach, and the one that costs a member their
  // work: 0111 is searchable, so `-x` passes it, but it is not readable, so
  // `ls -A` fails EACCES and — its stderr discarded — prints exactly what an
  // empty stray `mkdir` prints. Skip on the OUTPUT alone and this entry is
  // let through as "not git's"; git drops it too (the `gitdir` inside is
  // unreadable), the counts AGREE at 0, and no refusal fires. Both anomalies
  // together is what makes this the dangerous one — they cancel, where either
  // alone disagrees in the safe direction.
  //
  // What that costs then depends on where the checkout is, and this fixture
  // deliberately pins the CHEAP half: the checkout sits at its canonical path,
  // so the orphan probe reconstructs it and blocks at exit 1 — refused, but
  // naming an orphan instead of the entry nobody could read, and the ticket
  // stays stuck. The expensive half needs the checkout somewhere else, which
  // is one `git worktree move`: `wt` and `stray` are both read off git's
  // listing, the one thing the unreadable entry already blinded, and the
  // orphan probe reconstructs one path only. Measured at euid 501 with the
  // checkout moved (its directory name kept, so `stray` WOULD have matched had
  // git listed it): exit 0, `released:true`, `blockers:[]`, branch deleted,
  // `in-progress` dropped, member's uncommitted work still on disk. Both
  // halves are the same skip, so this case is what stands between it and a
  // merge — it was the only case here that caught it.
  const r = repo(t);
  const c = claim(r.w, 9, "release-ticket");
  const entry = join(r.w, ".git", "worktrees", "9-release-ticket");
  const gitdir = join(entry, "gitdir");

  chmodSync(gitdir, 0o000);
  chmodSync(entry, 0o111);
  const { code, json, stderr } = release(r, c);
  // Restored innermost first, before the first assert — `artefacts` below runs
  // `worktree list` itself and would otherwise read this claim's worktree as
  // absent. 0111 keeps the entry searchable, so naming `gitdir` inside it
  // still resolves while the restore runs.
  chmodSync(gitdir, 0o644);
  chmodSync(entry, 0o755);

  assert.equal(code, 2, "an entry we could not read is unanswerable, never the exit 0 that releases");
  assert.equal(json, null, "refused before any mutation");
  assert.match(stderr, /git listed 0 worktrees for 1 registry entries/);
  assert.deepEqual(r.calls(), [], "and the tracker is never asked");
  assert.deepEqual(artefacts(r, c), { dir: true, worktree: true, branch: true }, "nothing may be touched");
});

test("a registry entry whose gitdir is GONE is unknown, not a stray to skip (#395)", (t) => {
  // Why the skip tests EMPTINESS and not the absence of a `gitdir` file — the
  // discriminator #384 shipped first and then replaced, which this copy must
  // not inherit. Git drops an entry whose `gitdir` was deleted (measured:
  // listed 1, linked 0), so keying the skip on that file lets a corrupt entry
  // through as "not git's", the count agrees at 0, and the claim releases while
  // its checkout may still be on disk. An operator's stray `mkdir` is empty;
  // even a corrupt entry still holds git's own files — commondir, HEAD, index,
  // logs, refs — and that is the difference the count can see.
  //
  // No chmod, so no euid-0 guard: this case discriminates as root too.
  const r = repo(t);
  const c = claim(r.w, 9, "release-ticket");
  rmSync(join(r.w, ".git", "worktrees", "9-release-ticket", "gitdir"));

  const { code, json, stderr } = release(r, c);
  assert.equal(code, 2, "a dropped entry is unanswerable, never the exit 0 that releases");
  assert.equal(json, null, "refused before any mutation");
  assert.match(stderr, /git listed 0 worktrees for 1 registry entries/);
  assert.deepEqual(r.calls(), [], "and the tracker is never asked");
});

test("a gitdir-less HUSK left by a failed removal does not refuse the NEXT run (#623)", (t) => {
  // The other end of the case above, and what separates them is what the entry
  // still holds. `git worktree remove` deletes the checkout, then the registry
  // entry — and when only the final rmdir fails (an unwritable `.git/worktrees`)
  // the entry survives EMPTY, its checkout already gone. Measured, git 2.50.1
  // (Apple Git-155), `chmod 555 .git/worktrees`: remove exits 255,
  // `ls -A .git/worktrees/9-rel` prints nothing, the porcelain lists the main
  // checkout alone, `prune --dry-run -v` names the entry removable, and the
  // checkout directory is gone. Three separate git reads agree it is dead, so
  // counting it as a registration is `linked 0` against `registered 1` and kills every
  // LATER release in the repo with no receipt — this ticket's whole complaint.
  //
  // The husk sits beside a live claim rather than being the released claim's
  // own, because the run that CREATES a husk is fine; it is the next one that
  // could not proceed.
  //
  // Built by hand rather than through the chmod that produced the measurement:
  // permission bits are what makes such a fixture leak on failure and go
  // vacuous under euid 0 (#184), and the end state above is the whole of what
  // the count reads.
  //
  // This shares its failing branch with "a registry entry whose gitdir is GONE"
  // above (#395) — both trip the same emptiness-keyed skip. No new discriminator
  // lives here; this pins the #623 scenario specifically, not a new code path.
  //
  // A SECOND live worktree, alongside the one husk, so the skip's two roles —
  // "counted" and "skipped" — land on different numbers of entries (2 live
  // against 1 husk) instead of the 1-against-1 the fixture had before. At
  // 1-against-1 the skip's direction is invisible to the final tally: whichever
  // of the pair it counts, registered and linked still land on 1==1, so an
  // inverted skip (count the husk, drop the live entry) passed this test just
  // as cleanly as the correct one (measured against release-ticket.sh's
  // empty-entry skip flipped from `[ -z "$contents" ]` to `[ -n "$contents" ]`). With one husk
  // against two live entries, the correct skip counts 2 registered against
  // git's 2 linked; the inverted skip counts 1 (the husk) against git's
  // unchanged 2 linked — a mismatch, and a refusal, not a silent pass.
  const r = repo(t);
  const c = claim(r.w, 9, "release-ticket");
  const sibling = claim(r.w, 77, "other-claim");
  const dead = claim(r.w, 7, "earlier-claim");
  const entry = join(r.w, ".git", "worktrees", "7-earlier-claim");
  rmSync(dead.wt, { recursive: true, force: true });
  for (const f of readdirSync(entry)) rmSync(join(entry, f), { recursive: true, force: true });
  assert.deepEqual(readdirSync(entry), [], "fixture: a husk is an entry with nothing left in it");
  assert.ok(
    !git(r.w, "worktree", "list", "--porcelain").includes("7-earlier-claim"),
    "fixture: git must already consider the husk unregistered",
  );
  assert.equal(readdirSync(join(r.w, ".git", "worktrees")).length, 3,
    "fixture: two live entries and one husk really are registered");

  const { code, json, stderr } = release(r, c);
  assert.equal(code, 0, `a husk git itself drops is not an entry git failed to report: ${stderr}`);
  assert.deepEqual(json.blockers, []);
  assert.equal(json.released, true);
});

test("git listing MORE than the registry reports THAT, not an incomplete listing (#395)", (t) => {
  // The mismatch has two directions with opposite causes, and one message
  // cannot serve both. FEWER listed than registered is git dropping an entry it
  // could not read — the fault this check exists to catch. MORE listed than
  // registered is the reverse: the on-disk count is the stale read, a sibling
  // agent's `git worktree add` having landed between the two, which in a
  // parallel fleet is routine. Calling that "the listing is incomplete" sends
  // an operator hunting a permissions fault that is not there.
  //
  // Shimmed rather than raced: git derives its listing FROM the registry, so no
  // real interleaving produces this deterministically.
  const r = repo(t);
  const c = claim(r.w, 9, "release-ticket");
  gitShim(
    r,
    `if [ "$1" = worktree ] && [ "$2" = list ]; then
  '${REAL_GIT}' "$@" || exit $?
  printf 'worktree /nonexistent/landed-between-the-two-reads\\n\\n'
  exit 0
fi`,
  );

  const { code, json, stderr } = release(r, c);
  assert.equal(code, 2);
  assert.equal(json, null, "refused before any mutation");
  assert.match(stderr, /git listed 2 worktrees but only 1 registry entries were counted/);
  assert.match(stderr, /the registry read missed entries git can see/);
  assert.doesNotMatch(stderr, /the listing is incomplete/,
    "the opposite direction's cause must not be reported for this one");
});

/**
 * Shims `git` so that `mutation` runs on the ONE call that reads the worktree
 * listing — after this script's own initial registry count has already run,
 * and before git's own read of the same registry — then hands off to the real
 * binary. Modeled on inflight.test.mjs's own `registryRaceShim` (#694) and
 * still shimmed rather than slept for the same reason: this is the same
 * window inflight.sh measured at ~10ms, and a test that tries to hit it with
 * a sleep is a flake generator.
 *
 * The sentinel keeps it to one shot — release-ticket.sh's own delete calls
 * shell out to git too, and a mutation that kept firing would never let the
 * run converge. Returned so a case can assert it actually fired: a shim that
 * silently stopped matching would turn the case into a test of nothing. A
 * second sentinel, `<fired>.failed`, is stamped if `mutation` itself exits
 * nonzero — firing is necessary but not sufficient evidence a real race was
 * exercised: a mutation that fails after its target path already exists (or
 * after some other partial effect) can still leave that on-disk trace behind
 * with the registry never actually touched, so a case must assert this
 * sentinel's absence alongside any on-disk witness, never the witness alone.
 * (PR #1516 taught inflight.test.mjs's copy this same sentinel; #1533 ported
 * it here, since the two copies had diverged.)
 */
function registryRaceShim(r, mutation) {
  const fired = join(r.w, "..", "bin", "race-fired");
  gitShim(r, `case "$*" in
  "worktree list --porcelain -z")
    if [ ! -e '${fired}' ]; then
      : > '${fired}'
      ${mutation} || : > '${fired}.failed'
    fi ;;
esac`);
  return fired;
}

/**
 * Like `registryRaceShim` above, but for the recount's OWN window rather than
 * the original count/listing gap: `before` runs ahead of the real
 * `worktree list --porcelain -z` call, exactly as `registryRaceShim`'s
 * mutation does, and `after` runs once that call has returned but before
 * anything downstream re-scans the registry — the gap #1408's review found
 * the recount itself opens when only `registered`, not `linked`, is
 * re-taken. One shot, gated the same way: release-ticket.sh's own delete
 * calls shell out to git too, and a shim that kept firing would never let
 * the run converge.
 */
function twoMutationShim(r, before, after) {
  const fired = join(r.w, "..", "bin", "two-mutation-fired");
  gitShim(r, `case "$*" in
  "worktree list --porcelain -z")
    if [ ! -e '${fired}' ]; then
      : > '${fired}'
      ${before}
      '${REAL_GIT}' "$@"
      rc=$?
      ${after}
      exit $rc
    fi ;;
esac`);
  return fired;
}

test("a sibling worktree ADD between the registry count and git's listing is absorbed, not a die (#694)", (t) => {
  // The registry count above and git's own listing taken for `wt_listing` are
  // two reads at two instants, not one atomic read. A sibling agent's
  // `git worktree add` landing in that gap makes the counts disagree with
  // nothing actually wrong — see the recount comment on wt_counts in
  // worktree.sh for the measured rate. Before this ticket that disagreement
  // was fatal on the first read; the recount is what tells this moment from a
  // real drop.
  const r = repo(t);
  const c = claim(r.w, 9, "release-ticket");
  // A path outside the checkout, mirroring inflight.test.mjs's own fixture: a
  // sibling worktree landing anywhere is the race, not one landing in a
  // particular directory.
  const sibling = join(r.w, "..", "sibling-work");
  const fired = registryRaceShim(
    r,
    `'${REAL_GIT}' worktree add -q --detach '${sibling}' HEAD >/dev/null 2>&1`,
  );

  const { code, json, stderr } = release(r, c);
  assert.ok(existsSync(fired), "the shim fired: the mutation really landed in the window");
  assert.equal(existsSync(`${fired}.failed`), false,
    "the shim's add actually exited zero, otherwise no real race was exercised");
  assert.equal(code, 0, `a concurrent add must not abort a releasable claim: ${stderr}`);
  assert.doesNotMatch(stderr, /registry entries/, "no mismatch is reported at all — the recount absorbed it");
  assert.equal(json.released, true);
  assert.deepEqual(artefacts(r, c), { dir: false, worktree: false, branch: false });
  assert.equal(existsSync(sibling), true, "the sibling the race added is untouched — the release names one claim");
});

test("a sibling worktree REMOVE between the registry count and git's listing is absorbed, not a die (#694)", (t) => {
  // The other direction, and the one that looks like the real fault: git
  // lists FEWER worktrees than the registry count, exactly the shape of an
  // entry git silently dropped because it could not read it. The recount is
  // what tells a worktree that is merely gone (a real removal landed in the
  // window) from one that is unreadable (a real, standing corruption) —
  // "an entry git cannot read INSIDE is unknown too, not just an unreadable
  // entry" above pins that the second kind still refuses even after the
  // recount.
  const r = repo(t);
  const c = claim(r.w, 9, "release-ticket");
  const sibling = claim(r.w, 77, "other-claim");
  const fired = registryRaceShim(
    r,
    `'${REAL_GIT}' worktree remove --force '${sibling.wt}' >/dev/null 2>&1`,
  );

  const { code, json, stderr } = release(r, c);
  assert.ok(existsSync(fired), "the shim fired: the mutation really landed in the window");
  assert.equal(existsSync(`${fired}.failed`), false,
    "the shim's remove actually exited zero, otherwise no real race was exercised");
  assert.equal(existsSync(sibling.wt), false,
    "the shim's mutation actually removed the sibling -- otherwise no real race was exercised");
  assert.equal(code, 0, `a concurrent remove must not abort a releasable claim: ${stderr}`);
  assert.doesNotMatch(stderr, /registry entries/, "no mismatch is reported at all — the recount absorbed it");
  assert.equal(json.released, true);
  assert.deepEqual(artefacts(r, c), { dir: false, worktree: false, branch: false });
});

test("a SECOND mutation inside the recount's own window still names the correct direction, add then add (#1408)", (t) => {
  // The review that caught this: refreshing only `registered` on recount
  // leaves `linked` pinned to the FIRST `wt_listing` call. A second sibling
  // `git worktree add` landing after that call returns but before the
  // (then registered-only) recount re-scanned the registry inflated
  // `registered` alone, flipping which branch fired below and reporting
  // "the listing is incomplete" — a fault message — for what is really two
  // ordinary concurrent adds. Fixed: the recount re-takes `linked` too, so
  // both counts settle on the same, now-consistent state and neither
  // branch fires at all.
  const r = repo(t);
  const c = claim(r.w, 9, "release-ticket");
  const siblingA = join(r.w, "..", "sibling-a");
  const siblingB = join(r.w, "..", "sibling-b");
  const fired = twoMutationShim(
    r,
    `'${REAL_GIT}' worktree add -q --detach '${siblingA}' HEAD >/dev/null 2>&1`,
    `'${REAL_GIT}' worktree add -q --detach '${siblingB}' HEAD >/dev/null 2>&1`,
  );

  const { code, json, stderr } = release(r, c);
  assert.ok(existsSync(fired), "the shim fired: both mutations really landed");
  assert.equal(existsSync(siblingA), true, "fixture: the first add really landed before git's listing");
  assert.equal(existsSync(siblingB), true, "fixture: the second add really landed inside the recount's window");
  assert.equal(code, 0, `two concurrent adds must not abort a releasable claim: ${stderr}`);
  assert.doesNotMatch(stderr, /the listing is incomplete/,
    "the wrong direction must never be reported for two benign adds");
  assert.doesNotMatch(stderr, /registry entries/, "no mismatch is reported at all — the recount absorbed both");
  assert.equal(json.released, true);
});

test("a SECOND mutation inside the recount's own window still names the correct direction, remove then add (#1408)", (t) => {
  // Same window, the opposite-looking mutation first: a pre-existing sibling
  // REMOVED before git's own listing runs, then a different sibling ADDED
  // after it returns. Order does not matter to the fix — whichever mutation
  // lands where, the recount's fresh `linked` and fresh `registered`
  // describe the same settled instant and agree.
  const r = repo(t);
  const c = claim(r.w, 9, "release-ticket");
  const pre = claim(r.w, 77, "other-claim");
  const siblingB = join(r.w, "..", "sibling-b");
  const fired = twoMutationShim(
    r,
    `'${REAL_GIT}' worktree remove --force '${pre.wt}' >/dev/null 2>&1`,
    `'${REAL_GIT}' worktree add -q --detach '${siblingB}' HEAD >/dev/null 2>&1`,
  );

  const { code, json, stderr } = release(r, c);
  assert.ok(existsSync(fired), "the shim fired: both mutations really landed");
  assert.equal(existsSync(pre.wt), false, "fixture: the remove really landed before git's listing");
  assert.equal(existsSync(siblingB), true, "fixture: the add really landed inside the recount's window");
  assert.equal(code, 0, `a remove and an add straddling the recount must not abort a releasable claim: ${stderr}`);
  assert.doesNotMatch(stderr, /the listing is incomplete/,
    "the wrong direction must never be reported when both mutations are benign");
  assert.doesNotMatch(stderr, /registry entries/, "no mismatch is reported at all — the recount absorbed both");
  assert.equal(json.released, true);
});

// Known gap, not closed here: the two tests above cover a benign race ALONE —
// two mutations, neither a real fault. A standing corruption (an unreadable
// registry entry, say) landing ALONGSIDE a concurrent benign race in the same
// recount window is not exercised by any case in this file. #1408's review
// flagged it as pre-existing (the single-mutation cases above already predate
// this ticket) rather than introduced by the fix above, so it is noted here
// rather than covered: a combined fixture would need a standing-corruption
// setup (see "an entry git cannot read INSIDE is unknown too" above) driven
// through `twoMutationShim` at the same time, and nothing today asserts that
// combination still refuses for the right reason.

/**
 * Like `twoMutationShim` above, but for the recount's OWN internal window:
 * the gap between the recount's registry count and its listing (#1424,
 * deferred from #1408's own review). `mutationA` fires ahead of
 * the FIRST `worktree list --porcelain -z` call, mirroring
 * `registryRaceShim`'s own single mutation — it is what puts `linked` and
 * `registered` out of agreement in the first place, since without it there is
 * nothing for the recount below to even attempt. `mutationB` fires ahead of
 * the SECOND `worktree list --porcelain -z` call: the one inside the
 * recount's own listing, reached only after the recount's registry count
 * has already re-scanned. Landing there is landing
 * precisely in the gap #1424 names — narrower than `twoMutationShim`'s own,
 * since nothing shells out to another process between those two calls. Two
 * shots, gated independently the same way `twoMutationShim` gates its one:
 * release-ticket.sh's own delete calls shell out to git too, and a shim that
 * kept firing on every later listing would never let the run converge.
 */
function threeMutationShim(r, mutationA, mutationB) {
  const firedA = join(r.w, "..", "bin", "three-mutation-fired-a");
  const firedB = join(r.w, "..", "bin", "three-mutation-fired-b");
  gitShim(
    r,
    `case "$*" in
  "worktree list --porcelain -z")
    if [ ! -e '${firedA}' ]; then
      : > '${firedA}'
      ${mutationA}
    elif [ ! -e '${firedB}' ]; then
      : > '${firedB}'
      ${mutationB}
    fi ;;
esac`,
  );
  return { firedA, firedB };
}

test("a THIRD mutation inside the recount's OWN window still converges, add then add then add (#1424)", (t) => {
  // mutationA creates the initial mismatch (the #694 window, same shape as
  // registryRaceShim's own); mutationB lands inside the recount's own gap
  // between the registry count and the listing — the #1424 window this ticket
  // names, narrower than the one #1408 closed. Before the bounded retry loop
  // this landed, this reproduced the wrong-direction "registry read missed
  // entries" die for what is really three ordinary concurrent adds; the
  // loop's second pass now converges on the fully-settled state instead.
  const r = repo(t);
  const c = claim(r.w, 9, "release-ticket");
  const siblingA = join(r.w, "..", "sibling-a-three");
  const siblingB = join(r.w, "..", "sibling-b-three");
  const { firedA, firedB } = threeMutationShim(
    r,
    `'${REAL_GIT}' worktree add -q --detach '${siblingA}' HEAD >/dev/null 2>&1`,
    `'${REAL_GIT}' worktree add -q --detach '${siblingB}' HEAD >/dev/null 2>&1`,
  );

  const { code, json, stderr } = release(r, c);
  assert.ok(existsSync(firedA), "the shim fired: the first mutation really landed");
  assert.ok(existsSync(firedB), "the shim fired: the second mutation really landed inside the recount's own gap");
  assert.equal(existsSync(siblingA), true, "fixture: the first add really landed");
  assert.equal(existsSync(siblingB), true, "fixture: the second add really landed inside the recount's own window");
  assert.equal(code, 0, `three concurrent adds straddling both windows must not abort a releasable claim: ${stderr}`);
  assert.doesNotMatch(stderr, /the listing is incomplete/,
    "the wrong direction must never be reported for three benign adds");
  assert.doesNotMatch(stderr, /registry entries/, "no mismatch is reported at all — the second recount pass absorbed it");
  assert.equal(json.released, true);
});

test("a THIRD mutation inside the recount's OWN window still converges, remove then add then add (#1424)", (t) => {
  // Same two windows, the opposite-looking mutation first: a pre-existing
  // sibling REMOVED to create the initial mismatch, then a different sibling
  // ADDED inside the recount's own gap. Mirrors the #1408 pair's own
  // remove-then-add case one window in.
  const r = repo(t);
  const c = claim(r.w, 9, "release-ticket");
  const pre = claim(r.w, 77, "other-claim");
  const siblingB = join(r.w, "..", "sibling-b-three-mix");
  const { firedA, firedB } = threeMutationShim(
    r,
    `'${REAL_GIT}' worktree remove --force '${pre.wt}' >/dev/null 2>&1`,
    `'${REAL_GIT}' worktree add -q --detach '${siblingB}' HEAD >/dev/null 2>&1`,
  );

  const { code, json, stderr } = release(r, c);
  assert.ok(existsSync(firedA), "the shim fired: the remove really landed");
  assert.ok(existsSync(firedB), "the shim fired: the add really landed inside the recount's own gap");
  assert.equal(existsSync(pre.wt), false, "fixture: the remove really landed");
  assert.equal(existsSync(siblingB), true, "fixture: the add really landed inside the recount's own window");
  assert.equal(code, 0, `a remove and an add straddling both windows must not abort a releasable claim: ${stderr}`);
  assert.doesNotMatch(stderr, /the listing is incomplete/,
    "the wrong direction must never be reported when every mutation is benign");
  assert.doesNotMatch(stderr, /registry entries/, "no mismatch is reported at all — the second recount pass absorbed it");
  assert.equal(json.released, true);
});

test("a worktree COUNT that could not run refuses, never a bogus tally (#395)", (t) => {
  // The counter is a stage like any other. It used to be
  // `grep -c '^worktree ' || true`, and that `|| true` was not optional:
  // `grep -c` exits 1 on zero matches, which is legitimate. But it absorbed a
  // grep that could not RUN just as happily, leaving the count empty,
  // `$((listed - 1))` at -1 (measured), and the die blaming `git worktree list`
  // for a tally no listing can produce. One awk, whose program contains no
  // `exit`, needs no such case absorbed — so the status is the counter's own.
  //
  // Selected by a substring of the awk PROGRAM, never by counting invocations:
  // `{c++}` appears in exactly one awk in this script, and the others read the
  // same listing right after.
  const r = repo(t);
  const c = claim(r.w, 9, "release-ticket");
  const realAwk = execFileSync("/bin/sh", ["-c", "command -v awk"], { encoding: "utf8" }).trim();
  writeExecStub(
    join(r.w, "..", "bin", "awk"),
    `#!/bin/sh\ncase "$*" in *'{c++}'*) exit 1 ;; esac\nexec '${realAwk}' "$@"\n`,
  );

  const { code, json, stderr } = release(r, c);
  assert.equal(code, 2, "unanswerable is exit 2, not the exit 0 that releases");
  assert.equal(json, null, "refused before any mutation");
  assert.match(stderr, /^release-ticket: could not count the worktrees git listed$/m);
  assert.doesNotMatch(stderr, /-1 worktrees/,
    "a counter that could not run never reports a count at all");
  assert.deepEqual(r.calls(), [], "and the tracker is never asked");
});

test("an EMPTY but successful listing refuses without ever printing -1 worktrees (#699)", (t) => {
  // The second route to the tally the test above pins out. #395's `|| die`
  // closes only the awk that could not RUN; an awk that ran over nothing exits
  // 0 printing `0`, the guard cannot fire, and `$((0 - 1))` walks into the
  // mismatch report as "git listed -1 worktrees" — the count no listing can
  // produce, which is exactly what that guard exists to keep off an operator's
  // screen.
  //
  // Shimmed at the listing rather than at awk, because it is awk SUCCEEDING
  // that makes this route distinct: an awk shim reproduces #395's case, not
  // this one. Real `git worktree list --porcelain` always prints the main
  // worktree, so no unshimmed repo reaches here.
  const r = repo(t);
  const c = claim(r.w, 9, "release-ticket");
  gitShim(r, `case "$*" in "worktree list --porcelain -z") exit 0 ;; esac`);

  const { code, json, stderr } = release(r, c);
  assert.equal(code, 2, "a listing that cannot be trusted is exit 2, not the exit 0 that releases");
  assert.equal(json, null, "refused before any mutation");
  assert.match(stderr, /^release-ticket: git listed no worktrees at all/m);
  assert.match(stderr, /not even the main checkout/);
  assert.doesNotMatch(stderr, /-1 worktrees/,
    "the whole point: no branch below may report a negative tally");
  assert.doesNotMatch(stderr, /the listing is incomplete/,
    "and not the mismatch message either — nothing was compared");
  assert.deepEqual(r.calls(), [], "and the tracker is never asked");
});

test("a repo whose ONLY worktree is the main checkout still releases (#699)", (t) => {
  // The boundary the #699 guard must not swallow, and the reason it is `-ge 1`
  // rather than `-gt 1`. `listed=1` is the main checkout by itself: `linked=0`
  // against `registered=0`, the ordinary shape of a claim whose worktree was
  // already removed and pruned. A guard written one off would refuse this and
  // take most releases in this repo with it. Reds under `-gt 1` (measured).
  const r = repo(t);
  const c = claim(r.w, 9, "release-ticket");
  git(r.w, "worktree", "remove", c.wt);
  git(r.w, "worktree", "prune");
  // The prune takes the registry DIRECTORY with the last entry, so `readdirSync`
  // here would throw ENOENT rather than report the emptiness it is asserting.
  assert.equal(existsSync(join(r.w, ".git", "worktrees")), false,
    "fixture: no registry entries left at all — registered=0");
  assert.equal(
    git(r.w, "worktree", "list", "--porcelain").split("\n").filter((l) => l.startsWith("worktree ")).length,
    1,
    "fixture: git lists exactly the main checkout — listed=1, linked=0",
  );

  const { code, json, stderr } = release(r, c);
  assert.equal(code, 0, `no linked worktrees is the normal case, not a broken listing: ${stderr}`);
  assert.deepEqual(json.blockers, []);
  assert.equal(json.released, true);
});

test("a healthy repo with a second live worktree still releases (#395)", (t) => {
  // The acceptance case every guard on a refusal path needs: a guard that
  // refuses everything passes every "does it refuse?" test above. Two real
  // linked worktrees, so the arithmetic is exercised at registered=2/linked=2
  // rather than at the trivial 1-against-1 — the only case in this file that
  // does. Not the only case that CATCHES a broken count, and the prose here
  // once said so: dropping the `-1` reds most of this file, and a skip made
  // unconditional reds most of it too, because every fixture with a live
  // worktree walks this arithmetic (measured). The two subtle skips — dropping
  // the read check, or keying on `gitdir` — this case does not catch at all;
  // the permission fixtures above are the only ones that do.
  const r = repo(t);
  const c = claim(r.w, 9, "release-ticket");
  const sibling = claim(r.w, 77, "other-claim");
  assert.equal(readdirSync(join(r.w, ".git", "worktrees")).length, 2,
    "fixture: two entries really are registered");

  const { code, json, stderr } = release(r, c);
  assert.equal(code, 0, `a healthy repo must still release: ${stderr}`);
  assert.deepEqual(json.blockers, []);
  assert.equal(json.released, true);
  assert.deepEqual(artefacts(r, c), { dir: false, worktree: false, branch: false });
  // The sibling is untouched — the release names one claim, not every worktree.
  assert.equal(existsSync(sibling.wt), true, "the other claim's worktree must survive");
});

test("a claim whose worktree was actually removed and pruned still releases", (t) => {
  // The acceptance case the registry check must not regress, stated against
  // the registry rather than the checkout: `git worktree remove` clears this
  // claim's `.git/worktrees` entry along with the checkout, so once that has
  // happened the branch is genuinely all that is left — not a permission
  // problem in disguise — and the release must still go through.
  const r = repo(t);
  const c = claim(r.w, 9, "release-ticket");
  git(r.w, "worktree", "remove", c.wt);
  assert.equal(
    existsSync(join(r.w, ".git", "worktrees")),
    false,
    "fixture: removing the only worktree clears the registry entirely",
  );

  const { code, json } = release(r, c);
  assert.equal(code, 0);
  assert.deepEqual(json.blockers, []);
  assert.equal(json.released, true);
  assert.deepEqual(artefacts(r, c), { dir: false, worktree: false, branch: false }, "all three are released");
});

test("a quote in the slug cannot produce a payload the caller fails to parse", (t) => {
  // <slug> and <type> reach the JSON, as does git's own stderr, so a single `"`
  // used to emit output that JSON.parse rejects — after the delete, with the
  // exit code still reporting success.
  // A backslash is not a legal ref character, so the quote is the reachable half.
  const r = repo(t);
  const slug = 'a"b';
  git(r.w, "worktree", "add", "-q", join(r.w, ".worktrees", `9-${slug}`), "-b", `fix/9-${slug}`, "origin/main");

  const res = spawnSync("sh", [SCRIPT, "9", slug, "fix"], { cwd: r.w, env: r.env(), encoding: "utf8" });
  const parsed = JSON.parse(res.stdout);
  assert.equal(parsed.branch, `fix/9-${slug}`, "and it round-trips, rather than being stripped");
});

test("a control character in the worktree name cannot produce an unparseable payload", (t) => {
  // git rejects a control character in a ref, so the quote above is the only way
  // in through <slug>-as-branch — but `stray` matches on the DIRECTORY name, and
  // a detached worktree can be called anything the filesystem allows. JSON
  // forbids every character below \040 unescaped, so escaping only `"` and `\`
  // left this emitting output the caller cannot parse.
  const r = repo(t);
  const slug = "ab";
  git(r.w, "worktree", "add", "-q", "--detach", join(r.w, ".worktrees", `9-${slug}`), "origin/main");

  const res = spawnSync("sh", [SCRIPT, "9", slug, "fix"], { cwd: r.w, env: r.env(), encoding: "utf8" });
  const parsed = JSON.parse(res.stdout);
  assert.equal(parsed.branch, "fix/9-a b", "the control character is neutralised, not emitted raw");
  // The blockers carry an em-dash, so the scrub must be byte-safe for UTF-8.
  assert.match(parsed.blockers[0], /—/, "multibyte text must survive the scrub");
});

test("a BS, a tab, a FF, a CR and a DEL in the worktree name round-trip rather than being scrubbed", (t) => {
  // `branch` is `$type/$issue-$slug`, built before any git ref check runs, so
  // the same directory-name route that gets a control byte past the ref rules
  // above gets these three past it too. Unlike the byte in the case above, all
  // three now have somewhere to go: tab and CR have JSON short forms, and DEL
  // (\177) is not a C0 byte at all, so none of the five should reach the
  // space-scrub — and none should be reported as rewritten, since the value
  // the caller gets back IS the name on disk, byte for byte. BS (\010) and FF
  // (\014) are here because RFC 8259 gives them short forms too (\b and \f)
  // and the first version of this fix scrubbed both while its comment claimed
  // no such short form existed.
  const r = repo(t);
  const slug = "a\tb\rc\x7fd\be\ff";
  git(r.w, "worktree", "add", "-q", "--detach", join(r.w, ".worktrees", `9-${slug}`), "origin/main");

  const res = spawnSync("sh", [SCRIPT, "9", slug, "fix"], { cwd: r.w, env: r.env(), encoding: "utf8" });
  const parsed = JSON.parse(res.stdout);
  assert.equal(parsed.branch, `fix/9-${slug}`, "BS, tab, FF, CR and DEL must all survive intact");
  assert.equal(parsed.branchRewritten, false, "escaped or preserved, not replaced — nothing here was rewritten");
});

test("a byte with no JSON short form is replaced in the worktree name and flagged rewritten", (t) => {
  // \013 (VT) rides along because it is the one C0 byte that LOOKS like it has
  // a short form and does not: RFC 8259 lists \b \f \n \r \t and no \v, so
  // narrowing the scrub set to make room for \b and \f must not take VT with
  // it. Unescaped in a JSON string it is a parse error, so JSON.parse below is
  // the discriminator.
  // The case two above already pins that \001 gets neutralised to a space; this
  // pins the other half of #146 — that the payload now says so, so a consumer
  // reading `branch` back cannot mistake the neutralised string for the real
  // name on disk.
  const r = repo(t);
  const slug = "a\x02b\x0bc";
  git(r.w, "worktree", "add", "-q", "--detach", join(r.w, ".worktrees", `9-${slug}`), "origin/main");

  const res = spawnSync("sh", [SCRIPT, "9", slug, "fix"], { cwd: r.w, env: r.env(), encoding: "utf8" });
  const parsed = JSON.parse(res.stdout);
  assert.equal(parsed.branch, "fix/9-a b c", "no short form for \\002 or \\013 — both still neutralised to a space");
  assert.equal(parsed.branchRewritten, true, "and the payload must disclose that it was");
});

test("a tab, a CR and a DEL in the worktree PATH round-trip in the worktree field too", (t) => {
  // The two cases above only reach `branch`: a detached worktree's directory
  // name IS the slug, so a control byte that breaks the ref also breaks the
  // by-branch lookup and `wt` never gets set. `wt` is located by branch, not by
  // path, so a linked worktree on a perfectly ordinary branch can still sit at
  // a path holding these bytes — a real shape, since claim-ticket.sh's own
  // directory name is `<issue>-<slug>` and nothing stops a slug from carrying
  // them apart from convention.
  const r = repo(t);
  const branch = "fix/9-clean";
  const name = "9-a\tb\rc\x7fd";
  const dir = join(r.w, ".worktrees", name);
  git(r.w, "worktree", "add", "-q", dir, "-b", branch, "origin/main");

  const res = spawnSync("sh", [SCRIPT, "9", "clean", "fix"], { cwd: r.w, env: r.env(), encoding: "utf8" });
  const parsed = JSON.parse(res.stdout);
  // Suffix, not the whole path: git resolves symlinks, so a /var tmpdir comes
  // back as /private/var on macOS (measured — same reason the halt-receipt
  // fixture above reads `wt` back from the script rather than building it).
  assert.ok(parsed.worktree.endsWith(join(".worktrees", name)),
    `tab, CR and DEL in the path must all survive intact, got ${parsed.worktree}`);
  assert.equal(parsed.worktreeRewritten, false, "escaped or preserved, not replaced — nothing here was rewritten");
});

test("a byte with no JSON short form in the worktree PATH is replaced and flagged rewritten", (t) => {
  const r = repo(t);
  const branch = "fix/9-clean";
  const name = "9-a\x02b";
  const dir = join(r.w, ".worktrees", name);
  git(r.w, "worktree", "add", "-q", dir, "-b", branch, "origin/main");

  const res = spawnSync("sh", [SCRIPT, "9", "clean", "fix"], { cwd: r.w, env: r.env(), encoding: "utf8" });
  const parsed = JSON.parse(res.stdout);
  assert.ok(parsed.worktree.endsWith(join(".worktrees", name.replace("\x02", " "))),
    `no short form for \\002 — still neutralised to a space, got ${parsed.worktree}`);
  assert.equal(parsed.worktreeRewritten, true, "and the payload must disclose that it was");
});

test("a .git linkage naming another repository's worktree refuses instead of leaking that repo's clean status", (t) => {
  // #135's own repro: a hand-written .git naming a gitdir whose core.worktree is
  // some OTHER directory is a well-formed regular file, so the existence guard
  // above passes, and `git -C "$wt" status --porcelain` then answers about THAT
  // tree at rc 0 — "this claim is clean" derived from a repository the claim
  // never touched, with its own uncommitted files sitting untouched in $wt.
  const r = repo(t);
  const c = claim(r.w, 9, "release-ticket");
  writeFileSync(join(c.wt, "precious.txt"), "work that exists nowhere else\n");
  const other = join(r.w, "..", "other");
  mkdirSync(other);
  git(other, "init", "-q", "-b", "main");
  commit(other, "root", "root\n");
  git(other, "config", "core.worktree", other);
  rmSync(join(c.wt, ".git"));
  writeFileSync(join(c.wt, ".git"), `gitdir: ${join(other, ".git")}\n`);
  assert.equal(
    git(c.wt, "status", "--porcelain"),
    "",
    "fixture: the leaked answer really is an empty one",
  );

  const { code, json, stderr } = release(r, c);
  assert.equal(code, 2);
  assert.equal(json, null, "refused before any mutation, not halted after the delete refused");
  assert.match(stderr, /does not point at .*\/9-release-ticket/, "names the mismatch, not just 'unknown'");
  assert.match(stderr, /whether it holds uncommitted work is unknown/);
  assert.deepEqual(r.calls(), [], "and the tracker is never asked");
  assert.deepEqual(artefacts(r, c), { dir: true, worktree: true, branch: true }, "nothing may be touched");
  assert.equal(readFileSync(join(c.wt, "precious.txt"), "utf8"), "work that exists nowhere else\n");
});

// #2073. The other working-tree shape the linkage guard's comment names —
// `core.worktree` set in the worktree's own `config.worktree` under
// `extensions.worktreeConfig`, the .git file untouched — and its `nl` variant:
// the redirect target is `$wt`'s own canonical path plus one trailing newline
// byte, a real and distinct directory (git accepts the byte as an ordinary path
// character) whose name a bare `$(...)` strips back to `$wt`'s own. The target
// carries a copy of the claim's tracked file, so the dirty check reading it
// answers clean over the work planted in `$wt` — the false clean, not merely a
// false dirty. `b2` is the same redirect at an unrelated name: the control that
// says the fixture redirects at all, so a red `nl` row is the sentinel's alone.
// Mirrors reap.test.mjs's `redirectWorkingTree(..., "nl")` (#2042) and the
// shape no-undo-audit.sh closed first (#2040).
for (const shape of ["b2", "nl"]) {
  for (const apply of [false, true]) {
    test(`a core.worktree redirect (${shape}) is refused by the linkage guard, ${apply ? "--apply" : "dry run"} (#2073)`, (t) => {
      const r = repo(t);
      const c = claim(r.w, 9, "release-ticket");
      const elsewhere = shape === "nl" ? `${realpathSync(c.wt)}\n` : join(r.w, "..", "elsewhere");
      mkdirSync(elsewhere);
      writeFileSync(join(elsewhere, "f.txt"), "root\n");
      git(r.w, "config", "extensions.worktreeConfig", "true");
      git(c.wt, "config", "--worktree", "core.worktree", elsewhere);
      writeFileSync(join(c.wt, "precious.txt"), "work that exists nowhere else\n");
      assert.equal(git(c.wt, "status", "--porcelain", "-uall"), "", `fixture (${shape}): the redirect must hide the planted work from the dirty check`);
      // Untrimmed, unlike `git()`: the `nl` shape's whole point is a byte a trim eats.
      const top = execFileSync("git", ["rev-parse", "--show-toplevel"], { cwd: c.wt, env: ENV, encoding: "utf8" }).slice(0, -1);
      assert.equal(top, shape === "nl" ? elsewhere : realpathSync(elsewhere), `fixture (${shape}): git must answer for the other tree`);
      assert.notEqual(top, realpathSync(c.wt), `fixture (${shape}): and that tree must not be the worktree's own`);

      const { code, json, stderr } = release(r, c, { apply });
      assert.equal(code, 2, stderr);
      assert.equal(json, null, "refused at the linkage guard, before any receipt or mutation");
      assert.match(stderr, /does not point at .*\/9-release-ticket/, "names the mismatch, not just 'unknown'");
      assert.match(stderr, /whether it holds uncommitted work is unknown/);
      assert.deepEqual(r.calls(), [], "and the tracker is never asked");
      assert.deepEqual(artefacts(r, c), { dir: true, worktree: true, branch: true }, "nothing may be touched");
      assert.equal(readFileSync(join(c.wt, "precious.txt"), "utf8"), "work that exists nowhere else\n");
    });
  }
}

test("a healthy worktree reached through a symlinked parent still releases normally", (t) => {
  // The false refusal the widened linkage guard must not introduce: `worktree
  // list --porcelain` echoes the admin file's recorded path verbatim, and that
  // recorded path is legitimately non-canonical once a directory that was a
  // plain dir at `worktree add` time is later replaced by a symlink to its own
  // former self — `.worktrees` moved aside, then symlinked back to where it was.
  // `git rev-parse --show-toplevel` resolves through the symlink and the listed
  // path reaches the same physical place through it (measured), so this must release
  // exactly as it would without the symlink — not the permanent exit 2 this
  // script has already been fixed twice to stop producing.
  const r = repo(t);
  const c = claim(r.w, 9, "release-ticket");
  const worktreesDir = join(r.w, ".worktrees");
  const realDir = join(r.w, ".worktrees-real");
  renameSync(worktreesDir, realDir);
  symlinkSync(realDir, worktreesDir);

  const { code, json } = release(r, c);
  assert.deepEqual(json.blockers, []);
  assert.equal(json.released, true);
  assert.equal(code, 0);
  assert.deepEqual(artefacts(r, c), { dir: false, worktree: false, branch: false });
});

test("a healthy worktree whose path holds an NFD-composed name still releases normally (#2094)", (t) => {
  // The same false refusal as the symlinked parent above, through spelling
  // rather than a symlink: a directory on the worktree's path named `cafe` +
  // U+0301 COMBINING ACUTE ACCENT. Where the filesystem also resolves the
  // precomposed spelling to that directory (APFS), the `core.precomposeunicode`
  // `git clone` writes there makes `worktree list --porcelain` name it
  // precomposed while `--show-toplevel` answers the on-disk NFD bytes — one
  // directory, two byte strings, and a byte compare refused it at exit 2
  // forever, "does not point at" a path printed identically (measured, #2094;
  // reap.sh's copy of the guard, #2072). Where the filesystem does not alias the
  // two (ext4), both answers are the NFD bytes and this is the plain case.
  //
  // The directory is made BEFORE `worktree add`, and made NFD: git precomposes
  // its own argv, so a directory it creates itself is spelled precomposed on
  // disk and the two answers agree byte for byte — no divergence to reach.
  const r = repo(t);
  const onDiskParent = join(r.w, ".worktrees", "cafe\u0301");
  mkdirSync(onDiskParent, { recursive: true });
  const onDisk = join(onDiskParent, "9-release-ticket");
  const branch = "fix/9-release-ticket";
  git(r.w, "worktree", "add", "-q", onDisk, "-b", branch, "origin/main");
  const listed = git(r.w, "worktree", "list", "--porcelain").split("\n").filter((l) => l.startsWith("worktree ")).map((l) => l.slice(9));
  const wt = listed.find((p) => p.normalize("NFC") === realpathSync(onDisk).normalize("NFC"));
  assert.ok(wt, `fixture: git must list the worktree: ${listed}`);
  const toplevel = git(onDisk, "rev-parse", "--show-toplevel");
  assert.equal(toplevel.normalize("NFC"), wt.normalize("NFC"), "fixture: git answers for the worktree itself");
  if (existsSync(onDisk.normalize("NFC"))) {
    assert.notEqual(toplevel, wt, "fixture: a filesystem that aliases the two spellings must list one git does not answer");
  }
  const c = { branch, wt, args: ["9", "release-ticket", "fix"] };

  const dry = release(r, c, { apply: false });
  assert.deepEqual(dry.json?.blockers, [], dry.stderr);
  assert.equal(dry.json.released, true);
  assert.equal(dry.code, 0);

  const { code, json, stderr } = release(r, c);
  assert.deepEqual(json?.blockers, [], stderr);
  assert.equal(json.released, true);
  assert.equal(code, 0);
  assert.deepEqual(artefacts(r, c), { dir: false, worktree: false, branch: false });
  assert.equal(existsSync(onDisk), false, "the NFD-spelled directory itself must be gone");
});

test("an ambient GIT_WORK_TREE does not make the linkage guard blame a healthy worktree (#427)", (t) => {
  // #427: reaches the same class #135 closed above, through the ENVIRONMENT
  // instead of a hand-written .git. `ENV` scrubs GIT_DIR/GIT_WORK_TREE for
  // every fixture in this file (so a poisoned suite run cannot go vacuous on
  // this or any other case) — this is the one fixture that deliberately opts
  // back in, through `release()`'s own `env` override, to exercise the path
  // the scrub otherwise makes unreachable. No change to `ENV` itself, so
  // every other fixture stays scrubbed.
  //
  // GIT_WORK_TREE alone is what reproduces (measured): with it ambient,
  // `git -C "$wt" rev-parse --show-toplevel` answers about the ambient
  // target instead of $wt, pre-fix. GIT_DIR alone does NOT reproduce this —
  // with no GIT_WORK_TREE, the work tree falls back to discovery and lands on
  // $wt regardless (measured) — so GIT_DIR is deliberately left out of this
  // fixture's override: this test's job is to pin the variable that actually
  // causes the misdirection, not the pair. The GIT_DIR half is pinned by the
  // fixture directly below, which cannot use this guard as its detector and
  // measures the cross-repository damage instead.
  //
  // The target need not even be a git repository — measured: git resolves
  // `--show-toplevel` to the raw ambient path regardless — so a plain
  // directory is the whole fixture, not a second repo to maintain.
  const r = repo(t);
  const c = claim(r.w, 9, "release-ticket");
  const elsewhere = join(r.w, "..", "elsewhere");
  mkdirSync(elsewhere);

  const { code, json, stderr } = release(r, c, { env: { GIT_WORK_TREE: elsewhere } });

  // Exit code first, with stderr as the message: pre-fix the script dies before
  // it prints any JSON, so reaching for `json.blockers` first fails with a null
  // deref that names nothing. Measured on the pre-fix tree: `json.blockers`
  // first gives `TypeError: Cannot read properties of null`, while this order
  // gives an AssertionError carrying the script's own refusal — the file's
  // standard at the top, "asserting the blocker it emits, not merely that the
  // script exited non-zero", applied to a `die` that prints no receipt to
  // assert against.
  assert.equal(code, 0, stderr);

  // A healthy, fully-releasable claim releasing cleanly is the proof for both
  // guarded calls at once: `released: true` cannot happen unless the linkage
  // guard passed AND the dirty check that follows it (`git -C "$wt" status
  // --porcelain`, reading the same ambient var) reported the worktree's own,
  // real, clean status rather than an answer about `elsewhere`.
  assert.deepEqual(json.blockers, []);
  assert.equal(json.released, true, "an ambient GIT_WORK_TREE must not make a healthy claim unreleasable");
  assert.deepEqual(artefacts(r, c), { dir: false, worktree: false, branch: false });
});

test("an ambient GIT_DIR does not aim the release at another repository (#427)", (t) => {
  // The other half of `unset GIT_DIR GIT_WORK_TREE`. The case above pins
  // GIT_WORK_TREE through the linkage guard's two `git -C "$wt"` calls; GIT_DIR
  // does not reproduce that misdirection at all (measured, in the script's own
  // comment) — what it retargets is every OTHER git call in the script, none of
  // which carries a `-C`. So this fixture cannot use the guard as its detector
  // and measures the damage instead.
  //
  // A second clone of the same origin, carrying a branch of the claim's exact
  // name, is what makes that damage legible: with only GIT_WORK_TREE unset,
  // discovery follows the ambient GIT_DIR, the script finds the claim's branch
  // name over THERE, and `git update-ref -d` — no `-C` either — deletes it in the
  // wrong repository while reporting `released: true` and leaving this
  // repository's own directory, worktree and branch all standing. Measured:
  // both of the last two assertions go red under that mutation, and either
  // alone would already pin it; the pair is what says the damage is
  // cross-repository rather than merely a missed release.
  const r = repo(t);
  const c = claim(r.w, 9, "release-ticket");
  const other = join(r.w, "..", "other");
  execFileSync("git", ["clone", "-q", join(r.w, "..", "origin.git"), other], { env: ENV });
  git(other, "branch", c.branch);
  const otherBranches = () =>
    git(other, "for-each-ref", "--format=%(refname:short)", "refs/heads").split("\n");
  assert.ok(otherBranches().includes(c.branch), "fixture: the other repo must carry the claim's branch name");

  const { code, json, stderr } = release(r, c, { env: { GIT_DIR: join(other, ".git") } });

  assert.equal(code, 0, stderr);
  assert.deepEqual(json.blockers, []);
  assert.equal(json.released, true, "an ambient GIT_DIR must not make a healthy claim unreleasable");
  assert.deepEqual(artefacts(r, c), { dir: false, worktree: false, branch: false });
  assert.ok(
    otherBranches().includes(c.branch),
    `an ambient GIT_DIR must not reach into another repository's branches: ${otherBranches()}`,
  );
});

// --- #119: the escaping library this script now sources rather than carries.
//
// `.` is a POSIX special builtin, so failing to open its operand aborts a
// non-interactive shell before any `||` on the line can run — measured, /bin/sh
// (macOS bash 3.2), bash 3.2 and `bash --posix` all exit 1 with the guard
// unfired. This script's contract defines 0 and 2 only, so a bare 1 is a code
// no caller knows how to read. Worse, the guard must fire BEFORE anything is
// deleted: an abort partway through the release is the "partially released"
// state `halt` exists to report, and a missing file must never reach it.
test("a missing json.sh is exit 2, before anything is deleted", (t) => {
  const r = repo(t);
  const c = claim(r.w, 5, "thing");
  const lone = mkdtempSync(join(tmpdir(), "release-ticket-nolib-"));
  t.after(() => rmSync(lone, { recursive: true, force: true }));
  copyFileSync(SCRIPT, join(lone, "release-ticket.sh"));

  const res = spawnSync("sh", [join(lone, "release-ticket.sh"), ...c.args, "--apply"], {
    cwd: r.w, env: r.env(), encoding: "utf8",
  });

  assert.equal(res.status, 2,
    "a missing library is a refusal, not a verdict — exit 1 here is `NOT released — blocked`, and a library that merely went missing must not be able to say it");
  assert.match(res.stderr, /json\.sh/, "and it names the file rather than leaving the operator to guess");
  assert.equal(res.stdout, "", "no receipt: nothing was released");
  assert.ok(existsSync(c.wt),
    "and the worktree is still there — the guard fires ahead of every mutation, so this is a clean refusal and not a partial release");
});

// --- #243: the lookups over `git worktree list --porcelain` refuse in the
// script's own voice.
//
// Each awk below is a bare `$(...)` assignment, so an awk that cannot answer
// ends the run through `set -e` carrying awk's diagnostic and nothing else. The
// exit code is right — 2, unanswerable — but a caller grepping stderr for
// `release-ticket:` sees no line at all, and the refusal is indistinguishable
// from an awk that simply had nothing to say.
//
// One shim case per guarded assignment, all four of them: the branch lookup, the
// main checkout's branch, the main checkout's path, and the stray scan. Each
// shim picks its victim by a substring of that program's own text, so the other
// three answer normally and deleting one `|| die` reds the case named after it
// and nothing else (measured). The PREDICATE lookups over the same listing,
// `locked` and `unresolved_head`, are covered in the #454 block at the end of
// this file instead of here: they answer THROUGH awk's exit status, which
// `|| die` cannot separate from a real answer, so their guard is a different
// construct and takes its own cases. The sites are named by construct
// throughout, never by line: they have moved every time this file was touched.
test("a newline in the slug refuses in the script's own voice, not awk's (#243)", (t) => {
  // The trigger the ticket measured, and it needs no shim — but it is BSD awk's
  // behaviour rather than awk's. Measured: one-true-awk 20200816 rejects a
  // newline inside a `-v` assignment, while mawk 1.3.4 and gawk 5.4.1 both
  // accept it. So this case pins the guard on macOS, where fleet members run
  // this script, and NOT on a mawk/gawk CI, where the run walks past the lookup
  // and dies later — still prefixed, so this case still passes, pinning nothing.
  //
  // The bare prefix is asserted deliberately for that reason: tightening it to
  // the guard's own message would turn the vacuous pass into a red on those
  // awks, which is worse, not better. The four LOOKUP cases below carry the pin
  // on every implementation — their shim replaces awk's behaviour instead of
  // depending on it, measured under mawk by stripping each guard in turn.
  //
  // No claim is made first because git will not hold a ref with a newline in
  // it, so there is nothing to release.
  const r = repo(t);
  const { code, out, stderr } = release(r, { args: ["9", "a\nb", "fix"] });

  assert.equal(code, 2, "unanswerable is exit 2");
  assert.match(stderr, /^release-ticket: /m,
    "the caller's grep is for this prefix — awk's own diagnostic alone leaves it with nothing");
  assert.equal(out, "", "no payload on a refusal");
  assert.deepEqual(r.calls(), [], "and the tracker is never asked");
});

test("a worktree LOOKUP that could not run refuses in the script's own voice (#243)", (t) => {
  // The first site, and the one the ticket names first. Reached without going
  // through <slug> at all — awk failing on the listing itself rather than on a
  // `-v` value. That route needs the shim: #243 measured only the newline
  // trigger, and the byte that would otherwise reach these programs as record
  // data is held shut by the script's own `export LC_ALL=C` (#582). Selected by
  // `refs/heads/`, which is this lookup's own `-v b=` and appears in no other
  // awk this script runs.
  const r = repo(t);
  const c = claim(r.w, 9, "release-ticket");
  awkShim(r, "refs/heads/");

  const { code, json, stderr } = release(r, c);
  assert.equal(code, 2, "unanswerable is exit 2, not the exit 0 that releases");
  assert.equal(json, null, "refused before any mutation");
  assert.match(stderr, /^release-ticket: could not scan the worktree listing for \S*9-release-ticket$/m,
    "the script says which lookup could not answer, in the voice its callers grep for");
  assert.deepEqual(artefacts(r, c), { dir: true, worktree: true, branch: true }, "nothing was touched");
  assert.deepEqual(r.calls(), [], "and the tracker is never asked");
});

test("a main-checkout branch LOOKUP that could not run refuses in its own voice (#243)", (t) => {
  // The second site in script order, and one of the two this PR guarded beyond
  // the pair the ticket names — so nothing pinned it until this case. `n==1&&`
  // is this program's own first-worktree test and is the only occurrence in the
  // script (`grep -c`), so the lookup above still answers and only this fails.
  const r = repo(t);
  const c = claim(r.w, 9, "release-ticket");
  awkShim(r, "n==1&&");

  const { code, json, stderr } = release(r, c);
  assert.equal(code, 2, "unanswerable is exit 2, not the exit 0 that releases");
  assert.equal(json, null, "refused before any mutation");
  assert.match(stderr, /^release-ticket: .*main checkout's branch/m,
    "the script says which lookup could not answer, in the voice its callers grep for");
  assert.deepEqual(artefacts(r, c), { dir: true, worktree: true, branch: true }, "nothing was touched");
  assert.deepEqual(r.calls(), [], "and the tracker is never asked");
});

test("a main-checkout path LOOKUP that could not run refuses in its own voice (#243)", (t) => {
  // The third site, the other one guarded beyond the ticket's pair. The marker
  // is this program's whole body: the stray scan's `p=substr($0,10)` and the
  // branch lookup's `w=substr($0,10)` both ASSIGN rather than print, so
  // `print substr($0,10); exit` matches here and nowhere else (`grep -cF`).
  const r = repo(t);
  const c = claim(r.w, 9, "release-ticket");
  awkShim(r, "print substr($0,10); exit");

  const { code, json, stderr } = release(r, c);
  assert.equal(code, 2, "unanswerable is exit 2, not the exit 0 that releases");
  assert.equal(json, null, "refused before any mutation");
  assert.match(stderr, /^release-ticket: .*main checkout's path/m,
    "the script says which lookup could not answer, in the voice its callers grep for");
  assert.deepEqual(artefacts(r, c), { dir: true, worktree: true, branch: true }, "nothing was touched");
  assert.deepEqual(r.calls(), [], "and the tracker is never asked");
});

test("a stray LOOKUP that could not run refuses in the script's own voice (#243)", (t) => {
  // The fourth site, and the second the ticket names. `length(d)` is the stray
  // lookup's own suffix comparison and appears in no other awk here, so the
  // three lookups above still answer and only this one fails — a guard on the
  // first site alone leaves this red.
  const r = repo(t);
  const c = claim(r.w, 9, "release-ticket");
  awkShim(r, "length(d)");

  const { code, json, stderr } = release(r, c);
  assert.equal(code, 2, "unanswerable is exit 2, not the exit 0 that releases");
  assert.equal(json, null, "refused before any mutation");
  assert.match(stderr, /^release-ticket: .*stray worktree/m,
    "the script says which lookup could not answer, in the voice its callers grep for");
  assert.deepEqual(artefacts(r, c), { dir: true, worktree: true, branch: true }, "nothing was touched");
  assert.deepEqual(r.calls(), [], "and the tracker is never asked");
});

test("a healthy run says nothing on stderr and still releases (#243)", (t) => {
  // The acceptance half. A guard that refuses whenever its lookup came back
  // empty would pass every refusal case above, and these awks are entitled to
  // match nothing: the stray lookup finds no directory on an ordinary release,
  // and a claim whose worktree was already pruned leaves both lookups empty.
  // Both shapes must stay exit 0 with a clean stderr.
  const r = repo(t);
  const c = claim(r.w, 9, "release-ticket");
  const pruned = claim(r.w, 77, "other-claim");
  git(r.w, "worktree", "remove", pruned.wt);

  // Every line a successful run writes to stderr is the `$ <command>` trace, and
  // every refusal this script can emit is prefixed with its own name — so "no
  // line that is not the trace" is the byte-level statement of "nothing
  // refused", without pinning the trace's wording.
  const traceOnly = (stderr, what) =>
    assert.deepEqual(stderr.split("\n").filter((l) => l && !l.startsWith("$ ")), [], what);

  const first = release(r, c);
  assert.equal(first.code, 0, `an ordinary release must still go through: ${first.stderr}`);
  traceOnly(first.stderr, "a run that refused nothing writes only the trace");
  assert.equal(first.json.released, true);

  const second = release(r, pruned);
  assert.equal(second.code, 0, `a branch-only claim must still release: ${second.stderr}`);
  traceOnly(second.stderr, "both lookups empty is an answer, not a failure");
  assert.equal(second.json.released, true);
});

// --- #454: the two PREDICATE lookups over that same listing refuse too.
//
// `locked` and `unresolved_head` answer THROUGH awk's exit status — 0 the
// condition holds, 1 it does not — so an awk that could not run lands above
// both, and in condition position that is read as the FALSE answer: the
// permissive one, in guards whose whole job is to refuse to answer permissively.
// `|| die` cannot separate those, which is why the block above stops where it
// does and why these two need the status captured by hand instead.
//
// Each helper is guarded once, INSIDE itself, so every call site is covered by
// construction and no call site changed shape — the `elif` chain the stray arms
// live in still reads exactly as before, and `set -e` still sees at each site
// what it saw. One shim case per helper therefore pins both of that helper's
// callers, and the acceptance case below pins what the guards must still let
// through.
test("a LOCK lookup that could not run refuses instead of releasing (#454)", (t) => {
  // The arm #454 reproduced end to end: without the guard the lock blocker
  // never fires, the run asks the tracker and goes on to attempt
  // `git worktree remove`, and the receipt blames the lock rather than the tool
  // that could not answer. `/^locked/` is this program's own lock test and is
  // the only occurrence in the script (`grep -cF`), so every other awk here
  // still answers and only this predicate fails.
  const r = repo(t);
  const c = claim(r.w, 9, "release-ticket");
  git(r.w, "worktree", "lock", c.wt, "--reason", "held by a review");
  awkShim(r, "/^locked/");

  const { code, json, stderr } = release(r, c);
  // Exit 2 alone does not discriminate: without the guard the run reaches
  // `git worktree remove`, fails on the lock and halts, which is also exit 2,
  // and on that mutant this line, the stderr match and the artefact check all
  // pass. Only the empty receipt and the untouched tracker below red on it, and
  // they red independently of one another (measured, both).
  assert.equal(code, 2, "unanswerable is exit 2, not the exit 1 a lock blocker carries");
  assert.equal(json, null, "refused before any mutation, so there is no receipt to blame the lock in");
  assert.match(stderr, /^release-ticket: .*locked/m,
    "the script says which predicate could not answer, in the voice its callers grep for");
  assert.deepEqual(artefacts(r, c), { dir: true, worktree: true, branch: true },
    "and `git worktree remove` is never reached");
  assert.deepEqual(r.calls(), [], "and the tracker is never asked");
});

test("an unresolved-HEAD lookup that could not run refuses instead of guessing (#454)", (t) => {
  // The sibling predicate, same shape, and the arm this ticket's title names:
  // without the guard the run falls through to the branch-mismatch `else` and
  // asserts the worktree "is not on" the claim's branch — about a HEAD that
  // nothing could read. A stray with an unreadable HEAD is what reaches it:
  // the porcelain then carries no branch line, so the branch lookup finds
  // nothing and the suffix key answers instead. `nullhead` is this program's own
  // null-OID flag and appears in no other awk this script runs.
  const r = repo(t);
  const c = claim(r.w, 9, "release-ticket");
  writeFileSync(join(r.w, ".git", "worktrees", "9-release-ticket", "HEAD"), "garbage\n");
  awkShim(r, "nullhead");

  const { code, json, stderr } = release(r, c);
  assert.equal(code, 2, "unanswerable is exit 2, not the exit 1 a blocked verdict carries");
  assert.equal(json, null, "refused before any mutation");
  assert.match(stderr, /^release-ticket: .*HEAD/m,
    "the script says which predicate could not answer, in the voice its callers grep for");
  assert.equal(existsSync(c.wt), true, "the directory is untouched");
  assert.ok(
    git(r.w, "worktree", "list", "--porcelain").includes("/.worktrees/9-release-ticket\n"),
    "and so is the registration — a refusal mutates nothing",
  );
  // Not `artefacts`: it reads the registration off the `branch` line, and the
  // whole point of this fixture is a worktree whose porcelain has none.
  assert.equal(
    git(r.w, "for-each-ref", "--format=%(refname:short)", "refs/heads").split("\n").includes(c.branch),
    true,
    "the branch survives too",
  );
  assert.deepEqual(r.calls(), [], "and the tracker is never asked");
});

test("with awk healthy both predicates still answer, true and false alike (#454)", (t) => {
  // The acceptance half, and the false-positive control the two cases above
  // cannot be: a guard that refused on ANY non-zero status would pass both of
  // them and red nothing, because rc 1 is not a failure in either predicate —
  // it is the FALSE answer, which every healthy run gets from at least one of
  // them. All four answers are exercised here, each by the fixture that is the
  // only shape producing it.
  const r = repo(t);
  const clean = claim(r.w, 9, "release-ticket");
  const held = claim(r.w, 10, "held-claim");
  const broken = claim(r.w, 11, "broken-head");
  git(r.w, "worktree", "lock", held.wt, "--reason", "held by a review");
  writeFileSync(join(r.w, ".git", "worktrees", "11-broken-head", "HEAD"), "garbage\n");

  // FALSE from both: an ordinary claim is neither locked nor unreadable, so a
  // guard that refuses on rc 1 takes this one down first.
  const a = release(r, clean);
  assert.equal(a.code, 0, `an ordinary release must still go through: ${a.stderr}`);
  assert.equal(a.json.released, true);
  assert.deepEqual(a.json.blockers, []);

  // TRUE from `locked`, on the site the ticket reproduced.
  const b = release(r, held);
  assert.equal(b.code, 1, `a locked claim is still a blocked verdict, not a refusal: ${b.stderr}`);
  assert.equal(b.json.released, false);
  assert.match(b.json.blockers.join("\n"), /is locked — git worktree remove refuses a locked entry/);

  // TRUE from `unresolved_head`, FALSE from `locked` in the same run — the arm
  // whose whole reason to exist is that the `else` below it cannot tell "on
  // another branch" from "git could not tell".
  const unreadable = release(r, broken);
  assert.equal(unreadable.code, 1,
    `an unreadable HEAD is still a blocked verdict, not a refusal: ${unreadable.stderr}`);
  assert.equal(unreadable.json.released, false);
  assert.match(unreadable.json.blockers.join("\n"), /could not read its HEAD/);
});

test("a claim whose worktree path holds a newline blocks, never releases (#551)", (t) => {
  // The lookup found the claim by its `branch` line and the plain porcelain cut
  // the path at the newline, so every guard below — the dirty check, the lock
  // probe, the stand-in test — ran against a path that is not on disk and each
  // one cleared. The run then released the claim over a live worktree.
  //
  // The branch cannot carry the newline (git rejects a control byte in a ref),
  // so the worktree is added by hand rather than through `claim`.
  const r = repo(t);
  const branch = "fix/9-slug";
  const wt = join(r.w, ".worktrees", "9-slug\ntail");
  git(r.w, "worktree", "add", "-q", wt, "-b", branch, "origin/main");
  const c = { branch, wt, args: ["9", "slug", "fix"] };

  const dry = release(r, c, { apply: false });
  assert.equal(dry.json.released, false, "a path nothing can stat is not a claim anything may release");
  assert.match(dry.json.blockers.join(" "), /holds a newline in its path/);

  const apply = release(r, c);
  assert.equal(apply.code, 1, "blocked before any mutation, not the exit 2 a mid-flight refusal produces");
  assert.deepEqual(artefacts(r, c), { dir: true, worktree: true, branch: true }, "nothing may be touched");
  assert.deepEqual(r.calls(), [], "and the tracker is never asked");
});

// #1039. The bounded-transport pattern's coverage used to stop at the shared
// helper: net.sh's budget, its stalled-signal arm and its kill-tree walk are
// each pinned, and unattended-git-sweep.test.mjs pins that this script still
// sources net.sh and still reaches net_git — but nothing ever ran this
// script's OWN stalled-versus-failed wrapper. Measured on #1030's head, on the
// sibling that carries the same shape: replacing the budget variable in the
// stalled branch with an unbound one, so `set -eu` aborts where `die` was
// meant to render, left that suite at its baseline pass count, byte-identical.
//
// One pair, the shape net.test.mjs uses for verify-sha.sh and
// inflight.test.mjs for probe 2: one real slow transport, a budget above its
// delay and a budget under it. The WORDING is the assertion target, because
// both of this lookup's declines leave the same unknown answer and the same
// exit 2 — only one of them names a cause this script observed.
//
// `ls-remote`, not a fetch: this is the pushed-branch lookup, and the budget
// it reads is `net_budget 30` rather than the fetch sites' 300. The pair only
// needs FLEET_NET_TIMEOUT to shorten it, which is the one direction the
// override has.
test("a slow but working ls-remote still releases the claim — the budget is not a stopwatch on success", (t) => {
  const r = repo(t);
  const c = claim(r.w, 9, "release-ticket");
  // Rewired only after the claim exists: `worktree add` resolves origin/main
  // from a ref the clone already has, but every push the fixture makes needs
  // `receive-pack` and the stub serves `upload-pack` alone.
  const origin = git(r.w, "remote", "get-url", "origin");
  const sshCommand = slowTransport(origin);
  git(r.w, "remote", "set-url", "origin", SSH_URL);
  assert.deepEqual(artefacts(r, c), { dir: true, worktree: true, branch: true }, "fixture");

  const { code, json, stderr, error } = release(r, c, {
    env: { GIT_SSH_COMMAND: sshCommand, FLEET_NET_TIMEOUT: "20" },
    timeout: 60_000,
  });

  assert.equal(error, undefined, `the run did not come back: ${stderr}`);
  assert.equal(code, 0, `a budget above the delay must leave the verdict alone: ${stderr}`);
  assert.equal(json.released, true,
    "the lookup really answered, and it answered that nothing was pushed — the verdict an unbounded ls-remote reaches");
  assert.deepEqual(json.blockers, []);
  assert.deepEqual(artefacts(r, c), { dir: false, worktree: false, branch: false });
  assert.doesNotMatch(stderr, /did not finish within/,
    "and nothing claims a budget elapsed, which is the wording the failure path owns");
});

test("an ls-remote killed by its budget leaves the claim alone, in this script's own words", (t) => {
  const r = repo(t);
  const c = claim(r.w, 9, "release-ticket");
  const origin = git(r.w, "remote", "get-url", "origin");
  const sshCommand = slowTransport(origin);
  git(r.w, "remote", "set-url", "origin", SSH_URL);

  const { code, stderr, error } = release(r, c, {
    env: { GIT_SSH_COMMAND: sshCommand, FLEET_NET_TIMEOUT: "1" },
    timeout: 60_000,
  });

  assert.equal(error, undefined, `the run did not come back: ${stderr}`);
  assert.equal(code, 2, `the answer is unknown, which is a refusal and never the exit 1 that carries a blocker list: ${stderr}`);
  assert.match(
    stderr,
    /release-ticket: git ls-remote did not finish within 1s and was killed, so whether fix\/9-release-ticket was pushed is unknown/,
    "this script's own decline, rendered, with the budget and the branch named in it: collapsing the stalled arm into the generic `git ls-remote failed` decline keeps the same exit 2, so only this wording — not the status check — catches it",
  );
  assert.doesNotMatch(stderr, /git ls-remote failed/,
    "and not the refused-lookup wording, which names a cause this run never observed");
  assert.deepEqual(artefacts(r, c), { dir: true, worktree: true, branch: true },
    "and all three artefacts survive — a release that proceeded here would have deleted work on a question that was never answered");
});
