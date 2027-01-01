# The run ledger: the evidence behind its rules

Label names in this file are roles; the Label map gives the string to type; a member never derives the map.

Evidence for the rules SKILL.md's wake and dispatch sections state, keyed by the rule each justifies.

## Writer policy: every write is serialized by `<file>.lock`

**Writer policy: the controller owns run state (`row`/`token`/`settle`/`dispatch`/`review`/`drain`/`ruled`);
filers append filings with `filed`; all writes are serialized by `<file>.lock`.**
Every write rewrites the whole file from what it read, so without the lock two
concurrent writers are last-writer-wins — measured, 8 concurrent `filed` kept
2–5 of 8 rows. A writer that cannot take the lock within 10 s exits 2
naming the holder's pid, having written nothing; a lock whose holder is dead is
taken over, and a leftover `<file>.lock.reap` is never reclaimed. One other
shape wedges the lock permanently the same way, needing the same fix: an empty
`<file>.lock` — its writer was killed between creating it and writing its pid
into it — is unparseable and therefore, by design, always read as live rather
than handed to the death check; its timeout names `<file>.lock` itself, since
there is no pid to name. A zombie holder — a pid whose process exited
but whose parent never `wait()`-ed on it — also answers a liveness check as
alive, because the OS keeps a reserved pid until it is reaped, but that is
transient, not a wedge: once the pid is reaped (the parent's own exit is
normally enough to trigger this), the next writer's death check reads it as
dead and takes the lock over the same as any other dead holder — no hand
removal needed. The other two shapes do not clear on their own — remove
`<file>.lock` or `<file>.lock.reap` by hand once nothing is writing. Reads
(`check`, `read`) take no lock.

## The gap the lock does not close

**The gap the lock does not close:** `check` → `gh issue create` → `filed` is
three commands, and the lock covers each one alone, so two filers can both read
`clean` in the seconds before either records. Accepted — the measured
same-run accidental duplicate was filed minutes apart — and no
claim/reserve step exists to close it.

## `check`'s exits and its `verdict`

`check` exits **0** clean, **1** already in this run's filed list, **2** usage
error (no JSON on stdout), **3** the ledger is clean but open or closed tracker issues match — read
those and decide. Exit **3** is scored: some row gh returned has to score above
zero against the subject, because the ANDed query also matches issues the
overlap rates 0.00, and every measured stop over those was survived only by a
reader who overrode it and searched the tracker by hand — obeying it would have
dropped a real deferral. It also prints the closest filed rows with an overlap score.
Those never move the exit code — the same finding gets worded differently by
whoever finds it second — but once the tracker read succeeds, a filed row at or
above `NEAR_SOFT_HIT` in `ledger.mjs` does move the verdict to `soft-hit`, as
does a tracker set with no scoring row in it; a read that failed stays
`unverified`, which outranks both. **Exit 0 is not automatically "safe to file":** when `gh`
cannot be reached the answer is ledger-only, and it says `TRACKER NOT CHECKED` —
an issue filed by an earlier run is invisible to it; and `soft-hit` means rows
worth reading were found while none of them established a duplicate, so read
them before filing. The stdout JSON names all of that in one field:
`verdict` is `already-filed`, `tracker-hit`, `clean`, `soft-hit` or
`unverified`. Only `already-filed` and `tracker-hit` carry a non-zero code, so
`verdict` is the only thing that tells a searched-and-clean tracker from one
that was never read and from one whose rows you have to read yourself.

## Why the ledger outlives your context

One git-ignored `.fleet/ledger.md` per run is updated at every state change through the `~/.omp/plugins/node_modules/@feigi/fleet-ctl/scripts/fleet-run ledger.mjs` subcommands (`row`, `filed`, `ruled`, `check`, `read`, `dispatch`, `settle`, `review`, `drain`, `rotate`). Your context is the least durable thing in the run: it compacts, and a controller that loses the dispatch map or the filed list redoes finished work. Two duplicate tickets shipped in one run from exactly that.

## One line per ticket

One line per ticket, rewritten in place (`ledger.mjs row <ticket> <text>`; `ledger.mjs token <key> <token>…` adds a token and keeps every token already on the row, and replaces the row's `tier=`, refused while its implementer has not settled):

```
#<t1> impl-<t1>=PR#<p1> → PR#<p1> → MERGED 73b356de
#<t2> impl-<t2>=PR#<p2> → PR#<p2> · fix-pr-<p2> · ports=16<t2> · ruled:6-applies
#<t3> impl-<t3> · tier=task-high
#<t4> excluded · behind-pr:#<p2>
#<t5> excluded · behind-issue:#<t3>
```

A row's cell is its `tier=` (the cell a draw picked), else its `cell=` (the run's Baseline Cell when it is not `slow-high`, like `#<t6> impl-<t6> · cell=task-high`; `row` writes it, `token` refuses it), else `slow-high`, the Cell a bare row runs whatever the run's Baseline Cell.

