import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync, execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync, existsSync, readFileSync, chmodSync } from "node:fs";
import { tempDir } from "./support/temp-dir.mjs";
import { dirname, join, relative, isAbsolute } from "node:path";
import { fileURLToPath } from "node:url";
import { rendering } from "./support/rendered-brief.mjs";

import {
  declaredPairFor,
  resolveActual, evaluateMember,
  formatMismatch, formatOmpExpectation, appendedLedgerText, withToken,
} from "../plugin/scripts/tier-check.mjs";
import { parseFrontmatter } from "../plugin/scripts/tier-roles.mjs";
import { deriveRun } from "../plugin/scripts/fleet-tick.mjs";

const SCRIPT = fileURLToPath(new URL("../plugin/scripts/tier-check.mjs", import.meta.url));
const LEDGER_SCRIPT = fileURLToPath(new URL("../plugin/scripts/ledger.mjs", import.meta.url));

// ---------------------------------------------------------------------------
// fixtures — shaped like member-record.test.mjs's, one line per event.
//
// Model spellings below are the REAL measured ones, not the bare family
// name: omp's own `resolvedModel`/`resolvedModelIdentity`/transcript
// `model` are ALWAYS provider-prefixed (906/906 measured), sometimes with a
// trailing `:level`. Using anything else here would let a `modelsEqual`
// regression hide behind a fixture omp never actually writes.
// ---------------------------------------------------------------------------

function agentMd(model) {
  return [
    "---",
    "name: fixture-implementer",
    "description: fixture",
    `model: ${model}`,
    "---",
    "",
    "Follow the dispatch brief.",
    "",
  ].join("\n");
}

// `resolvedModelIdentity` on `session_init` — written at DISPATCH, before any
// assistant turn — is what makes the fixtures below realistic: a member
// still working carries it with no assistant line at all. `agent` is the
// same line's record of the definition the dispatch named (a generic
// dispatch writes `task`). `field` names the key the dispatch-time model is
// written under: omp 18.8.6 writes `resolvedModel` (measured 2026-10-09) and
// no `resolvedModelIdentity`.
function ompTranscript(model, thinkingLevel, { withTurn = true, agent, field = "resolvedModelIdentity" } = {}) {
  const lines = [
    { type: "session", version: 3, id: "s1", timestamp: "2026-09-09T15:11:49.444Z", cwd: "/tmp/x" },
    { type: "thinking_level_change", id: "t1", parentId: null, timestamp: "2026-09-09T15:11:49.494Z", thinkingLevel, configured: null },
    { type: "session_init", id: "i1", parentId: "t1", timestamp: "2026-09-09T15:11:49.495Z", task: "fixture", [field]: model, ...(agent ? { agent } : {}) },
  ];
  if (withTurn) {
    lines.push({
      type: "message", id: "m1", parentId: "i1", timestamp: "2026-09-09T15:12:00.000Z",
      message: { role: "assistant", content: [{ type: "text", text: "ok" }], model, usage: { input: 2, output: 201, cacheRead: 0, cacheWrite: 100, cost: { total: 0.01 } } },
    });
  }
  return lines.map((l) => JSON.stringify(l)).join("\n") + "\n";
}

function dir() {
  return tempDir("tier-check-");
}

// The measured real `modelRoles` shape (ADR 0011/0014) used by every fixture
// below that needs a role to resolve through: `slow`, `task`, `smol`, each
// carrying its own baked level suffix the way a real install does.
const MODEL_ROLES = {
  default: "anthropic/claude-sonnet-5:high",
  slow: "anthropic/claude-opus-5:high",
  task: "anthropic/claude-sonnet-5:high",
  smol: "anthropic/claude-haiku-4-5:auto",
};

function modelRolesFile(d) {
  const p = join(d, "model-roles.json");
  writeFileSync(p, JSON.stringify(MODEL_ROLES));
  return p;
}

function runCli(argv, cwd, extra = []) {
  return spawnSync(process.execPath, [SCRIPT, ...argv, ...extra], { cwd, encoding: "utf8" });
}

// ---------------------------------------------------------------------------
// pure core
// ---------------------------------------------------------------------------

test("parseFrontmatter reads model, role and level together", () => {
  const fm = parseFrontmatter(agentMd("@slow:xhigh"));
  assert.deepEqual(fm, { model: "@slow:xhigh", role: "slow", level: "xhigh" });
});

test("declaredPairFor is the frontmatter's own model/level, no harness branch", () => {
  const fm = { model: "@slow:xhigh", role: "slow", level: "xhigh" };
  assert.deepEqual(declaredPairFor(fm), { model: "@slow:xhigh", level: "xhigh" });
});

test("a declared model that is not a route never reads ok, even when the resolved model would otherwise match", () => {
  const r = evaluateMember({
    member: "impl-1",
    frontmatter: { model: "opus", role: null, level: "xhigh" },
    transcriptText: ompTranscript("opus", "xhigh"),
    modelRoles: MODEL_ROLES,
  });
  assert.equal(r.ok, false, "an unrouted declared model read as a match — null !== null slipped through");
});

test("appendedLedgerText appends to existing free text rather than replacing it", () => {
  assert.equal(appendedLedgerText("impl-42 · class=routine", "note"), "impl-42 · class=routine · note");
  assert.equal(appendedLedgerText("", "note"), "note");
  assert.equal(appendedLedgerText(null, "note"), "note");
});

// Review finding #5 (p2): the documented loop is check, fix, re-check — a
// member that still mismatches for the SAME reason on a later run must not
// grow the row a second time. A DIFFERENT note still appends.
test("appendedLedgerText is idempotent on the identical note but still appends a genuinely different one", () => {
  assert.equal(appendedLedgerText("impl-42 · class=routine · note", "note"), "impl-42 · class=routine · note");
  assert.equal(appendedLedgerText("note", "note"), "note");
  assert.equal(appendedLedgerText("impl-42 · class=routine · note", "different note"), "impl-42 · class=routine · note · different note");
});

// The idempotency guard keys on the note being the row's TRAILING ` · `-joined
// segment, not on the note appearing anywhere: an earlier segment carrying the
// same text (a pair that was since fixed, then re-broken) or a longer segment
// merely ending in it (a different member whose name ends in this one's) is
// not this run's note, and the new one still appends.
test("appendedLedgerText's idempotency is anchored to the trailing ` · ` segment, never a substring match", () => {
  assert.equal(
    appendedLedgerText("impl-42 · note · class=routine", "note"),
    "impl-42 · note · class=routine · note",
  );
  const note = "Impl-1: declared opus/xhigh resolved anthropic/claude-opus-5/high";
  assert.equal(
    appendedLedgerText(`impl-42 · Fix${note}`, note),
    `impl-42 · Fix${note} · ${note}`,
  );
});

// The idempotency guard is on the token's EXACT presence, not a substring: a
// row already carrying a LONGER token that merely starts with a SHORTER one
// (two definitions sharing a name prefix, `fleet-implementer` vs
// `fleet-implementer-alt`) must still gain the shorter token — `.includes`
// would treat it as already present and silently drop it.
test("withToken's idempotency is exact-token, never a substring match on a token sharing a prefix", () => {
  const existing = "impl-7 · class=routine · tier-ok=impl-7:fleet-implementer-alt";
  assert.equal(
    withToken(existing, "tier-ok=impl-7:fleet-implementer"),
    "impl-7 · class=routine · tier-ok=impl-7:fleet-implementer-alt · tier-ok=impl-7:fleet-implementer",
  );
});

test("formatMismatch is the ticket's exact line shape", () => {
  const line = formatMismatch({
    member: "impl-9",
    declared: { model: "@slow:xhigh", level: "xhigh" },
    resolved: { model: "anthropic/claude-opus-5", level: "high" },
  });
  assert.equal(line, "impl-9: declared @slow:xhigh/xhigh resolved anthropic/claude-opus-5/high");
});

// ---------------------------------------------------------------------------
// Review finding #2 (p1): the omp job-record short-circuit fires ONLY when
// BOTH fields are given; a partial record falls back to the transcript for
// the half it lacks, and never reports the missing half as `null`.
// ---------------------------------------------------------------------------

test("resolveActual: full job record (both fields) never reads transcriptText", () => {
  const r = resolveActual({ transcriptText: undefined, resolvedModel: "anthropic/claude-opus-5", resolvedThinkingLevel: "high" });
  assert.deepEqual(r, { model: "anthropic/claude-opus-5", level: "high", viaJobRecord: true });
});

