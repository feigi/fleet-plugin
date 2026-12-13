#!/usr/bin/env node
// Extracts `path_n` (count of earlier Pulls on a ticket's paths) per ticket from the research script of issue #4588,
// `docs/research/area-history-inputs-derive.mjs` on branch origin/research/area-history-inputs of the sampling clone, and writes
// analysis/path-n.json for derive.mjs. Offline: gh is not on the child's PATH, and the script is given the issue cache it
// already filled (<tmpdir>/area-history-inputs-cache); a missing issue makes it exit 1 and this script fail.
//
// The research script prints markdown only and keeps `path_n` in a module-level array (`allRows`, row.inp.path_n), so this
// script runs the research script's own source, unchanged, up to the line that finishes the history joins
// (`const STRICT_HIST = ...`), then appends one line that dumps `allRows`. The research script derives ROOT as two directories
// above itself, so the copy runs inside analysis/.path-n-work/ with `plugin`, `docs/metrics` and `.git` symlinked to the
// sampling clone; the work directory is removed afterwards. Nothing is written outside analysis/.
//
//   node analysis/path-n-extract.mjs [--clone /tmp/wf4589-sample] [--ref origin/research/area-history-inputs] [--cache DIR]

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SCRIPT = "docs/research/area-history-inputs-derive.mjs";
const CUT = "const STRICT_HIST = deriveHistory(allRows, true);";
const args = process.argv.slice(2);
const opt = { clone: "/tmp/wf4589-sample", ref: "origin/research/area-history-inputs", cache: path.join(os.tmpdir(), "area-history-inputs-cache") };
for (let i = 0; i < args.length; i += 2) {
  const k = args[i].replace(/^--/, "");
  if (!(k in opt) || args[i + 1] === undefined) { console.error(`unknown or incomplete option ${args[i]}`); process.exit(2); }
  opt[k] = path.resolve(args[i + 1]);
}
const git = (...a) => spawnSync("git", ["-C", opt.clone, ...a], { encoding: "utf8", maxBuffer: 1 << 28 });
const src = git("show", `${opt.ref}:${SCRIPT}`);
if (src.status !== 0) { console.error(`git show ${opt.ref}:${SCRIPT} failed: ${src.stderr.trim()}`); process.exit(1); }
const at = src.stdout.indexOf(CUT);
if (at < 0 || src.stdout.indexOf(CUT, at + 1) >= 0) { console.error(`cut line not found exactly once in the research script: ${CUT}`); process.exit(1); }
const head = git("rev-parse", "HEAD").stdout.trim();
const refSha = git("rev-parse", opt.ref).stdout.trim();
const scriptBlob = git("rev-parse", `${opt.ref}:${SCRIPT}`).stdout.trim();

const work = path.join(HERE, ".path-n-work");
fs.rmSync(work, { recursive: true, force: true });
try {
  fs.mkdirSync(path.join(work, "docs", "research"), { recursive: true });
  fs.symlinkSync(path.join(opt.clone, "plugin"), path.join(work, "plugin"));
  fs.symlinkSync(path.join(opt.clone, "docs", "metrics"), path.join(work, "docs", "metrics"));
  fs.symlinkSync(path.join(opt.clone, ".git"), path.join(work, ".git"));
  const body = `${src.stdout.slice(0, at + CUT.length)}\nprocess.stdout.write(JSON.stringify(allRows.map((r) => ({ ticket: String(r.ticket), cell: r.cell, session: r.session, path_n: r.inp.path_n, dir_n: r.inp.dir_n, area_n: r.inp.area_n }))));\n`;
  const file = path.join(work, SCRIPT);
  fs.writeFileSync(file, body);
  const env = { PATH: `${path.dirname(process.execPath)}:/usr/bin:/bin`, HOME: os.homedir() };
  const r = spawnSync(process.execPath, [file, "--cache", opt.cache], { encoding: "utf8", env, maxBuffer: 1 << 28 });
  if (r.status !== 0) { console.error(`research script failed (exit ${r.status}): ${r.stderr.trim().slice(0, 2000)}`); process.exitCode = 1; }
  else {
    const rows = JSON.parse(r.stdout);
    const values = {};
    for (const x of rows) values[x.ticket] = x.path_n;
    const out = {
      source: {
        script: `${SCRIPT} @ ${opt.ref} (${refSha}), blob ${scriptBlob}, sha256 of the executed text ${crypto.createHash("sha256").update(body).digest("hex")}`,
        cutAfter: CUT,
        definition: "path_n = count of counted Pulls of the Fit's set (any Cell, any generation, run_date <= 2026-10-31) of another ticket whose session id is strictly earlier than this Pull's and whose ticket names one of this ticket's paths (area-history-inputs-derive.mjs lines 311-343)",
        samplingClone: opt.clone, samplingCloneHead: head, issueCache: opt.cache,
        population: `${rows.length} Pulls (newest-generation, counted, merged, slow-high or task-high, run_date <= 2026-10-31)`,
      },
      values,
    };
    fs.writeFileSync(path.join(HERE, "path-n.json"), `${JSON.stringify(out, null, 1)}\n`);
    console.log(`wrote analysis/path-n.json: ${rows.length} Pulls, ${new Set(rows.map((x) => x.ticket)).size} tickets`);
  }
} finally {
  fs.rmSync(work, { recursive: true, force: true });
}
