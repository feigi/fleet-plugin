// How quickly and how safely would a cheap-first calibration reach its verdict? — derive script for cheap-first-calibration.md.
// Usage, from the repository root:  node docs/research/cheap-first-calibration-derive.mjs [--histories 500] [--horizon 600] [--jobs 13] [--section replay|stretch|minn|sim|all] [--schemes id,id]
// Reads docs/metrics/*.tsv and docs/metrics/runs/ of the checkout it sits in, through the Router's own modules
// (pull-attribution.mjs, member-outcomes.mjs, tier-outcomes.mjs, ticket-router.mjs). Seeded and deterministic: a history's
// draws come from mulberry32(hash(truth, scheme, history number)), so the output does not depend on --jobs.
// Wall time at 500 histories and --jobs 13: about 45 minutes (replay, stretch and minn together take under two minutes); the figures do not depend on --jobs.
import { readFileSync, readdirSync } from "node:fs";
import { spawn } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const SELF = fileURLToPath(import.meta.url);
const S = (f) => pathToFileURL(`${ROOT}plugin/scripts/${f}`).href;
const PA = await import(S("pull-attribution.mjs"));
const { parseTsv } = await import(S("member-outcomes.mjs"));
const { parseTierOutcomes } = await import(S("tier-outcomes.mjs"));
const T = await import(S("ticket-router.mjs"));
const { attribute, tally, generations, compareCells, bootstrapDiffCI, bootUnit, parseFeatures, mulberry32, TRIP_POINTS } = PA;
const { MIN_N } = T;
const ADOPT_RATIO = 0.75; // ticket-router.mjs:90, not exported; asserted against the file below.
if (!/const ADOPT_RATIO = 0\.75;/.test(readFileSync(`${ROOT}plugin/scripts/ticket-router.mjs`, "utf8"))) throw new Error("ADOPT_RATIO is no longer 0.75 in ticket-router.mjs");
const EXPLORE_EVERY = 5; // ticket-router.mjs:84, likewise.
if (!/const EXPLORE_EVERY = 5;/.test(readFileSync(`${ROOT}plugin/scripts/ticket-router.mjs`, "utf8"))) throw new Error("EXPLORE_EVERY is no longer 5 in ticket-router.mjs");

const argv = process.argv.slice(2);
const opt = (name, dflt) => { const i = argv.indexOf(`--${name}`); return i < 0 ? dflt : argv[i + 1]; };
const HIST = Number(opt("histories", 500));
const H = Number(opt("horizon", 600));
const JOBS = Number(opt("jobs", 12));
const SECTION = opt("section", "all");
const ONLY = opt("schemes", null)?.split(",") ?? null; // a subset of scheme ids to simulate (burnin is always kept as the reference)
const HOLD = 100; // a verdict held for fewer than this many Pulls at the horizon is not called stable.

const f1 = (x) => (Number.isFinite(x) ? x.toFixed(1) : "-");
const f2 = (x) => (Number.isFinite(x) ? x.toFixed(2) : "-");
const f3 = (x) => (Number.isFinite(x) ? x.toFixed(3) : "-");
const pct = (x) => `${(100 * x).toFixed(0)}%`;
const round4 = (x) => Math.round(x * 1e4) / 1e4;
const mean = (a) => a.reduce((s, x) => s + x, 0) / a.length;
const quantile = (a, p) => { const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(p * (s.length - 1) + 1e-9))]; };
const fnv = (s) => { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; };

// ---------------------------------------------------------------------------------------------------------------
// The record
// ---------------------------------------------------------------------------------------------------------------
const read = (f) => readFileSync(`${ROOT}docs/metrics/${f}`, "utf8");
const features = parseFeatures(read("ticket-features.tsv"));
const members = parseTsv(read("member-outcomes.tsv"));
const verdicts = parseTierOutcomes(read("tier-outcomes.tsv"));
const all = attribute({ features, members, tiers: verdicts, windowStart: null });
const fitUnits = (units) => units.filter((u) => u.pull.exploration_draw !== "" || u.pull.sizing_src === "rule"); // fitPulls' filter
const order = generations(all);
const finalPulls = (cell) => fitUnits(all).filter((u) => u.status === "counted" && u.cell === cell && u.generation === order.get(cell)[0]);
const INPUTS = ["brief_chars", "criteria", "comments", "age_days", "paths", "test_paths", "xrefs"];
const xOf = (u) => INPUTS.map((k) => (k === "brief_chars" ? Math.log1p(Number(u.pull[k])) : Number(u.pull[k])));
const slim = (u) => ({ spend: u.spend, workS: u.workS, falseClaims: u.falseClaims, claims: u.claims, merged: u.merged, x: xOf(u), stretch: u.stretch });

const slowAll = finalPulls("slow-high");
const taskAll = finalPulls("task-high");
const smolAll = finalPulls("smol-high");
const baseStretches = new Set(slowAll.map((u) => u.stretch));
const taskShared = taskAll.filter((u) => baseStretches.has(u.stretch)); // the Pulls the Fit compares: stretches Baseline was drawn in
const POOL = { base: slowAll.map(slim), task: taskShared.map(slim), smol: smolAll.map(slim) };
for (const [k, p] of Object.entries(POOL)) if (!p.every((u) => u.merged && Number.isFinite(u.spend) && u.x.every(Number.isFinite))) throw new Error(`pool ${k} holds an unmerged or unpriced Pull`);
const meanSpend = (p) => mean(p.map((u) => u.spend));
const scaled = (p, target) => { const c = (target * meanSpend(POOL.base)) / meanSpend(p); return p.map((u) => ({ ...u, spend: u.spend * c })); };

// The truths. `right` is the Cell the rule should end on: the candidate X, or the Baseline Cell.
const WORLDS = {
  "T1 task-high vs slow-high, as observed": { key: "T1", X: POOL.task, Y: POOL.smol, right: "X" },
  "T1b a clear winner (task-high's outcomes, $ scaled to 0.65 of slow-high's)": { key: "T1b", X: scaled(POOL.task, 0.65), Y: POOL.smol, right: "X" },
  "T2 smol-high vs slow-high, as observed": { key: "T2", X: POOL.smol, Y: POOL.smol, right: "base" },
  "T2b a cheap Cell under the floor (smol-high's outcomes, $ scaled to 0.60)": { key: "T2b", X: scaled(POOL.smol, 0.6), Y: scaled(POOL.smol, 0.6), right: "base" },
  "T3 slow-high against itself": { key: "T3", X: POOL.base, Y: POOL.base, right: "base" },
};
const worldOf = (key) => Object.values(WORLDS).find((w) => w.key === key);

