# The one-challenger trial rule: its error rates (issue #4577, map #4570)

Measured 2026-12-13 on the record of `origin/main` `b19469e8` (394 features rows, 2026-10-11 to 2026-11-20), the checkout `origin/research/cheap-first-calibration` `a05a58f6`. The Router's own modules and this repository's record. Every figure below is printed by `docs/research/trial-rule-replay-derive.mjs`; the tables are pasted from its stdout, the prose around them is hand-written.

Reproduce, from the repository root: `node docs/research/trial-rule-replay-derive.mjs --histories 2000 --jobs 13` (15 to 28 minutes on 13 cores for the grid, about 7 more for the designs section; `--section sanity|pools|onelook|grid|designs|floorbar` runs one part, `--W 38` one cadence of the grid, `--Wd 38,10` and `--Wf 38,10` the cadences of the designs and floor-bar sections; seeded, so the output does not depend on `--jobs`). 2000 histories per truth, share and cadence, not #4573's 500: the run is cheap enough, and a share near 10% is then +-1.3 points. Seeds `mulberry32(fnv(truth|s|W|history))`; the look scheme and the cap are not in the seed, so each history is simulated once and read under both look schemes and both caps (paired).

## Resolution

**A bare 95% interval re-read at every phase 0 is not safe for adopting, and for revoking it is safe but weak.** With no difference between the arms (T1) the rule adopts the challenger in 11% to 20% of histories (11% / 16% / 13% / 20% at s 1/2 and 1/3, C 40 and 100), where one look at 20 to 100 PRs per arm adopts in 4% to 6%; the rest is repeated looks, and C = 100 allows more of them. The same rule adopts `smol-high`, whose fail rate is 29 points above `task-high`'s, in 12% to 13% of histories (T3): the floor passes it at the first look (20 to 25 PRs per arm) in about 13% of draws, and the implementer-only route (A) then qualifies its $0.33 against $1.88 while its whole-PR Spend is only 4% higher; all but 1 of those points are route A. Revoking is the safer direction: on an equal arm the $ interval trips falsely in 4% to 8% of histories and the floor in 13% to 15%, but a trip ends only the trial. Its weakness is the other way: `slow-high`, whole-PR Spend 31% above `task-high`'s, is revoked by the $ interval in 56% to 63% of histories at C = 40 and 86% to 92% at C = 100, and refused at the cap (or floor-tripped, 1% to 2%) in the rest, and a cheaper implementer (T2, 24% off the implementer part, 4% off the PR) is adopted in 28% to 59%. Milestone looks (the first phase 0 at or past 20, 40, 60, 80, 100 PRs per arm) take 2 to 5 points off the false adoption (C = 100: 16% to 13%, 20% to 15%; C = 40: 11% to 9%, 13% to 11%) and 1 to 2 points off the $ false trip, for 1 to 6 points of power, and leave it at 9% to 15%, so they trim the peeking and do not remove it. C = 40 against C = 100 is a trade, not a fix: it takes the false adoption from 16% / 20% to 11% / 13% and the same step takes `slow-high`'s revocation from 86% / 92% to 56% / 63%, the cheaper implementer's adoption from 49% / 59% to 28% / 40% and the pays-back Cell's (T4b) from 55% / 65% to 31% / 38%. At 10 Pulls a week the false adoption is 17% to 30% (milestones 12% to 22%), at 90 it is 8% to 16% (7% to 14%).

## What was simulated

