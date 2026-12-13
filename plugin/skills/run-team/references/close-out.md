# Close-out: what each metrics step does and why

Label names in this file are roles; the Label map gives the string to type; a member never derives the map.

`closeout.mjs finish` runs the scrape, the tier-outcomes check, the metrics refresh, the gather of the run records and the review evidence, the commit of the metrics and record files, and the phase-0 receipt move, and SKILL.md's **End of run** says how to drive it. This file is how each of those works, for the controller to read when a step refuses, and how `closeout.mjs reopen` undoes a drain. The verdict rules — what `closed_own_ticket` and `minted_false_claim` mean, and that a value not in hand is left blank — stay in SKILL.md under **Guard: accumulate per PR**, because the controller still rules them.

- **The run ends, or the maintainer says drain** → `fleet-event.mjs drain --reason "<reason>"`
  first (below). The marker is on disk, so the tick
  holds the implementer row at `HOLD (draining)` from then on — for a
  replacement controller too — and keeps the review, fix-applier and merge rows
  firing until the open PRs merge. The drain starts the end of the run; it does
  not end it. **End of run**, in this order:
  1. `~/.omp/plugins/node_modules/@feigi/fleet-ctl/scripts/fleet-run fleet-event.mjs drain --reason "<reason>"` — runs
     `closeout.mjs begin --reason "<reason>"` (references/reaping.md), then the tick. A claim it refuses prints `NEED hand-release #<N> <blocker>`: that
     refusal is the finding, so run `worktree-audit.sh` and decide by hand.
     `begin` selects a claim with no PR and a live or `bailed` implementer token
     on every run, so a claim you keep leaves `begin` at exit 4 on every run:
     release the rest by hand and run `begin` again.
  2. Act on the review, fix-applier and merge rows until the tick prints
     `ACTION: run over → fleet-heartbeat.mjs --stop "<reason>"`, which it does
     once the run is draining with no open PR and no live implementer.
     Under `no-merge` a PR carrying `ready-to-merge` holds nothing once GitHub reads it
     MERGEABLE, no conflict hold stands on it and no finisher, fix-applier or review is
     still at work on it: those PRs stay open for the maintainer, or for a later run's
     phase 0 to fold in.
  3. `~/.omp/plugins/node_modules/@feigi/fleet-ctl/scripts/fleet-run closeout.mjs finish --reason "<reason>"` — scrapes
     the run's member facts, checks the tier-outcomes rows, refreshes the
     metrics, gathers the earlier runs' records and the review evidence,
     commits them with the three metrics files and opens their PR, sets the
     phase-0 receipt aside as `.fleet/phase0.previous.json`, records
     `fleet-heartbeat.mjs --stop`, because every reader takes a recorded stop
     as the end of the run, and then merges the Close-out PR. On `NEED
     merge-wait PR #<n>`, run `finish` again at once. A PR it names `left open`
     is the next run's: you never label or merge it. A `NEED tier-outcomes append <pr>` is a
     reviewed PR with no verdict row — for an implementer's PR, one that never
     reached its finisher, since `ledger.mjs dispatch` refuses that finisher
     until the row exists: run `append <pr>` (**Guard: accumulate per PR**) and run `finish` again. A reviewed
     PR that closes no issue, or several, with no settled `impl-<N>=PR#<pr>`
     token naming it takes no row: the check names it in a `note` line and
     never asks for one. With such a token it is a NEED: `append` takes the
     ticket from the token when exactly one row carries it and, for several
     closing issues, it is among them; otherwise the WARNING behind the NEED
     says why `append` refuses it. A step it fails is
     explained in references/close-out.md. Exit 0 is the run closed.
  Drain only when a documented trigger fired, and name the trigger in `--reason`.
  **Undrain** only when the maintainer asks, never a drain that budget or
  context exhaustion caused (references/close-out.md).

## Scrape the member facts and check the tier rows

**Then record the run's member facts — do not author them.** Scrape EVERY session
directory for this cwd, not one:

```bash
PROJECT_DIR="$(node -e 'import("./scripts/member-record.mjs").then(m => console.log(m.encodeProjectDir(process.cwd())))')"
for d in "$HOME/.omp/agent/sessions/$PROJECT_DIR"/*/; do
  node scripts/member-outcomes.mjs "$d"
done
```

`encodeProjectDir` (defined in `scripts/member-record.mjs`) encodes the cwd
exactly as omp names its session directories — see its comment for the rule — and hand-guessing that path is why
the fleet's own panel once rendered nothing here. The trailing `/` on the glob matters:
the same encoded-cwd directory also holds this cwd's own top-level session
transcripts as loose FILES sibling to the per-session directories, and a
glob without it would try to scrape one of those as if it were a session.

