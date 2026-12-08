# Does the record hold a defect signal after a merge, and does it differ by Cell? (map #4570, ticket #4574)

Measured 2026-12-08 at `origin/main` `b19469e8` (its newest commit is 2026-12-01 10:30 UTC). The Pulls are the Fit's own: `attribute` over `docs/metrics/*.tsv`, status `counted` and `merged`, 385 of them. Every figure below is printed by `node docs/research/post-merge-defects-derive.mjs` run from the repository root of that checkout; `§ n` names the section of its output. The GitHub side is a committed snapshot (`post-merge-defects-github.json`, fetched 2026-12-08), rebuilt with `--refresh` (about 5 minutes; a rebuild gave the same output). The hand check's verdicts are in `post-merge-defects-handcheck.json`.

Cells: `slow-high`, `task-high`, `smol-high` are compared. `slow-medium` (14 PRs), `task-max` (13) and `task-xhigh` (3) are merged after 2026-11-01 and have no 30-day window.

## Answer

- No signal in the record is usable to judge a Cell on. Each is either near-empty, near-saturated, a function of diff size, or mostly not a defect of the PR it names (§ 1, § 5, § 8).
- Of 17 signal variants (seven families), five are empty or near it over the 271 PRs with a 30-day window: revert of the PR 0, ticket re-opened 0 (also 0 of all 385 tickets, whatever the date), CI on `main` red at the merge commit 1, a later PR naming the PR as cause 1, a bug issue naming it on a cause-cued line 3.
- Two are saturated and size-driven: "an added line was changed by a later fix PR within 30 days" flags 147 of 271 PRs (54.2%), by any PR 197 of 271 (72.7%); the size of the diff predicts it with AUC 0.85 and 0.88 (small third of PRs 15%, medium 61%, large 87% for the fix-PR form).
- The frequent signal that looks like a defect, "a later `bug` issue names the PR", flags 48 of 271 PRs (17.7%), but I read all 48: 3 are a defect of that PR (6.3%, Wilson [2.1%, 16.8%]), 7 are partial, 38 name the PR as a data point, an example in a table or a list. 27 of the 48 are flagged only by 7 umbrella issues that each name 3 or more of the population's PRs (the largest names 10) (§ 1, § 8).
- task-high against slow-high: that signal reads 21.3% (23/108) against 9.0% (10/111), a gap of +12.3 points, `bootstrapDiffCI` [3.32, 22.08], Fisher p 0.01; diff size explains 6% of it. Normalised by lines added the same events are 0.49 against 0.42 per 1000 lines, gap +0.07 [-0.27, 0.47]. The line signal points the other way: lines a later fix PR changed are 2.5% of task-high's added lines against 3.8% of slow-high's, gap -1.3 points [-2.59, 0]. Signals disagree in sign by denominator and by definition, so they do not say which Cell leaves more defects (§ 5).
- A PR that failed its first review shows more of the saturated signals (`c30f`: +29.7 points within Cell [17.45, 41.93]) and of "a bug issue names it" (+18.2 [6.12, 30.24]), but both are the diff-size difference: failed PRs add a median 442.5 lines, passed ones 105 (AUC of size for failing 0.76), and matched on Cell and size tercile the gaps are -1.7 [-12.42, 8.61] and +11.6 [-1.26, 24.62]. Per added line, failed 3.8% against passed 2.8% of lines changed by a fix PR, gap [-0.74, 2.22] (§ 6).
- Power: on `a1`, the best-looking signal, the base rate is 15.1% (33 of 219 task-high and slow-high PRs). At 20 (the Fit's floor, `MIN_N`), 50 and 100 merged PRs per Cell, 80% power at two-sided 5% tells that base from 56.3%, 39.8% and 31.7% (+41.2, +24.7, +16.7 points; below the base only 3.6% at 100). The first-review fail rate on the same PRs needs 355 PRs per Cell for its observed gap (§ 7).
- If only hand-checked defects counted, the base is 1.1% (3 of 271; 3.7% with partial ones). A doubling then takes 2319 PRs per Cell at 1.0% (95 weeks at task-high's pace), 600 at 3.7% (25 weeks), 435 at 5% (18 weeks), each after a 30-day follow-up (§ 7).
- Cost to collect a usable one: the record names no PR that a fix repairs in a form that can be counted; a recorded field, a read of it and a 30-day window would have to be added, and at a base of 5% a doubling still takes 435 PRs per Cell (see "What it would cost").

## Population (§ 0; `--population` prints each PR)

| | PRs |
|---|---|
| counted merged Pulls (`attribute`) | 385 (385 distinct PRs) |
| not on an `implementer/` branch, left out | 2: #3702 (`task-high`) and #3709 (`smol-high`), backfill PRs `chore/run-artifacts-2026-10-21(b)` that the Rulings were bound to |
| population | 383: slow-high 125 (22 failed first review), slow-medium 14 (4), smol-high 52 (35), task-high 176 (47), task-max 13 (2), task-xhigh 3 (1) |
| merged too recently for a 30-day window (merge + 30 d after 2026-12-01) | 112 left out; the window is complete for 271: slow-high 111 (20 failed), task-high 108 (29), smol-high 52 (35) |
| merged too recently for a 14-day window | 16 left out; 367 left |

Merge dates run 2026-10-11 to 2026-12-01. Every one of the 271 was drawn (`exploration_draw` set), so the Cells compared are exploration draws, not Router rules. The merge commit is the PR's GitHub `mergeCommit`, found in `origin/main`'s first-parent history for all 383; its time agrees with GitHub's `mergedAt` to the second except for #4145 (3601 s). `tally()` on the Fit's units gives the ticket's rates: slow-high 22/125 = 17.6%, task-high 47/177 = 26.6%, smol-high 18/32 = 56.3% (its newest generation only; with `claude-haiku-4-5` too it is 35/52 = 67.3%). `compareCells` on the 30-day population gives task-high 29/108 = 26.7% (stretch-pooled) against slow-high 20/111 = 18.0%, gap bootstrap range [-1.71, 19.91] points (§ 5).

The fleet's PRs merged since the first counted merge (2026-10-11) number 497, 207 of them fix PRs (title opens `fix`, or the body closes an issue labelled `bug`) and 44 on `chore/` branches; none of the 497 first-parent commits is a direct push (§ 0, § 1).

## Signals

Each is tied to one PR through its merge commit M (time t) and its ticket T, within 30 days: `t < x <= t + 30 d`.

| id | signal | PRs with it / PRs | rate |
|---|---|---|---|
| `a1` | a `bug` issue created after the merge names the PR (`#N`, `/pull/N`) in its body, or in a comment posted in the window | 48/271 | 17.7% |
| `a1x` | the same, leaving issues opened as a review's deferred finding | 44/271 | 16.2% |
| `a1s` | the same, leaving umbrella issues (those naming 3 or more of the 383 PRs) | 21/271 | 7.7% |
| `a2` | such an issue names only the ticket | 32/271 | 11.8% |
| `a3` | such an issue names the PR or ticket on a line with a cause cue (`regress`, `introduc`, `caused`, `broke`, `because of`, `follow-up`, `recurr`, `missed`) | 3/271 | 1.1% |
| `b1` | a revert of the PR (a later PR titled `Revert …` naming it; a commit saying "This reverts commit") | 0/271 | 0.0% |
| `b2` | a later merged PR names the PR or ticket on a cause-cued line | 1/271 | 0.4% |
| `b3` | a later fix PR names the PR | 11/271 | 4.1% |
| `b4` | a later fix PR names the PR, or only its ticket | 19/271 | 7.0% |
| `c14a`, `c14f` | at least one added line changed or deleted within 14 days by any later PR / a later fix PR | 253/367, 168/367 | 68.9%, 45.8% |
| `c30a`, `c30f` | the same within 30 days | 197/271, 147/271 | 72.7%, 54.2% |
| `d` | the ticket re-opened (`reopened` event on T) | 0/271 | 0.0% |
| `e` | a review finding deferred to an issue "Deferred from PR #N" | 236/271 | 87.1% |
| `f` | the `CI` workflow's push run on `main` at M failed | 1/271 | 0.4% |
| `g` | a commit naming the ticket pushed after the merge (GitHub `referenced` event, other than M) | 18/271 | 6.6% |

- `a`: the issue is not T and is not the PR; 623 of the 2873 issues carry `bug`. `a1` rests on 31 distinct issues: 4 of its 57 PR–issue pairs are review-deferred findings (§ 1).
- `b`: later PRs are the merged PRs in the window, not on a `chore/` branch. A fix PR is one whose title opens `fix` or whose body closes an issue labelled `bug` (the label as it stands today). No PR titled `Revert` has been merged in the repository, and no commit since the first counted merge says "This reverts commit".
- `c`: see "How the line signal is read" below.
- `d`: 0 `reopened` events among the 385 tickets (385 `closed` events, one each), at any date.
- `e`, rejected. The signal is the review's, not the merge's: of the 323 deferred-finding issues that name a Pull of the population, 321 were created before the merge, 2 within a day after, none later; 67 carry `bug`. It flags 87.1% of PRs and does not separate failed from passed first review (71/84 against 165/187).
- `f`, nearly empty: 5 failures among 497 push runs on `main` since the first counted merge (445 success, 47 cancelled); the one population PR is `smol-high`.
- `g`, rejected: the events are docs and research commits that name the ticket (0 of 3 read is a defect), and the PR's own merge commit is excluded from it.
- Not measured, and why (each [INFERENCE] from reading the files): a `wontfix` close of the follow-up issue is a fact about the issue; fix-pr dispatches and `head-moved-after-label` refusals in the ledger happen before the merge; the tier-outcomes and member-outcomes rows are written at close-out and hold nothing dated after the merge.

## Per Cell: PRs with the signal / PRs, rate, Wilson 95% interval (§ 2)

| signal | slow-high | task-high | smol-high |
|---|---|---|---|
| `a1` | 10/111 = 9.0% [5.0, 15.8] | 23/108 = 21.3% [14.6, 29.9] | 15/52 = 28.8% [18.3, 42.3] |
| `a1s` | 4/111 = 3.6% [1.4, 8.9] | 12/108 = 11.1% [6.5, 18.4] | 5/52 = 9.6% [4.2, 20.6] |
| `a2` | 15/111 = 13.5% [8.4, 21.1] | 8/108 = 7.4% [3.8, 13.9] | 9/52 = 17.3% [9.4, 29.7] |
| `a3` | 3/111 = 2.7% [0.9, 7.6] | 0/108 = 0.0% [0.0, 3.4] | 0/52 = 0.0% [0.0, 6.9] |
| `b1`, `d` | 0/111 [0.0, 3.3] | 0/108 [0.0, 3.4] | 0/52 [0.0, 6.9] |
| `b2` | 1/111 = 0.9% [0.2, 4.9] | 0/108 [0.0, 3.4] | 0/52 [0.0, 6.9] |
| `b3` | 6/111 = 5.4% [2.5, 11.3] | 4/108 = 3.7% [1.4, 9.1] | 1/52 = 1.9% [0.3, 10.1] |
| `b4` | 8/111 = 7.2% [3.7, 13.6] | 10/108 = 9.3% [5.1, 16.2] | 1/52 = 1.9% [0.3, 10.1] |
| `c14f` (14 d: 125, 161, 52 PRs) | 57/125 = 45.6% [37.1, 54.3] | 77/161 = 47.8% [40.3, 55.5] | 25/52 = 48.1% [35.1, 61.3] |
| `c30f` | 56/111 = 50.5% [41.3, 59.6] | 64/108 = 59.3% [49.8, 68.1] | 27/52 = 51.9% [38.7, 64.9] |
| `c30a` | 78/111 = 70.3% [61.2, 78.0] | 83/108 = 76.9% [68.1, 83.8] | 36/52 = 69.2% [55.7, 80.1] |
| `e` | 99/111 = 89.2% [82.0, 93.7] | 94/108 = 87.0% [79.4, 92.1] | 43/52 = 82.7% [70.3, 90.6] |
| `f` | 0/111 [0.0, 3.3] | 0/108 [0.0, 3.4] | 1/52 = 1.9% [0.3, 10.1] |
| `g` | 6/111 = 5.4% [2.5, 11.3] | 9/108 = 8.3% [4.4, 15.1] | 3/52 = 5.8% [2.0, 15.6] |

### Normalised by lines added (§ 3, § 4)

The lines are those the PR added outside `docs/metrics` and `docs/research`: median 184 per PR over the 383, mean 357.8, maximum 4841; 4 PRs add none. Intervals are percentile bootstraps over PRs, 2000 resamples.

| lines changed by a later PR / lines added | slow-high | task-high | smol-high |
|---|---|---|---|
| within 30 d, any PR (111, 108, 52 PRs) | 5886/35405 = 16.6% [12.6, 20.8] | 6662/50583 = 13.2% [9.7, 16.8] | 2484/15974 = 15.6% [9.8, 22.7] |
| within 30 d, a fix PR | 1330/35405 = 3.8% [2.7, 4.8] | 1247/50583 = 2.5% [1.8, 3.3] | 799/15974 = 5.0% [2.8, 7.7] |
| within 14 d, any PR (125, 161, 52 PRs) | 5453/41317 = 13.2% [9.5, 17.0] | 6646/66184 = 10.0% [7.3, 13.1] | 1873/15974 = 11.7% [6.7, 18.9] |
| within 14 d, a fix PR | 1147/41317 = 2.8% [1.9, 3.8] | 1200/66184 = 1.8% [1.3, 2.5] | 491/15974 = 3.1% [1.8, 4.4] |

| events per 1000 lines added (30 d) | slow-high | task-high | smol-high |
|---|---|---|---|
| `a1` issues naming the PR | 15 → 0.42 [0.17, 0.75] | 25 → 0.49 [0.30, 0.79] | 17 → 1.06 [0.57, 1.77] |
| `a1` + `a2` issues | 33 → 0.93 [0.53, 1.46] | 33 → 0.65 [0.42, 0.98] | 27 → 1.69 [1.01, 2.70] |
| `b3` later fix PRs naming the PR | 7 → 0.20 [0.06, 0.37] | 5 → 0.10 [0.02, 0.19] | 1 → 0.06 [0.00, 0.22] |

## task-high against slow-high (§ 5)

The comparison is `bootstrapDiffCI` with each PR a unit (`value` = 100 if flagged, `per` 1, `stretch` the Router's own), so a shift hitting both Cells in a stretch cancels. Beside it Fisher exact on the pooled counts, and the same CI with the stretch replaced by the PR's size third (lines added: small 0–71, medium 74–420, large 425–4841; 74, 73, 72 PRs) or by its first-review outcome. "Size explains" is 1 − matched gap / raw gap.

| signal | task-high, slow-high | gap (points) | Fisher p | `bootstrapDiffCI`, run stretch | matched on size | matched on first-review outcome | size explains |
|---|---|---|---|---|---|---|---|
| `a1` | 23/108, 10/111 | +12.3 | 0.01 | [3.32, 22.08] | +11.5 [2.24, 21.07] | +10.6 [1.45, 19.75] | 6% |
| `a1s` | 12/108, 4/111 | +7.5 | 0.04 | [1.29, 14.82] | +7.2 [0.35, 13.93] | +7.5 [0.47, 14.81] | 5% |
| `a2` | 8/108, 15/111 | -6.1 | 0.19 | [-14.32, 1.11] | -6.5 [-14.12, 1.13] | -6.4 [-14.47, 2.11] | none (gap widens) |
| `b3` | 4/108, 6/111 | -1.7 | 0.75 | [-6.76, 3.95] | -2.1 [-7.68, 3.45] | -2.6 [-8.12, 2.05] | none |
| `b4` | 10/108, 8/111 | +2.1 | 0.63 | [-4.87, 9.25] | +1.7 [-5.39, 8.96] | +1.4 [-5.57, 8.97] | 15% |
| `c30f` | 64/108, 56/111 | +8.8 | 0.22 | [-4.6, 20.19] | +6.4 [-4.36, 17.31] | +6.1 [-6.36, 17.87] | 27% |
| `c30a` | 83/108, 78/111 | +6.6 | 0.29 | [-5.13, 17.38] | +4.8 [-4.49, 14.03] | +4.3 [-6.87, 15.74] | 28% |
| `g` | 9/108, 6/111 | +2.9 | 0.43 | [-3.34, 9.84] | +2.8 [-3.91, 9.37] | +3.5 [-2.99, 10.31] | 4% |
| `e` | 94/108, 99/111 | -2.2 | 0.68 | [-9.27, 7.29] | -2.1 [-10.8, 6.65] | -1.9 [-10.64, 7.1] | 0.4% |

`b1`, `d`, `f`: 0 and 0 (gap 0). `b2`: 0 and 1, `a3`: 0 and 3, both gaps negative with an upper end of 0. `c14a` and `c14f` (161 and 125 PRs): +0.3 [-4.85, 16.38] and +2.2 [-3.59, 20.74]; the "size explains" figure for `c14a` (226%) is a ratio of two numbers near zero and means nothing.

Per line, task-high is lower on the fix-PR share of lines (§ 5):

| | task-high | slow-high | gap | `bootstrapDiffCI`, run stretch | size third |
|---|---|---|---|---|---|
| lines changed by a later fix PR / lines added (30 d) | 2.5% | 3.8% | -1.3 pp | [-2.59, 0] | [-2.55, 0.09] |
| lines changed by any later PR / lines added | 13.2% | 16.6% | -3.5 pp | [-8.82, 1.55] | [-8.77, 1.48] |
| `a1` issues per 1000 lines | 0.49 | 0.42 | +0.07 | [-0.27, 0.47] | [-0.31, 0.46] |
| `b3` PRs per 1000 lines | 0.10 | 0.20 | -0.10 | [-0.27, 0.08] | [-0.29, 0.08] |

- Size is a strong predictor of the line signal and of `b3`, and a weak one of `a1`. Rates of `c30f` by size third of the three Cells' 271 PRs: small 14/91, medium 55/90, large 78/90 (AUC of lines added 0.85); `b3`: 0, 1, 10 of 91, 90, 90 (AUC 0.82); `a1`: 8, 15, 25 (AUC 0.64); `e`: AUC 0.55 (§ 5).
- task-high's PRs are a little larger (median 225.5 lines, mean 468.4) than slow-high's (178, 319.0).
- 17 signal variants were compared, and `a1`, `a1x`, `a1s` are three cuts of one. Their p of 0.01, 0.02 and 0.04 are unadjusted; with 17 comparisons none survives a Bonferroni correction (0.01 × 17 = 0.17).
- `a1`'s gap is not the first-review fail rate: matched on first-review outcome it is +10.6 [1.45, 19.75]. Among passed PRs task-high is 13/79 and slow-high 5/91; among failed ones 10/29 and 5/20 (§ 6).

## Failed first review against passed, within Cell (§ 6)

Gap = failed − passed in points, pooled within Cell by `bootstrapDiffCI` with the Cell as the stretch; the last column also matches on the size third. The 271 PRs: failed 84, passed 187.

| signal | failed, passed | within Cell | within Cell and size third |
|---|---|---|---|
| `a1` | 27/84, 21/187 | +18.2 [6.12, 30.24] | +11.6 [-1.26, 24.62] |
| `a1s` | 9/84, 12/187 | +3.4 [-3.17, 11.03] | -1.2 [-8.71, 6.49] |
| `a2` | 13/84, 19/187 | +4.3 [-4.59, 13.79] | -0.1 [-9.96, 10.18] |
| `b3` | 7/84, 4/187 | +8.5 [1.9, 16.15] | +4.9 [-1.85, 12.01] |
| `b4` | 8/84, 11/187 | +6.5 [-1.02, 15.07] | +2.8 [-4.77, 10.56] |
| `c30f` | 60/84, 87/187 | +29.7 [17.45, 41.93] | -1.7 [-12.42, 8.61] |
| `c30a` | 73/84, 124/187 | +25.3 [14.99, 35.1] | +0.3 [-7.16, 7.85] |
| `g` | 2/84, 16/187 | -7.2 [-12.87, -1.27] | -11.2 [-19.34, -3.08] |
| `e` | 71/84, 165/187 | -2.1 [-11.8, 7.55] | -5.8 [-15.36, 3.2] |
| `b1`, `d` | 0/84, 0/187 | 0 | 0 |
| `f` | 1/84, 0/187 | +0.7 [0, 2] | +0.4 [0, 1.18] |

Per added line (30 d), lines changed by a later fix PR: failed 3.8%, passed 2.8%, gap within Cell [-0.74, 2.22] points; by any PR 15.5% against 14.0% [-2.71, 6.44]. Failed PRs are larger: median 442.5 lines (84 PRs) against 105 (187), AUC of size for failing 0.76. The only signal whose within-Cell gap survives the size match is `g`, and its sign is that failed PRs have fewer events (a commit naming the ticket).

## Power, and what the best signal can tell apart (§ 7)

The test is the one in `router-noise.md`: two proportions, 80% power, two-sided 5%; a simulation of 4000 runs per row gave 80.9%, 80.2% and 80.9% at the three gaps below.

The best signal by frequency among those not size-driven or empty is `a1`: base 33/219 = 15.1% (task-high and slow-high, 30-day windows).

| merged PRs per Cell | the other Cell must be at | above the base | or below the base |
|---|---|---|---|
| 20 | 56.3% | +41.2 points (ratio 3.7) | none |
| 50 | 39.8% | +24.7 (2.6) | 0.3% |
| 100 | 31.7% | +16.7 (2.1) | 3.6% |

To tell 15.1% from 20.1%, 25.1% or 30.1% takes 909, 251 or 121 PRs per Cell. The observed gap (21.3% against 9.0%) needs 133. The first-review fail rate on the same PRs, 26.7% against 18.0%, needs 355 per Cell (`router-noise.md` has 286 for 19% against 29%, 135 for 34%, 80 for 39%).

Rates, base and detectable at 20, 50, 100 PRs per Cell, from § 7 (other signals' bases):

| signal | base (task-high + slow-high) | detectable at n = 20 / 50 / 100 |
|---|---|---|
| `a1s` | 16/219 = 7.3% | 45.1% / 28.5% / 21.0% |
| `a2` | 23/219 = 10.5% | 50.0% / 33.4% / 25.7% |
| `b3` | 10/219 = 4.6% | 40.5% / 23.9% / 16.7% |
| `b4` | 18/219 = 8.2% | 46.6% / 30.0% / 22.4% |
| `g` | 15/219 = 6.8% | 44.4% / 27.8% / 20.4% |
| `c30f` | 120/219 = 54.8% | 92.6% / 80.7% / 73.7% |
| `a3`, `b2` | 3/219, 1/219 | 34.3%, 32.3% at n = 20; 10.8%, 8.7% at n = 100 |
| `b1`, `d`, `f` | 0/219 | no event seen |

Pace of the Fit's counted merged PRs per Cell (all generations): slow-high 38.2 per week (125 PRs, 2026-10-11 to 11-03), task-high 24.3 (176, to 12-01), smol-high 25.2 (52, 10-12 to 10-26). So 20, 50 and 100 PRs take 0.5, 1.3, 2.6 weeks at slow-high's pace and 0.8, 2.1, 4.1 at task-high's, plus 30 days for the window.

## Hand check (§ 8, `--sample`, `--census`)

I read the evidence of 33 PRs drawn with a seeded PRNG (`a1` 12, four per Cell; `a2` 4; `b3` 6; `c30f` 8; `g` 3) and, beside them, every PR `a1` flags (48, 12 of them in the sample). For the issues and PRs that decide a verdict I read their text (#4211, #4359, #4117, #4272, #3431, #3768, #4229, PRs #4022, #4040, #3775, #3509, #4395, #3394, #3396, #3732, #4197, #3629); for the rest, the naming line and its title. `real` = the signal marks a defect in what that PR merged or left broken; `partial` = the PR is part of the chain but the defect is elsewhere or process-only; `no` = the PR is named as an example, a data row or a counter-case. One reader, no second one, and the verdicts are mine.

| set | read | real | partial | no | real rate |
|---|---|---|---|---|---|
| sample, all signals | 33 | 3 | 7 | 23 | 9.1% [3.1, 23.6]; real or partial 30.3% |
| `a1` census (every PR `a1` flags) | 48 | 3 | 7 | 38 | 6.3% [2.1, 16.8]; real or partial 20.8% |
| `a1` census, slow-high / task-high / smol-high | 10 / 23 / 15 | 0 / 2 / 1 | 2 / 4 / 1 | 8 / 17 / 13 | 0% / 8.7% / 6.7% |
| sample `a2` | 4 | 1 | 1 | 2 | |
| sample `b3` | 6 | 1 | 2 | 3 | |
| sample `c30f` | 8 | 1 | 2 | 5 | |
| sample `g` | 3 | 0 | 0 | 3 | |

The real ones: #3415 (the sibling-key reclaim it wired into phase 0 deletes whole keys holding OPEN PRs, "the age-only shortcut #3415 shipped"), #3553 (the `unset CI` it added is a no-op in the omp bash tool), #4144 (its review's residual: finisher-audit reads a commit past the pin clean when the pin carries the same patch at another position); `a2` #3335 (the collision scan `pull.mjs` took over misses a brief path below the repo root); `b3` #3381 (two PRs titled "PR #3381 review:" fix pins in files it added); `c30f` #3321 (fix PRs #3732, #3928 and #4197 changed its lines at 6.8, 12.7 and 17.7 days; #3732 and #4197 repair `settle --from-report`, the verb it added).

What the 38 `no`s of `a1` are: a table of Pull rows (#3704 names 5 PRs), a list of PRs that did or did not use a placeholder (#4101 names 9, finds no instance), a count of PRs that closed or did not close their tickets (#4229, #4167), a ledger row used as a reproduction fixture, two PRs that collided, a CI run that passed. Two examples of why `c30f` is not read as a defect: #3766 had 11 lines changed within 0.3 days by #3775, whose own ticket says the hole it closes "predates" #3766; #3734's one changed line is a prose pointer reworded by an unrelated ledger PR.

## What it would cost to collect a usable signal

Nothing in the record names the PR a fix repairs in a form that can be counted. A `bug` issue names a PR mostly as an example (§ 8), the PR bodies that say "caused by" or "regression" are 1 of 271, and a revert has not happened since the first counted merge. The line signal is a function of size. What the data gives for a signal that would count only a PR's own defects:

- Frequency [INFERENCE from the hand check]: `a1`'s real hits are 3/271 = 1.1%, real or partial 10/271 = 3.7%. The `c30f` sample puts 1 real in 8 on a flag that is 54.2% of PRs, which is about 6.8% of PRs, with a Wilson interval on the 1 of 8 of [2.2%, 47.1%], so the figure is anywhere from 1% to 26%.
- At a base of 1.0%, 2.0%, 3.7%, 5.0%, 10.0%: 100 PRs per Cell detect a Cell at 10.0%, 12.1%, 15.2%, 17.4%, 25.0%; 20 per Cell only 33.5%, 35.6%, 38.9%, 41.3%, 49.3%. A doubling takes 2319, 1141, 600, 435, 199 PRs per Cell, which is 95.3, 46.9, 24.7, 17.9, 8.2 weeks at task-high's pace (§ 7).
- What would have to exist [INFERENCE, a design, not observed]: each fix PR (207 of the 497 PRs merged since 2026-10-11, 41.6%, about 4 a day) states the PR or ticket it repairs, or "none", as a line a script can read; a reader checks the claim, as the hand check did (69 verdicts for this note); and the Fit waits 30 days after the Nth merge of a Cell. That is an extra field on about 4 PRs a day and a check on each, to buy a signal that cannot separate Cells at 20 per Cell and that needs 435 PRs per Cell (18 weeks of task-high merges) to see a doubling of a 5% base.
- For comparison, the first-review fail rate already in the Fit separates task-high from slow-high at 355 PRs per Cell (26.7% against 18.0%). A post-merge signal at a 5% base needs 435 per Cell for a doubling, at 15.1% (`a1`'s base, whose flags are mostly not defects) 121 for +15 points.

## How the line signal is read

- Tool: `git log --first-parent --diff-merges=first-parent -p -U0 -M`, once over the 497 first-parent commits from the first counted merge to `b19469e8`. A merge commit is diffed against its first parent, which is what its PR contributed. All 497 are PR merges (subject `Merge pull request #n`), none a direct push (§ 0).
- Lines the PR added are the `+` ranges of M's diff. Each later first-parent commit C within the window removes the tracked lines its hunks cover (`-U0` old ranges) and shifts the others by the hunks' size difference; a rename (`-M`) moves the file's tracked lines. A line dies at the first commit that covers it. C is counted as a fix PR by its `Merge pull request #n` subject and the fix-PR rule above.
- Excluded from "added": `docs/metrics` and `docs/research` (every close-out rewrites them).
- Check (§ 9): for 15 PRs drawn with the seed, the lines standing at the window's end by the tracker (2970 lines over 95 files) equal those `git blame --first-parent` attributes to M, 2970; exact on all 15 PRs, none of their files renamed or deleted.
- Error modes: a reflowed or whitespace-only line counts as changed; a block moved to another file counts as deleted; a line covered by a hunk that re-adds the same text counts as changed; a line is charged to the first later PR that covers it, whether that PR repairs the line or edits it for its own purpose; "fix PR" by title or by a ticket labelled `bug` today is a loose test. The hand check found the last the common case (#3766, #3734, #3915, #3824, #3287 were all no).

## Caveats

- The 30-day windows are complete for 271 of 383 PRs: all of smol-high (52), 111 of 125 of slow-high, 108 of 176 of task-high; the 68 task-high PRs merged after 2026-11-01 are not in these figures. The bootstrap pools within stretches (a week and a plugin version), but the Cells are not matched on the ticket, only on the size third and the first-review outcome.
- The `bug` label and "fix PR" are read as the repository stands on 2026-12-08, not at the merge.
- The snapshot keeps only the lines of a body or comment that name a `#number`; a naming that sits on a line with no `#n` or `/pull/n` is not seen.
- `a1` and the hand check measure a population of the fleet's own retrospective issues: many name PRs in lists. The 12.3-point task-high gap on it cannot be read as more defects: the same events normalised by lines are 0.49 against 0.42 per 1000 lines [-0.27, 0.47], and 27 of the 48 flagged PRs are named only by umbrella issues. On `a1s` (without them) the gap is +7.5 [1.29, 14.82], still positive, and the hand check did not judge `a1s` apart from `a1`.
- The hand check reads 48 of 48 for `a1` but 3 to 8 for each of the others; their real rates carry Wilson intervals 44 to 65 points wide (`a2` [4.6, 69.9], `b3` [3.0, 56.4], `c30f` [2.2, 47.1], `g` [0.0, 56.1]).
- smol-high's `a1` is 28.8% and its failed-first-review rate 67.3%; it follows the same order as the fail rate, with the same size caveat.

## Prior notes

- `router-noise.md`: the two-proportion formula is its; its 19% fail rate against 29% needs 286 PRs per Cell; this note's 18.0% against 26.7% needs 355. Same order of magnitude.
- `router-inputs.md`: task-high against slow-high on 208 Pulls, fail 28/104 against 20/104, gap +7.7 points [-3.8, 19.2], "less than half of the MDE of 16.3 points". Here the gap is 8.7 points [-1.71, 19.91] on 219 Pulls with 30-day windows: the same size, an interval that also contains 0.
- `fail-rate-drift.md`: the fail rate follows the stratum (bug/light 3.4% against 24-38% in heavy and enhancement strata). [INFERENCE] The post-merge line signals follow diff size in a like way: a failed first review and a large diff come together here (AUC 0.76) and size alone moves `c30f` from 15% to 87%.
- The charting note's "known" (nothing in the Fit or the cost guard reads an outcome later than the first review) holds: no signal here is in `pull-attribution.mjs` or `ticket-router.mjs`.
