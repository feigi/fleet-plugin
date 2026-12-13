#!/usr/bin/env node
// batch.mjs — run many replays from the manifest.
//
//   node harness/batch.mjs --entries 1-6 --cells task-high,slow-high --concurrency 2 [--manifest <path>] [--seed <s>]
//        [--max-cost 30] [--max-time 3h] [--review-max-cost N] [--redo] [--dry-run]
//
// * --entries: manifest `order` numbers, e.g. 1-6 or 1,3,7-9 (default: all)
// * per ticket the order of the cells is randomised (seeded: --seed, default the manifest's seed + ticket), so no Cell is
//   systematically first; with --concurrency 1 that is the run order, with more both Cells of a ticket may run at once.
// * a replay that fails (a stage failed, the child crashed) is logged and the batch goes on.
// * every event is appended to runs/batch-log.jsonl. A replay whose result.json exists is skipped (--redo to redo); a half-done
//   replay resumes at its first unfinished stage (replay.mjs skips finished stages).
// * detached: `nohup node harness/batch.mjs ... > runs/batch.out 2>&1 &`; start it again with the same arguments to resume
//   (a pid lock, runs/batch.lock, refuses a second live batch). SIGTERM/SIGINT stop launching and terminate the children.
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { HARNESS_DIR, RUNS_DIR, PLUGIN_DIR, loadManifest, paths, exists, nowIso, readJson, readStage, cellKey, bareCell } from "./lib.mjs";
import { SLEEP_GAP_MS } from "./replay.mjs";
import { parseCli } from "./replay.mjs";

function parseRange(spec, max) {
  if (!spec || spec === true) return Array.from({ length: max }, (_, i) => i + 1);
  const out = [];
  for (const part of String(spec).split(",")) {
    const m = /^(\d+)(?:-(\d+))?$/.exec(part.trim());
    if (!m) throw new Error(`bad --entries ${spec}`);
    const a = Number(m[1]);
    const b = m[2] ? Number(m[2]) : a;
    for (let i = a; i <= b; i++) out.push(i);
  }
  return [...new Set(out)];
}

