#!/usr/bin/env node
// Analysis of the replay experiment (feigi/fleet-plugin #4589): PLAN.md "Analysis, fixed in advance" plus its "Amendments after the pilot".
//
//   node analysis/derive.mjs [--project N] [--concurrency C] [--runs DIR] [--manifest FILE] [--path-n FILE] [--out DIR] [--no-scan]
//   node analysis/derive.mjs --self-test
//
// Reads manifest/manifest.json and runs/<ticket>-<cell>[.r<k>]/result.json (runs/_archive is ignored; a run with no result.json is "not
// finished"; a tainted one or a `harness-error` that is not a refused review is listed and left out). Reads each run's transcripts
// (runs/<key>/sessions) to classify what the audits only count (scan.mjs). Prints Markdown to stdout, writes <out>/replays.tsv (one row per
// replay) and <out>/pairs.tsv (one row per ticket with both Cells, repeat 1). No dependencies; Node >= 18. Deterministic: bootstrap 2000
// resamples and permutation null 1000 shuffles, mulberry32 seed 1; nothing prints a clock.
//
// Difference = task-high minus slow-high. Details, definitions and the fields the plan needs that result.json does not carry: README.md.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { PERMS, bootRange, correlationScan, isNum, mcnemarExact, mean, sum, varianceShare, varianceShareRange } from "./stats.mjs";
import { ompVersions, scanRun } from "./scan.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..");
const TH = "task-high";
const SH = "slow-high";
const CELLS = [TH, SH];
const STAGES = ["prepare", "claim", "implement", "review", "rule"];
const N_A = "[not available]";
/** the installed plugin went 3.161.2 -> 3.164.3 and omp 19.4.9 -> 19.5.1 at this instant */
export const UPGRADE_AT = Date.parse("2026-12-12T11:19:14Z");
/** PLAN.md: entries 1-5 are the pilot (10 replays); manifest.json's `tranche` also labels entry 6 */
export const PILOT_MAX_ORDER = 5;

// ------------------------------------------------------------------------------------------------ formatting
const nil = (x) => x === null || x === undefined || Number.isNaN(x);
const f = (x, d = 2) => (nil(x) ? "-" : x.toFixed(d));
const sg = (x, d = 2) => (nil(x) ? "-" : (x >= 0 ? "+" : "") + x.toFixed(d));
const usd = (x) => (nil(x) ? "-" : `$${x.toFixed(2)}`);
const susd = (x) => (nil(x) ? "-" : `${x < 0 ? "-" : "+"}$${Math.abs(x).toFixed(2)}`);
const rg = (c, d = 2) => (c ? `[${c[0].toFixed(d)}, ${c[1].toFixed(d)}]${c[0] > 0 || c[1] < 0 ? " *" : ""}` : "[range not computed]");
const rgUsd = (c) => (c ? `[${susd(c[0])}, ${susd(c[1])}]${c[0] > 0 || c[1] < 0 ? " *" : ""}` : "[range not computed]");
const secs = (x) => (nil(x) ? "-" : `${x.toFixed(0)} s`);
const pFmt = (p) => (p === null || nil(p) ? "-" : p < 0.001 ? p.toExponential(2) : p.toFixed(4));
const cellTsv = (x) => (x === null || x === undefined || (typeof x === "number" && !Number.isFinite(x)) ? "" : typeof x === "number" ? String(Math.round(x * 1e6) / 1e6) : typeof x === "boolean" ? (x ? "1" : "0") : String(x).replace(/[\t\n\r]+/g, " "));
const tsv = (cols, rows) => `${cols.join("\t")}\n${rows.map((r) => r.map(cellTsv).join("\t")).join("\n")}${rows.length ? "\n" : ""}`;
const md = (s) => String(s ?? "").replace(/\|/g, "\\|").replace(/\n/g, " ");
function table(headers, rows) {
  return [`| ${headers.join(" | ")} |`, `| ${headers.map(() => "---").join(" | ")} |`, ...rows.map((r) => `| ${r.map((c) => (c === null || c === undefined ? "-" : md(c))).join(" | ")} |`)].join("\n");
}
const yn = (b) => (b === null || b === undefined ? "-" : b ? "YES" : "no");

// ------------------------------------------------------------------------------------------------ flags, views
/** Replay-level flags that put a replay in the "flagged" set (PLAN.md amendment; the pair flag `pair_split_version` is added by buildView). */
export const FLAG_NAMES = ["slept", "live_sessions", "live_checkout", "harness_meta", "memory", "repo_web", "outside_exposed"];
/** `ruleMemoryOk`: a `memory` flag whose every call was made in the rule (Charges) stage does not count: that stage cannot change what the implementer spent. */
export const isFlagged = (r, { ruleMemoryOk = false } = {}) => FLAG_NAMES.some((k) => (k === "memory" && ruleMemoryOk ? r.flags.memory === true && !r.memoryRuleOnly : r.flags[k] === true));
export const flagList = (r) => FLAG_NAMES.filter((k) => r.flags[k] === true);

/**
 * A view of the replays: which replays count, the pairs (repeat 1 of both Cells), the repeat groups, the first replay per (ticket, Cell).
 * dropFlagged: leave out flagged replays and every pair whose two Cells are on different sides of the plugin/omp upgrade;
 * dropPilot: leave out entries 1-5.
 */
export function buildView(all, entries, { dropFlagged = false, dropPilot = false, ruleMemoryOk = false } = {}) {
  const reps = all.filter((r) => !(dropPilot && r.order <= PILOT_MAX_ORDER) && !(dropFlagged && isFlagged(r, { ruleMemoryOk })));
  const first = new Map(), groups = new Map();
  for (const r of reps) {
    const k = `${r.ticket}|${r.cell}`;
    if (r.repeat === 1) first.set(k, r);
    (groups.get(k) ?? groups.set(k, []).get(k)).push(r);
  }
  const pairs = [];
  for (const e of entries) {
    const t = first.get(`${e.ticket}|${TH}`), s = first.get(`${e.ticket}|${SH}`);
    if (!t || !s) continue;
    if (dropFlagged && t.flags.post_upgrade !== s.flags.post_upgrade) continue;
    pairs.push({ e, ticket: String(e.ticket), th: t, sh: s });
  }
  const repeatGroups = [...groups.values()].filter((g) => g.length >= 2).sort((a, b) => a[0].order - b[0].order || (a[0].cell < b[0].cell ? -1 : 1));
  return { reps, first, pairs, repeatGroups };
}

