---
title: Troubleshooting
description: What you read when something stops, what it means and what to do.
---

Two commands first: `aw doctor` checks the installation, `aw status 12` checks an item and prints the next step. It is the same to say "Check the installation" or "How far is the work?" to the orchestrator.

## A role does not start

| Message | What to do |
|---|---|
| The user has not said yet which programs and models work in this session | Answer the two questions about [who does the work](usage.md#who-does-the-work) |
| The effort of the main session is ..., the settings say ... | In Claude Code type `/effort max`; it is needed once in every new session. In Codex and GitHub Copilot choose it with `/model` |
| The main session runs with ..., the settings say ... | Type `/model` and choose the one the line names, or say that the one that runs is meant |
| The model of the main session cannot be read | Claude Code is too old: `claude update`. In Codex and GitHub Copilot choose the model once more with `/model` |
| This session runs in ..., but the settings want the main session in ... | Open the project in that program, or say that this one is meant, with its model and effort |
| The sentence of the user passes on a task, but it was used already or is older than a day | Write the task once more in the new session |
| The hooks of agent-workflow do not run in this session of ... | In Codex type `/hooks` and trust those of agent-workflow; this is needed again after an update. Then start a new session. If one program was started inside another, the hooks have to run in both |
| ... role needs a valid approval of the ... | The document has changed or was not approved. Ask for a new card |
| ... in this copy is not the approved text | `aw resume 12` to get the approved text, a new card to get the change approved |
| ... still seems to be at work | Wait until it has ended. If it stopped because the session was closed: `aw runs end <id>` |
| While the role started, another branch was checked out in this copy | Another session in the same folder has changed the branch. `aw resume 12`, then start the role again |
| While the role started, the session turned to other work | Start the role again with `aw resume 12` for the item it was meant for |
| Another aw command has not finished yet | The command of another session in the same folder is still running. Try again a little later |
| ... runs only when the user asks for it, and a run that has ended cannot go on | The role is started again, and you are asked for permission |
| ... its tries are used up | Read the evidence of the failure. If you want to go on: `aw retry 12 <role>`; for the portfolio and a refactoring leave the number out |
| ... role was not as the settings want it and was written again | Write one more message; Claude Code reads the new file then |
| The settings are invalid | The line says which field is wrong and why. The correction comes with a PR |
| The hook of agent-workflow could not run | The reason is in the same line. If GitHub cannot be reached, try again after a while |

If a role stopped with "should run with ..., but the model that ran was: ...", the request went to another model. The result is not used, and the system chooses no model. You can try the same role again or choose another model yourself: `aw config set agents.<role>.model <name>`.

If subagents start in no project at all, Node cannot be found on your computer. `node --version` has to print 22 or higher.

## The system does not come on

- The session has to start in the folder of the project. A cloud session with several repositories opens in the folder above them, and the system does not work there; start the session with a single repository.
- `.agentic/config.json` has to be on the default branch. The system comes on only when the PR that adds it is merged.
- In the cloud the plugin has to be on in your account: [claude.ai/customize/plugins](https://claude.ai/customize/plugins). It appears in a new session.

## T3 Code

- **Codex refuses every command because of a hook:** its hooks are not trusted yet, or the plugin was updated since. Open the Codex CLI on the same computer, type `/hooks` and trust those of agent-workflow.
- **"This project does not use ... of T3 Code":** the agent wanted to use a tool of T3 Code that starts agents, writes to them, or changes a pull request. It goes on with the way of this system; you do not have to do anything. If you want such a step, do it in T3 Code yourself.
- **GitHub Copilot cannot be chosen:** enable it in T3 Code under Settings > Providers.

## A PR is not merged

`aw status 12` prints the first condition that is missing. The details are on the Actions page, in the log of the run "Review gate": one line for every open PR.

| Situation | What to do |
|---|---|
| No review comes | Is the project connected in the settings of Codex and the automatic review on? If Codex does not start within 15 minutes, `aw wait` stops and suggests writing `@codex review` on the PR once |
| "acceptance" failed | The summary of the run has a table with every criterion. The number of the criterion has to be in the name of the test: `AC-12-1` |
| "security" failed | The summary names the package and the corrected version. If the scan did not finish, it says "not finished"; run the job again then |
| A job says that an "action.yml" was not found or "unable to find version" | The version of `ErgunKargun/agent-workflow` in the workflow does not contain that action. `aw doctor` says which ones |
| There is no corrected version for a vulnerability | An exception with an end can be written next to the lock file, see the example below. You merge the PR that changes that file |
| "These roles have not finished with the approved documents" | A role has not finished, or the documents changed later and were approved again. These roles work again with the new text; the orchestrator starts them |
| The gate asks you | The comment on the PR gives the reason. If you agree, merge it on GitHub |
| "check" did not run at all | Do the name of the required job and the setting `checks` match? |
| You closed the last open comment and the gate did not look | GitHub does not tell workflows about that. Start the workflow "Review gate" with "Run workflow" on the Actions page |

An exception for a known vulnerability, in the file `osv-scanner.toml`. When its time is over, the vulnerability blocks again:

```toml
[[IgnoredVulns]]
id = "GHSA-xxxx-xxxx-xxxx"
effectiveUntil = 2027-03-01
reason = "There is no corrected version; we do not use this function"
```

## Commands

- **A command was refused:** the same line gives the reason and the form that is allowed. A role corrects the command and tries again; you do not have to do anything.
- **A sentence did not approve:** in Codex and GitHub Copilot the message has to be exactly the sentence of the last card. If the document changed in the meantime or the turn with the card had not ended yet, a new card comes.
- **The branch could not be checked out, "untracked working tree files would be overwritten":** the branch has a file with the same name as one that Git ignores in this copy, for example `.env`. Git has no other copy of it, so your file was not touched. Move it somewhere else, then run the command again.
- **Files changed that the role may not write:** a command or a role touched a file it may not write, or you changed the file at that moment. Nothing is undone by itself. Say so if the change is yours; otherwise let it be undone.

## After the merge

- **The tests did not start:** `aw test`. If the workflow is missing, `aw init` adds it.
- **A record of a defect was opened:** the correction rests on the approval of the same item, and `aw fix 12 <record>` opens its branch. If the failure came from the environment, try again with `aw test`; when the same test passes, the record is closed by itself.
- **The record stayed open although the tests passed:** that test may have been skipped, removed or renamed; the comment says so. If you are sure that the defect is gone, close the record on GitHub yourself.
- **The card of the release does not come:** `aw release` lists everything that holds it up.
- **Production failed:** the release stays valid. The page of the run shows the project's steps for going back.

## Logins to Claude, Codex and Copilot

| Message | What to do |
|---|---|
| Claude Code is not logged in with the subscription but in a way that costs money | The line says which key or provider it is. Remove it from `~/.claude/settings.json`, then `claude auth login`. No model is tried until then |
| Codex is not installed | `npm install -g @openai/codex` |
| Codex is not logged in | `codex login`, in the cloud `codex login --device-auth` |
| Codex is not logged in with the subscription but in a way that costs money | `codex logout`, then `codex login` with the ChatGPT account |
| Codex has no model ... | The line lists the ones there are. You decide which one is used |
| GitHub Copilot is not installed | `npm install -g @github/copilot` |
| ... did not run in GitHub Copilot: ... | The rest of the line is what Copilot says. Without a login type `copilot` and then `/login` |
| ... was asked for ..., the effort that ran: ... | The model does not know this effort. Type `/model` in Copilot to see which ones it offers, then change `effort` in the settings |
| The limit of ... AI credits was used up | The role stopped early. Give it a smaller task or raise `maxCredits` in its settings |
| The request went to another provider than GitHub Copilot | Copilot is set to a provider of its own, which may cost extra. Remove it with `/model` |
| It cannot be read whether GitHub Copilot or another provider ran the model | Copilot named neither its provider nor AI credits. This is so with a provider of your own, and when the file with the usage is missing. Remove the provider with `/model`, or update Copilot |

## GitHub

- **gh works with the account ...:** only the owner of the repository can open an item. Change the account with `gh auth switch`.
- **No rules or no CodeQL:** in a private repository rules for a branch need a paid GitHub plan, and CodeQL works on a personal account only in public repositories. In a repository without rules only the hooks and the gate protect the branch.
- **A permission is missing:** compare the [permissions of the key](installation.md). It may also have ended.
- **The new repository cannot be reached:** the key sees only the repositories that were chosen. Add the new one to the [list of the key](https://github.com/settings/personal-access-tokens).

## Documentation

- **The pages could not be checked:** the tool of Mintlify could not be downloaded or did not run. It needs Node 22.20 and access to npm. Documentation is not committed without the check.
- **A broken link has been there for long:** the check looks at the whole site, so an old mistake stops it as well. Correct the link or record the documentation as missing: `aw debt 12 <reason>`.

## Portfolio

None of this affects the release. The reason why the last try stopped is in the record with the label `portfolio`, and `aw portfolio` goes on from there.

| Message | What to do |
|---|---|
| This project is not shown in the portfolio | `portfolio.enabled` is off or the repository is private. To show a private repository, its settings have to say `true` |
| ... could not be copied | There is no access to the repository of the site. In the cloud add it to the session, on the computer to the [list of the key](installation.md) |
| ... no check has passed there. Whether the site builds is unknown | The repository of the site has no GitHub Actions workflow that tries the PR, or it did not run. Try the site yourself before you merge, or add a workflow there |
| The copy has a conflict that is not resolved | The site has meanwhile changed in the same place. The coder resolves it, then `aw portfolio send` again |
| The copy of the portfolio is being sent at the moment | Wait until it is sent. The copy is deleted afterwards; if it could not be sent, the coder goes on in the same copy |
| Since the copy was prepared, ... | A new release came out or the PR was closed. `aw portfolio` prepares a new copy |

## Refactoring

| Message | What to do |
|---|---|
| The refactor role is off, so nothing starts | Say "Switch the refactor agent on". A scheduled task reads the settings from the default branch: merge the PR of the setting |
| The settings know of no schedule for refactoring | The task is still there, but the setting has changed. Pause the task on [its page](https://claude.ai/code/routines) or say "Run it every week" |
| The last refactoring pull request is still open | Merge it or close it. The next run starts a new one |
| ... has commits of other work | That branch is not touched. Start with another name: `aw refactor start <branch>` |

If the task runs but the role does not start, the model or the effort of the task is not the one in the settings. You choose both on the page of the task.

## The record of an item is broken

The record is in the body of the issue and is not changed by hand. If it cannot be read, no role starts and the gate waits. If it was not changed, the plugin and the workflows of the project are of different versions: move the commit of agent-workflow in `.github/workflows/` to the version of the plugin. Open the history of the edits of the issue on GitHub and put the last good text back.

The message "Another copy is changing the record of ..." means that another session is writing the same record or was closed while it did. If it was closed, the 👀 that stays on the issue no longer counts after a minute; run the command again.

With the message "... has meanwhile changed in another copy" the command stopped without storing anything, for example because two sessions started the same item at the same moment. `aw status 12` shows where it stands, `aw resume 12` goes on in this session.