// ---------------------------------------------------------------------------------------------------------------
// The adoption rule, in the shipped order (ticket-router.mjs `judge`, cost row) for one candidate against the base.
// ---------------------------------------------------------------------------------------------------------------
/** verdict: too-few | under-floor | too-dear | not-reliably-cheaper | qualifies, with the comparison and the interval. */
function pairVerdict(cellU, baseU, seed = 1, m = compareCells(cellU, baseU)) {
  if (m.cell.merged < MIN_N || m.base.merged < MIN_N) return { verdict: "too-few", m, r: null };
  if (m.underFloor) return { verdict: "under-floor", m, r: null };
  const printed = (side) => (side.usd_per_merged === null ? Infinity : round4(side.usd_per_merged));
  if (printed(m.cell) > ADOPT_RATIO * printed(m.base)) return { verdict: "too-dear", m, r: null };
  const r = bootstrapDiffCI(cellU.map((u) => bootUnit(u, "usd")), baseU.map((u) => bootUnit(u, "usd")), { seed });
  return { verdict: r !== null && r[1] < 0 ? "qualifies" : "not-reliably-cheaper", m, r };
}

// ---------------------------------------------------------------------------------------------------------------
// Section 1: the replay of the ticket's table, and its agreement with the shipped fitTable
// ---------------------------------------------------------------------------------------------------------------
function sectionReplay() {
  console.log("## 1. Replay over prefixes of the Pulls in dispatch order (features-row order)");
  console.log(`features rows ${features.length}; units ${all.length}; by status ${JSON.stringify(Object.fromEntries([...new Set(all.map((u) => u.status))].map((s) => [s, all.filter((u) => u.status === s).length])))}`);
  const tl = tally(fitUnits(all), order);
  console.log("newest generation per Cell (n merged failed-first-review $/Pull mean sd):");
  for (const c of tl) if (c.n) {
    const sp = c.pulls.map((u) => u.spend), mu = mean(sp), sd = Math.sqrt(mean(sp.map((x) => (x - mu) ** 2)) * sp.length / (sp.length - 1));
    console.log(`  ${c.cell} ${c.generation} n=${c.n} merged=${c.merged} failed=${c.failed}/${c.claims} $/Pull ${f2(mu)} (sd ${f2(sd)})`);
  }
  console.log(`  older smol-high generation: ${tl.find((c) => c.cell === "smol-high").older.map((o) => `${o.generation} n=${o.n} failed=${o.failed}`).join("; ")}`);

  const cellAt = (pre, ord, c) => fitUnits(pre).filter((u) => u.status === "counted" && u.cell === c && u.generation === ord.get(c)?.[0]);
  const prefix = (k, candidate) => {
    const pre = all.slice(0, k), ord = generations(pre);
    return pairVerdict(cellAt(pre, ord, candidate), cellAt(pre, ord, "slow-high"));
  };
  const series = { "task-high": [], "smol-high": [] };
  for (let k = 1; k <= all.length; k++) for (const c of Object.keys(series)) series[c].push(prefix(k, c));
  const shortOf = (v) => v.verdict;
  for (const c of Object.keys(series)) {
    console.log(`\n${c} against slow-high: verdict changes by prefix (Pull = prefix length k; date of the k-th Pull)`);
    let last = null;
    series[c].forEach((v, i) => {
      const k = i + 1;
      if (v.verdict !== last) {
        const m = v.m;
        console.log(`  Pull ${k} ${all[i].pull.run_date} ${v.verdict} merged ${m.cell.merged}/${m.base.merged} ratio ${m.cell.usd_per_merged === null ? "-" : f3(m.cell.usd_per_merged / m.base.usd_per_merged)} fail ${m.cell.fail_rate === null ? "-" : pct(m.cell.fail_rate)} vs ${m.base.fail_rate === null ? "-" : pct(m.base.fail_rate)}${v.r ? ` range [${v.r.join(", ")}]` : ""}`);
        last = v.verdict;
      }
    });
  }
  console.log("\nTicket's looks, re-derived (task-high against slow-high):");
  for (const k of [70, 72, 83, 84, 119, 120, 124, 144]) {
    const v = series["task-high"][k - 1], m = v.m;
    console.log(`  Pull ${k} ${all[k - 1].pull.run_date} ${v.verdict} merged ${m.cell.merged}/${m.base.merged} ratio ${m.cell.usd_per_merged === null ? "-" : f3(m.cell.usd_per_merged / m.base.usd_per_merged)} fail ${pct(m.cell.fail_rate)} vs ${pct(m.base.fail_rate)}${v.r ? ` range [${v.r.join(", ")}]` : ""}`);
  }
  const t = series["task-high"];
  const firstQ = t.findIndex((v) => v.verdict === "qualifies") + 1;
  let stableFrom = t.length;
  while (stableFrom > 1 && t[stableFrom - 2].verdict === "qualifies") stableFrom--;
  const later = t.map((v, i) => ({ v, k: i + 1 })).filter(({ k }) => k > stableFrom - 1);
  console.log(`first qualifies at Pull ${firstQ}; the verdict holds qualifies from Pull ${stableFrom} to Pull ${t.length} (every prefix)`);
  const afterFirst = t.slice(firstQ).filter((v) => v.verdict === "qualifies").length;
  console.log(`prefixes after the first qualifies: ${t.length - firstQ}, of them qualifies ${afterFirst}, too-dear ${t.slice(firstQ).filter((v) => v.verdict === "too-dear").length}, under-floor ${t.slice(firstQ).filter((v) => v.verdict === "under-floor").length}, not-reliably-cheaper ${t.slice(firstQ).filter((v) => v.verdict === "not-reliably-cheaper").length}`);
  // Looks that add a task-high or slow-high Pull (the only prefixes at which the comparison's data change).
  const dataLooks = [];
  for (let k = 1; k <= all.length; k++) if (["task-high", "slow-high"].includes(all[k - 1].cell) && all[k - 1].status === "counted") dataLooks.push(k);
  const dl = dataLooks.filter((k) => k > stableFrom);
  console.log(`looks after Pull ${stableFrom} that add a task-high or slow-high Pull: ${dl.length}, qualifies at ${dl.filter((k) => t[k - 1].verdict === "qualifies").length}`);
  const dlFirst = dataLooks.filter((k) => k > firstQ);
  console.log(`looks after the first qualifies that add one: ${dlFirst.length}, qualifies at ${dlFirst.filter((k) => t[k - 1].verdict === "qualifies").length}`);
  const dl286 = dataLooks.filter((k) => k > firstQ && k < 286);
  console.log(`  of them before Pull 286: ${dl286.length}, qualifies at ${dl286.filter((k) => t[k - 1].verdict === "qualifies").length}`);
  const tm = meanSpend(POOL.task), taskPulls = taskAll;
  const between = all.slice(firstQ - 1, 285).filter((u) => u.status === "counted");
  console.log(`counted Pulls from Pull ${firstQ} to Pull 285: ${between.length}, spend $${f2(between.reduce((s, u) => s + u.spend, 0))}; against task-high's mean ($${f2(meanSpend(taskPulls.map(slim)))} on all ${taskPulls.length}, $${f2(tm)} on the ${POOL.task.length} in shared stretches) the excess is $${f2(between.reduce((s, u) => s + u.spend, 0) - between.length * meanSpend(taskPulls.map(slim)))} / $${f2(between.reduce((s, u) => s + u.spend, 0) - between.length * tm)}`);
  const from120 = all.slice(119, 285).filter((u) => u.status === "counted");
  console.log(`  from Pull 120 to 285 (the ticket's bounds): ${from120.length} counted, excess over task-high's all-Pull mean $${f2(from120.reduce((s, u) => s + u.spend, 0) - from120.length * meanSpend(taskPulls.map(slim)))}; over $${f2(tm)}: $${f2(from120.reduce((s, u) => s + u.spend, 0) - from120.length * tm)}`);
  const first120 = all.slice(0, 120);
  const cnt = {}; for (const u of first120) cnt[u.cell] = (cnt[u.cell] ?? 0) + 1;
  console.log(`first 120 Pulls by Cell: ${JSON.stringify(cnt)}`);
  // Burn-in end: first prefix at which every starting Cell has MIN_N on the guard's count (shared with Baseline), and the date.
  const burnEnd = (starting) => {
    for (let k = 1; k <= all.length; k++) {
      const pre = all.slice(0, k), ord = generations(pre);
      const base = cellAt(pre, ord, "slow-high");
      if (base.length < MIN_N) continue;
      if (starting.every((c) => { const m = compareCells(cellAt(pre, ord, c), base); return Math.min(m.cell.merged, m.base.merged) >= MIN_N; })) return k;
    }
    return null;
  };
  for (const set of [["task-high"], ["task-high", "smol-high"]]) { const k = burnEnd(set); console.log(`burnInCount >= ${MIN_N} for ${["slow-high", ...set].join(", ")}: Pull ${k} (${k === null ? "-" : all[k - 1].pull.run_date})`); }
  // Pull at which each Cell first reaches 20 merged (any generation, any stretch)
  for (const c of ["slow-high", "task-high", "smol-high"]) { let n = 0, at = null; all.forEach((u, i) => { if (u.cell === c && u.status === "counted") { n++; if (n === MIN_N && at === null) at = i + 1; } }); console.log(`${c}: ${MIN_N}th counted Pull (all generations) is Pull ${at}`); }
  // smol-high's generations over time: the Fit reads the newest generation alone, so a model change restarts its count.
  const firstOf = (g) => all.findIndex((u) => u.cell === "smol-high" && u.generation === g) + 1;
  console.log(`smol-high generations: claude-haiku-4-5 first Pull ${firstOf("claude-haiku-4-5")}, claude-haiku-5-5 first Pull ${firstOf("claude-haiku-5-5")}`);
  for (const k of [72, 100, 129, 196]) {
    const pre = all.slice(0, k), ord = generations(pre), g = ord.get("smol-high")?.[0];
    const n = (gen) => pre.filter((u) => u.cell === "smol-high" && u.status === "counted" && u.generation === gen).length;
    console.log(`  prefix ${k}: newest smol-high generation ${g}; counted Pulls of haiku-4-5 ${n("claude-haiku-4-5")}, of haiku-5-5 ${n("claude-haiku-5-5")}`);
  }
  // The burn-in as it ran: counted Pulls' spend against the same Pulls all at slow-high's mean $ per Pull.
  const slowMean = meanSpend(POOL.base);
  for (const k of [129, 285, 394]) {
    const pre = all.slice(0, k).filter((u) => u.status === "counted");
    const sp = pre.reduce((s, u) => s + u.spend, 0), failed = pre.filter((u) => u.falseClaims > 0).length;
    console.log(`as ran, Pulls 1-${k}: ${pre.length} counted, spend $${f1(sp)} against $${f1(pre.length * slowMean)} at slow-high's mean (${f1(sp - pre.length * slowMean)}, ${pct((sp - pre.length * slowMean) / (pre.length * slowMean))}); failed first reviews ${failed} (${pct(failed / pre.length)}) against ${f1(pre.length * POOL.base.filter((u) => u.falseClaims).length / POOL.base.length)} at slow-high's rate`);
  }

  // Agreement with the shipped fitTable (no guard, the shipped tree's root row) on every prefix.
  const prior = JSON.parse(readFileSync(`${ROOT}plugin/scripts/router-table.json`, "utf8"));
  const guard = { tripped: [], n: {}, shared: {}, window_start: null };
  const agree = { "task-high": 0, "smol-high": 0 };
  const diffs = [];
  for (let k = 1; k <= features.length; k++) {
    const fit = T.fitTable({ prior, features: features.slice(0, k), members, verdicts, guard });
    const r = fit.reasons.cost["*"];
    for (const c of Object.keys(agree)) {
      const shipped = r.cells[c]?.verdict ?? "too-few";
      if (shipped === series[c][k - 1].verdict) agree[c]++; else diffs.push(`${c}@${k}: fitTable ${shipped}, replay ${series[c][k - 1].verdict}`);
    }
  }
  console.log(`\nAgreement with ticket-router.mjs fitTable (guard with no trips, root row, cost Objective) over all ${features.length} prefixes: task-high ${agree["task-high"]}, smol-high ${agree["smol-high"]}`);
  if (diffs.length) console.log(`  differences: ${diffs.slice(0, 40).join("; ")}${diffs.length > 40 ? ` ... ${diffs.length} in all` : ""}`);
}

