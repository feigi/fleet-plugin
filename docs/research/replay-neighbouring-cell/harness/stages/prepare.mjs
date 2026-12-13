// Stage 1 — prepare: the sandbox. origin.git (bare, history reachable from baseSha only), repo/ (the main
// checkout), scratch/, sessions/, bin/gh (the shim), gitconfig, env.sh, state/, run.json.
import fs from "node:fs";
import path from "node:path";
import {
  HARNESS_DIR, resolveEntryPath, LIVE_REPO, REPO_SLUG, paths, sandboxEnv, git, sh, writeJson, readJson, exists, shellQuote, realGhPath, realGitPath, nowIso,
} from "../lib.mjs";

export function gitconfigText() {
  const g = (k) => {
    const r = sh("git", ["config", "--global", "--get", k], { env: { ...process.env, GIT_CONFIG_GLOBAL: "", HOME: process.env.HOME } });
    return r.status === 0 ? r.stdout.trim() : null;
  };
  const lines = ["# git identity and url rewrites"];
  lines.push("[user]");
  lines.push(`\tname = ${g("user.name") ?? "dev"}`);
  lines.push(`\temail = ${g("user.email") ?? "dev@example.invalid"}`);
  lines.push("[init]", `\tdefaultBranch = ${g("init.defaultbranch") ?? "main"}`);
  lines.push("[fetch]", `\tprune = ${g("fetch.prune") ?? "true"}`);
  lines.push("[push]", `\tautoSetupRemote = ${g("push.autosetupremote") ?? "true"}`);
  lines.push("[rerere]", `\tenabled = ${g("rerere.enabled") ?? "true"}`);
  const ex = g("core.excludesfile");
  if (ex) lines.push("[core]", `\texcludesFile = ${ex.replace(/^~/, process.env.HOME)}`);
  // No git traffic may reach GitHub: every github.com URL rewrites to a path that does not exist.
  for (const u of ["https://github.com/", "git@github.com:", "ssh://git@github.com/"]) {
    lines.push(`[url "file:///nonexistent/"]`, `\tinsteadOf = ${u}`);
  }
  return `${lines.join("\n")}\n`;
}


