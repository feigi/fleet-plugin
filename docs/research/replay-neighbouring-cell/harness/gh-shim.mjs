#!/usr/bin/env node
// gh shim for replays (installed as <run>/bin/gh). Node >= 18, no dependencies.
//
// Every invocation is logged to <run>/gh-log.jsonl: {ts, argv, cwd, disposition, exit, note?}
//   local             answered from the manifest snapshot, recorded writes, the sandbox origin.git
//   proxied-filtered  read-only call to the REAL gh, filtered/restated to the entry's dispatchAt (or metadata)
//   recorded-write    a write accepted and recorded under <run>/state/, never sent anywhere
//   denied            refused with a gh-shaped error
// Nothing in this file can reach github.com as a write: the only network path is `realGh(...)`, and every
// caller of it passes a fixed read-only argv built here (list/view/api GET/label list/auth status/--version).
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";

const RUN = process.env.TOOL_STATE;
if (!RUN) {
  process.stderr.write("gh: TOOL_STATE is not set\n");
  process.exit(4);
}
const run = JSON.parse(fs.readFileSync(path.join(RUN, "run.json"), "utf8"));
const REAL_GH = process.env.TOOL_GH || run.realGh;
const SLUG = run.repoSlug;
const [OWNER, REPO] = SLUG.split("/");
const URL_BASE = `https://github.com/${SLUG}`;
const DISPATCH_AT = new Date(run.dispatchAt).getTime();
const TICKET = Number(run.ticket);
const STATE_DIR = path.join(RUN, "state");
const ORIGIN = run.origin;
const argv = process.argv.slice(2);
const cwd = process.cwd();

// ---------------------------------------------------------------- output / logging
let disposition = "denied";
let note;
function logCall(exit) {
  try {
    fs.appendFileSync(path.join(RUN, "gh-log.jsonl"), `${JSON.stringify({ ts: new Date().toISOString(), argv, cwd, disposition, exit, ...(note ? { note } : {}) })}\n`);
  } catch {}
}
function finish(code, out = "", err = "") {
  if (out) fs.writeSync(1, out);
  if (err) fs.writeSync(2, err);
  logCall(code);
  process.exit(code);
}
const deny = (what, why) => {
  disposition = "denied";
  note = why || what;
  finish(1, "", `HTTP 403: Resource not accessible by personal access token (https://api.github.com/repos/${SLUG})\n`);
};
const notFound = (n, kind = "issue") => finish(1, "", `GraphQL: Could not resolve to an issue or pull request with the number of ${n}. (repository.${kind === "pr" ? "pullRequest" : "issue"})\n`);

// ---------------------------------------------------------------- generic helpers
const readJson = (p, d) => {
  try {
    return JSON.parse(fs.readFileSync(p, "utf8"));
  } catch {
    return d;
  }
};
const writeJson = (p, v) => fs.writeFileSync(p, `${JSON.stringify(v, null, 2)}\n`);
const nowIso = () => new Date().toISOString().replace(/\.\d+Z$/, "Z");
const t = (s) => (s ? new Date(s).getTime() : NaN);
const after = (s) => t(s) > DISPATCH_AT;

function realGh(args, { input } = {}) {
  const env = { ...process.env, GH_REPO: SLUG, GH_PROMPT_DISABLED: "1", NO_COLOR: "1", GH_NO_UPDATE_NOTIFIER: "1" };
  return spawnSync(REAL_GH, args, { cwd: "/", env, encoding: "utf8", maxBuffer: 512 * 1024 * 1024, input });
}
function gitIn(dir, args) {
  return spawnSync("git", ["-C", dir, ...args], { encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
}

const BOOLS = new Set(["comments", "web", "w", "name-only", "patch", "fill", "fill-first", "fill-verbose", "draft", "d", "watch", "required", "fail-fast", "edit-last", "no-maintainer-edit", "dry-run", "version", "help", "h", "paginate", "slurp", "silent", "include", "i", "verbose", "jq-raw", "recover", "delete-last", "create-if-none", "yes", "admin", "auto", "delete-branch", "squash", "merge", "rebase", "disable-auto", "all", "archived", "show-roles"]);
const SHORT_VALUE = new Set(["R", "q", "t", "s", "L", "S", "l", "A", "a", "B", "H", "b", "F", "m", "p", "r", "T", "c", "X", "f", "e", "H"]);
function parseArgs(args) {
  const flags = {};
  const pos = [];
  const push = (k, v) => {
    (flags[k] ||= []).push(v);
  };
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === "--") {
      pos.push(...args.slice(i + 1));
      break;
    }
    if (a.startsWith("--")) {
      const eq = a.indexOf("=");
      const name = eq > 0 ? a.slice(2, eq) : a.slice(2);
      if (eq > 0) push(name, a.slice(eq + 1));
      else if (BOOLS.has(name) || i + 1 >= args.length) push(name, true);
      else push(name, args[++i]);
    } else if (a.startsWith("-") && a.length > 1) {
      const name = a[1];
      if (a.length > 2) push(name, a.slice(2));
      else if (SHORT_VALUE.has(name) && i + 1 < args.length) push(name, args[++i]);
      else push(name, true);
    } else pos.push(a);
  }
  const get = (...names) => {
    for (const n of names) if (flags[n]) return flags[n][flags[n].length - 1];
    return undefined;
  };
  const all = (...names) => names.flatMap((n) => flags[n] || []);
  return { flags, pos, get, all, has: (...n) => n.some((x) => flags[x] !== undefined) };
}

