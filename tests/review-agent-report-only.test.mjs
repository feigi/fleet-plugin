import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { DEFAULT_DIMENSIONS } from "../plugin/scripts/review-core.mjs";

// Review finding on #1349's PR (#1361): "Say read-only" in
// commands/review-and-fix.md was scoped to a false premise. A specialist's
// `tools:` list still carries `bash`, `edit` and `write` (a `.agent.md` prompt
// saying "report only" is instruction, not enforcement), so a hand-dispatched
// agent, named or general-purpose, carries write tools it must not use. The
// rule there is unconditional; this pins the OTHER half — every
// review-dimension prompt states the constraint explicitly, so a reader of the
// prompt alone (not just the command doc) sees it too. The snapshot and
// verifier definitions are not specialists and are not held to the sentence.
const REPO = join(import.meta.dirname, "..", "plugin");

for (const { agentType } of DEFAULT_DIMENSIONS) {
  test(`${agentType}.agent.md states report-only, never edit/commit/push`, () => {
    const text = readFileSync(join(REPO, "agents", `${agentType}.agent.md`), "utf8");
    assert.match(text, /Report only; never edit, commit or push\./);
  });
}

// commands/review-and-fix.md's own rule must be unconditional again — no
// carve-out for a "by design" fleet-review-* exemption that isn't true.
test("review-and-fix.md's read-only rule is unconditional, not scoped to general-purpose hand-dispatch only", () => {
  const text = readFileSync(join(REPO, "commands", "review-and-fix.md"), "utf8");
  const bullet = text.split("\n").find((l) => l.includes("**Say read-only.**"));
  assert.ok(bullet, "the Say read-only bullet is gone");
  assert.match(bullet, /`tools:` list keeps `bash`, `edit` and `write`/);
  assert.match(bullet, /named or general-purpose/);
  assert.doesNotMatch(
    bullet,
    /is a report-only specialist by design/,
    "the bullet claims fleet-review-* dispatches are enforced report-only, which no frontmatter does",
  );
});
