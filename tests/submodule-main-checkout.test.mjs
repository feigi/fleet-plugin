// A submodule's git dir is `<super>/.git/modules/<name>`, and "the main checkout
// is the parent of `git rev-parse --git-common-dir`" answers `.../.git/modules`
// for it: no work tree at all (#4535). Every script that locates the main
// checkout from that answer then died — the merge gate's instruments check,
// main-gain, the main-checkout baseline, the write guard, the run-team-local
// hook — and instruments.sh kept its baseline under the work tree's top level
// while the run's other files live in the workspace.
//
// Two halves, both on REAL repositories (tests/support/git-layouts.mjs builds
// them with git itself):
//
//   (1) mainCheckoutDirFromGitCommonDir answers the submodule's work tree from
//       the submodule and from a linked worktree of it, spelled and
//       canonicalised, and keeps today's answer for an ordinary clone, a linked
//       worktree of one, a symlinked `.git` and the `.bare` layout. A
//       `--separate-git-dir` clone's config declares no `core.worktree`, so it
//       is unchanged and pinned beside them. The refusal half is pinned too: a git dir
//       whose config holds no `core.worktree` of its own — one a different
//       section, a subsection or an empty value names — is not moved.
//   (2) The scripts that read the answer, run against a submodule and a linked
//       worktree of it: main-checkout.mjs, instruments.sh and phase0's
//       pin-version read agree on ONE `.fleet/` directory, the workspace's.
//
// Zero deps: `node --test tests/submodule-main-checkout.test.mjs`.

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { fleetFile } from "../plugin/scripts/fleet-dir.mjs";
import { mainCheckoutDirFromGitCommonDir } from "../plugin/scripts/git-env.mjs";
import { pinnedVersion } from "../plugin/scripts/phase0.mjs";
import { dirsNamed, dotBare, git, layoutEnv, ordinary, ordinaryWorktree, separateGitDir, submodule, submoduleWorktree, symlinkedGit, tempRoot } from "./support/git-layouts.mjs";

const SCRIPTS = fileURLToPath(new URL("../plugin/scripts/", import.meta.url));

// --- (1) the function --------------------------------------------------------

const answer = (cwd, options) => mainCheckoutDirFromGitCommonDir(git(cwd, "rev-parse", "--git-common-dir"), cwd, options);

const LAYOUTS = [
  { name: "a submodule", build: submodule },
  { name: "a linked worktree of a submodule", build: submoduleWorktree },
  { name: "an ordinary clone", build: ordinary },
  { name: "a linked worktree of an ordinary clone", build: ordinaryWorktree },
  { name: "a symlinked .git", build: symlinkedGit },
  { name: "the .bare layout", build: dotBare },
  { name: "a --separate-git-dir clone (its config declares no core.worktree)", build: separateGitDir, parent: true },
];

for (const { name, build, parent = false } of LAYOUTS) {
  test(`the main checkout from ${name} is ${parent ? "the git dir's parent, as before" : "its work tree"}, spelled and canonicalised`, (t) => {
    const f = build(t);
    const expected = parent ? dirname(f.gitDir) : f.main;
    assert.equal(answer(f.cwd), expected);
    assert.equal(answer(f.cwd, { canonicalise: true }), realpathSync(expected));
  });
}

test("the fixtures are the layouts they claim: a submodule's common dir is not named .git and declares core.worktree", (t) => {
  const f = submoduleWorktree(t);
  assert.equal(realpathSync(git(f.cwd, "rev-parse", "--path-format=absolute", "--git-common-dir")), realpathSync(f.gitDir));
  assert.equal(git(f.gitDir, "config", "--file", join(f.gitDir, "config"), "core.worktree"), "../../../sm");
  assert.notEqual(git(f.cwd, "rev-parse", "--show-toplevel"), f.main, "--show-toplevel answers the worktree's own root from inside one");
});

// A git dir by hand, so each line of its config is exactly what the case names.
function gitDirWith(t, config) {
  const dir = join(tempRoot(t, "layout-config-"), "store.git");
  mkdirSync(dir);
  if (config !== null) writeFileSync(join(dir, "config"), config);
  return dir;
}

