# Step 5: skills, documentation, portfolio and refactoring

> Work: with `superpowers:executing-plans`, task by task. The boxes show the progress.

**Goal:** The roles use skills that were reviewed. Documentation is not committed before it was checked. A release shows in the portfolio. Refactoring works only when you switch it on, on a schedule if you want.

**Approach:** Nothing of others can choose its own version: skills are pinned to a commit, the Mintlify tool to a version and a date. Portfolio and refactoring use the parts that are there (issue as a record, temporary copy, PR); there is no new state file.

**Used:** the modules of steps 2-4, `mint` 4.3.202, the scheduled tasks of claude.ai.

**Design:** [design.md](../design.md), sections 10 and 11; scenarios 9, 10, 11 and 12.

## Verified by trying

- The entry `git-subdir` in the marketplace installs with `sha` only the folder of the skill at that commit; no hook comes along. The name of the installed version begins with the first 12 digits of the commit.
- If a plugin in the list `dependencies` of a plugin cannot be installed, the plugin itself is not loaded either. That is why skills are not made dependencies; otherwise the hooks would be lost too.
- The review of a single change in the skill `security-audit` works: it reads only `git`, does not use the network and does not write to the repository. Its full audit starts subagents and so does not fit the roles.
- `impeccable` downloads and runs a compiled program in its first step. This program could not be reviewed. The skill itself describes what to do when the program does not run.
- `mint` works without an account. `npm_config_before` pins its dependencies to a certain day too (124 packages, the first run 10 seconds, later ones 2 seconds).
- `mint validate` finds a broken page or setting, but no broken link. `mint broken-links` finds a broken link, but if `docs.json` cannot be read, it ends with 0 without looking at anything. Both are needed together.
- `npx` obeys the file `.npmrc` in the folder it runs in: the line `script-shell` in `docs/.npmrc` ran the program that was written there. The documentation role can write under `docs/`, so this would be a way out of the sandbox of Codex. That is why `npx` starts in the folder of the plugin itself; `scripts/mint.mjs` changes to the folder of the site. Tried again with the same file, the program did not run.
- The text output of `mint` tells agents to publish the site. Only its JSON output is read; the commands for publishing and for the account are closed in the hook.
- A relative link such as `installation.md` works both on GitHub and in Mintlify.
- A cloud session does not load the marketplaces in the settings of the repository. Plugins are added to the account on claude.ai.
- The model and the effort of a scheduled task are chosen on its page on claude.ai. So the hook's rule about the model is not loosened.
- The tool in a cloud session creates the task without a repository. The user adds the repository on the page of the task as well; the skill says so.

## General limits

- The limits of steps 2-4 apply.
- A skill that was not reviewed cannot be switched on. A review is for one commit; a new commit needs a new review.
- If a check could not run, the result is not "passed".
- The portfolio does not delay, break or undo a release.
- The name of a private repository goes into the portfolio only if the project's own settings ask for it.
- You are asked before a PR is opened in the real portfolio repository.

## What could be overlooked

1. A skill can be suggested to a role and then refused by the hook. Both have to come from the same list. (Task 1)
2. When `aw run documentation` fails, its files stay. The next try has to commit the earlier files too. (Task 2)
3. When `npx` cannot run at all, the pages must not look clean. (Task 2)
4. A new release can come out while the portfolio PR is open. No second PR may be opened; the one that is there has to move to the new release. (Task 4)
5. The coder at work on the portfolio can change files of the project itself. That has to be refused, and found at the end if it was done with the shell. (Task 4)
6. When the portfolio repository cannot be read, the stage of the item has to show all the same. (Task 4)
7. A weekly run can start while the last refactoring PR is still open. No second one may be opened. (Task 5)
8. While a role writes, a second session in the same copy can change the branch; the commits of the role would end up on the wrong branch. The branch must not change. (Task 5)
9. A writing role that was moved to Codex cannot commit. What it wrote must not be lost, and no file of anybody else may get in. (Task 7)

## Task 1: registry of the skills