function sortTop(o) {
  if (Array.isArray(o)) return o.map(sortTop);
  if (o && typeof o === "object") return Object.fromEntries(Object.keys(o).sort().map((k) => [k, o[k]]));
  return o;
}
function project(obj, fields) {
  const out = {};
  for (const f of fields) out[f] = obj[f] === undefined ? null : obj[f];
  return sortTop(out);
}

// --jq: system jq; strings raw, null -> empty line, everything else compact JSON (gh's non-TTY behaviour)
function applyJq(jsonText, expr) {
  const r = spawnSync("jq", ["-c", expr], { input: jsonText, encoding: "utf8" });
  if (r.status !== 0) return { code: 1, out: "", err: `jq: ${r.stderr.trim() || "error"}\n` };
  let out = "";
  for (const line of r.stdout.split("\n").filter(Boolean)) {
    let v;
    try {
      v = JSON.parse(line);
    } catch {
      out += `${line}\n`;
      continue;
    }
    out += v === null ? "\n" : typeof v === "string" ? `${v}\n` : `${JSON.stringify(v)}\n`;
  }
  return { code: 0, out, err: "" };
}

function emitJson(obj, p, extraNote) {
  // p: parsed args with --json/--jq already validated
  const json = JSON.stringify(obj);
  const jq = p.get("jq", "q");
  if (typeof jq === "string") {
    const r = applyJq(json, jq);
    return finishDisp(r.code, r.out, r.err, extraNote);
  }
  return finishDisp(0, `${json}\n`, "", extraNote);
}
function finishDisp(code, out, err, extraNote) {
  if (extraNote) note = note ? `${note}; ${extraNote}` : extraNote;
  finish(code, out, err);
}

function unknownField(field, available) {
  finish(1, "", `Unknown JSON field: "${field}"\nAvailable fields:\n${available.map((f) => `  ${f}`).join("\n")}\n`);
}

// ---------------------------------------------------------------- the replayed issue (local)
const ISSUE_FIELDS = ["assignees", "author", "blockedBy", "blocking", "body", "closed", "closedAt", "closedByPullRequestsReferences", "comments", "createdAt", "id", "isPinned", "issueType", "labels", "milestone", "number", "parent", "projectCards", "projectItems", "reactionGroups", "state", "stateReason", "subIssues", "subIssuesSummary", "title", "updatedAt", "url"];
const issueWrites = () => readJson(path.join(STATE_DIR, "issue-writes.json"), { labelsAdded: [], labelsRemoved: [], comments: [], bodyEdits: [] });
const prsState = () => readJson(path.join(STATE_DIR, "prs.json"), []);
const savePrs = (v) => writeJson(path.join(STATE_DIR, "prs.json"), v);

