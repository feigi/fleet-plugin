# Do a ticket's area history or the facts of the files it names change which Cell wins? (issue #4588)

Research note for map #4570. It measures; it rules on nothing and recommends nothing.

## Answer

**No. On this record none of the 22 derived inputs (12 area history, 7 file facts, 3 spread) changes which Cell wins beyond what the search for it finds on shuffled data. Evidence: moderate that no effect larger than the record's detection limit exists; none either way below it. One input (the count of earlier Pulls on the ticket's paths) shows task-high's saving differing between its halves at p = 0.03 after counting all 25 cuts: the Cells tie on cost in the half with the shorter history and task-high is cheaper in the other.**

- **Cost winner unchanged on every side.** task-high is cheaper per merged PR than slow-high on 53 of the 55 cut sides holding at least 10 Pulls of each Cell, its range wholly below 0 on 38; slow-high is cheaper on 2, neither with a range wholly above 0 (§ 4). Pooled: -3.43 [-5.43, -1.37] $, 111 task-high / 113 slow-high Pulls.
- **Best grouping against the permutation null (§ 7.1).** One input: $0.48 per merged PR (4.6%, `path_fail > 0.333`) against a null 95th percentile of 0.52, p = 0.077 (column null) / 0.055 (row null); two inputs: $0.67 (6.6%) against 0.85, p = 0.223 / 0.152; minutes: 8.03 and 12.34 against 11.40 and 15.35, p >= 0.24. At the Router's `MIN_N` of 20 that grouping's group of 26 slow-high / 27 task-high Pulls takes slow-high (task-high failed 10 of 27, slow-high 2 of 26). Held out (§ 7.3: 5 folds x 10 repeats) the one-input gain is +0.04 [-0.57, 0.49] $ (0.4%; 5 of 10 repeats above the null's 95th percentile 0.26), the two-input gain -0.63.
- **The one interaction that clears its null (§ 5).** `path_n > 17.5`: where the ticket's paths have at most 17 earlier Pulls the Cells tie on $ (+0.25 [-2.11, 2.60], 60 task-high / 52 slow-high) and task-high fails 19.3 points more [4.3, 33.7], past the 15-point floor; above it task-high is 6.57 $ cheaper [-9.76, -3.61]. Interaction -6.83 [-10.67, -3.10], p = 0.002 alone, p = 0.032 (column) / 0.028 (row) as the largest of the 25 cuts. Its in-sample grouping gain is $0.12 (1.2%).
- **Sorting.** The area-history inputs do not sort Spend or a failed first review: `path_n` alone has a rank correlation with Spend whose range excludes 0 (+0.25 [0.12, 0.37]; +0.47 with the recorded `paths`), the other eleven lie in -0.13 to +0.09 with ranges holding 0, AUC for a failed first review 0.40 to 0.57. File facts sort Spend (rho +0.26 to +0.40 on six of seven, `lines_total` +0.40 [0.28, 0.51]) about as the recorded `paths` does (+0.36) and below `brief_chars` (+0.46), and none has an AUC range excluding 0.5 (§ 3).
- **Power (§§ 4-6).** The smallest interaction the record could detect is $5.73 to 12.74 per merged PR (1.7 to 3.7 times the pooled gap of 3.43); the observed interactions would need 81 to 1.3e+5 Pulls per Cell (median 909; 1 of 25 within the 113 held); the pooled gap itself needs 90. [not measurable] below those sizes.
- **Tried:** 22 inputs, 26 cuts, 67 sides, 75 interaction ranges (7 exclude 0, 3.8 expected), 42 rank ranges (10 exclude, 2.1 expected), 60 one-input and 1714 two-input partitions on two objectives (§ 10).

## Method, source and reproduction

Every table and quoted line below is printed by `docs/research/area-history-inputs-derive.mjs` and pasted here unedited from its stdout; the prose around them is hand-written, and a statement the script did not print is marked `[INFERENCE]`. `§n.m` names a section of the script's output, which the headings below follow. The script imports the Router's own modules from the checkout it sits in:

- **Pull set**: `attribute({ features, members, tiers, windowStart: "2026-10-03" })` over `docs/metrics/{ticket-features,member-outcomes,tier-outcomes}.tsv`, filtered to `exploration_draw !== "" || sizing_src === "rule"` (`ticket-router.mjs` `fitPulls`), then `tally(units, generations(all)).pulls`: counted, newest generation, merged, `run_date <= 2026-10-31`, the last day the draw was uniform over slow-high, task-high and smol-high (dearer-cell-by-difficulty § 0). 256 Pulls: slow-high 113, task-high 111, smol-high 32.
- **Comparisons**: `compareCells` and `bootstrapDiffCI` (`pull-attribution.mjs`), over strata = stretch x draw set K (as dearer-cell-by-difficulty), so a figure for a group is the Router's, pooled over the strata in which both Cells have a Pull in the group; `bootUnit`, `mulberry32`, `TRIP_POINTS`. The grouping search of § 7 is router-inputs § 6's, over plain sums per group and Cell; its floor test is checked against `compareCells(...).underFloor` on every group.
- **Issue text and git**: `gh issue view <n> --json number,title,body,labels,comments,createdAt,updatedAt,state` for the 277 tickets of the Pulls an area history reads, cached outside the repository (default `<tmpdir>/area-history-inputs-cache`; the script refuses a cache inside the repo); `briefText` / `briefPaths` run on it. The cache here was filled on 2026-12-09; the newest `updatedAt` among its issues is 2026-11-02. Git facts: the first-parent history of the checkout's HEAD (`git log --first-parent --name-only`, `git ls-tree -r`, `git cat-file --batch`), anchored at each Pull's dispatch commit so that later commits do not move them.
- **Measured at** `origin/main` `335d47d1` (2026-12-09).

Reproduce: `node docs/research/area-history-inputs-derive.mjs` from the repository root (Node >= 18; deterministic for a fixed cache and seed: two runs diff-identical; about a minute of CPU, minutes of wall time on a busy machine). Seeds: ranges `bootstrapDiffCI`'s default 1; permutations, rank-statistic bootstraps and folds from `--seed 20261209`; `--perms` (1000), `--boot` (2000), `--cache` documented in its header.

Conventions as router-inputs and dearer-cell-by-difficulty. $ and minutes are per merged PR (every Pull here merged, so they equal the Pull mean); fail = false claims / claims, its gap in points; gap = task-high - slow-high, so negative favours task-high; a range is `bootstrapDiffCI`'s 95%, 2000 resamples, `*` = excludes 0; `MDE` = `2.8016 * sqrt(Σ var/n)` from the measured per-Pull variances, 80% power at 5% two-sided. A "failed first review" is a Pull with `falseClaims > 0`. A numeric input is cut at the median of the slow-high / task-high Pulls that have it (strict `>`), `area` one category against the rest.

A Pull with no earlier Pull at a level has a count of 0 there and no Spend, fail rate or share (missing, not 0). Missing is handled the same way throughout: left out of a rank statistic (its `n` is shown), a side of its own in § 4 (`none`, outside both cut sides and so outside § 5's interaction), and a group of its own in § 7's partitions. Every file fact is missing for a Pull that names no path, and `days_since` for one whose existing named files have no commit before the dispatch commit.

The question's three families are derived for every population Pull (script §§ 1.1-1.5): **area history**, from Pulls whose session started strictly earlier (path, directory and top-level-area level; count, Spend per merged PR, false claims per claim, share served by slow-high); **file facts** at the dispatch commit (absent paths, line counts, commits in 30 days and in all history, days since the last commit); **spread** (distinct directories, distinct top-level areas, the primary area).

Window start 2026-10-03; 394 Pulls in the window, 394 in the Fit's set (ticket-router.mjs fitPulls); population: counted, merged, newest-generation Pulls of slow-high, task-high, smol-high with run_date <= 2026-10-31: 256 (slow-high 113, task-high 111, smol-high 32); 277 distinct tickets read; seed 20261209; perms 1000; boot 2000.

Issue cache: /var/folders/f2/z6860y1s2cjc1lh_snbsb1mh0000gn/T/area-history-inputs-cache (newest `updatedAt` among the 277 issues read: 2026-11-02T12:04:07.000Z; `briefText`/`briefPaths` run on that text).

## 0. The Pull set

Per Cell, newest generation, counted and merged, run_date <= 2026-10-31 (every one of these merged, so $ and minutes per merged PR equal the Pull mean). Fail = false claims / claims.

| Cell | Model | n | failed first review (Pulls) | failed/claims | $/merged | min/merged | $ per Pull sd |
|---|---|---|---|---|---|---|---|
| slow-high | claude-opus-5-5 | 113 | 20 | 20/113 | 13.87 | 124.9 | 9.91 |
| task-high | claude-sonnet-5-5 | 111 | 29 | 29/111 | 10.25 | 115.9 | 6.11 |
| smol-high | claude-haiku-5-5 | 32 | 18 | 18/32 | 11.06 | 110.3 | 7.04 |

task-high - slow-high over the 5 strata (stretch x draw set K) both Cells share, n 111 / 113 (Router `compareCells`; ranges `bootstrapDiffCI`, 2000 resamples): $ 10.24 vs 13.67, gap -3.43 [-5.43, -1.37] *; minutes 116.8 vs 124.0, gap -7.2 [-27.6, 10.9]; fail 25.3% vs 18.0%, gap +7.2 pts [-3.1, 17.7]; under the 15-point floor: false.

MDE on this pool (80% power, 5% two-sided, 2.8016 * sqrt(Σ var/n), per-Pull sd): $ 3.08, minutes 27.6, fail 15.4 pts.

smol-high - slow-high over the 2 strata they share (draw set K = 3 only), n 32 / 44: $ 11.45 vs 14.18, gap -2.73 [-6.51, 1.11]; minutes gap -2.1 [-29.8, 25.1]; fail 59.0% vs 26.5%, gap +32.4 pts [11.8, 52.9] *; under the floor: true.

Reading. The population is router-inputs' Pull set recast on today's modules and data as dearer-cell-by-difficulty § 6 recasts it. The counts (113 / 111), the plain means ($13.87 / $10.25) and the pooled gap (-3.43 [-5.43, -1.37]; that note's +3.43 [1.40, 5.39] with the Cells' order swapped, so the bootstrap draws in another order and the ends differ by 0.03 and 0.02) reproduce. smol-high is its newest generation only (32 Pulls; that note's 53 add 21 of claude-haiku-4-5) and shares two strata with slow-high.

## 1. What was derived

### 1.1 Ordering, and the Pulls an area history may read

Ordering key: the Pull's `session` id, which opens with the session's start time (`2026-10-11T10-52-47-055Z_<uuid>`), compared as a string. A Pull reads an earlier counted Pull of the Fit's set (any Cell, any generation, merged or not, `status` counted) when that Pull's session is strictly smaller and its ticket is another ticket. Pulls of one session run side by side and are not earlier than each other; the record holds no per-Pull dispatch time to order them by. 277 counted Pulls of the Fit's set with run_date <= 2026-10-31 (run dates 2026-10-11 to 2026-10-31); 0 of them have no session start time. The 256 population Pulls fall in 17 sessions of 1 to 37 Pulls (median 13), so an area history is a function of the sessions before the Pull's own.

A key is a spelled or resolved path (path level), a directory (directory level) or a top-level area (area level) that the earlier Pull's ticket also names; a Pull that names nothing at a level has no earlier Pull at it. Counts over the 256 population Pulls (224 slow-high / task-high):

| level | earlier Pulls: median | max | Pulls with none | with none, stricter history |
|---|---|---|---|---|
| path | 20 | 157 | 29 | 36 |
| dir | 90.5 | 237 | 17 | 30 |
| area | 117 | 247 | 15 | 28 |

Stricter history (sensitivity, § 9): only merged earlier Pulls whose Ruling is dated before this Pull's run_date, so the outcome is on record at dispatch. Its median earlier-Pull count at path / directory / area level: 11.5 / 34 / 42.

Modal Cell of the earlier Pulls (most-served; a tie goes to the Cell of the latest of the tied), over the 224 slow-high / task-high Pulls:

| level | none | slow-high | task-high | smol-high | other |
|---|---|---|---|---|---|
| path | 27 | 86 | 90 | 21 | 0 |
| dir | 16 | 55 | 132 | 21 | 0 |
| area | 14 | 69 | 120 | 21 | 0 |

### 1.2 The dispatch commit

Method: the newest first-parent commit of HEAD whose committer time is at or before the Pull's session start time (not its run date, and not its PR's base). Found for 256 of 256 population Pulls; not found for 0. Among the 277 Pulls an area history reads, not found for 0. 16 distinct commits. Hours between that commit and the session start: median 6.8, 90th percentile 20.3, max 24.0. The tree at that commit (`git ls-tree -r`) is what a named token is read against.

[INFERENCE] a session merges PRs while it runs and a Pull is dispatched some time after the session starts, so a late Pull of a session meets a newer main than this commit; the record has no per-Pull dispatch time. § 1.4 compares the result with the line counts the Router itself recorded at dispatch.

### 1.3 What the brief's backticked tokens name at the dispatch commit

`briefPaths` tokens of the 256 population Pulls by what they name there (`classify`: `found` = the tree holds the token from the root as a file or directory (`exact`), or exactly one file ends in it (`base` for a bare name, `suffix` for a path such as `run-team/SKILL.md`); `ambiguous` = several files do; `new` = none does, but the token is spelled under a directory the tree has or with an extension the tree has; `dropped` = placeholders, globs, flags, names with an extension the tree lacks; `outside` = absolute, `~`, URL or `..`):

| kind | resolved by | spelled | tokens |
|---|---|---|---|
| found | exact | with / | 982 |
| found | base | bare | 545 |
| dropped | - | - | 201 |
| dropped | - | bare | 156 |
| dropped | - | with / | 142 |
| new | - | with / | 122 |
| found | suffix | with / | 98 |
| outside | - | - | 83 |
| new | - | bare | 72 |
| found | exact | bare | 59 |
| ambiguous | - | bare | 29 |
| ambiguous | - | with / | 3 |

Named paths per Pull (found + new, distinct): median 5, max 33; 10 of 256 Pulls name none (their file facts are missing, their directories 0, their area `none`). Of the named paths, 193 of 1666 are `new` at their dispatch commit.

The `new` tokens that recur (up to 12 of 125 distinct; [INFERENCE] some are runtime or generated files and not files a ticket creates):

| token | Pulls |
|---|---|
| tests/support/label-map-seed.mjs | 7 |
| .fleet/phase0.json | 6 |
| .fleet/heartbeat.json | 5 |
| board.json | 5 |
| .fleet/ledger.md | 4 |
| phase0.json | 4 |
| phase0.mjs | 4 |
| plugin/scripts/label-map.mjs | 4 |
| pull.json | 4 |
| review.json | 4 |
| .fleet/cost-guard.json | 3 |
| .fleet/ledger.2026-10-17T063733Z.md | 3 |

### 1.4 The line counts against the ones the Router recorded at dispatch

61 Pulls of the Fit's set carry a recorded `named_paths` (none dated before 2026-11-01 does, so none is in the population). Their spelled paths (a token with a `/`; a bare name the Router reads only from the root) number 323; read at the commit found for their session start: identical entry (line count, `dir` or `-`) on 306 (94.7%); the Router recorded `-` where the tree has the file on 0; the tree lacks what the Router found on 13. Where both are line counts: 182, identical on 178; the other 4 differ by a median 3.01% of the recorded count (max 3.9%).

### 1.5 The inputs

22 derived inputs in three families; `n` = slow-high / task-high Pulls that have a value (of 224). Numeric inputs are cut at the median of those Pulls (strict `>`; `>=` when nothing exceeds the median), `area` one category against the rest.

| family | input | definition | n | median | min | max | cut |
|---|---|---|---|---|---|---|---|
| area history | path_n | count of earlier Pulls naming one of this ticket's paths | 224 | 17.5 | 0 | 157 | > 17.5 |
| area history | path_usd | Spend per merged PR (Σ spend / Σ merged) of the earlier Pulls naming one of this ticket's paths; missing when there are none | 197 | 13.457 | 2.374 | 24.606 | > 13.457 |
| area history | path_fail | false claims per claim of the earlier Pulls naming one of this ticket's paths; missing when there are none | 197 | 0.4 | 0 | 1 | > 0.4 |
| area history | path_slow | share of the earlier Pulls naming one of this ticket's paths that slow-high served; missing when there are none | 197 | 0.352 | 0 | 1 | > 0.352 |
| area history | dir_n | count of earlier Pulls naming a path in one of this ticket's directories | 224 | 93.5 | 0 | 237 | > 93.5 |
| area history | dir_usd | Spend per merged PR (Σ spend / Σ merged) of the earlier Pulls naming a path in one of this ticket's directories; missing when there are none | 208 | 12.682 | 8.601 | 16.647 | > 12.682 |
| area history | dir_fail | false claims per claim of the earlier Pulls naming a path in one of this ticket's directories; missing when there are none | 208 | 0.392 | 0 | 0.667 | > 0.392 |
| area history | dir_slow | share of the earlier Pulls naming a path in one of this ticket's directories that slow-high served; missing when there are none | 208 | 0.349 | 0 | 0.75 | > 0.349 |
| area history | area_n | count of earlier Pulls naming a path in one of this ticket's top-level areas | 224 | 124.5 | 0 | 247 | > 124.5 |
| area history | area_usd | Spend per merged PR (Σ spend / Σ merged) of the earlier Pulls naming a path in one of this ticket's top-level areas; missing when there are none | 210 | 12.562 | 11.04 | 14.691 | > 12.562 |
| area history | area_fail | false claims per claim of the earlier Pulls naming a path in one of this ticket's top-level areas; missing when there are none | 210 | 0.406 | 0 | 0.615 | > 0.406 |
| area history | area_slow | share of the earlier Pulls naming a path in one of this ticket's top-level areas that slow-high served; missing when there are none | 210 | 0.342 | 0 | 0.422 | > 0.342 |
| file facts | new_any | 1 when a named path is absent at the dispatch commit, else 0 | 215 | 0 | 0 | 1 | > 0 |
| file facts | new_share | absent named paths / named paths | 215 | 0 | 0 | 1 | > 0 |
| file facts | lines_total | Σ line counts of the named files that exist at the dispatch commit | 215 | 3057 | 0 | 32229 | > 3057 |
| file facts | lines_max | the longest named file that exists at the dispatch commit, in lines | 215 | 1348 | 0 | 30338 | > 1348 |
| file facts | commits30 | Σ over the existing named files of first-parent commits touching the file in the 30 days to the dispatch commit | 215 | 58 | 0 | 699 | > 58 |
| file facts | commits_all | the same over all history to the dispatch commit | 215 | 76 | 0 | 791 | > 76 |
| file facts | days_since | days from the newest commit touching any existing named file to the session start; missing when none has a commit | 198 | 0.6 | 0.001 | 14.383 | > 0.6 |
| spread | dirs | distinct directories of the named paths | 224 | 3 | 0 | 16 | > 3 |
| spread | n_areas | distinct top-level areas of the named paths | 224 | 3 | 0 | 5 | > 3 |
| spread | area | the top-level area holding most named paths (plugin/scripts, plugin/agents, docs, tests, other, none; none = no named path) | 224 | plugin/scripts 112, plugin/agents 0, docs 27, tests 30, other 42, none 13 | | | = plugin/scripts; = plugin/agents; = docs; = tests; = other |

Reading. The record orders Pulls by session, and the 256 Pulls fall in 17 sessions, one of them of 37 Pulls, so an area history is a function of earlier sessions and the first sessions have none: 29, 17 and 15 Pulls have no earlier Pull on a path, a directory or an area (36, 30 and 28 under the stricter history). The area-level history is close to the same set for every Pull (median 117 earlier Pulls of 277), so it is a measure of time and of the area, not of the ticket. The dispatch commit is found for every Pull; it is the main of the session's start, a median 6.8 hours before it. Against the 323 spelled paths of the 61 Pulls whose `named_lines` the Router recorded at dispatch (none dated before 2026-11-01, so none in the population) it gives the same entry on 306 (94.7%), and the same line count on 178 of 182 where both are counts. Of the 1666 named paths 193 are `new`, and the ones that recur include `.fleet/heartbeat.json`, `board.json` and `phase0.json`: [INFERENCE] files a run writes, not files a ticket creates, so `new_any` is "names something absent from the tree", which includes them.

## 2. Is the drawn Cell independent of the derived inputs?

The draw hashes the session and the ticket (`drawCell`, ledger-grammar.mjs) and reads no feature, and an area history reads only earlier Pulls, so none of these inputs should depend on the Cell drawn. Check as router-inputs § 1, with the Cell label shuffled inside each stratum (stretch x draw set K, the strata every comparison below is made in) instead of each draw-set period: Kruskal-Wallis H (numeric) or chi-square (`area`) of the drawn Cell against the input inside each stratum, on the Pulls that have a value, summed over the strata; p = share of 2000 within-stratum shuffles of the Cell labels with a statistic at least as large (add-one). Two pools: the 224 slow-high / task-high Pulls, and all 256 Pulls of the three Cells.

| input | slow/task: stat | p | three Cells: stat | p |
|---|---|---|---|---|
| path_n | 1.03 | 0.96 | 1.07 | 0.99 |
| path_usd | 6.82 | 0.14 | 11.35 | 0.07 |
| path_fail | 4.50 | 0.35 | 4.57 | 0.59 |
| path_slow | 3.76 | 0.45 | 6.05 | 0.43 |
| dir_n | 3.35 | 0.58 | 5.06 | 0.60 |
| dir_usd | 1.52 | 0.81 | 4.34 | 0.65 |
| dir_fail | 1.19 | 0.89 | 2.87 | 0.83 |
| dir_slow | 10.21 | 0.03 | 11.39 | 0.08 |
| area_n | 1.82 | 0.82 | 3.74 | 0.75 |
| area_usd | 2.45 | 0.68 | 4.72 | 0.57 |
| area_fail | 3.67 | 0.47 | 7.19 | 0.30 |
| area_slow | 2.98 | 0.57 | 4.41 | 0.63 |
| new_any | 2.93 | 0.46 | 5.54 | 0.28 |
| new_share | 2.65 | 0.58 | 4.80 | 0.46 |
| lines_total | 7.63 | 0.18 | 8.15 | 0.32 |
| lines_max | 5.75 | 0.34 | 6.09 | 0.54 |
| commits30 | 7.34 | 0.21 | 7.53 | 0.39 |
| commits_all | 8.47 | 0.14 | 9.22 | 0.24 |
| days_since | 5.33 | 0.35 | 8.17 | 0.29 |
| dirs | 5.40 | 0.38 | 6.71 | 0.43 |
| n_areas | 5.63 | 0.29 | 6.20 | 0.46 |
| area | 18.68 | 0.45 | 28.26 | 0.37 |
| brief_chars (recorded, for scale) | 5.64 | 0.34 | 6.21 | 0.50 |
| criteria (recorded, for scale) | 10.86 | 0.04 | 19.44 | 0.00 |
| comments (recorded, for scale) | 5.36 | 0.24 | 11.00 | 0.06 |
| age_days (recorded, for scale) | 3.56 | 0.46 | 9.20 | 0.10 |
| paths (recorded, for scale) | 14.00 | 0.01 | 15.78 | 0.03 |
| test_paths (recorded, for scale) | 5.19 | 0.31 | 6.12 | 0.43 |
| xrefs (recorded, for scale) | 3.49 | 0.61 | 3.50 | 0.83 |

22 derived inputs tested; with p < 0.05: slow/task 1, three Cells 0 (about 1.1 expected by chance in each). Smallest p: 0.03 and 0.07; Bonferroni threshold 0.0023.

Reading. Within strata, one of the 22 derived inputs (`dir_slow`, p = 0.03) separates slow-high from task-high at 5% and none separates the three Cells, against about 1.1 expected; the recorded inputs shown for scale do no better (`paths` p = 0.01 and 0.03, `criteria` 0.04 and 0.00, slow/task and three Cells). The inputs do not depend on the Cell drawn, as the construction predicts.

## 3. How well each input sorts tickets

Over the 224 slow-high / task-high Pulls that have a value for the input (n), both Cells pooled: Spearman rho of the input with the Pull's Spend per merged PR (= its Spend), and AUC of the input for a failed first review (`falseClaims > 0`: the probability that a failed Pull has a larger input than a passed one, ties half). Ranges: 2000 bootstrap resamples of the Pulls, 2.5th to 97.5th percentile; `*` = range excludes 0 (rho) or 0.5 (AUC). The last six columns are the same statistics within one Cell (point values; smol-high has 32 Pulls). The recorded inputs tried earlier are printed last, for scale (not counted below).

| input | n | rho with Spend [range] | AUC for failed first review [range] | rho slow / task / smol | AUC slow / task / smol | rho with recorded `paths` / `brief_chars` |
|---|---|---|---|---|---|---|
| path_n | 224 | +0.25 [0.12, 0.37] * | 0.51 [0.41, 0.60] | +0.35 / +0.13 / +0.01 | 0.61 / 0.44 / 0.45 | +0.47 / +0.37 |
| path_usd | 197 | +0.04 [-0.11, 0.18] | 0.51 [0.41, 0.60] | +0.06 / +0.03 / +0.27 | 0.51 / 0.50 / 0.64 | +0.13 / -0.09 |
| path_fail | 197 | -0.06 [-0.20, 0.08] | 0.46 [0.36, 0.55] | +0.02 / -0.18 / +0.04 | 0.52 / 0.41 / 0.43 | +0.12 / -0.02 |
| path_slow | 197 | +0.04 [-0.09, 0.18] | 0.56 [0.46, 0.66] | +0.06 / +0.05 / -0.17 | 0.54 / 0.57 / 0.36 | +0.01 / -0.01 |
| dir_n | 224 | +0.08 [-0.05, 0.20] | 0.45 [0.36, 0.53] | +0.07 / +0.08 / -0.15 | 0.45 / 0.44 / 0.42 | +0.31 / +0.17 |
| dir_usd | 208 | +0.05 [-0.09, 0.19] | 0.51 [0.41, 0.60] | +0.11 / +0.01 / +0.17 | 0.46 / 0.54 / 0.60 | +0.03 / -0.00 |
| dir_fail | 208 | +0.08 [-0.05, 0.21] | 0.56 [0.47, 0.65] | +0.12 / +0.05 / +0.05 | 0.60 / 0.53 / 0.51 | +0.17 / +0.01 |
| dir_slow | 208 | -0.06 [-0.19, 0.07] | 0.43 [0.35, 0.52] | -0.16 / +0.06 / -0.03 | 0.34 / 0.49 / 0.45 | -0.08 / -0.10 |
| area_n | 224 | +0.04 [-0.09, 0.17] | 0.43 [0.34, 0.52] | +0.02 / +0.04 / -0.18 | 0.44 / 0.43 / 0.39 | +0.23 / +0.15 |
| area_usd | 210 | -0.13 [-0.26, 0.01] | 0.43 [0.34, 0.53] | -0.16 / -0.14 / +0.02 | 0.35 / 0.50 / 0.55 | -0.22 / -0.05 |
| area_fail | 210 | +0.09 [-0.05, 0.22] | 0.57 [0.48, 0.66] | +0.14 / +0.03 / +0.14 | 0.59 / 0.55 / 0.54 | +0.04 / -0.06 |
| area_slow | 210 | -0.12 [-0.25, 0.01] | 0.40 [0.32, 0.49] * | -0.25 / +0.05 / -0.27 | 0.32 / 0.47 / 0.36 | -0.11 / -0.14 |
| new_any | 215 | +0.29 [0.16, 0.41] * | 0.55 [0.47, 0.62] | +0.36 / +0.19 / +0.12 | 0.47 / 0.61 / 0.50 | +0.23 / +0.14 |
| new_share | 215 | +0.26 [0.13, 0.38] * | 0.56 [0.47, 0.64] | +0.34 / +0.18 / +0.10 | 0.47 / 0.62 / 0.50 | +0.12 / +0.07 |
| lines_total | 215 | +0.40 [0.28, 0.51] * | 0.57 [0.48, 0.66] | +0.41 / +0.39 / +0.24 | 0.58 / 0.56 / 0.50 | +0.62 / +0.40 |
| lines_max | 215 | +0.33 [0.21, 0.45] * | 0.57 [0.48, 0.66] | +0.34 / +0.34 / +0.15 | 0.53 / 0.60 / 0.44 | +0.42 / +0.25 |
| commits30 | 215 | +0.32 [0.19, 0.44] * | 0.57 [0.48, 0.66] | +0.38 / +0.30 / +0.55 | 0.59 / 0.55 / 0.71 | +0.70 / +0.34 |
| commits_all | 215 | +0.32 [0.18, 0.44] * | 0.57 [0.48, 0.66] | +0.39 / +0.28 / +0.52 | 0.60 / 0.53 / 0.67 | +0.69 / +0.35 |
| days_since | 198 | -0.09 [-0.22, 0.05] | 0.47 [0.37, 0.57] | -0.14 / -0.08 / -0.29 | 0.42 / 0.52 / 0.37 | -0.32 / -0.15 |
| dirs | 224 | +0.23 [0.11, 0.36] * | 0.53 [0.44, 0.61] | +0.25 / +0.23 / +0.20 | 0.56 / 0.50 / 0.48 | +0.80 / +0.43 |
| n_areas | 224 | +0.24 [0.11, 0.36] * | 0.51 [0.43, 0.60] | +0.24 / +0.24 / +0.19 | 0.55 / 0.48 / 0.47 | +0.74 / +0.42 |
| brief_chars (recorded) | 224 | +0.46 [0.35, 0.55] * | 0.63 [0.55, 0.71] * | +0.50 / +0.43 / +0.32 | 0.68 / 0.59 / 0.59 | +0.56 / +1.00 |
| criteria (recorded) | 224 | +0.33 [0.21, 0.44] * | 0.57 [0.47, 0.66] | +0.35 / +0.29 / -0.06 | 0.63 / 0.53 / 0.52 | +0.04 / +0.46 |
| comments (recorded) | 224 | -0.09 [-0.22, 0.05] | 0.44 [0.34, 0.54] | -0.08 / -0.10 / +0.07 | 0.50 / 0.39 / 0.47 | +0.22 / +0.35 |
| age_days (recorded) | 224 | +0.23 [0.11, 0.36] * | 0.53 [0.45, 0.62] | +0.22 / +0.28 / +0.24 | 0.49 / 0.56 / 0.53 | +0.35 / +0.30 |
| paths (recorded) | 224 | +0.36 [0.24, 0.48] * | 0.61 [0.53, 0.71] * | +0.42 / +0.37 / +0.19 | 0.62 / 0.60 / 0.44 | +1.00 / +0.56 |
| test_paths (recorded) | 224 | +0.17 [0.04, 0.30] * | 0.51 [0.43, 0.60] | +0.11 / +0.23 / +0.08 | 0.47 / 0.54 / 0.49 | +0.58 / +0.30 |
| xrefs (recorded) | 224 | +0.31 [0.18, 0.43] * | 0.58 [0.49, 0.66] | +0.36 / +0.26 / +0.11 | 0.53 / 0.62 / 0.58 | +0.36 / +0.38 |

The categorical input `area` (primary area of the named paths), by category over the same Pulls: Pulls, mean Spend per Pull, Pulls with a failed first review:

| area | n slow / task | $ slow | $ task | failed slow | failed task |
|---|---|---|---|---|---|
| plugin/scripts | 59 / 53 | 14.29 | 11.35 | 11/59 | 16/53 |
| plugin/agents | 0 / 0 | - | - | 0/0 | 0/0 |
| docs | 14 / 13 | 14.63 | 8.12 | 2/14 | 1/13 |
| tests | 14 / 16 | 11.07 | 10.56 | 1/14 | 4/16 |
| other | 20 / 22 | 15.59 | 9.11 | 6/20 | 6/22 |
| none | 6 / 7 | 8.72 | 8.74 | 0/6 | 2/7 |

21 numeric derived inputs x 2 statistics = 42 ranges: 10 exclude the no-effect value (about 2.1 expected by chance alone; the inputs are not independent).

Reading. Of the 12 area-history inputs only `path_n` sorts Spend (rho +0.25 [0.12, 0.37]; it correlates +0.47 with the recorded `paths`); the Spend and fail-rate of earlier Pulls (`path_usd`, `dir_usd`, `area_usd`, `*_fail`) sort nothing: rho -0.13 to +0.09, AUC 0.43 to 0.57, every range holding 0 (0.5). `area_slow`, the share of earlier Pulls that slow-high served, has an AUC of 0.40 [0.32, 0.49] for a failed first review and nothing else about it excludes 0. The file facts sort Spend as the number of named paths does (rho +0.26 to +0.40 on six of the seven, with `paths` +0.12 to +0.70) and a failed first review barely (AUC 0.55 to 0.57, ranges holding 0.5). The spread inputs `dirs` and `n_areas` sort Spend at +0.23 / +0.24 and correlate +0.80 / +0.74 with `paths`. The per-Cell columns give the same statistics inside each Cell. 10 of the 42 ranges exclude the no-effect value, 2.1 expected by chance alone, and the inputs overlap each other and the recorded ones. [INFERENCE] the sorts the file facts and spread have are the size of the ticket, which `paths` and `brief_chars` already carry.

## 4. task-high - slow-high on each side of each cut

Pool: the 224 counted, merged, newest-generation slow-high / task-high Pulls with run_date <= 2026-10-31. Gap = task-high - slow-high, so negative favours task-high. Every figure is the Router's `compareCells` over the strata (stretch x draw set K) in which both Cells have a Pull on that side, $ and minutes per merged PR, fail = false claims per claim in %, its gap in points; range = `bootstrapDiffCI` (2000 resamples); `*` = range excludes 0. n = Pulls in those strata. `MDE $` = smallest $ gap 80%-powered at 5% two-sided from the side's per-Pull sd and n. `none` is the side whose input is missing.

| input | cut | side | n task / slow | $ task | $ slow | $ gap [range] | MDE $ | min gap [range] | fail task | fail slow | fail gap pts [range] | task-high under the floor |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| path_n | > 17.5 | <= 17.5 | 60 / 52 | 10.21 | 9.95 | +0.25 [-2.11, 2.60] | 3.55 | +6.9 [-12.2, 25.2] | 31.6% | 12.3% | +19.3 [4.3, 33.7] * | yes |
| path_n | > 17.5 | > 17.5 | 51 / 61 | 10.33 | 16.90 | -6.57 [-9.76, -3.61] * | 4.51 | -18.8 [-47.5, 14.6] | 19.3% | 23.1% | -3.8 [-19.2, 11.9] | no |
| path_usd | > 13.457 | <= 13.457 | 46 / 53 | 10.06 | 13.18 | -3.12 [-6.18, 0.10] | 5.08 | -18.7 [-42.2, 3.6] | 25.7% | 17.1% | +8.6 [-6.7, 24.6] | no |
| path_usd | > 13.457 | > 13.457 | 50 / 48 | 11.63 | 15.60 | -3.97 [-6.67, -1.26] * | 4.27 | +11.6 [-19.1, 47.6] | 29.7% | 18.0% | +11.6 [-5.0, 28.2] | no |
| path_usd | > 13.457 | none | 13 / 12 | 6.30 | 9.37 | -3.07 [-6.19, -0.14] * | 5.59 | -18.1 [-59.3, 16.8] | 5.6% | 22.5% | -16.8 [-33.7, 5.6] | no |
| path_fail | > 0.4 | <= 0.4 | 54 / 49 | 11.32 | 13.60 | -2.28 [-5.10, 0.46] | 4.19 | -2.1 [-30.9, 28.7] | 29.7% | 20.3% | +9.4 [-5.5, 24.0] | no |
| path_fail | > 0.4 | > 0.4 | 42 / 52 | 9.88 | 15.04 | -5.16 [-8.63, -1.94] * | 5.13 | -12.0 [-41.4, 14.8] | 21.3% | 14.2% | +7.1 [-7.2, 22.7] | no |
| path_fail | > 0.4 | none | 13 / 12 | 6.30 | 9.37 | -3.07 [-6.19, -0.14] * | 5.59 | -18.1 [-59.3, 16.8] | 5.6% | 22.5% | -16.8 [-33.7, 5.6] | no |
| path_slow | > 0.352 | <= 0.352 | 43 / 56 | 11.87 | 14.31 | -2.45 [-5.97, 0.98] | 5.20 | -1.5 [-26.1, 23.1] | 26.3% | 16.5% | +9.8 [-5.2, 25.3] | no |
| path_slow | > 0.352 | > 0.352 | 53 / 45 | 10.02 | 14.00 | -3.98 [-6.55, -1.36] * | 4.06 | -8.8 [-38.3, 25.6] | 30.0% | 20.7% | +9.3 [-7.6, 26.4] | no |
| path_slow | > 0.352 | none | 13 / 12 | 6.30 | 9.37 | -3.07 [-6.19, -0.14] * | 5.59 | -18.1 [-59.3, 16.8] | 5.6% | 22.5% | -16.8 [-33.7, 5.6] | no |
| dir_n | > 93.5 | <= 93.5 | 57 / 55 | 10.14 | 13.70 | -3.56 [-6.51, -0.52] * | 4.79 | -14.2 [-31.5, 2.8] | 29.5% | 19.9% | +9.6 [-6.0, 25.2] | no |
| dir_n | > 93.5 | > 93.5 | 54 / 58 | 10.32 | 13.55 | -3.23 [-6.24, -0.49] * | 3.93 | -0.2 [-34.6, 36.2] | 21.5% | 15.9% | +5.6 [-8.0, 19.7] | no |
| dir_usd | > 12.682 | <= 12.682 | 50 / 54 | 10.40 | 12.91 | -2.52 [-5.52, 0.49] | 4.86 | +10.6 [-20.9, 43.6] | 31.3% | 18.1% | +13.2 [-2.4, 29.2] | no |
| dir_usd | > 12.682 | > 12.682 | 53 / 51 | 10.24 | 15.15 | -4.92 [-7.73, -1.97] * | 4.15 | -22.9 [-40.2, -4.5] * | 20.0% | 18.0% | +2.0 [-14.0, 17.1] | no |
| dir_usd | > 12.682 | none | 6 / 8 | 10.68 | 8.25 | +2.43 [-4.72, 8.18] | 10.18 | -23.1 [-79.7, 30.2] | 16.4% | 14.8% | +1.6 [-14.8, 34.4] | no |
| dir_fail | > 0.392 | <= 0.392 | 52 / 50 | 9.58 | 13.39 | -3.80 [-6.45, -1.23] * | 3.77 | +1.1 [-29.4, 35.9] | 22.7% | 15.2% | +7.6 [-6.3, 21.3] | no |
| dir_fail | > 0.392 | > 0.392 | 50 / 53 | 11.21 | 15.19 | -3.98 [-7.34, -0.57] * | 5.11 | -15.6 [-38.5, 4.5] | 28.8% | 22.5% | +6.3 [-11.3, 22.9] | no |
| dir_fail | > 0.392 | none | 6 / 8 | 10.68 | 8.25 | +2.43 [-4.72, 8.18] | 10.18 | -23.1 [-79.7, 30.2] | 16.4% | 14.8% | +1.6 [-14.8, 34.4] | no |
| dir_slow | > 0.349 | <= 0.349 | 51 / 53 | 9.79 | 15.07 | -5.28 [-8.42, -2.04] * | 5.01 | -23.4 [-44.8, -4.5] * | 25.6% | 24.3% | +1.3 [-14.7, 17.8] | no |
| dir_slow | > 0.349 | > 0.349 | 52 / 52 | 10.74 | 13.03 | -2.29 [-4.81, 0.30] | 3.91 | +9.8 [-21.6, 44.8] | 24.8% | 10.6% | +14.1 [0.1, 28.1] * | no |
| dir_slow | > 0.349 | none | 6 / 8 | 10.68 | 8.25 | +2.43 [-4.72, 8.18] | 10.18 | -23.1 [-79.7, 30.2] | 16.4% | 14.8% | +1.6 [-14.8, 34.4] | no |
| area_n | > 124.5 | <= 124.5 | 61 / 51 | 10.33 | 12.98 | -2.65 [-5.42, 0.12] | 4.13 | -9.8 [-24.8, 5.5] | 29.1% | 22.1% | +7.0 [-9.2, 23.1] | no |
| area_n | > 124.5 | > 124.5 | 50 / 62 | 10.16 | 14.10 | -3.94 [-6.89, -1.14] * | 4.43 | -3.2 [-35.8, 30.0] | 21.6% | 13.5% | +8.1 [-6.6, 22.0] | no |
| area_usd | > 12.562 | <= 12.562 | 55 / 50 | 10.90 | 14.85 | -3.95 [-7.45, -0.71] * | 5.28 | -12.7 [-40.5, 13.7] | 23.2% | 26.3% | -3.1 [-18.4, 13.7] | no |
| area_usd | > 12.562 | > 12.562 | 48 / 57 | 9.61 | 13.35 | -3.74 [-6.30, -1.17] * | 3.67 | -4.2 [-28.8, 23.7] | 27.0% | 12.4% | +14.6 [0.3, 29.0] * | no |
| area_usd | > 12.562 | none | 5 / 6 | 10.65 | 8.69 | +1.96 [-6.94, 8.88] | 12.17 | -23.7 [-97.3, 44.6] | 20.4% | 0.0% | +20.4 [0.0, 61.2] | yes |
| area_fail | > 0.406 | <= 0.406 | 56 / 55 | 10.12 | 12.70 | -2.58 [-5.10, -0.13] * | 3.60 | +6.1 [-22.5, 36.9] | 21.9% | 13.6% | +8.3 [-6.1, 22.3] | no |
| area_fail | > 0.406 | > 0.406 | 47 / 50 | 10.36 | 15.11 | -4.76 [-8.19, -1.15] * | 5.37 | -18.5 [-40.1, 2.3] | 30.0% | 25.6% | +4.4 [-12.4, 23.9] | no |
| area_fail | > 0.406 | none | 5 / 6 | 10.65 | 8.69 | +1.96 [-6.94, 8.88] | 12.17 | -23.7 [-97.3, 44.6] | 20.4% | 0.0% | +20.4 [0.0, 61.2] | yes |
| area_slow | > 0.342 | <= 0.342 | 51 / 55 | 9.78 | 15.42 | -5.64 [-8.87, -2.57] * | 4.90 | -23.0 [-44.1, -2.9] * | 22.4% | 27.6% | -5.2 [-20.7, 10.4] | no |
| area_slow | > 0.342 | > 0.342 | 52 / 52 | 10.58 | 12.31 | -1.73 [-4.31, 0.86] | 3.89 | +11.0 [-18.9, 45.6] | 28.1% | 9.1% | +19.0 [4.4, 33.6] * | yes |
| area_slow | > 0.342 | none | 5 / 6 | 10.65 | 8.69 | +1.96 [-6.94, 8.88] | 12.17 | -23.7 [-97.3, 44.6] | 20.4% | 0.0% | +20.4 [0.0, 61.2] | yes |
| new_any | > 0 | <= 0 | 66 / 66 | 9.57 | 11.14 | -1.57 [-3.84, 0.70] | 3.46 | +8.6 [-14.7, 34.2] | 19.1% | 19.5% | -0.4 [-13.6, 13.2] | no |
| new_any | > 0 | > 0 | 40 / 39 | 11.86 | 17.64 | -5.79 [-9.02, -2.43] * | 5.49 | -40.0 [-67.8, -13.6] * | 37.8% | 16.7% | +21.1 [1.6, 40.5] * | yes |
| new_any | > 0 | none | 3 / 4 | 6.06 | 4.76 | +1.29 [-2.07, 4.65] | 5.71 | -9.4 [-70.1, 39.8] | 0.0% | 0.0% | +0.0 [0.0, 0.0] | no |
| new_share | > 0 | <= 0 | 66 / 66 | 9.57 | 11.14 | -1.57 [-3.84, 0.70] | 3.46 | +8.6 [-14.7, 34.2] | 19.1% | 19.5% | -0.4 [-13.6, 13.2] | no |
| new_share | > 0 | > 0 | 40 / 39 | 11.86 | 17.64 | -5.79 [-9.02, -2.43] * | 5.49 | -40.0 [-67.8, -13.6] * | 37.8% | 16.7% | +21.1 [1.6, 40.5] * | yes |
| new_share | > 0 | none | 3 / 4 | 6.06 | 4.76 | +1.29 [-2.07, 4.65] | 5.71 | -9.4 [-70.1, 39.8] | 0.0% | 0.0% | +0.0 [0.0, 0.0] | no |
| lines_total | > 3057 | <= 3057 | 49 / 60 | 7.85 | 10.30 | -2.44 [-4.87, -0.08] * | 3.53 | -7.9 [-31.7, 14.7] | 19.1% | 12.3% | +6.8 [-6.1, 19.1] | no |
| lines_total | > 3057 | > 3057 | 57 / 49 | 12.60 | 18.52 | -5.92 [-9.15, -2.81] * | 4.68 | -14.7 [-44.4, 18.0] | 30.5% | 27.2% | +3.3 [-13.8, 21.1] | no |
| lines_total | > 3057 | none | 3 / 4 | 6.06 | 4.76 | +1.29 [-2.07, 4.65] | 5.71 | -9.4 [-70.1, 39.8] | 0.0% | 0.0% | +0.0 [0.0, 0.0] | no |
| lines_max | > 1348 | <= 1348 | 52 / 56 | 8.35 | 10.35 | -2.00 [-4.38, 0.30] | 3.44 | -4.4 [-27.8, 18.9] | 20.9% | 15.3% | +5.6 [-8.3, 19.9] | no |
| lines_max | > 1348 | > 1348 | 54 / 53 | 12.40 | 17.98 | -5.58 [-9.09, -2.55] * | 4.79 | -13.0 [-43.3, 18.5] | 28.6% | 23.0% | +5.6 [-10.5, 21.6] | no |
| lines_max | > 1348 | none | 3 / 4 | 6.06 | 4.76 | +1.29 [-2.07, 4.65] | 5.71 | -9.4 [-70.1, 39.8] | 0.0% | 0.0% | +0.0 [0.0, 0.0] | no |
| commits30 | > 58 | <= 58 | 51 / 58 | 8.84 | 11.53 | -2.69 [-5.44, -0.03] * | 4.48 | -5.5 [-27.2, 15.9] | 18.9% | 13.6% | +5.3 [-7.2, 18.1] | no |
| commits30 | > 58 | > 58 | 55 / 51 | 12.00 | 16.48 | -4.48 [-7.28, -1.75] * | 4.08 | -8.6 [-35.7, 20.5] | 31.3% | 24.8% | +6.5 [-10.3, 23.9] | no |
| commits30 | > 58 | none | 3 / 4 | 6.06 | 4.76 | +1.29 [-2.07, 4.65] | 5.71 | -9.4 [-70.1, 39.8] | 0.0% | 0.0% | +0.0 [0.0, 0.0] | no |
| commits_all | > 76 | <= 76 | 49 / 59 | 9.02 | 11.60 | -2.57 [-5.40, 0.07] | 4.46 | -11.7 [-35.0, 11.5] | 19.8% | 13.4% | +6.4 [-7.2, 20.3] | no |
| commits_all | > 76 | > 76 | 57 / 50 | 11.68 | 16.65 | -4.97 [-7.98, -2.05] * | 4.05 | -4.5 [-30.8, 23.4] | 29.9% | 25.2% | +4.7 [-11.8, 20.3] | no |
| commits_all | > 76 | none | 3 / 4 | 6.06 | 4.76 | +1.29 [-2.07, 4.65] | 5.71 | -9.4 [-70.1, 39.8] | 0.0% | 0.0% | +0.0 [0.0, 0.0] | no |
| days_since | > 0.6 | <= 0.6 | 60 / 46 | 11.22 | 15.86 | -4.65 [-8.00, -1.41] * | 4.72 | -13.2 [-46.5, 20.0] | 27.3% | 21.7% | +5.6 [-9.6, 21.2] | no |
| days_since | > 0.6 | > 0.6 | 39 / 53 | 9.28 | 12.74 | -3.46 [-5.93, -0.91] * | 4.49 | -4.5 [-23.4, 15.4] | 22.2% | 15.0% | +7.2 [-8.8, 23.5] | no |
| days_since | > 0.6 | none | 12 / 14 | 8.22 | 10.15 | -1.93 [-6.91, 2.58] | 8.14 | -23.0 [-58.7, 12.2] | 26.1% | 14.0% | +12.1 [-11.8, 38.2] | no |
| dirs | > 3 | <= 3 | 59 / 66 | 9.01 | 12.15 | -3.13 [-5.57, -0.63] * | 4.14 | -5.0 [-28.6, 22.2] | 26.6% | 16.4% | +10.2 [-2.4, 24.2] | no |
| dirs | > 3 | > 3 | 52 / 47 | 11.67 | 15.33 | -3.66 [-6.94, -0.51] * | 4.43 | -10.1 [-38.8, 16.5] | 23.6% | 17.3% | +6.3 [-9.6, 22.3] | no |
| n_areas | > 3 | <= 3 | 88 / 89 | 9.40 | 13.39 | -3.99 [-6.24, -1.70] * | 3.58 | -13.9 [-35.8, 7.5] | 27.4% | 16.9% | +10.5 [-0.9, 22.9] | no |
| n_areas | > 3 | > 3 | 23 / 22 | 13.79 | 13.74 | +0.05 [-3.67, 3.90] | 5.55 | +29.2 [-6.5, 67.2] | 15.1% | 14.9% | +0.2 [-19.8, 19.5] | no |
| area | = plugin/scripts | not plugin/scripts | 58 / 54 | 9.22 | 13.10 | -3.89 [-7.09, -1.01] * | 5.00 | -16.0 [-38.6, 6.2] | 21.6% | 17.4% | +4.3 [-9.9, 18.1] | no |
| area | = plugin/scripts | = plugin/scripts | 53 / 59 | 11.19 | 13.50 | -2.30 [-4.65, 0.12] | 3.72 | +5.1 [-22.4, 35.7] | 29.2% | 18.3% | +11.0 [-4.0, 26.6] | no |
| area | = plugin/agents | not plugin/agents | 111 / 113 | 10.24 | 13.67 | -3.43 [-5.43, -1.37] * | 3.08 | -7.2 [-27.6, 10.9] | 25.3% | 18.0% | +7.2 [-3.1, 17.7] | no |
| area | = docs | not docs | 98 / 99 | 10.47 | 13.65 | -3.18 [-5.38, -1.02] * | 3.06 | -5.8 [-26.5, 14.3] | 27.7% | 18.7% | +9.0 [-2.5, 20.9] | no |
| area | = docs | = docs | 13 / 14 | 8.76 | 13.17 | -4.41 [-9.50, 0.21] | 12.37 | -14.8 [-51.3, 20.8] | 5.4% | 11.4% | -6.0 [-22.8, 10.9] | no |
| area | = tests | not tests | 95 / 99 | 10.20 | 13.98 | -3.78 [-6.17, -1.44] * | 3.34 | -11.1 [-30.8, 8.9] | 25.9% | 19.0% | +6.9 [-4.5, 18.7] | no |
| area | = tests | = tests | 10 / 12 | 10.02 | 12.40 | -2.39 [-8.46, 3.34] | 7.62 | +26.9 [-22.2, 85.0] | 28.1% | 6.3% | +21.9 [-3.1, 46.9] | yes |
| area | = other | not other | 89 / 93 | 10.45 | 13.06 | -2.60 [-4.78, -0.43] * | 3.31 | +1.3 [-19.1, 23.7] | 24.4% | 14.9% | +9.5 [-1.7, 21.7] | no |
| area | = other | = other | 22 / 19 | 8.21 | 14.98 | -6.77 [-11.46, -2.26] * | 8.13 | -43.3 [-81.0, -8.4] * | 25.0% | 22.1% | +2.9 [-19.6, 26.7] | no |

Pooled: $ gap -3.43 [-5.43, -1.37]. Of the 55 sides with at least 10 Pulls of each Cell, task-high is cheaper per merged PR than slow-high on 53, with a range wholly below 0 on 38; slow-high is cheaper on 2, with a range wholly above 0 on 0.

Sides with at least the Router's MIN_N (20) Pulls of each Cell: 48. On 4 of them task-high is under the 15-point floor against slow-high (pooled over the side's strata, `compareCells(...).underFloor`), the sides where the rule of § 7 cannot pick task-high: path_n <= 17.5 ($ gap +0.25 [-2.11, 2.60], fail gap +19.3 pts, n 60/52); area_slow > 0.342 ($ gap -1.73 [-4.31, 0.86], fail gap +19.0 pts, n 52/52); new_any > 0 ($ gap -5.79 [-9.02, -2.43], fail gap +21.1 pts, n 40/39); new_share > 0 ($ gap -5.79 [-9.02, -2.43], fail gap +21.1 pts, n 40/39).

Reading. The cost gap points the same way on almost every cut side: 53 of 55 sides with at least 10 Pulls of each Cell, and neither of the two with slow-high ahead has a range above 0. The sides where the gap is nearest 0 are the lighter ones: `path_n <= 17.5` (+0.25 [-2.11, 2.60]), `n_areas > 3` (+0.05 [-3.67, 3.90], 23 / 22 Pulls), `area_slow > 0.342` (-1.73 [-4.31, 0.86]), `commits_all <= 76` (-2.57 [-5.40, 0.07]), `lines_max <= 1348` (-2.00 [-4.38, 0.30]); each is a tie that its range does not separate from a saving of about $2 to 3, and not a win for slow-high. The `MDE $` column puts the side-level resolution at about $3 to $12 per merged PR. Where the Router's floor applies, task-high is past it on 4 of the 48 sides with at least `MIN_N` Pulls of each Cell: `path_n <= 17.5`, `area_slow > 0.342`, and `new_any > 0` with `new_share > 0` (the same 40 / 39 Pulls: -5.79 [-9.02, -2.43] $, fail +21.1 points [1.6, 40.5]). On those the cost gap (a saving of 5.79 on the last) and the floor point to different Cells; the table prints both and decides nothing.

## 5. Interactions: does the gap differ between the two sides of a cut?

Interaction = (gap on the `>`/category side) - (gap on the other side), task-high - slow-high, from the Router's gaps on each side; range = the difference of two independent bootstrap draws of the Router's gap, 2000 draws (each one `bootstrapDiffCI` call with `iterations: 1`; ends rounded to 0.01 as the Router rounds them); `*` = range excludes 0. n = [> task, > slow, other task, other slow]. Pulls with a missing input (`none`) are on neither side. `MDE` = smallest interaction 80%-powered at 5% two-sided (2.8016 * sqrt of the four groups' variances / n).

| input | cut | n | $ interaction [range] | perm p | MDE $ | min interaction [range] | MDE min | fail interaction pts [range] | MDE fail pts |
|---|---|---|---|---|---|---|---|---|---|
| path_n | > 17.5 | 51/61/60/52 | -6.83 [-10.67, -3.10] * | 0.002 | 5.73 | -25.7 [-60.8, 11.0] | 54.0 | -23.1 [-44.4, -2.7] * | 30.1 |
| path_usd | > 13.457 | 50/48/46/53 | -0.85 [-5.06, 3.69] | 0.713 | 6.64 | +30.4 [-8.2, 69.4] | 59.3 | +3.1 [-19.4, 25.1] | 33.4 |
| path_fail | > 0.4 | 42/52/54/49 | -2.88 [-7.35, 1.46] | 0.234 | 6.62 | -9.8 [-52.5, 30.3] | 58.8 | -2.3 [-23.8, 18.0] | 33.3 |
| path_slow | > 0.352 | 53/45/43/56 | -1.54 [-5.79, 2.64] | 0.506 | 6.60 | -7.2 [-46.8, 33.6] | 60.0 | -0.5 [-22.6, 20.3] | 33.6 |
| dir_n | > 93.5 | 54/58/57/55 | +0.34 [-3.60, 4.35] | 0.882 | 6.19 | +14.0 [-23.6, 53.3] | 54.2 | -4.0 [-25.8, 17.8] | 30.7 |
| dir_usd | > 12.682 | 53/51/50/54 | -2.40 [-6.37, 1.94] | 0.290 | 6.39 | -33.5 [-72.8, 3.4] | 57.6 | -11.2 [-33.2, 9.6] | 32.1 |
| dir_fail | > 0.392 | 51/53/52/52 | -0.18 [-4.39, 3.98] | 0.930 | 6.35 | -16.7 [-57.1, 20.0] | 57.1 | -1.3 [-23.6, 22.0] | 32.0 |
| dir_slow | > 0.349 | 52/52/51/53 | +2.99 [-0.87, 7.10] | 0.201 | 6.36 | +33.2 [-5.7, 73.6] | 56.9 | +12.8 [-9.2, 34.1] | 31.9 |
| area_n | > 124.5 | 50/62/61/51 | -1.29 [-5.35, 2.63] | 0.513 | 6.06 | +6.6 [-29.9, 42.8] | 54.3 | +1.2 [-20.0, 22.8] | 30.9 |
| area_usd | > 12.562 | 48/57/55/50 | +0.21 [-3.80, 4.68] | 0.924 | 6.44 | +8.6 [-27.7, 49.4] | 58.6 | +17.6 [-3.9, 38.6] | 32.3 |
| area_fail | > 0.406 | 47/50/56/57 | -2.18 [-6.22, 1.99] | 0.333 | 6.46 | -24.6 [-62.5, 12.5] | 55.4 | -3.9 [-26.8, 18.6] | 32.4 |
| area_slow | > 0.342 | 52/52/51/55 | +3.91 [-0.13, 8.26] | 0.087 | 6.26 | +34.0 [-4.3, 73.9] | 56.0 | +24.2 [2.4, 45.4] * | 31.6 |
| new_any | > 0 | 40/43/66/66 | -4.21 [-8.36, 0.04] | 0.074 | 6.49 | -48.6 [-85.3, -11.0] * | 53.7 | +21.5 [-1.6, 45.1] | 32.9 |
| new_share | > 0 | 40/43/66/66 | -4.21 [-8.32, 0.05] | 0.067 | 6.49 | -48.6 [-86.1, -13.2] * | 53.7 | +21.5 [-0.2, 44.7] | 32.9 |
| lines_total | > 3057 | 57/49/49/60 | -3.47 [-7.36, 0.58] | 0.090 | 5.86 | -6.7 [-46.0, 31.7] | 55.1 | -3.5 [-25.7, 17.4] | 31.7 |
| lines_max | > 1348 | 54/53/52/56 | -3.58 [-7.62, 0.25] | 0.085 | 5.90 | -8.6 [-45.9, 29.9] | 56.0 | -0.1 [-21.4, 21.8] | 31.7 |
| commits30 | > 58 | 55/51/51/58 | -1.80 [-5.67, 2.17] | 0.395 | 6.06 | -3.1 [-39.0, 34.6] | 55.5 | +1.2 [-20.1, 22.6] | 31.5 |
| commits_all | > 76 | 57/50/49/59 | -2.39 [-6.24, 1.54] | 0.252 | 6.03 | +7.2 [-27.5, 43.7] | 54.8 | -1.8 [-23.2, 19.6] | 31.6 |
| days_since | > 0.6 | 39/53/60/46 | +1.19 [-3.07, 5.34] | 0.578 | 6.51 | +8.7 [-28.5, 46.3] | 56.7 | +1.7 [-21.2, 25.1] | 33.2 |
| dirs | > 3 | 52/47/59/66 | -0.53 [-4.54, 3.28] | 0.801 | 6.07 | -5.1 [-43.4, 32.6] | 55.6 | -3.9 [-24.1, 16.6] | 31.0 |
| n_areas | > 3 | 23/24/88/89 | +4.04 [-0.59, 8.44] | 0.091 | 6.60 | +43.1 [0.3, 86.8] * | 61.9 | -10.3 [-33.4, 12.9] | 36.5 |
| area | = plugin/scripts | 53/59/58/54 | +1.58 [-2.33, 5.30] | 0.494 | 6.23 | +21.2 [-14.6, 58.1] | 56.0 | +6.7 [-12.9, 27.7] | 30.8 |
| area | = plugin/agents | 0/0/111/113 | not estimable: a Cell is absent on a side | | | | | | |
| area | = docs | 13/14/98/99 | -1.23 [-6.76, 3.85] | 0.796 | 12.74 | -9.1 [-52.2, 33.1] | 71.9 | -15.0 [-35.1, 4.1] | 37.4 |
| area | = tests | 16/14/95/99 | +1.39 [-5.17, 7.40] | 0.648 | 8.32 | +37.9 [-16.1, 98.2] | 72.3 | +15.0 [-13.4, 45.8] | 39.7 |
| area | = other | 22/20/89/93 | -4.17 [-9.41, 1.05] | 0.228 | 8.77 | -44.6 [-87.2, -2.5] * | 69.7 | -6.6 [-32.7, 20.1] | 42.5 |

`perm p`: share of 1000 shuffles of that input's column across the Pulls (the Cells and outcomes kept together) whose |z| of the $ interaction (interaction / its standard error from the four groups' per-Pull variances) is at least the observed one (add-one). Largest observed |z| over the 25 cuts: 3.34 (path_n > 17.5, interaction -6.83). The same maximum over the cuts in each shuffle: column shuffles (each input on its own) median 2.24, 95th percentile 3.13, max 4.52, p = 0.032; row shuffles (whole feature rows) median 2.13, 95th percentile 3.17, max 4.11, p = 0.028.

Smallest interaction detectable (80% power, 5% two-sided) across the 25 estimable cuts: $ 5.73 to 12.74, minutes 53.7 to 72.3, fail 30.1 to 42.5 pts. The pooled $ gap is -3.43.

25 interactions x 3 measures: 75 ranges; 7 exclude 0 (about 3.8 expected by chance alone; the cuts are not independent). By measure: usd 1, minutes 4, fail 2. Families: area history 2 of 12 cuts, file facts 2 of 7 cuts, spread 2 of 6 cuts.

Cuts with a range excluding 0: path_n > 17.5 (usd, fail; n 51/61/60/52); area_slow > 0.342 (fail; n 52/52/51/55); new_any > 0 (minutes; n 40/43/66/66); new_share > 0 (minutes; n 40/43/66/66); n_areas > 3 (minutes; n 23/24/88/89); area = other (minutes; n 22/20/89/93).

Reading. 7 of the 75 interaction ranges exclude 0 (3.8 expected), 1 of 25 on $ (`path_n`), 4 on minutes and 2 on fail; `new_any` and `new_share` are one partition counted twice. The `perm p` column asks, for each cut, how often shuffling that input's column gives an interaction as large relative to its standard error: `path_n > 17.5` 0.002, and the six next-smallest are 0.067 to 0.091 (`new_share`, `new_any`, `area_slow`, `lines_max`, `lines_total`, `n_areas`), none of them counting the 25 cuts. Counting them, the largest |z| over the cuts (3.34, `path_n`) is above the 95th percentile of the same maximum on shuffled data (3.13 column, 3.17 row): p = 0.032 / 0.028. So the evidence that the saving of task-high is not the same over the range of earlier Pulls on the ticket's paths is moderate-to-weak (one cut of 25 at p about 0.03 on $, counted against the 25 cuts and not against the three measures or the other searches of this note), and what it shows is a tie in cost on the half with the shorter history, not a reversal. [INFERENCE] the interaction of `lines_total`, `new_any` and `commits_all` with the gap (the saving is larger on bigger tickets; ranges mostly holding 0) is the pattern dearer-cell-by-difficulty found for a difficulty score: the gap grows with the Spend a ticket is expected to cost. The smallest interaction the record could detect is $5.73 at best and 12.74 at worst, against a pooled gap of 3.43: an interaction of the size of the pooled gap is below the detection limit of every cut.

## 6. Pulls per Cell a difference of the observed size would need

For each cut, the interaction observed in § 5 treated as the true size: Pulls per Cell (task-high and slow-high each, the two sides together, equal sides assumed) so that an interaction that size is 80%-detectable at 5% two-sided: 2 x 2.8016² x Σ per-Pull variances of the four groups / interaction². Held: 111 task-high, 113 slow-high.

| input | cut | $ interaction | Pulls per Cell | fail interaction pts | Pulls per Cell | pooled $ gap itself: Pulls per Cell |
|---|---|---|---|---|---|---|
| path_n | > 17.5 | -6.83 | 81 | -23.1 | 193 | 90 |
| path_usd | > 13.457 | -0.85 | 6,042 | +3.1 | 11,656 | 90 |
| path_fail | > 0.4 | -2.88 | 529 | -2.3 | 20,298 | 90 |
| path_slow | > 0.352 | -1.54 | 1,849 | -0.5 | 4.1e+5 | 90 |
| dir_n | > 93.5 | +0.34 | 38,293 | -4.0 | 6,573 | 90 |
| dir_usd | > 12.682 | -2.40 | 742 | -11.2 | 854 | 90 |
| dir_fail | > 0.392 | -0.18 | 1.3e+5 | -1.3 | 65,228 | 90 |
| dir_slow | > 0.349 | +2.99 | 473 | +12.8 | 645 | 90 |
| area_n | > 124.5 | -1.29 | 2,502 | +1.2 | 79,408 | 90 |
| area_usd | > 12.562 | +0.21 | 94,208 | +17.6 | 347 | 90 |
| area_fail | > 0.406 | -2.18 | 909 | -3.9 | 7,019 | 90 |
| area_slow | > 0.342 | +3.91 | 273 | +24.2 | 180 | 90 |
| new_any | > 0 | -4.21 | 232 | +21.5 | 234 | 90 |
| new_share | > 0 | -4.21 | 232 | +21.5 | 234 | 90 |
| lines_total | > 3057 | -3.47 | 301 | -3.5 | 8,905 | 90 |
| lines_max | > 1348 | -3.58 | 292 | -0.1 | 2.1e+7 | 90 |
| commits30 | > 58 | -1.80 | 1,242 | +1.2 | 70,702 | 90 |
| commits_all | > 76 | -2.39 | 693 | -1.8 | 34,242 | 90 |
| days_since | > 0.6 | +1.19 | 2,951 | +1.7 | 39,039 | 90 |
| dirs | > 3 | -0.53 | 14,712 | -3.9 | 6,894 | 90 |
| n_areas | > 3 | +4.04 | 228 | -10.3 | 963 | 90 |
| area | = plugin/scripts | +1.58 | 1,716 | +6.7 | 2,361 | 90 |
| area | = docs | -1.23 | 4,043 | -15.0 | 382 | 90 |
| area | = tests | +1.39 | 2,005 | +15.0 | 420 | 90 |
| area | = other | -4.17 | 271 | -6.6 | 2,620 | 90 |

Pulls per Cell for the observed $ interaction over the 25 cuts: smallest 81, median 909, largest 1.3e+5; 1 of them need no more than the 113 held. For the pooled $ gap of -3.43 itself: 90 per Cell.

Reading. At the observed sizes, 24 of the 25 cuts would need more than the 113 Pulls a Cell holds, the median cut 909 and the largest 1.3e+5; the one that does not is `path_n` (81). A $3.43 gap, the pooled one, needs 90 per Cell, and the dearer-cell note's 82 per Cell for +3.62 is the same formula. The fail-rate interactions need 180 to 2e+7 per Cell. The record answers about interactions of $5.7 and up and not below; [not measurable] for the smaller ones the inputs may carry.

## 7. Does the best grouping beat a permutation null?

Routing value of a grouping, as router-inputs § 6: each group takes the Cell with the lowest figure per merged PR among the Cells with >= minN Pulls in that group that clear the quality floor against slow-high there; a group where no Cell qualifies takes the one-Cell choice. The value is the groups' Pull-share-weighted figure; a grouping's gain is the one-Cell choice's value minus the routed value, both over the grouping's own group shares, so a grouping that moves no group off the one-Cell choice gains exactly 0. Gains are in-sample. The pool is the 224 slow-high / task-high Pulls pooled over both periods (both Cells were drawn at equal odds in each); the figures here are the plain Σ/Σ merged per group and Cell, not the stratum-pooled `compareCells` figures of §§ 4-5. The floor test is the integer cross-product `compareCells` applies to one stratum (checked below).

Floor check: the integer test and `compareCells(...).underFloor` (one stratum) agree on 169 of 169 groups of the one-input cuts.

### 7.1 slow-high vs task-high, minN = 20 (the Router's MIN_N)

Pool 224 Pulls (slow-high 113, task-high 111); 60 candidate cuts over 22 inputs; depth 2 = every pair of cuts of two different inputs; a group needs >= 20 Pulls of a Cell for that Cell to be picked there, and a non-default Cell must clear the floor (15 points) against slow-high in that group. One-Cell baseline: $ 10.25/merged at task-high; minutes 115.9/merged at task-high.

Partitions scored: 60 one-input, 1714 two-input.

Top one-input groupings by $ per merged PR (gain = one-Cell value - routed value; positive is better):

| grouping | gain | % of baseline | per-group pick (Cells in order slow/task) |
|---|---|---|---|
| path_fail > 0.333 | 0.48 $ | 4.6% | g0: task-high (n 12/15; failed 2/2); g1: slow-high (n 26/27; failed 2/10); g2: task-high (n 75/69; failed 16/17) |
| path_n > 3 | 0.22 $ | 2.1% | g0: slow-high (n 29/33; failed 3/10); g1: task-high (n 84/78; failed 17/19) |
| path_n > 17.5 | 0.12 $ | 1.2% | g0: slow-high (n 52/60; failed 6/19); g1: task-high (n 61/51; failed 14/10) |
| path_n > 59 | 0.00 $ | 0.0% | g0: task-high (n 85/85; failed 13/24); g1: task-high (n 28/26; failed 7/5) |
| path_usd > 12.372 | 0.00 $ | 0.0% | g0: task-high (n 12/15; failed 2/2); g1: task-high (n 29/21; failed 6/6); g2: task-high (n 72/75; failed 12/21) |

Top two-input groupings by $ per merged PR (gain = one-Cell value - routed value; positive is better):

| grouping | gain | % of baseline | per-group pick (Cells in order slow/task) |
|---|---|---|---|
| path_fail > 0.333 & lines_total > 1129.5 | 0.67 $ | 6.6% | g0: task-high (n 4/5; failed 0/1); g1: task-high (n 5/6; failed 1/0); g2: task-high (n 3/4; failed 1/1); g4: task-high (n 6/9; failed 0/3); g5: slow-high (n 20/18; failed 2/7); g7: task-high (n 18/10; failed 4/1); g8: task-high (n 57/59; failed 12/16) |
| path_n > 17.5 & path_slow > 0.352 | 0.61 $ | 5.9% | g0: task-high (n 12/15; failed 2/2); g1: slow-high (n 23/20; failed 0/7); g2: task-high (n 17/25; failed 4/10); g4: task-high (n 33/23; failed 9/4); g5: task-high (n 28/28; failed 5/6) |
| path_n > 17.5 & path_slow > 0.424 | 0.59 $ | 5.7% | g0: task-high (n 12/15; failed 2/2); g1: slow-high (n 25/26; failed 0/8); g2: task-high (n 15/19; failed 4/9); g4: task-high (n 54/43; failed 14/9); g5: task-high (n 7/8; failed 0/1) |
| path_n > 17.5 & area_slow > 0.342 | 0.41 $ | 4.0% | g0: task-high (n 6/8; failed 0/2); g1: task-high (n 22/28; failed 5/7); g2: slow-high (n 24/24; failed 1/10); g4: task-high (n 33/23; failed 10/5); g5: task-high (n 28/28; failed 4/5) |
| path_n > 17.5 & path_fail > 0.333 | 0.39 $ | 3.8% | g0: task-high (n 12/15; failed 2/2); g1: slow-high (n 20/24; failed 1/10); g2: slow-high (n 20/21; failed 3/7); g4: task-high (n 6/3; failed 1/0); g5: task-high (n 55/48; failed 13/10) |

Top one-input groupings by minutes per merged PR (gain = one-Cell value - routed value; positive is better):

| grouping | gain | % of baseline | per-group pick (Cells in order slow/task) |
|---|---|---|---|
| area_fail > 0.345 | 8.0 min | 6.9% | g0: task-high (n 6/8; failed 0/2); g1: slow-high (n 30/24; failed 3/5); g2: task-high (n 77/79; failed 17/22) |
| area_slow > 0.375 | 6.8 min | 5.8% | g0: task-high (n 6/8; failed 0/2); g1: task-high (n 80/80; failed 18/24); g2: slow-high (n 27/23; failed 2/3) |
| dir_n > 155 | 6.1 min | 5.2% | g0: task-high (n 84/85; failed 17/25); g1: slow-high (n 29/26; failed 3/4) |
| n_areas > 3 | 5.7 min | 4.9% | g0: task-high (n 89/88; failed 15/25); g1: slow-high (n 24/23; failed 5/4) |
| area_slow > 0.342 | 5.0 min | 4.3% | g0: task-high (n 6/8; failed 0/2); g1: task-high (n 55/51; failed 15/12); g2: slow-high (n 52/52; failed 5/15) |

Top two-input groupings by minutes per merged PR (gain = one-Cell value - routed value; positive is better):

| grouping | gain | % of baseline | per-group pick (Cells in order slow/task) |
|---|---|---|---|
| dir_usd > 12.682 & area_usd > 12.303 | 12.3 min | 10.6% | g0: task-high (n 6/8; failed 0/2); g1: task-high (n 1/0; failed 0/0); g2: task-high (n 1/0; failed 1/0); g4: task-high (n 19/23; failed 6/8); g5: slow-high (n 35/27; failed 4/8); g7: task-high (n 6/4; failed 2/0); g8: task-high (n 45/49; failed 7/11) |
| dir_usd > 12.682 & area_fail > 0.406 | 12.0 min | 10.4% | g0: task-high (n 6/8; failed 0/2); g1: task-high (n 2/0; failed 1/0); g4: slow-high (n 25/25; failed 1/6); g5: task-high (n 29/25; failed 9/10); g7: task-high (n 30/31; failed 5/7); g8: task-high (n 21/22; failed 4/4) |
| dir_usd > 12.682 & area_slow > 0.342 | 11.6 min | 10.0% | g0: task-high (n 6/8; failed 0/2); g1: task-high (n 1/0; failed 1/0); g2: task-high (n 1/0; failed 0/0); g4: task-high (n 32/28; failed 9/9); g5: slow-high (n 22/22; failed 1/7); g7: task-high (n 22/23; failed 5/3); g8: task-high (n 29/30; failed 4/8) |
| dir_usd > 12.682 & dir_slow > 0.349 | 11.4 min | 9.8% | g0: task-high (n 8/8; failed 1/2); g4: task-high (n 30/27; failed 9/10); g5: slow-high (n 24/23; failed 1/6); g7: task-high (n 23/24; failed 4/3); g8: task-high (n 28/29; failed 5/8) |
| dir_usd > 12.682 & new_share > 0.177 | 11.0 min | 9.5% | g0: task-high (n 4/5; failed 0/1); g1: task-high (n 1/0; failed 1/0); g2: task-high (n 3/3; failed 0/1); g4: slow-high (n 44/38; failed 9/10); g5: task-high (n 10/12; failed 1/6); g7: task-high (n 38/40; failed 6/5); g8: task-high (n 13/13; failed 3/6) |

Permutation null over 1000 shuffles: for each shuffle the largest gain over every candidate partition of that depth is kept. "column" shuffles each input's column across the Pulls on its own; "row" shuffles whole feature rows against the outcomes (keeps the inputs' mutual correlation); with one input the two are the same null. Both leave each Pull's drawn Cell and outcome together. p = (1 + #null max >= real best)/(1 + shuffles).

