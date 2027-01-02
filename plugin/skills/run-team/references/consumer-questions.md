# The Label map and CI selector questions

Label names in this file are roles; the Label map gives the string to type; a member never derives the map.

How to ask each question, write its answer and handle a live run's refusal.
`run-team` phase 0, `next-ticket`, `review-and-fix` and `/fleet-ctl:setup`
read this file; each keeps what is its own — when it runs the derivation and
what it runs after the answer. Only the session the maintainer is talking to
asks: a dispatched member never derives a record and never asks.

## The Label map question

`label-map.mjs ensure` exiting 3 printed the question payload, one JSON
object, and wrote nothing. **Ask once, as one question, and wait.** The
payload holds `certain`, the roles already settled (role → string),
`uncertain`, one entry per role to ask about:
`{role, suggestion, origin, candidates, exists, was, claimedBy}`, and
`tableFile`, the path of the repository's triage-label table, the file the
reasons below name. It is the payload's string, read from the echoed payload,
never a path you spell yourself. Put it to the maintainer as one question
listing each uncertain role, its suggestion, why, and the alternatives
(`candidates`, the near matches the tracker has). The why, by the entry:

- `origin` `table`, `exists` false — `declared in <tableFile> but not in the tracker`
- `origin` `table`, `exists` true — `declared more than once in <tableFile> with different labels; the first is the suggestion`
- `origin` `near-match` — `near match in the tracker`
- `origin` `default`, `exists` true — `the default and a near match are both in the tracker`
- `origin` `default`, `exists` false — `nothing found — the default, to be created`
- `origin` `gone` — `was <was> when cached; gone from the tracker (renamed or deleted?) — name the label to use`; its `suggestion` is null, never the vanished string

Any other entry carrying `was` takes the prefix `was <was> when cached, now
gone from the tracker; `, and one carrying `claimedBy` the prefix `your
earlier answer <string> is now <role>'s in <tableFile>; ` when its `by` is
`table`, `your earlier answer <string> is now <role>'s label (its default); `
when it is `default`. End the question with: reply `defaults` to accept every
suggestion, or name `<role>=<label>` for any you want otherwise — a role with
no suggestion must be named; labels that do not exist are created on your
confirmation.

## Writing the Label map

Run `~/.omp/plugins/node_modules/@feigi/fleet-ctl/scripts/fleet-run label-map.mjs set --create` with the reply:
`--accept-suggestions` for `defaults`, and each `<role>=<label>` the
maintainer named. Exit 0 prints the map it wrote; exit 1 is a refusal naming
the role and the rule, nothing written and nothing created — put it to the
maintainer and ask again. Exit 4 is no refused answer but **A live run**,
below. In the same reply, tell the maintainer how to make the answer
permanent: add or edit the role's row in the file the payload's `tableFile`
names, the role in the first cell and the string in the second. The plugin
never writes that table, so neither do you. Exit 2 of `set` is no question: a
pair it could not read (an unknown role, a malformed pair, a role answered
twice), no repository, `gh` could not create or list a label — what it
printed names any label it created before it — or the cache not readable or
writable. Show the maintainer what it printed and stop, as for a derivation
that failed.

## The CI selector question

`ci-workflows.mjs ensure` exiting 3 printed the question payload, one JSON
object, and wrote nothing. **Ask once, as one question, and wait.** The
payload holds `reason` (`no-cache`; `drift` when a selector exists whose
candidates no longer match; `asked` when a current selector was asked about),
`preselected` (the selector's paths that are still candidates, else empty) and
`candidates`, one record per workflow file: `{path, name, on, jobs}`, its
top-level `name:`, its `on:` block exactly as written and its job keys. Put it
to the maintainer as one question: list each candidate with those three, say
that nothing was read out of `on:` — a file that runs on `push` alone gates
through its branch's push runs, which only the maintainer can tell from the
block — name the preselection as the default, and end with: reply with the
paths that gate your pull requests (at least one).

## Writing the CI selector

Run `~/.omp/plugins/node_modules/@feigi/fleet-ctl/scripts/fleet-run ci-workflows.mjs set <path>…` with the reply's
paths. Exit 0 prints the selection it wrote, with origin `maintainer`; exit 1
refuses a path that is not a current candidate, naming it and the candidates,
nothing written — put it to the maintainer and ask again. Exit 4 is no refused
answer but **A live run**, below. Exit 2 is no question: no path given, no
repository, `git fetch origin` failed, or the selector not writable. Show the
maintainer what it printed and stop. The selector never says that no workflow
gates pull requests: a repository that gates on its own suite run alone is
`no-ci`, which means no workflow file at the PR's base commit or at the base
tip, and its callers declare it with `--declare-no-ci`.

## A live run

While a fleet run is live on the checkout, both `set` verbs exit 4, write
nothing and create no label: the run is reading those records. A run is live
from its controller record until it records a stop; neither age nor a dead
controller process ends it. The run's own controller is not refused, nor is
phase 0 over the record of a run whose process is gone. The refusal says how
old the run's last beat is, or that it has none. Show the maintainer what it
printed and ask whether that run is over. Only once they have said it is, run
the same `set` call again with `--run-over`; otherwise write nothing, and the
record stays as it is. Never pass `--run-over` on your own judgement.
