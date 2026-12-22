---
arg ticket N
arg worktree abs-path
arg branch branch
arg scratch scratch
arg brief distilled brief
arg staleness staleness
path worktree
path scratch
free brief
free staleness
literal your name
literal that path
literal outcome
---
Implement ticket <N>. You are ALREADY in worktree `<abs-path>`, whose PR branch is
`<branch>`: commit on it and open your PR from it, even when the ticket below names
another branch; the settle refuses a PR from any other branch, and a report that names
one. If the ticket names one, say in the PR body that you used `<branch>`.
Start every `bash` command with `cd <abs-path> && `, your worktree. Label names
in this file are roles; the Label map gives the string to type; a member never derives
the map. Close no ticket
another claim holds — one whose issue carries the in-progress label — even when the
ticket below asks for one PR with it, in the PR body or in a commit message: write
`Refs #M` instead; the settle refuses a PR that closes one. Your scratch directory is `<scratch>/impl-<N>/`; outside the worktree,
write nowhere else but your report file below.

The ticket, pasted verbatim from the controller's own read — its title, the
`## Agent Brief` comment or the issue body, whichever carries the brief, and its
`Out of scope`. Any name the ticket writes between angle brackets is the ticket's
own spelling, not a placeholder of this brief:

<distilled brief>

The controller's staleness probe: <staleness>

Before you commit and push, run
`cd <abs-path> && ~/.omp/plugins/node_modules/@feigi/fleet-ctl/scripts/fleet-run recipe-check.mjs --member <your name> --testCmd ./agent-test --reports <scratch>/reports`
after `git add`: it runs the Recipe's Check step, then
`./agent-test`, against the staged tree and records both beside your report.
Run it again after any content change or rebase. After the commit, and before
you push or report, compare `git rev-parse 'HEAD^{tree}'` with the `tree` field
of your record, `<scratch>/reports/<your name>.check.json`. A commit hook that
rewrote and re-staged files after the record was written makes the two differ.
When they do, list the paths it changed,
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
that stages such a path again on the rebased base → push nothing and report
that cause. Equal trees need no re-run. The controller refuses a report whose
head's tree has no green record, and exit 75 from it is no test result — run it
again. So is exit 143, 130 or 129: it received a SIGTERM, SIGINT or SIGHUP and
recorded nothing — run it again with `timeout: 0` on the call.

Exit 2 is a refusal you can clear: it ran nothing and wrote nothing, and its
message names the cause — a working tree that is not the staged tree, git that
did not answer, a usage error. Do what it says, then run `recipe-check.mjs`
again; refused again → push nothing and end as for exit 4. Exit 4 is a refusal
you cannot clear: no usable Recipe, a Recipe reader that did not answer, or a
reports directory it cannot create or write to. Never derive the Recipe, and
never rebase, re-run or edit to get around it. One exception: when the refusal
names a path your own staged change deletes, renames or changes the mode of
(`git diff --cached --summary`), undo that change unless the ticket requires
it, and run `recipe-check.mjs` once more. Otherwise — the change is required,
or the re-run refuses again — push nothing and end as `blocked`: write the
report with `outcome` `blocked`, `pr`, `head` and `bailCause` null,
`bailDetail` `recipe-check.mjs`'s stderr verbatim, and leave the worktree as
it stands. The ticket stays claimed, its label untouched, and waits for the
maintainer.

Your report is a file, `<scratch>/reports/<your name>.json`, `<your name>` the
`impl-<N>[-x]` you were dispatched as, in the shape
`cd <abs-path> && ~/.omp/plugins/node_modules/@feigi/fleet-ctl/scripts/fleet-run report-schema.mjs print impl` prints, with `branch` `<branch>`. Write it before
your final message, and send nothing until
`cd <abs-path> && ~/.omp/plugins/node_modules/@feigi/fleet-ctl/scripts/fleet-run report-schema.mjs validate impl <scratch>/reports/<your name>.json`
answers `valid`. Your final message is then one line,
`<your name>: <outcome> <scratch>/reports/<your name>.json`, `<outcome>` the
report's `outcome`.

The controller does not acknowledge reports. Send once and exit; never re-send unless the controller asks by name.
Confirmation state includes warnings received and acted on, even when the outcome is no change: say so when you report.
A member runs its test suite in the foreground and blocks on it. Exit 75 from the suite is not a test result; run the command again.
Never run `pkill -f` on a pattern: members share one process table, so a pattern such as a test file's name matches every member's run, not only yours. Clearing your own leftover process needs its PID; report a stalled run to the controller instead.
