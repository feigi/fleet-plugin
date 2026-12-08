# Does any group of tickets pay for a dearer implementer Cell? (map #4570, ticket #4571)

Measured 2026-12-08 at `origin/main` `b19469e8`, through the Router's own modules: `attribute`, `bootUnit`, `bootstrapDiffCI`, `compareCells`, `parseFeatures`, `mulberry32` (`pull-attribution.mjs`), `parseTsv` and `isImplementer` (`member-outcomes.mjs`), `parseTierOutcomes` (`tier-outcomes.mjs`), `MIN_N` (`ticket-router.mjs`). What the script adds is arithmetic the Router does not do: thirds, rank statistics, a ridge score, weighted quantiles, group enumeration and permutation nulls.

Reproduce: `node docs/research/dearer-cell-by-difficulty-derive.mjs` from the repository root (about 25 s; deterministic for a fixed seed, 20261208; flags `--perms`, `--boot`, `--seed`, `--groups` for every examined group). Every table below is its stdout, pasted unedited; the prose between them is hand-written, and a statement the script did not print is marked `[INFERENCE]`. `§n.m` always names a section of the script's output; each heading below gives its own.

## Answer

- **No group of tickets, and no point of the Spend distribution, has the dearer Cell ahead beyond noise.** `slow-high` (opus) is the only Cell dearer in Spend than the others (`task-high` is sonnet, `smol-high` haiku). It costs more per merged PR than `task-high` (+3.43 [1.40, 5.39], 113 / 111 Pulls) and fails 20/113 against 29/111 (-7.2 points [-17.9, 3.3]).
- **The ticket's table reproduces exactly** (54 of 54 figures); its ranges for the five inputs differ from this run's by 0.01 at two ends (rho 0.19-0.52 against 0.20-0.52; AUC 0.49-0.68 against 0.48-0.67); turns and the fix-dispatch count reproduce.
- **The turns sort is Cell-relative.** `slow-high` spends more turns than `task-high` at the same dispatch-time difficulty (1.2-1.65x), so a same-named third is not the same set of tickets; read by name `slow-high` costs +1.99 [1.02, 2.94], +0.75 [-1.61, 3.37], +6.80 [4.56, 9.33] more per merged PR in the easy, mid and hard thirds.
- **By thirds of a dispatch-time score** (ridge, cross-fitted, held-out rho 0.62 with Spend): -0.64 [-2.16, 0.97], +5.24 [1.89, 8.53], +5.80 [2.51, 9.16], with hard minus easy +6.75 [3.14, 10.66]. The easy third is a tie (-0.43 to +1.01 over seven fold seeds, every range including 0) and the gap grows with difficulty; it is the implementer's own $.
- **Quantile by quantile** the gap is positive at all seven quantiles (ratio 1.14-1.45; the range excludes 0 at p5, p10, p75, p90, p95); it licenses a statement about the two distributions, not about any ticket or group.
- **Group search**: of 202 distinct groups, 114 have 20 or more merged Pulls of each of `slow-high` and `task-high`; 2 favour `slow-high` on the point estimate, none with a range below 0; about 4.4 (95th percentile 19) would by chance if the pooled gap held in every group, about 57 if the Cells were equal. `smol-high` pairs: 27 and 29 groups; `smol-high` fails 22-62 points more in all of them.
- **Spend by member kind** (per merged PR, `slow-high` / `task-high` / `smol-high`): implementer 4.87 / 1.87 / 1.42, review 3.35 / 3.19 / 3.81, fix-applier 5.57 / 5.11 / 5.96, finisher 0.07 / 0.07 / 0.14. Only the implementer differs by Cell (+3.00 [2.00, 3.90] of the +3.62); a failed first review adds $4.4-6.1 after the implementer on every Cell.
- **Power**: at 113 / 111 Pulls the pooled-gap MDE is $3.08 (it was $3.24 at 104 / 104) and the smallest detectable interaction $5.77 (it was $6.02). The finding on inputs still reads as a power limit.

## Conventions

- **Population**: counted merged Pulls with `run_date <= 2026-10-31`, as in the ticket: 277 Pulls, 113 `slow-high`, 111 `task-high`, 53 `smol-high` (21 `claude-haiku-4-5`, 32 `claude-haiku-5-5`); K = 2 for 114 of them and K = 3 for 163 (§0 prints the counts). Counted merged Pulls to date are 385: those 277 and 108 more in November (`slow-high` 12, `task-high` 66, `slow-medium` 14, `task-max` 13, `task-xhigh` 3).
- **Cells, dearer first**: `slow-high` (`claude-opus-5-5`, $4 / $20 per Mtok in and out, `pricing.json`), `task-high` (`claude-sonnet-5-5`, $2 / $10), `smol-high` (`claude-haiku-4-5` and `-5-5`, $1 / $5 for 4-5). "Dearer" is the model's price. The Spend of record is `cost` in `member-outcomes.tsv`, and on that `task-high` is not dearer than `smol-high` (§1.2, §4.3); only `slow-high` is dearer than both.
- **Three versions of one mean gap** (`slow-high` - `task-high`, 113 / 111 Pulls) appear: +3.43 pooled over strata by the Router (`compareCells`, used in every range), +3.62 plain means (the ticket's table and §5), +3.50 with post-stratification weights (the quantile tables, §3). They differ only in how strata are weighted.
- **Gap** is dearer minus cheaper, so a negative gap favours the dearer Cell. A `*` marks a range that excludes 0. Ranges are `bootstrapDiffCI` (2000 resamples, Pulls resampled within Cell and stratum).
- **Stratum**: the Router's `stretch` (the Monday of the run date's week, and the count of plugin-version changes) joined with the draw set K of the Pull's `exploration_draw` (`k/K`). Inside one stratum the Cell was a uniform draw; `bootstrapDiffCI` and `compareCells` pool only strata in which both Cells have Pulls, as the Fit does. `smol-high` was drawn only while K = 3, so a comparison with it is made on those strata.
- **Fail** in a Cell comparison is the Router's own measure (false claims per claim, pooled over strata); in the ticket's table it is the share of Pulls with `falseClaims > 0`. On this population the two agree per Pull: every Pull has one claim and none more than one false claim (§0).
- **Draws after 2026-10-31** are not uniform among these three Cells: today's data has K = 4 draws (53 counted merged Pulls, among `slow-high`, `task-high`, `slow-medium`, `task-max`, `task-xhigh`) and 55 `task-high` Pulls sized by rule with no draw. The group search uses the population above; §6 also shows today's pools.

## The ticket's table reproduces; one range quoted with it does not, by 0.01 (script §1)

| Cell | Third | Pulls | turns | Fail % | Implementer $ | After $ | Total $ | Work min |
|---|---|---|---|---|---|---|---|---|
| `slow-high` | easy | 37 | 19-39 | 5 (2/37) | 1.30 | 5.24 | 6.54 | 93 |
| `slow-high` | mid | 37 | 40-102 | 14 (5/37) | 2.81 | 8.40 | 11.22 | 131 |
| `slow-high` | hard | 39 | 103-216 | 33 (13/39) | 10.23 | 13.11 | 23.33 | 149 |
| `task-high` | easy | 37 | 9-33 | 5 (2/37) | 0.38 | 4.27 | 4.65 | 80 |
| `task-high` | mid | 37 | 33-71 | 27 (10/37) | 1.25 | 8.68 | 9.92 | 135 |
| `task-high` | hard | 37 | 71-222 | 46 (17/37) | 3.98 | 12.19 | 16.17 | 133 |
| `smol-high` | easy | 17 | 2-56 | 29 (5/17) | 0.71 | 6.00 | 6.72 | 81 |
| `smol-high` | mid | 17 | 59-95 | 76 (13/17) | 1.52 | 10.23 | 11.75 | 103 |
| `smol-high` | hard | 19 | 98-258 | 89 (17/19) | 1.97 | 13.14 | 15.11 | 149 |