| metric | depth | real best gain | null median | null 95th pct | null max | p (column) | p (row) | 95th pct (row) |
|---|---|---|---|---|---|---|---|---|
| $ per merged PR | <= 1 input | 0.48 (4.6%) | 0.11 | 0.52 | 1.18 | 0.077 | 0.055 | 0.48 |
| $ per merged PR | <= 2 inputs | 0.67 (6.6%) | 0.56 | 0.85 | 1.25 | 0.223 | 0.152 | 0.81 |
| minutes per merged PR | <= 1 input | 8.03 (6.9%) | 7.65 | 11.40 | 17.39 | 0.424 | 0.320 | 10.98 |
| minutes per merged PR | <= 2 inputs | 12.34 (10.6%) | 12.15 | 15.35 | 20.59 | 0.454 | 0.248 | 14.46 |

Each input on its own: its best cut by gain over its own cuts (the shuffle is that input's column alone):

| input | cuts | best $ cut | $ gain | null 95th pct | p | best minutes cut | minutes gain | null 95th pct | p |
|---|---|---|---|---|---|---|---|---|---|
| path_n | 3 | path_n > 3 | 0.22 | 0.00 | 0.018 | path_n > 17.5 | 2.4 | 6.9 | 0.364 |
| path_usd | 3 | path_usd > 12.372 | 0.00 | 0.08 | 0.949 | path_usd > 13.457 | 2.0 | 7.3 | 0.433 |
| path_fail | 3 | path_fail > 0.333 | 0.48 | 0.07 | 0.008 | path_fail > 0.333 | 3.5 | 7.4 | 0.249 |
| path_slow | 3 | path_slow > 0.286 | 0.00 | 0.10 | 0.932 | path_slow > 0.424 | 1.8 | 7.0 | 0.446 |
| dir_n | 3 | dir_n > 93.5 | 0.00 | 0.00 | 0.985 | dir_n > 155 | 6.1 | 7.1 | 0.080 |
| dir_usd | 3 | dir_usd > 12.467 | 0.00 | 0.04 | 0.975 | dir_usd > 12.682 | 4.1 | 6.6 | 0.190 |
| dir_fail | 3 | dir_fail > 0.345 | 0.00 | 0.03 | 0.964 | dir_fail > 0.345 | 3.4 | 7.5 | 0.281 |
| dir_slow | 3 | dir_slow > 0.311 | 0.00 | 0.04 | 0.967 | dir_slow > 0.349 | 4.2 | 7.1 | 0.197 |
| area_n | 3 | area_n > 124.5 | 0.00 | 0.00 | 0.972 | area_n > 176.75 | 4.8 | 6.6 | 0.130 |
| area_usd | 3 | area_usd > 12.303 | 0.00 | 0.06 | 0.965 | area_usd > 12.303 | 0.0 | 6.8 | 0.991 |
| area_fail | 3 | area_fail > 0.345 | 0.00 | 0.08 | 0.973 | area_fail > 0.345 | 8.0 | 7.4 | 0.038 |
| area_slow | 3 | area_slow > 0.31 | 0.00 | 0.02 | 0.967 | area_slow > 0.375 | 6.8 | 6.9 | 0.056 |
| new_any | 1 | new_any > 0 | -2.30 | 0.00 | 0.990 | new_any > 0 | -8.0 | 5.3 | 0.958 |
| new_share | 2 | new_share > 0.177 | -1.67 | 0.00 | 0.986 | new_share > 0.177 | -7.8 | 6.1 | 0.989 |
| lines_total | 3 | lines_total > 1129.5 | 0.00 | 0.04 | 0.977 | lines_total > 1129.5 | 0.0 | 7.0 | 0.988 |
| lines_max | 3 | lines_max > 653 | 0.00 | 0.01 | 0.972 | lines_max > 653 | 0.0 | 6.6 | 0.980 |
| commits30 | 3 | commits30 > 17 | 0.00 | 0.03 | 0.973 | commits30 > 17 | 0.0 | 7.3 | 0.986 |
| commits_all | 3 | commits_all > 21.5 | 0.00 | 0.05 | 0.954 | commits_all > 21.5 | 0.0 | 6.7 | 0.978 |
| days_since | 3 | days_since > 0.217 | 0.00 | 0.09 | 0.944 | days_since > 1.041 | 0.2 | 6.7 | 0.640 |
| dirs | 3 | dirs > 2 | 0.00 | 0.00 | 0.962 | dirs > 2 | 0.7 | 6.5 | 0.543 |
| n_areas | 2 | n_areas > 2 | 0.00 | 0.00 | 0.897 | n_areas > 3 | 5.7 | 5.6 | 0.047 |
| area | 1 | area (6 groups) | 0.00 | 0.00 | 0.486 | area (6 groups) | 2.0 | 4.6 | 0.174 |

### 7.2 slow-high vs task-high, minN = 10 (looser)

Pool 224 Pulls (slow-high 113, task-high 111); 60 candidate cuts over 22 inputs; depth 2 = every pair of cuts of two different inputs; a group needs >= 10 Pulls of a Cell for that Cell to be picked there, and a non-default Cell must clear the floor (15 points) against slow-high in that group. One-Cell baseline: $ 10.25/merged at task-high; minutes 115.9/merged at task-high.

Partitions scored: 60 one-input, 1714 two-input.

Permutation null over 1000 shuffles: for each shuffle the largest gain over every candidate partition of that depth is kept. "column" shuffles each input's column across the Pulls on its own; "row" shuffles whole feature rows against the outcomes (keeps the inputs' mutual correlation); with one input the two are the same null. Both leave each Pull's drawn Cell and outcome together. p = (1 + #null max >= real best)/(1 + shuffles).

