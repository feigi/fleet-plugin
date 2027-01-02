#!/usr/bin/env node
// A wake recorded as one command: the writes it owes, then the tick.
//
//   fleet-event.mjs <kind> <args> [--in-flight <n>]
//   fleet-event.mjs drain --reason "<reason>" [--in-flight <n>]
//   fleet-event.mjs undrain --reason "<reason>" [--in-flight <n>]
//
// Reached through the Resolver and run from the main checkout. Every kind
// performs its writes, then runs `fleet-tick.mjs --apply` with the In-flight
// bound — `--in-flight` as given, else the one `.fleet/phase0.json` records,
// else the tick's own default — and prints one
// `event: <kind>: <summary>` line with the tick's output verbatim after it.
// The one exception to the tick is a `retrigger` that did not read its PR open
// again. Every kind but `retrigger` is idempotent: a second run finds its
// writes made and only ticks again.
//
// `<scratch>` below is the phase-0 receipt's `scratch`, else the root
// scratch-root.mjs prints; every settle reads its report under
// `<scratch>/reports` (`--reports`). A member the ledger already holds
// settled, under any outcome, is not settled again.
//
//   impl-report <impl-N[-x]>
//       `ledger.mjs settle <member> --from-report`, which runs `verify-sha.sh` and reads the PR itself. Settled `bailed`: the
//       report's `bailCause` names the label (undecided `needs-triage`, fork,
//       hands and covered `ready-for-human`), then:
//         `gh issue edit <N> --remove-label ready-for-agent --remove-label
//         in-progress --add-label <label>`, skipped when the issue already
//         carries the label and neither of the others;
//         `gh issue comment <N>` with the comment `dispatch-prompt.mjs render
//         relabel` renders from the report's `bailDetail` — kind
//         `needs-triage` (`--line`), `fork` (`--options`), `covered`
//         (`--detail`, `PR#M — <how>`), or `hands`, whose
//         detail opens with the cause the Pull's answer names (`external
//         access`, `manual testing`, `judgment`) and goes on with the line —
//         skipped when the issue already carries that comment;
//         `release-ticket.sh --fleet <N> --apply`, only once the
//         label is in place, since the release drops `in-progress` itself.
//         It runs on a second run too: it measures the claim again and
//         writes nothing when nothing is left to release. A refusal prints
//         `NEED hand-release #<N> <blocker>` and is never forced.
//         Dropping `in-progress` is the load-bearing half: phase 1 applied it and `candidates.mjs` excludes it, so leaving it makes the ticket invisible to the controller's scans and the maintainer's. It does not loop; it disappears.
//         `reap.sh` declines a claim that never became a PR, so the release of a bailed claim is `release-ticket.sh`'s.
//       A `fixed` bail takes no label. Its `bailDetail` is `<sha> — <how>`,
//       and `verify-sha.sh main <sha>` decides: exit 0 closes N, `gh issue
//       close <N> --comment` with the kind `fixed` render (`--detail`, the
//       whole `bailDetail`) — no comment when the issue already carries it,
//       no close when it is already closed — then drops whichever of
//       `ready-for-agent` and `in-progress` it carries and releases as above;
//       exit 1 relabels `needs-triage` as above, its comment naming `<sha>`
//       not on origin/main, and releases; any other answer, or a detail that
//       opens with no sha, is a NEED and N is left untouched, claim and all.
//       The PR a `covered` detail names is never written to.
//       A `PR#M` outcome also sets the claim branch's upstream when it has none: `reap.sh` selects a branch with no upstream only when origin has no branch of its name and its merged PR recorded its tip, while an upstream's `[gone]` state also lets `git cherry`'s proof make it reapable. It writes `branch.<b>.remote` and `branch.<b>.merge` only while the merge key is unset, and prints `NEED upstream <b> — <why>` when a write fails.
//       A `blocked` outcome takes no action on the ticket beyond the settle: no label, comment, release or upstream, so the ticket keeps `in-progress`. It runs the Recipe read, below.
//   fix-report <fix-pr-M[-x]>
//       `settle --from-report`, which records the filings and rulings the
//       report carries. Settled `applied:`/`no-op`, on a PR whose rows carry
//       `reviewed=`, by a member whose rendered brief
//       (`.fleet/briefs/<member>.json`) is kind `review` or
//       `dispositions-retry` — a review fix-applier, not one that cleared a
//       conflict hold or a red check — and with no `dispositions-*=<member>:`
//       token on the PR's rows yet: `ledger.mjs dispositions <member> --scratch
//       <scratch>`, its stdout printed. That verb writes the verdict token
//       itself; its exit 1 is a verdict, any other nonzero exit a NEED.
//       A `failed` outcome takes no dispositions check and runs the Recipe read, below.
//       The Recipe read, after an `impl-report` settled `blocked` or a `fix-report` settled `failed`, whatever the member's cause: `derive-testcmd.sh . install`, `. check` and `. test`, each `--at origin/main`, from the main checkout, the three reads phase0.mjs's `recipe` step makes (recipe-read.mjs is the one reader of both). All three exit 0: nothing printed, the cache is valid. One refused (exit 1): the refused reads, then `NEED derive-recipe`, which is phase 0's mid-run trigger; a refusal naming `--at` is no cache fault, and the controller fetches and reads again. Exit 3 or any other failure of a read: a `NEED recipe-read …` line carrying the environment fault, since the cache's state is unknown and deriving would not help. A cause local to the member's worktree reads valid from the main checkout and prints nothing. No other outcome runs the reads.
//   finisher-report <finisher-pr-M[-x]>
//       `settle --from-report`. Settled `halted:<cause>`: `gh pr comment <M>`
//       with the report's cause and evidence. A repair finisher (a retry
//       suffix) whose report claims `labelled` and whose `labelsReadBack`
//       lacks `ready-to-merge`: the one-shot escalation, `gh pr comment <M>`
//       with its read-back and the read-back of the finisher before it —
//       whether or not its settle was accepted, since the settle refuses
//       exactly that read-back. Either comment is skipped when the PR already
//       carries it.
//       A settle that refuses on `ready-to-merge` — missing from the PR or from the read-back — is the case the tick's `DISPATCH finisher PR#<M>` catches next: settle it `ledger.mjs settle finisher-pr-<M>=labelled` as reported, and `ledger.mjs filed <N> "<subject>"` for each `unrecorded` entry.
//   merge-bot-report <merge-bot-n>
//       `ledger.mjs token <pr> parked=<head>:<body digest>:<reason>` for each `refused[]`
//       entry whose reason is `main-gain-removed:<path>` or
//       `required-status-missing:<context>`, bound to the head
//       and body digest the bot's gate reading `<scratch>/pr<pr>/<merge-bot-n>/ci.json`
//       records it refused, unless the rows already carry it (a reading that
//       is missing or is not that refusal is a NEED, nothing written).
//       For each `refused[]` entry whose reason is `head-moved-after-label`
//       the label comes off, as `label-off <pr>` below does, unless the
//       ledger already holds the bot settled (a replayed report never takes
//       off a label put back since), or the PR is not open, no longer
//       carries `ready-to-merge`, or its newest
//       `ready-to-merge-head:` record names its current head (a newer audit
//       covers it); then one PR comment names the bot, the recorded head (or
//       that there is none) and the PR's head, skipped when the PR already
//       carries it. A PR that cannot be read is a NEED, nothing written; a
//       comment that fails to post is a NEED carrying its text, since the
//       label is off by then and no re-run reaches the comment again. The
//       bot itself leaves the label alone; the fresh finisher dispatches
//       onto a PR with none. Then `settle --from-report`.
//       Every other refusal reason writes nothing. The reap and the reclaim
//       run under the tick's `--apply`.
//       The reap and the reclaim run once for every merge bot settled `done`, always, even when the pass merged nothing, and again on the next tick after an `APPLY FAILED` line, and on every tick while this run has no controller record to remember the pass by.
//       The bot may also have written `conflict-hold:#<pr>` onto a held PR's own row earlier in the same pass, before reporting: a token the bot wrote in that pass, never one `reap.sh` writes.
//   retrigger <pr>
//       The one re-trigger of a PR parked on a required context its head never
//       reported, run on the maintainer's word that the cause is fixed: a new
//       PR event is what gives an existing head its status. Refused, nothing
//       changed and no tick, when the PR is not open; when no
//       `required-status-missing` park stands on its current head and body
//       (the tick's standingPark()); when the ledger holds a token the tick
//       cannot read; when a merge bot is live; or when, after
//       `git fetch origin`, the PR's head is not an ancestor of
//       `origin/<its branch>` — GitHub will not reopen such a PR. Else `gh pr
//       close`, `gh pr reopen`, and up to two minutes to read the PR open
//       again with the context on that head; the summary says whether it
//       appeared. A context still missing leaves the PR parked. A close that
//       failed is a NEED when the PR reads still open, and when no read says
//       whether it took effect and the context did not appear; so is a last
//       read of the contexts that failed. A PR that did not read open after
//       the reopen is a NEED — to reopen it by hand when it reads closed, to
//       check it when no read answered — and exits 4 with no tick: a tick
//       would read a closed PR as closed unmerged.
//   review-result <pr> <path>
//       `ledger.mjs review <pr> --result <path> --scratch <scratch>`: the
//       ledger derives `reviewed=<head>:<survived>/<refuted>/<unverified>:<run>`
//       from the review result file at `<path>`, which must be
//       `<scratch>/pr<pr>/<run>/<file>`, `<run>` a review run root
//       (`run-` and eight characters) and no `..` segment, a `pr` it carries
//       this PR and its `head` and `counts` naming a token. A token the PR's
//       rows already carry is not written again. A refusal is the ledger's,
//       passed through, nothing written.
//       The result file is `<scratch>/pr<pr>/<run>/review.json`, `<run>` the review's own `run-XXXXXXXX` run root.
//   review-failed <pr> <launch>
//       `ledger.mjs review <pr> review=<launch>=failed`, `<launch>` as the
//       PR's row spells it after `review=` (`member:<runner>` or
//       `wf:<runId>`), skipped when the rows already carry it; the summary
//       names the runner the PR's next launch takes, as `review` reports it.
//   ci <pr>
//       `ci-state.mjs --pr <pr>`, never `--quiet`, then one `ledger.mjs token
//       <pr> ci=<workflow file>:<event>:<run-id>:<attempt>:<conclusion>` on
//       the PR's row for each entry of the payload's `runs` that binds a run
//       (a run id), the file as its basename, `<conclusion>` `-` when
//       ci-state reports it as `""` or null (an in-progress run), each
//       skipped when the PR's rows already carry that token. The payload is
//       the verdict, never the exit code: not-green exits 1 and is an
//       ordinary state. A payload with no `verdict`, or `verdict:
//       rate-limited`, prints `WATCHER DEGRADED: no usable ci-state reading
//       for #<pr> — silence is NOT green — <reason>`, the CI watcher's line,
//       and writes nothing; `<reason>` is the last non-empty line ci-state
//       wrote to stderr, or how it ended when it was killed or never ran, and
//       with neither the line ends at `green`. A payload that
//       binds no run (`no-ci`, or no run on the head yet) writes nothing either.
//       A run that binds one but that a `ci=` token cannot spell (a file
//       name with a space, a conclusion of two words, no attempt) is named in
//       the summary as not recorded, never read as binding no run.
//       `token` appends the key to the PR's row and keeps every token already on it, where `row` would replace the whole line.
//       That key cannot be reconstructed once the head is superseded, so a controller holding only the colour cannot later tell an edge it has already spent from one that never fired.
//   label <pr>
//       No write: a `ready-to-merge` label was seen, and the tick is the whole
//       of the event.
//   label-off <pr>
//       Takes `ready-to-merge` off PR <pr> and is unconditional: its caller
//       decides that the label comes off. It names the attempt whose label
//       comes off — the latest `finisher-pr-<pr>[-x]` that settled `labelled`
//       after the highest attempt a `label-off=` already names, read off the
//       rows and `## Dispatched` as the tick reads them — and writes
//       `ledger.mjs token <pr> label-off=<attempt>`, no token when no attempt
//       settled `labelled` (a hand label) or a token already names it. Then
//       `gh pr edit <pr> --remove-label` and a read of the PR's labels. The
//       token always lands before the removal. A refused token write, a
//       failed removal, or a read-back that does not answer or still carries
//       the label, is a `NEED label-off PR #<pr> …` naming this command, the
//       label left on when the token is refused; a re-run removes the label
//       and adds no second token. A latest attempt still live is a NEED once
//       the label is off: no token can name it yet, so run the command again
//       once it settles.
//   conflict <pr>
//       A conflict hold on the PR, recorded for the tick's `CONFLICT` line or
//       for a CI watcher line saying the PR needs a rebase: `ledger.mjs token
//       <pr> conflict-hold:#<pr>`, no note beside it (`token` refuses any
//       `conflict-hold` word that is not `conflict-hold:#<number>`, spelled
//       with `:` or `-`). `token` appends the hold and keeps every token the row already carries, where `row` would replace the whole line.
//       Refused, nothing written, exit 2, when the PR's row already carries a
//       hold no fix-applier has answered (the tick's own reading of the row),
//       or both spellings. A row whose one hold a fix-applier answered takes
//       the other spelling, `conflict-hold-#<pr>`: `token` writes no word the
//       row already carries, and the tick reads a fresh hold after an answer
//       as unresolved.
//   heartbeat
//       No write: the tick runs with `--fold-unchanged`, which prints one line
//       instead of the rows when the tick asks for nothing and says what the
//       last one said. The alarm turn that runs it is started by
//       `controller-alarm.mjs`, once the beat `fleet-heartbeat.mjs` marked falls due.
//   drain --reason "<reason>"
//       `closeout.mjs begin --reason "<reason>"`, its output printed as it
//       stands, then the tick.
//       `closeout.mjs begin` drains (`ledger.mjs drain`), then releases every claim that never became a PR and settles each `impl-<N>=released`. Nothing else in the loop fires for those claims.
//       `begin` answers a second drain with the standing marker, so a second
//       run releases what is left and writes nothing else. Its exit 4 (a
//       `NEED hand-release #<N> <blocker>` line) is this script's exit 4; its
//       exit 2 or 3 is passed through. The rest of the end of a run,
//       `closeout.mjs finish` last, is the controller's.
//   undrain --reason "<reason>"
//       `closeout.mjs reopen --reason "<reason>"`, its output printed as it
//       stands, then the tick. Refused once any `finish` step is ok, and when
//       no drain marker is set; its exit 2 or 3 is passed through.
//   member-died <member>
//       Settles a member the controller has confirmed dead, then ticks. The
//       outcome comes from the session directory's listing, never from an
//       argument or a file's contents. The first marker that matches decides:
//         <m>.jsonl.tombstone                              killed
//         <m>.md, no tombstone, fix-pr or finisher-pr      failed
//         <m>.md, no tombstone, merge-bot                  killed
//         <m>.md, no tombstone, impl                       refused: settle it by hand
//         <m>.jsonl, no marker                             refused: running or parked
//         no transcript, no marker                         killed once the tick's
//                                                          first-seen stamp in
//                                                          heartbeat.json is over
//                                                          five minutes old; refused
//                                                          when younger or unstamped
//       Ahead of the markers: a review runner refuses, its death being
//       `review-failed`; a member the ledger already holds settled is noted,
//       and the tick runs; a report on disk refuses, naming the kind that
//       settles it, or its violation when that kind could not settle from
//       it. The session directory is this run's phase-0 receipt's
//       `session`, else `--session <dir>`: the tick's lookup, so another
//       run's receipt names none.
//
// A write this script cannot make, and does not refuse, is printed as a
// `NEED <what> …` line, at the left margin, for the controller to make by
// hand.
//
// The labels this script compares and writes are the Label map's strings
// (label-map.mjs), read once at the command's entry; the label names in this
// header are Label roles, and the map's string stands where it says one.
//
// Exit: 0 every write made and the tick exited 0. 2 a usage error, refused
// before anything is written or ticked: an unknown kind or flag, a `--reason`
// that is empty or beside any kind but `drain` and `undrain`, a `--session`
// beside any kind but `member-died`, any `member-died` refusal (the table's,
// a name that is no ledger member, no session directory, a session directory
// that cannot be listed, a heartbeat file that cannot be used), a member of
// the wrong family, a review path outside the PR's partition or a file that
// is no review result, a ledger or phase-0 receipt that cannot be read, no
// valid Label map (the message names `label-map.mjs ensure`), any `retrigger`
// refusal. A
// ledger write's own refusal — `settle`'s 3 (the report's claim and the world
// disagree) or 2, `token`'s or `review`'s 2 — passes its exit and message
// through, as do `closeout.mjs begin`'s and `reopen`'s 2 or 3 and the
// refusal of a second conflict hold (2), and the tick still runs so the
// controller sees the rows.
// Else the tick's own exit when it is not 0. Else 4 when a NEED line was
// printed, `begin`'s own exit 4 included, and a `retrigger` that did not read
// its PR open again, which runs no tick.
//
// Zero deps: node builtins and sibling scripts only.

