// What are the error rates of the one-challenger trial rule? — derive script for trial-rule-replay.md (issue #4577).
// Usage, from the repository root:  node docs/research/trial-rule-replay-derive.mjs [--histories 2000] [--jobs 13] [--W 38,10,90] [--Wd 38,10] [--Wf 38,10] [--section sanity|pools|grid|onelook|designs|floorbar|all]
// Reads docs/metrics/*.tsv of the checkout it sits in, through the Router's own modules (pull-attribution.mjs `compareCells`,
// `bootstrapDiffCI`, `bootUnit`, `TRIP_POINTS`; member-outcomes.mjs; tier-outcomes.mjs; ticket-router.mjs `MIN_N`), the same way
// cheap-first-calibration-derive.mjs (#4573) does, whose record reading, truths' resampling and run-start model this file copies.
// Seeded and deterministic: a history's draws come from mulberry32(fnv(truth|s|W|history)); the output does not depend on --jobs.
// Wall time at 2000 histories and --jobs 13: 15 to 28 minutes (all three W). The figures do not depend on --jobs.
// The look scheme and the cap C are not part of the seed: one history is simulated once and read under every look scheme and both
// caps, so the schemes are compared on the same histories (paired).
import { readFileSync, readdirSync } from "node:fs";
import { spawn } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const SELF = fileURLToPath(import.meta.url);
const S = (f) => pathToFileURL(`${ROOT}plugin/scripts/${f}`).href;
const PA = await import(S("pull-attribution.mjs"));
const { parseTsv, isImplementer } = await import(S("member-outcomes.mjs"));
const { parseTierOutcomes } = await import(S("tier-outcomes.mjs"));
const T = await import(S("ticket-router.mjs"));
const { attribute, generations, compareCells, bootstrapDiffCI, bootUnit, parseFeatures, mulberry32, TRIP_POINTS } = PA;
const { MIN_N } = T;
const ADOPT_RATIO = 0.75; // the OLD rule's line (ticket-router.mjs, not exported); used only by the sanity check, asserted against the file.
if (!/const ADOPT_RATIO = 0\.75;/.test(readFileSync(`${ROOT}plugin/scripts/ticket-router.mjs`, "utf8"))) throw new Error("ADOPT_RATIO is no longer 0.75 in ticket-router.mjs");
if (MIN_N !== 20 || TRIP_POINTS !== 15) throw new Error(`MIN_N ${MIN_N} / TRIP_POINTS ${TRIP_POINTS} are no longer 20 / 15`);

const argv = process.argv.slice(2);
const opt = (name, dflt) => { const i = argv.indexOf(`--${name}`); return i < 0 ? dflt : argv[i + 1]; };
const HIST = Number(opt("histories", 2000));
const JOBS = Number(opt("jobs", 13));
const WS = String(opt("W", "38,10,90")).split(",").map(Number); // Pulls a week; the first is the headline.
const SECTION = opt("section", "all");
const WD = String(opt("Wd", "38,10")).split(",").map(Number); // cadences of the designs section
const WF = String(opt("Wf", "38,10")).split(",").map(Number); // cadences of the floor-bar section
const ONELOOK_REPS = 1000;

const f1 = (x) => (Number.isFinite(x) ? x.toFixed(1) : "-");
const f2 = (x) => (Number.isFinite(x) ? x.toFixed(2) : "-");
const pct = (x) => `${(100 * x).toFixed(0)}%`;
const pct1 = (x) => `${(100 * x).toFixed(1)}%`;
const round4 = (x) => Math.round(x * 1e4) / 1e4;
const mean = (a) => a.reduce((s, x) => s + x, 0) / a.length;
const quantile = (a, p) => { const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(p * (s.length - 1) + 1e-9))]; };
const fnv = (s) => { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; };

// ---------------------------------------------------------------------------------------------------------------
// The record (as cheap-first-calibration-derive.mjs reads it), with each Pull's implementer Spend split out.
// ---------------------------------------------------------------------------------------------------------------
const read = (f) => readFileSync(`${ROOT}docs/metrics/${f}`, "utf8");
const features = parseFeatures(read("ticket-features.tsv"));
const members = parseTsv(read("member-outcomes.tsv"));
const verdicts = parseTierOutcomes(read("tier-outcomes.tsv"));
const all = attribute({ features, members, tiers: verdicts, windowStart: null });
const fitUnits = (units) => units.filter((u) => u.pull.exploration_draw !== "" || u.pull.sizing_src === "rule");
const order = generations(all);
const finalPulls = (cell) => fitUnits(all).filter((u) => u.status === "counted" && u.cell === cell && u.generation === order.get(cell)[0]);
// A Pull's implementer Spend: every implementer row booked to it (rescues included), as router-cost-and-saving-derive.mjs § 6 reads it.
const num = (x) => (x === "" || x === null || x === undefined ? 0 : Number(x));
const isImplRow = (r) => isImplementer(r.member) || /implementer/.test(r.subagentType) || r.role === "implementer";
const implOf = (u) => u.rows.filter(isImplRow).reduce((s, r) => s + num(r.cost), 0);
const slim = (u) => ({ spend: u.spend, impl: implOf(u), falseClaims: u.falseClaims, claims: u.claims, merged: u.merged, stretch: u.stretch });

const slowAll = finalPulls("slow-high");
const taskAll = finalPulls("task-high");
const smolAll = finalPulls("smol-high");
const baseStretches = new Set(slowAll.map((u) => u.stretch));
const taskShared = taskAll.filter((u) => baseStretches.has(u.stretch));
// The trial's pools: all of each Cell's counted Pulls of its newest generation. The incumbent is `task-high` (all 177 Pulls: a trial
// has no reason to read only the stretches `slow-high` happened to be drawn in).
const POOL = { task: taskAll.map(slim), slow: slowAll.map(slim), smol: smolAll.map(slim) };
for (const [k, p] of Object.entries(POOL)) if (!p.every((u) => u.merged && Number.isFinite(u.spend) && Number.isFinite(u.impl) && u.impl <= u.spend + 1e-9)) throw new Error(`pool ${k} holds an unmerged, unpriced or implementer-over-whole Pull`);
const meanOf = (p, k) => mean(p.map((u) => u[k]));
const failRate = (p) => p.filter((u) => u.falseClaims > 0).length / p.length;

