# Review Payload Diff-Admission Field

The returned review payload does not record whether the forge diff and file list were withheld (`admitForgeDiff` returning `headCheck: "withheld"`). That outcome reaches only the host log. A request to add an admission field to the payload is refused.

## Why this is out of scope

No reader of the payload has an action for the value:

- A withheld diff never refuses the review (#4582). With `stats` null the review falls back to every dimension, which is more review, not less.
- `head` already names the commit that was reviewed.
- The run log already records each withheld case, which is all the measurement #4582 set for moving to a locally generated diff needs.

The change would be expensive: the payload's key list is pinned in about ten places (`DIGEST_KEYS` in `review-core.mjs`, the run-team SKILL and fix-applier `jq` recipes, `review-and-fix.md`, and tests such as `review-in-run-retry.test.mjs` and `fix-applier-result-file-prose.test.mjs`). That is a digest-contract change for a value nothing reads. Fields that are in the payload, such as `testEnvironment` and `dimensionsUnrun`, each have a defined consumer action in `references/reviewers.md`.

## What reopens it

A controller or fix-applier action that depends on diff admission is defined, for example re-reviewing once git transport recovers.

## Prior requests

- #4598 — "review-core: the returned review payload does not record whether the forge diff and file list were withheld"
