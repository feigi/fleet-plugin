#!/usr/bin/env node
// Derivation script for issue #4571: does any group of tickets pay for a dearer implementer Cell?
//
// Run from the repository root (or anywhere; paths resolve from this file):
//   node docs/research/dearer-cell-by-difficulty-derive.mjs [--perms N] [--boot N] [--seed S] [--groups]
//   --perms N   label permutations for the group-search nulls and the distribution test (default 2000)
//   --boot N    bootstrap resamples for the quantile and interaction ranges (default 2000)
//   --seed S    seed for folds, permutations and bootstraps (default 20261208)
//   --groups    also print every examined group (default: the top of each list)
// Stdout is markdown. Zero dependencies beyond the repo's own modules; Node >= 18.
//
// Every Cell figure comes from the Router's own modules, imported from this checkout (plugin/scripts/):
// `attribute`, `bootUnit`, `bootstrapDiffCI`, `compareCells`, `parseFeatures`, `mulberry32` (pull-attribution.mjs),
// `parseTsv`, `isImplementer` (member-outcomes.mjs), `parseTierOutcomes` (tier-outcomes.mjs) and `MIN_N`
// (ticket-router.mjs). What the script adds is arithmetic the Router does not do: the thirds, the rank statistics,
// the ridge score, the weighted quantiles, the group enumeration and the permutation nulls.
// Strata: a comparison is made within `stratum(u)` = the Router's stretch (Monday of the run_date's week/version
// count) joined with the draw set K of `exploration_draw` (`k/K`): inside one it the Cell was a uniform draw.

import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "../..");
const S = path.join(ROOT, "plugin/scripts");
const { attribute, generations, tally, parseFeatures, bootUnit, bootstrapDiffCI, compareCells, mulberry32 } = await import(`${S}/pull-attribution.mjs`);
const { parseTsv, isImplementer } = await import(`${S}/member-outcomes.mjs`);
const { parseTierOutcomes } = await import(`${S}/tier-outcomes.mjs`);
const { MIN_N } = await import(`${S}/ticket-router.mjs`);

// ------------------------------------------------------------------ flags
const flags = { perms: 2000, boot: 2000, seed: 20261208, groups: false };
{
  const argv = process.argv.slice(2);
  const die = (m) => { process.stderr.write(`dearer-cell-by-difficulty-derive: ${m}\n`); process.exit(1); };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i], v = () => (i + 1 < argv.length ? Number(argv[++i]) : die(`${a} needs a value`));
    if (a === "--perms") flags.perms = v();
    else if (a === "--boot") flags.boot = v();
    else if (a === "--seed") flags.seed = v();
    else if (a === "--groups") flags.groups = true;
    else die(`unknown flag ${a}`);
  }
}

// ------------------------------------------------------------------ helpers
const out = [];
const P = (s = "") => out.push(s);
const f1 = (x) => (x === null || x === undefined || Number.isNaN(x) ? "-" : x.toFixed(1));
const f2 = (x) => (x === null || x === undefined || Number.isNaN(x) ? "-" : x.toFixed(2));
const sgn2 = (x) => (x === null || x === undefined || Number.isNaN(x) ? "-" : (x >= 0 ? "+" : "") + x.toFixed(2));
const sgn1 = (x) => (x === null || x === undefined || Number.isNaN(x) ? "-" : (x >= 0 ? "+" : "") + x.toFixed(1));
const rng = (c, d = 2) => (c === null || c === undefined ? "n/a" : `[${c[0].toFixed(d)}, ${c[1].toFixed(d)}]`);
const star = (c) => (c === null || c === undefined ? "" : c[0] > 0 || c[1] < 0 ? " *" : "");
const sum = (xs) => xs.reduce((a, b) => a + b, 0);
const mean = (xs) => (xs.length ? sum(xs) / xs.length : NaN);
const sd = (xs) => { const m = mean(xs); return Math.sqrt(sum(xs.map((x) => (x - m) ** 2)) / (xs.length - 1)); };
const sortedNum = (xs) => [...xs].sort((a, b) => a - b);
const quantile = (sorted, q) => { const k = (sorted.length - 1) * q, f = Math.floor(k), c = Math.min(f + 1, sorted.length - 1); return sorted[f] + (sorted[c] - sorted[f]) * (k - f); };
const median = (xs) => quantile(sortedNum(xs), 0.5);
const num = (x) => (x === "" || x === null || x === undefined ? 0 : Number(x));
const git = (...a) => spawnSync("git", ["-C", ROOT, ...a], { encoding: "utf8" }).stdout.trim();

function ranks(xs) { // average ranks, 1-based
  const idx = xs.map((x, i) => [x, i]).sort((a, b) => a[0] - b[0]);
  const r = new Array(xs.length);
  for (let i = 0; i < idx.length;) {
    let j = i;
    while (j + 1 < idx.length && idx[j + 1][0] === idx[i][0]) j++;
    for (let k = i; k <= j; k++) r[idx[k][1]] = (i + j) / 2 + 1;
    i = j + 1;
  }
  return r;
}
function pearson(a, b) {
  const ma = mean(a), mb = mean(b);
  let sab = 0, saa = 0, sbb = 0;
  for (let i = 0; i < a.length; i++) { sab += (a[i] - ma) * (b[i] - mb); saa += (a[i] - ma) ** 2; sbb += (b[i] - mb) ** 2; }
  return sab / Math.sqrt(saa * sbb);
}
const spearman = (a, b) => pearson(ranks(a), ranks(b));
/** P(score of a positive > score of a negative), ties half. */
function auc(score, positive) {
  const r = ranks(score);
  const np = positive.filter(Boolean).length, nn = positive.length - np;
  if (!np || !nn) return NaN;
  let rp = 0;
  positive.forEach((p, i) => { if (p) rp += r[i]; });
  return (rp - (np * (np + 1)) / 2) / (np * nn);
}

// ------------------------------------------------------------------ data
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");
const features = parseFeatures(read("docs/metrics/ticket-features.tsv"));
const members = parseTsv(read("docs/metrics/member-outcomes.tsv"));
const verdicts = parseTierOutcomes(read("docs/metrics/tier-outcomes.tsv"));
const WINDOW = "2026-10-03";
const LAST_UNIFORM = "2026-10-31";
const all = attribute({ features, members, tiers: verdicts, windowStart: WINDOW });
const fitUnits = all.filter((u) => u.pull.exploration_draw !== "" || u.pull.sizing_src === "rule"); // ticket-router.mjs fitPulls
const order = generations(all);
const tallies = tally(fitUnits, order);
const counted = all.filter((u) => u.status === "counted");
const countedMerged = counted.filter((u) => u.merged);
const pop = countedMerged.filter((u) => u.pull.run_date <= LAST_UNIFORM); // the ticket's population
const CELLS = ["slow-high", "task-high", "smol-high"]; // dearest model first: opus-5-5 $4/$20, sonnet-5-5 $2/$10, haiku $1/$5 per Mtok (pricing.json)
const PAIRS = [["slow-high", "task-high"], ["slow-high", "smol-high"], ["task-high", "smol-high"]]; // [dearer, cheaper]
const Kof = (u) => (u.pull.exploration_draw === "" ? null : Number(u.pull.exploration_draw.split("/")[1]));
const stratumOf = (u) => `${u.stretch}|K${Kof(u)}`;
const implRows = (u) => u.rows.filter((r) => /implementer/.test(r.subagentType) || r.role === "implementer");
const firstImpl = (u) => { const im = implRows(u); return im.find((r) => r.agent === u.pull.agent || r.member === u.pull.agent) ?? im[0] ?? null; };
const implCost = (u) => sum(implRows(u).map((r) => num(r.cost)));
const after = (u) => u.spend - implCost(u);
const turns1 = (u) => Number(firstImpl(u).turns);
const failed = (u) => u.falseClaims > 0;
/** A unit for the Router's comparison functions, its stretch replaced by the stratum in which the draw was uniform. */
const asUnit = (u, over = {}) => ({ ...u, stretch: stratumOf(u), ...over });
const byCell = (xs, c) => xs.filter((u) => u.cell === c);

// ================================================================== report
P("# dearer-cell-by-difficulty derive output");
P();
P(`Repository HEAD ${git("rev-parse", "--short", "HEAD")}; window start ${WINDOW}; ${all.length} Pulls in the window, ${fitUnits.length} in the Fit's set (ticket-router.mjs fitPulls), ${counted.length} counted, ${countedMerged.length} counted and merged; seed ${flags.seed}; perms ${flags.perms}; boot ${flags.boot}.`);
P(`Population: counted merged Pulls with run_date <= ${LAST_UNIFORM} (${pop.length}); draw sets K of their recorded exploration_draw: ${[...new Set(pop.map(Kof))].sort().map((k) => `K=${k} ${pop.filter((u) => Kof(u) === k).length}`).join(", ")}; generations: ${[...new Set(pop.map((u) => `${u.cell} ${u.generation}`))].sort().map((g) => `${g} ${pop.filter((u) => `${u.cell} ${u.generation}` === g).length}`).join(", ")}.`);
P();

