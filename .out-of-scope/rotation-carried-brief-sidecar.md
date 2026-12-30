# Carrying Brief Sidecars Across An `ancestor` Rotation

When a run rotates the ledger of an earlier run in the same omp process
(`prior: ancestor`), `ledger.mjs rotate` carries every row that still holds a
live member, but moves the whole `briefs/` directory to `briefs.<stamp>`. A
carried fix-applier, live or already settled on its row, then has no sidecar
in `briefs/`. We don't carry the sidecars, and no reader falls back to the
archive.

Two things follow:

- `ledger.mjs dispositions` run on a carried `red-check` or `conflict`
  fix-applier does not refuse it. The kind guard gives no ruling without a
  sidecar, so the verb writes a phantom `dispositions-mismatch=` and the
  finisher is refused. If an earlier fix-applier's record already failed the
  check on the same review, the phantom is a `dispositions-escalate=` instead.
- `fleet-event.mjs fix-report` does not check a carried `review` or
  `dispositions-retry` fix-applier itself. It prints a `NEED dispositions`
  line with the command to run if the member answered a review.

The kind can still be read by hand, in `briefs.<stamp>/<member>.json`.

## Why this is out of scope

**It has not been seen.** The phantom was found by a review and reproduced on
fixtures. Of the 38 phase-0 receipts in the maintainer's checkout on
2026-12-30, 6 record an `ancestor` rotation, and each of those carried 0 live
tokens.

**The phantom needs a controller mistake.** No script runs the verb on a
member with no sidecar. The `NEED` line limits its command to a fix-applier
that answered a review, and `run-team/SKILL.md` limits the verb to `review`
and `dispositions-retry` fix-appliers.

**It holds a PR; it does not let one through.** On a fixture, one
`dispositions-retry` fix-applier with a complete record cleared a phantom
mismatch, and the finisher then dispatched. A phantom escalate gets no retry:
the runbook hands the PR to a human, and a new review of the PR starts the
count again.

**Every fix costs more than the risk.** Copying briefs adds file work, and a
new failure case, to rotation. Reading the archive puts a rule for picking the
right `briefs.<stamp>` in both sidecar readers. Recording `kind` on
`## Dispatched` changes the ledger grammar. Reading a missing record as no
verdict weakens the gate for a `review` fix-applier that wrote none.

## What would reopen this

Either of these, after an `ancestor` rotation in a real run:

- a carried `red-check` or `conflict` fix-applier gets a
  `dispositions-mismatch=` or a `dispositions-escalate=`;
- a carried `review` or `dispositions-retry` fix-applier goes unchecked
  because its `NEED` line was missed.

A rotation that carries a live fix-applier and causes neither does not reopen
it.

If it reopens, have an `ancestor` rotation copy the briefs of every carried
`## Dispatched` entry from `briefs.<stamp>/` into a new `briefs/`:

1. Include settled members on carried rows. With only the live members'
   briefs copied, a settled `red-check` fix-applier still gets the phantom.
2. Leave `briefs.<stamp>/` whole, and put nothing in the new `briefs/` but the
   carried entries' briefs, so two `ancestor` rotations in a row keep the
   briefs of a member carried twice.
3. A brief that is missing or cannot be copied is a warning naming the member;
   the rotation still succeeds.
4. `dead` and `none` rotations copy nothing, and a member with no sidecar is
   judged as it is today.

`tests/ledger-rotate.test.mjs` asserts that `briefs/` is gone after an
`ancestor` rotation that carries a live entry; that assertion changes with it.

## Prior requests

- #4711 — "ledger.mjs dispositions: a rotation-carried red-check fix-applier has no sidecar, so the kind guard lets the verb write a phantom mismatch"