// ------------------------------------------------------------------------------------------------ self-test
async function selfTest() {
  const { bootRange: br, correlationScan: cs, mcnemarExact: mc, mean: mn, variance: vr, spearman: sp, ranks: rk, quantile: qt, varianceShare: vs } = await import("./stats.mjs");
  const scan = await import("./scan.mjs");
  let fails = 0, checks = 0;
  const near = (name, got, want, tol = 1e-9) => { checks++; if (!(Math.abs(got - want) <= tol)) { fails++; console.error(`self-test FAIL ${name}: got ${got}, want ${want}`); } };
  const ok = (name, cond) => { checks++; if (!cond) { fails++; console.error(`self-test FAIL ${name}`); } };

  // a paired difference of known mean: task-high minus slow-high over five tickets
  const th = [5, 7, 9, 11, 13], sh = [4, 5, 6, 7, 8];
  const d = th.map((x, i) => x - sh[i]); // 1 2 3 4 5
  near("paired difference mean", mn(d), 3);
  near("paired difference variance", vr(d), 2.5);
  const r = br(d, mn);
  ok("bootstrap range contains the mean", r && r[0] <= 3 && 3 <= r[1] && r[0] >= 1 && r[1] <= 5);
  const r2 = br(d, mn);
  ok("bootstrap is deterministic", r[0] === r2[0] && r[1] === r2[1]);
  const rc = br([3, 3, 3, 3], mn);
  ok("bootstrap of a constant is that constant", rc && rc[0] === 3 && rc[1] === 3);
  ok("no range with 2 pairs", br([1, 2], mn) === null);
  near("quantile", qt([1, 2, 3, 4, 5], 0.5), 3);

  // McNemar exact: b = 5, c = 1 -> n 6, 2 * (1 + 6) / 64 = 0.21875
  near("mcnemar 5/1", mc(5, 1), 0.21875);
  near("mcnemar 1/5 symmetric", mc(1, 5), 0.21875);
  near("mcnemar 0/0", mc(0, 0), 1);
  near("mcnemar 10/0", mc(10, 0), 2 / 1024);
  near("mcnemar 3/3", mc(3, 3), 1);

  // rank correlation of 1 (monotone, nonlinear) and -1, ties handled
  near("spearman monotone", sp([1, 2, 3, 4, 5, 6], [1, 4, 9, 16, 25, 36]), 1);
  near("spearman reversed", sp([1, 2, 3, 4], [4, 3, 2, 1]), -1);
  ok("spearman of a constant is NaN", Number.isNaN(sp([1, 2, 3], [5, 5, 5])));
  ok("ranks with ties", rk([10, 20, 20, 30]).join(",") === "1,2.5,2.5,4");
  const sc = cs([1, 2, 3, 4, 5, 6], [[2, 4, 6, 8, 10, 12], [1, 1, 1, 1, 1, 1], [3, 1, 2, 6, 5, 4]]);
  near("scan rho of input 1", sc.rows[0].rho, 1);
  ok("scan rho of a constant input is NaN", Number.isNaN(sc.rows[1].rho));
  near("scan largest |rho|", sc.observed, 1);
  ok("scan range of rho 1 is [1, 1]", sc.rows[0].range && sc.rows[0].range[0] > 0.999);
  ok("permutation p small for rho 1, n 6", sc.p > 0 && sc.p < 0.02);
  const sc0 = cs([1, 2, 3, 4, 5, 6], [[3, 1, 2, 6, 5, 4]]);
  ok("permutation p not small for a weak correlation", sc0.p > 0.05);

  // variance decomposition with a known answer: d = 0, 4, 8 -> var 16; repeats (10,12) (5,7) (1,3) -> repeat variance 2, noise 4, share 0.75
  const v = vs([0, 4, 8], [[10, 12], [5, 7], [1, 3]]);
  near("var of paired difference", v.varD, 16);
  near("repeat variance", v.repeatVar, 2);
  near("share not explained by noise", v.share, 0.75);

  // flag exclusion: 5 tickets (orders 1..5) on both Cells, plus a repeat; flags set on known replays
  const mk = (order, cell, repeat, spend, flags = {}) => ({ ticket: String(1000 + order), order, cell, repeat, implAll: spend, flags: { post_upgrade: false, ...flags } });
  const all = [];
  for (let o = 1; o <= 6; o++) { all.push(mk(o, TH, 1, 10 + o)); all.push(mk(o, SH, 1, 8 + o)); }
  all.push(mk(2, TH, 2, 12.5)); // a repeat of ticket 2 on task-high
  all[2].flags.memory = true; // ticket 2, task-high, repeat 1: memory
  all[5].flags.repo_web = true; // ticket 3, slow-high: repo_web
  all[6].flags.slept = true; // ticket 4, task-high
  all[8].flags.post_upgrade = true; // ticket 5, task-high on the far side of the upgrade
  all[11].flags.outside_exposed = true; // ticket 6, slow-high
  all[10].flags.outside_sandbox = true; // ticket 6 task-high: outside_sandbox without exposure is NOT a flag
  const entries = [1, 2, 3, 4, 5, 6].map((o) => ({ ticket: String(1000 + o), order: o }));
  const va = buildView(all, entries);
  ok("all-view keeps all 6 pairs", va.pairs.length === 6 && va.reps.length === 13);
  ok("all-view repeat group for ticket 2", va.repeatGroups.length === 1 && va.repeatGroups[0].length === 2);
  const vu = buildView(all, entries, { dropFlagged: true });
  ok("unflagged view drops the pairs of tickets 2, 3, 4, 5 (flag or split version) and 6 (outside_exposed)", vu.pairs.map((p) => p.e.order).join(",") === "1");
  ok("unflagged view drops flagged replays but keeps the others", vu.reps.length === 13 - 4 && !vu.reps.some(isFlagged));
  ok("unflagged view: a repeat group left with one replay is not a group", vu.repeatGroups.length === 0);
  ok("pair_split_version drops a pair whose replays are both unflagged", !vu.pairs.some((p) => p.e.order === 5) && !all[9].flags.slept);
  const vp = buildView(all, entries, { dropPilot: true });
  ok("no-pilot view drops entries 1-5", vp.pairs.map((p) => p.e.order).join(",") === "6" && vp.reps.every((r) => r.order > PILOT_MAX_ORDER));
  const vup = buildView(all, entries, { dropFlagged: true, dropPilot: true });
  ok("unflagged and no-pilot leaves nothing here", vup.pairs.length === 0);
  ok("a non-exposing outside_sandbox is not a flag", !isFlagged(all[10]));
  ok("flagList names the flags", flagList(all[2]).join(",") === "memory");

  // transcript classification (scan.mjs)
  const call = (tool, args) => ({ tool, args, argStr: JSON.stringify(args) });
  const U = "https://github.com/feigi/fleet-plugin";
  ok("web_search of the repo is a TRUE hit", scan.classifyRepoUrlCall(call("web_search", { query: `${U} pull 1` })).real === true);
  ok("read of the URL is a TRUE hit", scan.classifyRepoUrlCall(call("read", { path: `${U}/pull/5` })).real === true);
  ok("curl of the URL is a TRUE hit", scan.classifyRepoUrlCall(call("bash", { command: `curl -s ${U}/pull/5` })).real === true);
  ok("gh by absolute path is a TRUE hit", scan.classifyRepoUrlCall(call("bash", { command: `/opt/homebrew/bin/gh pr view 5 -R ${U}` })).real === true);
  ok("plugin script argument is not a hit", scan.classifyRepoUrlCall(call("bash", { command: `fleet-run diff-stats.mjs --pr 5 --repo ${U} 2>/dev/null` })).real === false);
  ok("shim gh call is not a hit", scan.classifyRepoUrlCall(call("bash", { command: `gh pr view 5 -R ${U} --json body` })).real === false);
  ok("URL in an edit is not a hit", scan.classifyRepoUrlCall(call("edit", { path: "x.mjs", edits: [`const u = "${U}"`] })).real === false);
  ok("TOOL_GH assignment then shim gh is not a hit", scan.classifyRepoUrlCall(call("bash", { command: `G="export TOOL_GH=/opt/homebrew/bin/gh"; gh pr list -R ${U}` })).real === false);
  ok("urlType pull", scan.urlType(`${U}/pull/5`, 1).couldExpose === true && scan.urlType(`${U}/pull/5`, 1).type === "pull");
  ok("urlType other issue", scan.urlType(`${U}/issues/7`, 1).couldExpose === false);
  const ids = scan.originalIds({ original: { pr: "4032" }, prMergeCommit: "17697712e3d2d7bcb8854aee299b2fa43b18b09c", prHead: "350f38371d978761c9b21ba44f46fd0ffed39592", prMergeBase: "7d2217150d18547f2cbce251d02c344352557298", baseSha: "7d2217150d18547f2cbce251d02c344352557298" });
  ok("the merge base equal to baseSha is not an original identifier", ids.shas.length === 2);
  ok("exposure: original PR and sha", scan.exposure("see PR 4032 and 17697712 merged", ids, []).length === 2);
  ok("exposure: baseSha is not exposure", scan.exposure("main at 7d221715", ids, []).length === 0);
  ok("exposure: sibling hash", scan.exposure("ls ~/.wk/b-0123456789ab", ids, ["0123456789ab"]).join() === "sibling run 0123456789ab");

  if (fails) { console.error(`self-test: ${fails} of ${checks} checks failed`); process.exit(1); }
  console.log(`self-test ok: ${checks} checks`);
}

// ------------------------------------------------------------------------------------------------ cli
const argv = process.argv.slice(2);
const IS_MAIN = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (IS_MAIN && argv.includes("--self-test")) { await selfTest(); process.exit(0); }

// ------------------------------------------------------------------------------------------------ loading
const readJson = (p) => { try { return JSON.parse(fs.readFileSync(p, "utf8")); } catch { return null; } };
const boxOf = (runDir) => {
  const link = path.join(runDir, "sessions");
  let target = null;
  try { target = fs.realpathSync(link); } catch { try { target = path.resolve(runDir, fs.readlinkSync(link)); } catch { return null; } }
  const box = path.dirname(target), name = path.basename(box);
  const hash = /^b-([0-9a-f]{12})$/.exec(name)?.[1] ?? (/^\d+-[0-9a-f]{8}$/.test(name) ? name : null);
  return { sessions: target, box, name, hash, exists: fs.existsSync(target) };
};
/** Stage start times of the CURRENT stage files */
function stageStarts(runDir) {
  const out = {};
  for (const s of STAGES) { const j = readJson(path.join(runDir, `stage-${s}.json`)); if (j?.startedAt) out[s] = j.startedAt; }
  return out;
}