## Writing before dispatch

A member that dies between spawn and write is invisible — and members die in batches.

`dispatch merge-bot` also records the queue the bot is dispatched against: its `## Dispatched` entry carries `queued=<pr>,<pr>…` (`queued=none` for an empty queue), the open `ready-to-merge` PRs gh lists at that moment. A gh that cannot answer refuses the dispatch, nothing written. `settle merge-bot-<n> --from-report` judges the bot's report against that queue, not against anything the report names: a PR from it that is still open and carries the label, with no verdict in `merged`, `conflictHold` or `refused`, fails the settle at exit 3, naming the PR, and an entry without `queued=` cannot be judged (exit 2) — settle that bot by hand.

`dispatch fix-pr-<M>` also records the head origin's branch of PR M stands at: its `## Dispatched` entry carries `head=<sha>`, the full SHA `git ls-remote` reads for the branch `gh pr view` names, and `ledger.mjs read` prints it under `heads`, by member name. A gh or git that cannot answer, an origin without that branch, or a head that is not 40 lowercase hex (a SHA-256 repository's) refuses the dispatch, nothing written. `settle fix-pr-<M> --from-report` requires a `no-op` to find origin's branch still at that head — a push before the dispatch is no obstacle, one after it fails the settle at exit 3 — and an entry without `head=` cannot be judged (exit 2): settle that member by hand. `settle` and `rotate` keep the word with its entry, and a value that is not 40 lowercase hex makes the entry malformed, as does `head=` on any other member's.

`dispatch impl-<N>` also records the definition it prints: the implementer's `## Dispatched` entry ends with `agent=<definition>` (`agent=fleet-implementer-<cell>`), and `ledger.mjs read` prints it under `agents`, by member name. tier-check judges the implementer against that record, falling back to the row's `tier=` (else `cell=`) for an entry without one, so a `tier=` replaced after the implementer settled does not change what it is judged against. `settle` and `rotate` keep the word with its entry. A value that is not `[a-z0-9]` words joined by `-` makes the entry malformed, and the ledger is refused.

`rotate` records where a carried implementer ran: when it carries an implementer's entry that has no `session=` yet, it adds `session=<name>` after `agent=`, `<name>` the omp `<ISO>_<uuid>` session directory the receipt it archives names — the directory's name alone, never a path. An entry carried a second time keeps the session it already names, the run that dispatched it. A receipt that is absent, unreadable or names no omp session directory, or an entry with no `brief=`, leaves the entry unstamped; the rotation still goes on, and its stderr and its JSON's `unstamped` say why, as `stamped` names each entry it stamped. Only implementer entries take the word. `ledger.mjs read` prints it under `sessions`, by member name, and `settle` and `rotate` keep it with its entry. The cockpit reads a stamped implementer's transcript from that session, under the directory the current or held receipt's session sits in, so its card keeps its model and level once the next run's receipt names a session of its own. A value that is not an omp session directory name makes the entry malformed, and the ledger is refused.

## filed and ruled

`filed` is checked with `ledger.mjs check <subject>` before every `gh issue create`, so a finding already recorded this run is not filed twice. That is not a guarantee against duplicates at large; the tracker query, described under `check`'s exits and its `verdict` above, is what covers those.

`ruled` records PR + decision + one-line reason, so a replacement controller does not re-litigate a settled call. A merge bot's settle adds one line per `refused[]` entry of its report, `merge-bot-<n> refused #<pr>: <reason>`: a record of the refusal and nothing more — no label moves and no row token is written. It is led by the bot, not by `#<pr>`, because the board reads a `#<pr>`-led line as your ruling on that PR, the last one winning, and a refusal must not replace it.

## Label-off and conflict holds

