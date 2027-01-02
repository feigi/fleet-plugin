# Local markdown tracker: the fleet works tickets that are files

Date: 2027-01-02
Status: spec, input to `/to-tickets`.
Relates to: the wayfinder map [fleet-ctl support for a local-markdown issue tracker](https://github.com/feigi/fleet-plugin/issues/4690), whose rulings this spec merges; ADR 0003, 0014 and 0021 (how a change ships); ADR 0029, 0031, 0032, 0034, 0035 and 0041 (rules this spec extends).
Depends on: [Shorten fleet claim names](https://github.com/feigi/fleet-plugin/issues/4760), which also brings the shared ticket-id grammar; [Add /fleet-ctl:setup](https://github.com/feigi/fleet-plugin/issues/4763); [stranded.mjs resumes a solo session's claim](https://github.com/feigi/fleet-plugin/issues/4765); [/next-ticket: offer only ready-for-agent tickets](https://github.com/feigi/fleet-plugin/issues/4769).
Base tree: `main` at `5096996c` (2027-01-02).

This spec states the final rules. Where an earlier ruling and a later one disagree, only the later one is written here. Each decision section names the ticket that holds its reasons and rejected options. Points the rulings left open and this spec filled in are marked **(filled in)** and listed again under Further Notes.

## Problem Statement

A team that keeps its tickets as markdown files cannot use the fleet. Its code is on GitHub, but there is no GitHub issue behind a ticket, and the fleet assumes one everywhere:

- The candidate scan only asks GitHub, so it never sees a ticket file.
- A ticket's id must be a GitHub number. A file number such as `07` is read as GitHub's `#7`, so the fleet can look up, close or clean up after the wrong issue.
- An implementer's work can only settle when its PR closes a GitHub issue. A local ticket has none, so every settle fails and no finisher is ever dispatched.
- Claiming, releasing and relabelling a ticket are GitHub label edits.

The first consumer to hit this, a workspace of 45 repositories, has suspended its fleet ledger. It cannot work around the problem with its own documentation.

## Solution

The maintainer chooses one tracker per code repository: GitHub as today, or a folder of markdown ticket files. The folder can be inside the code repository, in a separate repository, or chosen once for a whole workspace.

With a local tracker, `/run-team` and `/next-ticket` work end to end on ticket files. They find tickets, claim them, implement them, and mark them `done` when the PR merges. Code, PRs, CI, review and merging stay on GitHub and work as they do now.

The plugin defines one small ticket-file format. Commands write new tickets in it and convert existing files. Folder layout and file names stay the consumer's own. A repository that uses GitHub issues sees no change.

## User Stories

### Choosing a tracker

1. As a maintainer whose tickets are GitHub issues, I want nothing to change and no new question, so that upgrading costs me nothing.
2. As a maintainer with ticket files in my code repository, I want the plugin to find the folder by itself, so that I write no configuration.
3. As a maintainer whose repository has both a GitHub remote and ticket files, I want to be asked once which one counts, so that the fleet never guesses.
4. As a maintainer, I want to put the tracker in a separate repository, so that my code repositories don't fill up with tickets.
5. As a maintainer of many repositories, I want to choose the tracker once for the whole workspace, so that no forgotten repository silently uses GitHub.
6. As a maintainer, I want one repository to differ from the workspace's choice, so that a sub-project can keep its own tickets.
7. As a maintainer starting from scratch, I want to declare an empty folder as the tracker, so that I can choose it before the first ticket exists.
8. As a maintainer, I want `/fleet-ctl:setup` to ask about the tracker until I have confirmed it once, so that the choice has an obvious place.
9. As a maintainer, I want to be asked again when ticket files appear somewhere unexpected, so that tickets in the wrong place are noticed.
10. As a maintainer, I want the flow to stop when the tracker folder is gone, so that it never falls back to GitHub unasked.
11. As a maintainer with a live run, I want the tracker choice protected until I confirm the run is over, so that another session can't change it under the run.

### Writing tickets

12. As a maintainer or a skill, I want one command that files a local ticket and prints its id, so that it is in the right format from the start.
13. As a maintainer, I want a paragraph for my tracker doc that tells skills to use that command, so that I don't have to write it.
14. As someone writing ticket files by hand, I want a missing id to be assigned for me, so that I never have to find the next free number.
15. As a maintainer, I want an id never to be reused, even after its file is deleted, so that old branches and records keep their meaning.
16. As a maintainer of a shared tracker, I want each ticket to name its code repository, so that each run works only its own.
17. As a maintainer, I want misspelled, unknown and outdated repository names reported, so that no ticket gets lost silently.
18. As a fleet member deferring a finding, I want to file it in the local tracker or comment on the ticket that already covers it, so that deferrals work as on GitHub.
19. As a fleet member, I want the duplicate check to search the local tracker, so that a finding isn't filed twice.
20. As a controller, I want to file a ticket for another repository that shares the tracker, so that cross-repository findings reach their owner.

### Picking work

21. As a controller, I want the Shortlist built from `ready-for-agent` ticket files, lowest id first, so that supply works as on GitHub.
22. As a solo developer, I want `/next-ticket` to offer the same tickets the fleet would take, so that both follow one rule.
23. As a maintainer, I want to park a ticket with a reason without losing its status, so that I can hold it back for a while.
24. As a maintainer, I want specs kept out of the queue, so that nobody implements a whole spec as one ticket.
25. As a maintainer, I want a ticket to wait on another ticket, a ticket in another tracker, or a GitHub issue, so that dependencies across repositories hold.
26. As a maintainer, I want to see why each ticket is held, including each blocker's status, so that I can explain a long wait.
27. As a maintainer, I want blocker references that lead nowhere, and circles, reported, so that a ticket doesn't wait forever unnoticed.
28. As a maintainer, I want one broken file skipped and reported, so that it doesn't stop the whole scan.
29. As a maintainer, I want an empty queue and an unreadable queue reported differently, so that "no work" is always true.
30. As an implementer, I want the Agent Brief taken from the ticket's comments, so that I get the same brief as on GitHub.
31. As a maintainer, I want a ruling that is newer than the brief to stop the Pull, so that nobody implements an outdated brief.

### Claiming and releasing

32. As a solo developer, I want my claim to hold against the fleet, so that we never work on the same ticket.
33. As a maintainer with two clones, I want a claim to say which checkout holds it, so that one clone never releases the other's work.
34. As a maintainer, I want claims never to expire by age, so that a slow session isn't mistaken for a dead one.
35. As a controller, I want to resume the fleet claims of a dead run, so that its work isn't lost.
36. As a maintainer, I want a claim whose folder is gone to be listed, and to be able to free it myself, so that it doesn't block the ticket forever.
37. As a maintainer, I want a lost claim line reported with the exact text to put back, so that I can repair it or leave it.

### Finishing

38. As a controller, I want settle to recognise a PR's ticket by its branch, so that local tickets settle without a GitHub issue.
39. As a maintainer, I want a ticket marked `done` when its PR merges, by the merge bot or by hand, so that the file tells the truth.
40. As a maintainer, I want a reopened ticket to stay open, so that its old PR doesn't finish it again.
41. As a maintainer, I want a local ticket's PR refused when it would close a GitHub issue, so that no unrelated issue gets closed.
42. As a maintainer, I want a PR that was closed unmerged to leave the ticket claimed and reported, so that I decide what happens next.
43. As a cockpit operator, I want local tickets on the board, so that I see the work the controller sees.

### Keeping my files safe

44. As a maintainer, I want the plugin to change only the lines it owns, so that my text survives byte for byte.
45. As a maintainer of a repository that holds only tickets, I want the plugin to commit its edits there, so that I don't have to.
46. As a maintainer of any other repository, I want it never to commit, so that my branch and my staged work stay mine.
47. As a maintainer, I want the plugin never to push ticket changes, so that publishing them stays my decision.
48. As a controller, I want ticket edits not to hold dispatch, so that the first claim doesn't stop the run.

### Moving over

49. As a maintainer with ticket files in another format, I want the plugin to offer to convert them, so that I don't edit them by hand.
50. As a maintainer, I want to see each file's status before I agree, so that I know which tickets could be picked up straight away.
51. As a maintainer, I want a file converted completely or not at all, so that none is left half done.
52. As a maintainer, I want uncertain files explained and proposed to me, so that nothing is guessed.
53. As a maintainer, I want to take a file that is no ticket off the report for good, so that the report stays short.
54. As a maintainer leaving GitHub, I want the switch to wait for work in progress, so that no claim or PR is stranded.
55. As a maintainer leaving GitHub, I want to be able to switch anyway, so that one old PR doesn't block me.
56. As a maintainer leaving GitHub, I want to be told how many issues stay behind, so that I can deal with them.

## Implementation Decisions

### D1. The ticket file

*Ruled in [Tracker derivation step](https://github.com/feigi/fleet-plugin/issues/4698), with additions from the later tickets.*

One module owns the format: reading, validating and writing. Nothing else parses a ticket file. The format is documented in the shipped plugin.

```markdown
# Roll out the new billing flow
Id: L9
Status: ready-for-agent
Repo: acme/billing
Blocked by: L4, services/billing/.scratch:L3, acme/ledger#12
On hold: waiting for the contract
Claimed: 2027-01-01T18:04:11Z implementer/L9 /Users/chris/dev/billing

The ticket's text.

## Comments

### Comment 2027-01-01T18:40:00Z fleet-ctl
Relabelled: the brief names no *what*.
```

- A **ticket file** is a `*.md` file under the tracker root whose metadata block has a `Status:` line. The metadata block is the `Key: value` lines directly under the first `# ` heading. That heading is the title.
- The plugin reads the keys below and ignores any other key. When it writes, every line it doesn't own stays byte for byte as it was.

| Key | Value | When it is missing |
| --- | --- | --- |
| `Id` | `L<n>`, a positive integer without a leading zero | the scan assigns one (D3) |
| `Status` | `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix` or `done` | not a ticket file, perhaps a look-alike (D9) |
| `Repo` | `<owner>/<name>`, exactly one | the ticket belongs to the repository the tracker sits in (D4) |
| `Blocked by` | references separated by commas, or `none` | no blockers, unless the text names some (D6) |
| `On hold` | a reason | not parked |
| `Claimed` | UTC time, branch, path of the main checkout | not claimed (D7) |
| `Fleet` | `ignore` | an ordinary file (D9) |

- The `Status:` values are the plugin's own words and do not go through the Label map. `done` means the work landed and `wontfix` means it was rejected. Both count as closed; the other four count as open.
- No behaviour depends on folder names, file names or a consumer's tracker doc. There are two exceptions: new files are numbered in path order (D3), and conversion matches file numbers (D10).
- YAML front matter is not supported.

**Comments** sit at the end of the file under `## Comments`.
- Each starts with a marker line, `### Comment <UTC time> <author>`, and runs to the next marker. The plugin always writes the marker and adds `## Comments` when it is missing.
- Text there without a marker is one comment, except that each `## Agent Brief` in it starts a new one.
- The brief is the last comment containing `## Agent Brief`, taken whole. Without one, it is the text above `## Comments`.
- A later comment with a `## Ruling` or `## Triage` heading and no `## Agent Brief` stops the Pull, as on GitHub.

**Unreadable files** are skipped and reported with path and reason, never guessed at. A file is unreadable when it has an unknown `Status:`, a malformed or repeated metadata line, or an `Id:` another file also has, or when it can't be opened. Two lines are judged differently:
- A bad `Blocked by:` line holds the ticket but leaves it readable.
- A bad `Claimed:` line makes the ticket count as taken. It is reported and never repaired.

### D2. Which tracker a repository uses

*Ruled in [Tracker derivation step](https://github.com/feigi/fleet-plugin/issues/4698) and [Where does a code repo's tracker live](https://github.com/feigi/fleet-plugin/issues/4759).*

Each code repository reads exactly one tracker. A new script, `tracker.mjs`, finds and records it, built like the CI selector: `ensure`, `set` and `show`, with one record in fleet state (`.fleet/tracker.json`). Only this script writes the record. Every reader refuses a missing or broken record and names `ensure`.

**`ensure`** uses the first of these that gives an answer:
1. the repository's own recorded answer;
2. the nearest workspace answer above the repository's main checkout folder, copied into the repository's record and marked as copied;
3. a scan inside the repository.

The scan's candidates are `github`, when `origin` is a GitHub remote, and every **local root**: a first-level folder that holds ticket files with a valid `Status:`. It includes gitignored folders and never enters a folder with its own `.git` entry.

| The scan finds | Result |
| --- | --- |
| only `github`, no look-alikes | GitHub, without a question |
| exactly one local root and no GitHub remote | that root, without a question |
| nothing | refused, naming `set --root` |
| anything else, including `github` plus look-alikes | asks the maintainer and records the answer |

A local root without a GitHub remote can be recorded, but pre-flight still refuses to run there, because the code must be on GitHub.

`ensure` asks again:
- when the candidates have changed;
- when ticket files appear inside a repository that uses an outside tracker. This includes the first time a workspace answer would apply to a repository that already has ticket files. The question names both places, with the workspace answer as the default, and the reply becomes the repository's own answer.

If the tracker folder is gone, the flow stops and asks.

**`set`** records the maintainer's choice:
- `--github`, or `--root <path>` for a folder in any git repository on the machine, which may be empty. The path is stored as absolute. A folder outside git or in a linked worktree is refused.
- `--workspace` stores the answer in the workspace folder's fleet state. It covers that repository and every repository below it.
- `--commit` declares that the tracker repository holds nothing but tickets (D5). It is refused when the tracker is inside the code repository itself.

**Live runs.** `set` uses the live-run check that `/fleet-ctl:setup` introduces: it writes nothing during a live run until the maintainer confirms that run is over, and the run's own controller is exempt. `set --workspace` checks only the workspace repository's own run, because the repositories below keep the copy they started with.

### D3. Ticket ids

*Ruled in [What ticket id does a local-markdown tracker give the ledger](https://github.com/feigi/fleet-plugin/issues/4691).*

- A local id is `L<n>`: row key `#L<n>`, member `impl-L<n>`, claim branch `implementer/L<n>`, scratch directory `impl-L<n>/`. GitHub ids stay plain numbers, so `L7` and `7` never mean the same ticket. The shared id grammar comes from the claim-name ticket, which refuses commands on `L<n>` until this work lifts that refusal.
- The next id is one more than the larger of two numbers: the tracker's high-water mark and the highest `Id:` in its files. Ignored files count too. The mark is written before the file, so a deleted ticket's id is never reused.
- The mark and the lock are in the git common dir of the **tracker repository**. Ids are therefore unique across everything that shares the tracker.
- The filing command, conversion and the candidate scan assign ids. The scan numbers every open, readable ticket of its own repository that has none, in path order, and says which ones it numbered.

### D4. Whose ticket it is

*Ruled in [Where does a code repo's tracker live](https://github.com/feigi/fleet-plugin/issues/4759).*

- `Repo:` names one code repository by its GitHub name. Work across several repositories is one linked ticket per repository.
- Without the line, the ticket belongs to the repository the tracker sits in. In a separate tracker repository no run picks such a ticket up, which suits overarching tickets.
- A run lists, claims and marks `done` only its own repository's tickets. When an id leads to another repository's ticket, the plugin leaves it alone and reports the mismatch. Only blockers and the duplicate check read the whole tracker, and the duplicate check shows each match's repository.
- Phase 0 and `/next-ticket` look up all distinct names in one GitHub query. They judge by the returned data, not the exit code, because `gh` exits 1 when a single name is missing.
  - Reported: names GitHub doesn't know, old names of renamed repositories (the ticket still belongs to the repository), and `ready-for-agent` tickets without the line in a separate tracker repository.
  - Another existing repository's name is skipped without a message.
  - If the query fails, they say so and compare the names as written.

### D5. Writing to ticket files

*Ruled in [Does a local ticket still have a claim PR](https://github.com/feigi/fleet-plugin/issues/4693) and [Where does a code repo's tracker live](https://github.com/feigi/fleet-plugin/issues/4759).*

- The real copy of a ticket is in the tracker repository's main working copy. The plugin reads and writes only there, and implementers never edit ticket files on their branches.
- Every edit holds the allocator's lock: ids, claims, releases, statuses, comments, filing, conversion and `Fleet: ignore`.
- The plugin commits only in a tracker declared with `--commit`, and it never pushes.
  - Each commit holds one ticket file. Other staged work stays staged. The maintainer's own uncommitted edits to that file are included.
  - The edit and its commit happen under the same lock. The maintainer's git commands don't take that lock, so a commit can still fail. The edit then stays in the file, is reported as uncommitted, and is retried on the next write.
- The main-checkout guard ignores ticket files under two roots: the repository's own tracker root and the root in its workspace answer. The price is that a stray edit to a ticket file goes unnoticed.
- When phase 0's fast-forward fails because an incoming commit touches a ticket file with uncommitted changes, phase 0 names those files and the maintainer commits them.

### D6. What the scan offers

*Ruled in [Which local tickets does the candidate scan offer](https://github.com/feigi/fleet-plugin/issues/4767) and [How does a local ticket name a blocker in another repo's tracker](https://github.com/feigi/fleet-plugin/issues/4710).*

The candidate scan keeps its output and exit codes. With a local tracker it reads files instead of asking GitHub.

- It offers open, unclaimed `ready-for-agent` tickets of its own repository, lowest `L<n>` first. There is no fallback to other statuses. A solo session may still claim any open ticket the maintainer names.
- It drops parked tickets and specs (recognised by their `## User Stories` heading) and lists them with the reason.
- Wayfinder files get no rule of their own. Statuses such as `claimed` are unknown values, so these files are reported as unreadable until they are marked `Fleet: ignore`.
- Only a missing tracker record, or a tracker folder that is gone or can't be listed, stops the scan. If nothing is left to offer and files were skipped as unreadable, the result says so instead of "no work".
- Phase 0 and `/next-ticket` print the full list of unreadable files and look-alikes. Ticks report only changes to it.

**Blockers** are named in one `Blocked by:` line:

| Reference | Means | Cleared by |
| --- | --- | --- |
| `L4` | a ticket in the same tracker, whichever repository it belongs to | `done` or `wontfix` |
| `<folder>:L3` | a ticket in the tracker at that folder | `done` or `wontfix` |
| `<owner>/<name>#12` | a GitHub issue; one query checks them all | the issue being closed |

- Folder paths are relative to the top folder of the repository holding the waiting ticket's tracker, in its main working copy. They may point down, up or sideways. The plugin looks for the id directly in that folder and needs no fleet state there.
- Only the blocker's status counts, not a merged PR.
- A reference that can't be resolved holds the ticket and is reported with the reason. That covers a missing folder, a folder in a linked worktree, no ticket or two with that id, an unreadable or ignored blocker, a malformed reference (a bare file number such as `01` included), an empty or repeated line, and a failed GitHub query.
- A ticket without a `Blocked by:` line is held and reported when its text has a "Blocked by" or "Depends on" heading or label, unless "None" follows. Once the line exists, the text is not checked, so `Blocked by: none` releases a ticket held by mistake.
- Circles are reported, across trackers too. Links beyond a GitHub issue are not followed.
- The dropped list names each blocker and its status. Claiming doesn't check blockers, as on GitHub today.

### D7. Claims

*Ruled in [How is a local ticket claimed](https://github.com/feigi/fleet-plugin/issues/4700).*

- A claim is a branch, a worktree and the `Claimed:` line. The line replaces the in-progress label. `Status:` doesn't change.
- The line is written first and removed last. If the branch or worktree can't be created, the claim takes its own line back.
- Claiming is one step under the lock. It re-reads the file and refuses a ticket that is closed, unreadable, already claimed or another repository's, and says who holds it. A fleet claim also requires `ready-for-agent`.
- `/next-ticket` claims local tickets through the same script as the fleet, so it picks its branch name first. No agent edits the line by hand.
- The in-flight check also reads the `Claimed:` line, and finds a ticket's PR by its branch.

**Release** compares the line's path and branch with its own and refuses if either differs, so a half-finished release can be retried. Without a line it still removes this checkout's own worktree and branch under today's safety checks. The maintainer can override a claim whose folder has moved or is gone.

**Stale claims.** None expires by age. After a dead run, the fleet resumes only its own claims, those on `implementer/…` branches. Solo claims are reported with their age. Another checkout's claim is listed only when its folder no longer exists.

**When the line and reality disagree:**

| Situation | What the plugin does |
| --- | --- |
| The ticket was closed by hand while claimed | The closed status wins, and the next check removes the line. |
| The line disappeared while work goes on | It reports the exact line to put back and never rewrites it. The branch and worktree still make the ticket read as taken in that checkout. |
| `Repo:` changed while claimed | The holder keeps the claim and reports the mismatch. The new repository's runs leave the ticket alone. Its PR doesn't mark the ticket `done`. |

**Several clones** work on one machine when the tracker is a separate repository. With the tracker inside the code repository, only one clone is supported; nothing detects a second one. Several machines are not supported.

### D8. From PR to done

*Ruled in [Does a local ticket still have a claim PR](https://github.com/feigi/fleet-plugin/issues/4693).*

- Every implemented local ticket ends in one GitHub PR, and one PR finishes exactly one local ticket.
- **The branch is the link.** With a local tracker, every reader of "which ticket does this PR belong to?" takes the id from the head branch: `implementer/L<n>`, or a solo `<type>/L<n>-<slug>`. One shared function answers it. Its callers include settle, the finisher gate, the In-flight count, the Ticketless test, scratch reclaim, the merge gates, tier outcomes and the cockpit. No script reads a ticket reference from the PR body.
- A PR from any other branch is a Ticketless PR.
- Settle and the finisher gate refuse a PR from a local ticket's claim that would close an issue in its own repository, by its body or a commit message. The agent rewrites the reference as `Refs #<n>`.
- **`done`** is written by the merge bot straight after each merge, and by a catch-up check at phase 0, on each tick and when `/next-ticket` looks for work. The catch-up covers hand merges and `no-merge` runs.
  - It looks only at claimed tickets of its own repository and counts only a PR opened after the claim.
  - The same edit removes the `Claimed:` line.
  - It writes only over an open status. If the ticket is `wontfix`, the status stays and the maintainer gets a report.
- A PR closed unmerged leaves status and claim in place, is reported, and nothing is dispatched for the ticket.
- Relabelling by cause sets `Status:` and adds a comment. Dispositions read a deferral's status and title from its ticket file.
- Review, release labels and the merge-bot queue don't change, because they belong to the PR.
- Exclusion premises, report files and ledger rows accept local ids wherever they name a ticket.

### D9. Look-alikes and ignored files

*Ruled in [Which local tickets does the candidate scan offer](https://github.com/feigi/fleet-plugin/issues/4767) and [How do ticket files in another format move to a local tracker](https://github.com/feigi/fleet-plugin/issues/4770).*

- A **look-alike** has no `Status:` in its metadata block, but elsewhere, outside code blocks, a line reads `Status:` plus one of the six valid values, ignoring bold and list markers. It is reported and never worked as it is.
- **`Fleet: ignore`** takes a file out of the scan, the report, conversion and the search for a tracker. The line sits with the metadata, or on the first line of a file without a title.

### D10. Filing and converting

*Ruled in [How do ticket files in another format move to a local tracker](https://github.com/feigi/fleet-plugin/issues/4770).*

A new script, `ticket.mjs` **(name and verbs filled in)**, is the counterpart of `gh issue` for local tickets. Skills and the maintainer can call it too.

| Verb | Does |
| --- | --- |
| `file` | writes a new ticket from path, title, status, blockers and text, and prints its `L<n>` |
| `comment` | adds a comment with its marker |
| `show` | prints a ticket by id, comments included |
| `convert` | lists what can be converted; converts when told to apply |
| `ignore` | marks files `Fleet: ignore` |

**`file`** starts a ticket as `needs-triage` when no status is given, and writes `Repo:` whenever the tracker is outside the code repository. It refuses a path that exists or is outside the tracker folder, and malformed blockers. A ticket for another repository in the same tracker needs that repository named explicitly. The name is looked up first, and the ticket always starts as `needs-triage`.

**The duplicate check** searches the local tracker instead of GitHub. Like today, it runs outside the ledger's lock.

**`convert`** handles look-alikes and tickets held because their blockers are file numbers.
- It moves status and blockers under the title, adds `Id:`, and leaves every other line as it was. Blockers that say "None …" become `Blocked by: none`.
- `01` means the one file in the same folder whose name starts with that number. An exact ticket title from the same folder works too. The file referred to gets an id in the same step if it has none, even if it is closed.
- A file is converted completely or not at all. When something is uncertain, the file stays unchanged and the reason is given. That covers two different statuses, no title, a number matching no file or several, and a blocker in free text. The agent proposes values, the maintainer agrees, and the agent passes them to the command.
- A claimed ticket can be converted. Its `Claimed:` line stays as it is.

**Asking.** Phase 0, `/next-ticket` and setup ask in one question; ticks only report.
- The question lists the files that can be converted with their statuses, the ones that can't with the reason, and the files with an unknown status grouped by value, so a typo stays visible. It offers to convert or to ignore.
- With a tracker outside the code repository, it also asks which repository the files belong to, suggesting the current one.
- Conversion and `ignore` re-read each file under the lock. A file that changed since the question is left alone, reported, and asked about next time.

### D11. Changing trackers

*Ruled in [How do ticket files in another format move to a local tracker](https://github.com/feigi/fleet-plugin/issues/4770).*

A switch waits for work in progress under the old tracker: it lists that work and changes nothing. This applies to `set` and to `ensure` when a workspace answer first reaches a repository.

| Switch | Work in progress | "Switch anyway" |
| --- | --- | --- |
| GitHub to local | claimed issues, and open PRs that close an issue | yes |
| local to GitHub | claimed tickets and their PRs | yes |
| local to another local | claimed tickets and their PRs | no: `L7` can be a different ticket in each |

- A tracker that only moved goes through: the new folder holds the same tickets with the same `Claimed:` lines.
- A repository without a record counts as GitHub when its `origin` is a GitHub remote, because earlier plugin versions wrote no record **(filled in)**.
- If GitHub can't be reached, nothing changes and the message says so.
- After "switch anyway" from GitHub, old PRs are Ticketless PRs: still reviewed, merged unattended only on an Inert diff, and their `Closes #<n>` stays. Old claims without a PR are listed once, and the maintainer releases them by hand.
- Issues stay on GitHub. The switch reports how many are open and imports none.
- The ledger needs no migration, because each run starts a new one.

### D12. Setup and the flows

*Ruled in [Does fleet-ctl get a setup command](https://github.com/feigi/fleet-plugin/issues/4699).*

- `/fleet-ctl:setup` gains a tracker step. It asks first and by itself, and the label questions wait for it. It keeps asking until the maintainer has confirmed a tracker for that repository. A workspace answer, or the repository's own reply to a drift question, counts as confirmation. `setup tracker` reopens the choice.
- The tracker question includes whether the tracker repository holds only tickets (`--commit`).
- Setup prints a paragraph about the filing command, blockers first, for the maintainer's tracker doc. It never edits that doc. It edits ticket files only to convert or ignore them, once the maintainer agrees.
- `/run-team` phase 0, `/next-ticket` and `/review-and-fix` run `tracker.mjs ensure` themselves, so setup is never required. They ask only when `ensure` does. The wording is in the shared question file that setup introduces.
- With a local tracker, the Label map asks only about roles the fleet still puts on PRs, today `ready-to-merge` **(filled in)**.
- Skill text, briefs and member definitions that tell an agent to read, file, comment on or relabel a ticket with `gh issue` name the local command for a local tracker **(filled in)**.
- The cockpit shows local tickets through the same scan the controller uses **(filled in)**.

### D13. Records that change

- A new ADR beside ADR 0041: a code repository reads exactly one tracker, which the maintainer places, recorded in fleet state.
- Amendments on the Status lines of ADR 0029 (scratch is also reclaimed on a local ticket's closed status) and ADR 0031 and 0034 (with a local tracker, the branch links a PR to its ticket).
- `CONTEXT.md` gains **Tracker record**, **Ticket file**, **Tracker repo**, **Shared tracker**, **Workspace answer**, **Claim holder**, **Cross-tracker reference**, **Parked ticket**, **Look-alike** and **Ignored file**. **Claim**, **In flight** and **Ticketless PR** are reworded to cover both trackers. Each term lands with the work that introduces it, worded as in its ticket.
- Shipped files cite none of these records.

## Testing Decisions

A good test here runs what the fleet runs and checks what the maintainer would see: output, exit code, file content, commits, and which `gh` calls were made. It doesn't check how a script got there.

**Main seam: the scripts' command line.** Tests run the real scripts in temporary git repositories with a fake `gh`, as the candidate-scan, Pull, settle and CI-selector tests already do. One new shared fixture builds a code repository plus a tracker in each place it can live: inside the code repository, in a separate repository, and through a workspace answer. On that seam:

- **One full life:** file, scan, claim, settle, merge, `done`, in a tracker inside the code repository and in a separate one with `--commit`.
- **Real concurrency:** separate processes at the same time. Two claims on one ticket give one winner, many filings give distinct ids, and many committing edits lose nothing.
- **Number clash:** local ticket `L7` beside GitHub issue `#7`. No command on `L7` reads, closes, relabels or cleans up anything of `#7`.
- **Ownership:** two code repositories share one tracker, and neither touches the other's tickets.
- **Guard:** a claim and a `done` edit don't hold dispatch. An edit to any other file still does.
- **Failures:** each refusal, report and hold in D1 to D11 has a case that also shows nothing was written.
- **GitHub unchanged:** the existing tests for GitHub tickets pass. Only tests whose asserted text this spec changes are edited.

**One lower seam: the ticket-file module.** A table of sample files covers valid, malformed, look-alike and ignored files, comments and briefs. Each write is compared byte for byte outside the lines it owns. There are too many variants to start a process for each.

**Skill text** is covered by the existing kind of checks on shipped prose.

**Not automated:** no test starts an omp session. The final acceptance is one manual `/run-team` and one manual `/next-ticket` on a throwaway repository with a local tracker, each taking a ticket from file to `done`.

## Out of Scope

- Code hosted anywhere but GitHub. Review, CI gating and merging all depend on the PR.
- Syncing tickets between files and GitHub, or importing GitHub issues.
- Hosting a tracker.
- Changing the skills that write tickets. They read the consumer's tracker doc.
- Migrating any particular consumer's repositories.
- Several machines sharing one tracker.
- Several clones of a code repository that holds its own tracker.
- A GitHub issue waiting on a local ticket.
- Consumer-specific spellings of `Status:` values.
- This repository's own tracker, which stays on GitHub.

## Further Notes

**Filled in by this spec, open to overruling.** The rulings don't cover these:
1. The name `ticket.mjs` and its verbs. `comment` and `show` are additions: members need them where they use `gh issue comment` and `gh issue view` today.
2. A repository without a tracker record counts as GitHub when it is switched.
3. With a local tracker, the Label map asks only about `ready-to-merge`.
4. Agent instructions that use `gh issue` get a local counterpart.
5. The cockpit reads local tickets through the same scan.

One earlier fill-in still stands unless overruled: release works without a `Claimed:` line (D7).

**Accepted risks:**
- In a workspace repository that also runs the fleet, a child's ticket with a forgotten `Repo:` line goes to the workspace's run.
- After a switch from GitHub, the duplicate check no longer sees old issues, so a finding may be filed twice. Triage catches it.
- With a separate tracker and no `--commit`, a second clone could claim a ticket whose `Claimed:` line was lost, until the branch is pushed.
- Where ticket files are committed, a local path ends up in git history.
- A `<folder>:L<n>` reference depends on the folder layout. If another tracker sits at that path, its ticket is read instead.
- After a merge by hand, tickets waiting on that one stay held until its own repository's next catch-up check.

**Where the code assumes GitHub.** The [inventory](https://github.com/feigi/fleet-plugin/issues/4692#issuecomment-7837670844) lists the places as of December 2026. Use it as a starting point and search again, because the code has moved since.
