// A `gh` stub for `ledger.mjs dispatch`. `gh pr list` answers `prs` as the
// open `ready-to-merge` queue `dispatch merge-bot` records. A fix-applier
// dispatch reads `gh pr view <n> --json headRefName`, answered with the branch
// that is no claim's, and then that branch's head off origin, which
// `seedOrigin` provides; `failsOn(bin, "pr", n)` fails the gh read. A finisher
// dispatch reads five more answers: `gh pr view <n> --json
// closingIssuesReferences,url,headRefName`, `gh issue view <n> --json
// title,labels`, `gh pr view <n> --json commits`, `gh pr view <n> --json
// labels` and the repository's label list, `gh label list --json name --limit
// <limit>`. They default to a PR in `OWN_REPO` that closes nothing, is headed
// by a branch that is no claim's, has no commit and carries `patch`, an issue
// titled `issue <n>` carrying no label, and a repository defining all three
// release labels; `closes`, `committed`, `titled`, `issueLabelled`,
// `labelled` and `defines` set them per test, `failsOn` makes any of them
// fail, and `noIssue` makes gh answer that an issue number has no issue or PR.
// Any other
// gh call fails loudly. Every call is appended to `<bin>/calls`, so a test can
// assert that a refusal made none.
//
// Shell builtins plus one link: the finisher gate resolves the ledger's repository through git, so the stub bin holds the real git too.
//
// Deliberately not a `.test.mjs`, so `node --test` never loads it as a suite.

import { existsSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { execFileSync, spawnSync } from "node:child_process";
import { join } from "node:path";
import { writeExecStub } from "./exec-stub.mjs";
import { LABEL_LIST_ARGS } from "../../plugin/scripts/release-labels.mjs";
import { gitEnv } from "../../plugin/scripts/git-env.mjs";

/** The repository, as `owner/name`, every PR the stub answers for is in. */
const OWN_REPO = "fleet-test/own-repo";

/** `pr`'s url, as gh answers it for a PR in `OWN_REPO`. */
export const prUrl = (pr) => `https://github.com/${OWN_REPO}/pull/${pr}`;

/**
 * One `closingIssuesReferences` element in gh's own shape: issue `number` of
 * `repo` (`owner/name`), with its `repository` and `url`.
 */
export function ref(number, repo = OWN_REPO) {
  const [login, name] = repo.split("/");
  return {
    id: `I_${login}_${name}_${number}`,
    number,
    repository: { id: `R_${login}_${name}`, name, owner: { id: `U_${login}`, login } },
    url: `https://github.com/${repo}/issues/${number}`,
  };
}

/**
 * Writes `<bin>/gh` answering `gh pr list` with the PR numbers `prs`, plus
 * `gh pr view`, `gh issue view` and `gh label list` as described above, and
 * links the real git into `<bin>`.
 */
export function writeQueueGh(bin, prs = []) {
  const git = spawnSync("/bin/sh", ["-c", "command -v git"], { encoding: "utf8" }).stdout.trim();
  if (!existsSync(join(bin, "git"))) symlinkSync(git, join(bin, "git"));
  writeExecStub(join(bin, "gh"), `#!/bin/sh
printf '%s\\n' "$*" >> '${bin}/calls'
case "$1 $2" in
"pr list")
  printf '%s\\n' '${JSON.stringify(prs.map((number) => ({ number })))}' ;;
"pr view")
    case "$4 $5" in
    "--json headRefName")
      f='${bin}/pr-'"$3"
      [ -f "$f.fail" ] && { printf 'gh stub: pr view %s failed\\n' "$3" >&2; exit 1; }
      printf '{"headRefName":"${NO_CLAIM_HEAD}"}\\n' ;;
    "--json closingIssuesReferences,url,headRefName")
    f='${bin}/pr-'"$3"
    [ -f "$f.fail" ] && { printf 'gh stub: pr view %s failed\\n' "$3" >&2; exit 1; }
    if [ -f "$f.json" ]; then /bin/cat "$f.json"; else printf '{"closingIssuesReferences":[],"url":"${prUrl("")}%s","headRefName":"${NO_CLAIM_HEAD}"}\\n' "$3"; fi ;;
  "--json labels")
    f='${bin}/labels-'"$3"
    [ -f "$f.fail" ] && { printf 'gh stub: pr view %s labels failed\\n' "$3" >&2; exit 1; }
    if [ -f "$f.json" ]; then /bin/cat "$f.json"; else printf '{"labels":[{"name":"patch"}]}\\n'; fi ;;
  "--json commits")
    f='${bin}/commits-'"$3"
    [ -f "$f.fail" ] && { printf 'gh stub: pr view %s commits failed\\n' "$3" >&2; exit 1; }
    if [ -f "$f.json" ]; then /bin/cat "$f.json"; else printf '{"commits":[]}\\n'; fi ;;
  *) printf 'gh stub: unexpected gh %s\\n' "$*" >&2; exit 64 ;;
  esac ;;
"issue view")
  [ "$4 $5" = "--json title,labels" ] || { printf 'gh stub: unexpected gh %s\\n' "$*" >&2; exit 64; }
  f='${bin}/issue-'"$3"
  [ -f "$f.fail" ] && { printf 'gh stub: issue view %s failed\\n' "$3" >&2; exit 1; }
  [ -f "$f.none" ] && { printf 'GraphQL: Could not resolve to an issue or pull request with the number of %s. (repository.issue)\\n' "$3" >&2; exit 1; }
  if [ -f "$f.json" ]; then /bin/cat "$f.json"; else printf '{"title":"issue %s","labels":[]}\\n' "$3"; fi ;;
"label list")
  [ "$*" = "${LABEL_LIST_ARGS.join(" ")}" ] || { printf 'gh stub: unexpected gh %s\\n' "$*" >&2; exit 64; }
  f='${bin}/label-list'
  [ -f "$f.fail" ] && { printf 'gh stub: label list failed\\n' >&2; exit 1; }
  if [ -f "$f.json" ]; then /bin/cat "$f.json"; else printf '[{"name":"patch"},{"name":"minor"},{"name":"major"}]\\n'; fi ;;
*) printf 'gh stub: unexpected gh %s\\n' "$*" >&2; exit 64 ;;
esac
`);
}

/** A head branch that is no claim's: the head every PR the stub answers for has unless `closes` names one. */
const NO_CLAIM_HEAD = "feature/topic";

/**
 * Makes the git repository at `repo` its own `origin`, holding the branch the
 * stub heads a PR on, at a commit of its own. Returns that head.
 */
export function seedOrigin(repo) {
  const env = gitEnv({ GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" });
  const git = (args, input = "") => execFileSync("git", ["-C", repo, ...args], { encoding: "utf8", env, input }).trim();
  const head = git(["commit-tree", "-m", "the PR's head", git(["mktree"])]);
  git(["update-ref", `refs/heads/${NO_CLAIM_HEAD}`, head]);
  git(["remote", "add", "origin", repo]);
  return head;
}

/**
 * Answers `gh pr view <pr> --json closingIssuesReferences,url,headRefName`
 * with the PR's url, `refs` and `head`: each of `refs` an issue number in
 * `OWN_REPO`, or a reference object as it stands — `ref(n, "other/repo")` for
 * another repository's issue.
 */
export function closes(bin, pr, refs, head = NO_CLAIM_HEAD) {
  const closing = refs.map((r) => (typeof r === "number" ? ref(r) : r));
  writeFileSync(join(bin, `pr-${pr}.json`), JSON.stringify({ closingIssuesReferences: closing, url: prUrl(pr), headRefName: head }));
}

/** Answers `gh issue view <n> --json title,labels` with `title`, carrying no label. */
export function titled(bin, n, title) {
  writeFileSync(join(bin, `issue-${n}.json`), JSON.stringify({ title, labels: [] }));
}

/**
 * Answers `gh issue view <n> --json title,labels` with the label names
 * `names`, under the default title `issue <n>`; or, when `names` is a string,
 * with that string — an answer gh never gives.
 */
export function issueLabelled(bin, n, names) {
  const answer = typeof names === "string" ? names : JSON.stringify({ title: `issue ${n}`, labels: names.map((name) => ({ name })) });
  writeFileSync(join(bin, `issue-${n}.json`), answer);
}

/**
 * Answers `gh pr view <pr> --json labels` with the label names `names`, or
 * with `names` itself when it is a string — an answer gh never gives.
 */
export function labelled(bin, pr, names) {
  const answer = typeof names === "string" ? names : JSON.stringify({ labels: names.map((name) => ({ name })) });
  writeFileSync(join(bin, `labels-${pr}.json`), answer);
}

/**
 * Answers `gh label list` with the label names `names`, or with `names`
 * itself when it is a string — an answer gh never gives.
 */
export function defines(bin, names) {
  const answer = typeof names === "string" ? names : JSON.stringify(names.map((name) => ({ name })));
  writeFileSync(join(bin, "label-list.json"), answer);
}

/**
 * Answers `gh pr view <pr> --json commits` with `commits` — commit objects as
 * `commit()` builds them — or with `commits` itself when it is a string, an
 * answer gh never gives. Without a call, a PR has no commit.
 */
export function committed(bin, pr, commits) {
  const answer = typeof commits === "string" ? commits : JSON.stringify({ commits });
  writeFileSync(join(bin, `commits-${pr}.json`), answer);
}

/** One element of `gh pr view --json commits`: its `oid`, headline and body. */
export function commit(oid, messageHeadline, messageBody = "") {
  return { oid, messageHeadline, messageBody, authors: [], authoredDate: "2026-11-06T00:00:00Z", committedDate: "2026-11-06T00:00:00Z" };
}

/**
 * Makes gh's answer for `<kind>` `<n>` fail: `pr` or `issue` `<n>`, `labels`
 * or `commits` for PR `<n>`'s labels or commits, or `label` `list` for the
 * repository's label list.
 */
export function failsOn(bin, kind, n) {
  writeFileSync(join(bin, `${kind}-${n}.fail`), "");
}

/** Makes gh answer, as it does for a number with none, that no issue or PR has number `n`. */
export function noIssue(bin, n) {
  writeFileSync(join(bin, `issue-${n}.none`), "");
}

/** Every gh call the stub has answered, one command line each. */
export function ghCalls(bin) {
  const log = join(bin, "calls");
  return existsSync(log) ? readFileSync(log, "utf8").split("\n").filter(Boolean) : [];
}