// ------------------------------------------------------------------ 0. Pull set
P("## 0. The Pull set");
P();
P("Counted Pulls by Cell and date, all generations (merged / counted):");
P();
P("| Cell | run_date <= 2026-10-31 | after |");
P("|---|---|---|");
for (const c of [...new Set(counted.map((u) => u.cell))].sort()) {
  const m = (xs) => `${xs.filter((u) => u.merged).length} / ${xs.length}`;
  P(`| ${c} | ${m(counted.filter((u) => u.cell === c && u.pull.run_date <= LAST_UNIFORM))} | ${m(counted.filter((u) => u.cell === c && u.pull.run_date > LAST_UNIFORM))} |`);
}
P();
P(`Counted merged Pulls after ${LAST_UNIFORM} by draw: ${[...new Set(countedMerged.filter((u) => u.pull.run_date > LAST_UNIFORM).map((u) => u.pull.exploration_draw === "" ? "(no draw)" : `K=${Kof(u)}`))].sort().map((k) => `${k} ${countedMerged.filter((u) => u.pull.run_date > LAST_UNIFORM && (u.pull.exploration_draw === "" ? "(no draw)" : `K=${Kof(u)}`) === k).length}`).join(", ")}.`);
P(`Pulls in the population whose first implementer row is missing: ${pop.filter((u) => !firstImpl(u)).length}; whose \`turns\` is blank: ${pop.filter((u) => firstImpl(u) && firstImpl(u).turns === "").length}; Pulls with more than one implementer row: ${pop.filter((u) => implRows(u).length > 1).length}; first implementer row not the one named by pull.agent: ${pop.filter((u) => firstImpl(u) && !(firstImpl(u).agent === u.pull.agent || firstImpl(u).member === u.pull.agent)).length}.`);
P(`Pulls whose fail rate by the Router's measure (falseClaims per claim) differs from "falseClaims > 0" per Pull: claims != 1 on ${pop.filter((u) => u.claims !== 1).length}, falseClaims > 1 on ${pop.filter((u) => u.falseClaims > 1).length}.`);

// ------------------------------------------------------------------ 1. the ticket's table
P();
P("## 1. The ticket's table, re-derived");
P();
P("Thirds within each Cell by the turns of the first implementer dispatch, ascending (stable sort in file order); sizes floor(n/3), floor(n/3), the rest. \"After\" = Spend less the Pull's implementer rows; every figure a mean per merged PR; fail % = share with falseClaims > 0.");
P();
P("| Cell | Third | Pulls | turns | Fail % | Implementer $ | After $ | Total $ | Work min |");
P("|---|---|---|---|---|---|---|---|---|");
const ticketThird = new Map(); // unit -> 0|1|2
const tableFig = [];
for (const c of CELLS) {
  const us = byCell(pop, c).map((u) => ({ u, t: turns1(u) })).sort((a, b) => a.t - b.t);
  const k = Math.floor(us.length / 3);
  [us.slice(0, k), us.slice(k, 2 * k), us.slice(2 * k)].forEach((th, i) => {
    th.forEach((x) => ticketThird.set(x.u, i));
    const U = th.map((x) => x.u);
    tableFig.push([U.length, (100 * mean(U.map((u) => (failed(u) ? 1 : 0)))).toFixed(0), f2(mean(U.map(implCost))), f2(mean(U.map(after))), f2(mean(U.map((u) => u.spend))), (mean(U.map((u) => u.workS)) / 60).toFixed(0)].map(String));
    P(`| \`${c}\` | ${["easy", "mid", "hard"][i]} | ${U.length} | ${th[0].t}-${th.at(-1).t} | ${(100 * mean(U.map((u) => (failed(u) ? 1 : 0)))).toFixed(0)} (${U.filter(failed).length}/${U.length}) | ${f2(mean(U.map(implCost)))} | ${f2(mean(U.map(after)))} | ${f2(mean(U.map((u) => u.spend)))} | ${(mean(U.map((u) => u.workS)) / 60).toFixed(0)} |`);
  });
}
{
  // the ticket's table as printed at charting: Pulls, fail %, implementer $, after $, total $, work min
  const TICKET = [[37, 5, "1.30", "5.24", "6.54", 93], [37, 14, "2.81", "8.40", "11.22", 131], [39, 33, "10.23", "13.11", "23.33", 149],
    [37, 5, "0.38", "4.27", "4.65", 80], [37, 27, "1.25", "8.68", "9.92", 135], [37, 46, "3.98", "12.19", "16.17", 133],
    [17, 29, "0.71", "6.00", "6.72", 81], [17, 76, "1.52", "10.23", "11.75", 103], [19, 89, "1.97", "13.14", "15.11", 149]].map((r) => r.map(String));
  const cols = ["Pulls", "fail %", "implementer $", "after $", "total $", "work min"], diffs = [];
  TICKET.forEach((row, i) => row.forEach((v, j) => { if (v !== tableFig[i][j]) diffs.push(`${CELLS[Math.floor(i / 3)]} ${["easy", "mid", "hard"][i % 3]} ${cols[j]}: ticket ${v}, here ${tableFig[i][j]}`); }));
  P();
  P(`Figures of the ticket's table (9 rows x 6 columns = ${TICKET.length * 6}) that this run reproduces to the printed digits: ${TICKET.length * 6 - diffs.length}; differing: ${diffs.join("; ") || "none"}.`);
}
P();
{
  const tied = [];
  for (const c of CELLS) {
    const us = byCell(pop, c).map((u) => turns1(u)).sort((a, b) => a - b);
    const k = Math.floor(us.length / 3);
    for (const cut of [k, 2 * k]) if (us[cut - 1] === us[cut]) tied.push(`${c}: turns ${us[cut]} sits on the cut after ${cut} Pulls (${us.filter((t) => t === us[cut]).length} Pulls have it)`);
  }
  P(`Thirds cut through a tie in turns: ${tied.join("; ") || "none"}.`);
}
P();
P("Turns of the first implementer dispatch by Cell (draws are uniform within a stratum, so the tickets are alike in distribution, and these differences are the Cell's own):");
P();
P("| Cell | n | turns median | p25 | p75 | p90 | implementer $ mean | after $ mean |");
P("|---|---|---|---|---|---|---|---|");
for (const c of CELLS) {
  const t = sortedNum(byCell(pop, c).map(turns1));
  P(`| \`${c}\` | ${t.length} | ${f1(quantile(t, 0.5))} | ${f1(quantile(t, 0.25))} | ${f1(quantile(t, 0.75))} | ${f1(quantile(t, 0.9))} | ${f2(mean(byCell(pop, c).map(implCost)))} | ${f2(mean(byCell(pop, c).map(after)))} |`);
}

// predictors
P();
P("### 1.1 Predictors within each Cell");
P();
P("Spearman rho against after-implementer Spend and AUC for a failed first review (falseClaims > 0; AUC is the chance a failed Pull's value is the larger), per Cell, over the population above.");
P();
const PRED = [["brief_chars", (u) => Number(u.pull.brief_chars)], ["criteria", (u) => Number(u.pull.criteria)], ["paths", (u) => Number(u.pull.paths)], ["xrefs", (u) => Number(u.pull.xrefs)], ["age_days", (u) => Number(u.pull.age_days)], ["comments", (u) => Number(u.pull.comments)], ["test_paths", (u) => Number(u.pull.test_paths)], ["first-impl turns", turns1]];
P(`| input | ${CELLS.map((c) => `\`${c}\` rho / AUC`).join(" | ")} |`);
P("|---|---|---|---|");
const predFig = {};
for (const [name, get] of PRED) {
  const cellsFig = CELLS.map((c) => {
    const us = byCell(pop, c);
    const rho = spearman(us.map(get), us.map(after)), a = auc(us.map(get), us.map(failed));
    (predFig[name] ??= []).push({ rho, a });
    return `${rho.toFixed(2)} / ${a.toFixed(2)}`;
  });
  P(`| ${name} | ${cellsFig.join(" | ")} |`);
}
P();
{
  const five = ["brief_chars", "paths", "xrefs", "criteria", "age_days"];
  const scope = (idx) => {
    const rhos = five.flatMap((n) => idx.map((i) => predFig[n][i].rho)), aucs = five.flatMap((n) => idx.map((i) => predFig[n][i].a));
    const tr = idx.map((i) => predFig["first-impl turns"][i]);
    return `the five inputs the ticket names (brief_chars, paths, xrefs, criteria, age_days): rho ${Math.min(...rhos).toFixed(2)} to ${Math.max(...rhos).toFixed(2)}, AUC ${Math.min(...aucs).toFixed(2)} to ${Math.max(...aucs).toFixed(2)} over ${rhos.length} Cell-input pairs; first-implementer turns: rho ${Math.min(...tr.map((x) => x.rho)).toFixed(2)} to ${Math.max(...tr.map((x) => x.rho)).toFixed(2)}, AUC ${Math.min(...tr.map((x) => x.a)).toFixed(2)} to ${Math.max(...tr.map((x) => x.a)).toFixed(2)}`;
  };
  P(`Over \`slow-high\` and \`task-high\`: ${scope([0, 1])}. Over all three Cells: ${scope([0, 1, 2])}. The ticket gives 0.20-0.52 and 0.48-0.67 for the inputs and 0.73-0.79 and 0.78-0.79 for turns. (Ranks are averaged over ties; the AUC counts a tie as half.)`);
}

// fix dispatch
const kindOfRow = (r) => {
  if (isImplementer(r.member) || /implementer/.test(r.subagentType) || r.role === "implementer") return "implementer";
  const root = String(r.agent).split("/")[0];
  if (/^fix-/.test(root) || r.subagentType === "fleet-fix-applier") return "fix-applier";
  if (/^finisher/.test(root) || r.subagentType === "fleet-finisher") return "finisher";
  if (/^review-/.test(root) || /^fleet-review-/.test(r.subagentType)) return "review";
  return "other";
};
P();
{
  const hasFix = (u) => u.rows.some((r) => /^fix-/.test(String(r.agent).split("/")[0]) || r.subagentType === "fleet-fix-applier");
  const no = countedMerged.filter((u) => !hasFix(u));
  P(`Counted merged Pulls with a fix-applier dispatch (a member rooted at \`fix-\` or of subagent type fleet-fix-applier): ${countedMerged.filter(hasFix).length} of ${countedMerged.length}; without: ${no.map((u) => `ticket ${u.pull.ticket} ${u.cell} (${u.pull.run_date})`).join(", ") || "none"}.`);
}