test("core.worktree is read as git reads it: relative to the git dir or absolute, quoted, commented, any case", (t) => {
  const abs = tempRoot(t);
  const cases = [
    ["[core]\n\tworktree = ../../checkout\n", (dir) => join(dir, "..", "..", "checkout")],
    [`[core]\n\tworktree = ${abs}\n`, () => abs],
    ["[core]\n\tworktree = \"../with space\"\n", (dir) => join(dir, "..", "with space")],
    ["[core]\n\tworktree = ../wt # the work tree\n", (dir) => join(dir, "..", "wt")],
    ["[core]\n\tworktree = ../wt ; the work tree\n", (dir) => join(dir, "..", "wt")],
    ["[CORE]\n\tWorkTree = ../wt\n", (dir) => join(dir, "..", "wt")],
    ["[core] worktree = ../wt\n", (dir) => join(dir, "..", "wt")],
    ["[core]\n\tworktree = ../first\n\tworktree = ../last\n", (dir) => join(dir, "..", "last")],
    ["[core]\r\n\tworktree = ../wt\r\n", (dir) => join(dir, "..", "wt")],
    ["[remote \"origin\"]\n\turl = x\n[core]\n\tbare = false\n\tworktree = ../wt\n[branch \"main\"]\n\tremote = origin\n", (dir) => join(dir, "..", "wt")],
  ];
  for (const [config, expected] of cases) {
    const dir = gitDirWith(t, config);
    assert.equal(mainCheckoutDirFromGitCommonDir(dir), expected(dir), JSON.stringify(config));
  }
});

test("a git dir whose own config declares no core.worktree keeps the parent: another section, a subsection, an empty value, no config", (t) => {
  const refused = [
    null,
    "",
    "[core]\n\tbare = true\n",
    "[core]\n\tworktree =\n",
    "[core]\n\tworktree = \"\"\n",
    "[core \"x\"]\n\tworktree = ../elsewhere\n",
    "[worktree]\n\tworktree = ../elsewhere\n",
    "[remote \"origin\"]\n\tworktree = ../elsewhere\n",
    "# [core]\n#\tworktree = ../elsewhere\n",
    "[core]\n\t# worktree = ../elsewhere\n",
    "[include]\n\tpath = ../elsewhere.cfg\n",
  ];
  for (const config of refused) {
    const dir = gitDirWith(t, config);
    assert.equal(mainCheckoutDirFromGitCommonDir(dir), join(dir, ".."), JSON.stringify(config));
  }
});

test("a config that cannot be read keeps the parent, without a throw: the config is a directory", (t) => {
  const dir = gitDirWith(t, null);
  mkdirSync(join(dir, "config"));
  assert.equal(mainCheckoutDirFromGitCommonDir(dir), join(dir, ".."));
});

test("the contract holds: an empty answer is null, and a relative answer is resolved against cwd", (t) => {
  assert.equal(mainCheckoutDirFromGitCommonDir(""), null);
  assert.equal(mainCheckoutDirFromGitCommonDir("  \n"), null);
  assert.equal(mainCheckoutDirFromGitCommonDir(undefined), null);
  const f = ordinary(t);
  assert.equal(mainCheckoutDirFromGitCommonDir(".git\n", f.main), f.main);
});

// --- (2) the scripts ----------------------------------------------------------

const PACKAGE_VERSION = "3.102.7";

// A fixture HOME whose `@feigi/fleet-ctl` entry is a real package: the Install root
// instruments.sh certifies.
function installedHome(t) {
  const home = tempRoot(t, "layout-home-");
  const pkg = join(home, ".omp", "plugins", "node_modules", "@feigi", "fleet-ctl");
  mkdirSync(join(pkg, "scripts"), { recursive: true });
  writeFileSync(join(pkg, "scripts", "probe.sh"), "echo probe\n");
  writeFileSync(join(pkg, "package.json"), `${JSON.stringify({ name: "@feigi/fleet-ctl", version: PACKAGE_VERSION })}\n`);
  return home;
}

