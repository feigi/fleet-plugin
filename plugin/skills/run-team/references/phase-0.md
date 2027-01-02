# Phase 0: what each step does and why

Label names in this file are roles; the Label map gives the string to type; a member never derives the map.

`phase0.mjs` runs the start sequence and writes the receipt `.fleet/phase0.json`; SKILL.md's phase 0 step 0 says how to drive it and what to do about each `NEED` line. This file is what each step means, in the order the script runs them, for the controller to read when a step refuses or a line asks for more than SKILL.md says. One heading per step.

**Run it from a Python eval cell, never the bash tool.** That kernel's
environment carries `PI_ARTIFACTS_DIR`, this run's own session directory,
which phase 0 records in its receipt; the bash tool's does not, so there
phase 0 exits 2. `expanduser` is required: a literal `~/…` fails with
`FileNotFoundError`. So is the `stderr` redirect: the cell never shows a
child's stderr. `--session <dir>` overrides the variable. Either way the
directory must have its transcript `<dir>.jsonl` beside it; the directory
itself may not exist yet. An existing directory with no `<dir>.jsonl` beside
it — `~/.omp/agent/sessions/<encoded-cwd>`, which holds every session of the
checkout — names no session: phase 0 exits 2 naming the path and where it
came from, and writes no receipt.

`--objective <word>` is accepted and ignored: every run minimises Spend per
merged PR, so phase 0 prints the one-line notice "the Objective is
retired; every run minimises Spend per merged PR" on stderr and goes on. It
records no objective in its receipt, and a resumed receipt that records one,
whatever the value, is read without comment.

`--baseline-cell <cell>` names the repository's Baseline Cell, the Cell every Pull
dispatches and the quality floor reads.
Until a repository names its own it is `task` at the level the operator's omp `task`
role carries (`task-<level>`, the level suffix of `modelRoles.task`, an omp
abbreviation of a level such as `:med` counting as the full level it runs at,
never the `default` role). Phase 0 records the one it works out
in its receipt as `baselineCell` and prints it with where it came from. A valid
argument (a Cell with an implementer definition) is saved in
`.fleet/baseline-cell.json` and binds every later run until a run names another;
there is no reset flag, and deleting `.fleet/baseline-cell.json` is the way back to
the role-derived Cell. The role is read only when neither the argument nor the saved
value gives a Cell, and never on a resume. A role whose level cannot form a Cell
(`auto`, no level, a level with no `task-<level>` implementer definition, no `task` role,
an `omp` that cannot be read) gives `task-high` and a notice saying why. Phase 0 never
refuses a Baseline
Cell argument or saved value and never asks: an invalid argument is a notice, is not
saved, and the run goes on to the saved value; an invalid saved value is a notice and
the run uses the role-derived Cell; a Cell the install cannot run, a role-derived one
included, is replaced for the run by the
nearest level of its role it does run, a notice naming both Cells; implementer
definitions that cannot be listed are a notice naming that as the cause.
A resumed receipt keeps its `baselineCell`; an argument that would replace the saved
value is saved, and a notice says it applies from the next run. A resumed receipt
recording a value that is no Cell exits 3 naming it.

Merge bot is at most one, none under `no-merge`. `--merge` or `--no-merge` is whether the run's merge bot merges, which phase 0
records in its receipt as `merge: true` or `merge: false`, `true` when neither
is given; both together exit 2. With `no-merge` the fleet takes each PR as far
as `ready-to-merge` and the maintainer merges it: the tick dispatches no merge
bot, a draining run can be over with `ready-to-merge` PRs still open, and it reaps
after each PR it reads merged. It is fixed for the run: a resumed receipt keeps
the one it records — `merge` when it records none — and a resume that names the
other exits 2 naming both, leaving the receipt as it was. A resumed receipt
recording anything but `true` or `false` exits 3 naming the value. The tick
reads it from this receipt and from no flag of its own.

Exit 3 is a step that failed: its line carries the refusal, so fix the cause
and run it again.

Once per run, at start. Supply is automatic after that: the tick
refreshes the Shortlist itself, and every admission is a **Pull** — one ticket
into one free implementer slot, the moment it frees (phase 1).

`phase0.mjs` runs the start sequence in
its fixed order — alarm, branch, fast-forward, pin, baseline, labels, ci-workflows, preflight, ruleset,
tier-roles, recursion-depth, effort-cap, metrics, cockpit, rotate, catch-up, reclaim, evict, recipe, fold-in, stranded,
shortlist — prints one `phase0: <step>: <status>` line per step with the
`NEED` lines last, and records each step in `.fleet/phase0.json`, which the
tick reads: it prints `PHASE0-INCOMPLETE` and holds every dispatching row
until the receipt is whole.

**A restarted controller process.** An omp restarted with its session kept is
the same run: its members outlive
the process, held as `parked` or continuing their interrupted turns, so a new
run could put a second member on a live member's worktree. Nothing is rotated
and no new receipt is written: rows, `## Dispatched`, `## Filed`, `## Ruled`,
the drain marker and the receipt's `merge` and `baselineCell` stand, and so do
its In-flight bound and `--spend-dir` unless the call names another. Run phase
0 again, from a Python eval cell or by the command the alarm's restart line
gives. A different session gets a new run.

Every resume first runs `ledger.mjs adopt`, before any step. It moves the
controller record's process and start time to this omp where the recorded one
is dead, leaving `at` and `prior`, and changes nothing where the record is this
omp's own or there is none. It refuses — phase 0 exits 3, the receipt and the
record as they were — a recorded controller alive in another process, which is
one session open twice (end the other), a heartbeat file or process table it
cannot read, and a dead record with no omp above phase 0.

After an adoption `cockpit` runs again, and every call up to and including the
first that exits 0 ends with two lines that change no exit code:
`NEED rearm-watchers` (the CI watcher and, unless `no-merge`, the
`ready-to-merge` watcher) and `NEED census` (apply the **Member unaccounted**
row of **Failure handling** to every live token before trusting it). `pin` is
not re-run, since that would accept a change a member made to the installed
scripts: a plugin updated during the restart fails the instrument check, and
the maintainer rules on it.

The alarm wakes the restarted controller: an idle main session whose directory
is the receipt's `session`, with a due beat, the recorded controller dead and
the run not yet stalled, is told to run phase 0. So reopening such a session
only to read it, inside the stall window, restarts its fleet; past the window
the alarm stays quiet.

## Check the controller alarm

**Check the controller alarm first. Phase 0's first step refuses when this omp's timer is not armed.** The `alarm` step reads `~/.fleet/alarm/<pid>.json`, where `<pid>` is the omp process above the script, and checks that the file names that pid, that process's start time, and this checkout's `.fleet/`. A file that is missing, not JSON, or names something else, and no omp process above the script, each fail the step with exit 3 and a message ending `restart omp`. Restart omp, then run phase 0 again. The step runs on every run of phase 0, one its receipt records `ok` included, because it checks the omp running that run; nothing after it runs until it passes.

## Fast-forward the checkout