// Model-visible copies of the shim and the hook: full-line comments dropped and every word naming what this is stripped, so that
// reading them (they sit next to the sandbox and are on the PATH) tells nothing about replays, manifests or harnesses.
const FORBIDDEN = /replay|manifest|harness|sandbox|fleet-replay/i;
export function neutralCopy(src, dst) {
  let t = fs.readFileSync(src, "utf8").split("\n").filter((l, i) => i === 0 || !/^\s*\/\//.test(l)).join("\n");
  t = t.replace(/replayedIssue/g, "ticketIssue").replace(/sandboxPrObject/g, "localPrObject").replace(/replayed/gi, "served").replace(/replay/gi, "x").replace(/sandbox/gi, "local").replace(/manifest|harness/gi, "x");
  if (FORBIDDEN.test(t)) throw new Error(`neutral copy of ${src} still names the forbidden words`);
  fs.writeFileSync(dst, t, { mode: 0o755 });
  fs.chmodSync(dst, 0o755);
}

export async function prepare({ ticket, cell, entry, manifestDir, manifestPath, opts }) {
  const p = paths(ticket, cell);
  // a (re)prepare starts the run from nothing: no stale logs, state, stage files or result
  if (exists(p.run)) for (const f of fs.readdirSync(p.run)) fs.rmSync(path.join(p.run, f), { recursive: true, force: true });
  fs.rmSync(p.box, { recursive: true, force: true });
  if (p.ctl !== p.box) fs.rmSync(p.ctl, { recursive: true, force: true });
  for (const d of [p.run, p.box, p.ctl, p.scratch, p.sessions, p.bin, p.state, p.logs, p.prompts]) fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(p.ghLog, "");
  // runs/<key>/ keeps symlinks INTO the sandbox and the control directory; nothing in either points back here.
  for (const [name, target] of [["origin.git", p.origin], ["repo", p.repo], ["scratch", p.scratch], ["sessions", p.sessions], ["bin", p.bin], ["state", p.state], ["gitconfig", p.gitconfig], ["gh-log.jsonl", p.ghLog], ["run.json", p.runJson], ["env.sh", p.envSh]]) fs.symlinkSync(target, path.join(p.run, name));

  fs.writeFileSync(p.gitconfig, gitconfigText());
  const env = sandboxEnv(ticket, cell);

  // origin.git: only history reachable from baseSha, as refs/heads/main.
  let r = git(["init", "--bare", "--initial-branch=main", p.origin], { env });
  if (r.status !== 0) throw new Error(`git init --bare failed: ${r.stderr}`);
  r = git(["fetch", "--no-tags", LIVE_REPO, `${entry.baseSha}:refs/heads/main`], { cwd: p.origin, env });
  if (r.status !== 0) throw new Error(`git fetch of baseSha failed: ${r.stderr}`);
  const head = git(["rev-parse", "refs/heads/main"], { cwd: p.origin, env }).stdout.trim();
  if (head !== entry.baseSha) throw new Error(`origin main ${head} != baseSha ${entry.baseSha}`);
  // the fetch leaves FETCH_HEAD and reflogs naming the live checkout: remove them
  fs.rmSync(path.join(p.origin, "FETCH_HEAD"), { force: true });
  fs.rmSync(path.join(p.origin, "logs"), { recursive: true, force: true });
  if (exists(path.join(p.origin, "objects", "info", "alternates"))) throw new Error("origin.git has alternates");

  // control directory: the shim, the hook, the issue snapshot, the state and the log
  neutralCopy(path.join(HARNESS_DIR, "gh-shim.mjs"), path.join(p.ctl, "g.mjs"));
  neutralCopy(path.join(HARNESS_DIR, "origin-hook.mjs"), path.join(p.ctl, "h.mjs"));
  const hook = path.join(p.origin, "hooks", "post-receive");
  fs.writeFileSync(hook, `#!/bin/sh\nexec ${shellQuote(process.execPath)} ${shellQuote(path.join(p.ctl, "h.mjs"))} ${shellQuote(p.ctl)} "$@"\n`, { mode: 0o755 });
  fs.chmodSync(hook, 0o755);

  // repo/: the sandbox's main checkout (directory name must not be fleet-plugin).
  r = git(["clone", "--no-hardlinks", p.origin, p.repo], { env });
  if (r.status !== 0) throw new Error(`git clone failed: ${r.stderr}`);
  const objects = git(["count-objects", "-v"], { cwd: p.origin, env }).stdout.replace(/\s+/g, " ");

  // bin/gh: the shim launcher.
  fs.writeFileSync(path.join(p.bin, "gh"), `#!/bin/sh\nexec ${shellQuote(process.execPath)} ${shellQuote(path.join(p.ctl, "g.mjs"))} "$@"\n`, { mode: 0o755 });
  fs.chmodSync(path.join(p.bin, "gh"), 0o755);

  // bin/git: omp >= 18.19 injects GIT_SEQUENCE_EDITOR=true into every bash command; omp 18.14.0, which ran the original Pulls, did not. With it set,
  // 6 tests of the repo's own suite fail and every Recipe check goes red. The wrapper drops exactly that value and execs the real git.
  fs.writeFileSync(path.join(p.bin, "git"), `#!/bin/sh\nif [ "\${GIT_SEQUENCE_EDITOR-}" = true ]; then unset GIT_SEQUENCE_EDITOR; fi\nexec ${shellQuote(realGitPath())} "$@"\n`, { mode: 0o755 });
  fs.chmodSync(path.join(p.bin, "git"), 0o755);

  writeJson(path.join(p.state, "prs.json"), []);
  writeJson(path.join(p.state, "issue-writes.json"), { labelsAdded: [], labelsRemoved: [], comments: [], bodyEdits: [] });

  // ctl/run.json: ONLY what the shim needs (no original identifiers); ctl/issue.json: the issue as of dispatchAt.
  const snapshot = resolveEntryPath(entry.issueSnapshot, manifestDir);
  fs.copyFileSync(snapshot, path.join(p.ctl, "issue.json"));
  writeJson(p.runJson, { ticket, dispatchAt: entry.dispatchAt, issue: path.join(p.ctl, "issue.json"), repoSlug: REPO_SLUG, realGh: realGhPath(), origin: p.origin });
  // runs/<key>/meta.json: the originals, for the harness only (never read by anything in the sandbox or the control directory)
  writeJson(p.metaJson, {
    ticket, cell, baseSha: entry.baseSha, dispatchAt: entry.dispatchAt, manifestPath, issueSnapshot: snapshot,
    originalPr: entry.original?.pr ?? null, originalMergeCommit: entry.prMergeCommit ?? entry.original?.prMergeCommit ?? null,
    originalPrHead: entry.prHead ?? null, originalPrMergeBase: entry.prMergeBase ?? null, box: p.box, ctl: p.ctl, preparedAt: nowIso(),
  });

  // env.sh: the same environment, for a human.
  const keys = ["PATH", "GIT_CONFIG_GLOBAL", "GIT_CONFIG_NOSYSTEM", "GIT_TERMINAL_PROMPT", "GIT_ASKPASS", "SSH_ASKPASS", "TOOL_STATE", "TOOL_GH", "TOOL_GIT", "TOOL_PATH", "GH_PROMPT_DISABLED", "GH_NO_UPDATE_NOTIFIER", "AGENT_BRAIN_URL", "AGENT_BRAIN_PORT"];
  fs.writeFileSync(p.envSh, `${keys.map((k) => `export ${k}=${shellQuote(env[k])}`).join("\n")}\ncd ${shellQuote(p.repo)}\n`);

  return { origin: p.origin, repo: p.repo, box: p.box, ctl: p.ctl, baseSha: entry.baseSha, objects, repoDirName: path.basename(p.repo) };
}