| metric | depth | real best gain | null median | null 95th pct | null max | p (column) | p (row) | 95th pct (row) |
|---|---|---|---|---|---|---|---|---|
| $ per merged PR | <= 1 input | 0.48 (4.6%) | 0.18 | 0.55 | 1.18 | 0.094 | 0.060 | 0.50 |
| $ per merged PR | <= 2 inputs | 0.67 (6.6%) | 0.66 | 0.92 | 1.33 | 0.463 | 0.306 | 0.92 |
| minutes per merged PR | <= 1 input | 8.03 (6.9%) | 7.87 | 11.50 | 17.39 | 0.465 | 0.344 | 11.14 |
| minutes per merged PR | <= 2 inputs | 13.90 (12.0%) | 12.97 | 17.17 | 34.09 | 0.323 | 0.195 | 16.03 |

### 7.3 cross-validation, minN = 20

5-fold cross-validation, 10 repeats with different random folds. In each fold the best partition (highest in-sample gain; depth <= 1 or <= 2; the one-Cell rule if nothing gains) is chosen on the other folds' Pulls and applied to the held-out fold; a held-out Pull counts toward a policy's value only where its drawn Cell is the one the policy picks (the draw is even over the two Cells within a stratum, so the matched Pulls are an unbiased sample of that policy), and the one-Cell baseline (the Cell chosen on the training Pulls) is scored the same way. CV gain = baseline - policy over the matched Pulls, pooled over the folds; positive is better. Null: 100 whole-feature-row shuffles, one CV pass each.