// The truths. X is the challenger's pool, I the incumbent's (`task-high` throughout). `right`: what the rule should do.
// Two measured ratios of smol-high's implementer $ to task-high's: over ALL its counted merged Pulls (53, two model generations: the
// $1.42 of router-cost-and-saving.md, claude-haiku-4-5 $3.08 on 21 Pulls and claude-haiku-5-5 $0.33 on 32), and over the newest generation
// alone, the one the Fit reads and the T3 pool is made of.
const smolEvery = all.filter((u) => u.status === "counted" && u.merged && u.cell === "smol-high").map(slim);
const rhoAll = meanOf(smolEvery, "impl") / meanOf(POOL.task, "impl");
const rhoNew = meanOf(POOL.smol, "impl") / meanOf(POOL.task, "impl");
const scaleImpl = (rho) => POOL.task.map((u) => ({ ...u, impl: u.impl * rho, spend: u.spend - u.impl * (1 - rho) }));
// T4b: slow-high's Pulls with the downstream part (whole minus implementer) scaled by k so that the mean whole-PR Spend is 15% under task-high's.
const kDown = (0.85 * meanOf(POOL.task, "spend") - meanOf(POOL.slow, "impl")) / (meanOf(POOL.slow, "spend") - meanOf(POOL.slow, "impl"));
if (!(kDown > 0)) throw new Error("T4b is not constructible: the dearer Cell's implementer part alone exceeds the target whole-PR Spend");
const T4bX = POOL.slow.map((u) => ({ ...u, spend: u.impl + kDown * (u.spend - u.impl) }));
const WORLDS = [
  { key: "T1", label: "no difference: both arms `task-high`", X: POOL.task, right: "not adopt" },
  { key: "T2", label: "cheaper implementer, same downstream: `task-high`'s Pulls, implementer part x" + rhoAll.toFixed(3) + " (all-generation `smol-high` ratio)", X: scaleImpl(rhoAll), right: "adopt" },
  { key: "T2n", label: "as T2 with the implementer part x" + rhoNew.toFixed(3) + " (newest-generation `smol-high` ratio)", X: scaleImpl(rhoNew), right: "adopt" },
  { key: "T3", label: "cheaper implementer, worse downstream: `smol-high` (newest generation) against `task-high`", X: POOL.smol, right: "not adopt" },
  { key: "T4", label: "dearer implementer, as on the record: `slow-high` against `task-high`", X: POOL.slow, right: "not adopt" },
  { key: "T4b", label: "dearer implementer that pays back (hypothetical): `slow-high`, downstream part x" + kDown.toFixed(3) + ", whole-PR Spend 15% under `task-high`'s", X: T4bX, right: "adopt" },
];
const worldOf = (key) => WORLDS.find((w) => w.key === key);
const INC = POOL.task;
const incFail = failRate(INC); // the incumbent's failed-first-review rate, the yardstick of "above the incumbent's rate"

// ---------------------------------------------------------------------------------------------------------------
// The rule: one look. `cha` and `inc` are { units, wu, iu } (units for compareCells, whole-PR and implementer boot units).
// ---------------------------------------------------------------------------------------------------------------
const ci = (a, b) => bootstrapDiffCI(a, b, { seed: 1 }); // the Router's own bootstrap: 2000 resamples, seed 1, ends rounded to two places
/** n: the thinner arm's merged PRs in the shared stretches. Returns { n, nC, nB, ready, kind, via, both }.
 *  kind: adopt | revoke-usd | revoke-floor | none; floor takes precedence when both revoke conditions hold (`both`). */