// ---------------------------------------------------------------------------------------------------------------
// Section 2: does the record show a stretch effect? and what do dispatch-time inputs explain?
// ---------------------------------------------------------------------------------------------------------------
function sectionStretch() {
  console.log("## 2. Stretches, and the inputs known at dispatch");
  const rand = mulberry32(20261208);
  const perm = (units, fn, label) => {
    const groups = [...new Set(units.map((u) => u.stretch))];
    const ss = (assign) => { const by = new Map(); units.forEach((u, i) => { const g = assign[i]; (by.get(g) ?? by.set(g, []).get(g)).push(fn(u)); }); const mu = mean(units.map(fn)); let s = 0; for (const v of by.values()) s += v.length * (mean(v) - mu) ** 2; return s; };
    const obs = ss(units.map((u) => u.stretch));
    let ge = 0; const P = 4000;
    for (let p = 0; p < P; p++) { const lab = units.map((u) => u.stretch); for (let i = lab.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [lab[i], lab[j]] = [lab[j], lab[i]]; } if (ss(lab) >= obs) ge++; }
    console.log(`  ${label}: ${groups.length} stretches, n=${units.length}, between-stretch sum of squares ${f2(obs)}, permutation p = ${f3((ge + 1) / (P + 1))} (4000 shuffles)`);
  };
  console.log("permutation test for a stretch effect within a Cell (the Pulls of the stretches Baseline was drawn in):");
  for (const [name, units] of [["slow-high", slowAll], ["task-high", taskShared]]) {
    perm(units, (u) => u.spend, `${name} $ per Pull`);
    perm(units, (u) => (u.falseClaims > 0 ? 1 : 0), `${name} failed first review`);
  }
  console.log("Pulls per stretch and Cell (counted, newest generation):");
  const byS = new Map();
  for (const [name, units] of [["slow-high", slowAll], ["task-high", taskAll], ["smol-high", smolAll]]) for (const u of units) { const e = byS.get(u.stretch) ?? byS.set(u.stretch, {}).get(u.stretch); e[name] = (e[name] ?? 0) + 1; }
  for (const [s, e] of [...byS].sort(([a], [b]) => (a < b ? -1 : 1))) console.log(`  ${s}: ${JSON.stringify(e)}`);

  // Variance the dispatch-time inputs explain, within a Cell, by 5-fold cross-validated ridge regression of $ per Pull.
  console.log("\nShare of $-per-Pull variance the dispatch-time inputs explain within a Cell (cross-validated, ridge lambda 1, 5 folds, 200 repeats):");
  const r2cv = (units) => {
    const rnd = mulberry32(7);
    let sse = 0, sst = 0;
    for (let rep = 0; rep < 200; rep++) {
      const idx = units.map((_, i) => i);
      for (let i = idx.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [idx[i], idx[j]] = [idx[j], idx[i]]; }
      for (let f = 0; f < 5; f++) {
        const test = idx.filter((_, i) => i % 5 === f), train = idx.filter((_, i) => i % 5 !== f);
        const model = fitRidge([train.map((i) => units[i])]);
        const mu = mean(train.map((i) => units[i].spend));
        for (const i of test) { const e = units[i].spend - model.predict(units[i], 0); sse += e * e; sst += (units[i].spend - mu) ** 2; }
      }
    }
    return 1 - sse / sst;
  };
  for (const [name, p] of [["slow-high", POOL.base], ["task-high", POOL.task], ["smol-high", POOL.smol]]) console.log(`  ${name}: n=${p.length}, cross-validated R^2 ${f3(r2cv(p))}`);
  const tmpl = POOL.base.concat(POOL.task);
  const m2 = fitRidge([POOL.base, POOL.task]);
  console.log(`  slow-high + task-high with a Cell intercept each: in-sample R^2 ${f3(m2.r2)} (n=${tmpl.length}; in-sample R^2 of seven inputs by chance alone at this n ~ ${f3(7 / (tmpl.length - 1))})`);
  console.log(`  failed first review: mean $ per Pull failed vs passed — slow-high ${f2(mean(POOL.base.filter((u) => u.falseClaims).map((u) => u.spend)))} vs ${f2(mean(POOL.base.filter((u) => !u.falseClaims).map((u) => u.spend)))}; task-high ${f2(mean(POOL.task.filter((u) => u.falseClaims).map((u) => u.spend)))} vs ${f2(mean(POOL.task.filter((u) => !u.falseClaims).map((u) => u.spend)))}; smol-high ${f2(mean(POOL.smol.filter((u) => u.falseClaims).map((u) => u.spend)))} vs ${f2(mean(POOL.smol.filter((u) => !u.falseClaims).map((u) => u.spend)))}`);
  const s = (p, c) => `${c} n=${p.length} mean $ ${f2(meanSpend(p))} fail ${p.filter((u) => u.falseClaims).length}/${p.length} (${pct(p.filter((u) => u.falseClaims).length / p.length)})`;
  console.log(`\nThe resampling pools: ${s(POOL.base, "slow-high")}; ${s(POOL.task, "task-high (shared stretches)")}; ${s(POOL.smol, "smol-high (haiku-5-5)")}`);
  console.log(`  ratio of means task-high/slow-high ${f3(meanSpend(POOL.task) / meanSpend(POOL.base))}; all ${taskAll.length} task-high Pulls ${f3(meanSpend(taskAll.map(slim)) / meanSpend(POOL.base))}; smol-high/slow-high ${f3(meanSpend(POOL.smol) / meanSpend(POOL.base))}`);
  console.log(`  failed-first-review rate: slow-high ${pct(POOL.base.filter((u) => u.falseClaims).length / POOL.base.length)}, task-high ${pct(POOL.task.filter((u) => u.falseClaims).length / POOL.task.length)}, smol-high ${pct(POOL.smol.filter((u) => u.falseClaims).length / POOL.smol.length)}; floor ${TRIP_POINTS} points`);
  // Run starts.
  const runs = readdirSync(`${ROOT}docs/metrics/runs`).filter((d) => /^\d{4}-\d\d-\d\dT\d{6}Z$/.test(d)).sort();
  const gaps = runGaps();
  console.log(`\nRun starts under docs/metrics/runs/: ${runs.length}, ${runs[0]} to ${runs.at(-1)}; gaps (hours): median ${f1(quantile(gaps, 0.5))}, p90 ${f1(quantile(gaps, 0.9))}, min ${f1(Math.min(...gaps))}, max ${f1(Math.max(...gaps))}`);
  const sess = [...new Set(features.map((r) => r.session))];
  const st = sess.map((x) => Date.parse(x.replace(/^(\d{4}-\d\d-\d\d)T(\d\d)-(\d\d)-(\d\d)-\d+Z.*$/, "$1T$2:$3:$4Z"))).sort((a, b) => a - b);
  const sg = st.slice(1).map((t, i) => (t - st[i]) / 36e5);
  console.log(`Sessions that dispatched Pulls: ${sess.length}; their start gaps median ${f1(quantile(sg, 0.5))} h, p90 ${f1(quantile(sg, 0.9))} h; Pulls per such session: median ${quantile(Object.values(features.reduce((a, r) => (a[r.session] = (a[r.session] ?? 0) + 1, a), {})), 0.5)}`);
  const span = (Date.parse(`${features.at(-1).run_date}T00:00:00Z`) - Date.parse(`${features[0].run_date}T00:00:00Z`)) / 864e5 + 1;
  console.log(`Record: ${features.length} Pulls over ${span} days (${features[0].run_date} to ${features.at(-1).run_date}) = ${f1(features.length / span * 7)} Pulls a week`);
}

