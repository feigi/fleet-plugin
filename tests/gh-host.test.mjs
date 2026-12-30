// #4725. `gh pr` takes the host from the checkout's remotes and `gh api` does
// not, so every `gh api` call is given the host `gh repo view` resolves for the
// checkout. The stub answers that lookup as gh does, from the cwd's origin
// unless an ambient GH_REPO names another repository, and records the GH_HOST
// each `gh api` call was made under.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { ghAliasedRead } from "../plugin/scripts/gh-aliased-read.mjs";
import { ghHost, ghHostAsync } from "../plugin/scripts/gh-host.mjs";
import { gitEnv } from "../plugin/scripts/git-env.mjs";
import { writeExecStub } from "./support/exec-stub.mjs";
import { tempDir } from "./support/temp-dir.mjs";

const DIR = tempDir("gh-host-");
const BIN = join(DIR, "bin");
const LOG = join(DIR, "gh.log");
mkdirSync(BIN);
writeExecStub(join(BIN, "gh"), `#!/bin/sh
printf '%s %s|%s|%s\\n' "$1" "$2" "\${GH_HOST-unset}" "\${GH_REPO-unset}" >> '${LOG}'
if [ "$1 $2" = "repo view" ]; then
  url=\${GH_REPO:-$(git remote get-url origin)} || exit 1
  printf '{"url":"%s"}\\n' "$url"; exit 0
fi
echo '{"data":{"repository":{"n1":{"state":"OPEN"}}}}'
`);
process.env.PATH = `${BIN}:${process.env.PATH}`;

function checkout(name, origin) {
  const repo = join(DIR, name);
  const init = spawnSync("git", ["init", "-q", repo], { encoding: "utf8", env: gitEnv() });
  assert.equal(init.status, 0, init.stderr);
  if (origin) assert.equal(spawnSync("git", ["remote", "add", "origin", origin], { cwd: repo, env: gitEnv() }).status, 0);
  return repo;
}

const calls = () => (existsSync(LOG) ? readFileSync(LOG, "utf8").split("\n").filter(Boolean) : []);

/** `run` with `env` set on this process and `cwd` its directory, both put back. */
function within(cwd, env, run) {
  const before = { cwd: process.cwd(), env: { ...process.env } };
  process.chdir(cwd);
  Object.assign(process.env, env);
  try {
    return run();
  } finally {
    process.chdir(before.cwd);
    for (const k of Object.keys(env)) {
      if (before.env[k] === undefined) delete process.env[k];
      else process.env[k] = before.env[k];
    }
  }
}

const read = () => ghAliasedRead([1], { field: "pullRequest", selection: "{state}", timeoutMs: 10_000 });

for (const [what, host, ambient] of [
  ["a GHE origin with GH_HOST unset", "ghe.example", {}],
  ["a GHE origin with a foreign GH_HOST", "ghe.example", { GH_HOST: "github.com" }],
  ["a github.com origin with a foreign GH_HOST and GH_REPO", "github.com", { GH_HOST: "ghe.example", GH_REPO: "https://ghe.example/x/y" }],
  ["a GHE origin with a matching GH_HOST", "ghe.example", { GH_HOST: "ghe.example" }],
]) {
  test(`${what}: gh api asks the origin's host, looked up once for the process`, () => {
    const repo = checkout(`repo-${what.replaceAll(/\W+/g, "-")}`, `https://${host}/o/r`);
    rmSync(LOG, { force: true });
    within(repo, ambient, () => {
      assert.deepEqual(read().get(1), { node: { state: "OPEN" } });
      read();
    });
    assert.deepEqual(calls(), ["repo view|unset|unset", `api graphql|${host}|unset`, `api graphql|${host}|unset`]);
  });
}

test("with no host to name, every number is unreachable with the reason and gh api is not called", async () => {
  const repo = checkout("no-origin");
  rmSync(LOG, { force: true });
  const [got, again] = within(repo, { GH_HOST: "github.com" }, () => [read(), read()]);
  assert.match(got.get(1).unreachable, /^cannot resolve the checkout's GitHub host: gh repo view --json url: exit 1/);
  assert.deepEqual(again, got);
  assert.deepEqual(calls(), ["repo view|unset|unset"], "a one-shot process looks the host up once, answered or not");
  // The async lookup's caller lives on, so it asks again after a failure and
  // never after an answer.
  assert.match((await ghHostAsync({ cwd: repo, timeoutMs: 10_000 })).why ?? "", /gh repo view --json url: exit 1/);
  assert.equal(spawnSync("git", ["remote", "add", "origin", "https://ghe.example/o/r"], { cwd: repo, env: gitEnv() }).status, 0);
  for (let i = 0; i < 2; i++) assert.deepEqual(await ghHostAsync({ cwd: repo, timeoutMs: 10_000 }), { host: "ghe.example" });
  assert.equal(calls().length, 3, "one failed sync lookup, one failed async, one answered");
});

test("a failed lookup's reason is every line gh wrote to stderr", () => {
  const bin = join(DIR, "refused");
  mkdirSync(bin);
  writeExecStub(join(bin, "gh"), "#!/bin/sh\nprintf 'HTTP 401: Bad credentials\\nTry authenticating with:  gh auth login\\n' >&2\nexit 1\n");
  const { why } = ghHost({ cwd: checkout("refused-login", "https://ghe.example/o/r"), env: { ...process.env, PATH: `${bin}:${process.env.PATH}` }, timeoutMs: 10_000 });
  assert.match(why ?? "", /: exit 1: HTTP 401: Bad credentials; Try authenticating with: {2}gh auth login$/);
});

test("a lookup that answers no url is no host, and one past its bound is killed and named a timeout", async (t) => {
  const hung = join(DIR, "hung");
  mkdirSync(hung);
  writeExecStub(join(hung, "gh"), "#!/bin/sh\nexec sleep 5\n");
  const slow = checkout("slow", "https://ghe.example/o/r");
  const env = { ...process.env, PATH: `${hung}:${process.env.PATH}` };
  assert.match(ghHost({ cwd: slow, env, timeoutMs: 200 }).why ?? "", /ETIMEDOUT/);
  const path = process.env.PATH;
  t.after(() => { process.env.PATH = path; });
  process.env.PATH = env.PATH;
  assert.match((await ghHostAsync({ cwd: slow, timeoutMs: 200 })).why ?? "", /ETIMEDOUT/);
  // A kill that is not the bound's keeps its signal's name.
  writeExecStub(join(hung, "gh"), "#!/bin/sh\nkill -TERM $$\n");
  assert.match((await ghHostAsync({ cwd: slow, timeoutMs: 10_000 })).why ?? "", /killed by SIGTERM/);
  process.env.PATH = path;
  const proxy = join(DIR, "proxy");
  mkdirSync(proxy);
  writeExecStub(join(proxy, "gh"), "#!/bin/sh\necho '<html>proxy</html>'\n");
  const answered = ghHost({ cwd: checkout("proxied", "https://ghe.example/o/r"), env: { ...process.env, PATH: `${proxy}:${process.env.PATH}` }, timeoutMs: 10_000 });
  assert.match(answered.why ?? "", /printed no repository url: "<html>proxy<\/html>\\n"/);
});
