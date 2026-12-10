// Shared CLI-boundary helpers for the fleet scripts: die(), arg(), numArg(),
// has(), sweep(), stray(), the three refusal rules
// isFlagLike()/hasEqualsForm()/isDigits(), and writeAll() — the short-write
// and EAGAIN retry loop every script's own stdout/stderr write routes
// through.
// These helpers were five drifting copies of arg(), three of has(), seven of die() in
// two incompatible shapes — one paste behind on any guard fix. One copy now;
// a fix to the contract lands here once and reaches every caller that routes
// through the helper it fixes.
//
// For die() that is every script that has one: `grep -ln '^function die(' \
// scripts/*.mjs` reports none, so no script carries a private
// module-scope die() any more. The `^` is the whole command: unanchored, it
// matches this very comment and makeDie()'s own indented `return function
// die(msg)`, so it reported arg.mjs — a settling command that answers with
// the file asserting it settles nothing. For the guards it is not, and the gap
// is where this file's own defect used to live: a script that hand-rolls its
// argv reader cannot call arg()/has() at all, because those refuse under a
// GENERATED message ("--<name> needs a value") and such a reader exists
// precisely to refuse under its own ("--file needs a path"). ledger.mjs
// splices --file/--require-file out of argv itself and
// member-outcomes.mjs reads its own --file, so both were out of arg()'s
// reach — and both answered that by copying the expression, which is a
// requirement recorded where nothing executes it.
//
// That gap is closed: the rules are stated once, as isFlagLike() and
// hasEqualsForm() below, and BOTH readers import and call them while keeping
// their own wording. No script now restates one of these rules as a value
// guard instead of calling it. That is executed, not documented —
// a test reds when a copy is re-inlined, including one
// re-inlined behaviour-identically, which no behavioural test can see. Read
// the current division with `grep -n 'from "./arg.mjs"'
// scripts/*.mjs | grep -v test` rather than trusting a list
// here to have aged well.
//
// The scripts that hold a flag refusal of their OWN are the second edit sites
// for this contract: change a rule here and each of them needs the same change
// made again at its own site. Holding that refusal is what makes a script one
// — not whether arg()'s refusals reach it. Being out of arg()'s reach is one
// way to end up holding one; running a second parser alongside arg() is
// another, and each way has a script that qualifies only under it.
//
// Which scripts those are is readable off the `from "./arg.mjs"` grep this
// header already recommends, provided you read the imported SYMBOL list and
// not the filenames: a row binding defineFlags has delegated the unknown-flag
// refusal, so `grep -n '^import .*makeDie.* from "./arg.mjs"'
// scripts/*.mjs | grep -v test | grep -v defineFlags` leaves the
// rows that hold their own. Anchoring on `^import` is load-bearing for the
// same reason it is on the die() grep: unanchored, this very comment matches
// itself. Requiring makeDie keeps the rows to scripts that refuse through a
// die() bound from here, and that is not every script importing this file.
// recipe-prove.mjs imports isDigits alone, yet it has a command line: its own
// parseArgs refuses an unknown flag by throwing its own usage refusal, so it
// holds a refusal of its own and this grep drops it. review-core.mjs binds
// no die() either and has no command line at all — it is imported by
// review-eval.mjs, and joined the `scripts/*.mjs` glob when it was renamed
// from `.js`. That is the price of the filter, named here rather than
// hidden: a test runs every importer the filter drops, and one that refuses
// its command line must be named in this header. Read the grep's output, plus
// the scripts named here, for the roster — the scripts this header names
// exemplify a way of qualifying, and were never the whole of it.
// board-common.mjs is the one row the grep returns with no command line
// behind it: it binds makeDie for board.mjs, which binds defineFlags in an
// import of its own, so the grep returns the module and not the script. A
// test runs it too, and holds it to exiting in silence.
//
// fleet-tick.mjs and fleet-heartbeat.mjs sit outside arg()/has(), and
// deliberately: each parses its flags with node:util's parseArgs, so its
// unknown-flag, missing-value and range refusals are a separate edit site on
// its own terms. They are not the only scripts outside — every script that
// binds none of makeArg, makeHas or defineFlags is — but the rest either
// hand-roll their own argv reader or take no flags at all; these two are the
// ones parsing with node:util's parseArgs. Their integer guards are no longer
// among those refusals — the digits grammar has its own predicate (isDigits()
// below) precisely because isFlagLike() cannot express it, and each script's
// int() calls that rather than hand-writing the grammar. What stays each
// script's own there is the trim() its input needs and the wording of its
// refusal, not the rule.
//
// candidates.mjs qualifies the other way, which the reach test cannot express:
// it binds makeArg/makeHas, so arg()'s refusals DO reach it — `node
// scripts/candidates.mjs --limit` refuses under the generated
// wording from here — and it parses with node:util's parseArgs as well, whose
// unknown-flag refusal is its own edit site: `node
// scripts/candidates.mjs --bogus`. Why that refusal is not
// sweep()'s is argued at refuseUnknown(), which owns the trade-off; this names the
// edit site rather than restating it.
//
// Each factory takes (or returns something bound to) the caller's own die(),
// because every script's die() speaks under its own NAME — that stays
// site-specific, nothing here hardcodes a script name.

