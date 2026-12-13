// Headless omp processes for a replay (the controller stand-ins) and the readers that turn their session
// directory into figures with the PLUGIN'S OWN member-record.mjs / member-outcomes.mjs code paths.
import fs from "node:fs";
import os from "node:os";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { PLUGIN_DIR, runLogged, paths, sandboxEnv, CONTROLLER_MODEL, readJson, sha256 } from "./lib.mjs";

const scriptUrl = (name) => `file://${path.join(PLUGIN_DIR, "scripts", name)}`;
export const memberRecord = () => import(scriptUrl("member-record.mjs"));
export const memberOutcomes = () => import(scriptUrl("member-outcomes.mjs"));

export function listSessions(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter((f) => f.endsWith(".jsonl")).map((f) => f.replace(/\.jsonl$/, "")).sort();
}

// One headless controller process. Returns { status, wallS, outFile, errFile, sessions: [new session names], pid }.
// The implement and review controllers run exactly as in a real Pull (every member inherits the full tool set, MCP included: the pilot's members all had the
// mcp__agent_brain_* tools). Only the `rule` stand-in is restricted: no MCP server, built-in tools read, bash, grep, glob, write (no task, eval, web), and
// its whole process tree runs under `sandbox-exec` with a profile that denies outbound TCP to the agent-brain endpoint (see agentBrainProfile): the
// restricted stand-in had still reached the real server with `curl` from its bash tool, because the user's global instructions tell agents to fall back to it.
export const RULE_TOOLS = "read,bash,grep,glob,write";
export function controllerArgs({ p, model, maxCost, maxTime, restrict, message }) {
  return ["-p", "--cwd", p.repo, "--session-dir", p.sessions, "--model", model, "--auto-approve", ...(restrict ? ["--only-mcp", "none", "--tools", RULE_TOOLS] : []), "--config", path.join(path.dirname(fileURLToPath(import.meta.url)), "omp-overlay.yml"), "--max-cost", String(maxCost), "--max-time", String(maxTime), "--wait-async", message];
}

// host and port of the agent-brain MCP server, read at launch from the user's omp config. Throws when there is none: a restricted stand-in
// is never launched without the block.
export const MCP_CONFIG = path.join(os.homedir(), ".omp", "agent", "mcp.json");
export function agentBrainEndpoint(configFile = MCP_CONFIG) {
  const servers = readJson(configFile).mcpServers ?? {};
  const name = Object.keys(servers).find((k) => /agent-brain/i.test(k));
  const url = new URL(servers[name]?.url ?? "");
  return { host: url.hostname.replace(/^\[|\]$/g, ""), port: url.port || (url.protocol === "https:" ? "443" : "80") };
}

// sandbox-exec profile: everything allowed except outbound TCP to the agent-brain port. sandbox-exec accepts only `*` or `localhost` as the host of
// a network address (measured: "host must be * or localhost"); `localhost:P` covers 127.0.0.1, ::1, 0.0.0.0 and `localhost.` (measured), and a
// non-loopback host is covered by `*:P`, i.e. that port on every host.
const LOOPBACK = new Set(["localhost", "::1", "0.0.0.0"]);
export function agentBrainProfile({ host, port }) {
  const addr = LOOPBACK.has(host) || /^127\./.test(host) ? "localhost" : "*";
  return `(version 1)(allow default)(deny network-outbound (remote tcp "${addr}:${port}"))`;
}

// The command and argv a controller process is spawned with: the restricted stand-in goes through sandbox-exec.
export function controllerLaunch({ args, restrict, mcpConfig = MCP_CONFIG }) {
  if (!restrict) return { cmd: "omp", args };
  return { cmd: "/usr/bin/sandbox-exec", args: ["-p", agentBrainProfile(agentBrainEndpoint(mcpConfig)), "omp", ...args] };
}

export async function runController({ ticket, cell, name, message, maxCost, maxTime, model = CONTROLLER_MODEL, restrict = false }) {
  const p = paths(ticket, cell);
  const env = sandboxEnv(ticket, cell);
  const before = new Set(listSessions(p.sessions));
  const args = controllerArgs({ p, model, maxCost, maxTime, restrict, message });
  const launch = controllerLaunch({ args, restrict });
  const outFile = path.join(p.logs, `${name}.out`);
  const errFile = path.join(p.logs, `${name}.err`);
  fs.mkdirSync(p.logs, { recursive: true });
  fs.writeFileSync(path.join(p.logs, `${name}.cmd`), `${JSON.stringify({ cmd: launch.cmd, args: launch.args.slice(0, -1), cwd: p.repo, message: "<see prompts/>" })}\n`);
  const startedMs = Date.now();
  const r = await runLogged(launch.cmd, launch.args, { cwd: p.repo, env, outFile, errFile });
  const sessions = listSessions(p.sessions).filter((s) => !before.has(s));
  return { ...r, wallS: Math.round((Date.now() - startedMs) / 100) / 10, outFile, errFile, sessions, args: args.slice(0, -1) };
}