function runGaps() {
  const runs = readdirSync(`${ROOT}docs/metrics/runs`).filter((d) => /^\d{4}-\d\d-\d\dT\d{6}Z$/.test(d)).sort();
  const ts = runs.map((d) => Date.parse(d.replace(/^(\d{4}-\d\d-\d\d)T(\d\d)(\d\d)(\d\d)Z$/, "$1T$2:$3:$4Z")));
  return ts.slice(1).map((t, i) => (t - ts[i]) / 36e5);
}
const RUN_GAPS = runGaps();

// ---------------------------------------------------------------------------------------------------------------
// Ridge regression of $ on the dispatch-time inputs, within groups (arm intercepts): the spend adjustment.
// ---------------------------------------------------------------------------------------------------------------
function fitRidge(groups, lambda = 1) {
  const p = INPUTS.length;
  const units = groups.flat();
  const mu = Array.from({ length: p }, (_, j) => mean(units.map((u) => u.x[j])));
  const sd = Array.from({ length: p }, (_, j) => Math.sqrt(mean(units.map((u) => (u.x[j] - mu[j]) ** 2))) || 1);
  const z = (u) => u.x.map((v, j) => (v - mu[j]) / sd[j]);
  const A = Array.from({ length: p }, (_, i) => Array.from({ length: p }, (_, j) => (i === j ? lambda : 0)));
  const b = new Array(p).fill(0);
  let sst = 0;
  for (const g of groups) {
    if (g.length === 0) continue;
    const ym = mean(g.map((u) => u.spend)), zm = Array.from({ length: p }, (_, j) => mean(g.map((u) => z(u)[j])));
    for (const u of g) {
      const zz = z(u).map((v, j) => v - zm[j]), y = u.spend - ym;
      sst += y * y;
      for (let i = 0; i < p; i++) { b[i] += zz[i] * y; for (let j = 0; j < p; j++) A[i][j] += zz[i] * zz[j]; }
    }
  }
  const beta = solve(A, b);
  let sse = 0;
  const means = groups.map((g) => (g.length ? { y: mean(g.map((u) => u.spend)), z: Array.from({ length: p }, (_, j) => mean(g.map((u) => z(u)[j]))) } : null));
  groups.forEach((g, gi) => { for (const u of g) { const zz = z(u); const e = u.spend - means[gi].y - beta.reduce((s, bj, j) => s + bj * (zz[j] - means[gi].z[j]), 0); sse += e * e; } });
  const zbar = Array.from({ length: p }, () => 0); // z has pooled mean 0 by construction
  return {
    beta, r2: 1 - sse / sst,
    // The prediction of a Pull's $ from its inputs and its group's intercept (group means taken from the fitted groups).
    predict: (u, gi) => means[gi].y + beta.reduce((s, bj, j) => s + bj * (z(u)[j] - means[gi].z[j]), 0),
    // The $ of a Pull net of its inputs, held at the pooled mean of the inputs.
    adjust: (u) => u.spend - beta.reduce((s, bj, j) => s + bj * z(u)[j], 0) + beta.reduce((s, bj, j) => s + bj * zbar[j], 0),
  };
}
function solve(A, b) {
  const n = b.length, M = A.map((r, i) => [...r, b[i]]);
  for (let c = 0; c < n; c++) {
    let piv = c; for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[piv][c])) piv = r;
    [M[c], M[piv]] = [M[piv], M[c]];
    for (let r = c + 1; r < n; r++) { const f = M[r][c] / M[c][c]; for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k]; }
  }
  const x = new Array(n).fill(0);
  for (let r = n - 1; r >= 0; r--) { let s = M[r][n]; for (let k = r + 1; k < n; k++) s -= M[r][k] * x[k]; x[r] = s / M[r][r]; }
  return x;
}

