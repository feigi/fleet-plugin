# Replay analysis (#4589)

Difference = `task-high` minus `slow-high`. Ranges are 95% percentile bootstrap ranges over tickets (2000 resamples, seed 1); `*` = range excludes 0. A range needs 3 pairs. Analyses follow PLAN.md, numbered as there.

## 0. Runs read

n = 10 replays kept, of 10 directories under runs/ (runs/_archive ignored); 5 tickets with both Cells (pairs use the first kept replay of each Cell); 0 (ticket, Cell) groups with a repeat; manifest has 70 entries.

Left out: none.

| ticket | order | stratum | cell | rep | outcome | impl $ (+nested) | turns | work | review $ | stand-ins $ | total $ | first-review fail |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| #3427 | 1 | slow-high | slow-high | 0 | pr | $3.58 | 65 | 1095 s | $1.18 | $1.31 | $6.07 | pass |
| #3427 | 1 | slow-high | task-high | 0 | pr | $1.56 | 65 | 2131 s | $1.55 | $1.56 | $4.67 | fail |
| #3886 | 2 | task-high | slow-high | 0 | pr | $2.18 | 45 | 1096 s | $2.76 | $2.67 | $7.62 | pass |
| #3886 | 2 | task-high | task-high | 0 | pr | $1.11 | 47 | 905 s | $2.28 | $3.19 | $6.58 | fail |
| #3608 | 3 | slow-high | slow-high | 0 | pr | $9.12 | 163 | 2101 s | $3.37 | $2.79 | $15.28 | fail |
| #3608 | 3 | slow-high | task-high | 0 | pr | $3.98 | 119 | 1813 s | $3.48 | $2.53 | $9.99 | fail |
| #3438 | 4 | task-high | slow-high | 0 | pr | $8.85 | 137 | 1640 s | $5.22 | $4.26 | $18.34 | pass |
| #3438 | 4 | task-high | task-high | 0 | pr | $2.93 | 84 | 1402 s | $4.41 | $2.86 | $10.19 | fail |
| #4002 | 5 | slow-high | slow-high | 0 | pr | $1.34 | 33 | 858 s | $0.95 | $1.98 | $4.27 | pass |
| #4002 | 5 | slow-high | task-high | 0 | pr | $0.80 | 43 | 2187 s | $0.85 | $1.33 | $2.98 | pass |

## 1. Paired differences: implementer Spend, turns, work seconds

n = 5 tickets with both Cells (any outcome: a bail or a block still has Spend, turns and work time).

| measure | n | mean task-high | mean slow-high | mean difference | 95% range |
| --- | --- | --- | --- | --- | --- |
| Implementer Spend, nested subagents included (as the original Pull is booked) | 5 | $2.08 | $5.02 | -$2.94 | [-4.83, -1.05] * |
| Implementer Spend, the member's own rows only | 5 | $2.08 | $5.02 | -$2.94 | [-4.83, -1.05] * |
| Implementer turns | 5 | 71.6 | 88.6 | -17.0 | [-40.2, 4.8] |
| Implementer work seconds | 5 | 1688 | 1358 | +330 | [-249, 957] |

## 2. Paired first-review outcome (`failsFloor`)

`failsFloor` = `minted_false_claim === "yes" || closed_own_ticket === "no"` (pull-attribution.mjs), from the Ruling the harness recorded. A replay with no PR has no first review; so does a PR whose Ruling is missing.

n = 5 pairs; 5 with a first review on both Cells; 0 with none on at least one Cell.

**Version 1: pairs with a first review on both Cells** (n = 5).

| task-high \ slow-high | fail | pass |
| --- | --- | --- |
| fail | 1 | 3 |
| pass | 0 | 1 |

n = 5. Fail on task-high only: 3; on slow-high only: 0; both: 1; neither: 1. Exact McNemar (two-sided) p = 0.2500. Fail rate task-high 80.0%, slow-high 20.0%; difference (task-high minus slow-high) +60.0 points [20.0, 100.0] * (paired bootstrap over tickets).

**Reported apart: pairs where a Cell has no first review** (n = 0).

None.

**Version 2: every pair, a replay with no first review counted as a fail** (n = 5).

| task-high \ slow-high | fail | pass |
| --- | --- | --- |
| fail | 1 | 3 |
| pass | 0 | 1 |

n = 5. Fail on task-high only: 3; on slow-high only: 0; both: 1; neither: 1. Exact McNemar (two-sided) p = 0.2500. Fail rate task-high 80.0%, slow-high 20.0%; difference (task-high minus slow-high) +60.0 points [20.0, 100.0] * (paired bootstrap over tickets).

## 3. Per-ticket effect

### 3a. Variance of the paired Spend difference against twice the repeat variance

Spend = implementer Spend with nested subagents. n = 5 pairs, 0 repeat groups (0 replays).

Repeats: n = 0, not computed.

### 3b. Does the paired Spend difference move with a ticket input?

n = 5 pairs; Spearman rank correlation of the paired implementer-Spend difference with each of the eight inputs; the permutation null is the largest |rho| over the eight inputs against 1000 shuffles of the difference (seed 1, add-one p).

