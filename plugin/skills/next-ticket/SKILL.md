---
name: next-ticket
description: Use when user wants pick up new work — "what's next", "next ticket", "start a new issue", "what should I work on", or asks to grab/start an issue by intent rather than number.
---

# Next Ticket

Label names in this file are roles; the Label map gives the string to type; a member never derives the map.

Suggest ready tickets, maintainer picks, mark in-progress, implement at depth ticket needs, end with PR rebased on `origin/main`.

**Never grab ticket unilaterally.** Labels and git state record only some claims; others live in maintainer's head or another agent session.

**Never `--no-verify` on a commit you push, or on the push itself.** A failing hook is a finding to fix or report, not an obstacle to route around.

## 1. Candidates

Before the query, run the Label map derivation step:

```bash
~/.omp/plugins/node_modules/@feigi/fleet-ctl/scripts/fleet-run label-map.mjs ensure
```

Exit 0 → the map is in place; go on. Exit 3 → it printed the question payload, a JSON object with `certain`, `uncertain` and `tableFile`, the path of the repository's triage-label table: render it to the maintainer as one question listing each uncertain role, its suggestion, why it is uncertain (a role declared in the table but not in the tracker names the payload's `tableFile`) and the alternatives, ending with "reply `defaults` to accept every suggestion, or name `<role>=<label>` for any you want otherwise — a role with no suggestion must be named; labels that do not exist are created on your confirmation". **Wait for the answer**, then run `~/.omp/plugins/node_modules/@feigi/fleet-ctl/scripts/fleet-run label-map.mjs set --create` with it — `--accept-suggestions` for `defaults`, plus each `<role>=<label>` the maintainer named — and run `ensure` again, which now exits 0. Tell the maintainer how to make the answer permanent: add or edit the row for the role in the file the payload's `tableFile` names, the role in the first cell and the string in the second; never write that table yourself. Exit 1 or 2 → show what it printed and stop; neither is a question.

Then run the CI selector step beside it, which names the workflow files that gate pull requests:

```bash
~/.omp/plugins/node_modules/@feigi/fleet-ctl/scripts/fleet-run ci-workflows.mjs ensure
```

Exit 0 → the selector is in place (or the repository has no workflow file); go on. Exit 3 → it printed the question payload, a JSON object with `reason`, `preselected` and `candidates`, one record per workflow file of `path`, `name`, `on` (the block as written, never read by the script) and `jobs`: render it to the maintainer as one question listing each candidate with those three, naming the preselection as the default, ending "reply with the paths that gate your pull requests, at least one". **Wait for the answer**, then run `~/.omp/plugins/node_modules/@feigi/fleet-ctl/scripts/fleet-run ci-workflows.mjs set <path>…` with it and `ensure` again, which now exits 0. Exit 1 of `set` names a path that is not a candidate: ask again. Exit 2 of either is no question — no repository, `git fetch origin` failed or `origin/main` unreadable: show what it printed and stop.

```bash
~/.omp/plugins/node_modules/@feigi/fleet-ctl/scripts/fleet-run candidates.mjs --require-label ready-for-agent --allow-fallback
```

Script owns the query: label exclusions server-side, raw `body` never fetched for
whole list (~97% of payload) — reduced to dependency refs, to-spec specs dropped
by shape and named on stderr, survivors oldest first.

`--allow-fallback` re-runs unfiltered (`ready-for-human` / untriaged) when
`ready-for-agent` comes back empty **after specs are dropped** — a queue of
nothing but to-spec specs counts as empty. Solo only — flag exists for this
caller. Fleet never passes it: empty means no work, and an unattended fleet has
no channel to the human `ready-for-human` needs.

Exit 1 = query fine, queue empty. Exit 3 = query fine, rows came back and the
to-spec filter took every one — specs are to-tickets' input, so run to-tickets
rather than reading it as no work. Exit 2 = query broke. Different facts.

Exit 3 judges the LAST pass alone, so with `--allow-fallback` it is the
unfiltered pass's verdict: a labeled pass the filter emptied that falls back to a
genuinely empty one is exit 1, which is the fallback trigger's "counts as empty"
read off the exit code rather than a second rule.

## 2. Dependencies

Use `d` array. Blocker open → drop ticket, or surface blocker instead. Cut to oldest 3–5 here — step 3 runs per candidate. Count is next-ticket's own; fleet Phase 0 sets its own.

Cut runs on step 1 data alone — number, title, labels, `d` — never the Agent Brief; a candidate the Brief would have promoted into survivors is dropped here, before that Brief is ever fetched.

## 3. In-flight check (all three, per candidate) — then fetch

