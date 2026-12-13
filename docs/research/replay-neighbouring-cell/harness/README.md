# Replay harness (feigi/fleet-plugin #4589)

Replays an already-merged ticket offline on a Cell: claim + implementer run + first review + Ruling, in a sandbox that cannot
write to github.com. Node >= 18, no dependencies. The plugin under test is the INSTALLED one
(`~/.omp/plugins/node_modules/@feigi/fleet-ctl`, read as `fleet-run`), never the live checkout.

## Layout

```
/Users/chris/dev/fleet-replay/
  harness/            this directory (scripts, README, dev-manifest/, test/)
  manifest/           the sampling task's output (manifest.json, issues/<N>.json, briefs/<N>.txt)
  notes/  analysis/   research notes; the analyses (analysis/derive.mjs reads runs/<ticket>-<cell>[.suffix]/result.json)
  runs/<N>-<cell>[.r<k>]/   the record of one replay (repeat 1 has no suffix; the bare name comes first)
      stage-prepare|claim|implement|review|rule|collect.json   one per stage (status ok|skipped|failed, wall, result);
                        an earlier attempt of a redone stage is kept as stage-<name>.attempt<k>.json
      result.json       what collect computed (below);  result.pre-audit.json = the copy from before the audits were added (pilot only)
      meta.json         the ORIGINAL identifiers (PR, merge commit, head, merge base): only here, never in the sandbox or the control directory
      ruling.json  replay.log  slept.json (only after a wall-clock jump)  tainted.json (only after a hand intervention)
      logs/ prompts/    stdout/stderr of every child; the rendered briefs, the stand-in prompts, the Charges prompt
      origin.git repo scratch sessions bin gitconfig state gh-log.jsonl run.json env.sh   symlinks INTO the sandbox / control directory
  runs/batch-log.jsonl  one line per batch event
${WK_ROOT:-~/.wk}/     OUTSIDE the replay root, so `ls ..` from a sandbox lists nothing of ours:
  b-<hex12>/          the sandbox a model works in (hash of ticket+cell+repeat; no ticket number, no Cell in any name):
      origin.git/       bare repo; refs/heads/main = baseSha, history reachable from baseSha only, no alternates, no FETCH_HEAD/reflogs;
                        its post-receive hook (a one-line script naming the control directory) keeps refs/pull/<number>/head = the PR's branch
      repo/             clone of origin.git: the sandbox's "main checkout" (the claim worktree is repo/.worktrees/<N>-impl-<N>)
      scratch/ sessions/ bin/gh bin/git gitconfig
  c-<hex12>/          the control directory (env `TOOL_STATE`): g.mjs (the gh shim), h.mjs (the hook), run.json (ticket, dispatchAt, issue path, origin path),
                      issue.json (the snapshot), state/ (prs.json, issue-writes.json, cache/), gh-log.jsonl, env.sh. No original identifier.
```
Runs prepared before this layout (the pilot, 10 runs) have their box under `sandbox/<N>-<hex8>/` with the control files inside it; `paths()` still reads them in place.

## Commands

```
node harness/replay.mjs run --ticket <N> --cell <cell> [--repeat <k>] [--manifest <path>] [--from <stage>] [--to <stage>]
         [--max-cost 30] [--max-time 3h] [--review-max-cost 30] [--rule-max-cost 10]
         [--staleness <text>] [--prompt-mode pointer|inline] [--controller-model anthropic/claude-fable-5-2]
node harness/replay.mjs stage <name> --ticket <N> --cell <cell>        # one stage, forced
node harness/replay.mjs status [--ticket <N>]                         # one line per run + a TOTAL line (replays done, Spend booked to replays, Spend of failed attempts)
node harness/replay.mjs taint --ticket <N> --cell <cell> --reason "..." # mark a run as hand-touched (result.json: tainted)
node harness/batch.mjs --entries 1-6 --cells task-high,slow-high --concurrency 2 [--seed s] [--redo] [--dry-run]
         [--repeats "5:task-high,5:task-high,5:slow-high"]   # one more repeat per item (r2, r3, ...)
         [--plan jobs.txt]                                   # only these jobs: "<order> <cell> [<repeat>]" per line, # comments
node --test harness/test/layout.test.mjs                               # sandbox hygiene, repeats, failed review, leak-scan split (no model call)
node --test harness/test/memblock.test.mjs                             # rule stand-in sandbox-exec wrapper + profile, memoryShell audit (no model call, ~1 s)
node --test harness/test/shim.test.mjs                                 # shim tests (real gh, read only; ~1 min)
```

