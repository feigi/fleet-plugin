#!/usr/bin/env node
// replay.mjs — one replay of a manifest entry on a Cell, staged and resumable.
//
//   node harness/replay.mjs run --ticket <N> --cell <cell> [--manifest <path>] [--from <stage>] [--to <stage>]
//        [--repeat <k>] [--max-cost 30] [--max-time 3h] [--review-max-cost 30] [--staleness <text>] [--prompt-mode pointer|inline]
//   node harness/replay.mjs stage <name> --ticket <N> --cell <cell> ...   (one stage, forced)
//   node harness/replay.mjs status [--ticket <N>]                        (one line per run)
//   node harness/replay.mjs refresh-gitconfig --ticket <N> --cell <cell>
//
// Stages: prepare claim implement review rule collect. Each writes runs/<N>-<cell>/stage-<name>.json; a stage whose
// file says status ok|skipped is not redone on re-run; --from <stage> redoes that stage and everything after it.
import fs from "node:fs";
import path from "node:path";
import {
  bareCell, STAGES, RUNS_DIR, DEFAULT_MANIFEST, paths, loadManifest, findEntry, stageDone, writeStage, readStage, readJson, writeJson, exists, nowIso, log, runDir,
} from "./lib.mjs";

export function parseCli(argv) {
  const o = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("--")) {
      const eq = a.indexOf("=");
      const k = eq > 0 ? a.slice(2, eq) : a.slice(2);
      if (eq > 0) o[k] = a.slice(eq + 1);
      else if (i + 1 < argv.length && !argv[i + 1].startsWith("--")) o[k] = argv[++i];
      else o[k] = true;
    } else o._.push(a);
  }
  return o;
}

async function loadStage(name) {
  switch (name) {
    case "prepare": return (await import("./stages/prepare.mjs")).prepare;
    case "claim": return (await import("./stages/claim.mjs")).claim;
    case "implement": return (await import("./stages/implement.mjs")).implement;
    case "review": return (await import("./stages/review.mjs")).review;
    case "rule": return (await import("./stages/rule.mjs")).rule;
    case "collect": return (await import("./stages/collect.mjs")).collect;
    default: throw new Error(`unknown stage ${name}`);
  }
}

export const SLEEP_GAP_MS = 10 * 60 * 1000;
const HEARTBEAT_MS = 30 * 1000;

// Heartbeat of a running stage: when the wall clock jumps by more than 10 minutes between two beats the machine slept (or the process was
// suspended); the jump is appended to runs/<key>/slept.json and result.json says slept: true.
export function startHeartbeat(ticket, cell, stage) {
  let last = Date.now();
  const f = path.join(runDir(ticket, cell), "slept.json");
  const t = setInterval(() => {
    const now = Date.now();
    if (now - last > SLEEP_GAP_MS) {
      let cur = [];
      try {
        cur = readJson(f);
      } catch {}
      cur.push({ stage, at: new Date(now).toISOString(), previousBeat: new Date(last).toISOString(), gapS: Math.round((now - last) / 1000) });
      writeJson(f, cur);
      log(`${ticket}-${cell}: wall clock jumped ${Math.round((now - last) / 1000)}s during ${stage}: slept`);
    }
    last = now;
  }, HEARTBEAT_MS);
  t.unref();
  return () => clearInterval(t);
}

// A stage function may return { __skipped: reason }, or { __failed: cause, ...result }: failed, with its result kept for the record.
export async function runStage(name, ctx) {
  const { ticket, cell } = ctx;
  const t0 = Date.now();
  const startedAt = nowIso();
  log(`${ticket}-${cell}: stage ${name} start`);
  // an earlier attempt of this stage that did not succeed is kept as stage-<name>.attempt<k>.json
  const prev = paths(ticket, cell).stageFile(name);
  if (exists(prev)) {
    let k = 1;
    while (exists(prev.replace(/\.json$/, `.attempt${k}.json`))) k++;
    if (name !== "collect") fs.copyFileSync(prev, prev.replace(/\.json$/, `.attempt${k}.json`));
  }
  const stopBeat = startHeartbeat(ticket, cell, name);
  let status = "ok";
  let result;
  let error;
  try {
    const fn = await loadStage(name);
    result = await fn(ctx);
    if (result && result.__skipped) {
      status = "skipped";
      result = { reason: result.__skipped };
    } else if (result && result.__failed) {
      status = "failed";
      error = String(result.__failed);
      const { __failed, ...rest } = result;
      result = rest;
    }
  } catch (e) {
    status = "failed";
    error = String(e && e.stack ? e.stack : e);
  }
  stopBeat();
  const body = { status, startedAt, endedAt: nowIso(), wallS: Math.round((Date.now() - t0) / 100) / 10, ...(error ? { error } : {}), ...(result ? { result } : {}) };
  writeStage(ticket, cell, name, body);
  log(`${ticket}-${cell}: stage ${name} ${status} in ${body.wallS}s${error ? `: ${error.split("\n")[0]}` : ""}`);
  return body;
}

