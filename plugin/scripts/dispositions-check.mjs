#!/usr/bin/env node
// The disposition check: a review fix-applier's rulings on a review's
// findings, checked as code rather than read back from its report. The
// fix-applier writes its record to `<scratch>/dispositions-fix-pr-<M>[-x].json`,
// one file per fix-applier; the review result file it answers is
// `<scratch>/pr<M>/<run>/review.json`, `<run>` the run root the PR's latest
// `reviewed=<head>:<survived>/<refuted>/<unverified>:<run>` names. This module
// reads the two together and judges the record; `ledger.mjs dispositions`
// runs that judgement and writes its verdict onto the PR's ledger row as a
// token `ledger.mjs dispatch` gates the PR's finisher on:
//
//   dispositions-ok=fix-pr-<M>[-x]:<run>        every rule below held
//   dispositions-mismatch=fix-pr-<M>[-x]:<run>  at least one entry broke one
//   dispositions-escalate=fix-pr-<M>[-x]:<run>  the maintainer answers: either every
//                                               rule held but a critical or important
//                                               finding was deferred
//                                               `remedy-outside-diff`, or a rule broke
//                                               and an earlier fix-applier's record on
//                                               the same review already had
//   dispositions-unchecked=fix-pr-<M>[-x]:<run> no rule broke, but where a deferral was
//                                               filed could not be read
//   escalation-answer=<run>:<bucket>[<index>]:upheld|sent-back
//                                               the maintainer's answer to one escalated
//                                               finding, written by the verb's --uphold
//                                               and --send-back and by nothing else
//
// `<run>` is the review's own run, so a verdict on one review never answers
// a later one — a second review at the same head included.
//
// The record:
//
//   { "head": "<the review file's head>",
//     "run": "<the review's run root, as the review path names it>",
//     "entries": [ { "bucket": "survived" | "unverified" | "refuted",
//                    "index": <position in that bucket of the review file>,
//                    "scope": "in" | "out",
//                    "claimKind": "behavior" | "shape",
//                    "disposition": "apply" | "defer",
//                    "reason": "<string>",          required, non-empty, on a `refuted` entry; else optional
//                    "issue": <number>,             optional: filed or commented to
//                    "verdictPath": "<path>",       optional: a suggestion's refuter verdict
//                    "remedyFiles": ["<path>", …],  optional: files the remedy names
//                    "charge": "false-claim" | "unmet" | "both" | "none",
//                                                   the Charge, on an entry whose finding stands
//                    "chargeReason": "defect-outside-acceptance" | "not-the-implementers-text"
//                                  | "claim-about-untouched-code"
//                                                   required with charge none, and only with it
//                  }, … ] }
//
// One entry per `survived` finding and per `unverified` finding, plus one per
// `refuted` finding the fix-applier reverses. A `refuted` entry carries
// `scope`, `claimKind` and `disposition` like every other entry, and a
// non-empty `reason` holding the evidence that reverses it; a missing or blank
// `reason` is a mismatch. A position is stable because a review round's file
// never changes.
//
// Rules — each broken one is reported as `<bucket>[<index>]: <rule>`:
//   - Run: with a ledger, `run` is the run the PR's latest `reviewed=` names. A
//     record naming another run, or none, answers a review that is not this
//     one — a fix-applier that ruled on an earlier review at the same head
//     included — and is a mismatch. Without a ledger nothing names the run,
//     and `run` is not read.
//   - Coverage: a `survived` or `unverified` finding with no entry was
//     dropped. An entry naming no finding, or a second entry for one finding,
//     answers nothing.
//   - Shape: `scope`, `claimKind` and `disposition` take the values above;
//     the optional fields, when present, take the types above.
//   - Scope presumption: the touched lines are the new-side lines of
//     `git diff <merge-base> <head>`, the merge-base taken between
//     `origin/main` and the review's `<head>` — never the worktree's later
//     commits, so a fix-applier commit that shifts lines changes nothing
//     here. A finding whose `file` and `line` sit on a touched line is in
//     scope whatever the entry declares, and a finding with no `line` (or no
//     `file`) is in scope. Otherwise the declared `scope` stands.
//   - Charge: a finding stands when it is `survived` and not deferred with
//     `reason` `false-rationale`, or `refuted` — an entry there is a reversal.
//     An `unverified` finding never stands. On the record answering the PR's
//     first review — firstReview() in ledger-grammar.mjs, this record's run
//     counted as answered — every entry whose finding stands carries a
//     `charge`; a record answering a later review, or one checked with no
//     ledger, needs none. A `charge` or `chargeReason` an entry carries is
//     judged wherever it appears: a value outside the ones above, a `charge`
//     of `none` with no `chargeReason`, a `chargeReason` with any other
//     `charge` or with no `charge`, and an entry declared `out` that the
//     presumption above leaves out of scope charged anything but `none` are
//     each a mismatch.
//   - An in-scope `survived` finding deferred passes only with `reason` one
//     of ALLOWED_DEFER. Any other reason, or none, is a mismatch.
//     `disposition` has no `dismiss`: an in-scope `survived` finding verified
//     correct, needing no change, is deferred with `reason` `false-rationale`
//     and filed on the suggestion-band record.
//   - `remedy-outside-diff` passes only when `remedyFiles` names at least one
//     file absent from the file list of `git diff <merge-base>...<head>`
//     (renames and deletions listed on both sides, so a file the PR deleted
//     or moved away is in the diff). Empty `remedyFiles`, or every file named
//     inside the diff, is a mismatch. The reason can be gamed by naming any
//     untouched file, so a deferral for it of a `critical` or `important`
//     finding — or of one whose severity is neither that nor `suggestion` —
//     is escalated rather than passed: the verdict is `escalate`, and the
//     output names each such finding. A `suggestion` passes as `ok`. A record
//     that also breaks a rule is a `mismatch`, its escalations printed too.
//     The maintainer's answers (below) clear an escalation.
//   - Refuter evidence: a suggestion — an `unverified` finding no refuter
//     was dispatched against (`refutersDispatched` zero or absent) — needs
//     `verdictPath` when it is in scope, by the presumption above or by its
//     entry, and when it is out of scope with `claimKind` `behavior`, above
//     the claim bar; out of scope below it, its `verdictPath` is never read.
//     `verdictPath` is an absolute path to a file under the fix-applier's own
//     run root, `<scratch>/pr<N>/fix-XXXXXXXX/<finding>/`, holding a JSON
//     object that validates against the refuter verdict schema
//     `{refuted, reason}`. No `verdictPath`, or a path outside that root, is
//     a mismatch in either scope. In scope a file missing, or one failing
//     the schema — or abstaining, `inconclusive: true` — is a mismatch too.
//     Out of scope, under a finding directory that exists, it is a refuter that
//     crashed or abstained and decided nothing. `refuted: true` puts the
//     finding on filing row 4 in scope and 6a out of scope, where applying
//     it is a mismatch too; `refuted: false` on row 5 in scope and 6b out of
//     scope. Out of scope, a refuter that decided nothing puts it on row 6b,
//     where applying it is a mismatch.
//   - Filing: every deferral names in `issue` the issue it was filed to, and
//     that issue — read back through `gh issue view --json
//     labels,state,title` — must be its finding's home in this table. A
//     mismatch names the row the entry broke:
//
//       row  finding                                             home
//       1    survived, in scope, deferred for an allowed         open, needs-triage
//            reason other than false-rationale
//       2    survived, in scope, deferred false-rationale        suggestion-band record
//       3    unverified, its refuters dispatched and crashed     open, needs-triage
//            or abstained
//       4    in-scope suggestion, its refuter refuted it         suggestion-band record
//       5    in-scope suggestion, its refuter let it survive     applied, or deferred as row 1
//       6a   out-of-scope suggestion alleging wrong behavior,    suggestion-band record
//            its refuter refuted it
//       6b   out-of-scope suggestion alleging wrong behavior,    open, needs-triage
//            its refuter let it survive, crashed or abstained
//       7    claimKind shape, below the claim bar                suggestion-band record
//       8    survived, out of scope, whatever its reason         open, needs-triage
//
//     The labels in the table and below are Label roles (label-map.mjs): the
//     script reads a home's labels, and words the home, as the strings the
//     Label map maps those roles to — `needs-triage`, `ready-for-agent`,
//     `ready-for-human` and `wontfix` are the identity map's spellings.
//
//     Row 4 outranks row 7, and row 7 every other row. A row-5 deferral is
//     held to row 1's reasons: one of ALLOWED_DEFER other than
//     false-rationale, `remedy-outside-diff` under the rule above. A row-6b
//     or row-8 deferral is held to no reason and escalates nothing, whatever
//     its severity. An open home carries exactly one triage label, its row's or
//     a stronger one: every open row is filed `needs-triage`, and
//     `ready-for-agent` and `ready-for-human`, which only triage sets, answer
//     one too — a duplicate finding is a comment there, never a relabel. The
//     suggestion-band record is the issue titled `PR #<pr> review: the
//     suggestion band, checked`, already closed and labelled `wontfix`.
//     `claimKind` is trusted: the script never judges whether a claim is
//     about shape. A deferral no row holds — a reversed refutation whose
//     claim is about behavior — is a mismatch naming no filing-table row.
//
// Unchecked: `gh` unreachable, or a deferral's issue it cannot read, leaves
// that entry's filing unjudged. With no rule broken and nothing escalated the
// verdict is `unchecked`, which `ledger.mjs dispatch` refuses a finisher on —
// never ok, and never a mismatch, since the record broke nothing. Run the
// verb again once `gh` answers.
//
// Escalation answers: the maintainer answers an escalated finding `upheld` —
// the deferral stands — or `sent-back` — the finding is applied in this PR.
// `ledger.mjs dispositions <member> --scratch <dir>` takes `--uphold <list>`
// and `--send-back <list>`, each a comma-separated list of `<bucket>[<index>]`
// as the output prints it, and records the answers for the escalated member,
// `fix-pr-<M>[-x]`, in one write that adds
// `escalation-answer=<run>:<bucket>[<index>]:upheld|sent-back` per finding to
// the PR's row and replaces the escalate with the verdict the record then
// earns: `ok` — `unchecked` when a filing could not be read — with every
// finding upheld; `mismatch`, or `escalate` when an earlier fix-applier's
// record on the same review already failed, with any sent back. A send-back
// is a failure like any other. `<run>` is the review whose escalation the
// answer settles, so an answer on one review answers nothing on a later one.
//
// Every record judged against a review reads that review's answers off the
// PR's rows, whether or not the run records any: an upheld finding is no
// escalation, and an entry that defers a sent-back finding is a violation
// whatever its reason. Running the verb again with no answer flags therefore
// reproduces the verdict and its violations.
//
// A run that records answers refuses — nothing judged, the ledger
// byte-identical — unless: the PR's current dispositions
// verdict on its latest review is an escalate naming the member; no
// fix-applier on the PR is live; the record, judged with the answers already
// on the row, breaks no rule; every listed finding is one the record escalates,
// none listed twice or both ways; and every escalation of the record has an
// answer. A record that breaks a rule has no outside-diff escalate to answer:
// a second failure on one review clears only with a new review.
//
// Who writes what. This module is the judgement, and writes nothing.
// `ledger.mjs dispositions` runs judgeMember() in-process over the ledger it
// loaded and is the only writer of a dispositions verdict and of an
// escalation answer: its exit status is 0 for `ok`, 1 for `mismatch`,
// `escalate` or `unchecked` — a verdict, written — and 2 for nothing judged
// and nothing written, which is a bad flag, an answer the run refuses to
// record, no valid Label map (the message names `label-map.mjs ensure`), an
// unreadable or malformed review file, a record file that exists but cannot
// be read, a git or ledger failure. A missing or unparseable RECORD is judged,
// not refused: the fix-applier wrote nothing a reader can use, so every
// finding it had to cover is dropped.
//
// This script is the standalone check, a `/review-and-fix` with no
// controller: `--no-ledger --review <path>` names the review's file, and the
// record is judged all the same, the exit status the whole verdict — 0 ok,
// 1 anything else, 2 nothing judged — with no token written and `token` in the
// stdout payload null. A repository's `.fleet/ledger.md` outlives the fleet
// run that wrote it, so a ledger at the default path that exists is never
// skipped: without `--no-ledger` it is a refusal (exit 2) naming the verb.
// Only a path that does not exist is "no ledger", and `--no-ledger` names
// that state outright: no ledger is looked for, whatever the repository
// holds. `--ledger`, `--uphold` and `--send-back` are the verb's and refused.

