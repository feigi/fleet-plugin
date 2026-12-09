#!/usr/bin/env node
// Derivation script for issue #4588: do a ticket's area history, the facts of the
// files it names, or the spread of the paths it names change which Cell wins?
//
// Every Spend, Cell booking, counted status and Cell comparison comes from the
// Router's own modules, imported from this checkout (plugin/scripts/): `attribute`,
// `generations`, `tally`, `parseFeatures`, `compareCells`, `bootUnit`,
// `bootstrapDiffCI`, `mulberry32`, `TRIP_POINTS` (pull-attribution.mjs), `parseTsv`
// (member-outcomes.mjs), `parseTierOutcomes` (tier-outcomes.mjs), `MIN_N`
// (ticket-router.mjs) and `briefText`, `briefPaths`, `LINE_REF`
// (ticket-text.mjs). What the script adds is arithmetic the Router does not do:
// history joins over earlier Pulls, git facts at a dispatch commit, rank
// statistics, minimum detectable effects, grouping enumeration and permutation
// nulls. Pull set, conventions, bootstrap ranges, MDE formula and the grouping null
// follow docs/research/router-inputs.md (§2, §6) and
// docs/research/dearer-cell-by-difficulty.md (§6) on their research branches.
//
// node docs/research/area-history-inputs-derive.mjs [--cache DIR] [--perms N]
//                                                   [--boot N] [--seed S]
//   --cache DIR  issue-JSON cache (default <os.tmpdir()>/area-history-inputs-cache).
//                Refused inside the repository. A missing issue is fetched with
//                `gh issue view <n> --json number,title,body,labels,comments,
//                createdAt,updatedAt,state`; a failed fetch exits 1.
//   --perms N    permutations for the grouping-gain nulls (default 500).
//   --boot N     bootstrap resamples for every range (default 2000).
//   --seed S     seed for permutations and rank-statistic bootstraps (default 20261209).
// Zero dependencies beyond the repo's own modules and git; Node >= 18. Stdout is
// markdown. Git facts are read from this checkout's first-parent history of HEAD
// and are anchored at each Pull's dispatch commit, so later commits do not move them.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { posix } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "../..");
const S = path.join(ROOT, "plugin/scripts");
const { attribute, generations, tally, parseFeatures, compareCells, bootUnit, bootstrapDiffCI, mulberry32, TRIP_POINTS } = await import(`${S}/pull-attribution.mjs`);
const { parseTsv } = await import(`${S}/member-outcomes.mjs`);
const { parseTierOutcomes } = await import(`${S}/tier-outcomes.mjs`);
const { MIN_N } = await import(`${S}/ticket-router.mjs`);
const { briefText, briefPaths, LINE_REF } = await import(`${S}/ticket-text.mjs`);

// ------------------------------------------------------------------ flags
const argv = process.argv.slice(2);
const flags = { cache: path.join(os.tmpdir(), "area-history-inputs-cache"), perms: 1000, boot: 2000, seed: 20261209 };
const die = (m) => { process.stderr.write(`area-history-inputs-derive: ${m}\n`); process.exit(1); };
for (let i = 0; i < argv.length; i++) {
  const a = argv[i], v = () => (i + 1 < argv.length ? argv[++i] : die(`${a} needs a value`));
  if (a === "--cache") flags.cache = path.resolve(v());
  else if (a === "--perms") flags.perms = Number(v());
  else if (a === "--boot") flags.boot = Number(v());
  else if (a === "--seed") flags.seed = Number(v());
  else die(`unknown flag ${a}`);
}
if (!(flags.perms >= 100)) die("--perms must be at least 100");
if (!path.relative(ROOT, flags.cache).startsWith("..")) die(`--cache ${flags.cache} is inside the repository`);
fs.mkdirSync(flags.cache, { recursive: true });

// ------------------------------------------------------------------ helpers
const out = [];
const P = (s = "") => out.push(s);
const nil = (x) => x === null || x === undefined || Number.isNaN(x);

const f1 = (x) => (nil(x) ? "-" : x.toFixed(1));
const f2 = (x) => (nil(x) ? "-" : x.toFixed(2));
const f3 = (x) => (nil(x) ? "-" : x.toFixed(3));
const sgn2 = (x) => (nil(x) ? "-" : (x >= 0 ? "+" : "") + x.toFixed(2));
const sgn1 = (x) => (nil(x) ? "-" : (x >= 0 ? "+" : "") + x.toFixed(1));
const rng = (c, d = 2) => (c === null || c === undefined ? "n/a" : `[${c[0].toFixed(d)}, ${c[1].toFixed(d)}]`);
const star = (c) => (c === null || c === undefined ? "" : c[0] > 0 || c[1] < 0 ? " *" : "");
const excl0 = (c) => c !== null && c !== undefined && (c[0] > 0 || c[1] < 0);
const sum = (xs) => xs.reduce((a, b) => a + b, 0);
const mean = (xs) => sum(xs) / xs.length;
const sd = (xs) => { const m = mean(xs); return Math.sqrt(sum(xs.map((x) => (x - m) ** 2)) / (xs.length - 1)); };
const sortedNum = (xs) => [...xs].sort((a, b) => a - b);
const quantile = (sorted, q) => { const k = (sorted.length - 1) * q, f = Math.floor(k), c = Math.min(f + 1, sorted.length - 1); return sorted[f] + (sorted[c] - sorted[f]) * (k - f); };
const median = (xs) => quantile(sortedNum(xs), 0.5);
const pctl = (xs, q) => quantile(sortedNum(xs), q);
const fmtNum = (x) => (Number.isInteger(x) ? String(x) : Number(x.toFixed(3)).toString());

function shuffled(n, rand) { // Fisher-Yates permutation of 0..n-1
  const p = Int32Array.from({ length: n }, (_, i) => i);
  for (let i = n - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); const t = p[i]; p[i] = p[j]; p[j] = t; }
  return p;
}
function ranks(xs) { // average ranks, 1-based
  const idx = xs.map((x, i) => [x, i]).sort((a, b) => a[0] - b[0]);
  const r = new Array(xs.length);
  for (let i = 0; i < idx.length;) { let j = i; while (j + 1 < idx.length && idx[j + 1][0] === idx[i][0]) j++; for (let k = i; k <= j; k++) r[idx[k][1]] = (i + j) / 2 + 1; i = j + 1; }
  return r;
}
function pearson(a, b) {
  const ma = mean(a), mb = mean(b);
  let sab = 0, saa = 0, sbb = 0;
  for (let i = 0; i < a.length; i++) { sab += (a[i] - ma) * (b[i] - mb); saa += (a[i] - ma) ** 2; sbb += (b[i] - mb) ** 2; }
  return saa && sbb ? sab / Math.sqrt(saa * sbb) : NaN;
}
const spearman = (a, b) => pearson(ranks(a), ranks(b));
/** P(score of a positive > score of a negative), ties half (rank-sum form). */
function auc(score, positive) {
  const np = positive.filter(Boolean).length, nn = positive.length - np;
  if (!np || !nn) return NaN;
  const r = ranks(score);
  let rp = 0;
  positive.forEach((p, i) => { if (p) rp += r[i]; });
  return (rp - (np * (np + 1)) / 2) / (np * nn);
}

// ------------------------------------------------------------------ data: the Router's own modules
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");
const git = (...a) => { const r = spawnSync("git", ["-C", ROOT, ...a], { encoding: "utf8", maxBuffer: 1 << 29 }); if (r.status !== 0) die(`git ${a.join(" ")} failed: ${r.stderr.trim()}`); return r.stdout; };
const features = parseFeatures(read("docs/metrics/ticket-features.tsv"));
const members = parseTsv(read("docs/metrics/member-outcomes.tsv"));
const verdicts = parseTierOutcomes(read("docs/metrics/tier-outcomes.tsv"));
const WINDOW = "2026-10-03";
const LAST_UNIFORM = "2026-10-31"; // the last run_date on which the draw was uniform over slow-high, task-high, smol-high (dearer-cell-by-difficulty §0)
const all = attribute({ features, members, tiers: verdicts, windowStart: WINDOW });
const order = generations(all);
const units = all.filter((u) => u.pull.exploration_draw !== "" || u.pull.sizing_src === "rule"); // ticket-router.mjs fitPulls
const tallies = tally(units, order);
const CELLS = ["slow-high", "task-high", "smol-high"];
const gitHead = git("rev-parse", "--short", "HEAD").trim();
const Kof = (u) => (u.pull.exploration_draw === "" ? null : Number(u.pull.exploration_draw.split("/")[1]));
const stratumOf = (u) => `${u.stretch}|K${Kof(u)}`;
/** a unit for the Router's comparison functions: its stretch replaced by the stretch joined with the draw set K, inside which the Cell was a uniform draw */
const asUnit = (u) => ({ ...u, stretch: stratumOf(u) });

// the population: counted, merged, newest generation, run_date <= LAST_UNIFORM, Fit's set
const newest = tallies.filter((t) => CELLS.includes(t.cell)).flatMap((t) => t.pulls);
const popUnits = newest.filter((u) => u.merged && u.pull.run_date <= LAST_UNIFORM);

