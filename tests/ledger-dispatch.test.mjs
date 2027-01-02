// `ledger.mjs dispatch | settle | drain` and the `## Dispatched` list (#1799;
// spec 2026-09-24 § 6 §2 and § 4 item 2). The token grammar these write is
// ledger-grammar.test.mjs's subject; this file is about what lands in the
// file, and what the three subcommands refuse to write.
//
// Every call is its own process against one ledger file, with nothing carried
// between calls but that file — the position a replacement controller is in
// after a context loss, which is who these records exist for.

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, readFileSync, existsSync, appendFileSync, realpathSync, utimesSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { seedLabelMap } from "./support/label-map-seed.mjs";
import { computeBoard } from "../plugin/scripts/compute-board.mjs";
import { deriveRun, unrecordedLines, LedgerError } from "../plugin/scripts/fleet-tick.mjs";
import { rowPr } from "../plugin/scripts/ledger-grammar.mjs";
import { rendering, renderBrief } from "./support/rendered-brief.mjs";
import { writeQueueGh, seedOrigin, closes, titled, failsOn, noIssue, ghCalls, ref, prUrl, labelled, defines, issueLabelled, committed, commit } from "./support/queue-gh.mjs";
import { writeExecStub } from "./support/exec-stub.mjs";
import { identityRoles } from "./support/label-map-seed.mjs";
import { viaResult } from "./support/review-result.mjs";

const SCRIPT = fileURLToPath(new URL("../plugin/scripts/ledger.mjs", import.meta.url));

