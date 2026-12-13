// The Cost tab's model: every word the tab shows, built from the cost report
// `.fleet/cost-report.json` (cost-report.mjs writes it through metrics-refresh)
// as board-gather.mjs's readCostReportFile read it. Pure: no file, no clock,
// no process. It recomputes no figure: each is the report's, worded. Nothing
// here gates, flags or exits on a figure; the tab advises a human.

import { CATEGORIES } from "./cost-report.mjs";
import { DEFAULT_BASELINE_CELL } from "./ledger-grammar.mjs";

const FILE = ".fleet/cost-report.json";
const LABELS = Object.freeze({ implementer: "implementer", review: "review", fix_applier: "fix-applier", finisher: "finisher", other: "other" });

const isObject = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
const isCount = (v) => Number.isInteger(v) && v >= 0;
const isFigure = (v) => v === null || (typeof v === "number" && Number.isFinite(v));

// Why `g` is no generation entry, or null when it is one.
function generationFault(g) {
  if (!isObject(g)) return "a generation is not an object";
  if (g.generation !== null && typeof g.generation !== "string") return "a generation's name is neither a string nor null";
  if (!isCount(g.merged_prs)) return "a generation's merged_prs is not a count";
  if (!isObject(g.usd) || !isCount(g.usd.n) || !isFigure(g.usd.mean) || !CATEGORIES.every((c) => isFigure(g.usd[c]))) return "a generation's usd is not the report's";
  const f = g.fail_rate;
  if (!isObject(f) || !isCount(f.failed) || !isCount(f.ruled) || !isCount(f.merged) || !isFigure(f.rate)) return "a generation's fail_rate is not the report's";
  if (!isObject(g.work_time) || !isCount(g.work_time.n) || !isFigure(g.work_time.mean_minutes)) return "a generation's work_time is not the report's";
  for (const k of ["unpriced", "untimed", "rescued"]) if (!isCount(g[k])) return `a generation's ${k} is not a count`;
  return null;
}

/**
 * Why `json`, `.fleet/cost-report.json` as parsed, is not the report the tab draws, or null when it is: an object
 * with a `computed_at`, a `window_start` and its `cells`, each with its generations and its `not_merged`, every
 * figure the tab words in the shape cost-report.mjs writes it.
 */
export function costReportFault(json) {
  if (!isObject(json)) return "not a JSON object";
  if (typeof json.computed_at !== "string") return "no computed_at";
  if (json.window_start !== null && typeof json.window_start !== "string") return "window_start is neither a date nor null";
  if (!Array.isArray(json.cells)) return "no cells list";
  for (const c of json.cells) {
    if (!isObject(c) || typeof c.cell !== "string" || c.cell === "") return "a Cell entry names no Cell";
    if (!Array.isArray(c.generations)) return `${c.cell} has no generations list`;
    for (const g of c.generations) {
      const why = generationFault(g);
      if (why) return `${c.cell}: ${why}`;
    }
    const m = c.not_merged;
    if (!isObject(m) || !isFigure(m.usd) || !["closed_prs", "no_pr_rows", "priced", "unpriced", "open_prs", "unlisted_prs"].every((k) => isCount(m[k]))) {
      return `${c.cell}: not_merged is not the report's`;
    }
  }
  return null;
}

const usd = (x) => `$${x.toFixed(2)}`;
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

// One generation's figures, worded.
function generationEntry(cell, g) {
  const name = g.generation ?? "generation not on record";
  const spend = g.usd.n === 0 || g.usd.mean === null
    ? "no priced merged PR"
    : `${usd(g.usd.mean)} over ${g.usd.n} priced: ${CATEGORIES.map((c) => `${LABELS[c]} ${g.usd[c] === null ? "–" : usd(g.usd[c])}`).join(" · ")}`;
  const f = g.fail_rate;
  const failed = f.ruled === 0 || f.rate === null
    ? `no Ruling yet, ruled 0 of ${f.merged}`
    : `${(f.rate * 100).toFixed(1)}%: ${f.failed} failed, ruled ${f.ruled} of ${f.merged}`;
  const work = g.work_time.n === 0 || g.work_time.mean_minutes === null
    ? "no timed merged PR"
    : `${g.work_time.mean_minutes.toFixed(1)} min over ${g.work_time.n} timed`;
  return {
    title: `${cell} · ${name}`,
    figures: [
      { label: "merged PRs", text: String(g.merged_prs) },
      { label: "$ per merged PR", text: spend },
      { label: "first review failed", text: failed },
      { label: "Work time per merged PR", text: work },
      { label: "counts", text: `${g.unpriced} unpriced · ${g.untimed} untimed · ${g.rescued} rescued` },
    ],
  };
}

// A Cell's spend on work that merged nothing, worded, and the PRs it counts in neither.
function notMergedLines(m) {
  const where = `${plural(m.closed_prs, "PR")} closed unmerged, ${plural(m.no_pr_rows, "implementer run")} with no PR`;
  const spend = m.priced === 0 ? `nothing priced (${where})` : `${usd(m.usd)} over ${m.priced} priced (${where})`;
  return [
    { label: "spend that merged nothing", text: m.unpriced === 0 ? spend : `${spend}; ${m.unpriced} unpriced` },
    { label: "not counted", text: `${plural(m.open_prs, "PR")} still open · ${plural(m.unlisted_prs, "PR")} not in GitHub's list` },
  ];
}

/**
 * The Cost tab's model over `read`, readCostReportFile's answer (`{ status: "ok", report }`, `{ status: "missing" }`,
 * `{ status: "unreadable", why }` or `{ status: "malformed", why }`; an absent read is missing), with `baselineCell`
 * the run's Baseline Cell, the default where it is null. `{ state, note, source, cells, baselineNote }`: `note` the
 * words for a report the tab cannot draw, null otherwise; `source` the line naming the file, its `computed_at`
 * and its window; `cells` one entry per Cell, in the report's order, each with its `mark` (the Baseline Cell's,
 * null on every other), one entry per generation, newest first, `none` the words for a Cell with no generation,
 * and its spend on work that merged nothing; `baselineNote` the words when the Baseline Cell has no entry.
 */
export function computeCostTab({ read = null, baselineCell = null } = {}) {
  const baseline = baselineCell ?? DEFAULT_BASELINE_CELL;
  const empty = (state, note) => ({ state, note, source: null, cells: [], baselineNote: null });
  if (read === null || read.status === "missing") return empty("missing", `no cost report: ${FILE} is not there yet; metrics-refresh writes it`);
  if (read.status === "unreadable") return empty("unreadable", `cost report not read: ${FILE}: ${read.why}`);
  if (read.status === "malformed") return empty("malformed", `cost report not read: ${FILE} is malformed: ${read.why}`);
  const r = read.report;
  const cells = r.cells.map((c) => ({
    cell: c.cell,
    mark: c.cell === baseline ? "Baseline Cell" : null,
    entries: c.generations.map((g) => generationEntry(c.cell, g)),
    none: c.generations.length === 0 ? "no merged PR in the window" : null,
    notMerged: notMergedLines(c.not_merged),
  }));
  return {
    state: "ok",
    note: cells.length === 0 ? "no implementer Cell in the report's window" : null,
    source: `${FILE}, computed ${r.computed_at} · window from ${r.window_start ?? "no implementer row naming a Cell"}`,
    cells,
    baselineNote: cells.length === 0 || cells.some((c) => c.mark !== null) ? null : `the Baseline Cell ${baseline} has no entry in the report`,
  };
}
