# Lifting the tier-unchecked hold for a closed ticket

`fleet-tick.mjs` keeps `HOLD (tier unchecked impl-<N>)` for the newest
implementer of a ticket with no tier verdict on its row (`tier-ok=`,
`tier-mismatch=` or `tier-unverifiable=`), even when the ticket's issue is
already CLOSED. That is deliberate. The tick does not probe issue state for
unchecked members and does not drop them.

## Why this is out of scope

The closed-ticket lift for `HOLD (tier mismatch …)` exists because its remedy
no longer makes sense once the issue is closed. A mismatch is cleared by
dispatching `impl-<N>-b`, and a closed ticket has nothing left to replace.
If the definition no longer names a Cell, re-checking can never pass either.
Without the lift, that hold would last for the rest of the run.

The unchecked hold is a different kind of hold. Its remedy is to run the
check:

```
~/.fleet/bin/fleet-run tier-check.mjs --batch <file>   # [{"member":"impl-<N>-b","session":"<session>"}]
```

That run writes a verdict for a member whose transcript it finds under the
named `session`: `tier-ok=`, or on a failure a tier-mismatch verdict (a live
member is settled `tier-mismatch`; one already settled some other way carries
a `tier-mismatch=` token on its row). With no transcript it records
`tier-unverifiable=` (exit 3) only for a member settled
`killed` or `released` whose `session` is an existing directory, or whose
transcript holds no `session_init` line. Every other
case with no transcript exits 2 and writes nothing: a live member, a member
settled `PR#M`, `bailed` or `tier-mismatch` (it ran, so its transcript exists
and the `session` is the wrong directory), and a `session` that is omitted,
empty, missing or not a directory. The exit-2 text for a member settled
`PR#M`, `bailed` or `tier-mismatch` under an existing session directory names
the recovery: name the session directory that dispatched it. `tier-ok=` and
`tier-unverifiable=` clear the hold directly. A tier-mismatch verdict on a
closed ticket is then dropped by the mismatch lift. Once the session that
holds the transcript is named, one run is enough.

The check also never mattered only to its own ticket. The dispatch-time tier
check (ADR 0005, layer 2) catches a definition, `modelRoles` or harness
resolution under which a member "could load clean and silently run at the
wrong tier" (ADR 0005, Context, #1298). That fault is in how the fleet
dispatches, so the next Pull would repeat it.
run-team's phase 2 says so: dispatching the next member on top of an
unchecked dispatch multiplies whatever silently degraded. A ticket closing
does not make that risk go away.

Lifting on CLOSED would also open a gap. An implementer whose PR merges and
whose issue closes before its check runs would never be checked. That makes
the per-member refusal (ADR 0017's amendment: the tick hold is the check's
code carrier) optional again.

## Prior requests

- #2504 — "fleet-tick: a CLOSED ticket's unverified replacement (impl-N-b) still HOLDs as tier unchecked"