import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { makeDie, defineFlags, ghBudget, isDigits, writeAll } from "./arg.mjs";
import { FleetDirUnresolvable, fleetFile } from "./fleet-dir.mjs";
import { gitEnv } from "./git-env.mjs";
import { isCLI } from "./is-cli.mjs";
import { LabelMapUnreadable, readLabelMap } from "./label-map.mjs";
import { LOCAL_UNSUPPORTED, isLocalTicket } from "./ticket-id.mjs";
import { BRIEFS, REVIEW, REVIEWED, REVIEWER, REVIEW_FIX_KINDS, ciToken, dispositionsToken, memberTokens, nextReviewerName, parseDispatchedEntry, parseMember, parseToken, readRetired, rowNums } from "./ledger-grammar.mjs";
import { LedgerError, NO_TRANSCRIPT_AFTER_DEFAULT, PARKS, awaitedContext, controllerState, foldLedger, latestFinisherAttempts, parkedToken, standingPark } from "./fleet-tick.mjs";
import { completedNames, headContexts } from "./status-contexts.mjs";
import { phase0Gate, readRunReceipt, tickCaps } from "./phase0-receipt.mjs";
import { newestHeadRecord } from "./ready-to-merge-head.mjs";
import { defaultScratch, readReportIn, reportsDir } from "./report-files.mjs";
import { readRecipe } from "./recipe-read.mjs";
import { readState, statePath } from "./fleet-state.mjs";

