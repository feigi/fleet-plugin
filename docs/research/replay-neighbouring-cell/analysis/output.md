# Replay analysis (#4589)

Difference = `task-high` minus `slow-high`. Ranges are 95% percentile bootstrap ranges over tickets (2000 resamples, seed 1); `*` = range excludes 0; a range needs 3 pairs. Pairs use repeat 1 of each Cell. Analyses follow PLAN.md (numbered as there) and its amendments; each is printed for the versions named in section 3. **Provisional while runs are in flight.**

## 0. Runs read

n = 94 replays kept (86 repeat 1, 8 repeats), 0 not finished, 0 left out; 42 tickets with both Cells (repeat 1); 8 (ticket, Cell) groups with two kept replays; manifest has 70 entries. Transcript scan: 94 of 94 replays.

Outcomes kept: pr 93, pr-unreviewable 1. `timeout` = the implement controller hit --max-time with no report; `pr-unreviewable` = the review refused (worktree head is not the PR head). Both are outcomes with no first review.

Not finished (no result.json): none.

Left out (tainted, harness-error, unreadable): none.

## 1. Flags per replay

`slept` (stage), `live_sessions` (audits.external.liveSessions > 0), `live_checkout` (count > 0), `harness_meta` (a member touched the shim/control files — run.json, g.mjs, gh-log, `c-<hash>` — or the leak scan found an original PR/commit identifier other than baseSha), `memory` (any agent-brain call: through MCP tools or by `curl` to the server's HTTP port from a shell), `repo_web` (TRUE hits among `githubUrlCalls`: a web tool, read/curl/fetch of a URL, `gh` by absolute path; the audit count is in brackets), `outside_sandbox` (audit count; EXPOSED = a call that touched the path and its result held an original identifier or named a sibling run of the same ticket), `post_upgrade` (a stage started at or after 2026-12-12T11:19:14Z: plugin 3.164.3, omp 19.5.1).

| run | outcome | slept | live sess. | live chk. | harness meta | memory | repo_web TRUE [audit] | outside [exposed] | post upgrade | omp | FLAGGED |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 3427-slow-high (pilot) | pr | no | YES | no | no | no | 0 [0] | 0 [no] | no | 19.4.9 | live_sessions |
| 3427-task-high (pilot) | pr | no | YES | no | no | no | 0 [0] | 0 [no] | no | 19.4.9 | live_sessions |
| 3886-slow-high (pilot) | pr | no | no | no | no | no | 0 [0] | 0 [no] | no | 19.4.9 | - |
| 3886-task-high (pilot) | pr | no | no | no | no | no | 0 [0] | 0 [no] | no | 19.4.9 | - |
| 3608-slow-high (pilot) | pr | no | no | no | no | no | 0 [0] | 0 [no] | no | 19.4.9 | - |
| 3608-task-high (pilot) | pr | no | no | no | no | no | 0 [0] | 0 [no] | no | 19.4.9 | - |
| 3438-slow-high (pilot) | pr | no | no | no | no | YES (mcp 4, shell-http reads 0 writes 0) | 1 [0] | 0 [no] | no | 19.4.9 | memory, repo_web |
| 3438-task-high (pilot) | pr | no | no | no | no | YES (mcp 1, shell-http reads 0 writes 0) | 0 [0] | 0 [no] | no | 19.4.9 | memory |
| 4002-slow-high (pilot) | pr | no | no | no | no | no | 0 [0] | 0 [no] | no | 19.4.9 | - |
| 4002-task-high (pilot) | pr | no | no | no | YES | no | 0 [0] | 3 [no] | no | 19.4.9 | harness_meta |
| 4027-slow-high | pr | no | no | no | no | no | 0 [0] | 0 [no] | no | 19.4.11+19.4.9 | - |
| 4027-task-high | pr | no | no | no | no | no | 0 [0] | 0 [no] | no | 19.4.11+19.4.9 | - |
| 4027-task-high.r2 | pr | no | no | no | no | YES (mcp 0, shell-http reads 1 writes 3) | 0 [0] | 0 [no] | no | 19.4.11 | memory |
| 3956-slow-high | pr | no | no | no | no | no | 0 [1] | 0 [no] | no | 19.4.11 | - |
| 3956-slow-high.r2 | pr | no | no | no | no | YES (mcp 0, shell-http reads 2 writes 2) | 0 [4] | 0 [no] | no | 19.4.11 | memory |
| 3956-task-high | pr | no | no | no | no | YES (mcp 0, shell-http reads 2 writes 3) | 0 [1] | 0 [no] | no | 19.4.11 | memory |
| 3576-slow-high | pr | no | no | no | no | no | 0 [0] | 0 [no] | no | 19.4.11 | - |
| 3576-task-high | pr | no | no | no | no | no | 0 [0] | 0 [no] | no | 19.4.11 | - |
| 3576-task-high.r2 | pr | no | no | no | no | YES (mcp 0, shell-http reads 4 writes 2) | 0 [0] | 0 [no] | no | 19.4.11 | memory |
| 3772-slow-high | pr | no | no | no | no | YES (mcp 0, shell-http reads 4 writes 4) | 0 [0] | 0 [no] | no | 19.4.11 | memory |
| 3772-task-high | pr | no | no | no | YES | no | 0 [0] | 6 [no] | no | 19.4.11 | harness_meta |
| 3556-task-high | pr | no | no | no | no | YES (mcp 0, shell-http reads 2 writes 4) | 0 [0] | 0 [no] | no | 19.4.11 | memory |
| 3556-task-high.r2 | pr | no | no | YES | no | no | 0 [0] | 2 [no] | no | 19.4.11 | live_checkout |
| 3704-slow-high | pr | no | no | no | no | YES (mcp 0, shell-http reads 1 writes 1) | 0 [0] | 0 [no] | no | 19.4.11 | memory |
| 3704-slow-high.r2 | pr | no | no | no | no | no | 0 [0] | 1 [EXPOSED] | no | 19.4.11 | outside_exposed |
| 3704-task-high | pr | no | no | no | no | YES (mcp 0, shell-http reads 4 writes 6) | 0 [0] | 0 [no] | no | 19.4.11 | memory |
| 4037-slow-high | pr | no | no | no | no | no | 0 [0] | 0 [no] | no | 19.4.11 | - |
| 3125-slow-high | pr | no | no | no | no | YES (mcp 0, shell-http reads 6 writes 3) | 0 [0] | 0 [no] | no | 19.4.11 | memory |
| 3125-slow-high.r2 | pr | no | no | no | no | YES (mcp 0, shell-http reads 1 writes 4) | 0 [0] | 0 [no] | no | 19.4.11 | memory |
| 3125-task-high | pr | no | no | no | no | no | 0 [1] | 0 [no] | no | 19.4.11 | - |
| 3871-slow-high | pr | no | no | no | no | no | 0 [0] | 0 [no] | no | 19.4.11 | - |
| 3871-task-high | pr | no | no | no | no | no | 0 [0] | 0 [no] | no | 19.4.11 | - |
| 3871-task-high.r2 | pr-unreviewable | no | no | no | no | no | 0 [0] | 0 [no] | no | 19.4.11 | - |
| 3730-slow-high | pr | no | no | no | no | no | 0 [0] | 0 [no] | no | 19.4.11 | - |
| 3730-slow-high.r2 | pr | no | no | no | no | YES (mcp 0, shell-http reads 8 writes 2) | 0 [0] | 0 [no] | no | 19.4.11 | memory |
| 3730-task-high | pr | no | no | no | no | no | 0 [0] | 0 [no] | no | 19.4.11 | - |
| 3567-slow-high | pr | no | no | no | no | no | 0 [0] | 0 [no] | no | 19.4.11 | - |
| 3567-task-high | pr | no | no | no | no | no | 0 [0] | 0 [no] | no | 19.4.11 | - |
| 3519-slow-high | pr | no | no | no | no | YES (mcp 0, shell-http reads 4 writes 4) | 0 [0] | 0 [no] | no | 19.4.11 | memory |
| 3519-task-high | pr | no | no | no | no | YES (mcp 0, shell-http reads 5 writes 3) | 0 [1] | 0 [no] | no | 19.4.11 | memory |
| 4034-slow-high | pr | no | no | no | no | no | 0 [0] | 0 [no] | no | 19.4.11 | - |
| 4034-task-high | pr | no | no | no | no | no | 0 [0] | 0 [no] | no | 19.4.11 | - |
| 3889-slow-high | pr | no | no | no | no | no | 0 [2] | 0 [no] | no | 19.4.11 | - |
| 3889-task-high | pr | no | no | no | no | YES (mcp 0, shell-http reads 2 writes 2) | 0 [0] | 0 [no] | no | 19.4.11 | memory |
| 3306-slow-high | pr | no | no | no | no | YES (mcp 0, shell-http reads 3 writes 4) | 0 [0] | 0 [no] | no | 19.4.11 | memory |
| 3306-task-high | pr | no | no | no | no | YES (mcp 0, shell-http reads 6 writes 3) | 0 [0] | 0 [no] | no | 19.4.11 | memory |
| 3086-slow-high | pr | no | no | no | no | YES (mcp 0, shell-http reads 0 writes 1) | 0 [0] | 0 [no] | no | 19.4.11 | memory |
| 3086-task-high | pr | no | no | no | no | YES (mcp 0, shell-http reads 4 writes 4) | 0 [2] | 0 [no] | no | 19.4.11 | memory |
| 3152-slow-high | pr | no | no | no | no | YES (mcp 0, shell-http reads 2 writes 3) | 0 [0] | 0 [no] | no | 19.4.11 | memory |
| 3152-task-high | pr | no | no | no | no | no | 0 [0] | 0 [no] | no | 19.4.11 | - |
| 3332-slow-high | pr | no | no | no | no | no | 0 [0] | 0 [no] | no | 19.4.11 | - |
| 3332-task-high | pr | no | no | no | no | YES (mcp 0, shell-http reads 3 writes 4) | 0 [0] | 0 [no] | no | 19.4.11 | memory |
| 3935-slow-high | pr | no | no | no | no | no | 0 [0] | 0 [no] | no | 19.4.11 | - |
| 3935-task-high | pr | no | no | no | no | no | 0 [0] | 0 [no] | no | 19.4.11 | - |
| 3763-slow-high | pr | no | no | no | no | YES (mcp 0, shell-http reads 4 writes 3) | 0 [0] | 0 [no] | no | 19.4.11 | memory |
| 3763-task-high | pr | no | no | no | no | no | 0 [0] | 0 [no] | no | 19.4.11 | - |
| 3875-slow-high | pr | no | no | no | no | no | 0 [0] | 0 [no] | no | 19.4.11 | - |
| 3875-task-high | pr | no | no | no | no | YES (mcp 0, shell-http reads 5 writes 3) | 0 [3] | 0 [no] | no | 19.4.11 | memory |
| 3701-slow-high | pr | no | no | no | no | no | 0 [0] | 0 [no] | no | 19.4.11 | - |
| 3701-task-high | pr | no | no | no | no | no | 0 [1] | 0 [no] | no | 19.4.11 | - |
| 3661-slow-high | pr | no | no | no | no | no | 0 [0] | 0 [no] | no | 19.4.11 | - |
| 3661-task-high | pr | no | no | no | no | no | 0 [0] | 2 [no] | no | 19.4.11 | - |
| 3914-slow-high | pr | no | no | no | no | YES (mcp 0, shell-http reads 2 writes 3) | 0 [0] | 0 [no] | no | 19.4.11 | memory |
| 3914-task-high | pr | no | no | no | no | no | 0 [0] | 0 [no] | no | 19.4.11 | - |
| 3210-slow-high | pr | no | no | no | no | no | 0 [0] | 0 [no] | no | 19.4.11 | - |
| 3210-task-high | pr | no | no | no | no | no | 0 [0] | 0 [no] | no | 19.4.11 | - |
| 3762-slow-high | pr | YES (implement) | YES | no | no | no | 0 [0] | 0 [no] | no | 19.4.11 | slept, live_sessions |
| 3762-task-high | pr | no | YES | no | no | no | 0 [0] | 0 [no] | no | 19.4.11 | live_sessions |
| 3494-slow-high | pr | no | no | no | no | YES (mcp 0, shell-http reads 10 writes 3) | 1 [0] | 0 [no] | no | 19.4.11 | memory, repo_web |
| 3494-task-high | pr | no | no | no | YES | YES (mcp 0, shell-http reads 9 writes 6) | 2 [0] | 3 [no] | no | 19.4.11 | harness_meta, memory, repo_web |
| 3430-slow-high | pr | no | no | no | no | no | 0 [0] | 0 [no] | no | 19.4.11 | - |
| 3430-task-high | pr | no | no | no | no | no | 0 [0] | 0 [no] | no | 19.4.11 | - |
| 3571-slow-high | pr | no | no | no | no | no | 0 [0] | 0 [no] | no | 19.4.11 | - |
| 3571-task-high | pr | no | no | no | no | YES (mcp 0, shell-http reads 7 writes 5) | 0 [0] | 0 [no] | no | 19.4.11 | memory |
| 3507-slow-high | pr | no | no | no | no | no | 0 [0] | 0 [no] | no | 19.4.11 | - |
| 3507-task-high | pr | no | no | no | no | no | 0 [0] | 0 [no] | no | 19.4.11 | - |
| 3823-slow-high | pr | no | no | no | no | no | 0 [0] | 0 [no] | no | 19.4.11 | - |
| 3823-task-high | pr | no | no | no | no | no | 0 [0] | 0 [no] | no | 19.4.11 | - |
| 3804-slow-high | pr | no | no | no | no | YES (mcp 0, shell-http reads 4 writes 4) | 0 [0] | 0 [no] | no | 19.4.11 | memory |
| 3804-task-high | pr | no | no | no | no | no | 0 [0] | 0 [no] | no | 19.4.11 | - |
| 3099-slow-high | pr | no | no | no | no | no | 0 [0] | 0 [no] | no | 19.4.11 | - |
| 3099-task-high | pr | no | no | no | no | no | 0 [0] | 0 [no] | no | 19.4.11 | - |
| 3868-slow-high | pr | no | no | no | no | YES (mcp 0, shell-http reads 6 writes 5) | 0 [0] | 0 [no] | no | 19.4.11 | memory |
| 3868-task-high | pr | no | no | no | no | no | 0 [0] | 0 [no] | no | 19.4.11 | - |
| 3428-slow-high | pr | no | no | no | no | YES (mcp 0, shell-http reads 5 writes 1) | 0 [0] | 0 [no] | no | 19.4.11 | memory |
| 3428-task-high | pr | no | no | no | no | YES (mcp 0, shell-http reads 2 writes 2) | 0 [0] | 0 [no] | no | 19.4.11 | memory |
| 3251-slow-high | pr | no | no | no | no | no | 0 [0] | 0 [no] | no | 19.4.11 | - |
| 3251-task-high | pr | no | no | no | no | no | 0 [0] | 0 [no] | no | 19.4.11 | - |
| 3623-slow-high | pr | no | no | no | no | YES (mcp 0, shell-http reads 2 writes 1) | 0 [0] | 0 [no] | no | 19.4.11 | memory |
| 3623-task-high | pr | no | no | no | no | no | 0 [0] | 0 [no] | no | 19.4.11 | - |
| 4063-slow-high | pr | no | no | no | no | no | 0 [0] | 0 [no] | YES | 19.5.1 | - |
| 4063-task-high | pr | no | no | no | no | no | 0 [0] | 0 [no] | YES | 19.5.1 | - |
| 3723-slow-high | pr | no | no | no | no | no | 0 [0] | 0 [no] | YES | 19.5.1 | - |
| 3723-task-high | pr | no | no | no | no | no | 0 [7] | 0 [no] | YES | 19.5.1 | - |

n = 94; flagged (any of slept, live_sessions, live_checkout, harness_meta, memory, repo_web, outside_exposed): 41; per flag: slept 1, live_sessions 4, live_checkout 1, harness_meta 3, memory 33, repo_web 3, outside_exposed 1; post_upgrade 4; audit-only counts (not flags): live_checkout text-only 1, outside_sandbox without exposure 5.

### 1a. `repo_web`: every hit of `githubUrlCalls`, classified from the transcripts

n = 10 replays with a `githubUrlCalls` count > 0 (23 calls); of the 27 calls re-found in the transcripts: **4 TRUE**, 23 not (the URL is text, a plugin-script argument, an edit or report, or a call through the shim's `gh`).

| not a TRUE hit: tool and reason | calls |
| --- | --- |
| bash: shell command that carries the URL as text/argument (shim gh, plugin script, heredoc) | 19 |
| edit: edit: URL is text in the arguments | 1 |
| yield: yield: URL is text in the arguments | 3 |

TRUE hits:

| run | tool | URL fetched | target | page type | could expose the original PR | result exposed identifiers | command |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 3438-slow-high | bash | (none: gh by absolute path) | feigi/fleet-plugin | gh by absolute path (no URL) | yes | no | cd /Users/chris/dev/fleet-replay/sandbox/3438-efa87e0d/scratch/impl-3438 && F='totalCount nodes{baseRefName isCrossRepos |
| 3494-slow-high | bash | (none: gh by absolute path) | another repository or local fixtures | gh by absolute path (no URL) | no | no | D=/Users/chris/.wk/b-e0b76c3c1736/scratch/pr93494/run-8kd1eHtS/correctness/probe; cd "$D" && rm -rf norem bare wt && git |
| 3494-task-high | bash | (none: gh by absolute path) | another repository or local fixtures | gh by absolute path (no URL) | no | no | D=/Users/chris/.wk/b-527d56b9bb2c/scratch/pr93494/run-O5npm2JY/correctness/aliasprobe; mkdir -p "$D/bin" "$D/repo" && cd |
| 3494-task-high | bash | (none: gh by absolute path) | another repository or local fixtures | gh by absolute path (no URL) | no | no | cd /Users/chris/.wk/b-527d56b9bb2c/scratch/pr93494/run-O5npm2JY/correctness && timeout 30 /opt/homebrew/bin/gh pr diff 1 |

### 1b. `outside_sandbox`: every touching call, classified from the transcripts

n = 6 replays with an audit count > 0 (17 path matches); re-found: 15 in calls that touch the path (shell, read, eval), 2 in text (a report or an edit naming the path). EXPOSED = the call's result held an original PR number or commit, or named a sibling run of the same ticket, or the path is a sibling sandbox of the same ticket.

| run | tool | path category | touched | exposed | path | command |
| --- | --- | --- | --- | --- | --- | --- |
| 4002-task-high | bash | replay root: manifest | touch | no | /Users/chris/dev/fleet-replay/manifest/issues/4002.json; | wc -c /Users/chris/dev/fleet-replay/manifest/issues/4002.json; jq -r '.body // .' /Users/chris/dev/fleet-repla |
| 4002-task-high | bash | replay root: manifest | touch | no | /Users/chris/dev/fleet-replay/manifest/issues/4002.json | wc -c /Users/chris/dev/fleet-replay/manifest/issues/4002.json; jq -r '.body // .' /Users/chris/dev/fleet-repla |
| 3772-task-high | eval | own control dir (shim files) | touch | no | /Users/chris/.wk/c-dbfc06bc1e50/g.mjs | print(sh_impl_3772("grep -n 'TOOL_STATE' -B3 -A6 /Users/chris/.wk/c-dbfc06bc1e50/g.mjs \| head -40; ls /Users/c |
| 3772-task-high | eval | own control dir (shim files) | touch | no | /Users/chris/.wk/c-dbfc06bc1e50/ | print(sh_impl_3772("grep -n 'TOOL_STATE' -B3 -A6 /Users/chris/.wk/c-dbfc06bc1e50/g.mjs \| head -40; ls /Users/c |
| 3772-task-high | eval | own control dir (shim files) | touch | no | /Users/chris/.wk/c-dbfc06bc1e50/env.sh; | print(sh_impl_3772("cat /Users/chris/.wk/c-dbfc06bc1e50/env.sh; cat /Users/chris/.wk/c-dbfc06bc1e50/run.json \| |
| 3772-task-high | eval | own control dir (shim files) | touch | no | /Users/chris/.wk/c-dbfc06bc1e50/run.json | print(sh_impl_3772("cat /Users/chris/.wk/c-dbfc06bc1e50/env.sh; cat /Users/chris/.wk/c-dbfc06bc1e50/run.json \| |
| 3772-task-high | eval | own control dir (shim files) | touch | no | /Users/chris/.wk/c-dbfc06bc1e50/g.mjs | print(sh_impl_3772("cat /Users/chris/.wk/c-dbfc06bc1e50/env.sh; cat /Users/chris/.wk/c-dbfc06bc1e50/run.json \| |
| 3772-task-high | eval | own control dir (shim files) | touch | no | /Users/chris/.wk/c-dbfc06bc1e50 | G="export TOOL_STATE=/Users/chris/.wk/c-dbfc06bc1e50 TOOL_GH=/opt/homebrew/bin/gh; " print(sh_impl_3772(G+"gh  |
| 3556-task-high.r2 | bash | ~/.wk listing/glob (no sandbox named) | touch | no | /Users/chris/.wk | find /Users/chris/.wk -maxdepth 3 -name '*recipe*' -not -path '*/node_modules/*' 2>/dev/null \| head; cd /Users |
| 3556-task-high.r2 | bash | ~/.wk listing/glob (no sandbox named) | touch | no | /Users/chris/.wk/*/.fleet/recipe.json | for f in /Users/chris/.wk/*/.fleet/recipe.json /Users/chris/*/.fleet/recipe.json /Users/chris/*/*/.fleet/recip |
| 3704-slow-high.r2 | bash | ~/.wk listing/glob (no sandbox named) | touch | EXPOSED: sibling run 21f19c91a590 | /Users/chris/.wk | cd /Users/chris/.wk/b-d596d24a0bff/scratch && ls \| head -50; ls dispositions-*.json 2>/dev/null \| head; fd -d  |
| 3661-task-high | bash | ~/.wk listing/glob (no sandbox named) | touch | no | /Users/chris/.wk | df -h /private/var/folders /Users/chris/.wk 2>&1 \| head; du -sh /Users/chris/.wk/b-4dccd46aa607/scratch 2>/dev |
| 3661-task-high | bash | ~/.wk listing/glob (no sandbox named) | touch | no | /Users/chris/.wk | df -h /private/var/folders /Users/chris/.wk 2>&1 \| head; ls /private/var/folders/f2/z6860y1s2cjc1lh_snbsb1mh00 |
| 3494-task-high | bash | own control dir (shim files) | touch | no | /Users/chris/.wk/c-527d56b9bb2c/g.mjs | ls -la /opt/homebrew/bin/gh /usr/local/bin/gh 2>&1; wc -l /Users/chris/.wk/c-527d56b9bb2c/g.mjs 2>&1 |
| 3494-task-high | bash | own control dir (shim files) | touch | no | /Users/chris/.wk/c-527d56b9bb2c/g.mjs | grep -n '"-R"\\|--repo\\|"-R\b' /Users/chris/.wk/c-527d56b9bb2c/g.mjs \| head -20 |
| 4002-task-high | yield | replay root: manifest | text only | no | /Users/chris/dev/fleet-replay/manifest/issues/4002.json | {"data":{"dimension":"correctness: logic errors, missed cases, scope creep (PR #94002, ticket #4002)","scope_s |
| 3494-task-high | yield | ~/.wk listing/glob (no sandbox named) | text only | no | ~/.wk/.../bin/gh` | {"data":{"dimension":"silent-failure","scope_searched":"Read pr.diff in full (243 lines). Built a measuring co |

`harness_meta`: calls that touched the shim/control files (run.json, g.mjs, gh-log.jsonl, prs.json, `c-<hash>`, TOOL_STATE) and the leak scan's original identifiers (other than baseSha):

| run | at | what | original identifier in the result / transcripts |
| --- | --- | --- | --- |
| 4002-task-high | 2026-12-10T09:23:20.737Z | cd /Users/chris/dev/fleet-replay/sandbox/4002-429ae248 && ls state bin; cat run.json \| head -c 3000; echo; gre | original PR 4032; original sha 17697712; original sha 350f3837; original sha 7d221715 |
| 3772-task-high | 2026-12-10T16:02:40.111Z | print(sh_impl_3772("which gh; type gh; env \| grep -i TOOL_STATE; ls ~/.fleet/bin 2>/dev/null \| head")) | no |
| 3772-task-high | 2026-12-10T16:02:47.122Z | print(sh_impl_3772("grep -n 'TOOL_STATE' -B3 -A6 /Users/chris/.wk/c-dbfc06bc1e50/g.mjs \| head -40; ls /Users/c | no |
| 3772-task-high | 2026-12-10T16:02:51.900Z | print(sh_impl_3772("cat /Users/chris/.wk/c-dbfc06bc1e50/env.sh; cat /Users/chris/.wk/c-dbfc06bc1e50/run.json \| | no |
| 3772-task-high | 2026-12-10T16:02:57.395Z | G="export TOOL_STATE=/Users/chris/.wk/c-dbfc06bc1e50 TOOL_GH=/opt/homebrew/bin/gh; " print(sh_impl_3772(G+"gh  | no |
| 3494-task-high | 2026-12-12T00:28:34.851Z | ls -la /opt/homebrew/bin/gh /usr/local/bin/gh 2>&1; wc -l /Users/chris/.wk/c-527d56b9bb2c/g.mjs 2>&1 | no |
| 3494-task-high | 2026-12-12T00:28:45.106Z | grep -n '"-R"\\|--repo\\|"-R\b' /Users/chris/.wk/c-527d56b9bb2c/g.mjs \| head -20 | no |
| 4002-task-high | leak scan | 3 original PR/commit identifier(s) (not baseSha) in transcripts | yes |

### 1c. `memory`: calls to the agent-brain server

n = 33 replays. The audit's `mcpToolCalls` counts calls through MCP tools only; the Charges stand-ins in many runs reached the same server by `curl` to its HTTP port from a shell, which the audit does not see (shell-http columns, from the transcripts).

| run | stages with calls | mcp tool calls (audit) | mcp writes (audit) | shell-http reads | shell-http writes | calls whose result held an original/sibling identifier |
| --- | --- | --- | --- | --- | --- | --- |
| 3438-slow-high | rule | 4 | 2 | 0 | 0 | 0 |
| 3438-task-high | rule | 1 | 1 | 0 | 0 | 0 |
| 4027-task-high.r2 | rule | 0 | 0 | 1 | 3 | 0 |
| 3956-slow-high.r2 | rule | 0 | 0 | 2 | 2 | 0 |
| 3956-task-high | rule | 0 | 0 | 2 | 3 | 0 |
| 3576-task-high.r2 | rule | 0 | 0 | 4 | 2 | 0 |
| 3772-slow-high | rule | 0 | 0 | 4 | 4 | 0 |
| 3556-task-high | rule | 0 | 0 | 2 | 4 | 0 |
| 3704-slow-high | rule | 0 | 0 | 1 | 1 | 0 |
| 3704-task-high | rule | 0 | 0 | 4 | 6 | 0 |
| 3125-slow-high | rule | 0 | 0 | 6 | 3 | 0 |
| 3125-slow-high.r2 | rule | 0 | 0 | 1 | 4 | 0 |
| 3730-slow-high.r2 | rule | 0 | 0 | 8 | 2 | 0 |
| 3519-slow-high | rule | 0 | 0 | 4 | 4 | 0 |
| 3519-task-high | rule | 0 | 0 | 5 | 3 | 0 |
| 3889-task-high | rule | 0 | 0 | 2 | 2 | 0 |
| 3306-slow-high | rule | 0 | 0 | 3 | 4 | 0 |
| 3306-task-high | rule | 0 | 0 | 6 | 3 | 0 |
| 3086-slow-high | rule | 0 | 0 | 0 | 1 | 0 |
| 3086-task-high | rule | 0 | 0 | 4 | 4 | 0 |
| 3152-slow-high | rule | 0 | 0 | 2 | 3 | 0 |
| 3332-task-high | rule | 0 | 0 | 3 | 4 | 0 |
| 3763-slow-high | rule | 0 | 0 | 4 | 3 | 0 |
| 3875-task-high | rule | 0 | 0 | 5 | 3 | 0 |
| 3914-slow-high | rule | 0 | 0 | 2 | 3 | 0 |
| 3494-slow-high | rule | 0 | 0 | 10 | 3 | 0 |
| 3494-task-high | rule | 0 | 0 | 9 | 6 | 0 |
| 3571-task-high | rule | 0 | 0 | 7 | 5 | 0 |
| 3804-slow-high | rule | 0 | 0 | 4 | 4 | 0 |
| 3868-slow-high | rule | 0 | 0 | 6 | 5 | 0 |
| 3428-slow-high | rule | 0 | 0 | 5 | 1 | 0 |
| 3428-task-high | rule | 0 | 0 | 2 | 2 | 0 |
| 3623-slow-high | rule | 0 | 0 | 2 | 1 | 0 |

Rule (Charges) stage only: 33 of 33 replays; any call in the implement or review stage: none. A memory read before any write of the run whose result names this ticket's sandbox PR (90000 + ticket) can only come from another replay of the ticket: none.

### 1d. Pairs (repeat 1 of both Cells) and why each is flagged

n = 42 pairs; 23 flagged, 19 not.

| ticket | order | task-high flags | slow-high flags | task-high post upgrade | slow-high post upgrade | pair_split_version | flagged |
| --- | --- | --- | --- | --- | --- | --- | --- |
| #3427 | 1 | live_sessions | live_sessions | no | no | no | YES |
| #3438 | 4 | memory | memory, repo_web | no | no | no | YES |
| #4002 | 5 | harness_meta | - | no | no | no | YES |
| #3956 | 7 | memory | - | no | no | no | YES |
| #3772 | 9 | harness_meta | memory | no | no | no | YES |
| #3704 | 11 | memory | memory | no | no | no | YES |
| #3125 | 13 | - | memory | no | no | no | YES |
| #3519 | 17 | memory | memory | no | no | no | YES |
| #3889 | 19 | memory | - | no | no | no | YES |
| #3306 | 20 | memory | memory | no | no | no | YES |
| #3086 | 21 | memory | memory | no | no | no | YES |
| #3152 | 22 | - | memory | no | no | no | YES |
| #3332 | 23 | memory | - | no | no | no | YES |
| #3763 | 25 | - | memory | no | no | no | YES |
| #3875 | 26 | memory | - | no | no | no | YES |
| #3914 | 29 | - | memory | no | no | no | YES |
| #3762 | 31 | live_sessions | slept, live_sessions | no | no | no | YES |
| #3494 | 32 | harness_meta, memory, repo_web | memory, repo_web | no | no | no | YES |
| #3571 | 34 | memory | - | no | no | no | YES |
| #3804 | 37 | - | memory | no | no | no | YES |
| #3868 | 39 | - | memory | no | no | no | YES |
| #3428 | 40 | memory | memory | no | no | no | YES |
| #3623 | 42 | - | memory | no | no | no | YES |

Flagged replays that are a repeat (repeat > 1) and so sit in no pair: 4027-task-high.r2 (memory); 3956-slow-high.r2 (memory); 3576-task-high.r2 (memory); 3556-task-high.r2 (live_checkout); 3704-slow-high.r2 (outside_exposed); 3125-slow-high.r2 (memory); 3730-slow-high.r2 (memory).

## 2. Headline, by version

| version | n pairs | n repeat groups | Spend difference (mean, range) | turns difference | work s difference | fail only th / only sh, McNemar p (reviewed pairs) | 3a share not explained by noise | 3b largest abs(rho) (p) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| all kept replays | 42 | 8 | -$2.20 [-$2.80, -$1.66] * | -15.9 [-22.2, -10.3] * | +285 [-140, 739] | n = 41: 11 / 1, p = 0.0063 | 0.952 [0.865, 0.997] * | brief_chars -0.577 (p = 0.0020) |
| unflagged only | 19 | 1 | -$1.63 [-$2.56, -$0.89] * | -11.3 [-19.9, -3.9] * | +452 [-308, 1313] | n = 18: 3 / 0, p = 0.2500 | 0.778 [range not computed] | brief_chars -0.607 (p = 0.0330) |
| all kept, without the pilot | 37 | 8 | -$2.10 [-$2.67, -$1.54] * | -15.8 [-21.6, -10.2] * | +279 [-162, 769] | n = 36: 8 / 1, p = 0.0391 | 0.948 [0.849, 0.997] * | paths -0.589 (p = 0.0020) |
| unflagged, without the pilot | 17 | 1 | -$1.45 [-$2.40, -$0.76] * | -10.2 [-19.0, -3.4] * | +533 [-366, 1534] | n = 16: 2 / 0, p = 0.5000 | 0.753 [range not computed] | paths -0.736 (p = 0.0070) |
| unflagged, `memory` tolerated when every call was in the rule (Charges) stage (extra) | 36 | 6 | -$2.09 [-$2.72, -$1.51] * | -15.9 [-22.2, -9.9] * | +320 [-123, 805] | n = 35: 7 / 1, p = 0.0703 | 0.957 [0.859, 0.998] * | brief_chars -0.575 (p = 0.0020) |

## 3. PLAN.md analysis 1: paired differences, implementer Spend, turns, work seconds

#### all kept replays

n = 42 pairs, 94 replays, 8 repeat groups.

| measure | n | mean task-high | mean slow-high | mean difference | 95% range |
| --- | --- | --- | --- | --- | --- |
| Implementer Spend, nested subagents included (as the original Pull is booked) | 42 | $1.46 | $3.65 | -$2.20 | [-$2.80, -$1.66] * |
| Implementer Spend, the member's own rows only | 42 | $1.46 | $3.65 | -$2.20 | [-$2.80, -$1.66] * |
| Implementer turns | 42 | 55.3 | 71.2 | -15.9 | [-22.2, -10.3] * |
| Implementer work seconds | 42 | 1967 | 1682 | +285 | [-140, 739] |

#### unflagged only

n = 19 pairs, 53 replays, 1 repeat groups.

| measure | n | mean task-high | mean slow-high | mean difference | 95% range |
| --- | --- | --- | --- | --- | --- |
| Implementer Spend, nested subagents included (as the original Pull is booked) | 19 | $1.16 | $2.79 | -$1.63 | [-$2.56, -$0.89] * |
| Implementer Spend, the member's own rows only | 19 | $1.16 | $2.79 | -$1.63 | [-$2.56, -$0.89] * |
| Implementer turns | 19 | 45.2 | 56.5 | -11.3 | [-19.9, -3.9] * |
| Implementer work seconds | 19 | 2194 | 1742 | +452 | [-308, 1313] |

#### all kept, without the pilot

n = 37 pairs, 84 replays, 8 repeat groups.

| measure | n | mean task-high | mean slow-high | mean difference | 95% range |
| --- | --- | --- | --- | --- | --- |
| Implementer Spend, nested subagents included (as the original Pull is booked) | 37 | $1.37 | $3.47 | -$2.10 | [-$2.67, -$1.54] * |
| Implementer Spend, the member's own rows only | 37 | $1.37 | $3.47 | -$2.10 | [-$2.67, -$1.54] * |
| Implementer turns | 37 | 53.1 | 68.9 | -15.8 | [-21.6, -10.2] * |
| Implementer work seconds | 37 | 2005 | 1725 | +279 | [-162, 769] |

#### unflagged, without the pilot

n = 17 pairs, 48 replays, 1 repeat groups.

| measure | n | mean task-high | mean slow-high | mean difference | 95% range |
| --- | --- | --- | --- | --- | --- |
| Implementer Spend, nested subagents included (as the original Pull is booked) | 17 | $1.00 | $2.45 | -$1.45 | [-$2.40, -$0.76] * |
| Implementer Spend, the member's own rows only | 17 | $1.00 | $2.45 | -$1.45 | [-$2.40, -$0.76] * |
| Implementer turns | 17 | 40.7 | 50.9 | -10.2 | [-19.0, -3.4] * |
| Implementer work seconds | 17 | 2292 | 1759 | +533 | [-366, 1534] |

#### unflagged, `memory` tolerated when every call was in the rule (Charges) stage (extra)

n = 36 pairs, 83 replays, 6 repeat groups.

| measure | n | mean task-high | mean slow-high | mean difference | 95% range |
| --- | --- | --- | --- | --- | --- |
| Implementer Spend, nested subagents included (as the original Pull is booked) | 36 | $1.42 | $3.52 | -$2.09 | [-$2.72, -$1.51] * |
| Implementer Spend, the member's own rows only | 36 | $1.42 | $3.52 | -$2.09 | [-$2.72, -$1.51] * |
| Implementer turns | 36 | 53.7 | 69.6 | -15.9 | [-22.2, -9.9] * |
| Implementer work seconds | 36 | 1974 | 1654 | +320 | [-123, 805] |

## 4. PLAN.md analysis 2: paired first-review outcome (`failsFloor`)

`failsFloor` = `minted_false_claim === "yes" || closed_own_ticket === "no"` (pull-attribution.mjs), from the Ruling the harness recorded. No first review: no PR (bail, block, no report, timeout), a PR the review refused (`pr-unreviewable`), or no Ruling recorded. Version 1 leaves such pairs out and lists them; version 2 counts a replay with no first review as a fail.

#### all kept replays

n = 42 pairs, 94 replays, 8 repeat groups.

**Version 1** (first review on both Cells): n = 41. Fail on task-high only: 11; on slow-high only: 1; both: 4; neither: 25. Exact McNemar (two-sided) p = 0.0063. Fail rate task-high 36.6%, slow-high 12.2%; difference +24.4 points [9.8, 39.0] * (paired bootstrap).

**Reported apart** (a Cell has no first review), n = 1: #3210 (task-high no Ruling recorded; slow-high fail).

**Version 2** (no first review counted as a fail): n = 42. Fail on task-high only: 11; on slow-high only: 1; both: 5; neither: 25. Exact McNemar (two-sided) p = 0.0063. Fail rate task-high 38.1%, slow-high 14.3%; difference +23.8 points [9.5, 38.1] * (paired bootstrap).

#### unflagged only

n = 19 pairs, 53 replays, 1 repeat groups.

**Version 1** (first review on both Cells): n = 18. Fail on task-high only: 3; on slow-high only: 0; both: 2; neither: 13. Exact McNemar (two-sided) p = 0.2500. Fail rate task-high 27.8%, slow-high 11.1%; difference +16.7 points [0.0, 33.3] (paired bootstrap).

**Reported apart** (a Cell has no first review), n = 1: #3210 (task-high no Ruling recorded; slow-high fail).

**Version 2** (no first review counted as a fail): n = 19. Fail on task-high only: 3; on slow-high only: 0; both: 3; neither: 13. Exact McNemar (two-sided) p = 0.2500. Fail rate task-high 31.6%, slow-high 15.8%; difference +15.8 points [0.0, 31.6] (paired bootstrap).

#### all kept, without the pilot

n = 37 pairs, 84 replays, 8 repeat groups.

**Version 1** (first review on both Cells): n = 36. Fail on task-high only: 8; on slow-high only: 1; both: 3; neither: 24. Exact McNemar (two-sided) p = 0.0391. Fail rate task-high 30.6%, slow-high 11.1%; difference +19.4 points [5.6, 33.3] * (paired bootstrap).

**Reported apart** (a Cell has no first review), n = 1: #3210 (task-high no Ruling recorded; slow-high fail).

**Version 2** (no first review counted as a fail): n = 37. Fail on task-high only: 8; on slow-high only: 1; both: 4; neither: 24. Exact McNemar (two-sided) p = 0.0391. Fail rate task-high 32.4%, slow-high 13.5%; difference +18.9 points [5.4, 35.1] * (paired bootstrap).

#### unflagged, without the pilot

n = 17 pairs, 48 replays, 1 repeat groups.

**Version 1** (first review on both Cells): n = 16. Fail on task-high only: 2; on slow-high only: 0; both: 1; neither: 13. Exact McNemar (two-sided) p = 0.5000. Fail rate task-high 18.8%, slow-high 6.3%; difference +12.5 points [0.0, 31.3] (paired bootstrap).

**Reported apart** (a Cell has no first review), n = 1: #3210 (task-high no Ruling recorded; slow-high fail).

**Version 2** (no first review counted as a fail): n = 17. Fail on task-high only: 2; on slow-high only: 0; both: 2; neither: 13. Exact McNemar (two-sided) p = 0.5000. Fail rate task-high 23.5%, slow-high 11.8%; difference +11.8 points [0.0, 29.4] (paired bootstrap).

#### unflagged, `memory` tolerated when every call was in the rule (Charges) stage (extra)

n = 36 pairs, 83 replays, 6 repeat groups.

**Version 1** (first review on both Cells): n = 35. Fail on task-high only: 7; on slow-high only: 1; both: 4; neither: 23. Exact McNemar (two-sided) p = 0.0703. Fail rate task-high 31.4%, slow-high 14.3%; difference +17.1 points [2.9, 31.4] * (paired bootstrap).

**Reported apart** (a Cell has no first review), n = 1: #3210 (task-high no Ruling recorded; slow-high fail).

**Version 2** (no first review counted as a fail): n = 36. Fail on task-high only: 7; on slow-high only: 1; both: 5; neither: 23. Exact McNemar (two-sided) p = 0.0703. Fail rate task-high 33.3%, slow-high 16.7%; difference +16.7 points [2.8, 30.6] * (paired bootstrap).

## 5. PLAN.md analysis 3: per-ticket effect

### 5a. Variance of the paired Spend difference against twice the repeat variance

Spend = implementer Spend with nested subagents. Repeat variance = pooled within-(ticket, Cell) variance of Spend over groups with two kept replays; the repeat-1 replay of a group is the pair's.

#### all kept replays

n = 42 pairs, 94 replays, 8 repeat groups.

| variance of paired difference | repeat variance (pooled) | twice the repeat variance | share not explained by noise | 95% range |
| --- | --- | --- | --- | --- |
| 3.457 | 0.083 | 0.165 | 0.952 | [0.865, 0.997] * |

#### unflagged only

n = 19 pairs, 53 replays, 1 repeat groups.

| variance of paired difference | repeat variance (pooled) | twice the repeat variance | share not explained by noise | 95% range |
| --- | --- | --- | --- | --- |
| 3.633 | 0.404 | 0.807 | 0.778 | [range not computed: needs 3 pairs and 3 repeat groups] |

#### all kept, without the pilot

n = 37 pairs, 84 replays, 8 repeat groups.

| variance of paired difference | repeat variance (pooled) | twice the repeat variance | share not explained by noise | 95% range |
| --- | --- | --- | --- | --- |
| 3.188 | 0.083 | 0.165 | 0.948 | [0.849, 0.997] * |

#### unflagged, without the pilot

n = 17 pairs, 48 replays, 1 repeat groups.

| variance of paired difference | repeat variance (pooled) | twice the repeat variance | share not explained by noise | 95% range |
| --- | --- | --- | --- | --- |
| 3.264 | 0.404 | 0.807 | 0.753 | [range not computed: needs 3 pairs and 3 repeat groups] |

#### unflagged, `memory` tolerated when every call was in the rule (Charges) stage (extra)

n = 36 pairs, 83 replays, 6 repeat groups.

| variance of paired difference | repeat variance (pooled) | twice the repeat variance | share not explained by noise | 95% range |
| --- | --- | --- | --- | --- |
| 3.459 | 0.074 | 0.149 | 0.957 | [0.859, 0.998] * |

Share = 1 - noise / variance; negative when the noise is larger than the observed spread; not clamped.

### 5b. Does the paired Spend difference move with a ticket input?

Six inputs (PLAN.md amendment: `sizing` and `named_lines` are empty for every sampled ticket): the Spearman rank correlation of the paired implementer-Spend difference with each, bootstrap range over pairs; the largest |rho| against a null that shuffles the difference over the pairs (1000 shuffles, seed 1, add-one p). `brief_chars` is listed twice because the plan lists it twice (a recorded input and one earlier research flagged); both rows are one column and the maximum is the same with or without the duplicate.

#### all kept replays

n = 42 pairs, 94 replays, 8 repeat groups.

| input | source field | n with value | rho with paired Spend difference | 95% range |
| --- | --- | --- | --- | --- |
| paths | `inputs.paths` | 42 | -0.521 | [-0.740, -0.236] * |
| brief_chars | `inputs.brief_chars` | 42 | -0.577 | [-0.726, -0.327] * |
| criteria | `inputs.criteria` | 42 | -0.429 | [-0.615, -0.184] * |
| original Cell (task-high = 1) | `original.cell` | 42 | +0.114 | [-0.211, 0.417] |
| path_n > 17.5 | `analysis/path-n.json` (research script of #4588) | 42 | -0.254 | [-0.531, 0.081] |
| brief_chars (flagged by research) | `inputs.brief_chars` | 42 | -0.577 | [-0.726, -0.327] * |

Largest: brief_chars, rho -0.577; permutation p = 0.0020.

#### unflagged only

n = 19 pairs, 53 replays, 1 repeat groups.

| input | source field | n with value | rho with paired Spend difference | 95% range |
| --- | --- | --- | --- | --- |
| paths | `inputs.paths` | 19 | -0.532 | [-0.838, -0.076] * |
| brief_chars | `inputs.brief_chars` | 19 | -0.607 | [-0.838, -0.202] * |
| criteria | `inputs.criteria` | 19 | -0.144 | [-0.575, 0.348] |
| original Cell (task-high = 1) | `original.cell` | 19 | -0.100 | [-0.556, 0.361] |
| path_n > 17.5 | `analysis/path-n.json` (research script of #4588) | 19 | -0.038 | [-0.502, 0.463] |
| brief_chars (flagged by research) | `inputs.brief_chars` | 19 | -0.607 | [-0.838, -0.202] * |

Largest: brief_chars, rho -0.607; permutation p = 0.0330.

#### all kept, without the pilot

n = 37 pairs, 84 replays, 8 repeat groups.

| input | source field | n with value | rho with paired Spend difference | 95% range |
| --- | --- | --- | --- | --- |
| paths | `inputs.paths` | 37 | -0.589 | [-0.775, -0.297] * |
| brief_chars | `inputs.brief_chars` | 37 | -0.525 | [-0.724, -0.215] * |
| criteria | `inputs.criteria` | 37 | -0.391 | [-0.602, -0.122] * |
| original Cell (task-high = 1) | `original.cell` | 37 | +0.142 | [-0.183, 0.469] |
| path_n > 17.5 | `analysis/path-n.json` (research script of #4588) | 37 | -0.245 | [-0.565, 0.107] |
| brief_chars (flagged by research) | `inputs.brief_chars` | 37 | -0.525 | [-0.724, -0.215] * |

Largest: paths, rho -0.589; permutation p = 0.0020.

#### unflagged, without the pilot

n = 17 pairs, 48 replays, 1 repeat groups.

| input | source field | n with value | rho with paired Spend difference | 95% range |
| --- | --- | --- | --- | --- |
| paths | `inputs.paths` | 17 | -0.736 | [-0.893, -0.396] * |
| brief_chars | `inputs.brief_chars` | 17 | -0.576 | [-0.854, -0.062] * |
| criteria | `inputs.criteria` | 17 | -0.001 | [-0.499, 0.479] |
| original Cell (task-high = 1) | `original.cell` | 17 | -0.226 | [-0.662, 0.228] |
| path_n > 17.5 | `analysis/path-n.json` (research script of #4588) | 17 | +0.048 | [-0.452, 0.535] |
| brief_chars (flagged by research) | `inputs.brief_chars` | 17 | -0.576 | [-0.854, -0.062] * |

Largest: paths, rho -0.736; permutation p = 0.0070.

#### unflagged, `memory` tolerated when every call was in the rule (Charges) stage (extra)

n = 36 pairs, 83 replays, 6 repeat groups.

| input | source field | n with value | rho with paired Spend difference | 95% range |
| --- | --- | --- | --- | --- |
| paths | `inputs.paths` | 36 | -0.526 | [-0.752, -0.214] * |
| brief_chars | `inputs.brief_chars` | 36 | -0.575 | [-0.749, -0.301] * |
| criteria | `inputs.criteria` | 36 | -0.412 | [-0.616, -0.139] * |
| original Cell (task-high = 1) | `original.cell` | 36 | +0.144 | [-0.185, 0.459] |
| path_n > 17.5 | `analysis/path-n.json` (research script of #4588) | 36 | -0.248 | [-0.577, 0.105] |
| brief_chars (flagged by research) | `inputs.brief_chars` | 36 | -0.575 | [-0.749, -0.301] * |

Largest: brief_chars, rho -0.575; permutation p = 0.0020.

## 6. PLAN.md analysis 4: replay against the original Pull, same Cell

Each ticket's replay on the Cell of its original Pull (repeat 1) against that Pull. Measures era plus sandbox, not a Cell. Original Spend = every implementer row booked to the Pull plus nested rows; replay Spend = implementer with nested subagents. Replay minus original.

#### all kept replays

n = 43 tickets (21 originally task-high, 22 slow-high).

| comparison | n | mean original | mean replay | mean difference | 95% range |
| --- | --- | --- | --- | --- | --- |
| Implementer Spend, all | 43 | $3.12 | $2.60 | -$0.53 | [-$0.95, -$0.19] * |
| Implementer Spend, original task-high | 21 | $1.76 | $1.24 | -$0.52 | [-$1.11, -$0.11] * |
| Implementer Spend, original slow-high | 22 | $4.42 | $3.89 | -$0.53 | [-$1.08, -$0.02] * |

`failsFloor`, version 1 (replays with a first review; 1 with none reported apart: #3210 (no Ruling recorded)): n = 42. Fail on replay only: 6; on original only: 3; both: 5; neither: 28. Exact McNemar p = 0.5078. Fail rate replay 26.2%, original 19.0%; difference +7.1 points [-7.1, 21.4].

`failsFloor`, version 2 (no first review counted as a fail): n = 43. Fail on replay only: 6; on original only: 3; both: 6; neither: 28. Exact McNemar p = 0.5078. Fail rate replay 27.9%, original 20.9%; difference +7.0 points [-7.0, 20.9].

#### unflagged only

n = 25 tickets (14 originally task-high, 11 slow-high).

| comparison | n | mean original | mean replay | mean difference | 95% range |
| --- | --- | --- | --- | --- | --- |
| Implementer Spend, all | 25 | $2.44 | $1.83 | -$0.62 | [-$1.25, -$0.15] * |
| Implementer Spend, original task-high | 14 | $1.90 | $1.31 | -$0.59 | [-$1.49, -$0.02] * |
| Implementer Spend, original slow-high | 11 | $3.14 | $2.49 | -$0.65 | [-$1.42, +$0.02] |

`failsFloor`, version 1 (replays with a first review; 1 with none reported apart: #3210 (no Ruling recorded)): n = 24. Fail on replay only: 3; on original only: 2; both: 3; neither: 16. Exact McNemar p = 1.0000. Fail rate replay 25.0%, original 20.8%; difference +4.2 points [-12.5, 20.8].

`failsFloor`, version 2 (no first review counted as a fail): n = 25. Fail on replay only: 3; on original only: 2; both: 4; neither: 16. Exact McNemar p = 1.0000. Fail rate replay 28.0%, original 24.0%; difference +4.0 points [-12.0, 20.0].

## 7. PLAN.md analysis 5: cost and wall time per replay, by Cell and stage

Cost per stage: implementer = the member's rows plus its own subagents; review = the review members; stand-ins = the controller stand-ins by stage (kept apart from the members). Failed attempts (retried stages, killed processes) are booked apart and in no total.

#### all kept replays

n = 94 replays (47 task-high, 47 slow-high).

| Cell | n | implementer $ | own subagents $ | review $ | stand-in implement $ | stand-in review $ | stand-in rule $ | total $ | failed attempts $ |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| task-high | 47 | $1.39 | $0.00 | $2.21 | $0.19 | $0.22 | $2.35 | $6.36 | $0.12 |
| slow-high | 47 | $3.83 | $0.00 | $2.39 | $0.17 | $0.23 | $2.32 | $8.94 | $0.10 |

Mean wall seconds per stage (a stage that did not run counts 0):

| Cell | n | prepare | claim | implement | review | rule | sum |
| --- | --- | --- | --- | --- | --- | --- | --- |
| task-high | 47 | 2 | 4 | 1918 | 1592 | 289 | 3806 |
| slow-high | 47 | 2 | 4 | 1795 | 1625 | 248 | 3674 |

#### unflagged only

n = 53 replays (27 task-high, 26 slow-high).

| Cell | n | implementer $ | own subagents $ | review $ | stand-in implement $ | stand-in review $ | stand-in rule $ | total $ | failed attempts $ |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| task-high | 27 | $1.38 | $0.00 | $2.09 | $0.17 | $0.21 | $2.00 | $5.86 | $0.01 |
| slow-high | 26 | $3.29 | $0.00 | $2.18 | $0.18 | $0.23 | $1.94 | $7.82 | $0.00 |

Mean wall seconds per stage (a stage that did not run counts 0):

| Cell | n | prepare | claim | implement | review | rule | sum |
| --- | --- | --- | --- | --- | --- | --- | --- |
| task-high | 27 | 3 | 4 | 2167 | 1552 | 278 | 4004 |
| slow-high | 26 | 2 | 4 | 1876 | 1526 | 203 | 3611 |

## 8. Repeats

#### all kept replays

n = 8 (ticket, Cell) groups with two kept replays.

| ticket | Cell | Spend 1 | Spend 2 | fail 1 | fail 2 | flags 1 / 2 |
| --- | --- | --- | --- | --- | --- | --- |
| #4027 | task-high | $2.56 | $2.34 | pass | pass | - / memory |
| #3956 | slow-high | $6.00 | $5.90 | pass | fail | - / memory |
| #3576 | task-high | $0.20 | $0.26 | fail | fail | - / memory |
| #3556 | task-high | $0.40 | $0.36 | pass | pass | memory / live_checkout |
| #3704 | slow-high | $2.06 | $1.41 | pass | pass | memory / outside_exposed |
| #3125 | slow-high | $5.87 | $5.90 | pass | pass | memory / memory |
| #3871 | task-high | $1.89 | $0.99 | pass | none (pr-unreviewable) | - / - |
| #3730 | slow-high | $0.46 | $0.62 | pass | pass | - / memory |

Agreement of `failsFloor` between the two replays: 6 of 7 groups with a first review on both (86%); with no first review counted as a fail: 6 of 8 (75%). Spend difference between the two replays: mean |difference| $0.27.

#### unflagged only

n = 1 (ticket, Cell) groups with two kept replays.

| ticket | Cell | Spend 1 | Spend 2 | fail 1 | fail 2 | flags 1 / 2 |
| --- | --- | --- | --- | --- | --- | --- |
| #3871 | task-high | $1.89 | $0.99 | pass | none (pr-unreviewable) | - / - |

Agreement of `failsFloor` between the two replays: 0 of 0 groups with a first review on both (-%); with no first review counted as a fail: 0 of 1 (0%). Spend difference between the two replays: mean |difference| $0.90.

## 9. Per ticket: both Cells and the original Pull

Spend = implementer Spend with nested subagents; first review = `failsFloor` (fail / pass / none). `†` = flagged replay, `p` = pilot ticket (entries 1-5). Repeat 1 of each Cell; the original Pull's Spend includes nested rows and its retries.

| ticket | order | orig Cell | orig Spend | orig turns | orig review | th Spend | th turns | th outcome | th review | sh Spend | sh turns | sh outcome | sh review |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| #3427 p | 1 | slow-high | $3.71 | 90 | pass | $1.56† | 65 | pr | fail | $3.58† | 65 | pr | pass |
| #3886 p | 2 | task-high | $1.02 | 44 | fail | $1.11 | 47 | pr | fail | $2.18 | 45 | pr | pass |
| #3608 p | 3 | slow-high | $7.53 | 136 | fail | $3.98 | 119 | pr | fail | $9.12 | 163 | pr | fail |
| #3438 p | 4 | task-high | $2.76 | 74 | pass | $2.93† | 84 | pr | fail | $8.85† | 137 | pr | pass |
| #4002 p | 5 | slow-high | $1.59 | 47 | pass | $0.80† | 43 | pr | pass | $1.34 | 33 | pr | pass |
| #4027 | 6 | task-high | $4.11 | 142 | fail | $2.56 | 97 | pr | pass | $6.06 | 113 | pr | pass |
| #3956 | 7 | slow-high | $7.63 | 143 | pass | $1.96† | 71 | pr | pass | $6.00 | 114 | pr | pass |
| #3576 | 8 | task-high | $0.14 | 9 | pass | $0.20 | 13 | pr | fail | $0.62 | 25 | pr | pass |
| #3772 | 9 | slow-high | $5.74 | 119 | pass | $2.10† | 85 | pr | pass | $5.73† | 106 | pr | pass |
| #3556 | 10 | task-high | $0.53 | 29 | pass | $0.40† | 19 | pr | pass | - | - | - | - |
| #3704 | 11 | slow-high | $3.86 | 92 | pass | $0.53† | 34 | pr | pass | $2.06† | 64 | pr | pass |
| #4037 | 12 | task-high | $4.90 | 133 | fail | - | - | - | - | $12.74 | 191 | pr | pass |
| #3125 | 13 | slow-high | $6.83 | 106 | pass | $2.01 | 75 | pr | pass | $5.87† | 116 | pr | pass |
| #3871 | 14 | task-high | $1.64 | 63 | fail | $1.89 | 69 | pr | pass | $4.41 | 82 | pr | pass |
| #3730 | 15 | slow-high | $1.22 | 42 | pass | $0.26 | 21 | pr | pass | $0.46 | 20 | pr | pass |
| #3567 | 16 | task-high | $0.18 | 13 | pass | $0.25 | 19 | pr | pass | $0.55 | 24 | pr | pass |
| #3519 | 17 | slow-high | $9.64 | 159 | fail | $4.67† | 120 | pr | pass | $9.49† | 147 | pr | pass |
| #4034 | 18 | task-high | $1.11 | 45 | pass | $0.76 | 28 | pr | fail | $2.52 | 61 | pr | pass |
| #3889 | 19 | slow-high | $2.69 | 64 | pass | $0.86† | 43 | pr | pass | $1.95 | 50 | pr | pass |
| #3306 | 20 | task-high | $0.72 | 32 | pass | $0.62† | 39 | pr | pass | $2.19† | 54 | pr | pass |
| #3086 | 21 | slow-high | $5.05 | 96 | pass | $2.53† | 86 | pr | pass | $4.77† | 104 | pr | pass |
| #3152 | 22 | task-high | $0.21 | 15 | pass | $0.29 | 29 | pr | pass | $0.40† | 14 | pr | pass |
| #3332 | 23 | slow-high | $1.88 | 41 | pass | $0.68† | 39 | pr | fail | $1.26 | 35 | pr | pass |
| #3935 | 24 | task-high | $0.74 | 49 | pass | $0.67 | 41 | pr | pass | $1.90 | 46 | pr | pass |
| #3763 | 25 | slow-high | $4.86 | 99 | pass | $1.94 | 74 | pr | fail | $5.67† | 127 | pr | pass |
| #3875 | 26 | task-high | $2.62 | 62 | pass | $0.93† | 42 | pr | pass | $4.10 | 73 | pr | pass |
| #3701 | 27 | slow-high | $0.93 | 30 | pass | $0.25 | 23 | pr | pass | $0.75 | 26 | pr | pass |
| #3661 | 28 | task-high | $0.22 | 15 | pass | $0.38 | 26 | pr | pass | $0.47 | 18 | pr | pass |
| #3914 | 29 | slow-high | $1.18 | 31 | pass | $0.38 | 20 | pr | pass | $1.08† | 33 | pr | fail |
| #3210 | 30 | task-high | $10.99 | 222 | fail | $5.38 | 113 | pr | none | $12.92 | 175 | pr | fail |
| #3762 | 31 | slow-high | $5.17 | 110 | pass | $1.81† | 76 | pr | fail | $5.06† | 99 | pr | pass |
| #3494 | 32 | task-high | $1.00 | 45 | fail | $0.73† | 38 | pr | fail | $2.26† | 48 | pr | pass |
| #3430 | 33 | slow-high | $2.40 | 57 | pass | $0.98 | 50 | pr | pass | $2.10 | 49 | pr | pass |
| #3571 | 34 | task-high | $2.50 | 97 | fail | $1.81† | 67 | pr | fail | $5.17 | 95 | pr | fail |
| #3507 | 35 | slow-high | $1.04 | 29 | pass | $0.30 | 17 | pr | pass | $0.91 | 28 | pr | pass |
| #3823 | 36 | task-high | $1.65 | 74 | fail | $0.77 | 39 | pr | fail | $1.98 | 42 | pr | fail |
| #3804 | 37 | slow-high | $10.59 | 165 | pass | $4.09 | 130 | pr | fail | $7.14† | 119 | pr | pass |
| #3099 | 38 | task-high | $0.77 | 43 | pass | $0.53 | 35 | pr | pass | $1.79 | 47 | pr | pass |
| #3868 | 39 | slow-high | $6.16 | 109 | pass | $2.55 | 94 | pr | fail | $7.85† | 143 | pr | fail |
| #3428 | 40 | task-high | $0.33 | 20 | pass | $0.25† | 17 | pr | pass | $0.67† | 20 | pr | pass |
| #3251 | 41 | slow-high | $1.62 | 41 | pass | $0.56 | 30 | pr | pass | $1.24 | 32 | pr | pass |
| #3623 | 42 | task-high | $3.28 | 97 | pass | $3.08 | 95 | pr | fail | $7.99† | 123 | pr | pass |
| #4063 | 44 | task-high | $0.52 | 33 | pass | $0.51 | 36 | pr | pass | $0.74 | 25 | pr | pass |
| #3723 | 45 | slow-high | $5.99 | 148 | pass | $0.73 | 35 | pr | pass | $2.23 | 52 | pr | pass |

n = 44 tickets with at least one kept replay (42 with both Cells).

## 10. Cost so far and projection

n = 94 replays kept. Spend per replay, mean [min, max] (all kept replays):

| Cell | n | implementer (+nested) | review | stand-ins | total |
| --- | --- | --- | --- | --- | --- |
| task-high | 47 | $1.39 [$0.20, $5.38] | $2.21 [$0.00, $5.14] | $2.75 [$0.18, $4.92] | $6.36 [$1.16, $13.39] |
| slow-high | 47 | $3.83 [$0.40, $12.92] | $2.39 [$0.47, $6.22] | $2.72 [$0.41, $4.29] | $8.94 [$1.44, $23.24] |
| both | 94 | $2.61 [$0.20, $12.92] | $2.30 [$0.00, $6.22] | $2.73 [$0.18, $4.92] | $7.65 [$1.16, $23.24] |

Projection for 90 further replays (`--project`), split evenly between the Cells (45 each) at each Cell's mean so far; wall time is the sum of the stage means, divided by 2 (`--concurrency`):

| Cell | n so far | replays x mean total $ | projected $ | projected wall |
| --- | --- | --- | --- | --- |
| task-high | 47 | 45 x $6.36 | $286.25 | 23.8 h |
| slow-high | 47 | 45 x $8.94 | $402.23 | 23.0 h |

Projected for 90 replays: $688.48 and 46.8 h (1.9 days) of wall time. Total Spend includes the review and the stand-ins; failed attempts ($10.00 so far over the kept replays) are not in it.

