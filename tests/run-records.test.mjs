// run-records.mjs: the allowlist of run records and review evidence the
// Close-out PR commits, and where each file in `.fleet/` and the scratch root
// is committed under docs/metrics/. Zero deps:
// `node --test tests/run-records.test.mjs`.

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tempDir } from "./support/temp-dir.mjs";
import { installFinding } from "../plugin/scripts/review-core.mjs";
import { gather, holdRecords, INSTALL_WITHHELD, isRunRecord, recordChanges, RECIPE_WITHHELD, reviewEvidence, reviewTargets, runArchives, unclosedRecords } from "../plugin/scripts/run-records.mjs";

const STAMP = "2026-11-01T172207Z";
const RUN = "run-a1B2c3D4";

test("isRunRecord accepts every run record and review evidence name gather() writes", () => {
  for (const path of [
    `docs/metrics/runs/${STAMP}/ledger.md`,
    `docs/metrics/runs/${STAMP}/phase0.json`,
    `docs/metrics/runs/${STAMP}/closeout.json`,
    `docs/metrics/runs/${STAMP}/plugin-version`,
    `docs/metrics/reviews/4175/${RUN}/review.json`,
    `docs/metrics/reviews/4175/${RUN}/dispositions-fix-pr-4175.json`,
    `docs/metrics/reviews/4175/${RUN}/dispositions-fix-pr-4175-b.json`,
  ]) assert.equal(isRunRecord(path), true, path);
});

test("isRunRecord refuses a recipe, a transcript, a brief and every other name or shape", () => {
  for (const path of [
    `docs/metrics/runs/${STAMP}/recipe.json`,
    "recipe.json",
    ".fleet/recipe.json",
    `docs/metrics/runs/${STAMP}/session.jsonl`,
    `docs/metrics/runs/${STAMP}/transcript.jsonl`,
    `docs/metrics/runs/${STAMP}/briefs/impl-4175.md`,
    `docs/metrics/runs/briefs.${STAMP}/impl-4175.md`,
    `docs/metrics/reviews/4175/${RUN}/brief.md`,
    `docs/metrics/reviews/4175/${RUN}/snapshot/x.mjs`,
    `docs/metrics/reviews/4175/${RUN}/dispositions-fix-pr-4176.json`,
    "docs/metrics/reviews/4175/run-short/review.json",
    "docs/metrics/reviews/0/run-a1B2c3D4/review.json",
    "docs/metrics/reviews/4175/review.json",
    "docs/metrics/runs/2026-11-01/ledger.md",
    `docs/metrics/runs/${STAMP}/nested/ledger.md`,
    `docs/metrics/runs/${STAMP}/`,
    `docs/runs/${STAMP}/ledger.md`,
    "docs/metrics/tier-outcomes.tsv",
    `docs/metrics/reviews/4175/${RUN}/dispositions-fix-pr-4175-bb.json`,
    "docs/metrics/runs/2026-11-01-02T172207Z/ledger.md",
    `docs/metrics/runs/${STAMP}/plugin-version.txt`,
    `docs/metrics/runs/${STAMP}/plugin-versions`,
  ]) assert.equal(isRunRecord(path), false, path);
});

