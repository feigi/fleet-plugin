# Landing a change on main

Label names in this file are roles; the Label map gives the string to type; a member never derives the map.

Evidence for the rules SKILL.md states in the `ready-to-merge` wake, keyed by the rule each justifies.

## You own the merge watcher, not the bot

A dying member takes a watcher down with it
and the queue stops silently.

## A required status the head never reported

The `fleet-event.mjs merge-bot-report` call parks a PR refused
`required-status-missing:<context>`. Tell the maintainer once per park, in the
turn that call writes the `parked=` token and never on a later tick:

- the PR and the missing context (`missingContexts` in
  `<scratch>/pr<pr>/merge-bot-<n>/ci.json` lists every one);
- any run on that head that ended `startup_failure`
  (`gh run list --commit <head> --status startup_failure --json workflowName,databaseId,url`);
- what `gh api repos/{owner}/{repo}/actions/policies` returned, or that it could
  not be read;
- that nothing was re-triggered or bypassed.

**One known cause** is an Actions policy that blocks the event the workflow runs
on: the run ends `startup_failure` with no jobs and no check run, so the
required context never exists on the head, and the run's page shows a startup
error the API does not return. Fixing the cause gives no existing head a status;
a new PR event does.

**Re-trigger only on the maintainer's word** that the cause is fixed:
`fleet-event.mjs retrigger <pr>`, once for each parked PR. It closes and reopens
the PR and says whether the context appeared. A context still missing leaves the
PR parked: tell the maintainer, and do not run it again without a new word from
them. Never `--admin` and never `--auto`.
