#!/usr/bin/env node
// Where a consumer's merged Pulls go missing before its Fit counts them — derive script for
// consumer-record-loss.md (issue #4572, map #4570).
//
//   node docs/research/consumer-record-loss-derive.mjs <consumer checkout> [--ref <rev>] [--refresh]
//
// Run it from the root of a fleet-plugin checkout of b19469e8 (v3.161.18, the install the consumer ran at
// its last two phase 0s); every figure about a Pull, a Ruling or a Cell comes from the Router's own modules,
// imported from this checkout, never re-implemented here.
//
//   <consumer checkout>  a clone of CoCo/agent-brain. Only `git` reads of it: `git archive <ref> docs/metrics`
//                        into a temp dir, `git merge-base --is-ancestor`, `git show`. Nothing is written to it.
//   --ref <rev>          the consumer's main as measured (default 2961ecd3). `docs/metrics/` is identical at
//                        origin/main 10f25912 (fetched 2026-12-08), so a later main gives the same figures.
//   --refresh            refetch docs/research/consumer-record-loss-prs.json (both repositories' PR lists)
//                        with `gh pr list`; the consumer's runs under GH_HOST=bmw.ghe.com. Otherwise the
//                        committed snapshot is read.
//   --pr2146 <dir>       optional: a directory holding docs/metrics/{ticket-features,tier-outcomes,member-outcomes}.tsv
//                        of the consumer's open Close-out PR #2146 head 417b9ee0 (`git archive` of
//                        refs/pull/2146/head), read for § 5's in-transit row.
//
// Sections: § 0 inputs, § 1 what the Fit reads, § 2 the ledger of merged implementer PRs, § 3 loss points,
// § 4 the Fit's count over the phase 0 receipts, § 5 recovery, § 6 issue #4567, § 7 this repository.

import { readFileSync, writeFileSync, readdirSync, existsSync, mkdtempSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, "../..");
const imp = (f) => import(join(ROOT, "plugin", "scripts", f));
const { parseFeatures, attribute, tally, generations, FEATURE_COLUMNS } = await imp("pull-attribution.mjs");
const { parseTsv, isImplementer } = await imp("member-outcomes.mjs");
const T = await imp("tier-outcomes.mjs");
const D = await imp("dispositions-check.mjs");
const G = await imp("ledger-grammar.mjs");
const { MIN_N } = await imp("ticket-router.mjs");

const argv = process.argv.slice(2);
const consumer = argv.find((a, i) => !a.startsWith("--") && (i === 0 || !["--ref", "--pr2146"].includes(argv[i - 1])));
const flag = (n, d) => { const i = argv.indexOf(`--${n}`); return i === -1 ? d : argv[i + 1]; };
if (!consumer) { console.error("usage: consumer-record-loss-derive.mjs <consumer checkout> [--ref <rev>] [--refresh] [--pr2146 <dir>]"); process.exit(2); }
const REF = flag("ref", "2961ecd3");
const REFRESH = argv.includes("--refresh");
const PR2146 = flag("pr2146", null);
const FP_PIN = "b19469e8";
const SNAP = join(HERE, "consumer-record-loss-prs.json");

const h = (t) => console.log(`\n## ${t}\n`);
const row = (...c) => console.log(`| ${c.join(" | ")} |`);
const git = (cwd, args, opts = {}) => execFileSync("git", args, { cwd, encoding: "utf8", maxBuffer: 1 << 28, ...opts });
const ancestor = (cwd, oid, ref) => { try { execFileSync("git", ["merge-base", "--is-ancestor", oid, ref], { cwd, stdio: "ignore" }); return true; } catch { return false; } };
const dataRows = (text) => String(text).split("\n").filter((l) => l.trim() && !l.startsWith("#")).length;
const iso = (s) => `${s.slice(0, 10)}T${s.slice(11, 13)}:${s.slice(14, 16)}:${s.slice(17, 19)}Z`;
const count = (xs, f) => xs.filter(f).length;
const ageHours = (a, b) => ((Date.parse(b) - Date.parse(a)) / 3_600_000).toFixed(0);
const by = (xs, f) => { const m = {}; for (const x of xs) { const k = f(x); m[k] = (m[k] ?? 0) + 1; } return m; };

// ------------------------------------------------------------------ snapshot of PR lists ----
const slim = (p) => ({ number: p.number, headRefName: p.headRefName, state: p.state, createdAt: p.createdAt, mergedAt: p.mergedAt, mergeOid: p.mergeCommit?.oid ?? null, title: String(p.title).slice(0, 110) });
if (REFRESH) {
  const fields = "number,title,headRefName,state,mergedAt,createdAt,mergeCommit";
  const a = JSON.parse(execFileSync("gh", ["pr", "list", "--state", "all", "--limit", "5000", "--json", fields], { cwd: consumer, encoding: "utf8", maxBuffer: 1 << 28, env: { ...process.env, GH_HOST: "bmw.ghe.com" } }));
  const b = JSON.parse(execFileSync("gh", ["pr", "list", "--repo", "feigi/fleet-plugin", "--state", "all", "--limit", "5000", "--json", fields], { cwd: ROOT, encoding: "utf8", maxBuffer: 1 << 28 }));
  const keep = (p) => /^(implementer|chore\/run-|metrics\/|drain\/)/.test(p.headRefName) || /^(Closeout|chore\(fleet\))/.test(p.title);
  writeFileSync(SNAP, `${JSON.stringify({ fetched: new Date().toISOString(), consumer: a.filter(keep).map(slim), plugin: b.filter(keep).map(slim) })}\n`);
  console.log(`snapshot refreshed: consumer ${a.length} PRs listed, plugin ${b.length}`);
}
const snap = JSON.parse(readFileSync(SNAP, "utf8"));

// ------------------------------------------------------------------ the consumer's records at REF ----
const AB = mkdtempSync(join(tmpdir(), "ab-metrics-"));
execFileSync("sh", ["-c", `git -C "${consumer}" archive ${REF} docs/metrics | tar -x -C "${AB}"`]);
const abRead = (f) => readFileSync(join(AB, "docs", "metrics", f), "utf8");
const abPin = git(consumer, ["rev-parse", REF]).trim();

// ---------------------------------------------------------------------------------- shared reading ----
function readRepo(dir) {
  const rd = (f) => readFileSync(join(dir, "docs", "metrics", f), "utf8");
  return { features: parseFeatures(rd("ticket-features.tsv")), members: parseTsv(rd("member-outcomes.tsv")), tiers: T.parseTierOutcomes(rd("tier-outcomes.tsv")) };
}
const WINDOW = "2026-10-03"; // pr-cost.mjs WINDOW_START, the guard's `window_start`, which the Fit reads (ticket-router.mjs fitTable)
const fitUnits = (all) => all.filter((u) => u.pull.exploration_draw !== "" || u.pull.sizing_src === "rule");
const tallyFit = (all) => tally(fitUnits(all), generations(all));
const implRows = (members) => members.filter((r) => r.harness === "omp" && (r.role === "implementer" || /implementer/.test(r.subagentType)));