test("runArchives maps each stamped archive to its run directory, withholds the phase-0 receipt's Recipe commands, and writes the version it recorded", () => {
  const fleet = tempDir("run-records-fleet-");
  const recipe = { status: "ok", at: "2026-11-01T17:22:07.000Z", output: "Recipe cache valid: true ; true ; API_TOKEN=s3cret-value ./run-tests.sh" };
  writeFileSync(join(fleet, `ledger.${STAMP}.md`), "ledger\n");
  writeFileSync(join(fleet, `phase0.${STAMP}.json`), JSON.stringify({ pluginVersion: "3.136.10", steps: { pin: { status: "ok", output: "pinned" }, recipe } }));
  writeFileSync(join(fleet, "closeout.2026-10-31T202750Z.json"), "{}");
  writeFileSync(join(fleet, "phase0.2026-10-30T083515Z.json"), JSON.stringify({ steps: {} }));
  writeFileSync(join(fleet, "phase0.2026-10-29T093307Z.json"), "{not json API_TOKEN=s3cret-value");
  writeFileSync(join(fleet, "ledger.2026-08-13-run442.md"), "old\n");
  writeFileSync(join(fleet, "ledger.2026-11-01-02T172207Z.md"), "not a stamp\n");
  writeFileSync(join(fleet, "ledger.md"), "live\n");
  writeFileSync(join(fleet, "recipe.json"), "{}");
  mkdirSync(join(fleet, `briefs.${STAMP}`));
  const got = runArchives(fleet);
  assert.deepEqual(got.copies.map((c) => [c.from.slice(fleet.length + 1), c.to]), [
    ["closeout.2026-10-31T202750Z.json", "docs/metrics/runs/2026-10-31T202750Z/closeout.json"],
    [`ledger.${STAMP}.md`, `docs/metrics/runs/${STAMP}/ledger.md`],
  ]);
  assert.deepEqual(got.writes.map((w) => w.to), [
    "docs/metrics/runs/2026-10-30T083515Z/phase0.json",
    `docs/metrics/runs/${STAMP}/phase0.json`,
    `docs/metrics/runs/${STAMP}/plugin-version`,
  ]);
  const [, receipt, version] = got.writes;
  assert.equal(receipt.text.includes("s3cret"), false, "no Recipe command reaches the committed receipt");
  assert.deepEqual(JSON.parse(receipt.text), { pluginVersion: "3.136.10", steps: { pin: { status: "ok", output: "pinned" }, recipe: { ...recipe, output: RECIPE_WITHHELD } } }, "everything else in the receipt is kept");
  assert.equal(version.text, "3.136.10\n");
  assert.equal(got.notes.length, 1);
  assert.match(got.notes[0], /phase0\.2026-10-29T093307Z\.json not committed: /);
  assert.equal(got.notes[0].includes("s3cret"), false, "the note quotes no byte of the unreadable receipt");
});

test("reviewTargets puts each review.json under its run and each Charges file under the run it names, and names one that names none", () => {
  const scratch = tempDir("run-records-scratch-");
  for (const dir of [RUN, "run-b2C3d4E5", "run-short", "run-a1B2c3D4extra", "merge-bot-3"]) {
    mkdirSync(join(scratch, "pr41", dir), { recursive: true });
    writeFileSync(join(scratch, "pr41", dir, "review.json"), "{}");
  }
  for (const entry of ["pr0", "pr041"]) {
    mkdirSync(join(scratch, entry, RUN), { recursive: true });
    writeFileSync(join(scratch, entry, RUN, "review.json"), "{}");
  }
  writeFileSync(join(scratch, "dispositions-fix-pr-41.json"), JSON.stringify({ run: RUN }));
  writeFileSync(join(scratch, "dispositions-fix-pr-41-bb.json"), JSON.stringify({ run: RUN }));
  writeFileSync(join(scratch, "dispositions-fix-pr-41-b.json"), JSON.stringify({ run: "elsewhere" }));
  writeFileSync(join(scratch, "dispositions-fix-pr-41-c.json"), "{not json");
  assert.deepEqual(reviewTargets(join(scratch, "pr41"), "pr41").targets.map((t) => t.to), [`docs/metrics/reviews/41/${RUN}/review.json`, "docs/metrics/reviews/41/run-b2C3d4E5/review.json"]);
  assert.deepEqual(reviewTargets(join(scratch, "dispositions-fix-pr-41.json"), "dispositions-fix-pr-41.json").targets.map((t) => t.to), [`docs/metrics/reviews/41/${RUN}/dispositions-fix-pr-41.json`]);
  const got = reviewEvidence(scratch);
  assert.deepEqual(got.copies.map((c) => c.to).sort(), [`docs/metrics/reviews/41/${RUN}/dispositions-fix-pr-41.json`, `docs/metrics/reviews/41/${RUN}/review.json`, "docs/metrics/reviews/41/run-b2C3d4E5/review.json"]);
  assert.equal(got.notes.length, 2);
  assert.ok(got.notes.every((n) => /names no review run/.test(n)), got.notes.join("\n"));
  assert.deepEqual(reviewEvidence(join(scratch, "absent")), { copies: [], writes: [], notes: [] });
});