**Do not narrow this to "this run's session" with the newest session for this cwd.** That
answers a different question — the session with the NEWEST transcript for this cwd,
which is not the same as the one you are in. Any other session sharing this cwd —
a second terminal, a second controller run — can hold a newer transcript than
yours at the moment you reach this step, and a second session dispatching
anything while you reach it wins the tie: the run then re-scrapes a stranger's
members, prints a plausible row count and exits 0 while its own facts are
never recorded. Looping every session dir costs a few seconds, cannot pick
wrong, and is idempotent by construction.

The scraper takes the session directory itself and refuses a path it cannot
read — a missing, unreadable or non-directory path all exit 2 — so a wrong
path fails loudly instead of writing nothing and exiting 0. It reports the
run's own YIELD, `scraped N of M members (D dropped)`, alongside the file's
total: read the yield, because the total is the whole corpus and looks
healthy even when every member of this session dropped.

It derives every row from the member transcripts omp already wrote — both the
flat ones and a member's own nested fan-out one level down — so a
second run over the same session changes nothing and a re-run after a member is
re-dispatched picks the new transcript up. **Never hand-edit
`docs/metrics/member-outcomes.tsv`** — it is regenerated wholesale whenever the
role classifier changes, and a hand-entered value would not survive that. The
verdict for a PR goes to `tier-outcomes.tsv` through `tier-outcomes.mjs
append`, as above. Once both files hold this run's rows, and before either is
committed, run `~/.omp/plugins/node_modules/@feigi/fleet-ctl/scripts/fleet-run tier-outcomes.mjs check --live`. Exit 1
names each row whose `tier` disagrees with the one implementer the member facts
say ran for its ticket: correct that row's `tier` to the short name it prints,
or blank it and say why in `note`. Exit 1 also names the PRs of the case where
the latest `run_date`'s filled rows have no implementer row in the member file
and none could be compared, so nothing from that run was checked: append the
run's member rows if they are missing, or blank each named row's `tier` and say
why in `note`.
Each WARNING names a PR this run's ledger marks `reviewed=` that has no row yet
— append it before committing if it is an implementer PR. A reviewed PR that
closes no issue, or several, and that no settled `impl-<N>=PR#<pr>` token
names, is named in a `note` line instead: it takes no row. A WARNING for a PR
that such tokens name but that `append` would refuse says why. A line
saying the PR's closing references could not be read — a reference with no
issue number among the reasons — comes before that PR's WARNING and says why.

## Drain the pending ticket-features rows and refresh the cost guard

**Drain the pending ticket-features rows and refresh the cost guard, after
the member-outcomes scrape and every `tier-outcomes.mjs append`, before the
metrics files are committed.** `~/.omp/plugins/node_modules/@feigi/fleet-ctl/scripts/fleet-run metrics-refresh.mjs --no-fit`
moves `.fleet/ticket-features.pending.tsv` — the row the router script
appended for each Pull at dispatch — into `docs/metrics/ticket-features.tsv`,
deduped on `session`+`agent`, so this run's own rows are in the file that gets
committed; that file is a run artifact too and is committed with the other
two. It then widens a `docs/metrics/member-outcomes.tsv` written before the
newest columns, as at phase 0 — a file already at the current width is left
as it is — and then runs `pr-cost.mjs --guard`, which rewrites
`.fleet/cost-guard.json` from all three files. `--no-fit` computes no Fit:
one Fit per run, at phase 0, so the rows this close-out commits route the
next run, and `.fleet/router-fit.json` is left as it is; the cost report,
`.fleet/cost-report.json`, is rewritten as at phase 0, never failing the run. Exit 0: every duty ran. The guard's own exit 3 (a cell tripped) and 4 (no verdict yet, baseline too thin) are
verdicts the router and `fleet-tick.mjs` read, never failures; the script
absorbs them. Exit 1 names the duty that failed on stderr and the duties after it
did not run; exit 2 is a usage error. At close-out a failure fails the
`metrics` step of `closeout.mjs finish`, so `commit-and-pr` stays pending: fix
the cause and run `finish` again — the pending file stays in `.fleet/` and the
next run's phase-0 pass drains it — and never commit the metrics files with a
drain that failed claiming the corpus is complete.

## Gather the run records and the review evidence