import { writeSync } from "node:fs";

// ONE write-retry loop, not three. Resuming a short write and waiting
// out an EAGAIN are properties of the FD, not of any one caller, so die()
// below, ci-state.mjs's verdict writes and staleness.mjs's verdict() all
// route through writeAll() instead of each hand-rolling the same
// while/try/subarray. They were three independent copies held in step by a
// comment reading "mirrors emit()" and by nothing executable — which is
// exactly how one of them (ci-state.mjs's emit()) stayed the only one with no
// retry cap at all. board.mjs's fault() is the fourth site, and it stays
// outside this file deliberately — its own comment says why.
const MAX_EAGAIN_RETRIES = 200;

// Shared across every retry: Atomics.wait never writes or notifies it, so one
// instance times out exactly as a fresh one would, without allocating a
// SharedArrayBuffer on every EAGAIN.
const IDLE = new Int32Array(new SharedArrayBuffer(4));

// Writes every byte of `text` to `fd`, or reports that it could not.
//
// A single writeSync fails two ways against a pipe whose reader has left it
// full — the state an fd reaches once a stream has been initialised on it
// (console.error does that to fd 2) and enough output is queued behind it. It
// either SHORT-WRITES, returning the count it managed and throwing nothing at
// all, silently truncating with no diagnostic for a catch to see;
// or it throws EAGAIN. So this resumes from writeSync's own return value
// until the buffer is empty, and reads EAGAIN as "momentarily full", waiting
// 1ms for the reader rather than treating it as failure. The wait is what
// keeps that retry from spinning: against a reader asleep three seconds, a
// bare `continue` burned a full core for the whole stall where the 1ms wait
// burned almost none, both delivering the same bytes.
//
// The EAGAIN retry is CAPPED. Uncapped, a reader that stays open but
// never drains — not merely a slow one — spins here forever, and every caller
// is one whose whole job is to finish and report an exit code, so an
// indefinite hang trades that guarantee away. Past the cap this gives up on
// the BYTES rather than on the process.
//
// Returns true when the whole of `text` landed, false when bytes were lost —
// to a non-EAGAIN errno, or to the cap. What that costs is the caller's to
// decide, and the callers genuinely differ: die() exits 2 either way,
// staleness.mjs's verdict() downgrades to could-not-check, ci-state.mjs
// carries on to its own exit code. The one thing none of them may do is
// mistake a short write for a complete one, which is what a bare writeSync
// leaves every one of them doing.
export function writeAll(fd, text) {
  let buf = Buffer.from(text);
  let retries = 0;
  while (buf.length) {
    try {
      const written = writeSync(fd, buf);
      if (written > 0) retries = 0;
      buf = buf.subarray(written);
    } catch (e) {
      if (e.code !== "EAGAIN" || ++retries > MAX_EAGAIN_RETRIES) return false;
      Atomics.wait(IDLE, 0, 0, 1);
    }
  }
  return true;
}

