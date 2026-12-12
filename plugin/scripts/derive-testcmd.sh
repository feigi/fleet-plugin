#!/bin/sh
# Read one field of a repository's proven Recipe out of its Recipe cache:
# `install` (the Install step), `check` (the Check step: the merge-gating CI
# checks that are not tests), `test` (the Test entrypoint), `uncovered` (the
# merge-gating CI steps neither the Test entrypoint nor the Check step runs) or
# `onDemand` (the checks the repository offers outside its CI gate, advisory).
#
# The fleet keeps no table of technologies. A Recipe is DERIVED by an agent
# reasoning over the repository and PROVEN before it is written — the Install
# step ran in a fresh worktree and left the tree clean, the Test entrypoint ran
# and showed real tests — so this script infers nothing. A missing cache is a
# refusal naming the step that derives one, never a guess: a guessed command
# that passes vacuously reads as a green suite to every consumer, which is the
# hazard the old inference already refused over.
#
# The ONE reader of the cache — reused, not reimplemented, by claim-ticket.sh
# (the Install step it runs and the Test entrypoint it bakes into the runner)
# and by review-core.mjs's snapshot agent (the Install step it runs in the
# snapshot). Two independent readers is what drifts.
#
# THE CACHE is `<workspace>/.fleet/recipe.json`, where <workspace> is the
# directory git-env.mjs's resolveWorkspace() names for the repository: the
# common git dir's parent when the common dir is named `.git` or that parent's
# own `.git` resolves to it, otherwise the common git dir itself (a bare
# repository, a submodule). Only an absent `<parent>/.git` is "not this
# parent"; one that exists and that git refuses fails the probe, so a linked
# worktree never re-keys the cache to the common dir. The ledger and the
# heartbeat live in that same place — so a claimed worktree and a
# review worktree read the one cache the main checkout holds rather than a
# private copy each. A single JSON object:
#
#   install       string  the Install step, a shell command run from the root
#   check         string  the Check step, a shell command run from the root, or
#                 | true  the JSON boolean `true` (never the string) when the
#                         repository has no non-test merge-gating step
#   test          string  the Test entrypoint, a shell command run from the root
#   derivedAt     string  the full commit id (40 or 64 hex) it was proven at
#   installClean  true    the Install step left `git status --porcelain` empty
#   testCount     integer >0, the test count the proving run reported, and/or
#   checkMutation string  when `check` is not `true`: the deliberate change that
#                         turned the Check step red (one line)
#   mutation      string  the deliberate failing mutation that turned the Test entrypoint red
#   uncovered     array   every merge-gating CI step neither the Test entrypoint nor the
#                         Check step runs, `[]` when they run them all: each entry
#                         `{ "step": <string>, "reason": <string> }`, both non-empty
#   onDemand      array   optional and advisory: the checks the repository offers outside
#                         its CI gate, `[]` when it has none: each entry
#                         `{ "command", "what", "when" }`, a non-empty `command`
#                         and non-empty one-line `what` and `when` strings,
#                         with an optional non-empty `needs` and an optional `ciStep`
#                         naming an `uncovered` step, which then needs `needs` too
#
# At least one of testCount/mutation is the proof; a cache carrying neither,
# `installClean` anything but `true`, no well-formed `check`, or no well-formed
# `uncovered` is an UNPROVEN Recipe and refused like an absent one. A `check`
# other than `true` needs its `checkMutation`. Written only by
# recipe-prove.mjs, the derivation step's proof, and only once that proof
# holds; this script never writes it.
#
# `onDemand` is never part of that verdict. A cache without it, or with one that
# is not well-formed, still reads as usable for every other field; reading
# `onDemand` itself then prints `null`, the second case with a warning on
# stderr, and exits 0.
#
# INVALID on failure to RUN, never on failing tests: the command this script
# is asked for must name something that resolves from <repo> (a builtin, a
# PATH entry, an executable path). A red suite is a finding, not a stale
# Recipe, so nothing here ever runs the command.
#
# A Test entrypoint is also INVALID when a glob in it matches no tracked file
# (the vacuous-suite probe, below): such a suite selects no tests and passes
# having run nothing. The optional trailing `--at <rev>` names the commit whose
# tree the probes read instead of <repo>'s own, for a caller that runs the
# command in a worktree cut from a ref: the leading word's resolvability probe
# for any command field, and the vacuous-suite probe for the Test entrypoint.
#
# A Test entrypoint is ONE simple command: a join or a group (an unquoted
# newline, or an unquoted `;`, `&`, `|`, `(` or `)` outside a redirection) is
# refused, because the runner appends a run's arguments to its last simple
# command and a join hands them to the wrong one. A chain stays usable quoted
# as the script of `sh -c`, for example `sh -c 'cd web && npm test -- "$@"' sh`.
#
# `--propose <repo> <install|check|test> <command> [--at <rev>]` runs the same
# checks on a command that is in no cache: it reads no cache and runs nothing.
# Its refusals are verdicts on the proposal. On success it prints the command
# back and exits 0.
#
# Exit status: 0 the field is printed, `uncovered` and `onDemand` as one line of
# compact JSON, or a proposal that passes is printed back; 1 a refusal about the
# cache, the repository, the arguments or a proposal; 3 a
# tool this script needs to read the cache
# (git, node, mktemp, cat) could not be started, mktemp could not create its
# temp file, git did not run to an answer, node died mid-read, or node exited
# non-zero with no reason and a status other than 2, its only verdict on the
# cache, so nothing was read and the cache's usability is unknown.
set -eu

