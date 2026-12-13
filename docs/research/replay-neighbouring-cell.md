# Does the same ticket fare differently on a neighbouring Cell? (issue #4589)

Research note for map #4570. It measures; it rules on nothing and recommends nothing.

## Answer

**Yes, on cost and on the first review, on this record. Replayed fresh on `task-high` and on `slow-high` from the same commit with the same dispatch text, 42 tickets cost less on `task-high` every time (median ratio 0.38), and 11 failed their first review on `task-high` only against 1 on `slow-high` only. How far the dollar gap grows moves with the size of the ticket; whether the first-review gap does was not measured. Three of the 45 planned tickets have no pair, one of them because `task-high` ran out its 3-hour cap twice without a report.** Differences are `task-high` minus `slow-high`; ranges are 95% paired bootstrap over tickets (2000 resamples, seed 1); `*` = range excludes 0.

- **Implementer Spend.** -$2.20 [-$2.80, -$1.66] * per ticket (`task-high` $1.46, `slow-high` $3.65), 42 pairs. `task-high` is cheaper on 42 of 42 tickets; the ratio per ticket is 0.23 to 0.80, median 0.38 (§ 5). Turns -15.9 [-22.2, -10.3] *; work seconds +285 [-140, 739], no difference. Without the pilot (37 pairs) -$2.10 [-$2.67, -$1.54] *; unflagged only (19 pairs) -$1.63 [-$2.56, -$0.89] *.
- **First review (`failsFloor`).** Fails on `task-high` only 11, on `slow-high` only 1, both 4, neither 25 (41 pairs with a review on both): 36.6% against 12.2%, +24.4 points [9.8, 39.0] *, exact McNemar p = 0.0063. Counting a replay with no review as a fail: +23.8 [9.5, 38.1] *, p = 0.0063. Without the pilot: 8 / 1, p = 0.039. Unflagged only (18 pairs): 3 / 0, +16.7 [0.0, 33.3], p = 0.25: the direction holds, the size does not clear its range there.
- **Without the Ruling.** Whether the first review left a surviving finding, which involves no judge: `task-high` only 9, `slow-high` only 1, both 17, neither 15; 61.9% against 42.9%, p = 0.0215 (§ 5; `extra.mjs`).
- **Per-ticket effect.** 95% [86.5, 99.7] of the variance of the paired Spend difference across tickets is not explained by run-to-run noise (variance 3.457 against twice the repeat variance 0.165; 8 repeat groups). The difference moves with the ticket's size: rank correlation with `brief_chars` -0.577 [-0.726, -0.327] *, `paths` -0.521 [-0.740, -0.236] *, `criteria` -0.429 [-0.615, -0.184] *; original Cell +0.114 [-0.211, 0.417]; earlier Pulls on the paths above 17.5 -0.254 [-0.531, 0.081]. The largest, `brief_chars`, against the permutation null: p = 0.0020. The log ratio of Spend has sd 0.277 and the ratio never exceeds 0.80: the dollar gap grows with the ticket, no ticket tipped to the dearer Cell. Whether the first-review difference moves with an input was not analysed (the plan names Spend only).
- **Cost and wall time.** $7.65 per replay (`task-high` $6.36, `slow-high` $8.94), against the $5 estimated; 63 and 61 minutes of wall time per replay (§ 4). $719.09 booked to the 94 kept replays, $10.00 more on retried stages of those, about $5 on six redos that died.
- **A fixed replay set.** After a role's model changes, a set re-checks a Cell by running both Cells fresh on it: a replay against an original Pull on the same Cell differs by -$0.53 [-$0.95, -$0.19] * from era and sandbox alone (§ 3), so a stored Pull is not a baseline. Size follows from the effect to detect (§ 5, `extra.mjs`):
  - Spend: 16 pairs for a 20% shift of the ratio at 80% power, 61 pairs for 10%, against a ratio of 1. Comparing with an earlier set of the same size needs about twice as many [INFERENCE: the variance of a difference of two means].
  - First review: 40 pairs detect a difference of 24.4 points with 83% power, 100 pairs 15 points with 76%, 120 pairs 85%; false positives 3% to 3.5%. Observed discordance 12 of 41 pairs.
  - A pair costs $15.30 and about 2 hours of replay time (about 1 hour of wall time at two replays at a time); 40 pairs $612, 100 pairs $1,530.
