// The run ledger's grammar: its sections on disk, a row's Exclusion and its
// PR, and its members. A member's token is `<member>` while it is live and
// `<member>=<outcome>` once settled. `ledger.mjs dispatch` writes the bare
// token and `ledger.mjs settle` rewrites it, so a reader derives every
// liveness count from the ledger file alone instead of from the controller's
// memory of what it dispatched.
//
// A module of its own, not a function inside ledger.mjs, because ledger.mjs is
// a CLI that parses argv and exits on import — and `fleet-tick.mjs`,
// `compute-board.mjs` and `shortlist.mjs` read this same grammar. A second
// copy of it in any of them would be two readings of one row, free to drift
// apart.
//
// Rows stay freeform text. Only a token whose name part is a member name is
// claimed as a member here; everything else a row carries (`class=routine`,
// `ports=`, `ci=`, `conflict-hold:#<pr>`, the
// `review=`/`reviewed=` pair, the `→ PR#M` arrow) is not a member. The
// review pair has a grammar of its own below, REVIEW and REVIEWED. A launch is
// written by `ledger.mjs review`, a result by `ledger.mjs review --result`,
// and `ledger.mjs row` checks a write against it before it lands.

import { TICKET_ID, isLocalTicket, ticketOf } from "./ticket-id.mjs";

// How an archive beside the ledger is named. `ledger.mjs rotate` files the
// ledger as `ledger.<stamp>.md`, the two run receipts, the phase-0 one as
// `phase0.<stamp>.json` and the end-of-run one as `closeout.<stamp>.json`,
// and the briefs directory as `briefs.<stamp>`, all under one stamp.
// `phase0.mjs` files a phase-0 receipt the rotation left behind the same
// way, so the format lives here once.
const RECEIPT_STEM = "phase0";
export const RECEIPT = `${RECEIPT_STEM}.json`;
// Where a previous run's receipt waits, beside the ledger, until the next run's
// rotation files it: `phase0.mjs` holds a receipt there at startup, and
// `closeout.mjs finish` sets the run's own there, so a run that ended cleanly
// leaves no receipt for the next run to resume.
export const RECEIPT_HELD = `${RECEIPT_STEM}.previous.json`;
export const archiveStamp = () => new Date().toISOString().replace(/\.\d{3}Z$/, "Z").replaceAll(":", "");
export const receiptArchiveName = (stamp) => `${RECEIPT_STEM}.${stamp}.json`;
const CLOSEOUT_STEM = "closeout";
export const CLOSEOUT_RECEIPT = `${CLOSEOUT_STEM}.json`;
export const closeoutArchiveName = (stamp) => `${CLOSEOUT_STEM}.${stamp}.json`;
// The directory dispatch-prompt.mjs renders a member's brief into, beside the
// ledger, archived by the same rotate under the same stamp: `briefs.<stamp>`.
export const BRIEFS = "briefs";
export const briefsArchiveName = (stamp) => `${BRIEFS}.${stamp}`;

// The fix-applier brief kinds that answer a review and so write a disposition
// record; a fix-applier of any other kind (red-check, conflict) writes none.
export const REVIEW_FIX_KINDS = new Set(["review", "dispositions-retry"]);

// The outcome vocabulary, verbatim from the spec. A word is matched exactly,
// except the three that carry a value, which match OUTCOME_PATTERNS below.
// `role` is the dispatch-prompt.mjs template a member of the family is
// rendered from, the one its brief's sidecar must name.
const ROW_KEY = new RegExp(`^#${TICKET_ID}$`);

const FAMILIES = {
  impl: { label: "impl-N", bound: "ticket", role: "implementer", outcomes: ["PR#M", "bailed", "released", "killed", "tier-mismatch", "blocked"] },
  "fix-pr": { label: "fix-pr-M", bound: "pr", role: "fix-applier", outcomes: ["applied:<head>", "no-op", "failed", "killed"] },
  "finisher-pr": { label: "finisher-pr-M", bound: "pr", role: "finisher", outcomes: ["labelled", "failed", "killed", "halted:<cause>"] },
  "merge-bot": { label: "merge-bot-n", bound: null, role: "merge-bot", outcomes: ["done", "killed"] },
};
// Every family parseMember can yield: MEMBER below is built from this list,
// so every family it matches has an entry here by construction.
export const MEMBER_FAMILIES = Object.freeze(Object.keys(FAMILIES));
// A finisher halt's causes: the finisher worked correctly and refused
// to label, which `failed` (it crashed or gave up) does not say. `stray` is a
// worktree commit past the pin that the branch's remote ref is not shown to
// carry: the ref lacks it or is absent, or the read could not tell. `unreadable`,
// `missing` and `absent` are duty 1's audit-read halts. `human` is a Ticketless
// PR whose diff is not inert: it merges only when the maintainer labels it.
export const HALT_CAUSES = ["live-editor", "rebase", "past-pin", "stray", "unreadable", "missing", "absent", "other", "human"];
const OUTCOME_PATTERNS = {
  "PR#M": /^PR#[1-9][0-9]*$/,
  "applied:<head>": /^applied:[0-9a-f]{7,40}$/i,
  "halted:<cause>": new RegExp(`^halted:(?:${HALT_CAUSES.join("|")})$`),
};

// A number with no leading zero, so `impl-0412` cannot be a second name for
// `impl-412`. A single trailing lowercase letter is a replacement's retry
// suffix (`impl-<N>-b` — member-record.mjs has -b, -c and -d observed);
// merge bots take none, because a replacement for a dead bot gets a new n.
// Attempts on one number order by it: no suffix first, then by letter.
const MEMBER = new RegExp(`^(${MEMBER_FAMILIES.join("|")})-(${TICKET_ID})(-[a-z])?$`);

/** `{name, family, number, retry, bound}` for a member name, else null.
 * `retry` is the suffix letter (`"b"` for `impl-412-b`), null for none.
 * `bound` is "ticket", "pr", or null for a merge bot, which works neither. */
export function parseMember(name) {
  const m = MEMBER.exec(name);
  // Only a ticket-bound member can work a local ticket: a PR number is digits.
  if (!m || (m[1] === "merge-bot" && m[3]) || (FAMILIES[m[1]].bound !== "ticket" && isLocalTicket(m[2]))) return null;
  return { name, family: m[1], number: ticketOf(m[2]), retry: m[3] ? m[3].slice(1) : null, bound: FAMILIES[m[1]].bound };
}

/**
 * One whitespace-delimited token: null when it is not a member token at all,
 * otherwise the member plus `outcome` (null while live) and `error` (null
 * unless the outcome is outside its family's vocabulary). A malformed outcome
 * is reported rather than dropped, so a reader can refuse the row instead of
 * counting the member live or gone on a guess.
 */
export function parseToken(token) {
  const eq = token.indexOf("=");
  const member = parseMember(eq === -1 ? token : token.slice(0, eq));
  if (!member) return null;
  if (eq === -1) return { ...member, outcome: null, error: null };
  const outcome = token.slice(eq + 1);
  const f = FAMILIES[member.family];
  const ok = f.outcomes.some((o) => (OUTCOME_PATTERNS[o] ? OUTCOME_PATTERNS[o].test(outcome) : o === outcome));
  return {
    ...member,
    outcome,
    error: ok ? null : `'${outcome}' is not an outcome of ${f.label} — expected ${f.outcomes.join(" | ")}`,
  };
}

/** Every member token in a row's text, in order. */
export function memberTokens(text) {
  return text.split(/\s+/).filter(Boolean).map(parseToken).filter(Boolean);
}

/** Whether `word` is a settled member token: one parseToken() reads with no
 * error and an outcome. */
function isSettledToken(word) {
  const t = parseToken(word);
  return t !== null && t.error === null && t.outcome !== null;
}

/** Every settled member token of a row's text, in the row's order, duplicates
 * kept: the tokens a rewrite of the row must carry (settledMemberRefusal). */
export function settledMemberTokens(text) {
  return text.split(/\s+/).filter(isSettledToken);
}

/** The dispatch-prompt.mjs role a member of `family` is rendered as. */
export function memberRole(family) {
  return FAMILIES[family].role;
}