function look(cha, inc) {
  const m = compareCells(cha.units, inc.units);
  const nC = m.cell.merged, nB = m.base.merged, n = Math.min(nC, nB);
  const out = { n, nC, nB, ready: nC >= MIN_N && nB >= MIN_N, kind: "none", via: null, both: false, m };
  return out;
}
function decide(r, cha, inc) {
  const m = r.m;
  const floor = m.underFloor;
  const whole = ci(cha.wu, inc.wu);
  const usdUp = whole !== null && whole[0] > 0;
  if (floor || usdUp) { r.kind = floor ? "revoke-floor" : "revoke-usd"; r.both = floor && usdUp; return r; }
  if (whole !== null && whole[1] < 0) { r.kind = "adopt"; r.via = "B"; return r; }
  const impl = ci(cha.iu, inc.iu);
  if (impl !== null && impl[1] < 0) { r.kind = "adopt"; r.via = "A"; return r; }
  return r;
}
// ---------------------------------------------------------------------------------------------------------------
// The floor with a margin B instead of TRIP_POINTS. `floorTrip` is pull-attribution.mjs `reachesMargin` (not exported) with B in place
// of TRIP_POINTS: the shared stretches, each adding its cross-product gap and weight in integers, and `>=` so that a gap of exactly the
// margin reads as a trip. B = 15 is asserted equal to compareCells' `underFloor` at every look. At B = 0 that `>=` also trips on a gap
// of exactly 0 (equal rates, with a claim on both sides); `strict` is the variant that trips on a gap above 0 only.
// ---------------------------------------------------------------------------------------------------------------
function floorTrip(cha, inc, B, strict = false) {
  const by = new Map();
  for (const [side, arm] of [["cell", cha], ["base", inc]]) for (const u of arm.units) {
    const e = by.get(u.stretch) ?? by.set(u.stretch, { cell: [0, 0, 0], base: [0, 0, 0] }).get(u.stretch); // units, claims, failed
    const a = e[side]; a[0]++; a[1] += u.claims; a[2] += u.falseClaims;
  }
  let gap = [0n, 1n], weight = [0n, 1n];
  for (const e of by.values()) {
    if (e.cell[0] === 0 || e.base[0] === 0) continue; // a stretch is shared when both sides have a Pull in it
    const [c, b] = [{ claims: e.cell[1], failed: e.cell[2] }, { claims: e.base[1], failed: e.base[2] }];
    if (c.claims === 0 || b.claims === 0) continue;
    const n = BigInt(c.claims + b.claims);
    gap = [gap[0] * n + BigInt(c.failed * b.claims - b.failed * c.claims) * gap[1], gap[1] * n];
    weight = [weight[0] * n + BigInt(c.claims * b.claims) * weight[1], weight[1] * n];
  }
  if (!(weight[0] > 0n)) return false;
  const lhs = 100n * gap[0] * weight[1], rhs = BigInt(B) * weight[0] * gap[1];
  return strict ? lhs > rhs : lhs >= rhs;
}
// Floor variants: the margin B in points, `>=` unless marked strict (">").
const FLOOR_BARS = [{ id: "15", B: 15 }, { id: "10", B: 10 }, { id: "5", B: 5 }, { id: "4", B: 4 }, { id: "3", B: 3 }, { id: "2", B: 2 }, { id: "1", B: 1 }, { id: "0", B: 0 }, { id: "0>", B: 0, strict: true }];
/** The decision of every floor variant at one look (the ADOPT test's floor condition and the REVOKE floor test use the same B). */
function decideBars(r, cha, inc) {
  const whole = ci(cha.wu, inc.wu);
  const usdUp = whole !== null && whole[0] > 0;
  let implLow = null;
  const out = {};
  for (const f of FLOOR_BARS) {
    const floor = floorTrip(cha, inc, f.B, f.strict);
    if (f.id === "15" && floor !== r.m.underFloor) throw new Error("floorTrip(15) disagrees with compareCells underFloor");
    if (floor || usdUp) { out[f.id] = { kind: floor ? "revoke-floor" : "revoke-usd", via: null, both: floor && usdUp }; continue; }
    if (whole !== null && whole[1] < 0) { out[f.id] = { kind: "adopt", via: "B", both: false }; continue; }
    implLow ??= (() => { const x = ci(cha.iu, inc.iu); return x !== null && x[1] < 0; })();
    out[f.id] = implLow ? { kind: "adopt", via: "A", both: false } : { kind: "none", via: null, both: false };
  }
  return out;
}
const unitsOf = (arm, u) => { arm.units.push(u); arm.wu.push(bootUnit(u, "usd")); arm.iu.push({ value: u.impl, per: 1, weigh: 1, stretch: u.stretch }); };
const newArm = () => ({ units: [], wu: [], iu: [] });

// ---------------------------------------------------------------------------------------------------------------
// Run starts: renewed from the recorded gaps, as in #4573; Pulls spaced evenly at W a week.
// ---------------------------------------------------------------------------------------------------------------
function runGaps() {
  const runs = readdirSync(`${ROOT}docs/metrics/runs`).filter((d) => /^\d{4}-\d\d-\d\dT\d{6}Z$/.test(d)).sort();
  const ts = runs.map((d) => Date.parse(d.replace(/^(\d{4}-\d\d-\d\d)T(\d\d)(\d\d)(\d\d)Z$/, "$1T$2:$3:$4Z")));
  return ts.slice(1).map((t, i) => (t - ts[i]) / 36e5);
}
const RUN_GAPS = runGaps();

// ---------------------------------------------------------------------------------------------------------------
// One simulated history, read under both look schemes and both caps.
// ---------------------------------------------------------------------------------------------------------------
const MILESTONES = [20, 40, 60, 80, 100];
const CAPS = [40, 100];
const SCHEMES = ["every", "milestones"];
/** A history: the challenger takes each Pull with probability s (independent draws), a look at every run start (phase 0), no
 *  look before each arm holds MIN_N merged in the shared stretches. Returns, per look scheme, { ev, caps }: ev the first verdict
 *  { li, kind, via, both, n, nC, nB, pulls, chaPulls, chaFail } (li: the look's index in that scheme), caps[C] the snapshot of the
 *  first look at which the thinner arm holds C merged. A verdict counts for cap C when ev.li <= caps[C].li (or caps[C] never came). */
function history(world, s, W, h) {
  const rand = mulberry32(fnv(`${world.key}|${s}|${W}|${h}`));
  const randRun = mulberry32(fnv(`run|${world.key}|${s}|${W}|${h}`));
  const dt = 168 / W; // hours between Pulls
  const cha = newArm(), inc = newArm();
  let chaFail = 0, chaPulls = 0;
  const st = Object.fromEntries(SCHEMES.map((id) => [id, { done: false, ev: null, caps: {}, li: 0, ptr: 0 }]));
  let tNext = randRun() * RUN_GAPS[Math.floor(randRun() * RUN_GAPS.length)];
  let lastLook = 0;
  const doLook = (pulls) => {
    const r = look(cha, inc);
    if (!r.ready) return;
    let decided = false;
    for (const id of SCHEMES) {
      const x = st[id];
      if (x.done) continue;
      if (id === "milestones") { if (r.n < MILESTONES[x.ptr]) continue; while (x.ptr < MILESTONES.length && MILESTONES[x.ptr] <= r.n) x.ptr++; }
      if (!decided) { decide(r, cha, inc); decided = true; }
      x.li++;
      const snap = { li: x.li, n: r.n, nC: r.nC, nB: r.nB, pulls, chaPulls, chaFail };
      for (const C of CAPS) if (r.n >= C && x.caps[C] === undefined) x.caps[C] = snap;
      if (r.kind !== "none") { x.ev = { ...snap, kind: r.kind, via: r.via, both: r.both }; x.done = true; }
      else if (x.caps[CAPS.at(-1)] !== undefined) x.done = true;
    }
  };
  for (let k = 1; ; k++) {
    const tau = (k - 0.5) * dt;
    while (tNext <= tau) {
      if (k - 1 > lastLook) { lastLook = k - 1; doLook(k - 1); }
      tNext += RUN_GAPS[Math.floor(randRun() * RUN_GAPS.length)];
    }
    if (SCHEMES.every((id) => st[id].done)) break;
    if (k > 5000) throw new Error(`history ${world.key}|${s}|${W}|${h} did not finish in 5000 Pulls`);
    const arm = rand() < s ? "cha" : "inc";
    const pool = arm === "cha" ? world.X : INC;
    const u = { ...pool[Math.floor(rand() * pool.length)], stretch: Math.floor((k - 1) / W) };
    unitsOf(arm === "cha" ? cha : inc, u);
    if (arm === "cha") { chaPulls++; if (u.falseClaims > 0) chaFail++; }
  }
  return Object.fromEntries(SCHEMES.map((id) => [id, { ev: st[id].ev, caps: st[id].caps }]));
}

