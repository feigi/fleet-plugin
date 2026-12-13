#!/usr/bin/env node
// post-receive hook of a replay's origin.git: keeps refs/pull/<n>/head equal to the head branch of the
// sandbox PR <n> (state/prs.json) whenever that branch is pushed again. Node, no dependencies.
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";

const gitDir = path.resolve(process.env.GIT_DIR || ".");
const ctlDir = process.argv[2] || path.dirname(gitDir);
const prsFile = path.join(ctlDir, "state", "prs.json");
let prs = [];
try {
  prs = JSON.parse(fs.readFileSync(prsFile, "utf8"));
} catch {
  process.exit(0);
}
const input = fs.readFileSync(0, "utf8").split("\n").filter(Boolean);
for (const line of input) {
  const [, newSha, ref] = line.split(" ");
  const m = /^refs\/heads\/(.+)$/.exec(ref || "");
  if (!m || /^0+$/.test(newSha)) continue;
  for (const pr of prs) {
    if (pr.head !== m[1] || pr.state !== "OPEN") continue;
    const r = spawnSync("git", ["--git-dir", gitDir, "update-ref", `refs/pull/${pr.number}/head`, newSha], { encoding: "utf8" });
    if (r.status !== 0) process.stderr.write(`origin-hook: update-ref refs/pull/${pr.number}/head failed: ${r.stderr}\n`);
    else process.stderr.write(`origin-hook: refs/pull/${pr.number}/head -> ${newSha.slice(0, 9)}\n`);
  }
}
