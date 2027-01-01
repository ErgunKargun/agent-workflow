---
title: Limits
description: What has not been proven yet, what the system cannot do and what may change later.
---

## Not tried yet

The rules were tried with tests, the way roles and cards work together with real Claude Code sessions; the details are in the [validation report](validation.md). The following needs a real account or project and has not been proven yet:

- An item that goes from the request to the release in a real project. The tests work with a program that stands in for GitHub.
- The Codex roles (reviewer, documentation) with a real ChatGPT account.
- A role in GitHub Copilot with a real account. The program and the hooks were real in the trial, the model was a stand-in, so what a run costs is not known.
- The approval card in the desktop app and in the cloud.
- A session in Codex or GitHub Copilot with a real model and account, also inside T3 Code. The programs, the hooks and the approval were real in the trial, the model and GitHub were stand-ins.
- Herdr and Google Antigravity. Neither could be installed where the trials ran.
- A deployment to production.
- A portfolio PR on the real site.
- A scheduled refactoring that starts by itself on claude.ai.

Until this is done, try the roles with a small item. The merge gate alone is in use in real projects.

## Known limits

**Protection**

- The agents work on GitHub in your name. The hooks stop a step that is skipped by mistake or because of a trick, but GitHub cannot tell an agent that evades them on purpose from you. The hard limit is what the key of the agent does not allow: approving production and the protection of the branch.
- The hook reads a command, not what is inside the program or the file it starts, nor what a program does with its input. That is why the files a role changed are checked once more at the end.
- In Codex no hook sees what is typed into a command that is already open. So the hook lets no shell or interpreter open that waits for input, as far as the command shows it.
- In Codex and GitHub Copilot the agents that belong to the program are switched off in a project with this system, because nobody could check their model and their files. Of the tools T3 Code gives to its agents only those that look, show something, wait or stop work are allowed. The list is in `scripts/policy.mjs`; a new tool is refused until somebody adds it there.
- This check covers the folder of the project and other working copies inside it. It does not look outside that folder or into Git's own folder (`.git`). It does not catch a program that hides its traces on purpose; against that the permissions you give to commands and the checks on the PR protect you.
- Of the files that Git ignores, only `.env*`, `CLAUDE.local.md`, `.mcp.json` and the places that a `!` rule of a role closes are checked. Packages and build output are not. To protect a file in a folder that is ignored as a whole, the rule has to name its path, for example `!secrets/key.json`.
- Nobody outside can see the model and the effort of the automatic Codex review on GitHub. You can look in the settings of Codex.

**GitHub**

- In a private repository of a personal account, rules for a branch need a paid plan. CodeQL and the approval of a deployment are not offered there at all, so production can only be deployed from a public repository.
- In a public repository the record of an item, the requirements and the design are public too.
- The two documents of an item cannot have more than 65,536 characters together. If they do, the item is split.
- PRs of Dependabot belong to no item, so you merge them.
- If `master` has moved on since a PR was opened, GitHub may compare the PR with the old state of `master`. The gate then takes a `.github/` file that is already in `master` for a change of the PR and asks you. `gh api -X PATCH repos/<owner>/<repository>/pulls/<number> -f base=master` renews the list.
- A session works with the rules of the project it started in. The orchestrator can make a new repository, but it cannot install the system there from the same session.

**Sessions and quota**

- A session cannot change into another program. If you choose another one for the orchestrator, you open it yourself with the command you are given.
- Codex lists its models with their efforts. Claude Code and GitHub Copilot offer no such list to a command, so you find the full name there with `/model`; whatever you name is tried before it counts.
- A cloud session is always one of Claude Code, so the orchestrator cannot run in another program there.
- GitHub Copilot has its own judge, a second request to the model, that decides which commands run without a person. What it does not allow is refused. When the model you chose does not know the effort, Copilot takes another one; the result is then not used, and you choose.
- The effort `max` cannot be kept, so every new session needs `/effort max`.
- A session works on one item, and only one role writes in a copy. While a role runs, the branch of that copy does not change. To work on two items at the same time, open a second copy.
- The record of tokens does not include the main session and the Codex review on GitHub. The rest of the quota of your subscription cannot be read, and it is not estimated.
- A role that you moved to Codex has no network: it cannot install a dependency or answer a comment on the PR itself. The workflow commits what it wrote, and the project's own Git hooks (such as husky) do not run for this commit; GitHub does the checks.
- The sandbox of Codex holds only while the role runs. Commands that later run its code, in tests or in a push hook, work on your computer with your permissions.
- When a Codex role ends, the programs it left behind are closed too. On macOS a program that detaches itself, and on Windows any program that outlives Codex, may go on running.
- An approval is given only on the card. Claude Code does not count a message that Claude Duet passes to the session as your approval.

**Measuring**

- The item with which the [roles are measured](measuring.md) is small. If two settings both get full marks, it does not show how they differ on a large one.
- There is no measure for the roles security, devops and refactor.

**Documentation**

- If a project has several Mintlify sites, only the one closest to the root is checked.
- The pages are checked inside the workflow of an item. The CI of the project does not check pages that you change by hand; `aw docs` does.
- Mintlify may take a link to a heading with letters such as "ş" or "ı" for broken. Link to the page instead.

**Portfolio**

- The site has to be in the repository `<account>/<account>.github.io`. A site at another address is not supported.
- Only the checks of that repository on GitHub build and try the site. Without any checks there the PR is untried, and the system tells you so.
- On a site without separate pages for projects, the layout of such a page has to be designed first. Until then only the entry of the project is updated.

**Refactoring**

- The scheduled task runs in Claude's cloud and gets the plugin from your account: [claude.ai/customize/plugins](https://claude.ai/customize/plugins). You choose its model and effort on the page of the task. If the task was created from a cloud session, you also add its repository there, because the tool in the session cannot.
- The role can remove a dependency that is not used, but it raises the version of none. It lists outdated ones in its report; an upgrade is an item of its own.

**Not included**

- There is no operations agent that watches the system after a deployment, no team of several people and no dashboard for usage.
- The providers that work are the subscriptions of Claude, ChatGPT and GitHub Copilot. API keys are not used.

## What may change later

- **Agents that run through an API.** A new provider needs a file that does the same as `scripts/codex.mjs` and a new value for `provider`. The texts of the roles, the approvals and the gate stay the same. An API is billed separately, so that would be a decision of its own.
- **Another environment for the orchestration.** The roles are plain text, the record of an item is on GitHub, and the stage is worked out from the state on GitHub. Another program, such as Google Antigravity, needs hooks that can stop a tool, an entry in `scripts/harness.mjs` and a file in `hooks/`.
- **Use by a team.** Today only items and approvals of the owner of the repository count. Before others can approve, it has to be designed who may approve what.
- **The form of the record.** Every record of an item has a version number. If the form changes, an old record counts as unreadable and nothing starts; such a change should wait until the open items are finished.