// die() is writeSync, not console.error. On a pipe,
// process.stderr.write is ASYNC and process.exit() discards whatever is
// still queued — a large forwarded child stderr (gh's own) eats the refusal
// line that follows it, because the refusal is queued last and dropped
// first. writeSync goes straight to the fd instead, so it survives.
//
// The leading newline is load-bearing, not formatting: writeSync lands while
// the forwarded child stderr may still be draining through the (async)
// stream, so without it this text can land mid-line with no separator.
// Every reader of these refusals, tests included, matches them
// line-anchored; without the leading newline they silently stop matching
// under exactly the large-stderr failure writeSync exists to survive.
export function makeDie(name) {
  return function die(msg) {
    // The try covers the TEMPLATE as well as the write, and that is the whole
    // of its job: uncaught, a throwing msg — or anything escaping writeAll —
    // skips process.exit(2) and drops the process to Node's default exit 1,
    // inverting the caller's own exit-code contract. Hoisting the
    // string out to writeAll's argument list reintroduces precisely that,
    // which is why a test pin requires it to sit inside.
    // writeAll's false return is ignored on purpose, and says no more than
    // this function always promised: the message may be lost, the exit code
    // may not.
    try {
      writeAll(2, `\n${name}: ${msg}\n`);
    } catch {
      // Message (or its own construction) may be lost; the exit code below must not be.
    }
    process.exit(2);
  };
}

// A flag given with no value must never read as the flag being
// absent. Every arg()-reading call site falls back with `||`/`??`, so a
// trailing flag used to silently substitute a default — the malformed
// invocation reading as a successful one.
//
// Four spellings reach that one harm, so all four are refused: no value, an
// empty or blank value, a value that is itself a `--flag`, and the
// `--flag=value` form `indexOf` cannot see (`arg()` would otherwise report
// the flag absent and the caller would fall back exactly as if it were).
// Rejecting a `--`-prefixed value does forfeit a real capability — a value
// that legitimately starts with `--` — and staleness.mjs is a caller
// that can want one: its `--gone`/`--present` value is a string quoted out of
// a ticket, such as `--label ready-for-agent`. Refusing loudly here
// still beats silently taking the next flag as this one's value, so this
// guard itself does not bend for it. staleness.mjs instead opts a
// caller in per flag with its own end-of-options separator, `--gone --
// '<value>'`, read before arg() ever sees the value — bare, with no `--`
// immediately before it, this refusal still stands unchanged.
// The two predicates immediately below ARE those rules, exported so a
// caller that cannot route through arg()/has() consumes them instead of
// copying the expression — the header above says which callers and why.
// isDigits(), further down, is a third export on the same terms for a
// different rule; these two are the ones this paragraph is about.
//
// What travels is the RULE, never the refusal text: each caller keeps its own
// die() wording, which is the constraint that made copying look necessary in
// the first place. ledger.mjs says "--file needs a path" where arg() below
// says "--<name> needs a value", because a reader who typed --file is owed the
// flag they typed and not the grammar behind it.
//
// Plain exports, not factories, because neither takes a script NAME — one is a
// predicate over a value, the other over an argv. That is also why a
// proposed makeCli(NAME) collapse of makeDie/makeArg/makeHas cannot absorb
// them whichever way it lands: those three exist to BIND a name, and these
// have no name to bind.
export function isFlagLike(value) {
  return value === undefined || value.trim() === "" || value.startsWith("--");
}

// Prefix-matched on `--name=`, so a longer flag name sharing the prefix
// (`--filename=x` asked about `file`) is NOT caught here — that one is a name
// no script reads, which is sweep()'s to refuse in its own wording.
//
// argv is a parameter because the two kinds of caller hold different arrays:
// arg()/has() read the live process.argv, where argv[0] and argv[1] are the
// node and script paths and are scanned harmlessly; ledger.mjs holds its own
// process.argv.slice(2) and passes it.
export function hasEqualsForm(name, argv = process.argv) {
  return argv.some((a) => a.startsWith(`--${name}=`));
}

