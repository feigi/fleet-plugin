// The Baseline Cell setting: the Cell a repository names as the one a Pull
// dispatches and the quality floor reads. Phase 0 works it out once per run (phase0.mjs) and records it in
// the receipt as `baselineCell`. A Pull takes the receipt's, else the value
// saved here, else DEFAULT_BASELINE_CELL; the board also reads the held receipt
// between runs, and marks no Cell where none is known (phase0-receipt.mjs's
// baselineCellFromReceipt and boardBaselineCell).
//
// The saved value is `.fleet/baseline-cell.json`, `{ "cell": "<cell>" }`: a valid
// `--baseline-cell` argument is saved and binds every later run until a run
// names another. A value is valid when it is a Cell (CELL) that has an
// implementer definition.
//
// A run that has neither a valid argument nor a valid saved value starts from
// the Cell its operator's omp `task` role carries: `task-<level>`, <level> the
// level suffix of `modelRoles.task`, an omp abbreviation of a level (`:med`) counting as the
// full level it runs at (task-role-baseline.mjs's taskRoleBaseline).
// Deleting the saved file is the only way back to it once a value is saved.
//
// A Baseline Cell the install cannot run is replaced for the run by the nearest level
// of its role the install runs and has a definition for (defaultCellOf), over what
// the install runs (readInstall).
//
// Zero deps: node builtins and sibling modules only.

import { mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { CELL, CELL_DEF, DEFAULT_BASELINE_CELL } from "./ledger-grammar.mjs";
import { OMP_READ_TIMEOUT_MS, catalogEntry, implementerCell, readOmpConfigValue, readOmpModelCatalog, resolveRole } from "./tier-roles.mjs";

/** The saved value's file name, in the run's `.fleet/`. */
export const BASELINE_FILE = "baseline-cell.json";

// The implementer definitions the install ships: the directory the Cells a Baseline Cell may name are read from.
const SHIPPED_AGENTS = join(dirname(fileURLToPath(import.meta.url)), "..", "agents");

/**
 * The Cells an implementer definition exists for in `agents`: `{ cells, why }`, `cells` a Set and `why` null, or,
 * when the directory cannot be listed, `cells` empty and `why` saying so, so that no value is blamed for it.
 */
export function definedCells(agents = SHIPPED_AGENTS) {
  try {
    return { cells: new Set(readdirSync(agents).map((file) => file.replace(/\.agent\.md$/, "")).filter((name) => CELL_DEF.test(name)).map((name) => name.slice("fleet-implementer-".length))), why: null };
  } catch (e) {
    return { cells: new Set(), why: `${agents} cannot be listed (${e.code ?? e.message})` };
  }
}

/** Whether `value` is a valid Baseline Cell: a Cell with an implementer definition in `defined` (definedCells's `cells`). */
export const isBaselineCell = (value, defined) => typeof value === "string" && CELL.test(value) && defined.has(value);

/**
 * The value saved in `fleetDir`'s `baseline-cell.json`: `{ state: "none" }` for no file, `{ state: "ok", cell }` for
 * a valid Baseline Cell, or `{ state: "invalid", why }` for a file that cannot be read or parsed, holds no string
 * `cell`, or names a Cell that is no valid Baseline Cell.
 */
export function readSavedBaseline(fleetDir, defined = definedCells().cells) {
  const file = join(fleetDir, BASELINE_FILE);
  let text;
  try {
    text = readFileSync(file, "utf8");
  } catch (e) {
    return e.code === "ENOENT" ? { state: "none" } : { state: "invalid", why: `${file} cannot be read (${e.code ?? e.message})` };
  }
  let saved;
  try { saved = JSON.parse(text); } catch { return { state: "invalid", why: `${file} is not JSON` }; }
  const cell = saved !== null && typeof saved === "object" ? saved.cell : undefined;
  if (typeof cell !== "string") return { state: "invalid", why: `${file} holds no string \`cell\`` };
  if (!isBaselineCell(cell, defined)) return { state: "invalid", why: `${file} names ${JSON.stringify(cell)}, which is not a Cell with an implementer definition` };
  return { state: "ok", cell };
}

/** Saves `cell` as the Baseline Cell of every later run, through a temp file and a rename. */
export function saveBaseline(fleetDir, cell) {
  const file = join(fleetDir, BASELINE_FILE);
  mkdirSync(fleetDir, { recursive: true });
  writeFileSync(`${file}.tmp`, `${JSON.stringify({ cell }, null, 2)}\n`);
  renameSync(`${file}.tmp`, file);
}

/**
 * The Baseline Cell a run starts with and where it came from, once, off the argument, the saved value and what the
 * install runs. Never refuses and never asks. `arg` is `--baseline-cell`'s value or null; `saved` is
 * readSavedBaseline's answer; `defined` is definedCells's `cells`; `derive()` is task-role-baseline.mjs's taskRoleBaseline answer, called only
 * when neither the argument nor the saved value is a valid Cell; `substitute(cell)` is the Cell the install runs in its
 * place (defaultCellOf over the install read), `cell` itself where it runs it.
 *
 * A valid argument is the configured Cell and is to be saved (`save`); an invalid one is a notice, is not saved, and
 * the run goes on to the saved value, else the Cell the `task` role derives; an invalid saved value is a notice and
 * the run uses the derived Cell, the file left as it is. A Cell the install cannot run is resolved to the nearest
 * level it can, and a notice names both; a saved value stays as configured.
 * @returns {{ cell: string, source: string, save: string|null, notices: string[] }}
 */
export function resolveBaselineCell({ arg, saved, defined, derive, substitute }) {
  const notices = [];
  let configured = null;
  let source = null;
  let save = null;
  let derived = false;
  if (arg !== null) {
    if (isBaselineCell(arg, defined)) {
      configured = arg;
      source = "--baseline-cell";
      save = arg;
    } else {
      notices.push(`--baseline-cell ${JSON.stringify(arg)} is not a Cell with an implementer definition: ignored, and not saved`);
    }
  }
  if (configured === null) {
    if (saved.state === "ok") {
      configured = saved.cell;
      source = "the saved value";
    } else {
      const role = derive();
      if (saved.state === "invalid") notices.push(`the saved Baseline Cell is invalid (${saved.why}): this run uses ${role.cell}, from the task role, and the file is left as it is`);
      notices.push(...role.notices);
      configured = role.cell;
      source = "the task role";
      derived = true;
    }
  }
  const cell = substitute(configured);
  if (cell !== configured) {
    notices.push(`the install does not run ${configured}: this run's Baseline Cell is ${cell}, the nearest level it runs${derived ? "" : ` (${configured} stays as configured)`}`);
    source = `the substitute for ${configured}, from ${source}`;
  }
  return { cell, source, save, notices };
}

// ── what the install runs ────────────────────────────────────────────────────

/** The roles a Cell names, cheapest first. */
const ROLES_BY_PRICE = Object.freeze(["smol", "task", "slow"]);
// The levels a Cell can name, by effort, lowest first: the order a role's ladder is read in.
const LEVELS = Object.freeze(CELL.source.match(/\)-\(([^)]*)\)/)[1].split("|"));
/** A level's place in effort order, lowest first; -1 for a string that is no level. */
export const rank = (level) => LEVELS.indexOf(level);

