# Requirements: fleet-ctl setup and constraints

**Platform:** macOS, Linux, or Windows via WSL. Native Windows is not
supported ([ADR 0009](adr/0009-supported-platforms-are-macos-linux-wsl.md)). All scripts are POSIX `sh`.
**Evidence trail:** See [`docs/research/external-assumptions.md`](research/external-assumptions.md). 
**Legend:** **HARD** = fleet refuses or silently fails. **SOFT** = degrades or affects one path only.

---

## 1. Your machine

### 1.1 Binaries on `PATH` — HARD

| Binary | Floor | Check |
|---|---|---|
| `node` | `>=20.11.0` | `node -v` |
| `git` | `>= 2.40` | `git --version` |
| `gh` | `>= 2.94.0` | `gh --version` |
| `jq` | any | `jq --version` |
| `python3` | any 3.x | `python3 -c 'import json'` |
| `shasum` | any | `command -v shasum` |

Plus whatever your Recipe runs (§2.3): `mvn`, `go`, `cargo`, …

### 1.2 `gh` authentication — HARD
- Logged in with `repo` scope to the GitHub host that owns your repo.
- The login must be stored by `gh auth login` in gh's default config directory (`$XDG_CONFIG_HOME/gh`, else `~/.config/gh`; gh keeps the token there or in the system credential store), not supplied only through an environment variable: a token held only in `GH_TOKEN`, `GITHUB_TOKEN`, `GH_ENTERPRISE_TOKEN` or `GITHUB_ENTERPRISE_TOKEN` does not satisfy this, and neither does a login kept in a directory only `GH_CONFIG_DIR` names. The reason: phase 0 runs from an omp eval cell, and omp starts eval kernels with a reduced environment that keeps `HOME` and `XDG_CONFIG_HOME` but none of gh's variables.
- All members and the controller share this identity; no per-actor attribution.
- GitHub Enterprise: works. The checkout decides which repository and host every fleet script's `gh` call uses: an ambient `GH_HOST` or `GH_REPO` is dropped, and each `gh api` call is given the host `gh repo view` resolves for the checkout (`ci-state.mjs` as `--hostname`; `reap.sh` names origin's host instead). `gh` commands that members type themselves still follow `GH_HOST`, so do not start omp with `GH_HOST` naming another host.

Check: `env -u GH_TOKEN -u GITHUB_TOKEN -u GH_ENTERPRISE_TOKEN -u GITHUB_ENTERPRISE_TOKEN -u GH_CONFIG_DIR gh auth status` exits 0.