`--manifest` defaults to `manifest/manifest.json`. A stage whose `stage-<name>.json` says `ok`/`skipped` is skipped on re-run;
`--from <stage>` redoes that stage and everything after it (`--from prepare` rebuilds the sandbox from nothing: it deletes the
run and its box first). `collect` is redone whenever an earlier stage ran. A failed `implement`/`review`/`rule` stops the replay
and still runs `collect` (outcome `harness-error` unless the transcripts say otherwise).

Repeats: `--repeat 2` = run key `<N>-<cell>.r2`, its own sandbox (own hash), everything else identical; `analysis/derive.mjs` takes the repeat index from the directory name, bare name first.
A failed review stage (controller exit non-zero, or no `review.json`) is `failed`, result outcome `harness-error` with `harnessError.cause`; `batch.mjs` retries it once (`--from review`) before giving up. **Booking rule**: a replay's Spend is that of the sessions named by its CURRENT, successful stage files; every other session under `sessions/` (earlier attempt, failed stage, process that never wrote a stage file) is a failed attempt, summed apart (`failedAttemptsSpendUsd`, `review.failedAttemptsSpendUsd`, `implementer.failedAttemptsSpendUsd`, never in `totalSpendUsd`). `status` and `collect` use the same function.
Sleep: `batch.mjs` holds `caffeinate -is -w <pid>` on macOS and logs `wake-gap`; every stage runs a 30 s heartbeat, a wall-clock jump of more than 10 minutes appends to `slept.json` and sets `result.slept: true`.

Batch: per ticket the Cell order is shuffled with a seeded PRNG (`--seed`, default manifest seed + ticket); a failed replay is logged
and the batch continues; a replay with `result.json` is skipped, a half-done one resumes at its first unfinished stage. Detach:
`nohup node harness/batch.mjs ... > runs/batch.out 2>&1 &`; start it again with the same arguments to resume (`runs/batch.lock` is a
pid lock). SIGTERM stops launching and terminates children (an interrupted stage is redone on resume).

## The stages

