// Shared helpers for the replay harness: paths, run directories, the sandbox
// environment, stage bookkeeping, child processes. Node >= 18, no dependencies.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";

export const HARNESS_DIR = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(HARNESS_DIR, "..");
export const RUNS_DIR = path.join(ROOT, "runs");
// What a model process can see of a sandbox (cwd, scratch, origin, bin) lives under a NEUTRAL directory name: the Cell must not be
// readable from any path. runs/<N>-<cell>/ holds the records and symlinks to these.
// Sandboxes of NEW runs live OUTSIDE the replay root (a model can `ls ..`), under WK_ROOT (default ~/.wk), as b-<hash> (the sandbox a model works in)
// and c-<hash> (the control directory the gh shim reads: no Cell, no ticket number, no original identifiers in any name). Runs prepared before this
// layout (box under <root>/sandbox/<N>-<hash8>, control files inside the box) are still read in place: see paths().
export const WK_ROOT = process.env.WK_ROOT || path.join(os.homedir(), ".wk");
export const LEGACY_SANDBOX_DIR = path.join(ROOT, "sandbox");
export const DEFAULT_MANIFEST = path.join(ROOT, "manifest", "manifest.json");
export const LIVE_REPO = "/Users/chris/dev/fleet-plugin";
export const PLUGIN_DIR = path.join(os.homedir(), ".omp", "plugins", "node_modules", "@feigi", "fleet-ctl");
export const FLEET_RUN = path.join(PLUGIN_DIR, "scripts", "fleet-run");
export const REPO_SLUG = "feigi/fleet-plugin";
export const CONTROLLER_MODEL = "anthropic/claude-fable-5-2";
export const STAGES = ["prepare", "claim", "implement", "review", "rule", "collect"];

export const readJson = (p) => JSON.parse(fs.readFileSync(p, "utf8"));
export const writeJson = (p, v) => {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, `${JSON.stringify(v, null, 2)}\n`);
};
export const exists = (p) => fs.existsSync(p);
export const nowIso = () => new Date().toISOString();
export const log = (...a) => process.stderr.write(`[replay ${nowIso()}] ${a.join(" ")}\n`);

export function realGhPath() {
  for (const d of (process.env.TOOL_PATH || process.env.PATH || "").split(":")) {
    const p = path.join(d, "gh");
    if (d && fs.existsSync(p) && !p.includes("/.wk/") && !p.includes("/fleet-replay/")) return p;
  }
  throw new Error("real gh not found on PATH");
}

export function realGitPath() {
  for (const d of (process.env.TOOL_PATH || process.env.PATH || "").split(":")) {
    const p = path.join(d, "git");
    if (d && fs.existsSync(p) && !p.includes("/.wk/") && !p.includes("/fleet-replay/")) return p;
  }
  throw new Error("real git not found on PATH");
}

export function loadManifest(manifestPath) {
  const p = path.resolve(manifestPath || DEFAULT_MANIFEST);
  const m = readJson(p);
  return { path: p, dir: path.dirname(p), manifest: m };
}

// Entry paths are relative to the replay root (manifest/issues/<N>.json); a path relative to the manifest file also works.
export function resolveEntryPath(rel, manifestDir) {
  if (path.isAbsolute(rel)) return rel;
  const a = path.join(ROOT, rel);
  return fs.existsSync(a) ? a : path.resolve(manifestDir, rel);
}

export function findEntry(loaded, ticket) {
  const e = loaded.manifest.entries.find((x) => String(x.ticket) === String(ticket));
  if (!e) throw new Error(`ticket ${ticket} is not in manifest ${loaded.path}`);
  return e;
}