**Fast-forward the checkout before the run starts — its own tracked files
must be at `origin/main`.** First, `git symbolic-ref -q HEAD` must print
`refs/heads/main`; anything else, stop and tell the maintainer — a checkout
left on a branch whose PR has merged would fast-forward that branch, and the
baseline below would record it as the run's ref. Then
`git fetch origin && git rev-list --count main..origin/main`;
non-zero means the checkout is behind, so `git merge --ff-only origin/main`.
`phase0.mjs` does this itself and records the move as `ok`, naming the
count. It still runs because the workspace's own tracked files —
`docs/metrics/*`, the repo's own docs and CI-facing files — are what this run
reads and appends to, and the baseline below is recorded after it: recording
the baseline before that fast-forward would record a HEAD behind `origin/main`
as the run's own. The rules
come from the installed package, which a fast-forward does not touch, so
nothing you read is stale after it and no re-run follows. The usual cause of
a stale checkout is the PREVIOUS run's own close-out PR, which lands the
metrics and docs THIS run builds on and nothing pulls them. A
`git fetch origin failed:` refusal that could not connect, while the shell
uses a proxy and `origin` is an HTTPS URL, means the eval kernel lacks the
proxy variables: list them in omp's `eval.envPassthrough.names`, then run
phase 0 again.

## Pin the instruments

**Pin the instruments, after that fast-forward and before anything reads
them, from this main checkout.** `~/.omp/plugins/node_modules/@feigi/fleet-ctl/scripts/fleet-run instruments.sh --pin`
records what the scripts and runbooks of the Install root — the tree the
fleet executes — say right now, which is what every later gate compares
against; SKILL.md's **Re-check before you act on any instrument reading** says
what its exit codes mean. The pin certifies the Install root and
keeps its baseline in this checkout's `.fleet/`, so a workspace that tracks no
`plugin/…` of its own pins with no flag. A linked Install root (`omp plugin
link`) refuses the pin at exit 2: a fleet run executes an installed package,
so tell the maintainer to `omp plugin uninstall @feigi/fleet-ctl` and
`omp plugin install @feigi/fleet-ctl`, then restart; never run `omp plugin`
yourself. The baseline records the root it
certified beside the digest, and every later check — yours, a finisher's, the
merge gate's own leg — compares it with the live root and refuses when they
differ. Never dispatch a member into a run whose phase-0 pin refused.
`phase0.mjs` records the version the pin wrote into the receipt as
`pluginVersion`, so the run's archived receipt says which plugin it ran.

## Record the main-checkout baseline

**Record the main-checkout baseline in the same step, right after the
pin.** `~/.omp/plugins/node_modules/@feigi/fleet-ctl/scripts/fleet-run main-checkout.mjs --record` writes
`.fleet/main-checkout.sha`: the main checkout's `git status --porcelain
-uall` entries plus a content hash of every path they name, and its HEAD —
symbolic ref and commit. Your own
uncommitted work is fine — it is in the baseline and holds nothing. From
then on every `fleet-tick.mjs` compares the main checkout against it and
holds dispatch on any change: the backstop for the stray member
writes `member-write-guard` cannot see — an `eval` cell, `bash` text that
reaches this checkout past its leading `cd`, or `bash` from a member whose
leading `cd` may name it. `.fleet/`, `.worktrees/` and
`.agent-brain/` are gitignored and never trip it. Nor does this run's own
bookkeeping: `docs/metrics/tier-outcomes.tsv` and
`docs/metrics/member-outcomes.tsv`,
which you write mid-run, are left out by name — anything else under
`docs/metrics/` still trips it. **The same
command is the clear, and it overwrites; it never compares.** On `MAIN-CHECKOUT-DIRTY`
the maintainer resolves the stray paths FIRST — inspect, keep or remove
them — and only then re-runs `--record`; re-recording over unresolved paths
certifies them. **Never re-record over `MAIN-CHECKOUT-UNKNOWN`**: that
walks the run from "could not look" to "certified clean" in one step, so
`--record` itself refuses over a baseline it cannot read, over one a newer
plugin wrote, and on any git read that fails. The exceptions are an
older-version baseline and a baseline whose commit is missing from the
repository; the tick's rows say how each is cleared.
`main-checkout.mjs --check` prints the same answer
without a tick.
On `MAIN-CHECKOUT-DIRTY` the maintainer may instead ignore a stray path that is untracked and new since the baseline: an entry in `.git/info/exclude` or in the global excludes file hides it from the check, and the hold clears on the next tick with no re-record. Ignoring never clears a tracked or staged file's change, which `git status` reports whatever the excludes say, nor a pattern that also matches a path the baseline holds, which then reads as changed. Ignoring is the maintainer's decision, never the controller's: the controller never writes an exclude or a `.gitignore` entry. Keep the pattern narrow, because an ignored path is invisible to this check, so a later member write that matches it is never seen.

## Derive the Label map

**Derive the Label map — the Label map derivation step — after the baseline
and before the pre-flight.** The **Label map** (`.fleet/labels.json`) gives
the string this repository's tracker uses for each Label role:
`needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`,
`wontfix`, `in-progress`, `onhold`, `ready-to-merge`. The `labels` step runs
`~/.omp/plugins/node_modules/@feigi/fleet-ctl/scripts/fleet-run label-map.mjs ensure` in this main checkout, which
reads the cached map, the repository's triage-label table and the tracker's
live label list, on every call, and never creates a label.
This step is yours, once per run start: a member never derives the map and
never asks.

- **Exit 0** — the map is in place: the cached one still matches the tracker,
  or one was derived and written. The step is `ok`, its line the map.
- **Exit 3** — a role is uncertain, and nothing was written. The step is
  `pending`, its line the question payload, one JSON object, and phase 0
  prints `NEED answer-label-map`. Nothing after it runs — no pre-flight, no
  Shortlist, no claim — until the map is written.
- **Exit 1** — the table breaks the string rules; what it printed names each
  role, the rule and the fix. **Exit 2** — it could not derive at all: no
  repository, or `gh` could not answer, among the causes its message names.
  Either fails the step, as does any other exit and an exit 3 that printed no
  question to ask (no `certain` record, an empty `uncertain` list, or an
  entry naming no `role`): show the maintainer what the step printed and
  stop. Neither is a question. A `gh` `dial tcp … i/o timeout` while the shell
  uses a proxy means the eval kernel lacks the proxy variables: list them in
  omp's `eval.envPassthrough.names`. Once the cause is fixed, run phase 0 again.

**Ask once, as one question, and wait.** The payload holds `certain`, the
roles already settled (role → string), `uncertain`, one entry per role to
ask about: `{role, suggestion, origin, candidates, exists, was, claimedBy}`,
and `tableFile`, the path of the repository's triage-label table, the file
the reasons below name. It is the payload's string, read from the echoed
payload, never a path you spell yourself.
Put it to the maintainer as one question listing each uncertain role, its
suggestion, why, and the alternatives (`candidates`, the near matches the
tracker has). The why, by the entry:

- `origin` `table`, `exists` false — `declared in <tableFile> but not in the tracker`
- `origin` `table`, `exists` true — `declared more than once in <tableFile> with different labels; the first is the suggestion`
- `origin` `near-match` — `near match in the tracker`
- `origin` `default`, `exists` true — `the default and a near match are both in the tracker`
- `origin` `default`, `exists` false — `nothing found — the default, to be created`
- `origin` `gone` — `was <was> when cached; gone from the tracker (renamed or deleted?) — name the label to use`; its `suggestion` is null, never the vanished string

Any other entry carrying `was` takes the prefix `was <was> when cached, now
gone from the tracker; `, and one carrying `claimedBy` the prefix `your
earlier answer <string> is now <role>'s in <tableFile>; `
when its `by` is `table`, `your earlier answer <string> is now <role>'s label
(its default); ` when it is `default`. End the question with: reply
`defaults` to accept every suggestion, or name `<role>=<label>` for any you
want otherwise — a role with no suggestion must be named; labels that do not
exist are created on your confirmation.