// ---------------------------------------------------------------------------------------------------------------
// Section 3: the simulated calibration histories
// ---------------------------------------------------------------------------------------------------------------
// Schemes. `type`: burnin (the shipped burn-in: uniform over the starting Cells until each has MIN_N on the guard's count,
// then the policy's Cell 4 Pulls in 5 and the rest drawn among the others), cheapfirst (candidate X is the policy until a
// look says otherwise, the Baseline Cell keeps `q` of the Pulls as its control), ladder (burn-in over Baseline and the first
// candidate; the next candidate joins only once the previous has been adopted). `looks`: merge (a look before every Pull) or
// run (looks at the recorded run starts, renewed from the recorded gaps, at W Pulls a week). `guard`: the cost guard
// trips a Cell on floor or on $ per merged PR at or above the Baseline's, once judged, and a tripped Cell is never drawn again.
// `adjust`: the comparison reads $ net of the dispatch-time inputs.
const SCHEMES = [
  { id: "burnin", label: "shipped burn-in (3 Cells uniform, guard)", type: "burnin", looks: "merge", W: 38, guard: true },
  { id: "burnin-noguard", label: "shipped burn-in without the guard's trips", type: "burnin", looks: "merge", W: 38, guard: false },
  { id: "cf-1/2", label: "cheap-first, control 1/2, look at every merge", type: "cheapfirst", q: 1 / 2, looks: "merge", W: 38 },
  { id: "cf-1/3", label: "cheap-first, control 1/3, look at every merge", type: "cheapfirst", q: 1 / 3, looks: "merge", W: 38 },
  { id: "cf-1/5", label: "cheap-first, control 1/5, look at every merge", type: "cheapfirst", q: 1 / 5, looks: "merge", W: 38 },
  { id: "cf-1/3-guard", label: "cheap-first, control 1/3, merge looks, with the guard", type: "cheapfirst", q: 1 / 3, looks: "merge", W: 38, guard: true },
  { id: "cf-1/3-run10", label: "cheap-first, control 1/3, look at each run start, 10 Pulls a week", type: "cheapfirst", q: 1 / 3, looks: "run", W: 10 },
  { id: "cf-1/3-run38", label: "cheap-first, control 1/3, look at each run start, 38 Pulls a week", type: "cheapfirst", q: 1 / 3, looks: "run", W: 38 },
  { id: "cf-1/3-run90", label: "cheap-first, control 1/3, look at each run start, 90 Pulls a week", type: "cheapfirst", q: 1 / 3, looks: "run", W: 90 },
  { id: "cf-1/3-adj", label: "cheap-first, control 1/3, merge looks, $ adjusted for dispatch-time inputs", type: "cheapfirst", q: 1 / 3, looks: "merge", W: 38, adjust: true },
  { id: "ladder", label: "ladder (Baseline and one Cell at a time, uniform), merge looks", type: "ladder", looks: "merge", W: 38 },
  { id: "cf-1/2-guard", label: "cheap-first, control 1/2, merge looks, with the guard", type: "cheapfirst", q: 1 / 2, looks: "merge", W: 38, guard: true },
  { id: "cf-1/5-guard", label: "cheap-first, control 1/5, merge looks, with the guard", type: "cheapfirst", q: 1 / 5, looks: "merge", W: 38, guard: true },
  { id: "ladder-guard", label: "ladder, merge looks, with the guard", type: "ladder", looks: "merge", W: 38, guard: true },
  { id: "cf-1/3-w10", label: "cheap-first, control 1/3, merge looks, stretches of 10 Pulls", type: "cheapfirst", q: 1 / 3, looks: "merge", W: 10 },
  { id: "cf-1/3-w90", label: "cheap-first, control 1/3, merge looks, stretches of 90 Pulls", type: "cheapfirst", q: 1 / 3, looks: "merge", W: 90 },
];
const schemeOf = (id) => SCHEMES.find((s) => s.id === id);