# Byte semantics for every construct below that reads a string by bytes:
#
#   the `case` patterns that pick the command's leading word apart past
#   `NAME=value` prefixes — `[A-Za-z_]` ranges, ASCII by intent, and `*` over
#   an arbitrary byte string from the cache. Under an ambient UTF-8 locale a
#   range is collation-ordered and `*` refuses to match across an invalid byte.
#
#   the digit-only guard on node's byte-count file (`*[!0-9]*`), ASCII digits
#   by intent like the ranges above.
#
#   the `${#framed}` length compare, which must count BYTES to equal the byte
#   count node writes. Under a UTF-8 locale `${#…}` counts characters, so a
#   valid cache whose command holds a multi-byte character would be refused
#   as chatter on node's stdout.
#
# The hex range in the inline `node -e` validator is JavaScript and out of the
# shell locale's reach. Nothing here sorts or folds case. The pin sits ahead of
# every line that does work, so it covers all of the above.
export LC_ALL=C

# Below the locale pin, not above it with `set -eu`: `unset` touches no
# byte-sensitive tool, but the locale-pin prose test treats ANY line here that
# is not a comment, a blank, or `set -[eux]+` as work the pin must sit above,
# and refuses on principle rather than on this line's own behaviour. Same
# placement, same reason, as release-ticket.sh's copy.
#
# GIT_DIR outranks the `-C "$repo"` on the git calls below, so an ambient one
# answers `--git-common-dir` for the WRONG repository while still being handed
# `$repo` — and the cache it then reads is another repository's Recipe,
# reported as this one's. Both consumers act on that string: claim-ticket.sh
# runs it in a fresh worktree and bakes it into the runner, and review-core.mjs's
# snapshot agent runs it in the snapshot.
#
# GIT_WORK_TREE is unset alongside it: the vacuous-suite probe's `check-ignore`
# reads the ignore rules of whatever work tree git is pointed at, so an ambient
# one naming another directory would refuse a Test entrypoint whose pattern
# names this repository's gitignored build output.
# A prose test pins the line itself.
unset GIT_DIR GIT_WORK_TREE

# shellcheck disable=SC2100 # literal name "derive-testcmd", not arithmetic — the unrelated $derive var assigned below is what the heuristic collides on, not this line
NAME=derive-testcmd
die() { printf '%s: %s\n' "$NAME" "$1" >&2; exit 1; }

# A refusal about the environment, not the cache: a tool this script needs to
# read the cache (git, the interpreter, mktemp, cat) could not be started,
# mktemp could not create its temp file, git did not run to an answer, or the
# interpreter died mid-read or failed without a reason, so nothing was read
# and the cache's usability is unknown. Exit 3,
# where every refusal about the cache, the repository or the arguments is
# exit 1. A consumer that only tests for non-zero sees no difference.
unrunnable() { printf '%s: %s\n' "$NAME" "$1" >&2; exit 3; }

# Named once: every refusal that sends the caller to re-derive names the same
# step, so a controller or reviewer reading any of them knows what to run.
derive="run the Recipe derivation step (run-team phase 0, before the first claim) to derive, prove and write it"

# `--at <rev>` names the commit whose tree the command will run in. A caller
# that builds its worktree from a ref (claim-ticket.sh cuts one from
# origin/main) is asking about THAT tree, which the repository's own checkout
# may not hold: after a path moves upstream the checkout still has the old
# layout until someone updates it. Without `--at` the probes read <repo>'s own
# working tree and index, as for a caller that runs the command in <repo>
# itself. Three arguments is neither shape: a refusal.
usage="usage: derive-testcmd.sh <repo> <install|check|test|uncovered|onDemand> [--at <rev>]
       derive-testcmd.sh --propose <repo> <install|check|test> <command> [--at <rev>]"
propose=
if [ "${1-}" = --propose ]; then
  [ $# -ge 4 ] || die "$usage"
  repo=$2
  field=$3
  propose=$4
  [ -n "$propose" ] || die "--propose needs the command to check, got an empty one — $usage"
  shift 4
else
  [ $# -ge 2 ] || die "$usage"
  repo=$1
  field=$2
  shift 2
fi
rev=
if [ $# -gt 0 ]; then
  [ $# -eq 2 ] && [ "$1" = --at ] || die "$usage"
  rev=$2
  case $rev in ''|-*) die "--at needs a commit, got '$rev' — $usage" ;; esac
fi

# git's own fatal — no repository there, or no such directory — exits 128, the
# one status that is a verdict on the repository. Any other non-zero status is
# git not running to an answer: 126 or 127 from a git that cannot be started,
# 128+N from a signal. Both git calls below tell the two apart.
gitout=$(git -C "$repo" rev-parse --git-dir 2>&1) || {
  gitrc=$?
  case $gitrc in 128) die "$repo is not a git repository" ;; esac
  unrunnable "git did not answer whether $repo is a git repository (exit $gitrc), so the Recipe cache was not read${gitout:+ — $gitout}"
}

case $field in
  install|check|test) ;;
  uncovered|onDemand) [ -z "$propose" ] || die "--propose takes an install, check or test command, not '$field' — $usage" ;;
  *) die "unknown Recipe field '$field' — expected install, check, test, uncovered or onDemand" ;;
esac

# A <rev> is consulted by the probes, which only a command field has:
# `uncovered` and `onDemand` are data that nothing runs, so accepting it there
# would answer a question nothing asked.
if [ -n "$rev" ]; then
  case $field in uncovered|onDemand) die "--at applies to the install, check and test fields, not '$field' — $usage" ;; esac
  revc=$(git -C "$repo" rev-parse --verify "$rev^{commit}") \
    || die "--at '$rev' does not resolve to a commit in $repo"
fi