// ticket thirds, cross-Cell
P();
P("### 1.2 The Cells compared inside the ticket's thirds");
P();
P("Thirds are cut inside each Cell (above), so a third of one Cell is not the same set of tickets as the same-named third of another. Spend per merged PR, dearer minus cheaper, with the Router's `bootstrapDiffCI` range (stratified by stratum; a * excludes 0):");
P();
P("| third | pair | n dearer / cheaper | $ dearer | $ cheaper | gap [range] | fail dearer | fail cheaper |");
P("|---|---|---|---|---|---|---|---|");
function cmpRow(label, pair, dUs, cUs, { seed = 1 } = {}) {
  const [a, b] = [dUs.map((u) => asUnit(u)), cUs.map((u) => asUnit(u))];
  const m = compareCells(a, b);
  const r = bootstrapDiffCI(a.map((u) => bootUnit(u, "usd")), b.map((u) => bootUnit(u, "usd")), { seed });
  return { m, r, line: `| ${label} | \`${pair[0]}\` - \`${pair[1]}\` | ${m.cell.n} / ${m.base.n} | ${f2(m.cell.usd_per_merged)} | ${f2(m.base.usd_per_merged)} | ${m.cell.usd_per_merged === null || m.base.usd_per_merged === null ? "-" : sgn2(m.cell.usd_per_merged - m.base.usd_per_merged)} ${rng(r)}${star(r)} | ${m.cell.failed}/${m.cell.claims} | ${m.base.failed}/${m.base.claims} |` };
}
for (const pair of PAIRS.slice(0, 2)) {
  for (const t of [0, 1, 2]) {
    const sel = (c) => byCell(pop, c).filter((u) => ticketThird.get(u) === t);
    P(cmpRow(["easy", "mid", "hard"][t], pair, sel(pair[0]), sel(pair[1])).line);
  }
}
P();
P("Run again on the Fit's own Cell comparison (the whole population per pair, no thirds; `raw` is the plain mean per Pull, `pooled` the Router's figure over strata):");
P();
P("| pair | n dearer / cheaper | raw $ dearer | raw $ cheaper | pooled $ dearer | pooled $ cheaper | pooled gap [range] | fail dearer | fail cheaper |");
P("|---|---|---|---|---|---|---|---|---|");
const WHOLE = {};
for (const pair of PAIRS) {
  const row = cmpRow("all", pair, byCell(pop, pair[0]), byCell(pop, pair[1]));
  WHOLE[pair.join("/")] = row;
  const [a, b] = [byCell(pop, pair[0]), byCell(pop, pair[1])];
  const cut = row.line.split(" | ");
  P(`| \`${pair[0]}\` - \`${pair[1]}\` | ${row.m.cell.n} / ${row.m.base.n} | ${f2(mean(a.map((u) => u.spend)))} | ${f2(mean(b.map((u) => u.spend)))} | ${cut.slice(3).join(" | ")}`);
}

// ================================================================== 2. dispatch-time difficulty
P();
P("## 2. Thirds by a difficulty score fitted on dispatch-time inputs only");
P();
P("Inputs read from the features row at dispatch: log(1+x) of brief_chars, criteria, comments, age_days, paths, test_paths, xrefs; `kind` (bug / enhancement / documentation against none) and parent present. (named_paths, named_lines, dirs, sizing_pre, router_usd, assignment_prob and plugin_version are blank on every Pull of the population; `objective` is blank on most.) Nothing that happens after the dispatch (turns, Spend, a Ruling, the Cell's behaviour) is an input.");
P();
P("The score is a ridge regression pooled over the three Cells, with the Cell and the draw set K as unpenalised terms (so the input coefficients are net of the Cell) and the target below. Its penalty is chosen by leave-one-out inside each training fold. The score of a Pull is the inputs' part of the prediction (Cell and K terms left out), made by models that did not see it: 5-fold, repeated 20 times with fresh folds, the repeats averaged. Thirds are cut on the pooled score (tertiles of the 277 Pulls), so a Pull's third does not depend on its Cell.");

function solve(A, b) { // Gauss-Jordan with partial pivoting; A is p x p (array of arrays), b length p
  const p = b.length, M = A.map((row, i) => [...row, b[i]]);
  for (let c = 0; c < p; c++) {
    let piv = c;
    for (let r = c + 1; r < p; r++) if (Math.abs(M[r][c]) > Math.abs(M[piv][c])) piv = r;
    [M[c], M[piv]] = [M[piv], M[c]];
    const d = M[c][c];
    for (let j = c; j <= p; j++) M[c][j] /= d;
    for (let r = 0; r < p; r++) if (r !== c && M[r][c] !== 0) { const f = M[r][c]; for (let j = c; j <= p; j++) M[r][j] -= f * M[c][j]; }
  }
  return M.map((row) => row[p]);
}
const LOGS = ["brief_chars", "criteria", "comments", "age_days", "paths", "test_paths", "xrefs"];
const inputVec = (u) => [...LOGS.map((n) => Math.log1p(Number(u.pull[n]))), ...["bug", "enhancement", "documentation"].map((k) => (u.pull.kind === k ? 1 : 0)), u.pull.parent !== "" ? 1 : 0];
const INPUT_NAMES = [...LOGS.map((n) => `log1p(${n})`), "kind=bug", "kind=enhancement", "kind=documentation", "parent"];
const nuisanceVec = (u) => [1, u.cell === "slow-high" ? 1 : 0, u.cell === "task-high" ? 1 : 0, Kof(u) === 2 ? 1 : 0]; // intercept, Cell, K: unpenalised
const POP = [...CELLS.flatMap((c) => byCell(pop, c))];
const X = POP.map(inputVec), Z = POP.map(nuisanceVec);
const nIn = X[0].length, nNu = Z[0].length;

/** Ridge on [nuisance | standardised inputs]; returns the inputs' coefficient vector (raw scale) for rows `tr`. */
function ridgeFit(tr, y, lambdas) {
  const mu = Array.from({ length: nIn }, (_, j) => mean(tr.map((i) => X[i][j])));
  const sg = Array.from({ length: nIn }, (_, j) => Math.sqrt(mean(tr.map((i) => (X[i][j] - mu[j]) ** 2))) || 1);
  const row = (i) => [...Z[i], ...X[i].map((x, j) => (x - mu[j]) / sg[j])];
  const D = tr.map(row), p = nNu + nIn;
  const XtX = Array.from({ length: p }, () => new Array(p).fill(0)), Xty = new Array(p).fill(0);
  D.forEach((r, k) => { for (let a = 0; a < p; a++) { Xty[a] += r[a] * y[tr[k]]; for (let b = 0; b < p; b++) XtX[a][b] += r[a] * r[b]; } });
  const solveFor = (lam) => { const A = XtX.map((r, a) => r.map((v, b) => v + (a === b && a >= nNu ? lam : 0))); return A; };
  let best = null;
  for (const lam of lambdas) { // leave-one-out error via the hat matrix
    const A = solveFor(lam), beta = solve(A, Xty);
    const Ainv = A.map((_, c) => solve(A, A.map((__, r) => (r === c ? 1 : 0)))); // columns of the inverse
    let err = 0;
    D.forEach((r, k) => {
      let h = 0, fit = 0;
      for (let a = 0; a < p; a++) { fit += r[a] * beta[a]; let t = 0; for (let b = 0; b < p; b++) t += Ainv[a][b] * r[b]; h += r[a] * t; }
      err += ((y[tr[k]] - fit) / (1 - h)) ** 2;
    });
    if (best === null || err < best.err) best = { lam, err, beta };
  }
  const coef = best.beta.slice(nNu).map((b, j) => b / sg[j]);
  return { coef, lam: best.lam };
}
const LAMBDAS = [0.1, 1, 3, 10, 30, 100, 300, 1000];
function crossFit(y, { folds = 5, repeats = 20, seed = flags.seed } = {}) {
  const n = POP.length, score = new Float64Array(n), lams = [];
  const rand = mulberry32(seed);
  for (let rep = 0; rep < repeats; rep++) {
    const perm = Array.from({ length: n }, (_, i) => i);
    for (let i = n - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [perm[i], perm[j]] = [perm[j], perm[i]]; }
    const fold = new Array(n);
    perm.forEach((i, k) => { fold[i] = k % folds; });
    for (let f = 0; f < folds; f++) {
      const tr = [], te = [];
      for (let i = 0; i < n; i++) (fold[i] === f ? te : tr).push(i);
      const { coef, lam } = ridgeFit(tr, y, LAMBDAS);
      lams.push(lam);
      for (const i of te) score[i] += X[i].reduce((s, x, j) => s + x * coef[j], 0) / repeats;
    }
  }
  return { score: Array.from(score), lams };
}
const tertileCuts = (xs) => { const s = sortedNum(xs); return [quantile(s, 1 / 3), quantile(s, 2 / 3)]; };
const thirdOf = (cuts) => (x) => (x <= cuts[0] ? 0 : x <= cuts[1] ? 1 : 2);
const TARGETS = [
  ["log Spend", (u) => Math.log(u.spend)],
  ["log after-implementer Spend", (u) => Math.log(after(u))],
  ["first review failed (0/1)", (u) => (failed(u) ? 1 : 0)],
];
const fits = {};
P();
P("### 2.1 The score");
P();
P("| target | penalties chosen (median, over 100 fits) | held-out Spearman with Spend | with after-impl Spend | AUC for a failed first review | Spearman, within `slow-high` / `task-high` / `smol-high`, Spend |");
P("|---|---|---|---|---|---|");
for (const [name, get] of TARGETS) {
  const y = POP.map(get);
  const cf = crossFit(y);
  fits[name] = cf;
  const within = CELLS.map((c) => { const ix = POP.map((u, i) => (u.cell === c ? i : -1)).filter((i) => i >= 0); return spearman(ix.map((i) => cf.score[i]), ix.map((i) => POP[i].spend)).toFixed(2); });
  P(`| ${name} | ${median(cf.lams)} | ${spearman(cf.score, POP.map((u) => u.spend)).toFixed(2)} | ${spearman(cf.score, POP.map(after)).toFixed(2)} | ${auc(cf.score, POP.map(failed)).toFixed(2)} | ${within.join(" / ")} |`);
}
P();
P("For scale, the same statistics for the first implementer dispatch's turns (known only after the dispatch), pooled over the Cells: Spearman with Spend " + spearman(POP.map(turns1), POP.map((u) => u.spend)).toFixed(2) + ", with after-impl Spend " + spearman(POP.map(turns1), POP.map(after)).toFixed(2) + ", AUC " + auc(POP.map(turns1), POP.map(failed)).toFixed(2) + ".");
{
  // fitted on everything, to read the coefficients (not used for scoring)
  const y = POP.map(TARGETS[0][1]);
  const { coef, lam } = ridgeFit(POP.map((_, i) => i), y, LAMBDAS);
  const sdX = INPUT_NAMES.map((_, j) => Math.sqrt(mean(X.map((r) => (r[j] - mean(X.map((q) => q[j]))) ** 2))));
  P();
  P(`Coefficients of the log-Spend fit on all ${POP.length} Pulls, in-sample, only to show which inputs carry it (penalty ${lam}; per one sd of the input): ${INPUT_NAMES.map((nm, j) => `${nm} ${sgn2(coef[j] * sdX[j])}`).join(", ")}.`);
}