```bash
~/.omp/plugins/node_modules/@feigi/fleet-ctl/scripts/fleet-run inflight.sh <N>   # 0 free, 1 taken, 2 unanswerable
```

Runs all three — a PR about the ticket, a remote branch, a local worktree or branch. Exit 1 → taken. "Shipped" memory not proof; open PR means unmerged. Exit 2 is not free: the question went unanswered (`gh` failed, no such issue, not a repo), so treat it as taken until you know.

Title + body + comments, survivors only: `gh issue view <N> --json title,body,comments --jq '.title, .body, (.comments[]|.author.login + ": " + .body)'`. `## Agent Brief` comment outranks body. Blocker named only in brief still drops ticket — step 1 `d` array won't have it. Not `--json body` (body only, brief invisible) nor bare `--comments` (comments only, nothing at all when none, exit 0 — silent loss).

Probes take only `<N>`, so they go first — fetching first spends ~6.4 KB (measured once, on one issue) on a candidate about to be dropped. Step 1 already excludes `in-progress`, so step 3 catches the claim that never reached the label rather than the common case; the reorder is cheaper either way. They do not go earlier than this: the script makes three network round-trips (`gh issue view`, `gh pr list`, `git ls-remote`; the local probe is free) — so it stays behind step 2's cut and never runs over the whole step 1 list.

## 4. Suggest — then stop

3–5 survivors, **oldest first**, one line each:

`#N — <title> — <why now: adjacent to current branch, or nothing>`

FIFO. Never rank by size — that axis is gone. Never by "unblocks #X" either:
step 2 already dropped anything with an open blocker named in the body — heading,
bold-label, or inline form — or wired as a native blocked-by edge,
so everything here is free to start unless the blocker lives only in a native
sub-issue link, which the scan does not read, or it is body text alone whose
phrase and `#N` sit on different lines — both body passes are line-local.
"Adjacent to current branch" survives because solo session has one worktree;
means nothing to the fleet, whose members each get their own.

Ask which. **Wait for answer.** Maintainer says taken → drop, re-suggest.

## 5. Claim it

```bash
gh issue edit <N> --add-label "<in-progress string>"
```

`<in-progress string>` is what `~/.omp/plugins/node_modules/@feigi/fleet-ctl/scripts/fleet-run label-map.mjs show in-progress` prints. The derivation step in step 1 already confirmed the label exists in the tracker, creating it on the maintainer's confirmation where it was missing.

**A solo claim's branch type is never `implementer`**, even when the existing branches suggest it: that type is reserved for fleet claims, and a later fleet run resumes a member into a worktree on it.

Infer branch/worktree convention from `git worktree list` / `git branch -r` — commonly `feat|fix|refactor/<N>-slug` and `.worktrees/<N>-slug`. Branch off fresh `origin/main`, run the Install step, run the Check step, run the Test entrypoint as the baseline — the repo's **Recipe**, read from its Recipe cache: `~/.omp/plugins/node_modules/@feigi/fleet-ctl/scripts/fleet-run derive-testcmd.sh . install`, `… . check` and `… . test --at origin/main` print them. **No usable cache (any of the three exits 1) → run the Recipe derivation step first:** dispatch a `task` member, agent `fleet-recipe-deriver`, its prompt naming the main checkout's absolute path as `<repo>` and `<scratch>/derive-recipe/` as its scratch directory, `<scratch>` the output of `~/.omp/plugins/node_modules/@feigi/fleet-ctl/scripts/fleet-run scratch-root.mjs`; it reads the repo, proves all three commands in a throwaway worktree and writes the cache only on proof. `RECIPE NOT PROVEN` → stop and give the maintainer its reason; never pick a command yourself. Exit 3 is no verdict on the cache — the reader could not run a tool it needs — so fix that environment fault and re-run instead of deriving.

**A usable cache with no inventory is no refusal.** When all three reads exit 0 and `derive-testcmd.sh . onDemand` prints `null`, the cache predates the inventory of checks the repo offers outside its CI gate (advice for the work, never a gate). Dispatch the same derivation once for the current `origin/main` commit, unless `.fleet/recipe-ondemand-attempt` beside the cache already holds that commit id. `RECIPE NOT PROVEN` stalls nothing here: the existing cache stands, the failed attempt writes the commit id to that file (uncommitted), and you carry on with no inventory, telling the maintainer `onDemand inventory not derived: <the deriver's reason>`. A moved `origin/main` allows another attempt.

