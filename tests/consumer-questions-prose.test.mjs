// The one shared text for the Label map and CI selector questions, and the
// `/fleet-ctl:setup` command that reads it beside the three flows. Content pins
// on shipped prose, each sliced to the section it speaks about.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { Pin } from "./support/prose-pin.mjs";

const PLUGIN = join(import.meta.dirname, "..", "plugin");
const QUESTIONS = Pin.file(join(PLUGIN, "skills", "run-team", "references", "consumer-questions.md"));
const SETUP = Pin.file(join(PLUGIN, "commands", "fleet-ctl:setup.md"));
const PATH_IN_PROSE = "~/.omp/plugins/node_modules/@feigi/fleet-ctl/skills/run-team/references/consumer-questions.md";

const section = (heading) => QUESTIONS.section(heading, `consumer-questions.md ${heading}`).text;

test("the Label map question gives every reason an entry can carry, and the reply it takes", () => {
  const s = section("## The Label map question");
  assert.match(s, Pin.phrase("Put it to the maintainer as one question listing each uncertain role, its suggestion, why, and the alternatives"));
  for (const why of [
    "- `origin` `table`, `exists` false — `declared in <tableFile> but not in the tracker`",
    "- `origin` `table`, `exists` true — `declared more than once in <tableFile> with different labels; the first is the suggestion`",
    "`near match in the tracker`",
    "`the default and a near match are both in the tracker`",
    "`nothing found — the default, to be created`",
    "`was <was> when cached; gone from the tracker (renamed or deleted?) — name the label to use`",
    "`was <was> when cached, now gone from the tracker; `",
    "`your earlier answer <string> is now <role>'s in <tableFile>; `",
    "`your earlier answer <string> is now <role>'s label (its default); `",
  ]) assert.match(s, Pin.phrase(why));
  assert.match(s, Pin.phrase("reply `defaults` to accept every suggestion, or name `<role>=<label>` for any you want otherwise — a role with no suggestion must be named; labels that do not exist are created on your confirmation."));
  assert.match(s, Pin.phrase("It is the payload's string, read from the echoed payload, never a path you spell yourself."));
});

test("writing the Label map says how to keep the answer and does not ask again for a live run", () => {
  const s = section("## Writing the Label map");
  assert.match(s, Pin.phrase("`~/.omp/plugins/node_modules/@feigi/fleet-ctl/scripts/fleet-run label-map.mjs set --create` with the reply: `--accept-suggestions` for `defaults`, and each `<role>=<label>` the maintainer named."));
  assert.match(s, Pin.phrase("add or edit the role's row in the file the payload's `tableFile` names, the role in the first cell and the string in the second. The plugin never writes that table, so neither do you."));
  assert.match(s, Pin.phrase("Exit 4 is no refused answer but **A live run**, below."));
  assert.match(s, Pin.phrase("Exit 2 of `set` is no question"));
  assert.match(section("## Writing the CI selector"), Pin.phrase("Exit 4 is no refused answer but **A live run**, below."));
});

test("a live run's confirmation is the maintainer's alone", () => {
  const s = section("## A live run");
  assert.match(s, Pin.phrase("Only once they have said it is, run the same `set` call again with `--run-over`; otherwise write nothing"));
  assert.match(s, Pin.phrase("Never pass `--run-over` on your own judgement."));
});

// The question's own wording appears in one shipped file: a flow that words it
// again drifts from the others.
test("the question wording lives in one shipped file, and each flow names that file", () => {
  const shipped = readdirSync(PLUGIN, { recursive: true }).filter((f) => f.endsWith(".md"));
  assert.ok(shipped.length > 20, "the sweep found no shipped markdown");
  for (const wording of [/reply\s+`defaults`\s+to\s+accept/, /reply\s+with\s+the\s+paths\s+that\s+gate/]) {
    const holders = shipped.filter((f) => wording.test(readFileSync(join(PLUGIN, f), "utf8")));
    assert.deepEqual(holders, [join("skills", "run-team", "references", "consumer-questions.md")], `${wording}`);
  }
  for (const flow of [
    join("skills", "run-team", "references", "phase-0.md"),
    join("skills", "next-ticket", "SKILL.md"),
    join("commands", "review-and-fix.md"),
    join("commands", "fleet-ctl:setup.md"),
  ]) assert.ok(readFileSync(join(PLUGIN, flow), "utf8").includes(PATH_IN_PROSE), `${flow} does not name the shared file`);
});

test("setup refuses an unknown step, and asks both questions in one message while the Recipe derives", () => {
  assert.match(SETUP.text, Pin.phrase("Anything else is refused: name the three steps and run nothing."));
  const plain = SETUP.section("## A plain call", "setup, a plain call").text;
  assert.match(plain, Pin.phrase("dispatch the deriver. Do not wait for it: go on at once."));
  assert.match(plain, Pin.phrase("Put the questions the two returned to the maintainer **in one message**"));
  assert.match(plain, Pin.phrase("Both certain → ask nothing."));
  assert.match(plain, Pin.phrase("A step that fails never stops the others"));
});

// A role the call leaves out falls back to its triage-table row, so reopening
// the map passes all of them; and `--create` would recreate a vanished label.
test("setup labels passes every role as a pair, creating nothing unconfirmed", () => {
  const s = SETUP.section("## `labels`", "setup labels").text;
  assert.match(s, Pin.phrase("with **every role as a pair**"));
  assert.match(s, Pin.phrase("a named role with its new string, every other with the string `show` printed"));
  assert.match(s, Pin.phrase("Pass no `--create` at first."));
  assert.match(s, Pin.phrase("`none` → write nothing."));
});

test("setup ci-workflows asks for a current selection too, and says when there is nothing to choose", () => {
  const s = SETUP.section("## `ci-workflows`", "setup ci-workflows").text;
  assert.match(s, Pin.phrase("`~/.omp/plugins/node_modules/@feigi/fleet-ctl/scripts/fleet-run ci-workflows.mjs ensure --ask`"));
  assert.match(s, Pin.phrase("Exit 0 → there is nothing to choose"));
});
