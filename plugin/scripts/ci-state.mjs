#!/usr/bin/env node
// Bind a CI run to a PR's head and report whether it is genuinely green.
//
// Replaces the four-way run-binding check restated in three fleet documents.
// The failure it prevents: `gh pr checks` aggregates conclusions ACROSS runs and
// reports a `pass` inherited from a cancelled run on a superseded SHA. Head-SHA
// binding alone misses it, because the head is right and only the conclusions
// belong elsewhere.
//
// Nothing here is cached. A rerun rewrites a run in place, so a conclusion can
// invert under a fixed run id with nothing pushed. The only safe design is to
// re-query at the moment of decision, which is what this script is for.

import { execFileSync } from "node:child_process";
import { gitEnv } from "./git-env.mjs";
import { makeDie, defineFlags, writeAll, ghBudget } from "./arg.mjs";
import { FleetDirUnresolvable } from "./fleet-dir.mjs";
import { CiWorkflowsUnreadable, readCiWorkflows } from "./ci-workflows.mjs";

const NAME = "ci-state";

// die()/arg()/numArg()/has() shared with the other fleet scripts — see
// arg.mjs for the fail-open and pipe-safety rationale.
// `base` below falls back with `||`, so a
// trailing `--base` (nothing after it) used to read as omitted and silently
// compare against the DEFAULT base — `ci-state.mjs --pr 5 --base` gave a
// real, wrong verdict at exit 0/1 with no refusal, reached here because THIS
// is the verdict the fleet gates on. die() also has to survive --quiet,
// which is the mode the controller's CI Monitor polls in.
const die = makeDie(NAME);
const { arg, args, numArg, has, sweep, stray } = defineFlags(die, {
  flags: {
    pr: "value",
    base: "value",
    "workflow-file": "value",
    "declare-no-ci": "bool",
    quiet: "bool",
  },
});

// `--quiet` suppresses the diagnostic stream (command echoes, per-job/per-field
// lines) and drops `jobs`, `missing` and `dropped` from the payload. The controller's CI
// Monitor (and, standalone, the reviewer's own watch loop) polls this hot, and
// none of that stream is acted on — `reasons` already names every failing job,
// and the exit code already encodes green/not-green. die() and the one-line
// verdict summary still print, so a caller loses nothing it decides on.
const quiet = has("quiet");
const vlog = (...a) => {
  if (!quiet) console.error(...a);
};

// The CI watcher and `fleet-event.mjs ci` take the last non-empty stderr line
// as why a reading is unusable, so every refusal ends on one line naming its
// own cause. An uncaught error would end on Node's version trailer instead,
// the same for every crash. The exit code stays the 1 Node gives a crash.
process.on("uncaughtException", (e) => {
  writeAll(2, `${e?.stack ?? e}\n\n${NAME}: crashed — ${String(e).replace(/\s+/g, " ")}\n`);
  process.exit(1);
});

// A refusal from an exhausted REST quota reached the same arm as every
// other gh read failure, so a caller could not tell an outage that clears on
// its own from a repo or token that will still be unreadable after any wait.
// The cause is only ever in gh's own stderr, which execFileSync BOTH forwards
// to our fd 2 and captures on the thrown error (measured) — so it is matched
// here without being reprinted, for the reason run() gives below: interpolating
// it emits every byte twice.
//
// Matched on the quota wording rather than on the 403 status, because 403 also
// carries refusals no amount of waiting clears. One expression spans the
// spellings a quota is refused with: the primary limit, the secondary one, and
// the abuse-detection wording GitHub used for that same secondary limit before
// renaming it — which a GitHub Enterprise Server predating the rename still
// emits, and this script does reach GHE (the behind probe passes --hostname).
//
// `abuse detection` in full, never a bare `abuse`: "disabled for abuse of
// GitHub's terms of service" is a permanent refusal, and the short form
// relabels it a blip that clears itself (measured).
const RATE_LIMITED = /rate limit|abuse detection/i;

// The outage payload, on stdout at the unchanged exit 2 — where this arm
// printed nothing at all. A caller reading only the exit code is unaffected;
// one parsing stdout gets a named cause instead of the empty capture
// `merge-gate.mjs` reads as `ci-unreadable` there: a probe that could not
// look, never a reading about the PR.
//
// It reports the refused query and nothing else. A quota refusal is a probe
// that could not look, so every field this script would otherwise observe is
// ABSENT rather than null. A null is a reading, and nothing here was read.
//
// Absence is what a direct reader needs: `merge-gate.mjs` gates every merge
// on this payload's own fields — `verdict`, `behind`, `missing`, the per-job
// conclusions, and each run's `runHeadSha` against `prHead` — and an absent `missing` refuses
// that gate where an empty array would have told it nothing was missing.
// board-gather.mjs is not that reader — it takes exit 2 as a failed read whatever
// was printed on the way out, and carries its previous CI value for the PR
// forward instead.
//
// Every write this script makes on its way out goes through arg.mjs's
// writeAll(), for die()'s reason in that file: on a pipe, console.log and
// console.error hand the bytes to an ASYNC stream, and process.exit()
// discards whatever is still queued rather than draining it. The kernel takes
// one pipe buffer synchronously and the rest is dropped, so a payload past
// that size is cut mid-JSON while the exit code arrives intact — the caller
// reading the code sees a normal verdict and the caller parsing stdout gets
// bytes it cannot parse. writeSync goes straight to the fd, which is what
// survives process.exit(). It also takes no newline of its own, which is why
// every call site below embeds its own trailing newline in the string it passes to writeAll().
//
// This file used to carry its own copy of that write loop, called
// emit(), and the copy had DRIFTED — of the three hand-mirrored copies it was
// the only one that never grew the retry cap, so a reader that stayed open
// but never drained left it spinning forever. That is what a comment reading
// "mirrors emit()" buys and what shared code buys instead. The loop, its cap
// and its 1ms Atomics.wait are arg.mjs's now.
//
// What stays this file's own is the exit-code contract those writes protect,
// and it is why writeAll's false return is ignored at every call site here.
// Once the bytes are lost they are lost; this script reserves exit 1 for
// not-green and 2 for could-not-answer, so a verdict that failed to WRITE
// must not also take the process down a different exit path and turn a
// missing answer into a wrong one. Losing a green verdict's bytes is bad;
// reporting green as not-green because the write failed is worse, and that is
// the trade this file made before the extraction and keeps after it.

function emitRateLimited(refusal) {
  const payload = {
    pr,
    verdict: "rate-limited",
    reasons: [`${refusal} — no CI state was read. A quota refusal clears on its own: re-probe rather than reading this as a CI verdict`],
  };
  writeAll(1, `${JSON.stringify(payload)}\n`);
}

// The one spawn both primitives below go through. Its child's env drops
// GIT_DIR and GIT_WORK_TREE (gitEnv()), and every child here is `gh`, which
// runs git itself to resolve the repository — `{owner}`/`{repo}` and, through
// `gh repo view`, the host — from the cwd's remotes. Either variable outranks
// that cwd: measured, `gh repo view` and `gh api repos/{owner}/{repo}` under
// an ambient GIT_DIR both answer for the repository it names, silently, at
// exit 0.
//
// `maxBuffer` defaults to execFileSync's own 1 MiB; only the workflow-tree
// reads pass a larger one (see graphql() below). `capture` keeps the child's
// stderr instead of forwarding it, for the one read whose failure can still
// turn out to be an answer (see graphql()).
//
// Every read is killed at GH_TIMEOUT_MS, so a `gh` that never answers fails
// on its caller's own path — run() dies ETIMEDOUT at exit 2, tryRun()'s
// behind-count stays unknown — never a call that does not return. 120 s: the
// longest reads here walk pages, the rulesets read's `--paginate` and the
// workflow-tree graphql reply that carries every workflow file at two
// commits. CI_STATE_GH_TIMEOUT can only shorten it (arg.mjs's ghBudget()).
const GH_TIMEOUT_MS = ghBudget(120, process.env.CI_STATE_GH_TIMEOUT);
function spawn(cmd, args, { maxBuffer, capture = false } = {}) {
  vlog(`$ ${cmd} ${args.join(" ")}`);
  return execFileSync(cmd, args, { encoding: "utf8", env: gitEnv(), timeout: GH_TIMEOUT_MS, ...(maxBuffer ? { maxBuffer } : {}), ...(capture ? { stdio: "pipe" } : {}) });
}