// An omp session directory is identified STRICTLY by name — `<ISO>_<uuid>`,
// e.g. `2026-09-08T13-13-27-300Z_01a08126-…` — never by holding `.jsonl`
// files directly. That second test used to be a shortcut, and it fired one
// level too high on the real tree: `~/.omp/agent/sessions/-dev-fleet-plugin/`
// holds the project's MAIN-session transcripts as plain files SIBLING to the
// per-session directories, so a reader recursing from the encoded-cwd dir
// hit the `.jsonl` test there first, returned the whole project as "one
// session", stamped every row `session=-dev-fleet-plugin` instead of the
// `<ISO>_<uuid>` name the row key is built on, and booked the controller's
// own top-level transcripts as members. Name-only matching costs nothing a
// real fixture needs: every fixture in this repo already names its session
// dir in the real shape.
const OMP_SESSION_DIR_RE = /^\d{4}-\d{2}-\d{2}T[\d-]+Z_[0-9a-f-]+$/i;

// The one definition of the session-directory name rule, shared by the
// `## Dispatched` grammar's `session=` word, the readers that walk or resolve
// session directories, and the CLIs that take one explicit directory.
export function isOmpSessionDirName(name) {
  return OMP_SESSION_DIR_RE.test(name);
}

const HEAD = "[0-9a-f]{40}";
/** The one shape of a `head=` value: `dispatch` writes no other, since the entry pattern below reads no other. */
export const DISPATCHED_HEAD = new RegExp(`^${HEAD}$`);

// A `## Dispatched` entry is a member token, followed by `brief=<hash>` when
// `ledger.mjs dispatch` recorded the brief the member was dispatched with:
// the first 8 hex of the sha256 the brief's sidecar carries. A merge bot's
// entry then carries `queued=<pr>,<pr>…` — `queued=none` for an empty queue —
// the open `ready-to-merge` PRs `dispatch` read when it dispatched the bot,
// which its report is judged against at `settle --from-report`. An
// implementer's entry then carries `agent=<definition>`, the definition
// `dispatch` printed for it, which tier-check judges it against. The value
// becomes a file name under `agents/`, so it is held to `[a-z0-9]` words
// joined by `-`, the shape of a `tier=` value. A fix-applier's entry then
// carries `head=<sha>`, the full SHA origin's branch of its PR stood at when
// `dispatch` recorded it, which a `no-op` is judged against at
// `settle --from-report`; no other family's entry takes the word. An
// implementer's entry a rotation carried ends with `session=<name>`, the omp
// session directory the implementer ran in — its name alone, never a path,
// held to isOmpSessionDirName() — which the cockpit reads its transcript from
// once the next run's receipt names a session of its own. `settle` rewrites
// the token and keeps the words beside it.
const DISPATCHED_ENTRY = new RegExp(`^([^ ]*) brief=([0-9a-f]{8})(?: queued=(none|[1-9][0-9]*(?:,[1-9][0-9]*)*))?(?: agent=([a-z0-9]+(?:-[a-z0-9]+)*))?(?: head=(${HEAD}))?(?: session=([^ ]+))?$`);

/**
 * `{token, brief, queued, agent, head, session}` for one `## Dispatched`
 * entry: the member token, the brief's hash or null, the PR numbers of its
 * `queued=` word or null for an entry without one, the definition of its
 * `agent=` word or null for an entry without one, the SHA of its `head=` word
 * or null for an entry without one, and the session directory name of its
 * `session=` word or null for an entry without one. An entry that is not a
 * member token plus a well-formed `brief=` word, optionally followed by a
 * well-formed `queued=` word, a well-formed `agent=` word, a well-formed
 * `head=` word on a fix-applier's token and a well-formed `session=` word, is
 * returned whole as `token`, so a reader parsing it with parseToken() refuses
 * it exactly as it refuses any other entry this grammar cannot parse.
 */
export function parseDispatchedEntry(entry) {
  const m = DISPATCHED_ENTRY.exec(entry);
  const member = m === null ? null : parseToken(m[1]);
  if (member === null || (m[5] !== undefined && member.family !== "fix-pr") || (m[6] !== undefined && !isOmpSessionDirName(m[6]))) {
    return { token: entry, brief: null, queued: null, agent: null, head: null, session: null };
  }
  const queued = m[3] === undefined ? null : m[3] === "none" ? [] : m[3].split(",").map(Number);
  return { token: m[1], brief: m[2], queued, agent: m[4] ?? null, head: m[5] ?? null, session: m[6] ?? null };
}

/**
 * The `## Dispatched` entry for the fields parseDispatchedEntry() returns:
 * `token`, with `brief=<brief>` unless brief is null and, after it, `queued=…`
 * unless queued is null, `agent=<agent>` unless agent is null, `head=<head>`
 * unless head is null and `session=<session>` unless session is null. A field
 * left out is null.
 */
export function dispatchedEntry({ token, brief = null, queued = null, agent = null, head = null, session = null }) {
  if (brief === null) return token;
  let entry = `${token} brief=${brief}`;
  if (queued !== null) entry += ` queued=${queued.join(",") || "none"}`;
  if (agent !== null) entry += ` agent=${agent}`;
  if (head !== null) entry += ` head=${head}`;
  if (session !== null) entry += ` session=${session}`;
  return entry;
}

// `PR#<n>` as a word of a row's text, `PR #<n>` too.
const PR_MENTION = /\bPR\s*#(\d+)\b/;

/**
 * The PR a row's text is about, or null when it names none of its own — the
 * one reading of it every ledger reader keys PR state by. A row carrying an
 * `impl-` token, live, settled or malformed, is its first well-formed settled
 * `impl-<N>=PR#<M>` token's PR in row order, and no PR while it has none: a
 * `PR#` mention in its prose, an `→ PR#M` arrow included, never decides it,
 * wherever it sits. A row with no `impl-` token is its first `PR#<n>`
 * mention's. Falling back to the row's `#<n>` key is each caller's own.
 */
export function rowPr(text) {
  const impls = memberTokens(text).filter((t) => t.family === "impl");
  if (impls.length > 0) {
    const settled = impls.find((t) => t.error === null && t.outcome?.startsWith("PR#"));
    return settled ? Number(settled.outcome.slice("PR#".length)) : null;
  }
  const m = PR_MENTION.exec(text);
  return m ? Number(m[1]) : null;
}

// A row's key number and its PR: the PR every PR-bound token on the row
// speaks for. That PR is rowPr() above: on a row carrying an `impl-` token,
// its settled `impl-<N>=PR#<n>` token's PR, never a prose `PR#` mention; on
// any other row, its first `PR#<n>` mention. A row with none is keyed by the
// PR's own number when it is about a PR at all (a PR this run's implementers
// did not open) — ledger.mjs's memberRowIndex() fallback specifically, which
// gates on the member being PR-bound before it ever reaches this fallback.
// fleet-tick.mjs's deriveRun applies the same row-key fallback to every row's
// own bookkeeping unconditionally, signal or not; only memberRowIndex()'s
// caller already knows it holds a PR-bound member. Ticket and PR numbers share
// GitHub's one number space, so a ticket's key never names an open PR.
export function rowNums(text) {
  const key = text.split(/\s/)[0];
  const keyNum = ROW_KEY.test(key) ? ticketOf(key.slice(1)) : null;
  // A local ticket's key is never a PR number.
  return { keyNum, pr: rowPr(text) ?? (isLocalTicket(keyNum) ? null : keyNum) };
}

// A PR's review is not a member, so it carries its own pair of row tokens.
// The launch is `review=wf:<runId>` | `review=member:<name>`, settled dead as
// `…=failed`; the capture groups are the kind, the runId or runner name, and
// the `=failed` suffix. A launch's identity comes out of this one regex,
// `=failed` aside: a workflow's is its runId, a runner's is its name, the one
// hub member of that name. The first runner on PR <n> is `review-pr-<n>`,
// every later one the next letter the PR's rows do not carry yet (`-b`, `-c`,
// …). The
// result is `reviewed=<head>:<survived>/<refuted>/<unverified>:<run>`, `<run>`
// the name of the review's own run root under `<scratch>/pr<n>/` (`run-` and
// the eight characters `mktemp` chose), where its result file `review.json`
// sits.
export const REVIEW = /^review=(?<kind>wf|member):(?<name>[^=\s]+)(?<failed>=failed)?$/;
export const REVIEWED = /^reviewed=([0-9a-fA-F]{7,40}):(\d+)\/(\d+)\/(\d+):(run-[A-Za-z0-9]{8})$/;

// A PR's CI reading is one row token per run the CI selector's workflow files
// bound to the PR's head: `ci=<workflow file>:<event>:<run id>:<attempt>:<conclusion>`,
// the file as its basename (`test.yml`), the event as the run list names it
// (`pull_request`, `push`, …), the conclusion `-` while the run is in
// progress. A row carries several, one per file and event, and a rerun
// writes a new token beside the old. ciToken() builds the one spelling the
// watcher writes; CI_TOKEN reads it back, its groups named for the fields.
export const CI_TOKEN = /^ci=(?<file>[^\s:]+):(?<event>[A-Za-z0-9_-]+):(?<run>\d+):(?<attempt>\d+):(?<conclusion>[A-Za-z0-9_-]+)$/;