import { readFileSync, existsSync, lstatSync, realpathSync, statSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join, dirname, basename, isAbsolute, relative, posix, sep } from "node:path";
import { makeDie, defineFlags } from "./arg.mjs";
import { isCLI } from "./is-cli.mjs";
import { gitEnv } from "./git-env.mjs";
import { fleetFile, FleetDirUnresolvable } from "./fleet-dir.mjs";
import { readLabelMap } from "./label-map.mjs";
import { parseMember, memberTokens, rowNums, dispositionsToken, escalationAnswerToken, escalationAnswers, firstReview, prTokens } from "./ledger-grammar.mjs";
import { deriveRun, LedgerError } from "./fleet-tick.mjs";
import { VERDICT_SCHEMA } from "./review-core.mjs";

const NAME = "dispositions-check";

// Two spellings of one commit: either head a prefix of the other, the way a
// record's head (7-40 hex) is matched against its review's full head.
// Exported: tier-outcomes.mjs matches a review file's head to its ledger
// token's the same way.
export const sameHead = (a, b) => a.startsWith(b) || b.startsWith(a);

// ---------------------------------------------------------------------------
// pure core — no filesystem or process access until main()
// ---------------------------------------------------------------------------

const REMEDY_OUTSIDE_DIFF = "remedy-outside-diff";
export const ALLOWED_DEFER = Object.freeze(["false-rationale", "mutual-exclusion", "remedy-worse", REMEDY_OUTSIDE_DIFF]);
const COVERED = ["survived", "unverified"];
const BUCKETS = [...COVERED, "refuted"];
const ENUMS = { scope: ["in", "out"], claimKind: ["behavior", "shape"], disposition: ["apply", "defer"] };
// The rule an entry breaks when it defers a finding the maintainer sent back.
const SENT_BACK = "sent back to be applied in this PR — the maintainer answered this finding's escalation, and this entry defers it; a deferral is a mismatch whatever its reason";

// A Charge: what a finding that stands on a PR's first review says about the
// work as submitted. `none` names one of CHARGE_REASONS; no other Charge does.
export const CHARGES = Object.freeze(["false-claim", "unmet", "both", "none"]);
export const CHARGE_REASONS = Object.freeze(["defect-outside-acceptance", "not-the-implementers-text", "claim-about-untouched-code"]);

