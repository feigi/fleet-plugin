#!/bin/sh
# Drop `in-progress` from every issue a merged PR closes. claim-ticket.sh adds
# the label, release-ticket.sh drops it on a bail (CONTEXT.md's Release: "a
# claim that never became" a PR). This is neither Release nor Reap
# (CONTEXT.md's Reap is branches and worktrees, not the label) — a third,
# merge-triggered step in the claim lifecycle CONTEXT.md does not yet name.
#
# Single writer: the merge is the only moment the ticket
# number and the fact of completion are known together, so only a PROVEN merge
# triggers this — never reap (branches, not tickets), never a repo automation
# (no attribution). The merge bot's branch-delete step, delete-merged-branch.sh,
# calls this script as a sibling with --apply, after its own MERGED gate: the
# claim has not ended until the merge lands. Direct use is manual repair.
#
# `closingIssuesReferences` reflects `Closes #N` syntax in the PR's own
# title/body, but NOT a commit-message-only reference — GitHub's real
# merge-time closer honors the latter (confirmed via the issue's own
# timeline), this field never does, even after the merge. This script unions
# both signals (see the commit-message scan below) so a real close is never
# missed just because the keyword only ever lived in a commit message.
#
# Only a closing reference in the PR's own repository counts: the field also
# lists another repository's issue, under that repository's number, and read
# by number alone it would drop the label from this repository's issue of the
# same number.
#
# Dry-run by default; --apply mutates the tracker. Exit 0 done (or dry run),
# 1 one or more removals failed — REPORT THIS, never swallow it: a merged
# ticket that keeps the label is a future invisible ticket, 2 could not even
# tell what this PR closes, or which label to drop (no valid Label map).
set -eu

# The checkout decides which repository and host gh asks: an ambient GIT_DIR or
# GIT_WORK_TREE moves its remote resolution, and GH_REPO or GH_HOST outranks it.
unset GIT_DIR GIT_WORK_TREE GH_HOST GH_REPO

NAME=drop-merged-label
die() { printf '%s: %s\n' "$NAME" "$1" >&2; exit 2; }

[ $# -ge 1 ] && [ $# -le 2 ] || die "usage: drop-merged-label.sh <pr> [--apply]"
pr=$1
case "$pr" in ''|*[!0-9]*|0?*) die "pr must be a number, got '$pr'";; esac
case "${2:-}" in
  ''|--apply) ;;
  *) die "unknown argument '$2' — the only option is --apply";;
esac
apply=false
[ "${2:-}" = "--apply" ] && apply=true

# MERGED, not just "closed" — a PR closed without merging must never reach the
# loop below. Reading state before closingIssuesReferences means this refusal
# fires before either call that follows can hand the caller anything to act on.
echo "\$ gh pr view $pr --json state --jq .state" >&2
if ! state=$(gh pr view "$pr" --json state --jq .state); then
  die "gh pr view $pr failed — cannot tell whether it merged"
fi
[ "$state" = "MERGED" ] || die "PR #$pr is not merged (state=$state) — refusing to touch its issues"

# The PR's own repository is its url less `/pull/<pr>`. A reference is in it
# when its url is that repository's `/issues/<number>`, or, carrying no url,
# when its repository's `<owner>/<name>` ends that repository's url; any other
# is dropped here and never reaches the loop below. A url not ending
# `/pull/<pr>`, a reference with no integer number, or one with neither a url
# nor a repository to place it by cannot be read: the filter errors, gh exits
# non-zero, and so does this, 2.
own_closes='(.url | if type == "string" and endswith("/pull/'"$pr"'") then rtrimstr("/pull/'"$pr"'") else error("url \(tostring) does not end /pull/'"$pr"'") end) as $own
  | .closingIssuesReferences | if type == "array" then .[] else error("no closingIssuesReferences array") end
  | .number as $n | .repository as $r
  | if ($n | type) == "number" and ($n | floor) == $n then . else error("a reference with no issue number") end
  | if (.url | type) == "string" and .url != "" then select(.url == "\($own)/issues/\($n)")
    elif ($r.name | type) == "string" and $r.name != "" and ($r.owner.login | type) == "string" and $r.owner.login != "" then select($own | endswith("/\($r.owner.login)/\($r.name)"))
    else error("a reference to #\($n) with neither a url nor a repository") end
  | $n'
echo "\$ gh pr view $pr --json closingIssuesReferences,url --jq '$own_closes'" >&2
if ! issues=$(gh pr view "$pr" --json closingIssuesReferences,url --jq "$own_closes"); then
  die "gh pr view $pr failed — cannot read which issues it closes in its own repository"
fi

# The query above misses a commit-message-only close. Scan every
# commit's own headline+body for the same close/fix/resolve keyword forms
# GitHub's real closer recognizes, and union the result into `$issues` — the
# set of issues this PR is proven to close, so the check below acts on
# either signal.
echo "\$ gh pr view $pr --json commits --jq '[.commits[]|(.messageHeadline//\"\")+\"\\n\"+(.messageBody//\"\")]|join(\"\\n\")'" >&2
if ! commit_text=$(gh pr view "$pr" --json commits --jq '[.commits[] | (.messageHeadline // "") + "\n" + (.messageBody // "")] | join("\n")'); then
  die "gh pr view $pr failed — cannot scan its commit messages for issue closes"
fi

