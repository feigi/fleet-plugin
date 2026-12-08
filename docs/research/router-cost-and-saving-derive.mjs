#!/usr/bin/env node
// Derivation script for router-cost-and-saving.md (map #4570): what the Router has cost to build and keep on
// feigi/fleet-plugin, against what it has saved there.
//
// Run from the repository root (or anywhere; paths resolve from this file):
//   node docs/research/router-cost-and-saving-derive.mjs [--boot N] [--seed S]
//   node docs/research/router-cost-and-saving-derive.mjs --snapshot     # refetch the gh results into router-cost-and-saving-gh.json
//   --boot N   bootstrap resamples per range (default 2000, the Router's own)
//   --seed S   bootstrap seed (default 20261208); a fixed seed makes every figure reproduce
// Stdout is markdown. Sections 0-4 and 6 read only this checkout (the record in docs/metrics/, the Router's modules in
// plugin/scripts/, and git history pinned at MAIN_SHA); section 4's PR titles, closing issues and `Part of` lines and
// section 5 read the committed snapshot of `gh` results, which only `--snapshot` writes. Node >= 20.
//
// Every Spend, Cell booking and counted status comes from the Router's own modules, imported from this checkout:
// `attribute`, `generations`, `tally`, `compareCells`, `bootstrapDiffCI`, `bootUnit`, `parseFeatures` (pull-attribution.mjs),
// `parseTsv` (member-outcomes.mjs), `parseTierOutcomes` (tier-outcomes.mjs), `fitTree`, `startingTableOf`, `readGuard`,
// `MIN_N` (ticket-router.mjs) and `computeReport`, `guardFile` (pr-cost.mjs). What the script adds is arithmetic the
// Router does not do: counterfactual totals, group sums, weekly counts, and the PR and issue counts.

import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "../..");
const SCRIPTS = path.join(ROOT, "plugin/scripts");
const SNAPSHOT = path.join(HERE, "router-cost-and-saving-gh.json");
const mod = (f) => import(pathToFileURL(path.join(SCRIPTS, f)).href);
const PA = await mod("pull-attribution.mjs");
const { parseTsv, isImplementer } = await mod("member-outcomes.mjs");
const { parseTierOutcomes } = await mod("tier-outcomes.mjs");
const T = await mod("ticket-router.mjs");
const PC = await mod("pr-cost.mjs");
const { attribute, generations, tally, compareCells, bootstrapDiffCI, bootUnit, parseFeatures } = PA;
const { MIN_N } = T;

// ------------------------------------------------------------------ constants
const REPO = "feigi/fleet-plugin";
const AS_OF = "2026-12-08"; // the day the gh snapshot was taken and the figures were read
const MAIN_SHA = "b19469e8805c5c012dd0eda184dff2bfd61f6cad"; // origin/main the note was measured at
const WINDOW = "2026-10-03"; // pr-cost.mjs WINDOW_START: the Router's own window
const LAST_BURN = "2026-10-31"; // the last day of uniform draws among the starting Cells
const ADOPT = "2026-11-01"; // the table adopted task-high (b848c23a, 2026-11-01T12:00+01:00)
const PERIOD_START = "2026-09-27"; // section 4's merged-PR period
const BUG_SINCE = "2026-10-11"; // section 5's bug-issue period (the record's first day)
const MAPS = [2030, 3673, 3876, 4118, 4570];
const CELLS = ["slow-high", "task-high", "smol-high"];

// ------------------------------------------------------------------ flags
const flags = { boot: 2000, seed: 20261208, snapshot: false };
{
  const argv = process.argv.slice(2);
  const die = (m) => { process.stderr.write(`router-cost-and-saving-derive: ${m}\n`); process.exit(1); };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const v = () => (i + 1 < argv.length ? Number(argv[++i]) : die(`${a} needs a value`));
    if (a === "--boot") flags.boot = v();
    else if (a === "--seed") flags.seed = v();
    else if (a === "--snapshot") flags.snapshot = true;
    else die(`unknown flag ${a}`);
  }
}