/** The ledger of merged implementer PRs: for each, which record main holds. `runStarts` sorted ISO instants. */
function ledgerOf({ rec, prs, runStarts }) {
  const units = attribute({ features: rec.features, members: rec.members, tiers: rec.tiers, windowStart: WINDOW });
  const held = new Map();
  for (const u of units) if (u.pr) held.set(String(u.pr), u);
  for (const u of units) for (const r of u.rows) if (r.pr && isImplementer(r.member) && !held.has(String(r.pr))) held.set(String(r.pr), u);
  const tierBy = new Map(rec.tiers.map((t) => [String(t.pr), t]));
  const roleRows = implRows(rec.members);
  const sessions = [...new Set([...rec.features.map((f) => f.session), ...rec.members.filter((r) => r.harness === "omp" && isImplementer(r.member)).map((r) => r.session)])].sort();
  const runOf = (p) => { let b = null; for (const s of runStarts) if (s <= p.createdAt) b = s; return b; };
  const sessOf = (p) => { let b = null; for (const s of sessions) if (iso(s) <= p.createdAt) b = s; return b; };
  const out = prs.map((p) => {
    const tk = /^implementer\/(\d+)-/.exec(p.headRefName)?.[1] ?? null;
    const session = sessOf(p);
    const u = held.get(String(p.number)) ?? null;
    const mine = roleRows.filter((r) => String(r.pr) === String(p.number));
    return {
      pr: p, n: p.number, tk, run: runOf(p), session,
      F: rec.features.some((f) => f.ticket === tk && f.session === session), // a Pull of the ticket in the PR's own session
      P: u !== null || rec.features.some((f) => f.ticket === tk && f.session === session), // a Pull the Fit can hold the PR to
      R: tierBy.has(String(p.number)),
      M: mine.some((r) => r.cost !== ""), // a priced implementer row naming the PR, any member name
      Mfit: mine.some((r) => isImplementer(r.member)), // … whose member name the Fit's grammar books (impl-<N>)
      unit: u, status: u?.status ?? "no-Pull", fitMerged: u?.merged ?? false,
    };
  });
  return { units, out, held };
}

// ======================================================================================= § 0 ====
console.log("# consumer-record-loss-derive");
h("§ 0 Inputs");
const rec = readRepo(AB);
const allAb = snap.consumer.filter((p) => p.headRefName.startsWith("implementer/") && p.mergedAt && p.mergedAt >= "2026-10-12" && ancestor(consumer, p.mergeOid, abPin));
console.log(`consumer ${REF} = ${abPin.slice(0, 8)}; docs/metrics rows: ticket-features ${rec.features.length}, tier-outcomes ${rec.tiers.length}, member-outcomes ${rec.members.length}`);
console.log(`PR snapshot fetched ${snap.fetched}; consumer implementer/* PRs merged ≥ 2026-10-12 and ancestors of ${REF}: ${allAb.length} (all ${allAb.length === count(allAb, (p) => p.state === "MERGED") ? "MERGED" : "NOT all merged"})`);
const featVers = by(rec.features, (f) => f.plugin_version || "(blank)");
console.log(`features rows by plugin_version: ${JSON.stringify(featVers)}`);
const runsDir = join(AB, "docs", "metrics", "runs");
const runs = [];
for (const d of readdirSync(runsDir).sort()) {
  const j = (f) => { try { return JSON.parse(readFileSync(join(runsDir, d, f), "utf8")); } catch { return null; } };
  const p = j("phase0.json"), c = j("closeout.json");
  if (!p) continue;
  const m = p.steps?.metrics?.output ?? "";
  const drainN = /drain: (\d+) rows/.exec(m)?.[1] ?? (m.includes("nothing pending") ? "0" : null);
  const fit = /fitted (\d+) Pull/.exec(m)?.[1] ?? null;
  runs.push({
    dir: d, start: p.steps?.metrics?.at ?? p.steps?.branch?.at, session: p.session.split("/").pop().slice(0, 19), version: p.pluginVersion ?? null,
    drain: drainN === null ? null : Number(drainN), fit: fit === null ? null : Number(fit), ff: p.steps?.["fast-forward"]?.output ?? "",
    closeout: c === null ? "none" : (c.mergeOutcome ?? (c.steps?.tick?.status === "failed" ? "tick failed: not `ACTION: run over`" : "begun, not finished")), closeoutPr: c?.pr ?? null, closeoutSteps: c?.steps ?? null,
  });
}
// A directory is named for the rotation that archived it, so the newest directory's stamp starts the run after it.
const lastDir = readdirSync(runsDir).sort().at(-1);
const nextStart = `${lastDir.slice(0, 10)}T${lastDir.slice(11, 13)}:${lastDir.slice(13, 15)}:${lastDir.slice(15, 17)}Z`;
const earlySessions = [...new Set(rec.features.map((f) => f.session))].sort().filter((s) => iso(s) < (runs[0]?.start ?? "9")).map(iso);
const runStarts = [...earlySessions, ...runs.map((r) => r.start), nextStart].sort();
console.log(`phase 0 receipts on main: ${runs.length}; plugin versions ${JSON.stringify(by(runs, (r) => r.version ?? "(not recorded)"))}; the run after the last archive starts ${nextStart}`);
console.log(`run starts used to place a PR (by createdAt): ${runStarts.length}`);

// ======================================================================================= § 1 ====
h("§ 1 What the Fit reads: `attribute` over the consumer's files (window_start 2026-10-03, as pr-cost.mjs)");
const L = ledgerOf({ rec, prs: allAb, runStarts });
const st = by(L.units, (u) => u.status);
console.log(`units (one per features row): ${L.units.length}; statuses ${JSON.stringify(st)}; Fit units (exploration_draw set or sizing_src rule): ${fitUnits(L.units).length}`);
const byS = {};
for (const u of L.units) { const k = u.pull.session.slice(0, 19); byS[k] ??= { rows: 0 }; byS[k].rows++; byS[k][u.status] = (byS[k][u.status] ?? 0) + 1; byS[k].merged = (byS[k].merged ?? 0) + (u.merged ? 1 : 0); }
row("session", "rows", "counted", "excluded", "left-out", "unpriced", "merged (has a Ruling)");
for (const [k, v] of Object.entries(byS)) row(k, v.rows, v.counted ?? 0, v.excluded ?? 0, v["left-out"] ?? 0, v.unpriced ?? 0, v.merged ?? 0);
console.log("Fit tally (newest generation per Cell; `merged` is what burn-in and `judge` count against MIN_N=" + MIN_N + "):");
row("Cell", "generation", "counted Pulls", "merged", "failed first review / claims");
for (const c of tallyFit(L.units)) row(c.cell, c.generation, c.n, c.merged, `${c.failed}/${c.claims}`);
const noAdm = L.units.filter((u) => u.status === "excluded");
console.log(`excluded = no Admissible implementer row: ${noAdm.length}; of them with no member row at all for (session, ticket): ${count(noAdm, (u) => !rec.members.some((r) => r.session === u.pull.session && r.ticket === u.pull.ticket && r.role === "implementer"))}; with an implementer row whose member name is outside \`impl-<N>\`: ${count(noAdm, (u) => rec.members.some((r) => r.session === u.pull.session && r.ticket === u.pull.ticket && r.role === "implementer" && !isImplementer(r.member)))}; with an \`impl-<N>\` row that is not Admissible for the Cell (effort ≠ the Cell's level): ${count(noAdm, (u) => rec.members.some((r) => r.session === u.pull.session && r.ticket === u.pull.ticket && isImplementer(r.member)))}`);