| metric | depth | CV gain mean over repeats [min, max] | % of baseline | null mean | null 95th pct | repeats with gain > null 95th pct | most-chosen split |
|---|---|---|---|---|---|---|---|
| $ per merged PR | <= 1 | 0.04 [-0.57, 0.49] | 0.4% | -0.60 | 0.26 | 5/10 | path_fail > 0.333 (34/50 folds) |
| $ per merged PR | <= 2 | -0.63 [-1.83, 0.96] | -6.0% | -1.03 | -0.08 | 1/10 | path_n > 17.5 & path_slow > 0.424 (13/50 folds) |
| minutes per merged PR | <= 1 | -3.53 [-10.83, 0.86] | -3.0% | -3.12 | 8.33 | 0/10 | area_fail > 0.345 (21/50 folds) |
| minutes per merged PR | <= 2 | 0.01 [-8.28, 7.78] | 0.0% | -2.28 | 8.20 | 0/10 | dir_usd > 12.682 & area_usd > 12.303 (11/50 folds) |

Reading. The best grouping the search found is `path_fail > 0.333`: the 26 slow-high / 27 task-high Pulls whose earlier Pulls on the same paths had a fail rate of 0.333 or less go to slow-high (the floor rejects task-high there: 10 of 27 failed against 2 of 26), the 12 / 15 with no such history and the 75 / 69 above stay with task-high, a $0.48 gain (4.6%). It lies at the null's 95th percentile (0.52 column, 0.48 row; p = 0.077 / 0.055), is the same grouping at `minN = 10` (p = 0.094 / 0.060), is not near its null in minutes (p >= 0.24), and the best two-input grouping (0.67, 6.6%) is below the null's 95th percentile in both nulls. Each input's own best cut has small per-input p-values for gains of 0.48 (`path_fail`, p = 0.008) and 0.22 (`path_n`, p = 0.018) because the null for one input's three cuts is almost always exactly 0; the smaller of the two (0.008) is 0.18 by Bonferroni over 22 inputs, and the 0.077 / 0.055 above is the correction by the null itself. Held out (§ 7.3) the one-input gain falls to +0.04 [-0.57, 0.49] (0.4%), half the repeats above the null's 95th percentile (0.26): [INFERENCE] a weak signal at best, of a size ($0.04 to 0.48 of 10.25) that the record cannot tell from noise. Minutes: no grouping is near its null in-sample (p >= 0.24) or held out (0 of 10 repeats).

