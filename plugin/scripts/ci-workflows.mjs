#!/usr/bin/env node
// The CI selector: which of the repository's workflow files gate its pull
// requests. This module owns the selector's cache format — the file, its
// validity rules, the writer and the reader `ci-state.mjs` imports — and the
// verbs that read, derive or write it: `show`, `ensure` and `set`. Where the
// reader or `show` refuses the cache, the message names `ensure` as the step
// that writes it.
//
// THE CACHE is `.fleet/ci-workflows.json`, resolved through fleet-dir.mjs's
// fleetFile() like the Label map, so a member in its own worktree and the
// controller in the main checkout name one file. `.fleet/` is gitignored, so
// the file is never committed, and it is never written by hand. Content:
//   derivedAt   ISO time of the write
//   candidates  every `*.yml` / `*.yaml` file directly under
//               `.github/workflows/` at the fetched `origin/main`, as
//               repo-relative paths: the snapshot the selection was made
//               against. Nothing parses a workflow's triggers, so a file that
//               runs on `push` alone is a candidate like any other.
//   selected    the candidates that gate pull requests, at least one
//   origin      "single" (the only candidate, taken without asking) or
//               "maintainer" (the maintainer's answer)
// The cache can never say that no workflow gates pull requests: `no-ci` keeps
// its one meaning, no workflow file at the PR's base commit or at the base tip.
//
// VALIDITY (cacheFault): the cache parses as an object, `candidates` and
// `selected` are lists of distinct paths, `selected` is not empty and holds
// only candidates, and `origin` is one of the two words.
//
// THE READER (readCiWorkflows) returns the cache when it is valid; anything
// else throws CiWorkflowsUnreadable, its message naming `ensure`. It reads no
// repository content and infers nothing: an absent or broken cache is a
// refusal, never a guess.
//
// THE WRITER (writeCiWorkflows) writes the whole cache to a temp file beside
// the target and renames it over the target, so a reader never sees half of it.
// It writes what it is handed: checking the selection is its caller's step.
//
// ONE SOURCE OF THE BASE. `ensure` and `set` run `git fetch origin` first,
// and fail (exit 2) when it fails, then read the candidates at `origin/main`
// as fetched. That is the base tip `ci-state.mjs` compares the cache's
// `candidates` against, so a lagging local `origin/main` can never make
// `ensure` answer "current" while `ci-state.mjs` refuses for drift.
//
// CLI:
//   ci-workflows.mjs ensure [--ask]
//                                with `--ask`, a valid, current cache over two
//                                or more candidates is asked about too: exit 3,
//                                `reason` `asked`, `preselected` its
//                                selection. Nothing is written for the
//                                question.
//                                Without it: exit 0 and nothing written when `origin/main`
//                                holds no workflow file, or the cache is valid
//                                and its `candidates` equal the current ones;
//                                exactly one candidate is written with origin
//                                `single`, exit 0. Otherwise exit 3 with the
//                                question payload as one JSON line, nothing
//                                written: `reason` (`no-cache`, `drift` or
//                                `asked`),
//                                `preselected` (the previous selection's paths
//                                that are still candidates, empty without a
//                                valid previous cache) and `candidates`, one
//                                record each of `path`, `name` (the top-level
//                                `name:`, null without one), `on` (the raw
//                                `on:` block as written, shown and never
//                                parsed, null without one) and `jobs` (the job
//                                keys). Exit 2: no repository, `git fetch
//                                origin` failed, `origin/main` or the
//                                directory could not be read, the cache exists
//                                and cannot be read (nothing written), or the
//                                write failed.
//   ci-workflows.mjs set [--run-over] <path>…
//                                while a fleet run is live on the checkout
//                                (live-run.mjs says when), exits 4 before
//                                anything else, nothing written, unless
//                                `--run-over` says the maintainer has
//                                confirmed that run is over. Otherwise it
//                                writes the cache with origin `maintainer` from
//                                a fresh read of the candidates, fetched the
//                                same way. Exit 1: a path that is not a current
//                                candidate, the message naming it and the
//                                candidates, nothing written. Exit 2: no path
//                                given, an unknown flag, or any ensure exit-2
//                                cause.
//   ci-workflows.mjs show        the cache as JSON, exit 0; exit 1 when it is
//                                absent or invalid, the message naming
//                                `ensure`; exit 2 outside a repository. Any
//                                other verb is a usage refusal, exit 2.
//
// Zero deps: node builtins and sibling scripts only.

