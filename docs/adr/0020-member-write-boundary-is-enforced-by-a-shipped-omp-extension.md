# 0020 — Member write boundary is enforced by a shipped omp extension

**Status:** Accepted. Ruled 2026-09-29 on #1411 by the maintainer, from a
grilling session. Implemented in `plugin/scripts/member-write-guard.mjs`,
loaded through `plugin/package.json#omp.extensions`. (ADR 0021: the load
itself is measured fail-open on both install routes — `omp plugin doctor`
never imports an extension module — which is why §7's silent-failure finding
stands under the native route too.)
Amended by #2305: the protected set includes the main checkout's HEAD — symbolic ref and commit
Amended by #3853: the protected set is now the main checkout's non-ignored paths plus, for path writers (`write`, `edit`, `ast_edit`), the live Install root, resolved the way the Resolver resolves it on every guarded path-writer call, with no gitignore exemption; a package entry that exists but does not resolve refuses every guarded path-writer call (§5). A `bash` or `eval` write into the Install root is not covered, by design — the `bash`-cwd rule stays the main checkout's — and the instrument re-check detects such a write.
Amended by #4535: the main-checkout root (§6) is the `core.worktree` of the common git dir when its own config declares one, resolved against that dir — a submodule's work tree, from the submodule and from a linked worktree of it — and the parent of `git rev-parse --git-common-dir` otherwise. The run's `.fleet/` stays the workspace's (#3091), also in a submodule: instruments.sh, `main-checkout.mjs` and phase 0's pin-version read all resolve that one directory, never the work tree's top level.
Amended by #4702: §2 and §4 — the `bash` rule reads command text. omp 19.4.0
dropped `bash`'s `cwd` argument, so §4's `input.cwd ?? ctx.cwd` judged a
directory the command does not run in. Every agent §2 guards now opens a `bash`
command with `cd <dir> &&`, `<dir>` a literal existing directory; `input.cwd` is
ignored; an implementer and a fix-applier, each by its definition name or its
own id, are also refused when
`<dir>` is in the main checkout outside `.worktrees/`. The three groups §4
withheld the rule from are held to the form, and may name the checkout. The
leading `cd` is all of the text that is read — a drift guard, not a sandbox — and
outside a git repository, or when git fails, the rule behaves as §4's did.

Amended by #4680: §2's "a top-level session never is" holds for the write
boundary only; a separate extension checks the controller's own task launches.
Amended by #4724: §2 and §4 — a review specialist and refuter, each by its
definition name, are refused a `cd` into the main checkout outside `.worktrees/`
as an implementer and a fix-applier are, and their refusals name the snapshot or
scratch directory, never a worktree. Their definitions declare
`tools: read, grep, glob, bash, edit, write`, which denies them `eval`, the
route the guard does not read.
Amended by #4760: a fleet claim's worktree is `.worktrees/<id>/`, which the
refusals name, not the `.worktrees/<n>-<slug>/` this record writes; and an
implementer is recognised by `impl-<id>`, `<id>` a ticket id (`<n>` or `L<n>`),
not by digits alone.

## Context

The `task` tool has no per-dispatch working directory. A fleet member
inherits the controller's session cwd, which is the main checkout, not the
worktree it was claimed. `write`, `edit` and `ast_edit` resolve a relative
path against that cwd, so a member that writes `plugin/scripts/foo.mjs` edits
the tree the controller and every other member read their instruments from.
The agent bodies and `run-team` prompts said so at length. Members kept doing
it: #1727 recorded four occurrences in one run, none caught by any fleet
mechanism.

Three routes were weighed.

1. **Harness isolation** (`isolated: true`, `isolation: worktree`). Refuted by
   #1315 on omp: an isolated member works in `~/.omp/wt/<hash>`, ignores the
   claimed worktree, and on completion patch-applies its changes into the
   session cwd, which is the controller's main checkout. That moves the spill
   rather than stopping it. ADR 0005's forbidden `isolation` key stays
   forbidden. The Claude-side option is moot, since omp is the only harness
   (ADR 0014).
2. **A per-dispatch `cwd` field.** It does not exist in omp, and has been
   requested upstream as can1357/oh-my-pi#13754. Even once it lands, an
   absolute path into the main checkout bypasses it.
3. **A `tool_call` extension.** Chosen. Measured 2026-09-29 on omp 18.4.3 in
   a sandbox repo:
   - `ctx.agent` is `{kind:"sub", id:"impl-9999", name:"fleet-implementer",
     depth:1, parentId:"Main"}`. `id` is the task item's `name`, and `name`
     is the agent definition's name.
   - `ctx.cwd` is the repo root. `event.input.path` arrives raw, so the
     handler resolves it against `ctx.cwd` itself.
   - Returning `{block: true, reason}` stops the call, and the member sees
     the reason as the tool's error.

## Decision

1. **The plugin ships `member-write-guard` as an omp extension.** It refuses
   a call and never rewrites one. The reason names the resolved path and tells
   the member to re-issue it with an absolute path under its worktree,
   `.worktrees/<n>-<slug>/`.
2. **Who is guarded.** A subagent whose `ctx.agent.name` starts with
   `fleet-`, or a subagent whose `ctx.agent.parentId` matches
   `^(impl|fix-pr|review-pr|finisher-pr)-\d+(-[a-z])?$`: a fleet member's
   child, which carries a generic definition name. Nothing else is guarded,
   and a top-level session never is. The extension loads in every omp session
   on the box, so unrelated subagents in other repos must stay unaffected.
