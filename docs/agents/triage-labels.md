# Triage Labels

The skills speak in terms of five canonical triage roles. This file maps those roles to the actual label strings used in this repo's issue tracker.

| Label in mattpocock/skills | Label in our tracker | Meaning                                     |
| -------------------------- | -------------------- | ------------------------------------------- |
| `needs-triage`             | `needs-triage`       | Maintainer needs to evaluate this issue     |
| `needs-info`               | `needs-info`         | Waiting on reporter for more information    |
| `ready-for-agent`          | `ready-for-agent`    | Ready for an AFK agent; only triage sets it |
| `ready-for-human`          | `ready-for-human`    | Needs a maintainer, not an AFK agent        |
| `wontfix`                  | `wontfix`            | Will not be actioned                        |

**Filing time.** Every issue the plugin creates is filed `needs-triage` — a
confirmed defect included, because confirming a defect does not settle its
remedy. Only triage sets `ready-for-agent`. A later review landing the same
finding on an open issue comments there and changes no label, so an issue triage
already promoted stays `ready-for-agent`. An open `ready-for-human` issue holds
the deferral the same way: triage already assessed it and attached a brief, so
the comment adds evidence to it and it stays `ready-for-human`. An incident ticket without a
`Mechanism:` line is `needs-triage`; see `docs/agents/incident-policy.md`.
See ADR 0032.

All five roles resolve — label string equals role name. Verified against
`gh api repos/feigi/fleet-plugin/labels` on 2026-09-08 (re-run after the repo was
renamed from `feigi/claude-config`, where the original 2026-07-30 check was made);
`needs-triage` and `needs-info` were created that day, the other three predate them.

When a skill mentions a role (e.g. "apply the AFK-ready triage label"), use the corresponding label string from this table.

The fleet reads this table too: it takes the string for each role from the `Label in our tracker` column.

Edit the right-hand column to match whatever vocabulary you actually use.


## Labels that are not triage roles

`wayfinder:*` carries no triage meaning: do not read it as a state in the transition
graph above. `onhold` is different — it is a **modifier on** a triage role, not a
replacement for one.

| Label                 | Meaning                                                          |
| --------------------- | ---------------------------------------------------------------- |
| `wayfinder:map`       | A `/wayfinder` map issue                                          |
| `wayfinder:research`  | Map child ticket, AFK: a fact outside the working directory       |
| `wayfinder:prototype` | Map child ticket, HITL: settled by building something to react to |
| `wayfinder:grilling`  | Map child ticket, HITL: settled by talking it through             |
| `wayfinder:task`      | Map child ticket: manual work unblocking a decision               |
| `onhold`              | Deferred: specified and agent-ready, but not actionable here yet |

The five `wayfinder:*` labels are mandated by `/wayfinder`'s own `SKILL.md` (`:21`,
`:65`, `:113`) and were created here 2026-09-08. See `docs/agents/issue-tracker.md`
"Wayfinding operations". A wayfinder ticket is a **decision** ticket worked one per
session by `/wayfinder`, never an implementation ticket — but the thing keeping it
off a fleet run's Shortlist is not its triage role. `plugin/scripts/candidates.mjs`'s `WAYFINDER_EXCLUDE`
negates all five `wayfinder:*` labels as their own clauses, unconditionally, so a
wayfinder ticket never enters a candidate scan whatever role it carries. A
`ready-for-agent` wayfinder ticket is therefore documentation of readiness, not a
dispatch trigger; do not strip the role off one to make it safe, because it already
is. Selection for these runs through the map's frontier query instead — see
`docs/agents/issue-tracker.md` "Wayfinding operations".

That exclusion is `candidates.mjs`'s alone; the cockpit's pool query
(`plugin/scripts/board.mjs`, `gh issue list --label ready-for-agent`) still
fetches a wayfinder ticket like any other and does not filter it at the gh
layer. Until #1331/PR #1644 that meant such a ticket showed as a pool card
while never being dispatchable. It is now dropped one stage later instead:
`plugin/scripts/compute-board.mjs`'s POOL loop skips any unrowed issue
carrying a `wayfinder:*` label before it becomes a card, filtering by label
prefix rather than by narrowing the gh query — narrowing the query would also
strip the ticket from the title lookups `board.mjs`'s ledger rows use, which
have nothing to do with the pool column.

`onhold` is **not** a spare label. It marks a ticket that triage has fully specified
but that cannot be actioned in this repo right now — usually because the fix lives
outside it (`~/.agents/skills/` is not in this repo at all), sometimes because its acceptance
criteria are an open blocker's output. It is the fleet's "real, decided, but out of
reach" marker, which is why `plugin/scripts/candidates.mjs` excludes it too: an agent
dispatched at one would find nothing it is allowed to edit. The fleet (`/run-team`)
only ever works `ready-for-agent` tickets, so that is the only place the fleet reads
`onhold`. Solo `/next-ticket --allow-fallback` is the one documented exception: it
reruns unfiltered over the wider `ready-for-human`/untriaged pool when the labeled
pass is empty, and `candidates.mjs`'s `query()` still drops `onhold` tickets from that
pool too. Outside that one fallback pass — and on `wayfinder:*` or closed tickets
regardless — the label is the maintainer's own bookkeeping, which nothing in fleet-ctl
reads.