// balance
function thirdsTable(target) {
  const cf = fits[target];
  const cuts = tertileCuts(cf.score);
  const third = new Map(POP.map((u, i) => [u, thirdOf(cuts)(cf.score[i])]));
  return { third, cuts };
}
const primary = TARGETS[0][0];
const RANKED_TARGET = primary;
{
  const { third, cuts } = thirdsTable(primary);
  P();
  P(`### 2.2 Cells inside thirds of the score (target: ${primary})`);
  P();
  P(`Cut points on the score: ${cuts.map((c) => c.toFixed(3)).join(", ")}. Pulls per Cell per third (the draw is independent of the inputs, so these should be about even):`);
  P();
  P("| third | " + CELLS.map((c) => `\`${c}\``).join(" | ") + " | mean first-impl turns (all Cells) | mean Spend (all Cells) | fail % (all Cells) |");
  P("|---|---|---|---|---|---|---|");
  for (const t of [0, 1, 2]) {
    const us = POP.filter((u) => third.get(u) === t);
    P(`| ${["easy", "mid", "hard"][t]} | ${CELLS.map((c) => byCell(us, c).length).join(" | ")} | ${f1(mean(us.map(turns1)))} | ${f2(mean(us.map((u) => u.spend)))} | ${(100 * mean(us.map((u) => (failed(u) ? 1 : 0)))).toFixed(0)} |`);
  }
  P();
  P("Spend per merged PR, dearer minus cheaper, inside each third (Router's `compareCells` figures and `bootstrapDiffCI` range, strata as above; fail = false claims per claim, Router's measure, with the gap in points and its range):");
  P();
  P("| third | pair | n dearer / cheaper | $ dearer | $ cheaper | $ gap [range] | fail dearer | fail cheaper | fail gap pts [range] |");
  P("|---|---|---|---|---|---|---|---|---|");
  for (const pair of PAIRS) {
    for (const t of [0, 1, 2]) {
      const sel = (c) => byCell(POP, c).filter((u) => third.get(u) === t);
      const a = sel(pair[0]).map((u) => asUnit(u)), b = sel(pair[1]).map((u) => asUnit(u));
      const m = compareCells(a, b), r = m.range("usd"), rf = m.range("fail");
      const fd = m.cell.fail_rate, fc = m.base.fail_rate;
      P(`| ${["easy", "mid", "hard"][t]} | \`${pair[0]}\` - \`${pair[1]}\` | ${m.cell.n} / ${m.base.n} | ${f2(m.cell.usd_per_merged)} | ${f2(m.base.usd_per_merged)} | ${sgn2(m.cell.usd_per_merged - m.base.usd_per_merged)} ${rng(r)}${star(r)} | ${m.cell.failed}/${m.cell.claims} (${f1(100 * fd)}%) | ${m.base.failed}/${m.base.claims} (${f1(100 * fc)}%) | ${sgn1(100 * (fd - fc))} ${rng(rf, 1)}${star(rf)} |`);
    }
  }
  P();
  // interaction: hard minus easy gap, stratified bootstrap
  P("Does the gap change with difficulty? (gap in the hard third) - (gap in the easy third), plain mean Spend per Pull, bootstrap 95% range resampling Pulls within Cell x third x stratum:");
  P();
  P("| pair | gap easy | gap mid | gap hard | hard - easy [range] |");
  P("|---|---|---|---|---|");
  const interactions = {};
  for (const pair of PAIRS) {
    const cellsel = (c, t) => byCell(POP, c).filter((u) => third.get(u) === t);
    const gap = (t, samp) => mean(samp(cellsel(pair[0], t))) - mean(samp(cellsel(pair[1], t)));
    const id = (xs) => xs.map((u) => u.spend);
    const point = [0, 1, 2].map((t) => gap(t, id));
    const rand = mulberry32(flags.seed + 11);
    const cellBy = new Map();
    for (const c of pair) for (const t of [0, 1, 2]) {
      const groups = new Map();
      for (const u of cellsel(c, t)) (groups.get(stratumOf(u)) ?? groups.set(stratumOf(u), []).get(stratumOf(u))).push(u);
      cellBy.set(`${c}|${t}`, [...groups.values()]);
    }
    const draws = [];
    for (let it = 0; it < flags.boot; it++) {
      const gt = [0, 1, 2].map((t) => {
        const m = pair.map((c) => mean(cellBy.get(`${c}|${t}`).flatMap((g) => g.map(() => g[Math.floor(rand() * g.length)].spend))));
        return m[0] - m[1];
      });
      draws.push(gt[2] - gt[0]);
    }
    draws.sort((a, b) => a - b);
    const ci = [draws[Math.floor(0.025 * (draws.length - 1))], draws[Math.ceil(0.975 * (draws.length - 1))]];
    interactions[pair.join("/")] = { point, ci };
    P(`| \`${pair[0]}\` - \`${pair[1]}\` | ${sgn2(point[0])} | ${sgn2(point[1])} | ${sgn2(point[2])} | ${sgn2(point[2] - point[0])} ${rng(ci)}${star(ci)} |`);
  }
}

{
  const { third } = thirdsTable(primary);
  const sc = new Map(POP.map((u, i) => [u, fits[primary].score[i]]));
  P();
  P("### 2.2.1 Do the ticket's thirds pick the same tickets on both Cells?");
  P();
  const ticketsOf = (f) => [...new Set(all.filter(f).map((u) => u.pull.ticket))];
  const nonExcluded = (t) => all.filter((u) => u.pull.ticket === t && u.status !== "excluded");
  const twoCells = ticketsOf(() => true).filter((t) => new Set(all.filter((u) => u.pull.ticket === t && u.status === "counted").map((u) => u.cell)).size > 1);
  P(`The record cannot say. Of ${ticketsOf(() => true).length} tickets in the window, ${ticketsOf(() => true).filter((t) => all.filter((u) => u.pull.ticket === t).length > 1).length} has more than one Pull (of which ${ticketsOf(() => true).filter((t) => nonExcluded(t).length > 1).length} has more than one non-excluded Pull) and ${twoCells.length} has counted Pulls on two Cells, so no ticket is seen under both. What it can say is whether the Pulls in the ticket's thirds look alike on dispatch-time inputs across Cells: by the draw the Cells hold the same tickets in distribution, so if the turns sort picked the same tickets on both Cells, the mean dispatch-time score (higher = predicted dearer) of each third would agree between Cells.`);
  P();
  P("| ticket-third (by turns, within Cell) | `slow-high` mean score (n) | `task-high` mean score (n) | `smol-high` mean score (n) |");
  P("|---|---|---|---|");
  for (const t of [0, 1, 2]) P(`| ${["easy", "mid", "hard"][t]} | ${CELLS.map((c) => { const us = byCell(POP, c).filter((u) => ticketThird.get(u) === t); return `${mean(us.map((u) => sc.get(u))).toFixed(3)} (${us.length})`; }).join(" | ")} |`);
  P(`| all | ${CELLS.map((c) => `${mean(byCell(POP, c).map((u) => sc.get(u))).toFixed(3)} (${byCell(POP, c).length})`).join(" | ")} |`);
  P();
  P("Spearman correlation of the first-implementer turns with the dispatch-time score, within Cell: " + CELLS.map((c) => `\`${c}\` ${spearman(byCell(POP, c).map(turns1), byCell(POP, c).map((u) => sc.get(u))).toFixed(2)}`).join(", ") + ".");
  P();
  P("Mean turns of the first implementer dispatch, implementer $ and after-implementer $ per Pull inside each third of the score (the same tickets in distribution, so a difference is the Cell's):");
  P();
  P("| score third | `slow-high` turns (n) | `task-high` turns (n) | `smol-high` turns (n) | implementer $: slow / task / smol | after-implementer $: slow / task / smol |");
  P("|---|---|---|---|---|---|");
  for (const t of [0, 1, 2]) {
    const g = (c) => byCell(POP, c).filter((u) => third.get(u) === t);
    P(`| ${["easy", "mid", "hard"][t]} | ${CELLS.map((c) => `${f1(mean(g(c).map(turns1)))} (${g(c).length})`).join(" | ")} | ${CELLS.map((c) => f2(mean(g(c).map(implCost)))).join(" / ")} | ${CELLS.map((c) => f2(mean(g(c).map(after)))).join(" / ")} |`);
  }
}
P();
P("### 2.3 The same, other targets and other cut");
P();
P("Spend per merged PR gap (`slow-high` - `task-high`) inside thirds of the score, by target of the score, and by a score cut into thirds of the leave-in-sample (not cross-fitted) fit for contrast. `*` excludes 0.");
P();
P("| score | third | n slow / task | $ slow | $ task | gap [range] | fail slow | fail task |");
P("|---|---|---|---|---|---|---|---|");
for (const [name] of TARGETS.slice(1)) {
  const { third } = thirdsTable(name);
  for (const t of [0, 1, 2]) {
    const sel = (c) => byCell(POP, c).filter((u) => third.get(u) === t);
    const a = sel("slow-high").map((u) => asUnit(u)), b = sel("task-high").map((u) => asUnit(u));
    const m = compareCells(a, b), r = m.range("usd");
    P(`| ${name} | ${["easy", "mid", "hard"][t]} | ${m.cell.n} / ${m.base.n} | ${f2(m.cell.usd_per_merged)} | ${f2(m.base.usd_per_merged)} | ${sgn2(m.cell.usd_per_merged - m.base.usd_per_merged)} ${rng(r)}${star(r)} | ${m.cell.failed}/${m.cell.claims} | ${m.base.failed}/${m.base.claims} |`);
  }
}
{ // in-sample score: fit on everything and score everything, the leak the cross-fit removes
  const y = POP.map(TARGETS[0][1]);
  const { coef } = ridgeFit(POP.map((_, i) => i), y, LAMBDAS);
  const sc = POP.map((_, i) => X[i].reduce((s, x, j) => s + x * coef[j], 0));
  const th = thirdOf(tertileCuts(sc));
  for (const t of [0, 1, 2]) {
    const sel = (c) => POP.filter((u, i) => u.cell === c && th(sc[i]) === t);
    const a = sel("slow-high").map((u) => asUnit(u)), b = sel("task-high").map((u) => asUnit(u));
    const m = compareCells(a, b), r = m.range("usd");
    P(`| log Spend, in-sample | ${["easy", "mid", "hard"][t]} | ${m.cell.n} / ${m.base.n} | ${f2(m.cell.usd_per_merged)} | ${f2(m.base.usd_per_merged)} | ${sgn2(m.cell.usd_per_merged - m.base.usd_per_merged)} ${rng(r)}${star(r)} | ${m.cell.failed}/${m.cell.claims} | ${m.base.failed}/${m.base.claims} |`);
  }
}
P();
P("Halves (instead of thirds) of the cross-fitted log-Spend score, `slow-high` - `task-high`:");
P();
P("| half | n slow / task | $ slow | $ task | gap [range] | fail slow | fail task |");
P("|---|---|---|---|---|---|---|");
{
  const cf = fits[primary], med = median(cf.score);
  for (const h of [0, 1]) {
    const sel = (c) => POP.filter((u, i) => u.cell === c && (cf.score[i] > med ? 1 : 0) === h);
    const a = sel("slow-high").map((u) => asUnit(u)), b = sel("task-high").map((u) => asUnit(u));
    const m = compareCells(a, b), r = m.range("usd");
    P(`| ${["lower", "upper"][h]} | ${m.cell.n} / ${m.base.n} | ${f2(m.cell.usd_per_merged)} | ${f2(m.base.usd_per_merged)} | ${sgn2(m.cell.usd_per_merged - m.base.usd_per_merged)} ${rng(r)}${star(r)} | ${m.cell.failed}/${m.cell.claims} | ${m.base.failed}/${m.base.claims} |`);
  }
}