export function makeArg(die) {
  return function arg(name) {
    const i = process.argv.indexOf(`--${name}`);
    if (i === -1) {
      if (hasEqualsForm(name)) die(`--${name} needs a space-separated value, not --${name}=`);
      return null;
    }
    const value = process.argv[i + 1];
    if (isFlagLike(value)) die(`--${name} needs a value`);
    return value;
  };
}

// A value flag that may be given more than once: every occurrence's value, in
// argv order, `[]` when the flag is absent. Each occurrence is held to the
// rule arg() holds the first to, so a repeat that is bare, blank or a `--flag`
// refuses, and the `--flag=value` spelling refuses as arg() has it, never read
// as the flag being absent.
export function makeArgs(die) {
  return function args(name) {
    if (hasEqualsForm(name)) die(`--${name} needs a space-separated value, not --${name}=`);
    const values = [];
    const argv = process.argv;
    for (let i = 0; i < argv.length; i++) {
      if (argv[i] !== `--${name}`) continue;
      const value = argv[i + 1];
      if (isFlagLike(value)) die(`--${name} needs a value`);
      values.push(value);
      i++;
    }
    return values;
  };
}

// A boolean flag written --name=value must refuse, not read as
// absent — same fail-open class as arg()'s `=` guard above, but
// boolean-specific wording: there is no value to take, so "needs a
// space-separated value" would lie.
export function makeHas(die) {
  return function has(name) {
    if (hasEqualsForm(name)) die(`--${name} is a boolean flag, not --${name}=`);
    return process.argv.includes(`--${name}`);
  };
}

// The digits rule, stated once. A non-numeric `--pr` was first closed in
// ci-state.mjs alone, and the identical shape stayed live in its siblings.
// Measured on the pre-fix tree against a stub `gh` that ANSWERS, the way a
// real one does for a branch ref: `diff-stats.mjs --pr abc` reached
// `gh pr view abc` and printed `{"pr":null,…}` at exit 0. The payload's only
// identifying field was built with `Number()`, and `JSON.stringify(NaN)` is
// `null` — a report that cannot be attributed to the PR it answered for, at
// the exit code the fleet gates on. `gh pr view` resolves a non-numeric ref as
// a BRANCH, so the answer underneath was genuine and about a different PR.
//
// The class is NOT bounded by the `arg("pr")` spelling — a script may take its
// PR under any flag name — so it is enumerated by SHAPE: an argument checked
// for truthiness alone, then handed to `gh` as a ref AND to `Number()` in a
// payload field. Every member routes through numArg() below. A sweep for the
// flag NAME misses a member that spells its flag otherwise.
//
// Stated here rather than a third time at the call sites, because the
// invariant had no single expression: ci-state.mjs spelled it `/^[0-9]+$/`
// while fleet-tick.mjs's int() spells it `/^\d+$/` over a parseArgs value,
// each with its own wording. This shared module exists, over an earlier "no
// shared module" ruling, to stop exactly this drift, and a fourth spelling IS
// the drift.

// `+`, so the empty string is not a number. arg() already refuses that value
// through isFlagLike, but this predicate's other consumers do not read argv
// through arg(): fleet-tick.mjs's int() reads parseArgs values, where
// `Number("")` is 0 and `Number.isInteger(0)` is true, so `--pool ""` — the
// shape an unset shell variable produces — would read as a genuine, empty
// pool.
//
// Digits, not a `Number()` coercion, and the difference is the whole guard:
// `Number` accepts `1e3`, ` 42 `, `0x2a` and `Infinity`, and each of those
// reaches `gh` as a ref that is not the PR the caller meant. It forfeits the
// branch and URL spellings `gh pr view` itself takes — the same trade the
// `--`-prefixed value rule above makes — and nothing in this repo passes one:
// board-gather.mjs's runCiState() sends `String(pr)` off a numeric record, and every
// documented invocation is `--pr <N>`.
//
// RegExp.test coerces, which is load-bearing in both directions. It is what
// lets review-core.mjs ask this about a workflow argument that arrives as the
// number 42 rather than the string "42"; it is also why this can never be an
// ABSENCE check, since `null` coerces to the string "null" and answers false.
// Every caller reads absence first, on its own terms.
//
// Leading zeros are accepted: `Number("007")` is 7 and `gh pr view 007`
// resolves PR 7, so there is nothing ambiguous to refuse. The shell half of
// this same invariant (claim-ticket.sh, inflight.sh, release-ticket.sh,
// drop-merged-label.sh) carries an extra `0?*` clause that refuses them, and
// this rule deliberately does not adopt it — tightening here would refuse a
// `--pr 007` that the already-shipped guard accepts, which is a behaviour change
// dressed as a de-duplication.
//
// A plain export rather than a factory, for the reason isFlagLike and
// hasEqualsForm are: it is a question about a value and binds no script name.
export function isDigits(value) {
  return /^[0-9]+$/.test(value);
}