// ---------------------------------------------------------------------------------------------------------------
// Designs D1 and D2: the same ADOPT and REVOKE tests, fired at different looks. One history per (truth, s, W, h), the same draws as
// `history` (same seed), run on until the thinner arm holds 100 merged, recording the decision at each milestone look (the first phase 0
// at or past 20, 40, 60, 80, 100 merged per arm; one look serves several milestones when the count jumps).
//   D1 single look: no look before C; at the first phase 0 with n >= C one look: adopt if the ADOPT test passes, else revoke if the
//      REVOKE test passes, else refuse.
//   D2 revoke early, adopt once: REVOKE only at the milestone looks below C; ADOPT only at C; at C: adopt, else revoke, else refuse.
// (ADOPT and REVOKE are exclusive at one look, so "adopt else revoke" is the single decision `decide` returns.)
// ---------------------------------------------------------------------------------------------------------------
const DESIGN_CAPS = [40, 60, 100];
const DESIGNS = ["D1", "D2"];
function history2(world, s, W, h, bars = false) {
  const rand = mulberry32(fnv(`${world.key}|${s}|${W}|${h}`));
  const randRun = mulberry32(fnv(`run|${world.key}|${s}|${W}|${h}`));
  const dt = 168 / W;
  const cha = newArm(), inc = newArm();
  let chaFail = 0, chaPulls = 0, ptr = 0, done = false, lastLook = 0;
  const looks = [];
  let tNext = randRun() * RUN_GAPS[Math.floor(randRun() * RUN_GAPS.length)];
  const doLook = (pulls) => {
    const r = look(cha, inc);
    if (!r.ready || r.n < MILESTONES[ptr]) return;
    while (ptr < MILESTONES.length && MILESTONES[ptr] <= r.n) ptr++;
    if (bars) { const dec = decideBars(r, cha, inc); looks.push({ n: r.n, nC: r.nC, nB: r.nB, pulls, chaPulls, chaFail, dec }); }
    else { decide(r, cha, inc); looks.push({ n: r.n, nC: r.nC, nB: r.nB, pulls, chaPulls, chaFail, kind: r.kind, via: r.via, both: r.both }); }
    if (r.n >= MILESTONES.at(-1)) done = true;
  };
  for (let k = 1; ; k++) {
    const tau = (k - 0.5) * dt;
    while (tNext <= tau) {
      if (k - 1 > lastLook) { lastLook = k - 1; doLook(k - 1); }
      tNext += RUN_GAPS[Math.floor(randRun() * RUN_GAPS.length)];
    }
    if (done) break;
    if (k > 5000) throw new Error(`history2 ${world.key}|${s}|${W}|${h} did not finish in 5000 Pulls`);
    const arm = rand() < s ? "cha" : "inc";
    const pool = arm === "cha" ? world.X : INC;
    const u = { ...pool[Math.floor(rand() * pool.length)], stretch: Math.floor((k - 1) / W) };
    unitsOf(arm === "cha" ? cha : inc, u);
    if (arm === "cha") { chaPulls++; if (u.falseClaims > 0) chaFail++; }
  }
  return looks;
}
/** The outcome of a design at cap C from a history's milestone looks: a look { kind: adopt | revoke-usd | revoke-floor | refused, ... }. */
function designOutcome(looks, design, C, bar = null) {
  for (let L of looks) {
    if (bar !== null) L = { ...L, ...L.dec[bar] };
    if (L.n >= C) return L.kind === "none" ? { ...L, kind: "refused" } : L;
    if (design === "D2" && L.kind.startsWith("revoke")) return L;
  }
  throw new Error("history ended before the cap look");
}

/** The outcome of one history's scheme under cap C: { kind, via, both, n, nC, nB, pulls, chaPulls, chaFail } with kind adopt | revoke-usd | revoke-floor | refused. */
function outcome(rec, C) {
  const cap = rec.caps[C];
  if (rec.ev && (cap === undefined || rec.ev.li <= cap.li)) return rec.ev;
  return { ...cap, kind: "refused", via: null, both: false };
}

// ---------------------------------------------------------------------------------------------------------------
// One look at n merged PRs per arm, no history: the new rule's single-look error rates, and the old rule's (sanity check).
// ---------------------------------------------------------------------------------------------------------------
function oneLookJob(key, n, from, to) {
  const w = worldOf(key), out = {};
  for (let h = from; h < to; h++) {
    const rand = mulberry32(fnv(`onelook|${key}|${n}|${h}`));
    const cha = newArm(), inc = newArm();
    for (let i = 0; i < n; i++) unitsOf(cha, { ...w.X[Math.floor(rand() * w.X.length)], stretch: 0 });
    for (let i = 0; i < n; i++) unitsOf(inc, { ...INC[Math.floor(rand() * INC.length)], stretch: 0 });
    const r = decide(look(cha, inc), cha, inc);
    const k = r.kind === "none" ? "none" : r.kind;
    out[k] = (out[k] ?? 0) + 1;
  }
  return out;
}

