# Fleet Plugin

The **fleet**: scripts, skills, commands and agents that run parallel agents against
a repo's issue tracker, packaged as an omp.sh plugin. This glossary covers the
vocabulary those artefacts share; it is a glossary only, not a spec.

## Language

### Harness

**Harness**:
The agent environment the fleet is loaded into — omp.sh. A fleet artefact
that names another harness's tools is a defect.
_Avoid_: host, platform, client, runtime

### Platform

**Platform**:
The operating system the fleet's scripts run on — macOS, Linux, or Windows via WSL.
Native Windows is not a platform (ADR 0009). Independent of **Harness**. An
artefact that works on only some platforms is a defect.
_Avoid_: OS, host, environment

### Runtime

**Runtime pin**:
The exact node version `.nvmrc` holds — the runtime this repo's own suite is
developed and verified against in CI. It makes no promise to a consumer; that is
the **Consumer floor** (ADR 0010).
_Avoid_: supported version, minimum node, node version (bare), runtime (bare)

**Consumer floor**:
The oldest node the shipped scripts support under a consumer's own `node`,
declared in the root `package.json`'s `engines.node`. The compatibility statement
the **Runtime pin** (ADR 0010) is not.
_Avoid_: pin, required version, engines (bare)

### Claim lifecycle

**Claim**:
A ticket taken by a fleet member, represented by three artefacts together — a branch, a
worktree, and the in-progress label on the issue. A claim's PR is opened from its branch;
release and reap find the claim through that branch, and the implementer's settle refuses
a PR from any other, and a report naming any other.
A fleet claim is `implementer/<N>-impl-<N>` in `.worktrees/<N>-impl-<N>`: one per ticket,
named for the ticket's first implementer, and every later implementer of the ticket works
in it. A claim's ticket is closed only by the claim's own PR: a fleet PR closes no ticket
another claim holds.
_Avoid_: lock, reservation, assignment

**Release**:
Returning a claim so the ticket reads as free again: the worktree gone, the branch
deleted, the label dropped.
_Avoid_: unclaim, close, clean up

**Reap**:
Deleting the branches a merged PR accounts for, and their worktrees, after each merge
pass. That is a branch whose upstream reads `[gone]`, or one with no upstream whose
remote branch is gone and whose tip its merged PR recorded.
Distinct from Release: a reap follows a merged PR, a release follows a claim that never
became one. Scratch is not reaped; see **Reclaim**.
_Avoid_: prune, cleanup

