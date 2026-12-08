# What the Router has cost to build and keep on feigi/fleet-plugin, against what it has saved there (map #4570, ticket #4575 input)

Measured 2026-12-08 at `origin/main` `b19469e8`, through the Router's own modules: `attribute`, `generations`, `tally`, `compareCells`, `bootstrapDiffCI`, `bootUnit`, `parseFeatures` (`pull-attribution.mjs`), `parseTsv` (`member-outcomes.mjs`), `parseTierOutcomes` (`tier-outcomes.mjs`), `fitTree`, `startingTableOf`, `readGuard`, `MIN_N` (`ticket-router.mjs`), `computeReport`, `guardFile` (`pr-cost.mjs`). The script adds only arithmetic the Router does not do (counterfactual totals, group sums, weekly counts, PR and issue counts). This note decides nothing and recommends nothing.

Reproduce: `node docs/research/router-cost-and-saving-derive.mjs` from the repository root (about 5 s; deterministic: bootstrap seed 20261208, 2000 resamples; flags `--boot`, `--seed`). Every section below opens with the script's stdout, pasted unedited; the prose after it is hand-written, and a statement the script did not print is marked `[INFERENCE]`. §1–§3, §6 and the PR file lists of §4 read this checkout (the record in `docs/metrics/`, the modules in `plugin/scripts/`, git history pinned at `b19469e8`). §4's PR titles, closing issues and `Part of` lines and all of §5 read `router-cost-and-saving-gh.json`, the `gh` results of 2026-12-08T21:23Z; `node docs/research/router-cost-and-saving-derive.mjs --snapshot` refetches it (about 70 s).

Script header: Repository HEAD b19469e8; pinned main b19469e8; as of 2026-12-08; record window start 2026-10-03; bootstrap 2000 resamples, seed 20261208.

## Answer