const NAME = "fleet-event";
const die = makeDie(NAME);
const SCRIPTS = dirname(fileURLToPath(import.meta.url));
const MAX_BUFFER = 64 * 1024 * 1024;
const GH_TIMEOUT_MS = 60_000;
const CHILD_TIMEOUT_MS = 300_000;
// How long `retrigger` waits for the context after the reopen, and how often it
// looks. FLEET_EVENT_RETRIGGER_WAIT, in seconds, can only shorten the wait.
const RETRIGGER_WAIT_MS = ghBudget(120, process.env.FLEET_EVENT_RETRIGGER_WAIT);
const RETRIGGER_POLL_MS = 5_000;

const KINDS = {
  "impl-report": { args: ["<member>"], family: "impl" },
  "fix-report": { args: ["<member>"], family: "fix-pr" },
  "finisher-report": { args: ["<member>"], family: "finisher-pr" },
  "merge-bot-report": { args: ["<member>"], family: "merge-bot" },
  "review-result": { args: ["<pr>", "<path>"], pr: true },
  "review-failed": { args: ["<pr>", "<launch>"], pr: true },
  ci: { args: ["<pr>"], pr: true },
  label: { args: ["<pr>"], pr: true },
  "label-off": { args: ["<pr>"], pr: true },
  retrigger: { args: ["<pr>"], pr: true },
  conflict: { args: ["<pr>"], pr: true },
  heartbeat: { args: [] },
  drain: { args: [], flag: "--reason \"<reason>\"" },
  undrain: { args: [], flag: "--reason \"<reason>\"" },
  "member-died": { args: ["<member>"] },
};
const FLAGS = { "in-flight": "value", reason: "value", session: "value" };
const USAGE = `usage: ${NAME}.mjs <kind> <args> [--in-flight <n>] — kinds: `
  + Object.entries(KINDS).map(([k, { args, flag }]) => [k, ...args, ...(flag ? [flag] : [])].join(" ")).join(", ");

// The Label role each `bailCause` demotes to, and the relabel template's kind;
// the tracker's string for the role is the map's, resolved where the label is
// written. `fixed` takes no role: it closes the ticket once `verify-sha.sh`
// finds the commit on origin/main, and demotes to `needs-triage` when it does
// not.
export const BAILS = {
  undecided: { role: "needs-triage", kind: "needs-triage", flag: "line" },
  fork: { role: "ready-for-human", kind: "fork", flag: "options" },
  hands: { role: "ready-for-human", kind: "hands" },
  covered: { role: "ready-for-human", kind: "covered", flag: "detail" },
  fixed: { kind: "fixed", flag: "detail" },
};
// The commit a `fixed` bail's detail opens with.
export const FIXED_SHA = /^([0-9a-f]{7,40})(?![0-9A-Za-z])/;
// The causes a `hands` detail opens with — the Pull's answer grammar — and the
// words each puts in the comment.
const HANDS = { "external access": "external access", "manual testing": "manual testing", judgment: "judgment during the work" };

// ── children ────────────────────────────────────────────────────────────────

function how(r) {
  if (r.error) return r.error.code ?? r.error.message;
  if (r.signal) return `killed by ${r.signal}`;
  return `exit ${r.status}`;
}

/**
 * Runs a child to completion from the cwd, every one with GIT_DIR and
 * GIT_WORK_TREE scrubbed and GH_REPO dropped, so no ambient value points a
 * write at another repository. `status` is null when the child never ran or
 * was killed.
 */
function run(cmd, args, timeoutMs = CHILD_TIMEOUT_MS) {
  const r = spawnSync(cmd, args, { encoding: "utf8", maxBuffer: MAX_BUFFER, env: gitEnv(), timeout: timeoutMs });
  return { status: r.error ? null : r.status, stdout: r.stdout ?? "", stderr: r.stderr ?? "", how: how(r) };
}

const node = (script, args) => run(process.execPath, [join(SCRIPTS, script), ...args]);
const gh = (args) => run("gh", args, GH_TIMEOUT_MS);

// What a failed child said: the last line of its stderr, else of its stdout —
// its own end says why it stopped — else how it ended.
const said = (r) => [r.stderr, r.stdout].map((s) => s.trim().split("\n").at(-1)).find(Boolean) || r.how;

// ── the run's state ─────────────────────────────────────────────────────────

/** The ledger as `ledger.mjs read` prints it. */
function readLedger() {
  const r = node("ledger.mjs", ["read"]);
  if (r.status !== 0) die(`ledger.mjs read failed (${r.how}): ${said(r)} — nothing written`);
  try {
    return JSON.parse(r.stdout);
  } catch (e) {
    return die(`ledger.mjs read printed no JSON: ${e.message} — nothing written`);
  }
}

/** Every member token the ledger holds: its rows', then `## Dispatched`'s. */
const ledgerMembers = (ledger) => [
  ...ledger.rows.flatMap(memberTokens),
  ...ledger.dispatched.map((e) => parseToken(parseDispatchedEntry(e).token)),
].filter((t) => t !== null && t.error === null);

/** The outcome the ledger records for `member`, or null while it is live or unknown. */
const settledOutcome = (ledger, member) => ledgerMembers(ledger).find((t) => t.name === member && t.outcome !== null)?.outcome ?? null;

/** Every word of the rows PR `pr` maps to. */
const prWords = (ledger, pr) => ledger.rows.filter((r) => rowNums(r).pr === pr).flatMap((r) => r.split(/\s+/).filter(Boolean));

// ── the event's record ──────────────────────────────────────────────────────

class Event {
  constructor(ctx) {
    Object.assign(this, ctx);
    this.lines = [];
    this.summary = [];
    this.needs = 0;
    // The exit of the first ledger write that refused, null while none has.
    this.refused = null;
    // A re-triggered PR that did not read open again: no tick may run.
    this.notReadOpen = false;
  }

  note(text) {
    this.summary.push(text);
  }

  print(text) {
    for (const line of text.split("\n").filter((l) => l.trim() !== "")) this.lines.push(line);
  }

  need(text) {
    this.needs += 1;
    this.lines.push(`NEED ${text}`);
  }

  // A ledger write that refused: its message on stderr, its exit kept.
  refuse(what, r) {
    if (r.stderr) writeAll(2, r.stderr.endsWith("\n") ? r.stderr : `${r.stderr}\n`);
    if (this.refused === null) this.refused = r.status ?? 2;
    this.note(`${what} refused (${r.how})`);
  }

  // `ledger.mjs token <pr> <tok>`, noted, or refused as refuse() keeps it.
  // False when the ledger refused it.
  token(pr, tok) {
    const w = node("ledger.mjs", ["token", String(pr), tok]);
    if (w.status !== 0) {
      this.refuse(`token #${pr} ${tok}`, w);
      return false;
    }
    this.note(`#${pr} ${tok}`);
    return true;
  }

  report(member) {
    return readReportIn(reportsDir(this.scratch), member);
  }

  // `settle <member> --from-report` unless the ledger holds it settled, or
  // `settle <member> <decided>` when a marker decided the outcome — never one
  // a file's contents named. Returns the outcome, or null when the settle
  // refused.
  settle(member, decided = null) {
    const before = settledOutcome(this.ledger, member);
    if (before !== null) {
      this.note(`${member}=${before} already settled`);
      return before;
    }
    const tail = decided === null ? ["--from-report", "--reports", reportsDir(this.scratch)] : [decided];
    const r = node("ledger.mjs", ["settle", member, ...tail]);
    if (r.status !== 0) {
      this.refuse(`settle ${member}`, r);
      return null;
    }
    if (r.stderr) writeAll(2, r.stderr);
    let outcome;
    try {
      ({ outcome } = JSON.parse(r.stdout));
    } catch {
      // The settle wrote; only its receipt is unreadable.
    }
    if (typeof outcome !== "string") {
      this.refuse(`settle ${member} printed no receipt`, { ...r, status: 2, stderr: `${NAME}: settle ${member} exited 0 with no receipt on stdout: ${r.stdout.trim()}\n` });
      return null;
    }
    this.note(`settled ${member}=${outcome}`);
    return outcome;
  }