**Reclaim**:
Removing what a run left under its scratch root once nothing can still want it: a
merged or closed PR's `pr<M>/` and disposition records, a closed ticket's `impl-<N>/`,
and anything else idle past 7 days with no live member's name on it — authorized on
GitHub state and age — and each sibling key (another key-shaped directory beside this
run's, under the scratch parent) once the checkout its `checkout-path` names is gone, the
directory that held that checkout is still there, on the device the checkout was on, and
nothing in the key changed for 7 days. A sibling key with no valid `checkout-path` is
kept. All of it by
`reclaim-scratch.mjs` (ADR 0029) — never on git evidence, which is Reap's.
_Avoid_: reap, prune, cleanup

**Evict**:
Removing a tree's installed dependencies — every path git ignores in it except the
`agent-test` runner — while the tree stays. A claim tree is evicted once 7 days pass with
neither a HEAD move nor a restore in it; the claim, its tree, branch and commits stay, and
the Install step runs again before a member runs code there. A review run's snapshot and
copies are evicted when the review ends, and nothing restores them. A fix-applier's round
copies lose their installed dependencies once no fix-applier is live on the PR, and so do a
review run root whose runner died and a finisher tree whose finisher died, once no member
of their kind is live; the root sweep does it, and nothing restores them. Not Reap, Release or
Reclaim, which remove things.
_Avoid_: prune, cleanup, reap, dehydrate

**Upstream**:
The remote-tracking ref a claim's branch tracks. There is none at claim time
(`--no-track`); it is set by the member's first `git push -u` or by the controller's
settle of the implementer's report. Reap selects through `[gone]`, or, for a branch
with none, through the merged PR's recorded heads. It is still never a delete-safety
input; every branch-delete guard measures against the fully qualified base (ADR 0018).

**Registration**:
Git's record that a directory is a worktree of this repo. Independent of whether the
directory itself exists — either can outlive the other.
_Avoid_: entry, admin dir

**Orphaned worktree directory**:
A claim's directory still on disk with its registration already cleared. Invisible to
any check that reads git's registry.
_Avoid_: stray, leftover, ghost

**Stray**:
A registered worktree matching this claim's directory name but not on the claim's
branch. A registry-visible condition — never an Orphaned worktree directory, which by
definition has no registration to be seen through.

**Registration probe**:
The one place the fleet's shell scripts ask git about a worktree before they delete
one, delete a branch, or read an absence as free — `worktree.sh`, sourced, never
copied. Each verdict returns a status and a reason; the caller decides what a refusal
means for it. Its verdicts:
- **Recount** — the registry entries on disk counted against the linked worktrees git
  listed, re-taken before a disagreement is believed. A listing that dropped an entry
  cannot be trusted for any absence.
- **Linkage** — whether a worktree's `.git` answers for that directory itself, rather
  than for another tree it was redirected or symlinked to.
- **Lookup** — which worktree holds a given branch, read off a listing the Recount
  validated; a scan that could not finish is never "no worktree".
- **Cwd guard** — whether removing a worktree would delete the caller's own working
  directory.
- **Release outcome** — which named state a removal left behind (below).
_Avoid_: worktree check, registry guard, linkage check helper

### Consumer repo

**Recipe**:
The commands the fleet needs about the repository it works on — its Install step,
its Check step and its Test entrypoint — derived by agent reasoning over that repository, never
by a table of technologies the plugin knows (ADR 0015). It also carries an advisory
inventory of the repository's On-demand checks, which is no part of the proof.
_Avoid_: config, manifest, detection, project type

**Install step**:
The command that materialises the repository's dependencies in a fresh worktree.
Usable only once it has run there and left every tracked file unchanged. The claim,
the Recipe proof, the review snapshot and the standalone claim in the next-ticket
skill run it with `CI` unset, so a setup script that skips under `CI` still
installs there.
_Avoid_: install, setup, bootstrap

**Check step**:
The command that runs the repository's merge-gating CI checks that are not tests, as
one step. Usable only once it has run green there and a deliberate mutation turns it
red; `true` when the repository's CI has no such check, which needs no proof of its
own. A check red on `origin/main` is not part of it.
_Avoid_: lint, format, static checks

**Test entrypoint**:
The command that runs the repository's own suite. Usable only once it has been run
and shown to execute real tests — a non-zero count, or a deliberate mutation turning
it red; `tests 0` is a failed run.
_Avoid_: test command, runner, testCmd

**Recipe cache**:
The fleet-state record of a proven Recipe, carrying the commit it was derived at and
the proof. Read by scripts, written only by the agent that proved it; absent means
"derive", never "infer". Invalid when a command fails to run, not when tests fail.
_Avoid_: declaration file, fleet.json, lockfile

**On-demand check**:
A check the repository offers outside its CI gate that tests or lints something — one
`pre-commit run --all-files`, a make or npm target, an end-to-end suite — or a
merge-gating CI step the Recipe lists as `uncovered` because it needs a running service.
Inventoried in the Recipe cache's `onDemand` field, derived by reasoning and only
shape-checked, never proven by a run. Advice to the members who change the repository: it
never stands in for a CI job and is never required before `ready-to-merge`.
_Avoid_: optional check, extra test, local CI

**Check-step record**:
A member's own record, written by `recipe-check.mjs` beside its report, that the Check
step and the Test entrypoint both exited 0 on the tree it staged. Keyed to the tree,
not the commit, so a message-only amend keeps it and a content change or rebase does
not. Settle requires it of an implementer's and a fix-applier's report. The member
produced it, so it is a claim, not an attestation.
_Avoid_: test receipt, green stamp, CI record

**Label role**:
A name the fleet's scripts and runbooks use for a label's meaning — the five triage
roles plus `in-progress`, `onhold` and `ready-to-merge`. A role is never typed into a
`gh` command; its name is also its default string (ADR 0035).
_Avoid_: label, canonical label, constant

**Label map**:
The fleet-state record mapping every Label role to the string the consumer's tracker
uses, derived from the repository's triage-label table and its live label list,
confirmed by the maintainer where derivation is uncertain, read by scripts and
runbooks. Absent means "derive", never "infer".
_Avoid_: label config, vocabulary file, alias, `labels.json` (as a term)

**CI selector**:
The fleet-state record (`.fleet/ci-workflows.json`) naming which workflow files gate
the consumer's pull requests: its `candidates` (every `*.yml`/`*.yaml` file under
`.github/workflows/` at `origin/main`, no trigger parsed) and the `selected` ones,
at least one, confirmed by the maintainer unless a single candidate makes it
obvious. `ci-state.mjs` judges a PR on the selected files and refuses when the
candidates no longer match the base tip; `no-ci` means no workflow file at the
base, never an empty selection (ADR 0041). Absent means "ask", never "infer".
_Avoid_: CI config, workflow name, `ci-workflows.json` (as a term)

**Valid green**:
A test run that completed — the command returned on its own, with no signal and no
timeout, deadline or kill having fired — with exit 0, `tests` above 0 and `cancelled` 0.
A summary line alone is not one; neither is a run cut short.
_Avoid_: green, passing run

**Valid red**:
A test run that completed, in which the test the claim names is reported failing.
An exit ≠ 0 with no failing test is not red, and neither is a different test
failing. A red in the full suite only triggers a narrowed run — the Test entrypoint
with arguments appended, counted only when it reports `tests` above 0 and names the
test — and is never evidence on its own.
_Avoid_: red, failing run, non-zero exit

**Kill**:
A mutant producing a Valid red in a narrowed run, plus a Valid green with the named
test passing on the same narrowed command in the same tree with the mutant reverted.
Anything short of both — the red not reproducing, the unmutated tree red too, no
usable run — is inconclusive, never a kill.
_Avoid_: reddened, caught, exit 1

**Unrun dimension**:
A dispatched specialist that returned nothing, even after the review's in-run retry.
It reviewed nothing, so its lack of findings says nothing about the code. It is named
in the review's `dimensionsUnrun`, and the state of the test suite never makes a
dimension unrun.
_Avoid_: skipped dimension, uncovered dimension

**Suite verdict**:
The review's single judgement on its shared test run. The run is usable when it
executed real tests and its exit status is explained by its counts. Otherwise it is
not usable, and the verdict gives the reason, which includes a run that never started
(install skipped, or no suite slot). Usable does not mean green: a usable run can have
failing tests. The verdict says nothing about whether any dimension reviewed.
_Avoid_: test status, run quality

### Release outcome

The state of a claim's worktree after a release attempt. Named states, because the
distinction between the middle two is what an operator's next action turns on.

**Unreleased**:
Registration and directory both still present. Nothing landed.

**Deregistered**:
Registration cleared, directory still on disk. Something landed; the claim is
Partially released.

**Released**:
Registration and directory both gone.

**Indeterminate**:
The probe could not establish which state holds — typically an unsearchable parent
directory. Distinct from Unreleased: nothing is known, rather than nothing happened.
_Avoid_: unknown, failed

**Partially released**:
A release attempt in which at least one artefact was removed before a later step
refused. Reserved for that case — a run that refuses before removing anything is not
partially released, and neither is one that could not measure what it did.
_Avoid_: half-released, incomplete release