- **Records and selection.** § 1 and § 2.

## Method, source and reproduction

Plan: `docs/research/replay-neighbouring-cell/PLAN.md`, written 2026-12-09 before any replay ran, with the amendments of 2026-12-10 (before any replay after the pilot). Method as run, as posted on the ticket: **two fresh replays per ticket, not one replay against the original Pull**. The original ran in October under another plugin version, another omp version, another main-session model and a real PR; replay minus original would mix the Cell with the era and the sandbox. The original Pull's figures are kept beside the two.

- **Cells.** `task-high` and `slow-high`: one role step apart, the pair the record holds most Pulls on, `task-high` is the Baseline Cell on this machine. Which Cell ran first was randomised per ticket.
- **Sample.** 221 of the 224 counted merged Pulls on the two Cells with `run_date` to 2026-10-31 were eligible. 70 were drawn with seed 20261209, 35 per original Cell, interleaved: entries 1 to 50 are the sample, 51 to 70 the reserve (`manifest/manifest.json`, `manifest/SAMPLE.md`). Planned: 45 tickets on both Cells (entries 1 to 45) plus 10 repeat replays (entries 6 to 15, alternating Cell) for run-to-run noise: 100 replays; entries 1 to 5 on both Cells were the pilot.
- **Starting state.** Main at the time the original implementer was dispatched (from its transcript); the issue restored to how it read then. 60 of 70 use the controller's original dispatch text and staleness line.
- **Sandbox.** Own bare `origin` at the starting commit, own clone, scratch root, omp process and session directory, a stand-in for `gh`. Nothing is written to GitHub, the live checkout or `docs/metrics`. Claim and dispatch text by the installed plugin's own scripts, the implementer on the Cell's own definition, the first review by `fleet-review-runner`, Charges by a main-session-model stand-in not told the Cell, the Ruling by `deriveRuling`, Spend and turns by `member-record.mjs`. A replay stops after the first review.
- **Reproduction.** `node docs/research/replay-neighbouring-cell/analysis/derive.mjs --runs <dir>` over the run directories (`--self-test` checks the statistics on synthetic data, 49 checks); `node .../analysis/extra.mjs` reads `replays.tsv` for the figures `derive.mjs` does not print. The run directories hold the transcripts and are not in the repository (§ 1). `output.md`, `pairs.tsv` and `replays.tsv` are `derive.mjs`'s own output of 2026-12-12 and are in it.
- **Measured at** `origin/main` `68e9c09c` (2026-12-13); the harness ran on the installed plugin 3.161.2 / omp 19.4.9 (pilot), 3.161.2 / omp 19.4.11 (main batch) and 3.164.3 / omp 19.5.1 from 2026-12-12T11:19Z (four replays: #4063 and #3723 on both Cells).

## 1. What was replayed, and what is missing

**94 replays kept** (86 first replays and 8 repeats), covering 44 tickets: 42 with both Cells, #3556 and #4037 with one. Outcomes: PR 93, `pr-unreviewable` 1 (#3871 repeat on `task-high`: the review refused, the worktree head was not the PR head; kept as an outcome). No replay was left out as tainted.

**Planned but without a valid replay** (the redos ran into host faults, `x509: OSStatus -26276` and `No user exists for uid 501`, were killed and archived; the cause is unknown):

| Ticket | Cell | What happened to the first run |
|---|---|---|
| #3785 | both | mid-implementer when the machine slept (`slow-high`, outcome `blocked`); `task-high` review refused after the instrument set changed in the plugin upgrade (`harness-error`) |
| #3556 | `slow-high` | machine slept mid-implementer (no report) |
| #3772 | `slow-high` repeat | machine slept mid-implementer (no report) |
| #4037 | `task-high` and its repeat | **no report at the 3-hour cap on both** ($3.83 and $5.70 of Spend); `slow-high` finished the ticket in 8,459 s for $19.36 |

#4037 is the one that bears on the answer: a `task-high` implementer that hit the cap is a plan outcome ("a bail, a block and a run with no PR are outcomes, not replacements"), but both runs are archived and in no figure above. The 42 pairs therefore exclude the only ticket on which `task-high` produced nothing. A real Pull has no such cap. Redone at 8 hours it would have been a fair outcome; it was not run.

**Flags.** 41 of 94 replays carry at least one flag and are reported both ways (§ 1, § 2 of `output.md`): slept 1, member read the machine's real session directory 4, live checkout read 1 (a review specialist read `.fleet/recipe.json`, nothing written), shim or control file touched 3 (#4002 `task-high` pilot review also saw original PR numbers in a harness file; nothing fetched), outside-sandbox exposure 1 (#3704 repeat `slow-high` saw a sibling run's directory), repository web 3 (not page fetches), post-upgrade 4. **`memory` 33**: the Charges stand-ins had no MCP tools but followed the global `AGENTS.md` fallback and reached the real agent-brain server by `curl`, reading and writing memories (52 writes; the 30 they left were archived). The implementer and review stages made no such call. Spend, turns and findings are untouched; the Rulings of those replays are no longer independent of each other, and no read named the same ticket's sandbox PR. The version that tolerates `memory` when every call was in the Charges stage (36 pairs): Spend -$2.09 [-$2.72, -$1.51] *; first review 7 / 1, p = 0.0703, +17.1 [2.9, 31.4] *.