import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { isCLI } from "./is-cli.mjs";
import { makeDie, writeAll } from "./arg.mjs";
import { DEFAULT_GIT_TIMEOUT_MS, gitEnv } from "./git-env.mjs";
import { fleetFile, FleetDirUnresolvable } from "./fleet-dir.mjs";
import { LIVE_RUN_EXIT, RUN_OVER_FLAG, liveRunRefusal } from "./live-run.mjs";

const NAME = "ci-workflows";
const die = makeDie(NAME);
const USAGE = `usage: ci-workflows.mjs ensure [--ask] | set [${RUN_OVER_FLAG}] <path>… | show`;
const ENSURE = "run `ci-workflows.mjs ensure`, the CI selector step";

export const CI_WORKFLOWS_FILE = "ci-workflows.json";
export const WORKFLOWS_DIR = ".github/workflows";
// The base every fleet PR targets, and the ref both verbs read candidates at.
export const BASE_REF = "origin/main";
export const ORIGINS = Object.freeze(["single", "maintainer"]);
// `git fetch` is the one network call; killed after this long it is exit 2.
const FETCH_TIMEOUT_MS = 120_000;
const YAML_NAME = /\.ya?ml$/;
// A candidate is a YAML file directly under the workflows directory, as the
// repo-relative path `git` spells it.
const WORKFLOW_PATH = /^\.github\/workflows\/[^/]+\.ya?ml$/;

const isRecord = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const isPathList = (value) => Array.isArray(value) && value.every((p) => typeof p === "string" && WORKFLOW_PATH.test(p)) && new Set(value).size === value.length;

// `cause` is the filesystem's own error when the cache exists and cannot be
// read; an absent cache or one that does not parse has none.
export class CiWorkflowsUnreadable extends Error {
  constructor(message, options) {
    super(message, options);
    this.name = "CiWorkflowsUnreadable";
  }
}

/** The repository or its `origin/main` could not be read: the verbs' exit 2. */
export class CiWorkflowsUnavailable extends Error {
  constructor(message) {
    super(message);
    this.name = "CiWorkflowsUnavailable";
  }
}

/** Why `cache` is not a valid selector cache, or null when it is. */
export function cacheFault(cache) {
  if (!isRecord(cache)) return "it is not a JSON object";
  if (typeof cache.derivedAt !== "string" || cache.derivedAt === "") return "`derivedAt` is not a time";
  if (!isPathList(cache.candidates)) return "`candidates` is not a list of distinct paths";
  if (!isPathList(cache.selected) || cache.selected.length === 0) return "`selected` is not a non-empty list of distinct paths";
  const stray = cache.selected.find((p) => !cache.candidates.includes(p));
  if (stray !== undefined) return `\`selected\` holds ${stray}, which is not in \`candidates\``;
  if (!ORIGINS.includes(cache.origin)) return `\`origin\` is not ${ORIGINS.join(" or ")}`;
  return null;
}

/**
 * Write `cache` ({ derivedAt, candidates, selected, origin }) as the selector
 * cache of the repository `cwd` belongs to, through a temp file beside it, and
 * return the cache's path. Throws FleetDirUnresolvable outside a repository,
 * and the filesystem's own error when the file cannot be written.
 */
export function writeCiWorkflows(cache, { cwd = process.cwd() } = {}) {
  const file = fleetFile(CI_WORKFLOWS_FILE, { cwd });
  const tmp = `${file}.${process.pid}.tmp`;
  mkdirSync(dirname(file), { recursive: true });
  try {
    writeFileSync(tmp, `${JSON.stringify(cache)}\n`);
    renameSync(tmp, file);
  } catch (e) {
    // The write's own error is the one to report: a temp file that cannot be
    // removed (a directory in its place) must not replace it.
    try { rmSync(tmp, { force: true }); } catch {}
    throw e;
  }
  return file;
}

