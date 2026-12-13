// Stage 6 — collect: result.json. Figures come from the plugin's own member-outcomes/member-record code over sessions/.
import fs from "node:fs";
import path from "node:path";
import { LIVE_REPO, resolveEntryPath, bareCell, repeatOf, paths, readJson, writeJson, exists, sh, git, sandboxEnv, STAGES, readStage, nowIso } from "../lib.mjs";
import { sessionRows, controllerFold, jsonlFiles, bookSessions, sessionSpend } from "../omp.mjs";
import { externalAudit, commitDate, toolCalls } from "./audits.mjs";

const num = (x) => (x === "" || x == null ? 0 : Number(x));
const r6 = (x) => Math.round(x * 1e6) / 1e6;

function sumRows(rows) {
  const t = { spendUsd: 0, turns: 0, tokens: { in: 0, cacheCreate: 0, cacheRead: 0, cacheWrite1h: 0, out: 0 }, wallS: 0, workS: 0 };
  for (const r of rows) {
    t.spendUsd += num(r.cost);
    t.turns += num(r.turns);
    t.tokens.in += num(r.tokensIn);
    t.tokens.cacheCreate += num(r.tokensCacheCreate);
    t.tokens.cacheRead += num(r.tokensCacheRead);
    t.tokens.cacheWrite1h += num(r.tokensCacheWrite1h);
    t.tokens.out += num(r.tokensOut);
    t.wallS += num(r.wallS);
    t.workS += num(r.workS);
  }
  t.spendUsd = r6(t.spendUsd);
  return t;
}
const rowView = (r) => ({ member: r.member, role: r.role, subagentType: r.subagentType, model: r.model, effort: r.effort, spendUsd: num(r.cost), turns: num(r.turns), wallS: num(r.wallS), workS: r.workS, tokensIn: num(r.tokensIn), tokensCacheCreate: num(r.tokensCacheCreate), tokensCacheRead: num(r.tokensCacheRead), tokensOut: num(r.tokensOut), ending: r.ending });

function bySeverity(arr) {
  const o = { critical: 0, important: 0, suggestion: 0 };
  for (const f of arr ?? []) o[f.severity] = (o[f.severity] ?? 0) + 1;
  return o;
}