# A proposed command is checked, never read: the checks below run on it as
# they run on a cache's field, but nothing is read from the cache and nothing
# is run. Its refusals are verdicts on the proposal, and say so.
if [ -n "$propose" ]; then
  subj="the proposed"
  tail="no command was run — propose a command that passes these checks"
  stale="a command that cannot run is refused before any command runs"
  stale5="so it is refused before any command runs"
  value=$propose
  errf=$(mktemp) || unrunnable "cannot create a temporary file to check the proposed $field command"
  trap 'rc=$?; rm -f "$errf" "$errf.idx" 2>/dev/null || :; exit $rc' EXIT
else
# The cache read, for the fields a Recipe holds. The checks below the
# `fi` that closes it run on the value it leaves in `value`.

# `--path-format=absolute` so the common dir is a real path whatever the
# caller's cwd. The workspace it names is git-env.mjs's resolveWorkspace() rule,
# written out below in shell.
common=$(git -C "$repo" rev-parse --path-format=absolute --git-common-dir 2>&1) || {
  gitrc=$?
  case $gitrc in 128) die "cannot resolve the common git dir of $repo — $common" ;; esac
  unrunnable "git did not resolve the common git dir of $repo (exit $gitrc), so the Recipe cache was not read${common:+ — $common}"
}
# The workspace is the rule in git-env.mjs's resolveWorkspace(), written out in
# shell rather than asked of node: the interpreter probe below must stay the
# first node call, since its refusals are pinned in that order. A common dir
# named `.git` belongs to its parent checkout. Otherwise the parent's `.git`,
# a symlink, a gitfile or a directory, that git resolves to the common dir
# makes the parent the workspace. Only an absent `<parent>/.git` is "not this
# parent": one that exists and that git refuses (a dangling or invalid gitfile,
# an unreadable one) fails the probe, never re-keys the cache to the common dir.
# Otherwise the common dir is the workspace itself (a bare repository, a
# submodule's git dir). git prints the realpath for a gitfile but the path as
# spelled for a `.git` directory, so its answer is canonicalised before the
# compare; `$target` stays absolute, since a relative operand is answered
# relative to the cwd. Only git's stdout is the answer: anything it writes to
# stderr on a success would otherwise land inside the path and fail the
# compare, re-keying the cache in silence. A refusal asks once more for the
# reason, its stderr alone.
real=$(cd -P "$common" 2>/dev/null && pwd -P) || real=$common
parent=${common%/*}
case ${real##*/} in
  .git) ws=$parent ;;
  *)
    ws=$common
    target=${real%/*}/.git
    if [ -e "$target" ] || [ -L "$target" ]; then
      named=$(git rev-parse --resolve-git-dir "$target" 2>/dev/null) || {
        gitrc=$?
        why=$(git rev-parse --resolve-git-dir "$target" 2>&1 >/dev/null) || :
        case $gitrc in 128) die "cannot resolve the workspace of $repo: $target — $why" ;; esac
        unrunnable "git did not resolve $target (exit $gitrc), so the Recipe cache was not read${why:+ — $why}"
      }
      named=$(cd -P "$named" 2>/dev/null && pwd -P) || named=
      if [ "$named" = "$real" ]; then ws=$parent; fi
    fi
    ;;
esac
cache="$ws/.fleet/recipe.json"

# Absent is its own refusal, ahead of the interpreter probe: it is the one
# state every fresh repository starts in, and its message must name the step
# that ends it rather than anything about a parser.
[ -e "$cache" ] || die "no Recipe cache at $cache — refusing to infer an Install step, a Check step or a Test entrypoint; $derive"

# An INVOCATION, not a name lookup: a version-manager shim satisfies
# `command -v node` and then fails, and its stderr would arrive below under the
# cache's name — a corrupt-cache refusal for a cache nobody read.
nodeerr=$(node -e 0 </dev/null 2>&1) || unrunnable "node is unusable, refusing to read the Recipe cache without the interpreter — $nodeerr"

# Validation and extraction in one pass, so a field is never printed out of a
# cache the checks did not pass. rc 0 prints the value; anything else carries
# the reason on stderr. An interpreter made chatty by the caller's environment
# writes on the SUCCESS path too, and whatever reaches the capture arrives
# inside the command this script hands claim-ticket.sh to run — so each stream
# is guarded on its own:
#
#   stderr is kept APART — to a file, never merged into the capture — because
#   NODE_OPTIONS or NODE_DEBUG chatter lands there.
#
#   stdout carries the value FRAMED, `recipe<` before it and `>recipe` after,
#   and the WHOLE capture must be exactly that frame, byte for byte:
#   the anchored match alone only proves the ends line up, so a shim whose
#   own chatter happens to spell out `recipe<`/`>recipe` around the real
#   frame would still pass it and splice that chatter into the value — node
#   writes the frame's own byte length to a second temp file ($lenf) before
#   writing the frame itself, and the capture is refused unless its length
#   matches that count exactly, closing the gap no anchor check alone can
#   close. A version-manager or proxy shim prints to stdout before exec'ing
#   the real node (`Now using node v22.0.0`), and one that does not exec can
#   print after node exits; the anchor and the length check both refuse it,
#   and the refusal names node's output, never the cache — the cache passed.
#   Refused, never recovered: no value is cut out of chatter. The end
#   sentinel also stops `$(…)` stripping a trailing newline off a value the
#   way an unframed capture always did — a value that itself ends in a
#   newline now survives inside the frame, and the trailing-operator check
#   below treats it exactly like a trailing `;` or `&`: refused, not
#   silently accepted.
errf=$(mktemp) || unrunnable "cannot create a temporary file to read the Recipe cache"
lenf=$(mktemp) || unrunnable "cannot create a temporary file to read the Recipe cache"
warnf=$(mktemp) || unrunnable "cannot create a temporary file to read the Recipe cache"
# Cleanup decides nothing: an `rm` that cannot be started would otherwise
# replace the script's own exit status with 127 (and print a line on the
# success path), so the status the script was leaving with is kept.
trap 'rc=$?; rm -f "$errf" "$lenf" "$warnf" "$errf.idx" 2>/dev/null || :; exit $rc' EXIT

open='recipe<' close='>recipe'
rc=0
framed=$(node -e '
const fs = require("fs");
const [file, field, open, close, lenFile, warnFile] = process.argv.slice(1);
const bad = (why) => { console.error(why.replace(/\0/g, "")); process.exit(2); };
let r;
try { r = JSON.parse(fs.readFileSync(file, "utf8")); } catch (e) { bad(`it does not parse: ${e.message}`); }
if (r === null || typeof r !== "object" || Array.isArray(r)) bad("it is not a JSON object");
for (const k of ["install", "test"])
  if (typeof r[k] !== "string" || !r[k].trim() || r[k].includes("\0")) bad(`\`${k}\` is not a non-empty command string`);
if (r.check !== true) {
  if (typeof r.check !== "string" || !r.check.trim() || r.check.includes("\0"))
    bad("`check` is neither `true` nor a non-empty command string — re-derive the Recipe so it names the Check step");
  if (typeof r.checkMutation !== "string" || !r.checkMutation.trim())
    bad("`check` is not `true` but `checkMutation` is missing — the change that turned the Check step red");
}
if (typeof r.derivedAt !== "string" || !/^[0-9a-f]{40}([0-9a-f]{24})?$/.test(r.derivedAt))
  bad("`derivedAt` is not a full commit id");
if (r.installClean !== true) bad("`installClean` is not true — the Install step was never proven to leave the tree clean");
const counted = Number.isInteger(r.testCount) && r.testCount > 0;
const mutated = typeof r.mutation === "string" && r.mutation.trim() !== "";
if (!counted && !mutated) bad("it carries no proof of real tests — neither a positive `testCount` nor a `mutation`");
if (!Array.isArray(r.uncovered)) bad("`uncovered` is not a list of { step, reason } entries — the merge-gating CI steps neither the Test entrypoint nor the Check step runs, `[]` for none");
const filled = (s) => typeof s === "string" && s.trim() !== "";
r.uncovered.forEach((u, i) => {
  if (u === null || typeof u !== "object" || Array.isArray(u) || !filled(u.step) || !filled(u.reason))
    bad(`\`uncovered\` entry ${i + 1} is not an object with a non-empty \`step\` and \`reason\``);
});
// `onDemand` is advisory: absent or malformed it reads as null and refuses
// nothing, the malformed case leaving its reason in warnFile for the caller to
// print. It is looked at only when asked for, so no other read changes.
const norm = (s) => s.trim().replace(/\s+/g, " ");
const onDemandFault = () => {
  if (!Array.isArray(r.onDemand)) return "`onDemand` is not a list of { command, what, when } entries";
  const steps = new Set(r.uncovered.map((u) => norm(u.step)));
  for (const [i, d] of r.onDemand.entries()) {
    const at = `\`onDemand\` entry ${i + 1}`;
    if (d === null || typeof d !== "object" || Array.isArray(d)) return `${at} is not an object`;
    for (const k of ["command", "what", "when"]) if (!filled(d[k])) return `${at} has no non-empty \`${k}\` string`;
    for (const k of ["what", "when"]) if (/[\r\n]/.test(d[k])) return `${at} has a \`${k}\` of more than one line`;
    if ("needs" in d && !filled(d.needs)) return `${at} has a \`needs\` that is not a non-empty string`;
    if ("ciStep" in d) {
      if (typeof d.ciStep !== "string" || !steps.has(norm(d.ciStep))) return `${at} has a \`ciStep\` that names no \`uncovered\` step`;
      if (!("needs" in d)) return `${at} has a \`ciStep\` but no \`needs\``;
    }
  }
  return "";
};
let onDemand = null;
if (field === "onDemand" && r.onDemand !== undefined) {
  const why = onDemandFault();
  if (why) fs.writeFileSync(warnFile, why.replace(/\0/g, "") + "\n");
  else onDemand = r.onDemand;
}
const value = field === "uncovered" ? JSON.stringify(r.uncovered) : field === "onDemand" ? JSON.stringify(onDemand) : r[field];
fs.writeFileSync(lenFile, String(Buffer.byteLength(open + value + close)));
process.stdout.write(open + value + close);
' "$cache" "$field" "$open" "$close" "$lenf" "$warnf" 2>"$errf") || rc=$?
# node's own refusal of the cache is exit 2 (an uncaught fault is exit 1), the
# reason on stderr either way; a status of 126 or above is the shell failing to
# run node or the system killing it mid-read, which says nothing about the cache.
# Only status 2 is node's verdict on the cache: every check above refuses
# through `bad`, so any other status is a fault outside those checks.
if [ "$rc" -ge 126 ]; then
  unrunnable "node did not finish reading the Recipe cache (exit $rc), so its usability is unknown"
fi
# The reason is read back with the shell's own `read`, never `cat`: a cat that
# cannot be started would otherwise leave a cache node really refused with an
# empty reason and a stray "cat: command not found" line. Like `$(cat ...)`, the
# substitution drops trailing newlines; `|| [ -n "$line" ]` keeps a last line
# that has none. A shell string cannot hold a NUL and a `read` loop stops at
# one, where `cat` kept the rest, so node's `bad` above strips NULs from its
# reason — a cache that holds NUL bytes is quoted back in its parse error.
# Nothing here may end the script before `die`: a stderr file that cannot be
# read back (opened, or read — bash's `read` leaves `line` unset on an error,
# which `set -u` then trips on) fails the substitution, and the `||` names that
# in the reason instead of aborting on the shell's own error, which under dash
# would also be an exit outside 0/1/3. A stderr that was read back but held
# nothing, only newlines, or only blanks (spaces, tabs, CRs) is no reason: with
# status 2 it names the exit status instead of a reason that reads as blank;
# with any other status node failed and said nothing about the cache, so its
# usability is unknown and that is exit 3.
# The blank set is spelled out, not a `[:space:]` class: this script's locale
# inventory stays what the pin comment above says it is. The `.` guards the
# newline that `$(…)` would strip.
if [ "$rc" -ne 0 ]; then
  reason=$({ while IFS= read -r line || [ -n "$line" ]; do printf '%s\n' "$line"; done <"$errf"; } 2>/dev/null) ||
    reason="(node's reason could not be read back from $errf)"
  blank=$(printf ' \t\r\n.')
  blank=${blank%.}
  case $reason in
    *[!"$blank"]*) ;;
    *)
      [ "$rc" -eq 2 ] ||
        unrunnable "node exited $rc without a reason, so its usability is unknown — an environment fault, not a verdict on the cache"
      reason="(node gave no reason, exit $rc)"
      ;;
  esac
  die "the Recipe cache at $cache is unusable: $reason — $derive"
fi
carriedmsg="node's stdout carried more than the framed Recipe value — expected exactly the value between '$open' and '$close', got '$framed'. The cache at $cache passed validation; the extra output comes from how node is launched here (a version-manager or proxy shim, a preload), and is refused rather than cut out of the command"
case $framed in
  "$open"*"$close") ;;
  *) die "$carriedmsg" ;;
esac
# A `cat` that cannot be started (126/127) is the environment's fault, as for
# `node` above; a `cat` that ran and failed refuses with its own reason, and a
# count file that was read but holds no digits is the corrupt-count refusal
# below.
rc=0
framedlen=$(cat "$lenf" 2>"$errf") || rc=$?
case $rc in
  0) ;;
  126|127) unrunnable "cat could not be started (exit $rc), so the Recipe cache cannot be read" ;;
  *) die "the Recipe cache at $cache is unusable: cat failed reading node's byte-count file (exit $rc): $(cat "$errf" 2>/dev/null) — $derive" ;;
esac
case $framedlen in
  ''|*[!0-9]*) die "the Recipe cache at $cache is unusable: node's byte-count file is missing or corrupt — $derive" ;;
esac
[ "${#framed}" -eq "$framedlen" ] || die "$carriedmsg"
value=${framed#"$open"}
value=${value%"$close"}
subj="the Recipe cache at $cache is invalid: its"
tail=$derive
stale="a Recipe that cannot run is stale, not a finding"
stale5="so the Recipe is stale, not a finding"

# `uncovered` and `onDemand` are data, not commands: nothing runs them and
# nothing appends to them, so none of the command checks below apply.
# JSON.stringify above made each one line. A malformed `onDemand` is read as
# `null` with node's reason as a warning, never as a refusal: the field never
# decides whether the Recipe is usable. `read` rather than `cat`, as for the
# reason above: nothing here may end the script before it prints the value.
case $field in
  uncovered|onDemand)
    warning=
    IFS= read -r warning <"$warnf" || :
    [ -z "$warning" ] || printf '%s: warning: %s — the Recipe stays usable, and onDemand reads as null\n' "$NAME" "$warning" >&2
    printf '%s\n' "$value"
    exit 0
    ;;
esac
fi

# claim-ticket.sh appends the runner's own arguments after this string
# textually (`exec sh -c '<cmd> "$@"' agent-test "$@"`), so a command ending in
# `;`, `&`, or a newline lets a real shell read the caller's "$@" as an
# unrelated top-level command instead of args reaching the Test entrypoint, and
# one containing a `#`-led word swallows everything after it, "$@" included, as
# a comment. review-core.mjs's shared test run hands the string to
# suite-slot.mjs single-quoted and appends no arguments, so neither hazard
# reaches it there. A trailing
# newline is checked here too: the frame above lets a value keep one
# where an unframed `$(…)` capture always dropped it silently, so a value
# that used to read as `true;` now reads as `true;\n` and would otherwise
# slip past a check written for the no-newline case. Checked on the raw
# string for the trailing operator (adjacency to whitespace is not what
# makes `;`/`&` a shell operator) and on the same naive field split the
# leading-word check below already trusts for the comment word, since
# neither hazard is about whether the command resolves.
case $value in
  *';'|*'&'|*'
') die "$subj $field command '$value' ends in ';', '&', or a newline — a runner-appended argument after it would run as an unrelated command instead of reaching the Test entrypoint; $tail" ;;
esac
set -f
IFS=' 	
'
# shellcheck disable=SC2086 # field splitting is the point: scanning every word
for word in $value; do
  case $word in
    '#'*) set +f; die "$subj $field command '$value' contains a '#' word — a runner-appended argument would be swallowed as a comment rather than reaching the Test entrypoint; $tail" ;;
  esac
done
set +f

# The failure-to-run probe. The leading word is found by the shell's own field
# splitting with globbing off, past any `NAME=value` prefix assignments. A word
# carrying quoting or an expansion cannot be settled without running the
# command, and running it is exactly what this script never does, so such a
# word is accepted unprobed rather than refused on a split it cannot trust —
# the runner then fails loudly at run time, which is where it would anyway.
# IFS is set, not inherited, so the split is the default one whatever the
# caller exported.
set -f
IFS=' 	
'
# shellcheck disable=SC2086 # field splitting is the point: the leading word
set -- $value
set +f
while [ $# -gt 0 ]; do
  case $1 in
    [A-Za-z_]*=*)
      case ${1%%=*} in *[!A-Za-z0-9_]*) break ;; esac
      shift ;;
    *) break ;;
  esac
done
[ $# -gt 0 ] || die "$subj $field command names no command, only assignments — $tail"
# On disk, in <repo>, so a relative `./run-tests.sh` resolves where the command
# itself will run from. `command -v` alone is not exec-bit-aware for a
# `/`-containing word under dash (Ubuntu's default /bin/sh): it only stat()s
# the path there, never checking execute permission — measured: `dash -c
# 'command -v ./run.sh'` on a chmod 0644 file exits 0. `[ -x ]` is the
# exec-bit-aware check that closes the gap; a bare name (builtin or a PATH
# match) has no path to test and is left to `command -v`.
ondisk() {
  (cd "$repo" && command -v -- "$1" || exit 1
    case $1 in */*) [ -x "$1" ] || exit 1 ;; esac) >/dev/null 2>&1 \
    || die "$subj $field command '$1' is not found or not executable from $repo — $stale; $tail"
}
# The path a relative `/`-containing word names under <repo>, its `.` and `..`
# segments folded, in `inrepo`. Status 1, nothing set, for an absolute word, a
# word that climbs out of <repo>, or one that names <repo> itself: none of them
# is a path <rev>'s tree can hold, so the disk answers for them.
inside() {
  case $1 in /*) return 1 ;; esac
  in_rest=$1/
  inrepo=
  while [ -n "$in_rest" ]; do
    in_seg=${in_rest%%/*}
    in_rest=${in_rest#*/}
    case $in_seg in
      ''|.) ;;
      ..)
        [ -n "$inrepo" ] || return 1
        case $inrepo in */*) inrepo=${inrepo%/*} ;; *) inrepo= ;; esac ;;
      *) inrepo=${inrepo:+$inrepo/}$in_seg ;;
    esac
  done
  [ -n "$inrepo" ]
}
# The mode <rev>'s tree records at the <repo> path $1 — 100755, 100644, 120000,
# 160000 or 040000 — in `mode`, empty when the tree holds no entry there. A
# git that cannot list it is no verdict: exit 3.
revmode() {
  mode=$(git -C "$repo" ls-tree "$revc" -- ":(literal)$1" 2>"$errf") || {
    listed=$?
    unrunnable "cannot list '$1' in the tree of $rev in $repo to check its $field command (git ls-tree exit $listed): $(cat "$errf" 2>/dev/null)"
  }
  mode=${mode%% *}
}
# Whether the word $2, naming the <repo> path $1, runs in <rev>'s tree. An
# executable file there runs. A symlink or a submodule entry — the path's own
# or a directory's on the way to it — is accepted unprobed, as the
# vacuous-suite probe accepts one: the shell follows a link, the Install step
# populates a submodule. A path the tree does not hold runs only when git
# ignores it, as generated output such as an Install step's product, with the
# ignore rules read from <repo>'s working copy, the one place git reads them
# from. Anything else — a file without the exec bit, a directory, an absent
# path git does not ignore — is refused.
atrev() {
  refusal="$subj $field command '$2' is not found or not executable from $repo at $rev — $stale; $tail"
  # A word ending in `/` or `/.` asks for a directory, and the shell runs no
  # directory — measured: with bin/run.sh an executable file, `sh -c
  # './bin/run.sh/'` and `sh -c './bin/run.sh/.'` each exit 126 — though
  # inside() folds it to the path of the entry it ends in.
  case $2 in */|*/.) die "$refusal" ;; esac
  revmode "$1"
  case $mode in
    100755|120000|160000) return 0 ;;
    '') ;;
    *) die "$refusal" ;;
  esac
  at_lead=$1
  while :; do
    case $at_lead in */*) at_lead=${at_lead%/*} ;; *) break ;; esac
    revmode "$at_lead"
    case $mode in 120000|160000) return 0 ;; esac
  done
  ignored=0
  git -C "$repo" check-ignore -q --no-index -- "$1" 2>"$errf" || ignored=$?
  case $ignored in
    0) ;;
    1) die "$refusal" ;;
    *) unrunnable "cannot ask git whether $repo ignores its $field command '$2' (git check-ignore exit $ignored): $(cat "$errf" 2>/dev/null)" ;;
  esac
}
# With `--at`, a `/`-containing word that names a path inside <repo> is judged
# against <rev>'s tree, the one the command will run in; an absolute or
# escaping one, and a bare name, keep the disk's answer.
case $1 in
  *[\'\"\\\$\`\(\)\{\}\<\>\|\&\;\*\?\[\~]*) ;;
  */*)
    if [ -n "$rev" ] && inside "$1"; then atrev "$inrepo" "$1"; else ondisk "$1"; fi ;;
  *) ondisk "$1" ;;
