# fleet-ctl

The agent fleet: a `run-team` controller, a merge bot, a PR reviewer, and the
ticket pipeline they share. Ships as the omp.sh extension package
`@feigi/fleet-ctl`.

## Installation

Shipped scripts run under your own `node`, and need at least the version
`engines.node` in [`package.json`](package.json) declares — `>=20.11.0`
today, swept against the shipped tree by `node-floor-sweep.test.mjs`.
`.nvmrc` pins the dev/CI runtime the suite is verified against, a separate,
higher pin, not the floor
([ADR 0010](docs/adr/0010-the-node-pin-stays-exact-and-a-bot-moves-it.md)).

Supported platforms: macOS, Linux, and Windows via WSL. Native Windows is not
supported ([ADR 0009](docs/adr/0009-supported-platforms-are-macos-linux-wsl.md)).

Three install-time preconditions, operator-set. The first: `modelRoles.slow|task|smol`
pointing at models this install has — the fleet's tier routes (ADR 0011,
ADR 0014, ADR 0021). Set them in `config.yml`, in the directory
`omp config path` prints; `omp models` lists the models this install has:

```yaml
modelRoles:
  slow: <provider>/<model>
  task: <provider>/<model>
  smol: <provider>/<model>
```

The second: `task.maxRecursionDepth` of at least 2. `fleet-review-runner` runs
one generation below the controller and spawns its specialists, refuters,
snapshot and test-run agents one more below that, which omp
refuses at a depth of 1 — and omp reads 1 on a machine that never set it (measured
on omp 19.4.9). Phase 0 reads the
value live, fails its `recursion-depth` step below 2 and prints a `NEED` line, and
never writes it; set it once in the same `config.yml`
(`omp config get task.maxRecursionDepth` shows the value in force):

```yaml
task:
  maxRecursionDepth: 2
```

or with `omp config set task.maxRecursionDepth 2`.

The third: `task.capEffortAtParent` off. It is on by default, and omp 19.8.5 or
later then caps a subagent at the thinking level of the session that spawned it:
the review specialists run at `fleet-review-runner`'s `low`, a member no higher
than the controller, and nothing reports it. Phase 0 reads the value live, fails
its `effort-cap` step unless it is `false` and never writes it. **A run needs omp
19.8.7 or later**, the first with the setting. Set it one of these ways:

- Globally, which affects every omp session on the machine:
  `omp config set task.capEffortAtParent false`.
- For one omp process, by starting it with `PI_CONFIG_FILES` naming an overlay
  file that holds the block below. The gate sees this. It does not see an
  `omp --config` flag or an in-session `cfg://` write.
- In the project's `.omp/config.yml`, committed or git-excluded. Otherwise, adding
  it mid-run trips the main-checkout dirty hold.

```yaml
task:
  capEffortAtParent: false
```

Behind a proxy, set one more, on omp 19.4.3 or later: `eval.envPassthrough.names`
listing every proxy variable your shell sets, in upper and lower case. Phase 0 runs
from an omp eval cell, and omp starts that kernel with a reduced environment that
drops the shell's proxy variables, so without them a `git fetch` from an HTTPS
`origin` cannot connect and the first `gh` call fails with
`dial tcp … i/o timeout`. Add `SSL_CERT_FILE` and `NODE_EXTRA_CA_CERTS` only if the
proxy re-signs TLS. `env | cut -d= -f1 | grep -i '_proxy$'` prints the names of the
variables the shell sets, without their values;
each name it prints must appear in `omp config get eval.envPassthrough.names`:

```yaml
eval:
  envPassthrough:
    names: [HTTPS_PROXY, https_proxy, HTTP_PROXY, http_proxy, NO_PROXY, no_proxy, ALL_PROXY, all_proxy]
```

```
omp plugin install @feigi/fleet-ctl
~/.omp/plugins/node_modules/@feigi/fleet-ctl/scripts/fleet-run tier-roles.mjs --check --in-flight 5
```

Working on the plugin itself (this checkout): link the package instead, so
agent and command edits take effect without a reinstall —
`omp plugin link <checkout>/plugin`. A linked root outranks every installed
copy of the same names until you `omp plugin uninstall @feigi/fleet-ctl`, so keep
it to the box you develop on. A fleet run refuses a linked root, so uninstall
the link and install the package before running the fleet.