// ------------------------------------------------------------------ helpers
const out = [];
const P = (s = "") => out.push(s);
const nf = (x) => (typeof x === "number" && Number.isFinite(x) ? x : NaN);
const f1 = (x) => (Number.isFinite(nf(x)) ? x.toFixed(1) : "-");
const f2 = (x) => (Number.isFinite(nf(x)) ? x.toFixed(2) : "-");
const sgn = (x, d = 0) => (Number.isFinite(nf(x)) ? (x >= 0 ? "+" : "-") + Math.abs(x).toFixed(d) : "-");
const usd = (x) => (Number.isFinite(nf(x)) ? `${x < 0 ? "-" : ""}$${Math.abs(x).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : "-");
const usd0 = (x) => (Number.isFinite(nf(x)) ? `${x < 0 ? "-" : ""}$${Math.abs(Math.round(x)).toLocaleString("en-US")}` : "-");
const pct = (a, b, d = 0) => (b ? `${((100 * a) / b).toFixed(d)}%` : "-");
const sum = (xs) => xs.reduce((a, b) => a + b, 0);
const mean = (xs) => (xs.length ? sum(xs) / xs.length : NaN);
const cnt = (xs, f) => { const m = {}; for (const x of xs) { const k = f(x); m[k] = (m[k] ?? 0) + 1; } return m; };
const row = (...cells) => `| ${cells.join(" | ")} |`;
const git = (...a) => {
  const r = spawnSync("git", ["-C", ROOT, ...a], { encoding: "utf8", maxBuffer: 1 << 30 });
  if (r.status !== 0) throw new Error(`git ${a.join(" ")}: ${r.stderr}`);
  return r.stdout;
};
const mondayOf = (d) => { const t = new Date(`${d}T00:00:00Z`); t.setUTCDate(t.getUTCDate() - ((t.getUTCDay() + 6) % 7)); return t.toISOString().slice(0, 10); };
const addDays = (d, n) => { const t = new Date(`${d}T00:00:00Z`); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); };

// ================================================================== --snapshot: the gh results the script reads
const PART_OF_LINE = /^[ \t>*-]*Part of\b([^\n]*)/gim;
const partOfMaps = (body) => {
  const found = new Set();
  for (const m of String(body ?? "").matchAll(PART_OF_LINE)) {
    for (const n of m[1].matchAll(/#(\d+)/g)) found.add(Number(n[1]));
    for (const n of m[1].matchAll(/issues\/(\d+)/g)) found.add(Number(n[1]));
  }
  return [...found].sort((a, b) => a - b);
};
// Section 5's terms: a Router module, the Fit, burn-in, the cost guard, a Stratum, a Ruling, an Exploration Pull.
// Capitalised glossary words are matched case-sensitively so that "fit" or "ruling" in ordinary prose does not count.
const TERMS = {
  module: /\b(?:ticket-router|pull-attribution|pr-cost|tier-outcomes|ticket-features|cell-readout|compute-cell-evidence|baseline-cell|tier-roles|router-table|router-fit)\b/,
  Fit: /\bFit\b/,
  "burn-in": /\bburn[- ]in\b/i,
  "cost guard": /\bcost[- ]guard\b/i,
  Stratum: /\b[Ss]trat(?:um|a)\b/,
  Ruling: /\bRulings?\b/,
  "Exploration Pull": /\bExploration (?:Pull|draw)s?\b/i,
};
const termsOf = (text) => Object.entries(TERMS).filter(([, re]) => re.test(text)).map(([k]) => k);

if (flags.snapshot) {
  const gh = (args) => {
    const r = spawnSync("gh", args, { encoding: "utf8", maxBuffer: 1 << 30 });
    if (r.status !== 0) throw new Error(`gh ${args.join(" ")}: ${r.stderr}`);
    return r.stdout;
  };
  const prLimit = 5000;
  const prs = JSON.parse(gh(["pr", "list", "--repo", REPO, "--state", "merged", "--search", `merged:>=${PERIOD_START}`, "--limit", String(prLimit),
    "--json", "number,title,mergedAt,author,additions,deletions,headRefName,closingIssuesReferences"]));
  if (prs.length >= prLimit) throw new Error("the merged-PR list reached its limit");
  // Issues by creation date, each slice under GitHub search's 1000-result cap, and nothing older than the first slice.
  const slices = ["2026-07-01..2026-08-15", "2026-08-16..2026-09-05", "2026-09-06..2026-09-20", "2026-09-21..2026-09-30",
    "2026-10-01..2026-10-20", "2026-10-21..2026-11-10", `2026-11-11..${AS_OF}`];
  const issues = new Map();
  for (const s of slices) {
    const rows = JSON.parse(gh(["issue", "list", "--repo", REPO, "--state", "all", "--limit", "3000", "--search", `created:${s}`,
      "--json", "number,title,body,labels,state,createdAt,closedAt"]));
    if (rows.length >= 1000) throw new Error(`issue slice ${s} reached the search cap`);
    for (const i of rows) issues.set(i.number, i);
  }
  const older = JSON.parse(gh(["issue", "list", "--repo", REPO, "--state", "all", "--limit", "3000", "--search", "created:<2026-07-01", "--json", "number"]));
  if (older.length !== 0) throw new Error(`${older.length} issues are older than the first slice`);
  const closing = new Set(prs.flatMap((p) => p.closingIssuesReferences.map((c) => c.number)));
  const missing = [...closing].filter((n) => !issues.has(n));
  if (missing.length) throw new Error(`closing issues not fetched: ${missing.slice(0, 10).join(", ")}`);
  const partOf = {};
  for (const n of [...closing].sort((a, b) => a - b)) { const maps = partOfMaps(issues.get(n).body); if (maps.length) partOf[n] = maps; }
  const bugs = [...issues.values()].filter((i) => i.labels.some((l) => l.name === "bug") && i.createdAt.slice(0, 10) >= BUG_SINCE)
    .sort((a, b) => a.number - b.number)
    .map((i) => ({ number: i.number, state: i.state, createdAt: i.createdAt, closedAt: i.closedAt, title: i.title, titleTerms: termsOf(i.title), bodyTerms: termsOf(i.body ?? "") }));
  const allBugs = [...issues.values()].filter((i) => i.labels.some((l) => l.name === "bug")).length;
  const maps = {};
  for (const m of MAPS) {
    const head = JSON.parse(gh(["api", `repos/${REPO}/issues/${m}`, "--jq", "{number,state,title}"]));
    const kids = gh(["api", `repos/${REPO}/issues/${m}/sub_issues`, "--paginate", "--jq", ".[] | {number,state,title}"]).split("\n").filter(Boolean).map((l) => JSON.parse(l));
    maps[m] = { state: head.state, title: head.title, children: kids.sort((a, b) => a.number - b.number) };
  }
  const snap = {
    fetchedAt: new Date().toISOString(), repo: REPO, mainSha: MAIN_SHA,
    note: "gh results for router-cost-and-saving-derive.mjs; regenerate with --snapshot. Issue bodies are not kept: partOf holds the issue numbers a closing issue's `Part of` lines name, bugs hold the Router terms matched in title and body.",
    counts: { issuesFetched: issues.size, bugIssuesAllTime: allBugs },
    prs: prs.map((p) => ({ number: p.number, title: p.title, mergedAt: p.mergedAt, author: p.author.login, additions: p.additions, deletions: p.deletions, head: p.headRefName, closes: p.closingIssuesReferences.map((c) => c.number) }))
      .sort((a, b) => a.number - b.number),
    partOf, bugs, maps,
  };
  fs.writeFileSync(SNAPSHOT, `${JSON.stringify(snap)}\n`);
  process.stdout.write(`wrote ${path.relative(ROOT, SNAPSHOT)}: ${snap.prs.length} PRs, ${Object.keys(partOf).length} closing issues with a Part of line, ${bugs.length} bug issues since ${BUG_SINCE}, ${MAPS.length} maps\n`);
  process.exit(0);
}

// ================================================================== the record
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");
const features = parseFeatures(read("docs/metrics/ticket-features.tsv"));
const members = parseTsv(read("docs/metrics/member-outcomes.tsv"));
const verdicts = parseTierOutcomes(read("docs/metrics/tier-outcomes.tsv"));
const all = attribute({ features, members, tiers: verdicts, windowStart: WINDOW });
const fitUnits = (units) => units.filter((u) => u.pull.exploration_draw !== "" || u.pull.sizing_src === "rule"); // ticket-router.mjs fitPulls' filter
const order = generations(all);
const tallies = new Map(tally(all, order).map((t) => [t.cell, t]));
const idx = new Map(all.map((u, i) => [u, i + 1])); // a Pull's place in dispatch (features-row) order, 1-based
const counted = all.filter((u) => u.status === "counted");
const popAll = counted.filter((u) => u.merged);
if (popAll.length !== counted.length) throw new Error("a counted Pull is not merged: the populations below assume every counted Pull is");
const popBurn = popAll.filter((u) => u.pull.run_date <= LAST_BURN);
const popPost = popAll.filter((u) => u.pull.run_date >= ADOPT);
const slowU = tallies.get("slow-high").pulls;
const taskU = tallies.get("task-high").pulls;
const spendOf = (us) => sum(us.map((u) => u.spend));
const slowMean = spendOf(slowU) / slowU.filter((u) => u.merged).length;
const taskMean = spendOf(taskU) / taskU.filter((u) => u.merged).length;
const firstDate = features[0].run_date;
const lastDate = features.at(-1).run_date;

P("# router-cost-and-saving derive output");
P();
P(`Repository HEAD ${git("rev-parse", "--short", "HEAD").trim()}; pinned main ${MAIN_SHA.slice(0, 8)}; as of ${AS_OF}; record window start ${WINDOW}; bootstrap ${flags.boot} resamples, seed ${flags.seed}.`);

// ================================================================== 0. record
P();
P("## 0. The record");
P();
P(`ticket-features.tsv: ${features.length} Pulls dated ${firstDate} to ${lastDate}. \`attribute\` books them as: ${Object.entries(cnt(all, (u) => u.status)).map(([k, v]) => `${k} ${v}`).join(", ")}.`);
P(`Counted merged Pulls: ${popAll.length} (${firstDate} to ${lastDate}); ${popBurn.length} dispatched to ${LAST_BURN} (the burn-in's uniform draws), ${popPost.length} from ${ADOPT} (the table adopted \`task-high\`). Every counted Pull is merged.`);
P();
P("Newest generation per Cell, counted merged Pulls (the Router's `tally`; the figures the guard and the Fit read):");
P();
P(row("Cell", "generation", "Pulls", "failed first reviews / claims", "Spend $", "$ per merged PR"));
P(row("---", "---", "---", "---", "---", "---"));
for (const t of [...tallies.values()].filter((t) => t.n > 0)) {
  P(row(`\`${t.cell}\``, t.generation, t.n, `${t.failed}/${t.claims}`, f2(t.spend), f2(t.spend / t.merged)));
}
P();
P(`Reference means used below: \`slow-high\` $${f2(slowMean)} per merged PR over ${slowU.length} Pulls; \`task-high\` $${f2(taskMean)} over ${taskU.length} (${taskU.filter((u) => u.pull.exploration_draw === "").length} of them routed with no draw).`);
const slowM = compareCells(taskU, slowU);
P(`Over the stretches both were drawn in (\`compareCells\`, ${slowM.stretches} stretches): \`task-high\` $${f2(slowM.cell.usd_per_merged)} (${slowM.cell.merged} merged) against \`slow-high\` $${f2(slowM.base.usd_per_merged)} (${slowM.base.merged} merged).`);
{
  const rUsd = sum(features.map((p) => (p.router_usd === "" ? 0 : Number(p.router_usd))));
  P(`The Router's own sizing Spend recorded on the Pulls (\`router_usd\`, no Pull's Spend): ${usd(rUsd)} over ${features.filter((p) => p.router_usd !== "").length} rows with a figure.`);
}

// ================================================================== 1. saved
P();
P("## 1. Saved");
P();
P(`Population: the ${popAll.length} counted merged Pulls above. "actual - CF" is the Spend the Router actually booked minus what the counterfactual would have booked, so a negative figure is money the Router did not spend. Each counterfactual prices a Pull at a Cell's observed Spend per merged PR (the reference means above). The range is the Router's \`bootstrapDiffCI\` of (these Pulls - the Cell's Pulls) in $ per merged PR, pooled over the stretches both were drawn in (${flags.boot} resamples, seed ${flags.seed}), times the number of Pulls; the "stretch-matched" figure is the same difference from \`compareCells\` times the number of Pulls, which weights the stretches as the Fit does.`);
P();