test("resolveActual: resolvedModel alone falls back to the transcript for the thinking level, never `null`", () => {
  const r = resolveActual({
    resolvedModel: "anthropic/claude-opus-5", resolvedThinkingLevel: undefined,
    transcriptText: ompTranscript("anthropic/claude-opus-5", "xhigh"),
  });
  assert.deepEqual(r, { model: "anthropic/claude-opus-5", level: "xhigh", viaJobRecord: false });
});

test("resolveActual: resolvedThinkingLevel alone falls back to the transcript for the model, never `null`", () => {
  const r = resolveActual({
    resolvedModel: undefined, resolvedThinkingLevel: "xhigh",
    transcriptText: ompTranscript("anthropic/claude-sonnet-5", "high"),
  });
  assert.deepEqual(r, { model: "anthropic/claude-sonnet-5", level: "xhigh", viaJobRecord: false });
});

test("resolveActual: neither job-record field given reads both off the transcript, preferring resolvedModelIdentity over the per-turn model", () => {
  const r = resolveActual({ transcriptText: ompTranscript("anthropic/claude-opus-5", "xhigh") });
  assert.deepEqual(r, { model: "anthropic/claude-opus-5", level: "xhigh", viaJobRecord: false });
});

// Review finding #3 (p1): the identity exists BEFORE the first assistant
// turn — a member still working must resolve from it rather than reading a
// correctly-dispatched member as an unresolved mismatch.
test("resolveActual: a member with no assistant turn yet still resolves via resolvedModelIdentity", () => {
  const r = resolveActual({ transcriptText: ompTranscript("anthropic/claude-opus-5", "xhigh", { withTurn: false }) });
  assert.deepEqual(r, { model: "anthropic/claude-opus-5", level: "xhigh", viaJobRecord: false });
});

test("evaluateMember: a still-running member (no assistant turn) at its declared tier reads ok, not a mismatch", () => {
  const r = evaluateMember({
    member: "StillRunning",
    frontmatter: parseFrontmatter(agentMd("@slow:xhigh")),
    transcriptText: ompTranscript("anthropic/claude-opus-5", "xhigh", { withTurn: false }),
    modelRoles: MODEL_ROLES,
  });
  assert.equal(r.ok, true, JSON.stringify(r));
});

// ---------------------------------------------------------------------------
// AC 1 — every fleet agent, at the declared tier -> exit 0
// ---------------------------------------------------------------------------

test("AC1: fleet-implementer (@slow:xhigh) at declared tier -> ok", () => {
  const r = evaluateMember({
    member: "AgentWordPair",
    frontmatter: parseFrontmatter(agentMd("@slow:xhigh")),
    transcriptText: ompTranscript("anthropic/claude-opus-5", "xhigh"),
    modelRoles: MODEL_ROLES,
  });
  assert.equal(r.ok, true, JSON.stringify(r));
});

test("AC1: fleet-implementer-alt (@task:xhigh) at declared tier -> ok", () => {
  const r = evaluateMember({
    member: "AnotherWordPair",
    frontmatter: parseFrontmatter(agentMd("@task:xhigh")),
    transcriptText: ompTranscript("anthropic/claude-sonnet-5", "xhigh"),
    modelRoles: MODEL_ROLES,
  });
  assert.equal(r.ok, true, JSON.stringify(r));
});

test("AC1 end-to-end via the CLI: a batch of both agents, every one at its declared tier -> exit 0", () => {
  const d = dir();
  writeFileSync(join(d, "fleet-implementer.agent.md"), agentMd("@slow:xhigh"));
  writeFileSync(join(d, "fleet-implementer-alt.agent.md"), agentMd("@task:xhigh"));
  writeFileSync(join(d, "omp-impl.jsonl"), ompTranscript("anthropic/claude-opus-5", "xhigh"));
  writeFileSync(join(d, "omp-impl-alt.jsonl"), ompTranscript("anthropic/claude-sonnet-5", "xhigh"));
  const batch = [
    { member: "OmpWordPairOne", agentFile: "fleet-implementer.agent.md", transcript: "omp-impl.jsonl" },
    { member: "OmpWordPairTwo", agentFile: "fleet-implementer-alt.agent.md", transcript: "omp-impl-alt.jsonl" },
  ];
  writeFileSync(join(d, "batch.json"), JSON.stringify(batch));
  const r = runCli(["--batch", "batch.json"], d, ["--model-roles", modelRolesFile(d)]);
  assert.equal(r.status, 0, r.stdout + r.stderr);
});

// ---------------------------------------------------------------------------
// AC 2 — the measured real case: resolved thinkingLevel `high` vs declared xhigh
// ---------------------------------------------------------------------------

test("AC2: resolved thinkingLevel `high` against declared `xhigh` -> mismatch naming both pairs", () => {
  const r = evaluateMember({
    member: "MeasuredRealCase",
    frontmatter: parseFrontmatter(agentMd("@slow:xhigh")),
    transcriptText: ompTranscript("anthropic/claude-opus-5", "high"),
    modelRoles: MODEL_ROLES,
  });
  assert.equal(r.ok, false);
  assert.deepEqual(r.declared, { model: "@slow:xhigh", level: "xhigh" });
  assert.deepEqual(r.resolved, { model: "anthropic/claude-opus-5", level: "high", viaJobRecord: false });
  assert.equal(formatMismatch(r), "MeasuredRealCase: declared @slow:xhigh/xhigh resolved anthropic/claude-opus-5/high");
});

test("AC2 end-to-end via the CLI: the same case exits 1 and prints the member and both pairs", () => {
  const d = dir();
  writeFileSync(join(d, "fleet-implementer.agent.md"), agentMd("@slow:xhigh"));
  writeFileSync(join(d, "omp-impl.jsonl"), ompTranscript("anthropic/claude-opus-5", "high"));
  const batch = [{ member: "MeasuredRealCase", agentFile: "fleet-implementer.agent.md", transcript: "omp-impl.jsonl" }];
  writeFileSync(join(d, "batch.json"), JSON.stringify(batch));
  const r = runCli(["--batch", "batch.json"], d, ["--model-roles", modelRolesFile(d)]);
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stderr, /MeasuredRealCase: declared @slow:xhigh\/xhigh resolved anthropic\/claude-opus-5\/high/);
});

// ---------------------------------------------------------------------------
// AC 3 — role-target mismatch -> exit 1
// ---------------------------------------------------------------------------

test("AC3: role-target mismatch (declared @task, resolved smol's model) -> mismatch", () => {
  const r = evaluateMember({
    member: "RoleMismatch",
    frontmatter: parseFrontmatter(agentMd("@task:xhigh")),
    transcriptText: ompTranscript("anthropic/claude-haiku-4-5", "xhigh"),
    modelRoles: MODEL_ROLES,
  });
  assert.equal(r.ok, false);
  assert.equal(formatMismatch(r), "RoleMismatch: declared @task:xhigh/xhigh resolved anthropic/claude-haiku-4-5/xhigh");
});

test("AC3 end-to-end via the CLI: a role-target mismatch exits 1", () => {
  const d = dir();
  writeFileSync(join(d, "fleet-implementer.agent.md"), agentMd("@slow:xhigh"));
  writeFileSync(join(d, "omp-impl.jsonl"), ompTranscript("anthropic/claude-sonnet-5", "xhigh"));
  const batch = [{ member: "RoleMismatchCli", agentFile: "fleet-implementer.agent.md", transcript: "omp-impl.jsonl" }];
  writeFileSync(join(d, "batch.json"), JSON.stringify(batch));
  const r = runCli(["--batch", "batch.json"], d, ["--model-roles", modelRolesFile(d)]);
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stderr, /RoleMismatchCli: declared @slow:xhigh\/xhigh resolved anthropic\/claude-sonnet-5\/xhigh/);
});

// ---------------------------------------------------------------------------
// AC 4 — job record present: never opens the child's session file; absent:
// it opens the file.
// ---------------------------------------------------------------------------

test("AC4: resolvedModel/resolvedThinkingLevel given -> resolveActual never reads transcriptText", () => {
  const r = resolveActual({ transcriptText: undefined, resolvedModel: "anthropic/claude-opus-5", resolvedThinkingLevel: "high" });
  assert.deepEqual(r, { model: "anthropic/claude-opus-5", level: "high", viaJobRecord: true });
});

test("AC4: job record present in a batch entry -> the CLI never opens (or even names) a transcript file", () => {
  const d = dir();
  writeFileSync(join(d, "fleet-implementer.agent.md"), agentMd("@slow:xhigh"));
  const batch = [{
    member: "JobRecordShortcut", agentFile: "fleet-implementer.agent.md",
    // No `transcript`/`session` key at all — proves the CLI does not
    // require, let alone open, a session file when BOTH job-record fields
    // are given.
    resolvedModel: "anthropic/claude-opus-5", resolvedThinkingLevel: "xhigh",
  }];
  writeFileSync(join(d, "batch.json"), JSON.stringify(batch));
  const r = runCli(["--batch", "batch.json"], d, ["--model-roles", modelRolesFile(d)]);
  assert.equal(r.status, 0, r.stdout + r.stderr);
});

