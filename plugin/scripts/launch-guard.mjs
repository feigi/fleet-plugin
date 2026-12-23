// The fleet's member launch guard. An omp extension:
// `plugin/package.json#omp.extensions` names this file beside
// `member-write-guard.mjs` and `controller-alarm.mjs`, and a native install
// loads it into every omp session on the box, so it is inert unless the
// session is a run's controller.
//
// THE HAZARD. A member is recorded (`ledger.mjs dispatch`, or `ledger.mjs
// review` for a reviewer) before the `task` call that launches it. A launch
// that runs ahead of that record, or beside a `dispatch` that refused, starts a
// member the ledger does not hold. A second launch under one name is renamed by
// omp (`<name>-2`), so its report lands under a name no settle reads. So a
// `task` call naming such a member is refused before anything starts; a blocked
// call starts no member and does not use up the name.
//
// WHO IS GUARDED: the run's controller and nothing else — a `main` session
// whose process is the `controller.pid` in this repository's
// `.fleet/heartbeat.json`. A subagent, another omp session, a directory outside
// a git repository and a heartbeat file that cannot be read are all left alone.
//
// WHAT IS CHECKED: each launched name that is a fleet member's. Any other name
// passes.
//   - `impl`, `fix-pr`, `finisher-pr` and `merge-bot` need a live
//     `## Dispatched` entry under that exact name.
//   - `review-pr` needs an open `review=member:<name>` launch on its PR's row.
//   - No name may already have a `<name>.jsonl` in this session's transcript
//     directory, or be named twice in one call. A transcript directory that
//     does not exist yet means nothing has been launched. Known gap: omp takes
//     a name before its member starts, so while a launched member is queued, or
//     once it is cancelled before its start, it has no transcript and a second
//     launch of its name passes.
// One failing name refuses the whole call, and the reason lists every failing
// name with its fix.
//
// WHEN IT CANNOT DECIDE, in the controller's session, a ledger that is missing,
// unreadable or holds a `## Dispatched` entry the grammar cannot parse, and a
// transcript directory that cannot be listed, refuse a call that names a fleet
// member, naming the file.
//
// Zero deps: node builtins and sibling scripts only.

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fleetFile } from "./fleet-dir.mjs";
import { readState, stateFileIn } from "./fleet-state.mjs";
import {
  DISPATCHED, RETIRED, REVIEWER, ROWS, isRetirable, ledgerSection, nextMergeBot, parseDispatchedEntry, parseMember,
  parseToken, priorUse, readRetired, replacementName, reviewRunners, sessionMemberNames, settledOnLedger, transcriptStems,
} from "./ledger-grammar.mjs";

const NAME = "launch-guard";

/** The fleet member names a `task` call launches: the batch's `tasks[].name`, else the call's own `name`, trimmed as omp trims them. */
function memberNames(input) {
  const items = Array.isArray(input?.tasks) ? input.tasks : [input];
  return items
    .map((item) => (typeof item?.name === "string" ? item.name.trim() : ""))
    .filter(isRetirable);
}

/** The `.fleet/` of the run this process is the controller of, or null. Never throws: this answers for every session. */
function controlledFleet(cwd) {
  try {
    const dir = fleetFile(null, { cwd });
    const { controller } = readState(stateFileIn(dir), NAME, () => {});
    return controller?.pid === process.pid ? dir : null;
  } catch {
    return null;
  }
}

function readLedger(path) {
  const text = readFileSync(path, "utf8");
  return {
    rows: ledgerSection(text, ROWS),
    dispatched: ledgerSection(text, DISPATCHED).map((entry) => parseDispatchedEntry(entry).token),
    retired: readRetired(ledgerSection(text, RETIRED)).names,
  };
}

// The step that launches a replacement `to` once `record` has recorded it; null with every retry letter taken.
function launchReplacement(to, record) {
  if (to === null) return "no retry letter is left on this number, so report it instead of launching";
  return `dispatch the replacement ${to}: record it with \`${record}\`, wait for that call to return, then launch it`;
}

// The refusal of a name with a transcript. `settle` is the step its own record needs first, empty when none.
const relaunch = (name, transcripts, settle, replace) =>
  `already launched in this session (${join(transcripts, `${name}.jsonl`)}), and omp renames a second launch of a name, so its report would land under one no settle reads. ${settle}Then ${replace}.`;

/** Why `name` may not be launched, with the fix, or null when it may. */
const fault = (name, ledger, stems, transcripts) =>
  (REVIEWER.test(name) ? reviewerFault : memberFault)(name, ledger, stems, transcripts);