**Files:** `skills.json`, `scripts/skills.mjs`, `scripts/config.mjs`, `scripts/agents.mjs`, `scripts/policy.mjs`, `scripts/hook.mjs`, `scripts/claude.mjs`, `scripts/doctor.mjs`, `scripts/aw.mjs`, `actions/hub.mjs`, `.claude-plugin/marketplace.json`, `templates/AGENTS.review.md`; their tests

**Interface:**

- `skills.json`: `{ <name>: { source, path, commit, version, license, enabled, when: { <role>: <condition> }, blocked?, marketplace?, review: { date, result, notes } } }`. `result`: `passed`, `limited`, `open` or `rejected`. A skill is given to the roles named in `when`.
- `defaults` (`config.mjs`): `defaults.json` together with the first state of the skills (`skills.<name>: true | false`). `resolve` uses it itself, nobody else reads it.
- The setting `skills` can also be written into the sections `local` and `cloud`. A name whose review did not pass or that is not in the registry is an error.
- `skillsOf(config, role) → { name, when }[]`: the skills that are on for the role. `instructions(role, config)` writes them down.
- `skillProblem(config, role, name) → string | null`: refuses a registered skill that is off or does not belong to the role. For a skill that is not in the registry the usual permissions apply.
- `BLOCKED`: the programs that the registry forbids to run. The hook also recognises them behind `npx`, `npm exec` or a shell.
- `installedPlugins() → { name, version }[] | null`; `aw skills [name]`; the line "Skills" in `aw doctor` (what is missing is a note, with the command that installs it).

- [x] Tests: `every skill that can be switched on is pinned to the commit that was reviewed`, `the marketplace installs exactly the reviewed folders`, `a role learns only of the skills that are on for it`, `a skill is refused for a role it was not given to`, `a program that nobody could review does not run`, `an unreviewed skill cannot be switched on`, `aw skills shows what is on, for whom and whether it is installed`, `doctor names missing skills without calling that a fault`.
- [x] It is written, the tests pass, it is committed. Six skills were installed from this marketplace file into a separate folder with the real Claude Code; their versions are the reviewed commits.

## Task 2: documentation adapter

**Files:** `scripts/pages.mjs`, `scripts/mint.mjs`, `scripts/flow.mjs`, `scripts/aw.mjs`, `scripts/items.mjs`, `scripts/policy.mjs`, `scripts/run.mjs`, `roles/documentation.md`, `roles/orchestrator.md`; `test/pages.test.mjs`, `test/fake-npx.mjs`

**Interface:**

- `siteOf(root) → string | null`: the folder of the Mintlify site nearest to the root. Files called `docs.json` of other tools do not count.
- `pagesOf(root, rules) → string[]`: the Markdown files a role can write to.
- `checkPages(root, paths) → { site, problems }`: `mint validate --format json` and `mint broken-links --check-anchors` for the site, broken relative links for the `paths` outside it. A check that could not run is among the `problems` too.
- `commitDocs(project, number) → { files, problems }` (`flow.mjs`): commits the files that the role can write to and that are not committed, if they pass the check. If there is a problem, it commits none of them.
- `aw docs`: checks the pages; everybody can run it, and it needs no settings file. `aw docs 12`: checks and commits, only for the orchestrator. `aw run documentation` does this itself at the end. `aw pr 12 ready` says so if there is documentation that was not checked.
- The documentation role cannot commit or push.
- Of the `mint` commands only `validate`, `broken-links`, `a11y`, `format`, `dev` and `version` are allowed.

- [x] Tests: `finds the site wherever the project keeps it`, `a page that is wrong and a link that leads nowhere are both named`, `a check that cannot run does not pass`, `commits only documentation, and only when it is in order`, `files of a failed try are part of the next commit`, `an agent cannot publish the site or use the account`.
- [x] It is written, the tests pass, it is committed. It was also tried with the real tool on small sites: a broken link, a wrong `docs.json`, a clean site.

## Task 3: documentation of this repository

**Files:** `docs/docs.json`, `docs/.mintignore`, `docs/index.md`, `docs/installation.md`, `docs/usage.md`, `docs/settings.md`, `docs/skills.md`, `docs/architecture.md`, `docs/troubleshooting.md`, `docs/limits.md`, `README.md`, `AGENTS.md`, `.github/workflows/ci.yml`; `test/texts.test.mjs`