/** One simulated history; returns the figures the tables are made of. */
function history(world, scheme, h) {
  const rand = mulberry32(fnv(`${world.key}|${scheme.id}|${h}`));
  const pools = { base: POOL.base, X: world.X, Y: world.Y };
  const cands = scheme.type === "cheapfirst" ? ["X"] : ["X", "Y"];
  const guardOn = scheme.guard ?? false;
  const data = { base: [], X: [], Y: [] };
  const tripped = new Set();
  let stage = 0;
  let V = "none"; // the verdict state at the last look
  let burnDone = false, acting = false;
  const W = scheme.W;

  // Look schedule.
  const lookBefore = new Array(H + 2).fill(false);
  if (scheme.looks === "merge") for (let k = 2; k <= H + 1; k++) lookBefore[k] = true;
  else {
    const gaps = RUN_GAPS;
    const dt = 168 / W; // hours between Pulls
    const tEnd = (H + 0.5) * dt;
    let t = rand() * gaps[Math.floor(rand() * gaps.length)];
    while (t <= tEnd) {
      const k = Math.max(1, Math.ceil(t / dt + 0.5)); // the first Pull dispatched after t is Pull k, at (k - 0.5) * dt
      lookBefore[Math.min(k, H + 1)] = true;
      t += gaps[Math.floor(rand() * gaps.length)];
    }
    lookBefore[H + 1] = true; // the verdict the history ends on: the table the next run would read
  }

  const looks = [];
  let spend = 0, spend150 = 0;
  const cheapN = [0], cheapFail = [0], cheapFailSpend = [0]; // cumulative over Pulls to the cheap Cells (X, Y)
  const armLog = [];

  const judgeLook = (k) => {
    let units = data;
    if (scheme.adjust && data.base.length + data.X.length + data.Y.length >= 30) {
      const gs = [data.base, data.X, data.Y];
      const model = fitRidge(gs.filter((g) => g.length));
      units = {};
      for (const [name, g] of Object.entries(data)) units[name] = g.map((u) => ({ ...u, spend: model.adjust(u) }));
    }
    const base = units.base;
    const active = cands.slice(0, scheme.type === "ladder" ? stage + 1 : cands.length);
    const res = { qual: [], judged: false, counts: {} };
    // The guard re-judges from the record at every look: a Cell tripped now is neither routed nor drawn, and is free again
    // when the record no longer trips it. (A Cell nobody draws adds no Pull; only Baseline Pulls of its stretches can move it.)
    tripped.clear();
    for (const c of active) {
      const m = compareCells(units[c], base);
      res.counts[c] = Math.min(m.cell.merged, m.base.merged);
      if (base.length < MIN_N || m.cell.merged < MIN_N || m.base.merged < MIN_N) continue;
      if (guardOn) {
        const usd = (side) => side.usd_per_merged;
        if (m.underFloor || (usd(m.cell) !== null && usd(m.base) !== null && usd(m.cell) >= usd(m.base))) { tripped.add(c); continue; }
      }
      res.judged = true;
      const pv = pairVerdict(units[c], base, 1, m);
      if (pv.verdict === "qualifies") res.qual.push({ c, failGap: pv.m.cell.fail_rate - pv.m.base.fail_rate, figGap: round4(pv.m.cell.usd_per_merged) - round4(pv.m.base.usd_per_merged) });
    }
    const anyTripped = active.some((c) => tripped.has(c));
    let v;
    if (!res.judged && !anyTripped) v = "none";
    else if (res.qual.length === 0) v = "base";
    else v = res.qual.sort((a, b) => a.failGap - b.failGap || a.figGap - b.figGap || (a.c < b.c ? -1 : 1))[0].c;
    // Burn-in's end: Baseline has MIN_N and every starting Cell of the stage is tripped or has MIN_N on the shared stretches.
    const need = scheme.type === "ladder" ? [active.at(-1)] : cands;
    const baseOk = base.length >= MIN_N;
    const done = baseOk && need.every((c) => tripped.has(c) || res.counts[c] >= MIN_N);
    const stage0 = baseOk && (tripped.has("X") || res.counts.X >= MIN_N);
    return { v, done, stage0 };
  };

  for (let k = 1; k <= H + 1; k++) {
    if (lookBefore[k] && k > 1) {
      const r = judgeLook(k);
      V = r.v; burnDone = r.done;
      if (scheme.type === "burnin") acting = burnDone;
      else if (scheme.type === "ladder") { acting = r.stage0; if (stage < cands.length - 1 && burnDone && V === cands[stage]) stage++; }
      else acting = true;
      looks.push({ pulls: k - 1, V, acting });
    }
    if (k === H + 1) break;
    // Allocation for Pull k.
    let probs;
    const untrippedAll = scheme.type === "ladder" ? ["base", ...cands.slice(0, stage + 1)] : scheme.type === "cheapfirst" ? ["base", "X"] : ["base", "X", "Y"];
    const untripped = untrippedAll.filter((a) => !tripped.has(a));
    if (scheme.type === "cheapfirst") {
      const P = V === "base" || tripped.has("X") ? "base" : "X";
      if (tripped.has("X")) probs = { base: 1 };
      else if (P === "X") probs = { X: 1 - scheme.q, base: scheme.q };
      else probs = { base: 1 - 1 / EXPLORE_EVERY, X: 1 / EXPLORE_EVERY };
    } else {
      if (!burnDone) probs = Object.fromEntries(untripped.map((a) => [a, 1 / untripped.length]));
      else {
        const P = V === "none" ? "base" : V;
        const others = untripped.filter((a) => a !== P);
        probs = others.length === 0 ? { [P]: 1 } : { [P]: 1 - 1 / EXPLORE_EVERY, ...Object.fromEntries(others.map((a) => [a, 1 / EXPLORE_EVERY / others.length])) };
      }
    }
    let arm = Object.keys(probs).at(-1), u = rand(), acc = 0;
    for (const [a, p] of Object.entries(probs)) { acc += p; if (u < acc) { arm = a; break; } }
    const pool = pools[arm];
    const src = pool[Math.floor(rand() * pool.length)];
    const unit = { ...src, stretch: Math.floor((k - 1) / W) };
    data[arm].push(unit);
    spend += unit.spend; if (k <= 150) spend150 += unit.spend;
    const cheap = arm !== "base";
    cheapN.push(cheapN[k - 1] + (cheap ? 1 : 0));
    cheapFail.push(cheapFail[k - 1] + (cheap && unit.falseClaims > 0 ? 1 : 0));
    cheapFailSpend.push(cheapFailSpend[k - 1] + (cheap && unit.falseClaims > 0 ? unit.spend : 0));
    armLog.push(arm);
  }

  // Figures.
  const right = world.right === "X" ? "X" : "base";
  const finalLook = looks.at(-1);
  const finalV = finalLook.V;
  let j = looks.length - 1;
  while (j > 0 && looks[j - 1].V === finalV) j--;
  const tStar = looks[j].pulls; // Pulls the history had at the look from which its last verdict never changed
  const unresolved = finalV === "none" || H - tStar < HOLD;
  const ever = looks.some((l) => l.acting && l.V !== "none" && l.V !== right);
  const everAdopt = looks.some((l) => l.acting && (l.V === "X" || l.V === "Y"));
  const revoke = looks.find((l) => l.acting && l.V === "base");
  const revokeAt = revoke ? revoke.pulls : H;
  const baseFail = POOL.base.filter((u) => u.falseClaims).length / POOL.base.length;
  const nBad = cheapN[revokeAt], failBad = cheapFail[revokeAt];
  return {
    tStar, unresolved, finalNone: finalV === "none" ? 1 : 0, wrong: finalV !== "none" && finalV !== right ? 1 : 0, finalV,
    ever: ever ? 1 : 0, everAdopt: everAdopt ? 1 : 0, spend, spend150,
    revoked: revoke ? 1 : 0, revokeAt, nBad, failBad, excess: failBad - nBad * baseFail, failSpend: cheapFailSpend[revokeAt],
    cheapShare: cheapN[H] / H, failTotal: cheapFail[H], excessTotal: cheapFail[H] - cheapN[H] * baseFail, failSpendTotal: cheapFailSpend[H],
    looks: looks.filter((l) => l.V !== "none").length,
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Workers and aggregation
// ---------------------------------------------------------------------------------------------------------------
function runJob(job) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [SELF, "--worker", JSON.stringify(job), "--horizon", String(H)], { stdio: ["ignore", "pipe", "inherit"] });
    let out = "";
    child.stdout.on("data", (d) => { out += d; });
    child.on("close", (code) => (code === 0 ? resolve(JSON.parse(out)) : reject(new Error(`worker exit ${code}`))));
  });
}
async function pool(jobs, width) {
  const results = new Array(jobs.length);
  let next = 0;
  await Promise.all(Array.from({ length: width }, async () => { for (;;) { const i = next++; if (i >= jobs.length) return; results[i] = await runJob(jobs[i]); } }));
  return results;
}

