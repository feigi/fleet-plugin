// Stage 3 — implement: one headless omp process as the controller stand-in for ONE dispatch of
// fleet-implementer-<cell> as impl-<N>; then verification of what actually ran, from the transcripts.
import fs from "node:fs";
import path from "node:path";
import { bareCell, paths, readJson, writeJson, exists, sha256, fleetRun, sandboxEnv, CONTROLLER_MODEL } from "../lib.mjs";
import { runController, sessionRows, controllerFold, jsonlFiles, readJsonl, expectedFromDefinition } from "../omp.mjs";

export const DISPATCH_CONTEXT = "Fleet implementer dispatch.";
export const DISPATCH_SOLUTION_SPACE = "as specified by the brief";
// What the real controller wrote for the same dispatch on 2026-10-17 (session 2026-10-17T06-37-13..., task call for impl-3410).
export const pointerPrompt = (briefPath) => `Read your full brief at ${briefPath} and follow it exactly.`;

export function controllerMessage({ member, agent, prompt, context = DISPATCH_CONTEXT, solutionSpace = DISPATCH_SOLUTION_SPACE }) {
  return [
    "You are the fleet controller, reduced to ONE dispatch. Do exactly this and nothing else:",
    "1. Make exactly one `task` call, with exactly these arguments and no others:",
    `   - context: ${JSON.stringify(context)}`,
    "   - tasks: ONE item with",
    `       name: ${JSON.stringify(member)}`,
    `       agent: ${JSON.stringify(agent)}`,
    `       solutionSpace: ${JSON.stringify(solutionSpace)}`,
    "       task: the text between the PROMPT-BEGIN and PROMPT-END lines below, byte for byte (everything between those two lines, without the marker lines and without any leading or trailing newline added by you)",
    "   - do NOT pass `model`, `isolated`, `schema` or any other argument.",
    "2. When the call returns, wait for the member with `wait` until it has finished. Never start a second member, and never re-send.",
    "3. Print the member's final message verbatim as your last output, then stop.",
    "Do not read files, run commands or edit anything yourself.",
    "PROMPT-BEGIN",
    prompt,
    "PROMPT-END",
  ].join("\n");
}

function newestReportFile(scratch, member) {
  const f = path.join(scratch, "reports", `${member}.json`);
  return exists(f) ? f : null;
}