test("AC4: job record absent -> the CLI opens the transcript file (and a missing one refuses, proving it tried)", () => {
  const d = dir();
  writeFileSync(join(d, "fleet-implementer.agent.md"), agentMd("@slow:xhigh"));
  const batch = [{
    member: "NoJobRecord", agentFile: "fleet-implementer.agent.md",
    transcript: "does-not-exist.jsonl",
  }];
  writeFileSync(join(d, "batch.json"), JSON.stringify(batch));
  const r = runCli(["--batch", "batch.json"], d, ["--model-roles", modelRolesFile(d)]);
  assert.equal(r.status, 2, r.stdout + r.stderr);
  assert.match(r.stderr, /ENOENT|does-not-exist\.jsonl/);
});

test("AC4b: job record PARTIAL (resolvedModel only, no transcript/session given, no phase-0 receipt) -> refuses rather than defaulting the missing level to null", () => {
  const d = dir();
  writeFileSync(join(d, "fleet-implementer.agent.md"), agentMd("@slow:xhigh"));
  const batch = [{ member: "PartialNoFallback", agentFile: "fleet-implementer.agent.md", resolvedModel: "anthropic/claude-opus-5" }];
  writeFileSync(join(d, "batch.json"), JSON.stringify(batch));
  const r = runCli(["--batch", "batch.json"], d, ["--model-roles", modelRolesFile(d)]);
  assert.equal(r.status, 2, r.stdout + r.stderr);
  assert.match(r.stderr, /PartialNoFallback: no session given and none in the phase-0 receipt/);
});

test("AC4c: job record PARTIAL (resolvedModel only) plus a transcript for the missing level -> resolves correctly, not a false mismatch", () => {
  const d = dir();
  writeFileSync(join(d, "fleet-implementer.agent.md"), agentMd("@slow:xhigh"));
  writeFileSync(join(d, "omp-impl.jsonl"), ompTranscript("anthropic/claude-opus-5", "xhigh"));
  const batch = [{
    member: "PartialWithFallback", agentFile: "fleet-implementer.agent.md",
    resolvedModel: "anthropic/claude-opus-5", transcript: "omp-impl.jsonl",
  }];
  writeFileSync(join(d, "batch.json"), JSON.stringify(batch));
  const r = runCli(["--batch", "batch.json"], d, ["--model-roles", modelRolesFile(d)]);
  assert.equal(r.status, 0, r.stdout + r.stderr);
});

// ---------------------------------------------------------------------------
// ADR 0011/0014 — the declared alias routes through a role, and compare is
// against THAT role's own `modelRoles.<role>` target, never against the
// alias's own spelling.
// ---------------------------------------------------------------------------

test("an explicit override suffix reaching a `modelRoles.slow` target at the SAME generation reads ok", () => {
  const r = evaluateMember({
    member: "impl-1",
    frontmatter: parseFrontmatter(agentMd("@slow:xhigh")),
    resolvedModel: "anthropic/claude-opus-5-5:xhigh", resolvedThinkingLevel: "xhigh",
    modelRoles: { slow: "anthropic/claude-opus-5-5:high" },
  });
  assert.equal(r.ok, true, JSON.stringify(r));
});

test("the SAME declared/roles but resolved at an OLDER generation is NOT ok", () => {
  const r = evaluateMember({
    member: "impl-1",
    frontmatter: parseFrontmatter(agentMd("@slow:xhigh")),
    resolvedModel: "anthropic/claude-opus-5", resolvedThinkingLevel: "xhigh",
    modelRoles: { slow: "anthropic/claude-opus-5-5:high" },
  });
  assert.equal(r.ok, false, JSON.stringify(r));
  assert.equal(formatMismatch(r), "impl-1: declared @slow:xhigh/xhigh resolved anthropic/claude-opus-5/xhigh");
  assert.equal(formatOmpExpectation(r), "    impl-1: omp routes @slow:xhigh through @slow = anthropic/claude-opus-5-5");
});

test("modelRoles.slow pointing at another role (`@plan`) resolves through the chain, even to a non-Anthropic model", () => {
  const r = evaluateMember({
    member: "impl-1",
    frontmatter: parseFrontmatter(agentMd("@slow:xhigh")),
    resolvedModel: "openai/gpt-5.4", resolvedThinkingLevel: "xhigh",
    modelRoles: { slow: "@plan", plan: "openai/gpt-5.4:high" },
  });
  assert.equal(r.ok, true, JSON.stringify(r));
});

test("an unset modelRoles.<role> reads not ok, and the expectation line names the unset role", () => {
  const r = evaluateMember({
    member: "impl-1",
    frontmatter: parseFrontmatter(agentMd("@slow:xhigh")),
    resolvedModel: "anthropic/claude-opus-5", resolvedThinkingLevel: "xhigh",
    modelRoles: {},
  });
  assert.equal(r.ok, false, JSON.stringify(r));
  assert.equal(formatOmpExpectation(r), "    impl-1: omp routes @slow:xhigh through @slow = (modelRoles.slow unset)");
});

test("a non-route declared model reads not ok, and the expectation line names it as unrouted", () => {
  const r = evaluateMember({
    member: "impl-1",
    frontmatter: parseFrontmatter(agentMd("opus")),
    resolvedModel: "anthropic/claude-opus-5", resolvedThinkingLevel: "xhigh",
    modelRoles: MODEL_ROLES,
  });
  assert.equal(r.ok, false, JSON.stringify(r));
  assert.match(formatOmpExpectation(r), /no role — model: is not a route/);
});

test("CLI: no --model-roles and no `omp` on PATH refuses naming the config read", () => {
  const d = dir();
  writeFileSync(join(d, "fleet-implementer.agent.md"), agentMd("@slow:xhigh"));
  writeFileSync(join(d, "omp-impl.jsonl"), ompTranscript("anthropic/claude-opus-5", "xhigh"));
  const batch = [{ member: "NoPathOmp", agentFile: "fleet-implementer.agent.md", transcript: "omp-impl.jsonl" }];
  writeFileSync(join(d, "batch.json"), JSON.stringify(batch));
  const emptyPath = tempDir("tier-check-empty-path-");
  const r = spawnSync(process.execPath, [SCRIPT, "--batch", "batch.json"], {
    cwd: d, encoding: "utf8", env: { ...process.env, PATH: emptyPath },
  });
  assert.equal(r.status, 2, r.stdout + r.stderr);
  assert.match(r.stderr, /omp config get modelRoles --json failed/);
});

test("CLI: --model-roles pointing at a JSON array refuses", () => {
  const d = dir();
  writeFileSync(join(d, "fleet-implementer.agent.md"), agentMd("@slow:xhigh"));
  writeFileSync(join(d, "omp-impl.jsonl"), ompTranscript("anthropic/claude-opus-5", "xhigh"));
  const batch = [{ member: "ArrModelRoles", agentFile: "fleet-implementer.agent.md", transcript: "omp-impl.jsonl" }];
  writeFileSync(join(d, "batch.json"), JSON.stringify(batch));
  const arrPath = join(d, "model-roles.json");
  writeFileSync(arrPath, JSON.stringify(["not", "an", "object"]));
  const r = runCli(["--batch", "batch.json"], d, ["--model-roles", arrPath]);
  assert.equal(r.status, 2, r.stdout + r.stderr);
});

// ---------------------------------------------------------------------------
// --session lookup (review finding #4): the controller supplies a session
// root it already knows instead of an exact transcript file.
// ---------------------------------------------------------------------------

test("--session: resolves via the flat <session>/<member>.jsonl file, bypassing readOmpMember's null-model gate", () => {
  const sessionDir = dir();
  // No assistant turn at all — proves this path does NOT filter out a
  // still-running member the way readOmpMember's `if (!folded.model) return
  // null` would (the exact gate this bypass exists to avoid).
  writeFileSync(join(sessionDir, "OmpSessionMember.jsonl"), ompTranscript("anthropic/claude-opus-5", "xhigh", { withTurn: false }));
  const d = dir();
  writeFileSync(join(d, "fleet-implementer.agent.md"), agentMd("@slow:xhigh"));
  const batch = [{ member: "OmpSessionMember", agentFile: "fleet-implementer.agent.md", session: sessionDir }];
  writeFileSync(join(d, "batch.json"), JSON.stringify(batch));
  const r = runCli(["--batch", "batch.json"], d, ["--model-roles", modelRolesFile(d)]);
  assert.equal(r.status, 0, r.stdout + r.stderr);
});