const instruments = (home, cwd, ...args) =>
  spawnSync("sh", [join(SCRIPTS, "instruments.sh"), ...args], { cwd, encoding: "utf8", env: layoutEnv({ HOME: home }) });
const mainCheckout = (cwd, flag) =>
  spawnSync(process.execPath, [join(SCRIPTS, "main-checkout.mjs"), flag], { cwd, encoding: "utf8", env: layoutEnv() });

for (const { name, build } of [
  { name: "a submodule", build: submodule },
  { name: "a linked worktree of a submodule", build: submoduleWorktree },
]) {
  test(`from ${name}: the main checkout is the submodule's work tree, and its baselines are in one .fleet/, the workspace's`, (t) => {
    const f = build(t);
    const home = installedHome(t);

    // main-checkout.mjs names the work tree, whichever worktree it is run from.
    const root = mainCheckout(f.cwd, "--root");
    assert.equal(root.status, 0, root.stderr);
    assert.equal(root.stdout.trim(), f.main);

    // instruments.sh, pinned from the main checkout and checked from where the
    // gate and the finisher stand: `--repo <the main checkout>`.
    const pin = instruments(home, f.main, "--pin");
    assert.equal(pin.status, 0, pin.stderr);
    const check = instruments(home, f.cwd, "--repo", f.main);
    assert.equal(check.status, 0, `${check.stderr}`);
    assert.doesNotMatch(check.stderr, /not inside a git checkout/);
    assert.equal(check.stdout.trim(), pin.stdout.trim(), "the check reports the digest the pin wrote");
    assert.equal(instruments(home, f.cwd).status, 0, "a bare check from the worktree reads the same baseline");

    // main-checkout.mjs: record, then check, clean on a clean tree.
    const record = mainCheckout(f.cwd, "--record");
    assert.equal(record.status, 0, record.stderr);
    const clean = mainCheckout(f.cwd, "--check");
    assert.equal(clean.status, 0, `${clean.stdout}${clean.stderr}`);
    assert.match(clean.stdout, /clean against/);
    assert.equal(mainCheckout(f.main, "--check").status, 0, "the submodule itself reads the same baseline");

    // One `.fleet/` per fixture: the workspace's — the submodule's git dir — and
    // never under the work tree, where instruments.sh used to write.
    const fleet = join(f.gitDir, ".fleet");
    assert.equal(fleetFile(null, { cwd: f.cwd }), fleet);
    assert.deepEqual(dirsNamed(f.root, ".fleet"), [fleet]);
    assert.deepEqual(readdirSync(fleet).sort(), ["instruments.sha", "main-checkout.sha"]);
    assert.equal(existsSync(join(f.main, ".fleet")), false);

    // phase 0 reads the pin's version where the pin was written.
    assert.equal(pinnedVersion(fleetFile(null, { cwd: f.main })), PACKAGE_VERSION);
    assert.equal(pinnedVersion(fleetFile(null, { cwd: f.cwd })), PACKAGE_VERSION);
  });

  test(`from ${name}: a stray write into the work tree is dirty against the recorded baseline`, (t) => {
    // The check must be able to see the tree it was relocated to: a clean
    // answer from a root that is not the work tree would pass this too.
    const f = build(t);
    assert.equal(mainCheckout(f.cwd, "--record").status, 0);
    writeFileSync(join(f.main, "stray.txt"), "a write the member-write-guard should have refused\n");
    const dirty = mainCheckout(f.cwd, "--check");
    assert.equal(dirty.status, 1, `${dirty.stdout}${dirty.stderr}`);
    assert.match(dirty.stdout, /MAIN-CHECKOUT-DIRTY stray\.txt/);
  });
}

test("an ordinary clone keeps its baselines in <clone>/.fleet, where the workspace and the work tree are one directory", (t) => {
  const f = ordinary(t);
  const home = installedHome(t);
  assert.equal(instruments(home, f.main, "--pin").status, 0);
  assert.equal(mainCheckout(f.main, "--record").status, 0);
  assert.deepEqual(dirsNamed(f.root, ".fleet"), [join(f.main, ".fleet")]);
  assert.equal(fleetFile(null, { cwd: f.main }), join(f.main, ".fleet"));
  assert.equal(readFileSync(join(f.main, ".fleet", "instruments.sha"), "utf8").split("\n")[0].length, 64);
});