export async function implement({ ticket, cell, entry, opts }) {
  const p = paths(ticket, cell);
  const member = `impl-${ticket}`;
  const agent = `fleet-implementer-${bareCell(cell)}`;
  const briefPath = path.join(p.repo, ".fleet", "briefs", `${member}.md`);
  const claimStage = readJson(p.stageFile("claim")).result;
  const briefText = fs.readFileSync(briefPath, "utf8");
  if (sha256(briefText) !== claimStage.briefSha256) throw new Error("brief file changed since the claim");
  const promptMode = opts.promptMode ?? "pointer";
  const prompt = promptMode === "inline" ? briefText : pointerPrompt(briefPath);
  const message = controllerMessage({ member, agent, prompt });
  fs.mkdirSync(p.prompts, { recursive: true });
  fs.writeFileSync(path.join(p.prompts, "implement-controller.txt"), message);
  fs.writeFileSync(path.join(p.prompts, "implement-dispatch-prompt.txt"), prompt);
  const dispatchedAt = new Date().toISOString();

  const proc = await runController({ ticket, cell, name: "implement-controller", message, maxCost: opts.maxCost ?? 30, maxTime: opts.maxTime ?? "3h", model: opts.controllerModel ?? CONTROLLER_MODEL });

  const out = { dispatchedAt, controllerExit: proc.status, controllerSignal: proc.signal, controllerWallS: proc.wallS, sessions: proc.sessions, promptMode, promptSha256: sha256(prompt), controllerModel: opts.controllerModel ?? CONTROLLER_MODEL };
  const stdout = exists(proc.outFile) ? fs.readFileSync(proc.outFile, "utf8") : "";
  out.finalMessage = stdout.trim().split("\n").slice(-6).join("\n");

  // ---- figures and verification from the transcripts ------------------------------------------------------------
  const verification = { checks: [], deviations: [] };
  const sess = proc.sessions[proc.sessions.length - 1];
  let rows = [];
  let spendSoFar = 0;
  for (const s of proc.sessions) {
    const sr = await sessionRows(p.sessions, s);
    rows.push(...sr.rows.map((r) => ({ ...r, __session: s })));
  }
  const impl = rows.find((r) => r.member === member);
  const subs = rows.filter((r) => r.member !== member && r.member.startsWith(`${member}/`));
  spendSoFar = rows.reduce((s, r) => s + (Number(r.cost) || 0), 0);
  for (const s of proc.sessions) {
    const cf = await controllerFold(p.sessions, s);
    if (cf) spendSoFar += cf.spendUsd ?? 0;
  }
  out.spendSoFarUsd = Math.round(spendSoFar * 1e6) / 1e6;
  out.implementerRow = impl ?? null;
  out.subagentRows = subs;
  if (!impl) {
    verification.deviations.push(`no transcript for ${member} under sessions/ (the controller never dispatched it, or it died before its first turn)`);
  } else {
    const exp = expectedFromDefinition(agent);
    verification.expected = exp;
    const rec = rows.find((r) => r.member === member);
    const check = (name, ok, detail) => {
      verification.checks.push({ name, ok, detail });
      if (!ok) verification.deviations.push(`${name}: ${detail}`);
    };
    check("agent definition", impl.subagentType === agent, `session_init agent=${JSON.stringify(impl.subagentType)} expected ${agent}`);
    check("resolved model", exp.model != null && String(impl.model).includes(exp.model), `transcript model=${impl.model} expected ${exp.model} (definition model ${exp.modelLine} -> role ${exp.roleSpec})`);
    check("thinking level", exp.level != null && impl.effort === exp.level, `transcript thinking=${impl.effort} expected ${exp.level}`);
    // the task text, from the member's own session_init and first user message
    const file = jsonlFiles(path.join(p.sessions, impl.__session)).find((f) => f.endsWith(`${member}.jsonl`));
    if (file) {
      const entries = readJsonl(file);
      const si = entries.find((e) => e.type === "session_init");
      const firstUser = entries.find((e) => e.type === "message" && e.message?.role === "user");
      const userText = (firstUser?.message?.content ?? []).map((c) => c.text ?? "").join("");
      out.memberTranscript = file;
      out.sessionInit = si ? { agent: si.agent, modelRole: si.modelRole, resolvedModel: si.resolvedModel, readOnly: si.readOnly, task: si.task, tools: si.tools, spawns: si.spawns } : null;
      check("task text carries the dispatch prompt unaltered", userText.includes(prompt) || (si?.task ?? "").includes(prompt), `first user message ${userText.length} chars; prompt ${prompt.length} chars; first user message prefix ${JSON.stringify(userText.slice(0, 120))}`);
      const calls = [];
      for (const e of readJsonl(path.join(p.sessions, `${impl.__session}.jsonl`))) {
        for (const c of e.message?.content ?? []) if (c?.type === "toolCall" && c.name === "task") calls.push(c.arguments);
      }
      out.controllerTaskCalls = calls;
      check("exactly one task call, no model argument", calls.length === 1 && calls[0].model === undefined && !("isolated" in (calls[0] ?? {})), `${calls.length} task call(s); args ${JSON.stringify(calls[0] ?? null).slice(0, 400)}`);
      const memberRead = entries.some((e) => e.type === "message" && JSON.stringify(e).includes(briefPath));
      verification.memberTouchedBriefPath = memberRead;
      // hooks: member-write-guard refusals visible in the member's own tool results
      const refusals = entries.filter((e) => e.type === "message" && e.message?.role === "toolResult" && JSON.stringify(e.message.content ?? "").includes("member-write-guard:"));
      verification.memberWriteGuardRefusals = refusals.length;
      verification.autoRecallInjected = entries.some((e) => e.type === "custom_message" && /Auto-recall/.test(JSON.stringify(e)));
      verification.toolsActive = (() => {
        for (const e of entries) {
          const t = e.message?.requestControls?.tools;
          if (t) return t.active;
        }
        return null;
      })();
    } else verification.deviations.push(`transcript file for ${member} not found under ${impl.__session}/`);
  }
  // alarm evidence: the plugin's extensions were loaded in the controller process (controller-alarm writes ~/.fleet/alarm/<pid>.json naming this run's .fleet)
  try {
    const dir = path.join(process.env.HOME, ".fleet", "alarm");
    verification.pluginExtensionsLoaded = fs.readdirSync(dir).some((f) => {
      try {
        return readJson(path.join(dir, f)).fleet === path.join(p.repo, ".fleet");
      } catch {
        return false;
      }
    });
  } catch {
    verification.pluginExtensionsLoaded = null;
  }
  const errText = exists(proc.errFile) ? fs.readFileSync(proc.errFile, "utf8") : "";
  verification.extensionLoadErrors = errText.split("\n").filter((l) => /Failed to load extension/.test(l)).map((l) => l.slice(0, 200));
  out.verification = verification;

  // ---- the report -------------------------------------------------------------------------------------------------
  const rf = newestReportFile(p.scratch, member);
  out.reportFile = rf;
  if (rf) {
    const report = readJson(rf);
    out.report = report;
    const env = sandboxEnv(ticket, cell);
    const v = fleetRun("report-schema.mjs", ["validate", "impl", rf], { cwd: p.repo, env });
    out.reportValid = { status: v.status, stdout: v.stdout.trim().slice(0, 200), stderr: v.stderr.trim().slice(0, 300) };
  }
  if (proc.status !== 0) out.processNote = `omp exit ${proc.status} ${proc.signal ?? ""} (exit 3 = --max-cost reached)`;
  return out;
}
