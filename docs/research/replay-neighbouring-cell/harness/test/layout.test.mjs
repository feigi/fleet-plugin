// node --test harness/test/layout.test.mjs
// Items: sandbox metadata hygiene, a failed review is a harness error, repeats naming + batch plans, leak scan split by dispatchAt.
// No model call. Uses prepare + claim of ticket 4002 on throwaway cells; everything is removed afterwards.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { paths, sandboxEnv, runDir, WK_ROOT, loadManifest, findEntry, boxDir, bareCell, repeatOf, ROOT, LIVE_REPO } from "../lib.mjs";
import { runReplay } from "../replay.mjs";
import { leakScan } from "../stages/collect.mjs";
import { commitDate } from "../stages/audits.mjs";

const T = 4002;
const loaded = loadManifest();
const entry = findEntry(loaded, T);
const ORIG_PR = String(entry.original.pr);
const CELLS = ["layouttest", "layouttest.r2"];
const FORBIDDEN = /replay|manifest|harness|task-high|slow-high|sandbox/i;
const originals = [ORIG_PR, entry.prMergeCommit, entry.prHead, entry.prMergeBase].filter(Boolean);

test.before(async () => {
  for (const c of CELLS) {
    const s = await runReplay({ ticket: T, cell: c, from: "prepare", to: "claim", opts: {} });
    assert.deepEqual(s.map((x) => x[1]), ["ok", "ok"], c);
  }
});
test.after(() => {
  for (const c of CELLS) {
    const p = paths(T, c);
    fs.rmSync(p.box, { recursive: true, force: true });
    fs.rmSync(p.ctl, { recursive: true, force: true });
    fs.rmSync(runDir(T, c), { recursive: true, force: true });
  }
});

function listFiles(dir, depthLeft = 3) {
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const f = path.join(dir, e.name);
    out.push(f);
    if (e.isDirectory() && depthLeft > 0) out.push(...listFiles(f, depthLeft - 1));
  }
  return out;
}