// issue cache
function issue(n) {
  const file = path.join(flags.cache, `${n}.json`);
  if (!fs.existsSync(file) || fs.statSync(file).size === 0) {
    const r = spawnSync("gh", ["issue", "view", String(n), "--json", "number,title,body,labels,comments,createdAt,updatedAt,state"], { encoding: "utf8", maxBuffer: 64 << 20 });
    if (r.status !== 0) die(`gh issue view ${n} failed: ${r.stderr.trim()}`);
    fs.writeFileSync(file, r.stdout);
  }
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

// ------------------------------------------------------------------ named paths, areas
const stripRef = (t) => t.replace(LINE_REF, "");
/** a named token as a repo-relative path without trailing slashes; `slash` when the brief spelled it with a trailing slash */
const normToken = (t) => { const s = stripRef(t); const q = posix.normalize(s.replace(/\/+$/, "") || "/"); return { p: q, slash: s.endsWith("/") }; };
/** a token that can name a path inside the checkout: not absolute, not `~`, not a URL, not climbing out of it */
const isRepoToken = (t) => !(t.startsWith("/") || t.startsWith("~") || t.includes("://") || /^\.\.(\/|$)/.test(normToken(t).p) || normToken(t).p === "/");

const AREAS = ["plugin/scripts", "plugin/agents", "docs", "tests", "other"];
const areaOf = (p) => AREAS.slice(0, 4).find((a) => p === a || p.startsWith(`${a}/`)) ?? "other";

const SEC_START = (u) => { const s = u.pull.session; return /^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z/.test(s) ? Date.parse(`${s.slice(0, 10)}T${s.slice(11, 13)}:${s.slice(14, 16)}:${s.slice(17, 19)}.${s.slice(20, 23)}Z`) / 1000 : null; };


// ------------------------------------------------------------------ git: the first-parent history of HEAD, newest first
// `git log --first-parent --name-only` lists, for a merge commit, what it brought in against its first parent, so a PR's files count at its merge.
const commits = []; // { sha, ct }
const touched = new Map(); // path -> commit indexes, ascending (newest first)
for (const chunk of git("log", "--first-parent", "--name-only", "--format=%x01%H%x09%ct").split("\x01").slice(1)) {
  const [head, ...rest] = chunk.split("\n");
  const [sha, ct] = head.split("\t");
  const idx = commits.length;
  commits.push({ sha, ct: Number(ct) });
  for (const f of rest) if (f) (touched.get(f) ?? touched.set(f, []).get(f)).push(idx);
}
/** The dispatch commit of a Pull: the newest first-parent commit whose committer time is at or before the Pull's session start (the session id opens with its start time). Index into `commits`, or null. */
function dispatchIdx(ts) {
  if (ts === null) return null;
  let lo = 0, hi = commits.length; // first index with ct <= ts (ct is non-increasing along the list)
  while (lo < hi) { const mid = (lo + hi) >> 1; if (commits[mid].ct <= ts) hi = mid; else lo = mid + 1; }
  return lo < commits.length ? lo : null;
}
/** `git cat-file --batch` over `<sha>:<path>` specs: type, size and, for a blob, its line count as the Router's namedLines counts it (its \n's, plus one when the last line has none). */
function batchLookup(specs) {
  const r = spawnSync("git", ["-C", ROOT, "cat-file", "--batch"], { input: specs.map((s) => `${s}\n`).join(""), maxBuffer: 1 << 30 });
  if (r.status !== 0) die(`git cat-file --batch failed: ${String(r.stderr).trim()}`);
  const buf = r.stdout;
  let pos = 0;
  const res = new Map();
  for (const spec of specs) {
    const nl = buf.indexOf(10, pos);
    const header = buf.toString("utf8", pos, nl);
    pos = nl + 1;
    const parts = header.split(" ");
    if (parts.length !== 3 || !/^\d+$/.test(parts[2])) { res.set(spec, { type: "missing" }); continue; }
    const n = Number(parts[2]);
    let lines = null;
    if (parts[1] === "blob") {
      let c = 0;
      for (let i = pos; i < pos + n; i++) if (buf[i] === 10) c++;
      lines = n > 0 && buf[pos + n - 1] !== 10 ? c + 1 : c;
    }
    pos += n + 1;
    res.set(spec, { type: parts[1], size: n, lines });
  }
  return res;
}

// ------------------------------------------------------------------ the tree at a dispatch commit, and what a brief's tokens name there
const trees = new Map();
function treeAt(idx) {
  let t = trees.get(idx);
  if (t) return t;
  const files = new Set(), dirs = new Set(), byBase = new Map(), exts = new Set();
  for (const p of git("-c", "core.quotepath=false", "ls-tree", "-r", "--name-only", "-z", commits[idx].sha).split("\0")) {
    if (!p) continue;
    files.add(p);
    const b = posix.basename(p);
    (byBase.get(b) ?? byBase.set(b, []).get(b)).push(p);
    const e = /\.([A-Za-z0-9]+)$/.exec(b)?.[1]?.toLowerCase();
    if (e) exts.add(e);
    for (let d = posix.dirname(p); d !== "." && !dirs.has(d); d = posix.dirname(d)) dirs.add(d);
  }
  t = { files, dirs, byBase, exts };
  trees.set(idx, t);
  return t;
}
const JUNK = /[<>[\]{}*?!:=,;'"\\$|^]/;
/**
 * What one backticked token of a brief (`briefPaths`) names at a dispatch commit. A token is `found` when the tree holds it as a
 * file or directory from the repository root (`how` exact), or, failing that, when exactly one file of the tree is that path's
 * tail: a bare name resolves to the one file with that basename (`base`), a path such as `run-team/SKILL.md` to the one file whose
 * path ends in it (`suffix`). `ambiguous` when several files match. `new` when none does and the token is spelled under a
 * directory of the tree or with an extension the tree has (a bare name needs the extension). Otherwise `dropped`, as is any token
 * with glob, placeholder or shell characters. `outside` is a token that is absolute, `~`, a URL or climbs out of the checkout.
 * Only `found` and `new` count as named paths below.
 */
function classify(raw, tree) {
  if (!isRepoToken(raw)) return { raw, kind: "outside" };
  const { p, slash } = normToken(raw);
  if (JUNK.test(p)) return { raw, kind: "dropped" };
  const ext = /\.([A-Za-z0-9]+)$/.exec(posix.basename(p))?.[1]?.toLowerCase();
  const known = ext !== undefined && !!tree?.exts.has(ext);
  const spelled = p.includes("/") || slash;
  if (!tree) return { raw, kind: "dropped", spelled };
  if (tree.files.has(p)) return { raw, kind: "found", how: "exact", path: p, dir: false, spelled };
  if (tree.dirs.has(p)) return { raw, kind: "found", how: "exact", path: p, dir: true, spelled };
  if (!slash) {
    const hits = (tree.byBase.get(posix.basename(p)) ?? []).filter((f) => f === p || f.endsWith(`/${p}`));
    if (hits.length === 1) return { raw, kind: "found", how: spelled ? "suffix" : "base", path: hits[0], dir: false, spelled };
    if (hits.length > 1) return { raw, kind: "ambiguous", spelled };
  }
  if (spelled) return tree.dirs.has(p.split("/")[0]) || known ? { raw, kind: "new", path: p, dir: slash, spelled } : { raw, kind: "dropped", spelled };
  return known && !p.startsWith(".") ? { raw, kind: "new", path: null, dir: false, spelled } : { raw, kind: "dropped", spelled };
}
const pullInfo = new Map(); // unit -> the named paths of its ticket as read at its dispatch commit
const issues = new Map();
function infoOf(u) {
  let x = pullInfo.get(u);
  if (x) return x;
  const iss = issues.get(u.pull.ticket) ?? issues.set(u.pull.ticket, issue(u.pull.ticket)).get(u.pull.ticket);
  const di = dispatchIdx(SEC_START(u));
  const toks = briefPaths(briefText(iss).trim()).map((t) => classify(t, di === null ? null : treeAt(di)));
  const used = new Map(); // distinct named paths: resolved path, or the spelled bare name when new
  for (const t of toks) if (t.kind === "found" || t.kind === "new") used.set(t.path ?? `bare:${normToken(t.raw).p}`, t);
  const keys = new Set(), dirs = new Set(), areaCount = new Map();
  for (const t of toks) if (t.kind === "found" || t.kind === "new") { keys.add(normToken(t.raw).p); if (t.path) keys.add(t.path); }
  for (const t of used.values()) {
    if (!t.path) continue;
    dirs.add(t.dir ? t.path : posix.dirname(t.path));
    const a = areaOf(t.path);
    areaCount.set(a, (areaCount.get(a) ?? 0) + 1);
  }
  x = { di, toks, used: [...used.values()], keys: [...keys], dirs: [...dirs], areas: [...areaCount.keys()], areaCount };
  pullInfo.set(u, x);
  return x;
}

// ------------------------------------------------------------------ rows and the derived inputs
const DAY = 86400;
const mkRow = (u) => ({ u, cell: u.cell, K: Kof(u), session: u.pull.session, ticket: u.pull.ticket, f: u.pull, usd: u.spend, min: u.workS / 60, merged: u.merged ? 1 : 0, claims: u.claims, failed: u.falseClaims, ts: SEC_START(u), inp: {} });
const allRows = popUnits.map(mkRow);
const pairRows = allRows.filter((r) => r.cell !== "smol-high"); // slow-high and task-high, both periods
const byCell = (rs, c) => rs.filter((r) => r.cell === c);

// File facts at the dispatch commit, and spread
const FACT_KEYS = ["new_any", "new_share", "lines_total", "lines_max", "commits30", "commits_all", "days_since"];
function deriveFileFacts(rows) {
  const specs = new Set();
  for (const r of rows) { const x = infoOf(r.u); if (x.di !== null) for (const t of x.used) if (t.kind === "found" && !t.dir) specs.add(`${commits[x.di].sha}:${t.path}`); }
  const look = batchLookup([...specs]);
  for (const r of rows) {
    const x = infoOf(r.u);
    r.di = x.di;
    r.inp.dirs = x.dirs.length;
    r.inp.n_areas = x.areas.length;
    r.inp.area = x.areas.length === 0 ? "none" : AREAS.map((a) => [a, x.areaCount.get(a) ?? 0]).sort((a, b) => b[1] - a[1])[0][0]; // the area holding most named paths; ties to the first of AREAS
    for (const k of FACT_KEYS) r.inp[k] = null;
    if (x.di === null || x.used.length === 0) continue;
    let fresh = 0, lt = 0, lm = 0, c30 = 0, call = 0, last = null;
    for (const t of x.used) {
      if (t.kind === "new") { fresh++; continue; }
      if (t.dir) continue;
      const L = look.get(`${commits[x.di].sha}:${t.path}`);
      lt += L.lines; lm = Math.max(lm, L.lines);
      const hist = (touched.get(t.path) ?? []).filter((i) => i >= x.di);
      call += hist.length;
      c30 += hist.filter((i) => commits[i].ct >= r.ts - 30 * DAY).length;
      if (hist.length) { const d = (r.ts - commits[hist[0]].ct) / DAY; last = last === null ? d : Math.min(last, d); }
    }
    Object.assign(r.inp, { new_any: fresh > 0 ? 1 : 0, new_share: fresh / x.used.length, lines_total: lt, lines_max: lm, commits30: c30, commits_all: call, days_since: last });
  }
}
deriveFileFacts(allRows);

// Area history: counted Pulls of the Fit's set whose session started strictly before this Pull's, of another ticket
const histUnits = units.filter((u) => u.status === "counted" && u.pull.run_date <= LAST_UNIFORM); // any Cell, any generation; no later Pull can be earlier than a population Pull
const LEVELS = [["path", (x) => x.keys], ["dir", (x) => x.dirs], ["area", (x) => x.areas]];
/** the earlier Pulls sharing a key with `r` at a level; `strict` keeps only merged Pulls whose Ruling is dated before this Pull's run_date */
function earlier(r, keyOf, strict) {
  const mine = new Set(keyOf(infoOf(r.u)));
  if (mine.size === 0) return [];
  return histUnits.filter((e) => e.pull.session < r.session && e.pull.ticket !== r.ticket
    && (!strict || (e.merged && e.ruling !== null && e.ruling.run_date < r.f.run_date))
    && keyOf(infoOf(e)).some((k) => mine.has(k)));
}
function deriveHistory(rows, strict) {
  const res = new Map();
  for (const r of rows) {
    const h = {};
    for (const [lv, keyOf] of LEVELS) {
      const es = earlier(r, keyOf, strict);
      const merged = sum(es.map((e) => (e.merged ? 1 : 0))), claims = sum(es.map((e) => e.claims));
      h[`${lv}_n`] = es.length;
      h[`${lv}_usd`] = merged ? sum(es.map((e) => e.spend)) / merged : null;
      h[`${lv}_fail`] = claims ? sum(es.map((e) => e.falseClaims)) / claims : null;
      h[`${lv}_slow`] = es.length ? es.filter((e) => e.cell === "slow-high").length / es.length : null;
      const cc = new Map();
      for (const e of es) cc.set(e.cell, (cc.get(e.cell) ?? 0) + 1);
      const top = Math.max(0, ...cc.values());
      h[`${lv}_modal`] = es.length ? es.filter((e) => cc.get(e.cell) === top).reduce((a, e) => (e.pull.session > a.pull.session ? e : a)).cell : "none"; // most-served Cell; a tie goes to the Cell of the latest of the tied
    }
    res.set(r, h);
  }
  return res;
}
for (const [r, h] of deriveHistory(allRows, false)) Object.assign(r.inp, h);
const STRICT_HIST = deriveHistory(allRows, true); // the stricter history, for the sensitivity

// ------------------------------------------------------------------ the inputs
const AREA_CATS = [...AREAS, "none"];
const HIST_DEF = {
  n: (what) => `count of earlier Pulls ${what}`,
  usd: (what) => `Spend per merged PR (Σ spend / Σ merged) of the earlier Pulls ${what}; missing when there are none`,
  fail: (what) => `false claims per claim of the earlier Pulls ${what}; missing when there are none`,
  slow: (what) => `share of the earlier Pulls ${what} that slow-high served; missing when there are none`,
};
const WHAT = { path: "naming one of this ticket's paths", dir: "naming a path in one of this ticket's directories", area: "naming a path in one of this ticket's top-level areas" };
const INPUTS = [
  ...LEVELS.flatMap(([lv]) => ["n", "usd", "fail", "slow"].map((s) => ({ name: `${lv}_${s}`, family: "area history", kind: "num", def: HIST_DEF[s](WHAT[lv]) }))),
  { name: "new_any", family: "file facts", kind: "num", def: "1 when a named path is absent at the dispatch commit, else 0" },
  { name: "new_share", family: "file facts", kind: "num", def: "absent named paths / named paths" },
  { name: "lines_total", family: "file facts", kind: "num", def: "Σ line counts of the named files that exist at the dispatch commit" },
  { name: "lines_max", family: "file facts", kind: "num", def: "the longest named file that exists at the dispatch commit, in lines" },
  { name: "commits30", family: "file facts", kind: "num", def: "Σ over the existing named files of first-parent commits touching the file in the 30 days to the dispatch commit" },
  { name: "commits_all", family: "file facts", kind: "num", def: "the same over all history to the dispatch commit" },
  { name: "days_since", family: "file facts", kind: "num", def: "days from the newest commit touching any existing named file to the session start; missing when none has a commit" },
  { name: "dirs", family: "spread", kind: "num", def: "distinct directories of the named paths" },
  { name: "n_areas", family: "spread", kind: "num", def: "distinct top-level areas of the named paths" },
  { name: "area", family: "spread", kind: "cat", def: `the top-level area holding most named paths (${AREA_CATS.join(", ")}; none = no named path)` },
];
for (const i of INPUTS) i.get = (r) => r.inp[i.name];
const REFERENCE = ["brief_chars", "criteria", "comments", "age_days", "paths", "test_paths", "xrefs"].map((name) => ({ name, family: "recorded, tested earlier", kind: "num", get: (r) => Number(r.f[name]) }));
for (const r of allRows) r.au = asUnit(r.u);

// ------------------------------------------------------------------ comparison helpers: the Router's compareCells and bootstrapDiffCI
const M = [["usd", "usd_per_merged", 1], ["minutes", "minutes_per_merged", 1], ["fail", "fail_rate", 100]];
const unitsOf = (rows, measure) => rows.map((r) => bootUnit(r.au, measure));
/** one side of a comparison: `cell` against `base` over the strata they share, as the Fit's rows compare them */
function compare(rows, cell, base) {
  const a = rows.filter((r) => r.cell === cell), b = rows.filter((r) => r.cell === base);
  const c = compareCells(a.map((r) => r.au), b.map((r) => r.au));
  const o = { a, b, c, n: [c.cell.n, c.base.n] };
  for (const [m, key, sc] of M) {
    const x = c.cell[key], y = c.base[key];
    o[m] = x === null || y === null ? null : { cell: x * sc, base: y * sc, gap: (x - y) * sc };
    o[`${m}R`] = a.length && b.length ? bootstrapDiffCI(unitsOf(a, m), unitsOf(b, m), { iterations: flags.boot }) : null;
  }
  return o;
}
const MDE_K = 1.959964 + 0.841621; // 80% power at 5% two-sided
/** variance of a group's per-Pull figure over its n Pulls: $ and minutes the per-Pull variance; fail the binomial variance of the rate times n / claims */
function varOf(rs, key) {
  if (rs.length < 2) return NaN;
  if (key === "fail") { const c = sum(rs.map((r) => r.claims)), p = sum(rs.map((r) => r.failed)) / c; return (1e4 * p * (1 - p) * rs.length) / c; }
  return sd(rs.map((r) => (key === "usd" ? r.usd : r.min))) ** 2;
}
/** smallest gap (2 groups) or interaction (4 groups) 80%-powered at 5% two-sided: 2.8016 * sqrt(Σ var/n) over the groups */
const mdeOf = (groups, key) => MDE_K * Math.sqrt(sum(groups.map((g) => varOf(g, key) / g.length)));
/** Pulls per group so that a gap/interaction of size `delta` is 80%-detectable at 5% (groups of equal size): n = 2.8016² Σ var / delta² */
const needOf = (groups, key, delta) => (delta === 0 ? Infinity : (MDE_K ** 2 * sum(groups.map((g) => varOf(g, key)))) / delta ** 2);
const fmtN = (x) => (!Number.isFinite(x) ? "-" : x >= 1e5 ? x.toExponential(1) : Math.round(x).toLocaleString("en-US"));

/** interaction (gap on `hi` minus gap on `lo`) with its range: the difference of two independent bootstrap draws of the Router's own gap, each draw one `bootstrapDiffCI` call with iterations: 1 (the Router's resampling and pooling, ends rounded to 0.01) */
function interaction(hi, lo, m, seedBase) {
  if (!hi[m] || !lo[m]) return null;
  const A = [unitsOf(hi.a, m), unitsOf(hi.b, m)], B = [unitsOf(lo.a, m), unitsOf(lo.b, m)];
  const draws = [];
  for (let i = 0; i < flags.boot; i++) {
    const h = bootstrapDiffCI(A[0], A[1], { iterations: 1, seed: seedBase + 2 * i });
    const l = bootstrapDiffCI(B[0], B[1], { iterations: 1, seed: seedBase + 2 * i + 1 });
    if (h && l) draws.push(h[0] - l[0]);
  }
  if (draws.length < flags.boot / 2) return null;
  draws.sort((x, y) => x - y);
  return { point: hi[m].gap - lo[m].gap, range: [Number(draws[Math.floor(0.025 * (draws.length - 1))].toFixed(2)), Number(draws[Math.ceil(0.975 * (draws.length - 1))].toFixed(2))] };
}

// the cuts: a numeric input at the median of the slow-high and task-high Pulls that have it (strict `>`, `>=` when nothing exceeds the median); an area category against the rest
function specsOf(pool, inputs = INPUTS) {
  const specs = [];
  for (const inp of inputs) {
    if (inp.kind === "cat") {
      for (const a of AREA_CATS.slice(0, 5)) specs.push({ input: inp.name, family: inp.family, cut: `= ${a}`, hiLabel: `= ${a}`, loLabel: `not ${a}`, side: (r) => (inp.get(r) === a ? "hi" : "lo") });
      continue;
    }
    const nn = pool.map((r) => inp.get(r)).filter((v) => v !== null);
    const med = median(nn), strict = nn.some((v) => v > med);
    specs.push({ input: inp.name, family: inp.family, cut: strict ? `> ${fmtNum(med)}` : `>= ${fmtNum(med)}`, hiLabel: strict ? `> ${fmtNum(med)}` : `>= ${fmtNum(med)}`, loLabel: strict ? `<= ${fmtNum(med)}` : `< ${fmtNum(med)}`, side: (r) => { const v = inp.get(r); return v === null ? "none" : (strict ? v > med : v >= med) ? "hi" : "lo"; } });
  }
  return specs;
}
const CUTS = specsOf(pairRows);

// ================================================================== report
const pairInputs = (inp) => pairRows.map((r) => inp.get(r)).filter((v) => v !== null);
P("# area-history-inputs derive output");
P();
P(`Window start ${WINDOW}; ${all.length} Pulls in the window, ${units.length} in the Fit's set (ticket-router.mjs fitPulls); population: counted, merged, newest-generation Pulls of ${CELLS.join(", ")} with run_date <= ${LAST_UNIFORM}: ${allRows.length} (${CELLS.map((c) => `${c} ${byCell(allRows, c).length}`).join(", ")}); ${issues.size} distinct tickets read; seed ${flags.seed}; perms ${flags.perms}; boot ${flags.boot}.`);
P(`Issue cache: ${flags.cache} (newest \`updatedAt\` among the ${issues.size} issues read: ${new Date(Math.max(...[...issues.values()].map((i) => Date.parse(i.updatedAt)))).toISOString()}; \`briefText\`/\`briefPaths\` run on that text).`);

// ------------------------------------------------------------------ 0. Pull set
P();
P("## 0. The Pull set");
P();
P("Per Cell, newest generation, counted and merged, run_date <= 2026-10-31 (every one of these merged, so $ and minutes per merged PR equal the Pull mean). Fail = false claims / claims.");
P();
P("| Cell | Model | n | failed first review (Pulls) | failed/claims | $/merged | min/merged | $ per Pull sd |");
P("|---|---|---|---|---|---|---|---|");
for (const c of CELLS) {
  const rs = byCell(allRows, c);
  P(`| ${c} | ${rs[0].u.generation} | ${rs.length} | ${rs.filter((r) => r.failed > 0).length} | ${sum(rs.map((r) => r.failed))}/${sum(rs.map((r) => r.claims))} | ${f2(sum(rs.map((r) => r.usd)) / sum(rs.map((r) => r.merged)))} | ${f1(sum(rs.map((r) => r.min)) / sum(rs.map((r) => r.merged)))} | ${f2(sd(rs.map((r) => r.usd)))} |`);
}
P();
{
  const c = compare(pairRows, "task-high", "slow-high");
  P(`task-high - slow-high over the ${c.c.stretches} strata (stretch x draw set K) both Cells share, n ${c.n[0]} / ${c.n[1]} (Router \`compareCells\`; ranges \`bootstrapDiffCI\`, ${flags.boot} resamples): $ ${f2(c.usd.cell)} vs ${f2(c.usd.base)}, gap ${sgn2(c.usd.gap)} ${rng(c.usdR)}${star(c.usdR)}; minutes ${f1(c.minutes.cell)} vs ${f1(c.minutes.base)}, gap ${sgn1(c.minutes.gap)} ${rng(c.minutesR, 1)}${star(c.minutesR)}; fail ${f1(c.fail.cell)}% vs ${f1(c.fail.base)}%, gap ${sgn1(c.fail.gap)} pts ${rng(c.failR, 1)}${star(c.failR)}; under the ${TRIP_POINTS}-point floor: ${c.c.underFloor}.`);
  P();
  P(`MDE on this pool (80% power, 5% two-sided, 2.8016 * sqrt(Σ var/n), per-Pull sd): $ ${f2(mdeOf([c.a, c.b], "usd"))}, minutes ${f1(mdeOf([c.a, c.b], "min"))}, fail ${f1(mdeOf([c.a, c.b], "fail"))} pts.`);
  const s = compare(allRows, "smol-high", "slow-high");
  P();
  P(`smol-high - slow-high over the ${s.c.stretches} strata they share (draw set K = 3 only), n ${s.n[0]} / ${s.n[1]}: $ ${f2(s.usd.cell)} vs ${f2(s.usd.base)}, gap ${sgn2(s.usd.gap)} ${rng(s.usdR)}${star(s.usdR)}; minutes gap ${sgn1(s.minutes.gap)} ${rng(s.minutesR, 1)}${star(s.minutesR)}; fail ${f1(s.fail.cell)}% vs ${f1(s.fail.base)}%, gap ${sgn1(s.fail.gap)} pts ${rng(s.failR, 1)}${star(s.failR)}; under the floor: ${s.c.underFloor}.`);
}

// ------------------------------------------------------------------ 1. what was derived
P();
P("## 1. What was derived");
P();
P("### 1.1 Ordering, and the Pulls an area history may read");
P();
{
  const untimed = histUnits.filter((u) => SEC_START(u) === null).length;
  const sessions = new Map();
  for (const r of allRows) sessions.set(r.session, (sessions.get(r.session) ?? 0) + 1);
  const per = [...sessions.values()];
  P(`Ordering key: the Pull's \`session\` id, which opens with the session's start time (\`2026-10-11T10-52-47-055Z_<uuid>\`), compared as a string. A Pull reads an earlier counted Pull of the Fit's set (any Cell, any generation, merged or not, \`status\` counted) when that Pull's session is strictly smaller and its ticket is another ticket. Pulls of one session run side by side and are not earlier than each other; the record holds no per-Pull dispatch time to order them by. ${histUnits.length} counted Pulls of the Fit's set with run_date <= ${LAST_UNIFORM} (run dates ${histUnits.map((u) => u.pull.run_date).sort()[0]} to ${histUnits.map((u) => u.pull.run_date).sort().at(-1)}); ${untimed} of them have no session start time. The ${allRows.length} population Pulls fall in ${sessions.size} sessions of ${Math.min(...per)} to ${Math.max(...per)} Pulls (median ${fmtNum(median(per))}), so an area history is a function of the sessions before the Pull's own.`);
  P();
  P("A key is a spelled or resolved path (path level), a directory (directory level) or a top-level area (area level) that the earlier Pull's ticket also names; a Pull that names nothing at a level has no earlier Pull at it. Counts over the 256 population Pulls (224 slow-high / task-high):");
  P();
  P("| level | earlier Pulls: median | max | Pulls with none | with none, stricter history |");
  P("|---|---|---|---|---|");
  for (const [lv] of LEVELS) {
    const ns = allRows.map((r) => r.inp[`${lv}_n`]), ss = allRows.map((r) => STRICT_HIST.get(r)[`${lv}_n`]);
    P(`| ${lv} | ${fmtNum(median(ns))} | ${Math.max(...ns)} | ${ns.filter((n) => n === 0).length} | ${ss.filter((n) => n === 0).length} |`);
  }
  P();
  P(`Stricter history (sensitivity, § 9): only merged earlier Pulls whose Ruling is dated before this Pull's run_date, so the outcome is on record at dispatch. Its median earlier-Pull count at path / directory / area level: ${LEVELS.map(([lv]) => fmtNum(median(allRows.map((r) => STRICT_HIST.get(r)[`${lv}_n`])))).join(" / ")}.`);
  P();
  P("Modal Cell of the earlier Pulls (most-served; a tie goes to the Cell of the latest of the tied), over the 224 slow-high / task-high Pulls:");
  P();
  P("| level | none | slow-high | task-high | smol-high | other |");
  P("|---|---|---|---|---|---|");
  for (const [lv] of LEVELS) {
    const m = pairRows.map((r) => r.inp[`${lv}_modal`]);
    P(`| ${lv} | ${m.filter((x) => x === "none").length} | ${m.filter((x) => x === "slow-high").length} | ${m.filter((x) => x === "task-high").length} | ${m.filter((x) => x === "smol-high").length} | ${m.filter((x) => !["none", "slow-high", "task-high", "smol-high"].includes(x)).length} |`);
  }
}
P();
P("### 1.2 The dispatch commit");
P();
{
  const rs = allRows, found = rs.filter((r) => r.di !== null);
  const lag = found.map((r) => (r.ts - commits[r.di].ct) / 3600);
  P(`Method: the newest first-parent commit of HEAD whose committer time is at or before the Pull's session start time (not its run date, and not its PR's base). Found for ${found.length} of ${rs.length} population Pulls; not found for ${rs.length - found.length}. Among the ${histUnits.length} Pulls an area history reads, not found for ${histUnits.filter((u) => infoOf(u).di === null).length}. ${new Set(found.map((r) => r.di)).size} distinct commits. Hours between that commit and the session start: median ${f1(median(lag))}, 90th percentile ${f1(pctl(lag, 0.9))}, max ${f1(Math.max(...lag))}. The tree at that commit (\`git ls-tree -r\`) is what a named token is read against.`);
  P();
  P(`[INFERENCE] a session merges PRs while it runs and a Pull is dispatched some time after the session starts, so a late Pull of a session meets a newer main than this commit; the record has no per-Pull dispatch time. § 1.4 compares the result with the line counts the Router itself recorded at dispatch.`);
}
P();
P("### 1.3 What the brief's backticked tokens name at the dispatch commit");
P();
{
  const kinds = new Map();
  for (const r of allRows) for (const t of infoOf(r.u).toks) { const k = `${t.kind} | ${t.how ?? "-"} | ${t.spelled === undefined ? "-" : t.spelled ? "with /" : "bare"}`; kinds.set(k, (kinds.get(k) ?? 0) + 1); }
  P("`briefPaths` tokens of the 256 population Pulls by what they name there (`classify`: `found` = the tree holds the token from the root as a file or directory (`exact`), or exactly one file ends in it (`base` for a bare name, `suffix` for a path such as `run-team/SKILL.md`); `ambiguous` = several files do; `new` = none does, but the token is spelled under a directory the tree has or with an extension the tree has; `dropped` = placeholders, globs, flags, names with an extension the tree lacks; `outside` = absolute, `~`, URL or `..`):");
  P();
  P("| kind | resolved by | spelled | tokens |");
  P("|---|---|---|---|");
  for (const [k, n] of [...kinds].sort((a, b) => b[1] - a[1])) P(`| ${k} | ${n} |`);
  const nn = allRows.map((r) => infoOf(r.u).used.length);
  P();
  P(`Named paths per Pull (found + new, distinct): median ${fmtNum(median(nn))}, max ${Math.max(...nn)}; ${nn.filter((n) => n === 0).length} of ${allRows.length} Pulls name none (their file facts are missing, their directories 0, their area \`none\`). Of the named paths, ${sum(allRows.map((r) => infoOf(r.u).used.filter((t) => t.kind === "new").length))} of ${sum(nn)} are \`new\` at their dispatch commit.`);
  const news = new Map();
  for (const r of allRows) for (const t of infoOf(r.u).used) if (t.kind === "new") { const k = t.path ?? normToken(t.raw).p; news.set(k, (news.get(k) ?? 0) + 1); }
  P();
  P(`The \`new\` tokens that recur (up to 12 of ${news.size} distinct; [INFERENCE] some are runtime or generated files and not files a ticket creates):`);
  P();
  P("| token | Pulls |");
  P("|---|---|");
  for (const [k, n] of [...news].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).slice(0, 12)) P(`| ${k} | ${n} |`);
}
P();
P("### 1.4 The line counts against the ones the Router recorded at dispatch");
P();
{
  // November Pulls carry `named_paths` and `named_lines` (written at dispatch by the Router's namedLines from its own checkout)
  const rec = units.filter((u) => u.pull.named_paths !== "" && SEC_START(u) !== null);
  const items = [];
  for (const u of rec) {
    const di = dispatchIdx(SEC_START(u));
    if (di === null) continue;
    const toks = u.pull.named_paths.split(" "), lns = u.pull.named_lines.split(" ");
    toks.forEach((t, i) => {
      if (!isRepoToken(t)) return;
      const { p, slash } = normToken(t);
      if (!(p.includes("/") || slash)) return;
      items.push({ spec: `${commits[di].sha}:${p}`, rec: lns[i], t });
    });
  }
  const look = batchLookup([...new Set(items.map((i) => i.spec))]);
  const mine = (s) => { const L = look.get(s); return L.type === "blob" ? String(L.lines) : L.type === "tree" ? "dir" : "-"; };
  let same = 0, numBoth = 0, numSame = 0, recMissing = 0, mineMissing = 0;
  const diffs = [];
  for (const it of items) {
    const m = mine(it.spec);
    if (m === it.rec) same++;
    else if (it.rec === "-") recMissing++;
    else if (m === "-") mineMissing++;
    if (/^\d+$/.test(m) && /^\d+$/.test(it.rec)) { numBoth++; if (m === it.rec) numSame++; else diffs.push(Math.abs(Number(m) - Number(it.rec)) / Math.max(1, Number(it.rec))); }
  }
  P(`${rec.length} Pulls of the Fit's set carry a recorded \`named_paths\` (none dated before 2026-11-01 does, so none is in the population). Their spelled paths (a token with a \`/\`; a bare name the Router reads only from the root) number ${items.length}; read at the commit found for their session start: identical entry (line count, \`dir\` or \`-\`) on ${same} (${f1((100 * same) / items.length)}%); the Router recorded \`-\` where the tree has the file on ${recMissing}; the tree lacks what the Router found on ${mineMissing}. Where both are line counts: ${numBoth}, identical on ${numSame}; the other ${numBoth - numSame} differ by a median ${diffs.length ? f2(100 * median(diffs)) : "-"}% of the recorded count (max ${diffs.length ? f1(100 * Math.max(...diffs)) : "-"}%).`);
}
P();
P("### 1.5 The inputs");
P();
P(`${INPUTS.length} derived inputs in three families; \`n\` = slow-high / task-high Pulls that have a value (of ${pairRows.length}). Numeric inputs are cut at the median of those Pulls (strict \`>\`; \`>=\` when nothing exceeds the median), \`area\` one category against the rest.`);
P();
P("| family | input | definition | n | median | min | max | cut |");
P("|---|---|---|---|---|---|---|---|");
for (const inp of INPUTS) {
  const cuts = CUTS.filter((c) => c.input === inp.name);
  if (inp.kind === "cat") { P(`| ${inp.family} | ${inp.name} | ${inp.def} | ${pairRows.length} | ${AREA_CATS.map((a) => `${a} ${pairRows.filter((r) => inp.get(r) === a).length}`).join(", ")} | | | ${cuts.map((c) => c.cut).join("; ")} |`); continue; }
  const v = pairInputs(inp);
  P(`| ${inp.family} | ${inp.name} | ${inp.def} | ${v.length} | ${fmtNum(median(v))} | ${fmtNum(Math.min(...v))} | ${fmtNum(Math.max(...v))} | ${cuts[0].cut} |`);
}

// ------------------------------------------------------------------ 2. independence of the draw
function independence(rows, inputs, nperm) {
  const res = [];
  for (const inp of inputs) {
    const per = [...new Set(rows.map((r) => stratumOf(r.u)))].sort().map((st) => {
      const rs = rows.filter((r) => stratumOf(r.u) === st && inp.get(r) !== null);
      const cells = [...new Set(rs.map((r) => r.cell))].sort();
      const lab = rs.map((r) => cells.indexOf(r.cell));
      const n = rs.length, C = cells.length;
      if (inp.kind === "num") {
        const rk = ranks(rs.map((r) => inp.get(r)));
        const g = (n + 1) / 2;
        return { lab, n, stat: () => { const sums = new Float64Array(C), cnt = new Float64Array(C); lab.forEach((l, i) => { sums[l] += rk[i]; cnt[l]++; }); let h = 0; for (let c = 0; c < C; c++) if (cnt[c]) h += cnt[c] * (sums[c] / cnt[c] - g) ** 2; return n > 1 ? (12 / (n * (n + 1))) * h : 0; } };
      }
      const cats = [...new Set(rs.map((r) => String(inp.get(r))))].sort();
      const val = rs.map((r) => cats.indexOf(String(inp.get(r))));
      return { lab, n, stat: () => { const o = new Float64Array(C * cats.length), rt = new Float64Array(C), ct = new Float64Array(cats.length); lab.forEach((l, i) => { o[l * cats.length + val[i]]++; rt[l]++; ct[val[i]]++; }); let x = 0; for (let c = 0; c < C; c++) for (let k = 0; k < cats.length; k++) { const e = (rt[c] * ct[k]) / n; if (e) x += (o[c * cats.length + k] - e) ** 2 / e; } return x; } };
    });
    const rand = mulberry32(flags.seed + 7);
    const stat = () => sum(per.map((p) => p.stat()));
    const real = stat();
    let ge = 0;
    for (let it = 0; it < nperm; it++) { for (const p of per) { const pm = shuffled(p.n, rand), l0 = p.lab.slice(); for (let i = 0; i < p.n; i++) p.lab[i] = l0[pm[i]]; } if (stat() >= real - 1e-9) ge++; }
    res.push({ name: inp.name, real, p: (ge + 1) / (nperm + 1) });
  }
  return res;
}
P();
P("## 2. Is the drawn Cell independent of the derived inputs?");
P();
P(`The draw hashes the session and the ticket (\`drawCell\`, ledger-grammar.mjs) and reads no feature, and an area history reads only earlier Pulls, so none of these inputs should depend on the Cell drawn. Check as router-inputs § 1, with the Cell label shuffled inside each stratum (stretch x draw set K, the strata every comparison below is made in) instead of each draw-set period: Kruskal-Wallis H (numeric) or chi-square (\`area\`) of the drawn Cell against the input inside each stratum, on the Pulls that have a value, summed over the strata; p = share of 2000 within-stratum shuffles of the Cell labels with a statistic at least as large (add-one). Two pools: the ${pairRows.length} slow-high / task-high Pulls, and all ${allRows.length} Pulls of the three Cells.`);
P();
{
  const a = independence(pairRows, [...INPUTS, ...REFERENCE], 2000), b = independence(allRows, [...INPUTS, ...REFERENCE], 2000);
  P("| input | slow/task: stat | p | three Cells: stat | p |");
  P("|---|---|---|---|---|");
  a.forEach((x, i) => P(`| ${x.name}${REFERENCE.some((r) => r.name === x.name) ? " (recorded, for scale)" : ""} | ${f2(x.real)} | ${f2(x.p)} | ${f2(b[i].real)} | ${f2(b[i].p)} |`));
  const pa = a.slice(0, INPUTS.length).map((x) => x.p), pb = b.slice(0, INPUTS.length).map((x) => x.p);
  P();
  P(`${INPUTS.length} derived inputs tested; with p < 0.05: slow/task ${pa.filter((p) => p < 0.05).length}, three Cells ${pb.filter((p) => p < 0.05).length} (about ${(INPUTS.length * 0.05).toFixed(1)} expected by chance in each). Smallest p: ${f2(Math.min(...pa))} and ${f2(Math.min(...pb))}; Bonferroni threshold ${(0.05 / INPUTS.length).toFixed(4)}.`);
}

// ------------------------------------------------------------------ 3. sorting
const TALLY = { rank: { n: 0, sig: 0 }, gap: { n: 0, sig: 0 }, inter: { n: 0, sig: 0 }, sides: 0 };
function sortStats(rows, inp, seedOff) {
  const rs = rows.filter((r) => inp.get(r) !== null);
  const x = rs.map((r) => inp.get(r)), y = rs.map((r) => r.usd), z = rs.map((r) => r.failed > 0);
  const out = { n: rs.length, rho: rs.length > 2 ? spearman(x, y) : NaN, auc: auc(x, z), rhoR: null, aucR: null };
  const rand = mulberry32(flags.seed + seedOff), br = [], ba = [];
  for (let b = 0; b < flags.boot && rs.length > 2; b++) {
    const idx = Array.from({ length: rs.length }, () => Math.floor(rand() * rs.length));
    const xs = idx.map((i) => x[i]);
    const r1 = spearman(xs, idx.map((i) => y[i])), a1 = auc(xs, idx.map((i) => z[i]));
    if (!Number.isNaN(r1)) br.push(r1);
    if (!Number.isNaN(a1)) ba.push(a1);
  }
  const ci = (v) => (v.length < flags.boot / 2 ? null : [pctl(v, 0.025), pctl(v, 0.975)]);
  out.rhoR = ci(br); out.aucR = ci(ba);
  return out;
}
P();
P("## 3. How well each input sorts tickets");
P();
P(`Over the ${pairRows.length} slow-high / task-high Pulls that have a value for the input (n), both Cells pooled: Spearman rho of the input with the Pull's Spend per merged PR (= its Spend), and AUC of the input for a failed first review (\`falseClaims > 0\`: the probability that a failed Pull has a larger input than a passed one, ties half). Ranges: ${flags.boot} bootstrap resamples of the Pulls, 2.5th to 97.5th percentile; \`*\` = range excludes 0 (rho) or 0.5 (AUC). The last six columns are the same statistics within one Cell (point values; smol-high has ${byCell(allRows, "smol-high").length} Pulls). The recorded inputs tried earlier are printed last, for scale (not counted below).`);
P();
P("| input | n | rho with Spend [range] | AUC for failed first review [range] | rho slow / task / smol | AUC slow / task / smol | rho with recorded `paths` / `brief_chars` |");
P("|---|---|---|---|---|---|---|");
{
  const rowsFor = (inp, i, ref) => {
    const s = sortStats(pairRows, inp, 100 + i);
    // per-Cell figures are point values
    const pt = CELLS.map((c) => { const rs = byCell(allRows, c).filter((r) => inp.get(r) !== null); return { rho: rs.length > 2 ? spearman(rs.map((r) => inp.get(r)), rs.map((r) => r.usd)) : NaN, auc: auc(rs.map((r) => inp.get(r)), rs.map((r) => r.failed > 0)) }; });
    const rs2 = pairRows.filter((r) => inp.get(r) !== null), rp = spearman(rs2.map((r) => inp.get(r)), rs2.map((r) => Number(r.f.paths))), rb = spearman(rs2.map((r) => inp.get(r)), rs2.map((r) => Number(r.f.brief_chars)));
    if (!ref) { TALLY.rank.n += 2; if (excl0(s.rhoR)) TALLY.rank.sig++; if (s.aucR && (s.aucR[0] > 0.5 || s.aucR[1] < 0.5)) TALLY.rank.sig++; }
    const aSig = s.aucR && (s.aucR[0] > 0.5 || s.aucR[1] < 0.5) ? " *" : "";
    P(`| ${inp.name}${ref ? " (recorded)" : ""} | ${s.n} | ${sgn2(s.rho)} ${rng(s.rhoR)}${star(s.rhoR)} | ${f2(s.auc)} ${rng(s.aucR)}${aSig} | ${pt.map((x) => sgn2(x.rho)).join(" / ")} | ${pt.map((x) => f2(x.auc)).join(" / ")} | ${sgn2(rp)} / ${sgn2(rb)} |`);
  };
  INPUTS.filter((i) => i.kind === "num").forEach((inp, i) => rowsFor(inp, i, false));
  REFERENCE.forEach((inp, i) => rowsFor(inp, 50 + i, true));
}
P();
P("The categorical input `area` (primary area of the named paths), by category over the same Pulls: Pulls, mean Spend per Pull, Pulls with a failed first review:");
P();
P("| area | n slow / task | $ slow | $ task | failed slow | failed task |");
P("|---|---|---|---|---|---|");
for (const a of AREA_CATS) {
  const s = byCell(pairRows, "slow-high").filter((r) => r.inp.area === a), t = byCell(pairRows, "task-high").filter((r) => r.inp.area === a);
  P(`| ${a} | ${s.length} / ${t.length} | ${s.length ? f2(mean(s.map((r) => r.usd))) : "-"} | ${t.length ? f2(mean(t.map((r) => r.usd))) : "-"} | ${s.filter((r) => r.failed > 0).length}/${s.length} | ${t.filter((r) => r.failed > 0).length}/${t.length} |`);
}
{
  const ex = INPUTS.filter((i) => i.kind === "num").length;
  P();
  P(`${ex} numeric derived inputs x 2 statistics = ${TALLY.rank.n} ranges: ${TALLY.rank.sig} exclude the no-effect value (about ${(TALLY.rank.n * 0.05).toFixed(1)} expected by chance alone; the inputs are not independent).`);
}

// ------------------------------------------------------------------ 4. gaps on each side of each cut
P();
P("## 4. task-high - slow-high on each side of each cut");
P();
P(`Pool: the ${pairRows.length} counted, merged, newest-generation slow-high / task-high Pulls with run_date <= ${LAST_UNIFORM}. Gap = task-high - slow-high, so negative favours task-high. Every figure is the Router's \`compareCells\` over the strata (stretch x draw set K) in which both Cells have a Pull on that side, $ and minutes per merged PR, fail = false claims per claim in %, its gap in points; range = \`bootstrapDiffCI\` (${flags.boot} resamples); \`*\` = range excludes 0. n = Pulls in those strata. \`MDE $\` = smallest $ gap 80%-powered at 5% two-sided from the side's per-Pull sd and n. \`none\` is the side whose input is missing.`);
P();
const COMP = new Map(); // `${spec index}|${side}` -> compare()
P("| input | cut | side | n task / slow | $ task | $ slow | $ gap [range] | MDE $ | min gap [range] | fail task | fail slow | fail gap pts [range] | task-high under the floor |");
P("|---|---|---|---|---|---|---|---|---|---|---|---|---|");
CUTS.forEach((sp, k) => {
  for (const side of ["lo", "hi", "none"]) {
    const rs = pairRows.filter((r) => sp.side(r) === side);
    if (!rs.length) continue;
    const c = compare(rs, "task-high", "slow-high");
    COMP.set(`${k}|${side}`, c);
    TALLY.sides++;
    const lab = side === "lo" ? sp.loLabel : side === "hi" ? sp.hiLabel : "none";
    if (!c.usd) { P(`| ${sp.input} | ${sp.cut} | ${lab} | ${c.a.length} / ${c.b.length} | - | - | no shared stratum | | | | | | |`); continue; }
    for (const m of ["usd", "minutes", "fail"]) if (c[`${m}R`]) { TALLY.gap.n++; if (excl0(c[`${m}R`])) TALLY.gap.sig++; }
    P(`| ${sp.input} | ${sp.cut} | ${lab} | ${c.n[0]} / ${c.n[1]} | ${f2(c.usd.cell)} | ${f2(c.usd.base)} | ${sgn2(c.usd.gap)} ${rng(c.usdR)}${star(c.usdR)} | ${c.a.length > 1 && c.b.length > 1 ? f2(mdeOf([c.a, c.b], "usd")) : "-"} | ${sgn1(c.minutes.gap)} ${rng(c.minutesR, 1)}${star(c.minutesR)} | ${f1(c.fail.cell)}% | ${f1(c.fail.base)}% | ${sgn1(c.fail.gap)} ${rng(c.failR, 1)}${star(c.failR)} | ${c.c.underFloor ? "yes" : "no"} |`);
  }
});
{
  const pooled = compare(pairRows, "task-high", "slow-high");
  const sides = [...COMP.values()].filter((c) => c.usd && c.a.length >= 10 && c.b.length >= 10);
  P();
  P(`Pooled: $ gap ${sgn2(pooled.usd.gap)} ${rng(pooled.usdR)}. Of the ${sides.length} sides with at least 10 Pulls of each Cell, task-high is cheaper per merged PR than slow-high on ${sides.filter((c) => c.usd.gap < 0).length}, with a range wholly below 0 on ${sides.filter((c) => c.usdR && c.usdR[1] < 0).length}; slow-high is cheaper on ${sides.filter((c) => c.usd.gap > 0).length}, with a range wholly above 0 on ${sides.filter((c) => c.usdR && c.usdR[0] > 0).length}.`);
  const must = [...COMP.entries()].filter(([, c]) => c.usd && c.n[0] >= MIN_N && c.n[1] >= MIN_N);
  const under = must.filter(([, c]) => c.c.underFloor);
  P();
  P(`Sides with at least the Router's MIN_N (${MIN_N}) Pulls of each Cell: ${must.length}. On ${under.length} of them task-high is under the ${TRIP_POINTS}-point floor against slow-high (pooled over the side's strata, \`compareCells(...).underFloor\`), the sides where the rule of § 7 cannot pick task-high: ${under.map(([key, c]) => { const [k, side] = key.split("|"); const sp = CUTS[Number(k)]; return `${sp.input} ${side === "lo" ? sp.loLabel : side === "hi" ? sp.hiLabel : "none"} ($ gap ${sgn2(c.usd.gap)} ${rng(c.usdR)}, fail gap ${sgn1(c.fail.gap)} pts, n ${c.n[0]}/${c.n[1]})`; }).join("; ") || "none"}.`);
}

// ------------------------------------------------------------------ 5. interactions
P();
P("## 5. Interactions: does the gap differ between the two sides of a cut?");
P();
P(`Interaction = (gap on the \`>\`/category side) - (gap on the other side), task-high - slow-high, from the Router's gaps on each side; range = the difference of two independent bootstrap draws of the Router's gap, ${flags.boot} draws (each one \`bootstrapDiffCI\` call with \`iterations: 1\`; ends rounded to 0.01 as the Router rounds them); \`*\` = range excludes 0. n = [> task, > slow, other task, other slow]. Pulls with a missing input (\`none\`) are on neither side. \`MDE\` = smallest interaction 80%-powered at 5% two-sided (2.8016 * sqrt of the four groups' variances / n).`);
P();
const INTER = []; // for § 6
CUTS.forEach((sp, k) => {
  const hi = COMP.get(`${k}|hi`), lo = COMP.get(`${k}|lo`);
  if (!hi || !lo || !hi.a.length || !hi.b.length || !lo.a.length || !lo.b.length) { INTER.push({ sp, k, none: [hi?.a.length ?? 0, hi?.b.length ?? 0, lo?.a.length ?? 0, lo?.b.length ?? 0] }); return; }
  const groups = [hi.a, hi.b, lo.a, lo.b];
  const ic = Object.fromEntries(["usd", "minutes", "fail"].map((m, j) => [m, interaction(hi, lo, m, 1000 + 1000003 * (k * 3 + j))]));
  const mdes = { usd: mdeOf(groups, "usd"), min: mdeOf(groups, "min"), fail: mdeOf(groups, "fail") };
  for (const m of ["usd", "minutes", "fail"]) if (ic[m]) { TALLY.inter.n++; if (excl0(ic[m].range)) TALLY.inter.sig++; }
  INTER.push({ sp, k, hi, lo, ic, groups, mdes });
});
const INTER_OK = INTER.filter((x) => !x.none);
/** the $ interaction of a cut over `rows`, and its z (interaction / standard error from the four groups' variances); null when a group is too small to have one */
function interZ(rows, sp) {
  const side = (s) => rows.filter((r) => sp.side(r) === s);
  const hi = side("hi"), lo = side("lo");
  const g = [hi.filter((r) => r.cell === "task-high"), hi.filter((r) => r.cell === "slow-high"), lo.filter((r) => r.cell === "task-high"), lo.filter((r) => r.cell === "slow-high")];
  if (g.some((x) => x.length < 2)) return null;
  const gap = (t, s) => { const c = compareCells(t.map((r) => r.au), s.map((r) => r.au)); const x = c.cell.usd_per_merged, y = c.base.usd_per_merged; return x === null || y === null ? null : x - y; };
  const g1 = gap(g[0], g[1]), g2 = gap(g[2], g[3]);
  if (g1 === null || g2 === null) return null;
  const se = Math.sqrt(sum(g.map((x) => varOf(x, "usd") / x.length)));
  return { I: g1 - g2, z: (g1 - g2) / se };
}
/** pooled null for the largest |z| over the cuts: `col` shuffles each input's column across the Pulls on its own, `row` shuffles the whole feature rows against the outcomes */
const INTER_NULL = { col: [], row: [], perCut: INTER_OK.map(() => []) };
for (const x of INTER_OK) { x.real = interZ(pairRows, x.sp); }
for (const mode of ["col", "row"]) {
  const rand = mulberry32(flags.seed + (mode === "col" ? 31 : 32));
  for (let it = 0; it < flags.perms; it++) {
    const shared = shuffled(pairRows.length, rand);
    const perms = new Map();
    for (const inp of INPUTS) perms.set(inp.name, mode === "row" ? shared : shuffled(pairRows.length, rand));
    const prox = pairRows.map((r, i) => ({ ...r, inp: Object.fromEntries(INPUTS.map((inp) => [inp.name, pairRows[perms.get(inp.name)[i]].inp[inp.name]])) }));
    let mx = 0;
    INTER_OK.forEach((x, j) => { const z = interZ(prox, x.sp); const a = z === null ? 0 : Math.abs(z.z); if (a > mx) mx = a; if (mode === "col") INTER_NULL.perCut[j].push(a); });
    INTER_NULL[mode].push(mx);
  }
}
P("| input | cut | n | $ interaction [range] | perm p | MDE $ | min interaction [range] | MDE min | fail interaction pts [range] | MDE fail pts |");
P("|---|---|---|---|---|---|---|---|---|---|");
INTER.forEach((x) => {
  if (x.none) { P(`| ${x.sp.input} | ${x.sp.cut} | ${x.none.join("/")} | not estimable: a Cell is absent on a side | | | | | | |`); return; }
  const { sp, ic, groups, mdes } = x;
  const j = INTER_OK.indexOf(x);
  x.p = x.real ? (1 + INTER_NULL.perCut[j].filter((a) => a >= Math.abs(x.real.z) - 1e-12).length) / (1 + INTER_NULL.perCut[j].length) : null;
  P(`| ${sp.input} | ${sp.cut} | ${groups.map((g) => g.length).join("/")} | ${ic.usd ? `${sgn2(ic.usd.point)} ${rng(ic.usd.range, 2)}${star(ic.usd.range)}` : "-"} | ${f3(x.p)} | ${f2(mdes.usd)} | ${ic.minutes ? `${sgn1(ic.minutes.point)} ${rng(ic.minutes.range, 1)}${star(ic.minutes.range)}` : "-"} | ${f1(mdes.min)} | ${ic.fail ? `${sgn1(ic.fail.point)} ${rng(ic.fail.range, 1)}${star(ic.fail.range)}` : "-"} | ${f1(mdes.fail)} |`);
});
{
  const best = INTER_OK.filter((x) => x.real).sort((a, b) => Math.abs(b.real.z) - Math.abs(a.real.z))[0];
  const rb = Math.abs(best.real.z);
  const pv = (mode) => (1 + INTER_NULL[mode].filter((a) => a >= rb - 1e-12).length) / (1 + INTER_NULL[mode].length);
  P();
  P(`\`perm p\`: share of ${flags.perms} shuffles of that input's column across the Pulls (the Cells and outcomes kept together) whose |z| of the $ interaction (interaction / its standard error from the four groups' per-Pull variances) is at least the observed one (add-one). Largest observed |z| over the ${INTER_OK.length} cuts: ${f2(rb)} (${best.sp.input} ${best.sp.cut}, interaction ${sgn2(best.real.I)}). The same maximum over the cuts in each shuffle: column shuffles (each input on its own) median ${f2(pctl(INTER_NULL.col, 0.5))}, 95th percentile ${f2(pctl(INTER_NULL.col, 0.95))}, max ${f2(Math.max(...INTER_NULL.col))}, p = ${f3(pv("col"))}; row shuffles (whole feature rows) median ${f2(pctl(INTER_NULL.row, 0.5))}, 95th percentile ${f2(pctl(INTER_NULL.row, 0.95))}, max ${f2(Math.max(...INTER_NULL.row))}, p = ${f3(pv("row"))}.`);
}
{
  const rg = (k, d) => `${Math.min(...INTER_OK.map((x) => x.mdes[k])).toFixed(d)} to ${Math.max(...INTER_OK.map((x) => x.mdes[k])).toFixed(d)}`;
  P();
  P(`Smallest interaction detectable (80% power, 5% two-sided) across the ${INTER_OK.length} estimable cuts: $ ${rg("usd", 2)}, minutes ${rg("min", 1)}, fail ${rg("fail", 1)} pts. The pooled $ gap is ${sgn2(compare(pairRows, "task-high", "slow-high").usd.gap)}.`);
  P();
  P(`${INTER_OK.length} interactions x 3 measures: ${TALLY.inter.n} ranges; ${TALLY.inter.sig} exclude 0 (about ${(TALLY.inter.n * 0.05).toFixed(1)} expected by chance alone; the cuts are not independent). By measure: ${["usd", "minutes", "fail"].map((m) => `${m} ${INTER_OK.filter((x) => x.ic[m] && excl0(x.ic[m].range)).length}`).join(", ")}. Families: ${["area history", "file facts", "spread"].map((fam) => `${fam} ${INTER_OK.filter((x) => x.sp.family === fam && ["usd", "minutes", "fail"].some((m) => x.ic[m] && excl0(x.ic[m].range))).length} of ${INTER_OK.filter((x) => x.sp.family === fam).length} cuts`).join(", ")}.`);
  const sig = INTER_OK.filter((x) => ["usd", "minutes", "fail"].some((m) => x.ic[m] && excl0(x.ic[m].range)));
  if (sig.length) { P(); P(`Cuts with a range excluding 0: ${sig.map((x) => `${x.sp.input} ${x.sp.cut} (${["usd", "minutes", "fail"].filter((m) => x.ic[m] && excl0(x.ic[m].range)).join(", ")}; n ${x.groups.map((g) => g.length).join("/")})`).join("; ")}.`); }
}

// ------------------------------------------------------------------ 6. Pulls per Cell
P();
P("## 6. Pulls per Cell a difference of the observed size would need");
P();
P(`For each cut, the interaction observed in § 5 treated as the true size: Pulls per Cell (task-high and slow-high each, the two sides together, equal sides assumed) so that an interaction that size is 80%-detectable at 5% two-sided: 2 x 2.8016² x Σ per-Pull variances of the four groups / interaction². Held: ${byCell(pairRows, "task-high").length} task-high, ${byCell(pairRows, "slow-high").length} slow-high.`);
P();
P("| input | cut | $ interaction | Pulls per Cell | fail interaction pts | Pulls per Cell | pooled $ gap itself: Pulls per Cell |");
P("|---|---|---|---|---|---|---|");
{
  const pool = compare(pairRows, "task-high", "slow-high");
  const gapNeed = 1 * needOf([pool.a, pool.b], "usd", Math.abs(pool.usd.gap)); // per Cell
  for (const x of INTER_OK) {
    const du = x.ic.usd?.point, df = x.ic.fail?.point;
    P(`| ${x.sp.input} | ${x.sp.cut} | ${sgn2(du)} | ${du === undefined ? "-" : fmtN(2 * needOf(x.groups, "usd", Math.abs(du)))} | ${sgn1(df)} | ${df === undefined ? "-" : fmtN(2 * needOf(x.groups, "fail", Math.abs(df)))} | ${fmtN(gapNeed)} |`);
  }
  P();
  const needs = INTER_OK.map((x) => 2 * needOf(x.groups, "usd", Math.abs(x.ic.usd?.point ?? NaN))).filter(Number.isFinite).sort((a, b) => a - b);
  P(`Pulls per Cell for the observed $ interaction over the ${needs.length} cuts: smallest ${fmtN(needs[0])}, median ${fmtN(median(needs))}, largest ${fmtN(needs.at(-1))}; ${needs.filter((n) => n <= byCell(pairRows, "slow-high").length).length} of them need no more than the ${byCell(pairRows, "slow-high").length} held. For the pooled $ gap of ${sgn2(pool.usd.gap)} itself: ${fmtN(gapNeed)} per Cell.`);
}

// ------------------------------------------------------------------ 7. grouping gain over one Cell, against a permutation null (router-inputs § 6)
/** the Fit's quality floor on one stratum: the non-default Cell's fail rate is TRIP_POINTS or more above the base's (compareCells' `underFloor` with one stratum is this integer cross-product) */
const floorHit = (c, b) => c.claims > 0 && b.claims > 0 && 100 * (c.failed * b.claims - b.failed * c.claims) >= TRIP_POINTS * c.claims * b.claims;

/** one-input partitions over `rows`: a numeric input cut at its 25th/50th/75th percentile (missing values their own group when any are missing), `area` as one multi-group partition. A two-sided cut whose smaller side holds fewer than 2*minN Pulls is dropped (no group could hold minN of each Cell); the same rule runs on every permutation because a shuffled column keeps its distribution. */
function candidatesOf(rows, minN, inputs) {
  const byInput = new Map();
  const add = (input, label, gid, G, sides) => {
    const counts = new Array(G).fill(0);
    gid.forEach((g) => counts[g]++);
    if (sides && sides.some((g) => counts[g] < 2 * minN)) return;
    const arr = byInput.get(input) ?? byInput.set(input, []).get(input);
    const key = Array.from(gid).join("");
    if (arr.some((s) => s.key === key)) return;
    arr.push({ input, label, G, gid, key });
  };
  for (const inp of inputs) {
    if (inp.kind === "cat") { add(inp.name, `${inp.name} (${AREA_CATS.length} groups)`, Int8Array.from(rows, (r) => AREA_CATS.indexOf(inp.get(r))), AREA_CATS.length, null); continue; }
    const vals = rows.map((r) => inp.get(r));
    const nn = vals.filter((v) => v !== null);
    const miss = nn.length < vals.length;
    const s = sortedNum(nn);
    for (const q of [0.25, 0.5, 0.75]) {
      const t = quantile(s, q);
      add(inp.name, `${inp.name} > ${fmtNum(t)}`, Int8Array.from(vals, (v) => (v === null ? 0 : v > t ? (miss ? 2 : 1) : miss ? 1 : 0)), miss ? 3 : 2, miss ? [1, 2] : [0, 1]);
    }
  }
  return [...byInput.values()].flat();
}

class Engine {
  constructor(rows, cells, minN) {
    this.N = rows.length; this.C = cells.length; this.cells = cells; this.minN = minN;
    this.cell = Int8Array.from(rows, (r) => cells.indexOf(r.cell));
    this.usd = Float64Array.from(rows, (r) => r.usd); this.min = Float64Array.from(rows, (r) => r.min);
    this.merged = Float64Array.from(rows, (r) => r.merged); this.claims = Float64Array.from(rows, (r) => r.claims); this.failed = Float64Array.from(rows, (r) => r.failed);
  }
  /** group x cell sums: [n, usd, min, merged, claims, failed] */
  stats(gid, G, idx = null) {
    const s = new Float64Array(G * this.C * 6);
    const add = (i) => { const o = (gid[i] * this.C + this.cell[i]) * 6; s[o]++; s[o + 1] += this.usd[i]; s[o + 2] += this.min[i]; s[o + 3] += this.merged[i]; s[o + 4] += this.claims[i]; s[o + 5] += this.failed[i]; };
    if (idx === null) for (let i = 0; i < this.N; i++) add(i); else for (let k = 0; k < idx.length; k++) add(idx[k]);
    return s;
  }
  /** the Cell a group takes under `metric` (1 $, 2 minutes): lowest per merged PR among the Cells with >= minN Pulls that clear the floor against Cell 0 (the base, slow-high); `fallback` when none qualifies */
  pick(s, g, metric, fallback) {
    const C = this.C, o0 = g * C * 6;
    let best = -1, bestV = Infinity;
    for (let c = 0; c < C; c++) {
      const o = o0 + c * 6;
      if (s[o] < this.minN || s[o + 3] === 0) continue;
      if (c !== 0) {
        if (s[o0] < this.minN) continue;
        if (floorHit({ failed: s[o + 5], claims: s[o + 4] }, { failed: s[o0 + 5], claims: s[o0 + 4] })) continue;
      }
      const v = s[o + metric] / s[o + 3];
      if (v < bestV) { bestV = v; best = c; }
    }
    return best === -1 ? fallback : best;
  }
  /** routed per-merged-PR figure with groups weighted by their share of the Pulls, each at its picked Cell */
  value(s, G, metric, choice) {
    let num = 0, den = 0, total = 0;
    for (let g = 0; g < G; g++) for (let c = 0; c < this.C; c++) total += s[(g * this.C + c) * 6];
    for (let g = 0; g < G; g++) {
      const o = (g * this.C + choice[g]) * 6;
      let n = s[o], u = s[o + metric], m = s[o + 3];
      if (n === 0) { n = 0; u = 0; m = 0; for (let c = 0; c < this.C; c++) { const q = (g * this.C + c) * 6; n += s[q]; u += s[q + metric]; m += s[q + 3]; } }
      if (n === 0) continue;
      let gn = 0;
      for (let c = 0; c < this.C; c++) gn += s[(g * this.C + c) * 6];
      const w = gn / total;
      num += w * (u / n); den += w * (m / n);
    }
    return den ? num / den : NaN;
  }
  baseline(metric, idx = null) {
    const s = this.stats(new Int8Array(this.N), 1, idx);
    const c0 = this.pick(s, 0, metric, 0);
    return { cell: c0, value: this.value(s, 1, metric, [c0]) };
  }
  /** gain of a partition over the one-Cell baseline (both over the partition's own group shares, so a partition that moves no group off the one-Cell choice gains exactly 0), and the per-group choices */
  gain(gid, G, metric, base, s = this.stats(gid, G)) {
    const choice = new Int8Array(G);
    for (let g = 0; g < G; g++) choice[g] = this.pick(s, g, metric, base.cell);
    return { gain: this.value(s, G, metric, new Int8Array(G).fill(base.cell)) - this.value(s, G, metric, choice), choice, s };
  }
}
const product = (a, b) => { const g = new Int8Array(a.gid.length); for (let i = 0; i < g.length; i++) g[i] = a.gid[i] * b.G + b.gid[i]; return { gid: g, G: a.G * b.G }; };

/** every depth-1 and depth-2 (two different inputs) partition's gains for both metrics; `perms` (input -> permutation of the rows) shuffles each input's column */
function scan(eng, cands, bases, perms) {
  const sc = cands.map((c) => { if (!perms) return c; const p = perms.get(c.input), g = new Int8Array(c.gid.length); for (let i = 0; i < g.length; i++) g[i] = c.gid[p[i]]; return { ...c, gid: g }; });
  const res = [];
  for (const c of sc) {
    const s = eng.stats(c.gid, c.G);
    res.push({ d: 1, a: c, b: null, gain: [null, eng.gain(c.gid, c.G, 1, bases[1], s).gain, eng.gain(c.gid, c.G, 2, bases[2], s).gain] });
  }
  for (let i = 0; i < sc.length; i++) for (let j = i + 1; j < sc.length; j++) {
    if (sc[i].input === sc[j].input) continue;
    const { gid, G } = product(sc[i], sc[j]);
    const s = eng.stats(gid, G);
    res.push({ d: 2, a: sc[i], b: sc[j], gain: [null, eng.gain(gid, G, 1, bases[1], s).gain, eng.gain(gid, G, 2, bases[2], s).gain] });
  }
  return res;
}
const maxGain = (res, depth, m) => { let b = -Infinity; for (const r of res) if (r.d <= depth && r.gain[m] > b) b = r.gain[m]; return b; };

function gainSection(rows, cells, title, minN, { verbose = true, inputs = INPUTS } = {}) {
  const eng = new Engine(rows, cells, minN);
  const cands = candidatesOf(rows, minN, inputs);
  const bases = [null, eng.baseline(1), eng.baseline(2)];
  P();
  P(`### ${title}`);
  P();
  P(`Pool ${rows.length} Pulls (${cells.map((c) => `${c} ${rows.filter((r) => r.cell === c).length}`).join(", ")}); ${cands.length} candidate cuts over ${new Set(cands.map((c) => c.input)).size} inputs; depth 2 = every pair of cuts of two different inputs; a group needs >= ${minN} Pulls of a Cell for that Cell to be picked there, and a non-default Cell must clear the floor (${TRIP_POINTS} points) against ${cells[0]} in that group. One-Cell baseline: $ ${bases[1].value.toFixed(2)}/merged at ${cells[bases[1].cell]}; minutes ${bases[2].value.toFixed(1)}/merged at ${cells[bases[2].cell]}.`);
  const real = scan(eng, cands, bases, null);
  P();
  P(`Partitions scored: ${real.filter((r) => r.d === 1).length} one-input, ${real.filter((r) => r.d === 2).length} two-input.`);
  if (verbose) {
    for (const [m, name, unit, d] of [[1, "$ per merged PR", "$", 2], [2, "minutes per merged PR", "min", 1]]) {
      for (const depth of [1, 2]) {
        const top = real.filter((r) => r.d === depth).sort((a, b) => b.gain[m] - a.gain[m]).slice(0, 5);
        P();
        P(`Top ${depth === 1 ? "one-input" : "two-input"} groupings by ${name} (gain = one-Cell value - routed value; positive is better):`);
        P();
        P("| grouping | gain | % of baseline | per-group pick (Cells in order slow/task) |");
        P("|---|---|---|---|");
        for (const r of top) {
          const { gid, G } = r.d === 1 ? { gid: r.a.gid, G: r.a.G } : product(r.a, r.b);
          const g = eng.gain(gid, G, m, bases[m]);
          const desc = [];
          for (let k = 0; k < G; k++) { const ns = cells.map((_, c) => g.s[(k * cells.length + c) * 6]), fl = cells.map((_, c) => g.s[(k * cells.length + c) * 6 + 5]); if (ns.some((x) => x > 0)) desc.push(`g${k}: ${cells[g.choice[k]]} (n ${ns.join("/")}; failed ${fl.join("/")})`); }
          P(`| ${r.a.label}${r.b ? ` & ${r.b.label}` : ""} | ${r.gain[m].toFixed(d)} ${unit} | ${(100 * r.gain[m] / bases[m].value).toFixed(1)}% | ${desc.join("; ")} |`);
        }
      }
    }
  }
  const nulls = {}, perInput = { 1: new Map(), 2: new Map() };
  for (const mode of ["column", "row"]) {
    const rand = mulberry32(flags.seed + (mode === "column" ? 1 : 2));
    const mx = { 1: { 1: [], 2: [] }, 2: { 1: [], 2: [] } };
    for (let it = 0; it < flags.perms; it++) {
      const perms = new Map();
      if (mode === "row") { const p = shuffled(rows.length, rand); for (const c of cands) perms.set(c.input, p); } else for (const c of cands) if (!perms.has(c.input)) perms.set(c.input, shuffled(rows.length, rand));
      const res = scan(eng, cands, bases, perms);
      for (const m of [1, 2]) for (const depth of [1, 2]) mx[m][depth].push(maxGain(res, depth, m));
      if (mode === "column") for (const m of [1, 2]) {
        const best = new Map();
        for (const r of res) if (r.d === 1) best.set(r.a.input, Math.max(best.get(r.a.input) ?? -Infinity, r.gain[m]));
        for (const [k, v] of best) (perInput[m].get(k) ?? perInput[m].set(k, []).get(k)).push(v);
      }
    }
    nulls[mode] = mx;
  }
  P();
  P(`Permutation null over ${flags.perms} shuffles: for each shuffle the largest gain over every candidate partition of that depth is kept. "column" shuffles each input's column across the Pulls on its own; "row" shuffles whole feature rows against the outcomes (keeps the inputs' mutual correlation); with one input the two are the same null. Both leave each Pull's drawn Cell and outcome together. p = (1 + #null max >= real best)/(1 + shuffles).`);
  P();
  P("| metric | depth | real best gain | null median | null 95th pct | null max | p (column) | p (row) | 95th pct (row) |");
  P("|---|---|---|---|---|---|---|---|---|");
  const summary = {};
  for (const [m, name, d] of [[1, "$ per merged PR", 2], [2, "minutes per merged PR", 2]]) for (const depth of [1, 2]) {
    const rb = maxGain(real, depth, m);
    const pv = (mode) => (1 + nulls[mode][m][depth].filter((x) => x >= rb - 1e-12).length) / (1 + nulls[mode][m][depth].length);
    const col = nulls.column[m][depth];
    summary[`${m}${depth}`] = { rb, pc: pv("column"), pr: pv("row"), p95: pctl(col, 0.95), base: bases[m].value };
    P(`| ${name} | ${depth === 1 ? "<= 1 input" : "<= 2 inputs"} | ${rb.toFixed(d)} (${(100 * rb / bases[m].value).toFixed(1)}%) | ${pctl(col, 0.5).toFixed(d)} | ${pctl(col, 0.95).toFixed(d)} | ${Math.max(...col).toFixed(d)} | ${pv("column").toFixed(3)} | ${pv("row").toFixed(3)} | ${pctl(nulls.row[m][depth], 0.95).toFixed(d)} |`);
  }
  if (verbose) {
    P();
    P("Each input on its own: its best cut by gain over its own cuts (the shuffle is that input's column alone):");
    P();
    P("| input | cuts | best $ cut | $ gain | null 95th pct | p | best minutes cut | minutes gain | null 95th pct | p |");
    P("|---|---|---|---|---|---|---|---|---|---|");
    for (const inp of inputs) {
      const mine = real.filter((r) => r.d === 1 && r.a.input === inp.name);
      if (!mine.length) { P(`| ${inp.name} | 0 | (no cut keeps 2*${minN} Pulls on each side) | | | | | | | |`); continue; }
      const cell = (m) => { const b = mine.reduce((x, y) => (y.gain[m] > x.gain[m] ? y : x)); const nl = perInput[m].get(inp.name) ?? []; return [b.a.label, b.gain[m], pctl(nl, 0.95), (1 + nl.filter((x) => x >= b.gain[m] - 1e-12).length) / (1 + nl.length)]; };
      const u = cell(1), t = cell(2);
      P(`| ${inp.name} | ${mine.length} | ${u[0]} | ${u[1].toFixed(2)} | ${u[2].toFixed(2)} | ${u[3].toFixed(3)} | ${t[0]} | ${t[1].toFixed(1)} | ${t[2].toFixed(1)} | ${t[3].toFixed(3)} |`);
    }
  }
  return { real, cands, summary };
}
P();
P("## 7. Does the best grouping beat a permutation null?");
P();
P(`Routing value of a grouping, as router-inputs § 6: each group takes the Cell with the lowest figure per merged PR among the Cells with >= minN Pulls in that group that clear the quality floor against slow-high there; a group where no Cell qualifies takes the one-Cell choice. The value is the groups' Pull-share-weighted figure; a grouping's gain is the one-Cell choice's value minus the routed value, both over the grouping's own group shares, so a grouping that moves no group off the one-Cell choice gains exactly 0. Gains are in-sample. The pool is the ${pairRows.length} slow-high / task-high Pulls pooled over both periods (both Cells were drawn at equal odds in each); the figures here are the plain Σ/Σ merged per group and Cell, not the stratum-pooled \`compareCells\` figures of §§ 4-5. The floor test is the integer cross-product \`compareCells\` applies to one stratum (checked below).`);
{
  // the integer floor equals compareCells(...).underFloor on one stratum, on every group of every one-input cut
  let n = 0, bad = 0;
  for (const c of candidatesOf(pairRows, MIN_N, INPUTS)) for (let g = 0; g < c.G; g++) {
    const rs = pairRows.filter((_, i) => c.gid[i] === g);
    const t = rs.filter((r) => r.cell === "task-high"), s = rs.filter((r) => r.cell === "slow-high");
    const fromRouter = compareCells(t.map((r) => ({ ...r.au, stretch: "one" })), s.map((r) => ({ ...r.au, stretch: "one" }))).underFloor;
    const mine = floorHit({ failed: sum(t.map((r) => r.failed)), claims: sum(t.map((r) => r.claims)) }, { failed: sum(s.map((r) => r.failed)), claims: sum(s.map((r) => r.claims)) });
    n++; if (t.length && s.length && fromRouter !== mine) bad++;
  }
  P();
  P(`Floor check: the integer test and \`compareCells(...).underFloor\` (one stratum) agree on ${n - bad} of ${n} groups of the one-input cuts.`);
}
const G1 = gainSection(pairRows, ["slow-high", "task-high"], `7.1 slow-high vs task-high, minN = ${MIN_N} (the Router's MIN_N)`, MIN_N);
const G2 = gainSection(pairRows, ["slow-high", "task-high"], "7.2 slow-high vs task-high, minN = 10 (looser)", 10, { verbose: false });

/** k-fold cross-validation (router-inputs § 6.3): in each fold the best partition is chosen on the other folds and applied to the held-out one; a held-out Pull counts toward a policy's value only where its drawn Cell is the one the policy picks (the draw is even over the two Cells within a stratum, so those matched Pulls are an unbiased sample of that policy) */
function cvSection(rows, cells, minN, title, cvRepeats = 10, folds = 5, cvNull = 100) {
  const eng = new Engine(rows, cells, minN);
  const cands = candidatesOf(rows, minN, INPUTS);
  const N = rows.length;
  function oneCV(depth, m, rand, perm) {
    const order = shuffled(N, rand);
    const fold = new Int32Array(N);
    order.forEach((i, k) => { fold[i] = k % folds; });
    const sc = cands.map((c) => { if (!perm) return c; const g = new Int8Array(N); for (let i = 0; i < N; i++) g[i] = c.gid[perm[i]]; return { ...c, gid: g }; });
    const pm = [0, 0], bm = [0, 0]; // matched [value, merged] sums of the policy and of the one-Cell baseline
    const chosen = [];
    for (let f = 0; f < folds; f++) {
      const tr = [], te = [];
      for (let i = 0; i < N; i++) (fold[i] === f ? te : tr).push(i);
      const base = eng.baseline(m, tr);
      let best = { gain: 0, gid: null, choice: [base.cell], label: "(none: one Cell)" };
      const consider = (gid, G, label) => { const g = eng.gain(gid, G, m, base, eng.stats(gid, G, tr)); if (g.gain > best.gain + 1e-12) best = { gain: g.gain, gid, choice: g.choice, label }; };
      for (const c of sc) consider(c.gid, c.G, c.label);
      if (depth === 2) for (let i = 0; i < sc.length; i++) for (let j = i + 1; j < sc.length; j++) { if (sc[i].input === sc[j].input) continue; const p = product(sc[i], sc[j]); consider(p.gid, p.G, `${sc[i].label} & ${sc[j].label}`); }
      chosen.push(best.label);
      for (const i of te) {
        const pc = best.choice[best.gid ? best.gid[i] : 0];
        const v = m === 1 ? eng.usd[i] : eng.min[i];
        if (eng.cell[i] === pc) { pm[0] += v; pm[1] += eng.merged[i]; }
        if (eng.cell[i] === base.cell) { bm[0] += v; bm[1] += eng.merged[i]; }
      }
    }
    return { gain: bm[0] / bm[1] - pm[0] / pm[1], base: bm[0] / bm[1], chosen };
  }
  P();
  P(`### ${title}`);
  P();
  P(`${folds}-fold cross-validation, ${cvRepeats} repeats with different random folds. In each fold the best partition (highest in-sample gain; depth <= 1 or <= 2; the one-Cell rule if nothing gains) is chosen on the other folds' Pulls and applied to the held-out fold; a held-out Pull counts toward a policy's value only where its drawn Cell is the one the policy picks (the draw is even over the two Cells within a stratum, so the matched Pulls are an unbiased sample of that policy), and the one-Cell baseline (the Cell chosen on the training Pulls) is scored the same way. CV gain = baseline - policy over the matched Pulls, pooled over the folds; positive is better. Null: ${cvNull} whole-feature-row shuffles, one CV pass each.`);
  P();
  P("| metric | depth | CV gain mean over repeats [min, max] | % of baseline | null mean | null 95th pct | repeats with gain > null 95th pct | most-chosen split |");
  P("|---|---|---|---|---|---|---|---|");
  for (const [m, name, d] of [[1, "$ per merged PR", 2], [2, "minutes per merged PR", 2]]) for (const depth of [1, 2]) {
    const rand = mulberry32(flags.seed + 100 + m * 10 + depth);
    const reps = Array.from({ length: cvRepeats }, () => oneCV(depth, m, rand, null));
    const nrand = mulberry32(flags.seed + 200 + m * 10 + depth);
    const nul = Array.from({ length: cvNull }, () => oneCV(depth, m, nrand, shuffled(N, nrand)).gain);
    const g = reps.map((r) => r.gain), p95 = pctl(nul, 0.95);
    const tl = new Map();
    reps.forEach((r) => r.chosen.forEach((c) => tl.set(c, (tl.get(c) ?? 0) + 1)));
    const top = [...tl].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))[0];
    P(`| ${name} | <= ${depth} | ${mean(g).toFixed(d)} [${Math.min(...g).toFixed(d)}, ${Math.max(...g).toFixed(d)}] | ${(100 * mean(g) / mean(reps.map((r) => r.base))).toFixed(1)}% | ${mean(nul).toFixed(d)} | ${p95.toFixed(d)} | ${g.filter((x) => x > p95).length}/${g.length} | ${top[0]} (${top[1]}/${cvRepeats * folds} folds) |`);
  }
}
cvSection(pairRows, ["slow-high", "task-high"], MIN_N, `7.3 cross-validation, minN = ${MIN_N}`);

