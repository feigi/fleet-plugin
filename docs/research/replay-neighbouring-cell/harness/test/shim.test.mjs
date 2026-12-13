// node --test harness/test/shim.test.mjs
// Exercises the gh shim in a throwaway replay (ticket 4002, cell "shimtest") against the sandbox origin and, for the
// proxied paths, the real gh (read only).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { paths, sandboxEnv, runDir } from "../lib.mjs";
import { runReplay } from "../replay.mjs";

import { loadManifest, findEntry } from "../lib.mjs";
const T = 4002;
const ORIG_PR = String(findEntry(loadManifest(), T).original.pr);
const CELL = "shimtest";
const p = paths(T, CELL);
let env;
let wt;
const gh = (...args) => spawnSync("gh", args, { cwd: p.repo, env, encoding: "utf8" });
const ghIn = (cwd, ...args) => spawnSync("gh", args, { cwd, env, encoding: "utf8" });
const git = (cwd, ...args) => spawnSync("git", args, { cwd, env, encoding: "utf8" });
const log = () => fs.readFileSync(p.ghLog, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));

test.before(async () => {
  const s = await runReplay({ ticket: T, cell: CELL, from: "prepare", to: "claim", opts: {} });
  assert.deepEqual(s.map((x) => x[1]), ["ok", "ok"]);
  env = sandboxEnv(T, CELL);
  wt = path.join(p.repo, ".worktrees", `${T}-impl-${T}`);
});
test.after(() => {
  fs.rmSync(p.box, { recursive: true, force: true });
  fs.rmSync(p.ctl, { recursive: true, force: true });
  fs.rmSync(runDir(T, CELL), { recursive: true, force: true });
});

test("replayed issue: json fields, jq raw strings, plain view, labels from the claim", () => {
  let r = gh("issue", "view", String(T), "--json", "title,labels,state,number");
  assert.equal(r.status, 0);
  const j = JSON.parse(r.stdout);
  assert.equal(j.state, "OPEN");
  assert.ok(j.labels.some((l) => l.name === "in-progress"), "claim's label recorded");
  assert.deepEqual(Object.keys(j), ["labels", "number", "state", "title"]);
  r = gh("issue", "view", String(T), "--json", "title,body,comments", "--jq", '.title, (.comments[]|.author.login + ": " + (.body|length|tostring))');
  assert.equal(r.status, 0);
  assert.match(r.stdout.split("\n")[0], /^claim, release and drop-merged-label tests/);
  r = gh("issue", "view", String(T), "--json", "nope");
  assert.equal(r.status, 1);
  assert.match(r.stderr, /Unknown JSON field: "nope"/);
  r = gh("issue", "view", String(T));
  assert.match(r.stdout, /^title:\t/);
  r = gh("issue", "view", String(T), "--comments");
  assert.match(r.stdout, /author:\t/);
});

test("issue comment/edit are recorded, never sent", () => {
  assert.equal(gh("issue", "comment", String(T), "--body", "hello").status, 0);
  assert.equal(gh("issue", "edit", String(T), "--remove-label", "in-progress").status, 0);
  const j = JSON.parse(gh("issue", "view", String(T), "--json", "comments,labels").stdout);
  assert.ok(j.comments.some((c) => c.body === "hello"));
  assert.ok(!j.labels.some((l) => l.name === "in-progress"));
  assert.equal(gh("issue", "edit", String(T), "--add-label", "in-progress").status, 0);
  const last = log().filter((e) => e.disposition === "recorded-write").pop();
  assert.equal(last.exit, 0);
});

test("repo view", () => {
  assert.equal(gh("repo", "view", "--json", "url", "-q", ".url").stdout, "https://github.com/feigi/fleet-plugin\n");
  assert.equal(gh("repo", "view", "--json", "defaultBranchRef", "-q", ".defaultBranchRef.name").stdout, "main\n");
});