// The sanity check: #4573's one-look table (cheap-first-calibration.md § 4) re-run under the OLD rule (ADOPT_RATIO 0.75, ticket-router
// `judge` order) on #4573's own pools (`slow-high` as Baseline, `task-high` in the stretches `slow-high` was drawn in, $ scaled), with its
// seeds `minn|key|n|h`. The published figures are the percentages in that note; they must reproduce to the percent.
const OLD = (() => {
  const base = slowAll.map(slim), task = taskShared.map(slim), smol = smolAll.map(slim);
  const m = (p) => mean(p.map((u) => u.spend));
  const scaled = (p, target) => { const c = (target * m(base)) / m(p); return p.map((u) => ({ ...u, spend: u.spend * c })); };
  return { base, worlds: { T1b: scaled(task, 0.65), T2: smol, T3: base } };
})();
function oldPairVerdict(cellU, baseU) {
  const mm = compareCells(cellU, baseU);
  if (mm.cell.merged < MIN_N || mm.base.merged < MIN_N) return "too-few";
  if (mm.underFloor) return "under-floor";
  const printed = (side) => (side.usd_per_merged === null ? Infinity : round4(side.usd_per_merged));
  if (printed(mm.cell) > ADOPT_RATIO * printed(mm.base)) return "too-dear";
  const r = bootstrapDiffCI(cellU.map((u) => bootUnit(u, "usd")), baseU.map((u) => bootUnit(u, "usd")), { seed: 1 });
  return r !== null && r[1] < 0 ? "qualifies" : "not-reliably-cheaper";
}
function sanityJob(key, n, from, to) {
  const out = {};
  for (let h = from; h < to; h++) {
    const rand = mulberry32(fnv(`minn|${key}|${n}|${h}`));
    const draw = (p) => Array.from({ length: n }, () => ({ ...p[Math.floor(rand() * p.length)], stretch: 0 }));
    const v = oldPairVerdict(draw(OLD.worlds[key]), draw(OLD.base));
    out[v] = (out[v] ?? 0) + 1;
  }
  return out;
}
// Published in cheap-first-calibration.md § 4 (percent of 1000 draws): [under-floor, too-dear, not-reliably-cheaper, qualifies].
const PUBLISHED = { "T1b|20": [44, 9, 11, 37], "T1b|100": [16, 3, 0, 81], "T2|20": [97, 0, 1, 3], "T3|20": [15, 76, 7, 3], "T3|100": [1, 99, 0, 0] };

// ---------------------------------------------------------------------------------------------------------------
// Workers
// ---------------------------------------------------------------------------------------------------------------
function runJob(job) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [SELF, "--worker", JSON.stringify(job)], { stdio: ["ignore", "pipe", "inherit"] });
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
const CHUNK = 10;
const merge = (jobs, res) => { const by = new Map(); jobs.forEach((j, i) => { const key = j.group; const e = by.get(key) ?? by.set(key, []).get(key); if (Array.isArray(res[i])) e.push(...res[i]); else e.push(res[i]); }); return by; };

// ---------------------------------------------------------------------------------------------------------------
// Sections
// ---------------------------------------------------------------------------------------------------------------
function sectionPools() {
  console.log("## Pools and truths");
  console.log("Counted Pulls of each Cell's newest generation, every one merged. Implementer $ is the sum of the Pull's implementer member rows (the router-cost-and-saving derive's split); whole-PR $ is the Pull's Spend.");
  const spendExact = [["task-high", taskAll], ["slow-high", slowAll], ["smol-high", smolAll]].map(([c, us]) => `${c} ${us.filter((u) => Math.abs(u.rows.reduce((s, r) => s + num(r.cost), 0) - u.spend) < 1e-6).length}/${us.length}`).join(", ");
  console.log(`Pulls whose member rows sum to the Pull's Spend: ${spendExact}.`);
  console.log("| pool | Pulls | whole-PR $ per PR | implementer $ per PR | downstream $ per PR | implementer share | failed first review |");
  console.log("|---|---|---|---|---|---|---|");
  const row = (name, p) => console.log(`| ${name} | ${p.length} | ${f2(meanOf(p, "spend"))} | ${f2(meanOf(p, "impl"))} | ${f2(meanOf(p, "spend") - meanOf(p, "impl"))} | ${pct(meanOf(p, "impl") / meanOf(p, "spend"))} | ${p.filter((u) => u.falseClaims > 0).length} (${pct(failRate(p))}) |`);
  row("`task-high` (the incumbent)", POOL.task);
  row("`slow-high`", POOL.slow);
  row("`smol-high` (`claude-haiku-5-5`)", POOL.smol);
  console.log(`\nT2 construction: smol-high's implementer $ over task-high's. All its 53 counted merged Pulls (two generations): ${f2(meanOf(smolEvery, "impl"))} / ${f2(meanOf(POOL.task, "impl"))} = ${rhoAll.toFixed(3)} (whole-PR $ ${f2(meanOf(smolEvery, "spend"))}). Newest generation alone (32 Pulls): ${f2(meanOf(POOL.smol, "impl"))} / ${f2(meanOf(POOL.task, "impl"))} = ${rhoNew.toFixed(3)}. Each resampled task-high Pull keeps its downstream part and its fail flag; only its implementer part is multiplied by the ratio (T2 uses the first, T2n the second).`);
  console.log(`T4b construction: slow-high's implementer part kept; its downstream part (whole minus implementer) multiplied by k = (0.85 x ${f2(meanOf(POOL.task, "spend"))} - ${f2(meanOf(POOL.slow, "impl"))}) / ${f2(meanOf(POOL.slow, "spend") - meanOf(POOL.slow, "impl"))} = ${kDown.toFixed(3)}; fail flags unchanged.`);
  console.log("\nTruths, as the arms see them (challenger X against the incumbent `task-high`):");
  console.log("| truth | what it is | right answer | X whole-PR $ (ratio to incumbent) | X implementer $ (ratio) | X failed first review (incumbent) |");
  console.log("|---|---|---|---|---|---|");
  for (const w of WORLDS) console.log(`| ${w.key} | ${w.label} | ${w.right} | ${f2(meanOf(w.X, "spend"))} (${f2(meanOf(w.X, "spend") / meanOf(INC, "spend"))}) | ${f2(meanOf(w.X, "impl"))} (${f2(meanOf(w.X, "impl") / meanOf(INC, "impl"))}) | ${pct(failRate(w.X))} (${pct(incFail)}) |`);
  console.log(`\nFloor: ${TRIP_POINTS} points. MIN_N ${MIN_N}. Run-start gaps (hours): ${RUN_GAPS.length} gaps, median ${f1(quantile(RUN_GAPS, 0.5))}, p90 ${f1(quantile(RUN_GAPS, 0.9))}.`);
}