function rng(seed) {
  let a = parseInt(createHash("sha256").update(String(seed)).digest("hex").slice(0, 8), 16) >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function shuffle(arr, rand) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

const o = parseCli(process.argv.slice(2));
const loaded = loadManifest(o.manifest);
const entries = loaded.manifest.entries;
const orders = o.plan ? [] : parseRange(o.entries, Math.max(...entries.map((e) => e.order)));
const cells = String(o.cells || "task-high,slow-high").split(",").map((s) => s.trim()).filter(Boolean);
for (const c of cells) if (!fs.existsSync(path.join(PLUGIN_DIR, "agents", `fleet-implementer-${c}.agent.md`))) throw new Error(`no agent definition fleet-implementer-${c}`);
const concurrency = Number(o.concurrency || 1);
const seed = o.seed ?? loaded.manifest.seed ?? "replay";
const logFile = path.join(RUNS_DIR, "batch-log.jsonl");
const lockFile = path.join(RUNS_DIR, "batch.lock");
fs.mkdirSync(RUNS_DIR, { recursive: true });
const blog = (ev) => fs.appendFileSync(logFile, `${JSON.stringify({ ts: nowIso(), ...ev })}\n`);

// Jobs. Repeat k of (ticket, cell) is the run key <ticket>-<cell>.r<k> (repeat 1 is the bare name); its own sandbox, everything else identical.
//   --repeats "<order>:<cell>,<order>:<cell>"   adds one more repeat per item (the same item twice adds r2 and r3)
//   --plan <file>                               jobs only from the file: one "<order> <cell> [<repeat>]" per line (comma or blank separated), # comments
const jobFor = (order, cell, rep) => {
  const e = entries.find((x) => x.order === order);
  if (!e) throw new Error(`no manifest entry with order ${order}`);
  if (!fs.existsSync(path.join(PLUGIN_DIR, "agents", `fleet-implementer-${bareCell(cell)}.agent.md`))) throw new Error(`no agent definition fleet-implementer-${cell}`);
  const ck = cellKey(cell, rep);
  return { order, ticket: e.ticket, cell: ck, repeat: rep, key: `${e.ticket}-${ck}` };
};
let jobs = [];
if (o.plan) {
  for (const raw of fs.readFileSync(String(o.plan), "utf8").split("\n")) {
    const line = raw.replace(/#.*/, "").trim();
    if (!line) continue;
    const [ord, cell, rep] = line.split(/[\s,]+/);
    jobs.push(jobFor(Number(ord), cell, Number(rep || 1)));
  }
} else {
  const extra = new Map();
  for (const item of String(o.repeats && o.repeats !== true ? o.repeats : "").split(",").map((x) => x.trim()).filter(Boolean)) {
    const m = /^(\d+):([\w-]+)$/.exec(item);
    if (!m) throw new Error(`bad --repeats item ${item}: want <order>:<cell>`);
    extra.set(Number(m[1]), [...(extra.get(Number(m[1])) ?? []), m[2]]);
  }
  for (const order of orders) {
    const e = entries.find((x) => x.order === order);
    if (!e) {
      console.error(`no manifest entry with order ${order}`);
      continue;
    }
    const mine = cells.map((c) => jobFor(order, c, 1));
    const seen = new Map();
    for (const c of extra.get(order) ?? []) {
      const k = (seen.get(c) ?? 1) + 1;
      seen.set(c, k);
      mine.push(jobFor(order, c, k));
    }
    jobs.push(...shuffle(mine, rng(`${seed}:${e.ticket}`)));
  }
}
if (o["dry-run"]) {
  for (const j of jobs) console.log(`${j.order}\t${j.key}\t${j.repeat > 1 ? `repeat ${j.repeat}` : "first"}\t${exists(paths(j.ticket, j.cell).resultFile) ? "done" : "todo"}`);
  process.exit(0);
}

// pid lock
if (exists(lockFile)) {
  const pid = Number(fs.readFileSync(lockFile, "utf8").trim());
  let alive = false;
  try {
    process.kill(pid, 0);
    alive = true;
  } catch {}
  if (alive) {
    console.error(`another batch is running (pid ${pid}); ${lockFile}`);
    process.exit(3);
  }
}
fs.writeFileSync(lockFile, String(process.pid));

// sleep: keep the machine awake while this process lives (macOS), and log any wall-clock jump of more than 10 minutes between two beats
if (process.platform === "darwin") {
  try {
    const c = spawn("caffeinate", ["-is", "-w", String(process.pid)], { detached: true, stdio: "ignore" });
    c.on("error", () => {});
    c.unref();
  } catch {}
}
let lastBeat = Date.now();
setInterval(() => {
  const now = Date.now();
  if (now - lastBeat > SLEEP_GAP_MS) blog({ event: "wake-gap", gapS: Math.round((now - lastBeat) / 1000), previousBeat: new Date(lastBeat).toISOString() });
  lastBeat = now;
}, 30000).unref();

let stopping = false;
const children = new Set();
for (const sig of ["SIGTERM", "SIGINT"]) {
  process.on(sig, () => {
    stopping = true;
    blog({ event: "signal", signal: sig, children: children.size });
    for (const c of children) c.kill("SIGTERM");
  });
}

const passthrough = [];
for (const k of ["max-cost", "max-time", "review-max-cost", "rule-max-cost", "staleness", "prompt-mode", "controller-model"]) if (o[k] !== undefined && o[k] !== true) passthrough.push(`--${k}`, String(o[k]));
passthrough.push("--manifest", loaded.path);

blog({ event: "batch-start", pid: process.pid, entries: orders, cells, concurrency, seed, jobs: jobs.map((j) => j.key), manifest: loaded.path });

function spawnReplay(j, extra, log) {
  return new Promise((resolve) => {
    const ch = spawn(process.execPath, [path.join(HARNESS_DIR, "replay.mjs"), "run", "--ticket", String(j.ticket), "--cell", j.cell, ...extra, ...passthrough], { stdio: ["ignore", log, log] });
    children.add(ch);
    ch.on("close", (code, signal) => {
      children.delete(ch);
      resolve({ code, signal });
    });
    ch.on("error", (e) => {
      children.delete(ch);
      resolve({ code: null, signal: null, error: String(e) });
    });
  });
}

// A failed review stage is retried once (--from review) before giving up. The failed attempt's sessions stay under sessions/ and are booked
// as failed-attempt Spend by collect (never in the replay's review Spend).
const reviewAttempts = (p) => fs.readdirSync(p.run).filter((f) => /^stage-review\.attempt\d+\.json$/.test(f)).length;

async function runJob(j) {
  const t0 = Date.now();
  const p = paths(j.ticket, j.cell);
  fs.mkdirSync(p.run, { recursive: true });
  const log = fs.openSync(path.join(p.run, "replay.log"), "a");
  blog({ event: "start", ...j });
  let r = await spawnReplay(j, [], log);
  let retried = false;
  while (!stopping && readStage(j.ticket, j.cell, "review")?.status === "failed" && reviewAttempts(p) < 1) {
    blog({ event: "retry-review", ...j, cause: readStage(j.ticket, j.cell, "review")?.error?.split("\n")[0] });
    retried = true;
    r = await spawnReplay(j, ["--from", "review"], log);
  }
  fs.closeSync(log);
  let outcome = null;
  let spend = null;
  let failedSpend = null;
  try {
    const res = readJson(p.resultFile);
    outcome = res.outcome;
    spend = res.totalSpendUsd;
    failedSpend = res.failedAttemptsSpendUsd;
  } catch {}
  blog({ event: r.code === 0 ? "done" : "failed", ...j, exitCode: r.code, signal: r.signal, error: r.error, retriedReview: retried, wallS: Math.round((Date.now() - t0) / 1000), outcome, totalSpendUsd: spend, failedAttemptsSpendUsd: failedSpend });
}

const queue = jobs.filter((j) => {
  if (!o.redo && exists(paths(j.ticket, j.cell).resultFile)) {
    blog({ event: "skip", ...j, reason: "result.json exists" });
    return false;
  }
  return true;
});
async function worker() {
  while (!stopping && queue.length) await runJob(queue.shift());
}
try {
  await Promise.all(Array.from({ length: concurrency }, worker));
} finally {
  blog({ event: "batch-end", stopped: stopping, remaining: queue.map((j) => j.key) });
  try {
    fs.unlinkSync(lockFile);
  } catch {}
}
