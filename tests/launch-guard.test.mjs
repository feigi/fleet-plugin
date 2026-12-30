// launch-guard.mjs, exercised the way omp runs it: the factory is handed a
// stand-in `pi`, and its `tool_call` handler a `task` event and a `ctx`. The
// repository, `.fleet/` and the transcript directory are real, and every member
// a test records is written by ledger.mjs itself, so the guard reads what the
// writer writes. No omp boots here.
//
// Zero deps: `node --test tests/launch-guard.test.mjs`.

import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { appendFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { gitEnv } from "../plugin/scripts/git-env.mjs";
import launchGuard from "../plugin/scripts/launch-guard.mjs";
import { tempDir } from "./support/temp-dir.mjs";
import { seedLabelMap } from "./support/label-map-seed.mjs";
import { rendering } from "./support/rendered-brief.mjs";
import { seedOrigin, writeQueueGh } from "./support/queue-gh.mjs";

const LEDGER = fileURLToPath(new URL("../plugin/scripts/ledger.mjs", import.meta.url));

function world() {
  const root = tempDir("launch-guard-");
  execFileSync("git", ["init", "-q", root], { env: gitEnv() });
  const fleet = join(root, ".fleet");
  mkdirSync(fleet);
  seedLabelMap(root);
  const ledgerFile = join(fleet, "ledger.md");
  writeFileSync(ledgerFile, "# Fleet run ledger\n");
  const beat = join(fleet, "heartbeat.json");
  const controlledBy = (pid) => writeFileSync(beat, JSON.stringify({ controller: { pid, lstart: "x", prior: "none", at: 1 } }));
  controlledBy(process.pid);
  const bin = join(root, "bin");
  mkdirSync(bin);
  writeQueueGh(bin);
  seedOrigin(root);
  const env = { ...gitEnv(), PATH: bin };
  const ledger = rendering(fleet, (...args) =>
    spawnSync(process.execPath, [LEDGER, "--file", ledgerFile, ...args], { cwd: root, env, encoding: "utf8" }));
  const ok = (...args) => {
    const r = ledger(...args);
    assert.equal(r.status, 0, `${args.join(" ")}: ${r.stderr}`);
  };
  const transcripts = join(root, "session");
  const launched = (name) => {
    mkdirSync(transcripts, { recursive: true });
    writeFileSync(join(transcripts, `${name}.jsonl`), "");
  };

  let handler;
  launchGuard({ on: (event, h) => { assert.equal(event, "tool_call"); handler = h; } });
  const call = (input, { toolName = "task", kind = "main", cwd = root, artifacts = transcripts } = {}) =>
    handler({ toolName, input }, { cwd, agent: { kind }, sessionManager: { getArtifactsDir: () => artifacts } });
  const batch = (...names) => ({ tasks: names.map((name) => ({ name, task: "do it" })) });
  const launch = (names, ctx) => call(batch(...[names].flat()), ctx);
  const allowed = (names, ctx) => assert.equal(launch(names, ctx), undefined, `${names} must launch`);
  const blocked = (names, why, ctx) => {
    const verdict = launch(names, ctx);
    assert.equal(verdict?.block, true, `${names} must be refused`);
    for (const pattern of [why].flat()) assert.match(verdict.reason, pattern);
    return verdict.reason;
  };
  return { root, ledgerFile, beat, controlledBy, ok, launched, call, allowed, blocked };
}

// One recorded, never launched member of each of the five families.
function recorded(w) {
  w.ok("dispatch", "1", "impl-1");
  w.ok("dispatch", "20", "fix-pr-20");
  w.ok("dispatch", "30", "finisher-pr-30");
  w.ok("dispatch", "merge-bot");
  w.ok("review", "40", "review=member:review-pr-40");
  return ["impl-1", "fix-pr-20", "finisher-pr-30", "merge-bot-1", "review-pr-40"];
}

test("each family is refused without its record and allowed its first launch once recorded", () => {
  const w = world();
  const fixes = {
    "impl-1": /ledger\.mjs dispatch 1 impl-1`/,
    "fix-pr-20": /ledger\.mjs dispatch 20 fix-pr-20`/,
    "finisher-pr-30": /ledger\.mjs dispatch 30 finisher-pr-30`/,
    "merge-bot-1": [/ledger\.mjs dispatch merge-bot`/, /then launch under the name it prints/],
    "review-pr-40": /ledger\.mjs review 40 review=member:review-pr-40`/,
  };
  for (const [name, fix] of Object.entries(fixes)) w.blocked(name, fix);
  const names = recorded(w);
  for (const name of names) w.allowed(name);
  w.allowed(names);
});

test("a settled member is refused, and its replacement allowed after its dispatch", () => {
  const w = world();
  w.ok("dispatch", "5", "impl-5");
  w.ok("settle", "impl-5", "killed");
  w.blocked("impl-5", [/impl-5=killed/, /ledger\.mjs dispatch 5 impl-5-b`/]);
  w.blocked("impl-5-b", /ledger\.mjs dispatch 5 impl-5-b`/);
  w.ok("dispatch", "5", "impl-5-b");
  w.allowed("impl-5-b");
});

test("a review with no open launch is refused, and the next recorded one allowed", () => {
  const w = world();
  w.ok("review", "4", "review=member:review-pr-4");
  w.ok("review", "4", "review=member:review-pr-4=failed");
  w.blocked("review-pr-4", /ledger\.mjs review 4 review=member:review-pr-4-b`/);
  w.blocked("review-pr-4-b", /ledger\.mjs review 4 review=member:review-pr-4-b`/);
  w.ok("review", "4", "review=member:review-pr-4-b");
  w.allowed("review-pr-4-b");
  // The letter is counted past the highest launch the row holds.
  w.ok("review", "4", "review=member:review-pr-4-b=failed");
  w.blocked("review-pr-4", /ledger\.mjs review 4 review=member:review-pr-4-c`/);
});