/**
 * The row token of one run of ci-state.mjs's `runs[]`, or null when the entry
 * binds none (no run id) or a field cannot be written as the token's word.
 * An unfinished run's conclusion (`""` or null) and a run with no event read
 * as `-`.
 */
export function ciToken(run) {
  const word = (value) => (value === null || value === undefined || value === "" ? "-" : String(value));
  const tok = `ci=${word(run?.workflowFile)}:${word(run?.event)}:${word(run?.runId)}:${word(run?.attempt)}:${word(run?.conclusion)}`;
  return run?.workflowFile && run?.runId !== null && run?.runId !== undefined && CI_TOKEN.test(tok) ? tok : null;
}

// The stream a row belongs to: its PR, else its key.
const streamId = (text) => rowNums(text).pr ?? text.split(/\s/)[0];

// Every PR's token stream: every row that maps to it under rowNums(), in
// ledger row order, its tokens run end to end — the order fleet-tick.mjs's
// fold reads a PR's review record in. A row naming no PR and keyed by no
// number is a stream of its own, under its key.
function streams(rows) {
  const out = new Map();
  for (const text of rows) {
    const id = streamId(text);
    if (!out.has(id)) out.set(id, []);
    out.get(id).push(...text.split(/\s+/).filter(Boolean));
  }
  return out;
}

/** Every token of PR `pr`'s stream, in ledger row order: the tokens firstReview() reads. */
export const prTokens = (rows, pr) => streams(rows).get(pr) ?? [];

// The verdict `ledger.mjs dispositions` derives from a review fix-applier's
// disposition record: `dispositions-ok=fix-pr-<M>[-x]:<run>`,
// `dispositions-mismatch=…`, `dispositions-escalate=…` (a critical or
// important deferral, or a second mismatch on one review, that the
// maintainer answers) or `dispositions-unchecked=…` (no rule broke, but where
// a deferral was filed could not be read), `<run>` the run of the review the
// record answers, as its `reviewed=` names it. `ledger.mjs dispatch` refuses a
// finisher on anything but an ok. A mismatch returns the PR to fixDue for one
// retry. An escalate clears one of two ways: the maintainer's escalation
// answers, recorded through `ledger.mjs dispositions`, replace an escalate over
// a deferral outside the PR's diff with the verdict they give, and a second
// mismatch on one review clears only when a new review of the PR counts again
// from none. An unchecked is answered by running the verb again, so the tick
// offers no fix-applier for it. A token outside this shape is no verdict at
// all, which the gate reads as unchecked: fail closed.
export function dispositionsToken(tok) {
  const m = /^dispositions-(ok|mismatch|escalate|unchecked)=([^:\s]+):(run-[A-Za-z0-9]{8})$/i.exec(tok);
  if (!m) return null;
  const member = parseMember(m[2]);
  if (member === null || member.family !== "fix-pr") return null;
  return { verdict: m[1].toLowerCase(), member, run: m[3] };
}

// The maintainer's answer to one finding a fix-applier's record escalated, as
// `ledger.mjs dispositions` writes it onto the PR's row with `--uphold` or
// `--send-back`, and the only writer:
// `escalation-answer=<run>:<bucket>[<index>]:upheld` (the deferral stands) or
// `…:sent-back` (the finding is applied in this PR). `<run>` is the run of the
// review whose escalation it answers, as its `reviewed=` names it, and
// `<bucket>[<index>]` the finding's address as the check prints it. It is no
// dispositions verdict and no member, so neither dispositionsToken() nor
// parseToken() claims it, and a token outside this shape answers nothing.
const ESCALATION_ANSWER = /^escalation-answer=(run-[A-Za-z0-9]{8}):(survived|unverified|refuted)\[(0|[1-9][0-9]*)\]:(upheld|sent-back)$/;
export function escalationAnswerToken(tok) {
  const m = typeof tok === "string" ? ESCALATION_ANSWER.exec(tok) : null;
  return m === null ? null : { run: m[1], bucket: m[2], index: Number(m[3]), answer: m[4] };
}

/**
 * The answers `tokens` (prTokens()) carry for review `run`: a Map from a
 * finding's address, `<bucket>[<index>]`, to `upheld` or `sent-back`. An answer
 * recorded against another run counts for nothing, so a new review starts
 * from none. A finding carrying both answers reads as sent back — the stricter
 * reading, as currentDispositions() reads one fix-applier's two verdicts.
 */
export function escalationAnswers(tokens, run) {
  const answers = new Map();
  for (const tok of tokens) {
    const a = escalationAnswerToken(tok);
    if (a === null || a.run !== run) continue;
    const address = `${a.bucket}[${a.index}]`;
    if (answers.get(address) !== "sent-back") answers.set(address, a.answer);
  }
  return answers;
}

/**
 * A PR's first review, read off its `tokens` (prTokens()): walking its
 * `reviewed=` tokens in ledger order, the first that counted no survived and
 * no unverified finding, or that a fix-applier answered — a `dispositions-*`
 * verdict anywhere on the stream names its run. A review with findings no
 * fix-applier answered was superseded, and is skipped; a failed review wrote
 * no `reviewed=`, and is no review. `answered` names runs answered on top of
 * the ledger's: `ledger.mjs dispositions` passes the run of the record it is
 * judging, whose verdict is not written yet. `{head, survived, refuted,
 * unverified, run}`, or null when no review qualifies.
 */
export function firstReview(tokens, answered = []) {
  const runs = new Set(answered);
  for (const tok of tokens) {
    const d = dispositionsToken(tok);
    if (d !== null) runs.add(d.run);
  }
  for (const tok of tokens) {
    const m = REVIEWED.exec(tok);
    if (m === null) continue;
    const review = { head: m[1].toLowerCase(), survived: Number(m[2]), refuted: Number(m[3]), unverified: Number(m[4]), run: m[5] };
    if ((review.survived === 0 && review.unverified === 0) || runs.has(review.run)) return review;
  }
  return null;
}

const isOpen = (launch) => !launch.failed && !launch.answered;

// One stream's review record, read in order. A `reviewed=` answers the
// nearest earlier launch that is neither answered yet nor settled `=failed`;
// one with no such launch is `unpaired`. A launch is open while unanswered
// and not failed: `crowded` holds each launch that appeared while an earlier
// one was open, with that open one; `repeated` each launch whose identity an
// earlier launch already took. A token outside REVIEW/REVIEWED is
// `unparseable` and plays no part in the pairing.
function readReviews(tokens) {
  const launches = [];
  const out = { unpaired: [], repeated: [], crowded: [], unparseable: [] };
  for (const tok of tokens) {
    if (tok.startsWith("review=")) {
      const m = REVIEW.exec(tok);
      if (!m) {
        out.unparseable.push(tok);
        continue;
      }
      const { kind, name, failed } = m.groups;
      const launch = { id: `review=${kind}:${name}`, kind, name, failed: failed !== undefined, answered: false };
      if (launches.some((l) => l.id === launch.id)) out.repeated.push(launch.id);
      const open = launches.find(isOpen);
      if (open) out.crowded.push({ id: launch.id, open: open.id });
      launches.push(launch);
    } else if (tok.startsWith("reviewed=")) {
      if (!REVIEWED.test(tok)) {
        out.unparseable.push(tok);
        continue;
      }
      const answers = launches.findLast(isOpen);
      if (answers) answers.answered = true;
      else out.unpaired.push(tok);
    }
  }
  out.launches = launches;
  out.open = launches.filter(isOpen).map((l) => l.id);
  return out;
}

// The entries of `after` that `before` does not account for, counting
// duplicates: what a write added.
export function added(before, after) {
  const left = new Map();
  for (const x of before) left.set(x, (left.get(x) ?? 0) + 1);
  return after.filter((x) => {
    const n = left.get(x) ?? 0;
    if (n === 0) return true;
    left.set(x, n - 1);
    return false;
  });
}

// The runner name a new launch on PR <pr> takes: `review-pr-<pr>`, else the
// first letter from `b` that no runner launch on the PR's rows already uses —
// `=failed` or not — and no name in `retired` holds, the names an earlier run
// of this omp session launched. null for a stream keyed by no PR number, or
// with every letter taken.
function nextReviewer(launches, pr, retired) {
  if (typeof pr !== "number") return null;
  const used = new Set([...launches.filter((l) => l.kind !== "wf").map((l) => l.name), ...retired]);
  const base = `review-pr-${pr}`;
  if (!used.has(base)) return base;
  for (let c = "b".charCodeAt(0); c <= "z".charCodeAt(0); c++) {
    const name = `${base}-${String.fromCharCode(c)}`;
    if (!used.has(name)) return name;
  }
  return null;
}

