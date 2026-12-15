// The reads of a member row that two surfaces share: which member rows the
// cost report books nowhere (`EXCLUDED_MEMBER`), the member a nested agent id
// names (`lastSegment`), and whether a row is an Admissible row of a Cell
// (`admissibleRow`), which the Board's Cell line and rescue figures use.

import { CELL } from "./ledger-grammar.mjs";

// A member whose name's last segment starts with merge-bot (or mergebot), or is
// `memory` or `__advisor`, is booked nowhere: its cost does not vary with the Cell.
export const EXCLUDED_MEMBER = /^(?:merge-?bot|memory$|__advisor$)/i;
// omp nests a member's id as `<parent>/<parent>.<child>`: the child is the last segment after either separator.
export const lastSegment = (agent) => String(agent).split(/[/.]/).at(-1);

// An Admissible row for `cell`: dispatched as the cell's own definition, run at
// the cell's level, with its dispatch model on record. The last turn's `model`
// is not read: a member that fell back to another provider is still admitted.
export function admissibleRow(row, cell) {
  const level = CELL.exec(cell)?.[2] ?? null;
  return level !== null && row.subagentType === `fleet-implementer-${cell}` && row.effort === level && !!row.dispatchModel;
}
