// Derivation script for issue #4574 (map #4570): does the record hold a defect signal after a merge, and does it
// differ by Cell? Every figure of docs/research/post-merge-defects.md is printed by this script.
//
//   node docs/research/post-merge-defects-derive.mjs [--refresh | --refresh-ci] [--population] [--sample] [--census] [--sims N] [--seed S]
//   --population prints the population (PR, Cell, first-review outcome, merge commit and date); --sample and --census print the
//   evidence of the PRs § 8 hand-checks; --refresh rebuilds the GitHub snapshot (about 7 minutes), --refresh-ci only its CI runs.
//
// Run from the repository root of a checkout that holds the whole history (the line signal reads `git`). It reads
//   - docs/metrics/*.tsv through the Router's own modules (attribute, parseFeatures, parseTsv, parseTierOutcomes), the
//     Pulls the Fit counts, and tally / generations / compareCells / bootstrapDiffCI from pull-attribution.mjs for the Cell figures and comparisons;
//   - docs/research/post-merge-defects-github.json, a snapshot of GitHub (PRs, issues, ticket events, CI runs on main)
//     that `--refresh` rebuilds with `gh` (needs `gh auth`); every text it keeps is cut to the lines that name a #number;
//   - `git` history up to HEAD_SHA (b19469e8, the origin/main the note was measured at).
// The only thing not computed here is the hand check (§ 8): its verdicts are in post-merge-defects-handcheck.json, read by a person from `--sample`.
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { execFileSync, spawn } from "node:child_process";
import { join, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const S = (f) => join(ROOT, "plugin", "scripts", f);
const { parseFeatures, attribute, tally, generations, compareCells, bootstrapDiffCI, mulberry32 } = await import(S("pull-attribution.mjs"));
const { parseTsv } = await import(S("member-outcomes.mjs"));
const { parseTierOutcomes } = await import(S("tier-outcomes.mjs"));
const { MIN_N } = await import(S("ticket-router.mjs"));

const argv = process.argv.slice(2);
const flag = (n, d) => { const i = argv.indexOf(`--${n}`); return i === -1 ? d : argv[i + 1]; };
const REFRESH = argv.includes("--refresh");
const SIMS = Number(flag("sims", 4000));
const SEED = Number(flag("seed", 4574));

const REPO = "feigi/fleet-plugin";
const HEAD_SHA = "b19469e8805c5c012dd0eda184dff2bfd61f6cad";
const SNAPSHOT = join(ROOT, "docs/research/post-merge-defects-github.json");
const WINDOW_START = "2026-10-03";
const DAY = 86400;
const W_LONG = 30, W_SHORT = 14; // follow-up windows, days after the merge commit
// Paths left out of "lines the PR added": the ledger and the research notes are rewritten by every close-out.
const EXCLUDE = ["docs/metrics", "docs/research"];
const CELLS3 = ["slow-high", "task-high", "smol-high"];

const git = (...a) => execFileSync("git", ["-C", ROOT, "-c", "core.quotepath=false", ...a], { encoding: "utf8", maxBuffer: 1 << 30 });
const h = (t) => console.log(`\n## ${t}\n`);
const f1 = (x) => (x === null || !Number.isFinite(x) ? "n/a" : x.toFixed(1));
const f2 = (x) => (x === null || !Number.isFinite(x) ? "n/a" : x.toFixed(2));
const pc = (x) => (x === null || !Number.isFinite(x) ? "n/a" : `${(100 * x).toFixed(1)}%`);

// ------------------------------------------------------------------------------------------------ snapshot ----
const NAMES = /#\d+|\/(?:pull|issues)\/\d+/;
const namingLines = (text) => String(text ?? "").split("\n").filter((l) => NAMES.test(l)).map((l) => l.slice(0, 400));
const ghJson = (args) => {
  for (let k = 0; k < 5; k++) {
    try { return JSON.parse(execFileSync("gh", args, { encoding: "utf8", maxBuffer: 1 << 30 })); } catch (e) { if (k === 4) throw e; }
  }
};
const ghAsync = (args) => new Promise((ok, no) => {
  const c = spawn("gh", args, { stdio: ["ignore", "pipe", "pipe"] });
  let out = "";
  c.stdout.on("data", (d) => (out += d));
  c.on("close", (code) => (code === 0 ? ok(out) : no(new Error(`gh ${args.join(" ")} exit ${code}`))));
});

function pullsOf() {
  const rd = (f) => readFileSync(join(ROOT, "docs", "metrics", f), "utf8");
  return attribute({ features: parseFeatures(rd("ticket-features.tsv")), members: parseTsv(rd("member-outcomes.tsv")), tiers: parseTierOutcomes(rd("tier-outcomes.tsv")), windowStart: WINDOW_START });
}

// CI runs of the `ci.yml` workflow pushed to main since 2026-10-01, all pages (`gh run list` stops at 1000).
async function fetchCi() {
  const raw = await ghAsync(["api", `repos/${REPO}/actions/workflows/ci.yml/runs?branch=main&event=push&per_page=100&created=%3E%3D2026-10-01`, "--paginate",
    "--jq", ".workflow_runs[] | [.head_sha, .conclusion, .created_at, .status] | @tsv"]);
  return raw.split("\n").filter(Boolean).map((l) => { const [sha, conclusion, at, status] = l.split("\t"); return { sha, conclusion, at, status }; });
}

async function refresh(population) {
  const prs = ghJson(["pr", "list", "--repo", REPO, "--state", "all", "--limit", "3000", "--json", "number,title,body,labels,state,createdAt,mergedAt,closedAt,mergeCommit,additions,deletions,headRefName"]);
  const issues = ghJson(["issue", "list", "--repo", REPO, "--state", "all", "--limit", "5000", "--json", "number,title,body,labels,state,createdAt,closedAt,comments"]);
  const ci = await fetchCi();
  // Texts older than the first counted merge cannot follow any merge: their lines are not kept.
  const firstMerge = population.map((u) => u.pr).map((n) => prs.find((p) => String(p.number) === String(n)).mergedAt).sort()[0];
  const tickets = [...new Set(population.map((u) => String(u.pull.ticket)))];
  const events = {};
  let next = 0;
  const worker = async () => {
    while (next < tickets.length) {
      const t = tickets[next++];
      const raw = await ghAsync(["api", `repos/${REPO}/issues/${t}/events?per_page=100`, "--paginate"]);
      // --paginate prints one JSON array per page, back to back.
      const arrays = []; const dec = raw.replace(/\]\s*\[/g, ",");
      arrays.push(...JSON.parse(dec || "[]"));
      events[t] = arrays.filter((e) => ["reopened", "referenced", "closed"].includes(e.event)).map((e) => ({ event: e.event, at: e.created_at, commit: e.commit_id ?? null }));
    }
  };
  await Promise.all(Array.from({ length: 6 }, worker));
  const isBug = (i) => i.labels.some((l) => l.name === "bug");
  const snap = {
    fetched_at: new Date().toISOString(), repo: REPO, head: HEAD_SHA,
    prs: prs.map((p) => ({ n: p.number, title: p.title, state: p.state, labels: p.labels.map((l) => l.name), createdAt: p.createdAt, mergedAt: p.mergedAt, closedAt: p.closedAt, mc: p.mergeCommit?.oid ?? null, ref: p.headRefName,
      lines: p.mergedAt && p.mergedAt >= firstMerge ? namingLines(p.body) : [] })),
    issues: issues.map((i) => ({ n: i.number, title: i.title, state: i.state, labels: i.labels.map((l) => l.name), createdAt: i.createdAt, closedAt: i.closedAt, lead: String(i.body ?? "").slice(0, 200),
      ...(isBug(i) ? { lines: i.createdAt >= firstMerge ? namingLines(i.body) : [], comments: i.createdAt >= firstMerge ? i.comments.map((c) => ({ at: c.createdAt, lines: namingLines(c.body) })) : [] } : {}) })),
    events, ci,
  };
  writeFileSync(SNAPSHOT, JSON.stringify(snap));
  console.log(`snapshot written: ${snap.prs.length} PRs, ${snap.issues.length} issues, ${Object.keys(events).length} tickets' events, ${snap.ci.length} CI runs`);
}

// ----------------------------------------------------------------------------------------------- statistics ----
const Z = 1.959964, ZB = 0.841621;
function wilson(k, n) {
  if (n === 0) return [null, null];
  const p = k / n, d = 1 + Z * Z / n, c = p + Z * Z / (2 * n), s = Z * Math.sqrt(p * (1 - p) / n + Z * Z / (4 * n * n));
  return [Math.max(0, (c - s) / d), Math.min(1, (c + s) / d)];
}
const lg = (() => { const c = [76.18009172947146, -86.50532032941677, 24.01409824083091, -1.231739572450155, 0.1208650973866179e-2, -0.5395239384953e-5];
  return (x) => { let y = x, t = x + 5.5; t -= (x + 0.5) * Math.log(t); let s = 1.000000000190015; for (const a of c) s += a / ++y; return -t + Math.log(2.5066282746310005 * s / x); }; })();
const lchoose = (n, k) => lg(n + 1) - lg(k + 1) - lg(n - k + 1);
// Two-sided Fisher exact p: the sum of tables no likelier than the observed, 2x2 [[a,b],[c,d]].
function fisher(a, b, c, d) {
  const r1 = a + b, r2 = c + d, c1 = a + c, n = r1 + r2;
  const pr = (x) => Math.exp(lchoose(r1, x) + lchoose(r2, c1 - x) - lchoose(n, c1));
  const p0 = pr(a); let p = 0;
  for (let x = Math.max(0, c1 - r2); x <= Math.min(r1, c1); x++) { const q = pr(x); if (q <= p0 * (1 + 1e-9)) p += q; }
  return Math.min(1, p);
}
// Pulls per Cell for 80% power at two-sided 5% to tell proportion p1 from p2 (the router-noise.md formula).
const nFor = (p1, p2) => { const pb = (p1 + p2) / 2, d = p2 - p1;
  return Math.ceil((Z * Math.sqrt(2 * pb * (1 - pb)) + ZB * Math.sqrt(p1 * (1 - p1) + p2 * (1 - p2))) ** 2 / d ** 2); };
// The p2 above p1 (or below) that n per Cell can tell from p1 at 80% power, by bisection on nFor.
function detectable(p1, n, up = true) {
  let lo = 0, hi = up ? 1 - p1 : p1;
  const at = (d) => nFor(p1, up ? p1 + d : p1 - d);
  if (at(hi - 1e-9) > n) return null;
  for (let i = 0; i < 60; i++) { const mid = (lo + hi) / 2; if (at(mid) > n) lo = mid; else hi = mid; }
  return hi;
}
// Power of the pooled two-proportion z test at n per Cell by simulation (checks nFor).
function simPower(p1, p2, n, sims, seed) {
  const rand = mulberry32(seed); let hit = 0;
  for (let s = 0; s < sims; s++) {
    let x = 0, y = 0;
    for (let i = 0; i < n; i++) { if (rand() < p1) x++; if (rand() < p2) y++; }
    const pb = (x + y) / (2 * n), se = Math.sqrt(2 * pb * (1 - pb) / n);
    if (se > 0 && Math.abs(x / n - y / n) / se > Z) hit++;
  }
  return hit / sims;
}
// Percentile bootstrap of sum(value)/sum(per) over resampled units (one Cell's PRs).
function ratioCI(units, seed = 1, iterations = 2000) {
  const rand = mulberry32(seed), out = [];
  for (let i = 0; i < iterations; i++) {
    let v = 0, d = 0;
    for (let k = 0; k < units.length; k++) { const u = units[Math.floor(rand() * units.length)]; v += u.value; d += u.per; }
    if (d > 0) out.push(v / d);
  }
  out.sort((a, b) => a - b);
  return out.length ? [out[Math.floor(0.025 * (out.length - 1))], out[Math.ceil(0.975 * (out.length - 1))]] : [null, null];
}
const sum = (xs) => xs.reduce((a, b) => a + b, 0);
const median = (xs) => { const s = [...xs].sort((a, b) => a - b); return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2; };
// P(size of a PR with the signal > size of one without), ties half: the Mann-Whitney AUC of size as a predictor.
function auc(sizes, flags) {
  let hit = 0, tot = 0;
  for (let i = 0; i < sizes.length; i++) if (flags[i]) for (let j = 0; j < sizes.length; j++) if (!flags[j]) { tot++; hit += sizes[i] > sizes[j] ? 1 : sizes[i] === sizes[j] ? 0.5 : 0; }
  return tot ? hit / tot : null;
}

// ---------------------------------------------------------------------------------------------------- git ----
// The first-parent history from `fromSha` to HEAD_SHA: every commit, its time, parents and subject, and the lines it
// changed per file (`git log -p -U0 -M --diff-merges=first-parent`: a merge commit is diffed against its first parent,
// which is what the PR contributed). The diff leaves out EXCLUDE; a commit it leaves empty is kept, with no files.
function readHistory(fromSha) {
  const range = `${fromSha}^..${HEAD_SHA}`;
  const commits = git("log", "--first-parent", "--reverse", "--format=%H\t%ct\t%P\t%s", range).split("\n").filter(Boolean).map((l) => {
    const [sha, ct, parents, subject] = l.split("\t");
    return { sha, ct: Number(ct), parents: parents.split(" ").filter(Boolean), subject, files: [] };
  });
  const bySha = new Map(commits.map((c) => [c.sha, c]));
  const spec = ["--", ".", ...EXCLUDE.map((p) => `:(exclude)${p}`)];
  const text = git("log", "--first-parent", "--diff-merges=first-parent", "-p", "-U0", "-M", "--no-color", "--no-ext-diff",
    "--format=\x01%H", range, ...spec);
  let cur = null, sec = null, inHunk = false;
  for (const line of text.split("\n")) {
    if (line.startsWith("\x01")) {
      cur = bySha.get(line.slice(1)); sec = null; inHunk = false;
    } else if (cur === null) continue;
    else if (line.startsWith("diff --git ")) { sec = { old: null, new: null, hunks: [], renameFrom: null, renameTo: null }; cur.files.push(sec); inHunk = false; }
    else if (sec === null) continue;
    else if (!inHunk && line.startsWith("rename from ")) sec.renameFrom = line.slice(12);
    else if (!inHunk && line.startsWith("rename to ")) sec.renameTo = line.slice(10);
    else if (!inHunk && line.startsWith("--- ")) sec.old = line === "--- /dev/null" ? null : line.slice(6);
    else if (!inHunk && line.startsWith("+++ ")) sec.new = line === "+++ /dev/null" ? null : line.slice(6);
    else if (line.startsWith("@@ ")) {
      inHunk = true;
      const m = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(line);
      sec.hunks.push({ os: +m[1], oc: m[2] === undefined ? 1 : +m[2], ns: +m[3], nc: m[4] === undefined ? 1 : +m[4] });
    }
  }
  for (const c of commits) for (const f of c.files) {
    if (f.old === null && f.new === null) { f.old = f.renameFrom; f.new = f.renameTo; } // a rename with no content change
    else if (f.renameFrom !== null && f.old === null) f.old = f.renameFrom;
  }
  return commits;
}

// The lines a commit's diff leaves of the tracked ones (`lines`, sorted, 1-based in the file's old version), and how many it killed.
function advance(lines, hunks) {
  const out = []; let shift = 0, hi = 0, dead = 0;
  for (const l of lines) {
    while (hi < hunks.length && (hunks[hi].oc > 0 ? hunks[hi].os + hunks[hi].oc - 1 : hunks[hi].os) < l) { shift += hunks[hi].nc - hunks[hi].oc; hi++; }
    if (hi < hunks.length && hunks[hi].oc > 0 && l >= hunks[hi].os && l <= hunks[hi].os + hunks[hi].oc - 1) dead++;
    else out.push(l + shift);
  }
  return { out, dead };
}

// The lines PR merge `m` (index in `commits`) added, tracked through the first-parent commits after it up to `windowDays`:
// `{ added, deaths: [{ at: commit index, days, n }], alive }`, `alive` the lines still standing at the window's end, per file.
function trackLines(commits, m, windowDays) {
  const tracked = new Map();
  let added = 0;
  for (const f of commits[m].files) {
    if (f.new === null) continue;
    const ls = [];
    for (const hk of f.hunks) for (let i = 0; i < hk.nc; i++) ls.push(hk.ns + i);
    if (ls.length) { tracked.set(f.new, ls); added += ls.length; }
  }
  const deaths = [];
  for (let k = m + 1; k < commits.length; k++) {
    const days = (commits[k].ct - commits[m].ct) / DAY;
    if (days > windowDays) break;
    let n = 0;
    for (const f of commits[k].files) {
      const ls = tracked.get(f.old);
      if (!ls) continue;
      if (f.new === null) { n += ls.length; tracked.delete(f.old); continue; }
      const { out, dead } = advance(ls, f.hunks);
      n += dead; tracked.delete(f.old);
      if (out.length) tracked.set(f.new, out);
    }
    if (n) deaths.push({ at: k, days, n });
  }
  return { added, deaths, alive: tracked };
}

// -------------------------------------------------------------------------------------------------- main ----
const all = pullsOf();
const counted = all.filter((u) => u.status === "counted" && u.merged);
if (REFRESH) await refresh(counted);
else if (argv.includes("--refresh-ci")) { const s = JSON.parse(readFileSync(SNAPSHOT, "utf8")); s.ci = await fetchCi(); writeFileSync(SNAPSHOT, JSON.stringify(s)); console.log(`CI runs rewritten: ${s.ci.length}`); }
if (!existsSync(SNAPSHOT)) { console.error(`no ${SNAPSHOT}: run with --refresh`); process.exit(2); }
const snap = JSON.parse(readFileSync(SNAPSHOT, "utf8"));
const prOf = new Map(snap.prs.map((p) => [String(p.n), p]));
const issueOf = new Map(snap.issues.map((i) => [String(i.n), i]));
const isBugIssue = (i) => i.labels.includes("bug");
const history = (() => { const first = counted.map((u) => prOf.get(u.pr).mc).filter(Boolean);
  // earliest counted merge in first-parent order = the one with the smallest committer time
  const cts = first.map((sha) => ({ sha, ct: Number(git("log", "-1", "--format=%ct", sha).trim()) })).sort((a, b) => a.ct - b.ct);
  return readHistory(cts[0].sha); })();
const idx = new Map(history.map((c, i) => [c.sha, i]));
const headCt = history.at(-1).ct;
if (history.at(-1).sha !== HEAD_SHA) throw new Error("history does not end at HEAD_SHA");

h("§ 0 Inputs");
console.log(`snapshot fetched ${snap.fetched_at}; git history read to ${HEAD_SHA.slice(0, 8)} (${new Date(headCt * 1000).toISOString()}); ${history.length} first-parent commits from the first counted merge, ${history.filter((c) => !/^Merge pull request #\d+ /.test(c.subject)).length} of them not a PR merge`);
console.log(`attribute(): ${all.length} Pulls since ${WINDOW_START}; status ${JSON.stringify(all.reduce((m, u) => ((m[u.status] = (m[u.status] ?? 0) + 1), m), {}))}`);
console.log(`counted merged Pulls: ${counted.length}; distinct PRs ${new Set(counted.map((u) => u.pr)).size}`);
{
  // The ticket's figures: the Fit's units (a drawn or rule-sized Pull), tally() per Cell on its newest generation.
  const units = all.filter((u) => u.pull.exploration_draw !== "" || u.pull.sizing_src === "rule");
  console.log("tally() per Cell, newest generation (the Fit's own count): " + tally(units, generations(all)).filter((c) => c.n > 0).map((c) => `${c.cell} ${c.generation} ${c.failed}/${c.claims} = ${pc(c.failed / c.claims)} (${c.merged} merged)`).join("; "));
}
const notImpl = counted.filter((u) => !prOf.get(u.pr).ref.startsWith("implementer/"));
console.log(`  not on an implementer branch: ${notImpl.map((u) => `#${u.pr} (${prOf.get(u.pr).ref}, ${u.cell})`).join(", ") || "none"}`);

// A "fix PR" (the later PR that changes lines, or names an earlier one): its title opens with `fix`, or it closes a
// ticket labelled bug (a `Closes|Fixes|Resolves #X` line in its body, X a bug issue).
const closesBug = (p) => p.lines.some((l) => [...l.matchAll(/\b(?:closes|fixes|resolves|close|fix|resolve)\s+#(\d+)/gi)].some((m) => { const i = issueOf.get(m[1]); return i && isBugIssue(i); }));
const fixPr = (n) => { const p = prOf.get(String(n)); return !!p && (/^fix\b/i.test(p.title) || closesBug(p)); };
const chorePr = (n) => { const p = prOf.get(String(n)); return !p || p.ref.startsWith("chore/"); };

const pop = counted.filter((u) => prOf.get(u.pr).ref.startsWith("implementer/")).map((u) => {
  const p = prOf.get(u.pr), m = idx.get(p.mc);
  if (m === undefined) throw new Error(`merge commit of #${u.pr} not in history`);
  return { u, pr: String(u.pr), ticket: String(u.pull.ticket), cell: u.cell, stretch: u.stretch, failed: u.falseClaims > 0, drawn: u.pull.exploration_draw !== "", p, m, t: history[m].ct };
});
const mergeLagS = pop.map((x) => Math.abs(x.t - Date.parse(x.p.mergedAt) / 1000));
console.log(`implementer-branch population: ${pop.length}; |git merge-commit time − GitHub mergedAt| max ${Math.max(...mergeLagS)} s`);
const complete = (x, days) => x.t + days * DAY <= headCt;
const inLong = pop.filter((x) => complete(x, W_LONG)), inShort = pop.filter((x) => complete(x, W_SHORT));
const byCell = (xs) => CELLS3.map((c) => [c, xs.filter((x) => x.cell === c)]);
console.log(`merged too recently for a ${W_LONG}-day window (merge + ${W_LONG} d after ${new Date(headCt * 1000).toISOString().slice(0, 10)}): ${pop.length - inLong.length}; for a ${W_SHORT}-day window: ${pop.length - inShort.length}`);
const cellTable = (xs) => [...new Set(xs.map((x) => x.cell))].sort().map((c) => { const g = xs.filter((x) => x.cell === c); return `${c} ${g.length} (failed first review ${g.filter((x) => x.failed).length})`; }).join("; ");
console.log(`all ${pop.length}: ${cellTable(pop)}`);
console.log(`${W_LONG}-day window ${inLong.length}: ${cellTable(inLong)}`);
console.log(`${W_SHORT}-day window ${inShort.length}: ${cellTable(inShort)}`);
console.log(`merge dates ${new Date(Math.min(...pop.map((x) => x.t)) * 1000).toISOString().slice(0, 10)} .. ${new Date(Math.max(...pop.map((x) => x.t)) * 1000).toISOString().slice(0, 10)}; ${W_LONG}-day window ends ${new Date(Math.max(...inLong.map((x) => x.t)) * 1000).toISOString().slice(0, 10)}`);
console.log(`first-review fail rate (falseClaims>0), all ${pop.length}: ` + CELLS3.map((c) => { const g = pop.filter((x) => x.cell === c); return `${c} ${g.filter((x) => x.failed).length}/${g.length} = ${pc(g.filter((x) => x.failed).length / g.length)}`; }).join("; "));

if (argv.includes("--population")) {
  console.log("pr\tcell\tfailed_first_review\tmerge_commit\tmerge_date\tticket\twindow_30d_complete");
  for (const x of pop) console.log([x.pr, x.cell, x.failed ? 1 : 0, x.p.mc, new Date(x.t * 1000).toISOString(), x.ticket, complete(x, W_LONG) ? 1 : 0].join("\t"));
}
// ---------------------------------------------------------------------------------------- signal extraction ----
const mentions = (line, n) => new RegExp(`(?<![\\w/])#${n}(?!\\d)|/(?:pull|issues)/${n}(?!\\d)`).test(line);
const CAUSE = /\b(regress\w*|introduc\w*|caus(?:ed|es|ing)\b|broke\b|broken\b|breaks?\b|because of|follow-?up|recurr\w*|still (?:fails|misses)|missed)\b/i;
const DEFERRED = /^Deferred from PR #(\d+)/;

for (const x of pop) {
  const sig = (x.sig = {});
  const tM = x.t, within = (iso, days) => { const t = Date.parse(iso) / 1000; return t > tM && t <= tM + days * DAY; };
  // (a) a later bug issue, created in the window, that names the PR (a1) or only its ticket (a2), in its body or a comment
  // posted in the window; (a3) the subset whose naming line carries a cause cue.
  x.a = { pr: [], ticket: [], cause: [] };
  for (const i of snap.issues) {
    if (!isBugIssue(i) || String(i.n) === x.ticket || String(i.n) === x.pr) continue;
    if (!within(i.createdAt, W_LONG)) continue;
    const lines = [...i.lines, ...i.comments.filter((c) => within(c.at, W_LONG)).flatMap((c) => c.lines)];
    const hitPr = lines.filter((l) => mentions(l, x.pr)), hitTk = lines.filter((l) => mentions(l, x.ticket));
    const rec = (set, ls) => set.push({ n: i.n, days: (Date.parse(i.createdAt) / 1000 - tM) / DAY, deferred: DEFERRED.test(i.lead), lines: ls });
    if (hitPr.length) rec(x.a.pr, hitPr); else if (hitTk.length) rec(x.a.ticket, hitTk);
    if ([...hitPr, ...hitTk].some((l) => CAUSE.test(l))) rec(x.a.cause, [...hitPr, ...hitTk].filter((l) => CAUSE.test(l)));
  }
  // (b) a later merged PR: a revert of the PR's merge or commits; a cause-cued line naming it; any fix PR naming it.
  x.b = { revert: [], cause: [], fixPr: [], fixTicket: [] };
  for (const p of snap.prs) {
    if (!p.mergedAt || !within(p.mergedAt, W_LONG) || chorePr(p.n) || String(p.n) === x.pr) continue;
    const lines = [p.title, ...p.lines];
    const naming = lines.filter((l) => mentions(l, x.pr)), nameTk = lines.filter((l) => mentions(l, x.ticket));
    if (/^revert\b/i.test(p.title) && (naming.length || nameTk.length)) x.b.revert.push({ n: p.n, lines: naming.concat(nameTk) });
    if ([...naming, ...nameTk].some((l) => CAUSE.test(l))) x.b.cause.push({ n: p.n, lines: [...naming, ...nameTk].filter((l) => CAUSE.test(l)) });
    if (fixPr(p.n) && naming.length) x.b.fixPr.push({ n: p.n, lines: naming });
    else if (fixPr(p.n) && nameTk.length) x.b.fixTicket.push({ n: p.n, lines: nameTk });
  }
  // (d) the ticket re-opened after the merge.
  x.d = (snap.events[x.ticket] ?? []).filter((e) => e.event === "reopened" && within(e.at, W_LONG));
  // (e) a review finding deferred to a follow-up issue that names the PR, whatever its label or date.
  x.e = snap.issues.filter((i) => { const m = DEFERRED.exec(i.lead); return m && m[1] === x.pr; }).map((i) => ({ n: i.n, days: (Date.parse(i.createdAt) / 1000 - tM) / DAY, bug: isBugIssue(i), title: i.title }));
  // (f) the CI workflow on main failed at the merge commit.
  x.f = snap.ci.filter((r) => r.sha === x.p.mc);
  // (g) a commit naming the ticket pushed after the merge (GitHub's `referenced` event on the ticket).
  x.g = (snap.events[x.ticket] ?? []).filter((e) => e.event === "referenced" && within(e.at, W_LONG) && e.commit !== x.p.mc);
  // (c) lines the PR added that a later first-parent commit changed or deleted.
  const tr = trackLines(history, x.m, W_LONG);
  x.added = tr.added; x.alive = tr.alive;
  x.c = tr.deaths.map((d) => { const pn = /^Merge pull request #(\d+)/.exec(history[d.at].subject)?.[1] ?? null; return { ...d, sha: history[d.at].sha, pr: pn, fix: pn !== null && fixPr(pn) }; });
  const dead = (days, fixOnly) => sum(x.c.filter((d) => d.days <= days && (!fixOnly || d.fix)).map((d) => d.n));
  x.dead = { a14: dead(W_SHORT, false), f14: dead(W_SHORT, true), a30: dead(W_LONG, false), f30: dead(W_LONG, true) };
}

// Per-PR binary signals, each over the population complete for its window.
const SIGNALS = [
  { id: "a1", name: "bug issue names the PR (30 d)", win: W_LONG, f: (x) => x.a.pr.length > 0 },
  { id: "a1x", name: "  … excluding issues opened as a review's deferred finding", win: W_LONG, f: (x) => x.a.pr.some((r) => !r.deferred) },
  { id: "a1s", name: "  … excluding issues that name 3 or more of the population's PRs (umbrella reports)", win: W_LONG, f: (x) => x.a.pr.some((r) => namedBy.get(r.n).size <= 2) },
  { id: "a2", name: "bug issue names the ticket only (30 d)", win: W_LONG, f: (x) => x.a.ticket.length > 0 },
  { id: "a3", name: "bug issue names PR or ticket on a cause-cued line (30 d)", win: W_LONG, f: (x) => x.a.cause.length > 0 },
  { id: "b1", name: "revert of the PR (30 d)", win: W_LONG, f: (x) => x.b.revert.length > 0 },
  { id: "b2", name: "later PR names the PR or ticket on a cause-cued line (30 d)", win: W_LONG, f: (x) => x.b.cause.length > 0 },
  { id: "b3", name: "later fix PR names the PR (30 d)", win: W_LONG, f: (x) => x.b.fixPr.length > 0 },
  { id: "b4", name: "later fix PR names the PR or only its ticket (30 d)", win: W_LONG, f: (x) => x.b.fixPr.length + x.b.fixTicket.length > 0 },
  { id: "c14a", name: "≥1 added line changed by any later PR (14 d)", win: W_SHORT, f: (x) => x.dead.a14 > 0 },
  { id: "c14f", name: "≥1 added line changed by a later fix PR (14 d)", win: W_SHORT, f: (x) => x.dead.f14 > 0 },
  { id: "c30a", name: "≥1 added line changed by any later PR (30 d)", win: W_LONG, f: (x) => x.dead.a30 > 0 },
  { id: "c30f", name: "≥1 added line changed by a later fix PR (30 d)", win: W_LONG, f: (x) => x.dead.f30 > 0 },
  { id: "d", name: "ticket re-opened (30 d)", win: W_LONG, f: (x) => x.d.length > 0 },
  { id: "e", name: "review finding deferred to an issue naming the PR (any date)", win: W_LONG, f: (x) => x.e.length > 0 },
  { id: "f", name: "CI on main failed at the merge commit", win: W_LONG, f: (x) => x.f.some((r) => r.conclusion === "failure") },
  { id: "g", name: "commit naming the ticket pushed after the merge (30 d)", win: W_LONG, f: (x) => x.g.length > 0 },
];
// How many of the population's PRs each bug issue names (its a1 hits): an umbrella report names several.
const namedBy = new Map();
for (const x of pop) for (const r of x.a.pr) (namedBy.get(r.n) ?? namedBy.set(r.n, new Set()).get(r.n)).add(x.pr);
const popOf = (s) => (s.win === W_SHORT ? inShort : inLong);
for (const x of pop) x.flag = Object.fromEntries(SIGNALS.map((s) => [s.id, s.f(x)]));

h("§ 1 Signals found, over the Pulls whose window is complete");
console.log("id   | signal | PRs with it / PRs | rate");
for (const s of SIGNALS) { const xs = popOf(s), k = xs.filter((x) => x.flag[s.id]).length; console.log(`${s.id.padEnd(4)} | ${s.name} | ${k}/${xs.length} | ${pc(k / xs.length)}`); }
console.log(`\nbug issues in the snapshot: ${snap.issues.filter(isBugIssue).length} of ${snap.issues.length}; later PRs merged at or after the first counted merge: ${snap.prs.filter((p) => p.mergedAt && Date.parse(p.mergedAt) / 1000 >= Math.min(...pop.map((x) => x.t))).length}`);
{ const after = snap.prs.filter((p) => p.mergedAt && Date.parse(p.mergedAt) / 1000 >= Math.min(...pop.map((x) => x.t)));
  console.log(`PRs merged since the first counted merge: ${after.length}, of them fix PRs (title \`fix\` or closing a bug) ${after.filter((p) => fixPr(p.n)).length}, chore/ branches ${after.filter((p) => chorePr(p.n)).length}`); }
{
  const dl = inLong.flatMap((x) => x.a.pr.filter((r) => r.deferred).map(() => 1)).length;
  console.log(`a1 issues that are a review's deferred finding: ${dl} of ${inLong.flatMap((x) => x.a.pr).length}`);
  { const sizes = [...namedBy.values()].map((v) => v.size), big = sizes.filter((n) => n >= 3).length;
    console.log(`a1 behind the signal (all ${pop.length} PRs, 30-day windows): ${namedBy.size} distinct bug issues; ${big} of them name 3 or more of the population's PRs (largest ${Math.max(...sizes)}); PRs flagged only by such umbrella issues, in the 30-day population: ${inLong.filter((x) => x.flag.a1 && !x.flag.a1s).length} of ${inLong.filter((x) => x.flag.a1).length}`); }
  const e = inLong.flatMap((x) => x.e);
  console.log(`e: ${e.length} deferred-finding issues name a Pull of the ${W_LONG}-day population; created before merge ${e.filter((r) => r.days <= 0).length}, within 1 day after ${e.filter((r) => r.days > 0 && r.days <= 1).length}, later ${e.filter((r) => r.days > 1).length}; labelled bug ${e.filter((r) => r.bug).length}`);
  const refs = inLong.flatMap((x) => x.g);
  console.log(`g: ${refs.length} referenced events after merge on ${new Set(refs.map((r) => r.commit)).size} commits`);
  console.log(`b: PRs titled Revert in the snapshot, merged after the first counted merge: ${snap.prs.filter((p) => /^revert\b/i.test(p.title) && p.mergedAt).map((p) => `#${p.n}`).join(", ") || "none"}`);
  console.log(`git commits after the first counted merge whose message says "This reverts commit": ${git("log", "--grep=This reverts commit", "--format=%h", `${history[0].sha}..${HEAD_SHA}`).split("\n").filter(Boolean).length}`);
  const ci = snap.ci.filter((r) => history.some((c) => c.sha === r.sha));
  console.log(`f: CI runs on first-parent commits from the first counted merge: ${ci.length}; conclusions ${JSON.stringify(ci.reduce((m, r) => ((m[r.conclusion] = (m[r.conclusion] ?? 0) + 1), m), {}))}`);
  console.log(`   merge commits of the population with no CI push run: ${pop.filter((x) => x.f.length === 0).length} of ${pop.length}`);
}

// ------------------------------------------------------------------------------------------- per Cell tables ----
h("§ 2 Per Cell: count, rate, Wilson 95% interval (PRs with the signal / PRs)");
console.log("signal | " + CELLS3.join(" | "));
for (const s of SIGNALS) {
  const cols = byCell(popOf(s)).map(([, g]) => { const k = g.filter((x) => x.flag[s.id]).length, [lo, hi] = wilson(k, g.length); return `${k}/${g.length} = ${pc(k / g.length)} [${pc(lo)}, ${pc(hi)}]`; });
  console.log(`${s.id} | ${cols.join(" | ")}`);
}

h("§ 3 Lines the PR added, and how many a later PR changed or deleted");
const lineTable = (xs, label, key) => {
  console.log(label);
  for (const [c, g] of byCell(xs)) {
    const A = sum(g.map((x) => x.added)), D = sum(g.map((x) => x.dead[key]));
    const [lo, hi] = ratioCI(g.map((x) => ({ value: x.dead[key], per: x.added })), 7);
    console.log(`  ${c}: ${g.length} PRs, ${A} lines added (median ${median(g.map((x) => x.added))} per PR), ${D} changed → ${pc(D / A)} [${pc(lo)}, ${pc(hi)}] (PR bootstrap)`);
  }
};
lineTable(inShort, `lines changed within ${W_SHORT} d, by any later PR (${inShort.length} PRs)`, "a14");
lineTable(inShort, `lines changed within ${W_SHORT} d, by a later fix PR`, "f14");
lineTable(inLong, `lines changed within ${W_LONG} d, by any later PR (${inLong.length} PRs)`, "a30");
lineTable(inLong, `lines changed within ${W_LONG} d, by a later fix PR`, "f30");
console.log(`PRs adding zero in-scope lines: ${pop.filter((x) => x.added === 0).length} of ${pop.length}`);
console.log(`lines added per PR, all ${pop.length}: median ${median(pop.map((x) => x.added))}, mean ${f1(sum(pop.map((x) => x.added)) / pop.length)}, max ${Math.max(...pop.map((x) => x.added))}`);

h("§ 4 Normalised by lines added: events per 1000 lines added, per Cell");
// Counts of a-type and b-type events per 1000 added lines, with a PR bootstrap interval.
const EVENTS = [
  { id: "a1 issues", win: W_LONG, n: (x) => x.a.pr.length },
  { id: "a1+a2 issues", win: W_LONG, n: (x) => x.a.pr.length + x.a.ticket.length },
  { id: "b3 later fix PRs naming the PR", win: W_LONG, n: (x) => x.b.fixPr.length },
  { id: "c fix-changed lines (30 d)", win: W_LONG, n: (x) => x.dead.f30 },
  { id: "c any-changed lines (30 d)", win: W_LONG, n: (x) => x.dead.a30 },
];
for (const ev of EVENTS) {
  const cols = byCell(popOf(ev)).map(([c, g]) => { const A = sum(g.map((x) => x.added)), k = sum(g.map((x) => ev.n(x)));
    const [lo, hi] = ratioCI(g.map((x) => ({ value: ev.n(x), per: x.added })), 11); return `${c} ${k}/${A} lines = ${f2(1000 * k / A)} [${f2(1000 * lo)}, ${f2(1000 * hi)}]`; });
  console.log(`${ev.id}: ${cols.join("; ")}`);
}

// ------------------------------------------------------------------ task-high against slow-high, and size ----
h("§ 5 task-high against slow-high");
const unitsOf = (xs, f, key = "stretch", per = () => 1) => xs.map((x) => ({ value: f(x), per: per(x), weigh: 1, stretch: typeof key === "function" ? key(x) : x[key] }));
// Size terciles of lines added over the Cells' pooled PRs, for matching on size.
const tercile = (xs) => { const s = [...xs.map((x) => x.added)].sort((a, b) => a - b); const c1 = s[Math.floor(s.length / 3)], c2 = s[Math.floor(2 * s.length / 3)];
  return (x) => (x.added <= c1 ? "small" : x.added <= c2 ? "medium" : "large"); };
const compare = (xs, id, f, label) => {
  const th = xs.filter((x) => x.cell === "task-high"), sh = xs.filter((x) => x.cell === "slow-high");
  const kt = th.filter(f).length, ks = sh.filter(f).length;
  const raw = bootstrapDiffCI(unitsOf(th, (x) => 100 * f(x)), unitsOf(sh, (x) => 100 * f(x)), { seed: 5 });
  const unstrat = bootstrapDiffCI(unitsOf(th, (x) => 100 * f(x), () => "all"), unitsOf(sh, (x) => 100 * f(x), () => "all"), { seed: 5 });
  const sz = tercile([...th, ...sh]);
  const bySize = bootstrapDiffCI(unitsOf(th, (x) => 100 * f(x), sz), unitsOf(sh, (x) => 100 * f(x), sz), { seed: 5 });
  const byFail = bootstrapDiffCI(unitsOf(th, (x) => 100 * f(x), (x) => (x.failed ? "failed" : "passed")), unitsOf(sh, (x) => 100 * f(x), (x) => (x.failed ? "failed" : "passed")), { seed: 5 });
  let nf = 0, df = 0;
  for (const o of [true, false]) {
    const a = th.filter((x) => x.failed === o), b = sh.filter((x) => x.failed === o);
    if (!a.length || !b.length) continue;
    const w = a.length * b.length / (a.length + b.length);
    nf += w * (a.filter(f).length / a.length - b.filter(f).length / b.length); df += w;
  }
  const p = fisher(kt, th.length - kt, ks, sh.length - ks);
  const diff = 100 * (kt / th.length - ks / sh.length);
  // Size-matched point estimate: the two Cells' rates within each size tercile, pooled by w = n_t·n_s/(n_t+n_s) (the bootstrap's weights).
  let num = 0, den = 0;
  for (const t of ["small", "medium", "large"]) {
    const a = th.filter((x) => sz(x) === t), b = sh.filter((x) => sz(x) === t);
    if (!a.length || !b.length) continue;
    const w = a.length * b.length / (a.length + b.length);
    num += w * (a.filter(f).length / a.length - b.filter(f).length / b.length); den += w;
  }
  const adj = 100 * num / den;
  console.log(`${label}: task-high ${kt}/${th.length} = ${pc(kt / th.length)}, slow-high ${ks}/${sh.length} = ${pc(ks / sh.length)}; diff ${f1(diff)} pp; Fisher p=${f2(p)}; bootstrapDiffCI pooled within run stretch [${raw?.join(", ") ?? "n/a"}], no stratum [${unstrat?.join(", ") ?? "n/a"}]`);
  console.log(`    matched on size tercile: diff ${f1(adj)} pp, bootstrapDiffCI [${bySize?.join(", ") ?? "n/a"}]; size explains ${Math.abs(diff) < 1e-9 ? "n/a" : pc(1 - adj / diff)} of the raw gap`);
  console.log(`    matched on first-review outcome (failed / passed): diff ${f1(100 * nf / df)} pp, bootstrapDiffCI [${byFail?.join(", ") ?? "n/a"}]`);
};
const sizeSplit = (xs) => { const sz = tercile(xs.filter((x) => x.cell === "task-high" || x.cell === "slow-high")); return ["small", "medium", "large"].map((t) => { const g = xs.filter((x) => sz(x) === t && (x.cell === "task-high" || x.cell === "slow-high")); return `${t}: ${g.length} PRs (task-high ${g.filter((x) => x.cell === "task-high").length}, slow-high ${g.filter((x) => x.cell === "slow-high").length}), ${Math.min(...g.map((x) => x.added))}–${Math.max(...g.map((x) => x.added))} lines`; }).join("; "); };
{
  // The Fit's own comparison of the two Cells' first-review fail rate (compareCells over the Router's units), on this population.
  const cmp = compareCells(inLong.filter((x) => x.cell === "task-high").map((x) => x.u), inLong.filter((x) => x.cell === "slow-high").map((x) => x.u));
  console.log(`first-review fail rate on the ${W_LONG}-day population, compareCells: task-high ${cmp.cell.failed}/${cmp.cell.claims} = ${pc(cmp.cell.fail_rate)}, slow-high ${cmp.base.failed}/${cmp.base.claims} = ${pc(cmp.base.fail_rate)}; gap bootstrap range ${cmp.range("fail")?.join(", ")} points; ${nFor(cmp.base.fail_rate, cmp.cell.fail_rate)} PRs per Cell for 80% power at that gap`);
}
console.log(`size terciles over the ${W_LONG}-day task-high and slow-high PRs: ${sizeSplit(inLong)}`);
{
  const th = inLong.filter((x) => x.cell === "task-high"), sh = inLong.filter((x) => x.cell === "slow-high");
  console.log(`lines added per PR (30 d population): task-high median ${median(th.map((x) => x.added))} mean ${f1(sum(th.map((x) => x.added)) / th.length)}; slow-high median ${median(sh.map((x) => x.added))} mean ${f1(sum(sh.map((x) => x.added)) / sh.length)}`);
}
for (const s of SIGNALS) compare(popOf(s), s.id, (x) => x.flag[s.id], `${s.id} ${s.name.trim()}`);
// Cells are assigned by an exploration draw (exploration_draw set) or, for some later task-high Pulls, by the Router's rule: how many of the 30-day population were drawn.
{
  const xs = inLong.filter((x) => x.drawn);
  console.log(`\nPulls whose Cell was drawn (exploration_draw set), 30-day population: ${xs.length} of ${inLong.length}; by Cell ${CELLS3.map((c) => `${c} ${xs.filter((x) => x.cell === c).length}/${inLong.filter((x) => x.cell === c).length}`).join(", ")}`);
}
// The per-line figure, as ratio of sums: changed lines / added lines, pooled by bootstrapDiffCI (value = changed, per = added).
console.log("\nlines changed by a later fix PR per added line (30 d), task-high − slow-high, in points of the added lines");
{
  const xs = inLong.filter((x) => x.cell === "task-high" || x.cell === "slow-high");
  const th = xs.filter((x) => x.cell === "task-high"), sh = xs.filter((x) => x.cell === "slow-high");
  for (const key of ["f30", "a30"]) {
    const r = (g) => sum(g.map((x) => x.dead[key])) / sum(g.map((x) => x.added));
    const sz = tercile(xs);
    const run = bootstrapDiffCI(unitsOf(th, (x) => 100 * x.dead[key], "stretch", (x) => x.added), unitsOf(sh, (x) => 100 * x.dead[key], "stretch", (x) => x.added), { seed: 5 });
    const bysz = bootstrapDiffCI(unitsOf(th, (x) => 100 * x.dead[key], sz, (x) => x.added), unitsOf(sh, (x) => 100 * x.dead[key], sz, (x) => x.added), { seed: 5 });
    console.log(`  ${key}: task-high ${pc(r(th))}, slow-high ${pc(r(sh))}; diff ${f1(100 * (r(th) - r(sh)))} pp; bootstrapDiffCI within run stretch [${run?.join(", ") ?? "n/a"}], within size tercile [${bysz?.join(", ") ?? "n/a"}]`);
  }
}
console.log("\nevents per 1000 lines added (30 d), task-high − slow-high");
{
  const xs = inLong.filter((x) => x.cell === "task-high" || x.cell === "slow-high"), th = xs.filter((x) => x.cell === "task-high"), sh = xs.filter((x) => x.cell === "slow-high"), sz = tercile(xs);
  for (const ev of EVENTS.filter((e) => e.id.startsWith("a1") || e.id.startsWith("b3"))) {
    const r = (g) => 1000 * sum(g.map(ev.n)) / sum(g.map((x) => x.added));
    const run = bootstrapDiffCI(unitsOf(th, (x) => 1000 * ev.n(x), "stretch", (x) => x.added), unitsOf(sh, (x) => 1000 * ev.n(x), "stretch", (x) => x.added), { seed: 5 });
    const bysz = bootstrapDiffCI(unitsOf(th, (x) => 1000 * ev.n(x), sz, (x) => x.added), unitsOf(sh, (x) => 1000 * ev.n(x), sz, (x) => x.added), { seed: 5 });
    console.log(`  ${ev.id}: task-high ${f2(r(th))}, slow-high ${f2(r(sh))}; diff ${f2(r(th) - r(sh))}; bootstrapDiffCI within run stretch [${run?.join(", ") ?? "n/a"}], within size tercile [${bysz?.join(", ") ?? "n/a"}]`);
  }
}
console.log("\nHow size relates to each signal (30 d population, three Cells): AUC of lines added as predictor (0.5 = none) and rate by size tercile");
{
  const xs = inLong.filter((x) => CELLS3.includes(x.cell)), sz = tercile(xs);
  for (const s of SIGNALS.filter((s) => s.win === W_LONG)) {
    const flags = xs.map((x) => x.flag[s.id]);
    const per = ["small", "medium", "large"].map((t) => { const g = xs.filter((x) => sz(x) === t); return `${t} ${g.filter((x) => x.flag[s.id]).length}/${g.length}`; });
    console.log(`  ${s.id}: AUC ${f2(auc(xs.map((x) => x.added), flags))}; ${per.join(", ")}`);
  }
  console.log(`  tercile bounds (lines added): ${["small", "medium", "large"].map((t) => { const g = xs.filter((x) => sz(x) === t); return `${t} ${Math.min(...g.map((x) => x.added))}–${Math.max(...g.map((x) => x.added))}`; }).join(", ")}`);
}

// --------------------------------------------------------------------------- failed first review vs passed ----
h("§ 6 Failed first review against passed, within Cell");
console.log("signal | per Cell: failed k/n vs passed k/n | pooled within Cell: diff pp (failed − passed), bootstrapDiffCI | Fisher p per Cell");
for (const s of SIGNALS) {
  const xs = popOf(s).filter((x) => CELLS3.includes(x.cell));
  const per = CELLS3.map((c) => { const g = xs.filter((x) => x.cell === c), fl = g.filter((x) => x.failed), ps = g.filter((x) => !x.failed);
    const kf = fl.filter((x) => x.flag[s.id]).length, kp = ps.filter((x) => x.flag[s.id]).length;
    return { c, kf, nf: fl.length, kp, np: ps.length, p: fisher(kf, fl.length - kf, kp, ps.length - kp) }; });
  const fl = xs.filter((x) => x.failed), ps = xs.filter((x) => !x.failed);
  const ci = bootstrapDiffCI(unitsOf(fl, (x) => 100 * x.flag[s.id], "cell"), unitsOf(ps, (x) => 100 * x.flag[s.id], "cell"), { seed: 9 });
  const kf = fl.filter((x) => x.flag[s.id]).length, kp = ps.filter((x) => x.flag[s.id]).length;
  let num = 0, den = 0;
  for (const r of per) { if (!r.nf || !r.np) continue; const w = r.nf * r.np / (r.nf + r.np); num += w * (r.kf / r.nf - r.kp / r.np); den += w; }
  const szc = tercile(xs), cs = (x) => `${x.cell}/${szc(x)}`;
  const ciSize = bootstrapDiffCI(unitsOf(fl, (x) => 100 * x.flag[s.id], cs), unitsOf(ps, (x) => 100 * x.flag[s.id], cs), { seed: 9 });
  let nm = 0, dm = 0;
  for (const c of CELLS3) for (const t of ["small", "medium", "large"]) {
    const a = fl.filter((x) => x.cell === c && szc(x) === t), b = ps.filter((x) => x.cell === c && szc(x) === t);
    if (!a.length || !b.length) continue;
    const w = a.length * b.length / (a.length + b.length);
    nm += w * (a.filter((x) => x.flag[s.id]).length / a.length - b.filter((x) => x.flag[s.id]).length / b.length); dm += w;
  }
  console.log(`${s.id} | ${per.map((r) => `${r.c} ${r.kf}/${r.nf} vs ${r.kp}/${r.np}`).join("; ")} | all Cells failed ${kf}/${fl.length} vs passed ${kp}/${ps.length}; within-Cell diff ${f1(100 * num / den)} pp [${ci?.join(", ") ?? "n/a"}]; within Cell and size tercile ${f1(100 * nm / dm)} pp [${ciSize?.join(", ") ?? "n/a"}] | ${per.map((r) => `${r.c} p=${f2(r.p)}`).join("; ")}`);
}
console.log("\nlines changed by a later fix PR per added line (30 d), failed vs passed, within Cell");
for (const key of ["f30", "a30"]) {
  const xs = inLong.filter((x) => CELLS3.includes(x.cell));
  const fl = xs.filter((x) => x.failed), ps = xs.filter((x) => !x.failed), r = (g) => sum(g.map((x) => x.dead[key])) / sum(g.map((x) => x.added));
  const ci = bootstrapDiffCI(unitsOf(fl, (x) => 100 * x.dead[key], "cell", (x) => x.added), unitsOf(ps, (x) => 100 * x.dead[key], "cell", (x) => x.added), { seed: 9 });
  console.log(`  ${key}: failed ${fl.length} PRs ${pc(r(fl))}, passed ${ps.length} PRs ${pc(r(ps))}; bootstrapDiffCI of the difference within Cell [${ci?.join(", ") ?? "n/a"}] pp`);
}
{
  const xs = inLong.filter((x) => CELLS3.includes(x.cell));
  const fl = xs.filter((x) => x.failed), ps = xs.filter((x) => !x.failed);
  console.log(`size of failed vs passed PRs (lines added, 30 d population): failed median ${median(fl.map((x) => x.added))} (n ${fl.length}), passed median ${median(ps.map((x) => x.added))} (n ${ps.length}); AUC of size for failing ${f2(auc(xs.map((x) => x.added), xs.map((x) => x.failed)))}`);
}

// --------------------------------------------------------------------------------------------------- power ----
h("§ 7 Frequency, and what 20, 50 and 100 merged PRs per Cell could tell apart (80% power, two-sided 5%)");
console.log(`the Fit's adoption floor MIN_N = ${MIN_N} merged PRs per side`);
console.log("signal | pooled base rate (slow-high + task-high, complete-window PRs) | rate the other Cell would need above the base, n = 20 / 50 / 100 per Cell | and below the base (none = no rate above 0 can be told)");
for (const s of SIGNALS) {
  const xs = popOf(s).filter((x) => x.cell === "task-high" || x.cell === "slow-high"), k = xs.filter((x) => x.flag[s.id]).length, p = k / xs.length;
  const up = [20, 50, 100].map((n) => detectable(p, n, true)), dn = [20, 50, 100].map((n) => detectable(p, n, false));
  const fmt = (arr, sign) => arr.map((d) => (d === null ? "none" : `${pc(sign * d + p)}`)).join(" / ");
  console.log(`${s.id} | ${k}/${xs.length} = ${pc(p)} | ${fmt(up, 1)} | ${fmt(dn, -1)}`);
}
{
  // The best signal is a1: the most frequent one whose flags are not mostly size (c) or a review-time artifact (e); see § 8.
  const BEST = "a1";
  const s = SIGNALS.find((s) => s.id === BEST), xs = popOf(s).filter((x) => x.cell === "task-high" || x.cell === "slow-high");
  const k = xs.filter((x) => x.flag[BEST]).length, p = k / xs.length;
  console.log(`\nbest signal ${BEST}: base ${k}/${xs.length} = ${pc(p)}`);
  for (const n of [20, 50, 100]) {
    const up = detectable(p, n, true), dn = detectable(p, n, false);
    console.log(`  n = ${n} per Cell: a Cell at ${pc(p + up)} (${f1(100 * up)} pp above the base, ratio ${f2((p + up) / p)}) is told from the base; below the base ${dn === null ? "none" : `${pc(p - dn)} (${f1(100 * dn)} pp, ratio ${f2((p - dn) / p)})`}; simulated power at that gap ${pc(simPower(p, p + up, n, SIMS, SEED))} (${SIMS} runs)`);
  }
  const th = xs.filter((x) => x.cell === "task-high"), sh = xs.filter((x) => x.cell === "slow-high");
  const pt = th.filter((x) => x.flag[BEST]).length / th.length, ps = sh.filter((x) => x.flag[BEST]).length / sh.length;
  console.log(`  the observed gap, task-high ${pc(pt)} vs slow-high ${pc(ps)}: ${nFor(ps, pt)} PRs per Cell would be needed for 80% power`);
  for (const d of [0.05, 0.10, 0.15]) console.log(`  PRs per Cell to tell ${pc(p)} from ${pc(p + d)} (${f1(100 * d)} pp): ${nFor(p, p + d)}`);
  console.log("\nwhat each binary signal costs to collect: PRs per Cell to tell its base rate from double it (80% power), the weeks that takes at the observed pace, and the PRs per Cell to see 20 flagged ones");
  const pace = Object.fromEntries(CELLS3.map((c) => { const g = pop.filter((x) => x.cell === c), ts = g.map((x) => x.t); return [c, g.length / ((Math.max(...ts) - Math.min(...ts)) / (7 * DAY))]; }));
  for (const sg of SIGNALS) {
    const ys = popOf(sg).filter((x) => x.cell === "task-high" || x.cell === "slow-high"), q = ys.filter((x) => x.flag[sg.id]).length / ys.length;
    if (q === 0 || q > 0.5) { console.log(`  ${sg.id}: base ${pc(q)}, ${q === 0 ? "no event seen" : "too frequent to double"}`); continue; }
    const need = nFor(q, 2 * q);
    console.log(`  ${sg.id}: base ${pc(q)}; double (${pc(2 * q)}) needs ${need} PRs per Cell = ${f1(need / pace["task-high"])} weeks at task-high's ${f1(pace["task-high"])} per week, ${f1(need / pace["slow-high"])} at slow-high's ${f1(pace["slow-high"])}; 20 flagged PRs need ${Math.ceil(20 / q)} PRs per Cell`);
  }
  console.log(`  the fail-rate gap on the same PRs (first review, task-high vs slow-high): ${pc(th.filter((x) => x.failed).length / th.length)} vs ${pc(sh.filter((x) => x.failed).length / sh.length)}: ${nFor(sh.filter((x) => x.failed).length / sh.length, th.filter((x) => x.failed).length / th.length)} PRs per Cell`);
}
{
  // If only hand-checked defects counted (§ 8), the rate of a defect that is a PR's own is lower. Rates below are what that
  // would give, from the census (a1) and the sample (others, an INFERENCE from 4-8 PRs each), and the generic table.
  const rows = JSON.parse(readFileSync(join(ROOT, "docs/research/post-merge-defects-handcheck.json"), "utf8"));
  const real = rows.filter((r) => r.signal === "a1" && r.verdict === "real" && inLong.some((x) => x.pr === String(r.pr))).length;
  const partial = rows.filter((r) => r.signal === "a1" && r.verdict === "partial" && inLong.some((x) => x.pr === String(r.pr))).length;
  console.log(`\nwith only hand-checked a1 hits: real ${real}/${inLong.length} = ${pc(real / inLong.length)}, real or partial ${real + partial}/${inLong.length} = ${pc((real + partial) / inLong.length)}`);
  console.log("base rate | detectable rate at n = 20 / 50 / 100 per Cell | PRs per Cell to tell it from double");
  for (const q of [0.01, 0.02, 0.037, 0.05, 0.10, 0.20]) {
    console.log(`${pc(q)} | ${[20, 50, 100].map((n) => { const d = detectable(q, n, true); return d === null ? "none" : pc(q + d); }).join(" / ")} | ${nFor(q, 2 * q)} = ${f1(nFor(q, 2 * q) / (pop.filter((x) => x.cell === "task-high").length / ((Math.max(...pop.filter((x) => x.cell === "task-high").map((x) => x.t)) - Math.min(...pop.filter((x) => x.cell === "task-high").map((x) => x.t))) / (7 * DAY))))} weeks at task-high's pace`);
  }
}
{
  // Pace of counted merged Pulls per Cell: how long 20, 50, 100 PRs take to accrue, and the follow-up window after them.
  console.log("pace of the Fit's counted merged Pulls per Cell (all generations): merged PRs, first and last merge, per week");
  for (const c of CELLS3) {
    const g = pop.filter((x) => x.cell === c), ts = g.map((x) => x.t), span = (Math.max(...ts) - Math.min(...ts)) / (7 * DAY);
    console.log(`  ${c}: ${g.length} PRs over ${f1(span)} weeks (${new Date(Math.min(...ts) * 1000).toISOString().slice(0, 10)}..${new Date(Math.max(...ts) * 1000).toISOString().slice(0, 10)}) = ${f1(g.length / span)} per week → 20 in ${f1(20 / (g.length / span))} wk, 50 in ${f1(50 / (g.length / span))} wk, 100 in ${f1(100 / (g.length / span))} wk`);
  }
}

// The sample a person reads, drawn here with a seeded PRNG: per signal, PRs it flags (a1 four per Cell, the rest drawn
// over the three Cells). `--sample` prints each sampled PR's evidence. The verdicts are the person's, in
// docs/research/post-merge-defects-handcheck.json: `{ pr, signal, verdict, why }`, `real` = the signal marks a defect of
// that PR (a bug in what it merged, or something it left broken), `partial` = the PR is part of the chain but the defect
// is mostly elsewhere, `no` = the signal names the PR without a defect of it.
const SAMPLE_PLAN = [["a1", 12, true], ["a2", 4, false], ["b3", 6, false], ["c30f", 8, false], ["g", 3, false]];
const sample = (() => {
  const rand = mulberry32(SEED), out = [];
  const draw = (xs, k) => { const left = [...xs], got = []; while (got.length < k && left.length) got.push(left.splice(Math.floor(rand() * left.length), 1)[0]); return got; };
  for (const [id, k, perCell] of SAMPLE_PLAN) {
    const s = SIGNALS.find((s) => s.id === id), flagged = popOf(s).filter((x) => x.flag[id]);
    const picked = perCell ? CELLS3.flatMap((c) => draw(flagged.filter((x) => x.cell === c), k / 3)) : draw(flagged, k);
    for (const x of picked) out.push({ id, x });
  }
  return out;
})();
const evidence = (id, x) => {
  const L = [];
  if (id === "a1") for (const r of x.a.pr) L.push(`issue #${r.n} (+${f1(r.days)}d)${r.deferred ? " [deferred finding]" : ""}: ${issueOf.get(String(r.n)).title.slice(0, 110)} | ${r.lines[0].slice(0, 260)}`);
  if (id === "a2") for (const r of x.a.ticket) L.push(`issue #${r.n} (+${f1(r.days)}d): ${issueOf.get(String(r.n)).title.slice(0, 110)} | ${r.lines[0].slice(0, 260)}`);
  if (id === "b3") for (const r of x.b.fixPr) L.push(`PR #${r.n}: ${prOf.get(String(r.n)).title.slice(0, 110)} | ${r.lines[0].slice(0, 260)}`);
  if (id === "g") for (const r of x.g) L.push(`commit ${String(r.commit).slice(0, 8)} at +${f1((Date.parse(r.at) / 1000 - x.t) / DAY)}d`);
  if (id === "c30f") for (const d of x.c.filter((d) => d.fix && d.days <= W_LONG).sort((a, b) => b.n - a.n).slice(0, 6)) L.push(`${d.n} lines at +${f1(d.days)}d by PR #${d.pr}: ${prOf.get(d.pr)?.title.slice(0, 110)}`);
  return `${id} PR #${x.pr} (${x.cell}, ticket #${x.ticket}, failed first review ${x.failed}, ${x.added} lines added, merged ${new Date(x.t * 1000).toISOString().slice(0, 10)}): ${x.p.title.slice(0, 100)}\n    ` + L.join("\n    ");
};
// Beside the sample, every PR a1 flags is read (the census), a1 being the signal § 7 takes as the best.
const census = inLong.filter((x) => x.flag.a1);
if (argv.includes("--sample")) for (const { id, x } of sample) console.log(`\n${evidence(id, x)}`);
if (argv.includes("--census")) for (const x of census) console.log(`\n${evidence("a1", x)}`);
h("§ 8 Hand check of flagged PRs");
{
  const HAND_FILE = join(ROOT, "docs/research/post-merge-defects-handcheck.json");
  const rows = existsSync(HAND_FILE) ? JSON.parse(readFileSync(HAND_FILE, "utf8")) : [];
  console.log(`sample drawn (seed ${SEED}): ${sample.map(({ id, x }) => `${id}:#${x.pr}`).join(" ")}`);
  const has = (r, id, pr) => r.signal === id && String(r.pr) === pr;
  const inSample = (r) => sample.some(({ id, x }) => has(r, id, x.pr));
  const unread = [...sample.map(({ id, x }) => [id, x.pr]), ...census.map((x) => ["a1", x.pr])].filter(([id, pr]) => !rows.some((r) => has(r, id, pr)));
  console.log(`verdicts on file: ${rows.length}; flagged PRs to read (sample + a1 census) and unread: ${unread.length}; verdicts outside both: ${rows.filter((r) => !inSample(r) && !(r.signal === "a1" && census.some((x) => x.pr === String(r.pr)))).length}`);
  const n = (xs, v) => xs.filter((r) => r.verdict === v).length;
  const report = (label, rs) => {
    if (!rs.length) return;
    console.log(`${label}: ${rs.length} read; real ${n(rs, "real")}, partial ${n(rs, "partial")}, no ${n(rs, "no")}; hit rate (real) ${pc(n(rs, "real") / rs.length)} [${wilson(n(rs, "real"), rs.length).map(pc).join(", ")}], real or partial ${pc((n(rs, "real") + n(rs, "partial")) / rs.length)}`);
  };
  report("sample, all signals", rows.filter(inSample));
  for (const id of [...new Set(rows.map((r) => r.signal))].sort()) report(`  sample, ${id}`, rows.filter((r) => inSample(r) && r.signal === id));
  report("a1 census (every PR a1 flags in the 30-day population)", rows.filter((r) => r.signal === "a1" && census.some((x) => x.pr === String(r.pr))));
  for (const c of CELLS3) report(`  a1 census, ${c}`, rows.filter((r) => r.signal === "a1" && census.some((x) => x.pr === String(r.pr) && x.cell === c)));
  for (const r of rows) console.log(`  ${r.signal} #${r.pr} ${pop.find((x) => x.pr === String(r.pr))?.cell ?? "?"} ${r.verdict}: ${r.why}`);
}

// ------------------------------------------------------------------------------- check against git blame ----
h("§ 9 The line tracker against `git blame --first-parent` (fifteen PRs drawn with the seed, 30-day window)");
{
  const rand = mulberry32(SEED + 9), left = [...inLong], picks = [];
  while (picks.length < 15 && left.length) picks.push(left.splice(Math.floor(rand() * left.length), 1)[0]);
  let tTotal = 0, bTotal = 0, exact = 0, skippedFiles = 0, comparedFiles = 0;
  for (const x of picks) {
    let k = x.m;
    while (k + 1 < history.length && history[k + 1].ct <= x.t + W_LONG * DAY) k++;
    const snapshotSha = history[k].sha;
    let t = 0, b = 0;
    for (const f of history[x.m].files) {
      if (f.new === null || !f.hunks.some((hk) => hk.nc > 0)) continue;
      let exists = true;
      try { git("cat-file", "-e", `${snapshotSha}:${f.new}`); } catch { exists = false; }
      if (!exists) { skippedFiles++; continue; }
      comparedFiles++;
      t += (x.alive.get(f.new) ?? []).length;
      const blame = git("blame", "--first-parent", "--line-porcelain", snapshotSha, "--", f.new);
      b += blame.split("\n").filter((l) => /^[0-9a-f]{40} \d+ \d+/.test(l) && l.startsWith(history[x.m].sha)).length;
    }
    tTotal += t; bTotal += b; if (t === b) exact++;
    console.log(`  #${x.pr}: tracker ${t} lines standing, blame ${b} (${x.added} added, ${history[k].sha.slice(0, 8)} at +${f1((history[k].ct - x.t) / DAY)} d)`);
  }
  console.log(`tracker ${tTotal} vs blame ${bTotal} standing lines over ${comparedFiles} files (${skippedFiles} files absent at the snapshot path, renamed or deleted, skipped); exact on ${exact} of ${picks.length} PRs`);
}
