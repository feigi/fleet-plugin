// The Baseline Cell a run takes when neither `--baseline-cell` nor the saved value
// (baseline-cell.mjs) gives one: `task` at the level the operator's omp `task` role
// carries. Kept apart from baseline-cell.mjs, which every reader of the receipt
// imports, so that only phase 0 reaches omp and tier-roles.mjs for it.
//
// Zero deps: node builtins and sibling modules only.

import { isBaselineCell } from "./baseline-cell.mjs";
import { oneLine, readOmpConfigValue, readSetting, resolveRole, resolveRoleLevel } from "./tier-roles.mjs";

/** The Cell a run takes when its `task` role's level cannot form one. */
export const FALLBACK_BASELINE_CELL = "task-high";

// How long the `omp config get modelRoles` read waits for an answer before it is worded unreadable.
const OMP_READ_TIMEOUT_MS = 10_000;

// `modelRoles` as omp answers it, read live: `{ ok: true, value }` or `{ ok: false, why }`.
const readModelRoles = () => readSetting(() => readOmpConfigValue("modelRoles", { timeout: OMP_READ_TIMEOUT_MS }));

/**
 * The Baseline Cell the operator's omp `task` role gives, `{ cell, notices }`: `task-<level>`, <level> the level suffix of
 * `modelRoles.task` (an alias value resolves with resolveRoleLevel's rule), when `defined` (definedCells's `cells`)
 * holds an implementer definition for it. Never refuses: a role that cannot form a Cell is FALLBACK_BASELINE_CELL and
 * a notice saying why — an `auto`, missing or `minimal` level, any level with no definition, no role, a read of `omp`
 * that fails or times out. `listed` is false where the agents directory could not be listed, so that no definition can
 * be found: that is no fault of the role's level, and the role is not read. `read` is the `modelRoles` read.
 */
export function taskRoleBaseline({ defined, listed = true, read = readModelRoles }) {
  const fallback = (why) => ({ cell: FALLBACK_BASELINE_CELL, notices: [`the task role gives no Baseline Cell (${why}): this run uses ${FALLBACK_BASELINE_CELL}`] });
  if (!listed) return fallback("the implementer definitions cannot be listed, so its level cannot be checked against them");
  const got = read();
  if (!got.ok) return fallback(`modelRoles cannot be read: ${oneLine(got.why)}`);
  const modelRoles = got.value;
  if (modelRoles === null || typeof modelRoles !== "object" || Array.isArray(modelRoles)) return fallback("modelRoles is not a record of role to model");
  if (resolveRole("task", modelRoles) === null) return fallback("modelRoles.task is unset or names no model");
  const level = resolveRoleLevel("task", modelRoles);
  if (level === null) return fallback(`modelRoles.task ${JSON.stringify(modelRoles.task)} carries no level`);
  const cell = `task-${level}`;
  if (!isBaselineCell(cell, defined)) return fallback(`modelRoles.task ${JSON.stringify(modelRoles.task)} carries the level ${JSON.stringify(level)}, which has no ${cell} implementer definition`);
  return { cell, notices: [] };
}