### Merge gate

**Merge gate**:
The repository **ruleset** on the default branch — its required contexts plus
strict currency — and never the CI that feeds it: CI produces signals, the gate
consumes them. Governed by ADR 0007, declared in `.github/rulesets/main.json`,
and applied only by `.github/scripts/apply-ruleset.sh`, which proves the write by
re-reading it. A claim about the gate sourced from anywhere else is unverified.
The spec is the **declared** gate and the live ruleset the **enforced** one, and
they diverge from the moment a spec change merges until someone with repository
admin applies it (#1710) — so a claim about what merging requires is a claim
about the declared gate unless `apply-ruleset.sh --check` has just exited 0.
_Avoid_: branch protection, protection rule, CI gate

**Currency**:
A branch whose merge-base with the base branch *is* the base tip. The property
`rebase-check` measures and `strict_required_status_checks_policy` enforces at the
merge button. Distinct from mergeability, which tolerates being behind.
_Avoid_: up to date, fresh, rebased

**Stale green**:
A required check that passed against an older base tip and still reads green.
Inert since ADR 0007 — the gate refuses the merge on currency directly, rather
than waiting for a workflow to flip the colour back.
_Avoid_: false green, cosmetic green

**Expected jobs**:
The CI jobs a PR's bound run must carry for `ci-state.mjs` to read it green:
**H ∪ (D ∩ required)**, per selected workflow file, where H is the reported job names of that file at the PR's
head commit (a job's key, or its literal `name:`), B those at its base commit (`baseRefOid`), D = B − H the jobs the
PR drops, and *required* every status-check context the base branch's rulesets
or classic branch protection still require. Both versions of a file are read at those
commits, never from the caller's working tree. A PR may drop a job only once no
human-owned rule still requires it; jobs it adds are covered because every job
the run reports must succeed. Applies the **Merge gate** to the tooling (#2332).
_Avoid_: required checks (that is *required* alone), the job list

**No-undo audit**:
`no-undo-audit.sh`, run by the merge bot before a rebase: it refuses a dirty
worktree, previews the rebase's conflicts, and names what `main` gained in the
conflicting files since the branch forked — the work a careless resolution
would eat. It sees only what conflicts, so a deletion that replays cleanly is
outside it; that is the **Main gain** check's.
_Avoid_: rebase audit, conflict audit

**Main gain**:
A line on `main` that landed there — by `git blame --first-parent` on
`origin/main`, its landing commit's committer date — after the PR's reference
point R, the earliest author date among the PR's own commits. A main gain the
PR's merge would remove is a hit: `merge-gate.mjs` — the merge bot's
pre-merge conjunction, not the **Merge gate** ruleset — refuses it as
`main-gain-removed:<path>` until it is undone or
acknowledged in the PR body as `main-gain-removal: <path> <key> - <why>`, a
second sign-off scoped to one file and one landing source (ADR 0023). The
post-rebase counterpart of the **No-undo audit**.
A hit's removed lines each carry a `kind`: `modified` when the hunk that removed them also adds lines, `deleted` when it only removes them. A removed line edited in place that keeps every token of its text is not a hit. Nor is a gained line of a hunk that adds lines when either rule clears the hunk: the hunk rule, when every removed token of the hunk — gained and older lines alike, a blank line counting as one token — is among its added lines, as in a re-wrap; the retraction rule, when that holds once a forward reference to a ticket the PR closes (`once #N lands`) is dropped from the removed side and the one token after it may differ in case alone. Cleared lines are listed in the gate's `edited[]`, each entry with the `rule` that cleared it (`line`, `hunk`, `retracted #N`); a `deleted` line is never cleared this way. Each hit carries its `hunks[]`: the lines, the added lines compared against, and the removed tokens they miss (`missing`), which the controller quotes in the one yes/no question it puts to the maintainer before it writes the acknowledgement. The gate reads the PR's closing issues from `closes`, `null` when they could not be read, which turns the retraction rule off.
_Avoid_: lost work, reverted lines, regression

**Rebase-carry**:
A PR head that moved after `ready-to-merge` and still carries the labelled
head's net change: its diff against its own merge base with `origin/main` is
byte-identical to the labelled head's, except for each hunk header's line
numbers and function context and a text file's blob ids, and the labelled head
merges onto the moved head's own merge base into exactly the moved head's tree.
`merge-gate.mjs` proves it from git objects in the
main checkout and accepts the head with the label kept, naming both SHAs in
`rebaseCarry`; any head it cannot prove is `head-moved-after-label` (ADR 0024), which takes the label off.
_Avoid_: clean rebase, patch-equivalent, same patch

### Finisher scope

**Inert diff**:
A PR diff the finisher may skip the acceptance mutation for: every entry a regular-file add, modify or delete, and every path, old side and new, either prose — a plain `.md` or `.markdown` file outside the prompt surface — or data: one of the run-metrics files, or a run record or review evidence file of the allowlisted shape under `docs/metrics/runs/` or `docs/metrics/reviews/` (`isRunRecord`, `run-records.mjs`), outside the prompt surface. `finisher-scope.mjs` reads it from the merge base to the dispatch pin, and its exit 0 is the only verdict that skips the mutation.
_Avoid_: docs-only, prose-only, safe diff

**Prompt surface**:
The files the harness reads as instructions: any `skills`, `agents` or `commands` directory segment, any directory segment that starts with a dot (`.omp`, `.claude`, `.github` and the rest of where a harness keeps its rules and prompts), and any `AGENTS.md`, `CLAUDE.md` or `GEMINI.md`, at any depth. Markdown there changes behavior, so it is never prose. The one exception is a file directly in the root `.out-of-scope/`, spelled exactly so: a rejection record the triage skill writes, read as settled precedent, so the dot-directory rule alone passes over it. Nested or elsewhere, `.out-of-scope` is a dot-directory like any other.
_Avoid_: docs

**Ticketless PR**:
An open PR that closes no issue in its own repository (`ownClosingIssues`, `closing-refs.mjs`) and that no settled `impl-<N>=PR#<pr>` token names. No ticket supplies its acceptance mutation or its ruling, so the finisher skips the mutation and the PR merges unattended only on an **Inert diff**; any other diff halts the finisher `human`, and the maintainer's `ready-to-merge` is the merge. `ticketless.mjs` is the one test for it; ADR 0034.
_Avoid_: chore PR, orphan PR, issue-less PR

**Owned PR**:
An open, non-draft PR whose `author.login` is the login the fleet's `gh` credentials answer to (`gh api user`). Only an Owned PR is folded in at phase 0 or queued for review by the tick; opening a PR as a draft keeps the fleet off it, and another author's, a bot's or a fork's is never owned. `owned-pr.mjs` is the one rule, and each reader reads the login itself; ADR 0034.
_Avoid_: own PR, fleet PR, our PR

**Close-out PR**:
The PR `closeout.mjs finish` opens at the end of a run, carrying exactly the run-metrics files and the run records and review evidence `isRunRecord` (`run-records.mjs`) allows under `docs/metrics/runs/` and `docs/metrics/reviews/`. `finish` merges it itself once CI is green on a head rebased onto `main`; one it leaves open is an ordinary Owned Ticketless PR for the next run.
_Avoid_: artifact PR, metrics PR, run-artifacts PR

### Triage

**Review deferral**:
A ticket capturing a follow-up deferred from a prior PR review. Age carries no
signal about tree state; its premises must be verified against `origin/main`
before triage.
_Avoid_: deferred finding, follow-up

**Remedy-open**:
A defect whose existence is verified and whose fix is not yet chosen. Filed
`needs-triage`, like every issue the plugin creates; triage, not the filer,
decides when its remedy is settled enough for `ready-for-agent`.
_Avoid_: undecided, unclear

### Install

**Package entry**:
`~/.omp/plugins/node_modules/@feigi/fleet-ctl` — where every install kind places the plugin:
a real directory for npm, a symlink for a link. Fixed across versions and kinds, so it is the
one plugin path prose writes down: the Resolver at `scripts/fleet-run` under it, and runbooks
read in place. Its realpath is the Install root.
_Avoid_: install path, plugin dir

**Install root**:
The directory omp actually loaded the plugin from — the realpath of the Package entry. Never a
path any artefact may write down: it is version- or checkout-dependent and changes across
install kinds; prose writes the Package entry instead.
One exception, evidence: the instrument pin's `root=` line and phase 0's pin line record the root they certified, a check compares it with the live root, and nothing ever follows the recorded path.
_Avoid_: cache dir, plugin dir, install path

**Resolver**:
The shipped executable that maps a script name to the Install root and execs it there.
The single door between prose and code: prose runs it as `scripts/fleet-run` under the
Package entry, and a script reached by any other path is a defect. Reads omp's extension
package layout and nothing else.
_Avoid_: shim, wrapper, launcher

**Provenance check**:
The assertion naming the live Install root, its install kind, recorded version and scripts
digest — with a NOTICE when the root is a linked checkout, since then every answer comes from
the dev tree. Refuses loudly when the Package entry does not resolve; writes nothing.
_Avoid_: doctor, healthcheck

**Pre-flight**:
The check set run-team runs at the start of phase 0 (`preflight.mjs`) — what this
machine and the consumer repository must have before anything is shortlisted or
dispatched: the binaries, `gh` auth, `origin/main`, the ignore rules,
the repository settings. A pass is remembered in `.fleet/preflight.json`,
keyed to a hash of the check set. It checks the machine and the repository, never
the install — that is the Provenance check.
_Avoid_: doctor, healthcheck

**Dev link**:
`omp plugin link <checkout>/plugin` — the working checkout registered as the
box's live plugin, so pre-merge iteration edits reach a fresh session with no
reinstall. It outranks every installed copy of the same names until
uninstalled, so it belongs on the dev box only. A fleet run refuses a linked
root, so uninstall the link and install the package before running the fleet.
_Avoid_: dev catalog, local marketplace, dev source

**Install-time precondition**:
An omp setting the fleet depends on, set once by the operator at install and never
written by a run — a run that wrote one would be changing every other session on the
machine to dispatch its own members. Two exist, both session-wide:
`modelRoles.slow|task|smol` pointing at models this install has, the fleet's tier
routes (ADR 0011, ADR 0014, ADR 0021); and `task.maxRecursionDepth` of at least 2,
which `fleet-review-runner` and `fleet-fix-applier` need to spawn their specialists
and refuters (ADR 0040). The former
`enabledProviders` gate retired with the marketplace install route: omp exempts its
own installs from it since 18.2.1, and the native package route never used it.
`tier-roles.mjs --check` is the read that verifies the first; phase 0's
`recursion-depth` step verifies the second and holds the run while it is below 2.
_Avoid_: requirement, dependency, flag

### Shipped surface

**Shipped surface**:
Everything under `plugin/` — the package `files` list ships it whole, so every
file there reaches a consumer's install, comments and runtime strings included.
It names nothing that does not ship: no issue or PR
number of this repo in any form, no foreign tracker number, no repo-internal
`docs/adr`, `docs/specs`, `docs/research`, `docs/agents` or `docs/requirements`
path, no ADR number, no test-file name — it states the claim instead, and
provenance lives
in git history (ADR 0019). `tests/`, where the suite and its support modules
live, is not part of it and the rule does not apply there.
_Avoid_: package, bundle, distribution

### Coordination

**Dispatch**:
Starting a fleet member — a fresh agent under a new identity, never a resumed
one. The controller-to-member vocabulary fixed on #1316.
_Avoid_: spawn, `Agent(...)`, `task`

**Send**:
Messaging a live member — `hub send`.

**Wake**:
A Send that resumes a finished member's transcript. Forbidden for a refill: a
finished member gets a new member under a new name, never a Wake back into
its old one.
_Avoid_: resume, re-task

**Alarm**:
The turn an in-process omp extension starts in an idle controller when its beat
falls due: an ordinary user message marked `[fleet-alarm]` that tells the
controller to run `fleet-event.mjs heartbeat`. It fires only when the session is
idle, never queues, and is inert in a member's session. Not a Wake, which
resumes a finished member.
_Avoid_: ping, timer

**Scratch root**:
The one directory per repository that every fleet member's throwaway files live
under — `~/.fleet/scratch/<repo-key>/`, `<repo-key>` being the workspace's folder
name (a trailing `.git` dropped from a git dir's name), a dash and the first 8 hex characters of the sha256 of its realpath.
Computed by `scratch-root.mjs`, never recorded and never injected by a harness:
the controller writes an absolute path under it into every Dispatch, and a
member never builds a root of its own. Its top level holds `checkout-path`, the
checkout's path and its device, one line each: the checkout the root's path was
computed from, and the device it was on, which the sibling pass reads to tell
whether a key's checkout is gone and whether its drive is mounted; the root's own
path is still computed, never recorded.
_Avoid_: scratchpad, `/tmp` dir, `.fleet/scratch`

**Suite slot**:
One of N exclusive pid-stamped lock files, `~/.fleet/suite-slots/<i>.lock`, that
bound how many full test-suite runs the host executes at once (N is 2 unless
`FLEET_SUITE_SLOTS` says otherwise). Taken by `suite-slot.mjs` for a run with no
arguments and held until it ends; a narrowed run (arguments appended) takes none,
and a wrapper inside a held slot (`FLEET_SUITE_SLOT` set) takes no second. A
waiter takes over a dead holder's slot. A wait that outlasts `FLEET_SUITE_WAIT_S`
exits 75 having launched nothing — not a test result.
_Avoid_: test lock, test slot, semaphore (bare), CPU slot

**Settle**:
A member's job reaching a terminal outcome — `completed`/`failed`/`cancelled`.
Distinct from the member's liveness, which is a separate axis
(`running`/`idle`/`parked`).
_Avoid_: complete, truncated

**Consume**:
The controller deliberately reading and reconciling a settled result —
results auto-deliver, so the discipline is reconciliation, not retrieval.
_Avoid_: return value, retrieve

**Liveness mark**:
The RUN's liveness, not a member's — `beat` in the heartbeat's shared state
file, written only by `fleet-heartbeat` and carrying when the beat was last
seen, the interval in effect at that moment, and a deliberate stop's reason
when `--stop` recorded one. Deliberately not spelled "liveness" bare: that
word already names a member's process axis under Settle above, and the two
are different subjects — one member can be idle while the run beats, and the
run can be dead while a member's process still exists.
_Avoid_: liveness (bare), heartbeat state, pulse

**Controller record**:
The proof of a run's death that the Liveness mark cannot give — `controller`
in the heartbeat's shared state file, written only by the ledger rotation at
phase 0: the omp process that owns the run, its start time, when it was
written, and as `prior` the verdict the rotation reached on the record it
replaced (dead, ancestor or none). Dead means the process is gone or its
start time no longer matches. Where a record exists, only it gates an
action; no record proves nothing.
_Avoid_: pid file, lock, owner

**Stranded claim**:
A Claim a dead run left without a PR: its label and worktree outlive the run,
and nothing else holds it. Phase 0 resumes it under a new member when the
record's `prior` is dead and its worktree is in this checkout, and reports it
otherwise. A Claim with an open PR is not stranded — the fold-in owns it.
_Avoid_: orphan, abandoned ticket

**Stall report**:
What a reader says about a run gone quiet — a Liveness mark that recorded a
stop, or went stale with no recent tick or ledger write beside it, or a run with a Controller
record and no beat of its own whose latest tick, ledger write or record is past
the window — when it was last seen, how overdue that is, how many
tickets are still claimed and in flight, and whether the pool still has
supply — led by whose stall it is off the Controller record: controller alive,
controller gone, or unknown with no record. A mark older than the Controller
record is the previous run's and counts for nothing. Naming a stall acts on nothing;
Stranded claims come back through phase 0, never through the report.
_Avoid_: dead-run warning, stale banner

### Loop

**Shortlist**:
The ordered list of tickets the controller may admit — every open `ready-for-agent`
ticket that survives the cheap filters, oldest first, built in one scan and refreshed
at a low-water mark rather than on empty. Selection is batched here; admission never
is.
_Avoid_: queue, pool, staging, backlog, wave

**Pull**:
Admitting one ticket into one free implementer slot the moment it frees: the Shortlist
head is read, judged, claimed and dispatched — or relabelled by cause, or excluded, and
the next entry tried. The only unit of supply; there is no batch admission and no human
decision per admission.
_Avoid_: refill, stage, batch, wave

**Exclusion**:
A ticket the controller has ruled inadmissible for now, recorded with its premise — the
open PR it collides with or the open issue it sequences after — and skipped until that
premise closes, when it re-enters the Shortlist in its own order.
_Avoid_: demotion, deferral, skip, hold

**In flight**:
A ticket between its Claim and its PR's merge — an implementer live or owed a
replacement on it, or an open PR closing it. A PR closing nothing is never in flight.
_Avoid_: WIP, open work, backlog

**In-flight bound**:
The most tickets a run lets be In flight at once — fixed for the run, set by
`/run-team`'s in-flight argument. Reaching it holds every Pull until a merge brings the
count below it; reviewers, finishers and the merge bot never slow for it. Under
`no-merge` the merge that frees a slot is the maintainer's.
_Avoid_: WIP limit, PR cap, throttle, backpressure, implementer cap, reviewer cap

**Merging**:
Whether a run's merge bot merges: set by `/run-team`'s `merge|no-merge` argument,
`merge` by default, and fixed for the run. With `no-merge` the fleet takes each PR as far
as `ready-to-merge` and the maintainer merges it; the merge bot is the only thing it
switches off — `closeout.mjs finish` still merges the Close-out PR, and a
`/run-merge-bot` the maintainer invokes still merges.
_Avoid_: auto-merge (GitHub's `--auto`, which the plugin never uses)

**Pass**:
One merge bot's lifetime: dispatched on the first `ready-to-merge` label, it merges
every labelled PR one at a time, re-evaluating after each, waits a short grace for late
labels, cut short once no PR is open, reports once and exits. A label seen after the
exit starts a new Pass under a fresh name.
_Avoid_: wave, batch, cycle, round

**PR's row**:
The one ledger row that maps to PR M — the ticket row once `settle impl-<N>=PR#M`
has run, else `#M`. Every token about M lives there, its `review=`/`reviewed=`
record included (written only by `ledger.mjs review`), so the row's token order is
write order.
_Avoid_: `#M` row for a ticketed PR, review row

**Conflict hold**:
Any open PR the run tracks that GitHub reports CONFLICTING, or that a Pass would not
merge because its rebase conflicted and the merge bot will not force a resolution —
recorded as `conflict-hold:#<pr>` on the PR's own row by the merge bot, or by the
controller on the tick's `CONFLICT` line, and cleared only when a fix-applier
dispatched after it settles as landed. Merge-time, never claim-time: distinct from an
Exclusion.
_Avoid_: exclusion, held-behind, blocked

**Exploration Pull**:
A Pull whose implementer cell is drawn rather than dispatched at the
policy cell — every Pull during the router's burn-in, afterwards every 5th
`impl-` row by ledger count, drawn within the Pull's Stratum from its Cell
with one effort level more and less, the bigger model one level less and the
smaller model one level more. Recorded as `exploration_draw = <k>/<K>` in
`ticket-features.tsv`; the member is never told. A Pull the Router routes
without a draw still dispatches at the Cell the Router printed, and is no
Exploration Pull.
_Avoid_: alt-tier, A/B pull

**Exploration draw**:
The pure function (`drawCell`) that picks a cell uniformly from the
eligible cells on an Exploration Pull — during burn-in the starting table's
Cells, afterwards the Stratum's exploration Cells — deterministic from the
session id and ticket number, no RNG, no seed. Each Pull's probability of the
Cell it got is known at the draw, recorded as `assignment_prob` in
`ticket-features.tsv` (blank on a row written before the column: unknown), and
the Fit weighs the Pull by it.
_Avoid_: random draw, coin flip

**Ending**:
How one implementer dispatch finished, read from its own transcript and the
reports it wrote, never from a verdict: a PR, a bail and its cause, a block
mid-implementation, a released claim, a provider error or fallback model, an
exhausted request budget, an abort, a crash, or a Hollow yield. Recorded per
implementer row in the `ending` column of `docs/metrics/member-outcomes.tsv`
as `pr`, `blocked`, `bail:<cause>`, `bail:fixed`, `bail:fixed-refuted`,
`provider`, `budget`, `abort`, `crash`, `hollow`, or `unknown` (the scrape
cannot say, such as for a malformed transcript or a `fixed` bail with no sha
origin/main can answer for); blank on a row that is not an implementer. A
block mid-implementation is recorded as `blocked` from a `blocked` outcome in
the implementer's own report. A PR is the Cell's fault when it merged and was
ruled failed; one closed unmerged counts as spend only. Of the other Endings,
a Hollow yield, an exhausted budget, a `fixed` bail that origin/main refutes
and an `unknown` are the Cell's fault,
so an Ending the scrape cannot name never flatters a Cell; any other bail,
a block mid-implementation and a released claim are the ticket's; a provider
error or fallback model, an abort and a crash are neither's, as is a
dispatch that left no transcript. The ledger's settle token (`=killed`,
`=bailed`, `=blocked`) is not an Ending.
_Avoid_: give-up, outcome (bare, it collides with Release outcome), verdict,
result

**Hollow yield**:
An implementer that ends its own turn with no PR and no valid bail or
`blocked` report, whatever its last message claims; a block it never reported
is one. The Cell's fault, unlike a bail, which names its cause, or a reported
block, which is the ticket's.
_Avoid_: silent bail, give-up

### Tier

**Declared tier**:
The agent file's own frontmatter `model: "@<role>:<level>"` — a fleet tier
route with an explicit level; what the file says, version-controlled, and
the only intent this port records — no dispatch-time ledger entry
duplicates it.
_Avoid_: recorded intent, dispatch-time intent

**Resolved tier**:
What omp wrote about the member after dispatch: `session_init.resolvedModel`
identity plus the `thinking_level_change.thinkingLevel` event — never the
`:suffix`, which is absent when resolution came from an agent's own
frontmatter rather than a `modelRoles` alias. It is judged against the
definition the member's dispatch recorded — for a Pull's first
implementer, that of the Cell the Router printed, drawn or not.
_Avoid_: effective tier, actual model

**Tier route**:
What turns a Declared tier's alias into a model — the operator's
`modelRoles.<role>` entry (`slow`/`task`/`smol`), never a vendor id in the
definition; no per-agent override record exists (ADR 0014).
_Avoid_: mapping, override, translation

**Cell**:
An implementer routing target, `<role>-<level>` — a Declared tier scoped
to the exploration grid and the Router below. One definition per cell
(`plugin/agents/fleet-implementer-<cell>.agent.md`); never a vendor model
name in any cell token, definition, or prose. Which model a Cell ran on is
data, kept per Cell generation.
_Avoid_: tier (bare), alt-tier, model

**Unrunnable Cell**:
A Cell whose level its role's model does not run: `omp models --json` lists no
such effort for the model `modelRoles.<role>` resolves to, or the role is unset,
the model unlisted or its `thinking` null. omp lowers an unsupported level
silently, so a Pull dispatched at one would run at another and every row it
produced would be inadmissible. The Router works it out afresh on each Pull
from `modelRoles` and the catalog and keeps it in neither the cost guard nor
the table; only the Pull's Routing names the Cells it found unrunnable then. A
row naming one routes the default Cell, it is drawn in no draw, and burn-in
counts only the starting Cells the install runs. It lifts by itself once the
role resolves to a model that runs the level. Not a tripped Cell — that is the
cost guard's judgement from evidence, kept in its record; a Cell can be both,
and the Routing then says unrunnable.
_Avoid_: disabled, unsupported, clamped

**Cell generation**:
One Cell on one model: the Pulls whose first Admissible row's Resolved tier
names that model. The model is fixed at dispatch, so a fallback later in the
run does not move it. A Cell is judged on its newest generation; an older one
is reported beside it and never pooled with it, because each model generation
prices and fails differently. A role that returns to an earlier model rejoins
that generation.
_Avoid_: model (bare), cell version, tier generation

**Router**:
The per-repository **Fit** (or the **Starting table**, while there is none)
plus the script that reads it (`ticket-router.mjs`), mapping a ticket's
Stratum and the run's Objective to a Cell, with one row set per Objective.
Not a dispatched member — no `fleet-router` agent definition exists; sizing a
ticket for the table is one `judge()` call in the controller's own eval.
_Avoid_: fleet-router, sizer

**Routing**:
The Router's decision for one Pull at its route step: the policy Cell and the
Pull's Cell, the draw and what made it (burn-in or every 5th Pull), the Stratum
and the numbers that set it, a Slice's parent, the Objective, the Cells the
guard had tripped, the Cells the install did not run, and the reason.
`ticket-router.mjs route` prints it. The Pull's row step keeps
it in the run ledger's `## Routed` section, and the Pull's board card shows it
(compute-board.mjs's cellLine).
_Avoid_: route (bare: the Tier route is the `modelRoles` mapping), routing
line, verdict (that word belongs to a Ruling)

**Fit**:
The Router's table recomputed from the repository's own records, at each phase
0 whose cost guard duty writes a guard, and kept beside the cost guard
(`.fleet/`); never committed, with the blob id of each metrics file it read and
the guard it used recorded so it can be recomputed. It routes that run; each
close-out's evidence routes the next. A run
whose Fit fails routes by the last Fit that computed, else by the **Starting
table**. It holds the tree of Strata, each Stratum's rows and every candidate
Cell's verdict, and what the split gate found at this Fit — what passed, what
stands and a digest of the Pulls it searched — the one thing the next Fit reads
of it: a Fit that failed leaves that as it was, and a Fit over the same Pulls
keeps it, so neither is a look at the gate.
_Avoid_: Preview fit (it was only displayed, beside a table fitted elsewhere),
re-fit (a Fit changes no checked-in table), shadow table, readout

**Starting table**:
The table every repository routes by until its first Fit: one Stratum for every
ticket, the **Baseline Cell**'s level on each of the three models (the table
names no Cell; they are filled in wherever it is read), every row the Baseline
Cell, no estimates, in burn-in. It ships with the plugin and changes only when
the starting point itself does, never by a Fit; nothing from this repository's
own runs is in it.
_Avoid_: default table, seed table, shipped table (it stops routing once a Fit
exists)

**Baseline Cell**:
The Cell a repository names as the one the Router starts from, the cost guard
compares every Cell with and the **Quality floor** reads, `slow-high` until it
names its own (`/fleet-ctl:run-team --baseline-cell <cell>`, saved in
`.fleet/baseline-cell.json` and binding every later run until a run names
another). Phase 0 works it out once and records it in the receipt as
`baselineCell`; its **Starting set** — its level on each of `slow`, `task` and
`smol` — is what burn-in draws and counts and the Cells the Fit always judges;
the Fit judges any other Cell beside them for as long as the records hold
counted Pulls of its newest generation. A Cell a ledger row names with neither
`tier=` nor `cell=` is `slow-high` whatever the Baseline Cell. Changing it
resets nothing: the guard and the Fit compare a Cell with it only over the
stretches both were drawn in.
_Avoid_: default cell, anchor

**Cell evidence**:
What the cockpit's Cell evidence tab shows about why each implementer Cell is
used: one view of the Fit that routes the run — the tree of Strata, each row's
Cell with every candidate's verdict and interval, burn-in progress, what each
Stratum is exploring, the Cells the cost guard has tripped, the Cells the
install does not run (**Unrunnable Cell**: each with its role, the model the
role resolves to and the levels that model runs), a notice when a
role's model changed and burn-in restarted, and a flag when the Fit failed and
the last good one routes; per Cell, what the cost guard holds it to; and,
through each board card, every live Pull's Routing. Every figure is read from a
record, never recomputed by the cockpit, and shown beside its trust status.
_Avoid_: tier outcomes, router stats, readout

**Stratum**:
A group of tickets that shares a row, and so a Cell: a leaf of the Router's tree
of readable splits on inputs recorded at dispatch, such as brief length,
criteria, kind or the paths a brief names. It is learned per repository from its
own Pulls: the tree starts as one Stratum, and a split stands only after the
evidence shows it pays at two consecutive Fits, to a depth of two splits, and
merges back on one failure. No fixed rule such as light or heavy defines one.
The table's `*` row covers every ticket together: the only Stratum before any
split, and the row a ticket follows when it lacks a split's input.
_Avoid_: cluster, class, size, difficulty, bucket

**Slice**:
A ticket cut from another issue, its parent, which holds its design: its body
opens `Spec: #<N>`, or opens with a `## Parent` section naming the parent. Its
brief is short because the parent holds the design, so its length does not
say what the ticket costs. The body decides, so a later Agent Brief leaves a
Slice a Slice; `Spec #<N>` without the colon, a `## Parent` section naming no
issue and a `Part of #<N>` line make none. Its Routing names the parent.
_Avoid_: spec ticket, sub-issue, child ticket

**Quality floor**:
How far a Cell's fail rate (false claims over claims) may rise above
`slow-high`'s before the Cell is refused: under 15 points. Both holders read
the two Cells only over the stretches in which both were drawn — a stretch is
a UTC calendar week of run date, cut where the recorded plugin version
changes — each stretch on its own and the stretches pooled. The cost guard
holds it over every ticket together and trips the Cell. The Router's Fit also
holds it within each Stratum's rows, afresh at every Fit, and refuses the Cell
only for that row; the Cell still takes Exploration Pulls.
_Avoid_: veto, quality gate

**As-routed**:
How a Pull is booked: as one unit, to the Pull's Cell (`chosen_cell`), the Cell
the Router gave it — drawn on an Exploration Pull, else its policy row's. Its
merge, its Ruling and its Spend are booked there, every implementer dispatched
under it at any Cell included, so a rescue at another Cell still books to the
Pull's Cell. A ticket Pulled twice is two units, and nothing splits across
Cells. Both the cost guard and the Router's fit read Pulls this way, through
`pull-attribution.mjs`.
_Avoid_: as-run, rescuer's cell

**Spend**:
What a Pull cost: the recorded `cost` of every member booked to it — each
implementer dispatched under it, at any cell, the review, fix and finisher
members of its PR, and every member nested under one of those. Merge-bot,
memory and advisor members and the Router's own sizing are no Pull's spend:
they cost the same whatever the Cell. A Pull with a booked member whose cost
went unrecorded is unpriced, never free.
_Avoid_: price, usd, cost (a member's figure, not a Pull's)

**Work time**:
How long a Pull's members worked on it: for each implementer dispatched under
it, at any cell, and each review, fix and finisher member of its PR, the time
from its first transcript entry to its last, without the idle wait each time
omp closes it (until it is woken, if it is) and without any stretch of over an
hour in which no transcript of the run, the controller's included, recorded an
entry; summed. A member nested under one of those adds nothing: its time lies
inside its parent's. Merge-bot, memory and advisor members and the
controller's own turns are no Pull's. A Pull with one of those members' time
unrecorded is untimed.
_Avoid_: wall time, duration, latency, elapsed time, ticket time

**Objective**:
What a run asks the Router to minimise: `cost`, the default, or `speed`. The
run chooses it when it starts, and it is fixed for the run.
Under `cost` the Router's fit chooses each row's Cell for Spend per merged PR;
under `speed` it starts from the `cost` row's Cell as `speed`'s exclusions leave
it (the Baseline Cell where `speed` excludes it) and moves only to one reliably
faster in Work time per merged PR — less working time, not a shorter wait for
review or merge. The Quality floor binds both. The cost guard records why a Cell
tripped (`floor`, `usd`, `minutes`) and each Objective excludes only its own
reasons: `cost` `floor` and `usd`, `speed` `floor` and `minutes`; Exploration
Pulls draw what the run's Objective does not exclude.
_Avoid_: mode, profile, priority, goal

**Admissible row**:
A member-outcomes row whose `subagent_type` is `fleet-implementer-<cell>` for
the Pull's Cell (`chosen_cell`: the Cell the Router gave it, drawn on an
Exploration Pull, else its policy row's), whose recorded effort equals that
cell's level, and which has a resolved model on record — the only rows the
readout script (`cell-readout.mjs`) counts. Whether the Resolved tier matched
the Declared tier is the run ledger's check; the readout never makes it.
_Avoid_: verified row, valid row

**Ruling**:
The verdict on one implementer PR, kept as that PR's row in
`docs/metrics/tier-outcomes.tsv`: whether the work closed its own ticket and
whether it minted a false claim. `tier-outcomes.mjs append` works it out from the
Charges on the PR's first review, before the finisher runs; only a merged PR's
Ruling is given by hand. The Router counts a ticket as merged only through its
Ruling; a decision on an issue, or a reply owed to a member, is not one.
It judges the work as first submitted, so it does not decide the PR's closing
reference: an implementer PR closes its own ticket whatever its Ruling.
_Avoid_: verdict row, tier outcome

**Escalation answer**:
The maintainer's answer to one critical, important or severity-less finding that
a fix-applier deferred `remedy-outside-diff` on a record that broke no rule:
*upheld* (the deferral stands) or *sent back* (apply it in this PR). It answers
one review; a new review counts from none.
_Avoid_: ruling, waiver, override, ack

**Gate verdict**:
A ledger token a dispatch gate reads — a dispositions verdict, an Escalation
answer, a `reviewed=` — written only by the ledger.mjs verb that derives it from
its evidence. The one input an argument supplies is the maintainer's Escalation
answer, accepted only against an escalate the check raised. No verb takes a
verdict token as an argument.
_Avoid_: claim, freeform token

**Charge**:
The fix-applier's reading of one finding that stands on a PR's first review: a
finding that survived its verifiers and was not deferred `false-rationale`, or
a refuted finding that was then reversed. A Charge is `false-claim`, `unmet`,
both, or none with one of three reasons. A Ruling is worked out from the
Charges.
_Avoid_: classification, finding verdict