## 8. smol-high - slow-high

32 smol-high Pulls (newest generation, claude-haiku-5-5), drawn only while K = 3; every figure is `compareCells` over the strata the two Cells share (§ 0: 2; n 32 / 44), with the same cuts as § 4 (medians of the slow-high / task-high Pulls). A side is shown only when both Cells have at least the Router's MIN_N (20) Pulls in those strata; of the other sides the figures are not read.

| input | cut | side | n smol / slow | $ smol | $ slow | $ gap [range] | min gap [range] | fail smol | fail slow | fail gap pts [range] | smol-high under the floor |
|---|---|---|---|---|---|---|---|---|---|---|---|
| path_n | > 17.5 | > 17.5 | 23 / 21 | 12.25 | 17.78 | -5.53 [-10.93, -0.44] * | -7.2 [-50.3, 28.8] | 57.8% | 33.6% | +24.2 [-2.6, 50.1] | yes |
| path_slow | > 0.352 | <= 0.352 | 22 / 26 | 12.64 | 14.62 | -1.97 [-7.20, 2.92] | +12.4 [-26.5, 46.9] | 69.0% | 23.4% | +45.6 [20.4, 69.0] * | yes |
| dir_n | > 93.5 | <= 93.5 | 20 / 35 | 12.55 | 14.09 | -1.53 [-5.70, 2.69] | +10.0 [-15.1, 37.1] | 61.8% | 23.6% | +38.2 [14.4, 61.0] * | yes |
| dir_fail | > 0.392 | > 0.392 | 24 / 36 | 12.48 | 13.96 | -1.47 [-6.51, 3.28] | +6.2 [-30.7, 39.4] | 64.8% | 22.0% | +42.8 [19.1, 65.4] * | yes |
| dir_slow | > 0.349 | <= 0.349 | 26 / 35 | 11.65 | 14.60 | -2.95 [-7.62, 1.62] | +2.0 [-33.2, 33.3] | 56.3% | 30.2% | +26.1 [1.7, 50.5] * | yes |
| area_n | > 124.5 | <= 124.5 | 27 / 38 | 11.64 | 13.44 | -1.79 [-5.95, 2.11] | +6.5 [-15.9, 28.7] | 59.3% | 25.3% | +34.1 [10.7, 56.1] * | yes |
| area_usd | > 12.562 | <= 12.562 | 23 / 31 | 12.58 | 16.05 | -3.47 [-8.48, 1.30] | -2.4 [-44.0, 30.7] | 55.7% | 35.2% | +20.5 [-6.3, 46.8] | yes |
| area_fail | > 0.406 | > 0.406 | 27 / 39 | 11.73 | 14.78 | -3.05 [-7.66, 1.46] | -1.5 [-36.6, 29.3] | 57.6% | 26.9% | +30.7 [7.2, 53.4] * | yes |
| area_slow | > 0.342 | <= 0.342 | 27 / 36 | 11.60 | 14.62 | -3.02 [-7.60, 1.38] | -0.7 [-35.1, 30.6] | 58.2% | 29.4% | +28.7 [5.6, 52.4] * | yes |
| new_any | > 0 | <= 0 | 22 / 30 | 10.80 | 12.12 | -1.32 [-5.81, 3.01] | +10.8 [-16.1, 38.1] | 55.1% | 27.0% | +28.1 [2.8, 53.9] * | yes |
| new_share | > 0 | <= 0 | 22 / 30 | 10.80 | 12.12 | -1.32 [-5.81, 3.01] | +10.8 [-16.1, 38.1] | 55.1% | 27.0% | +28.1 [2.8, 53.9] * | yes |
| days_since | > 0.6 | <= 0.6 | 25 / 23 | 12.34 | 16.49 | -4.14 [-9.42, 1.14] | -10.8 [-53.2, 26.4] | 63.1% | 30.9% | +32.2 [6.6, 57.8] * | yes |
| n_areas | > 3 | <= 3 | 23 / 35 | 9.66 | 14.67 | -5.01 [-9.78, -0.73] * | -11.7 [-47.9, 18.9] | 59.0% | 28.5% | +30.5 [5.4, 53.1] * | yes |
| area | = plugin/agents | not plugin/agents | 32 / 44 | 11.45 | 14.18 | -2.73 [-6.51, 1.11] | -2.1 [-29.8, 25.1] | 59.0% | 26.5% | +32.4 [11.8, 52.9] * | yes |
| area | = docs | not docs | 31 / 39 | 11.71 | 13.91 | -2.20 [-6.78, 1.85] | -1.5 [-37.1, 27.1] | 62.2% | 27.2% | +35.0 [12.7, 56.7] * | yes |
| area | = tests | not tests | 26 / 40 | 12.06 | 14.56 | -2.50 [-6.89, 1.65] | +2.1 [-29.5, 31.5] | 63.3% | 26.2% | +37.1 [15.4, 58.4] * | yes |
| area | = other | not other | 25 / 33 | 11.28 | 12.09 | -0.81 [-4.80, 2.95] | +5.8 [-16.0, 29.0] | 59.1% | 24.8% | +34.3 [7.9, 57.4] * | yes |

