# Per-ticket model+effort router: inputs, exploration, instrument, and the constant-table router

Date: 2026-09-28
Status: decided on map #2030 (2026-09-28); accepted as ADR 0016; handed to `/to-tickets` (§ 8).
Map: feigi/fleet-plugin#2030. Decision tickets: #2035, #2036, #2037, #2038; baseline readout #2031.
ADR: `docs/adr/0016-per-ticket-model-effort-routing.md`.
Amends: `docs/adr/0013-automatic-supply-relabel-by-cause.md` § 6 (append-only — see § Amendment there).
Relates to: `docs/research/tier-readout.md` (branch `research/tier-readout`), `docs/metrics/member-outcomes.tsv`, `docs/metrics/tier-outcomes.tsv`.
Base tree: `main` at PR #2111 (ADR 0014, omp-only cutover, single `model: "@<role>:<level>"` frontmatter key) and PR #2059 (default cell moved opus/xhigh → opus/**high**). Line numbers below are read against that tree as of 2026-09-28 and drift; re-grep before editing — § 6 (below) records every place a cited hand-off anchor had already drifted at spec-writing time.

Cells are omp roles paired with a thinking level, never vendor model names,
in any token, definition, or prose this spec or its tickets write. The
model behind a role is read from `member-outcomes.tsv`'s `model` column,
never written into a cell's name.
*Amended (#4577, implemented by #4645): the Router retires. `ticket-router.mjs`, its table, the Fit, the cost guard and the exploration draw are removed from the plugin, and every Pull dispatches the run's Baseline Cell. The cost report (`cost-report.mjs`) shows, read-only, what each merged PR cost and whether its review passed, by Cell. What follows records the design as it was built.*

## 1. G1 — Inputs

Source: `#2035` resolution (2026-09-28T08:54:50Z) + its amendment from
`#2038` (last comment, 2026-09-28T12:25:52Z).

**Measurement basis.** Evidence over the 282 candidate tickets in
`docs/metrics/tier-outcomes.tsv`, from one bulk `gh issue list --json
number,title,body,comments,labels,createdAt`. Observational and univariate;
the floor failure rate across all of them is 56.7%.

**Rules.**
1. **Kept = recorded.** Every metric that is free, deterministic, known
   before dispatch, present on most tickets, and actually varies gets
   recorded. Router v1 (`#2038`) chooses which ones it uses. A reasoned
   (token-costing) metric is kept only if a router variant consumes it.
2. **No network call beyond the Pull's step-3 read.** Step 3 becomes one
   `gh issue view <N> --json title,body,comments,labels,createdAt` written
   to `<scratch>/impl-<N>/issue.json`; the controller renders its read from
   that file, and the router script reads the same file. The script never
   touches the network. A missing or unparseable file leaves the metric
   columns blank.
3. **Brief text.** The last comment containing a line matching `^## Agent
   Brief` — otherwise the issue body. The script applies this rule; the
   controller never supplies the text.

**Kept metrics:**

| column | derivation | value | signal (fail% ÷ median / >median) |
|---|---|---|---|
| `brief_chars` | Unicode code points of the trimmed brief | int ≥ 0 | p=0.39 vs post-hoc `loc`; heavy 21%→52% across the median |
| `criteria` | brief lines matching `^\s*[-*]\s*\[[ xX]\]` | int ≥ 0 | when none 50.6/65.3; p=0.27; heavy 26%→62% at >5 |
| `comments` | raw gh comment count, unfiltered | int ≥ 0 | 53.1/61.5; p=0.21 |
| `paths` | distinct backtick tokens with no whitespace, containing `/` or ending `.ext` | int ≥ 0 | 53.7/60.2; p=0.01 |
| `test_paths` | `paths` tokens matching `\.test\.\|\(^\|/\)tests?/` | int ≥ 0 | 58.0/55.3; flat |
| `xrefs` | distinct `#<digits>` mentions in the brief | int ≥ 0 | blank kept under rule 1 |
| `kind` | first label of `bug`/`enhancement`/`documentation` | label | covers ≈52% (label `bug` 131, `enhancement` 16) |

**Dropped:**
- `decided/undecided`: always decided among dispatched tickets, because the
  Pull gates on it.
- `class`: subjective, its value set has drifted (`#2116`, resolved
  2026-09-28: `class` retired), and correction covers tests-only and
  production diffs far more than does routine. It is already stored in
  `tier-outcomes.tsv` —
  the eligibility rule below reads it from the ledger row, not from
  `ticket-features.tsv`. Confound: it is not a router input.
- `Agent Brief Category`: free text, 48% coverage, degenerate (273/282
  tickets have ≤2 labels).
- **Existence and LOC of cited paths:** only 15.8% of tickets cite a path
  that exists as written, because of the `skills/fleet/` → `plugin/`
  rename (`d687ebb3`); 147 of 534 path tokens use the stale prefix. Any
  future rename breaks it again.
- **`router_tokens`:** replaced by `#2032`. The router member's cost comes
  from its own `member-outcomes.tsv` row, not a single un-priceable sum.

**Variant B (reasoned sizing) — kept, gated.** Before any B Pull runs:
Haiku sizes the 121 tickets that have a member's own light/heavy sizing
verdict, seeing only comments dated before dispatch. Scored by **balanced
accuracy** against the member's own verdict. The free baseline is fixed,
not fitted: heavy if `brief_chars` > the verdict-known median (3,483.5) or
`criteria` > 5. B goes live only if haiku beats the baseline by **≥10
points**. If it fails, the live A/B test is recorded as not run, with the
reason.

**Member-side sizing is kept** (resolves the map's open item): the
member's `sizing_pre` is the reference label for the backtest and for
every later check of `sizing_pre`. It is never shown to the member — that
would anchor and contaminate the label.

**Amendment from `#2038` (Router, resolved 2026-09-28) — folds into `ticket-features.tsv`'s columns:**
1. **Columns:** `run_date session agent ticket policy_cell chosen_cell
   exploration_draw sizing_src sizing_pre router_usd brief_chars criteria
   comments age_days paths test_paths xrefs kind` (18). `agent_router` is
   dropped (no member exists); `sizing_src` ∈ `rule|haiku|jev:<model>` — the
   resolved model, so a silent haiku fallback is visible in the data;
   `router_usd` from `status().cost`, blank on arm A. *Amended (#3680,
   implemented by #3785): `objective` is appended after `kind` (19) — the
   Objective the Pull was routed by, `cost` or `speed`; it is optional on
   read, so a row written before the column reads it blank.* *Amended
   (#3956): `parent` is appended after `objective` — a Slice's parent
   issue number, blank for a ticket that is no Slice; optional on read the
   same way. `slice-fill.mjs` sets it on the rows of a corpus written
   without it.*
   *Amended (#4159): `named_paths named_lines dirs title plugin_version`
   are appended after `parent` (25 columns), each optional on read the same
   way. `named_paths` is the paths the brief names, space-separated as
   named; `named_lines` one entry per path, aligned — the file's line
   count, `dir` for a directory, `-` for a path that does not exist or lies
   outside the checkout; `dirs` the number of distinct directories they
   span (those three are blank when the brief names no path); `title` the
   issue's title; `plugin_version` the install's `package.json` `version`.*
   *Amended (#4576, implemented by #4637): `objective` retires as a column: no row is written with it, a new file has none, and `parent` is the first column that is optional on read. A file whose header already carries `objective` keeps it, new rows leaving it blank, and a pending file's header may still name it.*
2. **No `fleet-router` member.** `sizing_pre` on B Pulls comes from one
   `judge()` call in the controller's eval cell (measured: resolves to
   `anthropic/claude-haiku-4-5`, $0.0002, 0.6 s, one-hot probabilities ⇒
   uncalibrated). Written to `<scratch>/impl-<N>/sizing.json`; the route
   script reads the file, never the network.
3. **Backtest gate generalised:** any B classifier must beat the
   *incumbent* B classifier (`rule` until `haiku` passes) by ≥10 pts
   balanced accuracy on the 121 labelled tickets, assert the expected model
   id, and write `docs/research/sizing-backtest-<model>.tsv` so the verdict
   re-derives without re-calling.

**Record:** `docs/metrics/ticket-features.tsv`, one row per Pull, written
by the router script at dispatch. Authored, append-only, never
regenerated. A row with no `member-outcomes.tsv` match means dispatch
failed. `run_date` = the UTC date in the session id (may differ from
`member-outcomes.tsv`'s own `run_date` for the same session — that field
derives from transcript mtime, which can cross UTC midnight). A Pull's
`run_date` is the floor its ruling's date must clear (§ 2); otherwise it is
informational.

**Joins:** `ticket-features.tsv` ↔ `tier-outcomes.tsv` on `ticket`
(`tier-outcomes`'s `ticket` value split on `+`); when a ticket is
re-dispatched, cost booking takes every row up to the ruling: the **last**
row in file order before the ruling is the attempt that was ruled, earlier
rows are superseded attempts whose tokens still book to the PR. The verdict
a Pull gets follows § 2.
`ticket-features.tsv` ↔ `member-outcomes.tsv` on `session`+`agent`
(`agent` ≠ `impl-<ticket>` in general: re-dispatches are named
`impl-<N>-2`, alt pairs `impl-<N>b`, and `member-outcomes.tsv` leaves
`ticket` blank for those names — `ticket-features.tsv`'s own `ticket`
column is the reliable link).

**Pending-row path:** `.fleet/ticket-features.pending.tsv`, named
explicitly. The scratch root is harness-injected, not a contract; a
`.fleet/` file is. In a consumer repo with no drain hook the file grows
~200 B/Pull inside a gitignored directory — accepted; the plugin's own
phase 0 can prune it later if growth ever matters. **Write path:** per
`#2089`, this is a plugin-only write; the drain into
`docs/metrics/ticket-features.tsv` runs through the repo-local hook (§ 5,
below), not through `plugin/skills/run-team/SKILL.md`.

## 2. G2 — Exploration

Source: `#2036` resolution (2026-09-28T10:47:22Z) + Addendum
(2026-09-28T11:00:42Z) + amendment from `#2038` (last comment,
2026-09-28T12:26:54Z).

**Cell.** A cell is `<role>-<level>` — an omp role (`slow`, `task`,
`smol`) and a thinking level (`minimal`, `low`, `medium`, `high`, `xhigh`,
`max`). Grammar, exported from `plugin/scripts/ledger-grammar.mjs`:

```js
export const CELL = /^(slow|task|smol)-(minimal|low|medium|high|xhigh|max)$/;
```

One definition per cell, `plugin/agents/fleet-implementer-<cell>.agent.md`,
frontmatter exactly:

```yaml
name: fleet-implementer-<cell>
description: A /fleet-ctl:run-team implementer at cell <cell>. Dispatched by the controller in phase 2, never invoked directly; the body is byte-identical across every fleet-implementer-* definition.
model: "@<role>:<level>"
```

The route derives from the file name (`fleet-implementer-slow-medium` ⇒
`@slow:medium`); a pin asserts the derivation for every
`fleet-implementer-*` file and that every body is byte-identical.
`fleet-implementer.agent.md` and `fleet-implementer-alt.agent.md` are
**deleted**; nothing is named `fleet-implementer` alone.

**Grid at ratification (K_all = 5):**

| cell | route | role at ratification |
|---|---|---|
| `slow-high` | `@slow:high` | default = `policy_cell` (PR #2059's opus/**high**) |
| `slow-medium` | `@slow:medium` | one level down on the default role |
| `task-high` | `@task:high` | continues the effort-matched slice R1 found (n=10, 30% vs 45%) |
| `task-max` | `@task:max` | the cheaper role at its ceiling |
| `smol-high` | `@smol:high` | the cost floor |

**Cell-level membership constraint (addendum).** A cell's level must be in
`modelRoles.<role>`'s current target's `thinking.efforts`. Measured
against omp's own catalog: `claude-sonnet-5` and `claude-opus-5-5` are
`anthropic-adaptive` with `[low, medium, high, xhigh, max]` — `task-max` is
a distinct wire effort, not a budget collapse, so the cell measures
something real. `claude-haiku-4-5` is `mode: budget` with `[minimal, low,
medium, high, xhigh]` — **no `max`**; a `smol-max` cell would silently
clamp, tier-check would read a different level than declared, and every
row would be inadmissible. Rule: adding a
`fleet-implementer-<cell>.agent.md` file requires the level to be in the
target's `thinking.efforts`; the phase-0 drift notice (below) also fires
when a role's *new* target no longer supports an existing cell's level.
*Amended (#4462): an implementer definition whose level its role's model does not run
is a phase-0 notice, not a refusal: the Cell is unrunnable, `route` works that out
live on each Pull and routes around it, and the Fit's burn-in counts only the starting
Cells the install runs. Phase 0 still refuses an install whose `slow` runs no level,
and a definition that is not an implementer one keeps the refusal.*
*Amended (#4557): an install whose `slow` runs no level is no exception. Every
implementer Cell its role's model does not run is a notice, whether the model runs some
levels or none; a definition that is not an implementer one keeps the refusal.*

**Exploration Pull.** Unchanged counter: count the `impl-` rows in
`.fleet/ledger.md` at Pull time; the Pull that creates row 5, 10, 15 … is
an Exploration Pull (standing decision 8; neither taper nor raise ruled;
at the measured ~170 omp implementer rows/month that is ~34 Exploration
Pulls/month, ~8.5 per non-default cell). Every other Pull dispatches
`fleet-implementer-<policy_cell>`; `policy_cell` is `slow-high` on every
Pull until the router (§ 4) exists.
*Amended (#4575, implemented by #4643): a Pull dispatches the Baseline Cell, `task` at the level the operator's `task` role carries until the repository names its own, not `slow-high`; only a ledger row with neither `tier=` nor `cell=` still reads as `slow-high`.*
*Amended (#4577, implemented by #4645): there are no Exploration Pulls and no `policy_cell`.*

**Draw.** Let E be `router-table.json.cells` at dispatch time, minus
`policy_cell`, sorted lexicographically by token; K = |E|. Then:

```
k = 1 + (parseInt(sha256(`${session}\t${ticket}`).slice(0, 8), 16) % K)
chosen_cell = E[k − 1]
```

`session` is the omp session id (the string `ticket-features.tsv` records
in `session`), `ticket` the issue number. No RNG, no seed token: the draw
is reproducible from the row's own columns plus `router-table.json.cells`
present at that commit, and a re-dispatch of the same ticket in the same
session (`impl-<N>-2`) lands on the same cell. Propensity is 1/K; the draw
includes every non-default cell uniformly. The draw lives in the router
script (§ 4) as one pure function, `drawCell({ session, ticket, policyCell,
cells }) → { cell, k, K }`, exported from `ledger-grammar.mjs` alongside
`CELL`.
*Amended (#4247): E is the group's exploration Cells, not `cells` less
`policy_cell`: the Cells around the group's `cost` row Cell (its role one
effort level up and one down, the bigger model one level lower, the smaller
model one level higher) that this install runs and the guard has not tripped.
Each Pull records the probability its Cell was assigned with as
`assignment_prob`, which `exploration_draw` alone does not give
(`docs/specs/2026-11-01-self-refining-router-design.md` § 2.6, § 2.12).*

**K=0 rule (addendum).** When every non-default cell has been withdrawn
(E empty), the Exploration Pull dispatches `policy_cell` instead:
`exploration_draw` stays blank, `chosen_cell = policy_cell`, no `tier=`
ledger token is written. `drawCell` returns `{ cell: policyCell, k: 0, K: 0
}`; the caller writes the draw column only when `K > 0`. No `% 0`.

**Eligibility.** The Exploration assignment rolls to the next Pull only
when the pulled ticket is one another open ticket sequences after
(`behind-issue:#M`). `class=correction` **no longer rolls**: `class` is not
a router input (§ 1), its meaning has drifted (`#2116`), and the
floor-failure rate is flat across classes (routine 56.7%, correction
51.1%) — excluding corrections only reintroduces the difficulty confound
the readout (`#2031`) measured and this map exists to remove. No
feature-based exclusion: a heavy ticket may draw `smol-high`; review +
finisher are the safety net (standing decision 3). The member is never
told. Exploration is not pausable per run; `/run-team` gains no argument;
withdrawing a cell (below) is the only off switch.
*Amended (#4247): withdrawing a Cell is no longer an off switch, because the
stopping rule retires: each repository excludes a failing Cell on its own
evidence, through its cost guard, each row's quality floor and its groups'
exploration moving on (`docs/specs/2026-11-01-self-refining-router-design.md`
§ 2.7).*

**Records.**
- **Ledger:** `ledger.mjs row <N> "impl-<N> · … · tier=<cell>"` on
  Exploration rows only; a row without `tier=` ran at `policy_cell`; a
  replacement inherits the row's `tier=` token. `tier=` stays a free-text
  row token; the writer validates the value against `CELL`.
- `docs/metrics/ticket-features.tsv` (§ 1): `policy_cell` always filled;
  `chosen_cell = policy_cell` exactly when `exploration_draw` is blank;
  `exploration_draw = <k>/<K>` on Exploration Pulls. Both cell columns use
  the `CELL` token.
- `docs/metrics/tier-outcomes.tsv` `tier` column: the `CELL` token for
  every row dispatched under this spec (`slow-high`, `smol-high`, …); the
  `ticket-features.tsv` join on `ticket` remains authoritative.
- `docs/metrics/member-outcomes.tsv`: no new column from this section;
  `subagent_type` carries `fleet-implementer-<cell>`, `model`/`effort`
  carry what resolved.

**Admissible row.** A row counts for the per-cell readout and the stopping
rule only when its ledger outcome is not `tier-mismatch` (tier-check
passed: resolved model = `modelRoles.<role>`'s target at dispatch) and
`member-outcomes.tsv`'s `effort` equals the cell's `<level>`. Rows
dispatched as `fleet-implementer`/`fleet-implementer-alt` (pre-cutover
history) are never admissible to the per-cell readout.
*Amended (#4247): the stopping rule this paragraph names as a reader retires
(`docs/specs/2026-11-01-self-refining-router-design.md` § 2.7).*

**Comparison with N cells.** "Unconfounded comparison" = a *within-session*
comparison: for cell X ≠ `slow-high`, one session holding ≥1 admissible row
with `chosen_cell = X` and ≥1 admissible row with `chosen_cell = slow-high`
whose resolved (`model`, `effort`) differ from X's. **Per-cell gate:** read
cell X only once it has ≥10 comparisons across ≥5 distinct `run_date`s.
This query lives in `plugin/scripts/cell-readout.mjs` (new, § 4/§ 6), not
in `member-outcomes.tsv`'s own header — it reads `ticket-features.tsv`
joined to `member-outcomes.tsv` on `session`+`agent`, and prints one line
per cell (`<cell> <comparisons> <run_dates> <resolved models>`), never
enough to identify a specific comparison.

**Role-target drift.** A cell is a role, and `modelRoles.<role>` is
operator config that has changed silently before (measured: alt and top
both resolved to sonnet on two different dates). Accepted as the price of
omp's indirection; rows pool across resolved models. Two warnings:
1. **Phase 0 notice** (per the addendum, this belongs to the repo-local
   hook — § 5 — not to `tier-roles.mjs`, which stays metrics-blind and
   only supplies the current `modelRoles.<role>` target): for each
   `fleet-implementer-<cell>` definition whose most recent admissible
   `member-outcomes.tsv` row exists, compare that row's `model` against the
   current target; differ ⇒ `tier-roles: notice: fleet-implementer-<cell>
   last ran <model-then>; modelRoles.<role> now resolves <model-now> —
   cell history spans two models`. It also fires when a role's new target
   no longer supports an existing cell's level.
2. **Close-out readout** (`cell-readout.mjs`): a cell whose gate-window
   rows span >1 resolved model prints `mixed (<model-a> n=…, <model-b>
   n=…)` in its models column.

**Per-cell stopping rule.** Computed at close-out by the repo-local hook
(§ 5), immediately after it drains `ticket-features.pending.tsv`: for cell
X, verdicts = admissible `ticket-features.tsv` rows with `chosen_cell = X`
and `run_date` ≥ the date `fleet-implementer-<cell>.agent.md` was most
recently added, joined to `tier-outcomes.tsv` on `ticket` (last row per
ticket in file order dated ≥ the `run_date` of the ticket's last such row at
X in file order; a row
whose `closed_own_ticket` and `minted_false_claim` are both blank was never
ruled and is skipped; a ticket with no such row is no verdict). When
verdicts ≥ 10 AND floor failures ÷ verdicts ≥ 0.80 (P ≈ 12%
on one look, ≈13.5% cumulative across repeated close-out checks, at the
measured 56.7% base rate — not the ≈5% a 50% assumption gives), the
hook files one issue: title `Withdraw
exploration cell <cell>: <failures>/<verdicts> floor failures`, label
`ready-for-human`, body = the verdict table; deduped on an open issue with
the same title. **Withdrawal** = a PR that removes the cell from
`router-table.json.cells` and deletes its
`fleet-implementer-<cell>.agent.md` in the same commit (K shrinks;
draws after that commit use the smaller E; dropping the cell from
`cells` — not just its file — keeps burn-in's `n≥20` end condition
reachable and keeps the draw from ever naming a cell with no live
definition). **Reinstatement** = the reverse PR, maintainer-only; the
date filter above restarts the count.
*Amended (#4247): the stopping rule retires, with the hook duty that ran it
and the `Withdraw exploration cell` issue it filed. A Cell's definition leaves
the plugin only through an ordinary change, and each repository excludes a
failing Cell on its own evidence
(`docs/specs/2026-11-01-self-refining-router-design.md` § 2.7).*

**Clarification from `#2725` (2026-10-04):** a ticket's verdict belongs to
one cell, the cell of its carrier (defined here). The ticket's ruling is its
last `tier-outcomes.tsv` row in file order (a both-blank row skipped); the
carrier is the ticket's last `ticket-features.tsv` row in file order across
all cells, `slow-high` included, dated ≤ the ruling. Both picks go by file
order; dates only set the floor, and neither pick is the latest-dated row.
A row's position in either file is its order: rows are never inserted mid-file
or reordered, an in-place edit keeps its position, and a ruling meant to
supersede an earlier one is appended.
The ruling is a verdict for
X only when the carrier is an admissible row at X dated ≥ the date
`fleet-implementer-<cell>.agent.md` was most recently added; this replaces
the "last row per ticket in file order dated ≥ … the ticket's last such row at
X in file order" join above, under which one ruling dated after Pulls at two
cells counted for
both. A carrier at the policy cell, or one that is not admissible or predates
its cell's definition, charges nobody: the verdict does not fall back to an
earlier Pull.
*Amended (#4247): the stopping rule this clarifies retires
(`docs/specs/2026-11-01-self-refining-router-design.md` § 2.7).*

**Amendment from `#2038` (Router, resolved 2026-09-28):**
1. **Burn-in:** while `router-table.json.burn_in` is true, **every** Pull
   draws — `drawCell({ …, policyCell: null, cells })` so E = all cells
   including `slow-high`, `exploration_draw = k/K` with K = |cells|. Ends
   when every cell in `cells` has pooled n≥20 in `cost-guard.json`; the fit
   flips the flag. Afterwards the every-5th-row draw applies unchanged.
   *Amended (#4247): burn-in draws over the starting Cells less those the
   guard has tripped and ends on them alone, and afterwards the draw is over
   the group's exploration Cells
   (`docs/specs/2026-11-01-self-refining-router-design.md` § 2.2, § 2.6).*
2. **Staged `cells`:** stage 1 = `{slow-high, task-high, smol-high}` (model
   axis at fixed `high`); stage 2 adds `slow-medium`, `task-max` on
   surviving models. The list lives in `router-table.json.cells`; the fit
   advances it. Stage-2 `fleet-implementer-<cell>.agent.md` definitions may
   exist before they enter `cells`.
   *Amended (#4247): there are no stages, and no `stage` to advance:
   `slow-medium` and `task-max` are exploration candidates like any other Cell
   (`docs/specs/2026-11-01-self-refining-router-design.md` § 2.2, § 2.6).*
3. Rationale: at ~60 verdicts/week the 5k draw over K=4 reaches n=20/cell in
   6.7 weeks; stage-1 burn-in reaches it in ≈1.

## 3. G3 — Instrument

Source: `#2037` resolution (2026-09-28T10:47:47Z) + amendment from `#2038`
(last comment, 2026-09-28T12:26:56Z).

**Scope.** omp only. Claude Code rows (`harness=claude`, `cost: null`) are
outside the instrument entirely.

**Price source.** `docs/metrics/member-outcomes.tsv` gains four columns,
appended **after `subagent_type`**: `tokens_in`, `tokens_cache_read`,
`tokens_cache_write_1h`, `cost`. `cost` = Σ
`message.usage.cost.total` over the member's turns — omp's own per-turn,
provider-computed, TTL-aware figure; the **$ of record**.
`plugin/scripts/member-record.mjs`'s `ompMemberRecord()` already computes
`tokens_in`, `tokens_cache_read`, `tokens_out`, and `cost` (verify the
exact current lines before editing — see § 6); `tokens_cache_write_1h` is
new, from `cttl.ephemeral1h` (5m write = `tokens_cache_create −
tokens_cache_write_1h`). `docs/metrics/pricing.json` (new) exists only to
cross-check `cost` from the token columns; it never itself produces a
published $. **Backfill:** all 37 omp sessions currently in the TSV are
still on disk under `~/.omp/agent/sessions/**`; `mergeRows` is
replace-by-key, so one re-scrape fills history.
*Amended (#4762): `docs/metrics/pricing.json` is deleted, because its only shipped reader went with the cost guard.*

**Booking.** Charged to a PR:
- every `impl-*` attempt for its ticket, including superseded re-dispatches
  (`impl-<N>-2`, `impl-<N>b`) — the **last** row before the ruling carries
  the verdict (§ 1);
- `review-pr-<N>`, `fix-pr-<N>`, `finisher-pr-<N>` (and the finisher
  spellings `parseMemberName` already matches);
- review-fan-out specialists — **currently unbookable**: the dispatch label
  carries no PR number. On `main` today (post PR #2111 — `plugin/workflows/
  review-pr.js` no longer exists; see § 6 for the corrected file), the
  label templates live in `plugin/scripts/review-core.mjs`: a bare
  `"snapshot"` label, and `` `review:${d.key}` `` /
  `` `verify:${d.key}` `` for the specialist and verifier dispatches.
  **Change:** these three label sites gain a `:pr${pr}` suffix
  (`` `review:${d.key}:pr${pr}` ``, `` `verify:${d.key}:pr${pr}` ``,
  `` `snapshot:pr${pr}` ``); `parseMemberName` (in `member-record.mjs`)
  gains a pattern matching the new colon-delimited shape to extract `pr` —
  **the exact regex needs re-deriving against the current label shape**,
  the `#2037` hand-off's proposed pattern
  (`/^(review|verify|snapshot)[a-z]*pr(\d+)(-\d+)?$/`) assumed a
  path-segment shape from the now-deleted `review-pr.js`, not the
  colon-delimited shape `review-core.mjs` actually emits today;
- `fleet-router` — **retired** (§ 2/§ 4); routing cost is `router_usd` in
  `ticket-features.tsv`, a `judge()` call, not a member-outcomes join.

Excluded: `merge-bot-*` (cost does not vary with the implementer cell),
`memory`, `__advisor`.

**Cell key** = `ticket-features.tsv`'s `chosen_cell`: each Pull is booked as
routed to it by `plugin/scripts/pull-attribution.mjs`, which the guard and the
fit both import. A Pull none of whose implementer rows is an Admissible row is
excluded from every cell's figures and counted per cell as `excluded`, never
reassigned.

**Quality floor.** Failure = `minted_false_claim=yes` ∨
`closed_own_ticket=no`. Corpus fact: `minted_false_claim=yes` on 151/283
ruled PRs (53%), `closed_own_ticket=no` on 17/283; floor passes 122/283. At
n=20 the failure-rate SE is ≈11 points, so the guard cannot separate a
≤10-point rise from noise — the spec records this rather than hiding it.
Merged state is read per run from `gh pr list --state all --json
number,state,mergedAt` over the PRs created in the window
(`tier-outcomes.tsv` has no `merged` column). GitHub search returns at most
1,000 results, so the window is read in `created:` date slices: one read
while it is short of that cap, a full slice halved by day and read again,
and a one-day slice still full, or any failed slice, is exit 2.
*Amended (#4034): `created:` date slices replace the single capped list.*

**Per-cell figures,** in the order `pr-cost.mjs` prints them (`TSV_COLUMNS`):
`cell`, `generation` (the dispatch model; a cell's figures are over one
generation, its older generations each printing on a line of their own),
`n_pulls`, `n_merged`, `n_claims`, `n_failed`,
`fail_rate = failed ÷ claims`, `mean_usd` = the spend of the cell's counted
Pulls (merged or not) ÷ merged — the guard figure, so an abandon-happy cell
carries its abandoned spend — `median_usd` over merged Pulls only
(descriptive), `router_usd`, `usd_diff_ci95` (a bootstrap 95% interval on
`mean_usd` minus the baseline's, printed to be read and never judged on; blank
for the baseline, for an older generation, when the window has no baseline
cell, and when fewer than half the resamples hold a merged Pull on both sides —
so always when either side has no merged Pull), then the `excluded`,
`left_out`, `unpriced` and `untimed` Pull counts, and `guard`, the verdict on
the cell's newest generation. A Pull's status is the first that applies, in
the order `excluded`, pending, left-out, `unpriced`, `untimed`
(`pull-attribution.mjs`, STATUS), so a Pull is `untimed` when a booked row
whose `agent` names no parent has a blank `work_s` and no earlier status
applies: it has no **Work time** (`CONTEXT.md`), so, like a left-out or
unpriced Pull, it never reaches the cell's figures and is counted here
instead.
*Amended (#3763): `untimed` joins the Pull counts; refreshed to
`TSV_COLUMNS` in #3792.*

**Guard.** See `docs/adr/0016-per-ticket-model-effort-routing.md` § Guard
for the full, amended rule (baseline, trip margin, retire condition). New
`plugin/scripts/pr-cost.mjs` (CLI) computes it; `compute-spend.mjs` is a
pure per-role library with no PR concept and stays untouched. Inputs: the
three TSVs + the `created:`-sliced `gh pr list` reads. Output: stdout TSV per cell (`--json`
optional); `.fleet/cost-guard.json` (gitignored — `computed_at`,
`window_start`, `baseline{cell,generation,n,mean_usd,fail_rate}`, `cells[]`,
`tripped[]`, `verdict: ok|tripped|none`, `retire` (true when every
non-default stage-1 cell tripped before any row of either Objective's set
adopted one), `min_n` (the n the baseline and every judged cell need),
*Amended (#4463): `baseline.cell` is the repository's Baseline Cell (`slow-high` until it names its own); each `tripped[]` entry is `{ cell, on: [<reason>, …] }`, `on` listing `floor`, `usd` and `minutes` (Work time per merged PR at or above the Baseline Cell's); each `cells[]` entry records `shared_merged` (`{ cell, base }`, its merged PRs and the Baseline Cell's over the stretches they share) and `mean_minutes`; `retire` is true when every starting Cell but the Baseline Cell is excluded under `cost` (`floor` or `usd`) before any row of either set adopted a Cell other than the Baseline Cell.*
`trip_points` (the fail-rate margin the floor applies, in points) and
`tsv_blobs` (the git blob id of each TSV the guard read, keyed by the path it
read it at, computed in-process)). Each `cells[]` entry is the cell's newest
generation's whole report entry: `cell`, `generation`, `n` (its merged PRs,
which the router reads per cell to end burn-in), `n_pulls`, `n_merged`,
`n_claims`, `n_failed`, `fail_rate`, `mean_usd`, `median_usd`, `router_usd`,
`usd_diff_ci95`, `left_out`, `unpriced`, `untimed`, `excluded`, three counts
(`by_hand`: merged Pulls whose Ruling's note is not one `tier-outcomes.mjs
append` derives; `no_ruling`: Pulls whose PR merged on GitHub with no Ruling,
which stay not merged; `pending`: Pulls whose PR is still open or not in the
PR list) and `older`, each older generation's entry in the same shape,
newest first — nested, never an extra `cells[]` entry, since the router keys
entries by cell.
Runs at **phase 0 and
close-out** through the repo-local hook (§ 5). No committed report
snapshot; the numbers a ruling turns on go into the ADR that rules, not
into a tracked file.
*Amended (#4247): `retire` is judged over the starting Cells, not over a stage
1, now that there are no stages
(`docs/specs/2026-11-01-self-refining-router-design.md` § 2.7).*
*Amended (#4576, implemented by #4637): the guard's `on` lists `floor` and `usd` only; a saved guard's `minutes` is still read, and a Cell whose only reason is `minutes` is not tripped. `retire` is judged over the table's one row set, and a tripped Cell is excluded. `mean_minutes` stays in each `cells[]` entry as reported data that gates nothing.*
*Amended (#4575, implemented by #4643): `baseline.cell` is `task` at the level the operator's `task` role carries until the repository names its own, not `slow-high`.*
*Amended (#4577, implemented by #4645): the cost guard retires: `.fleet/cost-guard.json` is no longer written and nothing trips a Cell. `.fleet/cost-report.json` replaces it, with no verdict, and nothing reads it to route.*

**`fleet-tick.mjs` row**, following the existing `HOLD (tier mismatch …)`
pattern (`#1111`'s carrier requirement), `acts:false`:
```
router  OK           (sonnet/high $12.3 vs opus/high $31.0, n=24/31; fail 25% vs 29%)
router  DEFAULT-ONLY (cost guard: haiku/high fail 45% > 29%, n=21/31)
router  NO VERDICT   (baseline n=7/20)
router  DEFAULT-ONLY (cost-guard.json missing — run pr-cost.mjs --guard)
```
A separate row, not a suffix on `implementers`: pinned by a new
`fleet-tick.test.mjs` case, not a rewrite of an existing one.

**The reasoning test (A vs B).** Assignment: `ticket % 2` — even → A
(deterministic metrics only), odd → B (plus `sizing_pre`). Deterministic,
keeps every re-dispatch of a ticket in one arm, independent of the 1-in-5
Exploration draw. Ruling: ≥20 merged PRs per arm. B wins iff `mean_usd`
**including `router_usd`** is lower than A's **and** `fail_rate` is not
higher; otherwise B is switched off. `pr-cost.mjs` also prints the
disagreement rate (`policy_cell` vs `chosen_cell` on B Pulls) — when arms
rarely differ the report says `underpowered`, not "B loses". The cell
guard counts every Pull by its cell regardless of arm. **B never runs**
until `#2127` (the Jev sizing backtest) passes and a non-default table row
exists — see ADR 0016 § Decision point 5.

**Amendment from `#2038` (folded in above):**
1. Trip rule margin (15 pts) — in the ADR's Guard section.
2. `cost-guard.json` per-cell shape (`cell`, `generation`, `n`, `mean_usd`,
   `fail_rate`, `untimed`) — above. *Amended (#3892): each entry is now the
   cell's whole figures, as the Guard paragraph lists.*
3. `router_usd` from `status().cost`, not a member-outcomes join — above.
4. **Fit objective is $ per merged PR only.** *Amended (#3753): the fit
   also holds the quality floor, per row; the guard holds it pooled and alone
   takes a cell out of the draw (§ 4).* *Amended (#3680, implemented by
   #3785): this is the `cost` objective, the default; a run may choose `speed`
   instead, whose rows start from the `cost` rows' cells and move only to a
   cell reliably faster in Work time per merged PR (ADR 0016's #3680
   amendment).*
   *Amended (#4576, implemented by #4637): the `speed` Objective retires; the fit judges one row set on $ per merged PR, and Work time per merged PR is a reported figure that gates nothing.*

## 4. G4 — Router

Source: `#2038` resolution (2026-09-28T12:26:50Z), § R1–R8, verbatim
(reflowed into this spec's numbering; content unchanged).

### R1. Shape

The router is a **stratum table**: `classifier(issue.json) → stratum ∈
{light, heavy, unknown}`, `table[stratum] → CELL`. Nothing else routes. v1
ships the table with one row, `"*": "slow-high"`; the first re-fit that
writes a non-default row **is** v2 — mechanism unchanged, data changed. No
parametric ticket→cell model, ever: at the reachable n a table diff is
reviewable, coefficients are not.
*Amended (#4247): a stratum is no longer `light`, `heavy` or `unknown`: it is
a group, a node of a tree of splits on inputs recorded at dispatch, and the
shipped table is the starting table, whose one group `*` holds every ticket. A
non-default row comes from a repository's own Fit, which routes that
repository's runs, not from a re-fit of the shipped table
(`docs/specs/2026-11-01-self-refining-router-design.md` § 2.2, § 2.3, § 2.4).*

### R2. Classifiers (the extension seam)

| id | where it runs | output | used on |
|---|---|---|---|
| `rule` | route script, always | `unknown` when metrics are blank; else `heavy` for a Slice (a row with a `parent`); else `heavy` iff `brief_chars > 3483 ∨ criteria > 5`, else `light` | every Pull → `policy_cell` |
| `haiku` | one `judge()` call in the controller's eval cell, `{type:"choice", criteria:{light,heavy}}` over the issue text | `sizing.json` | arm B, once gated |
| `jev` | the same `judge()` call with TypeSafe credentials present | `sizing.json` | arm B, once gated |

*Amended (#4247): the `rule` classifier and its `light`, `heavy` and `unknown`
outputs retire: `route` walks the table's tree of splits on the ticket's
dispatch-time inputs to a group and files the group's rule path as the
Routing's `STRATUM` (`*` for the root). A ticket that lacks the input a split
reads follows that node's own row, and a Slice's `parent` is one of the inputs
a split may read, not a `heavy` by rule
(`docs/specs/2026-11-01-self-refining-router-design.md` § 2.4, which also
decides when a group splits).*

`judge()` replaces the `#2035`-era haiku `fleet-router` **member** (≈175×
cheaper, $0.0002 vs ~$0.035; same model; cost from `status().cost`). No
`fleet-router` agent definition exists. The controller writes
`<scratch>/impl-<N>/sizing.json` = `{ source: "haiku"|"jev", model:
<status().model>, label, confidence, usd }`; the route script reads it if
present. Missing/unparseable ⇒ `unknown`. The script never touches the
network.

**Confidence:** ignored for `haiku` (uncalibrated, measured). For `jev`,
`confidence < τ` ⇒ `unknown`; τ is chosen by the backtest (max balanced
accuracy on non-abstained rows, abstain ≤ 20%) and checked into
`router-table.json` under `classifier`.

**Gate for any B classifier:** the `#2035` backtest (121 labelled tickets,
member's own sizing verdict as label) must beat the **incumbent B
classifier** (`rule` until `haiku` passes; then `haiku`) by ≥10 pts
balanced accuracy, and the batch's `status().model` must equal the
classifier's expected model id. The backtest writes
`docs/research/sizing-backtest-<model>.tsv` so the gate verdict re-derives
without re-calling. `sizing_pre` is recorded at dispatch and never
recomputed.

**A/B (from § 3) tests the classifier, not a second table:** on B Pulls
`chosen_cell = table[sizing.json.label]`, `policy_cell = table[rule]`. B's
gate = a classifier passed its backtest **and** the table has ≥1
non-default row. Until then: *B not run — the table has no row a better
classifier could change.*
*Amended (#4247): a sizing label names no group of the tree, so a live B Pull
records its label and routes as an A Pull does; arm B stays as designed and
switched off (`classifier.b` null), and how a label would enter a tree is the
effort that switches it on
(`docs/specs/2026-11-01-self-refining-router-design.md` § 2.4, Routing by
group).*

### R3. Table artefact — `plugin/scripts/router-table.json`

```json
{
  "window_start": "<WINDOW_START from pr-cost.mjs>",
  "fitted_commit": "<sha of the commit the fit read, or null before any fit>",
  "n_rows": 0,
  "stage": 1,
  "cells": ["slow-high", "task-high", "smol-high"],
  "burn_in": true,
  "rows": { "cost": { "*": "slow-high" }, "speed": { "*": "slow-high" } },
  "classifier": { "b": null, "tau": null },
  "estimates": { "<stratum>": { "<cell>": { "generation": "<model>", "n": 0, "merged": 0, "by_hand": 0, "claims": 0, "failed": 0, "usd_per_merged": null, "minutes_per_merged": null, "fail_rate": null, "fix_rounds": null, "review_findings": null, "left_out": 0, "unpriced": 0, "untimed": 0, "excluded": 0, "older": { "<model>": { "n": 0, "merged": 0, "by_hand": 0, "claims": 0, "failed": 0, "usd_per_merged": null, "minutes_per_merged": null, "fail_rate": null, "fix_rounds": null, "review_findings": null, "left_out": 0, "unpriced": 0, "untimed": 0 } } } } },
  "reasons": { "cost": { "*": { "cell": "slow-high", "reason": "unjudged", "cells": {}, "pairs": [] } }, "speed": { "*": { "cell": "slow-high", "reason": "unjudged", "cells": {}, "pairs": [] } } },
  "guard": { "tripped": [], "n": {} }
}
```
*Amended (#4576, implemented by #4637): `rows` and `reasons` are one set each, keyed by group, with no `cost` or `speed` key: `"rows": { "*": "slow-high" }`, `"reasons": { "*": { "cell": "slow-high", "reason": "unjudged", "cells": {}, "pairs": [] } }`. A table or Fit in the keyed shape is read as its `cost` set.*

*Amended (#4370): the router table and the Fit's prior no longer carry `fitted_commit`; no fit records a commit since `--check` was removed.*

Lives under `plugin/` because the route script runs from the installed
plugin. **Hierarchical rows:** the script uses `rows[stratum]` when
present, else `rows["*"]`. The fit judges a row (a stratum, or `*`) when
`slow-high` and at least one untripped candidate each have n≥20 merged PRs
in it, and a judged stratum always gets a row of its own; a stratum it
cannot judge has none and follows `*` (§ R5). `estimates` and `reasons`
exist so a re-fit PR diff explains itself; `fix_rounds` and
`review_findings` are report-only quality proxies — no rule reads them.
Each cell's figures are its newest generation's (`generation` names the
model); `older` keys each older generation's model to the same figures, less
`generation` and `excluded`, which no generation owns. `usd_per_merged` and
`minutes_per_merged` — minutes of **Work time** (`CONTEXT.md`) per merged
PR — are each over every counted Pull, merged or not, divided by the merged
ones. `left_out`, `unpriced` and `untimed` count the cell's Pulls that never
reached its figures, `untimed` being the Pulls with no Work time, and
`excluded` those with no Admissible row. `by_hand` counts the counted merged
Pulls whose Ruling's note is not one `tier-outcomes.mjs append` derives.
*Amended (#3680, implemented by #3785): `rows` and `reasons` hold one set
per Objective, `cost` and `speed`, as the sample shows; the route script
reads the set of the run's Objective, `rows[objective][stratum]` when
present, else `rows[objective]["*"]`, and a `speed` set has a row only
where its `cost` set has one.*
*Amended (#3809): `guard` is the snapshot of the guard's `tripped[]` and
per-cell `n` that the fit read; `--check` re-fits against it.*
*Amended (#4247): the shipped `router-table.json` is the starting table: one
group `*`, `cells` the starting Cells, `burn_in` true, every row `slow-high`,
no estimates, `fitted_commit` null. It changes only when the starting point
itself does, so no re-fit PR diff exists for `estimates` and `reasons` to
explain; they record the Fit's evidence for each group, which the cockpit's
view of the Fit reads. A table's groups are the nodes of the tree `splits`
holds, each with a `cost` and a `speed` row (a group the Fit cannot judge
holds its parent's, not `*`'s), and there is no `stage`
(`docs/specs/2026-11-01-self-refining-router-design.md` § 2.2, § 2.4).*
*Amended (#4370): the router table and the Fit's prior no longer carry `fitted_commit`; no fit records a commit since `--check` was removed.*
*Amended (#4576, implemented by #4637): `rows` and `reasons` hold one set, not one per Objective, and the route script reads `rows[stratum]` when present, else `rows["*"]`; there is no `speed` set. A table in the keyed shape is read as its `cost` set (`validateTable`).*

**Amended (#2573, 2026-10-13): the table records the commit its fit read,
not a date.** `fitted_through` is replaced by `fitted_commit`: the sha of the
commit whose `ticket-features.tsv`, `member-outcomes.tsv` and
`tier-outcomes.tsv` the fit read, or `null` before any fit. No date field
stays beside it. A date cut cannot reproduce a fit: a run's own rows reach
`main` through its artifacts PR after the fit has run, a crashed run's rows
are drained later with an older date, `member-outcomes.tsv` is re-sorted and
rewritten on every scrape, and `tier-outcomes.tsv` rows are re-judged in
place.
*Amended (#4247): a Fit records the git blob id of each metrics file it read
(`tsv_blobs`) and the guard it used beside its table, in
`.fleet/router-fit.json`; its table's own `fitted_commit` stays null, since
nothing commits a Fit (`docs/specs/2026-11-01-self-refining-router-design.md`
§ 2.3).*
*Amended (#4370): the router table and the Fit's prior no longer carry `fitted_commit`; no fit records a commit since `--check` was removed.*

### R4. Allocation — burn-in, then 5k

- **Burn-in** (`burn_in: true`): every Pull draws uniformly over `cells`
  **including** `slow-high` — `drawCell` called with `policyCell: null` so
  E = all cells, `exploration_draw = k/K` with K = `cells.length`. Ends
  when every cell in `cells` has pooled n≥20 in `cost-guard.json`; the fit
  flips `burn_in` to `false`. Cheaper than today (every non-default cell is
  cheaper than opus); the quality net is review + finisher.
  *Amended (#4247): burn-in draws over the starting Cells (`slow-high`,
  `task-high` and `smol-high`) less those the guard has tripped, and ends once
  every starting Cell has `MIN_N` merged PRs on its newest generation; a Cell
  that exploration adds does not re-enter it
  (`docs/specs/2026-11-01-self-refining-router-design.md` § 2.2).*
- **After burn-in:** the every-5th-`impl-`-row draw (§ 2), E = `cells`
  minus `policy_cell`, unchanged.
  *Amended (#4247): after burn-in the every-5th draw is uniform over the
  group's exploration Cells, not over `cells` less `policy_cell`: the Cells
  around the group's `cost` row Cell that this install runs and the guard has
  not tripped (`docs/specs/2026-11-01-self-refining-router-design.md` § 2.6).*
- **Stage 1** = model axis at fixed `high`: `{slow-high, task-high,
  smol-high}` (K=3 during burn-in, over all three cells; K=2 applies
  only to the post-burn-in draw, which excludes `policy_cell`) —
  exactly the readout's unanswered effort-matched question. **Stage 2**
  adds the effort cells
  (`slow-medium`, `task-max`) on the models that survive stage 1; the fit
  advances `stage` and `cells` when every stage-1 cell has n≥20 and either
  a `*` adoption or an eviction has occurred. Stage-2 definitions may exist
  on disk before they enter `cells`.
  *Amended (#4247): there is no stage 2 and no `stage` in the table:
  `slow-medium` and `task-max` are exploration candidates like any other Cell
  (`docs/specs/2026-11-01-self-refining-router-design.md` § 2.2, § 2.6).*

Under stage 1 + burn-in at ~60 verdicts/week: n=20/cell in ≈1 week, n=60 in
≈3, first per-stratum rows in ≈2.

### R5. Fit — `ticket-router.mjs fit`

**Input rows:** `ticket-features.tsv` rows with a `YYYY-MM-DD` `run_date`
`≥ window_start` (a blank `run_date`, written for a session id with no
date, places the row against neither the window nor its ruling, so it is no
input row and no Pull `--due` counts, `window_start` set or not; any other
`run_date` that is not `YYYY-MM-DD` is a hand-edit, and `fit`, `--check` and `--due` refuse it at exit 2),
joined to verdicts per § 1 (member-outcomes on `session`+`agent`;
tier-outcomes on `ticket`, split `+`; last row per ticket in file order
dated ≥ the `run_date` of the ticket's last input row in file order wins, a row whose
`closed_own_ticket` and `minted_false_claim` are both blank skipped), restricted
to **arm A rows plus Exploration rows** (`exploration_draw` non-blank). B
non-exploration rows are excluded (they are the A/B's test set). No
inverse-propensity weighting: within a stratum every `chosen_cell` is
either the policy row or a uniform draw, so per-(stratum, cell) means are
unbiased; `exploration_draw` is an audit column.
*Amended (#4247): the `fit` and `--due` modes this paragraph names retire
(`docs/specs/2026-11-01-self-refining-router-design.md` § 2.9).*

**Adoption rule, per stratum s (and `*`)** — amended (#3753, 2026-10-24).
A candidate is a cell other than `slow-high` not in
`cost-guard.json.tripped`; with fewer than 20 merged PRs in s it has too
few. Otherwise, checked in this order, it is **under the floor** (its fail
rate in s 15 or more points above `slow-high`'s in s, compared in counts —
the guard's fail leg, read per row), **too dear** (`usd_per_merged >
0.75 × baseline_s`), or **not reliably cheaper** (the bootstrap 95% range
of (candidate − `slow-high`) $ per merged PR in s, over the same counted
Pulls, does not lie wholly below zero); a candidate past all three
qualifies. **$ per merged PR** = Σ`cost` of every row booked to the cell's
PRs (failures, fix rounds, re-dispatches, router $ included) ÷ merged rows;
baseline = `slow-high` rows in s, at least 20 merged. Several qualifiers:
one that another is reliably cheaper than (the range of the pair's cheaper
by $, else by name, minus the other wholly below zero) is dropped; among
the rest the lower fail rate, in counts, wins, then the lower $ per merged
PR, then the name. No qualifier: `slow-high`. The fit holds the quality
floor per row and the guard holds it pooled: a cell refused a row keeps
its exploration draws, and only the guard's trip removes it from the draw.
*Amended (#4463): the adoption rule's base is the Baseline Cell, not `slow-high`; a candidate is a Cell of the Baseline Cell's starting set that the run's Objective does not exclude (`cost` leaves out the Cells tripped on `floor` or `usd`, `speed` those tripped on `floor` or `minutes`), and a `speed` row starts from the `cost` row's Cell as `speed`'s exclusions leave it, the Baseline Cell where `speed` excludes it.*
`router-table.json`'s `reasons` records, per row, its cell and why, and
per candidate its verdict, whether it is under the floor, the floor's bar
and its range, plus the range of each pair of qualifiers. *Amended (#3680,
implemented by #3785): `reasons` holds one set per Objective, like `rows`:
`reasons.cost` the records above, `reasons.speed` the same shape judged
by minutes of work time per merged PR from the `cost` row's cell, and an
`unjudged` record with no cell for a stratum with no `cost` row.*
*Amended (#4247): the rule judges each group of the table's tree in turn, and
"only the guard's trip removes it from the draw" no longer holds: a group's
draw is centred on its current `cost` row Cell, so a Cell also leaves the draw
when that row's Cell changes and the Cell is no longer one of its exploration
Cells (`docs/specs/2026-11-01-self-refining-router-design.md` § 2.4, § 2.7).
`docs/specs/2026-11-01-self-refining-router-design.md` § 2.5 decides that
Cells are compared only over the stretches in which both were drawn, then
pooled; slice S6 (#4242) carries that change.*
*Amended (#4576, implemented by #4637): the adoption rule is the `cost` one alone: a candidate is a Cell of the starting set that the guard has not tripped, judged on $ per merged PR from the Baseline Cell. There is no `speed` row, no `reasons` set for it and no Objective-specific exclusion (`minutes` trips nothing).*

**Cadence and operator:** every **N = 50** merged PRs since
`fitted_through`, **run by the repo-local skill (§ 5) after a run** (the
plugin's own `metrics-refresh.mjs` has already drained the pending TSV by then):
`ticket-router.mjs fit` → chore PR through the review queue, never a direct
merge. A no-change fit still lands (`estimates` moves; reviewers watch n
climb). Never a maintainer-run obligation (`#1111`). The fit never moves
`WINDOW_START`.
*Amended (#4247): no re-fit runs on a cadence and no chore PR carries a table:
`metrics-refresh.mjs` computes the Fit over the repository's own records at
each phase 0 whose cost guard duty writes a guard, and writes it to
`.fleet/router-fit.json`, where it routes that run, and nothing commits it.
`ticket-router.mjs` has no `fit` or `--due` mode, and the repo-local hook has
no re-fit duty
(`docs/specs/2026-11-01-self-refining-router-design.md` § 2.3, § 2.9).*

**Check — `ticket-router.mjs --check`** (CI, alongside `tier-roles.mjs
--check`): re-fits from rows with `run_date ≤ fitted_through` and fails if
the result ≠ the checked-in table. The table is a code carrier.
*Amended (#4247): the checked-in table is the starting table, which no re-fit
moves, so the grouping design retires `--check` and CI's Router table check
(`docs/specs/2026-11-01-self-refining-router-design.md` § 2.9); #4321 removes
the mode and the CI step that #4320 left.*

**Amended (#2573, 2026-10-13): fit, check and cadence read a commit, not
the working tree.** `fit` takes `--commit <rev>` and reads the three TSVs
there with `git show <sha>:<path>`, then records the sha as `fitted_commit`;
it reads everything in that commit, and no row is cut by date. `--check`
re-fits from `fitted_commit` (an empty corpus while it is `null`) against the
guard snapshot the table records, replacing the `run_date ≤ fitted_through`
re-fit above; when that commit is not present locally it exits non-zero and
names `git fetch --depth=1 origin <sha>`, which CI runs first, skipped while
`fitted_commit` is `null`. `--guard` stays a working-tree file for `fit`
(`.fleet/` is gitignored). The cadence counts merged tickets among the
features rows at `--commit`, on or after `window_start`, that are not in the
fitted commit's features file, matched by `session` + `agent`, replacing
"since `fitted_through`".
*Amended (#4247): the Fit reads the working-tree metrics files at phase 0, not
a commit, and records the git blob id of each in the Fit file; `fit` and its
`--commit` are gone (`docs/specs/2026-11-01-self-refining-router-design.md`
§ 2.3).*

### R6. Route — `ticket-router.mjs route`

```
node plugin/scripts/ticket-router.mjs route --session <id> [--objective cost|speed] --ticket <N> --arm <A|B> --impl-row <k> \
  --issue <scratch>/impl-<N>/issue.json [--sizing <scratch>/impl-<N>/sizing.json] \
  --guard .fleet/cost-guard.json --table plugin/scripts/router-table.json
→ POLICY=<cell> CELL=<cell> DRAW=<k/K|-> BY=<burn-in|every-5th|-> STRATUM=<light|heavy|unknown> BRIEF=<chars|-> CRITERIA=<n|-> PARENT=<N|-> SIZED=<light|heavy|-> OBJECTIVE=<cost|speed> TRIPPED=<cell,…|-> REASON=<ok|no-issue-json|no-sizing|guard-missing|guard-tripped|table-cell-tripped>
```
*Amended (#4576, implemented by #4637): there is no `OBJECTIVE=` in the line, and `--objective <word>` is accepted and ignored with a one-line notice on stderr; every run routes by the one row set. A line filed with `OBJECTIVE=` still reads.*

Order: metrics → stratum (`rule`; `sizing.json` on B) → `policy_cell =
rows[objective][stratum] ?? rows[objective]["*"]` → if that cell ∈ `tripped[]`, substitute
`slow-high` (`table-cell-tripped`; auto-revert, the next fit drops the
row) → guard eligibility (`tripped[]` leave E; missing/unparseable guard
⇒ default only, `guard-missing`) → draw (burn-in or 5k) → `chosen_cell`.
*Amended (#4463): the substituted Cell is the Baseline Cell, and the cell a row names is replaced only when the run's own Objective excludes it (`table-cell-tripped`); `TRIPPED` names the Cells that Objective excludes, and `guard-tripped` is set only when the draw's pool held one.*
**Always exit 0 with a full line** on every data degradation. **Exit 2
only for usage errors** (bad args, unreadable/invalid `router-table.json`)
— a repo bug; the controller does not dispatch and emits an event per
SKILL.md's "a probe that could not look emits an event". `REASON` goes to
the ledger only, inside the Pull's Routing; the fit distinguishes fallback
rows by blank metrics. The controller holds no copy of the defaulting logic.
*Amended (#4247): `route` reads the table from the Fit beside `--guard`
(`.fleet/router-fit.json`), else from the starting table beside the script
(`router-table.json`), and `REASON` names why it fell back: `fit-missing`,
`fit-unreadable` or `fit-invalid`, none of them a usage error; `--table` still
names a table directly. The stratum is the group the tree's walk ends at, and
`STRATUM` is its rule path, not `light`, `heavy` or `unknown`
(`docs/specs/2026-11-01-self-refining-router-design.md` § 2.3, § 2.4).*
*Amended (#4462): the line holds `UNRUNNABLE=<cell,…|->` right after `TRIPPED`: every
Cell with an implementer definition that the install does not run, sorted, `-` for
none and where the install could not be read; `REASON` gains
`table-cell-unrunnable`. A Cell is unrunnable when the `installOf` ladder for its
role lacks its level — a role that is unset, a model the catalog does not list,
`thinking: null`, or a `thinking` list without the level. `route` reads the install
(`modelRoles`, `omp models --json`) on every Pull, burn-in, chain head and a missing
guard included, never writes the result to a record, and prints a WARNING and routes
as before when the read fails. Where the order above says a row's Cell is
substituted by `slow-high` when tripped, an unrunnable row's Cell is substituted by
the default Cell, and `table-cell-unrunnable` takes the REASON when both hold.*
*Amended (#4576, implemented by #4637): `policy_cell` is `rows[stratum] ?? rows["*"]` of the table's one row set, and a tripped Cell is excluded whatever the reason it tripped on (`floor` or `usd`); `TRIPPED` names every Cell the guard has tripped.*

**Amended (#3893, 2026-10-28): the line is the Pull's whole Routing.** `BY`
says what made the draw, `BRIEF` and `CRITERIA` are the numbers the `rule`
Stratum read (`-` with no issue read), `SIZED` is arm B's sizing label and
`TRIPPED` the guard's tripped Cells at route time. `pull.mjs`'s row step files
it verbatim in the ledger's `## Routed` section, after the Pull's first
implementer's member token, in the same `ledger.mjs row … --routing <line>`
write as the row; `ledger-grammar.mjs` owns the grammar (`parseRouting`,
`formatRouting`). The row's `route=<REASON>` token is retired.

**Amended (#3956): the Routing names a Slice's parent.** `PARENT` is the
parent issue the ticket's body names — `Spec: #<N>` at the start of its first
non-blank line, or the first issue a `## Parent` section the body opens with
names — and `-` for a ticket that is no Slice or when no issue was read. The
`rule` Stratum of a Slice is `heavy` whatever its brief's numbers. A `## Routed`
entry written before the part carries no `PARENT=` and reads as `PARENT=-`.
*Amended (#4247): a Slice is no longer `heavy` by rule: `parent` is one of the
inputs a split of the table's tree may read
(`docs/specs/2026-11-01-self-refining-router-design.md` § 2.4).*

**Amended (#3895): the dispatch of one row is a function.** `rowDispatch({ table,
guard, objective, stratum })` is what `route` does with one row under one guard,
with no per-Pull input: `{ policy, reason, draw }`, `reason` one of
`guard-missing`, `table-cell-tripped` and `ok`, `draw` null or `{ by, cells }`,
the Cells an exploring Pull picks from — the table's Cells less the tripped,
and under `every-5th` less the `cost` row's Cell for the Stratum too, as the
guard leaves it (the default Cell when that row's Cell is tripped), whichever
Objective routes the row. `route` calls it for its policy row, its base row
(the policy row's own unless arm B sizes it) and its draw, so the cockpit's
Cell evidence tab, which calls it too, cannot disagree with routing.
`REASON`'s `guard-tripped` stays `route`'s: it needs the Pull to be exploring.
`rowFor` and `MIN_N` are exported beside it.
*Amended (#4247): `rowDispatch` also takes `install`, what this install runs.
Its `draw.cells` are the starting Cells less the tripped during burn-in and,
after it, the group's exploration Cells around its `cost` row Cell that
`install` runs and the guard has not tripped, not the table's Cells less the
tripped and the `cost` row's. `route` calls it twice, for the row of the run's
Objective and for the `cost` row its draw is centred on; there is no base row,
since a live arm B Pull records its sizing verdict and routes as an A Pull does
(R2; `docs/specs/2026-11-01-self-refining-router-design.md` § 2.6).*
*Amended (#4462): `rowDispatch` treats a Cell `install` does not run as it treats a
tripped one. `install.ladders` lacking the Cell's level makes it unrunnable: a row
naming one, under either Objective, routes the default Cell with `reason`
`table-cell-unrunnable` (also for a Cell that is tripped as well), the `cost` row
Cell the draw is centred on becomes the default Cell too, and an unrunnable Cell is
left out of the burn-in draw and the every-5th draw. The default Cell is `slow-high`
while `slow` runs `high`, else the nearest level of `slow` that `install` runs and
holds a definition for — downward first, then upward — and `slow-high` again where
there is none; it replaces `slow-high` for a missing guard, a tripped row, an
unrunnable row and the exploration centre alike. An `install` that was not read
(null) has no unrunnable Cell and keeps `slow-high`.*
*Amended (#4463): the default Cell is derived from the run's Baseline Cell, not from `slow-high`: the Baseline Cell while its role runs its level, else the nearest level of its role that `install` runs and has a definition for, downward first. `slow-high` remains only the Cell a ledger row with neither `tier=` nor `cell=` runs (the bare-row Cell).*
*Amended (#4576, implemented by #4637): `rowDispatch` takes no `objective`: it reads the table's one row set, excludes the guard's tripped Cells, and centres the draw on that row's Cell.*

Guard/table asymmetry, stated on purpose: the guard is pooled, the table
per-stratum; a cell evicted pooled cannot win a stratum. Conservative by
design.

### R7. `ticket-features.tsv` columns (amends § 1)

`run_date session agent ticket policy_cell chosen_cell exploration_draw
sizing_src sizing_pre router_usd brief_chars criteria comments age_days
paths test_paths xrefs kind` (18). `agent_router` dropped (no member);
`sizing_src` ∈ `rule|haiku|jev:<model>` — the resolved model, so a silent
haiku fallback is visible in the data; `router_usd` from `status().cost`,
blank on A. `pr-cost.mjs`'s "incl. router $" sums `router_usd`.

### R8. Naming

One script, `plugin/scripts/ticket-router.mjs`, modes `route` / `fit` /
`--check`; `drawCell` and `CELL` come from `ledger-grammar.mjs`. One script
because the stratum rule is the one function that must never diverge
between dispatch and fit. Not `fleet-router.mjs` (the retired member's
name).
*Amended (#4247): `ticket-router.mjs` has the `route` mode and `--check`;
`fit` retires (`docs/specs/2026-11-01-self-refining-router-design.md` § 2.9),
the Fit being computed in-process by `metrics-refresh.mjs` through `fitTable`,
and the walk from a ticket's inputs to its group, `stratumOf`, is the one
function dispatch and the Fit share.*

## 5. The repo-local hook (`#2089`)

Per `#2089`'s ruling (maintainer, 2026-09-27), fleet-plugin's own run
conventions — the metrics scrape, the chore/run-artifacts PR, and any
repo-local doc cites — leave the plugin and move into a repo-local skill,
`.omp/skills/run-team-local/SKILL.md`. That file did not exist when this spec
was written (no `.omp/` directory at all on `main` then) — this map's
tickets (§ 8, T5) create it, since this repo dogfoods its own plugin.

**Amended (the `#2089` re-ruling, 2026-10-10): the plugin never calls a
repo-local skill.** The two usage-metrics duties — draining the pending TSV and
refreshing the cost guard — stay in the plugin as
`plugin/scripts/metrics-refresh.mjs`, which `/fleet-ctl:run-team` runs at
phase 0 and at close-out. **Amended by #3896:** another duty follows the cost
guard there, the Preview fit: `fitTable` run in-process over the working-tree
TSVs the guard just read and the guard just written, with the installed
`router-table.json` as prior and no commit, written to
`.fleet/router-preview.json` (`computed_at`, `guard_computed_at`, `tsv_blobs`,
`prior`: the installed table's `fitted_commit`, `stage`, `cells`, `classifier`
and `window_start` with the install's `version`, and the `table`) through a
temp file and a rename. It runs only when the guard duty wrote a guard, is
never routed and never committed — the cockpit's Cell evidence tab lays it out
as what the evidence favours — and never fails the run: an error prints
`metrics-refresh: preview: failed — <why>` and leaves the old file and the
exit status as they were. The repo-local skill keeps only this repository's
self-maintenance and is run by a rule in `AGENTS.md`, not called by run-team.
Its duties, all drawn from this spec:
*Amended (#4247): the Preview fit this paragraph describes is the Fit:
`metrics-refresh.mjs` writes it to `.fleet/router-fit.json` at phase 0, with
`splits` in its prior in place of `stage`, `route` routes by it and nothing
commits it; its failure line is `metrics-refresh: fit: failed — <why>`
(`docs/specs/2026-11-01-self-refining-router-design.md` § 2.3).*
*Amended (#4370): the router table and the Fit's prior no longer carry `fitted_commit`; no fit records a commit since `--check` was removed.*

- Print the role-target drift notice (§ 2).
- Run the per-cell stopping rule (§ 2) and file a withdrawal issue on floor
  failure.
  *Amended (#4247): the stopping rule retires, and with it this duty and the
  `Withdraw exploration cell` issue it filed
  (`docs/specs/2026-11-01-self-refining-router-design.md` § 2.7).*
- Run `ticket-router.mjs fit` every 50 merged PRs whose features rows are
  not in `fitted_commit` (§ 4 R5), opening a chore PR.
  *Amended (#4247): the re-fit retires, with `ticket-router.mjs fit`, the
  cadence and the chore PR; the hook has the drift notice alone
  (`docs/specs/2026-11-01-self-refining-router-design.md` § 2.9).*

The plugin itself keeps the repo-agnostic parts — the closing-issue filter in
`fleet-tick.mjs`, the router script, the instrument script, the cell
definitions, the ledger grammar, and `metrics-refresh.mjs`. Nothing in
`plugin/skills/run-team/SKILL.md` calls the repo-local skill.

## 6. Discrepancies found against current `main` (2026-09-28)

The hand-off comments this spec is built from cite line numbers and file
paths from earlier states of the tree. Re-verified against `main` at
spec-writing time; recorded here rather than silently reconciled, per this
map's own instruction:

- **`plugin/workflows/review-pr.js` no longer exists.** PR #2111 (ADR
  0014, point 4) deleted `plugin/workflows/` entirely. `#2037`'s booking
  section cites label-template changes at `review-pr.js:1750/:1870/:1043`
  — those coordinates resolve to nothing; the file is gone, not shifted.
  The actual label-template call sites today are in
  `plugin/scripts/review-core.mjs` (a bare `"snapshot"` label around line
  709, `` `review:${d.key}` `` around line 845, `` `verify:${d.key}` ``
  around line 937 — re-grep before editing, these drift too) — see § 3.
  Neither template currently carries a PR number, so `#2037`'s proposed
  `parseMemberName` regex (assuming a `review-pr-<n>`-style path segment)
  needs re-deriving against the actual colon-delimited label shape; left
  as an open design point for the implementing ticket (T3, § 8), not
  resolved here.
- **`plugin/scripts/member-record.mjs`'s token/cost fields are not at
  lines 425–427** as `#2037`'s resolution cites. On `main` today,
  `ompMemberRecord()`'s token/cost object (`tokens_in`, `tokens_cache_read`,
  `tokens_cache_write_1h` [new], `cost`, …) sits around line 413–415; the
  cited 425–427 is `readOmpMember()`, a two-line wrapper around it.
- **`plugin/scripts/tier-check.test.mjs` has no line 748.** The addendum
  to `#2036` pins the `--repo`-default case at `:748`; the file is 647
  lines total on `main` today. The actual test (`CLI: --repo defaults to
  the script's own plugin/ root …`, asserting
  `agentFile: "agents/fleet-implementer.agent.md"`) is currently around
  lines 573–584 — locate it by searching for that `agentFile` string, not
  by line number.
- **`plugin/scripts/tier-roles.test.mjs:74` is not a real-repo
  override/tier pin.** It is a `parseModelRoute` negative-test assertion
  (`parseModelRoute("@fast:high")` ⇒ null). The actual real-repo
  structural pin (`checkRoutes: every real plugin/agents definition routes
  cleanly …`) is currently around lines 258–261.
- **No vocabulary/glossary cross-reference exists in
  `plugin/skills/run-team/SKILL.md` near line 3304–3306** (or anywhere in
  that file) — `#2036`'s change-surface list cites this anchor; it does
  not resolve to anything on `main`. Dropped from § 8's change surface;
  no ticket touches it.
- **Every other cited `run-team/SKILL.md` line number has drifted by
  roughly 3–8 lines** (the file has grown since the hand-offs were
  written) but the content itself is present and matches the described
  paragraph in every case checked: the single dispatch line (cited
  837–838, now ≈831), the every-5th-Pull / alt-tier paragraph (cited
  967–972, now ≈960–967), the body-identity prose (cited 868–869/909–913,
  now ≈840–842/902–908, and is inside Phase 2, not Phase 0 as the citing
  hand-off implied), and the pair-gate paragraph (cited 1262–1271, now
  ≈1259–1268). Re-grep each before editing; do not trust the cited numbers.

## 7. Change surface

**2026-10-02:** the `#2116` items in T1, T2 and T5 below moved to `#2336`;
those tickets skip them.

Compiled from `#2035`, `#2036`, `#2037`, `#2038`, `#2116`'s hand-offs and corrected
against § 6. Grouped by the ticket (§ 8) that owns each file.

**T1 — cell grid, grammar, pins:**
- `plugin/scripts/ledger-grammar.mjs`: export `CELL`, `drawCell`.
- `plugin/agents/fleet-implementer-{slow-high,slow-medium,task-high,task-max,smol-high}.agent.md`: new, byte-identical bodies, each gaining the correction-discipline block that `#2116` moves from phase-2-only SKILL.md prose into every cell's shared body (settling commands, no unasked-for prose, no positional references, host-qualified cross-repo citations, no present-tense counts, inline re-settled commit/PR-body claims).
- `plugin/agents/fleet-implementer.agent.md`, `fleet-implementer-alt.agent.md`: deleted.
- `plugin/scripts/compute-spend.mjs`: `CELL_DEF` regex (currently line 111) replacing the two-name `fleet-implementer(-alt)?` test; comment above it (currently lines 98–102) rewritten from "closed at two by the alternate-tier pairing" to "closed to the `CELL` grammar".
- `plugin/scripts/tier-roles.mjs`: gains the "level ∈ `thinking.efforts`" validation per cell definition, alongside its existing route/role checks.
- `plugin/scripts/tier-roles.test.mjs`: route pins rewritten for five cells (real-repo structural pin currently ≈258–261).
- `plugin/scripts/tier-check.test.mjs`: the `--repo`-default case (currently ≈573–584, see § 6) rewritten to `agents/fleet-implementer-slow-high.agent.md`.
- `plugin/scripts/within-run-pair-prose.test.mjs`: rate assertion, body-identity assertion (across all five defs), and the `tier=alt`/rollover assertion (→ `tier=<cell>`) rewritten.
- `plugin/scripts/implementer-model-tier.test.mjs`: name⇒route derivation plus byte-identical-body assertion for every `fleet-implementer-*` file; drops the "class selects discipline, never a model" pin and the `class=routine`↔`sonnet` rebinding scans (`#2116`).
- `plugin/scripts/immutable-body-claim-prose.test.mjs`: the phase-0 claim-settling pin moves from `run-team/SKILL.md` prose to the shared agent body (`#2116`).

**T2 — router mechanism + dispatch cutover (blocked by T1):**
- `plugin/scripts/ticket-router.mjs`: new, `route`/`fit`/`--check` (§ 4 R1–R8).
- `plugin/scripts/router-table.json`: new, checked-in, `burn_in: true`, stage 1, one row `"*": "slow-high"`.
- `plugin/scripts/ledger.mjs`: writes `tier=<cell>` row token (was `tier=alt`).
- `docs/metrics/ticket-features.tsv`: new, 18-column header (§ 1/R7), written via `.fleet/ticket-features.pending.tsv`.
- `plugin/skills/run-team/SKILL.md`: dispatch line (≈831) calls `ticket-router.mjs route`, dispatches the returned `CELL`; every-5th-Pull paragraph (≈960–967) rewritten per ADR 0013 § 6 Amendment (already merged in this PR — SKILL.md prose must match it); body-identity prose (≈840–842/902–908) and pair-gate paragraph (≈1259–1268) rewritten for N cells; also deletes the `Class?` block (`:587–612`), the discipline clause (`:871–872`), "whatever the class" (`:903`), the tier-guard fired-state account and revert floor/trigger (`:1001–1019`, `:1273–1288`), and `class=unknown` recovery plus its three examples (`:1052–1068`), and collapses `:2525–2600` into one class-free rationale paragraph (`#2116`).
- `plugin/scripts/fleet-tick.test.mjs`: the ledger-row fixture carrying `tier=alt` (currently ≈385) → `tier=task-high`.
- `plugin/skills/run-team/references/correction-tickets.md`: drops the class-judgement line (`#2116`).
- `plugin/scripts/ci-completes-premise-prose.test.mjs`: drops the "repeat `class=`, `ports=` …" phrase from its golden (`#2116`).
- `plugin/scripts/dispatch-block-golden-prose.test.mjs`: golden gains the new correction-discipline block, loses the `Class?`-block assertion (`#2116`).
- `plugin/scripts/tier-guard-gate-prose.test.mjs`: drops the revert-floor/trigger pins (`#2116`).

**T3 — cost instrument (blocked by T1):**
- `plugin/scripts/member-record.mjs`: `tokens_cache_write_1h` field added to `ompMemberRecord()`'s token/cost object (currently ≈413–415, see § 6).
- `plugin/scripts/member-outcomes.mjs`: `COLUMNS` (currently ≈86–90) gains `tokens_in, tokens_cache_read, tokens_cache_write_1h, cost` after `subagent_type`; `rowsForSession()` reads them from `readOmpMember()`'s output.
- `docs/metrics/member-outcomes.tsv`: header gains the four columns; backfilled by one re-scrape (all 37 sessions still on disk).
- `docs/metrics/pricing.json`: new, cross-check reference table only.
- `plugin/scripts/pr-cost.mjs`: new — booking joins, quality floor, `--guard` exit contract, `.fleet/cost-guard.json`, A/B reasoning-test report.
- `plugin/scripts/review-core.mjs`: the three label-template sites (§ 6) gain `:pr${pr}`.
- `plugin/scripts/member-record.mjs`: `parseMemberName` gains a pattern for the new colon-delimited specialist label shape (see § 6 — exact regex is this ticket's own design decision).
- `plugin/scripts/fleet-tick.mjs`: new `router` row (§ 3), following the `HOLD` pattern.
- `plugin/scripts/fleet-tick.test.mjs`: new cases for the `router` row (OK/DEFAULT-ONLY/NO VERDICT).

**T4 — cell readout (blocked by T1, T2):**
- `plugin/scripts/cell-readout.mjs`: new — the per-cell gate query (§ 2), `mixed` marker.
- `docs/metrics/member-outcomes.tsv`: header comment (currently ≈67–99) — the pair-query awk one-liner replaced by the per-cell definition and a pointer to `cell-readout.mjs`.
- `plugin/scripts/member-outcomes-header.test.mjs`: the `pairQuery`/awk assertion (currently ≈100–140) rewritten to assert the pointer.

**T5 — repo-local hook (blocked by T2, T3, T4):**
- `.omp/skills/run-team-local/SKILL.md`: new (§ 5).
- `docs/metrics/tier-outcomes.tsv`: repo-local (per `#2089`, the append moves to this hook); re-judges the 6 `risky` rows (`#1053`, `#854`, `#1168` → `correction`; `#1056`, `#1181`, `#1160` → `routine`), adds the provenance and retirement notes to the header, and drops the tier-guard floor bullet — new rows carry an empty `class` (`#2116`).
- `plugin/scripts/tier-outcomes-header.test.mjs`: drops the tier-guard floor pin (`#2116`).

**Landed by this PR directly (not a `/to-tickets` ticket):**
- `docs/adr/0016-per-ticket-model-effort-routing.md` (this decision).
- `docs/adr/0013-automatic-supply-relabel-by-cause.md` § 6 amendment (append-only).
- `CONTEXT.md` § Tier / § Loop: **Cell**, **Router**, **Exploration Pull**,
  **Exploration draw**, **Admissible row**.
- This spec.

## 8. Tickets (input to `/to-tickets`)

`/to-tickets` is a personal maintainer tool that lives outside this repo
(confirmed: no `plugin/commands/to-tickets.md`, no
`plugin/skills/to-tickets/`, and `docs/specs/2026-07-30-fleet-trust-the-
label-design.md` states directly that `to-tickets` "point[s] at personal
skills that live outside this repo"). This spec documents the breakdown
below in the same shape the `2026-09-24` slot-based-loop spec's own § 9
used, and the tickets are filed to GitHub directly, matching that
breakdown, labelled `ready-for-agent` + `enhancement`, blockers first so
blocker tickets carry the lower issue numbers — replicating `/to-tickets`'
own documented output contract (oldest/blocker-first numbering,
`## Dependencies (blocking)` sections `candidates.mjs` parses) since the
external tool itself is not invokable from here.

Every slice below is additive except where noted; T1 is the only
non-additive slice (it deletes the two pre-cutover agent definitions and
rewrites their pins in the same change).

| # | Title | Blocked by | Delivers | Spec § |
|---|---|---|---|---|
| T1 | Cell grid: grammar, five `fleet-implementer-<cell>` definitions, and the tier-pin rewrite | — | `CELL`/`drawCell` exported; five cell definitions live, the two pre-cutover ones gone; every pin in the change surface green | 2, 7 |
| T2 | Router mechanism: `ticket-router.mjs`, `router-table.json`, and the SKILL.md/ledger dispatch cutover | T1 | `route`/`fit`/`--check` per R1–R8; `/run-team` phase 2 dispatches the router's chosen cell; ledger carries `tier=<cell>` | 4, 7 |
| T3 | Cost instrument: `pr-cost.mjs`, priced `member-outcomes.tsv` columns, specialist booking, and the `fleet-tick.mjs` guard row | T1 | `pr-cost.mjs --guard` exit contract; `.fleet/cost-guard.json`; review-fan-out rows booked to a PR; `router` tick row | 3, 7 |
| T4 | Cell readout: `cell-readout.mjs`, the per-cell gate, and the `member-outcomes.tsv` header rewrite | T1, T2 | `cell-readout.mjs` prints the gate line per cell; `mixed` marker on role-target drift | 2, 7 |
| T5 | Repo-local hook: TSV drain, stopping rule, drift notice, and router re-fit cadence | T2, T3, T4 | `.omp/skills/run-team-local/SKILL.md` runs the drift notice, stopping rule and re-fit of § 5; the drain moved to `metrics-refresh.mjs` | 5, 7 |

**Not filed here:** `#2127` ("Jev sizing backtest") is already filed as a
research child of map #2030, blocked on this spec landing — it needs the
backtest harness path this spec names, which is `docs/research/
sizing-backtest-<model>.tsv` written by `ticket-router.mjs`'s classifier
gate (§ 4 R2). No duplicate ticket is filed.

**Not yet specified (for the map):**
- Who re-verifies `router-table.json --check` in CI alongside
  `tier-roles.mjs --check` — a CI-workflow change, not named by any G1–G4
  section; left for T2's implementer to wire once the script exists.
- Whether `cell-readout.mjs`'s close-out output should render in the
  cockpit (`board.mjs`) — out of scope for this map, same treatment as
  ADR 0013's own `excluded ·` row question.
