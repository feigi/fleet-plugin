// A run's records and each reviewed PR's review evidence, as files the
// Close-out PR commits under docs/metrics/ — the one place that names them.
//
//   docs/metrics/runs/<stamp>/ledger.md, phase0.json, closeout.json,
//                             plugin-version
//   docs/metrics/reviews/<pr>/<run>/review.json,
//                                   dispositions-fix-pr-<pr>[-x].json
//
// `<stamp>` is the ledger archive's own (`ledger.<stamp>.md`, archiveStamp()
// in ledger-grammar.mjs), and the three files under it are the archives
// `ledger.mjs rotate` leaves beside the ledger: `ledger.<stamp>.md`,
// `phase0.<stamp>.json` and `closeout.<stamp>.json`. The phase-0 receipt is
// committed with its `recipe` step's output withheld: that output is the
// Recipe's command lines, and a command can carry an environment assignment,
// a secret among them. A phase-0 archive that cannot be read as JSON cannot be
// withheld from, so it is not committed. `plugin-version` is one line, the
// `pluginVersion` that run's phase-0 receipt recorded from the instruments
// pin; a receipt that records none gets no file. `<run>` is the review's run
// root (`run-` and eight characters), `<scratch>/pr<pr>/<run>/`, and a Charges
// file goes into the run its own `run` field names. A review.json is committed
// with its `install` record's command and log end withheld, for the receipt's
// reason, and the command withheld too where the review's own text quotes it;
// one that cannot be read as JSON is not committed.
//
// isRunRecord() is the allowlist: the commit step stages only paths it
// accepts, as isPlainFile() files, finisher-scope.mjs classifies only those as
// data beside the metrics TSVs, and main-checkout.mjs leaves the plain files
// among them out of its snapshot as the run's own bookkeeping. A file of any
// other name under those directories — a recipe, a transcript, a brief — is
// never staged. reviewTargets() is the one mapping from a scratch entry to the
// paths its evidence is committed under: gather() copies along it, and
// reclaim-scratch.mjs keeps a merged PR's evidence until origin/main holds
// every one of them.
//
// A record file whose commit never happened is not left in the checkout, where
// it could refuse the next fast-forward, and is not dropped, since its source
// can be overwritten: holdRecords() moves it to `.fleet/held-records/`, under
// the path it is committed at, and gather() and the commit flow put it back
// (restoreHeld()) until `origin/main` holds it.
//
// Zero deps: node builtins and sibling scripts only.