// The bound, in ms, a script kills each of its `gh` spawns at:
// `defaultSeconds`, unless `override` — the script's own environment variable,
// in seconds — is a positive whole number below it. It can only ever SHORTEN
// the bound (ledger.mjs's LEDGER_GIT_TIMEOUT rule), so no environment can
// stretch a stalled `gh` past the default; anything else leaves the default
// standing, in silence. The override is for a test that has to see the
// timeout fire without waiting the default out.
export function ghBudget(defaultSeconds, override) {
  const seconds = isDigits(String(override)) ? Number(override) : 0;
  return (seconds > 0 && seconds < defaultSeconds ? seconds : defaultSeconds) * 1000;
}

// numArg() is built ON arg(), not beside it, so the digits test runs AFTER arg()'s own
// value guards: `--pr` given trailing still reports "--pr needs a value" and
// `--pr=5` still reports the `=` form. Where both would refuse, the more
// specific wording wins — the same ordering rule sweep() states below.
//
// Absent returns null and is never refused here. That half does not decompose:
// a usage line that names several flags at once has no per-flag wording to
// give an absent one. So only the MALFORMED refusal travels, and it is
// flag-named because every caller means one thing by it, while
// each caller keeps its own absent refusal above its own usage text — the
// header's "what travels is the RULE, never the refusal text", applied to a
// product whose two refusals genuinely differ in that respect.
//
// This also discharges the original ci-state.mjs guard's placement rule
// structurally instead of positionally. That guard had to sit BELOW
// ci-state.mjs's usage die because
// RegExp.test coerces `null` to "null": hoisted above it, an omitted `--pr`
// was answered with a complaint about a number and the usage line never
// printed. numArg() only ever tests a value it actually read, so the refusal
// is free to land at the read and no call site has to remember an order.
//
// Returns a NUMBER, which is what deletes the defect rather than guarding
// upstream of it: the payload sites each built `pr: Number(pr)`, and that
// expression is where `NaN` became `null`. Converted here, it cannot be
// reached with anything but digits and no call site restates it. Callers test
// absence as `=== null`, never `!pr` — `--pr 0` is a value the caller GAVE,
// and answering it with a usage line claiming `--pr` is required would be a
// lie, where `gh` answers it truthfully as no such PR.
function readNum(die, arg, name) {
  const raw = arg(name);
  if (raw === null) return null;
  if (!isDigits(raw)) die(`--${name} needs a number, got ${raw}`);
  return Number(raw);
}