test("gather withholds the Install command and its log's end from a committed review.json, and copies a review that holds neither byte for byte", () => {
  const scratch = tempDir("run-records-scratch-");
  const cwd = tempDir("run-records-cwd-");
  const put = (run, text) => {
    mkdirSync(join(scratch, "pr41", run), { recursive: true });
    writeFileSync(join(scratch, "pr41", run, "review.json"), text);
  };
  const command = "NPM_TOKEN=s3cret-cmd npm ci";
  const filed = installFinding({ repoVerified: true, installExit: 3, installCmd: command, head: "abc123", path: "/s/snapshot-abc123", runRoot: "/s" });
  const other = { dimension: "tests", claim: "a claim", evidence: "evidence" };
  const review = {
    suiteVerdict: { usable: false, reason: `the Install step \`${command}\` exited 3 in the snapshot` },
    install: { command, exit: 3, listed: 1, missing: null, missingAt: null, logTail: "token s3cret-log\n" },
    survived: [filed, other],
  };
  put(RUN, JSON.stringify(review));
  const plain = '{"install":{"command":null,"exit":null,"logUnread":"ENOENT"},  "survived":[]}';
  put("run-b2C3d4E5", plain);
  put("run-c3D4e5F6", "{not json s3cret-cmd");
  // A copy held before the command was withheld.
  const fleetDir = tempDir("run-records-fleet-");
  const held = join(fleetDir, "held-records/docs/metrics/reviews/41", RUN);
  mkdirSync(held, { recursive: true });
  writeFileSync(join(held, "review.json"), JSON.stringify(review));
  const git = () => ({ status: 128, stdout: "", stderr: "no origin/main" });
  const said = gather({ git, cwd, fleetDir, scratch });
  const committed = (run) => join(cwd, "docs/metrics/reviews/41", run, "review.json");

  const text = readFileSync(committed(RUN), "utf8");
  assert.equal(text.includes("s3cret"), false, "a secret in the Install command or its log reaches the committed review");
  assert.equal(readFileSync(join(held, "review.json"), "utf8"), text, "the held copy still holds what was withheld");
  const got = JSON.parse(text);
  assert.deepEqual(got.install, { ...review.install, command: INSTALL_WITHHELD, logTail: INSTALL_WITHHELD }, "everything else in the install record is kept");
  assert.equal(got.suiteVerdict.reason, `the Install step \`${INSTALL_WITHHELD}\` exited 3 in the snapshot`);
  assert.deepEqual(got.survived[1], other);
  assert.equal(readFileSync(committed("run-b2C3d4E5"), "utf8"), plain);
  assert.equal(lstatSync(committed("run-c3D4e5F6"), { throwIfNoEntry: false }), undefined, "a review nothing can be withheld from was committed");
  assert.match(said.join("\n"), /2 review evidence file\(s\)/);
  assert.match(said.join("\n"), /run-c3D4e5F6\/review\.json not committed: it is not JSON/);
  assert.equal(said.join("\n").includes("s3cret"), false, "a note quotes the unreadable review");
});

test("gather replaces a symlink at a destination rather than writing through it", () => {
  const fleet = tempDir("run-records-fleet-");
  const cwd = tempDir("run-records-cwd-");
  writeFileSync(join(fleet, `ledger.${STAMP}.md`), "ledger\n");
  writeFileSync(join(cwd, "outside"), "keep\n");
  const dest = join(cwd, "docs/metrics/runs", STAMP, "ledger.md");
  mkdirSync(join(dest, ".."), { recursive: true });
  symlinkSync("../../../../outside", dest);
  gather({ cwd, fleetDir: fleet, scratch: join(cwd, "no-scratch") });
  assert.equal(readFileSync(join(cwd, "outside"), "utf8"), "keep\n", "the symlink's target is untouched");
  assert.equal(lstatSync(dest).isFile(), true, "the destination is a regular file");
  assert.equal(readFileSync(dest, "utf8"), "ledger\n");
});

test("gather leaves every file mode 0644, whatever the source's mode or the umask", (t) => {
  const fleet = tempDir("run-records-fleet-");
  const cwd = tempDir("run-records-cwd-");
  writeFileSync(join(fleet, `ledger.${STAMP}.md`), "ledger\n", { mode: 0o755 });
  writeFileSync(join(fleet, `phase0.${STAMP}.json`), JSON.stringify({ pluginVersion: "3.136.10" }));
  const umask = process.umask(0);
  t.after(() => process.umask(umask));
  gather({ cwd, fleetDir: fleet, scratch: join(cwd, "no-scratch") });
  for (const file of ["ledger.md", "phase0.json", "plugin-version"]) {
    assert.equal(lstatSync(join(cwd, "docs/metrics/runs", STAMP, file)).mode & 0o777, 0o644, file);
  }
});

