# Locking the Label Map's Read-Modify-Write

`label-map.mjs ensure` and `label-map.mjs set` each read `.fleet/labels.json`,
ask `gh`, derive a map and write the whole cache back, with no lock across
the read and the write. A cache another session writes in between is
overwritten, and the last writer wins. We don't accept a lock, or a re-check
of the cache before the write, for this.

The windows are the `gh label list` round-trip in both verbs (up to
`GH_TIMEOUT_MS`, 60 s) and, in `set --create`, every `gh label create` call
as well. A maintainer answer is lost only when all of these hold:

- Two sessions in the same clone run `ensure` or `set` at overlapping times.
  The cache lives under the common git dir, so any two worktrees of one clone
  share it; separate clones never do.
- One of them is a `set` recording a maintainer answer.
- The other one writes, from a cache it read before that answer landed: an
  `ensure` whose cache was absent or invalid and whose derivation came out
  certain (an uncertain one exits 3 and writes nothing), or a second `set`
  answering other roles.
- That other write lands last.

The loss is silent: every command exits 0, and later `ensure` runs treat the
overwritten cache as valid.

## Why this is out of scope

**No loss has been seen.** The race was found by a review and reproduced with
a stub `gh` that sleeps; no maintainer answer has gone missing in use.

**The precondition is narrow.** One controller runs per workspace. The
overlap needs a standalone `/next-ticket` or `/review-and-fix` session
running alongside it or another standalone session, while one of them
records a deliberate answer.

**Every option costs more than the risk.** A lock held from the read to the
write would be held across `gh` calls of up to 60 s each, which no lock in
this repo does. A re-check without a lock only narrows the window.

## What would reopen this

A maintainer answer actually lost: a role the maintainer set showing another
string in `.fleet/labels.json`, or its `origin` back to `default`. If it is,
take the `pid-lock.mjs` lock only around the write, as the ledger does,
never across `gh`:

1. Read the inputs (`readDerivationInputs`, `gh` included) and derive, with
   no lock.
2. Take the lock, re-read the cache, and compare it to the copy the
   derivation started from.
3. Unchanged: write and release.
4. Changed: release, and start over from step 1 with a fresh `gh label list`,
   up to a retry bound; refuse non-zero when it is exhausted. Never derive
   again under the lock from the label list already fetched: a concurrent
   `set --create` may have created its label after that list was read, so
   its answer would be missing from it and be dropped, or turn into a false
   exit 3.

Both verbs are synchronous, so the lock wait needs a synchronous sleep
(`Atomics.wait`), not the ledger's async loop. A retried `set --create` meets
labels it already created; `gh label create` says they already exist, which
`set` already treats as success.

## Prior requests

- #4255 — "label-map ensure/set: a cache written during the gh round-trip is lost (no lock across the read-modify-write)"
