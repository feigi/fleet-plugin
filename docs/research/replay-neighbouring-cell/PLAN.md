# Replay plan

Written 2026-12-09, before any replay ran. For [Replay merged tickets on a neighbouring Cell: does the same ticket fare differently?](https://github.com/feigi/fleet-plugin/issues/4589).

## Design

- Cells: `task-high` and `slow-high`. They are one role step apart, they are the pair the record holds most Pulls on (111 and 113 in the uniform-draw period), and `task-high` is this machine's Baseline Cell.
- Each sampled ticket is replayed fresh on both Cells from the same starting commit and the same dispatch prompt. The original Pull is kept beside them as a third observation of one of the two Cells.
- Why both fresh, and not one replay against the original Pull: the original ran in October under another plugin version, another main-session model and a real GitHub PR. A replay differs from it in all of those at once, so replay minus original confounds the Cell with the era and the sandbox. Two fresh replays share both.
- Sample: seed 20261209, stratified by the original Cell, interleaved. Entries 1-5 are the pilot (10 replays). The main batch brings the total to 45 tickets (90 replays), plus 10 repeat replays: tickets 6-15 get a second replay on one Cell (alternating `task-high`, `slow-high`). 100 replays in all.
- Why repeats: with one replay per Cell, the paired difference varies between tickets by real per-ticket effect plus run-to-run noise. The repeats measure the noise alone.
- A ticket whose replay cannot run for a sandbox reason (not for anything the implementer did) is replaced by the next reserve entry of its stratum. A bail, a block and a run with no PR are outcomes, not replacements.
- Which Cell runs first is randomised per ticket.

## Measures per replay

- Implementer Spend ($), turns and work seconds, computed by the plugin's own `member-record.mjs`.
- Outcome: PR opened, bailed, blocked, no report.
- First review: counts of survived and unverified findings; the Ruling (`deriveRuling`), with Charges from a main-session-model judge that is not told the Cell; `failsFloor` as `pull-attribution.mjs` defines it.
- Review Spend, kept apart.

## Analysis, fixed in advance

Difference = `task-high` minus `slow-high`, per ticket.

1. Mean paired difference in implementer Spend, turns and work seconds, with a bootstrap 95% range over tickets (2000 resamples, seed 1).
2. Paired first-review outcome: tickets failing on one Cell only, each way; exact McNemar test; difference in fail rate with a paired bootstrap range. Tickets with no PR on a Cell are reported apart and also counted as fails in a second version.
3. Per-ticket effect, two ways:
   - Variance of the paired Spend difference across tickets against twice the repeat variance (the noise in a difference of two runs). Reported as the share of the variance noise does not explain, with a bootstrap range.
   - Whether the paired difference moves with a ticket input: the recorded inputs (`sizing`, `paths`, `brief_chars`, `criteria`, `named_lines`), the original Cell, and the two inputs earlier research flagged (count of earlier Pulls on the ticket's paths, cut at 17.5; `brief_chars`). Rank correlation of the difference with each input, bootstrap range, and the largest of them against a permutation null. Eight inputs; no others are added after seeing data without being marked as such.
4. Replay against original on the same Cell: difference in implementer Spend and in `failsFloor`. This measures era plus sandbox, not a Cell.
5. Cost and wall time per replay, by Cell and stage.

## Not claimed

- Full-Pull Spend: a replay stops after the first review. No fix-applier, no finisher, no merge.
- Minutes to merge.

## Amendments after the pilot (2026-12-10), before any further replay

- **Inputs.** `sizing` and `named_lines` are empty for every sampled ticket, so analysis 3 has six inputs, not eight.
- **Flags, not drops.** A replay keeps its place in the analysis and is also reported in a version without it when: a member read the machine's real omp session directory (#3427, both Cells), a member read harness metadata (#4002 on `task-high`, one review specialist), a stand-in read or wrote the real memory store (#3438, both Cells, the Charges stand-in), or the machine slept during a stage.
- **Harness changes between the pilot and the rest.** Sandboxes moved out of the replay root and carry no original identifiers; a failed review is retried once and its Spend booked apart; the Charges stand-in runs without MCP tools and with read, shell, search and write tools only. The implementer and review stages are unchanged.
- **Pilot rows count.** The ten pilot replays are part of the 100. Analysis 1 to 3 are also reported without them.
- **Cost.** A replay costs $8.60 on average in the pilot, against the $5 estimated.