test("unclosedRecords keeps the run records of a run that left no close-out receipt", () => {
  const fleet = tempDir("run-records-fleet-");
  const closed = "2026-10-31T202750Z";
  writeFileSync(join(fleet, `closeout.${closed}.json`), "{}");
  assert.deepEqual(unclosedRecords(fleet, [
    `docs/metrics/runs/${closed}/ledger.md`,
    `docs/metrics/runs/${STAMP}/ledger.md`,
    `docs/metrics/runs/${STAMP}/phase0.json`,
    `docs/metrics/reviews/41/${RUN}/review.json`,
  ]), [`docs/metrics/runs/${STAMP}/ledger.md`, `docs/metrics/runs/${STAMP}/phase0.json`]);
});

// A real repository whose one commit holds the run's ledger.md, and the `git`
// shape closeout.mjs hands these functions.
function repository() {
  const cwd = tempDir("run-records-repo-");
  const git = (args) => {
    const r = spawnSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", ...args], { cwd, encoding: "utf8" });
    return { status: r.status, stdout: r.stdout, stderr: r.stderr, how: `exit ${r.status}` };
  };
  const dir = `docs/metrics/runs/${STAMP}`;
  mkdirSync(join(cwd, dir), { recursive: true });
  writeFileSync(join(cwd, dir, "ledger.md"), "old\n");
  for (const args of [["init", "-q"], ["add", "-A"], ["commit", "-qm", "main"]]) assert.equal(git(args).status, 0, args.join(" "));
  return { cwd, git, dir };
}

test("holdRecords names a file it held but could not remove, and takes the others off the checkout", () => {
  const { cwd, git, dir } = repository();
  const fleetDir = tempDir("run-records-fleet-");
  writeFileSync(join(cwd, dir, "ledger.md"), "new\n");
  writeFileSync(join(cwd, dir, "closeout.json"), "{}\n");
  writeFileSync(join(cwd, dir, "phase0.json"), "{}\n");
  // A directory in the file's place once every file is copied: rmSync refuses it.
  const swapping = (args) => {
    if (args[0] === "ls-tree") {
      rmSync(join(cwd, dir, "closeout.json"));
      mkdirSync(join(cwd, dir, "closeout.json"));
    }
    return git(args);
  };
  const lines = holdRecords({ git: swapping, cwd, fleetDir, tsvs: [] });
  assert.equal(lines.length, 2, lines.join("\n"));
  assert.match(lines[0], /^held 3 record file\(s\) in /);
  assert.match(lines[1], /^not removed: .*closeout\.json/);
  assert.equal(existsSync(join(cwd, dir, "phase0.json")), false);
  assert.equal(readFileSync(join(cwd, dir, "ledger.md"), "utf8"), "old\n");
});

test("recordChanges answers an error for a record file it cannot read", () => {
  const { cwd, git, dir } = repository();
  rmSync(join(cwd, dir), { recursive: true });
  writeFileSync(join(cwd, dir), "a file where the run's directory was\n");
  assert.match(recordChanges(git, cwd).error, /^cannot read the record files: ENOTDIR/);
});

test("recordChanges allows a new record, a changed tracked one, and one a failed commit left staged", () => {
  const { cwd, git, dir } = repository();
  writeFileSync(join(cwd, dir, "ledger.md"), "new\n");
  writeFileSync(join(cwd, dir, "phase0.json"), "{}\n");
  assert.equal(git(["add", "--", `${dir}/phase0.json`]).status, 0);
  writeFileSync(join(cwd, dir, "plugin-version"), "3.136.10\n");
  writeFileSync(join(cwd, dir, "recipe.json"), "{}\n");
  const got = recordChanges(git, cwd);
  assert.deepEqual(got.allowed.sort(), [`${dir}/ledger.md`, `${dir}/phase0.json`, `${dir}/plugin-version`]);
  assert.deepEqual(got.refused, [`${dir}/recipe.json`]);
});