// ================================================================== 3. quantile by quantile
P();
P("### 2.4 Sensitivity to the folds");
P();
P("The cross-fit's folds are random. `slow-high` - `task-high` $ gap per third of the log-Spend score for six other fold seeds (Router's `compareCells` and range; `hard - easy` of the plain means):");
P();
P("| fold seed | easy gap [range] | mid gap [range] | hard gap [range] | hard - easy |");
P("|---|---|---|---|---|");
{
  const y = POP.map(TARGETS[0][1]);
  for (const seed of [1, 2, 3, 4, 5, 6]) {
    const cf = crossFit(y, { seed });
    const th = thirdOf(tertileCuts(cf.score));
    const cells = [0, 1, 2].map((t) => {
      const sel = (c) => POP.filter((u, i) => u.cell === c && th(cf.score[i]) === t);
      const m = compareCells(sel("slow-high").map((u) => asUnit(u)), sel("task-high").map((u) => asUnit(u)));
      const r = m.range("usd");
      return { gap: m.cell.usd_per_merged - m.base.usd_per_merged, r, plain: mean(sel("slow-high").map((u) => u.spend)) - mean(sel("task-high").map((u) => u.spend)) };
    });
    P(`| ${seed} | ${sgn2(cells[0].gap)} ${rng(cells[0].r)}${star(cells[0].r)} | ${sgn2(cells[1].gap)} ${rng(cells[1].r)}${star(cells[1].r)} | ${sgn2(cells[2].gap)} ${rng(cells[2].r)}${star(cells[2].r)} | ${sgn2(cells[2].plain - cells[0].plain)} |`);
  }
}
P();
P("## 3. The Cells quantile by quantile on total Spend");
P();
P("Under a uniform draw the two Cells' Spend distributions are those of the same population of tickets under each Cell, so the difference of their quantiles is estimable without saying which ticket sits where. Each Pull is weighted so both Cells carry the pair's stratum mix (post-stratification on the stratum); the range is a 95% bootstrap resampling Pulls within Cell x stratum. Gap = dearer - cheaper.");
/** Weighted quantiles `qs` of [value, weight] pairs, linear on the weighted ECDF midpoints; also the weighted mean last. */
function wQuantiles(pairs, qs) {
  const idx = [...pairs].sort((a, b) => a[0] - b[0]);
  let tot = 0, wsum = 0;
  for (const [v, w] of idx) { tot += w; wsum += v * w; }
  let acc = 0;
  const cum = idx.map(([v, wi]) => { acc += wi; return [v, acc - wi / 2]; });
  const res = qs.map((q) => {
    const target = q * tot;
    if (target <= cum[0][1]) return cum[0][0];
    for (let i = 1; i < cum.length; i++) if (target <= cum[i][1]) { const [v0, c0] = cum[i - 1], [v1, c1] = cum[i]; return c1 === c0 ? v1 : v0 + ((v1 - v0) * (target - c0)) / (c1 - c0); }
    return cum.at(-1)[0];
  });
  return res.concat([wsum / tot]);
}
const QS = [0.05, 0.1, 0.25, 0.5, 0.75, 0.9, 0.95];
function quantileTable(pair, get, label) {
  const us = pop.filter((u) => pair.includes(u.cell));
  const strata = [...new Set(us.map(stratumOf))];
  const shared = strata.filter((s) => us.some((u) => u.cell === pair[0] && stratumOf(u) === s) && us.some((u) => u.cell === pair[1] && stratumOf(u) === s));
  const keep = us.filter((u) => shared.includes(stratumOf(u)));
  const cellN = (c) => keep.filter((u) => u.cell === c).length;
  const nS = (s, c) => keep.filter((u) => stratumOf(u) === s && u.cell === c).length;
  const share = (s) => keep.filter((u) => stratumOf(u) === s).length / keep.length;
  // every Pull weighs its stratum's share of the pair over its Cell's share in that stratum
  const pw = new Map(keep.map((u) => [u, [get(u), share(stratumOf(u)) / (nS(stratumOf(u), u.cell) / cellN(u.cell))]]));
  const stat = (sample) => pair.map((c) => wQuantiles(sample(c).map((u) => pw.get(u)), QS));
  const base = (c) => keep.filter((u) => u.cell === c);
  const point = stat(base);
  const rand = mulberry32(flags.seed + 23);
  const groups = pair.map((c) => shared.map((s) => keep.filter((u) => u.cell === c && stratumOf(u) === s)));
  const draws = QS.map(() => []).concat([[]]);
  for (let it = 0; it < flags.boot; it++) {
    const st = stat((c) => groups[pair.indexOf(c)].flatMap((g) => g.map(() => g[Math.floor(rand() * g.length)])));
    for (let k = 0; k <= QS.length; k++) draws[k].push(st[0][k] - st[1][k]);
  }
  P();
  P(`${label}: \`${pair[0]}\` (n ${base(pair[0]).length}) - \`${pair[1]}\` (n ${base(pair[1]).length}), ${shared.length} shared strata.`);
  P();
  P("| quantile | dearer | cheaper | gap [range] | ratio |");
  P("|---|---|---|---|---|");
  const gaps = [];
  for (let k = 0; k <= QS.length; k++) {
    const d = sortedNum(draws[k]), ci = [d[Math.floor(0.025 * (d.length - 1))], d[Math.ceil(0.975 * (d.length - 1))]];
    const g = point[0][k] - point[1][k];
    gaps.push({ q: k < QS.length ? QS[k] : "mean", g, ci });
    P(`| ${k < QS.length ? `p${QS[k] * 100}` : "mean"} | ${f2(point[0][k])} | ${f2(point[1][k])} | ${sgn2(g)} ${rng(ci)}${star(ci)} | ${(point[0][k] / point[1][k]).toFixed(2)} |`);
  }
  return gaps;
}
const qOut = {};
for (const pair of PAIRS) qOut[pair.join("/")] = quantileTable(pair, (u) => u.spend, "Total Spend per merged PR ($)");
for (const pair of PAIRS.slice(0, 1)) quantileTable(pair, after, "After-implementer Spend ($), the part that is not the implementer's own");
for (const pair of PAIRS.slice(0, 1)) quantileTable(pair, implCost, "Implementer Spend ($)");
P();
{
  // stratified permutation test of "no Cell effect on the whole distribution" (Kolmogorov-Smirnov on stratum-weighted ECDFs is awkward; use the sum of squared decile gaps)
  P("Test that the two Spend distributions are the same (stratified permutation of the Cell label, statistic: sum over deciles 10..90 of the squared quantile gap; p = share of permutations at least as large, add-one):");
  P();
  P("| pair | statistic | p |");
  P("|---|---|---|");
  for (const pair of PAIRS) {
    const us = pop.filter((u) => pair.includes(u.cell));
    const strata = [...new Set(us.map(stratumOf))];
    const idxBy = strata.map((s) => us.map((u, i) => (stratumOf(u) === s ? i : -1)).filter((i) => i >= 0));
    const lab0 = us.map((u) => (u.cell === pair[0] ? 1 : 0));
    const spend = us.map((u) => u.spend);
    const stat = (lab) => { // strata where both labels occur, equal-weight pooled sample per label
      const a = [], b = [];
      idxBy.forEach((ix) => { if (ix.some((i) => lab[i]) && ix.some((i) => !lab[i])) ix.forEach((i) => (lab[i] ? a : b).push(spend[i])); });
      const sa = sortedNum(a), sb = sortedNum(b);
      return sum([0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9].map((q) => (quantile(sa, q) - quantile(sb, q)) ** 2));
    };
    const real = stat(lab0), rand = mulberry32(flags.seed + 31);
    let ge = 0;
    for (let it = 0; it < flags.perms; it++) {
      const lab = lab0.slice();
      for (const ix of idxBy) { const labs = ix.map((i) => lab0[i]); for (let i = labs.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [labs[i], labs[j]] = [labs[j], labs[i]]; } ix.forEach((i, k) => { lab[i] = labs[k]; }); }
      if (stat(lab) >= real - 1e-9) ge++;
    }
    P(`| \`${pair[0]}\` vs \`${pair[1]}\` | ${real.toFixed(1)} | ${((ge + 1) / (flags.perms + 1)).toFixed(3)} |`);
  }
}

