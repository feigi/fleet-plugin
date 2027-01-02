// The live-run check both record writers make: `label-map.mjs set` and
// `ci-workflows.mjs set` write nothing while a fleet run is live on the
// checkout. Each verb runs as a child process in a real repository, with its
// process tree from a FLEET_PROC_TABLE fixture, never from `ps`.
//
// The fixture: this test process is the omp above every call, and its parent
// stands for a second, live omp session that is not above it. Both pids are
// real, since a recorded pid that no process holds is dead whatever the table
// says.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { tempDir } from "./support/temp-dir.mjs";
import { writeExecStub } from "./support/exec-stub.mjs";
import { CI_WORKFLOWS_FILE } from "../plugin/scripts/ci-workflows.mjs";
import { LABEL_MAP_FILE, LABEL_ROLES } from "../plugin/scripts/label-map.mjs";
import { STEP_NAMES } from "../plugin/scripts/phase0-receipt.mjs";
import { LIVE_RUN_EXIT, RUN_OVER_FLAG } from "../plugin/scripts/live-run.mjs";
import { gitEnv } from "../plugin/scripts/git-env.mjs";

const script = (name) => fileURLToPath(new URL(`../plugin/scripts/${name}`, import.meta.url));
const ENV = gitEnv({}, process.env);
const git = (cwd, ...args) => {
  const r = spawnSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", ...args], { cwd, encoding: "utf8", env: ENV });
  assert.equal(r.status, 0, `git ${args.join(" ")}: ${r.stderr}`);
};

const ME = process.pid;
const OTHER = process.ppid;
const GONE = 2_000_000_003;
const TABLE = {
  [ME]: { ppid: 1, argv: ["bun", "/home/u/.bun/bin/omp"], lstart: "my-omp" },
  [OTHER]: { ppid: 1, argv: ["bun", "/home/u/.bun/bin/omp"], lstart: "other-omp" },
};
const MINE = { pid: ME, lstart: "my-omp" };
const FOREIGN = { pid: OTHER, lstart: "other-omp" };
const DEAD = { pid: GONE, lstart: "gone-omp" };

const WORKFLOWS = [".github/workflows/lint.yml", ".github/workflows/test.yml"];

// A checkout whose origin/main holds two workflow files, and a `gh` that lists
// every Label role's default string except `onhold` and records each call.
function world() {
  const root = realpathSync(tempDir("live-run-"));
  const origin = join(root, "origin.git");
  const ws = join(root, "ws");
  git(root, "init", "-q", "--bare", "-b", "main", origin);
  git(root, "clone", "-q", origin, ws);
  git(ws, "checkout", "-q", "-b", "main");
  mkdirSync(join(ws, ".github", "workflows"), { recursive: true });
  for (const path of WORKFLOWS) writeFileSync(join(ws, path), "on:\n  pull_request:\njobs:\n  a:\n    runs-on: x\n");
  git(ws, "add", "-A");
  git(ws, "commit", "-q", "-m", "init");
  git(ws, "push", "-q", "origin", "main");

  const names = join(root, "names");
  writeFileSync(names, LABEL_ROLES.filter((r) => r !== "onhold").map((n) => `${n}\n`).join(""));
  const log = join(root, "gh.log");
  writeFileSync(log, "");
  const bin = join(root, "bin");
  mkdirSync(bin);
  writeExecStub(join(bin, "gh"), `#!/bin/sh
printf '%s\\n' "$*" >> "${log}"
case "$1 $2" in
"label list") printf '['; sep=''; while IFS= read -r n; do printf '%s{"name":"%s"}' "$sep" "$n"; sep=,; done < "${names}"; printf ']\\n' ;;
"label create") printf '%s\\n' "$3" >> "${names}" ;;
*) exit 1 ;;
esac
`);
  const table = join(root, "proc.json");
  writeFileSync(table, JSON.stringify(TABLE));
  mkdirSync(join(ws, ".fleet"));
  return {
    ws,
    table,
    env: { ...ENV, PATH: `${bin}:${process.env.PATH}`, FLEET_PROC_TABLE: table },
    ghCalls: () => readFileSync(log, "utf8").split("\n").filter(Boolean),
    heartbeat(state) {
      writeFileSync(join(ws, ".fleet", "heartbeat.json"), typeof state === "string" ? state : JSON.stringify(state));
    },
    receipt({ rotate = "pending", omp = MINE } = {}) {
      const steps = Object.fromEntries(STEP_NAMES.map((name) => [name, { status: "pending" }]));
      steps.rotate = { status: rotate };
      writeFileSync(join(ws, ".fleet", "phase0.json"), JSON.stringify({ run: null, session: "/s", omp, steps }));
    },
  };
}

// Each writer: the call that writes its record, and the record.
const VERBS = [
  { name: "label-map", record: LABEL_MAP_FILE, args: ["set", "--accept-suggestions", "--create"] },
  { name: "ci-workflows", record: CI_WORKFLOWS_FILE, args: ["set", WORKFLOWS[1]] },
];