// The guards above all answer "was this flag given well?", and none of
// them can answer "was a flag given that nothing reads?". A MISSPELLED name is
// simply never looked for, so `ci-state.mjs --pr 5 --basee main` computed a
// real verdict against the DEFAULT base and exited 0/1 with no refusal — the
// same fail-open harm as a valueless flag reading as absent, reached from the
// other side: not an absent value, an unread flag. It bites hardest where the
// caller is markdown re-read by a model each run (ci-state.mjs,
// candidates.mjs), and one landing is already on record: a doc naming
// `--label` where the flag is `--require-label`.
//
// Only `--`-prefixed tokens are its business. Everything else is positional and
// is not — board.mjs's `build`/`serve` subcommands, and every valued flag's
// value. A value can never legitimately BE a `--` token either, because arg()
// above refuses `--base --other` outright, so there is nothing to skip over and
// no need to know here which names take a value.
//
// That leftover class — a bare or single-dash token nothing reads,
// `ci-state.mjs --pr 42 basee main` or `-basee` — is not this function's fix,
// and stays out of scope here for the same reason board.mjs's subcommands are:
// this sweep still refuses ONLY a `--`-prefixed token, unchanged.
// refuseStrays() below covers it instead, because unlike this sweep it DOES
// need to know which names take a value, to skip over one instead of refusing
// it.
//
// The `=` form is looked up by NAME alone: `--base=main` stays arg()/has()'s to
// refuse in their own wording, while `--basee=main` is caught here. The token
// is then echoed verbatim rather than the parsed name, so the refusal quotes
// what the caller actually typed.
//
// Callers put the call BELOW their own value guards, the way candidates.mjs
// places its parseArgs, so where both would refuse the more specific wording
// wins — `diff-stats.mjs --pr --json` still reports "--pr needs a value" and
// not the stray behind it. Nothing above those guards runs a query, so it is
// still a refusal before gh.
//
// One deliberate exception: board.mjs sweeps ABOVE its `cmd`, for the reason
// its own comment gives — so `board.mjs --prot 9000` names the stray rather
// than printing the usage line for a missing subcommand. The cost is that
// `build --ledger --bogus` gets this generic wording instead of "--ledger
// needs a value"; both exit 2, both name a real error, both refuse before gh.
//
// candidates.mjs deliberately does NOT route through this. It accepts no
// positionals, so its parseArgs additionally refuses a bare
// `candidates.mjs ready-for-agent` — which this cannot, board.mjs's
// subcommands being exactly that shape. Strictly stronger there; leave it.
//
// ledger.mjs is left out for the opposite reason: its `check`, `filed`, `row`
// and `ruled` all take a FREE-TEXT tail, where a `--` token is legitimately
// DATA — `check
// "--require-file silently absent when value missing"` works today and is the
// shape of issue titles in this repo — so this sweep would refuse working
// invocations, which is worse than the bug. ledger.mjs NARROWED that gap
// without routing through this sweep, rather than closing it, and later
// narrowed it again: ledger.mjs's own refuseStrayInCheckTail() is read on
// `check`'s tail ALONE, and refuses a `--`-prefixed token there only when it
// shares that tail with something else — the shape an unquoted stray flag
// makes, never the shape a one-argument subject makes — so a subject that
// legitimately opens with `--`, given as that one argument, is accepted and
// emitted in the payload's `subject` field unchanged. Unchanged there, not
// everywhere: `check` normalises and reorders the subject before it becomes a
// tracker query, so `the --basee flag is unread` is queried as `unread basee
// flag`.
//
// refuseStrayInCheckTail() was widened again, past `--`-prefixed tokens: it
// also refuses a bare ONE-dash spelling of ledger.mjs's own flag names
// (`-require-file` for `--require-file`), matched by name rather than
// prefix, still only when the tail carries something besides it. ledger.mjs
// states that reasoning and its narrowed scope once, on
// refuseStrayInCheckTail() itself; not restated here.
//
// `check` alone, on a documented-convention test that ledger.mjs states once
// on refuseStrayInCheckTail() itself, with the docs and the measurement behind
// it — not restated here, and not restated at its call site either.
// What guards the other three instead is ledger.mjs's refuseStrayInId(), a
// bare prefix test on the id slot ahead of the tail, where a `--` token is
// never data.
//
// It is the LENGTH gate that spares the legitimate case, not the prefix test
// — refuseStrayInId()'s id-slot prefix test is now `startsWith("-")`,
// no longer the same one this sweep uses (`startsWith("--")`). The id slot
// can take the stricter single-dash test because no free text ever lives
// there — a legitimate id is bare digits, optionally `#`-prefixed. This
// sweep can't: it scans invocations whose free-text positionals can
// legitimately open with a single dash, the same reason `check`'s tail
// above can't either. A prefix test with no length gate was measured
// refusing the legitimate subject.
//
// That narrowing does not make this file's cost disappear; it buys a smaller version of
// the same cost. An unquoted subject carrying a `--` word is a working
// invocation ledger.mjs's `check` now refuses too: `check the --basee flag is
// unread` answered at exit 0 before that narrowing and exits 2 after it. The residual
// that stays open and owned is a lone stray with no subject beside it, still
// taken as the subject, which ledger.mjs's own comment prices.
function refuseUnknown(die, known) {
  for (const a of process.argv.slice(2)) {
    if (a.startsWith("--") && !known.includes(a.slice(2).split("=")[0])) {
      die(`unknown flag ${a} — accepted: ${known.map((k) => `--${k}`).join(", ")}`);
    }
  }
}