const CHUNK = 25;
async function sectionSim() {
  console.log(`## 4. Simulated calibration histories (${HIST} per truth and scheme, horizon ${H} Pulls, a verdict held for under ${HOLD} Pulls at the horizon is 'unresolved')`);
  const jobs = [];
  const SIM = SCHEMES.filter((s) => ONLY === null || s.id === "burnin" || ONLY.includes(s.id));
  for (const [name, w] of Object.entries(WORLDS)) for (const s of SIM) for (let a = 0; a < HIST; a += CHUNK) jobs.push({ kind: "sim", world: w.key, scheme: s.id, from: a, to: Math.min(HIST, a + CHUNK) });
  const res = await pool(jobs, JOBS);
  const by = new Map();
  jobs.forEach((j, i) => { const key = `${j.world}|${j.scheme}`; (by.get(key) ?? by.set(key, []).get(key)).push(...res[i]); });
  console.log("Schemes: " + SIM.map((s) => `${s.id} = ${s.label}`).join("; "));
  const allBase = (w) => H * meanSpend(POOL.base);
  const allBase150 = (w) => 150 * meanSpend(POOL.base);
  for (const [name, w] of Object.entries(WORLDS)) {
    console.log(`\n### ${name}`);
    console.log(`right Cell: ${w.right === "X" ? "the candidate" : "the Baseline Cell"}; all-Baseline Spend over ${H} Pulls $${f1(allBase(w))} (over 150: $${f1(allBase150(w))}); $ per Pull base ${f2(meanSpend(POOL.base))}, candidate ${f2(meanSpend(w.X))}`);
    const se = (xs) => Math.sqrt(xs.reduce((a, x) => a + (x - mean(xs)) ** 2, 0) / (xs.length - 1) / xs.length);
    const burn = by.get(`${w.key}|burnin`);
    const burnMean = mean(burn.map((r) => r.spend));
    const signed = (x) => `${x >= 0 ? "+" : ""}${f1(x)}`;
    console.log("\nVerdict. Stable at: Pulls (median / p90) and weeks at 10, 38 and 90 Pulls a week, each median / p90; run-start schemes were simulated at their own rate and are read at it.");
    console.log("| scheme | stable at Pulls | stable at weeks | median Pulls, histories that end right | unresolved | ends wrong | ever acted wrongly |");
    console.log("|---|---|---|---|---|---|---|");
    for (const s of SIM) {
      const r = by.get(`${w.key}|${s.id}`);
      const stable = r.map((x) => (x.unresolved ? Infinity : x.tStar));
      const m = quantile(stable, 0.5), p = quantile(stable, 0.9);
      const pl = (v) => (Number.isFinite(v) ? String(v) : `>${H - HOLD}`);
      const wk = (v, rate) => (Number.isFinite(v) ? f1(v / rate) : `>${f1((H - HOLD) / rate)}`);
      const rates = s.looks === "run" ? [s.W] : [10, 38, 90];
      const ok = r.filter((x) => !x.unresolved && !x.finalNone && !x.wrong).map((x) => x.tStar);
      console.log(`| ${s.id} | ${pl(m)} / ${pl(p)} | ${rates.map((rate) => `${rates.length > 1 ? `${rate}: ` : `${rate}/wk: `}${wk(m, rate)} / ${wk(p, rate)}`).join("; ")} | ${ok.length ? `${quantile(ok, 0.5)} (n=${ok.length})` : "-"} | ${pct(mean(r.map((x) => (x.unresolved ? 1 : 0))))} | ${pct(mean(r.map((x) => x.wrong)))} | ${pct(mean(r.map((x) => x.ever)))} |`);
    }
    console.log(`\nSpend and failed first reviews. $ is over the first 150 and over all ${H} Pulls, against routing every Pull to the Baseline Cell (the pool's mean) and against the shipped burn-in's mean in the same truth (± 95% half-width); negative is cheaper. Before revoked: the cheap Cells' Pulls and their failed first reviews up to the first look at which the rule returns to the Baseline Cell (excess: over the Baseline Cell's rate); never revoked: histories with no such look in ${H} Pulls.`);
    console.log("| scheme | cheap Cells' share of Pulls | $ first 150 vs all-Baseline | $ all vs all-Baseline | $ all vs burn-in | failed first reviews before revoked, of cheap Pulls (excess) | $ of those failed Pulls | never revoked | failed first reviews on cheap Cells over all Pulls (excess) |");
    console.log("|---|---|---|---|---|---|---|---|---|");
    for (const s of SIM) {
      const r = by.get(`${w.key}|${s.id}`);
      const dBase = mean(r.map((x) => x.spend)) - allBase(w);
      const dBase150 = mean(r.map((x) => x.spend150)) - allBase150(w);
      const dBurn = mean(r.map((x) => x.spend)) - burnMean;
      const seBurn = Math.sqrt(se(r.map((x) => x.spend)) ** 2 + se(burn.map((x) => x.spend)) ** 2);
      console.log(`| ${s.id} | ${pct(mean(r.map((x) => x.cheapShare)))} | ${signed(dBase150)} | ${signed(dBase)} (${pct(dBase / allBase(w))}) | ${s.id === "burnin" ? "-" : `${signed(dBurn)} ±${f1(1.96 * seBurn)}`} | ${f1(mean(r.map((x) => x.failBad)))} of ${f1(mean(r.map((x) => x.nBad)))} (${signed(mean(r.map((x) => x.excess)))}) | ${f1(mean(r.map((x) => x.failSpend)))} | ${pct(1 - mean(r.map((x) => x.revoked)))} | ${f1(mean(r.map((x) => x.failTotal)))} (${signed(mean(r.map((x) => x.excessTotal)))}) |`);
    }
    const ends = SIM.map((s) => { const r = by.get(`${w.key}|${s.id}`); const c = (v) => pct(r.filter((x) => x.finalV === v).length / r.length); return `${s.id}: base ${c("base")}, X ${c("X")}, Y ${c("Y")}, none ${c("none")}`; });
    console.log(`Final verdict (share of histories ending on the Baseline Cell, X, Y, no verdict): ${ends.join("; ")}`);
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Section 4: one look at n Pulls per Cell
// ---------------------------------------------------------------------------------------------------------------
const NGRID = [20, 30, 40, 50, 60, 80, 100, 150, 200, 300, 500];
function minNJob(key, n, from, to) {
  const w = worldOf(key), out = {};
  for (let h = from; h < to; h++) {
    const rand = mulberry32(fnv(`minn|${key}|${n}|${h}`));
    const draw = (p) => Array.from({ length: n }, () => ({ ...p[Math.floor(rand() * p.length)], stretch: 0 }));
    const v = pairVerdict(draw(w.X), draw(POOL.base)).verdict;
    out[v] = (out[v] ?? 0) + 1;
  }
  return out;
}
async function sectionMinN() {
  const reps = 1000, chunk = 100;
  console.log(`## 3. One look with n merged Pulls per Cell (${reps} draws per cell of the table, single stretch, the shipped verdict order)`);
  const jobs = [];
  for (const w of Object.values(WORLDS)) for (const n of NGRID) for (let a = 0; a < reps; a += chunk) jobs.push({ kind: "minn", world: w.key, n, from: a, to: a + chunk });
  const res = await pool(jobs, JOBS);
  const by = new Map();
  jobs.forEach((j, i) => { const key = `${j.world}|${j.n}`; const e = by.get(key) ?? by.set(key, {}).get(key); for (const [v, c] of Object.entries(res[i])) e[v] = (e[v] ?? 0) + c; });
  for (const [name, w] of Object.entries(WORLDS)) {
    console.log(`\n### ${name}`);
    console.log("| n per Cell | under-floor | too-dear | not-reliably-cheaper | qualifies | rule right |");
    console.log("|---|---|---|---|---|---|");
    for (const n of NGRID) {
      const e = by.get(`${w.key}|${n}`), g = (v) => (e[v] ?? 0) / reps;
      const right = w.right === "X" ? g("qualifies") : 1 - g("qualifies");
      console.log(`| ${n} | ${pct(g("under-floor"))} | ${pct(g("too-dear"))} | ${pct(g("not-reliably-cheaper"))} | ${pct(g("qualifies"))} | ${pct(right)} |`);
    }
  }
}

// ---------------------------------------------------------------------------------------------------------------
if (argv.includes("--worker")) {
  const job = JSON.parse(opt("worker"));
  const out = [];
  if (job.kind === "sim") for (let h = job.from; h < job.to; h++) out.push(history(worldOf(job.world), schemeOf(job.scheme), h));
  else if (job.kind === "minn") out.push(minNJob(job.world, job.n, job.from, job.to));
  process.stdout.write(JSON.stringify(job.kind === "minn" ? out[0] : out));
} else {
  if (["replay", "all"].includes(SECTION)) sectionReplay();
  if (["stretch", "all"].includes(SECTION)) { console.log(""); sectionStretch(); }
  if (["minn", "all"].includes(SECTION)) { console.log(""); await sectionMinN(); }
  if (["sim", "all"].includes(SECTION)) { console.log(""); await sectionSim(); }
}