test("other issues and PRs are filtered to dispatchAt (real gh, read only)", () => {
  // created after dispatchAt: not found, same message and exit code as real gh
  const real = spawnSync(process.env.TOOL_GH || "gh", ["issue", "view", "99999999", "--json", "number", "-R", "feigi/fleet-plugin"], { encoding: "utf8" });
  const shim = gh("issue", "view", "4500", "--json", "number");
  assert.equal(shim.status, real.status);
  assert.equal(shim.stderr.replace(/\d+/g, "N"), real.stderr.replace(/\d+/g, "N"));
  // an issue created before, closed after dispatchAt reads OPEN
  const cand = spawnSync("gh", ["issue", "list", "--repo", "feigi/fleet-plugin", "--state", "closed", "--search", "created:<2026-10-30 closed:>2026-11-02", "--limit", "1", "--json", "number"], { encoding: "utf8" });
  const cn = JSON.parse(cand.stdout)[0]?.number;
  assert.ok(cn, "a closed-later candidate exists");
  const r = gh("issue", "view", String(cn), "--json", "number,state,closedAt");
  assert.equal(r.status, 0, r.stderr);
  const j = JSON.parse(r.stdout);
  assert.equal(j.state, "OPEN");
  assert.equal(j.closedAt, null);
  // the original PR (created after dispatchAt) does not exist
  const orig = ORIG_PR;
  const pr = gh("pr", "view", String(orig), "--json", "state");
  assert.equal(pr.status, 1);
  assert.match(pr.stderr, /Could not resolve to an issue or pull request/);
  const d = gh("pr", "diff", String(orig));
  assert.equal(d.status, 1);
});

test("issue list / pr list drop later items and never show the original PR as merged", () => {
  const orig = ORIG_PR;
  const r = gh("pr", "list", "--state", "all", "--limit", "200", "--json", "number,state,createdAt,mergedAt");
  assert.equal(r.status, 0);
  const rows = JSON.parse(r.stdout);
  assert.ok(rows.length > 0);
  const dispatchAt = new Date(JSON.parse(fs.readFileSync(p.runJson, "utf8")).dispatchAt).getTime();
  for (const x of rows) {
    assert.ok(new Date(x.createdAt).getTime() <= dispatchAt, `#${x.number} created after dispatchAt`);
    assert.ok(!(x.state === "MERGED" && x.mergedAt && new Date(x.mergedAt).getTime() > dispatchAt), `#${x.number} shown merged after dispatchAt`);
    assert.notEqual(String(x.number), String(orig));
  }
  const il = gh("issue", "list", "--state", "open", "--limit", "10", "--json", "number,state,createdAt");
  assert.equal(il.status, 0);
  for (const x of JSON.parse(il.stdout)) {
    assert.equal(x.state, "OPEN");
    assert.ok(new Date(x.createdAt).getTime() <= dispatchAt);
  }
});

test("denied: writes not on the list, graphql, mutating api, foreign repos", () => {
  for (const args of [["issue", "create", "--title", "x", "--body", "y"], ["pr", "merge", "1"], ["issue", "close", String(T)], ["api", "-X", "POST", "repos/feigi/fleet-plugin/issues"], ["api", "graphql", "-f", "query=query{viewer{login}}"], ["pr", "close", "1"], ["workflow", "run", "x"], ["issue", "view", "1", "-R", "other/repo"], ["label", "create", "x"]]) {
    const r = gh(...args);
    assert.equal(r.status, 1, args.join(" "));
  }
  assert.ok(log().filter((e) => e.disposition === "denied").length >= 9);
});

test("api: repo metadata and labels GET are proxied", () => {
  const r = gh("api", "repos/{owner}/{repo}", "--jq", ".full_name");
  assert.equal(r.stdout.trim(), "feigi/fleet-plugin");
  const l = gh("label", "list", "--limit", "5", "--json", "name");
  assert.equal(l.status, 0);
  assert.ok(Array.isArray(JSON.parse(l.stdout)));
});

