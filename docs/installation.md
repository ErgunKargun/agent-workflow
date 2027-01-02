---
title: Installation
description: What to do on the computer, in the cloud, on GitHub and in each program.
---

## What you need

| Program | At least | What for |
|---|---|---|
| Node | 22 | The hooks and the `aw` command. 22.20 in a project with a Mintlify site |
| Git | 2.29 | |
| Claude Code | 2.1.345 | For the merge gate alone, and for everything you want to run with Claude. Older ones do not show the hooks which model really runs |
| GitHub CLI (`gh`) | | Logged in with the account that owns the repository |
| Codex CLI | | For the orchestrator and the roles reviewer and documentation, unless you choose another program for them |
| GitHub Copilot CLI | | For the role refactor if you switch it on, and for everything else you want to run with Copilot |

Install the plugin in every program in which you want to talk to the orchestrator. If you use only the merge gate, Claude Code and Node are enough. Do not leave Node out: if it cannot be found while the plugin is on, Claude Code starts no subagent in any project.

## 1. Install the plugin

Once on your computer:

```bash
claude plugin marketplace add ErgunKargun/agent-workflow
```

```bash
claude plugin install agent-workflow@agent-workflow --scope user
```

Cloud sessions do not see the plugins on your computer. If you want to work in the cloud as well, add the plugin to your account: on the page [claude.ai/customize/plugins](https://claude.ai/customize/plugins) enter `ErgunKargun/agent-workflow` as a marketplace, switch the plugin `agent-workflow` on and start a new session. A plugin of the account is there on the computer too; then you do not need the two commands above.

The commands are the same on Windows, macOS and Linux.

### In Codex

Once on your computer:

```bash
codex plugin marketplace add ErgunKargun/agent-workflow
```

```bash
codex plugin add agent-workflow@agent-workflow
```

Codex runs the hooks of a plugin only when you trust them: type `/hooks` in a session, look at those of agent-workflow and trust them. This is needed again after every update of the plugin, because Codex notices that its files changed. Until then no command of the workflow changes anything.

### In GitHub Copilot

Once on your computer:

```bash
copilot plugin marketplace add ErgunKargun/agent-workflow
```

```bash
copilot plugin install agent-workflow@agent-workflow
```

Every [role](settings.md) starts from every one of the three programs; the program that runs the role has to be installed and logged in on the same computer.

### In T3 Code and Herdr

Both open the programs that are installed on your computer, so there is nothing more to install: a session of Claude Code, Codex or GitHub Copilot has the plugin there too. Open your project, start a session in one of them and write what you want.

- Trust the hooks of Codex once in the Codex CLI on the same computer, as above.
- T3 Code shows GitHub Copilot only after you enable it under Settings > Providers.
- T3 Code gives its agents tools of its own, for example to start other agents or to merge a pull request. In a project with this system only those that look, show something or wait are allowed; the rest would pass by the rules.

T3 Code was [tried](validation.md), Herdr was not yet.

### In other programs

The rules need hooks that can stop a step, and they exist for the three programs above. In any other one that knows skills, such as Google Antigravity, the skill asks who the orchestrator should be and gives you the command that opens it; it does no work there. If that program takes single skills and no plugins, copy the repository to your computer and make a folder that holds the skill with all it needs:

```bash
node scripts/package-skill.mjs <folder for skills>/orchestrate
```

## 2. Install it in the project

Open a session in the project and say "Install agent-workflow in this project". It asks whether you want only the gate or the roles too, adds the files and opens a PR. This PR sets the rules, so you merge it.

With the roles, `aw init` adds these files. It overwrites nothing; it only adds the rules for reviews to the end of `AGENTS.md` and the missing settings to `.claude/settings.json`:

| File | What it is for |
|---|---|
| `.agentic/config.json` | The [settings](settings.md) of the project. The system works in a project that has this file |
| `.claude/settings.json` | The effort at the start and two settings that prevent a change to another model |
| `.github/workflows/ci.yml` | Build and tests, security scan, check of the acceptance criteria |
| `.github/workflows/review-gate.yml` | The merge gate |
| `.github/workflows/label.yml` | Tells the gate when a label such as `hold` is removed |
| `.github/workflows/post-merge.yml` | The broad tests after a merge |
| `.github/workflows/release.yml` | Release and, if wanted, production |
| `.github/dependabot.yml`, `.github/pull_request_template.md` | Updates of dependencies, headings of a PR |
| `AGENTS.md`, `CLAUDE.md` | The rules for reviews by Codex |

You need to write the project's own commands into `ci.yml` and `post-merge.yml`. Until then these jobs fail on purpose.

## 3. Settings on GitHub and in Codex

Once for each project:

1. Connect the project in the settings of Codex and switch on the automatic review of every push.
2. Protect the default branch: Settings > Rulesets > New ruleset > Import a ruleset. `aw ruleset` prints the file; if you use only the gate, take `templates/ruleset.json` from the repository and change the name of the required job if it is not `check`. The rules ask for a PR, for the required checks and for resolved comments, and they forbid deletion and force pushes. In a private repository this needs a paid GitHub plan.
3. In a public repository switch on code scanning: Settings > Advanced Security > CodeQL analysis > Set up > Default.

## 4. Log in to GitHub

The usual login of `gh` can do everything, even approve production. Use a key for the agents that ends after a time and has only the permissions they need:

1. [Open the page with the permissions filled in](https://github.com/settings/personal-access-tokens/new?name=agent-workflow&description=agent-workflow&expires_in=90&contents=write&pull_requests=write&issues=write&actions=write&workflows=write&repository_advisories=write&statuses=read&security_events=read), choose your projects and your portfolio site under "Only select repositories" and create the key. Do not give the permissions Deployments, Environments, Administration and Secrets. If the orchestrator should be able to make [new repositories](usage.md#a-new-repository), add the permission "Repository creation" with "Read and write"; a link cannot fill this one in. Without it you create a repository yourself from a form that is filled in. Do not forget to add the new repository to the list of the key afterwards.
2. Type `gh auth login` in a terminal, choose "Paste an authentication token" and paste the key there. Do not paste it into the chat.

A cloud session does not need this; it uses the GitHub connection of claude.ai.

## 5. Log in to Codex and GitHub Copilot

The Codex roles run on your ChatGPT subscription. Once on the computer:

```bash
codex login
```

In a cloud session the login does not last. In every new session that needs a Codex role, `codex login --device-auth` runs and gives you a code to confirm in the browser. The network settings of the cloud environment have to allow `chatgpt.com`, `auth.openai.com` and `api.openai.com`. An API key is not used even if there is one, because it is billed separately.

A role that you moved to GitHub Copilot uses the AI credits of your Copilot subscription. Type `copilot` once and log in with `/login`. If `GH_TOKEN` or `GITHUB_TOKEN` is set, Copilot takes that key instead of the login, and it then needs the permission "Copilot Requests".

## 6. Effort

If the orchestrator runs in Claude Code with the effort `max`, know that Claude Code does not keep this value between sessions. Type `/effort max` once in every new session, or open it with `claude --effort max`. If you do not, no role starts, and you are reminded. If `xhigh` is enough for you, set `agents.orchestrator.effort` to `xhigh`.

## 7. Skills and documentation site

- The skills of others that the roles use are installed separately. `aw skills` prints which ones are missing and the commands for them: [Skills](skills.md).
- The check of the documentation pages needs no Mintlify account. If you want to publish them, connect the repository in your [Mintlify](https://mintlify.com) account and enter `/docs` as the folder of the documentation. You manage the site and the account; the agents have no access.

## 8. Check

Say "Check the installation" or run `aw doctor`. It checks the programs, the logins, the settings, the workflows, the protection of the branch and the models, and says how to complete what is missing. It asks every Claude model a real question of one word.

## Remove

Delete `.agentic/config.json` from the default branch; the roles and the hooks are then off in that project. To remove the gate as well, delete the workflows in `.github/workflows/`.