export async function runReplay({ ticket, cell, manifest: manifestPath, from, to, opts = {} }) {
  const loaded = loadManifest(manifestPath);
  const entry = findEntry(loaded, ticket);
  const ctx = { ticket: Number(ticket), cell, entry, manifestDir: loaded.dir, manifestPath: loaded.path, opts };
  fs.mkdirSync(runDir(ticket, cell), { recursive: true });
  const fromIdx = from ? STAGES.indexOf(from) : 0;
  if (fromIdx < 0) throw new Error(`--from ${from}: unknown stage`);
  const toIdx = to ? STAGES.indexOf(to) : STAGES.length - 1;
  const last = STAGES.length - 1;
  const summary = [];
  let ranAny = false;
  let failed = false;
  for (let i = 0; i <= toIdx; i++) {
    const s = STAGES[i];
    if (failed && s !== "collect") continue;
    // collect is the record of the run: it is redone whenever an earlier stage ran in this invocation
    const force = (from && i >= fromIdx) || (s === "collect" && ranAny);
    if (!force && stageDone(ticket, cell, s)) {
      summary.push([s, "done"]);
      continue;
    }
    if (failed && (toIdx < last || i < 2)) break;
    const b = await runStage(s, ctx);
    summary.push([s, b.status]);
    if (s !== "collect") ranAny = true;
    if (b.status === "failed") {
      failed = true;
      if (i < 2) break; // prepare/claim failed: nothing to collect
    }
  }
  return summary;
}

// Spend of a run, by the rule collect uses: booked = the sessions named by the current successful stage files (implementer, review, rule stand-in
// included); every other session is a failed attempt (redone stage, failed stage, process that never wrote a stage file) and is summed apart.
export async function runSpend(ticket, cell) {
  const { sessionSpend, bookSessions } = await import("./omp.mjs");
  const p = paths(ticket, cell);
  const { booked, orphans } = bookSessions(p);
  const sum = async (list) => {
    let t = 0;
    for (const s of list) {
      try {
        t += (await sessionSpend(p.sessions, s)).total;
      } catch {}
    }
    return t;
  };
  const b = {};
  for (const k of Object.keys(booked)) b[k] = await sum(booked[k]);
  return { booked: Object.values(b).reduce((x, y) => x + y, 0), byStage: b, failedAttempts: await sum(orphans), orphanSessions: orphans.length };
}

