# Router inventory at origin/main

- Base: `origin/main` = `b19469e8805c5c012dd0eda184dff2bfd61f6cad` (committed 2026-12-01T11:30:24+01:00), read in the detached worktree `/tmp/wf4575/RouterInventory-wt`. Nothing committed, pushed or written to GitHub; the live checkout was only read (three `.fleet/` files copied to `/tmp/wf4575/live/`).
- **How lines were counted.** `src` = line count (comments and blank lines included) of the listed spans, each from a declaration's first doc-comment line to its last line, or `wc -l` where a whole file is named. Spans are disjoint across rows, so rows 1–19, 21, 22 and 25 sum to 8,115; rows 20a–20c (definitions, `tier-roles.mjs`, `tier-check.mjs`) and 23 (hook) are listed beside them and not in that sum. `tests` = `wc -l` of test files dedicated to that row; where the tests sit in a shared file the figure is marked `~` and is the sum of `test(...)` blocks whose title matches a keyword (buckets overlap, so they are not additive). Callers come from `import` lines and word-boundary grep over `plugin/`, `tests/`, `.omp/`, `.github/` (no language server was used).
- Classification code per design: **N** = needed; **R(...)** = needed in reduced form (what shrinks); **X** = retires. Designs: **P** per ticket (today), **O** once per repository (one implementer Cell found from the repository's own Pulls, re-found when a role's model changes; no Strata, no split gate, no draws of dearer Cells), **F** fixed default Cell the operator overrides (no Fit). Classified from what the code does; reasons are short. **P is N for every row** (it is today's code; the Called-by column is its reason) except row 15 (dormant) and row 24 (absent). A bare N under O or F means the row's code does the same thing in that design.
- Vocabulary check: no symbol `adopt` exists. Adoption is the `qualifies` verdict inside `judge()`, decided at `ticket-router.mjs:980` against `ADOPT_RATIO` (0.75, line 90) and `MIN_N` (20, line 89; `pr-cost.mjs:135` repeats it).

## 1. Mechanism table

Paths are under `plugin/scripts/` unless a directory is given. `T` = `ticket-router.mjs`.

| # | Mechanism | Files and symbols | src | tests | Called by | P | O | F |
|---|---|---|---|---|---|---|---|---|
| 1 | Strata: the tree of readable splits that groups tickets | `T` 231–325 (`INPUTS`, `inputOf`, `childrenOf`, `treeNodes`, `stratumOf`; ten inputs: `brief_chars criteria comments age_days paths test_paths xrefs dirs parent kind`), `T`:103 `KINDS`; `ledger-grammar.mjs` 1043–1083 (`RULE_TEST`, `RULE_PATH`, `isRulePath`, `FILED_STRATA`); `compute-board.mjs` `rowHref`, `stratumWords` | 153 | none dedicated; `~441` in `tests/ticket-router.test.mjs` (titles on tree/split/stratum) | `route` (`stratumOf`), `tableOver`/`estimate`/`growTree` (`treeNodes`), `cellLine`, `board.html` `routeHash` | N | X: one node `*`; rows stay keyed `*` | X |
| 2 | Split gate: whether a group is split | `split-gate.mjs` whole (`searchSplits`, `standing`, `NULL_SHUFFLES`=99, depth 2, 5 folds); `T` 1105–1215 (`SEARCHED`, `probabilityOf`, `seedOf`, `treeOf`, `growTree`, `fitTree`); `metrics-refresh.mjs` 311–333 `previousGate` and the `gate` field of the Fit record | 516 | 887: `tests/split-gate.test.mjs` 361, `split-fit.test.mjs` 323, `split-gate-flip.test.mjs` 29, `split-gate-chance.test.mjs` 20, `support/split-histories.mjs` 146, `split-histories-worker.mjs` 8 (`support/gate-corpus.mjs` 80 is shared with `metrics-refresh.test.mjs`) | `fitTree` ← `metrics-refresh.mjs` `writeFit` | N | X: its only product is `splits` | X |
| 3 | The Fit: per-group estimates and rows (`fitTable`, `estimate`, adoption by `judge`, `MIN_N`, `ADOPT_RATIO`) | `T` 788–1107 (`fitPulls`, `book`, `estimate`, `JUDGE`, `judge`, `judgeRow`, `fitTable`, `tableOver`; `judgeSpeedRow` 4 lines counted in row 14), 88–90, 323–406 `validateTable`; `metrics-refresh.mjs` 335–408 `writeFit`, `fit` (called at phase 0 only; close-out passes `--no-fit`) | 476 | none dedicated; `~978` fit/judge/rows/speed titles and `~144` validation in `ticket-router.test.mjs`; `~414` fit/guard/gate in `metrics-refresh.test.mjs` | `metrics-refresh.mjs` `writeFit` → `fitTree`; `route` reads the table it writes; `compute-cell-evidence.mjs` | N | R: `judge()` runs once per Objective on one node (`*`); the per-node loop, `reasons` per node, `splits`, `classifier`, `gate` fields go; `compareCells`, `MIN_N`, `ADOPT_RATIO` stay | X |
| 3b | Fit file and Starting table | `router-table.json` (42 lines: `burn_in: true`, `splits: {}`, `classifier.b: null`, no Cell named); `T` 605–648 (`FIT_FILE`=`router-fit.json`, `startingTableOf`, `readFitBeside`, `fitBaselineOf`); `board-gather.mjs` `readRouterTable`, `readFitFile`; `compute-cell-evidence.mjs` `routingTable` | 152 | `tests/support/day-one-router-table.mjs` 80 (shared) | `route` `main`, `metrics-refresh.mjs`, `board-gather.mjs` | N | R: a one-Cell record replaces the tree table; the shipped file shrinks to the starting set | X |
| 4 | Pull booking and Cell comparison (Spend, Work time, Ruling join, merged/counted status, generations, shared stretches, bootstrap) | `pull-attribution.mjs` 650 less rows 6b (`attribute` 126, `compareCells` 35, `bootstrapDiffCI` 28, `tally` 54, `generations` 17, `admissibleRow`, stretches) | 606 | `tests/pull-attribution.test.mjs` 1411 | `T` (fit), `pr-cost.mjs`, `cell-readout.mjs`, `compute-board.mjs` (`admissibleRow`, `lastSegment`), `board-gather.mjs` (`lastSegment`), `split-gate.mjs`, `metrics-refresh.mjs`, `slice-fill.mjs` | N | N: any one-Cell choice compares Cells over shared stretches | X, except `admissibleRow` (7) and `lastSegment` (1), which the card reads |
| 5 | Weighting by assignment probability | `T` 667–689 `assignmentProb` (`fraction`, `gcd`); `T` 1119–1131 `probabilityOf` (inside row 2's span); `assignment_prob` column; `split-gate.mjs` `o.prob` in the doubly robust bound and the shuffle strata. NOT read by `judge()`, `compareCells` or the guard (rows weigh Pulls by count over matched stretches) | 23 | `~50` in `ticket-router.test.mjs` | `route` writes it; `growTree` → `searchSplits` reads it | N | X: only the gate reads it | X |
| 6a | Dispatch-time ticket inputs: extraction | `T` 104–134 (`DAY_MS`, `sliceParent`), 146–230 (`pathDir`, `issueMetrics`, `within`, `lineEntry`, `namedLines`); `slice-fill.mjs` 114 (back-fills `parent`); `ticket-text.mjs` 92 (`briefPaths`, `briefText`; `briefText` is also the brief `pull.mjs` renders, not counted) | 230 | `tests/slice-fill.test.mjs` 157; `~517` metrics/columns and `~144` Slice/parent titles in `ticket-router.test.mjs` | `route`; `inputOf`; `slice-fill.mjs` (CLI) | N | X: the ten tree inputs are read only by the tree walk and, as the BRIEF, CRITERIA, PARENT words, by the card | X |
| 6b | `ticket-features.tsv` record: the Pull→Cell join | `docs/metrics/ticket-features.tsv` (395 lines, 394 Pulls, run_date 2026-10-11..2026-11-20); `pull-attribution.mjs` 121–141 `FEATURE_COLUMNS`/`OPTIONAL_COLUMNS`, 305–327 `parseFeatures`; `T` 136–144 `installVersion`, 782–790 `formatFeatureRow`; `metrics-refresh.mjs` 252–289 `drain`; `closeout.mjs` `METRICS` and `main-checkout.mjs` `RUN_METRICS` (commit and dirty-allowlist) | 100 | `~160` drain titles in `metrics-refresh.test.mjs` | `route` appends `.fleet/ticket-features.pending.tsv`; phase 0 and close-out drain it | N | R: the join columns `run_date session agent ticket chosen_cell plugin_version` stay; the 13 input columns, `sizing_*`, `router_usd`, `assignment_prob` have no reader | X: nothing joins Pulls to Cells; the Cell a PR ran at stays on the ledger row and on `member-outcomes.tsv` (`subagent_type`, `effort`, `dispatch_model`) |
| 7 | The `route` call at Pull time, and the Routing it prints | `pull.mjs` 975–1017 `stage_route`, `stage_row` (runs `ticket-router.mjs route --session --ticket --arm A/B --impl-row k [--chain-head] --issue --guard`; refusal releases the claim); `T` 1–58 header, 691–780 `route`, 1247–1361 `main`, `rowDispatch`/`dispatchRow` 513–557, `readJson`, `sessionDate`; `ledger-grammar.mjs` 1084–1172 (`parseRouting`, `formatRouting`, `parseRoutedEntry`, 13 words: `POLICY CELL DRAW BY STRATUM BRIEF CRITERIA PARENT SIZED OBJECTIVE TRIPPED UNRUNNABLE REASON`); `ledger.mjs` `row --routing` and `## Routed` | 469 | `~312` route titles in `pull.test.mjs` (14 of 121 tests), `~259` routing/cell in `ledger-grammar.test.mjs` (16 of 68) | `pull.mjs` only; the line is read by `ledger.mjs` and `compute-board.mjs` | N | R: prints the repository's Cell; `--arm --impl-row --chain-head --issue --sizing` and the words DRAW BY STRATUM BRIEF CRITERIA PARENT SIZED go | R: a lookup of the default Cell (`defaultCellOf` if unrunnable); Routing shrinks to CELL, REASON. Old `## Routed` lines in `docs/metrics/runs/*/ledger.md` must still parse |
| 8 | Exploration Pulls (see rate, pool, records below) | `T`:83 `EXPLORE_EVERY`=5, 481–498 `explorationCells`, 500–511 `drawPool`; `ledger-grammar.mjs` 1026–1041 `drawCell`; `pull.mjs`:164, 245–264 `implRow`, `chainHead` | 68 | `~276` draw/explor titles in `ticket-router.test.mjs` | `route`; `implRow` ← `stage_route`; `rowDispatch` ← `compute-cell-evidence.mjs` | N | R: draws only over Cells below the routed one; the `above(role)` and bigger-model rungs retire | X |
| 9 | Burn-in and the starting set | `T` 91–102 `burnInCount`, `anyStartingCellShort`, 456–465 `startingCellsOf`; `ledger-grammar.mjs` 1007–1024 `startingSetOf`; `compute-cell-evidence.mjs` 503–531, 539–571 (`burnInProgress`, `fitStartingCells`, `modelChanges`); table field `burn_in` | 101 | `~267` burn-in titles in `ticket-router.test.mjs` | `fitTable` (sets `burn_in`), `route` (`drawPool`), `metrics-refresh.mjs` | N | R: first evidence for each candidate Cell stays; the table flag becomes a counter | X |
| 10 | Cost guard and its trips | `pr-cost.mjs` 535 less `abReport` (`computeReport`, `tripReasons`, `readPrs`, `guardFile`; `WINDOW_START` 2026-10-03, `MIN_N` 20, `GH_PR_LIMIT` 1000; writes `.fleet/cost-guard.json`; exit 0 ok, 3 tripped, 4 no verdict); `trip-reasons.mjs` 47 (`TRIP_REASONS` floor, usd, minutes; `EXCLUDED_ON`); `T` 567–603 `parseGuard`/`readGuard`; `fleet-tick.mjs` 522–597 (`routerRows`, `costGuardFault`, `readCostGuard`); `metrics-refresh.mjs` 291–309; `board-gather.mjs` 831–842. The `retire` flag it writes is only printed (`fleet-tick.mjs`:545), nothing acts on it | 696 | `tests/pr-cost.test.mjs` 1257 (+ `fleet-tick.test.mjs`, `shortlist.test.mjs` parts) | `metrics-refresh.mjs` (phase-0 `metrics` step; close-out `--no-fit`), `route` reads the file, tick `router` row, cockpit | N | R: floor and usd of the one Cell against the Baseline Cell; file and tick row stay | X: no second Cell to trip |
| 11 | Quality floor | `TRIP_POINTS`=15 (`pull-attribution.mjs`:143), `compareCells().underFloor` (249–301), guard `floor` trip, `judge()` verdict `under-floor`, `failsFloor` (362); input: Ruling columns `closed_own_ticket`, `minted_false_claim`. Counted inside rows 3, 4, 10 | in 3/4/10 | in `pull-attribution.test.mjs`, `pr-cost.test.mjs` | `pr-cost.mjs`, `judge()` | N | N: the chosen Cell is still held to the floor against the Baseline Cell | X: nothing to read a Cell against |
| 12 | Cell generations; what a role's model change triggers | `pull-attribution.mjs` 407–409 `generationOf`, 579–595 `generations`, `tally` older-generation handling; `member-outcomes.mjs` column `dispatch_model`; `compute-cell-evidence.mjs` `modelChanges`, `generationCheck`. Counted inside rows 4, 9, 17. A model change triggers nothing by itself: no code subscribes to `modelRoles`. Detection is indirect: every `route` re-reads `modelRoles` and the catalog (unrunnable Cells routed around at once); at the next guard write a Cell's judged figures are its newest generation's (`dispatch_model` of its latest Pull that has one), so that Cell's merged count restarts at 0 and `burn_in` returns for a starting Cell short of 20 (`anyStartingCellShort`). Until a Pull has run on the new model no new generation exists, so nothing restarts first | in 4/9/17 | in `pull-attribution.test.mjs`, `compute-cell-evidence.test.mjs` | `attribute`, `tally`, `guardEntry` | N | N: this is the only re-founding signal the code has | R: `dispatch_model` stays a recorded column; the bookkeeping idles |
| 13 | Baseline Cell and `.fleet/baseline-cell.json` | `baseline-cell.mjs` 111 (`BASELINE_FILE`, `definedCells`, `readSavedBaseline`, `saveBaseline`, `resolveBaselineCell`); `phase0.mjs` 740–804 `guardBaseline`, `baselineCellOf` and flag; `phase0-receipt.mjs` 170–204 `baselineOf`, `baselineCellFromReceipt`; `ledger-grammar.mjs` 996–1005 `BARE_ROW_CELL`, `DEFAULT_BASELINE_CELL` (both `slow-high`) | 229 | `~250` baseline/objective in `phase0.test.mjs` (15 of 99 tests, shared with row 14), `~108` in `ticket-router.test.mjs` | `phase0.mjs`, `route`, `pr-cost.mjs`, `cell-readout.mjs`, `metrics-refresh.mjs`, `board-gather.mjs` | N | R: stays the comparator and the saved starting Cell; starting-set role shrinks | R: already a saved per-repository default Cell, but today the Fit's rows override it after burn-in |
| 14 | `speed` Objective rows and Work time | `--objective cost/speed` (`phase0.mjs`, `route`); `phase0-receipt.mjs` 151–168 `OBJECTIVE_DEFAULT`, `objectiveFromReceipt`; `ledger-grammar.mjs` `OBJECTIVES`; `T` `JUDGE.speed`, `judgeSpeedRow` (4), `rows.speed`; `trip-reasons.mjs` `EXCLUDED_ON.speed`, reason `minutes`; `work_s` column (`member-outcomes.mjs`, `member-record.mjs`) booked as Work time in `pull-attribution.mjs` (`workS`) | 53 own lines | `~251` speed titles in `ticket-router.test.mjs` | `phase0.mjs`, `route`, `judge`, `compute-cell-evidence.mjs`, `board-gather.mjs` | N | R: a second figure choosing the one Cell (#4576) | X: flag has no consumer once no row set exists; `work_s` stays a column |
| 15 | A/B classifier arm | `--arm A/B` (pull.mjs passes A for an even ticket number, B for odd); `T` 408–415 `bArmLive`, 650–660 `readSizing`; `pr-cost.mjs` 315–344 `abReport`; table `classifier`; columns `sizing_src sizing_pre router_usd`. Dormant: `classifier.b` is null in `router-table.json` and in the live Fit, `sizing_src` is `rule` on 394/394 Pulls, no script passes `--sizing` | 49 | `~168` arm/sizing titles in `ticket-router.test.mjs` | `route`, `computeReport` | N (dormant: nothing can open arm B) | X: dormant, nothing writes a sizing file | X |
| 16 | Install read: unrunnable Cells and the default Cell | `T`:85–87, 420–454 (`installOf`, `isRunnable`, `unrunnableCells`), 467–479 `defaultCellOf`, 1217–1245 `readInstall` (10 s timeout); reads `omp config get modelRoles`, `omp models --json` | 80 | `~303` install/unrunnable titles in `ticket-router.test.mjs` | `route` `main`, `phase0.mjs` (`defaultCellOf`, `readInstall`), `metrics-refresh.mjs`, `compute-cell-evidence.mjs` | N | R: `isRunnable` and `defaultCellOf` guard the chosen Cell; ladder-driven exploration Cells go with row 8 | R: `defaultCellOf` substitutes the nearest runnable level of an unrunnable default |
| 17 | Cockpit Cell evidence tab (tabs: Board, Cell evidence, Tokens; `board.html`:136) | `compute-cell-evidence.mjs` 954 less rows 3b, 9 (`CELLS`, `computeCellEvidence`, `guardSection`, `fitView`, `declaredSection`); `board.html` 387–590 (`ce*`, `renderCells`) and ~42 CSS lines; `board-gather.mjs` 886–920, 966–1053 (receipt, agents, `modelRoles`, catalog reads); `compute-board.mjs` 868–895 | 1274 | `tests/compute-cell-evidence.test.mjs` 1031, `board-cell-evidence-gather.test.mjs` 848, `cell-evidence-alerts.test.mjs` 394 (+ `cockpit-tabs.test.mjs` 1080 shared) | `compute-board.mjs` `computeCellEvidence` | N | R: one row, the guard section and "Declared, not measured" stay; the tree/policy-row/exploring views go | R: only Declared and unrunnable-Cell sections have anything to say |
| 18 | Cockpit card Cell line | `compute-board.mjs` 353–389 `reasonWords`, 401–510 `modelParts`, `cellHref`, `cellLine`; `board.html` 798–811 `cellLineRow` | 159 | `tests/compute-board-cell-line.test.mjs` 474 | `compute-board.mjs` per card | N | R: Cell, model and level, rescue and ⚑ marks stay; "drawn k of K", Stratum line and row words go | R: same |
| 19 | Per-Cell comparison readout | `cell-readout.mjs` 206 (`readout`; `GATE` 10 comparisons across 5 run_dates); never read by the Fit | 206 | `tests/cell-readout.test.mjs` 468 | `SKILL.md` Report; run by hand | N | R: counts only sessions that still hold two Cells | X: a session never holds two Cells |
| 20a | Per-Cell agent definitions | `plugin/agents/fleet-implementer-<role>-<level>.agent.md`, 15 files, 251 lines each (3,765): identical except `name`, `description`, `model` (3 lines) | 3765 | `tests/implementer-model-tier.test.mjs` 300, `support/implementer-definitions.mjs` 16 | `ledger.mjs dispatch`, `tier-check.mjs`, `installOf`, `definedCells`, `CELLS` | N | N: the choice can name any; shrinking the grid is a choice, not a code dependency | N: an override can name any |
| 20b | `tier-roles.mjs` | `tier-roles.mjs` 444 (`parseModelRoute`, `resolveRole`, `expectedOmpModel`, `implementerCell`, `modelsEqual`, `checkRoutes`, `readOmp*`, `catalogEntry`, `semaphoreNotice`): also checks the 14 non-implementer definitions | 444 | `tests/tier-roles.test.mjs` 855 | `phase0.mjs` `tier-roles` step, `tier-check.mjs`, `T`, `compute-board.mjs`, `compute-cell-evidence.mjs`, `member-outcomes.mjs`, `.omp/skills/run-team-local/hook.mjs` | N | N: checks all 29 definitions, not only implementers | N |
| 20c | `tier-check.mjs` | 587: judges every dispatched member against its recorded definition (`## Dispatched` `agent=`, else `expectedDefinition(row)`); writes `tier-ok=`, `tier-mismatch=`, `tier-unverifiable=` | 587 | `tests/tier-check.test.mjs` 1118, `review-tier-audit.test.mjs` 140 | `fleet-tick.mjs` holds the next Pull on its verdict; `tier-outcomes.mjs` | N | N: independent of whether Cells vary | N: still checks the one dispatch |
| 21 | Ledger Cell tokens | `ledger-grammar.mjs` 1174–1246 (`tierValues`, `cellValues`, `decidingCell`, `expectedDefinition`, `agentDefinition`); `ledger.mjs` 3509–3692 (`runnableCell`, `cellChangeRefusal`, `withTier`, `tokenRefusal`, `runToken`) and the `dispatch` that prints and records the definition | 257 | `tests/ledger-dispatch.test.mjs` 2573 and `ledger-grammar.test.mjs` 1000 (shared, not apportioned) | `pull.mjs`, `ledger.mjs`, `tier-check.mjs`, `compute-board.mjs` | N | R: `tier=` as a draw marker goes; bare row, `cell=` and `ledger.mjs token <N> tier=<cell>` (replacement at another Cell) stay | R: same |
| 22 | Ruling and Charges pipeline | `tier-outcomes.mjs` 964 (`append`, `check`, `deriveRuling`, `resolveTier`, `rulingFor`); `dispositions-check.mjs` 1153 (`CHARGES`, `stands`); `docs/metrics/tier-outcomes.tsv` (1,918 lines); close-out step `tier-outcomes`; finisher gate `ledger.mjs` 2025–2056 `rulingOf` | 2117 | `tests/tier-outcomes.test.mjs` 1809, `tier-outcomes-header.test.mjs` 550, `dispositions-check.test.mjs` 943 | `closeout.mjs`, `ledger.mjs` finisher dispatch, `pull-attribution.mjs` (verdict columns), `fix-applier` brief | N | N: the floor's input and the finisher gate | R: the row's existence still gates the finisher (any verdict passes); the verdict columns' only reader is row 4 |
| 23 | Repo-local drift hook (not shipped) | `.omp/skills/run-team-local/hook.mjs` 120 + `SKILL.md` 43: notice when a Cell's last admissible row's model differs from `modelRoles.<role>` now | 163 | `tests/run-team-local-hook.test.mjs` 182 | `AGENTS.md` rule after a run | N | N: unrelated to which Cell is chosen | N |
| 24 | `fleet-router` member | none: no `plugin/agents/fleet-router*`; `CONTEXT.md`:694–696 says none exists and sizing would be one `judge()` call in the controller's eval | 0 | 0 | none | absent | absent | absent |
| 25 | `metrics-refresh.mjs` remainder | `widenMemberOutcomes` and helpers 150–250 (the drain, guard and Fit duties are rows 6b, 10, 3) | 101 | `tests/member-outcomes-widen.test.mjs` 283 | phase 0, close-out | N | N: widens `member-outcomes.tsv` columns, unrelated to Cells | N |

### `ticket-features.tsv` columns (26) and who writes each
| Column | Writer |
|---|---|
| `run_date` | `route`: `sessionDate(session)` |
| `session`, `agent` (`impl-<N>`), `ticket` | `route`, from `pull.mjs`'s `--session`, `--ticket` |
| `policy_cell`, `chosen_cell`, `exploration_draw` | `route`: `rowDispatch`, `drawCell` |
| `sizing_src`, `sizing_pre`, `router_usd` | `route`: `readSizing`; `rule`, blank, blank while arm B is dormant |
| `brief_chars criteria comments age_days paths test_paths xrefs kind title` | `route`: `issueMetrics` over `<scratch>/impl-<N>/issue.json` (`gh issue view --json title,body,comments,labels,createdAt`, written by `pull.mjs` step 2) |
| `named_paths`, `dirs` | `issueMetrics` (`briefPaths` of `ticket-text.mjs`) |
| `named_lines` | `route`: `namedLines`, reads the checkout at the cwd |
| `parent` | `issueMetrics` (`sliceParent`); later back-filled by `slice-fill.mjs` |
| `objective` | `route`, from the phase-0 receipt |
| `plugin_version` | `route`: `installVersion()` (plugin `package.json`) |
| `assignment_prob` | `route`: `assignmentProb` |

Rows are appended to `.fleet/ticket-features.pending.tsv` by `route`, drained into `docs/metrics/ticket-features.tsv` by `metrics-refresh.mjs`, committed by the close-out PR.

### Exploration Pulls: rate, pool, dearer Cells, records (row 8)
- **Rate.** After burn-in, the Pull that creates `impl-` row 5k and is not a chain head draws (`T` `route`: `implRow % 5 === 0 && !chainHead`); `pull.mjs` `implRow` rolls the assignment to the next Pull while a row 5k has no `tier=`. During burn-in every Pull draws, uniformly over the starting set of the Baseline Cell.
- **Draw.** `drawCell`: uniform over the pool, index `1 + sha256("<session>\t<ticket>")[0:8] mod K`; no RNG.
- **Pool today** (live install read 2026-12-08: slow→`claude-opus-5-5`, task→`claude-sonnet-5-5`, smol→`claude-haiku-5-5`, every level low..max on each; Fit's `cost` row Cell `task-high`, burn-in over): `explorationCells("task-high")` = `task-xhigh`, `task-medium`, `slow-medium`, `smol-xhigh`. All four have definitions and run here; the guard excludes only `smol-high`, which is not in the pool, so K=4 and each draws with probability 1/20 (`assignment_prob`), the routed Cell 4/5. The pool follows the `cost` row's Cell whichever Objective routes the Pull.
- **Dearer than the routed Cell?** Yes, by construction: the rungs are the role's next level up (`task-xhigh`), the bigger model's next level down (`slow-medium`), the role's next level down (`task-medium`), the smaller model's next level up (`smol-xhigh`). By role/level ordering two of four are above `task-high`. Measured Spend per merged PR on record (own, all-window, newest generation): `task-xhigh` $13.05 (n=3), `slow-medium` $13.27 (n=14), against `task-high` $10.60 (n=177); `task-medium` and `smol-xhigh` have no Pull on record.
- **How recorded.** `exploration_draw = k/K` and `policy_cell`/`chosen_cell` in `ticket-features.tsv`; `assignment_prob`; the ledger row carries `tier=<cell>` exactly when a draw happened, `cell=<cell>` for a routed Pull with no draw; the Routing in `## Routed` carries `DRAW=k/K BY=burn-in|every-5th`; the member is never told.
- **On record (394 Pulls, 2026-10-11..2026-11-20):** 338 carry an `exploration_draw`; 63 carry an `assignment_prob` (56 undrawn at 4/5 on `task-high`; 7 drawn at 1/20: 4 `slow-medium`, 3 `task-xhigh`); the other 331 (all drawn) predate the column and are blank. (The gate's own count at the live Fit: 62 Pulls scored, 270 left out for want of a probability, among the judged Cells it searches.)

## 2. Totals (sums of the `src` column)

| | retires (src) | shrinks but stays: rows 3, 3b, 6b, 7, 8, 9, 10, 13, 14, 16, 17, 18, 19, 21 (O); rows 7, 13, 16, 17, 18, 21, 22 (F) | stays whole |
|---|---|---|---|
| **O: once per repository** | **971** src: rows 1 (153), 2 (516), 5 (23), 6a (230), 15 (49) | 4,320 src (what remains is not measurable without a design) | 2,824: rows 4 (606), 22 (2,117), 25 (101); plus 3,765 definition lines, `tier-roles.mjs` 444, `tier-check.mjs` 587, hook 163 |
| **F: fixed default** | **3,429** src: rows 1, 2, 3, 3b, 4 (all but 8 lines), 5, 6a, 6b, 8, 9, 10, 14, 15, 19 | 4,585 src: rows 7 (469), 13 (229), 16 (80), 17 (1,274), 18 (159), 21 (257), 22 (2,117) | 101 (row 25); same definitions, `tier-roles`, `tier-check`, hook |

Test lines in **dedicated** files that retire whole (`wc -l`):
- **O: 1,044** = `split-gate.test` 361 + `split-fit.test` 323 + `split-gate-flip` 29 + `split-gate-chance` 20 + `support/split-histories` 146 + `split-histories-worker` 8 + `slice-fill.test` 157.
- **F: 4,180** = the 1,044 + `pull-attribution.test` 1,411 + `pr-cost.test` 1,257 + `cell-readout.test` 468. Dedicated files that shrink, not retire, under F: `compute-cell-evidence.test` 1,031, `board-cell-evidence-gather.test` 848, `cell-evidence-alerts.test` 394, `compute-board-cell-line.test` 474.
- **Shared files holding tests of retiring code, not apportioned** (title-keyword estimates, overlapping): `ticket-router.test.mjs` 3,232 lines, 201 tests (strata/tree/split `~441`, arm/sizing `~168`, Slice/parent `~144`, probability `~50`); `pull.test.mjs` 2,361 (`~312` route); `ledger-grammar.test.mjs` 1,000 (`~259` routing/cell); `phase0.test.mjs` 2,057 (`~250`); `metrics-refresh.test.mjs` 684 (`~414` fit/guard/gate); `fleet-tick.test.mjs` 6,657; `cockpit-tabs.test.mjs` 1,080.
- Unchanged in every design: `tier-roles.test` 855, `tier-check.test` 1,118, `implementer-model-tier.test` 300, `review-tier-audit.test` 140, `tier-outcomes.test` 1,809, `tier-outcomes-header.test` 550, `dispositions-check.test` 943.

Notes. Row 4 under F keeps `admissibleRow` (7) and `lastSegment` (1). Under O, "no draws of dearer Cells" read literally also bites burn-in, whose pool is the starting set including `slow-high`, the Baseline Cell; the design statement does not say. Whether a Cell is "dearer" is by role/level order in code, never by price.

## 3. Live state

### 3a. The most recent Fit
- **Where it is recorded.** The Fit is `.fleet/router-fit.json`: gitignored, never committed (`git ls-files` on origin/main holds no `router-fit.json` or `cost-guard.json`). On main the only trace is each run's receipt: `docs/metrics/runs/<stamp>/phase0.json`, `steps.metrics.output`. The newest receipt on main is `docs/metrics/runs/2026-11-30T105625Z/phase0.json` (objective `cost`, baselineCell `slow-high`, plugin 3.161.2): its `metrics` step at 2026-11-20T16:51:22Z says `cost guard: verdict tripped (tripped: smol-high (floor))` and `fit: fitted 384 Pulls; .fleet/router-fit.json computed 2026-11-20T16:51:21.848Z`.
- **The Fit itself.** The maintainer's live `.fleet/router-fit.json` (not on main) was computed 2026-12-04T12:35:39.851Z (phase 0, `fitted 394 Pulls`). The three TSV blob ids it records (`member-outcomes` 6fff47c…, `ticket-features` d55e52f…, `tier-outcomes` add6be6…) equal origin/main's, so I recomputed it from origin/main's own files with the Router's modules (`pr-cost.mjs --guard --baseline-cell slow-high`, guard computed 2026-12-08T21:08:57Z, then `fitTree`): same rows, reasons, estimates, and gate digest (`7314a8c7…`). Figures below hold for the window 2026-10-03.. (`window_start`), 394 Pulls: 385 counted, 7 excluded, 2 unpriced.
- **Groups:** one (`*`); `splits {}`. Gate record: `best: null`, `scored 62`, `left_out 270`, `passed []`, `stands []`. `burn_in: false`; `starting_cells` slow-high, task-high, smol-high; `cells` judged add slow-medium, task-max, task-xhigh.
- **Rows per Objective:**

| Objective | Group | Cell held | Why |
|---|---|---|---|
| cost | `*` | `task-high` | `sole-qualifier`. Against `slow-high` over shared stretches (122 vs 125 merged): matched $/merged 10.4112 vs 13.8996, ratio 0.7490 against `ADOPT_RATIO` 0.75 (a margin of $0.0135); fail rate 26.9% against a floor bar of 32.6% (`slow-high` 17.6% + 15 pts); 95% range of the $ difference [-5.45, -1.46], wholly below 0. The table's own all-window figures (10.6043 vs 13.9367, ratio 0.761) are not what the verdict reads |
| speed | `*` | `task-high` | `no-qualifier`. Base is the `cost` row's Cell. `slow-high` is `too-slow`: matched minutes per merged PR 130.38 vs 121.03, ratio 1.077; range [-9.2, 27.1] minutes. No `speed` run is on record: 17 of the 26 `phase0.json` receipts on main record an Objective, all `cost` (9 predate the field); `ticket-features` `objective` is `cost` 203, blank 191, `speed` 0 |

- **Per-Cell figures in the Fit** (newest generation, all-window own figures; Spend per merged PR includes review, fix and finisher members):

| Cell | Generation | merged (n) | $/merged | min/merged | fail (failed/claims) | cost-row verdict |
|---|---|---|---|---|---|---|
| slow-high | claude-opus-5-5 | 125 | 13.94 | 131.2 | 17.6% (22/125) | baseline |
| task-high | claude-sonnet-5-5 | 177 | 10.60 | 137.9 | 26.5% (47/177) | qualifies |
| smol-high | claude-haiku-5-5 | 32 | 11.06 | 110.3 | 56.3% (18/32) | tripped (floor); older generation claude-haiku-4-5: 21 merged, 81% fail |
| slow-medium | claude-opus-5-5 | 14 | 13.27 | 160.0 | 28.6% (4/14) | too-few (10 shared merged vs 56 base) |
| task-max | claude-sonnet-5-5 | 13 | 19.38 | 177.3 | 15.4% (2/13) | too-few |
| task-xhigh | claude-sonnet-5-5 | 3 | 13.05 | 144.0 | 33.3% (1/3) | too-few (no shared stretch) |

- **Guard trips standing** (live 2026-12-04, main receipt 2026-11-20, recomputed 2026-12-08): `smol-high` on `floor` only; verdict `tripped`; `retire` false; `unmatched` empty. Both Objectives exclude `floor`, so `smol-high` is out of every row and every draw. `usd` and `minutes` trips: none.

### 3b. The Cell grid
`tier-roles.mjs --check --in-flight 5` passes (exit 0): every definition routes to a resolvable model at a level it runs, no shadowing override. `modelRoles` read live 2026-12-08: slow `anthropic/claude-opus-5-5:high`, task `anthropic/claude-sonnet-5-5:high`, smol `anthropic/claude-haiku-5-5:auto`; each model's `thinking` levels in `omp models --json`: low, medium, high, xhigh, max. So all 15 implementer Cells are runnable here (`unrunnableCells` empty) and `defaultCellOf` returns `slow-high`.

| Definition (`model:` frontmatter) | resolves to |
|---|---|
| `fleet-implementer-slow-{low,medium,high,xhigh,max}` (`"@slow:<level>"`) | `anthropic/claude-opus-5-5` |
| `fleet-implementer-task-{low,medium,high,xhigh,max}` (`"@task:<level>"`) | `anthropic/claude-sonnet-5-5` |
| `fleet-implementer-smol-{low,medium,high,xhigh,max}` (`"@smol:<level>"`) | `anthropic/claude-haiku-5-5` |
| not routed (fixed): `fleet-fix-applier` `@slow:high`, `fleet-review-correctness` `@slow:high`, `fleet-review-simplify` `@slow:high`, `fleet-review-silent-failure` `@task:high`, `fleet-recipe-deriver`/`review-comments`/`review-tests`/`review-types` `@task:medium`, `fleet-review-verifier` `@task:low`, `fleet-finisher`/`merge-bot`/`review-runner`/`review-snapshot`/`review-test-run` `@smol:low` | opus / sonnet / haiku as the role says |

Cells with Pulls on record (merged, newest generation): slow-high 125, task-high 177, smol-high 32, slow-medium 14, task-max 13, task-xhigh 3. The other nine have none.

### 3c. How an operator forces or overrides a Cell today
- `phase0.mjs --baseline-cell <cell>` (passed on from `/fleet-ctl:run-team --baseline-cell <c>`, `SKILL.md`:43): a valid Cell with an implementer definition is saved to `.fleet/baseline-cell.json` and binds every later run; `--baseline-cell slow-high` returns to the default; an invalid value is a notice, ignored, not saved; an unrunnable one is replaced for the run by `defaultCellOf`. **It does not force routing**: it sets the starting set, the comparator and the `guard-missing` fallback, and after burn-in the Fit's rows decide. `.fleet/baseline-cell.json` does not exist on the maintainer's checkout; no receipt on main records a Baseline Cell other than `slow-high`.
- `phase0.mjs --objective cost|speed`: fixed for the run (a resume that names the other exits 2).
- `ticket-router.mjs route` options (`pull.mjs` passes only `--session --ticket --arm --impl-row [--chain-head] --issue --guard`): `--baseline-cell`, `--objective`, `--table <router-table.json>` (routes by that table and reads no Fit, so a hand-written table with one Cell in every row forces it), `--agents`, `--model-roles`, `--catalog`, `--pending`, `--sizing`.
- `pull.mjs next [--head <N>]` and `answer <N> <qid> <token> [--path <p>]`: no Cell option.
- Ledger: `ledger.mjs token <N> tier=<cell>` sets a replacement implementer's Cell, refused while the row's newest implementer has not settled (`cellChangeRefusal`); `cell=` is written only by the Pull's row step.
- `metrics-refresh.mjs --no-fit`: no new Fit, the last one keeps routing. A missing `.fleet/cost-guard.json` routes the default Cell only (`guard-missing`); not a documented lever.
- omp `modelRoles.<role>`: changes what a Cell runs, checked by `tier-roles.mjs --check` at phase 0.

## 4. What reads a per-ticket Cell downstream

| Consumer | Reads | If every Pull of a run had one Cell |
|---|---|---|
| Ledger row tokens `tier=` (a draw) and `cell=` (routed, no draw), bare row = `slow-high` (`BARE_ROW_CELL`); `ledger-grammar.mjs` `decidingCell`, `expectedDefinition` | row text | simplifies: `tier=` marker unused; nothing breaks |
| `ledger.mjs` `row`/`token`/`dispatch` (`runnableCell`, `cellChangeRefusal`, definition printed and recorded as `agent=` on `## Dispatched`) | the row's Cell | unchanged; replacement-at-another-Cell path still wanted for a rescue |
| `## Routed` entry (Routing line), `parseRouting`, `ledger.mjs` refusal of a malformed one | 13 words | simplifies; old lines in `docs/metrics/runs/*/ledger.md` (words `light/heavy/unknown`) must keep parsing |
| `pull.mjs` `implRow`, `chainHead`, `EXPLORE_EVERY`, `stage_route` (`--arm`), `stage_row` (`tier=` iff DRAW not `-`) | ledger rows | simplifies: the whole draw roll-over retires |
| `dispatch-prompt.mjs` (407 lines) | no Cell: `render implementer --member` only | unaffected |
| `tier-check.mjs` and the tick's hold on `tier-ok=`/`tier-mismatch=`/`tier-unverifiable=` | the recorded definition | unaffected |
| Finisher gate (`ledger.mjs` `rulingOf`) | existence of a `tier-outcomes.tsv` row for the PR; no Cell | unaffected |
| `tier-outcomes.mjs` `tier` column (`resolveTier`: ledger `tier-ok=`, else member row `subagent_type`) and `check` | the Cell a PR ran as | unaffected; one value per run |
| Board: card Cell line (`cellLine`), Cell evidence tab, `routingTable` | Routing, Fit, guard | simplifies (rows 17, 18) |
| Metrics scrapers: `member-outcomes.tsv` `subagent_type`, `effort`, `dispatch_model`, `work_s`; `compute-spend.mjs` (parses `fleet-implementer-<role>-<level>`) | member records | unaffected |
| `ticket-features.tsv` `policy_cell`, `chosen_cell`, `exploration_draw` | booking: `attribute` (guard, Fit), `cell-readout.mjs`, `slice-fill.mjs` | `policy_cell` = `chosen_cell`; `exploration_draw`, `assignment_prob` blank. `compareCells` shares a stretch only where both Cells ran in the same UTC week and plugin version, so whole runs on one Cell are compared only over weeks in which another run ran the other |
| `pr-cost.mjs` guard, tick `router` row | booking by `chosen_cell` | unchanged mechanically |
| `cell-readout.mjs` | sessions holding two Cells | zero comparisons |
| Review, fix-applier, finisher, merge-bot, recipe-deriver members | fixed definitions, never routed | unaffected |
| Phase-0 receipt `.fleet/phase0.json` | `baselineCell`, `objective` | unchanged |

## 5. Documents that state the per-ticket design

### ADR 0016: `docs/adr/0016-per-ticket-model-effort-routing.md` (199 lines)
Title: "Per-ticket model+effort routing: go on the mechanism, hold on the table". Status block verbatim (lines 3–45):

> **Status:** Accepted. Ruled 2026-09-28 (map #2030, decided across #2035–#2038).
> Amended by #3678 (ruled 2026-10-23 by the maintainer, from a grilling session):
> Decision 3's "the instrument's guard (below) is what keeps a cheaper cell
> honest, not the fit" is retired by the ruling, implemented
> by #3753: the fit holds the guard's quality floor within each
> stratum and on the `*` row, refusing a cell any row where its fail
> rate is 15 or more points above `slow-high`'s, and adopts a cell
> only at or under 0.75 of `slow-high`'s $ per merged PR there **and** with the
> bootstrap 95% CI of the $ difference wholly below zero, its `MIN_N` counting
> merged PRs. Between qualifying cells, any cell another is reliably cheaper
> than drops out; among the rest the lower fail rate wins, then the lower $ per
> merged PR, then the cell name. The guard itself is unchanged: pooled, and its
> verdict still reads point estimates.
> Amended by #3680 (ruled 2026-10-24 by the maintainer, from a grilling session):
> Decision 3's single objective, $ per merged PR, becomes the run's Objective —
> `cost`, the default, or `speed` — implemented by #3785: the table holds one
> row set per objective. The `cost` rows are fitted as above; a `speed` row starts from the
> `cost` row's cell and adopts another only at or under 0.75 of that cell's
> minutes of Work time per merged PR **and** with the bootstrap 95% CI of the
> difference wholly below zero. Quality stays a floor under both, and the guard
> ignores the objective.
> Amended by ADR 0037 (ruled 2026-11-01 by the maintainer on map #4118):
> decision 1's "changes only through a reviewed PR whose diff is the table and its
> estimates" is retired — each repository's Fit is computed at its own phase 0, kept
> in `.fleet/` and never committed, and the shipped table is only the starting
> table; decision 2's fixed `light|heavy|unknown` stratum is retired — the Stratum
> is a group learned from the repository's own Pulls, a tree of readable splits (its
> "never a parametric ticket→cell model" stands); decision 4's burn-in and stages
> are retired — burn-in covers the three models at `high`, there is no stage 2, and
> a Cell that exploration adds does not re-enter burn-in. The Guard's retire
> condition ("every non-default cell of stage 1") reads over the starting table's
> Cells, and its cumulative baseline compares time-matched, as ADR 0037 and the
> spec say. The exploration draw is over the Pull's group's exploration Cells, one
> Pull in five.
> Amended by #4463 (ruled 2026-11-19 by the maintainer, from a grilling session):
> the Baseline Cell is a setting — each repository names the Cell the router starts
> from, the cost guard compares every Cell with and the quality floor reads, in place
> of the fixed `slow-high` (#3678's `slow-high` above reads the Baseline Cell). The
> guard records why a Cell tripped — `floor`, `usd`, or `minutes` (a Cell's Work time per
> merged PR at or above the Baseline Cell's) — and each Objective applies the reasons
> it excludes on: `cost` excludes `floor` and `usd`, `speed` excludes `floor` and
> `minutes`, which retires #3680's "the guard ignores the objective". A Cell tripped on
> one leg alone is still drawn by the other Objective's runs.

Sections that state it: `## Decision — go on the mechanism, hold on the table` (lines 87–124: decision 1 constant-table router, decision 2 `light|heavy|unknown` stratum, decision 3 objective, decision 4 burn-in and the two-stage exploration, decision 5 arm B); `## Guard — chosen before any further data` (125–159: the Retire condition at 152–157, "the router retires without a new ADR", and 158–159 missing guard ⇒ default cell only); `## Rejected alternatives` (161–181: the fixed alt-tier pairing, 169–172, and a dedicated `fleet-router` member, 177–181); `## Consequences` (183–199: 197–199 "the router is designed to retire itself cleanly"); `## Context` (47–86). The code computes that retire condition (`pr-cost.mjs` `retire`, mechanism 10) and only prints it.

### ADR 0037: `docs/adr/0037-each-repository-routes-by-its-own-fit-tickets-group-by-evidence.md` (46 lines)
Status block verbatim (lines 3–4):

> **Status:** Accepted. Ruled 2026-11-01 on map #4118 ("A self-refining grouping of tickets onto Cells, learned from each repository's own evidence"), by the maintainer in grilling sessions, across #4122, #4124, #4126, #4129, #4157, #4158, #4161, #4162, #4163, #4165, #4170 and #4173, against the measurements in `docs/research/` (draft PR #4172). Amends ADR 0016 (see its Status line) and ADR 0013 § 6's exploration draw. Two parts reopen on a word, as the tickets say: the clean start (#4124, ruled by an agent while the maintainer was away, from the maintainer's stated expectation) and the pair "a Cell that exploration adds does not re-enter burn-in / ADR 0016's two stages and uniform draw are dropped" (#4161). The design is `docs/specs/2026-11-01-self-refining-router-design.md`. Amended by #4327: decision 1's Fit is computed at each phase 0 whose cost guard duty writes a guard; a phase 0 that writes no guard (no corpus yet, as at a consumer's first run) writes no Fit, and `route` beside no guard routes `slow-high` with no draw whatever the table.
> Amended by #4463 (ruled 2026-11-19 by the maintainer): decision 2's starting table is the Baseline Cell's — its level on each of the three models, every row the Baseline Cell, run 1 all at it (`slow-high` until a repository names its own); decision 5's burn-in covers that set and ends when the cost guard has judged each of its Cells (the Baseline Cell has 20 merged PRs and every other Cell 20 on each side of the stretches it shares with it); #4327's "`route` beside no guard routes `slow-high`" reads the Baseline Cell.

Sections that state it: `## Context` bullets 1–3 (a consumer has no Fit; light and heavy do not matter; a Fit is cheap); `## Decision` item 1 (every repository routes by its own Fit), item 3 (groups: tree of readable splits, split gate, depth 2, two consecutive Fits, one grouping serves both Objectives), item 4 (evidence weighted by assignment probability, shared stretches, newest generation), item 5 (each group explores one Pull in five, Cell with one effort level up and down, bigger model one level lower, smaller model one level higher; burn-in over the three models at `high`), item 6 (stopping rule retires); `## Consequences`. Also amends ADR 0013 § 6's exploration draw (`docs/adr/0013-automatic-supply-relabel-by-cause.md`). Related, not about routing choice: `0005-tier-declared-per-harness-verified-at-dispatch.md`, `0011-omp-tier-routes-through-roles.md`.

### Spec: `docs/specs/2026-11-01-self-refining-router-design.md` (354 lines), headings
- 1: `# A self-refining Router: tickets group onto Cells, learned per repository`
- 14: `## 1. Destination and decisions`
- 54: `## 2. The design`
- 56: `### 2.1 Today, in brief`
- 62: `### 2.2 The starting table`
- 82: `### 2.3 The per-repository Fit`
- 98: `### 2.4 Groups`
- 122: `### 2.5 Evidence`
- 129: `### 2.6 Exploration in each group`
- 149: `### 2.7 Exclusion`
- 162: `### 2.8 The cockpit`
- 174: `### 2.9 This repository`
- 184: `### 2.10 Durability`
- 193: `### 2.11 Naming`
- 197: `### 2.12 What this spec chose`
- 209: `## 3. What retires or changes`
- 247: `## 4. The measured basis`
- 267: `## 5. Limits`
- 279: `## 6. Proposed slices`

(Earlier spec `docs/specs/2026-09-28-model-effort-router-design.md`, 1,138 lines: `## 1. G1 — Inputs`, `## 2. G2 — Exploration`, `## 3. G3 — Instrument`, `## 4. G4 — Router` (R1–R8), `## 5. The repo-local hook (#2089)`, `## 6. Discrepancies found against current main`, `## 7. Change surface`, `## 8. Tickets`.)

### `CONTEXT.md` entries, in full
**Stratum** (`CONTEXT.md` lines 762–771)

> **Stratum**:
> A group of tickets that shares a row, and so a Cell: a leaf of the Router's tree
> of readable splits on inputs recorded at dispatch, such as brief length,
> criteria, kind or the paths a brief names. It is learned per repository from its
> own Pulls: the tree starts as one Stratum, and a split stands only after the
> evidence shows it pays at two consecutive Fits, to a depth of two splits, and
> merges back on one failure. No fixed rule such as light or heavy defines one.
> The table's `*` row covers every ticket together: the only Stratum before any
> split, and the row a ticket follows when it lacks a split's input.
> _Avoid_: cluster, class, size, difficulty, bucket

**Objective** (`CONTEXT.md` lines 824–835)

> **Objective**:
> What a run asks the Router to minimise: `cost`, the default, or `speed`. The
> run chooses it when it starts, and it is fixed for the run.
> Under `cost` the Router's fit chooses each row's Cell for Spend per merged PR;
> under `speed` it starts from the `cost` row's Cell as `speed`'s exclusions leave
> it (the Baseline Cell where `speed` excludes it) and moves only to one reliably
> faster in Work time per merged PR — less working time, not a shorter wait for
> review or merge. The Quality floor binds both. The cost guard records why a Cell
> tripped (`floor`, `usd`, `minutes`) and each Objective excludes only its own
> reasons: `cost` `floor` and `usd`, `speed` `floor` and `minutes`; Exploration
> Pulls draw what the run's Objective does not exclude.
> _Avoid_: mode, profile, priority, goal

**Exploration Pull** (`CONTEXT.md` lines 583–592)

> **Exploration Pull**:
> A Pull whose implementer cell is drawn rather than dispatched at the
> policy cell — every Pull during the router's burn-in, afterwards every 5th
> `impl-` row by ledger count, drawn within the Pull's Stratum from its Cell
> with one effort level more and less, the bigger model one level less and the
> smaller model one level more. Recorded as `exploration_draw = <k>/<K>` in
> `ticket-features.tsv`; the member is never told. A Pull the Router routes
> without a draw still dispatches at the Cell the Router printed, and is no
> Exploration Pull.
> _Avoid_: alt-tier, A/B pull

**Fit** (`CONTEXT.md` lines 709–722)

> **Fit**:
> The Router's table recomputed from the repository's own records, at each phase
> 0 whose cost guard duty writes a guard, and kept beside the cost guard
> (`.fleet/`); never committed, with the blob id of each metrics file it read and
> the guard it used recorded so it can be recomputed. It routes that run; each
> close-out's evidence routes the next. A run
> whose Fit fails routes by the last Fit that computed, else by the **Starting
> table**. It holds the tree of Strata, each Stratum's rows and every candidate
> Cell's verdict, and what the split gate found at this Fit — what passed, what
> stands and a digest of the Pulls it searched — the one thing the next Fit reads
> of it: a Fit that failed leaves that as it was, and a Fit over the same Pulls
> keeps it, so neither is a look at the gate.
> _Avoid_: Preview fit (it was only displayed, beside a table fitted elsewhere),
> re-fit (a Fit changes no checked-in table), shadow table, readout

**Baseline Cell** (`CONTEXT.md` lines 734–747)

> **Baseline Cell**:
> The Cell a repository names as the one the Router starts from, the cost guard
> compares every Cell with and the **Quality floor** reads, `slow-high` until it
> names its own (`/fleet-ctl:run-team --baseline-cell <cell>`, saved in
> `.fleet/baseline-cell.json` and binding every later run until a run names
> another). Phase 0 works it out once and records it in the receipt as
> `baselineCell`; its **Starting set** — its level on each of `slow`, `task` and
> `smol` — is what burn-in draws and counts and the Cells the Fit always judges;
> the Fit judges any other Cell beside them for as long as the records hold
> counted Pulls of its newest generation. A Cell a ledger row names with neither
> `tier=` nor `cell=` is `slow-high` whatever the Baseline Cell. Changing it
> resets nothing: the guard and the Fit compare a Cell with it only over the
> stretches both were drawn in.
> _Avoid_: default cell, anchor

**Cell generation** (`CONTEXT.md` lines 681–688)

> **Cell generation**:
> One Cell on one model: the Pulls whose first Admissible row's Resolved tier
> names that model. The model is fixed at dispatch, so a fallback later in the
> run does not move it. A Cell is judged on its newest generation; an older one
> is reported beside it and never pooled with it, because each model generation
> prices and fails differently. A role that returns to an earlier model rejoins
> that generation.
> _Avoid_: model (bare), cell version, tier generation

**Quality floor** (`CONTEXT.md` lines 782–791)

> **Quality floor**:
> How far a Cell's fail rate (false claims over claims) may rise above
> `slow-high`'s before the Cell is refused: under 15 points. Both holders read
> the two Cells only over the stretches in which both were drawn — a stretch is
> a UTC calendar week of run date, cut where the recorded plugin version
> changes — each stretch on its own and the stretches pooled. The cost guard
> holds it over every ticket together and trips the Cell. The Router's Fit also
> holds it within each Stratum's rows, afresh at every Fit, and refuses the Cell
> only for that row; the Cell still takes Exploration Pulls.
> _Avoid_: veto, quality gate

### Shipped reference docs under `plugin/skills/run-team/references/` that describe routing (file and heading only)
- `phase-0.md`: `# Phase 0: what each step does and why` (the `--objective` and `--baseline-cell` paragraphs, lines 19–32); `## Drain the pending ticket-features rows and refresh the cost guard` (260).
- `pull.md`: `## The steps` (7; step 7 is the `route` call); `## Claim, record, render: the dispatch steps` (406); `## Every 5th Pull goes at an exploration cell` (455); `## The readout counts deliberate comparisons` (486); `## Accumulate per PR, never conclude a tier result inside one run` (499); `## Why the exploration pairing is within-run` (657); `## Do not read a cell early` (667); `## A Pull's entry and exits, in full` (679).
- `close-out.md`: `## Drain the pending ticket-features rows and refresh the cost guard` (109); `## Scrape the member facts and check the tier rows` (49).
- `ledger.md`: `## One line per ticket` (65); `## Writing before dispatch` (79); `## Adding a token` (119).
- `member-lifecycle.md`: `## The implementer's tier is the definition's` (152); `## The tier check judges the dispatch-time tier` (166); `## Dispatching the members a wake names, in full` (192).
- Also outside `references/`: `plugin/skills/run-team/SKILL.md` (`## Phase 0 — shortlist`, `## Phase 1 — Pull: judge, then claim or relabel`, `### How a Pull ends`, `### Dispatching the Pull's member`, `## Report`), `README.md` (`## Quickstart`, `## How it works`).