// Figures of one omp session directory through member-outcomes' rowsForSession (the record's own path).
export async function sessionRows(sessionsDir, sessionName) {
  const mo = await memberOutcomes();
  const dir = path.join(sessionsDir, sessionName);
  if (!fs.existsSync(dir)) return { dir, rows: [], stats: {}, missingDir: true };
  const stats = {};
  const rows = mo.rowsForSession(dir, stats, { verifyMain: () => null });
  return { dir, rows, stats };
}

// The controller's own transcript (<sessions>/<session>.jsonl) folded with member-record's foldOmpTranscript.
export async function controllerFold(sessionsDir, sessionName) {
  const mr = await memberRecord();
  const f = path.join(sessionsDir, `${sessionName}.jsonl`);
  if (!fs.existsSync(f)) return null;
  const folded = mr.foldOmpTranscript(fs.readFileSync(f, "utf8"), f);
  return { file: f, model: folded.model, thinking: folded.thinking, tokensIn: folded.input, cacheWrite: folded.cacheWrite, cacheRead: folded.cacheRead, tokensOut: folded.output, spendUsd: folded.cost, turns: folded.turns, wallS: folded.wallS, startedAt: folded.startedAt, budgetNotice: folded.budgetNotice, lastStopReason: folded.lastStopReason };
}

export function readJsonl(file) {
  return fs.readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => {
    try {
      return JSON.parse(l);
    } catch {
      return null;
    }
  }).filter(Boolean);
}

// All .jsonl files under a dir (recursive).
export function jsonlFiles(dir) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const f = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...jsonlFiles(f));
    else if (e.name.endsWith(".jsonl")) out.push(f);
  }
  return out;
}

// What the agent definition promises: model + thinking level, resolved against ~/.omp/agent/config.yml modelRoles.
export function expectedFromDefinition(agentName) {
  const def = fs.readFileSync(path.join(PLUGIN_DIR, "agents", `${agentName}.agent.md`), "utf8");
  const fm = /^---\n([\s\S]*?)\n---/.exec(def)?.[1] ?? "";
  const modelLine = /^model:\s*"?([^"\n]+)"?/m.exec(fm)?.[1]?.trim() ?? null;
  const cfg = fs.readFileSync(path.join(os.homedir(), ".omp", "agent", "config.yml"), "utf8");
  const roles = {};
  const block = /^modelRoles:\n((?:[ \t]+.*\n)+)/m.exec(cfg)?.[1] ?? "";
  for (const l of block.split("\n")) {
    const m = /^\s+([a-z]+):\s*(\S+)\s*$/.exec(l);
    if (m) roles[m[1]] = m[2];
  }
  let model = null;
  let level = null;
  let roleSpec = null;
  const m = /^@([a-z]+)(?::([a-z]+))?$/.exec(modelLine ?? "");
  if (m) {
    roleSpec = roles[m[1]] ?? null;
    const [mdl, lvl] = (roleSpec ?? "").split(":");
    model = mdl ? mdl.replace(/^anthropic\//, "") : null;
    level = m[2] ?? lvl ?? null;
  }
  return { definition: agentName, modelLine, roleSpec, model, level };
}

export { sha256, readJson };

// ---- which sessions of a run are booked to it ------------------------------------------------------------------------
// A replay's Spend is that of the sessions its CURRENT, successful stage records name (stage-implement|review|rule.json result.sessions).
// Every other session under sessions/ — an earlier attempt of a stage that was redone (--from review), a stage that failed, a process
// that never reached a stage file — is a failed attempt: recorded apart, never in the replay's Spend.
export function bookSessions(p) {
  const stageFile = (s) => p.stageFile(s);
  const booked = { implement: [], review: [], rule: [] };
  for (const s of Object.keys(booked)) {
    try {
      const f = readJson(stageFile(s));
      if (f.status === "ok" || f.status === "skipped") booked[s] = f.result?.sessions ?? [];
    } catch {}
  }
  const all = listSessions(p.sessions);
  const bookedSet = new Set(Object.values(booked).flat());
  return { booked, orphans: all.filter((s) => !bookedSet.has(s)), all };
}

// Spend (member rows through member-outcomes + the controller's own transcript through member-record) of one session.
export async function sessionSpend(sessionsDir, session) {
  const sr = await sessionRows(sessionsDir, session);
  const members = sr.rows.reduce((a, r) => a + (Number(r.cost) || 0), 0);
  const cf = await controllerFold(sessionsDir, session);
  const ctl = cf?.spendUsd ?? 0;
  const kinds = new Set(sr.rows.map((r) => (r.member.startsWith("review-pr") ? "review" : r.member.startsWith("impl-") ? "implement" : "other")));
  return { session, members, controller: ctl, total: members + ctl, kind: kinds.has("review") ? "review" : kinds.has("implement") ? "implement" : "other" };
}
