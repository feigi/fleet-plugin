#!/usr/bin/env node
// The run's `.fleet/` directory for the working directory's repository, printed
// as an absolute path: fleet-dir.mjs's `fleetFile(null)` for a caller that is
// not JavaScript. instruments.sh is that caller — its baseline lives in the
// directory every other reader of the run's files resolves, never in the work
// tree's own top level, where a submodule's `.fleet/` is not.
//
// fleet-dir-path.mjs
//
// Exit 0: the path on stdout, nothing else; nothing is created. Exit 2: usage,
// or no workspace to answer for — the reason on stderr.

import { makeDie } from "./arg.mjs";
import { FleetDirUnresolvable, fleetFile } from "./fleet-dir.mjs";
import { isCLI } from "./is-cli.mjs";

const NAME = "fleet-dir-path";

function main() {
  const die = makeDie(NAME);
  if (process.argv.length > 2) die(`takes no arguments, got: ${process.argv.slice(2).join(" ")}`);
  let dir;
  try {
    dir = fleetFile(null);
  } catch (e) {
    if (!(e instanceof FleetDirUnresolvable)) throw e;
    die(e.message);
  }
  process.stdout.write(`${dir}\n`);
}

if (isCLI(import.meta.url)) main();
