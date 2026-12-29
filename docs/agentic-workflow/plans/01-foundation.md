# Step 1: foundation

> Work: with `superpowers:executing-plans`, task by task. The boxes show the progress.

**Goal:** The tag `v1` that the projects use exists, `master` is protected, and CI is a base that can be trusted.

**Approach:** The behaviour of the code does not change. CI runs on three operating systems, its result comes together in a single job `check`, and the rule for `master` requires that job. The ruleset is a template file that is installed in projects as well.

**Used:** GitHub Actions, GitHub rulesets, the test runner of Node.

**Design:** [design.md](../design.md), sections 7 and 16.

## General limits

- No dependency is added.
- Nothing is pushed to `master` directly, not even to try something.
- The required check keeps the name `check`; `line` and `line-server` use the same name.
- Actions of others are written with their full commit, and the version stands next to it as a comment.
- Nobody can bypass the ruleset, and the number of required approvals is zero.

## What could be overlooked

1. GitHub counts a required check that was skipped as passed. When one operating system fails, `check` must fail and not be skipped.
2. If line endings change on Windows, tests that compare texts break. The repository has to use LF everywhere.
3. If the rule waits for a job name that CI does not have, no PR can be merged.
4. If `v1` is put on the wrong commit, every project that uses it is affected.
5. If pinned actions are not updated, security fixes are missed.

## Task 1: CI and pinned actions

**Files:** `.github/workflows/ci.yml`, `.github/dependabot.yml`, `.gitattributes`, `test/workflows.test.mjs`

- [x] The test is written first: `every third-party action is pinned to a full commit`. In every `uses:` line in `.github/workflows/` and `templates/`, actions other than `ErgunKargun/agent-workflow` carry a commit of 40 digits. It has to fail with today's `@v4` lines.
- [x] The job `test` runs on Ubuntu (Node 22 and 24), Windows (Node 24) and macOS (Node 24). `actions/checkout` v7.0.1 `3d3c42e5aac5ba805825da76410c181273ba90b1`, `actions/setup-node` v7.2.0 `8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce`.
- [x] The job `check` always runs, with `if: always()`, and passes only if the result of `test` is `success` (point 1).
- [x] `* text=auto eol=lf` in `.gitattributes` (point 2). Dependabot collects the actions in a single PR once a week (point 5).
- [x] `npm test` passes, it is committed. CI of the PR is green in all four environments.

## Task 2: the rule for `master`

**Files:** `templates/ruleset.json`, `skills/pr-loop/SKILL.md`, `README.md`, `test/workflows.test.mjs`

- [x] The test is written first: the required check of the ruleset is the job `check` in `ci.yml` that carries `if: always()` (point 3); its source is GitHub Actions (`integration_id` 15368); `bypass_actors` is empty.
- [x] The rules: deletion and force pushes are forbidden, a PR is required, every conversation is resolved, `check` has passed. They apply to the default branch (`~DEFAULT_BRANCH`).
- [x] The steps of the installation are added to the skill and the README. It is committed.
- [ ] The ruleset is set up in this repository. The cloud session has no permission for that (a try through the API returned 403), so the user imports the file.
- [ ] Evidence: `gh api repos/ErgunKargun/agent-workflow/rules/branches/master` shows the four rules.

## Task 3: the gate of this repository

**Files:** `.github/workflows/review-gate.yml`, `.github/workflows/ci.yml`, `test/workflows.test.mjs`

- [x] The test is written first: `the gate of this repository is a fixed commit and waits for its CI`.
- [x] The gate is pinned to the commit `e80775dacb40c1d55d717064fbbd414c99f72672` that the projects use today. So a PR that changes the gate is not judged by its own change.
- [x] A merge by the gate starts no other workflow, so `ci.yml` can also be started by hand, and the gate runs it on `master` after a merge.
- [ ] The gate starts to work when it is on `master`, so the user merges this PR. Evidence: `github-actions[bot]` merges the PR of step 2.

## Task 4: the tag `v1`

- [ ] The tag is put on the commit `e80775dacb40c1d55d717064fbbd414c99f72672` (point 4). Reason: `line` and `line-server` use this commit. The way to a merge worked in PR 1 of `line-server` with the commit before it; the only difference between them is the part that reads the summary of Codex, and that part decided correctly with the real summary in PR 2 of this repository.
- [ ] The cloud session cannot send tags, so the user runs the commands.
- [ ] Evidence: `git ls-remote origin refs/tags/v1` shows the same commit.
