---
title: Start
description: An agent system from the request to the release that leaves the decisions to you.
---

agent-workflow turns the session you talk to in a project, in Claude Code, Codex or GitHub Copilot, into the **orchestrator**. The orchestrator clears up your request, gets the requirements and the design approved by you and then hands the work to the roles. The code comes as a pull request (PR), Codex reviews it, and GitHub Actions merges it when every condition is met.

It needs no server, no dashboard and no paid API. It uses your Claude, ChatGPT and GitHub Copilot subscriptions, and the state of the work is kept on GitHub.

## Two sizes

- **Only the merge gate.** Claude writes, Codex reviews, the gate merges. The project gets one workflow and rules for reviews.
- **With the roles.** This adds approval cards, ten roles, acceptance tests, a security scan, documentation, releases and a portfolio.

The system works only in projects in which you installed it. In your other projects nothing changes, even while the plugin is on.

## How a work item goes

1. You write what you want, in your language. You are asked [which programs and models do the work](usage.md#who-does-the-work). The orchestrator reads the repository, asks once for everything that is missing and opens the item as a GitHub issue.
2. The requirements are written and an **approval card** comes. When you approve them, the design is written, and its card comes too.
3. The branch of the item starts from the latest default branch. The coder and the tester work, a draft PR is opened, and it goes to review when the needed roles are done.
4. Codex reviews, the checks run, and the gate merges when every condition is met.
5. The broad tests run on the default branch. A failure gets a record, and nothing is released until it is corrected.
6. The release starts from a card, and it is shown on your portfolio site. The orchestrator sums up what was done and closes the issue.

## What you decide

| Decision | How |
|---|---|
| Requirements and design | The answer "Onayla" (approve) on the card. A message in the chat is no approval. If the text changes later, the approval ends |
| Files that set the rules | You merge that PR, not the gate |
| Release | A card. You choose the number |
| Production | Separately, on the page of the run on GitHub |
| Portfolio site | You merge the PR there |
| Refactoring | The role is off until you switch it on. You merge its PR |
| Program, model and effort of the orchestrator and the roles | Two questions before the work begins. The settings hold what is offered first. The system never chooses another model for you |

## Languages

You can write to the orchestrator in any language; it answers in Turkish. Documents, issues, pull requests and the output of the commands are in English. The approval cards and the permission questions are in Turkish; their texts are in [spoken.mjs](https://github.com/ErgunKargun/agent-workflow/blob/master/scripts/spoken.mjs).

## Where to go from here

- [Installation](installation.md): what to do on the computer, in the cloud and on GitHub
- [Usage](usage.md): what you can say and what each command does
- [Troubleshooting](troubleshooting.md): what to do when something stops
- [Settings](settings.md), [skills](skills.md) and [architecture](architecture.md)
- [Measuring the roles](measuring.md): compare two models or efforts on the same work
- [Validation report](validation.md): what was tried and what is missing
- [Limits](limits.md): what it cannot do and what may change later