test("a linked worktree of an ordinary clone reads the clone's pin: the baseline is one file per repository", (t) => {
  const f = ordinaryWorktree(t);
  const home = installedHome(t);
  assert.equal(instruments(home, f.main, "--pin").status, 0);
  assert.equal(instruments(home, f.cwd, "--repo", f.main).status, 0);
  assert.equal(instruments(home, f.cwd).status, 0);
  assert.deepEqual(dirsNamed(f.root, ".fleet"), [join(f.main, ".fleet")]);
});

test("instruments.sh outside any repository still refuses, naming the checkout it could not find", (t) => {
  const outside = tempRoot(t, "layout-outside-");
  const home = installedHome(t);
  const bare = instruments(home, outside, "--pin");
  assert.equal(bare.status, 2);
  assert.match(bare.stderr, /not inside a git checkout/);
  const named = instruments(home, outside, "--pin", "--repo", join(outside, "absent"));
  assert.equal(named.status, 2);
  assert.match(named.stderr, /not inside a git checkout/);
  assert.deepEqual(dirsNamed(outside, ".fleet"), []);
});

// --- (3) the shipped prompts -------------------------------------------------

// Every Markdown file a member or the controller reads under plugin/.
function markdownUnder(dir) {
  const found = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) found.push(...markdownUnder(p));
    else if (e.name.endsWith(".md")) found.push(p);
  }
  return found;
}

const PLUGIN = join(SCRIPTS, "..");

// The derivation the prompts used to restate: the main checkout as the parent
// (or `dirname`) of `--git-common-dir`, wherever the line wraps.
const PARENT_RULE = /\b(?:parent of|dirname)\b[^.]{0,120}?--git-common-dir/is;

test("the sweep sees the old derivation, in each spelling the prompts used, and passes the uses that name the common dir as a git dir", () => {
  assert.match("the main checkout is the parent of `git rev-parse\n--path-format=absolute --git-common-dir`", PARENT_RULE);
  assert.match('--repo "$(dirname "$(env -u GIT_DIR git rev-parse --git-common-dir)")"', PARENT_RULE);
  assert.doesNotMatch('c=$(git rev-parse --git-common-dir); cat "$c"/refs/stash', PARENT_RULE);
  assert.doesNotMatch("counts the entries under `<git-common-dir>/worktrees/`", PARENT_RULE);
});

test("no shipped prompt derives the main checkout as the parent of --git-common-dir", () => {
  const files = markdownUnder(PLUGIN);
  assert.ok(files.length > 20, "the sweep reads the plugin's prompts");
  assert.deepEqual(files.filter((f) => PARENT_RULE.test(readFileSync(f, "utf8"))), []);
});

test("every prompt that told a member how to find the main checkout now names main-checkout.mjs --root", () => {
  const agents = readdirSync(join(PLUGIN, "agents"));
  const implementers = agents.filter((f) => /^fleet-implementer-.+\.agent\.md$/.test(f));
  assert.ok(implementers.length > 1, "the sweep reads every implementer variant");
  const named = [...implementers.map((f) => join("agents", f)), join("agents", "fleet-fix-applier.agent.md"), join("agents", "fleet-finisher.agent.md"), join("commands", "review-and-fix.md")];
  for (const rel of named) {
    assert.match(readFileSync(join(PLUGIN, rel), "utf8"), /fleet-run main-checkout\.mjs --root/, rel);
  }
  const finisher = readFileSync(join(PLUGIN, "agents", "fleet-finisher.agent.md"), "utf8");
  assert.match(finisher, /instruments\.sh --repo "\$\(~\/\.omp\/plugins\/node_modules\/@feigi\/fleet-ctl\/scripts\/fleet-run main-checkout\.mjs --root\)"/);
});