/** The runner name the next launch on PR `pr` takes, read off a ledger's
 * `rows` and its `## Retired` names: nextReviewer() over the PR's stream.
 * null with every letter taken. */
export function nextReviewerName(rows, pr, retired = []) {
  return nextReviewer(readReviews(streams(rows).get(pr) ?? []).launches, pr, retired);
}

const OPEN_WAYS_OUT = "wait for its reviewed=, or, once Member-killed confirms its runner dead, settle it =failed in the same `ledger.mjs review` call as the new launch";

/** Whether a word of a row is a review token — `review=…` or `reviewed=…`,
 * parseable or not. `ledger.mjs review` writes these and nothing else: a
 * launch from its arguments, a `reviewed=` only from a result file. */
export const isReviewToken = (word) => word.startsWith("review=") || word.startsWith("reviewed=");

/**
 * The first review token `line` carries that `oldLine` (null for a new row)
 * does not, duplicates counted, else undefined. `ledger.mjs row` writes none
 * of its own — `ledger.mjs review` puts each on the PR's row, in write order —
 * so a review token a row already holds is carried, never re-judged.
 */
export function addedReviewToken(oldLine, line) {
  const words = (text) => (text === null ? [] : text.split(/\s+/).filter(isReviewToken));
  return added(words(oldLine), words(line))[0];
}

// A Gate verdict is a ledger token a dispatch gate reads: a dispositions
// verdict, an Escalation answer or a `reviewed=`. A dispositions verdict and
// an answer are written only by `ledger.mjs dispositions`, which derives them
// from their evidence; the one input an argument supplies there is the
// maintainer's answer to an escalate, as `--uphold`/`--send-back` flags. A
// `reviewed=` is written by `ledger.mjs review <pr> --result <path>`, which
// derives it from the review result file; `fleet-event.mjs review-result`
// calls it.

/** Whether `word` begins like a dispositions verdict or an Escalation answer,
 * parseable or not: the words `ledger.mjs token` refuses. The dispositions
 * prefixes are matched case-insensitively, as dispositionsToken() parses them. */
export const isDispositionsWord = (word) => /^dispositions-(?:ok|mismatch|escalate|unchecked)=/i.test(word) || word.startsWith("escalation-answer=");

/** Whether `word` is a Gate verdict: one dispositionsToken(),
 * escalationAnswerToken() or REVIEWED parses. */
export const isGateVerdict = (word) => dispositionsToken(word) !== null || escalationAnswerToken(word) !== null || REVIEWED.test(word);

// A word shaped like a Gate verdict that none of the three parses.
const malformedGateWord = (word) => (isDispositionsWord(word) || word.startsWith("reviewed=")) && !isGateVerdict(word);

/** The command that writes the Gate verdict `word` is shaped like, for a
 * refusal to name. */
export function gateVerdictWriter(word) {
  if (word.startsWith("reviewed=")) return "`fleet-event.mjs review-result <pr> <path>`";
  if (word.startsWith("escalation-answer=")) return "`ledger.mjs dispositions <member> --scratch <scratch> --uphold '<list>' --send-back '<list>'`";
  const member = dispositionsToken(word)?.member.name ?? "<member>";
  return `\`ledger.mjs dispositions ${member} --scratch <scratch>\``;
}

/**
 * Why `ledger.mjs row` must not write `line` over `oldLine` (null for a new
 * row), or null when it may: the row's Gate verdicts, in row order, must
 * equal the rewrite's. That refuses adding, changing, dropping or reordering
 * one, and a whole-row wipe of a row that holds one. A row holding a Gate
 * verdict keeps its PR, as rowNums() reads it: a rewrite that carries every
 * verdict but maps the row to another PR moves them off their own PR's
 * stream, so it is refused too. A verdict-shaped word no grammar parses is
 * held to the one-way half: adding one is refused, dropping one is allowed,
 * so a runless `reviewed=` and a legacy head-named verdict can still be
 * cleaned off a row.
 */
export function gateVerdictRefusal(oldLine, line) {
  const words = (text) => (text === null ? [] : text.split(/\s+/).filter(Boolean));
  const [was, now] = [words(oldLine), words(line)];
  const [before, after] = [was.filter(isGateVerdict), now.filter(isGateVerdict)];
  const carried = "a rewrite carries every Gate verdict exactly as the row holds it";
  const badWord = added(was.filter(malformedGateWord), now.filter(malformedGateWord))[0];
  if (badWord !== undefined) {
    return `adds '${badWord}', a word shaped like a Gate verdict that no grammar parses — ${carried}; ${gateVerdictWriter(badWord)} writes the verdict`;
  }
  if (before.length === after.length && before.every((w, i) => w === after[i])) {
    if (before.length === 0) return null;
    const [from, to] = [rowNums(oldLine).pr, rowNums(line).pr];
    if (from === to) return null;
    const name = (pr) => (pr === null ? "no PR" : `PR #${pr}`);
    return `moves its Gate verdicts from ${name(from)} to ${name(to)} — ${carried}, on the PR it maps to`;
  }
  const gained = added(before, after)[0];
  if (gained !== undefined) {
    return `adds or changes Gate verdict '${gained}' — ${carried}; ${gateVerdictWriter(gained)} writes it`;
  }
  const lost = added(after, before)[0];
  if (lost !== undefined) {
    return `drops Gate verdict '${lost}' — ${carried}; ${gateVerdictWriter(lost)} writes it again`;
  }
  return `reorders its Gate verdicts — ${carried}`;
}

/**
 * Why `ledger.mjs row` must not write `line` over `oldLine` (null for a new
 * row), or null when it may: every settled member token the row holds — a
 * token parseToken() reads with no error and an outcome — must be on the
 * rewrite as the row holds it, duplicates counted. A token whose outcome
 * changed is a dropped one, since its old text is gone. The reason names the
 * first dropped token, in the row's order. A live member token may come or go,
 * and a malformed one may be dropped (adding one is refused by the caller's
 * own malformed-token check), so a row can still be repaired.
 */
export function settledMemberRefusal(oldLine, line) {
  const lost = added(settledMemberTokens(line ?? ""), settledMemberTokens(oldLine ?? ""))[0];
  if (lost === undefined) return null;
  return `drops settled member token '${lost}' — a rewrite must carry every settled member token as the row holds it; `
    + "pass the complete reconstructed line, use `ledger.mjs token` to add a non-member token, and `ledger.mjs read` to look a row up";
}

// Every row key a ledger's rows map to each PR number under rowNums(), in
// ledger order.
function prRowKeys(rows) {
  const out = new Map();
  for (const text of rows) {
    const { pr } = rowNums(text);
    if (pr === null) continue;
    if (!out.has(pr)) out.set(pr, []);
    out.get(pr).push(text.split(/\s/)[0]);
  }
  return out;
}

/**
 * `{pr, row}` for the first PR that maps to more than one row in `after` and
 * did not in `before` — `row` the key of the PR's row as `before` holds it,
 * else (`before` held no row for that PR) the first key `after` maps it to —
 * else null. Added only: a split already on the ledger never blocks a write.
 */
export function newSplitRow(before, after) {
  const was = prRowKeys(before);
  for (const [pr, keys] of prRowKeys(after)) {
    const held = was.get(pr) ?? [];
    if (keys.length > 1 && held.length <= 1) return { pr, row: held[0] ?? keys[0] };
  }
  return null;
}

/** The refusal clause for a `newSplitRow` result, shared by every writer that refuses one. */
export function splitRowClause({ pr, row }) {
  return `PR #${pr} would map to more than one row — its PR's row is ${row}`;
}

/**
 * Why `ledger.mjs row` or `ledger.mjs review` must not write `line` over
 * `oldLine` (null for a new row), `before` and `after` the ledger's rows on
 * either side of the write, `retired` the ledger's `## Retired` names —
 * or null when it may. Only a violation the write ADDS is a reason: each
 * rule's offending entries are listed before the write and after it, and the
 * after list must hold nothing the before list lacks, duplicates counted. Where
 * an entry sits plays no part, since `row` rewrites the whole line, so a bad
 * token already on the ledger and carried forward or moved never blocks a
 * write. Entries are token texts, except a launch's, which is its identity
 * with `=failed` aside, so settling a launch in place adds nothing. The rules:
 * - unique members: a member name appears at most once on the line, whatever
 *   its outcome;
 * - unparseable review tokens: a `review=`/`reviewed=` matches REVIEW/REVIEWED;
 * - paired results: every `reviewed=` answers a launch (readReviews above);
 * - unique launches: a launch identity — a workflow's runId, a runner's name —
 *   appears at most once in its PR's stream;
 * - unretired runners: no launch takes a runner name `retired` holds, which an
 *   earlier run of this omp session launched;
 * - one open launch per PR: no launch appears while an earlier one is open;
 * - an open launch is never removed: every launch open before the write is in
 *   its PR's stream after it, `=failed` allowed, on any of the PR's rows.
 */