// The parsed cache at `file`, valid or not. Throws CiWorkflowsUnreadable when
// the file is absent or does not parse; when it exists and cannot be read, the
// message names the errno as a filesystem fault and its repair before `ensure`.
function loadCache(file) {
  let text;
  try {
    text = readFileSync(file, "utf8");
  } catch (e) {
    if (e.code === "ENOENT") throw new CiWorkflowsUnreadable(`no CI selector at ${file}: ${ENSURE}`);
    throw new CiWorkflowsUnreadable(
      `cannot read the CI selector at ${file} (${e.code ?? e.message}): a filesystem fault, not a selector fault — `
        + `make that path a readable file (check its and .fleet/'s permissions, and that .fleet/ is a directory) `
        + `or remove what is in the way, then ${ENSURE}`,
      { cause: e },
    );
  }
  try {
    return JSON.parse(text);
  } catch (e) {
    throw new CiWorkflowsUnreadable(`the CI selector at ${file} does not parse (${e.message}): ${ENSURE}`);
  }
}

/**
 * The cache of the repository `cwd` belongs to, or of the cache at `file` when
 * the caller has resolved that path already. Throws CiWorkflowsUnreadable, its
 * message naming `ensure`, when the cache is absent, does not parse or is not
 * valid; when it exists and cannot be read, the message names the errno as a
 * filesystem fault, not a selector fault, and the repair, then `ensure`.
 * Throws FleetDirUnresolvable outside a repository when no `file` is given.
 */
export function readCiWorkflows({ cwd = process.cwd(), file = null } = {}) {
  const at = file ?? fleetFile(CI_WORKFLOWS_FILE, { cwd });
  const cache = loadCache(at);
  const fault = cacheFault(cache);
  if (fault !== null) throw new CiWorkflowsUnreadable(`the CI selector at ${at} is invalid — ${fault}: ${ENSURE}`);
  return cache;
}

// `git` run in `cwd`; `{ status, stdout, stderr, error }` as spawnSync has it.
function git(args, cwd, { timeoutMs = DEFAULT_GIT_TIMEOUT_MS } = {}) {
  return spawnSync("git", args, { cwd, encoding: "utf8", env: gitEnv(), timeout: timeoutMs, maxBuffer: 64 * 1024 * 1024 });
}

const why = (r) => (r.error?.message ?? (r.stderr ?? "").trim()) || `exit ${r.status}`;

/**
 * Fetch `origin`, then read the workflow files at the fetched `origin/main`:
 * `{ top, paths }`, `paths` the repo-relative path of every `*.yml` / `*.yaml`
 * blob directly under `.github/workflows/`, sorted. Throws FleetDirUnresolvable
 * outside a work tree and CiWorkflowsUnavailable when the fetch, the ref or the
 * directory cannot be read.
 */
export function readCandidates({ cwd = process.cwd() } = {}) {
  const topRead = git(["rev-parse", "--show-toplevel"], cwd);
  const top = (topRead.stdout ?? "").trim();
  if (topRead.status !== 0 || top === "") throw new FleetDirUnresolvable(`could not resolve --show-toplevel: ${why(topRead)}`);
  const fetched = git(["fetch", "origin"], top, { timeoutMs: FETCH_TIMEOUT_MS });
  if (fetched.status !== 0) throw new CiWorkflowsUnavailable(`\`git fetch origin\` failed (${why(fetched)}) — the base the candidates are read at could not be brought current`);
  const tip = git(["rev-parse", "--verify", "--quiet", `${BASE_REF}^{commit}`], top);
  if (tip.status !== 0) throw new CiWorkflowsUnavailable(`${BASE_REF} does not resolve to a commit after the fetch (${why(tip)})`);
  const tree = git(["ls-tree", "-z", "--full-tree", BASE_REF, "--", `${WORKFLOWS_DIR}/`], top);
  if (tree.status !== 0) throw new CiWorkflowsUnavailable(`cannot list ${WORKFLOWS_DIR}/ at ${BASE_REF} (${why(tree)})`);
  const paths = [];
  for (const entry of tree.stdout.split("\0")) {
    const tab = entry.indexOf("\t");
    if (tab === -1) continue;
    const [, type] = entry.slice(0, tab).split(" ");
    const path = entry.slice(tab + 1);
    if (type === "blob" && YAML_NAME.test(path)) paths.push(path);
  }
  return { top, paths: paths.sort() };
}

