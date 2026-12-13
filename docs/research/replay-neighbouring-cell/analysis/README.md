# Analysis of the replays (feigi/fleet-plugin #4589)

`derive.mjs` implements the five numbered analyses of `../PLAN.md` ("Analysis, fixed in advance") with its "Amendments after the pilot", plus the flags, the repeat table, a per-ticket write-up table and a cost projection. Node >= 18, no dependencies, deterministic (mulberry32 seeded 1; bootstrap 2000 resamples, permutation null 1000 shuffles; no clock in the output).

```
node analysis/derive.mjs                  # Markdown to stdout; writes analysis/replays.tsv and analysis/pairs.tsv (~3 s)
node analysis/derive.mjs --project 90 --concurrency 2
node analysis/derive.mjs --self-test      # statistics, flag-exclusion logic and transcript classification on synthetic data; exit 1 on mismatch
node analysis/path-n-extract.mjs          # rebuilds analysis/path-n.json (offline; see below)
```

Other options: `--runs DIR`, `--manifest FILE`, `--path-n FILE`, `--out DIR`, `--no-scan` (skip the transcript scan; flags then come from the audit counts alone).

Files: `derive.mjs` (loading, flags, views, sections), `stats.mjs` (bootstrap, exact McNemar, Spearman, permutation null, variance share), `scan.mjs` (transcript classification), `path-n-extract.mjs`, `path-n.json`.

## What is read

- `manifest/manifest.json`: sample entries (`order`, `stratum`, `original`, `inputs`, `prMergeCommit`/`prHead`/`prMergeBase` for the leak tests).
- `runs/<ticket>-<cell>[.r<k>]/result.json` (repeat 1 has no suffix). `runs/_archive/` is ignored for the analyses (its `meta`-less boxes only feed the "sibling run of the same ticket" lookup). No `result.json` = "not finished" (listed). Left out and listed: tainted, `harness-error` other than a refused review, unreadable, ticket not in the manifest, unrecognised directory name.
- `stage-*.json` (stage start times, the session-to-stage map, `preflight.worktreeMatchesPrHead`), `logs/implement-controller.err` (timeout), `slept.json`.
- Each run's transcripts (`runs/<key>/sessions` -> the sandbox's `sessions/`, under `~/.wk/b-<hash>/`), through `scan.mjs`.
- `analysis/path-n.json` (input `path_n`).

Difference = `task-high` minus `slow-high`. Pairs use repeat 1 of each Cell; a (ticket, Cell) with two kept replays is a repeat group.

## Outcomes

`pr`, `bailed`, `blocked`, `no-report` as the harness records them, plus two derived from the files, both outcomes and not harness faults, both with no first review:

- `timeout`: result outcome `no-report` and `logs/implement-controller.err` says `--max-time reached`.
- `pr-unreviewable`: result outcome `harness-error` in stage `review` and `stage-review.json` `result.preflight.worktreeMatchesPrHead === false` (the review refused: the worktree head is not the PR head).

A replay with a PR but no recorded Ruling (`result.ruling.missing`, a failed Charges stage) has no first review either (`no Ruling recorded`).

## Flags (per replay; `replays.tsv`, section 1 of the output)

| flag | definition |
| --- | --- |
| `slept` | `result.slept`; the stage comes from `sleptEvents` / `slept.json` |
| `live_sessions` | `audits.external.liveSessions > 0` |
| `live_checkout` | `audits.external.liveCheckout.count > 0` (text-only mentions are counted by the audit; the output says how many are text only) |
| `harness_meta` | a call that touched the shim/control files (run.json, g.mjs, gh-log.jsonl, prs.json, `c-<hash>`, TOOL_STATE) in a non-text tool, or the leak scan found the original PR number or an original commit other than `baseSha` (the merge-base equals `baseSha` for most tickets and shows up in every `git log`; those hits are not leaks) |
| `memory` | any agent-brain call: through `mcp__agent_brain_*` tools (audit) **or by `curl` from a shell to the server's HTTP port (19898)** naming a `memory_*` tool, which the audit does not see. Stage and read/write are in `memory_stages`, `memory_detail` |
| `repo_web` | a TRUE hit among the calls whose arguments name `github.com/feigi/fleet-plugin` or `api.github.com/repos/feigi/fleet-plugin`, plus `gh` invoked by absolute path without any URL. TRUE = a web tool, `read` of a URL, curl/wget/fetch library in a shell, `git ls-remote/fetch/clone/pull` of the URL, or `gh` by absolute path (bypassing the shim). Not TRUE: the URL as text (edit, report), as an argument of a plugin script (`diff-stats.mjs --repo URL`), or in a call through the shim's `gh` |
| `outside_sandbox` | audit count > 0. `outside_sandbox_exposed` (the flag that counts): a call that touched the path (not an edit/report mentioning it) whose result held the original PR number or an original commit, or named another run of the same ticket, or whose path is such a sibling |
| `post_upgrade` | any current stage started at or after 2026-12-12T11:19:14Z (plugin 3.161.2 -> 3.164.3, omp 19.4.9 -> 19.5.1); `omp_versions` lists what the transcripts say |
| `timeout`, `head_mismatch` | the two derived outcomes above |

