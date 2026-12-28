---
name: pr-loop
description: Use when work should go through a pull request that another agent reviews, when review findings arrive on such a pull request, or when asked to set up the agent review workflow (agent-workflow) or its roles (the `aw` command) in a repository.
---

# Pull request loop

One agent writes, another reviews, and a small GitHub Action merges. The writer never merges and never approves.

## Work on a change

1. Branch from the default branch. One branch does one job. Follow the repository's `AGENTS.md`.
2. Run the repository's full check, push, open a pull request, and subscribe to its activity if you can.
3. For every finding: trace it in the code first. If it is real, write the failing test, fix it, push, reply with the commit, and resolve the thread. If it is wrong, reply with the reason you traced and resolve the thread. A security finding you disagree with stays open for the user.
4. If the reviewer has not started 15 minutes after the pull request was ready for review, comment `@codex review` once.
5. After ten rounds without a clean result, stop and tell the user what is still disputed.

In a project with roles the orchestrator hands the findings to the coder, who does step 3. The orchestrator waits with `aw wait`.

The gate merges when the reviewer found nothing in the latest commit, all checks are green and no thread is open. It asks a person instead when a pull request changes `.github/`, `AGENTS.md`, `CLAUDE.md` or `LICENSE`. The `hold` label stops it. Never weaken a test, a rule or the gate to get through.

## Set up a repository

1. Read the repository. Find its CI workflow, the job that must pass, and its default branch.
2. Copy `templates/review-gate.yml` to `.github/workflows/`. Set the CI workflow's name under `workflow_run`, the job name in `required-check`, and the workflow to start after a merge in `after-merge` (it needs a `workflow_dispatch` trigger). Without CI, add it first.
3. Append `templates/AGENTS.review.md` to the root `AGENTS.md`. Under it, add the few rules only this project has. Create `CLAUDE.md` with `@AGENTS.md` if there is none.
4. Open this as a pull request. A person merges it, because it sets the rules.
5. Protect the default branch with `templates/ruleset.json`. Put the name of the job that must pass in `context`. Give the user the file to import under Settings > Rulesets > New ruleset > Import a ruleset, unless they asked you to create it. Never loosen this rule to get a merge through.
6. Tell the user to connect the repository in Codex settings and turn on automatic review for every push.

## Switch on the roles

With `.agentic/config.json` on the default branch, the main session becomes an orchestrator that hands work to roles with fixed models. Do this only when the user asks for the roles.

The system has not run in a real project yet, so tell the user to use a trial project for now.

1. In the project run `node "${CLAUDE_PLUGIN_ROOT}/scripts/aw.mjs" init`. It adds two files and changes nothing that is there.
2. Run the same command with `doctor` and show the user what it reports.
3. Open the two files as a pull request. A person merges it. New sessions use the roles from then on.