Figures of the ticket's table (9 rows x 6 columns = 54) that this run reproduces to the printed digits: 54; differing: none.

- All 54 figures (9 rows x Pulls, fail %, implementer $, after $, total $, work minutes) reproduce to the printed digits. The first implementer dispatch is the implementer row whose `agent` or `member` equals `pull.agent`, else the first implementer row (35 Pulls have more than one implementer row; for one Pull the first is not the one `pull.agent` names). The sort is stable in file order. Two cuts fall on a tie, both in `task-high` (turns 33 after 37 Pulls, turns 71 after 74, two Pulls each), so those placements are by file order; the table is unaffected at the printed digits.

| input | `slow-high` rho / AUC | `task-high` rho / AUC | `smol-high` rho / AUC |
|---|---|---|---|
| brief_chars | 0.52 / 0.68 | 0.41 / 0.59 | 0.37 / 0.53 |
| criteria | 0.36 / 0.63 | 0.31 / 0.53 | 0.06 / 0.50 |
| paths | 0.39 / 0.62 | 0.34 / 0.60 | 0.37 / 0.41 |
| xrefs | 0.29 / 0.53 | 0.21 / 0.62 | 0.08 / 0.54 |
| age_days | 0.19 / 0.49 | 0.26 / 0.56 | 0.36 / 0.43 |
| comments | -0.05 / 0.50 | -0.05 / 0.39 | 0.07 / 0.45 |
| test_paths | 0.10 / 0.47 | 0.23 / 0.54 | -0.01 / 0.42 |
| first-impl turns | 0.73 / 0.78 | 0.79 / 0.79 | 0.51 / 0.80 |

Over `slow-high` and `task-high`: the five inputs the ticket names (brief_chars, paths, xrefs, criteria, age_days): rho 0.19 to 0.52, AUC 0.49 to 0.68 over 10 Cell-input pairs; first-implementer turns: rho 0.73 to 0.79, AUC 0.78 to 0.79. Over all three Cells: the five inputs the ticket names (brief_chars, paths, xrefs, criteria, age_days): rho 0.06 to 0.52, AUC 0.41 to 0.68 over 15 Cell-input pairs; first-implementer turns: rho 0.51 to 0.79, AUC 0.78 to 0.80. The ticket gives 0.20-0.52 and 0.48-0.67 for the inputs and 0.73-0.79 and 0.78-0.79 for turns. (Ranks are averaged over ties; the AUC counts a tie as half.)

- On `slow-high` and `task-high` alone, the first-implementer turns reproduce the ticket (rho 0.73-0.79, AUC 0.78-0.79). The five inputs give rho 0.19-0.52 and AUC 0.49-0.68 against the ticket's 0.20-0.52 and 0.48-0.67: two ends differ by 0.01 and the other two agree. Exploratory variants (ordinal ranks; AUC with ties as losses; "after" less the first implementer row only), run outside the script, do not land on the ticket's ends together, so the difference is not explained here. With `smol-high` included the ranges widen (0.06-0.52 and 0.41-0.68), so [INFERENCE] the ticket's ranges were over the two `high` Cells that the table's "turns" figures also cover.
- Counted merged Pulls with a fix-applier dispatch (a member rooted at `fix-` or of subagent type fleet-fix-applier): 384 of 385; without: ticket 3688 smol-high (2026-10-21). The ticket's "bar one `smol-high` Pull" reproduces.

## What the ticket's thirds can and cannot show (script §1.2, §2.2.1)

The thirds sort on the first implementer dispatch's turns, a figure measured after the draw. The Cell changes it:

| Cell | n | turns median | p25 | p75 | p90 | implementer $ mean | after $ mean |
|---|---|---|---|---|---|---|---|
| `slow-high` | 113 | 55.0 | 34.0 | 124.0 | 163.0 | 4.87 | 8.99 |
| `task-high` | 111 | 45.0 | 27.5 | 82.0 | 121.0 | 1.87 | 8.38 |
| `smol-high` | 53 | 86.0 | 48.0 | 119.0 | 154.2 | 1.42 | 9.91 |

The same-named thirds of two Cells are therefore not cut at the same turns: `slow-high` easy ends at 39 turns and hard starts at 103, `task-high` at 33 and 71. Compared by name, the Cells are compared across different tickets, and the record cannot test that directly: of 393 tickets in the window one has more than one Pull (a `task-high` Pull that is excluded and a `slow-high` one that is counted) and none has counted Pulls on two Cells, so no ticket is seen under both (§2.2.1).

What the record can say is whether the Pulls in each ticket third look alike on dispatch-time inputs across Cells (mean of the cross-fitted score of §3; higher is predicted dearer). By the draw the Cells hold the same tickets in distribution, so a sort that picked the same tickets on both Cells would give equal means. The means agree in the easy and mid thirds and differ by 0.16 in the hard one; agreement is what the sort would show if it picked the same tickets, but it does not show that it does:

| ticket-third (by turns, within Cell) | `slow-high` mean score (n) | `task-high` mean score (n) | `smol-high` mean score (n) |
|---|---|---|---|
| easy | 3.479 (37) | 3.455 (37) | 3.573 (17) |
| mid | 3.721 (37) | 3.725 (37) | 3.796 (17) |
| hard | 4.017 (39) | 4.176 (37) | 3.850 (19) |
| all | 3.744 (113) | 3.785 (111) | 3.744 (53) |

Spearman correlation of the first-implementer turns with the dispatch-time score, within Cell: `slow-high` 0.62, `task-high` 0.65, `smol-high` 0.33. Turns carry much more than the inputs do, and at a fixed dispatch-time difficulty the Cells differ in turns and in implementer $ (§2.2.1, last table).

What the same-named thirds show, as printed (`slow-high` - `task-high` first, then `slow-high` - `smol-high`):

| third | pair | n dearer / cheaper | $ dearer | $ cheaper | gap [range] | fail dearer | fail cheaper |
|---|---|---|---|---|---|---|---|
| easy | `slow-high` - `task-high` | 37 / 37 | 6.67 | 4.68 | +1.99 [1.02, 2.94] * | 2/37 | 2/37 |
| mid | `slow-high` - `task-high` | 37 / 37 | 10.82 | 10.07 | +0.75 [-1.61, 3.37] | 5/37 | 10/37 |
| hard | `slow-high` - `task-high` | 39 / 37 | 22.85 | 16.04 | +6.80 [4.56, 9.33] * | 13/39 | 17/37 |
| easy | `slow-high` - `smol-high` | 16 / 17 | 7.23 | 7.20 | +0.02 [-2.92, 3.08] | 2/16 | 5/17 |
| mid | `slow-high` - `smol-high` | 18 / 17 | 12.48 | 11.85 | +0.63 [-2.81, 4.42] | 4/18 | 13/17 |
| hard | `slow-high` - `smol-high` | 16 / 19 | 22.59 | 15.19 | +7.40 [3.67, 10.88] * | 7/16 | 17/19 |