Sides with both Cells present: 67; with at least 20 of each: 17. On those 17: smol-high cheaper per merged PR on 17 (range wholly below 0 on 2), dearer on 0 (wholly above 0 on 0); under the 15-point floor on 17; fail gap range wholly above 0 on 15.

Interactions (gap on the `>`/category side minus the gap on the other side, smol-high - slow-high; ranges as § 5) for the cuts on which all four groups (two Cells x two sides) hold at least 10 Pulls in the shared strata:

| input | cut | n | $ interaction [range] | MDE $ | fail interaction pts [range] | MDE fail pts |
|---|---|---|---|---|---|---|
| path_usd | > 13.457 | 16/15/14/15 | -0.34 [-8.52, 8.29] | 8.90 | +40.7 [-8.9, 87.2] | 51.6 |
| path_fail | > 0.4 | 15/24/15/16 | -2.76 [-10.99, 5.10] | 9.40 | +11.0 [-31.9, 51.7] | 54.1 |
| dir_usd | > 12.682 | 17/20/14/22 | +1.57 [-6.58, 10.27] | 8.89 | +28.0 [-17.6, 72.3] | 54.4 |
| lines_total | > 3057 | 13/17/18/26 | -0.67 [-9.05, 6.75] | 8.92 | -11.6 [-57.9, 31.4] | 55.0 |
| lines_max | > 1348 | 19/22/12/21 | -3.38 [-10.97, 4.28] | 8.45 | -11.9 [-55.3, 29.7] | 55.2 |
| commits30 | > 58 | 16/19/15/24 | +2.72 [-4.59, 9.86] | 8.16 | +17.0 [-25.0, 59.7] | 52.4 |
| commits_all | > 76 | 16/19/15/24 | +2.93 [-4.26, 10.61] | 8.08 | +17.0 [-26.5, 59.0] | 52.5 |
| dirs | > 3 | 16/17/16/27 | +0.77 [-7.55, 8.27] | 8.66 | +17.7 [-24.8, 57.2] | 53.2 |
| area | = plugin/scripts | 17/23/15/21 | +7.13 [0.08, 13.77] * | 8.84 | +20.4 [-22.1, 60.4] | 52.5 |