  // The labels, comments and state of issue `n`, or the comments of PR `n`,
  // each comment trimmed, or null when gh could not answer (the NEED is
  // printed here).
  comments(noun, n, what) {
    const r = gh([noun, "view", String(n), "--json", noun === "issue" ? "labels,comments,state" : "comments"]);
    let v = null;
    if (r.status === 0) {
      try {
        v = JSON.parse(r.stdout);
      } catch {
        // Falls through to the NEED below.
      }
    }
    if (v === null || !Array.isArray(v.comments) || (noun === "issue" && !Array.isArray(v.labels))) {
      this.need(`${what} — gh ${noun} view ${n} did not answer (${r.status === 0 ? "no JSON" : said(r)})`);
      return null;
    }
    return { labels: (v.labels ?? []).map((l) => l?.name), bodies: v.comments.map((c) => String(c?.body ?? "").trim()), state: v.state ?? null };
  }

  // `gh <noun> comment <n> --body <body>` unless `seen` already holds it. A
  // failed post is a NEED, `remedy` appended when the caller can name one.
  comment(noun, n, body, seen, what, remedy = null) {
    if (seen.bodies.includes(body.trim())) {
      this.note(`${what} already on #${n}`);
      return true;
    }
    const r = gh([noun, "comment", String(n), "--body", body]);
    if (r.status !== 0) {
      this.need(`${what} #${n} — gh ${noun} comment failed: ${said(r)}${remedy === null ? "" : `; ${remedy}`}`);
      return false;
    }
    this.note(`${what} posted on #${n}`);
    return true;
  }
}

// ── the kinds ───────────────────────────────────────────────────────────────

// The relabel comment's render arguments for a bail, or a reason there are none.
function relabelArgs(cause, detail) {
  const bail = BAILS[cause];
  const text = String(detail ?? "").trim();
  if (text === "") return { why: "the report's bailDetail is empty" };
  if (bail.kind !== "hands") return { args: ["--kind", bail.kind, `--${bail.flag}`, text] };
  const opener = Object.keys(HANDS).find((c) => text === c || text.startsWith(`${c} `) || text.startsWith(`${c}:`));
  const line = opener === undefined ? "" : text.slice(opener.length).replace(/^[\s:—-]+/, "");
  if (line === "") return { why: `the report's bailDetail opens with none of ${Object.keys(HANDS).join(", ")} and a line` };
  return { args: ["--kind", "hands", "--hands", HANDS[opener], "--line", line] };
}

// The comment `dispatch-prompt.mjs render relabel` renders for a bail, or null
// when there is none (the NEED, named `what`, is printed here). The template
// names the role `ready-for-agent`; the comment filed names the map's string.
function rendered(ev, ticket, cause, detail, what) {
  const relabel = relabelArgs(cause, detail);
  if (relabel.why !== undefined) {
    ev.need(`${what} #${ticket} — ${relabel.why}: comment the cause by hand`);
    return null;
  }
  const r = node("dispatch-prompt.mjs", ["render", "relabel", ...relabel.args]);
  if (r.status !== 0) {
    ev.need(`${what} #${ticket} — dispatch-prompt.mjs render relabel refused: ${said(r)}`);
    return null;
  }
  return r.stdout.replaceAll("`ready-for-agent`", `\`${ev.labels["ready-for-agent"]}\``);
}

// The map's strings for the labels a pulled ticket carries, which a demotion
// or a close takes off.
const pulledLabels = (ev) => [ev.labels["ready-for-agent"], ev.labels["in-progress"]];

// Moves #ticket to `label`, then posts the comment `body()` returns, if any.
// False when the move could not be made, so nothing after it may run.
function demote(ev, ticket, label, cause, body) {
  const seen = ev.comments("issue", ticket, `relabel #${ticket} ${label}`);
  if (seen === null) return false;
  const pulled = pulledLabels(ev);
  if (seen.labels.includes(label) && !pulled.some((l) => seen.labels.includes(l))) {
    ev.note(`#${ticket} already ${label}`);
  } else {
    const e = gh(["issue", "edit", String(ticket), ...pulled.flatMap((l) => ["--remove-label", l]), "--add-label", label]);
    if (e.status !== 0) {
      ev.need(`relabel #${ticket} ${label} — gh issue edit failed: ${said(e)}`);
      return false;
    }
    ev.note(`relabelled #${ticket} ${label} (${cause})`);
  }
  const text = body();
  if (text !== null) ev.comment("issue", ticket, text, seen, "relabel comment");
  return true;
}

// A `fixed` bail: closed when its commit is on origin/main, demoted to
// `needs-triage` when it is not, untouched when that cannot be told. False
// when the claim must not be released.
function fixed(ev, ticket, detail) {
  const sha = FIXED_SHA.exec(String(detail ?? "").trim())?.[1];
  if (sha === undefined) {
    ev.need(`close #${ticket} — the report's bailDetail opens with no commit sha: check the fix on origin/main and close or relabel by hand`);
    return false;
  }
  const v = run("sh", [join(SCRIPTS, "verify-sha.sh"), "main", sha]);
  if (v.status === 1) {
    return demote(ev, ticket, ev.labels["needs-triage"], "fixed", () => `*Relabelled by the fleet controller.* Pulled for implementation and returned as already fixed by ${sha}: ${sha} not on origin/main.`);
  }
  if (v.status !== 0) {
    ev.need(`close #${ticket} — verify-sha.sh main ${sha} could not answer (${v.how}): ${said(v)}`);
    return false;
  }
  const body = rendered(ev, ticket, "fixed", detail, "close-comment");
  if (body === null) return false;
  const seen = ev.comments("issue", ticket, `close #${ticket}`);
  if (seen === null) return false;
  if (seen.state === "CLOSED") {
    ev.note(`#${ticket} already closed`);
  } else {
    // A comment that landed before its close failed is not posted twice.
    const c = gh(["issue", "close", String(ticket), ...(seen.bodies.includes(body.trim()) ? [] : ["--comment", body])]);
    if (c.status !== 0) {
      ev.need(`close #${ticket} — gh issue close failed: ${said(c)}`);
      return false;
    }
    ev.note(`closed #${ticket}: fixed by ${sha}`);
  }
  const stale = pulledLabels(ev).filter((l) => seen.labels.includes(l));
  if (stale.length > 0) {
    const e = gh(["issue", "edit", String(ticket), ...stale.flatMap((l) => ["--remove-label", l])]);
    if (e.status !== 0) ev.need(`unlabel #${ticket} ${stale.join(" ")} — gh issue edit failed: ${said(e)}`);
  }
  return true;
}

function bailed(ev, member) {
  const ticket = parseMember(member).number;
  const read = ev.report(member);
  const cause = read.state === "ok" ? read.report.bailCause : null;
  if (!Object.hasOwn(BAILS, cause ?? "")) {
    ev.need(`relabel #${ticket} — ${member}'s report ${read.path} is ${read.state === "ok" ? `missing a bailCause` : read.state}: relabel by its cause by hand`);
    return;
  }
  const detail = read.report.bailDetail;
  const moved = cause === "fixed"
    ? fixed(ev, ticket, detail)
    : demote(ev, ticket, ev.labels[BAILS[cause].role], cause, () => rendered(ev, ticket, cause, detail, "relabel-comment"));
  if (!moved) return;
  const release = run("sh", [join(SCRIPTS, "release-ticket.sh"), "--fleet", String(ticket), "--apply"]);
  if (release.status === 0) ev.note(`released #${ticket}`);
  else ev.need(`hand-release #${ticket} ${blocker(release)}`);
}

// What release-ticket.sh refused for: the blockers of its JSON receipt, else
// the last thing it said.
function blocker(r) {
  try {
    const { blockers } = JSON.parse(r.stdout);
    if (Array.isArray(blockers) && blockers.length > 0) return blockers.join("; ");
  } catch {
    // Not a receipt: a refusal before it could write one, in prose.
  }
  return said(r);
}

// One word of a command printed for a human to paste. A branch name git
// accepts can still carry `;`, `$`, a backtick or `'`, so any word outside a
// plain charset is single-quoted, its own quotes closed, escaped and reopened.
const shellWord = (s) => (/^[\w/.@%+=:,-]+$/.test(s) ? s : `'${s.replaceAll("'", "'\\''")}'`);