// Three disjoint shapes — Node-aborted (ENOENT/ENOBUFS), signal, exit.
const failureOf = (e) => e.code ?? (e.signal ? `killed by ${e.signal}` : `exit ${e.status}`);

// `recover(e)`, given, is handed a failed child and returns the stdout to use
// instead, or null when the failure stands. `why`, given, says what the
// failure leaves unanswerable.
function run(cmd, args, { maxBuffer, recover, why } = {}) {
  try {
    return spawn(cmd, args, { maxBuffer, capture: !!recover });
  } catch (e) {
    const recovered = recover?.(e);
    if (recovered != null) return recovered;
    // Names the cause, never the child's stderr — execFileSync forwarded it
    // already, so interpolating it emits every byte twice. A recoverable read
    // captured it instead, so that one is forwarded here, once, now that the
    // failure stands. `e.message` is the same string, not a fallback: Node
    // builds it as `Command failed: <cmd>\n<stderr>`.
    if (recover && e.stderr) writeAll(2, e.stderr);
    // A quota refusal names itself, in the payload and on the last stderr
    // line both, at the same exit code as every other cause.
    // `?? ""` stays — RegExp.test would coerce an absent stderr to the string
    // "undefined", which a future looser pattern could match. String() around
    // it does nothing: encoding: "utf8" above makes e.stderr a string whenever
    // a child ran, and test() ToString-coerces anything else regardless.
    if (RATE_LIMITED.test(e.stderr ?? "")) {
      const refusal = `${cmd} ${args[0]} ${args[1]} was refused by the GitHub API rate limit`;
      emitRateLimited(refusal);
      die(refusal);
    }
    die(`${cmd} failed: ${failureOf(e)}${why ? ` — ${why}` : ""}`);
  }
}

// One truncation rule for every raw gh value this script quotes into a
// refusal: cut at n chars behind a visible marker, shared by the non-JSON
// die below and by `saw` further down. An unmarked cut reads as the whole
// value — the length quoted is gh's, not this script's — so a bare
// `raw.trim().slice(0, n)` here would be exactly the lie `saw`'s own
// comment (below) declares unacceptable one screen away.
const cut = (s, n = 120) => (s.length > n ? `${s.slice(0, n)}… (truncated)` : s);

// Every gh read in this file is JSON, and a bare JSON.parse of a child's stdout
// fails OPEN: gh can exit 0 with a non-JSON body (a proxy's HTML error page is
// the measured case) and the uncaught SyntaxError exits 1 — which in THIS
// script is the code for not-green, so a crash renders as a CI verdict.
//
// The parse succeeding is not the shape succeeding: an error object where an
// array of runs is expected, a run view missing its jobs, parse cleanly and
// flow on unchecked until the first dereference throws — same exit-1-as-
// verdict failure, one layer further in. `shape`, given, is
// `(parsed) => string | null` — a reason the payload isn't what the caller
// is about to read, or null when it's fine — checked here so each call site
// declares what it expects instead of hand-rolling its own, the way the two
// siblings do: candidates.mjs's `!Array.isArray(rows)` and its per-row field
// check, ledger.mjs's "gh returned JSON that is not an issue list". Named
// rather than cited by line, since both files move. Parity with them is
// partial on purpose: those check the discriminating field of every row, the
// row-level checks here refuse on object-ness alone — see the next comment.
function runJson(cmd, args, shape, opts) {
  const raw = run(cmd, args, opts);
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    // The body goes on lines of its own, ahead of the refusal: it can span
    // lines and carry a request id that differs on every read.
    writeAll(2, `${cut(raw.trim())}\n`);
    die(`${cmd} ${args[0]} ${args[1]} returned no JSON`);
  }
  const problem = shape?.(parsed);
  if (problem) die(`${cmd} ${args[0]} ${args[1]} returned JSON but not the expected shape — ${problem}`);
  return parsed;
}

// Shared by every shape check below. The fields actually read off a row
// (r.headSha, j.name, ...) are bare property reads, safe on any object even
// one missing that field — undefined flows into a comparison or a String(),
// never a throw. Only a `null` throws on that first read — an array, string,
// number or boolean reads back `undefined` like any other missing field
// (measured). Refusing all of them is still right: none is a row, and the
// silent ones are the same failure one notch quieter, a wrong-shape reply
// read as a field-less one. Object-ness is the refusal, not each field's
// type — checking e.g. that a job's `conclusion` were a string would wrongly
// refuse a legitimate in-progress job, whose conclusion is `null`.
const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

// What a shape refusal is FOR is telling a reader what gh actually sent, and
// "missing <field>" told them the opposite of it. The two `gh pr view` field
// guards below each cover three faults at once — the key absent, the value an
// empty string, the value not a string — and the `jobs` guard two of the same
// kind, and every one of them printed a single identical "missing" line
// (measured), so a reader went hunting for a key gh had in fact
// returned as `""`, `42` or `null`. `saw` reports the value instead, and
// claims absence only when the key really is absent.
//
// `Object.hasOwn`, not `key in obj`: `in` answers for the prototype chain
// too, and throws outright on a non-object (measured: TypeError, "Cannot use
// 'in' operator"). Every call site refuses a non-object ahead of any field
// check, so `in` would work there today — but a field guard reordered past
// that refusal would turn this diagnostic into the very exit-1-as-verdict
// crash the shape checks exist to prevent, where `hasOwn` just answers
// `false`.
//
// JSON.stringify, not the raw value: it is what makes `""` visible at all and
// what tells the string `"42"` from the number 42. It always returns a string
// here — the value came from JSON.parse, and no JSON value stringifies to
// `undefined`. Cut through the shared `cut()` above — the same visible-
// marker rule the non-JSON die uses, because the length quoted here is
// gh's, not this script's, same as there.
const saw = (obj, key) => {
  if (!Object.hasOwn(obj, key)) return "the key is absent";
  const shown = JSON.stringify(obj[key]);
  return `got ${cut(shown)}`;
};

// `pr` was once validated for truthiness alone, so `--pr abc` survived to
// every payload site — each built `pr: Number(pr)`, and `JSON.stringify(NaN)`
// is `null`. The normal path is the worse of them: an unidentifiable payload
// at exit 0 with `verdict: "green"`, which is the verdict the fleet gates on.
// `pr` is that payload's only identifying field, and the fleet polls this
// script for several PRs at once — so a null there is not a cosmetic gap, it is
// a report that cannot be attributed to the PR it answered for. Reaching gh at
// all is the other harm: `gh pr view` resolves a non-numeric ref as a BRANCH,
// so `--pr abc` could return a genuine verdict for whatever PR that branch
// belongs to.
//
// The rule itself lives in arg.mjs's numArg(), because the identical
// shape was still live in this file's siblings and another spelling of it
// here is what the fix had to stop. What stays this file's own
// is the usage line below — absent and malformed are different mistakes, and
// numArg() refuses only the second.
//
// `=== null`, not `!pr`: numArg() returns a NUMBER, so `--pr 0` — a value the
// caller did give — would otherwise be answered with a usage line claiming
// `--pr` is required. `gh` answers it truthfully instead, as no such PR.
// numArg() also no longer needs the placement the old regex check did: that one had
// to sit below this die because test() coerces `null` to the string "null",
// and numArg() never tests a value it did not read. It still lands above
// sweep(), per arg.mjs — where both would refuse, the more specific wording
// wins — and still before the first gh read.
const pr = numArg("pr");
if (pr === null) {
  die(
    "usage: ci-state.mjs --pr <number> [--base main] " +
      "[--workflow-file <path>]… [--declare-no-ci] [--quiet]",
  );
}