// -- the replay that dates the stable verdict (cheap-first-calibration.md § 1)
const ADOPT_RATIO = 0.75;
if (!new RegExp(`const ADOPT_RATIO = ${String(ADOPT_RATIO).replace(".", "\\.")};`).test(read("plugin/scripts/ticket-router.mjs"))) throw new Error("ADOPT_RATIO is no longer 0.75 in ticket-router.mjs");
const round4 = (x) => Math.round(x * 1e4) / 1e4;
const cellAt = (pre, ord, c) => fitUnits(pre).filter((u) => u.status === "counted" && u.cell === c && u.generation === ord.get(c)?.[0]);
function pairVerdict(cellUnits, baseUnits) {
  const m = compareCells(cellUnits, baseUnits);
  if (m.cell.merged < MIN_N || m.base.merged < MIN_N) return "too-few";
  if (m.underFloor) return "under-floor";
  const printed = (side) => (side.usd_per_merged === null ? Infinity : round4(side.usd_per_merged));
  if (printed(m.cell) > ADOPT_RATIO * printed(m.base)) return "too-dear";
  const r = bootstrapDiffCI(cellUnits.map((u) => bootUnit(u, "usd")), baseUnits.map((u) => bootUnit(u, "usd")), { seed: 1 });
  return r !== null && r[1] < 0 ? "qualifies" : "not-reliably-cheaper";
}
const series = [];
for (let k = 1; k <= all.length; k++) {
  const pre = all.slice(0, k), ord = generations(pre);
  series.push(pairVerdict(cellAt(pre, ord, "task-high"), cellAt(pre, ord, "slow-high")));
}
const firstQ = series.indexOf("qualifies") + 1;
let stableFrom = series.length;
while (stableFrom > 1 && series[stableFrom - 2] === "qualifies") stableFrom--;
const K_STABLE = stableFrom;
P(`Replay of the adoption rule for \`task-high\` against \`slow-high\` at every prefix of the ${all.length} Pulls in dispatch order (cheap-first-calibration.md § 1): first \`qualifies\` at Pull ${firstQ} (${all[firstQ - 1].pull.run_date}); the verdict is \`qualifies\` at every prefix from Pull ${K_STABLE} (${all[K_STABLE - 1].pull.run_date}) to Pull ${all.length}. Pull ${all.findIndex((u) => u.pull.policy_cell === "task-high") + 1} (${all.find((u) => u.pull.policy_cell === "task-high").pull.run_date}) is the first Pull the table dispatched at \`task-high\`. Counterfactual C below uses Pull ${K_STABLE}.`);
P();

// -- the counterfactuals
const bu = (us) => us.map((u) => bootUnit(u, "usd"));
function against(pop, refU, refMean) {
  const n = pop.length, actual = spendOf(pop), cf = n * refMean;
  const ci = bootstrapDiffCI(bu(pop), bu(refU), { iterations: flags.boot, seed: flags.seed });
  const m = compareCells(pop, refU);
  const matched = m.cell.usd_per_merged === null || m.base.usd_per_merged === null ? NaN : (m.cell.usd_per_merged - m.base.usd_per_merged) * n;
  return { n, actual, cf, diff: actual - cf, matched, range: ci === null ? null : [ci[0] * n, ci[1] * n] };
}
const rng = (r) => (r === null ? "n/a" : `[${usd0(r[0])}, ${usd0(r[1])}]`);
const afterK = (k, pop) => pop.filter((u) => idx.get(u) > k);
const popLate = popAll.filter((u) => u.pull.run_date >= "2026-11-04"); // sessions after the burn-in draws ended
const pops = [["burn-in, dispatched to " + LAST_BURN, popBurn], ["since adoption, from " + ADOPT, popPost], ["  of them from 2026-11-04 (routed; every-5th draws)", popLate], ["all", popAll]];

function cfTable(title, mk) {
  P(`### ${title}`);
  P();
  P(row("Pulls", "n", "actual $", "CF $", "actual - CF", "range", "stretch-matched", "per Pull"));
  P(row("---", "---", "---", "---", "---", "---", "---", "---"));
  for (const [name, pop] of pops) {
    const r = mk(pop);
    P(row(name, r.n, usd0(r.actual), usd0(r.cf), `**${usd0(r.diff)}**`, rng(r.range), usd0(r.matched), r.n ? usd(r.diff / r.n) : "-"));
  }
  P();
}
cfTable(`1a. Counterfactual A: no Router ever, every Pull on \`slow-high\` at its $${f2(slowMean)} per merged PR (${slowU.length} Pulls)`, (pop) => against(pop, slowU, slowMean));
{
  P("Stretch detail for 1a (the Router's stretches: a Monday-first week of run date, cut where the recorded plugin version changes; `compareCells` weighs a stretch by its thinner side and uses only stretches both sides have):");
  P();
  P(row("stretch", "Router Pulls", "Router $ per Pull", "`slow-high` Pulls", "`slow-high` $ per Pull", "Router - `slow-high`", "stretch weight"));
  P(row("---", "---", "---", "---", "---", "---", "---"));
  const stretches = [...new Set(popAll.map((u) => u.stretch))].sort();
  for (const s of stretches) {
    const us = popAll.filter((u) => u.stretch === s), sl = slowU.filter((u) => u.stretch === s);
    if (!sl.length) continue;
    P(row(s, us.length, f2(spendOf(us) / us.length), sl.length, f2(spendOf(sl) / sl.length), sgn((spendOf(us) / us.length) - (spendOf(sl) / sl.length), 2), f2((us.length * sl.length) / (us.length + sl.length))));
  }
  P();
  P(`Stretches with Router Pulls and no \`slow-high\` Pull (no part in the stretch-matched figure): ${stretches.filter((s) => !slowU.some((u) => u.stretch === s)).map((s) => `${s} (${popAll.filter((u) => u.stretch === s).length} Pulls)`).join(", ") || "none"}.`);
  P();
}
cfTable(`1b. Counterfactual B: a fixed \`task-high\` from day one, no Fit, no exploration, at its $${f2(taskMean)} per merged PR (${taskU.length} Pulls)`, (pop) => against(pop, taskU, taskMean));
cfTable(`1c. Counterfactual C: one Cell per repository. The burn-in as it ran to Pull ${K_STABLE} (${all[K_STABLE - 1].pull.run_date}), every Pull after on \`task-high\` at $${f2(taskMean)}`, (pop) => against(afterK(K_STABLE, pop), taskU, taskMean));
P(`In 1c the Pulls up to Pull ${K_STABLE} (${afterK(0, popAll).filter((u) => idx.get(u) <= K_STABLE).length} counted, $${f2(spendOf(popAll.filter((u) => idx.get(u) <= K_STABLE)))}) are the same in both worlds and drop out of the difference; n above is the Pulls after Pull ${K_STABLE}.`);
P();
P("Sensitivity of 1c to where the one-Cell Router would have switched (all counted Pulls after the switch, actual - CF at `task-high`'s mean):");
P();
P(row("switch after", "date", "Pulls after", "actual - CF", "range"));
P(row("---", "---", "---", "---", "---"));
for (const [label, k] of [["first `qualifies`", firstQ], ["stable `qualifies`", K_STABLE], ["the last Pull before the table's first `task-high` row", all.findIndex((u) => u.pull.policy_cell === "task-high")]]) {
  const r = against(afterK(k, popAll), taskU, taskMean);
  P(row(`Pull ${k} (${label})`, all[k - 1].pull.run_date, r.n, usd0(r.diff), rng(r.range)));
}
P();
{
  const spendBurn = spendOf(popBurn), spendPost = spendOf(popPost);
  P(`Cross-check against \`cheap-first-calibration\`: Pulls 1-${all.length} as ran $${f1(spendOf(popAll))} against $${f1(popAll.length * slowMean)} all at \`slow-high\`'s mean (${usd0(spendOf(popAll) - popAll.length * slowMean)}); against all \`task-high\` $${f1(popAll.length * taskMean)}. Burn-in stretch $${f1(spendBurn)}, since adoption $${f1(spendPost)}.`);
}

