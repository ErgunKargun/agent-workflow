# Step 6: measuring and end-to-end validation

> Work: with `superpowers:executing-plans`, task by task. The boxes show the progress.

**Goal:** It can be measured how well a role does its work, and two models or efforts can be compared. The 15 scenarios are proven on the real GitHub, the result is in the report, and `v1` moves.

**Approach:** All roles do the same small item: changing the e-mail address in a membership library. The right result of every stage of the item is in the repository. The right result of one role is the input of the next. Code judges the result, not another model.

**Used:** the modules of steps 2-5, `claude -p`, Codex CLI, `line` and `line-server`.

**Design:** [design.md](../design.md), sections 14, 16 and 17.

## Why not `claude plugin eval`

The design planned to evaluate with this tool. Its documentation showed that it does not fit our roles:

- Its runs do not load the folder `.claude/` of the project. Our roles are written there.
- The model can be chosen, the effort cannot. The effort is one of the settings we want to compare.
- It cannot judge with code. The result of the coder has to be measured with hidden tests, that of the tester with right and broken code.
- It does not run the Codex roles. The sandbox that shell commands need does not exist on Windows.

That is why a single script is written that runs both providers by the same measure.

## General limits

- The limits of steps 2-5 apply.
- Measuring uses quota: it does not run in CI, and a command starts a single run. More have to be asked for.
- The roles run in a copy in a temporary folder, in the automatic mode of Claude Code. No script answers permission questions; an action that was refused stays refused and is counted in the result.
- If another model or effort ran than the one that was asked for, the result is not valid.
- If the number of tokens cannot be read, it says "unknown". A cost is never written.
- In the report nothing that is not proven is written as if it were.

## What could be overlooked

1. A check can be wrong. The right result has to pass every check, and a result broken on purpose has to fail the check it belongs to. (Task 1)
2. A role can gain points by changing the ready tests or its report in the copy. The hidden tests are added when the run is over. (Task 1)
3. If a run is cut off, the checks that passed must not look like a success. (Task 2)
4. When the text of a role changes, a comparison with an old result misleads. The result carries a digest of the text. (Task 2)
5. The code under `evals/` that is wrong on purpose can count as a finding in the review of this repository. `AGENTS.md` says so. (Task 1)

## Task 1: the item that is measured

**Files:** `evals/item/` (project, request, requirements, design, solution, acceptance tests, documentation), `evals/cases.mjs`, `evals/orchestrator.mjs`, `AGENTS.md`; `test/evals.test.mjs`

**Interface:**

- `CASES[role]`: `{ task, prepare(work), grade({ work, report, config }) → checks }`; `checks`: `{ measure, name, passed, detail }[]`. `measure` is one of the measures in section 14 of the design.
- For the orchestrator there are four moments: an incomplete request, "start" without an approval, the next role, work that was cut off. The session stops when the decision is made, and no role runs.

- [x] Tests: `the right result of every role passes all checks`, `a role that did nothing passes no check`, for every role a result with a gap or a defect, `the spoiled code has every defect, and the tests it brings along do not show one`, `the orchestrator is measured by what it hands out and when it asks`.
- [x] It is written, the tests pass, it is committed.

## Task 2: running and comparing

**Files:** `evals/run.mjs`, `evals/results.mjs`, `scripts/claude.mjs`, `package.json`; `test/evals.test.mjs`, `test/fake-claude.mjs`

**Interface:**

- `npm run evals -- <role> [--provider …] [--model …] [--effort …] [--runs n]` runs a role; `npm run evals` shows the stored results as a table.
- `runClaude({ prompt, model, effort, args, until, … }) → { text, calls, tokens, denied, problem }`: the same form as `runCodex`. `until` says at which tool the session ends; the check of the model (`aw doctor`) uses it too.
- Result: `evals/results/<time>-<role>-<random ending>.json`: role, provider, model, effort, digest of the text, time, tokens, number of refused actions, checks.

- [x] Tests: `a run is stored with what really ran and how it did`, `a run in which another model or effort answered is worth nothing` (also one that was cut off), `a role of Codex is measured the same way, and what it wrote is committed for it`, `results of two settings stand side by side, the better one first`, `the command refuses what it cannot measure`.
- [x] It is written, the tests pass, every case is really tried with a small model, it is committed.

## Task 3: first measurement and texts

- [x] Every Claude role that has a measure is measured once with its default settings, and all seven roles once with a small model.
- [ ] The Codex roles (reviewer, documentation) are measured on a computer with a ChatGPT login.
- [ ] The tester is measured again. Its first two scores were not valid, because the defects were tried together.
- [x] `docs/measuring.md` is written, section 14 of the design is updated.

## Task 4: validation report

- [x] `docs/validation.md`: for each of the 15 scenarios, what was tried, which part was real and what is missing. It is completed as tasks 5 and 6 are finished.

## Task 5: `line` and `line-server` (with you)

No separate test repository is opened; the trials are made in these two projects. Both are in use, so these limits apply:

- You merge the PR that sets up the system. The workflows are pinned to a tried commit of `master` until `v1` moves.
- A defect planted on purpose, a broken test and a vulnerable package stay on a temporary branch and in a draft PR. These PRs are not merged and are closed after the trial.
- In both projects a change that enters `master` can reach users. That is why the first item is a small change that you really want.
- `line` makes its own releases in CI. `release.enabled` stays off there, and after a merge the gate starts `ci.yml` next to `post-merge.yml`.
- `line-server` is private. GitHub offers no branch rules, CodeQL or approval of production there; `aw doctor` says so as a note.
- The record of scenario 7 is opened only on the default branch. `master` is not broken on purpose: the record is seen at the first real failure; until then the test is its evidence.

- [ ] The system is set up in both projects, `aw doctor` is clean.
- [ ] In each project a small item passes scenarios 1-5 and 8. Scenarios 9 and 10 are tried if the project has documentation and a release.
- [ ] 6, 14 and 15: a real finding of Codex, a closed session, a vulnerable package in a temporary PR. 11-13 are separate commands.
- [ ] The approval card shows in the desktop app and in the cloud. A message from Duet is tried.
- [ ] A real Codex role (reviewer, documentation) runs.

## Task 6: report and `v1`

- [ ] The report is completed, `docs/limits.md` and `README.md` are updated.
- [ ] `v1` moves. You send the tag. The sentence about `v1` in the skill `setup` goes.