const base = arg("base") || "main";
// --declare-no-ci is the caller's opt-out, never inferred: without it, a repo
// with no workflow file yields verdict=no-ci but still exits non-zero,
// so absence never silently reads as pass. Fits the argv-flag surface every
// other option here already uses, rather than a repo-committed marker file
// that would sit uncommitted or drift stale.
const declareNoCi = has("declare-no-ci");

// Every flag above is read by looking for its own name, so a name
// nothing reads was never looked for — `--basee main` left `base` on its
// default and this file returned a real, wrong verdict at exit 0/1. That is
// the verdict the fleet gates PR-green on. Placed below the reads, per
// arg.mjs, so `--base --quiet` keeps "--base needs a value"; still
// above the first gh call, which is the next statement.
//
// `--workflow-file` is read here rather than where its value is first needed,
// which is the whole reason the read is a statement of its own: measured,
// with it below the guards `--pr 42 --workflow-file --base main` refused with
// `unexpected argument 'main'` — naming --base's innocent value instead of
// the flag actually given wrong. Immediately above the sweep, not higher, so
// it cannot take the `--declare-no-ci=` refusal off the boolean guard that
// words it better.
const workflowFiles = args("workflow-file");

sweep();

// sweep() above only ever refuses a `--`-prefixed token, so a bare or
// single-dash stray rode along in silence — `--pr 42 basee main` ignored
// `basee`/`main` and still compared against the default base, the same
// fail-open harm sweep() closes for a misspelled FLAG name. This file takes no
// positional of its own, so any leftover token is one.
stray();

// The spawn primitive for the reads allowed to fail — the behind-count's own
// probes — answering null where run() would die.
function tryRun(cmd, args) {
  try {
    return spawn(cmd, args);
  } catch (e) {
    // Same discipline as run(), and it matters more here: --quiet suppresses
    // vlog entirely, so under the controller's Monitor this line is discarded
    // and the interpolated stderr would have been paid for and then thrown
    // away. Name the cause; the child's own bytes already reached the caller.
    vlog(`    ${NAME}: ${cmd} failed: ${failureOf(e)}`);
    return null;
  }
}

const WORKFLOWS_DIR = ".github/workflows";

// `--workflow-file` names a repo-relative path, read at both commits like a
// selected one, and may be given more than once. Each is split into the
// directory read and the entry picked out of it, so it travels the same tree
// shape the cache's selection does; the files named together live in one
// directory, because one tree is read per commit. A path that could leave the
// repository, or that names no directory, is refused before any read.
let wfDir = WORKFLOWS_DIR;
const flagEntries = [];
for (const given of workflowFiles) {
  const segs = given.replace(/^(?:\.\/)+/, "").split("/");
  if (given.startsWith("/") || segs.length < 2 || segs.some((s) => s === "" || s === "." || s === "..")) {
    die(`--workflow-file takes a repo-relative path such as ${WORKFLOWS_DIR}/ci.yml, read at the PR's head and base commits — got '${given}'`);
  }
  const entry = segs.pop();
  const dir = segs.join("/");
  if (flagEntries.length > 0 && dir !== wfDir) {
    die(`--workflow-file names files in two directories (${wfDir}, ${dir}) — the files named together are read from one directory`);
  }
  wfDir = dir;
  if (!flagEntries.includes(entry)) flagEntries.push(entry);
}

// --- The repository and its host -------------------------------------------
// Every read up to the run query is `gh api`, and `gh api` does NOT infer the
// host from the local remote the way `gh pr` and `gh run` do — on a GitHub
// Enterprise repo it silently 404s against github.com. So the host is named on
// every `gh api` call, and it is taken from gh's own resolution of the cwd's
// repository — the same resolution that fills `{owner}`/`{repo}` in those
// calls — never parsed out of a remote URL. gh already handles what a URL
// parse gets wrong: credentials in the URL (`https://x-access-token:…@host/`),
// ssh host aliases, and a repository whose remote is not named `origin`.
// A cwd gh resolves no repository from is exit 2: the question cannot be asked.
const repoView = runJson(
  "gh",
  ["repo", "view", "--json", "nameWithOwner,url"],
  (v) => {
    if (!isObject(v)) return "expected an object";
    if (typeof v.nameWithOwner !== "string" || !/^[^/\s]+\/[^/\s]+$/.test(v.nameWithOwner)) return `nameWithOwner is not owner/name (${saw(v, "nameWithOwner")})`;
    if (typeof v.url !== "string" || !URL.canParse(v.url) || !new URL(v.url).hostname) return `url carries no host (${saw(v, "url")})`;
    return null;
  },
  { why: "no GitHub repository resolves from this cwd's git remotes, so neither the PR nor its workflows can be read" },
);
const host = new URL(repoView.url).hostname;

// --- PR facts and both workflow trees, read at explicit commits -------------
// The workflow the expected jobs come from is read at the PR's own commits —
// the head the run is bound to and the base it merges into — never from the
// caller's working tree. A working tree answers for whatever is checked out
// in it: a PR worktree with the head's job set, a `main` checkout with the
// base's, stale or dirty, so one PR and one run used to read differently
// depending on who asked.
//
// One GraphQL query carries the PR fields and both trees. The head is
// addressed as `refs/pull/N/head`, which outlives the head branch (the PR's
// `headRef` reads null once the branch is deleted), and must resolve to
// `headRefOid` — any other commit means the head moved between the halves of
// one read, which is exit 2 rather than one commit's workflow judged against
// another's run.
//
// The base is the commit at `baseRefOid`. `baseRef.target` is the base
// branch's TIP, which is that commit only until the base advances: an open
// PR whose base moved on since its last push carries a `baseRefOid` behind
// the tip. When the two agree, the tree already read is the right one;
// otherwise a second read addresses `baseRefOid` itself and must answer for
// exactly that commit, or exit 2 — never the tip's tree in its place.

// Every commit's workflow directory is read as `file(path:)` — the tree entry
// at that path — because the entry's `type` is what tells a directory from
// anything else standing there: a file, or a submodule (`commit`), whose
// `object` reads back null exactly as a missing path's would.
const TREE_FRAGMENT =
  "fragment wf on GitObject { __typename ... on Tree { entries { name type object { __typename ... on Blob { text isTruncated } } } } }";
const DIR_ENTRY = "file(path: $dir) { type object { ...wf } }";
const PR_QUERY = `${TREE_FRAGMENT}
query($owner: String!, $name: String!, $pr: Int!, $dir: String!, $headExpr: String!) {
  repository(owner: $owner, name: $name) {
    pullRequest(number: $pr) {
      headRefName headRefOid baseRefName baseRefOid state mergeStateStatus
      baseRef { target { oid ... on Commit { ${DIR_ENTRY} } } }
    }
    head: object(expression: $headExpr) { oid ... on Commit { ${DIR_ENTRY} } }
  }
}`;
const BASE_QUERY = `${TREE_FRAGMENT}
query($owner: String!, $name: String!, $dir: String!, $baseExpr: String!) {
  repository(owner: $owner, name: $name) {
    base: object(expression: $baseExpr) { oid ... on Commit { ${DIR_ENTRY} } }
  }
}`;
// Where in each reply a `file` field sits, as GraphQL error paths spell it.
const HEAD_DIR = "repository.head.file";
const TIP_DIR = "repository.pullRequest.baseRef.target.file";
const BASE_DIR = "repository.base.file";

