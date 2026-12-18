# Every GitHub assumption in the fleet's ticket handling (issue #4692, map #4690)

Research, 2026-12-18. Question: where does the fleet's ticket handling assume a
reachable GitHub tracker, and — for a consumer whose tickets are local markdown
files with no GitHub issue behind them — does each place keep working, break, or
degrade, and in which way?

Method: a read of the code and prose at `origin/main` `8ca7174d`. Every cite is
`path:line` at that commit (see the cite note in
[`external-assumptions.md`](external-assumptions.md): a cite is a dated record,
and drift is expected, not a defect). Nothing was run: every "local-markdown
verdict" below is read off the code, and where a verdict leans on a fact this repo
does not state, it is marked `[INFERENCE]`.

Scope: `plugin/scripts/ledger.mjs` and `ledger-grammar.mjs` (every subcommand),
`candidates.mjs`, the `merge-bot-<n>` queue snapshot, the `Closes #<own-ticket>`
contract, every `gh` call in `plugin/skills/run-team/**`, `plugin/skills/next-ticket/**`,
`plugin/commands/review-and-fix.md` and the implementer brief, and the scripts those
call. Research only: no decision is taken here.

## The local tracker, as the map describes it

Tickets are files `.scratch/<feature-slug>/issues/<NN>-<slug>.md`, each with a
`Status:` line carrying the five triage roles verbatim (`needs-triage`,
`needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`); no GitHub issue
stands behind them (map #4690, Notes). Two variants matter, because the map leaves
open whether the code still lives on GitHub:

- **V1 — code on GitHub.** Branches, PRs, CI, release labels and the merge queue
  are still GitHub's; only tickets are local.
- **V2 — no GitHub at all.** No `origin` remote on GitHub, no `gh` auth, no PR.

A verdict that holds in both variants carries no variant tag. `[INFERENCE]`: `<NN>`
is unique only within one `<feature-slug>` (the path shape says so; the map does not).

## Break classes

- **identity** — a numeric GitHub id (`#<n>`, `impl-<N>`, `PR#<M>`, `[1-9][0-9]*`) is
  assumed. A local ticket named `<feature-slug>/<NN>` (or just `<NN>`) does not fit it,
  or fits it and means something else.
- **transport** — a `gh` call (or the `origin` remote) is needed to answer.
- **semantics** — the concept has no local counterpart: a GitHub closing link, a
  label other than the five roles, an issue's `CLOSED` state, a merge queue.

Verdict words: **ok** = satisfied unchanged; **breaks** = refuses, or answers
wrongly; **degrades** = keeps running on a weaker answer.

## 1. `ledger.mjs` subcommands

| # | Site | What it reads / writes | Local-markdown verdict | Class |
|---|---|---|---|---|
| L1 | `ledger.mjs:756-757` (`read`), `:509` (`load`) | Reads `.fleet/ledger.md`, prints the parsed sections as JSON. No lock, no `gh` (`:613` header comment: reads take no lock). | **ok** — but the payload is the id contract for every consumer in §8. | — |
| L2 | `ledger.mjs:758-844` (`row`); key at `:766-767` | Writes one `## Rows` line `#<ticket> <text>`. The id slot is gated only by "no leading dash" (`:501-503`); `#${ticket}` is not checked for digits. | **breaks, silently** — `row feat/01 …` is accepted and stored, then read by no one: `rowNums` gives `keyNum: null` (`ledger-grammar.mjs:240`), `compute-board.mjs:140` returns no row, `evict.mjs:152` no ticket. Where such a row also carries an `impl-<N>` token, `unsettledImplementer` does `Number(rowKey(row).slice(1))` → `NaN` (`ledger.mjs:3500`) and never matches, so a later `tier=`/`cell=` change is not refused (`cellChangeRefusal`, `:3515`). | identity |
| L3 | `ledger.mjs:3602` (`token`), `numberArg` `:3191-3197`, `prRowIndex` `:1908-1913` | Appends tokens (e.g. `tier=`) to the row for `<ticket\|pr>`; the key must be digits. | **breaks** — `token <feature>/<NN> tier=…` is refused as "not a ticket or PR number". | identity |
| L4 | `ledger.mjs:845-868` (`filed`), id gate `:854-860`, `recordFiled` `:2792-2800` | Appends `#<id> <subject>` to `## Filed`; dedupes by `Number()` of the `#(\S+)` token. The id is whatever `gh issue create` printed (prose: `finisher.md:209`, `instruments.md:80`, `review-and-fix.md:25`). | **breaks** — the id must be digits (`isDigits`, `:860`; the comment `:855-859` says why: `check`'s `subjectOf` strips only `^#\d+\s+`, `:1025`). Were the gate absent, `recordFiled`'s `Number()` match could not dedupe a non-numeric id either (`NaN !== NaN`, `:2793`). | identity |
| L5 | `ledger.mjs:869-884` (`ruled`) | Appends `#<pr> <decision>` to `## Ruled`; `compute-board.mjs:460` reads a `#<digits>`-led line as the ruling on PR `<digits>`. | **ok (V1)**: a PR number. **breaks (V2)**: nothing to rule on. No `gh`. | identity / semantics |
| L6 | `ledger.mjs:951-1561` (`check`): `gh issue list --search <≤3 terms> --state all --limit 6 --json number,title,state,url` at `:1324-1327`; id check `:1355`; repo probe `:1256,:1271`; `GH_REPO` scrub `:1240` | Ledger half: token-set match against `## Filed` (`:1025-1050`), local. Tracker half: GitHub search of the checkout's own repo. Any `gh` failure → `tracker.ok=false` → verdict `unverified`, **exit 0** (`:1429`, `:1508-1513`, `:1561`); only `tracker-hit` exits 3. | **degrades** — never fails. V2 (no remote / no `gh`): the answer is ledger-only and says `TRACKER NOT CHECKED` (`:1452`, prose `ledger.md:51`); the cross-run duplicate guard is gone. V1: `gh` answers about the *GitHub* tracker, not `.scratch/`, so a duplicate of an existing local ticket reads `clean`, and rows from the abandoned GitHub tracker read as hits. No local search exists. | transport + semantics |
| L7 | `ledger.mjs:898-922` (`drain`, `undrain`) | One `## Drain` marker. Local only. | **ok** | — |
| L8 | `ledger.mjs:923-930`, `runRotate` `:1640-1788`, `carryOf` `:1831-1884` | Moves the ledger, carries live rows/entries by running each row through `deriveRun` (`:1837`) and each `## Dispatched` entry through `parseToken` (`:1862-1869`). No `gh`, no `git` beyond the fleet dir. | **ok** — carries only what the grammar reads; a row `deriveRun` refuses, or an entry that is not a member token, is "skipped … not carried" and reported (`:1751`). Member names cannot be non-numeric (`dispatch` refuses them, L9), so no live token is lost for a local ticket. | — |
| L9 | `ledger.mjs:2371-2600` (`dispatch`): `refuseStrayInId` `:2376`; `keyNum` `:2397-2398`; ticket bound `:2437`; PR-row lookup `:2444`; member grammar `ledger-grammar.mjs:76` | `dispatch impl-<N>` / `fix-pr-<M>`: rewrites the row `#<N>`, appends `## Dispatched`, renders the brief (`:2556`), clears the prior report (`:2561`). No `gh` for these two families. | **breaks (identity)** — the member name embeds the number (`impl-<N>`, `MEMBER` = `^(impl\|fix-pr\|finisher-pr\|merge-bot)-([1-9][0-9]*)(-[a-z])?$`); `keyNum` must be digits and equal `member.number`. **ok** otherwise. | identity |
| L10 | `ledger.mjs:2521-2537` (`dispatch finisher-pr-<M>` gate) → `dispositionsRefusal` `:1958`, `rulingOf` `:2007`, `closingRefusals` `:2218`, `labelRefusal` `:2274` | Refuses unless: dispositions verdict ok; the PR has a ruling row (local `docs/metrics/tier-outcomes.tsv`, `:2011`); **the PR's `closingIssuesReferences` contain each own ticket** (`:2229`) and no other claim's ticket (`claimedElsewhere`, `:2184`); the PR carries no `ready-to-merge` and exactly one release label. Reads: `gh pr view <M> --json closingIssuesReferences,url,headRefName` (`prViewClosing`, `:2105`), `gh issue view <n> --json title,labels` per closed issue (`issueRead`, `:2143`), `gh pr view <M> --json commits` (`:2118`, cap `closing-refs.mjs:86`), `gh pr view <M> --json labels` (`:2174`), `gh label list` (`:2175`, `release-labels.mjs:11-16`). | **breaks** — see §4 and §5. V1: label/commit/dispositions checks are PR-side and keep working; the own-ticket check (`:2229`) can never pass for a local ticket, so no finisher is ever dispatched. V2: every read fails (`could not look`, exit 2). | identity + transport + semantics |
| L11 | `ledger.mjs:2329-2358` (`queueSnapshot`), `:721`, `:2580`, `:3147-3161` | `dispatch merge-bot` records `queued=<pr>,…` — see §3. | see §3 | transport / semantics |
| L12 | `ledger.mjs:2669-2701` (`settle <member> <outcome>`), `settleMember` `:2702-2790`; `PR#M` pattern `ledger-grammar.mjs:66` | Local. Rewrites the live token; folds a PR's own `#<M>` row into its ticket's row (`:2764-2781`, comment `:2766-2776`). | **ok** for `bailed`/`blocked`/`killed`/`released`/`tier-mismatch`. The fold assumes the ticket row and the PR row are keyed in one number space (`ledger-grammar.mjs:236-237`: "Ticket and PR numbers share GitHub's one number space, so a ticket's key never names an open PR") — false for a local ticket next to a GitHub PR (§9 H1). Bare `settle … PR#M` prints `settled without --from-report — the member's claim was not checked` (`:2690`). | identity / semantics |
| L13 | `ledger.mjs:2913-3188` (`settle <member> --from-report`), `mismatch` → `process.exit(3)` `:2904-2911` | Reads the member's report file (local), then **checks it against GitHub and git before writing**, under no lock (`:718`, lock at `:3170`). Per family, rows L13a-d. | see below | — |
| L13a | impl `PR#M`: `:3010-3041` | Claim branch is `implementer/<N>-impl-<N>` (`:3015`); `gh pr view <M> --json state,closingIssuesReferences,url,headRefName` (`:3017`); checks `PR #M reads OPEN` (`:3018`), **`PR #M closes #N`** (`:3019`), no other claim's ticket closed (`:3026-3028`, `issueLabels` = `gh issue view <n> --json labels`, `:2178`), commit-borne closes (`:3033-3037`), head branch is the claim branch (`:3040`); then `verify-sha.sh` (git fetch of `origin`, `:3045`) and `recipeGate` (`:2983-3001`, `git` + `derive-testcmd.sh` + the member's check record, all local/git). | **breaks** — a failed check is exit 3 (`mismatch`, `:3165`); an unreadable one is exit 2. V1: PR is OPEN and the head matches, but `closingIssuesReferences` never names a local ticket, so `:3019` fails → exit 3, every time. V2: `gh pr view` cannot answer → exit 2. `verify-sha.sh`/`recipeGate` are fine given a remote. | identity + transport + semantics |
| L13b | impl `bailed` / `blocked`: `:3047-3052` | No check beyond `bailCause !== null`. | **ok** — the only impl outcomes a local ticket can settle today. | — |
| L13c | fix-pr `:3054-3123`; finisher-pr `:3125-3138`; merge-bot `:3139-3167` | `gh pr view <M> --json headRefName` (`:3064`), `git ls-remote origin` (`:2958`), `gh pr view --json labels` + Label-map `ready-to-merge` (`:3128-3131`), `gh pr view --json state` for each merged PR (`:3141`), `queued=` judged against `gh pr view --json state,labels` (`:3147-3161`). | **ok in V1** (PR-side). **breaks in V2** (no PR to read; exit 2). | transport / semantics (V2) |
| L13d | post-settle: `:3174-3178`, `ruledLines` | Each report `unrecorded[].issue` goes to `recordFiled(String(issue), …)`; `fix-pr` `refuted` reversals and merge-bot `refused` go to `## Ruled`. | **breaks** — `unrecorded[].issue` is an integer by schema (`report-schema.mjs:107,121,148,165`), and `recordFiled` needs digits (L4). | identity |
| L14 | `ledger.mjs:3273-3372` (`review <pr>`); `numberArg` `:3277`; `reviewResultToken` `:3212-3247` | PR-bound: writes `review=`/`reviewed=` tokens on the PR's row from a local result file under `<scratch>/pr<N>/run-XXXXXXXX/`. No `gh`. | **ok in V1** (PR numbers are GitHub's). V2: no PR → nothing to review. | semantics (V2) |
| L15 | `ledger.mjs:3374-3450` (`dispositions`) → `dispositions-check.mjs` `judgeMember`; key check `ledger.mjs:3433`; `issueReader` `dispositions-check.mjs:776-801` | Judges the fix-applier's disposition record against the review and the diff (git, local) and **reads each deferral's filing with `gh issue view <n> --json labels,state,title`** (`dispositions-check.mjs:781-785`), run from `repo`. A `gh` that fails makes the verdict `unchecked`, which blocks the finisher (`ledger.mjs:1971-1975`). | **breaks** — a deferral filed as a local file has no integer `issue` (`report-schema.mjs:146`), and `gh` cannot read it. | identity + transport |
| L16 | `ledger.mjs:613-618` (lock note), `ledger.md:32-37` | `check` → `gh issue create` → `filed` is three commands, each taking the lock alone, so two filers can both read `clean`; "accepted … no claim/reserve step exists to close it". | **semantics change, not a break** (the note itself, not the map's wording of it — the map says the gap sits outside the lock "precisely because GitHub allocates the id"): locally the filer creates the file and picks `<NN>` itself, so id allocation (two filers choosing one `<NN>`) is a hazard GitHub's server-side allocation never had, and the accepted duplicate window (`ledger.md:36-37`) stays. | semantics |

## 2. `candidates.mjs`

| # | Site | What it reads / writes | Local-markdown verdict | Class |
|---|---|---|---|---|
| C1 | `candidates.mjs:430-470` (`query`), `gh issue list --state open --limit <500> --search <…> --json number,title,labels,body,blockedBy --jq <JQ>` at `:456-469` | The whole candidate set: open GitHub issues, server-side filtered by label, reduced in `gh`'s own jq to `{n,t,l,d,dh,spec}`. | **breaks** — no `.scratch/` file is ever seen; V2 has no `gh` to call (`gh issue list failed`, exit 2, `:490`). | transport |
| C2 | `candidates.mjs:127-152`, `label-map.mjs:111-120` (`LABEL_ROLES`), `:235-250` (`readLabelMap`) | `--require-label <role>` resolves a *role* through the Label map (`readLabelMap`); a missing map is exit 2 naming `label-map.mjs ensure`. | **ok** as a role lookup. But `ensure`/`set --create` need `gh label list` / `gh label create` (`label-map.mjs:348-366`, `:722-740`), so the map cannot be derived locally; and 3 of the 8 roles — `in-progress`, `onhold`, `ready-to-merge` — are not in the tracker doc's `Status:` vocabulary (map #4690 Notes). | transport + semantics |
| C3 | `candidates.mjs:156` (`EXCLUDED_ROLES`), `:456-457` | `-label:"<string>"` for `in-progress`, `onhold`, `wontfix`, `needs-triage`, `needs-info`, ANDed with `label:"<ready-for-agent>"`. | **breaks (semantics)** for `in-progress` (the claim marker — a local ticket's claim has no `Status:` value; map Notes list only the five roles) and `onhold`; `wontfix`/`needs-triage`/`needs-info`/`ready-for-agent` map 1:1 onto `Status:` values. | semantics |
| C4 | `candidates.mjs:173-174` (`WAYFINDER_EXCLUDE`) | Five `-label:wayfinder:{map,research,prototype,grilling,task}` clauses; not Label roles, so never mapped. | **breaks (semantics)** — wayfinder tickets would be candidates unless a local equivalent exists. | semantics |
| C5 | `candidates.mjs:386-427` (`JQ`: `depnums`, `armed`, `depmiss`, `blockers`) | Dependencies `d` = `#<digits>` refs under `## Blocked by`-style headings or after `blocked by`/`depends on`/`requires`/`after`, **unioned with GitHub's native `blockedBy` edges** (`:419-424`, field needs gh ≥ 2.94.0). | text half: **ok** for body text but numeric-only — `scan("#[0-9]+")` / `tonumber` (`:406-415`); a `<feature>/<NN>` or file-path blocker is not read (identity). Native edges: no local counterpart (semantics). The header comment (`:220`) already names "to-tickets' local-file `**Blocked by:** #N`" as a form it reads. | identity + semantics |
| C6 | `candidates.mjs:515` (row shape `typeof r.n !== "number"`), `:670` (`rows.sort((a, b) => a.n - b.n)`), `shortlist.mjs:339` (`{n, t}`) | Row identity is a JSON number; FIFO is "issue number is monotonic in creation order" (`:660-669`). | **breaks (identity)** — no number, and no global creation order across feature slugs. | identity |
| C7 | `candidates.mjs:538-546` (`refuseIfCapped`), `:629`, `:651`; `--limit` `:71-72` | `rows.length === limit` ⇒ exit 2 "capped": gh stops at `--limit` with exit 0 and no total. | **ok / moot** — a directory scan has no cap; the rule exists only because of the `gh` window. Whatever replaces C1 keeps or drops the rule; nothing local needs it. | transport |
| C8 | `candidates.mjs:548-640` (`dropSpecs`, `spec` = `^#{2,6} User Stories$`), exit 3 `:725` | Drops to-spec specs by body shape. | **ok** — pure body-text predicate, provided a body is read. | — |
| C9 | `candidates.mjs:19-35` header, exit contract `:725` | 0 survivors / 1 no rows / 2 query broke / 3 all specs. | **ok** as a contract; callers (`shortlist.mjs`, run-team phase 0, `next-ticket` step 1) read these exits. | — |

## 3. The `merge-bot-<n>` queue snapshot

| # | Site | What it reads / writes | Local-markdown verdict | Class |
|---|---|---|---|---|
| Q1 | `ledger-grammar.mjs:961-964` (`nextMergeBot`), `ledger.mjs:2388,2392`, `sessionMemberNames` `ledger-grammar.mjs:983` | The next merge bot is `1 + max merge-bot-<n>` over `## Dispatched`, rows and `## Retired` — a **session counter**, no GitHub number at all. | **ok** | — |
| Q2 | `ledger.mjs:2329-2358` (`queueSnapshot`): `gh pr list --state open --label <ready-to-merge string> --limit 1000 --json number` (`:2335`); `:2353` numbers must be safe integers > 0; `:2354` an answer at the limit is refused | The open `ready-to-merge` PRs, computed **before** the lock (`:721`) and stored as `queued=<pr>,…`/`queued=none` on the `## Dispatched` entry (`:2580`; grammar `ledger-grammar.mjs:168`, `[1-9][0-9]*` list). | V1 **ok** — PRs and the `ready-to-merge` PR label stay GitHub's. V2 **breaks** — `gh` cannot answer, so `dispatch merge-bot` is refused with nothing written (`:2341-2345`), and there is no queue concept to snapshot. | transport (V2) / semantics (V2) |
| Q3 | `ledger.mjs:3147-3161` (`settle merge-bot-<n> --from-report`), `:3154` | Judges the report against `data.queued[member]` (`die` exit 2 when absent, `:3147-3152`) and reads `gh pr view <pr> --json state,labels` for every queued PR without a verdict. | as Q2. | transport (V2) |

## 4. The `Closes #<own-ticket>` contract

Where it is written, read and enforced. In every row, the local file cannot be the
target of a GitHub closing link.

| # | Site | What it does | Local-markdown verdict | Class |
|---|---|---|---|---|
| K1 | `plugin/agents/fleet-implementer-*.agent.md:246` (15 files), `plugin/skills/next-ticket/SKILL.md:120-123,193` | The implementer opens its PR with `Closes #N` in the body (exactly one closing keyword; `next-ticket` step 7), then `gh pr edit --add-label` as its own command. | **breaks (semantics)** — `#N` would name a GitHub issue that is not this ticket (§9 H1): GitHub *closes an unrelated issue `#N` at merge* if one exists. | semantics + identity |
| K2 | `closing-refs.mjs:19-40` (`ownClosingIssues`), `:64-80` (`commitClosingIssues`, `COMMIT_CLOSE` `#([0-9]+)`) | The one reading of a PR's `closingIssuesReferences` (own repository only, `Number.isInteger`) and of commit-message closing keywords. Everything below counts through it. | **breaks** — integers only; no local reference form. | identity |
| K3 | `ledger.mjs:3019` (`PR #M closes #N`) → `mismatch` `:2904-2911` → **exit 3**; `:3010-3040` for the other checks | `settle impl-<N> --from-report`: the report's PR must be OPEN, close `#N`, close no other claim's ticket, and be headed on `implementer/<N>-impl-<N>`. A false check is exit 3 (`:3165`), "the report's claim and the world disagree", nothing written. | V1 **breaks every time**: GitHub never lists a local ticket in `closingIssuesReferences`, so `:3019` is false unless the number coincides with a real issue (a wrong pass, H1). V2 **breaks** one step earlier (exit 2, `gh pr view` cannot answer). | identity + semantics |
| K4 | `ledger.mjs:2229` (`does not close #${n}, its own ticket — add "Closes #${n}"`), `:2225-2226` | Finisher dispatch gate: each own ticket — the settled `impl-<N>=PR#<M>` tickets plus the claim branch's `<N>` — must be a closing reference. | **breaks** (L10). | identity + semantics |
| K5 | `ticketless.mjs:82-90`, `ticketless.mjs:64` (`isTicketless`); `plugin/skills/run-team/references/finisher.md:123-124` | A PR is **Ticketless** when it closes no own-repository issue and no settled `impl-<N>=PR#<M>` token names it (ADR 0034, CONTEXT.md "Ticketless PR"). | **ok when a settled token names the PR** (the second half is ledger-local); otherwise every inherited PR reads Ticketless and merges unattended only on an Inert diff. | semantics |
| K6 | `fleet-tick.mjs:1116-1122` (In-flight count), `:1824,1847-1860` (`openPrs`) | "One term per open PR that closes an issue (GitHub's linked set; a PR closing nothing is never in flight)" — a settled implementer whose PR closes no GitHub issue stops being counted the moment it settles. | **breaks (semantics)** — the in-flight bound (ADR 0031) undercounts every local-ticket PR: `closing.has(m.number)` is never true, so a live implementer counts once, and its PR counts zero after settle. | semantics |
| K7 | `phase0.mjs:611-678` (`foldIn`), `tier-outcomes.mjs:489-512` (`closingIssueNumbers`), `merge-gate.mjs:282`, `drop-merged-label.sh:70-82` | Fold-in writes `PR#<n> · inherited (closes #…)` rows (`phase0.mjs:671`); `append` resolves a ticket from closing references; the merge gate and the label-drop read them. | **breaks** for local tickets: all read GitHub's linked set. | identity + semantics |
| K8 | `plugin/skills/run-team/references/finisher.md:123-124`, `docs/agents/issue-tracker.md` "When a skill says compose a PR body" | The prose side of K1-K4, including the one-keyword-per-reference rule. | prose to rewrite alongside the code. | semantics |

## 5. Labels, claim marker, release labels

| # | Site | What it does | Local-markdown verdict | Class |
|---|---|---|---|---|
| R1 | `label-map.mjs:111-120` (8 roles), `docs/agents/triage-labels.md`, `label-map.mjs:348-366,722-740` | The Label map names tracker strings for `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`, `in-progress`, `onhold`, `ready-to-merge`; `ensure` derives it from the triage table plus `gh label list`, `set --create` runs `gh label create`. | five roles map onto `Status:`; three do not (C2). `ensure` needs `gh`. | transport + semantics |
| R2 | `claim-ticket.sh:307` (`gh issue edit <N> --add-label <in-progress>`), `:99` numeric guard, `:10-15` branch/worktree names; `next-ticket/SKILL.md:95` | **Claim** = branch `implementer/<N>-impl-<N>` + worktree `.worktrees/<N>-impl-<N>` + the `in-progress` label on the issue (CONTEXT.md "Claim"). | branch and worktree are git-only and survive; the label half has no local home (a `Status:` value for it is not among the five). `<N>` must be digits (`:99`). | transport + identity + semantics |
| R3 | `release-ticket.sh:234` (digits), `:1314-1316` (`gh issue view <N> --json labels`), `:1544-1545` (`gh issue edit --remove-label`), `:1265` (`gh pr list --head <branch>`); `drop-merged-label.sh:49-192`; `plugin/skills/next-ticket/SKILL.md:106` | Release = worktree gone + branch deleted + label dropped; the label read is "fatal on failure" (`reaping.md:68`). | same split as R2; a failed `gh` blocks the release. | transport + semantics |
| R4 | `release-labels.mjs:1-25` (`RELEASE_LABELS = patch\|minor\|major`, `LABEL_LIST_ARGS`), `ledger.mjs:2274-2302` (`labelRefusal`), `finisher-label.mjs:224,231,299`, `next-ticket/SKILL.md:123`, implementer agents `:246-249` | A PR carries exactly one release label; a repo whose label list defines none is not gated; a Ticketless PR with none gets `patch`. | **ok in V1** — PR labels. **V2** nothing to label. Not a ticket concept, so not affected by where tickets live. | transport (V2) |
| R5 | `ledger.mjs:2305-2324` (`readyLabel`, `roleLabel`), `finisher-label.mjs`, `fleet-event.mjs:820` (`label-off`) | `ready-to-merge` is a PR label (merge authority, ADR 0007/0024/0035). | **ok in V1**; PR-side. | — |
| R6 | `fleet-event.mjs:506,543,551`, `pull.mjs:1081-1111` | Relabel / close / unlabel a **ticket**: `gh issue edit`, `gh issue close --comment`, `gh issue comment` (the Pull's `relabel` and `closed: fixed by <sha>` outcomes). | **breaks** — there is no GitHub ticket to relabel or close; a `Status:` write is the local analogue and nothing in the plugin writes it. | transport + semantics |

## 6. `gh` in run-team / next-ticket prose (the controller and members read these and run them)

| # | Site | `gh` call | Verdict | Class |
|---|---|---|---|---|
| P1 | `next-ticket/SKILL.md:24-25` | `label-map.mjs ensure` / `set --create` before the first query | needs `gh` (R1) | transport |
| P2 | `next-ticket/SKILL.md:45-48,69-73` | `candidates.mjs …`, `inflight.sh <N>`, `gh issue view <N> --json title,body,comments --jq …` (ticket text + `## Agent Brief` comment) | C1; `inflight.sh` numeric guard (`inflight.sh:153`) then `gh issue view` (`:220,269`) — "issue #N does not exist in this repository" is a hard die (`inflight.sh:281-290`); comments have no local analogue (the Agent Brief is a body section or a trailing section of the file) | transport + identity + semantics |
| P3 | `next-ticket/SKILL.md:95,106` | `gh issue edit <N> --add-label / --remove-label` (claim, abandon) | R2/R3 | transport + semantics |
| P4 | `next-ticket/SKILL.md:120-123,199` | `gh pr create … Closes #N`, `gh pr edit --add-label <patch\|minor\|major>` | K1, R4 | semantics |
| P5 | `run-team/references/pull.md:46` | `gh issue view <N> --json title,body,comments,labels,createdAt` written to `<scratch>/impl-<N>/issue.json` — the Pull's one full read (`pull.mjs:801`) | needs a local read; `createdAt` is an ordering datum (C6) | transport + identity |
| P6 | `run-team/references/pull.md:297,323-330`; `pull.mjs:1081-1111,1144-1145`; `fleet-tick.mjs:1968-1982`; `shortlist.mjs:221,231` | relabel `ready-for-human`, close a fixed ticket, and the Exclusion premises `behind-pr:#M` / `behind-issue:#M` read with `gh pr|issue view <M> --json state` (`isDigits(target)` for an issue premise) | premises are numeric; a local ticket as a premise has no `CLOSED` state to read | identity + transport + semantics |
| P7 | `run-team/SKILL.md:561`, `references/finisher.md:123-126` | `gh pr edit <M>` fixes a PR body for the closing-reference refusal; the finisher gate reads `gh pr view` | K4, R4 | semantics |
| P8 | `commands/review-and-fix.md:25`, `references/finisher.md:209`, `references/instruments.md:80` | `gh issue create --label "<needs-triage string>"` for each deferral / instrument defect, then `ledger.mjs filed <N> "<subject>"` (ADR 0032: every issue the plugin files is `needs-triage`) | the filing site itself is a `gh` call; the id is `gh`'s (L4, L16) | transport + identity |
| P9 | `run-team/SKILL.md:27,108-109,224,520,741,781,793`, `references/dispositions-escalation.md:7`, `references/reviewers.md:95`, `references/member-lifecycle.md:61,146`, `references/isolation.md:61,71`, `references/ci-watcher.md`, `references/ci-and-staleness.md`, `references/failure-handling.md:73` | `gh pr view / comment / edit / update-branch / merge`, `gh run view/list`, `gh api rate_limit` | PR/CI side only — **ok in V1, absent in V2** | semantics (V2) |
| P10 | `run-team/references/ledger.md:32,51,83,91` | `check` → `gh issue create` → `filed`; `queued=`; tracker query | L4, L6, Q2 | — |

## 7. Scripts those flows call

Only the `gh` / numeric-id surface is listed; PR/CI-only scripts are one line.

| # | Site | Reads / writes | Verdict | Class |
|---|---|---|---|---|
| S1 | `shortlist.mjs:339`, `:221,231`; `fleet-tick.mjs:1968-1982` (`liftedPremise`) | Builds `.fleet/shortlist.json` `{scanned, shortlist:[{n,t}], dropped}` from C1, then drops on blockers (`gh issue|pr view <d> --json state`), live Exclusions, and `inflight.sh <n>` | breaks (C1, K6, P2, P6) | transport + identity |
| S2 | `inflight.sh:153,220,269-310` | Three probes for ticket `<N>`. Probe 1 (a PR): `gh issue view <N> --json closedByPullRequestsReferences,url` (a hard die when GitHub has no such issue, `:281-290`) plus `gh pr list --state all --search <N>` with branch-segment match `(^\|[/-])N([-/]\|$)`. Probe 2: `git ls-remote`. Probe 3: local worktree/branch. | probe 1 breaks (needs a GitHub issue `<N>`, and in V1 answers about the wrong one, H1); probes 2-3 are branch-shaped and work if branches stay `implementer/<N>-impl-<N>` | transport + identity |
| S3 | `claim-ticket.sh:99,307`, `release-ticket.sh:234,1314,1544,1265`, `stranded.mjs:210` (`CLAIM_BRANCH = ^implementer\/([1-9][0-9]*)-(impl-\1(?:-[a-z])?)$`), `:115,136,251` | Claim / release / stranded-claim classification; `stranded` lists open in-progress issues and `gh pr list --head` | git half ok; label and issue-state halves break (R2/R3); `CLAIM_BRANCH` is numeric-only | identity + transport + semantics |
| S4 | `fleet-tick.mjs:2011` (`closedTickets`: `gh issue view <n> --json state`), `:2189` (`claimed()`: `gh issue list --label <in-progress> --json number --jq length`), `:1938` (`premiseState`), `:1812,1823` | The tick asks GitHub whether a ticket is CLOSED (lifts a tier-mismatch hold, uncounts a replacement), counts claimed tickets, reads open PRs and the login | unreadable = hold stands / count unknown (fail closed); never wrong, but the lifts never happen: `closedTickets` reads an **unrelated** GitHub issue `#<n>` (H1) | transport + identity |
| S5 | `phase0.mjs:611-678` (`foldIn`, `gh api user` at `:627`), `phase0.mjs:679-715` (`stranded`) | Owned-PR fold-in (ADR 0034), stranded claims | PR-side ok in V1 | semantics (V2) |
| S6 | `reclaim-scratch.mjs:188-196` (`PR_ENTRY`, `IMPL_ENTRY`, report entries), `:371-382` (`githubStates`), `:538,570,587-588` | Scratch reclaim (ADR 0029): `impl-<N>/` is removed when "issue #N is CLOSED" by `gh api graphql … issueOrPullRequest(number:N)` (`gh-aliased-read.mjs:61`) | **breaks, destructively** — a local ticket `<N>`'s scratch is judged by the unrelated GitHub `#N` (H1) | identity + transport |
| S7 | `board-gather.mjs:963-1002,1045`, `compute-board.mjs:140,460` | Cockpit POOL = `gh issue list --label <ready-for-agent> --json number,title,labels`; rows parsed `^#(\d+)` | the pool and ticket cards are empty / skipped | transport + identity |
| S8 | `dispositions-check.mjs:781`, `tier-outcomes.mjs:379,489-512,777`, `evict.mjs:152`, `fleet-event.mjs:1130` | deferral issue read, ruling rows keyed by ticket/PR, evict ticket = row key, PR-number args | numeric ids / `gh` | identity + transport |
| S9 | `preflight.mjs:58-68`, `closeout.mjs:490,574,689`, `ci-state.mjs:375-1050`, `merge-gate.mjs:282`, `finisher-label.mjs:192-299`, `labelled-head.mjs:120`, `delete-merged-branch.sh`, `drop-merged-label.sh`, `reap.sh:872`, `pr-cost.mjs:73`, `diff-stats.mjs:240`, `review-core.mjs:1322-1399` | `gh --version`, `gh auth status`, the `origin` remote, `origin/main`, merge-commit/ruleset reads; the close-out PR; CI binding; labelling; reaping; PR cost/diff/review snapshot | PR/CI/repo-host side. **ok in V1; absent in V2** — and in V2 `preflight` fails first (`binary:gh`, `gh-auth`, `origin-remote`, `origin-main`, `ruleset`) so phase 0 never starts | transport / semantics (V2) |

## 8. Where a numeric ticket/PR id is parsed (the identity ledger)

This is the list a ticket-id-format decision has to touch. `[1-9][0-9]*` unless noted.

| Site | Pattern / test | Assumes |
|---|---|---|
| `ledger-grammar.mjs:76` | `^(impl\|fix-pr\|finisher-pr\|merge-bot)-([1-9][0-9]*)(-[a-z])?$` | member name = family + number + retry letter; `parseMember().number` is a JS number, compared with `===` and `Number()` everywhere |
| `ledger-grammar.mjs:66` | `^PR#[1-9][0-9]*$` | settled outcome `PR#M` |
| `ledger-grammar.mjs:168` | `queued=(none\|[1-9][0-9]*(,[1-9][0-9]*)*)` | `queued=` is a list of PR numbers |
| `ledger-grammar.mjs:206,217` | `\bPR\s*#(\d+)\b` | a row's PR is a number |
| `ledger-grammar.mjs:238-242` | `/^#[0-9]+$/` → `keyNum`; `pr: rowPr(text) ?? keyNum` | a row key is `#<digits>`; the key is both a ticket's row and, as fallback, a PR's (`:236-237`) |
| `ledger-grammar.mjs:882-883` | `^#[0-9]+[ \t]+excluded…`, `behind-(pr\|issue):#?([^\s,;]+)` | Exclusion row key numeric; a premise target may be a branch name for `pr`, digits for `issue` (`fleet-tick.mjs:1975`, `pull.mjs:1144`, `shortlist.mjs:221`) |
| `ledger.mjs:767,854-860,880-882,1025,2397-2398,2437,2444,2764,2793,3191-3197,3433,3500` | row key `#${ticket}`; `isDigits(id)`; `subjectOf` `^#\d+\s+`; `keyNum` digits; `Number(keyNum) === member.number`; `Number(outcome.slice(3))`; `Number(row.match(/^#(\S+)/)[1]) === Number(id)`; `numberArg`; `^#[0-9]+$`; `Number(rowKey.slice(1))` | see L2-L15 |
| `ledger.mjs:1355` | `typeof h.number !== "number"` | the tracker search returns numbers |
| `closing-refs.mjs:19-40,64` | `Number.isInteger(ref.number)`; `#([0-9]+)` | closing references and commit keywords |
| `report-schema.mjs:107,121,129,146-148,164-165` | `{type: integer, minimum: 1}` for `issue`, `pr`, `by` | `deferred[].issue`, `filed[].issue`, `unrecorded[].issue`, `pr` are integers |
| `stranded.mjs:210` | `^implementer\/([1-9][0-9]*)-(impl-\1(?:-[a-z])?)$` | claim branch embeds the number twice |
| `claim-ticket.sh:99`, `inflight.sh:153`, `release-ticket.sh:234` | `''\|*[!0-9]*\|0?*` | the ticket argument is digits, no leading zero |
| `pull.mjs:986,1325` | ``implementer/${ticket}-${pair}``, `isDigits(ticket)` | Pull names its claim from a number |
| `candidates.mjs:406-415,515,670` | `scan("#[0-9]+") \| tonumber`; `typeof r.n !== "number"`; `a.n - b.n` | dependencies are `#N`; row id is a number; FIFO is by number |
| `compute-board.mjs:140,460`, `evict.mjs:152`, `tier-outcomes.mjs:379`, `reclaim-scratch.mjs:188-196`, `fleet-event.mjs:1130`, `phase0.mjs:658-660` | `^#(\d+)\b`, `^#(\d+)\s+(.*)$`, `^#[1-9][0-9]*$`, `^#[0-9]+$`, `^pr([1-9][0-9]*)$`, `^impl-([1-9][0-9]*)$`, `isDigits` | cockpit cards, eviction, tier-outcomes rows, scratch dir names, event args, fold-in naming |
| `.fleet/` file and scratch names | `impl-<N>/`, `pr<N>/`, `<member>.json`, `<member>.check.json` | the member name is a path component, so `<feature-slug>/<NN>` as a name would also have to survive being a directory name |

## 9. Cross-cutting hazards

- **H1 — id collision with the repository's real GitHub number space (V1).** A local
  ticket `07` and GitHub issue/PR `#7` are different things; the plugin reads them
  as one. `inflight.sh:220` resolves `gh issue view 7` to the unrelated issue (or
  dies "does not exist", `:271`); `fleet-tick.mjs:2011` reads that issue's state to
  lift holds; `reclaim-scratch.mjs:587-588` removes `impl-7/` scratch when GitHub
  `#7` is CLOSED; `pull.mjs:1081` and `fleet-event.mjs:543` would `gh issue close 7`;
  and a `Closes #7` in a PR body (K1) closes whatever GitHub `#7` is at merge. K3's
  `closes #N` can then **pass for the wrong reason**. Every `gh`-read of a local id
  must be treated as a different-object read, not a missing one.
- **H2 — silent loss on a non-numeric key.** `row` accepts it (L2); the readers
  return `null`/`NaN` and carry on (`ledger-grammar.mjs:240`, `compute-board.mjs:140`,
  `evict.mjs:152`, and `ledger.mjs:3500` for a row that also holds an `impl-<N>` token),
  so the cockpit card and the cell-binding refusal (`cellChangeRefusal`) vanish without
  a refusal.
- **H3 — one row-key space for tickets and PRs.** `#<n>` keys the ticket row, and is
  also the fallback key of a PR's row (`ledger.mjs:1908-1913` `prRowIndex`,
  `ledger-grammar.mjs:236-242`). Local ticket 12 and GitHub PR 12 share one key.
- **H4 — id allocation moves from the server to the filer** (L16): the
  `check`→create→`filed` window stays, and a second race (two filers, one `<NN>`)
  appears.
- **H5 — `check` fails soft** (L6): the duplicate guard degrades to ledger-only with
  exit 0, so the first symptom of a missing local search is more duplicates, not a
  refusal.
- **H6 — ordering.** FIFO by `n` (C6) and `createdAt` (P5) assume a single
  creation-ordered number space.

## 10. What a local tracker already satisfies

`read`, `drain`/`undrain`, `rotate` (for numeric ids), the lock, bare `settle` for
`bailed`/`blocked`/`killed`/`released`/`tier-mismatch`, `--from-report` for impl
`bailed`/`blocked` (`:3047-3052`), the Check-step/`recipeGate` checks, brief
rendering, tier routing, the Exclusion grammar's text half, `dropSpecs`, the ledger
half of `check`, and the member/claim naming — when the id is a number. In V1 also
all PR-, CI-, label-on-PR- and merge-queue-side code. Where the id is not a number,
only the first three survive.

## 11. Constraints from the decision records

- ADR 0003 / 0014 / 0021 (and CONTEXT.md "Resolver") govern how a change *ships*:
  omp is the only harness, the Resolver `scripts/fleet-run` is the single door
  between prose and code, and the native package route installs it. They say nothing
  about which tracker is read; any new script is reached through the Resolver and the
  Install root.
- ADR 0032: every issue the plugin files is `needs-triage`, at two filing sites
  (`review-and-fix.md` step 5, the run-team finisher's duty 2). ADR 0035: label
  strings are Label-map roles, never typed; `ready-to-merge-head: <sha>` is a PR
  comment the fleet parses. ADR 0034: PR ownership is by `gh api user` login
  (`owned-pr.mjs:12`). ADR 0029: scratch is reclaimed on GitHub terminal state (S6).
  ADR 0031: the in-flight bound is counted off GitHub's closing set (K6).
- `docs/agents/incident-policy.md`: a reliability gap closes with a mechanism. H2/H5
  are gaps of that shape (a guard that disappears without a refusal).

## 12. Not covered

Row-level census of `plugin/skills/run-team/references/*` beyond the `gh`/numeric
sites above; `board-server.mjs`/`fleet-state.mjs` (read the ledger only through
`ledger.mjs read`); `docs/metrics/*.tsv` column definitions (ticket and PR columns
are numeric by construction of `tier-outcomes.mjs`/`member-outcomes.mjs`); the
`mattpocock` skills (out of scope per the map). The broader, older census is
[`external-assumptions.md`](external-assumptions.md) (2026-09-28, 485 rows).