**Gather the run records and the review evidence after the metrics refresh,
before the commit.** The `gather` step of `closeout.mjs finish` copies, from
`.fleet/`, every run archive `ledger.mjs rotate` left there into
`docs/metrics/runs/<UTC stamp>/` — `ledger.md`, `phase0.json`, `closeout.json`,
and a `plugin-version` line from the version the phase-0 receipt recorded —
and, from the scratch root, every review's `review.json` into
`docs/metrics/reviews/<pr>/<run>/`, with each Charges file
(`dispositions-fix-pr-<pr>[-x].json`) beside the review run it answers. The
phase-0 receipt goes in with its `recipe` step's output withheld, because that
output is the Recipe's command lines and a command can carry an environment
assignment; a phase-0 archive that cannot be read as JSON is not gathered, and
the step's output names it. A run's own archives exist only once the next run
has rotated, so the records it carries are the earlier runs'; a file main
already holds comes back byte for byte and adds nothing. A Charges file that
names no review run is not gathered, and the step's output names it. A
directory it cannot list or a file it cannot copy fails the step, so
`commit-and-pr` stays pending: fix the cause and run `finish` again.

## Commit the metrics files and open a PR

The metrics files are the run's own artifacts and none commits itself. Carry
them to main the same way the run carries any other controller-authored change;
leaving a regenerated 5,000-row corpus uncommitted in the checkout is how it gets
discarded by the next `git checkout` with nothing to show it ever ran.

**Commit the metrics files and open a PR — at end of run.** The branch name is
the repository's choice. Make the commit on a branch in the main checkout,
switch back to `main` before the next tick, and never `--record` while on that
branch; the round trip reads clean. An Owned PR still open when the run ends is one phase 0's
fold-in queues for review next run, however it is named, so the files reach
`main` through the same review as ticket work rather than being lost. Stranding
a data row loses it: `member-outcomes.tsv` is regenerated from harness
transcripts the fleet does not own, so re-running the scrape later is worth
only what the harness still holds.

The commit carries the run records and the review evidence beside the three
metrics files, because a review's evidence is deleted from scratch once its PR
has merged and main holds it, and a run's ledger and receipts otherwise stay on
one machine. Only the files `isRunRecord()` in `run-records.mjs` allows are
staged: the shapes above, regular files with no executable bit. Anything else
under `docs/metrics/runs/` or `docs/metrics/reviews/` — a recipe, a transcript,
a brief — is left out of the commit, and the step's output names it.

## Move the phase-0 receipt

**Set aside the phase-0 receipt after the commit — before the heartbeat.** The receipt `.fleet/phase0.json` records each phase-0 step's result and the In-flight bound the tick reads; `closeout.mjs finish` moves it to `.fleet/phase0.previous.json` so the next run can find it under the name `phase0.mjs` reserves for a previous run's receipt, and that run's rotation restores and archives it with the ledger. A missing `.fleet/phase0.json` counts as nothing to move and is `ok`.

The step can refuse in each of these ways:

- The receipt could not be linked to the destination: `cannot move <from> to <to>: <error>`. Nothing was moved. **Fix the cause the error names, then run finish again.**
- `.fleet/phase0.previous.json` already holds a receipt from a different run. **File it by hand as `.fleet/phase0.<UTC stamp>.json`, then run finish again.** That is the name `ledger.mjs rotate` archives a receipt under; a receipt moved to any other name is one nothing files with its ledger. This happens when a previous run's close-out moved its receipt there but the next run never rotated — a controller crash between the move and rotation, or a stalled or deleted run before rotation — or when a run's rotation refused, or found that archive name taken, and put the receipt it restored back there.
- The receipt was moved to the destination but the original copy could not be removed. **Run finish again:** it finds both names are one file and retries the removal. A rare race: the link succeeded but the unlink failed on a stray filesystem error or permission issue. If the removal keeps failing, delete the `.fleet/phase0.json` file by hand so the next run does not try to move it again, and run finish again — with nothing left to move, the step is `ok` and the heartbeat stop runs.

## Undo a drain

**Undrain only when the maintainer asks, and never a drain that budget or context exhaustion caused.** `~/.omp/plugins/node_modules/@feigi/fleet-ctl/scripts/fleet-run fleet-event.mjs undrain --reason "<reason>"` runs `closeout.mjs reopen --reason "<reason>"`, then the tick, as `drain` does. `reopen` refuses (exit 2) once any `finish` step in `.fleet/closeout.json` is `ok`, because the tick and what follows it have already acted; a `finish` whose `tick` failed blocks nothing. Otherwise it puts `begin`'s `drain` and `release` steps back to pending and clears `begun`, then runs `ledger.mjs undrain "<reason>"`, which clears the marker, so the next `begin` drains and releases again. With no marker set it refuses (exit 2). A ledger drained by a bare `ledger.mjs drain`, with no receipt, is only undrained. A claim `begin` released stays released: its ticket goes back to the queue and is dispatched under the next free name (`impl-<N>-b`), because `ledger.mjs dispatch` refuses a name already dispatched this session.