9 cuts estimable; $ interactions with a range excluding 0: 1 (about 0.5 expected by chance).

Reading. smol-high - slow-high on the cuts that leave both Cells at least 20 Pulls: smol-high is cheaper on all 17 sides (range wholly below 0 on 2), is past the 15-point floor on all 17, and its fail range lies wholly above 0 on 15; its pooled fail rate is 59.0% against 26.5%. 1 of the 9 estimable $ interactions excludes 0 (`area = plugin/scripts`, +7.13 [0.08, 13.77]; 0.5 expected) at an MDE of $8.1 to 9.4. smol-high's cost range lies wholly below 0 on two sides (`path_n > 17.5` -5.53 [-10.93, -0.44], `n_areas <= 3` -5.01 [-9.78, -0.73]) and both are past the floor (fail +24.2 and +30.5 points); no input moves smol-high off the floor.

## 9. Sensitivity: only merged earlier Pulls whose Ruling is dated before the Pull's run_date

The twelve area-history inputs recomputed from the stricter history of § 1.1 (the outcome of an earlier Pull is on record at dispatch: it merged, and its Ruling is dated on an earlier day), the same 224 Pulls, the same cuts rule. Sorting (as § 3):

| input | n | rho with Spend [range] | AUC for failed first review [range] |
|---|---|---|---|
| path_n | 224 | +0.23 [0.10, 0.35] * | 0.49 [0.40, 0.58] |
| path_usd | 190 | +0.03 [-0.11, 0.18] | 0.49 [0.40, 0.59] |
| path_fail | 190 | -0.04 [-0.18, 0.10] | 0.48 [0.38, 0.57] |
| path_slow | 190 | +0.07 [-0.07, 0.21] | 0.58 [0.48, 0.67] |
| dir_n | 224 | +0.07 [-0.06, 0.20] | 0.44 [0.35, 0.53] |
| dir_usd | 196 | +0.02 [-0.14, 0.17] | 0.45 [0.34, 0.56] |
| dir_fail | 196 | +0.13 [-0.01, 0.27] | 0.59 [0.50, 0.69] * |
| dir_slow | 196 | -0.09 [-0.23, 0.06] | 0.42 [0.32, 0.51] |
| area_n | 224 | +0.04 [-0.09, 0.17] | 0.43 [0.34, 0.52] |
| area_usd | 197 | -0.04 [-0.19, 0.10] | 0.44 [0.33, 0.55] |
| area_fail | 197 | +0.15 [0.01, 0.29] * | 0.62 [0.52, 0.71] * |
| area_slow | 197 | -0.14 [-0.28, 0.00] | 0.42 [0.32, 0.52] |

