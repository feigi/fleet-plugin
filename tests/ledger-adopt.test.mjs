// `ledger.mjs adopt`: moves the controller record to the calling run's omp
// process when the recorded one is gone, and changes nothing otherwise. Every
// call is its own process against a scratch `--file` ledger, and reads its
// process tree from a FLEET_PROC_TABLE fixture, never from `ps`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPT = fileURLToPath(new URL("../plugin/scripts/ledger.mjs", import.meta.url));

// A ledger `load()` would refuse (two drain markers): adopt must not care.
const LEDGER = "# Fleet run ledger\n\n## Rows\n\n- #7 impl-7\n\n## Drain\n\n- budget\n- a second marker\n";

// A pid no process holds. The omp that runs the calls is this test's parent:
// alive, and in the chain the table describes.
const GONE = 2_000_000_003;
const OMP = process.ppid;
const CHAIN = {
  [process.pid]: { ppid: OMP, argv: [process.execPath, "--test"], lstart: "runner-start" },
  [OMP]: { ppid: 1, argv: ["bun", "/home/u/.bun/bin/omp"], lstart: "omp-start" },
};
const NO_OMP = { [process.pid]: { ppid: 1, argv: [process.execPath, "--test"], lstart: "runner-start" } };

const AT = 1_700_000_000_000;
const record = (pid, lstart, prior = "ancestor") => ({ pid, lstart, prior, at: AT });

function fixture(t, { controller = null, table = CHAIN, beatText = null } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "ledger-adopt-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, "ledger.md");
  writeFileSync(file, LEDGER);
  const beatFile = join(dir, "heartbeat.json");
  const beat = { at: AT + 1, interval: 300, stopped: "" };
  if (beatText !== null) writeFileSync(beatFile, beatText);
  else if (controller !== null) writeFileSync(beatFile, JSON.stringify({ quiet: 2, digest: "d", beat, acted: { at: AT + 2 }, controller }));
  const tableFile = join(dir, "proc-table.json");
  writeFileSync(tableFile, typeof table === "string" ? table : JSON.stringify(table));
  const raw = () => (existsSync(beatFile) ? readFileSync(beatFile, "utf8") : null);
  return {
    file, beat, raw,
    state: () => JSON.parse(raw()),
    adopt: (env = {}) => spawnSync(process.execPath, [SCRIPT, "--file", file, "adopt"], {
      cwd: dir, encoding: "utf8", env: { ...process.env, FLEET_PROC_TABLE: tableFile, ...env },
    }),
  };
}

function refuses(f, shows) {
  const before = f.raw();
  const r = f.adopt();
  assert.equal(r.status, 2, r.stdout + r.stderr);
  assert.match(r.stderr, shows);
  assert.equal(f.raw(), before, "a refusal leaves the record byte-identical");
  assert.equal(readFileSync(f.file, "utf8"), LEDGER);
}

test("adopt: a dead recorded controller is replaced by this run's omp, keeping at and prior, leaving the ledger alone", (t) => {
  for (const [label, controller] of [
    ["a gone pid", record(GONE, "old-start")],
    ["a reused pid", record(OMP, "an-earlier-process", "dead")],
  ]) {
    const f = fixture(t, { controller });
    const before = Date.now();
    const r = f.adopt();
    assert.equal(r.status, 0, `${label}: ${r.stderr}`);
    const state = f.state();
    assert.deepEqual(state.controller, { ...controller, pid: OMP, lstart: "omp-start" }, label);
    assert.ok(state.acted.at >= before && state.acted.at <= Date.now(), `${label}: acted is stamped by the adoption`);
    assert.deepEqual({ quiet: state.quiet, digest: state.digest, beat: state.beat }, { quiet: 2, digest: "d", beat: f.beat }, label);
    assert.equal(readFileSync(f.file, "utf8"), LEDGER, label);
  }
});

test("adopt: an ancestor's record, or none, changes nothing and exits 0", (t) => {
  for (const [label, opts] of [
    ["ancestor", { controller: record(OMP, "omp-start") }],
    ["no record", {}],
    ["no record, and a process table that cannot be read", { table: "not json" }],
  ]) {
    const f = fixture(t, opts);
    const before = f.raw();
    const r = f.adopt();
    assert.equal(r.status, 0, `${label}: ${r.stderr}`);
    assert.equal(f.raw(), before, `${label}: the record and acted are untouched`);
    assert.equal(readFileSync(f.file, "utf8"), LEDGER, label);
  }
});

test("adopt: an alive controller that is not an ancestor is refused, naming its pid", (t) => {
  const child = spawn("sleep", ["300"], { stdio: "ignore" });
  t.after(() => child.kill("SIGKILL"));
  const table = { ...CHAIN, [child.pid]: { ppid: 1, argv: ["bun", "/x/omp"], lstart: "other-start" } };
  refuses(fixture(t, { controller: record(child.pid, "other-start"), table }), new RegExp(`controller pid ${child.pid}\\b.*alive`));
});

test("adopt takes the write lock: a live holder keeps it from moving the record", (t) => {
  const f = fixture(t, { controller: record(GONE, "old-start") });
  const before = f.raw();
  writeFileSync(`${f.file}.lock`, String(process.pid));
  const r = f.adopt({ LEDGER_LOCK_TIMEOUT_MS: "200" });
  assert.equal(r.status, 2, r.stdout + r.stderr);
  assert.match(r.stderr, /cannot lock/);
  assert.equal(f.raw(), before);
});

test("adopt: an unreadable process table or a degraded heartbeat file is refused", (t) => {
  refuses(fixture(t, { controller: record(OMP, "omp-start"), table: "not json" }), /cannot read the process table.*the controller recorded in .* cannot be judged/);
  refuses(fixture(t, { beatText: "{bad" }), /heartbeat\.json is not JSON/);
});

test("adopt: a dead controller with no omp above the call is refused", (t) => {
  refuses(fixture(t, { controller: record(GONE, "old-start"), table: NO_OMP }), /no omp process/);
});
