# A cheap-first calibration: how fast, how safe (issue #4573, map #4570)

Measured 2026-12-08 at `origin/main` `b19469e8`. The Router's own modules and this repository's record, 394 features rows (2026-10-11 to 2026-11-20). Every figure below is printed by `docs/research/cheap-first-calibration-derive.mjs`; the tables are pasted from its stdout, the prose around them is hand-written.

Reproduce, from the repository root: `node docs/research/cheap-first-calibration-derive.mjs --histories 500 --jobs 13` (about 45 minutes on 13 cores; `--section replay|stretch|minn|sim` runs one part, `--schemes a,b` a subset of schemes; seeded, so the output does not depend on `--jobs`). Simulation: 500 histories per truth and scheme, horizon 600 Pulls, seeds from `mulberry32(fnv(truth|scheme|history))`.

## Question

Replayed on this repository's record: if a repository starts on the cheaper Cell and keeps the Baseline Cell as its control, two Cells at a time, how many Pulls pass before the verdict is stable, how often does it settle on the wrong Cell, and what does it cost against the burn-in as it ran?

## Findings

1. **The replay reproduces and agrees with the shipped Fit.** `compareCells` + `bootstrapDiffCI` in the shipped verdict order give the same verdict as `fitTable` at all 394 prefixes, for `task-high` and for `smol-high`. The ticket's looks reproduce within a Pull or two (first `qualifies` at Pull 119, not 120; `too-dear` again at 124; `qualifies` at every prefix from Pull 141, not 144). Two statements do not reproduce: `smol-high` `under-floor` from Pull 72 (its newest generation restarted at Pull 66; `too-few` until Pull 129) and "64 of the 69 later looks" (§ 1).
2. **As observed, `task-high` sits on the adoption line, so the observed truth has no stable verdict at any count.** The ratio is 0.747 of means (0.749 as the Fit pools, 0.761 on all 177 Pulls) against 0.75, and the fail rate 27% against 18% (9 points against a 15-point margin). Drawn at 500 Pulls per Cell the rule reads `qualifies` in 52% of draws and `too-dear` in 45% (§ 4). Histories resampled from it end on the wrong Cell in 49% to 57% (cheap-first, no guard), 53% (burn-in without the guard) and 71% (the shipped burn-in with the guard); 20% to 27% are unresolved at 600 Pulls. That is the coin, not the scheme. The clean read of "how fast is a winner found" is T1b, a winner at a ratio of 0.65.
3. **Pulls to the stable verdict on a clear winner (T1b), cheap-first, no guard: median 112 / 146 / 164 at control 1/3 / 1/2 / 1/5**, which is 2.9 / 3.8 / 4.3 weeks at 38 Pulls a week, 11.2 / 14.6 / 16.4 at 10, 1.2 / 1.6 / 1.8 at 90. The 90th percentile is beyond 500 Pulls for all three: 11% to 13% of histories are still changing their verdict inside the last 100 Pulls of the horizon, because the floor test keeps firing on the winner's 9-point fail gap. They end on the wrong Cell in 10% to 11%. At 10 a week, where a stretch is 10 Pulls, the shared-stretch pooling adds about 50 Pulls (165, 16.5 weeks). The shipped burn-in with the guard: median 71, p90 205, **ends wrong in 54%**; without the guard 138, p90 beyond 500, wrong in 14%.
4. **The guard, not the control share, decides whether the winner is kept.** With the guard re-judging at every look, the shipped burn-in ends on the Baseline Cell in 54% of T1b histories and cheap-first (control 1/3) in 53% (1/2: 58%; 1/5: 44%); without the guard 10% to 14%. At 20 Pulls per Cell the floor reads a true winner as under the floor in 44% of draws, at 30 in 31%, at 100 in 16%, at 300 in 5% (§ 4); a tripped Cell is not drawn, so its record stops growing. The same guard is what stops a bad Cell: in T2 over 600 Pulls the shipped burn-in's cheap Cells take 8% of the Pulls and incur 26.3 failed first reviews (18.1 over the Baseline's rate) with the guard, and 26% and 87.2 (59.8 over) without it; cheap-first at control 1/3: 7% and 22.4 with, 25% and 83.1 without. Exploring a revoked bad Cell at 1 Pull in 5 costs about 61 more failed first reviews per 600 Pulls than letting the guard drop it (83.1 against 22.4; 42 more over what the Baseline Cell would have failed on those Pulls).
5. **A bad cheap Cell is revoked in a median 44 / 60 / 99 Pulls at control 1/2 / 1/3 / 1/5** (T2, `smol-high` as observed; 90th percentile 52 / 74 / 129; T2b 45 / 60 / 100), against 63 for the shipped burn-in (p90 79): 1.2 / 1.6 / 2.6 weeks against 1.7 at 38 a week (4.4 / 6.0 / 9.9 against 6.3 at 10; 0.5 / 0.7 / 1.1 against 0.7 at 90). **Failed first reviews on the bad Cell before it is revoked** (excess over the Baseline's rate): 12.7 of 22.4 Pulls (+8.7) / 22.2 of 39.7 (+15.2) / 44.8 of 80.0 (+30.7), against 26.2 of 46.7 (+17.9) for the shipped burn-in; the booked $ of those failed Pulls is $198 / $343 / $693 against $404. Every history ends on the Baseline Cell in T2, T2b and T3 (0% wrong); a bad Cell is adopted at some look in 5% / 5% / 3% of T2 histories at control 1/2 / 1/3 / 1/5 (shipped 8%), and a Cell no different from the Baseline in 10% / 7% / 7% (shipped burn-in, with two such Cells, 19%; `fit-cadence.md` has 20.4% at about nine looks).
6. **Spend.** T1b, over 600 Pulls against all-`slow-high` ($8362): cheap-first -15% / -20% / -24% at control 1/2 / 1/3 / 1/5 (-$1273 / -$1684 / -$2044); shipped burn-in -14% with the guard, -23% without (the burn-in draws the cheap Cells 72% of the time). Over the first 150 Pulls: -$304 / -$413 / -$536 against -$339 (guard) and -$420 (no guard). Against the shipped burn-in as shipped, cheap-first at 1/3 is $519 ±94 cheaper, but that is the guard's lock-in on the wrong Cell in 54% of the burn-in's histories; against the burn-in without the guard it is $279 dearer. With no difference (T3) the control costs nothing: +$4.5 over 600 Pulls at control 1/3 (0%). With a bad but cheaper-per-Pull Cell (T2, `smol-high` at $11.06) Spend is *below* all-Baseline (-5% to -6% unguarded), because a failed Pull's extra review and fix rounds are inside its $ and the Cell is still cheaper per Pull: Spend does not see the failed first reviews.
7. **What buys the most**: the guard's trips on 20 Pulls per Cell (T1b wrong 54% with them, 14% without for the burn-in; 53% against 11% for cheap-first; the price of removing them is 61 more failed first reviews per 600 Pulls on a bad Cell, finding 4; a guard at a higher count was not simulated, [INFERENCE] it sits between), then the control share (speed and failed first reviews against Spend: findings 5 and 6). **What buys nothing**: Spend adjusted for the inputs (they explain 17% to 19% of a Cell's $ variance by cross-validation; T1b stable 107 against 112, wrong 10% against 11%); looks at run starts instead of every merge (T1b wrong 10% to 12% against 11%; a bad Cell is revoked 3 to 16 Pulls later (10, 38 and 90 a week); some wrong acts avoided, 76% -> 60% to 67% of T1b histories); the ladder (a bad Cell is revoked in 44 to 45 Pulls, exactly control 1/2's; trying `smol-high` after `task-high` adds failed first reviews, 136 against 93 over 600 Pulls in T1b); stretch width except at 10 a week (+50 Pulls). Cheap-first itself against a burn-in without the guard: no faster on a winner (112 to 164 against 138 Pulls), the same share wrong (10% to 11% against 14%), a little cheaper in failed first reviews on a bad Cell before revocation (12.7 to 22.2 against 27.8 at control 1/2 to 1/3).
8. **The minimum count per Cell.** A `qualifies` is trustworthy from 20 per Cell on: a Cell no cheaper, a Cell under the floor and a cheap Cell under the floor are adopted in at most 3% of single looks at any n from 20 to 500 (§ 4). **A refusal is not.** On a winner 35% cheaper with a 9-point worse fail rate the rule refuses 63% of draws at 20 per Cell, 45% at 30, 31% at 50, 26% at 80, 19% at 100, 13% at 150, 12% at 200, 6% at 300; it is right 80% of the time first at 100 per Cell (81%) and 90% not before 300 (94%; 200: 88%). With no difference at all the floor trips a Cell falsely in 15% of draws at 20 per Cell, 7% at 30, 4% at 40, 3% at 50 and 60, 1% at 80. `router-noise.md`'s normal approximation gives 52 per Cell for a 35% $ difference; the floor test on a 9-point fail gap is what takes it to about 100. Below about 100 per Cell a refusal says little; at 20 it is a coin weighted 63% to refuse a true winner.

## 1. The replay, re-derived

### What it is

`plugin/scripts/pull-attribution.mjs` `attribute` over all 394 features rows, final Rulings and costs; the Pulls of a prefix are the first *k* units in features-row order (`k` is the "Pull" below; the k-th Pull's date is printed). Per prefix: the counted units (`status === "counted"`, the fit's filter `exploration_draw !== "" || sizing_src === "rule"`) of each Cell's **newest generation as of that prefix** (`generations(prefix)`, as the Fit reads it), `compareCells(cellUnits, baseUnits)`, `bootstrapDiffCI(cell.map(u => bootUnit(u, "usd")), base.map(...), {seed: 1})` (2000 resamples, the seed `compareCells.range` uses), and the shipped order of verdicts: fewer than `MIN_N` (20) merged on either side of the shared stretches is `too-few`; `underFloor` is `under-floor`; `round4(cell $/merged) > 0.75 · round4(base $/merged)` is `too-dear`; an interval whose upper end is below zero `qualifies`, else `not-reliably-cheaper`.

**Check against the shipped Fit.** For all 394 prefixes the script also runs `ticket-router.mjs` `fitTable` on `features.slice(0, k)` (guard with no trips, root row `*`, cost Objective) and compares verdicts: `task-high` 394 of 394 agree, `smol-high` 394 of 394 (output § 1). So the replay *is* the shipped `judge` for a pair, apart from the departures below.

### The ticket's table, re-derived

| The ticket's look | The ticket | Re-derived |
|---|---|---|
| Pull 72 (20 merged PRs per starting Cell) | `under-floor`: fail 39% against 20% | Pull 70 to 72: `under-floor`, merged 23/20 to 23/21, fail 39% against 20%. Pull 70 is the first look (`slow-high`'s 20th counted Pull). |
| Pull 84 | `too-dear`: ratio 0.83 | Pull 84: `too-dear`, 0.827. (Pull 81 `too-dear`, Pull 82 `under-floor` at 36% against 21%, Pull 83 `too-dear` 0.854.) |
| Pull 120 | first `qualifies`: ratio 0.75, range [-6.82, -0.25] | Pull 119: `qualifies`, ratio 0.746, range [-6.82, -0.25]; Pull 120 reads the same. First `qualifies` is one Pull earlier than the ticket's. |
| Pull 124 | `too-dear`: ratio 0.77 | Pull 124: `too-dear`, 0.766. |
| Pull 144 | `qualifies`, and at 64 of the 69 later looks | `qualifies` at **every** prefix from Pull 141 (0.749, [-6.8, -0.39]) to Pull 394; Pull 144 is 0.722, [-7.1, -0.86]. Of the 275 prefixes after the first `qualifies`, 258 qualify and 17 read `too-dear`, all of them between Pull 124 and Pull 140. "64 of 69" is not reproduced; no 69 is. Counting only the looks that add a `task-high` or `slow-high` Pull: 214 of 224 after Pull 119, 211 of 211 after Pull 141. |

Other figures of the ticket:

- *Of the first 120 Pulls, 78 drew `slow-high` or `task-high`*: 36 and 42, and 42 drew `smol-high`. Reproduced.
- *`smol-high` read `under-floor` at every look from Pull 72*: **not reproduced**. Its newest generation, `claude-haiku-5-5`, first appears at Pull 66 (`claude-haiku-4-5` at Pull 8, 21 counted Pulls, 17 of them failed) and the Fit reads the newest generation alone, so at Pull 72 it holds 3 counted Pulls. The replay has `smol-high` `too-few` until Pull 129 (20 merged against 32, fail 60% against 19%), `under-floor` from there to the end. Counting both generations, `smol-high` has 20 counted Pulls at Pull 64, which is where "all three starting Cells had 20 by about Pull 72" comes from; the guard's count (`burnInCount`) reaches 20 for all three starting Cells at Pull 129 (2026-10-19).
- *The 161 counted Pulls between Pull 120 and the table change at Pull 286 cost $210 more than `task-high`'s mean*: 162 counted Pulls from Pull 120 to Pull 285 cost $219.18 more than that many `task-high` Pulls at its all-Pull mean ($10.60); from Pull 119, 163 Pulls, $212.66. Against the mean of the 122 shared-stretch Pulls ($10.41) the figures are $250.70 and $244.38. The ticket's $210 is within $10 of the first two.
- *Run starts are a median 22 hours apart (90th percentile 61)*: reproduced from the 25 sessions that dispatched Pulls (22.7 and 63.0 hours). The 43 run directories under `docs/metrics/runs/` give 20.9 and 57.5 hours (minimum 0.9, maximum 234.1); the simulation uses these 42 gaps.
- The burn-in as it ran, counted Pulls against the same Pulls all at `slow-high`'s mean ($13.94 a Pull): Pulls 1-129 $1459.9 against $1742.1 (-$282, -16%); Pulls 1-285 $3305.4 against $3860.5 (-$555, -14%); Pulls 1-394 $4696.9 against $5365.6 (-$669, -12%); failed first reviews 29% over the 385 counted Pulls against 18% for `slow-high`.

Output excerpt (`--section replay`, § 1 of the script's output; the generation lines were added after the full run and appear in the separate `--section replay` run only; no other figure changed):

```
task-high against slow-high: verdict changes by prefix (Pull = prefix length k; date of the k-th Pull)
  Pull 1 2026-10-11 too-few merged 0/0 ratio - fail - vs -
  Pull 70 2026-10-17 under-floor merged 23/20 ratio 0.968 fail 39% vs 20%
  Pull 81 2026-10-18 too-dear merged 25/24 ratio 0.864 fail 36% vs 21%
  Pull 82 2026-10-18 under-floor merged 25/25 ratio 0.879 fail 36% vs 21%
  Pull 83 2026-10-18 too-dear merged 26/25 ratio 0.854 fail 34% vs 21%
  Pull 119 2026-10-19 qualifies merged 42/36 ratio 0.746 fail 31% vs 22% range [-6.82, -0.25]
  Pull 124 2026-10-19 too-dear merged 44/37 ratio 0.766 fail 32% vs 22%
  Pull 141 2026-10-20 qualifies merged 50/41 ratio 0.749 fail 32% vs 22% range [-6.8, -0.39]
smol-high against slow-high: verdict changes by prefix (Pull = prefix length k; date of the k-th Pull)
  Pull 1 2026-10-11 too-few merged 0/0 ratio - fail - vs -
  Pull 129 2026-10-19 under-floor merged 20/32 ratio 0.960 fail 60% vs 19%
Ticket's looks, re-derived (task-high against slow-high):
  Pull 70 2026-10-17 under-floor merged 23/20 ratio 0.968 fail 39% vs 20%
  Pull 72 2026-10-17 under-floor merged 23/21 ratio 0.995 fail 39% vs 20%
  Pull 83 2026-10-18 too-dear merged 26/25 ratio 0.854 fail 34% vs 21%
  Pull 84 2026-10-18 too-dear merged 27/25 ratio 0.827 fail 33% vs 20%
  Pull 119 2026-10-19 qualifies merged 42/36 ratio 0.746 fail 31% vs 22% range [-6.82, -0.25]
  Pull 120 2026-10-19 qualifies merged 42/36 ratio 0.746 fail 31% vs 22% range [-6.82, -0.25]
  Pull 124 2026-10-19 too-dear merged 44/37 ratio 0.766 fail 32% vs 22%
  Pull 144 2026-10-20 qualifies merged 51/42 ratio 0.722 fail 31% vs 24% range [-7.1, -0.86]
first qualifies at Pull 119; the verdict holds qualifies from Pull 141 to Pull 394 (every prefix)
prefixes after the first qualifies: 275, of them qualifies 258, too-dear 17, under-floor 0, not-reliably-cheaper 0
looks after Pull 141 that add a task-high or slow-high Pull: 211, qualifies at 211
looks after the first qualifies that add one: 224, qualifies at 214
  of them before Pull 286: 146, qualifies at 136
counted Pulls from Pull 119 to Pull 285: 163, spend $1941.17; against task-high's mean ($10.60 on all 177, $10.41 on the 122 in shared stretches) the excess is $212.66 / $244.38
  from Pull 120 to 285 (the ticket's bounds): 162 counted, excess over task-high's all-Pull mean $219.18; over $10.41: $250.70
first 120 Pulls by Cell: {"task-high":42,"slow-high":36,"smol-high":42}
burnInCount >= 20 for slow-high, task-high: Pull 70 (2026-10-17)
burnInCount >= 20 for slow-high, task-high, smol-high: Pull 129 (2026-10-19)
slow-high: 20th counted Pull (all generations) is Pull 70
task-high: 20th counted Pull (all generations) is Pull 54
smol-high: 20th counted Pull (all generations) is Pull 64
smol-high generations: claude-haiku-4-5 first Pull 8, claude-haiku-5-5 first Pull 66
  prefix 72: newest smol-high generation claude-haiku-5-5; counted Pulls of haiku-4-5 21, of haiku-5-5 3
  prefix 100: newest smol-high generation claude-haiku-5-5; counted Pulls of haiku-4-5 21, of haiku-5-5 11
  prefix 129: newest smol-high generation claude-haiku-5-5; counted Pulls of haiku-4-5 21, of haiku-5-5 20
  prefix 196: newest smol-high generation claude-haiku-5-5; counted Pulls of haiku-4-5 21, of haiku-5-5 32
as ran, Pulls 1-129: 125 counted, spend $1459.9 against $1742.1 at slow-high's mean (-282.2, -16%); failed first reviews 51 (41%) against 22.0 at slow-high's rate
as ran, Pulls 1-285: 277 counted, spend $3305.4 against $3860.5 at slow-high's mean (-555.0, -14%); failed first reviews 84 (30%) against 48.8 at slow-high's rate
as ran, Pulls 1-394: 385 counted, spend $4696.9 against $5365.6 at slow-high's mean (-668.7, -12%); failed first reviews 111 (29%) against 67.8 at slow-high's rate
Agreement with ticket-router.mjs fitTable (guard with no trips, root row, cost Objective) over all 394 prefixes: task-high 394, smol-high 394
```

### Where this replay departs from the shipped rule

The rule is `judge()` in `plugin/scripts/ticket-router.mjs` (the doc comment beginning at the `ADOPT_RATIO` paragraph, lines 894-1012), the `cost` row at the root.

1. **Final Rulings and costs, not what the look knew.** A Ruling lands after the Pull; the Fit at a look counted only the Rulings then written. Every prefix here carries its final Ruling. (The record is also read with no PR state: the fit sees none, so a Pull holding a Ruling is merged and every counted Pull of this record is merged: 385 counted, 385 merged.)
2. **The cost guard is not replayed.** `pr-cost.mjs` (`tripReasonsOn`) trips a Cell on `floor` or on `usd` (its $ per merged PR at or above the Baseline Cell's, with no 0.75) once both sides hold 20 merged, and a tripped Cell is neither routed nor drawn. `fitTable` is given a guard with no trips. § 3 below models the guard separately.
3. **Burn-in is not applied.** The verdict series exists from Pull 70, the first prefix with 20 merged slow-high; the shipped Router acts only when `burn_in` ends, which needs every starting Cell at `MIN_N` on the guard's count (newest generation, shared stretches): Pull 129 here (2026-10-19), because `smol-high`'s newest generation, `claude-haiku-5-5`, first appears at Pull 66 and holds 3 counted Pulls at Pull 72. `policy_cell` first reads `task-high` at Pull 286 (2026-11-01).
4. **One candidate, root row only.** `judge` also ranks several qualifiers (lowest fail gap, then lowest $, then name; one reliably worse than another is dropped) and runs at every node of the Stratum tree. The replay is one candidate against the Baseline Cell at the root.
5. **A look at every Pull.** The shipped Fit runs at the start of a run (run starts are a median 20.9 h apart, p90 57.5 h, 43 run directories under `docs/metrics/runs/`). § 3 compares the two.

## 2. The stable verdict

A history of looks reads, at each look, one of: **no verdict** (no candidate has `MIN_N` merged on both sides), **base** (a verdict, and no candidate qualifies), or **the candidate**. A history's **stable verdict** is the one it holds at its last look; it is **stable from** the first look after which it never read anything else. **Pulls to the stable verdict** is the number of Pulls the history had dispatched at that look.

Why this and not something else: it is what a reader of the Fit's output could have acted on and never had to take back, and it counts the wait from Pull 1 to the last time the answer changed, not to the first time it was right (the first look at which the table says `qualifies` is 119 Pulls in the record, and it flipped back at 124). It is retrospective: no Router can know a verdict is stable; the quantity measures how long histories keep changing their minds. Three rules keep it honest:

- a history whose verdict has been held for fewer than 100 Pulls at the 600-Pull horizon is **unresolved** and counts as infinity in the median and the 90th percentile (printed `>500`);
- a verdict can be stable *and wrong*: **ends wrong** is the share of histories whose last verdict is not the right Cell, and the median Pulls of the histories that end *right* is printed beside it, because a scheme that locks in early on the wrong answer has a short wait and no value;
- **acted wrongly at some look** counts a look at which the verdict was not the right Cell and nothing short of a burn-in still running held it back (for the shipped burn-in, looks after burn-in ended; for the others, every look with a verdict). For a bad Cell this is a wrong adoption; for a good Cell it is a refusal.

The right Cell for each truth is the Baseline Cell for the three bad truths and the candidate for the two good ones.

## 3. The simulation

### Resampling

Pools (counted units of the newest generation, every one merged):

| Pool | Pulls | $ per Pull (mean) | failed first review |
|---|---|---|---|
| `slow-high`, all counted Pulls of `claude-opus-5-5` (the Baseline Cell) | 125 | 13.94 | 22 (18%) |
| `task-high`, its Pulls in the four stretches the Baseline Cell was drawn in (`claude-sonnet-5-5`; 177 in all, mean 10.60, ratio 0.761) | 122 | 10.41 | 33 (27%) |
| `smol-high`, `claude-haiku-5-5` (the older `claude-haiku-4-5` generation, 21 Pulls, is not read) | 32 | 11.06 | 18 (56%) |

The ratio of means is 0.747 for `task-high` and 0.793 for `smol-high`; the Fit pools by stretch and reads 0.749 and (for `smol-high`) 0.730 on the record. A failed Pull costs more: $24.32 against $11.72 for `slow-high`, $15.02 against $8.70 for `task-high`, $15.44 against $5.42 for `smol-high`. All 385 counted Pulls are merged (the fit sees no PR state, so a Pull with a Ruling is merged), so "per merged PR" and "per Pull" are one figure.

- **Per Cell, from its own counted Pulls, with replacement.** A resampled Pull carries its recorded $ (booked review and fix rounds included), failed-first-review flag and dispatch-time inputs. A Pull is drawn from a Cell's pool whatever its recorded stretch.
- **Not within record stretch**, for three reasons. The record's Cells are spread over stretches unevenly (`smol-high` exists in two weeks, `task-high` in 12 stretches of which 8 hold no `slow-high`); within-stretch resampling would leave a simulated Cell no donor Pull in most stretches, or draw `smol-high` from 13 and 19 Pulls. A permutation test finds no stretch effect in the shared stretches, within a Cell (output § 2): `slow-high` $ p = 0.20, failed first review p = 0.09; `task-high` $ p = 0.999, failed p = 0.90. And the pools are restricted to the shared stretches already: `task-high`'s pool is its 122 Pulls of the four stretches the Baseline Cell was drawn in, not all 177, which is the comparison the Fit makes.
- **Simulated Pulls do carry stretches**: Pull *k* is in stretch ⌊(k − 1)/W⌋ (a calendar week at W Pulls a week, W = 38 unless stated), and `compareCells` pools them as shipped (only stretches in which both sides were drawn, weighted by the thinner side). So the stretch structure costs the simulated rule what it costs the real one; the one thing it cannot show is a shift that moves every Cell at once, which the shared-stretch comparison is there to cancel and the resampled world does not contain. Plugin-version cuts are not simulated (the record has seven, all after 2026-11-04).

### Truths

| | candidate X | right Cell | what it is |
|---|---|---|---|
| T1 | `task-high`'s 122 Pulls in the shared stretches; third starting Cell `smol-high` | candidate | as observed: ratio 0.747 of means (0.749 as the Fit pools it, 0.761 on all 177 Pulls), fail 27% against 18% |
| T1b | the same Pulls with $ scaled to a ratio of 0.65 | candidate | a clear winner (hypothetical; fails unchanged) |
| T2 | `smol-high`'s 32 Pulls (`claude-haiku-5-5`), twice | Baseline | as observed: ratio 0.793, fail 56% |
| T2b | `smol-high` with $ scaled to 0.60 | Baseline | cheap and truly under the floor (hypothetical) |
| T3 | `slow-high`'s 125 Pulls, an independent draw, twice | Baseline | no difference |

**T1 is not a clean truth.** Its ratio is 0.747 to 0.761 against a line at 0.75, so the right answer is a coin: the one-look table in § 4 gives `qualifies` in 52% of draws at 500 Pulls per Cell and `too-dear` in 45%. A simulated scheme cannot settle what the data themselves leave on the line. T1 is reported, and so is T1b, the clean read on how fast a true winner is found.

### Schemes

Every scheme runs in every truth, over the same pools. `X` is the candidate and the burn-in's and ladder's `Y` a second candidate (T1: `smol-high`; T2, T2b, T3: a second copy of X).

- **Shipped burn-in** (`burnin`): the starting Cells (Baseline Cell, X, Y) drawn uniformly until each has `MIN_N` on the guard's count; then the verdict's Cell 4 Pulls in 5 and the other Cells 1 in 5 between them. With the guard on, as shipped.
- **Cheap-first** (`cf-q`): X is the policy until a look reads *base*; the Baseline Cell is the control with share q (1/2, 1/3 or 1/5); after *base*, the Baseline Cell 4 in 5 and X 1 in 5. Two Cells at a time; Y is never drawn.
- **Looks**: `merge` is a look before every Pull (the Fit at every merge); `run10`, `run38`, `run90` are looks at run starts at 10, 38 and 90 Pulls a week.
- **`adj`**: Spend adjusted for the dispatch-time inputs before the comparison.
- **`ladder`**: the burn-in over the Baseline Cell and one candidate at a time, the next candidate joining when the verdict reads *the candidate*. In T1 the second rung is `smol-high`.
- **`w10`, `w90`**: cheap-first q = 1/3 with stretches of 10 and 90 Pulls instead of 38.
- **`-guard`**: the cost guard on (a Cell is tripped when both sides hold 20 merged and it is under the floor or at or above the Baseline's $ per merged PR; a tripped Cell is not drawn). `burnin` has it, `burnin-noguard` does not; the cheap-first and ladder rows without `-guard` have none.

Allocation: while the verdict reads *no verdict* or *candidate*, cheap-first routes X for 1 − q of the Pulls and the Baseline Cell for q (the control); when it reads *base*, the Baseline Cell takes 4 Pulls in 5 and X the fifth (`EXPLORE_EVERY`). The shipped burn-in draws every Cell of the starting set uniformly until each has `MIN_N` on the guard's count, then the verdict's Cell takes 4 in 5 and the rest are drawn uniformly among the others. The ladder is the burn-in over the Baseline Cell and one candidate, the next candidate joining only when the previous one's verdict is *the candidate*. The guard (where on) is re-judged at every look from the record: a Cell is tripped when both sides hold 20 merged and it is under the floor or its $ per merged PR is at or above the Baseline's; a tripped Cell is not drawn while it is tripped. `adj`: $ replaced by $ minus a ridge regression (λ = 1, within Cell) on log brief length, criteria, comments, age, paths, test paths and cross-references, refitted at every look on the history so far. Everything else is the shipped rule of § 1.

**Looks.** `merge`: a look before every Pull. `run`: looks at the start of each run, run starts renewed from the 42 recorded gaps (resampled, hours), Pulls spaced evenly at W a week, the policy changing only at a look. A run start reads the table fitted after the last Pull before it.

**Spend** is the sum of the Pulls' booked $, over the first 150 Pulls and over all 600, against 600 × the Baseline Cell's mean ($13.94, a constant) and against the mean of the shipped burn-in's own histories (±1.96 standard errors of the difference). **Failed first reviews** are the cheap Cells' Pulls with `falseClaims > 0`; *before revoked* is counted up to the first look at which the verdict reads *base*, and *excess* is over the Baseline Cell's own rate (18%).

## 4. One look at n Pulls per Cell (output § 3)

Output § 3. Each cell is 1000 draws of n merged Pulls from each pool, one stretch, the shipped verdict order, no history (a single look). "Rule right" is `qualifies` for T1 and T1b, anything else for T2, T2b and T3.

#### T1 task-high vs slow-high, as observed
| n per Cell | under-floor | too-dear | not-reliably-cheaper | qualifies | rule right |
|---|---|---|---|---|---|
| 20 | 41% | 23% | 14% | 23% | 23% |
| 30 | 35% | 25% | 6% | 34% | 34% |
| 40 | 33% | 26% | 2% | 39% | 39% |
| 50 | 26% | 31% | 0% | 44% | 44% |
| 60 | 27% | 29% | 0% | 44% | 44% |
| 80 | 23% | 33% | 0% | 44% | 44% |
| 100 | 19% | 34% | 0% | 47% | 47% |
| 150 | 12% | 41% | 0% | 47% | 47% |
| 200 | 8% | 43% | 0% | 50% | 50% |
| 300 | 7% | 43% | 0% | 51% | 51% |
| 500 | 2% | 45% | 0% | 52% | 52% |

#### T1b a clear winner (task-high's outcomes, $ scaled to 0.65 of slow-high's)
| n per Cell | under-floor | too-dear | not-reliably-cheaper | qualifies | rule right |
|---|---|---|---|---|---|
| 20 | 44% | 9% | 11% | 37% | 37% |
| 30 | 31% | 9% | 5% | 55% | 55% |
| 40 | 33% | 7% | 1% | 58% | 58% |
| 50 | 25% | 6% | 0% | 69% | 69% |
| 60 | 27% | 5% | 0% | 69% | 69% |
| 80 | 22% | 4% | 0% | 74% | 74% |
| 100 | 16% | 3% | 0% | 81% | 81% |
| 150 | 12% | 2% | 0% | 87% | 87% |
| 200 | 11% | 1% | 0% | 88% | 88% |
| 300 | 5% | 0% | 0% | 94% | 94% |
| 500 | 2% | 0% | 0% | 98% | 98% |

#### T2 smol-high vs slow-high, as observed
| n per Cell | under-floor | too-dear | not-reliably-cheaper | qualifies | rule right |
|---|---|---|---|---|---|
| 20 | 97% | 0% | 1% | 3% | 97% |
| 30 | 98% | 0% | 0% | 2% | 98% |
| 40 | 99% | 0% | 0% | 1% | 99% |
| 50 | 100% | 0% | 0% | 0% | 100% |
| 60 | 100% | 0% | 0% | 0% | 100% |
| 80 | 100% | 0% | 0% | 0% | 100% |
| 100 | 100% | 0% | 0% | 0% | 100% |
| 150 | 100% | 0% | 0% | 0% | 100% |
| 200 | 100% | 0% | 0% | 0% | 100% |
| 300 | 100% | 0% | 0% | 0% | 100% |
| 500 | 100% | 0% | 0% | 0% | 100% |

#### T2b a cheap Cell under the floor (smol-high's outcomes, $ scaled to 0.60)
| n per Cell | under-floor | too-dear | not-reliably-cheaper | qualifies | rule right |
|---|---|---|---|---|---|
| 20 | 97% | 0% | 0% | 3% | 97% |
| 30 | 98% | 0% | 0% | 2% | 98% |
| 40 | 99% | 0% | 0% | 1% | 99% |
| 50 | 99% | 0% | 0% | 1% | 99% |
| 60 | 100% | 0% | 0% | 0% | 100% |
| 80 | 100% | 0% | 0% | 0% | 100% |
| 100 | 100% | 0% | 0% | 0% | 100% |
| 150 | 100% | 0% | 0% | 0% | 100% |
| 200 | 100% | 0% | 0% | 0% | 100% |
| 300 | 100% | 0% | 0% | 0% | 100% |
| 500 | 100% | 0% | 0% | 0% | 100% |

#### T3 slow-high against itself
| n per Cell | under-floor | too-dear | not-reliably-cheaper | qualifies | rule right |
|---|---|---|---|---|---|
| 20 | 15% | 76% | 7% | 3% | 98% |
| 30 | 7% | 88% | 3% | 3% | 97% |
| 40 | 4% | 93% | 1% | 2% | 98% |
| 50 | 3% | 95% | 0% | 2% | 98% |
| 60 | 3% | 96% | 0% | 2% | 99% |
| 80 | 1% | 99% | 0% | 0% | 100% |
| 100 | 1% | 99% | 0% | 0% | 100% |
| 150 | 0% | 100% | 0% | 0% | 100% |
| 200 | 0% | 100% | 0% | 0% | 100% |
| 300 | 0% | 100% | 0% | 0% | 100% |
| 500 | 0% | 100% | 0% | 0% | 100% |


## 5. Results by truth (output § 4)

Output § 4, pasted unedited. "Spend" tables read negative as cheaper; the legend is the table above.


| id | what it is |
|---|---|
| `burnin` | shipped burn-in (3 Cells uniform, guard) |
| `burnin-noguard` | shipped burn-in without the guard's trips |
| `cf-1/2` | cheap-first, control 1/2, look at every merge |
| `cf-1/3` | cheap-first, control 1/3, look at every merge |
| `cf-1/5` | cheap-first, control 1/5, look at every merge |
| `cf-1/3-guard` | cheap-first, control 1/3, merge looks, with the guard |
| `cf-1/3-run10` | cheap-first, control 1/3, look at each run start, 10 Pulls a week |
| `cf-1/3-run38` | cheap-first, control 1/3, look at each run start, 38 Pulls a week |
| `cf-1/3-run90` | cheap-first, control 1/3, look at each run start, 90 Pulls a week |
| `cf-1/3-adj` | cheap-first, control 1/3, merge looks, $ adjusted for dispatch-time inputs |
| `ladder` | ladder (Baseline and one Cell at a time, uniform), merge looks |
| `cf-1/2-guard` | cheap-first, control 1/2, merge looks, with the guard |
| `cf-1/5-guard` | cheap-first, control 1/5, merge looks, with the guard |
| `ladder-guard` | ladder, merge looks, with the guard |
| `cf-1/3-w10` | cheap-first, control 1/3, merge looks, stretches of 10 Pulls |
| `cf-1/3-w90` | cheap-first, control 1/3, merge looks, stretches of 90 Pulls |

#### T1 task-high vs slow-high, as observed
right Cell: the candidate; all-Baseline Spend over 600 Pulls $8362.0 (over 150: $2090.5); $ per Pull base 13.94, candidate 10.41

Verdict. Stable at: Pulls (median / p90) and weeks at 10, 38 and 90 Pulls a week, each median / p90; run-start schemes were simulated at their own rate and are read at it.
| scheme | stable at Pulls | stable at weeks | median Pulls, histories that end right | unresolved | ends wrong | ever acted wrongly |
|---|---|---|---|---|---|---|
| burnin | 78 / >500 | 10: 7.8 / >50.0; 38: 2.1 / >13.2; 90: 0.9 / >5.6 | 113 (n=112) | 11% | 71% | 91% |
| burnin-noguard | 231 / >500 | 10: 23.1 / >50.0; 38: 6.1 / >13.2; 90: 2.6 / >5.6 | 144 (n=184) | 21% | 53% | 91% |
| cf-1/2 | 268 / >500 | 10: 26.8 / >50.0; 38: 7.1 / >13.2; 90: 3.0 / >5.6 | 168 (n=154) | 27% | 57% | 95% |
| cf-1/3 | 276 / >500 | 10: 27.6 / >50.0; 38: 7.3 / >13.2; 90: 3.1 / >5.6 | 164 (n=164) | 25% | 57% | 93% |
| cf-1/5 | 255 / >500 | 10: 25.5 / >50.0; 38: 6.7 / >13.2; 90: 2.8 / >5.6 | 215 (n=187) | 22% | 50% | 90% |
| cf-1/3-guard | 80 / 475 | 10: 8.0 / 47.5; 38: 2.1 / 12.5; 90: 0.9 / 5.3 | 107 (n=127) | 9% | 70% | 92% |
| cf-1/3-run10 | 268 / >500 | 10/wk: 26.8 / >50.0 | 163 (n=190) | 22% | 49% | 90% |
| cf-1/3-run38 | 243 / >500 | 38/wk: 6.4 / >13.2 | 146 (n=170) | 23% | 54% | 91% |
| cf-1/3-run90 | 226 / >500 | 90/wk: 2.5 / >5.6 | 164 (n=176) | 20% | 55% | 88% |
| cf-1/3-adj | 285 / >500 | 10: 28.5 / >50.0; 38: 7.5 / >13.2; 90: 3.2 / >5.6 | 187 (n=235) | 24% | 41% | 90% |
| ladder | 247 / >500 | 10: 24.7 / >50.0; 38: 6.5 / >13.2; 90: 2.7 / >5.6 | 170 (n=195) | 22% | 49% | 92% |
| cf-1/2-guard | 53 / 499 | 10: 5.3 / 49.9; 38: 1.4 / 13.1; 90: 0.6 / 5.5 | 90 (n=119) | 10% | 72% | 92% |
| cf-1/5-guard | 122 / 498 | 10: 12.2 / 49.8; 38: 3.2 / 13.1; 90: 1.4 / 5.5 | 141 (n=136) | 10% | 68% | 91% |
| ladder-guard | 60 / 498 | 10: 6.0 / 49.8; 38: 1.6 / 13.1; 90: 0.7 / 5.5 | 96 (n=108) | 10% | 73% | 94% |
| cf-1/3-w10 | 283 / >500 | 10: 28.3 / >50.0; 38: 7.4 / >13.2; 90: 3.1 / >5.6 | 166 (n=184) | 26% | 49% | 91% |
| cf-1/3-w90 | 241 / >500 | 10: 24.1 / >50.0; 38: 6.3 / >13.2; 90: 2.7 / >5.6 | 214 (n=172) | 22% | 54% | 95% |

Spend and failed first reviews. $ is over the first 150 and over all 600 Pulls, against routing every Pull to the Baseline Cell (the pool's mean) and against the shipped burn-in's mean in the same truth (± 95% half-width); negative is cheaper. Before revoked: the cheap Cells' Pulls and their failed first reviews up to the first look at which the rule returns to the Baseline Cell (excess: over the Baseline Cell's rate); never revoked: histories with no such look in 600 Pulls.
| scheme | cheap Cells' share of Pulls | $ first 150 vs all-Baseline | $ all vs all-Baseline | $ all vs burn-in | failed first reviews before revoked, of cheap Pulls (excess) | $ of those failed Pulls | never revoked | failed first reviews on cheap Cells over all Pulls (excess) |
|---|---|---|---|---|---|---|---|---|
| burnin | 32% | -233.5 | -662.6 (-8%) | - | 33.2 of 98.4 (+15.9) | 506.0 | 9% | 59.1 (+25.1) |
| burnin-noguard | 52% | -276.7 | -1068.3 (-13%) | -405.7 ±70.4 | 39.3 of 111.8 (+19.6) | 596.4 | 10% | 107.5 (+52.2) |
| cf-1/2 | 34% | -197.3 | -721.2 (-9%) | -58.6 ±59.6 | 12.7 of 47.3 (+4.4) | 192.2 | 5% | 55.9 (+19.5) |
| cf-1/3 | 43% | -263.8 | -923.5 (-11%) | -260.9 ±62.6 | 21.1 of 78.2 (+7.3) | 315.0 | 7% | 69.9 (+24.4) |
| cf-1/5 | 53% | -367.1 | -1135.5 (-14%) | -472.9 ±65.3 | 37.1 of 137.5 (+12.9) | 557.7 | 10% | 85.7 (+29.8) |
| cf-1/3-guard | 30% | -239.1 | -651.2 (-8%) | +11.4 ±70.5 | 22.5 of 84.0 (+7.8) | 337.2 | 8% | 49.2 (+17.2) |
| cf-1/3-run10 | 45% | -267.0 | -944.7 (-11%) | -282.1 ±62.8 | 26.3 of 97.1 (+9.2) | 394.8 | 10% | 72.6 (+25.3) |
| cf-1/3-run38 | 43% | -275.2 | -921.9 (-11%) | -259.3 ±62.7 | 26.4 of 97.6 (+9.2) | 395.1 | 9% | 70.3 (+24.4) |
| cf-1/3-run90 | 45% | -299.8 | -951.2 (-11%) | -288.5 ±62.1 | 33.7 of 124.5 (+11.8) | 506.7 | 12% | 73.0 (+25.6) |
| cf-1/3-adj | 47% | -280.2 | -998.9 (-12%) | -336.3 ±63.0 | 25.9 of 96.0 (+9.0) | 388.0 | 10% | 76.2 (+26.7) |
| ladder | 53% | -229.0 | -1059.1 (-13%) | -396.4 ±70.0 | 23.7 of 76.3 (+10.3) | 358.7 | 8% | 101.2 (+45.7) |
| cf-1/2-guard | 21% | -153.3 | -434.8 (-5%) | +227.8 ±65.7 | 14.5 of 53.6 (+5.1) | 217.9 | 8% | 34.3 (+12.0) |
| cf-1/5-guard | 39% | -352.5 | -839.9 (-10%) | -177.3 ±74.6 | 36.4 of 133.5 (+12.9) | 543.4 | 9% | 64.4 (+22.6) |
| ladder-guard | 30% | -195.7 | -617.9 (-7%) | +44.7 ±77.1 | 18.9 of 65.9 (+7.3) | 283.1 | 6% | 52.4 (+20.9) |
| cf-1/3-w10 | 43% | -246.5 | -885.2 (-11%) | -222.6 ±62.6 | 23.2 of 84.5 (+8.3) | 348.0 | 9% | 71.2 (+25.3) |
| cf-1/3-w90 | 43% | -258.9 | -904.1 (-11%) | -241.5 ±62.5 | 19.2 of 70.3 (+6.8) | 288.7 | 5% | 69.9 (+24.7) |
Final verdict (share of histories ending on the Baseline Cell, X, Y, no verdict): burnin: base 71%, X 29%, Y 0%, none 0%; burnin-noguard: base 53%, X 47%, Y 0%, none 0%; cf-1/2: base 57%, X 43%, Y 0%, none 0%; cf-1/3: base 57%, X 43%, Y 0%, none 0%; cf-1/5: base 50%, X 50%, Y 0%, none 0%; cf-1/3-guard: base 70%, X 30%, Y 0%, none 0%; cf-1/3-run10: base 49%, X 51%, Y 0%, none 0%; cf-1/3-run38: base 54%, X 46%, Y 0%, none 0%; cf-1/3-run90: base 55%, X 45%, Y 0%, none 0%; cf-1/3-adj: base 41%, X 59%, Y 0%, none 0%; ladder: base 49%, X 51%, Y 0%, none 0%; cf-1/2-guard: base 72%, X 28%, Y 0%, none 0%; cf-1/5-guard: base 68%, X 32%, Y 0%, none 0%; ladder-guard: base 73%, X 27%, Y 0%, none 0%; cf-1/3-w10: base 49%, X 51%, Y 0%, none 0%; cf-1/3-w90: base 54%, X 46%, Y 0%, none 0%

#### T1b a clear winner (task-high's outcomes, $ scaled to 0.65 of slow-high's)
right Cell: the candidate; all-Baseline Spend over 600 Pulls $8362.0 (over 150: $2090.5); $ per Pull base 13.94, candidate 9.06

Verdict. Stable at: Pulls (median / p90) and weeks at 10, 38 and 90 Pulls a week, each median / p90; run-start schemes were simulated at their own rate and are read at it.
| scheme | stable at Pulls | stable at weeks | median Pulls, histories that end right | unresolved | ends wrong | ever acted wrongly |
|---|---|---|---|---|---|---|
| burnin | 71 / 205 | 10: 7.1 / 20.5; 38: 1.9 / 5.4; 90: 0.8 / 2.3 | 74 (n=223) | 2% | 54% | 76% |
| burnin-noguard | 138 / >500 | 10: 13.8 / >50.0; 38: 3.6 / >13.2; 90: 1.5 / >5.6 | 104 (n=388) | 12% | 14% | 71% |
| cf-1/2 | 146 / >500 | 10: 14.6 / >50.0; 38: 3.8 / >13.2; 90: 1.6 / >5.6 | 97 (n=404) | 13% | 10% | 77% |
| cf-1/3 | 112 / >500 | 10: 11.2 / >50.0; 38: 2.9 / >13.2; 90: 1.2 / >5.6 | 92 (n=403) | 11% | 11% | 76% |
| cf-1/5 | 164 / >500 | 10: 16.4 / >50.0; 38: 4.3 / >13.2; 90: 1.8 / >5.6 | 140 (n=409) | 11% | 11% | 70% |
| cf-1/3-guard | 69 / 207 | 10: 6.9 / 20.7; 38: 1.8 / 5.4; 90: 0.8 / 2.3 | 68 (n=231) | 1% | 53% | 76% |
| cf-1/3-run10 | 130 / 500 | 10/wk: 13.0 / 50.0 | 98 (n=417) | 10% | 11% | 67% |
| cf-1/3-run38 | 121 / 446 | 38/wk: 3.2 / 11.7 | 109 (n=425) | 7% | 10% | 67% |
| cf-1/3-run90 | 132 / 495 | 90/wk: 1.5 / 5.5 | 123 (n=411) | 9% | 12% | 60% |
| cf-1/3-adj | 107 / 490 | 10: 10.7 / 49.0; 38: 2.8 / 12.9; 90: 1.2 / 5.4 | 87 (n=423) | 10% | 10% | 68% |
| ladder | 120 / >500 | 10: 12.0 / >50.0; 38: 3.2 / >13.2; 90: 1.3 / >5.6 | 89 (n=407) | 11% | 13% | 76% |
| cf-1/2-guard | 49 / 147 | 10: 4.9 / 14.7; 38: 1.3 / 3.9; 90: 0.5 / 1.6 | 49 (n=208) | 0% | 58% | 77% |
| cf-1/5-guard | 114 / 252 | 10: 11.4 / 25.2; 38: 3.0 / 6.6; 90: 1.3 / 2.8 | 117 (n=280) | 0% | 44% | 76% |
| ladder-guard | 49 / 158 | 10: 4.9 / 15.8; 38: 1.3 / 4.2; 90: 0.5 / 1.8 | 50 (n=232) | 1% | 53% | 77% |
| cf-1/3-w10 | 165 / >500 | 10: 16.5 / >50.0; 38: 4.3 / >13.2; 90: 1.8 / >5.6 | 132 (n=402) | 11% | 14% | 75% |
| cf-1/3-w90 | 119 / 483 | 10: 11.9 / 48.3; 38: 3.1 / 12.7; 90: 1.3 / 5.4 | 104 (n=424) | 9% | 10% | 75% |

Spend and failed first reviews. $ is over the first 150 and over all 600 Pulls, against routing every Pull to the Baseline Cell (the pool's mean) and against the shipped burn-in's mean in the same truth (± 95% half-width); negative is cheaper. Before revoked: the cheap Cells' Pulls and their failed first reviews up to the first look at which the rule returns to the Baseline Cell (excess: over the Baseline Cell's rate); never revoked: histories with no such look in 600 Pulls.
| scheme | cheap Cells' share of Pulls | $ first 150 vs all-Baseline | $ all vs all-Baseline | $ all vs burn-in | failed first reviews before revoked, of cheap Pulls (excess) | $ of those failed Pulls | never revoked | failed first reviews on cheap Cells over all Pulls (excess) |
|---|---|---|---|---|---|---|---|---|
| burnin | 41% | -339.0 | -1164.8 (-14%) | - | 50.3 of 160.1 (+22.1) | 687.3 | 24% | 73.7 (+30.4) |
| burnin-noguard | 72% | -420.2 | -1963.5 (-23%) | -798.7 ±102.4 | 67.6 of 205.6 (+31.4) | 937.1 | 29% | 139.6 (+63.4) |
| cf-1/2 | 44% | -304.0 | -1273.4 (-15%) | -108.6 ±91.1 | 25.4 of 93.9 (+8.9) | 331.5 | 23% | 70.5 (+24.5) |
| cf-1/3 | 57% | -412.7 | -1684.1 (-20%) | -519.3 ±94.3 | 36.7 of 135.7 (+12.8) | 479.3 | 24% | 93.4 (+32.7) |
| cf-1/5 | 70% | -536.3 | -2044.5 (-24%) | -879.7 ±96.4 | 56.5 of 208.8 (+19.8) | 736.9 | 30% | 113.7 (+39.9) |
| cf-1/3-guard | 36% | -359.1 | -1065.6 (-13%) | +99.2 ±114.0 | 37.1 of 136.8 (+13.0) | 483.2 | 24% | 59.3 (+20.9) |
| cf-1/3-run10 | 58% | -411.3 | -1708.2 (-20%) | -543.4 ±93.4 | 45.5 of 169.2 (+15.8) | 597.4 | 33% | 94.0 (+32.6) |
| cf-1/3-run38 | 58% | -412.7 | -1693.1 (-20%) | -528.3 ±93.9 | 46.6 of 172.6 (+16.3) | 608.1 | 33% | 93.5 (+32.4) |
| cf-1/3-run90 | 58% | -425.6 | -1675.8 (-20%) | -511.0 ±94.2 | 55.5 of 204.6 (+19.5) | 724.1 | 40% | 93.5 (+32.7) |
| cf-1/3-adj | 59% | -420.6 | -1716.6 (-21%) | -551.8 ±93.4 | 45.8 of 168.5 (+16.1) | 599.1 | 32% | 95.3 (+33.3) |
| ladder | 72% | -375.7 | -1972.4 (-24%) | -807.6 ±99.7 | 46.3 of 149.5 (+20.0) | 632.4 | 24% | 136.1 (+60.2) |
| cf-1/2-guard | 24% | -236.8 | -706.6 (-8%) | +458.2 ±104.4 | 25.3 of 93.1 (+8.9) | 331.5 | 23% | 39.8 (+14.0) |
| cf-1/5-guard | 52% | -509.3 | -1517.0 (-18%) | -352.2 ±118.7 | 51.9 of 191.1 (+18.3) | 679.4 | 24% | 84.3 (+29.6) |
| ladder-guard | 40% | -285.4 | -1140.7 (-14%) | +24.1 ±123.5 | 38.9 of 134.8 (+15.2) | 516.1 | 23% | 68.9 (+27.0) |
| cf-1/3-w10 | 55% | -393.0 | -1627.1 (-19%) | -462.3 ±95.3 | 37.3 of 138.6 (+12.9) | 486.7 | 25% | 89.9 (+31.3) |
| cf-1/3-w90 | 58% | -412.3 | -1686.2 (-20%) | -521.4 ±94.7 | 36.8 of 137.3 (+12.7) | 482.2 | 25% | 92.7 (+31.9) |
Final verdict (share of histories ending on the Baseline Cell, X, Y, no verdict): burnin: base 54%, X 46%, Y 0%, none 0%; burnin-noguard: base 14%, X 86%, Y 0%, none 0%; cf-1/2: base 10%, X 90%, Y 0%, none 0%; cf-1/3: base 11%, X 89%, Y 0%, none 0%; cf-1/5: base 11%, X 89%, Y 0%, none 0%; cf-1/3-guard: base 53%, X 47%, Y 0%, none 0%; cf-1/3-run10: base 11%, X 89%, Y 0%, none 0%; cf-1/3-run38: base 10%, X 90%, Y 0%, none 0%; cf-1/3-run90: base 12%, X 88%, Y 0%, none 0%; cf-1/3-adj: base 10%, X 90%, Y 0%, none 0%; ladder: base 13%, X 87%, Y 0%, none 0%; cf-1/2-guard: base 58%, X 42%, Y 0%, none 0%; cf-1/5-guard: base 44%, X 56%, Y 0%, none 0%; ladder-guard: base 53%, X 47%, Y 0%, none 0%; cf-1/3-w10: base 14%, X 86%, Y 0%, none 0%; cf-1/3-w90: base 10%, X 90%, Y 0%, none 0%

#### T2 smol-high vs slow-high, as observed
right Cell: the Baseline Cell; all-Baseline Spend over 600 Pulls $8362.0 (over 150: $2090.5); $ per Pull base 13.94, candidate 11.06

Verdict. Stable at: Pulls (median / p90) and weeks at 10, 38 and 90 Pulls a week, each median / p90; run-start schemes were simulated at their own rate and are read at it.
| scheme | stable at Pulls | stable at weeks | median Pulls, histories that end right | unresolved | ends wrong | ever acted wrongly |
|---|---|---|---|---|---|---|
| burnin | 63 / 79 | 10: 6.3 / 7.9; 38: 1.7 / 2.1; 90: 0.7 / 0.9 | 63 (n=500) | 0% | 0% | 8% |
| burnin-noguard | 64 / 89 | 10: 6.4 / 8.9; 38: 1.7 / 2.3; 90: 0.7 / 1.0 | 64 (n=500) | 0% | 0% | 12% |
| cf-1/2 | 44 / 52 | 10: 4.4 / 5.2; 38: 1.2 / 1.4; 90: 0.5 / 0.6 | 44 (n=500) | 0% | 0% | 5% |
| cf-1/3 | 60 / 74 | 10: 6.0 / 7.4; 38: 1.6 / 1.9; 90: 0.7 / 0.8 | 60 (n=500) | 0% | 0% | 5% |
| cf-1/5 | 99 / 129 | 10: 9.9 / 12.9; 38: 2.6 / 3.4; 90: 1.1 / 1.4 | 99 (n=500) | 0% | 0% | 3% |
| cf-1/3-guard | 59 / 75 | 10: 5.9 / 7.5; 38: 1.6 / 2.0; 90: 0.7 / 0.8 | 59 (n=500) | 0% | 0% | 3% |
| cf-1/3-run10 | 63 / 80 | 10/wk: 6.3 / 8.0 | 63 (n=500) | 0% | 0% | 4% |
| cf-1/3-run38 | 69 / 94 | 38/wk: 1.8 / 2.5 | 69 (n=500) | 0% | 0% | 3% |
| cf-1/3-run90 | 76 / 140 | 90/wk: 0.8 / 1.6 | 76 (n=499) | 0% | 0% | 2% |
| cf-1/3-adj | 60 / 76 | 10: 6.0 / 7.6; 38: 1.6 / 2.0; 90: 0.7 / 0.8 | 60 (n=500) | 0% | 0% | 3% |
| ladder | 45 / 53 | 10: 4.5 / 5.3; 38: 1.2 / 1.4; 90: 0.5 / 0.6 | 45 (n=500) | 0% | 0% | 6% |
| cf-1/2-guard | 44 / 52 | 10: 4.4 / 5.2; 38: 1.2 / 1.4; 90: 0.5 / 0.6 | 44 (n=500) | 0% | 0% | 6% |
| cf-1/5-guard | 98 / 125 | 10: 9.8 / 12.5; 38: 2.6 / 3.3; 90: 1.1 / 1.4 | 98 (n=500) | 0% | 0% | 1% |
| ladder-guard | 44 / 53 | 10: 4.4 / 5.3; 38: 1.2 / 1.4; 90: 0.5 / 0.6 | 44 (n=500) | 0% | 0% | 5% |
| cf-1/3-w10 | 60 / 76 | 10: 6.0 / 7.6; 38: 1.6 / 2.0; 90: 0.7 / 0.8 | 60 (n=500) | 0% | 0% | 6% |
| cf-1/3-w90 | 60 / 76 | 10: 6.0 / 7.6; 38: 1.6 / 2.0; 90: 0.7 / 0.8 | 60 (n=500) | 0% | 0% | 5% |

Spend and failed first reviews. $ is over the first 150 and over all 600 Pulls, against routing every Pull to the Baseline Cell (the pool's mean) and against the shipped burn-in's mean in the same truth (± 95% half-width); negative is cheaper. Before revoked: the cheap Cells' Pulls and their failed first reviews up to the first look at which the rule returns to the Baseline Cell (excess: over the Baseline Cell's rate); never revoked: histories with no such look in 600 Pulls.
| scheme | cheap Cells' share of Pulls | $ first 150 vs all-Baseline | $ all vs all-Baseline | $ all vs burn-in | failed first reviews before revoked, of cheap Pulls (excess) | $ of those failed Pulls | never revoked | failed first reviews on cheap Cells over all Pulls (excess) |
|---|---|---|---|---|---|---|---|---|
| burnin | 8% | -131.4 | -141.9 (-2%) | - | 26.2 of 46.7 (+17.9) | 403.8 | 0% | 26.3 (+18.1) |
| burnin-noguard | 26% | -188.3 | -467.2 (-6%) | -325.2 ±28.8 | 27.8 of 49.4 (+19.1) | 430.6 | 0% | 87.2 (+59.8) |
| cf-1/2 | 22% | -124.9 | -390.7 (-5%) | -248.7 ±29.1 | 12.7 of 22.4 (+8.7) | 197.8 | 0% | 75.0 (+51.5) |
| cf-1/3 | 25% | -168.7 | -424.7 (-5%) | -282.8 ±29.1 | 22.2 of 39.7 (+15.2) | 343.1 | 0% | 83.1 (+57.1) |
| cf-1/5 | 30% | -263.3 | -523.7 (-6%) | -381.8 ±28.7 | 44.8 of 80.0 (+30.7) | 692.9 | 0% | 100.7 (+69.0) |
| cf-1/3-guard | 7% | -130.1 | -108.9 (-1%) | +33.1 ±30.6 | 22.3 of 39.8 (+15.3) | 344.7 | 0% | 22.4 (+15.3) |
| cf-1/3-run10 | 25% | -174.4 | -442.3 (-5%) | -300.3 ±29.0 | 23.8 of 42.4 (+16.3) | 366.7 | 0% | 85.0 (+58.6) |
| cf-1/3-run38 | 26% | -189.5 | -438.6 (-5%) | -296.7 ±28.7 | 26.6 of 47.4 (+18.3) | 410.5 | 0% | 86.5 (+59.4) |
| cf-1/3-run90 | 27% | -209.9 | -468.7 (-6%) | -326.8 ±29.0 | 32.6 of 58.5 (+22.3) | 503.5 | 0% | 90.4 (+62.0) |
| cf-1/3-adj | 25% | -169.9 | -433.1 (-5%) | -291.2 ±29.3 | 22.9 of 40.5 (+15.8) | 357.3 | 0% | 83.6 (+57.5) |
| ladder | 23% | -127.9 | -399.8 (-5%) | -257.8 ±30.4 | 13.0 of 22.9 (+9.0) | 202.0 | 0% | 76.6 (+52.7) |
| cf-1/2-guard | 4% | -73.0 | -68.7 (-1%) | +73.2 ±29.8 | 13.0 of 22.9 (+8.9) | 201.1 | 0% | 13.1 (+9.0) |
| cf-1/5-guard | 13% | -227.5 | -231.3 (-3%) | -89.3 ±29.1 | 45.3 of 80.1 (+31.2) | 699.6 | 0% | 45.3 (+31.2) |
| ladder-guard | 4% | -74.8 | -78.3 (-1%) | +63.7 ±30.0 | 13.0 of 22.8 (+8.9) | 198.3 | 0% | 13.6 (+9.3) |
| cf-1/3-w10 | 25% | -173.9 | -433.4 (-5%) | -291.4 ±29.7 | 22.6 of 40.1 (+15.5) | 347.0 | 0% | 82.4 (+56.5) |
| cf-1/3-w90 | 25% | -164.8 | -428.4 (-5%) | -286.4 ±30.4 | 22.1 of 39.7 (+15.1) | 344.0 | 0% | 83.3 (+57.2) |
Final verdict (share of histories ending on the Baseline Cell, X, Y, no verdict): burnin: base 100%, X 0%, Y 0%, none 0%; burnin-noguard: base 100%, X 0%, Y 0%, none 0%; cf-1/2: base 100%, X 0%, Y 0%, none 0%; cf-1/3: base 100%, X 0%, Y 0%, none 0%; cf-1/5: base 100%, X 0%, Y 0%, none 0%; cf-1/3-guard: base 100%, X 0%, Y 0%, none 0%; cf-1/3-run10: base 100%, X 0%, Y 0%, none 0%; cf-1/3-run38: base 100%, X 0%, Y 0%, none 0%; cf-1/3-run90: base 100%, X 0%, Y 0%, none 0%; cf-1/3-adj: base 100%, X 0%, Y 0%, none 0%; ladder: base 100%, X 0%, Y 0%, none 0%; cf-1/2-guard: base 100%, X 0%, Y 0%, none 0%; cf-1/5-guard: base 100%, X 0%, Y 0%, none 0%; ladder-guard: base 100%, X 0%, Y 0%, none 0%; cf-1/3-w10: base 100%, X 0%, Y 0%, none 0%; cf-1/3-w90: base 100%, X 0%, Y 0%, none 0%

#### T2b a cheap Cell under the floor (smol-high's outcomes, $ scaled to 0.60)
right Cell: the Baseline Cell; all-Baseline Spend over 600 Pulls $8362.0 (over 150: $2090.5); $ per Pull base 13.94, candidate 8.36

Verdict. Stable at: Pulls (median / p90) and weeks at 10, 38 and 90 Pulls a week, each median / p90; run-start schemes were simulated at their own rate and are read at it.
| scheme | stable at Pulls | stable at weeks | median Pulls, histories that end right | unresolved | ends wrong | ever acted wrongly |
|---|---|---|---|---|---|---|
| burnin | 63 / 79 | 10: 6.3 / 7.9; 38: 1.7 / 2.1; 90: 0.7 / 0.9 | 63 (n=500) | 0% | 0% | 10% |
| burnin-noguard | 63 / 83 | 10: 6.3 / 8.3; 38: 1.7 / 2.2; 90: 0.7 / 0.9 | 63 (n=499) | 0% | 0% | 11% |
| cf-1/2 | 45 / 54 | 10: 4.5 / 5.4; 38: 1.2 / 1.4; 90: 0.5 / 0.6 | 45 (n=500) | 0% | 0% | 9% |
| cf-1/3 | 60 / 78 | 10: 6.0 / 7.8; 38: 1.6 / 2.1; 90: 0.7 / 0.9 | 60 (n=500) | 0% | 0% | 4% |
| cf-1/5 | 100 / 130 | 10: 10.0 / 13.0; 38: 2.6 / 3.4; 90: 1.1 / 1.4 | 100 (n=500) | 0% | 0% | 4% |
| cf-1/3-guard | 60 / 76 | 10: 6.0 / 7.6; 38: 1.6 / 2.0; 90: 0.7 / 0.8 | 60 (n=500) | 0% | 0% | 4% |
| cf-1/3-run10 | 62 / 80 | 10/wk: 6.2 / 8.0 | 62 (n=500) | 0% | 0% | 5% |
| cf-1/3-run38 | 68 / 94 | 38/wk: 1.8 / 2.5 | 68 (n=500) | 0% | 0% | 2% |
| cf-1/3-run90 | 78 / 150 | 90/wk: 0.9 / 1.7 | 78 (n=500) | 0% | 0% | 2% |
| cf-1/3-adj | 59 / 78 | 10: 5.9 / 7.8; 38: 1.6 / 2.1; 90: 0.7 / 0.9 | 59 (n=500) | 0% | 0% | 5% |
| ladder | 44 / 55 | 10: 4.4 / 5.5; 38: 1.2 / 1.4; 90: 0.5 / 0.6 | 44 (n=500) | 0% | 0% | 7% |
| cf-1/2-guard | 45 / 52 | 10: 4.5 / 5.2; 38: 1.2 / 1.4; 90: 0.5 / 0.6 | 45 (n=500) | 0% | 0% | 5% |
| cf-1/5-guard | 98 / 127 | 10: 9.8 / 12.7; 38: 2.6 / 3.3; 90: 1.1 / 1.4 | 98 (n=500) | 0% | 0% | 3% |
| ladder-guard | 44 / 52 | 10: 4.4 / 5.2; 38: 1.2 / 1.4; 90: 0.5 / 0.6 | 44 (n=500) | 0% | 0% | 4% |
| cf-1/3-w10 | 60 / 76 | 10: 6.0 / 7.6; 38: 1.6 / 2.0; 90: 0.7 / 0.8 | 60 (n=500) | 0% | 0% | 5% |
| cf-1/3-w90 | 58 / 78 | 10: 5.8 / 7.8; 38: 1.5 / 2.1; 90: 0.6 / 0.9 | 58 (n=500) | 0% | 0% | 3% |

Spend and failed first reviews. $ is over the first 150 and over all 600 Pulls, against routing every Pull to the Baseline Cell (the pool's mean) and against the shipped burn-in's mean in the same truth (± 95% half-width); negative is cheaper. Before revoked: the cheap Cells' Pulls and their failed first reviews up to the first look at which the rule returns to the Baseline Cell (excess: over the Baseline Cell's rate); never revoked: histories with no such look in 600 Pulls.
| scheme | cheap Cells' share of Pulls | $ first 150 vs all-Baseline | $ all vs all-Baseline | $ all vs burn-in | failed first reviews before revoked, of cheap Pulls (excess) | $ of those failed Pulls | never revoked | failed first reviews on cheap Cells over all Pulls (excess) |
|---|---|---|---|---|---|---|---|---|
| burnin | 8% | -260.5 | -278.7 (-3%) | - | 26.0 of 46.5 (+17.8) | 302.9 | 0% | 26.4 (+18.1) |
| burnin-noguard | 26% | -368.3 | -871.9 (-10%) | -593.2 ±28.9 | 28.4 of 50.1 (+19.6) | 328.7 | 0% | 88.2 (+60.7) |
| cf-1/2 | 22% | -255.9 | -757.9 (-9%) | -479.2 ±29.3 | 12.8 of 23.1 (+8.8) | 149.2 | 0% | 74.9 (+51.3) |
| cf-1/3 | 25% | -321.5 | -811.0 (-10%) | -532.2 ±29.6 | 22.9 of 40.4 (+15.8) | 266.1 | 0% | 83.8 (+57.7) |
| cf-1/5 | 30% | -507.3 | -1013.0 (-12%) | -734.3 ±30.1 | 45.6 of 81.5 (+31.3) | 533.1 | 0% | 101.5 (+69.6) |
| cf-1/3-guard | 7% | -231.3 | -250.8 (-3%) | +27.9 ±29.7 | 23.1 of 40.8 (+15.9) | 269.9 | 0% | 23.2 (+16.0) |
| cf-1/3-run10 | 25% | -328.8 | -830.3 (-10%) | -551.6 ±29.3 | 23.3 of 41.8 (+15.9) | 272.7 | 0% | 83.7 (+57.5) |
| cf-1/3-run38 | 25% | -350.1 | -846.6 (-10%) | -567.9 ±30.0 | 26.5 of 46.8 (+18.2) | 308.2 | 0% | 86.1 (+59.2) |
| cf-1/3-run90 | 27% | -396.3 | -905.6 (-11%) | -626.9 ±30.9 | 33.5 of 59.9 (+22.9) | 391.1 | 0% | 90.5 (+62.1) |
| cf-1/3-adj | 25% | -319.4 | -821.7 (-10%) | -543.0 ±29.2 | 22.8 of 40.4 (+15.7) | 267.4 | 0% | 82.9 (+57.0) |
| ladder | 23% | -255.5 | -746.0 (-9%) | -467.3 ±30.2 | 13.2 of 23.4 (+9.1) | 153.8 | 0% | 76.7 (+52.9) |
| cf-1/2-guard | 4% | -129.5 | -108.5 (-1%) | +170.2 ±30.4 | 12.9 of 22.7 (+8.9) | 150.7 | 0% | 12.9 (+8.9) |
| cf-1/5-guard | 13% | -442.4 | -432.8 (-5%) | -154.1 ±31.7 | 45.1 of 80.1 (+31.0) | 526.8 | 0% | 45.2 (+31.1) |
| ladder-guard | 4% | -128.3 | -120.1 (-1%) | +158.6 ±29.7 | 13.0 of 23.2 (+8.9) | 152.9 | 0% | 13.6 (+9.3) |
| cf-1/3-w10 | 25% | -334.8 | -835.1 (-10%) | -556.4 ±29.5 | 22.7 of 40.5 (+15.6) | 264.5 | 0% | 83.2 (+57.0) |
| cf-1/3-w90 | 25% | -328.7 | -821.3 (-10%) | -542.6 ±28.6 | 22.7 of 40.1 (+15.6) | 265.8 | 0% | 83.8 (+57.6) |
Final verdict (share of histories ending on the Baseline Cell, X, Y, no verdict): burnin: base 100%, X 0%, Y 0%, none 0%; burnin-noguard: base 100%, X 0%, Y 0%, none 0%; cf-1/2: base 100%, X 0%, Y 0%, none 0%; cf-1/3: base 100%, X 0%, Y 0%, none 0%; cf-1/5: base 100%, X 0%, Y 0%, none 0%; cf-1/3-guard: base 100%, X 0%, Y 0%, none 0%; cf-1/3-run10: base 100%, X 0%, Y 0%, none 0%; cf-1/3-run38: base 100%, X 0%, Y 0%, none 0%; cf-1/3-run90: base 100%, X 0%, Y 0%, none 0%; cf-1/3-adj: base 100%, X 0%, Y 0%, none 0%; ladder: base 100%, X 0%, Y 0%, none 0%; cf-1/2-guard: base 100%, X 0%, Y 0%, none 0%; cf-1/5-guard: base 100%, X 0%, Y 0%, none 0%; ladder-guard: base 100%, X 0%, Y 0%, none 0%; cf-1/3-w10: base 100%, X 0%, Y 0%, none 0%; cf-1/3-w90: base 100%, X 0%, Y 0%, none 0%

#### T3 slow-high against itself
right Cell: the Baseline Cell; all-Baseline Spend over 600 Pulls $8362.0 (over 150: $2090.5); $ per Pull base 13.94, candidate 13.94

Verdict. Stable at: Pulls (median / p90) and weeks at 10, 38 and 90 Pulls a week, each median / p90; run-start schemes were simulated at their own rate and are read at it.
| scheme | stable at Pulls | stable at weeks | median Pulls, histories that end right | unresolved | ends wrong | ever acted wrongly |
|---|---|---|---|---|---|---|
| burnin | 65 / 129 | 10: 6.5 / 12.9; 38: 1.7 / 3.4; 90: 0.7 / 1.4 | 65 (n=498) | 0% | 0% | 19% |
| burnin-noguard | 64 / 129 | 10: 6.4 / 12.9; 38: 1.7 / 3.4; 90: 0.7 / 1.4 | 64 (n=498) | 0% | 0% | 19% |
| cf-1/2 | 45 / 57 | 10: 4.5 / 5.7; 38: 1.2 / 1.5; 90: 0.5 / 0.6 | 45 (n=500) | 0% | 0% | 10% |
| cf-1/3 | 60 / 79 | 10: 6.0 / 7.9; 38: 1.6 / 2.1; 90: 0.7 / 0.9 | 60 (n=500) | 0% | 0% | 7% |
| cf-1/5 | 99 / 135 | 10: 9.9 / 13.5; 38: 2.6 / 3.6; 90: 1.1 / 1.5 | 99 (n=500) | 0% | 0% | 7% |
| cf-1/3-guard | 61 / 79 | 10: 6.1 / 7.9; 38: 1.6 / 2.1; 90: 0.7 / 0.9 | 61 (n=500) | 0% | 0% | 6% |
| cf-1/3-run10 | 65 / 88 | 10/wk: 6.5 / 8.8 | 65 (n=500) | 0% | 0% | 11% |
| cf-1/3-run38 | 68 / 100 | 38/wk: 1.8 / 2.6 | 68 (n=500) | 0% | 0% | 6% |
| cf-1/3-run90 | 76 / 145 | 90/wk: 0.8 / 1.6 | 76 (n=500) | 0% | 0% | 4% |
| cf-1/3-adj | 60 / 78 | 10: 6.0 / 7.8; 38: 1.6 / 2.1; 90: 0.7 / 0.9 | 60 (n=500) | 0% | 0% | 8% |
| ladder | 44 / 63 | 10: 4.4 / 6.3; 38: 1.2 / 1.7; 90: 0.5 / 0.7 | 44 (n=500) | 0% | 0% | 12% |
| cf-1/2-guard | 44 / 55 | 10: 4.4 / 5.5; 38: 1.2 / 1.4; 90: 0.5 / 0.6 | 44 (n=500) | 0% | 0% | 10% |
| cf-1/5-guard | 101 / 132 | 10: 10.1 / 13.2; 38: 2.7 / 3.5; 90: 1.1 / 1.5 | 101 (n=500) | 0% | 0% | 6% |
| ladder-guard | 45 / 70 | 10: 4.5 / 7.0; 38: 1.2 / 1.8; 90: 0.5 / 0.8 | 45 (n=500) | 0% | 0% | 13% |
| cf-1/3-w10 | 62 / 86 | 10: 6.2 / 8.6; 38: 1.6 / 2.3; 90: 0.7 / 1.0 | 62 (n=500) | 0% | 0% | 11% |
| cf-1/3-w90 | 60 / 79 | 10: 6.0 / 7.9; 38: 1.6 / 2.1; 90: 0.7 / 0.9 | 60 (n=500) | 0% | 0% | 7% |

Spend and failed first reviews. $ is over the first 150 and over all 600 Pulls, against routing every Pull to the Baseline Cell (the pool's mean) and against the shipped burn-in's mean in the same truth (± 95% half-width); negative is cheaper. Before revoked: the cheap Cells' Pulls and their failed first reviews up to the first look at which the rule returns to the Baseline Cell (excess: over the Baseline Cell's rate); never revoked: histories with no such look in 600 Pulls.
| scheme | cheap Cells' share of Pulls | $ first 150 vs all-Baseline | $ all vs all-Baseline | $ all vs burn-in | failed first reviews before revoked, of cheap Pulls (excess) | $ of those failed Pulls | never revoked | failed first reviews on cheap Cells over all Pulls (excess) |
|---|---|---|---|---|---|---|---|---|
| burnin | 16% | +9.1 | +4.5 (0%) | - | 9.1 of 50.9 (+0.1) | 220.3 | 0% | 16.6 (+0.2) |
| burnin-noguard | 27% | -2.6 | -10.3 (-0%) | -14.8 ±31.2 | 8.7 of 50.0 (-0.1) | 213.0 | 0% | 27.8 (-0.2) |
| cf-1/2 | 22% | +12.6 | +22.9 (0%) | +18.4 ±31.2 | 4.2 of 23.5 (+0.0) | 100.0 | 0% | 23.7 (-0.0) |
| cf-1/3 | 25% | +7.9 | +4.5 (0%) | -0.0 ±29.8 | 7.2 of 41.3 (-0.1) | 175.8 | 0% | 26.1 (-0.3) |
| cf-1/5 | 30% | +8.3 | +4.6 (0%) | +0.1 ±30.2 | 14.1 of 80.2 (-0.1) | 344.1 | 0% | 31.7 (-0.1) |
| cf-1/3-guard | 11% | +0.4 | +10.8 (0%) | +6.3 ±29.9 | 7.4 of 41.1 (+0.2) | 179.8 | 0% | 11.5 (+0.2) |
| cf-1/3-run10 | 25% | -4.8 | -16.1 (-0%) | -20.6 ±30.4 | 7.5 of 43.5 (-0.2) | 181.1 | 0% | 26.8 (+0.1) |
| cf-1/3-run38 | 26% | +1.1 | +3.8 (0%) | -0.7 ±29.4 | 8.1 of 47.4 (-0.3) | 197.8 | 0% | 26.9 (-0.2) |
| cf-1/3-run90 | 27% | +4.9 | -0.8 (-0%) | -5.4 ±31.0 | 10.0 of 56.8 (+0.0) | 241.1 | 0% | 28.3 (+0.0) |
| cf-1/3-adj | 25% | +4.4 | -2.1 (-0%) | -6.7 ±30.4 | 7.2 of 40.4 (+0.0) | 174.4 | 0% | 26.5 (+0.2) |
| ladder | 23% | +3.2 | +4.1 (0%) | -0.4 ±30.3 | 4.0 of 22.8 (+0.0) | 99.0 | 0% | 24.4 (-0.1) |
| cf-1/2-guard | 8% | -3.2 | +7.2 (0%) | +2.6 ±30.8 | 4.1 of 22.8 (+0.1) | 98.5 | 0% | 8.8 (+0.0) |
| cf-1/5-guard | 18% | +5.8 | +9.1 (0%) | +4.6 ±29.5 | 14.5 of 81.5 (+0.2) | 353.6 | 0% | 19.5 (+0.2) |
| ladder-guard | 9% | -2.7 | +3.2 (0%) | -1.3 ±29.8 | 4.4 of 24.7 (+0.0) | 107.1 | 0% | 9.8 (+0.1) |
| cf-1/3-w10 | 25% | +8.3 | +14.6 (0%) | +10.1 ±30.0 | 7.2 of 41.4 (-0.0) | 178.3 | 0% | 26.6 (+0.2) |
| cf-1/3-w90 | 25% | -6.1 | -34.4 (-0%) | -38.9 ±30.1 | 7.3 of 40.5 (+0.2) | 177.0 | 0% | 26.1 (+0.1) |
Final verdict (share of histories ending on the Baseline Cell, X, Y, no verdict): burnin: base 100%, X 0%, Y 0%, none 0%; burnin-noguard: base 100%, X 0%, Y 0%, none 0%; cf-1/2: base 100%, X 0%, Y 0%, none 0%; cf-1/3: base 100%, X 0%, Y 0%, none 0%; cf-1/5: base 100%, X 0%, Y 0%, none 0%; cf-1/3-guard: base 100%, X 0%, Y 0%, none 0%; cf-1/3-run10: base 100%, X 0%, Y 0%, none 0%; cf-1/3-run38: base 100%, X 0%, Y 0%, none 0%; cf-1/3-run90: base 100%, X 0%, Y 0%, none 0%; cf-1/3-adj: base 100%, X 0%, Y 0%, none 0%; ladder: base 100%, X 0%, Y 0%, none 0%; cf-1/2-guard: base 100%, X 0%, Y 0%, none 0%; cf-1/5-guard: base 100%, X 0%, Y 0%, none 0%; ladder-guard: base 100%, X 0%, Y 0%, none 0%; cf-1/3-w10: base 100%, X 0%, Y 0%, none 0%; cf-1/3-w90: base 100%, X 0%, Y 0%, none 0%

## 6. Which variants buy the most, and which buy nothing

All against cheap-first at control 1/3 with a look at every merge and no guard (`cf-1/3`), unless the row says otherwise. T1b is the winner, T2 the bad Cell. Medians are Pulls to the stable verdict; "wrong" is the share ending on the wrong Cell.

| Variant | Winner (T1b): stable Pulls, ends wrong | Bad Cell (T2): Pulls to revoke, failed first reviews before (excess) | Spend, winner over 600 Pulls | Verdict |
|---|---|---|---|---|
| `cf-1/3` | 112, 11% | 60, 22.2 of 39.7 (+15.2) | -20% | reference |
| Guard on (`cf-1/3-guard`; the shipped burn-in is the same rule over three Cells) | 69, **53%** | 59, 22.3 of 39.8 (+15.3); 22 over 600 Pulls instead of 83 (+15 against +57 over the Baseline's rate) | -13% | **buys the most, both ways**: protects against a bad Cell's exploration tax and refuses the winner half the time |
| Control 1/2 (`cf-1/2`) | 146, 10% | **44**, 12.7 of 22.4 (+8.7) | -15% | speed and safety against Spend |
| Control 1/5 (`cf-1/5`) | 164, 11% | 99, 44.8 of 80.0 (+30.7) | **-24%** | Spend against speed and safety |
| Looks at run starts, 38 a week (`cf-1/3-run38`) | 121, 10% | 69, 26.6 of 47.4 (+18.3) | -20% | buys nothing: later by 9 Pulls, no fewer wrong; 76% -> 67% of winner histories refuse it at some look |
| Spend adjusted (`cf-1/3-adj`) | 107, 10% | 60, 22.9 of 40.5 (+15.8) | -21% | buys nothing (inputs explain 17% to 19%; in T1 it moves the estimand, ratio, so its 41% wrong is not comparable) |
| Ladder (`ladder`) | 120, 13% | 45, 13.0 of 22.9 (+9.0) | -24% | equals control 1/2 on a bad Cell; costs 136 failed first reviews (93 for cf-1/3) trying `smol-high` after `task-high` |
| Stretches of 10 Pulls (`cf-1/3-w10`) | 165, 14% | 60, 22.6 of 40.1 (+15.5) | -19% | costs +53 Pulls at 10 a week; nothing above that rate (w90: 119, 10%) |
| Shipped burn-in without the guard (`burnin-noguard`) | 138, 14% | 64, 27.8 of 49.4 (+19.1) | -23% | cheap-first finds a winner no sooner, and revokes a bad Cell sooner only at control 1/2 |
| Shipped burn-in (`burnin`) | 71, **54%** | 63, 26.2 of 46.7 (+17.9) | -14% | the baseline for "against the burn-in as it ran" |

Reading across the rows: the verdict's speed is set by how many Pulls the *thinner side* gets (20 divided by its share: 40 at control 1/2, 60 at 1/3, 100 at 1/5 are the bad-Cell medians), so the control share is a direct trade of detection speed and failed first reviews against Spend on a winner. The other variants change the result by less than the 500-history noise (a share of 50% is ±2.2 points, the 95% half-width on a Spend difference is $30 for T2 and T3, $90 to $120 for T1b), with two exceptions: stretches of 10 Pulls at 10 a week (+53 Pulls on a winner) and the ladder's second rung (+43 failed first reviews over 600 Pulls on a winner). The guard moves the result by more than the control share does.

## 7. The minimum count per Cell

The rule's two failure directions are not alike. Adoption is guarded by two tests (the ratio line and an interval above zero) on top of the floor, and no truth reaches more than 3% `qualifies` at any n from 20 to 500 when the Cell should not be adopted. Refusal is guarded by nothing: the floor refuses a good Cell on a 9-point gap when the margin is 15, and the ratio test refuses it whenever the sample's ratio crosses 0.75.

| per Cell | winner refused (T1b) | of them under the floor | floor trips a Cell no worse (T3) |
|---|---|---|---|
| 20 | 63% | 44% | 15% |
| 30 | 45% | 31% | 7% |
| 40 | 42% | 33% | 4% |
| 50 | 31% | 25% | 3% |
| 80 | 26% | 22% | 1% |
| 100 | 19% | 16% | 1% |
| 150 | 13% | 12% | 0% |
| 200 | 12% | 11% | 0% |
| 300 | 6% | 5% | 0% |

The ticket's replay refuses `task-high` at 20 per Cell: the observed Cell is refused in 77% of draws at that count (§ 4, T1), and a 35%-cheaper one in 63%. The minimum count per Cell below which a refusal cannot be trusted is about 100 (81% right on a clear winner; 74% at 80); below 40 per Cell neither refusal nor the floor reading says much (a Cell with the Baseline's own fail rate is under the floor in 15%, 7% and 4% of draws at 20, 30 and 40 per Cell). A 25% saving, as observed, is not resolved at any count (52% at 500 per Cell).

## Caveats

- **The resampled world is the record's own sampling noise.** Its truths are the empirical distributions of 125, 122 and 32 Pulls; the bootstrap of a bootstrap understates the tail and cannot create a Cell the record does not hold. `smol-high`'s pool is 32 Pulls, 18 of them failed. [INFERENCE] a repository whose Cells differ from this one's (the ratio, the fail rates, the CV of $, 0.64 in `router-noise.md`) moves every figure above.
- **T1b and T2b are hypotheticals**: only $ is scaled (to 0.65 and 0.60 of `slow-high`'s mean); fail rate and the other columns are the record's. They are not observed truths.
- **Rulings are final and instant, the Fit runs at every look, and the guard is re-judged at every look with no guard file between**. The shipped guard and Fit read the record at a run start with the Rulings then written. The record's own guard did *not* hold `task-high` out: `task-high` kept drawing (113 of the first 285 Pulls) although the replay reads it `under-floor` at Pulls 70 to 80 and at 82. [INFERENCE] The guard read fewer Rulings at its looks, or looked less often; the guard files of those runs were not read here. So the modelled guard locks a winner out more readily than the shipped one did in this record.
- **After the burn-in the shipped Router explores `explorationCells` (the next level above and below, the bigger model one level down, the smaller one level up)**; the simulation explores uniformly among the other starting Cells at 1 Pull in 5. In the record after Pull 285 `slow-high` took 12 of 109 Pulls (11%). In the simulated burn-in after adopting X the Baseline Cell gets 1/10 (three Cells) or 1/5 (two).
- **Stretches are calendar weeks at 38 Pulls a week** (10 and 90 as sensitivity rows), with no plugin-version cuts; the record has seven such cuts, in November. More cuts mean fewer shared Pulls.
- **Stable verdict is retrospective**, and the 100-Pull hold and the 600-Pull horizon are choices: a verdict flipping near the horizon counts as unresolved (shown as `>500`). The unresolved share is 11% to 13% for a winner and 20% to 27% for the observed `task-high`.
- **A look at every merge is an upper bound on what the shipped Fit does**; the run-start rows use the 42 recorded run gaps resampled and Pulls spaced evenly, and read the table fitted after the last Pull before the run.
- **Sampling error**: 500 histories per cell of the tables; a share near 50% is ±2.2 points, near 10% ±1.3. The medians of Pulls are exact order statistics of 500 and their own error is not given. Seeds are fixed, so the tables reproduce.
- **The burn-in simulated has a third Cell `Y`** (T1: `smol-high`; T2, T2b: a second copy of the bad Cell; T3: a second copy of `slow-high`); the same truth in every row is a modelling choice and makes the burn-in's false-adoption share in T3 about twice a single candidate's.
- Neighbouring notes, quoted not re-run: `fit-cadence.md` measures false adoption at a Fit per run boundary at 20.4% of histories (about nine informative looks) against 14.8% at a Fit per 50 merged PRs; the simulated shipped burn-in over two copies of `slow-high` has 19% at a look every Pull. `consumer-burn-in.md` has the guard first able to trip a Cell at about 73 Pulls (stage 1, run boundaries of about 17 Pulls) and stage-1 burn-in ending at 91; the simulated burn-in's verdict is stable at a median 63 to 65 Pulls in T2 and T3. They agree to within the run-boundary granularity; I did not run their scripts.