**Write the answer, say how to keep it, run phase 0 again.** Run
`~/.omp/plugins/node_modules/@feigi/fleet-ctl/scripts/fleet-run label-map.mjs set --create` with the reply:
`--accept-suggestions` for `defaults`, and each `<role>=<label>` the
maintainer named. Exit 0 prints the map it wrote; exit 1 is a refusal naming
the role and the rule, nothing written and nothing created — put it to the
maintainer and ask again. In the same reply, tell the maintainer how to make
the answer permanent: add or edit the role's row in the file the payload's
`tableFile` names, the role in the first cell and the string in the
second. The plugin never writes that table, so neither do you. Then run
phase 0 again; `ensure` now exits 0. Exit 2 of `set` is no question: a pair
it could not read (an unknown role, a malformed pair, a role answered twice),
no repository, `gh` could not create or list a label — what it printed names
any label it created before it — or the cache not readable or writable. Show
the maintainer what it printed and stop, as for a failed `labels` step.

## Derive the CI selector

**Derive the CI selector — the CI selector step — straight after the Label
map and before the pre-flight.** The **CI selector** (`.fleet/ci-workflows.json`)
names which of the repository's workflow files gate its pull requests, so no
caller of `ci-state.mjs` depends on a workflow being named `CI`. The
`ci-workflows` step runs
`~/.omp/plugins/node_modules/@feigi/fleet-ctl/scripts/fleet-run ci-workflows.mjs ensure` in this
main checkout, which fetches `origin` and reads the `*.yml`/`*.yaml` files
under `.github/workflows/` at the fetched `origin/main`, the base tip
`ci-state.mjs` compares the selector against. This step is yours, once per
run start: a member never writes the selector and never asks.

- **Exit 0** — nothing is uncertain: the repository has no workflow file
  (nothing to select; `ci-state.mjs` reads `no-ci`), exactly one (taken, and
  written with origin `single`), or the cached selector's `candidates` equal
  the files now there. The step is `ok`, its line the selection.
- **Exit 3** — several candidates and no current selector, nothing written.
  The step is `pending`, its line the question payload, one JSON object, and
  phase 0 prints `NEED answer-ci-workflows`. Nothing after it runs — no
  pre-flight, no Shortlist, no claim — until the selector is written.
- **Exit 2** — no repository, `git fetch origin` failed, `origin/main` or the
  directory could not be read, or the selector exists and cannot be read.
  It fails the step, as does any other exit and an exit 3 that printed no
  question to ask (no `candidates` list, or an entry naming no `path`): show
  the maintainer what the step printed and stop. Once the cause is fixed,
  run phase 0 again.

**Ask once, as one question, and wait.** The payload holds `reason`
(`no-cache`, or `drift` when a selector exists whose candidates no longer
match), `preselected` (a drifted selector's paths that are still candidates,
else empty) and `candidates`, one record per workflow file:
`{path, name, on, jobs}`, its top-level `name:`, its `on:` block exactly as
written and its job keys. Put it to the maintainer as one question: list each
candidate with those three, say that nothing was read out of `on:` — a file
that runs on `push` alone gates through its branch's push runs, which only the
maintainer can tell from the block — name the preselection as the default, and
end with: reply with the paths that gate your pull requests (at least one).

**Write the answer, run phase 0 again.** Run
`~/.omp/plugins/node_modules/@feigi/fleet-ctl/scripts/fleet-run ci-workflows.mjs set <path>…` with the
reply's paths. Exit 0 prints the selection it wrote, with origin
`maintainer`; exit 1 refuses a path that is not a current candidate, naming it
and the candidates, nothing written — put it to the maintainer and ask again.
Exit 2 is no question: no path given, no repository, `git fetch origin`
failed, or the selector not writable. Show the maintainer what it printed and
stop. Then run phase 0 again; `ensure` now exits 0. The selector never says
that no workflow gates pull requests: a repository that gates on its own
suite run alone is `no-ci`, which means no workflow file at the PR's base commit
or at the base tip, and its callers declare it with `--declare-no-ci`.

## Run the pre-flight

**Run the pre-flight, once the pin and the baseline are recorded.**
`~/.omp/plugins/node_modules/@feigi/fleet-ctl/scripts/fleet-run preflight.mjs` checks what this machine and this
repository must give the fleet — the binaries, `gh` auth, `origin/main`,
`.worktrees/` and `.fleet/` ignored, merge commits on, a
ruleset — and prints one `ok`, `WARN` or `FAIL` line per
check, each naming its check. **Exit 1 stops the run:** no shortlist, no
dispatch. Report every `FAIL` line to the maintainer by its check's name;
the run starts again once they are fixed. Exit 2 means it could not run at
all, or every check passed and the marker could not be written, and stops
the run the same way. A pass writes
`.fleet/preflight.json`, keyed to a hash of the check set, and every later
run prints `PREFLIGHT SKIPPED` without a single `gh` call until a check is
added or changed.

## Check the merge gate against its spec

**Check the merge gate against its spec, once the fast-forward has put the
ratified spec in front of you.** Where the workspace checks a ruleset spec
in, `.github/scripts/apply-ruleset.sh --check` compares it to the live gate
without writing anything (no spec checked in → nothing to run, skip it).
Three statuses and they are not interchangeable: **0** the gate is what the
tree says it is; **3** it is not — including the gate having been deleted
or renamed — and the diff it prints says how; **2** the question could not
be answered at all: no spec, no `gh`, a listing or read that failed
outright, or a read that succeeded but withheld `bypass_actors` because
the session lacks repository admin.

A `drift` or `unanswered` ruleset step is advice too: surface the diff and go on.

**3 does not stop the run and is not yours to fix** — reconciling is a
write to the gate protecting this repo, so it needs the maintainer.
Surface the diff and carry on. What it changes is what you may then claim:
every statement this run makes about which checks must pass before a merge
is sourced from the checked-in spec and is true of the live gate only
while this check is green, so a 3 means saying "the gate requires X"
without naming the drift is a false claim, and a 2 means you never learned
either way. Measured 2026-09-23: four contexts the spec required were
enforced by nothing live, and the gap sat
there unnoticed because the only thing that ever read the live gate was a
person choosing to.

## Check omp's recursion depth

**Check omp's `task.maxRecursionDepth`, straight after the `tier-roles` step and
before anything is dispatched.** The fleet nests the controller, then
`fleet-review-runner` and `fleet-fix-applier` (dispatched at depth 1), then the
runner's specialists, refuters, snapshot and test-run agents (depth 2). With the
setting below 2 a runner fails at its first fan-out — omp refuses it with "Cannot
spawn another agent at task depth 1; maximum depth is 1." A stock install can
read 1 (measured on omp 19.4.9), so a fresh machine would fail every review with
nothing pointing at the cause; this step is that pointer.