test("--session: no <member>.jsonl under the session root refuses by name", () => {
  const sessionDir = dir();
  const d = dir();
  writeFileSync(join(d, "fleet-implementer.agent.md"), agentMd("@slow:xhigh"));
  const batch = [{ member: "NoSuchMember", agentFile: "fleet-implementer.agent.md", session: sessionDir }];
  writeFileSync(join(d, "batch.json"), JSON.stringify(batch));
  const r = runCli(["--batch", "batch.json"], d, ["--model-roles", modelRolesFile(d)]);
  assert.equal(r.status, 2, r.stdout + r.stderr);
  assert.match(r.stderr, /no NoSuchMember\.jsonl found under --session/);
});

// ---------------------------------------------------------------------------
// #1398 — an implementer is judged on the ledger's terms: its definition
// derived from the ticket row's `tier=`, its dispatched agent type read off
// its own transcript, and the verdict written back to the row either way —
// `tier-ok=impl-<N>:<definition>` on a pass, `settle impl-<N> tier-mismatch`
// on a failure. fleet-tick.mjs's deriveRun is the reader of both.
// ---------------------------------------------------------------------------

const ledgerCli = (file, ...args) =>
  rendering(dirname(file), (...a) => execFileSync(process.execPath, [LEDGER_SCRIPT, "--file", file, ...a], { encoding: "utf8" }))(...args);

// What each role resolves to under MODEL_ROLES, spelled as omp records it.
const ROLE_MODEL = { slow: "anthropic/claude-opus-5", task: "anthropic/claude-sonnet-5", smol: "anthropic/claude-haiku-4-5" };

// One implementer's world: its ticket row on a --file ledger, its transcript
// at <d>/session/<member>.jsonl — the flat `session` lookup phase 2 hands the
// check. No `agents/` directory exists anywhere: the tier it is judged
// against comes from the definition's name.
function implWorld({
  ticket = 7, member = `impl-${ticket}`, row = `${member} · class=routine`,
  agent = "fleet-implementer-slow-high", model = "anthropic/claude-opus-5", level = "high",
  field, withTurn,
} = {}) {
  const d = dir();
  const ledger = join(d, "ledger.md");
  ledgerCli(ledger, "row", String(ticket), row);
  mkdirSync(join(d, "session"));
  writeFileSync(join(d, "session", `${member}.jsonl`), ompTranscript(model, level, { agent, field, withTurn }));
  writeFileSync(join(d, "batch.json"), JSON.stringify([{ member, session: "session" }]));
  const read = () => JSON.parse(ledgerCli(ledger, "read"));
  return {
    d, ledger, read,
    check: () => runCli(["--batch", "batch.json", "--ledger", ledger, "--model-roles", modelRolesFile(d)], d),
    row: () => read().rows.find((r) => r.split(/\s/)[0] === `#${ticket}`),
    tick: () => deriveRun({ ...read(), drain: null }, []),
  };
}

test("implementer pass: exit 0 writes tier-ok=impl-<N>:<definition> onto the row exactly once, however often the check re-runs", () => {
  const w = implWorld();
  const r = w.check();
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(w.row(), "#7 impl-7 · class=routine · tier-ok=impl-7:fleet-implementer-slow-high");
  assert.equal(w.check().status, 0);
  assert.equal(w.row(), "#7 impl-7 · class=routine · tier-ok=impl-7:fleet-implementer-slow-high", "a re-run grew the row");
  // The token is no longer the row's tail once the member settles and the
  // controller writes past it — a re-run still finds it.
  ledgerCli(w.ledger, "row", "7", "impl-7 · class=routine · tier-ok=impl-7:fleet-implementer-slow-high · → PR#9");
  assert.equal(w.check().status, 0);
  assert.equal(w.row().split("tier-ok=").length - 1, 1, w.row());
});

// The session directory phase 0 recorded, read off `.fleet/phase0.json` in
// the git workspace the check runs from when an entry omits `session`.
function withReceipt(w, receipt) {
  execFileSync("git", ["init", "-q"], { cwd: w.d });
  mkdirSync(join(w.d, ".fleet"), { recursive: true });
  if (receipt !== undefined) writeFileSync(join(w.d, ".fleet", "phase0.json"), typeof receipt === "string" ? receipt : JSON.stringify(receipt));
  return (entries) => { writeFileSync(join(w.d, "batch.json"), JSON.stringify(entries)); return w.check(); };
}
const receiptFor = (session) => ({ run: null, session, scratch: "/scratch", steps: { branch: { status: "ok", at: "t", output: "" } } });

test("session: an entry that omits it takes the session directory the phase-0 receipt records", () => {
  const w = implWorld();
  const check = withReceipt(w, receiptFor(join(w.d, "session")));
  const r = check([{ member: "impl-7" }]);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(w.row(), "#7 impl-7 · class=routine · tier-ok=impl-7:fleet-implementer-slow-high");
});

test("session: an entry's own session wins over the receipt's, and an unreadable receipt is never opened for it", () => {
  const w = implWorld();
  mkdirSync(join(w.d, "elsewhere"));
  // The receipt names a directory holding no transcript: read, it would refuse.
  assert.equal(withReceipt(w, receiptFor(join(w.d, "elsewhere")))([{ member: "impl-7", session: "session" }]).status, 0);
  const v = implWorld();
  const r = withReceipt(v, "{")([{ member: "impl-7", session: "session" }]);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(v.row(), /tier-ok=impl-7:/);
});

test("session: an entry's empty session is given, not omitted — it refuses even beside a receipt that records one", () => {
  const w = implWorld();
  const check = withReceipt(w, receiptFor(join(w.d, "session")));
  const before = readFileSync(w.ledger, "utf8");
  const r = check([{ member: "impl-7", session: "" }]);
  assert.equal(r.status, 2, r.stdout + r.stderr);
  assert.match(r.stderr, /impl-7: an impl- entry needs session or transcript/);
  assert.equal(readFileSync(w.ledger, "utf8"), before, "the ledger changed");
});

test("session: omitted with no receipt, or one that records none, is exit 2 naming the receipt and writes nothing", () => {
  for (const [receipt, why] of [[undefined, "no receipt"], [receiptFor(""), "it records no session"], ["{", "unreadable: not JSON"]]) {
    const w = implWorld();
    const before = readFileSync(w.ledger, "utf8");
    const r = withReceipt(w, receipt)([{ member: "impl-7" }]);
    assert.equal(r.status, 2, r.stdout + r.stderr);
    assert.match(r.stderr, new RegExp(`impl-7: no session given and none in the phase-0 receipt \\S+/\\.fleet/phase0\\.json \\(${why}`));
    assert.equal(readFileSync(w.ledger, "utf8"), before, `${why}: the ledger changed`);
  }
});

test("session: an entry that gives a transcript, or a non-implementer with a full job record, reads no receipt", () => {
  const w = implWorld();
  writeFileSync(join(w.d, "t.jsonl"), ompTranscript("anthropic/claude-opus-5", "high", { agent: "fleet-implementer-slow-high" }));
  const check = withReceipt(w);
  const r = check([{ member: "impl-7", transcript: "t.jsonl" }]);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  mkdirSync(join(w.d, "agents"));
  writeFileSync(join(w.d, "agents", "fleet-reviewer.agent.md"), agentMd("@slow:high"));
  const j = check([{ member: "SomeWordPair", agentFile: "agents/fleet-reviewer.agent.md", resolvedModel: "anthropic/claude-opus-5", resolvedThinkingLevel: "high" }]);
  assert.equal(j.status, 0, j.stdout + j.stderr);
});

// The receipt is the ledger's workspace's, not the cwd's: a second git
// workspace A, with a receipt of its own, is the cwd; the batch and the
// transcript live in workspace B, and so does the ledger unless `run` is
// handed another.
function foreignCwd(w, a = dir()) {
  mkdirSync(a, { recursive: true });
  execFileSync("git", ["init", "-q"], { cwd: a });
  mkdirSync(join(a, ".fleet"), { recursive: true });
  mkdirSync(join(a, "sessA"));
  writeFileSync(join(a, ".fleet", "phase0.json"), JSON.stringify(receiptFor(join(a, "sessA"))));
  writeFileSync(join(w.d, "batch.json"), JSON.stringify([{ member: "impl-7" }]));
  const run = (ledger = w.ledger) =>
    runCli(["--batch", join(w.d, "batch.json"), "--ledger", ledger, "--model-roles", modelRolesFile(w.d)], a);
  return { a, run };
}

test("receipt: --ledger naming another workspace takes that workspace's receipt, not the cwd's", () => {
  const w = implWorld();
  withReceipt(w, receiptFor(join(w.d, "session")));
  const r = foreignCwd(w).run();
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(w.row(), "#7 impl-7 · class=routine · tier-ok=impl-7:fleet-implementer-slow-high");
});

