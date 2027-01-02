---
name: refactor
description: Use in a project with roles and work items (the `aw` command, agent-workflow) when the user wants the refactor agent switched on or off, or run weekly, monthly or only on request ("Switch the refactor agent on", "run it every week", "stop it", in any language), when they want code made simpler without a change in what it does, or when a scheduled refactoring starts.
---

# Refactoring

The refactor role makes code simpler and changes nothing it does. It is off until the user asks for it. No approved item stands behind its work, so each result is a pull request of its own, never part of a feature, and the user merges it.

## On, off and how often

| The user says | You run |
|---|---|
| "Switch the refactor agent on" | `aw config set agents.refactor.enabled true` |
| "Run it every week" | `aw config set agents.refactor.enabled true agents.refactor.mode scheduled agents.refactor.schedule weekly` |
| "Run it every month" | `aw config set agents.refactor.enabled true agents.refactor.mode scheduled agents.refactor.schedule monthly` |
| "Run it only when I ask" | `aw config set agents.refactor.mode manual` |
| "Stop the refactor agent" | `aw config set agents.refactor.enabled false` |

- "Switch it on" alone sets no schedule. Say that the role now works when it is asked to, and that it could also run weekly or monthly.
- The change counts in this session only. A scheduled run reads the settings on the default branch. So after a change that touches a schedule run `aw config publish` as well and tell the user that it counts once they have merged that pull request.
- For a schedule, make the scheduled task below.
- A scheduled run is a session of Claude Code in the cloud, and nobody is there to log in to Codex or GitHub Copilot. So before you set up a schedule ask the user whether the role may run with Claude instead, and with which model. For example: `aw config set agents.refactor.provider anthropic agents.refactor.model claude-opus-5-6`. Never change it without their answer.
- When the user stops it or wants it only on request, pause that task at once and do not wait for the merge. It keeps its history. Delete it only when they say so.

## The scheduled task

It runs in the cloud on the user's claude.ai account and uses their subscription. Their computer may be off. There is one for each repository: look whether it exists and change that one instead of making another.

- Name: `agent-workflow refactor: OWNER/REPO`
- Repository: only this one. No connectors.
- Time: once a week or once a month at night in the user's time zone and not on the hour, such as Monday 04:17 or the first day of the month at 04:17.
- A new session for every run, with this prompt:

> Scheduled refactoring for OWNER/REPO. Follow the section "A scheduled run" of the skill agent-workflow:refactor. If this skill or the `aw` command is missing, change nothing and write why.

In a cloud session a tool makes it (`create_trigger`), on the computer `/schedule`. If this session has neither, give the user these values for https://claude.ai/code/routines.

Then the user opens the page of the task once, and without that no run can do its work:

- The tool in a cloud session makes the task without a repository. The user adds it there.
- A role starts only in a session that has the model and the effort the settings name for the orchestrator in the cloud. Unless the project says otherwise that is `claude-opus-5-6` with `max`; `aw config` in a cloud session shows it. The user picks both there. If that effort is not offered, `agents.orchestrator.effort` in the `cloud` section of `.agentic/config.json` can name another one. That is the user's decision.

Give them the link, and say when it runs next and that they can stop it on that page themselves.

## One refactoring

1. `aw refactor` shows whether the role is on and whether its last pull request is still open. While one is open, no other is started beside it.
2. `aw refactor start` opens the branch, or goes back to the one where a refactoring was broken off. If this session may only push to a certain branch, add its name.
3. Start the refactor role. Say what the user wants to have simpler, or that it should look over the whole project and choose. Name the earlier ones too, so that it does not offer again what the user closed without merging: `gh api "repos/OWNER/REPO/pulls?state=closed&per_page=100"`, the titles that start with `refactor:`.
4. If it found nothing worth a change, tell the user why and stop. Otherwise `aw refactor pr <title>` with a description on standard input under the seven headings of every pull request. "Requirements" says that behaviour stays as it is and how that was checked.
5. `aw refactor wait` as a background command with a `timeout` of 7200000. Findings and failed checks go back to the role: `aw refactor start`, the role, `aw refactor pr`.
6. Give the user the link, what became simpler and how it was checked. They merge it or close it.

What else the role found is a list for the user and nothing you start by yourself. A bug is an item: `aw new fix <title>`. A newer version of a dependency is one too, with a test that everything still works with it.

## A scheduled run

Nobody is there to answer, and the prompt of the task approves nothing.

1. `aw refactor start --scheduled`. If it refuses, change nothing, write down the reason and end. It refuses when the role is off, when the settings know of no schedule, and while the last pull request waits for the user or for GitHub.
2. Go on with step 3 above. If something needs the user, such as another model or effort than the settings name, stop and write down what they have to do.
3. End with a few lines in Turkish: the link, what became simpler and how it was checked, or why nothing was done.
