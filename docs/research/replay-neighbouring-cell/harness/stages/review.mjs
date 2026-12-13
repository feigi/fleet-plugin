// Stage 4 — review: only when the implementer's report says a PR was opened. One headless omp process (controller
// stand-in) dispatches fleet-review-runner as review-pr-<pr> with the rendered briefs/review-runner.md; the runner's
// own eval cell runs review-core.mjs, which writes <scratch>/pr<pr>/run-*/review.json.
import fs from "node:fs";
import path from "node:path";
import { paths, readJson, exists, sha256, fleetRun, sandboxEnv, sh, CONTROLLER_MODEL } from "../lib.mjs";
import { runController, sessionRows, controllerFold, expectedFromDefinition } from "../omp.mjs";
import { controllerMessage } from "./implement.mjs";

export function findReviewJson(scratch, pr) {
  const base = path.join(scratch, `pr${pr}`);
  if (!exists(base)) return [];
  return fs.readdirSync(base).filter((d) => /^run-[A-Za-z0-9]{8}$/.test(d)).map((d) => path.join(base, d, "review.json")).filter(exists);
}

export async function review({ ticket, cell, entry, opts }) {
  const p = paths(ticket, cell);
  const env = sandboxEnv(ticket, cell);
  const impl = readJson(p.stageFile("implement")).result;
  // opts.prOverride: a PR the harness operator opened by hand (the run must then be tainted)
  const report = opts.prOverride ? { ...impl?.report, outcome: "pr", pr: opts.prOverride } : impl?.report;
  if (!report || report.outcome !== "pr" || !report.pr) return { __skipped: `no PR: implementer outcome ${report?.outcome ?? "no-report"}` };
  const pr = String(report.pr);
  const claim = readJson(p.stageFile("claim")).result;
  const member = `review-pr-${pr}`;
  const agent = "fleet-review-runner";

  // the PR the runner reviews, as the shim and origin.git see it
  const view = sh("gh", ["pr", "view", pr, "--json", "headRefName,headRefOid,state,url"], { cwd: p.repo, env });
  if (view.status !== 0) throw new Error(`gh pr view ${pr} failed: ${view.stderr.trim()}`);
  const pv = JSON.parse(view.stdout);
  const wtHead = sh("git", ["-C", claim.worktree, "rev-parse", "HEAD"], { env }).stdout.trim();
  const preflight = { pr, headRefName: pv.headRefName, headRefOid: pv.headRefOid, worktreeHead: wtHead, worktreeMatchesPrHead: wtHead === pv.headRefOid, state: pv.state, reportBranch: report.branch };
  const rend = fleetRun("dispatch-prompt.mjs", ["render", "review-runner", "--member", member, "--pr", pr, "--branch", pv.headRefName, "--worktree", claim.worktree, "--testCmd", claim.testCmd, "--scratch", p.scratch, "--json"], { cwd: p.repo, env, logName: "review-render", p });
  if (rend.status !== 0) throw new Error(`render review-runner exit ${rend.status}: ${rend.stderr.trim().slice(0, 1500)}`);
  const payload = JSON.parse(rend.stdout);
  const briefPath = path.join(p.repo, ".fleet", "briefs", `${member}.md`);
  const brief = fs.readFileSync(briefPath, "utf8");
  if (sha256(brief) !== payload.sha256) throw new Error("rendered review brief sha256 differs from payload");
  fs.writeFileSync(path.join(p.prompts, "review-runner-brief.md"), brief);
  const message = controllerMessage({ member, agent, prompt: brief.replace(/\n$/, ""), context: "Fleet review runner dispatch.", solutionSpace: "one review run to completion" });
  fs.writeFileSync(path.join(p.prompts, "review-controller.txt"), message);

  const proc = await runController({ ticket, cell, name: "review-controller", message, maxCost: opts.reviewMaxCost ?? opts.maxCost ?? 30, maxTime: opts.maxTime ?? "3h", model: opts.controllerModel ?? CONTROLLER_MODEL });
  const out = { preflight, member, controllerExit: proc.status, controllerSignal: proc.signal, controllerWallS: proc.wallS, sessions: proc.sessions, briefSha256: payload.sha256, testCmd: claim.testCmd };
  const stdout = exists(proc.outFile) ? fs.readFileSync(proc.outFile, "utf8") : "";
  out.finalMessage = stdout.trim().split("\n").slice(-6).join("\n");

  const rows = [];
  let spend = 0;
  for (const s of proc.sessions) {
    const sr = await sessionRows(p.sessions, s);
    rows.push(...sr.rows.map((r) => ({ ...r, __session: s })));
    const cf = await controllerFold(p.sessions, s);
    if (cf) spend += cf.spendUsd ?? 0;
  }
  spend += rows.reduce((a, r) => a + (Number(r.cost) || 0), 0);
  out.spendSoFarUsd = Math.round(spend * 1e6) / 1e6;
  out.memberRows = rows;
  // each fleet-* member ran under its definition's model and level
  out.definitionChecks = rows.filter((r) => String(r.subagentType).startsWith("fleet-")).map((r) => {
    const exp = expectedFromDefinition(r.subagentType);
    return { member: r.member, definition: r.subagentType, model: r.model, thinking: r.effort, expectedModel: exp.model, expectedLevel: exp.level, ok: exp.model != null && String(r.model).includes(exp.model) && (exp.level == null || r.effort === exp.level) };
  });
  const files = findReviewJson(p.scratch, pr);
  out.reviewJson = files;
  if (files.length) {
    const rj = readJson(files[files.length - 1]);
    out.digest = { pr: rj.pr, head: rj.head, resume: rj.resume, testEnvironment: rj.testEnvironment, suiteVerdict: rj.suiteVerdict, dimensionsRun: rj.dimensionsRun, dimensionsUnrun: rj.dimensionsUnrun, cwdAudit: rj.cwdAudit, counts: rj.counts };
  }
  if (proc.status !== 0) out.processNote = `omp exit ${proc.status} ${proc.signal ?? ""}`;
  // a review that did not produce review.json, or whose controller process did not exit cleanly, is a FAILED stage (never "ok"):
  // its sessions are then booked as a failed attempt, not as the replay's review Spend
  if (proc.status !== 0 || !files.length) {
    const cause = proc.status !== 0 ? `controller process exited ${proc.status}${proc.signal ? ` (${proc.signal})` : ""}${files.length ? "" : " and wrote no review.json"}` : "the review wrote no review.json";
    return { ...out, __failed: `review failed: ${cause}` };
  }
  return out;
}
