---
description: Settle this repository's Recipe, Label map and CI selector in one sitting - optional, the fleet's flows derive them too
argument-hint: "[recipe|labels|ci-workflows]"
---

Label names in this file are roles; the Label map gives the string to type; a member never derives the map.

The step asked for: `$ARGUMENTS`

Nothing there means all three records, **A plain call**. `recipe`, `labels` or
`ci-workflows` runs that step alone, even when its record is valid. Anything
else is refused: name the three steps and run nothing.

Run every command from the repository's main checkout. **Setup writes no file
of the repository's own**: only what the scripts and the deriver write under
`.fleet/`, and tracker labels the maintainer confirmed. Never edit a tracked
file, and never write a record by hand. An old record stays until a new one is
written, so a step the maintainer abandons, or one that fails, changes nothing.

Read `~/.omp/plugins/node_modules/@feigi/fleet-ctl/skills/run-team/references/consumer-questions.md`
before the first question: it words both questions, writes their answers and
handles a live run's refusal.

## The Recipe

**Read it:** `~/.omp/plugins/node_modules/@feigi/fleet-ctl/scripts/fleet-run derive-testcmd.sh . install --at origin/main`,
then `~/.omp/plugins/node_modules/@feigi/fleet-ctl/scripts/fleet-run derive-testcmd.sh . check --at origin/main` and
`~/.omp/plugins/node_modules/@feigi/fleet-ctl/scripts/fleet-run derive-testcmd.sh . test --at origin/main`.
All three exit 0 → valid. Any exits 1 → missing or invalid, derive it; a
refusal naming `--at` is no cache fault, so `git fetch origin` and read again.
Exit 3 → a tool the reader needs could not run: the step failed, and deriving
would not help.

**Derive it:** dispatch a `task` member named `derive-recipe`, agent
`fleet-recipe-deriver`, its prompt naming the main checkout's absolute path as
`<repo>` and `<scratch>/derive-recipe/` as its scratch directory, `<scratch>`
the output of
`~/.omp/plugins/node_modules/@feigi/fleet-ctl/scripts/fleet-run scratch-root.mjs`.
It runs in the background. Its last message is `RECIPE PROVEN`, the cache
written, or `RECIPE NOT PROVEN` with its reason, the cache as it was.

**A valid Recipe with no on-demand inventory** —
`~/.omp/plugins/node_modules/@feigi/fleet-ctl/scripts/fleet-run derive-testcmd.sh . onDemand`
prints `null` — gets one derivation for the current `origin/main` commit,
unless `.fleet/recipe-ondemand-attempt` already holds that commit id. A
`RECIPE NOT PROVEN` there is a note, not a missing record: write the commit id
to that file and report `onDemand inventory not derived: <the deriver's reason>`.

## A plain call

A step that fails never stops the others; keep its cause for the closing list.

1. Read the Recipe, and where it needs a derivation dispatch the deriver. Do
   not wait for it: go on at once.
2. Run `~/.omp/plugins/node_modules/@feigi/fleet-ctl/scripts/fleet-run label-map.mjs ensure` and
   `~/.omp/plugins/node_modules/@feigi/fleet-ctl/scripts/fleet-run ci-workflows.mjs ensure`.
   Exit 0 → nothing to ask. Exit 3 → a question. Any other exit fails that step.
3. Put the questions the two returned to the maintainer **in one message**, and
   wait. One step certain → ask the other's alone. Both certain → ask nothing.
4. Write each answer; one refused write does not hold back the other.
5. Wait for the deriver's report, then print **The closing list**.

## `recipe`

Derive again, whatever the cache holds: dispatch the deriver, wait for its
report, print **The closing list**.

## `labels`

`~/.omp/plugins/node_modules/@feigi/fleet-ctl/scripts/fleet-run label-map.mjs show`.
Exit 1 → there is no valid record to reopen: run
`~/.omp/plugins/node_modules/@feigi/fleet-ctl/scripts/fleet-run label-map.mjs ensure` and handle it
as **A plain call** does. Exit 2 → the step failed.

Exit 0 → show every role with its current string, and ask: reply
`<role>=<label>` for each role to change, or `none`; labels that do not exist
are created on your confirmation. `none` → write nothing.

Otherwise run `~/.omp/plugins/node_modules/@feigi/fleet-ctl/scripts/fleet-run label-map.mjs set`,
with **every role as a pair**, each quoted `"<role>=<label>"`: a named role with
its new string, every other with the string `show` printed. A role without a
pair is derived afresh and can fall back to its row in the triage-label table,
losing the maintainer's earlier answer. Pass no `--create` at first. Exit 1
naming strings that are not in the tracker: where each is one the maintainer
just named, run the same call with `--create`; for a kept string that is gone
from the tracker, ask first whether to create it or which label replaces it.
Every other exit, and how to make the answer permanent, is the shared file's
**Writing the Label map**. Then print **The closing list**.

## `ci-workflows`

`~/.omp/plugins/node_modules/@feigi/fleet-ctl/scripts/fleet-run ci-workflows.mjs ensure --ask`.
Exit 0 → there is nothing to choose, because the repository has no workflow
file or only one: say so, with what it printed. Exit 3 → ask the CI selector
question, the full candidate list with the current selection as the default,
and write the answer. Any other exit fails the step. Then print **The closing
list**.

## The closing list

Print every record held, each read now:

- **Recipe** — the three commands and the on-demand inventory, from the reads
  under **The Recipe**.
- **Label map** — `~/.omp/plugins/node_modules/@feigi/fleet-ctl/scripts/fleet-run label-map.mjs show`.
- **CI selector** — `~/.omp/plugins/node_modules/@feigi/fleet-ctl/scripts/fleet-run ci-workflows.mjs show`.
  A repository with no workflow file at `origin/main` has none to hold: say
  so, it is not missing.

Then name what is missing and why: each record whose read refused, and each
step that failed with an older record still standing — the command's own
refusal, the deriver's reason, an unanswered question or a live run.
