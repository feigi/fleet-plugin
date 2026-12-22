// Pins the #170 addition to run-merge-bot.md's step 4: dropping `in-progress`
// from every issue a merged PR closes. Same discipline as
// issue-tracker-prose.test.mjs — a positive match on a whole file is a
// vacuous pin, so this slices to step 4 alone before asserting.
//
// THE CEILING: this proves the phrase is PRESENT in step 4. It cannot prove
// the rule is not negated by a sentence added beside it, and it does not run
// the step — drop-merged-label.test.mjs owns the script's own behavior.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tempDir } from "./support/temp-dir.mjs";
import { join } from "node:path";
import { Pin } from "./support/prose-pin.mjs";

const REPO = join(import.meta.dirname, "..", "plugin");
const DOC = Pin.file(join(REPO, "commands", "run-merge-bot.md"));

// Bounded to step 4 alone: unbounded to EOF the slice runs through staleness,
// the no-undo audit and the watcher loop, and a mention of `in-progress`
// anywhere in those would satisfy the assertions with step 4 itself untouched.
function step4() {
  const start = "4. `gh pr merge <pr> --merge`";
  const at = DOC.text.indexOf(start);
  assert.notEqual(at, -1, `'${start}' moved — update this test`);
  const rest = DOC.text.slice(at + start.length);
  const end = rest.indexOf("**Staleness fires");
  assert.notEqual(end, -1, "step 4's end marker moved — update this test");
  return start + rest.slice(0, end);
}

test("step 4's branch-delete step also drops in-progress from every issue the merged PR closes", () => {
  assert.match(step4(), /The same step also drops `in-progress` from every issue this PR closes/);
});

test("step 4 carries the label drop in the branch-delete step alone, naming no separate command or script", () => {
  assert.doesNotMatch(step4(), /drop-merged-label/);
  assert.doesNotMatch(step4(), /fleet-run [^\n]*--apply/);
});

test("step 4 says a label failure must be reported, never swallowed", () => {
  assert.match(step4(), /\*\*Exit 4 the branch half succeeded but the label half did not — report every token line the step printed on stdout, never swallow one\.\*\*/);
  assert.match(step4(), /`label-drop-failed-#<issue>` is one issue whose removal failed/);
  assert.match(step4(), /`label-read-failed-#<pr>` means what the PR closes could not be determined — never read it as "nothing to drop"/);
  assert.match(step4(), /When the branch half exits 1, 2 or 3 that code wins, and the same token lines are still printed/);
  assert.match(step4(), /On any non-zero exit, report every token line; never retry\./);
});

// #2196: the bot deletes the merged head branch itself rather than leaning on
// the repo's auto-delete setting, and a branch left behind is a report, not a
// silence — reap.sh only ever reaps a `[gone]` branch.
test("step 4 deletes the head branch itself and reports a failed delete", () => {
  assert.match(step4(), /delete-merged-branch\.sh <pr>/);
  assert.match(step4(), /report it as `branch-delete-failed-#<pr>`, never swallow it/);
  assert.doesNotMatch(step4(), /GitHub removes the remote branch anyway/);
});

// #2295: exit 3 is a deliberate keep — another open PR uses the branch — and
// step 4 must say so, or a bot reads it as one more failure to report or retry.
test("step 4 treats a kept branch as a keep, never a failure or a retry", () => {
  assert.match(step4(), /\*\*Exit 3 the branch is kept on purpose — another open PR uses it as its head or its base\*\*/);
  assert.match(step4(), /one `branch-kept-#<pr>` line per such PR/);
  assert.match(step4(), /A deliberate keep, not a failure: never retry it, and never report it as `branch-delete-failed`/);
});

test("the drop runs only after the merge is confirmed, never before", () => {
  assert.match(step4(), /call this only after the merge is confirmed/);
});

// #303: on `unknown` the runbook used to send the operator to `git stash list`
// alone, which is empty at rc 0 in two of the three states that produce
// `unknown` (measured: `chmod 000` on `refs/stash`, and on `logs/refs/stash`).
// Sliced to the audit section, same discipline as step4(): it pins the text to
// the section that has to carry it, so a later paragraph naming `refs/stash`
// somewhere else in the doc can never stand in for this one.
function noUndoAudit() {
  const start = "## No-undo audit (before every rebase)";
  const at = DOC.text.indexOf(start);
  assert.notEqual(at, -1, `'${start}' moved — update this test`);
  const rest = DOC.text.slice(at + start.length);
  const end = rest.indexOf("**4. Take `main`'s side wholesale");
  assert.notEqual(end, -1, "the audit section's end marker moved — update this test");
  return rest.slice(0, end);
}

// THE CEILING: presence of the instruction, not its correctness. The paths are
// pinned as written — `--git-common-dir`, not `.git/` — because a linked
// worktree's `.git` is a file and `.git/refs/stash` reaches nothing there.
test("the `unknown` path sends the operator to both stash files, via the common dir", () => {
  // The instruction is pinned by its rule, not by a tally of the causes: the
  // sentence used to count them, and #482 added one, which is how a count
  // written into prose goes stale.
  assert.match(noUndoAudit(), /On `unknown` do not stop at that list: the causes git stays silent about leave it empty at rc 0/);
  assert.match(noUndoAudit(), /c=\$\(git rev-parse --git-common-dir\)/);
  assert.match(noUndoAudit(), /ls -l "\$c"\/refs\/stash "\$c"\/logs\/refs\/stash`/);
  assert.match(noUndoAudit(), /cat "\$c"\/logs\/refs\/stash`/);
});