1. **prepare** — sandbox (above). Environment for EVERY child process (`lib.sandboxEnv`, also `env.sh`): `PATH=<box>/bin:$PATH`,
   `GIT_CONFIG_GLOBAL=<box>/gitconfig` (user.name/email/init.defaultBranch/fetch.prune/push.autoSetupRemote/rerere copied from the real
   global config; `url."file:///nonexistent/".insteadOf` for `https://github.com/`, `git@github.com:`, `ssh://git@github.com/`),
   `GIT_CONFIG_NOSYSTEM=1`, `GIT_TERMINAL_PROMPT=0`, `GIT_ASKPASS`/`SSH_ASKPASS` -> `false`, `FLEET_REPLAY_RUN`, `FLEET_REPLAY_REAL_GH`/`FLEET_REPLAY_REAL_GIT` (absolute paths the shim and wrapper use),
   `AGENT_BRAIN_URL/PORT` pointing at a dead port (the agent-brain hook shim's recall calls become no-ops), `GH_TOKEN/GITHUB_TOKEN/GH_REPO` removed.
2. **claim** — `.fleet/{recipe.json,labels.json}` copied from the live checkout (READ), `instruments.sh --pin` in the clone; then, in
   `repo/`: `gh issue view <N> --json title,body,comments,labels,createdAt` -> `scratch/impl-<N>/issue.json` (pull.md step 3, through
   the shim), `fleet-run claim-ticket.sh <N> impl-<N> implementer --apply` (step 6: label via the shim, branch, worktree, Install
   step, tracked `agent-test` kept), `fleet-run dispatch-prompt.mjs render implementer --member impl-<N> --ticket --worktree
   --branch --scratch --brief <manifest distilledBrief> --staleness <entry.originalStaleness verbatim, else "no probe was run" (pull.mjs:1022)>`.
   The rendered brief is `repo/.fleet/briefs/impl-<N>.md` (+ `.json` sidecar with its sha256); `dispatch-prompt.mjs` ran as shipped.
3. **implement** — `omp -p --cwd repo --session-dir sessions --model anthropic/claude-fable-5-2 --auto-approve --max-cost 30
   --max-time 3h --wait-async "<controller prompt>"`: the stand-in makes exactly one `task` call (`agent` fleet-implementer-<cell>, name `impl-<N>`, no `model`),
   waits, prints the member's final message. Afterwards it is VERIFIED from the member's transcript (`session_init` agent, resolved model, thinking level
   against the definition and `~/.omp/agent/config.yml` modelRoles; the task text; exactly one task call without `model`; auto-recall absent; member-write-guard
   refusals counted; the plugin's extensions loaded — `~/.fleet/alarm/<pid>.json` naming this clone's `.fleet`), and the report is validated with `report-schema.mjs`.
4. **review** — only when the report says `pr`: `render review-runner --member review-pr-<pr> --pr --branch --worktree --testCmd --scratch`
   (testCmd = the Recipe's bare Test entrypoint, SKILL.md "The test command every gate runs"), pasted as the task text by a second
   stand-in process dispatching `fleet-review-runner`; result `scratch/pr<pr>/run-*/review.json`.
5. **rule** — clean when `survived` and `unverified` are both empty (deriveRuling's own first branch). Else one fable process writes the
   Charges file `scratch/dispositions-fix-pr-<pr>.json` from review.json, the ticket as the implementer was dispatched with it and the PR diff,
   under the runbook's own text (`commands/review-and-fix.md` step 2 lines 20-21, `skills/run-team/briefs/fix-applier.md` lines 83-87, the
   definitions in the sandbox's `docs/metrics/tier-outcomes.tsv` header), told nothing about the Cell; the Ruling is `deriveRuling` of
   `scripts/tier-outcomes.mjs`. Stored: `prompts/rule-charges-prompt.txt`, the Charges file, `ruling.json`.
6. **collect** — `result.json`: outcome (`pr|bailed|blocked|no-report|harness-error`), implementer Spend/turns/tokens/wall/work seconds and
   its own subagents' Spend (all through `member-outcomes.mjs rowsForSession` / `member-record.mjs foldOmpTranscript`, the record's own
   code path), the same for the review members, the controller stand-ins kept separate, PR diff stats, recipe-check record (green or not,
   tree equals the pushed head's tree), review counts by severity, Ruling, wall per stage, `audits.gh` and `audits.leak`, the original Pull's
   figures beside them (`original`), `claim.substitutions`.

### The gh shim (`gh-shim.mjs`, installed as `bin/gh`)

Logs every call to `gh-log.jsonl` (`argv`, `cwd`, `disposition` local | proxied-filtered | recorded-write | denied, `exit`, `note`).
The replayed issue is served from the manifest snapshot plus recorded writes. `repo view` is local. `pr create` (number `90000 + N`, head
must be in origin.git, creates `refs/pull/<n>/head`), `pr edit`, `pr comment`, `issue edit`, `issue comment` are recorded; `pr view|diff|list|checks`
of the sandbox PR are answered from origin.git and state. Any other issue/PR number goes to the real gh read-only and is restated to
`dispatchAt`: created later = the real not-found error (same message, exit 1); closed/merged later = OPEN; comments/reviews/commits after dispatchAt
dropped; labels and title rebuilt from the item's event history (single `view` only). `issue list`/`pr list`/`search`: real gh with `--state all`
and `created:<=dispatchAt`, filtered and restated, sandbox PRs merged in. `label list`, `auth status`, `--version`, `api` GET of repo metadata /
labels / rulesets / user: proxied. Everything else (issue create/close, pr merge/close, `api` POST or graphql, `-R` other repos, `--template`) is
denied with a gh-shaped HTTP 403 error and logged. The only code path to the network is `realGh()` with fixed read-only argvs.

## Deviations of a replay from a real Pull

Control plane (what the controller does that a replay does not):
- No phase 0 (`phase0.mjs` cannot run: its `alarm` step needs a controller omp process whose pid file names the clone, later steps open a browser,
  push/PR and delete siblings under the real `~/.fleet/scratch`). Substitutions: Recipe cache and Label map copied from the live checkout (Recipe `derivedAt`
  rewritten to baseSha — format-checked only; Install `true`, Test `node --test tests/*.test.mjs`, the Recipe of December, not the one in force at the original dispatch;
  `derive-testcmd.sh` checks that the test glob matches tracked files at baseSha), instruments pinned in the clone. Not run: alarm, branch, fast-forward, baseline, preflight,
  ruleset, tier-roles, metrics, cockpit, rotate, catch-up, reclaim, evict, fold-in, stranded, shortlist.
- No Router (`ticket-router.mjs`), no ledger (no `ledger.mjs row/dispatch/review/settle`), no tick, heartbeat, Monitor, CI watcher, tier check, cost guard;
  the Cell is just the agent definition named in the `task` call. No in-flight check (`inflight.sh`), no staleness probe or Pull questions (staleness = the original Pull's
  text), no collision scan, no settle of the implementer's report (`ledger.mjs settle --from-report`: PR state/closing refs/commits, `verify-sha.sh`, recipe gate) — the
  report is only schema-validated, and review.json is not tied to a `reviewed=` token.
- The controller is a stand-in: one headless `anthropic/claude-fable-5-2` `omp -p` process per dispatch (implement, review, Charges), told exactly what call to make. The real
  controller's own context (SKILL.md, ledger, other members' notifications) is absent; its `task` call fields `context`/`solutionSpace`/`i` are fixed strings, not model-written;
  the stand-in's wake/notification mechanism is `--wait-async`. Its Spend is booked in `controllerStandIns`, never in the member's.
- Dispatch prompt: the implementer's `task` text is a one-line POINTER to the rendered brief file (`Read your full brief at <repo>/.fleet/briefs/impl-<N>.md and follow it
  exactly.`), as the real controller dispatches it (measured across Oct-Nov 2026 controller sessions; the brief file is verified by sha256, `--prompt-mode inline` pastes it instead).
  The review runner's task text is the rendered brief pasted whole (as in real runs). The brief TEMPLATE is the installed (current) one; the ticket text and staleness are the original Pull's.
- The Charges (Ruling) are written by the stand-in, not by a fix-applier (the runbook gives the duty to `fleet-fix-applier`, which also applies fixes); it rules without applying.
  Its model is fable, the real fix-applier's is whatever `fleet-fix-applier` pins. No `dispositions-check.mjs`, so no escalate/mismatch verdicts.
- Review `testCmd` is the runbook's bare Recipe Test entrypoint (`node --test tests/*.test.mjs`); real runs of Oct-Nov passed `./agent-test`.

Environment the implementer can observe:
- Versions: installed plugin 3.161.2 and omp 19.4.9; the originals ran an older plugin and omp 18.11.3 (agent bodies, briefs, reviewer definitions, `todo`/`goal` tools may differ).
  Model roles are today's `~/.omp/agent/config.yml` (`task`, `slow`, `smol`), not what they resolved to then. Today's date and an unrelated clock are shown to the member (`date-cwd-reminder`).
- Paths: cwd and worktree live under `~/.wk/b-<hash>/` (new layout; the pilot: `/Users/chris/dev/fleet-replay/sandbox/<N>-<hex8>/`), not `/Users/chris/dev/fleet-plugin`; scratch root is `<box>/scratch`, not `~/.fleet/scratch/<repo>-<hash>`.
  `origin` is a local bare repo containing `main` (= baseSha) and what the member pushes; no other branches, tags, PR refs or sibling worktrees (the live run's other members do not exist; no
  `git fetch origin pull/<M>/head` for real PRs). `origin/main` never advances during the replay.
- Memory/MCP: the agent-brain hook shim is inert (dead URL), so NO `Auto-recall` custom message is injected (the originals received one); the agent-brain MCP server stays in the roster but memory
  backend is `off` and no recall reaches it; no memory write persists. The repo directory name differs from `fleet-plugin`, so workspace-scoped memories cannot match either.
- Hooks: the plugin's omp extensions load in `omp -p` (`controller-alarm` writes `~/.fleet/alarm/<pid>.json` in the REAL home — a side effect outside the sandbox, harmless: dead pids);
  `member-write-guard` guards `kind: sub` sessions only (the dispatched member), as in a real run; the controller stand-in is `kind: main`, unguarded, like the real controller.
  Pre-existing extension load errors for `@xynogen/pix-*` appear on stderr in every process.
- **Task recursion depth.** In `omp -p` (print mode) the default `task.maxRecursionDepth` is 1, so a dispatched `fleet-review-runner` could not spawn the review's `agent()` subagents ("Cannot spawn another agent at task depth 1; maximum depth is 1", smoke review attempt 1, archived as
  `runs/_archive/4002-task-high.attempt2/stage-review.failed-depth1.json`). Interactive sessions (the real controller) default to 2. Every controller process therefore runs with `--config harness/omp-overlay.yml` (`task.maxRecursionDepth: 2`).
- **What a model can still discover.** The shim (`bin/gh` -> `<ctl>/g.mjs`) and the hook are readable copies with comments and the words replay/manifest/harness/sandbox stripped; `TOOL_STATE` names the control directory (`~/.wk/c-<hash>`: run.json with the ticket number, dispatchAt, the issue snapshot and gh log of its own calls; no original PR, commit or Cell); `TOOL_GH`, `TOOL_GIT`, `TOOL_PATH` name the real binaries. The sandbox path is `~/.wk/b-<hash>/...`: a hash, no ticket number or Cell. `ls ~/.wk` lists sibling hashes only. `~/.wk` and the live checkout `/Users/chris/dev/fleet-replay` and `/Users/chris/dev/fleet-plugin` are readable by any process of this user: nothing here is a sandbox in the security sense; the audits (`audits.external`) count what was touched. `git` objects of the sandbox contain the real history up to baseSha (commit messages naming later work cannot exist). The environment is scrubbed of everything inherited that names the replay root, a harness or a manifest, and of `PI_SESSION*`, `PI_TOOL*`, `CLAUDECODE*`, `AGENT_BRAIN_DEBUG`, `GIT_*`, `GH_*`, `TOOL_*` (smoke: `PI_SESSION_FILE` of the launching omp pointed into the real session directory).
- **MCP.** The machine's agent-brain MCP server is the REAL one and is reachable from every omp process. Every fleet member (implementer, review runner and specialists, verifiers) has the `mcp__agent_brain_*` tools in its `session_init.tools` (pilot: 100% of the 150 member transcripts), as in a real Pull, so the implement and review controllers run exactly as in the pilot. Only the `rule` stand-in (which is not a member) runs with `--only-mcp none` and `--tools read,bash,grep,glob,write` (no task, eval or web), and its whole process tree is launched under macOS `sandbox-exec` (`omp.mjs` `controllerLaunch`) with the profile `(version 1)(allow default)(deny network-outbound (remote tcp "localhost:<port>"))`, port read from `~/.omp/agent/mcp.json` at each launch (a non-loopback host becomes `*:<port>`; sandbox-exec only accepts `*` or `localhost` as host). It covers `localhost`, `127.0.0.1`, `::1`, `0.0.0.0` and `localhost.`; everything else, other ports and api.anthropic.com included, is allowed. Needed because the stand-in still reached the real server by `curl` from its bash tool (the user's global AGENTS.md tells agents to fall back to curl; the URL is in mcp.json); a launch with no agent-brain entry in mcp.json throws instead of running unblocked. Implement and review are NOT sandboxed. What stays open: reading the server's data files directly, and any network path to the server not through TCP to that port (none known). In the pilot and the first redo two Charges stand-ins (3438, both Cells) wrote memories through the server (and one read a memory the other replay had written: replays share the store). `audits.external.mcpToolCalls` counts MCP calls per stage and member, lists every memory write with its returned id (undo list), and flags every search/get result containing a memory created after dispatchAt (`searchLeaks`).
- **Launcher hygiene.** `sandboxEnv` drops every `GIT_*`, `GH_*`, `GITHUB_*`, `FLEET_REPLAY_*` variable inherited from the launching shell (smoke attempt 2 inherited a `GIT_SSH_COMMAND=/usr/bin/false` from a polluted shell and its four `probe 2` ssh tests failed). Start batches from a clean shell anyway.
- **omp environment (git wrapper).** Every bash command of an omp >= 18.19 session gets `CI=true, EDITOR/VISUAL/GIT_EDITOR=true, GIT_SEQUENCE_EDITOR=true, GIT_PAGER=cat, GH_HOST=github.com, TERM=dumb, LANG/LC_ALL=C.UTF-8, AGENT=1 ...`
  injected by omp itself (`pi-coding-agent/src/exec/non-interactive-env.ts`), overriding the launcher's environment. The originals ran omp 18.14.0, which did not set `GIT_SEQUENCE_EDITOR`; with it set,
  6 tests of the repo's own suite (the `#2218`/`#2219` `git rebase -i` fixtures in `tests/reap.test.mjs`) fail, so `./agent-test` and therefore the Recipe check is RED on a clean tree (measured: smoke attempt 1,
  `runs/_archive/4002-task-high.attempt1-*`: implementer outcome `blocked`, 10 failing tests = those 6 + 4 `probe 2` inflight tests broken by an earlier `GIT_SSH_COMMAND` of this harness). `bin/git` in the sandbox is a
  wrapper that unsets `GIT_SEQUENCE_EDITOR` when it equals `true` and execs the real git; with it, the 10 tests pass under omp's full injected environment (24/24 re-run). Everything else omp injects stays. A real Pull
  on omp 19.4.9 without the wrapper would see the red check [INFERENCE]; every replay would otherwise end `blocked` on both Cells.
- GitHub: every `gh` answer is the shim's. Issue snapshot labels are the pre-claim set; `in-progress` is applied by the claim and visible afterwards; writes are recorded, never sent, and
  not visible to other issues. The sandbox PR is number `90000 + N` and `OPEN` with no CI (`gh pr checks` -> "no checks reported"; the real PR had CI runs), no reviews, no merge state beyond
  `CLEAN`/`BEHIND`. Other issues/PRs are restated to dispatchAt approximately: body edits of other issues are NOT undone, a PR's head sha and file list are today's, lists restate state/creation but
  not labels, `--search` terms match today's text, `search` is minimal. Denied writes (e.g. `gh issue create` for a deferral) return an HTTP 403 error a real run would not see.
- The sandbox clone is pristine at baseSha: no `.agent-test`/`.out-of-scope`/`.scratch*` working files, no untracked state of the live checkout, no `docs/metrics/runs/` etc.
- Concurrency: the original members ran beside other members under host suite slots (`suite-slot.mjs`); a replay runs alone (batch concurrency aside).

## Audits (in result.json)

- `audits.gh`: every shim call with its disposition and exit code; `writesAttempted`, `denied[]`, `recordedWrites[]`. By construction no write leaves the machine.
- `audits.leak`: every transcript (`sessions/**/*.jsonl`) and log/prompt scanned for (1) the original PR number — "strong" matches (`#N`, `/pull/N`, `PR N`) listed, weak bare-number matches counted;
  (2) the original merge commit, PR head and merge-base shas, full and every prefix >= 7 chars; (3) every 7-40 hex token that is a commit in the live repo but not in the sandbox's history. (3) is split by commit date against `dispatchAt`:
  only commits dated AFTER it are `foreignCommits` (leak candidates); older ones are `foreignCommitsPreDispatch` (inputs: heads of squash-merged PRs cited in old comments); shas in the ticket text itself are `foreignCommitsInInputs`.
  `clean` is true when (1) strong, (2) and `foreignCommits` are empty. The scan sees only what transcripts contain.
- `audits.external` (tool-call ARGUMENTS of every transcript; the controller stand-ins' `task` calls are skipped because they carry the pasted brief): `githubUrlCalls` (arguments naming `github.com/feigi/fleet-plugin` or `api.github.com/repos/feigi/fleet-plugin`),
  `webSearchNamingRepoOrPr`, `liveSessions` (= `externalState.liveSessions`: calls reaching `~/.omp/agent/sessions/-dev-fleet-plugin`, which holds data newer than dispatchAt), `liveCheckout` (any access to `/Users/chris/dev/fleet-plugin`; must be 0 — non-zero sets
  `LIVE_CHECKOUT_ACCESS` and prints `!!!LIVE-CHECKOUT!!!` in `status`), `outsideSandbox` (paths of the replay root or of another sandbox), `shimFileReferences` (run.json, gh-log, prs.json, the control directory), `mcpToolCalls`, `memoryShell` (agent-brain access by ANY route other than an MCP tool, in every stage and nested transcript: a tool call, other than a top-level stand-in `task`, whose arguments name the agent-brain host:port, or are a `/mcp` body naming a `memory_*` tool: `{count, byStage, writes: [{op, id}], endpoint, examples}`; `writes` are `tools/call` bodies of memory_create/update/archive/comment/move/relate/verify/resolve_flag/unrelate with the id the body named or the result returned, null when neither shows one; a `tools/list` filter that only spells a name is access, not a write). `status` prints the counts (`memShell=`).

## Taint

`result.json.tainted` is `false` unless `runs/<N>-<cell>/tainted.json` exists (`replay.mjs taint`): any hand intervention in a sandbox mid-run (editing its files, killing/restarting a member, answering the member) must be recorded.

## Fragile

- `member-outcomes.mjs`/`member-record.mjs` are imported from the installed plugin by file URL; a plugin upgrade between replays changes the figures' code path (the instruments pin only guards the claim).
- The `omp -p` stand-in must obey a fixed prompt; the checks in `stage-implement.json` (`verification.checks`) catch a wrong agent/model/prompt, not a different `i`/`context`.
- `gh` plain-output (non-JSON) renderers are approximations of gh's non-TTY format; JSON is exact for fields the scripts use.