`@feigi/fleet-ctl` is the npm package the fleet publishes on every release —
the `@feigi` scope is the collision guard (only its owner can publish under
it). Publishing authenticates via [npm trusted publishing](https://docs.npmjs.com/trusted-publishers/)
(OIDC, no stored token): `@feigi/fleet-ctl` must exist on the registry and have
this repo's `release.yml` configured as its Trusted Publisher before the
first automated release — see ADR 0021, Consequences, for the one-time
bootstrap. Until then the release job fails at its publish step and the
install above answers 404. Background:
[`docs/adr/0006-rename-to-fleet-ctl.md`](docs/adr/0006-rename-to-fleet-ctl.md).

The plugin also ships an omp extension, `member-write-guard`, which refuses a
fleet member's write into the main checkout, its `write`/`edit`/`ast_edit`
into the Install root, the installed plugin the fleet executes, and its `bash`
command unless it opens with `cd <dir> &&`
([ADR 0020](docs/adr/0020-member-write-boundary-is-enforced-by-a-shipped-omp-extension.md)).
A second one, `launch-guard`, acts only in a run's controller session: it
refuses a `task` call naming a fleet member the run ledger does not hold as
live, or a name that session already holds a transcript of.
An existing install picks up a new release with `omp plugin install
@feigi/fleet-ctl@latest` and a session restart; extensions load only at
session start. Earlier releases placed `~/.fleet/bin/fleet-run`; nothing calls
it now, so delete it once no worktree claimed before the upgrade remains.

## Quickstart

Before a repository's first run, set it up as
[`docs/requirements.md` §2](docs/requirements.md#2-your-repository) says: its
labels (§2.4), its `.gitignore` (§2.5) and its GitHub settings (§2.6).

Optionally, run `/fleet-ctl:setup` there first. It derives the repository's
Recipe and asks you the label and CI-workflow questions in one sitting, which
the first run would otherwise stop to ask; `/fleet-ctl:setup recipe`,
`labels` or `ci-workflows` reopens one of them. Type the whole name: omp's own
`/setup` is a different command.

Start a fleet run over the `ready-for-agent` queue — implementers and reviewers
(optional arguments: the In-flight bound, default 5; and Merging, `merge` or
`no-merge`, default `merge`),
plus one merge bot, which `no-merge` leaves out so that the maintainer merges
each PR the fleet takes as far as `ready-to-merge`:

```
/skill:run-team [in-flight] [merge|no-merge]
```

`run-team` is invoke-only: the model never starts it. In the `/` picker, type
`/team`, `/run-t…`, or `/skill:run` to find it, or type the invocation above
directly.

This runs `next-ticket` (claim and size a ticket), `review-and-fix` (review a
PR, apply recommended actions, push, report), and `run-merge-bot`
(rebase, wait green, merge) as one coordinated fleet. Each is also invocable
on its own:

- `/review-and-fix [pr-number]` — review a PR, apply recommended
  actions, push; standalone it then watches checks until green.
- `/fleet-ctl:setup [recipe|labels|ci-workflows]` — optional: settle the
  repository's Recipe, Label map and CI selector in one sitting.
- `/run-merge-bot` — merge every `ready-to-merge` open PR in
  numeric order.
- `next-ticket` skill — pick a ready ticket by intent rather than number,
  implement it, and open a PR rebased on `origin/main`.
- `sizing-a-ticket` skill — decide how much process a ticket needs before
  implementing it.

Run the test suite from the repo root — the glob only expands there, and a
wrong directory silently exits 0 with zero tests run:

```
node --test tests/*.test.mjs
```

## How it works

`/skill:run-team` is a **controller** running in your own main thread —
never a subagent — that turns one repo's `ready-for-agent` issues into
merged PRs by dispatching fresh, short-lived members: implementer, reviewer,
finisher, merge bot. Standalone commands (`review-and-fix`, `run-merge-bot`,
the `next-ticket` skill) run the same roles one ticket/PR at a time, with no
controller above them. Full design rationale:
[`docs/specs/2026-07-22-run-team-agent-fleet-design.md`](docs/specs/2026-07-22-run-team-agent-fleet-design.md);
the loop's current shape, drawn below, is the slot-based design in
[`docs/specs/2026-09-24-slot-based-fleet-loop-design.md`](docs/specs/2026-09-24-slot-based-fleet-loop-design.md)
(ADR 0012/0013), its slot gate replaced by the In-flight bound
([ADR 0031](docs/adr/)).

Every box below is documented on its own page under
[`docs/components/`](docs/components/README.md). Solid arrows are work
flowing forward; dashed arrows are wakes or feedback; an edge labelled
`tick:` is the action `fleet-tick.mjs` prints after every wake, which the
controller then executes. An edge labelled `controller:` is the
controller's own direct decision off a gate condition — dispatching the
finisher, splitting on the CI check job's result, and reaping on the merge
bot's Pass report are all this kind, never a `tick:`-printed row.

```mermaid
flowchart TD
    ISSUE(["GitHub issue<br/>label: ready-for-agent"]) -->|"candidates.mjs scan,<br/>oldest first"| SL

    subgraph SUPPLY["Supply &amp; Shortlist — shortlist.mjs"]
        SL["Shortlist<br/>.fleet/shortlist.json"]
    end

    SL -->|"tick: PULL #N<br/>(In flight below the bound)"| JUDGE{"Pull &amp; Claim<br/>judge one ticket"}
    JUDGE -->|"relabel: needs-triage /<br/>ready-for-human"| OUT(["leaves the loop,<br/>needs a human"])
    JUDGE -->|"exclude: behind-pr#N /<br/>behind-issue#N"| SL
    JUDGE -->|"staleness.mjs: provably fixed<br/>(close, next entry)"| FIXED(["closed, citing<br/>the fixing commit"])
    JUDGE -->|"claim: worktree + branch +<br/>in-progress (claim-ticket.sh)"| IMPL

    subgraph IMPLSUB["Implementer — fleet-implementer-&lt;cell&gt;"]
        IMPL["build the ticket<br/>tier-check.mjs verifies dispatch"]
    end
    IMPL -->|"reports PR # + head SHA"| PR(["PR open, closes the issue"])

    PR -->|"tick: DISPATCH review PR#N"| REVIEW

    subgraph REVIEWSUB["Reviewer — fleet-review-runner"]
        REVIEW["snapshot → specialists → verifier<br/>→ fix-applier"]
    end
    REVIEW -->|"push"| CI{"CI check job"}
    CI -->|"tick: DISPATCH fix-pr PR#N<br/>(check job failure)"| REVIEW
    CI -->|"controller: check green necessary,<br/>not sufficient — gate is review<br/>returned + fix-applier reported"| FINISH
    REVIEW -->|"controller: fix-applier reports<br/>no-op → dispatch finisher<br/>(no new CI run)"| FINISH

    subgraph FINISHSUB["Finisher — fleet-finisher"]
        FINISH["audit worktree, confirm deferrals,<br/>re-run acceptance mutation"]
    end
    FINISH -->|"exactly one release<br/>label present"| RTM(["ready-to-merge label"])
    RTM -->|"tick: DISPATCH merge-bot<br/>(first label seen)"| MB

    subgraph MERGEBOTSUB["Merge bot — run-merge-bot, one Pass"]
        MB["dispatched on first<br/>ready-to-merge label"]
        MB --> REBASE["rebase onto main"] --> GATE["merge-gate.mjs<br/>green twice"] --> MERGE["gh pr merge"]
        REBASE -.->|"conflict"| CONFLICT["conflict-hold:#pr"]
        CONFLICT -.->|"tick: DISPATCH fix-pr PR#pr<br/>(rebase via implementer)"| MB
    end
    MERGE --> MERGED(["PR merged"])
    MERGED -.->|"a merge brings In flight<br/>below the bound"| SL

    MERGEBOTSUB -.->|"controller: reap.sh on the Pass report<br/>(even a Pass that merged nothing)"| REAP["Reaping &amp; Liveness"]
    REAP -.->|"worktree/branch freed"| SL

    HEART["Heartbeat<br/>fleet-heartbeat.mjs"] -.->|"no wake fires:<br/>level-check wakes the tick"| JUDGE

    CORR(["reviewer/finisher files a<br/>correction ticket"]) -.->|"needs-triage,<br/>then triage promotes"| ISSUE
```

No batching and no maintainer queue: the controller keeps an ordered
**Shortlist** and performs a **Pull** the instant the In-flight count is below the bound —
one ticket judged, then claimed, relabelled by cause, or excluded
([Supply & Shortlist](docs/components/supply-and-shortlist.md),
[Pull & Claim](docs/components/pull-and-claim.md)). Every Pull dispatches at
the run's Baseline Cell
([Tier routing](docs/components/tier-routing.md)). Reviews and the merge bot
run off the controller's own turn, as background members it reacts to
rather than waits on
([Reviewer](docs/components/reviewer.md),
[Finisher](docs/components/finisher.md),
[Merge bot](docs/components/merge-bot.md)). One `fleet-tick.mjs` call per
wake records what happened and recomputes every role's deficit against
`.fleet/ledger.md` — the same reconcile a drained Shortlist's own heartbeat
re-triggers when no event would otherwise fire
([Ledger & Cockpit](docs/components/ledger-and-cockpit.md),
[Reaping & Liveness](docs/components/reaping-and-liveness.md)).

## Documentation

- [`docs/requirements.md`](docs/requirements.md) — trying it on your own
  repo: what the repo, the machine, and the team's process must satisfy,
  and the pre-flight checks run-team runs at the start of a run.
- [`CONTEXT.md`](CONTEXT.md) — glossary: the vocabulary (claims, worktrees,
  releases, the merge gate, dispatch, tiers) this repo's artefacts share.
- [`docs/components/`](docs/components/README.md) — one page per
  fleet-ctl component: what it's for, how it works, and the opinionated
  design choices behind it.
- [`docs/adr/`](docs/adr) — accepted architecture decisions and the
  measurements behind each one.
- [`docs/specs/`](docs/specs) — design docs including the fleet, the
  cockpit, the reviewer's read rules, and member-outcomes instrumentation.
- [`docs/agents/`](docs/agents) — how the engineering skills consume this
  repo's domain docs, plus the triage-label and issue-tracker mappings.

## License

Apache-2.0 — see [`LICENSE`](LICENSE) and [`NOTICE`](NOTICE).
