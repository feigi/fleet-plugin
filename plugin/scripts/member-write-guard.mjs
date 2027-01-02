// The fleet's member write boundary, enforced. An omp
// extension: `plugin/package.json#omp.extensions` names this file, and a
// native install (link/npm; a marketplace cache install loads it
// the same way) loads it into every omp session on the box — the
// controller's, every member's, and every unrelated session's — rebinding the
// factory below into each subagent session the `task` tool spawns.
//
// THE HAZARD. `write`/`edit`/`ast_edit` resolve a bare relative path against
// the session cwd, and a `task`-dispatched member inherits the controller's:
// the main checkout, never the member's claimed worktree. A member that writes
// `plugin/scripts/foo.mjs` therefore edits the tree every other member and the
// controller read their instruments out of. Prose told members so and they
// kept doing it, so the rule is now a refusal: a `tool_call` handler that
// returns `{block: true, reason}` stops the call before it runs, and the
// member sees the reason as the tool's error.
//
// WHO IS GUARDED — nothing else, because this loads in every session:
//   - any subagent whose definition name starts with `fleet-`;
//   - any subagent whose own id is a fleet member's task name (`impl-1411`,
//     `fix-pr-88`, `review-pr-2245`, `finisher-pr-7`, with an optional `-b`
//     recovery suffix): a member named by id is caught whatever definition
//     name its dispatch gave it;
//   - any subagent spawned BY a fleet member: its `parentId` is the member's
//     task name, while its own definition name is a generic one no prefix
//     check could see.
// A top-level (`kind: "main"`) session is never guarded: that is the
// controller, whose own writes into its checkout are its job.
//
// THREE RULES.
//   - Path writers (`write`, `edit`, `ast_edit`), for everyone guarded: refuse
//     when a target resolves inside the main checkout and `git check-ignore`
//     says it is not ignored. `.worktrees/`, `.fleet/` and `.agent-brain/` are
//     ignored in a fleet repo, so worktrees, run state and agent-brain's cache
//     stay writable, and what is protected is exactly what the main
//     checkout's `git status` would show dirty (main-checkout.mjs watches the
//     same set, and the checkout's HEAD besides).
//   - The Install root, for the same path writers and the same agents: refuse
//     when a target resolves inside the live Install root — the realpath of
//     `~/.omp/plugins/node_modules/@feigi/fleet-ctl`, the installed plugin
//     fleet-run executes scripts from and omp loads the runbooks from — the
//     root itself included. No gitignore exemption: nothing under it is a
//     member's to write. It holds whichever repository the session runs in,
//     or none, and for every install kind. A fleet run refuses a linked
//     Install root (instruments.sh), but an interactive session may still
//     link a checkout, whose Install root is then that checkout's `plugin/`.
//   - `bash`: the command must open `cd <dir> &&` over a literal directory that
//     exists, because omp runs a `bash` call in the session cwd - the
//     controller's checkout - and ignores `input.cwd` (19.4.0 on). For
//     an implementer (its definition a `fleet-implementer-<cell>`, which
//     ledger-grammar.mjs's `CELL_DEF` matches, or its own id `impl-<n>`), a
//     fix-applier (its definition `fleet-fix-applier`, or its own id
//     `fix-pr-<n>`), and a review specialist or refuter (its definition an
//     `agentType` of review-core.mjs's `DEFAULT_DIMENSIONS`, or its
//     `VERIFIER_AGENT_TYPE`), `<dir>` may not lie inside the main checkout
//     outside `.worktrees/`; every other guarded agent may name the checkout.
//     That leading `cd` is all of the command text that is read: a drift guard,
//     not a sandbox, so `git -C`, a later `cd` and a redirect pass.
// Never a rewrite: a path writer's refusal names the resolved path and tells the
// member to re-issue it absolute under its worktree, and a refusal over a `bash`
// command's `cd` shows the `cd <dir> &&` form. A review specialist or refuter has
// no worktree of its own, so its refusals name its scratch directory, and those
// over a `cd` the snapshot too. A refusal for an Install root that does not
// resolve is the exception: no path the member picks clears it, so it says the
// package entry needs repair instead. Relative READS and `eval` are not guarded
// here: the `tools:` list in a review specialist's and refuter's definition
// leaves `eval` out, and main-checkout.mjs's dirty detection covers it for the
// rest. A `bash` or `eval` write into the Install root lands, by design: the
// `bash` rule is about the main checkout only, since members read from the
// Install root, and instruments.sh's re-check is what detects such a write.
//
// WHEN IT CANNOT DECIDE. A cwd outside any git repository is allowed by the
// main-checkout rules — there is no main checkout to protect, and no `cd` is
// asked of a `bash` call there. A git that fails refuses the `bash` of an
// implementer, fix-applier, review specialist or refuter; other members' `bash`
// runs as it did. No package entry at all turns the Install-root rule off. A
// git that fails while resolving
// the main checkout or answering `check-ignore`, a package entry that exists
// but does not resolve (a dangling link, any other lstat or realpath error),
// and a path-writer target that cannot be canonicalised (EACCES, ELOOP,
// ENOTDIR), BLOCK, naming the failure: a guard that fails open on "could not
// look" protects nothing. omp fails closed the same way on a handler that
// throws or times out.
//
// `decide()` is the whole policy and touches nothing: the handler resolves the
// main checkout and, for a path writer, the Install root, then hands them and
// a `check-ignore` probe in. The Install root is resolved on every such call,
// so a relink or reinstall mid-run is followed. The main
// checkout is what `git rev-parse --git-common-dir` names (git-env.mjs's
// `mainCheckoutDirFromGitCommonDir`) — the work tree, which a symlinked `.git`
// does not move, never git-env.mjs's store rule — and never `--show-toplevel`,
// which answers a WORKTREE's root from inside one. Every git child gets
// `gitEnv()`, so an ambient GIT_DIR cannot answer for another repository.
//
// Zero deps: node builtins and sibling scripts only.