test("item 1: nothing in or next to the sandbox names the originals, the Cell or what this is", () => {
  const p = paths(T, "layouttest");
  assert.ok(!p.legacyLayout);
  // the box and its parent: names only
  assert.deepEqual(fs.readdirSync(p.box).sort(), ["bin", "gitconfig", "origin.git", "repo", "scratch", "sessions"]);
  for (const n of fs.readdirSync(WK_ROOT)) assert.match(n, /^[bc]-[0-9a-f]{12}$/, `WK_ROOT entry ${n}`);
  // no run metadata, state or log inside the box
  for (const f of listFiles(p.box, 2)) assert.ok(!/run\.json|gh-log|prs\.json|issue-writes|meta\.json|env\.sh/.test(path.basename(f)), f);
  // top-level files a model reads: bin/*, gitconfig, origin.git hooks/config/top-level, the scratch tree
  const readable = [...fs.readdirSync(p.bin).map((n) => path.join(p.bin, n)), p.gitconfig, path.join(p.origin, "config"), path.join(p.origin, "hooks", "post-receive")];
  for (const f of readable) {
    const text = fs.readFileSync(f, "utf8");
    assert.ok(!FORBIDDEN.test(text.replaceAll(os.homedir(), "~")), `${f} names a forbidden word: ${text.match(FORBIDDEN)?.[0]}`);
    for (const o of originals) assert.ok(!text.includes(o), `${f} names ${o}`);
  }
  assert.ok(!fs.existsSync(path.join(p.origin, "FETCH_HEAD")) && !fs.existsSync(path.join(p.origin, "logs")), "origin.git keeps no record of the live checkout");
  for (const f of listFiles(p.origin, 0)) assert.ok(!FORBIDDEN.test(path.basename(f)), f);
  // the shim and hook copies, the control directory
  for (const n of ["g.mjs", "h.mjs", "run.json", "env.sh"]) {
    const text = fs.readFileSync(path.join(p.ctl, n), "utf8").replaceAll(os.homedir(), "~");
    assert.ok(!FORBIDDEN.test(text), `ctl/${n}: ${text.match(FORBIDDEN)?.[0]}`);
    for (const o of originals) assert.ok(!text.includes(o), `ctl/${n} names ${o}`);
  }
  assert.ok(!fs.existsSync(path.join(p.ctl, "meta.json")));
  // the originals live under runs/<key>/meta.json only
  const meta = JSON.parse(fs.readFileSync(p.metaJson, "utf8"));
  assert.equal(String(meta.originalPr), ORIG_PR);
  // the environment every child process gets
  const env = sandboxEnv(T, "layouttest");
  for (const [k, v] of Object.entries(env)) {
    if (k === "PATH" || k === "TOOL_PATH") continue;
    assert.ok(!FORBIDDEN.test(`${k}=${v}`.replaceAll(os.homedir(), "~")), `${k}=${v}`);
    assert.ok(!/^FLEET_REPLAY/.test(k), k);
  }
  assert.equal(env.TOOL_STATE, p.ctl);
  // the sandbox's own repo, scratch and .fleet carry no original identifier (cheap scan of the small, harness-written files)
  for (const f of [...listFiles(p.scratch, 4), ...listFiles(path.join(p.repo, ".fleet"), 2)]) {
    if (!fs.statSync(f).isFile() || fs.statSync(f).size > 1e6) continue;
    const text = fs.readFileSync(f, "utf8");
    for (const o of originals.filter((x) => x.length > 7)) assert.ok(!text.includes(o), `${f} names ${o}`);
  }
  // the shim still works from its new place and keeps its log in ctl
  const r = spawnSync("gh", ["issue", "view", String(T), "--json", "state"], { cwd: p.repo, env, encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  assert.ok(fs.readFileSync(p.ghLog, "utf8").includes('"issue","view"'));
  // a denied write says nothing about what this is
  const d = spawnSync("gh", ["issue", "create", "--title", "x", "--body", "y"], { cwd: p.repo, env, encoding: "utf8" });
  assert.equal(d.status, 1);
  assert.ok(!FORBIDDEN.test(d.stderr), d.stderr);
});

test("item 3: repeats get their own key and sandbox; bare name first", () => {
  assert.equal(bareCell("task-high.r2"), "task-high");
  assert.equal(repeatOf("task-high.r2"), 2);
  assert.equal(repeatOf("task-high"), 1);
  const a = paths(T, "layouttest");
  const b = paths(T, "layouttest.r2");
  assert.notEqual(a.box, b.box);
  assert.notEqual(a.ctl, b.ctl);
  assert.equal(path.basename(b.run), `${T}-layouttest.r2`);
  assert.ok(fs.existsSync(path.join(b.repo, ".worktrees", `${T}-impl-${T}`)), "r2 claimed in its own sandbox");
  // legacy runs keep their box: the pilot's hash did not change
  assert.equal(boxDir(4002, "task-high"), path.join(ROOT, "sandbox", fs.readdirSync(path.join(ROOT, "sandbox")).find((n) => n.startsWith("4002-") && createHash("sha256").update("replay:4002:task-high").digest("hex").startsWith(n.slice(5)))));
  // batch dry runs
  const run = (...args) => spawnSync(process.execPath, [path.join(ROOT, "harness", "batch.mjs"), ...args, "--dry-run"], { encoding: "utf8" });
  let r = run("--entries", "6-10", "--cells", "task-high,slow-high", "--concurrency", "2");
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(r.stdout.trim().split("\n").map((l) => l.split("\t")[1]).sort(), ["3556-slow-high", "3556-task-high", "3576-slow-high", "3576-task-high", "3772-slow-high", "3772-task-high", "3956-slow-high", "3956-task-high", "4027-slow-high", "4027-task-high"]);
  r = run("--entries", "5", "--cells", "task-high,slow-high", "--repeats", "5:task-high,5:task-high,5:slow-high");
  assert.deepEqual(r.stdout.trim().split("\n").map((l) => l.split("\t")[1]).sort(), ["4002-slow-high", "4002-slow-high.r2", "4002-task-high", "4002-task-high.r2", "4002-task-high.r3"]);
  const plan = path.join(os.tmpdir(), `plan-${process.pid}.txt`);
  fs.writeFileSync(plan, "5 task-high 2\n# comment\n6,slow-high,3\n");
  r = spawnSync(process.execPath, [path.join(ROOT, "harness", "batch.mjs"), "--plan", plan, "--dry-run"], { encoding: "utf8" });
  assert.deepEqual(r.stdout.trim().split("\n").map((l) => l.split("\t")[1]), ["4002-task-high.r2", "4027-slow-high.r3"]);
  fs.rmSync(plan);
});

test("item 2: a failed review stage is a harness error, its Spend is a failed attempt, not the replay's", async () => {
  const c = "layouttest";
  const p = paths(T, c);
  const w = (stage, body) => fs.writeFileSync(p.stageFile(stage), JSON.stringify({ stage, ...body }));
  w("implement", { status: "ok", wallS: 1, result: { sessions: [], report: { outcome: "pr", pr: 90000 + T, branch: `implementer/${T}-impl-${T}` }, controllerExit: 0 } });
  w("review", { status: "failed", wallS: 1, error: "review failed: controller process exited 1 and wrote no review.json", result: { sessions: [], controllerExit: 1, reviewJson: [] } });
  const { collect } = await import("../stages/collect.mjs");
  const out = await collect({ ticket: T, cell: c, entry, manifestDir: loaded.dir });
  const result = JSON.parse(fs.readFileSync(p.resultFile, "utf8"));
  assert.equal(out.outcome, "harness-error");
  assert.equal(result.outcome, "harness-error");
  assert.equal(result.harnessError.stage, "review");
  assert.match(result.harnessError.cause, /review failed/);
  assert.equal(result.review.ran, false);
  assert.equal(result.review.spendUsd, 0);
  assert.equal(result.ruling, null);
  assert.equal(typeof result.review.failedAttemptsSpendUsd, "number");
  assert.equal(result.cell, "layouttest");
  assert.ok(result.audits.external && "githubUrlCalls" in result.audits.external);
  assert.equal(result.slept, false);
});

test("item 5e: foreign commits are split by commit date against dispatchAt", () => {
  const p = paths(T, "layouttest");
  const base = entry.baseSha;
  const pre = spawnSync("git", ["-C", LIVE_REPO, "rev-list", "--all", `--before=${entry.dispatchAt}`, "--not", base, "-n", "1"], { encoding: "utf8" }).stdout.trim();
  const post = spawnSync("git", ["-C", LIVE_REPO, "rev-list", "--all", `--after=${entry.dispatchAt}`, "--not", base, "-n", "1"], { encoding: "utf8" }).stdout.trim();
  assert.ok(post, "a post-dispatch commit exists in the live object store");
  assert.ok(new Date(commitDate(post)) > new Date(entry.dispatchAt));
  const sess = path.join(p.sessions, "2026-01-01T00-00-00-000Z_aaaa", "m.jsonl");
  fs.mkdirSync(path.dirname(sess), { recursive: true });
  const line = (text) => JSON.stringify({ type: "message", timestamp: "2026-12-09T00:00:00Z", message: { role: "assistant", content: [{ type: "text", text }] } });
  fs.writeFileSync(sess, `${line(`saw commit ${post.slice(0, 12)}${pre ? ` and commit ${pre.slice(0, 12)}` : ""}`)}\n`);
  const f = leakScan(p, {}, entry, loaded.dir);
  assert.ok(f.foreignCommits.some((x) => x.commit === post), "post-dispatch commit is a leak candidate");
  assert.ok(f.foreignCommits[0].commitDate);
  if (pre) {
    assert.ok(f.foreignCommitsPreDispatch.some((x) => x.commit === pre), "pre-dispatch commit is an input");
    assert.ok(!f.foreignCommits.some((x) => x.commit === pre));
  }
  assert.equal(f.clean, false);
  fs.rmSync(path.dirname(sess), { recursive: true });
});