export function rowWriteRefusal(before, after, oldLine, line, retired = []) {
  const names = (text) => (text === null ? [] : memberTokens(text).map((t) => t.name));
  const dupes = (list) => list.filter((n, i) => list.indexOf(n) !== i);
  const member = added(dupes(names(oldLine)), dupes(names(line)))[0];
  if (member !== undefined) {
    return `member '${member}' appears more than once on this line — unique members: one token per member, live or settled`;
  }
  const was = streams(before);
  const now = streams(after);
  const where = (id) => (typeof id === "number" ? `PR #${id}` : `row ${id}`);
  const read = (map, id) => readReviews(map.get(id) ?? []);
  for (const [id, tokens] of now) {
    const a = readReviews(tokens);
    const b = read(was, id);
    const bad = added(b.unparseable, a.unparseable)[0];
    if (bad !== undefined) {
      return `'${bad}' on ${where(id)} is not review=wf:<runId> | member:<name> (optionally =failed) `
        + "or reviewed=<head>:<survived>/<refuted>/<unverified>:<run> — unparseable review token";
    }
    const unpaired = added(b.unpaired, a.unpaired)[0];
    if (unpaired !== undefined) {
      return `'${unpaired}' on ${where(id)} answers no open launch — paired results: every reviewed= follows a review= `
        + "launch that no earlier reviewed= answered and that is not settled =failed; write a reviewed= only off a review result file";
    }
    const repeated = added(b.repeated, a.repeated)[0];
    if (repeated !== undefined) {
      const next = nextReviewer(a.launches, id, retired);
      return `launch '${repeated}' is already on ${where(id)}'s rows — unique launches: every launch takes an identity the PR has not used`
        + (next === null ? "" : `; the next free reviewer name is ${next}`);
    }
    const reused = a.launches.find((l) => l.kind !== "wf" && retired.includes(l.name) && !b.launches.some((o) => o.id === l.id));
    if (reused !== undefined) {
      const next = nextReviewer(a.launches, id, retired);
      return `launch '${reused.id}' on ${where(id)} names a runner an earlier run of this session already used — unretired runners: omp would answer it with \`${reused.name}-2\``
        + (next === null ? "" : `; the next free reviewer name is ${next}`);
    }
    const crowded = added(b.crowded.map((c) => c.id), a.crowded.map((c) => c.id))[0];
    if (crowded !== undefined) {
      const { open } = a.crowded.find((c) => c.id === crowded);
      // The stream names the later launch as the crowded one, but the write may
      // have added the earlier one — then the new launch is the offender and
      // the open one is the launch the ledger already held.
      const fresh = added(b.launches.map((l) => l.id), a.launches.map((l) => l.id));
      const [offender, holder] = fresh.includes(open) && !fresh.includes(crowded) ? [open, crowded] : [crowded, open];
      return `launch '${offender}' on ${where(id)} while launch '${holder}' is open — one open launch per PR: ${OPEN_WAYS_OUT}`;
    }
  }
  for (const [id, tokens] of was) {
    const kept = new Set(read(now, id).launches.map((l) => l.id));
    const dropped = readReviews(tokens).open.find((l) => !kept.has(l));
    if (dropped !== undefined) {
      return `this write removes open launch '${dropped}' from ${where(id)}'s rows — an open launch is never removed, `
        + `only settled =failed where it stands: ${OPEN_WAYS_OUT}`;
    }
  }
  return null;
}

/**
 * The name of every member the ledger holds settled: a settled copy in
 * `## Dispatched` or on a row settles it, except that a PR-bound member's
 * settled copy counts only on its own PR's row. Malformed tokens are the
 * caller's to have refused: one here is read as nothing.
 */
export function settledOnLedger(rows, dispatched) {
  const settled = new Set();
  for (const e of dispatched) {
    if (isSettledToken(e)) settled.add(parseToken(e).name);
  }
  for (const text of rows) {
    const { pr } = rowNums(text);
    for (const t of memberTokens(text)) {
      if (t.error === null && t.outcome !== null && (t.bound !== "pr" || t.number === pr)) settled.add(t.name);
    }
  }
  return settled;
}

/**
 * What a ledger still holds live, and what must travel with it. `tokens` is
 * every unsettled member token and every open review launch, once each, in
 * ledger order, as `{name, token, row}` — the member or runner name (a
 * workflow launch's runId), the token as written, and the key of the first
 * row carrying it, null for a member `## Dispatched` alone names. `rows` is
 * the indices of every row of a stream — the rows one PR's record spans, or
 * a row's own key when it names none — in which any row carries one of those
 * tokens: a stream's rows are read together, so a live row carried without
 * its siblings would lose the PR's review record and the settled copies that
 * keep a bare token from reading live again. `dispatched` is every
 * `## Dispatched` entry whose member is unsettled, plus every settled entry
 * naming a member a kept row carries, for the same reason. A member is
 * settled as settledOnLedger() reads it — the reading
 * fleet-tick.mjs folds liveness by, so nothing that fold calls live is left
 * out. A launch is open while unanswered and not `=failed`, paired across its
 * PR's rows as `rowWriteRefusal` pairs them. Malformed tokens are the caller's
 * to have refused: one here is read as nothing.
 */
export function liveOnLedger(rows, dispatched) {
  const settled = settledOnLedger(rows, dispatched);
  const live = (t) => t !== null && t.error === null && t.outcome === null && !settled.has(t.name);
  const open = new Map();
  for (const [id, tokens] of streams(rows)) {
    const r = readReviews(tokens);
    open.set(id, r.launches.filter((l) => r.open.includes(l.id)));
  }
  const out = { rows: [], dispatched: [], tokens: [] };
  const seen = new Set();
  const add = (name, token, row) => {
    if (seen.has(token)) return;
    seen.add(token);
    out.tokens.push({ name, token, row });
  };
  const streamOf = rows.map(streamId);
  const liveStreams = new Set();
  rows.forEach((text, i) => {
    const key = text.split(/\s/)[0];
    const words = text.split(/\s+/).filter(Boolean);
    const members = memberTokens(text).filter(live);
    const launches = (open.get(streamOf[i]) ?? []).filter((l) => words.includes(l.id));
    if (members.length === 0 && launches.length === 0) return;
    liveStreams.add(streamOf[i]);
    for (const t of members) add(t.name, t.name, key);
    for (const l of launches) add(l.name, l.id, key);
  });
  const carried = new Set();
  rows.forEach((text, i) => {
    if (!liveStreams.has(streamOf[i])) return;
    out.rows.push(i);
    for (const t of memberTokens(text)) if (t.error === null) carried.add(t.name);
  });
  for (const e of dispatched) {
    const t = parseToken(e);
    if (t === null || t.error !== null) continue;
    if (live(t)) {
      out.dispatched.push(e);
      add(t.name, t.name, null);
    } else if (carried.has(t.name)) {
      out.dispatched.push(e);
    }
  }
  return out;
}

// A reviewer's runner name: `review-pr-<n>` for a PR's first, `-b`, `-c`, …
// for each later one. The only runner names the grammar knows, so the only
// ones a rotate retires; a launch under any other name retires nothing. The
// first group is the PR number the name is bound to.
export const REVIEWER = /^review-pr-([1-9][0-9]*)(-[b-z])?$/;

/** Whether `name` is one a `## Retired` line may hold: a member's name or a
 * reviewer's, bare. */
export const isRetirable = (name) => parseMember(name) !== null || REVIEWER.test(name);

/** The name a `## Retired` line retires, read the one way every reader reads
 * the section: the line's text before its first `=` — the whole line when it
 * has none — whatever outcome follows it, so a name written with an outcome
 * stays taken. Null when that name is not retirable: the line names no
 * member or reviewer and is malformed, and read as no name it would release
 * the name it was meant to hold, so `dispatch`, `review`, the tick and
 * `review-failed` refuse it and `rotate` skips it aloud; `token` reads the
 * names and leaves a malformed line to them. */
