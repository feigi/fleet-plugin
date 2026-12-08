# Where a consumer's merged Pulls go missing before its Fit counts them (issue #4572, map #4570)

Measured 2026-12-08 on the consumer CoCo/agent-brain at `2961ecd3` (its `docs/metrics/` is byte-identical at `origin/main` `10f25912`, fetched the same day; `git diff --quiet 2961ecd3 10f25912 -- docs/metrics`), through the Router's own modules at this repository's `b19469e8` (v3.161.18, the install the consumer ran at its last two phase 0s). Terms are `CONTEXT.md`'s: Pull, Ruling, Cell, Fit, Spend, Work time.

Reproduce every figure: `node docs/research/consumer-record-loss-derive.mjs <consumer checkout> [--pr2146 <dir>]` from this repository's root (40 s; the consumer is only read, with `git archive`/`git show`/`git merge-base`). The PR lists are the committed snapshot `consumer-record-loss-prs.json` (fetched 2026-12-08T15:54Z; `--refresh` refetches). `--pr2146` takes `git archive refs/pull/2146/head docs/metrics` of the consumer's open Close-out PR. Section numbers below are the script's.

A *loss point* is where a record a Pull needs stops short of the Fit. The Fit (`metrics-refresh.mjs:362`, `ticket-router.mjs` `fitPulls`) reads the **working-tree** TSVs of the checkout and calls `attribute` with `prs: null`, so it counts a Pull only if (1) a features row exists, (2) a Ruling exists — the Fit's only evidence of the merge (`pull-attribution.mjs:533`, `let merged = r !== null`) — and (3) an Admissible, priced implementer row booked to it exists.

## Answer