**Run the Install step with `CI` removed**, from the new worktree's root: `env -u CI sh -c "<install>"`, `<install>` the output of `derive-testcmd.sh . install`. A setup script that skips under `CI` installs no git hooks there, and you would then commit with the repository's commit-time checks silently absent. Only the Install step loses `CI`; the Check step and the Test entrypoint baseline run in your shell's own environment.

Abandoned before PR opens → `gh issue edit <N> --remove-label "<in-progress string>"`.

## 6. Size the ticket, then pick a path

Run `sizing-a-ticket`, follow path it returns. Both rows work solo — heavy row means more process, not blocked ticket.

## 7. When the sizing-a-ticket path reports done — open the PR

Come back here. The sizing path hands off; this step always follows. `<worktree>` is the claimed worktree's absolute path: a fleet member's `bash` call opens with `cd <dir> && ` every time — here the worktree — or it is refused.

```bash
cd <worktree> && git fetch origin && git rebase origin/main   # rebase, never merge main in
~/.omp/plugins/node_modules/@feigi/fleet-ctl/scripts/fleet-run recipe-check.mjs --member <your name> --testCmd "<test command>" --reports <scratch>/reports   # re-run after any content change or rebase
git push --force-with-lease -u origin HEAD
gh pr create --base main --body "…

Closes #N"
cd <worktree> && gh pr edit --add-label <patch|minor|major>   # own command, own exit status
```

Push and open the PR from the branch you claimed in step 5, whatever branch the ticket names: release and reap find a claim only through its own branch.

`recipe-check.mjs` runs the Recipe's Check step, then `<test command>` — the
Recipe's Test entrypoint, as you were handed it, which runs through the suite
slot already — against the staged tree, and records both results beside your
report; the controller refuses a report whose head's tree has no green record.
`<your name>` is the `impl-<N>[-x]` you were dispatched as. The record is keyed
to the tree, so run it after `git add` and before you commit, and again after
any content change or rebase: a message-only amend keeps it valid, a changed
tree does not. After the commit, and before you push or report, compare
`git rev-parse 'HEAD^{tree}'` with the `tree` field of your record,
`<scratch>/reports/<your name>.check.json`. A commit hook that rewrote and
re-staged files after the record was written makes the two differ. When they
do, list the paths it changed,
`git diff --name-only "$(jq -r .tree <scratch>/reports/<your name>.check.json)" HEAD`.
If the PR changes every listed path anyway, run `recipe-check.mjs` again with
the same arguments: right after the commit the index holds the committed tree,
so the re-run runs both commands on that tree and records it, leaving the
head's sha as it is. A listed path the PR does not otherwise change is a stale
base the hook staged rather than left unstaged, and a re-run would record it
green: `git fetch origin && git rebase origin/main`, take the commit back with
`git reset --soft HEAD^`, put each such path alone back with
`git restore --source=HEAD --staged --worktree -- <that path>`, run
`recipe-check.mjs`, then `git commit -C ORIG_HEAD` and compare again. A hook
that stages such a path again on the rebased base → bail with that cause.
Equal trees need no re-run. A non-zero exit is not a pass, and exit 75
is no test result — no slot was free and nothing ran, so run it again. Exit 143,
130 or 129 is no test result either — it received a SIGTERM, SIGINT or SIGHUP
and recorded nothing — so run it again with `timeout: 0` on the call. A solo
session has no report to settle against: it runs the Check step and the Test
entrypoint themselves.

**A red Check step is yours to judge.** Read what it reports and fix every
finding in a file the PR changes, including lines you did not edit — CI checks
whole files. Never edit a file the PR does not otherwise change: a finding there
is a stale base, not your code, so rebase and re-run; still red → bail with that
cause. No fix command is recorded; the Check step only reports. A hook that
rewrites a file the PR does not otherwise change is the same stale base. Stage
every change of your own before the commit that runs the hook, so every change
still unstaged after it is the hook's alone: never stage those, `git restore --
<that path>` for each such path alone, then rebase and re-run. An untracked path
no ignore rule covers, still present after that commit, is the hook's alone too,
since your own new files were staged with the rest: never stage it, `git clean
-fd -- <that path>` for each such path alone, a directory as `recipe-check.mjs`
lists it (`dir/`), then rebase and re-run. That command never deletes an
ignored file. A path the re-run still refuses after that clean → bail with that
cause.

**In a detached worktree, push by refspec.** `run-team`'s runbook re-creates an
already-open PR's worktree with `git worktree add --detach <path> origin/<branch>`,
and a member sent into one is on `## HEAD (no branch)`, where the push above exits
1 — `error: The destination you provided is not a full refname`. The flag is not
the cause, so no `-u`/force combination reaches it: the unqualified `HEAD`
destination is, and plain `git push origin HEAD` fails the same way while a bare
`git push` exits 128 (`fatal: You are not currently on a branch`). Name the branch
instead, through the helper — `cd <worktree> && ~/.omp/plugins/node_modules/@feigi/fleet-ctl/scripts/fleet-run push-sync.mjs --branch <branch> --force-with-lease`.
A refspec push alone moves origin's ref and leaves the claim worktree's
`refs/heads/<branch>` at its old tip; the helper pushes `HEAD:refs/heads/<branch>`,
then moves the worktree holding `<branch>` to the pushed SHA with `reset --keep`,
only when that worktree is clean and its branch was origin's head or an ancestor
of the push. Exit 3 is pushed but not synced, its refusal named; exit 2 refused
before pushing anything; any other non-zero is the push's own failure, nothing
synced. A worktree `claim-ticket.sh` claimed is on its branch, where the push
above is the correct one.