async function sectionSanity() {
  console.log("## Sanity check: #4573's one-look table, reproduced under the old rule");
  console.log(`Old rule (ADOPT_RATIO ${ADOPT_RATIO}, shipped verdict order), #4573's pools (\`slow-high\` as Baseline Cell, \`task-high\` in the stretches \`slow-high\` was drawn in, $ scaled to 0.65 for T1b), its seeds, ${ONELOOK_REPS} draws per cell, one stretch. Published = the percentages printed in cheap-first-calibration.md § 4.`);
  const jobs = [];
  for (const id of Object.keys(PUBLISHED)) { const [key, n] = id.split("|"); for (let a = 0; a < ONELOOK_REPS; a += 100) jobs.push({ kind: "sanity", key, n: Number(n), from: a, to: a + 100, group: id }); }
  const by = merge(jobs, await pool(jobs, JOBS));
  console.log("| truth | n per Cell | figure | under-floor | too-dear | not-reliably-cheaper | qualifies |");
  console.log("|---|---|---|---|---|---|---|");
  let ok = true;
  for (const [id, pub] of Object.entries(PUBLISHED)) {
    const [key, n] = id.split("|");
    const tot = {}; for (const e of by.get(id)) for (const [v, c] of Object.entries(e)) tot[v] = (tot[v] ?? 0) + c;
    const got = ["under-floor", "too-dear", "not-reliably-cheaper", "qualifies"].map((v) => Math.round((100 * (tot[v] ?? 0)) / ONELOOK_REPS));
    const same = got.every((g, i) => g === pub[i]);
    ok &&= same;
    console.log(`| ${key} | ${n} | published | ${pub.map((x) => `${x}%`).join(" | ")} |`);
    console.log(`| ${key} | ${n} | reproduced${same ? " (identical)" : " (DIFFERS)"} | ${got.map((x) => `${x}%`).join(" | ")} |`);
  }
  console.log(ok ? "\nAll published figures reproduce to the percent." : "\nSOME PUBLISHED FIGURES DID NOT REPRODUCE.");
}

async function sectionOneLook() {
  console.log("## One look at n merged PRs per arm, new rule, no history");
  console.log(`${ONELOOK_REPS} draws per cell, one stretch, equal arms. This is a single look: what repeated looks add is the grid below.`);
  const NS = [20, 40, 60, 100];
  const jobs = [];
  for (const w of WORLDS) for (const n of NS) for (let a = 0; a < ONELOOK_REPS; a += 100) jobs.push({ kind: "onelook", key: w.key, n, from: a, to: a + 100, group: `${w.key}|${n}` });
  const by = merge(jobs, await pool(jobs, JOBS));
  console.log("| truth | n per arm | adopt | revoke by usd | revoke by floor | no verdict |");
  console.log("|---|---|---|---|---|---|");
  for (const w of WORLDS) for (const n of NS) {
    const tot = {}; for (const e of by.get(`${w.key}|${n}`)) for (const [v, c] of Object.entries(e)) tot[v] = (tot[v] ?? 0) + c;
    const g = (v) => pct((tot[v] ?? 0) / ONELOOK_REPS);
    console.log(`| ${w.key} | ${n} | ${g("adopt")} | ${g("revoke-usd")} | ${g("revoke-floor")} | ${g("none")} |`);
  }
}

const SCHEME_NAME = { every: "every phase 0", milestones: "milestones" };
async function sectionGrid(W) {
  console.log(`## Grid at ${W} Pulls a week (${HIST} histories per truth x s, each read under both look schemes and both caps)`);
  const jobs = [];
  for (const w of WORLDS) for (const s of [1 / 2, 1 / 3]) for (let a = 0; a < HIST; a += CHUNK) jobs.push({ kind: "hist", key: w.key, s, W, from: a, to: Math.min(HIST, a + CHUNK), group: `${w.key}|${s}` });
  const by = merge(jobs, await pool(jobs, JOBS));
  const sName = (s) => (s === 1 / 2 ? "1/2" : "1/3");
  const cell = (recs, scheme, C) => {
    const os = recs.map((r) => outcome(r[scheme], C));
    const share = (f) => os.filter(f).length / os.length;
    const exc = os.map((o) => o.chaFail - o.chaPulls * incFail);
    return {
      adopt: share((o) => o.kind === "adopt"), usd: share((o) => o.kind === "revoke-usd"), floor: share((o) => o.kind === "revoke-floor"), refused: share((o) => o.kind === "refused"),
      viaA: share((o) => o.kind === "adopt" && o.via === "A"), viaB: share((o) => o.kind === "adopt" && o.via === "B"), both: share((o) => o.both),
      looks: quantile(os.map((o) => o.li), 0.5), nC: quantile(os.map((o) => o.nC), 0.5), nB: quantile(os.map((o) => o.nB), 0.5), pulls: quantile(os.map((o) => o.pulls), 0.5),
      exc: mean(exc), chaPulls: mean(os.map((o) => o.chaPulls)), chaFail: mean(os.map((o) => o.chaFail)),
    };
  };
  for (const w of WORLDS) {
    console.log(`\n### ${w.key} ${w.label} (right answer: ${w.right})`);
    console.log("| s | C | looks | adopt (via implementer only, A / whole-PR, B) | revoke by usd | revoke by floor | refused at cap | median merged per arm at verdict (challenger / incumbent) | median looks / Pulls at verdict | failed first reviews above the incumbent's rate, before the verdict |");
    console.log("|---|---|---|---|---|---|---|---|---|---|");
    for (const s of [1 / 2, 1 / 3]) for (const C of CAPS) for (const sch of SCHEMES) {
      const c = cell(by.get(`${w.key}|${s}`), sch, C);
      console.log(`| ${sName(s)} | ${C} | ${SCHEME_NAME[sch]} | ${pct(c.adopt)} (${pct(c.viaA)} / ${pct(c.viaB)}) | ${pct(c.usd)} | ${pct(c.floor)} | ${pct(c.refused)} | ${c.nC} / ${c.nB} | ${c.looks} / ${c.pulls} | ${c.exc >= 0 ? "+" : ""}${f1(c.exc)} of ${f1(c.chaPulls)} challenger Pulls |`);
    }
  }
  console.log("\n### Truth 1 (no difference), the false-adopt and false-trip rates (percent of histories; the right outcome is anything but adopt, and a trip costs only the trial)");
  console.log("| s | C | looks | false adopt | of which via implementer only (A) | via whole-PR (B) | false trip, usd | false trip, floor | of which also usd | refused at cap |");
  console.log("|---|---|---|---|---|---|---|---|---|---|");
  for (const s of [1 / 2, 1 / 3]) for (const C of CAPS) for (const sch of SCHEMES) {
    const c = cell(by.get(`T1|${s}`), sch, C);
    console.log(`| ${sName(s)} | ${C} | ${SCHEME_NAME[sch]} | ${pct1(c.adopt)} | ${pct1(c.viaA)} | ${pct1(c.viaB)} | ${pct1(c.usd)} | ${pct1(c.floor)} | ${pct1(c.both)} | ${pct1(c.refused)} |`);
  }
  console.log(`\nMonte Carlo error: ${HIST} histories, so a share near 50% is +-${(196 * Math.sqrt(0.25 / HIST)).toFixed(1)} points, near 10% +-${(196 * Math.sqrt(0.09 / HIST)).toFixed(1)}, near 3% +-${(196 * Math.sqrt(0.0291 / HIST)).toFixed(1)}.`);
}