// ================================================================== 4. group search
P();
P("## 4. Is there any group where the dearer Cell is ahead on Spend per merged PR?");
P();
P(`Every recorded input split at its median and at terciles, \`kind\` and parent, and pairs of inputs (each a median-split side or a category), kept where both Cells have at least ${MIN_N} counted merged Pulls (the Router's MIN_N; the ticket asks for 20). Cut points are taken from the pair's pooled Pulls. A group is a set of Pulls: two specifications that select the same Pulls are one group. Gap = dearer - cheaper on the Router's pooled figure ($ per merged PR, \`compareCells\`); fail gap in points of false claims per claim.`);
const NUMS = ["brief_chars", "criteria", "comments", "age_days", "paths", "test_paths", "xrefs"];
const KINDS = [["bug", "kind=bug"], ["enhancement", "kind=enhancement"], ["documentation", "kind=documentation"], ["", "kind=(none)"]];
/** Group specifications over a pool: [{ name, test(u) }]. */
function groupSpecs(pool) {
  const single = [], sides = new Map(); // sides: input -> list of {name, test} used in pairs
  for (const n of NUMS) {
    const v = pool.map((u) => Number(u.pull[n])), med = median(v);
    const strict = v.some((x) => x > med);
    const hi = { name: strict ? `${n} > ${med}` : `${n} >= ${med}`, test: (u) => (strict ? Number(u.pull[n]) > med : Number(u.pull[n]) >= med) };
    const lo = { name: strict ? `${n} <= ${med}` : `${n} < ${med}`, test: (u) => !hi.test(u) };
    single.push({ ...lo, kind: "median" }, { ...hi, kind: "median" });
    sides.set(n, [lo, hi]);
    const [q1, q2] = tertileCuts(v);
    if (q1 < q2) single.push(
      { name: `${n} <= ${q1.toFixed(1)} (lower tercile)`, test: (u) => Number(u.pull[n]) <= q1, kind: "tercile" },
      { name: `${q1.toFixed(1)} < ${n} <= ${q2.toFixed(1)} (middle tercile)`, test: (u) => Number(u.pull[n]) > q1 && Number(u.pull[n]) <= q2, kind: "tercile" },
      { name: `${n} > ${q2.toFixed(1)} (upper tercile)`, test: (u) => Number(u.pull[n]) > q2, kind: "tercile" });
  }
  const kinds = KINDS.map(([k, name]) => ({ name, test: (u) => u.pull.kind === k, kind: "category" }));
  single.push(...kinds);
  sides.set("kind", kinds);
  const par = [{ name: "no parent", test: (u) => u.pull.parent === "", kind: "category" }, { name: "has parent", test: (u) => u.pull.parent !== "", kind: "category" }];
  single.push(...par);
  sides.set("parent", par);
  const inputs = [...sides.keys()], pairs = [];
  for (let i = 0; i < inputs.length; i++) for (let j = i + 1; j < inputs.length; j++) for (const a of sides.get(inputs[i])) for (const b of sides.get(inputs[j])) pairs.push({ name: `${a.name} & ${b.name}`, test: (u) => a.test(u) && b.test(u), kind: "pair" });
  return [...single, ...pairs];
}
const searchRuns = {};
for (const pair of PAIRS) {
  const [dear, cheap] = pair;
  const pool0 = pop.filter((u) => pair.includes(u.cell));
  const strataOf = (cell) => new Set(pool0.filter((u) => u.cell === cell).map(stratumOf));
  const sharedStrata = new Set([...strataOf(dear)].filter((s) => strataOf(cheap).has(s)));
  const pool = pool0.filter((u) => sharedStrata.has(stratumOf(u)));
  const specs = groupSpecs(pool);
  // distinct membership
  const seen = new Map();
  const groups = [];
  let identical = 0;
  for (const sp of specs) {
    const members = pool.map((u, i) => (sp.test(u) ? i : -1)).filter((i) => i >= 0);
    const sig = members.join(",");
    if (members.length === pool.length) { identical++; continue; } // the whole pool is no group
    if (seen.has(sig)) { identical++; continue; }
    seen.set(sig, sp.name);
    groups.push({ ...sp, members });
  }
  const isD = pool.map((u) => u.cell === dear);
  // light units: the fields `compareCells` and `bootUnit` read, with the stratum as stretch
  const mkLight = () => pool.map((u) => ({ spend: u.spend, merged: u.merged, workS: u.workS, claims: u.claims, falseClaims: u.falseClaims, stretch: stratumOf(u) }));
  const light0 = mkLight(), lightNull = mkLight();
  const evalGroup = (g, lab, units) => {
    const a = [], b = [];
    for (const i of g.members) (lab[i] ? a : b).push(units[i]);
    if (a.length < MIN_N || b.length < MIN_N) return null;
    const m = compareCells(a, b);
    // the Router's own enough(): MIN_N merged PRs on each side, in the strata the two sides share (ticket-router.mjs `enough`)
    if (m.cell.merged < MIN_N || m.base.merged < MIN_N) return null;
    const gap = m.cell.usd_per_merged === null || m.base.usd_per_merged === null ? null : m.cell.usd_per_merged - m.base.usd_per_merged;
    // the floor: the cheaper Cell's fail rate is TRIP_POINTS or more above the dearer's
    const floor = compareCells(b, a).underFloor;
    return { a, b, m, gap, floor, na: m.cell.n, nb: m.base.n };
  };
  const lab0 = isD.map((x) => (x ? 1 : 0)), spend0 = pool.map((u) => u.spend);
  const examined = [];
  for (const g of groups) { const e = evalGroup(g, lab0, light0); if (e) examined.push({ g, e }); }
  for (const x of examined) {
    x.r = bootstrapDiffCI(x.e.a.map((u) => bootUnit(u, "usd")), x.e.b.map((u) => bootUnit(u, "usd")));
    x.rf = bootstrapDiffCI(x.e.a.map((u) => bootUnit(u, "fail")), x.e.b.map((u) => bootUnit(u, "fail")));
    x.fgap = 100 * (x.e.m.cell.fail_rate - x.e.m.base.fail_rate);
  }
  // pooled gap and nulls
  const whole = compareCells(pool.filter((u) => u.cell === dear).map((u) => asUnit(u)), pool.filter((u) => u.cell === cheap).map((u) => asUnit(u)));
  const delta = whole.cell.usd_per_merged - whole.base.usd_per_merged;
  const strataIdx = [...sharedStrata].map((s) => pool.map((u, i) => (stratumOf(u) === s ? i : -1)).filter((i) => i >= 0));
  const rand = mulberry32(flags.seed + 41);
  const nulls = { perm: [], homog: [] }; // per permutation: { ahead, floor, z }
  for (const kind of ["perm", "homog"]) {
    for (let it = 0; it < flags.perms; it++) {
      const lab = lab0.slice();
      for (const ix of strataIdx) { const labs = ix.map((i) => lab0[i]); for (let i = labs.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [labs[i], labs[j]] = [labs[j], labs[i]]; } ix.forEach((i, k) => { lab[i] = labs[k]; }); }
      // homogeneity null: the dearer Cell's effect delta is the same in every group: take it off the real dearer Pulls and put it on the permuted ones
      const spend = kind === "perm" ? spend0 : pool.map((u, i) => spend0[i] - (lab0[i] ? delta : 0) + (lab[i] ? delta : 0));
      spend.forEach((s, i) => { lightNull[i].spend = s; });
      let ahead = 0, floor = 0, n = 0;
      for (const g of groups) { const e = evalGroup(g, lab, lightNull); if (!e) continue; n++; if (e.gap < 0) ahead++; if (e.floor) floor++; }
      nulls[kind].push({ ahead, floor, n });
    }
  }
  searchRuns[pair.join("/")] = { pair, pool, groups, examined, delta, whole, nulls, identical, nSpecs: specs.length };
}
for (const pair of PAIRS) {
  const run = searchRuns[pair.join("/")];
  const [dear, cheap] = pair;
  const ex = run.examined;
  const ahead = ex.filter((x) => x.e.gap < 0), aheadCI = ex.filter((x) => x.r !== null && x.r[1] < 0), floor = ex.filter((x) => x.e.floor);
  const cheapBelow = ex.filter((x) => x.r !== null && x.r[0] > 0);
  const nq = (k, f) => { const xs = sortedNum(run.nulls[k].map(f)); return `${mean(xs).toFixed(1)} (95th pct ${quantile(xs, 0.95).toFixed(0)}, max ${xs.at(-1)})`; };
  const pAtLeast = (k, f, v) => ((run.nulls[k].filter((x) => f(x) >= v).length + 1) / (run.nulls[k].length + 1)).toFixed(3);
  P();
  P(`### 4.${PAIRS.indexOf(pair) + 1} \`${dear}\` against \`${cheap}\``);
  P();
  P(`Pool: ${run.pool.length} Pulls in ${new Set(run.pool.map(stratumOf)).size} shared strata (${byCell(run.pool, dear).length} ${dear}, ${byCell(run.pool, cheap).length} ${cheap}); pooled gap ${sgn2(run.delta)} $ per merged PR (${f2(run.whole.cell.usd_per_merged)} vs ${f2(run.whole.base.usd_per_merged)}), range ${rng(WHOLE[pair.join("/")].r)}; fail ${run.whole.cell.failed}/${run.whole.cell.claims} vs ${run.whole.base.failed}/${run.whole.base.claims}, pooled fail gap ${sgn1(100 * (run.whole.cell.fail_rate - run.whole.base.fail_rate))} points ${rng(run.whole.range("fail"), 1)}. A group's n is its Pulls in the strata where both Cells are in the group; its figures are over those strata.`);
  P(`Specifications generated ${run.nSpecs}; ${run.identical} dropped as the whole pool or the same Pulls as an earlier specification; ${run.groups.length} distinct groups; **${ex.length} examined** (>= ${MIN_N} merged Pulls of each Cell).`);
  P();
  P("| | observed | expected, no Cell effect (permuted labels) | expected, the pooled gap in every group (homogeneity) |");
  P("|---|---|---|---|");
  P(`| groups examined | ${ex.length} | ${nq("perm", (x) => x.n)} | ${nq("homog", (x) => x.n)} |`);
  P(`| dearer ahead on $ (gap < 0) | **${ahead.length}** | ${nq("perm", (x) => x.ahead)} | ${nq("homog", (x) => x.ahead)} |`);
  P(`| p of at least the observed count | | ${pAtLeast("perm", (x) => x.ahead, ahead.length)} | ${pAtLeast("homog", (x) => x.ahead, ahead.length)} |`);
  P(`| dearer ahead with the whole range below 0 | ${aheadCI.length} | | |`);
  P(`| dearer costlier with the whole range above 0 | ${cheapBelow.length} | | |`);
  P(`| cheaper Cell >= ${15} fail points above the dearer's (the floor holds only with the dearer) | ${floor.length} | ${nq("perm", (x) => x.floor)} | n/a: the shift acts on $ only, fail outcomes stay as drawn |`);
  P(`| p of at least the observed count | | ${pAtLeast("perm", (x) => x.floor, floor.length)} | |`);
  P();
  const fg = ex.map((x) => x.fgap), gg = ex.map((x) => x.e.gap);
  P(`Gap over the examined groups: $ ${sgn2(Math.min(...gg))} to ${sgn2(Math.max(...gg))} (median ${sgn2(median(gg))}); fail gap ${sgn1(Math.min(...fg))} to ${sgn1(Math.max(...fg))} points (median ${sgn1(median(fg))}); groups whose fail gap range excludes 0: ${ex.filter((x) => x.rf && (x.rf[0] > 0 || x.rf[1] < 0)).length} (dearer worse ${ex.filter((x) => x.rf && x.rf[0] > 0).length}, dearer better ${ex.filter((x) => x.rf && x.rf[1] < 0).length}).`);
  const show = (xs, title, n) => {
    P();
    P(title);
    P();
    P("| group | kind | n dearer / cheaper | $ dearer | $ cheaper | $ gap [range] | fail dearer | fail cheaper | fail gap pts [range] |");
    P("|---|---|---|---|---|---|---|---|---|");
    for (const x of xs.slice(0, n)) P(`| ${x.g.name} | ${x.g.kind} | ${x.e.na} / ${x.e.nb} | ${f2(x.e.m.cell.usd_per_merged)} | ${f2(x.e.m.base.usd_per_merged)} | ${sgn2(x.e.gap)} ${rng(x.r)}${star(x.r)} | ${x.e.m.cell.failed}/${x.e.m.cell.claims} (${f1(100 * x.e.m.cell.fail_rate)}%) | ${x.e.m.base.failed}/${x.e.m.base.claims} (${f1(100 * x.e.m.base.fail_rate)}%) | ${sgn1(x.fgap)} ${rng(x.rf, 1)}${star(x.rf)} |`);
  };
  const bySmallestGap = [...ex].sort((a, b) => a.e.gap - b.e.gap);
  show(bySmallestGap, flags.groups ? "All examined groups, smallest $ gap first:" : "The 8 groups with the smallest $ gap (most favourable to the dearer Cell):", flags.groups ? ex.length : 8);
  const byFail = [...ex].sort((a, b) => a.fgap - b.fgap);
  show(byFail, "The 5 groups where the dearer Cell's fail rate is lowest against the cheaper's:", 5);
  run.best = bySmallestGap[0];
}