The same Cells over the whole population, for reference (`raw` is the plain mean per Pull, `pooled` the Router's figure over strata):

| pair | n dearer / cheaper | raw $ dearer | raw $ cheaper | pooled $ dearer | pooled $ cheaper | pooled gap [range] | fail dearer | fail cheaper |
|---|---|---|---|---|---|---|---|---|
| `slow-high` - `task-high` | 113 / 111 | 13.87 | 10.25 | 13.67 | 10.24 | +3.43 [1.40, 5.39] * | 20/113 | 29/111 |
| `slow-high` - `smol-high` | 50 / 53 | 13.87 | 11.34 | 14.15 | 11.32 | +2.83 [-0.02, 6.03] | 13/50 | 35/53 |
| `task-high` - `smol-high` | 60 / 53 | 10.25 | 11.34 | 10.47 | 11.25 | -0.79 [-3.20, 1.66] | 19/60 | 35/53 |

- Read by name, `slow-high` costs more in every third (+1.99 [1.02, 2.94], +0.75 [-1.61, 3.37], +6.80 [4.56, 9.33]) and no third has the dearer Cell ahead. That reading assumes a third is one set of tickets on both Cells; the next section replaces it.

## Thirds of a difficulty score fitted on dispatch-time inputs only (script §2)

Method (§2 of the script's output states it in full): a ridge regression pooled over the three Cells (277 Pulls) on log(1+x) of `brief_chars`, `criteria`, `comments`, `age_days`, `paths`, `test_paths`, `xrefs`, `kind` and parent, with the Cell and K as unpenalised terms so the input coefficients are net of the Cell, and the penalty chosen by leave-one-out inside each training fold. A Pull's score is the inputs' part of the prediction from models that did not see it (5 folds x 20 repeats, averaged); thirds are the score's tertiles over all 277 Pulls, so a Pull's third does not depend on its Cell. The recorded inputs are the nine of the Router's `issueMetrics` columns; `named_paths`, `named_lines`, `dirs`, `sizing_pre`, `router_usd`, `assignment_prob` and `plugin_version` are blank on every Pull of the population, so they are not inputs.

Held-out quality of the score (cross-fitted), by target; the first row is the one used:

| target | penalties chosen (median, over 100 fits) | held-out Spearman with Spend | with after-impl Spend | AUC for a failed first review | Spearman, within `slow-high` / `task-high` / `smol-high`, Spend |
|---|---|---|---|---|---|
| log Spend | 30 | 0.62 | 0.59 | 0.62 | 0.68 / 0.60 / 0.60 |
| log after-implementer Spend | 30 | 0.60 | 0.58 | 0.61 | 0.65 / 0.59 / 0.60 |
| first review failed (0/1) | 1000 | 0.41 | 0.39 | 0.54 | 0.56 / 0.31 / 0.31 |

For scale, the same statistics for the first implementer dispatch's turns (known only after the dispatch), pooled over the Cells: Spearman with Spend 0.79, with after-impl Spend 0.70, AUC 0.75.

The score is a weaker sort than turns (held-out rho with Spend 0.62 against 0.79; AUC for a failed first review 0.62 against 0.75), as it should be of a sort made before the work.

Cut at the tertiles of the log-Spend score (3.579 and 3.894); Pulls per Cell per third, which the draw should make about even, and the mean first-implementer turns, Spend and fail share of each third over all Cells:

| third | `slow-high` | `task-high` | `smol-high` | mean first-impl turns (all Cells) | mean Spend (all Cells) | fail % (all Cells) |
|---|---|---|---|---|---|---|
| easy | 37 | 37 | 19 | 39.3 | 6.54 | 19 |
| mid | 39 | 34 | 19 | 74.0 | 12.16 | 34 |
| hard | 37 | 40 | 15 | 107.3 | 17.15 | 38 |

Spend per merged PR, dearer minus cheaper, inside each third (`compareCells` figures and `bootstrapDiffCI` ranges, strata as above; fail is false claims per claim, with the gap in points):

| third | pair | n dearer / cheaper | $ dearer | $ cheaper | $ gap [range] | fail dearer | fail cheaper | fail gap pts [range] |
|---|---|---|---|---|---|---|---|---|
| easy | `slow-high` - `task-high` | 37 / 37 | 6.22 | 6.87 | -0.64 [-2.16, 0.97] | 2/37 (5.9%) | 4/37 (11.6%) | -5.7 [-18.6, 5.9] |
| mid | `slow-high` - `task-high` | 39 / 34 | 14.66 | 9.42 | +5.24 [1.89, 8.53] * | 8/39 (21.1%) | 10/34 (29.4%) | -8.3 [-26.3, 10.7] |
| hard | `slow-high` - `task-high` | 37 / 40 | 20.21 | 14.41 | +5.80 [2.51, 9.16] * | 10/37 (26.6%) | 15/40 (36.9%) | -10.4 [-30.2, 10.4] |
| easy | `slow-high` - `smol-high` | 14 / 19 | 6.97 | 7.00 | -0.04 [-2.60, 2.46] | 2/14 (15.2%) | 12/19 (60.4%) | -45.3 [-65.9, -24.6] * |
| mid | `slow-high` - `smol-high` | 21 / 19 | 13.75 | 11.42 | +2.34 [-1.80, 6.65] | 6/21 (29.1%) | 13/19 (68.5%) | -39.4 [-65.3, -10.3] * |
| hard | `slow-high` - `smol-high` | 15 / 15 | 21.22 | 16.70 | +4.51 [-0.08, 9.69] | 5/15 (32.3%) | 10/15 (66.9%) | -34.6 [-65.4, -1.5] * |
| easy | `task-high` - `smol-high` | 18 / 19 | 5.21 | 7.68 | -2.47 [-5.06, 0.10] | 2/18 (12.5%) | 12/19 (71.5%) | -59.0 [-77.7, -38.9] * |
| mid | `task-high` - `smol-high` | 20 / 19 | 10.16 | 11.45 | -1.29 [-4.87, 2.25] | 7/20 (34.4%) | 13/19 (67.3%) | -32.9 [-59.5, -5.1] * |
| hard | `task-high` - `smol-high` | 22 / 15 | 15.46 | 16.41 | -0.95 [-3.92, 2.25] | 10/22 (46.6%) | 10/15 (68.9%) | -22.3 [-51.5, 7.8] |

Does the gap change with difficulty? (gap in the hard third) minus (gap in the easy third), plain mean Spend per Pull, 95% bootstrap range resampling Pulls within Cell, third and stratum:

| pair | gap easy | gap mid | gap hard | hard - easy [range] |
|---|---|---|---|---|
| `slow-high` - `task-high` | -0.48 | +5.41 | +6.27 | +6.75 [3.14, 10.66] * |
| `slow-high` - `smol-high` | -0.90 | +3.31 | +4.04 | +4.94 [0.87, 9.35] * |
| `task-high` - `smol-high` | -0.42 | -2.10 | -2.23 | -1.81 [-5.17, 1.67] |

At the same dispatch-time difficulty the Cells differ in turns and in where the $ goes (first-implementer turns, implementer $ and after-implementer $ per Pull, by score third):

| score third | `slow-high` turns (n) | `task-high` turns (n) | `smol-high` turns (n) | implementer $: slow / task / smol | after-implementer $: slow / task / smol |
|---|---|---|---|---|---|
| easy | 36.9 (37) | 31.1 (37) | 60.1 (19) | 1.35 / 0.73 / 1.00 | 4.81 / 5.91 / 6.06 |
| mid | 84.9 (39) | 51.5 (34) | 91.8 (19) | 5.13 / 1.48 / 0.84 | 9.71 / 7.95 / 10.70 |
| hard | 119.0 (37) | 94.2 (40) | 113.3 (15) | 8.12 / 3.25 / 2.70 | 12.41 / 11.01 / 13.80 |

Readings:

- **No third has `slow-high` ahead beyond noise, and the gap grows with difficulty.** Against `task-high`: easy -0.64 [-2.16, 0.97] (n 37 / 37), mid +5.24 [1.89, 8.53]*, hard +5.80 [2.51, 9.16]*; hard minus easy +6.75 [3.14, 10.66]*. Against `smol-high` the gap is -0.04 [-2.60, 2.46], +2.34 [-1.80, 6.65], +4.51 [-0.08, 9.69] (n 14-21 a side), every range including 0.
- **The easy third is a tie, not a win.** Its point estimate is negative on this fold seed and on one of six others, positive on the other five (§2.4: -0.43 to +1.01, every range includes 0). Other targets for the score (§2.3) give +1.04 and -0.01; the in-sample (leaky) score gives +0.37. The easy third's range is about 3 dollars wide, so a gap of up to about +1 is not excluded either.
- **Where the extra $ goes.** At the same dispatch-time difficulty `slow-high` spends 1.2-1.65x the turns of `task-high` in the first implementer dispatch and 1.8-3.5x the implementer $ (1.35 / 0.73, 5.13 / 1.48, 8.12 / 3.25); the after-implementer $ is within +/-$1.8 of `task-high`'s (4.81 / 5.91, 9.71 / 7.95, 12.41 / 11.01). The dearer Cell's cost is its own implementer line and it grows with difficulty.
- **Fail.** `slow-high` fails less in every third (-5.7, -8.3, -10.4 points) but no range excludes 0 (§2.2); pooled it is -7.2 points [-17.9, 3.3] on 20/113 against 29/111 (§4.1). `task-high`'s pooled fail rate is 7.2 points above `slow-high`'s, short of the 15-point quality-floor margin (`TRIP_POINTS`) and not distinguishable from 0.
- `smol-high` fails 60-69% in every third against `slow-high`'s 15-32% (ranges exclude 0 in all three), the Router's existing floor finding; against `task-high` the fail gap's range excludes 0 in the easy and mid thirds and includes it in the hard one (§2.2).

Other targets for the score, and the in-sample (not cross-fitted) score for contrast, `slow-high` - `task-high` per third (§2.3):

| score | third | n slow / task | $ slow | $ task | gap [range] | fail slow | fail task |
|---|---|---|---|---|---|---|---|
| log after-implementer Spend | easy | 38 / 36 | 7.37 | 6.33 | +1.04 [-0.63, 2.67] | 2/38 | 3/36 |
| log after-implementer Spend | mid | 40 / 33 | 14.08 | 9.49 | +4.60 [1.41, 7.71] * | 9/40 | 10/33 |
| log after-implementer Spend | hard | 35 / 42 | 19.90 | 14.38 | +5.51 [1.88, 9.08] * | 9/35 | 16/42 |
| first review failed (0/1) | easy | 44 / 33 | 8.28 | 8.29 | -0.01 [-1.95, 2.11] | 3/44 | 7/33 |
| first review failed (0/1) | mid | 33 / 38 | 14.74 | 9.82 | +4.92 [0.96, 8.90] * | 10/33 | 10/38 |
| first review failed (0/1) | hard | 36 / 40 | 19.90 | 12.51 | +7.38 [4.14, 10.70] * | 7/36 | 12/40 |
| log Spend, in-sample | easy | 37 / 38 | 6.87 | 6.50 | +0.37 [-1.34, 2.10] | 1/37 | 2/38 |
| log Spend, in-sample | mid | 39 / 33 | 13.68 | 9.55 | +4.13 [0.98, 7.36] * | 8/39 | 11/33 |
| log Spend, in-sample | hard | 37 / 40 | 20.73 | 14.59 | +6.14 [2.99, 9.33] * | 11/37 | 16/40 |

Halves of the log-Spend score instead of thirds:

| half | n slow / task | $ slow | $ task | gap [range] | fail slow | fail task |
|---|---|---|---|---|---|---|
| lower | 57 / 55 | 8.62 | 6.96 | +1.66 [-0.16, 3.50] | 5/57 | 6/55 |
| upper | 56 / 56 | 18.73 | 13.45 | +5.28 [2.38, 8.35] * | 15/56 | 23/56 |

Six other fold seeds for the log-Spend score, `slow-high` - `task-high` per third (§2.4):

| fold seed | easy gap [range] | mid gap [range] | hard gap [range] | hard - easy |
|---|---|---|---|---|
| 1 | +0.88 [-0.80, 2.76] | +5.61 [2.54, 9.03] * | +5.44 [2.27, 8.80] * | +4.08 |
| 2 | -0.43 [-1.93, 0.99] | +4.39 [0.97, 7.86] * | +5.65 [2.47, 9.23] * | +6.05 |
| 3 | +0.70 [-1.00, 2.51] | +3.44 [0.15, 6.85] * | +6.02 [2.91, 9.37] * | +5.50 |
| 4 | +0.08 [-1.59, 1.74] | +5.17 [1.97, 8.64] * | +5.37 [2.33, 8.68] * | +5.42 |
| 5 | +0.57 [-1.16, 2.35] | +4.29 [0.86, 7.55] * | +5.48 [2.52, 8.57] * | +5.67 |
| 6 | +1.01 [-0.72, 2.81] | +4.28 [0.92, 7.71] * | +6.14 [2.81, 9.61] * | +5.17 |

**What this does and does not show.** Under uniform draws the Cells' inputs are alike in distribution, so thirds of a function of the inputs hold alike tickets on both. That makes the comparison inside a third valid for the question "what does this Cell cost on tickets that look like this at dispatch". It is a weak sort (held-out rho 0.62 with Spend), so each third still mixes easy and hard tickets: [INFERENCE] that blurs a crossover rather than creating one, which makes this evidence that no crossover is large, not that none exists. The group search below is the other test.

## The Cells quantile by quantile (script §3)

Under a uniform draw each Cell's Spend distribution is the distribution of the same population of tickets under that Cell, so a quantile of one against the same quantile of the other is estimable without saying where a given ticket sits in either. Each Pull is weighted so both Cells carry the pair's stratum mix; ranges resample Pulls within Cell and stratum.

Total Spend per merged PR ($), `slow-high` (n 113) - `task-high` (n 111), 5 shared strata (§3):

| quantile | dearer | cheaper | gap [range] | ratio |
|---|---|---|---|---|
| p5 | 3.78 | 2.78 | +1.01 [0.34, 1.83] * | 1.36 |
| p10 | 4.27 | 3.28 | +0.99 [0.14, 1.75] * | 1.30 |
| p25 | 6.37 | 4.92 | +1.45 [-0.81, 2.87] | 1.29 |
| p50 | 10.14 | 8.89 | +1.25 [-2.62, 5.91] | 1.14 |
| p75 | 19.23 | 14.27 | +4.96 [2.34, 8.89] * | 1.35 |
| p90 | 26.16 | 18.05 | +8.10 [3.47, 12.79] * | 1.45 |
| p95 | 30.79 | 22.47 | +8.32 [3.15, 16.09] * | 1.37 |
| mean | 13.74 | 10.24 | +3.50 [1.47, 5.57] * | 1.34 |

`slow-high` (n 50) - `smol-high` (n 53), 3 shared strata:

| quantile | dearer | cheaper | gap [range] | ratio |
|---|---|---|---|---|
| p5 | 3.73 | 2.32 | +1.40 [-0.01, 3.70] | 1.60 |
| p10 | 5.17 | 3.19 | +1.97 [-0.15, 3.31] | 1.62 |
| p25 | 6.98 | 5.85 | +1.13 [-2.08, 3.19] | 1.19 |
| p50 | 11.57 | 11.25 | +0.33 [-3.99, 6.70] | 1.03 |
| p75 | 19.08 | 15.56 | +3.52 [-0.51, 9.78] | 1.23 |
| p90 | 26.04 | 20.29 | +5.76 [0.60, 12.92] * | 1.28 |
| p95 | 30.78 | 21.88 | +8.89 [-0.12, 22.78] | 1.41 |
| mean | 14.15 | 11.32 | +2.83 [-0.02, 5.88] | 1.25 |

`task-high` (n 60) - `smol-high` (n 53), 3 shared strata:

| quantile | dearer | cheaper | gap [range] | ratio |
|---|---|---|---|---|
| p5 | 2.34 | 2.30 | +0.04 [-1.23, 1.83] | 1.02 |
| p10 | 2.86 | 3.19 | -0.34 [-1.97, 1.00] | 0.89 |
| p25 | 4.31 | 5.84 | -1.53 [-4.37, 2.42] | 0.74 |
| p50 | 8.45 | 11.06 | -2.61 [-4.95, 1.83] | 0.76 |
| p75 | 14.58 | 15.46 | -0.88 [-5.37, 3.26] | 0.94 |
| p90 | 20.34 | 20.28 | +0.07 [-4.72, 5.28] | 1.00 |
| p95 | 24.26 | 21.84 | +2.42 [-5.38, 6.80] | 1.11 |
| mean | 10.47 | 11.24 | -0.77 [-3.25, 1.58] | 0.93 |

The same for the part that is not the implementer's own, `slow-high` - `task-high`:

| quantile | dearer | cheaper | gap [range] | ratio |
|---|---|---|---|---|
| p5 | 2.70 | 2.52 | +0.18 [-0.46, 0.94] | 1.07 |
| p10 | 3.18 | 2.95 | +0.23 [-0.74, 1.03] | 1.08 |
| p25 | 4.75 | 4.41 | +0.34 [-0.99, 1.44] | 1.08 |
| p50 | 7.33 | 7.95 | -0.62 [-2.27, 2.16] | 0.92 |
| p75 | 11.98 | 11.61 | +0.37 [-1.09, 2.12] | 1.03 |
| p90 | 15.87 | 14.15 | +1.72 [-2.29, 3.40] | 1.12 |
| p95 | 17.64 | 16.72 | +0.92 [-3.31, 5.64] | 1.05 |
| mean | 8.93 | 8.41 | +0.52 [-0.80, 1.91] | 1.06 |

And for the implementer's own:

| quantile | dearer | cheaper | gap [range] | ratio |
|---|---|---|---|---|
| p5 | 0.74 | 0.21 | +0.53 [0.38, 0.65] * | 3.47 |
| p10 | 0.85 | 0.23 | +0.62 [0.48, 0.71] * | 3.64 |
| p25 | 1.20 | 0.47 | +0.73 [0.41, 1.15] * | 2.55 |
| p50 | 2.30 | 1.08 | +1.23 [0.51, 3.05] * | 2.14 |
| p75 | 7.57 | 2.57 | +5.00 [3.12, 6.76] * | 2.95 |
| p90 | 10.51 | 4.11 | +6.40 [5.03, 9.06] * | 2.56 |
| p95 | 14.31 | 5.35 | +8.96 [3.59, 13.33] * | 2.67 |
| mean | 4.81 | 1.84 | +2.97 [2.05, 3.96] * | 2.62 |

That the two distributions are the same (stratified permutation of the Cell label; statistic: the sum over deciles 10-90 of the squared quantile gap; p is the share of 2000 permutations at least as large, add-one):

| pair | statistic | p |
|---|---|---|
| `slow-high` vs `task-high` | 155.0 | 0.001 |
| `slow-high` vs `smol-high` | 87.9 | 0.111 |
| `task-high` vs `smol-high` | 15.3 | 0.615 |

- `slow-high` - `task-high`: Spend is higher at every quantile (ratio 1.14-1.45); the range excludes 0 at p5, p10 and p75-p95 and includes it at p25 and p50 (n 113 / 111, 5 strata). The mean gap, +3.50 [1.47, 5.57], is the average of the quantile gaps. No quantile has the dearer Cell lower. The distributions differ (permutation p = 0.001).
- The gap is the implementer's own $: implementer Spend is higher at every quantile by +0.53 to +8.96 ($, all ranges exclude 0, ratio 2.1-3.6) and after-implementer Spend differs by -0.62 to +1.72 (no range excludes 0).
- `slow-high` - `smol-high` (n 50 / 53, 3 strata): positive at every quantile, +0.33 to +8.89; only p90's range excludes 0. `task-high` - `smol-high` (n 60 / 53): gaps -2.61 to +2.42, none excludes 0.

**What this licenses.** At random draws, "a Pull's Spend on `slow-high` is above `task-high`'s at the same quantile" is a statement about two marginal distributions: at p75-p95 `slow-high`'s Spend is 1.35-1.45x `task-high`'s. It holds without assuming a ticket keeps its rank.

**What it does not.** It does not say what the same ticket would have cost on the other Cell (that needs rank preservation, untestable here since no ticket was run on both), nor that the dearer Cell is cheaper for any set of tickets: a quantile is a point of a distribution and not a group of tickets, and the p90 Pull on one Cell need not be the p90 Pull on the other. It also cannot answer the ticket's second grouping, a group defined by the ticket; the thirds of the score (§2) and the group search (§4) do.

## Is there any group where the dearer Cell is ahead? (script §4)

Every recorded input split at its median and at terciles (seven numeric inputs), `kind` (four categories) and parent present, and every pair of those inputs (each side of a median split, each category), kept where both Cells have at least 20 merged Pulls (the Router's `MIN_N`, counted in the strata the two Cells share, as `enough` counts it in `ticket-router.mjs`). Two specifications that select the same Pulls are one group. The nulls permute the Cell label within strata and re-run the whole search: one with no Cell effect, and one in which the dearer Cell's pooled $ gap is taken off the real dearer Pulls and put on the permuted dearer ones (the effect is the same in every group; it acts on $ only), which is the null for "how many would favour the dearer Cell by chance". Each is 2000 permutations.

### `slow-high` against `task-high` (script §4.1)

Pool: 224 Pulls in 5 shared strata (113 slow-high, 111 task-high); pooled gap +3.43 $ per merged PR (13.67 vs 10.24), range [1.40, 5.39]; fail 20/113 vs 29/111, pooled fail gap -7.2 points [-17.9, 3.3]. A group's n is its Pulls in the strata where both Cells are in the group; its figures are over those strata.

Specifications generated 214; 12 dropped as the whole pool or the same Pulls as an earlier specification; 202 distinct groups; **114 examined** (>= 20 merged Pulls of each Cell).

| | observed | expected, no Cell effect (permuted labels) | expected, the pooled gap in every group (homogeneity) |
|---|---|---|---|
| groups examined | 114 | 114.4 (95th pct 119, max 123) | 114.3 (95th pct 119, max 123) |
| dearer ahead on $ (gap < 0) | **2** | 56.8 (95th pct 99, max 118) | 4.4 (95th pct 19, max 63) |
| p of at least the observed count | | 0.999 | 0.529 |
| dearer ahead with the whole range below 0 | 0 | | |
| dearer costlier with the whole range above 0 | 73 | | |
| cheaper Cell >= 15 fail points above the dearer's (the floor holds only with the dearer) | 20 | 7.7 (95th pct 31, max 80) | n/a: the shift acts on $ only, fail outcomes stay as drawn |
| p of at least the observed count | | 0.115 | |

Gap over the examined groups: $ -1.36 to +8.09 (median +3.68); fail gap -37.9 to +11.1 points (median -5.4); groups whose fail gap range excludes 0: 14 (dearer worse 0, dearer better 14).

The 8 groups with the smallest $ gap (most favourable to the dearer Cell):

| group | kind | n dearer / cheaper | $ dearer | $ cheaper | $ gap [range] | fail dearer | fail cheaper | fail gap pts [range] |
|---|---|---|---|---|---|---|---|---|
| brief_chars <= 3988 & kind=bug | pair | 21 / 25 | 5.63 | 6.98 | -1.36 [-3.17, 0.44] | 1/21 (4.4%) | 2/25 (8.1%) | -3.7 [-16.2, 8.8] |
| criteria <= 5 & kind=bug | pair | 25 / 31 | 6.63 | 7.34 | -0.71 [-2.31, 0.88] | 2/25 (6.9%) | 3/31 (8.0%) | -1.0 [-13.5, 11.7] |
| criteria <= 5 & test_paths > 1 | pair | 21 / 22 | 11.90 | 11.58 | +0.32 [-3.63, 4.26] | 2/21 (8.5%) | 8/22 (38.3%) | -29.9 [-53.8, -5.7] * |
| paths <= 7 & kind=bug | pair | 37 / 29 | 8.29 | 7.78 | +0.51 [-2.07, 3.21] | 5/37 (13.7%) | 3/29 (9.3%) | +4.4 [-8.2, 15.9] |
| criteria <= 5 & comments <= 1 | pair | 54 / 51 | 10.51 | 9.49 | +1.02 [-1.46, 3.53] | 6/54 (12.1%) | 15/51 (29.1%) | -17.1 [-30.4, -2.8] * |
| brief_chars <= 3988 & xrefs <= 2 | pair | 42 / 41 | 9.24 | 8.16 | +1.08 [-1.62, 3.67] | 5/42 (11.0%) | 5/41 (12.4%) | -1.3 [-15.2, 11.0] |
| brief_chars <= 3988 & comments <= 1 | pair | 48 / 47 | 10.43 | 9.20 | +1.23 [-1.46, 3.96] | 5/48 (10.2%) | 12/47 (25.6%) | -15.5 [-30.4, -0.3] * |
| test_paths > 1 | median | 30 / 37 | 13.18 | 11.93 | +1.25 [-1.82, 4.34] | 4/30 (12.5%) | 12/37 (32.5%) | -20.0 [-38.8, -1.2] * |

The 5 groups where the dearer Cell's fail rate is lowest against the cheaper's:

| group | kind | n dearer / cheaper | $ dearer | $ cheaper | $ gap [range] | fail dearer | fail cheaper | fail gap pts [range] |
|---|---|---|---|---|---|---|---|---|
| criteria <= 5 & xrefs > 2 | pair | 22 / 25 | 15.68 | 11.66 | +4.02 [0.08, 7.97] * | 2/22 (9.7%) | 12/25 (47.6%) | -37.9 [-59.4, -15.6] * |
| age_days > 0 & xrefs > 2 | pair | 25 / 31 | 16.98 | 13.26 | +3.72 [0.09, 7.28] * | 3/25 (11.3%) | 15/31 (47.4%) | -36.1 [-57.6, -14.4] * |
| comments <= 1 & xrefs > 2 | pair | 29 / 27 | 16.06 | 10.83 | +5.23 [1.63, 8.91] * | 4/29 (13.6%) | 12/27 (45.2%) | -31.6 [-52.0, -10.2] * |
| criteria <= 5 & test_paths > 1 | pair | 21 / 22 | 11.90 | 11.58 | +0.32 [-3.63, 4.26] | 2/21 (8.5%) | 8/22 (38.3%) | -29.9 [-53.8, -5.7] * |
| xrefs > 3.0 (upper tercile) | tercile | 31 / 29 | 17.84 | 12.38 | +5.46 [2.04, 9.14] * | 6/31 (18.9%) | 13/29 (43.4%) | -24.5 [-45.2, -2.8] * |

- **114 groups examined; 2 favour `slow-high` on $ (`brief_chars <= 3988 & kind=bug` -1.36 [-3.17, 0.44], `criteria <= 5 & kind=bug` -0.71 [-2.31, 0.88]); neither range excludes 0 and none lies wholly below 0.** The 112 others have `slow-high` costlier, 73 of them with the whole range above 0.
- **By chance**: if the dearer Cell's pooled gap held in every group, about 4.4 groups (95th percentile 19) would favour it on the point estimate, so 2 is as expected; if the Cells were equal about 57 would. [INFERENCE, arithmetic, not simulated] with a 95% range, about 2.5% of the 114 (about 3) would be wholly below 0 under no effect; 0 were.
- **Fail rate inside groups**: the gap is negative in most groups (median -5.4 points, range -37.9 to +11.1): 14 groups' ranges exclude 0, all with `slow-high` failing less, the largest in the `xrefs > 2` groups (e.g. `criteria <= 5 & xrefs > 2` -37.9 [-59.4, -15.6], n 22 / 25), where it still costs +4.02 [0.08, 7.97] more per merged PR. 20 groups have `task-high` at least 15 points above `slow-high`; a no-effect null expects 7.7 (95th percentile 31), p = 0.115, so that count is within chance.
- **Smallest-n caution**: a group of 20 Pulls a Cell cannot resolve the pooled gap itself (§6: MDE $7.29 against a gap of $3.62), so a group where the range includes 0 is not evidence the gap is absent there.

### `slow-high` against `smol-high`, and `task-high` against `smol-high` (script §4.2, §4.3)

Pool: 103 Pulls in 3 shared strata (50 slow-high, 53 smol-high); pooled gap +2.83 $ per merged PR (14.15 vs 11.32), range [-0.02, 6.03]; fail 13/50 vs 35/53, pooled fail gap -40.2 points [-56.0, -22.8]. A group's n is its Pulls in the strata where both Cells are in the group; its figures are over those strata.

| | observed | expected, no Cell effect (permuted labels) | expected, the pooled gap in every group (homogeneity) |
|---|---|---|---|
| groups examined | 27 | 28.3 (95th pct 31, max 33) | 28.3 (95th pct 32, max 33) |
| dearer ahead on $ (gap < 0) | **2** | 13.6 (95th pct 28, max 32) | 3.0 (95th pct 16, max 30) |
| p of at least the observed count | | 0.896 | 0.382 |
| dearer ahead with the whole range below 0 | 0 | | |
| dearer costlier with the whole range above 0 | 9 | | |
| cheaper Cell >= 15 fail points above the dearer's (the floor holds only with the dearer) | 27 | 3.9 (95th pct 16, max 30) | n/a: the shift acts on $ only, fail outcomes stay as drawn |
| p of at least the observed count | | 0.003 | |

Pool: 113 Pulls in 3 shared strata (60 task-high, 53 smol-high); pooled gap -0.79 $ per merged PR (10.47 vs 11.25), range [-3.20, 1.66]; fail 19/60 vs 35/53, pooled fail gap -34.4 points [-51.6, -17.1]. A group's n is its Pulls in the strata where both Cells are in the group; its figures are over those strata.

| | observed | expected, no Cell effect (permuted labels) | expected, the pooled gap in every group (homogeneity) |
|---|---|---|---|
| groups examined | 29 | 31.1 (95th pct 36, max 39) | 31.2 (95th pct 35, max 39) |
| dearer ahead on $ (gap < 0) | **28** | 15.8 (95th pct 29, max 38) | 21.2 (95th pct 32, max 37) |
| p of at least the observed count | | 0.097 | 0.266 |
| dearer ahead with the whole range below 0 | 6 | | |
| dearer costlier with the whole range above 0 | 0 | | |
| cheaper Cell >= 15 fail points above the dearer's (the floor holds only with the dearer) | 29 | 4.4 (95th pct 18, max 32) | n/a: the shift acts on $ only, fail outcomes stay as drawn |
| p of at least the observed count | | 0.003 | |

- `slow-high` - `smol-high`: 27 groups examined, 2 with `slow-high` ahead on $ (`paths > 7` -0.61 [-3.98, 3.06], `age_days > 0` -0.39 [-4.51, 3.61]); 3.0 expected if the pooled gap held in every group. In all 27 groups `smol-high` fails at least 15 points more (no-effect null 3.9 expected, p = 0.003): the quality floor is held only by `slow-high` against `smol-high` on this record, in every group.
- `task-high` - `smol-high`: `task-high` is ahead on $ in 28 of 29 groups (6 with the whole range below 0) and fails 22-62 points less in all 29. This is not a case of a dearer Cell paying: `task-high` is not dearer than `smol-high` in Spend (-0.79 [-3.20, 1.66] pooled), and it is the cheaper Cell that fails.
- Groups examined here are small (the n columns, 3 strata); the power limits of §6 apply with more force.

## Spend per merged PR by member kind (script §5)

Member kinds: `implementer` (subagent type matching `implementer`, or role implementer), `fix-applier` (root of the agent id begins `fix-`, or subagent type `fleet-fix-applier`, with every member nested under it: its refutation specialists), `review` (root `review-`, or a flat specialist of subagent type `fleet-review-*`, with members nested under it), `finisher`. No row is of another kind and the four sum to each Pull's Spend on all 385 counted merged Pulls (§5).

Rows of kind `other` over the 385 counted merged Pulls: 0 rows, $0.00. Sum of kinds equals each Pull's Spend on 385 of 385 Pulls.

Mean $ per merged PR by member kind, per Cell (the ticket's population; §5.1):

| group | Pulls | implementer | review | fix-applier | finisher | other | total $ | after-implementer $ | review + fix-applier + finisher share of total |
|---|---|---|---|---|---|---|---|---|---|
| `slow-high` | 113 | 4.87 | 3.35 | 5.57 | 0.07 | 0.00 | 13.87 | 8.99 | 65% |
| `task-high` | 111 | 1.87 | 3.19 | 5.11 | 0.07 | 0.00 | 10.25 | 8.38 | 82% |
| `smol-high` | 53 | 1.42 | 3.81 | 5.96 | 0.14 | 0.00 | 11.34 | 9.91 | 87% |

By first-review result (`falseClaims > 0` is a failed first review; §5.2):

| group | Pulls | implementer | review | fix-applier | finisher | other | total $ | after-implementer $ | review + fix-applier + finisher share of total |
|---|---|---|---|---|---|---|---|---|---|
| `slow-high` passed | 93 | 3.74 | 2.92 | 4.94 | 0.05 | 0.00 | 11.65 | 7.91 | 68% |
| `slow-high` failed | 20 | 10.13 | 5.37 | 8.52 | 0.15 | 0.00 | 24.17 | 14.03 | 58% |
| `task-high` passed | 82 | 1.34 | 2.68 | 4.50 | 0.06 | 0.00 | 8.58 | 7.24 | 84% |
| `task-high` failed | 29 | 3.38 | 4.66 | 6.83 | 0.11 | 0.00 | 14.97 | 11.60 | 77% |
| `smol-high` passed | 18 | 1.43 | 2.42 | 3.76 | 0.13 | 0.00 | 7.75 | 6.32 | 82% |
| `smol-high` failed | 35 | 1.42 | 4.53 | 7.09 | 0.15 | 0.00 | 13.19 | 11.77 | 89% |

The Cell gap by member kind (`bootstrapDiffCI` on each kind's $; turns are the kind's top-level members' `turns` summed per Pull; §5.5):

| pair | kind | $ dearer | $ cheaper | gap [range] | turns dearer | turns cheaper |
|---|---|---|---|---|---|---|
| `slow-high` - `task-high` | implementer | 4.87 | 1.87 | +3.00 [2.00, 3.90] * | 86.2 | 62.3 |
| `slow-high` - `task-high` | review | 3.35 | 3.19 | +0.16 [-0.40, 0.65] | 13.2 | 12.8 |
| `slow-high` - `task-high` | fix-applier | 5.57 | 5.11 | +0.46 [-0.51, 1.22] | 78.1 | 74.3 |
| `slow-high` - `task-high` | finisher | 0.07 | 0.07 | -0.01 [-0.04, 0.05] | 26.8 | 26.5 |
| `slow-high` - `task-high` | total | 13.87 | 10.25 | +3.62 [1.40, 5.39] * | - | - |
| `slow-high` - `smol-high` | implementer | 4.84 | 1.42 | +3.41 [2.12, 4.87] * | 84.2 | 127.8 |
| `slow-high` - `smol-high` | review | 3.57 | 3.81 | -0.24 [-1.03, 0.59] | 19.7 | 28.3 |
| `slow-high` - `smol-high` | fix-applier | 5.62 | 5.96 | -0.34 [-1.83, 1.32] | 81.3 | 85.7 |
| `slow-high` - `smol-high` | finisher | 0.13 | 0.14 | -0.01 [-0.11, 0.08] | 30.3 | 30.9 |
| `slow-high` - `smol-high` | total | 14.16 | 11.34 | +2.82 [-0.02, 6.03] | - | - |
| `task-high` - `smol-high` | implementer | 2.11 | 1.42 | +0.68 [-0.09, 1.52] | 65.7 | 127.8 |
| `task-high` - `smol-high` | review | 3.44 | 3.81 | -0.37 [-1.17, 0.50] | 19.5 | 28.3 |
| `task-high` - `smol-high` | fix-applier | 4.80 | 5.96 | -1.16 [-2.53, 0.22] | 73.1 | 85.7 |
| `task-high` - `smol-high` | finisher | 0.12 | 0.14 | -0.02 [-0.10, 0.05] | 29.4 | 30.9 |
| `task-high` - `smol-high` | total | 10.47 | 11.34 | -0.87 [-3.20, 1.66] | - | - |

`slow-high` - `task-high` inside passed and failed first reviews (§5.6):

| result | n slow / task | after $ slow | after $ task | gap [range] | review | fix-applier | finisher |
|---|---|---|---|---|---|---|---|
| passed | 93 / 82 | 7.91 | 7.24 | +0.67 [-0.80, 2.08] | +0.24 | +0.44 | -0.01 |
| failed | 20 / 29 | 14.03 | 11.60 | +2.44 [-0.62, 3.65] | +0.71 | +1.69 | +0.04 |

- **The implementer is the one line the Cell moves**: $4.87, 1.87, 1.42 per merged PR on `slow-high`, `task-high`, `smol-high` (35%, 18%, 13% of Spend). Review ($3.2-3.8), fix-applier ($5.1-6.0) and finisher ($0.07-0.14) are within $0.7, $0.9 and $0.07 of one another across the Cells, and the gaps between `slow-high` and `task-high` on them (+0.16, +0.46, -0.01) do not exclude 0. After-implementer Spend is $8.4-9.9 on every Cell.
- **The fix-applier is the largest kind on every Cell**: $5.57, $5.11 and $5.96 per merged PR on `slow-high`, `task-high` and `smol-high`, more than `slow-high`'s own implementer ($4.87). All 385 counted merged Pulls but one had a fix dispatch (§1).
- **A failed first review is expensive on every Cell, and on every kind**: after-implementer Spend is $14.03 against $7.91 (`slow-high`), $11.60 against $7.24 (`task-high`), $11.77 against $6.32 (`smol-high`); review +$2.5, +$2.0, +$2.1; fix-applier +$3.6, +$2.3, +$3.3. On `slow-high` the implementer's own $ is also higher on a failed Pull ($10.13 against $3.74), as it is on `task-high` ($3.38 against $1.34), but not on `smol-high` ($1.42 against $1.43): on the two dearer Cells a Pull that goes badly is long for the implementer as well.
- Inside passed Pulls and inside failed Pulls separately the after-implementer $ differs by +0.67 [-0.80, 2.08] and +2.44 [-0.62, 3.65] between `slow-high` and `task-high` (n 93 / 82, 20 / 29). Which Pulls fail depends on the Cell, so each side is a selected group; the figures place the money, they are not an effect.
- Counted merged Pulls to date (all Cells, run dates to 2026-11-20) give the same split (§5.3 and §5.4 of the script's output): `slow-high` 125 Pulls $13.94, `task-high` 177 Pulls $10.60 (its 55 rule-sized Pulls included), `slow-medium` 14 Pulls $13.27, `task-max` 13 Pulls $19.38 with implementer $9.63, `task-xhigh` 3 Pulls.

## Power of the input question at today's count (script §6)

router-inputs.md's finding on inputs ("none can be shown at 268 Pulls") is a statement about the minimum detectable effect (MDE): the smallest gap 80%-powered at 5% two-sided from the measured per-Pull sd and n on each side, `2.8016 * sqrt(sum sd^2 / n)`, and for an interaction (the gap on one side minus the gap on the other) the four groups' variances add. The last row below runs the same formula on the data of `24d29a4e`, router-inputs.md's commit, and reproduces its pooled MDE ($3.24), minutes (22.4) and fail points (16.3) to the printed digits, so the arithmetic is the same.

At 24d29a4e ticket-features.tsv had 268 rows, 268 dated <= 2026-10-31; today it has 394 rows, 285 dated <= 2026-10-31.

| pool | n slow / task | $ per Pull slow (sd) | task (sd) | gap | pooled-gap MDE $ | MDE as % of slow | MDE min | MDE fail pts | interactions estimable | interaction MDE $ (min to max) | min to max as % of the pooled gap | split-side gap MDE $ (min to max) |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| router-inputs' pool recast on today's data: Fit Pulls, newest generation, counted, run_date <= 2026-10-31 | 113 / 111 | 13.87 (9.91) | 10.25 (6.11) | +3.62 | 3.08 | 22% | 27.6 | 15.4 | 11 of 12 | 5.77 to 8.08 | 159% to 223% | 3.10 to 7.39 |
| all drawn Pulls to date: Fit Pulls, newest generation, counted, exploration_draw recorded | 125 / 122 | 13.94 (9.88) | 10.41 (6.08) | +3.53 | 2.92 | 21% | 27.3 | 14.8 | 11 of 12 | 5.46 to 7.81 | 155% to 222% | 2.94 to 7.18 |
| all Fit Pulls to date: newest generation, counted, including the Pulls the rule sized without a draw | 125 / 177 | 13.94 (9.88) | 10.60 (7.11) | +3.33 | 2.89 | 21% | 28.2 | 13.3 | 11 of 12 | 5.44 to 7.80 | 163% to 234% | 2.91 to 7.18 |
| router-inputs.md's data, 24d29a4e (268 features rows), through today's modules, recorded cuts only | 104 / 104 | 14.51 (10.06) | 10.28 (6.16) | +4.23 | 3.24 | 22% | 22.4 | 16.3 | 11 of 12 | 6.02 to 8.16 | 142% to 193% | 3.25 to 7.39 |

First pool: per-Pull $ variance 98.11 (slow-high) + 37.37 (task-high) = 135.48; pooled gap +3.62.

Pulls per Cell for a gap of 3.62 to be 80%-detectable at 5% in one group (n = 2.8016^2 * 135.48 / 13.10): 82. A group of the 20 Pulls per Cell the Router's MIN_N asks for has an MDE of 7.29.

Pulls per group for an interaction of the same size, as large as the gap to be reversed on one side of a split (n = 2 * 2.8016^2 * 135.48 / 13.10): 163; 326 Pulls per Cell for a median split, against 113 and 111 held.

Interactions on each recorded median-split cut in the first pool (hi side gap minus lo side gap, with the cut's MDE):

| input | cut | n | interaction $ (hi side gap - lo side gap) | MDE $ |
|---|---|---|---|---|
| brief_chars | > 3988 | 58/54/55/57 | +3.73 | 5.83 |
| criteria | > 5 | 42/40/71/71 | +2.94 | 6.54 |
| comments | > 1 | 29/35/84/76 | +0.46 | 6.41 |
| age_days | > 0 | 48/58/65/53 | -0.07 | 6.10 |
| paths | > 7 | 47/58/66/53 | +0.28 | 5.85 |
| test_paths | > 1 | 30/37/83/74 | -3.38 | 6.29 |
| xrefs | > 2 | 41/42/72/69 | +2.01 | 6.40 |
| kind | kind=bug | 50/49/63/62 | -2.48 | 5.77 |
| kind | kind=enhancement | 55/45/58/66 | +3.51 | 6.00 |
| kind | kind=(none) | 7/12/106/99 | -3.45 | 8.08 |
| parent | has parent | 6/14/107/97 | -0.71 | 7.72 |

- **Today's count has barely moved the limit.** From 104 / 104 to 113 / 111 Pulls a Cell the pooled-gap MDE goes from $3.24 to $3.08 and the smallest interaction MDE over the recorded cuts from $6.02 to $5.77 (router-inputs.md's larger ceiling of $16.03 is over 20 splits including its 10 free text-derived inputs, which are not recomputed here; [INFERENCE] the sides of those splits are smaller). Today's total Pulls with a draw (125 / 122) bring the pooled MDE to $2.92 and the interaction floor to $5.46.
- **The smallest detectable input effect on $ per merged PR is about $5.5-8.1, 1.6-2.2x the pooled gap of $3.3-3.6** whose reversal it would have to explain. An interaction as large as the gap needs about 163 Pulls in each of four groups (326 per Cell for a median split) against 113 / 111 held; a gap of that size within one group needs 82 per Cell against the 20 the Router's `MIN_N` asks for, whose MDE is $7.29.
- Measured interactions on the 11 estimable recorded cuts range -3.45 to +3.73, all inside the MDE, so they neither show an input effect nor exclude one of that size. The finding on inputs still reads as a power limit, not a null, at today's count.
- **The 55 rule-sized `task-high` Pulls** (third row) are not drawn; they are in the Fit's pool but not in a randomized comparison, and they move the pooled gap to +3.33 without changing the conclusion. Rows of `ticket-features.tsv` dated to 2026-10-31 grew from 268 at `24d29a4e` to 285 today, so [INFERENCE] rows were appended later for earlier run dates.

## What differs from "Known at charting"

- The table reproduces exactly. The two ranges differ by 0.01 at their ends (above); the ticket's ranges appear to cover the two `high` Cells that carry the turns figures.
- The ticket's thirds are Cell-relative; the comparison by name is not between the same tickets (§1.2, §2.2.1). Replaced by thirds of a dispatch-time score (§2) and by quantiles (§3); neither finds a group or a quantile where the dearer Cell is ahead.
- The ticket asks whether the dearer Cell is "needed to hold the quality floor". Against `task-high` no group's fail gap reaches the 15-point margin beyond chance (20 groups, 7.7 expected, p = 0.115) and the pooled gap is -7.2 [-17.9, 3.3]; against `smol-high` it does, in all 27 groups, which is the Router's existing under-floor finding on `smol-high` and not a difference that depends on the group.

## Caveats

- One repository and one period: the Cell is a uniform draw only to 2026-10-31 (K = 2 and 3), so the population is 277 Pulls, 113 / 111 on the pair that matters.
- `smol-high` merges two model generations (`claude-haiku-4-5`, 21 Pulls; `claude-haiku-5-5`, 32) as the ticket's table does; its comparisons are on the K = 3 strata.
- The group search runs 114 overlapping groups on one pair; the nulls (permutation within strata) keep the overlap, but the "expected" counts are of the search as defined here, and a different set of cuts has a different count.
- The score and the nulls are mine; the Cell figures are the Router's. A score from other inputs (the issue text, the paths named) could separate difficulty better; router-inputs.md found none that did on the free inputs.
- A ticket was run on two Cells once (3545, one Pull excluded), so no within-ticket comparison of Cells exists.