// `shape` here receives `data.repository`, the one object every query above
// answers inside; a reply without it is refused before `shape` runs. The
// query goes out on one line so its command echo stays one line too.
//
// A path that does not exist is not answered with a quiet null: `file(path:)`
// returns null AND a top-level `NOT_FOUND` error for it, and gh exits 1 on any
// reply carrying errors, printing that reply on stdout all the same
// (measured). That failure is the one that can be an answer: when every error
// in the reply is a NOT_FOUND on one of the `file` fields named in
// `absentAt`, the reply stands, and those paths come back in `notFound` — the
// only way a workflow directory is ever read as absent. Any other error, or a
// NOT_FOUND anywhere else (no such PR, no such repository), fails the read.
//
// The reply carries the text of every workflow file at up to two commits, so
// it gets a buffer sized for that rather than execFileSync's 1 MiB default:
// past the default the read dies ENOBUFS, and a repo whose workflows are
// merely large would get exit 2 where reading them off disk never did.
const TREE_READ_BYTES = 64 * 1024 * 1024;
function graphql(query, vars, absentAt, shape) {
  const fields = Object.entries(vars).flatMap(([k, v]) => [typeof v === "number" ? "-F" : "-f", `${k}=${v}`]);
  let notFound = [];
  const recover = (e) => {
    if (e.status !== 1) return null;
    let reply;
    try {
      reply = JSON.parse(e.stdout);
    } catch {
      return null;
    }
    const errors = isObject(reply) ? reply.errors : undefined;
    if (!Array.isArray(errors) || errors.length === 0) return null;
    const paths = errors.map((err) => (isObject(err) && err.type === "NOT_FOUND" && Array.isArray(err.path) ? err.path.join(".") : null));
    if (paths.some((p) => !absentAt.includes(p))) return null;
    notFound = paths;
    return e.stdout;
  };
  const repo = runJson(
    "gh",
    ["api", "graphql", "--hostname", host, "-F", "owner={owner}", "-F", "name={repo}", ...fields, "-f", `query=${query.replace(/\s+/g, " ")}`],
    (v) => {
      if (!isObject(v) || !isObject(v.data) || !isObject(v.data.repository)) return "expected an object carrying data.repository";
      return shape?.(v.data.repository) ?? null;
    },
    { maxBuffer: TREE_READ_BYTES, recover },
  ).data.repository;
  return { repo, notFound };
}

// One commit's workflow directory, from the `file` entry `commit` carries:
// the Tree, or null ONLY where GitHub said NOT_FOUND for exactly that path. A
// null with no such error is a reply this script does not understand, and an
// entry that is there but is not a directory, or carries no tree, is not an
// absence either.
function dirAt(commit, side, at, notFound) {
  const entry = isObject(commit) ? commit.file : undefined;
  if (entry === null && notFound.includes(at)) return null;
  if (!isObject(entry) || entry.type !== "tree" || !isObject(entry.object)) {
    die(`${wfDir} at the ${side} commit is not a readable directory (got ${cut(JSON.stringify(entry) ?? "nothing")})`);
  }
  return entry.object;
}

const headExpr = `refs/pull/${pr}/head`;
const prRead = graphql(PR_QUERY, { pr, dir: wfDir, headExpr }, [HEAD_DIR, TIP_DIR], (repo) => {
  const v = repo.pullRequest;
  if (!isObject(v)) return `pullRequest is not an object (${saw(repo, "pullRequest")})`;
  for (const [key, what] of [["headRefName", "the branch"], ["headRefOid", "the head sha"], ["baseRefName", "the base branch"], ["baseRefOid", "the base sha"]]) {
    if (typeof v[key] !== "string" || !v[key]) return `${key} (${what}) is not a non-empty string (${saw(v, key)})`;
  }
  return null;
});
const prInfo = prRead.repo.pullRequest;
const branch = prInfo.headRefName;
const prHead = prInfo.headRefOid;
const baseOid = prInfo.baseRefOid;
vlog(`    branch=${branch} head=${prHead} base=${prInfo.baseRefName}@${baseOid} state=${prInfo.state} mergeState=${prInfo.mergeStateStatus}`);

const headOid = prRead.repo.head?.oid;
if (headOid !== prHead) {
  die(`${headExpr} resolves to ${headOid ?? "nothing"}, not the PR head ${prHead} — the head moved mid-read; re-query rather than judge one commit's workflow against another's run`);
}

let baseTree;
const baseTip = prInfo.baseRef?.target;
if (isObject(baseTip) && baseTip.oid === baseOid && Object.hasOwn(baseTip, "file")) {
  baseTree = dirAt(baseTip, "base", TIP_DIR, prRead.notFound);
} else {
  const baseRead = graphql(BASE_QUERY, { dir: wfDir, baseExpr: baseOid }, [BASE_DIR]);
  const got = baseRead.repo.base?.oid;
  if (got !== baseOid) die(`the PR's base commit ${baseOid} reads back as ${got ?? "nothing"} — its workflow cannot be bound to it`);
  baseTree = dirAt(baseRead.repo.base, "base", BASE_DIR, baseRead.notFound);
}

// One tree entry's YAML text, or null when the blob cannot be read whole:
// absent, binary, or truncated by the API. A truncated text is not a shorter
// workflow, so it is never parsed.
const blobText = (entry) => {
  const o = entry.object;
  return isObject(o) && o.__typename === "Blob" && typeof o.text === "string" && o.isTruncated === false ? o.text : null;
};

// A commit's workflow directory as its tree entries: `[]` ONLY where that
// commit genuinely has none — no workflows directory (GitHub's NOT_FOUND for
// that path, see graphql()). Every other outcome is die() (exit 2, "could not
// be answered"): the path not a directory, an entry that is no object.
// Absence must be established, never inferred from a read that failed: a repo
// whose CI is merely misconfigured must never read as one with no CI.
function entriesOf(tree, side) {
  if (tree === null) return [];
  if (!isObject(tree) || tree.__typename !== "Tree" || !Array.isArray(tree.entries) || tree.entries.some((e) => !isObject(e))) {
    die(`${wfDir} at the ${side} commit is not a readable directory (got ${cut(JSON.stringify(tree) ?? "nothing")})`);
  }
  return tree.entries;
}

const isYaml = (e) => e.type === "blob" && /\.ya?ml$/.test(String(e.name));

// One named file of a commit's entries: `{ path, text }`, or null where that
// commit has no entry of that name. An entry whose text did not come back
// whole is die(): a truncated text is not a shorter workflow, and its job set
// must never be derived from half a file.
function workflowAt(entries, name, side) {
  const entry = entries.find((e) => e.name === name);
  if (!entry) return null;
  const text = blobText(entry);
  if (text === null) die(`cannot read ${wfDir}/${name} at the ${side} commit — not a file whose text came back whole`);
  return { path: `${wfDir}/${name}`, text };
}

