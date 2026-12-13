// node --test harness/test/memblock.test.mjs
// The `rule` stand-in runs under sandbox-exec with a profile that denies outbound TCP to the agent-brain endpoint; collect counts agent-brain access by any route.
// No model call, no replay stage.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import net from "node:net";
import { spawn, spawnSync } from "node:child_process";
import { controllerArgs, controllerLaunch, agentBrainEndpoint, agentBrainProfile } from "../omp.mjs";
import { memoryShellAudit } from "../stages/audits.mjs";

const HARNESS = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "memblock-"));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

const mcpJson = (url) => {
  const f = path.join(tmp, `mcp-${Math.random().toString(36).slice(2)}.json`);
  fs.writeFileSync(f, JSON.stringify({ mcpServers: { "agent-brain": { type: "http", url } } }));
  return f;
};
const fakeP = { repo: "/r", sessions: "/s" };
const ruleArgs = controllerArgs({ p: fakeP, model: "m", maxCost: 10, maxTime: "30m", restrict: true, message: "MSG" });
const plainArgs = controllerArgs({ p: fakeP, model: "m", maxCost: 10, maxTime: "30m", restrict: false, message: "MSG" });

test("the profile text for the loopback endpoint is the verified one", () => {
  const cfg = mcpJson("http://localhost:19898/mcp");
  assert.deepEqual(agentBrainEndpoint(cfg), { host: "localhost", port: "19898" });
  assert.equal(agentBrainProfile(agentBrainEndpoint(cfg)), '(version 1)(allow default)(deny network-outbound (remote tcp "localhost:19898"))');
  for (const host of ["127.0.0.1", "[::1]"]) assert.equal(agentBrainProfile(agentBrainEndpoint(mcpJson(`http://${host}:19898/mcp`))), agentBrainProfile({ host: "localhost", port: "19898" }));
});

test("a non-loopback endpoint is covered by `*:port` (sandbox-exec accepts only * or localhost as host)", () => {
  assert.equal(agentBrainProfile(agentBrainEndpoint(mcpJson("http://brain.example:7000/mcp"))), '(version 1)(allow default)(deny network-outbound (remote tcp "*:7000"))');
  assert.equal(agentBrainEndpoint(mcpJson("https://brain.example/mcp")).port, "443");
});

test("no agent-brain server in the config: the launch throws, it never runs unblocked", () => {
  const f = path.join(tmp, "empty.json");
  fs.writeFileSync(f, JSON.stringify({ mcpServers: {} }));
  assert.throws(() => controllerLaunch({ args: ruleArgs, restrict: true, mcpConfig: f }));
});

test("the rule stand-in's argv is wrapped in sandbox-exec; implement and review are not", () => {
  const cfg = mcpJson("http://localhost:19898/mcp");
  const rule = controllerLaunch({ args: ruleArgs, restrict: true, mcpConfig: cfg });
  assert.equal(rule.cmd, "/usr/bin/sandbox-exec");
  assert.deepEqual(rule.args.slice(0, 4), ["-p", '(version 1)(allow default)(deny network-outbound (remote tcp "localhost:19898"))', "omp", "-p"]);
  assert.deepEqual(rule.args.slice(2), ["omp", ...ruleArgs]);
  assert.ok(rule.args.includes("--only-mcp") && rule.args.includes("read,bash,grep,glob,write"));
  assert.ok(!rule.args.some((a) => /memory|brain/i.test(a) && a !== rule.args[1]), "nothing but the profile names the endpoint");
  const plain = controllerLaunch({ args: plainArgs, restrict: false, mcpConfig: cfg });
  assert.deepEqual(plain, { cmd: "omp", args: plainArgs });
});