test("receipt: --ledger naming another workspace with no receipt of its own refuses naming that workspace's receipt, never reading the cwd's", () => {
  const w = implWorld();
  withReceipt(w);
  const before = readFileSync(w.ledger, "utf8");
  const { a, run } = foreignCwd(w);
  const r = run();
  assert.equal(r.status, 2, r.stdout + r.stderr);
  assert.match(r.stderr, /impl-7: no session given and none in the phase-0 receipt \S+\/\.fleet\/phase0\.json \(no receipt\)/);
  assert.ok(!r.stderr.includes(a), "the cwd workspace's receipt was named");
  assert.equal(readFileSync(w.ledger, "utf8"), before, "the ledger changed");
});

// A relative --ledger is the caller's path from the cwd. The cwd is nested
// deeper than the workspace, so the same string resolved from the workspace
// names a different file.
test("receipt: a relative --ledger is resolved against the cwd, before the receipt lookup", () => {
  const w = implWorld();
  withReceipt(w, receiptFor(join(w.d, "session")));
  const { a, run } = foreignCwd(w, join(dir(), "deep", "er"));
  const ledger = relative(a, w.ledger);
  assert.ok(!isAbsolute(ledger) && ledger.startsWith(".."), ledger);
  const r = run(ledger);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(w.row(), "#7 impl-7 · class=routine · tier-ok=impl-7:fleet-implementer-slow-high");
});

test("session: an entry's relative session is resolved against the cwd, not the --batch file's directory", () => {
  const w = implWorld();
  const batch = join(dir(), "batch.json");
  writeFileSync(batch, JSON.stringify([{ member: "impl-7", session: "session" }]));
  const r = runCli(["--batch", batch, "--ledger", w.ledger, "--model-roles", modelRolesFile(w.d)], w.d);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(w.row(), "#7 impl-7 · class=routine · tier-ok=impl-7:fleet-implementer-slow-high");
});

test("receipt: a --ledger in a directory that does not exist refuses through the unreadable-receipt path — exit 2, nothing written", () => {
  const w = implWorld();
  withReceipt(w, receiptFor(join(w.d, "session")));
  const r = foreignCwd(w).run(join(w.d, "fresh", "sub", "ledger.md"));
  assert.equal(r.status, 2, r.stdout + r.stderr);
  assert.match(r.stderr, /impl-7: no session given and none in the phase-0 receipt .*\(unreadable: /);
  assert.equal(existsSync(join(w.d, "fresh")), false, "a refused check created the ledger's directory");
});

test("receipt: a --ledger under no repository has no workspace and so no receipt — exit 2, even beside a cwd receipt", () => {
  const w = implWorld();
  const check = withReceipt(w, receiptFor(join(w.d, "session")));
  const loose = dir();
  const ledger = join(loose, "ledger.md");
  ledgerCli(ledger, "row", "7", "impl-7 · class=routine");
  writeFileSync(join(w.d, "batch.json"), JSON.stringify([{ member: "impl-7" }]));
  const r = runCli(["--batch", "batch.json", "--ledger", ledger, "--model-roles", modelRolesFile(w.d)], w.d);
  assert.equal(r.status, 2, r.stdout + r.stderr);
  assert.match(r.stderr, /impl-7: no session given and none in the phase-0 receipt/);
  assert.equal(check([{ member: "impl-7" }]).status, 0, "the cwd's own ledger still reads the cwd's receipt");
});

test("implementer mismatch: exit 1 settles the member tier-mismatch on the ledger and notes why, once", () => {
  const w = implWorld({ model: "anthropic/claude-sonnet-5" });
  const r = w.check();
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stderr, /impl-7: declared @slow:high\/high resolved anthropic\/claude-sonnet-5\/high/);
  const row = w.row();
  assert.equal(row, "#7 impl-7=tier-mismatch · class=routine · impl-7: declared @slow:high/high resolved anthropic/claude-sonnet-5/high");
  assert.deepEqual(w.tick().tierMismatch, ["impl-7"]);
  const again = w.check();
  assert.equal(again.status, 1, again.stdout + again.stderr);
  assert.equal(w.row(), row, "a re-run on an unchanged mismatch changed the row");
});

// omp 18.8.6 writes the dispatch-time model as `session_init.resolvedModel`
// (level suffix included) and no `resolvedModelIdentity` at all. A check run
// straight after a background dispatch sees no assistant turn yet, so that
// field is the only model on record.
test("implementer: session_init.resolvedModel alone, before any assistant turn, resolves the member — a match writes tier-ok", () => {
  const w = implWorld({ model: "anthropic/claude-opus-5:high", field: "resolvedModel", withTurn: false });
  const r = w.check();
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(w.row(), "#7 impl-7 · class=routine · tier-ok=impl-7:fleet-implementer-slow-high");
});

test("implementer: session_init.resolvedModel off the route (the session default) is a mismatch naming that model, never `resolved null`", () => {
  const w = implWorld({ model: "anthropic/claude-sonnet-5", field: "resolvedModel", withTurn: false });
  const r = w.check();
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stderr, /impl-7: declared @slow:high\/high resolved anthropic\/claude-sonnet-5\/high/);
});

test("implementer: the expected definition follows the row's tier= — none is the policy cell, any other <cell> its own", () => {
  for (const [tier, definition, model, level] of [
    [null, "fleet-implementer-slow-high", ROLE_MODEL.slow, "high"],
    ["task-high", "fleet-implementer-task-high", ROLE_MODEL.task, "high"],
    ["slow-medium", "fleet-implementer-slow-medium", ROLE_MODEL.slow, "medium"],
  ]) {
    const w = implWorld({
      row: `impl-7 · class=routine${tier ? ` · tier=${tier}` : ""}`,
      agent: definition, model, level,
    });
    const r = w.check();
    assert.equal(r.status, 0, `${tier}: ${r.stdout}${r.stderr}`);
    assert.ok(w.row().endsWith(` · tier-ok=impl-7:${definition}`), `${tier}: ${w.row()}`);
  }
  // The row's tier, not the dispatch, names the definition: a task-high row
  // whose member ran the policy cell fails even though that definition's
  // tier resolved exactly.
  const w = implWorld({ row: "impl-7 · tier=task-high" });
  const r = w.check();
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stderr, /impl-7: dispatched fleet-implementer-slow-high, expected fleet-implementer-task-high/);
});

test("implementer: a routed-but-undrawn row's cell= names the expected definition, and the policy cell's definition then fails", () => {
  const ok = implWorld({ row: "impl-7 · cell=task-high", agent: "fleet-implementer-task-high", model: ROLE_MODEL.task });
  const r = ok.check();
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.ok(ok.row().endsWith(" · tier-ok=impl-7:fleet-implementer-task-high"), ok.row());
  const slip = implWorld({ row: "impl-7 · cell=task-high" }).check();
  assert.equal(slip.status, 1, slip.stdout + slip.stderr);
  assert.match(slip.stderr, /impl-7: dispatched fleet-implementer-slow-high, expected fleet-implementer-task-high/);
});

test("implementer: a Cell's tier is its name's, so a run at that tier passes from a directory with no agents/ and one off it mismatches", () => {
  const ok = implWorld({ row: "impl-7 · tier=slow-medium", agent: "fleet-implementer-slow-medium", level: "medium" });
  assert.equal(existsSync(join(ok.d, "agents")), false);
  const r = ok.check();
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.ok(ok.row().endsWith(" · tier-ok=impl-7:fleet-implementer-slow-medium"), ok.row());
  const off = implWorld({ row: "impl-7 · tier=slow-medium", agent: "fleet-implementer-slow-medium", level: "high" }).check();
  assert.equal(off.status, 1, off.stdout + off.stderr);
  assert.match(off.stderr, /impl-7: declared @slow:medium\/medium resolved anthropic\/claude-opus-5\/high/);
});

test("implementer: a recorded definition that is not a Cell exits 2 naming it, writing nothing", () => {
  const w = dispatchedWorld({ settle: null });
  writeFileSync(w.ledger, w.bytes().replace(/ agent=\S+/, " agent=fleet-reviewer"));
  const before = w.bytes();
  const r = w.check();
  assert.equal(r.status, 2, r.stdout + r.stderr);
  assert.match(r.stderr, /impl-7: fleet-reviewer is not an implementer Cell/);
  assert.equal(w.bytes(), before);
});

test("implementer: a `task` dispatch fails even when the model and level it resolved match the definition's", () => {
  const w = implWorld({ agent: "task" });
  const r = w.check();
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stderr, /impl-7: dispatched task, expected fleet-implementer-slow-high/);
  assert.doesNotMatch(r.stderr, /declared @slow/, "the model half passed and must not be reported as a mismatch");
  assert.match(w.row(), /impl-7=tier-mismatch/);
});