// The claim branch's upstream, set once a PR is opened from it. Only the merge
// key being unset triggers the write, so a configured upstream is never touched.
function claimUpstream(ev, member) {
  const read = ev.report(member);
  if (read.state !== "ok") {
    ev.need(`upstream of ${member}'s claim branch — its report ${read.path} is ${read.state}: set the upstream by hand`);
    return;
  }
  const b = read.report.branch;
  const want = `run git config ${shellWord(`branch.${b}.remote`)} origin && git config ${shellWord(`branch.${b}.merge`)} ${shellWord(`refs/heads/${b}`)}`;
  const fail = (r) => ev.need(`upstream ${b} — ${said(r)}; ${want}`);
  const exists = run("git", ["show-ref", "--verify", "--quiet", `refs/heads/${b}`]);
  if (exists.status === 1) {
    ev.note(`upstream ${b} not set: no local branch`);
    return;
  }
  if (exists.status !== 0) return fail(exists);
  const merge = run("git", ["config", "--get", `branch.${b}.merge`]);
  if (merge.status === 0) {
    ev.note(`upstream ${b} already set`);
    return;
  }
  if (merge.status !== 1) return fail(merge);
  const remote = run("git", ["config", `branch.${b}.remote`, "origin"]);
  if (remote.status !== 0) return fail(remote);
  const set = run("git", ["config", `branch.${b}.merge`, `refs/heads/${b}`]);
  if (set.status !== 0) return fail(set);
  ev.note(`upstream ${b} set`);
}

// The Recipe read of the two settle wakes that end a member on a refusal it
// may have met: the one phase 0 makes (recipe-read.mjs), from the main
// checkout. A cause local to the member's own worktree reads valid from here
// and prints nothing. A refused read is `NEED derive-recipe`, which is phase
// 0's mid-run trigger; a read that could not run, or outlived
// CHILD_TIMEOUT_MS, is a NEED carrying the environment fault, since the
// cache's state is unknown and deriving would not help.
function recipeWake(ev, member) {
  const { state, output } = readRecipe(process.cwd(), { timeoutMs: CHILD_TIMEOUT_MS });
  if (state === "refused") {
    ev.print(output);
    ev.need("derive-recipe");
    ev.note(`Recipe read after ${member}: refused`);
  } else if (state === "broken") {
    ev.need(`recipe-read after ${member} — ${output.split("\n").filter((l) => l.trim() !== "").join(" — ")}`);
    ev.note(`Recipe read after ${member}: could not run`);
  }
}

function implReport(ev, member) {
  const outcome = ev.settle(member);
  if (outcome === "bailed") bailed(ev, member);
  else if (outcome?.startsWith("PR#")) claimUpstream(ev, member);
  else if (outcome === "blocked") recipeWake(ev, member);
}

function fixReport(ev, member) {
  const outcome = ev.settle(member);
  if (outcome === null) return;
  const pr = parseMember(member).number;
  if (outcome === "failed") recipeWake(ev, member);
  if (outcome !== "no-op" && !outcome.startsWith("applied:")) {
    ev.note("no dispositions check: it answered nothing");
    return;
  }
  const words = prWords(ev.ledger, pr);
  if (!words.some((w) => REVIEWED.test(w))) {
    ev.note(`no dispositions check: PR #${pr} has no reviewed=`);
    return;
  }
  if (words.some((w) => dispositionsToken(w)?.member.name === member)) {
    ev.note(`dispositions already checked for ${member}`);
    return;
  }
  const by = `ledger.mjs dispositions ${member} --scratch ${ev.scratch}`;
  const sidecar = join(ev.fleetDir, BRIEFS, `${member}.json`);
  let kind;
  try {
    ({ kind } = JSON.parse(readFileSync(sidecar, "utf8")));
  } catch (e) {
    ev.need(`dispositions ${member} — its brief ${sidecar} is unreadable (${e.code ?? e.message}), so whether it answered a review is unknown: run ${by} if it did`);
    return;
  }
  if (!REVIEW_FIX_KINDS.has(kind)) {
    ev.note(`no dispositions check: ${member} was a ${kind} fix-applier`);
    return;
  }
  const r = node("ledger.mjs", ["dispositions", member, "--scratch", ev.scratch]);
  ev.print(r.stdout);
  if (r.status === 0 || r.status === 1) ev.note(`dispositions checked (exit ${r.status})`);
  else ev.need(`dispositions ${member} — nothing judged (${r.how}): ${said(r)}; run ${by} again`);
}

const listed = (labels) => (labels.length === 0 ? "(none)" : labels.join(", "));

function finisherReport(ev, member) {
  const outcome = ev.settle(member);
  const self = parseMember(member);
  const pr = self.number;
  const read = ev.report(member);
  const report = read.state === "ok" ? read.report : null;
  if (outcome?.startsWith("halted:")) {
    if (report === null) {
      ev.need(`halt-comment PR #${pr} — ${member}'s report ${read.path} is ${read.state}: comment its cause and evidence by hand`);
    } else {
      const seen = ev.comments("pr", pr, `halt-comment PR #${pr}`);
      const body = `**${member} halted: \`${report.cause}\`.**\n\n${String(report.evidence ?? "").trim()}`;
      if (seen !== null) ev.comment("pr", pr, body, seen, "halt comment");
    }
  }
  // The escalation is for a repair finisher that claims the label and reads
  // back none; a halt says why in its own comment above.
  if (self.retry === null || report?.outcome !== "labelled" || report.labelsReadBack.includes(ev.labels["ready-to-merge"])) return;
  const earlier = ledgerMembers(ev.ledger)
    .filter((t) => t.family === "finisher-pr" && t.number === pr && (t.retry ?? "") < self.retry)
    .sort((a, b) => (a.retry ?? "").localeCompare(b.retry ?? "")).at(-1)?.name;
  let before = "no earlier finisher on the ledger";
  if (earlier !== undefined) {
    const prior = ev.report(earlier);
    before = prior.state === "ok" ? `${earlier} read back: ${listed(prior.report.labelsReadBack)}` : `${earlier}'s report ${prior.path} is ${prior.state}`;
  }
  const body = `**${member}, a repair finisher, read back no \`${ev.labels["ready-to-merge"]}\` on PR #${pr}.**\n\n`
    + `- ${member} read back: ${listed(report.labelsReadBack)}\n- ${before}`;
  const seen = ev.comments("pr", pr, `escalation-comment PR #${pr}`);
  if (seen !== null) ev.comment("pr", pr, body, seen, "escalation comment");
}

function mergeBotReport(ev, member) {
  const read = ev.report(member);
  for (const { pr, reason } of read.state === "ok" ? read.report.refused : []) {
    if (PARKS.test(reason)) park(ev, member, pr, reason);
    else if (reason === MOVED) movedAfterLabel(ev, member, pr);
  }
  ev.settle(member);
}

// The refusal reason of a head no carry proves, which ends the label.
const MOVED = "head-moved-after-label";

// PR `pr`'s state, labels, head and comments as one `gh pr view`, or null
// when gh could not answer (the NEED, named `what`, is printed here).
function prView(ev, pr, what) {
  const r = gh(["pr", "view", String(pr), "--json", "state,labels,headRefOid,comments"]);
  let v = null;
  if (r.status === 0) {
    try {
      v = JSON.parse(r.stdout);
    } catch {
      // Falls through to the NEED below.
    }
  }
  const isObject = (x) => x !== null && typeof x === "object" && !Array.isArray(x);
  if (!isObject(v) || typeof v.state !== "string" || !Array.isArray(v.labels) || !v.labels.every((l) => typeof l?.name === "string")
    || !/^[0-9a-f]{40}$/.test(v.headRefOid) || !Array.isArray(v.comments)
    || !v.comments.every((c) => isObject(c) && typeof c.body === "string" && typeof c.createdAt === "string")) {
    ev.need(`${what} — gh pr view ${pr} did not answer a PR (${r.status === 0 ? `unexpected shape: ${r.stdout.trim().slice(0, 120)}` : said(r)})`);
    return null;
  }
  return { state: v.state, labels: v.labels.map((l) => l.name), head: v.headRefOid, comments: v.comments, bodies: v.comments.map((c) => c.body.trim()) };
}

// A merge bot's `head-moved-after-label` refusal ends the label: PR `pr` is
// taken off the queue for a fresh finisher, unless the ledger already holds
// the bot settled — a replayed report, which must not take off a label put
// back since — or the PR is no longer open, no longer carries the label, or
// its newest `ready-to-merge-head:` record
// names its current head (a newer audit covers it — labelled-head.mjs's route
// `current`). Then one comment names the bot, the recorded head and the
// PR's head, skipped when the PR already carries it. A comment that fails to
// post is a NEED carrying its text: the label is off by then, so no re-run
// reaches the comment again.
function movedAfterLabel(ev, member, pr) {
  const what = `take-off PR #${pr} ${MOVED}`;
  if (settledOutcome(ev.ledger, member) !== null) {
    ev.note(`#${pr} ${MOVED}: ${member} already settled, label left`);
    return;
  }
  const ready = ev.labels["ready-to-merge"];
  const view = prView(ev, pr, `${what} — if it is open and labelled, run fleet-event.mjs label-off ${pr}`);
  if (view === null) return;
  if (view.state !== "OPEN") {
    ev.note(`#${pr} ${MOVED}: not open, label left`);
    return;
  }
  if (!view.labels.includes(ready)) {
    ev.note(`#${pr} ${MOVED}: no ${ready} on it, nothing to take off`);
    return;
  }
  const record = newestHeadRecord(view.comments);
  if (record === view.head) {
    ev.note(`#${pr} ${MOVED}: its newest head record names its head, label left`);
    return;
  }
  if (!takeLabelOff(ev, pr)) return;
  const headline = `${member} refused this PR \`${MOVED}\`; \`${ready}\` came off for a fresh finisher`;
  const heads = [`recorded head: ${record ?? "none recorded"}`, `PR head: ${view.head}`];
  const body = `**${headline}.**\n\n${heads.map((h) => `- ${h}`).join("\n")}`;
  ev.comment("pr", pr, body, view, `${MOVED} comment`,
    `the label is already off, so no re-run posts it: comment it by hand — ${headline} (${heads.join("; ")})`);
}