/**
 * What this install can run: `ladders`, per role, the levels its `modelRoles` target runs at in omp's model catalog,
 * by effort, lowest first ([] for a role that resolves to no model or to one the catalog does not list); `models`,
 * per role, the model it resolves to (null for a role that resolves to none); `defined`, the Cells an implementer
 * definition exists for. `definitions` is the agents directory's file names. A Cell whose level its role's ladder
 * lacks is unrunnable here (isRunnable): omp would lower the level silently.
 */
function installOf({ modelRoles, catalog, definitions }) {
  const models = Object.fromEntries(ROLES_BY_PRICE.map((role) => [role, resolveRole(role, modelRoles)]));
  const ladders = Object.fromEntries(ROLES_BY_PRICE.map((role) => {
    const thinking = models[role] === null ? null : catalogEntry(models[role], catalog)?.thinking;
    return [role, Array.isArray(thinking) ? LEVELS.filter((l) => thinking.includes(l)) : []];
  }));
  return { ladders, models, defined: new Set(definitions.map(implementerCell).filter((c) => c !== null)) };
}

/**
 * Whether `install` (installOf's, or null where it was not read) runs `cell`: its level is on its role's ladder. An
 * install that was not read holds nothing unrunnable, so every Cell is runnable there. Throws on a string that is no
 * Cell, which no install can answer for.
 */
function isRunnable(install, cell) {
  const parsed = CELL.exec(cell);
  if (parsed === null) throw new TypeError(`isRunnable: ${JSON.stringify(cell)} is not a Cell`);
  return install === null || install.ladders[parsed[1]].includes(parsed[2]);
}

/**
 * The Cell a Pull runs for `baseline`, the run's Baseline Cell: `baseline` itself while `install` (installOf's, or
 * null) runs it, else the nearest level of its role that the install runs and has an implementer definition for —
 * downward first, the direction omp lowers to, then upward. `baseline` again when its role has no such level.
 */
export function defaultCellOf(install, baseline = DEFAULT_BASELINE_CELL) {
  if (isRunnable(install, baseline)) return baseline;
  const [, role, level] = CELL.exec(baseline);
  const usable = install.ladders[role].filter((l) => install.defined.has(`${role}-${l}`));
  const at = usable.findLast((l) => rank(l) < rank(level)) ?? usable.find((l) => rank(l) > rank(level));
  return at === undefined ? baseline : `${role}-${at}`;
}

/**
 * What the install runs, off `modelRoles` (`omp config get modelRoles --json`, or the JSON file `modelRoles` names),
 * omp's model catalog (`omp models --json`, or the JSON file `catalog` names) and the implementer definitions in the
 * `agents` directory: `{ install, why: null }` with installOf's answer, or `{ install: null, why }` where a read fails
 * or does not answer in OMP_READ_TIMEOUT_MS, `modelRoles` is no record or the catalog has no `models` list. Never
 * throws.
 */
export function readInstall({ modelRoles: modelRolesPath = null, catalog: catalogPath = null, agents = SHIPPED_AGENTS } = {}) {
  const kind = (v) => (v === undefined ? "absent" : v === null ? "null" : Array.isArray(v) ? "an array" : `a ${typeof v}`);
  try {
    const modelRoles = modelRolesPath === null
      ? readOmpConfigValue("modelRoles", { timeout: OMP_READ_TIMEOUT_MS })
      : JSON.parse(readFileSync(modelRolesPath, "utf8"));
    const catalog = catalogPath === null
      ? readOmpModelCatalog({ timeout: OMP_READ_TIMEOUT_MS })
      : JSON.parse(readFileSync(catalogPath, "utf8"));
    if (typeof modelRoles !== "object" || modelRoles === null || Array.isArray(modelRoles)) {
      throw new Error(`modelRoles is ${kind(modelRoles)}, not a record of role to model`);
    }
    if (!Array.isArray(catalog?.models)) throw new Error(`omp's model catalog has no models list (models: ${kind(catalog?.models)})`);
    return { install: installOf({ modelRoles, catalog, definitions: readdirSync(agents) }), why: null };
  } catch (e) {
    return { install: null, why: e.message };
  }
}