export async function statusLines(filterTicket) {
  const lines = [];
  const tot = { done: 0, runs: 0, booked: 0, failed: 0 };
  if (!exists(RUNS_DIR)) return { lines, tot };
  for (const d of fs.readdirSync(RUNS_DIR).sort()) {
    const m = /^(\d+)-(.+)$/.exec(d);
    if (!m || (filterTicket && m[1] !== String(filterTicket))) continue;
    if (!fs.statSync(path.join(RUNS_DIR, d)).isDirectory()) continue;
    tot.runs++;
    const done = STAGES.filter((s) => stageDone(m[1], m[2], s));
    const failed = STAGES.find((s) => readStage(m[1], m[2], s)?.status === "failed");
    const next = STAGES.find((s) => !stageDone(m[1], m[2], s));
    let outcome = "-";
    let extra = "";
    const rf = path.join(RUNS_DIR, d, "result.json");
    let result = null;
    if (exists(rf)) {
      try {
        result = readJson(rf);
        outcome = result.outcome + (result.tainted ? " (tainted)" : "") + (result.harnessError ? `[${result.harnessError.stage}]` : "");
        const au = result.audits?.external;
        if (au) extra = ` audits: ghUrl=${au.githubUrlCalls?.count ?? 0} liveSessions=${au.liveSessions ?? 0} liveCheckout=${au.liveCheckout?.count ?? 0}${au.liveCheckout?.count ? " !!!LIVE-CHECKOUT!!!" : ""} outsideSandbox=${au.outsideSandbox?.count ?? 0} mcp=${au.mcpToolCalls?.count ?? 0} memShell=${au.memoryShell?.count ?? 0}${result.slept ? " slept" : ""}`;
      } catch {}
    }
    let sp = { booked: 0, failedAttempts: 0 };
    try {
      sp = await runSpend(m[1], m[2]);
    } catch {}
    if (result && !failed && next === undefined && result.outcome !== "harness-error") tot.done++;
    tot.booked += sp.booked;
    tot.failed += sp.failedAttempts;
    lines.push(`${d.padEnd(22)} stage=${failed ? `${failed}(FAILED)` : next ? `next:${next}` : "complete"} outcome=${outcome} spend=$${sp.booked.toFixed(3)} failedAttempts=$${sp.failedAttempts.toFixed(3)}${extra}`);
  }
  return { lines, tot };
}

if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith("replay.mjs")) {
  const o = parseCli(process.argv.slice(2));
  const cmd = o._[0];
  const opts = {
    maxCost: Number(o["max-cost"] ?? 30), maxTime: o["max-time"] ?? "3h", reviewMaxCost: Number(o["review-max-cost"] ?? o["max-cost"] ?? 30),
    ruleMaxCost: Number(o["rule-max-cost"] ?? 10), staleness: typeof o.staleness === "string" ? o.staleness : undefined, promptMode: o["prompt-mode"] ?? "pointer",
    controllerModel: o["controller-model"], prOverride: o["pr-override"], tainted: o.tainted === true || o.tainted === "true",
  };
  try {
    if (cmd === "status") {
      {
        const { lines, tot } = await statusLines(o.ticket);
        for (const l of lines) console.log(l);
        console.log(`TOTAL runs=${tot.runs} replays-done=${tot.done} spend-booked-to-replays=$${tot.booked.toFixed(3)} spend-of-failed-attempts=$${tot.failed.toFixed(3)}`);
      }
    } else if (cmd === "run") {
      if (!o.ticket || !o.cell) throw new Error("run needs --ticket and --cell");
      const rep = Number(o.repeat ?? 1);
      if (!Number.isInteger(rep) || rep < 1) throw new Error("--repeat must be an integer >= 1");
      const cellArg = rep > 1 ? `${bareCell(o.cell)}.r${rep}` : o.cell;
      const s = await runReplay({ ticket: o.ticket, cell: cellArg, manifest: o.manifest, from: o.from, to: o.to, opts });
      console.log(s.map(([a, b]) => `${a}:${b}`).join(" "));
      process.exit(s.some(([, b]) => b === "failed") ? 1 : 0);
    } else if (cmd === "stage") {
      const name = o._[1];
      const loaded = loadManifest(o.manifest);
      const entry = findEntry(loaded, o.ticket);
      const b = await runStage(name, { ticket: Number(o.ticket), cell: o.cell, entry, manifestDir: loaded.dir, manifestPath: loaded.path, opts });
      console.log(`${name}:${b.status}`);
      process.exit(b.status === "failed" ? 1 : 0);
    } else if (cmd === "taint") {
      if (!o.ticket || !o.cell || typeof o.reason !== "string") throw new Error("taint needs --ticket --cell --reason");
      writeJson(path.join(runDir(o.ticket, o.cell), "tainted.json"), { at: nowIso(), reason: o.reason });
      console.log("tainted");
    } else {
      console.error("usage: replay.mjs run|stage|status ... (see header of replay.mjs)");
      process.exit(2);
    }
  } catch (e) {
    console.error(String(e && e.message ? e.message : e));
    process.exit(2);
  }
}