function reviewerFault(name, ledger, stems, transcripts) {
  const pr = REVIEWER.exec(name)[1];
  const { launched, open } = reviewRunners(ledger.rows, Number(pr));
  const recordOf = (who) => `ledger.mjs review ${pr} review=member:${who}`;
  // One letter past the highest the ledger or a transcript holds on the PR.
  const to = replacementName(name, ledger.rows, ledger.dispatched, [...ledger.retired, ...launched, ...stems]);
  const replace = launchReplacement(to, recordOf(to));
  const live = open.includes(name);

  if (stems.includes(name)) {
    const settle = live ? `If it is still live, stop it and settle it: \`${recordOf(name)}=failed\`. ` : "";
    return relaunch(name, transcripts, settle, replace);
  }
  if (live) return null;
  if (launched.includes(name) || ledger.retired.includes(name)) {
    return `PR #${pr}'s launch under this name is answered, failed or retired; ${replace}.`;
  }
  return `PR #${pr}'s row holds no open review=member:${name}: record it with \`${recordOf(name)}\`, wait for that call to return, then launch it.`;
}

function memberFault(name, ledger, stems, transcripts) {
  const { family, number } = parseMember(name);
  const bot = family === "merge-bot";
  const recordOf = (who) => (bot ? "ledger.mjs dispatch merge-bot" : `ledger.mjs dispatch ${number} ${who}`);
  const replace = () => {
    if (bot) return replaceBot(name, ledger, stems, recordOf());
    const to = replacementName(name, ledger.rows, ledger.dispatched, [...ledger.retired, ...stems]);
    return launchReplacement(to, recordOf(to));
  };
  const spent = settledOnLedger(ledger.rows, ledger.dispatched).has(name) || ledger.retired.includes(name);
  const live = !spent && ledger.dispatched.includes(name);

  if (stems.includes(name)) {
    let settle = "";
    if (live) settle = `If it is still live, stop it and settle it first: \`ledger.mjs settle ${name} <outcome>\`. `;
    else if (!spent) settle = `The ledger holds no token for it: record it with \`${recordOf(name)}\` and settle it first. `;
    return relaunch(name, transcripts, settle, replace());
  }
  if (live) return null;
  if (spent) return `already used (${priorUse(name, ledger.rows, ledger.dispatched, ledger.retired)}), and a settled member stays settled; ${replace()}.`;
  return `no live ledger entry: record it with \`${recordOf(name)}\`, wait for that call to return, then launch ${bot ? "under the name it prints" : "it"}.`;
}

// A merge bot is replaced by the next number, and `record` picks it off the
// ledger alone. So when a transcript already holds that number, its bot ran
// unrecorded and takes the number first.
function replaceBot(name, ledger, stems, record) {
  const to = nextMergeBot(ledger.dispatched, [...sessionMemberNames(ledger.rows, ledger.retired), name]);
  if (!stems.includes(to)) return launchReplacement(to, record);
  return `record and settle ${to}, which was launched without a ledger entry: \`${record}\` records it, and it gets no \`task\` call; `
    + "then run that command again for the replacement, wait for it to return, and launch it under the name it prints";
}

/** Why the controller's `task` call naming `names` is refused, or null when it may run. */
function refusal(names, fleet, sessionManager) {
  const refused = (why) => `${NAME}: refused this task call — no member was started and no name was used up. ${why}`;
  const unknown = (what) => refused(`Whether ${[...new Set(names)].join(", ")} may be launched cannot be told: ${what}.`);

  const path = join(fleet, "ledger.md");
  let ledger;
  try {
    ledger = readLedger(path);
  } catch (e) {
    return unknown(e.code === "ENOENT" ? `the ledger ${path} is missing` : `the ledger ${path} cannot be read (${e.code ?? e.message})`);
  }
  const bad = ledger.dispatched.find((token) => parseToken(token) === null);
  if (bad !== undefined) return unknown(`the ledger ${path} has a ${DISPATCHED} entry '${bad}' that cannot be parsed, so fix it by hand`);
  const transcripts = sessionManager?.getArtifactsDir?.();
  if (!transcripts) return unknown("this session names no transcript directory");
  let stems;
  try {
    stems = transcriptStems(readdirSync(transcripts));
  } catch (e) {
    if (e.code !== "ENOENT") return unknown(`the transcript directory ${transcripts} cannot be listed (${e.code ?? e.message})`);
    stems = [];
  }

  const faults = new Map();
  names.forEach((name, i) => {
    const why = names.indexOf(name) !== i
      ? "named more than once in this call, which omp refuses whole; launch it once."
      : fault(name, ledger, stems, transcripts);
    if (why !== null) faults.set(name, why);
  });
  if (faults.size === 0) return null;
  return refused(`Fix each of these, then launch again:\n${[...faults].map(([name, why]) => `- ${name}: ${why}`).join("\n")}`);
}

/** The extension factory omp calls once per session. */
export default function launchGuard(pi) {
  pi.on("tool_call", (event, ctx) => {
    if (event?.toolName !== "task" || ctx?.agent?.kind !== "main") return undefined;
    const names = memberNames(event.input);
    if (names.length === 0) return undefined;
    const fleet = controlledFleet(ctx.cwd);
    if (fleet === null) return undefined;
    const reason = refusal(names, fleet, ctx.sessionManager);
    return reason === null ? undefined : { block: true, reason };
  });
}
