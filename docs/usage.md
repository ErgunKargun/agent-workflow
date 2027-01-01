---
title: Usage
description: What you can say, which way a work item goes and what each command does.
---

Open a session in the project and write what you want. You need to know no command; the orchestrator runs the `aw` commands below. You can run them yourself as well.

## What you can say

What counts is the meaning. Say it in your own words and in your language.

| You say | What happens | Command |
|---|---|---|
| "How far is the work?" | The open items, their stages and who has to do something | `aw status` |
| "Go on with number 12" | The branch and the documents of the item come into this session | `aw resume 12` |
| "Put 12 on hold" | No step starts. "Go on with it" ends that | `aw block 12 <reason>`, `aw block 12` |
| "Give 12 up" | The issue and the open PR are closed, the branch stays | `aw cancel 12` |
| "This is broken in 12, which is merged" | A record of the defect is opened, then the branch that corrects it | `aw defect 12 <title>`, `aw fix 12 <record>` |
| "Run the tests again" | The tests after the merge start again | `aw test` |
| "Let us release" | What the release contains, what holds it up and a number to start from | `aw release` |
| "Update the portfolio" | A PR for the last release is opened on your site, and you merge it | `aw portfolio` |
| "Do not show this version in the portfolio" | The record of the update is closed | `aw portfolio skip <reason>` |
| "Switch the refactor agent on" | The role is on and works when you ask for it | `aw config set agents.refactor.enabled true` |
| "Run the refactor agent every week" | The setting changes and a scheduled task is created on claude.ai | [Refactoring](#refactoring) |
| "Stop the refactor agent" | The role is switched off and the scheduled task is paused | `aw config set agents.refactor.enabled false` |
| "Simplify this part" | If the role is on, this is done on a branch and in a PR of its own | `aw refactor start` |
| "Open a new repository for this" | You are asked for the name and who can see it, then an empty repository is made | [A new repository](#a-new-repository) |
| "How much did this item use?" | The models, the time and the tokens of the roles | `aw usage 12` |
| "Which roles have worked?" | The last runs and their results | `aw runs` |
| "Show the agents" | The roles with their models and efforts | `aw agents` |
| "Which skills are there?" | Whether they are on, who uses them, whether they are installed | `aw skills` |
| "Set the effort of the coder to max" | It counts only in this session | `aw config set agents.coder.effort max` |
| "Let Codex do all the roles" | The program and the model of the roles change for this session | `aw choose roles codex <model>` |
| "Keep this setting" | A PR is opened, and you merge it | `aw config publish` |
| "Check the installation" | What is missing and how to complete it | `aw doctor` |

You are asked before a command runs that changes a setting, gives an item up, takes a release out of the portfolio or lifts the limit of tries.

## Who does the work

Before the work begins you choose who does it. Two questions come, one after the other:

1. **The orchestrator:** the program (Claude Code, Codex or GitHub Copilot), the model and the effort of the session you talk to. If you name the program you are in, the session goes on; when its model or effort is another one, you are told how to change it. A session cannot turn into another program. If you name another one, you get a command to open it and a sentence for its first message, such as `agent-workflow: continue 3f9c21ab`. Your task goes on there. The sentence works once, within a day.
2. **The roles:** the same for all of them, or for some of them. "As the settings say" is an answer too. What you leave out stays as it is, and a role that is off stays off.

The choice counts until the session ends; "Keep this setting" makes it the setting of the project. If you name everything together with your task, you are not asked. Until you have chosen, no new item is opened and no role starts; questions about the code and a look at an item need no choice.

A model is tried before it is taken, and after a role has worked the model that really ran is compared with your choice. If it was another one, the result is not used and you are asked.

In a cloud session the orchestrator is always Claude Code, because that is the program the cloud runs and you have no terminal there. The roles can still work in the other programs if those are installed and logged in there.

## Approval

The card approves only the text the document has at that moment. Every answer other than "Onayla" (approve) asks for a change. If the text changes later, the approval ends by itself and a new card comes. No role that writes code starts until both approvals are valid.

In Codex and GitHub Copilot the card is a message that ends with a sentence such as "Onayla 12-3f9c". You approve by writing exactly this sentence as your next message. It belongs to this one card and counts only once the turn that showed the card has ended, so nothing the agent wrote itself can approve. Commands that need your permission ask for it in the same way.

An item that changes a single behaviour and touches no data, outside interface, dependency or security is **small**. Both documents are then written briefly and one card comes. Analyst, designer and tester do not work on it; the review, the checks and the conditions for a merge stay the same.

The mark at the end of a criterion in the document says how it is checked:

| Mark | When it is checked |
|---|---|
| `[test]` | Before the merge, by a test that has the number of the criterion in its name |
| `[post-merge]` | In the broad tests after the merge |
| `[manual]` | You try it before the release and answer on a card |

## Where an item stands

`aw status 12` prints a stage and the next step. The stage is stored nowhere; it is worked out from the state on GitHub every time.

| Stage | Meaning | Whose turn |
|---|---|---|
| DISCOVERY | The requirements are being written or wait for approval | orchestrator, you |
| REQUIREMENTS_APPROVED, DESIGNING | The design is being written or waits for approval | orchestrator, you |
| DESIGN_APPROVED, IMPLEMENTING | The branch is opened, the code is being written | orchestrator |
| PR_OPEN | The draft PR is open, the roles are working | orchestrator |
| REVIEWING, CI_VALIDATION | Codex is reviewing, the checks are running | GitHub |
| CHANGES_REQUESTED | Findings are being corrected. After ten rounds you are asked | orchestrator, you |
| READY_TO_MERGE | Every condition is met. If a file that sets the rules is in the PR, you merge it | GitHub, you |
| MERGED, POST_MERGE_TESTING | The broad tests are running or found a defect | GitHub, orchestrator |
| DOCUMENTING | Documentation is missing | orchestrator |
| RELEASE_READY, DEPLOYING | Your decision about the release or production is needed | you |
| PORTFOLIO_UPDATING | The release is out and not yet shown on your portfolio site | orchestrator, GitHub, you |
| COMPLETED | The item is finished | |
| BLOCKED, FAILED | Something is in the way, or the limit of tries is reached. The reason is given | you |

Approvals and progress are kept in the issue, so you can go on with an item on another computer or in the cloud where it stopped. Issues and documents are as visible as the repository: in a public one everybody can read them. While the record changes, 👀 appears on the issue for a moment; a second copy waits in that time.

A session works on one item. To work on two at the same time, start the second session with `Worktree` switched on.

## Merge

The gate merges a PR only when every condition is met for its last commit. It waits if one of these is true:

- The clean result of Codex is not about the last commit, a check is not green, or a comment is open.
- The PR is a draft, comes from a fork or has the label `hold`. When you remove the label, the gate looks again at once.
- The PR belongs to no item that you approved. That is why PRs of Dependabot come to you as well.
- The documents on the branch are not the text you approved, or a criterion has no test that passes.
- A dependency has a vulnerability of a high level, or there is a secret in the commits.
- The design asks for documentation, but the PR has none.
- A file that sets the rules changes: `.github/`, `.claude/`, `.agentic/config.json`, `AGENTS.md`, `CLAUDE.md`, `LICENSE` and the files with exceptions for the security scan.
- The PR changes 3,000 files or more. GitHub lists no more than that, so nobody can know whether a file that sets the rules is among them.
- Something cannot be read from GitHub.

In a project that has only the gate, the conditions about work items, documentation and acceptance criteria do not apply.

## Documentation

If the design asks for documentation, the documentation role updates the pages on the same branch. The role cannot commit: the pages first go through the two checks of Mintlify, and other Markdown files are searched for broken links. If there is a problem, nothing is committed and the role gets the list back. If the documentation cannot be written at that moment, `aw debt` records that; the PR can be merged, but nothing is released until the record is closed.

`aw docs` runs the same check whenever you want.

## Release and production

The card of a release comes only when nothing holds it up: the tests and the security scan of the last commit have passed, the security role has looked at that commit, and there is no open defect, no missing documentation and no manual check that waits. The workflow creates the tag and the GitHub release. A release is never taken back and its tag never moves; a defect is corrected by a new release.

Production is off by default. If it is switched on in the [settings](settings.md), the workflow stops after the release and waits for your approval on its page on GitHub. If the deployment fails, the steps for going back that the project has written down are shown on the same page. To go back to an earlier version, start the run of that version again on GitHub.

## Portfolio

Every release is shown on your site `<account>.github.io`. The coder works in a temporary copy of the site, then a PR is opened in that repository. The checks of that repository on GitHub build and try the site; a check that fails goes back to the coder. You merge the PR, and that publishes the site. Everything on the page comes from the files of the release; no feature and no screenshot is written that is not there.

The release does not wait for this. If the update stops halfway, the release stays valid and a record with the label `portfolio` stays open in the project; `aw portfolio` goes on from there. An item is finished when its release is shown in the portfolio or when you say that you do not want that.

A private project is shown only if its [settings](settings.md) say so.

## Refactoring

Refactoring makes code simpler without changing what it does. This role is off by default and starts nothing until you switch it on. When it is on, there are two ways:

- **When you ask.** "Switch the refactor agent on" switches the role on. When you ask, it works on a single topic.
- **Every week or every month.** A scheduled task is created on claude.ai. It runs in the cloud, so your computer can be off, and it uses the quota of your subscription. On the [page of the task](https://claude.ai/code/routines) you choose the model and the effort once, and add the repository if it is missing. The role does not start if the model or the effort is not the one in the settings. The setting also has to be on the default branch, so you need to merge the PR of "Keep this setting". The role runs with GitHub Copilot by default, but in a scheduled cloud session nobody is there to log in to it. That is why the orchestrator asks, when it sets up a schedule, whether the role should run with Claude.

Every refactoring has a branch and a PR of its own and is never mixed with a feature. Tests, the review of Codex and the checks are the same as always. No item that you approved stands behind it, so you merge the PR, not the gate. While that PR is open, no new one begins. A refactoring that stopped before its PR was opened goes on next time on the same branch.

If you say "stop", the role is switched off and the task is paused. Every scheduled run first looks at the settings on the default branch and ends without doing anything if the role is off.

## A new repository

When you ask for it, or when the design you approved needs a repository of its own, the orchestrator asks for the name and who can see it. The repository starts with nothing but a README; no file of this project goes there.

- **On the computer** the orchestrator makes the repository. Before the command runs you are asked once more about the name and who can see it. If the GitHub key [has no permission for that](installation.md), it gives you a link to the form on GitHub with the answers filled in.
- **In the cloud** the app shows a form, and you create the repository.

The system is installed in the new repository separately: open a session there and say "Install agent-workflow in this project". You also import the rules for the branch on GitHub yourself.

## All commands

`aw` is the file `scripts/aw.mjs` of the plugin; the orchestrator knows its full path. In a terminal it runs as `node <path>/scripts/aw.mjs`.

```text
Usage:
  aw init                        adds the missing files of the system to this project and touches none that is there
  aw doctor                      checks the installation, the settings on GitHub and the models
  aw ruleset                     prints the rules that protect the default branch; the user imports them on GitHub
  aw agents                      shows the roles with their models and efforts
  aw skills [name]               shows the skills: whether they are on, who uses them when, whether they are installed
  aw config                      shows the settings in force
  aw config set <path> <value>   changes a setting for this session, for example agents.coder.effort max
                                 (settings that depend on each other can be given together)
  aw config publish              opens the pull request that keeps the settings of the session
  aw run <role>                  runs a role in the program its settings name; reads its task from standard input
  aw runs                        shows the last runs of the roles
  aw runs end <id>               closes the record of a run that was broken off

Who does the work:
  aw choose                      shows the programs on this computer, their models and who does what in this session
  aw choose main <program> <model> <effort>
                                 the main session; if it should run in another program, this prints how the user opens it
                                 there. Reads from standard input what the user asked for
  aw choose roles <program> <model> [effort] [role ...]
                                 these roles, or all that are on; without an effort each keeps its own
  aw choose keep                 the roles work as the settings say

Work items:
  aw new [fix|chore|docs] <title>
                                 opens a work item; reads the summary of the request from standard input
  aw card <no> <requirements|design|small|manual>
                                 checks the document, writes it into the record and prepares the approval card; manual asks
                                 for the criteria of a merged item that only the user can check
  aw start <no> [branch]         opens the branch of an approved item and commits the approved documents
  aw docs [no]                   checks the documentation pages; with the number of an item it commits them if they are in order
  aw pr <no> [title]             pushes the branch and opens or updates the draft pull request; reads the description from standard input
  aw pr <no> ready               opens the pull request for review once the needed roles are done
  aw status [no]                 shows the open items or the stage of one
  aw resume <no>                 takes an item into this session and prepares it to go on
  aw release [version]           shows what the release contains and what holds it up; with a version it prepares the card
  aw wait <no>                   waits until it is no longer the turn of GitHub; gives up when Codex does not start in
                                 15 minutes or nothing happens for half an hour
  aw test                        starts the tests that run after a merge again, on the default branch
  aw fix <no> <record> [branch]  opens the branch that corrects a defect or missing documentation of a merged item
  aw debt <no> <reason>          records documentation that cannot be written now; no release while the record is open
  aw defect <no> <title>         records a defect found by hand in a merged item; reads the description from standard input
  aw usage <no>                  shows the model, the time and the tokens of the roles
  aw block <no> [reason]         puts an item on hold; without a reason it goes on
  aw retry [no] <role>           lets a role try again; without a number for the portfolio and a refactoring
  aw done <no>                   closes a merged item; reads the summary from standard input
  aw cancel <no>                 gives an item up; closes its open pull request as well

Portfolio and refactoring:
  aw portfolio                   prepares a copy of the portfolio site for the released version, or opens it again
  aw portfolio send              commits and pushes the copy and opens its pull request; reads the description from standard input
  aw portfolio skip <reason>     does not show the last version in the portfolio; closes an open portfolio pull request
  aw refactor                    shows the state of the refactor role and of its open pull request
  aw refactor start [branch] [--scheduled]
                                 opens a new branch if the role is on, or goes on with a refactoring that is not finished; with
                                 --scheduled it does nothing without a schedule in the settings or while the pull request waits for others
  aw refactor pr <title>         pushes the branch and opens or updates its pull request; reads the description from standard input
  aw refactor wait               waits for GitHub; gives up when Codex does not start in 15 minutes or nothing happens for half an hour
```