// The question's view of one candidate. `name`, `on` and `jobs` are read off
// the text the way a person scanning the file would — nothing here is parsed
// as YAML, and the `on:` block in particular is shown as written. ci-state.mjs
// derives the job set it enforces on its own, with its own refusals.
const NAME_LINE = /^name:[ \t]*(\S.*?)(?:[ \t]+#.*)?[ \t]*$/m;
const ON_KEY = /^(?:on|"on"|'on')\s*:/;
const JOB_KEY = /^ {2}([A-Za-z0-9_-]+):\s*$/;

/** `{ name, on, jobs }` of one workflow file's text. */
export function describeWorkflow(text) {
  const named = text.match(NAME_LINE);
  const lines = text.split("\n");
  const start = lines.findIndex((l) => ON_KEY.test(l));
  let on = null;
  if (start !== -1) {
    let end = start + 1;
    while (end < lines.length && !/^[^\s#]/.test(lines[end])) end++;
    while (end > start + 1 && /^\s*(#.*)?$/.test(lines[end - 1])) end--;
    on = lines.slice(start, end).join("\n");
  }
  const jobs = [];
  let inJobs = false;
  for (const line of lines) {
    if (/^jobs:\s*$/.test(line)) {
      inJobs = true;
      continue;
    }
    if (inJobs && /^[A-Za-z]/.test(line)) break;
    const m = inJobs ? line.match(JOB_KEY) : null;
    if (m) jobs.push(m[1]);
  }
  return { name: named ? named[1].replace(/^['"]|['"]$/g, "") : null, on, jobs };
}

function describeCandidate(path, top) {
  const r = git(["show", `${BASE_REF}:${path}`], top);
  if (r.status !== 0) throw new CiWorkflowsUnavailable(`cannot read ${path} at ${BASE_REF} (${why(r)})`);
  return { path, ...describeWorkflow(r.stdout) };
}

const sameSet = (a, b) => a.length === b.length && a.every((p) => b.includes(p));

// The cache as `ensure` finds it: `{ cache }` holding a valid one, `{ cache:
// null }` for an absent or unparsable one, which is derived again. One that
// exists and cannot be read may hold the maintainer's answer, so it is never
// written over: that refusal is the reader's own.
function cacheBefore(cwd) {
  let loaded;
  try {
    loaded = loadCache(fleetFile(CI_WORKFLOWS_FILE, { cwd }));
  } catch (e) {
    if (!(e instanceof CiWorkflowsUnreadable)) throw e;
    if (e.cause) throw new CiWorkflowsUnavailable(`${e.message}; nothing written`);
    return null;
  }
  return cacheFault(loaded) === null ? loaded : null;
}

const write = (cache, cwd) => {
  try {
    writeCiWorkflows(cache, { cwd });
  } catch (e) {
    if (e instanceof FleetDirUnresolvable) throw e;
    throw new CiWorkflowsUnavailable(`cannot write the CI selector: ${e.message}`);
  }
};

/**
 * The CI selector step: `{ code, stdout, stderr }` for the CLI to print. 0 the
 * selection stands (nothing to select, the cache current, or the only
 * candidate written), 3 the question payload. `ask` asks about a current
 * selection too, where there are two candidates or more. Writes only the
 * cache, and only for the one candidate. Throws FleetDirUnresolvable and
 * CiWorkflowsUnavailable, both exit 2.
 */
export function ensureCiWorkflows({ ask = false, cwd = process.cwd() } = {}) {
  const { top, paths } = readCandidates({ cwd });
  if (paths.length === 0) return { code: 0, stdout: `no workflow file under ${WORKFLOWS_DIR}/ at ${BASE_REF} — nothing to select` };
  const before = cacheBefore(cwd);
  const current = before !== null && sameSet(before.candidates, paths);
  if (current && !(ask && paths.length > 1)) return { code: 0, stdout: JSON.stringify({ selected: before.selected, origin: before.origin }) };
  if (paths.length === 1) {
    write({ derivedAt: new Date().toISOString(), candidates: paths, selected: paths, origin: "single" }, cwd);
    return { code: 0, stdout: JSON.stringify({ selected: paths, origin: "single" }) };
  }
  const payload = {
    reason: before === null ? "no-cache" : current ? "asked" : "drift",
    preselected: before === null ? [] : before.selected.filter((p) => paths.includes(p)),
    candidates: paths.map((p) => describeCandidate(p, top)),
  };
  return { code: 3, stdout: JSON.stringify(payload) };
}

/**
 * The CI selector write: `{ code, stdout, stderr }` for the CLI to print.
 * `answer` is the paths the maintainer chose. 0 the cache written, 1 a path
 * that is not a current candidate, nothing written, and LIVE_RUN_EXIT a live
 * run, nothing written, unless `runOver`. Throws FleetDirUnresolvable and
 * CiWorkflowsUnavailable, both exit 2.
 */
export function setCiWorkflows({ answer, runOver = false, cwd = process.cwd() }) {
  const liveRun = runOver ? null : liveRunRefusal({ cwd });
  if (liveRun !== null) return { code: LIVE_RUN_EXIT, stderr: `\n${NAME}: set refused; nothing written: ${liveRun}\n` };
  const { paths } = readCandidates({ cwd });
  const selected = [...new Set(answer)];
  const strays = selected.filter((p) => !paths.includes(p));
  if (strays.length > 0) {
    return {
      code: 1,
      stderr: `\n${NAME}: ${strays.join(", ")} ${strays.length === 1 ? "is" : "are"} not a workflow file at ${BASE_REF}; nothing written. The candidates: ${paths.join(", ") || "none"}\n`,
    };
  }
  write({ derivedAt: new Date().toISOString(), candidates: paths, selected, origin: "maintainer" }, cwd);
  return { code: 0, stdout: JSON.stringify({ selected, origin: "maintainer" }) };
}

function report(run) {
  let result;
  try {
    result = run();
  } catch (e) {
    if (e instanceof FleetDirUnresolvable || e instanceof CiWorkflowsUnavailable) die(e.message);
    throw e;
  }
  if (result.stderr) writeAll(2, result.stderr);
  if (result.stdout !== undefined) console.log(result.stdout);
  process.exitCode = result.code;
}

function ensure(rest) {
  const ask = rest.length === 1 && rest[0] === "--ask";
  if (rest.length && !ask) die(`ensure takes no arguments but --ask, got: ${rest.join(" ")}; ${USAGE}`);
  report(() => ensureCiWorkflows({ ask }));
}

function set(rest) {
  const runOver = rest.includes(RUN_OVER_FLAG);
  const answer = rest.filter((a) => a !== RUN_OVER_FLAG);
  const flag = answer.find((a) => a.startsWith("-"));
  if (flag !== undefined) die(`unknown flag ${JSON.stringify(flag)}; ${USAGE}`);
  if (answer.length === 0) die(`set needs at least one workflow path: a selector that names none would say no workflow gates pull requests; ${USAGE}`);
  report(() => setCiWorkflows({ answer, runOver }));
}

function show(rest) {
  if (rest.length) die(`show takes no arguments, got: ${rest.join(" ")}; ${USAGE}`);
  let cache;
  try {
    cache = readCiWorkflows();
  } catch (e) {
    if (e instanceof FleetDirUnresolvable) die(e.message);
    if (!(e instanceof CiWorkflowsUnreadable)) throw e;
    writeAll(2, `\n${NAME}: ${e.message}\n`);
    process.exitCode = 1;
    return;
  }
  console.log(JSON.stringify(cache));
}

function main() {
  const [verb, ...rest] = process.argv.slice(2);
  if (verb === "ensure") return ensure(rest);
  if (verb === "set") return set(rest);
  if (verb === "show") return show(rest);
  die(verb === undefined ? USAGE : `unknown verb ${JSON.stringify(verb)}; ${USAGE}`);
}

if (isCLI(import.meta.url)) main();
