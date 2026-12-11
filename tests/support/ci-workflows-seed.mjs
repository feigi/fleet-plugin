// Seeds the CI selector cache (`.fleet/ci-workflows.json`) into a workspace the
// way ci-workflows.mjs's writer lays it, so a test of a reader starts from a
// valid cache without driving `ensure`/`set` and a network.
//
// `candidates` defaults to `selected`, and the file lands through the real
// writer, so a seed the reader would refuse is a seed of the caller's making:
// pass `raw` to land text the writer is never handed.
//
// Deliberately not a `.test.mjs`, so `node --test` never loads it as a suite.

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { CI_WORKFLOWS_FILE, writeCiWorkflows } from "../../plugin/scripts/ci-workflows.mjs";

export const WF_DIR = ".github/workflows";

export function seedCiWorkflows(ws, { selected = [`${WF_DIR}/ci.yml`], candidates = selected, origin = "maintainer", raw } = {}) {
  if (raw !== undefined) {
    mkdirSync(join(ws, ".fleet"), { recursive: true });
    writeFileSync(join(ws, ".fleet", CI_WORKFLOWS_FILE), raw);
    return;
  }
  writeCiWorkflows({ derivedAt: "2026-12-10T00:00:00.000Z", candidates, selected, origin }, { cwd: ws });
}