// ======================================================================================= § 2 ====
h("§ 2 The ledger of merged implementer PRs (one row per PR; F Pull in its session, R Ruling, M priced implementer row naming it)");
const lat = by(L.out, (r) => `F${+r.P}R${+r.R}M${+r.M}`);
console.log(`PRs: ${L.out.length}; Pull on main (a features row the Fit can hold the PR to): ${count(L.out, (r) => r.P)}; Ruling on main: ${count(L.out, (r) => r.R)}; priced implementer row naming the PR: ${count(L.out, (r) => r.M)} (of which booked by the Fit's \`impl-<N>\` grammar: ${count(L.out, (r) => r.Mfit)})`);
console.log(`all three: ${count(L.out, (r) => r.P && r.R && r.M)}; lattice (F=Pull, R=Ruling, M=priced row): ${JSON.stringify(Object.fromEntries(Object.entries(lat).sort()))}`);
console.log(`status the Fit gives the PR's Pull: ${JSON.stringify(by(L.out, (r) => r.status))}; counted and merged (what MIN_N counts): ${count(L.out, (r) => r.status === "counted" && r.fitMerged)}`);
console.log(`status × Ruling: ${JSON.stringify(by(L.out, (r) => `${r.status}/${r.fitMerged ? "merged" : "not merged"}`))}`);
console.log(`a Ruling on main but no Pull to hold it (the Ruling is never read): ${count(L.out, (r) => r.R && !r.unit)}; a Pull on main but no Ruling (the Fit reads it as not merged): ${count(L.out, (r) => r.unit && !r.R)}`);
const perRun = {};
for (const r of L.out) { const k = r.run ?? "(before the first start)"; perRun[k] ??= { prs: 0, P: 0, R: 0, M: 0, Mfit: 0, cm: 0 }; const a = perRun[k]; a.prs++; a.P += r.P; a.R += r.R; a.M += r.M; a.Mfit += r.Mfit; a.cm += r.status === "counted" && r.fitMerged; }
const runInfo = (start) => runs.find((x) => x.start === start);
row("run start (phase 0)", "session", "version", "PRs created", "Pull", "Ruling", "priced impl row", "…grammar", "counted+merged", "Close-out of that run");
for (const [k, a] of Object.entries(perRun).sort()) {
  const ri = runInfo(k);
  row(k.slice(0, 16), ri?.session.slice(5, 16) ?? "?", ri?.version ?? "-", a.prs, a.P, a.R, a.M, a.Mfit, a.cm, ri ? ri.closeout.slice(0, 60) : "not on main");
}

// ======================================================================================= § 3 ====
h("§ 3 Loss points");
const lostRuns = new Set(runs.filter((r, i) => r.start >= "2026-11-02" && r.start <= "2026-11-20T23").map((r) => r.start));
const inLost = (r) => lostRuns.has(r.run);
const lostPrs = L.out.filter(inLost);
console.log(`runs whose rows were drained into the work tree but whose Close-out never finished: ${[...lostRuns].map((s) => `${s.slice(0, 16)} (${runInfo(s).closeout.slice(0, 22)})`).join("; ")}`);
const ledgerDirs = readdirSync(runsDir).sort();
const ledgers = [];
for (const d of ledgerDirs) {
  const f = join(runsDir, d, "ledger.md");
  if (!existsSync(f)) continue;
  try { ledgers.push({ dir: d, j: JSON.parse(execFileSync(process.execPath, [join(ROOT, "plugin", "scripts", "ledger.mjs"), "--file", f, "read"], { encoding: "utf8", maxBuffer: 1 << 28 })) }); } catch { /* an unreadable ledger holds no tokens */ }
}
const tokensOf = (n) => ledgers.flatMap((l) => G.prTokens(l.j.rows, n));
const finisherLabelled = (n) => tokensOf(n).some((t) => /^finisher-pr-\d+(-[a-z]+)?=labelled$/.test(t));
console.log(`PRs created in those runs: ${lostPrs.length}; Pull on main ${count(lostPrs, (r) => r.P)}, Ruling ${count(lostPrs, (r) => r.R)}, priced implementer row ${count(lostPrs, (r) => r.M)}; the run ledger shows \`finisher-pr-N=labelled\` for ${count(lostPrs, (r) => finisherLabelled(r.n))} of them`);
console.log(`features rows the receipts say each of the next phase 0s drained into the work tree from those runs: ${runs.filter((r, i) => runs[i - 1] && lostRuns.has(runs[i - 1].start)).map((r) => `${r.start.slice(0, 10)}:${r.drain}`).join(", ")}; sum ${runs.filter((r, i) => runs[i - 1] && lostRuns.has(runs[i - 1].start)).reduce((s, r) => s + r.drain, 0)}`);