### 1.3 omp with fleet plugin — HARD
Install: `omp plugin install @feigi/fleet-ctl` per [README → Installation](../README.md#installation).
Check: `~/.omp/plugins/node_modules/@feigi/fleet-ctl/scripts/fleet-run --root` prints the plugin root or fails naming why.

If the shell cannot find that command at all, instead of it printing one of
those reasons, the package is not installed or its entry is a dangling link:
the Resolver lives inside the package, so without one there is nothing to run.
Run the Install line above.

**A run needs omp 19.8.7 or later**, the first release with
`task.capEffortAtParent`.

Settings ([ADR 0011](adr/0011-omp-tier-routes-through-roles.md), [ADR 0014](adr/0014-omp-is-the-only-harness.md), [ADR 0021](adr/0021-omp-native-install-route-replaces-the-marketplace.md), [ADR 0040](adr/0040-task-max-recursion-depth-at-least-2-is-a-phase-0-gate.md), [ADR 0042](adr/0042-task-cap-effort-at-parent-off-is-a-phase-0-gate.md)) — the install-time settings the fleet needs, each set once by the operator and never written by a run:
- `modelRoles.slow`, `.task`, `.smol`: set to real models
- `task.maxRecursionDepth`: 2 or more, or a negative value (omp's unlimited)
- `task.capEffortAtParent`: `false`; omp's default is `true`, which caps a subagent at its spawner's thinking level, so review specialists run at the review runner's. Set it one of these ways:
  - globally (`omp config set task.capEffortAtParent false`), which affects every omp session on the machine
  - for one omp process, by starting it with `PI_CONFIG_FILES` naming an overlay file. The gate sees this. It does not see an `omp --config` flag or an in-session `cfg://` write
  - in the project's `.omp/config.yml`, committed or git-excluded. Otherwise, adding it mid-run trips the main-checkout dirty hold
- `eval.envPassthrough.names`, on omp 19.4.3 or later, behind a proxy: include every proxy variable the shell sets, in upper and lower case — `HTTPS_PROXY`, `HTTP_PROXY`, `NO_PROXY`, `ALL_PROXY` — and `SSL_CERT_FILE` / `NODE_EXTRA_CA_CERTS` only if the proxy re-signs TLS. The reason: phase 0 runs from an omp eval cell, omp starts eval kernels with a reduced environment that drops the shell's proxy variables, so the `fast-forward` step's `git fetch origin` cannot connect when `origin` is an HTTPS URL, and the first gh call (the `labels` step) fails with `dial tcp … i/o timeout`.

Check: the tier check in README's Installation section covers `modelRoles`; phase 0's `recursion-depth` step reads `task.maxRecursionDepth` live and holds the run below 2, and its `effort-cap` step reads `task.capEffortAtParent` and holds the run unless it is `false`; behind a proxy, every name `env | cut -d= -f1 | grep -i '_proxy$'` prints appears in `omp config get eval.envPassthrough.names`

### 1.4 Disk layout — SOFT
- `<repo>/.worktrees/<issue>-<slug>/` — one worktree per claimed ticket
- `<repo>/.fleet/` — ledger, heartbeat, shortlist, board, instruments
- `.worktrees/` and `.fleet/` must be writable and git-ignored (§2.5)

---

## 2. Your repository

### 2.1 Hosted on GitHub — HARD
Admission gate: `gh issue list --search`. Merge gate: `gh pr view` + `gh run list`.

### 2.2 `origin` and `main` — HARD
Remote: `origin`. Integration branch: `main` (all rebases, cherry-picks, staleness probes target `origin/main`).
Check: `git remote get-url origin && git rev-parse --verify origin/main`

### 2.3 Installable and testable — HARD
**[ADR 0015](adr/0015-consumer-recipe-by-agent-reasoning-no-technology-table.md):** Any technology. Fleet derives your repo's Recipe (Install step, Check step and Test entrypoint) by agent reasoning, proves it in a throwaway worktree, caches under `.fleet/` ([Recipe](components/recipe.md)).

- **What the derivation reads:** your README, build files and CI workflow. The deriving agent keeps no table of technologies; nothing checks for a particular manifest or lockfile.
- **What the proof requires:** the Install step leaves the tree clean; the Check step runs green on `origin/main`, leaving the tree clean, and one deliberate mutation turns it red — `true`, when your CI has no non-test merge-gating check, needs no proof, and a non-test check red on `origin/main` is left out of the Check step and listed in `uncovered`; the Test entrypoint is shown to run real tests — the runner's own non-zero count, or a deliberate mutation of one test turning the run red. `RECIPE NOT PROVEN` writes no cache and halts the run.
- **The cache:** `.fleet/recipe.json` in the main checkout, carrying the `origin/main` commit it was derived at, the proof, the Check step and `uncovered`. Every claim reads its Install step and Test entrypoint from it and every review its Install step, Test entrypoint and `uncovered`; members run its Check step before pushing, the review does not. A missing or unproven cache, or one without a well-formed Check step, is a refusal naming the derivation step, never a guess.

Hard rules for any technology:
1. Repo is learnable (README or build file documents install + test).
2. Test runs non-vacuously (non-zero count, or deliberate failure turns it red). When no merge-gating CI step runs tests — no CI, or CI that runs only non-test steps — the Test entrypoint is your repository's own suite, as its README, build file or tracked runner documents it, service-free and proven the same way; a build or lint command never stands in for tests. With no test suite at all the derivation reports `RECIPE NOT PROVEN`, and the remedy is a service-free test command in the repository; so does a repository with no CI test step whose own suite needs a running service.
3. Install leaves tracked files unchanged (commit a frozen lockfile).
4. All three commands run in a fresh worktree. The Check step and the Test entrypoint need no running service, including one the command starts itself — a running service is anything a command needs that it does not start as its own child process: a Docker daemon (so any container, compose stack or testcontainers use), a database or other server installed on the host, a host daemon, secrets or credentials in the environment. A test that spawns its own server as a child process is fine, network reachability is not a service, and the Install step is exempt. A merge-gating step that needs one is listed in `uncovered` whether or not the service is up when the Recipe is derived; when CI's test steps all need one, the derivation reports `RECIPE NOT PROVEN`. The rule forces no re-derivation: delete a Recipe cache derived with a service up under the earlier rule by hand, once (`<main checkout>/.fleet/recipe.json`), and the next derivation follows this rule.
5. Binaries the Recipe runs must be on `PATH` on the fleet machine (§1.1 lists only fleet-plugin dependencies).

Check, once a run's phase 0 has derived the Recipe:
```sh
~/.omp/plugins/node_modules/@feigi/fleet-ctl/scripts/fleet-run derive-testcmd.sh . install && ~/.omp/plugins/node_modules/@feigi/fleet-ctl/scripts/fleet-run derive-testcmd.sh . test --at origin/main
```

### 2.4 Labels — HARD
The fleet reads and writes eight **Label roles**. Each role's default string is its own name, so a repository whose labels are exactly these needs nothing declared:

| Role (and default string) | Meaning |
|---|---|
| `ready-for-agent` | Shortlist source; only issues with this are considered |
| `in-progress` | Claimed; set by fleet, excluded from Shortlist |
| `ready-to-merge` | Merge-gate approval; set by reviewer once diff-check is green, deferrals are filed, one release label present; a human may add or remove it at any time (§3.4) |
| `needs-triage`, `needs-info`, `ready-for-human`, `wontfix` | Triage roles; excluded from Shortlist |
| `onhold` | Excluded from Shortlist |

These stay literal strings in every repository:

| Label | Role |
|---|---|
| `wayfinder:map`, `wayfinder:research`, `wayfinder:prototype`, `wayfinder:grilling`, `wayfinder:task` | Wayfinder children; excluded |
| `patch`, `minor`, `major` | Release labels (if your repo gates releases on them) |

A repository whose tracker spells a role differently declares it in the `Label in our tracker` column of the triage-label table in `docs/agents/triage-labels.md` (the file `/setup-matt-pocock-skills` writes; the fleet only reads it). A role that neither the table nor the tracker's live labels settles is asked once, with a suggestion where one exists — the default when nothing else fits, and never a string that has vanished from the tracker; the answer is kept as fleet state, not written into the repository. A confirmed label the tracker lacks is created, but only on that confirmation.

**Before the first run,** settle the roles nothing settles yet, so the run's phase 0 never stops on them. Run it from the repository's main checkout, once §2.5's `.gitignore` lines are in place: `set` writes `.fleet/labels.json`, and so does `ensure` when it derives the map, a commit made before `.fleet/` is ignored (for example `git add -A`) can include it, and ignoring it afterwards never untracks it.

First, see what the first run would ask:

```sh
~/.omp/plugins/node_modules/@feigi/fleet-ctl/scripts/fleet-run label-map.mjs ensure
```

Exit 0 prints the map: every role is settled and there is nothing more to do. Exit 3 prints, as JSON, the question the first run would ask. Its `uncertain` list holds each role nothing settled, with its `suggestion` and its `candidates` (live labels close to the role's name).

Then add a row naming the role's label in the triage-label table for every role whose `candidates` is not empty — `onhold` listing `candidates: ["on-hold"]` needs a row naming `on-hold` or the label you mean — and for every role the tracker calls by another word; `ensure` cannot see that case, its `candidates` stays empty. `set --accept-suggestions` alone takes a suggestion without showing the variant beside it, so a role with candidates is settled by a row, never by the flag. A repository without `docs/agents/triage-labels.md` (only `/setup-matt-pocock-skills` writes it) needs only this much: the parser reads the first table whose second header cell is exactly `Label in our tracker`, with a separator row under the header and each row's first cell the role.

```
| Role | Label in our tracker |
|---|---|
| onhold | paused |
```

Last, take each remaining suggestion. This creates the labels the tracker lacks (with gh's default, random colour) and prints the map. Running it is your confirmation that those labels may be created, and `ensure` then exits 0:

```sh
~/.omp/plugins/node_modules/@feigi/fleet-ctl/scripts/fleet-run label-map.mjs set --create --accept-suggestions
```

The Label map derivation step (`label-map.mjs ensure`, see [Label map](components/label-map.md)) replaces a hand-run check loop. It checks every mapped string against the tracker's live label list, so a label renamed or deleted since the last run is caught before the pre-flight and before any dispatch. The run-team controller's phase 0 runs it, and the solo entry points, `/next-ticket` and `/review-and-fix`, run it first too. `/fleet-ctl:setup` is optional: it runs this step beside the Recipe and CI selector derivations and asks both questions in one sitting, before any fleet work.

Every script that reads or writes a label resolves its role through the map's reader — `stranded.mjs`, the tick and `dispositions-check.mjs` among them — so a different string declared in the table is the one their label queries use.

### 2.5 `.gitignore` — HARD
```
.worktrees/
.fleet/
```
Fleet scripts don't write `.gitignore`; verify with `git check-ignore .worktrees/ .fleet/`. `.fleet/` state lives in main checkout (git common dir), never in a worktree.

### 2.6 GitHub repository settings — HARD

| Setting | Value | Why |
|---|---|---|
| Allow merge commits | on | `gh pr merge --merge` is the only merge method |
| Allow squash / rebase merging | off | Ruleset disables them; maintainer squash breaks audit |
| Sub-issues and issue dependencies | enabled | `blockedBy` is read; ≤50 blockers per issue (GitHub's cap) |

Branch protection: repository ruleset on `main` ([ADR 0007](adr/0007-main-ruleset-is-the-merge-gate.md)), modelled on [`.github/rulesets/main.json`](../.github/rulesets/main.json):
- `required_status_checks` by job name; `strict_required_status_checks_policy: true`
- `pull_request`: `allowed_merge_methods: ["merge"]`, `required_approving_review_count: 0`
- `bypass_actors: []`
- `integration_id: 15368` (GitHub Actions)

### 2.7 CI shape — HARD if present, SOFT if none
- One or more workflow files under `.github/workflows/` gate pull requests, under any names. Which ones is the **CI selector** (`.fleet/ci-workflows.json`, fleet state beside the Recipe cache and the Label map, ADR 0041), written by `ci-workflows.mjs ensure`: a repository with exactly one workflow file needs no answer, and with several the maintainer is asked once, shown each file's `name:`, `on:` block and job keys. Nothing is inferred from triggers. Phase 0 runs it next to the Label map step; override per call with `--workflow-file <path>` (repeatable)
- Each selected file produces a run whose `headSha` = PR head (`pull_request`, or `push` for a file whose `pull_request` trigger skips the base branch)
- Every job keyed at two-space indent as a plain `key:`, its properties at four. A job-level `name:` is read when it is a plain single-line or simply quoted literal; an expression, block scalar, flow value, anchor, alias, tag, empty value or a value continued on a deeper line is refused (exit 2), as is a `name:` set twice, a duplicate reported name within one file, and a job whose first line is not at four spaces
- No `strategy:` (matrix) or `uses:` (reusable workflow) jobs in these workflows: their runs report as `key (a, b)` or `caller / callee-job`, so `ci-state.mjs` refuses them (exit 2)
- Full cycle: ~5–6 minutes (wait budgets: 900–1000 s per watch, 15-minute merge-bot grace)
- A pipeline slower than ~20 min reads as stuck and is reported, not merged
- **No CI:** `no-ci` means no workflow file at the PR's base commit or at the base tip; it exits 1 unless the caller passes `--declare-no-ci`, and the merge bot then gates on reviewer's suite run
- Workflow files at both the PR's base commit and the base tip with no selection are **not** no-CI — it is exit 2 naming `ci-workflows.mjs ensure`, never pass; so, with files at both, is a selection whose candidates differ from the files at the base tip: run `ensure` again after a workflow is added, or removed with another remaining
- A PR whose base commit holds workflow files but none of the selected ones — each added, renamed or replaced on the base branch since — is exit 2 too, and `ensure` cannot clear it: the PR needs a rebase onto its base branch and a push

Check:
```sh
ls .github/workflows/*.y*ml
awk '/^jobs:/{j=1;next} j&&/^[A-Za-z]/{exit} j&&/^    (strategy|uses):/{print "matrix or reusable-workflow job"}' .github/workflows/*.y*ml
```

---

## 3. Your process

### 3.1 Tickets — HARD
Admitted: open, labelled `ready-for-agent`, no excluded labels (§2.4), unassigned, no open blocker, not already worked.

- **Body is the spec.** A `## Agent Brief` comment outranks the body (see [`agents/issue-tracker.md`](agents/issue-tracker.md)).
- **Blocking:** use GitHub's native *blocked by* dependency, or body line `Blocked by: #12` / `depends on #5`.
- **`## Out of scope`:** record what you deliberately left.
- **One PR per ticket.** Multi-story specs (detected by `## User Stories` heading) are dropped; split first. (`## Acceptance Criteria` alone is not detected as multi-story.)
- **`Part of #<map>` and sub-issue parent/child relations are hierarchy, not blocking.**
- **Sizing & tier** not on issue; member writes into PR body; tier from agent definition ([ADR 0005](adr/0005-tier-declared-per-harness-verified-at-dispatch.md)).
- **Filing label:** every issue the plugin files is `needs-triage`; only triage sets `ready-for-agent` ([ADR 0032](adr/0032-every-issue-files-needs-triage.md)). A finding gets its own open issue only once worth a claim ([ADR 0002](adr/0002-filing-second-bar-worth-a-claim.md)).
- **Triage is a human job:** the fleet never promotes `needs-triage` → `ready-for-agent`.

### 3.2 Claims and branches — HARD
- Fleet marks claim: `in-progress` + assignee + worktree `.worktrees/<issue>-<slug>` on branch `<type>/<issue>-<slug>`.
- Ticket with open PR saying `Closes #N` is treated as worked; name the issue in PR body.
- Don't create branches under `.worktrees/` or delete fleet worktrees mid-run.

### 3.3 PRs — HARD
- Exactly one `Closes #N` per PR (other references: `Refs #N`).
- Head branch pushed to `origin` (fork PRs use `refs/pull/<n>/head`).
- Release-label check: exactly one of `patch` / `minor` / `major` if enabled; zero or more than one halts the finisher before the label, naming what was found.
- `release-label.yml` (if copied) auto-applies `patch` to bot PRs.
- Members write PR bodies; humans may comment or request changes. `CHANGES_REQUESTED` blocks merge bot until re-reviewed.

### 3.4 `ready-to-merge` — HARD
- Applied by reviewer (finisher or `review-and-fix` runner) once diff-check is green, deferrals are filed, exactly one release label present; never by implementer on own work.
- `required_approving_review_count: 0` means this label *is* the approval.
- Binds to the head's net change at application time, not to one SHA ([ADR 0024](adr/0024-ready-to-merge-binds-to-the-net-change.md)): a proven rebase-carry — a moved head whose net change against `main` is byte-identical to the labelled head's — keeps the label, and the bot reports `rebase-carry-#<pr>` with both SHAs. Any other push after (a review fix, a conflict resolution, an edited commit) makes bot halt with `head-moved-after-label-#<pr>`; the bot leaves the label in place, its report's settle takes it off, and a fresh finisher binds a label to the new head.
- The labeller records the head it audited immediately before the label, as a PR comment whose whole body is `ready-to-merge-head: <sha>`; the newest record is the labelled head the bot carries from. A label with no record carries nothing: any push after it makes the bot halt with `head-moved-after-label-#<pr>`.
- A red PR with the label sits until the 15-minute grace ends and is reported, not merged.
- Removing the label is the safe abort; bot re-reads labels immediately before `gh pr merge`.

### 3.5 Running it — SOFT
- One controller per repo at a time (`.fleet/` has no locking).
- Run ends on your decision, budget, or context exhaustion—never because Shortlist is empty.
- Sit near the terminal first run: controller is turn-based ([ADR 0008](adr/0008-a-turn-based-fleet-holds-its-own-turn.md)).
- Rate limits: `gh` calls + one `ci-state` read per in-flight PR; merge bot polls every 60 s. `rate-limited` verdicts count as unknown, never green.

---

## 4. Pre-flight checklist

run-team runs these checks itself at the start of phase 0:
`~/.omp/plugins/node_modules/@feigi/fleet-ctl/scripts/fleet-run preflight.mjs`. Each check prints one line naming it,
`ok <name>`, `WARN <name>: <why>` or `FAIL <name>: <why>`, and every check runs,
so one pass names every failure.

| Check | Probe (run from the main checkout) | Passes when |
|---|---|---|
| `binary:node`, `binary:git`, `binary:gh`, `binary:jq`, `binary:python3`, `binary:shasum` | `node -v`, `<binary> --version` (§1.1) | exit 0 |
| `gh-auth` | `gh auth status` (§1.2) | exit 0 |
| `origin-remote` | `git remote get-url origin` (§2.2) | exit 0 |
| `origin-main` | `git rev-parse --verify -q origin/main` (§2.2) | exit 0 |
| `worktrees-ignored` | `git check-ignore -q .worktrees/probe` (§2.5) | exit 0 |
| `fleet-ignored` | `git check-ignore -q .fleet/probe` (§2.5) | exit 0 |
| `allow-merge-commit` | `gh api "repos/{owner}/{repo}" --jq '.allow_merge_commit'` (§2.6) | prints `true` |
| `ruleset` | `gh api "repos/{owner}/{repo}/rulesets" --jq '.[].name'` (§2.6) | prints a ruleset name |

Exit 0: passed, warnings included. Exit 1: a check failed; the last line is
`PREFLIGHT FAILED: <names>`, and the run stops before the shortlist. Exit 2:
the script could not run (an argument given, no repository), or every check
passed and `.fleet/preflight.json` could not be written, the check lines
printed first.

A pass writes `.fleet/preflight.json`, keyed to a hash of the check set. A
later run with the same check set prints `PREFLIGHT SKIPPED` and makes no `gh`
call; a check added or changed runs the whole set again. Delete the file to
make the next run check again.

Then: `/skill:run-team 1 1` with one `ready-for-agent` ticket, watch a full cycle.

---

## See also
- Cost & tier: [ADR 0005](adr/0005-tier-declared-per-harness-verified-at-dispatch.md), [ADR 0011](adr/0011-omp-tier-routes-through-roles.md)
- Wayfinder: [`agents/issue-tracker.md`](agents/issue-tracker.md)
- Why each requirement exists: [`docs/research/external-assumptions.md`](research/external-assumptions.md) §9
