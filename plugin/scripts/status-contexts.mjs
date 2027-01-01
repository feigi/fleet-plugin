// The status-check contexts a base branch requires, and the ones a PR's head
// carries. ci-state.mjs, merge-gate.mjs, fleet-tick.mjs and fleet-event.mjs
// read them through here, so a context is matched one way: by its exact name.

import { isObject, saw } from "./json-shape.mjs";

// The merge gate's refusal of a head that carries no check run and no commit
// status for a required context, ahead of the context's name.
export const STATUS_MISSING = "required-status-missing:";

// The contexts the base branch's rules require: every active ruleset's
// `required_status_checks` rule, plus classic branch protection's own list.
// Both are read because either alone can miss a requirement — a branch
// protected the classic way shows nothing under its rulesets. The app a
// context is pinned to plays no part. A read that fails is never an empty set:
// `readJson(args, shape)` runs `gh <args>` and returns the parsed reply once
// `shape(reply)` answers null, and refuses — it does not return — otherwise.
// `host` is named on both calls: `gh api` does not infer it from the remote.
export function requiredContexts({ branch, host, readJson }) {
  const pages = readJson(["api", `repos/{owner}/{repo}/rules/branches/${branch}`, "--hostname", host, "--paginate", "--slurp"], (v) => {
    if (!Array.isArray(v) || v.some((page) => !Array.isArray(page))) return "expected pages of rules";
    const rules = v.flat();
    const bad = rules.findIndex(
      (r) =>
        !isObject(r) ||
        (r.type === "required_status_checks" &&
          (!Array.isArray(r.parameters?.required_status_checks) ||
            r.parameters.required_status_checks.some((c) => !isObject(c) || typeof c.context !== "string"))),
    );
    return bad === -1 ? null : `rule ${bad} is not an object, or a required_status_checks rule without a list of contexts`;
  });
  const required = new Set();
  for (const rule of pages.flat()) {
    if (rule.type !== "required_status_checks") continue;
    for (const c of rule.parameters.required_status_checks) required.add(c.context);
  }
  const protection = readJson(["api", `repos/{owner}/{repo}/branches/${branch}`, "--hostname", host], (v) => {
    if (!isObject(v) || !isObject(v.protection)) return `expected a branch carrying a protection object (${isObject(v) ? saw(v, "protection") : "not an object"})`;
    const checks = v.protection.required_status_checks;
    if (checks === undefined) return null;
    if (!isObject(checks) || !Array.isArray(checks.contexts) || checks.contexts.some((c) => typeof c !== "string")) {
      return `protection.required_status_checks.contexts is not a list of strings (${saw(v.protection, "required_status_checks")})`;
    }
    return null;
  }).protection;
  for (const c of protection.required_status_checks?.contexts ?? []) required.add(c);
  return required;
}

// The contexts in `gh pr view --json statusCheckRollup`, `{name, done}` each —
// a check run by its name, done once completed; a commit status by its
// context, done once it is past pending — or null when the value is no rollup.
// gh prints `null` for a head nothing has reported on.
export function headContexts(rollup) {
  if (rollup === null) return [];
  if (!Array.isArray(rollup)) return null;
  const contexts = [];
  for (const c of rollup) {
    if (typeof c?.name === "string" && typeof c.status === "string") contexts.push({ name: c.name, done: c.status === "COMPLETED" });
    else if (typeof c?.context === "string" && typeof c.state === "string") {
      contexts.push({ name: c.context, done: c.state !== "PENDING" && c.state !== "EXPECTED" });
    } else return null;
  }
  return contexts;
}

// The names of the completed ones among headContexts()'s `contexts`.
export const completedNames = (contexts) => new Set(contexts.filter((c) => c.done).map((c) => c.name));
