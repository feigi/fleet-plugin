import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tempDir } from "./support/temp-dir.mjs";
import { NPM_PREPARE_STUB, writeExecStub } from "./support/exec-stub.mjs";
import { commandBudget } from "../plugin/scripts/recipe-prove.mjs";

// recipe-prove.mjs is the Recipe derivation step's proof and the ONE writer of
// the Recipe cache: the deriving agent chooses the Install step and the Test
// entrypoint by reading the repository, and this script is what turns that
// guess into a cache — or refuses to. These fixtures stand in for two
// ecosystems the plugin keeps no knowledge of: a Maven-shaped repo and a
// Go-shaped one, each run through a stub of its own toolchain on PATH, so the
// suite needs neither `mvn` nor `go` and still exercises a command the
// plugin never names.
const SCRIPT = join(import.meta.dirname, "..", "plugin", "scripts", "recipe-prove.mjs");
const READER = join(import.meta.dirname, "..", "plugin", "scripts", "derive-testcmd.sh");

// Fixture construction must not inherit an ambient GIT_DIR: under one, `git
// init` re-inits whatever it names and the fixture is built nowhere.
const FIXTURE_ENV = { ...process.env, GIT_DIR: undefined, GIT_WORK_TREE: undefined };

// A stub `mvn`: `test` counts the @Test methods under src/test/java, prints
// Surefire's own summary line, and fails when a test asserts 1 == 2. Any other
// goal stands in for a dependency fetch and writes into `target/`, which the
// fixture ignores — the build output a real install leaves behind.
const MVN = `#!/bin/sh
if [ "$1" = -q ]; then shift; fi
case $1 in
test)
  n=0; fail=0
  for f in $(find src/test/java -name '*Test.java' 2>/dev/null); do
    c=$(grep -c '@Test' "$f"); n=$((n + c))
    if grep -q 'assertEquals(1, 2)' "$f"; then fail=1; fi
  done
  if [ "$n" -eq 0 ]; then echo "No tests to run."; exit 0; fi
  echo "Tests run: $n, Failures: $fail, Errors: 0, Skipped: 0"
  if [ "$fail" -ne 0 ]; then echo "BUILD FAILURE"; exit 1; fi
  echo "BUILD SUCCESS" ;;
*) mkdir -p target && : > target/deps ;;
esac
`;

// A stub `go`: `go test ./...` reports "[no test files]" and passes when no
// _test.go is tracked — the vacuous green the real one gives — and otherwise
// passes only while Add still adds. It prints no test count, like the real
// one without -v: the mutation proof is the only proof this fixture offers.
const GO = `#!/bin/sh
[ "$1" = test ] || exit 0
if [ -z "$(find . -name '*_test.go' -not -path './.git/*')" ]; then
  printf '?   \\texample.com/calc\\t[no test files]\\n'; exit 0
fi
if grep -q 'return a + b' calc.go; then printf 'ok  \\texample.com/calc\\t0.001s\\n'; exit 0; fi
printf -- '--- FAIL: TestAdd\\nFAIL\\texample.com/calc\\n'; exit 1
`;

function toolchain() {
  const bin = tempDir("recipe-prove-bin-");
  writeExecStub(join(bin, "mvn"), MVN);
  writeExecStub(join(bin, "go"), GO);
  return bin;
}
const BIN = toolchain();

const MAVEN_FILES = {
  "pom.xml": "<project><modelVersion>4.0.0</modelVersion><groupId>x</groupId><artifactId>foo</artifactId><version>1</version></project>\n",
  ".gitignore": "target/\n",
  "src/main/java/x/Foo.java": "package x; public class Foo { public int one() { return 1; } }\n",
  "src/test/java/x/FooTest.java":
    "package x;\nimport org.junit.jupiter.api.Test;\nimport static org.junit.jupiter.api.Assertions.assertEquals;\n" +
    "class FooTest {\n  @Test void one() { assertEquals(1, new Foo().one()); }\n}\n",
};

const GO_FILES = {
  "go.mod": "module example.com/calc\n\ngo 1.22\n",
  "calc.go": "package calc\n\nfunc Add(a, b int) int { return a + b }\n",
  "calc_test.go":
    'package calc\n\nimport "testing"\n\nfunc TestAdd(t *testing.T) {\n\tif Add(1, 2) != 3 {\n\t\tt.Fatal("Add")\n\t}\n}\n',
};

function git(dir, ...a) {
  return execFileSync("git", a, { cwd: dir, stdio: "pipe", env: FIXTURE_ENV, encoding: "utf8" }).trim();
}

function write(dir, files) {
  for (const [name, body] of Object.entries(files)) {
    mkdirSync(join(dir, name, ".."), { recursive: true });
    writeFileSync(join(dir, name), body);
  }
}

// A repository whose `origin/main` is the commit holding `files` — the ref the
// proof runs against. Set with update-ref, so no remote is needed.
function repo(files) {
  const dir = tempDir("recipe-prove-");
  git(dir, "init", "-q");
  git(dir, "config", "user.email", "t@t");
  git(dir, "config", "user.name", "t");
  write(dir, files);
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", "files");
  git(dir, "update-ref", "refs/remotes/origin/main", "HEAD");
  return { dir, head: git(dir, "rev-parse", "HEAD") };
}

function withoutTests(files) {
  return Object.fromEntries(Object.entries(files).filter(([n]) => !/(^src\/test\/|_test\.go$)/.test(n)));
}

const cachePath = (dir) => join(dir, ".fleet", "recipe.json");

// Every proof states what its Test entrypoint and Check step leave out of CI, and
// what they run, and which checks the repository offers outside its CI gate: a
// case that is not about `--uncovered` or `--on-demand` passes `[]`, and one that
// is passes its own — or `bare`, to pass none at all. A case not about `--covered`
// passes one step the Test entrypoint runs, and a case not about `--check`
// passes `--check true` by default, unless it passes its own `--check`.
const COVERED = JSON.stringify([{ step: "unit", by: "test" }]);
function prove(dir, args, { env = {}, cwd = dir, bare = false } = {}) {
  const tmp = tempDir("recipe-prove-tmp-");
  const checked = bare || args.includes("--check") ? args : [...args, "--check", "true"];
  const listed = bare || args.includes("--uncovered") ? checked : [...checked, "--uncovered", "[]"];
  const covered = bare || args.includes("--covered") ? listed : [...listed, "--covered", COVERED];
  const full = bare || args.includes("--on-demand") ? covered : [...covered, "--on-demand", "[]"];
  const r = spawnSync(process.execPath, [SCRIPT, dir, ...full], {
    encoding: "utf8",
    cwd,
    env: { ...FIXTURE_ENV, PATH: `${BIN}:${process.env.PATH}`, TMPDIR: tmp, ...env },
    timeout: 60_000,
  });
  return { status: r.status, out: r.stdout, err: r.stderr, tmp };
}

function read(dir, field) {
  const r = spawnSync("sh", [READER, dir, field], {
    encoding: "utf8",
    env: { ...FIXTURE_ENV, PATH: `${BIN}:${process.env.PATH}` },
  });
  return { status: r.status, out: r.stdout.replace(/\n$/, ""), err: r.stderr };
}

const MAVEN_PROOF = ["--install", "mvn -q dependency:go-offline", "--test", "mvn -q test", "--count-line", "Tests run: 1,", "--test-count", "1"];
const GO_PROOF = [
  "--install", "go mod download",
  "--test", "go test ./...",
  "--mutate", "printf 'package calc\\n\\nfunc Add(a, b int) int { return a - b }\\n' > calc.go",
  "--mutation", "Add subtracts instead of adding",
];

test("a Maven-shaped repo gets a proven cache: the count proof, derivedAt, installClean — and the reader accepts it", () => {
  const { dir, head } = repo(MAVEN_FILES);
  const r = prove(dir, MAVEN_PROOF);
  assert.equal(r.status, 0, r.err);
  const cache = JSON.parse(readFileSync(cachePath(dir), "utf8"));
  assert.deepEqual(cache, {
    install: "mvn -q dependency:go-offline",
    check: true,
    test: "mvn -q test",
    derivedAt: head,
    installClean: true,
    testCount: 1,
    uncovered: [],
    onDemand: [],
  });
  assert.deepEqual([read(dir, "install").out, read(dir, "test").out, read(dir, "uncovered").out], ["mvn -q dependency:go-offline", "mvn -q test", "[]"]);
});

// The merge-gating CI steps neither the Test entrypoint nor the Check step runs are written
// as given — reasons carrying a `#` word, a trailing `;` and a multi-byte
// character included, all refused in a command — and read back as the same
// compact JSON, whatever whitespace the flag's value carried.
const UNCOVERED = [
  { step: "integration-docker", reason: "needs a Docker daemon this host lacks — # no comment;" },
  { step: "test:hooks", reason: "a second runner config; no one invocation runs both" },
];
test("the uncovered list given is written into the cache and read back as its compact JSON", () => {
  const { dir } = repo(MAVEN_FILES);
  const r = prove(dir, [...MAVEN_PROOF, "--uncovered", JSON.stringify(UNCOVERED, null, 2)]);
  assert.equal(r.status, 0, r.err);
  assert.deepEqual(JSON.parse(readFileSync(cachePath(dir), "utf8")).uncovered, UNCOVERED);
  assert.equal(read(dir, "uncovered").out, JSON.stringify(UNCOVERED));
  assert.match(r.out, new RegExp(`"uncovered":${JSON.stringify(UNCOVERED).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`), "the PROVEN line does not carry the list");
});

// The read-back compares `uncovered` byte for byte: a reader that prints
// anything but the compact JSON of the list given refuses the proof and rolls
// the cache back. The control is the same stub in front of a proof whose list
// is what the stub prints, which holds.
test("a read-back of `uncovered` that differs from the list written is NOT PROVEN, and no cache is left", () => {
  const path = fakeReaderSh(`case "$3" in uncovered) echo '[]'; exit 0 ;; esac`);
  const { dir: ok } = repo(MAVEN_FILES);
  const control = prove(ok, [...MAVEN_PROOF, "--uncovered", "[]"], { env: { PATH: path } });
  assert.equal(control.status, 0, control.err);

  const { dir } = repo(MAVEN_FILES);
  const r = prove(dir, [...MAVEN_PROOF, "--uncovered", JSON.stringify(UNCOVERED)], { env: { PATH: path } });
  assert.equal(r.status, 1, r.err);
  assert.match(r.err, /^recipe-prove: NOT PROVEN — the Recipe cache reader reads `uncovered` back as "\[\]", not the ".*" written$/m);
  assert.equal(existsSync(cachePath(dir)), false, "a cache whose read-back differs is left behind");
});

test("a proof with no `--uncovered`, or a malformed one, cannot be attempted — exit 2, no worktree", () => {
  const { dir } = repo(MAVEN_FILES);
  const none = prove(dir, MAVEN_PROOF, { bare: true });
  assert.equal(none.status, 2, none.err);
  assert.match(none.err, /^recipe-prove: --uncovered is required: /m);
  for (const [value, why] of [
    ["{not json", /--uncovered is not JSON/],
    ['{"step":"a","reason":"b"}', /--uncovered is not a JSON array/],
    ['["hooks"]', /--uncovered entry 1 is not an object with a non-empty `step` and `reason`/],
    ['[{"step":"hooks"}]', /--uncovered entry 1 is not an object with a non-empty `step` and `reason`/],
    ['[{"step":"a","reason":"b"},{"step":" ","reason":"b"}]', /--uncovered entry 2 is not an object with a non-empty `step` and `reason`/],
  ]) {
    const r = prove(dir, [...MAVEN_PROOF, "--uncovered", value]);
    assert.equal(r.status, 2, `${value}: ${r.err}`);
    assert.match(r.err, why, value);
  }
  assert.equal(worktrees(dir), 1, "a refusal at the argument boundary creates no worktree");
  assert.equal(existsSync(cachePath(dir)), false);
});

// `--on-demand` is the advisory inventory of checks outside the CI gate. Its
// shape is checked before any command runs: a refusal here runs nothing,
// creates no worktree and writes no cache — and a well-formed list, however
// little it says, is not refused.
const ON_DEMAND = [
  { command: "pre-commit run --all-files", what: "the repository's pre-commit hooks", when: "before committing a change to any tracked file" },
  { command: "make e2e", what: "end-to-end suite against a deployed stack", when: "a change to request handling", needs: "a running stack and its credentials" },
  { command: "make db-test", what: "the database-backed tests", when: "a change to a query", needs: "a Postgres instance", ciStep: "db  tests" },
];
test("the on-demand list given is written into the cache and read back as its compact JSON (#4610)", () => {
  const { dir } = repo(MAVEN_FILES);
  const uncovered = JSON.stringify([{ step: "db tests", reason: "needs a running Postgres" }]);
  const r = prove(dir, [...MAVEN_PROOF, "--uncovered", uncovered, "--on-demand", JSON.stringify(ON_DEMAND, null, 2)]);
  assert.equal(r.status, 0, r.err);
  assert.deepEqual(JSON.parse(readFileSync(cachePath(dir), "utf8")).onDemand, ON_DEMAND);
  assert.equal(read(dir, "onDemand").out, JSON.stringify(ON_DEMAND));
  assert.equal(read(dir, "install").out, "mvn -q dependency:go-offline", "an on-demand list changes the other reads");
});

test("a read-back of `onDemand` that differs from the list written is NOT PROVEN, and no cache is left (#4610)", () => {
  const path = fakeReaderSh(`case "$3" in onDemand) echo 'null'; exit 0 ;; esac`);
  const { dir } = repo(MAVEN_FILES);
  const r = prove(dir, [...MAVEN_PROOF, "--on-demand", JSON.stringify(ON_DEMAND.slice(0, 1))], { env: { PATH: path } });
  assert.equal(r.status, 1, r.err);
  assert.match(r.err, /^recipe-prove: NOT PROVEN — the Recipe cache reader reads `onDemand` back as "null", not the ".*" written$/m);
  assert.equal(existsSync(cachePath(dir)), false, "a cache whose read-back differs is left behind");
});