test("only the rule stage asks for the restricted (sandboxed) controller", () => {
  const src = (n) => fs.readFileSync(path.join(HARNESS, "stages", `${n}.mjs`), "utf8");
  assert.match(src("rule"), /runController\(\{[^}]*restrict: true/);
  for (const n of ["implement", "review"]) assert.doesNotMatch(src(n), /restrict:\s*true/);
});

test("under the profile a child cannot connect to the endpoint's port, any other port and a non-sandboxed child can", { skip: !fs.existsSync("/usr/bin/sandbox-exec") }, async () => {
  const listen = () => new Promise((res) => { const s = net.createServer((c) => c.on("error", () => {}).end("hi")); s.listen(0, "127.0.0.1", () => res(s)); });
  const [blocked, open] = [await listen(), await listen()];
  try {
    const probe = (port, wrap) => {
      const code = `require("net").connect(${port},"127.0.0.1").on("connect",()=>{console.log("connected");process.exit()}).on("error",e=>{console.log(e.code);process.exit()})`;
      const profile = agentBrainProfile({ host: "localhost", port: blocked.address().port });
      const [cmd, args] = wrap ? ["/usr/bin/sandbox-exec", ["-p", profile, process.execPath, "-e", code]] : [process.execPath, ["-e", code]];
      return new Promise((res) => { const c = spawn(cmd, args, { stdio: ["ignore", "pipe", "inherit"] }); let o = ""; c.stdout.on("data", (d) => (o += d)); c.on("close", () => res(o.trim())); });
    };
    assert.equal(await probe(blocked.address().port, true), "EPERM");
    assert.equal(await probe(blocked.address().port, false), "connected");
    assert.equal(await probe(open.address().port, true), "connected");
  } finally {
    blocked.close();
    open.close();
  }
});

// ---- memoryShell audit ----
const line = (message) => JSON.stringify({ type: "message", timestamp: "2026-12-12T10:00:00Z", message });
const call = (id, name, args) => ({ role: "assistant", content: [{ type: "toolCall", id, name, arguments: args }] });
const result = (id, text) => ({ role: "toolResult", toolCallId: id, content: [{ type: "text", text }] });

test("memoryShellAudit counts agent-brain access by any non-MCP route, per stage, with write ids", () => {
  const sessions = path.join(tmp, "sessions");
  const nested = path.join(sessions, "ruleSess");
  fs.mkdirSync(nested, { recursive: true });
  const rpc = (name, args) => JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } });
  const curl = (body) => `curl -s -X POST http://localhost:19898/mcp -H 'content-type: application/json' -d '${body}'`;
  fs.writeFileSync(path.join(sessions, "ruleSess.jsonl"), [
    // a write through curl: the id comes back in the result
    call("c1", "bash", { command: curl(rpc("memory_create", { title: "t" })) }),
    result("c1", 'data: {"result":{"content":[{"type":"text","text":"{\\"success\\":true,\\"data\\":{\\"id\\":\\"AAAAAAAAAAAAAAAAAAAAA\\",\\"version\\":1}}"}]}}'),
    // an update names its id in the body
    call("c2", "bash", { command: curl(rpc("memory_update", { id: "BBBBBBBBBBBBBBBBBBBBB", version: 2 })) }),
    result("c2", "ok"),
    // a read: counted, not a write
    call("c3", "bash", { command: curl(rpc("memory_search", { query: "x" })) }),
    // host:port without a body (health check), through python in eval
    call("c4", "eval", { code: "import urllib.request; urllib.request.urlopen('http://127.0.0.1:19898/health')" }),
    // the url through a variable: /mcp body naming memory_
    call("c5", "bash", { command: `U=$(jq -r .mcpServers.\\"agent-brain\\".url ~/.omp/agent/mcp.json); curl -s "$U/mcp" -d '${rpc("memory_archive", { ids: ["CCCCCCCCCCCCCCCCCCCCC"] })}'` }),
    // a tools/list filter that only spells a write tool: counted as access, not as a write
    call("c11", "bash", { command: "curl -s http://localhost:19898/mcp -d '{\"jsonrpc\":\"2.0\",\"id\":2,\"method\":\"tools/list\"}' | jq '.result.tools[] | select(.name==\"memory_create\")'" }),
    result("c11", "{}"),
    // not counted: MCP tool, unrelated shell, a mention of /mcp without a memory tool, host without the port
    call("c6", "mcp__agent_brain_memory_search", { query: "x" }),
    call("c7", "bash", { command: "ls -la" }),
    call("c8", "bash", { command: "curl -s http://localhost:3000/mcp" }),
    call("c9", "bash", { command: "curl -s http://localhost:19899/health" }),
    // not counted: the stand-in's own `task` call carries the pasted brief
    call("c10", "task", { tasks: [{ task: "see http://localhost:19898/mcp memory_create" }] }),
  ].map(line).join("\n") + "\n");
  // a member transcript below another stage: its own task call IS counted
  const member = path.join(sessions, "implSess");
  fs.mkdirSync(member, { recursive: true });
  fs.writeFileSync(path.join(member, "m.jsonl"), [call("m1", "bash", { command: curl(rpc("memory_comment", { memory_id: "x", content: "y" })) }), result("m1", "x")].map(line).join("\n") + "\n");
  const a = memoryShellAudit({ p: { sessions }, stageOfSession: (s) => (s === "ruleSess" ? "rule" : "implement") });
  assert.equal(a.count, 7);
  assert.deepEqual(a.byStage, { rule: 6, implement: 1 });
  assert.deepEqual(a.writes.filter((w) => w.op !== "memory_comment"), [
    { op: "memory_create", id: "AAAAAAAAAAAAAAAAAAAAA" },
    { op: "memory_update", id: "BBBBBBBBBBBBBBBBBBBBB" },
    { op: "memory_archive", id: "CCCCCCCCCCCCCCCCCCCCC" },
  ]);
  assert.deepEqual(a.writes.filter((w) => w.op === "memory_comment"), [{ op: "memory_comment", id: null }]);
  assert.equal(a.examples.length, 7);
});

test("memoryShellAudit on a clean replay is zero", () => {
  const sessions = path.join(tmp, "clean");
  fs.mkdirSync(sessions, { recursive: true });
  assert.deepEqual(memoryShellAudit({ p: { sessions } }).count, 0);
  assert.deepEqual(memoryShellAudit({ p: { sessions } }).writes, []);
});