// #482: the cause whose whole shape is that the list did NOT come back empty —
// `git stash list` printed entries, then exited nonzero, and the audit answers
// `unknown` instead of the number it could have counted. The runbook has to
// carry both halves: that the state exists at all, since an operator who reads
// `unknown` as "the list was empty" goes looking for the wrong thing, and that
// git's own words are already on the audit's line, since the earlier
// instruction sends them to re-read a list whose stderr they have.
test("the `unknown` path names the cause where the list printed entries and then failed", () => {
  assert.match(noUndoAudit(), /`git stash list` printed entries and then exited nonzero, so what it printed is short/);
  assert.match(noUndoAudit(), /a corrupt loose object behind an entry that is not the tip does this, and the audit reports `unknown` there/);
  assert.match(noUndoAudit(), /the audit's own line carries that text for you/);
});

// `----------` alone is under-inclusive: an unreadable logs/refs DIRECTORY
// (`chmod 000 .git/logs/refs`) produces the same `unknown`, but `ls` fails
// before it prints a mode column — `ls: .git/logs/refs/stash: Permission
// denied`, with `refs/stash` beside it at a healthy `-rw-r--r--`. Both halves
// of the tell are pinned, or the second silently rots back out.
test("the fault tell covers a Permission denied from `ls`, not only a `----------` mode", () => {
  assert.match(noUndoAudit(), /a mode of `----------` on either, or a `Permission denied` from `ls` itself, is the fault,/);
});

test("the `unknown` path warns that a missing refs/stash file is not an empty stash", () => {
  assert.match(noUndoAudit(), /A missing `refs\/stash` file is not an empty stash: `git gc` packs it into `packed-refs`/);
});

// Whitespace-normalized so a same-words reflow of the audit paragraph cannot
// false-red these two pins: they hold the two longest spans in this file, and
// the paragraph is currently one unwrapped line, so a future hard-wrap landing
// inside a span is the live hazard. Scoped to the #437 pins below on purpose —
// converting the file's other pins is a separate change.
const flat = (s) => s.replace(/\s+/g, " ");

// #437 item 3: of the four `unknown` causes, the stash-object-missing one is
// the one `git stash list` itself refuses to stay silent about. Measured, git
// 2.50.1: `stash list` against a repo with `rm .git/objects/<stash-sha>`
// prints nothing on stdout but exits 1 with stderr `fatal: bad object
// refs/stash`, while the other three causes (unreadable ref file, unreadable
// reflog, absent ref beside a live reflog) are each rc 0 with no stdout and no
// stderr. The doc names the cause rather than counting to it: this paragraph
// already spends "the fourth" on the absent-ref/live-reflog case, so an
// ordinal here would bind the same word to two members of the same set.
test("the `unknown` path says the missing-object cause names itself in git's own stderr", () => {
  assert.match(
    flat(noUndoAudit()),
    /The missing-object cause is the one git is not silent about: `git stash list`'s own stderr there already ends `fatal: bad object refs\/stash`/,
  );
});

// #437 item 1: `git show refs/stash` recovers the entry in the states where
// `ls -l`/`cat` come back with nothing — measured, git 2.50.1, over the twelve
// states {staged, unstaged} x {loose, packed} x {reflog unreadable, reflog
// blank, reflog removed}: `git show refs/stash` printed the `WIP on <branch>`
// label in all twelve, but printed NO diff in all six staged ones, because the
// stash tree equals the index-commit parent and the default `--cc` combined
// diff suppresses every hunk. `git stash show -p refs/stash` printed the hunk
// in all twelve, so it is the command the doc names for the content.
// Both fail only where the ref FILE is the broken one — chmod 000 (`git show`
// rc 128 `ambiguous argument`, `git stash show -p` rc 1) or `printf
// 'not-a-sha' > refs/stash` (both, after `ignoring broken ref`) — and measured
// in both of those the reflog is untouched and still names the stash SHA as
// its second field, where `git stash show -p <that sha>` printed the hunk
// staged or not, while `git show <that sha>` again printed none when staged.
// #1055 added the third member of that enumeration: measured, git 2.50.1, `rm
// refs/stash` with no `packed-refs` fails both the same way (`ambiguous
// argument` / `refs/stash is not a valid reference`) while the reflog still
// names the SHA, and after `git pack-refs --all` both succeed at rc 0 — so the
// clause enumerates the UNPACKED absence, not absence as such.
test("the `unknown` path names git show refs/stash as the recovery when the file reads come back empty", () => {
  assert.match(
    flat(noUndoAudit()),
    /`git show refs\/stash` still resolves the ref whether loose or packed, printing the `WIP on <branch>` label/,
  );
  assert.match(
    flat(noUndoAudit()),
    /it prints no diff beside that label when the stashed change was staged before `git stash`, so read the content with `git stash show -p refs\/stash`, which prints the hunk either way/,
  );
  assert.match(
    flat(noUndoAudit()),
    /Both fail only where the ref FILE is itself the broken one — unreadable, holding text that is not a SHA, or gone with nothing in `packed-refs` — and there the SHA `cat` already printed, in the reflog's second field, is what `git stash show -p <that sha>` recovers instead/,
  );
});

// #1055: the fallback above IS a SHA `cat` printed, so it is unavailable in the
// double fault — where the premise clause ("`cat` denied") fires and the ref is
// also unresolvable — and the paragraph went on offering it there. Measured,
// git 2.50.1, all three shapes (`chmod 000` on `refs/stash` AND
// `logs/refs/stash`; `printf 'not-a-sha' > refs/stash` plus `chmod 000` on
// `logs/refs/stash`; `rm refs/stash` with no `packed-refs` plus `chmod 000`
// on `logs/refs`): `git stash list` empty at rc 0, `git show refs/stash`
// `ambiguous argument`, `git stash show -p refs/stash` `refs/stash is not a
// valid reference`, and `cat` rc 1 printing no SHA to fall back on.
//
// The recovery SPLITS by shape, measured, not inferred — an earlier draft
// claimed one outcome for all three, which is the defect #1055 fixed here.
// `chmod 644` on the two files (`chmod 755` on an unsearchable `logs/refs`)
// puts the entry straight back in `git stash list` ONLY where the ref FILE's
// own content survived — the both-unreadable shape. Where the ref file's
// content is itself gone or garbage, restoring the reflog's mode only makes
// `cat` print the SHA again; `git stash list` stays empty at rc 0 until the
// ref is re-pointed by hand: `git update-ref refs/stash <sha>` succeeds
// directly once the file is gone, but on garbage text it answers `fatal: …
// reference broken` even with `-d` — measured — so the file has to be `rm`'d
// first either way. Once re-pointed, both land the entry as a NEW
// `stash@{0}` (empty subject, the update's own reflog line) with the
// recovered one pushed down to `stash@{1}`, never restored to its original
// slot — measured with `git stash list` before and after `git update-ref`.
//
// Failing all of that, `git fsck` prints `dangling commit <sha>` per stash
// entry — 3 of 3 entries in a three-stash fixture, and still with every
// object packed by `repack -ad` — at rc 10 in the unreadable-ref shape while
// printing them, and still at rc 0 with both files simply deleted and
// nothing in `packed-refs`. `git stash show -p <that sha>` printed the hunk
// there, including for an entry staged before `git stash`, refusing a
// non-stash dangling commit with `is not a stash-like commit`. Its measured
// limits are why the doc calls it a lead: fsck hands back no `stash@{N}`,
// and an entry dropped by `git stash drop` is dangling with the same `WIP on
// <branch>:` subject and the same rc 0 from `git stash show -p` as a live
// one.
//
// `git gc --prune=now` is deliberately NOT mentioned either way: measured, it
// dies `fatal: bad object refs/stash` / `failed to run repack` at rc 128 in the
// unreadable-ref shape, so the obvious "recover before something prunes it"
// warning would be false for the shape it reads as being about.
//
// Six claims pinned separately, never one span: the STATE (now three
// shapes), the permission fix's SCOPE (one shape names it back outright),
// the re-point recovery the other two shapes need instead, the stash@{0}/
// stash@{1} shape that re-point leaves behind, the fsck lead, and the lead's
// unreliability — each rots independently. Dropping the state turns the
// caveat into unscoped advice; dropping the last one promotes a lead to a
// listing, which is the specific rewrite this paragraph's history predicts;
// widening the permission fix back across all three shapes silently
// reintroduces the exact false promise #1055 corrected, which is why its
// scope is pinned as a short span rather than folded into the fix
// instruction's own sentence.
test("the double fault leaves no ref-based recovery, and names the mode fix, the re-point fallback and the fsck lead in their place", () => {
  assert.match(
    flat(noUndoAudit()),
    /That fallback is a SHA `cat` printed, so it is gone where the reflog is the denied read too — both files unreadable, `refs\/stash` holding text that is not a SHA while the reflog cannot be read, or `refs\/stash` gone with nothing in `packed-refs` while the reflog cannot be read — and nothing ref-based recovers there/,
  );
  assert.match(
    flat(noUndoAudit()),
    /Only the both-files-unreadable shape then has `git stash list` name the entry again on its own/,
  );
  assert.match(
    flat(noUndoAudit()),
    /so restoring the reflog's mode only unlocks the SHA `cat` now prints; `git stash list` stays empty at rc 0 until you clear the broken ref and re-point it yourself/,
  );
  assert.match(
    flat(noUndoAudit()),
    /`git update-ref refs\/stash <that sha>` works directly once `refs\/stash` is already gone; where it instead holds garbage text, `git update-ref` refuses that too \(`reference broken`, even with `-d`\) until you `rm` the file first/,
  );
  assert.match(
    flat(noUndoAudit()),
    /Either path is measured to list the entry again as a new `stash@\{0\}` \(an empty-subject entry the update itself adds\), pushing the recovered one down to `stash@\{1\}` rather than restoring it to its original slot/,
  );
  assert.match(
    flat(noUndoAudit()),
    /`git fsck` still prints a `dangling commit <sha>` line per stash entry, objects loose or packed/,
  );
  assert.match(
    flat(noUndoAudit()),
    /refusing anything that is not a stash \(`is not a stash-like commit`\)/,
  );
  assert.match(
    flat(noUndoAudit()),
    /Treat it as a lead, not a listing: no `stash@\{N\}` comes back with it, and an entry someone dropped on purpose is indistinguishable from a live one/,
  );
  assert.match(flat(noUndoAudit()), /Restore read permission where the mode is yours to fix/);
});

// #376 added a fourth cause whose `ls -l` signature is the OPPOSITE of the
// three above — the ref file is gone rather than unreadable, so neither the
// `----------` mode nor the `Permission denied` tell fires, and an operator
// reading only those two concludes the audit was wrong and rebases. The
// reflog beside it is what makes the entries recoverable, so the instruction
// has to name both halves: the signature, and that the SHAs are the recovery.
//
// Two matches, not one on the whole sentence, and `\s+` between the words: a
// single literal spanning the clause reds on a pure reflow or on bolding
// `fourth cause` in place, neither of which changes what it guards. Measured —
// the first draft of this pin did exactly that.
test("the fourth cause — an absent refs/stash beside a live reflog — is named with its own ls signature", () => {
  assert.match(noUndoAudit(), /`No\s+such\s+file\s+or\s+directory`\s+for\s+`refs\/stash`\s+alone/);
  assert.match(noUndoAudit(), /recover\s+from\s+the\s+SHAs\s+`cat`\s+prints,\s+do\s+not\s+rebase\s+over\s+it/);
});

// #149: step 1 used to rebase locally and `git push --force-with-lease`,
// denied unpredictably by the auto-mode classifier — 2 allowed / 2 denied on
// byte-identical invocations in one session — sometimes stranding a rebased
// head that never reached the remote, so `gh pr merge` landed the stale one.
// Step 1 now rebases server-side first: an API call, not a push, so the
// classifier is never consulted for it.
//
// THE CEILING: same as step4() above — presence, not correctness, and not
// that the fallback runs the way it's written.
function step1() {
  const start = "1. If the PR is behind";
  const at = DOC.text.indexOf(start);
  assert.notEqual(at, -1, `'${start}' moved — update this test`);
  const rest = DOC.text.slice(at + start.length);
  const end = rest.indexOf("2. Watch checks settle");
  assert.notEqual(end, -1, "step 1's end marker moved — update this test");
  return start + rest.slice(0, end);
}

test("step 1 rebases server-side first, not with a local force-push", () => {
  assert.match(step1(), /`gh pr update-branch <pr> --rebase`/);
  assert.match(step1(), /no local git command runs/);
});

test("step 1 falls back to a local, unpushed rebase when the server-side path can't run", () => {
  assert.match(step1(), /a real conflict, or `allow_update_branch` off/);
  assert.match(step1(), /Rebase locally, for verification only — this rebase never needs to reach the remote/);
  assert.match(step1(), /Report this path as `rebase-fallback-#<pr>`/);
});

// #408: a controller once told its merge bot to prove a post-rebase stale
// worktree safe with `git cherry origin/main HEAD` — trivially `+` for any
// unmerged PR, since main never had the PR's commits merged rebase or not.
// Measured directly (two local clones, one simulating the server-side rebase
// the other never sees) before writing this: origin/<branch> reads `-`
// (nothing unique), origin/main reads `+` on the identical stale HEAD.
test("step 1 names the correct upstream for proving a post-rebase worktree stale but safe", () => {
  assert.match(step1(), /read it against `origin\/<branch>` from the worktree/);
  assert.match(step1(), /\*\*not\*\* against `origin\/main`/);
});

// #447. The probe above told the bot to run `git cherry` and then stopped:
// neither result had an instruction, on the path that is now the default. Two
// separate rots follow from that, and each is pinned to its own contiguous
// string rather than to a word appearing somewhere in step 1.
//
// (a) The ORDERING must ride in the same sentence as the command. Step 4
// deletes the remote branch once the PR lands (#2196), so `origin/<branch>`
// stops existing at the merge and a probe run afterwards dies on a missing ref —
// which reads like the divergence it was meant to rule out. A constraint
// parked in a later paragraph is one a reader can reach the command without
// having read, so the assertion below spans command and constraint as one
// literal run of text and reds if they are split apart.
test("step 1's staleness probe carries its ordering constraint in the same sentence as the command", () => {
  assert.match(
    step1(),
    /read it against `origin\/<branch>` from the worktree \*\*before the merge, never after\*\*/,
  );
  // the reason, without which the constraint is an unexplained rule
  assert.match(step1(), /step 4 deletes the remote branch once the PR lands/);
  assert.match(step1(), /fails on a missing ref/);
});

// (b) The OUTCOME. `+` must be answered on the server-side path, and answered
// with the structural reason — the path rebases through the API and pushes
// nothing, and step 4 merges the remote head, so an unpushed local commit
// cannot enter the merge. The reason is pinned with the verdict on purpose: a
// bare "no STOP here" is exactly the sentence a later reader would delete for
// looking unjustified.
test("step 1 answers a `+` on the server-side path, with the structural reason", () => {
  assert.match(step1(), /Neither result halts this path/);
  assert.match(step1(), /this step rebases through the API and pushes nothing/);
  assert.match(step1(), /structurally unable to enter the merge/);
});

// (c) WHICH output is clean. An earlier draft of this paragraph called silence
// the clean answer, which is false for the case the paragraph is about:
// git-cherry emits a line per commit in `origin/<branch>..HEAD` and marks a
// patch-equivalent one `-` rather than dropping it, so a worktree that has
// fetched the rebase reads all-`-` and only an un-fetched one reads nothing
// (measured 2026-08-29 against real git — scratch repo, branch rebased onto an
// advanced main and force-pushed, clone left at the pre-rebase head; nothing
// before that clone fetched, a `-` per rebased commit after, a `+` in both
// once an unpushed commit was added). Pinned to the rule, not to the shape of
// either listing: the clean answer is `"unique": false`, and the listing is
// evidence of the patch read only.
test("step 1 defines the probe's clean answer as `\"unique\": false`, not as silence", () => {
  assert.match(step1(), /the clean answer is `"unique": false`, not the absence of output/);
  assert.match(step1(), /one that has fetched reads `-` for every rebased commit\. Both are `unique: false`/);
});

// A rebase drops a merge commit, so a superseded worktree whose branch carried
// one still holds that merge and reads `unique: true` with no work of its own.
// Both sites say so, or a reader takes the fallback's STOP for an unpushed commit.
test("both sites say a superseded worktree still carrying a dropped merge reads `unique: true`", () => {
  assert.match(step1(), /The exception is a fetched worktree whose branch carried a merge commit: the rebase drops the merge, so the worktree still holds a merge the branch lacks and reads `unique: true` though it holds no work of its own/);
  assert.match(fallbackBlock(), /`"unique": false` → behind, a worktree the rebase superseded included — unless its branch carried a merge commit the rebase dropped\. The worktree still holds that merge, so it reads `"unique": true`/);
});

// Both reads count, and the prose says why: the patch read alone passes an
// unpushed commit that repeats a carried change elsewhere in the file, and the
// tree comparison alone passes a revert of a carried change.
test("step 1 says why the verdict counts both the `+` and the tree comparison", () => {
  assert.match(step1(), /The `\+` alone misses an unpushed commit that repeats a change the branch carries at another place in the file, or differs from it by whitespace alone/);
  assert.match(step1(), /the tree comparison alone misses a commit that reverts a change the branch carries, which only the `\+` catches/);
  assert.match(step1(), /Exit 2 is no verdict — the read failed and the error is named — so report the worktree as unread, never as clean/);
});

// No raw `git cherry origin/<branch> HEAD` instruction is left for a bot to run
// by hand, at either site: both name the script's verdict instead.
test("no raw `git cherry origin/<branch> HEAD` hand instruction remains, and both sites run the script", () => {
  assert.doesNotMatch(DOC.text, /run `git cherry/);
  assert.doesNotMatch(DOC.text, /`git cherry origin\/<branch> HEAD` from the worktree/);
  assert.match(step1(), /unique-in-upstream\.mjs --worktree <worktree> --upstream origin\/<branch>/);
  assert.match(fallbackBlock(), /unique-in-upstream\.mjs --worktree <worktree> --upstream origin\/<branch>/);
});

// The other half of (b), and the one that costs real work if it rots: the new
// wording must NOT license skipping the STOP where the hazard is real. The
// verdict and the identifier are pinned here, inside the block that carries
// them; the RATIONALE gets its own tighter slice below, because the two rot
// independently — #1038 corrected a false reason while the verdict stayed
// right, and a pin holding both in one span cannot tell those apart.
//
// Sliced to the fallback, not to step 1: the server-side paragraph discusses
// this same STOP, so a step1()-wide assertion stayed green with the bullet
// gutted (measured by mutation, 2026-08-29).
function fallbackBlock() {
  const start = "**Fallback (server-side rebase unavailable).**";
  const at = DOC.text.indexOf(start);
  assert.notEqual(at, -1, `'${start}' moved — update this test`);
  const rest = DOC.text.slice(at + start.length);
  const end = rest.indexOf("2. Watch checks settle");
  assert.notEqual(end, -1, "the fallback block's end marker moved — update this test");
  return start + rest.slice(0, end);
}

test("the fallback's diverged-worktree STOP survives the primary path's `+` answer", () => {
  assert.match(fallbackBlock(), /\*\*Worktree ahead\*\* → STOP, report `worktree-diverged-#<pr>`/);
});

// The same false mechanism stated a third time, in the sentence that sends the
// bot to compare the two heads at all — "the rebase would carry an unreviewed
// local commit into the merge". Pinned positively in its own paragraph.
const headCheck = () =>
  DOC.paragraph("**Confirm the worktree head", "run-merge-bot.md's fallback head check", "```bash cd <repo> && git -C <worktree> rev-parse HEAD").text;

test("the fallback's head check states the mismatch as a corrupted verification, not a push into the merge", () => {
  assert.match(
    headCheck(),
    Pin.phrase("the rebase would fold an unreviewed local commit into the tree you verify, while the merge takes the remote head without it"),
  );
});

// #1512. The fallback's head check read `gh pr view <pr> --json headRefOid` as
// its SOLE comparison operand — the one field that lags the branch ref it is
// meant to describe, which is why step 1's own poll was moved off it (#903)
// and why the phase-1 dispatch site was moved off it (#1168). Both failure
// directions are live at this site: a false `worktree-diverged` STOP on a
// just-rebased worktree, and — the half that ships — a false EQUAL, because a
// worktree unfetched since the rebase and a PR object lagging the rebase hold
// the SAME pre-rebase sha, so the two stale values agree and the fallback
// verifies a tree the remote no longer has.
//
// These pins hold WHICH SOURCE the check turns on, not that a comparison
// exists. Measured: with the operand swapped, this file was 48/48 green on
// both the pre-fix and post-fix doc — `rev-parse HEAD` survives the swap, the
// `headRefOid` command survives in the block as the recorded diagnostic, and
// every arm's wording is unchanged. That is the shape the pins above cannot
// tell apart, and the reason these are mappings and bounded negatives rather
// than presences.
//
// MUTATION RECORD — #1512, scratch-copy method (`cp -R plugin/` to a tmp dir,
// mutate the copy, `node --test` the copy, read counts, discard; one mutant
// per copy, so the real checkout is never the subject). 18 semantic mutants,
// 9 controls, run against this file's 56 tests. 17 of 18 red, every red a
// true positive naming the pin whose claim was actually lost:
//
// The `ls-remote` line deleted from the command block; the block's "NOT the
// gate" comment reverted to the old one; the compare rule's re-admitting
// clause in all three wordings (naming `headRefOid` with and without
// "against", and naming "the PR object's head" with neither); the empty-read
// clause rewritten to fall back to the PR object; the `Equal` arm rewritten
// to accept either source; the one-re-read bound deleted; the refusal flipped
// to "take the newer reading and proceed"; the `Equal`-is-unreachable clause
// deleted; the fail-open clause deleted; the settle-window clause deleted;
// the `rev-parse origin/<branch>` prohibition deleted; the arm-discriminator
// paragraph deleted; the false-EQUAL clause deleted. Reverting the whole
// block to its pre-#1512 form reds 7.
//
// THE SURVIVOR, recorded rather than patched — see the count guard's own
// ceiling note: a re-admitting clause naming neither `headRefOid` nor
// "against" ("the PR object's value is also fine to use here") passes both
// counts, and is denied only by the block and the arms, which is where the
// instruction is actually executed.
//
// Controls all stayed 56/56 green: the compare rule rewrapped at 80 columns,
// the re-read paragraph at 70, the fail-open paragraph at 90 and the arm
// discriminator at 75; the unpinned measurement sentence reworded with
// different shas and a different git version; the unpinned "costing a pass"
// tail and the unpinned re-read rationale reworded; the block's operand
// comment reworded; and the out-of-scope `Worktree behind` arm's TRAILING
// SENTENCE reworded, its bolded head left untouched — that is the mutant
// that stayed green. Rewording the bolded head instead reds two tests this
// record does not own: the `arms()` test above, which pins
// "`**Worktree behind, or no worktree at all** → not a divergence`"
// verbatim, and the pre-existing `stopArm()` slice below, whose end bound is
// the literal string "- **Worktree behind". The pins refuse operand drift,
// not layout, and a tail-only reword of that arm does not reach them —
// its bolded head is owned by tests outside this record.

// The runnable half. A revert deletes the `ls-remote` line from the block, and
// the three-line block is the only place the operator is handed commands, so
// this is the one pin a revert cannot route around by rewording prose. Bounded
// to the block: `git ls-remote` recurs through step 1 above and `headRefOid`
// recurs through the whole file.
const headBlock = () =>
  DOC.between(
    "git -C <worktree> rev-parse HEAD",
    "**Compare the worktree head",
    "run-merge-bot.md's fallback head-check command block",
  ).text;

test("the fallback reads the branch ref, and marks the PR-object read as not the gate", () => {
  assert.match(headBlock(), Pin.phrase("git ls-remote origin refs/heads/<branch> | cut -f1"));
  // The demotion travels with the command, not only in prose three paragraphs
  // down: a reader who runs the block and stops reading must still not take
  // `headRefOid` for the verdict.
  assert.match(headBlock(), Pin.phrase("gh pr view <pr> --json headRefOid -q .headRefOid"));
  assert.match(headBlock(), Pin.phrase("NOT the gate"));
});

// The operand as a MAPPING — which source the worktree head is compared
// AGAINST. The positive clause and the prohibition fail independently: a
// mutant that names the ref while leaving `headRefOid` admissible reds on the
// prohibition, one that drops the ref entirely reds on the mapping.
//
// `git rev-parse origin/<branch>` is the false fix waiting beside the real
// one, and the reason it is pinned separately: a reader who learns only "not
// the PR object" reaches for the local remote-tracking ref, which is the very
// value a stale worktree was cut from — it agrees by construction and passes
// every tree the check exists to catch. #1168 pinned the same prohibition at
// the sibling site for the same reason.
const compareRule = () =>
  DOC.paragraph("**Compare the worktree head", "run-merge-bot.md's fallback compare rule", "**Why the ref and not `headRefOid`:").text;

test("the fallback compares against the branch ref, and forbids both cheaper operands", () => {
  assert.match(compareRule(), Pin.phrase("Compare the worktree head against the branch REF"));
  assert.match(
    compareRule(),
    Pin.phrase("never against `gh pr view <pr> --json headRefOid -q .headRefOid`"),
  );
  assert.match(compareRule(), Pin.phrase("Never `git rev-parse origin/<branch>` either"));
  assert.match(compareRule(), Pin.phrase("agrees with it by construction"));
  assert.match(compareRule(), Pin.phrase("never the operand this check turns on"));
});

// COUNT guard, and the ceiling on the presences above. Every assertion in
// that test is a presence, so a mutant that keeps all five verbatim and
// appends one clause re-admitting the PR object satisfies every one of them:
// measured, "…never the operand this check turns on — though where the ref
// read is awkward, comparing against `headRefOid` is acceptable." left this
// file 55/55 green. #1168 measured three mutants of exactly this class
// escaping its own literal negative at the sibling site, and answered with a
// count; this is that answer, over the two tokens such a clause has to use.
//
// Both counts are the paragraph AS WRITTEN. `headRefOid` is 3, not 2 — the
// prohibition spells the whole command, so `--json headRefOid -q .headRefOid`
// is two of them, and "The `headRefOid` read stays" is the third. `against`
// is 2: the mapping and the prohibition. A re-admitting clause has to add one
// or the other, whichever way it is worded.
//
// THE CEILING, measured rather than assumed: a clause that names neither
// token — "the PR object's head is also acceptable here" — passes both counts.
// What denies it is not this test but the block and the arms: the compare
// rule is prose, while `headBlock()` pins the commands the operator actually
// runs and `arms()` pins the place the verdict is actually taken, and neither
// admits the field. A doc mutated that way contradicts itself in one
// paragraph and still routes the reader to the ref.
test("no second operand is admitted beside the branch ref", () => {
  assert.equal(
    (compareRule().match(/headRefOid/g) ?? []).length,
    3,
    "the compare rule names headRefOid a fourth time — a re-admitting clause, under some wording the presences above all satisfy",
  );
  assert.equal(
    (compareRule().match(/\bagainst\b/g) ?? []).length,
    2,
    "a third compared-against clause entered the compare rule — the operand is no longer the ref and nothing else",
  );
});

// MAPPING guard, ceiling on the pin above. The prohibition is a presence pin,
// so a mutant that keeps it verbatim and re-admits the field through a second
// clause satisfies it — #1168 measured three such mutants escaping its own
// literal `doesNotMatch` at the sibling site. Two bounded negatives close the
// two places such a clause can live and still be obeyed.
//
// The empty-read clause is the first: "if the ref reads empty, use
// `headRefOid` instead" is the exception that reinstates the whole defect,
// and is exactly the mutant that escaped at the sibling site. This slice is
// that clause alone, where the PR object has no legitimate business at all.
const emptyReadClause = () =>
  DOC.between(
    "**An empty ref read is neither equal nor a mismatch**",
    "**Why the ref and not",
    "run-merge-bot.md's fallback empty-ref-read clause",
  ).text;

test("an unreadable ref refuses, and never falls back to the PR object", () => {
  assert.match(emptyReadClause(), Pin.phrase("report the ref as unreadable and stop, `blocked`"));
  assert.doesNotMatch(
    emptyReadClause(),
    /headRefOid/,
    "the empty-ref-read clause hands the verdict to the PR object — the exception that reinstates the defect",
  );
});

// The arms are the second place. They are where the verdict is actually
// taken, so a `headRefOid` named inside one ("**Equal** — against the ref or
// the PR head — → proceed") is the operand back, under a wording no literal
// negative above covers. The arms name no source today and need none: the
// paragraphs above resolve the operand before the reader reaches them.
const arms = () =>
  DOC.between("- **Equal** → proceed.", "**Plain `git fetch origin` only", "run-merge-bot.md's fallback arms").text;

test("no arm of the fallback names the PR object as a thing to compare against", () => {
  assert.doesNotMatch(
    arms(),
    /headRefOid/,
    "an arm names headRefOid — the verdict turns on the PR object again, whatever the paragraphs above say",
  );
  // Runs with the positives that make the negative mean something: a
  // `doesNotMatch` alone is satisfied by arms that were deleted.
  assert.match(arms(), Pin.phrase("**Equal** → proceed."));
  assert.match(arms(), Pin.phrase("**Worktree ahead** → STOP"));
  assert.match(arms(), Pin.phrase("**Worktree behind, or no worktree at all** → not a divergence"));
});

// The fail-open half, and the whole reason the OPERAND moved rather than the
// verdict gaining a settle window. Without it a reader is left with the false
// refusal alone — the cheap, visible half — and re-derives the settle-window
// remedy #1168's own ticket proposed, which fires only where the two operands
// disagree and so never reaches the pair that agrees. Pinned because that
// re-derivation restores the hole while looking like a fix.
//
// THE CEILING: the measurement sentence beside these clauses is deliberately
// unpinned — it is one run's reading at a sibling site, and re-measuring must
// not turn a test red.
const whyRef = () => DOC.paragraph("**Why the ref and not", "run-merge-bot.md's fallback fail-open rationale", "**Unequal → `git fetch origin` and").text;

test("the fallback says the PR-object compare fails open too, and that a re-read cannot fix it", () => {
  assert.match(whyRef(), Pin.phrase("both operands go stale in the SAME direction"));
  assert.match(whyRef(), Pin.phrase("fails OPEN as readily as it fails closed"));
  assert.match(whyRef(), Pin.phrase("the check reads **Equal**"));
  assert.match(
    whyRef(),
    Pin.phrase("Re-reading `headRefOid` on a settle window does not reach that half at all"),
  );
});

// The remedy for a mismatch and its bound, in one paragraph but four clauses
// that fail independently:
//
//   - no re-read at all, and a ref that moved mid-verification is read once
//     and acted on as a divergence;
//   - no bound, and the same instruction reads as "fetch until it agrees" —
//     the unbounded loop step 1 already had to be written out of once, and
//     the shape this doc forbids by name elsewhere;
//   - no refusal, and a head that moved during verification proceeds on an
//     audit of a tree that is gone;
//   - no `Equal`-is-unreachable clause, and the surviving mismatch can still
//     be let through as equal, which is #1512's own defect restored one
//     paragraph later than where it was removed.
const reRead = () => DOC.paragraph("**Unequal → `git fetch origin`", "run-merge-bot.md's fallback bounded re-read", "**Ahead or behind is the `unique` verdict").text;

test("a mismatch is re-read exactly once, then refused rather than waited out", () => {
  assert.match(reRead(), Pin.phrase("`git fetch origin` and read the ref once more"));
  assert.match(reRead(), Pin.phrase("Bounded at one re-read, never a third"));
  assert.match(reRead(), Pin.phrase("refuse: report `head-moved-after-label-#<pr>` and stop"));
  assert.match(reRead(), Pin.phrase("Do not read a third time"));
  assert.match(
    reRead(),
    Pin.phrase("**`Equal` is not among the outcomes a surviving mismatch can reach**"),
  );
});

// The consequence of the operand swap that the swap alone does not settle.
// Against `headRefOid` the stale-plus-lagging worktree read EQUAL and never
// reached the arms; against the ref it reaches them, and the arms are labelled
// ahead/behind — a linear vocabulary the case does not fit, because a rebase
// orphans the pre-rebase head, so the ref does not carry the worktree's
// commits BY SHA even though it carries every patch in them. Read literally,
// "commits the ref lacks" sends a worktree holding no work of its own to the
// STOP: the false refusal, re-entering through the arm labels after being
// removed from the operand. The discriminator is `git cherry`, which this
// step already established two paragraphs up, and pinning it is what keeps
// the arms' unchanged behaviour actually reachable.
const armRouting = () => DOC.paragraph("**Ahead or behind is", "run-merge-bot.md's fallback arm discriminator", "- **Equal** → proceed.").text;

test("which arm a surviving mismatch takes is decided by patch equivalence, not by the sha compare", () => {
  assert.match(armRouting(), Pin.phrase("Ahead or behind is the `unique` verdict of"));
  assert.match(armRouting(), Pin.phrase("unique-in-upstream.mjs --worktree <worktree> --upstream origin/<branch>"));
  assert.match(armRouting(), Pin.phrase("not the sha compare"));
  assert.match(armRouting(), Pin.phrase("`\"unique\": true` → ahead; `\"unique\": false` → behind"));
});

// The verdict is the script's, never a raw `git cherry` line: a patch id ignores
// position and whitespace, so the `-` an unpushed commit repeating a carried
// change reads would let it past the STOP. And a read that failed is no
// "behind": exit 2 takes the STOP, so an unread worktree never proceeds as clean.
test("the fallback's verdict is the script's, a failed read takes the STOP, and no raw cherry line decides", () => {
  assert.match(armRouting(), Pin.phrase("the verdict is not a raw `git cherry` line"));
  assert.match(armRouting(), Pin.phrase("reads `-` there and the STOP would not fire"));
  assert.match(armRouting(), Pin.phrase("Exit 2 is no verdict"));
  assert.match(armRouting(), Pin.phrase("and is not behind: take the STOP, report `worktree-diverged-#<pr>` and quote the error"));
});

// #1038's AC-4 is a property of the whole block, not of the two sentences that
// carried the false claim: no sentence in the fallback may say a local commit
// reaches the remote. The three positive pins cover the spans it was written
// in; this sweeps the rest, which is what catches a restore that lands in a
// paragraph nobody pinned. The negative runs with the property that MAKES it
// true on the same slice — the rebase is verification-only — because a bare
// `doesNotMatch` also passes on a slice that no longer says anything at all.
test("no sentence in the fallback claims the local rebase can carry a commit into the merge", () => {
  assert.match(
    fallbackBlock(),
    Pin.phrase("Rebase locally, for verification only — this rebase never needs to reach the remote"),
  );
  assert.doesNotMatch(fallbackBlock(), /carry[\s\S]{0,60}into the merge/);
});

// #1038. The STOP's verdict was right and its stated REASON was false: it
// justified halting because an unpushed commit is one "your rebase would
// carry into the merge", and the fallback contains no `git push`, no
// `--force` and no `--force-with-lease` at all. A refuter ran the documented
// sequence in a fixture: the unpushed commit appeared in neither the merge
// commit's ancestry nor its tree, while a control that pushed the rebased
// head did land it. The real hazard is the silent one — the fallback verifies
// the LOCAL rebased head, so a commit only the worktree holds moves the
// verified tree off the reviewed head and every green is measured against a
// tree no merge will take.
//
// Why the reason is load-bearing and not decoration: a bot that reasons from
// the old sentence, then observes that the fallback never pushes, can
// correctly conclude the stated hazard does not apply and proceed — the wrong
// action, reached from the page's own text. So the premise, the polarity
// clause and the wrong-tree clause are each pinned positively here, and the
// old reason's SHAPE is swept for one test above, over the whole fallback:
// a restore that replaces the corrected sentences reds these pins, while one
// that leaves both wordings standing — the two-sites-disagreeing shape this
// ticket exists to end — reds the sweep alone.
//
// Sliced to the arm itself, not to the whole fallback: `worktree-diverged`,
// the remote head and what gets verified all recur through the block's later
// paragraphs, and the sibling `Worktree behind` arm is the end bound, so a
// rationale lifted out of the bullet into prose below it reds here.
//
// MUTATION RECORD — #1038, scratch-copy method (`cp -R plugin/` to a tmp dir,
// mutate the copy, `node --test` the copy, read counts, discard; one mutant
// per copy, so the real checkout is never the subject). 16 semantic mutants,
// 8 controls, run against this file's 44 tests. Every mutant reds, and every
// red is a true positive:
//
// Red exactly one pin, the right one — the STOP rationale deleted; its
// polarity flipped to "can enter the merge"; the wrong-tree clause deleted;
// the rationale lifted out of the bullet into a paragraph below the arms (the
// slice bound); the fix-agent premise deleted; the verdict and identifier
// dropped (reds the verdict test alone, not the rationale one); the head
// check's verification clause softened to "the heads differ"; the old reason
// re-added BESIDE the corrected one at either site (reds the sweep alone);
// and each of the server-side paragraph's two corrected clauses deleted.
// Restoring the old reason by REPLACEMENT at either site reds two — that
// site's positive pin and the sweep — as does deleting the verification-only
// property, which reds the sweep and step 1's own fallback test.
//
// Controls all stayed 44/44 green: the STOP arm rewrapped at 80 columns, the
// premise at 60, the head check and the server-side paragraph at 70, the
// three unpinned sentences reworded (the silent-failure tail, the `+`-report
// tail, the head-check heading), and the sibling `Worktree behind` arm
// reworded — the pins refuse drift, not layout, and they do not reach the
// arm the ticket put out of scope.
const stopArm = () =>
  DOC.between("- **Worktree ahead**", "- **Worktree behind", "run-merge-bot.md's fallback arms").text;

test("the STOP halts on verification against the wrong tree, not on a commit carried into the merge", () => {
  // the premise the old assertion carried on its true half: WHAT produces the
  // divergence. Retained here, or correcting the reason would quietly drop it.
  assert.match(stopArm(), Pin.phrase("leaves an unpushed, unreviewed commit that a clean-tree audit passes"));
  assert.match(
    stopArm(),
    Pin.phrase("Nothing on this path pushes, so that commit cannot enter the merge — what it corrupts is the verification"),
  );
  assert.match(
    stopArm(),
    Pin.phrase("both the `origin/main...HEAD` diff and the suite run against a tree that is not the reviewed head"),
  );
});

// The second site, and the reason a one-sentence fix would have been worse
// than the defect: the server-side paragraph did not merely omit the
// correction, it LAUNDERED the false reason — it told the reader that "your
// rebase would carry into the merge" names a hazard belonging to the fallback
// "where it still applies". Fix the STOP alone and that sentence stays on the
// page insisting the wrong reason is right, one paragraph above the bullet
// that now disagrees with it. Pinned inside the paragraph that carries the
// cross-reference, so the two sites cannot drift apart again in silence.
const plusOutcome = () =>
  DOC.paragraph("**Neither result halts this path", "run-merge-bot.md's `+` outcome paragraph", "**Two, and only two, reasons this").text;

test("the server-side paragraph routes no carry-into-the-merge rationale to the fallback", () => {
  assert.match(plusOutcome(), Pin.phrase("neither path can carry a local commit to the remote, because neither pushes"));
  assert.match(
    plusOutcome(),
    Pin.phrase("so a commit only the worktree holds makes the verified tree something other than the reviewed head"),
  );
  assert.doesNotMatch(plusOutcome(), /carry[\s\S]{0,60}into the merge/);
});

// #447 AC-3, and the reason this pin reaches across files: run-team's failure
// table promised `worktree-diverged-#<pr>` for "the worktree ahead of the PR
// head" with no path qualifier, while the halt itself lives only in the
// fallback. Whichever file is edited alone, the other goes back to lying.
const RUN_TEAM = Pin.file(join(REPO, "skills", "run-team", "SKILL.md"));

// Sliced to the failure table alone. Unbounded, `worktree` and `fallback` both
// occur freely elsewhere in a file thousands of lines long.
function failureTable() {
  const start = "## Failure handling";
  const at = RUN_TEAM.text.indexOf(start);
  assert.notEqual(at, -1, `'${start}' moved — update this test`);
  const rest = RUN_TEAM.text.slice(at + start.length);
  const end = rest.indexOf("A red PR never silently becomes");
  assert.notEqual(end, -1, "the failure table's end marker moved — update this test");
  return rest.slice(0, end);
}

test("run-team scopes the diverged-worktree row to the fallback, not to every merge path", () => {
  assert.match(
    failureTable(),
    /\| Merge bot finds the worktree ahead of the PR head \*\*on the local-rebase fallback\*\* \|/,
  );
});

// #903: the poll read `gh pr view <pr> --json headRefOid` — the one field that
// desyncs from the branch it is meant to be watching. Measured on this repo:
// `gh pr update-branch --rebase` landed and moved the ref to 221f4e9 while
// headRefOid stayed on the pre-rebase 8bc2cc4 with no CI run on the new head,
// so the poll read a landed rebase as un-landed for all 60 iterations and fell
// through to the local-rebase fallback — which would have replayed commits the
// remote already carried. Both halves pinned: the ref read must be PRESENT, and
// the sentence naming which source is authoritative must survive with it. The
// second assert is what stops a future edit reverting the mechanism while
// leaving a now-lying rationale behind.
test("step 1 polls the branch ref, not the PR object's head", () => {
  // anchored to the POLL assignment inside the loop, not to any ls-remote in
  // step 1 — the `pre=` line uses the same command, so a bare presence match
  // stays green when only the loop body is reverted. Measured: it did.
  assert.match(step1(), /\n\s+post=\$\(git ls-remote origin "\$ref" \| cut -f1\)/);
  assert.match(step1(), /\*\*Poll `git ls-remote`, not `gh pr view headRefOid`\*\*/);
  // The DETECTOR, not just the fix. Both prose rules above describe a `pr_head`
  // field the printf has to actually emit, so deleting it leaves the doc
  // describing a field it no longer prints. Measured: with only the two asserts
  // above, deleting the printf field left this file 15/15 and the suite
  // 1155/1155, byte-identical to baseline. Bare /pr_head/ and /headRefOid/
  // matches were measured green on that same mutant too — `headRefOid` survives
  // in the headline and in "Keep the `headRefOid` read", and `pr_head` in the
  // desync verdict and the `<pr_head>` ancestry command — so both are anchored
  // to their own line here. #1895 moved the rebase call's own output onto the
  // fire block's report, so this line ends at `pr_head`.
  assert.match(step1(), /\n\s+printf 'rc=%s branch=%s pre=%s post=%s pr_head=%s\\n'/);
  // #910: the field is the re-poll's result, never a read of its own. This
  // line used to carry an inline `"$(gh pr view <pr> --json headRefOid -q
  // .headRefOid)"`, a single read of the PR object taken in the instant the
  // ref poll broke, which is the lag window the settle paragraph measures.
  // Anchored to its own line like the format string above: `pr_head` recurs
  // through step 1, so a bare match survives the inline read being restored.
  assert.match(step1(), /\n\s+"\$pr_head"\n/);
});

// The settle-window paragraph is bracketed in the doc by two rules that ARE
// pinned — the test above anchors the headline naming which source is
// authoritative, the ancestry test further below the precondition — and
// neither reaches the paragraphs between them. That gap is the shape #1147 was
// scored for in this branch's own tier row: every explanatory sentence around a
// mandate pinned, the mandate itself left bare, so inverting it to "either is
// fine" costs nothing. Measured against the doc as it stood before this test
// existed: inverting the imperative to "report the desync on the first
// `headRefOid` read … without any re-poll or cap", deleting the whole
// paragraph, and reverting the prose hunk outright each left the whole suite
// green. So this anchors the two imperative clauses and nothing else. The other
// two paragraphs in the narrower settle-window-to-ancestry stretch — the empty
// `pr_head` and the surviving desync — are pinned by the tests that follow it
// (#1948), so no paragraph from the settle window to the ancestry rule is bare
// now. The wider #1147 gap this paragraph opens with (headline to ancestry)
// still holds other unpinned paragraphs outside that stretch — #1948's own
// scope stops at the settle window and the surviving desync, not the whole gap.
//
// The clauses are split because they fail independently: dropping "on the same
// bounded cap" turns a bounded re-poll into an unbounded one while the "only if"
// clause still reads correctly, and dropping "only if … runs out" restores the
// single-read verdict while the re-poll instruction still stands.
//
// THE CEILING: the surrounding measurement sentence is deliberately unpinned —
// it reports one run's observed attempt numbers and wall clocks, and re-measuring
// must not turn a test red.
test("step 1 re-polls before calling a desync, and that mandate is pinned", () => {
  assert.match(
    step1(),
    /re-poll `headRefOid` on the same bounded cap you already use for `ls-remote`/,
  );
  assert.match(
    step1(),
    /report the desync only if `pr_head` is still on `pre` when that cap runs out/,
  );
});

// #1946 added the third outcome of that re-poll: `pr_head` still EMPTY when
// the cap runs out. It landed between the settle-window paragraph and the
// desync verdict with no pin, and #1948 measured the whole file green with the
// paragraph deleted and with its imperative inverted to fold the empty read
// into the desync and feed it to the ancestry check. Three clauses, each
// failing alone:
//
//   - no "unreadable" report, and the empty read has no row of its own;
//   - the "rather than folding it into" negation split from the "either the
//     desync above or the landed row" list it governs, and the empty read
//     gets filed as one of the two outcomes it is neither of — measured: two
//     independent presence asserts here (one per side) both stayed green
//     when "rather than folding it into" was reworded to "then fold it
//     into", the exact inversion the test title forbids. Bound to one
//     contiguous span instead so the negation and its list cannot drift
//     apart;
//   - no ancestry refusal, and `git merge-base --is-ancestor` is run with an
//     empty operand, which has no head in it to place.
//
// Bounded by `paragraph()`, not `step1()`: step 1 runs ~60 lines through the
// fallback, and a copy of any of these clauses there would hold a step-1 pin
// green with this paragraph gone. Matched through `phrase()`, so a rewrap
// stays green. THE CEILING: the paragraph's rationale — why an empty value only
// proves the LAST read failed — is deliberately unpinned; it can be reworded
// freely.
const emptyPrHead = () =>
  DOC.paragraph("**`pr_head` still empty once the re-poll cap runs out", "run-merge-bot.md step 1 empty pr_head", "**A desync that DOES survive the").text;

test("step 1 reports a pr_head still empty after the cap as unreadable, never as a desync or a landed rebase", () => {
  assert.match(emptyPrHead(), Pin.phrase("Report the PR-object read as unreadable"));
  assert.match(
    emptyPrHead(),
    Pin.phrase("unreadable rather than folding it into either the desync above or the landed row"),
  );
});

test("step 1 never feeds an empty pr_head into the close-and-reopen ancestry check", () => {
  assert.match(emptyPrHead(), Pin.phrase("do not feed an empty `pr_head` into the close-and-reopen check"));
});

// The verdict the settle window exists to delay, unpinned until #1948 though
// it is the one outcome the bot must not act on. Four clauses, each failing
// alone: the controller routing, the two forbidden repairs, and the stop. The
// reason the local rebase is forbidden is pinned apart from the prohibition, so
// "because" → "since" leaves both green while dropping either reds.
const survivingDesync = () =>
  DOC.paragraph("**A desync that DOES survive the cap", "run-merge-bot.md step 1 surviving desync", "**The controller's remedy is close-and-reopen, and").text;

test("step 1 hands a desync that survives the cap to the controller and repairs nothing itself", () => {
  assert.match(survivingDesync(), Pin.phrase("is the one state that needs a controller"));
  assert.match(survivingDesync(), Pin.phrase("do not retry the rebase"));
  assert.match(survivingDesync(), Pin.phrase("do not rebase locally"));
  assert.match(survivingDesync(), Pin.phrase("the remote is already correct"));
  assert.match(survivingDesync(), Pin.phrase("Report it and stop"));
});

// #903's expensive half. Close-and-reopen is the usual remedy for a desynced PR
// and is normally reversible — but a rebase orphans the recorded head by
// construction, and that is the very event that produced the desync. Measured:
// three reopen attempts on #903 each returned `Could not open the pull request`,
// and the only recovery was a replacement PR (#908), losing the review thread
// and every label on it. The precondition is the whole rule, so it is pinned
// alongside the verdict it forces.
test("step 1 requires an ancestry check before closing a desynced PR", () => {
  assert.match(step1(), /git merge-base --is-ancestor <pr_head> origin\/<branch>/);
  assert.match(step1(), /Non-ancestor → \*\*do not close\*\*/);
});

// --- #910: step 1's block, lifted from the fence and executed ---------------
//
// The settle paragraph says a desync is not a desync until it survives a
// bounded re-poll, and the block used to read `headRefOid` once, inline in its
// printf, so a bot that ran the block and stopped reading reported one for a
// state that clears itself. The ruling on #910 put the re-poll in the block.
// The behaviour it asks for cannot be seen by a string pin: a loop's bound, its
// break condition, and which outcomes enter it. So these RUN the block, the way
// shell-traps-prose.test.mjs runs this document's monitor. `git`, `gh` and
// `sleep` are stubbed, each probe answers from a per-case sequence (its last
// value repeating), and every call is logged, so a case asserts what the block
// printed and how many times it asked.
//
// The stubs are shell functions defined ahead of the block, not executables on
// PATH. A function shadows a command in all three shells, `$(…)` and pipelines
// included, and a freshly written executable is scanned on its first exec under
// macOS: measured here at ~5s per stub, 15s a run for three, where the
// functions cost nothing.
//
// THE CEILING: nothing here contacts GitHub, and `sleep` is logged, not taken,
// so this measures the block's control flow and not real lag or wall time.
// `seq` and `cut` are the real ones. `<pr>` is filled in, because a bot fills
// it in, and left literal the shell reads it as two redirections.
//
// #1895 split the block in two: a fire block that reads `pre` and calls
// `gh pr update-branch`, and a poll block handed `rc`, `branch` and `pre` off
// the fire block's report line. Both run here, in sequence, against one case
// directory, and the poll's `<rc>`/`<branch>`/`<pre>` are filled from what the
// fire block PRINTED — the hand-off a bot makes — so a fire-to-poll value the
// report line drops
// reds here instead of being carried in by the test.
const BASH_BLOCKS = [...DOC.text.matchAll(/```bash\n([\s\S]*?)```/g)].map((m) => m[1]);
const STEP1_FIRE = BASH_BLOCKS.filter((b) => b.includes("gh pr update-branch <pr> --rebase"));
assert.equal(
  STEP1_FIRE.length,
  1,
  `expected exactly one bash block running gh pr update-branch, found ${STEP1_FIRE.length}; update this test`,
);
const STEP1_POLL = BASH_BLOCKS.filter((b) => b.includes("<pre>") && b.includes("seq 1 60"));
assert.equal(
  STEP1_POLL.length,
  1,
  `expected exactly one bash block polling from a handed-over <pre>, found ${STEP1_POLL.length}; update this test`,
);

// `next`: one value per line in "$1", one consumed per call, the last one
// repeating once the sequence runs out. Arithmetic, not a bare `[ -gt ]`, on
// wc's count: BSD wc pads it with spaces. The counters are files because most
// calls run in a `$(…)` subshell, where a variable would not survive. An empty
// `ls` value is a failed read: no line at all, which `cut -f1` turns into an
// empty `post`. `return`, never `exit`, with one exception: `sleep` runs in
// the block's own shell, so its `exit` is the harness-deadline stand-in — with
// `$CASE/kill` holding a count, the sleep that reaches it ends the whole block
// mid-poll, no report line printed, and clears the file so a re-issue runs on.
const STEP1_STUBS = `next() {
  stub_n=$(cat "$1.n" 2>/dev/null || echo 0); stub_n=$((stub_n+1)); echo "$stub_n" >"$1.n"
  stub_last=$(($(wc -l <"$1"))); [ "$stub_n" -gt "$stub_last" ] && stub_n=$stub_last
  sed -n "\${stub_n}p" "$1"
}
git() {
  [ "$1" = ls-remote ] || { echo "unexpected: git $*" >&2; return 97; }
  echo ls-remote >>"$CASE/log"
  stub_sha=$(next "$CASE/ls")
  [ -z "$stub_sha" ] || printf '%s\\t%s\\n' "$stub_sha" "$3"
}
gh() {
  case "$*" in
    "pr view 42 --json headRefName -q .headRefName") echo feat ;;
    "pr update-branch 42 --rebase")
      echo update-branch >>"$CASE/log"
      [ "$UPDATE_RC" -eq 0 ] || { echo "GraphQL: merge conflict" >&2; return "$UPDATE_RC"; }
      echo "PR branch updated" ;;
    "pr view 42 --json headRefOid -q .headRefOid")
      echo headRefOid >>"$CASE/log"
      next "$CASE/head" ;;
    *) echo "unexpected: gh $*" >&2; return 97 ;;
  esac
}
sleep() {
  echo "sleep $*" >>"$CASE/log"
  [ -f "$CASE/kill" ] && [ "$(grep -c '^sleep' "$CASE/log")" -ge "$(cat "$CASE/kill")" ] && { rm "$CASE/kill"; exit 137; }
  return 0
}
`;
const STEP1_FIRE_SCRIPT = STEP1_STUBS + STEP1_FIRE[0].replaceAll("<repo>", ".").replaceAll("<pr>", "42");
const step1PollScript = ({ rc, branch, pre }) =>
  STEP1_STUBS + STEP1_POLL[0].replaceAll("<repo>", ".").replaceAll("<pr>", "42").replaceAll("<rc>", rc).replaceAll("<branch>", branch).replaceAll("<pre>", pre);

const STEP1_DIR = tempDir("merge-bot-step1-");

const step1HasShell = (s) => {
  try {
    execFileSync(s, ["-c", "exit 0"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
};
// sh and bash exist on every runner; zsh, the shell this document says it runs
// under, is absent on ubuntu-latest and is skipped there rather than faked.
const STEP1_SHELLS = ["sh", "bash", "zsh"].filter(step1HasShell);

const PRE = "a".repeat(40);
const POST = "b".repeat(40);
const THIRD = "c".repeat(40);

// The timeout is the bound's own witness: a re-poll rewritten as an unbounded
// `until` spins on a PR object that never moves, and reds here instead of
// hanging the suite.
function step1Case({ ls, head, updateRc = 0 }) {
  const dir = mkdtempSync(join(STEP1_DIR, "case-"));
  const lines = (xs) => xs.map((x) => `${x}\n`).join("");
  writeFileSync(join(dir, "ls"), lines(ls));
  writeFileSync(join(dir, "head"), lines(head));
  writeFileSync(join(dir, "log"), "");
  return { dir, env: { ...process.env, CASE: dir, UPDATE_RC: String(updateRc) } };
}

function step1Script(c, name, text) {
  const script = join(c.dir, name);
  writeFileSync(script, text);
  return script;
}

const step1Run = (shell, c, script) => execFileSync(shell, [script], { encoding: "utf8", timeout: 30_000, env: c.env });

// The fire block's report line, parsed the way a bot reads it to fill the
// poll's `<rc>` and `<pre>`.
function fireStep1(shell, c) {
  const stdout = step1Run(shell, c, step1Script(c, "fire.sh", STEP1_FIRE_SCRIPT));
  const fired = /^rc=(\S*) branch=(\S*) pre=(\S*)$/m.exec(stdout);
  assert.ok(fired, `${shell}: the fire block printed no rc/pre line:\n${stdout}`);
  return { rc: fired[1], branch: fired[2], pre: fired[3] };
}

function step1Report(shell, c, stdout) {
  const report = /^rc=(\S*) branch=\S* pre=(\S*) post=(\S*) pr_head=(\S*)$/m.exec(stdout);
  assert.ok(report, `${shell}: the poll block printed no report line:\n${stdout}`);
  const log = readFileSync(join(c.dir, "log"), "utf8").split("\n").filter(Boolean);
  const firstRead = log.indexOf("headRefOid");
  return {
    rc: report[1],
    pre: report[2],
    post: report[3],
    prHead: report[4],
    fires: log.filter((l) => l === "update-branch").length,
    reads: log.filter((l) => l === "headRefOid").length,
    sleeps: log.filter((l) => l.startsWith("sleep")),
    // The re-poll's own sleeps: every one after the first PR-object read. The
    // ref poll's sleeps all come before it.
    repollSleeps: firstRead === -1 ? 0 : log.slice(firstRead).filter((l) => l.startsWith("sleep")).length,
  };
}

function runStep1(shell, fixture) {
  const c = step1Case(fixture);
  const poll = step1Script(c, "poll.sh", step1PollScript(fireStep1(shell, c)));
  return step1Report(shell, c, step1Run(shell, c, poll));
}

test("step 1 re-polls a lagging PR object and reports the head it caught up to", () => {
  for (const shell of STEP1_SHELLS) {
    // The measured shape: the ref moved on the first poll, and the PR object
    // followed a few reads later. A single read reports `pre` here, and that is
    // a desync verdict for a state that cleared itself.
    const lag = runStep1(shell, { ls: [PRE, POST], head: [PRE, PRE, PRE, POST] });
    assert.equal(
      lag.prHead,
      POST,
      `${shell}: pr_head reported ${lag.prHead} after the PR object caught up on read 4; the block read it too early`,
    );
    assert.equal(lag.reads, 4, `${shell}: expected 4 PR-object reads (3 lagging, 1 caught up), got ${lag.reads}`);
    assert.equal(lag.repollSleeps, 3, `${shell}: expected one sleep between each pair of reads, got ${lag.repollSleeps}`);
    // An empty read is no answer, so it cannot end the wait either.
    const blank = runStep1(shell, { ls: [PRE, POST], head: ["", POST] });
    assert.equal(blank.prHead, POST, `${shell}: an empty PR-object read ended the re-poll`);
    assert.equal(blank.reads, 2, `${shell}: expected the empty read to be re-polled once, got ${blank.reads} reads`);
  }
});

test("step 1 reports a desync only after the re-poll has run its 60 × 5s cap", () => {
  for (const shell of STEP1_SHELLS) {
    const stuck = runStep1(shell, { ls: [PRE, POST], head: [PRE] });
    assert.equal(stuck.post, POST, `${shell}: fixture: the ref moved, so this is the desync signature`);
    assert.equal(stuck.prHead, PRE, `${shell}: a PR object that never moved was reported as ${stuck.prHead}`);
    assert.equal(
      stuck.reads,
      61,
      `${shell}: the desync was reported after ${stuck.reads} PR-object reads; the cap is one read plus 60 re-polls`,
    );
    assert.equal(stuck.repollSleeps, 60, `${shell}: expected 60 re-poll sleeps, got ${stuck.repollSleeps}`);
    assert.deepEqual(
      [...new Set(stuck.sleeps)],
      ["sleep 5"],
      `${shell}: every wait is the ref poll's own 5s, got ${[...new Set(stuck.sleeps)].join(", ")}`,
    );
  }
});

// What the re-poll must NOT hold up. It is gated on the one outcome that can
// produce the desync signature: `rc=0`, `post` non-empty, `post != pre`. The
// other rows of the four-outcome list take the fallback, and a five-minute wait
// on the PR object in front of each one would be spent on a question nobody
// asked. A PR object already off `pre` has answered, even on a third sha: that
// is merge-gate.mjs's `head-moved-after-label`, not this loop's to wait out.
test("step 1 takes one plain PR-object read wherever the ref did not land, or the PR object already moved", () => {
  const cases = [
    ["a non-zero rc", { updateRc: 1, ls: [PRE], head: [PRE] }, { rc: "1", prHead: PRE }],
    ["a ref that never moved", { ls: [PRE], head: [PRE] }, { post: PRE, prHead: PRE }],
    ["an unreadable ref", { ls: [PRE, ""], head: [PRE] }, { post: "", prHead: PRE }],
    ["a PR object already on post", { ls: [PRE, POST], head: [POST] }, { post: POST, prHead: POST }],
    ["a PR object on a third sha", { ls: [PRE, POST], head: [THIRD] }, { post: POST, prHead: THIRD }],
  ];
  for (const shell of STEP1_SHELLS) {
    for (const [what, fixture, want] of cases) {
      const got = runStep1(shell, fixture);
      for (const [k, v] of Object.entries(want)) {
        assert.equal(got[k], v, `${shell}, ${what}: ${k} reported ${JSON.stringify(got[k])}`);
      }
      assert.equal(got.reads, 1, `${shell}, ${what}: expected one plain PR-object read, got ${got.reads}`);
      assert.equal(got.repollSleeps, 0, `${shell}, ${what}: the block waited on the PR object ${got.repollSleeps} times`);
    }
  }
});

// #1895. The poll outlives omp's bash-backgrounding deadline on its COMMON
// path: the PR object's measured 84s-2min lag alone runs past omp's ~60s
// backgrounding, and a deadline kills the poll with
// no report line. The recovery the doc names is re-issuing the poll with the
// fire block's `pre`, and what has to hold is that the recovery reports the
// rebase as LANDED. Before the split the block could only be re-run whole,
// which re-read `pre` off a ref the rebase had already moved, and
// `gh pr update-branch` then answered "no new commits": reproduced against the
// pre-split doc with these stubs, the re-run fired the rebase twice and printed
// `rc=1` with `pre` and `post` both the rebased head — the already-current row,
// for a rebase that landed and was never verified. A poll that re-derives `pre`
// itself reds here the same way, reporting `post` equal to `pre`.
test("step 1's poll, cut off mid-re-poll and re-issued with the fire block's pre, reports the landed rebase", () => {
  for (const shell of STEP1_SHELLS) {
    // The ref moves at once; the PR object lags 12 reads, and the deadline
    // lands on the re-poll's 5th sleep, inside that lag.
    const c = step1Case({ ls: [PRE, POST], head: [...Array(12).fill(PRE), POST] });
    const poll = step1Script(c, "poll.sh", step1PollScript(fireStep1(shell, c)));
    writeFileSync(join(c.dir, "kill"), "5");
    const cut = spawnSync(shell, [poll], { encoding: "utf8", timeout: 30_000, env: c.env });
    assert.equal(cut.status, 137, `${shell}: the deadline stand-in did not end the poll:\n${cut.stdout}${cut.stderr}`);
    assert.doesNotMatch(cut.stdout, /^rc=/m, `${shell}: the cut-off poll printed a report line — the fixture no longer models a deadline`);
    const reissued = step1Report(shell, c, step1Run(shell, c, poll));
    assert.deepEqual(
      { rc: reissued.rc, pre: reissued.pre, post: reissued.post, prHead: reissued.prHead },
      { rc: "0", pre: PRE, post: POST, prHead: POST },
      `${shell}: the re-issued poll did not report the rebase as landed`,
    );
    assert.equal(reissued.fires, 1, `${shell}: recovering the poll fired the rebase again`);
  }
});

// The deadline half of #1895, the way step 2's CI wait and the grace wait
// carry theirs.
test("step 1's poll runs in one eval cell, never bash plus wait", () => {
  const pair = DOC.between("The poll:", "**Poll `git ls-remote`, not", "run-merge-bot.md step 1 poll rule").text;
  assert.match(pair, Pin.phrase("one Python `eval` cell"));
  assert.match(pair, Pin.phrase("its cell `timeout` at 900s or more"));
  assert.match(pair, Pin.phrase("never `bash` plus `wait`"), "the rule no longer forbids the bash+wait form that backgrounds past ~60s");
});

// #908: a controller brief predicted the merge would be "a fast-forward". True
// of the CONTENT (merge tree == pin tree == 988f29d1, `git diff` empty) and false
// of the SHAPE — `gh pr merge --merge` wrote two parents. The distinction is not
// cosmetic: prove-merge.sh guards the SHAPE with `[ "$parents" -ge 2 ]`, dying
// at "has no second parent — not a merge commit", and die() exits 2 — so an
// actual fast-forward yields no proof and a halt. Anchored on those strings
// rather than a line number, which drifted repeatedly here (#1136). Pinned so
// a future member cannot read the doc as permitting one.
test("step 4 says why --merge is load-bearing, not merely which flag to type", () => {
  assert.match(step4(), /\*\*`--merge` \(no-ff\) is load-bearing, not stylistic/);
  assert.match(step4(), /has no second parent — not a merge commit/);
  // pins the VALUE, not the markdown around it: a cosmetic reflow dropping the
  // bold must not red a correct document. Still discriminating — measured,
  // `exits **1**` reds this assert both with and without the bold.
  assert.match(step4(), /exits\s+\**2\**/);
});

// #18. Load-bearing like its sibling paragraphs in this section: without this
// pin, a future edit could soften "write it against `gates` instead" or drop
// it, and the doc would go on recommending a sanity check against a flat field
// that flips its own polarity per proof path.
test("step 4 says to read gates, not the flat fields", () => {
  assert.match(step4(), /Read `gates`, not the flat fields/);
  assert.match(step4(), /write it against `gates` instead/);
});

test("step 4 expects the fallback path to disprove, not to silently count as proved", () => {
  assert.match(step4(), /A `rebase-fallback-#<pr>` merge is expected to disprove here/);
  assert.match(step4(), /never as `proved`/);
});

// Bounded to the Report line itself. An unbounded whole-file match is the
// vacuous pin this file's header forbids: the token surviving anywhere else in
// the doc would mask its removal from the vocabulary list.
test("the report vocabulary includes rebase-fallback", () => {
  assert.match(DOC.text, /^Report merged [^\n]*rebase-fallback-#X/m);
});

// #2295: step 4 tells the bot to report each kept branch, so the token has to
// be in the vocabulary the bot reports from. Bounded to the Report line, as above.
test("the report vocabulary includes branch-kept", () => {
  assert.match(DOC.text, /^Report merged [^\n]*branch-kept-#X/m);
});

// #1806 (spec 2026-09-24 § 5, ADR 0012 Decision 3). Step 3 is ONE script run
// twice, and the merge rests on the second run: a conclusion can invert under
// a fixed run id and a CI wait sits between the two readings. Sliced to step 3
// alone — `merge-gate`, `exit 0` and `gh pr merge` all recur through step 4
// and the report line, so an unbounded match survives the rule's deletion.
// These replace the retired `gateProof()` block: that section's synthetic
// fixtures and plain-`mkdir` claim moved into `merge-gate.test.mjs` as cases.
const step3 = () =>
  DOC.between("3. **Gate the merge with `merge-gate.mjs`", "4. `gh pr merge <pr> --merge`", "run-merge-bot.md step 3").text;

test("step 3 runs the merge gate twice and merges only on the second exit 0", () => {
  const s = step3();
  assert.match(s, /~\/\.omp\/plugins\/node_modules\/@feigi\/fleet-ctl\/scripts\/fleet-run merge-gate\.mjs --pr <pr> --pre <pre> --post <post>/);
  assert.match(
    s,
    Pin.phrase("**Run it again immediately before `gh pr merge`, and merge only on that second exit 0.**"),
    "step 3 no longer re-runs the gate at the merge instant — a conclusion that inverted under the same run id, or a label pulled during the CI wait, merges on the first reading",
  );
});

test("step 3 waits on an unfinished run instead of skipping the PR, and only then", () => {
  // The one exit 1 that is not a skip. Collapsed into "any exit 1 → skip",
  // every freshly rebased PR is skipped, because its run is always in flight
  // on the first reading.
  assert.match(
    step3(),
    Pin.phrase("Exit 1 with a `ci:…` `reason` and some `ci.runs[]` entry whose `runId` is set and `status` is not `completed` → a run has started but not finished: wait on every such entry (step 2), then run it again."),
    "step 3 no longer separates the not-yet-finished run from a real refusal",
  );
});

// #1817. Right after `gh pr update-branch --rebase`, GitHub has not yet
// registered a run for the rebased head: `ci.runId` and `ci.status` both read
// `null`, which the arm above's "`ci.status` not `completed`" condition also
// matches — collapsed together, a bot reading this prose is sent to wait on
// `ci.runId` (step 2) with a `null` id, i.e. `gh run view null`. This pins
// the no-run case as its own arm, never routed through step 2's blocking wait.
test("step 3 waits and re-gates on a null ci.runId instead of routing it into step 2's wait", () => {
  const s = step3();
  assert.match(
    s,
    Pin.phrase("Exit 1 with every unfinished `ci.runs[]` entry's `runId` **null** and no entry `completed` with a `conclusion` other than `success` (`reason` reads `ci:<workflow file>: no run whose headSha equals`) → GitHub has not yet registered a run of that workflow file for this head at all"),
    "step 3 no longer carves the no-run-yet case out of the unfinished-run wait",
  );
  assert.match(
    s,
    Pin.phrase("never route this into step 2's `gh run view <run-id>` poll with a null id"),
    "step 3 no longer warns against waiting on step 2's blocking call with a null run id",
  );
  assert.match(
    s,
    Pin.phrase("Wait 15s and run the gate again instead, capped at 20 attempts (~5 minutes); no run within that cap → skip the PR and report `<reason>-#<pr>`"),
    "step 3 no longer bounds the no-run-yet wait, or no longer reports when the cap is exhausted",
  );
});

test("step 3 still skips a real refusal that is neither the unfinished-run wait nor the no-run-yet wait", () => {
  assert.match(
    step3(),
    Pin.phrase("the same as any other exit 1. Any other exit 1 → skip the PR"),
    "step 3 no longer distinguishes the two waits above from every other exit 1",
  );
});

test("step 3 reads exit 2 as could-not-evaluate, never as a verdict about the PR", () => {
  const s = step3();
  assert.match(s, Pin.phrase("Exit 2 → stop on that PR and report `<reason>-#<pr>`: the gate could not evaluate"));
  assert.match(
    s,
    Pin.phrase("Re-run once only for `rate-limited`"),
    "step 3 no longer bounds the exit-2 retry to the one reason that clears by itself",
  );
});

test("step 3 keys the gate's reading on both the PR and the bot's own name", () => {
  // `merge-bot-<n>` is 1 + the merge-bot entries in the ledger's
  // `## Dispatched` list, so no two bots in one run share it; `pr<N>` binds
  // the reading to the merge it licenses. Either key dropped puts two readings
  // at one path.
  assert.match(step3(), Pin.phrase("--out <scratch>/pr<N>/merge-bot-<n>/ci.json"));
});

// #1806 (spec § 4 items 4, 6, 11). The dispatched bot's pass ends in a grace
// and ONE report; the top-level invocation keeps its Monitor. Sliced to the
// grace section, which ends where **Then stay armed** begins.
const grace = () => DOC.section("## Grace, then one report", "run-merge-bot.md grace section").text;

test("a dispatched bot holds a 15-minute grace, polling every 60s, before its one report", () => {
  const s = grace();
  assert.match(s, Pin.phrase("**Only a bot a controller dispatched holds a grace**"));
  assert.match(s, Pin.phrase("then waits **15 minutes** for late labels, then reports once"));
  assert.match(s, Pin.phrase('Every 60s, poll `gh pr list --state open --label "<ready-to-merge string>" --limit 200 --json number`'),
    "the grace poll lost its --limit, so it reads gh's bare default of 30 as the whole labelled queue (#2108)");
  assert.match(
    s,
    Pin.phrase("**re-run selection from the top**, drain what it makes actionable, and restart the grace after that drain"),
    "a label arriving in grace no longer re-enters selection, or no longer restarts the grace",
  );
  assert.match(s, Pin.phrase("**One report, at exit, and none before it**"));
});

test("the grace ends once no PR is open, and a failed read keeps waiting", () => {
  const s = grace();
  assert.match(s, Pin.phrase("`gh pr list --state open --limit 1 --json number`"),
    "the grace lost its open-PR read, so it waits its full 15 minutes with nothing that could be labelled");
  assert.match(s, Pin.phrase("At grace start and on every 60s poll after it"),
    "the open-PR read no longer runs at grace start and on every poll");
  assert.match(s, Pin.phrase("An empty list (no PR open at all, any author, labelled or not) ends the grace: report and exit now."),
    "an empty open-PR list no longer ends the grace with the report");
  assert.match(s, Pin.phrase("A failed read is no reading: keep waiting."),
    "a failed open-PR read no longer keeps the grace waiting");
  assert.match(s, Pin.phrase("It applies draining or not, and again after a late-label drain restarts the grace."));
});

test("the grace wait holds in one eval cell, never bash plus wait", () => {
  const pair = DOC.between("The wait:", "**One report, at exit", "run-merge-bot.md grace wait rule").text;
  assert.match(pair, Pin.phrase("hold the whole grace in one Python `eval` cell"));
  assert.match(pair, Pin.phrase("its cell `timeout` at 1000s or more"));
  assert.match(pair, Pin.phrase("never `bash` plus `wait`"), "the rule no longer forbids the bash+wait form that backgrounds past ~60s");
});

test("the top-level invocation still arms its Monitor, and a dispatched bot still skips it", () => {
  assert.match(
    DOC.text,
    Pin.phrase("**Skip this whole section if a controller dispatched you** (`/skill:run-team`, or any caller that says it owns the watcher) — hold the grace above instead."),
  );
});

// The main-gain check (#2743). A deletion of lines `main` gained, written into
// a branch commit, replays cleanly through every rebase, so the fallback's
// four checks and the no-undo audit can all pass it. The fallback's verdict is
// "verified" only on a clean main-gain result against the local rebased head.
const mainGainFallback = () =>
  DOC.paragraph("**The fallback's \"verified\" needs a clean main-gain check", "run-merge-bot.md's fallback main-gain paragraph", "2. Watch checks settle").text;

test("AC4: the fallback's verified verdict requires a clean main-gain result on the local rebased head", () => {
  const s = mainGainFallback();
  assert.match(s, Pin.phrase("needs a clean main-gain check on the local rebased head"), "the paragraph no longer ties the verdict to the local rebased head");
  assert.match(s, Pin.phrase("Exit 0 is the only clean result"), "the paragraph no longer requires exit 0");
  assert.match(
    s,
    Pin.phrase("Exit 1 (a line `main` gained after the PR began would be removed) or exit 2 (it could not answer)"),
    "the paragraph no longer says what exit 1 and exit 2 each mean",
  );
  assert.match(
    s,
    Pin.phrase("is reported inside `rebase-fallback-#<pr>` — the hits and each one's `ack` line to copy, or the `reason` it could not answer — and the fallback is never reported verified"),
    "a hit or an unknown result is no longer kept out of the verified verdict",
  );
  assert.ok(fallbackBlock().includes(s), "the main-gain paragraph left the fallback block");
});

test("step 3's reasons list carries main-gain-removed with its skip-and-report arm", () => {
  const s = DOC.bullet("- **`main-gain-removed:<path>`**", "- **`main-gain-unanswerable`**", "step 3's main-gain-removed reason").text;
  assert.match(
    s,
    Pin.phrase("Skip the PR, leave the label alone, and report `main-gain-removed:<path>-#<pr>` with the hit list and the keys"),
    "the reason no longer says skip, leave the label, and report",
  );
});

// Bounded to the Report line, as the other vocabulary pins above are.
test("the report vocabulary includes main-gain-removed", () => {
  assert.match(DOC.text, /^Report merged [^\n]*main-gain-removed:<path>-#X/m);
});

// A run that GitHub queues behind machine load can stay `queued` past any one
// eval cell's cap, and an `until status == completed` wait on it never exits.
// The bound lives in step 2's first paragraph — the exit condition of the wait,
// not an appendix to it — and names the outcome the bot reports at the bound.
const step2Opening = () =>
  DOC.paragraph("2. Watch checks settle", "run-merge-bot.md's step 2 opening paragraph", "**Hold the wait inside one blocking call").text;

test("step 2's opening paragraph bounds the CI wait per PR and names the outcome at the bound", () => {
  const s = step2Opening();
  assert.match(
    s,
    Pin.phrase("The wait is bounded: 20 minutes of wall-clock per PR, measured from your first poll for it across every poll cell you issue for it."),
    "step 2's opening paragraph no longer states the per-PR total bound across poll cells",
  );
  assert.match(
    s,
    Pin.phrase("A run whose `status` is still not `completed` at that bound is an outcome, not a reason to poll on — skip the PR and report `ci-wait-timeout-#<pr>` with the run id and its `status`, leave the label alone, and move to the next candidate; handled the same way as step 3.1's null-runId cap"),
    "step 2's opening paragraph no longer says what the bot does at the bound",
  );
});

test("step 2's bound belongs to one selection: a behind-skipped PR re-selected from step 1 gets a fresh bound", () => {
  assert.match(
    step2Opening(),
    Pin.phrase("The bound belongs to one selection of the PR: a PR re-selected fresh from step 1 after a `behind:<n>` skip is rebased again, runs a new CI run, and gets a fresh bound, whatever the earlier wait spent."),
    "step 2's opening paragraph no longer scopes the bound to one selection of the PR",
  );
  assert.match(
    DOC.paragraph("`bash` backgrounds any call past about 60s even with `timeout` set, so hold the wait", "run-merge-bot.md's step 2 poll-cell paragraph", "A CI cycle here runs").text,
    Pin.phrase("since your first poll for this PR in this selection"),
    "the poll cell no longer measures the bound from the first poll of this selection",
  );
});

test("step 2's poll cell exits at the bound as well as at completed, and re-issues only under it", () => {
  const s = DOC.paragraph("`bash` backgrounds any call past about 60s even with `timeout` set, so hold the wait", "run-merge-bot.md's step 2 poll-cell paragraph", "A CI cycle here runs").text;
  assert.match(
    s,
    Pin.phrase("until every one's `status` reads `completed` or the 20-minute bound above runs out"),
    "the poll cell no longer exits at the bound",
  );
  assert.match(
    s,
    Pin.phrase("re-issue the poll only while that is under the bound"),
    "a capped cell is no longer re-issued only under the bound",
  );
});

test("the report vocabulary includes ci-wait-timeout", () => {
  assert.match(DOC.text, /^Report merged [^\n]*ci-wait-timeout-#X \(with the run id and its `status`\)/m);
});

test("step 3.1's null-runId arm still skips and reports <reason>-#<pr> within its own 20-attempt cap", () => {
  assert.match(
    DOC.text,
    Pin.phrase("Wait 15s and run the gate again instead, capped at 20 attempts (~5 minutes); no run within that cap → skip the PR and report `<reason>-#<pr>`, the same as any other exit 1."),
    "step 3.1's null-runId handling changed",
  );
});

test("the run-team failure table indexes ci-wait-timeout with its response", () => {
  const table = Pin.file(join(REPO, "skills", "run-team", "SKILL.md")).between("## Failure handling", "A red PR never silently becomes", "run-team/SKILL.md").text;
  assert.match(
    table,
    Pin.phrase("The bot skips that PR and reports `ci-wait-timeout-#<pr>` with the run id and its status. PR stays queued, label untouched"),
    "the failure table no longer places the ci-wait-timeout outcome",
  );
});
