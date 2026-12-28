---
name: setup
description: Use when asked to set up the agent review workflow (agent-workflow) in a repository, to switch on its roles and work items (the `aw` command), to put right what `aw doctor` reports, or when the work needs a new GitHub repository.
---

# Set up a repository

There are two sizes. **The gate alone** merges a pull request once Codex found nothing in it and the checks are green. **With the roles** the main session also becomes an orchestrator that hands approved work items to roles with fixed models, and the gate asks for the approved documents and their tests as well. Ask the user which one they want if they have not said it.

`aw` stands for `node "${CLAUDE_PLUGIN_ROOT}/scripts/aw.mjs"`, and `templates/` for that folder of the plugin.

## A new repository

Only when the user asks for one or the approved design needs one.

1. Ask the user for its name and who may see it. Suggest private unless they want it public, and say what follows: in a public one everybody can read the work items; in a private one branch rules need a paid plan and there is no CodeQL.
2. Make it with nothing but a README, so that it has a default branch:
   - On a computer: `gh repo create NAME --private --add-readme` (or `--public`) with a `--description`. The user confirms the name and the visibility once more.
   - In a cloud session: the tool `offer_new_repository`. The user makes the repository in the form it shows; then add it to the session.
   - If GitHub refuses, their key may not make repositories. Give them the form with the answers filled in, and ask them to switch on "Add README": `https://github.com/new?name=NAME&visibility=private`
3. Its default branch gets the name the user has chosen under https://github.com/settings/repositories. The workflow works with any name.
4. If their key reaches only selected repositories, they add the new one to it: https://github.com/settings/personal-access-tokens
5. Set it up as below in a session of its own, because a session keeps the rules of the project it was started in. The user opens one in the clone, or in the cloud with the new repository, and says "agent-workflow'u bu projeye kur".

## The gate alone

1. Read the repository. Find its CI workflow, the job that must pass, and its default branch.
2. Copy `templates/review-gate.yml` and `templates/label.yml` to `.github/workflows/`. Set the CI workflow's name under `workflow_run`, beside `Label`, the job name in `required-check`, and the workflow to start after a merge in `after-merge` (it needs a `workflow_dispatch` trigger). Without CI, add it first.
3. Append `templates/AGENTS.review.md` to the root `AGENTS.md`. Under it, add the few rules only this project has. Create `CLAUDE.md` with `@AGENTS.md` if there is none.
4. Open this as a pull request. A person merges it, because it sets the rules.
5. Protect the default branch with `templates/ruleset.json`. Put the name of the job that must pass in `context`. Give the user the file to import under Settings > Rulesets > New ruleset > Import a ruleset, unless they asked you to create it. Never loosen this rule to get a merge through.
6. Tell the user to connect the repository in Codex settings and turn on automatic review for every push.

## With the roles

The system has not yet taken a work item through a real project from start to finish. Tell the user so, and suggest a small first item. The tag `v1` does not have all of its actions yet either: where `aw init` has written `@v1` behind `ErgunKargun/agent-workflow`, write the full number of the newest commit of its `master`.

1. On a new branch run `aw init`. It adds the files that are missing, keeps the ones that are there, and names what is left to do.
2. Put the project's own commands into `ci.yml` and `post-merge.yml`: build, lint, types and the quick tests into the first, all tests into the second. The tests leave JUnit reports, because the criteria of a work item are looked up there.
3. If the project has a CI of its own, keep it, and keep its name in `after-merge` beside `post-merge.yml` when versions come out of it. Add the jobs `security` and `acceptance` from `templates/ci.yml`, and upload its test reports as an artifact named `junit`. The names of the jobs that must pass stand under `checks` in `.agentic/config.json`.
4. Ask the user whether the portfolio should show this project. A public one is shown unless `portfolio.enabled` is `false` in `.agentic/config.json`, a private one only when it is `true` there.
5. If versions of this project come out in another way, set `release.enabled` to `false` there. Leave `release.production` off; the skill `agent-workflow:release` tells what it needs.
6. Open a pull request. A person merges it, because it sets the rules. New sessions use the roles from then on.
7. Run `aw doctor` after the merge and show the user what it reports. Three things on GitHub are theirs to do:
   - Protect the default branch: `aw ruleset` prints the file for Settings > Rulesets > New ruleset > Import a ruleset. A private repository needs a paid plan for it.
   - Switch on code scanning in a public repository: Settings > Advanced Security > CodeQL analysis > Set up > Default.
   - Connect the repository in Codex settings and turn on automatic review for every push.
