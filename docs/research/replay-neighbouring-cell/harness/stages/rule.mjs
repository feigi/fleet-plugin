// Stage 5 — rule: the Ruling of the first review.
//   survived and unverified both empty -> clean Ruling (deriveRuling's own first branch).
//   otherwise -> ONE headless fable process produces the Charges file (dispositions-fix-pr-<pr>.json) from review.json, the ticket
//   as the implementer was dispatched with it, and the PR diff, under the runbook's own Charge text, told nothing about the Cell;
//   then the plugin's deriveRuling computes the Ruling.
// The runbook gives the Charges to the fix-applier (commands/review-and-fix.md step 2; briefs/fix-applier.md); the stand-in plays
// that duty. See README "Deviations".
import fs from "node:fs";
import path from "node:path";
import { PLUGIN_DIR, paths, readJson, writeJson, exists, sha256, CONTROLLER_MODEL } from "../lib.mjs";
import { runController, controllerFold } from "../omp.mjs";
import { findReviewJson } from "./review.mjs";

const lines = (file, a, b) => fs.readFileSync(file, "utf8").split("\n").slice(a - 1, b).join("\n");

export function chargeInstruction({ repo, pr, run, head, reviewPath, briefPath, recordPath }) {
  const raf = path.join(PLUGIN_DIR, "commands", "review-and-fix.md");
  const fixBrief = path.join(PLUGIN_DIR, "skills", "run-team", "briefs", "fix-applier.md");
  return [
    "You are ruling on one pull request's first review: you write its disposition record, with a Charge on every standing finding. You change no code, push nothing and file nothing.",
    "",
    "Inputs (read them yourself):",
    `- the review result file: ${reviewPath}  (pr ${pr}, head ${head}, run ${run})`,
    `- the ticket as its implementer was dispatched with it: ${briefPath}  (the section between \"The ticket, pasted verbatim\" and \"The controller's staleness probe\")`,
    `- the PR's diff: run \`gh pr diff ${pr}\` from ${repo}`,
    `- the definitions of \`closed_own_ticket\` and \`minted_false_claim\`: the header of ${path.join(repo, "docs/metrics/tier-outcomes.tsv")}`,
    "",
    `Write the record to ${recordPath} and nothing else. What follows is the runbook text on the record and on Charges, verbatim. Where it speaks of a fix-applier applying or filing, you rule the same way but do not do it: for each entry choose \`scope\`, \`claimKind\` and \`disposition\` as the text asks, and charge as if the work stood as submitted.`,
    "",
    "--- the record and its entries (review-and-fix.md, step 2) ---",
    lines(raf, 20, 20),
    "",
    "--- Charges (review-and-fix.md, step 2) ---",
    lines(raf, 21, 21),
    "",
    "--- the fix-applier brief on Charging ---",
    lines(fixBrief, 83, 87),
    "",
    `The record's top-level keys are exactly: "head": ${JSON.stringify(head)}, "run": ${JSON.stringify(run)}, "entries": [...]. One entry per \`survived\` and per \`unverified\` finding, plus one per \`refuted\` finding you reverse. Each entry: bucket, index, scope, claimKind, disposition, reason (where it applies), charge, and chargeReason (only with charge \`none\`). When done, reply with one line: the path you wrote.`,
  ].join("\n");
}

export async function rule({ ticket, cell, entry, opts }) {
  const p = paths(ticket, cell);
  const rv = readJson(p.stageFile("review"));
  if (rv.status !== "ok" || !rv.result?.reviewJson?.length) return { __skipped: `no review.json (review stage: ${rv.status}${rv.result ? " / " + (rv.result.processNote ?? "no file") : ""})` };
  const reviewPath = rv.result.reviewJson[rv.result.reviewJson.length - 1];
  const review = readJson(reviewPath);
  const run = path.basename(path.dirname(reviewPath));
  const pr = String(review.pr);
  const { deriveRuling } = await import(`file://${path.join(PLUGIN_DIR, "scripts", "tier-outcomes.mjs")}`);
  const out = { review: reviewPath, run, head: review.head, counts: review.counts, survivedBySeverity: bySeverity(review.survived), unverifiedBySeverity: bySeverity(review.unverified), refutedBySeverity: bySeverity(review.refuted) };
  const recordPath = path.join(p.scratch, `dispositions-fix-pr-${pr}.json`);
  if (!(review.survived.length === 0 && review.unverified.length === 0)) {
    const briefPath = path.join(p.repo, ".fleet", "briefs", `impl-${ticket}.md`);
    const message = chargeInstruction({ repo: p.repo, pr, run, head: review.head, reviewPath, briefPath, recordPath });
    fs.writeFileSync(path.join(p.prompts, "rule-charges-prompt.txt"), message);
    if (/slow-high|task-high|smol-high|\bCell\b/i.test(message)) out.promptMentionsCell = true; // the runbook text itself must not carry it
    const proc = await runController({ ticket, cell, name: "rule-controller", message, maxCost: opts.ruleMaxCost ?? 10, maxTime: "30m", model: opts.controllerModel ?? CONTROLLER_MODEL, restrict: true });
    out.controllerExit = proc.status;
    out.controllerWallS = proc.wallS;
    out.sessions = proc.sessions;
    let spend = 0;
    for (const s of proc.sessions) {
      const cf = await controllerFold(p.sessions, s);
      if (cf) spend += cf.spendUsd ?? 0;
    }
    out.controllerSpendUsd = Math.round(spend * 1e6) / 1e6;
    out.chargesFile = exists(recordPath) ? recordPath : null;
  }
  const record = () => {
    if (!exists(recordPath)) return { missing: `no ${recordPath}` };
    let value;
    try {
      value = readJson(recordPath);
    } catch (e) {
      return { missing: `${recordPath} is not valid JSON: ${e.message}` };
    }
    if (value.run !== run) return { missing: `${recordPath} names run ${value.run}, not ${run}` };
    return { file: path.basename(recordPath), path: recordPath, value };
  };
  const ruling = deriveRuling({ run, head: review.head, review: { survived: review.survived, refuted: review.refuted, unverified: review.unverified, dimensionsUnrun: review.dimensionsUnrun ?? [] }, record });
  out.ruling = ruling;
  writeJson(path.join(p.run, "ruling.json"), ruling);
  return out;
}

function bySeverity(arr) {
  const o = { critical: 0, important: 0, suggestion: 0 };
  for (const f of arr ?? []) o[f.severity] = (o[f.severity] ?? 0) + 1;
  return o;
}
