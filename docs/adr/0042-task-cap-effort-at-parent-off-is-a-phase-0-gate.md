# 0042 — `task.capEffortAtParent` off is a phase-0 gate

**Status:** Accepted. Decided in the brief of #4731. Adds a third Install-time precondition beside `modelRoles` (ADR 0011, ADR 0014, ADR 0021) and `task.maxRecursionDepth` (ADR 0040), and follows the rule of those: the fleet reads the setting and never writes it.

## Context

omp 19.8.5 and later cap a subagent at the thinking level of the session that spawned it, its agent definition's level included, and after a revive. The cap is on by default; `task.capEffortAtParent`, which turns it off, arrived in 19.8.7 (`packages/coding-agent/CHANGELOG.md` of `can1357/oh-my-pi` on github.com, which cannot be settled from this repo). No phase-0 step read it.

`fleet-review-runner` is declared `low`, so its `high` and `medium` specialists all ran `low`, and the review still reported `completed`; #4731 records that from the transcripts of the first reviews of PRs #4728 and #4729. A controller below a member's declared level caps the member too, and a replacement is capped the same way. The refuters, snapshot and test-run agents declare `low` and lose nothing.

## Decision

1. **A phase-0 step, `effort-cap`, straight after `recursion-depth`** and before any dispatch. It reads `task.capEffortAtParent` live with the merged `omp config get <key> --json`. The verdict is a pure function of the read value or read failure (`effortCapVerdict` in `tier-roles.mjs`).
2. **`false` is `ok`** and prints no `NEED`. **`true` is `failed`**: the output names the setting and the consequence, and carries `NEED disable-effort-cap` with the command; the script exits 3.
3. **A value that cannot be read, or is no boolean, fails too**, naming the cause (ADR 0040 decision 3). An omp that does not know the setting is told to upgrade to 19.8.7, which makes that the oldest omp a run starts on; releases before 19.8.5 have no cap and are refused as well, to avoid a version check. These failures carry no `NEED`: setting the value would not cure them. (Defaults of the brief, open to the maintainer's veto in review.)
4. **It holds**, as `recursion-depth` does: the step is in the receipt's ordered step list, and a resumed run reads again, never carrying an earlier `ok`.
5. **The fleet never writes it**, in omp config or as a session override.

## Alternatives rejected

- **A session-only override written by the controller.** An exception to the rule that a run never writes an Install-time precondition.
- **`^model:level` tags.** omp exempts only a model a user tags in the composer, not agent definitions or fleet spawns.
- **A `tier-roles` refusal.** CI runs `tier-roles.mjs --check` on an omp that lacks the setting.
- **Raising the review runner's level.** It would not help a member capped by the controller.

## Consequences

- The Install-time precondition is three settings (`CONTEXT.md`, README).
- The gate reads what `omp config get` reads: global and project config and `PI_CONFIG_FILES` overlays, not a `--config` flag or an in-session `cfg://` write. A maintainer who turns the cap off only by one of those two is still refused.
- Nothing checks a specialist's resolved level after dispatch; that would be its own change.
