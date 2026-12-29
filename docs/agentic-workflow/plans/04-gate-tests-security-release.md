# Step 4: gate, tests, security and release

> Work: with `superpowers:executing-plans`, task by task. The boxes show the progress.

**Goal:** Nothing is merged that is not approved or whose acceptance criteria are not proven by a test. What breaks after the merge is put on record, and no release comes out before it is corrected.

**Approach:** The rules are in pure functions; `aw` and GitHub Actions use the same ones. On the side of Actions there are the gate and four small actions: `acceptance`, `security`, `post-merge` and `release`. Projects call them with the tag `v1`.

**Used:** the modules of steps 2 and 3, OSV-Scanner 2.8.1, gitleaks 8.30.1, CodeQL.

**Design:** [design.md](../design.md), sections 7, 8, 9 and 12; scenarios 6, 7, 8 and 15.

## Verified by trying

- Node, Vitest and Playwright write a JUnit report. For nested tests Node writes the outer test as a `testsuite` and does not show the outer test's own failure in the report; the command still ends with 1. That is why `acceptance` alone is not enough and `check` is needed too.
- With an invalid range of commits gitleaks writes "no leaks found" and ends with 0. The range has to be checked first, and a line with an error has to count as a failure.
- When OSV-Scanner cannot reach the network, it writes an empty result file and ends with 127. It tells of a broken lock file only in a line with an error if there is another finding.
- About 750 of the npm entries in OSV have no score; their level is only in the field `database_specific.severity`. The entries about malicious packages (`MAL-`) have neither.
- The request that starts a workflow (`dispatches`) reaches GitHub from a cloud session. The settings of the environments (`environments`) cannot be read from the cloud.
- A merge made with `GITHUB_TOKEN` does not start a workflow for `push`, but it can start one with `workflow_dispatch`.

## General limits

- The limits of steps 2 and 3 apply.
- In a project without `.agentic/config.json` the gate works as it does today. The only difference is in the protected files: `.claude/`, `.agentic/config.json` and the files with exceptions of the scanners (`.gitleaks.toml`, `.gitleaksignore`, `osv-scanner.toml`).
- The side of Actions reads the settings from the default branch. If they are wrong, the gate merges nothing.
- A scanner that is downloaded is pinned to its version and SHA-256; a file that does not match is not run.
- A secret that was found is never written into a log, a summary or an issue.
- A merge, a release and production are not repeated by themselves.

## What could be overlooked

1. The description of a PR can name another item. If the branch in the record of the item is not the branch of the PR, the gate has to wait. (Task 1)
2. A test `AC-12-10` can pass while there is no test `AC-12-1`. The criterion must not count as met. (Task 2)
3. The name of a test can hold XML marks, and the text of an error a line that looks like a test. The report must not be misread. (Task 2)
4. A scanner can look clean although it could not run. The check has to fail. (Task 3)
5. The same failure can show in two runs. No second issue may be opened. (Task 4)
6. `master` can move on while the card is open. An approval for the old commit must not release the new one. (Task 5)
7. If the environment `production` was never set up, GitHub creates it without protection. The release must not start then. (Task 5)

## Task 1: settings and gate

**Files:** `defaults.json`, `scripts/config.mjs`, `scripts/project.mjs`, `scripts/record.mjs`, `decide.mjs`, `gate.mjs`, `actions/hub.mjs`, `action.yml`; their tests

**Interface:**