// The filing table: a deferral's home by its finding's state. `record` is the
// suggestion-band record; `open` the Label role of the weakest triage label an
// open home may carry — a role, never a string: homeText and homeHolds read the
// string it maps to from the Label map handed to checkDispositions.
export const FILING_ROWS = Object.freeze({
  1: { finding: "an in-scope survived finding deferred for an allowed reason other than false-rationale", open: "needs-triage" },
  2: { finding: "an in-scope survived finding deferred false-rationale", record: true },
  3: { finding: "an unverified finding whose refuters crashed or abstained", open: "needs-triage" },
  4: { finding: "an in-scope suggestion its refuter refuted", record: true },
  5: { finding: "an in-scope suggestion its refuter let survive", open: "needs-triage" },
  "6a": { finding: "an out-of-scope suggestion alleging wrong behavior, its refuter refuted it", record: true },
  "6b": { finding: "an out-of-scope suggestion alleging wrong behavior, its refuter let it survive, crashed or abstained", open: "needs-triage" },
  7: { finding: "a finding whose claim is about shape, below the claim bar", record: true },
  8: { finding: "an out-of-scope survived finding, whatever its reason", open: "needs-triage" },
});
// The triage roles by rank, weakest first: an open home may carry a label in
// its row's tier or a later one, never an earlier. `ready-for-agent` and
// `ready-for-human` share the upper tier: triage sets either one only after it
// assessed the issue and attached a brief, so a later duplicate finding adds
// evidence to it rather than re-entering the queue.
const TRIAGE_TIERS = [["needs-triage"], ["ready-for-agent", "ready-for-human"]];
const tierOf = (role) => TRIAGE_TIERS.findIndex((tier) => tier.includes(role));
// The roles an open home of `row` may carry, weakest tier first.
const acceptedRoles = (row) => TRIAGE_TIERS.flat().filter((role) => tierOf(role) >= tierOf(row.open));
// Every row accepts the whole strongest tier, which holds more than one role,
// so the list always has an "or".
const listOf = (words) => `${words.slice(0, -1).join(", ")} or ${words.at(-1)}`;
// Row 1's reasons, which a row-5 deferral is held to.
const ROW_1_DEFER = ALLOWED_DEFER.filter((r) => r !== "false-rationale");
export const recordTitle = (pr) => `PR #${pr} review: the suggestion band, checked`;

// `roles` is the Label map's role -> string table: the tracker spells a label
// its own way, and the home is read and worded in that spelling.
function homeText(row, pr, roles) {
  if (row.record) return `the closed "${recordTitle(pr)}" issue, labelled ${roles.wontfix}`;
  return `an open issue labelled ${listOf(acceptedRoles(row).map((r) => roles[r]))}`;
}

// Whether an issue `{state, title, labels}` is `row`'s home on PR `pr`. The
// labels are the names `gh` returned, compared as they stand: the map holds
// the tracker's own spelling.
function homeHolds(row, { state, title, labels }, pr, roles) {
  if (row.record) return state === "CLOSED" && title.trim() === recordTitle(pr) && labels.includes(roles.wontfix);
  const triage = TRIAGE_TIERS.flat().map((role) => roles[role]);
  const carried = labels.filter((l) => triage.includes(l));
  return state === "OPEN" && carried.length === 1 && acceptedRoles(row).some((role) => roles[role] === carried[0]);
}

// The row a deferral's finding state puts it on, by precedence, or null when
// no row holds it: only a reversed refutation (the refuted bucket) whose claim
// is not about shape. `refuted` is a suggestion's refuter verdict — `true`,
// `false`, or null for any other finding and for an out-of-scope suggestion
// whose refuter decided nothing.
function filingRow({ bucket, inScope, crashed, refuted, shape, reason }) {
  if (refuted === true) return inScope ? 4 : "6a";
  if (shape) return 7;
  if (bucket === "refuted") return null;
  if (crashed) return 3;
  if (!inScope) return bucket === "survived" ? 8 : "6b";
  if (bucket === "unverified") return 5;
  return reason === "false-rationale" ? 2 : 1;
}

function describeIssue({ state, title, labels }) {
  return `${state.toLowerCase()}, titled ${JSON.stringify(title)}, labelled ${labels.length === 0 ? "nothing" : labels.join(", ")}`;
}

const ABSTAINED = "is inconclusive — its refuter abstained, so it decided nothing about the finding";

// Why `value` is not a refuter verdict, or null when it is: the shape
// VERDICT_SCHEMA declares, checked key by key. An abstaining verdict
// (`inconclusive: true`) is refused on top: the suggestion refuter this
// reads is never offered an abstain, and one that abstained anyway decided
// nothing a filing row can be keyed on.
export function verdictProblem(value) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return "is not a JSON object";
  for (const key of VERDICT_SCHEMA.required) {
    if (!(key in value)) return `has no ${key}`;
  }
  for (const [key, v] of Object.entries(value)) {
    const declared = VERDICT_SCHEMA.properties[key];
    if (declared === undefined) return `carries ${key}, which a refuter verdict does not`;
    if (typeof v !== declared.type) return `has a ${key} that is not a ${declared.type}`;
  }
  if (value.inconclusive === true) return ABSTAINED;
  return null;
}

// Why `review` is not a review file this check can judge a record against,
// or null when it is: a 7-40 hex `head`, every bucket a list of finding
// objects, and `counts` reconciling with the lists it counts. checkDispositions
// reads `review` on that precondition, and main() refuses a file that breaks
// it rather than judging a record against it.
export function reviewProblem(review) {
  if (review === null || typeof review !== "object" || Array.isArray(review)) return "is not a review result object";
  if (!/^[0-9a-f]{7,40}$/i.test(String(review.head ?? ""))) return "carries no head commit";
  for (const bucket of BUCKETS) {
    if (!Array.isArray(review[bucket])) return `has no ${bucket} list`;
    const bad = review[bucket].findIndex((f) => f === null || typeof f !== "object" || Array.isArray(f));
    if (bad !== -1) return `has a ${bucket}[${bad}] that is not a finding object`;
    if (bucket !== "refuted" && review.counts?.[bucket] !== review[bucket].length) {
      return `says counts.${bucket} is ${review.counts?.[bucket]}, but ${bucket} holds ${review[bucket].length} — the review file does not reconcile with itself`;
    }
  }
  return null;
}

/**
 * The new-side line numbers each file's hunks touch, from `git diff
 * --unified=0` output with `a/`/`b/` prefixes. A pure deletion (`+c,0`)
 * touches no new-side line; a deleted file has no new side at all.
 *
 * A `+++ ` line is a file header only BETWEEN hunks: inside one, each hunk's
 * own line counts are consumed first, so an added content line that begins
 * `++ ` (printed `+++ …`) is content, never a header that would credit every
 * later hunk to a path that does not exist.
 * @returns {Map<string, Set<number>>}
 */
