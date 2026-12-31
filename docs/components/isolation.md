# Isolation

## What it is for

Keeping every dispatched member's work — and every specialist's
deliberately mutated tree — from colliding with a sibling's, with the
controller's own main checkout, or with the repository's shared ref
store.

## How it works
1. **Filesystem isolation is stack isolation.** A private worktree copy
   doesn't by itself isolate runtime resources sharing it, so
   [`claim-ticket.sh`](../../plugin/scripts/claim-ticket.sh) derives
   fixed ports (`postgres = 16000 + issue`, `ollama = 22000 + issue`)
   from the ticket number, and `./agent-test` exports one
   `TEST_COMPOSE_PROJECT` name per worktree so N concurrent Compose
   stacks don't collide.
2. **Scratchpad paths need two levels.** An implementer owns
   `<scratch>/impl-<N>/`, a review-side member owns
   `<scratch>/pr<N>/...`, and every child a member dispatches
   partitions further under that (`<scratch>/pr<N>/fix-XXXXXXXX/`) —
   never the shared scratch root directly, never shared with a sibling.
   `<scratch>` is `~/.fleet/scratch/<repo-key>/`, computed by
   `scratch-root.mjs` and written, absolute, into every dispatch prompt —
   no harness supplies it, and a member never builds its own (ADR 0027).
3. **Read-only vs. mutating stay physically separate.** The snapshot a
   review reads is not where anything is mutated, and no two agents share
   a copy. Every copy anything measures or mutates in — a fix-applier's
   own mutation copy, a review specialist's, a review refuter's and a
   standalone review's hand-dispatched refuter's — is built by
   [`measure-copy.mjs`](../../plugin/scripts/measure-copy.mjs): the tree
   at a pinned commit, made a repository of its own, with the Install
   step run in it, inside a `fix-*` round root or a `run-*` run root
   directly under `<scratch>/pr<N>/`. The script refuses a destination
   that is not a new directory there, and no `pr<N>/mutate/` is made.
   The root sweep evicts the installed dependencies of those copies once
   no member of the kind that made them is live
   ([scratch reclaim](scratch-reclaim.md)).
4. **The main checkout is enforced by prompt and by harness.** No
   per-call `cwd` exists in eval's `agent()`, so every
   specialist/refuter prompt has each command open `cd <dir> &&` and
   requires a `CWD-AUDIT:` line back. Behind that, an omp `tool_call`
   extension refuses the write, and a guarded agent's `bash` command that
   does not open that way; for an implementer, fix-applier, review
   specialist or refuter it also refuses a `cd` into the main checkout
   outside `.worktrees/`. The specialists' and refuter's `tools:` lists
   leave out `eval`, which the extension does not read (#1411, #4702,
   #4724,
   [`member-write-guard.mjs`](../../plugin/scripts/member-write-guard.mjs)),
   and [`main-checkout.mjs`](../../plugin/scripts/main-checkout.mjs)
   catches what it cannot see (#2210): Phase 0 records a baseline of the
   main checkout's porcelain entries and their content hashes, plus its
   HEAD — symbolic ref and commit — and every
   `fleet-tick.mjs` compares against it and holds all dispatch on any
   answer but clean. `MAIN-CHECKOUT-DIRTY` holds until the maintainer
   resolves the stray paths and re-baselines — a HEAD move clears itself
   once HEAD reads clean again; `MAIN-CHECKOUT-UNKNOWN`
   until whatever stopped the tick looking is fixed, never by
   re-baselining over it — except a v1 baseline and a baseline whose
   commit is missing from the repository (an amend or reset, then gc),
   which are re-recorded, the latter only after HEAD has been examined
   against `origin/main` and any stray paths resolved;
   `MAIN-CHECKOUT-NO-BASELINE` until the controller records a baseline.
   The `docs/metrics/` tables the controller itself writes mid-run
   (tier-outcomes, member-outcomes and ticket-features) are left out of the
   comparison.
   Ignoring is a third remedy for `MAIN-CHECKOUT-DIRTY`, next to re-baselining and removing: the maintainer may add a stray path that is untracked and new since the baseline to `.git/info/exclude` or the global excludes file, and the hold clears on the next check with no re-baseline. Ignoring never clears a tracked or staged file's change, which `git status` reports whatever the excludes say, nor a pattern that also matches a path the baseline holds, which then reads as changed. The controller never writes an exclude or a `.gitignore` entry, and the pattern is kept narrow, because an ignored path is invisible to this check.
   The same extension also refuses a member's `write`/`edit`/`ast_edit` whose
   target lies inside the live Install root, with no gitignore exemption and
   whichever repository the member's session runs in (#3853); it resolves
   that root on every such call, the way `fleet-run` does. A `bash` or `eval`
   write into the Install root is not refused, by design: the
   [instrument re-check](instruments.md) is what detects one.
5. **The controller's own launches are checked by a second extension.** The
   write guard never guards a top-level session;
   [`launch-guard.mjs`](../../plugin/scripts/launch-guard.mjs) acts in the
   run's controller and nowhere else. It refuses a `task` call that names a
   fleet member with no live record on the ledger (a reviewer: no open
   `review=member:` launch), or a name this session has already launched,
   which omp would rename out of reach of `settle` (#4680). It reads a launch
   off the member's transcript, so a second launch passes while the first is
   still queued, or once it is cancelled before it starts. It knows the
   controller by the pid in the run's controller record, so a restart that
   records no new controller leaves it off (#4685).

## Opinionated choices

- **Never `isolated: true` on a fleet member.** On omp that flag builds
  a workspace outside the claimed worktree and patch-applies changes
  back into the controller's own checkout on completion — the exact
  spill hazard the claim/release model exists to prevent.
- **The write-guard backstop exists because prompt discipline alone
  isn't enough for an unattended fleet.** A member briefed correctly
  can still be wrong under pressure, so isolation is enforced once in
  the prompt and again, independently, by the harness: #1411 prevents,
  #2210 detects.
- **Detection holds; it never reverts.** Concurrent members make a
  stray change impossible to attribute, and re-baselining overwrites
  rather than compares, so clearing the hold is the maintainer's call —
  never over an `unknown` the tick could not look past.