`label-off=<finisher-pr-M[-x]>` is written by `fleet-event.mjs label-off M` before it takes `ready-to-merge` off PR M on purpose (before you approve a push, or when a merge bot's `head-moved-after-label` refusal settles), naming the attempt that settled `labelled`: the tick reads a missing label as a finisher's miss only after the last attempt a `label-off=` names, so without it a removal reads as one. A PR whose rows hold no attempt that settled `labelled` (a hand label) gets none.

`ci=<workflow file>:<event>:<run-id>:<attempt>:<conclusion>` is a row token the same way — one per run `ci-state.mjs` binds, so a row carries several, one per selected workflow file and event, the file as its basename and the conclusion `-` while the run is in progress — and so is `conflict-hold:#<pr>` — written by the merge bot itself (`run-merge-bot.md` step 1) when its rebase conflicts, or by you with `fleet-event.mjs conflict <pr>`, off the tick's `CONFLICT` line or off a CI watcher line saying the PR needs a rebase (references/ci-watcher.md), naming the row's own PR. Either way it asks for a rebase and a push, whether or not anything conflicts: its fix-applier is `no-op` only when the branch already contains `origin/main`, and until one settles `applied:`/`no-op`, `dispatch` refuses a fix-applier of any other kind on the PR. It is not an Exclusion: that gates a ticket's claim, this a PR's merge.

`parked=<head>:<body digest>:<reason>` is a row token too, written by `fleet-event.mjs merge-bot-report` off a merge bot's `main-gain-removed:<path>` or `required-status-missing:<context>` refusal, binding the head and a digest of the body the bot's gate refused, read from its gate reading `<scratch>/pr<N>/merge-bot-<n>/ci.json`: while both still match, the tick counts the PR parked beside the conflict-held ones, so it alone never prints `DISPATCH merge-bot`, and a new head or an edited body lifts it with no write. A `required-status-missing` park lifts too once the context it names has a completed check run or a non-pending commit status, which the tick reads for those PRs alone; a read that fails keeps the park. The reason is percent-encoded, `#` as `%23`, so the token stays one word. No other refusal reason parks.

PR stays queued, label untouched, and no member is dispatched to restore the lines — the removal may be deliberate. A hit line's `kind` is `modified` when its hunk also adds lines, `deleted` when it only removes lines; a gained line cleared by in-place pairing, a token-keeping re-wrap of its hunk or the retraction of a forward reference to a ticket the PR closes is in `mainGain.edited[]` with its `rule`, not a hit. The `ruled` record the main-gain-hit row restores an acknowledgement from lasts only the run that wrote it — `ledger.mjs rotate` carries no `ruled` line into the next ledger — so a later run puts the question again.

## The review pair on a PR's row

A PR's review is not a member, so it carries its own pair of row tokens, written with `review` onto the PR's row (**The reviewer**): `review=wf:<runId>` | `review=member:<name>` at launch, `<name>` being `review-pr-<n>` for the PR's first runner and the next letter its rows do not carry yet (`review-pr-<n>-b`, `-c`, …) for every later one, settled dead as `…=failed`, then `reviewed=<head>:<survived>/<refuted>/<unverified>:<run>` when the result lands, `<run>` the review's `run-XXXXXXXX` run root under `<scratch>/pr<n>/`, which holds its `review.json`. A `reviewed=` is a Gate verdict: `ledger.mjs review <pr> --result <path>` derives it from that file, and the `fleet-event.mjs review-result <pr> <path>` wake runs it. No `review` argument carries one, and one typed there is refused.

## The ledger's readability field: `ledger.ok`

The ledger half reports its own readability as its own field, `ledger.ok`, the peer of `tracker.ok`: false when the file did not exist, and false too when the path led to something that did not parse as a ledger — which is what tells a ledger that was read and held nothing filed from one there was nothing to read. The absent case is the normal one for a run's first `check` — `.fleet/` is git-ignored and created lazily by the first write — so it stays `clean` at exit 0, and `ledger.ok` is the field that says why rather than the verdict moving. The stderr warning is deliberately narrower than the field: it fires on a path with no file, so a `--file` that landed on the wrong existing file is a silent `ok:false` with nothing on stderr.

## Suite slots

**The suite slots wedge the same ways, and clear the same way.**

`~/.fleet/suite-slots/<i>.lock` is built on the ledger's lock primitive, so an empty or unparseable `<i>.lock` and a leftover `<i>.lock.reap` are permanent, a zombie holder is transient, and a dead holder is taken over. A wait that expired with exit 75 names each wedged file — remove it by hand once no suite run is running, the way the Writer policy section above removes `<file>.lock`.

## Adding a token

Token additions go through `ledger.mjs token`. `ledger.mjs token <key> <token>…` adds a token and keeps every token already on the row. A `tier=` replaces the row's `tier=` instead and keeps every other token, a `cell=` beside it included, which the `tier=` then overrides; while the row's implementer has not settled, `token` and `row` both refuse a write that changes the row's cell. Re-typing the row with `row` replaces the whole line, so it drops the tokens you do not restate — except a settled member token (`impl-<N>=PR#<M>`, `fix-pr-<M>=applied:<head>`, `finisher-pr-<M>=labelled`, any well-formed member token carrying an outcome), which `row` refuses to drop: it exits 2 and writes nothing for a rewrite that omits one or changes its outcome, naming the first, so a rewrite carries every settled member token as the row holds it, in any order. A live member token, and a malformed one, may still be dropped; every other dropped token is written and listed on stderr. `row` is not a lookup: read a row with `ledger.mjs read`, which writes nothing.