# Same three-outcome discipline as the label scan below: rc 1 (no
# keyword anywhere in any commit) must read as zero commit-closed issues,
# never conflated with rc 2+ (the scan itself broke), which must halt loudly
# instead of silently behaving like "commits close nothing".
# The leading `(^|[^[:alnum:]_])` requires a non-word character (or line
# start) immediately before the keyword, so "bugfix #N" or "prefix #N"
# never reads as closing issue N just because "fix" is a substring of a
# larger word — only a real close/fix/resolve keyword counts.
if matched=$(printf '%s\n' "$commit_text" | grep -Eio '(^|[^[:alnum:]_])(close[sd]?|fix(e[sd])?|resolve[sd]?)[[:space:]]*#[0-9]+'); then
  commit_grep_rc=0
else
  commit_grep_rc=$?
fi
case $commit_grep_rc in
  0)
    if commit_issues=$(printf '%s\n' "$matched" | grep -Eo '[0-9]+'); then
      commit_num_rc=0
    else
      commit_num_rc=$?
    fi
    [ "$commit_num_rc" = 0 ] || die "could not extract issue numbers from PR #$pr's matched commit text (grep exited $commit_num_rc)"
    ;;
  1) commit_issues="" ;;
  *) die "could not scan PR #$pr's commit messages for issue closes (grep exited $commit_grep_rc)" ;;
esac

# Union both signals through the SAME three-outcome discipline, never a bare
# `grep | sort`: command substitution reports only the LAST pipe stage's
# exit status, so `sort`'s own rc 0 would otherwise mask a grep 2+ break
# entirely — the exact "commits close nothing" misreading the label scan
# below already guards against. `awk '{print $0+0}'` strips any
# leading zeros before the final sort, so a
# zero-padded commit-message ref (`007` after its `#`) reaches the JSON
# payload below as the bare, valid-JSON integer `7` — and correctly dedupes
# against a plain `7` named
# by the other signal.
if union=$(printf '%s\n%s\n' "$issues" "$commit_issues" | grep -Eo '[0-9]+'); then
  union_rc=0
else
  union_rc=$?
fi
case $union_rc in
  0) issues=$(printf '%s\n' "$union" | awk '{print $0+0}' | sort -n -u) ;;
  1) issues="" ;;
  *) die "could not union PR #$pr's closing issues (grep exited $union_rc)" ;;
esac

if [ -z "$issues" ]; then
  echo "$NAME: PR #$pr closes no issues — nothing to drop" >&2
  printf '{"pr":%s,"merged":true,"issues":[],"applied":%s,"failed":[]}\n' "$pr" "$apply"
  exit 0
fi

# The string the tracker uses for the in-progress role, read from the Label
# map by label-map.mjs's `show`, the sibling beside this script, before the
# first label scan, so every scan, `would:` line and label drop below types
# it. No map or an invalid one is `show`'s exit 1, its own message naming
# `ensure` on stderr, and this script's exit 2: nothing scanned, nothing
# dropped. `show`'s stdout is the string alone, so stderr is left to reach the
# terminal rather than merged into it.
in_progress=$(node "$(dirname "$0")/label-map.mjs" show in-progress) \
  || die "could not read the in-progress label from the Label map — nothing dropped"

results=""
failed=""
for n in $issues; do
  echo "\$ gh issue view $n --json labels --jq '.labels[].name'" >&2
  if ! labels=$(gh issue view "$n" --json labels --jq '.labels[].name'); then
    echo "    #$n: could not read labels — gh issue view failed" >&2
    failed="${failed}${n},"
    results="${results}{\"issue\":$n,\"hadLabel\":null,\"removed\":false},"
    continue
  fi

  # grep's OWN scan failing (rc 2+) must not read as "no in-progress label":
  # the same defect reap.sh's grep_probe guards against. A bare
  # `if … grep -qx …; then had=true; else had=false; fi` has room for only two
  # of grep's three `-q` outcomes — rc 0 matched, rc 1 none did, rc 2+ the
  # scan itself broke — so a scan that could not look would read here exactly
  # like a measurement that looked and found the label already gone, and the
  # loop below would skip the removal a merged ticket still needs.
  # Fixed-string, whole-line: a mapped string may hold regex characters, and a
  # `.` in it read as a pattern would match a label that is not the string.
  if printf '%s\n' "$labels" | grep -qxF -- "$in_progress"; then gp_rc=0; else gp_rc=$?; fi
  case $gp_rc in
    0) had=true ;;
    1) had=false ;;
    *)
      echo "    #$n: could not scan its labels for in-progress (grep exited $gp_rc)" >&2
      failed="${failed}${n},"
      results="${results}{\"issue\":$n,\"hadLabel\":null,\"removed\":false},"
      continue
      ;;
  esac
  if [ "$had" = false ]; then
    echo "    #$n: no in-progress label — already clear" >&2
    results="${results}{\"issue\":$n,\"hadLabel\":false,\"removed\":false},"
    continue
  fi

  if [ "$apply" = false ]; then
    echo "    would: gh issue edit $n --remove-label $in_progress" >&2
    results="${results}{\"issue\":$n,\"hadLabel\":true,\"removed\":false},"
    continue
  fi

  echo "\$ gh issue edit $n --remove-label $in_progress" >&2
  if gh issue edit "$n" --remove-label "$in_progress" >/dev/null; then
    echo "    #$n: dropped in-progress" >&2
    results="${results}{\"issue\":$n,\"hadLabel\":true,\"removed\":true},"
  else
    echo "    #$n: FAILED to drop in-progress — invisible on reopen until retried" >&2
    failed="${failed}${n},"
    results="${results}{\"issue\":$n,\"hadLabel\":true,\"removed\":false},"
  fi
done

printf '{"pr":%s,"merged":true,"issues":[%s],"applied":%s,"failed":[%s]}\n' \
  "$pr" "${results%,}" "$apply" "${failed%,}"

[ -z "$failed" ] || exit 1
exit 0