// ================================================================== 2. since adoption
P();
P(`## 2. Since adoption (Pulls dispatched from ${ADOPT})`);
P();
const post = all.filter((u) => u.pull.run_date >= ADOPT);
const isExp = (u) => u.pull.exploration_draw !== "";
// the ledger's Routing for each Pull: BY says whether a draw was a burn-in draw or every 5th
const RUNS = path.join(ROOT, "docs/metrics/runs");
const routed = new Map();
const runDirs = fs.readdirSync(RUNS).filter((d) => fs.statSync(path.join(RUNS, d)).isDirectory()).sort();
for (const d of runDirs) {
  const l = fs.readFileSync(path.join(RUNS, d, "ledger.md"), "utf8");
  const i = l.indexOf("## Routed");
  if (i < 0) continue;
  for (const line of l.slice(i).split(/\n## /)[0].split("\n").filter((x) => x.startsWith("- impl-"))) {
    const kv = Object.fromEntries([...line.matchAll(/(\w+)=(\S+)/g)].map((m) => [m[1], m[2]]));
    routed.set(line.split(" ")[1], { run: d, ...kv });
  }
}
const byOf = (u) => routed.get(u.pull.agent)?.BY ?? "no Routing line";
const sess1 = post.filter((u) => u.pull.run_date === ADOPT), sess2 = post.filter((u) => u.pull.run_date > ADOPT);
P(`${post.length} Pulls (${Object.entries(cnt(post, (u) => u.status)).map(([k, v]) => `${k} ${v}`).join(", ")}); every one has \`policy_cell\` \`task-high\` (${post.every((u) => u.pull.policy_cell === "task-high")}) and \`sizing_src\` \`rule\` (${post.every((u) => u.pull.sizing_src === "rule")}).`);
P(`The first session after adoption (${sess1[0].pull.session.slice(0, 19)}, run date ${ADOPT}) dispatched ${sess1.length} Pulls, ${sess1.filter(isExp).length} of them drawn; its ledger Routing says BY ${JSON.stringify(cnt(sess1, byOf))}: the burn-in's uniform draw went on there although the table's row was \`task-high\`. From ${sess2[0].pull.run_date} on: ${sess2.length} Pulls, ${sess2.filter(isExp).length} drawn; BY ${JSON.stringify(cnt(sess2, byOf))}. \`assignment_prob\` of the ${sess2.length}: ${JSON.stringify(cnt(sess2, (u) => u.pull.assignment_prob || "blank"))}.`);
P();
P("Pulls per Cell (chosen Cell, every status):");
P();
P(row("Cell", "all", "routed (no draw)", "Exploration Pulls", "of them first session (burn-in draw)", "of them later (every 5th)", "counted"));
P(row("---", "---", "---", "---", "---", "---", "---"));
for (const c of [...new Set(post.map((u) => u.cell))].sort()) {
  const us = post.filter((u) => u.cell === c);
  P(row(`\`${c}\``, us.length, us.filter((u) => !isExp(u)).length, us.filter(isExp).length, us.filter((u) => isExp(u) && sess1.includes(u)).length, us.filter((u) => isExp(u) && sess2.includes(u)).length, us.filter((u) => u.status === "counted").length));
}
{
  const e = post.filter(isExp), r = post.filter((u) => !isExp(u));
  P(row("**all**", `**${post.length}**`, `**${r.length}**`, `**${e.length}**`, `**${e.filter((u) => sess1.includes(u)).length}**`, `**${e.filter((u) => sess2.includes(u)).length}**`, `**${post.filter((u) => u.status === "counted").length}**`));
}
P();
const postC = post.filter((u) => u.status === "counted");
const expC = postC.filter(isExp), rtdC = postC.filter((u) => !isExp(u));
const rtdMean = spendOf(rtdC) / rtdC.length;
P("Spend of the Exploration Pulls against the same count at the routed Cell's mean (counted Pulls; premium = Spend - n x mean; reference A is `task-high`'s mean over all its counted merged Pulls, reference B its mean over the routed Pulls since adoption):");
P();
P(`Reference A $${f2(taskMean)} (${taskU.length} Pulls); reference B $${f2(rtdMean)} (${rtdC.length} routed counted Pulls since ${ADOPT}).`);
P();
P(row("Exploration Pulls onto", "n", "Spend $", "mean $", "premium vs A", "premium vs B"));
P(row("---", "---", "---", "---", "---", "---"));
const prem = (us, ref) => spendOf(us) - us.length * ref;
for (const c of [...new Set(expC.map((u) => u.cell))].sort()) {
  const us = expC.filter((u) => u.cell === c);
  P(row(`\`${c}\``, us.length, f2(spendOf(us)), f2(mean(us.map((u) => u.spend))), usd(prem(us, taskMean)), usd(prem(us, rtdMean))));
}
P(row("**all**", `**${expC.length}**`, `**${f2(spendOf(expC))}**`, `**${f2(mean(expC.map((u) => u.spend)))}**`, `**${usd(prem(expC, taskMean))}**`, `**${usd(prem(expC, rtdMean))}**`));
for (const [label, us] of [["first session (burn-in draws)", expC.filter((u) => sess1.includes(u))], ["later sessions (every 5th)", expC.filter((u) => sess2.includes(u))]]) {
  P(row(label, us.length, f2(spendOf(us)), f2(mean(us.map((u) => u.spend))), usd(prem(us, taskMean)), usd(prem(us, rtdMean))));
}
P();
P("First-review fail rate (the Router's measure: false claims over claims; `falseClaims > 0` Pulls in brackets), counted Pulls since adoption:");
P();
P(row("group", "Pulls", "failed / claims", "fail rate", "Pulls with a false claim"));
P(row("---", "---", "---", "---", "---"));
const failRow = (label, us) => { const cl = sum(us.map((u) => u.claims)), fl = sum(us.map((u) => u.falseClaims)); P(row(label, us.length, `${fl}/${cl}`, pct(fl, cl, 1), `${us.filter((u) => u.falseClaims > 0).length} (${pct(us.filter((u) => u.falseClaims > 0).length, us.length, 1)})`)); };
failRow("Exploration Pulls", expC);
failRow("  of them onto `task-high`", expC.filter((u) => u.cell === "task-high"));
failRow("  of them onto other Cells", expC.filter((u) => u.cell !== "task-high"));
failRow("  first session (burn-in draws)", expC.filter((u) => sess1.includes(u)));
failRow("  later sessions (every 5th)", expC.filter((u) => sess2.includes(u)));
failRow("routed Pulls (no draw)", rtdC);
// (every routed Pull was dispatched in a session after the first one, so a split of the routed Pulls by session would repeat the row above)
P();
P(`Steady state, sessions from ${sess2[0].pull.run_date}: Spend per counted merged Pull $${f2(mean(sess2.filter((u) => u.status === "counted").map((u) => u.spend)))} over ${sess2.filter((u) => u.status === "counted").length} Pulls; since ${ADOPT}: $${f2(mean(postC.map((u) => u.spend)))} over ${postC.length}.`);

// -- 2b the Fit history
P();
P("### 2b. The Fit history: what the record holds, and a replay");
P();
P("Where the record keeps it. The Fit is `.fleet/router-fit.json`, never committed. In `docs/metrics/` there is: each run's `phase0.json` (`metrics` step: the guard's verdict and tripped Cells, \"fitted N Pulls\", the time computed), each run's `ledger.md` `## Routed` section (one Routing per Pull: POLICY, CELL, DRAW, BY, STRATUM, TRIPPED, REASON), and `ticket-features.tsv` (`policy_cell`, `chosen_cell`, `exploration_draw`). Until 2026-11-03 the table was also committed, as `plugin/scripts/router-table.json`.");
P();
P("The committed table (`git log -- plugin/scripts/router-table.json`), a row change marked:");
P();
P(row("commit", "date", "subject", "cost rows", "burn_in", "n_rows", "row changed"));
P(row("---", "---", "---", "---", "---", "---", "---"));
{
  const log = git("log", MAIN_SHA, "--reverse", "--format=%h\t%cI\t%s", "--", "plugin/scripts/router-table.json").trim().split("\n").filter(Boolean).map((l) => l.split("\t"));
  var tableRowChanges = [];
  let prev = null;
  for (const [h, d, s] of log) {
    let t;
    try { t = JSON.parse(git("show", `${h}:plugin/scripts/router-table.json`)); } catch { continue; }
    const rows = t.rows?.cost ?? t.rows ?? {};
    const key = JSON.stringify(Object.fromEntries(Object.entries(rows).sort()));
    if (d.slice(0, 10) >= "2026-10-03") P(row(h, d.slice(0, 16), s.slice(0, 70).replace(/\|/g, "/"), "`" + key.replace(/"/g, "") + "`", t.burn_in, t.n_rows, prev !== null && key !== prev ? "**yes**" : prev === null ? "first" : "no"));
    if (prev !== null && key !== prev) tableRowChanges.push(`${d.slice(0, 10)} (${h})`);
    prev = key;
  }
}
P();
P("The policy Cell each Pull was dispatched under (`policy_cell`), changes only:");
P();
{
  let last = null;
  all.forEach((u, i) => { if (u.pull.policy_cell !== last) { P(`- Pull ${i + 1}, ${u.pull.run_date}: \`${u.pull.policy_cell}\``); last = u.pull.policy_cell; } });
}
P();
P("The cost guard at each phase 0 (`phase0.json`), transitions of the tripped set only:");
P();
const looks = [];
for (const d of runDirs) {
  const p = path.join(RUNS, d, "phase0.json");
  if (!fs.existsSync(p)) continue;
  const m = JSON.parse(fs.readFileSync(p, "utf8")).steps?.metrics?.output ?? "";
  const g = m.match(/cost guard: verdict (\w+)(?: \(tripped: (.+?)\))?, pr-cost\.mjs exit \d; \.fleet\/cost-guard\.json computed (\S+)/);
  const f = m.match(/(preview|fit): fitted (\d+) Pulls[^\n]*? computed (\S+)/);
  looks.push({ dir: d, verdict: g?.[1] ?? null, tripped: g?.[2] ?? "", guardAt: g?.[3] ?? null, mode: f?.[1] ?? null, N: f ? Number(f[2]) : null, fitAt: f?.[3] ?? null });
}
{
  let last = null;
  for (const l of looks.filter((x) => x.guardAt)) {
    const state = `${l.verdict}${l.tripped ? `: ${l.tripped.replace(/ \(floor\)/g, "")}` : ""}`;
    if (state !== last) { P(`- guard computed ${l.guardAt.slice(0, 16)}Z: ${l.verdict}${l.tripped ? `, tripped ${l.tripped}` : ""}`); last = state; }
  }
}
P();
P(`Ledger Routing of every Pull routed through the Fit or preview (${routed.size} Pulls in ${new Set([...routed.values()].map((r) => r.run)).size} run ledgers), by run: STRATUM, TRIPPED, REASON:`);
P();
{
  const byRun = new Map();
  for (const r of routed.values()) (byRun.get(r.run) ?? byRun.set(r.run, []).get(r.run)).push(r);
  const u = (rs, k) => [...new Set(rs.map((r) => r[k]))].join(",");
  P(row("ledger dir", "Pulls", "POLICY", "STRATUM", "TRIPPED", "REASON", "BY"));
  P(row("---", "---", "---", "---", "---", "---", "---"));
  for (const [d, rs] of [...byRun].sort()) P(row(d, rs.length, u(rs, "POLICY"), u(rs, "STRATUM"), u(rs, "TRIPPED"), u(rs, "REASON"), u(rs, "BY")));
}
P();
// -- the replay of each look
const baseTable = T.startingTableOf(JSON.parse(read("plugin/scripts/router-table.json")), "slow-high");
function fitAt(N, previous, drop = () => false) {
  const f = features.slice(0, N).filter((p) => !drop(p));
  const rep = PC.computeReport({ members, tiers: verdicts, features: f, prs: null, windowStart: WINDOW });
  const guard = T.readGuard(PC.guardFile(rep, "replay"));
  const fit = T.fitTree({ prior: baseTable, features: f, members, verdicts, guard, previous });
  return { fit, guard };
}
const lookList = [...looks.filter((l) => l.N).map((l) => ({ N: l.N, at: l.fitAt, recorded: l.tripped.replace(/ \(floor\)/g, "") })), { N: features.length, at: "2026-12-04T12:35 (the live Fit, not in the record)", recorded: "" }];
P(`Replay: \`fitTree\` over the first N Pulls with the guard \`computeReport\` gives over them (the final record's Spend and Rulings for those Pulls, so a replay, not the Fit the run read). N is the "fitted N Pulls" of each phase 0, and the whole record for the last. The Fit chains: each look reads the previous look's \`gate\`.`);
P();
P(row("look (computed)", "N", "guard tripped (replay)", "recorded tripped", "burn_in", "cost row `*`", "reason", "splits", "gate: scored / left out / best / passed / stands", "candidate verdicts (shared merged cell/base)"));
P(row("---", "---", "---", "---", "---", "---", "---", "---", "---", "---"));
let previous = null, prevSig = null;
const looksReplayed = [];
for (const l of lookList) {
  const { fit, guard } = fitAt(l.N, previous);
  previous = fit.gate;
  const c = fit.table.reasons.cost["*"];
  const cells = Object.entries(c.cells).map(([k, v]) => `${k}:${v.verdict}(${guard.shared[k]?.cell ?? 0}/${guard.shared[k]?.base ?? 0})`).join(" ");
  const trip = guard.tripped.map((t) => `${t.cell}(${(t.on ?? []).join("+")})`).join(",") || "none";
  const sig = JSON.stringify([trip, fit.table.burn_in, fit.table.rows, fit.table.splits, fit.gate.passed, fit.gate.stands]);
  looksReplayed.push({ ...l, sig, changed: prevSig !== null && sig !== prevSig, row: fit.table.rows.cost["*"], reason: c.reason, trip });
  prevSig = sig;
  P(row(l.at.length > 30 ? l.at : l.at.slice(0, 16), l.N, trip, l.recorded || "-", fit.table.burn_in, `\`${fit.table.rows.cost["*"]}\``, c.reason, JSON.stringify(fit.table.splits), `${fit.gate.scored} / ${fit.gate.left_out} / ${fit.gate.best === null ? "none" : JSON.stringify(fit.gate.best.inputs)} / [${fit.gate.passed}] / [${fit.gate.stands}]`, cells));
}
P();
P(`Looks at which the replayed Fit differs from the one before in guard, burn_in, rows, splits, passed or stands: ${looksReplayed.filter((l) => l.changed).map((l) => `${l.at.slice(0, 10)} (N=${l.N})`).join(", ") || "none"}. First look in the list: ${lookList[0].at.slice(0, 10)}.`);
{
  const noExp = fitAt(features.length, null, (p) => p.run_date >= ADOPT && p.exploration_draw !== "");
  const withExp = fitAt(features.length, null);
  const show = (r) => `${r.fit.table.rows.cost["*"]} (${r.fit.table.reasons.cost["*"].reason}), tripped ${r.guard.tripped.map((t) => t.cell).join(",") || "none"}, splits ${JSON.stringify(r.fit.table.splits)}, gate scored ${r.fit.gate.scored} passed [${r.fit.gate.passed}] stands [${r.fit.gate.stands}], n_rows ${r.fit.table.n_rows}`;
  P(`Whole record, one look, with and without the ${features.filter((p) => p.run_date >= ADOPT && p.exploration_draw !== "").length} Exploration Pulls dispatched since ${ADOPT}: with: ${show(withExp)}; without: ${show(noExp)}. Cells' verdicts without them: ${Object.entries(noExp.fit.table.reasons.cost["*"].cells).map(([k, v]) => `${k}:${v.verdict}`).join(" ")}.`);
}
{
  const policyChanges = [];
  let last = null;
  for (const u of all) if (u.pull.policy_cell !== last) { policyChanges.push(`${u.pull.run_date} (policy_cell \`${u.pull.policy_cell}\`)`); last = u.pull.policy_cell; }
  const guardChanges = [];
  let lastG = null;
  for (const l of looks.filter((x) => x.guardAt)) {
    const state = `${l.verdict}:${l.tripped.replace(/ \(floor\)/g, "")}`;
    if (state !== lastG) { guardChanges.push(`${l.guardAt.slice(0, 10)} (${l.verdict}${l.tripped ? `, ${l.tripped.replace(/ \(floor\)/g, "")}` : ""})`); lastG = state; }
  }
  P();
  P(`**Every date a row changed**, from the record: the committed table's cost rows, ${tableRowChanges.join(", ") || "none"}; the policy Cell the Pulls were dispatched under, ${policyChanges.join(", ")}; the replayed Fit's \`*\` row at each recorded look, ${looksReplayed.filter((l) => l.row !== looksReplayed[0].row).map((l) => l.at.slice(0, 10)).join(", ") || `none after the first look (${lookList[0].at.slice(0, 10)}, \`${looksReplayed[0].row}\`)`}. **Every date the guard's tripped set changed**: ${guardChanges.join("; ")}. Tripped Cells drawn since ${ADOPT}: ${post.filter((u) => u.cell === "smol-high").length}.`);
}

// ================================================================== 3. run rate
P();
P("## 3. Run rate");
P();
const asOfMonday = mondayOf(AS_OF);
const weeks = [];
for (let w = addDays(asOfMonday, -7 * 9); w < asOfMonday; w = addDays(w, 7)) weeks.push(w); // the nine full weeks before AS_OF
const snapExists = fs.existsSync(SNAPSHOT);
if (!snapExists) throw new Error(`${path.relative(ROOT, SNAPSHOT)} is missing: run with --snapshot`);
const snap = JSON.parse(fs.readFileSync(SNAPSHOT, "utf8"));
const prs = snap.prs;
const isFleet = (p) => p.head.startsWith("implementer/");
P(`Snapshot of \`gh\` results fetched ${snap.fetchedAt} (${prs.length} PRs merged ${PERIOD_START} to ${prs.map((p) => p.mergedAt).sort().at(-1).slice(0, 10)}). Weeks are Monday to Sunday UTC; "as of" ${AS_OF}, so the last full week starts ${addDays(asOfMonday, -7)}.`);
P();
P(row("week starting", "counted merged Pulls (record, by run date)", "fleet-implemented PRs merged (`implementer/*`)", "all PRs merged"));
P(row("---", "---", "---", "---"));
const recWeek = (w) => popAll.filter((u) => mondayOf(u.pull.run_date) === w).length;
const fleetWeek = (w) => prs.filter((p) => isFleet(p) && mondayOf(p.mergedAt.slice(0, 10)) === w).length;
const allWeek = (w) => prs.filter((p) => mondayOf(p.mergedAt.slice(0, 10)) === w).length;
for (const w of weeks) P(row(w, w > mondayOf(lastDate) ? "(after the record)" : recWeek(w), fleetWeek(w), allWeek(w)));
const last4 = weeks.slice(-4);
const r1 = mean(last4.map(fleetWeek));
const recFull = weeks.filter((w) => addDays(w, 6) <= lastDate).slice(-4); // the last four weeks wholly inside the record
const r2 = mean(recFull.map(recWeek));
P();
P(`Rate R1: fleet-implemented PRs merged per week over the last four full weeks (${last4[0]} to ${addDays(last4.at(-1), 6)}): ${last4.map(fleetWeek).join(" + ")} = ${sum(last4.map(fleetWeek))} PRs, **${f2(r1)} a week**.`);
P(`Rate R2: counted merged Pulls per week over the last four weeks wholly inside the record (${recFull[0]} to ${addDays(recFull.at(-1), 6)}; the record's last Pull is dated ${lastDate}): ${recFull.map(recWeek).join(" + ")} = ${sum(recFull.map(recWeek))}, **${f2(r2)} a week**.`);
P();
const sAdopt = slowMean - mean(postC.map((u) => u.spend));
const sSteady = slowMean - mean(sess2.filter((u) => u.status === "counted").map((u) => u.spend));
const sPolicy = slowMean - taskMean;
P("Saving per merged PR against Counterfactual A, three ways (`slow-high`'s mean minus):");
P();
P(row("per-PR saving", "$ per merged PR", "x R1 per week", "x 52 (projection)", "x R2 per week", "x 52 (projection)"));
P(row("---", "---", "---", "---", "---", "---"));
for (const [label, s] of [[`the Router since ${ADOPT} (${postC.length} counted Pulls, Exploration Pulls included)`, sAdopt], [`the Router from ${sess2[0].pull.run_date} on (${sess2.filter((u) => u.status === "counted").length} Pulls, after the burn-in draws ended)`, sSteady], ["a pure `task-high` policy (no exploration)", sPolicy]]) {
  P(row(label, usd(s), usd(s * r1), usd0(s * r1 * 52), usd(s * r2), usd0(s * r2 * 52)));
}
P();
P("The 52-week columns are a projection: they hold the rate and the per-PR saving fixed for a year. They assume `slow-high`'s and `task-high`'s Spend per merged PR, the mix of tickets and the prices stay what the record shows.");

// ================================================================== 4. built
P();
P(`## 4. Built (merged PRs since ${PERIOD_START})`);
P();
const NARROW = /(?:^|\/)(?:ticket-router|pull-attribution|pr-cost|tier-outcomes|ticket-features[^/]*|cell-readout|compute-cell-evidence|baseline-cell|tier-roles)[^/]*\.mjs$|(?:^|\/)split-(?:gate|fit)[^/]*\.test\.mjs$/;
const IMPL_DEF = /(?:^|\/)fleet-implementer-[^/]*\.agent\.md$/;
const CELL_TAB_FILES = new Set(["tests/board-cell-evidence-gather.test.mjs", "tests/cell-evidence-alerts.test.mjs", "tests/compute-board-cell-line.test.mjs"]);
const SHARED_COCKPIT = ["plugin/scripts/board.html", "plugin/scripts/board-gather.mjs", "plugin/scripts/compute-board.mjs", "tests/cockpit-tabs.test.mjs", "tests/support/board-rig.mjs"];
const CELL_TAB_TEXT = /^[+-].*(?:cell[ _-]?evidence|cellLine)/im;
// first-parent merge commits and their diffs against the first parent
const mergeOf = new Map();
for (const l of git("log", MAIN_SHA, "--first-parent", "--format=%H\t%s").split("\n")) {
  const m = l.match(/^(\w+)\tMerge pull request #(\d+) /);
  if (m) mergeOf.set(Number(m[2]), m[1]);
}
const numstat = new Map();
{
  let cur = null;
  for (const l of git("log", MAIN_SHA, "--first-parent", "-m", "--numstat", "--format=@@%H").split("\n")) {
    if (l.startsWith("@@")) { cur = []; numstat.set(l.slice(2), cur); continue; }
    const m = l.match(/^(\d+|-)\t(\d+|-)\t(.+)$/);
    if (m && cur) cur.push({ add: m[1] === "-" ? 0 : Number(m[1]), del: m[2] === "-" ? 0 : Number(m[2]), file: m[3] });
  }
}
const noMerge = prs.filter((p) => !mergeOf.has(p.number));
if (noMerge.length) throw new Error(`PRs with no first-parent merge commit at ${MAIN_SHA.slice(0, 8)}: ${noMerge.map((p) => p.number).join(", ")}`);
const pullOfPr = new Map(all.filter((u) => u.pr !== null).map((u) => [String(u.pr), u]));
const recordStart = firstDate;
const info = prs.map((p) => {
  const sha = mergeOf.get(p.number), files = numstat.get(sha) ?? [];
  const narrowFiles = files.filter((f) => NARROW.test(f.file));
  const partOf = new Set(p.closes.flatMap((n) => (snap.partOf[n] ?? []).filter((m) => MAPS.includes(m))));
  const defFiles = files.filter((f) => IMPL_DEF.test(f.file));
  let tab = files.some((f) => CELL_TAB_FILES.has(f.file));
  let tabVia = tab ? "tab test file" : null;
  if (!tab && files.some((f) => SHARED_COCKPIT.includes(f.file))) {
    const diff = git("diff", "-U0", `${sha}^1`, sha, "--", ...SHARED_COCKPIT);
    if (CELL_TAB_TEXT.test(diff)) { tab = true; tabVia = "shared cockpit file, Cell-evidence line"; }
  }
  const narrow = narrowFiles.length > 0;
  const wide = narrow || partOf.size > 0 || defFiles.length > 0 || tab;
  const u = pullOfPr.get(String(p.number)) ?? null;
  return { p, files, narrowFiles, partOf, defFiles, tab, narrow, wide, fleet: isFleet(p), u, added: files.reduce((s, f) => s + f.add, 0), narrowAdded: narrowFiles.reduce((s, f) => s + f.add, 0) };
});
const mismatch = info.filter((x) => x.added !== x.p.additions);
P(`${prs.length} PRs merged ${PERIOD_START} to ${prs.map((p) => p.mergedAt).sort().at(-1).slice(0, 10)}: ${info.filter((x) => x.fleet).length} fleet-implemented (head branch \`implementer/*\`), ${info.filter((x) => !x.fleet).length} hand-merged (every other head branch: ${JSON.stringify(cnt(info.filter((x) => !x.fleet), (x) => x.p.head.split("/")[0]))}). Lines added are the PR's additions, read from git (\`--numstat\` against the merge's first parent); they equal \`gh\`'s \`additions\` for ${info.length - mismatch.length} of ${info.length} PRs${mismatch.length ? ` (the ${mismatch.length} others differ by a total of ${sum(mismatch.map((x) => x.added - x.p.additions))} lines)` : ""}.`);
P();
P(`Definitions. **narrow**: the PR's diff touches a file whose name matches a Router module of the ticket (\`ticket-router\`, \`pull-attribution\`, \`pr-cost\`, \`tier-outcomes\`, \`ticket-features*\`, \`cell-readout\`, \`compute-cell-evidence\`, \`baseline-cell\`, \`tier-roles\`, followed by any suffix, \`.mjs\`) in any directory, which takes in their tests (\`tests/<module>*.test.mjs\`), plus the split-gate and split-fit tests (\`split-gate*.test.mjs\`, \`split-fit.test.mjs\`, which test \`ticket-router.mjs\`'s gate and Fit). **wide**: narrow, or a closing issue with a \`Part of\` line naming #${MAPS.join(", #")}, or a diff touching \`fleet-implementer-*.agent.md\`, or a diff touching the cockpit's Cell-evidence tab: \`tests/board-cell-evidence-gather.test.mjs\`, \`tests/cell-evidence-alerts.test.mjs\`, \`tests/compute-board-cell-line.test.mjs\`, or a changed line mentioning \`cell evidence\` or \`cellLine\` in \`board.html\`, \`board-gather.mjs\`, \`compute-board.mjs\`, \`cockpit-tabs.test.mjs\` or \`board-rig.mjs\` (those files are shared with other tabs, so the line decides).`);
P();
P("Narrow-matched files, by PRs touching them (audit of the pattern):");
P();
{
  const byFile = cnt(info.flatMap((x) => x.narrowFiles.map((f) => f.file)), (f) => f);
  P(Object.entries(byFile).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([f, n]) => `\`${f}\` ${n}`).join("; "));
}
P();
P(`Wide-only criteria, PRs not already narrow: \`Part of\` a map ${info.filter((x) => !x.narrow && x.partOf.size).length}, implementer definition ${info.filter((x) => !x.narrow && x.defFiles.length).length}, Cell-evidence tab ${info.filter((x) => !x.narrow && x.tab).length} (overlaps counted once in wide). Of the wide PRs ${info.filter((x) => x.wide && x.partOf.size).length} close a map-child issue; by map: ${MAPS.map((m) => `#${m} ${info.filter((x) => x.partOf.has(m)).length}`).join(", ")}.`);
P();
const priced = (x) => x.u !== null && x.u.status === "counted"; // the Router's own figure: a counted Pull has every booked cost
function builtRow(label, xs) {
  const withPull = xs.filter((x) => x.u !== null), pricedXs = xs.filter(priced);
  const notCounted = withPull.filter((x) => !priced(x));
  const pre = xs.filter((x) => x.u === null && x.p.mergedAt.slice(0, 10) < recordStart).length;
  const lag = xs.filter((x) => x.u === null && x.p.mergedAt.slice(0, 10) >= recordStart).length;
  return { label, n: xs.length, share: pct(xs.length, prs.length, 1), spend: sum(pricedXs.map((x) => x.u.spend)), priced: pricedXs.length, notCounted: notCounted.length, pre, lag, added: sum(xs.map((x) => x.added)), narrowAdded: sum(xs.map((x) => x.narrowAdded)) };
}
const classes = [["fleet-implemented", (x) => x.fleet], ["hand-merged", (x) => !x.fleet], ["both", () => true]];
P(row("definition", "class", "PRs", "share of all merged PRs", "Spend $ of counted Pulls", "PRs with a counted Pull", "Pull not counted (unpriced / excluded)", "no Pull: merged before the record", "no Pull: merged since, none in the record", "lines added (whole PR)", "of them in narrow files"));
P(row("---", "---", "---", "---", "---", "---", "---", "---", "---", "---", "---"));
const totalSpendPulls = sum(info.filter(priced).map((x) => x.u.spend));
for (const [dname, dtest] of [["all merged PRs", () => true], ["narrow", (x) => x.narrow], ["wide", (x) => x.wide]]) {
  for (const [cname, ctest] of classes) {
    const r = builtRow(dname, info.filter((x) => dtest(x) && ctest(x)));
    P(row(dname, cname, r.n, r.share, r.spend ? usd(r.spend) : "-", r.priced, r.notCounted, r.pre, r.lag, r.added.toLocaleString("en-US"), r.narrowAdded.toLocaleString("en-US")));
  }
}
P();
{
  const withPull = info.filter((x) => x.u !== null);
  P(`A PR's Pull is the one holding its Ruling (\`attribute\`'s \`pr\`). "no Pull: merged before the record" is a PR merged before ${recordStart}, when ticket-features.tsv begins, so it has no Pull and no Spend on record at all; "no Pull: merged since" is a PR merged on or after it that no Pull holds the Ruling of (every hand-merged PR, and ${info.filter((x) => x.fleet && x.u === null && x.p.mergedAt.slice(0, 10) >= recordStart).length} fleet-implemented ones; ${info.filter((x) => x.fleet && x.u === null && x.p.mergedAt.slice(0, 10) > lastDate).length} of those merged after ${lastDate}, the record's last Pull date). The ${withPull.length} PRs with a Pull: ${Object.entries(cnt(withPull, (x) => x.u.status)).map(([k, v]) => `${k} ${v}`).join(", ")}; only the counted ones' Spend is summed. Spend of the counted Pulls of all PRs in the period: ${usd(totalSpendPulls)} over ${info.filter(priced).length} PRs; the narrow PRs' share ${pct(sum(info.filter((x) => x.narrow && priced(x)).map((x) => x.u.spend)), totalSpendPulls, 1)}, the wide PRs' ${pct(sum(info.filter((x) => x.wide && priced(x)).map((x) => x.u.spend)), totalSpendPulls, 1)}.`);
}
P();
{
  const perPull = totalSpendPulls / info.filter(priced).length;
  const pre = (test) => info.filter((x) => test(x) && x.fleet && x.u === null && x.p.mergedAt.slice(0, 10) < recordStart).length;
  P(`Merged before the record there is no Spend to read: [not measurable] for ${pre((x) => x.narrow)} narrow and ${pre((x) => x.wide)} wide fleet-implemented PRs. **Estimate**, assuming each cost what the average counted Pull did since (mean Spend per counted Pull $${f2(perPull)}, all Cells): +${usd0(pre((x) => x.narrow) * perPull)} narrow, +${usd0(pre((x) => x.wide) * perPull)} wide; the narrow PRs' own priced Pulls averaged $${f2(sum(info.filter((x) => x.narrow && priced(x)).map((x) => x.u.spend)) / info.filter((x) => x.narrow && priced(x)).length)}, so this is probably low.`);
  P();
}
P("Per month merged (all PRs / fleet-implemented / narrow / wide):");
P();
P(row("month", "all", "fleet-implemented", "narrow", "wide"));
P(row("---", "---", "---", "---", "---"));
for (const m of [...new Set(info.map((x) => x.p.mergedAt.slice(0, 7)))].sort()) {
  const xs = info.filter((x) => x.p.mergedAt.slice(0, 7) === m);
  P(row(m, xs.length, xs.filter((x) => x.fleet).length, xs.filter((x) => x.narrow).length, xs.filter((x) => x.wide).length));
}
P();
P("Narrow PRs' Spend by Cell the Pull was routed to (priced Pulls): " + Object.entries(cnt(info.filter((x) => x.narrow && priced(x)), (x) => x.u.cell)).sort().map(([c, n]) => `${c} ${n}`).join(", ") + ".");

// ================================================================== 5. kept
P();
P(`## 5. Kept (issues labelled \`bug\` opened since ${BUG_SINCE}; wayfinder tickets)`);
P();
const bugs = snap.bugs;
const hasTitle = (b) => b.titleTerms.length > 0, hasAny = (b) => b.titleTerms.length + b.bodyTerms.length > 0;
P(`${bugs.length} bug issues opened ${BUG_SINCE} to ${AS_OF} (${snap.counts.bugIssuesAllTime} bug issues ever). Terms (capitalised glossary words matched case-sensitively): ${Object.entries(TERMS).map(([k, re]) => `${k} \`${re.source}\`${re.flags ? `/${re.flags}` : ""}`).join("; ")}.`);
P();
P(row("match", "bug issues", "open", "closed", "share of all bug issues since " + BUG_SINCE));
P(row("---", "---", "---", "---", "---"));
for (const [label, test] of [["title or body names a term", hasAny], ["title names a term", hasTitle]]) {
  const xs = bugs.filter(test);
  P(row(label, xs.length, xs.filter((b) => b.state === "OPEN").length, xs.filter((b) => b.state === "CLOSED").length, pct(xs.length, bugs.length, 0)));
}
P();
P("Per month opened:");
P();
P(row("month", "all bug issues", "title or body", "of them open", "title", "of them open"));
P(row("---", "---", "---", "---", "---", "---"));
for (const m of [...new Set(bugs.map((b) => b.createdAt.slice(0, 7)))].sort()) {
  const xs = bugs.filter((b) => b.createdAt.slice(0, 7) === m);
  P(row(m, xs.length, xs.filter(hasAny).length, xs.filter((b) => hasAny(b) && b.state === "OPEN").length, xs.filter(hasTitle).length, xs.filter((b) => hasTitle(b) && b.state === "OPEN").length));
}
P();
P("By term (title or body / title; an issue can name several):");
P();
P(row("term", "title or body", "title", "open (title or body)"));
P(row("---", "---", "---", "---"));
for (const k of Object.keys(TERMS)) {
  const xs = bugs.filter((b) => b.titleTerms.includes(k) || b.bodyTerms.includes(k));
  P(row(k, xs.length, bugs.filter((b) => b.titleTerms.includes(k)).length, xs.filter((b) => b.state === "OPEN").length));
}
P();
P(`Open bug issues that name a term in the title: ${bugs.filter((b) => hasTitle(b) && b.state === "OPEN").map((b) => `#${b.number}`).join(", ") || "none"}.`);
P();
P("Wayfinder tickets under the maps (`gh api repos/feigi/fleet-plugin/issues/<map>/sub_issues`; Spend on no record, count only):");
P();
P(row("map", "map state", "children", "open", "closed"));
P(row("---", "---", "---", "---", "---"));
const kids = new Map();
for (const m of MAPS) {
  const mm = snap.maps[m];
  for (const c of mm.children) kids.set(c.number, c);
  P(row(`#${m}`, mm.state, mm.children.length, mm.children.filter((c) => c.state === "open").length, mm.children.filter((c) => c.state === "closed").length));
}
P(row("**distinct**", "", `**${kids.size}**`, `**${[...kids.values()].filter((c) => c.state === "open").length}**`, `**${[...kids.values()].filter((c) => c.state === "closed").length}**`));

// ================================================================== 6. ceiling
P();
P("## 6. Ceiling");
P();
const kindOfRow = (r) => {
  if (isImplementer(r.member) || /implementer/.test(r.subagentType) || r.role === "implementer") return "implementer";
  const root = String(r.agent).split("/")[0];
  if (/^fix-/.test(root) || r.subagentType === "fleet-fix-applier") return "fix-applier";
  if (/^finisher/.test(root) || r.subagentType === "fleet-finisher") return "finisher";
  if (/^review-/.test(root) || /^fleet-review-/.test(r.subagentType)) return "review";
  return "other";
};
const KINDS = ["implementer", "review", "fix-applier", "finisher", "other"];
const num = (x) => (x === "" || x === null || x === undefined ? 0 : Number(x));
const kindCost = (u, k) => sum(u.rows.filter((r) => kindOfRow(r) === k).map((r) => num(r.cost)));
const kindsExact = popAll.filter((u) => Math.abs(sum(KINDS.map((k) => kindCost(u, k))) - u.spend) < 1e-6).length;
P(`Member kinds sum to each Pull's Spend on ${kindsExact} of ${popAll.length} counted merged Pulls; rows of kind \`other\`: ${popAll.reduce((n, u) => n + u.rows.filter((r) => kindOfRow(r) === "other").length, 0)}. Implementer = every implementer dispatched under the Pull, rescues included.`);
P();
for (const [title, pop] of [[`Dispatched to ${LAST_BURN} (the uniform burn-in draws; the population of \`dearer-cell-by-difficulty\`)`, popBurn], ["All counted merged Pulls", popAll]]) {
  P(`### ${title}`);
  P();
  P(row("Cell", "Pulls", "implementer $", "review $", "fix-applier $", "finisher $", "total $", "implementer share", "after-implementer $"));
  P(row("---", "---", "---", "---", "---", "---", "---", "---", "---"));
  for (const c of [...new Set(pop.map((u) => u.cell))].sort((a, b) => (CELLS.indexOf(a) + 1 || 99) - (CELLS.indexOf(b) + 1 || 99) || a.localeCompare(b))) {
    const us = pop.filter((u) => u.cell === c);
    if (us.length < 3) continue;
    const k = (kn) => sum(us.map((u) => kindCost(u, kn))) / us.length;
    const tot = spendOf(us) / us.length;
    P(row(`\`${c}\``, us.length, f2(k("implementer")), f2(k("review")), f2(k("fix-applier")), f2(k("finisher")), f2(tot), pct(k("implementer"), tot), f2(tot - k("implementer"))));
  }
  P();
}
{
  const kimp = (us) => sum(us.map((u) => kindCost(u, "implementer"))) / us.length;
  const slowAllP = popAll.filter((u) => u.cell === "slow-high"), taskAllP = popAll.filter((u) => u.cell === "task-high");
  const slowBurn = popBurn.filter((u) => u.cell === "slow-high");
  const ceilPer = kimp(slowAllP);
  P(`**Ceiling.** An implementer-Cell choice moves only the implementer's own $ (review, fix-applier and finisher are within $1 of each other across Cells above), so the most any choice could save per merged PR, if the implementer cost nothing on the Cell chosen, is the implementer $ of the Cell it replaces: against \`slow-high\` $${f2(ceilPer)} per merged PR over all counted Pulls ($${f2(kimp(slowBurn))} on the burn-in population), ${pct(ceilPer, slowMean, 0)} of its $${f2(slowMean)}. \`task-high\` already captures $${f2(ceilPer - kimp(taskAllP))} of it (its implementer costs $${f2(kimp(taskAllP))}); the headroom left below \`task-high\` is its own implementer $${f2(kimp(taskAllP))}, ${pct(kimp(taskAllP), taskMean, 0)} of its $${f2(taskMean)}.`);
  P();
  P(`Over the ${popAll.length} Pulls: the ceiling is ${usd0(popAll.length * ceilPer)} (every Pull's implementer free against \`slow-high\`); the Router's measured saving against Counterfactual A is ${usd0(popAll.length * slowMean - spendOf(popAll))}, ${pct(popAll.length * slowMean - spendOf(popAll), popAll.length * ceilPer, 0)} of the ceiling; Counterfactual B's (fixed \`task-high\`) ${usd0(popAll.length * slowMean - popAll.length * taskMean)}, ${pct(popAll.length * (slowMean - taskMean), popAll.length * ceilPer, 0)}. The non-implementer Spend no Cell choice touches: $${f2(spendOf(popAll) / popAll.length - sum(popAll.map((u) => kindCost(u, "implementer"))) / popAll.length)} per merged PR, ${pct(sum(popAll.map((u) => u.spend - kindCost(u, "implementer"))), spendOf(popAll), 0)} of all Spend.`);
}
P();
P("Consumer repository CoCo/agent-brain (quoted, not re-measured; Router measured there 2026-12-08 at its `2961ecd3` through this repository's modules; `research/consumer-record-loss` and the map #4570 note):");
P();
P("- Fleet member Spend since 2026-10-12: $1,380; implementers $80 (6%); fix $611; opus $1,008 of it (fix-applier and reviewers).");
P("- As run, by implementer subagent type, merged PRs since 10-12: `slow-high` 61 PRs $4.52 per PR (implementer $0.91, downstream $3.61); `task-high` 55, $2.97 ($0.07 / $2.90); `smol-high` 64, $3.20 ($0.10 / $3.10).");
P("- `modelRoles` there: slow = claude-opus-5.5, task = smol = caip-prod/qwen3.8-flash-next: `task-high` and `smol-high` are one treatment under two names (A/A: 8% apart on $, 20% on minutes, about 50 merged PRs each).");
P("- So the most an implementer-Cell choice could save there, implementer free: $0.91 per merged PR against `slow-high` (20% of $4.52), $0.07 against `task-high`; on its fleet Spend the implementers' whole $80 is 6%.");
P("- Every phase-0 receipt there says `in burn-in`: 302 merged implementer PRs since 10-12, the Fit's counted merged Pulls `slow-high` 53, `smol-high` 5, `task-high` 2 (burn-in needs 20 each); a Ruling for 55 of the 302, a features row for 91.");

process.stdout.write(`${out.join("\n")}\n`);