Population for money: the **385 counted merged Pulls** of `ticket-features.tsv`, dispatched 2026-10-11 to 2026-11-20 (277 to 2026-10-31, the burn-in's uniform draws; 108 from 2026-11-01). Spend is the Router's: every member booked to the Pull. "actual - CF" negative means the Router spent less than the counterfactual.

- **Saved, against Counterfactual A (no Router, all `slow-high` at its observed $13.94 per merged PR, 125 Pulls):** actual $4,697 against $5,366, **-$669** over all 385 Pulls (range [-$1,305, +$166]; stretch-matched -$579). Burn-in stretch **-$555** [-$1,150, -$86] (277 Pulls); since adoption **-$114** [-$32, +$683] (108 Pulls; stretch-matched +$311, from one shared stretch, see § 1); of those, the 62 Pulls dispatched from 2026-11-04: -$174 (no range: no `slow-high` Pull shares their stretches).
- **Against Counterfactual B (a fixed `task-high` from day one, $10.60 per merged PR, 177 Pulls):** the Router spent **+$614 more** [+$108, +$1,078] over all 385; burn-in stretch +$368 [-$14, +$778]; since adoption +$246 [+$35, +$469]; from 2026-11-04 +$32 [-$175, +$191].
- **Against Counterfactual C (one Cell per repository; the burn-in as it ran to Pull 141, 2026-10-20, where `task-high` first qualified and stayed qualifying, then `task-high` throughout):** the Router spent **+$469 more** [+$78, +$820] over the 250 Pulls after Pull 141; burn-in stretch (142 Pulls, Pulls 142-285) +$222 [-$17, +$498]; since adoption +$246 [+$35, +$469]. Switching at the first `qualifies` (Pull 119, 2026-10-19) gives +$465 [+$32, +$824].
- **Since adoption (2026-11-01):** 109 Pulls: 56 routed to `task-high` with no draw, 53 Exploration Pulls (`slow-high` 12, `slow-medium` 14, `task-high` 11, `task-max` 13, `task-xhigh` 3). **46 of the 53 were burn-in draws in the first session after adoption (run date 2026-11-01, ledger BY=burn-in)**; 7 were every-5th draws in the 63 Pulls dispatched from 2026-11-04. The 53's Spend is $784.51 against $562.03 at `task-high`'s $10.60 (**premium $222.48**; $199.60 against the routed Pulls' own $11.04); $213.90 of the premium is the first session's, $8.58 the seven later draws'. First-review fail rate (false claims over claims): Exploration Pulls 13/53 = 24.5%, routed 14/55 = 25.5%.
- **No Exploration Pull since adoption changed the Fit, the guard or the tree** (replay of the Fit at the 13 recorded phase-0 looks and the whole record: the `*` row reads `task-high` `sole-qualifier` at every look from 2026-10-30 to the live Fit of 2026-12-04; no Cell other than `task-high` drawn since reached 20 shared merged Pulls (`slow-medium` 10, `task-max` 13, `task-xhigh` 0), so none was judged; `smol-high`, the only tripped Cell, tripped 2026-10-29 and was drawn 0 times since 2026-11-01; no split has passed the gate, `passed` and `stands` empty at every look). Dates the cost row changed in the record: committed table 2026-11-01 (`slow-high` to `task-high`), 2026-11-03 (two commits: the tree-shaped table drops the `light`/`heavy` rows; the starting table ships), 2026-11-20 (`null` filler for an unnamed Cell); dispatch `policy_cell` 2026-11-01. The guard's tripped set changed 2026-10-21, 10-22, 10-25, 10-29 and not since.
- **Run rate:** fleet-implemented PRs merged per week over the last four full weeks (2026-11-09 to 2026-12-06): 17, 9, 0, 8 = **8.50 a week** (the record's counted merged Pulls were 88, 132, 33, 13 in the four weeks wholly inside it, 2026-10-19 to 11-15: 66.5 a week). Saving per week against Counterfactual A at 8.50 a week: **$8.95** at the since-adoption saving per Pull ($1.05), $23.89 at the saving of the 62 Pulls from 2026-11-04 ($2.81), $28.33 for a pure `task-high` policy ($3.33). **Projection** over 52 weeks at that rate: $465, $1,242, $1,473.
- **Built (merged PRs since 2026-09-27, 897 in all: 791 fleet-implemented, 106 hand-merged):** narrow **118** PRs (13.2%; 115 fleet-implemented, 3 hand-merged), wide **146** (16.3%; 138 + 8). Counted-Pull Spend of the PRs with one: narrow $1,316.79 over 73 PRs (28.0% of the $4,696.92 on all 385 counted Pulls), wide $1,627.56 over 92 (34.7%). Unpriced or not in the record: narrow 2 with an uncounted Pull, 40 merged before the record's first day, 3 merged since with no Pull; wide 3, 45, 6. Lines added (whole PR): narrow 192,198 (22,487 of them in the module and test files themselves), wide 203,820.
- **Kept:** of 213 bug issues opened since 2026-10-11, 42 name a Router term in title or body (**2 open, 40 closed**; opened 2026-10: 28, 2026-11: 13, 2026-12: 1); 20 name one in the title (1 open; 15 / 4 / 1). Wayfinder tickets under maps #2030, #3673, #3876, #4118, #4570: **60** (6 open, 54 closed; 9 / 11 / 7 / 23 / 10).
- **Ceiling:** the implementer is 35% of a merged PR's Spend on `slow-high` ($4.94 of $13.94), 18% on `task-high` ($1.88 of $10.60), 13% on `smol-high` ($1.42 of $11.34, burn-in population). If the implementer cost nothing, the largest saving per merged PR any choice could make here is **$4.94** (against `slow-high`); the Router's measured saving is 35% of that ceiling over the 385 Pulls, a fixed `task-high` 67%. The $9.03 per merged PR that is not the implementer (74% of all Spend) no Cell choice touches. Consumer CoCo/agent-brain (quoted): implementers $80 of $1,380 member Spend (6%); at most $0.91 per merged PR against `slow-high` ($4.52); `task` and `smol` resolve to one model there.

## Conventions and caveats

- **Sign.** "actual - CF": the Router's booked Spend minus the counterfactual's. A counterfactual prices a Pull at a Cell's observed Spend per merged PR over its newest generation's counted Pulls (`tally`), not at the Spend of a matching ticket: the Cells' tickets differ by chance, the Router's draws were uniform only within a stretch. The range is `bootstrapDiffCI` of the per-merged-PR gap, pooled over the stretches both sides were drawn in, times the number of Pulls; "stretch-matched" is `compareCells`' gap times the number of Pulls.
- **`slow-high` was not drawn after the first adoption session** (12 draws on 2026-11-01, a Sunday, which falls in the stretch of the week of 2026-10-26): its price in November is not observed. Counterfactual A for the 108 Pulls since adoption rests on October's $13.94, and `slow-high`'s own mean ranged $12.38-$16.64 across the four stretches it shares with the Router [INFERENCE: that the October price holds in November]. The stretch-matched figure for that period compares the 2026-11-01 session's Pulls with the whole week's `slow-high` Pulls and is not a concurrent comparison.
- **"Since adoption" is two regimes.** The table adopted `task-high` on 2026-11-01 (`b848c23a`, 12:00 +01:00) but the session that began that day kept drawing uniformly over four Cells to its end (ledger `BY=burn-in` for 46 Pulls, its Routing showing `heavy`/`light` strata on some and `*` with `REASON=fit-missing` on others, which reads as the plugin updating under it on 2026-11-03 [INFERENCE: the commits `9eb20999` and `b5c13aff` of that day]; `policy_cell` is `task-high` on all 109). The sessions from 2026-11-04 on are the steady state: routed Pulls and every-5th draws (7 draws in 63 Pulls, `assignment_prob` 1/20; "every 5th `impl-` row by ledger count" is counted over the ledger, not over these 63).
- **The Fit is not in the record.** `.fleet/router-fit.json` is never committed. What `docs/metrics/` holds is each phase 0's guard line and "fitted N Pulls", each ledger's `## Routed` section and `ticket-features.tsv`; the committed `router-table.json` ends its life as the starting table on 2026-11-03. The Fit table in § 2b is therefore a **replay** with the current `fitTree` over the first N Pulls, with the final record's Spend and Rulings, chained through each look's `gate`. Its guard agrees with the recorded one at every look that recorded a tripped Cell, and its last look reproduces the live file I read by hand (`router-fit.json` computed 2026-12-04T12:35Z: cost row `task-high` `sole-qualifier`, `splits` `{}`, gate scored 62, left out 270, `best` null, `passed` and `stands` empty). Under the rules then live, burn-in kept drawing until 2026-11-03; the replay (which applies today's burn-in rule) marks it ended at the first look, so its `burn_in` column is not what ran.
- **Counterfactual C's switching Pull** is Pull 141 (2026-10-20), where `task-high` against `slow-high` reads `qualifies` at every later prefix (`cheap-first-calibration` § 1); the first `qualifies` was Pull 119. The shipped table adopted it at Pull 286 (2026-11-01) through a re-fit commit.
- **The record ends 2026-11-20; PRs merge to 2026-12-01.** The 29 fleet-implemented PRs merged since 2026-10-11 with no Pull are PRs no Ruling in the record names (none merged after 2026-11-20). The record's last Pull was dispatched 2026-11-20; PRs it merged on 2026-11-21 to 2026-12-01 have their Pulls, but a Pull dispatched later is not in `docs/metrics/` (the weekly Pull counts for 2026-11-23 and 2026-11-30 read "after the record"), so the run rate above is read from the PR list.
- **Built is a count of PRs that touch Router files, not of Router work done.** `tier-roles.mjs` and `pr-cost.mjs` are read by other members and the cockpit; a PR that touches one for another purpose is counted. "Wide" takes in 14 PRs that touch an implementer definition, some of them sweeps across all fifteen definitions [INFERENCE: not checked per PR]. The Spend of a PR's Pull is the whole Pull (implementer, review, fix-applier, finisher), not the Router part. Maintainer-attended sessions (the wayfinder tickets and any hand work) have Spend on no record.
- **The Router's own runtime cost is not on the record.** `router_usd` (the sizing call) is blank on every row of `ticket-features.tsv`, so the B arm that would have spent it never ran; the Fit and the guard are local scripts with no model call. A Router running cost beyond that is [not measurable].
- **Bug-issue term match is broad.** A body that lists `pr-cost.mjs` among six scripts counts; the title-only figure is the narrower reading. Terms and cases are printed in § 5.
- **Hand-merged** here is every PR whose head branch is not `implementer/*` (48 `chore/` run-artifact and close-out PRs, 38 `docs/`, 6 `triage/`, 5 `research/`, ...); who pressed merge is not read.

## 0. The record

ticket-features.tsv: 394 Pulls dated 2026-10-11 to 2026-11-20. `attribute` books them as: counted 385, excluded 7, unpriced 2.
Counted merged Pulls: 385 (2026-10-11 to 2026-11-20); 277 dispatched to 2026-10-31 (the burn-in's uniform draws), 108 from 2026-11-01 (the table adopted `task-high`). Every counted Pull is merged.

Newest generation per Cell, counted merged Pulls (the Router's `tally`; the figures the guard and the Fit read):

| Cell | generation | Pulls | failed first reviews / claims | Spend $ | $ per merged PR |
| --- | --- | --- | --- | --- | --- |
| `slow-high` | claude-opus-5-5 | 125 | 22/125 | 1742.09 | 13.94 |
| `slow-medium` | claude-opus-5-5 | 14 | 4/14 | 185.76 | 13.27 |
| `smol-high` | claude-haiku-5-5 | 32 | 18/32 | 353.81 | 11.06 |
| `task-high` | claude-sonnet-5-5 | 177 | 47/177 | 1876.97 | 10.60 |
| `task-max` | claude-sonnet-5-5 | 13 | 2/13 | 252.00 | 19.38 |
| `task-xhigh` | claude-sonnet-5-5 | 3 | 1/3 | 39.14 | 13.05 |

Reference means used below: `slow-high` $13.94 per merged PR over 125 Pulls; `task-high` $10.60 over 177 (55 of them routed with no draw).
Over the stretches both were drawn in (`compareCells`, 4 stretches): `task-high` $10.41 (122 merged) against `slow-high` $13.90 (125 merged).
The Router's own sizing Spend recorded on the Pulls (`router_usd`, no Pull's Spend): $0.00 over 0 rows with a figure.

## 1. Saved

Population: the 385 counted merged Pulls above. "actual - CF" is the Spend the Router actually booked minus what the counterfactual would have booked, so a negative figure is money the Router did not spend. Each counterfactual prices a Pull at a Cell's observed Spend per merged PR (the reference means above). The range is the Router's `bootstrapDiffCI` of (these Pulls - the Cell's Pulls) in $ per merged PR, pooled over the stretches both were drawn in (2000 resamples, seed 20261208), times the number of Pulls; the "stretch-matched" figure is the same difference from `compareCells` times the number of Pulls, which weights the stretches as the Fit does.

Replay of the adoption rule for `task-high` against `slow-high` at every prefix of the 394 Pulls in dispatch order (cheap-first-calibration.md § 1): first `qualifies` at Pull 119 (2026-10-19); the verdict is `qualifies` at every prefix from Pull 141 (2026-10-20) to Pull 394. Pull 286 (2026-11-01) is the first Pull the table dispatched at `task-high`. Counterfactual C below uses Pull 141.

### 1a. Counterfactual A: no Router ever, every Pull on `slow-high` at its $13.94 per merged PR (125 Pulls)

| Pulls | n | actual $ | CF $ | actual - CF | range | stretch-matched | per Pull |
| --- | --- | --- | --- | --- | --- | --- | --- |
| burn-in, dispatched to 2026-10-31 | 277 | $3,305 | $3,860 | **-$555** | [-$1,150, -$86] | -$614 | -$2.00 |
| since adoption, from 2026-11-01 | 108 | $1,391 | $1,505 | **-$114** | [-$32, $683] | $311 | -$1.05 |
|   of them from 2026-11-04 (routed; every-5th draws) | 62 | $690 | $864 | **-$174** | n/a | - | -$2.81 |
| all | 385 | $4,697 | $5,366 | **-$669** | [-$1,305, $166] | -$579 | -$1.74 |

Stretch detail for 1a (the Router's stretches: a Monday-first week of run date, cut where the recorded plugin version changes; `compareCells` weighs a stretch by its thinner side and uses only stretches both sides have):

| stretch | Router Pulls | Router $ per Pull | `slow-high` Pulls | `slow-high` $ per Pull | Router - `slow-high` | stretch weight |
| --- | --- | --- | --- | --- | --- | --- |
| 2026-10-05/0 | 20 | 11.75 | 6 | 15.80 | -4.05 | 4.62 |
| 2026-10-12/0 | 83 | 12.20 | 26 | 13.01 | -0.81 | 19.80 |
| 2026-10-19/0 | 88 | 12.78 | 37 | 16.64 | -3.87 | 26.05 |
| 2026-10-26/0 | 132 | 12.39 | 56 | 12.38 | +0.01 | 39.32 |

Stretches with Router Pulls and no `slow-high` Pull (no part in the stretch-matched figure): 2026-11-02/0 (13 Pulls), 2026-11-02/1 (9 Pulls), 2026-11-02/2 (4 Pulls), 2026-11-02/3 (7 Pulls), 2026-11-09/4 (2 Pulls), 2026-11-09/5 (11 Pulls), 2026-11-16/6 (4 Pulls), 2026-11-16/7 (12 Pulls).

### 1b. Counterfactual B: a fixed `task-high` from day one, no Fit, no exploration, at its $10.60 per merged PR (177 Pulls)

| Pulls | n | actual $ | CF $ | actual - CF | range | stretch-matched | per Pull |
| --- | --- | --- | --- | --- | --- | --- | --- |
| burn-in, dispatched to 2026-10-31 | 277 | $3,305 | $2,937 | **$368** | [-$14, $778] | $384 | $1.33 |
| since adoption, from 2026-11-01 | 108 | $1,391 | $1,145 | **$246** | [$35, $469] | $250 | $2.28 |
|   of them from 2026-11-04 (routed; every-5th draws) | 62 | $690 | $657 | **$32** | [-$175, $191] | $7 | $0.52 |
| all | 385 | $4,697 | $4,083 | **$614** | [$108, $1,078] | $588 | $1.60 |

### 1c. Counterfactual C: one Cell per repository. The burn-in as it ran to Pull 141 (2026-10-20), every Pull after on `task-high` at $10.60

| Pulls | n | actual $ | CF $ | actual - CF | range | stretch-matched | per Pull |
| --- | --- | --- | --- | --- | --- | --- | --- |
| burn-in, dispatched to 2026-10-31 | 142 | $1,728 | $1,506 | **$222** | [-$17, $498] | $244 | $1.57 |
| since adoption, from 2026-11-01 | 108 | $1,391 | $1,145 | **$246** | [$35, $469] | $250 | $2.28 |
|   of them from 2026-11-04 (routed; every-5th draws) | 62 | $690 | $657 | **$32** | [-$175, $191] | $7 | $0.52 |
| all | 250 | $3,120 | $2,651 | **$469** | [$78, $820] | $444 | $1.87 |

In 1c the Pulls up to Pull 141 (135 counted, $1577.20) are the same in both worlds and drop out of the difference; n above is the Pulls after Pull 141.

Sensitivity of 1c to where the one-Cell Router would have switched (all counted Pulls after the switch, actual - CF at `task-high`'s mean):

| switch after | date | Pulls after | actual - CF | range |
| --- | --- | --- | --- | --- |
| Pull 119 (first `qualifies`) | 2026-10-19 | 270 | $465 | [$32, $824] |
| Pull 141 (stable `qualifies`) | 2026-10-20 | 250 | $469 | [$78, $820] |
| Pull 285 (the last Pull before the table's first `task-high` row) | 2026-10-31 | 108 | $246 | [$35, $469] |

Cross-check against `cheap-first-calibration`: Pulls 1-394 as ran $4696.9 against $5365.6 all at `slow-high`'s mean (-$669); against all `task-high` $4082.7. Burn-in stretch $3305.4, since adoption $1391.5.

**Reading § 1.** The Router as it ran saved $669 against an all-`slow-high` repository and spent $614 more than an all-`task-high` one; both figures come from the same 385 Pulls and the same two reference means ($13.94, $10.60). Per Pull, $1.74 saved against A, $1.60 spent against B. The saving is the burn-in stretch's (-$555, range excluding 0) plus -$114 since (range including 0); against B the burn-in costs +$368 (range including 0) and the stretch since adoption +$246 (range excluding 0), of which $213.90 is the first adoption session's burn-in draws (§ 2); the 62 Pulls from 2026-11-04 are +$32 [-$175, +$191] against B and -$174 against A. Counterfactual C sits between: its first 141 Pulls are the same in both worlds, and the 250 after cost +$469 [+$78, +$820] more than `task-high` would have, the same order as B because the burn-in's draws of dearer Cells continue to Pull 285 in the real run.

## 2. Since adoption (Pulls dispatched from 2026-11-01)

109 Pulls (counted 108, unpriced 1); every one has `policy_cell` `task-high` (true) and `sizing_src` `rule` (true).
The first session after adoption (2026-11-01T17-21-43, run date 2026-11-01) dispatched 46 Pulls, 46 of them drawn; its ledger Routing says BY {"burn-in":46}: the burn-in's uniform draw went on there although the table's row was `task-high`. From 2026-11-04 on: 63 Pulls, 7 drawn; BY {"-":49,"every-5th":6,"no Routing line":8}. `assignment_prob` of the 63: {"4/5":56,"1/20":7}.

Pulls per Cell (chosen Cell, every status):

| Cell | all | routed (no draw) | Exploration Pulls | of them first session (burn-in draw) | of them later (every 5th) | counted |
| --- | --- | --- | --- | --- | --- | --- |
| `slow-high` | 12 | 0 | 12 | 12 | 0 | 12 |
| `slow-medium` | 14 | 0 | 14 | 10 | 4 | 14 |
| `task-high` | 67 | 56 | 11 | 11 | 0 | 66 |
| `task-max` | 13 | 0 | 13 | 13 | 0 | 13 |
| `task-xhigh` | 3 | 0 | 3 | 0 | 3 | 3 |
| **all** | **109** | **56** | **53** | **46** | **7** | **108** |

Spend of the Exploration Pulls against the same count at the routed Cell's mean (counted Pulls; premium = Spend - n x mean; reference A is `task-high`'s mean over all its counted merged Pulls, reference B its mean over the routed Pulls since adoption):

Reference A $10.60 (177 Pulls); reference B $11.04 (55 routed counted Pulls since 2026-11-01).

| Exploration Pulls onto | n | Spend $ | mean $ | premium vs A | premium vs B |
| --- | --- | --- | --- | --- | --- |
| `slow-high` | 12 | 175.14 | 14.59 | $47.89 | $42.71 |
| `slow-medium` | 14 | 185.76 | 13.27 | $37.30 | $31.26 |
| `task-high` | 11 | 132.47 | 12.04 | $15.82 | $11.07 |
| `task-max` | 13 | 252.00 | 19.38 | $114.14 | $108.53 |
| `task-xhigh` | 3 | 39.14 | 13.05 | $7.33 | $6.04 |
| **all** | **53** | **784.51** | **14.80** | **$222.48** | **$199.60** |
| first session (burn-in draws) | 46 | 701.70 | 15.25 | $213.90 | $194.04 |
| later sessions (every 5th) | 7 | 82.81 | 11.83 | $8.58 | $5.56 |

First-review fail rate (the Router's measure: false claims over claims; `falseClaims > 0` Pulls in brackets), counted Pulls since adoption:

| group | Pulls | failed / claims | fail rate | Pulls with a false claim |
| --- | --- | --- | --- | --- |
| Exploration Pulls | 53 | 13/53 | 24.5% | 13 (24.5%) |
|   of them onto `task-high` | 11 | 4/11 | 36.4% | 4 (36.4%) |
|   of them onto other Cells | 42 | 9/42 | 21.4% | 9 (21.4%) |
|   first session (burn-in draws) | 46 | 11/46 | 23.9% | 11 (23.9%) |
|   later sessions (every 5th) | 7 | 2/7 | 28.6% | 2 (28.6%) |
| routed Pulls (no draw) | 55 | 14/55 | 25.5% | 14 (25.5%) |

Steady state, sessions from 2026-11-04: Spend per counted merged Pull $11.13 over 62 Pulls; since 2026-11-01: $12.88 over 108.

### 2b. The Fit history: what the record holds, and a replay

Where the record keeps it. The Fit is `.fleet/router-fit.json`, never committed. In `docs/metrics/` there is: each run's `phase0.json` (`metrics` step: the guard's verdict and tripped Cells, "fitted N Pulls", the time computed), each run's `ledger.md` `## Routed` section (one Routing per Pull: POLICY, CELL, DRAW, BY, STRATUM, TRIPPED, REASON), and `ticket-features.tsv` (`policy_cell`, `chosen_cell`, `exploration_draw`). Until 2026-11-03 the table was also committed, as `plugin/scripts/router-table.json`.

The committed table (`git log -- plugin/scripts/router-table.json`), a row change marked:

| commit | date | subject | cost rows | burn_in | n_rows | row changed |
| --- | --- | --- | --- | --- | --- | --- |
| 78400070 | 2026-10-04T01:16 | feat(router): ticket-router.mjs route/fit/--check, day-one router-tabl | `{*:slow-high}` | true | 0 | first |
| 94a5996d | 2026-10-13T13:37 | fix(router): record the commit a fit read, not a date | `{*:slow-high}` | true | 0 | no |
| 0c249683 | 2026-10-24T05:28 | feat(router): the fit holds each row to the quality floor and adopts o | `{*:slow-high}` | true | 0 | no |
| 72979c63 | 2026-10-24T20:40 | feat(router): a run chooses cost or speed, and the Router routes it by | `{*:slow-high}` | true | 0 | no |
| b848c23a | 2026-11-01T12:00 | chore: re-fit router-table.json at e5040b9a | `{*:task-high,heavy:task-high,light:task-high}` | true | 268 | **yes** |
| 9eb20999 | 2026-11-03T04:36 | feat(router): a tree-shaped router table that route walks to a group | `{*:task-high}` | true | 268 | **yes** |
| b5c13aff | 2026-11-03T08:34 | feat(router): judge burn-in over the starting Cells, with no stages | `{*:task-high}` | false | 268 | no |
| 6d770474 | 2026-11-03T17:07 | feat(router): ship the starting table, retire the re-fit PR and the fi | `{*:slow-high}` | true | 0 | **yes** |
| 5b9991d3 | 2026-11-11T23:40 | ticket-router: drop fitted_commit from the router table and the Fit's  | `{*:slow-high}` | true | 0 | no |
| a69135ad | 2026-11-20T02:14 | Make the baseline Cell a setting and let each Objective apply its own  | `{*:null}` | true | 0 | **yes** |

The policy Cell each Pull was dispatched under (`policy_cell`), changes only:

- Pull 1, 2026-10-11: `slow-high`
- Pull 286, 2026-11-01: `task-high`

The cost guard at each phase 0 (`phase0.json`), transitions of the tripped set only:

- guard computed 2026-10-17T06:37Z: none
- guard computed 2026-10-21T10:00Z: ok
- guard computed 2026-10-22T09:00Z: tripped, tripped smol-high
- guard computed 2026-10-25T09:45Z: ok
- guard computed 2026-10-29T09:33Z: tripped, tripped smol-high

Ledger Routing of every Pull routed through the Fit or preview (151 Pulls in 15 run ledgers), by run: STRATUM, TRIPPED, REASON:

| ledger dir | Pulls | POLICY | STRATUM | TRIPPED | REASON | BY |
| --- | --- | --- | --- | --- | --- | --- |
| 2026-10-30T083515Z | 9 | slow-high | heavy | smol-high | guard-tripped | burn-in |
| 2026-10-30T154733Z | 6 | slow-high | light,heavy | smol-high | guard-tripped | burn-in |
| 2026-10-31T202750Z | 18 | slow-high | heavy,light | smol-high | guard-tripped | burn-in |
| 2026-11-01T172207Z | 17 | slow-high | light,heavy | smol-high | guard-tripped | burn-in |
| 2026-11-01T214817Z | 1 | task-high | heavy | smol-high | guard-tripped | burn-in |
| 2026-11-04T072031Z | 45 | task-high | heavy,light,* | smol-high | guard-tripped,fit-missing | burn-in |
| 2026-11-06T080041Z | 13 | task-high | * | smol-high | ok | -,every-5th |
| 2026-11-07T123119Z | 9 | task-high | * | smol-high | ok | -,every-5th |
| 2026-11-08T200658Z | 4 | task-high | * | smol-high | ok | - |
| 2026-11-11T090131Z | 7 | task-high | * | smol-high | ok | -,every-5th |
| 2026-11-11T172901Z | 2 | task-high | * | smol-high | ok | - |
| 2026-11-19T141220Z | 11 | task-high | * | smol-high | ok | -,every-5th |
| 2026-11-20T085328Z | 4 | task-high | * | smol-high | ok | - |
| 2026-11-20T165122Z | 3 | task-high | * | smol-high | ok | - |
| 2026-11-30T105625Z | 2 | task-high | * | smol-high | ok | - |

Replay: `fitTree` over the first N Pulls with the guard `computeReport` gives over them (the final record's Spend and Rulings for those Pulls, so a replay, not the Fit the run read). N is the "fitted N Pulls" of each phase 0, and the whole record for the last. The Fit chains: each look reads the previous look's `gate`.

| look (computed) | N | guard tripped (replay) | recorded tripped | burn_in | cost row `*` | reason | splits | gate: scored / left out / best / passed / stands | candidate verdicts (shared merged cell/base) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 2026-10-30T08:35 | 244 | smol-high(floor) | smol-high | false | `task-high` | sole-qualifier | {} | 0 / 184 / none / [] / [] | task-high:qualifies(95/89) smol-high:tripped(32/63) |
| 2026-10-30T15:47 | 250 | smol-high(floor) | smol-high | false | `task-high` | sole-qualifier | {} | 0 / 190 / none / [] / [] | task-high:qualifies(98/92) smol-high:tripped(32/63) |
| 2026-10-31T20:27 | 268 | smol-high(floor) | smol-high | false | `task-high` | sole-qualifier | {} | 0 / 208 / none / [] / [] | task-high:qualifies(104/104) smol-high:tripped(32/63) |
| 2026-11-01T21:48 | 286 | smol-high(floor) | smol-high | false | `task-high` | sole-qualifier | {} | 0 / 225 / none / [] / [] | task-high:qualifies(111/114) smol-high:tripped(32/63) |
| 2026-11-04T07:20 | 331 | smol-high(floor) | smol-high | false | `task-high` | sole-qualifier | {} | 0 / 270 / none / [] / [] | task-high:qualifies(122/125) smol-high:tripped(32/63) slow-medium:too-few(10/56) task-max:too-few(13/56) |
| 2026-11-06T08:00 | 344 | smol-high(floor) | smol-high | false | `task-high` | sole-qualifier | {} | 13 / 270 / none / [] / [] | task-high:qualifies(122/125) smol-high:tripped(32/63) slow-medium:too-few(10/56) task-max:too-few(13/56) |
| 2026-11-07T12:31 | 353 | smol-high(floor) | smol-high | false | `task-high` | sole-qualifier | {} | 22 / 270 / none / [] / [] | task-high:qualifies(122/125) smol-high:tripped(32/63) slow-medium:too-few(10/56) task-max:too-few(13/56) |
| 2026-11-08T20:06 | 357 | smol-high(floor) | smol-high | false | `task-high` | sole-qualifier | {} | 26 / 270 / none / [] / [] | task-high:qualifies(122/125) smol-high:tripped(32/63) slow-medium:too-few(10/56) task-max:too-few(13/56) |
| 2026-11-11T09:01 | 364 | smol-high(floor) | smol-high | false | `task-high` | sole-qualifier | {} | 33 / 270 / none / [] / [] | task-high:qualifies(122/125) smol-high:tripped(32/63) slow-medium:too-few(10/56) task-max:too-few(13/56) |
| 2026-11-11T17:29 | 366 | smol-high(floor) | smol-high | false | `task-high` | sole-qualifier | {} | 35 / 270 / none / [] / [] | task-high:qualifies(122/125) smol-high:tripped(32/63) slow-medium:too-few(10/56) task-max:too-few(13/56) |
| 2026-11-19T14:12 | 377 | smol-high(floor) | smol-high | false | `task-high` | sole-qualifier | {} | 46 / 270 / none / [] / [] | task-high:qualifies(122/125) smol-high:tripped(32/63) slow-medium:too-few(10/56) task-max:too-few(13/56) task-xhigh:too-few(0/0) |
| 2026-11-20T08:53 | 381 | smol-high(floor) | smol-high | false | `task-high` | sole-qualifier | {} | 50 / 270 / none / [] / [] | task-high:qualifies(122/125) smol-high:tripped(32/63) slow-medium:too-few(10/56) task-max:too-few(13/56) task-xhigh:too-few(0/0) |
| 2026-11-20T16:51 | 384 | smol-high(floor) | smol-high | false | `task-high` | sole-qualifier | {} | 53 / 270 / none / [] / [] | task-high:qualifies(122/125) smol-high:tripped(32/63) slow-medium:too-few(10/56) task-max:too-few(13/56) task-xhigh:too-few(0/0) |
| 2026-12-04T12:35 (the live Fit, not in the record) | 394 | smol-high(floor) | - | false | `task-high` | sole-qualifier | {} | 62 / 270 / none / [] / [] | task-high:qualifies(122/125) smol-high:tripped(32/63) slow-medium:too-few(10/56) task-max:too-few(13/56) task-xhigh:too-few(0/0) |

Looks at which the replayed Fit differs from the one before in guard, burn_in, rows, splits, passed or stands: none. First look in the list: 2026-10-30.
Whole record, one look, with and without the 53 Exploration Pulls dispatched since 2026-11-01: with: task-high (sole-qualifier), tripped smol-high, splits {}, gate scored 62 passed [] stands [], n_rows 394; without: task-high (sole-qualifier), tripped smol-high, splits {}, gate scored 55 passed [] stands [], n_rows 341. Cells' verdicts without them: task-high:qualifies smol-high:tripped.

**Every date a row changed**, from the record: the committed table's cost rows, 2026-11-01 (b848c23a), 2026-11-03 (9eb20999), 2026-11-03 (6d770474), 2026-11-20 (a69135ad); the policy Cell the Pulls were dispatched under, 2026-10-11 (policy_cell `slow-high`), 2026-11-01 (policy_cell `task-high`); the replayed Fit's `*` row at each recorded look, none after the first look (2026-10-30, `task-high`). **Every date the guard's tripped set changed**: 2026-10-17 (none); 2026-10-21 (ok); 2026-10-22 (tripped, smol-high); 2026-10-25 (ok); 2026-10-29 (tripped, smol-high). Tripped Cells drawn since 2026-11-01: 0.

**Reading § 2.** Exploration is 53 of 109 Pulls since adoption, but 46 of them are one session's burn-in draws; the steady-state draw rate is 7 of 63 (11%). The premium over `task-high`'s mean is paid almost entirely by the 46 (`task-max` $114.14 on 13 Pulls, `slow-high` $47.89 on 12, `slow-medium` $37.30 on 14, `task-high` $15.82 on 11, `task-xhigh` $7.33 on 3). The fail rates are close (24.5% against 25.5%; 13/53 against 14/55). Replay and record agree that no Exploration Pull since adoption changed the Fit: `slow-medium` stands at 10 shared merged Pulls against the baseline's 56, `task-max` 13/56 and `task-xhigh` 0/0 at the last look, all `too-few` (`MIN_N` is 20); `smol-high`, the one tripped Cell (32 of its own newest generation's Pulls against `slow-high`'s 63 in shared stretches, tripped on `floor`), is not drawn, so no draw can lift the guard. With the 53 removed from the record the whole-record Fit has the same row (`task-high` `sole-qualifier`), the same tripped Cell and no split (gate scored 55 against 62). The tree's gate has `passed` and `stands` empty at every look: no split has passed once, let alone at two consecutive Fits. The `light`/`heavy` strata in the ledgers of 2026-10-30 to 2026-11-04 come from the day-one table's classifier rows, not from the tree: they are gone from the ledgers from the 2026-11-06 directory on.

## 3. Run rate

Snapshot of `gh` results fetched 2026-12-08T21:23:46.210Z (897 PRs merged 2026-09-27 to 2026-12-01). Weeks are Monday to Sunday UTC; "as of" 2026-12-08, so the last full week starts 2026-11-30.

| week starting | counted merged Pulls (record, by run date) | fleet-implemented PRs merged (`implementer/*`) | all PRs merged |
| --- | --- | --- | --- |
| 2026-10-05 | 20 | 73 | 83 |
| 2026-10-12 | 83 | 127 | 145 |
| 2026-10-19 | 88 | 87 | 110 |
| 2026-10-26 | 132 | 89 | 103 |
| 2026-11-02 | 33 | 76 | 88 |
| 2026-11-09 | 13 | 17 | 24 |
| 2026-11-16 | 16 | 9 | 12 |
| 2026-11-23 | (after the record) | 0 | 0 |
| 2026-11-30 | (after the record) | 8 | 9 |

Rate R1: fleet-implemented PRs merged per week over the last four full weeks (2026-11-09 to 2026-12-06): 17 + 9 + 0 + 8 = 34 PRs, **8.50 a week**.
Rate R2: counted merged Pulls per week over the last four weeks wholly inside the record (2026-10-19 to 2026-11-15; the record's last Pull is dated 2026-11-20): 88 + 132 + 33 + 13 = 266, **66.50 a week**.

Saving per merged PR against Counterfactual A, three ways (`slow-high`'s mean minus):

| per-PR saving | $ per merged PR | x R1 per week | x 52 (projection) | x R2 per week | x 52 (projection) |
| --- | --- | --- | --- | --- | --- |
| the Router since 2026-11-01 (108 counted Pulls, Exploration Pulls included) | $1.05 | $8.95 | $465 | $70.00 | $3,640 |
| the Router from 2026-11-04 on (62 Pulls, after the burn-in draws ended) | $2.81 | $23.89 | $1,242 | $186.93 | $9,721 |
| a pure `task-high` policy (no exploration) | $3.33 | $28.33 | $1,473 | $221.60 | $11,523 |

The 52-week columns are a projection: they hold the rate and the per-PR saving fixed for a year. They assume `slow-high`'s and `task-high`'s Spend per merged PR, the mix of tickets and the prices stay what the record shows.

**Reading § 3.** The rate has fallen from 73-127 fleet-implemented PRs a week in October to 9-17 in the two weeks of the record's tail and 0-8 since; R1 reads that tail. At R1 the saving against A is $9 to $28 a week depending on which per-PR saving is taken, and the three per-PR savings are the since-adoption Router including its first session ($1.05), the Router after the burn-in draws ended ($2.81) and a pure `task-high` policy ($3.33, `slow-high`'s $13.94 minus `task-high`'s $10.60). The 52-week columns hold the rate fixed; they are not a forecast, and R2's columns (66.5 a week, October's rate) are shown only to size the other end. The $4.94 ceiling of § 6 times R1 is $42 a week.

## 4. Built (merged PRs since 2026-09-27)

897 PRs merged 2026-09-27 to 2026-12-01: 791 fleet-implemented (head branch `implementer/*`), 106 hand-merged (every other head branch: {"fix":3,"chore":48,"omp-only-cutover":1,"docs":38,"correction":1,"triage":6,"test":2,"omp-native-install":1,"research":5,"claude":1}). Lines added are the PR's additions, read from git (`--numstat` against the merge's first parent); they equal `gh`'s `additions` for 897 of 897 PRs.

Definitions. **narrow**: the PR's diff touches a file whose name matches a Router module of the ticket (`ticket-router`, `pull-attribution`, `pr-cost`, `tier-outcomes`, `ticket-features*`, `cell-readout`, `compute-cell-evidence`, `baseline-cell`, `tier-roles`, followed by any suffix, `.mjs`) in any directory, which takes in their tests (`tests/<module>*.test.mjs`), plus the split-gate and split-fit tests (`split-gate*.test.mjs`, `split-fit.test.mjs`, which test `ticket-router.mjs`'s gate and Fit). **wide**: narrow, or a closing issue with a `Part of` line naming #2030, #3673, #3876, #4118, #4570, or a diff touching `fleet-implementer-*.agent.md`, or a diff touching the cockpit's Cell-evidence tab: `tests/board-cell-evidence-gather.test.mjs`, `tests/cell-evidence-alerts.test.mjs`, `tests/compute-board-cell-line.test.mjs`, or a changed line mentioning `cell evidence` or `cellLine` in `board.html`, `board-gather.mjs`, `compute-board.mjs`, `cockpit-tabs.test.mjs` or `board-rig.mjs` (those files are shared with other tabs, so the line decides).

Narrow-matched files, by PRs touching them (audit of the pattern):

`plugin/scripts/ticket-router.mjs` 41; `tests/ticket-router.test.mjs` 35; `plugin/scripts/tier-outcomes.mjs` 25; `plugin/scripts/pr-cost.mjs` 18; `tests/compute-cell-evidence.test.mjs` 17; `plugin/scripts/compute-cell-evidence.mjs` 16; `plugin/scripts/pull-attribution.mjs` 16; `plugin/scripts/tier-roles.mjs` 16; `tests/cell-readout.test.mjs` 16; `tests/pr-cost.test.mjs` 16; `tests/pull-attribution.test.mjs` 16; `tests/tier-outcomes.test.mjs` 15; `plugin/scripts/cell-readout.mjs` 14; `tests/tier-outcomes-header.test.mjs` 11; `plugin/scripts/tier-roles.test.mjs` 7; `plugin/scripts/tier-outcomes-header.test.mjs` 6; `plugin/scripts/tier-outcomes.test.mjs` 6; `plugin/scripts/cell-readout.test.mjs` 5; `tests/tier-roles.test.mjs` 5; `tests/split-fit.test.mjs` 3; `plugin/scripts/ticket-router.test.mjs` 2; `{plugin/scripts => tests}/cell-readout.test.mjs` 1; `{plugin/scripts => tests}/pr-cost.test.mjs` 1; `{plugin/scripts => tests}/ticket-router.test.mjs` 1; `{plugin/scripts => tests}/tier-outcomes-header.test.mjs` 1; `{plugin/scripts => tests}/tier-outcomes.test.mjs` 1; `{plugin/scripts => tests}/tier-roles.test.mjs` 1; `plugin/scripts/baseline-cell.mjs` 1; `plugin/scripts/pr-cost.test.mjs` 1; `tests/split-gate-chance.test.mjs` 1; `tests/split-gate-flip.test.mjs` 1; `tests/split-gate.test.mjs` 1

Wide-only criteria, PRs not already narrow: `Part of` a map 10, implementer definition 14, Cell-evidence tab 4 (overlaps counted once in wide). Of the wide PRs 32 close a map-child issue; by map: #2030 0, #3673 22, #3876 0, #4118 10, #4570 0.

| definition | class | PRs | share of all merged PRs | Spend $ of counted Pulls | PRs with a counted Pull | Pull not counted (unpriced / excluded) | no Pull: merged before the record | no Pull: merged since, none in the record | lines added (whole PR) | of them in narrow files |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| all merged PRs | fleet-implemented | 791 | 88.2% | $4,684.07 | 383 | 9 | 370 | 29 | 335,379 | 22,057 |
| all merged PRs | hand-merged | 106 | 11.8% | $12.85 | 2 | 0 | 21 | 83 | 97,527 | 430 |
| all merged PRs | both | 897 | 100.0% | $4,696.92 | 385 | 9 | 391 | 112 | 432,906 | 22,487 |
| narrow | fleet-implemented | 115 | 12.8% | $1,316.79 | 73 | 2 | 38 | 2 | 189,106 | 22,057 |
| narrow | hand-merged | 3 | 0.3% | - | 0 | 0 | 2 | 1 | 3,092 | 430 |
| narrow | both | 118 | 13.2% | $1,316.79 | 73 | 2 | 40 | 3 | 192,198 | 22,487 |
| wide | fleet-implemented | 138 | 15.4% | $1,620.00 | 91 | 3 | 42 | 2 | 198,574 | 22,057 |
| wide | hand-merged | 8 | 0.9% | $7.56 | 1 | 0 | 3 | 4 | 5,246 | 430 |
| wide | both | 146 | 16.3% | $1,627.56 | 92 | 3 | 45 | 6 | 203,820 | 22,487 |

A PR's Pull is the one holding its Ruling (`attribute`'s `pr`). "no Pull: merged before the record" is a PR merged before 2026-10-11, when ticket-features.tsv begins, so it has no Pull and no Spend on record at all; "no Pull: merged since" is a PR merged on or after it that no Pull holds the Ruling of (every hand-merged PR, and 29 fleet-implemented ones; 0 of those merged after 2026-11-20, the record's last Pull date). The 394 PRs with a Pull: counted 385, excluded 7, unpriced 2; only the counted ones' Spend is summed. Spend of the counted Pulls of all PRs in the period: $4,696.92 over 385 PRs; the narrow PRs' share 28.0%, the wide PRs' 34.7%.

Merged before the record there is no Spend to read: [not measurable] for 38 narrow and 42 wide fleet-implemented PRs. **Estimate**, assuming each cost what the average counted Pull did since (mean Spend per counted Pull $12.20, all Cells): +$464 narrow, +$512 wide; the narrow PRs' own priced Pulls averaged $18.04, so this is probably low.

Per month merged (all PRs / fleet-implemented / narrow / wide):

| month | all | fleet-implemented | narrow | wide |
| --- | --- | --- | --- | --- |
| 2026-09 | 111 | 100 | 5 | 7 |
| 2026-10 | 633 | 565 | 87 | 110 |
| 2026-11 | 150 | 124 | 26 | 28 |
| 2026-12 | 3 | 2 | 0 | 1 |

Narrow PRs' Spend by Cell the Pull was routed to (priced Pulls): slow-high 28, slow-medium 6, smol-high 6, task-high 28, task-max 5.

**Reading § 4.** Narrow PRs are 13.2% of the 897 merged since 2026-09-27 and wide 16.3%; by month narrow merged 5, 87, 26, 0 in September, October, November and December, against 111, 633, 150, 3 PRs in all. Their Pulls booked $1,316.79 (narrow) and $1,627.56 (wide) on the record's 385 counted Pulls, 28.0% and 34.7% of all Spend. For the 40 narrow (45 wide) PRs merged before 2026-10-11 the Spend is [not measurable]; the script's estimate for the fleet-implemented ones is +$464 narrow, +$512 wide at the record's average Pull. Lines added are the whole PR's (git's `--numstat` against the first parent, equal to `gh`'s `additions` on all 897 PRs): narrow 192,198, of which 22,487 are in the Router module and test files named; wide 203,820. The 22,057 added lines in narrow files across 115 fleet-implemented PRs include the tests.

## 5. Kept (issues labelled `bug` opened since 2026-10-11; wayfinder tickets)

213 bug issues opened 2026-10-11 to 2026-12-08 (623 bug issues ever). Terms (capitalised glossary words matched case-sensitively): module `\b(?:ticket-router|pull-attribution|pr-cost|tier-outcomes|ticket-features|cell-readout|compute-cell-evidence|baseline-cell|tier-roles|router-table|router-fit)\b`; Fit `\bFit\b`; burn-in `\bburn[- ]in\b`/i; cost guard `\bcost[- ]guard\b`/i; Stratum `\b[Ss]trat(?:um|a)\b`; Ruling `\bRulings?\b`; Exploration Pull `\bExploration (?:Pull|draw)s?\b`/i.

| match | bug issues | open | closed | share of all bug issues since 2026-10-11 |
| --- | --- | --- | --- | --- |
| title or body names a term | 42 | 2 | 40 | 20% |
| title names a term | 20 | 1 | 19 | 9% |

Per month opened:

| month | all bug issues | title or body | of them open | title | of them open |
| --- | --- | --- | --- | --- | --- |
| 2026-10 | 151 | 28 | 0 | 15 | 0 |
| 2026-11 | 61 | 13 | 1 | 4 | 0 |
| 2026-12 | 1 | 1 | 1 | 1 | 1 |

By term (title or body / title; an issue can name several):

| term | title or body | title | open (title or body) |
| --- | --- | --- | --- |
| module | 38 | 16 | 2 |
| Fit | 4 | 3 | 0 |
| burn-in | 3 | 0 | 0 |
| cost guard | 7 | 1 | 1 |
| Stratum | 3 | 0 | 0 |
| Ruling | 7 | 2 | 0 |
| Exploration Pull | 1 | 1 | 0 |

Open bug issues that name a term in the title: #4559.

Wayfinder tickets under the maps (`gh api repos/feigi/fleet-plugin/issues/<map>/sub_issues`; Spend on no record, count only):

| map | map state | children | open | closed |
| --- | --- | --- | --- | --- |
| #2030 | closed | 9 | 0 | 9 |
| #3673 | closed | 11 | 0 | 11 |
| #3876 | closed | 7 | 0 | 7 |
| #4118 | closed | 23 | 0 | 23 |
| #4570 | open | 10 | 6 | 4 |
| **distinct** |  | **60** | **6** | **54** |

**Reading § 5.** 42 of 213 bug issues since 2026-10-11 (20%) name a Router term in title or body; 20 (9%) in the title. All but 2 of the 42 are closed; the two open ones are `#4559` (title, a close-out stall that names `tier-outcomes`) and one that names a term in the body only. The monthly count is 28, 13, 1 for 2026-10, 2026-11, 2026-12 against 151, 61, 1 bug issues of all kinds. The wayfinder tickets are a count of sub-issues of the five maps (all four earlier maps closed; #4570 open with 6 of its 10 children open), the maintainer-attended sessions whose Spend is on no record.

## 6. Ceiling

Member kinds sum to each Pull's Spend on 385 of 385 counted merged Pulls; rows of kind `other`: 0. Implementer = every implementer dispatched under the Pull, rescues included.

### Dispatched to 2026-10-31 (the uniform burn-in draws; the population of `dearer-cell-by-difficulty`)

| Cell | Pulls | implementer $ | review $ | fix-applier $ | finisher $ | total $ | implementer share | after-implementer $ |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `slow-high` | 113 | 4.87 | 3.35 | 5.57 | 0.07 | 13.87 | 35% | 8.99 |
| `task-high` | 111 | 1.87 | 3.19 | 5.11 | 0.07 | 10.25 | 18% | 8.38 |
| `smol-high` | 53 | 1.42 | 3.81 | 5.96 | 0.14 | 11.34 | 13% | 9.91 |

### All counted merged Pulls

| Cell | Pulls | implementer $ | review $ | fix-applier $ | finisher $ | total $ | implementer share | after-implementer $ |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `slow-high` | 125 | 4.94 | 3.30 | 5.62 | 0.06 | 13.94 | 35% | 8.99 |
| `task-high` | 177 | 1.88 | 3.01 | 5.67 | 0.05 | 10.60 | 18% | 8.73 |
| `smol-high` | 53 | 1.42 | 3.81 | 5.96 | 0.14 | 11.34 | 13% | 9.91 |
| `slow-medium` | 14 | 4.00 | 3.20 | 6.05 | 0.02 | 13.27 | 30% | 9.27 |
| `task-max` | 13 | 9.63 | 3.50 | 6.23 | 0.02 | 19.38 | 50% | 9.75 |
| `task-xhigh` | 3 | 4.57 | 2.95 | 5.51 | 0.02 | 13.05 | 35% | 8.48 |

**Ceiling.** An implementer-Cell choice moves only the implementer's own $ (review, fix-applier and finisher are within $1 of each other across Cells above), so the most any choice could save per merged PR, if the implementer cost nothing on the Cell chosen, is the implementer $ of the Cell it replaces: against `slow-high` $4.94 per merged PR over all counted Pulls ($4.87 on the burn-in population), 35% of its $13.94. `task-high` already captures $3.07 of it (its implementer costs $1.88); the headroom left below `task-high` is its own implementer $1.88, 18% of its $10.60.

Over the 385 Pulls: the ceiling is $1,903 (every Pull's implementer free against `slow-high`); the Router's measured saving against Counterfactual A is $669, 35% of the ceiling; Counterfactual B's (fixed `task-high`) $1,283, 67%. The non-implementer Spend no Cell choice touches: $9.03 per merged PR, 74% of all Spend.

Consumer repository CoCo/agent-brain (quoted, not re-measured; Router measured there 2026-12-08 at its `2961ecd3` through this repository's modules; `research/consumer-record-loss` and the map #4570 note):

- Fleet member Spend since 2026-10-12: $1,380; implementers $80 (6%); fix $611; opus $1,008 of it (fix-applier and reviewers).
- As run, by implementer subagent type, merged PRs since 10-12: `slow-high` 61 PRs $4.52 per PR (implementer $0.91, downstream $3.61); `task-high` 55, $2.97 ($0.07 / $2.90); `smol-high` 64, $3.20 ($0.10 / $3.10).
- `modelRoles` there: slow = claude-opus-5.5, task = smol = caip-prod/qwen3.8-flash-next: `task-high` and `smol-high` are one treatment under two names (A/A: 8% apart on $, 20% on minutes, about 50 merged PRs each).
- So the most an implementer-Cell choice could save there, implementer free: $0.91 per merged PR against `slow-high` (20% of $4.52), $0.07 against `task-high`; on its fleet Spend the implementers' whole $80 is 6%.
- Every phase-0 receipt there says `in burn-in`: 302 merged implementer PRs since 10-12, the Fit's counted merged Pulls `slow-high` 53, `smol-high` 5, `task-high` 2 (burn-in needs 20 each); a Ruling for 55 of the 302, a features row for 91.

**Reading § 6.** What an implementer-Cell choice can move is bounded by what the implementer costs: review ($3.0-3.8), fix-applier ($5.1-6.0) and finisher ($0.05-0.14) differ by little across `slow-high`, `task-high` and `smol-high`, and the implementer is `$4.94` / $1.88 / $1.42 (35% / 18% / 13% of Spend). The ceiling over the 385 Pulls is $1,903 (every Pull's implementer free, against `slow-high`); the Router captured $669 of it (35%), a fixed `task-high` would have captured $1,283 (67%). `task-max`'s implementer is $9.63 of $19.38 (50%), the one Cell whose implementer is the larger part. The consumer's figures are quoted from the map #4570 note (`research/consumer-record-loss` covers its record loss and gives no $ split); they were not re-measured here.