const run = (w, verb, ...extra) =>
  spawnSync(process.execPath, [script(`${verb.name}.mjs`), ...verb.args, ...extra], { cwd: w.ws, env: w.env, encoding: "utf8" });

const written = (w, verb) => existsSync(join(w.ws, ".fleet", verb.record));

function writes(w, verb, extra = []) {
  const r = run(w, verb, ...extra);
  assert.equal(r.status, 0, `${r.stdout}${r.stderr}`);
  assert.ok(written(w, verb), "the record was not written");
}

// Refused for a live run: nothing written, no label created, the confirmation named.
function refused(w, verb) {
  const r = run(w, verb);
  assert.equal(r.status, LIVE_RUN_EXIT, `${r.stdout}${r.stderr}`);
  assert.equal(written(w, verb), false, "the refused call wrote the record");
  assert.deepEqual(w.ghCalls().filter((c) => c.startsWith("label create")), []);
  assert.ok(r.stderr.includes(RUN_OVER_FLAG), r.stderr);
  return r.stderr;
}

const HOUR = 3_600_000;
const record = (who, at) => ({ ...who, prior: "none", at });
const beat = (at, stopped = "") => ({ at, interval: 300, stopped });

for (const verb of VERBS) {
  test(`${verb.name} set: no heartbeat file, or no controller record, writes`, () => {
    writes(world(), verb);
    const w = world();
    w.heartbeat({ beat: beat(Date.now()) });
    writes(w, verb);
  });

  test(`${verb.name} set: a live run refuses and says how old its last beat is; ${RUN_OVER_FLAG} writes`, () => {
    const w = world();
    const now = Date.now();
    w.heartbeat({ controller: record(FOREIGN, now - HOUR), beat: beat(now - 120_000) });
    assert.match(refused(w, verb), /last beat was 2m/);
    writes(w, verb, [RUN_OVER_FLAG]);
  });

  test(`${verb.name} set: a stop no older than the controller record writes`, () => {
    const w = world();
    const now = Date.now();
    w.heartbeat({ controller: record(FOREIGN, now - HOUR), beat: beat(now - HOUR, "queue drained") });
    writes(w, verb);
  });

  test(`${verb.name} set: a new record beside the previous run's stop is live, right after the start and after the stall window`, () => {
    for (const age of [0, 5 * HOUR]) {
      const w = world();
      const at = Date.now() - age;
      w.heartbeat({ controller: record(FOREIGN, at), beat: beat(at - HOUR, "queue drained") });
      assert.match(refused(w, verb), /it has no beat/);
    }
  });

  test(`${verb.name} set: a crashed run stays live`, () => {
    const w = world();
    const then = Date.now() - 48 * HOUR;
    w.heartbeat({ controller: record(DEAD, then), beat: beat(then + 1000) });
    refused(w, verb);
  });

  test(`${verb.name} set: the run's own controller writes`, () => {
    const w = world();
    w.heartbeat({ controller: record(MINE, Date.now()) });
    writes(w, verb);
  });

  test(`${verb.name} set: a heartbeat file that cannot be judged counts as live`, () => {
    for (const text of ["{not json", "[]", JSON.stringify({ controller: { pid: "x" } })]) {
      const w = world();
      w.heartbeat(text);
      refused(w, verb);
    }
  });

  test(`${verb.name} set: a live record with an unreadable process table refuses`, () => {
    const w = world();
    w.heartbeat({ controller: record(MINE, Date.now()) });
    writeFileSync(w.table, "not json");
    assert.match(refused(w, verb), /process table cannot be read/);
  });

  test(`${verb.name} set: phase 0 writes over a crashed run's record without confirmation`, () => {
    const w = world();
    w.heartbeat({ controller: record(DEAD, Date.now() - 48 * HOUR) });
    w.receipt();
    writes(w, verb);
  });

  test(`${verb.name} set: phase 0's exemption does not reach another omp process, a rotated receipt or a living foreign controller`, () => {
    const dead = record(DEAD, Date.now() - HOUR);
    for (const [label, controller, receipt] of [
      ["receipt names another omp", dead, { omp: FOREIGN }],
      ["receipt names this pid with another start time", dead, { omp: { pid: ME, lstart: "earlier" } }],
      ["receipt names no omp", dead, { omp: null }],
      ["rotate already done", dead, { rotate: "ok" }],
      ["the recorded controller is alive", record(FOREIGN, Date.now() - HOUR), {}],
    ]) {
      const w = world();
      w.heartbeat({ controller });
      w.receipt(receipt);
      assert.ok(refused(w, verb), label);
    }
  });
}

test("a refused answer and a live run exit differently", () => {
  const w = world();
  const bad = spawnSync(process.execPath, [script("ci-workflows.mjs"), "set", ".github/workflows/nope.yml"], { cwd: w.ws, env: w.env, encoding: "utf8" });
  assert.equal(bad.status, 1, bad.stderr);
  assert.notEqual(bad.status, LIVE_RUN_EXIT);
});

test("recipe-prove.mjs has no live-run check", () => {
  assert.doesNotMatch(readFileSync(script("recipe-prove.mjs"), "utf8"), /live-run/);
});