// 3a: the finisher gate that makes a missing Ruling a loss, not a never-written record.
const ledgerJs = readFileSync(join(ROOT, "plugin/scripts/ledger.mjs"), "utf8").split("\n");
const gateAt = ledgerJs.findIndex((l) => l.includes("the main checkout's tier-outcomes.tsv has no row whose `pr` is it")) + 1;
console.log(`finisher gate (a finisher waits until the main checkout's tier-outcomes.tsv has a row for the PR): ledger.mjs:${gateAt}; added by commit ${git(ROOT, ["log", "--format=%h %cs", "-S", "has no row whose", "--", "plugin/scripts/ledger.mjs"]).trim().split("\n").at(-1)}`);
const byCreated = (r) => r.pr.createdAt;
const gated = (r) => byCreated(r) >= "2026-10-21T17:11";
console.log(`PRs created before the gate (2026-10-21T17:11+02) with no Ruling: ${count(L.out, (r) => !gated(r) && !r.R)} of ${count(L.out, (r) => !gated(r))}; after it: ${count(L.out, (r) => gated(r) && !r.R)} of ${count(L.out, (r) => gated(r))}`);
// 3a': what close-out's tier-outcomes step would ask for today: a PR a ledger marks `reviewed=` and main holds no Ruling of (`NEED tier-outcomes append <n>`).
{
  const mine = new Set(L.out.map((r) => r.n));
  const flagged = new Map();
  for (const l of ledgers) for (const n of T.unrecordedReviewedPrs(l.j, rec.tiers)) if (mine.has(Number(n))) flagged.set(Number(n), l.dir);
  const unruled = L.out.filter((r) => !r.R);
  console.log(`PRs of the ${unruled.length} without a Ruling that some run ledger marks reviewed (unrecordedReviewedPrs: what \`tier-outcomes.mjs check --live\` turns into \`NEED tier-outcomes append\`): ${count(unruled, (r) => flagged.has(r.n))}; of them created before the gate ${count(unruled, (r) => flagged.has(r.n) && !gated(r))}, in the four lost runs ${count(unruled, (r) => flagged.has(r.n) && inLost(r))}, elsewhere ${count(unruled, (r) => flagged.has(r.n) && gated(r) && !inLost(r))}; not marked reviewed by any ledger: ${count(unruled, (r) => !flagged.has(r.n))}`);
}
// 3b: Rulings dated after their PR merged.
const late = L.out.filter((r) => r.R).map((r) => ({ r, t: rec.tiers.find((x) => String(x.pr) === String(r.n)) })).filter(({ r, t }) => t.run_date > r.pr.mergedAt.slice(0, 10));
console.log(`of the ${count(L.out, (r) => r.R)} Rulings on main, dated after the PR's merge day: ${late.length}; of those PRs, finisher-labelled: ${count(late, ({ r }) => finisherLabelled(r.n))}`);
console.log(`Ruling run_dates by month: ${JSON.stringify(by(rec.tiers.filter((t) => t.run_date >= "2026-10-12"), (t) => t.run_date.slice(0, 7)))}`);
// 3c: PRs not opened by their implementer.
const notOpened = L.out.filter((r) => !r.M).filter((r) => rec.members.some((m) => m.session === r.session && m.ticket === r.tk && m.role === "implementer" && ["blocked", "hollow", "provider"].includes(m.ending) && !m.pr));
console.log(`PRs with no priced implementer row naming them whose session's implementer for the ticket ended blocked/hollow/provider with no PR: ${notOpened.length} (their Rulings: ${count(notOpened, (r) => r.R)})`);
// 3d: member rows.
const scrapedSessions = new Set(rec.members.map((m) => m.session));
const unscraped = L.out.filter((r) => !r.M && !scrapedSessions.has(r.session));
console.log(`PRs with no priced implementer row, and no member row of their session at all (the session was never scraped): ${unscraped.length}; created ≥ ${unscraped.map(byCreated).sort()[0]?.slice(0, 16)}`);
const nonGrammar = L.out.filter((r) => r.M && !r.Mfit);
console.log(`PRs whose implementer row is priced but is named outside \`impl-<N>\` (Impl1005, Impl-1011-C, FixPr…): ${nonGrammar.length}, by month ${JSON.stringify(by(nonGrammar, (r) => r.pr.createdAt.slice(0, 7)))}`);
// 3e: no Pull at all, outside the lost runs.
const noPull = L.out.filter((r) => !r.P && !inLost(r));
console.log(`PRs with no Pull on main outside those runs: ${noPull.length}; by run ${JSON.stringify(by(noPull, (r) => (r.run ?? "pre").slice(0, 16)))}`);
const transit = L.out.filter((r) => r.run === nextStart);
console.log(`created since the run that started ${nextStart} (its rows are in .fleet/ticket-features.pending.tsv or on the open Close-out PR): ${transit.length}; Pull on main ${count(transit, (r) => r.P)}, Ruling ${count(transit, (r) => r.R)}, priced implementer row ${count(transit, (r) => r.M)}`);
if (PR2146) {
  const o = readRepo(PR2146);
  const mainKeys = new Set(rec.features.map((f) => `${f.session}\0${f.agent}`));
  const fresh = o.features.filter((f) => !mainKeys.has(`${f.session}\0${f.agent}`));
  const freshTickets = new Set(fresh.map((f) => f.ticket));
  console.log(`open Close-out PR #2146 head: features rows ${o.features.length} (main ${rec.features.length}; ${fresh.length} new, of sessions ${[...new Set(fresh.map((f) => f.session.slice(0, 19)))].join(", ")}), Rulings ${o.tiers.length} (main ${rec.tiers.length}), member rows ${o.members.length} (main ${rec.members.length}); of the ${transit.length} in-transit PRs, tickets with a new Pull on it: ${count(transit, (r) => freshTickets.has(r.tk))}`);
}

// code sites, printed from the checkout so the line numbers reproduce
const site = (file, re, nth = 0) => {
  const lines = readFileSync(join(ROOT, "plugin", "scripts", file), "utf8").split("\n");
  const hits = lines.map((l, i) => (re.test(l) ? i + 1 : 0)).filter(Boolean);
  return `${file}:${hits[nth] ?? "?"}`;
};
console.log("code sites (b19469e8):");
console.log(`  Pull written: ${site("ticket-router.mjs", /appendFileSync\(pending/)} (skipped, with a stderr WARNING and exit 0, when the append throws: ${site("ticket-router.mjs", /could not append to \$\{pending\}/)})`);
console.log(`  Pull drained into the work tree: ${site("metrics-refresh.mjs", /^function drain\(repo\)/)}, at phase 0 (${site("phase0.mjs", /^function metrics\(/)}) and at Close-out (${site("closeout.mjs", /^function stepMetrics/)})`);
console.log(`  Ruling written: ${site("tier-outcomes.mjs", /^function append\(pr, paths\)/)} (writes at ${site("tier-outcomes.mjs", /appendFileSync\(paths\.file/)}; writes nothing when the PR already has a row, ${site("tier-outcomes.mjs", /already has a row/)}; dies, writing nothing, when it cannot rule from the evidence ${site("tier-outcomes.mjs", /cannot rule PR/)} or finds no ticket ${site("tier-outcomes.mjs", /ticketFor\(pr, closingNumbers/)})`);
console.log(`  member rows written: closeout.mjs finish's scrape step ${site("closeout.mjs", /stepScrape/)}, which runs only after the tick says \`ACTION: run over\` (${site("closeout.mjs", /^function stepTick/)})`);
console.log(`  rows committed: closeout.mjs commitAndPr ${site("closeout.mjs", /^export function commitAndPr/)} with tsvs ${site("closeout.mjs", /tsvs: METRICS/)}; its \`git switch main\` in finally ${site("closeout.mjs", /git\(\["switch", "main"\]\)/)}; merged only by stepMerge ${site("closeout.mjs", /^function stepMerge/)}, left open on a non-inert verdict ${site("closeout.mjs", /verdict \$\{v\.verdict\}/)}`);
console.log(`  phase 0 catch-up commits run records only (tsvs: []): ${site("phase0.mjs", /tsvs: \[\], rebase: false/)}; its own comment: "${readFileSync(join(ROOT, "plugin/scripts/phase0.mjs"), "utf8").split("\n").find((l) => l.includes("The work tree may hold the metrics")).trim().slice(3)}…"`);
console.log(`  the Fit reads the working-tree TSVs: ${site("metrics-refresh.mjs", /const members = read\(MEMBERS/)}; merged = a Ruling exists (state unknown): ${site("pull-attribution.mjs", /let merged = r !== null/)}`);
console.log(`  the guard ignores docs/metrics in the main-checkout baseline (so a reset of them is not seen): ${site("main-checkout.mjs", /THE RUN'S OWN BOOKKEEPING IS NOT A STRAY WRITE/)}`);
for (const v of ["v3.151.0", "v3.158.35", "v3.161.2", "v3.161.9", "v3.161.18"]) {
  const has = (file, s) => { try { return git(ROOT, ["show", `${v}:plugin/scripts/${file}`]).includes(s); } catch { return false; } };
  console.log(`  at ${v}: drain ${has("metrics-refresh.mjs", "function drain")}, catch-up tsvs [] ${has("phase0.mjs", "tsvs: []")}, commitAndPr tsvs METRICS ${has("closeout.mjs", "tsvs: METRICS")}, finisher gate ${has("ledger.mjs", "has no row whose")}`);
}