- **The rule**, as ruled: two arms, the incumbent (`task-high` in every truth) and one challenger taking share *s* of the Pulls by an independent draw per Pull; chain heads ignored. A look at every phase 0, none before each arm holds `MIN_N` = 20 merged PRs in the stretches the two arms share (`compareCells`' shared UTC-week stretches). At a look: **ADOPT** when the floor holds (`underFloor` false, `TRIP_POINTS` 15) and either (A) the 95% bootstrap interval of challenger minus incumbent implementer Spend per merged PR is wholly below 0 and the whole-PR interval is not wholly above 0, or (B) the whole-PR interval is wholly below 0. **REVOKE** when the whole-PR interval is wholly above 0 (by usd) or the floor trips (by floor; floor takes precedence when both hold, "also usd" below counts the overlap). **CAP**: no verdict by *C* merged PRs per arm (the thinner arm, in the shared stretches, at a look) is a refusal; the verdict at that look is read first. No `ADOPT_RATIO`. The intervals are `bootstrapDiffCI` (2000 resamples, seed 1, as the Router calls it); whole-PR Spend is the Pull's Spend, implementer Spend is the sum of its implementer member rows (the split of `router-cost-and-saving-derive.mjs` § 6, summing to the Pull's Spend on all 334 Pulls).
- **Looks**: *every phase 0*, run starts renewed from the 42 recorded run gaps (median 20.9 h, p90 57.5 h), Pulls spaced evenly at W a week (38 is the headline, 10 and 90 sensitivity), Pull *k* in stretch floor((k-1)/W), a look reading the Pulls dispatched before the run start (as #4573). *milestones*: the first phase 0 at or past 20, 40, 60, 80 and 100 merged per arm (one look can serve several milestones when the count jumps).
- **Truths**, each built from the record's own Pulls of the newest generation, resampled with replacement per arm; the incumbent is all 177 `task-high` Pulls:
  - T1 no difference: both arms `task-high`.
  - T2 cheaper implementer, same downstream: `task-high`'s Pulls, each with its implementer part multiplied by `smol-high`'s measured implementer ratio, downstream part and fail flag unchanged. The ratio is a choice: 0.759 over all 53 counted `smol-high` Pulls ($1.42 against $1.88, the figure `router-cost-and-saving.md` gives; two generations, `claude-haiku-4-5` $3.08 on 21 Pulls and `claude-haiku-5-5` $0.33 on 32) is T2; 0.178 over the newest generation alone, the one the Fit reads and T3 is made of, is T2n. T2 is the harder, and the ratio the cost note gives; T2n is the easy case.
  - T3 cheaper implementer, worse downstream: `smol-high`'s 32 Pulls (`claude-haiku-5-5`) against `task-high`. The rule should refuse it.
  - T4 dearer implementer, as on the record: `slow-high`'s 125 Pulls against `task-high`'s. On the record it does not pay back (whole-PR $13.94 against $10.60), so the rule should revoke or refuse it.
  - T4b dearer implementer that pays back, hypothetical: `slow-high`'s Pulls with the implementer part kept ($4.94) and the downstream part ($8.99) multiplied by 0.453, so that the mean whole-PR Spend is 15% under `task-high`'s; fail flags unchanged. Constructible, but it asks the dearer Cell to cut downstream Spend by 55%.
- **Harness check**: the one-look table of `cheap-first-calibration.md` § 4 re-run under the old rule (`ADOPT_RATIO` 0.75, shipped verdict order) with #4573's pools and seeds reproduces to the percent (first table below). The histories of #4573 were not re-run.

## Tables

### Pools and truths
Counted Pulls of each Cell's newest generation, every one merged. Implementer $ is the sum of the Pull's implementer member rows (the router-cost-and-saving derive's split); whole-PR $ is the Pull's Spend.
Pulls whose member rows sum to the Pull's Spend: task-high 177/177, slow-high 125/125, smol-high 32/32.
| pool | Pulls | whole-PR $ per PR | implementer $ per PR | downstream $ per PR | implementer share | failed first review |
|---|---|---|---|---|---|---|
| `task-high` (the incumbent) | 177 | 10.60 | 1.88 | 8.73 | 18% | 47 (27%) |
| `slow-high` | 125 | 13.94 | 4.94 | 8.99 | 35% | 22 (18%) |
| `smol-high` (`claude-haiku-5-5`) | 32 | 11.06 | 0.33 | 10.72 | 3% | 18 (56%) |

T2 construction: smol-high's implementer $ over task-high's. All its 53 counted merged Pulls (two generations): 1.42 / 1.88 = 0.759 (whole-PR $ 11.34). Newest generation alone (32 Pulls): 0.33 / 1.88 = 0.178. Each resampled task-high Pull keeps its downstream part and its fail flag; only its implementer part is multiplied by the ratio (T2 uses the first, T2n the second).
T4b construction: slow-high's implementer part kept; its downstream part (whole minus implementer) multiplied by k = (0.85 x 10.60 - 4.94) / 8.99 = 0.453; fail flags unchanged.

Truths, as the arms see them (challenger X against the incumbent `task-high`):
| truth | what it is | right answer | X whole-PR $ (ratio to incumbent) | X implementer $ (ratio) | X failed first review (incumbent) |
|---|---|---|---|---|---|
| T1 | no difference: both arms `task-high` | not adopt | 10.60 (1.00) | 1.88 (1.00) | 27% (27%) |
| T2 | cheaper implementer, same downstream: `task-high`'s Pulls, implementer part x0.759 (all-generation `smol-high` ratio) | adopt | 10.15 (0.96) | 1.42 (0.76) | 27% (27%) |
| T2n | as T2 with the implementer part x0.178 (newest-generation `smol-high` ratio) | adopt | 9.06 (0.85) | 0.33 (0.18) | 27% (27%) |
| T3 | cheaper implementer, worse downstream: `smol-high` (newest generation) against `task-high` | not adopt | 11.06 (1.04) | 0.33 (0.18) | 56% (27%) |
| T4 | dearer implementer, as on the record: `slow-high` against `task-high` | not adopt | 13.94 (1.31) | 4.94 (2.64) | 18% (27%) |
| T4b | dearer implementer that pays back (hypothetical): `slow-high`, downstream part x0.453, whole-PR Spend 15% under `task-high`'s | adopt | 9.01 (0.85) | 4.94 (2.64) | 18% (27%) |

Floor: 15 points. MIN_N 20. Run-start gaps (hours): 42 gaps, median 20.9, p90 57.5.

### Sanity check: #4573's one-look table, reproduced under the old rule
Old rule (ADOPT_RATIO 0.75, shipped verdict order), #4573's pools (`slow-high` as Baseline Cell, `task-high` in the stretches `slow-high` was drawn in, $ scaled to 0.65 for T1b), its seeds, 1000 draws per cell, one stretch. Published = the percentages printed in cheap-first-calibration.md § 4.
| truth | n per Cell | figure | under-floor | too-dear | not-reliably-cheaper | qualifies |
|---|---|---|---|---|---|---|
| T1b | 20 | published | 44% | 9% | 11% | 37% |
| T1b | 20 | reproduced (identical) | 44% | 9% | 11% | 37% |
| T1b | 100 | published | 16% | 3% | 0% | 81% |
| T1b | 100 | reproduced (identical) | 16% | 3% | 0% | 81% |
| T2 | 20 | published | 97% | 0% | 1% | 3% |
| T2 | 20 | reproduced (identical) | 97% | 0% | 1% | 3% |
| T3 | 20 | published | 15% | 76% | 7% | 3% |
| T3 | 20 | reproduced (identical) | 15% | 76% | 7% | 3% |
| T3 | 100 | published | 1% | 99% | 0% | 0% |
| T3 | 100 | reproduced (identical) | 1% | 99% | 0% | 0% |

All published figures reproduce to the percent.

### One look at n merged PRs per arm, new rule, no history
1000 draws per cell, one stretch, equal arms. This is a single look: what repeated looks add is the grid below.
| truth | n per arm | adopt | revoke by usd | revoke by floor | no verdict |
|---|---|---|---|---|---|
| T1 | 20 | 6% | 1% | 17% | 76% |
| T1 | 40 | 4% | 2% | 8% | 86% |
| T1 | 60 | 4% | 2% | 4% | 90% |
| T1 | 100 | 4% | 3% | 1% | 92% |
| T2 | 20 | 12% | 1% | 18% | 69% |
| T2 | 40 | 17% | 1% | 8% | 74% |
| T2 | 60 | 24% | 1% | 4% | 72% |
| T2 | 100 | 35% | 0% | 1% | 64% |
| T2n | 20 | 82% | 0% | 18% | 0% |
| T2n | 40 | 90% | 0% | 10% | 0% |
| T2n | 60 | 96% | 0% | 4% | 0% |
| T2n | 100 | 99% | 0% | 1% | 0% |
| T3 | 20 | 13% | 0% | 87% | 0% |
| T3 | 40 | 6% | 0% | 94% | 0% |
| T3 | 60 | 3% | 0% | 97% | 0% |
| T3 | 100 | 1% | 0% | 99% | 0% |
| T4 | 20 | 0% | 22% | 5% | 72% |
| T4 | 40 | 0% | 44% | 1% | 55% |
| T4 | 60 | 0% | 56% | 0% | 44% |
| T4 | 100 | 0% | 81% | 0% | 19% |
| T4b | 20 | 14% | 0% | 4% | 81% |
| T4b | 40 | 19% | 0% | 1% | 80% |
| T4b | 60 | 25% | 0% | 0% | 75% |
| T4b | 100 | 36% | 0% | 0% | 64% |

### Grid at 38 Pulls a week (2000 histories per truth x s, each read under both look schemes and both caps)

#### T1 no difference: both arms `task-high` (right answer: not adopt)
| s | C | looks | adopt (via implementer only, A / whole-PR, B) | revoke by usd | revoke by floor | refused at cap | median merged per arm at verdict (challenger / incumbent) | median looks / Pulls at verdict | failed first reviews above the incumbent's rate, before the verdict |
|---|---|---|---|---|---|---|---|---|---|
| 1/2 | 40 | every phase 0 | 11% (4% / 7%) | 4% | 14% | 72% | 43 / 43 | 5 / 89 | -0.1 of 43.4 challenger Pulls |
| 1/2 | 40 | milestones | 9% (3% / 6%) | 3% | 12% | 77% | 44 / 44 | 2 / 91 | -0.1 of 44.7 challenger Pulls |
| 1/2 | 100 | every phase 0 | 16% (6% / 10%) | 8% | 15% | 61% | 101 / 101 | 17 / 208 | -0.2 of 84.3 challenger Pulls |
| 1/2 | 100 | milestones | 13% (5% / 8%) | 6% | 12% | 69% | 103 / 103 | 5 / 211 | -0.2 of 90.9 challenger Pulls |
| 1/3 | 40 | every phase 0 | 13% (6% / 7%) | 4% | 13% | 70% | 41 / 77 | 6 / 119 | -0.1 of 38.2 challenger Pulls |
| 1/3 | 40 | milestones | 11% (4% / 6%) | 3% | 11% | 76% | 41 / 80 | 2 / 122 | -0.1 of 39.5 challenger Pulls |
| 1/3 | 100 | every phase 0 | 20% (10% / 11%) | 7% | 14% | 59% | 100 / 181 | 25 / 283 | -0.2 of 75.9 challenger Pulls |
| 1/3 | 100 | milestones | 15% (7% / 8%) | 5% | 11% | 69% | 100 / 191 | 5 / 293 | -0.2 of 83.2 challenger Pulls |

#### T2 cheaper implementer, same downstream: `task-high`'s Pulls, implementer part x0.759 (all-generation `smol-high` ratio) (right answer: adopt)
| s | C | looks | adopt (via implementer only, A / whole-PR, B) | revoke by usd | revoke by floor | refused at cap | median merged per arm at verdict (challenger / incumbent) | median looks / Pulls at verdict | failed first reviews above the incumbent's rate, before the verdict |
|---|---|---|---|---|---|---|---|---|---|
| 1/2 | 40 | every phase 0 | 28% (22% / 7%) | 2% | 15% | 54% | 41 / 42 | 4 / 86 | +0.0 of 40.6 challenger Pulls |
| 1/2 | 40 | milestones | 25% (18% / 7%) | 2% | 13% | 61% | 43 / 43 | 2 / 88 | +0.0 of 42.5 challenger Pulls |
| 1/2 | 100 | every phase 0 | 49% (41% / 8%) | 4% | 16% | 32% | 58 / 60 | 9 / 118 | +0.0 of 66.9 challenger Pulls |
| 1/2 | 100 | milestones | 44% (36% / 8%) | 3% | 14% | 40% | 85 / 87 | 4 / 172 | +0.0 of 75.5 challenger Pulls |
| 1/3 | 40 | every phase 0 | 40% (30% / 10%) | 2% | 14% | 44% | 38 / 67 | 4 / 104 | +0.0 of 34.1 challenger Pulls |
| 1/3 | 40 | milestones | 34% (24% / 9%) | 2% | 11% | 54% | 40 / 74 | 2 / 116 | +0.0 of 36.7 challenger Pulls |
| 1/3 | 100 | every phase 0 | 59% (48% / 11%) | 4% | 15% | 23% | 38 / 78 | 6 / 116 | -0.0 of 53.7 challenger Pulls |
| 1/3 | 100 | milestones | 55% (44% / 11%) | 2% | 11% | 32% | 61 / 127 | 3 / 190 | -0.0 of 64.2 challenger Pulls |

#### T2n as T2 with the implementer part x0.178 (newest-generation `smol-high` ratio) (right answer: adopt)
| s | C | looks | adopt (via implementer only, A / whole-PR, B) | revoke by usd | revoke by floor | refused at cap | median merged per arm at verdict (challenger / incumbent) | median looks / Pulls at verdict | failed first reviews above the incumbent's rate, before the verdict |
|---|---|---|---|---|---|---|---|---|---|
| 1/2 | 40 | every phase 0 | 89% (74% / 16%) | 0% | 10% | 0% | 25 / 25 | 1 / 51 | -0.0 of 27.8 challenger Pulls |
| 1/2 | 40 | milestones | 89% (74% / 16%) | 0% | 10% | 0% | 25 / 25 | 1 / 51 | -0.0 of 27.8 challenger Pulls |
| 1/2 | 100 | every phase 0 | 89% (74% / 16%) | 0% | 10% | 0% | 25 / 25 | 1 / 51 | -0.0 of 27.8 challenger Pulls |
| 1/2 | 100 | milestones | 89% (74% / 16%) | 0% | 10% | 0% | 25 / 25 | 1 / 51 | -0.0 of 27.8 challenger Pulls |
| 1/3 | 40 | every phase 0 | 90% (69% / 21%) | 0% | 10% | 0% | 22 / 45 | 1 / 68 | +0.0 of 23.5 challenger Pulls |
| 1/3 | 40 | milestones | 90% (69% / 21%) | 0% | 10% | 0% | 22 / 45 | 1 / 68 | +0.0 of 23.5 challenger Pulls |
| 1/3 | 100 | every phase 0 | 90% (69% / 21%) | 0% | 10% | 0% | 22 / 45 | 1 / 68 | +0.0 of 23.5 challenger Pulls |
| 1/3 | 100 | milestones | 90% (69% / 21%) | 0% | 10% | 0% | 22 / 45 | 1 / 68 | +0.0 of 23.5 challenger Pulls |

#### T3 cheaper implementer, worse downstream: `smol-high` (newest generation) against `task-high` (right answer: not adopt)
| s | C | looks | adopt (via implementer only, A / whole-PR, B) | revoke by usd | revoke by floor | refused at cap | median merged per arm at verdict (challenger / incumbent) | median looks / Pulls at verdict | failed first reviews above the incumbent's rate, before the verdict |
|---|---|---|---|---|---|---|---|---|---|
| 1/2 | 40 | every phase 0 | 13% (12% / 1%) | 0% | 87% | 0% | 25 / 25 | 1 / 51 | +8.3 of 27.8 challenger Pulls |
| 1/2 | 40 | milestones | 13% (12% / 1%) | 0% | 87% | 0% | 25 / 25 | 1 / 51 | +8.3 of 27.8 challenger Pulls |
| 1/2 | 100 | every phase 0 | 13% (12% / 1%) | 0% | 87% | 0% | 25 / 25 | 1 / 51 | +8.3 of 27.8 challenger Pulls |
| 1/2 | 100 | milestones | 13% (12% / 1%) | 0% | 87% | 0% | 25 / 25 | 1 / 51 | +8.3 of 27.8 challenger Pulls |
| 1/3 | 40 | every phase 0 | 12% (11% / 1%) | 0% | 88% | 0% | 22 / 45 | 1 / 68 | +7.1 of 23.5 challenger Pulls |
| 1/3 | 40 | milestones | 12% (11% / 1%) | 0% | 88% | 0% | 22 / 45 | 1 / 68 | +7.1 of 23.5 challenger Pulls |
| 1/3 | 100 | every phase 0 | 12% (11% / 1%) | 0% | 88% | 0% | 22 / 45 | 1 / 68 | +7.1 of 23.5 challenger Pulls |
| 1/3 | 100 | milestones | 12% (11% / 1%) | 0% | 88% | 0% | 22 / 45 | 1 / 68 | +7.1 of 23.5 challenger Pulls |

#### T4 dearer implementer, as on the record: `slow-high` against `task-high` (right answer: not adopt)
| s | C | looks | adopt (via implementer only, A / whole-PR, B) | revoke by usd | revoke by floor | refused at cap | median merged per arm at verdict (challenger / incumbent) | median looks / Pulls at verdict | failed first reviews above the incumbent's rate, before the verdict |
|---|---|---|---|---|---|---|---|---|---|
| 1/2 | 40 | every phase 0 | 0% (0% / 0%) | 56% | 2% | 42% | 40 / 40 | 3 / 83 | -3.5 of 39.1 challenger Pulls |
| 1/2 | 40 | milestones | 0% (0% / 0%) | 54% | 2% | 45% | 42 / 42 | 2 / 87 | -3.7 of 41.4 challenger Pulls |
| 1/2 | 100 | every phase 0 | 0% (0% / 0%) | 86% | 2% | 11% | 44 / 44 | 4 / 88 | -4.9 of 54.9 challenger Pulls |
| 1/2 | 100 | milestones | 0% (0% / 0%) | 85% | 2% | 13% | 56 / 57 | 2 / 109 | -5.5 of 61.9 challenger Pulls |
| 1/3 | 40 | every phase 0 | 0% (0% / 0%) | 63% | 1% | 35% | 34 / 66 | 3 / 100 | -3.0 of 33.5 challenger Pulls |
| 1/3 | 40 | milestones | 0% (0% / 0%) | 59% | 1% | 40% | 40 / 74 | 2 / 115 | -3.3 of 36.4 challenger Pulls |
| 1/3 | 100 | every phase 0 | 0% (0% / 0%) | 92% | 1% | 6% | 34 / 70 | 4 / 103 | -4.0 of 44.2 challenger Pulls |
| 1/3 | 100 | milestones | 0% (0% / 0%) | 91% | 1% | 8% | 43 / 89 | 2 / 134 | -4.7 of 51.9 challenger Pulls |

#### T4b dearer implementer that pays back (hypothetical): `slow-high`, downstream part x0.453, whole-PR Spend 15% under `task-high`'s (right answer: adopt)
| s | C | looks | adopt (via implementer only, A / whole-PR, B) | revoke by usd | revoke by floor | refused at cap | median merged per arm at verdict (challenger / incumbent) | median looks / Pulls at verdict | failed first reviews above the incumbent's rate, before the verdict |
|---|---|---|---|---|---|---|---|---|---|
| 1/2 | 40 | every phase 0 | 31% (0% / 31%) | 0% | 2% | 67% | 43 / 43 | 5 / 89 | -4.0 of 43.3 challenger Pulls |
| 1/2 | 40 | milestones | 27% (0% / 27%) | 0% | 2% | 71% | 44 / 44 | 2 / 90 | -4.2 of 44.9 challenger Pulls |
| 1/2 | 100 | every phase 0 | 55% (0% / 55%) | 0% | 2% | 42% | 90 / 90 | 13 / 180 | -7.0 of 77.0 challenger Pulls |
| 1/2 | 100 | milestones | 50% (0% / 50%) | 0% | 2% | 48% | 100 / 101 | 4 / 205 | -7.7 of 84.3 challenger Pulls |
| 1/3 | 40 | every phase 0 | 38% (0% / 38%) | 0% | 2% | 60% | 40 / 75 | 6 / 117 | -3.3 of 37.4 challenger Pulls |
| 1/3 | 40 | milestones | 33% (0% / 33%) | 0% | 2% | 66% | 41 / 80 | 2 / 122 | -3.5 of 39.2 challenger Pulls |
| 1/3 | 100 | every phase 0 | 65% (0% / 65%) | 0% | 2% | 33% | 61 / 121 | 14 / 182 | -5.7 of 64.6 challenger Pulls |
| 1/3 | 100 | milestones | 60% (0% / 60%) | 0% | 2% | 38% | 82 / 161 | 4 / 249 | -6.4 of 72.5 challenger Pulls |

#### Truth 1 (no difference), the false-adopt and false-trip rates (percent of histories; the right outcome is anything but adopt, and a trip costs only the trial)
| s | C | looks | false adopt | of which via implementer only (A) | via whole-PR (B) | false trip, usd | false trip, floor | of which also usd | refused at cap |
|---|---|---|---|---|---|---|---|---|---|
| 1/2 | 40 | every phase 0 | 10.5% | 3.8% | 6.8% | 3.7% | 14.1% | 1.3% | 71.7% |
| 1/2 | 40 | milestones | 8.5% | 2.9% | 5.6% | 2.6% | 11.8% | 1.4% | 77.0% |
| 1/2 | 100 | every phase 0 | 16.1% | 6.2% | 9.9% | 7.8% | 14.8% | 1.3% | 61.4% |
| 1/2 | 100 | milestones | 12.7% | 4.5% | 8.1% | 5.8% | 12.4% | 1.5% | 69.2% |
| 1/3 | 40 | every phase 0 | 13.4% | 6.2% | 7.2% | 4.1% | 12.9% | 1.1% | 69.6% |
| 1/3 | 40 | milestones | 10.7% | 4.3% | 6.3% | 2.6% | 10.7% | 1.3% | 76.0% |
| 1/3 | 100 | every phase 0 | 20.2% | 9.6% | 10.5% | 7.1% | 13.6% | 1.1% | 59.2% |
| 1/3 | 100 | milestones | 15.2% | 6.8% | 8.5% | 5.0% | 10.9% | 1.3% | 69.0% |

Monte Carlo error: 2000 histories, so a share near 50% is +-2.2 points, near 10% +-1.3, near 3% +-0.7.

### The same truth-1 table at 10 and at 90 Pulls a week

At 10 Pulls a week:

| s | C | looks | false adopt | of which via implementer only (A) | via whole-PR (B) | false trip, usd | false trip, floor | of which also usd | refused at cap |
|---|---|---|---|---|---|---|---|---|---|
| 1/2 | 40 | every phase 0 | 16.6% | 6.8% | 9.8% | 7.0% | 21.3% | 3.5% | 55.0% |
| 1/2 | 40 | milestones | 12.0% | 4.0% | 8.1% | 5.0% | 17.2% | 3.8% | 65.9% |
| 1/2 | 100 | every phase 0 | 22.7% | 9.6% | 13.1% | 11.8% | 22.7% | 3.5% | 42.9% |
| 1/2 | 100 | milestones | 16.7% | 5.6% | 11.1% | 8.6% | 17.8% | 3.8% | 57.0% |
| 1/3 | 40 | every phase 0 | 21.8% | 10.0% | 11.8% | 7.6% | 17.1% | 2.7% | 53.5% |
| 1/3 | 40 | milestones | 15.4% | 6.4% | 9.0% | 5.3% | 13.4% | 2.6% | 65.9% |
| 1/3 | 100 | every phase 0 | 29.5% | 13.7% | 15.8% | 12.3% | 18.1% | 2.8% | 40.1% |
| 1/3 | 100 | milestones | 21.6% | 8.9% | 12.7% | 9.4% | 13.7% | 2.6% | 55.4% |

At 90 Pulls a week:

| s | C | looks | false adopt | of which via implementer only (A) | via whole-PR (B) | false trip, usd | false trip, floor | of which also usd | refused at cap |
|---|---|---|---|---|---|---|---|---|---|
| 1/2 | 40 | every phase 0 | 8.3% | 2.6% | 5.7% | 2.9% | 11.0% | 1.3% | 77.8% |
| 1/2 | 40 | milestones | 7.4% | 2.5% | 4.9% | 2.8% | 9.8% | 1.4% | 80.0% |
| 1/2 | 100 | every phase 0 | 13.0% | 4.9% | 8.1% | 5.1% | 12.2% | 1.4% | 69.7% |
| 1/2 | 100 | milestones | 11.3% | 4.2% | 7.1% | 5.0% | 10.3% | 1.5% | 73.5% |
| 1/3 | 40 | every phase 0 | 11.6% | 5.1% | 6.5% | 3.3% | 11.1% | 1.6% | 74.1% |
| 1/3 | 40 | milestones | 9.7% | 4.0% | 5.8% | 2.6% | 10.0% | 1.6% | 77.7% |
| 1/3 | 100 | every phase 0 | 16.3% | 7.1% | 9.1% | 5.3% | 11.7% | 1.8% | 66.8% |
| 1/3 | 100 | milestones | 13.6% | 5.7% | 8.0% | 4.3% | 10.3% | 1.8% | 71.8% |

## Caveats

- **The resampled world is the record's own sampling noise.** Its pools are 177, 125 and 32 Pulls, 47, 22 and 18 of them failed. `smol-high`'s is 32 Pulls from one generation; T3's floor behaviour at 20 to 25 per arm is a property of those 32. [INFERENCE] A Cell whose fail-rate gap or $ spread differs from these moves every figure above.
- **T2's ratio and T4b are constructions.** T2 scales only the implementer part, so its fail flags and downstream Spend are the incumbent's by assumption; a real cheaper implementer that changes downstream Spend is T3, or between. T4b cuts the downstream part by 55% and leaves the fail flags alone, which is not internally consistent (a failed Pull costs more downstream); it shows what the rule does with a Cell that pays back, not that one exists. On the record no dearer implementer pays in any difficulty third (`router-cost-and-saving.md`).
- **One challenger, independent draws.** The record's allocations were burn-in draws over three Cells; here each Pull goes to the challenger with probability *s*, with no Exploration Pulls, no second candidate and no stratum tree. A history ends at its verdict: nothing after an adoption or a revocation is simulated.
- **"Merged per arm" is the thinner arm's merged PRs in the shared stretches**, the same count the looks, the milestones and the cap read; at s = 1/3 that is the challenger. Every Pull in the pools is merged, so it is also the thinner arm's Pull count in those stretches.
- **Rulings and costs are final and instant**, as in #4573: a look sees every Ruling and every booked $ of the Pulls before it. The Router's intervals use seed 1 at every look, which this does too; consecutive looks therefore read highly correlated intervals.
- **Cadence.** 38 Pulls a week is #4573's rate, not a prediction; the 10 and 90 tables bracket it. Stretches are calendar weeks at W Pulls a week, no plugin-version cuts.
- **The sanity check is the one-look table, not a history.** It shows the pools, `compareCells`, the bootstrap and the seeds agree with #4573; the history engine is new here and agrees with its one-look cousin in the first look (T3's 13% adoption at the first look of the grid against 13% at 20 per arm in the one-look table), not otherwise checked against a published figure.
- **A trip is not a harm, an adoption of a worse Cell is.** The truth-1 table calls anything but an adoption right; a false trip costs the rest of the trial's draws, not a Cell. The failed-first-review column counts the challenger's failed first reviews before the verdict above the incumbent's rate (27% of `task-high`'s Pulls); it is about 0 where the Cells have the same rate and +7 to +8 on `smol-high` (T3) at 38 a week (+6 to +10 across the three cadences), nearly all of it at its first look.
- **Sampling error**: 2000 histories per cell, so a share near 50% is +-2.2 points, near 10% +-1.3, near 3% +-0.7. Medians are exact order statistics of the 2000.

## Follow-up: two single-adoption designs (D1, D2)

Same harness, same tests, same 2000 histories as the grid (the draws are the same: a history is one seed, here run on to 100 merged per arm and read at its milestone looks). Only when a test may fire changes. **D1, single look**: no look before C merged per arm; at the first phase 0 at or past C, one look: adopt if the ADOPT test passes, else revoke if the REVOKE test passes, else refuse. **D2, revoke early, adopt once**: REVOKE is checked at the first phase 0 at or past each of 20, 40, 60 and 80 merged per arm (those below C); ADOPT only at C; at C: adopt, else revoke, else refuse. ADOPT and REVOKE are exclusive at one look, so "adopt else revoke" is the one decision the earlier tables used. C in 40, 60, 100; s in 1/2, 1/3; truths T1, T2 (x0.759), T2n, T3, T4, T4b; 38 and 10 Pulls a week. Run: `node docs/research/trial-rule-replay-derive.mjs --section designs` (`--Wd 38,10`; about 7 minutes on 13 cores).

**Which design and which C.** At 38 a week, T1 false adoption and T3 adoption both at or under 5% holds only at s = 1/2, C = 60 and C = 100, under either design (T1 4.7% / 5.0% under D1, 4.5% / 4.7% under D2; T3 2.7% / 0.8% under D1, 1.4% / 0.1% under D2); at C = 40 T1 is 5.1% to 5.3% and T3 4.7% to 6.2%, and at s = 1/3 T1 is 5.1% to 6.5% at every C, so neither passes. At 10 a week nothing passes: T1 false adoption is 6.2% to 9.6% (best: s = 1/2, C = 100, D2 6.2%, D1 6.9%). T1 at 5.0% is on the line, +-0.9 points of sampling error. Among the passing cells s = 1/2, C = 100 keeps the most: T2 adopted in 37.6% (D1) or 34.0% (D2), T4b in 39.0% or 38.5%, T4 revoked in 82.6% or 86.7% (C = 60: 26.4% / 24.6%, 27.9% / 27.7%, 63.5% / 70.0%). Between the two designs at that cell, D1 keeps 3.6 more points of T2 adoption and 0.5 of T4b, D2 revokes `slow-high` 4.1 points more and is far cheaper when the challenger is bad: the T3 failed first reviews above the incumbent's rate before the verdict are +33.0 of 110.8 challenger Pulls under D1 (it waits for 107 per arm) and +9.6 of 32.1 under D2 (revoked at a median 27 per arm by the floor at the first look); D2's price is false trips on an equal arm, 18.3% against 3.3% (T1, usd + floor). The best of the grid against the stated bar is therefore **s = 1/2, C = 100**, D2 if failed first reviews and revoking weigh more than 4 points of T2 adoption, D1 if adopting a cheaper Cell and not ending equal trials weigh more. Even there a Cell is adopted at most 39% of the time when it is 15% cheaper in whole-PR Spend (T4b) and 38% when its implementer is 24% cheaper (T2); only an implementer cheaper by 82% (T2n) is adopted reliably (99.4% D1, 86.9% D2; the rest of D2's are floor trips at its early revoke looks, 13%).

D1 is not cadence-independent in these histories: the stretch structure and the draws at the look differ (T1 adopt 5.0% at 38 a week, 6.9% at 10, s = 1/2, C = 100, D1), so its figures differ between the two cadences.

### Summary at 38 Pulls a week: the figures the choice turns on (percent of histories)
T4 revoked = revoke by usd + by floor. Meets: T1 adopt and T3 adopt both at or under 5%.
| s | C | design | T1 adopt | T3 adopt | meets | T2 adopt | T2n adopt | T4b adopt | T4 revoked | T4 refused | T1 trip (usd + floor) |
|---|---|---|---|---|---|---|---|---|---|---|---|
| 1/2 | 40 | D1 | 5.3% | 6.2% | no | 20.8% | 95.0% | 22.8% | 50.3% | 49.7% | 6.6% |
| 1/2 | 40 | D2 | 5.1% | 4.7% | no | 19.7% | 87.8% | 22.7% | 55.2% | 44.8% | 14.5% |
| 1/2 | 60 | D1 | 4.7% | 2.7% | yes | 26.4% | 97.2% | 27.9% | 63.5% | 36.5% | 4.8% |
| 1/2 | 60 | D2 | 4.5% | 1.4% | yes | 24.6% | 87.3% | 27.7% | 70.0% | 30.0% | 16.2% |
| 1/2 | 100 | D1 | 5.0% | 0.8% | yes | 37.6% | 99.4% | 39.0% | 82.6% | 17.4% | 3.3% |
| 1/2 | 100 | D2 | 4.7% | 0.1% | yes | 34.0% | 86.9% | 38.5% | 86.7% | 13.3% | 18.3% |
| 1/3 | 40 | D1 | 6.5% | 5.2% | no | 27.3% | 95.9% | 27.3% | 55.5% | 44.5% | 6.2% |
| 1/3 | 40 | D2 | 6.4% | 3.8% | no | 26.3% | 88.9% | 27.1% | 59.8% | 40.2% | 13.4% |
| 1/3 | 60 | D1 | 6.4% | 2.2% | no | 33.4% | 98.2% | 35.2% | 72.4% | 27.6% | 4.1% |
| 1/3 | 60 | D2 | 6.3% | 0.8% | no | 31.3% | 88.5% | 34.9% | 76.6% | 23.4% | 14.5% |
| 1/3 | 100 | D1 | 5.5% | 0.7% | no | 46.2% | 99.5% | 48.2% | 89.6% | 10.4% | 2.6% |
| 1/3 | 100 | D2 | 5.1% | 0.2% | no | 42.5% | 88.3% | 47.6% | 92.0% | 8.0% | 15.9% |

Monte Carlo error: 2000 histories, so a share near 50% is +-2.2 points, near 10% +-1.3, near 3% +-0.7.

### Summary at 10 Pulls a week: the figures the choice turns on (percent of histories)
T4 revoked = revoke by usd + by floor. Meets: T1 adopt and T3 adopt both at or under 5%.
| s | C | design | T1 adopt | T3 adopt | meets | T2 adopt | T2n adopt | T4b adopt | T4 revoked | T4 refused | T1 trip (usd + floor) |
|---|---|---|---|---|---|---|---|---|---|---|---|
| 1/2 | 40 | D1 | 7.8% | 7.3% | no | 27.2% | 93.3% | 27.2% | 55.5% | 44.5% | 10.4% |
| 1/2 | 40 | D2 | 7.5% | 4.8% | no | 26.0% | 81.8% | 26.9% | 59.8% | 40.2% | 22.2% |
| 1/2 | 60 | D1 | 7.4% | 4.3% | no | 31.9% | 97.1% | 33.5% | 69.1% | 30.9% | 7.6% |
| 1/2 | 60 | D2 | 7.0% | 2.0% | no | 29.1% | 81.4% | 33.1% | 74.6% | 25.4% | 24.1% |
| 1/2 | 100 | D1 | 6.9% | 1.6% | no | 42.2% | 99.0% | 44.2% | 86.4% | 13.6% | 5.7% |
| 1/2 | 100 | D2 | 6.2% | 0.4% | no | 37.5% | 81.2% | 43.3% | 90.6% | 9.3% | 26.5% |
| 1/3 | 40 | D1 | 9.6% | 6.2% | no | 33.1% | 94.5% | 31.0% | 63.0% | 37.0% | 9.3% |
| 1/3 | 40 | D2 | 9.4% | 4.2% | no | 31.4% | 85.5% | 30.9% | 67.5% | 32.5% | 18.8% |
| 1/3 | 60 | D1 | 9.3% | 2.8% | no | 40.3% | 97.0% | 39.1% | 76.8% | 23.2% | 6.2% |
| 1/3 | 60 | D2 | 9.0% | 1.5% | no | 37.5% | 84.7% | 38.7% | 81.7% | 18.4% | 20.5% |
| 1/3 | 100 | D1 | 8.2% | 1.3% | no | 52.1% | 99.5% | 52.6% | 91.2% | 8.8% | 4.5% |
| 1/3 | 100 | D2 | 7.8% | 0.4% | no | 46.9% | 84.4% | 51.7% | 94.0% | 6.0% | 23.3% |

Monte Carlo error: 2000 histories, so a share near 50% is +-2.2 points, near 10% +-1.3, near 3% +-0.7.

### Designs D1 and D2 at 38 Pulls a week (2000 histories per truth x s, the same histories as the grid)

#### T1 no difference: both arms `task-high` (right answer: not adopt)
| s | C | design | adopt (via implementer only, A / whole-PR, B) | revoke by usd | revoke by floor | refused at cap | median merged per arm at verdict (challenger / incumbent) | median Pulls at verdict | failed first reviews above the incumbent's rate, before the verdict |
|---|---|---|---|---|---|---|---|---|---|
| 1/2 | 40 | D1 | 5% (1% / 4%) | 2% | 5% | 88% | 46 / 46 | 94 | -0.1 of 48.6 challenger Pulls |
| 1/2 | 40 | D2 | 5% (1% / 4%) | 3% | 12% | 80% | 45 / 45 | 92 | -0.1 of 46.0 challenger Pulls |
| 1/2 | 60 | D1 | 5% (1% / 3%) | 3% | 2% | 91% | 66 / 67 | 135 | -0.0 of 69.4 challenger Pulls |
| 1/2 | 60 | D2 | 5% (1% / 3%) | 4% | 12% | 79% | 64 / 65 | 132 | -0.1 of 63.6 challenger Pulls |
| 1/2 | 100 | D1 | 5% (2% / 3%) | 3% | 1% | 92% | 107 / 107 | 218 | -0.1 of 110.8 challenger Pulls |
| 1/2 | 100 | D2 | 5% (2% / 3%) | 6% | 12% | 77% | 104 / 104 | 214 | -0.1 of 98.3 challenger Pulls |
| 1/3 | 40 | D1 | 7% (3% / 4%) | 2% | 5% | 87% | 42 / 85 | 128 | -0.1 of 43.4 challenger Pulls |
| 1/3 | 40 | D2 | 6% (3% / 4%) | 3% | 11% | 80% | 41 / 82 | 125 | -0.1 of 41.1 challenger Pulls |
| 1/3 | 60 | D1 | 6% (2% / 4%) | 2% | 2% | 90% | 62 / 125 | 188 | -0.1 of 63.2 challenger Pulls |
| 1/3 | 60 | D2 | 6% (2% / 4%) | 4% | 11% | 79% | 61 / 122 | 184 | -0.2 of 58.3 challenger Pulls |
| 1/3 | 100 | D1 | 6% (2% / 3%) | 2% | 0% | 92% | 102 / 205 | 309 | -0.1 of 103.3 challenger Pulls |
| 1/3 | 100 | D2 | 5% (2% / 3%) | 5% | 11% | 79% | 101 / 199 | 302 | -0.1 of 92.4 challenger Pulls |

#### T2 cheaper implementer, same downstream: `task-high`'s Pulls, implementer part x0.759 (all-generation `smol-high` ratio) (right answer: adopt)
| s | C | design | adopt (via implementer only, A / whole-PR, B) | revoke by usd | revoke by floor | refused at cap | median merged per arm at verdict (challenger / incumbent) | median Pulls at verdict | failed first reviews above the incumbent's rate, before the verdict |
|---|---|---|---|---|---|---|---|---|---|
| 1/2 | 40 | D1 | 21% (15% / 5%) | 1% | 5% | 73% | 45 / 46 | 92 | +0.0 of 48.4 challenger Pulls |
| 1/2 | 40 | D2 | 20% (14% / 5%) | 2% | 13% | 65% | 44 / 44 | 91 | +0.0 of 45.5 challenger Pulls |
| 1/2 | 60 | D1 | 26% (20% / 6%) | 1% | 3% | 70% | 66 / 67 | 135 | +0.1 of 69.2 challenger Pulls |
| 1/2 | 60 | D2 | 25% (19% / 6%) | 2% | 14% | 60% | 64 / 65 | 132 | +0.0 of 63.3 challenger Pulls |
| 1/2 | 100 | D1 | 38% (30% / 8%) | 1% | 1% | 61% | 107 / 108 | 218 | +0.0 of 110.4 challenger Pulls |
| 1/2 | 100 | D2 | 34% (27% / 7%) | 3% | 14% | 50% | 105 / 105 | 215 | -0.0 of 98.0 challenger Pulls |
| 1/3 | 40 | D1 | 27% (20% / 8%) | 1% | 4% | 67% | 42 / 86 | 128 | +0.0 of 43.4 challenger Pulls |
| 1/3 | 40 | D2 | 26% (19% / 7%) | 2% | 11% | 61% | 41 / 83 | 126 | +0.0 of 41.3 challenger Pulls |
| 1/3 | 60 | D1 | 33% (25% / 9%) | 1% | 2% | 64% | 62 / 126 | 189 | +0.0 of 63.4 challenger Pulls |
| 1/3 | 60 | D2 | 31% (23% / 9%) | 2% | 11% | 56% | 61 / 122 | 185 | -0.0 of 58.8 challenger Pulls |
| 1/3 | 100 | D1 | 46% (37% / 10%) | 1% | 1% | 52% | 102 / 206 | 309 | +0.1 of 103.5 challenger Pulls |
| 1/3 | 100 | D2 | 43% (33% / 9%) | 2% | 11% | 44% | 101 / 200 | 303 | +0.0 of 93.5 challenger Pulls |

#### T2n as T2 with the implementer part x0.178 (newest-generation `smol-high` ratio) (right answer: adopt)
| s | C | design | adopt (via implementer only, A / whole-PR, B) | revoke by usd | revoke by floor | refused at cap | median merged per arm at verdict (challenger / incumbent) | median Pulls at verdict | failed first reviews above the incumbent's rate, before the verdict |
|---|---|---|---|---|---|---|---|---|---|
| 1/2 | 40 | D1 | 95% (71% / 24%) | 0% | 5% | 0% | 46 / 46 | 93 | -0.0 of 48.6 challenger Pulls |
| 1/2 | 40 | D2 | 88% (65% / 23%) | 0% | 12% | 0% | 45 / 45 | 91 | -0.0 of 46.2 challenger Pulls |
| 1/2 | 60 | D1 | 97% (66% / 31%) | 0% | 3% | 0% | 67 / 67 | 135 | +0.0 of 69.5 challenger Pulls |
| 1/2 | 60 | D2 | 87% (58% / 30%) | 0% | 12% | 0% | 65 / 65 | 133 | +0.0 of 64.6 challenger Pulls |
| 1/2 | 100 | D1 | 99% (54% / 45%) | 0% | 1% | 0% | 107 / 107 | 218 | +0.0 of 110.8 challenger Pulls |
| 1/2 | 100 | D2 | 87% (46% / 41%) | 0% | 13% | 0% | 105 / 105 | 215 | +0.1 of 100.7 challenger Pulls |
| 1/3 | 40 | D1 | 96% (64% / 32%) | 0% | 4% | 0% | 42 / 85 | 128 | -0.0 of 43.4 challenger Pulls |
| 1/3 | 40 | D2 | 89% (58% / 31%) | 0% | 11% | 0% | 41 / 83 | 126 | -0.0 of 41.4 challenger Pulls |
| 1/3 | 60 | D1 | 98% (58% / 40%) | 0% | 2% | 0% | 62 / 126 | 188 | -0.0 of 63.4 challenger Pulls |
| 1/3 | 60 | D2 | 89% (51% / 38%) | 0% | 11% | 0% | 61 / 122 | 184 | -0.0 of 59.1 challenger Pulls |
| 1/3 | 100 | D1 | 100% (43% / 56%) | 0% | 1% | 0% | 102 / 204 | 308 | +0.1 of 103.4 challenger Pulls |
| 1/3 | 100 | D2 | 88% (37% / 52%) | 0% | 12% | 0% | 101 / 200 | 303 | +0.1 of 94.6 challenger Pulls |

#### T3 cheaper implementer, worse downstream: `smol-high` (newest generation) against `task-high` (right answer: not adopt)
| s | C | design | adopt (via implementer only, A / whole-PR, B) | revoke by usd | revoke by floor | refused at cap | median merged per arm at verdict (challenger / incumbent) | median Pulls at verdict | failed first reviews above the incumbent's rate, before the verdict |
|---|---|---|---|---|---|---|---|---|---|
| 1/2 | 40 | D1 | 6% (6% / 0%) | 0% | 94% | 0% | 46 / 46 | 93 | +14.5 of 48.7 challenger Pulls |
| 1/2 | 40 | D2 | 5% (4% / 0%) | 0% | 95% | 0% | 27 / 27 | 53 | +9.2 of 30.7 challenger Pulls |
| 1/2 | 60 | D1 | 3% (3% / 0%) | 0% | 97% | 0% | 66 / 66 | 134 | +20.6 of 69.0 challenger Pulls |
| 1/2 | 60 | D2 | 1% (1% / 0%) | 0% | 99% | 0% | 27 / 27 | 53 | +9.5 of 31.7 challenger Pulls |
| 1/2 | 100 | D1 | 1% (1% / 0%) | 0% | 99% | 0% | 107 / 108 | 218 | +33.0 of 110.8 challenger Pulls |
| 1/2 | 100 | D2 | 0% (0% / 0%) | 0% | 100% | 0% | 27 / 27 | 53 | +9.6 of 32.1 challenger Pulls |
| 1/3 | 40 | D1 | 5% (5% / 1%) | 0% | 95% | 0% | 42 / 85 | 128 | +13.0 of 43.4 challenger Pulls |
| 1/3 | 40 | D2 | 4% (3% / 0%) | 0% | 96% | 0% | 22 / 48 | 71 | +7.8 of 26.0 challenger Pulls |
| 1/3 | 60 | D1 | 2% (2% / 1%) | 0% | 98% | 0% | 62 / 126 | 189 | +19.0 of 63.5 challenger Pulls |
| 1/3 | 60 | D2 | 1% (1% / 0%) | 0% | 99% | 0% | 22 / 48 | 71 | +8.1 of 26.7 challenger Pulls |
| 1/3 | 100 | D1 | 1% (0% / 0%) | 0% | 99% | 0% | 101 / 205 | 309 | +31.0 of 103.4 challenger Pulls |
| 1/3 | 100 | D2 | 0% (0% / 0%) | 0% | 100% | 0% | 22 / 48 | 71 | +8.1 of 27.0 challenger Pulls |

#### T4 dearer implementer, as on the record: `slow-high` against `task-high` (right answer: not adopt)
| s | C | design | adopt (via implementer only, A / whole-PR, B) | revoke by usd | revoke by floor | refused at cap | median merged per arm at verdict (challenger / incumbent) | median Pulls at verdict | failed first reviews above the incumbent's rate, before the verdict |
|---|---|---|---|---|---|---|---|---|---|
| 1/2 | 40 | D1 | 0% (0% / 0%) | 50% | 0% | 50% | 46 / 46 | 93 | -4.3 of 48.5 challenger Pulls |
| 1/2 | 40 | D2 | 0% (0% / 0%) | 54% | 2% | 45% | 42 / 42 | 87 | -3.7 of 41.5 challenger Pulls |
| 1/2 | 60 | D1 | 0% (0% / 0%) | 63% | 0% | 37% | 67 / 67 | 135 | -6.1 of 69.4 challenger Pulls |
| 1/2 | 60 | D2 | 0% (0% / 0%) | 68% | 2% | 30% | 56 / 57 | 109 | -4.5 of 51.1 challenger Pulls |
| 1/2 | 100 | D1 | 0% (0% / 0%) | 83% | 0% | 17% | 107 / 108 | 218 | -9.8 of 110.6 challenger Pulls |
| 1/2 | 100 | D2 | 0% (0% / 0%) | 85% | 2% | 13% | 56 / 57 | 109 | -5.5 of 62.0 challenger Pulls |
| 1/3 | 40 | D1 | 0% (0% / 0%) | 56% | 0% | 44% | 42 / 86 | 128 | -3.9 of 43.5 challenger Pulls |
| 1/3 | 40 | D2 | 0% (0% / 0%) | 59% | 1% | 40% | 40 / 74 | 115 | -3.3 of 36.4 challenger Pulls |
| 1/3 | 60 | D1 | 0% (0% / 0%) | 72% | 0% | 28% | 61 / 125 | 189 | -5.8 of 63.1 challenger Pulls |
| 1/3 | 60 | D2 | 0% (0% / 0%) | 76% | 1% | 23% | 43 / 89 | 134 | -4.0 of 44.4 challenger Pulls |
| 1/3 | 100 | D1 | 0% (0% / 0%) | 90% | 0% | 10% | 102 / 204 | 308 | -9.4 of 103.4 challenger Pulls |
| 1/3 | 100 | D2 | 0% (0% / 0%) | 91% | 1% | 8% | 43 / 90 | 134 | -4.7 of 52.0 challenger Pulls |

#### T4b dearer implementer that pays back (hypothetical): `slow-high`, downstream part x0.453, whole-PR Spend 15% under `task-high`'s (right answer: adopt)
| s | C | design | adopt (via implementer only, A / whole-PR, B) | revoke by usd | revoke by floor | refused at cap | median merged per arm at verdict (challenger / incumbent) | median Pulls at verdict | failed first reviews above the incumbent's rate, before the verdict |
|---|---|---|---|---|---|---|---|---|---|
| 1/2 | 40 | D1 | 23% (0% / 23%) | 0% | 0% | 77% | 45 / 46 | 93 | -4.5 of 48.6 challenger Pulls |
| 1/2 | 40 | D2 | 23% (0% / 23%) | 0% | 2% | 75% | 45 / 46 | 93 | -4.4 of 48.1 challenger Pulls |
| 1/2 | 60 | D1 | 28% (0% / 28%) | 0% | 0% | 72% | 66 / 66 | 135 | -6.3 of 69.4 challenger Pulls |
| 1/2 | 60 | D2 | 28% (0% / 28%) | 0% | 2% | 70% | 66 / 66 | 135 | -6.2 of 68.4 challenger Pulls |
| 1/2 | 100 | D1 | 39% (0% / 39%) | 0% | 0% | 61% | 107 / 107 | 218 | -10.0 of 110.6 challenger Pulls |
| 1/2 | 100 | D2 | 38% (0% / 38%) | 0% | 2% | 59% | 107 / 107 | 217 | -9.8 of 108.7 challenger Pulls |
| 1/3 | 40 | D1 | 27% (0% / 27%) | 0% | 0% | 73% | 42 / 86 | 128 | -3.9 of 43.4 challenger Pulls |
| 1/3 | 40 | D2 | 27% (0% / 27%) | 0% | 2% | 71% | 41 / 85 | 128 | -3.8 of 43.0 challenger Pulls |
| 1/3 | 60 | D1 | 35% (0% / 35%) | 0% | 0% | 65% | 62 / 126 | 188 | -5.7 of 63.4 challenger Pulls |
| 1/3 | 60 | D2 | 35% (0% / 35%) | 0% | 2% | 63% | 62 / 125 | 188 | -5.6 of 62.6 challenger Pulls |
| 1/3 | 100 | D1 | 48% (0% / 48%) | 0% | 0% | 52% | 102 / 206 | 309 | -9.3 of 103.5 challenger Pulls |
| 1/3 | 100 | D2 | 48% (0% / 48%) | 0% | 2% | 51% | 102 / 206 | 309 | -9.1 of 102.1 challenger Pulls |

### Designs D1 and D2 at 10 Pulls a week (2000 histories per truth x s, the same histories as the grid)

#### T1 no difference: both arms `task-high` (right answer: not adopt)
| s | C | design | adopt (via implementer only, A / whole-PR, B) | revoke by usd | revoke by floor | refused at cap | median merged per arm at verdict (challenger / incumbent) | median Pulls at verdict | failed first reviews above the incumbent's rate, before the verdict |
|---|---|---|---|---|---|---|---|---|---|
| 1/2 | 40 | D1 | 8% (2% / 6%) | 4% | 7% | 82% | 43 / 43 | 88 | +0.1 of 45.2 challenger Pulls |
| 1/2 | 40 | D2 | 8% (2% / 6%) | 5% | 17% | 70% | 42 / 41 | 87 | +0.1 of 41.3 challenger Pulls |
| 1/2 | 60 | D1 | 7% (2% / 5%) | 4% | 3% | 85% | 63 / 63 | 130 | -0.0 of 66.1 challenger Pulls |
| 1/2 | 60 | D2 | 7% (2% / 5%) | 7% | 18% | 69% | 62 / 61 | 128 | +0.0 of 57.6 challenger Pulls |
| 1/2 | 100 | D1 | 7% (2% / 5%) | 5% | 1% | 87% | 104 / 103 | 213 | +0.0 of 107.2 challenger Pulls |
| 1/2 | 100 | D2 | 6% (2% / 4%) | 9% | 18% | 67% | 101 / 101 | 208 | +0.0 of 88.5 challenger Pulls |
| 1/3 | 40 | D1 | 10% (4% / 6%) | 4% | 5% | 81% | 40 / 79 | 122 | -0.0 of 40.9 challenger Pulls |
| 1/3 | 40 | D2 | 9% (3% / 6%) | 5% | 13% | 72% | 40 / 76 | 118 | -0.0 of 37.9 challenger Pulls |
| 1/3 | 60 | D1 | 9% (3% / 6%) | 4% | 2% | 84% | 60 / 118 | 183 | +0.0 of 60.9 challenger Pulls |
| 1/3 | 60 | D2 | 9% (3% / 6%) | 7% | 14% | 71% | 60 / 114 | 177 | +0.0 of 54.2 challenger Pulls |
| 1/3 | 100 | D1 | 8% (3% / 6%) | 4% | 1% | 87% | 100 / 195 | 302 | +0.1 of 100.8 challenger Pulls |
| 1/3 | 100 | D2 | 8% (3% / 5%) | 10% | 14% | 69% | 100 / 187 | 293 | +0.1 of 85.6 challenger Pulls |

#### T2 cheaper implementer, same downstream: `task-high`'s Pulls, implementer part x0.759 (all-generation `smol-high` ratio) (right answer: adopt)
| s | C | design | adopt (via implementer only, A / whole-PR, B) | revoke by usd | revoke by floor | refused at cap | median merged per arm at verdict (challenger / incumbent) | median Pulls at verdict | failed first reviews above the incumbent's rate, before the verdict |
|---|---|---|---|---|---|---|---|---|---|
| 1/2 | 40 | D1 | 27% (18% / 10%) | 1% | 6% | 66% | 43 / 43 | 89 | -0.1 of 44.9 challenger Pulls |
| 1/2 | 40 | D2 | 26% (17% / 9%) | 2% | 14% | 57% | 42 / 42 | 87 | -0.0 of 41.9 challenger Pulls |
| 1/2 | 60 | D1 | 32% (22% / 9%) | 2% | 3% | 64% | 63 / 63 | 130 | -0.1 of 65.5 challenger Pulls |
| 1/2 | 60 | D2 | 29% (20% / 9%) | 3% | 15% | 53% | 62 / 62 | 128 | -0.1 of 59.1 challenger Pulls |
| 1/2 | 100 | D1 | 42% (32% / 11%) | 2% | 1% | 55% | 103 / 104 | 213 | -0.2 of 107.0 challenger Pulls |
| 1/2 | 100 | D2 | 38% (28% / 10%) | 4% | 15% | 43% | 102 / 102 | 210 | -0.1 of 93.0 challenger Pulls |
| 1/3 | 40 | D1 | 33% (22% / 11%) | 2% | 5% | 60% | 40 / 79 | 123 | -0.0 of 40.9 challenger Pulls |
| 1/3 | 40 | D2 | 31% (21% / 10%) | 3% | 13% | 52% | 40 / 76 | 120 | -0.0 of 38.1 challenger Pulls |
| 1/3 | 60 | D1 | 40% (27% / 13%) | 2% | 2% | 56% | 60 / 118 | 183 | -0.1 of 60.8 challenger Pulls |
| 1/3 | 60 | D2 | 38% (25% / 12%) | 4% | 14% | 45% | 60 / 114 | 178 | -0.1 of 54.8 challenger Pulls |
| 1/3 | 100 | D1 | 52% (38% / 14%) | 2% | 0% | 46% | 100 / 197 | 303 | -0.0 of 100.8 challenger Pulls |
| 1/3 | 100 | D2 | 47% (33% / 13%) | 4% | 14% | 35% | 100 / 190 | 296 | -0.0 of 87.9 challenger Pulls |

#### T2n as T2 with the implementer part x0.178 (newest-generation `smol-high` ratio) (right answer: adopt)
| s | C | design | adopt (via implementer only, A / whole-PR, B) | revoke by usd | revoke by floor | refused at cap | median merged per arm at verdict (challenger / incumbent) | median Pulls at verdict | failed first reviews above the incumbent's rate, before the verdict |
|---|---|---|---|---|---|---|---|---|---|
| 1/2 | 40 | D1 | 93% (64% / 29%) | 0% | 7% | 0% | 43 / 43 | 89 | +0.0 of 45.2 challenger Pulls |
| 1/2 | 40 | D2 | 82% (54% / 27%) | 1% | 17% | 0% | 42 / 42 | 87 | +0.0 of 41.9 challenger Pulls |
| 1/2 | 60 | D1 | 97% (60% / 38%) | 0% | 3% | 0% | 63 / 63 | 130 | +0.0 of 65.8 challenger Pulls |
| 1/2 | 60 | D2 | 81% (48% / 34%) | 1% | 18% | 0% | 62 / 62 | 128 | +0.0 of 58.8 challenger Pulls |
| 1/2 | 100 | D1 | 99% (48% / 51%) | 0% | 1% | 0% | 103 / 103 | 213 | -0.1 of 107.2 challenger Pulls |
| 1/2 | 100 | D2 | 81% (37% / 44%) | 1% | 18% | 0% | 102 / 102 | 210 | -0.1 of 92.5 challenger Pulls |
| 1/3 | 40 | D1 | 95% (60% / 35%) | 0% | 5% | 0% | 40 / 79 | 122 | +0.1 of 40.8 challenger Pulls |
| 1/3 | 40 | D2 | 86% (52% / 33%) | 1% | 14% | 0% | 40 / 77 | 119 | +0.1 of 38.4 challenger Pulls |
| 1/3 | 60 | D1 | 97% (51% / 46%) | 0% | 3% | 0% | 60 / 118 | 182 | +0.1 of 60.9 challenger Pulls |
| 1/3 | 60 | D2 | 85% (42% / 42%) | 1% | 15% | 0% | 60 / 115 | 179 | +0.1 of 55.5 challenger Pulls |
| 1/3 | 100 | D1 | 99% (38% / 61%) | 0% | 1% | 0% | 100 / 196 | 303 | +0.0 of 100.8 challenger Pulls |
| 1/3 | 100 | D2 | 84% (30% / 54%) | 1% | 15% | 0% | 100 / 191 | 297 | +0.1 of 89.3 challenger Pulls |

#### T3 cheaper implementer, worse downstream: `smol-high` (newest generation) against `task-high` (right answer: not adopt)
| s | C | design | adopt (via implementer only, A / whole-PR, B) | revoke by usd | revoke by floor | refused at cap | median merged per arm at verdict (challenger / incumbent) | median Pulls at verdict | failed first reviews above the incumbent's rate, before the verdict |
|---|---|---|---|---|---|---|---|---|---|
| 1/2 | 40 | D1 | 7% (6% / 1%) | 0% | 93% | 0% | 43 / 43 | 89 | +13.3 of 45.2 challenger Pulls |
| 1/2 | 40 | D2 | 5% (4% / 1%) | 0% | 95% | 0% | 23 / 23 | 48 | +8.1 of 27.2 challenger Pulls |
| 1/2 | 60 | D1 | 4% (4% / 0%) | 0% | 96% | 0% | 63 / 63 | 130 | +19.5 of 66.1 challenger Pulls |
| 1/2 | 60 | D2 | 2% (2% / 0%) | 0% | 98% | 0% | 23 / 23 | 48 | +8.4 of 28.2 challenger Pulls |
| 1/2 | 100 | D1 | 2% (1% / 0%) | 0% | 98% | 0% | 104 / 103 | 214 | +31.9 of 107.6 challenger Pulls |
| 1/2 | 100 | D2 | 0% (0% / 0%) | 0% | 100% | 0% | 23 / 23 | 48 | +8.5 of 28.7 challenger Pulls |
| 1/3 | 40 | D1 | 6% (5% / 1%) | 0% | 94% | 0% | 40 / 79 | 122 | +12.2 of 40.9 challenger Pulls |
| 1/3 | 40 | D2 | 4% (3% / 1%) | 0% | 96% | 0% | 20 / 42 | 64 | +7.1 of 23.9 challenger Pulls |
| 1/3 | 60 | D1 | 3% (2% / 1%) | 0% | 97% | 0% | 60 / 117 | 182 | +18.1 of 60.9 challenger Pulls |
| 1/3 | 60 | D2 | 1% (1% / 0%) | 0% | 99% | 0% | 20 / 42 | 64 | +7.4 of 24.7 challenger Pulls |
| 1/3 | 100 | D1 | 1% (1% / 0%) | 0% | 99% | 0% | 100 / 196 | 302 | +30.0 of 100.9 challenger Pulls |
| 1/3 | 100 | D2 | 0% (0% / 0%) | 0% | 100% | 0% | 20 / 42 | 64 | +7.5 of 25.2 challenger Pulls |

#### T4 dearer implementer, as on the record: `slow-high` against `task-high` (right answer: not adopt)
| s | C | design | adopt (via implementer only, A / whole-PR, B) | revoke by usd | revoke by floor | refused at cap | median merged per arm at verdict (challenger / incumbent) | median Pulls at verdict | failed first reviews above the incumbent's rate, before the verdict |
|---|---|---|---|---|---|---|---|---|---|
| 1/2 | 40 | D1 | 0% (0% / 0%) | 55% | 1% | 45% | 43 / 43 | 89 | -4.0 of 44.9 challenger Pulls |
| 1/2 | 40 | D2 | 0% (0% / 0%) | 57% | 3% | 40% | 40 / 40 | 84 | -3.4 of 37.4 challenger Pulls |
| 1/2 | 60 | D1 | 0% (0% / 0%) | 69% | 0% | 31% | 63 / 63 | 130 | -5.9 of 65.7 challenger Pulls |
| 1/2 | 60 | D2 | 0% (0% / 0%) | 72% | 3% | 25% | 44 / 45 | 90 | -4.1 of 45.8 challenger Pulls |
| 1/2 | 100 | D1 | 0% (0% / 0%) | 86% | 0% | 14% | 103 / 104 | 213 | -9.6 of 106.9 challenger Pulls |
| 1/2 | 100 | D2 | 0% (0% / 0%) | 88% | 3% | 9% | 44 / 45 | 90 | -4.9 of 54.1 challenger Pulls |
| 1/3 | 40 | D1 | 0% (0% / 0%) | 63% | 0% | 37% | 40 / 79 | 123 | -3.6 of 40.9 challenger Pulls |
| 1/3 | 40 | D2 | 0% (0% / 0%) | 65% | 2% | 32% | 40 / 63 | 104 | -2.9 of 32.4 challenger Pulls |
| 1/3 | 60 | D1 | 0% (0% / 0%) | 77% | 0% | 23% | 60 / 117 | 182 | -5.5 of 60.9 challenger Pulls |
| 1/3 | 60 | D2 | 0% (0% / 0%) | 80% | 2% | 18% | 40 / 72 | 114 | -3.5 of 38.9 challenger Pulls |
| 1/3 | 100 | D1 | 0% (0% / 0%) | 91% | 0% | 9% | 100 / 195 | 301 | -9.1 of 100.8 challenger Pulls |
| 1/3 | 100 | D2 | 0% (0% / 0%) | 92% | 2% | 6% | 40 / 72 | 114 | -4.0 of 44.7 challenger Pulls |

#### T4b dearer implementer that pays back (hypothetical): `slow-high`, downstream part x0.453, whole-PR Spend 15% under `task-high`'s (right answer: adopt)
| s | C | design | adopt (via implementer only, A / whole-PR, B) | revoke by usd | revoke by floor | refused at cap | median merged per arm at verdict (challenger / incumbent) | median Pulls at verdict | failed first reviews above the incumbent's rate, before the verdict |
|---|---|---|---|---|---|---|---|---|---|
| 1/2 | 40 | D1 | 27% (0% / 27%) | 0% | 1% | 72% | 43 / 43 | 88 | -4.0 of 44.7 challenger Pulls |
| 1/2 | 40 | D2 | 27% (0% / 27%) | 1% | 3% | 70% | 42 / 43 | 88 | -3.9 of 44.1 challenger Pulls |
| 1/2 | 60 | D1 | 34% (0% / 34%) | 0% | 0% | 66% | 63 / 63 | 130 | -5.8 of 65.4 challenger Pulls |
| 1/2 | 60 | D2 | 33% (0% / 33%) | 1% | 3% | 63% | 63 / 63 | 130 | -5.7 of 64.0 challenger Pulls |
| 1/2 | 100 | D1 | 44% (0% / 44%) | 0% | 0% | 56% | 103 / 104 | 213 | -9.5 of 106.7 challenger Pulls |
| 1/2 | 100 | D2 | 43% (0% / 43%) | 1% | 3% | 53% | 103 / 103 | 212 | -9.2 of 103.8 challenger Pulls |
| 1/3 | 40 | D1 | 31% (0% / 31%) | 0% | 0% | 68% | 40 / 78 | 121 | -3.6 of 40.9 challenger Pulls |
| 1/3 | 40 | D2 | 31% (0% / 31%) | 1% | 2% | 66% | 40 / 78 | 120 | -3.5 of 40.3 challenger Pulls |
| 1/3 | 60 | D1 | 39% (0% / 39%) | 0% | 0% | 61% | 60 / 117 | 181 | -5.3 of 60.8 challenger Pulls |
| 1/3 | 60 | D2 | 39% (0% / 39%) | 1% | 2% | 58% | 60 / 116 | 180 | -5.2 of 59.6 challenger Pulls |
| 1/3 | 100 | D1 | 53% (0% / 53%) | 0% | 0% | 47% | 100 / 194 | 300 | -8.9 of 100.9 challenger Pulls |
| 1/3 | 100 | D2 | 52% (0% / 52%) | 1% | 2% | 45% | 100 / 193 | 299 | -8.7 of 98.3 challenger Pulls |

## Follow-up: the floor bar after the budget is partly spent

Same harness, same 2000 histories, s = 1/2, 38 and 10 Pulls a week. The REVOKE floor test trips at a fail-rate gap of **B** points or more instead of `TRIP_POINTS` = 15, and the floor condition inside ADOPT uses the same B. `floorTrip` in the script is `pull-attribution.mjs` `reachesMargin` (not exported) with B in place of `TRIP_POINTS`: integer cross-products over the shared stretches, and **`>=`**, so a gap of exactly B reads as a trip, as pull-attribution's does for 15; the script asserts that B = 15 equals `compareCells`' `underFloor` at every look. At B = 0 that `>=` also trips on a gap of exactly 0 (equal rates, a claim on both sides); the row "0 (strict, gap > 0)" is the variant that trips on a worsening only, and the two differ by at most 2 points. B = 15 reproduces the designs section (D2, C = 60: T1 adopt 4.5%, T2n 87.3%, T4b 27.7%, T3 1.4%). Designs: D2 at C = 60, D2 at C = 100, D1 at C = 60. Truths T1, T2n, T4b, T3. Run: `node docs/research/trial-rule-replay-derive.mjs --section floorbar` (`--Wf 38,10`; about 2 minutes).

**What the floor revokes, by B.** D2 at C = 60, "floor" being any floor trip at its looks (20, 40, 60), at 38 a week (10 a week in brackets):

| B | equal Cells revoked (T1) | good Cells revoked: T2n | good Cells revoked: T4b | T2n adopted | T1 adopted | T3 adopted |
|---|---|---|---|---|---|---|
| 15 | 12.3% (17.6%) | 12.4% (17.8%) | 1.9% (2.8%) | 87.3% (81.4%) | 4.5% (7.0%) | 1.4% (2.0%) |
| 10 | 25.4% (31.8%) | 27.3% (31.4%) | 5.1% (7.2%) | 72.6% (68.2%) | 4.5% (6.0%) | 0.4% (0.5%) |
| 5 | 42.4% (48.7%) | 45.1% (49.9%) | 12.6% (16.2%) | 54.9% (50.0%) | 3.7% (5.3%) | 0.0% (0.1%) |
| 0 (gap >= 0) | 63.9% (68.5%) | 67.3% (69.5%) | 26.7% (31.2%) | 32.6% (30.3%) | 3.0% (4.0%) | 0.0% (0.0%) |

The floor does not tell an equal Cell from a good one: T2n has T1's fail rate by construction, and at every B it revokes the two in nearly the same share (B = 5: 42.4% and 45.1%); it revokes a T4b Cell (`slow-high`'s 18% fail rate against the incumbent's 27%) less, 12.6%. What each step down buys is only T3 and T1 adoption (T3 adopted 1.4% at 15 and 0.0% at 5; T1 4.5% and 3.7%), at the price of adopting good Cells less. **The smallest B at which D2 at C = 60 still adopts T2n in at least 50% of histories is 5 among {15, 10, 5, 0}**: 54.9% at 38 a week, **50.0%** at 10, i.e. on the line (+-2.2 points); on every integer B it is 4 at 38 a week (50.6%; 3 gives 46.6%) and 5 at 10 a week (4 gives 46.0%). At B = 5 the floor revokes about 42% to 49% of equal Cells and 45% to 50% of T2n Cells. D2 at C = 100 is worse at B = 5 (T2n 50.8%, 46.4% at 10 a week) and loses at 0 (25.9%); D1 at C = 60, which has one floor look instead of three, keeps T2n at 75.0% (72.9%) at B = 5 and 49.6% (49.5%) at B = 0 (`>=`), revoking 24.7% (27.3%) of equal Cells at B = 5.

### Summary and tables

### The floor bar at 38 Pulls a week (s = 1/2, 2000 histories per truth; the same histories as the grid)

#### T1 no difference: both arms `task-high` (right answer: not adopt)
| design | C | floor bar B | adopt (via implementer only, A / whole-PR, B) | revoke by usd | revoke by floor | refused at cap | median merged per arm at verdict (challenger / incumbent) |
|---|---|---|---|---|---|---|---|
| D2 | 60 | 15 | 5% (1% / 3%) | 4% | 12% | 79% | 64 / 65 |
| D2 | 60 | 10 | 5% (1% / 3%) | 2% | 25% | 68% | 63 / 63 |
| D2 | 60 | 5 | 4% (1% / 3%) | 2% | 42% | 52% | 61 / 61 |
| D2 | 60 | 0 (gap >= 0) | 3% (1% / 2%) | 1% | 64% | 32% | 43 / 43 |
| D2 | 60 | 0 (strict, gap > 0) | 3% (1% / 2%) | 1% | 64% | 33% | 44 / 44 |
| D2 | 100 | 15 | 5% (2% / 3%) | 6% | 12% | 77% | 104 / 104 |
| D2 | 100 | 10 | 4% (1% / 3%) | 4% | 26% | 65% | 103 / 103 |
| D2 | 100 | 5 | 4% (1% / 2%) | 2% | 46% | 48% | 100 / 100 |
| D2 | 100 | 0 (gap >= 0) | 3% (1% / 2%) | 1% | 70% | 26% | 43 / 43 |
| D2 | 100 | 0 (strict, gap > 0) | 3% (1% / 2%) | 1% | 70% | 26% | 44 / 44 |
| D1 | 60 | 15 | 5% (1% / 3%) | 3% | 2% | 91% | 66 / 67 |
| D1 | 60 | 10 | 5% (1% / 3%) | 2% | 9% | 84% | 66 / 67 |
| D1 | 60 | 5 | 5% (1% / 3%) | 1% | 25% | 70% | 66 / 67 |
| D1 | 60 | 0 (gap >= 0) | 4% (1% / 3%) | 0% | 49% | 47% | 66 / 67 |
| D1 | 60 | 0 (strict, gap > 0) | 4% (1% / 3%) | 0% | 48% | 47% | 66 / 67 |

#### T2n as T2 with the implementer part x0.178 (newest-generation `smol-high` ratio) (right answer: adopt)
| design | C | floor bar B | adopt (via implementer only, A / whole-PR, B) | revoke by usd | revoke by floor | refused at cap | median merged per arm at verdict (challenger / incumbent) |
|---|---|---|---|---|---|---|---|
| D2 | 60 | 15 | 87% (58% / 30%) | 0% | 12% | 0% | 65 / 65 |
| D2 | 60 | 10 | 73% (47% / 26%) | 0% | 27% | 0% | 63 / 63 |
| D2 | 60 | 5 | 55% (33% / 22%) | 0% | 45% | 0% | 61 / 61 |
| D2 | 60 | 0 (gap >= 0) | 33% (17% / 15%) | 0% | 67% | 0% | 42 / 42 |
| D2 | 60 | 0 (strict, gap > 0) | 33% (17% / 16%) | 0% | 67% | 0% | 42 / 43 |
| D2 | 100 | 15 | 87% (46% / 41%) | 0% | 13% | 0% | 105 / 105 |
| D2 | 100 | 10 | 71% (36% / 35%) | 0% | 28% | 0% | 103 / 103 |
| D2 | 100 | 5 | 51% (23% / 28%) | 0% | 49% | 0% | 100 / 100 |
| D2 | 100 | 0 (gap >= 0) | 26% (10% / 16%) | 0% | 74% | 0% | 42 / 42 |
| D2 | 100 | 0 (strict, gap > 0) | 26% (10% / 17%) | 0% | 74% | 0% | 42 / 43 |
| D1 | 60 | 15 | 97% (66% / 31%) | 0% | 3% | 0% | 67 / 67 |
| D1 | 60 | 10 | 90% (60% / 31%) | 0% | 10% | 0% | 67 / 67 |
| D1 | 60 | 5 | 75% (47% / 28%) | 0% | 25% | 0% | 67 / 67 |
| D1 | 60 | 0 (gap >= 0) | 50% (28% / 22%) | 0% | 50% | 0% | 67 / 67 |
| D1 | 60 | 0 (strict, gap > 0) | 50% (28% / 22%) | 0% | 50% | 0% | 67 / 67 |

#### T4b dearer implementer that pays back (hypothetical): `slow-high`, downstream part x0.453, whole-PR Spend 15% under `task-high`'s (right answer: adopt)
| design | C | floor bar B | adopt (via implementer only, A / whole-PR, B) | revoke by usd | revoke by floor | refused at cap | median merged per arm at verdict (challenger / incumbent) |
|---|---|---|---|---|---|---|---|
| D2 | 60 | 15 | 28% (0% / 28%) | 0% | 2% | 70% | 66 / 66 |
| D2 | 60 | 10 | 27% (0% / 27%) | 0% | 5% | 67% | 66 / 66 |
| D2 | 60 | 5 | 26% (0% / 26%) | 0% | 13% | 61% | 65 / 65 |
| D2 | 60 | 0 (gap >= 0) | 24% (0% / 24%) | 0% | 27% | 50% | 63 / 63 |
| D2 | 60 | 0 (strict, gap > 0) | 24% (0% / 24%) | 0% | 26% | 50% | 64 / 63 |
| D2 | 100 | 15 | 38% (0% / 38%) | 0% | 2% | 59% | 107 / 107 |
| D2 | 100 | 10 | 38% (0% / 38%) | 0% | 5% | 57% | 106 / 107 |
| D2 | 100 | 5 | 36% (0% / 36%) | 0% | 13% | 51% | 105 / 105 |
| D2 | 100 | 0 (gap >= 0) | 32% (0% / 32%) | 0% | 28% | 40% | 103 / 103 |
| D2 | 100 | 0 (strict, gap > 0) | 32% (0% / 32%) | 0% | 27% | 41% | 103 / 103 |
| D1 | 60 | 15 | 28% (0% / 28%) | 0% | 0% | 72% | 66 / 66 |
| D1 | 60 | 10 | 28% (0% / 28%) | 0% | 0% | 72% | 66 / 66 |
| D1 | 60 | 5 | 28% (0% / 28%) | 0% | 2% | 71% | 66 / 66 |
| D1 | 60 | 0 (gap >= 0) | 27% (0% / 27%) | 0% | 9% | 64% | 66 / 66 |
| D1 | 60 | 0 (strict, gap > 0) | 27% (0% / 27%) | 0% | 9% | 64% | 66 / 66 |

#### T3 cheaper implementer, worse downstream: `smol-high` (newest generation) against `task-high` (right answer: not adopt)
| design | C | floor bar B | adopt (via implementer only, A / whole-PR, B) | revoke by usd | revoke by floor | refused at cap | median merged per arm at verdict (challenger / incumbent) |
|---|---|---|---|---|---|---|---|
| D2 | 60 | 15 | 1% (1% / 0%) | 0% | 99% | 0% | 27 / 27 |
| D2 | 60 | 10 | 0% (0% / 0%) | 0% | 100% | 0% | 26 / 26 |
| D2 | 60 | 5 | 0% (0% / 0%) | 0% | 100% | 0% | 26 / 26 |
| D2 | 60 | 0 (gap >= 0) | 0% (0% / 0%) | 0% | 100% | 0% | 25 / 25 |
| D2 | 60 | 0 (strict, gap > 0) | 0% (0% / 0%) | 0% | 100% | 0% | 25 / 25 |
| D2 | 100 | 15 | 0% (0% / 0%) | 0% | 100% | 0% | 27 / 27 |
| D2 | 100 | 10 | 0% (0% / 0%) | 0% | 100% | 0% | 26 / 26 |
| D2 | 100 | 5 | 0% (0% / 0%) | 0% | 100% | 0% | 26 / 26 |
| D2 | 100 | 0 (gap >= 0) | 0% (0% / 0%) | 0% | 100% | 0% | 25 / 25 |
| D2 | 100 | 0 (strict, gap > 0) | 0% (0% / 0%) | 0% | 100% | 0% | 25 / 25 |
| D1 | 60 | 15 | 3% (3% / 0%) | 0% | 97% | 0% | 66 / 66 |
| D1 | 60 | 10 | 1% (1% / 0%) | 0% | 99% | 0% | 66 / 66 |
| D1 | 60 | 5 | 0% (0% / 0%) | 0% | 100% | 0% | 66 / 66 |
| D1 | 60 | 0 (gap >= 0) | 0% (0% / 0%) | 0% | 100% | 0% | 66 / 66 |
| D1 | 60 | 0 (strict, gap > 0) | 0% (0% / 0%) | 0% | 100% | 0% | 66 / 66 |

#### Floor share and adoption by bar at 38 Pulls a week (percent of histories)
floor = revoked by the floor test, any look of the design. T1 is an equal Cell, T2n and T4b are good Cells.
| design | C | B | T1 floor | T1 adopt | T2n floor | T2n adopt | T4b floor | T4b adopt | T3 floor | T3 adopt |
|---|---|---|---|---|---|---|---|---|---|---|
| D2 | 60 | 15 | 12.3% | 4.5% | 12.4% | 87.3% | 1.9% | 27.7% | 98.5% | 1.4% |
| D2 | 60 | 10 | 25.4% | 4.5% | 27.3% | 72.6% | 5.1% | 27.4% | 99.6% | 0.4% |
| D2 | 60 | 5 | 42.4% | 3.7% | 45.1% | 54.9% | 12.6% | 26.2% | 100.0% | 0.0% |
| D2 | 60 | 0 (gap >= 0) | 63.9% | 3.0% | 67.3% | 32.6% | 26.7% | 23.6% | 100.0% | 0.0% |
| D2 | 60 | 0 (strict, gap > 0) | 63.6% | 3.0% | 67.0% | 33.0% | 26.0% | 23.8% | 100.0% | 0.0% |
| D2 | 100 | 15 | 12.4% | 4.7% | 12.8% | 86.9% | 1.9% | 38.5% | 99.8% | 0.1% |
| D2 | 100 | 10 | 26.3% | 4.5% | 28.4% | 71.5% | 5.1% | 38.0% | 100.0% | 0.0% |
| D2 | 100 | 5 | 45.8% | 3.5% | 49.1% | 50.8% | 12.8% | 36.4% | 100.0% | 0.0% |
| D2 | 100 | 0 (gap >= 0) | 70.1% | 2.9% | 74.1% | 25.9% | 28.0% | 31.9% | 100.0% | 0.0% |
| D2 | 100 | 0 (strict, gap > 0) | 69.9% | 2.9% | 73.7% | 26.4% | 27.3% | 32.1% | 100.0% | 0.0% |
| D1 | 60 | 15 | 2.3% | 4.7% | 2.8% | 97.2% | 0.0% | 27.9% | 97.3% | 2.7% |
| D1 | 60 | 10 | 9.0% | 4.7% | 10.0% | 90.0% | 0.3% | 27.9% | 99.2% | 0.9% |
| D1 | 60 | 5 | 24.7% | 4.5% | 24.9% | 75.0% | 1.6% | 27.9% | 99.9% | 0.1% |
| D1 | 60 | 0 (gap >= 0) | 48.5% | 4.0% | 50.3% | 49.6% | 8.8% | 27.3% | 100.0% | 0.0% |
| D1 | 60 | 0 (strict, gap > 0) | 48.4% | 4.0% | 50.2% | 49.8% | 8.8% | 27.3% | 100.0% | 0.0% |

#### D2 at C = 60, every integer bar, at 38 Pulls a week (percent of histories)
| B | T2n adopt | T2n floor | T1 floor | T1 adopt | T4b adopt | T3 adopt |
|---|---|---|---|---|---|---|
| 15 | 87.3% | 12.4% | 12.3% | 4.5% | 27.7% | 1.4% |
| 10 | 72.6% | 27.3% | 25.4% | 4.5% | 27.4% | 0.4% |
| 5 | 54.9% | 45.1% | 42.4% | 3.7% | 26.2% | 0.0% |
| 4 | 50.6% | 49.4% | 46.4% | 3.5% | 25.7% | 0.0% |
| 3 | 46.6% | 53.4% | 51.1% | 3.5% | 25.1% | 0.0% |
| 2 | 41.3% | 58.6% | 55.9% | 3.5% | 24.9% | 0.0% |
| 1 | 36.6% | 63.3% | 60.0% | 3.2% | 24.3% | 0.0% |
| 0 (gap >= 0) | 32.6% | 67.3% | 63.9% | 3.0% | 23.6% | 0.0% |
| 0 (strict, gap > 0) | 33.0% | 67.0% | 63.6% | 3.0% | 23.8% | 0.0% |

Monte Carlo error: 2000 histories, so a share near 50% is +-2.2 points, near 10% +-1.3.

### The floor bar at 10 Pulls a week (s = 1/2, 2000 histories per truth; the same histories as the grid)

#### T1 no difference: both arms `task-high` (right answer: not adopt)
| design | C | floor bar B | adopt (via implementer only, A / whole-PR, B) | revoke by usd | revoke by floor | refused at cap | median merged per arm at verdict (challenger / incumbent) |
|---|---|---|---|---|---|---|---|
| D2 | 60 | 15 | 7% (2% / 5%) | 7% | 18% | 69% | 62 / 61 |
| D2 | 60 | 10 | 6% (2% / 4%) | 5% | 32% | 58% | 60 / 60 |
| D2 | 60 | 5 | 5% (2% / 4%) | 3% | 49% | 43% | 60 / 60 |
| D2 | 60 | 0 (gap >= 0) | 4% (1% / 3%) | 2% | 69% | 26% | 34 / 35 |
| D2 | 60 | 0 (strict, gap > 0) | 4% (1% / 3%) | 2% | 67% | 27% | 40 / 40 |
| D2 | 100 | 15 | 6% (2% / 4%) | 9% | 18% | 67% | 101 / 101 |
| D2 | 100 | 10 | 6% (2% / 4%) | 6% | 33% | 55% | 100 / 100 |
| D2 | 100 | 5 | 5% (1% / 3%) | 4% | 52% | 39% | 65 / 63 |
| D2 | 100 | 0 (gap >= 0) | 3% (1% / 2%) | 2% | 75% | 20% | 34 / 35 |
| D2 | 100 | 0 (strict, gap > 0) | 3% (1% / 2%) | 2% | 74% | 21% | 40 / 40 |
| D1 | 60 | 15 | 7% (2% / 5%) | 4% | 3% | 85% | 63 / 63 |
| D1 | 60 | 10 | 7% (2% / 5%) | 3% | 10% | 79% | 63 / 63 |
| D1 | 60 | 5 | 7% (2% / 5%) | 2% | 27% | 64% | 63 / 63 |
| D1 | 60 | 0 (gap >= 0) | 6% (2% / 4%) | 1% | 51% | 43% | 63 / 63 |
| D1 | 60 | 0 (strict, gap > 0) | 6% (2% / 4%) | 1% | 50% | 44% | 63 / 63 |

#### T2n as T2 with the implementer part x0.178 (newest-generation `smol-high` ratio) (right answer: adopt)
| design | C | floor bar B | adopt (via implementer only, A / whole-PR, B) | revoke by usd | revoke by floor | refused at cap | median merged per arm at verdict (challenger / incumbent) |
|---|---|---|---|---|---|---|---|
| D2 | 60 | 15 | 81% (48% / 34%) | 1% | 18% | 0% | 62 / 62 |
| D2 | 60 | 10 | 68% (38% / 30%) | 0% | 31% | 0% | 60 / 61 |
| D2 | 60 | 5 | 50% (26% / 24%) | 0% | 50% | 0% | 60 / 60 |
| D2 | 60 | 0 (gap >= 0) | 30% (14% / 17%) | 0% | 70% | 0% | 34 / 33 |
| D2 | 60 | 0 (strict, gap > 0) | 32% (14% / 17%) | 0% | 68% | 0% | 40 / 40 |
| D2 | 100 | 15 | 81% (37% / 44%) | 1% | 18% | 0% | 102 / 102 |
| D2 | 100 | 10 | 67% (28% / 38%) | 0% | 33% | 0% | 100 / 100 |
| D2 | 100 | 5 | 46% (18% / 28%) | 0% | 53% | 0% | 80 / 80 |
| D2 | 100 | 0 (gap >= 0) | 25% (8% / 17%) | 0% | 75% | 0% | 34 / 33 |
| D2 | 100 | 0 (strict, gap > 0) | 26% (8% / 17%) | 0% | 74% | 0% | 40 / 40 |
| D1 | 60 | 15 | 97% (60% / 38%) | 0% | 3% | 0% | 63 / 63 |
| D1 | 60 | 10 | 89% (52% / 37%) | 0% | 11% | 0% | 63 / 63 |
| D1 | 60 | 5 | 73% (40% / 33%) | 0% | 27% | 0% | 63 / 63 |
| D1 | 60 | 0 (gap >= 0) | 50% (24% / 26%) | 0% | 51% | 0% | 63 / 63 |
| D1 | 60 | 0 (strict, gap > 0) | 50% (24% / 26%) | 0% | 50% | 0% | 63 / 63 |

#### T4b dearer implementer that pays back (hypothetical): `slow-high`, downstream part x0.453, whole-PR Spend 15% under `task-high`'s (right answer: adopt)
| design | C | floor bar B | adopt (via implementer only, A / whole-PR, B) | revoke by usd | revoke by floor | refused at cap | median merged per arm at verdict (challenger / incumbent) |
|---|---|---|---|---|---|---|---|
| D2 | 60 | 15 | 33% (0% / 33%) | 1% | 3% | 63% | 63 / 63 |
| D2 | 60 | 10 | 33% (0% / 33%) | 1% | 7% | 60% | 62 / 63 |
| D2 | 60 | 5 | 31% (0% / 31%) | 1% | 16% | 53% | 62 / 62 |
| D2 | 60 | 0 (gap >= 0) | 28% (0% / 28%) | 0% | 31% | 41% | 61 / 61 |
| D2 | 60 | 0 (strict, gap > 0) | 28% (0% / 28%) | 0% | 29% | 42% | 61 / 61 |
| D2 | 100 | 15 | 43% (0% / 43%) | 1% | 3% | 53% | 103 / 103 |
| D2 | 100 | 10 | 42% (0% / 42%) | 1% | 7% | 50% | 102 / 103 |
| D2 | 100 | 5 | 40% (0% / 40%) | 1% | 17% | 43% | 102 / 102 |
| D2 | 100 | 0 (gap >= 0) | 34% (0% / 34%) | 0% | 32% | 33% | 100 / 101 |
| D2 | 100 | 0 (strict, gap > 0) | 35% (0% / 35%) | 0% | 31% | 34% | 101 / 101 |
| D1 | 60 | 15 | 34% (0% / 34%) | 0% | 0% | 66% | 63 / 63 |
| D1 | 60 | 10 | 34% (0% / 34%) | 0% | 1% | 66% | 63 / 63 |
| D1 | 60 | 5 | 33% (0% / 33%) | 0% | 3% | 63% | 63 / 63 |
| D1 | 60 | 0 (gap >= 0) | 33% (0% / 33%) | 0% | 12% | 55% | 63 / 63 |
| D1 | 60 | 0 (strict, gap > 0) | 33% (0% / 33%) | 0% | 12% | 56% | 63 / 63 |

#### T3 cheaper implementer, worse downstream: `smol-high` (newest generation) against `task-high` (right answer: not adopt)
| design | C | floor bar B | adopt (via implementer only, A / whole-PR, B) | revoke by usd | revoke by floor | refused at cap | median merged per arm at verdict (challenger / incumbent) |
|---|---|---|---|---|---|---|---|
| D2 | 60 | 15 | 2% (2% / 0%) | 0% | 98% | 0% | 23 / 23 |
| D2 | 60 | 10 | 1% (1% / 0%) | 0% | 99% | 0% | 23 / 23 |
| D2 | 60 | 5 | 0% (0% / 0%) | 0% | 100% | 0% | 23 / 23 |
| D2 | 60 | 0 (gap >= 0) | 0% (0% / 0%) | 0% | 100% | 0% | 23 / 23 |
| D2 | 60 | 0 (strict, gap > 0) | 0% (0% / 0%) | 0% | 100% | 0% | 23 / 23 |
| D2 | 100 | 15 | 0% (0% / 0%) | 0% | 100% | 0% | 23 / 23 |
| D2 | 100 | 10 | 0% (0% / 0%) | 0% | 100% | 0% | 23 / 23 |
| D2 | 100 | 5 | 0% (0% / 0%) | 0% | 100% | 0% | 23 / 23 |
| D2 | 100 | 0 (gap >= 0) | 0% (0% / 0%) | 0% | 100% | 0% | 23 / 23 |
| D2 | 100 | 0 (strict, gap > 0) | 0% (0% / 0%) | 0% | 100% | 0% | 23 / 23 |
| D1 | 60 | 15 | 4% (4% / 0%) | 0% | 96% | 0% | 63 / 63 |
| D1 | 60 | 10 | 1% (1% / 0%) | 0% | 99% | 0% | 63 / 63 |
| D1 | 60 | 5 | 0% (0% / 0%) | 0% | 100% | 0% | 63 / 63 |
| D1 | 60 | 0 (gap >= 0) | 0% (0% / 0%) | 0% | 100% | 0% | 63 / 63 |
| D1 | 60 | 0 (strict, gap > 0) | 0% (0% / 0%) | 0% | 100% | 0% | 63 / 63 |

#### Floor share and adoption by bar at 10 Pulls a week (percent of histories)
floor = revoked by the floor test, any look of the design. T1 is an equal Cell, T2n and T4b are good Cells.
| design | C | B | T1 floor | T1 adopt | T2n floor | T2n adopt | T4b floor | T4b adopt | T3 floor | T3 adopt |
|---|---|---|---|---|---|---|---|---|---|---|
| D2 | 60 | 15 | 17.6% | 7.0% | 17.8% | 81.4% | 2.8% | 33.1% | 98.0% | 2.0% |
| D2 | 60 | 10 | 31.8% | 6.0% | 31.4% | 68.2% | 7.2% | 32.6% | 99.5% | 0.5% |
| D2 | 60 | 5 | 48.7% | 5.3% | 49.9% | 50.0% | 16.2% | 30.8% | 99.9% | 0.1% |
| D2 | 60 | 0 (gap >= 0) | 68.5% | 4.0% | 69.5% | 30.3% | 31.2% | 27.7% | 100.0% | 0.0% |
| D2 | 60 | 0 (strict, gap > 0) | 67.0% | 4.2% | 68.1% | 31.8% | 29.3% | 28.0% | 100.0% | 0.0% |
| D2 | 100 | 15 | 17.9% | 6.2% | 18.1% | 81.2% | 2.8% | 43.3% | 99.6% | 0.4% |
| D2 | 100 | 10 | 32.8% | 5.6% | 33.1% | 66.5% | 7.3% | 42.4% | 100.0% | 0.1% |
| D2 | 100 | 5 | 52.1% | 4.8% | 53.4% | 46.4% | 16.5% | 39.7% | 100.0% | 0.0% |
| D2 | 100 | 0 (gap >= 0) | 74.7% | 3.1% | 75.3% | 24.5% | 32.4% | 34.4% | 100.0% | 0.0% |
| D2 | 100 | 0 (strict, gap > 0) | 73.6% | 3.2% | 74.4% | 25.5% | 30.6% | 35.1% | 100.0% | 0.0% |
| D1 | 60 | 15 | 3.3% | 7.4% | 2.8% | 97.1% | 0.2% | 33.5% | 95.8% | 4.3% |
| D1 | 60 | 10 | 10.2% | 7.3% | 10.7% | 89.3% | 0.7% | 33.5% | 99.1% | 0.9% |
| D1 | 60 | 5 | 27.3% | 7.0% | 27.1% | 72.9% | 3.2% | 33.4% | 99.8% | 0.2% |
| D1 | 60 | 0 (gap >= 0) | 50.7% | 5.8% | 50.5% | 49.5% | 12.3% | 32.7% | 100.0% | 0.0% |
| D1 | 60 | 0 (strict, gap > 0) | 49.5% | 5.9% | 49.9% | 50.1% | 11.5% | 32.8% | 100.0% | 0.0% |

#### D2 at C = 60, every integer bar, at 10 Pulls a week (percent of histories)
| B | T2n adopt | T2n floor | T1 floor | T1 adopt | T4b adopt | T3 adopt |
|---|---|---|---|---|---|---|
| 15 | 81.4% | 17.8% | 17.6% | 7.0% | 33.1% | 2.0% |
| 10 | 68.2% | 31.4% | 31.8% | 6.0% | 32.6% | 0.5% |
| 5 | 50.0% | 49.9% | 48.7% | 5.3% | 30.8% | 0.1% |
| 4 | 46.0% | 53.9% | 52.4% | 5.1% | 30.4% | 0.1% |
| 3 | 42.0% | 57.8% | 56.6% | 5.0% | 29.8% | 0.1% |
| 2 | 38.4% | 61.5% | 60.6% | 4.6% | 28.9% | 0.1% |
| 1 | 34.8% | 65.0% | 63.8% | 4.3% | 28.3% | 0.0% |
| 0 (gap >= 0) | 30.3% | 69.5% | 68.5% | 4.0% | 27.7% | 0.0% |
| 0 (strict, gap > 0) | 31.8% | 68.1% | 67.0% | 4.2% | 28.0% | 0.0% |

Monte Carlo error: 2000 histories, so a share near 50% is +-2.2 points, near 10% +-1.3.
