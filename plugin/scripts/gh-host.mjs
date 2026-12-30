// The GitHub host every `gh api` call a script makes is to ask. `gh pr` and
// `gh issue` take the host from the checkout's remotes; `gh api` does not: it
// asks GH_HOST, else gh's default host, so `{owner}/{repo}` of an Enterprise
// checkout would be asked of github.com. The host is the one in the url `gh
// repo view` resolves for the checkout — gh's own pick among several remotes —
// and the call runs under `gitEnv({ GH_HOST: host })`.
//
// The answer is kept for the life of the process, per directory asked from. A
// failure is kept for ghHost(), whose callers are one-shot scripts, and asked
// again by ghHostAsync(), whose caller lives on (the board server). There is no
// fallback host: a caller fails the read on its own failure path.

import { execFile, spawnSync } from "node:child_process";
import { gitEnv } from "./git-env.mjs";

const ARGS = ["repo", "view", "--json", "url"];
// For a caller that names no bound, so a gh that never answers cannot hang it.
const DEFAULT_TIMEOUT_MS = 60_000;
const answers = new Map();

/** A child that did not answer, as one short reason. */
export function how(r) {
  if (r.error) return r.error.code ?? r.error.message;
  if (r.signal) return `killed by ${r.signal}`;
  const said = String(r.stderr ?? "").trim().split("\n").at(-1);
  return said ? `exit ${r.status}: ${said}` : `exit ${r.status}`;
}

const unresolved = (why) => ({ why: `cannot resolve the checkout's GitHub host: gh ${ARGS.join(" ")}: ${why}` });

// The lookup's finished child, as `{host}` or `{why}`. gh prints a refused
// login's cause above its `gh auth login` hint, so the reason is every stderr
// line, not the last one how() takes.
function answerOf(r) {
  if (r.error || r.status !== 0) return unresolved(how({ ...r, stderr: String(r.stderr ?? "").trim().replace(/\s*\n\s*/g, "; ") }));
  let host = "";
  try {
    host = new URL(JSON.parse(r.stdout).url).hostname;
  } catch {
    // Refused below with what was printed.
  }
  if (host === "") return unresolved(`printed no repository url: ${JSON.stringify(String(r.stdout).slice(0, 80))}`);
  return { host };
}

function keep(cwd, answer) {
  answers.set(cwd, answer);
  return answer;
}

/**
 * `{ host }` of the repository `cwd` is in, or `{ why }` there is none to
 * name. `env` is what gh is run with, scrubbed by gitEnv(), and is no part of
 * what the kept answer is kept by; `timeoutMs` bounds the lookup.
 */
export function ghHost({ cwd = process.cwd(), env = process.env, timeoutMs = DEFAULT_TIMEOUT_MS }) {
  return answers.get(cwd)
    ?? keep(cwd, answerOf(spawnSync("gh", ARGS, { cwd, env: gitEnv({}, env), encoding: "utf8", timeout: timeoutMs })));
}

/** ghHost() for a caller that must not block its event loop. */
export async function ghHostAsync({ cwd = process.cwd(), timeoutMs = DEFAULT_TIMEOUT_MS }) {
  const known = answers.get(cwd);
  if (known?.host !== undefined) return known;
  const r = await new Promise((done) => {
    execFile("gh", ARGS, { cwd, env: gitEnv(), encoding: "utf8", timeout: timeoutMs }, (err, stdout, stderr) => done({
      stdout,
      stderr,
      // A string code is a child that never ran; a number is its exit status.
      // `killed` is the bound's kill, which spawnSync names ETIMEDOUT.
      error: typeof err?.code === "string" ? err : err?.killed ? { code: "ETIMEDOUT" } : undefined,
      signal: err?.signal ?? null,
      status: err ? err.code : 0,
    }));
  });
  return keep(cwd, answerOf(r));
}