// ======================================================================================= § 4 ====
h("§ 4 The Fit's count over the phase 0 receipts");
console.log("`fitted N Pulls` is `n_rows` = the Fit units (ticket-router.mjs `tableOver`), read from the work-tree features file after the drain; `pre-drain` = N − drain.");
row("phase 0 (UTC)", "session", "version", "fast-forward", "drain", "fitted", "pre-drain", "vs previous fitted", "Close-out of this run");
let prev = null;
for (const r of runs.filter((x) => x.fit !== null)) {
  const pre = r.fit - (r.drain ?? 0);
  row(r.start.slice(0, 16), r.session.slice(5, 16), r.version ?? "-", r.ff.slice(0, 30), r.drain, r.fit, pre, prev === null ? "-" : pre === prev ? "=" : pre < prev ? `−${prev - pre} (work tree behind the last Fit)` : `+${pre - prev}`, r.closeout.slice(0, 50));
  prev = r.fit;
}
const ref = (rev) => { try { return git(consumer, ["show", `${rev}:docs/metrics/ticket-features.tsv`]); } catch { return null; } };
const mainCommits = git(consumer, ["log", "--format=%h %cs %s", REF, "--", "docs/metrics/ticket-features.tsv", "docs/metrics/tier-outcomes.tsv", "docs/metrics/member-outcomes.tsv"]).trim().split("\n").filter(Boolean);
row("commit on main", "date", "features rows", "Rulings", "member rows", "subject");
for (const c of mainCommits.slice(0, 8)) {
  const [sha, date, ...s] = c.split(" ");
  const n = (f) => { try { return dataRows(git(consumer, ["show", `${sha}:docs/metrics/${f}`])); } catch { return "?"; } };
  row(sha, date, n("ticket-features.tsv"), n("tier-outcomes.tsv"), n("member-outcomes.tsv"), s.join(" ").slice(0, 60));
}
console.log(`current main rows: features ${rec.features.length}, Rulings ${rec.tiers.length}, member ${rec.members.length}`);
const co = runs.find((r) => r.closeoutPr?.endsWith("/2054"));
if (co) {
  const scrape = co.closeoutSteps.scrape.output.split("\n");
  const counts = scrape.map((l) => Number(/now holds (\d+) rows/.exec(l)?.[1])).filter(Number.isFinite);
  console.log(`#2054 Close-out (run ${co.start.slice(0, 16)}): scrape's first line reports member-outcomes.tsv holding ${counts[0]} rows before it re-read any Nov session; after the last session ${counts.at(-1)} (main at d81cc13f held ${dataRows(git(consumer, ["show", "d81cc13f:docs/metrics/member-outcomes.tsv"]))})`);
  console.log(`  its tier-outcomes step: ${co.closeoutSteps["tier-outcomes"].output}; its metrics step: ${co.closeoutSteps.metrics.output.split("\n")[0]}; merge: ${co.closeout}`);
  const mergedAt = snap.consumer.find((p) => p.number === 2054)?.mergedAt;
  console.log(`  PR #2054 created ${snap.consumer.find((p) => p.number === 2054)?.createdAt}, merged ${mergedAt}; the next phase 0 (${runs.find((r) => r.start > co.start)?.start}) fitted ${runs.find((r) => r.start > co.start)?.fit}`);
}
const firstAfter = rec.tiers.find((t) => t.run_date > "2026-11-02");
console.log(`Rulings dated between 2026-11-03 and 2026-12-02: ${count(rec.tiers, (t) => t.run_date > "2026-11-02" && t.run_date < "2026-12-03")}; the first dated after 11-02 is PR #${firstAfter.pr} on ${firstAfter.run_date}; PRs of the lost runs merged by then: ${count(lostPrs, (r) => r.pr.mergedAt < "2026-12-03")}`);
const augmented = L.out.filter((r) => r.pr.mergedAt >= "2026-12-01" && r.pr.mergedAt < "2026-12-03" && r.R);
const reappended = augmented.filter((r) => rec.tiers.find((t) => String(t.pr) === String(r.n)).run_date >= "2026-12-03");
// A Ruling needs the PR's review, so the row of the PR created last cannot be older than that PR; the finisher gate wants it before the merge.
const resetFrom = reappended.map((r) => r.pr.createdAt).sort().at(-1);
const resetTo = co?.closeoutSteps["tier-outcomes"]?.at ?? null;
console.log(`PRs merged 2026-12-01..02 (finisher gate ⇒ a Ruling row existed before their merge) with a Ruling dated ≥ 2026-12-03: ${reappended.length} of ${augmented.length}; the last merged ${augmented.map((r) => r.pr.mergedAt).sort().at(-1)}, the last created ${resetFrom}`);
console.log(`so the work tree lost those rows after ${resetFrom} (the latest creation among them) and before ${resetTo} (the #2054 Close-out's tier-outcomes step, which found ${co?.closeoutSteps["tier-outcomes"]?.output.match(/(\d+) rows/)?.[1]} rows); the features rows it took were drained at 2026-11-12T11:15, 2026-11-20T08:41 and 2026-11-30T10:36 — the youngest ${ageHours("2026-11-30T10:36:38Z", resetFrom)} h before the earliest the reset can have been`);