// ================================================================== 5. spend by member kind
P();
P("## 5. Spend per merged PR by member kind");
P();
P("A Pull's booked rows (`rows`) by the kind of member: `implementer` (subagent type matching `implementer`, or role implementer); `fix-applier` (root of the agent id begins `fix-`, or subagent type fleet-fix-applier, with every member nested under it: its refutation specialists); `review` (root `review-`, or a flat specialist of subagent type `fleet-review-*`, with the members nested under it); `finisher` (root `finisher`, or subagent type fleet-finisher); `other`. Mean $ per merged PR over counted merged Pulls.");
const KINDS5 = ["implementer", "review", "fix-applier", "finisher", "other"];
const kindCost = (u, k) => sum(u.rows.filter((r) => kindOfRow(r) === k).map((r) => num(r.cost)));
const kindTurns = (u, k) => sum(u.rows.filter((r) => kindOfRow(r) === k && !String(r.agent).includes("/")).map((r) => num(r.turns)));
{
  const otherRows = countedMerged.flatMap((u) => u.rows.filter((r) => kindOfRow(r) === "other"));
  P();
  P(`Rows of kind \`other\` over the ${countedMerged.length} counted merged Pulls: ${otherRows.length} rows, $${sum(otherRows.map((r) => num(r.cost))).toFixed(2)}${otherRows.length ? ` (${[...new Set(otherRows.map((r) => `${r.role}/${r.subagentType}`))].join(", ")})` : ""}. Sum of kinds equals each Pull's Spend on ${countedMerged.filter((u) => Math.abs(KINDS5.reduce((s, k) => s + kindCost(u, k), 0) - u.spend) < 1e-6).length} of ${countedMerged.length} Pulls.`);
}
function kindTable(title, sets) {
  P();
  P(title);
  P();
  P(`| group | Pulls | ${KINDS5.join(" | ")} | total $ | after-implementer $ | review + fix-applier + finisher share of total |`);
  P("|---|---|" + KINDS5.map(() => "---|").join("") + "---|---|---|");
  for (const [label, us] of sets) {
    if (!us.length) { P(`| ${label} | 0 |` + " |".repeat(KINDS5.length + 3)); continue; }
    const m = KINDS5.map((k) => mean(us.map((u) => kindCost(u, k))));
    const tot = mean(us.map((u) => u.spend));
    P(`| ${label} | ${us.length} | ${m.map(f2).join(" | ")} | ${f2(tot)} | ${f2(tot - m[0])} | ${(100 * (tot - m[0]) / tot).toFixed(0)}% |`);
  }
}
kindTable(`### 5.1 Per Cell, run_date <= ${LAST_UNIFORM} (the ticket's population)`, CELLS.map((c) => [`\`${c}\``, byCell(pop, c)]));
kindTable("### 5.2 Per Cell and first-review result, same population", CELLS.flatMap((c) => [[`\`${c}\` passed`, byCell(pop, c).filter((u) => !failed(u))], [`\`${c}\` failed`, byCell(pop, c).filter(failed)]]));
kindTable("### 5.3 Per Cell, all counted merged Pulls to date", [...new Set(countedMerged.map((u) => u.cell))].sort().map((c) => [`\`${c}\``, byCell(countedMerged, c)]));
kindTable("### 5.4 Per Cell and first-review result, all counted merged Pulls to date", [...new Set(countedMerged.map((u) => u.cell))].sort().flatMap((c) => [[`\`${c}\` passed`, byCell(countedMerged, c).filter((u) => !failed(u))], [`\`${c}\` failed`, byCell(countedMerged, c).filter(failed)]]));
P();
P("### 5.5 The Cell gap by member kind");
P();
P("Dearer minus cheaper, mean $ per merged PR of each kind, the Router's `bootstrapDiffCI` range on the kind's $ (strata as above; * excludes 0), population as 5.1. A Pull's `turns` summed over the kind's top-level members, mean per Pull, shown beside.");
P();
P("| pair | kind | $ dearer | $ cheaper | gap [range] | turns dearer | turns cheaper |");
P("|---|---|---|---|---|---|---|");
for (const pair of PAIRS) {
  const a0 = byCell(pop, pair[0]), b0 = byCell(pop, pair[1]);
  const shared = new Set(a0.map(stratumOf).filter((s) => b0.some((u) => stratumOf(u) === s)));
  const a = a0.filter((u) => shared.has(stratumOf(u))), b = b0.filter((u) => shared.has(stratumOf(u)));
  for (const k of [...KINDS5.slice(0, 4), "total"]) {
    const val = (u) => (k === "total" ? u.spend : kindCost(u, k));
    const unit = (u) => ({ value: val(u), per: 1, weigh: 1, stretch: stratumOf(u) });
    const r = bootstrapDiffCI(a.map(unit), b.map(unit));
    P(`| \`${pair[0]}\` - \`${pair[1]}\` | ${k} | ${f2(mean(a.map(val)))} | ${f2(mean(b.map(val)))} | ${sgn2(mean(a.map(val)) - mean(b.map(val)))} ${rng(r)}${star(r)} | ${k === "total" ? "-" : f1(mean(a.map((u) => kindTurns(u, k))))} | ${k === "total" ? "-" : f1(mean(b.map((u) => kindTurns(u, k))))} |`);
  }
}
P();
P("### 5.6 Does the downstream $ differ by Cell once the first-review result is held?");
P();
P("`slow-high` - `task-high`, after-implementer $ per merged PR, inside passed and failed first reviews separately. Which Pulls fail depends on the Cell, so each side is a selected group; shown to place the figures, not to give an effect.");
P();
P("| result | n slow / task | after $ slow | after $ task | gap [range] | review | fix-applier | finisher |");
P("|---|---|---|---|---|---|---|---|");
for (const [label, test] of [["passed", (u) => !failed(u)], ["failed", failed]]) {
  const a = byCell(pop, "slow-high").filter(test), b = byCell(pop, "task-high").filter(test);
  const unit = (u) => ({ value: after(u), per: 1, weigh: 1, stretch: stratumOf(u) });
  const r = bootstrapDiffCI(a.map(unit), b.map(unit));
  const d = (k) => `${sgn2(mean(a.map((u) => kindCost(u, k))) - mean(b.map((u) => kindCost(u, k))))}`;
  P(`| ${label} | ${a.length} / ${b.length} | ${f2(mean(a.map(after)))} | ${f2(mean(b.map(after)))} | ${sgn2(mean(a.map(after)) - mean(b.map(after)))} ${rng(r)}${star(r)} | ${d("review")} | ${d("fix-applier")} | ${d("finisher")} |`);
}

