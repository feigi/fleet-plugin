# CI State

## What it is for

One script, [`ci-state.mjs`](../../plugin/scripts/ci-state.mjs), that
binds a CI run to a PR's exact head SHA and answers a single question
honestly: is this PR's CI genuinely green, right now? The
[Reviewer](reviewer.md)'s CI check, the [Finisher](finisher.md)'s heavy-
job check, and the [Merge bot](merge-bot.md)'s two `merge-gate.mjs`
reads all call it rather than reading `gh pr checks` directly.

## How it works
1. **Locate.** `ci-state.mjs --pr <n> [--base <ref>]
   [--workflow-file <path>]… [--declare-no-ci]` reads the PR and its
   workflow files — the files named by `--workflow-file`, else the
   **CI selector** (`.fleet/ci-workflows.json`, written by
   `ci-workflows.mjs ensure`, ADR 0041) — at the PR's head commit and at
   its base commit — one GraphQL read, two when the base branch has moved
   past the PR's base commit — never from the caller's working tree.
   Without `--workflow-file`, no workflow file at the PR's base commit, or
   none at the base tip, is `no-ci`, selector or none; while each holds
   one, a selector whose candidates differ from the workflow files at the
   tip is a refusal naming `ensure`. A base commit holding workflow files
   but none of the selected ones — each added, renamed or replaced on the base
   branch since — is a refusal saying the PR needs a rebase onto its base branch
   and a push; `ensure` cannot clear it. Under the fleet a conflict
   fix-applier does that rebase, sent through a conflict hold; a standalone
   reviewer does it itself and waits for the new run.
2. **Bind.** For each selected file it lists that file's runs and, per
   `event` (`push`, `pull_request`, …), binds the newest one on the PR's
   *current* head SHA, then reads every job GitHub's API reports for it —
   nothing is cached, since a rerun rewrites a run's conclusions in place
   with no new push. A file is green only when every event's run is, so a
   red `pull_request` run never hides behind a green `push` run. The
   payload's `runs[]` holds one entry per (file, event), and each `jobs[]`
   entry names its `event`; `missing` and `dropped` name a `file:job` once,
   however many events' runs lack it.
3. **Classify:** **green** (every [expected job](../../CONTEXT.md)
   present and passed: the head workflow's jobs, plus any job the head
   dropped that the base branch's rules still require; a drop no rule
   requires is reported in `dropped`), **not-green** (any failure, or
   an expected job absent from the run), or **`no-ci`** (genuinely no
   workflow directory/file at the PR's base commit or at the base tip —
   a declared absence, never inferred from a read error).
4. **Exit.** 0 = gate satisfied (green, or `no-ci` *with*
   `--declare-no-ci`); 1 = not satisfied (not green, or `no-ci` without
   the declaration — absence never reads as pass); 2 = the question
   itself couldn't be answered.

## Opinionated choices

- **Absence must be declared, never inferred.** `--declare-no-ci`
  exists because a repo with no CI configured and a repo whose CI is
  merely misconfigured must never collapse into the same "no-ci,
  proceed" answer.
- **Head-SHA binding is not optional.** `gh pr checks`'s own failure
  mode is aggregating conclusions *across* runs, so a `pass` inherited
  from a cancelled run on a superseded SHA reads as green without this
  script's re-query.
- **Three exit codes, not two** — the same reason
  [Instruments](instruments.md) splits "changed" from "could not
  answer": a caller needs to know whether the tree said no, or whether
  the question was never actually asked.