// `label-off=<attempt>` on PR `pr`'s row, then `ready-to-merge` off the PR,
// read back. The attempt is the latest `finisher-pr-<pr>[-x]` that settled
// `labelled`, read as the tick reads attempts — after the highest attempt a
// `label-off=` already names — so none is written for a label no finisher
// applied, nor a second for an attempt a token already names. The token lands
// before the removal. False when the label could not be taken off: a NEED
// naming the command is printed, beside the token's own refusal when the
// ledger refused it.
// A latest attempt still live is a NEED once the label is off: no token can
// name it yet, and should it settle `labelled` the tick would read the
// removal as its miss, so the command is to be run again once it settles.
function takeLabelOff(ev, pr) {
  const ready = ev.labels["ready-to-merge"];
  const again = `run fleet-event.mjs label-off ${pr} again`;
  const stretch = latestFinisherAttempts(ev.ledger, new Set([pr]))[0];
  const attempt = stretch?.attempts.filter((a) => a.outcome === "labelled").at(-1)?.name;
  const live = stretch?.outcome === null ? stretch.attempts.at(-1).name : null;
  if (attempt === undefined) {
    ev.note(`#${pr}: no finisher attempt settled labelled since the last label-off=, none written`);
  } else {
    const tok = `label-off=${attempt}`;
    if (!ev.token(pr, tok)) {
      ev.need(`label-off PR #${pr} — the ledger refused ${tok}, so ${ready} is left on; ${again}`);
      return false;
    }
  }
  const e = gh(["pr", "edit", String(pr), "--remove-label", ready]);
  if (e.status !== 0) {
    ev.need(`label-off PR #${pr} — gh pr edit failed: ${said(e)}; ${again}`);
    return false;
  }
  const back = gh(["pr", "view", String(pr), "--json", "labels"]);
  let labels = null;
  if (back.status === 0) {
    try {
      const l = JSON.parse(back.stdout).labels;
      if (Array.isArray(l) && l.every((x) => typeof x?.name === "string")) labels = l.map((x) => x.name);
    } catch {
      // Read as no answer below.
    }
  }
  if (labels === null) {
    ev.need(`label-off PR #${pr} — the read-back of its labels did not answer (${back.status === 0 ? "unexpected shape" : said(back)}); ${again}`);
    return false;
  }
  if (labels.includes(ready)) {
    ev.need(`label-off PR #${pr} — it still carries ${ready} after the removal; ${again}`);
    return false;
  }
  ev.note(`#${pr} ${ready} taken off`);
  if (live !== null) ev.need(`label-off PR #${pr} — ${live} is still live, so no label-off= names it; once it settles, ${again}`);
  return true;
}

// `ledger.mjs token <pr> parked=<head>:<body digest>:<reason>` for a refusal
// the bot would only repeat, bound to the head and body the gate refused: the
// bot's own gate reading, `<scratch>/pr<pr>/<member>/ci.json` (run-merge-bot.md
// step 3's `--out`), never a read taken now, so a push or a body edit landing
// after the refusal is never what gets parked. Skipped when the PR's rows
// already carry that token. A reading that cannot be read, is not JSON, is not
// this refusal, or carries no full head and body digest is a NEED naming
// which, nothing written: a park bound to no refused head would never lift.
function park(ev, member, pr, reason) {
  const file = join(ev.scratch, `pr${pr}`, member, "ci.json");
  let g;
  try {
    g = JSON.parse(readFileSync(file, "utf8"));
  } catch (e) {
    ev.need(`park PR #${pr} ${reason} — the gate reading ${file} ${e instanceof SyntaxError ? "is not JSON" : `cannot be read (${e.code ?? e.message})`}; nothing parked`);
    return;
  }
  const off = g === null || typeof g !== "object" ? "is not a JSON object"
    : g.pr !== pr || g.verdict !== "blocked" || g.reason !== reason ? `is not this refusal (pr ${g.pr}, verdict ${g.verdict}, reason ${g.reason})`
    : null;
  const tok = off === null ? parkedToken(g.head, g.bodyDigest, reason) : null;
  if (tok === null) {
    ev.need(`park PR #${pr} ${reason} — the gate reading ${file} ${off ?? `carries no full head and body digest (head ${g.head}, bodyDigest ${g.bodyDigest})`}; nothing parked`);
    return;
  }
  if (prWords(ev.ledger, pr).includes(tok)) {
    ev.note(`#${pr} already ${tok}`);
    return;
  }
  ev.token(pr, tok);
}

// PR `pr` as `retrigger` reads it, `contexts` its head's (headContexts()), or
// `{why}` when gh did not answer one.
function parkedPr(pr) {
  const r = gh(["pr", "view", String(pr), "--json", "state,headRefOid,headRefName,body,statusCheckRollup"]);
  if (r.status !== 0) return { why: said(r) };
  try {
    const v = JSON.parse(r.stdout);
    const contexts = headContexts(v.statusCheckRollup);
    if (contexts !== null && typeof v.state === "string" && /^[0-9a-f]{40}$/.test(v.headRefOid)
      && typeof v.headRefName === "string" && v.headRefName !== "" && typeof v.body === "string") return { ...v, contexts };
  } catch {
    // Read as no answer below.
  }
  return { why: "unexpected shape" };
}

const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

// Closes and reopens PR `pr`, parked on a required context its head never
// reported, and says whether the context then appeared. Every refusal is a
// die() ahead of the first write. A PR that did not read open after the reopen
// sets `ev.notReadOpen`, which keeps the tick from running.
function retrigger(ev, pr) {
  const refuse = (why) => die(`retrigger ${pr}: ${why} — nothing changed`);
  const view = parkedPr(pr);
  if (view.why !== undefined) refuse(`gh pr view did not answer (${view.why})`);
  if (view.state !== "OPEN") refuse(`PR #${pr} is ${view.state}, not open`);
  // Strict: a skipped merge-bot token would hide a live bot from the check
  // below, ahead of an outward write.
  let fold;
  try {
    fold = foldLedger(ev.ledger, new Set([pr]));
  } catch (e) {
    if (!(e instanceof LedgerError)) throw e;
    refuse(e.message);
  }
  const { members, byPr } = fold;
  const parks = (byPr.get(pr)?.parked ?? []).filter((k) => awaitedContext(k.reason) !== null);
  const park = standingPark(parks, view.headRefOid, view.body, completedNames(view.contexts));
  if (park === undefined) refuse(`PR #${pr} is not parked on a missing required status context`);
  const bot = [...members.values()].find((m) => m.family === "merge-bot" && m.outcome === null);
  if (bot !== undefined) refuse(`${bot.name} is live`);
  const fetched = run("git", ["fetch", "origin"]);
  if (fetched.status !== 0) refuse(`git fetch origin failed: ${said(fetched)}`);
  const branch = `origin/${view.headRefName}`;
  const held = run("git", ["merge-base", "--is-ancestor", view.headRefOid, `refs/remotes/${branch}`]);
  if (held.status !== 0) {
    refuse(held.status === 1
      ? `its head ${view.headRefOid} is not an ancestor of ${branch}, and GitHub will not reopen such a PR`
      : `whether ${branch} holds its head ${view.headRefOid} cannot be read (${said(held)}), and GitHub will not reopen a PR whose branch does not`);
  }

  const context = awaitedContext(park.reason);
  const closed = gh(["pr", "close", String(pr)]);
  // Why a failed close's effect is unknown: the reopen still runs, since the PR
  // may be closed.
  let closeUnread;
  if (closed.status !== 0) {
    const still = parkedPr(pr);
    if (still.state === "OPEN") {
      ev.need(`retrigger PR #${pr} — gh pr close failed: ${said(closed)}; the PR is still open and nothing was re-triggered`);
      ev.note(`#${pr} not re-triggered`);
      return;
    }
    closeUnread = still.why;
  }
  const reopened = gh(["pr", "reopen", String(pr)]);
  const deadline = Date.now() + RETRIGGER_WAIT_MS;
  let after = parkedPr(pr);
  let open = after.state === "OPEN";
  const appeared = () => after.headRefOid === view.headRefOid && after.contexts.some((c) => c.name === context);
  // A read gh did not answer says nothing about the PR, so it is read again.
  while ((open ? !appeared() : after.why !== undefined) && Date.now() < deadline) {
    sleep(Math.min(RETRIGGER_POLL_MS, deadline - Date.now()));
    after = parkedPr(pr);
    open ||= after.state === "OPEN";
  }
  if (!open) {
    const failed = reopened.status === 0 ? null : `gh pr reopen failed: ${said(reopened)}`;
    if (after.why === undefined) {
      ev.need(`reopen PR #${pr} by hand — it is closed and was not reopened (${failed ?? `it reads ${after.state}`}): gh pr reopen ${pr}`);
      ev.note(`#${pr} closed, not reopened`);
    } else {
      ev.need(`check PR #${pr} by hand — ${failed ?? "gh pr reopen succeeded"}, and its state could not be read (${after.why}); if it is closed: gh pr reopen ${pr}`);
      ev.note(`#${pr} state unread after the reopen`);
    }
    ev.notReadOpen = true;
    return;
  }
  if (appeared()) {
    ev.note(`#${pr} ${closeUnread === undefined ? "closed and reopened" : "open"}, ${context} appeared`);
  } else if (closeUnread !== undefined) {
    ev.need(`retrigger PR #${pr} — gh pr close failed: ${said(closed)}, and whether it took effect could not be read (${closeUnread}); the PR is open and ${context} was not seen: tell the maintainer`);
    ev.note(`#${pr} open, not known to be re-triggered`);
  } else if (after.why !== undefined) {
    ev.need(`check PR #${pr} for ${context} — it was closed and reopened, and the last read of its contexts failed (${after.why}): tell the maintainer`);
    ev.note(`#${pr} closed and reopened, whether ${context} appeared could not be read`);
  } else {
    ev.note(`#${pr} closed and reopened, ${context} still missing after ${RETRIGGER_WAIT_MS / 1000}s — the PR stays parked: tell the maintainer, and re-trigger again only on a new word from them`);
  }
}

