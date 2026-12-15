// GitHub's merged state of the PRs created in a window, for the cost report
// (cost-report.mjs): `readPrs` and `listPrSlice`.
//
// GitHub search returns at most GH_PR_LIMIT results whatever `--limit` says, so
// the window is read in `created:` date slices (`readPrs`): the whole window
// first, and any slice that comes back full is halved by day and read again,
// until every slice is short of the cap. A one-day slice that is still full
// cannot be split and throws `PrListIncomplete`, as does any failed slice: a PR
// that merged but past a truncated read would be counted pending, silently. A
// PR the slices do not return is counted pending.

import { execFileSync } from "node:child_process";
import { ghBudget } from "./arg.mjs";
import { gitEnv } from "./git-env.mjs";

// The window `readPrs` reads by default opens here and never rolls: it is
// reset only by editing this constant in a reviewed change.
export const WINDOW_START = "2026-10-03";
export const GH_PR_LIMIT = 1000;
// Each slice's `gh pr list` is killed after this long, so a `gh` that never
// answers is a failed read — an Error naming ETIMEDOUT — never a report that
// does not return. 120 s: one slice is up to GH_PR_LIMIT PRs.
// PR_COST_GH_TIMEOUT can only shorten it (arg.mjs's ghBudget()).
const GH_TIMEOUT_MS = ghBudget(120, process.env.PR_COST_GH_TIMEOUT);

// A slice of the window that cannot be proven fully read.
export class PrListIncomplete extends Error {}

const DAY_MS = 86_400_000;
const dayNumber = (d) => Math.round(Date.parse(`${d}T00:00:00Z`) / DAY_MS);
const dayOf = (n) => new Date(n * DAY_MS).toISOString().slice(0, 10);

/**
 * Every PR created from `windowStart` on, as `listSlice(created)` returns them,
 * proven complete. GitHub search answers at most `limit` rows however many
 * match, so a slice that returns `limit` is cut off, not whole: it is halved
 * by day and both halves read again. The top slice stays open-ended (`>=A`),
 * so a PR created after `today` by the local clock is still inside it. A
 * single day that is still full cannot be split further and throws
 * `PrListIncomplete`; a `listSlice` that fails is its own to refuse, by
 * throwing or exiting, and is never read as an empty slice. A short slice is
 * the whole of its days. Slices are disjoint by day; a PR is kept once by number.
 */
export function readPrs(listSlice, { windowStart = WINDOW_START, today = new Date().toISOString().slice(0, 10), limit = GH_PR_LIMIT } = {}) {
  const byNumber = new Map();
  const todo = [{ from: windowStart, to: null }];
  while (todo.length) {
    const { from, to } = todo.pop();
    const rows = listSlice(to === null ? `>=${from}` : `${from}..${to}`);
    if (rows.length < limit) {
      for (const row of rows) byNumber.set(row.number, row);
      continue;
    }
    const last = to ?? today;
    if (from >= last) {
      throw new PrListIncomplete(`gh pr list created:${to === null ? `>=${from}` : from} returned ${rows.length} PRs, its cap, and one day cannot be split further — merged state may be truncated`);
    }
    const midN = Math.floor((dayNumber(from) + dayNumber(last)) / 2);
    todo.push({ from: dayOf(midN + 1), to }, { from, to: dayOf(midN) });
  }
  return [...byNumber.values()];
}

/**
 * One slice of the window as `gh pr list` answers it: `{ number, state, mergedAt }` rows of the PRs created in
 * `created`, `>=A` or `A..B`, whole days, both ends in. Throws an `Error` naming why when `gh` fails, is killed
 * by its timeout, or answers rows of another shape: never an empty slice. The one reader of GitHub's merged
 * state, which `readPrs` slices over and which the cost report (cost-report.mjs) reads through as well.
 */
export function listPrSlice(created) {
  let out;
  try {
    out = execFileSync("gh", ["pr", "list", "--state", "all", "--search", `created:${created}`,
      "--limit", String(GH_PR_LIMIT), "--json", "number,state,mergedAt"], {
      encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 64 * 1024 * 1024, env: gitEnv(), timeout: GH_TIMEOUT_MS,
    });
  } catch (e) {
    throw new Error(`gh pr list failed: ${e.code ?? (e.signal ? `killed by ${e.signal}` : `exit ${e.status}`)}`);
  }
  let rows;
  try { rows = JSON.parse(out); }
  catch (e) { throw new Error(`gh pr list: ${e.message}`); }
  if (!Array.isArray(rows) || rows.some((p) => !p || typeof p.number !== "number" || typeof p.state !== "string")) {
    throw new Error("gh pr list did not return {number,state} rows");
  }
  return rows;
}
