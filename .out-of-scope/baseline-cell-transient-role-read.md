# Baseline Cell On A Transient Role Read Failure

When no Baseline Cell is named or saved, phase 0 derives it from the
operator's omp `task` role. If omp cannot be read or times out, the run takes
`task-high` and a notice names the read failure. That is the fallback the
Default Baseline Cell ruling specified, and it is never a refusal.

Proposals to change what a failed role read does are refused: keeping the last
cost guard's baseline so the run does not register a switch, or rewording the
notice. The fallback stays `task-high` plus the notice.

## Why this is out of scope

**The notice already tells the two cases apart.** A failed read prints
"modelRoles cannot be read: <why>"; a role with no level prints "carries no
level". The wording is a separate branch with its own test, so rewording it
adds nothing.

**The switch notice goes away with the Router.** Keeping the last cost guard's
baseline would build a rule on `.fleet/cost-guard.json` and phase 0's switch
notice, both of which the Router retirement removes. A rule on that code would
outlive nothing.

**What is left is small and heals itself.** After the retirement the only cost
is one run implementing on `task-high` instead of the role's level, with a
notice naming the cause. A derived Cell is never saved, so the next run reads
the role again. Until the retirement lands, a failed read can also re-key the
Router's Fit and gate for that run, and the next healthy run sees a second
switch.

**Any further rule is a maintainer decision.** Retrying the read, refusing
phase 0, or carrying the previous run's Cell forward would each add a new rule
for a rare, visible case that fixes itself.

Not covered by this refusal: a ruling that a failed role read must not change
the run's Cell. **Reopen only on that ruling**; it is a maintainer decision,
not an agent ticket.

## Prior requests

- #4654 — "Phase 0: a transient omp modelRoles read failure records task-high and reads as a Baseline Cell switch"