- New settings and their defaults: `checks: ["check", "security", "acceptance"]`, `security.blockAt: "high"`, `release.enabled: true`, `release.production: false`, `release.rollback: "docs/rollback.md"`. They can be written only for the whole project, not in the sections `local` and `cloud`.
- `project.rules`: the settings without the temporary ones. The stage uses them, because the workflows on GitHub do not know the temporary settings.
- `linkOf(text) → number | null`: the first line `Work item: #12` in the text.
- `toWork(issue, owner)`: moves from `work.mjs` to `record.mjs`, both sides use it.
- `itemProblem({ item, branch, files }, documentation) → { code, reason } | null`: the codes are `none`, `other`, `unreadable`, `closed`, `blocked`, `branch`, `unapproved`, `documents`, `docs`. `item`: `{ number, known, open, record, documents: { requirements, design }, debt }`. The stage uses the same function.
- `missingRoles({ number, record, debt }) → string[]`: the roles that have not finished with today's version of the approved documents. Both the stage and the gate use it.
- `rolesProblem({ item }) → { code: 'roles', reason } | null`: the gate waits if a role is missing.
- `decide(pr, { reviewer, checks, maxRounds, documentation })`: without `pr.item` the condition about the item is not asked. `ask` for `none` and `other`, `wait` for the others.
- `actions/hub.mjs`: `api`, `all`, `input`, `fileAt(path, ref)`, `readSettings(branch) → config | null`.

- [x] Tests: `a project without settings is judged as before`, `every check the settings name has to pass`, `a pull request without a work item goes to a person`, `a work item without a valid approval waits`, `another text on the branch than the approved one waits`, `a pull request of another branch than the item's waits`, `documentation the design asks for has to be there or be owed`, `waits for every role that has not worked with the approved documents`, `settings that cannot be read merge nothing`, `the settings of the workflows cannot differ by environment`.
- [x] It is written, the tests pass, it is committed.

## Task 2: `acceptance`

**Files:** `scripts/junit.mjs`, `scripts/criteria.mjs`, `scripts/documents.mjs`, `actions/acceptance/`, `actions/reports.mjs`, `actions/output.mjs`; their tests

**Interface:**

- `readJUnit(text) → { name, suites, result }[]`: `result` is `passed`, `failed` or `skipped`. A broken report is an error.
- `readRequirements(...)` also returns `criteria: { id, requirements, marks }[]`.
- `judge(criteria, tests, mark) → { id, requirements, marks, result, tests }[]`: `result` is `passed`, `failed`, `skipped`, `missing`, `manual` or `later`. A test belongs to a criterion if the number of the criterion is in its name or in the names above it. For languages that cannot write `-` in a name, `AC_12_1` counts too.
- `verification.json`: `{ version: 1, repository, commit, pull, workItem, run, result, problems, criteria, checks }`. `result` is `passed`, `failed` or `not-applicable`.

**Rules**

- Every criterion marked `[test]` needs a test that passes and none that fails.
- In a PR without the record of an item the result is `not-applicable` and the check passes. If the record cannot be read, or the item is not approved, closed or belongs to another branch, the check fails.

- [x] Tests: `reads the reports of Node, Vitest and Playwright`, `a report that is cut off is an error`, `text that looks like a test is none`, `a criterion needs a test of its own number`, `one failed test is enough to fail a criterion`, `a criterion that nobody tests is missing`, `writes the report and fails the job when a criterion is open`, `does not apply without a work item`.
- [x] It is written, the tests pass, it is committed.

## Task 3: `security`

**Files:** `scripts/scan.mjs`, `actions/security/`; their tests

**Interface:**

- `readOsv(report, blockAt) → { id, package, version, source, level, fixed, blocks }[]`: the level comes from the score, or else from the field `database_specific.severity`. Without either it blocks.
- `readLeaks(report) → { file, line, rule, commit }[]`: every finding blocks.
- `scan({ tools, root, range, blockAt }) → { findings, leaks, problems }`: `problems` are cases in which the scanner itself could not work, and they make the check fail.
- `actions/security/tools.json`: address and SHA-256 for Linux x64 and arm64.

**Rules**

- A lock file that is in `.gitignore` but also in the repository is scanned too. A line that was added by hand in a merge commit and a file that Git takes for binary are read for secrets too. All three were tried with the real tools; without extra options they were missed.
- In a PR only the commits of the PR are scanned for secrets, otherwise the files as they are today. `gitleaks:allow` in a line does not count.
- CodeQL is a separate job in the template for projects and runs only in a public repository.