- Of the **302** `implementer/*` PRs merged since 2026-10-12, the Fit counts **16** as merged counted Pulls. Main holds a Pull for 89, a Ruling for 55, a priced implementer row naming the PR for 232 (181 under the Fit's `impl-<N>` grammar), all three for 23 (§ 2).
- **184 PRs** (four runs, started 2026-11-02 … 11-20) lost their features rows (**188** rows) and **182** their Rulings: written to the work tree, never committed, then gone from it in two resets (§ 3, § 4). Two of the four runs have no Close-out; the other two's `finish` failed at its first step (`tick`), so its commit step never ran.
- **61 of the 64** PRs created before the finisher's Ruling gate (2026-10-21) were never ruled.
- **The Fit's 307 → 125** is the work-tree features file returning to main's 125 rows, **−182** (85 + 56 + 41, the three runs' drains). The figure counts features rows, not merged Pulls (§ 4).
- "In burn-in" does not depend on that fall: the member rows of the four runs' sessions are scraped only by a finished Close-out, so the file every phase 0 from 11-03 to 11-30 read held **0** of them (214 on main now) (§ 5).
- **Rebuildable** from member rows, the run ledgers, GitHub and the review evidence on main: Cell for 288 of 302, merge for 302 of 302, first-review outcome for 204 (`deriveRuling` reproduces all 41 recorded verdicts it can be compared with). All three for **181** of the 279 PRs missing a record (§ 5).
- With those rows put back, the Fit's merged counts per Cell would be slow-high 92, smol-high 50, task-high 44 (now 53 / 5 / 2); `[INFERENCE]` for burn-in itself, which also reads the guard's per-stretch counts.
- #4567 would have kept the 184 PRs' Pulls and 182 Rulings (at any cadence under 50 h); it would not have touched the other 95 PRs with a missing record, and a branch-and-switch snapshot hides its rows from the work tree until merge, as #2054 did (§ 6).
- This repository: 421 PRs since 2026-10-11; 390 have all three records; 29 lack a Pull (25 of them are the 26 rows stranded in one stash, recovered onto a branch never merged); 0 of 12 receipts show a work-tree reset (§ 7).

## 0 and 1. What the Fit reads

`attribute` over the consumer's files (`window_start` 2026-10-03, as `pr-cost.mjs` `WINDOW_START`): 167 units, **82 counted, 77 excluded, 5 left-out, 3 unpriced**. Ruling rows on main: 147; member rows 13 033.

| session | features rows | counted | excluded | left-out | unpriced | has a Ruling |
|---|---|---|---|---|---|---|
| 2026-10-05T06-38 | 72 | 44 | 28 | 0 | 0 | 71 |
| 2026-10-12T08-59 | 29 | 17 | 11 | 1 | 0 | 0 |
| 2026-10-15T06-15 | 6 | 3 | 1 | 2 | 0 | 0 |
| 2026-10-15T12-23 | 18 | 0 | 18 | 0 | 0 | 3 |
| 2026-11-30T10-31 | 28 | 18 | 5 | 2 | 3 | 24 |
| 2026-12-03T20-46 | 14 | 0 | 14 | 0 | 0 | 14 |

Per Cell, newest generation (`tally`): slow-high 61 counted, **53** merged, 6 failed first review; smol-high 12 / **5** / 2; task-high 9 / **2** / 0. These equal the earlier local measurement (memory `2CJzhicnwC0qd2U16soVz`: 53, 5, 2). Of the 77 excluded units, 15 have no member row for (session, ticket), **59** have an implementer row whose member name is outside `impl-<N>` (`Impl1005`, `Impl-1011-C`: the October naming, which `isImplementer` does not match), 3 an `impl-<N>` row at the wrong effort for the Cell.

Versions run: 3.151.0 (11-03), 3.158.35 (11-12), 3.161.2 (11-20), 3.161.9 (11-30), 3.161.18 (12-03, 12-04); seven earlier receipts record none; features rows carry `plugin_version` on 42 of 167 (125 blank). `git show v<version>:plugin/scripts/…` shows the same five sites at all five versions (drain; catch-up with `tsvs: []`; `commitAndPr` with `tsvs: METRICS`; the finisher gate) — script § 3, last five lines. The Router modules used are v3.161.18's; the earlier versions were compared only for those sites, not for behaviour.

## 2. The ledger (302 PRs)

A PR's run is the phase 0 whose start precedes its `createdAt` (for the 181 PRs with an implementer row naming them, this agrees with the row's session: 181 of 181). F = a features row for its ticket the Fit can hold the PR to; R = a Ruling row naming it; M = a priced implementer row naming it (any member name).

| | PRs | F | R | M | M under `impl-<N>` |
|---|---|---|---|---|---|
| all | 302 | 89 | 55 | 232 | 181 |

Lattice F/R/M — no Pull (213): R0M1 164, R0M0 35, R1M0 12, R1M1 2; a Pull (89): R0M1 43, R0M0 5, R1M0 18, R1M1 **23**. What the Fit makes of each PR: **counted and merged 16**; counted, *not* merged 17 (a Ruling-less Pull the PR is linked to by an `impl-<N>` row); excluded with a Ruling 22; unpriced with a Ruling 3; **244 held by no Pull at all** — 213 have no Pull on main (14 of them hold a Ruling the Fit never reads) and 31 have a features row for their ticket and session that nothing links the PR to (no Ruling, no `impl-<N>` row naming it).

| run (phase 0, UTC) | version | PRs created | Pull | Ruling | priced implementer row | …`impl-<N>` | counted+merged | Close-out of that run |
|---|---|---|---|---|---|---|---|---|
| 10-12 08:59 (session) | – | 41 | 26 | 1 | 41 | 14 | 0 | not on main |
| 10-15 06:15 (session) | – | 4 | 4 | 0 | 4 | 3 | 0 | not on main |
| 10-15 12:33 / 14:00 / 10-16 06:34 | – | 1 / 3 / 15 | 0 / 2 / 14 | 0 / 0 / 2 | 1 / 3 / 14 | 0 | 0 | none |
| 10-26 08:42 | – | 1 | 1 | 1 | 1 | 0 | 0 | none |
| **11-02 15:29** | – | 4 | **0** | 0 | 4 | 4 | 0 | none |
| **11-03 18:50** | 3.151.0 | 86 | **0** | 0 | 81 | 81 | 0 | none |
| **11-12 11:15** | 3.158.35 | 51 | **0** | 0 | 21 | 21 | 0 | `tick` failed |
| **11-20 08:41** | 3.161.2 | 43 | **0** | 2 | 42 | 39 | 0 | `tick` failed |
| 11-30 10:36 | 3.161.9 | 29 | 28 | 25 | 20 | 19 | 16 | #2054 left open 17 h (not-inert), then merged |
| 12-03 20:49 / 12-04 08:15 | 3.161.18 | 8 / 6 | 8 / 6 | 8 / 6 | 0 | 0 | 0 | none |
| 12-07 15:35 (current) | – | 10 | 0 | 10 | 0 | 0 | 0 | #2146 open, BLOCKED |

## 3. Loss points

Code sites are `plugin/scripts/` at `b19469e8`, printed by the script (§ 3 "code sites").

| # | Record | PRs / rows | Written at | Skipped, or lost by | Evidence |
|---|---|---|---|---|---|
| L1 | Pull | **184** PRs, **188** rows (6 + 85 + 56 + 41) | `ticket-router.mjs:1354` into `.fleet/ticket-features.pending.tsv`; drained into the work-tree TSV by `metrics-refresh.mjs:252` at phase 0 (`phase0.mjs:386`) and Close-out (`closeout.mjs:352`) | *written, never committed, then dropped by a work-tree reset.* Only `closeout.mjs` `commitAndPr` (`:506`, `tsvs: METRICS` `:532`) commits the TSVs; the phase-0 catch-up commits run records only (`phase0.mjs:455`, `tsvs: []`; its comment: "The work tree may hold the metrics refresh's rows, which the commit leaves out"). Runs 11-02T15 and 11-03 have no close-out receipt; the 11-12 and 11-20 receipts end at `tick` failed ("the tick's last line is not `ACTION: run over`"), `scrape`, `tier-outcomes`, `metrics`, `gather`, `commit-and-pr`, `merge` all `pending` | receipts' `drain` and `fitted` (§ 4); 0 of these PRs has a Pull on main |
| L2 | Ruling | **182** of the same 184 | `tier-outcomes.mjs:803` `append` (writes `:895`) | same path as L1. A finisher is not dispatched until `tier-outcomes.tsv` has a row for the PR (`ledger.mjs:2029`, added `c26e918a` 2026-10-21), and the ledgers show `finisher-pr-N=labelled` for **181** of the 184: a row existed at dispatch `[INFERENCE]` that the gate held at these versions (it is present at all five: § 3). No Ruling dated 2026-11-03…12-02 is on main (0) | § 3 |
| L3 | Ruling | **61** of 64 PRs created before 2026-10-21; 243 of the 247 unruled PRs are marked `reviewed=` on some ledger | `append`, called by the controller per reviewed PR | *never written*: before the gate nothing held a finisher for a row, and the 10-14 Close-out ran with "tier-outcomes 89 rows 0 failed 0 warnings". `check --live` today would ask `NEED tier-outcomes append` for all 61. Their review evidence is not on main (§ 5) | `unrecordedReviewedPrs` per ledger |
| L4 | Ruling | **4** (#1972–#1975, run 11-30) | – | *never written*: each row is `impl-N=blocked … merged=<sha> · PR#…` with no `review=` token; the controller landed the PR without a review, which is what `append` rules from | ledger 12-03 |
| L5 | Pull | **19** PRs outside the lost runs and not in transit: 15 of run 10-12, 3 of 10-15/16, 1 of 11-30 (#1966) | `ticket-router.mjs:1354` | *cause not determined*: the row was never written, or was lost before the 10-14 hand drain `081f9ce4`; `route` skips with a stderr WARNING and exit 0 when its append throws (`:1356`) | no receipt for these runs |
| L6 | Pull + Ruling | **10** PRs of the current run | `.fleet/` pending; Rulings in the work tree | *in transit*: the 10 Rulings reached main through #2135 (merged 12-08); the 10 Pulls are in `.fleet/` pending and on **open #2146** (12 new rows, a Pull for 10 of 10; #2146 is `BLOCKED`) | § 3 |
| L7 | Pull + Ruling | **28 + 29** rows (28 Pulls, 29 Rulings) | Close-out of run 11-30 | *committed on a PR that did not merge for 17 h*: #2054 opened 12-03 18:20Z, `stepMerge` left it open on `verdict not-inert` (`closeout.mjs:652`), the maintainer merged it 12-04 11:44Z. `commitAndPr` ends with `git switch main` (`:523`), which put main's TSVs back in the work tree: the 12-03 and 12-04 phase 0s fitted 125 and 134 where the PR's file would have given 153 and 162 | § 4 |
| L8 | member rows | **24** PRs (sessions created ≥ 12-03T21:13Z, 10 of them L6) | `closeout.mjs:317` `stepScrape` (member rows exist only after a finished `finish`, which runs it after `ACTION: run over`, `:307`) | *not yet written*: no member row of those sessions on main | § 3 |
| L9 | member rows | **51** PRs | scrape | *written, not booked*: priced rows named outside `impl-<N>` (47 of them October); the Fit's `isImplementer` skips them, so their Pulls are `excluded` (59 of the 77 excluded units) | § 1, § 3 |
| L10 | member rows | **40** PRs | scrape | *no implementer row names the PR*: the session's implementer for the ticket ended `blocked`, `hollow` or `provider` with no PR (their Rulings: 3) | § 3 |
| L11 | merge | all of L2–L4: **247** PRs | – | the Fit never reads GitHub's state (`prs: null`), so a merged PR with no Ruling is unmerged to it | `pull-attribution.mjs:533` |

L1/L2's reset is not a code path in `plugin/`: no script writes or discards a TSV outside `append`, `drain`, the scrape and `commitAndPr`. `main-checkout.mjs:49-60` leaves all three TSVs out of the baseline by name ("the first append would hold every dispatching row"), so a reset of them is not seen. The consumer's own ledgers record two earlier incidents of the same class: the 2026-10-06 "METRICS-WIPE INCIDENT" ("only an un-marked stash/reset in the MAIN checkout does this silently", `runs/2026-10-12T090239Z/ledger.md`) and 2026-11-02 "`git reset --hard` on main destroyed uncommitted metrics appends", recovered from a dangling lint-staged snapshot `249ba4e8` (`runs/2026-11-02T152954Z/ledger.md`). Neither later reset is described by any committed file; what did them is `[INFERENCE]`, a `git` operation in the main checkout (a maintainer's concurrent session switched it to `fix/1989-onnx-cuda-trim` on 12-02, `runs/2026-12-03T204955Z/ledger.md`); the consumer's `.git` reflog or shell history, not local, would settle it.

## 4. Why the Fit's count fell from 307 to 125

`fitted N Pulls` is `n_rows` = the Fit's units (`tableOver`, `ticket-router.mjs:1087`): features rows in the work tree after the drain, merged or not. `pre-drain` = N − the drain line.

| phase 0 (UTC) | version | drain | fitted | pre-drain | against the previous fitted |
|---|---|---|---|---|---|
| 11-02 15:29 | – | 0 | 125 | 125 | – |
| 11-03 18:50 | 3.151.0 | 6 | 131 | 125 | = |
| 11-12 11:15 | 3.158.35 | 85 | 210 | 125 | **−6** |
| 11-20 08:41 | 3.161.2 | 56 | 266 | 210 | = |
| 11-30 10:36 | 3.161.9 | 41 | 307 | 266 | = |
| 12-03 20:49 | 3.161.18 | 0 | 125 | 125 | **−182** |
| 12-04 08:15 | 3.161.18 | 9 | 134 | 125 | = |

Main's `ticket-features.tsv` holds 125 data rows from `d81cc13f` (11-02) until #2054 merged `2aa926c1` (12-04: 153) — the four 11-04 commits touch headers only (126 lines, 94 Rulings, 6 054 member rows each). So 125 *is* main's file: at two phase 0s the work tree held exactly what main held, and the rows drained since (6, then 85 + 56 + 41) were gone.

- **The fall.** 307 = 125 on main + 182 drained at 11-12, 11-20, 11-30. Nothing on main carries them: the 188 rows' PRs have no Pull on main (§ 3 L1). The second reset took the 182 in one step.
- **When.** After the 12 Rulings of PRs merged 12-01…02 existed (a finisher gate needs a row; they are now dated 12-03, **12 of 12**, so they were re-appended) — after 2026-12-02T12:37Z, the latest creation among them — and before the #2054 Close-out's `tier-outcomes` step at 2026-12-03T18:07Z, which found 123 rows (94 on main at `d81cc13f` + 29 appended since). Its scrape step, which ran first at 18:06Z, opens with "docs/metrics/member-outcomes.tsv now holds 6054 rows" — main's count at `d81cc13f` — and ends at 13 033 after re-reading the sessions. The youngest of the 182 rows was 50 h old at the earliest.
- **The first.** Between the 11-03 and 11-12 phase 0s: −6, the rows drained at 11-03 (run 11-02T15's PRs: 4).
- **#2054.** The Close-out drained 28 Pulls into the file and committed it on `chore/run-artifacts-20261203`; `git switch main` put main's file back; the PR was `left open: … not-inert: tests/unit/docs/host-native-install.test.ts (under a test directory)`. The next two phase 0s fitted 125 and 134 (+9) while main would have held 153 after merge.
- Burn-in's counts are *merged* Pulls per Cell (53 / 5 / 2 on main now); no receipt prints them, so the fall is not what kept burn-in: see § 5.

## 5. What can be rebuilt

Sources on main: the implementer member rows, the run ledgers (`docs/metrics/runs/*/ledger.md`, read with `ledger.mjs read`, `tierFromLedger`, `firstReview`), `docs/metrics/reviews/<pr>/<run>/` (232 of 302 PRs have a directory; `review.json` and `dispositions-fix-pr-N.json`), and GitHub's PR state.

- **Cell**: known for **288 of 302**. Sources agree on all but 6 of the 244 PRs with two or more (those are retries, the same PR number on two members). Read from the implementer row naming the PR, else the ledger's `tier-ok=impl-N:fleet-implementer-<cell>` (newest ledger carrying the PR), else the features row, else the one (session, ticket) row.
- **Merge**: GitHub says MERGED for 302 of 302.
- **First-review outcome**: the ledger names a first review for 286; `deriveRuling` (`tier-outcomes.mjs:719`) on the evidence on main rules **204**. It reproduces the recorded verdict (`closed_own_ticket`, `minted_false_claim`) on **41 of 41** recorded Rulings it can be compared with. Of the 204, 86 fail the floor (`failsFloor`); of the 41, 14. Not derivable (98): no first review on the ledgers 16, `review.json` not on main 81, no dispositions record 1.

| loss point | PRs | Cell | merge | first review | all three |
|---|---|---|---|---|---|
| no Ruling, L1/L2 runs | 182 | 180 | 182 | 163 | **162** |
| no Pull, L1 runs | 184 | 181 | 184 | 165 | 163 |
| no Ruling before the gate (L3) | 61 | 61 | 61 | **0** | 0 |
| no Ruling after it, elsewhere (L4) | 4 | 4 | 4 | 0 | 0 |
| no Pull elsewhere (L5) | 19 | 18 | 19 | 1 | 0 |
| no priced implementer row (L8–L10) | 70 | 56 | 70 | 53 | 50 |
| any record missing | 279 | 265 | 279 | 184 | **181** |
| not counted merged by the Fit | 286 | 272 | 286 | 188 | 185 |

The review evidence on main starts at PR #1326 (the 11-02 Close-out); the 61 October PRs have none, so their outcome is not rebuildable from main (Cell and merge are). The member rows of L8's sessions come from omp's transcripts on the consumer's machine (`member-outcomes.mjs rowsForSession`); #2146 carries +1 905 of them (14 938 vs 13 033), which is where they would come from `[INFERENCE]`.

**What the Fit would count.** Adding to main's records one Pull per PR without one (run date, session, ticket, Cell; `exploration_draw` unknown, so `sizing_src` is set `rule` to pass the Fit's filter) and the 162 Rulings `deriveRuling` gives, `attribute` returns 225 counted, 99 excluded, 5 left-out, 37 unpriced:

| Cell | main only: counted / merged | rebuilt: counted / merged | MIN_N |
|---|---|---|---|
| slow-high | 61 / 53 (failed 6 of 53) | 108 / 92 (20 of 92) | 20 |
| smol-high | 12 / 5 (2 of 5) | 62 / 50 (22 of 50) | 20 |
| task-high | 9 / 2 (0 of 2) | 55 / 44 (19 of 44) | 20 |

`[INFERENCE]`: the router inputs a features row carries (`brief_chars`, `criteria`, `paths`, `xrefs`, `kind`…) are not on record for these Pulls, and burn-in also reads the guard's per-stretch `shared` counts (`pr-cost.mjs`), which this does not compute.

**Why phase 0 read "in burn-in" with 307 rows.** Rebuilding the Pulls and Rulings but giving `attribute` the member rows as at `d81cc13f` — the file every phase 0 from 11-03 to 11-30 read, the scrape having run in no Close-out since — leaves 299 excluded units and slow-high 50 / 44, **smol-high 7 / 0, task-high 7 / 0** (counted / merged). The four sessions have 0 implementer rows in that file, 214 on main now. `[INFERENCE]` that nothing else wrote them to the work tree in between; the 12-03 scrape's first line (6 054) is the observation.

## 6. What #4567 (commit run artifacts during a run) would and would not have prevented

Would have (a snapshot pushed, and merged for main, at an interval shorter than the age of the row at the reset):

- The **182** Pulls drained at 11-12, 11-20 and 11-30 — each at least 50 h old at the second reset — and their PRs' Rulings: **182** Rulings (162 of them are rebuildable anyway, § 5). The three drains were 20, 12 and 2 days old at the earliest reset time, so a cadence under 50 h keeps all 182.
- Of the first reset's 6 rows (and the 11-03 run's Rulings, whose split between the two resets is unknown) the outcome depends on the reset's time, which is not recorded.
- The 17 h of #2054 (L7): a snapshot PR is exempt from the not-inert verdict only if the issue's "stated exemption for evidence-only diffs" is built (its fourth acceptance item); #2135 was merged by the maintainer.

Would not have:

- L3 (**61**) and L4 (**4**): the Rulings never existed to commit.
- L5 (**19**): no row of them is on record anywhere on main to commit.
- L8–L10 (**70**): the scrape is `finish`'s, and the issue puts "changing what close-out collects" out of scope; a snapshot of what is on disk carries no member rows for a live session. The 214 member rows of the four sessions were recovered anyway by the 12-03 re-scrape (the scrape reads every session directory).
- L9 (**51**): a naming mismatch the Fit's `isImplementer` has with October's `Impl<N>`.
- L6 (**10**): pending rows live in `.fleet/` (gitignored), which no reset of tracked files touches; they are exposed only after the drain moves them into the tracked file.
- It adds one: `commitAndPr` ends `git switch main` (`closeout.mjs:523`), so a snapshot built as the issue sketches ("a long-lived artifacts branch and one PR") takes the rows out of the work tree the Fit reads until the PR merges and main is fast-forwarded — what #2054 did for 17 h to **28** Pulls and **29** Rulings at two phase 0s. `[INFERENCE]` for mid-run snapshots; observed for a Close-out.
- Had only the four runs' rows survived (the rest of main as it is), the Fit's counted/merged per Cell would read slow-high 108 / 92, smol-high 62 / 50, task-high 55 / 44 against 61 / 53, 12 / 5, 9 / 2.

## 7. This repository (script § 7)

Merged `implementer/*` PRs since 2026-10-11, ancestors of `b19469e8`, against its `docs/metrics/`: **421**; features rows 394, Rulings 905, member rows 38 155.

- Pull on main **392**, Ruling **419**, priced implementer row **419** (all under `impl-<N>`), all three **390**; counted and merged **383**.
- **29 PRs lack a Pull** (all created 10-11T11:22…10-14T02:05): the 26 rows of session `2026-10-11T09-42-25` "drained 2026-10-14, never reached a commit", found in stash `1afb5e3a`; recovered as `c2d3ea5f` on `chore/run-artifacts-2026-10-18` (memory `-DDRXNTnm-H3DC7w9evV0`, grilling on #3417). That commit is **not on main** and has no PR in the snapshot; 25 of the 29 PRs are of its tickets (26 rows, plus 5 other rows it carries over main). The same class as L1: written, drained, never committed, dropped by a stash.
- **2 PRs lack a Ruling** (#3225, #3244, merged 10-13, before the gate); **2 lack a priced implementer row** (#3816, #4553). 7 PRs are held by an earlier session's Pull (a retry).
- Phase 0 receipts: 13 carry a `fitted` line (from 10-30), and for none of the 12 consecutive pairs is the pre-drain count below the previous fitted count (**0** work-tree resets seen). 19 Close-out receipts: 7 merged, 1 left open (#4430, a check failed), 1 `tick` failed, 10 in an older receipt shape.
- Exposure remains: 136 commits of the features/tier TSVs on 55 days, with gaps of 8 days (10-31→11-08), 7 (11-13→11-20) and **10 (11-21→12-01)**, during which every drained row sat uncommitted in the work tree.
- `run-artifacts.md:223` counted 435 merged PRs of 09-26…10-14 without a Ruling on 11-01; the two windows overlap only on 10-11…10-14, and 2 of this ledger's 421 lack one.

## Against the neighbouring notes

- `consumer-burn-in.md:85` left "that run 2 finds all three TSVs committed" as an `[INFERENCE]` resting on close-out as documented. Here it fails: four runs in a row (11-02…11-20) reach their next phase 0 with the rows uncommitted, and the guard was fresh each time (`verdict ok`) because it reads the work tree. The note's "burn-in begins at run 2" holds; its pace model's "merged PRs count at the next run's phase 0" does not, since a Pull counts only after a finished Close-out's scrape.
- `run-artifacts.md:112` ("`member-outcomes.tsv` and `ticket-features.tsv` in the working tree equal `origin/main`", and "reach main only at the next `closeout.mjs finish`") is the same mechanism at a quiet moment; here it is what a reset destroys.
- `fit-cadence.md` assumes a Fit over committed records; this consumer's Fit is over a work tree that a reset rewrites.

## Not settled

- What reset the consumer's work tree twice: no committed file says. The consumer's reflog or shell history would.
- The 19 L5 PRs' Pull rows, and why 15 of run 10-12's last PRs have none.
- The 10 in-transit PRs' Pulls are in `.fleet/ticket-features.pending.tsv` on the consumer's machine, not readable here (#2146's 12 new rows name their tickets).
- Whether burn-in would have ended on the rebuilt counts (§ 5, `[INFERENCE]`).
- PR→run placement uses the PR's `createdAt` against phase 0 starts; runs before 10-15 have no receipt on main, so their starts are the features-row sessions' start times.