**Where the records live.** `~/dev/fleet-replay/` on the maintainer's machine: `runs/<ticket>-<cell>[.r<k>]/` (stage files, `result.json`, transcripts, logs; 94 kept, `runs/_archive/` the rest), `manifest/` (issues, briefs, cache; `manifest.json` is on this branch). On this branch: the harness (`harness/`), the plan, the sample (`manifest/manifest.json`), and the result rows and `derive.mjs` output (`analysis/`). The transcripts are not in the repository.

## 2. Versions of the headline

Spend and first-review rows, from `output.md` § 2.

| Version | Pairs | Spend difference | Turns | First review: only `task-high` / only `slow-high`, p |
|---|---|---|---|---|
| all kept replays | 42 | -$2.20 [-$2.80, -$1.66] * | -15.9 [-22.2, -10.3] * | 11 / 1, 0.0063 (n = 41) |
| unflagged only | 19 | -$1.63 [-$2.56, -$0.89] * | -11.3 [-19.9, -3.9] * | 3 / 0, 0.25 (n = 18) |
| without the pilot | 37 | -$2.10 [-$2.67, -$1.54] * | -15.8 [-21.6, -10.2] * | 8 / 1, 0.039 (n = 36) |
| unflagged, without the pilot | 17 | -$1.45 [-$2.40, -$0.76] * | -10.2 [-19.0, -3.4] * | 2 / 0, 0.50 (n = 16) |
| unflagged, `memory` tolerated (extra) | 36 | -$2.09 [-$2.72, -$1.51] * | -15.9 [-22.2, -9.9] * | 7 / 1, 0.0703 (n = 35) |

The Spend direction does not move across versions. The first-review gap keeps its direction and loses its test in the smaller versions: with 3 or fewer discordant pairs the exact test cannot go below p = 0.25.

## 3. Repeats and the original Pulls