- The README is the introduction, the quick start and the links. Details stand in one place, on the pages.
- `limits.md` tells the known limits and how to move to API agents later.
- In CI the job `docs` runs `aw docs`; `check` waits for it too.

- [x] Tests: `every command the texts name exists, and the page about using it shows them all`, `the page about the settings names each of them with its default`, `the page about the skills shows the registry as it is`, `the pages name every stage and only messages that exist`, `every page of the site can be reached from its navigation`. They noticed all ten pages that were broken on purpose.
- [x] It is written, passes the real `mint` check and the tests, it is committed.

## Task 4: portfolio

**Files:** `scripts/portfolio.mjs`, `scripts/site.mjs` (the copy of the site), `scripts/pulls.mjs` (reading PRs, out of `flow.mjs`), `scripts/stage.mjs`, `scripts/work.mjs`, `scripts/labels.mjs`, `scripts/config.mjs`, `defaults.json`, `scripts/items.mjs`, `scripts/policy.mjs`, `scripts/hook.mjs`, `scripts/approval.mjs`, `scripts/runs.mjs`, `scripts/doctor.mjs`, `skills/release/SKILL.md`, `skills/setup/SKILL.md`, `roles/orchestrator.md`, `docs/`; their tests

**Interface:**

- `portfolio.enabled`, `true` by default, for the whole project. The portfolio repository is `<owner>/<owner>.github.io`. A private project is shown only if its own settings say `true`.
- Record: an issue with the label `portfolio` whose first line is `Release: v1.4.0`. There is at most one open record at a time; its branch is `portfolio/<repository>-<number of the record>`, and its PR is the one of that branch.
- `readPortfolio(project, tag) → { state, record?, pull?, problem? } | null`: `state` is `none`, `open`, `review`, `closed`, `unknown` or `done`.
- `preparePortfolio(project, session)`: prepares the record and the temporary copy or goes on with them. `sendPortfolio(project, session, text)`: checks the files, commits, push and PR. It runs nothing that is in the copy: even `npm` starts the program that `.npmrc` there names. The checks of that repository build the site. Until it is done the copy is locked, and no role starts or goes on there. If it fails, the reason is written into the record. `skipPortfolio(project, session, reason)`: closes the record and the open PR.
- While the record of the session holds `portfolio: <folder>`, the coder can write only to that folder, no approval of an item is needed, and its run does not count among the roles of the item.
- The stage `PORTFOLIO_UPDATING` comes after the release and before `COMPLETED`.

- [x] Tests: `a release that is out leads to the portfolio, and the merge there to the end`, `the update is prepared once and continued after an interruption`, `what an earlier session has pushed is sent without another run`, `what the site has changed too is settled before it is sent`, `the coder writes only in the copy`, `what may not be sent stays open`, `nothing that stands in the copy runs on this computer`, `nobody works in the copy while it is being sent`, `another release moves the open pull request on`, `a finding of the review goes back to the coder, and a closed pull request to the user`, `a private project shows up only when its settings say so`, `the portfolio shows only a release that was validated`, `the stage of an item shows although the portfolio cannot be read`, `the user may leave a release out` and four more small tests.
- [x] It is written, the tests pass, it is committed.

## Task 5: refactoring

**Files:** `scripts/refactor.mjs`, `scripts/branches.mjs`, `scripts/pulls.mjs`, `scripts/extras.mjs`, `scripts/flow.mjs`, `scripts/policy.mjs`, `scripts/approval.mjs`, `scripts/items.mjs`, `skills/refactor/SKILL.md`, `roles/orchestrator.md`, `roles/refactor.md`; their tests

**Interface:**

