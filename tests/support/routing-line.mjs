// The Routing line as a ledger an earlier version wrote holds it in `## Routed`
// (ledger-grammar.mjs's parseRouting reads it). No script writes one now, so
// the suites that need one — a card read off an old ledger, the grammar's
// round trip — build it here. Throws on parts no Routing line can carry, so a
// fixture never writes one parseRouting refuses.
import { parseRouting } from "../../plugin/scripts/ledger-grammar.mjs";

export function formatRouting({ policy, cell, draw, by, stratum, brief, criteria, parent, sized, tripped, unrunnable, reason }) {
  const none = (x) => (x === null ? "-" : String(x));
  const cells = (xs) => (xs.length === 0 ? "-" : xs.join(","));
  const line = [
    `POLICY=${policy}`, `CELL=${cell}`, `DRAW=${draw === null ? "-" : `${draw.k}/${draw.K}`}`, `BY=${none(by)}`,
    `STRATUM=${stratum}`, `BRIEF=${none(brief)}`, `CRITERIA=${none(criteria)}`, `PARENT=${none(parent)}`, `SIZED=${none(sized)}`,
    `TRIPPED=${cells(tripped)}`, `UNRUNNABLE=${cells(unrunnable)}`, `REASON=${reason}`,
  ].join(" ");
  if (parseRouting(line) === null) throw new Error(`not a Routing: ${line}`);
  return line;
}