async function sectionDesigns(W) {
  console.log(`## Designs D1 and D2 at ${W} Pulls a week (${HIST} histories per truth x s, the same histories as the grid)`);
  const jobs = [];
  for (const w of WORLDS) for (const s of [1 / 2, 1 / 3]) for (let a = 0; a < HIST; a += CHUNK) jobs.push({ kind: "hist2", key: w.key, s, W, from: a, to: Math.min(HIST, a + CHUNK), group: `${w.key}|${s}` });
  const by = merge(jobs, await pool(jobs, JOBS));
  const sName = (s) => (s === 1 / 2 ? "1/2" : "1/3");
  const cellOf = (key, s, design, C) => {
    const os = by.get(`${key}|${s}`).map((looks) => designOutcome(looks, design, C));
    const share = (f) => os.filter(f).length / os.length;
    return {
      adopt: share((o) => o.kind === "adopt"), viaA: share((o) => o.kind === "adopt" && o.via === "A"), viaB: share((o) => o.kind === "adopt" && o.via === "B"),
      usd: share((o) => o.kind === "revoke-usd"), floor: share((o) => o.kind === "revoke-floor"), refused: share((o) => o.kind === "refused"),
      nC: quantile(os.map((o) => o.nC), 0.5), nB: quantile(os.map((o) => o.nB), 0.5), pulls: quantile(os.map((o) => o.pulls), 0.5),
      exc: mean(os.map((o) => o.chaFail - o.chaPulls * incFail)), chaPulls: mean(os.map((o) => o.chaPulls)),
    };
  };
  for (const w of WORLDS) {
    console.log(`\n### ${w.key} ${w.label} (right answer: ${w.right})`);
    console.log("| s | C | design | adopt (via implementer only, A / whole-PR, B) | revoke by usd | revoke by floor | refused at cap | median merged per arm at verdict (challenger / incumbent) | median Pulls at verdict | failed first reviews above the incumbent's rate, before the verdict |");
    console.log("|---|---|---|---|---|---|---|---|---|---|");
    for (const s of [1 / 2, 1 / 3]) for (const C of DESIGN_CAPS) for (const d of DESIGNS) {
      const c = cellOf(w.key, s, d, C);
      console.log(`| ${sName(s)} | ${C} | ${d} | ${pct(c.adopt)} (${pct(c.viaA)} / ${pct(c.viaB)}) | ${pct(c.usd)} | ${pct(c.floor)} | ${pct(c.refused)} | ${c.nC} / ${c.nB} | ${c.pulls} | ${c.exc >= 0 ? "+" : ""}${f1(c.exc)} of ${f1(c.chaPulls)} challenger Pulls |`);
    }
  }
  console.log(`\n### Summary at ${W} Pulls a week: the figures the choice turns on (percent of histories)`);
  console.log("T4 revoked = revoke by usd + by floor. Meets: T1 adopt and T3 adopt both at or under 5%.");
  console.log("| s | C | design | T1 adopt | T3 adopt | meets | T2 adopt | T2n adopt | T4b adopt | T4 revoked | T4 refused | T1 trip (usd + floor) |");
  console.log("|---|---|---|---|---|---|---|---|---|---|---|---|");
  for (const s of [1 / 2, 1 / 3]) for (const C of DESIGN_CAPS) for (const d of DESIGNS) {
    const g = (k) => cellOf(k, s, d, C);
    const t1 = g("T1"), t3 = g("T3"), t4 = g("T4");
    const meets = t1.adopt <= 0.05 && t3.adopt <= 0.05;
    console.log(`| ${sName(s)} | ${C} | ${d} | ${pct1(t1.adopt)} | ${pct1(t3.adopt)} | ${meets ? "yes" : "no"} | ${pct1(g("T2").adopt)} | ${pct1(g("T2n").adopt)} | ${pct1(g("T4b").adopt)} | ${pct1(t4.usd + t4.floor)} | ${pct1(t4.refused)} | ${pct1(t1.usd + t1.floor)} |`);
  }
  console.log(`\nMonte Carlo error: ${HIST} histories, so a share near 50% is +-${(196 * Math.sqrt(0.25 / HIST)).toFixed(1)} points, near 10% +-${(196 * Math.sqrt(0.09 / HIST)).toFixed(1)}, near 3% +-${(196 * Math.sqrt(0.0291 / HIST)).toFixed(1)}.`);
}