esac

# The vacuous-suite probe, for the Test entrypoint only. A pattern that
# matches no tracked file selects no tests, and a runner handed one can pass
# having run nothing: `node --test` over a glob that matches nothing reports
# `tests 0` and exits 0. The suite moved and the Recipe did not, so it is
# stale, refused like a binary that is gone. Tracked, not present on disk: a
# fresh worktree holds only what is tracked. Only a word the shell globs as
# written, from <repo>, can be settled without running the command. The scan
# reads the whole command one character at a time under one rule: a region
# inside `'…'`, `"…"`, backticks, `$(…)` or `${…}`, or a `\`-escaped byte, is
# opaque, and makes the piece it belongs to quoted or expansion-bearing,
# accepted unprobed whole; so does a `{`, `}`, `~` or bare `$`. Inside a `$(…)`
# or a `${…}` the quotes and the substitutions are read as the shell reads
# them, so a quoted `)` or `}` closes nothing, and a `"…"` holds substitutions
# of its own. A backslash and a newline together are removed before the shell
# splits words, so they quote nothing and end nothing. An unquoted `;`, `&`,
# `|`, `(`, `)`, `<` or `>` is an operator to the shell whether or not
# whitespace surrounds it, and an unquoted blank ends a piece: each piece is
# judged as a word of its own. A quote, a backtick or a `$(` or `${` still open
# at the end of the command is refused: `sh -c` dies on it, so it is a Recipe
# that cannot run. An option, an `=`
# assignment or value, a path outside <repo>, or the target of a `<` or `>`
# redirection is the program's own to read, or selects no test, and is
# accepted unprobed too. A join or a group, an unquoted newline included, is
# refused as soon as the scan reaches it, so no piece after one is judged.
# A program's own directory option,
# such as `git -C`, does not stop it: whether that option moves where the
# program resolves a pattern is the program's to say, so a Recipe must quote a
# pattern that a program resolves under its own directory option, as in
# `git -C web ls-files -- '*.test.ts'`. An unquoted pattern under a program's
# own directory option is still judged from <repo>, so a Recipe proven while a
# file of the same name was tracked both at the root and under the option's
# directory is still accepted after the one under the directory goes away,
# though the program then finds nothing there. A word right after an option
# written without `=`, with no operator between them, is accepted unless it
# has a `/` or a `.`: it may be that option's value, which names no path. A
# pattern under a path git ignores names generated output, such as a build
# the Install step produces, which is never tracked, so it is accepted too,
# and so is one through a symlink or a submodule, which git lists as one
# entry and declines to be asked beneath, and the shell follows or the
# Install step populates. `[` is a pattern only with a `]` after it, so the
# `[` builtin is not. The probe is git's `:(glob)` pathspec, whose `*` and
# `?` match a leading dot where the shell's do not, so a pattern whose only
# tracked matches are dotfiles is accepted though the shell would match
# nothing. With `--at <rev>` the tracked files are <rev>'s tree, read into a
# private index file, and the symlink and submodule test reads that tree
# too; the ignore rules are still <repo>'s working copy's, the one place git
# reads them from. A git call of the probe that fails is git not
# running to an answer, exit 3: no verdict on the cache or on a proposal, so
# recipe-prove.mjs never reads it as NOT PROVEN.
if [ "$field" = test ]; then
  # An ambient index would answer `ls-files` for whatever repository or commit
  # the caller is in the middle of, not for <repo>'s tracked files.
  unset GIT_INDEX_FILE
  where=$repo
  if [ -n "$rev" ]; then
    where="$repo at $rev"
    export GIT_INDEX_FILE="$errf.idx"
    git -C "$repo" read-tree "$revc" 2>"$errf" || {
      listed=$?
      unrunnable "cannot read the tree of $rev in $repo (git read-tree exit $listed): $(cat "$errf" 2>/dev/null)"
    }
  fi
  # Whether <path> is a directory git lists as ONE entry and never beneath: a
  # symlink (the shell follows it) or a submodule (a gitlink, mode 160000, that
  # the Install step populates). A symlink is a link on disk in <repo> itself
  # and a mode-120000 entry in <rev>'s tree; a gitlink is an index entry either
  # way. Status 0 yes, 1 no, 2 git could not say (its exit status in `listed`,
  # its reason in `$errf`).
  opaque() {
    if [ -z "$rev" ] && [ -L "$repo/$1" ]; then return 0; fi
    entries=$(git -C "$repo" ls-files -s -- ":(literal)$1" 2>"$errf") || { listed=$?; return 2; }
    printf '%s\n' "$entries" \
      | { while read -r mode _ _ path; do
            [ "$path" = "$1" ] || continue
            case $mode in
              160000) exit 0 ;;
              120000) [ -n "$rev" ] && exit 0 ;;
            esac
          done; exit 1; }
  }
  # Judge one piece of the command: $1 is `P` (plain: the shell globs it as
  # written) or `Q` (quoted or expansion-bearing: opaque), $2 the piece. Dies
  # on a stale pattern; otherwise returns 0 having accepted the piece.
  judge() {
    piece=$2
    was=$before
    before=$piece
    if [ -n "$redir" ]; then redir=; return 0; fi
    [ "$1" = P ] || return 0
    case $piece in
      -*|*=*|/*|*..*) return 0 ;;
      *'*'*|*'?'*|*'['*']'*) ;;
      *) return 0 ;;
    esac
    case $was in
      -*=*) ;;
      -*) case $piece in */*|*.*) ;; *) return 0 ;; esac ;;
    esac
    # The second pathspec is the directories the piece matches: the shell
    # hands `tests/*` the directory `tests/unit`, which ls-files lists only as
    # the prefix of the files beneath it.
    tracked=$(git -C "$repo" ls-files -- ":(glob)$piece" ":(glob)${piece%/}/**" 2>"$errf") || {
      listed=$?
      unrunnable "cannot list the files tracked in $where to check its test command's pattern '$piece' (git ls-files exit $listed): $(cat "$errf" 2>/dev/null)"
    }
    [ -z "$tracked" ] || return 0
    lead=${piece%%[*?[]*}
    while :; do
      case $lead in */*) lead=${lead%/*} ;; *) break ;; esac
      opq=0
      opaque "$lead" || opq=$?
      case $opq in
        0) return 0 ;;
        1) ;;
        *) unrunnable "cannot ask git whether '$lead' is a symlink or a submodule in $where, to check its test command's pattern '$piece' (git ls-files exit $listed): $(cat "$errf" 2>/dev/null)" ;;
      esac
    done
    ignored=0
    git -C "$repo" check-ignore -q --no-index -- "$piece" 2>"$errf" || ignored=$?
    case $ignored in
      0) ;;
      1) die "$subj test command's pattern '$piece' matches no file tracked in $where — a Test entrypoint that selects no tests passes having run nothing, $stale5; a pattern that a program resolves under its own directory option, such as git -C, must be quoted; $tail" ;;
      *) unrunnable "cannot ask git whether $repo ignores its test command's pattern '$piece' (git check-ignore exit $ignored): $(cat "$errf" 2>/dev/null)" ;;
    esac
  }
  # End the piece being read, if there is one, and judge it.
  flush() {
    if [ -n "$scan_piece" ]; then judge "$scan_kind" "$scan_piece"; fi
    scan_piece=
    scan_kind=P
  }
  # Refuse the Test entrypoint for the unquoted join or group $1 names.
  joined() {
    die "$subj $field command '$value' has an unquoted $1, which joins or groups commands — a runner-appended argument would land after the last one, not reach the Test entrypoint; write one invocation with no unquoted operator or newline (a directory option such as npm --prefix web test, pnpm -C web, make -C web, go -C web, mvn -f web, gradle -p web, or a tracked script; or sh -c 'cd web && npm test -- \"\$@\"' sh so the appended arguments reach the inner command), and list any other step in uncovered; $tail"
  }
  nl='
'
  before=
  redir=
  scan_rest=$value
  scan_piece=
  scan_kind=P
  scan_sq=
  scan_ctx=
  scan_top=
  # The regions open around the scan point, innermost first: `"` a double
  # quote, a backtick, `(` a `$(`, `{` a `${`. A single quote holds nothing
  # inside it, so it is a flag, not a region.
  scan_push() {
    scan_ctx=$1$scan_ctx
    scan_top=$1
  }
  scan_pop() {
    scan_ctx=${scan_ctx#?}
    scan_top=${scan_ctx%"${scan_ctx#?}"}
  }
  # After a `$` already read: a `(` or `{` right behind it opens a region.
  scan_dollar() {
    case $scan_rest in
      '('*) scan_push '('; scan_piece=$scan_piece'('; scan_rest=${scan_rest#?} ;;
      '{'*) scan_push '{'; scan_piece=$scan_piece'{'; scan_rest=${scan_rest#?} ;;
    esac
  }
  while [ -n "$scan_rest" ]; do
    scan_c=${scan_rest%"${scan_rest#?}"}
    scan_rest=${scan_rest#?}
    if [ -n "$scan_sq" ]; then
      scan_piece=$scan_piece$scan_c
      if [ "$scan_c" = "'" ]; then scan_sq=; fi
      continue
    fi
    if [ "$scan_c" = '\' ]; then
      scan_next=${scan_rest%"${scan_rest#?}"}
      scan_rest=${scan_rest#?}
      # A backslash and a newline are removed before the shell splits words:
      # they quote nothing and end nothing.
      if [ "$scan_next" = "$nl" ]; then continue; fi
      scan_piece=$scan_piece$scan_c$scan_next
      scan_kind=Q
      continue
    fi
    case $scan_top in
      '"')
        scan_piece=$scan_piece$scan_c
        case $scan_c in
          '"') scan_pop ;;
          '`') scan_push '`' ;;
          '$') scan_dollar ;;
        esac
        continue ;;
      '`')
        scan_piece=$scan_piece$scan_c
        if [ "$scan_c" = '`' ]; then scan_pop; fi
        continue ;;
      '('|'{')
        scan_piece=$scan_piece$scan_c
        case $scan_c in
          "'") scan_sq=1 ;;
          '"') scan_push '"' ;;
          '`') scan_push '`' ;;
          '$') scan_dollar ;;
          '(') if [ "$scan_top" = '(' ]; then scan_push '('; fi ;;
          ')') if [ "$scan_top" = '(' ]; then scan_pop; fi ;;
          '{') if [ "$scan_top" = '{' ]; then scan_push '{'; fi ;;
          '}') if [ "$scan_top" = '{' ]; then scan_pop; fi ;;
        esac
        continue ;;
    esac
    case $scan_c in
      "'") scan_sq=1; scan_kind=Q; scan_piece=$scan_piece$scan_c ;;
      '"') scan_push '"'; scan_kind=Q; scan_piece=$scan_piece$scan_c ;;
      '`') scan_push '`'; scan_kind=Q; scan_piece=$scan_piece$scan_c ;;
      '$')
        scan_kind=Q
        scan_piece=$scan_piece$scan_c
        scan_dollar ;;
      '{'|'}'|'~') scan_kind=Q; scan_piece=$scan_piece$scan_c ;;
      ' '|'	') flush ;;
      # A join or a group is refused on the Test entrypoint: a runner appends
      # its arguments after the whole string, so they reach only the last
      # command. An unquoted newline ends a command as `;` does. A
      # redirection's own `&`, and the `<` or `>` itself, are not.
      "$nl")
        flush
        joined newline ;;
      ';'|'&'|'|'|'('|')'|'<'|'>')
        flush
        if [ -z "$redir" ]; then
          case $scan_c in
            '<'|'>') ;;
            *) joined "'$scan_c'" ;;
          esac
        fi
        before=
        case $scan_c in '<'|'>') redir=1 ;; esac ;;
      *) scan_piece=$scan_piece$scan_c ;;
    esac
  done
  flush
  if [ -n "$scan_sq" ] || [ -n "$scan_ctx" ]; then
    die "$subj test command leaves a quote, a backtick, a \$( or a \${ open, so sh cannot run it — $stale; $tail"
  fi
fi

printf '%s\n' "$value"