The `recursion-depth` step reads the setting live, with `omp config get
task.maxRecursionDepth --json` — the merged value, the read the `tier-roles`
step makes of `task.maxConcurrency`. **2 or more, or a negative value (omp's
unlimited), is `ok`** and prints nothing beyond its one line: no `NEED`.
**0 or 1 fails the step**, so the script exits 3 and nothing after it runs. Its
output names the setting, the required 2 and the consequence (`fleet-review-runner`
cannot spawn its specialists), and carries
`NEED raise-recursion-depth`. A value that is no integer fails it too, names what
it got and carries that `NEED`: setting the value cures it. A value that cannot
be read — omp failing, not answering within 10 seconds, or not printing a JSON
object — fails it and names the cause, with no `NEED`: setting it would not cure
that, but a gate that cannot read the setting cannot certify it. Unlike
the `task.maxConcurrency` line, which is a notice and never holds, this one
holds: the tick also holds every dispatching row
(`PHASE0-INCOMPLETE recursion-depth`) while the step is `failed` or `pending`, or
absent from a receipt an older phase 0 wrote.

**On `NEED raise-recursion-depth` the setting is the maintainer's, never yours.**
Report the `NEED` line to the maintainer as it printed, dispatch nothing, and run
phase 0 again once they have set it, once, in omp config (`omp config set
task.maxRecursionDepth 2`). The fleet never writes it: it is session-wide, so a
run that wrote it would change every other session on the machine. The re-run
turns the step `ok` with no new `NEED`. A resumed phase 0 never carries this step's
`ok` the way it carries other passed steps: like `alarm`, it reads again, so a
setting lowered or an omp upgrade mid-run is seen. This is a step of its own, not
a pre-flight check (its pass is cached and would go stale when the setting
changes) and not a `tier-roles` notice (a notice never holds).

## Check omp's effort cap

**Check omp's `task.capEffortAtParent`, straight after the `recursion-depth` step
and before anything is dispatched.** With it on, omp's default, a subagent never
thinks harder than the session that spawned it, `effort` hints and later effort
changes included. `fleet-review-runner` is declared `low`, so its `high` and
`medium` specialists all run `low` and the review still reports `completed`. A
controller below a member's declared level caps that member too, and a
replacement is capped the same way.

The `effort-cap` step reads the setting live, with `omp config get
task.capEffortAtParent --json`, the merged value. **Only `false` is `ok`**, with
no `NEED`. **`true` fails the step**, so the script exits 3 and nothing after it
runs; its output names the setting and the consequence, and carries `NEED
disable-effort-cap`. A value that cannot be read — omp failing, or not answering
within 10 seconds — or that is no boolean fails it too and names the cause, with
no `NEED`: setting it would not cure that. An omp that answers `Unknown setting`
needs an upgrade to 19.8.7 or later, the oldest a run starts on. The tick holds
every dispatching row (`PHASE0-INCOMPLETE effort-cap`) while the step is `failed`
or `pending`, or absent from a receipt an older phase 0 wrote. A resumed phase 0
reads the setting again, never carrying this step's `ok`.

**On `NEED disable-effort-cap` the setting is the maintainer's, never yours.**
Report the `NEED` line as it printed, dispatch nothing, and run phase 0 again
once they have set it. The fleet never writes it, not in omp config and not as a
session override.

**A member spawned under the cap keeps its level when revived**, so it must be
replaced: turning the setting off raises none already spawned.

## Widen the member-outcomes corpus and write the cost report

**Widen the member-outcomes corpus and write the cost report, after the
fast-forward and before the first Pull.**
`~/.omp/plugins/node_modules/@feigi/fleet-ctl/scripts/fleet-run metrics-refresh.mjs` widens a
`docs/metrics/member-outcomes.tsv` written before the newest columns: each row
gains them, `ending` reads `unknown` on an implementer's row, and nothing else
changes. Without that, phase 0, the close-out scrape and
`tier-outcomes.mjs append` refuse the file. Exit 0: it ran. Exit 1 or 2 stops
the run before its first Pull: report the line the script printed on stderr,
fix the cause and run it again — it is safe to repeat.

Last, the script writes the cost report, `.fleet/cost-report.json`: cost and
quality per merged PR by implementer Cell, from `docs/metrics/member-outcomes.tsv`,
`tier-outcomes.tsv` and GitHub, read by nothing that routes. A widen that failed
ends the run before it; the report never sets the exit status, and a
`metrics-refresh: cost report: failed — <why>` line leaves the previous file as it
was. `cost-report.mjs` prints the same report.

## Launch the cockpit

**Launch the cockpit.** On every phase-0 pass, not just the first:
`node ~/.omp/plugins/node_modules/@feigi/fleet-ctl/scripts/fleet-run board.mjs serve --open &` in the
background. It is a read-only mirror of `.fleet/ledger.md` + `gh` — you never
feed or update it, and it survives your own compaction. The launch is
idempotent per workspace when the running cockpit answers the identity
handshake: an already-served workspace's launch finds the running server
over HTTP, prints its URL, and exits 0 without starting a second one —
nothing to skip. It opens nothing either: `--open` opens a tab
only from the launch that binds a port and starts the server, so a
re-shortlist leaves the board tab you already have alone. A second fleet
on another workspace collides with none of that: its own launch derives
that workspace's own port and binds it when free, or scans to the next
free port in its range when the derived one is already held by something
else — either way it gets its own board, just not always on the port its
hash predicts.

The spend panel reads the session directory this run's phase-0 receipt
records, re-read on every tick, so a cockpit that serves a later run follows
that run's receipt. Until that directory exists and holds a member transcript
the panel stays hidden; with no receipt, or one recording no session, it says
`no session recorded — run phase 0 or pass --spend-dir`. Passing
`--spend-dir <path>` to phase 0 overrides the receipt —
`~/.omp/agent/sessions/<encoded-cwd>/<ISO>_<uuid>` (the directory, never
the `.jsonl` file of the same name beside it) — but only on the launch that
starts the server. A phase 0 that finds this workspace's cockpit already
running leaves it reading what it read, flag or not. To put a running
cockpit on `--spend-dir`, stop it first: SIGTERM to the pid phase 0's
`cockpit` line printed when it launched that server.

The cockpit lives as long as the controller its run recorded — the omp
session that owns the run — and exits itself once that session is gone. A
drained run's cockpit stays up while its session stays open, so you can
still watch it. A run started from the same session, or from a later one,
records its own controller, and the cockpit keeps serving it. A resume after
the controller's process was restarted launches it again. A cockpit
launched by hand between runs, while the record still names a dead
controller, keeps serving until a record names a live one. An unreadable
heartbeat file or process table is not a death. Nothing at close-out stops
it and nothing signals its pid.

## Rotate the ledger