import { chmodSync, copyFileSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

export const RUNS_DIR = "docs/metrics/runs";
export const REVIEWS_DIR = "docs/metrics/reviews";
export const RECORD_DIRS = Object.freeze([RUNS_DIR, REVIEWS_DIR]);
export const PLUGIN_VERSION = "plugin-version";

const STAMP = "[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{6}Z";
const RUN_ROOT = /^run-[A-Za-z0-9]{8}$/;
const RUN_RECORD = new RegExp(`^${RUNS_DIR}/${STAMP}/(?:ledger\\.md|phase0\\.json|closeout\\.json|${PLUGIN_VERSION})$`);
const RUN_DIR = new RegExp(`^${RUNS_DIR}/(${STAMP})/`);
const REVIEW_RECORD = new RegExp(`^${REVIEWS_DIR}/([1-9][0-9]*)/run-[A-Za-z0-9]{8}/(?:review\\.json|dispositions-fix-pr-\\1(?:-[a-z])?\\.json)$`);
// The archives `ledger.mjs rotate` leaves beside the ledger, by stamp, and the
// name each takes under docs/metrics/runs/<stamp>/.
const ARCHIVE = new RegExp(`^(?:ledger\\.(${STAMP})\\.md|phase0\\.(${STAMP})\\.json|closeout\\.(${STAMP})\\.json)$`);
const PR_ENTRY = /^pr([1-9][0-9]*)$/;
const DISPOSITIONS_ENTRY = /^dispositions-fix-pr-([1-9][0-9]*)(?:-[a-z])?\.json$/;

/** Whether `path` (repository-relative, `/`-separated) is a run record or review evidence file the Close-out PR may commit. */
export const isRunRecord = (path) => RUN_RECORD.test(path) || REVIEW_RECORD.test(path);

// The lstat of `path` when it is a regular file — never a symlink's target —
// else null; an absent path is null, any other failure throws.
const fileStat = (path) => {
  try {
    const st = lstatSync(path);
    return st.isFile() ? st : null;
  } catch (e) {
    if (e.code === "ENOENT") return null;
    throw e;
  }
};

const isFile = (path) => fileStat(path) !== null;

/** Whether `path` is a regular file with no executable bit: the only kind of run record a commit carries. */
export const isPlainFile = (path) => {
  const st = fileStat(path);
  return st !== null && (st.mode & 0o111) === 0;
};

/** What the committed phase-0 receipt holds in place of its `recipe` step's output. */
export const RECIPE_WITHHELD = "withheld: the Recipe's command lines can carry environment assignments";

/** What a committed review.json holds in place of its `install` record's command and log end. */
export const INSTALL_WITHHELD = "withheld: the Install step's command and its log can carry secrets";

// Withholds from a parsed review.json, in place, the Install command and the
// end of its log, and the command where the review's own text quotes it: the
// suite verdict's reason and the finding installFinding() files. What an agent
// wrote is kept as it is. False when there was nothing to withhold.
function withholdInstall(review) {
  const install = review?.install;
  if (!install?.command && !install?.logTail) return false;
  if (install.command) {
    const hide = (text) => text.replaceAll(`\`${install.command}\``, `\`${INSTALL_WITHHELD}\``);
    if (review.suiteVerdict?.reason) review.suiteVerdict.reason = hide(review.suiteVerdict.reason);
    for (const f of review.survived ?? []) {
      if (f.dimension === "install") Object.assign(f, { claim: hide(f.claim), evidence: hide(f.evidence) });
    }
    install.command = INSTALL_WITHHELD;
  }
  if (install.logTail) install.logTail = INSTALL_WITHHELD;
  return true;
}

/**
 * The run records `fleetDir` holds: `{copies: [{from, to}], writes: [{to,
 * text}], notes}`, `to` repository-relative. A phase-0 archive is written with
 * its `recipe` step's output withheld, and one that cannot be read as JSON is
 * left out, with a note. Throws when `fleetDir` cannot be listed or a phase-0
 * archive cannot be read.
 */
export function runArchives(fleetDir) {
  const copies = [];
  const writes = [];
  const notes = [];
  for (const name of readdirSync(fleetDir).sort()) {
    const m = ARCHIVE.exec(name);
    if (m === null) continue;
    const from = join(fleetDir, name);
    if (!isFile(from)) continue;
    const [stamp, file] = m[1] ? [m[1], "ledger.md"] : m[2] ? [m[2], "phase0.json"] : [m[3], "closeout.json"];
    const dir = `${RUNS_DIR}/${stamp}`;
    if (file !== "phase0.json") {
      copies.push({ from, to: `${dir}/${file}` });
      continue;
    }
    const text = readFileSync(from, "utf8");
    let receipt;
    try {
      receipt = JSON.parse(text);
    } catch {
      // Not the parser's message: it can quote the receipt's own bytes.
      notes.push(`${from} not committed: it is not JSON, so its recipe step cannot be withheld`);
      continue;
    }
    const recipe = receipt?.steps?.recipe;
    if (recipe !== null && typeof recipe === "object" && "output" in recipe) recipe.output = RECIPE_WITHHELD;
    writes.push({ to: `${dir}/phase0.json`, text: `${JSON.stringify(receipt, null, 2)}\n` });
    const version = receipt?.pluginVersion;
    if (typeof version === "string" && /^[^\s]+$/.test(version)) writes.push({ to: `${dir}/${PLUGIN_VERSION}`, text: `${version}\n` });
  }
  return { copies, writes, notes };
}

/**
 * The paths a scratch entry's review evidence is committed under, as
 * `{targets: [{from, to}], notes}`. `pr<M>/` gives each `<run>/review.json`
 * under it; `dispositions-fix-pr-<M>[-x].json` gives itself, in the run its
 * `run` field names, or a note when it names none. Any other entry gives
 * nothing. Throws when the entry cannot be read.
 */
export function reviewTargets(path, name) {
  const pr = PR_ENTRY.exec(name);
  if (pr !== null) {
    let runs;
    try {
      runs = readdirSync(path, { withFileTypes: true });
    } catch (e) {
      if (e.code === "ENOTDIR") return { targets: [], notes: [] };
      throw e;
    }
    const targets = runs
      .filter((d) => d.isDirectory() && RUN_ROOT.test(d.name) && isFile(join(path, d.name, "review.json")))
      .map((d) => ({ from: join(path, d.name, "review.json"), to: `${REVIEWS_DIR}/${pr[1]}/${d.name}/review.json` }))
      .sort((a, b) => (a.to < b.to ? -1 : 1));
    return { targets, notes: [] };
  }
  const d = DISPOSITIONS_ENTRY.exec(name);
  if (d === null || !isFile(path)) return { targets: [], notes: [] };
  let run;
  try {
    run = JSON.parse(readFileSync(path, "utf8")).run;
  } catch (e) {
    return { targets: [], notes: [`${path} names no review run: ${e.message}`] };
  }
  if (typeof run !== "string" || !RUN_ROOT.test(run)) return { targets: [], notes: [`${path} names no review run: run is ${JSON.stringify(run ?? null)}`] };
  return { targets: [{ from: path, to: `${REVIEWS_DIR}/${d[1]}/${run}/${name}` }], notes: [] };
}

/**
 * Every review evidence file under `scratch`, where reviewTargets() puts it:
 * `{copies: [{from, to}], writes: [{to, text}], notes}`. A review.json whose
 * `install` holds the Recipe's command or the log's end is a write with both
 * withheld, and one that cannot be read as JSON is left out, with a note.
 * An absent scratch root holds none; one that cannot be listed throws.
 */
export function reviewEvidence(scratch) {
  let names;
  try {
    names = readdirSync(scratch).sort();
  } catch (e) {
    if (e.code === "ENOENT") return { copies: [], writes: [], notes: [] };
    throw e;
  }
  const copies = [];
  const writes = [];
  const notes = [];
  for (const name of names) {
    const found = reviewTargets(join(scratch, name), name);
    notes.push(...found.notes);
    for (const target of found.targets) {
      if (!target.to.endsWith("/review.json")) {
        copies.push(target);
        continue;
      }
      const text = readFileSync(target.from, "utf8");
      let review;
      try {
        review = JSON.parse(text);
      } catch {
        // Not the parser's message: it can quote the review's own bytes.
        notes.push(`${target.from} not committed: it is not JSON, so its install record cannot be withheld`);
        continue;
      }
      if (withholdInstall(review)) writes.push({ to: target.to, text: `${JSON.stringify(review, null, 2)}\n` });
      else copies.push(target);
    }
  }
  return { copies, writes, notes };
}

// Clears `to` for a write, so a symlink there is replaced rather than written
// through.
const place = (to) => {
  mkdirSync(dirname(to), { recursive: true });
  rmSync(to, { force: true });
  return to;
};

const copyPlain = (from, to) => {
  copyFileSync(from, place(to));
  chmodSync(to, 0o644);
};

// What a failed child said, or how it ended when it said nothing.
const said = (r) => [r.stdout, r.stderr].filter(Boolean).join("\n") || r.how;

// The holding area.
const heldRoot = (fleetDir) => join(fleetDir, "held-records");

// Every record file the holding area holds, by its repository-relative path.
function heldRecords(fleetDir) {
  const root = heldRoot(fleetDir);
  let names;
  try {
    names = readdirSync(root, { recursive: true });
  } catch (e) {
    if (e.code === "ENOENT") return [];
    throw e;
  }
  return names.filter((name) => isRunRecord(name) && isFile(join(root, name))).sort();
}

/**
 * Copies each held record file back into the checkout at `cwd`, which `git`
 * runs in, except one `origin/main` holds with the same content: that one is
 * dropped from the holding area. `git` answers with its output trimmed.
 * Returns how many it put back.
 */
export function restoreHeld({ git, cwd, fleetDir }) {
  const paths = heldRecords(fleetDir);
  if (paths.length === 0) return 0;
  // Each entry is `<mode> <type> <id>\t<path>`. An unreadable origin/main holds nothing.
  const tree = git(["ls-tree", "-r", "-z", "origin/main", "--", ...RECORD_DIRS]);
  const onMain = new Map();
  for (const entry of tree.status === 0 ? tree.stdout.split("\0").filter(Boolean) : []) {
    const [meta, path] = entry.split("\t");
    onMain.set(path, meta.split(" ")[2]);
  }
  let restored = 0;
  for (const path of paths) {
    const held = join(heldRoot(fleetDir), path);
    if (onMain.has(path) && git(["hash-object", `--path=${path}`, held]).stdout === onMain.get(path)) {
      rmSync(held);
    } else {
      copyPlain(held, join(cwd, path));
      restored += 1;
    }
  }
  return restored;
}

/**
 * Takes a commit that never happened off the checkout at `cwd`, which `git`
 * runs in: unstages the record files recordChanges() allows and the `tsvs`,
 * then moves those record files to the holding area, leaving a tracked one as
 * HEAD has it. The `tsvs` keep what the work tree holds. Every file is copied
 * before any is removed. Returns the lines saying what was held and what could
 * not be done; it does not throw.
 */
export function holdRecords({ git, cwd, fleetDir, tsvs }) {
  const records = recordChanges(git, cwd);
  if (records.error) return [`not held: ${records.error}`];
  const lines = [];
  const paths = records.allowed;
  // Never with no path: that would reset the whole index.
  if (paths.length + tsvs.length > 0) {
    const reset = git(["reset", "-q", "--", ...paths, ...tsvs]);
    if (reset.status !== 0) lines.push(`not unstaged: git reset failed: ${said(reset)}`);
  }
  if (paths.length === 0) return lines;
  const root = heldRoot(fleetDir);
  try {
    for (const path of paths) copyPlain(join(cwd, path), join(root, path));
  } catch (e) {
    return [...lines, `not held: ${e.message}`];
  }
  lines.push(`held ${paths.length} record file(s) in ${root} until origin/main holds them`);
  const tree = git(["ls-tree", "-r", "-z", "--name-only", "HEAD", "--", ...paths]);
  if (tree.status !== 0) return [...lines, `not removed: git ls-tree HEAD failed: ${said(tree)}`];
  const tracked = new Set(tree.stdout.split("\0").filter(Boolean));
  const kept = [];
  for (const path of paths) {
    if (tracked.has(path)) continue;
    try {
      rmSync(join(cwd, path), { force: true });
    } catch (e) {
      kept.push(e.message);
    }
  }
  if (tracked.size > 0) {
    const back = git(["restore", "--source=HEAD", "--worktree", "--", ...tracked]);
    if (back.status !== 0) kept.push(`git restore failed: ${said(back)}`);
  }
  if (kept.length > 0) lines.push(`not removed: ${kept.join("; ")}`);
  return lines;
}

/**
 * Puts the held record files back into the checkout at `cwd`, which `git` runs
 * in, then copies every run archive in `fleetDir` and every review evidence
 * file under `scratch` there, plain mode 0644, replacing what is there: a file
 * already committed comes back byte for byte, so git sees only what is new. A
 * source wins over a held copy of the same path, which is updated to match it.
 * The lines it returns say what was gathered; it throws on a directory it
 * cannot list or a file it cannot copy.
 */
export function gather({ git, cwd, fleetDir, scratch }) {
  const runs = runArchives(fleetDir);
  const reviews = reviewEvidence(scratch);
  const held = restoreHeld({ git, cwd, fleetDir });
  for (const { from, to } of [...runs.copies, ...reviews.copies]) copyPlain(from, join(cwd, to));
  for (const { to, text } of [...runs.writes, ...reviews.writes]) {
    const abs = join(cwd, to);
    writeFileSync(place(abs), text);
    chmodSync(abs, 0o644);
  }
  // A held copy follows its source, so a later restore never puts back older bytes.
  for (const { to } of [...runs.copies, ...reviews.copies, ...runs.writes, ...reviews.writes]) {
    const copy = join(heldRoot(fleetDir), to);
    if (isFile(copy)) copyPlain(join(cwd, to), copy);
  }
  return [
    `${runs.copies.length + runs.writes.length} run record file(s) from ${fleetDir}`,
    `${reviews.copies.length + reviews.writes.length} review evidence file(s) from ${scratch}`,
    ...(held > 0 ? [`${held} held record file(s) from ${heldRoot(fleetDir)}`] : []),
    ...runs.notes,
    ...reviews.notes,
  ];
}

/**
 * The run records among `paths` whose run left no close-out receipt
 * (`closeout.<stamp>.json`) in `fleetDir`. A run that closed out leaves its
 * records to the next run's close-out; phase 0's catch-up commits for the
 * others.
 */
export function unclosedRecords(fleetDir, paths) {
  return paths.filter((path) => {
    const m = RUN_DIR.exec(path);
    return m !== null && !isFile(join(fleetDir, `closeout.${m[1]}.json`));
  });
}

/** The output line naming a path recordChanges() refused. */
export const refusedLine = (path) => `not staged, not a run record isRunRecord() allows: ${path}`;

/**
 * What the commit may stage under RECORD_DIRS in the checkout at `cwd`, which
 * `git` runs in: `{allowed, refused}`, each a list of repository-relative
 * paths, or `{error}`; it does not throw. The candidates are what `git ls-files --others
 * --modified --exclude-standard` lists there, and what the index already
 * holds staged there, as an earlier plugin's failed commit left it.
 * Only a regular file isRunRecord() accepts, with no executable bit, is
 * allowed; anything else — another name, a symlink, an executable, a
 * deletion — is refused, so a commit never carries it.
 */
export function recordChanges(git, cwd) {
  const paths = [];
  for (const args of [["ls-files", "-z", "--others", "--modified", "--exclude-standard"], ["diff", "--cached", "--name-only", "--no-renames", "-z"]]) {
    const r = git([...args, "--", ...RECORD_DIRS]);
    if (r.status !== 0) return { error: `git ${args[0]} -- ${RECORD_DIRS.join(" ")} failed: ${said(r)}` };
    paths.push(...r.stdout.split("\0").filter(Boolean));
  }
  const allowed = [];
  const refused = [];
  try {
    for (const path of new Set(paths)) {
      (isRunRecord(path) && isPlainFile(join(cwd, path)) ? allowed : refused).push(path);
    }
  } catch (e) {
    return { error: `cannot read the record files: ${e.message}` };
  }
  return { allowed, refused };
}