Interactions on the median cut (as § 5, $ and fail; the cut is the median of the stricter input):

| input | cut | n | $ interaction [range] | MDE $ | fail interaction pts [range] | MDE fail pts |
|---|---|---|---|---|---|---|
| path_n | > 12 | 51/58/60/55 | -4.10 [-8.30, -0.16] * | 5.97 | -20.8 [-41.9, -0.3] * | 30.3 |
| path_usd | > 13.339 | 48/47/44/51 | +0.44 [-3.90, 4.54] | 6.80 | +4.1 [-19.9, 28.5] | 33.9 |
| path_fail | > 0.385 | 43/52/49/46 | -2.84 [-7.42, 1.92] | 6.68 | -9.9 [-34.4, 13.8] | 33.9 |
| path_slow | > 0.375 | 52/42/40/56 | +0.74 [-3.21, 4.97] | 6.68 | +11.5 [-11.5, 34.8] | 33.6 |
| dir_n | > 40 | 50/61/61/52 | -0.73 [-4.66, 3.24] | 6.07 | -9.0 [-29.5, 11.7] | 30.6 |
| dir_usd | > 12.585 | 47/51/49/49 | -1.24 [-5.29, 2.81] | 6.74 | +4.6 [-17.6, 27.8] | 32.8 |
| dir_fail | > 0.381 | 46/51/50/49 | -1.57 [-5.81, 2.91] | 6.68 | +1.3 [-20.6, 24.1] | 32.5 |
| dir_slow | > 0.353 | 52/45/44/55 | +4.53 [0.27, 8.88] * | 6.51 | +21.4 [-0.5, 43.7] | 32.0 |
| area_n | > 55.5 | 51/61/60/52 | -0.41 [-4.55, 3.79] | 6.08 | +5.9 [-15.1, 27.4] | 30.8 |
| area_usd | > 12.455 | 47/51/49/50 | +0.01 [-4.29, 4.45] | 6.69 | +12.2 [-9.1, 34.5] | 32.6 |
| area_fail | > 0.387 | 47/51/49/50 | -3.08 [-7.55, 1.36] | 6.60 | +2.1 [-20.9, 26.0] | 32.3 |
| area_slow | > 0.361 | 51/45/45/56 | +4.41 [0.12, 8.79] * | 6.43 | +12.6 [-9.1, 34.3] | 32.0 |

### 9.1 grouping gain over the twelve stricter history inputs, minN = 20

Pool 224 Pulls (slow-high 113, task-high 111); 36 candidate cuts over 12 inputs; depth 2 = every pair of cuts of two different inputs; a group needs >= 20 Pulls of a Cell for that Cell to be picked there, and a non-default Cell must clear the floor (15 points) against slow-high in that group. One-Cell baseline: $ 10.25/merged at task-high; minutes 115.9/merged at task-high.

Partitions scored: 36 one-input, 594 two-input.

Permutation null over 1000 shuffles: for each shuffle the largest gain over every candidate partition of that depth is kept. "column" shuffles each input's column across the Pulls on its own; "row" shuffles whole feature rows against the outcomes (keeps the inputs' mutual correlation); with one input the two are the same null. Both leave each Pull's drawn Cell and outcome together. p = (1 + #null max >= real best)/(1 + shuffles).

| metric | depth | real best gain | null median | null 95th pct | null max | p (column) | p (row) | 95th pct (row) |
|---|---|---|---|---|---|---|---|---|
| $ per merged PR | <= 1 input | 0.00 (0.0%) | 0.05 | 0.44 | 0.78 | 1.000 | 1.000 | 0.39 |
| $ per merged PR | <= 2 inputs | 0.28 (2.8%) | 0.42 | 0.77 | 1.16 | 0.798 | 0.573 | 0.67 |
| minutes per merged PR | <= 1 input | 6.31 (5.4%) | 6.83 | 10.81 | 16.88 | 0.600 | 0.475 | 10.40 |
| minutes per merged PR | <= 2 inputs | 13.11 (11.3%) | 10.77 | 14.22 | 29.94 | 0.127 | 0.058 | 13.24 |

Reading. With the stricter history (merged earlier Pulls whose Ruling is dated on an earlier day) the sorting is the same (`path_n` +0.23 [0.10, 0.35]; `area_fail` +0.15 [0.01, 0.29] and AUC 0.62 [0.52, 0.71], `dir_fail` AUC 0.59 [0.50, 0.69] now with a range excluding 0.5), `path_n` still interacts (-4.10 [-8.30, -0.16] $, -20.8 [-41.9, -0.3] points at the median 12) and `dir_slow` and `area_slow` now have interactions of +4.53 [0.27, 8.88] and +4.41 [0.12, 8.79]. No grouping of the twelve history inputs beats its null on $ (0.00, p = 1.0; two inputs 0.28, p = 0.80 / 0.57) and the best minutes grouping is at p = 0.127 / 0.058 (13.11 against a row-null 95th percentile of 13.24). So the finding does not depend on which earlier Pulls an area history may read.

## 10. What was tried

Derived inputs: 22 (area history 12, file facts 7, spread 3); `new_any` and `new_share` cut at 0 give the same partition. Cuts in the side tables: 26 (21 numeric at the median, 5 area categories), 67 sides, 25 estimable interactions. Ranges: sorting 42 (10 exclude the no-effect value), side gaps 201 (50), interactions 75 (7); about 5% of each would exclude it by chance alone if nothing were there, and the inputs, cuts and sides overlap. Grouping search (§ 7): 60 one-input and 1714 two-input partitions, each scored on two objectives, at minN 20 and again at minN 10, each against 1000 column and 1000 row shuffles, and cross-validated at minN 20; § 9 repeats the twelve history inputs under the stricter history. § 8 adds the smol-high comparison over the same cuts.

## Caveats

- **One repository, one period.** The draw is uniform over these Cells only to 2026-10-31 (slow-high / task-high 113 / 111, smol-high 32). Every statement is about this record; later Pulls are drawn among other Cells and are not read.
- **Sessions are the unit of order.** 17 sessions of 1 to 37 Pulls; Pulls of one session do not see each other, and the record has no per-Pull dispatch time, so within-session order is [not measurable] and an area history is a function of earlier sessions. The path-level history is empty for 29 Pulls of the first sessions and the area-level history is nearly the same for every Pull.
- **Text as of the fetch.** `briefPaths` runs on each ticket's text of 2026-12-09, not at dispatch; the paths a brief names may have changed since. A backticked token is not always a path: tokens are resolved against the tree at the dispatch commit by exact path, unique basename or unique path suffix (§ 1.3), 201 + 156 + 142 tokens are dropped as non-paths and 193 of 1666 named paths are absent from the tree. `new_any` is that, not "a file the ticket creates" [INFERENCE for the part that are run-time files].
- **The dispatch commit is the main of the session's start**, not of the Pull's dispatch; § 1.4 validates it against the Router's recorded line counts on November Pulls only.
- **Cuts are medians, quartiles and one-versus-rest.** Other cuts, other inputs derived from the same facts (for instance weighted histories) and the recorded inputs together with these (a model on all of them) are untried; the search of § 7 is the only part that counts its own cuts.
- **Ranges are not corrected.** §§ 3-5 print ranges and counts of how many exclude 0; only § 5's maximum test and § 7's nulls count the search, and none of the ranges counts the three measures x 26 cuts x 22 inputs behind it.
- **As routed.** Rescued Pulls stay booked to the Cell drawn (#3675), as in the Fit; one ticket (3545) has two Pulls, and a ticket's other Pulls are not read by its own history.
- **Power.** The record resolves a $3.43 gap at 90 Pulls per Cell (§ 6) and an interaction only from $5.73 to $12.74 per merged PR (§ 5), so an interaction of the pooled gap's size is below every cut's detection limit; "no" in the Answer is a statement about effects above the limits printed in §§ 4-6.