// ---------------------------------------------------------------------------------------------------------------
// The floor bar: the REVOKE floor test and the floor condition inside ADOPT at a fail-rate gap of B points instead of 15.
// ---------------------------------------------------------------------------------------------------------------
const BAR_DESIGNS = [{ d: "D2", C: 60 }, { d: "D2", C: 100 }, { d: "D1", C: 60 }];
const BAR_TABLE = ["15", "10", "5", "0", "0>"];
const barName = (id) => (id === "0>" ? "0 (strict, gap > 0)" : id === "0" ? "0 (gap >= 0)" : id);
async function sectionFloorBar(W) {
  console.log(`## The floor bar at ${W} Pulls a week (s = 1/2, ${HIST} histories per truth; the same histories as the grid)`);
  const jobs = [];
  const truths = ["T1", "T2n", "T4b", "T3"];
  for (const key of truths) for (let a = 0; a < HIST; a += CHUNK) jobs.push({ kind: "hist3", key, s: 1 / 2, W, from: a, to: Math.min(HIST, a + CHUNK), group: key });
  const by = merge(jobs, await pool(jobs, JOBS));
  const cellOf = (key, design, C, bar) => {
    const os = by.get(key).map((looks) => designOutcome(looks, design, C, bar));
    const share = (f) => os.filter(f).length / os.length;
    return {
      adopt: share((o) => o.kind === "adopt"), viaA: share((o) => o.kind === "adopt" && o.via === "A"), viaB: share((o) => o.kind === "adopt" && o.via === "B"),
      usd: share((o) => o.kind === "revoke-usd"), floor: share((o) => o.kind === "revoke-floor"), refused: share((o) => o.kind === "refused"),
      nC: quantile(os.map((o) => o.nC), 0.5), nB: quantile(os.map((o) => o.nB), 0.5),
    };
  };
  for (const key of truths) {
    const w = worldOf(key);
    console.log(`\n### ${w.key} ${w.label} (right answer: ${w.right})`);
    console.log("| design | C | floor bar B | adopt (via implementer only, A / whole-PR, B) | revoke by usd | revoke by floor | refused at cap | median merged per arm at verdict (challenger / incumbent) |");
    console.log("|---|---|---|---|---|---|---|---|");
    for (const { d, C } of BAR_DESIGNS) for (const b of BAR_TABLE) {
      const c = cellOf(key, d, C, b);
      console.log(`| ${d} | ${C} | ${barName(b)} | ${pct(c.adopt)} (${pct(c.viaA)} / ${pct(c.viaB)}) | ${pct(c.usd)} | ${pct(c.floor)} | ${pct(c.refused)} | ${c.nC} / ${c.nB} |`);
    }
  }
  console.log(`\n### Floor share and adoption by bar at ${W} Pulls a week (percent of histories)`);
  console.log("floor = revoked by the floor test, any look of the design. T1 is an equal Cell, T2n and T4b are good Cells.");
  console.log("| design | C | B | T1 floor | T1 adopt | T2n floor | T2n adopt | T4b floor | T4b adopt | T3 floor | T3 adopt |");
  console.log("|---|---|---|---|---|---|---|---|---|---|---|");
  for (const { d, C } of BAR_DESIGNS) for (const b of BAR_TABLE) {
    const g = (k) => cellOf(k, d, C, b);
    const [t1, t2, t4, t3] = [g("T1"), g("T2n"), g("T4b"), g("T3")];
    console.log(`| ${d} | ${C} | ${barName(b)} | ${pct1(t1.floor)} | ${pct1(t1.adopt)} | ${pct1(t2.floor)} | ${pct1(t2.adopt)} | ${pct1(t4.floor)} | ${pct1(t4.adopt)} | ${pct1(t3.floor)} | ${pct1(t3.adopt)} |`);
  }
  console.log(`\n### D2 at C = 60, every integer bar, at ${W} Pulls a week (percent of histories)`);
  console.log("| B | T2n adopt | T2n floor | T1 floor | T1 adopt | T4b adopt | T3 adopt |");
  console.log("|---|---|---|---|---|---|---|");
  for (const f of FLOOR_BARS) {
    const g = (k) => cellOf(k, "D2", 60, f.id);
    console.log(`| ${barName(f.id)} | ${pct1(g("T2n").adopt)} | ${pct1(g("T2n").floor)} | ${pct1(g("T1").floor)} | ${pct1(g("T1").adopt)} | ${pct1(g("T4b").adopt)} | ${pct1(g("T3").adopt)} |`);
  }
  console.log(`\nMonte Carlo error: ${HIST} histories, so a share near 50% is +-${(196 * Math.sqrt(0.25 / HIST)).toFixed(1)} points, near 10% +-${(196 * Math.sqrt(0.09 / HIST)).toFixed(1)}.`);
}

// ---------------------------------------------------------------------------------------------------------------
if (argv.includes("--worker")) {
  const job = JSON.parse(opt("worker"));
  let out;
  if (job.kind === "hist3") { out = []; for (let h = job.from; h < job.to; h++) out.push(history2(worldOf(job.key), job.s, job.W, h, true)); }
  else if (job.kind === "hist2") { out = []; for (let h = job.from; h < job.to; h++) out.push(history2(worldOf(job.key), job.s, job.W, h)); }
  else if (job.kind === "hist") { out = []; for (let h = job.from; h < job.to; h++) out.push(history(worldOf(job.key), job.s, job.W, h)); }
  else if (job.kind === "onelook") out = oneLookJob(job.key, job.n, job.from, job.to);
  else if (job.kind === "sanity") out = sanityJob(job.key, job.n, job.from, job.to);
  process.stdout.write(JSON.stringify(out));
} else {
  const t0 = Date.now();
  if (["pools", "all"].includes(SECTION)) { sectionPools(); console.log(""); }
  if (["sanity", "all"].includes(SECTION)) { await sectionSanity(); console.log(""); }
  if (["onelook", "all"].includes(SECTION)) { await sectionOneLook(); console.log(""); }
  if (["grid", "all"].includes(SECTION)) for (const W of WS) { await sectionGrid(W); console.log(""); }
  if (["designs", "all"].includes(SECTION)) for (const W of WD) { await sectionDesigns(W); console.log(""); }
  if (["floorbar", "all"].includes(SECTION)) for (const W of WF) { await sectionFloorBar(W); console.log(""); }
  console.error(`wall time ${((Date.now() - t0) / 60000).toFixed(1)} min`);
}