// sweep() above only ever refuses a `--`-prefixed token — deliberately,
// per its own comment, because staying ignorant of which names take a value
// is what keeps it from having to refuse board.mjs's `build`/`serve` or any
// flag's own value. That leaves the OTHER half of "was a flag given that
// nothing reads?" open: a bare word or a single dash, which sweep's
// `startsWith("--")` check was never going to catch — `ci-state.mjs --pr 42
// basee main` runs the compare against the DEFAULT base and reports a real,
// wrong verdict at exit 0/1, the same fail-open harm sweep() closes, reached
// from the positional side rather than the misspelled-flag side. `-basee` is the
// likelier typo of the two, since the caller plainly meant a flag.
//
// Widening sweep's own bound past `--` cannot fix this — the sweep is ruled
// never to refuse tokens outside that bound, and
// board.mjs's subcommands are exactly the shape a widened sweep would catch
// by mistake. Nor can `startsWith("-")`: it refuses a legitimate negative
// value such as `--spend-since -1`, which arg() accepts today. The only way
// to tell a stray from a value is to know, by NAME, which flags take one —
// so unlike every guard above, this one takes that set from the script's flag
// table (defineFlags() below) instead of discovering it from argv.
//
// `positionals` is the script's own declared grammar for the one slot ahead
// of its flags — board.mjs's `build`/`serve`; every other caller passes
// none. Only the FIRST non-flag token can fill that slot; a second one, or
// any positional at all on a script that declares none, is refused by name.
//
// Every `--`-prefixed token here is assumed to have already survived sweep()
// — callers run this after it, same ordering — so a name whose declared kind
// is not "value" is a known boolean flag and consumes nothing, and a name
// declared "value" takes the next token as its value unconditionally,
// whatever that token looks like (that unconditional skip is what lets
// `--spend-since -1` through instead of reading `-1` as a stray positional).
// An `=`-joined form (`--pr=5`) is never treated as carrying a value to skip
// over: has()/arg() already refuse that form, by name, for every flag
// declared "value", wherever the script reads it — before or after this
// call.
function refuseStrays(die, flags, positionals) {
  const argv = process.argv.slice(2);
  let usedPositional = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("--")) {
      if (!a.includes("=") && flags[a.slice(2)] === "value") i++;
      continue;
    }
    if (!usedPositional && positionals.includes(a)) {
      usedPositional = true;
      continue;
    }
    die(`unexpected argument '${a}'`);
  }
}