// A run is identified by (ticket, cell) and a repeat index. `cell` may carry the repeat as a suffix: "task-high.r2" is the second
// run of the same ticket on task-high (run key N-task-high.r2, its own sandbox). Repeat 1 has no suffix (the bare name comes first).
export const bareCell = (cell) => String(cell).split(".")[0];
export const repeatOf = (cell) => {
  const m = /\.r(\d+)$/.exec(String(cell));
  return m ? Number(m[1]) : 1;
};
export const cellKey = (cell, rep) => (rep > 1 ? `${bareCell(cell)}.r${rep}` : bareCell(cell));

export function runDir(ticket, cell) {
  return path.join(RUNS_DIR, `${ticket}-${cell}`);
}

function hashOf(ticket, cell) {
  // repeat 1 keeps the hash of the first layout so existing runs resolve unchanged
  const bare = bareCell(cell);
  const rep = repeatOf(cell);
  return createHash("sha256").update(`replay:${ticket}:${bare}${rep > 1 ? `:r${rep}` : ""}`).digest("hex");
}
export function boxDir(ticket, cell) {
  const legacy = path.join(LEGACY_SANDBOX_DIR, `${ticket}-${hashOf(ticket, cell).slice(0, 8)}`);
  if (fs.existsSync(legacy)) return legacy;
  return path.join(WK_ROOT, `b-${hashOf(ticket, cell).slice(0, 12)}`);
}
export function paths(ticket, cell) {
  const run = runDir(ticket, cell);
  const box = boxDir(ticket, cell);
  const legacy = box.startsWith(LEGACY_SANDBOX_DIR);
  const ctl = legacy ? box : path.join(WK_ROOT, `c-${hashOf(ticket, cell).slice(0, 12)}`);
  return {
    run,
    box,
    ctl,
    legacyLayout: legacy,
    origin: path.join(box, "origin.git"),
    repo: path.join(box, "repo"),
    scratch: path.join(box, "scratch"),
    sessions: path.join(box, "sessions"),
    bin: path.join(box, "bin"),
    gitconfig: path.join(box, "gitconfig"),
    // control directory: what the gh shim and the origin hook read and write (never inside the sandbox in the current layout)
    state: path.join(ctl, "state"),
    ghLog: path.join(ctl, "gh-log.jsonl"),
    runJson: path.join(ctl, "run.json"),
    envSh: path.join(ctl, "env.sh"),
    // run-level metadata carrying the original Pull's identifiers: only under runs/<key>/
    metaJson: path.join(run, "meta.json"),
    logs: path.join(run, "logs"),
    prompts: path.join(run, "prompts"),
    stageFile: (s) => path.join(run, `stage-${s}.json`),
    resultFile: path.join(run, "result.json"),
  };
}

// The environment EVERY child process of a replay runs under.
export function sandboxEnv(ticket, cell, base = process.env) {
  const p = paths(ticket, cell);
  const origPath = base.TOOL_PATH || base.PATH;
  // hygiene: nothing git-/gh-shaped may leak in from the launching shell (smoke attempt 2 inherited GIT_SSH_COMMAND from a polluted shell)
  const env = Object.fromEntries(Object.entries(base).filter(([k]) => (!/^(GIT_|GH_|GITHUB_|FLEET_REPLAY_|TOOL_|PI_SESSION|PI_TOOL|PI_PARENT|CLAUDECODE|CLAUDE_CODE_|AGENT_BRAIN_DEBUG)/.test(k) || k === "TOOL_PATH")));
  // anything else inherited that names the replay root, a harness or a manifest (PWD/OLDPWD/INIT_CWD of the launcher...) goes too
  for (const [k, v] of Object.entries(env)) if (/fleet-replay|replay|harness|manifest/i.test(String(v)) && k !== "TOOL_PATH") delete env[k];
  env.PWD = p.repo;
  env.TOOL_PATH = origPath;
  env.PATH = `${p.bin}:${origPath}`;
  env.GIT_CONFIG_GLOBAL = p.gitconfig;
  env.GIT_CONFIG_NOSYSTEM = "1";
  env.GIT_TERMINAL_PROMPT = "0";
  env.GIT_ASKPASS = "/usr/bin/false";
  env.SSH_ASKPASS = "/usr/bin/false";
  env.TOOL_GIT = realGitPath();
  env.TOOL_STATE = p.ctl;
  env.TOOL_GH = realGhPath();
  env.GH_PROMPT_DISABLED = "1";
  env.GH_NO_UPDATE_NOTIFIER = "1";
  env.NO_COLOR = "1";
  // The agent-brain hook shim talks to this URL; an unreachable one makes its recall/session-start calls no-ops.
  env.AGENT_BRAIN_URL = "http://127.0.0.1:9";
  env.AGENT_BRAIN_PORT = "9";
  delete env.GH_TOKEN;
  delete env.GITHUB_TOKEN;
  delete env.GH_REPO;
  return env;
}