| input | source field | n with value | rho with paired Spend difference | 95% range |
| --- | --- | --- | --- | --- |
| sizing | manifest `inputs.sizing_pre` (`sizing_src` is `rule` for every entry) | 0 | [not available] | - |
| paths | `inputs.paths` | 5 | -0.205 | [-1.000, 1.000] |
| brief_chars | `inputs.brief_chars` | 5 | -0.800 | [-1.000, -0.111] * |
| criteria | `inputs.criteria` | 5 | -0.564 | [-1.000, 1.000] |
| named_lines | `inputs.named_lines` | 0 | [not available] | - |
| original Cell (task-high = 1) | `original.cell` | 5 | -0.289 | [-1.000, 0.968] |
| path_n > 17.5 | `analysis/path-n.json` (research script of #4588) | 5 | -0.289 | [-1.000, 0.968] |
| brief_chars (flagged by research) | `inputs.brief_chars` | 5 | -0.800 | [-1.000, -0.111] * |

Largest: brief_chars, rho -0.800; permutation p = 0.6553 (largest |rho| over the inputs with a value).

`brief_chars` is listed twice because the plan lists it twice (a recorded input, and one earlier research flagged); both rows are the same column, and the largest-|rho| statistic is the same with or without the duplicate.

## 4. Replay against the original Pull, same Cell

Each ticket's original Pull ran on one of the two Cells (manifest `original.cell`); its replay on that same Cell is compared with it. This measures era plus sandbox, not a Cell. Original Spend = every implementer row booked to the Pull plus nested rows; replay Spend = implementer with nested subagents. Replay minus original.

n = 5 tickets whose replay on the original Cell is kept (2 originally task-high, 3 slow-high).

| comparison | n | mean original | mean replay | mean difference | 95% range |
| --- | --- | --- | --- | --- | --- |
| Implementer Spend, all | 5 | $3.32 | $3.62 | +$0.29 | [-0.14, 0.96] |
| Implementer Spend, original task-high | 2 | $1.89 | $2.02 | +$0.13 | [range not computed] |
| Implementer Spend, original slow-high | 3 | $4.28 | $4.68 | +$0.40 | [-0.25, 1.59] |

`failsFloor`, replay against original:

**Version 1: replays with a first review** (n = 5; 0 replay(s) with no first review reported apart).

| replay \ original | fail | pass |
| --- | --- | --- |
| fail | 2 | 1 |
| pass | 0 | 2 |

n = 5. Fail on replay only: 1; on original only: 0; both: 2; neither: 2. Exact McNemar (two-sided) p = 1.0000. Fail rate replay 60.0%, original 40.0%; difference (replay minus original) +20.0 points [0.0, 60.0] (paired bootstrap over tickets).

**Version 2: a replay with no first review counted as a fail** (n = 5).

| replay \ original | fail | pass |
| --- | --- | --- |
| fail | 2 | 1 |
| pass | 0 | 2 |

n = 5. Fail on replay only: 1; on original only: 0; both: 2; neither: 2. Exact McNemar (two-sided) p = 1.0000. Fail rate replay 60.0%, original 40.0%; difference (replay minus original) +20.0 points [0.0, 60.0] (paired bootstrap over tickets).

## 5. Cost and wall time per replay, by Cell and stage

n = 10 replays (5 task-high, 5 slow-high). Cost per stage: implement = the member's rows plus its own subagents; review = the review members; the three stand-in rows are the controller stand-ins, kept apart from the members.

| Cell | n | implementer $ | own subagents $ | review $ | stand-in implement $ | stand-in review $ | stand-in rule $ | total $ |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| task-high | 5 | $2.08 | $0.00 | $2.51 | $0.22 | $0.22 | $1.85 | $6.88 |
| slow-high | 5 | $5.02 | $0.00 | $2.70 | $0.22 | $0.21 | $2.18 | $10.32 |

Mean wall seconds per stage (stage files' `wallS`; a stage that did not run counts 0):

| Cell | n | prepare | claim | implement | review | rule | sum |
| --- | --- | --- | --- | --- | --- | --- | --- |
| task-high | 5 | 2 | 3 | 1693 | 1147 | 178 | 3023 |
| slow-high | 5 | 2 | 3 | 1364 | 1352 | 218 | 2938 |

## Pilot cost and projection

n = 10 replays kept. Spend per replay, mean [min, max]:

| Cell | n | implementer (+nested) | review | stand-ins | total |
| --- | --- | --- | --- | --- | --- |
| task-high | 5 | $2.08 [$0.80, $3.98] | $2.51 [$0.85, $4.41] | $2.29 [$1.33, $3.19] | $6.88 [$2.98, $10.19] |
| slow-high | 5 | $5.02 [$1.34, $9.12] | $2.70 [$0.95, $5.22] | $2.60 [$1.31, $4.26] | $10.32 [$4.27, $18.34] |
| both | 10 | $3.55 [$0.80, $9.12] | $2.60 [$0.85, $5.22] | $2.45 [$1.31, $4.26] | $8.60 [$2.98, $18.34] |

Projection for 90 further replays (`--project`), split evenly between the Cells (45 each) at each Cell's mean so far; wall time is the sum of the stage means, run one at a time and divided by 2 (`--concurrency`; parallel replays may run slower, unmeasured):

| Cell | n so far | replays x mean total $ | projected $ | projected wall |
| --- | --- | --- | --- | --- |
| task-high | 5 | 45 x $6.88 | $309.61 | 18.9 h |
| slow-high | 5 | 45 x $10.32 | $464.27 | 18.4 h |

Projected for 90 replays: $773.88 and 37.3 h (1.6 days) of wall time. Total Spend includes the review and the stand-ins.

