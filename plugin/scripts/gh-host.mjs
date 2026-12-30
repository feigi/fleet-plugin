// The GitHub host every `gh api` call a script makes is to ask. `gh pr` and
// `gh issue` take the host from the checkout's remotes; `gh api` does not: it
// asks GH_HOST, else gh's default host, so `{owner}/{repo}` of an Enterprise
// checkout would be asked of github.com. The host is the one in the url `gh
// repo view` resolves for the checkout — gh's own pick among several remotes —
// and the call runs under `gitEnv({ GH_HOST: host })`.
//
// A host that was found is kept for the life of the process, per directory
// asked from. A lookup that failed is not kept, so a process that lives on (the
// board server) asks again at its next read. There is no fallback host: a
// caller fails the read on its own failure path.

import { execFile, spawnSync } from "node:child_process";
import { gitEnv } from "./git-env.mjs";

const ARGS = ["repo", "view", "--json", "url"];
const hosts = new Map();

/** A child that did not answer, as one short reason. */
export function how(r) {
  if (r.error) return r.error.code ?? r.error.message;
  if (r.signal) return `killed by ${r.signal}`;
  const said = String(r.stderr ?? "").trim().split("\n").at(-1);
  return said ? `exit ${r.status}: ${said}` : `exit ${r.status}`;
}

const unresolved = (why) => ({ why: `cannot resolve the checkout's GitHub host: gh ${ARGS.join(" ")}: ${why}` });

// The lookup's finished child, as `{host}` or `{why}`.
function answerOf(cwd, r) {
  if (r.error || r.signal || r.status !== 0) return unresolved(how(r));
  let host = "";
  try {
    host = new URL(JSON.parse(r.stdout).url).hostname;
  } catch {
    // Refused below with what was printed.
  }
  if (host === "") return unresolved(`printed no repository url: ${JSON.stringify(String(r.stdout).slice(0, 80))}`);
  hosts.set(cwd, host);
  return { host };
}

/**
 * `{ host }` of the repository `cwd` is in, or `{ why }` there is none to
 * name. `env` is what gh is run with, scrubbed by gitEnv(); `timeoutMs` bounds
 * the lookup.
 */
export function ghHost({ cwd = process.cwd(), env = process.env, timeoutMs }) {
  const known = hosts.get(cwd);
  if (known !== undefined) return { host: known };
  return answerOf(cwd, spawnSync("gh", ARGS, { cwd, env: gitEnv({}, env), encoding: "utf8", timeout: timeoutMs }));
}

/** ghHost() for a caller that must not block its event loop. */
export async function ghHostAsync({ cwd = process.cwd(), timeoutMs }) {
  const known = hosts.get(cwd);
  if (known !== undefined) return { host: known };
  const r = await new Promise((done) => {
    execFile("gh", ARGS, { cwd, env: gitEnv(), encoding: "utf8", timeout: timeoutMs }, (err, stdout, stderr) => done({
      stdout,
      stderr,
      // A string code is a child that never ran; a number is its exit status.
      error: typeof err?.code === "string" ? err : undefined,
      signal: err?.signal ?? null,
      status: err ? err.code : 0,
    }));
  });
  return answerOf(cwd, r);
}