export function touchedLines(diffText) {
  const touched = new Map();
  let file = null;
  let oldLeft = 0;
  let newLeft = 0;
  for (const line of diffText.split("\n")) {
    if (oldLeft > 0 || newLeft > 0) {
      if (line.startsWith("-")) oldLeft--;
      else if (line.startsWith("+")) newLeft--;
      else if (line.startsWith(" ")) { oldLeft--; newLeft--; }
      continue;
    }
    if (line.startsWith("+++ ")) {
      const path = headerPath(line.slice(4));
      file = path === "/dev/null" ? null : path.replace(/^b\//, "");
      if (file !== null && !touched.has(file)) touched.set(file, new Set());
      continue;
    }
    const h = /^@@ -\d+(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(line);
    if (h) {
      oldLeft = h[1] === undefined ? 1 : Number(h[1]);
      const start = Number(h[2]);
      newLeft = h[3] === undefined ? 1 : Number(h[3]);
      if (file !== null) for (let n = start; n < start + newLeft; n++) touched.get(file).add(n);
    }
  }
  return touched;
}

const C_ESCAPES = { a: 7, b: 8, t: 9, n: 10, v: 11, f: 12, r: 13, '"': 34, "\\": 92 };

// A `+++ ` header's path as git wrote it: the trailing tab git appends to a
// name holding a space dropped, and a C-quoted name (`"b/q\"x.js"`, used for
// a quote, a backslash, a control character or — with core.quotePath — a
// non-ASCII byte) unquoted, its octal escapes read as UTF-8 bytes.
function headerPath(raw) {
  const p = raw.endsWith("\t") ? raw.slice(0, -1) : raw;
  if (!(p.length >= 2 && p.startsWith('"') && p.endsWith('"'))) return p;
  const bytes = [];
  const body = p.slice(1, -1);
  for (let i = 0; i < body.length; i++) {
    const c = body[i];
    if (c !== "\\") { bytes.push(...Buffer.from(c, "utf8")); continue; }
    const next = body[i + 1];
    if (/[0-7]/.test(next ?? "")) {
      const oct = /^[0-7]{1,3}/.exec(body.slice(i + 1))[0];
      bytes.push(parseInt(oct, 8));
      i += oct.length;
    } else if (next in C_ESCAPES) {
      bytes.push(C_ESCAPES[next]);
      i += 1;
    } else {
      bytes.push(92);
    }
  }
  return Buffer.from(bytes).toString("utf8");
}

// A finding's `file` as the diff spells it: relative to the repository root,
// no leading `./`. A specialist that reported an absolute path into the
// review's snapshot, or into the repository itself, is read relative to it.
// An absolute path under none of `roots` — a specialist's own copy of the
// snapshot, a `/tmp` alias of a `/private/tmp` root — is read as the longest
// of `known` (the diff's file names) it ends in, at a path-component
// boundary: no suffix of the path naming a touched file is the only case in
// which it cannot sit on a touched line under any root.
export function repoPath(file, roots = [], known = []) {
  let p = String(file);
  if (isAbsolute(p)) {
    for (const root of roots) {
      if (!root) continue;
      const rel = relative(root, p);
      if (rel && !rel.startsWith("..") && !isAbsolute(rel)) return rel;
    }
    let best = null;
    for (const k of known) {
      if (p.endsWith(`/${k}`) && (best === null || k.length > best.length)) best = k;
    }
    return best ?? p;
  }
  while (p.startsWith("./")) p = p.slice(2);
  return p;
}

// Why a finding is in scope regardless of what its entry declares, or null
// when the declared scope stands.
function presumedInScope(finding, touched, roots) {
  if (!Number.isInteger(finding.line)) return "it has no line";
  if (typeof finding.file !== "string" || finding.file === "") return "it has no file";
  const file = repoPath(finding.file, roots, touched.keys());
  if (touched.get(file)?.has(finding.line)) return `${file}:${finding.line} is a line the PR's diff touched`;
  return null;
}

function shapeErrors(e) {
  const errors = [];
  for (const [field, values] of Object.entries(ENUMS)) {
    if (!values.includes(e[field])) errors.push(`${field} ${JSON.stringify(e[field] ?? null)} is not one of ${values.join("|")}`);
  }
  if (e.reason !== undefined && typeof e.reason !== "string") errors.push("reason is not a string");
  if (e.issue !== undefined && !(Number.isInteger(e.issue) && e.issue > 0)) errors.push("issue is not an issue number");
  if (e.verdictPath !== undefined && typeof e.verdictPath !== "string") errors.push("verdictPath is not a string");
  if (e.remedyFiles !== undefined && !(Array.isArray(e.remedyFiles) && e.remedyFiles.every((f) => typeof f === "string"))) {
    errors.push("remedyFiles is not an array of paths");
  }
  if (e.charge !== undefined && !CHARGES.includes(e.charge)) errors.push(`charge ${JSON.stringify(e.charge)} is not one of ${CHARGES.join("|")}`);
  if (e.chargeReason !== undefined && !CHARGE_REASONS.includes(e.chargeReason)) {
    errors.push(`chargeReason ${JSON.stringify(e.chargeReason)} is not one of ${CHARGE_REASONS.join("|")}`);
  }
  return errors;
}

// Whether an entry's finding stands: a survived finding not deferred
// false-rationale, or a refuted one — an entry in that bucket exists only for
// a refutation the fix-applier reversed. An unverified finding never stands.
// Exported: tier-outcomes.mjs works a Ruling out from the Charges on exactly
// these findings.
export const stands = (bucket, e) => bucket === "refuted"
  || (bucket === "survived" && !(e.disposition === "defer" && e.reason === "false-rationale"));

// Why an entry's Charge breaks a rule, or null when it holds. `required`: the
// record answers the PR's first review and the entry's finding stands, so the
// entry carries a Charge. Anywhere else a Charge is optional, and judged only
// when present.
function chargeProblem(e, { inScope, required }) {
  if (e.charge === undefined) {
    if (e.chargeReason !== undefined) return "chargeReason gives the reason for a Charge of none, and this entry carries no charge";
    if (required) {
      return `a finding that stands on the PR's first review carries a Charge, and this entry carries none — charge it ${CHARGES.filter((c) => c !== "none").join(", ")}, or none with a chargeReason`;
    }
    return null;
  }
  if (e.charge === "none") {
    return e.chargeReason === undefined ? `a Charge of none names its chargeReason, one of ${CHARGE_REASONS.join(", ")}, and this one names none` : null;
  }
  if (e.chargeReason !== undefined) return `chargeReason gives the reason for a Charge of none, and this entry is charged ${e.charge}`;
  if (!inScope) return `an out-of-scope finding counts for nothing, so it is charged none, and this one is charged ${e.charge}`;
  return null;
}

/**
 * Every rule the record breaks against the review, as `violations` of
 * `{bucket, index, rule}` — `bucket`/`index` null for a rule about the record
 * as a whole — every deferral that needs a human, as `escalations` of
 * `{bucket, index, severity, files}`, and every deferral whose filing could
 * not be read, as `unchecked` of `{bucket, index, issue, problem}`. Empty
 * `violations` means the record holds every rule. `record` is the parsed
 * record, or null when there is none to read (`recordProblem` then says why).
 * `touched` is touchedLines() for the review's head; `diffFiles` every file
 * name `git diff <merge-base>...<head>` lists, required only when an entry
 * defers `remedy-outside-diff`; `run` the review's run root name, or null when
 * no ledger names it — a record answers it only by carrying the same `run`;
 * `roots` the directories an absolute finding
 * or remedy path is read relative to. `filing` is `{pr, roles, issue(n), verdict(path)}`,
 * required only when an entry defers or is a suggestion whose verdict is read: `roles` is
 * the Label map's role -> string table, the spelling a home's labels are compared and worded
 * in; `issue`
 * answers `{state, title, labels}` — `state` upper-case, `labels` names — or
 * `{problem}` when the tracker cannot say; `verdict` answers `{refuted}` for
 * a refuter verdict path or `{problem}` when it is no usable evidence, with
 * `undecided: true` when the path is a refuter's own location holding no decision.
 * `charges` is whether the record answers the PR's first review (firstReview()
 * in ledger-grammar.mjs), where every entry whose finding stands carries a
 * Charge; a Charge an entry carries anywhere is judged all the same.
 * `answers` is the maintainer's escalation answers for the review's run
 * (escalationAnswers() in ledger-grammar.mjs): a finding's address,
 * `<bucket>[<index>]`, to `upheld` or `sent-back`. An upheld finding is no
 * escalation, and an entry that defers a sent-back finding is a violation
 * whatever its reason.
 * `review` must pass reviewProblem() — a bucket missing or holding a
 * non-object is a TypeError here, not a violation.
 */
export function checkDispositions({ review, record, recordProblem = null, run = null, touched, diffFiles = null, roots = [], filing = null, charges = false, answers = new Map() }) {
  const violations = [];
  const escalations = [];
  const unchecked = [];
  const at = (bucket, index, rule) => violations.push({ bucket, index, rule });
  const filingOf = () => {
    if (filing === null) throw new TypeError("checkDispositions: an entry is judged against the tracker or a verdict file and no filing was given");
    return filing;
  };

  let entries = [];
  if (record === null) {
    at(null, null, recordProblem ?? "no disposition record");
  } else if (typeof record !== "object" || Array.isArray(record) || !Array.isArray(record.entries)) {
    at(null, null, "the record is not {head, entries: [...]}");
  } else {
    entries = record.entries;
    const head = String(record.head ?? "").toLowerCase();
    const reviewHead = String(review.head).toLowerCase();
    if (!/^[0-9a-f]{7,40}$/.test(head) || !sameHead(head, reviewHead)) {
      at(null, null, `the record answers head ${JSON.stringify(record.head ?? null)}, not the review's ${review.head}`);
    }
    if (run !== null && record.run !== run) {
      at(null, null, `the record answers run ${JSON.stringify(record.run ?? null)}, not the review's ${run}`);
    }
  }

  const seen = new Map();
  entries.forEach((e, n) => {
    if (e === null || typeof e !== "object" || Array.isArray(e)) {
      at(null, null, `entries[${n}] is not an object`);
      return;
    }
    const { bucket, index } = e;
    if (!BUCKETS.includes(bucket)) {
      at(null, null, `entries[${n}] names bucket ${JSON.stringify(bucket ?? null)}, not one of ${BUCKETS.join("|")}`);
      return;
    }
    if (!Number.isInteger(index) || index < 0 || index >= review[bucket].length) {
      at(bucket, index ?? null, `entries[${n}] names no finding — ${bucket} holds ${review[bucket].length}`);
      return;
    }
    const key = `${bucket}[${index}]`;
    if (seen.has(key)) {
      at(bucket, index, `a second entry (entries[${n}]) for a finding entries[${seen.get(key)}] already answers`);
      return;
    }
    seen.set(key, n);
    const errors = shapeErrors(e);
    if (errors.length > 0) {
      at(bucket, index, `malformed entry — ${errors.join("; ")}`);
      return;
    }
    const finding = review[bucket][index];
    const presumed = presumedInScope(finding, touched, roots);
    const inScope = presumed !== null || e.scope === "in";
    const charge = chargeProblem(e, { inScope, required: charges && stands(bucket, e) });
    if (charge !== null) at(bucket, index, charge);
    // The maintainer sent this finding back to be applied in this PR: an entry
    // that defers it breaks that answer whatever its reason, so nothing else
    // about the deferral is judged.
    if (e.disposition === "defer" && answers.get(key) === "sent-back") {
      at(bucket, index, SENT_BACK);
      return;
    }
    if (bucket === "refuted" && !e.reason?.trim()) {
      at(bucket, index, "a reversed refutation names its evidence in reason, and this one names none");
      return;
    }
    if (bucket !== "unverified" && e.disposition !== "defer") return;
    const why = presumed === null ? "its entry declares scope in" : `${presumed}, so it is in scope whatever its entry declares`;
    const crashed = bucket === "unverified" && finding.refutersDispatched > 0;
    const shape = e.claimKind === "shape";
    // A suggestion's refuter verdict is the evidence a refuter ran: every
    // in-scope one's, and an out-of-scope one's above the claim bar.
    let refuted = null;
    if (bucket === "unverified" && !crashed && (inScope || !shape)) {
      const what = inScope ? "an in-scope suggestion" : "an out-of-scope suggestion alleging wrong behavior";
      if (e.verdictPath === undefined) {
        at(bucket, index, `${what} carries no refuter evidence — its entry names no verdictPath; ${inScope ? why : "claimKind behavior puts it above the claim bar"}`);
        return;
      }
      const v = filingOf().verdict(e.verdictPath);
      const problem = `verdictPath ${JSON.stringify(e.verdictPath)} ${v.problem}`;
      // Out of scope, a refuter's own location holding no decision is a
      // refuter that crashed or abstained: the finding defers open, row 6b.
      if (v.problem !== undefined && (inScope || v.undecided !== true)) {
        at(bucket, index, `${what} carries no refuter evidence — ${problem}`);
        return;
      }
      refuted = v.refuted ?? null;
      if (e.disposition === "apply" && (refuted === true || (refuted === null && !inScope))) {
        const rowNo = filingRow({ bucket, inScope, crashed, refuted, shape });
        const though = refuted ? "its verdict is refuted: true —" : `its refuter decided nothing — ${problem};`;
        at(bucket, index, `filing row ${rowNo} (${FILING_ROWS[rowNo].finding}): applied, though ${though} it belongs in ${homeText(FILING_ROWS[rowNo], filing.pr, filing.roles)}`);
        return;
      }
    }
    if (e.disposition !== "defer") return;
    // A finding that stands defers only for a reason: an in-scope survivor
    // for one of ALLOWED_DEFER, an in-scope suggestion its refuter let
    // through for one of row 1's — unless row 7 takes it. An out-of-scope
    // survivor, or suggestion, defers for any reason, and escalates nothing.
    if (inScope && (bucket === "survived" || (refuted === false && !shape))) {
      const allowed = bucket === "survived" ? ALLOWED_DEFER : ROW_1_DEFER;
      if (!allowed.includes(e.reason)) {
        const reason = e.reason === undefined || e.reason === "" ? "no reason" : `reason ${JSON.stringify(e.reason)}`;
        at(bucket, index, bucket === "survived"
          ? `an in-scope survived finding deferred with ${reason} — ${why}; it defers only for ${allowed.join(", ")}`
          : `filing row 5 (${FILING_ROWS[5].finding}): deferred with ${reason} — it is applied, or deferred as row 1, for ${allowed.join(", ")}`);
        return;
      }
      if (e.reason === REMEDY_OUTSIDE_DIFF) {
        if (diffFiles === null) throw new TypeError("checkDispositions: an entry defers remedy-outside-diff and no diffFiles was given");
        const inDiff = new Set(diffFiles);
        const named = (e.remedyFiles ?? []).map((f) => f.trim()).filter((f) => f !== "");
        const outside = named.map((f) => posix.normalize(repoPath(f, roots, inDiff))).filter((f) => !inDiff.has(f));
        if (outside.length === 0) {
          const what = named.length === 0 ? "remedyFiles names no file" : "every file remedyFiles names is in the PR's diff";
          at(bucket, index, `reason remedy-outside-diff needs a remedy file absent from the PR's diff — ${what}`);
          return;
        }
        const severity = finding.severity;
        if (severity !== "suggestion" && answers.get(key) !== "upheld") escalations.push({ bucket, index, severity: severity ?? null, files: outside });
      }
    }
    // Where the deferral must be filed. `claimKind` is trusted, never judged.
    const rowNo = filingRow({ bucket, inScope, crashed, refuted, shape, reason: e.reason });
    if (rowNo === null) {
      at(bucket, index, `no filing-table row holds a deferred ${bucket} finding, scope ${inScope ? "in" : "out"}, claimKind ${e.claimKind} — the table names no home for it`);
      return;
    }
    const row = FILING_ROWS[rowNo];
    const { pr, roles, issue: readIssue } = filingOf();
    if (e.issue === undefined) {
      at(bucket, index, `filing row ${rowNo} (${row.finding}): a deferral names the issue it was filed to, and this entry names none — it belongs in ${homeText(row, pr, roles)}`);
      return;
    }
    const issue = readIssue(e.issue);
    if (issue.problem !== undefined) {
      unchecked.push({ bucket, index, issue: e.issue, problem: issue.problem });
      return;
    }
    if (!homeHolds(row, issue, pr, roles)) {
      at(bucket, index, `filing row ${rowNo} (${row.finding}): it belongs in ${homeText(row, pr, roles)}, and #${e.issue} is ${describeIssue(issue)}`);
    }
  });

  for (const bucket of COVERED) {
    review[bucket].forEach((_, index) => {
      if (!seen.has(`${bucket}[${index}]`)) at(bucket, index, "no entry — a finding with no entry is a dropped finding");
    });
  }
  return { violations, escalations, unchecked };
}

export function formatViolation({ bucket, index, rule }) {
  return bucket === null ? `record: ${rule}` : `${bucket}[${index}]: ${rule}`;
}

export function formatEscalation({ bucket, index, severity, files }) {
  return `${bucket}[${index}]: a ${severity ?? "severity-less"} finding deferred remedy-outside-diff, its remedy in ${files.join(", ")} — the maintainer answers`;
}

// The row text with `token` in place of every verdict the same member wrote
// for the same review run — a re-run replaces its own earlier verdict rather
// than leaving two to disagree. Unchanged when the token is already the only
// one. Separators a removal leaves doubled are folded.
export function withVerdict(rowText, token) {
  const mine = dispositionsToken(token);
  if (mine === null) throw new Error(`withVerdict: '${token}' is not a dispositions-ok=/dispositions-mismatch=/dispositions-escalate=/dispositions-unchecked= token`);
  const words = String(rowText).trim().split(/\s+/).filter(Boolean);
  const kept = words.filter((w) => {
    const d = dispositionsToken(w);
    return d === null || d.member.name !== mine.member.name || d.run !== mine.run;
  });
  if (kept.length === words.length - 1 && words.includes(token)) return words.join(" ");
  const folded = kept.join(" ").replace(/·(?:\s+·)+/g, "·").replace(/^·\s*|\s*·$/g, "").trim();
  return folded === "" ? token : `${folded} · ${token}`;
}

// Whether a fix-applier on PR `pr` with a lower retry suffix than `member`
// already has a mismatch or escalate on the ledger for review `run` — on any
// row that resolves to the PR, since a row can be split. An unchecked verdict
// is no failure of a record, and a verdict on another review counts for
// nothing, so a new review starts the count again.
export function failedBefore(rows, pr, member, run) {
  const mine = member.retry ?? "";
  return rows.some((r) => rowNums(r).pr === pr && r.split(/\s+/).some((w) => {
    const d = dispositionsToken(w);
    return d !== null && (d.verdict === "mismatch" || d.verdict === "escalate") && d.member.number === pr
      && (d.member.retry ?? "") < mine && d.run === run;
  }));
}

// ---------------------------------------------------------------------------
// the judgement over a ledger snapshot, and the standalone CLI
// ---------------------------------------------------------------------------

/** Nothing judged and nothing written: the cause is the message. */
export class CheckRefusal extends Error {}
const refuse = (message) => {
  throw new CheckRefusal(message);
};

/** The parsed fix-applier `name` names, or a CheckRefusal. */
function parseFixApplier(name) {
  const member = parseMember(name);
  if (member === null || member.family !== "fix-pr") refuse(`'${name}' is not a fix-applier — expected fix-pr-<M>, a -b, -c … suffix allowed`);
  return member;
}

// The one git primitive. An ambient GIT_DIR or GIT_WORK_TREE — a hook, a
// `rebase --exec` — would answer for another repository and judge the record
// against that repository's diff, so both are scrubbed.
function git(repo, args, what) {
  try {
    return execFileSync("git", ["-C", repo, ...args], {
      encoding: "utf8", env: gitEnv({ LC_ALL: "C" }), maxBuffer: 256 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"],
    });
  } catch (e) {
    refuse(`could not ${what}: ${e.stderr?.toString().trim() || e.message}`);
  }
}

// Where a deferral was filed, as checkDispositions' `filing.issue` reads it:
// `gh issue view <n> --json labels,state,title`, each number read once, run
// from `repo` so gh resolves the tracker from that repository's remotes —
// under the same scrubbed GIT_DIR and GIT_WORK_TREE as the git primitive,
// which would otherwise point gh at another repository's remotes. Anything
// short of an answer in that shape is `{problem}`: the filing goes unchecked,
// never judged.
function issueReader(repo) {
  const cache = new Map();
  const read = (n) => {
    let out;
    try {
      out = execFileSync("gh", ["issue", "view", String(n), "--json", "labels,state,title"], {
        cwd: repo, encoding: "utf8", env: gitEnv(), stdio: ["ignore", "pipe", "pipe"], timeout: 60_000,
      });
    } catch (e) {
      return { problem: e.code === "ENOENT" ? "gh is not on PATH" : e.stderr?.toString().trim() || e.message };
    }
    let j;
    try {
      j = JSON.parse(out);
    } catch (e) {
      return { problem: `gh printed no JSON — ${e.message}` };
    }
    if (typeof j?.state !== "string" || typeof j.title !== "string" || !Array.isArray(j.labels)
      || !j.labels.every((l) => typeof l?.name === "string")) {
      return { problem: "gh printed no {labels, state, title}" };
    }
    return { state: j.state.toUpperCase(), title: j.title, labels: j.labels.map((l) => l.name) };
  };
  return (n) => {
    if (!cache.has(n)) cache.set(n, read(n));
    return cache.get(n);
  };
}

// A refuter verdict, as checkDispositions' `filing.verdict` reads it: an
// absolute path to a file under `<scratch>/pr<pr>/fix-XXXXXXXX/<finding>/`,
// both sides resolved through symlinks, holding JSON in the refuter verdict
// schema. Anything else is `{problem}` — no evidence a refuter ran. A path
// that is a refuter's own location — under that root, its `<finding>`
// directory present — holding no decision is `{problem, undecided: true}`:
// no file, one that is no JSON or off the schema, or an abstention, which is
// what a refuter that crashed or abstained leaves. A finding directory that
// was never made is a refuter that never ran, and stays a plain `{problem}`.
function verdictReader(scratch, pr) {
  const runs = join(scratch, `pr${pr}`);
  const notUnder = `is not under a fix-applier run root, ${runs}/fix-XXXXXXXX/<finding>/`;
  return (path) => {
    if (!isAbsolute(path)) return { problem: "is not an absolute path" };
    let file, root;
    let missing = false;
    try {
      file = realpathSync(path);
    } catch {
      // No file there: its finding directory decides whether it is a
      // refuter's location.
      try {
        file = join(realpathSync(dirname(path)), basename(path));
      } catch {
        return { problem: "names no file that exists" };
      }
      missing = true;
    }
    try {
      root = realpathSync(runs);
    } catch {
      return { problem: notUnder };
    }
    if (!/^fix-[^/]+\/[^/]+\/./.test(relative(root, file).split(sep).join("/"))) return { problem: notUnder };
    if (missing) return { problem: "names no file that exists", undecided: true };
    let value;
    try {
      if (!statSync(file).isFile()) return { problem: "names something that is not a file", undecided: true };
      value = JSON.parse(readFileSync(file, "utf8"));
    } catch (e) {
      return { problem: `cannot be read as JSON — ${e.message}`, undecided: true };
    }
    const why = verdictProblem(value);
    if (why === null) return { refuted: value.refuted };
    // An abstention validates against the schema; it is refused as evidence, not as a malformed file.
    return { problem: why === ABSTAINED ? why : `fails the refuter verdict schema — it ${why}`, undecided: true };
  };
}

// The ledger file the repository's default path names, or null when there is
// none: the run's `.fleet/ledger.md` resolved from `repo` by fleet-dir.mjs's
// fleetFile() — the workspace every worktree of one repository shares, which
// is where `ledger.mjs dispatch` wrote the member's row. Only ENOENT means
// "there is none": any other failure to look the path up is a fault, not a
// standalone run. `lstat`, not `stat`, so a dangling symlink is a ledger that
// cannot be read rather than an absent one.
function defaultLedger(repo) {
  let file;
  try {
    file = fleetFile("ledger.md", { cwd: repo });
  } catch (e) {
    if (!(e instanceof FleetDirUnresolvable)) throw e;
    refuse(e.message);
  }
  try {
    lstatSync(file);
    return file;
  } catch (e) {
    if (e.code === "ENOENT") return null;
    refuse(`could not look for the ledger ${file}: ${e.message}`);
  }
}

function readJson(path) {
  return JSON.parse(readFileSync(path, "utf8"));
}

// A finding's address as the check prints it: its bucket and its position in
// that bucket of the review file.
const ADDRESS = new RegExp(`^(${BUCKETS.join("|")})\\[(0|[1-9][0-9]*)\\]$`);

/** The findings a `--uphold` or `--send-back` list `raw` names, each
 * `<bucket>[<index>]`, or null when the flag is absent. */
function addressList(flag, raw) {
  if (raw === null) return null;
  const list = raw.split(",").map((a) => a.trim());
  const bad = list.find((a) => !ADDRESS.test(a));
  if (bad !== undefined) refuse(`--${flag} names ${JSON.stringify(bad)}, which is no <bucket>[<index>] — a bucket is ${BUCKETS.join(", ")}, an index a whole number from 0`);
  return list;
}

/** The maintainer's answers the raw `--uphold` and `--send-back` lists give
 * (null for an absent flag), a Map from a finding's address to `upheld` or
 * `sent-back`; an address that is none, or a finding listed twice or both
 * ways, is refused. Told before anything is read, since a list that cannot
 * be one is a usage error. */
export function answerMap(upholdRaw, sendBackRaw) {
  const [uphold, sendBack] = [addressList("uphold", upholdRaw), addressList("send-back", sendBackRaw)];
  const listed = new Map();
  for (const [flag, list, answer] of [["--uphold", uphold, "upheld"], ["--send-back", sendBack, "sent-back"]]) {
    for (const a of list ?? []) {
      if (listed.has(a)) refuse(listed.get(a) === answer ? `${flag} lists ${a} twice` : `${a} is listed in both --uphold and --send-back — a finding is answered one way`);
      listed.set(a, answer);
    }
  }
  return listed;
}

// Addresses in the record's own order: by bucket, then by index.
const byAddress = (a, b) => {
  const [x, y] = [a, b].map((s) => ADDRESS.exec(s));
  return BUCKETS.indexOf(x[1]) - BUCKETS.indexOf(y[1]) || Number(x[2]) - Number(y[2]);
};

/**
 * PR `pr`'s latest review on `ledger` (`{rows, dispatched, drain}`), as
 * fleet-tick.mjs's deriveRun folds it — the fold `ledger.mjs dispatch` gates
 * the finisher by. With `answering`, it also holds what recording the
 * maintainer's answers needs: the PR's current verdict on that review is an
 * escalate from fix-applier `memberName`, and no fix-applier on the PR is
 * live. `ledger.mjs dispositions` asks again under its lock, against the
 * ledger as it stands then, so two answer runs that read the same escalate
 * cannot both write. Throws a CheckRefusal otherwise.
 */
export function latestReview(ledger, pr, memberName, answering) {
  let latest;
  try {
    latest = deriveRun({ rows: ledger.rows, dispatched: ledger.dispatched, drain: ledger.drain }, []).reviewed.find((r) => r.pr === pr);
  } catch (e) {
    if (!(e instanceof LedgerError)) throw e;
    refuse(`${e.message} — fleet-tick.mjs refuses this ledger, so PR #${pr}'s latest review cannot be read off it`);
  }
  if (latest === undefined) refuse(`PR #${pr} has no reviewed= on the ledger — no review for ${memberName}'s record to answer`);
  // Answers clear the escalate they answer and nothing else: the PR's current
  // verdict on this review must be that escalate, and no fix-applier on the PR
  // may be working — its landing would answer the review in its own right.
  if (answering) {
    const current = latest.dispositions;
    if (current === null || current.verdict !== "escalate" || current.member !== memberName) {
      refuse(`PR #${pr}'s current dispositions verdict on review ${latest.run} is ${current === null ? "none" : `${current.verdict} from ${current.member}`}, not an escalate from ${memberName} — escalation answers clear the escalate they answer, and nothing else`);
    }
    if (latest.fixLive.length > 0) {
      refuse(`${latest.fixLive.join(", ")} still live on PR #${pr} — a fix-applier answering review ${latest.run} has not settled, so the answers wait: settle it, then record them`);
    }
  }
  return latest;
}

/**
 * Fix-applier `name`'s record judged against the review it answers.
 * `ledger` is the snapshot to judge against, `{rows, dispatched, drain}` as
 * `ledger.mjs read` prints them, or null for a standalone check, which names
 * its review with `reviewPath`. `listed` is the maintainer's answers to
 * record (answerMap()), empty when this run records none, and non-empty only
 * with a `ledger`, the row they are recorded on. Never writes a
 * ledger: the caller does, and learns what to write from the result,
 * `{member, pr, head, verdict, token, violations, escalations, unchecked,
 * run, recorded, secondMismatch}` — `token` null with no ledger, `recorded`
 * the `[address, answer]` pairs this run records.
 *
 * A CheckRefusal is nothing judged: a bad flag, an answer the run refuses to
 * record, no valid Label map (the message names `label-map.mjs ensure`), an
 * unreadable or malformed review file, a record file that exists but cannot
 * be read, a git or ledger failure. A missing or unparseable RECORD is judged,
 * not refused: the fix-applier wrote nothing a reader can use, so every
 * finding it had to cover is dropped.
 */
export function judgeMember({ name, scratch, repo, ledger = null, reviewPath = null, listed = new Map() }) {
  const member = parseFixApplier(name);
  const pr = member.number;
  const recording = listed.size > 0;
  // The Label map, read once, here at the I/O boundary — before the ledger or
  // the tracker is read: a home's labels are compared and worded in the
  // tracker's own spelling. No valid map is "nothing judged", never a verdict;
  // the reader's message names `ensure`.
  let roles;
  try {
    roles = readLabelMap({ cwd: repo });
  } catch (e) {
    refuse(e.message);
  }

  // The review the record answers. With a ledger it is the one PR M's latest
  // `reviewed=` names — `<scratch>/pr<M>/<run>/review.json`, read off the
  // same per-PR fold `ledger.mjs dispatch` gates the finisher by, so the check
  // and the gate never judge two different reviews. Without one it is the
  // `reviewPath` the caller named.
  let run = null, charges = false, answers = new Map();
  if (ledger !== null) {
    // The verdict lands on the row carrying the member on its own PR's row —
    // where `ledger.mjs dispatch` wrote it, and where the gate reads PR M's
    // tokens from.
    if (!ledger.rows.some((r) => rowNums(r).pr === pr && memberTokens(r).some((t) => t.name === member.name))) {
      refuse(`${member.name} is on no row of PR #${pr} — \`ledger.mjs dispatch\` records a fix-applier before its record can be checked; with no controller, run dispositions-check.mjs with --no-ledger --review <path>`);
    }
    run = latestReview(ledger, pr, member.name, recording).run;
    // Every record judged against this review reads the answers recorded for it.
    // A token that only looks like one answers nothing, and says so.
    const tokens = prTokens(ledger.rows, pr);
    answers = escalationAnswers(tokens, run);
    for (const t of tokens) {
      if (t.startsWith("escalation-answer=") && escalationAnswerToken(t) === null) {
        console.error(`${NAME}: ignoring malformed token ${t} on PR #${pr}'s row — it answers nothing`);
      }
    }
    // Charges are required only on the record answering the PR's first
    // review; this record answers `run`, so `run` counts as answered.
    charges = firstReview(tokens, [run])?.run === run;
    reviewPath = join(scratch, `pr${pr}`, run, "review.json");
  }
  let review;
  try {
    review = readJson(reviewPath);
  } catch (e) {
    refuse(`could not read the review file ${reviewPath}: ${e.message}`);
  }
  const problem = reviewProblem(review);
  if (problem !== null) refuse(`${reviewPath} ${problem}`);
  const head = String(review.head).toLowerCase();

  // One record per fix-applier: a retry, or a fix-applier answering a later
  // review, writes its own and never replaces an earlier one's.
  const recordPath = join(scratch, `dispositions-${member.name}.json`);
  let record = null, recordProblem = null;
  if (!existsSync(recordPath)) {
    recordProblem = `no disposition record at ${recordPath}`;
  } else {
    // A record that cannot be READ — a directory, no permission — is a fault
    // in the environment, not a ruling the fix-applier wrote: nothing is
    // judged and nothing written. Only one that reads and will not parse is
    // the fix-applier's own, and judged.
    let text;
    try {
      text = readFileSync(recordPath, "utf8");
    } catch (e) {
      refuse(`could not read the disposition record ${recordPath}: ${e.message}`);
    }
    try {
      record = JSON.parse(text);
    } catch (e) {
      recordProblem = `${recordPath} is not JSON — ${e.message}`;
    }
  }

  const base = git(repo, ["merge-base", "origin/main", head], `find the merge-base of origin/main and ${head}`).trim();
  const diff = git(repo, ["-c", "core.quotePath=false", "diff", "--no-color", "--no-ext-diff", "--unified=0", "-M",
    "--src-prefix=a/", "--dst-prefix=b/", base, head], `diff ${base}..${head}`);
  const top = git(repo, ["rev-parse", "--show-toplevel"], "find the repository root").trim();
  // Every file the diff lists, a rename or a deletion by both its names — a
  // file the PR moved away or removed is a file the PR's diff names.
  const diffFiles = git(repo, ["diff", "--no-color", "--no-ext-diff", "--no-renames", "--name-only", "-z", base, head],
    `list the files of ${base}..${head}`).split("\0").filter(Boolean);

  const touched = touchedLines(diff);
  const filing = { pr, roles, issue: issueReader(repo), verdict: verdictReader(scratch, pr) };
  const judge = (answered) => checkDispositions({
    review, record, recordProblem, run, touched, diffFiles, roots: [review.snapshot, top], charges, answers: answered, filing,
  });
  let judged = judge(answers);
  let recorded = [];
  if (recording) {
    // The answers go on the row only when they answer exactly what the record
    // escalates, judged with the answers already there. A record that breaks a
    // rule has no outside-diff escalate to answer; a finding the record does not
    // escalate, or an escalated one left unanswered, makes an answer that
    // settles nothing.
    if (judged.violations.length > 0) {
      refuse(`${member.name}'s record breaks a rule, so its escalate is no outside-diff one: the maintainer's answers clear an escalate whose record breaks none. A broken rule is a mismatch, and after an earlier failure on review ${run} a second failure, which only a new review of the PR clears — run \`ledger.mjs dispositions ${member.name} --scratch <scratch>\` without --uphold and --send-back to judge it. It breaks:\n`
        + judged.violations.map((v) => `  ${member.name}: ${formatViolation(v)}`).join("\n"));
    }
    const open = judged.escalations.map((x) => `${x.bucket}[${x.index}]`).sort(byAddress);
    for (const a of [...listed.keys()].sort(byAddress)) {
      if (!open.includes(a)) refuse(`${a} is not one of ${member.name}'s escalated findings${open.length > 0 ? ` (${open.join(", ")})` : " — its record escalates none"}`);
    }
    const unanswered = open.filter((a) => !listed.has(a));
    if (unanswered.length > 0) {
      refuse(`${member.name}'s record escalates ${open.join(", ")}, and ${unanswered.join(", ")} ${unanswered.length === 1 ? "has" : "have"} no answer — every escalated finding is answered in one run, with --uphold or --send-back`);
    }
    answers = new Map([...answers, ...listed]);
    judged = judge(answers);
    recorded = open.map((a) => [a, listed.get(a)]);
  }
  const { violations, escalations, unchecked } = judged;
  // No ledger, no row: the exit status is the verdict, and with no earlier
  // fix-applier's verdict to count, a broken rule is always a mismatch.
  // A mismatch an earlier fix-applier already drew on this review makes this
  // one the second: it is written as an escalate, which only a new review of
  // the PR clears. A finding the maintainer sent back counts as a broken rule
  // like any other, here and in failedBefore(). A broken rule outranks an
  // escalation, and an escalation a filing the tracker could not answer.
  const secondMismatch = violations.length > 0 && ledger !== null && failedBefore(ledger.rows, pr, member, run);
  const verdict = violations.length > 0 ? (secondMismatch ? "escalate" : "mismatch")
    : escalations.length > 0 ? "escalate" : unchecked.length > 0 ? "unchecked" : "ok";
  const token = ledger === null ? null : `dispositions-${verdict}=${member.name}:${run}`;
  return { member: member.name, pr, head, verdict, token, violations, escalations, unchecked, run, recorded, secondMismatch };
}

/** What a judgement prints: the stderr lines a reader acts on, then the
 * stdout payload `{member, pr, head, verdict, token, violations, escalations,
 * unchecked}`. The exit status is the verdict's: 0 ok, 1 anything else. */
export function printVerdict({ member, pr, head, verdict, token, violations, escalations, unchecked, run, recorded, secondMismatch }) {
  if (recorded.length > 0) {
    console.error(`${member}: recorded the maintainer's escalation answers on review ${run} — ${recorded.map(([a, answer]) => `${a} ${answer === "sent-back" ? "sent back" : answer}`).join(", ")}`);
  }
  for (const v of violations) console.error(`${member}: ${formatViolation(v)}`);
  for (const x of escalations) console.error(`${member}: ${formatEscalation(x)}`);
  for (const u of unchecked) {
    console.error(`${member}: ${u.bucket}[${u.index}]: where it was filed is unchecked — #${u.issue} could not be read through gh: ${u.problem}`);
  }
  if (secondMismatch) {
    console.error(`${member}: escalate — an earlier fix-applier's record on review ${run} already failed this check; no further fix-applier answers PR #${pr}, a human does`);
  }
  console.log(JSON.stringify({ member, pr, head, verdict, token, violations, escalations, unchecked }));
  // exitCode, not exit(): stdout to a pipe is written asynchronously, and an
  // exit() here could cut the payload off.
  process.exitCode = verdict === "ok" ? 0 : 1;
}

const die = makeDie(NAME);
const { arg, has, sweep, stray } = defineFlags(die, {
  flags: { member: "value", scratch: "value", repo: "value", ledger: "value", "no-ledger": "bool", review: "value", uphold: "value", "send-back": "value" },
});

// The standalone check. A fleet run's verdict is `ledger.mjs dispositions`'s,
// so this script writes nothing and refuses a ledger outside `--no-ledger`.
function main() {
  const usage = "usage: dispositions-check.mjs --member fix-pr-<M>[-x] --scratch <dir> [--repo <path>] --no-ledger --review <path>";
  const name = arg("member");
  const scratch = arg("scratch");
  if (!name || !scratch) die(usage);
  sweep();
  stray();
  const verb = `ledger.mjs dispositions ${name} --scratch ${scratch}`;
  for (const flag of ["ledger", "uphold", "send-back"]) {
    if (arg(flag) !== null) {
      die(`--${flag} belongs to the ledger verb: run \`${verb}${flag === "ledger" ? "" : " --uphold '<list>' --send-back '<list>'"}\` — this script writes no ledger`);
    }
  }
  const repo = arg("repo") ?? process.cwd();
  try {
    const member = parseFixApplier(name);
    if (!has("no-ledger")) {
      const ledgerFile = defaultLedger(repo);
      if (ledgerFile !== null) {
        die(`a ledger is in use at ${ledgerFile}, and a fleet run's verdict is the ledger verb's: run \`${verb}\`; to judge a record with no controller, pass --no-ledger --review <path>`);
      }
    }
    if (arg("review") === null) die(`no ledger names PR #${member.number}'s review — pass --review <path> for the review file ${member.name}'s record answers`);
    printVerdict(judgeMember({ name, scratch, repo, reviewPath: arg("review") }));
  } catch (e) {
    if (e instanceof CheckRefusal) die(e.message);
    throw e;
  }
}

// Only run main() as a CLI, never when imported (see is-cli.mjs): a string
// comparison skipped main() through a symlinked path and exited 0 — the code
// that means ok — having judged and written nothing.
if (isCLI(import.meta.url)) main();
