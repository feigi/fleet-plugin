// Stage 2 — claim: what the controller does at the Pull, with the INSTALLED plugin scripts, in repo/ under the sandbox env.
//   phase-0 minimum (substituted: see README "Deviations"): .fleet/recipe.json + .fleet/labels.json copied from the live
//   checkout (READ only), .fleet/instruments.sha pinned in the sandbox clone;
//   pull.md step 3: <scratch>/impl-<N>/issue.json via `gh issue view <N> --json title,body,comments,labels,createdAt`;
//   step 6: claim-ticket.sh <N> impl-<N> implementer --apply;
//   step 7 (dispatch only): dispatch-prompt.mjs render implementer --member impl-<N> ... (router + ledger row are skipped).
import fs from "node:fs";
import path from "node:path";
import {
  resolveEntryPath, LIVE_REPO, PLUGIN_DIR, FLEET_RUN, paths, sandboxEnv, git, sh, fleetRun, readJson, writeJson, sha256, exists,
} from "../lib.mjs";

export const DEFAULT_STALENESS = "no probe was run";

function must(r, what) {
  if (r.status !== 0) throw new Error(`${what} failed (exit ${r.status}): ${(r.stderr || r.stdout).trim().slice(0, 2000)}`);
  return r;
}

export async function claim({ ticket, cell, entry, manifestDir, opts }) {
  const p = paths(ticket, cell);
  const env = sandboxEnv(ticket, cell);
  const repo = p.repo;
  const subs = [];
  const fleetDir = path.join(repo, ".fleet");
  fs.mkdirSync(fleetDir, { recursive: true });

  // --- phase-0 minimum --------------------------------------------------------------------------------------------
  const recipe = readJson(path.join(LIVE_REPO, ".fleet", "recipe.json"));
  const originalDerivedAt = recipe.derivedAt;
  recipe.derivedAt = entry.baseSha; // tidiness: format-checked only, never compared (prereqs notes sec. 4)
  writeJson(path.join(fleetDir, "recipe.json"), recipe);
  fs.copyFileSync(path.join(LIVE_REPO, ".fleet", "labels.json"), path.join(fleetDir, "labels.json"));
  subs.push(`.fleet/recipe.json copied from the live checkout (derivedAt ${originalDerivedAt} -> ${entry.baseSha}); install=${JSON.stringify(recipe.install)} test=${JSON.stringify(recipe.test)} (derive-recipe needs a model member and is not replayed)`);
  subs.push(".fleet/labels.json copied from the live checkout (phase-0 `labels` step not run)");
  const pin = sh("sh", [path.join(PLUGIN_DIR, "scripts", "instruments.sh"), "--pin"], { cwd: repo, env, logName: "claim-instruments-pin", p });
  must(pin, "instruments.sh --pin");
  subs.push("instruments.sh --pin run in the sandbox clone (phase-0 `pin` step); alarm/branch/fast-forward/baseline/preflight/ruleset/tier-roles/metrics/cockpit/rotate/catch-up/reclaim/evict/fold-in/stranded/shortlist not run; no ledger, receipt, heartbeat, router fit, cost guard");
  const recipeCheck = sh(FLEET_RUN, ["derive-testcmd.sh", ".", "test", "--at", "origin/main"], { cwd: repo, env, logName: "claim-derive-test", p });
  must(recipeCheck, "derive-testcmd.sh test --at origin/main");
  const testCmd = recipeCheck.stdout.trim();

  // --- step 3: the ticket read once, saved as issue.json (through the shim: same call the Pull makes) --------------
  const implScratch = path.join(p.scratch, `impl-${ticket}`);
  fs.mkdirSync(implScratch, { recursive: true });
  const view = sh("gh", ["issue", "view", String(ticket), "--json", "title,body,comments,labels,createdAt"], { cwd: repo, env, logName: "claim-issue-view", p });
  must(view, "gh issue view");
  JSON.parse(view.stdout);
  fs.writeFileSync(path.join(implScratch, "issue.json"), view.stdout);

  // --- step 6: claim ----------------------------------------------------------------------------------------------
  const cl = fleetRun("claim-ticket.sh", [String(ticket), `impl-${ticket}`, "implementer", "--apply"], { cwd: repo, env, logName: "claim-ticket", p });
  if (cl.status !== 0) throw new Error(`claim-ticket.sh exit ${cl.status}: ${cl.stderr.trim().slice(0, 2000)}`);
  const receipt = JSON.parse(cl.stdout.trim().split("\n").pop());

  // --- step 7 (dispatch only): render the implementer brief --------------------------------------------------------
  const brief = fs.readFileSync(resolveEntryPath(entry.distilledBrief, manifestDir), "utf8");
  const staleness = opts.staleness ?? entry.originalStaleness ?? DEFAULT_STALENESS;
  const worktree = path.join(repo, receipt.worktree);
  const branch = receipt.branch;
  const rend = fleetRun("dispatch-prompt.mjs", ["render", "implementer", "--member", `impl-${ticket}`, "--ticket", String(ticket), "--worktree", worktree, "--branch", branch, "--scratch", p.scratch, "--brief", brief, "--staleness", staleness, "--json"], { cwd: repo, env, logName: "claim-render-implementer", p });
  if (rend.status !== 0) throw new Error(`dispatch-prompt.mjs render implementer exit ${rend.status}: ${rend.stderr.trim().slice(0, 2000)}`);
  const payload = JSON.parse(rend.stdout);
  const briefPath = path.join(fleetDir, "briefs", `impl-${ticket}.md`);
  const rendered = fs.readFileSync(briefPath, "utf8");
  if (sha256(rendered) !== payload.sha256) throw new Error("rendered brief sha256 differs from the render payload");
  fs.mkdirSync(p.prompts, { recursive: true });
  fs.writeFileSync(path.join(p.prompts, "implementer-brief.md"), rendered);
  writeJson(path.join(p.prompts, "implementer-brief.json"), payload);

  // a faithful claim leaves the main checkout alone and the worktree clean
  const wtHead = git(["-C", worktree, "rev-parse", "HEAD"], { env }).stdout.trim();
  if (wtHead !== entry.baseSha) throw new Error(`worktree HEAD ${wtHead} != baseSha`);
  const issueWrites = readJson(path.join(p.state, "issue-writes.json"));

  return {
    receipt, worktree, branch, testCmd, briefPath, briefSha256: payload.sha256, briefBytes: Buffer.byteLength(rendered),
    staleness, stalenessSource: opts.staleness !== undefined ? "--staleness" : entry.originalStaleness ? "manifest originalStaleness (original Pull's probe text)" : "runbook literal for no probe (pull.mjs:1022)",
    scratchRoot: p.scratch, issueJsonBytes: view.stdout.length, labelsApplied: issueWrites.labelsAdded, substitutions: subs, baseHead: wtHead,
  };
}
