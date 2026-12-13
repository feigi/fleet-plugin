# The one-challenger trial rule: its error rates (issue #4577, map #4570)

Measured 2026-12-13 on the record of `origin/main` `b19469e8` (394 features rows, 2026-10-11 to 2026-11-20), the checkout `origin/research/cheap-first-calibration` `a05a58f6`. The Router's own modules and this repository's record. Every figure below is printed by `docs/research/trial-rule-replay-derive.mjs`; the tables are pasted from its stdout, the prose around them is hand-written.

Reproduce, from the repository root: `node docs/research/trial-rule-replay-derive.mjs --histories 2000 --jobs 13` (15 to 28 minutes on 13 cores; `--section sanity|pools|onelook|grid` runs one part, `--W 38` one cadence; seeded, so the output does not depend on `--jobs`). 2000 histories per truth, share and cadence, not #4573's 500: the run is cheap enough, and a share near 10% is then +-1.3 points. Seeds `mulberry32(fnv(truth|s|W|history))`; the look scheme and the cap are not in the seed, so each history is simulated once and read under both look schemes and both caps (paired).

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
