# 0041 — The CI selector is consumer fleet state beside the Recipe and the Label map

**Status:** Accepted. Ruled by the maintainer in the grilling recorded on #4534. Follows ADR 0035's rule that a consumer-repository fact the fleet cannot infer lives in fleet state, confirmed by the maintainer where it is uncertain, and ADR 0015's rule that the fleet keeps no table of the consumer's technology.
Amended by #4611: the expected-job derivation now reads a job-level `name:` as the job's reported name, and refuses (exit 2) a matrix (`strategy:`) or reusable-workflow (`uses:`) job instead of reading it as absent, so § Consequences' last bullet no longer holds for `name:`; supporting those two job shapes waits for a consumer that has one, and choosing the run per `event` stays with its own ticket. The selector stands.
Amended by #4614: `no-ci` means no workflow file at the PR's base commit or at the base tip (§3), and the drift refusal applies only while the tip holds a workflow file (§4).
Amended by #4714: a base commit holding workflow files but none of the selected ones is still refused (exit 2), and the refusal names its remedy, a rebase of the PR onto its base branch and a push, which under the fleet a conflict fix-applier sent through a conflict hold does before the PR is labelled (§5). Amended by #4763: `ci-workflows.mjs set` refuses while a fleet run is live on the checkout unless the maintainer confirms that run is over, and the maintainer can be asked for the selection again while it is current, through `/fleet-ctl:setup ci-workflows`.

## Context

`ci-state.mjs` chose its workflow by the top-level `name:` `CI`, and when workflow files existed at the base and none had that name it exited 2. No caller passed a selector, so in a repository whose workflow is named anything else none of them — the merge gate, the close-out, the board, the watcher, the reviewer, the finisher and the merge bot — could read its CI state. `feigi/sc-knowledge-service` on github.com has a `test.yml` whose name is `Test`, and `feigi/sc-common-iac` has a `check.yml` and a `lint.yml` and no `ci.yml`. Phase 0's `--workflow <name>` and `--declare-no-ci` were recorded as text in the `preflight` step's output and read by nothing.

Which workflow files gate a repository's pull requests is a fact about the consumer, and no file read settles it. A workflow's `on:` block does not say: the `build.yml` of `feigi/sc-user-service` on github.com sets `branches-ignore` for `main` under both `push` and `pull_request`, so a PR into `main` is gated by the `push` runs of its branch alone.

## Decision

1. **The selection is maintainer-confirmed and never inferred.** It is kept as fleet state, `.fleet/ci-workflows.json`, beside the Recipe cache and the Label map, written only by `ci-workflows.mjs` (`ensure`, `set`, `show`). Where exactly one workflow file exists it is taken without asking; where several exist and the cache does not hold their set, the maintainer is asked, once, and the answer is written. Nothing derives it from rulesets, required checks or triggers.
2. **Every workflow file is a candidate, and no trigger is parsed.** The candidates are every `*.yml` and `*.yaml` file directly under `.github/workflows/` at the fetched `origin/main`. The question shows each candidate's top-level `name:`, its `on:` block as written, and its job keys, so the maintainer judges; the fleet never reads the block.
3. **At least one file is selected, and `no-ci` means only that no workflow file exists at the base.** The cache can never say that no workflow gates pull requests. A repository whose workflows gate nothing the fleet can read declares the gate caller-side with `ci-state.mjs --declare-no-ci`, as before.
4. **`ci-state.mjs` refuses drift against the base tip.** With the cache as the source, it exits 2, naming `ci-workflows.mjs ensure`, when the workflow files at the base branch's tip differ from the cache's candidates. It compares the tip, not the commit the PR was cut from, so a PR cut before a workflow was added is not refused while the cache is current. `ensure` and `set` run `git fetch origin` first and read the same ref, so a lagging local `origin/main` cannot make `ensure` answer "current" while `ci-state.mjs` refuses.
5. **Runs are bound by workflow file.** For each selected file, `ci-state.mjs` lists the runs of that file and applies its four-way binding with that file's own expected jobs; the verdict is green only when every file is. A selected file the PR's base commit lacks contributes no expected jobs, because whether CI exists is decided at the base, and the PR is judged on the selected files its base has. The payload and the ledger carry one entry per run.

## Alternatives rejected

- **A `--workflow <name>` argument on every call.** Every caller would carry it, and a caller that forgets it reads `ci-unreadable`; this is the failure the ticket reports.
- **Deriving the selection from `on:` triggers, rulesets or required checks.** A trigger does not say whether the file gates a branch, a ruleset names check contexts and not files, and either would make the fleet guess a fact the maintainer owns.
- **A selection that may record "no workflow gates PRs".** It would make `no-ci` mean two things. `--declare-no-ci` already carries that claim, caller-side, per call.

## Consequences

- Phase 0 gains a `ci-workflows` step straight after `labels`, pending with `NEED answer-ci-workflows` while the maintainer's answer is missing; `next-ticket` and `review-and-fix` run the same `ensure` beside their Label map step. Phase 0's `--workflow` and `--declare-no-ci` flags and preflight's `ci-workflow` row are removed.
- `ci-state.mjs`'s `--workflow` is removed and `--workflow-file` is repeatable. Its payload carries `selector` and `runs[]` in place of the singular run fields, and the ledger a `ci=` token per run, naming the workflow file and the event.
- Choosing the run per `event`, and the job shapes the expected-job derivation does not read (a job-level `name:`, matrix jobs, reusable-workflow jobs), stay with their own tickets.
