// Whether a fleet run is live on this checkout, for the two writers of records a
// run is reading: `label-map.mjs set` and `ci-workflows.mjs set`. Neither
// writes during a live run unless the call carries RUN_OVER_FLAG.
//
// LIVE, off the heartbeat file (fleet-state.mjs): from the run's controller
// record until a beat no older than that record's `at` carries a non-empty
// `stopped`. Age never ends a run and a dead controller process does not
// either. No file, or no controller record, is not live. A file that exists
// and cannot be judged counts as live, and so does a live record when the
// process table cannot be read. Where `.fleet/` is no searchable directory,
// so the file cannot even be looked up, nothing can be written under it
// either: the writer's own read or write refuses, naming the fault.
//
// NEEDS NO FLAG during a live run:
//   the run's own controller   the recorded process is an ancestor of the call
//   phase 0, writing its answers before its own controller record exists, so
//     the record it meets is the previous run's, and only while that record's
//     process is gone. A call is phase 0's when the phase-0 receipt's `rotate`
//     step is not `ok` and the receipt's `omp` names the omp process above the
//     call by pid and start time; a receipt alone proves nothing, since an
//     abandoned phase 0 leaves one too.
//
// Zero deps: node builtins and sibling scripts only.

import { lstatSync } from "node:fs";
import { join } from "node:path";
import { assessBeat, mins, readState, stateFileIn, thisRun } from "./fleet-state.mjs";
import { fleetFile } from "./fleet-dir.mjs";
import { RECEIPT } from "./ledger-grammar.mjs";
import { readReceipt } from "./phase0-receipt.mjs";
import { ancestry, controllerOf, judgeController, processSource, ProcUnreadable } from "./proc.mjs";

// The confirmation a `set` call takes: the maintainer has said the run is over.
export const RUN_OVER_FLAG = "--run-over";
// The exit status of a `set` refused for a live run, apart from a refused
// answer's: a caller does not ask its question again on it.
export const LIVE_RUN_EXIT = 4;

function present(file) {
  try {
    lstatSync(file);
    return true;
  } catch {
    return false;
  }
}

function isPhase0(fleetDir, source, chain) {
  const read = readReceipt(join(fleetDir, RECEIPT));
  if (read.state !== "ok") return false;
  const { steps, omp } = read.receipt;
  if (!steps.rotate || steps.rotate.status === "ok") return false;
  const mine = controllerOf(source, chain);
  return mine !== null && omp?.pid === mine.pid && omp?.lstart === mine.lstart;
}

/**
 * Why a `set` call in the repository `cwd` belongs to may not write: a run is
 * live there and the call is neither its controller's nor phase 0's. The text
 * says how old the run's last beat is, or that it has none, and how to
 * confirm; null when the call may write. Reads only. Throws
 * FleetDirUnresolvable outside a repository.
 */
export function liveRunRefusal({ cwd = process.cwd() } = {}) {
  const fleetDir = fleetFile(null, { cwd });
  const file = stateFileIn(fleetDir);
  // The state reader's warnings speak of the heartbeat's back-off; `degraded`
  // carries the cause this refusal needs.
  const { beat, ticked, acted, controller, degraded } = readState(file, "live-run", () => {});
  const confirm = `Ask the maintainer whether that run is over; only once they say it is, run the same \`set\` again with ${RUN_OVER_FLAG}.`;
  if (degraded) {
    if (!present(file)) return null;
    return `${file} ${degraded}, so it cannot be told whether a run is live, which counts as a live run; it has no beat that can be read.\n${confirm}`;
  }
  if (controller === null) return null;
  const now = Date.now();
  if (assessBeat({ beat, ticked, acted, controller, now }).kind === "stopped") return null;
  const last = thisRun(beat, controller);
  const age = last === null ? "it has no beat" : `its last beat was ${mins(Math.max(0, now - last.at))} ago`;
  const live = `a fleet run is live on this checkout (controller record in ${file}, no stop recorded since); ${age}.`;
  try {
    const source = processSource();
    const chain = ancestry(source);
    const verdict = judgeController(controller, source, chain);
    if (verdict === "ancestor" || (verdict === "dead" && isPhase0(fleetDir, source, chain))) return null;
  } catch (e) {
    if (!(e instanceof ProcUnreadable)) throw e;
    return `${live}\nThe process table cannot be read (${e.message}), so this call cannot be told from another session's.\n${confirm}`;
  }
  return `${live}\n${confirm}`;
}