// ------------------------------------------------------------------ 8. smol-high
P();
P("## 8. smol-high - slow-high");
P();
{
  const rows = allRows.filter((r) => r.cell !== "task-high");
  const top = compare(rows, "smol-high", "slow-high");
  P(`${byCell(rows, "smol-high").length} smol-high Pulls (newest generation, claude-haiku-5-5), drawn only while K = 3; every figure is \`compareCells\` over the strata the two Cells share (§ 0: ${top.c.stretches}; n ${top.n[0]} / ${top.n[1]}), with the same cuts as § 4 (medians of the slow-high / task-high Pulls). A side is shown only when both Cells have at least the Router's MIN_N (${MIN_N}) Pulls in those strata; of the other sides the figures are not read.`);
  P();
  P("| input | cut | side | n smol / slow | $ smol | $ slow | $ gap [range] | min gap [range] | fail smol | fail slow | fail gap pts [range] | smol-high under the floor |");
  P("|---|---|---|---|---|---|---|---|---|---|---|---|");
  const SM = new Map();
  let sides = 0, shown = 0;
  CUTS.forEach((sp, k) => {
    for (const side of ["lo", "hi", "none"]) {
      const rs = rows.filter((r) => sp.side(r) === side);
      if (!rs.some((r) => r.cell === "smol-high") || !rs.some((r) => r.cell === "slow-high")) continue;
      const c = compare(rs, "smol-high", "slow-high");
      SM.set(`${k}|${side}`, c);
      sides++;
      if (!c.usd || c.n[0] < MIN_N || c.n[1] < MIN_N) continue;
      shown++;
      const lab = side === "lo" ? sp.loLabel : side === "hi" ? sp.hiLabel : "none";
      P(`| ${sp.input} | ${sp.cut} | ${lab} | ${c.n[0]} / ${c.n[1]} | ${f2(c.usd.cell)} | ${f2(c.usd.base)} | ${sgn2(c.usd.gap)} ${rng(c.usdR)}${star(c.usdR)} | ${sgn1(c.minutes.gap)} ${rng(c.minutesR, 1)}${star(c.minutesR)} | ${f1(c.fail.cell)}% | ${f1(c.fail.base)}% | ${sgn1(c.fail.gap)} ${rng(c.failR, 1)}${star(c.failR)} | ${c.c.underFloor ? "yes" : "no"} |`);
    }
  });
  const ok = [...SM.values()].filter((c) => c.usd && c.n[0] >= MIN_N && c.n[1] >= MIN_N);
  P();
  P(`Sides with both Cells present: ${sides}; with at least ${MIN_N} of each: ${shown}. On those ${ok.length}: smol-high cheaper per merged PR on ${ok.filter((c) => c.usd.gap < 0).length} (range wholly below 0 on ${ok.filter((c) => c.usdR && c.usdR[1] < 0).length}), dearer on ${ok.filter((c) => c.usd.gap > 0).length} (wholly above 0 on ${ok.filter((c) => c.usdR && c.usdR[0] > 0).length}); under the ${TRIP_POINTS}-point floor on ${ok.filter((c) => c.c.underFloor).length}; fail gap range wholly above 0 on ${ok.filter((c) => c.failR && c.failR[0] > 0).length}.`);
  // interactions where every one of the four groups has at least 10 Pulls
  P();
  P(`Interactions (gap on the \`>\`/category side minus the gap on the other side, smol-high - slow-high; ranges as § 5) for the cuts on which all four groups (two Cells x two sides) hold at least 10 Pulls in the shared strata:`);
  P();
  P("| input | cut | n | $ interaction [range] | MDE $ | fail interaction pts [range] | MDE fail pts |");
  P("|---|---|---|---|---|---|---|");
  let nint = 0, sigU = 0;
  CUTS.forEach((sp, k) => {
    const hi = SM.get(`${k}|hi`), lo = SM.get(`${k}|lo`);
    if (!hi || !lo || !hi.usd || !lo.usd || [hi.n[0], hi.n[1], lo.n[0], lo.n[1]].some((n) => n < 10)) return;
    const groups = [hi.a, hi.b, lo.a, lo.b];
    const iu = interaction(hi, lo, "usd", 5000 + 1000003 * (k * 2)), ifl = interaction(hi, lo, "fail", 5000 + 1000003 * (k * 2 + 1));
    nint++; if (iu && excl0(iu.range)) sigU++;
    P(`| ${sp.input} | ${sp.cut} | ${hi.n[0]}/${hi.n[1]}/${lo.n[0]}/${lo.n[1]} | ${iu ? `${sgn2(iu.point)} ${rng(iu.range)}${star(iu.range)}` : "-"} | ${f2(mdeOf(groups, "usd"))} | ${ifl ? `${sgn1(ifl.point)} ${rng(ifl.range, 1)}${star(ifl.range)}` : "-"} | ${f1(mdeOf(groups, "fail"))} |`);
  });
  P();
  P(`${nint} cuts estimable; $ interactions with a range excluding 0: ${sigU} (about ${(nint * 0.05).toFixed(1)} expected by chance).`);
}