// The workflow files at the base branch's TIP, sorted: whether the branch still
// holds one, and what the cache's candidates are compared against. The
// comparison is with the tip, not the PR's base commit: a PR whose base lacks a
// newly added workflow is not refused while the cache is current. The first
// reply already carries the directory, so reading it costs no call. Called only
// where the selection turns on it: a flag names its own files, and a base commit
// holding no workflow has already answered.
function tipYamls() {
  if (!isObject(baseTip) || !Object.hasOwn(baseTip, "file")) {
    die(`the base branch's tip carries no read of ${wfDir}, so neither whether it still holds a workflow file nor whether the cache's candidates match it can be established`);
  }
  return entriesOf(dirAt(baseTip, "base tip", TIP_DIR, prRead.notFound), "base tip")
    .filter(isYaml)
    .map((e) => `${WORKFLOWS_DIR}/${e.name}`)
    .sort();
}

// --- Which workflow files to judge ------------------------------------------
// Whether the repo has CI at all is the base's to say, its commit and its tip
// both: a PR adding a repo's first workflow still reads no-ci until that
// workflow is on the base. In this order:
//   1. `--workflow-file`, repeatable: those files. One naming a file the base
//      commit lacks is never no CI: exit 2, as is every way of failing to READ
//      a workflow (a directory that is not one, a blob not read whole).
//   2. No workflow YAML at the PR's base commit, or none at the base tip:
//      `no-ci`, whatever the cache holds and whether or not one exists. A base
//      branch that dropped its last workflow leaves the PR nothing to wait for,
//      and no selection could be written to judge it by. The tip's absence is
//      read, never inferred: a tip that cannot be read is exit 2.
//   3. Otherwise the cache's `selected`, once the cache's `candidates` equal
//      the workflow YAML at the base tip. A cache-selected file the PR's base
//      commit lacks was added to the base branch afterwards: it contributes no
//      expected jobs, and the PR is judged on the selected files its base has.
//      The PR is not rebased for that; after the merge bot's rebase its read
//      sees the current base, where that file's jobs are expected. A base
//      commit holding workflow files but none of the selected ones — each of
//      them added, renamed or replaced on the base branch since that commit —
//      leaves nothing to judge the PR on: exit 2, naming the rebase onto its
//      base branch.
//   4. Otherwise exit 2, naming `ci-workflows.mjs ensure`, which writes the
//      cache.
const baseEntries = entriesOf(baseTree, "base");
const baseYamls = baseEntries.filter(isYaml).map((e) => e.name);
let noCi = false;
// Under `no-ci`, the side of the base that holds no workflow file: "commit" or
// "tip".
let emptySide = null;
let selector = null;
let files = [];
if (flagEntries.length > 0) {
  selector = "flag";
  for (const entry of flagEntries) {
    if (!baseEntries.some((e) => e.name === entry)) {
      die(`${wfDir}/${entry} does not exist at the base commit ${baseOid} — an explicit --workflow-file is never read as no CI`);
    }
  }
  files = flagEntries;
} else if (baseYamls.length === 0 || tipYamls().length === 0) {
  // No workflows at the base commit, or none left on the base branch, so there
  // is no CI for ci-state to read. That is its own verdict (`no-ci`), never the
  // exit code reserved for "the question could not be answered".
  noCi = true;
  emptySide = baseYamls.length === 0 ? "commit" : "tip";
  vlog(`    no workflow files under ${WORKFLOWS_DIR}/ at the base ${emptySide} — no-ci verdict`);
} else {
  selector = "cache";
  let cache;
  try {
    cache = readCiWorkflows();
  } catch (e) {
    if (e instanceof FleetDirUnresolvable || e instanceof CiWorkflowsUnreadable) {
      die(`${e.message} — with workflow files at the base commit and no --workflow-file, the cache's selection says which to judge`);
    }
    throw e;
  }
  const atTip = tipYamls();
  const cached = [...cache.candidates].sort();
  if (atTip.length !== cached.length || atTip.some((p, i) => p !== cached[i])) {
    die(
      `the cache's candidates (${cached.join(", ")}) differ from the workflow files at the base tip (${atTip.join(", ")}) — the selection was made for another set: run \`ci-workflows.mjs ensure\`, the CI selector step`,
    );
  }
  const selectedNames = cache.selected.map((p) => p.slice(WORKFLOWS_DIR.length + 1));
  files = selectedNames.filter((n) => baseYamls.includes(n));
  const absent = selectedNames.filter((n) => !baseYamls.includes(n));
  if (absent.length) vlog(`    selected but absent at the base commit ${baseOid}, so contributing no expected jobs: ${absent.join(", ")}`);
  if (files.length === 0) {
    die(`the base commit ${baseOid} holds workflow files but none of the selected ones (${cache.selected.join(", ")}) — the PR needs a rebase onto its base branch and a push`);
  }
}

