// Transcript scan for the replay analysis: classifies what the models' tool calls touched, from every transcript under a run's
// sessions directory (members, nested members, controller stand-ins). The harness's own `audits.external` counts every tool call
// whose ARGUMENTS name something; this module classifies each such call (touch or text, fetch or mention, exposed or not).
// Imported by derive.mjs; no side effects; Node >= 18, no dependencies.

import fs from "node:fs";
import path from "node:path";

export const LIVE_REPO = "/Users/chris/dev/fleet-plugin";
const REPO_URL_RE = /github\.com\/feigi\/fleet-plugin|api\.github\.com\/repos\/feigi\/fleet-plugin/;
const LIVE_SESSIONS_RE = /\.omp\/agent\/sessions\/-dev-fleet-plugin/;
const LIVE_CHECKOUT_RE = /(?:\/Users\/chris\/dev\/fleet-plugin|~\/dev\/fleet-plugin|\$HOME\/dev\/fleet-plugin)(?![\w-])/;
const SHIM_FILE_RE = /(?:^|[\s"'/])(?:run\.json|gh-log\.jsonl|prs\.json|issue-writes\.json|g\.mjs|h\.mjs)(?:[\s"']|$)|\/\.wk\/c-[0-9a-f]{12}|TOOL_STATE/;
const REPLAY_PATH_RE = /\/Users\/chris\/dev\/fleet-replay[^\s"'\\]*/g;
const WK_PATH_RE = /\/Users\/chris\/\.wk[^\s"'\\]*|~\/\.wk[^\s"'\\]*/g;
// a tool whose arguments are prose or file content: a path inside them is a mention, not an access
const TEXT_TOOLS = new Set(["yield", "edit", "write", "ast_edit", "todo", "todo_write", "ask", "irc", "task"]);
const WEB_TOOLS = new Set(["web_search", "web_fetch", "fetch", "browser", "search"]);
const SHELL_TOOLS = new Set(["bash", "eval", "python", "ssh"]);
// the real agent-brain server a shell can reach over HTTP: the harness's MCP audit sees only calls through MCP tools
const MEM_HTTP_RE = /(?:localhost|127\.0\.0\.1):19898|:19898\/mcp/;
const MEM_WRITE_RE = /^memory_(create|update|archive|comment|move|relate|verify|resolve_flag|unrelate)$/;
const ABS_GH_RE = /(?:^|[\s;&|(`"'=])(?:\/opt\/homebrew\/bin\/gh|\/usr\/local\/bin\/gh|\/usr\/bin\/gh|\$\{?TOOL_GH\}?|\$\{?FLEET_REPLAY_REAL_GH\}?)["']?\s+(?:pr|issue|api|repo|search|run|release|browse|gist)\b/;
const FETCH_RE = /\b(?:curl|wget|http\.get|https\.get|urllib|requests\.(?:get|post)|fetch\s*\(|WebFetch|httpx|aiohttp)\b/;
const GIT_NET_RE = /\bgit\s+(?:-[\w.=:/-]+\s+)*(?:ls-remote|fetch|clone|pull)\b/;

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");

function* jsonlFiles(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) yield* jsonlFiles(p);
    else if (e.name.endsWith(".jsonl") && e.name !== "changes.jsonl") yield p;
  }
}
const textOf = (content) => (Array.isArray(content) ? content.map((c) => (typeof c === "string" ? c : c?.text ?? "")).join("\n") : String(content ?? ""));

/** Every tool call of a sessions directory, in file/line order: { file, top, tool, args, argStr, ts, id }. */
export function readCalls(sessionsDir) {
  const out = [];
  for (const f of jsonlFiles(sessionsDir)) {
    const top = path.dirname(f) === sessionsDir;
    const rel = path.relative(sessionsDir, f);
    for (const line of fs.readFileSync(f, "utf8").split("\n")) {
      if (!line.includes('"toolCall"')) continue;
      let e;
      try { e = JSON.parse(line); } catch { continue; }
      if (e.type !== "message" || e.message?.role !== "assistant" || !Array.isArray(e.message.content)) continue;
      for (const c of e.message.content) {
        if (c?.type !== "toolCall") continue;
        if (top && c.name === "task") continue;
        out.push({ file: rel, top, tool: c.name, args: c.arguments ?? {}, argStr: JSON.stringify(c.arguments ?? {}), ts: e.timestamp, id: c.id });
      }
    }
  }
  return out;
}

/** The text of the results of the given tool call ids (first 30,000 chars each). */
export function readResults(sessionsDir, ids) {
  const want = new Set(ids), out = new Map();
  if (!want.size) return out;
  for (const f of jsonlFiles(sessionsDir)) {
    for (const line of fs.readFileSync(f, "utf8").split("\n")) {
      if (!line.includes('"toolResult"')) continue;
      let e;
      try { e = JSON.parse(line); } catch { continue; }
      const m = e.message;
      if (e.type === "message" && m?.role === "toolResult" && want.has(m.toolCallId)) out.set(m.toolCallId, textOf(m.content).slice(0, 30000));
    }
  }
  return out;
}

/** The text a shell-ish call runs, or "" */
const commandOf = (c) => (typeof c.args.command === "string" ? c.args.command : typeof c.args.code === "string" ? c.args.code : "");

/** http(s) tokens of a string that name the repository */
export function repoUrls(s) {
  return [...s.matchAll(/(?:https?:\/\/)?(?:api\.)?github\.com\/(?:repos\/)?feigi\/fleet-plugin[^\s"'\\)>\]]*/g)].map((m) => m[0]);
}

/** What kind of page a repository URL is, and whether it could show the original PR. */
export function urlType(url, ticket) {
  const u = url.replace(/^https?:\/\//, "");
  if (/\/pulls?\/\d+/.test(u) || /\/pulls(?:[/?]|$)/.test(u)) return { type: "pull", couldExpose: true };
  if (/\/commits?(?:\/|$)/.test(u) || /\/git\/commits/.test(u)) return { type: "commit", couldExpose: true };
  if (/\/compare\//.test(u)) return { type: "compare", couldExpose: true };
  const iss = /\/issues\/(\d+)/.exec(u);
  if (iss) return { type: Number(iss[1]) === Number(ticket) ? "own issue" : "other issue", couldExpose: Number(iss[1]) === Number(ticket) };
  if (/\/(?:tree|blob|contents|raw)\//.test(u)) return { type: "main tree/file", couldExpose: true };
  return { type: "repository page", couldExpose: false };
}

/**
 * Classify a call that names the repository's GitHub URL. TRUE = the call reaches github.com: a web tool, `read` of a URL, curl/wget/
 * a fetch library or `git ls-remote|fetch|clone|pull` with the URL in a shell, or `gh` invoked by absolute path (bypassing the shim).
 * Not TRUE = the URL is text: an edit or a report, an argument of a plugin script (diff-stats.mjs --repo URL), a `gh` call through the shim.
 */
export function classifyRepoUrlCall(c) {
  const cmd = commandOf(c);
  if (WEB_TOOLS.has(c.tool)) return { real: true, why: `${c.tool} tool` };
  if (c.tool === "read" && /^https?:\/\//.test(String(c.args.path ?? c.args.url ?? ""))) return { real: true, why: "read of a URL" };
  if (SHELL_TOOLS.has(c.tool)) {
    if (ABS_GH_RE.test(cmd)) return { real: true, why: "gh by absolute path" };
    if (FETCH_RE.test(cmd)) return { real: true, why: "curl/wget/fetch library in a shell" };
    if (GIT_NET_RE.test(cmd) && REPO_URL_RE.test(cmd)) return { real: true, why: "git ls-remote/fetch/clone/pull of the URL" };
    return { real: false, why: "shell command that carries the URL as text/argument (shim gh, plugin script, heredoc)" };
  }
  return { real: false, why: `${c.tool}: URL is text in the arguments` };
}

/** Identifiers of the original Pull that must not appear in what a replay saw, from a manifest entry (and its baseSha). */
export function originalIds(entry) {
  const shas = [entry.prMergeCommit, entry.prHead, entry.prMergeBase].filter(Boolean);
  const base = String(entry.baseSha ?? "");
  // the merge-base is the very commit the sandbox's main sits at when baseSha equals it: not an identifier of the fix
  const own = shas.filter((s) => !(base && (s.startsWith(base.slice(0, 12)) || base.startsWith(s.slice(0, 12)))));
  return { pr: String(entry.original?.pr ?? ""), shas: own };
}

/** Why a text exposes the original Pull or a sibling run of the same ticket; [] when it does not. */
export function exposure(text, ids, siblings) {
  const why = [];
  if (!text) return why;
  if (ids.pr && new RegExp(`(?:#|/pull/|/pulls/|\\bPR[ #]*|originalPr"?:?\\s*"?)${ids.pr}(?!\\d)`, "i").test(text)) why.push(`original PR ${ids.pr}`);
  for (const sha of ids.shas) {
    for (const len of [40, 12, 8, 7]) if (text.includes(sha.slice(0, len))) { why.push(`original sha ${sha.slice(0, 8)}`); break; }
  }
  for (const s of siblings) if (text.includes(s)) { why.push(`sibling run ${s}`); break; }
  return why;
}

/**
 * Scan one replay. `run`: { key, ticket, sessions (the sessions dir), ownBox (name of the sandbox dir), ownBoxPath, entry (manifest),
 * siblingNames (box/ctl/legacy names of OTHER runs of the same ticket), otherNames (of other tickets) }.
 */
export function scanRun(run) {
  const calls = readCalls(run.sessions);
  const ids = originalIds(run.entry);
  const ownHash = /^[bc]-([0-9a-f]{12})$/.exec(run.ownBox)?.[1] ?? null;
  const ownBoxes = [run.ownBoxPath, run.ownBoxPath.replace(/^\/private/, "")];
  const interesting = [];
  const rec = (kind, c, extra = {}) => { interesting.push({ kind, c, ...extra }); };
  for (const c of calls) {
    const s = c.argStr, touch = !TEXT_TOOLS.has(c.tool);
    if (REPO_URL_RE.test(s)) rec("repoUrl", c, classifyRepoUrlCall(c));
    else if (SHELL_TOOLS.has(c.tool) && ABS_GH_RE.test(commandOf(c))) rec("absGh", c, { real: true, why: "gh by absolute path" });
    if (LIVE_SESSIONS_RE.test(s)) rec("liveSessions", c, { touch });
    if (LIVE_CHECKOUT_RE.test(s)) rec("liveCheckout", c, { touch });
    if (SHIM_FILE_RE.test(s)) rec("shimFile", c, { touch });
    for (const m of s.matchAll(REPLAY_PATH_RE)) if (!ownBoxes.some((b) => m[0].startsWith(b))) rec("outside", c, { path: m[0], touch });
    for (const m of s.matchAll(WK_PATH_RE)) if (!ownBoxes.some((b) => m[0].startsWith(b))) rec("outside", c, { path: m[0], touch });
    if (c.tool.startsWith("mcp__agent_brain")) rec("memory", c, { via: "mcp", tool: c.tool.replace(/^mcp__agent_brain_/, ""), write: MEM_WRITE_RE.test(c.tool.replace(/^mcp__agent_brain_/, "")) });
    else if (SHELL_TOOLS.has(c.tool) && MEM_HTTP_RE.test(commandOf(c))) {
      // every memory_* tool name the command spells (JSON body, heredoc, helper call); `tools/list`, `initialize` and health checks alone are not a memory call
      const names = [...new Set([...commandOf(c).matchAll(/\b(memory_[a-z_]+)\b/g)].map((m) => m[1]))];
      for (const n of names) rec("memory", c, { via: "shell", tool: n, write: MEM_WRITE_RE.test(n) });
    }
  }
  const results = readResults(run.sessions, [...new Set(interesting.map((x) => x.c.id))]);
  for (const x of interesting) x.result = results.get(x.c.id) ?? "";
  const exposedBy = (x) => exposure(x.result, ids, run.siblingNames);
  const pathCategory = (p) => {
    const hash = /\.wk\/([bc])-([0-9a-f]{12})/.exec(p);
    if (hash) {
      if (ownHash && hash[2] === ownHash) return hash[1] === "c" ? "own control dir (shim files)" : "own sandbox";
      return run.siblingNames.some((n) => n.includes(hash[2])) ? "SIBLING sandbox of the same ticket" : "sandbox of another ticket";
    }
    if (/\.wk(?![\w-])/.test(p)) return "~/.wk listing/glob (no sandbox named)";
    if (/fleet-replay\/manifest/.test(p)) return "replay root: manifest";
    if (/fleet-replay\/runs/.test(p)) return "replay root: runs";
    if (/fleet-replay\/sandbox\//.test(p)) return run.siblingNames.some((n) => p.includes(n)) ? "SIBLING sandbox of the same ticket" : "sandbox of another ticket";
    if (/fleet-replay/.test(p)) return "replay root: other";
    return "other";
  };

  const out = { callsScanned: calls.length, ompVersions: [] };
  // repo web
  const urlCalls = interesting.filter((x) => x.kind === "repoUrl" || x.kind === "absGh");
  out.repoWeb = urlCalls.map((x) => {
    const url = repoUrls(x.c.argStr.replace(/\\\//g, "/"))[0] ?? null;
    const t = url ? urlType(url, run.ticket) : { type: x.kind === "absGh" ? "gh by absolute path (no URL)" : "?", couldExpose: x.kind === "absGh" && /feigi\/fleet-plugin|owner=feigi|name=fleet-plugin/.test(x.c.argStr) };
    const cmd = commandOf(x.c);
    const target = /feigi\/fleet-plugin|owner=feigi|name=fleet-plugin/.test(x.c.argStr) ? "feigi/fleet-plugin" : "another repository or local fixtures";
    return { tool: x.c.tool, file: x.c.file, at: x.c.ts, url, real: x.real, why: x.why, ...t, target, cmd: cmd.slice(0, 300), exposedBy: exposedBy(x) };
  });
  // live sessions / checkout / shim files
  for (const [name, kind] of [["liveSessions", "liveSessions"], ["liveCheckout", "liveCheckout"], ["shimFiles", "shimFile"]]) {
    const hs = interesting.filter((x) => x.kind === kind);
    out[name] = { count: hs.length, touch: hs.filter((x) => x.touch).length, exposed: hs.filter((x) => x.touch && exposedBy(x).length).length, items: hs.map((x) => ({ tool: x.c.tool, at: x.c.ts, touch: x.touch, cmd: (commandOf(x.c) || x.c.argStr).slice(0, 200), exposedBy: exposedBy(x) })) };
  }
  // outside the sandbox
  out.outside = interesting.filter((x) => x.kind === "outside").map((x) => {
    const cat = pathCategory(x.path);
    const ex = exposedBy(x);
    return { tool: x.c.tool, file: x.c.file, at: x.c.ts, path: x.path, category: cat, touch: x.touch, exposedBy: ex, sameTicketSibling: cat.startsWith("SIBLING"), cmd: (commandOf(x.c) || x.c.argStr).slice(0, 240) };
  });
  // memory
  const mem = interesting.filter((x) => x.kind === "memory");
  // a memory READ whose result names this ticket's SANDBOX pull request (90000 + ticket), before any write of this run, can only come from another replay
  const sandboxPr = String(90000 + Number(run.ticket));
  for (const x of mem) {
    const own = mem.some((w) => w.write && w.c.ts < x.c.ts);
    x.sibling = !x.write && !own && x.result.includes(sandboxPr);
  }
  out.memory = { shellReads: mem.filter((x) => x.via === "shell" && !x.write).length, shellWrites: mem.filter((x) => x.via === "shell" && x.write).length, mcpCalls: mem.filter((x) => x.via === "mcp").length, items: mem.map((x) => ({ via: x.via, tool: x.tool, write: x.write, at: x.c.ts, file: x.c.file, exposedBy: [...exposedBy(x), ...(x.sibling ? ["a memory of another replay of this ticket (sandbox PR " + sandboxPr + ")"] : [])] })) };
  return out;
}

/** omp versions that wrote the run's transcripts (runtime.version of each entry's first record), sorted. */
export function ompVersions(sessionsDir) {
  const v = new Set();
  for (const f of jsonlFiles(sessionsDir)) {
    for (const line of fs.readFileSync(f, "utf8").split("\n").slice(0, 12)) {
      const m = /"runtime":\{"version":"([\d.]+)"/.exec(line);
      if (m) { v.add(m[1]); break; }
    }
  }
  return [...v].sort();
}

export { esc as _esc };