// ------------------------------------------------------------------ 9. sensitivity: the stricter history
P();
P("## 9. Sensitivity: only merged earlier Pulls whose Ruling is dated before the Pull's run_date");
P();
{
  const rowsV = allRows.map((r) => ({ ...r, inp: { ...r.inp, ...STRICT_HIST.get(r) } }));
  const pairV = rowsV.filter((r) => r.cell !== "smol-high");
  const histInputs = INPUTS.filter((i) => i.family === "area history");
  P(`The twelve area-history inputs recomputed from the stricter history of § 1.1 (the outcome of an earlier Pull is on record at dispatch: it merged, and its Ruling is dated on an earlier day), the same ${pairV.length} Pulls, the same cuts rule. Sorting (as § 3):`);
  P();
  P("| input | n | rho with Spend [range] | AUC for failed first review [range] |");
  P("|---|---|---|---|");
  histInputs.forEach((inp, i) => {
    const s = sortStats(pairV, inp, 300 + i);
    P(`| ${inp.name} | ${s.n} | ${sgn2(s.rho)} ${rng(s.rhoR)}${star(s.rhoR)} | ${f2(s.auc)} ${rng(s.aucR)}${s.aucR && (s.aucR[0] > 0.5 || s.aucR[1] < 0.5) ? " *" : ""} |`);
  });
  P();
  P("Interactions on the median cut (as § 5, $ and fail; the cut is the median of the stricter input):");
  P();
  P("| input | cut | n | $ interaction [range] | MDE $ | fail interaction pts [range] | MDE fail pts |");
  P("|---|---|---|---|---|---|---|");
  const cutsV = specsOf(pairV, histInputs);
  cutsV.forEach((sp, k) => {
    const side = (s) => compare(pairV.filter((r) => sp.side(r) === s), "task-high", "slow-high");
    const hi = side("hi"), lo = side("lo");
    if (!hi.usd || !lo.usd) { P(`| ${sp.input} | ${sp.cut} | - | not estimable | | | |`); return; }
    const groups = [hi.a, hi.b, lo.a, lo.b];
    const iu = interaction(hi, lo, "usd", 9000 + 1000003 * (k * 2)), ifl = interaction(hi, lo, "fail", 9000 + 1000003 * (k * 2 + 1));
    P(`| ${sp.input} | ${sp.cut} | ${groups.map((g) => g.length).join("/")} | ${iu ? `${sgn2(iu.point)} ${rng(iu.range)}${star(iu.range)}` : "-"} | ${f2(mdeOf(groups, "usd"))} | ${ifl ? `${sgn1(ifl.point)} ${rng(ifl.range, 1)}${star(ifl.range)}` : "-"} | ${f1(mdeOf(groups, "fail"))} |`);
  });
  gainSection(pairV, ["slow-high", "task-high"], `9.1 grouping gain over the twelve stricter history inputs, minN = ${MIN_N}`, MIN_N, { verbose: false, inputs: histInputs });
}