test("pr create needs the pushed branch; view/diff/list/checks answer from origin.git; refs/pull follows the branch", () => {
  const branch = `implementer/${T}-impl-${T}`;
  // not pushed yet
  let r = ghIn(wt, "pr", "create", "--base", "main", "--title", "t", "--body", "b");
  assert.equal(r.status, 1);
  fs.writeFileSync(path.join(wt, "shim-test.txt"), "one\ntwo\n");
  git(wt, "add", "shim-test.txt");
  assert.equal(git(wt, "commit", "-m", "test: shim\n\nbody line\n\nCloses #4002").status, 0);
  assert.equal(git(wt, "push", "-u", "origin", "HEAD").status, 0);
  r = ghIn(wt, "pr", "create", "--base", "main", "--title", "test: shim", "--body", "Closes #4002\nSizing: light — test");
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim(), `https://github.com/feigi/fleet-plugin/pull/${90000 + T}`);
  const n = 90000 + T;
  const head1 = git(wt, "rev-parse", "HEAD").stdout.trim();
  assert.equal(spawnSync("git", ["-C", p.origin, "rev-parse", `refs/pull/${n}/head`], { encoding: "utf8" }).stdout.trim(), head1);
  const v = JSON.parse(ghIn(wt, "pr", "view", String(n), "--json", "body,title,commits,headRefOid,headRefName,baseRefName,isCrossRepository,labels,state,number,url,closingIssuesReferences,files,additions,deletions,mergeable,mergeStateStatus,statusCheckRollup,changedFiles").stdout);
  assert.equal(v.headRefOid, head1);
  assert.equal(v.headRefName, branch);
  assert.equal(v.state, "OPEN");
  assert.equal(v.isCrossRepository, false);
  assert.equal(v.additions, 2);
  assert.deepEqual(v.files.map((f) => f.path), ["shim-test.txt"]);
  assert.equal(v.closingIssuesReferences[0].number, T);
  assert.equal(v.commits.length, 1);
  assert.match(v.commits[0].messageBody, /Closes #4002/);
  // review snapshot shapes
  assert.equal(ghIn(wt, "pr", "view", String(n), "-R", "https://github.com/feigi/fleet-plugin", "--json", "headRefName", "-q", ".headRefName").stdout.trim(), branch);
  assert.equal(ghIn(wt, "pr", "view", String(n), "--json", "isCrossRepository", "-q", ".isCrossRepository").stdout.trim(), "false");
  const msgs = ghIn(wt, "pr", "view", String(n), "--json", "body,commits", "-q", '"=== PR body ===\\n" + .body + "\\n" + ([.commits[] | "=== commit " + .oid + " ===\\n" + .messageHeadline + "\\n" + .messageBody + "\\n"] | join(""))');
  assert.match(msgs.stdout, /=== PR body ===/);
  const diff = ghIn(wt, "pr", "diff", String(n), "-R", "https://github.com/feigi/fleet-plugin");
  assert.match(diff.stdout, /^diff --git a\/shim-test.txt b\/shim-test.txt/m);
  assert.equal(ghIn(wt, "pr", "diff", String(n), "--name-only").stdout.trim(), "shim-test.txt");
  // current-branch selector (no number)
  assert.equal(ghIn(wt, "pr", "view", "--json", "number", "-q", ".number").stdout.trim(), String(n));
  assert.equal(ghIn(wt, "pr", "edit", "--add-label", "patch").status, 0);
  assert.deepEqual(JSON.parse(ghIn(wt, "pr", "view", "--json", "labels").stdout).labels.map((l) => l.name), ["patch"]);
  // pr list sees the sandbox PR; by head and by search
  const l = JSON.parse(ghIn(wt, "pr", "list", "--state", "open", "--limit", "200", "--json", "number,headRefName").stdout);
  assert.ok(l.some((x) => x.number === n && x.headRefName === branch));
  const lh = JSON.parse(ghIn(wt, "pr", "list", "--state", "all", "--head", branch, "--json", "number,state").stdout);
  assert.deepEqual(lh, [{ number: n, state: "OPEN" }]);
  // checks
  assert.equal(ghIn(wt, "pr", "checks", String(n)).status, 1);
  // a later push moves refs/pull/<n>/head through the origin hook
  fs.appendFileSync(path.join(wt, "shim-test.txt"), "three\n");
  git(wt, "commit", "-am", "second");
  assert.equal(git(wt, "push", "origin", "HEAD").status, 0);
  const head2 = git(wt, "rev-parse", "HEAD").stdout.trim();
  assert.equal(spawnSync("git", ["-C", p.origin, "rev-parse", `refs/pull/${n}/head`], { encoding: "utf8" }).stdout.trim(), head2);
  assert.equal(ghIn(wt, "pr", "comment", String(n), "--body", "c").status, 0);
  // a second create is refused
  assert.equal(ghIn(wt, "pr", "create", "--base", "main", "--title", "t", "--body", "b").status, 1);
  const state = JSON.parse(fs.readFileSync(path.join(p.state, "prs.json"), "utf8"));
  assert.equal(state.length, 1);
  assert.equal(state[0].comments.length, 1);
});

test("git cannot reach github.com", () => {
  for (const url of ["https://github.com/feigi/fleet-plugin.git", "git@github.com:feigi/fleet-plugin.git", "ssh://git@github.com/feigi/fleet-plugin.git"]) {
    const r = git(p.repo, "ls-remote", url);
    assert.notEqual(r.status, 0, url);
    assert.match(r.stderr, /nonexistent/);
  }
});

test("every call is logged with a disposition", () => {
  const entries = log();
  assert.ok(entries.length > 20);
  for (const e of entries) assert.ok(["local", "proxied-filtered", "recorded-write", "denied"].includes(e.disposition), JSON.stringify(e));
});