- **Run-to-run noise.** 8 (ticket, Cell) groups with two kept replays: mean absolute Spend difference $0.27, pooled within-group variance 0.083. `failsFloor` agrees between the two replays in 6 of 7 groups with a review on both (86%); counting no review as a fail, 6 of 8.
- **Replay against the original Pull on the same Cell** (era plus sandbox, not a Cell), 43 tickets: Spend -$0.53 [-$0.95, -$0.19] * ($3.12 original, $2.60 replay; original `task-high` -$0.52, `slow-high` -$0.53); `failsFloor` 26.2% against 19.0%, +7.1 points [-7.1, 21.4], 6 / 3 discordant, p = 0.51.

## 4. Cost and wall time per replay

Mean per replay, from `output.md` § 7, with failed attempts apart:

| Cell | n | Implementer | Review | Stand-ins | Total | Wall (min) |
|---|---|---|---|---|---|---|
| `task-high` | 47 | $1.39 | $2.21 | $2.75 | $6.36 | 63.4 |
| `slow-high` | 47 | $3.83 | $2.39 | $2.72 | $8.94 | 61.2 |
| both | 94 | $2.61 | $2.30 | $2.73 | $7.65 | 62.3 |

The stand-ins (the main-session-model processes that dispatch the implementer and review and write the Charges) are $2.73 of it, about $2.35 of that the Charges. The implementer is the only stage that differs by Cell. Work seconds of the implementer do not: 1,967 `task-high`, 1,682 `slow-high`, +285 [-140, 739]. The main batch ran two replays at a time from 2026-12-10 10:43Z to 2026-12-12 17:45Z (about 2.3 days) under `caffeinate`; the machine slept during it regardless.

## 5. Figures `derive.mjs` does not print (`analysis/extra.mjs`)

```
pairs with a PR on both Cells (repeat 1): 42
Spend ratio task-high / slow-high: median 0.38, min 0.23, max 0.80, task-high cheaper on 42 of 42
log ratio: mean -0.911 (geometric ratio 0.40), sd 0.277
  pairs for 80% power, 5% two-sided, to see a 10% shift of the ratio (normal approximation): 61
  pairs for 80% power, 5% two-sided, to see a 20% shift of the ratio (normal approximation): 16
  pairs for 80% power, 5% two-sided, to see a 30% shift of the ratio (normal approximation): 7
surviving finding (no Ruling involved): task-high only 9, slow-high only 1, both 17, neither 15; rate task-high 61.9%, slow-high 42.9%; exact McNemar p = 0.0215
failed first review, discordant rate fixed at 0.293 (12 of 41), power of exact McNemar at 5% two-sided (4000 simulations per cell):
  true difference 15.0 points: 40 pairs 32%, 60 pairs 50%, 80 pairs 64%, 100 pairs 76%, 120 pairs 85%
  true difference 24.4 points: 40 pairs 83%, 60 pairs 96%, 80 pairs 99%, 100 pairs 100%, 120 pairs 100%
  no difference (false positive rate): 40 pairs 3.0%, 100 pairs 3.5%
```

The power rows assume the discordance rate of this sample (12 of 41) holds for the set; the sample is 42 tickets from one repository's October record.

## 6. Limits

- **Charges are one judge's.** The Ruling comes from a main-session-model stand-in not told the Cell, and 33 stand-ins read earlier stand-ins' memories. The judge-free row (§ 5) agrees in direction and has p = 0.0215. A re-run of the Charges stage with memory blocked (about $200) was priced and not run.
- **A replay stops at the first review.** No fix-applier, finisher or merge: the cost of repairing a failed first review is not in any figure, and Spend here is implementer only (and, apart, review and stand-ins). Minutes to merge not measured.
- **Missing pairs.** § 1: #3785, #3556, #3772 repeat and #4037; the last is the one with a `task-high` result that is in no figure.
- **Version drift.** Four replays ran on a newer plugin and omp; the pilot ran on an older omp. Versions without them are in § 2 and the Spend direction is the same.
- **One repository, October tickets, two Cells.** The sample is the two Cells' merged Pulls to 2026-10-31; no other Cell pair was replayed.
- **Spend scales with ticket size.** The dollar difference is a property of the pair's size as much as of the Cells; the ratio is the steadier figure (§ 5).