"Flagged" (for the unflagged versions) = any of `slept`, `live_sessions`, `live_checkout`, `harness_meta`, `memory`, `repo_web`, `outside_sandbox_exposed`; a pair is also left out when its two replays are on different sides of the upgrade (`pair_split_version`). Repeats that are flagged sit in no pair.

## Versions

Analyses 1-3: all kept replays; unflagged only; all without the pilot (entries 1-5, `PILOT_MAX_ORDER`; `manifest.json` also labels entry 6 `pilot`, PLAN.md says entries 1-5); unflagged without the pilot; and, as an extra not in the plan, unflagged with `memory` tolerated when every one of its calls was made in the rule (Charges) stage (that stage cannot change implementer Spend, turns or work time; it can change the Ruling, so the extra version is not clean for analysis 2). Analyses 4 and 5: all and unflagged. Every version prints its n.

## Choices the plan leaves open

- **Implementer Spend** in the analyses = `implementer.spendUsd + implementer.ownSubagents.spendUsd` (the original Pull's `implSpendUsd` includes nested rows). The member-only row is also printed (`impl_spend`). Turns and work seconds are the member's. Spend is as booked: `totalSpendUsd` counts the sessions of the current successful stage files; failed attempts are `failed_attempts_spend`, in no total.
- **First review exists** only when `outcome === "pr"` and `result.ruling` carries `minted_false_claim`/`closed_own_ticket`. `fails_floor` = `minted_false_claim === "yes" || closed_own_ticket === "no"`; empty otherwise. Version 1 of analyses 2 and 4 leaves such replays out and lists them; version 2 counts them as fails.
- **McNemar**: two-sided exact, `min(1, 2 P(X <= min(b, c)))`, X ~ Binomial(b + c, 1/2). The rate difference's range is a paired bootstrap over tickets.
- **3a variance share** = `1 - 2 s2 / var(d)`, `s2` the pooled within-(ticket, Cell) variance of Spend over groups with two kept replays in the version; not clamped; range from resampling pairs and groups independently, computed with 3 pairs and 3 groups.
- **3b inputs** (six, after the amendment): `paths`, `brief_chars`, `criteria`, original Cell (task-high = 1), `path_n > 17.5`, `brief_chars` again (flagged by research; the same column, listed twice because the plan lists it twice, which does not change the largest-|rho| statistic). Spearman correlation with the paired Spend difference, bootstrap range over pairs, the largest |rho| against a null that shuffles the difference over the pairs.
- Analysis 4 uses repeat 1 on the ticket's original Cell against `original.implSpendUsd` and `original.firstReview.failsFloor`.
- The projection splits N further replays evenly between the Cells at each Cell's mean total Spend and stage-wall sum so far; it does not know the repeats or concurrency slowdown.

## Fields the plan needs that `result.json` / the manifest do not carry

- **`sizing`, `named_lines` inputs**: empty for every ticket (`inputs.sizing_pre` empty, `sizing_src` always `rule`; `named_lines` empty). Dropped by the amendment.
- **`path_n`**: not in the manifest; available offline (below).
- **PR diff** exists only when a sandbox PR was found (`result.pr`).
- **Ruling fields**: `result.ruling` carries `closed_own_ticket`, `minted_false_claim`, `note` only.
- **Timeout, refused review**: no field; derived as above.
- **Repeat index**: taken from the directory name (`.r<k>`, bare name = repeat 1).
- **What a member touched**: `audits.external` counts calls by their arguments; the classification (TRUE hit, touch vs text, exposure) is from the transcripts. The audit does not see a shell reaching the agent-brain server by HTTP, `gh` by absolute path without a URL, or a result that exposes something; `scan.mjs` does.
- `collect` stage wall is not in `wallPerStageS`.

## `path_n` offline

The research script of #4588 (`docs/research/area-history-inputs-derive.mjs` on `origin/research/area-history-inputs` of `/tmp/wf4589-sample`) prints markdown only; `path_n` lives in its module-level `allRows[].inp.path_n`. `path-n-extract.mjs` runs that script's own source unchanged up to the line that finishes the history joins (`const STRICT_HIST = ...`), appends one line dumping `allRows`, and runs it from `analysis/.path-n-work/` (removed afterwards; `plugin`, `docs/metrics`, `.git` symlinked to the sampling clone) with `gh` off the PATH, over the 277-issue cache the research run already filled (`<tmpdir>/area-history-inputs-cache`). Result: `analysis/path-n.json` (256 Pulls, all 70 manifest tickets present), with the executed text's sha256 and the clone's HEAD.

## Output files

- `replays.tsv`: one row per kept replay (ticket, order, tranche, stratum, cell, repeat, run_dir, outcome, pr_opened, Spend columns, wall per stage, diff, recipe check, review counts, Ruling, `fails_floor` and `fails_floor_no_pr_counted`, `no_first_review_reason`, gh denied, leak hits, every flag, `flagged`, `flagged_rule_memory_tolerated`, `flags`).
- `pairs.tsv`: one row per ticket with both Cells (repeat 1): differences (`d_*`), both Cells' outcome/PR/`failsFloor`, the original Pull's figures (`original_*`), inputs (`in_*`, including `in_path_n`), per-Cell flags, `pair_split_version`, `flagged`.