function fixture(t, body = null) {
  // The ledger sits in `<root>/.fleet/`, as it does in a main checkout, so the
  // tier-outcomes file a finisher dispatch reads is `<root>/docs/metrics/`'s.
  const root = mkdtempSync(join(tmpdir(), "ledger-dispatch-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const dir = join(root, ".fleet");
  mkdirSync(dir);
  // A git repository, as a main checkout is: the gh a finisher dispatch runs
  // resolves its repo from the ledger's root, and `dispatch merge-bot` reads
  // the identity Label map seeded there.
  assert.equal(spawnSync("git", ["init", "-q", root]).status, 0);
  seedLabelMap(root);
  const file = join(dir, "ledger.md");
  if (body !== null) writeFileSync(file, body);
  const tierOutcomes = join(root, "docs", "metrics", "tier-outcomes.tsv");
  // PR `pr`'s ruling, the row a finisher dispatch for an implementer's PR waits
  // on, and the closing references `pr view` then answers with: `refs` is that
  // list, `null` for none. `ticket` and the verdicts are any a ruling can carry.
  const rule = (pr, ticket = "1", closed = "yes", refs = null) => {
    mkdirSync(dirname(tierOutcomes), { recursive: true });
    appendFileSync(tierOutcomes, `2026-10-21\t${pr}\t${ticket}\troutine\tslow-high\t${closed}\tno\truled\n`);
    if (refs !== null) closes(bin, pr, refs);
  };
  // PATH is a directory holding one gh stub. It answers the queue `dispatch
  // merge-bot` records, and the closing references and titles a finisher
  // dispatch reads, as `closes`, `titled` and `failsOn` set them; `ghCalls`
  // lists what it was asked.
  const bin = join(dir, "bin");
  mkdirSync(bin);
  writeQueueGh(bin);
  const originHead = seedOrigin(root);
  const env = { ...process.env, PATH: bin };
  delete env.GIT_DIR;
  delete env.GIT_WORK_TREE;
  // Every dispatch through `cli` finds its member's brief rendered beside the
  // ledger, as a controller's does; `bare` renders nothing, for the tests of
  // that gate.
  const bare = (...args) => {
    const r = spawnSync(process.execPath, [SCRIPT, "--file", file, ...viaResult(join(dir, "scratch"), args)], { encoding: "utf8", env, cwd: dir });
    return { ...r, json: r.status === 0 ? JSON.parse(r.stdout) : null };
  };
  const cli = rendering(dir, bare);
  const ok = (...args) => {
    const r = cli(...args);
    assert.equal(r.status, 0, `${args.join(" ")}: got exit ${r.status}\n${r.stderr}`);
    return r.json;
  };
  const read = () => ok("read");
  const bytes = () => (existsSync(file) ? readFileSync(file, "utf8") : null);
  // A refusal is exit 2, a reason on stderr, no payload — and no write.
  const refused = (args, why) => {
    const before = bytes();
    const r = cli(...args);
    assert.equal(r.status, 2, `${args.join(" ")}: got exit ${r.status}\n${r.stderr}`);
    assert.match(r.stderr, why, `${args.join(" ")}: stderr was ${r.stderr}`);
    assert.equal(r.stdout, "", `${args.join(" ")}: a refusal must not also emit a payload`);
    assert.equal(bytes(), before, `${args.join(" ")}: a refusal must not touch the ledger`);
  };
  // A row's text written straight into the file, past `row`'s guards: the
  // ledger state a test is about, carrying review tokens only `review`
  // writes, or a PR split across two rows as a ledger from before #2288 holds.
  const put = (key, text) => {
    const l = read();
    const line = `#${key} ${text}`;
    const i = l.rows.findIndex((r) => r.split(/\s/)[0] === `#${key}`);
    const rows = i === -1 ? [...l.rows, line] : l.rows.with(i, line);
    const list = (entries) => entries.map((e) => `- ${e}\n`).join("");
    writeFileSync(file, `# Fleet run ledger\n\n## Rows\n\n${list(rows)}\n## Dispatched\n\n${list(l.dispatched)}\n## Filed\n\n${list(l.filed)}\n## Ruled\n\n${list(l.ruled)}`
      + (l.drain === null ? "" : `\n## Drain\n\n- ${l.drain}\n`));
  };
  // The `brief` a dispatch prints for `member`: the sidecar's sha256, and the
  // brief file beside it.
  const briefOf = (member) => ({
    path: join(dir, "briefs", `${member}.md`),
    sha256: JSON.parse(readFileSync(join(dir, "briefs", `${member}.json`), "utf8")).sha256,
  });
  return { root, dir, file, bin, env, bare, cli, ok, read, bytes, refused, put, briefOf, tierOutcomes, rule, originHead };
}

test("dispatch appends a live member row and records the dispatch in ## Dispatched", (t) => {
  const { ok, read, bytes, briefOf } = fixture(t);
  const out = ok("dispatch", "412", "impl-412");
  assert.deepEqual(out, {
    member: "impl-412", agent: "fleet-implementer-slow-high", ticket: "#412", line: "#412 impl-412", created: true, total: 1, brief: briefOf("impl-412"), queued: null,
  });
  const l = read();
  assert.deepEqual(l.rows, ["#412 impl-412"]);
  assert.deepEqual(l.dispatched, ["impl-412"]);
  assert.match(bytes(), new RegExp(`^## Dispatched\\n\\n- impl-412 brief=${out.brief.sha256.slice(0, 8)} agent=fleet-implementer-slow-high$`, "m"));
});

// The definition `dispatch` prints is the one an implementer's entry records,
// for a row with a `tier=` or none, and no other family's entry gains a word.
test("dispatch records the definition it prints on an implementer's entry only, which read prints under agents", (t) => {
  const { ok, read, bytes, rule } = fixture(t);
  rule(70, "1", "yes", [7]);
  ok("row", "8", "impl-8 · class=routine · tier=task-high");
  assert.equal(ok("dispatch", "7", "impl-7").agent, "fleet-implementer-slow-high");
  assert.equal(ok("dispatch", "8", "impl-8").agent, "fleet-implementer-task-high");
  ok("settle", "impl-7", "PR#70");
  ok("dispatch", "70", "finisher-pr-70");
  ok("dispatch", "70", "fix-pr-70");
  ok("dispatch", "merge-bot");
  const entries = bytes().split("\n").filter((l) => /^- (impl|fix-pr|finisher-pr|merge-bot)-/.test(l) && l.includes(" brief="));
  assert.deepEqual(entries.map((l) => l.replace(/ brief=[0-9a-f]{8}/, " brief=H").replace(/ head=[0-9a-f]{40}/, " head=H")), [
    "- impl-7=PR#70 brief=H agent=fleet-implementer-slow-high",
    "- impl-8 brief=H agent=fleet-implementer-task-high",
    "- finisher-pr-70 brief=H",
    "- fix-pr-70 brief=H head=H",
    "- merge-bot-1 brief=H queued=none",
  ]);
  assert.deepEqual(read().agents, { "impl-7": "fleet-implementer-slow-high", "impl-8": "fleet-implementer-task-high" });
});

test("an implementer's recorded definition survives its settle and every later write to another row", (t) => {
  const { ok, read } = fixture(t);
  ok("row", "8", "impl-8 · tier=task-high");
  ok("dispatch", "8", "impl-8");
  ok("dispatch", "9", "impl-9");
  const agents = { "impl-8": "fleet-implementer-task-high", "impl-9": "fleet-implementer-slow-high" };
  assert.deepEqual(read().agents, agents);
  ok("settle", "impl-8", "bailed");
  assert.deepEqual(read().agents, agents);
  ok("row", "9", "impl-9 · class=routine");
  ok("token", "8", "tier=slow-high");
  ok("filed", "501", "some finding");
  ok("row", "12", "claimed");
  ok("drain", "stop for the test");
  assert.deepEqual(read().agents, agents);
  assert.ok(read().dispatched.includes("impl-8=bailed"));
});

// A malformed `agent=` is an entry this grammar cannot parse: ledger.mjs
// refuses to settle or dispatch on it, and the tick refuses the ledger.
test("an entry whose agent= is not [a-z0-9] words joined by - is refused by ledger.mjs and by the tick", (t) => {
  const { file, read, refused, ok } = fixture(t);
  ok("dispatch", "7", "impl-7");
  writeFileSync(file, readFileSync(file, "utf8").replace(/ agent=\S+/, " agent=../../etc"));
  refused(["settle", "impl-7", "killed"], /## Dispatched has an entry 'impl-7 brief=[0-9a-f]{8} agent=\.\.\/\.\.\/etc' this grammar cannot parse/);
  refused(["dispatch", "8", "impl-8"], /this grammar cannot parse/);
  const l = read();
  assert.deepEqual(l.agents, {});
  assert.throws(() => deriveRun({ rows: l.rows, dispatched: l.dispatched, drain: null }, []), LedgerError);
});

// SKILL.md's phase 2 writes `row <N> "impl-<N> · class=routine"` at dispatch
// today, so a row that already carries the live token is the ordinary case
// and must be accepted without a second copy of it.
test("dispatch keeps an existing row's text, appending the token only where it is missing", (t) => {
  const { ok, read, briefOf } = fixture(t);
  ok("row", "412", "impl-412 · class=routine");
  ok("row", "415", "claimed · class=correction");
  assert.deepEqual(ok("dispatch", "412", "impl-412"), {
    member: "impl-412", agent: "fleet-implementer-slow-high", ticket: "#412", line: "#412 impl-412 · class=routine", created: false, total: 1, brief: briefOf("impl-412"), queued: null,
  });
  assert.equal(ok("dispatch", "#415", "impl-415").line, "#415 claimed · class=correction · impl-415");
  assert.deepEqual(read().dispatched, ["impl-412", "impl-415"]);
});

test("a PR-bound member lands on the row carrying its PR, named by PR or by ticket", (t) => {
  const { ok, read, briefOf, rule } = fixture(t);
  rule(346, "1", "yes", [324]);
  ok("dispatch", "324", "impl-324");
  ok("settle", "impl-324", "PR#346");
  // By the PR number: found through the implementer's own settled token.
  assert.deepEqual(ok("dispatch", "346", "fix-pr-346"), {
    member: "fix-pr-346", agent: "fleet-fix-applier", ticket: "#324", line: "#324 impl-324=PR#346 · fix-pr-346", created: false, total: 2, brief: briefOf("fix-pr-346"), queued: null,
  });
  // By the ticket number whose row carries that PR.
  assert.equal(ok("dispatch", "324", "finisher-pr-346").line, "#324 impl-324=PR#346 · fix-pr-346 · finisher-pr-346");
  // The human-readable arrow is found the same way on a row with no impl
  // token, which is read by its first `PR#` mention...
  ok("row", "330", "→ PR#350");
  assert.equal(ok("dispatch", "350", "fix-pr-350").ticket, "#330");
  // ...never on a live implementer's row, whose PR is its settled token's
  // alone (#2888): that PR gets a row of its own.
  ok("row", "331", "impl-331 → PR#351");
  assert.equal(ok("dispatch", "351", "fix-pr-351").ticket, "#351");
  // A PR no row carries gets a row of its own.
  assert.deepEqual(ok("dispatch", "777", "fix-pr-777"), {
    member: "fix-pr-777", agent: "fleet-fix-applier", ticket: "#777", line: "#777 fix-pr-777", created: true, total: 6, brief: briefOf("fix-pr-777"), queued: null,
  });
  assert.equal(read().rows.length, 5);
});

test("dispatch refuses a call that would record the wrong member, and writes nothing", (t) => {
  const { ok, refused } = fixture(t);
  ok("row", "324", "impl-324");
  for (const [args, why] of [
    [["dispatch", "415", "impl-412"], /impl-412 works ticket #412, not #415/],
    [["dispatch", "324", "fix-pr-346"], /fix-pr-346 works PR #346, and row #324 carries no PR#346/],
    [["dispatch", "412", "review-pr-412"], /unknown member 'review-pr-412'/],
    [["dispatch", "412", "impl-412x"], /unknown member 'impl-412x'/],
    [["dispatch", "5", "merge-bot"], /merge bots work no ticket or PR/],
    [["dispatch", "5", "merge-bot-1"], /merge bots work no ticket or PR/],
    [["dispatch", "--requre-file", "impl-412"], /unknown flag --requre-file — expected a ticket or PR number/],
    [["dispatch", "-require-file", "impl-412"], /unknown flag -require-file — expected a ticket or PR number/],
    [["dispatch", "abc", "impl-412"], /'abc' is not a ticket or PR number/],
    [["dispatch", "impl-412"], /impl-412 works a ticket or PR — usage: ledger\.mjs dispatch <ticket\|pr> <member>/],
    [["dispatch"], /usage: ledger\.mjs dispatch <ticket\|pr> <member>/],
    [["dispatch", "412", "impl-412", "extra"], /usage: ledger\.mjs dispatch <ticket\|pr> <member>/],
  ]) {
    refused(args, why);
  }
});

test("a member is dispatched once; its replacement takes a name of its own", (t) => {
  const { ok, read, refused } = fixture(t);
  ok("dispatch", "412", "impl-412");
  refused(["dispatch", "412", "impl-412"], /impl-412 was already dispatched this session \(impl-412\) — a replacement takes a name of its own \(impl-412-b\)/);
  ok("settle", "impl-412", "killed");
  refused(["dispatch", "412", "impl-412"], /impl-412 was already dispatched this session \(impl-412=killed\) — a replacement takes a name of its own \(impl-412-b\)/);
  assert.equal(ok("dispatch", "412", "impl-412-b").line, "#412 impl-412=killed · impl-412-b");
  assert.deepEqual(read().dispatched, ["impl-412=killed", "impl-412-b"]);
});

test("merge-bot-<n> counts the ## Dispatched merge-bot entries, and a new ledger starts again at 1", (t) => {
  const { ok, read, refused, briefOf } = fixture(t);
  assert.deepEqual(ok("dispatch", "merge-bot"), { member: "merge-bot-1", agent: "fleet-merge-bot", ticket: null, line: null, created: false, total: 1, brief: briefOf("merge-bot-1"), queued: [] });
  ok("dispatch", "412", "impl-412");
  ok("settle", "merge-bot-1", "done");
  // A settled bot still counts: its replacement gets a new n.
  assert.equal(ok("dispatch", "merge-bot").member, "merge-bot-2");
  // The explicit name is accepted when it is the next one, and only then.
  assert.equal(ok("dispatch", "merge-bot-3").member, "merge-bot-3");
  refused(["dispatch", "merge-bot-5"], /the next merge bot this session is merge-bot-4/);
  refused(["dispatch", "merge-bot-2"], /the next merge bot this session is merge-bot-4/);
  const l = read();
  assert.deepEqual(l.dispatched, ["merge-bot-1=done", "impl-412", "merge-bot-2", "merge-bot-3"]);
  assert.deepEqual(l.rows, ["#412 impl-412"], "a merge bot works no ticket, so it writes no row");

  const fresh = fixture(t);
  assert.equal(fresh.ok("dispatch", "merge-bot").member, "merge-bot-1");
});

// A merge bot's report is judged at its settle against the queue its
// dispatch recorded, so that queue is gh's answer at dispatch, written beside
// the bot's brief where no report field reaches it, and a settle keeps it.
test("dispatch merge-bot records the ready-to-merge queue gh lists on its ## Dispatched entry, and settle keeps it", (t) => {
  const { ok, read, bytes, bin } = fixture(t);
  writeQueueGh(bin, [30, 12, 30]);
  assert.deepEqual(ok("dispatch", "merge-bot").queued, [12, 30]);
  assert.match(bytes(), /^- merge-bot-1 brief=[0-9a-f]{8} queued=12,30$/m);
  ok("settle", "merge-bot-1", "done");
  assert.match(bytes(), /^- merge-bot-1=done brief=[0-9a-f]{8} queued=12,30$/m);
  writeQueueGh(bin);
  assert.deepEqual(ok("dispatch", "merge-bot").queued, []);
  assert.match(bytes(), /^- merge-bot-2 brief=[0-9a-f]{8} queued=none$/m);
  assert.deepEqual(read().queued, { "merge-bot-1": [12, 30], "merge-bot-2": [] });
  // No other member's dispatch reads the queue: an implementer's goes through
  // with a gh that fails every call.
  writeExecStub(join(bin, "gh"), "#!/bin/sh\nexit 1\n");
  assert.equal(ok("dispatch", "412", "impl-412").queued, null);
  assert.deepEqual(read().queued, { "merge-bot-1": [12, 30], "merge-bot-2": [] });
});

test("dispatch merge-bot lists the queue with GIT_DIR and GIT_WORK_TREE scrubbed from gh's environment", (t) => {
  const { ok, bin, dir, env } = fixture(t);
  const log = join(dir, "gh-env.log");
  writeExecStub(join(bin, "gh"), `#!/bin/sh\nprintf '%s|%s\\n' "\${GIT_DIR-unset}" "\${GIT_WORK_TREE-unset}" > '${log}'\nprintf '[]\\n'\n`);
  env.GIT_DIR = join(dir, "elsewhere.git");
  env.GIT_WORK_TREE = join(dir, "elsewhere");
  assert.equal(ok("dispatch", "merge-bot").member, "merge-bot-1");
  assert.equal(readFileSync(log, "utf8"), "unset|unset\n");
});

test("dispatch merge-bot refuses, writing nothing, when gh does not give it the whole queue", (t) => {
  const { refused, bin } = fixture(t);
  for (const [body, why] of [
    ["#!/bin/sh\nprintf 'gh: not logged in\\n' >&2\nexit 4\n", /could not read the queue to record — gh pr list --state open --label ready-to-merge --limit 1000 --json number exited 4: gh: not logged in; nothing written/],
    ["#!/bin/sh\nkill -9 $$\n", /could not read the queue to record — gh pr list --state open --label ready-to-merge --limit 1000 --json number killed by SIGKILL; nothing written/],
    ["#!/bin/sh\nprintf 'not json\\n'\n", /printed no list of PR numbers: not json/],
    ["#!/bin/sh\nprintf '[{\"number\":\"7\"}]\\n'\n", /printed no list of PR numbers/],
    ["#!/bin/sh\nprintf '[{\"number\":0}]\\n'\n", /printed no list of PR numbers/],
    ["#!/bin/sh\nprintf '[{\"number\":-3}]\\n'\n", /printed no list of PR numbers/],
  ]) {
    writeExecStub(join(bin, "gh"), body);
    refused(["dispatch", "merge-bot"], why);
  }
  writeQueueGh(bin, Array.from({ length: 1000 }, (_, i) => i + 1));
  refused(["dispatch", "merge-bot"], /answered 1000 PRs, the limit, so the queue may be longer/);
});

// #3869: the queue is the open PRs carrying the Label map's string for
// `ready-to-merge`, passed to gh as one argument however it is spelled.
test("dispatch merge-bot lists the queue by the Label map's string for ready-to-merge", (t) => {
  const { ok, bin, dir, root } = fixture(t);
  seedLabelMap(root, { roles: { "ready-to-merge": "queue-ok" } });
  writeQueueGh(bin, [7]);
  assert.deepEqual(ok("dispatch", "merge-bot").queued, [7]);
  // A bare `dispatch merge-bot` runs twice under `ok`, the brief its refusal
  // names rendered between the two (rendered-brief.mjs): the same list each time.
  assert.deepEqual([...new Set(ghCalls(bin).filter((c) => c.startsWith("pr list")))], ["pr list --state open --label queue-ok --limit 1000 --json number"]);
  seedLabelMap(root, { roles: { "ready-to-merge": "queue ok" } });
  const log = join(dir, "gh-argv.log");
  writeExecStub(join(bin, "gh"), `#!/bin/sh\nprintf '%s\\n' "$@" > '${log}'\nprintf '[]\\n'\n`);
  ok("dispatch", "merge-bot");
  assert.deepEqual(readFileSync(log, "utf8").split("\n").slice(4, 6), ["--label", "queue ok"]);
});

test("dispatch merge-bot with no Label map refuses before gh runs, naming ensure, and writes nothing", (t) => {
  const { refused, bin, root } = fixture(t);
  rmSync(join(root, ".fleet", "labels.json"));
  refused(["dispatch", "merge-bot"], /dispatch merge-bot: no Label map at .*label-map\.mjs ensure.*; nothing written/);
  assert.deepEqual(ghCalls(bin), []);
});

// With no repository to find a Label map in, the refusal carries the reader's
// repository message under the verb, never an uncaught throw's exit 1.
test("dispatch merge-bot outside any git repository refuses before gh runs, naming the repository, and writes nothing", (t) => {
  const prior = process.env.GIT_CEILING_DIRECTORIES;
  t.after(() => {
    if (prior === undefined) delete process.env.GIT_CEILING_DIRECTORIES;
    else process.env.GIT_CEILING_DIRECTORIES = prior;
  });
  // The fixture's env copies process.env, so git stops at the temp directory
  // rather than finding whatever repository may enclose it.
  process.env.GIT_CEILING_DIRECTORIES = [tmpdir(), realpathSync(tmpdir())].join(":");
  const { refused, bin, root } = fixture(t);
  rmSync(join(root, ".git"), { recursive: true, force: true });
  refused(["dispatch", "merge-bot"], /dispatch merge-bot: could not resolve --git-common-dir.*; nothing written/s);
  assert.deepEqual(ghCalls(bin), []);
});

// Only `dispatch merge-bot` and settle --from-report read the Label map:
// every other verb reads and writes in a repository that has none.
test("every verb but dispatch merge-bot and settle --from-report runs with no Label map", (t) => {
  const { ok, read, root } = fixture(t);
  rmSync(join(root, ".fleet", "labels.json"));
  ok("row", "8", "impl-8 · class=routine");
  ok("token", "8", "tier=slow-high");
  ok("filed", "501", "some finding");
  ok("ruled", "70", "kept");
  ok("dispatch", "8", "impl-8");
  ok("dispatch", "70", "fix-pr-70");
  ok("settle", "fix-pr-70", "killed");
  ok("settle", "impl-8", "PR#70");
  ok("review", "70", "review=member:review-pr-70");
  ok("drain", "stop for the test");
  ok("undrain", "resume");
  assert.deepEqual(read().rows, ["#8 impl-8=PR#70 · class=routine · tier=slow-high · fix-pr-70=killed · review=member:review-pr-70"]);
  assert.equal(existsSync(join(root, ".fleet", "labels.json")), false);
});

test("merge-bot-<n> numbers past a settled merge-bot token a row holds that ## Dispatched never saw", (t) => {
  const { ok, put, refused } = fixture(t);
  put("5", "merge-bot-1=done");
  // Counting only ## Dispatched would hand out merge-bot-1 again, and the
  // refusal of it would name merge-bot-1 as its own replacement.
  refused(["dispatch", "merge-bot-1"], /merge-bot-1 is not next — the next merge bot this session is merge-bot-2/);
  assert.equal(ok("dispatch", "merge-bot").member, "merge-bot-2");
});

test("a refused name's replacement climbs past every letter the session holds, wherever it sits, and runs out at -z", (t) => {
  const { ok, put, refused } = fixture(t);
  // `-b` is held only by a settled token on a row, not by ## Dispatched.
  put("412", "impl-412=killed · impl-412-b=killed");
  refused(["dispatch", "412", "impl-412"], /impl-412 was already dispatched this session \(impl-412=killed\) — a replacement takes a name of its own \(impl-412-c\)/);
  const z = fixture(t);
  z.ok("dispatch", "7", "impl-7-z");
  z.ok("settle", "impl-7-z", "killed");
  z.refused(["dispatch", "7", "impl-7-z"], /impl-7-z was already dispatched this session \(impl-7-z=killed\) — a replacement takes a name of its own, and impl-7-z has no retry letter left/);
});

// #2208: the controller names the `task` call's `agent` off this output, not
// off prose a compaction drops — so every family's definition is printed, and
// an implementer's follows its row's `tier=` the way tier-check.mjs reads it:
// none is the policy cell, `slow-high`.
test("dispatch prints the agent definition the call names: the row's tier for an implementer, fixed for a fix-applier, finisher and merge bot", (t) => {
  const { ok, rule } = fixture(t);
  rule(70, "1", "yes", [7]);
  assert.equal(ok("dispatch", "7", "impl-7").agent, "fleet-implementer-slow-high");
  ok("row", "8", "impl-8 · class=routine · tier=task-high");
  assert.equal(ok("dispatch", "8", "impl-8").agent, "fleet-implementer-task-high");
  // A replacement inherits the row's tier, because it reads the same row.
  ok("settle", "impl-8", "killed");
  assert.equal(ok("dispatch", "8", "impl-8-b").agent, "fleet-implementer-task-high");
  // Neither verdict token is a `tier=` token.
  ok("row", "10", "impl-10 · tier-ok=impl-10:fleet-implementer-task-high · tier-mismatch=impl-10:fleet-implementer-task-high");
  assert.equal(ok("dispatch", "10", "impl-10").agent, "fleet-implementer-slow-high");
  ok("settle", "impl-7", "PR#70");
  assert.equal(ok("dispatch", "70", "finisher-pr-70").agent, "fleet-finisher");
  assert.equal(ok("dispatch", "70", "fix-pr-70").agent, "fleet-fix-applier");
  assert.equal(ok("dispatch", "merge-bot").agent, "fleet-merge-bot");
});

// A Pull the router routed without a draw writes `cell=<CELL>` and no `tier=`:
// the cell it printed is what dispatches, and a row with neither is the policy
// cell.
test("dispatch prints the definition a routed-but-undrawn row's cell= names, records it, and falls back to the policy cell with no carrier", (t) => {
  const { ok, read, refused } = fixture(t);
  ok("row", "7", "impl-7 · cell=task-high");
  assert.equal(ok("dispatch", "7", "impl-7").agent, "fleet-implementer-task-high");
  assert.equal(read().agents["impl-7"], "fleet-implementer-task-high", "the record names it");
  ok("row", "8", "impl-8");
  assert.equal(ok("dispatch", "8", "impl-8").agent, "fleet-implementer-slow-high");
  ok("row", "9", "impl-9 · cell=task-high · route=guard-missing");
  assert.equal(ok("dispatch", "9", "impl-9").agent, "fleet-implementer-task-high");
  ok("row", "10", "impl-10 · cell=task-high · tier=smol-high");
  assert.equal(ok("dispatch", "10", "impl-10").agent, "fleet-implementer-smol-high", "tier= decides when both are on the row");
  // `row` holds cell= to the cell grammar, as it does tier=.
  refused(["row", "11", "impl-11 · cell=alt"], /'cell=alt' is not cell=<cell>/);
  refused(["row", "11", "impl-11 · cell=smol-max · cell=Task-High"], /'cell=Task-High' is not cell=<cell>/);
});

test("dispatch refuses a cell= naming no definition file or two definitions, naming cell= and not tier=", (t) => {
  const { read, refused } = fixture(t, `# Fleet run ledger\n\n## Rows\n\n- #7 impl-7 · cell=alt · cell=slow-high\n- #8 impl-8 · cell=smol-minimal\n\n## Filed\n\n## Ruled\n\n`);
  refused(["dispatch", "7", "impl-7"], /impl-7: row carries conflicting cell= tokens \(cell=alt, cell=slow-high\)/);
  refused(["dispatch", "8", "impl-8"], /impl-8: row #8's cell= names fleet-implementer-smol-minimal, which has no agents\/fleet-implementer-smol-minimal\.agent\.md/);
  assert.deepEqual(read().dispatched, []);
});

// A `tier=` of the right shape whose definition has no file is refused the
// same way: a `task` call naming it cannot resolve. Two of those: a cell
// outside the shipped grid (`smol-minimal`, below its lowest level), and the
// pre-cell `alt`, whose definition is deleted. `row` refuses a non-cell
// `tier=` before it is written, so the rows `row` would refuse are written
// as a ledger edited by hand — the case dispatch's own check still meets.
test("dispatch refuses an implementer whose row names no single definition, or one with no file, before marking it live", (t) => {
  const rows = ["#7 class=routine · tier=alt · tier=slow-high", "#8 class=routine · tier=../../etc", "#9 class=routine · tier=", "#11 class=routine · tier=alt"];
  const { ok, read, refused } = fixture(t, `# Fleet run ledger\n\n## Rows\n\n${rows.map((r) => `- ${r}\n`).join("")}\n## Filed\n\n## Ruled\n\n`);
  refused(["dispatch", "7", "impl-7"], /impl-7: row carries conflicting tier= tokens \(tier=alt, tier=slow-high\) — fix the row with `ledger\.mjs row` — not dispatching impl-7/);
  refused(["dispatch", "8", "impl-8"], /impl-8: tier=\.\.\/\.\.\/etc is not a definition suffix — expected \[a-z0-9\] words joined by '-' — fix the row with `ledger\.mjs row` — not dispatching impl-8/);
  refused(["dispatch", "9", "impl-9"], /impl-9: tier= is not a definition suffix/);
  ok("row", "10", "class=routine · tier=smol-minimal");
  refused(["dispatch", "10", "impl-10"], /impl-10: row #10's tier= names fleet-implementer-smol-minimal, which has no agents\/fleet-implementer-smol-minimal\.agent\.md — fix the row with `ledger\.mjs row` — not dispatching impl-10/);
  refused(["dispatch", "11", "impl-11"], /impl-11: row #11's tier= names fleet-implementer-alt, which has no agents\/fleet-implementer-alt\.agent\.md/);
  ok("row", "12", "class=routine · tier=task-high · tier=slow-high");
  refused(["dispatch", "12", "impl-12"], /impl-12: row carries conflicting tier= tokens \(tier=task-high, tier=slow-high\)/);
  assert.deepEqual(read().dispatched, []);
});

// `row` holds `tier=` to the cell grammar, so a retired or misspelt tier is
// refused at the Pull's own write, before the claim is dispatched on — and a
// cell token is accepted whether or not its definition has shipped, which is
// `dispatch`'s to check. The value is held to the whole grammar, not a prefix
// of it: a real family with an unknown level, a cell with trailing text, or a
// case-variant of a cell is refused. Only a token that STARTS with `tier=` is
// a tier token, so one that merely contains it (`x-tier=alt`) is written as is.
test("row refuses a tier= that is not a cell token, and accepts every cell token", (t) => {
  const { ok, read, refused } = fixture(t);
  const bads = [
    "tier=alt", "tier=", "tier=../../etc", "tier=Task-High", "tier=task-high · tier=alt", "tier=haiku-high",
    "tier=slow-ultra", "tier=task-", "tier=smol-", "tier=slow", "tier=task-high-x", "tier=task-high-", "tier=task-highx",
    "tier==task-high", "tier=task-high,", "tier=TASK-HIGH", "tier=Slow-High", "tier=slow-HIGH", "tier=xslow-high",
  ];
  for (const bad of bads) {
    refused(["row", "7", `impl-7 · ${bad}`], /row #7: 'tier=[^']*' is not tier=<cell>/);
  }
  assert.deepEqual(read().rows, []);
  const goods = ["tier=task-high", "tier=slow-high", "tier=smol-max", "tier-ok=impl-7:fleet-implementer-task-high", "x-tier=alt", "x-tier=Slow-ultra · tier=task-high"];
  // Each on its own row: rewriting one row's cell while its implementer has
  // not settled is refused.
  for (const [i, good] of goods.entries()) {
    const n = 7 + i;
    assert.equal(ok("row", String(n), `impl-${n} · ${good}`).line, `#${n} impl-${n} · ${good}`);
  }
});

// The refusal is about the implementer's own definition: a member whose
// definition does not come off `tier=` must still be dispatchable on such a
// row, or one bad token would strand the PR's finisher and fix-applier.
test("a malformed tier= on a row does not refuse a member whose definition ignores it", (t) => {
  const { ok, rule } = fixture(t);
  rule(70, "1", "yes", [7]);
  ok("row", "7", "impl-7=PR#70 · tier=task-high · tier=slow-high");
  assert.equal(ok("dispatch", "70", "fix-pr-70").agent, "fleet-fix-applier");
  assert.equal(ok("dispatch", "7", "finisher-pr-70").agent, "fleet-finisher");
});

// A fix-applier on a review, on a conflict hold and on a dispositions mismatch
// is one definition, `fleet-fix-applier`, whatever the row's tier or the hold's
// spelling — the dispositions-mismatch case sits beside the dispositions gate
// below, whose fixtures it reads.
test("dispatch names a fix-applier fleet-fix-applier on a review and on a conflict hold, whatever the row's tier or the hold's spelling", (t) => {
  const { ok, dir } = fixture(t);
  // On a held PR only the conflict kind is dispatched.
  const onHold = (pr, name) => {
    renderBrief(dir, name, { sidecar: { kind: "conflict" } });
    return ok("dispatch", pr, name);
  };
  // A review's fix-applier, on a row with no hold.
  ok("row", "30", "impl-30=PR#31");
  assert.equal(ok("dispatch", "31", "fix-pr-31").agent, "fleet-fix-applier");

  // A conflict hold: unresolved, and its replacement after a failed attempt.
  ok("row", "20", "impl-20=PR#21 · conflict-hold:#21");
  assert.equal(onHold("21", "fix-pr-21").agent, "fleet-fix-applier");
  ok("settle", "fix-pr-21", "failed");
  assert.equal(onHold("21", "fix-pr-21-b").agent, "fleet-fix-applier");

  // `tier=` is not consulted — conflicting values neither change nor refuse it.
  ok("row", "50", "impl-50=PR#51 · tier=task-high · conflict-hold:#51");
  assert.equal(onHold("51", "fix-pr-51").agent, "fleet-fix-applier");
  ok("row", "60", "impl-60=PR#61 · tier=task-high · tier=slow-high · conflict-hold:#61");
  assert.equal(onHold("61", "fix-pr-61").agent, "fleet-fix-applier");

  // The hold's other spelling the tick reads (fleet-tick.mjs's CONFLICT_HOLD).
  ok("row", "70", "impl-70=PR#71 · conflict-hold-71");
  assert.equal(onHold("71", "fix-pr-71").agent, "fleet-fix-applier");

  // A hold a fix-applier settled `applied:`/`no-op` after is cleared, and the
  // row's next fix-applier works a review's survivors: the same definition.
  ok("row", "80", "impl-80=PR#81 · conflict-hold:#81 · fix-pr-81=applied:def5678");
  ok("review", "81", "review=member:review-pr-81", "reviewed=abc1234:1/0/0:run-abc1234r");
  assert.equal(ok("dispatch", "81", "fix-pr-81-b").agent, "fleet-fix-applier");
});

// A finisher's conflict-hold and dispositions gates read the tick's fold, so a
// ledger the tick refuses — here a hold recorded on another PR's row — is
// refused for it, naming the ledger as the cause, before the member is live.
test("dispatch refuses a finisher on a ledger the tick refuses, before marking it live", (t) => {
  const { ok, read, refused } = fixture(t);
  ok("row", "40", "impl-40=PR#41 · conflict-hold:#42");
  refused(["dispatch", "41", "finisher-pr-41"], /— fleet-tick\.mjs refuses this ledger, so finisher-pr-41's conflict hold and dispositions verdict cannot be read off it/);
  assert.deepEqual(read().dispatched, []);
});

test("settle rewrites the member's token in its row and in ## Dispatched, and nothing else", (t) => {
  const { ok, read, rule } = fixture(t);
  rule(420, "1", "yes", [412]);
  ok("row", "412", "impl-412 · class=routine · ports=16412");
  ok("dispatch", "412", "impl-412");
  assert.deepEqual(ok("settle", "impl-412", "PR#420"), {
    member: "impl-412", outcome: "PR#420", ticket: "#412", line: "#412 impl-412=PR#420 · class=routine · ports=16412", changed: true,
  });
  // The one-token spelling the spec's record-before-tick table uses.
  ok("dispatch", "415", "impl-415");
  assert.equal(ok("settle", "impl-415=tier-mismatch").line, "#415 impl-415=tier-mismatch");
  ok("dispatch", "420", "fix-pr-420");
  assert.equal(ok("settle", "fix-pr-420", "applied:73b356de").line, "#412 impl-412=PR#420 · class=routine · ports=16412 · fix-pr-420=applied:73b356de");
  ok("dispatch", "420", "finisher-pr-420");
  ok("settle", "finisher-pr-420", "labelled");
  ok("dispatch", "merge-bot");
  assert.deepEqual(ok("settle", "merge-bot-1", "done"), { member: "merge-bot-1", outcome: "done", ticket: null, line: null, changed: true });
  const l = read();
  assert.deepEqual(l.dispatched, [
    "impl-412=PR#420", "impl-415=tier-mismatch", "fix-pr-420=applied:73b356de", "finisher-pr-420=labelled", "merge-bot-1=done",
  ]);
  assert.deepEqual(l.rows, [
    "#412 impl-412=PR#420 · class=routine · ports=16412 · fix-pr-420=applied:73b356de · finisher-pr-420=labelled",
    "#415 impl-415=tier-mismatch",
  ]);
});

test("settle accepts impl-<N>=blocked in both spellings, keeping the row and the claim", (t) => {
  const { ok, read } = fixture(t);
  ok("row", "412", "impl-412 · class=routine");
  ok("dispatch", "412", "impl-412");
  // The one-token spelling.
  assert.deepEqual(ok("settle", "impl-412=blocked"), {
    member: "impl-412", outcome: "blocked", ticket: "#412", line: "#412 impl-412=blocked · class=routine", changed: true,
  });
  // The two-token spelling.
  ok("dispatch", "415", "impl-415");
  assert.equal(ok("settle", "impl-415", "blocked").line, "#415 impl-415=blocked");
  assert.deepEqual(read().dispatched, ["impl-412=blocked", "impl-415=blocked"]);
  assert.deepEqual(read().rows, ["#412 impl-412=blocked · class=routine", "#415 impl-415=blocked"]);
  // Another family has no such outcome.
  const f = fixture(t);
  f.ok("dispatch", "20", "fix-pr-20");
  f.refused(["settle", "fix-pr-20", "blocked"], /'blocked' is not an outcome of fix-pr-M/);
});

test("settle refuses an outcome outside the member's vocabulary, and a malformed call, writing nothing", (t) => {
  const { ok, refused } = fixture(t);
  ok("dispatch", "412", "impl-412");
  ok("dispatch", "merge-bot");
  for (const [args, why] of [
    [["settle", "impl-412", "done"], /'done' is not an outcome of impl-N — expected PR#M \| bailed \| released \| killed \| tier-mismatch \| blocked/],
    [["settle", "impl-412=labelled"], /'labelled' is not an outcome of impl-N/],
    [["settle", "impl-412", "PR#420 extra"], /is not an outcome of impl-N/],
    [["settle", "merge-bot-1", "labelled"], /expected done \| killed/],
    [["settle", "review-pr-346", "failed"], /unknown member 'review-pr-346'/],
    [["settle", "--requre-file", "bailed"], /unknown flag --requre-file — expected a member name/],
    [["settle", "impl-412"], /usage: ledger\.mjs settle <member> <outcome>/],
    [["settle"], /usage: ledger\.mjs settle <member> <outcome>/],
    [["settle", "impl-412", "bailed", "extra"], /usage: ledger\.mjs settle <member> <outcome>/],
  ]) {
    refused(args, why);
  }
});

test("settle repeats harmlessly with the same outcome and refuses a different one", (t) => {
  const { ok, bytes, refused } = fixture(t);
  ok("dispatch", "412", "impl-412");
  ok("settle", "impl-412", "bailed");
  const before = bytes();
  assert.deepEqual(ok("settle", "impl-412", "bailed"), {
    member: "impl-412", outcome: "bailed", ticket: "#412", line: "#412 impl-412=bailed", changed: false,
  });
  assert.equal(bytes(), before, "a repeat settle writes nothing");
  refused(["settle", "impl-412", "PR#5"], /impl-412 is already settled as bailed/);
  refused(["settle", "impl-999", "bailed"], /no live impl-999 in the ledger/);
});

// The must-ACCEPT half of settle's lookup: a live token that `dispatch` never
// wrote (SKILL.md's `row` writes one today), and a dispatched member whose
// row a later whole-line `row` call rewrote without its token. Refusing either
// leaves that member counted live for the rest of the run.
test("settle accepts a live token `row` wrote, and restores a token a later `row` dropped", (t) => {
  const { ok, read } = fixture(t);
  ok("row", "412", "impl-412 · class=routine");
  assert.equal(ok("settle", "impl-412", "bailed").line, "#412 impl-412=bailed · class=routine");
  ok("dispatch", "415", "impl-415");
  ok("row", "415", "rewritten by hand");
  assert.equal(ok("settle", "impl-415", "PR#9").line, "#415 rewritten by hand · impl-415=PR#9");
  assert.deepEqual(read().dispatched, ["impl-415=PR#9"]);
});

// #2139: every reader parses member tokens anywhere in a row, so a malformed
// one `row` wrote used to land as a permanent settle — `settle merge-bot-1
// done` then refused as "already settled as dispatched". `row` refuses it
// instead, new row or rewrite alike, surfacing the grammar's own error.
test("row refuses a malformed member token anywhere in its text, writing nothing", (t) => {
  const { ok, read, refused } = fixture(t);
  ok("dispatch", "merge-bot");
  refused(
    ["row", "2136", "merge-bot-1=dispatched · ci=123:1:success"],
    /malformed member token 'merge-bot-1=dispatched' — 'dispatched' is not an outcome of merge-bot-n — expected done \| killed/,
  );
  assert.deepEqual(read().rows, []);
  // A rewrite of an existing row is refused the same way; the old line stays.
  ok("row", "412", "impl-412 · class=routine");
  for (const [text, why] of [
    ["impl-412=done · class=routine", /'impl-412=done' — 'done' is not an outcome of impl-N — expected PR#M \| bailed/],
    ["class=routine · impl-412-b=labelled", /'impl-412-b=labelled' — 'labelled' is not an outcome of impl-N/],
    ["impl-412 · fix-pr-9=applied:not-a-sha", /'fix-pr-9=applied:not-a-sha' — .* expected applied:<head> \| no-op/],
    ["impl-412=", /'impl-412=' — '' is not an outcome of impl-N/],
  ]) {
    refused(["row", "412", text], why);
  }
  assert.deepEqual(read().rows, ["#412 impl-412 · class=routine"]);
  assert.equal(ok("settle", "merge-bot-1", "done").outcome, "done");
});

// The must-ACCEPT half: every well-formed member token — live or settled —
// and every non-member key `row` carries today still goes through, including
// tier-check.mjs's `tier-ok=`/`tier-mismatch=` verdicts (#1398), which name
// a member but are not member tokens themselves.
test("row still writes well-formed member tokens and non-member keys", (t) => {
  const { ok, read } = fixture(t);
  ok("dispatch", "merge-bot");
  const rows = [
    ["7", "impl-7 · class=routine · ports=16007"],
    ["8", "impl-8=PR#9 · fix-pr-9=applied:73b356de · ci=123:1:success"],
    ["10", "held-behind:#9 · merge-bot-1=done"],
    ["11", "impl-11 · tier=task-high · tier-ok=impl-11:fleet-implementer-task-high"],
    ["12", "impl-12=bailed · tier-mismatch=impl-12:fleet-implementer · impl-12: dispatched task, expected fleet-implementer"],
  ];
  for (const [ticket, text] of rows) ok("row", ticket, text);
  assert.deepEqual(read().rows, rows.map(([n, text]) => `#${n} ${text}`));
});

// #2331: `label-off=<attempt>` marks the controller's own removal of
// `ready-to-merge`, so the tick does not read it as a finisher's miss. One
// naming no finisher this run ever had would hide a real miss behind a record
// of nothing, so `row` refuses it — locally, off `## Dispatched` and the rows'
// member tokens, the same two places dispatch's live-sibling check reads.
test("row refuses a label-off naming no finisher this run has, writing nothing", (t) => {
  const { ok, read, refused, rule } = fixture(t);
  rule(40, "1", "yes", [10]); rule(41);
  ok("dispatch", "10", "impl-10");
  ok("settle", "impl-10", "PR#40");
  ok("dispatch", "40", "finisher-pr-40");
  const before = read().rows;
  for (const [tok, why] of [
    ["label-off=finisher-pr-40-b", /'label-off=finisher-pr-40-b' names no finisher-pr member/], // never dispatched
    ["label-off=finisher-pr-41", /'label-off=finisher-pr-41'/], // another PR's, never dispatched
    ["label-off=impl-10", /'label-off=impl-10' names no finisher-pr member/], // a member, not a finisher
    ["label-off=finisher-pr-40=labelled", /'label-off=finisher-pr-40=labelled'/], // a token, not a name
    ["label-off=", /'label-off='/],
  ]) {
    refused(["row", "10", `impl-10=PR#40 → PR#40 · finisher-pr-40 ${tok}`], why);
  }
  // The new line's own copy of a name does not vouch for it.
  refused(["row", "10", "impl-10=PR#40 → PR#40 · finisher-pr-40-c=labelled label-off=finisher-pr-40-c"], /'label-off=finisher-pr-40-c'/);
  assert.deepEqual(read().rows, before);
});

test("row accepts a label-off naming a finisher in ## Dispatched or on any row, settled or live", (t) => {
  const { ok, read, rule } = fixture(t);
  rule(40, "1", "yes", [10]); rule(50);
  ok("dispatch", "10", "impl-10");
  ok("settle", "impl-10", "PR#40");
  ok("dispatch", "40", "finisher-pr-40");
  // Only in `## Dispatched`: a whole-line rewrite drops the live token from
  // the row, so no row names the attempt any more.
  ok("row", "10", "impl-10=PR#40 → PR#40");
  ok("row", "10", "impl-10=PR#40 → PR#40 label-off=finisher-pr-40");
  // Settled in `## Dispatched` and on the row, which a rewrite must carry.
  ok("settle", "finisher-pr-40", "labelled");
  const held = read().rows[0];
  assert.match(held, /finisher-pr-40=labelled/);
  ok("row", "10", held.slice("#10 ".length));
  // Only on a row — a token `row` wrote never enters `## Dispatched`.
  ok("row", "50", "finisher-pr-50");
  ok("row", "50", "finisher-pr-50 label-off=finisher-pr-50");
  assert.deepEqual(read().rows, [held, "#50 finisher-pr-50 label-off=finisher-pr-50"]);
  assert.deepEqual(read().dispatched, ["impl-10=PR#40", "finisher-pr-40=labelled"]);
});

// #1876: the tick owes an open PR a review while its implementer is still
// live, so a PR-bound member can be dispatched before `settle impl-N=PR#M`
// names the PR on the ticket row. dispatch's fallback then keys a row of its
// own to the PR — truthful until the settle, when two rows would name one PR:
// the cockpit drew two REVIEW cards and the tick's `byPr`, first-row-wins until
// #2283, lost the live review. The settle folds the PR-keyed row into the ticket row.
test("settle impl-N=PR#M folds the PR-keyed row a pre-settle dispatch created into the ticket row", (t) => {
  const { ok, read, rule, put } = fixture(t);
  rule(1301, "1", "yes", [1300]);
  ok("dispatch", "1300", "impl-1300");
  assert.equal(ok("dispatch", "1301", "fix-pr-1301").line, "#1301 fix-pr-1301");
  // A ledger from before `review` refused a launch beside a live fix-applier.
  put("1301", "fix-pr-1301 · review=member:review-pr-1301");
  assert.deepEqual(read().rows, ["#1300 impl-1300", "#1301 fix-pr-1301 · review=member:review-pr-1301"]);

  const folded = "#1300 impl-1300=PR#1301 · fix-pr-1301 · review=member:review-pr-1301";
  assert.deepEqual(ok("settle", "impl-1300=PR#1301"), {
    member: "impl-1300", outcome: "PR#1301", ticket: "#1300", line: folded, changed: true,
  });
  const l = read();
  assert.deepEqual(l.rows, [folded]);
  assert.deepEqual(l.dispatched, ["impl-1300=PR#1301", "fix-pr-1301"], "the fold moves row tokens only");

  // Both readers see one PR with one live review on it.
  const board = computeBoard({
    ledger: { rows: l.rows, filed: [], ruled: [] }, issues: [], merged: [], ci: {}, prev: { tickets: [] }, now: 0,
    prs: [{ number: 1301, state: "OPEN", labels: [], title: "pr 1301" }], roles: identityRoles(),
  });
  const cards = board.tickets.filter((c) => c.pr === 1301);
  assert.equal(cards.length, 1);
  assert.equal(cards[0].column, "REVIEW");
  assert.equal(cards[0].agent, "review-pr-1301");
  assert.equal(board.queue.reviewBacklog, 0, "the PR is under review, not owed one");
  const run = deriveRun({ rows: l.rows, dispatched: l.dispatched, drain: null },
    [{ number: 1301, labels: [], closingIssuesReferences: [{ number: 1300 }] }], "ready-to-merge");
  assert.equal(run.reviewsLive, 1);
  assert.deepEqual(run.reviewDue, []);

  // Every later PR-bound write finds the one row naming the PR.
  assert.equal(ok("settle", "fix-pr-1301", "no-op").ticket, "#1300");
  assert.equal(ok("dispatch", "1301", "finisher-pr-1301").ticket, "#1300");
  assert.equal(read().rows.length, 1);
});

// A PR has one row. `settle impl-N=PR#M` refuses a PR another row already
// maps to, through the same added-only check `row` uses, judged on the folded
// ledger; the refused member settles `=bailed`.
test("settle impl-N=PR#M refuses a PR another row already maps to, writing nothing", (t) => {
  const { ok, read, refused } = fixture(t);
  ok("row", "658", "Pull · impl-658");
  ok("row", "659", "Pull · impl-659");
  ok("dispatch", "658", "impl-658");
  ok("dispatch", "659", "impl-659");
  ok("settle", "impl-658", "PR#724");
  refused(["settle", "impl-659=PR#724"], /PR #724 would map to more than one row/);
  refused(["settle", "impl-659=PR#724"], /PR's row is #658\b/);
  refused(["settle", "impl-659", "PR#724"],
    /^ledger: settle impl-659=PR#724: PR #724 would map to more than one row — its PR's row is #658; settle impl-659 =bailed or to a PR of its own$/m);

  assert.equal(ok("settle", "impl-659=bailed").line, "#659 Pull · impl-659=bailed");
  const l = read();
  assert.deepEqual(l.rows.filter((r) => rowPr(r) === 724), ["#658 Pull · impl-658=PR#724"]);
  const run = deriveRun({ rows: l.rows, dispatched: l.dispatched, drain: null },
    [{ number: 724, labels: [], closingIssuesReferences: [{ number: 658 }, { number: 659 }] }], "ready-to-merge");
  assert.equal(run.implLive, 0);
});

test("settle impl-N=PR#M still accepts every write that adds no second row for the PR", async (t) => {
  await t.test("the same outcome again", (t) => {
    const { ok, bytes } = fixture(t);
    ok("dispatch", "658", "impl-658");
    ok("settle", "impl-658=PR#724");
    const before = bytes();
    assert.equal(ok("settle", "impl-658=PR#724").changed, false);
    assert.equal(bytes(), before);
  });
  await t.test("a replacement on the PR's own row", (t) => {
    const { ok, read } = fixture(t);
    ok("dispatch", "658", "impl-658");
    ok("settle", "impl-658=PR#724");
    ok("dispatch", "658", "impl-658-b");
    assert.equal(ok("settle", "impl-658-b=PR#724").ticket, "#658");
    assert.deepEqual(read().rows.filter((r) => rowPr(r) === 724), ["#658 impl-658=PR#724 · impl-658-b=PR#724"]);
  });
  await t.test("a #M fallback row the fold absorbs — the check runs after the fold", (t) => {
    const { ok, read } = fixture(t);
    ok("dispatch", "658", "impl-658");
    assert.equal(ok("dispatch", "724", "fix-pr-724").line, "#724 fix-pr-724");
    assert.equal(ok("settle", "impl-658=PR#724").line, "#658 impl-658=PR#724 · fix-pr-724");
    assert.deepEqual(read().rows, ["#658 impl-658=PR#724 · fix-pr-724"]);
  });
  await t.test("a split already on disk", (t) => {
    const { ok, read, put } = fixture(t);
    put("658", "Pull · impl-658=PR#724 · impl-658-b");
    put("659", "Pull · impl-659=PR#724");
    assert.equal(ok("settle", "impl-658-b=PR#724").line, "#658 Pull · impl-658=PR#724 · impl-658-b=PR#724");
    assert.equal(read().rows.filter((r) => rowPr(r) === 724).length, 2);
  });
});

// #2064: merge-bot records a conflict its local-rebase fallback would not
// force with `row`, and the fix-applier is recorded with the ordinary
// `dispatch`/`settle`. The tick clears the hold only on a settle positioned
// AFTER the hold token, so the writers must put it there — including when
// the PR's review-fix `fix-pr-<M>` already settled earlier on the same row.
test("a conflict hold written by row is cleared by a later dispatch + settle, in the order the tick reads", (t) => {
  const { ok, read, put, dir } = fixture(t);
  const before = "impl-10=PR#40 · review=member:review-pr-40 reviewed=abc1234:1/0/0:run-abc1234r · fix-pr-40=applied:73b356de";
  put("10", before);
  ok("row", "10", `${before} · conflict-hold:#40`);
  const tick = () => {
    const l = read();
    return deriveRun({ rows: l.rows, dispatched: l.dispatched, drain: null },
      [{ number: 40, labels: [{ name: "ready-to-merge" }], closingIssuesReferences: [{ number: 10 }] }], "ready-to-merge");
  };
  assert.deepEqual([tick().fixDue, tick().mergeHeld], [[40], 1], "the earlier settle cannot clear the newer hold");

  renderBrief(dir, "fix-pr-40-b", { sidecar: { kind: "conflict" } });
  assert.equal(ok("dispatch", "40", "fix-pr-40-b").line, `#10 ${before} · conflict-hold:#40 · fix-pr-40-b`);
  assert.deepEqual([tick().fixDue, tick().mergeHeld], [[], 1], "dispatched is not settled");

  assert.equal(ok("settle", "fix-pr-40-b", "applied:def5678").line, `#10 ${before} · conflict-hold:#40 · fix-pr-40-b=applied:def5678`);
  assert.deepEqual([tick().fixDue, tick().mergeHeld], [[], 0]);
});

// #2328: the conflict fix-applier rebases without the review file, so once it
// lands the PR's unanswered survivors come back due, and the next fix-applier
// answers them.
test("a review's survivors outlive a conflict fix-applier's settle: the next fix-applier is a review one", (t) => {
  const { ok, read, put, dir } = fixture(t);
  put("20", "impl-20=PR#21 · review=member:review-pr-21 reviewed=abc1234:2/0/0:run-abc1234r · conflict-hold:#21");
  const tick = () => {
    const l = read();
    return deriveRun({ rows: l.rows, dispatched: l.dispatched, drain: null },
      [{ number: 21, labels: [], closingIssuesReferences: [{ number: 20 }] }], "ready-to-merge");
  };
  assert.deepEqual([tick().fixDue, tick().conflictHeld], [[21], [21]]);
  renderBrief(dir, "fix-pr-21", { sidecar: { kind: "conflict" } });
  assert.equal(ok("dispatch", "21", "fix-pr-21").agent, "fleet-fix-applier");
  assert.deepEqual(tick().fixDue, [], "one fix-applier at a time");
  ok("settle", "fix-pr-21", "applied:def5678");
  assert.deepEqual([tick().fixDue, tick().conflictHeld], [[21], []], "the survivors it never read are due again");
  assert.equal(ok("dispatch", "21", "fix-pr-21-b").agent, "fleet-fix-applier");
  ok("settle", "fix-pr-21-b", "applied:0123abc");
  assert.deepEqual(tick().fixDue, []);
});

// The first fix-applier to land after a hold clears it, so only the kind that
// always rebases is dispatched while the hold stands.
test("on an uncleared conflict hold dispatch takes only a conflict fix-applier, and the findings are due again once it settles", (t) => {
  const { ok, read, put, refused, dir } = fixture(t);
  put("20", "impl-20=PR#21 · review=member:review-pr-21 reviewed=abc1234:2/0/0:run-abc1234r · conflict-hold:#21");
  const before = read();
  // A report an earlier run left: a dispatch that lands clears it, a refused one
  // may not.
  const scratch = join(dir, "scratch");
  staleReport(scratch, "fix-pr-21");
  for (const kind of ["review", "dispositions-retry", "red-check"]) {
    renderBrief(dir, "fix-pr-21", { sidecar: { kind, args: { scratch } } });
    refused(["dispatch", "21", "fix-pr-21"], new RegExp(`brief is kind ${kind} — the rebase goes first: run .*render fix-applier --kind conflict --member fix-pr-21`));
    assert.deepEqual(read(), before);
    assert.equal(existsSync(reportAt(scratch, "fix-pr-21")), true, `a refused ${kind} dispatch cleared the report`);
  }
  renderBrief(dir, "fix-pr-21", { sidecar: { kind: "conflict" } });
  ok("dispatch", "21", "fix-pr-21");
  ok("settle", "fix-pr-21", "applied:def5678");
  const l = read();
  const tick = deriveRun({ rows: l.rows, dispatched: l.dispatched, drain: null }, [{ number: 21, labels: [], closingIssuesReferences: [{ number: 20 }] }], "ready-to-merge");
  assert.deepEqual([tick.fixDue, tick.conflictHeld], [[21], []]);
  renderBrief(dir, "fix-pr-21-b", { sidecar: { kind: "review" } });
  ok("dispatch", "21", "fix-pr-21-b");
});

// Two fix-appliers settled `failed` since the PR's latest review: the tick
// escalates the PR, and `dispatch` refuses a third of any kind off the same
// fold until a new review restarts the count.
test("dispatch refuses a third fix-applier after two failed since the latest review, and a new review hands the PR back", (t) => {
  const { ok, read, put, refused } = fixture(t);
  put("20", "impl-20=PR#21 · review=member:review-pr-21 reviewed=abc1234:1/0/0:run-abc1234r");
  ok("dispatch", "21", "fix-pr-21");
  ok("settle", "fix-pr-21", "failed");
  assert.equal(ok("dispatch", "21", "fix-pr-21-b").agent, "fleet-fix-applier", "one failure is replaced as before");
  ok("settle", "fix-pr-21-b", "failed");
  refused(["dispatch", "21", "fix-pr-21-c"],
    /ledger: fix-pr-21-c: fix-pr-21, fix-pr-21-b settled failed on PR #21 since its latest review — the fleet dispatches no third fix-applier; a new review of PR #21 \(`ledger\.mjs review 21 review=member:<next reviewer name>`/);
  ok("review", "21", "review=member:review-pr-21-b", "reviewed=def5678:1/0/0:run-def5678r");
  assert.equal(ok("dispatch", "21", "fix-pr-21-c").agent, "fleet-fix-applier");
  assert.ok(read().rows[0].endsWith(" · fix-pr-21-c"), read().rows[0]);
});

// A review comes before any fix and never overlaps one: the tick holds a fix
// back while its PR has a review running, and `dispatch` refuses it off the
// same fold, naming the open launch and the two ways out.
test("dispatch refuses a fix-applier of any suffix while a review of its PR is in flight, and writes it once the review returns or fails", (t) => {
  const { ok, put, refused, read } = fixture(t);
  put("20", "impl-20=PR#21 · review=member:review-pr-21");
  for (const name of ["fix-pr-21", "fix-pr-21-b"]) {
    refused(["dispatch", "21", name],
      /fix-pr-21(-b)?: a review of PR #21 is in flight \(review=member:review-pr-21\).*`ledger\.mjs review 21 --result <path>`.*`ledger\.mjs review 21 review=member:review-pr-21=failed`/);
  }
  refused(["dispatch", "20", "fix-pr-21"], /a review of PR #21 is in flight/);
  ok("review", "21", "reviewed=abc1234:1/0/0:run-abc1234r");
  assert.equal(ok("dispatch", "21", "fix-pr-21").agent, "fleet-fix-applier");
  ok("settle", "fix-pr-21", "failed");
  ok("review", "21", "review=member:review-pr-21-b");
  refused(["dispatch", "21", "fix-pr-21-b"], /in flight \(review=member:review-pr-21-b\)/);
  ok("review", "21", "review=member:review-pr-21-b=failed");
  assert.equal(ok("dispatch", "21", "fix-pr-21-b").agent, "fleet-fix-applier");
  assert.ok(read().rows[0].endsWith(" · fix-pr-21-b"), read().rows[0]);
});

test("dispatch refuses a fix-applier on no PR but the one with a review in flight", (t) => {
  const { ok, put } = fixture(t);
  put("20", "impl-20=PR#21 · review=member:review-pr-21");
  put("30", "impl-30=PR#31 · review=member:review-pr-31 reviewed=abc1234:1/0/0:run-abc1234r");
  assert.equal(ok("dispatch", "31", "fix-pr-31").agent, "fleet-fix-applier", "another PR's open launch refuses nothing");
});

// The tick prints no line the ledger refuses: `DISPATCH review PR#<M>` is a
// launch `ledger.mjs review` writes, `DISPATCH fix-pr PR#<M>` a dispatch
// `ledger.mjs dispatch` writes — through a never-reviewed PR under a conflict
// hold, and a PR whose finisher halted past-pin under one.
test("the tick's DISPATCH review and DISPATCH fix-pr are each a write the ledger accepts, review first on a held PR", (t) => {
  const { ok, read, put, refused, dir } = fixture(t);
  const HEAD = `def5678${"0".repeat(33)}`;
  const tick = () => {
    const l = read();
    const prs = [21, 31].map((number) => ({
      number, labels: [], closingIssuesReferences: [{ number: number - 1 }], headRefOid: HEAD, mergeable: "MERGEABLE", body: "", owned: true,
    }));
    const r = deriveRun({ rows: l.rows, dispatched: l.dispatched, drain: null }, prs, "ready-to-merge");
    return { review: r.reviewDue, fix: r.fixDue };
  };
  put("20", "impl-20=PR#21 · conflict-hold:#21");
  put("30", "impl-30=PR#31 · review=member:review-pr-31 reviewed=abc1234:0/0/0:run-abc1234r · finisher-pr-31=halted:past-pin · conflict-hold:#31");
  assert.deepEqual(tick(), { review: [21, 31], fix: [] });
  ok("review", "21", "review=member:review-pr-21");
  ok("review", "31", "review=member:review-pr-31-b");
  assert.deepEqual(tick(), { review: [], fix: [] });
  refused(["dispatch", "21", "fix-pr-21"], /a review of PR #21 is in flight/);
  refused(["dispatch", "31", "fix-pr-31"], /a review of PR #31 is in flight/);
  ok("review", "21", "reviewed=abc1234:0/0/0:run-abc1234r");
  ok("review", "31", "reviewed=def5678:0/0/0:run-def5678r");
  assert.deepEqual(tick(), { review: [], fix: [21, 31] });
  for (const pr of ["21", "31"]) {
    renderBrief(dir, `fix-pr-${pr}`, { sidecar: { kind: "conflict" } });
    ok("dispatch", pr, `fix-pr-${pr}`);
  }
  assert.deepEqual(tick(), { review: [], fix: [] });
  refused(["review", "21", "review=member:review-pr-21-b"], /fix-pr-21 is still live on PR #21/);
});

test("the fold takes the PR row's settled tokens in order, under the two-argument spelling, wherever the PR row sits", (t) => {
  const { ok, read, put } = fixture(t);
  // The PR's row comes first here, and a third row follows the ticket's.
  ok("dispatch", "1311", "fix-pr-1311");
  ok("settle", "fix-pr-1311", "applied:73b356de");
  put("1311", "fix-pr-1311=applied:73b356de · review=wf:r1=failed review=wf:r2 reviewed=abc1234:1/0/0:run-abc1234r · ci=9:1:success");
  ok("row", "1310", "impl-1310 · class=routine");
  ok("dispatch", "1320", "impl-1320");
  const folded = "#1310 impl-1310=PR#1311 · class=routine · fix-pr-1311=applied:73b356de · review=wf:r1=failed review=wf:r2 reviewed=abc1234:1/0/0:run-abc1234r · ci=9:1:success";
  assert.deepEqual(ok("settle", "impl-1310", "PR#1311"), {
    member: "impl-1310", outcome: "PR#1311", ticket: "#1310", line: folded, changed: true,
  });
  assert.deepEqual(read().rows, [folded, "#1320 impl-1320"]);
  // A PR row holding nothing past its key leaves no stray separator behind.
  ok("row", "1321", " ");
  assert.equal(ok("settle", "impl-1320=PR#1321").line, "#1320 impl-1320=PR#1321");
  assert.deepEqual(read().rows, [folded, "#1320 impl-1320=PR#1321"]);
});

// The must-LEAVE half: only the row keyed to the settled PR, and only when it
// carries no implementer, is folded. A settle to a PR with no row of its own
// is today's token rewrite and nothing more. A row keyed #M whose implementer
// names no PR still maps to M by its key, so settling to M there would put a
// second row on M and is refused, writing nothing.
test("settle folds no row keyed to another PR, no row carrying an impl- token, and nothing when the PR has no row", (t) => {
  const { ok, read, put, refused } = fixture(t);
  ok("dispatch", "412", "impl-412");
  ok("dispatch", "777", "fix-pr-777");
  ok("dispatch", "420", "impl-420");
  put("421", "impl-421=killed · review=wf:r2");
  put("422", "impl-422=PR#900 · review=wf:r3");
  ok("dispatch", "413", "impl-413");
  ok("dispatch", "414", "impl-414");
  ok("dispatch", "415", "impl-415");
  const before = read().rows;

  // #420 and #421 are keyed to the PR but are implementers' own rows (live or
  // settled) naming no PR; #422 is keyed to the PR but its implementer's PR is 900.
  refused(["settle", "impl-412", "PR#420"], /PR #420 would map to more than one row — its PR's row is #420\b/);
  refused(["settle", "impl-413=PR#421"], /PR #421 would map to more than one row — its PR's row is #421\b/);
  assert.equal(ok("settle", "impl-415=PR#422").line, "#415 impl-415=PR#422");
  // No row keyed #500 at all; #777 belongs to a PR nobody here settles to.
  assert.equal(ok("settle", "impl-414", "PR#500").line, "#414 impl-414=PR#500");
  assert.deepEqual(read().rows, before.map((r) => r
    .replace(/^#415 impl-415$/, "#415 impl-415=PR#422")
    .replace(/^#414 impl-414$/, "#414 impl-414=PR#500")));
  assert.ok(read().rows.includes("#777 fix-pr-777"));
});

// The fold's key match is exact, never a prefix: `#42` must not absorb an
// unrelated row keyed `#420` just because one key is a prefix of the other.
test("settle to PR#42 does not fold an unrelated row keyed #420", (t) => {
  const { ok, read } = fixture(t);
  ok("row", "420", "unrelated other content for #420");
  ok("dispatch", "100", "impl-100");
  assert.equal(ok("settle", "impl-100", "PR#42").line, "#100 impl-100=PR#42");
  assert.deepEqual(read().rows, ["#420 unrelated other content for #420", "#100 impl-100=PR#42"]);
});

// #1876 follow-up: a row that already names a PR before this settle writes
// to it must never be folded from — `rowPr()`, the tick's reading too, takes
// the FIRST settled `impl-<N>=PR#<M>` token on a row, so folding here would let a
// second PR's content ride on the first PR's identity (a replacement
// implementer opening a second, different PR for the same ticket), or bury
// the row's own fresher `review=` state under an older one the tick reads
// last. The pre-existing two-row shape is left as it was rather than risk
// either.
test("settle does not fold when its own row already names a PR", (t) => {
  const { ok, read } = fixture(t);
  ok("dispatch", "100", "impl-100");
  ok("settle", "impl-100", "PR#150");
  ok("dispatch", "100", "impl-100-b");
  ok("dispatch", "160", "fix-pr-160");
  ok("settle", "fix-pr-160", "killed");
  ok("review", "160", "review=member:review-pr-160");
  assert.equal(ok("settle", "impl-100-b", "PR#160").line, "#100 impl-100=PR#150 · impl-100-b=PR#160");
  assert.deepEqual(read().rows, [
    "#100 impl-100=PR#150 · impl-100-b=PR#160",
    "#160 fix-pr-160=killed · review=member:review-pr-160",
  ]);
});

// A ticket row whose first attempt settled to one PR and whose replacement
// settled to another: the ledger keeps both on the row (above) and the tick
// keys the row's tokens to the first. The board reads each PR's state off the
// tick's own fold, so the PR the latest attempt opened is one card, with that
// PR's state and none of the first PR's.
const REPLACED_HEAD = "abc1234";
const boardOf = (ledger, prs) => computeBoard({
  ledger: { rows: ledger.rows, dispatched: ledger.dispatched, filed: [], ruled: [] },
  issues: [], merged: [], ci: {}, prev: { tickets: [] }, now: 0, prs, roles: identityRoles(),
});

test("a ticket row retried under a second PR is one board card on the latest PR, with that PR's own state", (t) => {
  const { ok, read, rule, bin } = fixture(t);
  rule(724, "1", "yes", [658]);
  closes(bin, 724, [659]);
  ok("dispatch", "659", "impl-659");
  ok("settle", "impl-659", "PR#800");
  ok("dispatch", "659", "impl-659-b");
  ok("dispatch", "724", "fix-pr-724");
  ok("settle", "impl-659-b", "PR#724");
  ok("dispatch", "724", "finisher-pr-724");
  ok("review", "800", "review=member:review-pr-800");
  ok("review", "800", `reviewed=${REPLACED_HEAD}:0/0/0:run-abcd1234`);
  ok("settle", "fix-pr-724", "no-op");
  ok("settle", "finisher-pr-724", "failed");
  const ledger = read();
  assert.deepEqual(ledger.rows, [
    `#659 impl-659=PR#800 · impl-659-b=PR#724 · review=member:review-pr-800 · reviewed=${REPLACED_HEAD}:0/0/0:run-abcd1234`,
    "#724 fix-pr-724=no-op · finisher-pr-724=failed",
  ], "the fold was skipped, as designed");
  const board = boardOf(ledger, [{ number: 724, state: "OPEN", labels: [], title: "pr 724", headRefOid: "def5678def5678def5678def5678def5678def" }]);
  const cards = board.tickets.filter((c) => c.pr !== null);
  assert.deepEqual(cards.map((c) => [c.issue, c.pr]), [[659, 724]], "one card per PR: no #724 card, none for PR 800");
  assert.equal(board.queue.reviewBacklog, 1, "PR 724 has no review of its own, and PR 800's reviewed= is not it");
  assert.equal(cards.filter((c) => c.flags.includes("finisher:failed")).length, 1);
  const run = deriveRun({ rows: ledger.rows, dispatched: ledger.dispatched, drain: null },
    [{ number: 724, labels: [], closingIssuesReferences: [{ number: 659 }], headRefOid: "def5678", owned: true }], "ready-to-merge");
  assert.deepEqual(run.reviewDue, [724], "the tick agrees");
});

test("a ticket row and an unrelated fallback row each keep their own card", (t) => {
  const { ok } = fixture(t);
  ok("dispatch", "900", "impl-900");
  ok("settle", "impl-900", "PR#901");
  ok("dispatch", "950", "fix-pr-950");
  const board = boardOf(ok("read"), [
    { number: 901, state: "OPEN", labels: [], title: "pr 901" },
    { number: 950, state: "OPEN", labels: [], title: "pr 950" },
  ]);
  assert.deepEqual(board.tickets.map((c) => [c.issue, c.pr]).sort((a, b) => a[0] - b[0]), [[900, 901], [950, 950]]);
  assert.equal(board.queue.reviewBacklog, 1, "PR 901 is owed a review; PR 950's fix-applier is working it");
});

test("a skipped fallback row's own signals land on the card that claims its PR", () => {
  const rows = [
    "#659 impl-659=PR#800 · impl-659-b=PR#724",
    "#724 fix-pr-724 · reviewed=zzz · BLOCKED",
  ];
  const board = boardOf({ rows, dispatched: [] }, [{ number: 724, state: "OPEN", labels: [], title: "pr 724" }]);
  assert.equal(board.tickets.length, 1, "one card for PR 724");
  const [card] = board.tickets;
  assert.deepEqual([card.issue, card.pr, card.agent], [659, 724, "fix-pr-724"]);
  for (const flag of ["ledger-error", "blocked"]) assert.ok(card.flags.includes(flag), flag);
});

test("a row for another ticket that merely names a claimed PR keeps its own card, and the PR is owed one review", () => {
  const rows = ["#659 impl-659=PR#724", "#800 PR#724"];
  const board = boardOf({ rows, dispatched: [] }, [{ number: 724, state: "OPEN", labels: [], title: "pr 724" }]);
  assert.deepEqual(board.tickets.map((c) => [c.issue, c.pr]), [[659, 724], [800, 724]]);
  assert.equal(board.queue.reviewBacklog, 1, "two cards, one PR, one review owed");
});

test("a MERGED token on a skipped fallback row moves the claiming card to MERGED", () => {
  const rows = ["#659 impl-659=PR#800 · impl-659-b=PR#724", "#724 fix-pr-724=no-op → MERGED deadbeef"];
  const board = boardOf({ rows, dispatched: [] }, []);
  assert.deepEqual(board.tickets.map((c) => [c.issue, c.pr, c.column]), [[659, 724, "MERGED"]]);
  assert.equal(board.queue.reviewBacklog, 0);
});

test("a malformed reviewed= token on a PR's row still yields a board, flags that card ledger-error, and the tick still refuses", (t) => {
  const { put, read } = fixture(t);
  put("910", "impl-910=PR#911 · reviewed=abc1234:0/0/0");
  put("920", "impl-920=PR#921 · review=member:review-pr-921 · reviewed=abc1234:0/0/0:run-abcd1234");
  const ledger = read();
  const prs = [911, 921].map((number) => ({ number, state: "OPEN", labels: [], title: `pr ${number}` }));
  const board = boardOf(ledger, prs);
  assert.ok(board.tickets.find((c) => c.issue === 910).flags.includes("ledger-error"));
  assert.ok(!board.tickets.find((c) => c.issue === 920).flags.includes("ledger-error"), "a well-formed row is not flagged");
  assert.throws(() => deriveRun({ rows: ledger.rows, dispatched: ledger.dispatched, drain: null },
    prs.map((p) => ({ ...p, labels: [], closingIssuesReferences: [] })), "ready-to-merge"), LedgerError);
});

test("every token the tick refuses is skipped and flagged by the board, none thrown", (t) => {
  const { put, read } = fixture(t);
  const bad = ["review=bogus:x", "reviewed=zzz", "label-off=impl-1", "conflict-hold:#99", "impl-5=exploded", "reviewed=abc1234:0/0/0"];
  bad.forEach((tok, i) => put(String(930 + i), `impl-${930 + i}=PR#${940 + i} · ${tok}`));
  const ledger = { ...read(), dispatched: ["not a member token"] };
  const prs = bad.map((_, i) => ({ number: 940 + i, state: "OPEN", labels: [], title: "pr" }));
  const board = boardOf(ledger, prs);
  bad.forEach((tok, i) => assert.ok(board.tickets.find((c) => c.issue === 930 + i).flags.includes("ledger-error"), tok));
  bad.forEach((tok, i) => assert.throws(() => deriveRun({ rows: [ledger.rows[i]], dispatched: [], drain: null },
    prs.map((p) => ({ ...p, closingIssuesReferences: [] })), "ready-to-merge"), LedgerError, tok));
});

// #2288: a row keyed `#M` that no implementer claims is folded whatever it
// holds — a review-only row `review` created before the implementer settled
// included — its tokens after the ticket row's, which is write order: nothing
// about PR M can sit on the ticket row before it names `PR#M`. Rows an
// implementer claims, rows keyed to another PR, and a settling row that
// already named a PR stay as they were (above).
test("settle folds a #M row no implementer claims, a review-only one included", (t) => {
  const { ok, read } = fixture(t);
  ok("dispatch", "351", "impl-351");
  assert.equal(ok("review", "358", "review=member:review-pr-358").row, "#358");
  assert.equal(ok("settle", "impl-351", "PR#358").line, "#351 impl-351=PR#358 · review=member:review-pr-358");
  ok("dispatch", "360", "impl-360");
  ok("row", "361", "PR#361 · ci=1:1:success");
  assert.equal(ok("settle", "impl-360", "PR#361").line, "#360 impl-360=PR#361 · PR#361 · ci=1:1:success");
  assert.deepEqual(read().rows, ["#351 impl-351=PR#358 · review=member:review-pr-358", "#360 impl-360=PR#361 · PR#361 · ci=1:1:success"]);
});

// An Exclusion row is keyed to a ticket, so one keyed `#M` is a premise on a
// mistyped PR number, never a row for PR M: the fold leaves it alone, since
// folding it would delete the premise a settled member can never restore. The
// row's key still maps it to M, so the settle would put a second row on M and
// is refused, writing nothing.
test("settle to a mistyped PR number does not fold an Exclusion row keyed #M", (t) => {
  const { ok, read, refused } = fixture(t);
  ok("row", "358", "excluded · behind-pr:#346");
  ok("dispatch", "351", "impl-351");
  refused(["settle", "impl-351", "PR#358"], /PR #358 would map to more than one row — its PR's row is #358\b/);
  assert.deepEqual(read().rows, ["#358 excluded · behind-pr:#346", "#351 impl-351"]);
});

// Two genuinely separate PR-bound dispatches (a fix-pr and, after its own
// settle, a finisher-pr replacement) can land on the same fallback row via
// runDispatch()'s rowKey fallback — not just one `row` call's worth of
// text — and an unrelated row between the fallback and the ticket must not
// disturb the splice/index-repair distance from either side.
test("the fold carries both families' settled tokens from separate dispatches, across an intervening unrelated row", (t) => {
  const { ok, read } = fixture(t);
  ok("dispatch", "900", "fix-pr-900");
  ok("settle", "fix-pr-900", "failed");
  ok("dispatch", "800", "impl-800");
  ok("dispatch", "900", "finisher-pr-900-b");
  ok("settle", "finisher-pr-900-b", "labelled");
  ok("dispatch", "700", "impl-700");
  assert.deepEqual(read().rows, ["#900 fix-pr-900=failed · finisher-pr-900-b=labelled", "#800 impl-800", "#700 impl-700"]);
  assert.equal(ok("settle", "impl-700", "PR#900").line, "#700 impl-700=PR#900 · fix-pr-900=failed · finisher-pr-900-b=labelled");
  assert.deepEqual(read().rows, ["#800 impl-800", "#700 impl-700=PR#900 · fix-pr-900=failed · finisher-pr-900-b=labelled"]);
});

test("drain writes one marker a later reader recognises, and it holds supply alone", (t) => {
  const { ok, read, bytes, refused } = fixture(t);
  ok("dispatch", "410", "impl-410");
  const reason = "maintainer asked to stop\n## Rows\n- #1 phantom";
  assert.deepEqual(ok("drain", reason), { drain: reason, created: true });
  const l = read();
  assert.equal(l.drain, reason);
  assert.deepEqual(l.rows, ["#410 impl-410"], "the reason is one escaped entry, never a line the parser reads back");
  assert.match(bytes(), /^## Drain\n\n- maintainer asked to stop\\n## Rows\\n- #1 phantom$/m);
  // One marker: a second drain reports the standing one and writes nothing.
  const before = bytes();
  assert.deepEqual(ok("drain", "again"), { drain: reason, created: false });
  assert.equal(bytes(), before);
  // Supply stops — a fresh implementer or a replacement for a live one...
  refused(["dispatch", "412", "impl-412"], /the run is draining \(maintainer asked to stop\n## Rows\n- #1 phantom\) — no implementer dispatch/);
  refused(["dispatch", "410", "impl-410-b"], /the run is draining/);
  // ...and everything else keeps firing until the open PRs are merged.
  ok("settle", "impl-410", "released");
  ok("dispatch", "346", "fix-pr-346");
  ok("dispatch", "346", "finisher-pr-346");
  assert.equal(ok("dispatch", "merge-bot").member, "merge-bot-1");
});

test("drain needs a reason", (t) => {
  const { refused } = fixture(t);
  refused(["drain"], /usage: ledger\.mjs drain "<reason>"/);
  refused(["drain", "   "], /usage: ledger\.mjs drain "<reason>"/);
});

test("a ledger written before ## Dispatched existed reads as none dispatched, none routed, none retired and not draining, and survives a dispatch", (t) => {
  const { ok, read, briefOf } = fixture(t, "# Fleet run ledger\n\n## Rows\n\n- #7 impl-7 · class=routine\n\n## Filed\n\n- #8 a filed subject\n\n## Ruled\n\n- #9 MERGE · green\n");
  const legacy = { rows: ["#7 impl-7 · class=routine"], filed: ["#8 a filed subject"], ruled: ["#9 MERGE · green"] };
  assert.deepEqual(read(), { ...legacy, dispatched: [], briefs: {}, queued: {}, agents: {}, heads: {}, sessions: {}, routed: [], drain: null, retired: [] });
  assert.equal(ok("dispatch", "merge-bot").member, "merge-bot-1");
  assert.deepEqual(read(), { ...legacy, dispatched: ["merge-bot-1"], briefs: { "merge-bot-1": briefOf("merge-bot-1").sha256.slice(0, 8) }, queued: { "merge-bot-1": [] }, agents: {}, heads: {}, sessions: {}, routed: [], drain: null, retired: [] });
});

// #1799 fix-applier follow-up: a `## Dispatched` entry this grammar cannot
// parse used to read, via `parseToken(e)?.name`, as "not this member" —
// silently treating a corrupted section as though the member it names were
// free, in both dispatch's duplicate guard and settle's lookup.
test("a `## Dispatched` entry this grammar cannot parse refuses dispatch and settle, naming it, rather than reading as absent", (t) => {
  const body = "# Fleet run ledger\n\n## Rows\n\n## Dispatched\n\n- impl-412x\n\n## Filed\n\n## Ruled\n";
  const { refused } = fixture(t, body);
  refused(["dispatch", "412", "impl-412"], /## Dispatched has an entry 'impl-412x' this grammar cannot parse/);
  refused(["settle", "impl-412", "PR#420"], /## Dispatched has an entry 'impl-412x' this grammar cannot parse/);
});

// A replacement's own name is never a duplicate of its predecessor's, so the
// exact-name guard above lets it through — but the predecessor is still live,
// and the spec counts liveness as "unsettled impl- tokens" per family+number,
// not per exact name. Two live tokens for #412 would double-count it.
test("dispatch refuses a replacement while its predecessor is still live, in ## Dispatched or on a row", (t) => {
  const { ok, refused, read } = fixture(t);
  ok("dispatch", "412", "impl-412");
  refused(["dispatch", "412", "impl-412-b"], /impl-412 is still live — `settle impl-412 killed`/);
  ok("settle", "impl-412", "killed");
  // The predecessor is settled now: the replacement is no longer refused.
  assert.equal(ok("dispatch", "412", "impl-412-b").line, "#412 impl-412=killed · impl-412-b");
  assert.deepEqual(read().dispatched, ["impl-412=killed", "impl-412-b"]);

  // The same refusal when the live token was `row`'s, never `dispatch`'s.
  ok("row", "415", "impl-415");
  refused(["dispatch", "415", "impl-415-b"], /impl-415 is still live — `settle impl-415 killed`/);
});

// `load()`'s one read path for every subcommand: the write side (`drain`'s
// own `created` guard) already refuses a second marker, but a corrupted file
// carrying two anyway used to have its second `## Drain` bullet silently
// dropped by `section(DRAIN)[0] ?? null`, with no warning on either stream.
test("a ledger carrying two `## Drain` entries refuses to load rather than silently keeping only the first", (t) => {
  const body = "# Fleet run ledger\n\n## Rows\n\n## Dispatched\n\n## Filed\n\n## Ruled\n\n## Drain\n\n- first reason\n- second reason\n";
  const { refused } = fixture(t, body);
  refused(["read"], /has 2 `## Drain` entries — one marker per run/);
});

// The dispositions gate. A finisher labels a PR `ready-to-merge`, so it is
// recorded only once the PR's current dispositions verdict is ok: among the
// `dispositions-*=fix-pr-<M>[-x]:<run>` tokens naming the latest
// `reviewed=<head>:…:<run>`'s run, the one from the highest-suffixed fix-applier.
// A refusal is exit 2 and writes nothing — the `refused` helper checks both.
const GATE_HEAD = `${"abc1234".repeat(5)}abcde`;
const OTHER_HEAD = `${"def5678".repeat(5)}defab`;
const GATE_RUN = "run-Gate0001";
const OTHER_RUN = "run-Other002";
const ROUND2_RUN = "run-Round2bb";
const gateRow = (counts, ...tokens) =>
  ["impl-10=PR#40 → PR#40", `review=member:review-pr-40 reviewed=${GATE_HEAD.slice(0, 7)}:${counts}:${GATE_RUN}`, "fix-pr-40=applied:def5678", ...tokens].join(" · ");

test("a finisher is refused on a dispositions mismatch and recorded on a dispositions ok", (t) => {
  const { ok, read, refused, put, rule } = fixture(t);
  rule(40, "1", "yes", [10]);
  put("10", gateRow("1/0/0", `dispositions-mismatch=fix-pr-40:${GATE_RUN}`));
  refused(["dispatch", "40", "finisher-pr-40"],
    /finisher-pr-40: dispositions mismatch — fix-pr-40's disposition record fails the check against review run-Gate0001; .*ledger\.mjs dispositions fix-pr-40 --scratch/);
  assert.deepEqual(read().dispatched, []);

  put("10", gateRow("1/0/0", `dispositions-ok=fix-pr-40:${GATE_RUN}`));
  assert.equal(ok("dispatch", "40", "finisher-pr-40").agent, "fleet-finisher");
  assert.deepEqual(read().dispatched, ["finisher-pr-40"]);
});

test("a finisher is refused as unchecked while no verdict answers the latest review's run", (t) => {
  const { ok, refused, put } = fixture(t);
  const unchecked = /finisher-pr-40: dispositions unchecked — no dispositions-ok=\/dispositions-mismatch=\/dispositions-escalate=\/dispositions-unchecked= token .* run ledger\.mjs dispositions fix-pr-40/;
  // No token at all.
  put("10", gateRow("1/0/0"));
  refused(["dispatch", "40", "finisher-pr-40"], unchecked);
  // An unverified finding alone puts the PR under the gate too.
  put("10", gateRow("0/2/1"));
  refused(["dispatch", "40", "finisher-pr-40"], unchecked);
  // An ok answering another review's run satisfies nothing, wherever it sits on the row.
  put("10", gateRow("1/0/0", `dispositions-ok=fix-pr-40:${OTHER_RUN}`));
  refused(["dispatch", "40", "finisher-pr-40"], unchecked);
  put("10", `impl-10=PR#40 → PR#40 · dispositions-ok=fix-pr-40:${OTHER_RUN} · review=member:review-pr-40 reviewed=${GATE_HEAD}:1/0/0:${GATE_RUN}`);
  refused(["dispatch", "40", "finisher-pr-40"], unchecked);
  // An earlier review's ok, answered before a later review returned, does not
  // carry over to the later one.
  put("10", `impl-10=PR#40 → PR#40 · review=member:review-pr-40 reviewed=${OTHER_HEAD}:1/0/0:${OTHER_RUN} · dispositions-ok=fix-pr-40:${OTHER_RUN} · review=member:review-pr-40-b reviewed=${GATE_HEAD}:1/0/0:${GATE_RUN}`);
  refused(["dispatch", "40", "finisher-pr-40"], unchecked);
  // Another PR's fix-applier's verdict is no answer for this PR.
  put("10", gateRow("1/0/0", `dispositions-ok=fix-pr-41:${GATE_RUN}`));
  refused(["dispatch", "40", "finisher-pr-40"], unchecked);
});

test("a finisher is refused as unchecked on a dispositions-unchecked verdict answering the latest review's run, until a re-run writes ok", (t) => {
  const { ok, refused, put, rule } = fixture(t);
  rule(40, "1", "yes", [10]);
  put("10", gateRow("1/0/0", `dispositions-unchecked=fix-pr-40:${GATE_RUN}`));
  refused(["dispatch", "40", "finisher-pr-40"],
    /finisher-pr-40: dispositions unchecked — fix-pr-40's check of review run-Gate0001 could not read where a deferral was filed .* an issue that does not exist is unreadable too, and no re-run answers that one.* run ledger\.mjs dispositions fix-pr-40 --scratch <scratch> again once gh answers/);
  put("10", gateRow("1/0/0", `dispositions-ok=fix-pr-40:${GATE_RUN}`));
  assert.equal(ok("dispatch", "40", "finisher-pr-40").agent, "fleet-finisher");
});

test("a PR whose latest review counts no survived and no unverified finding dispatches a finisher with no verdict", (t) => {
  const { ok, read, put, rule } = fixture(t);
  rule(40, "1", "yes", [10]); rule(41, "1", "yes", [11]);
  put("10", `impl-10=PR#40 → PR#40 · review=member:review-pr-40 reviewed=${GATE_HEAD}:0/3/0:${GATE_RUN}`);
  assert.equal(ok("dispatch", "40", "finisher-pr-40").agent, "fleet-finisher");
  // A PR never reviewed is outside the gate as well: no review file, no record.
  ok("row", "11", "impl-11=PR#41 → PR#41");
  assert.equal(ok("dispatch", "41", "finisher-pr-41").agent, "fleet-finisher");
  assert.deepEqual(read().dispatched, ["finisher-pr-40", "finisher-pr-41"]);
});

// #2877, the gate's half: the tick names a fix-applier for a review counting
// only unverified findings (pinned in fleet-tick.test.mjs), and its `no-op`
// with an ok verdict is what opens this gate.
test("a PR whose latest review counts only unverified findings dispatches a finisher once a no-op fix-applier's verdict is ok", (t) => {
  const { ok, read, refused, put, rule } = fixture(t);
  rule(40, "1", "yes", [10]);
  put("10", `impl-10=PR#40 → PR#40 · review=member:review-pr-40 reviewed=${GATE_HEAD.slice(0, 7)}:0/2/6:${GATE_RUN}`);
  refused(["dispatch", "40", "finisher-pr-40"], /dispositions unchecked/);
  ok("dispatch", "40", "fix-pr-40");
  ok("settle", "fix-pr-40", "no-op");
  put("10", `impl-10=PR#40 → PR#40 · review=member:review-pr-40 reviewed=${GATE_HEAD.slice(0, 7)}:0/2/6:${GATE_RUN} · fix-pr-40=no-op · dispositions-ok=fix-pr-40:${GATE_RUN}`);
  assert.equal(ok("dispatch", "40", "finisher-pr-40").agent, "fleet-finisher");
  assert.deepEqual(read().dispatched, ["fix-pr-40=no-op", "finisher-pr-40"]);
});

test("the current verdict is the highest-suffixed fix-applier's, in either text order", (t) => {
  const { ok, read, refused, put, rule } = fixture(t);
  rule(40, "1", "yes", [10]);
  const a = `dispositions-mismatch=fix-pr-40:${GATE_RUN}`;
  const b = `dispositions-ok=fix-pr-40-b:${GATE_RUN}`;
  for (const [i, tokens] of [[a, b], [b, a]].entries()) {
    put("10", gateRow("1/0/0", ...tokens));
    assert.equal(ok("dispatch", "40", `finisher-pr-40${i === 0 ? "" : "-b"}`).agent, "fleet-finisher");
    ok("settle", `finisher-pr-40${i === 0 ? "" : "-b"}`, "failed");
  }
  // Swapped between the two members, the -b's mismatch is current.
  const swapped = [`dispositions-ok=fix-pr-40:${GATE_RUN}`, `dispositions-mismatch=fix-pr-40-b:${GATE_RUN}`];
  for (const tokens of [swapped, [...swapped].reverse()]) {
    put("10", gateRow("1/0/0", ...tokens));
    refused(["dispatch", "40", "finisher-pr-40-c"], /finisher-pr-40-c: dispositions mismatch — fix-pr-40-b's disposition record/);
  }
  assert.deepEqual(read().dispatched, ["finisher-pr-40=failed", "finisher-pr-40-b=failed"]);
});

test("a mismatch is retried by the next fix-applier suffix: ok from it ends the refusal, escalate from it never does", (t) => {
  const { ok, read, refused, put, rule } = fixture(t);
  rule(40, "1", "yes", [10]);
  put("10", gateRow("1/0/0", `dispositions-mismatch=fix-pr-40:${GATE_RUN}`));
  refused(["dispatch", "40", "finisher-pr-40"], /dispositions mismatch/);
  // The retry is dispatched under the next suffix; the first name is spent.
  refused(["dispatch", "40", "fix-pr-40"], /fix-pr-40/);
  ok("dispatch", "40", "fix-pr-40-b");
  ok("settle", "fix-pr-40-b", `applied:${GATE_HEAD.slice(0, 7)}`);
  // Settled with no verdict of its own: the earlier mismatch still stands.
  refused(["dispatch", "40", "finisher-pr-40"], /dispositions mismatch — fix-pr-40's/);
  put("10", gateRow("1/0/0", `dispositions-mismatch=fix-pr-40:${GATE_RUN}`, `dispositions-ok=fix-pr-40-b:${GATE_RUN}`, "fix-pr-40-b=applied:0123abc"));
  assert.equal(ok("dispatch", "40", "finisher-pr-40").agent, "fleet-finisher");
  assert.ok(read().dispatched.includes("finisher-pr-40"));
  // Escalated instead: a finisher is refused naming it, whichever way the tokens sit.
  ok("settle", "finisher-pr-40", "failed");
  const escalated = [`dispositions-mismatch=fix-pr-40:${GATE_RUN}`, `dispositions-escalate=fix-pr-40-b:${GATE_RUN}`];
  for (const tokens of [escalated, [...escalated].reverse()]) {
    put("10", gateRow("1/0/0", ...tokens, "fix-pr-40-b=applied:0123abc"));
    refused(["dispatch", "40", "finisher-pr-40-b"], /finisher-pr-40-b: dispositions escalate — fix-pr-40-b deferred/);
  }
  // A new review (a new head) starts the gate over: the old escalate answers nothing.
  put("10", `impl-10=PR#40 → PR#40 · review=member:review-pr-40 reviewed=${GATE_HEAD}:1/0/0:${GATE_RUN} · ${escalated[1]} · review=wf:x reviewed=${OTHER_HEAD}:1/0/0:${OTHER_RUN}`);
  refused(["dispatch", "40", "finisher-pr-40-b"], /dispositions unchecked/);
});

test("the retry of a dispositions mismatch is dispatched as fleet-fix-applier, the same definition as a review's", (t) => {
  const { ok, refused, put } = fixture(t);
  put("10", gateRow("1/0/0", `dispositions-mismatch=fix-pr-40:${GATE_RUN}`));
  refused(["dispatch", "40", "finisher-pr-40"], /dispositions mismatch/);
  assert.equal(ok("dispatch", "40", "fix-pr-40-b").agent, "fleet-fix-applier");
});

test("a later fix-applier that writes no verdict neither satisfies nor resets the gate", (t) => {
  const { ok, refused, put, rule } = fixture(t);
  rule(40, "1", "yes", [10]); rule(41, "1", "yes", [11]);
  // A conflict-hold fix-applier after the review one: no review file, no token.
  put("10", gateRow("1/0/0", `dispositions-ok=fix-pr-40:${GATE_RUN}`, "conflict-hold:#40", "fix-pr-40-b=no-op"));
  assert.equal(ok("dispatch", "40", "finisher-pr-40").agent, "fleet-finisher");
  put("11", ["impl-11=PR#41 → PR#41", `review=member:review-pr-41 reviewed=${GATE_HEAD}:1/0/0:${GATE_RUN}`, "fix-pr-41=applied:def5678",
    `dispositions-mismatch=fix-pr-41:${GATE_RUN}`, "conflict-hold:#41", "fix-pr-41-b=no-op"].join(" · "));
  refused(["dispatch", "41", "finisher-pr-41"], /finisher-pr-41: dispositions mismatch — fix-pr-41's/);
});

// A finisher labels its PR; one known to conflict would be labelled for a merge
// that cannot happen, or race the fix-applier rebasing it.
test("a finisher is refused while its PR sits on a conflict hold no fix-applier has cleared, and accepted on the same PR without one", (t) => {
  const { ok, read, refused, put, rule } = fixture(t);
  rule(40, "1", "yes", [10]);
  const held = "impl-10=PR#40 → PR#40 · conflict-hold:#40 (conflict: mergeable=CONFLICTING)";
  ok("row", "10", held);
  refused(["dispatch", "40", "finisher-pr-40"],
    /finisher-pr-40: PR #40 is on a conflict hold no fix-applier has cleared — .*fix-pr-40.* — not dispatching finisher-pr-40/);
  // Ahead of the dispositions verdict, which an ok does not lift.
  put("10", gateRow("1/0/0", `dispositions-ok=fix-pr-40:${GATE_HEAD}`, "conflict-hold:#40"));
  refused(["dispatch", "40", "finisher-pr-40"], /finisher-pr-40: PR #40 is on a conflict hold/);
  // A live fix-applier is still working it.
  put("10", `${held} · fix-pr-40`);
  refused(["dispatch", "40", "finisher-pr-40"], /finisher-pr-40: PR #40 is on a conflict hold/);
  assert.deepEqual(read().dispatched, []);
  // The same PR with no hold, and with the hold cleared by a landed fix-applier.
  put("10", "impl-10=PR#40 → PR#40");
  assert.equal(ok("dispatch", "40", "finisher-pr-40").agent, "fleet-finisher");
  ok("settle", "finisher-pr-40", "failed");
  put("10", `${held} · fix-pr-40=no-op`);
  assert.equal(ok("dispatch", "40", "finisher-pr-40-b").agent, "fleet-finisher");
  assert.deepEqual(read().dispatched, ["finisher-pr-40=failed", "finisher-pr-40-b"]);
});

test("a finisher is refused on a dispositions escalate, naming it and the two ways it clears", (t) => {
  const { cli, read, refused, put } = fixture(t);
  put("10", gateRow("1/0/0", `dispositions-escalate=fix-pr-40:${GATE_RUN}`));
  refused(["dispatch", "40", "finisher-pr-40"],
    /finisher-pr-40: dispositions escalate — fix-pr-40 deferred .*review run-Gate0001 gets no finisher until the escalate clears\./);
  const said = cli("dispatch", "40", "finisher-pr-40").stderr;
  assert.match(said, /An outside-diff deferral clears when the maintainer's escalation answers are recorded with ledger\.mjs dispositions fix-pr-40 --scratch <scratch> --uphold '<list>' --send-back '<list>'; a second mismatch clears only with a new review of the PR\./);
  assert.match(said, /ledger\.mjs dispositions fix-pr-40 --scratch <scratch> alone names each escalated finding or violating entry by bucket and index/);
  assert.doesNotMatch(said, /no retry/);
  assert.deepEqual(read().dispatched, []);
  const l = read();
  const run = deriveRun({ rows: l.rows, dispatched: l.dispatched, drain: null },
    [{ number: 40, labels: [], closingIssuesReferences: [{ number: 10 }] }], "ready-to-merge");
  assert.deepEqual(run.fixDue, [], "an escalation never returns the PR to fixDue");
  assert.deepEqual(run.reviewed.find((r) => r.pr === 40).dispositions, { verdict: "escalate", member: "fix-pr-40" });
});

// The forgery: `token` once took a dispositions verdict or an escalation
// answer as a freeform word, and the finisher gate read it as the verb's own.
const FORGERY_HEAD = "7685c4674b79fad4a08a68603cefa2782ca5debe";
const FORGERY_RUN = "run-B7CP3bIU";
const FORGERY_ROW = [
  "impl-3692=PR#3724", "tier=slow-high", "tier-ok=impl-3692:fleet-implementer-slow-high", "review=member:review-pr-3724",
  `reviewed=${FORGERY_HEAD}:3/1/19:${FORGERY_RUN}`, "fix-pr-3724=failed", "fix-pr-3724-b=applied:c4554f8b4411cbf4fa93dfd36c3ed48e3b428532",
  `dispositions-escalate=fix-pr-3724-b:${FORGERY_RUN}`, "ci=39722006612:1:success",
].join(" · ");

test("token refuses a dispositions verdict and an escalation answer, so the finisher stays refused on the escalate", (t) => {
  const { ok, put, read, refused } = fixture(t);
  put("3692", FORGERY_ROW);
  const stillRefused = () => refused(["dispatch", "3724", "finisher-pr-3724"], /finisher-pr-3724: dispositions escalate — fix-pr-3724-b deferred/);
  stillRefused();
  for (const tok of [
    `dispositions-ok=fix-pr-3724-z:${FORGERY_RUN}`, `dispositions-mismatch=fix-pr-3724:${FORGERY_RUN}`, `dispositions-escalate=fix-pr-3724-b:${FORGERY_RUN}`,
    `dispositions-unchecked=fix-pr-3724:${FORGERY_RUN}`, `Dispositions-OK=fix-pr-3724-z:${FORGERY_RUN}`, "dispositions-ok=x",
    `escalation-answer=${FORGERY_RUN}:survived[0]:upheld`, `escalation-answer=${FORGERY_RUN}:survived[0]:sent-back`,
  ]) {
    refused(["token", "3724", tok], /ledger\.mjs dispositions /);
    stillRefused();
  }
  // A word that merely starts `dispositions-` is freeform, and written.
  ok("token", "3724", "dispositions-note");
  assert.ok(read().rows[0].endsWith(" · dispositions-note"));
});

test("an escalate is the current verdict only until a higher-suffixed fix-applier's own verdict answers the review, and outranks a mismatch of the same member", (t) => {
  const { ok, refused, put, rule } = fixture(t);
  rule(40, "1", "yes", [10]);
  const esc = `dispositions-escalate=fix-pr-40:${GATE_RUN}`;
  const okB = `dispositions-ok=fix-pr-40-b:${GATE_RUN}`;
  for (const [i, tokens] of [[esc, okB], [okB, esc]].entries()) {
    put("10", gateRow("1/0/0", ...tokens));
    assert.equal(ok("dispatch", "40", `finisher-pr-40${i === 0 ? "" : "-b"}`).agent, "fleet-finisher");
    ok("settle", `finisher-pr-40${i === 0 ? "" : "-b"}`, "failed");
  }
  const swapped = [`dispositions-ok=fix-pr-40:${GATE_RUN}`, `dispositions-escalate=fix-pr-40-b:${GATE_RUN}`];
  for (const tokens of [swapped, [...swapped].reverse()]) {
    put("10", gateRow("1/0/0", ...tokens));
    refused(["dispatch", "40", "finisher-pr-40-c"], /finisher-pr-40-c: dispositions escalate — fix-pr-40-b deferred/);
  }
  put("10", gateRow("1/0/0", `dispositions-mismatch=fix-pr-40:${GATE_RUN}`, esc));
  refused(["dispatch", "40", "finisher-pr-40-c"], /dispositions escalate/);
});

test("one fix-applier carrying both verdicts for the same review reads as a mismatch", (t) => {
  const { ok, refused, put } = fixture(t);
  put("10", gateRow("1/0/0", `dispositions-ok=fix-pr-40:${GATE_RUN}`, `dispositions-mismatch=fix-pr-40:${GATE_RUN}`));
  refused(["dispatch", "40", "finisher-pr-40"], /dispositions mismatch/);
});

test("only a fix-applier's well-formed verdict answers the gate: another family's, a head's, a short run's or a non-verdict's never does", (t) => {
  const { ok, read, refused, put, rule } = fixture(t);
  rule(40, "1", "yes", [10]);
  const unchecked = /finisher-pr-40: dispositions unchecked/;
  for (const token of [
    `dispositions-ok=finisher-pr-40:${GATE_RUN}`, // a finisher writes no disposition record
    `dispositions-ok=impl-10:${GATE_RUN}`,
    `dispositions-ok=fix-pr-40:${GATE_HEAD}`, // the shape before verdicts named a run: no review it answers
    "dispositions-ok=fix-pr-40:run-Gate", // not the eight characters mktemp chose
    `dispositions-maybe=fix-pr-40:${GATE_RUN}`,
  ]) {
    put("10", gateRow("1/0/0", token));
    refused(["dispatch", "40", "finisher-pr-40"], unchecked);
  }
  // Case is not a verdict's meaning: an upper-case verdict still answers.
  put("10", gateRow("1/0/0", `DISPOSITIONS-OK=fix-pr-40:${GATE_RUN}`));
  assert.equal(ok("dispatch", "40", "finisher-pr-40").agent, "fleet-finisher");
  assert.deepEqual(read().dispatched, ["finisher-pr-40"]);
});

// #2886: a second review at the same head is a second run, and round 1's ok
// answered round 1's findings only.
test("a finisher is refused after a same-head re-review whose run no verdict answers, even with round 1's ok on the row", (t) => {
  const { ok, read, refused, put, rule } = fixture(t);
  rule(40, "1", "yes", [10]); rule(41, "1", "yes", [11]);
  put("10", gateRow("1/0/0", `dispositions-ok=fix-pr-40:${GATE_RUN}`, `review=member:review-pr-40-b reviewed=${GATE_HEAD.slice(0, 7)}:2/0/0:${ROUND2_RUN}`));
  refused(["dispatch", "40", "finisher-pr-40"], new RegExp(`finisher-pr-40: dispositions unchecked — .* latest review, ${ROUND2_RUN} at ${GATE_HEAD.slice(0, 7)};`));
  // Control: before the re-review returned, round 1's ok opened the gate.
  put("11", ["impl-11=PR#41 → PR#41", `review=member:review-pr-41 reviewed=${GATE_HEAD.slice(0, 7)}:1/0/0:${GATE_RUN}`, "fix-pr-41=applied:def5678",
    `dispositions-ok=fix-pr-41:${GATE_RUN}`].join(" · "));
  assert.equal(ok("dispatch", "41", "finisher-pr-41").agent, "fleet-finisher");
  assert.deepEqual(read().dispatched, ["finisher-pr-41"]);
});

test("a finisher is refused while a fix-applier on the PR is live, even with an earlier ok answering an earlier review at the same head", (t) => {
  const { ok, read, refused, put, rule } = fixture(t);
  rule(40, "1", "yes", [10]); rule(41, "1", "yes", [11]);
  // A re-review at the same head: fix-pr-40 answered the first round, and
  // fix-pr-40-b, answering the second, is still working.
  put("10", gateRow("1/0/0", `dispositions-ok=fix-pr-40:${GATE_RUN}`, `review=member:review-pr-40-b reviewed=${GATE_HEAD.slice(0, 7)}:3/0/2:${ROUND2_RUN}`, "fix-pr-40-b"));
  refused(["dispatch", "40", "finisher-pr-40"], /finisher-pr-40: fix-pr-40-b still live on PR #40 — a fix-applier answering review run-Round2bb has not settled, .*settle it, and for a review or dispositions-retry fix-applier run `ledger\.mjs dispositions` for it/);
  // A PR outside the verdict gate is still held while its fix-applier works.
  put("11", `impl-11=PR#41 → PR#41 · review=member:review-pr-41 reviewed=${GATE_HEAD}:0/1/0:${GATE_RUN} · fix-pr-41`);
  refused(["dispatch", "41", "finisher-pr-41"], /finisher-pr-41: fix-pr-41 still live on PR #41/);
  // Settled with its own verdict written, the -b's answer is the current one.
  put("10", gateRow("1/0/0", `dispositions-ok=fix-pr-40:${GATE_RUN}`, `review=member:review-pr-40-b reviewed=${GATE_HEAD.slice(0, 7)}:3/0/2:${ROUND2_RUN}`,
    "fix-pr-40-b=applied:fedcba9", `dispositions-ok=fix-pr-40-b:${ROUND2_RUN}`));
  assert.equal(ok("dispatch", "40", "finisher-pr-40").agent, "fleet-finisher");
  assert.deepEqual(read().dispatched, ["finisher-pr-40"]);
});

// The ruling gate. An implementer's PR — one a settled `impl-<N>=PR#<M>` token
// names — gets its finisher only once the main checkout's tier-outcomes.tsv
// has a row for it, so the ruling is written while the PR's review evidence
// is still in scratch. The ruling reads the ledger and that file alone, so a
// refusal here makes no gh call, which `ghCalls` shows.
const RULED_ROW = `impl-3545=PR#3606 · tier-ok=impl-3545:fleet-implementer-slow-high · reviewed=${GATE_HEAD}:0/0/0:${GATE_RUN}`;
const UNRULED = /finisher-pr-3606: PR #3606, the implementer PR of ticket #3545, has no ruling — \S+\/docs\/metrics\/tier-outcomes\.tsv has no row for it; rule its review with `~\/\.omp\/plugins\/node_modules\/@feigi\/fleet-ctl\/scripts\/fleet-run tier-outcomes\.mjs append 3606`, then dispatch the finisher again — not dispatching finisher-pr-3606/;

test("a finisher for an implementer's PR is refused until the PR has a tier-outcomes row, then recorded, and so is its replacement", (t) => {
  const f = fixture(t);
  f.put("3545", RULED_ROW);
  // No tier-outcomes file at all is no row.
  assert.equal(existsSync(f.tierOutcomes), false);
  f.refused(["dispatch", "3606", "finisher-pr-3606"], UNRULED);
  // A file whose rows rule other PRs only.
  f.rule(3600, "3540");
  f.refused(["dispatch", "3606", "finisher-pr-3606"], UNRULED);
  assert.deepEqual(f.read().dispatched, []);
  assert.deepEqual(ghCalls(f.bin), []);

  f.rule(3606, "3545");
  closes(f.bin, 3606, [3545]);
  const out = f.ok("dispatch", "3606", "finisher-pr-3606");
  assert.equal(out.agent, "fleet-finisher");
  assert.equal(out.line, `#3545 ${RULED_ROW} · finisher-pr-3606`);
  assert.deepEqual(f.read().dispatched, ["finisher-pr-3606"]);
  f.ok("settle", "finisher-pr-3606", "failed");
  assert.equal(f.ok("dispatch", "3606", "finisher-pr-3606-b").agent, "fleet-finisher");
  assert.deepEqual(f.read().dispatched, ["finisher-pr-3606=failed", "finisher-pr-3606-b"]);
});

test("any row for the PR passes the ruling, whatever its date, width or verdicts; a row whose verdicts were never ruled dispatches the finisher once the body closes the ticket, and refuses it until then", (t) => {
  const f = fixture(t);
  f.put("3545", RULED_ROW);
  mkdirSync(dirname(f.tierOutcomes), { recursive: true });
  // A header, then a row of the full width whose verdicts were never ruled.
  writeFileSync(f.tierOutcomes, "# run_date\tpr\n2026-01-01\t3606\t3545\troutine\t\t\t\t\t\t\t\t\n");
  f.refused(["dispatch", "3606", "finisher-pr-3606"], /^(?![\s\S]*closed_own_ticket)[\s\S]*finisher-pr-3606: PR #3606 does not close #3545, its own ticket — add "Closes #3545" to its body/);
  assert.deepEqual(f.read().dispatched, []);
  closes(f.bin, 3606, [3545]);
  assert.equal(f.ok("dispatch", "3606", "finisher-pr-3606").agent, "fleet-finisher");
  assert.deepEqual(f.read().dispatched, ["finisher-pr-3606"]);
});

test("a tier-outcomes file that cannot be parsed or read refuses the finisher, naming the file, and is never a pass", (t) => {
  const f = fixture(t);
  f.put("3545", RULED_ROW);
  f.rule(3606, "3545");
  // A row for the PR, behind a row with a tab too many.
  writeFileSync(f.tierOutcomes, `2026-10-21\t3600\t3540\troutine\tslow-high\tyes\tno\tnote\textra\n${readFileSync(f.tierOutcomes, "utf8")}`);
  const where = f.tierOutcomes.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const unreadable = new RegExp(`finisher-pr-3606: cannot read the PR's ruling off ${where}: .*malformed row.* — not dispatching finisher-pr-3606`);
  f.refused(["dispatch", "3606", "finisher-pr-3606"], unreadable);
  // A path that is no file to read.
  rmSync(f.tierOutcomes);
  mkdirSync(f.tierOutcomes);
  f.refused(["dispatch", "3606", "finisher-pr-3606"], new RegExp(`finisher-pr-3606: cannot read the PR's ruling off ${where}: EISDIR`));
  assert.deepEqual(f.read().dispatched, []);
  assert.deepEqual(ghCalls(f.bin), []);
});

test("a finisher for a PR no settled impl token names is not gated on a ruling", (t) => {
  const f = fixture(t);
  f.put("3631", `review=member:review-pr-3631 · reviewed=${GATE_HEAD}:0/0/0:${GATE_RUN}`);
  assert.equal(f.ok("dispatch", "3631", "finisher-pr-3631").agent, "fleet-finisher");
  // A live implementer's arrow is no settled token either.
  f.ok("row", "3700", "impl-3700 → PR#3701");
  assert.equal(f.ok("dispatch", "3701", "finisher-pr-3701").agent, "fleet-finisher");
  assert.deepEqual(f.read().dispatched, ["finisher-pr-3631", "finisher-pr-3701"]);
  assert.equal(existsSync(f.tierOutcomes), false);
});

test("the ruling refusal names every ticket claiming the PR once, in the plural", (t) => {
  const f = fixture(t);
  f.put("3545", RULED_ROW);
  f.put("3546", `impl-3546=PR#3606 · reviewed=${GATE_HEAD}:0/0/0:${GATE_RUN}`);
  f.refused(["dispatch", "3606", "finisher-pr-3606"], /finisher-pr-3606: PR #3606, the implementer PR of tickets #3545, #3546, has no ruling — /);
  assert.deepEqual(ghCalls(f.bin), []);
});

test("the ruling refusal names a ticket claiming the PR twice once, in the singular", (t) => {
  const f = fixture(t);
  f.put("3545", `${RULED_ROW} · impl-3545-b=PR#3606`);
  f.refused(["dispatch", "3606", "finisher-pr-3606"], /finisher-pr-3606: PR #3606, the implementer PR of ticket #3545, has no ruling — /);
  assert.deepEqual(ghCalls(f.bin), []);
});

test("a conflict hold and a dispositions refusal are each still the one printed for an unruled implementer PR", (t) => {
  const f = fixture(t);
  f.put("3545", `${RULED_ROW} · conflict-hold:#3606`);
  // The only line on stderr, so the ruling's refusal is not printed after it.
  f.refused(["dispatch", "3606", "finisher-pr-3606"], /^\nledger: finisher-pr-3606: PR #3606 is on a conflict hold no fix-applier has cleared — [^\n]*\n$/);
  f.put("3545", `impl-3545=PR#3606 · reviewed=${GATE_HEAD}:1/0/0:${GATE_RUN} · fix-pr-3606=applied:def5678 · dispositions-mismatch=fix-pr-3606:${GATE_RUN}`);
  f.refused(["dispatch", "3606", "finisher-pr-3606"], /^\nledger: finisher-pr-3606: dispositions mismatch — [^\n]*\n$/);
  assert.deepEqual(ghCalls(f.bin), []);
});

test("implementer, fix-applier and merge-bot dispatches are not gated on a ruling or a closing reference", (t) => {
  const f = fixture(t);
  f.put("3545", RULED_ROW);
  f.ok("dispatch", "3550", "impl-3550");
  f.ok("settle", "impl-3550", "PR#3610");
  assert.equal(f.ok("dispatch", "3606", "fix-pr-3606").agent, "fleet-fix-applier");
  assert.equal(f.ok("dispatch", "3610", "fix-pr-3610").agent, "fleet-fix-applier");
  // The merge bot reads its queue off gh, so it gets the stub back.
  writeQueueGh(f.bin);
  assert.equal(f.ok("dispatch", "merge-bot").member, "merge-bot-1");
  assert.equal(existsSync(f.tierOutcomes), false);
  // A fix-applier's dispatch asks for its PR's head branch, and nothing else.
  assert.deepEqual(ghCalls(f.bin).filter((c) => c.startsWith("pr view") || c.startsWith("issue view")),
    ["pr view 3606 --json headRefName", "pr view 3610 --json headRefName"]);
});

// The closing-reference gate, after the ruling. A finisher's PR must close
// each of its own tickets, whatever its ruling: the ruling judges the work as
// first submitted, and no verdict in it is read here. No closing reference may
// be the suggestion-band record of the PR's own review. A read that cannot
// answer dies, naming the read.

test("an ordinary issue among a PR's closing references does not refuse it", (t) => {
  const f = fixture(t);
  f.put("3545", RULED_ROW);
  f.rule(3606, "3545");
  closes(f.bin, 3606, [3545, 3600]);
  assert.equal(f.ok("dispatch", "3606", "finisher-pr-3606").agent, "fleet-finisher");
});

// The observed case: PR #4072 the settled implementer PR of ticket #4037, its
// body saying `Refs #4037`. Whatever its ruling, it must close the ticket.
const OBSERVED_ROW = `impl-4037=PR#4072 · tier-ok=impl-4037:fleet-implementer-slow-high · reviewed=${GATE_HEAD}:0/0/0:${GATE_RUN}`;
const NOT_CLOSED = /^(?![\s\S]*closed_own_ticket)[\s\S]*finisher-pr-4072: PR #4072 does not close #4037, its own ticket — add "Closes #4037" to its body \(gh pr edit 4072 --body-file …\) — not dispatching finisher-pr-4072/;

test("an implementer PR must close its own ticket whatever its ruling: refused naming the ticket and Closes while its body does not, dispatched once it does", (t) => {
  for (const closed of ["no", "yes"]) {
    const f = fixture(t);
    f.put("4037", OBSERVED_ROW);
    f.rule(4072, "4037", closed, []);
    f.refused(["dispatch", "4072", "finisher-pr-4072"], NOT_CLOSED);
    assert.deepEqual(f.read().dispatched, [], closed);
    closes(f.bin, 4072, [4037]);
    assert.equal(f.ok("dispatch", "4072", "finisher-pr-4072").agent, "fleet-finisher", closed);
    assert.deepEqual(f.read().dispatched, ["finisher-pr-4072"], closed);
  }
});

test("a closing reference to the PR's own suggestion-band record refuses the finisher, whatever the ruling", (t) => {
  const f = fixture(t);
  f.put("3545", RULED_ROW);
  f.rule(3606, "3545");
  // The check reads the title alone: the record's state and labels do not matter.
  closes(f.bin, 3606, [3545, 3637]);
  titled(f.bin, 3637, "PR #3606 review: the suggestion band, checked");
  f.refused(["dispatch", "3606", "finisher-pr-3606"], /finisher-pr-3606: PR #3606 closes #3637, its own suggestion-band record — rephrase the mention as "Refs #3637" or "issue #3637"/);
  assert.deepEqual(f.read().dispatched, []);
});

test("a body that fails to close its ticket and an own-record reference are both named in the one refusal", (t) => {
  const f = fixture(t);
  f.put("3545", RULED_ROW);
  f.rule(3606, "3545");
  closes(f.bin, 3606, [3637]);
  titled(f.bin, 3637, "PR #3606 review: the suggestion band, checked");
  f.refused(["dispatch", "3606", "finisher-pr-3606"], /finisher-pr-3606: PR #3606 does not close #3545, its own ticket .*; PR #3606 closes #3637, its own suggestion-band record/);
});

// A claim's ticket is closed only by the claim's own PR: a closing reference,
// beyond the PR's own tickets, whose issue carries the Label map's in-progress
// string refuses the finisher, one line per ticket.

test("a PR closing its own ticket and one another claim holds is refused, naming it and the rephrasing, and dispatched once the other is unclaimed", (t) => {
  const f = fixture(t);
  f.put("3545", RULED_ROW);
  f.rule(3606, "3545", "yes", [3545, 3637]);
  // The own ticket carries in-progress through its own claim: never refused for it.
  issueLabelled(f.bin, 3545, ["in-progress"]);
  issueLabelled(f.bin, 3637, ["bug", "in-progress"]);
  f.refused(["dispatch", "3606", "finisher-pr-3606"], /finisher-pr-3606: PR #3606 closes #3637, which another claim holds — rephrase it as "Refs #3637" — not dispatching finisher-pr-3606/);
  assert.deepEqual(f.read().dispatched, []);
  issueLabelled(f.bin, 3637, ["bug"]);
  assert.equal(f.ok("dispatch", "3606", "finisher-pr-3606").agent, "fleet-finisher");
});

test("each ticket another claim holds is a failure line of its own, beside the own ticket's", (t) => {
  const f = fixture(t);
  f.put("3545", RULED_ROW);
  f.rule(3606, "3545", "yes", [3637, 3638, 3639]);
  issueLabelled(f.bin, 3637, ["in-progress"]);
  issueLabelled(f.bin, 3639, ["in-progress"]);
  f.refused(["dispatch", "3606", "finisher-pr-3606"],
    /PR #3606 does not close #3545, its own ticket .*; PR #3606 closes #3637, which another claim holds — rephrase it as "Refs #3637"; PR #3606 closes #3639, which another claim holds — rephrase it as "Refs #3639" — not dispatching/);
});

test("the in-progress string is the Label map's: a map spelling the role wip refuses wip on a closed ticket and lets in-progress through", (t) => {
  const f = fixture(t);
  seedLabelMap(f.root, { roles: { "in-progress": "wip" } });
  f.put("3545", RULED_ROW);
  f.rule(3606, "3545", "yes", [3545, 3637]);
  issueLabelled(f.bin, 3637, ["in-progress"]);
  assert.equal(f.ok("dispatch", "3606", "finisher-pr-3606").agent, "fleet-finisher");
  const g = fixture(t);
  seedLabelMap(g.root, { roles: { "in-progress": "wip" } });
  g.put("3545", RULED_ROW);
  g.rule(3606, "3545", "yes", [3545, 3637]);
  issueLabelled(g.bin, 3637, ["wip"]);
  g.refused(["dispatch", "3606", "finisher-pr-3606"], /PR #3606 closes #3637, which another claim holds/);
});

// A closing keyword in a commit message closes its issue when the PR merges,
// though closingIssuesReferences leaves it out, so the same check reads the
// PR's commits too. Check 3 only: what a commit names is no closing reference
// of the PR, so check 1, check 2 and the Ticketless test never see it.

const COMMIT_SHA = "abc1234def5678901234567890abcdef12345678";

test("a commit closing a ticket another claim holds refuses the finisher, naming the ticket and the commit and not the body, and it is dispatched once the ticket is unclaimed or the commit rewords it", (t) => {
  const f = fixture(t);
  f.put("3545", RULED_ROW);
  f.rule(3606, "3545", "yes", [3545]);
  issueLabelled(f.bin, 3637, ["in-progress"]);
  committed(f.bin, 3606, [commit(COMMIT_SHA, "the work", "Closes #3637")]);
  const r = f.cli("dispatch", "3606", "finisher-pr-3606");
  assert.equal(r.status, 2, r.stderr);
  assert.match(r.stderr, /finisher-pr-3606: PR #3606's commit abc1234 closes #3637, which another claim holds — that commit must be reworded to "Refs #3637" — not dispatching finisher-pr-3606/);
  assert.doesNotMatch(r.stderr, /gh pr edit|rephrase|body/);
  assert.deepEqual(f.read().dispatched, []);
  committed(f.bin, 3606, [commit(COMMIT_SHA, "the work", "Refs #3637")]);
  assert.equal(f.ok("dispatch", "3606", "finisher-pr-3606").agent, "fleet-finisher");
  const g = fixture(t);
  g.put("3545", RULED_ROW);
  g.rule(3606, "3545", "yes", [3545]);
  issueLabelled(g.bin, 3637, ["bug"]);
  committed(g.bin, 3606, [commit(COMMIT_SHA, "the work", "Closes #3637")]);
  assert.equal(g.ok("dispatch", "3606", "finisher-pr-3606").agent, "fleet-finisher");
});

test("a commit closing a number no issue or PR has closes nothing, so it is no refusal; any other failed read of the number is exit 2, naming the read", (t) => {
  const f = fixture(t);
  f.put("3545", RULED_ROW);
  f.rule(3606, "3545", "yes", [3545]);
  noIssue(f.bin, 99999);
  committed(f.bin, 3606, [commit(COMMIT_SHA, "the work", "fixes #99999 upstream")]);
  assert.equal(f.ok("dispatch", "3606", "finisher-pr-3606").agent, "fleet-finisher");
  assert.ok(ghCalls(f.bin).includes("issue view 99999 --json title,labels"), "the number is read");
  const g = fixture(t);
  g.put("3545", RULED_ROW);
  g.rule(3606, "3545", "yes", [3545]);
  failsOn(g.bin, "issue", 99999);
  committed(g.bin, 3606, [commit(COMMIT_SHA, "the work", "fixes #99999 upstream")]);
  g.refused(["dispatch", "3606", "finisher-pr-3606"], /dispatch finisher-pr-3606: could not look — gh issue view 99999 --json title,labels exited 1: gh stub: issue view 99999 failed; nothing written/);
  assert.deepEqual(g.read().dispatched, []);
});

test("a commit-borne and a body-borne ticket another claim holds are each a line of their own, the body's text unchanged, and a number both name is judged once", (t) => {
  const f = fixture(t);
  f.put("3545", RULED_ROW);
  f.rule(3606, "3545", "yes", [3545, 3637]);
  issueLabelled(f.bin, 3637, ["in-progress"]);
  issueLabelled(f.bin, 3639, ["in-progress"]);
  committed(f.bin, 3606, [commit(COMMIT_SHA, "the work", "fixes #3637, resolves #3639")]);
  f.refused(["dispatch", "3606", "finisher-pr-3606"],
    /finisher-pr-3606: PR #3606 closes #3637, which another claim holds — rephrase it as "Refs #3637"; PR #3606's commit abc1234 closes #3639, which another claim holds — that commit must be reworded to "Refs #3639" — not dispatching finisher-pr-3606$/m);
});

test("a refusal names the first commit of the PR that names the number", (t) => {
  const f = fixture(t);
  f.put("3545", RULED_ROW);
  f.rule(3606, "3545", "yes", [3545]);
  issueLabelled(f.bin, 3637, ["in-progress"]);
  committed(f.bin, 3606, [commit("1111111aaa", "first"), commit("2222222bbb", "second", "closes #3637"), commit("3333333ccc", "third", "closes #3637")]);
  f.refused(["dispatch", "3606", "finisher-pr-3606"], /PR #3606's commit 2222222 closes #3637, which another claim holds/);
});

test("a commit that closes the PR's own ticket, a bare or Refs number, a larger word, or another repository's issue is no refusal, and reads no issue", (t) => {
  for (const message of ["Closes #3545", "bugfix #3637", "prefix #3637", "see #3637", "Refs #3637", "closes owner/repo#3637", "closes https://github.com/o/r/issues/3637"]) {
    const f = fixture(t);
    f.put("3545", RULED_ROW);
    f.rule(3606, "3545", "yes", [3545]);
    issueLabelled(f.bin, 3545, ["in-progress"]);
    issueLabelled(f.bin, 3637, ["in-progress"]);
    committed(f.bin, 3606, [commit(COMMIT_SHA, message, message)]);
    assert.equal(f.ok("dispatch", "3606", "finisher-pr-3606").agent, "fleet-finisher", message);
    assert.deepEqual(ghCalls(f.bin).filter((c) => c.startsWith("issue view")), ["issue view 3545 --json title,labels"], message);
  }
});

test("a commit closing a PR's own ticket does not stand in for the body's reference, and one closing a ticket does not make a Ticketless PR close it", (t) => {
  const f = fixture(t);
  f.put("3545", RULED_ROW);
  f.rule(3606, "3545", "yes", []);
  // The claim holds its own ticket through in-progress: the commit naming it is not "another claim's".
  issueLabelled(f.bin, 3545, ["in-progress"]);
  committed(f.bin, 3606, [commit(COMMIT_SHA, "the work", "Closes #3545")]);
  const r = f.cli("dispatch", "3606", "finisher-pr-3606");
  assert.equal(r.status, 2, r.stderr);
  assert.match(r.stderr, /PR #3606 does not close #3545, its own ticket/);
  assert.doesNotMatch(r.stderr, /commit/);
  // A Ticketless PR with no release label is dispatched, `patch` to be added:
  // were the commit's #3637 one of the PR's closing references, it would be
  // refused for closing a ticket and carrying no label.
  const g = fixture(t);
  g.put("3631", UNTICKETED_ROW);
  labelled(g.bin, 3631, []);
  committed(g.bin, 3631, [commit(COMMIT_SHA, "the work", "Closes #3637")]);
  assert.equal(g.ok("dispatch", "3631", "finisher-pr-3631").agent, "fleet-finisher");
});

test("a commit closing the PR's own suggestion-band record is not check 2's: it is a refusal only when another claim holds the issue", (t) => {
  const f = fixture(t);
  f.put("3545", RULED_ROW);
  f.rule(3606, "3545", "yes", [3545]);
  titled(f.bin, 3637, "PR #3606 review: the suggestion band, checked");
  committed(f.bin, 3606, [commit(COMMIT_SHA, "the work", "Closes #3637")]);
  assert.equal(f.ok("dispatch", "3606", "finisher-pr-3606").agent, "fleet-finisher");
});

test("a Ticketless PR's commit closing a ticket another claim holds is refused, naming it and the commit", (t) => {
  const f = fixture(t);
  f.put("3631", UNTICKETED_ROW);
  labelled(f.bin, 3631, ["patch"]);
  issueLabelled(f.bin, 3637, ["in-progress"]);
  committed(f.bin, 3631, [commit(COMMIT_SHA, "Fixes #3637")]);
  f.refused(["dispatch", "3631", "finisher-pr-3631"], /finisher-pr-3631: PR #3631's commit abc1234 closes #3637, which another claim holds — that commit must be reworded to "Refs #3637" — not dispatching finisher-pr-3631/);
  assert.deepEqual(f.read().dispatched, []);
});

test("a commits read that fails or cannot be trusted whole is exit 2, naming the read, and writes nothing", (t) => {
  const manyCommits = (n) => Array.from({ length: n }, (_, i) => commit(`${String(i).padStart(7, "0")}aaa`, `commit ${i}`));
  const read = "dispatch finisher-pr-3606: could not look — gh pr view 3606 --json commits";
  const cases = [
    [(f) => failsOn(f.bin, "commits", 3606), new RegExp(`${read} exited 1`)],
    [(f) => committed(f.bin, 3606, "not json"), new RegExp(`${read} printed no list of commits`)],
    [(f) => committed(f.bin, 3606, "[]"), new RegExp(`${read} printed no list of commits`)],
    [(f) => committed(f.bin, 3606, '{"commits":"none"}'), new RegExp(`${read} printed no list of commits`)],
    [(f) => committed(f.bin, 3606, [{ messageHeadline: "x" }]), new RegExp(`${read} answered a commit with no oid; nothing written`)],
    [(f) => committed(f.bin, 3606, [{ oid: "abc1234", messageBody: "" }]), new RegExp(`${read} answered commit abc1234 with no message; nothing written`)],
    [(f) => committed(f.bin, 3606, manyCommits(100)), new RegExp(`${read} answered 100 or more commits, so the list may be cut off; nothing written`)],
  ];
  for (const [setup, why] of cases) {
    const f = fixture(t);
    f.put("3545", RULED_ROW);
    f.rule(3606, "3545", "yes", [3545]);
    setup(f);
    f.refused(["dispatch", "3606", "finisher-pr-3606"], why);
    assert.deepEqual(f.read().dispatched, []);
  }
  // One commit fewer than the cap is a whole list.
  const g = fixture(t);
  g.put("3545", RULED_ROW);
  g.rule(3606, "3545", "yes", [3545]);
  committed(g.bin, 3606, manyCommits(99));
  assert.equal(g.ok("dispatch", "3606", "finisher-pr-3606").agent, "fleet-finisher");
});

// A PR a run inherited carries no settled token, so its own tickets come off
// its head: a claim branch's ticket is that claim's own, in-progress or not.
const INHERITED_ROW = `PR#3606 · inherited (closes #3545) · review=member:review-pr-3606 · reviewed=${GATE_HEAD}:0/0/0:${GATE_RUN}`;

test("an inherited PR headed by a claim branch closes that claim's in-progress ticket and is dispatched; headed by no claim branch it is refused for a ticket another claim holds", (t) => {
  for (const head of ["implementer/3545", "implementer/3545-impl-3545", "implementer/3545-impl-3545-b"]) {
    const f = fixture(t);
    f.put("3606", INHERITED_ROW);
    closes(f.bin, 3606, [3545], head);
    issueLabelled(f.bin, 3545, ["in-progress"]);
    assert.equal(f.ok("dispatch", "3606", "finisher-pr-3606").agent, "fleet-finisher", head);
  }
  // A claim branch of another ticket makes #3546 the PR's own, so its failure
  // line comes beside the other claim's.
  for (const [head, own] of [["feature/topic", null], ["implementer/3546-impl-3546", 3546], ["implementer/3546", 3546], ["implementer/3545-impl-3546", null]]) {
    const f = fixture(t);
    f.put("3606", INHERITED_ROW);
    closes(f.bin, 3606, [3545], head);
    issueLabelled(f.bin, 3545, ["in-progress"]);
    const notClosed = own === null ? "" : `PR #3606 does not close #${own}, its own ticket — add "Closes #${own}" to its body \\(gh pr edit 3606 --body-file …\\); `;
    f.refused(["dispatch", "3606", "finisher-pr-3606"], new RegExp(`finisher-pr-3606: ${notClosed}PR #3606 closes #3545, which another claim holds — rephrase it as "Refs #3545"`));
    assert.deepEqual(f.read().dispatched, [], head);
  }
});

test("an inherited PR headed by a claim branch is refused while its body does not close that claim's ticket, and dispatched once it does; headed by no claim branch and closing nothing it is dispatched", (t) => {
  for (const head of ["implementer/3545-impl-3545", "implementer/3545-impl-3545-b"]) {
    const f = fixture(t);
    f.put("3606", INHERITED_ROW);
    closes(f.bin, 3606, [], head);
    f.refused(["dispatch", "3606", "finisher-pr-3606"], /finisher-pr-3606: PR #3606 does not close #3545, its own ticket — add "Closes #3545" to its body/);
    assert.deepEqual(f.read().dispatched, [], head);
    closes(f.bin, 3606, [3545], head);
    assert.equal(f.ok("dispatch", "3606", "finisher-pr-3606").agent, "fleet-finisher", head);
  }
  const f = fixture(t);
  f.put("3606", INHERITED_ROW);
  closes(f.bin, 3606, [], "feature/topic");
  assert.equal(f.ok("dispatch", "3606", "finisher-pr-3606").agent, "fleet-finisher");
});

test("a ticket that both a settled token and the PR's claim branch name is one own ticket: the body not closing it is one failure line, not two", (t) => {
  const f = fixture(t);
  f.put("3545", RULED_ROW);
  f.rule(3606, "3545");
  closes(f.bin, 3606, [], "implementer/3545-impl-3545");
  f.refused(["dispatch", "3606", "finisher-pr-3606"], /finisher-pr-3606: PR #3606 does not close #3545, its own ticket — add "Closes #3545" to its body \(gh pr edit 3606 --body-file …\) — not dispatching finisher-pr-3606/);
  assert.deepEqual(f.read().dispatched, []);
});

// The own tickets are a union: a settled token's ticket stays the PR's own when
// its head is another ticket's claim branch, so the claim's ticket is added to
// the token's, never put in its place.
test("a settled token's ticket stays the PR's own when its head is another ticket's claim branch: refused naming it while the body closes only the claim's ticket, dispatched once it closes both", (t) => {
  const f = fixture(t);
  f.put("3546", `impl-3546=PR#3606 · tier-ok=impl-3546:fleet-implementer-slow-high · reviewed=${GATE_HEAD}:0/0/0:${GATE_RUN}`);
  f.rule(3606, "3546");
  closes(f.bin, 3606, [3545], "implementer/3545-impl-3545");
  f.refused(["dispatch", "3606", "finisher-pr-3606"], /finisher-pr-3606: PR #3606 does not close #3546, its own ticket — add "Closes #3546" to its body \(gh pr edit 3606 --body-file …\) — not dispatching finisher-pr-3606/);
  assert.deepEqual(f.read().dispatched, []);
  closes(f.bin, 3606, [3545, 3546], "implementer/3545-impl-3545");
  assert.equal(f.ok("dispatch", "3606", "finisher-pr-3606").agent, "fleet-finisher");
  assert.deepEqual(f.read().dispatched, ["finisher-pr-3606"]);
});

test("an inherited PR headed by a claim branch is still refused for another claim's ticket, and only for that one", (t) => {
  const f = fixture(t);
  f.put("3606", INHERITED_ROW);
  closes(f.bin, 3606, [3545, 3637], "implementer/3545-impl-3545");
  issueLabelled(f.bin, 3545, ["in-progress"]);
  issueLabelled(f.bin, 3637, ["in-progress"]);
  // The claim's own #3545 is no failure line, so #3637's is the first and only one.
  f.refused(["dispatch", "3606", "finisher-pr-3606"], /ledger: finisher-pr-3606: PR #3606 closes #3637, which another claim holds — rephrase it as "Refs #3637" — not dispatching/);
  assert.deepEqual(f.read().dispatched, []);
});

test("an issue read that answers without a labels array refuses the finisher, naming the read, and writes nothing", (t) => {
  for (const answer of ['{"title":"issue 3637"}', '{"title":"issue 3637","labels":null}', '{"title":"issue 3637","labels":["in-progress"]}', '{"labels":[]}']) {
    const f = fixture(t);
    f.put("3545", RULED_ROW);
    f.rule(3606, "3545", "yes", [3545, 3637]);
    issueLabelled(f.bin, 3637, answer);
    f.refused(["dispatch", "3606", "finisher-pr-3606"], /dispatch finisher-pr-3606: could not look — gh issue view 3637 --json title,labels printed no (title|list of named labels)/);
    assert.deepEqual(f.read().dispatched, []);
  }
});

test("every ticket claiming the PR is checked against the body, not only the first", (t) => {
  const f = fixture(t);
  f.put("3545", RULED_ROW);
  f.put("3546", `impl-3546=PR#3606 · reviewed=${GATE_HEAD}:0/0/0:${GATE_RUN}`);
  f.rule(3606, "3545");
  closes(f.bin, 3606, [3545]);
  f.refused(["dispatch", "3606", "finisher-pr-3606"], /PR #3606 does not close #3546, its own ticket/);
});

test("a closing reference titled the PR's own record past surrounding whitespace still refuses the finisher", (t) => {
  const f = fixture(t);
  f.put("3545", RULED_ROW);
  f.rule(3606, "3545", "yes", [3545, 3637]);
  titled(f.bin, 3637, "  PR #3606 review: the suggestion band, checked ");
  f.refused(["dispatch", "3606", "finisher-pr-3606"], /finisher-pr-3606: PR #3606 closes #3637, its own suggestion-band record — rephrase the mention as "Refs #3637" or "issue #3637"/);
  assert.deepEqual(f.read().dispatched, []);
});

test("a gh pr view that fails refuses the finisher, naming the read, and writes nothing", (t) => {
  const f = fixture(t);
  f.put("3545", RULED_ROW);
  f.rule(3606, "3545");
  failsOn(f.bin, "pr", 3606);
  f.refused(["dispatch", "3606", "finisher-pr-3606"], /dispatch finisher-pr-3606: could not look — gh pr view 3606 --json closingIssuesReferences,url,headRefName exited 1/);
  assert.deepEqual(f.read().dispatched, []);
});

test("a gh issue view that fails refuses the finisher, naming the read, and writes nothing", (t) => {
  const f = fixture(t);
  f.put("3545", RULED_ROW);
  f.rule(3606, "3545");
  closes(f.bin, 3606, [3545]);
  failsOn(f.bin, "issue", 3545);
  f.refused(["dispatch", "3606", "finisher-pr-3606"], /dispatch finisher-pr-3606: could not look — gh issue view 3545 --json title,labels exited 1/);
  assert.deepEqual(f.read().dispatched, []);
});

// A closing reference counts only in the PR's own repository: one into another
// repository closes that repository's issue, whatever its number.
const FOREIGN = "other-org/other-repo";

test("a PR whose only reference to the ticket's number is another repository's is refused", (t) => {
  const f = fixture(t);
  f.put("3545", RULED_ROW);
  f.rule(3606, "3545");
  closes(f.bin, 3606, [ref(3545, FOREIGN)]);
  f.refused(["dispatch", "3606", "finisher-pr-3606"], /finisher-pr-3606: PR #3606 does not close #3545, its own ticket/);
  assert.deepEqual(f.read().dispatched, []);
});

test("another repository's reference numbered as the PR's suggestion-band record is never looked up", (t) => {
  const f = fixture(t);
  f.put("3545", RULED_ROW);
  f.rule(3606, "3545");
  closes(f.bin, 3606, [3545, ref(3637, FOREIGN)]);
  titled(f.bin, 3637, "PR #3606 review: the suggestion band, checked");
  assert.equal(f.ok("dispatch", "3606", "finisher-pr-3606").agent, "fleet-finisher");
  assert.deepEqual(ghCalls(f.bin).filter((c) => c.startsWith("issue view")), ["issue view 3545 --json title,labels"]);
});

test("a reference with a repository and no url, or an empty one, is placed by its repository", (t) => {
  const urlless = (repo) => {
    const { url: _url, ...r } = ref(3545, repo);
    return r;
  };
  for (const r of [urlless(), { ...ref(3545), url: "" }]) {
    const f = fixture(t);
    f.put("3545", RULED_ROW);
    f.rule(3606, "3545");
    closes(f.bin, 3606, [r]);
    assert.equal(f.ok("dispatch", "3606", "finisher-pr-3606").agent, "fleet-finisher");
  }
  // Another repository's: one named differently, one of the same name under
  // another owner, and one whose owner is a proper suffix of the PR's owner.
  for (const repo of [FOREIGN, "other-org/own-repo", "leet-test/own-repo"]) {
    const f = fixture(t);
    f.put("3545", RULED_ROW);
    f.rule(3606, "3545");
    closes(f.bin, 3606, [urlless(repo)]);
    f.refused(["dispatch", "3606", "finisher-pr-3606"], /PR #3606 does not close #3545, its own ticket/);
  }
});

test("a reference whose url is not its own issue's in the PR's repository is not the PR's own", (t) => {
  for (const url of ["https://github.com/fleet-test/own-repo/issues/9999", "https://github.com/fleet-test/own-repo-2/issues/3545"]) {
    const f = fixture(t);
    f.put("3545", RULED_ROW);
    f.rule(3606, "3545");
    closes(f.bin, 3606, [{ ...ref(3545), url }]);
    f.refused(["dispatch", "3606", "finisher-pr-3606"], /PR #3606 does not close #3545, its own ticket/);
    assert.deepEqual(f.read().dispatched, []);
  }
});

test("duplicate references to one of the PR's own issues look its title up once", (t) => {
  const f = fixture(t);
  f.put("3545", RULED_ROW);
  f.rule(3606, "3545");
  closes(f.bin, 3606, [3545, 3545]);
  assert.equal(f.ok("dispatch", "3606", "finisher-pr-3606").agent, "fleet-finisher");
  assert.deepEqual(ghCalls(f.bin).filter((c) => c.startsWith("issue view")), ["issue view 3545 --json title,labels"]);
});

test("a reference that cannot be placed or numbered refuses the finisher, naming the read, and writes nothing", (t) => {
  const { url: _url, repository: _repository, ...unplaced } = ref(3545);
  const blank = { ...ref(3545), url: "", repository: { ...ref(3545).repository, name: "" } };
  const { number: _number, ...unnumbered } = ref(3545);
  const unplacedWhy = /dispatch finisher-pr-3606: could not look — gh pr view 3606 --json closingIssuesReferences,url,headRefName answered a reference to #3545 with neither a url nor a repository; nothing written/;
  for (const [refs, why] of [
    [[unplaced], unplacedWhy],
    [[blank], unplacedWhy],
    [[unnumbered], /dispatch finisher-pr-3606: could not look — gh pr view 3606 --json closingIssuesReferences,url,headRefName answered a reference with no issue number; nothing written/],
  ]) {
    const f = fixture(t);
    f.put("3545", RULED_ROW);
    f.rule(3606, "3545");
    closes(f.bin, 3606, refs);
    f.refused(["dispatch", "3606", "finisher-pr-3606"], why);
    assert.deepEqual(f.read().dispatched, []);
    assert.deepEqual(ghCalls(f.bin).filter((c) => c.startsWith("issue view")), []);
  }
});

test("a PR url that is not PR M's own refuses the finisher, naming the read, and writes nothing", (t) => {
  const f = fixture(t);
  f.put("3545", RULED_ROW);
  f.rule(3606, "3545");
  const own = { closingIssuesReferences: [ref(3545)], headRefName: "feature/topic" };
  for (const body of [own, { ...own, url: prUrl(3607) }, { ...own, url: prUrl(36060) }, { ...own, url: `${prUrl(3606)}/files` }]) {
    writeFileSync(join(f.bin, "pr-3606.json"), JSON.stringify(body));
    f.refused(["dispatch", "3606", "finisher-pr-3606"], /dispatch finisher-pr-3606: could not look — gh pr view 3606 --json closingIssuesReferences,url,headRefName answered (without a usable url|url \S+\/pull\/(3607|36060|3606\/files), not PR #3606's)/);
    assert.deepEqual(f.read().dispatched, []);
  }
});

// The release-label gate, beside the closing-reference gate. A finisher's PR
// carries exactly one of patch, minor and major, or its repository defines
// none of them; anything else would run the finisher's duties only for it to
// halt at its label count. A Ticketless PR with none is let through: the
// finisher adds `patch`. A read that cannot answer refuses, naming the labels
// it could not read.
const UNTICKETED_ROW = `review=member:review-pr-3631 · reviewed=${GATE_HEAD}:0/0/0:${GATE_RUN}`;
const labelListCalls = (bin) => ghCalls(bin).filter((c) => c.startsWith("label list"));
// A ticket PR: PR #3606, the implementer PR of ticket #3545, ruled and closing it.
const ticketPr = (f) => {
  f.put("3545", RULED_ROW);
  f.rule(3606, "3545", "yes", [3545]);
  return 3606;
};

test("a Ticketless PR with no release label is dispatched, and a ticket PR with none is still refused", (t) => {
  for (const labels of [[], ["bug"]]) {
    const f = fixture(t);
    f.put("3631", UNTICKETED_ROW);
    labelled(f.bin, 3631, labels);
    assert.equal(f.ok("dispatch", "3631", "finisher-pr-3631").agent, "fleet-finisher", labels.join());
    assert.deepEqual(f.read().dispatched, ["finisher-pr-3631"], labels.join());
  }
  const ticket = fixture(t);
  ticket.put("3545", RULED_ROW);
  ticket.rule(3606, "3545", "yes", [3545]);
  labelled(ticket.bin, 3606, []);
  ticket.refused(["dispatch", "3606", "finisher-pr-3606"],
    /finisher-pr-3606: PR #3606 carries no release label \(patch, minor, major\) and closes #3545 — add exactly one/);
  assert.deepEqual(ticket.read().dispatched, []);
});

test("a Ticketless PR with several release labels is still refused", (t) => {
  const f = fixture(t);
  f.put("3631", UNTICKETED_ROW);
  labelled(f.bin, 3631, ["patch", "minor"]);
  f.refused(["dispatch", "3631", "finisher-pr-3631"], /PR #3631 carries more than one release label \(patch, minor\)/);
  assert.deepEqual(f.read().dispatched, []);
});

test("a PR with no release label whose only closing reference is its own suggestion-band record is refused for the record alone, being a Ticketless PR otherwise", (t) => {
  const f = fixture(t);
  f.put("3631", UNTICKETED_ROW);
  closes(f.bin, 3631, [3637]);
  titled(f.bin, 3637, "PR #3631 review: the suggestion band, checked");
  labelled(f.bin, 3631, []);
  f.refused(["dispatch", "3631", "finisher-pr-3631"],
    /finisher-pr-3631: PR #3631 closes #3637, its own suggestion-band record — rephrase the mention as "Refs #3637" or "issue #3637" — not dispatching finisher-pr-3631/);
  assert.deepEqual(f.read().dispatched, []);
});

test("a Ticketless PR closing a ticket another claim holds is refused, naming it, and one closing it unclaimed is dispatched", (t) => {
  const f = fixture(t);
  f.put("3631", UNTICKETED_ROW);
  labelled(f.bin, 3631, ["patch"]);
  closes(f.bin, 3631, [3637]);
  issueLabelled(f.bin, 3637, ["in-progress"]);
  f.refused(["dispatch", "3631", "finisher-pr-3631"],
    /finisher-pr-3631: PR #3631 closes #3637, which another claim holds — rephrase it as "Refs #3637" — not dispatching finisher-pr-3631/);
  assert.deepEqual(f.read().dispatched, []);
  issueLabelled(f.bin, 3637, ["bug"]);
  assert.equal(f.ok("dispatch", "3631", "finisher-pr-3631").agent, "fleet-finisher");
});

test("a finisher settled halted:human is accepted on the ledger, and the tick dispatches nothing for its PR", (t) => {
  const f = fixture(t);
  f.put("3631", UNTICKETED_ROW);
  labelled(f.bin, 3631, ["patch"]);
  f.ok("dispatch", "3631", "finisher-pr-3631");
  f.ok("settle", "finisher-pr-3631", "halted:human");
  const ledger = f.read();
  assert.match(ledger.rows[0], /finisher-pr-3631=halted:human/);
  const run = deriveRun({ rows: ledger.rows, dispatched: ledger.dispatched, drain: null },
    [{ number: 3631, labels: [{ name: "patch" }], closingIssuesReferences: [], headRefOid: GATE_HEAD, owned: true }], "ready-to-merge");
  assert.deepEqual([run.reviewDue, run.fixDue, run.unlabelled], [[], [], []], "a halt for a human is neither a re-review nor a repair");
  f.refused(["settle", "finisher-pr-3631", "halted:bogus"], /halted:<cause>/);
});

test("a PR with no release label that closes a ticket is refused, naming the tickets and picking no bump", (t) => {
  for (const [refs, named] of [[[3545], "#3545"], [[3545, 3600], "#3545, #3600"]]) {
    const f = fixture(t);
    f.put("3545", RULED_ROW);
    f.rule(3606, "3545", "yes", refs);
    labelled(f.bin, 3606, []);
    f.refused(["dispatch", "3606", "finisher-pr-3606"],
      new RegExp(`finisher-pr-3606: PR #3606 carries no release label \\(patch, minor, major\\) and closes ${named} — add exactly one, the bump its change calls for: gh pr edit 3606 --add-label <patch\\|minor\\|major> — not dispatching finisher-pr-3606`));
    assert.deepEqual(f.read().dispatched, []);
  }
});

test("a PR with no release label that closes nothing but is an implementer's is refused for its ticket and the label, picking no bump", (t) => {
  const f = fixture(t);
  f.put("3545", RULED_ROW);
  f.rule(3606, "3545");
  labelled(f.bin, 3606, []);
  f.refused(["dispatch", "3606", "finisher-pr-3606"],
    /finisher-pr-3606: PR #3606 does not close #3545, its own ticket .*; PR #3606 carries no release label \(patch, minor, major\) and closes no ticket, and is the implementer PR of #3545 — add exactly one, the bump its change calls for: gh pr edit 3606 --add-label <patch\|minor\|major> — not dispatching finisher-pr-3606/);
  assert.deepEqual(f.read().dispatched, []);
});

test("a PR with more than one release label is refused, naming each, and picking none", (t) => {
  for (const [labels, named] of [[["minor", "patch"], "patch, minor"], [["major", "minor", "patch"], "patch, minor, major"]]) {
    const f = fixture(t);
    f.put("3631", UNTICKETED_ROW);
    labelled(f.bin, 3631, labels);
    f.refused(["dispatch", "3631", "finisher-pr-3631"],
      new RegExp(`finisher-pr-3631: PR #3631 carries more than one release label \\(${named}\\) — exactly one may stay, and which is not picked here — not dispatching finisher-pr-3631`));
    assert.deepEqual(f.read().dispatched, []);
    // A label on the PR proves the repository defines it.
    assert.deepEqual(labelListCalls(f.bin), []);
  }
});

test("a PR with exactly one release label is recorded, whatever other labels it carries", (t) => {
  for (const labels of [["major"], ["bug", "minor"]]) {
    const f = fixture(t);
    f.put("3545", RULED_ROW);
    f.rule(3606, "3545", "yes", [3545]);
    labelled(f.bin, 3606, labels);
    assert.equal(f.ok("dispatch", "3606", "finisher-pr-3606").agent, "fleet-finisher");
    assert.deepEqual(f.read().dispatched, ["finisher-pr-3606"]);
    assert.deepEqual(labelListCalls(f.bin), []);
  }
});

// The label check reads the PR's labels once for the release labels, and
// the same read answers whether it still carries `ready-to-merge`: a finisher
// runs on a PR without it, and `fleet-event.mjs label-off` takes it off.
const labelReads = (bin, pr) => ghCalls(bin).filter((c) => c === `pr view ${pr} --json labels`);

test("a finisher is refused while its PR carries ready-to-merge, naming fleet-event.mjs label-off, writing nothing, and dispatches once the label is off", (t) => {
  for (const [name, pr, prepare] of [
    ["Ticketless", 3631, (f) => f.put("3631", UNTICKETED_ROW)],
    ["ticket", 3606, ticketPr],
    ["repair", 3631, (f) => f.put("3631", `${UNTICKETED_ROW} · finisher-pr-3631=halted:past-pin`)],
  ]) {
    const f = fixture(t);
    prepare(f);
    const member = name === "repair" ? "finisher-pr-3631-b" : `finisher-pr-${pr}`;
    labelled(f.bin, pr, ["patch", "ready-to-merge"]);
    const before = readFileSync(f.file, "utf8");
    f.refused(["dispatch", String(pr), member],
      new RegExp(`${member}: PR #${pr} carries ready-to-merge — a finisher runs on a PR without it: run \`fleet-event\\.mjs label-off ${pr}\`, then dispatch ${member} again — not dispatching ${member}`));
    assert.equal(readFileSync(f.file, "utf8"), before, `${name}: nothing written`);
    assert.deepEqual(labelReads(f.bin, pr), [`pr view ${pr} --json labels`], `${name}: the release-label read answers it, no read of its own`);
    labelled(f.bin, pr, ["patch"]);
    assert.equal(f.ok("dispatch", String(pr), member).agent, "fleet-finisher", name);
    assert.ok(f.read().dispatched.includes(member), name);
  }
});

test("a finisher is refused for the Label map's string for ready-to-merge, not the role's name", (t) => {
  const f = fixture(t);
  seedLabelMap(f.root, { roles: { "ready-to-merge": "queue ok" } });
  f.put("3631", UNTICKETED_ROW);
  labelled(f.bin, 3631, ["patch", "queue ok"]);
  f.refused(["dispatch", "3631", "finisher-pr-3631"], /PR #3631 carries queue ok — a finisher runs on a PR without it: run `fleet-event\.mjs label-off 3631`/);
  labelled(f.bin, 3631, ["patch", "ready-to-merge"]);
  assert.equal(f.ok("dispatch", "3631", "finisher-pr-3631").agent, "fleet-finisher", "a label the map does not call ready-to-merge is no queue label");
});

test("a ticket PR with no release label in a repository that defines none is recorded", (t) => {
  const f = fixture(t);
  ticketPr(f);
  labelled(f.bin, 3606, ["bug"]);
  defines(f.bin, ["bug", "ready-to-merge"]);
  assert.equal(f.ok("dispatch", "3606", "finisher-pr-3606").agent, "fleet-finisher");
  assert.deepEqual(labelListCalls(f.bin), ["label list --json name --limit 1000"]);
});

test("a label list that fills its limit with no release label refuses a ticket PR and a Ticketless PR alike, since it may be cut off", (t) => {
  const ticket = fixture(t);
  ticketPr(ticket);
  const ticketless = fixture(t);
  ticketless.put("3631", UNTICKETED_ROW);
  for (const [f, pr] of [[ticket, 3606], [ticketless, 3631]]) {
    labelled(f.bin, pr, []);
    defines(f.bin, Array.from({ length: 1000 }, (_, i) => `label-${i}`));
    f.refused(["dispatch", String(pr), `finisher-pr-${pr}`],
      new RegExp(`dispatch finisher-pr-${pr}: could not read the repository's labels — gh label list --json name --limit 1000 answered 1000 or more, so the list may be cut off before patch, minor, major; nothing written`));
    assert.deepEqual(f.read().dispatched, [], String(pr));
  }
});

test("a PR label read that fails or answers malformed refuses, saying the labels could not be read, and writes nothing", (t) => {
  const failing = fixture(t);
  failing.put("3631", UNTICKETED_ROW);
  failsOn(failing.bin, "labels", 3631);
  failing.refused(["dispatch", "3631", "finisher-pr-3631"],
    /dispatch finisher-pr-3631: could not read PR #3631's labels — gh pr view 3631 --json labels exited 1: gh stub: pr view 3631 labels failed; nothing written/);
  assert.deepEqual(failing.read().dispatched, []);
  for (const answer of ["not json", "{}", '{"labels":"patch"}', '{"labels":[{"title":"patch"}]}', '{"labels":[null]}', "null"]) {
    const f = fixture(t);
    f.put("3631", UNTICKETED_ROW);
    labelled(f.bin, 3631, answer);
    f.refused(["dispatch", "3631", "finisher-pr-3631"],
      /dispatch finisher-pr-3631: could not read PR #3631's labels — gh pr view 3631 --json labels printed no list of named labels: .*; nothing written/);
    assert.deepEqual(f.read().dispatched, []);
  }
});

test("a repository label read that fails or answers malformed refuses a ticket PR, saying the labels could not be read, and writes nothing", (t) => {
  const failing = fixture(t);
  ticketPr(failing);
  labelled(failing.bin, 3606, []);
  failsOn(failing.bin, "label", "list");
  failing.refused(["dispatch", "3606", "finisher-pr-3606"],
    /dispatch finisher-pr-3606: could not read the repository's labels — gh label list --json name --limit 1000 exited 1: gh stub: label list failed; nothing written/);
  assert.deepEqual(failing.read().dispatched, []);
  for (const answer of ["not json", "{}", '[{"title":"patch"}]', "[null]"]) {
    const f = fixture(t);
    ticketPr(f);
    labelled(f.bin, 3606, []);
    defines(f.bin, answer);
    f.refused(["dispatch", "3606", "finisher-pr-3606"],
      /dispatch finisher-pr-3606: could not read the repository's labels — gh label list --json name --limit 1000 printed no list of named labels: .*; nothing written/);
    assert.deepEqual(f.read().dispatched, []);
  }
});

test("a closing-reference failure and a release-label failure are named in one refusal", (t) => {
  const f = fixture(t);
  f.put("3545", RULED_ROW);
  f.rule(3606, "3545");
  labelled(f.bin, 3606, []);
  f.refused(["dispatch", "3606", "finisher-pr-3606"],
    /finisher-pr-3606: PR #3606 does not close #3545, its own ticket .*; PR #3606 carries no release label \(patch, minor, major\) and closes no ticket, and is the implementer PR of #3545 — .* — not dispatching finisher-pr-3606/);
});

// ── the rendered brief ───────────────────────────────────────────────────────
//
// `dispatch` records the brief a member is dispatched with, and refuses a
// member whose brief was never rendered for its role. These calls go through
// `bare`, which renders nothing on the member's behalf.

// A gate refusal: exit 2, the reason, no payload, the ledger's bytes as they
// were.
function refusedBare(f, args, why) {
  const before = f.bytes();
  const r = f.bare(...args);
  assert.equal(r.status, 2, `${args.join(" ")}: got exit ${r.status}\n${r.stderr}`);
  if (typeof why === "string") assert.ok(r.stderr.includes(why), `${args.join(" ")}: stderr was ${r.stderr}`);
  else assert.match(r.stderr, why, `${args.join(" ")}: stderr was ${r.stderr}`);
  assert.equal(r.stdout, "", `${args.join(" ")}: a refusal must not also emit a payload`);
  assert.equal(f.bytes(), before, `${args.join(" ")}: a refusal must not touch the ledger`);
  return r;
}

test("dispatch records on a fix-applier's entry, and no other's, the head origin's branch of its PR stands at", (t) => {
  const f = fixture(t);
  f.ok("dispatch", "324", "impl-324");
  f.ok("dispatch", "346", "fix-pr-346");
  assert.deepEqual(f.read().heads, { "fix-pr-346": f.originHead });
  assert.match(f.bytes(), new RegExp(`^- fix-pr-346 brief=[0-9a-f]{8} head=${f.originHead}$`, "m"));
  f.ok("settle", "fix-pr-346", "killed");
  assert.deepEqual(f.read().heads, { "fix-pr-346": f.originHead });
});

test("dispatch of a fix-applier whose head cannot be read is exit 2 naming the read, and writes nothing", (t) => {
  const f = fixture(t);
  f.ok("dispatch", "324", "impl-324");
  const git = (...args) => assert.equal(spawnSync("git", ["-C", f.root, ...args]).status, 0, args.join(" "));
  failsOn(f.bin, "pr", 346);
  f.refused(["dispatch", "346", "fix-pr-346"], /could not look — gh pr view 346 --json headRefName exited 1/);
  git("remote", "set-url", "origin", join(f.root, "no-such-origin"));
  f.refused(["dispatch", "347", "fix-pr-347"], /could not look — git ls-remote origin refs\/heads\/feature\/topic exited 128/);
  git("remote", "set-url", "origin", f.root);
  git("update-ref", "-d", "refs/heads/feature/topic");
  f.refused(["dispatch", "347", "fix-pr-347"], /git ls-remote lists no refs\/heads\/feature\/topic on origin/);
});

// A read held under the lock stalls every other writer.
test("dispatch of a fix-applier asks gh and git for the head before it takes the ledger lock", (t) => {
  const f = fixture(t);
  const log = join(f.dir, "reads");
  const note = (tool) => `if [ -e '${f.file}.lock' ]; then echo '${tool} locked'; else echo '${tool} free'; fi >> '${log}'`;
  writeExecStub(join(f.bin, "gh"), `#!/bin/sh\n${note("gh")}\nprintf '{"headRefName":"feature/topic"}\\n'\n`);
  // The fixture's git is a link to the real one, so it is replaced, not written through.
  const git = realpathSync(join(f.bin, "git"));
  rmSync(join(f.bin, "git"));
  writeExecStub(join(f.bin, "git"), `#!/bin/sh\nif [ "$1" = ls-remote ]; then ${note("git")}; fi\nexec '${git}' "$@"\n`);
  f.ok("dispatch", "346", "fix-pr-346");
  assert.deepEqual([...new Set(readFileSync(log, "utf8").trim().split("\n"))], ["gh free", "git free"]);
});

// A head the entry grammar cannot read back would make every later dispatch
// and settle refuse the ledger.
test("dispatch of a fix-applier onto a SHA-256 origin is exit 2 naming the head, and writes nothing", (t) => {
  const f = fixture(t);
  const sha256 = join(f.root, "sha256");
  assert.equal(spawnSync("git", ["init", "-q", "--object-format=sha256", sha256]).status, 0);
  const head = seedOrigin(sha256);
  assert.match(head, /^[0-9a-f]{64}$/);
  assert.equal(spawnSync("git", ["-C", f.root, "remote", "set-url", "origin", sha256]).status, 0);
  f.refused(["dispatch", "346", "fix-pr-346"], new RegExp(`origin as '${head}', not 40 lowercase hex; nothing written`));
});

test("dispatch refuses a member with no rendered brief, naming the render command for its family, and writes nothing", (t) => {
  const f = fixture(t);
  f.rule(346, "1", "yes", [324]);
  f.ok("dispatch", "324", "impl-324");
  f.ok("settle", "impl-324", "PR#346");
  for (const [args, member, role] of [
    [["dispatch", "412", "impl-412"], "impl-412", "implementer"],
    [["dispatch", "346", "fix-pr-346"], "fix-pr-346", "fix-applier"],
    [["dispatch", "346", "finisher-pr-346"], "finisher-pr-346", "finisher"],
    [["dispatch", "merge-bot"], "merge-bot-1", "merge-bot"],
  ]) {
    const sidecar = join(f.dir, "briefs", `${member}.json`);
    const r = refusedBare(f, args, `no rendered brief for ${member} — run \`dispatch-prompt.mjs render ${role} --member ${member} …\``);
    assert.ok(r.stderr.includes(`${sidecar} does not exist`), `${member}: the refusal names the sidecar it looked for: ${r.stderr}`);
    assert.equal(existsSync(sidecar), false, `${member}: a refusal renders nothing`);
  }
  assert.deepEqual(f.read().dispatched, ["impl-324=PR#346"]);
});

test("dispatch refuses a brief rendered for another role, naming both, and writes nothing", (t) => {
  const f = fixture(t);
  for (const role of ["fix-applier", "review-runner", "recipe-deriver"]) {
    renderBrief(f.dir, "impl-412", { role });
    refusedBare(f, ["dispatch", "412", "impl-412"], `is a brief for role "${role}", but impl-412 is dispatched as implementer`);
  }
  renderBrief(f.dir, "merge-bot-1", { sidecar: { role: undefined } });
  refusedBare(f, ["dispatch", "merge-bot"], "is a brief for role null, but merge-bot-1 is dispatched as merge-bot");
  // The other half of the gate: each family's own role is the one it accepts.
  renderBrief(f.dir, "impl-412", { role: "implementer" });
  assert.equal(f.bare("dispatch", "412", "impl-412").status, 0);
});

test("dispatch refuses a sidecar with no 64-hex sha256, or one that is no JSON object, and writes nothing", (t) => {
  const f = fixture(t);
  for (const sha256 of [undefined, "abc", "A".repeat(64), "g".repeat(64), "a".repeat(65), 42]) {
    renderBrief(f.dir, "impl-412", { sidecar: { sha256 } });
    refusedBare(f, ["dispatch", "412", "impl-412"], /carries no sha256 of 64 lowercase hex/);
  }
  const sidecar = join(f.dir, "briefs", "impl-412.json");
  writeFileSync(sidecar, "{ not json");
  refusedBare(f, ["dispatch", "412", "impl-412"], /impl-412\.json is not JSON/);
  for (const body of ["[]", "null", "\"implementer\""]) {
    writeFileSync(sidecar, body);
    refusedBare(f, ["dispatch", "412", "impl-412"], /impl-412\.json is not a JSON object/);
  }
});

test("dispatch refuses a sidecar whose brief file is missing, or does not hash to the sidecar's sha256, and writes nothing", (t) => {
  const f = fixture(t);
  const rendered = renderBrief(f.dir, "impl-412");
  rmSync(rendered.path);
  const r = refusedBare(f, ["dispatch", "412", "impl-412"], "no rendered brief for impl-412 — run `dispatch-prompt.mjs render implementer --member impl-412 …`");
  assert.ok(r.stderr.includes(`${rendered.path} does not exist`), `the refusal names the brief it looked for: ${r.stderr}`);

  writeFileSync(rendered.path, "NOT THE BRIEF HASHED\n");
  const edited = refusedBare(f, ["dispatch", "412", "impl-412"], `${rendered.path} hashes to `);
  assert.ok(edited.stderr.includes(`carries ${rendered.sha256}`), `the refusal names the sidecar's hash: ${edited.stderr}`);
  assert.ok(edited.stderr.includes("dispatch-prompt.mjs render implementer --member impl-412"), `the refusal names the render command: ${edited.stderr}`);

  // The other half of the gate: the brief as rendered is accepted.
  writeFileSync(rendered.path, "The brief for impl-412.\n");
  assert.equal(f.bare("dispatch", "412", "impl-412").status, 0);
});

test("a rendered brief is recorded as brief=<first 8 hex> on the ## Dispatched entry, the path and sha256 are printed, and settle keeps the brief", (t) => {
  const f = fixture(t);
  const text = "Implement ticket #412.\n";
  // Every field the renderer writes beside the two the gate reads is accepted as it is.
  const rendered = renderBrief(f.dir, "impl-412", { text, sidecar: { kind: null, args: { ticket: "412" } } });
  const out = f.bare("dispatch", "412", "impl-412");
  assert.equal(out.status, 0, out.stderr);
  assert.deepEqual(out.json.brief, { path: rendered.path, sha256: rendered.sha256 });
  assert.equal(readFileSync(out.json.brief.path, "utf8"), text, "the path printed is the brief the task call is handed");
  const hash = rendered.sha256.slice(0, 8);
  assert.match(f.bytes(), new RegExp(`\\n## Dispatched\\n\\n- impl-412 brief=${hash} agent=fleet-implementer-slow-high\\n`));
  assert.deepEqual(f.read().dispatched, ["impl-412"], "read's dispatched stays the member tokens every reader parses");
  assert.deepEqual(f.read().briefs, { "impl-412": hash });

  f.ok("settle", "impl-412", "PR#500");
  assert.match(f.bytes(), new RegExp(`\\n- impl-412=PR#500 brief=${hash} agent=fleet-implementer-slow-high\\n`), "settle rewrites the token and keeps its brief");
  // A fix-applier's brief carries a kind; the gate reads only role and sha256.
  const fix = renderBrief(f.dir, "fix-pr-500", { sidecar: { kind: "conflict", args: { pr: "500" } } });
  assert.deepEqual(f.bare("dispatch", "500", "fix-pr-500").json.brief, { path: fix.path, sha256: fix.sha256 });
  assert.deepEqual(f.read().dispatched, ["impl-412=PR#500", "fix-pr-500"]);
  assert.deepEqual(f.read().briefs, { "impl-412": hash, "fix-pr-500": fix.sha256.slice(0, 8) });
});

test("a ## Dispatched entry with no brief= still settles, and one whose brief= is malformed is refused as unparseable", (t) => {
  const legacy = fixture(t, "# Fleet run ledger\n\n## Rows\n\n- #7 impl-7\n\n## Dispatched\n\n- impl-7\n\n## Filed\n\n## Ruled\n");
  legacy.ok("settle", "impl-7", "killed");
  assert.match(legacy.bytes(), /\n## Dispatched\n\n- impl-7=killed\n/);
  assert.deepEqual(legacy.read().briefs, {});

  for (const entry of ["impl-7 brief=1234567", "impl-7 brief=ABCDEF12", "impl-7 brief=12345678 brief=12345678", "impl-7  brief=12345678"]) {
    const f = fixture(t, `# Fleet run ledger\n\n## Rows\n\n- #7 impl-7\n\n## Dispatched\n\n- ${entry}\n\n## Filed\n\n## Ruled\n`);
    f.refused(["settle", "impl-7", "killed"], new RegExp(`## Dispatched has an entry '${entry}' this grammar cannot parse`));
  }
});

test("a dispatch refused for a cause of its own names that cause, not the missing brief", (t) => {
  const f = fixture(t);
  f.ok("drain", "budget");
  refusedBare(f, ["dispatch", "5", "impl-5"], /the run is draining \(budget\)/);
  f.ok("dispatch", "6", "fix-pr-6");
  refusedBare(f, ["dispatch", "6", "fix-pr-6"], /fix-pr-6 was already dispatched this session/);
});

// A member's report under `<scratch>/reports` is the last run's claim about
// that member. Dispatch clears it, so a stale report cannot be read as the new
// run's. The scratch is read from the brief's sidecar, where dispatch-prompt.mjs
// records the arguments it rendered with.
const reportAt = (scratch, member) => join(scratch, "reports", `${member}.json`);
// When this run's controller was recorded, in the heartbeat file of the fixture
// whose `.fleet/` is `dir`: a report's age is judged against it.
const RUN_STARTED = Date.parse("2026-01-01T00:00:00Z");
const beginRun = (dir) => writeFileSync(join(dir, "heartbeat.json"), JSON.stringify({ controller: { pid: 1, lstart: "x", prior: "none", at: RUN_STARTED } }));
const writtenAt = (path, ms) => utimesSync(path, new Date(ms), new Date(ms));
// A report an earlier run left, under a scratch that sits in the fixture's `.fleet/`.
const staleReport = (scratch, member) => {
  mkdirSync(join(scratch, "reports"), { recursive: true });
  writeFileSync(reportAt(scratch, member), `{"member":"${member}","stale":true}\n`);
  writtenAt(reportAt(scratch, member), RUN_STARTED - 1000);
  beginRun(dirname(scratch));
};

test("dispatch clears the member's stale report, whatever the family", (t) => {
  const f = fixture(t);
  const scratch = join(f.dir, "scratch");
  for (const [member, ...args] of [["impl-412", "412", "impl-412"], ["fix-pr-413", "413", "fix-pr-413"], ["finisher-pr-414", "414", "finisher-pr-414"], ["merge-bot-1", "merge-bot"]]) {
    renderBrief(f.dir, member, { sidecar: { args: { scratch } } });
    staleReport(scratch, member);
    assert.equal(f.ok("dispatch", ...args).member, member);
    assert.equal(existsSync(reportAt(scratch, member)), false, `${member}'s stale report survived its dispatch`);
  }
});

test("a dispatch with no prior report is accepted, and a refused dispatch clears nothing", (t) => {
  const f = fixture(t);
  const scratch = join(f.dir, "scratch");
  renderBrief(f.dir, "impl-412", { sidecar: { args: { scratch } } });
  f.ok("dispatch", "412", "impl-412");
  staleReport(scratch, "impl-412");
  f.refused(["dispatch", "412", "impl-412"], /impl-412 was already dispatched this session/);
  assert.equal(existsSync(reportAt(scratch, "impl-412")), true);
});

// The member launched ahead of its ledger entry: its report is already this run's.
const bailed = (member) => JSON.stringify({ member, outcome: "bailed", pr: null, head: null, branch: "b", sizing: null, bailCause: "fixed", bailDetail: "already fixed", confirmation: [] });

test("dispatch keeps a report written since the controller record, however new the brief, and settle --from-report reads it", (t) => {
  const f = fixture(t);
  const scratch = join(f.dir, "scratch");
  const reports = join(scratch, "reports");
  mkdirSync(reports, { recursive: true });
  beginRun(f.dir);
  for (const [key, member, written] of [["412", "impl-412", RUN_STARTED], ["413", "impl-413", RUN_STARTED + 60_000]]) {
    writeFileSync(reportAt(scratch, member), bailed(member));
    writtenAt(reportAt(scratch, member), written);
    const { sidecar } = renderBrief(f.dir, member, { sidecar: { args: { scratch } } });
    writtenAt(sidecar, written + 60_000);
    const r = f.cli("dispatch", key, member);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stderr, new RegExp(`kept ${reportAt(scratch, member)}.*settle ${member} --from-report`));
    assert.equal(readFileSync(reportAt(scratch, member), "utf8"), bailed(member));
    assert.equal(f.ok("settle", member, "--from-report", "--reports", reports).outcome, "bailed");
  }
});

test("with a report on disk and no controller record, dispatch refuses, naming it, and writes nothing", (t) => {
  const f = fixture(t);
  const scratch = join(f.dir, "scratch");
  renderBrief(f.dir, "impl-412", { sidecar: { args: { scratch } } });
  mkdirSync(join(scratch, "reports"), { recursive: true });
  writeFileSync(reportAt(scratch, "impl-412"), bailed("impl-412"));
  const refused = () => {
    f.refused(["dispatch", "412", "impl-412"], new RegExp(`${reportAt(scratch, "impl-412")} is on disk.*no controller record`));
    assert.equal(readFileSync(reportAt(scratch, "impl-412"), "utf8"), bailed("impl-412"));
  };
  refused(); // no heartbeat file
  for (const state of ["not json", JSON.stringify({ acted: { at: 5 } }), JSON.stringify({ controller: { pid: 1, lstart: "x" } })]) {
    writeFileSync(join(f.dir, "heartbeat.json"), state);
    refused();
  }
});

test("a labelled PR's finisher with this run's report is refused with the whole recovery, and following it leaves nothing unrecorded", (t) => {
  const f = fixture(t);
  const scratch = join(f.dir, "scratch");
  const render = (member) => renderBrief(f.dir, member, { sidecar: { args: { scratch } } });
  render("finisher-pr-70");
  labelled(f.bin, 70, ["ready-to-merge", "patch"]);
  // An earlier run's report says nothing about who put the label on.
  staleReport(scratch, "finisher-pr-70");
  const plain = f.cli("dispatch", "70", "finisher-pr-70");
  assert.equal(plain.status, 2, plain.stderr);
  assert.match(plain.stderr, /carries ready-to-merge.*fleet-event\.mjs label-off 70/);
  assert.doesNotMatch(plain.stderr, /settle finisher-pr-70/);

  writtenAt(reportAt(scratch, "finisher-pr-70"), RUN_STARTED + 1000);
  f.refused(["dispatch", "70", "finisher-pr-70"],
    /label-off 70`.*ledger\.mjs dispatch 70 finisher-pr-70`.*no `task` call.*ledger\.mjs settle finisher-pr-70 failed`.*replacement finisher-pr-70-b/s);

  labelled(f.bin, 70, ["patch"]);
  f.ok("dispatch", "70", "finisher-pr-70");
  assert.equal(existsSync(reportAt(scratch, "finisher-pr-70")), true, "the original's report was removed");
  f.ok("settle", "finisher-pr-70", "failed");
  render("finisher-pr-70-b");
  f.ok("dispatch", "70", "finisher-pr-70-b");
  const ledger = f.read();
  assert.deepEqual(ledger.dispatched, ["finisher-pr-70=failed", "finisher-pr-70-b"]);
  const { recorded } = deriveRun({ rows: ledger.rows, dispatched: ledger.dispatched, drain: null }, [], "ready-to-merge");
  assert.deepEqual(unrecordedLines({ stems: ["finisher-pr-70", "finisher-pr-70-b"], recorded }), []);
});

test("the recovery names the replacement past a retired letter, and says when no letter is left", (t) => {
  const f = fixture(t, "# Fleet run ledger\n\n## Retired\n\n- finisher-pr-70-b\n");
  const scratch = join(f.dir, "scratch");
  labelled(f.bin, 70, ["ready-to-merge", "patch"]);
  for (const [member, next] of [["finisher-pr-70", /replacement finisher-pr-70-c/], ["finisher-pr-70-z", /replacement \(no retry letter is left\)/]]) {
    renderBrief(f.dir, member, { sidecar: { args: { scratch } } });
    staleReport(scratch, member);
    writtenAt(reportAt(scratch, member), RUN_STARTED + 1000);
    f.refused(["dispatch", "70", member], next);
  }
});

test("a labelled PR's finisher whose earlier report cannot be told apart is refused with the label left on", (t) => {
  const f = fixture(t);
  const scratch = join(f.dir, "scratch");
  const { sidecar } = renderBrief(f.dir, "finisher-pr-70", { sidecar: { args: { scratch } } });
  staleReport(scratch, "finisher-pr-70");
  writtenAt(reportAt(scratch, "finisher-pr-70"), RUN_STARTED + 1000);
  labelled(f.bin, 70, ["ready-to-merge", "patch"]);
  const keepsLabel = (why) => {
    const r = f.bare("dispatch", "70", "finisher-pr-70");
    assert.equal(r.status, 2, r.stderr);
    assert.match(r.stderr, why);
    assert.match(r.stderr, /leave the label on/);
    assert.doesNotMatch(r.stderr, /label-off/);
  };
  // No controller record to date the report by, its file's own fault named.
  writeFileSync(join(f.dir, "heartbeat.json"), "not json");
  keepsLabel(/no controller record saying when this run began \(the file is not JSON\)/);
  rmSync(join(f.dir, "heartbeat.json"));
  keepsLabel(/no controller record saying when this run began, so/);
  // A sidecar that is there and cannot be read says nothing about a report.
  beginRun(f.dir);
  writeFileSync(sidecar, "{\"role\"");
  keepsLabel(new RegExp(`cannot read ${sidecar}`));
  rmSync(sidecar);
  mkdirSync(sidecar);
  keepsLabel(new RegExp(`cannot read ${sidecar}: EISDIR`));
  // No sidecar at all is a member never rendered: the label comes off first.
  rmSync(sidecar, { recursive: true });
  const r = f.bare("dispatch", "70", "finisher-pr-70");
  assert.equal(r.status, 2, r.stderr);
  assert.match(r.stderr, /carries ready-to-merge.*fleet-event\.mjs label-off 70/);
});

test("a brief that does not hash to its sidecar refuses the dispatch and clears no report", (t) => {
  const f = fixture(t);
  const scratch = join(f.dir, "scratch");
  const b = renderBrief(f.dir, "impl-412", { sidecar: { args: { scratch } } });
  writeFileSync(b.path, "tampered\n");
  staleReport(scratch, "impl-412");
  f.refused(["dispatch", "412", "impl-412"], /hashes to/);
  assert.equal(existsSync(reportAt(scratch, "impl-412")), true);
});

test("a report that cannot be cleared refuses the dispatch, naming the path, and writes nothing", (t) => {
  const f = fixture(t);
  const scratch = join(f.dir, "scratch");
  renderBrief(f.dir, "impl-412", { sidecar: { args: { scratch } } });
  // A non-empty directory where the report file should be: unlink refuses it.
  mkdirSync(reportAt(scratch, "impl-412"), { recursive: true });
  writeFileSync(join(reportAt(scratch, "impl-412"), "kept"), "x");
  writtenAt(reportAt(scratch, "impl-412"), RUN_STARTED - 1000);
  beginRun(f.dir);
  f.refused(["dispatch", "412", "impl-412"], /cannot clear .*reports\/impl-412\.json/);
});

test("a brief whose sidecar names no scratch dispatches, says on stderr that the prior report was not cleared, and leaves it", (t) => {
  const f = fixture(t);
  const scratch = join(f.dir, "scratch");
  renderBrief(f.dir, "impl-412");
  staleReport(scratch, "impl-412");
  const r = f.cli("dispatch", "412", "impl-412");
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stderr, /impl-412's brief sidecar names no scratch, so its prior report was not cleared/);
  assert.equal(existsSync(reportAt(scratch, "impl-412")), true);
});

// The ledger runs with the fixture's directory as its cwd, so a relative
// `scratch` there would resolve onto the very report staleReport writes.
test("a sidecar scratch that is not an absolute path clears nothing, and dispatch says so", (t) => {
  const f = fixture(t);
  const scratch = join(f.dir, "scratch");
  for (const [key, member, value] of [["412", "impl-412", "scratch"], ["413", "impl-413", 123]]) {
    renderBrief(f.dir, member, { sidecar: { args: { scratch: value } } });
    staleReport(scratch, member);
    const r = f.cli("dispatch", key, member);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stderr, new RegExp(`${member}'s brief sidecar .*prior report was not cleared`));
    assert.equal(existsSync(reportAt(scratch, member)), true, `${member}'s report was removed`);
  }
});

test("a non-directory where `reports` would be holds no report, so dispatch proceeds", (t) => {
  const f = fixture(t);
  const scratch = join(f.dir, "scratch");
  renderBrief(f.dir, "impl-412", { sidecar: { args: { scratch } } });
  mkdirSync(scratch);
  writeFileSync(join(scratch, "reports"), "not a directory\n");
  assert.equal(f.ok("dispatch", "412", "impl-412").member, "impl-412");
});

test("two settled implementer tokens on one PR both owe the closing reference: refuses naming the one left out, and accepts once both are closed", (t) => {
  const { rule, put, refused, ok, bin } = fixture(t);
  rule(40, "10", "yes", [10]);
  put("10", "impl-10=PR#40 → PR#40");
  put("11", "impl-11=PR#40 → PR#40");
  refused(["dispatch", "40", "finisher-pr-40"], /#11/);
  closes(bin, 40, [10, 11]);
  assert.equal(ok("dispatch", "40", "finisher-pr-40").agent, "fleet-finisher");
});