// ================================================================== 6. power
P();
P("## 6. Power of the input question at today's count");
P();
P("router-inputs.md's finding on inputs (\"none can be shown at 268 Pulls\") rests on a minimum detectable effect: for a side of an input split, the smallest gap 80%-powered at 5% two-sided from the measured per-Pull sd and n on that side, `2.8016 * sqrt(sum sd^2/n)` for $ and minutes and binomial for fail; for an interaction (the gap on one side minus the gap on the other), the four groups' variances add. Same formula here (`mde` in router-inputs-derive.mjs), on the recorded inputs' median splits (7 numeric, 4 kind categories, parent: the 12 cuts of that note's tables less its 10 free inputs).");
const MDE_K = 1.959964 + 0.841621;
function mdeOf(groups, get, binom = false) {
  const v = groups.map((rs) => {
    if (rs.length < 2) return NaN;
    if (binom) { const c = sum(rs.map((u) => u.claims)), p = sum(rs.map((u) => u.falseClaims)) / c; return (100 * 100 * p * (1 - p)) / c; }
    return sd(rs.map(get)) ** 2 / rs.length;
  });
  return MDE_K * Math.sqrt(sum(v));
}
function splitSpecsMedian(pool) {
  const specs = [];
  for (const n of NUMS) {
    const v = pool.map((u) => Number(u.pull[n])), med = median(v), strict = v.some((x) => x > med);
    specs.push({ input: n, cut: strict ? `> ${med}` : `>= ${med}`, side: (u) => (strict ? Number(u.pull[n]) > med : Number(u.pull[n]) >= med) });
  }
  for (const [k, name] of KINDS) specs.push({ input: "kind", cut: name, side: (u) => u.pull.kind === k });
  specs.push({ input: "parent", cut: "has parent", side: (u) => u.pull.parent !== "" });
  return specs;
}
const fitSlowTask = (tl) => tl.filter((t) => t.cell === "slow-high" || t.cell === "task-high").flatMap((t) => t.pulls);
/** The Fit's newest-generation counted Pulls at an earlier commit's data, through today's modules; null when the commit is not in the clone. */
function snapshotPulls(rev) {
  const show = (f) => { const r = spawnSync("git", ["-C", ROOT, "show", `${rev}:docs/metrics/${f}`], { encoding: "utf8", maxBuffer: 1 << 28 }); return r.status === 0 ? r.stdout : null; };
  const [f, m, v] = ["ticket-features.tsv", "member-outcomes.tsv", "tier-outcomes.tsv"].map(show);
  if (f === null || m === null || v === null) return null;
  const feat = parseFeatures(f), allS = attribute({ features: feat, members: parseTsv(m), tiers: parseTierOutcomes(v), windowStart: WINDOW });
  const fit = allS.filter((u) => u.pull.exploration_draw !== "" || u.pull.sizing_src === "rule");
  return { rows: feat.length, dated: feat.filter((r) => r.run_date <= LAST_UNIFORM).length, pulls: fitSlowTask(tally(fit, generations(allS))) };
}
const snap = snapshotPulls("24d29a4e");
const POWER_POOLS = [
  ["router-inputs' pool recast on today's data: Fit Pulls, newest generation, counted, run_date <= 2026-10-31", () => fitSlowTask(tallies).filter((u) => u.pull.run_date <= LAST_UNIFORM)],
  ["all drawn Pulls to date: Fit Pulls, newest generation, counted, exploration_draw recorded", () => fitSlowTask(tallies).filter((u) => u.pull.exploration_draw !== "")],
  ["all Fit Pulls to date: newest generation, counted, including the Pulls the rule sized without a draw", () => fitSlowTask(tallies)],
  ...(snap ? [[`router-inputs.md's data, 24d29a4e (${snap.rows} features rows), through today's modules, recorded cuts only`, () => snap.pulls]] : []),
];
P();
P(snap ? `At 24d29a4e ticket-features.tsv had ${snap.rows} rows, ${snap.dated} dated <= ${LAST_UNIFORM}; today it has ${features.length} rows, ${features.filter((r) => r.run_date <= LAST_UNIFORM).length} dated <= ${LAST_UNIFORM}.` : "Commit 24d29a4e is not in this clone; the earlier pool is not recomputed.");
P();
P("| pool | n slow / task | $ per Pull slow (sd) | task (sd) | gap | pooled-gap MDE $ | MDE as % of slow | MDE min | MDE fail pts | interactions estimable | interaction MDE $ (min to max) | min to max as % of the pooled gap | split-side gap MDE $ (min to max) |");
P("|---|---|---|---|---|---|---|---|---|---|---|---|---|");
const powerRows = [];
for (const [label, load] of POWER_POOLS) {
  const pulls = load();
  const a = byCell(pulls, "slow-high"), b = byCell(pulls, "task-high");
  const usd = (u) => u.spend, mn = (u) => u.workS / 60;
  const specs = splitSpecsMedian(pulls);
  const inter = [], sideMde = [];
  for (const sp of specs) {
    const [a1, a0] = [a.filter(sp.side), a.filter((u) => !sp.side(u))], [b1, b0] = [b.filter(sp.side), b.filter((u) => !sp.side(u))];
    if ([a1, a0, b1, b0].every((g) => g.length >= 2)) inter.push({ sp, usd: mdeOf([a1, b1, a0, b0], usd), n: [a1.length, b1.length, a0.length, b0.length] });
    for (const [x, y] of [[a1, b1], [a0, b0]]) if (x.length >= 2 && y.length >= 2) sideMde.push(mdeOf([x, y], usd));
  }
  const gap = mean(a.map(usd)) - mean(b.map(usd));
  const mU = mdeOf([a, b], usd);
  const lo = Math.min(...inter.map((x) => x.usd)), hi = Math.max(...inter.map((x) => x.usd));
  powerRows.push({ label, a, b, gap, mU, inter, lo, hi });
  P(`| ${label} | ${a.length} / ${b.length} | ${f2(mean(a.map(usd)))} (${f2(sd(a.map(usd)))}) | ${f2(mean(b.map(usd)))} (${f2(sd(b.map(usd)))}) | ${sgn2(gap)} | ${f2(mU)} | ${(100 * mU / mean(a.map(usd))).toFixed(0)}% | ${f1(mdeOf([a, b], mn))} | ${f1(mdeOf([a, b], null, true))} | ${inter.length} of ${specs.length} | ${f2(lo)} to ${f2(hi)} | ${(100 * lo / Math.abs(gap)).toFixed(0)}% to ${(100 * hi / Math.abs(gap)).toFixed(0)}% | ${f2(Math.min(...sideMde))} to ${f2(Math.max(...sideMde))} |`);
}
P();
{
  const first = powerRows[0];
  const v2 = sd(first.a.map((u) => u.spend)) ** 2 + sd(first.b.map((u) => u.spend)) ** 2;
  const nGap = Math.ceil(MDE_K ** 2 * v2 / first.gap ** 2), nInter = Math.ceil(2 * MDE_K ** 2 * v2 / first.gap ** 2);
  P(`First pool: per-Pull $ variance ${f2(sd(first.a.map((u) => u.spend)) ** 2)} (slow-high) + ${f2(sd(first.b.map((u) => u.spend)) ** 2)} (task-high) = ${f2(v2)}; pooled gap ${sgn2(first.gap)}.`);
  P(`Pulls per Cell for a gap of ${f2(Math.abs(first.gap))} to be 80%-detectable at 5% in one group (n = ${MDE_K.toFixed(4)}^2 * ${f2(v2)} / ${(first.gap ** 2).toFixed(2)}): ${nGap}. A group of the ${MIN_N} Pulls per Cell the Router's MIN_N asks for has an MDE of ${f2(MDE_K * Math.sqrt(v2 / MIN_N))}.`);
  P(`Pulls per group for an interaction of the same size, as large as the gap to be reversed on one side of a split (n = 2 * ${MDE_K.toFixed(4)}^2 * ${f2(v2)} / ${(first.gap ** 2).toFixed(2)}): ${nInter}; ${2 * nInter} Pulls per Cell for a median split, against ${first.a.length} and ${first.b.length} held.`);
}
P();
{
  const r0 = powerRows[0];
  P("Interactions in the first pool, by cut (n = slow-high hi / task-high hi / slow-high lo / task-high lo):");
  P();
  P("| input | cut | n | interaction $ (hi side gap - lo side gap) | MDE $ |");
  P("|---|---|---|---|---|");
  const pulls = tallies.filter((t) => t.cell === "slow-high" || t.cell === "task-high").flatMap((t) => t.pulls).filter((u) => u.pull.run_date <= LAST_UNIFORM);
  for (const x of r0.inter) {
    const a = byCell(pulls, "slow-high"), b = byCell(pulls, "task-high");
    const g = (side) => mean(a.filter(side).map((u) => u.spend)) - mean(b.filter(side).map((u) => u.spend));
    P(`| ${x.sp.input} | ${x.sp.cut} | ${x.n.join("/")} | ${sgn2(g(x.sp.side) - g((u) => !x.sp.side(u)))} | ${f2(x.usd)} |`);
  }
}

process.stdout.write(out.join("\n") + "\n");