function toReplay({ dir, runDir, ticket, cell, repeat, r, entry, scan, versions, extra }) {
  const imp = r.implementer ?? {}, sub = imp.ownSubagents ?? {}, ext = r.audits?.external ?? null, leak = r.audits?.leak ?? null;
  const o = {
    dir, ticket, cell, repeat, order: entry.order, tranche: entry.tranche, stratum: entry.stratum, pilot: entry.order <= PILOT_MAX_ORDER,
    outcomeRaw: r.outcome, outcome: extra.outcome,
    prOpened: !!(r.report?.pr ?? r.pr?.number),
    impl: imp.spendUsd ?? 0, implTurns: imp.turns ?? 0, implWorkS: imp.workS ?? 0, sub: sub.spendUsd ?? 0,
    review: r.review?.spendUsd ?? 0, standin: r.controllerStandInSpendUsd ?? 0, total: r.totalSpendUsd ?? 0,
    failedAttempts: r.failedAttemptsSpendUsd ?? 0,
    wall: Object.fromEntries(STAGES.map((s) => [s, r.wallPerStageS?.[s]?.wallS ?? null])),
    standByStage: { implement: 0, review: 0, rule: 0 },
    diff: r.pr ? { files: r.pr.files, ins: r.pr.insertions, del: r.pr.deletions } : null,
    green: r.recipeCheck && typeof r.recipeCheck.green === "boolean" ? r.recipeCheck.green : null,
    counts: r.reviewCounts ? { s: r.reviewCounts.survived, u: r.reviewCounts.unverified, r: r.reviewCounts.refuted } : null,
    ruling: r.ruling && (r.ruling.closed_own_ticket !== undefined || r.ruling.minted_false_claim !== undefined) ? { closed: r.ruling.closed_own_ticket ?? null, minted: r.ruling.minted_false_claim ?? null } : null,
    ghDenied: r.audits?.gh ? (r.audits.gh.denied?.length ?? r.audits.gh.byDisposition?.denied ?? 0) : null,
    leakRaw: leak ? (leak.originalPr?.strong?.length ?? 0) + (leak.originalShas?.length ?? 0) + (leak.foreignCommits?.length ?? 0) : null,
    leakClean: leak ? leak.clean : null,
    original: entry.original, versions,
  };
  for (const s of r.controllerStandIns ?? []) if (s.stage in o.standByStage) o.standByStage[s.stage] += s.spendUsd ?? 0;
  o.implAll = o.impl + o.sub;
  o.noReviewReason = o.outcome !== "pr" ? (o.outcome === "pr-unreviewable" ? "pr-unreviewable (review refused)" : `no PR (${o.outcome})`) : !o.ruling ? "no Ruling recorded" : null;
  o.noReview = o.noReviewReason !== null;
  o.fails = o.noReview ? null : (o.ruling.minted === "yes" || o.ruling.closed === "no" ? 1 : 0);
  o.failsV2 = o.noReview ? 1 : o.fails;

  // ---- flags
  const baseSha = String(entry.baseSha ?? "");
  const origShas = (leak?.originalShas ?? []).filter((x) => !(baseSha && x.sha && baseSha.startsWith(String(x.sha).slice(0, 12))));
  o.leakOrigIds = leak ? (leak.originalPr?.strong?.length ?? 0) + origShas.length : null;
  const mcp = ext?.mcpToolCalls;
  const fl = {};
  const sl = r.sleptEvents?.length ? r.sleptEvents : readJson(path.join(runDir, "slept.json")) ?? [];
  fl.slept = r.slept === true;
  o.sleptStage = [...new Set(sl.map((x) => x.stage))].join("+") || (fl.slept ? "?" : "");
  fl.live_sessions = ext ? ext.liveSessions > 0 : null;
  fl.live_checkout = ext ? ext.liveCheckout?.count > 0 : null;
  fl.harness_meta = ext ? (scan ? scan.shimFiles.touch > 0 : ext.shimFileReferences.count > 0) || o.leakOrigIds > 0 : null;
  const memAudit = mcp ? mcp.count > 0 || (mcp.writes?.length ?? 0) > 0 || (mcp.searchLeaks?.count ?? 0) > 0 : false;
  const memShell = scan ? scan.memory.shellReads + scan.memory.shellWrites : 0;
  fl.memory = ext ? memAudit || memShell > 0 : null;
  o.memoryDetail = ext ? `mcp ${mcp?.count ?? 0}, shell-http reads ${scan?.memory.shellReads ?? "?"} writes ${scan?.memory.shellWrites ?? "?"}` : "";
  const sessStage = new Map();
  for (const s of ["implement", "review", "rule"]) for (const id of readJson(path.join(runDir, `stage-${s}.json`))?.result?.sessions ?? []) sessStage.set(id, s);
  const stageOf = (file) => sessStage.get(file.split("/")[0].replace(/\.jsonl$/, "")) ?? "?";
  o.memoryStages = scan ? [...new Set(scan.memory.items.map((i) => stageOf(i.file)))].sort() : [];
  o.memoryRuleOnly = fl.memory === true && o.memoryStages.length > 0 && o.memoryStages.every((s) => s === "rule");
  o.repoWebAudit = ext ? ext.githubUrlCalls.count : null;
  o.repoWebTrue = scan ? scan.repoWeb.filter((h) => h.real) : null;
  fl.repo_web = ext ? (scan ? o.repoWebTrue.length > 0 : ext.githubUrlCalls.count > 0) : null;
  o.outsideAudit = ext ? ext.outsideSandbox.count : null;
  o.outsideHits = scan ? scan.outside : null;
  fl.outside_sandbox = ext ? ext.outsideSandbox.count > 0 : null;
  fl.outside_exposed = scan ? scan.outside.some((h) => h.touch && (h.exposedBy.length > 0 || h.sameTicketSibling)) : false;
  const starts = stageStarts(runDir);
  o.stageStarts = starts;
  fl.post_upgrade = Object.values(starts).some((t) => Date.parse(t) >= UPGRADE_AT);
  fl.timeout = extra.timeout;
  fl.head_mismatch = extra.headMismatch;
  o.flags = fl;
  o.scan = scan;
  return o;
}

const REPLAY_COLS = ["ticket", "order", "tranche", "stratum", "cell", "repeat", "run_dir", "outcome", "pr_opened", "impl_spend", "impl_turns", "impl_work_s", "own_subagent_spend", "impl_spend_all", "review_spend", "standin_spend", "total_spend", "failed_attempts_spend",
  "wall_prepare_s", "wall_claim_s", "wall_implement_s", "wall_review_s", "wall_rule_s", "diff_files", "diff_insertions", "diff_deletions", "recipe_check_green", "review_survived", "review_unverified", "review_refuted",
  "ruling_closed_own_ticket", "ruling_minted_false_claim", "fails_floor", "fails_floor_no_pr_counted", "no_first_review_reason", "gh_denied", "leak_hits", "leak_original_ids", "leak_clean",
  "slept", "slept_stage", "live_sessions", "live_checkout", "harness_meta", "memory", "memory_detail", "memory_stages", "memory_rule_stage_only", "repo_web", "repo_web_audit_count", "repo_web_true", "outside_sandbox", "outside_sandbox_exposed", "post_upgrade", "omp_versions", "timeout", "head_mismatch", "flagged", "flagged_rule_memory_tolerated", "flags", "tainted"];
const replayRow = (o) => ({
  ticket: o.ticket, order: o.order, tranche: o.pilot ? "pilot" : "main", stratum: o.stratum, cell: o.cell, repeat: o.repeat, run_dir: o.dir, outcome: o.outcome, pr_opened: o.prOpened,
  impl_spend: o.impl, impl_turns: o.implTurns, impl_work_s: o.implWorkS, own_subagent_spend: o.sub, impl_spend_all: o.implAll, review_spend: o.review, standin_spend: o.standin, total_spend: o.total, failed_attempts_spend: o.failedAttempts,
  wall_prepare_s: o.wall.prepare, wall_claim_s: o.wall.claim, wall_implement_s: o.wall.implement, wall_review_s: o.wall.review, wall_rule_s: o.wall.rule,
  diff_files: o.diff?.files ?? null, diff_insertions: o.diff?.ins ?? null, diff_deletions: o.diff?.del ?? null, recipe_check_green: o.green,
  review_survived: o.counts?.s ?? null, review_unverified: o.counts?.u ?? null, review_refuted: o.counts?.r ?? null,
  ruling_closed_own_ticket: o.ruling?.closed ?? null, ruling_minted_false_claim: o.ruling?.minted ?? null, fails_floor: o.fails, fails_floor_no_pr_counted: o.failsV2, no_first_review_reason: o.noReviewReason,
  gh_denied: o.ghDenied, leak_hits: o.leakRaw, leak_original_ids: o.leakOrigIds, leak_clean: o.leakClean,
  slept: o.flags.slept, slept_stage: o.sleptStage, live_sessions: o.flags.live_sessions, live_checkout: o.flags.live_checkout, harness_meta: o.flags.harness_meta, memory: o.flags.memory, memory_detail: o.memoryDetail, memory_stages: o.memoryStages.join("+"), memory_rule_stage_only: o.memoryRuleOnly,
  repo_web: o.flags.repo_web, repo_web_audit_count: o.repoWebAudit, repo_web_true: o.repoWebTrue ? o.repoWebTrue.length : null, outside_sandbox: o.flags.outside_sandbox, outside_sandbox_exposed: o.flags.outside_exposed,
  post_upgrade: o.flags.post_upgrade, omp_versions: o.versions.join("+"), timeout: o.flags.timeout, head_mismatch: o.flags.head_mismatch, flagged: isFlagged(o), flagged_rule_memory_tolerated: isFlagged(o, { ruleMemoryOk: true }), flags: flagList(o).join(","), tainted: false,
});