// ONE declaration of a script's flags, and every reader bound to it.
// `flags` maps each name to "value" or "bool"; `positionals` is the grammar
// refuseStrays() above accepts ahead of the flags (board.mjs's
// `build`/`serve`). One key per flag, so a name cannot be declared both ways.
//
// The invariant this carries used to be prose at each call site: the set of
// flags stray() skips a value for had to name exactly, and only, the flags
// the script reads with arg(). A name wrongly present buys the token after
// it an unconditional skip, so the very stray the guard exists to catch
// becomes invisible; a name wrongly absent turns a legitimate value into a
// refused stray. Five scripts typed that list twice, once for sweep() and
// once for stray(), and nothing checked either copy against which reader the
// script actually called. A bare table would only have moved that risk — a
// boolean marked "value" is the same typo in new syntax — so the table and
// the reads are bound instead: sweep() and stray() both read this same
// `flags` object rather than a copy each, so the two halves cannot drift
// from each other the way the two lists did; sweep() accepts every declared
// name, stray() skips after the "value" ones, and a read of the wrong KIND
// refuses the first time it runs. arg()/numArg() accept only a "value" name
// and has() only a "bool" one, so a presence test on a value flag is refused
// too: test arg()'s result against null instead.
//
// A declared kind that is itself neither "value" nor "bool" — a typo in the
// table, not a caller's mistake — is the one drift the read-time guards
// above cannot catch on their own: a name never read on a given run would
// carry a bad kind through unnoticed. Refused here, at construction, instead
// of only at whichever read happens to reach it.
//
// That refusal goes through die() at exit 2, never a thrown Error: exit 1 is
// a verdict in ci-state.mjs (not green), merge-gate.mjs (blocked) and
// tier-roles.mjs (check failed), which is the inversion makeDie() exists to
// prevent. It is worded `bug:` because only the script's own
// source can reach it — no command line can make a correct table disagree
// with a correct read.
//
// Construction runs nothing but the kind check above and the table copy
// below. sweep() and stray() stay explicit calls the script places, below its
// own per-flag guards, so the more specific wording still wins where both
// would refuse (diff-stats.mjs's `--pr --json`, tier-check.mjs's roster
// flags). And every reader looks at process.argv when CALLED, never at a copy
// taken here: staleness.mjs splices its `--gone -- <needle>` triple out of
// process.argv before its sweep()/stray() run, and a snapshot would refuse
// the needle.
//
// The TABLE, by contrast, is copied once here, before anything derives from
// it: sweep() takes its names at construction while the other readers
// look a name up per call, so a caller mutating its own `flags` object
// afterwards would leave arg() accepting a name sweep() refuses. With the
// copy, no reader sees a later mutation, and no kind the construction check
// never saw can reach a reader. A copy, not Object.freeze(): the caller's
// object stays its own, unchanged — the line gitEnv() in git-env.mjs holds
// for its caller's `base` too.
//
// `flags` not being a plain object at all — `null`, or absent
// because a caller typed `{ flag: {...} }` instead of `{ flags: {...} }` and
// this destructures it to `undefined` — used to throw a TypeError straight
// out of `Object.keys(undefined)`, before the copy below was introduced.
// `{ ...undefined }` and `{ ...null }` both spread to `{}` without
// complaint, so the copy would otherwise turn a loud construction-time crash
// into a silently empty flag table whose every read fails later, elsewhere,
// with no mention of the missing table. Checked here, before the copy, for
// the same reason the kind loop below runs at construction rather than at
// whichever read first notices: a table this broken is the script's own
// mistake, not its caller's.
export function defineFlags(die, { flags: table, positionals = [] }) {
  if (table === null || typeof table !== "object") {
    die(`bug: defineFlags() needs a flags table, got ${table === null ? "null" : typeof table}`);
  }
  const flags = { ...table };
  const names = Object.keys(flags);
  for (const name of names) {
    if (flags[name] !== "value" && flags[name] !== "bool") {
      die(`bug: --${name} declared ${flags[name]}, not "value" or "bool"`);
    }
  }
  const rawArg = makeArg(die);
  const rawArgs = makeArgs(die);
  const rawHas = makeHas(die);
  const expect = (name, kind) => {
    const declared = Object.hasOwn(flags, name) ? flags[name] : undefined;
    if (declared === kind) return;
    die(`bug: --${name} read as ${kind} but ${declared === undefined ? "not declared" : `declared ${declared}`}`);
  };
  return {
    arg(name) {
      expect(name, "value");
      return rawArg(name);
    },
    args(name) {
      expect(name, "value");
      return rawArgs(name);
    },
    numArg(name) {
      expect(name, "value");
      return readNum(die, rawArg, name);
    },
    has(name) {
      expect(name, "bool");
      return rawHas(name);
    },
    sweep() {
      refuseUnknown(die, names);
    },
    stray() {
      refuseStrays(die, flags, positionals);
    },
  };
}
