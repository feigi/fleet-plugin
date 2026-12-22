// The reviewer-isolation rule's pinned spans (#1433, #1673, #4702), spelled once.
// review-core-cwd-isolation.test.mjs pins the rule into the prompts
// (scripts/review-core.mjs) against these spans rather than transcribing its
// own copy of the prose, so the pin and the prompt cannot silently drift
// apart the way two independent copies of the same wording would.
//
// Spans are TEXT handed to Pin.phrase(), which trims and joins every
// whitespace run as `\s+` - never a free-text `.{0,N}` gap a spliced
// exception could fit into.
import { Pin } from "./prose-pin.mjs";

// Part 1, the form member-write-guard holds the agent to, and why: the shell
// otherwise starts in the controller's checkout.
export const CD_FIRST = "Every `bash` command you run starts with `cd <dir> && `, `<dir>` written out in full";
export const CONTROLLER_CHECKOUT = "your shell otherwise starts in the controller's own checkout";

// Part 2, the positive self-check. The audit command and the report contract
// are separate spans because they fail separately: a bare `--porcelain` is a
// silently WRONG audit (a `status.showUntrackedFiles=no` config makes it print
// nothing on a tree holding new files, which reads as clean), while a missing
// report contract is an audit nobody can read. `from` is the directory the
// agent may `cd` into, `dir` the inherited one it audits.
export const auditCommand = (from, dir) =>
  `\`cd ${from} && git -C "${dir}" status --porcelain -uall\` — the explicit untracked mode, never bare \`--porcelain\`, which a \`status.showUntrackedFiles=no\` config silences into a false clean.`;
// The report contract. The field name is a capture group so a caller EXTRACTS
// it from the rendered prompt rather than transcribing it, and checks it
// against the schema that must carry it. Gaps are `\s+`, never literal spaces
// — this prose is hard-wrapped at ~78 columns, so every one of them may be a
// newline (measured: a literal-space version of this regex matched nothing).
// The two prompts phrase this two different ways ("Report the result in" /
// "Report it in") — one alternation between them, not two independent
// optionals, which would also admit the dead combination neither prompt
// writes ("Report the result it in").
export const REPORT_FIELD = /Report\s+(?:the\s+result|it)\s+in\s+`(\w+)`\s+as\s+one\s+line\s+beginning\s+`CWD-AUDIT:`/;

// Every state the audit line can take, and the clause that demands it on a
// clean run. A state a prompt cannot spell is a state it will not report, and
// an audit reported only when it finds something is indistinguishable from one
// never run.
export const AUDIT_STATES = ["clean", "dirty", "unrepo"];
export const auditLine = (state) => Pin.phrase(`\`CWD-AUDIT: ${state} <path>`);
export const EVERY_RUN = Pin.phrase("every run, clean or not");

// One marker, spelled once, or a controller grepping a review's payload for it
// finds half the reports — matched as a code span, since a reader cannot tell
// a bare literal from the prose around it.
export const CWD_AUDIT_MARKER = /`CWD-AUDIT:`/;
