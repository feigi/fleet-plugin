# Checking Which Fix-Applier May Lift A Conflict Hold

A conflict hold is lifted by a fix-applier's settle. Two things are not checked
there:

- **The brief kind.** The rule that only a `conflict` fix-applier lifts a hold
  is checked at dispatch and not stored in the ledger. The tick infers the order
  from the tokens, so a `ledger.mjs row` rewrite that drops a live fix-applier
  token, or moves it behind the hold, lets that fix-applier lift it.
- **The rebase.** A `conflict` fix-applier that settles `no-op` or `applied:` on
  a branch that lacks `origin/main` lifts the hold.

We record neither the brief kind nor a base commit on `## Dispatched`, and
`settle` checks neither.

## Why this is out of scope

**Neither has been seen.** The 50 run ledgers committed under
`docs/metrics/runs` as of 2026-12-31 held 32 conflict holds, each lifted by a
different fix-applier. 31 of those were sent to clear the conflict: 28 on a
`conflict` brief, and 3 on a hand-written task to bring the branch up to date
with `main`. All 31 pushed a head containing `main` as of their start. The
other one, a `review` fix-applier, was dispatched after the hold it lifted,
which `dispatch` now refuses. All of these predate holds recorded for a workflow
rename, so they say nothing about that case.

**The brief already states the rebase rule**, and the member has followed it.

**A conflicting PR recovers.** GitHub still reads it as `CONFLICTING`, so the
tick asks for a new hold. The wrong landing counts toward the limit of two
conflict fix-appliers.

**The fix costs more than the risk.** Both checks change the `## Dispatched`
grammar. Making `row` refuse to drop a live token reverses the rule that a
rewrite may drop one.

The accepted risk: after a workflow rename, where GitHub reads the PR as
`MERGEABLE`, a wrongly lifted hold can leave the PR stalled quietly.

## What would reopen this

Either of these in a real run:

- a hold lifted by a fix-applier that was live when the hold was recorded, or
  whose brief kind was not `conflict`;
- a `conflict` fix-applier settling `applied:` or `no-op` on a branch that lacks
  `main` as of its dispatch.

For the first, record the brief kind on the `## Dispatched` entry and let only a
`conflict` entry clear the hold. For the second, record the SHA of `main` at
dispatch on a `conflict` entry and have `settle` refuse a branch that does not
contain it, fetching `main` first.

## Prior requests

- #4741 — "A ledger row rewrite that moves a live fix-applier token after a conflict hold lets a non-conflict fix-applier lift the hold"
- #4742 — "Settling a conflict fix-applier's no-op does not check that the branch contains origin/main"