- [x] Tests: `a finding at or above the limit blocks`, `a finding without any level blocks`, `a scanner that did not finish is a problem, not a clean result`, `an unknown range of commits is a problem`, `a secret is never repeated`, `a download with another content is not run`.
- [x] It is written, the tests pass, it is committed.

## Task 4: after the merge

**Files:** `scripts/defect.mjs`, `scripts/after.mjs`, `scripts/repair.mjs`, `scripts/stage.mjs`, `scripts/work.mjs`, `scripts/flow.mjs`, `scripts/items.mjs`, `actions/post-merge/`; their tests

**Interface:**

- `failuresOf({ jobs, reported, tests, problems, criteria }) → { name, criterion, item? }[]`
- `compare(failures, issues) → { fresh, known, gone }`: new failures, records whose failure is still there, records whose failure is gone.
- `report(failures, { item, pull, commit, run, criteria }) → { title, body }`
- `readAfter(project, number, pull) → { tests: { state, url }, defects, debts, others }`
- A new field in the record: `fixes: { number, label, since, pull, head }`. It shows the next branch of a merged item.
- `aw test <no>`, `aw fix <no> <record> [branch]`, `aw debt <no> <reason>`, `aw defect <no> <title>`.

**Rules**

- `post-merge` runs on `master`. A test that failed, a job that failed and a criterion marked `[post-merge]` without a test are written into a single `defect` record per item.
- The run that sees the failure corrected closes the record: the same test passed, the same job succeeded or the same report was read. That the failure no longer shows is not enough, because its test may have been skipped or removed. Only a run on the last commit of `master` whose tests ran to the end can do this. `Fixes #15` is not written into the PR, because GitHub would close the record before the tests.
- No test shows missing documentation or a defect found by hand. The merge of the PR that corrects it closes that record.
- `aw fix` asks for no new approval. The branch starts at the latest `master`, a line that names the corrected record is added to the PR, and the earlier runs of the roles do not count.
- While a correction is under way, the `[post-merge]` criteria of the item stay due.
- `aw done` works only while the stage is COMPLETED.

- [x] Tests: `a failure that is on record is not reported again`, `a record stays open when its test was skipped, renamed or taken out`, `a run proves only what it has seen in order`, `a job that failed without a test is a failure too`, `a criterion for after the merge needs its test there`, `the stage follows the tests after the merge`, `a defect leads to a new branch without a new approval`, `a debt of documentation needs only the documentation role`, `an item with an open step cannot be closed`, `a criterion stays due while its correction is under way`, `what the user finds after the merge becomes a record like any other`, `a session with one branch uses it again after the merge`.
- [x] It is written, the tests pass, it is committed.

## Task 5: check by hand and release

**Files:** `scripts/cards.mjs`, `scripts/approval.mjs`, `scripts/release.mjs`, `scripts/after.mjs`, `scripts/stage.mjs`, `scripts/flow.mjs`, `scripts/hook.mjs`, `scripts/policy.mjs`, `actions/release/`; their tests

**Interface:**

- `cards.mjs`: the common way of all cards. Each kind has four functions: `prepare`, `show`, `approve`, `decline`. The kinds: `requirements`, `design`, `small`, `manual`, `release`.
- `aw card <no> manual`: asks about the criteria marked `[manual]` on a card. The approval is written into the record with the fingerprint of the requirements and the merged commit.
- `aw release`: shows the items in the release, what holds it up and the suggested number. `aw release 1.4.0`: prepares the card.
- `hubOf(project)` and `hub` in `actions/hub.mjs`: `{ owner, get, all }` in the same form. So the code for the release and for what comes after the merge works both in a session and in a workflow.
- `readRelease(hub, branch) → { commit, last, records, tests, items, unreadable, security }`, `releaseProblems(facts, { version, commit }, settings) → string[]`: `aw`, the hook and the action use the same functions.
- `productionProblems({ owner, isPrivate, environment, rollback }, settings) → string[]`: only the action.
- `notesOf(changelog, version) → string | null`: the section of the release in `CHANGELOG.md`, or else the section "Unreleased" (its Turkish names count too). GitHub's list of PRs is always added.
- A new field in the record of a role, `commit`: the commit the role saw at its start, without other changes on top.
- `aw resume <no>` on a merged item changes to the last state of the default branch. Only roles that cannot write start there.
- `aw test` takes no number; the tests always run on the last commit of the default branch.
- Input of the action `release`: `version`, `commit`. Output: `tag`, `production`.