export function retiredName(line) {
  const eq = line.indexOf("=");
  const name = eq === -1 ? line : line.slice(0, eq);
  return isRetirable(name) ? name : null;
}

/** `## Retired` lines read through retiredName(): `names`, the names they
 * retire in line order, and `malformed`, the lines that name none. */
export function readRetired(lines) {
  const names = [];
  const malformed = [];
  for (const line of lines) {
    const name = retiredName(line);
    if (name === null) malformed.push(line);
    else names.push(name);
  }
  return { names, malformed };
}

// The reviewer runner names a row's `review=member:<name>` launches took,
// `=failed` or answered or open. A workflow launch is named by its runId,
// which no hub member holds.
function launchedRunners(text) {
  const out = [];
  for (const word of text.split(/\s+/)) {
    const m = REVIEW.exec(word);
    if (m !== null && m.groups.kind !== "wf" && REVIEWER.test(m.groups.name)) out.push(m.groups.name);
  }
  return out;
}

/**
 * The reviewer runner names every row's `review=member:<name>=failed` launch
 * settled dead, once each, in row order: the launches whose review run root
 * nothing is left to write to. A workflow launch is named by its runId, which
 * no runner name matches, and a launch that is open or answered is not here.
 */
export function failedReviewLaunches(rows) {
  const out = [];
  for (const text of rows) {
    for (const word of text.split(/\s+/)) {
      const m = REVIEW.exec(word);
      if (m !== null && m.groups.failed !== undefined && m.groups.kind === "member" && REVIEWER.test(m.groups.name) && !out.includes(m.groups.name)) out.push(m.groups.name);
    }
  }
  return out;
}

/**
 * The names an `ancestor` rotate retires: every member the archive settled —
 * in `## Dispatched` or on any row, the same two places `ledger.mjs dispatch`
 * refuses a repeat from within a run — and every reviewer runner a row
 * launched, that `liveOnLedger` does not carry, plus every name the archive's
 * own `## Retired` already held (`retired`, the names the caller read off its
 * lines with retiredName()), once each: the `## Retired` names first, then the
 * `## Dispatched` entries' in order, then the rows' in the order given, a
 * row's member tokens before the reviewer runners it launched. A retired
 * name stays taken for the rest of the omp session: the process that ran
 * the member still holds a peer under it, and omp answers a second task of
 * that name with `<name>-2` while `hub send <name>` keeps reaching the
 * first. `carried` is `{rows, dispatched}`, the texts of the rows and the
 * `## Dispatched` entries the new ledger carries (`liveOnLedger`'s picks); a
 * name it carries, live or as a settled copy, is on the new ledger already
 * and is not listed twice.
 * `dispatched` is every entry the archive held, well-formed or not, and a row
 * is read whether or not it parsed. A token with an outcome is a name this
 * session used, so it is retired whether or not its outcome is one of its
 * family's: the name on `impl-5=bogus` is retired, though the line is not
 * carried, and so is the name on `impl-5=`, whose outcome is empty — an empty
 * outcome is an outcome, not the absence of one. An unsettled member token —
 * a bare name, no outcome — retires nothing: only a name known gone is
 * retired, and a line whose name does not parse names no member.
 */
export function retiredOnLedger(rows, dispatched, retired, carried) {
  const seen = new Set();
  for (const e of carried.dispatched) seen.add(parseToken(e).name);
  for (const text of carried.rows) {
    for (const t of memberTokens(text)) if (t.error === null) seen.add(t.name);
    for (const name of launchedRunners(text)) seen.add(name);
  }
  const out = [];
  const add = (name) => {
    if (seen.has(name)) return;
    seen.add(name);
    out.push(name);
  };
  for (const name of retired) add(name);
  for (const e of dispatched) {
    const t = parseToken(e);
    if (t !== null && t.outcome !== null) add(t.name);
  }
  for (const text of rows) {
    for (const t of memberTokens(text)) if (t.outcome !== null) add(t.name);
    for (const name of launchedRunners(text)) add(name);
  }
  return out;
}

/**
 * The names a `dead` rotate retires: each of `stems`, a session directory's
 * transcript stems, that is a member's name or a reviewer runner's, bar an
 * unfinished member's. A member is unfinished when `rows` or `dispatched`, the
 * ledger's lines as written, parseable or not, hold its name bare and give it
 * an outcome nowhere: omp may continue its interrupted turn after a restart.
 */
export function retiredOnTranscripts(stems, rows, dispatched) {
  const tokens = [...rows, ...dispatched].flatMap(memberTokens);
  const settled = new Set(tokens.filter((t) => t.outcome !== null).map((t) => t.name));
  const unfinished = new Set(tokens.map((t) => t.name).filter((name) => !settled.has(name)));
  return stems.filter((name) => isRetirable(name) && !unfinished.has(name));
}

// A ticket row is `#N <text>`; it is an Exclusion when `excluded` is the
// text's first word — `impl-N · … excluded …` is a row about something else.
// `#N excluded · behind-pr:#M` / `behind-issue:#M`: `#M` is an issue or PR
// number, or the branch name recorded before that PR existed.
const EXCLUDED_ROW = new RegExp(`^#${TICKET_ID}[ \\t]+excluded(?=[ \\t]|$)([\\s\\S]*)$`);
const PREMISE = /\bbehind-(pr|issue):#?([^\s,;]+)/g;

/** The `{kind, target}` premises an Exclusion row names, in row order and
 * possibly none, or null for any other row. */
export function premisesOf(row) {
  const m = EXCLUDED_ROW.exec(row);
  if (!m) return null;
  return [...m[1].matchAll(PREMISE)].map(([, kind, target]) => ({ kind, target }));
}

/** The prefix of the `outcome.reason` of a Pull that ended on an Exclusion. pull.mjs writes it on every path that
 * ends a Pull on an Exclusion naming a premise; a row naming no premise leaves the row's own text as the reason,
 * which carries the prefix only when the row does — that Exclusion never lifts, so neither reader takes its head
 * again whatever the reason says. The fleet tick and `pull.mjs next` read it to tell such a Pull from one that ended
 * for good: taken, relabelled, closed or released. */
export const EXCLUDED_REASON = "excluded ·";

/** Whether a Pull's `outcome.reason` says it ended on an Exclusion. */
const exclusionEnded = (reason) => typeof reason === "string" && reason.startsWith(EXCLUDED_REASON);

/** Whether a Pull record ended for good: released (a router-era record's status, which nothing writes now), or left
 * for any reason but an Exclusion. The fleet tick's pullOf and `pull.mjs next` both read a Pull's end through it, so
 * the two cannot disagree. */
export const pullEnded = (record) => record.status === "released" || (record.status === "left" && !exclusionEnded(record.outcome?.reason));

export const ROWS = "## Rows";
export const DISPATCHED = "## Dispatched";
export const ROUTED = "## Routed";
export const FILED = "## Filed";
export const RULED = "## Ruled";
export const DRAIN = "## Drain";
export const RETIRED = "## Retired";

// What a section header looks like on disk, defined once because a second
// copy drifts: ledger.mjs slices sections with it, and sets its readability
// flag from it. Anchored to a real line start (or string start), not
// a bare substring search — otherwise an escaped entry that merely CONTAINS
// the text "## Filed" (never a physical line, just a run of characters inside
// a one-line entry) is found by indexOf() before the genuine header and the
// whole section is sliced from the wrong offset.
export const headerRe = (name) => new RegExp(`(^|\\n)${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(\\n|$)`);

// One entry is always exactly one physical line on disk. Escape backslash
// first, then newline, so a `\` in entry text can never be mistaken for the
// start of an escape sequence introduced by this encoding. Without this, an
// entry containing a real newline — or a line that happens to look like
// `## Filed` or `- #<issue> ...` — gets misparsed on reload: real records
// silently drop, or phantom ones get injected.
export function escapeText(s) {
  return s.replace(/\\/g, "\\\\").replace(/\n/g, "\\n");
}
export function unescapeText(s) {
  return s.replace(/\\(\\|n)/g, (_, c) => (c === "n" ? "\n" : "\\"));
}