test("implementer: a member already settled another way records tier-mismatch as a row token and holds the tick", () => {
  const w = implWorld({ row: "impl-7=bailed · class=routine", agent: "task" });
  assert.deepEqual(w.tick().tierUnchecked, ["impl-7"], "a settled member with no verdict must hold as unchecked");
  const r = w.check();
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.equal(w.row(), "#7 impl-7=bailed · class=routine · tier-mismatch=impl-7:fleet-implementer-slow-high · impl-7: dispatched task, expected fleet-implementer-slow-high");
  assert.deepEqual([w.tick().tierMismatch, w.tick().tierUnchecked], [["impl-7"], []]);
  assert.equal(w.check().status, 1);
  assert.equal(w.row().split("tier-mismatch=").length - 1, 1, "a re-run wrote the token twice");
});

test("tick: a settled, unchecked implementer holds; a later tier-check writes tier-ok and the hold clears", () => {
  const w = implWorld({ row: "impl-7=released · class=routine" });
  assert.deepEqual(w.tick().tierUnchecked, ["impl-7"]);
  const r = w.check();
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.deepEqual([w.tick().tierMismatch, w.tick().tierUnchecked], [[], []]);
});

// A dispatched implementer's world: `ledger.mjs dispatch` wrote its
// `agent=` onto the `## Dispatched` entry, off the row's `tier=` of the time.
// `smol-high` is the cell it was dispatched at, `slow-high` the policy cell a
// later `tier=` replaces it with; the transcript ran as `agent`.
function dispatchedWorld({ agent = "fleet-implementer-smol-high", settle = "bailed" } = {}) {
  const w = implWorld({ row: "impl-7 · tier=smol-high", agent, model: ROLE_MODEL.smol });
  ledgerCli(w.ledger, "dispatch", "7", "impl-7");
  if (settle) ledgerCli(w.ledger, "settle", "impl-7", settle);
  return { ...w, bytes: () => readFileSync(w.ledger, "utf8") };
}

test("dispatch: the entry records the definition it printed, which `read` prints under agents", () => {
  const w = dispatchedWorld({ settle: null });
  assert.deepEqual(w.read().agents, { "impl-7": "fleet-implementer-smol-high" });
  assert.match(w.bytes(), /^- impl-7 brief=[0-9a-f]{8} agent=fleet-implementer-smol-high$/m);
});

test("implementer: a cell replaced after the member settled does not change what it is judged against — token and row alike", () => {
  for (const change of [
    (w) => ledgerCli(w.ledger, "token", "7", "tier=slow-high"),
    (w) => ledgerCli(w.ledger, "row", "7", "impl-7=bailed · tier=slow-high"),
  ]) {
    const w = dispatchedWorld();
    change(w);
    assert.match(w.row(), /tier=slow-high/);
    assert.doesNotMatch(w.row(), /tier=smol-high/);
    const r = w.check();
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.ok(w.row().endsWith(" · tier-ok=impl-7:fleet-implementer-smol-high"), w.row());
    assert.deepEqual([w.tick().tierMismatch, w.tick().tierUnchecked], [[], []]);
  }
});

test("implementer: a re-run after the cell changed appends nothing", () => {
  const w = dispatchedWorld();
  assert.equal(w.check().status, 0);
  ledgerCli(w.ledger, "token", "7", "tier=slow-high");
  const before = w.bytes();
  const r = w.check();
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(w.bytes(), before, "a re-run wrote to the ledger");
  assert.deepEqual(w.tick().tierMismatch, []);
});

test("implementer: a slip is still caught against the recorded definition, whatever the row's tier=", () => {
  for (const tier of ["smol-high", "slow-high"]) {
    const w = dispatchedWorld({ agent: "fleet-implementer-slow-high" });
    if (tier !== "smol-high") ledgerCli(w.ledger, "token", "7", `tier=${tier}`);
    const r = w.check();
    assert.equal(r.status, 1, `${tier}: ${r.stdout}${r.stderr}`);
    assert.match(w.row(), /tier-mismatch=impl-7:fleet-implementer-smol-high/, tier);
    assert.match(r.stderr, /impl-7: dispatched fleet-implementer-slow-high, expected fleet-implementer-smol-high/);
    assert.deepEqual(w.tick().tierMismatch, ["impl-7"]);
  }
});

test("implementer: an entry without agent= is judged against the row's tier= as before", () => {
  const w = dispatchedWorld();
  writeFileSync(w.ledger, w.bytes().replace(/ agent=\S+/, ""));
  assert.deepEqual(w.read().agents, {});
  ledgerCli(w.ledger, "token", "7", "tier=slow-high");
  const r = w.check();
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(w.row(), /tier-mismatch=impl-7:fleet-implementer-slow-high/);
});

// A retry member records its own definition: `impl-7` dispatched at
// `smol-high`, `impl-7-b` at the `slow-high` that replaced it, and the row's
// `tier=` then set back to `smol-high`. Only `impl-7-b`'s own entry names
// what it ran under, so it passes having run as `slow-high` (`@slow` routes to
// opus) and is caught having run as `smol-high` (`@task` routes to sonnet).
test("implementer: a retry member is judged against its own entry's agent=, never its base member's or the row's", () => {
  for (const [ran, model, status] of [
    ["fleet-implementer-slow-high", "anthropic/claude-opus-5", 0],
    ["fleet-implementer-smol-high", ROLE_MODEL.task, 1],
  ]) {
    const w = implWorld({ member: "impl-7-b", row: "impl-7 · tier=smol-high", agent: ran, model });
    ledgerCli(w.ledger, "dispatch", "7", "impl-7");
    ledgerCli(w.ledger, "settle", "impl-7", "bailed");
    ledgerCli(w.ledger, "token", "7", "tier=slow-high");
    ledgerCli(w.ledger, "dispatch", "7", "impl-7-b");
    ledgerCli(w.ledger, "settle", "impl-7-b", "bailed");
    ledgerCli(w.ledger, "token", "7", "tier=smol-high");
    assert.deepEqual(w.read().agents, { "impl-7": "fleet-implementer-smol-high", "impl-7-b": "fleet-implementer-slow-high" });
    const r = w.check();
    assert.equal(r.status, status, `${ran}: ${r.stdout}${r.stderr}`);
    const verdict = status === 0 ? "tier-ok" : "tier-mismatch";
    assert.match(w.row(), new RegExp(`${verdict}=impl-7-b:fleet-implementer-slow-high`), ran);
  }
});