// ======================================================================================= § 5 ====
h("§ 5 What can be rebuilt from member-outcomes.tsv, the review evidence and GitHub");
const revDir = join(AB, "docs", "metrics", "reviews");
const revs = new Set(existsSync(revDir) ? readdirSync(revDir) : []);
const readJ = (p) => { try { return JSON.parse(readFileSync(p, "utf8")); } catch { return null; } };
const shortName = (d) => /^fleet-implementer-(.+)$/.exec(d ?? "")?.[1] ?? null;
const roleRows = implRows(rec.members);
for (const r of L.out) {
  // Cell: the run ledger's `tier-ok=impl-N:fleet-implementer-<cell>`, the implementer member row's definition, the features row.
  r.cellLedger = null; // the newest ledger that has a row for this PR (an earlier run's row of the same ticket may be a different attempt)
  for (const l of [...ledgers].reverse()) { if (G.prTokens(l.j.rows, r.n).length === 0) continue; const x = T.tierFromLedger(l.j, r.tk, String(r.n)); if (x?.tier) { r.cellLedger = x.tier; break; } }
  r.cellMember = [...new Set(roleRows.filter((m) => String(m.pr) === String(r.n)).map((m) => shortName(m.subagentType)).filter(Boolean))];
  r.cellSessionTicket = [...new Set(roleRows.filter((m) => m.ticket === r.tk && m.session === r.session).map((m) => shortName(m.subagentType)).filter(Boolean))];
  r.cellFeature = rec.features.filter((f) => f.ticket === r.tk && f.session === r.session).map((f) => f.chosen_cell);
  r.cells = new Set([r.cellLedger, ...r.cellMember, ...r.cellFeature].filter(Boolean));
  r.cell = r.cellMember[0] ?? r.cellLedger ?? r.cellFeature[0] ?? (r.cellSessionTicket.length === 1 ? r.cellSessionTicket[0] : null);
  // First review: the ledger's first counted review, ruled by deriveRuling from the evidence on main.
  const toks = tokensOf(r.n);
  r.first = toks.length ? G.firstReview(toks) : null;
  r.der = null; r.derWhy = null;
  if (!r.first) { r.derWhy = "no first review on the ledgers"; continue; }
  const dir = join(revDir, String(r.n), r.first.run);
  const rv = readJ(join(dir, "review.json"));
  if (!rv) { r.derWhy = "review.json not on main"; continue; }
  if (D.reviewProblem(rv) || !D.sameHead(String(rv.head).toLowerCase(), r.first.head) || rv.survived.length !== r.first.survived || rv.unverified.length !== r.first.unverified) { r.derWhy = "review.json does not match the ledger's review"; continue; }
  const record = () => {
    let files = []; try { files = readdirSync(dir).filter((f) => /^dispositions-fix-pr-.*\.json$/.test(f)); } catch { /* no record */ }
    for (const f of files) { const v = readJ(join(dir, f)); if (v && v.run === r.first.run) return { file: f, path: join(dir, f), value: v }; }
    return { missing: "no dispositions record naming the run" };
  };
  const d = T.deriveRuling({ run: r.first.run, head: r.first.head, review: rv, record });
  if (d.missing) { r.derWhy = "no dispositions record on main"; continue; }
  r.der = d;
}
const recorded = (r) => rec.tiers.find((t) => String(t.pr) === String(r.n));
const both = L.out.filter((r) => r.R && r.der);
const agree = both.filter((r) => { const t = recorded(r); return t.closed_own_ticket === r.der.closed_own_ticket && t.minted_false_claim === r.der.minted_false_claim; });
const nSrc = (r) => [r.cellLedger, r.cellMember[0], r.cellFeature[0]].filter(Boolean).length;
console.log(`Cell known (the implementer row naming the PR, else the ledger's \`tier-ok\`, else the features row, else the one (session, ticket) implementer row): ${count(L.out, (r) => r.cell)} of ${L.out.length}; by the PR-specific sources alone ${count(L.out, (r) => r.cellLedger || r.cellMember[0] || r.cellFeature[0])}; with ≥ 2 such sources: ${count(L.out, (r) => nSrc(r) > 1)}, of which agreeing ${count(L.out, (r) => nSrc(r) > 1 && r.cells.size === 1)}; naming different Cells: ${count(L.out, (r) => r.cells.size > 1)}${L.out.filter((r) => r.cells.size > 1).slice(0, 8).map((r) => ` [#${r.n} ledger ${r.cellLedger} / member ${r.cellMember.join("+") || "-"} / features ${r.cellFeature.join("+") || "-"}]`).join("")}`);
console.log(`merge: GitHub state MERGED for ${count(L.out, (r) => r.pr.state === "MERGED")} of ${L.out.length} (the Fit reads none of it: pull-attribution.mjs passes \`prs: null\` from the fit)`);
console.log(`first-review outcome: ledger gives a first review for ${count(L.out, (r) => r.first)}; \`deriveRuling\` on main's evidence rules ${count(L.out, (r) => r.der)} PRs; it reproduces the recorded verdicts on ${agree.length} of the ${both.length} PRs that have both (disagree ${both.length - agree.length})`);
console.log(`why not derivable (${count(L.out, (r) => !r.der)} PRs): ${JSON.stringify(by(L.out.filter((r) => !r.der), (r) => r.derWhy))}`);
console.log(`first reviews that failed (a survived finding charged false-claim/unmet ⇒ failed first review): of the derived ${count(L.out, (r) => r.der)}: closed_own_ticket=no ${count(L.out, (r) => r.der?.closed_own_ticket === "no")}, minted_false_claim=yes ${count(L.out, (r) => r.der?.minted_false_claim === "yes")}, either (the Fit's failed first review, failsFloor) ${count(L.out, (r) => r.der && (r.der.closed_own_ticket === "no" || r.der.minted_false_claim === "yes"))}; of the ${count(L.out, (r) => r.R && r.der)} recorded ones re-derived: ${count(L.out, (r) => r.R && r.der && (recorded(r).closed_own_ticket === "no" || recorded(r).minted_false_claim === "yes"))} failed`);
row("loss point (§ 3)", "PRs", "Cell", "merge", "first review derivable", "all three");
const groups = [
  ["no Ruling, run lost with the work tree", L.out.filter((r) => inLost(r) && !r.R)],
  ["no Pull, run lost with the work tree", L.out.filter((r) => inLost(r) && !r.P)],
  ["no Ruling before the finisher gate (2026-10-21)", L.out.filter((r) => !gated(r) && !r.R)],
  ["no Ruling after it, outside the lost runs", L.out.filter((r) => gated(r) && !inLost(r) && !r.R)],
  ["no Pull elsewhere (not in the lost runs, not in transit)", L.out.filter((r) => !r.P && !inLost(r) && r.run !== nextStart)],
  ["no priced implementer row (any cause)", L.out.filter((r) => !r.M)],
  ["every PR with any record missing", L.out.filter((r) => !r.P || !r.R || !r.M)],
  ["every PR the Fit does not count as merged", L.out.filter((r) => !(r.status === "counted" && r.fitMerged))],
];
for (const [name, xs] of groups) row(name, xs.length, count(xs, (r) => r.cell), count(xs, (r) => r.pr.state === "MERGED"), count(xs, (r) => r.der), count(xs, (r) => r.cell && r.pr.state === "MERGED" && r.der));
// What the Fit would count with the rebuilt records: synthetic Pulls and Rulings, nothing else changed.
const synF = [], synT = [];
for (const r of L.out) {
  if (r.P || !r.cell) continue;
  const f = Object.fromEntries(FEATURE_COLUMNS.map((c) => [c, ""]));
  Object.assign(f, { run_date: r.pr.createdAt.slice(0, 10), session: r.session, agent: `impl-${r.tk}`, ticket: r.tk, policy_cell: r.cell, chosen_cell: r.cell, sizing_src: "rule" });
  synF.push(f);
}
for (const r of L.out) {
  if (r.R || !r.der || !r.cell) continue;
  synT.push({ run_date: r.pr.mergedAt.slice(0, 10), pr: String(r.n), ticket: r.tk, class: "", tier: r.cell, closed_own_ticket: r.der.closed_own_ticket, minted_false_claim: r.der.minted_false_claim, note: r.der.note, sizing: "", profile: "", loc: "", files: "" });
}
const rebuilt = attribute({ features: [...rec.features, ...synF], members: rec.members, tiers: [...rec.tiers, ...synT], windowStart: WINDOW });
console.log(`rebuild: ${synF.length} Pulls (features row: run_date, session, ticket, Cell; exploration_draw unknown, sizing_src set \`rule\` so the Fit's filter takes them) and ${synT.length} Rulings (deriveRuling's) added to main's records; statuses ${JSON.stringify(by(rebuilt, (u) => u.status))}`);
row("Cell", "generation", "main only: counted / merged", "rebuilt: counted / merged", "MIN_N");
const tm = new Map(tallyFit(L.units).map((c) => [c.cell, c])), tr = new Map(tallyFit(rebuilt).map((c) => [c.cell, c]));
for (const cell of new Set([...tm.keys(), ...tr.keys()])) row(cell, tr.get(cell)?.generation ?? tm.get(cell)?.generation, `${tm.get(cell)?.n ?? 0} / ${tm.get(cell)?.merged ?? 0} (failed ${tm.get(cell)?.failed ?? 0}/${tm.get(cell)?.claims ?? 0})`, `${tr.get(cell)?.n ?? 0} / ${tr.get(cell)?.merged ?? 0} (failed ${tr.get(cell)?.failed ?? 0}/${tr.get(cell)?.claims ?? 0})`, MIN_N);
{
  // What every phase 0 from 11-03 to 11-30 read for member rows: the file as of the last commit, since the scrape runs only in a finished Close-out.
  const oldMembers = parseTsv(git(consumer, ["show", "d81cc13f:docs/metrics/member-outcomes.tsv"]));
  const sessionsLost = new Set(lostPrs.map((r) => r.session));
  const implNow = rec.members.filter((m) => m.role === "implementer" && sessionsLost.has(m.session)).length;
  const implThen = oldMembers.filter((m) => m.role === "implementer" && sessionsLost.has(m.session)).length;
  const withOld = attribute({ features: [...rec.features, ...synF], members: oldMembers, tiers: [...rec.tiers, ...synT], windowStart: WINDOW });
  const to = new Map(tallyFit(withOld).map((c) => [c.cell, c]));
  console.log(`member rows: implementer rows of the four runs' sessions on main now ${implNow}, in main at d81cc13f (the file every phase 0 from 11-03 to 11-30 read, the scrape having not run) ${implThen}`);
  console.log(`  Pulls and Rulings rebuilt but member rows as at d81cc13f: statuses ${JSON.stringify(by(withOld, (u) => u.status))}; counted/merged per Cell: ${[...to.values()].filter((c) => c.n > 0).map((c) => `${c.cell} ${c.n}/${c.merged}`).join(", ")}`);
}
console.log("[INFERENCE] the rebuilt rows give per-Cell counts only: the router inputs a features row carries (brief_chars, criteria, paths, xrefs, kind …) are not on record for these Pulls, and burn-in also reads the guard's per-stretch `shared` counts (pr-cost.mjs), which this does not compute.");

// ======================================================================================= § 6 ====
h("§ 6 What #4567 (commit run artifacts during a run) would and would not have prevented");
const wipe2 = lostPrs.filter((r) => r.run >= "2026-11-12");
console.log(`records lost with the work tree — PRs of the four runs: ${lostPrs.length}; features rows drained and gone: ${runs.filter((r, i) => runs[i - 1] && lostRuns.has(runs[i - 1].start)).reduce((s, r) => s + r.drain, 0)}; Rulings gone: ${count(lostPrs, (r) => !r.R)} PRs`);
console.log(`not touched by it: Rulings absent because never appended (before the gate: ${count(L.out, (r) => !gated(r) && !r.R)} PRs), a Pull with no row at all outside the lost runs (${noPull.length}), the unscraped session (${unscraped.length}), the implementer rows outside the Fit's grammar (${nonGrammar.length}), PRs opened for a blocked implementer (${notOpened.length}), and the in-transit run (${transit.length} PRs)`);
const lostSet = new Set(lostPrs.map((r) => r.n));
const restricted = attribute({
  features: [...rec.features, ...synF.filter((f) => lostPrs.some((r) => r.tk === f.ticket && r.session === f.session))],
  members: rec.members,
  tiers: [...rec.tiers, ...synT.filter((t) => lostSet.has(Number(t.pr)))],
  windowStart: WINDOW,
});
const tl = new Map(tallyFit(restricted).map((c) => [c.cell, c]));
console.log(`had only the four runs' rows survived (their Pulls as rebuilt, their Rulings as deriveRuling rules them: ${synT.filter((t) => lostSet.has(Number(t.pr))).length} of ${count(lostPrs, (r) => !r.R)}), the Fit's counted/merged per Cell: ${[...tl.values()].map((c) => `${c.cell} ${c.n}/${c.merged}`).join(", ")}; main only: ${[...tm.values()].map((c) => `${c.cell} ${c.n}/${c.merged}`).join(", ")}`);
const p2054 = snap.consumer.find((p) => p.number === 2054);
if (p2054 && co) console.log(`the Close-out PR #2054 sat open ${ageHours(p2054.createdAt, p2054.mergedAt)} h; the two phase 0s in that window fitted ${runs.filter((r) => r.start > co.start && r.start < p2054.mergedAt).map((r) => r.fit).join(" and ")}, and main held ${dataRows(git(consumer, ["show", "2aa926c1:docs/metrics/ticket-features.tsv"])) - 1} features rows once it merged; the PR carried ${co.closeoutSteps.metrics.output.split("\n")[0].match(/drain: (\d+) rows/)?.[1]} new Pulls and ${dataRows(git(consumer, ["show", "2aa926c1:docs/metrics/tier-outcomes.tsv"])) - dataRows(git(consumer, ["show", "d81cc13f:docs/metrics/tier-outcomes.tsv"]))} new Rulings that the work tree did not hold while it was open (\`git switch main\`, ${site("closeout.mjs", /git\(\["switch", "main"\]\)/)})`);

// ======================================================================================= § 7 ====
h("§ 7 The same ledger on this repository (merged implementer/* PRs since 2026-10-11, docs/metrics at " + FP_PIN + ")");
const fpRec = readRepo(ROOT);
const fpPrs = snap.plugin.filter((p) => p.headRefName.startsWith("implementer/") && p.mergedAt && p.mergedAt >= "2026-10-11" && ancestor(ROOT, p.mergeOid, FP_PIN));
const fpRunsDir = join(ROOT, "docs", "metrics", "runs");
const fpRuns = [];
for (const d of readdirSync(fpRunsDir).sort()) {
  const j = (f) => { try { return JSON.parse(readFileSync(join(fpRunsDir, d, f), "utf8")); } catch { return null; } };
  const p = j("phase0.json"), c = j("closeout.json"); if (!p && !c) continue;
  const m = p?.steps?.metrics?.output ?? "";
  fpRuns.push({ dir: d, session: p?.session?.split("/").pop().slice(0, 19) ?? "-", version: p?.pluginVersion ?? "-", drain: /drain: (\d+) rows/.exec(m)?.[1] ?? (m.includes("nothing pending") ? "0" : "?"), fit: /fitted (\d+) Pull/.exec(m)?.[1] ?? "-", closeout: c ? (c.mergeOutcome ?? (c.steps?.tick?.status === "failed" ? "tick failed" : "?")) : "none" });
}
const fpStarts = [...new Set(fpRec.features.map((f) => f.session))].sort().map(iso);
const F = ledgerOf({ rec: fpRec, prs: fpPrs, runStarts: fpStarts });
console.log(`PRs: ${F.out.length}; features rows ${fpRec.features.length}; Rulings ${fpRec.tiers.length}; member rows ${fpRec.members.length}`);
console.log(`Pull on main ${count(F.out, (r) => r.P)}; Ruling ${count(F.out, (r) => r.R)}; priced implementer row ${count(F.out, (r) => r.M)} (grammar ${count(F.out, (r) => r.Mfit)}); all three ${count(F.out, (r) => r.P && r.R && r.M)}`);
console.log(`lattice ${JSON.stringify(Object.fromEntries(Object.entries(by(F.out, (r) => `F${+r.P}R${+r.R}M${+r.M}`)).sort()))}; status of the Pull ${JSON.stringify(by(F.out, (r) => r.status))}; counted and merged ${count(F.out, (r) => r.status === "counted" && r.fitMerged)}`);
const fpMiss = F.out.filter((r) => !r.P || !r.R || !r.M);
{
  // The stash incident recorded in memory -DDRXNTnm… (grilling on #3417): 26 rows of one session, recovered onto a pushed branch that was never merged.
  const RECOVERY = "c2d3ea5f";
  const mainKeys = new Set(fpRec.features.map((f) => `${f.session}\0${f.agent}`));
  const stranded = parseFeatures(git(ROOT, ["show", `${RECOVERY}:docs/metrics/ticket-features.tsv`])).filter((f) => !mainKeys.has(`${f.session}\0${f.agent}`));
  const other = stranded.filter((f) => !f.session.startsWith("2026-10-11T09-42")).length; // rows of the branch's base the commit message does not count
  stranded.splice(0, stranded.length, ...stranded.filter((f) => f.session.startsWith("2026-10-11T09-42")));
  const tickets = new Set(stranded.map((f) => f.ticket));
  const noPull = F.out.filter((r) => !r.P);
  console.log(`recovery branch commit ${RECOVERY}: ${stranded.length} features rows, and ${other} others the branch carries over main, (session ${[...new Set(stranded.map((f) => f.session.slice(0, 19)))].join(", ")}) that main lacks; on main: ${ancestor(ROOT, RECOVERY, FP_PIN)}; no PR for its branch in the snapshot: ${!snap.plugin.some((p) => p.headRefName === "chore/run-artifacts-2026-10-18")}; ${count(noPull, (r) => tickets.has(r.tk))} of the ${noPull.length} no-Pull PRs are of its tickets`);
}
const fpNoPull = F.out.filter((r) => !r.P).map((r) => r.pr.createdAt).sort();
const routeFirst = git(ROOT, ["log", "--format=%cI %h", "-S", "ticket-features.pending", "--", "plugin/scripts/ticket-router.mjs"]).trim().split("\n").at(-1);
console.log(`PRs missing any record: ${fpMiss.length}; no Pull: ${fpNoPull.length}, created ${fpNoPull[0]?.slice(0, 16)} … ${fpNoPull.at(-1)?.slice(0, 16)}; first features row dated ${fpRec.features.map((f) => f.run_date).sort()[0]}, first commit naming the pending file in ticket-router.mjs ${routeFirst}; no Ruling: ${count(F.out, (r) => !r.R)} (PR ${F.out.filter((r) => !r.R).map((r) => `#${r.n} merged ${r.pr.mergedAt.slice(0, 10)}`).join(", ")}); no priced implementer row: ${count(F.out, (r) => !r.M)} (${F.out.filter((r) => !r.M).map((r) => `#${r.n}`).join(", ")})`);
console.log(`PRs whose Pull is of an earlier session than the PR's (a retry the Fit still holds the PR to): ${count(F.out, (r) => r.P && !r.F)}; PRs in the Fit's counted+merged: ${count(F.out, (r) => r.status === "counted" && r.fitMerged)}`);
console.log(`Fit units ${F.units.length}: ${JSON.stringify(by(F.units, (u) => u.status))}; per Cell merged: ${tallyFit(F.units).map((c) => `${c.cell} ${c.merged}`).join(", ")}`);
row("phase 0 (receipt dir)", "session", "version", "drain", "fitted", "Close-out");
for (const r of fpRuns.filter((x) => x.fit !== "-")) row(r.dir.slice(0, 16), r.session.slice(5, 16), r.version, r.drain, r.fit, r.closeout.slice(0, 60));
let fpPrev = null, fpDrops = 0;
for (const r of fpRuns.filter((x) => x.fit !== "-")) { const pre = Number(r.fit) - (r.drain === "?" ? 0 : Number(r.drain)); if (fpPrev !== null && pre < fpPrev) fpDrops++; fpPrev = Number(r.fit); }
console.log(`receipts whose pre-drain count is below the previous fitted count (a work-tree reset): ${fpDrops} of ${fpRuns.filter((x) => x.fit !== "-").length - 1}`);
const fpCommits = git(ROOT, ["log", "--format=%h %cs %s", FP_PIN, "--", "docs/metrics/ticket-features.tsv", "docs/metrics/tier-outcomes.tsv"]).trim().split("\n").filter(Boolean);
const fpDays = [...new Set(fpCommits.map((c) => c.split(" ")[1]))].sort();
const gaps = fpDays.slice(1).map((d, i) => ({ from: fpDays[i], to: d, days: (Date.parse(d) - Date.parse(fpDays[i])) / 86_400_000 })).filter((g) => g.days > 3);
console.log(`commits of the features/tier TSVs on main: ${fpCommits.length} on ${fpDays.length} days, newest ${fpCommits[0]?.slice(0, 70)}; gaps over 3 days: ${gaps.map((g) => `${g.from}→${g.to} (${g.days} d)`).join(", ") || "none"}`);
const fpClose = fpRuns.filter((r) => r.closeout !== "none");
console.log(`Close-out receipts on main: ${fpClose.length}; outcomes ${JSON.stringify(by(fpClose, (r) => r.closeout.replace(/ at [0-9a-f]{40}/, "").replace(/PR #\d+/, "PR #N").slice(0, 40)))}`);