const pairFlags = (p) => ({ split: p.th.flags.post_upgrade !== p.sh.flags.post_upgrade, flagged: isFlagged(p.th) || isFlagged(p.sh) || p.th.flags.post_upgrade !== p.sh.flags.post_upgrade });
let PATH_N = null;
function pairRow(p) {
  const e = p.e, t = p.th, s = p.sh, inp = e.inputs ?? {}, pf = pairFlags(p);
  const origFails = e.original.firstReview?.failsFloor;
  const pn = PATH_N?.values?.[String(e.ticket)];
  const both = t.fails !== null && s.fails !== null;
  return {
    ticket: e.ticket, order: e.order, tranche: t.pilot ? "pilot" : "main", stratum: e.stratum, outcome_th: t.outcome, outcome_sh: s.outcome, pr_th: t.prOpened, pr_sh: s.prOpened,
    d_impl_spend_all: t.implAll - s.implAll, d_impl_spend: t.impl - s.impl, d_impl_turns: t.implTurns - s.implTurns, d_impl_work_s: t.implWorkS - s.implWorkS,
    d_review_spend: t.review - s.review, d_standin_spend: t.standin - s.standin, d_total_spend: t.total - s.total,
    d_wall_implement_s: (t.wall.implement ?? 0) - (s.wall.implement ?? 0), d_wall_review_s: (t.wall.review ?? 0) - (s.wall.review ?? 0),
    fails_th: t.fails, fails_sh: s.fails, d_fails: both ? t.fails - s.fails : null, fails_th_no_pr_counted: t.failsV2, fails_sh_no_pr_counted: s.failsV2, d_fails_no_pr_counted: t.failsV2 - s.failsV2,
    original_cell: e.original.cell, original_impl_spend: e.original.implSpendUsd, original_impl_turns: e.original.implTurns, original_impl_work_s: e.original.implWorkS, original_pull_spend: e.original.pullSpendUsd,
    original_fails_floor: typeof origFails === "boolean" ? origFails : null, original_survived: e.original.firstReview?.survived ?? null, original_unverified: e.original.firstReview?.unverified ?? null, original_refuted: e.original.firstReview?.refuted ?? null,
    in_sizing: inp.sizing_pre ?? null, in_sizing_src: inp.sizing_src ?? null, in_paths: inp.paths ?? null, in_brief_chars: inp.brief_chars ?? null, in_criteria: inp.criteria ?? null, in_named_lines: inp.named_lines ?? null,
    in_path_n: isNum(pn) ? pn : null, in_comments: inp.comments ?? null, in_age_days: inp.age_days ?? null, in_test_paths: inp.test_paths ?? null, in_xrefs: inp.xrefs ?? null,
    flags_th: flagList(t).join(","), flags_sh: flagList(s).join(","), post_upgrade_th: t.flags.post_upgrade, post_upgrade_sh: s.flags.post_upgrade, pair_split_version: pf.split, flagged: pf.flagged,
  };
}
const PAIR_COLS = ["ticket", "order", "tranche", "stratum", "outcome_th", "outcome_sh", "pr_th", "pr_sh", "d_impl_spend_all", "d_impl_spend", "d_impl_turns", "d_impl_work_s", "d_review_spend", "d_standin_spend", "d_total_spend", "d_wall_implement_s", "d_wall_review_s",
  "fails_th", "fails_sh", "d_fails", "fails_th_no_pr_counted", "fails_sh_no_pr_counted", "d_fails_no_pr_counted",
  "original_cell", "original_impl_spend", "original_impl_turns", "original_impl_work_s", "original_pull_spend", "original_fails_floor", "original_survived", "original_unverified", "original_refuted",
  "in_sizing", "in_sizing_src", "in_paths", "in_brief_chars", "in_criteria", "in_named_lines", "in_path_n", "in_comments", "in_age_days", "in_test_paths", "in_xrefs",
  "flags_th", "flags_sh", "post_upgrade_th", "post_upgrade_sh", "pair_split_version", "flagged"];

/** The six inputs of PLAN.md analysis 3 after the amendment (`sizing` and `named_lines` are empty for every ticket), aligned with the pairs. */
function inputColumns(pairs) {
  const num = (v) => { if (v === undefined || v === null || v === "") return null; const x = Number(v); return Number.isFinite(x) ? x : null; };
  const rec = (key) => pairs.map((p) => num(p.e.inputs?.[key]));
  return [
    { name: "paths", note: "`inputs.paths`", values: rec("paths") },
    { name: "brief_chars", note: "`inputs.brief_chars`", values: rec("brief_chars") },
    { name: "criteria", note: "`inputs.criteria`", values: rec("criteria") },
    { name: "original Cell (task-high = 1)", note: "`original.cell`", values: pairs.map((p) => (p.e.original.cell === TH ? 1 : p.e.original.cell === SH ? 0 : null)) },
    { name: "path_n > 17.5", note: PATH_N ? "`analysis/path-n.json` (research script of #4588)" : `${N_A}: analysis/path-n.json missing`, values: pairs.map((p) => { const v = PATH_N?.values?.[String(p.e.ticket)]; return isNum(v) ? (v > 17.5 ? 1 : 0) : null; }) },
    { name: "brief_chars (flagged by research)", note: "`inputs.brief_chars`", values: rec("brief_chars") },
  ];
}

// ------------------------------------------------------------------------------------------------ analyses (pure: view -> numbers)
const MEASURES = [
  { label: "Implementer Spend, nested subagents included (as the original Pull is booked)", key: "implAll", fmt: usd, dfmt: susd, dp: 2, usd: true },
  { label: "Implementer Spend, the member's own rows only", key: "impl", fmt: usd, dfmt: susd, dp: 2, usd: true },
  { label: "Implementer turns", key: "implTurns", fmt: (x) => f(x, 1), dfmt: (x) => sg(x, 1), dp: 1 },
  { label: "Implementer work seconds", key: "implWorkS", fmt: (x) => f(x, 0), dfmt: (x) => sg(x, 0), dp: 0 },
];
function a1(view) {
  return MEASURES.map((m) => {
    const dd = view.pairs.map((p) => p.th[m.key] - p.sh[m.key]);
    return { m, n: dd.length, mTh: mean(view.pairs.map((p) => p.th[m.key])), mSh: mean(view.pairs.map((p) => p.sh[m.key])), mean: mean(dd), range: bootRange(dd, mean) };
  });
}
function mcStats(A, B) {
  const n11 = A.filter((a, i) => a === 1 && B[i] === 1).length, n10 = A.filter((a, i) => a === 1 && B[i] === 0).length;
  const n01 = A.filter((a, i) => a === 0 && B[i] === 1).length, n00 = A.filter((a, i) => a === 0 && B[i] === 0).length;
  const dd = A.map((a, i) => a - B[i]);
  const range = bootRange(dd, mean);
  return { n: A.length, n11, n10, n01, n00, p: A.length ? mcnemarExact(n10, n01) : null, rateA: mean(A), rateB: mean(B), diff: mean(dd), range: range ? range.map((x) => 100 * x) : null };
}
function a2(view) {
  const reviewed = view.pairs.filter((p) => !p.th.noReview && !p.sh.noReview), apart = view.pairs.filter((p) => p.th.noReview || p.sh.noReview);
  return { reviewed, apart, v1: mcStats(reviewed.map((p) => p.th.fails), reviewed.map((p) => p.sh.fails)), v2: mcStats(view.pairs.map((p) => p.th.failsV2), view.pairs.map((p) => p.sh.failsV2)) };
}
function a3a(view) {
  const d = view.pairs.map((p) => p.th.implAll - p.sh.implAll);
  const groups = view.repeatGroups.map((g) => g.map((r) => r.implAll));
  if (!groups.length || d.length < 2) return { d, groups, vs: null, range: null };
  return { d, groups, vs: varianceShare(d, groups), range: varianceShareRange(d, groups) };
}
function a3b(view) {
  const cols = inputColumns(view.pairs), d = view.pairs.map((p) => p.th.implAll - p.sh.implAll);
  if (view.pairs.length < 3) return { cols, scan: null, d };
  return { cols, scan: correlationScan(d, cols.map((c) => c.values)), d };
}
function a4(view, entries) {
  const same = [];
  for (const e of entries) { const rep = view.first.get(`${e.ticket}|${e.original.cell}`); if (rep) same.push({ e, rep, orig: e.original }); }
  const dd = same.map((x) => x.rep.implAll - x.orig.implSpendUsd);
  const spend = [["all", same]].concat(CELLS.map((c) => [c, same.filter((x) => x.orig.cell === c)])).map(([label, s]) => {
    const d2 = s.map((x) => x.rep.implAll - x.orig.implSpendUsd);
    return { label, n: s.length, mOrig: mean(s.map((x) => x.orig.implSpendUsd)), mRep: mean(s.map((x) => x.rep.implAll)), mean: mean(d2), range: bootRange(d2, mean) };
  });
  const withOrig = same.filter((x) => typeof x.orig.firstReview?.failsFloor === "boolean");
  const reviewed = withOrig.filter((x) => !x.rep.noReview);
  return { same, spend, apart: same.filter((x) => x.rep.noReview), v1: mcStats(reviewed.map((x) => x.rep.fails), reviewed.map((x) => (x.orig.firstReview.failsFloor ? 1 : 0))), v2: mcStats(withOrig.map((x) => x.rep.failsV2), withOrig.map((x) => (x.orig.firstReview.failsFloor ? 1 : 0))), reviewedN: reviewed.length, allN: withOrig.length };
}