`--force-with-lease` matters only on a re-push: step 7 rebases immediately before pushing, so re-entering step 7 after an earlier push needs the force to land the rebased commits. On a re-push the force is load-bearing: stop and report the denial, never retry with a plain `--force`; a denial on a branch that has never been pushed is safe to route around with a plain `git push -u origin HEAD` instead.

`Closes #N` closes issue on merge — as does any closing keyword (`close`, `fixes`, `resolved`, …) sitting directly before an issue reference, wherever it appears in the body. Write one `Closes #M` per issue you mean to close, so `Closes #A, closes #B` closes both; give every other issue mention a word in front of it — `closed issue #M`, or the issue named without the `#`. A keyword before a list links only the first reference in that list, never the rest: `Closes #A, #B` closes only issue A.

Close no ticket another claim holds — its issue carries the in-progress label — even when the ticket asks for one PR with it, in the PR body or in a commit message; write `Refs #M`. A ticket closed by another claim's PR strands that claim: neither release nor reap removes it.

Repo gating on release label → exactly one of `patch`/`minor`/`major`; `validate-release-label` fails without it.

**Never fold `--label` into the create.** A `gh pr create` that outruns the caller's tool timeout is backgrounded with the PR already open and its flags unapplied, and a timeout carries no exit status for anything to react to — so the label goes missing and every later gate reads the PR as correctly opened. Written as its own command it has its own exit status and fails loudly; `gh pr edit` with no PR argument resolves the current branch's PR, so it lands even when the create's own output was lost to the timeout. Failed → run it again before reporting the PR.

**Session ends here.** Merge happens later, elsewhere: `/review-and-fix` → maintainer adds `ready-to-merge` → `/run-merge-bot` merges in numeric order. Never merge, never add `ready-to-merge` (author's sign-off), never watch CI for merge that won't happen this session.

`in-progress` stays until that out-of-session merge closes issue — harmless, step 1 lists open issues only. Report PR URL, stop.

## Red flags

- "I'll pull all bodies and filter in my head" → `--search` narrows server-side, `--jq` reduces inside `gh`; bodies for shortlist only. `candidates.mjs` already does it.
- "I'll inline the `gh` query instead of calling `candidates.mjs`" → don't. A hand-copied duplicate drifts: the copy that lived here missed the to-spec drop and the FIFO sort for a full release, so the solo path shortlisted specs newest-first while the fleet path did neither.
- "Label says ready-for-agent, so it's free" → run step 3.
- "I'll run the three probes inline instead of the script" → don't. Bare `gh pr list --search "<N>"` is a full-text match, so nearly every ticket reads as taken and free work gets skipped silently and permanently; a branch regex demanding a delimiter on both sides misses `fix/<N>` and `<N>-slug`; grepping a worktree's full path false-hits when a parent directory carries the digits. `inflight.sh` handles all three and shows its measurements.
- "Read the issues first, then check what's taken" → probes first; a dropped candidate's full read is pure waste. Probes still stay behind step 2's cut — two of the three hit the network (three round-trips).
- "Only one candidate, I'll just start" → still ask.
- "Blocker is nearly done" → still blocked.
- "I can size this myself, it's obvious" → run `sizing-a-ticket`; its red flags are ones you'd skip.
- "Rebase conflicts are messy, I'll merge main in" → rebase; PR sits on `origin/main`.
- "Tests passed before the rebase" → re-run after.
- "The implementation skill said done, so I'm done" → step 7 always runs; PR is deliverable.
- "I'll wait for CI, then merge it myself" → merge is another session's job. Open PR = done.
- "It's green and obviously fine, I'll add `ready-to-merge`" → maintainer's sign-off, never yours.