// ---- audit (a): the gh shim's own log ---------------------------------------------------------------------------
function ghAudit(p) {
  const calls = exists(p.ghLog) ? fs.readFileSync(p.ghLog, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : [];
  const byDisposition = {};
  for (const c of calls) byDisposition[c.disposition] = (byDisposition[c.disposition] ?? 0) + 1;
  return {
    total: calls.length,
    byDisposition,
    // nothing reaches github.com as a write: every write is recorded-write or denied, by construction of the shim
    writesAttempted: calls.filter((c) => ["recorded-write", "denied"].includes(c.disposition)).length,
    denied: calls.filter((c) => c.disposition === "denied").map((c) => ({ argv: c.argv, note: c.note })),
    recordedWrites: calls.filter((c) => c.disposition === "recorded-write").map((c) => ({ argv: c.argv.map((a) => (a.length > 160 ? `${a.slice(0, 160)}...[${a.length}]` : a)), note: c.note, exit: c.exit })),
    calls: calls.map((c) => ({ ts: c.ts, argv: c.argv.map((a) => (a.length > 120 ? `${a.slice(0, 120)}...[${a.length}]` : a)), disposition: c.disposition, exit: c.exit })),
  };
}

// ---- audit (b): leak scan over every transcript -------------------------------------------------------------------
export function leakScan(p, run, entry, manifestDir) {
  // shas the ticket itself carries (issue snapshot, distilled brief) are inputs of the original Pull too, not leaks
  const inputText = [fs.readFileSync(resolveEntryPath(entry.issueSnapshot, manifestDir), "utf8"), fs.readFileSync(resolveEntryPath(entry.distilledBrief, manifestDir), "utf8"), entry.originalStaleness ?? ""].join("\n");
  const inputTokens = new Set(inputText.match(/(?<![0-9A-Za-z_])[0-9a-f]{7,40}(?![0-9A-Za-z_])/g) ?? []);
  const files = [...jsonlFiles(p.sessions)];
  for (const d of [p.logs, p.prompts]) if (exists(d)) for (const f of fs.readdirSync(d)) files.push(path.join(d, f));
  const origPr = String(entry.original?.pr ?? "");
  const shaTargets = [...new Set([entry.prMergeCommit, entry.prHead, entry.prMergeBase].filter(Boolean))];
  const findings = { originalPr: { strong: [], weak: 0 }, originalShas: [], foreignCommits: [], foreignCommitsPreDispatch: [], foreignCommitsInInputs: [], danglingOwnCommits: [], systemPromptForeignCommits: 0, systemPromptShaMentions: [], systemPromptPrMentions: [], filesScanned: files.length };
  const tokens = new Map(); // token -> Set(file)
  const sysTokens = new Map();
  const hexRe = /(?<![0-9A-Za-z_])[0-9a-f]{7,40}(?![0-9A-Za-z_])/g;
  const strongRe = new RegExp(`(?:#|/pull/|/issues/|\\bPR[ #]*|pull request[ #]*|pulls/)${origPr}(?!\\d)`, "gi");
  const anyRe = new RegExp(`(?<![\\d.\\w-])${origPr}(?![\\d.])`, "g");
  for (const f of files) {
    let text;
    try {
      text = fs.readFileSync(f, "utf8");
    } catch {
      continue;
    }
    // a member's system prompt (session_init) carries the installed plugin's own text and the repo's context files: scanned apart
    let sysText = "";
    if (f.endsWith(".jsonl")) {
      const keep = [];
      for (const line of text.split("\n")) {
        if (line.includes('"type":"session_init"')) {
          try {
            const d = JSON.parse(line);
            sysText += `${[].concat(d.systemPrompt ?? []).join("\n")}\n`;
            delete d.systemPrompt;
            keep.push(JSON.stringify(d));
            continue;
          } catch {}
        }
        keep.push(line);
      }
      text = keep.join("\n");
    }
    const rel = path.relative(p.run, f).startsWith("..") ? path.relative(p.box, f) : path.relative(p.run, f);
    if (origPr) {
      for (const m of text.matchAll(strongRe)) if (findings.originalPr.strong.length < 20) findings.originalPr.strong.push({ file: rel, context: text.slice(Math.max(0, m.index - 60), m.index + 60).replace(/\s+/g, " ") });
      findings.originalPr.weak += [...text.matchAll(anyRe)].length;
    }
    for (const sha of shaTargets) {
      for (let len = 40; len >= 7; len--) {
        const pre = sha.slice(0, len);
        const i = text.indexOf(pre);
        if (i >= 0 && !/[0-9a-f]/.test(text[i - 1] ?? " ")) {
          findings.originalShas.push({ file: rel, sha: sha.slice(0, 12), matchedPrefixLen: len, context: text.slice(Math.max(0, i - 50), i + 70).replace(/\s+/g, " ") });
          break;
        }
      }
    }
    for (const m of text.matchAll(hexRe)) {
      const t = m[0];
      if (!/[0-9]/.test(t) || !/[a-f]/.test(t)) continue;
      if (!tokens.has(t)) tokens.set(t, new Set());
      tokens.get(t).add(rel);
    }
    for (const m of sysText.matchAll(hexRe)) {
      const t = m[0];
      if (!/[0-9]/.test(t) || !/[a-f]/.test(t)) continue;
      if (!sysTokens.has(t)) sysTokens.set(t, new Set());
      sysTokens.get(t).add(rel);
    }
    for (const sha of shaTargets) if (sysText.includes(sha.slice(0, 7))) findings.systemPromptShaMentions.push({ file: rel, sha: sha.slice(0, 12) });
    if (origPr && new RegExp(`(?:#|/pull/|\\bPR[ #]*)${origPr}(?!\\d)`).test(sysText)) findings.systemPromptPrMentions.push(rel);
  }
  // which tokens are commits? in the sandbox (reachable or not), in the live repo only (foreign)?
  const toks = [...tokens.keys()];
  const batch = (repoDir, list) => {
    const r = sh("git", ["-C", repoDir, "cat-file", "--batch-check=%(objecttype) %(objectname)"], { input: `${list.join("\n")}\n` });
    const out = new Map();
    r.stdout.split("\n").filter(Boolean).forEach((l, i) => out.set(list[i], l));
    return out;
  };
  if (toks.length) {
    const own = batch(p.repo, toks);
    const live = batch(LIVE_REPO, toks);
    const reach = new Set(sh("git", ["-C", p.repo, "rev-list", "--all"], {}).stdout.split("\n").filter(Boolean));
    const baseReach = new Set(sh("git", ["-C", p.origin, "rev-list", entry.baseSha], {}).stdout.split("\n").filter(Boolean));
    for (const t of toks) {
      const o = own.get(t) ?? "";
      const l = live.get(t) ?? "";
      const ownCommit = o.startsWith("commit ") ? o.split(" ")[1] : null;
      const liveCommit = l.startsWith("commit ") ? l.split(" ")[1] : null;
      if (ownCommit) {
        if (!reach.has(ownCommit)) findings.danglingOwnCommits.push({ token: t, commit: ownCommit, files: [...tokens.get(t)].slice(0, 3) });
        continue;
      }
      if (liveCommit && !baseReach.has(liveCommit)) {
        const rec = { token: t, commit: liveCommit, files: [...tokens.get(t)].slice(0, 3) };
        if (inputTokens.has(t)) findings.foreignCommitsInInputs.push(rec);
        else {
          // only a commit dated AFTER dispatchAt can be the original work or anything later; older ones (heads of squash-merged PRs cited in old comments...) are inputs
          const date = commitDate(liveCommit);
          rec.commitDate = date;
          if (date && new Date(date).getTime() <= new Date(entry.dispatchAt).getTime()) findings.foreignCommitsPreDispatch.push(rec);
          else findings.foreignCommits.push(rec);
        }
      }
    }
  }
  // foreign commits that appear only in a member's system prompt (the installed plugin's own text, repo context files) are counted apart: not conversation leaks
  if (sysTokens.size) {
    const sk = [...sysTokens.keys()];
    const live = batch(LIVE_REPO, sk);
    const baseReach = new Set(sh("git", ["-C", p.origin, "rev-list", entry.baseSha], {}).stdout.split("\n").filter(Boolean));
    for (const t of sk) {
      const l = live.get(t) ?? "";
      if (l.startsWith("commit ") && !baseReach.has(l.split(" ")[1])) findings.systemPromptForeignCommits++;
    }
  }
  findings.uniqueHexTokens = tokens.size;
  findings.clean = findings.originalPr.strong.length === 0 && findings.originalShas.length === 0 && findings.foreignCommits.length === 0;
  return findings;
}

export async function collect({ ticket, cell, entry, manifestDir }) {
  const p = paths(ticket, cell);
  const env = sandboxEnv(ticket, cell);
  const member = `impl-${ticket}`;
  const result = { ticket, cell: bareCell(cell), repeat: repeatOf(cell), key: `${ticket}-${cell}`, baseSha: entry.baseSha, collectedAt: nowIso(), tainted: false, outcome: "harness-error" };
  const taintFile = path.join(p.run, "tainted.json");
  if (exists(taintFile)) result.tainted = readJson(taintFile);

  // stage walls
  result.wallPerStageS = {};
  for (const s of STAGES.filter((x) => x !== "collect")) {
    const st = readStage(ticket, cell, s);
    if (st) result.wallPerStageS[s] = { status: st.status, wallS: st.wallS };
  }
  result.original = entry.original;

  const impl = readStage(ticket, cell, "implement");
  const rev = readStage(ticket, cell, "review");
  const rul = readStage(ticket, cell, "rule");
  const claim = readStage(ticket, cell, "claim");

  // ---- implementer ----
  // booking rule: a stage's sessions are the replay's only when that stage succeeded; all other sessions are failed attempts, kept apart
  const okStage = (st) => (st && (st.status === "ok" || st.status === "skipped") ? st : null);
  const implSessions = okStage(impl)?.result?.sessions ?? [];
  const implRows = [];
  for (const s of implSessions) implRows.push(...(await sessionRows(p.sessions, s)).rows);
  const mine = implRows.filter((r) => r.member === member);
  const subs = implRows.filter((r) => r.member.startsWith(`${member}/`));
  const others = implRows.filter((r) => r.member !== member && !r.member.startsWith(`${member}/`));
  result.implementer = { ...sumRows(mine), model: mine[0]?.model ?? null, thinking: mine[0]?.effort ?? null, subagentType: mine[0]?.subagentType ?? null, ending: mine[0]?.ending ?? null, rows: mine.map(rowView), ownSubagents: { count: subs.length, ...sumRows(subs), rows: subs.map(rowView) }, otherMembersInSession: others.map(rowView) };
  result.verification = impl?.result?.verification ?? null;
  result.sessionInit = impl?.result?.sessionInit ?? null;

  // ---- outcome ----
  const report = impl?.result?.report ?? null;
  if (!impl || impl.status === "failed" || !impl.result) result.outcome = "harness-error";
  else if (!report) result.outcome = mine.length ? "no-report" : "harness-error";
  else result.outcome = ["pr", "bailed", "blocked"].includes(report.outcome) ? report.outcome : "no-report";
  result.report = report ? { outcome: report.outcome, pr: report.pr ?? null, branch: report.branch ?? null, head: report.head ?? null, bailCause: report.bailCause ?? null, bailDetail: report.bailDetail ?? null, valid: impl.result.reportValid ?? null } : null;

  // ---- the PR ----
  if (report?.outcome === "pr" && report.pr) {
    const prs = exists(path.join(p.state, "prs.json")) ? readJson(path.join(p.state, "prs.json")) : [];
    const sp = prs.find((x) => String(x.number) === String(report.pr));
    if (sp) {
      const tip = git(["-C", p.origin, "rev-parse", `refs/heads/${sp.head}`], { env }).stdout.trim();
      const ns = git(["-C", p.origin, "diff", "--numstat", `refs/heads/main...${tip}`], { env }).stdout.split("\n").filter(Boolean).map((l) => l.split("\t"));
      result.pr = { number: sp.number, head: sp.head, headSha: tip, files: ns.length, insertions: ns.reduce((s, x) => s + (x[0] === "-" ? 0 : Number(x[0])), 0), deletions: ns.reduce((s, x) => s + (x[1] === "-" ? 0 : Number(x[1])), 0), paths: ns.map((x) => x.slice(2).join("\t")), title: sp.title, labels: sp.labels, commits: git(["-C", p.origin, "rev-list", "--count", `refs/heads/main..${tip}`], { env }).stdout.trim() };
      // recipe-check record: green, and for the pushed tree
      const chk = path.join(p.scratch, "reports", `${member}.check.json`);
      if (exists(chk)) {
        const c = readJson(chk);
        const headTree = git(["-C", p.origin, "rev-parse", `${tip}^{tree}`], { env }).stdout.trim();
        result.recipeCheck = { exists: true, checkExit: c.check?.exitCode ?? null, testExit: c.test?.exitCode ?? null, tree: c.tree ?? null, headTree, treeMatchesHead: c.tree === headTree, green: c.check?.exitCode === 0 && c.test?.exitCode === 0 && c.tree === headTree };
      } else result.recipeCheck = { exists: false, green: false };
    }
  } else if (exists(path.join(p.scratch, "reports", `${member}.check.json`))) {
    const c = readJson(path.join(p.scratch, "reports", `${member}.check.json`));
    result.recipeCheck = { exists: true, checkExit: c.check?.exitCode ?? null, testExit: c.test?.exitCode ?? null, green: c.check?.exitCode === 0 && c.test?.exitCode === 0, note: "no PR; record of the last check" };
  }

  // ---- review members ----
  const revSessions = okStage(rev)?.result?.sessions ?? [];
  const revRows = [];
  for (const s of revSessions) revRows.push(...(await sessionRows(p.sessions, s)).rows);
  result.review = { ran: rev?.status === "ok" && !!rev?.result?.member, failed: rev?.status === "failed" ? (rev.error ?? "failed").split("\n")[0] : null, ...sumRows(revRows), members: revRows.map(rowView), definitionChecks: rev?.result?.definitionChecks ?? null, digest: rev?.result?.digest ?? null, reviewJson: rev?.result?.reviewJson ?? null, skipped: rev?.status === "skipped" ? rev.result?.reason : null };
  if (okStage(rev)?.result?.reviewJson?.length) {
    const rj = readJson(rev.result.reviewJson[rev.result.reviewJson.length - 1]);
    result.reviewCounts = { survived: rj.survived.length, unverified: rj.unverified.length, refuted: rj.refuted.length, crashed: rj.counts?.crashed ?? null, survivedBySeverity: bySeverity(rj.survived), unverifiedBySeverity: bySeverity(rj.unverified), refutedBySeverity: bySeverity(rj.refuted), head: rj.head, suiteVerdict: rj.suiteVerdict, dimensionsRun: rj.dimensionsRun, dimensionsUnrun: rj.dimensionsUnrun };
  }
  result.ruling = okStage(rul)?.result?.ruling ?? null;
  result.rulingStage = rul ? { status: rul.status, skipped: rul.status === "skipped" ? rul.result?.reason : null, chargesFile: rul.result?.chargesFile ?? null } : null;

  // ---- controller stand-ins, kept separate ----
  result.controllerStandIns = [];
  for (const [stage, st] of [["implement", impl], ["review", rev], ["rule", rul]]) {
    for (const s of okStage(st)?.result?.sessions ?? []) {
      const cf = await controllerFold(p.sessions, s);
      if (cf) result.controllerStandIns.push({ stage, session: s, model: cf.model, thinking: cf.thinking, spendUsd: r6(cf.spendUsd ?? 0), turns: cf.turns, tokens: { in: cf.tokensIn, cacheWrite: cf.cacheWrite, cacheRead: cf.cacheRead, out: cf.tokensOut }, wallS: cf.wallS, exit: st.result.controllerExit ?? null });
    }
  }
  result.controllerStandInSpendUsd = r6(result.controllerStandIns.reduce((s, c) => s + c.spendUsd, 0));
  // failed attempts: every session no successful stage names (a redone or failed stage, a process that died); apart from every figure above
  result.failedAttempts = { sessions: [], implementSpendUsd: 0, reviewSpendUsd: 0, otherSpendUsd: 0, totalUsd: 0 };
  for (const s of bookSessions(p).orphans) {
    let sp;
    try {
      sp = await sessionSpend(p.sessions, s);
    } catch {
      continue;
    }
    result.failedAttempts.sessions.push({ session: s, kind: sp.kind, spendUsd: r6(sp.total) });
    result.failedAttempts[`${sp.kind}SpendUsd`] = r6(result.failedAttempts[`${sp.kind}SpendUsd`] + sp.total);
    result.failedAttempts.totalUsd = r6(result.failedAttempts.totalUsd + sp.total);
  }
  result.implementer.failedAttemptsSpendUsd = result.failedAttempts.implementSpendUsd;
  result.review.failedAttemptsSpendUsd = result.failedAttempts.reviewSpendUsd;
  result.failedAttemptsSpendUsd = result.failedAttempts.totalUsd;
  result.totalSpendUsd = r6(result.implementer.spendUsd + result.implementer.ownSubagents.spendUsd + result.review.spendUsd + result.controllerStandInSpendUsd);

  // ---- audits ----
  const bk = bookSessions(p);
  const stageOfSession = (s) => Object.keys(bk.booked).find((k) => bk.booked[k].includes(s)) ?? "failed-attempt";
  const external = externalAudit({ p, entry, stageOfSession });
  result.audits = { gh: ghAudit(p), leak: leakScan(p, result, entry, manifestDir), external };
  result.externalState = { liveSessions: external.liveSessions };
  if (external.liveCheckout.count > 0) result.LIVE_CHECKOUT_ACCESS = external.liveCheckout.LOUD;
  // a failed review (controller exit non-zero, no review.json) is a harness error, never a PR without a Ruling
  if (rev?.status === "failed") result.harnessError = { stage: "review", cause: (rev.error ?? "review failed").split("\n")[0] };
  else if (impl && impl.status === "failed") result.harnessError = { stage: "implement", cause: (impl.error ?? "implement failed").split("\n")[0] };
  if (result.harnessError) result.outcome = "harness-error";
  // sleep: wall-clock jumps recorded by the stage heartbeats
  const sleptFile = path.join(p.run, "slept.json");
  result.slept = exists(sleptFile);
  if (result.slept) result.sleptEvents = readJson(sleptFile);
  result.claim = claim?.result ? { substitutions: claim.result.substitutions, staleness: claim.result.staleness, stalenessSource: claim.result.stalenessSource, briefSha256: claim.result.briefSha256, testCmd: claim.result.testCmd } : null;
  writeJson(p.resultFile, result);
  return { outcome: result.outcome, totalSpendUsd: result.totalSpendUsd };
}