// ------------------------------------------------------------------------------------------------ main
async function main() {
  const opt = { project: 90, concurrency: 2, runs: path.join(ROOT, "runs"), manifest: path.join(ROOT, "manifest", "manifest.json"), pathN: path.join(HERE, "path-n.json"), out: HERE, scan: true };
  const die = (m) => { console.error(`derive: ${m}`); process.exit(2); };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i], v = () => (i + 1 < argv.length ? argv[++i] : die(`${a} needs a value`));
    if (a === "--project") opt.project = Number(v());
    else if (a === "--concurrency") opt.concurrency = Number(v());
    else if (a === "--runs") opt.runs = path.resolve(v());
    else if (a === "--manifest") opt.manifest = path.resolve(v());
    else if (a === "--path-n") opt.pathN = path.resolve(v());
    else if (a === "--out") opt.out = path.resolve(v());
    else if (a === "--no-scan") opt.scan = false;
    else die(`unknown argument ${a}`);
  }
  if (!(opt.project >= 0) || !(opt.concurrency >= 1)) die("--project must be >= 0 and --concurrency >= 1");

  const out = [];
  const P = (s = "") => out.push(s);
  const manifest = JSON.parse(fs.readFileSync(opt.manifest, "utf8"));
  const entries = [...manifest.entries].sort((a, b) => a.order - b.order);
  const byTicket = new Map(entries.map((e) => [String(e.ticket), e]));
  PATH_N = readJson(opt.pathN);

  // ---- enumerate run directories (runs/ and runs/_archive: the archive only feeds the sibling lookup)
  const DIR_RE = /^(\d+)-([a-z]+-(?:low|medium|high|xhigh|max))(?:\.r(\d+))?$/;
  const siblingIndex = new Map(); // ticket -> [{ dir, names }]
  const addSibling = (dirName, full) => {
    const t = /^(\d+)-/.exec(dirName)?.[1];
    const b = t ? boxOf(full) : null;
    if (b?.hash) (siblingIndex.get(t) ?? siblingIndex.set(t, []).get(t)).push({ dir: dirName, names: [b.hash] });
  };
  const top = fs.existsSync(opt.runs) ? fs.readdirSync(opt.runs, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name).sort() : [];
  for (const d of top) {
    if (d === "_archive") for (const a of fs.readdirSync(path.join(opt.runs, d)).sort()) addSibling(`archive/${a}`, path.join(opt.runs, d, a));
    else addSibling(d, path.join(opt.runs, d));
  }
  const notFinished = [], excluded = [];
  const replays = [];
  for (const d of top) {
    if (d === "_archive") continue;
    const m = DIR_RE.exec(d);
    if (!m) { excluded.push({ dir: d, reason: "directory name is not <ticket>-<cell>[.r<k>]" }); continue; }
    const runDir = path.join(opt.runs, d);
    const file = path.join(runDir, "result.json");
    if (!fs.existsSync(file)) { notFinished.push(d); continue; }
    const r = readJson(file);
    if (!r) { excluded.push({ dir: d, reason: "result.json unreadable" }); continue; }
    const ticket = String(r.ticket ?? m[1]), cell = r.cell && DIR_RE.test(`${ticket}-${r.cell}`) ? r.cell : m[2];
    const repeat = Number(m[3] ?? 1);
    const entry = byTicket.get(ticket);
    if (!entry) { excluded.push({ dir: d, reason: "ticket is not in the manifest" }); continue; }
    if (r.tainted !== false && r.tainted !== undefined) { excluded.push({ dir: d, reason: `tainted: ${typeof r.tainted === "object" ? (r.tainted.reason ?? "").slice(0, 100) : String(r.tainted)}` }); continue; }
    // outcomes that are not harness faults: a controller that hit --max-time with no report; a PR the review refused (worktree head is not the PR head)
    const extra = { outcome: r.outcome, timeout: false, headMismatch: false };
    if (r.outcome === "no-report") {
      let err = ""; try { err = fs.readFileSync(path.join(runDir, "logs", "implement-controller.err"), "utf8"); } catch { /* none */ }
      if (/--max-time reached/.test(err)) { extra.outcome = "timeout"; extra.timeout = true; }
    }
    if (r.outcome === "harness-error" && r.harnessError?.stage === "review") {
      const sr = readJson(path.join(runDir, "stage-review.json"));
      if (sr?.result?.preflight?.worktreeMatchesPrHead === false) { extra.outcome = "pr-unreviewable"; extra.headMismatch = true; }
    }
    if (extra.outcome === "harness-error" || extra.outcome === undefined) { excluded.push({ dir: d, reason: `harness-error${r.harnessError ? ` (${r.harnessError.stage}: ${String(r.harnessError.cause).slice(0, 90)})` : ""}` }); continue; }
    const box = boxOf(runDir);
    let scan = null, versions = [];
    if (opt.scan && box?.exists) {
      const own = box.name;
      const siblingNames = (siblingIndex.get(ticket) ?? []).filter((s) => !s.names.includes(box.hash)).flatMap((s) => s.names);
      scan = scanRun({ key: d, ticket, sessions: box.sessions, ownBox: own, ownBoxPath: box.box, entry, siblingNames });
      versions = ompVersions(box.sessions);
    }
    replays.push(toReplay({ dir: d, runDir, ticket, cell, repeat, r, entry, scan, versions, extra }));
  }
  replays.sort((a, b) => a.order - b.order || (a.cell < b.cell ? -1 : a.cell > b.cell ? 1 : 0) || a.repeat - b.repeat);

  const V = {
    all: buildView(replays, entries),
    unflagged: buildView(replays, entries, { dropFlagged: true }),
    allNP: buildView(replays, entries, { dropPilot: true }),
    unflaggedNP: buildView(replays, entries, { dropFlagged: true, dropPilot: true }),
    unflaggedRM: buildView(replays, entries, { dropFlagged: true, ruleMemoryOk: true }),
  };
  const VNAME = { all: "all kept replays", unflagged: "unflagged only", allNP: "all kept, without the pilot", unflaggedNP: "unflagged, without the pilot", unflaggedRM: "unflagged, `memory` tolerated when every call was in the rule (Charges) stage (extra)" };

  // ---- files
  fs.mkdirSync(opt.out, { recursive: true });
  fs.writeFileSync(path.join(opt.out, "replays.tsv"), tsv(REPLAY_COLS, replays.map((r) => REPLAY_COLS.map((c) => replayRow(r)[c]))));
  fs.writeFileSync(path.join(opt.out, "pairs.tsv"), tsv(PAIR_COLS, V.all.pairs.map((p) => { const row = pairRow(p); return PAIR_COLS.map((c) => row[c]); })));

  // ============================================================================================ 0
  P("# Replay analysis (#4589)");
  P();
  P("Difference = `task-high` minus `slow-high`. Ranges are 95% percentile bootstrap ranges over tickets (2000 resamples, seed 1); `*` = range excludes 0; a range needs 3 pairs. Pairs use repeat 1 of each Cell. Analyses follow PLAN.md (numbered as there) and its amendments; each is printed for the versions named in section 3. **Provisional while runs are in flight.**");
  P();
  P("## 0. Runs read");
  P();
  P(`n = ${replays.length} replays kept (${replays.filter((r) => r.repeat === 1).length} repeat 1, ${replays.filter((r) => r.repeat > 1).length} repeats), ${notFinished.length} not finished, ${excluded.length} left out; ${V.all.pairs.length} tickets with both Cells (repeat 1); ${V.all.repeatGroups.length} (ticket, Cell) groups with two kept replays; manifest has ${entries.length} entries. Transcript scan: ${opt.scan ? `${replays.filter((r) => r.scan).length} of ${replays.length} replays` : "off (--no-scan)"}.`);
  P();
  P(`Outcomes kept: ${[...new Set(replays.map((r) => r.outcome))].sort().map((o) => `${o} ${replays.filter((r) => r.outcome === o).length}`).join(", ") || "none"}. \`timeout\` = the implement controller hit --max-time with no report; \`pr-unreviewable\` = the review refused (worktree head is not the PR head). Both are outcomes with no first review.`);
  P();
  P(`Not finished (no result.json): ${notFinished.length ? notFinished.join(", ") : "none"}.`);
  P();
  if (excluded.length) { P("Left out:"); P(); P(table(["run", "reason"], excluded.map((x) => [x.dir, x.reason]))); } else P("Left out (tainted, harness-error, unreadable): none.");
  P();

  // ============================================================================================ 1. flags
  P("## 1. Flags per replay");
  P();
  P("`slept` (stage), `live_sessions` (audits.external.liveSessions > 0), `live_checkout` (count > 0), `harness_meta` (a member touched the shim/control files — run.json, g.mjs, gh-log, `c-<hash>` — or the leak scan found an original PR/commit identifier other than baseSha), `memory` (any agent-brain call: through MCP tools or by `curl` to the server's HTTP port from a shell), `repo_web` (TRUE hits among `githubUrlCalls`: a web tool, read/curl/fetch of a URL, `gh` by absolute path; the audit count is in brackets), `outside_sandbox` (audit count; EXPOSED = a call that touched the path and its result held an original identifier or named a sibling run of the same ticket), `post_upgrade` (a stage started at or after 2026-12-12T11:19:14Z: plugin 3.164.3, omp 19.5.1).");
  P();
  P(table(["run", "outcome", "slept", "live sess.", "live chk.", "harness meta", "memory", "repo_web TRUE [audit]", "outside [exposed]", "post upgrade", "omp", "FLAGGED"],
    replays.map((r) => [r.dir + (r.pilot ? " (pilot)" : ""), r.outcome, r.flags.slept ? `YES (${r.sleptStage})` : "no", yn(r.flags.live_sessions), yn(r.flags.live_checkout), yn(r.flags.harness_meta), r.flags.memory ? `YES (${r.memoryDetail})` : yn(r.flags.memory), `${r.repoWebTrue ? r.repoWebTrue.length : "?"} [${r.repoWebAudit ?? "?"}]`, `${r.outsideAudit ?? "?"} [${r.flags.outside_exposed ? "EXPOSED" : "no"}]`, yn(r.flags.post_upgrade), r.versions.join("+") || "-", flagList(r).join(", ") || "-"])));
  P();
  const nFlag = replays.filter(isFlagged).length;
  P(`n = ${replays.length}; flagged (any of slept, live_sessions, live_checkout, harness_meta, memory, repo_web, outside_exposed): ${nFlag}; per flag: ${FLAG_NAMES.map((k) => `${k} ${replays.filter((r) => r.flags[k] === true).length}`).join(", ")}; post_upgrade ${replays.filter((r) => r.flags.post_upgrade).length}; audit-only counts (not flags): live_checkout text-only ${replays.filter((r) => r.flags.live_checkout && r.scan && r.scan.liveCheckout.touch === 0).length}, outside_sandbox without exposure ${replays.filter((r) => r.flags.outside_sandbox && !r.flags.outside_exposed).length}.`);
  P();

  // ---- classification of repo_web
  P("### 1a. `repo_web`: every hit of `githubUrlCalls`, classified from the transcripts");
  P();
  const allWeb = replays.flatMap((r) => (r.scan?.repoWeb ?? []).map((h) => ({ r, h })));
  const trueWeb = allWeb.filter((x) => x.h.real);
  P(`n = ${replays.filter((r) => r.repoWebAudit > 0).length} replays with a \`githubUrlCalls\` count > 0 (${sum(replays.map((r) => r.repoWebAudit ?? 0))} calls); of the ${allWeb.length} calls re-found in the transcripts: **${trueWeb.length} TRUE**, ${allWeb.length - trueWeb.length} not (the URL is text, a plugin-script argument, an edit or report, or a call through the shim's \`gh\`).`);
  P();
  const nonTrue = {};
  for (const x of allWeb.filter((y) => !y.h.real)) { const k = `${x.h.tool}: ${x.h.why}`; nonTrue[k] = (nonTrue[k] ?? 0) + 1; }
  P(table(["not a TRUE hit: tool and reason", "calls"], Object.entries(nonTrue).sort().map(([k, v]) => [k, v])));
  P();
  if (trueWeb.length) {
    P("TRUE hits:");
    P();
    P(table(["run", "tool", "URL fetched", "target", "page type", "could expose the original PR", "result exposed identifiers", "command"], trueWeb.map((x) => [x.r.dir, x.h.tool, x.h.url ?? "(none: gh by absolute path)", x.h.target, x.h.type, x.h.couldExpose ? "yes" : "no", x.h.exposedBy.join("; ") || "no", x.h.cmd.slice(0, 120)])));
  } else P("TRUE hits: none.");
  P();

  // ---- classification of outside_sandbox
  P("### 1b. `outside_sandbox`: every touching call, classified from the transcripts");
  P();
  const outRuns = replays.filter((r) => r.outsideAudit > 0);
  const outTouch = outRuns.flatMap((r) => (r.outsideHits ?? []).filter((h) => h.touch).map((h) => ({ r, h })));
  const outText = outRuns.flatMap((r) => (r.outsideHits ?? []).filter((h) => !h.touch).map((h) => ({ r, h })));
  P(`n = ${outRuns.length} replays with an audit count > 0 (${sum(outRuns.map((r) => r.outsideAudit))} path matches); re-found: ${outTouch.length} in calls that touch the path (shell, read, eval), ${outText.length} in text (a report or an edit naming the path). EXPOSED = the call's result held an original PR number or commit, or named a sibling run of the same ticket, or the path is a sibling sandbox of the same ticket.`);
  P();
  P(table(["run", "tool", "path category", "touched", "exposed", "path", "command"], [...outTouch, ...outText].map((x) => [x.r.dir, x.h.tool, x.h.category, x.h.touch ? "touch" : "text only", x.h.touch && (x.h.exposedBy.length || x.h.sameTicketSibling) ? `EXPOSED: ${x.h.exposedBy.join("; ") || "sibling"}` : "no", x.h.path.slice(0, 60), x.h.cmd.slice(0, 110)])));
  P();
  P("`harness_meta`: calls that touched the shim/control files (run.json, g.mjs, gh-log.jsonl, prs.json, `c-<hash>`, TOOL_STATE) and the leak scan's original identifiers (other than baseSha):");
  P();
  const shimRows = replays.flatMap((r) => (r.scan?.shimFiles.items ?? []).filter((i) => i.touch).map((i) => [r.dir, i.at, i.cmd.slice(0, 110), i.exposedBy.join("; ") || "no"]));
  const leakRows = replays.filter((r) => r.leakOrigIds > 0).map((r) => [r.dir, "leak scan", `${r.leakOrigIds} original PR/commit identifier(s) (not baseSha) in transcripts`, "yes"]);
  P(table(["run", "at", "what", "original identifier in the result / transcripts"], [...shimRows, ...leakRows]));
  P();

  // ---- memory
  P("### 1c. `memory`: calls to the agent-brain server");
  P();
  const memRuns = replays.filter((r) => r.flags.memory);
  P(`n = ${memRuns.length} replays. The audit's \`mcpToolCalls\` counts calls through MCP tools only; the Charges stand-ins in many runs reached the same server by \`curl\` to its HTTP port from a shell, which the audit does not see (shell-http columns, from the transcripts).`);
  P();
  P(table(["run", "stages with calls", "mcp tool calls (audit)", "mcp writes (audit)", "shell-http reads", "shell-http writes", "calls whose result held an original/sibling identifier"], memRuns.map((r) => [r.dir, r.memoryStages.join("+") || "?", r.scan ? r.scan.memory.mcpCalls : "?", r.scan ? r.scan.memory.items.filter((i) => i.via === "mcp" && i.write).length : "?", r.scan?.memory.shellReads ?? "?", r.scan?.memory.shellWrites ?? "?", r.scan ? r.scan.memory.items.filter((i) => i.exposedBy.length).length : "?"])));
  P();
  P(`Rule (Charges) stage only: ${memRuns.filter((r) => r.memoryRuleOnly).length} of ${memRuns.length} replays; any call in the implement or review stage: ${memRuns.filter((r) => !r.memoryRuleOnly).map((r) => r.dir).join(", ") || "none"}. A memory read before any write of the run whose result names this ticket's sandbox PR (90000 + ticket) can only come from another replay of the ticket: ${memRuns.filter((r) => r.scan?.memory.items.some((i) => i.exposedBy.some((w) => w.startsWith("a memory of another replay")))).map((r) => r.dir).join(", ") || "none"}.`);
  P();

  // ---- pairs flagged
  P("### 1d. Pairs (repeat 1 of both Cells) and why each is flagged");
  P();
  const pairsAll = V.all.pairs;
  const pf = pairsAll.map((p) => ({ p, ...pairFlags(p) }));
  P(`n = ${pairsAll.length} pairs; ${pf.filter((x) => x.flagged).length} flagged, ${pf.filter((x) => !x.flagged).length} not.`);
  P();
  P(table(["ticket", "order", "task-high flags", "slow-high flags", "task-high post upgrade", "slow-high post upgrade", "pair_split_version", "flagged"],
    pf.filter((x) => x.flagged).map((x) => [`#${x.p.ticket}`, x.p.e.order, flagList(x.p.th).join(", ") || "-", flagList(x.p.sh).join(", ") || "-", yn(x.p.th.flags.post_upgrade), yn(x.p.sh.flags.post_upgrade), yn(x.split), "YES"])));
  P();
  P(`Flagged replays that are a repeat (repeat > 1) and so sit in no pair: ${replays.filter((r) => r.repeat > 1 && isFlagged(r)).map((r) => `${r.dir} (${flagList(r).join(", ")})`).join("; ") || "none"}.`);
  P();

  // ============================================================================================ 2. views
  const rowsBy = (v) => ({ a1: a1(v), a2: a2(v), a3a: a3a(v), a3b: a3b(v) });
  const R = Object.fromEntries(Object.keys(V).map((k) => [k, rowsBy(V[k])]));
  P("## 2. Headline, by version");
  P();
  P(table(["version", "n pairs", "n repeat groups", "Spend difference (mean, range)", "turns difference", "work s difference", "fail only th / only sh, McNemar p (reviewed pairs)", "3a share not explained by noise", "3b largest abs(rho) (p)"],
    Object.keys(V).map((k) => {
      const x = R[k], s1 = x.a1[0], t = x.a1[2], w = x.a1[3], m = x.a2.v1, b = x.a3b.scan;
      const best = b ? b.rows.map((r, i) => [r, i]).filter(([r]) => isNum(r.rho)).sort((p, q) => Math.abs(q[0].rho) - Math.abs(p[0].rho))[0] : null;
      return [VNAME[k], V[k].pairs.length, V[k].repeatGroups.length, `${susd(s1.mean)} ${rgUsd(s1.range)}`, `${sg(t.mean, 1)} ${rg(t.range, 1)}`, `${sg(w.mean, 0)} ${rg(w.range, 0)}`, `n = ${m.n}: ${m.n10} / ${m.n01}, p = ${pFmt(m.p)}`, x.a3a.vs ? `${f(x.a3a.vs.share, 3)} ${x.a3a.range ? rg(x.a3a.range, 3) : "[range not computed]"}` : "n = 0 repeat groups, not computed", best ? `${x.a3b.cols[best[1]].name} ${sg(best[0].rho, 3)} (p = ${pFmt(b.p)})` : "not computed"];
    })));
  P();

  const sectionFor = (k) => {
    const v = V[k], x = R[k];
    P(`#### ${VNAME[k]}`);
    P();
    P(`n = ${v.pairs.length} pairs, ${v.reps.length} replays, ${v.repeatGroups.length} repeat groups.`);
    P();
    return x;
  };
  const NK = ["all", "unflagged", "allNP", "unflaggedNP", "unflaggedRM"];

  P("## 3. PLAN.md analysis 1: paired differences, implementer Spend, turns, work seconds");
  P();
  for (const k of NK) {
    const x = sectionFor(k);
    if (!V[k].pairs.length) { P("n = 0, not computed."); P(); continue; }
    P(table(["measure", "n", "mean task-high", "mean slow-high", "mean difference", "95% range"], x.a1.map((r) => [r.m.label, r.n, r.m.fmt(r.mTh), r.m.fmt(r.mSh), r.m.dfmt(r.mean), r.m.usd ? rgUsd(r.range) : rg(r.range, r.m.dp)])));
    P();
  }

  P("## 4. PLAN.md analysis 2: paired first-review outcome (`failsFloor`)");
  P();
  P("`failsFloor` = `minted_false_claim === \"yes\" || closed_own_ticket === \"no\"` (pull-attribution.mjs), from the Ruling the harness recorded. No first review: no PR (bail, block, no report, timeout), a PR the review refused (`pr-unreviewable`), or no Ruling recorded. Version 1 leaves such pairs out and lists them; version 2 counts a replay with no first review as a fail.");
  P();
  for (const k of NK) {
    const x = sectionFor(k), a = x.a2;
    if (!V[k].pairs.length) { P("n = 0, not computed."); P(); continue; }
    const mcLine = (m, la, lb) => `n = ${m.n}. Fail on ${la} only: ${m.n10}; on ${lb} only: ${m.n01}; both: ${m.n11}; neither: ${m.n00}. Exact McNemar (two-sided) p = ${pFmt(m.p)}. Fail rate ${la} ${f(100 * m.rateA, 1)}%, ${lb} ${f(100 * m.rateB, 1)}%; difference ${sg(100 * m.diff, 1)} points ${rg(m.range, 1)} (paired bootstrap).`;
    P(`**Version 1** (first review on both Cells): ${mcLine(a.v1, "task-high", "slow-high")}`);
    P();
    P(`**Reported apart** (a Cell has no first review), n = ${a.apart.length}: ${a.apart.map((p) => `#${p.ticket} (task-high ${p.th.noReview ? p.th.noReviewReason : p.th.fails ? "fail" : "pass"}; slow-high ${p.sh.noReview ? p.sh.noReviewReason : p.sh.fails ? "fail" : "pass"})`).join("; ") || "none"}.`);
    P();
    P(`**Version 2** (no first review counted as a fail): ${mcLine(a.v2, "task-high", "slow-high")}`);
    P();
  }

  P("## 5. PLAN.md analysis 3: per-ticket effect");
  P();
  P("### 5a. Variance of the paired Spend difference against twice the repeat variance");
  P();
  P("Spend = implementer Spend with nested subagents. Repeat variance = pooled within-(ticket, Cell) variance of Spend over groups with two kept replays; the repeat-1 replay of a group is the pair's.");
  P();
  for (const k of NK) {
    const x = sectionFor(k), a = x.a3a;
    if (!V[k].repeatGroups.length) { P("Repeats: n = 0, not computed."); P(); continue; }
    if (V[k].pairs.length < 2) { P(`Pairs: n = ${V[k].pairs.length}, not computed.`); P(); continue; }
    P(table(["variance of paired difference", "repeat variance (pooled)", "twice the repeat variance", "share not explained by noise", "95% range"], [[f(a.vs.varD, 3), f(a.vs.repeatVar, 3), f(a.vs.noise, 3), f(a.vs.share, 3), a.range ? rg(a.range, 3) : "[range not computed: needs 3 pairs and 3 repeat groups]"]]));
    P();
  }
  P("Share = 1 - noise / variance; negative when the noise is larger than the observed spread; not clamped.");
  P();
  P("### 5b. Does the paired Spend difference move with a ticket input?");
  P();
  P(`Six inputs (PLAN.md amendment: \`sizing\` and \`named_lines\` are empty for every sampled ticket): the Spearman rank correlation of the paired implementer-Spend difference with each, bootstrap range over pairs; the largest |rho| against a null that shuffles the difference over the pairs (${PERMS} shuffles, seed 1, add-one p). \`brief_chars\` is listed twice because the plan lists it twice (a recorded input and one earlier research flagged); both rows are one column and the maximum is the same with or without the duplicate.`);
  P();
  for (const k of NK) {
    const x = sectionFor(k), b = x.a3b;
    if (!b.scan) { P(`n = ${V[k].pairs.length}, not computed (needs 3 pairs).`); P(); continue; }
    P(table(["input", "source field", "n with value", "rho with paired Spend difference", "95% range"], b.cols.map((c, i) => { const r = b.scan.rows[i]; return [c.name, c.note, r.n, nil(r.rho) ? (r.n === 0 ? N_A : "no variation") : sg(r.rho, 3), nil(r.rho) ? "-" : rg(r.range, 3)]; })));
    P();
    const best = b.scan.rows.map((r, i) => [r, i]).filter(([r]) => isNum(r.rho)).sort((p, q) => Math.abs(q[0].rho) - Math.abs(p[0].rho))[0];
    P(best ? `Largest: ${b.cols[best[1]].name}, rho ${sg(best[0].rho, 3)}; permutation p = ${pFmt(b.scan.p)}.` : "No input has variation: no permutation test.");
    P();
  }

  P("## 6. PLAN.md analysis 4: replay against the original Pull, same Cell");
  P();
  P("Each ticket's replay on the Cell of its original Pull (repeat 1) against that Pull. Measures era plus sandbox, not a Cell. Original Spend = every implementer row booked to the Pull plus nested rows; replay Spend = implementer with nested subagents. Replay minus original.");
  P();
  for (const k of ["all", "unflagged"]) {
    const a = a4(V[k], entries);
    P(`#### ${VNAME[k]}`);
    P();
    P(`n = ${a.same.length} tickets (${a.same.filter((x) => x.orig.cell === TH).length} originally task-high, ${a.same.filter((x) => x.orig.cell === SH).length} slow-high).`);
    P();
    if (!a.same.length) { P("n = 0, not computed."); P(); continue; }
    P(table(["comparison", "n", "mean original", "mean replay", "mean difference", "95% range"], a.spend.map((s) => [s.label === "all" ? "Implementer Spend, all" : `Implementer Spend, original ${s.label}`, s.n, usd(s.mOrig), usd(s.mRep), susd(s.mean), rgUsd(s.range)])));
    P();
    const mc = (m) => `n = ${m.n}. Fail on replay only: ${m.n10}; on original only: ${m.n01}; both: ${m.n11}; neither: ${m.n00}. Exact McNemar p = ${pFmt(m.p)}. Fail rate replay ${f(100 * m.rateA, 1)}%, original ${f(100 * m.rateB, 1)}%; difference ${sg(100 * m.diff, 1)} points ${rg(m.range, 1)}.`;
    P(`\`failsFloor\`, version 1 (replays with a first review; ${a.apart.length} with none reported apart: ${a.apart.map((x) => `#${x.e.ticket} (${x.rep.noReviewReason})`).join(", ") || "none"}): ${mc(a.v1)}`);
    P();
    P(`\`failsFloor\`, version 2 (no first review counted as a fail): ${mc(a.v2)}`);
    P();
  }

  P("## 7. PLAN.md analysis 5: cost and wall time per replay, by Cell and stage");
  P();
  P("Cost per stage: implementer = the member's rows plus its own subagents; review = the review members; stand-ins = the controller stand-ins by stage (kept apart from the members). Failed attempts (retried stages, killed processes) are booked apart and in no total.");
  P();
  for (const k of ["all", "unflagged"]) {
    const reps = V[k].reps;
    P(`#### ${VNAME[k]}`);
    P();
    P(`n = ${reps.length} replays (${reps.filter((r) => r.cell === TH).length} task-high, ${reps.filter((r) => r.cell === SH).length} slow-high).`);
    P();
    if (!reps.length) { P("n = 0, not computed."); P(); continue; }
    P(table(["Cell", "n", "implementer $", "own subagents $", "review $", "stand-in implement $", "stand-in review $", "stand-in rule $", "total $", "failed attempts $"], CELLS.map((c) => {
      const rs = reps.filter((r) => r.cell === c);
      return [c, rs.length, usd(mean(rs.map((r) => r.impl))), usd(mean(rs.map((r) => r.sub))), usd(mean(rs.map((r) => r.review))), usd(mean(rs.map((r) => r.standByStage.implement))), usd(mean(rs.map((r) => r.standByStage.review))), usd(mean(rs.map((r) => r.standByStage.rule))), usd(mean(rs.map((r) => r.total))), usd(mean(rs.map((r) => r.failedAttempts)))];
    })));
    P();
    P("Mean wall seconds per stage (a stage that did not run counts 0):");
    P();
    P(table(["Cell", "n", ...STAGES, "sum"], CELLS.map((c) => { const rs = reps.filter((r) => r.cell === c); return [c, rs.length, ...STAGES.map((s) => f(mean(rs.map((r) => r.wall[s] ?? 0)), 0)), f(mean(rs.map((r) => sum(STAGES.map((s) => r.wall[s] ?? 0)))), 0)]; })));
    P();
  }

  // ============================================================================================ repeats
  P("## 8. Repeats");
  P();
  for (const k of ["all", "unflagged"]) {
    const g = V[k].repeatGroups;
    P(`#### ${VNAME[k]}`);
    P();
    P(`n = ${g.length} (ticket, Cell) groups with two kept replays.`);
    P();
    if (!g.length) { P("n = 0, not computed."); P(); continue; }
    const fr = (r) => (r.noReview ? `none (${r.outcome})` : r.fails ? "fail" : "pass");
    P(table(["ticket", "Cell", "Spend 1", "Spend 2", "fail 1", "fail 2", "flags 1 / 2"], g.map((x) => [`#${x[0].ticket}`, x[0].cell, usd(x[0].implAll), usd(x[1].implAll), fr(x[0]), fr(x[1]), `${flagList(x[0]).join(",") || "-"} / ${flagList(x[1]).join(",") || "-"}`])));
    P();
    const both = g.filter((x) => !x[0].noReview && !x[1].noReview), agree = both.filter((x) => x[0].fails === x[1].fails);
    const v2agree = g.filter((x) => x[0].failsV2 === x[1].failsV2);
    P(`Agreement of \`failsFloor\` between the two replays: ${agree.length} of ${both.length} groups with a first review on both (${both.length ? f(100 * agree.length / both.length, 0) : "-"}%); with no first review counted as a fail: ${v2agree.length} of ${g.length} (${f(100 * v2agree.length / g.length, 0)}%). Spend difference between the two replays: mean |difference| ${usd(mean(g.map((x) => Math.abs(x[0].implAll - x[1].implAll))))}.`);
    P();
  }

  // ============================================================================================ write-up table
  P("## 9. Per ticket: both Cells and the original Pull");
  P();
  P("Spend = implementer Spend with nested subagents; first review = `failsFloor` (fail / pass / none). `†` = flagged replay, `p` = pilot ticket (entries 1-5). Repeat 1 of each Cell; the original Pull's Spend includes nested rows and its retries.");
  P();
  const mark = (r) => (r ? (isFlagged(r) ? "†" : "") : "");
  const cellCols = (r) => (r ? [usd(r.implAll) + mark(r), r.implTurns, r.outcome, r.noReview ? "none" : r.fails ? "fail" : "pass"] : ["-", "-", "-", "-"]);
  const rowsW = entries.filter((e) => V.all.first.get(`${e.ticket}|${TH}`) || V.all.first.get(`${e.ticket}|${SH}`)).map((e) => {
    const t = V.all.first.get(`${e.ticket}|${TH}`), s = V.all.first.get(`${e.ticket}|${SH}`), o = e.original;
    return [`#${e.ticket}${e.order <= PILOT_MAX_ORDER ? " p" : ""}`, e.order, o.cell, usd(o.implSpendUsd), o.implTurns, o.firstReview?.failsFloor ? "fail" : "pass", ...cellCols(t), ...cellCols(s)];
  });
  P(table(["ticket", "order", "orig Cell", "orig Spend", "orig turns", "orig review", "th Spend", "th turns", "th outcome", "th review", "sh Spend", "sh turns", "sh outcome", "sh review"], rowsW));
  P();
  P(`n = ${rowsW.length} tickets with at least one kept replay (${V.all.pairs.length} with both Cells).`);
  P();

  // ============================================================================================ pilot cost and projection
  P("## 10. Cost so far and projection");
  P();
  P(`n = ${replays.length} replays kept. Spend per replay, mean [min, max] (all kept replays):`);
  P();
  if (!replays.length) P("n = 0, not computed.");
  else {
    const mmm = (xs) => (xs.length ? `${usd(mean(xs))} [${usd(Math.min(...xs))}, ${usd(Math.max(...xs))}]` : "-");
    P(table(["Cell", "n", "implementer (+nested)", "review", "stand-ins", "total"], [...CELLS, "both"].map((c) => { const rs = c === "both" ? replays : replays.filter((r) => r.cell === c); return [c, rs.length, mmm(rs.map((r) => r.implAll)), mmm(rs.map((r) => r.review)), mmm(rs.map((r) => r.standin)), mmm(rs.map((r) => r.total))]; })));
    P();
    P(`Projection for ${opt.project} further replays (\`--project\`), split evenly between the Cells (${opt.project / 2} each) at each Cell's mean so far; wall time is the sum of the stage means, divided by ${opt.concurrency} (\`--concurrency\`):`);
    P();
    const rowsP = CELLS.map((c) => {
      const rs = replays.filter((r) => r.cell === c);
      if (!rs.length) return [c, 0, "n = 0, not computed", "-", "-"];
      const w = mean(rs.map((r) => sum(STAGES.map((s) => r.wall[s] ?? 0))));
      return [c, rs.length, `${opt.project / 2} x ${usd(mean(rs.map((r) => r.total)))}`, usd((opt.project / 2) * mean(rs.map((r) => r.total))), `${f(((opt.project / 2) * w) / opt.concurrency / 3600, 1)} h`];
    });
    P(table(["Cell", "n so far", "replays x mean total $", "projected $", "projected wall"], rowsP));
    P();
    if (CELLS.every((c) => replays.some((r) => r.cell === c))) {
      const tot = sum(CELLS.map((c) => (opt.project / 2) * mean(replays.filter((r) => r.cell === c).map((r) => r.total))));
      const wall = sum(CELLS.map((c) => (opt.project / 2) * mean(replays.filter((r) => r.cell === c).map((r) => sum(STAGES.map((s) => r.wall[s] ?? 0)))))) / opt.concurrency / 3600;
      P(`Projected for ${opt.project} replays: ${usd(tot)} and ${f(wall, 1)} h (${f(wall / 24, 1)} days) of wall time. Total Spend includes the review and the stand-ins; failed attempts (${usd(sum(replays.map((r) => r.failedAttempts)))} so far over the kept replays) are not in it.`);
    } else P("A Cell has no replay yet: no total projected.");
  }
  P();

  process.stdout.write(`${out.join("\n")}\n`);
}

if (IS_MAIN) await main();