// --- Expected jobs ----------------------------------------------------------
// Never hardcoded: the expected set is derived from the CI workflow's `jobs:`
// block as it stands at the PR's two commits, read above — H, the reported
// job names at the head, and B, the reported names at the base. The run must
// carry every job in
//
//   expected = H ∪ (D ∩ required), where D = B − H
//
// D is what the PR's own diff drops, and `required` is every status-check
// context the base branch's rules still require — its rulesets and classic
// branch protection together. Both are in reported names, which is what a
// ruleset requires a context by: a PR that only renames a job drops the old
// name, and that name stays expected while a rule still requires it. So a PR
// may drop a CI job only once no rule a human owns still requires it:
// deleting a failing job is not a way to read green while the base still
// demands that job. A job the PR adds needs no clause of its own, since every
// job the run reports must succeed anyway.
// The rules are read only when some dropped job is also absent from the run;
// otherwise the answer cannot depend on them.
//
// A reader asking whether an empty `missing` is real should read that
// workflow at both commits for the current sets. They are deliberately not
// restated here: a set written into this comment is wrong the moment a job is
// added.
//
// Not built from the fleet's own prose instead: `integration-docker` — a job in
// the agent-brain repo's CI workflow, which is on an internal GHE host and so
// cannot be settled from this repo — is named nowhere under the plugin's own
// component dirs but here (`git grep -l integration-docker -- commands scripts
// skills` matches only this file), so a
// list built from those documents would have accepted a run missing it.
function expectedJobs(text, label) {
  // Reading the workflow the way GitHub reports it, by lines. A job is
  // reported under its key unless it sets a literal job-level `name:`; the
  // derivation compares the names `gh run view --json jobs` reports, so it
  // reads each job's reported name from its key or its `name:`, and refuses
  // what it cannot decode rather than guess:
  //
  //   - a `name:` that is not a plain single-line scalar or a simple quoted
  //     one (an expression, block scalar, flow value, anchor, alias, tag,
  //     null, a reserved indicator, a plain value holding `: `, a value
  //     continued on a deeper line, or a quoted value whose escapes would need
  //     real YAML decoding), or one set twice;
  //   - a job with `strategy:` or `uses:`, whose runs report as one job per
  //     matrix combination or as `caller / callee-job`, never as the key;
  //   - two jobs of one file reporting the same name, which one present job
  //     would satisfy twice;
  //   - a line at the two structural depths inside `jobs:` — job keys at two
  //     spaces, job properties at four — spelled any way but the plain `key:`
  //     form (`"b":`, `name :`, `<<: *x`), since a spelling this scanner
  //     cannot read could be the one that sets or changes a name;
  //   - a job whose first line is not at four spaces, or a property line
  //     before any job key, since properties at a depth this scanner does not
  //     read would go unread: a `name:` unmapped, a `strategy:` unrefused.
  //
  // The reader most likely to break this reading is the workflow itself, so the
  // same rule stands at that end: the NOTE heading the `rebase-check:` job in
  // this repo's `.github/workflows/ci.yml`.
  const jobs = [];
  let inJobs = false;
  let job = null;
  // What the next line that is neither blank nor a comment must satisfy: the
  // first under a job key opens its properties at four spaces, and the one
  // after a `name:` does not continue its value deeper.
  let after = null;
  const refuse = (what) => die(`${label}: ${what}`);
  for (const [i, raw] of text.split("\n").entries()) {
    const line = raw.replace(/\r$/, "");
    if (/^jobs:\s*$/.test(line)) {
      inJobs = true;
      continue;
    }
    if (inJobs && /^[A-Za-z]/.test(line)) break; // next top-level key ends the section
    if (!inJobs || /^\s*(#.*)?$/.test(line)) continue;
    const at = `line ${i + 1} (${JSON.stringify(line.trim())})`;
    const indent = line.match(/^[ \t]*/)[0];
    if (after === "key" && indent !== "  " && indent !== "    ") refuse(`${at} is the first line under job '${job.key}' and is not indented four spaces — job properties at any other depth are ones this derivation cannot read`);
    if (after === "name" && indent.length > 4) refuse(`${at} continues the 'name:' of job '${job.key}' on a deeper line — a multi-line value this derivation cannot decode`);
    after = null;
    if (/^ {2}\S/.test(line)) {
      const m = line.match(/^ {2}([A-Za-z0-9_-]+):\s*$/);
      if (!m) refuse(`${at} is at a job key's depth inside 'jobs:' and is not a plain \`key:\` — a spelling this derivation cannot read`);
      job = { key: m[1], name: null };
      jobs.push(job);
      after = "key";
    } else if (/^ {4}\S/.test(line)) {
      if (/^ {4}-(\s|$)/.test(line)) continue; // an unindented `steps:` list, never a job property
      const m = line.match(/^ {4}([A-Za-z0-9_-]+):(\s.*)?$/);
      if (!m) refuse(`${at} is at a job property's depth inside 'jobs:' and is not a plain \`key:\` — a spelling this derivation cannot read`);
      if (job === null) refuse(`${at} is at a job property's depth before any job key inside 'jobs:' — jobs keyed at a depth this derivation cannot read`);
      if (m[1] === "strategy") refuse(`job '${job.key}' sets 'strategy:' (a matrix job) — its runs report one job per combination, never the key, so they cannot be matched to it`);
      if (m[1] === "uses") refuse(`job '${job.key}' calls a reusable workflow ('uses:') — its runs report as 'caller / callee-job', never the key, so they cannot be matched to it`);
      if (m[1] === "name") {
        if (job.name !== null) refuse(`job '${job.key}' sets 'name:' twice`);
        job.name = decodeJobName(job.key, m[2] ?? "", refuse);
        after = "name";
      }
    }
  }
  if (jobs.length === 0) die(`derived zero jobs from ${label} — refusing to answer`);
  const reported = new Map();
  for (const j of jobs) {
    const name = j.name ?? j.key;
    if (reported.has(name)) refuse(`jobs '${reported.get(name)}' and '${j.key}' both report the name '${name}' — one present job would satisfy both`);
    reported.set(name, j.key);
  }
  return [...reported.keys()];
}

// A job-level `name:` value as the name GitHub reports. Decoded only when it
// is a plain single-line scalar (a trailing ` #…` comment removed) or a single-
// or double-quoted one whose content holds no ` #`, no backslash and no `''`;
// anything else is refused through `refuse`. Not the top-level `NAME_LINE`
// regex `describeWorkflow` reads in ci-workflows.mjs, which cuts `"Build #1"`
// to `Build` and unescapes nothing.
function decodeJobName(key, rest, refuse) {
  const value = rest.trim();
  const no = (why) => refuse(`job '${key}' sets a 'name:' this derivation cannot decode (${why}): ${JSON.stringify(value)}`);
  if (value === "" || value.startsWith("#") || /^(null|Null|NULL|~)(\s+#.*)?$/.test(value)) no("empty");
  if (value.includes("${{")) no("a `${{` expression");
  const first = value[0];
  if (first === "|" || first === ">") no("a block scalar");
  if (first === "{" || first === "[") no("a flow value");
  if (first === "&") no("an anchor");
  if (first === "*") no("an alias");
  if (first === "!") no("a tag");
  if (first === '"' || first === "'") {
    const close = value.indexOf(first, 1);
    if (close === -1) no("an unterminated quoted value");
    const content = value.slice(1, close);
    if (content.includes(" #")) no("a quoted value containing ' #'");
    if (content.includes("\\")) no("a quoted value containing a backslash");
    if (first === "'" && value[close + 1] === "'") no("a quoted value containing ''");
    if (!/^(\s*|\s+#.*)$/.test(value.slice(close + 1))) no("content after the closing quote");
    if (content === "") no("empty");
    return content;
  }
  if (/^(%|@|`|-\s|\?\s|:\s)/.test(value)) no("a reserved indicator");
  const plain = value.replace(/\s+#.*$/, "");
  if (/:(\s|$)/.test(plain)) no("a plain value containing ': '");
  return plain;
}

// The status-check contexts the base branch's rules require: every active
// ruleset's `required_status_checks` rule, plus classic branch protection's
// own list. Both are read because either alone can miss a requirement — a
// branch protected the classic way shows nothing under its rulesets. A
// dropped job counts as required when its reported name equals a context exactly; the
// app a context is pinned to plays no part. Either read failing is exit 2,
// never an empty set: an empty set would let every dropped job go.
function requiredContexts(branchName) {
  const rulesPath = `repos/{owner}/{repo}/rules/branches/${branchName}`;
  const pages = runJson("gh", ["api", rulesPath, "--hostname", host, "--paginate", "--slurp"], (v) => {
    if (!Array.isArray(v) || v.some((page) => !Array.isArray(page))) return "expected pages of rules";
    const rules = v.flat();
    const bad = rules.findIndex(
      (r) =>
        !isObject(r) ||
        (r.type === "required_status_checks" &&
          (!Array.isArray(r.parameters?.required_status_checks) ||
            r.parameters.required_status_checks.some((c) => !isObject(c) || typeof c.context !== "string"))),
    );
    return bad === -1 ? null : `rule ${bad} is not an object, or a required_status_checks rule without a list of contexts`;
  });
  const required = new Set();
  for (const rule of pages.flat()) {
    if (rule.type !== "required_status_checks") continue;
    for (const c of rule.parameters.required_status_checks) required.add(c.context);
  }
  const protection = runJson("gh", ["api", `repos/{owner}/{repo}/branches/${branchName}`, "--hostname", host], (v) => {
    if (!isObject(v) || !isObject(v.protection)) return `expected a branch carrying a protection object (${isObject(v) ? saw(v, "protection") : "not an object"})`;
    const checks = v.protection.required_status_checks;
    if (checks === undefined) return null;
    if (!isObject(checks) || !Array.isArray(checks.contexts) || checks.contexts.some((c) => typeof c !== "string")) {
      return `protection.required_status_checks.contexts is not a list of strings (${saw(v.protection, "required_status_checks")})`;
    }
    return null;
  }).protection;
  for (const c of protection.required_status_checks?.contexts ?? []) required.add(c);
  vlog(`    required by ${branchName}'s rules (${required.size}): ${[...required].join(", ")}`);
  return required;
}

// --- Find the run bound to this head --------------------------------------
// `--limit 1` is wrong: the newest run on a branch is frequently a label or
// policy workflow, which hides the CI result entirely. Filter by workflow, then
// match the head, then take the newest survivor of each event.
//
// Skipped entirely under no-ci: there is no workflow to bind a run to, and
// asking anyway would spend the already-tight REST budget on a
// question this repo cannot answer either way.
const reasons = [];
const jobs = [];
const missing = [];
const dropped = [];
const runs = [];
if (noCi) {
  reasons.push(
    declareNoCi
      ? `no workflow files under ${WORKFLOWS_DIR}/ at the base ${emptySide} — --declare-no-ci passed, gating on the caller's verified suite run instead`
      : `no workflow files under ${WORKFLOWS_DIR}/ at the base ${emptySide} — pass --declare-no-ci once this repo is verified to gate on the reviewer's own suite run instead; absence never means pass`,
  );
} else {
  // Derived here rather than above the no-ci fork: the job sets are read on
  // this arm alone. Kept as this arm's first statements — expectedJobs()
  // refuses on an underivable workflow at either commit, and that refusal
  // belongs before any run query rather than after it. Per file: each file's
  // expected jobs come from that file's own `jobs:` block.
  const headEntries = entriesOf(dirAt(prRead.repo.head, "head", HEAD_DIR, prRead.notFound), "head");
  const plan = files.map((name) => {
    const baseWf = workflowAt(baseEntries, name, "base");
    const baseJobs = expectedJobs(baseWf.text, `${baseWf.path} at the base commit`);
    const headWf = workflowAt(headEntries, name, "head");
    const headJobs = headWf === null ? [] : expectedJobs(headWf.text, `${headWf.path} at the head commit`);
    const droppedByHead = baseJobs.filter((j) => !headJobs.includes(j));
    vlog(`    ${name}: head jobs (${headJobs.length}): ${headJobs.join(", ") || "none — no such workflow at the head"}`);
    if (droppedByHead.length) vlog(`    ${name}: dropped by the head (${droppedByHead.length}): ${droppedByHead.join(", ")} — still expected where a base rule requires them`);
    return { name, headJobs, droppedByHead };
  });
  // The base rules, read the first time some file's dropped job is also absent
  // from its run, and never again.
  let requiredRead = null;
  const requiredByBase = () => (requiredRead ??= requiredContexts(prInfo.baseRefName));
  const bySecond = (createdAt) => {
    // GitHub's createdAt is already whole-second precision; this guards
    // against any future sub-second drift silently hiding a genuine tie.
    const s = String(createdAt);
    const m = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})/.exec(s);
    return m ? m[1] : s;
  };
  // Recency is the primary key — a newer run always outranks an older one,
  // tied or not. The tie-break below fires ONLY when createdAt is equal to
  // the second: two runs GitHub started in the same instant (measured: both
  // 6 jobs green — one `cancelled`, one `completed`, and the
  // stable sort below previously let API order pick the loser). Ranking
  // conclusion ahead of createdAt here would let an older completed run beat
  // a newer in-progress one on an unrelated, untied pair — a fresh
  // regression, not a fix — so conclusion only ever compares
  // within a tie.
  const compareRuns = (x, y) => {
    const byCreatedAt = bySecond(y.createdAt).localeCompare(bySecond(x.createdAt));
    if (byCreatedAt !== 0) return byCreatedAt;
    // `status` is the run's LIFECYCLE (queued/in_progress/completed) and is
    // NOT the outcome — a cancelled run reports status:"completed",
    // conclusion:"cancelled", same as a successful one. Ranking a completed
    // run's success against its cancellation on status here (as an earlier
    // draft of this fix did) could never actually prefer the successful one
    // over the cancelled sibling, because both share status:"completed".
    // Rank a completed run's outcome on `conclusion` instead — see below
    // for why the still-running middle tier ranks on `status` instead.
    const rank = (r) => {
      if (r.conclusion === "success" || r.conclusion === "skipped") return 0;
      // Still running: no conclusion yet. `status` is this run's lifecycle
      // field (queued/in_progress/completed) and is authoritative for "not
      // done yet" — checked alone, not paired with a conclusion check.
      // An earlier version additionally required `r.conclusion === null`,
      // but live `gh run list --json conclusion` reports an empty string
      // `""` for a non-completed run, never `null` — that extra
      // check silently never matched, so a still-running run fell through
      // to the bottom tier below, indistinguishable from a failed/
      // cancelled one. `status !== "completed"` alone is both sufficient
      // (only a completed run has a real conclusion to rank on) and
      // immune to whichever falsy shape gh chooses for "no conclusion yet".
      if (r.status !== "completed") return 1;
      return 2;
    };
    const byConclusion = rank(x) - rank(y);
    if (byConclusion !== 0) return byConclusion;
    // Last resort once createdAt (to the second) and conclusion rank both
    // agree — total determinism, never expected to matter in practice.
    // Numeric, not string, compare: "9" sorts ahead of "10" lexicographically
    // but the higher/most-recent id is 10.
    return Number(y.databaseId) - Number(x.databaseId);
  };
  for (const f of plan) {
    const listed = runJson(
      "gh",
      ["run", "list", "--branch", branch, "--workflow", f.name, "--limit", "30", "--json", "databaseId,headSha,status,conclusion,event,createdAt"],
      (v) => {
        if (!Array.isArray(v)) return "expected an array of runs";
        const bad = v.findIndex((r) => !isObject(r));
        return bad === -1 ? null : `run list row ${bad} is not an object`;
      },
    );
    const matching = listed.filter((r) => r.headSha === prHead).sort(compareRuns);
    if (matching.length === 0) {
      // One entry per judged file with no run on the head: its fields stay
      // null, which says nothing was bound.
      runs.push({ workflowFile: f.name, event: null, runId: null, attempt: null, runHeadSha: null, status: null, conclusion: null });
      reasons.push(`${f.name}: no run whose headSha equals the PR head ${prHead}`);
      continue;
    }
    // One run per event, not one per file. A workflow that triggers on both
    // `push` and `pull_request` starts two runs on one head: the push run
    // builds the head commit, the pull_request run builds the merge with the
    // base. They carry the same jobs, so the newest run across events would let
    // a red merged-tree run hide behind a green push run. Each event's own
    // newest run (compareRuns order, same-second tie-break included) must be
    // green. `matching` is already in that order, so a group's first row is
    // its pick, and the groups come out in the order of their picks.
    const byEvent = new Map();
    for (const r of matching) {
      const key = r.event ?? null;
      if (!byEvent.has(key)) byEvent.set(key, []);
      byEvent.get(key).push(r);
    }
    for (const [event, group] of byEvent) {
      const where = event === null ? f.name : `${f.name} (${event})`;
      const note = (text) => reasons.push(`${where}: ${text}`);
      const chosen = group[0];
      // A tie-break note is NOT pushed into `reasons` — reasons drives the
      // green/not-green verdict below, and disambiguating between otherwise-
      // identical candidates must never turn a green board red on its own.
      // It goes to stderr unconditionally, like the verdict summary further
      // down, rather than behind `vlog`/`--quiet`: the callers most likely to
      // hit this — hot pollers that pass `--quiet` — are exactly the ones who
      // need to know the pick required disambiguation rather than being the
      // one unambiguous match.
      const tiedAtCreatedAt = group.filter((r) => bySecond(r.createdAt) === bySecond(chosen.createdAt));
      if (tiedAtCreatedAt.length > 1) {
        const others = tiedAtCreatedAt
          .filter((r) => r.databaseId !== chosen.databaseId)
          .map((r) => `#${r.databaseId} (${r.status}/${r.conclusion ?? "null"})`)
          .join(", ");
        writeAll(
          2,
          `${NAME}: run selection tie-break — ${where}: ${tiedAtCreatedAt.length} runs share head ${prHead} and createdAt ${bySecond(chosen.createdAt)}; chose #${chosen.databaseId} (${chosen.status}/${chosen.conclusion ?? "null"}) over ${others}\n`,
        );
      }
      // Re-query the run itself. The list's conclusion is a second read from a
      // different moment; the authoritative job list is this one.
      const view = runJson(
        "gh",
        ["run", "view", String(chosen.databaseId), "--json", "jobs,attempt,status,conclusion,headSha"],
        (v) => {
          if (!isObject(v)) return "expected an object";
          if (!Array.isArray(v.jobs)) return `jobs is not an array (${saw(v, "jobs")})`;
          const bad = v.jobs.findIndex((j) => !isObject(j));
          return bad === -1 ? null : `job entry ${bad} is not an object`;
        },
      );
      const entry = { workflowFile: f.name, event, runId: chosen.databaseId, attempt: view.attempt, runHeadSha: view.headSha, status: view.status, conclusion: view.conclusion };
      runs.push(entry);
      const runJobs = view.jobs.map((j) => ({
        workflowFile: f.name,
        event,
        name: j.name,
        status: j.status,
        conclusion: j.conclusion ?? null,
      }));
      jobs.push(...runJobs);
      for (const j of runJobs) vlog(`    ${where}: ${j.name}: ${j.status}/${j.conclusion ?? "-"}`);
      vlog(`    ${where}: attempt=${entry.attempt} runHeadSha=${entry.runHeadSha} status=${entry.status} conclusion=${entry.conclusion}`);

      if (entry.runHeadSha !== prHead) note(`run headSha ${entry.runHeadSha} != PR head ${prHead}`);
      if (entry.status !== "completed") note(`run status is ${entry.status}, not completed`);

      const present = new Set(runJobs.map((j) => j.name));
      // A job the head dropped and the run lacks is excused only where no base
      // rule still requires it, and only that case pays for reading the rules.
      const absentDropped = f.droppedByHead.filter((j) => !present.has(j));
      const required = absentDropped.length ? requiredByBase() : new Set();
      const stillRequired = absentDropped.filter((j) => required.has(j));
      // `missing` and `dropped` name a `file:job` once per file, however many
      // events' runs lack it: every event's run is held to the same expected
      // jobs, and `reasons` already names each event that lacks one.
      const addOnce = (list, names) => {
        for (const j of names) if (!list.includes(`${f.name}:${j}`)) list.push(`${f.name}:${j}`);
      };
      addOnce(dropped, absentDropped.filter((j) => !required.has(j)));
      const absent = [...f.headJobs.filter((e) => !present.has(e)), ...stillRequired];
      addOnce(missing, absent);
      // An absent job reads as pending and is invisible in a checks summary. This is
      // the case a force-push creates: the run is cancelled, finished jobs keep their
      // conclusions, and the missing ones simply never appear.
      if (absent.length) {
        note(`expected jobs absent from the run: ${absent.map((j) => (stillRequired.includes(j) ? `${j} (dropped by the head's workflow, still required by the base ruleset)` : j)).join(", ")}`);
      }

      // `skipped` is NOT `passed`. When the currency check fails, the heavy suites
      // report skipped — they did not execute.
      for (const j of runJobs) {
        // `??` only falls through on null/undefined; gh reports an empty
        // string `""` for an in-progress job's conclusion (same shape as the
        // rank() tie-break bug above), so `??` alone
        // would print the unreadable "job check is , not success". `||`
        // treats the empty string as absent too and falls through to status.
        if (j.conclusion !== "success") note(`job ${j.name} is ${j.conclusion || j.status}, not success`);
      }
    }
  }
}

// --- Behind-count ---------------------------------------------------------
// Uses the repository and host resolved above, so it reads neither again here.
//
// This block MUST NOT use run(): run()'s failure path calls die(), which calls
// process.exit(2) and terminates before any surrounding catch can see it. An
// earlier version wrapped run() in a try/catch here, which made the catch
// unreachable — a transient failure on this purely informational side channel
// hard-exited the tool and discarded a fully computed CI verdict. tryRun()
// returns null instead, so the behind-count can be unknown without costing
// the caller the answer it actually asked for.

let behind = null;
try {
  // `-q` has gh print only the two fields read here, so the child's stdout stays
  // small whatever the diff size: the full compare reply on a large diff
  // outgrows execFileSync's 1 MiB default and would read as unknown.
  const cmpJson = tryRun("gh", ["api", "--hostname", host, `repos/${repoView.nameWithOwner}/compare/${base}...${prHead}`, "-q", "{behind_by, status}"]);
  if (cmpJson !== null) {
    const cmp = JSON.parse(cmpJson);
    // Shaped like every other gh read here, but fail-SOFT: a compare
    // reply without a numeric `behind_by` — a 404 body from the wrong host
    // or base is the live case — leaves `behind` null, this block's
    // documented unknown, instead of `undefined`, which JSON.stringify drops
    // from the payload entirely, taking the contract below and its
    // unknown-vlog with it. Still never dies: the probe stays advisory.
    behind = typeof cmp?.behind_by === "number" ? cmp.behind_by : null;
    vlog(`    behind_by=${behind} (status=${cmp?.status})`);
  }
} catch (e) {
  // JSON.parse of a malformed payload lands here; the subprocess failures are
  // already handled by tryRun returning null.
  vlog(`    ${NAME}: behind-count unusable: ${e.message}`);
}

// `behind` stays null when unknown, and null NEVER enters `reasons`. The
// behind-count is context for the caller, not part of the green verdict:
// reviewers label without requiring currency, and only the merge bot
// establishes it. An earlier version pushed "behind-count unavailable" into
// reasons, which silently turned a fully green board into not-green over a
// number the verdict is not supposed to depend on.
//
// null is deliberately not 0 — 0 would read as "current", which is the one
// wrong answer that matters here.
if (behind === null) {
  vlog(`    ${NAME}: behind-count unknown (reported as null; verdict unaffected)`);
}

// no-ci is its own verdict, distinguishable from both green and not-green —
// board-gather.mjs's mapCi() and any other caller that reads `verdict` by string
// value sees "no-ci" rather than either, so it cannot be silently folded into
// a pass or a red. reasons.length is never 0 here: the no-ci branch above
// always pushes exactly one, whichever way --declare-no-ci went.
const verdict = noCi ? "no-ci" : reasons.length === 0 ? "green" : "not-green";
writeAll(2, `\n${NAME}: verdict=${verdict}${reasons.length ? ` — ${reasons.join("; ")}` : ""}\n`);

// Compact, single-line: the consumer is an agent/script parsing JSON, and the
// pretty view already went to stderr. On the quiet hot path drop `jobs`,
// `missing` and `dropped` too — `reasons` already states every failing/absent
// job, so they are pure duplication in the two longest-lived contexts that
// poll this.
//
// no-ci drops them unconditionally, quiet or not — never folded into the
// `!quiet` check above, which is about duplication, not about what was read.
// They stay empty on this path (the no-ci branch never reaches the
// run-binding arm that pushes to them), so shipping them read
// as "checked, nothing missing" to a caller gating on `missing.length` when no
// workflow was ever read to check against. `emitRateLimited()` above already
// answers the same "nothing was read" question by omitting them rather than
// emitting them empty; this is the no-ci arm agreeing with it, one
// convention for both places in this file that never bind a run.
const payload = { pr, branch, prHead, selector, runs, behind, verdict, reasons };
if (!quiet && !noCi) Object.assign(payload, { jobs, missing, dropped });
writeAll(1, `${JSON.stringify(payload)}\n`);

// Exit vocabulary unchanged: 0 only when the gate is satisfied, 1 when it is
// not, 2 (via die(), above) only when the question could not be answered at
// all. no-ci without --declare-no-ci is a satisfiable question with an
// unsatisfied gate — exit 1, same bucket as not-green, so absence never reads
// as pass to a caller that checks only the exit code. no-ci WITH the
// declaration is the caller saying the gate is satisfied elsewhere (their own
// verified suite run) — exit 0.
const gateSatisfied = verdict === "green" || (verdict === "no-ci" && declareNoCi);
process.exit(gateSatisfied ? 0 : 1);