// ------------------------------------------------------------------ 10. what was tried
P();
P("## 10. What was tried");
P();
{
  const numeric = INPUTS.filter((i) => i.kind === "num").length;
  P(`Derived inputs: ${INPUTS.length} (${["area history", "file facts", "spread"].map((f) => `${f} ${INPUTS.filter((i) => i.family === f).length}`).join(", ")}); \`new_any\` and \`new_share\` cut at 0 give the same partition. Cuts in the side tables: ${CUTS.length} (${numeric} numeric at the median, ${CUTS.length - numeric} area categories), ${TALLY.sides} sides, ${INTER_OK.length} estimable interactions. Ranges: sorting ${TALLY.rank.n} (${TALLY.rank.sig} exclude the no-effect value), side gaps ${TALLY.gap.n} (${TALLY.gap.sig}), interactions ${TALLY.inter.n} (${TALLY.inter.sig}); about 5% of each would exclude it by chance alone if nothing were there, and the inputs, cuts and sides overlap. Grouping search (§ 7): ${G1.real.filter((r) => r.d === 1).length} one-input and ${G1.real.filter((r) => r.d === 2).length} two-input partitions, each scored on two objectives, at minN ${MIN_N} and again at minN 10, each against ${flags.perms} column and ${flags.perms} row shuffles, and cross-validated at minN ${MIN_N}; § 9 repeats the twelve history inputs under the stricter history. § 8 adds the smol-high comparison over the same cuts.`);
}
process.stdout.write(out.join("\n") + "\n");
