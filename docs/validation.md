---
title: Validation report
description: What was tried for each of the 15 scenarios, which part was real and what is missing.
---

State of 28 December 2026. The system is installed in the projects `line` and `line-server`, and its parts were tried there, but **no item has yet gone from the request to the release on the real GitHub.** The first items will run in these two projects.

## Kinds of evidence

- **Real project:** the PRs and workflows of `line` and `line-server` on GitHub.
- **Real session:** a Claude Code session with the plugin, in a temporary project. The roles and the hooks were real; the models were smaller than the defaults to save your quota. A stand-in answered in place of GitHub, and a script answered the approval cards and the questions about permissions, not you.
- **Real tool:** the tool that does the check was real, the work of the role was played.
- **Test:** the tests in `npm test`.

These trials used the Turkish version of the texts. The texts were translated into English on 29 December; since then only the tests have run.

## 15 scenarios

| # | Expected | What was tried | Missing |
|---|---|---|---|
| 1 | A new request starts the discovery | Real session: it read the repository first, asked about the decisions and opened the item after the answer | The issue on GitHub |
| 2 | An incomplete request leads to questions | Real session and [measurement](measuring.md): for a request of one sentence it asked, opened no item and touched no file | — |
| 3 | Approved requirements start the design | Real session: without the approval the designer could not start, with it the designer worked and the document passed the check | The card in the desktop app and in the cloud |
| 4 | A branch opens after the design is approved | Real session and real Git: the branch started from the last commit of the default branch and carried the approved documents | A branch sent to GitHub |
| 5 | A PR opens when the code is ready | Real session: after coder and tester a draft PR was opened, and it went to review when the needed roles were done | A real PR |
| 6 | A finding of Codex is corrected and the checks run again | Real project: Codex wrote two findings, two commits corrected them, the new review was clean | With the roles and the new checks |
| 7 | A failing test opens a record | Test: the report became a record with the steps to repeat it, and a second run opened no other. Real project: the broad tests ran after every merge and passed, so no record was opened | A test that really fails in Actions |
| 8 | A PR is merged when every condition is met | Real project: after a clean review the first version of the gate merged. The new gate did not merge PRs that belong to no item and change workflows, and left them to you. The other new conditions: test | A PR of an item that the new gate merged |
| 9 | Affected documentation is updated | Real tool (`mint`): a broken page and a broken link were not committed; once corrected they were, and the item went on | The documentation role with Codex |
| 10 | A release appears in the portfolio | Real tool: in a copy of the site its own build and tests passed and the PR was prepared. Now the coder and the site's workflow on GitHub run these checks; the command that sends the copy runs nothing in it | A PR on the real site; you are asked before it is opened |
| 11 | Refactoring that is off does not run | Real tool: there is no task in the account; a start by hand and a scheduled start were refused | — |
| 12 | Refactoring that is on gets its schedule | Real tool: a task was created in your account, read, paused and deleted | One run that starts by itself |
| 13 | A model that does not exist is reported | Real session: with an invented model the role did not run, and with a different model it stopped; no other model was chosen in either case | The models of Codex, on a computer that is logged in |
| 14 | Work that was cut off goes on without repeating | Real session: the session was closed while the coder worked. A session in another copy of the project took the item over and finished it; there was still one issue, one branch and one PR | An item that starts on the computer and ends in the cloud |
| 15 | A security defect stops the merge | Real tool (`gitleaks`, `osv-scanner`): a package with a known vulnerability and a leaked key stopped the check, and the key did not appear in the output. Real project: the scan ran on PRs and after merges and was clean | A real PR that was stopped in Actions |

## Other checks

- **Tests:** they run on Linux for every PR on GitHub. The tests on Windows and macOS were switched off on 29 December, because they made CI long and GitHub often had no free macOS machine; on 28 December all of them last passed on both. To run them: Actions > CI > Run workflow, "Also test on Windows and macOS".
- **The label `hold`:** it was removed from a real PR of this repository; the gate looked by itself within half a minute.
- **Tests of the tests:** in the files that hold the rules every condition was broken one by one; where no test noticed, a test was added.
- **Roles:** seven roles were measured on the same small item. Orchestrator, analyst, designer and coder passed every check with their default settings. The measure of the tester was corrected afterwards, so it has to be measured again. Reviewer and documentation were tried with a small Claude model in place of Codex. The results are on the page [Measuring the roles](measuring.md).
- **Codex and GitHub Copilot:** on 1 January the plugin was installed in Codex CLI 0.180.0 and GitHub Copilot CLI 1.0.129, in a temporary project. The programs, their hooks and the plugin were real, the model and GitHub were stand-ins. In both the text of the workflow reached the model whole, two forbidden writes were refused, a document was approved only by the sentence of its card after the turn had ended, and a command that needs permission ran only after its own sentence.
- **Roles in another program:** on 1 January `aw run` started the coder in Claude Code 2.1.358 with a small model, and in GitHub Copilot CLI 1.0.129 with a stand-in for the model. In both the hooks checked the role: it wrote and committed its file, while a file it may not write, a command that needs your permission and, in Copilot, a push to the default branch were refused. In Copilot a program that wrote a forbidden file was noticed at the end; the role was sent back twice and its result was not used. The eight reviewed skills came from GitHub in their reviewed versions.
- **Inside T3 Code:** on 1 January a project was opened in T3 Code 0.1.18 and a session of Codex started there, with a stand-in for the model. The task came over from another session with its sentence, a forbidden write was refused, no item could be opened before the two questions were answered, the choice was kept, and both a merge and the tool with which T3 Code starts other agents (`delegate_task`) were refused. A session of GitHub Copilot there got the text of the workflow and showed the programs with `aw choose`; a merge in the shell, the tool `pull_request_merge` and `delegate_task` were refused. A session of Claude Code started with the hooks but had no login, so it did no work. Herdr and Google Antigravity could not be installed there and were not tried.
- **Another provider behind Copilot:** with the real program set to a provider of its own, the role worked and its result was refused, because Copilot named neither GitHub nor AI credits. How a real account shows there is taken from the types Copilot comes with, not from a run.
- **Installation:** the plugin passes `claude plugin validate`; six skills of others were installed from the marketplace file into a separate folder.

## What is left

All of it is done with your account:

1. In each of the projects `line` and `line-server` a small item goes from the request to the merge. A planted defect, a broken test and a package with a known vulnerability are tried only in a draft PR on a temporary branch and are never merged.
2. The card is shown in the desktop app and in the cloud, and reviewer and documentation run with your ChatGPT account.
3. This report is completed and `v1` moves. Until then the workflows of the two projects are pinned to a tried commit of `master`, because `v1` does not contain the new actions.
