# 0040 — `task.maxRecursionDepth` of at least 2 is a phase-0 gate

**Status:** Accepted. Decided in the brief of #4585. Adds a second Install-time precondition beside `modelRoles` (ADR 0011, ADR 0014, ADR 0021); follows ADR 0031 § 7's rule that the fleet reads such a setting and never writes it. Unlike the `task.maxConcurrency` notice of § 7, this one holds.

Amended by ADR 0042: the Install-time precondition has a third setting, `task.capEffortAtParent` off, gated by its own step.
Amended by #4568: the fix-applier no longer nests, since it dispatches no refuter; the gate stands for `fleet-review-runner`.
Amended by #4601: a value that cannot be read fails the step naming the cause alone, with no `NEED` line, since setting it would not cure the read; a value that is no integer keeps the `NEED`.

## Context

The fleet nests agents two generations deep: the controller dispatches `fleet-review-runner` and `fleet-fix-applier` at depth 1, and the runner dispatches its specialists, refuters, snapshot and test-run agents at depth 2, as the fix-applier does its refuters. omp's `task.maxRecursionDepth` caps the generations a session may spawn. Measured 2026-12-09 on omp 19.4.9: `omp config get task.maxRecursionDepth --json` answers `value: 1` with `description` "Subagent generations allowed, counting from this session: 0 disables subagents entirely, 1 lets this session spawn but not its subagents", and the agent directory's `config.yml` carries no key for it. omp's own refusal text, present in the installed binary, is "Cannot spawn another agent at task depth ${depth}; maximum depth is ${max}."

At 1, every review runner fails at its first fan-out, and every fix-applier at its first refuter. Nothing in phase 0 read the setting: the `tier-roles` step covers model routes and the `task.maxConcurrency` notice only, and preflight caches its pass. A fresh machine therefore failed every review with no pointer to the cause.

## Decision

1. **A phase-0 step, `recursion-depth`, straight after `tier-roles`** and before any dispatch. It reads `task.maxRecursionDepth` live with the merged `omp config get <key> --json`, the read `tier-roles.mjs` makes (`readOmpConfigValue`). The verdict is a pure function of the read value or read failure (`recursionDepthVerdict` in `tier-roles.mjs`, beside `semaphoreNotice`).
2. **2 or more, or a negative value (omp's unlimited), is `ok`** and prints no `NEED`. **0 or 1 is `failed`**: the output names the setting, the required 2 and the consequence, and carries `NEED raise-recursion-depth`; the script exits 3.
3. **A value that cannot be read — omp failing, or not answering within 10 seconds — or is not an integer, fails the same way**, naming the cause. A gate that cannot read the setting cannot certify it. (A default of the brief, open to the maintainer's veto in review.)
4. **It holds.** The step is in the receipt's ordered step list, so the tick's dispatch gate holds every dispatching row while it is `failed` or `pending`, or absent from a receipt an older phase 0 wrote, `PHASE0-INCOMPLETE` naming it. A failed step re-runs on resume, so a re-run after the maintainer has raised the setting turns it `ok` with no new `NEED`. An `ok` one re-runs on resume too, as `alarm` does: a pass carried from earlier in the run would miss a setting lowered, or an omp upgrade that changed the default, since.
5. **The fleet never writes it.** Like `modelRoles`, it is session-wide: a run that wrote it would change every other session on the machine to dispatch its own members. The `NEED` tells the maintainer to set it once in omp config.

## Alternatives rejected

- **A preflight check.** Preflight caches its pass keyed to a hash of the check set, so a setting changed afterwards would go unseen.
- **A `tier-roles` notice.** A notice never holds, and a run that dispatches into depth 1 wastes every review.
- **Requiring more than 2.** The fleet nests the controller, then a runner or fix-applier, then their specialists and refuters, and no deeper.

## Consequences

- The Install-time precondition is now two settings: `modelRoles.slow|task|smol` and `task.maxRecursionDepth` of at least 2 (CONTEXT.md, README).
- `docs/research/omp-review-offturn.md` quoted a default of 2 from omp's docs on 18.3.0; the live value on 19.4.9 contradicts it, and the file carries that note. omp's own default is not a fleet-ctl change.