// The review result file at `path` goes to `ledger.mjs review <pr> --result`,
// which owns every check of the path and the file and derives the `reviewed=`
// token from it; a token the PR's rows already carry comes back unwritten.
function reviewResult(ev, pr, path) {
  const r = node("ledger.mjs", ["review", String(pr), "--result", path, "--scratch", ev.scratch]);
  if (r.status !== 0) {
    ev.refuse(`review #${pr} --result ${path}`, r);
    return;
  }
  let receipt = {};
  try {
    receipt = JSON.parse(r.stdout);
  } catch {
    // The ledger answered 0, so the write is settled; only its token is unread.
  }
  const token = typeof receipt.reviewed === "string" ? receipt.reviewed : `the result at ${path}`;
  ev.note(receipt.written === false ? `PR #${pr} already ${token}` : `PR #${pr} ${token}`);
}

function reviewFailed(ev, pr, launch) {
  const tok = `review=${launch.replace(/^review=/, "")}=failed`;
  if (!REVIEW.test(tok)) {
    die(`review-failed: '${launch}' is not a launch — member:<runner> or wf:<runId>, as the PR's row spells it after review=`);
  }
  let next;
  if (prWords(ev.ledger, pr).includes(tok)) {
    ev.note(`PR #${pr} already ${tok}`);
    // `## Retired` read as `ledger.mjs review` reads it, refusing a line that
    // names no member or reviewer as `review` does.
    const { names, malformed } = readRetired(ev.ledger.retired);
    if (malformed.length > 0) {
      ev.refuse(`next free runner for PR #${pr}`, { status: 2, how: "exit 2",
        stderr: `${NAME}: ## Retired has a line '${malformed[0]}' that names no member or reviewer — fix the ledger by hand before review can trust it\n` });
      return;
    }
    next = nextReviewerName(ev.ledger.rows, pr, names);
  } else {
    const r = node("ledger.mjs", ["review", String(pr), tok]);
    if (r.status !== 0) {
      ev.refuse(`review #${pr} ${tok}`, r);
      return;
    }
    ev.note(`PR #${pr} ${tok}`);
    try {
      ({ next } = JSON.parse(r.stdout));
    } catch {
      // The write landed; only the name is unread, and the summary says so.
    }
  }
  ev.note(next === undefined ? "next free runner unread: review printed no receipt"
    : next === null ? "no free runner name left" : `next free runner ${next}`);
}

// The line the CI watcher prints for a PR whose ci-state reading it cannot use,
// `r` being that ci-state call: the last non-empty line it wrote to stderr is
// the reason the line carries. A call that was killed or never ran wrote no
// reason — its stderr ends on whatever it was doing — so how it ended is one.
function degraded(pr, r) {
  const why = r.status === null ? `ci-state.mjs: ${r.how}` : r.stderr.split("\n").findLast((l) => l.trim() !== "");
  return `WATCHER DEGRADED: no usable ci-state reading for #${pr} — silence is NOT green${why === undefined ? "" : ` — ${why}`}`;
}

function ci(ev, pr) {
  const r = node("ci-state.mjs", ["--pr", String(pr)]);
  let payload = null;
  try {
    payload = JSON.parse(r.stdout);
  } catch {
    // No payload is a reading that cannot be used, judged below.
  }
  // The payload is the verdict, never the exit: not-green exits 1 and is an
  // ordinary state.
  const verdict = payload?.verdict;
  if (typeof verdict !== "string" || verdict === "" || verdict === "rate-limited") {
    ev.print(degraded(pr, r));
    ev.note(`#${pr} ci: no usable ci-state reading, nothing written`);
    return;
  }
  const tokens = [];
  const unspelled = [];
  for (const run of Array.isArray(payload.runs) ? payload.runs : []) {
    const tok = ciToken(run);
    if (tok !== null) tokens.push(tok);
    else if (run?.runId !== null && run?.runId !== undefined) unspelled.push(`${run.workflowFile ?? "-"}#${run.runId}`);
  }
  for (const run of unspelled) ev.note(`#${pr} ci: run ${run} cannot be written as a ci= token, not recorded`);
  if (tokens.length === 0) {
    if (unspelled.length === 0) ev.note(`#${pr} ci: verdict ${verdict} binds no run, nothing to record`);
    return;
  }
  for (const tok of tokens) {
    if (prWords(ev.ledger, pr).includes(tok)) {
      ev.note(`#${pr} already ${tok}`);
      continue;
    }
    ev.token(pr, tok);
  }
}

// A second hold on a row that already answered one is the same word spelled
// the other way the tick reads, because `token` writes no word a row carries.
const HOLD_SPELLINGS = (pr) => [`conflict-hold:#${pr}`, `conflict-hold-#${pr}`];

function conflict(ev, pr) {
  const open = foldLedger(ev.ledger, new Set(), { lenient: true }).byPr.get(pr)?.conflictOpen === true;
  const words = prWords(ev.ledger, pr);
  const tok = HOLD_SPELLINGS(pr).find((t) => !words.includes(t));
  if (open || tok === undefined) {
    const why = open ? "an unresolved conflict hold" : "every spelling of a conflict hold the tick reads";
    writeAll(2, `${NAME}: conflict: PR #${pr}'s row already carries ${why} — nothing written\n`);
    if (ev.refused === null) ev.refused = 2;
    ev.note(`#${pr} conflict hold refused (row already holds)`);
    return;
  }
  ev.token(pr, tok);
}

function drain(ev, reason) {
  const r = node("closeout.mjs", ["begin", "--reason", reason]);
  ev.print(r.stdout);
  if (r.status === 0) {
    ev.note("drain begun");
  } else if (r.status === 4) {
    ev.needs += 1;
    ev.note("drain begun, a claim to hand-release");
  } else {
    ev.refuse("closeout begin", r);
  }
}

function undrain(ev, reason) {
  const r = node("closeout.mjs", ["reopen", "--reason", reason]);
  ev.print(r.stdout);
  if (r.status === 0) {
    ev.note("undrain reopened");
  } else {
    ev.refuse("closeout reopen", r);
  }
}

// ── member-died ─────────────────────────────────────────────────────────────

// fleet-tick's default `--no-transcript-after`: a member with no transcript
// whose first-seen stamp is older than this never started.
const NO_TRANSCRIPT_MS = NO_TRANSCRIPT_AFTER_DEFAULT * 60_000;

// The kind whose report settles a family — the KINDS entry naming that family
// — named in the refusal that finds one on disk.
export const reportKind = (family) => Object.keys(KINDS).find((k) => KINDS[k].family === family);

