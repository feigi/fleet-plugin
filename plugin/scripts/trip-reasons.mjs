// Why the cost guard tripped a Cell. One table for the guard that writes the
// reasons (pr-cost.mjs) and every reader of its `tripped` entries: the router,
// the tick and the cockpit.
//
// A `tripped` entry is `{ cell, on: [<reason>, …] }`. A bare Cell name, or an
// entry whose `on` is null, was written before a trip recorded its reasons: it
// holds its Cell back all the same, and has no reasons to name. A tripped Cell
// is excluded: routed to by no row and drawn in no draw.
//
// A guard written before work time stopped gating may record the reason
// `minutes`. It is read, never written: an entry whose only reasons are
// `minutes` trips nothing.
//
// Zero deps: sibling modules only.

import { CELL } from "./ledger-grammar.mjs";

/** The reasons the guard trips a Cell on, in the order an entry lists them. */
export const TRIP_REASONS = Object.freeze(["floor", "usd"]);

// A reason a saved guard may still record, which trips nothing.
const RETIRED_REASON = "minutes";

/**
 * Why `raw`, one entry of a guard's `tripped`, is no entry, or null when it is one: a Cell name, or `{ cell, on }`
 * with `cell` a Cell and `on` a non-empty list of reasons when it is present and not null. A saved guard's retired
 * `minutes` is a reason. An empty `on` would hold its Cell back for no reason while the guard's verdict still reads
 * `tripped`.
 */
export function tripFault(raw) {
  const cell = typeof raw === "string" ? raw : raw?.cell;
  if (typeof cell !== "string" || !CELL.test(cell)) return `\`tripped\` names ${JSON.stringify(raw)}, which is not a Cell`;
  const known = (r) => TRIP_REASONS.includes(r) || r === RETIRED_REASON;
  if (typeof raw !== "string" && raw.on != null && (!Array.isArray(raw.on) || raw.on.length === 0 || !raw.on.every(known))) {
    return `\`tripped\` names ${cell} on ${JSON.stringify(raw.on)}, which is not a list of ${TRIP_REASONS.join(", ")}`;
  }
  return null;
}

/** `raw` as `{ cell, on }`, `on` null for an entry that records none. Call only on an entry tripFault accepts. */
export const tripEntry = (raw) => (typeof raw === "string" ? { cell: raw, on: null } : { cell: raw.cell, on: raw.on == null ? null : [...new Set(raw.on)] });

/**
 * The entries of `entries` (tripEntry's, or any entry tripFault accepts) that trip their Cell, as tripEntry's with
 * a retired reason left off: an entry that records no reasons, or at least one the guard trips on. One whose only
 * reasons are retired trips nothing.
 */
export const trips = (entries) => entries.map(tripEntry)
  .filter((e) => e.on === null || e.on.some((r) => TRIP_REASONS.includes(r)))
  .map((e) => (e.on === null ? e : { cell: e.cell, on: e.on.filter((r) => TRIP_REASONS.includes(r)) }));

/** The Cells of `entries` (tripEntry's, or any entry tripFault accepts) the guard has tripped, sorted, each once. */
export const excludedCells = (entries) => [...new Set(trips(entries).map((e) => e.cell))].sort();

/** `entry` (tripEntry's) in words: the Cell, then its reasons in parentheses when it records any. */
export const tripWords = (entry) => (entry.on === null || entry.on.length === 0 ? entry.cell : `${entry.cell} (${entry.on.join(", ")})`);