3. **Path-writer rule, for everyone in 2.** A `write`, `edit` or `ast_edit`
   target is resolved with `path.resolve(ctx.cwd, p)`. The call is refused
   when that path lies inside the main checkout and `git check-ignore` says it
   is not ignored. `.worktrees/`, `.fleet/` and `.agent-brain/` are ignored in
   a fleet repo, so worktrees, run state and agent-brain's `memory-proxy`
   cache stay writable. For `edit` the targets are the section headers, omp's
   derived `path`/`paths`, any `MV` destination, and apply_patch-mode file
   headers.
4. **Bash-cwd rule, for `fleet-implementer` and `fleet-implementer-alt`
   only.** Fix-appliers are included, since they are dispatched as
   `fleet-implementer`. A `bash` call is refused when `input.cwd ?? ctx.cwd`
   lies inside the main checkout outside `.worktrees/`. Command text is never
   parsed. The rule is withheld from three groups, which get only rule 3:
   - Review specialists and refuters are *required* to run `pwd` first from
     the inherited cwd and `cd` inside the command (`cwd-isolation-pins.mjs`).
   - The finisher runs `worktree-audit.sh`, `gh` and `git worktree add`
     without a `cwd`, and its only repo write is a detached worktree under
     `<scratch>`.
   - Children follow ad-hoc briefs.
5. **When the guard cannot decide.** If `ctx.cwd` is in no git repository,
   the call is allowed. If git fails while resolving the main checkout or
   answering `check-ignore`, the call is blocked, and the reason names the
   failure. A gitfile that points at a missing git dir is a failure, not "no
   repository".
6. **The main-checkout root** is the parent of `git rev-parse
   --git-common-dir`, via `git-env.mjs`'s `gitEnv()` and
   `mainCheckoutDirFromGitCommonDir()`: the work tree, which a symlinked
   `.git` does not move. (Amended by #3091: it is no longer the rule
   `fleet-tick.mjs` resolves the run's workspace with, which follows a
   symlinked `.git` to its git dir.) It is never `--show-toplevel`, which
   answers a worktree's own root from inside one, and never an unscrubbed
   env (#1599). Paths are compared after symlink resolution.
7. **Distribution.** `plugin/package.json` carries `"name": "@feigi/fleet-ctl"`
   and `"omp": {"extensions": ["scripts/member-write-guard.mjs"]}`. Every
   install places the plugin at the scope's
   `plugins/node_modules/@feigi/fleet-ctl`, and the extension loader imports
   it from `package.json#omp.extensions`. As ruled, the route was the
   marketplace install (omp's `docs/plugin-manager-installer-plumbing.md`:
   the `MarketplaceManager` install path, distinct from
   `PluginManager.install()`'s npm/git/link path — the one that validates a
   declared extension initialises and rolls back the install on failure), and
   a marketplace install carries no such check: a load failure is instead
   captured per-path at runtime (`docs/extension-loading.md`) and does not
   stop other extensions or abort the session — the guard simply does not
   load, silently, which is part of why #2210's detection backstop exists.
   ADR 0021 replaced that route with the npm package and `omp plugin link`,
   and measured the load fail-open there too (Status). There is no
   project-scoped `.omp/extensions/` copy. The version is the release tag's
   published semver (ADR 0021 §Decision 6); rollout is `omp plugin install
   @feigi/fleet-ctl@latest` and a session restart (README, Installation).

## Consequences

- **The guard and #2210 protect one set:** the main checkout's non-ignored
  paths, which is what its `git status` shows dirty. The guard prevents
  writes to that set through `write`/`edit`/`ast_edit`; #2210 detects
  whatever reaches it another way. A repo that runs the fleet must ignore
  `.worktrees/`, which `reap.sh`, `release-ticket.sh` and `worktree-audit.sh`
  already assume. Otherwise every worktree write is refused, and the reason
  says the path is not gitignored.
- **Not covered, by design:**
  - Relative reads, which read the wrong tree but write nothing.
  - `eval`, which #2210 covers.
  - A `bash` command that writes into the main checkout from an allowed cwd.
  - A session whose cwd is in no repository.
- **The child clause measured at depth 2** (omp 18.4.3, #1411's acceptance
  smoke). A `task` child spawned by a member named `impl-4243` reported
  `id: "impl-4243.Child"` and `parentId: "impl-4243"`, and the guard refused
  its relative write. A grandchild's `parentId` would be that dotted id, so it
  is not guarded. The shipped `fleet-implementer` declares no `spawns`, so omp
  disables its `task` and `eval` spawning today: the clause binds as soon as
  a member definition may spawn.
- **Fail-closed cost.** omp blocks a call whose `tool_call` handler throws or
  times out. The handler therefore returns before any I/O for every agent
  outside rule 2, and its scope check does not throw on a malformed
  `ctx.agent`.
- **Prose keeps the rule and loses the mitigation.** The agent bodies and the
  fix-applier prompt keep the absolute-path rule, the session-root fact, and
  one sentence on what a refusal means. The incident narratives and the
  by-hand detection and recovery steps are gone. The `eval` paragraph stays,
  because `eval` is unguarded.