// This run's phase-0 receipt `session`, or null: the receipt phase0Gate()
// judges this run's against the controller record in heartbeat.json and that
// record's process, as fleet-tick judges it.
function runSession({ read, path }) {
  const { controller } = readState(statePath(NAME), NAME);
  return phase0Gate(read, { path, controllerAt: controller?.at, controller: controllerState(controller, NAME) }).session;
}

// The names in the session directory. A missing one reads as empty when the
// receipt named it, as the tick reads it, and refuses otherwise.
function sessionListing(session, receiptNamed) {
  try {
    return new Set(readdirSync(session));
  } catch (e) {
    if (e.code === "ENOENT" && receiptNamed) return new Set();
    return die(`member-died: cannot list the session directory ${session} (${e.code ?? e.message}) — nothing written`);
  }
}

// Settles a member the controller has confirmed dead, by the first marker
// that matches; see the header. The settle is a ledger write, so its
// refusal passes through to the exit as every other kind's does. Every other
// refusal is a die() before anything is written or ticked.
function memberDied(ev, member, receipt, flagSession) {
  const review = REVIEWER.exec(member);
  if (review !== null) die(`member-died ${member}: a review runner settles nothing; its death is review-failed ${review[1]} member:${member} — nothing written`);
  const m = parseMember(member);
  if (m === null) die(`member-died: '${member}' is not a ledger member — nothing written`);
  const before = settledOutcome(ev.ledger, member);
  if (before !== null) {
    ev.note(`${member}=${before} already settled`);
    return;
  }
  const report = ev.report(member);
  const kind = reportKind(m.family);
  if (report.state === "invalid") die(`member-died ${member}: its report ${report.path} is on disk and ${kind} cannot settle from it (${report.violation}): fix the report and run ${kind} ${member}, or settle ${member} by hand — nothing written`);
  if (report.state !== "absent") die(`member-died ${member}: its report ${report.path} is on disk; ${kind} ${member} settles it — nothing written`);
  // The session directory the tick reads: this run's receipt's `session`,
  // else `--session`. A `--session` the receipt's overrides is said, not
  // dropped in silence.
  const receiptSession = runSession(receipt);
  if (receiptSession !== null && flagSession !== null && resolve(flagSession) !== resolve(receiptSession)) {
    writeAll(2, `${NAME}: member-died ${member} reads ${receiptSession}, this run's phase-0 receipt's session, not --session ${flagSession}\n`);
  }
  const session = receiptSession ?? flagSession;
  if (session === null) die(`member-died ${member} needs the session directory: this run's phase-0 receipt names none, so pass --session <dir> — nothing written`);
  const listed = sessionListing(session, receiptSession !== null);
  const md = `${member}.md`;
  const jsonl = `${member}.jsonl`;
  if (listed.has(`${jsonl}.tombstone`)) return ev.settle(member, "killed");
  if (listed.has(md)) {
    if (m.family === "impl") die(`member-died ${member}: ${md} is in ${session} with no tombstone, and an implementer's yield is its own outcome: read agent://${member} and settle it by hand — nothing written`);
    return ev.settle(member, m.family === "merge-bot" ? "killed" : "failed");
  }
  if (listed.has(jsonl)) die(`member-died ${member}: ${member} has a transcript and no marker in ${session}, so it is running or parked; census it, kill it, then rerun — nothing written`);
  const heartbeat = statePath("fleet-event");
  const state = readState(heartbeat, "fleet-event");
  if (state.degraded) die(`member-died ${member}: ${heartbeat} ${state.degraded} — nothing written`);
  const stamp = state.seen[member];
  if (typeof stamp !== "number") die(`member-died ${member}: no transcript and no first-seen stamp in ${heartbeat}, so the tick never saw it live — nothing written`);
  const age = Date.now() - stamp;
  if (age <= NO_TRANSCRIPT_MS) die(`member-died ${member}: first seen ${Math.floor(age / 60_000)} min ago, not yet past the ${NO_TRANSCRIPT_MS / 60_000}-minute no-transcript bound — nothing written`);
  return ev.settle(member, "killed");
}

// ── main ────────────────────────────────────────────────────────────────────

function boundArg(F, name) {
  const v = F.arg(name);
  if (v === null) return null;
  if (!isDigits(v) || Number(v) < 1) die(`--${name} must be a whole number of at least 1, got '${v}'`);
  return v;
}

// The words of argv that are no flag or flag value.
function positionals() {
  const argv = process.argv.slice(2);
  const out = [];
  for (let i = 0; i < argv.length; i++) {
    if (argv[i].startsWith("--")) {
      if (FLAGS[argv[i].slice(2)] === "value") i++;
      continue;
    }
    out.push(argv[i]);
  }
  return out;
}

function main() {
  const F = defineFlags(die, { flags: FLAGS });
  F.sweep();
  const [kind, ...args] = positionals();
  if (!Object.hasOwn(KINDS, kind ?? "")) die(kind === undefined ? USAGE : `unknown kind '${kind}' — ${USAGE}`);
  const spec = KINDS[kind];
  if (args.length !== spec.args.length) die(`${kind} takes ${spec.args.join(" ") || "no arguments"} — ${USAGE}`);
  const inFlight = boundArg(F, "in-flight");
  const reason = F.arg("reason");
  if (kind === "drain" || kind === "undrain") {
    if (reason === null) die(`${kind} takes --reason "<reason>"`);
  } else if (reason !== null) {
    die(`--reason belongs to drain and undrain, not ${kind}`);
  }
  if (kind !== "member-died" && F.arg("session") !== null) die(`--session belongs to member-died, not ${kind}`);
  let pr = null;
  if (spec.family !== undefined) {
    const m = parseMember(args[0]);
    if (m === null || m.family !== spec.family) die(`${kind} takes a member of the ${spec.family} family, not '${args[0]}'`);
    // A report's handling comments on, relabels or reads the PR of its ticket on GitHub.
    if (kind === "impl-report" && isLocalTicket(m.number)) die(`${kind} ${args[0]}: ${LOCAL_UNSUPPORTED} — nothing written`);
  } else if (spec.pr) {
    const digits = args[0].replace(/^#/, "");
    if (!isDigits(digits) || Number(digits) < 1) die(`${kind}: '${args[0]}' is not a PR number`);
    pr = Number(digits);
  }

  let fleetDir;
  let scratch;
  let receipt;
  try {
    fleetDir = fleetFile(null);
    receipt = readRunReceipt();
    const { read } = receipt;
    const named = read.state === "ok" ? read.receipt.scratch : undefined;
    scratch = typeof named === "string" && named !== "" ? named : defaultScratch();
  } catch (e) {
    if (!(e instanceof FleetDirUnresolvable)) throw e;
    die(e.message);
  }
  const caps = tickCaps(fleetDir);
  if (caps.error) die(`${caps.error} — nothing written`);
  const tickArgs = ["--apply", ...(inFlight === null ? caps.args : ["--in-flight", inFlight]), ...(kind === "heartbeat" ? ["--fold-unchanged"] : [])];
  let labels;
  try {
    labels = readLabelMap();
  } catch (e) {
    if (!(e instanceof LabelMapUnreadable)) throw e;
    die(`${e.message} — nothing written`);
  }
  const ev = new Event({ fleetDir, scratch, labels, ledger: readLedger() });
  if (kind === "impl-report") implReport(ev, args[0]);
  else if (kind === "fix-report") fixReport(ev, args[0]);
  else if (kind === "finisher-report") finisherReport(ev, args[0]);
  else if (kind === "merge-bot-report") mergeBotReport(ev, args[0]);
  else if (kind === "review-result") reviewResult(ev, pr, args[1]);
  else if (kind === "review-failed") reviewFailed(ev, pr, args[1]);
  else if (kind === "ci") ci(ev, pr);
  else if (kind === "label-off") takeLabelOff(ev, pr);
  else if (kind === "retrigger") retrigger(ev, pr);
  else if (kind === "conflict") conflict(ev, pr);
  else if (kind === "drain") drain(ev, reason);
  else if (kind === "undrain") undrain(ev, reason);
  else if (kind === "member-died") memberDied(ev, args[0], receipt, F.arg("session"));

  writeAll(1, `${[...ev.lines, `event: ${kind}: ${ev.summary.join("; ") || "nothing to record"}`].join("\n")}\n`);
  if (ev.notReadOpen) {
    process.exitCode = 4;
    return;
  }
  const tick = spawnSync(process.execPath, [join(SCRIPTS, "fleet-tick.mjs"), ...tickArgs], { stdio: ["ignore", "inherit", "inherit"], env: gitEnv() });
  const tickExit = tick.error || tick.status === null ? 2 : tick.status;
  if (tick.error || tick.signal) writeAll(2, `${NAME}: fleet-tick.mjs did not finish (${how(tick)})\n`);
  process.exitCode = ev.refused ?? (tickExit !== 0 ? tickExit : ev.needs > 0 ? 4 : 0);
}

if (isCLI(import.meta.url)) main();