test("a proof with no `--on-demand`, or a malformed one, cannot be attempted — exit 2, nothing run (#4610)", () => {
  const { dir } = repo(MAVEN_FILES);
  const marker = join(tempDir("recipe-prove-marker-"), "ran");
  const proof = ["--install", `touch ${marker}`, "--test", "mvn -q test", "--check", "true", "--covered", COVERED, "--uncovered", JSON.stringify([{ step: "db tests", reason: "needs a database" }])];
  const none = prove(dir, proof, { bare: true });
  assert.equal(none.status, 2, none.err);
  assert.match(none.err, /^recipe-prove: --on-demand is required: /m);
  const entry = { command: "make e2e", what: "e2e suite", when: "a change to routing" };
  for (const [value, why] of [
    ["{not json", /--on-demand is not JSON/],
    [JSON.stringify(entry), /--on-demand is not a JSON array/],
    ['["make e2e"]', /--on-demand entry 1 is not an object/],
    ["[null]", /--on-demand entry 1 is not an object/],
    [JSON.stringify([{ ...entry, command: undefined }]), /--on-demand entry 1 has no non-empty `command` string/],
    [JSON.stringify([{ ...entry, what: "  " }]), /--on-demand entry 1 has no non-empty `what` string/],
    [JSON.stringify([entry, { ...entry, when: undefined }]), /--on-demand entry 2 has no non-empty `when` string/],
    [JSON.stringify([{ ...entry, what: "two\nlines" }]), /--on-demand entry 1's `what` is more than one line/],
    [JSON.stringify([{ ...entry, what: "two\rlines" }]), /--on-demand entry 1's `what` is more than one line/],
    [JSON.stringify([{ ...entry, when: "two\nlines" }]), /--on-demand entry 1's `when` is more than one line/],
    [JSON.stringify([{ ...entry, needs: "" }]), /--on-demand entry 1 has a `needs` that is not a non-empty string/],
    [JSON.stringify([{ ...entry, needs: null }]), /--on-demand entry 1 has a `needs` that is not a non-empty string/],
    [JSON.stringify([{ ...entry, needs: "a database", ciStep: "no such step" }]), /--on-demand entry 1 has a `ciStep` that names no --uncovered step/],
    [JSON.stringify([{ ...entry, needs: "a database", ciStep: 5 }]), /--on-demand entry 1 has a `ciStep` that names no --uncovered step/],
    [JSON.stringify([{ ...entry, needs: "a database", ciStep: "" }]), /--on-demand entry 1 has a `ciStep` that names no --uncovered step/],
    [JSON.stringify([{ ...entry, ciStep: "db tests" }]), /--on-demand entry 1 has a `ciStep` but no `needs`/],
  ]) {
    const r = prove(dir, [...proof, "--on-demand", value], { bare: true });
    assert.equal(r.status, 2, `${value}: ${r.err}`);
    assert.match(r.err, why, value);
  }
  assert.equal(existsSync(marker), false, "a command ran before an on-demand refusal");
  assert.equal(worktrees(dir), 1, "a refusal at the argument boundary creates no worktree");
  assert.equal(existsSync(cachePath(dir)), false);
});

test("an on-demand entry that names a ciStep matches it as --covered and --uncovered match steps, and an entry with only the three required keys is accepted (#4610)", () => {
  const { dir } = repo(MAVEN_FILES);
  const entry = { command: "make e2e", what: "e2e suite", when: "a change to routing" };
  const spaced = [{ ...entry, needs: "a stack", ciStep: "db  tests" }, entry];
  const r = prove(dir, [...MAVEN_PROOF, "--uncovered", JSON.stringify([{ step: "  db   tests ", reason: "needs a database" }]), "--on-demand", JSON.stringify(spaced)]);
  assert.equal(r.status, 0, r.err);
  assert.deepEqual(JSON.parse(readFileSync(cachePath(dir), "utf8")).onDemand, spaced);
});

// `--covered` is the ledger of CI steps the Test entrypoint or the Check step
// runs. Its shape is checked before any command runs: a refusal here runs no
// command, creates no worktree and writes no cache.
test("a proof whose `--covered` is absent or malformed cannot be attempted — exit 2, nothing run (#3491)", () => {
  const { dir } = repo(MAVEN_FILES);
  const marker = join(tempDir("recipe-prove-marker-"), "ran");
  const proof = ["--install", `touch ${marker}`, "--test", "mvn -q test", "--check", "true", "--uncovered", "[]"];
  const none = prove(dir, proof, { bare: true });
  assert.equal(none.status, 2, none.err);
  assert.match(none.err, /^recipe-prove: --covered is required: .*\(the repository's own suite, when CI runs no tests\)/m);
  for (const [value, why] of [
    ["{not json", /--covered is not JSON/],
    ['{"step":"unit","by":"test"}', /--covered is not a JSON array/],
    ['["unit"]', /--covered entry 1 is not an object with a non-empty `step` and a `by`/],
    ['[{"step":"unit"}]', /--covered entry 1 is not an object with a non-empty `step` and a `by`/],
    ['[{"step":"unit","by":"both"}]', /--covered entry 1 is not an object with a non-empty `step` and a `by`/],
    ['[{"step":" ","by":"test"}]', /--covered entry 1 is not an object with a non-empty `step` and a `by`/],
  ]) {
    const r = prove(dir, [...proof, "--covered", value], { bare: true });
    assert.equal(r.status, 2, `${value}: ${r.err}`);
    assert.match(r.err, why, value);
  }
  assert.equal(existsSync(marker), false, "a refusal at the argument boundary ran a command");
  assert.equal(worktrees(dir), 1, "a refusal at the argument boundary creates no worktree");
  assert.equal(existsSync(cachePath(dir)), false);
});

test("a proof whose `--covered` names no step the Test entrypoint runs cannot be attempted — exit 2, nothing run (#3491)", () => {
  // Neither an empty ledger nor one naming only Check-step entries is a proof
  // of any suite (#4558).
  const { dir } = repo(MAVEN_FILES);
  const marker = join(tempDir("recipe-prove-marker-"), "ran");
  const proof = ["--install", `touch ${marker}`, "--test", "mvn -q test", "--check", "true", "--uncovered", "[]"];
  const checkOnly = JSON.stringify([{ step: "lint", by: "check" }]);
  for (const covered of ["[]", checkOnly]) {
    const r = prove(dir, [...proof, "--covered", covered], { bare: true });
    assert.equal(r.status, 2, `${covered}: ${r.err}`);
    assert.match(r.err, /^recipe-prove: --covered names no step with by "test"/m, covered);
    assert.match(r.err, /or, when CI runs no tests, the repository's own suite/, covered);
    assert.doesNotMatch(r.err, /at least one merge-gating CI step/, covered);
  }
  assert.equal(existsSync(marker), false, "a refusal at the argument boundary ran a command");
  assert.equal(worktrees(dir), 1, "a refusal at the argument boundary creates no worktree");
  assert.equal(existsSync(cachePath(dir)), false);
});

// The accept side: a repository with a suite and no CI names that suite in
// `--covered`, and is proven like any other.
test("a repository with no workflow files is proven with its own suite named as not run by CI (#4558)", () => {
  assert.equal(Object.keys(GO_FILES).some((f) => f.startsWith(".github/")), false, "the fixture grew a workflow file");
  const { dir, head } = repo(GO_FILES);
  const covered = JSON.stringify([{ step: "go test ./... (README; not run by CI)", by: "test" }]);
  const r = prove(dir, [...GO_PROOF, "--covered", covered]);
  assert.equal(r.status, 0, r.err);
  const cache = JSON.parse(readFileSync(cachePath(dir), "utf8"));
  assert.equal(cache.test, "go test ./...");
  assert.equal(cache.derivedAt, head);
  assert.deepEqual(cache.uncovered, []);
});

test("a proof whose `--covered` names a Check-step step while `--check` is `true` cannot be attempted — exit 2, nothing run (#3491)", () => {
  const { dir } = repo(MAVEN_FILES);
  const marker = join(tempDir("recipe-prove-marker-"), "ran");
  const proof = ["--install", `touch ${marker}`, "--test", "mvn -q test", "--check", "true", "--uncovered", "[]"];
  const covered = JSON.stringify([{ step: "lint", by: "check" }, { step: "unit", by: "test" }]);
  const r = prove(dir, [...proof, "--covered", covered], { bare: true });
  assert.equal(r.status, 2, r.err);
  assert.match(r.err, /^recipe-prove: --covered names a step with by "check", but --check is true/m);
  assert.equal(existsSync(marker), false, "a refusal at the argument boundary ran a command");
  assert.equal(worktrees(dir), 1, "a refusal at the argument boundary creates no worktree");
  assert.equal(existsSync(cachePath(dir)), false);
});

test("a step in both `--covered` and `--uncovered` cannot be attempted — exit 2, nothing run, whatever the internal whitespace (#3491)", () => {
  const { dir } = repo(MAVEN_FILES);
  const marker = join(tempDir("recipe-prove-marker-"), "ran");
  const proof = ["--install", `touch ${marker}`, "--test", "mvn -q test", "--check", "true"];
  // The run-0 case: a step the Test entrypoint runs, listed as uncovered too.
  const step = "proc-macos job (node --test tests/proc.test.mjs on macOS)";
  const spaced = "proc-macos job  (node --test tests/proc.test.mjs  on macOS)";
  for (const [coveredStep, uncoveredStep] of [[step, step], [step, spaced], [spaced, step]]) {
    const r = prove(dir, [
      ...proof,
      "--covered", JSON.stringify([{ step: "unit", by: "test" }, { step: coveredStep, by: "test" }]),
      "--uncovered", JSON.stringify([{ step: uncoveredStep, reason: "runs on a macOS runner only" }]),
    ], { bare: true });
    assert.equal(r.status, 2, `${coveredStep} / ${uncoveredStep}: ${r.err}`);
    assert.match(r.err, /^recipe-prove: the step '.*' is in both --covered and --uncovered/m);
  }
  assert.equal(existsSync(marker), false, "a refusal at the argument boundary ran a command");
  assert.equal(worktrees(dir), 1, "a refusal at the argument boundary creates no worktree");
  assert.equal(existsSync(cachePath(dir)), false);
});

// The Test entrypoint is one simple command: a join is refused by the reader
// before the proof, so the Install step never runs and no worktree exists.
test("a test command that joins commands is refused before the proof — NOT PROVEN, no marker, no worktree, no command run (#3491)", () => {
  const { dir } = repo(MAVEN_FILES);
  const marker = join(tempDir("recipe-prove-marker-"), "ran");
  const r = prove(dir, ["--install", `touch ${marker}`, "--test", "true && true", "--uncovered", "[]", "--covered", COVERED]);
  assert.equal(r.status, 1, r.err);
  assert.match(r.err, /^recipe-prove: NOT PROVEN — derive-testcmd: the proposed test command 'true && true' has an unquoted /m);
  assert.match(r.err, /no command was run/);
  assert.equal(existsSync(marker), false, "the Install step ran");
  assert.equal(worktrees(dir), 1, "a worktree was created");
  assert.equal(existsSync(cachePath(dir)), false);
});

// An install is not a Test entrypoint: a join there is still run by `sh`, so it
// is accepted, and the `--covered` ledger that names every step it runs is too.
test("a `--covered` ledger that names only steps the Test entrypoint runs, with a joined install, is accepted (#3491)", () => {
  const { dir } = repo(MAVEN_FILES);
  const r = prove(dir, [
    "--install", "true && true",
    "--test", "mvn -q test",
    "--count-line", "Tests run: 1,", "--test-count", "1",
    "--covered", JSON.stringify([{ step: "unit", by: "test" }, { step: "lint", by: "test" }]),
    "--uncovered", "[]",
  ]);
  assert.equal(r.status, 0, r.err);
  assert.equal(JSON.parse(readFileSync(cachePath(dir), "utf8")).install, "true && true");
});

test("a Go-shaped repo gets a proven cache through the mutation proof, which records what turned the run red", () => {
  const { dir, head } = repo(GO_FILES);
  const r = prove(dir, GO_PROOF);
  assert.equal(r.status, 0, r.err);
  const cache = JSON.parse(readFileSync(cachePath(dir), "utf8"));
  assert.equal(cache.install, "go mod download");
  assert.equal(cache.test, "go test ./...");
  assert.equal(cache.derivedAt, head);
  assert.equal(cache.installClean, true);
  assert.equal(cache.testCount, undefined);
  assert.match(cache.mutation, /^Add subtracts instead of adding — turned the run red \(exit 1\); changed calc\.go$/);
  assert.equal(read(dir, "test").out, "go test ./...");
});

test("the Maven fixture with its tests deleted gets NO cache, and the refusal names vacuity", () => {
  const { dir } = repo(withoutTests(MAVEN_FILES));
  const r = prove(dir, MAVEN_PROOF);
  assert.equal(r.status, 1, r.err);
  assert.match(r.err, /NOT PROVEN — vacuous: the Test entrypoint's output does not contain the count line 'Tests run: 1,'/);
  assert.match(r.err, /No Recipe cache written/);
  assert.equal(existsSync(cachePath(dir)), false);
});

test("the Go fixture with its tests deleted gets NO cache: the mutation leaves the run green, which is vacuity", () => {
  const { dir } = repo(withoutTests(GO_FILES));
  const r = prove(dir, GO_PROOF);
  assert.equal(r.status, 1, r.err);
  assert.match(r.err, /NOT PROVEN — vacuous: the mutation \(Add subtracts instead of adding\) did not turn the run red/);
  assert.equal(existsSync(cachePath(dir)), false);
});

test("a count proof of zero tests is a failed proof, even when the runner prints exactly that", () => {
  const { dir } = repo(withoutTests(MAVEN_FILES));
  const r = prove(dir, ["--install", "true", "--test", "echo 'tests 0'", "--count-line", "tests 0", "--test-count", "0"]);
  assert.equal(r.status, 1);
  assert.match(r.err, /NOT PROVEN — vacuous: a test count of 0/);
  assert.equal(existsSync(cachePath(dir)), false);
});

test("the claimed count must be the number on the count line, not any number", () => {
  const { dir } = repo(MAVEN_FILES);
  const r = prove(dir, ["--install", "true", "--test", "mvn -q test", "--count-line", "Tests run: 1,", "--test-count", "7"]);
  assert.equal(r.status, 1);
  assert.match(r.err, /the count line 'Tests run: 1,' does not carry the test count 7/);
  assert.equal(existsSync(cachePath(dir)), false);
});

// The claimed count must be the line's ONE number: on a summary line carrying
// several, a run of zero tests can still carry the claim elsewhere — a runner's
// line with every test skipped, or one that ran ten times the claim — and a
// line whose FIRST number is the claim still carries others behind it.
for (const [summary, countLine, claim] of [
  ["Tests run: 0, Failures: 0, Errors: 0, Skipped: 3", "Tests run: 0, Failures: 0, Errors: 0, Skipped: 3", "3"],
  ["Tests run: 0, Failures: 0, Errors: 0, Skipped: 0", "Tests run: 0,", "5"],
  ["Tests run: 50, Failures: 0, Errors: 0, Skipped: 5", "Tests run: 50, Failures: 0, Errors: 0, Skipped: 5", "5"],
  ["Tests run: 50, Failures: 0, Errors: 0, Skipped: 0", "Tests run: 50,", "5"],
  ["Tests run: 5, Failures: 0, Errors: 0, Skipped: 2", "Tests run: 5, Failures: 0, Errors: 0, Skipped: 2", "5"],
  ["Tests:       1 skipped, 3 passed, 4 total", "Tests:       1 skipped, 3 passed, 4 total", "3"],
]) {
  test(`a count line '${countLine}' does not prove ${claim} tests ran`, () => {
    const { dir } = repo(MAVEN_FILES);
    const r = prove(dir, ["--install", "true", "--test", `echo '${summary}'`, "--count-line", countLine, "--test-count", claim]);
    assert.equal(r.status, 1, r.err);
    assert.match(r.err, new RegExp(`NOT PROVEN — the count line '${countLine}' does not carry the test count ${claim} as its one number`));
    assert.equal(existsSync(cachePath(dir)), false);
  });
}

// The rule is the line's one number, never its first: a literal trimmed to
// the count of tests that ran is proven wherever that count sits in the line.
// In the log the number's edge is what bounds the literal: one standing whole
// is proven, and one whose edge is a non-digit is proven with a digit beside
// that edge — the next count on a summary line, a duration before it.
for (const [summary, countLine, claim] of [
  ["5 passed, 2 skipped in 0.31s", "5 passed", 5],
  ["Tests:       1 skipped, 3 passed, 4 total", "3 passed", 3],
  ["Tests: 3 passed", "3 passed", 3],
  ["Tests:       1 skipped, 3 passed, 4 total", ", 3 passed, ", 3],
  ["Time: 12s, 3 passed", "s, 3 passed", 3],
  ["Tests: 3 passed (0.2s)", "3 passed (", 3],
  ["Tests: 31 passed", "Tests: 31", 31],
  ["a 13 b 3", "3", 3],
]) {
  test(`a count line '${countLine}' out of '${summary}' is proven`, () => {
    const { dir } = repo(MAVEN_FILES);
    const r = prove(dir, ["--install", "true", "--test", `echo '${summary}'`, "--count-line", countLine, "--test-count", String(claim)]);
    assert.equal(r.status, 0, r.err);
    assert.equal(JSON.parse(readFileSync(cachePath(dir), "utf8")).testCount, claim);
  });
}

// A literal is found in the log only as written: where it starts or ends on a
// digit, no digit stands beside it there (`3 passed` inside `13 passed` is a
// run of 13, `Tests: 3` inside `Tests: 31 passed` a run of 31, and a literal
// that is one whole number is found only where it stands whole), and a regex
// metacharacter in it stands for itself, never for another character.
for (const [summary, countLine, claim] of [
  ["Tests: 13 passed", "3 passed", "3"],
  ["Tests: 31 passed", "Tests: 3", "3"],
  ["a 13 b", "3", "3"],
  ["Tests: 3 passed", "3.passed", "3"],
  ["Tests: 3passed", "3\\passed", "3"],
]) {
  test(`a count line '${countLine}' is not found in '${summary}'`, () => {
    const { dir } = repo(MAVEN_FILES);
    const r = prove(dir, ["--install", "true", "--test", `echo '${summary}'`, "--count-line", countLine, "--test-count", claim]);
    assert.equal(r.status, 1, r.err);
    assert.ok(r.err.includes(`NOT PROVEN — vacuous: the Test entrypoint's output does not contain the count line '${countLine}'`), r.err);
    assert.equal(existsSync(cachePath(dir)), false);
  });
}

test("an Install step that changes a tracked file is not proven", () => {
  const { dir } = repo(MAVEN_FILES);
  const r = prove(dir, ["--install", "echo '<!-- -->' >> pom.xml", ...MAVEN_PROOF.slice(2)]);
  assert.equal(r.status, 1);
  assert.match(r.err, /NOT PROVEN — the Install step changed the tree \(first:  M pom\.xml\)/);
  assert.equal(existsSync(cachePath(dir)), false);
});

test("an Install step that creates a file the tree neither tracks nor ignores is not proven", () => {
  const { dir } = repo(MAVEN_FILES);
  const r = prove(dir, ["--install", ": > deps.lock", ...MAVEN_PROOF.slice(2)]);
  assert.equal(r.status, 1);
  assert.match(r.err, /the Install step changed the tree \(first: \?\? deps\.lock\)/);
});

test("an Install step whose output the repo ignores IS proven — build output is not a dirty tree", () => {
  // The stub mvn's dependency goal writes target/deps; the fixture ignores
  // target/. Refusing here would refuse every repo whose install builds.
  const { dir } = repo(MAVEN_FILES);
  const r = prove(dir, MAVEN_PROOF);
  assert.equal(r.status, 0, r.err);
});

test("an Install step or Test entrypoint that does not RUN is named as such", () => {
  const { dir } = repo(MAVEN_FILES);
  const i = prove(dir, ["--install", "no-such-installer-xyz", ...MAVEN_PROOF.slice(2)]);
  assert.equal(i.status, 1);
  assert.match(i.err, /NOT PROVEN — derive-testcmd: the proposed install command 'no-such-installer-xyz' is not found or not executable from /);
  const t = prove(dir, ["--install", "true", "--test", "no-such-runner-xyz", "--count-line", "x 1", "--test-count", "1"]);
  assert.equal(t.status, 1);
  assert.match(t.err, /NOT PROVEN — derive-testcmd: the proposed test command 'no-such-runner-xyz' is not found or not executable from /);
  assert.equal(existsSync(cachePath(dir)), false);
});

test("an Install step that fails is not proven", () => {
  const { dir } = repo(MAVEN_FILES);
  const r = prove(dir, ["--install", "exit 3", ...MAVEN_PROOF.slice(2)]);
  assert.equal(r.status, 1);
  assert.match(r.err, /NOT PROVEN — the Install step 'exit 3' failed \(exit 3\)/);
});

test("the mutation proof refuses a red baseline: a mutation turning a red run red proves nothing", () => {
  const { dir } = repo(GO_FILES);
  const r = prove(dir, ["--install", "true", "--test", "sh -c 'go test ./... && exit 1' sh", ...GO_PROOF.slice(4)]);
  assert.equal(r.status, 1);
  assert.match(r.err, /the unmutated run is already red \(exit 1\), so a mutation turning it red proves nothing — use the count proof/);
});

test("a mutation that changes no tracked file is refused, not counted as red", () => {
  const { dir } = repo(GO_FILES);
  const r = prove(dir, ["--install", "true", "--test", "go test ./...", "--mutate", ": > new_test.go", "--mutation", "adds a file"]);
  assert.equal(r.status, 1);
  assert.match(r.err, /the mutation \(adds a file\) changed no tracked file/);
});

test("a mutation that stages its edit still counts as changing a tracked file", () => {
  const { dir } = repo(GO_FILES);
  const r = prove(dir, [...GO_PROOF.slice(0, 4), "--mutate", `${GO_PROOF[5]} && git add calc.go`, "--mutation", "Add subtracts, staged"]);
  assert.equal(r.status, 0, r.err);
  assert.match(JSON.parse(readFileSync(cachePath(dir), "utf8")).mutation, /changed calc\.go$/);
});

test("no proof given is a refusal that still shows where the run's output is", () => {
  const { dir } = repo(MAVEN_FILES);
  const r = prove(dir, ["--install", "true", "--test", "mvn -q test"]);
  assert.equal(r.status, 1);
  assert.match(r.err, /NOT PROVEN — no proof given/);
  const log = r.err.match(/test output: (\S+)/);
  assert.ok(log, r.err);
  assert.match(readFileSync(log[1], "utf8"), /Tests run: 1, Failures: 0/);
  assert.equal(existsSync(cachePath(dir)), false);
});

test("the proof runs against origin/main, not the checkout's own HEAD, and derivedAt says so", () => {
  // The local branch has deleted the tests; origin/main still has them. A
  // proof run against the checkout would be vacuous — against origin/main it
  // is not.
  const { dir, head } = repo(MAVEN_FILES);
  rmSync(join(dir, "src", "test"), { recursive: true });
  git(dir, "commit", "-q", "-am", "drop tests locally");
  const r = prove(dir, MAVEN_PROOF);
  assert.equal(r.status, 0, r.err);
  assert.equal(JSON.parse(readFileSync(cachePath(dir), "utf8")).derivedAt, head);
});

test("a failed proof leaves an existing cache byte-identical — it never writes on a guess", () => {
  const { dir } = repo(withoutTests(MAVEN_FILES));
  mkdirSync(join(dir, ".fleet"));
  writeFileSync(cachePath(dir), "prior bytes");
  const r = prove(dir, MAVEN_PROOF);
  assert.equal(r.status, 1);
  assert.equal(readFileSync(cachePath(dir), "utf8"), "prior bytes");
});

test("a trailing `;` is refused before any cache is touched: the prior cache stands, and none is made", () => {
  // `mvn -q test;` runs fine under sh -c, but a trailing `;` would let a
  // runner-appended argument run as its own command, so the shape check refuses it.
  const { dir } = repo(MAVEN_FILES);
  mkdirSync(join(dir, ".fleet"));
  writeFileSync(cachePath(dir), "prior bytes");
  const r = prove(dir, ["--install", "true", "--test", "mvn -q test;", "--count-line", "Tests run: 1,", "--test-count", "1"]);
  assert.equal(r.status, 1, r.err);
  assert.match(r.err, /NOT PROVEN — derive-testcmd: the proposed test command .*';'/);
  assert.equal(readFileSync(cachePath(dir), "utf8"), "prior bytes");

  const { dir: fresh } = repo(MAVEN_FILES);
  const f = prove(fresh, ["--install", "true", "--test", "mvn -q test;", "--count-line", "Tests run: 1,", "--test-count", "1"]);
  assert.equal(f.status, 1);
  assert.equal(existsSync(cachePath(fresh)), false, "no prior cache: the refused one is never made");
});

// The suite moved on origin/main and the main checkout was never updated: its
// index lists `old/a.txt`, origin/main (the tree the proof ran in, and the one
// a claim cuts its worktree from) holds `tests/a.txt`. The glob in the Test
// entrypoint selects a file only in the second.
function movedLayout() {
  const { dir } = repo({ "old/a.txt": "1\n" });
  git(dir, "mv", "old", "tests");
  git(dir, "commit", "-q", "-m", "move the suite");
  git(dir, "update-ref", "refs/remotes/origin/main", "HEAD");
  git(dir, "reset", "-q", "--hard", "HEAD~1");
  return dir;
}
// The `sh -c` script ignores its arguments, so the run passes whatever the glob
// selects and only the reader's check of the glob can tell the two trees apart.
const GLOB_PROOF = (glob) => ["--install", "true", "--test", `sh -c "printf 'Tests run: 1, Failures: 0\\n'" sh ${glob}`, "--count-line", "Tests run: 1,", "--test-count", "1"];

test("a Recipe proven at origin/main is read back against that tree, so a checkout still on the old layout does not refuse it", () => {
  const dir = movedLayout();
  const r = prove(dir, GLOB_PROOF("tests/*.txt"));
  assert.equal(r.status, 0, r.err);
  const recipe = JSON.parse(readFileSync(cachePath(dir), "utf8"));
  // The claim's own read of the Test entrypoint accepts what was just proven.
  const claimRead = spawnSync("sh", [READER, dir, "test", "--at", "origin/main"], { encoding: "utf8", env: FIXTURE_ENV });
  assert.equal(claimRead.status, 0, claimRead.stderr);
  assert.equal(claimRead.stdout.replace(/\n$/, ""), recipe.test);
});

test("a Test entrypoint whose glob matches nothing at origin/main is not proven, though the checkout's index lists a match", () => {
  const dir = movedLayout();
  const r = prove(dir, GLOB_PROOF("old/*.txt"));
  assert.equal(r.status, 1, r.err);
  assert.match(r.err, /NOT PROVEN — derive-testcmd: .*matches no file tracked in .* at /);
  assert.equal(existsSync(cachePath(dir)), false);
});

// A re-derivation whose commands name scripts only origin/main holds: the main
// checkout predates them. The preflight and the read-back judge every command
// field against the tree the proof runs in, so the checkout's lag cannot
// refuse a Recipe that holds where it runs (#4048).
function gainedScripts() {
  const { dir } = repo({ "a.txt": "1\n" });
  write(dir, {
    "bin/install.sh": "#!/bin/sh\nexit 0\n",
    "bin/check.sh": "#!/bin/sh\ngrep -q clean status.txt\n",
    "bin/run.sh": "#!/bin/sh\necho 'Tests run: 1, Failures: 0'\n",
    "status.txt": "clean\n",
  });
  for (const s of ["install.sh", "check.sh", "run.sh"]) chmodSync(join(dir, "bin", s), 0o755);
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", "the scripts");
  git(dir, "update-ref", "refs/remotes/origin/main", "HEAD");
  git(dir, "reset", "-q", "--hard", "HEAD~1");
  assert.equal(existsSync(join(dir, "bin")), false, "fixture: the checkout predates the scripts");
  return dir;
}
const GAINED_PROOF = [
  "--install", "./bin/install.sh",
  "--check", "./bin/check.sh",
  "--check-mutate", "printf 'dirty\\n' > status.txt",
  "--check-mutation", "the lint step fails on a dirty status",
  "--test", "./bin/run.sh", "--count-line", "Tests run: 1,", "--test-count", "1",
];

test("a re-derivation whose commands only origin/main holds passes the preflight and the read-back, for every command field", () => {
  const dir = gainedScripts();
  const r = prove(dir, GAINED_PROOF);
  assert.equal(r.status, 0, r.err);
  const cache = JSON.parse(readFileSync(cachePath(dir), "utf8"));
  assert.deepEqual([cache.install, cache.check, cache.test], ["./bin/install.sh", "./bin/check.sh", "./bin/run.sh"]);
  for (const field of ["install", "check", "test"]) {
    const at = spawnSync("sh", [READER, dir, field, "--at", "origin/main"], { encoding: "utf8", env: FIXTURE_ENV });
    assert.equal(at.status, 0, `${field}: ${at.stderr}`);
    assert.equal(read(dir, field).status, 1, `fixture: ${field} read against the checkout alone refuses`);
  }
});

test("a proposal whose path origin/main does not hold is refused before any command runs, though the main checkout holds it", () => {
  const { dir } = repo({ "a.txt": "1\n" });
  writeFileSync(join(dir, "local.sh"), "#!/bin/sh\nexit 0\n");
  chmodSync(join(dir, "local.sh"), 0o755);
  const r = prove(dir, ["--install", "./local.sh", "--test", "sh -c \"echo 'Tests run: 1, Failures: 0'\"", "--count-line", "Tests run: 1,", "--test-count", "1"]);
  assert.equal(r.status, 1, r.err);
  assert.match(r.err, /NOT PROVEN — derive-testcmd: the proposed install command '\.\/local\.sh' is not found or not executable from .* at [0-9a-f]{40} — /);
  assert.equal(existsSync(cachePath(dir)), false);
});

test("from a linked worktree the cache lands beside the common git dir — the main checkout the reader reads", () => {
  const { dir, head } = repo(MAVEN_FILES);
  const wt = join(tempDir("recipe-prove-wt-"), "wt");
  git(dir, "worktree", "add", "-q", "--detach", wt);
  const r = prove(wt, MAVEN_PROOF);
  assert.equal(r.status, 0, r.err);
  assert.equal(JSON.parse(readFileSync(cachePath(dir), "utf8")).derivedAt, head);
  assert.equal(existsSync(cachePath(wt)), false);
});

test("the throwaway worktree is removed afterwards, proven or not", () => {
  const { dir } = repo(MAVEN_FILES);
  prove(dir, MAVEN_PROOF);
  prove(dir, ["--install", "exit 3", ...MAVEN_PROOF.slice(2)]);
  assert.equal(worktrees(dir), 1);
});

test("an ambient GIT_DIR naming another repository does not change the answer", () => {
  const { dir, head } = repo(MAVEN_FILES);
  const { dir: other } = repo(withoutTests(MAVEN_FILES));
  const r = prove(dir, MAVEN_PROOF, { env: { GIT_DIR: join(other, ".git"), GIT_WORK_TREE: other } });
  assert.equal(r.status, 0, r.err);
  assert.equal(JSON.parse(readFileSync(cachePath(dir), "utf8")).derivedAt, head);
  assert.equal(existsSync(cachePath(other)), false);
});

test("a proof that cannot be attempted exits 2, distinct from a Recipe that is not proven", () => {
  const usage = spawnSync(process.execPath, [SCRIPT], { encoding: "utf8", env: FIXTURE_ENV });
  assert.equal(usage.status, 2);
  assert.match(usage.stderr, /usage: recipe-prove\.mjs <repo> --install <cmd> --check <cmd\|true> --test <cmd> --covered <json> --uncovered <json>/);

  const notRepo = prove(tempDir("recipe-prove-norepo-"), MAVEN_PROOF);
  assert.equal(notRepo.status, 2);
  assert.match(notRepo.err, /is not a git repository/);

  const { dir } = repo(MAVEN_FILES);
  git(dir, "update-ref", "-d", "refs/remotes/origin/main");
  const noMain = prove(dir, MAVEN_PROOF);
  assert.equal(noMain.status, 2);
  assert.match(noMain.err, /origin\/main does not resolve to a commit/);

  const { dir: half } = repo(MAVEN_FILES);
  const r = prove(half, ["--install", "true", "--test", "mvn -q test", "--count-line", "Tests run: 1,"]);
  assert.equal(r.status, 2);
  assert.match(r.err, /--count-line and --test-count go together/);

  const nan = prove(half, ["--install", "true", "--test", "mvn -q test", "--count-line", "Tests run: 1,", "--test-count", "1e0"]);
  assert.equal(nan.status, 2);
  assert.match(nan.err, /--test-count must be a whole number, got '1e0'/);

  // A flag where a value belongs is a missing value, never the command. The
  // fixture must be one whose swallowed value would otherwise be ACCEPTED: with
  // `--install --test "mvn -q test"` the later iteration refuses on its own
  // and the guard under test is never what fires.
  const missing = prove(half, ["--install", "--test", "--test", "mvn -q test"]);
  assert.equal(missing.status, 2);
  assert.match(missing.err, /^recipe-prove: usage:/);
  assert.equal(worktrees(half), 1,
    "a refusal at the argument boundary creates no worktree");
});

// A count past Number.MAX_SAFE_INTEGER cannot be stored as the number it
// names. Each fixture's run prints the count line the claim names, so the
// bound alone turns it into a usage error (exit 2) — without it the proof
// either goes through or is refused later by the cache reader.
for (const [name, claim] of [
  ["2^53, one past the largest safe integer", "9007199254740992"],
  ["2^53 written with a leading zero", "09007199254740992"],
  ["a 20-digit number, finite but unsafe", "99999999999999999999"],
  ["a 400-digit number", "9".repeat(400)],
]) {
  test(`a --test-count of ${name} cannot be attempted and writes no cache`, () => {
    const { dir } = repo(MAVEN_FILES);
    const r = prove(dir, ["--install", "true", "--test", `echo 'Tests run: ${claim},'`, "--count-line", `Tests run: ${claim},`, "--test-count", claim]);
    assert.equal(r.status, 2, r.err);
    assert.match(r.err, new RegExp(`--test-count .*'${claim}'`));
    assert.equal(existsSync(cachePath(dir)), false);
  });
}

for (const [name, claim] of [
  ["Number.MAX_SAFE_INTEGER", "9007199254740991"],
  ["Number.MAX_SAFE_INTEGER written with leading zeros", "0009007199254740991"],
]) {
  test(`a --test-count of ${name} is proven and stored exactly`, () => {
    const { dir } = repo(MAVEN_FILES);
    const r = prove(dir, ["--install", "true", "--test", `echo 'Tests run: ${claim},'`, "--count-line", `Tests run: ${claim},`, "--test-count", claim]);
    assert.equal(r.status, 0, r.err);
    assert.equal(JSON.parse(readFileSync(cachePath(dir), "utf8")).testCount, Number.MAX_SAFE_INTEGER);
  });
}

// The number of worktrees the repository at `dir` has registered, the main checkout included.
const worktrees = (dir) => git(dir, "worktree", "list", "--porcelain").split("\n").filter((l) => l.startsWith("worktree ")).length;

// Every temp dir the proof made, scanned for the throwaway worktree it names `wt`.
function assertNoWorktreeLeft(tmp) {
  for (const d of readdirSync(tmp)) {
    assert.deepEqual(readdirSync(join(tmp, d)).filter((n) => n === "wt"), [], `${d} still holds the throwaway worktree`);
  }
}

// The log directories the proof made in its TMPDIR.
const logDirs = (tmp) => readdirSync(tmp).filter((n) => n.startsWith("recipe-prove-"));

test("a proof that held leaves neither a worktree nor a log directory behind in its TMPDIR", () => {
  const { dir } = repo(MAVEN_FILES);
  const r = prove(dir, MAVEN_PROOF);
  assert.equal(r.status, 0, r.err);
  assert.deepEqual(logDirs(r.tmp), []);
});

test("a proof that did not hold keeps its log directory, with the log its refusal names", () => {
  const { dir } = repo(MAVEN_FILES);
  const r = prove(dir, ["--install", "echo fetching deps; exit 3", ...MAVEN_PROOF.slice(2)]);
  assert.equal(r.status, 1, r.err);
  const log = r.err.match(/install output: (\S+)/);
  assert.ok(log, r.err);
  const kept = logDirs(r.tmp);
  assert.equal(kept.length, 1, `log directories in ${r.tmp}: ${kept}`);
  assert.equal(log[1], join(r.tmp, kept[0], "install.log"));
  assert.match(readFileSync(log[1], "utf8"), /fetching deps/);
  assertNoWorktreeLeft(r.tmp);
});

// Every refusal the proof stage throws names a log in the directory it keeps,
// so a kept directory is never one the caller has no path to.
const KEPT_REFUSALS = [
  {
    name: "an Install step that changed the tree",
    files: MAVEN_FILES,
    args: ["--install", ": > deps.lock", ...MAVEN_PROOF.slice(2)],
    reason: /the Install step changed the tree/,
    log: "install.log",
  },
  {
    name: "a count line that lacks the claimed count",
    files: MAVEN_FILES,
    args: ["--install", "true", "--test", "mvn -q test", "--count-line", "Tests run: 1,", "--test-count", "7"],
    reason: /does not carry the test count 7/,
    log: "test.log",
  },
  {
    name: "a mutation that changed no tracked file",
    files: GO_FILES,
    args: ["--install", "true", "--test", "go test ./...", "--mutate", ": > new_test.go", "--mutation", "adds a file"],
    reason: /changed no tracked file/,
    log: "mutate.log",
  },
];

for (const c of KEPT_REFUSALS) {
  test(`${c.name} keeps its log directory, and the refusal names the log in it`, () => {
    const { dir } = repo(c.files);
    const r = prove(dir, c.args);
    assert.equal(r.status, 1, r.err);
    assert.match(r.err, c.reason);
    const kept = logDirs(r.tmp);
    assert.equal(kept.length, 1, `log directories in ${r.tmp}: ${kept}`);
    const log = join(r.tmp, kept[0], c.log);
    assert.ok(r.err.includes(log), `${log} not named in: ${r.err}`);
    assert.ok(existsSync(log), `${log} does not exist`);
  });
}

test("a refusal that names no log leaves no log directory behind", () => {
  // The shape check refuses a Test entrypoint ending in `;` before any log
  // directory is made, so no log in the directory is what the refusal is about.
  const { dir } = repo(MAVEN_FILES);
  const r = prove(dir, ["--install", "true", "--test", "mvn -q test;", "--count-line", "Tests run: 1,", "--test-count", "1"]);
  assert.equal(r.status, 1, r.err);
  assert.match(r.err, /NOT PROVEN — derive-testcmd: the proposed test command/);
  assert.deepEqual(logDirs(r.tmp), []);
});

test("a throwaway worktree that cannot be made is exit 2 and leaves no log directory behind", () => {
  const realGit = execFileSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).trim();
  const { dir } = repo(MAVEN_FILES);
  const bin = tempDir("recipe-prove-path-");
  writeExecStub(join(bin, "git"), `#!/bin/sh\nif [ "$1" = worktree ] && [ "$2" = add ]; then echo 'fatal: no worktree here' >&2; exit 128; fi\nexec '${realGit}' "$@"\n`);
  const r = prove(dir, MAVEN_PROOF, { env: { PATH: `${bin}:${BIN}:${process.env.PATH}` } });
  assert.equal(r.status, 2, r.err);
  assert.match(r.err, /could not create the throwaway worktree: fatal: no worktree here/);
  assert.deepEqual(logDirs(r.tmp), []);
});

test("a git that cannot be started is named as such, not reported as a missing repository", () => {
  const { dir } = repo(MAVEN_FILES);
  const r = prove(dir, MAVEN_PROOF, { env: { PATH: "/nonexistent" } });
  assert.equal(r.status, 2, r.err);
  assert.match(r.err, /^recipe-prove: could not start git: .*ENOENT/);
  assert.doesNotMatch(r.err, /not a git repository/);
});

// A PATH holding only `sh` and a `git` that execs the real one, so the Install
// step can take git away by deleting it: every later git call then
// fails to start, in the proof and in the worktree cleanup alike.
test("a git that stops starting during the Install step is no verdict, never NOT PROVEN — and the worktree is still removed", () => {
  const { dir } = repo(MAVEN_FILES);
  const bin = readerPath();
  const install = `'${process.execPath}' -e 'require("fs").rmSync(process.argv[1])' '${join(bin, "git")}'`;
  const r = prove(dir, ["--install", install, "--test", "true", "--count-line", "x 1", "--test-count", "1"], { env: { PATH: bin } });
  assert.equal(r.status, 2, r.err);
  assert.match(r.err, /could not start git: .*ENOENT/);
  assert.match(r.err, /skipped git worktree remove/);
  assert.doesNotMatch(r.err, /NOT PROVEN/);
  assert.deepEqual(logDirs(r.tmp), [], "no verdict keeps no logs");
});

// A git that started and ran is never "could not start": here its status
// output outgrows spawnSync's default 1 MiB buffer, which kills it and sets
// `error` (ENOBUFS) on a process that did run. The tree the Install step left
// is unreadable, so the proof does not hold — NOT PROVEN, exit 1.
test("a git whose output outgrows the spawn buffer is a failed command, not a git that could not be started", () => {
  const { dir } = repo(MAVEN_FILES);
  const flood = 'const fs = require("fs"); for (let i = 0; i < 7000; i++) fs.writeFileSync("f".repeat(200) + i, "")';
  const install = `'${process.execPath}' -e '${flood}'`;
  const r = prove(dir, ["--install", install, "--test", "true", "--count-line", "x 1", "--test-count", "1"]);
  assert.equal(r.status, 1, r.err);
  assert.match(r.err, /NOT PROVEN — could not read the tree state in the throwaway worktree/);
  assert.doesNotMatch(r.err, /could not start git/);
});

const REAL_GIT = execFileSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).trim();
// The body of a `git` stub: runs `act` when the arguments match the sh `case`
// pattern `when`, and otherwise execs the real git.
// A call the shape check makes (its parent is `derive-testcmd.sh --propose`) is
// left alone, so a fault meets only the read-back.
const gitStub = (when, act) => `case "$*" in ${when}) case "$(ps -o args= -p $PPID)" in *" --propose "*) ;; *) ${act} ;; esac ;; esac\nexec '${REAL_GIT}' "$@"`;
// A Test entrypoint that runs a chain is written as one quoted `sh -c`, the one
// simple-command shape the Test field accepts. The body takes no `"` and no `$`
// that the outer shell should expand.
const oneCommand = (body) => `sh -c "${body}" sh`;
// A `git` first on PATH with that body.
function fakeGit(when, act) {
  const bin = tempDir("recipe-prove-path-");
  writeExecStub(join(bin, "git"), `#!/bin/sh\n${gitStub(when, act)}\n`);
  return `${bin}:${BIN}:${process.env.PATH}`;
}

const COUNT_PROOF = ["--install", "true", "--test", "echo 'tests 1'", "--count-line", "tests 1", "--test-count", "1"];

// A git that ran and was killed has no exit status and, mostly, no stderr: its
// failure must name the kill, or every caller quoting git's reason quotes an
// empty one. Each caller keeps its own refusal class — NOT PROVEN (1) inside
// the proof, no verdict (2) for the probes that come before it.
const KILLED_GIT = [
  {
    name: "a git killed by SIGKILL reading the tree state",
    when: "status*", act: "kill -9 $$",
    status: 1, reason: /NOT PROVEN — could not read the tree state in the throwaway worktree: git was killed by SIGKILL; install output: /,
  },
  {
    name: "a git killed by SIGTERM reading the tree state",
    when: "status*", act: "kill -TERM $$",
    status: 1, reason: /NOT PROVEN — could not read the tree state in the throwaway worktree: git was killed by SIGTERM; install output: /,
  },
  {
    name: "a git killed for outgrowing the spawn buffer reading the tree state",
    when: "status*", act: "yes | head -c 2000000; exit 0",
    status: 1, reason: /NOT PROVEN — could not read the tree state in the throwaway worktree: git was killed by SIGTERM \(ENOBUFS: its output outgrew the spawn buffer\); install output: /,
  },
  {
    name: "a git that wrote to stderr and was then killed",
    when: "status*", act: "echo boom >&2; kill -9 $$",
    status: 1, reason: /NOT PROVEN — could not read the tree state in the throwaway worktree: boom; git was killed by SIGKILL; install output: /,
  },
  {
    name: "a git killed restoring the tree before the mutation",
    when: "reset*", act: "kill -9 $$", files: GO_FILES, args: GO_PROOF,
    status: 1, reason: /NOT PROVEN — could not restore the tree before the mutation: git was killed by SIGKILL; test output: /,
  },
  {
    name: "a git killed reading what the mutation changed",
    when: "diff*", act: "kill -9 $$", files: GO_FILES, args: GO_PROOF,
    status: 1, reason: /NOT PROVEN — could not read what the mutation changed: git was killed by SIGKILL; its output: /,
  },
  {
    name: "a git killed probing for the repository",
    when: '"rev-parse --git-dir"', act: "kill -9 $$",
    status: 2, reason: /^recipe-prove: .* is not a git repository: git was killed by SIGKILL$/m,
  },
  {
    name: "a git killed resolving the common git dir",
    when: '"rev-parse --path-format=absolute --git-common-dir"', act: "kill -9 $$",
    status: 2, reason: /^recipe-prove: cannot resolve the common git dir of .*: git was killed by SIGKILL$/m,
  },
  {
    name: "a git killed resolving origin/main",
    when: '"rev-parse --verify"*', act: "kill -9 $$",
    status: 2, reason: /^recipe-prove: origin\/main does not resolve to a commit \(git was killed by SIGKILL\) — fetch it/m,
  },
  {
    name: "a git killed creating the throwaway worktree",
    when: '"worktree add"*', act: "kill -9 $$",
    status: 2, reason: /^recipe-prove: could not create the throwaway worktree: git was killed by SIGKILL$/m,
  },
];

for (const c of KILLED_GIT) {
  test(`${c.name} names the signal in its refusal`, () => {
    const { dir } = repo(c.files ?? MAVEN_FILES);
    const r = prove(dir, c.args ?? COUNT_PROOF, { env: { PATH: fakeGit(c.when, c.act) } });
    assert.equal(r.status, c.status, r.err);
    assert.match(r.err, c.reason);
    assert.doesNotMatch(r.err, /could not start git/);
    if (c.status === 2) assert.doesNotMatch(r.err, /NOT PROVEN/);
  });
}

// The shape check's own git: a git that runs but fails while the reader probes
// the Test entrypoint's pattern is no verdict on the proposal, so the proof
// cannot be attempted (exit 2), never NOT PROVEN (#3491). The stub fails
// `ls-files` only under `derive-testcmd.sh --propose`, the shape check.
test("a git that fails while the shape check probes the Test entrypoint's pattern is no verdict, never NOT PROVEN (#3491)", () => {
  const { dir: control } = repo({ "tests/a.txt": "1\n" });
  const ok = prove(control, GLOB_PROOF("tests/*.txt"));
  assert.equal(ok.status, 0, `fixture: without the stub the proof holds: ${ok.err}`);
  const bin = tempDir("recipe-prove-path-");
  writeExecStub(join(bin, "git"), `#!/bin/sh\ncase "$*" in *" ls-files "*) case "$(ps -o args= -p $PPID)" in *" --propose "*) echo 'git: injected ls-files failure' >&2; exit 128 ;; esac ;; esac\nexec '${REAL_GIT}' "$@"\n`);
  const { dir } = repo({ "tests/a.txt": "1\n" });
  const r = prove(dir, GLOB_PROOF("tests/*.txt"), { env: { PATH: `${bin}:${BIN}:${process.env.PATH}` } });
  assert.equal(r.status, 2, r.err);
  assert.match(r.err, /^recipe-prove: derive-testcmd: cannot list the files tracked in .* to check its test command's pattern 'tests\/\*\.txt' \(git ls-files exit 128\): git: injected ls-files failure — the reader could not run a tool it needs, so the test command was not checked$/m);
  assert.doesNotMatch(r.err, /NOT PROVEN/);
  assert.equal(existsSync(cachePath(dir)), false);
});

// The workspace rule's own probe: a git dir not named `.git` that has a
// `.git` beside it (a `--separate-git-dir` git dir named `.bare` with a
// hand-written `.git` gitfile beside it) makes the rule
// ask `--resolve-git-dir` of that `.git`. Killed there, the proof has no
// workspace to put its cache under, and refuses with no verdict, naming that
// probe.
test("a git killed on the workspace rule's own probe refuses with no verdict, naming that probe", () => {
  const dir = tempDir("recipe-prove-sep-");
  const holder = tempDir("recipe-prove-sep-gd-");
  git(dir, "init", "-q", "--separate-git-dir", join(holder, ".bare"));
  writeFileSync(join(holder, ".git"), "gitdir: ./.bare\n");
  git(dir, "config", "user.email", "t@t");
  git(dir, "config", "user.name", "t");
  write(dir, MAVEN_FILES);
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", "files");
  git(dir, "update-ref", "refs/remotes/origin/main", "HEAD");
  const r = prove(dir, COUNT_PROOF, { env: { PATH: fakeGit("*--resolve-git-dir*", "kill -9 $$") } });
  assert.equal(r.status, 2, r.err);
  assert.match(r.err, /^recipe-prove: cannot resolve the common git dir of .*: could not resolve .*\/\.git: killed by SIGKILL$/m);
  assert.doesNotMatch(r.err, /NOT PROVEN/);
});

// The control: a git that ran and exited non-zero is quoted as it wrote, with
// no kill named.
test("a git that exits non-zero is refused with exactly its stderr, naming no signal", () => {
  const { dir } = repo(MAVEN_FILES);
  const r = prove(dir, COUNT_PROOF, { env: { PATH: fakeGit("status*", "echo boom >&2; exit 3") } });
  assert.equal(r.status, 1, r.err);
  assert.match(r.err, /NOT PROVEN — could not read the tree state in the throwaway worktree: boom; install output: /);
  assert.doesNotMatch(r.err, /killed/);
});

// A `status` stub that ignores SIGTERM — and so does every command it starts —
// writes `?? ` and then `bytes` x's, and exits 0.
const trapTermStatus = (bytes) => `trap '' TERM; printf '?? '; head -c ${bytes} /dev/zero | tr '\\0' x; exit 0`;

// Past spawnSync's default 1 MiB buffer the kill that ENOBUFS sends is
// ignored: git exits 0 with no signal, but its output was cut off. That is a
// failed git, refused with a reason naming the overrun — read as ok, the
// truncated status would pass for a dirty tree.
test("a git that exits 0 after outgrowing the spawn buffer is refused, naming the overrun", () => {
  const { dir } = repo(MAVEN_FILES);
  const r = prove(dir, COUNT_PROOF, { env: { PATH: fakeGit("status*", trapTermStatus(2_000_000)) } });
  assert.equal(r.status, 1, r.err);
  assert.match(r.err, /NOT PROVEN — could not read the tree state in the throwaway worktree: git exited 0 after an error \(ENOBUFS: its output outgrew the spawn buffer\); install output: /);
  assert.doesNotMatch(r.err, /killed|could not start git/);
});

// The control: the same stub writing 1000 bytes is a git that succeeded, its
// output read whole — here, one untracked path the Install step left.
test("the same SIGTERM-trapping git with small output is ok, its output intact", () => {
  const { dir } = repo(MAVEN_FILES);
  const r = prove(dir, COUNT_PROOF, { env: { PATH: fakeGit("status*", trapTermStatus(997)) } });
  assert.equal(r.status, 1, r.err);
  assert.match(r.err, /NOT PROVEN — the Install step changed the tree \(first: \?\? x{997}\); /);
  assert.doesNotMatch(r.err, /ENOBUFS|could not read the tree state/);
});

// A killed `worktree remove` is a failed one: cleanup falls back to the plain
// delete, and the proof's own NOT PROVEN — which keeps its log directory,
// the throwaway worktree's parent — stands.
test("a git killed removing the throwaway worktree still leaves it deleted", () => {
  const { dir } = repo(MAVEN_FILES);
  const r = prove(dir, ["--install", "false", "--test", "true", "--count-line", "x 1", "--test-count", "1"], {
    env: { PATH: fakeGit('"worktree remove"*', "kill -9 $$") },
  });
  assert.equal(r.status, 1, r.err);
  assert.match(r.err, /NOT PROVEN — the Install step 'false' failed/);
  assert.doesNotMatch(r.err, /skipped git/);
  const kept = logDirs(r.tmp);
  assert.equal(kept.length, 1, `log directories in ${r.tmp}: ${kept}`);
  assert.equal(existsSync(join(r.tmp, kept[0], "wt")), false, "the throwaway worktree is gone");
  assert.equal(git(dir, "worktree", "list", "--porcelain").split("\n").filter((l) => l.startsWith("worktree ")).length, 1, "only the main worktree stays registered");
});

// A git that starts for the worktree removal and not for the prune after it:
// the stub deletes itself once `worktree remove` has run. The proof's own
// outcome is NOT PROVEN (the Install step fails), and the prune that cannot
// start must not replace it.
test("a git that stops starting during cleanup does not replace the proof's own NOT PROVEN", () => {
  const realGit = execFileSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).trim();
  const { dir } = repo(MAVEN_FILES);
  const bin = readerPath();
  const stub = join(bin, "git");
  writeExecStub(stub, `#!/bin/sh\n'${realGit}' "$@"\nrc=$?\nif [ "$2" = remove ]; then /bin/rm -f '${stub}'; fi\nexit $rc\n`);
  const r = prove(dir, ["--install", "false", "--test", "true", "--count-line", "x 1", "--test-count", "1"], { env: { PATH: bin } });
  assert.equal(r.status, 1, r.err);
  assert.match(r.err, /NOT PROVEN/);
  assert.match(r.err, /skipped git worktree prune: could not start git/);
});

// A PATH holding exactly what the proof and the Recipe cache reader run — `sh`,
// a `git` that execs the real one, `node`, and the reader's `mktemp`, `cat`
// and `rm` — so the Test entrypoint can take git away by deleting it. With the
// count proof no proof step runs git after the Test entrypoint, so the first
// thing to meet the missing git is the reader, during the read-back.
function readerPath() {
  const realGit = execFileSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).trim();
  const bin = tempDir("recipe-prove-path-");
  writeExecStub(join(bin, "git"), `#!/bin/sh\nexec '${realGit}' "$@"\n`);
  symlinkSync("/bin/sh", join(bin, "sh"));
  symlinkSync(process.execPath, join(bin, "node"));
  for (const tool of ["mktemp", "cat", "rm"]) {
    symlinkSync(execFileSync("sh", ["-c", `command -v ${tool}`], { encoding: "utf8" }).trim(), join(bin, tool));
  }
  return bin;
}

test("a git that stops starting before the cache is read back is no verdict, never NOT PROVEN — and the prior cache is restored", () => {
  // The control: the same PATH with git left in place is a proof that holds.
  const kept = repo(MAVEN_FILES);
  const ok = prove(kept.dir, ["--install", "true", "--test", "echo 'tests 1'", "--count-line", "tests 1", "--test-count", "1"], { env: { PATH: readerPath() } });
  assert.equal(ok.status, 0, ok.err);
  assert.match(ok.out, /^recipe-prove: PROVEN/);

  const { dir } = repo(MAVEN_FILES);
  mkdirSync(join(dir, ".fleet"));
  writeFileSync(cachePath(dir), "prior bytes");
  const bin = readerPath();
  const r = prove(dir, ["--install", "true", "--test", oneCommand(`rm '${join(bin, "git")}'; echo 'tests 1'`), "--count-line", "tests 1", "--test-count", "1"], { env: { PATH: bin } });
  assert.equal(r.status, 2, r.err);
  assert.match(r.err, /^recipe-prove: derive-testcmd: git did not answer whether .* is a git repository \(exit 127\), so the Recipe cache was not read(?: — .*)? — the Recipe cache reader could not run a tool it needs, so its refusal is no verdict on what was proven$/m);
  assert.doesNotMatch(r.err, /NOT PROVEN/);
  assert.doesNotMatch(r.err, /not a git repository/);
  assert.equal(readFileSync(cachePath(dir), "utf8"), "prior bytes", "a cache the reader never settled is rolled back");
});

// A git that starts and cannot run: each stub stands in for one such git — a
// wrapper whose target is gone exits 126 or 127, a killed git exits 128+N in
// the reader's shell — and the `passes --version` rows break only the one
// reader call they name, so the cache writer's own `git --version` probe would
// pass. The reader tells each from git's own refusal by its status and exits
// READER_COULD_NOT_RUN naming it, so the read-back is no verdict. A git that
// exits git's own 128 on every call reads to the reader as no repository; the
// cache writer's `git --version` probe is what makes that one no verdict. The
// control — the same PATH with git left in place proves — is the
// unstartable-git test's. The Test entrypoint rewrites the stub's body, never
// the stub: that is a hard link to exec-stub.mjs's shared, read-only
// trampoline.
const onlyOn = (call, act) => gitStub(`*"${call}"`, act);
// The reader's own line, which the cache writer quotes: a shell that reports a
// killed git writes its own notice ahead of it, so the quote may start there.
const noAnswer = (status) => new RegExp(`^(?:recipe-prove: )?derive-testcmd: git did not answer whether .* is a git repository \\(exit ${status}\\), so the Recipe cache was not read(?: — .*)? — the Recipe cache reader could not run a tool it needs, so its refusal is no verdict on what was proven$`, "m");
// The reader's PATH holds no `head` or `tr`, so a stub that needs them names them whole.
const toolAt = (tool) => execFileSync("sh", ["-c", `command -v ${tool}`], { encoding: "utf8" }).trim();
const GIT_THAT_CANNOT_RUN = [
  { name: "exits 126 and writes nothing", body: "exit 126", reason: noAnswer(126) },
  { name: "exits 127 and writes to stderr", body: "echo boom >&2; exit 127", reason: noAnswer(127) },
  { name: "is killed by a signal", body: "kill -9 $$", reason: noAnswer(137) },
  { name: "passes --version and is killed on `rev-parse --git-dir`", body: onlyOn("rev-parse --git-dir", "kill -9 $$"), reason: noAnswer(137) },
  { name: "passes --version and exits 126 on `rev-parse --git-dir`", body: onlyOn("rev-parse --git-dir", "exit 126"), reason: noAnswer(126) },
  { name: "passes --version and exits 127 on `rev-parse --git-dir`", body: onlyOn("rev-parse --git-dir", "exit 127"), reason: noAnswer(127) },
  {
    name: "passes --version and is killed resolving the common git dir",
    body: onlyOn("rev-parse --path-format=absolute --git-common-dir", "kill -9 $$"),
    reason: /^(?:recipe-prove: )?derive-testcmd: git did not resolve the common git dir of .* \(exit 137\), so the Recipe cache was not read(?: — .*)? — the Recipe cache reader could not run a tool it needs, so its refusal is no verdict on what was proven$/m,
  },
  {
    name: "exits git's own 128 on every call",
    body: "exit 128",
    reason: /^recipe-prove: git started but does not run: `git --version` exited 128 and wrote nothing to stderr — the Recipe cache reader runs git, so its refusal is no verdict on what was proven$/m,
  },
  {
    name: "exits git's own 128 on every call and writes to stderr",
    body: "echo boom >&2; exit 128",
    reason: /^recipe-prove: git started but does not run: `git --version` exited 128: boom — the Recipe cache reader runs git, so its refusal is no verdict on what was proven$/m,
  },
  {
    name: "exits git's own 128 on rev-parse and is killed on `--version`",
    body: `case "$*" in --version) kill -9 $$ ;; esac; exit 128`,
    reason: /^recipe-prove: git started but does not run: `git --version` did not exit 0: git was killed by SIGKILL — the Recipe cache reader runs git, so its refusal is no verdict on what was proven$/m,
  },
  {
    name: "exits git's own 128 on rev-parse and exits 0 on `--version` after outgrowing the spawn buffer",
    body: `case "$*" in --version) trap '' TERM; '${toolAt("head")}' -c 2000000 /dev/zero | '${toolAt("tr")}' '\\0' x; exit 0;; esac; exit 128`,
    reason: /^recipe-prove: git started but does not run: `git --version` failed: git exited 0 after an error \(ENOBUFS: its output outgrew the spawn buffer\) — the Recipe cache reader runs git, so its refusal is no verdict on what was proven$/m,
    absent: /`git --version` exited 0/,
  },
];
for (const c of GIT_THAT_CANNOT_RUN) {
  test(`a git that starts but ${c.name} before the cache is read back is no verdict, never NOT PROVEN — and the prior cache is restored`, () => {
    const body = join(tempDir("recipe-prove-git-body-"), "git");
    writeFileSync(body, `#!/bin/sh\n${c.body}\n`);
    const breakGit = (bin) => ["--install", "true", "--test", oneCommand(`cat '${body}' > '${join(bin, ".stub-git")}'; echo 'tests 1'`), "--count-line", "tests 1", "--test-count", "1"];

    const { dir } = repo(MAVEN_FILES);
    mkdirSync(join(dir, ".fleet"));
    writeFileSync(cachePath(dir), "prior bytes");
    const bin = readerPath();
    const r = prove(dir, breakGit(bin), { env: { PATH: bin } });
    assert.equal(r.status, 2, r.err);
    assert.match(r.err, /^recipe-prove: /);
    assert.match(r.err, c.reason);
    assert.doesNotMatch(r.err, /NOT PROVEN/);
    if (c.absent) assert.doesNotMatch(r.err, c.absent);
    assert.doesNotMatch(r.err, /not a git repository/);
    assert.equal(readFileSync(cachePath(dir), "utf8"), "prior bytes", "a cache the reader never settled is rolled back");
    if (c.name.startsWith("passes --version")) {
      assert.equal(spawnSync(join(bin, "git"), ["--version"]).status, 0, "the fixture is a git that passes --version");
    }

    const { dir: fresh } = repo(MAVEN_FILES);
    const freshBin = readerPath();
    const f = prove(fresh, breakGit(freshBin), { env: { PATH: freshBin } });
    assert.equal(f.status, 2, f.err);
    assert.equal(existsSync(cachePath(fresh)), false, "no prior cache: the unsettled one is removed, not left");
  });
}

// The reader's own `sh`, taken away the same way: a read-back that never ran
// read nothing, so it is no verdict either.
test("an sh that stops starting before the cache is read back is no verdict, never NOT PROVEN — and no cache is left", () => {
  const { dir } = repo(MAVEN_FILES);
  const bin = readerPath();
  const r = prove(dir, ["--install", "true", "--test", oneCommand(`rm '${join(bin, "sh")}'; echo 'tests 1'`), "--count-line", "tests 1", "--test-count", "1"], { env: { PATH: bin } });
  assert.equal(r.status, 2, r.err);
  assert.match(r.err, /^recipe-prove: could not start sh to read the Recipe cache back: .*ENOENT/m);
  assert.doesNotMatch(r.err, /NOT PROVEN/);
  assert.equal(existsSync(cachePath(dir)), false, "a cache the reader never read is rolled back");
});

// An `sh` first on PATH that runs `act` when it is asked to run the Recipe
// cache reader, and otherwise execs the real one — so the Install step and
// Test entrypoint run as before and only the read-back meets `act`.
function fakeReaderSh(act) {
  const realSh = execFileSync("sh", ["-c", "command -v sh"], { encoding: "utf8" }).trim();
  const bin = tempDir("recipe-prove-path-");
  writeExecStub(join(bin, "sh"), `#!/bin/sh\ncase "$1" in *derive-testcmd.sh) case "$2" in --propose) ;; *) ${act} ;; esac ;; esac\nexec '${realSh}' "$@"\n`);
  return `${bin}:${BIN}:${process.env.PATH}`;
}

// The control: the same `sh` in front of the reader, doing nothing to it, is
// a proof that holds — so the refusals below are about the kill, not the stub.
test("an sh stub in front of the Recipe cache reader that lets it run still proves", () => {
  const { dir } = repo(MAVEN_FILES);
  const r = prove(dir, COUNT_PROOF, { env: { PATH: fakeReaderSh(":") } });
  assert.equal(r.status, 0, r.err);
  assert.match(r.out, /^recipe-prove: PROVEN/);
  assert.equal(existsSync(cachePath(dir)), true);
});

// The reader's `sh` killed mid-read has no exit status to read, so it reached
// no verdict: exit 2, and the message names the signal rather than quoting an
// empty reason.
for (const signal of ["SIGKILL", "SIGTERM"]) {
  test(`a reader sh killed by ${signal} is no verdict naming the signal, never NOT PROVEN — and the prior cache is restored`, () => {
    const { dir } = repo(MAVEN_FILES);
    mkdirSync(join(dir, ".fleet"));
    writeFileSync(cachePath(dir), "prior bytes");
    const path = fakeReaderSh(`kill -${signal.slice(3)} $$`);
    const r = prove(dir, COUNT_PROOF, { env: { PATH: path } });
    assert.equal(r.status, 2, r.err);
    assert.match(r.err, new RegExp(`^recipe-prove: the Recipe cache reader's sh was killed by ${signal}, so it reached no verdict on what was proven$`, "m"));
    assert.doesNotMatch(r.err, /NOT PROVEN/);
    assert.equal(readFileSync(cachePath(dir), "utf8"), "prior bytes", "a cache the reader never settled is rolled back");
    assert.deepEqual(logDirs(r.tmp), [], "no verdict keeps no logs");

    const { dir: fresh } = repo(MAVEN_FILES);
    const f = prove(fresh, COUNT_PROOF, { env: { PATH: path } });
    assert.equal(f.status, 2, f.err);
    assert.equal(existsSync(cachePath(fresh)), false, "no prior cache: the unsettled one is removed, not left");
  });
}

// A reader whose output outgrows spawnSync's buffer is killed by it: SIGTERM
// with an ENOBUFS `error`. The refusal names the signal and that cause, so it
// does not read as an outside kill.
test("a reader sh killed by an output overrun is no verdict naming the signal and ENOBUFS, never NOT PROVEN", () => {
  const { dir } = repo(MAVEN_FILES);
  const path = fakeReaderSh("head -c 2000000 /dev/zero | tr '\\0' x; exit 0");
  const r = prove(dir, COUNT_PROOF, { env: { PATH: path } });
  assert.equal(r.status, 2, r.err);
  assert.match(r.err, /^recipe-prove: the Recipe cache reader's sh was killed by SIGTERM \(ENOBUFS: its output outgrew the spawn buffer\), so it reached no verdict on what was proven$/m);
  assert.doesNotMatch(r.err, /NOT PROVEN/);
  assert.equal(existsSync(cachePath(dir)), false, "a cache the reader never settled is removed");
});

// A reader that refuses in silence is still the reader's refusal, but the
// message names its exit status instead of ending on an empty reason. Two
// codes, neither READER_COULD_NOT_RUN (which is no verdict): one code alone
// cannot tell the reader's real status from a hardcoded one.
for (const code of [1, 4]) {
  test(`a reader that exits ${code} and writes nothing is NOT PROVEN naming its exit status, never an empty reason`, () => {
    const { dir } = repo(MAVEN_FILES);
    const r = prove(dir, COUNT_PROOF, { env: { PATH: fakeReaderSh(`exit ${code}`) } });
    assert.equal(r.status, 1, r.err);
    assert.match(r.err, new RegExp(`^recipe-prove: NOT PROVEN — the Recipe cache reader refuses what was proven: it wrote nothing and exited with status ${code}$`, "m"));
    assert.equal(existsSync(cachePath(dir)), false);
  });
}

// A reader whose stderr is only whitespace but whose stdout holds a reason did
// write something: the reason is quoted, never the silent-refusal wording.
test("a reader that writes whitespace to stderr and a reason to stdout is NOT PROVEN quoting the reason", () => {
  const { dir } = repo(MAVEN_FILES);
  const r = prove(dir, COUNT_PROOF, { env: { PATH: fakeReaderSh("printf '  \\n' >&2; echo 'a real reason'; exit 1") } });
  assert.equal(r.status, 1, r.err);
  assert.match(r.err, /^recipe-prove: NOT PROVEN — the Recipe cache reader refuses what was proven: a real reason$/m);
  assert.doesNotMatch(r.err, /it wrote nothing/);
  assert.equal(existsSync(cachePath(dir)), false);
});

// The reader's other external tools, taken away the same way after the proof's
// last step. The control is the same PATH with the tool left in place, which
// proves — so the no verdict below is about the missing tool, not a PATH too
// thin for the reader to run at all. `rm` is the reader's cleanup only: it
// decides nothing about the cache, so the verdict stands without it.
const READER_TOOLS = [
  { tool: "node", reason: /derive-testcmd: node is unusable, refusing to read the Recipe cache without the interpreter/ },
  { tool: "mktemp", reason: /derive-testcmd: cannot create a temporary file to read the Recipe cache/ },
  { tool: "cat", reason: /derive-testcmd: cat could not be started/ },
];
for (const c of READER_TOOLS) {
  test(`a ${c.tool} that stops starting before the cache is read back is no verdict, never NOT PROVEN — and the prior cache is restored`, () => {
    const args = (cmd) => ["--install", "true", "--test", cmd, "--count-line", "tests 1", "--test-count", "1"];
    const kept = repo(MAVEN_FILES);
    const ok = prove(kept.dir, args(`echo 'tests 1'`), { env: { PATH: readerPath() } });
    assert.equal(ok.status, 0, ok.err);
    assert.match(ok.out, /^recipe-prove: PROVEN/);

    const { dir } = repo(MAVEN_FILES);
    mkdirSync(join(dir, ".fleet"));
    writeFileSync(cachePath(dir), "prior bytes");
    const bin = readerPath();
    const r = prove(dir, args(oneCommand(`rm '${join(bin, c.tool)}'; echo 'tests 1'`)), { env: { PATH: bin } });
    assert.equal(r.status, 2, r.err);
    assert.match(r.err, c.reason);
    assert.match(r.err, /the Recipe cache reader could not run a tool it needs, so its refusal is no verdict/);
    assert.doesNotMatch(r.err, /NOT PROVEN/);
    assert.equal(readFileSync(cachePath(dir), "utf8"), "prior bytes", "a cache the reader never settled is rolled back");
    assert.deepEqual(logDirs(r.tmp), [], "no verdict keeps no logs");
  });
}

test("an rm that stops starting before the cache is read back leaves the proof standing — the reader's verdict never depended on it", () => {
  const { dir } = repo(MAVEN_FILES);
  const bin = readerPath();
  // The chain runs inside one `sh -c`, so `rm` is the shell's own call. The reader's verdict never depended on it.
  const r = prove(dir, ["--install", "true", "--test", oneCommand(`echo 'tests 1'; rm '${join(bin, "rm")}'`), "--count-line", "tests 1", "--test-count", "1"], { env: { PATH: bin } });
  assert.equal(r.status, 0, r.err);
  assert.match(r.out, /^recipe-prove: PROVEN/);
  assert.equal(existsSync(cachePath(dir)), true);
});

// Whether the process ignores file modes: root writes into a 0555 directory.
const IGNORES_MODES = process.getuid?.() === 0 && "root ignores file modes";

// An Install step whose output the repo ignores and leaves read-only — a Go
// module cache is the usual one. git's own removal of the worktree fails on it.
const READ_ONLY_INSTALL = "mkdir -p build/x && : > build/x/f && chmod 555 build/x";
const IGNORING_BUILD = { ...MAVEN_FILES, ".gitignore": "target/\nbuild/\n" };

test("read-only install output cannot turn a proof that held into a crash", { skip: IGNORES_MODES }, () => {
  const { dir, head } = repo(IGNORING_BUILD);
  const r = prove(dir, ["--install", READ_ONLY_INSTALL, ...MAVEN_PROOF.slice(2)]);
  assert.equal(r.status, 0, r.err);
  assert.equal(JSON.parse(readFileSync(cachePath(dir), "utf8")).derivedAt, head);
  assert.deepEqual(logDirs(r.tmp), []);
  assert.equal(worktrees(dir), 1);
});

test("read-only install output does not replace a refusal's reason with a stack trace", { skip: IGNORES_MODES }, () => {
  const { dir } = repo(IGNORING_BUILD);
  const r = prove(dir, ["--install", READ_ONLY_INSTALL, "--test", "echo 'tests 0'", "--count-line", "tests 0", "--test-count", "0"]);
  assert.equal(r.status, 1);
  assert.match(r.err, /NOT PROVEN — vacuous: a test count of 0/);
  assert.doesNotMatch(r.err, /ENOTEMPTY/);
  assert.equal(existsSync(cachePath(dir)), false);
});

test("a cache that cannot be written is exit 2 with its reason, never a stack trace or a NOT PROVEN", { skip: IGNORES_MODES }, () => {
  const { dir } = repo(MAVEN_FILES);
  mkdirSync(join(dir, ".fleet"));
  chmodSync(join(dir, ".fleet"), 0o555);
  try {
    const r = prove(dir, MAVEN_PROOF);
    assert.equal(r.status, 2, r.err);
    assert.match(r.err, /^recipe-prove: EACCES/);
    assert.doesNotMatch(r.err, /\n\s+at /);
    assert.doesNotMatch(r.err, /NOT PROVEN/);
    assert.equal(r.out, "");
    assert.deepEqual(logDirs(r.tmp), [], "no verdict keeps no logs");
  } finally {
    chmodSync(join(dir, ".fleet"), 0o755);
  }
});

test("a command killed by a signal is refused, never counted as a red or a green run", () => {
  // The kill targets the proof's own shell, whose pid `$$` passes in as `$1`:
  // a shell that forks its one command rather than exec it reads that
  // command's SIGKILL as exit 137, a status, so a `kill -9 $$` inside the
  // inner `sh -c` would reach the proof as a run that exited, never a signal.
  const killsProofShell = (body) => `${oneCommand(body)} $$`;
  // The count proof: the output carries the count line, then the run dies.
  const { dir } = repo(MAVEN_FILES);
  const t = prove(dir, ["--install", "true", "--test", killsProofShell(`echo 'tests 3'; kill -9 \\$1`), "--count-line", "tests 3", "--test-count", "3"]);
  assert.equal(t.status, 1, t.err);
  assert.match(t.err, /NOT PROVEN — .* was killed by SIGKILL/);
  assert.equal(existsSync(cachePath(dir)), false);

  // The mutation proof: the unmutated run is green, the mutated one dies — a
  // crash is not a test failing.
  const { dir: go } = repo(GO_FILES);
  const dies = killsProofShell("if grep -q 'a - b' calc.go; then kill -9 \\$1; else go test ./...; fi");
  const m = prove(go, ["--install", "true", "--test", dies, ...GO_PROOF.slice(4)]);
  assert.equal(m.status, 1, m.err);
  assert.match(m.err, /NOT PROVEN — .* was killed by SIGKILL/);
  assert.equal(existsSync(cachePath(go)), false);
});

test("an untracked file an Install step creates is seen even under status.showUntrackedFiles=no", () => {
  const { dir } = repo(MAVEN_FILES);
  git(dir, "config", "status.showUntrackedFiles", "no");
  const r = prove(dir, ["--install", ": > deps.lock", ...MAVEN_PROOF.slice(2)]);
  assert.equal(r.status, 1, r.err);
  assert.match(r.err, /the Install step changed the tree \(first: \?\? deps\.lock\)/);
  assert.equal(existsSync(cachePath(dir)), false);
});

test("the claimed count is a whole number on the count line, leading zeros aside", () => {
  const claim = (line, n) => {
    const { dir } = repo(MAVEN_FILES);
    return { dir, ...prove(dir, ["--install", "true", "--test", `echo '${line}'`, "--count-line", line, "--test-count", n]) };
  };
  // 1 is a substring of 11 and of 21, and is not the number either line carries.
  for (const line of ["Tests run: 11", "21 passed"]) {
    const r = claim(line, "1");
    assert.equal(r.status, 1, `${line}: ${r.err}`);
    assert.match(r.err, /does not carry the test count 1/);
    assert.equal(existsSync(cachePath(r.dir)), false);
  }
  // A runner that zero-pads its count still carries it.
  const padded = claim("tests 01", "1");
  assert.equal(padded.status, 0, padded.err);
  assert.equal(JSON.parse(readFileSync(cachePath(padded.dir), "utf8")).testCount, 1);
});

test("the Install step and the Test entrypoint run against their own worktree whatever GIT_DIR the caller exports", () => {
  // Each command asks git where it is: with an ambient GIT_DIR/GIT_WORK_TREE
  // reaching the `sh -c` child, the answer is the other repository.
  const here = 'test "$(git rev-parse --show-toplevel)" = "$(pwd -P)"';
  const args = ["--install", here, "--test", `sh -c '${here} && mvn -q test' sh`, "--count-line", "Tests run: 1,", "--test-count", "1"];
  const { dir } = repo(MAVEN_FILES);
  const control = prove(dir, args);
  assert.equal(control.status, 0, `the commands pass without an ambient GIT_DIR: ${control.err}`);

  const { dir: other } = repo(withoutTests(MAVEN_FILES));
  const { dir: dir2 } = repo(MAVEN_FILES);
  const r = prove(dir2, args, { env: { GIT_DIR: join(other, ".git"), GIT_WORK_TREE: other } });
  assert.equal(r.status, 0, r.err);
});

test("a Test entrypoint or an Install step that is found but not executable is refused before any command runs", () => {
  const { dir } = repo({ ...MAVEN_FILES, "t.sh": "echo 'Tests run: 1,'\n" });
  // t.sh is committed 0644, so the shape check refuses it as not executable before anything runs.
  const i = prove(dir, ["--install", "./t.sh", ...MAVEN_PROOF.slice(2)]);
  assert.equal(i.status, 1);
  assert.match(i.err, /the proposed install command '\.\/t\.sh' is not found or not executable from /);
  assert.equal(existsSync(cachePath(dir)), false);
  const t = prove(dir, ["--install", "true", "--test", "./t.sh", "--count-line", "Tests run: 1,", "--test-count", "1"]);
  assert.equal(t.status, 1);
  assert.match(t.err, /the proposed test command '\.\/t\.sh' is not found or not executable from /);
  assert.equal(existsSync(cachePath(dir)), false);
});

test("a mutation command that fails, or that leaves nothing runnable, or that breaks git itself, is refused for that reason", () => {
  const { dir } = repo(GO_FILES);
  const failing = prove(dir, ["--install", "true", "--test", "go test ./...", "--mutate", "exit 3", "--mutation", "x"]);
  assert.equal(failing.status, 1);
  assert.match(failing.err, /the mutation command 'exit 3' failed \(exit 3\)/);

  // The Test entrypoint is an executable the mutation deletes: the mutated run
  // exits 127, which is not a red suite.
  const { dir: tool } = repo({ tool: "#!/bin/sh\necho 'Tests run: 1,'\n" });
  git(tool, "update-index", "--chmod=+x", "tool");
  git(tool, "commit", "-q", "--amend", "--no-edit");
  execFileSync("chmod", ["+x", join(tool, "tool")]);
  git(tool, "update-ref", "refs/remotes/origin/main", "HEAD");
  const gone = prove(tool, ["--install", "true", "--test", "./tool", "--mutate", "rm tool", "--mutation", "delete the runner"]);
  assert.equal(gone.status, 1);
  assert.match(gone.err, /the Test entrypoint did not run on the mutated tree \(exit 127\)/);

  // A mutation that removes the worktree's link to its repository leaves
  // git unable to say what changed.
  const { dir: blind } = repo(GO_FILES);
  const lost = prove(blind, ["--install", "true", "--test", "go test ./...", "--mutate", "rm .git", "--mutation", "orphan the tree"]);
  assert.equal(lost.status, 1);
  assert.match(lost.err, /could not read what the mutation changed/);
});

test("the mutation is credited only with what it changed, never with what the unmutated Test run rewrote", () => {
  // t.sh is red while state.txt holds anything, and otherwise writes into it:
  // the unmutated run rewrites a tracked file.
  const files = { "state.txt": "", "t.sh": "if [ -s state.txt ]; then exit 1; fi\necho run > state.txt\n" };
  const { dir } = repo(files);
  const noop = prove(dir, ["--install", "true", "--test", "sh t.sh", "--mutate", "true", "--mutation", "no-op"]);
  assert.equal(noop.status, 1, noop.err);
  assert.match(noop.err, /the mutation \(no-op\) changed no tracked file/);
  assert.equal(existsSync(cachePath(dir)), false);

  // A genuine mutation of a file the run also rewrites is still a mutation.
  const { dir: real } = repo(files);
  const r = prove(real, ["--install", "true", "--test", "sh t.sh", "--mutate", "echo x > state.txt", "--mutation", "poison the state"]);
  assert.equal(r.status, 0, r.err);
  assert.match(JSON.parse(readFileSync(cachePath(real), "utf8")).mutation, /changed state\.txt$/);
});

// Every Recipe command runs under a time bound, shortened here through
// RECIPE_PROVE_TIMEOUT so a hang costs seconds. Each case below hangs one of
// the four commands the proof runs; a bound that missed one would leave that
// case to the helper's own 60s spawn timeout, which reads as status null.
const timedOut = (cmd, seconds) =>
  new RegExp(`NOT PROVEN — '${cmd.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}' timed out: still running after ${seconds}s, the bound on each Recipe command`);

const HANGS = [
  {
    name: "an Install step",
    files: MAVEN_FILES,
    seconds: 1,
    hung: "echo fetching deps; exec sleep 30",
    args: (hung) => ["--install", hung, ...MAVEN_PROOF.slice(2)],
    log: "install.log",
    output: /fetching deps/,
  },
  {
    name: "a Test entrypoint",
    files: MAVEN_FILES,
    seconds: 1,
    hung: oneCommand("echo 'Tests run: 1,'; exec sleep 30"),
    args: (hung) => ["--install", "true", "--test", hung, "--count-line", "Tests run: 1,", "--test-count", "1"],
    log: "test.log",
    output: /Tests run: 1,/,
  },
  // The two below run a healthy command first, so their bound leaves it room.
  {
    name: "a mutation command",
    files: GO_FILES,
    seconds: 3,
    hung: "echo mutating; exec sleep 30",
    args: (hung) => [...GO_PROOF.slice(0, 4), "--mutate", hung, "--mutation", "never finishes"],
    log: "mutate.log",
    output: /mutating/,
  },
  {
    name: "a mutated Test run",
    files: GO_FILES,
    seconds: 3,
    hung: oneCommand("if grep -q 'a - b' calc.go; then echo mutated; exec sleep 30; else go test ./...; fi"),
    args: (hung) => ["--install", "true", "--test", hung, ...GO_PROOF.slice(4)],
    log: "test-mutated.log",
    output: /mutated/,
  },
];

for (const c of HANGS) {
  test(`${c.name} that never finishes is refused as timed out, NOT PROVEN, naming the bound and its log`, () => {
    const { dir } = repo(c.files);
    // A cache from an earlier proof: a refusal must leave its bytes alone.
    mkdirSync(join(dir, ".fleet"));
    writeFileSync(cachePath(dir), '{"earlier":"cache"}\n');
    const start = Date.now();
    const r = prove(dir, c.args(c.hung), { env: { RECIPE_PROVE_TIMEOUT: String(c.seconds) } });
    const elapsed = Date.now() - start;
    assert.equal(r.status, 1, `status ${r.status} after ${elapsed} ms: ${r.err}`);
    assert.match(r.err, timedOut(c.hung, c.seconds));
    assert.doesNotMatch(r.err, /could not start sh/);
    assert.doesNotMatch(r.err, /was killed by/, "a timeout is named as one, not as a bare signal");
    assert.ok(elapsed < 20_000, `the 30s command was not cut at the ${c.seconds}s bound: ${elapsed} ms`);
    // The log the refusal names is kept, with what the command printed before the kill.
    const log = r.err.match(/output: (\S+)$/m);
    assert.ok(log, r.err);
    assert.ok(log[1].endsWith(`/${c.log}`), `${log[1]} is not the ${c.log}`);
    assert.match(readFileSync(log[1], "utf8"), c.output);
    // The throwaway worktree is removed and unregistered, and the cache untouched.
    assertNoWorktreeLeft(r.tmp);
    assert.equal(worktrees(dir), 1, git(dir, "worktree", "list"));
    assert.equal(readFileSync(cachePath(dir), "utf8"), '{"earlier":"cache"}\n');
  });
}

// SIGTERM, the default kill signal, is one a command can trap: spawnSync then
// waits on it forever. The bound must not depend on the command's consent.
test("a command that ignores SIGTERM is still refused at the bound, not waited on", () => {
  const { dir } = repo(MAVEN_FILES);
  const hung = oneCommand("trap '' TERM; while :; do sleep 1; done");
  const start = Date.now();
  const r = prove(dir, ["--install", "true", "--test", hung, "--count-line", "x", "--test-count", "1"], { env: { RECIPE_PROVE_TIMEOUT: "1" } });
  const elapsed = Date.now() - start;
  assert.equal(r.status, 1, `status ${r.status} after ${elapsed} ms: ${r.err}`);
  assert.match(r.err, timedOut(hung, 1));
  assert.ok(elapsed < 20_000, `the bound did not stop a command that traps SIGTERM: ${elapsed} ms`);
  assert.equal(existsSync(cachePath(dir)), false);
  assert.equal(worktrees(dir), 1, git(dir, "worktree", "list"));
});

// The bound is per command, never one budget for the whole proof: two
// commands each under it, together over it, still prove.
test("commands that each finish inside the bound still prove, whatever their total", () => {
  const { dir } = repo(MAVEN_FILES);
  const r = prove(dir, ["--install", "sleep 3", "--test", oneCommand("sleep 3; mvn -q test"), ...MAVEN_PROOF.slice(4)], { env: { RECIPE_PROVE_TIMEOUT: "5" } });
  assert.equal(r.status, 0, r.err);
  assert.equal(JSON.parse(readFileSync(cachePath(dir), "utf8")).testCount, 1);
});

// RECIPE_PROVE_TIMEOUT may only shorten the 20-minute default: a value that is
// not a whole number of seconds strictly between 0 and the default leaves the
// default standing. `3.5` and `-5` are numbers Number() would take; a bound
// they set would be configuration lengthening or removing nothing it may.
test("RECIPE_PROVE_TIMEOUT can only shorten the default bound", () => {
  const DEFAULT_MS = 20 * 60 * 1000;
  assert.equal(commandBudget(undefined), DEFAULT_MS);
  for (const ignored of ["", "0", "abc", "3.5", "-5", " 5", "5e3", "1200", "1201", "86400"]) {
    assert.equal(commandBudget(ignored), DEFAULT_MS, `RECIPE_PROVE_TIMEOUT=${JSON.stringify(ignored)} changed the bound`);
  }
  assert.equal(commandBudget("1"), 1000);
  assert.equal(commandBudget("1199"), 1_199_000);
  assert.equal(commandBudget("007"), 7000);
});

// The Check step: a non-test merge-gating CI check, proven green on origin/main
// and red under a mutation of a tracked file it reads. `--check true` is the
// one case with no proof of its own.
const CHECK_FILES = {
  "run-tests.sh": "#!/bin/sh\necho 'Tests run: 1, Failures: 0'\n",
  "check.sh": "#!/bin/sh\ngrep -q clean status.txt\n",
  "status.txt": "clean\n",
  "unrelated.txt": "x\n",
};
const TEST_PROOF = ["--install", "true", "--test", "sh ./run-tests.sh", "--count-line", "Tests run: 1,", "--test-count", "1"];
const CHECK_PROOF = [
  "--check", "sh ./check.sh",
  "--check-mutate", "printf 'dirty\\n' > status.txt",
  "--check-mutation", "the lint step fails on a dirty status",
];

test("a non-test CI step green on origin/main and red under its mutation is written as `check`", () => {
  const { dir } = repo(CHECK_FILES);
  const r = prove(dir, [...TEST_PROOF, ...CHECK_PROOF]);
  assert.equal(r.status, 0, r.err);
  const cache = JSON.parse(readFileSync(cachePath(dir), "utf8"));
  assert.equal(cache.check, "sh ./check.sh");
  assert.match(cache.checkMutation, /^the lint step fails on a dirty status — turned the Check step red \(exit 1\); changed status\.txt/);
  assert.equal(read(dir, "check").out, "sh ./check.sh");
});

test("a Check step that stays green under its mutation is refused, and nothing is written", () => {
  const { dir } = repo(CHECK_FILES);
  const r = prove(dir, [
    ...TEST_PROOF,
    "--check", "sh ./check.sh",
    "--check-mutate", "printf 'x\\n' >> unrelated.txt",
    "--check-mutation", "touches a file the lint step does not read",
  ]);
  assert.equal(r.status, 1, r.err);
  assert.match(r.err, /^recipe-prove: NOT PROVEN — vacuous: the check mutation \(touches a file the lint step does not read\) did not turn the Check step red/m);
  assert.equal(existsSync(cachePath(dir)), false, "a vacuous Check proof left a cache behind");
});

test("a non-test CI step red on origin/main is refused and named for `uncovered`, with nothing written", () => {
  const { dir } = repo({ ...CHECK_FILES, "status.txt": "dirty\n" });
  const r = prove(dir, [...TEST_PROOF, ...CHECK_PROOF]);
  assert.equal(r.status, 1, r.err);
  assert.match(r.err, /is red on origin\/main \(exit 1\) .*`uncovered` with reason `red on origin\/main`/);
  assert.equal(existsSync(cachePath(dir)), false, "a Check step red on origin/main left a cache behind");
});

test("`--check true` proves with no Check mutation, and the cache records the step as none", () => {
  const { dir } = repo(CHECK_FILES);
  const r = prove(dir, [...TEST_PROOF, "--check", "true"]);
  assert.equal(r.status, 0, r.err);
  const cache = JSON.parse(readFileSync(cachePath(dir), "utf8"));
  assert.equal(cache.check, true);
  assert.equal("checkMutation" in cache, false);
  assert.equal(read(dir, "check").out, "true");
});

test("a Check step that is not found or not executable is refused before any command runs, and the reason names it", () => {
  const { dir } = repo(CHECK_FILES);
  const r = prove(dir, [...TEST_PROOF, ...CHECK_PROOF.slice(0, 1), "no-such-check-xyz", ...CHECK_PROOF.slice(2)]);
  assert.equal(r.status, 1, r.err);
  assert.match(r.err, /the proposed check command 'no-such-check-xyz' is not found or not executable from /);
  assert.equal(existsSync(cachePath(dir)), false);
  assert.match(r.err, /no command was run/);
});

test("a Check step that changes the tree is refused, since it must only read it", () => {
  const { dir } = repo(CHECK_FILES);
  const r = prove(dir, [
    ...TEST_PROOF,
    "--check", "sh -c 'echo y >> unrelated.txt; grep -q clean status.txt'",
    "--check-mutate", "printf 'dirty\\n' > status.txt",
    "--check-mutation", "the lint step fails on a dirty status",
  ]);
  assert.equal(r.status, 1, r.err);
  assert.match(r.err, /the Check step changed the tree/);
  assert.equal(existsSync(cachePath(dir)), false);
});

// The run the Check step's mutation turned red, or the mutation itself, can
// leave a file the tree does not track: the restore after it must remove that
// too, or the Test run proves against a tree that is not origin/main's.
test("an untracked file the check mutation creates does not reach the Test run", () => {
  const { dir } = repo({
    ...CHECK_FILES,
    "run-tests.sh": "#!/bin/sh\nif [ -e leak.txt ]; then echo 'LEAK SEEN'; exit 1; fi\necho 'Tests run: 1, Failures: 0'\n",
  });
  const r = prove(dir, [
    ...TEST_PROOF,
    "--check", "sh ./check.sh",
    "--check-mutate", "printf 'dirty\\n' > status.txt && : > leak.txt",
    "--check-mutation", "the lint step fails on a dirty status",
  ]);
  assert.equal(r.status, 0, r.err);
  assert.match(JSON.parse(readFileSync(cachePath(dir), "utf8")).checkMutation, /changed status\.txt$/);
});

// A Check step that removes `.git` leaves a tree git cannot read: the refusal
// gives git's reason, then the Check step's log, never the install output.
function refusesUnreadableAfterCheck(env) {
  const { dir } = repo(CHECK_FILES);
  const r = prove(dir, [
    ...TEST_PROOF,
    "--check", "rm -f .git",
    "--check-mutate", "printf 'dirty\\n' > status.txt",
    "--check-mutation", "the lint step fails on a dirty status",
  ], { env });
  assert.equal(r.status, 1, r.err);
  assert.match(r.err, /could not read the tree state in the throwaway worktree: .*; check output: \S*check\.log/s);
  assert.doesNotMatch(r.err, /install output/);
  assert.equal(existsSync(cachePath(dir)), false);
  return r;
}

test("a tree that cannot be read after the Check step names the check output, not the install output", () => {
  refusesUnreadableAfterCheck({});
});

// Where TMPDIR sits on another filesystem than its parent, git's reason is two
// lines, the second `Stopping at filesystem boundary (…)` (#4339). A stub
// prints that form once the Check step has removed `.git`, so every host
// checks the refusal across it, not only a host with such a mount.
test("a two-line git reason after the Check step still names the check output, not the install output", () => {
  const boundary = `[ -e .git ] || { printf '%s\\n' 'fatal: not a git repository (or any parent up to mount point /Volumes)' 'Stopping at filesystem boundary (GIT_DISCOVERY_ACROSS_FILESYSTEM not set).' >&2; exit 128; }`;
  const r = refusesUnreadableAfterCheck({ PATH: fakeGit("status*", boundary) });
  assert.match(r.err, /mount point \/Volumes\)\nStopping at filesystem boundary/);
});

// The omp agent shell sets `CI=true` (#3445), and a setup script that skips under `CI`
// installs no git hooks in a fresh worktree. The Install step runs without
// `CI`; git, the Check step and the Test entrypoint keep it. The fixtures
// stand in for a package manager whose `prepare` script skips under CI: a
// stub `npm` runs the `prepare` string out of package.json, so the suite needs
// no real one.
const prepareFiles = (prepare, extra = {}) => ({
  "package.json": `${JSON.stringify({ scripts: { prepare } })}\n`,
  ".gitignore": ".hooks/\n",
  ...extra,
});
const HOOKS_PREPARE = 'test -z "$CI" && mkdir -p .hooks && echo installed > .hooks/marker || true';
const npmDir = tempDir("recipe-prove-npm-");
writeExecStub(join(npmDir, "npm"), NPM_PREPARE_STUB);
const CI_ENV = { PATH: `${npmDir}:${BIN}:${process.env.PATH}`, CI: "true" };

test("an Install step that skips under CI still installs when the proof runs under CI=true", () => {
  const { dir } = repo(prepareFiles(HOOKS_PREPARE, { "run-tests.sh": "#!/bin/sh\ntest -f .hooks/marker || { echo 'no hooks marker'; exit 1; }\necho 'Tests run: 1, Failures: 0'\n" }));
  const proof = ["--install", "npm run prepare", "--test", "sh ./run-tests.sh", "--count-line", "Tests run: 1,", "--test-count", "1"];
  const r = prove(dir, proof, { env: CI_ENV });
  assert.equal(r.status, 0, `the install saw CI, so the marker it writes only without CI is missing: ${r.err}`);
  assert.equal(read(dir, "install").out, "npm run prepare");
});

test("CI stays visible to the Check step and the Test entrypoint, and only the Install step loses it", () => {
  const files = {
    ...CHECK_FILES,
    "run-tests.sh": '#!/bin/sh\ntest "$CI" = true || { echo "CI is [$CI] in the Test entrypoint"; exit 1; }\necho \'Tests run: 1, Failures: 0\'\n',
    "check.sh": '#!/bin/sh\ntest "$CI" = true || { echo "CI is [$CI] in the Check step"; exit 1; }\ngrep -q clean status.txt\n',
  };
  const { dir } = repo(files);
  const r = prove(dir, [...TEST_PROOF, ...CHECK_PROOF], { env: CI_ENV });
  assert.equal(r.status, 0, `a step that needs CI=true did not get it: ${r.err}`);
  // The controls, one per step, each proven without CI in the environment and
  // refused — so the pass above is the environment's CI, not a step that never
  // reads it. Each fixture lets the other step pass without CI, so the refusal
  // can only come from the step it targets, and it names that step.
  const noCI = { ...CI_ENV, CI: undefined };
  const checkOnly = repo({ ...files, "run-tests.sh": CHECK_FILES["run-tests.sh"] });
  const checkRefused = prove(checkOnly.dir, [...TEST_PROOF, ...CHECK_PROOF], { env: noCI });
  assert.notEqual(checkRefused.status, 0, "the Check step passes without CI, so the case above proves nothing");
  assert.match(checkRefused.err, /the Check step 'sh \.\/check\.sh' is red on origin\/main/);
  const testOnly = repo({ ...files, "check.sh": CHECK_FILES["check.sh"] });
  const testRefused = prove(testOnly.dir, [...TEST_PROOF, ...CHECK_PROOF], { env: noCI });
  assert.notEqual(testRefused.status, 0, "the Test entrypoint passes without CI, so the case above proves nothing");
  assert.match(testRefused.err, /the Test entrypoint's output does not contain the count line/);
});

test("an Install step that rewrites a tracked file only when CI is unset is refused by the clean-tree check", () => {
  const { dir } = repo(prepareFiles('test -z "$CI" && echo changed > lock.txt || true', { "lock.txt": "pinned\n" }));
  const r = prove(dir, ["--install", "npm run prepare", "--test", "true", "--count-line", "x 1", "--test-count", "1"], { env: CI_ENV });
  assert.equal(r.status, 1, r.err);
  assert.match(r.err, /the Install step changed the tree \(first:  M lock\.txt\)/);
  assert.equal(existsSync(cachePath(dir)), false);
});