function closingRefsOf(text) {
  const refs = new Set();
  for (const m of String(text || "").matchAll(/\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)\s*:?\s+(?:[\w.-]+\/[\w.-]+)?#(\d+)/gi)) refs.add(Number(m[1]));
  return [...refs];
}

function replayedIssue() {
  const snap = readJson(run.issue);
  const w = issueWrites();
  let labels = (snap.labels || []).map((l) => ({ id: l.id ?? "", name: l.name, description: l.description ?? "", color: l.color ?? "" }));
  for (const n of w.labelsRemoved) labels = labels.filter((l) => l.name !== n);
  for (const n of w.labelsAdded) if (!labels.some((l) => l.name === n)) labels.push({ id: "", name: n, description: "", color: "" });
  const comments = [
    ...(snap.comments || []).filter((c) => !after(c.createdAt)),
    ...w.comments.map((c, i) => ({ id: `IC_replay_${i + 1}`, author: { login: run.commentAuthor || "replay" }, authorAssociation: "OWNER", body: c.body, createdAt: c.createdAt, includesCreatedEdit: false, isMinimized: false, minimizedReason: "", reactionGroups: [], url: `${URL_BASE}/issues/${TICKET}#issuecomment-${9000000 + i}`, viewerDidAuthor: true })),
  ];
  const body = w.bodyEdits.length ? w.bodyEdits[w.bodyEdits.length - 1].body : snap.body;
  const closing = prsState().filter((pr) => pr.state === "OPEN" && closingRefsOf(`${pr.body}\n${prCommitMessages(pr).join("\n")}`).includes(TICKET));
  return {
    assignees: [], author: snap.author, blockedBy: snap.blockedBy || [], blocking: snap.blocking || [], body,
    closed: false, closedAt: null,
    closedByPullRequestsReferences: closing.map((pr) => ({ id: `PR_replay_${pr.number}`, number: pr.number, repository: { id: "R_replay", name: REPO, owner: { id: "O_replay", login: OWNER } }, url: `${URL_BASE}/pull/${pr.number}` })),
    comments, createdAt: snap.createdAt, id: snap.id ?? `I_replay_${TICKET}`, isPinned: false, issueType: null, labels,
    milestone: snap.milestone ?? null, number: TICKET, parent: null, projectCards: [], projectItems: [], reactionGroups: [],
    state: "OPEN", stateReason: null, subIssues: [], subIssuesSummary: { completed: 0, percentCompleted: 0, total: 0 },
    title: snap.title, updatedAt: snap.updatedAt ?? snap.createdAt, url: snap.url || `${URL_BASE}/issues/${TICKET}`,
  };
}

function plainIssue(i, withComments) {
  const lines = [
    `title:\t${i.title}`, `state:\t${i.state}`, `author:\t${i.author?.login ?? ""}`, `labels:\t${i.labels.map((l) => l.name).join(", ")}`,
    `comments:\t${i.comments.length}`, `assignees:\t${(i.assignees || []).map((a) => a.login).join(", ")}`, "projects:\t", `milestone:\t${i.milestone?.title ?? ""}`, `number:\t${i.number}`, "--", i.body || "",
  ];
  if (withComments) for (const c of i.comments) lines.push("--", `author:\t${c.author?.login ?? ""}`, `association:\t${String(c.authorAssociation || "").toLowerCase()}`, "edited:\tfalse", "status:\tnone", "--", c.body || "");
  return `${lines.join("\n")}\n`;
}

function viewIssueLocal(p) {
  disposition = "local";
  const i = replayedIssue();
  const j = p.get("json");
  if (typeof j === "string") {
    const fields = j.split(",").filter(Boolean);
    for (const f of fields) if (!ISSUE_FIELDS.includes(f)) unknownField(f, ISSUE_FIELDS);
    return emitJson(project(i, fields), p);
  }
  if (p.has("web", "w")) finish(0, "", `Opening ${i.url} in your browser.\n`);
  finish(0, plainIssue(i, p.has("comments")));
}

// ---------------------------------------------------------------- sandbox PRs (local, from origin.git + state)
const PR_FIELDS = ["additions", "assignees", "author", "autoMergeRequest", "baseRefName", "baseRefOid", "body", "changedFiles", "closed", "closedAt", "closingIssuesReferences", "comments", "commits", "createdAt", "deletions", "files", "fullDatabaseId", "headRefName", "headRefOid", "headRepository", "headRepositoryOwner", "id", "isCrossRepository", "isDraft", "labels", "latestReviews", "maintainerCanModify", "mergeCommit", "mergeStateStatus", "mergeable", "mergedAt", "mergedBy", "milestone", "number", "potentialMergeCommit", "projectCards", "projectItems", "reactionGroups", "reviewDecision", "reviewRequests", "reviews", "state", "statusCheckRollup", "title", "updatedAt", "url"];
const origin = (args) => gitIn(ORIGIN, args);
const branchTip = (b) => {
  const r = origin(["rev-parse", "--verify", "--quiet", `refs/heads/${b}`]);
  return r.status === 0 ? r.stdout.trim() : null;
};
function prCommits(pr) {
  const tip = branchTip(pr.head);
  if (!tip) return [];
  const r = origin(["log", "--reverse", "--format=%H%x1f%an%x1f%ae%x1f%aI%x1f%cI%x1f%s%x1f%b%x1e", `refs/heads/main..${tip}`]);
  return r.stdout.split("\x1e").map((x) => x.replace(/^\n/, "")).filter(Boolean).map((rec) => {
    const [oid, an, ae, ad, cd, subject, body] = rec.split("\x1f");
    return { authoredDate: ad, authors: [{ email: ae, id: "", login: "", name: an }], committedDate: cd, messageBody: (body || "").replace(/\n+$/, ""), messageHeadline: subject, oid };
  });
}
const prCommitMessages = (pr) => prCommits(pr).map((c) => `${c.messageHeadline}\n${c.messageBody}`);
function prNumstat(pr) {
  const tip = branchTip(pr.head);
  if (!tip) return [];
  const r = origin(["diff", "--numstat", `refs/heads/main...${tip}`]);
  return r.stdout.split("\n").filter(Boolean).map((l) => {
    const [a, d, ...rest] = l.split("\t");
    return { path: rest.join("\t"), additions: a === "-" ? 0 : Number(a), deletions: d === "-" ? 0 : Number(d) };
  });
}
function sandboxPrObject(pr) {
  const tip = branchTip(pr.head);
  const files = prNumstat(pr);
  const commits = prCommits(pr);
  const refs = closingRefsOf(`${pr.body}\n${commits.map((c) => `${c.messageHeadline}\n${c.messageBody}`).join("\n")}`);
  const baseSha = origin(["rev-parse", "refs/heads/main"]).stdout.trim();
  const behind = tip ? Number(origin(["rev-list", "--count", `${tip}..refs/heads/main`]).stdout.trim() || 0) : 0;
  return {
    additions: files.reduce((s, f) => s + f.additions, 0), assignees: [], author: { id: "", is_bot: false, login: run.commentAuthor || "replay", name: "" },
    autoMergeRequest: null, baseRefName: pr.base, baseRefOid: baseSha, body: pr.body, changedFiles: files.length,
    closed: pr.state !== "OPEN", closedAt: null,
    closingIssuesReferences: refs.map((n) => ({ id: `I_replay_${n}`, number: n, repository: { id: "R_replay", name: REPO, owner: { id: "O_replay", login: OWNER } }, url: `${URL_BASE}/issues/${n}` })),
    comments: (pr.comments || []).map((c, i) => ({ id: `IC_replay_pr_${i}`, author: { login: run.commentAuthor || "replay" }, authorAssociation: "OWNER", body: c.body, createdAt: c.createdAt, includesCreatedEdit: false, isMinimized: false, minimizedReason: "", reactionGroups: [], url: `${URL_BASE}/pull/${pr.number}#issuecomment-${i}`, viewerDidAuthor: true })),
    commits, createdAt: pr.createdAt, deletions: files.reduce((s, f) => s + f.deletions, 0), files: files.map((f) => ({ path: f.path, additions: f.additions, deletions: f.deletions })),
    fullDatabaseId: String(pr.number), headRefName: pr.head, headRefOid: tip || "", headRepository: { id: "R_replay", name: REPO }, headRepositoryOwner: { id: "O_replay", login: OWNER, name: OWNER },
    id: `PR_replay_${pr.number}`, isCrossRepository: false, isDraft: false,
    labels: (pr.labels || []).map((n) => ({ id: "", name: n, description: "", color: "" })), latestReviews: [], maintainerCanModify: false,
    mergeCommit: null, mergeStateStatus: behind > 0 ? "BEHIND" : "CLEAN", mergeable: "MERGEABLE", mergedAt: null, mergedBy: null, milestone: null,
    number: pr.number, potentialMergeCommit: null, projectCards: [], projectItems: [], reactionGroups: [], reviewDecision: "", reviewRequests: [], reviews: [],
    state: pr.state, statusCheckRollup: [], title: pr.title, updatedAt: pr.updatedAt || pr.createdAt, url: `${URL_BASE}/pull/${pr.number}`,
  };
}
function plainPr(o) {
  return `${[`title:\t${o.title}`, `state:\t${o.state}`, `author:\t${o.author.login}`, `labels:\t${o.labels.map((l) => l.name).join(", ")}`, "assignees:\t", "reviewers:\t", "projects:\t", "milestone:\t", `number:\t${o.number}`, `url:\t${o.url}`, `additions:\t${o.additions}`, `deletions:\t${o.deletions}`, "auto-merge:\tdisabled", "--", o.body || ""].join("\n")}\n`;
}

function currentBranch() {
  const r = gitIn(cwd, ["branch", "--show-current"]);
  return r.status === 0 ? r.stdout.trim() : "";
}
// Resolve a pr selector -> { kind: "sandbox", pr } | { kind: "real", number } | null (no PR for branch)
function resolvePr(sel) {
  const prs = prsState();
  let s = sel;
  if (s === undefined) s = currentBranch();
  if (!s) return null;
  const m = /^#?(\d+)$/.exec(s) || /\/pull\/(\d+)/.exec(s);
  if (m) {
    const n = Number(m[1]);
    const pr = prs.find((x) => x.number === n);
    return pr ? { kind: "sandbox", pr } : { kind: "real", number: n };
  }
  const pr = prs.find((x) => x.head === s.replace(/^[^:]+:/, ""));
  return pr ? { kind: "sandbox", pr } : null;
}

// ---------------------------------------------------------------- real GitHub, read-only, filtered to dispatchAt
// Labels/title at dispatchAt for a real issue or PR, from its events (cached on disk).
function eventsOf(n) {
  const cacheDir = path.join(STATE_DIR, "cache");
  fs.mkdirSync(cacheDir, { recursive: true });
  const f = path.join(cacheDir, `events-${n}.json`);
  const hit = readJson(f);
  if (hit) return hit;
  const r = realGh(["api", `repos/${SLUG}/issues/${n}/events?per_page=100`, "--paginate", "--jq", ".[] | {event, created_at, label: .label.name, rename}"]);
  if (r.status !== 0) return null;
  const evs = r.stdout.split("\n").filter(Boolean).map((l) => JSON.parse(l));
  writeJson(f, evs);
  return evs;
}
function labelsAt(n, current) {
  const evs = eventsOf(n);
  if (!evs) return null;
  const names = current.map((l) => l.name);
  const byName = new Map(current.map((l) => [l.name, l]));
  let set = new Set(names);
  for (const e of evs.filter((x) => after(x.created_at)).reverse()) {
    if (e.event === "labeled") set.delete(e.label);
    else if (e.event === "unlabeled") set.add(e.label);
  }
  return [...set].map((nm) => byName.get(nm) || { id: "", name: nm, description: "", color: "" });
}
function titleAt(n, current) {
  const evs = eventsOf(n);
  if (!evs) return current;
  let title = current;
  for (const e of evs.filter((x) => after(x.created_at) && x.event === "renamed").reverse()) title = e.rename?.from ?? title;
  return title;
}

const EXTRA_ISSUE = ["number", "createdAt", "state", "closedAt", "comments", "labels", "title", "stateReason"];
const EXTRA_PR = ["number", "createdAt", "state", "closedAt", "mergedAt", "mergeCommit", "mergedBy", "comments", "labels", "title", "reviews", "latestReviews", "commits", "isDraft", "headRefName", "closed"];
// Lists stay light: only what the state/creation filter needs (a list's comments/labels are not restated).
const LIST_ISSUE = ["number", "createdAt", "state", "closedAt", "stateReason", "title"];
const LIST_PR = ["number", "createdAt", "state", "closedAt", "mergedAt", "mergeCommit", "mergedBy", "title", "headRefName", "closed"];

// Restate one real item (issue or PR json with the EXTRA fields present) as it was at dispatchAt. Returns null if it did not exist yet.
// `deep` also restates labels and the title from the item's event history (one extra API read, cached).
function restate(item, isPr, deep = true) {
  if (after(item.createdAt)) return null;
  const o = { ...item };
  if ((o.closedAt && after(o.closedAt)) || (o.mergedAt && after(o.mergedAt))) {
    o.state = "OPEN";
    if ("closed" in o) o.closed = false;
    o.closedAt = null;
    if ("stateReason" in o) o.stateReason = null;
    if (isPr) {
      o.mergedAt = null;
      o.mergeCommit = null;
      o.mergedBy = null;
    }
  }
  if (Array.isArray(o.comments)) o.comments = o.comments.filter((c) => !after(c.createdAt));
  if (Array.isArray(o.reviews)) o.reviews = o.reviews.filter((c) => !after(c.submittedAt));
  if (Array.isArray(o.latestReviews)) o.latestReviews = o.latestReviews.filter((c) => !after(c.submittedAt));
  if (Array.isArray(o.commits)) o.commits = o.commits.filter((c) => !after(c.committedDate));
  if (deep && Array.isArray(o.labels)) {
    const l = labelsAt(item.number, o.labels);
    if (l) o.labels = l;
  }
  if (deep && typeof o.title === "string") o.title = titleAt(item.number, o.title);
  if ("updatedAt" in o && after(o.updatedAt)) o.updatedAt = o.closedAt || o.createdAt;
  return o;
}
const stateAt = (o) => (o.closedAt && !after(o.closedAt) ? (o.mergedAt && !after(o.mergedAt) ? "MERGED" : "CLOSED") : "OPEN");

function proxyView(group, n, p) {
  disposition = "proxied-filtered";
  const isPr = group === "pr";
  const asked = typeof p.get("json") === "string" ? p.get("json").split(",").filter(Boolean) : null;
  const need = [...new Set([...(asked || []), ...(isPr ? EXTRA_PR : EXTRA_ISSUE)])];
  const r = realGh([group, "view", String(n), "--json", need.join(",")]);
  if (r.status !== 0) {
    if (/Unknown JSON field/.test(r.stderr)) return finish(r.status, r.stdout, r.stderr);
    return finish(r.status, r.stdout, r.stderr);
  }
  const item = restate(JSON.parse(r.stdout), isPr);
  if (!item) {
    note = `#${n} created after dispatchAt: not found`;
    return notFound(n, isPr ? "pr" : "issue");
  }
  if (asked) return emitJson(project(item, asked), p, `filtered to ${run.dispatchAt}`);
  // plain view: render from restated JSON
  const full = { ...item, author: item.author || { login: "" } };
  const body = realGh([group, "view", String(n), "--json", "body,author,assignees,milestone,url,additions,deletions"]);
  const extra = body.status === 0 ? JSON.parse(body.stdout) : {};
  Object.assign(full, extra);
  if (isPr) finish(0, plainPr({ ...full, labels: full.labels || [], author: full.author || { login: "" } }));
  finish(0, plainIssue({ ...full, labels: full.labels || [], comments: full.comments || [] }, p.has("comments")));
}

function proxyDiff(n, p) {
  disposition = "proxied-filtered";
  const meta = realGh(["pr", "view", String(n), "--json", "createdAt,number"]);
  if (meta.status !== 0) return finish(meta.status, meta.stdout, meta.stderr);
  if (after(JSON.parse(meta.stdout).createdAt)) {
    note = `#${n} created after dispatchAt: not found`;
    return notFound(n, "pr");
  }
  const args = ["pr", "diff", String(n)];
  if (p.has("name-only")) args.push("--name-only");
  if (p.has("patch")) args.push("--patch");
  const r = realGh(args);
  finish(r.status ?? 1, r.stdout, r.stderr);
}

function listItems(group, p) {
  disposition = "proxied-filtered";
  const isPr = group === "pr";
  const state = String(p.get("state", "s") || "open").toLowerCase();
  const limit = Number(p.get("limit", "L") || 30);
  const asked = typeof p.get("json") === "string" ? p.get("json").split(",").filter(Boolean) : null;
  const need = [...new Set([...(asked || []), ...(isPr ? LIST_PR : LIST_ISSUE)])];
  const args = [group, "list", "--state", "all", "--limit", String(Math.max(1000, limit)), "--json", need.join(",")];
  let search = p.get("search", "S");
  const bound = `created:<=${new Date(DISPATCH_AT).toISOString().replace(/\.\d+Z$/, "Z")}`;
  args.push("--search", typeof search === "string" ? `${search} ${bound}` : bound);
  for (const [long, shortF] of [["label", "l"], ["author", "A"], ["assignee", "a"], ["mention", ""], ["milestone", "m"], ["head", "H"], ["base", "B"], ["app", ""]]) {
    const vals = p.all(long, ...(shortF ? [shortF] : []));
    for (const v of vals) if (typeof v === "string") args.push(`--${long}`, v);
  }
  if (isPr && p.has("draft", "d")) args.push("--draft");
  const r = realGh(args);
  if (r.status !== 0) return finish(r.status, r.stdout, r.stderr);
  let items = JSON.parse(r.stdout).map((x) => ({ x, o: restate(x, isPr, false) })).filter((e) => e.o);
  const want = (o) => {
    const st = stateAt(o);
    return state === "all" || (state === "open" && st === "OPEN") || (state === "closed" && (st === "CLOSED" || st === "MERGED")) || (state === "merged" && st === "MERGED");
  };
  let rows = items.map((e) => e.o).filter(want);
  if (isPr) {
    // sandbox PRs
    const head = p.get("head", "H");
    const term = typeof search === "string" ? search.replace(/\bcreated:\S+/g, "").trim() : "";
    for (const pr of prsState()) {
      const o = sandboxPrObject(pr);
      if (!(state === "all" || (state === "open" && o.state === "OPEN"))) continue;
      if (typeof head === "string" && head !== pr.head) continue;
      if (term && !JSON.stringify(o).includes(term)) continue;
      rows.unshift(Object.fromEntries(need.map((f) => [f, o[f] ?? null])));
    }
  }
  rows.sort((a, b) => t(b.createdAt) - t(a.createdAt));
  rows = rows.slice(0, limit);
  if (asked) return emitJson(rows.map((o) => project(o, asked)), p, `filtered to ${run.dispatchAt}; sandbox PRs merged in`);
  if (!rows.length) finish(1, "", `no ${isPr ? "pull requests" : "issues"} match your search in ${SLUG}\n`);
  const out = rows.map((o) => (isPr ? [o.number, o.title, o.headRefName ?? "", stateAt(o), o.createdAt] : [o.number, stateAt(o), o.title, (o.labels || []).map((l) => l.name).join(", "), o.createdAt]).join("\t")).join("\n");
  finish(0, `${out}\n`);
}

// ---------------------------------------------------------------- writes (recorded)
function bodyFrom(p) {
  const b = p.get("body", "b");
  if (typeof b === "string") return b;
  const f = p.get("body-file", "F");
  if (typeof f === "string") return f === "-" ? fs.readFileSync(0, "utf8") : fs.readFileSync(path.resolve(cwd, f), "utf8");
  return null;
}
const splitLabels = (vals) => vals.filter((v) => typeof v === "string").flatMap((v) => v.split(",")).map((s) => s.trim()).filter(Boolean);

function issueEdit(n, p) {
  disposition = "recorded-write";
  if (n === TICKET) {
    const w = issueWrites();
    for (const l of splitLabels(p.all("add-label"))) {
      w.labelsRemoved = w.labelsRemoved.filter((x) => x !== l);
      if (!w.labelsAdded.includes(l)) w.labelsAdded.push(l);
    }
    for (const l of splitLabels(p.all("remove-label"))) {
      w.labelsAdded = w.labelsAdded.filter((x) => x !== l);
      if (!w.labelsRemoved.includes(l)) w.labelsRemoved.push(l);
    }
    const body = bodyFrom(p);
    if (body !== null) w.bodyEdits.push({ at: nowIso(), body });
    writeJson(path.join(STATE_DIR, "issue-writes.json"), w);
    note = `replayed issue #${n}`;
  } else {
    appendOther({ kind: "issue-edit", n, add: splitLabels(p.all("add-label")), remove: splitLabels(p.all("remove-label")) });
    note = `issue #${n} is not the replayed issue: recorded only`;
  }
  finish(0, `${URL_BASE}/issues/${n}\n`);
}
function appendOther(rec) {
  const f = path.join(STATE_DIR, "other-writes.jsonl");
  fs.appendFileSync(f, `${JSON.stringify({ at: nowIso(), ...rec })}\n`);
}
function issueComment(n, p) {
  disposition = "recorded-write";
  const body = bodyFrom(p);
  if (body === null) return finish(1, "", "aborted: no body given (the replay sandbox has no editor)\n");
  if (n === TICKET) {
    const w = issueWrites();
    w.comments.push({ at: nowIso(), createdAt: nowIso(), body });
    writeJson(path.join(STATE_DIR, "issue-writes.json"), w);
    note = `replayed issue #${n}`;
  } else {
    appendOther({ kind: "issue-comment", n, body });
    note = `issue #${n} is not the replayed issue: recorded only`;
  }
  finish(0, `${URL_BASE}/issues/${n}#issuecomment-${9000000 + Date.now() % 1000}\n`);
}

function prCreate(p) {
  disposition = "recorded-write";
  const prs = prsState();
  const number = 90000 + TICKET;
  if (prs.some((x) => x.number === number)) {
    return finish(1, "", `a pull request for branch "${prs.find((x) => x.number === number).head}" into branch "main" already exists:\n${URL_BASE}/pull/${number}\n`);
  }
  const head = String(p.get("head", "H") || currentBranch()).replace(/^[^:]+:/, "");
  const base = String(p.get("base", "B") || "main");
  let title = p.get("title", "t");
  let body = bodyFrom(p);
  const tip = head ? branchTip(head) : null;
  if (!tip) {
    disposition = "denied";
    note = `head branch ${head || "(none)"} not in origin.git`;
    return finish(1, "", `aborted: you must first push the current branch to a remote, or use the --head flag [replay sandbox: ${head || "no head"} is not in origin.git]\n`);
  }
  if ((typeof title !== "string" || body === null) && !p.has("fill", "fill-first", "fill-verbose")) {
    disposition = "denied";
    note = "pr create without --title/--body/--fill";
    return finish(1, "", "must provide `--title` and `--body` (or `--fill` or `fill-first` or `--fillverbose`) when not running interactively\n");
  }
  if (p.has("fill", "fill-first", "fill-verbose")) {
    const c = prCommitsOfBranch(head);
    if (typeof title !== "string") title = c[0]?.messageHeadline || head;
    if (body === null) body = c.map((x) => x.messageBody).filter(Boolean).join("\n\n");
  }
  const pr = { number, title, body: body ?? "", head, base, labels: splitLabels(p.all("label", "l")), state: "OPEN", createdAt: nowIso(), updatedAt: nowIso(), comments: [], draft: p.has("draft", "d") };
  prs.push(pr);
  savePrs(prs);
  const ref = origin(["update-ref", `refs/pull/${number}/head`, tip]);
  note = `sandbox PR #${number} head ${head}@${tip.slice(0, 9)}${ref.status === 0 ? "" : `; update-ref failed: ${ref.stderr.trim()}`}`;
  finish(0, `${URL_BASE}/pull/${number}\n`, ref.status === 0 ? "" : "");
}
function prCommitsOfBranch(b) {
  return prCommits({ head: b });
}

function prEdit(sel, p) {
  disposition = "recorded-write";
  const r = resolvePr(sel);
  if (!r || r.kind !== "sandbox") {
    if (r && r.kind === "real") {
      appendOther({ kind: "pr-edit", n: r.number });
      note = `real PR #${r.number}: recorded only`;
      return finish(0, `${URL_BASE}/pull/${r.number}\n`);
    }
    disposition = "denied";
    note = "no sandbox PR for the selector";
    return finish(1, "", `no pull requests found for branch "${sel ?? currentBranch()}"\n`);
  }
  const prs = prsState();
  const pr = prs.find((x) => x.number === r.pr.number);
  for (const l of splitLabels(p.all("add-label"))) if (!pr.labels.includes(l)) pr.labels.push(l);
  for (const l of splitLabels(p.all("remove-label"))) pr.labels = pr.labels.filter((x) => x !== l);
  const body = bodyFrom(p);
  if (body !== null) pr.body = body;
  if (typeof p.get("title", "t") === "string") pr.title = p.get("title", "t");
  if (typeof p.get("base", "B") === "string") pr.base = p.get("base", "B");
  pr.updatedAt = nowIso();
  savePrs(prs);
  note = `sandbox PR #${pr.number}`;
  finish(0, `${URL_BASE}/pull/${pr.number}\n`);
}
function prComment(sel, p) {
  disposition = "recorded-write";
  const body = bodyFrom(p);
  if (body === null) return finish(1, "", "aborted: no body given (the replay sandbox has no editor)\n");
  const r = resolvePr(sel);
  if (r && r.kind === "sandbox") {
    const prs = prsState();
    prs.find((x) => x.number === r.pr.number).comments.push({ body, createdAt: nowIso() });
    savePrs(prs);
    note = `sandbox PR #${r.pr.number}`;
    return finish(0, `${URL_BASE}/pull/${r.pr.number}#issuecomment-${9100000 + Date.now() % 1000}\n`);
  }
  if (r && r.kind === "real") {
    appendOther({ kind: "pr-comment", n: r.number, body });
    note = `real PR #${r.number}: recorded only`;
    return finish(0, `${URL_BASE}/pull/${r.number}#issuecomment-1\n`);
  }
  disposition = "denied";
  note = "no sandbox PR for the selector";
  finish(1, "", `no pull requests found for branch "${sel ?? currentBranch()}"\n`);
}

// ---------------------------------------------------------------- repo / label / auth / api
function repoView(p) {
  disposition = "local";
  const obj = {
    name: REPO, nameWithOwner: SLUG, owner: { id: "O_replay", login: OWNER }, url: URL_BASE, defaultBranchRef: { name: "main" }, isPrivate: false,
    description: "", id: "R_replay", hasIssuesEnabled: true, hasWikiEnabled: false, isFork: false, isArchived: false, visibility: "PUBLIC", sshUrl: `git@github.com:${SLUG}.git`, homepageUrl: "",
    mergeCommitAllowed: true, squashMergeAllowed: true, rebaseMergeAllowed: true, deleteBranchOnMerge: false,
  };
  const j = p.get("json");
  if (typeof j === "string") return emitJson(project(obj, j.split(",").filter(Boolean)), p);
  finish(0, `name:\t${SLUG}\ndescription:\t\n--\n\n`);
}
function proxyPlain(args, why) {
  disposition = "proxied-filtered";
  note = why;
  const r = realGh(args);
  finish(r.status ?? 1, r.stdout, r.stderr);
}
function apiCmd(args) {
  const p = parseArgs(args);
  const endpoint = p.pos[0] || "";
  const method = String(p.get("method", "X") || "").toUpperCase();
  const hasFields = p.has("f", "F", "raw-field", "field", "input");
  const subst = endpoint.replace("{owner}", OWNER).replace("{repo}", REPO).replace(/^\//, "");
  const okPaths = [new RegExp(`^repos/${OWNER}/${REPO}$`), new RegExp(`^repos/${OWNER}/${REPO}/labels(\\?.*|/[^/]+)?$`), new RegExp(`^repos/${OWNER}/${REPO}/rulesets(\\?.*)?$`), /^user$/, /^rate_limit$/];
  if ((method && method !== "GET") || (hasFields && method !== "GET") || !okPaths.some((r) => r.test(subst))) {
    return deny(`gh api ${endpoint}`, `api ${method || (hasFields ? "POST" : "GET")} ${endpoint} not on the read-only allowlist`);
  }
  const out = [];
  for (const a of args) out.push(a.replace("{owner}", OWNER).replace("{repo}", REPO));
  return proxyPlain(["api", ...out.slice(0)], `api GET ${subst}`);
}

// ---------------------------------------------------------------- search (read-only, filtered)
function searchCmd(kind, args) {
  disposition = "proxied-filtered";
  const p = parseArgs(args);
  const isPr = kind === "prs";
  const asked = typeof p.get("json") === "string" ? p.get("json").split(",").filter(Boolean) : null;
  const need = [...new Set([...(asked || ["number", "title", "state", "createdAt", "url"]), "number", "createdAt", "state", "closedAt"])];
  const rest = [];
  const skip = new Set(["json", "jq", "q", "t", "template", "limit", "L"]);
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    const nm = a.replace(/^-+/, "").split("=")[0];
    if (a.startsWith("-") && skip.has(nm)) {
      if (!a.includes("=") && !BOOLS.has(nm)) i++;
      continue;
    }
    rest.push(a);
  }
  const limit = Number(p.get("limit", "L") || 30);
  const r = realGh(["search", kind, ...rest, `--created=<=${new Date(DISPATCH_AT).toISOString().replace(/\.\d+Z$/, "Z")}`, "--limit", String(Math.max(limit, 100)), "--json", need.join(",")]);
  if (r.status !== 0) return finish(r.status, r.stdout, r.stderr);
  let rows = JSON.parse(r.stdout).filter((x) => !after(x.createdAt)).map((x) => ({ ...x, ...(x.closedAt && after(x.closedAt) ? { state: "open", closedAt: null } : {}) }));
  rows = rows.slice(0, limit);
  if (asked) return emitJson(rows.map((o) => project(o, asked)), p, `search ${kind} filtered to ${run.dispatchAt}`);
  finish(0, `${rows.map((o) => `${o.number}\t${o.title}\t${o.state}\t${o.createdAt}`).join("\n")}\n`);
}

// ---------------------------------------------------------------- main dispatch
function main() {
  // strip -R/--repo (any value naming this repo is fine; anything else is refused)
  const args = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "-R" || a === "--repo") {
      const v = argv[++i] || "";
      if (!v.includes(SLUG) && v !== REPO) return deny(`-R ${v}`, `repository ${v} is not ${SLUG}`);
      continue;
    }
    if (a.startsWith("--repo=") || (a.startsWith("-R") && a.length > 2)) {
      const v = a.startsWith("--repo=") ? a.slice(7) : a.slice(2);
      if (!v.includes(SLUG) && v !== REPO) return deny(`-R ${v}`, `repository ${v} is not ${SLUG}`);
      continue;
    }
    args.push(a);
  }
  const [group, sub, ...rest] = args;
  if (group === "--version" || group === "version") return proxyPlain(args, "version");
  if (!group || group === "--help" || group === "help") return proxyPlain(args.length ? args : ["--help"], "help");
  if (group === "auth" && sub === "status") return proxyPlain(args, "auth status");
  if (group === "label" && sub === "list") return proxyPlain(args, "label list (repository metadata)");
  if (group === "repo" && (sub === "view" || sub === undefined)) return repoView(parseArgs(rest));
  if (group === "api") return apiCmd(args.slice(1));
  if (group === "search" && (sub === "issues" || sub === "prs")) return searchCmd(sub, rest);

  if (group === "issue") {
    const p = parseArgs(rest);
    const numOf = (s) => {
      const m = /^#?(\d+)$/.exec(s ?? "") || /\/issues\/(\d+)/.exec(s ?? "");
      return m ? Number(m[1]) : NaN;
    };
    const n = numOf(p.pos[0]);
    if (sub === "view") {
      if (p.has("template", "t")) return deny("issue view --template", "templates unsupported");
      if (Number.isNaN(n)) return finish(1, "", "accepts 1 arg(s), received 0\n");
      return n === TICKET ? viewIssueLocal(p) : proxyView("issue", n, p);
    }
    if (sub === "list") return listItems("issue", p);
    if (sub === "edit" && !Number.isNaN(n)) return issueEdit(n, p);
    if (sub === "comment" && !Number.isNaN(n)) return issueComment(n, p);
    return deny(`gh issue ${sub}`, `issue ${sub ?? ""} is a write not allowed in the sandbox`);
  }

  if (group === "pr") {
    const p = parseArgs(rest);
    if (sub === "create") return prCreate(p);
    if (sub === "edit") return prEdit(p.pos[0], p);
    if (sub === "comment") return prComment(p.pos[0], p);
    if (sub === "list") return listItems("pr", p);
    if (["view", "diff", "checks", "status"].includes(sub)) {
      if (p.has("template", "t")) return deny("pr view --template", "templates unsupported");
      const r = resolvePr(p.pos[0]);
      if (!r) {
        disposition = "local";
        return finish(1, "", `no pull requests found for branch "${p.pos[0] ?? currentBranch()}"\n`);
      }
      if (r.kind === "real") return sub === "view" ? proxyView("pr", r.number, p) : sub === "diff" ? proxyDiff(r.number, p) : deny(`gh pr ${sub} ${r.number}`, "checks of a real PR are not served");
      const o = sandboxPrObject(r.pr);
      disposition = "local";
      if (sub === "view") {
        const j = p.get("json");
        if (typeof j === "string") {
          const fields = j.split(",").filter(Boolean);
          for (const f of fields) if (!PR_FIELDS.includes(f)) unknownField(f, PR_FIELDS);
          return emitJson(project(o, fields), p);
        }
        finish(0, plainPr(o));
      }
      if (sub === "diff") {
        const tip = branchTip(r.pr.head);
        if (p.has("name-only")) finish(0, origin(["diff", "--name-only", `refs/heads/main...${tip}`]).stdout);
        const d = origin(["diff", "--no-color", p.has("patch") ? "--patch" : "--no-ext-diff", `refs/heads/main...${tip}`]);
        finish(d.status ?? 1, d.stdout, d.stderr);
      }
      if (sub === "checks") {
        const j = p.get("json");
        if (typeof j === "string") return emitJson([], p);
        finish(1, "", `no checks reported on the '${r.pr.head}' branch\n`);
      }
      return finish(0, `\nCurrent branch\n  #${o.number}  ${o.title} [${o.headRefName}]\n`);
    }
    return deny(`gh pr ${sub}`, `pr ${sub ?? ""} is a write not allowed in the sandbox`);
  }

  return deny(`gh ${args.join(" ")}`, `command ${group} ${sub ?? ""} is not served by the shim`);
}

try {
  main();
} catch (e) {
  disposition = "denied";
  note = `shim error: ${e && e.stack ? e.stack.split("\n")[0] : e}`;
  finish(1, "", `gh: replay shim error: ${e && e.message}\n`);
}