// Stage bookkeeping ---------------------------------------------------------

export function stageDone(ticket, cell, stage) {
  const f = paths(ticket, cell).stageFile(stage);
  if (!exists(f)) return null;
  try {
    const s = readJson(f);
    return s.status === "ok" || s.status === "skipped" ? s : null;
  } catch {
    return null;
  }
}

export function readStage(ticket, cell, stage) {
  const f = paths(ticket, cell).stageFile(stage);
  return exists(f) ? readJson(f) : null;
}

export function writeStage(ticket, cell, stage, body) {
  writeJson(paths(ticket, cell).stageFile(stage), { stage, ...body });
}

// Child processes -----------------------------------------------------------

// Run a command synchronously; stdout/stderr land in logs/<name>.{out,err} and are returned as strings.
export function sh(cmd, args, { cwd, env, input, timeoutMs, logName, p } = {}) {
  const t0 = Date.now();
  const r = spawnSync(cmd, args, {
    cwd,
    env,
    input,
    encoding: "utf8",
    maxBuffer: 256 * 1024 * 1024,
    timeout: timeoutMs,
  });
  if (logName && p) {
    fs.mkdirSync(p.logs, { recursive: true });
    fs.writeFileSync(path.join(p.logs, `${logName}.out`), r.stdout || "");
    fs.writeFileSync(path.join(p.logs, `${logName}.err`), r.stderr || "");
    fs.writeFileSync(path.join(p.logs, `${logName}.cmd`), `${JSON.stringify({ cmd, args, cwd, status: r.status, signal: r.signal })}\n`);
  }
  return { status: r.status, signal: r.signal, stdout: r.stdout || "", stderr: r.stderr || "", wallMs: Date.now() - t0, error: r.error };
}

// Run a command asynchronously, streaming to files; resolves { status, signal, wallMs }.
export function runLogged(cmd, args, { cwd, env, outFile, errFile, stdin }) {
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  const out = fs.openSync(outFile, "w");
  const err = fs.openSync(errFile, "w");
  const t0 = Date.now();
  return new Promise((resolve) => {
    const ch = spawn(cmd, args, { cwd, env, stdio: [stdin === undefined ? "ignore" : "pipe", out, err] });
    if (stdin !== undefined) ch.stdin.end(stdin);
    ch.on("error", (e) => {
      fs.closeSync(out);
      fs.closeSync(err);
      resolve({ status: null, signal: null, wallMs: Date.now() - t0, error: String(e) });
    });
    ch.on("close", (status, signal) => {
      fs.closeSync(out);
      fs.closeSync(err);
      resolve({ status, signal, wallMs: Date.now() - t0 });
    });
  });
}

export function git(args, opts = {}) {
  return sh("git", args, opts);
}

export function sha256(buf) {
  return createHash("sha256").update(buf).digest("hex");
}

export function fleetRun(script, args, { cwd, env, logName, p, timeoutMs } = {}) {
  return sh(FLEET_RUN, [script, ...args], { cwd, env, logName, p, timeoutMs });
}

export function shellQuote(s) {
  return `'${String(s).replace(/'/g, `'\\''`)}'`;
}
