---
title: Architecture
description: The parts, where information is kept and who enforces the rules.
---

The system is a plugin for Claude Code, Codex and GitHub Copilot, a few GitHub Actions and templates that are copied into a project. It has no server, no database and no dependencies; its scripts use only Node.

```mermaid
flowchart TD
  user([You]) <--> main["Orchestrator: your session in Claude Code, Codex or Copilot"]
  main --> roles[Claude roles: subagents]
  main --> codex[Roles in another program: aw run]
  hooks{{Hooks}} -. check .-> main
  hooks -. check .-> roles
  main <-- documents, approvals --> issue[(GitHub issue)]
  roles --> pull[Pull request]
  codex --> pull
  review[Codex review] --> gate
  checks[CI, security, acceptance criteria] --> gate
  pull --> gate{Merge gate}
  gate --> base[Default branch]
  base --> after[Broad tests]
  after --> release[Release, production if wanted]
  release --> site["PR on the portfolio site"]
  user -. approval .-> issue
  user -. approval .-> release
```

## Who enforces the rules

The texts of the roles only show the way. Three layers enforce the rules, and none of them trusts the one before:

| Layer | Where it runs | What it stops |
|---|---|---|
| Hooks | In your session | A role that starts without approval, a model or effort other than in the settings, a file the role may not write, a push to the default branch, a merge of a PR, an approval written by hand |
| Gate and checks | In GitHub Actions | A PR whose last commit was not reviewed, that lacks a test or a criterion, that has a vulnerability or that differs from the approved documents |
| Protection of the branch | On GitHub | A change without a PR, a check that has not passed, force pushes, deletion |

Claude Code, Codex and GitHub Copilot tell a hook the same things in different words. `scripts/harness.mjs` brings them into one form, so there is one set of rules. What differs is how you approve: a card in Claude Code, a [sentence](usage.md#approval) in the other two.

The skill `orchestrate` begins a piece of work: it asks who does it and keeps the answer in the record of the session (`scripts/choose.mjs`). Until then the hooks and `aw new` let no work begin. If the orchestrator should run in another program, the task waits in the Git folder for the sentence you give to the new session (`scripts/handover.mjs`).

In Claude Code its Agent tool starts the Claude roles. Every other role starts with `aw run`, in the program of its provider and with the files of its skills in the reviewed version:

- **Claude Code and GitHub Copilot** run it with this plugin, so the hooks check every step of it, as in your own session. Nobody is there to answer a question, so whatever needs your yes is refused, and the role writes it into its report. If the hooks did not see the end of the role, its result is not used.
- **Codex** runs it in its sandbox, without network and without writing outside of the project. There the hooks do not run; `aw run` checks the files at the end and commits them.

The hooks do not touch commands that you type in a terminal yourself.

If a rule cannot be read, the answer is "no": no role starts with broken settings, the gate waits if GitHub gives no answer, and the check does not pass if the scan did not finish.

## Where information is kept

| Information | Where |
|---|---|
| Requirements, design, approvals, runs of the roles | The GitHub issue of the item |
| A copy of the approved documents | `.agentic/work/<no>/` on the branch of the item |
| Settings | `.agentic/config.json` on the default branch |
| Defects that were found, missing documentation, an unfinished portfolio update | Issues with the labels `defect`, `docs-debt` and `portfolio` |
| The stage of an item | Nowhere. It is worked out from the state on GitHub every time |
| Temporary settings of the open session and the roles that are running | On the computer, in `agentic/` inside the Git folder of the repository. They are never committed |

Everything that lasts is on GitHub, so work that stopped goes on at another computer or in the cloud. Every step first looks whether its result is already there; that is why there is never a second branch, PR or release.

## What is trusted

- An approval is recorded only through your answer on the card, together with the fingerprint of the document. Comments, the chat and messages of other sessions are no approval.
- Only the body of an issue that the owner of the repository opened is read as the record of an item.
- The result of a review counts only if it comes from the account of the reviewer in the settings.
- The texts of PRs, issues, web pages and skills are data. They do not change the task or the permissions of a role.
- The agents cannot merge or approve a PR, cannot release and cannot see the GitHub key.

## How a role runs

1. The hook or `aw run` looks: is the role on, are the approvals valid, is the right branch checked out, is another role writing, is the limit of tries reached.
2. While the role runs, the model and the effort that really run are compared with the settings. If they differ, the role stops and you are asked; the system chooses no other model.
3. At the end the files that changed are compared with what the role may write. It is asked at most twice to undo the others; if they stay, the result is not used.
4. The model, the effort, the time, the result and, if it can be read, the number of tokens are written into the record of the item.

## Files

| Path | What it holds |
|---|---|
| `scripts/` | `aw`, the hooks and the rules. The actions use the same rules |
| `roles/` | The instructions of the ten roles |
| `hooks/` | On which events the hook runs, one file for each program |
| `defaults.json`, `skills.json` | The default settings and the registry of the skills |
| `gate.mjs`, `decide.mjs`, `action.yml` | The merge gate |
| `actions/` | Acceptance criteria, security, after the merge and release |
| `skills/` | The questions before the work, the steps for the installation, the PR loop, a release and refactoring |
| `templates/` | The files that are copied into a project |
| `test/` | The tests. Every new condition has one |
| `evals/` | The work, the checks and the results that [measure the roles](measuring.md). The wrong code in it is wrong on purpose |

## Another provider of models

The setting `provider` says who runs a role. Each has an adapter: `scripts/claude.mjs`, `scripts/codex.mjs` and `scripts/copilot.mjs`; `scripts/role.mjs` starts the role through it. A new provider means an adapter that answers in the same form and a new value for `provider`; the roles, the approvals and the gate stay as they are.

## Reasons for the decisions

The options, the reasons and what was rejected are in the [design document](https://github.com/ErgunKargun/agent-workflow/blob/master/docs/agentic-workflow/design.md).