test("implementer: an entry whose agent= the grammar cannot read refuses — exit 2, nothing written — live or settled", () => {
  for (const settle of [null, "bailed"]) {
    const w = dispatchedWorld({ settle });
    if (settle) ledgerCli(w.ledger, "token", "7", "tier=slow-high");
    writeFileSync(w.ledger, w.bytes().replace(/ agent=\S+/, " agent=Fleet-Implementer-Smol-High"));
    const before = w.bytes();
    const r = w.check();
    assert.equal(r.status, 2, `${settle}: ${r.stdout}${r.stderr}`);
    assert.match(r.stderr, /impl-7: ## Dispatched entry 'impl-7\S* brief=[0-9a-f]{8} agent=Fleet-Implementer-Smol-High' is malformed/);
    assert.equal(w.bytes(), before, `${settle}: the ledger changed`);
  }
});

// A dispatch whose `task` call failed before any transcript was written: the
// member is on the ledger — `dispatch` runs before the call — and the session
// directory exists, but `<session>/<member>.jsonl` does not.
function noTranscriptWorld({ settle = "killed" } = {}) {
  const d = dir();
  const ledger = join(d, "ledger.md");
  ledgerCli(ledger, "dispatch", "7", "impl-7");
  if (settle) ledgerCli(ledger, "settle", "impl-7", settle);
  mkdirSync(join(d, "session"));
  const read = () => JSON.parse(ledgerCli(ledger, "read"));
  return {
    d, ledger,
    bytes: () => readFileSync(ledger, "utf8"),
    check: (entries = [{ member: "impl-7", session: "session" }]) => {
      writeFileSync(join(d, "batch.json"), JSON.stringify(entries));
      return runCli(["--batch", "batch.json", "--ledger", ledger, "--model-roles", modelRolesFile(d)], d);
    },
    row: () => read().rows.find((r) => r.split(/\s/)[0] === "#7"),
    tick: () => deriveRun({ ...read(), drain: null }, []),
  };
}

test("no transcript, member settled: tier-unverifiable is appended once, exit 3, and the tick's unchecked hold clears", () => {
  const w = noTranscriptWorld();
  assert.deepEqual(w.tick().tierUnchecked, ["impl-7"]);
  const r = w.check();
  assert.equal(r.status, 3, r.stdout + r.stderr);
  assert.equal(w.row(), "#7 impl-7=killed · tier-unverifiable=impl-7:no-transcript");
  assert.deepEqual([w.tick().tierUnchecked, w.tick().tierMismatch], [[], []]);
  const before = w.bytes();
  assert.equal(w.check().status, 3);
  assert.equal(w.bytes(), before, "a re-run grew the row");
});

test("no transcript, member live: still an error — exit 2, nothing written, still unchecked", () => {
  const w = noTranscriptWorld({ settle: null });
  const before = w.bytes();
  const r = w.check();
  assert.equal(r.status, 2, r.stdout + r.stderr);
  assert.match(r.stderr, /no impl-7\.jsonl found under --session/);
  assert.equal(w.bytes(), before);
  assert.deepEqual(w.tick().tierUnchecked, ["impl-7"]);
});

test("no transcript under the receipt's session: every message names the receipt's session, never --session the caller did not give", () => {
  const said = (settle) => {
    const w = noTranscriptWorld({ settle });
    withReceipt(w, receiptFor(join(w.d, "session")));
    return { r: w.check([{ member: "impl-7" }]), session: join(w.d, "session") };
  };
  const live = said(null);
  assert.equal(live.r.status, 2, live.r.stderr);
  assert.ok(live.r.stderr.includes(`no impl-7.jsonl found under the phase-0 receipt's session ${live.session}`), live.r.stderr);
  const ran = said("PR#20");
  assert.equal(ran.r.status, 2, ran.r.stderr);
  assert.ok(ran.r.stderr.includes(`settled PR#20 with no impl-7.jsonl under the phase-0 receipt's session ${ran.session} — `), ran.r.stderr);
  const killed = said("killed");
  assert.equal(killed.r.status, 3, killed.r.stderr);
  assert.ok(killed.r.stderr.includes(`settled killed with no impl-7.jsonl under the phase-0 receipt's session ${killed.session} — nothing to check`), killed.r.stderr);
  for (const { r } of [live, ran, killed]) assert.ok(!r.stderr.includes("--session"), r.stderr);
});

test("no transcript: a session omitted, empty, missing or not a directory is a usage error for live and settled members alike", () => {
  for (const settle of [null, "killed"]) {
    const w = noTranscriptWorld({ settle });
    const before = w.bytes();
    for (const session of [undefined, "", "no-such-dir", join("agents", "fleet-implementer.agent.md")]) {
      const r = w.check([{ member: "impl-7", ...(session === undefined ? {} : { session }) }]);
      assert.equal(r.status, 2, `${settle} ${JSON.stringify(session)}: ${r.stdout}${r.stderr}`);
      assert.equal(w.bytes(), before, `${settle} ${JSON.stringify(session)}: the ledger changed`);
    }
  }
});

test("no transcript beside a mismatch in one batch: the mismatch's exit 1 wins over exit 3", () => {
  const w = noTranscriptWorld();
  ledgerCli(w.ledger, "dispatch", "8", "impl-8");
  writeFileSync(join(w.d, "session", "impl-8.jsonl"), ompTranscript("anthropic/claude-sonnet-5", "high", { agent: "fleet-implementer" }));
  const r = w.check([{ member: "impl-7", session: "session" }, { member: "impl-8", session: "session" }]);
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(w.row(), /tier-unverifiable=impl-7:no-transcript/);
  assert.deepEqual(w.tick().tierMismatch, ["impl-8"]);
});

test("no transcript: only `killed` and `released` are a failed dispatch — a member settled any way that proves it ran is a wrong session, exit 2", () => {
  for (const settle of ["killed", "released"]) {
    const w = noTranscriptWorld({ settle });
    const r = w.check();
    assert.equal(r.status, 3, `${settle}: ${r.stdout}${r.stderr}`);
    assert.equal(w.row(), `#7 impl-7=${settle} · tier-unverifiable=impl-7:no-transcript`);
  }
  // A PR, a bail report and a mismatch verdict each prove the member ran and
  // wrote a transcript, so an existing session directory without it is the
  // wrong directory — never a verdict that clears the hold unchecked.
  for (const settle of ["PR#20", "bailed", "tier-mismatch"]) {
    const w = noTranscriptWorld({ settle });
    const before = w.bytes();
    const r = w.check();
    assert.equal(r.status, 2, `${settle}: ${r.stdout}${r.stderr}`);
    assert.match(r.stderr, new RegExp(`impl-7: settled ${settle} with no impl-7\\.jsonl under --session session — .*name the session directory that dispatched it`));
    assert.equal(w.bytes(), before, `${settle}: the ledger changed`);
  }
});

test("no transcript: a session directory that cannot be searched is exit 2 naming EACCES, never a recorded tier-unverifiable", (t) => {
  if (process.getuid?.() === 0) return t.skip("root searches every directory");
  const w = noTranscriptWorld();
  // The transcript EXISTS — only the search bit is gone.
  writeFileSync(join(w.d, "session", "impl-7.jsonl"), ompTranscript("anthropic/claude-opus-5", "high", { agent: "fleet-implementer" }));
  const before = w.bytes();
  chmodSync(join(w.d, "session"), 0o000);
  let r;
  try {
    r = w.check();
  } finally {
    chmodSync(join(w.d, "session"), 0o755);
  }
  assert.equal(r.status, 2, r.stdout + r.stderr);
  assert.match(r.stderr, /impl-7: .*EACCES/);
  assert.equal(w.bytes(), before, "an unsearchable session was recorded as no transcript");
  assert.deepEqual(w.tick().tierUnchecked, ["impl-7"]);
});

test("ledger append: a mismatch on a member with no derivable ticket (an omp AgentId) still exits 1 but writes no ledger row", () => {
  const d = dir();
  execFileSync("git", ["init", "-q"], { cwd: d });
  const ledgerFile = join(d, ".fleet", "ledger.md");
  writeFileSync(join(d, "fleet-implementer.agent.md"), agentMd("@slow:xhigh"));
  writeFileSync(join(d, "omp-impl.jsonl"), ompTranscript("anthropic/claude-opus-5", "high"));
  const batch = [{ member: "SomeWordPair", agentFile: "fleet-implementer.agent.md", transcript: "omp-impl.jsonl" }];
  writeFileSync(join(d, "batch.json"), JSON.stringify(batch));
  const r = runCli(["--batch", "batch.json", "--ledger", ledgerFile], d, ["--model-roles", modelRolesFile(d)]);
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.equal(existsSync(ledgerFile), false, "a ledger file materialised for a member with no derivable ticket");
});

test("CLI: --batch given no value refuses by name", () => {
  const r = runCli(["--batch"], dir());
  assert.equal(r.status, 2);
  assert.match(r.stderr, /--batch needs a value/);
});

test("CLI: no --batch at all refuses with the usage line", () => {
  const r = runCli([], dir());
  assert.equal(r.status, 2);
  assert.match(r.stderr, /usage: tier-check\.mjs/);
});

test("CLI: a batch entry missing member/agentFile refuses by naming the entry, not a generic parse error", () => {
  const d = dir();
  writeFileSync(join(d, "batch.json"), JSON.stringify([{ member: "SomeWordPair" }]));
  const r = runCli(["--batch", "batch.json"], d, ["--model-roles", modelRolesFile(d)]);
  assert.equal(r.status, 2, r.stdout + r.stderr);
  assert.match(r.stderr, /missing member\/agentFile/);
});

test("CLI: an impl- entry carrying agentFile refuses — the definition is the ledger row's, never the caller's", () => {
  const d = dir();
  writeFileSync(join(d, "batch.json"), JSON.stringify([{ member: "impl-1", agentFile: "agents/fleet-implementer-alt.agent.md", session: "s" }]));
  const r = runCli(["--batch", "batch.json", "--ledger", join(d, "ledger.md")], d, ["--model-roles", modelRolesFile(d)]);
  assert.equal(r.status, 2, r.stdout + r.stderr);
  assert.match(r.stderr, /impl-1: an impl- entry carries no agentFile/);
});

test("CLI: --repo is refused by name — a stray flag, not a data root to resolve the implementer's definition against", () => {
  const d = dir();
  writeFileSync(join(d, "batch.json"), JSON.stringify([{ member: "impl-1", session: "s" }]));
  const ledger = join(d, "ledger.md");
  ledgerCli(ledger, "row", "1", "impl-1");
  const before = readFileSync(ledger, "utf8");
  const r = runCli(["--batch", "batch.json", "--repo", d, "--ledger", ledger], d, ["--model-roles", modelRolesFile(d)]);
  assert.equal(r.status, 2, r.stdout + r.stderr);
  assert.match(r.stderr, /--repo/);
  assert.equal(readFileSync(ledger, "utf8"), before);
});

// A transcript whose `session_init` line is absent is a missing transcript:
// only the line's presence matters, so a line naming the wrong agent (or none)
// is still a mismatch, judged by the ordinary path.
function noSessionInitWorld({ settle = null, onLedger = true } = {}) {
  const w = implWorld(onLedger ? {} : { row: "class=routine" });
  const full = readFileSync(join(w.d, "session", "impl-7.jsonl"), "utf8");
  const kept = full.split("\n").filter((l) => l && !l.includes('"type":"session_init"'));
  writeFileSync(join(w.d, "session", "impl-7.jsonl"), kept.join("\n") + "\n");
  if (onLedger) ledgerCli(w.ledger, "dispatch", "7", "impl-7");
  if (settle) ledgerCli(w.ledger, "settle", "impl-7", settle);
  return { ...w, bytes: () => readFileSync(w.ledger, "utf8") };
}

test("no session_init, member live: exit 2 nothing written, and the last stderr line says to settle killed if it is dead", () => {
  const w = noSessionInitWorld();
  const before = w.bytes();
  const r = w.check();
  assert.equal(r.status, 2, r.stdout + r.stderr);
  const last = r.stderr.trim().split("\n").at(-1);
  assert.match(last, /no session_init line yet/);
  assert.match(last, /ledger\.mjs settle impl-7 killed/);
  assert.equal(w.bytes(), before);
  assert.deepEqual(w.tick().tierUnchecked, ["impl-7"]);
});

test("no session_init, member settled killed or released: tier-unverifiable once, exit 3, the unchecked hold clears", () => {
  for (const settle of ["killed", "released"]) {
    const w = noSessionInitWorld({ settle });
    const r = w.check();
    assert.equal(r.status, 3, `${settle}: ${r.stdout}${r.stderr}`);
    assert.match(w.row(), /tier-unverifiable=impl-7:no-transcript$/);
    assert.deepEqual([w.tick().tierUnchecked, w.tick().tierMismatch], [[], []], settle);
    const before = w.bytes();
    assert.equal(w.check().status, 3);
    assert.equal(w.bytes(), before, `${settle}: a re-run wrote to the ledger`);
  }
});

test("no session_init, member settled any other way: exit 2, nothing written", () => {
  const w = noSessionInitWorld({ settle: "bailed" });
  const before = w.bytes();
  const r = w.check();
  assert.equal(r.status, 2, r.stdout + r.stderr);
  assert.match(r.stderr, /settled bailed but impl-7\.jsonl under .* has no session_init line/);
  assert.doesNotMatch(r.stderr, /ledger\.mjs settle/);
  assert.equal(w.bytes(), before);
});

test("no session_init, member on the ledger nowhere: exit 2 says to dispatch it, never to settle it", () => {
  const w = noSessionInitWorld({ onLedger: false });
  const before = w.bytes();
  const r = w.check();
  assert.equal(r.status, 2, r.stdout + r.stderr);
  assert.match(r.stderr, /impl-7: not on the ledger/);
  assert.doesNotMatch(r.stderr, /ledger\.mjs settle/);
  assert.equal(w.bytes(), before);
});

test("no session_init: a non-implementer entry is judged off its model turn, not held as a missing transcript", () => {
  const d = dir();
  writeFileSync(join(d, "fleet-implementer.agent.md"), agentMd("@slow:xhigh"));
  const kept = ompTranscript("anthropic/claude-opus-5", "xhigh").split("\n").filter((l) => !l.includes('"type":"session_init"'));
  writeFileSync(join(d, "omp-impl.jsonl"), kept.join("\n"));
  writeFileSync(join(d, "batch.json"), JSON.stringify([{ member: "NoInitWordPair", agentFile: "fleet-implementer.agent.md", transcript: "omp-impl.jsonl" }]));
  const r = runCli(["--batch", "batch.json"], d, ["--model-roles", modelRolesFile(d)]);
  assert.equal(r.status, 0, r.stdout + r.stderr);
});

test("a session_init naming no agent, or the wrong one, is a mismatch, never read as a missing transcript", () => {
  const w = implWorld({ agent: null });
  const r = w.check();
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stderr, /impl-7: dispatched \(no agent on record\), expected fleet-implementer-slow-high/);
  assert.match(w.row(), /impl-7=tier-mismatch/);
});