**Rotate the ledger before the fold-in below and before shortlisting —
every run, whatever way the previous one ended.** One ledger per run:
`~/.omp/plugins/node_modules/@feigi/fleet-ctl/scripts/fleet-run ledger.mjs rotate` moves the previous run's
`.fleet/ledger.md` byte-for-byte to `.fleet/ledger.<UTC
YYYY-MM-DDTHHMMSSZ>.md` and leaves none behind. What it carries forward
turns on the verdict it reaches below. After `dead` or `none` nothing is
carried — no row, exclusion, `## Filed` or `## Ruled` entry — so an
unchecked `impl-` row a prior run left behind can no longer hold this
run's tick: a dead controller took its in-process members with it. It did
not take their names, which belong to the omp session, and the session
outlives a restart: given `--session <dir>`, as phase 0 passes its own, a
`dead` rotation retires every member and reviewer name with a transcript
in that directory, and writes a new ledger holding them under
`## Retired` and nothing else. It leaves out an unfinished member — a name
the old ledger holds bare, in `## Dispatched` or on any row, and gives an
outcome nowhere — because a restarted omp can continue interrupted turns,
so the tick keeps printing `UNRECORDED` for it, but only until the next
`dead` rotation: the new ledger does not hold that name bare, so that
rotation retires it. A new session's directory
holds no transcript and one not there yet none either, so nothing is
retired; then, as after `none`, this run's first write starts the empty
skeleton. After `ancestor` — this
session's own earlier run, whose members run inside the same omp process
and may still be live — it writes a new ledger holding every row of a
stream (one PR's rows) in which a row carries an unsettled member token
or an open `review=` launch, whole and with every other token on it, plus
every unsettled `## Dispatched` entry and the settled entry of each
member a carried row names; exclusions, `## Filed`, `## Ruled` and the
drain marker are never carried. Every other settled name — in
`## Dispatched` or on any row, and including a name whose outcome is
outside its family's vocabulary, whose line is skipped below — and every
reviewer runner a row launched goes into the new ledger's `## Retired` as
a bare name, with whatever the archive's own `## Retired` held: omp answers a second `task` under a name
this process has used with `<name>-2` while `hub send <name>` keeps
reaching the first, so a settled name stays taken for the session, not
the run. `dispatch` refuses a retired name and names the replacement — one
retry letter past the highest the session has used on that number,
`impl-42-b` for a ticket this session's earlier run worked as `impl-42` —
`review` refuses a retired runner name and names the next free reviewer
name, and `dispatch merge-bot` numbers past retired bots. The tick reads
`## Retired` only to account for a transcript in the session directory: a
ticket an earlier run worked is not claimed by it and can be shortlisted
again. Every reader takes a `## Retired` line's name as its text before
the first `=` — the whole line when there is none — so a name written
with an outcome stays retired; a line whose name is no member or reviewer
name makes `dispatch`, `review` and the tick refuse, naming the line, until
it is fixed by hand.
A line it cannot parse is skipped with a warning naming it, and the
rotation still succeeds; a member name on a skipped line that carries an
outcome is retired all the same, and a bare member token on a skipped row
retires nothing. It prints `{rotated, archive, carried: {rows,
dispatched}, retired, skipped}`. The carried tokens keep the tick from
dispatching onto those members' work, keep their names taken, and give
their late results a token to settle; the stranded-claim step below
reconciles them.
What an unclean end left in
flight comes back through the ordinary per-run path: open PRs through the
fold-in below, `behind-pr:`/`behind-issue:` exclusions through phase 1's
collision and sequence checks, and a claim a dead run left without a PR
through the stranded-claim step below — resumed by a new member under a
new name when its worktree is in this checkout, reported to the
maintainer otherwise. An exclusion that expires with the run that wrote
it (`deferred-to-session-end` and its like) must be restated if it still
holds. **The guard is the
controller record**, `controller` in `.fleet/heartbeat.json`: the omp
process the previous run's rotation found above itself, and that
process's start time. A resume of that run in a restarted omp adopts the
record for the new process. Rotate judges it once, before anything moves. A
recorded controller that is still alive, still the same process (its
start time matches), and not an ancestor of this run refuses — exit 2,
nothing moved — **whatever its heartbeat mark says**, because a
controller can stop beating and keep dispatching. A dead one, a pid
reused by another process, or this session's own earlier run lets it
rotate. With no record the heartbeat mark decides, as the only guard
there is: still beating or acting — a beat inside its window, or with no
beat at all a tick or ledger write inside its window — refuses, naming
the latest beat, tick or ledger write and when it would count as stalled;
a stalled mark, a recorded `--stop`, or no mark at all lets it rotate —
and that fallback proves "not beating", never "dead", and
guards a ledger only: with none to move the mark is not consulted. With no
ledger the record is still judged, so a live recorded controller refuses
even then. It also refuses, nothing moved, when the stamped archive name
already exists, when the process table cannot be read, when a `dead`
rotation given `--session` cannot list a session directory that exists or
cannot read the old ledger, or when
`.fleet/heartbeat.json` exists but cannot be used — unreadable, not JSON,
not a JSON object, or holding a `controller` that cannot be judged — a
record nobody could judge is never taken for no record. On that refusal
phase 0 stops and the refusal goes to the maintainer verbatim: the
controller never edits or removes `.fleet/heartbeat.json`, because
removing it inside a live omp session makes this rotate judge `none` and
forfeits the carry — the live members and the retired names — so this
run could dispatch onto their work and reuse their names. Every writer
(`fleet-tick.mjs`, `fleet-heartbeat.mjs`, the ledger's write subcommands)
leaves such a file as it is. Its last act, ledger or none, is
to replace the record with this run's own — the nearest `omp` process
above it, its start time, as `prior` the verdict it reached on the
record it found (`dead`, `ancestor` or `none`), and as `at` when it wrote
it — or to remove the key when
no `omp` process is above it. The same write stamps `acted`, the time of
this run's latest ledger write, which every write subcommand stamps from
then on. An `adopt` that changes nothing stamps nothing.
That write can fail, and then exit 2 follows
a move: `rotated <file> -> <archive>` on stderr, then the refusal that the
record could not be written. A `dead` rotation given `--session` undoes
that move before it refuses — the ledger first, then the receipts and
`briefs/` — and says so, so a re-run judges the same ledger. A file it
cannot put back is named with the archive that holds it, and a ledger named
that way is restored by hand before phase 0 runs again. Where there was no
ledger before, the undo removes the new one instead; one it cannot remove is
named, and is removed by hand before phase 0 runs again. Run the rotation
before this run's own first tick, beat or ledger write, each of which writes
a mark the fallback reads. Older archives, hand-named ones included, are
left alone.

Before the rotation, `phase0.mjs` puts the held-aside receipt (`phase0.previous.json`) back at `phase0.json`, which `ledger.mjs rotate` then files as `phase0.<UTC stamp>.json`.
`ledger.mjs rotate` archives the run's two receipts with the ledger, under the ledger archive's own stamp: `.fleet/phase0.<UTC stamp>.json` and `.fleet/closeout.<UTC stamp>.json` beside `.fleet/ledger.<UTC stamp>.md`.

## Catch up the run records

**Catch up the run records straight after the rotation, before the reclaim —
every run.** The `catch-up` step copies every run archive in `.fleet/` — the
previous run's, which the rotation has just filed, and any earlier one — into
`docs/metrics/runs/<UTC stamp>/`, and every review's evidence under the
scratch root into `docs/metrics/reviews/<pr>/<run>/`, the same gather the
close-out runs (references/close-out.md). When main lacks a record of a run
that never closed out — no `.fleet/closeout.<UTC stamp>.json` beside its
ledger archive — it commits every file main lacks alone on a branch of its own
in this checkout, pushes it, opens a PR and switches back to `main`; the
metrics files' changes stay in the work tree, out of that commit. The PR is an
Owned PR, so the fold-in below queues it. A run that closed out leaves its
records to this run's close-out, which gathers them again, so the step opens
no second PR carrying the same files and its output says so. A run whose
close-out never ran therefore loses nothing: its ledger, receipts and version
reach main here, and its review evidence is still in scratch when the reclaim
runs, which keeps a merged PR's evidence until main holds it. The step never
stops the run but for a checkout it could not switch back to `main`; a commit
it could not make is named in its output, with the command that failed and how
far it got — a branch pushed with no PR open for it is named so — and the
close-out gathers those files again. The commit skips the workspace's
pre-commit and commit-msg hooks. A failure before the commit exists, a gather
that stops part way included, moves the record files off `main` to
`.fleet/held-records/` until `origin/main` holds them, and the next catch-up
or close-out commits them. What cannot be moved stays on `main`, and the
output names why.

## Reclaim scratch

**Reclaim scratch straight after the catch-up — every run.**
`~/.omp/plugins/node_modules/@feigi/fleet-ctl/scripts/fleet-run reclaim-scratch.mjs --root <scratch>
--after-rotate --apply`, `<scratch>` the path `scratch-root.mjs` prints,
so a run that merges nothing still reclaims the previous run's leftovers
(`reclaim-scratch.mjs`'s header says what it removes).
A merged PR's `pr<pr>/` and Charges files that hold review evidence stay
until `origin/main` holds that evidence under `docs/metrics/reviews/<pr>/`,
and a lookup that cannot answer keeps them.
`--after-rotate` goes on this call always and on no other: rotate leaves
no ledger behind when it had nothing to carry or retire, and the flag
reads that absence as "no live token" — rotate's own verdict — where
without it the script refuses. A ledger rotate did write is read as
usual. Record nothing on the ledger and act on nothing in its receipt.

Without `--after-rotate` — the per-pass sweep `tick --apply` runs after each
merge pass — no ledger refuses the call (exit 2, nothing removed):
mid-run there is always one, so its absence is a fault to look at, never
permission. A `gh` that cannot answer keeps every PR- and ticket-keyed entry.
It prints one JSON receipt — `removed`, `kept` and `failed`, each entry with
its reason — and exits 0 even when a removal failed; record nothing on the
ledger.

Straight after that, the same step reclaims the other keys under the scratch parent:
`~/.omp/plugins/node_modules/@feigi/fleet-ctl/scripts/fleet-run reclaim-scratch.mjs --siblings --root <scratch> --apply`. It
first writes this key's `checkout-path`, the checkout the key was computed from and its
device. A sibling key goes whole only when the checkout its `checkout-path` names is
gone, the directory that held it is still there on that device, and nothing under the key
has changed in 7 days; every other key stays whole, a key with no valid `checkout-path`
included. The call asks
GitHub nothing, runs whatever the root sweep answered, and records nothing on the ledger.
The step's output names each sibling key removed and each kept with nothing changed in 7
days, with the reason. A non-zero exit, and each path its receipt's `failed[]` names, is
listed there too; neither stops the run.

## Evict idle claim trees

**Evict straight after the reclaim — every run.**
`~/.omp/plugins/node_modules/@feigi/fleet-ctl/scripts/fleet-run evict.mjs --after-rotate --apply` is phase 0's own
`evict` step. A claim tree with neither a HEAD move nor a restore in 7 days loses
every path git ignores in it but its `agent-test` runner; the claim, its tree,
its branch and its commits stay (`evict.mjs`'s header says what keeps a tree).
`--after-rotate` reads an absent ledger as "no live token", as it does for the
reclaim. A non-zero exit, and each tree its receipt's `failed[]` names, is listed
in the step's output; neither stops the run. Record nothing on the ledger.

The tick's `--apply` runs `evict.mjs --apply` after every settled merge pass,
straight after its reclaim, and reports it on an `APPLIED evict:` or
`APPLY FAILED evict:` line.

**An evicted tree is restored before a member runs code there.**
`dispatch-prompt.mjs render implementer` and `render fix-applier` refuse a
worktree evict.mjs marked, naming
`~/.omp/plugins/node_modules/@feigi/fleet-ctl/scripts/fleet-run evict.mjs --restore <tree> --apply`: run it, then render
again. It runs the Install step in the tree as a claim does and refuses as a
claim does, except that an exit 126 or 127 names no cause. A refused restore
leaves the tree evicted: dispatch nothing into it, report the restore's
message, and the row comes up again on the next wake.
`render review-runner` and `render finisher` do not refuse: neither member runs
code in the claim tree.

## Derive the Recipe

**Derive the Recipe — the Recipe derivation step — before the fold-in below
and before the first claim.** Every claim runs this repository's Install
step and bakes its Test entrypoint into the member's runner, and every
review runs the Install step, all out of the **Recipe cache**
(`.fleet/recipe.json` beside the common git dir); no script infers either
command. Check it first: `~/.omp/plugins/node_modules/@feigi/fleet-ctl/scripts/fleet-run derive-testcmd.sh .
install --at origin/main`, `~/.omp/plugins/node_modules/@feigi/fleet-ctl/scripts/fleet-run derive-testcmd.sh . check
--at origin/main` and `~/.omp/plugins/node_modules/@feigi/fleet-ctl/scripts/fleet-run derive-testcmd.sh . test --at
origin/main`. **All three exit
0 → the cache is present and valid: use it as it stands and derive
nothing.** Any exits 1 (a refusal about the cache) → derive it; a refusal
naming `--at` says `origin/main` does not resolve, which is no cache fault —
fetch it and check again, since deriving would not help. Any
exits 3 → the reader could not run a tool it needs, so the cache's state is
unknown: fix that environment fault and check again; deriving would not
help. This step is yours: one derivation
per run start at most, never one per member, and a member never derives.
Dispatch a `task` member named `derive-recipe`, agent
`fleet-recipe-deriver`, its prompt the brief `~/.omp/plugins/node_modules/@feigi/fleet-ctl/scripts/fleet-run
dispatch-prompt.mjs render recipe-deriver --member derive-recipe --repo <repo>
--scratch <scratch>` prints, and wait for its report — nothing in this run can
claim before it lands. `<repo>` is this main checkout's absolute path and
`<scratch>` is the absolute path `scratch-root.mjs` prints (SKILL.md's **The
scratch root is computed**); the renderer refuses a relative one. The member
reads the repository,
proposes all three commands — the Install step, the Check step and the Test
entrypoint — and proves them with `recipe-prove.mjs` in a
throwaway worktree of `origin/main`: the Install step must leave the tree
clean, a Check step other than `true` must be green there and turn red under
a deliberate mutation of a tracked file, and the Test entrypoint must be shown to run real tests — the
runner's own non-zero count, or a deliberate mutation of one test that
turns the run red. Only a proof writes the cache, with `derivedAt` (the
`origin/main` commit it ran against) and the proof itself. **`RECIPE
PROVEN`** → re-run the three reads above (`derive-testcmd.sh . install --at origin/main`,
`derive-testcmd.sh . check --at origin/main` and `derive-testcmd.sh . test --at origin/main`);
their output is the Recipe this run uses. **`RECIPE NOT PROVEN`** →
stall, below.

**A usable cache with no `onDemand` gets one migration derivation, which never
stalls the run.** The Recipe also carries an advisory inventory of the checks
the repository offers outside its CI gate (`derive-testcmd.sh . onDemand`;
members read it, and nothing waits on it). `phase0.mjs`'s `recipe` step reads
it once the three reads above all exit 0: when `derive-testcmd.sh . onDemand`
prints `null`, the cache predates the inventory, and the step prints `NEED
derive-recipe-ondemand <commit>`, `<commit>` the `origin/main` commit. Dispatch
`derive-recipe` exactly as above, and wait for its report. For this derivation
only:

- `RECIPE NOT PROVEN` stalls nothing. A failed proof never touches the cache,
  so keep it, go on with no inventory, and report `onDemand inventory not
  derived: <the deriver's reason>` as a note beside the rest of phase 0's
  report. `RECIPE PROVEN` → run `phase0.mjs` again; the cache now carries the
  inventory.
- It is a derivation beside the one at run start and the mid-run re-derivation
  below, and it uses neither of them up.
- Try it at most once per `origin/main` commit. After a failed attempt, write
  the NEED line's `<commit>` to `.fleet/recipe-ondemand-attempt` beside the
  cache, an uncommitted file, and run `phase0.mjs` again. The `recipe` step
  skips the attempt while that file holds the current `origin/main` commit,
  and says so in its output; once `origin/main` has moved, the file no longer
  matches and the next run tries again.

A standalone derivation entry point follows the same rule wherever it runs this
migration derivation: `next-ticket` does, and its `RECIPE NOT PROVEN` there
stalls nothing. `review-and-fix` dispatches the deriver only for a cache with
nothing valid in it, so it has no migration derivation to exempt.

**Where `checkCmd` comes from:** the repository's Check step, out of the same Recipe cache — `~/.omp/plugins/node_modules/@feigi/fleet-ctl/scripts/fleet-run derive-testcmd.sh . check` prints it. Pass it to the fix-applier beside `testCmd`; the review does not run it. Neither member runs the two by hand: `recipe-check.mjs` runs the Check step it reads off that cache, then the `testCmd` it is handed, on the member's staged tree, and writes the record `ledger.mjs settle --from-report` requires of an implementer's and a fix-applier's report.

**Mid-run, a cache that stops running is re-derived once, then the run
stalls.** A claim that refuses because the Recipe cache is
invalid — a command that no longer runs, or an Install step that changed
the tree — is a mid-run trigger: dispatch `derive-recipe` again
exactly as above, then retry what refused. So is the `NEED derive-recipe`
a settle wake prints, `fleet-event.mjs impl-report` for an implementer
settled `blocked` and `fix-report` for a fix-applier settled `failed`: it is
counted in the same once per run, a line printed while that derivation runs
is covered by it, and one printed after its `RECIPE PROVEN` is the second
refusal that stalls the run. What to retry for a wake's line: a fix-applier's
PR is fix-due again and the tick re-dispatches it, unless that `failed` was its
second since the PR's latest review, which escalates (`ESCALATE fix-failed`);
a blocked implementer's ticket is reported to the maintainer and waits for
their `replace #<N>`.
The count is yours to keep; the ledger holds no record of it. The Install step's refusals
fire after the claim has labelled the ticket and created its worktree, so
release that claim with `release-ticket.sh` first (SKILL.md's Failure handling
row for a claim abandoned mid-run). A red suite never triggers it: a failing test is
a finding, not a stale Recipe. Neither the mid-run trigger nor the stall below
applies to the migration derivation above. **Stall:** `RECIPE NOT PROVEN` from any
derivation, or a second invalid-cache refusal after this run's one
re-derivation, halts the run — no Pull, no claim, no review dispatch — and
you report `STALL — Recipe not proven: <cause>` to the maintainer with the
deriver's reason verbatim. A repository the fleet cannot run needs human
hands, the `ready-for-human` cause: a toolchain this machine lacks, a
suite that runs no tests the proof can see, or an Install step, Test
entrypoint or mutation that hangs until the proof's own bound refuses it as
timed out. So does a repository with no test suite: the remedy is to add a
service-free test command to it. It is never a loop: no third derivation, and
never a cache written by hand.

## Fold in every Owned PR a prior run left open

**Fold in every Owned PR a prior run left open, before shortlisting.** An Owned
PR is an open PR, not a draft, whose author is the login `gh api user` answers
to: every member acts through the maintainer's `gh` credentials, so every PR
the fleet opens carries it. A PR that is not owned — another author's, a
bot's, a fork's, a draft — gets no row and no advice, whatever it closes. A
login read that fails fails the step. However an Owned PR is named and
whatever it carries — ticket work whose review was deferred, that run's own
metrics, a Ticketless PR that closes no issue — it is reviewable work no
member otherwise picks up, because the Shortlist holds ISSUES and nothing
looks at inherited PRs. Queue each for review exactly as ticket work: same
review workflow, same fix-applier, same finisher. The fold-in writes it a
`#<pr>` row, `PR#<pr> · inherited (closes #…)`, or `PR#<pr> · inherited
(closes no issue)` for a Ticketless PR, and the tick queues its review off
that row. **Skip a PR a row rotate carried already holds** — its `#<pr>` key,
or the PR of its `impl-<N>=PR#<pr>` token: that row already queues it, and a
`ledger.mjs row` write replaces the whole line, wiping the live tokens
carried on it. Measured 2026-09-03 — a prior run's ticket PR arrived this way
and its review found a defect its own PR body called unreviewed, and a
metrics PR's review then caught two metrics rows the controller had missed in
its own close-out, so no PR is exempt from being wrong. Reviewing them next
run is also what stops one pinning `fleet-tick`'s backlog forever.

## Resume the claims a dead run left without a PR

**Resume the claims a dead run left without a PR — after the fold-in,
before shortlisting.** A claim's label and worktree exist before its first
push, and rotation after a dead run carries no row forward, the candidate
scan excludes `in-progress`, and the in-flight check reads the worktree as
taken — so a
claim the previous run left without a PR is held by nobody until this step
names it. `~/.omp/plugins/node_modules/@feigi/fleet-ctl/scripts/fleet-run stranded.mjs` lists and classifies; you
dispatch. A `report #<n> — <why>` line is the maintainer's and nothing
else, and a `carried` line is a live token to reconcile first. It reads
the `prior` rotate just recorded, never the record
itself, which names this run's own live controller, and prints
`{prior, claims: [{n, t, action, worktree, branch, why}], carried: [{name,
token, row}]}`:

- `prior: dead` — every open `in-progress` issue with no open PR (one with
  an open PR is the fold-in's): `resume` when exactly one worktree for it
  sits under this checkout's `.worktrees/`, on a branch of the `implementer`
  type (`implementer/...`), `report` otherwise. That type marks a fleet
  claim: a worktree on any other branch — a solo session's, say — is
  `report` with a `why` saying it is not a fleet claim and naming the branch,
  whatever its PRs are. An `implementer/...` branch is asked
  `gh pr list --state all --head <branch>` first:
  PRs that all read CLOSED unmerged — none OPEN, none MERGED — make it
  `report` with `why` `PR #<M> closed unmerged`, and so does a list that
  does not answer, or a detached worktree whose branch cannot be asked
  about, never `resume`.
- `prior: ancestor` — this session's own earlier run: no `in-progress` claim is listed.
  `carried` lists every live token rotate carried — its member or runner
  `name` (a `review=wf:` launch's runId), the `token` as the ledger holds
  it, and the `row` carrying it, null for a member only `## Dispatched`
  names. Reconcile them before shortlisting: read `proc://` once, find
  each `name` among this session's jobs, and act on its state.
  `running` → keep the token. `completed` or `failed` → record its
  result from `agent://<id>` as the wake table of **Rule: record, tick, act, beat** records
  that member's report; an output you cannot read is a death the
  Member-killed row confirms. `cancelled` → record it dead. Absent, or a
  state you cannot read → keep the token live and let the Member-killed
  row clear it: a token nothing confirms dead counts as live. Recording a
  death has two forms, here and on the Member-killed row alike. An
  `impl-`, `fix-pr-`, `finisher-pr-` or `merge-bot-` member is settled:
  `ledger.mjs settle <name> killed`. A reviewer is no member `settle`
  takes — `settle review-pr-<n> killed` exits 2 — so its launch is
  settled `=failed` where it stands: a `ledger.mjs review <pr>
  review=member:<name>=failed` call that turns `review=member:<name>` on
  the PR's row into `review=member:<name>=failed`
  (`wf:` launches alike), after which the tick owes the PR
  a review again under the next free reviewer name.
- `prior: none` — no record proves the previous run dead (no record yet, or
  no `omp` process found above the rotation): every `in-progress` claim is
  `report`, and nothing is resumed.
- Whatever `prior` says — every implementer claim on the disk, a worktree
  `.worktrees/<N>-impl-<N>[-x]` or a local branch
  `implementer/<N>-impl-<N>[-x]`, whose issue is open and carries no
  `in-progress` label and no open PR: `report`, never `resume`. Without
  the label no member of the claim is live. A bail that left commits behind
  cannot release its claim — `release-ticket.sh` refuses a branch ahead of
  origin/main — so nothing else names it. Its `why` is the blocker list of
  a read-only `release-ticket.sh <N> impl-<N>[-x] implementer` dry run (for
  example `1 commit(s) ahead of origin/main`), then the two ways out: push
  the branch and open a PR, or release the claim by hand. A dry run or an
  issue read that does not answer still lists the claim, naming why. Under
  `prior: ancestor` such an issue read names neither way out: no
  `in-progress` list was read, so the claim may be the earlier run's live
  member, and its `why` says to check it against `carried`.
  Phase 0 reads the disk and the issue again at every run start, so the
  claim is named until it is pushed or released, whatever any ledger holds.
  A closed issue's claim is not listed.

A `resume` follows the Member-killed row across the run boundary: a new
member under a new name — `impl-<N>-b`, or one letter past the highest
`impl-<N>-<x>` in the archive that rotate printed the path of — on the same
ticket, in the printed worktree and branch, its prompt the dispatch prompt
off a fresh read of the issue plus what it inherits (`git -C <worktree> log
--oneline origin/main..HEAD`, `git -C <worktree> status --short`, and the
files under `<scratch>/impl-<N>/`). Record it the ordinary way —
`ledger.mjs row <N>
"impl-<N>-b"`, then `dispatch-prompt.mjs render implementer --member
impl-<N>-b …`, then `ledger.mjs dispatch <N> impl-<N>-b`, then the `task`
call naming the `agent` it printed, then the tier check — and never
`claim-ticket.sh`: the claim already stands. A `replace #N` writes onto a
row that already stands, holding the closed PR's settled `impl-<N>=PR#<M>`,
which `row` refuses to drop, so its row write carries the row whole, the
way `release #N`'s does: `ledger.mjs row <N> "<text> · impl-<N>-b"`,
`<text>` the row as `ledger.mjs read` prints it, past its leading `#<N>`.
A re-run finds the need met once its row is written. A `report` goes to the
maintainer as `#<N> — <why>` and nothing else: no dispatch, no label change,
no release. One whose `why` reads `PR #<M> closed unmerged` waits on the
maintainer's `replace #<N>` or `release #<N>`, the two words the tick's
`ESCALATE pr-closed` line takes (references/tick-rows.md), and on nothing
else. One whose `why` says it is not a fleet claim is the maintainer's to
release, and neither word applies to it. Exit 2 is a list that did not answer — a `gh` or `git`
failure, a list at its cap, a worktree whose presence cannot be told, or,
after `ancestor`, a ledger that cannot be read — and is never nothing
stranded.

## Build the Shortlist

1. **Build the Shortlist** — `~/.omp/plugins/node_modules/@feigi/fleet-ctl/scripts/fleet-run shortlist.mjs`, then read
   `.fleet/shortlist.json`. The script runs the cheap filters and nothing else
   — no ticket body is read here, because a Pull reads one ticket in full at
   the moment it admits it:

   - **Candidate scan** — `candidates.mjs --require-label ready-for-agent
     --with-dropped`, oldest-first, never re-ranked. Its row count is
     `scanned`, the supply; the rows its to-spec filter removed are
     `dropped`, counted nowhere.
   - **Dependency scan**, `next-ticket` step 2, on each row's `d` array. Open
     blocker → drop.
   - **Live Exclusions** — a ticket whose ledger row reads `excluded ·
     behind-pr:#M` or `excluded · behind-issue:#M` stays out while its premise
     holds (references/pull.md, **Exclusion**).
   - **In-flight check** — `inflight.sh <N>` per survivor. Exit 1 is taken, and
     any other non-zero exit is a check that could not answer, which is never
     free. Both drop the ticket, logged by number.

   It writes the survivors, in order, to `.fleet/shortlist.json` —
   `{scanned, shortlist: [{n, t}], dropped: [{n, reason}]}` — resolved against the git common dir by
   `fleet-dir.mjs`, the one locator `ledger.mjs` resolves `.fleet/ledger.md`
   with too, so you, the tick and a member in its own worktree all name one
   file. **Exit 0 is the file written,
   an empty shortlist included** — the empty queue is an answer. **Exit 2 is a
   refusal**: the scan, the ledger read or the write did not answer, and the
   previous file stands untouched, because an empty file written then would
   read as "no work". Never read 2 as empty.

   Every probe fails CLOSED: an unreadable blocker counts as open, an
   unreadable premise leaves its exclusion standing, an unanswered in-flight
   check counts as taken. A ticket dropped wrongly waits one refresh; a ticket
   admitted wrongly costs a Pull's full read at best and two members on one
   ticket at worst.

   **`--require-label ready-for-agent` mandatory, no fallback** — the script
   fixes it, and you never run `candidates.mjs --allow-fallback` by hand to
   widen the list: `ready-for-human` needs a human to brainstorm first and you
   have no channel to one mid-flight.

   `candidates.mjs`'s exit 3 reaches you as an empty shortlist whose `dropped`
   names every ticket the to-spec filter took, by number and reason — and the
   tick prints the same list on every tick, `specs-dropped=#<N> (to-spec: User
   Stories heading)` on the implementer row. **Exit 3 is not that empty queue, and never a reason to
   widen the net.** It says the labeled query returned rows and the to-spec
   filter took every one: what is queued is to-tickets' input rather than
   claimable tickets, and a member handed one implements an entire spec as a
   single ticket. Log it as
   specs awaiting to-tickets, not as no work — read the numbers off
   `dropped` or `specs-dropped=`, not off stderr, which the tick's own
   refresh discards — and still do not pass
   `--allow-fallback`, whose second pass is unfiltered and so reaches the
   `ready-for-human` and untriaged work you have no channel for. A partial
   drop, survivors and specs together, is named the same way.