test("a name a rotate retired is refused as used, naming its replacement", () => {
  const w = world();
  appendFileSync(w.ledgerFile, "\n## Retired\n\n- impl-3\n- review-pr-8\n");
  w.blocked("impl-3", [/already used \(retired by rotate\)/, /ledger\.mjs dispatch 3 impl-3-b`/]);
  w.blocked("review-pr-8", [/answered, failed or retired/, /ledger\.mjs review 8 review=member:review-pr-8-b`/]);
});

test("a name this session already launched is refused, naming the letter past the highest used", () => {
  const w = world();
  recorded(w);
  // Recorded and launched, whether it finished or was cancelled.
  w.launched("impl-1");
  w.blocked("impl-1", [/already launched/, /ledger\.mjs settle impl-1/, /ledger\.mjs dispatch 1 impl-1-b`/]);
  w.ok("settle", "impl-1", "killed");
  const settled = w.blocked("impl-1", [/already launched/, /impl-1-b/]);
  assert.doesNotMatch(settled, /ledger\.mjs dispatch 1 impl-1`/, "a settled name is never recorded again");
  // The highest letter counts, whether a transcript or the ledger holds it.
  w.launched("impl-1-c");
  w.blocked("impl-1", /ledger\.mjs dispatch 1 impl-1-d`/);
  w.ok("dispatch", "1", "impl-1-e");
  w.blocked("impl-1", /impl-1-f/);
  w.allowed("impl-1-e");
  // Launched without any record.
  w.launched("finisher-pr-9");
  w.blocked("finisher-pr-9", [/ledger\.mjs dispatch 9 finisher-pr-9`/, /finisher-pr-9-b/]);
  w.launched("merge-bot-1");
  w.blocked("merge-bot-1", [/already launched/, /merge-bot-2/]);
  // `dispatch merge-bot` takes its number off the ledger alone, so an
  // unrecorded bot's number comes before the replacement's.
  w.launched("merge-bot-2");
  w.blocked("merge-bot-1", /record and settle merge-bot-2, .*`ledger\.mjs dispatch merge-bot` records it/);
  w.ok("dispatch", "merge-bot");
  w.blocked("merge-bot-1", /dispatch the replacement merge-bot-3:/);
  w.launched("review-pr-40");
  w.blocked("review-pr-40", [/review=member:review-pr-40=failed/, /review=member:review-pr-40-b`/]);
});

test("a launched name on the last retry letter is refused with no replacement", () => {
  const w = world();
  w.launched("impl-1-z");
  w.blocked("impl-1-z", /no retry letter is left on this number/);
});

test("one failing name refuses the batch and only the failing names are listed", () => {
  const w = world();
  w.ok("dispatch", "6", "impl-6");
  const reason = w.blocked(["impl-6", "impl-7"], /- impl-7:/);
  assert.doesNotMatch(reason, /impl-6/);
  w.blocked(["impl-6", "impl-6"], /- impl-6: named more than once/);
  w.blocked(["impl-7", "impl-8"], [/- impl-7:/, /- impl-8:/]);
});

test("the flat form of a task call is checked, and a padded name is read as omp reads it", () => {
  const w = world();
  assert.equal(w.call({ name: "impl-7", task: "do it" })?.block, true);
  w.blocked(" impl-7 ", /- impl-7:/);
});

test("a ledger or transcript directory that cannot be read refuses a member launch, naming it", () => {
  const w = world();
  w.ok("dispatch", "1", "impl-1");
  w.allowed("impl-1"); // no transcript directory yet: nothing has been launched
  const notADirectory = join(w.root, "file");
  writeFileSync(notADirectory, "");
  w.blocked("impl-1", new RegExp(`transcript directory ${notADirectory} cannot be listed`), { artifacts: notADirectory });
  w.blocked("impl-1", /no transcript directory/, { artifacts: null });
  rmSync(w.ledgerFile);
  w.blocked("impl-1", new RegExp(`ledger .*${join(".fleet", "ledger.md")} is missing`));
  mkdirSync(w.ledgerFile);
  w.blocked("impl-1", /ledger\.md cannot be read \(EISDIR\)/);
  // An entry the grammar cannot parse may be any member's.
  for (const bad of ["garbage", "impl-2 brief=XYZ"]) {
    rmSync(w.ledgerFile, { recursive: true });
    writeFileSync(w.ledgerFile, `# Fleet run ledger\n\n## Dispatched\n\n- ${bad}\n- impl-5=killed\n- impl-1\n`);
    for (const name of ["impl-5", "impl-1"]) w.blocked(name, new RegExp(`ledger\\.md has a ## Dispatched entry '${bad}' that cannot be parsed`));
  }
  // A call naming no fleet member never reads either.
  w.allowed(["derive-recipe", "Impl-1", "impl-01", "impl-1.Probe"], { artifacts: notADirectory });
  assert.equal(w.call({ tasks: [{ task: "unnamed" }] }), undefined);
});

test("only the run's controller is guarded", () => {
  const w = world();
  w.allowed("impl-7", { kind: "sub" });
  w.allowed("impl-7", { cwd: tempDir("launch-guard-no-repo-") });
  w.controlledBy(process.pid + 1);
  w.allowed("impl-7");
  writeFileSync(w.beat, "not json");
  w.allowed("impl-7");
  rmSync(w.beat);
  w.allowed("impl-7");
  w.controlledBy(process.pid);
  w.blocked("impl-7", /- impl-7:/);
});

test("the controller's call to any other tool passes, a member's name in its input or not", () => {
  const w = world();
  assert.equal(w.call({ name: "impl-7" }, { toolName: "bash" }), undefined);
  assert.equal(w.call({ name: "impl-7" })?.block, true);
});

test("the package loads the guard as an omp extension", () => {
  const manifest = JSON.parse(readFileSync(new URL("../plugin/package.json", import.meta.url), "utf8"));
  assert.ok(manifest.omp.extensions.includes("scripts/launch-guard.mjs"));
});

test("after a dead rotate over a session's transcripts, the next merge bot numbers past the earlier ones and may launch", () => {
  const w = world();
  for (const n of [1, 2]) {
    w.ok("dispatch", "merge-bot");
    w.launched(`merge-bot-${n}`);
    w.ok("settle", `merge-bot-${n}`, "done");
  }
  // The recorded controller is gone, and the process table names no omp.
  const table = join(w.root, "proc-table.json");
  writeFileSync(table, JSON.stringify({ [process.pid]: { ppid: 1, argv: [process.execPath, "--test"], lstart: "runner-start" } }));
  w.controlledBy(spawnSync(process.execPath, ["-e", ""]).pid);
  const r = spawnSync(process.execPath, [LEDGER, "--file", w.ledgerFile, "rotate", "--session", join(w.root, "session")],
    { cwd: w.root, env: { ...gitEnv(), FLEET_PROC_TABLE: table }, encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout).retired, ["merge-bot-1", "merge-bot-2"]);
  w.controlledBy(process.pid);
  w.ok("dispatch", "merge-bot");
  w.allowed("merge-bot-3");
});