- `aw refactor start [branch] [--scheduled]`: opens a new branch from the latest default branch if the role is on and the working copy is clean. In the cloud the branch is called `claude/refactor-<day>`, on the computer `refactor/<day>`. If there is an open refactoring PR, no new one starts, and it changes to that branch. With `--scheduled` it starts only if the setting is `scheduled`; if the open PR waits for GitHub or the user for its next step, it stops.
- `aw refactor pr <title>`: sends the branch, opens or updates the PR, open for review. The PR has no record of an item, and that is why the gate leaves it to you.
- `aw refactor wait`: waits until it is no longer the turn of GitHub. `aw refactor`: shows the state of the role and the open PR.
- The refactor role starts only on the branch this command opened. It works on no item, so the records on this computer count its tries; `aw retry refactor` lifts the limit.
- `requireIdle(project, name)` (`branches.mjs`): every command that changes the branch stops while a role works in the copy. `alone` (`runs.mjs`) puts these commands and the starts of roles in a queue.
- The skill tells which setting and which scheduled task the three sentences ("switch it on", "run it every week", "stop it") change. The task is called `agent-workflow refactor: <owner>/<repository>`, so it is not created a second time. To stop is to pause the task; its history stays.

- [x] Tests: `nothing starts while the role is off`, `a refactoring gets a branch of its own`, `an open refactoring holds up the next one`, `the role works only on that branch`, `its pull request names no work item, so the merge is up to the user`, `a refactoring that was broken off goes on where it was`, `a role that keeps failing waits for the user, also without an item`, `nobody changes the branch under a role that is at work`.
- [x] It is written, the tests pass, it is committed.

## Task 6: a new repository

It is in section 3 of the design and was missed in the earlier plans.

**Files:** `scripts/policy.mjs`, `skills/setup/SKILL.md`, `roles/orchestrator.md`, `docs/installation.md`, `docs/usage.md`; their tests

- Only the orchestrator runs the command that creates a repository; every time the hook asks you and shows its name and who can see it. If one of the two is not written out in the command, the command does not run.
- The new repository is created empty, and the files of this project do not go there. The system is set up there in a new session.
- If the permission is not enough, the skill gives the link to the form on GitHub with the name filled in. In the cloud there is a tool of its own for this.

- [x] Tests: `a new repository is made only after the user agreed to its name and to who can see it`.
- [x] It is written, the tests pass, it is committed.

## Task 7: texts and evidence

- [x] The workflow commits the files of a writing role that was moved to Codex. Tests: `what a role has written with Codex is committed by the workflow`, `a writing role that Codex runs learns that the workflow commits for it`.
- [x] The instructions of the orchestrator, the skill `setup`, the design and all tests agree with the last state.
- [x] Scenario 9: a documentation commit in a small project with the real `mint`; a broken page is not committed.
- [x] Scenario 10: from start to end with a local portfolio repository. A PR in the real repository comes in step 6, after you were asked.
- [x] Scenario 11: a role that is off starts neither by hand nor in a scheduled run.
- [x] Scenario 12: a real scheduled task is created, seen in the list and removed at the end of the trial.

### Evidence (27 December 2026)

In the trials GitHub and Codex were stand-ins, and the starts and ends of roles were played with events given to the hook. What was real stands in each row. That roles work in a real session is tried in step 6.

| Scenario | What was real | Result |
|---|---|---|
| 9 | `mint` 4.3.202, Git | A page with a tag that was not closed (`docs/siralama.md:8: Expected a closing tag for <Note>`) and a link to a page that does not exist (`found 1 broken links`) were not committed. The corrected page was committed as `docs: update the documentation of #12`, and the item went on to the step `aw pr 12 ready` |
| 10 | A copy of the portfolio site at b0e9563; its own commands `npm ci`, `npm run build` and `npm run test` | The coder could write only to the copy, `git push` was refused. The three commands of the site passed in the copy in 70 seconds, and the PR was opened. On that day `aw portfolio send` ran the commands; now the coder and the checks of the site on GitHub do. When the review was clean, the merge was left to the user; after it the record was closed and the item completed. In a second release that changed nothing on the site the command did not say what to do; the message and the skill were corrected |
| 11 | The list of tasks in the account | There is no refactoring task. `aw refactor start` and `aw refactor start --scheduled` ended with 1, the hook did not start the role, no branch was opened |
| 12 | A scheduled task on claude.ai | `agent-workflow refactor: ErgunKargun/agent-workflow (deneme)` was created for every Saturday at 04:17, read, paused and deleted. It never ran. Only the earlier tasks stayed in the list |