// A section's entries, unescaped, in file order — none when the header is
// absent. Lenient by design: it refuses nothing, so ledger.mjs's rotate reads
// a ledger its load() refuses through the same slicing, and
// dispatch-prompt.mjs reads `## Rows` without loading the ledger whole.
export function ledgerSection(text, name) {
  const m = headerRe(name).exec(text);
  if (!m) return [];
  const start = m.index + m[1].length + name.length;
  const after = text.slice(start);
  const end = after.search(/\n## /);
  return (end === -1 ? after : after.slice(0, end))
    .split("\n").map((l) => l.trim()).filter((l) => l.startsWith("- "))
    .map((l) => unescapeText(l.slice(2)));
}

/** The name the next merge bot takes: 1 + the highest `merge-bot-<n>` in
 * `## Dispatched`, settled ones included, or among `names` — the other names
 * the session holds, a retired bot's and a settled token on a row — the
 * highest, not the count, since a rotate that carries a live bot forward
 * carries a settled predecessor only when a carried row names it, and
 * retires the rest by name. n restarts at 1 on a ledger that holds no bot:
 * after a `none` rotate, which retires nothing, or a `dead` one that finds no
 * bot's transcript to retire, as in a new session. */
export function nextMergeBot(dispatched, names = []) {
  const ns = [...dispatched.map(parseToken), ...names.map(parseMember)]
    .filter((t) => t?.family === "merge-bot").map((t) => t.number);
  return `merge-bot-${Math.max(0, ...ns) + 1}`;
}

// A member's name, or a reviewer runner's, as what a retry letter is counted
// on: its family, its number and its letter. Null for any other name.
function numberedName(name) {
  const runner = REVIEWER.exec(name);
  if (runner === null) return parseMember(name);
  return { family: "review-pr", number: Number(runner[1]), retry: runner[2]?.slice(1) ?? null };
}

/** The stems of the `<stem>.jsonl` names in a session directory's listing,
 * sorted: the listing's own order is the filesystem's. omp writes one such
 * transcript per member it launches, under the name it launched it by. */
export const transcriptStems = (names) => names.filter((n) => n.endsWith(".jsonl")).map((n) => n.slice(0, -".jsonl".length)).sort();

/** The `review=member:` runner names PR `pr`'s rows carry, in row order:
 * `launched` every one, `open` those neither answered by a `reviewed=` nor
 * settled `=failed`. */
export function reviewRunners(rows, pr) {
  const members = readReviews(prTokens(rows, pr)).launches.filter((l) => l.kind === "member");
  return { launched: members.map((l) => l.name), open: members.filter(isOpen).map((l) => l.name) };
}

/** The replacement name a member of `name`'s family and number takes next:
 * one retry letter past the HIGHEST any of `names` on that number has used,
 * `name` itself included — not past `name`'s own, since a controller can
 * dispatch `-c` before `-b`. No suffix is the `a` attempt; `-z` is the
 * grammar's last, past which there is no legal name, so null. A reviewer
 * runner's name is counted the same way. `name` must be a member's name or a
 * reviewer runner's: any other is not guarded, and throws. */
export function nextRetry(name, names) {
  const { family, number } = numberedName(name);
  const top = [name, ...names].map(numberedName).filter((m) => m !== null && m.family === family && m.number === number)
    .map((m) => m.retry ?? "a").sort().at(-1);
  return top === "z" ? null : `${family}-${number}-${String.fromCharCode(top.charCodeAt(0) + 1)}`;
}

/** Every name this omp session has used beyond `## Dispatched`: each member
 * token on any row, live or settled, and each name `## Retired` holds
 * (`retired`, read through readRetired().names). */
export function sessionMemberNames(rows, retired) {
  return [...rows.flatMap(memberTokens).map((t) => t.name), ...retired];
}

/** How `name` was already used this session, as `ledger.mjs dispatch` words it
 * in its refusal, or undefined when no place holds it: a `## Dispatched`
 * entry, a settled token on a row, or a `## Retired` line. `dispatched` is
 * `## Dispatched` as its tokens. A row token whose outcome is out of
 * vocabulary still counts as a use here, so its name is burnt, while
 * isSettledToken leaves it out of the tokens a row rewrite carries. */
export function priorUse(name, rows, dispatched, retired) {
  const settledOnRow = rows.flatMap(memberTokens).find((t) => t.name === name && t.outcome !== null);
  return dispatched.find((e) => parseToken(e).name === name) ??
    (settledOnRow ? `${settledOnRow.name}=${settledOnRow.outcome}` : retired.includes(name) ? "retired by rotate" : undefined);
}

/** The replacement name `ledger.mjs dispatch` spells out for `name`, one retry
 * letter past the highest this session has used on its number wherever that
 * name sits, or null when `-z` is used. `name` must be one nextRetry takes. */
export function replacementName(name, rows, dispatched, retired) {
  return nextRetry(name, [...dispatched.map((e) => parseToken(e).name), ...sessionMemberNames(rows, retired)]);
}

// An implementer cell is `<role>-<level>` — an omp role and a thinking
// level — and each cell is one definition, `fleet-implementer-<cell>`, whose
// `model:` is `@<role>:<level>`. Nothing is named
// `fleet-implementer` alone, so CELL_DEF is the whole implementer family:
// derived from CELL rather than spelled twice, so a level added to one cannot
// be missing from the other.
export const CELL = /^(slow|task|smol)-(minimal|low|medium|high|xhigh|max)$/;
export const CELL_DEF = new RegExp(`^fleet-implementer-${CELL.source.slice(1)}`);

// The Cell a row with neither `tier=` nor `cell=` runs: `slow-high`, whatever
// the run's Baseline Cell, since a Pull whose Baseline Cell differs from it
// is written with `cell=<cell>`. Exported so every reader of a bare row maps it
// to the same Cell.
export const BARE_ROW_CELL = "slow-high";

// The Baseline Cell a Pull takes where no receipt or saved value gives one: the
// Cell every Pull dispatches and the quality floor is read against. Phase 0 does not take it for a new run: it derives
// the Cell from the operator's omp `task` role (task-role-baseline.mjs's taskRoleBaseline);
// this is what a receipt that records none reads as. The board, with no receipt and no saved value, marks no Cell.
export const DEFAULT_BASELINE_CELL = "slow-high";

// A Pull's Routing: the Router's decision for that Pull, the one line
// `ticket-router.mjs route` printed. No Pull writes one now; a ledger an
// earlier version wrote holds them in its `## Routed` section, each after its
// first implementer's member token, and they are read here still, by the
// cockpit's board card (compute-board.mjs's cellLine). Its words, in
// this order, `-` for none:
//   POLICY    the policy row's Cell        CELL      the Pull's Cell
//   DRAW      k/K of the draw              BY        burn-in | every-5th
//   STRATUM   the group's rule path        BRIEF     the brief's chars
//   CRITERIA  the criteria count           PARENT    a Slice's parent issue
//   SIZED     arm B's sizing label         TRIPPED   the guard's tripped Cells
//   UNRUNNABLE the Cells the install does not run
//   REASON    the first thing that went wrong
// DRAW and BY are `-` together (no draw); so are BRIEF and CRITERIA (no issue
// read), and PARENT is `-` with them. UNRUNNABLE lists every Cell with an
// implementer definition whose level its role's model does not run, sorted and
// each once — a list out of that order is no Routing — `-` for none; it is
// worked out when the Pull is routed and is no guard verdict. A line is read
// by its keys' names, so a line written before a part existed reads with the
// key it lacks as `-`: one written before PARENT was a part carries none, and
// reads as `PARENT=-`; one written before UNRUNNABLE was a part, as
// `UNRUNNABLE=-`. A line written when the Routing also named the run's
// objective, between SIZED and TRIPPED as `OBJECTIVE=cost` or `OBJECTIVE=speed`,
// still reads: the word is checked and then dropped, and no Routing carries it.
//
// STRATUM names the group the Pull was routed to — the router table's node the
// walk ended at — by its rule path. `*` is the root, the group of every ticket
// before any split; any other path is the tests taken from the root, in order,
// joined by `&`. A test is the input a split reads, then `>` or `<=` and a
// number (`brief_chars>4047`, `brief_chars<=4047`), or `=` or `!=` and a
// ticket kind (`kind=bug`, `kind!=bug`): `brief_chars>4047&kind=bug`. A path
// holds no whitespace, so it is one word of the line, and it is the key the
// table's rows, estimates and reasons name the group by. A line filed before the
// table was a tree carries `light`, `heavy` or `unknown`: a ledger is append-only
// and outlives an upgrade, so those words still read, and the router writes none.
const RULE_TEST = "[a-z][a-z_]*(?:(?:>|<=)(?:0|[1-9][0-9]*)(?:\\.[0-9]+)?|!?=[a-z]+)";
const RULE_PATH = new RegExp(`^(?:\\*|${RULE_TEST}(?:&${RULE_TEST})*)$`);
const FILED_STRATA = Object.freeze(["light", "heavy", "unknown"]);

/** Whether `x` is a rule path: `*`, or one or more tests joined by `&`. */
const isRulePath = (x) => typeof x === "string" && RULE_PATH.test(x);
const DRAWN_BY = Object.freeze(["burn-in", "every-5th"]);
export const ROUTING_REASONS = Object.freeze([
  "ok", "no-issue-json", "no-sizing", "guard-missing", "guard-tripped", "table-cell-tripped", "table-cell-unrunnable", "fit-missing", "fit-unreadable", "fit-invalid",
]);
const SIZINGS = Object.freeze(["light", "heavy"]);
// Every key a line may carry, in the order it carries them: the retired `OBJECTIVE` sits between SIZED and TRIPPED.
// A line may lack a LACKED_OK key, because an older plugin wrote it without one or a later one no longer writes it.
const READ_KEYS = Object.freeze(["POLICY", "CELL", "DRAW", "BY", "STRATUM", "BRIEF", "CRITERIA", "PARENT", "SIZED", "OBJECTIVE", "TRIPPED", "UNRUNNABLE", "REASON"]);
const LACKED_OK = new Set(["PARENT", "OBJECTIVE", "UNRUNNABLE"]);
const RETIRED_WORDS = Object.freeze(["cost", "speed"]);
const ISSUE = /^[1-9][0-9]*$/;
const COUNT = /^(?:0|[1-9][0-9]*)$/;
const DRAW = /^([1-9][0-9]*)\/([1-9][0-9]*)$/;

/**
 * A Routing line read into its parts, or null when it is not one.
 * @returns {null | { policy: string, cell: string, draw: null | { k: number, K: number }, by: null | string,
 *   stratum: string, brief: null | number, criteria: null | number, parent: null | number, sized: null | string,
 *   tripped: string[], unrunnable: string[], reason: string }}
 */
export function parseRouting(line) {
  if (typeof line !== "string") return null;
  const words = line.split(" ");
  // Each key, in order, is the next word or, for a key a line may lack, absent and read `-`. Every word must be a
  // key in its place: a line with a key out of order, a word that is no key or a key it may not lack is no Routing.
  const v = {};
  let at = 0;
  for (const key of READ_KEYS) {
    if (words[at]?.startsWith(`${key}=`)) {
      v[key] = words[at].slice(key.length + 1);
      at += 1;
    } else if (LACKED_OK.has(key)) {
      v[key] = key === "OBJECTIVE" ? null : "-";
    } else {
      return null;
    }
  }
  if (at !== words.length) return null;
  // The retired word, where a line carries one, is one of the two the router once routed by.
  if (v.OBJECTIVE !== null && !RETIRED_WORDS.includes(v.OBJECTIVE)) return null;
  const opt = (x, ok) => (x === "-" ? null : ok(x) ? x : undefined);
  const count = (x) => (x === "-" ? null : COUNT.test(x) ? Number(x) : undefined);
  const cellList = (x) => (x === "-" ? [] : x.split(","));
  const tripped = cellList(v.TRIPPED);
  const unrunnable = cellList(v.UNRUNNABLE);
  const d = DRAW.exec(v.DRAW);
  const r = {
    policy: CELL.test(v.POLICY) ? v.POLICY : undefined,
    cell: CELL.test(v.CELL) ? v.CELL : undefined,
    draw: v.DRAW === "-" ? null : d === null ? undefined : { k: Number(d[1]), K: Number(d[2]) },
    by: opt(v.BY, (x) => DRAWN_BY.includes(x)),
    stratum: isRulePath(v.STRATUM) || FILED_STRATA.includes(v.STRATUM) ? v.STRATUM : undefined,
    brief: count(v.BRIEF),
    criteria: count(v.CRITERIA),
    parent: v.PARENT === "-" ? null : ISSUE.test(v.PARENT) && Number.isSafeInteger(Number(v.PARENT)) ? Number(v.PARENT) : undefined,
    sized: opt(v.SIZED, (x) => SIZINGS.includes(x)),
    tripped: tripped.every((c) => CELL.test(c)) ? tripped : undefined,
    unrunnable: unrunnable.every((c, i) => CELL.test(c) && (i === 0 || unrunnable[i - 1] < c)) ? unrunnable : undefined,
    reason: ROUTING_REASONS.includes(v.REASON) ? v.REASON : undefined,
  };
  if (Object.values(r).includes(undefined)) return null;
  if (r.draw !== null && r.draw.k > r.draw.K) return null;
  if ((r.draw === null) !== (r.by === null) || (r.brief === null) !== (r.criteria === null)) return null;
  if (r.parent !== null && r.brief === null) return null;
  return r;
}

/** A `## Routed` entry read into its implementer's name and Routing, or null when it is not one. */
export function parseRoutedEntry(entry) {
  const sp = typeof entry === "string" ? entry.indexOf(" ") : -1;
  if (sp === -1) return null;
  const member = entry.slice(0, sp);
  const routing = parseRouting(entry.slice(sp + 1));
  return parseMember(member)?.family === "impl" && routing !== null ? { member, routing } : null;
}

// The definition an implementer is dispatched under, off its ticket
// row's cell token — none means `fleet-implementer-<BARE_ROW_CELL>`,
// `tier=<x>` or `cell=<x>` means `fleet-implementer-<x>`. `tier=` is the
// cell a draw picked (a row an earlier version wrote for an exploration Pull);
// `cell=` is the Baseline Cell a Pull dispatches when it is not the bare-row
// Cell. When a row carries both, `tier=` decides: it
// is the replacement's cell `ledger.mjs token` writes. The value becomes a file
// name under `agents/`, so it is held to `[a-z0-9]` words joined by `-`
// rather than joined into a path as written, and two different values
// of the deciding token on one row name no single definition — refused,
// never resolved by position. A value with no definition behind it (the
// retired `tier=alt`) is `ledger.mjs dispatch`'s to refuse: it checks the file
// exists.
//
// Here, not in tier-check.mjs, because two readers must agree on it:
// `ledger.mjs dispatch` prints the definition before the call and records
// it on the member's `## Dispatched` entry, and tier-check.mjs judges the
// member against that record — against this function's answer for the row
// only for an entry that holds none. Two copies could name different
// definitions for one row and fail a dispatch made exactly as printed.
const TIER_SUFFIX = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

const tokenValues = (rowText, name) =>
  String(rowText ?? "").split(/\s+/).filter((t) => t.startsWith(`${name}=`)).map((t) => t.slice(name.length + 1));

/** Every `tier=` value a row's text carries, in order, duplicates kept. */
export function tierValues(rowText) {
  return tokenValues(rowText, "tier");
}

/** Every `cell=` value a row's text carries, in order, duplicates kept. */
export function cellValues(rowText) {
  return tokenValues(rowText, "cell");
}

/**
 * The token that decides a row's cell, and its values: `tier=` when the row
 * carries one, else `cell=`. Values are empty on a row with neither, and
 * `name` then names no token the row carries.
 * @returns {{name: "tier"|"cell", values: string[]}}
 */
export function decidingCell(rowText) {
  const tiers = tierValues(rowText);
  return tiers.length > 0 ? { name: "tier", values: tiers } : { name: "cell", values: cellValues(rowText) };
}

export function expectedDefinition(rowText) {
  const { name, values: all } = decidingCell(rowText);
  const values = [...new Set(all)];
  if (values.length === 0) return `fleet-implementer-${BARE_ROW_CELL}`;
  if (values.length > 1) throw new Error(`row carries conflicting ${name}= tokens (${values.map((v) => `${name}=${v}`).join(", ")}) — fix the row with \`ledger.mjs row\``);
  if (!TIER_SUFFIX.test(values[0])) throw new Error(`${name}=${values[0]} is not a definition suffix — expected [a-z0-9] words joined by '-' — fix the row with \`ledger.mjs row\``);
  return `fleet-implementer-${values[0]}`;
}

// The agent definition a member is dispatched as, for a parsed member
// and the text of the row it works: `ledger.mjs dispatch` prints it so the
// `task` call that follows names it off a script's output, not off prose a
// compaction drops. A fix-applier is `fleet-fix-applier` for every kind of
// work — a review's findings, a conflict hold, a dispositions retry — whatever
// the row says. Throws whatever expectedDefinition throws, and throws on a
// family this switch has no case for: a `default` answer would print a new
// family as a definition without anyone having decided it is one.
/** @returns {string} the definition name. */
export function agentDefinition(member, rowText) {
  switch (member.family) {
    case "impl": return expectedDefinition(rowText);
    case "fix-pr": return "fleet-fix-applier";
    case "finisher-pr": return "fleet-finisher";
    case "merge-bot": return "fleet-merge-bot";
    default: throw new Error(`agentDefinition has no case for member family '${member.family}' (${member.name}) — add one to ledger-grammar.mjs`);
  }
}