import { spawn } from "node:child_process";
import { lstatSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { gitEnv, mainCheckoutDirFromGitCommonDir } from "./git-env.mjs";
import { CELL_DEF } from "./ledger-grammar.mjs";
import { TICKET_ID } from "./ticket-id.mjs";
import { REVIEWER_AGENT_TYPES } from "./review-core.mjs";

/** The task names the controller gives fleet members; a subagent whose parent carries one is a member's child, and a member whose own id matches this is caught directly, whatever definition name its dispatch gave it. */
const MEMBER_TASK_NAME = new RegExp(`^(?:impl-${TICKET_ID}|(?:fix-pr|review-pr|finisher-pr)-\\d+)(-[a-z])?$`);
/** The ids of the members whose own tree is a worktree, never the main checkout. End-anchored: a member's child (`impl-42.Probe`) is not one. */
const OWN_TREE_ID = new RegExp(`^(?:impl-${TICKET_ID}|fix-pr-\\d+)(-[a-z])?$`);
/** The definition names of the review's specialists and refuter: they read a snapshot and write in a scratch directory, and have no worktree. */
const REVIEWERS = new Set(REVIEWER_AGENT_TYPES);
const PATH_WRITERS = new Set(["write", "edit", "ast_edit"]);
// `cd <word> &&`, the word literal: quoted and unquoted runs with no expansion,
// no glob and no shell operator. A leading `#` starts a comment, leaving a bare
// `cd`; a leading `-` is an option or `$OLDPWD`.
const LEADING_CD = /^cd[ \t]+(?![#-])((?:'[^'$`]*'|"[^"$`\\]*"|[^\s'"$`\\*?[{();&|<>])+)[ \t]*&&/;
const GIT_TIMEOUT_MS = 10_000;
const REISSUE = "Re-issue it with an absolute path under your worktree in `.worktrees/` (a fleet claim's is `.worktrees/<id>/`).";
const REVIEWER_REISSUE = "Re-issue it with an absolute path inside your scratch directory.";
const reissue = (agent) => (REVIEWERS.has(agent.name) ? REVIEWER_REISSUE : REISSUE);
/** What a refusal for an unresolvable Install root says instead of `reissue()`: no path the member picks clears it. */
const REPAIR = "No re-issue clears this, whatever path it names: the package entry needs repair (a relink or a reinstall), so report this refusal rather than retry it.";
/** omp's package entry for this plugin, under the home directory: its realpath is the Install root. */
const INSTALL_ENTRY = [".omp", "plugins", "node_modules", "@feigi", "fleet-ctl"];

/** Whether `decide()` could refuse this call — the handler's cheap gate before it spends a git call. Never throws: it runs for every tool call in every session. */
function applies(agent, toolName) {
  if (agent?.kind !== "sub") return false;
  if (toolName !== "bash" && !PATH_WRITERS.has(toolName)) return false;
  const name = typeof agent.name === "string" ? agent.name : "";
  const id = typeof agent.id === "string" ? agent.id : "";
  return name.startsWith("fleet-") || MEMBER_TASK_NAME.test(id) || (typeof agent.parentId === "string" && MEMBER_TASK_NAME.test(agent.parentId));
}

/** The directory a command's leading `cd <dir> &&` names, quotes removed, or null when the command does not open that way over a literal directory. */
function cdTarget(command) {
  const word = typeof command === "string" ? LEADING_CD.exec(command)?.[1] : undefined;
  if (word === undefined) return null;
  const dir = word.replace(/'([^']*)'|"([^"]*)"/g, "$1$2");
  // `~user`, `~+` and `~-` name directories only the shell knows.
  return dir === "" || /^~[^/]/.test(dir) ? null : dir;
}

// The textual shapes an `edit` payload names its files in. omp adds `path` /
// `paths` to the event from the hashline headers itself; the headers are read
// here too so a payload the host did not normalise is not a silent pass, and
// `MV` destinations and apply_patch-mode headers are read because nothing
// else names them.
function editPayloadPaths(text) {
  const out = [];
  const unquote = (s) => (s.length >= 2 && (s[0] === '"' || s[0] === "'") && s.at(-1) === s[0] ? s.slice(1, -1) : s);
  for (const raw of text.replace(/^\uFEFF/, "").split("\n")) {
    const line = raw.replace(/\r$/, "");
    const header = /^\[(.+)\]$/.exec(line) ?? /^\s*¶+(.+)$/.exec(line);
    if (header) {
      out.push(unquote(header[1].trim().replace(/#[0-9a-fA-F]{4}$/, "")));
      continue;
    }
    const other = /^MV\s+(.+)$/.exec(line) ?? /^\*\*\* (?:(?:Add|Update|Delete) File|Move to): (.+)$/.exec(line);
    if (other) out.push(unquote(other[1].trim()));
  }
  return out;
}

/** Every raw target path a path-writer call names, as the model wrote it. */
function targets(toolName, input) {
  const i = input && typeof input === "object" ? input : {};
  const found = [];
  const add = (v) => { if (typeof v === "string" && v.trim() !== "") found.push(v.trim()); };
  const addAll = (v) => { if (Array.isArray(v)) v.forEach(add); };
  if (toolName === "write") add(i.path);
  if (toolName === "edit") {
    add(i.path);
    add(i._path);
    addAll(i.paths);
    for (const key of ["input", "_input"]) if (typeof i[key] === "string") editPayloadPaths(i[key]).forEach(add);
  }
  if (toolName === "ast_edit") addAll(i.paths);
  return [...new Set(found)];
}

// A raw path as omp's own resolver reads it (path-utils.ts `expandPath`): a
// stray `:` or `@` ahead of an absolute or `~` path is dropped, `file://` is a
// path, `~` is home. Any other `scheme://` is an internal URL (`local://`,
// `xd://`, `agent://`) and names no file in any checkout: null. For the
// main-checkout rule an ast_edit glob needs no cutting: its literal spelling
// lies inside the main checkout exactly when the directory it scans from
// does, and `check-ignore` reads it as a plain pathname. A scan from above a
// root reaches into it, though, so the Install-root rule also reads the
// directory an ast_edit scans from (`scanRoot`).
function fsPath(raw, cwd) {
  let p = raw;
  if (/^:(?=[/\\~]|\.\.?[/\\])/.test(p)) p = p.slice(1);
  if (/^@(?=[/~])/.test(p)) p = p.slice(1);
  if (/^file:\/\//i.test(p)) {
    try { p = fileURLToPath(p); } catch { return null; }
  } else if (/^[a-z][a-z0-9+.-]*:\/\//i.test(p)) {
    return null;
  }
  if (p === "~" || p.startsWith("~/")) p = homedir() + p.slice(1);
  return resolve(cwd, p);
}

const within = (root, p) => p === root || p.startsWith(root.endsWith(sep) ? root : root + sep);

/** The directory an ast_edit target scans from: its path up to the first segment holding a glob character, or the whole path when none does. */
function scanRoot(abs) {
  const segs = abs.split(sep);
  const i = segs.findIndex((s) => /[*?[\]{}]/.test(s));
  return i === -1 ? abs : segs.slice(0, i).join(sep) || sep;
}

const inMainTree = (mainRoot, at) => within(mainRoot, at) && !at.startsWith(join(mainRoot, ".worktrees") + sep);

/** The `bash` half of the policy. */
function decideBash({ input, cwd, agent, mainRoot, isDirectory, canonical }) {
  if (mainRoot === null) return undefined;
  const reviewer = REVIEWERS.has(agent.name);
  const checkoutClosed = reviewer || CELL_DEF.test(agent.name ?? "") || agent.name === "fleet-fix-applier" || OWN_TREE_ID.test(agent.id ?? "");
  const cannot = unusable("bash", `the main checkout from ${cwd}`, mainRoot, reissue(agent));
  if (cannot) return checkoutClosed ? cannot : undefined;
  const where = reviewer ? "the snapshot or your scratch directory" : checkoutClosed ? "your worktree in `.worktrees/` (a fleet claim's is `.worktrees/<id>/`), or your scratch directory" : "the directory it is to run in";
  const refuse = (why) => ({
    block: true,
    reason: `member-write-guard: refused bash — ${why} Start the command with \`cd <dir> && \`, <dir> ${where}, written out literally: quotes and \`~\` are fine, \`$\`, backticks, globs and \`~user\` are not.`,
  });
  const named = cdTarget(input?.command);
  if (named === null) return refuse("the command does not open with `cd <dir> &&` over a literal directory.");
  const abs = fsPath(named, cwd);
  if (abs === null) return refuse(`it opens with a \`cd\` into ${named}, which is not a filesystem path.`);
  let at;
  try {
    if (!isDirectory(abs)) return refuse(`it opens with a \`cd\` into ${abs}, which is not a directory.`);
    at = canonical(abs);
  } catch (error) {
    return refuse(`could not look at ${abs} (${error?.code ?? error?.message ?? error}).`);
  }
  if (checkoutClosed && inMainTree(mainRoot, at)) return refuse(`it opens with a \`cd\` into ${at}, inside the main checkout ${mainRoot}${reviewer ? "" : " and outside `.worktrees/`"}.`);
  return undefined;
}

/** A refusal for a root `decide()` was handed as neither a usable path nor the "no root" null, ending with what the member is to do about it. */
function unusable(toolName, what, root, remedy) {
  if (root instanceof Error) {
    return { block: true, reason: `member-write-guard: refused ${toolName} — could not resolve ${what} (${root.message}), and a guard that cannot look does not let the call through. ${remedy}` };
  }
  if (typeof root !== "string" || root === "") {
    return { block: true, reason: `member-write-guard: refused ${toolName} — ${what} resolved to an unusable value, and a guard that cannot look does not let the call through. ${remedy}` };
  }
  return undefined;
}

/**
 * The policy: `undefined` to let the call run, `{block: true, reason}` to
 * refuse it. Pure — every effect is passed in:
 *   - `mainRoot`: the main checkout's absolute path, `null` when `cwd` is in
 *     no git repository (the main-checkout rule is off), or an `Error` when
 *     git could not say (block);
 *   - `installRoot`: the Install root's realpath, `null` when there is no
 *     package entry (the Install-root rule is off), or an `Error` naming the
 *     entry when it exists but does not resolve (block). Read for path
 *     writers only;
 *   - `isIgnored(absPath)`: resolves true/false from `git check-ignore`, and
 *     rejects when git fails (block);
 *   - `isDirectory(absPath)`: whether the directory a `bash` call's `cd` names
 *     exists, and throws when it cannot say (block);
 *   - `canonical(absPath)`: the symlink-free, on-disk spelling of a path that
 *     may not exist yet, so `/var/…` and `/private/var/…` compare equal, and
 *     so do two letter cases of one path on a case-insensitive filesystem.
 *     Identity by default; the handler passes the real one. A target it
 *     throws on is refused, naming the error.
 * `cwd` is the session cwd relative paths resolve against, `path.resolve(cwd, p)`.
 */
export async function decide({ toolName, input, cwd, agent, mainRoot, installRoot = null, isIgnored, isDirectory, canonical = (p) => p }) {
  if (!applies(agent, toolName)) return undefined;
  if (toolName === "bash") return decideBash({ input, cwd, agent, mainRoot, isDirectory, canonical });
  let located;
  // Each target: `at` its canonical spelling, and for an ast_edit `scan` the
  // canonical directory it scans from; `error` when canonicalising threw.
  const writes = () => (located ??= targets(toolName, input).flatMap((raw) => {
    const abs = fsPath(raw, cwd);
    if (abs === null) return [];
    try {
      return [{ raw, at: canonical(abs), scan: toolName === "ast_edit" ? canonical(scanRoot(abs)) : null }];
    } catch (error) {
      return [{ raw, at: abs, error }];
    }
  }));
  const said = ({ raw, at }) => (isAbsolute(raw) ? at : `${at} ("${raw}" resolved against the session cwd ${cwd})`);
  const remedy = reissue(agent);
  const unresolved = (t) => ({ block: true, reason: `member-write-guard: refused ${toolName} to ${said(t)} — could not resolve it (${t.error?.code ?? t.error?.message ?? t.error}), and a guard that cannot look does not let the call through. ${remedy}` });

  // The Install root, for path writers: whatever repository the session runs
  // in, or none, and with no gitignore exemption — nothing under it is a
  // member's to write.
  if (installRoot !== null) {
    const cannot = unusable(toolName, "the Install root", installRoot, REPAIR);
    if (cannot) return cannot;
    for (const t of writes()) {
      if (t.error) return unresolved(t);
      if (within(installRoot, t.at)) {
        return { block: true, reason: `member-write-guard: refused ${toolName} to ${said(t)} — it is inside the Install root ${installRoot}, the installed plugin the fleet executes, and nothing under it is a member's to write. ${remedy}` };
      }
      if (t.scan !== null && within(t.scan, installRoot)) {
        return { block: true, reason: `member-write-guard: refused ${toolName} over ${said(t)} — it scans from ${t.scan}, which holds the Install root ${installRoot}, the installed plugin the fleet executes, and nothing under it is a member's to write. ${remedy}` };
      }
    }
  }

  if (mainRoot === null) return undefined;
  const cannot = unusable(toolName, mainRoot instanceof Error ? `the main checkout from ${cwd}` : "the main checkout", mainRoot, remedy);
  if (cannot) return cannot;

  for (const t of writes()) {
    if (t.error) return unresolved(t);
    if (!within(mainRoot, t.at)) continue;
    let ignored;
    try {
      ignored = await isIgnored(t.at);
    } catch (e) {
      return { block: true, reason: `member-write-guard: refused ${toolName} to ${said(t)} — could not tell whether it is gitignored (${e?.message ?? e}), and a guard that cannot look does not let the call through. ${remedy}` };
    }
    if (!ignored) {
      return { block: true, reason: `member-write-guard: refused ${toolName} to ${said(t)} — it is inside the main checkout ${mainRoot} and not gitignored. ${remedy}` };
    }
  }
  return undefined;
}

// ── The effects decide() is handed ──────────────────────────────────────────

// The one git primitive, async so a guarded call never stalls the other
// sessions sharing omp's process. `gitEnv()` drops an ambient GIT_DIR /
// GIT_WORK_TREE, and LC_ALL=C keeps "not a git repository" matchable.
function git(args, cwd) {
  return new Promise((done) => {
    let stdout = "";
    let stderr = "";
    const finish = (r) => done({ stdout, stderr, ...r });
    let child;
    try {
      child = spawn("git", args, { cwd, env: gitEnv({ LC_ALL: "C" }), stdio: ["ignore", "pipe", "pipe"], timeout: GIT_TIMEOUT_MS });
    } catch (error) {
      finish({ error, status: null });
      return;
    }
    child.stdout.on("data", (d) => { stdout += d; });
    child.stderr.on("data", (d) => { stderr += d; });
    child.on("error", (error) => finish({ error, status: null }));
    child.on("close", (status, signal) => finish({ status, signal }));
  });
}

function failure(r, what) {
  if (r.error) return `${what} did not run: ${r.error.code ?? r.error.message}`;
  const last = r.stderr.trim().split("\n").at(-1);
  return `${what} ${r.signal ? `killed by ${r.signal}` : `exited ${r.status}`}${last ? `: ${last}` : ""}`;
}

/** The main checkout `cwd` belongs to: a path, `null` outside any repository, or an `Error`. */
async function resolveMainRoot(cwd) {
  const r = await git(["rev-parse", "--git-common-dir"], cwd);
  // Only git's no-repository-anywhere answer is "no main checkout". A gitfile
  // pointing at a missing git dir also says "not a git repository", followed
  // by the dead path rather than "(or any …": that is a broken repo, and blocks.
  if (!r.error && r.status !== 0 && /not a git repository \(or any/i.test(r.stderr)) return null;
  if (r.error || r.status !== 0) return new Error(failure(r, "git rev-parse --git-common-dir"));
  const dir = mainCheckoutDirFromGitCommonDir(r.stdout, cwd, { canonicalise: true });
  if (dir === null) return new Error("git rev-parse --git-common-dir answered nothing");
  // In the on-disk letter case canonicalPath gives every target compared against it.
  try { return realpathSync.native(dir); } catch { return dir; }
}

/** `git check-ignore` from `mainRoot`: true ignored, false not; rejects on anything else. */
async function checkIgnored(mainRoot, absPath) {
  const r = await git(["check-ignore", "-q", "--", absPath], mainRoot);
  if (!r.error && r.status === 0) return true;
  if (!r.error && r.status === 1) return false;
  throw new Error(failure(r, "git check-ignore"));
}

// The Install root, resolved the way fleet-run's Resolver resolves it — lstat,
// then realpath, of the package entry under the home directory — on every
// guarded path-writer call, so a relink or reinstall mid-run is followed. Not
// this module's own location: that names the copy omp loaded at session start.
// The realpath is the native one, which answers in the on-disk letter case,
// as canonicalPath does for every target compared against it.
/** The live Install root: its realpath, `null` when there is no package entry, or an `Error` naming the entry. */
function resolveInstallRoot() {
  const entry = join(homedir(), ...INSTALL_ENTRY);
  let isLink;
  try {
    isLink = lstatSync(entry).isSymbolicLink();
  } catch (e) {
    if (e?.code === "ENOENT") return null;
    return new Error(`cannot read the omp plugin entry ${entry}: ${e?.code ?? e?.message ?? e}`);
  }
  try {
    return realpathSync.native(entry);
  } catch (e) {
    const code = e?.code ?? e?.message ?? e;
    return new Error(isLink ? `the omp plugin link ${entry} is dangling: ${code}` : `cannot resolve the omp plugin entry ${entry}: ${code}`);
  }
}

// The native realpath, not the JS one: on a case-insensitive filesystem
// (macOS's default) the JS realpath keeps the caller's letter case, so
// `…/@FEIGI/fleet-ctl` would name the Install root's files while comparing
// unequal to it.
/** The symlink-free, on-disk spelling of `p`, whose tail need not exist yet. */
function canonicalPath(p) {
  try {
    return realpathSync.native(p);
  } catch (e) {
    if (e?.code !== "ENOENT") throw e;
    const parent = dirname(p);
    return parent === p ? p : join(canonicalPath(parent), basename(p));
  }
}

/** The extension factory omp calls once per session. */
export default function memberWriteGuard(pi) {
  pi.on("tool_call", async (event, ctx) => {
    const agent = ctx?.agent;
    if (!applies(agent, event?.toolName)) return undefined;
    const cwd = canonicalPath(resolve(ctx?.cwd ?? process.cwd()));
    const mainRoot = await resolveMainRoot(cwd);
    return decide({
      toolName: event.toolName,
      input: event.input,
      cwd,
      agent,
      mainRoot,
      installRoot: PATH_WRITERS.has(event.toolName) ? resolveInstallRoot() : null,
      isIgnored: (p) => checkIgnored(mainRoot, p),
      isDirectory: (p) => statSync(p, { throwIfNoEntry: false })?.isDirectory() === true,
      canonical: canonicalPath,
    });
  });
}
