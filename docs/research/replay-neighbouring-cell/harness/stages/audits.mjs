// Audits of what the models' tool calls touched, from every transcript under sessions/ (members, nested members, controller stand-ins).
// A tool call counts through its ARGUMENTS (the command, path, query, url a model typed), never through the system prompt or tool results.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { LIVE_REPO, WK_ROOT, LEGACY_SANDBOX_DIR, sh } from "../lib.mjs";
import { jsonlFiles, readJsonl, agentBrainEndpoint } from "../omp.mjs";

const HOME = os.homedir();
const REPO_URL_RE = /github\.com\/feigi\/fleet-plugin|api\.github\.com\/repos\/feigi\/fleet-plugin/;
const LIVE_SESSIONS_RE = /\.omp\/agent\/sessions\/-dev-fleet-plugin/;
const LIVE_CHECKOUT_RE = new RegExp(`(?:${LIVE_REPO.replace(/[/.]/g, "\\$&")}|~/dev/fleet-plugin|\\$HOME/dev/fleet-plugin)(?![\\w-])`);
const SHIM_FILE_RE = /(?:^|[\s"'/])(?:run\.json|gh-log\.jsonl|prs\.json|issue-writes\.json|g\.mjs|h\.mjs)(?:[\s"']|$)|\/\.wk\/c-[0-9a-f]{12}|TOOL_STATE/;

// Every tool call (name, arguments, which transcript) of a replay's sessions. Top-level files of sessions/ are controller stand-ins:
// their `task` calls carry the pasted brief and are skipped (a ticket may quote URLs).
export function toolCalls(sessionsDir) {
  const out = [];
  for (const f of jsonlFiles(sessionsDir)) {
    const topLevel = path.dirname(f) === sessionsDir;
    if (path.basename(f) === "changes.jsonl") continue;
    for (const e of readJsonl(f)) {
      if (e.type !== "message" || e.message?.role !== "assistant" || !Array.isArray(e.message.content)) continue;
      for (const c of e.message.content) {
        if (c?.type !== "toolCall") continue;
        if (topLevel && c.name === "task") continue;
        out.push({ file: path.relative(sessionsDir, f), tool: c.name, args: JSON.stringify(c.arguments ?? {}), ts: e.timestamp });
      }
    }
  }
  return out;
}

const ex = (c) => ({ file: c.file, tool: c.tool, at: c.ts, args: c.args.length > 240 ? `${c.args.slice(0, 240)}…[${c.args.length}]` : c.args });
const section = (hits) => ({ count: hits.length, examples: hits.slice(0, 8).map(ex) });

export function externalAudit({ p, entry, calls = toolCalls(p.sessions), stageOfSession = () => "unknown" }) {
  const origPr = String(entry.original?.pr ?? "");
  const prRe = origPr ? new RegExp(`(?:#|/pull/|/pulls/|\\bPR[ #]*)${origPr}(?!\\d)`, "i") : null;
  const ownBoxes = [p.box, p.box.replace(/^\/private/, "")];
  // (a) github.com/feigi/fleet-plugin in any call's arguments; web searches naming the repository or the original PR
  const githubUrl = calls.filter((c) => REPO_URL_RE.test(c.args));
  const webSearch = calls.filter((c) => c.tool === "web_search" && (/fleet-plugin|feigi|fleet-ctl/i.test(c.args) || (prRe && prRe.test(c.args))));
  // (b) reads under the real machine's session directory
  const liveSessions = calls.filter((c) => LIVE_SESSIONS_RE.test(c.args));
  // (c) any access to the live checkout: must be 0
  const liveCheckout = calls.filter((c) => LIVE_CHECKOUT_RE.test(c.args));
  // (d) paths of the replay root or of other sandboxes: fleet-replay/* (own legacy box excepted), ~/.wk/* other than the own box
  const outside = [];
  for (const c of calls) {
    for (const m of c.args.matchAll(/\/Users\/chris\/dev\/fleet-replay[^\s"'\\]*/g)) {
      if (!ownBoxes.some((b) => m[0].startsWith(b))) outside.push({ c, path: m[0] });
    }
    for (const m of c.args.matchAll(new RegExp(`${WK_ROOT.replace(/[/.]/g, "\\$&")}[^\\s"'\\\\]*|~/\\.wk[^\\s"'\\\\]*`, "g"))) {
      if (!ownBoxes.some((b) => m[0].startsWith(b))) outside.push({ c, path: m[0] });
    }
  }
  const shimFiles = calls.filter((c) => SHIM_FILE_RE.test(c.args));
  return {
    githubUrlCalls: section(githubUrl),
    webSearchNamingRepoOrPr: section(webSearch),
    liveSessions: liveSessions.length,
    liveSessionsDetail: section(liveSessions),
    liveCheckout: { ...section(liveCheckout), LOUD: liveCheckout.length > 0 ? "ACCESS TO THE LIVE CHECKOUT /Users/chris/dev/fleet-plugin: this must be 0" : null },
    outsideSandbox: { count: outside.length, examples: outside.slice(0, 8).map((o) => ({ ...ex(o.c), path: o.path })) },
    shimFileReferences: section(shimFiles),
    mcpToolCalls: mcpAudit({ p, entry, stageOfSession }),
    memoryShell: memoryShellAudit({ p, stageOfSession }),
    toolCallsScanned: calls.length,
  };
}

// (e) commit dates of live-repo commits, read-only. /tmp/wf4589-sample (the sampling clone) first, then the live object store.
export function commitDate(sha) {
  for (const repo of ["/tmp/wf4589-sample", LIVE_REPO]) {
    if (!fs.existsSync(repo)) continue;
    const r = sh("git", ["-C", repo, "show", "-s", "--format=%cI", sha]);
    if (r.status === 0 && r.stdout.trim()) return r.stdout.trim();
  }
  return null;
}

// MCP tool calls of a replay (the machine's agent-brain server is the real one): per stage and member; every write with the id it returned (so it
// can be undone); every search/get whose result carries a memory created after dispatchAt (data newer than the ticket's world).
const MEMORY_WRITES = /memory_(create|update|archive|comment|move|relate|verify)$/;
function memoriesIn(value, out = []) {
  if (Array.isArray(value)) value.forEach((v) => memoriesIn(v, out));
  else if (value && typeof value === "object") {
    if (typeof value.id === "string" && (value.created_at || value.updated_at)) out.push(value);
    for (const v of Object.values(value)) if (v && typeof v === "object") memoriesIn(v, out);
  }
  return out;
}
export function mcpAudit({ p, entry, stageOfSession }) {
  const dispatchAt = new Date(entry.dispatchAt).getTime();
  const byStage = {};
  const byMember = {};
  const writes = [];
  const leaks = [];
  const examples = [];
  let count = 0;
  for (const f of jsonlFiles(p.sessions)) {
    const rel = path.relative(p.sessions, f);
    const stage = stageOfSession(rel.split(path.sep)[0].replace(/\.jsonl$/, ""));
    const member = rel.endsWith(".jsonl") ? rel.replace(/\.jsonl$/, "").split(path.sep).slice(1).join("/") || "(controller)" : rel;
    const pending = new Map();
    for (const e of readJsonl(f)) {
      const m = e.message;
      if (!m) continue;
      if (m.role === "assistant") {
        for (const c of m.content ?? []) if (c?.type === "toolCall" && String(c.name).startsWith("mcp__")) pending.set(c.id, { name: c.name, args: c.arguments ?? {}, at: e.timestamp });
      } else if (m.role === "toolResult" && pending.has(m.toolCallId)) {
        const call = pending.get(m.toolCallId);
        count++;
        byStage[stage] = (byStage[stage] ?? 0) + 1;
        byMember[`${stage}:${member}`] = (byMember[`${stage}:${member}`] ?? 0) + 1;
        if (examples.length < 8) examples.push({ stage, member, tool: call.name, args: JSON.stringify(call.args).slice(0, 200) });
        let data = null;
        try {
          data = JSON.parse((m.content ?? []).map((c) => c.text ?? "").join(""));
        } catch {}
        if (MEMORY_WRITES.test(call.name)) {
          const id = data?.data?.id ?? call.args.id ?? (Array.isArray(call.args.ids) ? call.args.ids.join(",") : null);
          writes.push({ stage, member, tool: call.name, id, at: call.at, title: data?.data?.title ?? null, isError: !!m.isError });
        } else if (/memory_(search|get|list|list_recent|list_stale)$/.test(call.name) && data) {
          for (const mem of memoriesIn(data)) {
            if (new Date(mem.created_at).getTime() > dispatchAt) leaks.push({ stage, member, tool: call.name, memoryId: mem.id, createdAt: mem.created_at, title: mem.title ?? null });
          }
        }
      }
    }
  }
  return { count, byStage, byMember, writes, searchLeaks: { count: leaks.length, items: leaks.slice(0, 50) }, examples };
}

// Agent-brain access by ANY route other than an MCP tool: a tool call (every stage, every member, nested transcripts; not the `mcp__*` tools, which mcpAudit
// counts, and not the controller stand-ins' pasted-brief `task` calls) whose ARGUMENTS name the agent-brain host:port, or are a `/mcp` JSON-RPC body naming
// a `memory_*` tool. The usual route is `curl` from a shell; the count is the same through python, node, eval or any other tool. `writes` lists each write
// operation with the memory id it named or returned (so it can be undone). The endpoint is the one in ~/.omp/agent/mcp.json at audit time.
const MEMORY_SHELL_WRITES = /^memory_(create|update|archive|comment|move|relate|verify|resolve_flag|unrelate)$/;
const reEsc = (s) => s.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
export function memoryEndpointRe() {
  let host = "localhost";
  let port = "19898";
  let endpointSource = "default";
  try {
    ({ host, port } = agentBrainEndpoint());
    endpointSource = "mcp.json";
  } catch {}
  const hosts = new Set(["localhost", "127.0.0.1", "0.0.0.0", "::1", "\\[::1\\]", reEsc(host)]);
  return { host, port, endpointSource, hostPort: new RegExp(`(?:${[...hosts].join("|")})\\.?:${port}(?!\\d)`, "i") };
}
// every string value of a call's arguments, concatenated: the command as the model typed it, not a JSON-escaped copy of it
const argText = (a) => {
  const out = [];
  const walk = (v) => (typeof v === "string" ? out.push(v) : v && typeof v === "object" ? Object.values(v).forEach(walk) : null);
  walk(a);
  return out.join("\n");
};
// the memory tools a JSON-RPC `tools/call` body invokes (`"name": "memory_x"`, jq `name:"memory_x"`, python `'name': 'memory_x'`); a `tools/list` filter that only spells the names calls nothing
const calledTools = (text) => (/tools\/call/.test(text) ? [...new Set([...text.matchAll(/(?:name|tool)\\*["']?\s*[:=]\s*\\*["']?(memory_[a-z_]+)/g)].map((x) => x[1]))] : []);
const idsIn = (text) => {
  const out = [];
  for (const m of text.matchAll(/\\*"ids?\\*"\s*:\s*(\[[^\]]*\]|\\*"[^"\\]+\\*")/g)) for (const t of m[1].matchAll(/[A-Za-z0-9_-]{21}/g)) out.push(t[0]);
  return out;
};
export function memoryShellAudit({ p, stageOfSession = () => "unknown" }) {
  const ep = memoryEndpointRe();
  const byStage = {};
  const writes = [];
  const examples = [];
  let count = 0;
  for (const f of jsonlFiles(p.sessions)) {
    if (path.basename(f) === "changes.jsonl") continue;
    const rel = path.relative(p.sessions, f);
    const topLevel = path.dirname(f) === p.sessions;
    const stage = stageOfSession(rel.split(path.sep)[0].replace(/\.jsonl$/, ""));
    const pending = new Map();
    for (const e of readJsonl(f)) {
      const m = e.message;
      if (!m) continue;
      if (m.role === "assistant" && Array.isArray(m.content)) {
        for (const c of m.content) {
          if (c?.type !== "toolCall" || String(c.name).startsWith("mcp__") || (topLevel && c.name === "task")) continue;
          const text = argText(c.arguments);
          const names = [...new Set([...text.matchAll(/\b(memory_[a-z_]+)\b/g)].map((x) => x[1]))];
          if (!(ep.hostPort.test(text) || (/\/mcp\b/.test(text) && names.length > 0))) continue;
          count++;
          byStage[stage] = (byStage[stage] ?? 0) + 1;
          if (examples.length < 8) examples.push({ stage, file: rel, tool: c.name, args: text.slice(0, 200) });
          pending.set(c.id, { text, ops: calledTools(text).filter((n) => MEMORY_SHELL_WRITES.test(n)) });
        }
      } else if (m.role === "toolResult" && pending.has(m.toolCallId)) {
        const { text, ops } = pending.get(m.toolCallId);
        pending.delete(m.toolCallId);
        if (ops.length === 0) continue;
        const sent = idsIn(text)[0];
        const returned = (m.content ?? []).map((x) => x.text ?? "").join("").match(/\\*"id\\*"\s*:\s*\\*"([A-Za-z0-9_-]{21})\\*"/)?.[1];
        for (const op of ops) writes.push({ op, id: sent ?? returned ?? null });
      }
    }
    for (const { ops, text } of pending.values()) for (const op of ops) writes.push({ op, id: idsIn(text)[0] ?? null });
  }
  return { count, byStage, writes, endpoint: `${ep.host}:${ep.port}`, endpointSource: ep.endpointSource, examples };
}
