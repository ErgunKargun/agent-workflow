---
title: Settings
description: Where each setting is written, its default and what it does.
---

The settings of a project are in `.agentic/config.json`. Only values that differ from the defaults are written there. The roles, the hooks, the gate and the checks on GitHub read this file from the **default branch**; a change on a branch or in a PR cannot loosen a rule.

```json
{
  "version": 1,
  "agents": { "coder": { "effort": "max" } },
  "release": { "enabled": false },
  "cloud": { "agents": { "documentation": { "provider": "anthropic", "model": "claude-opus-5-6" } } }
}
```

## Which value counts

Each one overrides the one before:

1. The defaults on this page
2. The settings of the project
3. The section `local` (computer) or `cloud`. Only `agents` and `skills` can stand there
4. The temporary settings of the open session

If a field is unknown or a value is wrong, no role starts, and the error is shown as it is.

## Change a setting

Tell the orchestrator: "Set the effort of the coder to max". You are asked for permission. The value counts from your next message on, and only in that session. A model or an effort is tried first; if it does not work, the old one stays.

If you say "Keep this setting", a PR is opened and you merge it. You can also edit the file yourself; that should come with a PR as well.

## Roles

These are the defaults, and what you are offered first when you are asked [who does the work](usage.md#who-does-the-work):

| Role | Runs with | Model | Effort | State |
|---|---|---|---|---|
| orchestrator | Codex | gpt-6.3-astra | max | on |
| analyst | Claude | claude-opus-5-6 | max | on |
| designer | Claude | claude-opus-5-6 | max | on |
| coder | Claude | claude-opus-5-6 | xhigh | on |
| reviewer | Codex | gpt-6.3-astra | max | on |
| tester | Claude | claude-opus-5-6 | max | on |
| security | Claude | claude-opus-5-6 | max | on |
| documentation | Codex | gpt-6.3-astra | xhigh | on |
| devops | Claude | claude-opus-5-6 | xhigh | on |
| refactor | Copilot | gemini-4-neon | high | off |

Every cloud session is one of Claude Code. So in the cloud the orchestrator is Claude with `claude-opus-5-6` and `max`, unless the settings of the project name a `provider` or a `model` for it. Another one only for the cloud stands in the section `cloud`. While the project names none, "Keep this setting" keeps your choice for the orchestrator only where you made it: in `local` or in `cloud`.

Where a role may write, how long it may take and which tools it has is in [defaults.json](https://github.com/ErgunKargun/agent-workflow/blob/master/defaults.json) in the repository. The settings of a role are written under `agents.<role>`:

| Field | Value | What it does |
|---|---|---|
| `provider` | `anthropic`, `openai`, `github` | Whether Claude Code, Codex or GitHub Copilot runs the role. Its model has to belong to the same provider |
| `model` | The full name of the model | Short names such as `opus` are refused, because they stand for another model as time goes on |
| `effort` | `low`, `medium`, `high`, `xhigh`, `max` | How much the model thinks |
| `enabled` | `true`, `false` | A role that is off does not start. The orchestrator cannot be switched off |
| `mode` | `auto`, `manual`, `scheduled` | You are asked before a `manual` role starts. `scheduled` is only for refactor |
| `schedule` | `weekly`, `monthly` | How often a scheduled refactoring runs. The setting alone starts nothing; the orchestrator creates [the task](usage.md#refactoring) on claude.ai |
| `tools` | Names of tools of Claude Code | What a Claude role can use. In the other programs only `Skill` matters: without it the role gets no skills. `Agent` cannot be added, a role starts no other agent |
| `write` | Rules for paths | The files a role may change. The last rule that matches counts, `!` leaves something out, and a rule without a slash matches in every folder |
| `timeoutMinutes` | 1 to 600 | A role is stopped when its time is up |
| `retries` | 0 to 5 | How often a role that failed can be tried again on the same item |
| `maxTurns` | 1 to 500 | The most steps a Claude role can take. It has no effect on the other roles |
| `maxCredits` | from 30 | The most AI credits one run of a Copilot role may use, 300 if you say nothing. Copilot looks at it between two answers, so a run can use a little more. A run that reaches it counts as failed. It has no effect on the other roles |
| `approval` | `requirements`, `design` | The approvals that have to be valid before the role starts. What designer, coder and tester need cannot be removed, and refactor cannot get any |

The orchestrator has only the fields `provider`, `model`, `effort`, `enabled` and `write`. Its `provider` names the program in which you talk to it: `anthropic` for Claude Code, `openai` for Codex, `github` for GitHub Copilot. You change its model and effort yourself, with `/model` and in Claude Code also with `/effort`. The settings say what is expected; no role starts if the session runs in another program, with another model or with another effort. What you answer when you are asked counts as such a setting, for that session.

If you work without Codex, move the orchestrator and the roles reviewer and documentation to Claude. The review then comes from the same family of models that wrote the code:

```json
{
  "version": 1,
  "agents": {
    "orchestrator": { "provider": "anthropic", "model": "claude-opus-5-6", "effort": "max" },
    "reviewer": { "provider": "anthropic", "model": "claude-opus-5-6", "effort": "max" },
    "documentation": { "provider": "anthropic", "model": "claude-opus-5-6", "effort": "xhigh" }
  }
}
```

This does not change the automatic review of Codex on GitHub; the gate still waits for it.

## For the whole project

| Setting | Default | What it does |
|---|---|---|
| `checks` | `check`, `security`, `acceptance` | The CI jobs that have to pass before a merge. A check that is not in the list stops no merge |
| `security.blockAt` | `high` | A known vulnerability of a dependency stops the merge and the release from this level on: `low`, `medium`, `high`, `critical`. An unknown level and a secret always stop them |
| `release.enabled` | `true` | The release step. Switch it off if the project is released in another way |
| `release.production` | `false` | Deployment after the release |
| `release.rollback` | `docs/rollback.md` | The file with the steps for going back |
| `portfolio.enabled` | `true` | Shows a release on your site `<account>.github.io`. A private repository is shown only if the project's own settings say `true` |
| `skills.<name>` | As on the page [Skills](skills.md) | Switches a skill on or off |

Before `release.production` is switched on, the project needs all of this; if something is missing, nothing is released:

- A public repository. On personal plans GitHub offers the approval of a deployment by a person only there.
- The command that deploys the project, and the check after it, in `release.yml`.
- Steps for going back that have been tried, in the file `release.rollback`.
- An environment named `production` on GitHub that has you under "Required reviewers" and "Allow administrators to bypass configured protection rules" switched off.

## The gate's own settings

In a project the merge gate is called from `review-gate.yml` and takes the inputs in [action.yml](https://github.com/ErgunKargun/agent-workflow/blob/master/action.yml):

| Input | Default | What it does |
|---|---|---|
| `reviewer` | `chatgpt-codex-connector[bot]` | The reviewer whose clean result counts |
| `required-check` | `check` | The CI job that has to pass. If there is an `.agentic/config.json`, its list `checks` counts instead |
| `max-rounds` | `10` | The number of rounds without a clean result after which you are asked |
| `after-merge` | | The workflows to start after a merge, separated by commas. For a project that releases from its own CI: `post-merge.yml, ci.yml` |
| `job` | `gate` | The name of the job that runs the gate, so that it does not wait for itself |
| `token` | The key of the run itself | The access to GitHub |

If a project has a setting that the gate does not know, the gate fails and merges nothing. So write a new setting only once the version of the action that the project uses knows it too.
