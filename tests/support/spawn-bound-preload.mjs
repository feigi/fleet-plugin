// A `node --import` preload for recipe-check.mjs's suite: it records the
// `timeout` each of the script's `spawnSync` calls carries, and can scale those
// timeouts down so a test sees a bound fire, or hold, without waiting the real
// 30 s / 120 s out.
//
//   SPAWN_BOUND_LOG    file each call is appended to, one JSON line,
//                      `{ kind, timeout, applied }`: `kind` is "derive" for the
//                      derive-testcmd.sh spawn, otherwise the command name; the
//                      `timeout` is the one the script asked for, before scaling;
//                      `applied` is the one the real spawn received, after it.
//   SPAWN_BOUND_SCALE  divides every timeout the real spawn gets (default 1).
//   SPAWN_BOUND_DERIVE a script run in place of derive-testcmd.sh, handed the
//                      same arguments.
//
// Deliberately not a `.test.mjs`, so `node --test` never loads it as a suite.

import childProcess from "node:child_process";
import { appendFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";

const real = childProcess.spawnSync;

childProcess.spawnSync = function spawnSync(command, args, options) {
  const derive = command === "sh" && /derive-testcmd\.sh$/.test(args?.[0] ?? "");
  const scale = Number(process.env.SPAWN_BOUND_SCALE ?? 1);
  const scaled = { ...options, timeout: options?.timeout / scale };
  appendFileSync(
    process.env.SPAWN_BOUND_LOG,
    `${JSON.stringify({ kind: derive ? "derive" : command, timeout: options?.timeout, applied: scaled.timeout })}\n`,
  );
  const swapped = derive && process.env.SPAWN_BOUND_DERIVE ? [process.env.SPAWN_BOUND_DERIVE, ...args.slice(1)] : args;
  return real.call(this, command, swapped, scaled);
};
syncBuiltinESMExports();
