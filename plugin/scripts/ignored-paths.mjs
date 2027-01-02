#!/usr/bin/env node
// The command-line door to evict-tree.mjs's ignoredPaths(), so the review's
// snapshot block can save the listing to a file and restates no git flag.
//
// ignored-paths.mjs <tree>
//
// Prints one JSON line: `{"paths":[…]}`, or `{"error":…}` for a tree whose
// ignored paths cannot be listed — never an empty list in its place. A tree
// with no .git of its own, or with one git does not resolve to that tree, is one
// of those: git would answer for an enclosing repository.
//
// Exit 0: the paths. Exit 1: the error. Exit 2: usage.

import { isFlagLike, makeDie, writeAll } from "./arg.mjs";
import { ignoredPaths, treeVerdict } from "./evict-tree.mjs";
import { isCLI } from "./is-cli.mjs";

function main() {
  const [tree, ...rest] = process.argv.slice(2);
  if (isFlagLike(tree) || rest.length) makeDie("ignored-paths")(`takes one tree, got: ${process.argv.slice(2).join(" ") || "nothing"}`);
  let listing;
  try {
    const verdict = treeVerdict(tree);
    if (!verdict.tree) throw new Error(`${tree}: ${verdict.skip ?? "it holds no .git of its own"}`);
    listing = { paths: ignoredPaths(tree) };
  } catch (e) {
    listing = { error: e.message };
    process.exitCode = 1;
  }
  writeAll(1, `${JSON.stringify(listing)}\n`);
}

if (isCLI(import.meta.url)) main();