test("no session_init: the same exit holds when the entry names a transcript and carries a full job record", () => {
  const w = noSessionInitWorld();
  writeFileSync(join(w.d, "batch.json"), JSON.stringify([{
    member: "impl-7", transcript: "session/impl-7.jsonl",
    resolvedModel: "anthropic/claude-opus-5", resolvedThinkingLevel: "high",
  }]));
  const before = w.bytes();
  const r = w.check();
  assert.equal(r.status, 2, r.stdout + r.stderr);
  assert.equal(w.bytes(), before);
});

// ---------------------------------------------------------------------------
// #1669: tier-check bound only makeDie/makeArg, so a stray or misspelled flag
// was silently ignored and the run computed a real verdict against the
// DEFAULT ledger/repo instead of refusing. sweep() closes that gap.
// ---------------------------------------------------------------------------

// No agent/transcript/batch-content fixtures here: sweep() dies on the
// stray flag immediately after the arg() reads, before main() ever opens
// --batch's own file (verified by mutation — deleting this file's fixture
// writes changes no assertion's outcome), so writing them would be dead
// setup that never runs.
test("CLI: an unknown flag outside the roster refuses by name, not a computed verdict", () => {
  const d = dir();
  const r = runCli(["--batch", "batch.json", "--zz-no-such-flag"], d);
  assert.equal(r.status, 2);
  assert.match(r.stderr, /unknown flag --zz-no-such-flag/);
});

// The ticket's own repro: a misspelled --ledgerr used to fall through to
// arg()'s `||`/`??` default and compute a real 0/1 verdict against the
// DEFAULT ledger, never naming the typo.
test("CLI: a misspelled --ledgerr refuses instead of computing a verdict against the default ledger", () => {
  const d = dir();
  const r = runCli(["--batch", "batch.json", "--ledgerr", "/tmp/should-not-be-read.tsv"], d);
  assert.equal(r.status, 2, r.stdout + r.stderr);
  assert.match(r.stderr, /unknown flag --ledgerr/);
});

// The false-positive class the sweep addition risks: a roster flag present
// but missing its value must still answer arg()'s own "needs a value"
// message, never sweep()'s generic stray complaint — arg()'s per-flag
// guards run (and can refuse) before sweep() is ever reached. The stray
// riding after the valueless flag is what makes that ordering observable:
// with no stray in argv, sweep() has nothing to complain about and the
// "unknown flag" assertion holds under either ordering (#1711 — a stray-less
// twin of this test stayed green with sweep() hoisted to main()'s first
// statement, so it was deleted rather than kept as a second guard).
test("CLI: a stray flag riding after a valueless roster flag never pre-empts that flag's own value-guard message", () => {
  const d = dir();
  writeFileSync(join(d, "batch.json"), JSON.stringify([{ member: "impl-1", agentFile: "x.md" }]));
  const r = runCli(["--batch", "batch.json", "--ledger", "--zz-no-such-flag"], d);
  assert.equal(r.status, 2, r.stdout + r.stderr);
  assert.ok(!r.stderr.includes("unknown flag"));
  assert.match(r.stderr, /--ledger needs a value/);
});

// Review finding #1 (survived, confirmed): sweep() alone only refuses
// `--`-prefixed tokens, so the ticket's stated harm was only half closed —
// a single-dash misspelling (`-ledger`) rode through in silence the same
// way `--ledgerr` used to. Binding stray() alongside sweep(), the same
// pairing every sibling CLI (ci-state, diff-stats, board)
// already uses, closes the other half.
test("CLI: a single-dash misspelling (`-ledger`) refuses as a stray, not a computed verdict", () => {
  const d = dir();
  writeFileSync(join(d, "fleet-implementer.agent.md"), agentMd("@slow:xhigh"));
  writeFileSync(join(d, "omp-impl.jsonl"), ompTranscript("anthropic/claude-opus-5", "xhigh"));
  const batch = [{ member: "impl-1", agentFile: "fleet-implementer.agent.md", transcript: "omp-impl.jsonl" }];
  writeFileSync(join(d, "batch.json"), JSON.stringify(batch));
  const r = runCli(["--batch", "batch.json", "-ledger", "/tmp/should-not-be-read.tsv"], d);
  assert.equal(r.status, 2, r.stdout + r.stderr);
  assert.match(r.stderr, /unexpected argument '-ledger'/);
});