**Rules**

- When the card is approved, the hook starts the workflow `release.yml` with the version and the commit. The hook closes every other way.
- The commit has to be the last one of `master`, `post-merge` has to pass on it, there may be no open `defect` or `docs-debt`, the security role has to have looked at that commit, and no criterion to be checked by hand may be left.
- The conditions are read again when the card opens, when it is approved and in the workflow.
- Only the owner of the repository can start the workflow, and only from the default branch. A release that exists is not made again, and a tag does not move.
- For production the repository has to be public, the environment `production` needs somebody who approves, administrators may not bypass the protection, and the document for going back has to be in the repository. If one is missing, there is no release either.
- An item of the type `chore` or `docs` waits for no release.

- [x] Tests: `a release needs the newest commit, its tests and no open defect`, `an answer for an older commit releases nothing`, `only the card starts the release`, `a release that exists is not made again`, `production needs a protected environment and a written way back`, `the notes come from the changelog`, `criteria checked by hand need the user's word`.
- [x] It is written, the tests pass, it is committed.

## Task 6: installation and texts

**Files:** `templates/` (`ci.yml`, `post-merge.yml`, `release.yml`, `dependabot.yml`, `pull_request_template.md`, `review-gate.yml`, `AGENTS.review.md`), `scripts/workflows.mjs`, `scripts/init.mjs`, `scripts/doctor.mjs`, `scripts/aw.mjs`, `actions/release/` (output `rollback`), `skills/setup/`, `skills/release/`, `roles/`, `README.md`, `design.md`, `.github/workflows/ci.yml`; their tests

**Interface:**

- `readWorkflows(root, commit?) → { [name]: text }`: the workflows of the working copy or of a commit.
- `workflowProblems(files, { checks, release }) → string[]`: `aw init` uses the same check for the working copy that `aw doctor` uses for the default branch.
- `rulesetFor(checks)`, `ruleProblems(rules, checks) → string[]`.

**Rules**

- `aw init` adds missing workflows, does not change one that is there and says what is still missing. If the gate or the job `check` is in a file with another name, no second one is added.
- `aw ruleset`: prints the ruleset for `master` with the `checks` of the project.
- `aw doctor`: checks the workflows on the default branch, the `junit` output, the active ruleset and CodeQL. If the plan of GitHub or the key does not allow it, that is no fault, and it says why.
- A required job counts only if it is in a workflow that runs on PRs.
- In CI of this repository the jobs `security` and `acceptance` run with its own actions.
- No separate workflow is written for CodeQL; GitHub's ready setup is used: it finds the languages of the project itself and needs no build step and no update of an action.

- [x] Tests: `init adds the workflows and keeps the project's own`, `the rule on the default branch waits for every check and nobody can bypass it`, `names what keeps the workflows of a project from working together`, `doctor names what is missing on GitHub`, `every third-party action is pinned to a full commit` (also covers the files of the actions).
- [x] It is written, the tests pass, it is committed.

## Task 7: evidence

- [ ] In Actions: the four jobs pass on a real runner in a PR of this repository.
- [ ] Scenario 8 in a real project: an approved and tested PR is merged by itself, `post-merge` starts.
- [ ] Scenario 6 in a real project: a finding of Codex is corrected, the checks run again.
- [ ] Scenario 7 in a real project: a broken test opens a `defect` record, it is corrected with `aw fix`, no second record is opened.
- [ ] Scenario 15 in a real project: a package with a known vulnerability stops the merge.
- [ ] A release in a real project: card, tag and GitHub release; a stop at an environment `production` without protection.
