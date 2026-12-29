# Step 2: settings and roles

> Work: with `superpowers:executing-plans`, task by task. The boxes show the progress.

**Goal:** Ten roles work with the model, the effort and the permissions in the settings of the project, and a run that differs from the settings does not go unnoticed.

**Approach:** The code that decides is in pure functions and is proven by tests. The hooks are a thin shell that calls these functions. Claude roles run through subagent files that are written from the settings, Codex roles through an adapter for `codex exec`.

**Used:** Node 22 or newer (without dependencies), Git, Claude Code 2.1.345 or newer, Codex CLI.

**Design:** [design.md](../design.md), sections 4, 5, 12 and 13.

## General limits

- No dependency is added. The same command works on Windows, macOS and Linux.
- The settings are read from the default branch of the project (`origin/master`). They stay in force even if the file changes in the working copy. In a project without a remote the working copy is read.
- If the default branch has no `.agentic/config.json`, the hooks end without doing anything.
- Settings that cannot be read or are invalid, an unknown role, another model and missing information about an approval all mean "do not start".
- The name of a model is written in full (`claude-opus-5-6`). Short names such as `opus` are refused, because the version behind them changes.
- The record of approvals comes in step 3. Until then roles that need an approval do not start.
- Texts for the user are Turkish, code and instructions of the roles English. (Since 29 December everything but the cards and the permission questions is English.)
- Temporary settings belong to the session that made them. Another session in the same project neither uses nor ends them.

## What could be overlooked

1. In a worktree session of the desktop app the hook runs in the main copy, but the files are in the worktree. The permission to write has to follow the copy the file is in. (Task 3)
2. A protected file can be reached with `..`, a symbolic link, a Windows backslash or other upper and lower case. All of them have to count as the same file. (Task 3)
3. A forbidden command that is only mentioned in a commit message or a heredoc must not be stopped; one that really runs behind `bash -c`, `$(...)` or `&&` must be. (Task 3)
4. While a role works, the user can change files in their own editor. The role must not undo that. (Task 4)
5. The plugin can be loaded after the start of the session, or the file with the state can be damaged. The system must not stay off without a word. (Task 4)
6. A role that stops because of an API error never reaches the event `SubagentStop`. Its record must not stay open and hold up the next role. (Task 4)

## Task 1: settings

**Files:** `defaults.json`, `scripts/config.mjs`, `test/config.test.mjs`

**Interface:**

- `ROLES: string[]`, `EFFORTS: string[]`
- `resolve({ defaults, project, environment, overrides }) → { config, errors: string[] }`. Order: default, project, `local` or `cloud`, temporary settings.
- `withValue(settings, path, value) → settings`: changes a path such as `agents.coder.effort` and leaves the object it got as it is.
- `sameModel(a, b) → boolean`: ignores the ending `[1m]` and the date of a model.

**Rules**

- The file of the project starts with `{ "version": 1 }`; another version is refused.
- Fields of a role: `provider` (`anthropic`, `openai`), `model`, `effort` (`low`, `medium`, `high`, `xhigh`, `max`), `enabled`, `mode` (`auto`, `manual`, `scheduled`), `schedule` (`weekly`, `monthly`), `tools`, `write`, `timeoutMinutes` (1-600), `retries` (0-5), `maxTurns` (1-500), `approval` (`requirements`, `design`).
- Objects are merged, lists are replaced.
- `orchestrator` cannot be switched off and has to be `anthropic`. `scheduled` is only for `refactor` and needs a `schedule`.
- `tools` cannot be empty and cannot hold `Agent`: an empty list would allow every tool, and roles cannot start other agents. Codex roles do not use `tools` and `maxTurns`; the values stay so that they count when the role moves to Claude.
- `designer` needs at least the approval of the requirements, `coder` and `tester` need both; the settings cannot remove these.

- [x] Tests: `the defaults hold the ten roles with the models and efforts the owner asked for`, `later layers win and lists are replaced`, `the environment section applies only there`, `names every wrong field instead of guessing` (unknown field, short model name, wrong effort, wrong version), `approvals can be added but not removed`.
- [x] `defaults.json` and `config.mjs` are written, the tests pass, it is committed.

## Task 2: instructions of the roles and subagent files

**Files:** `roles/*.md` (ten roles and the common rules), `scripts/agents.mjs`, `test/agents.test.mjs`

**Interface:**

- `instructions(role, settings) → string`: the common rules, the text of the role and the paths it can write to.
- `render(role, settings) → string`: the subagent file. `model`, `effort`, `tools` and `maxTurns` come from the settings.
- `writeAgents(projectRoot, excludeFile, config) → { errors: string[] }`: writes the Claude roles that are on into `.claude/agents/`, deletes those that are no longer needed and adds the files to Git's local list of ignored files. It does not touch a file with the same name that lacks our mark, and gives an error.

- [x] Tests: `every role has instructions and the orchestrator text fits into a hook` (at most 7,000 characters), `the agent file carries the configured model, effort, tools and turns`, `a changed setting rewrites the file and a disabled role loses it`, `a file written by hand is kept and reported`, `generated files never show up in git status`.
- [x] The texts of the roles are written after sections 3, 7-16 and 20 of the user's request.
- [x] `claude plugin validate` accepts the folder that is written. It is committed.

## Task 3: decisions

**Files:** `scripts/globs.mjs`, `scripts/shell.mjs`, `scripts/policy.mjs`, `test/shell.test.mjs`, `test/policy.test.mjs`

**Interface:**

- `allowed(patterns, path) → boolean`: the last rule that matches counts, `!` leaves something out, upper and lower case are the same.
- `commands(text) → { argv: string[], writes: string[] }[] | null`: the simple commands in a shell text and the files they write to by redirection; `null` if it cannot be read.
- `checkStart({ config, errors, role, runs, root, now, approvals }) → { decision, reason } | null`: the conditions that also apply to Codex roles.
- `checkSpawn({ call, caller, ...start }) → { decision, reason } | null`
- `checkModel({ config, role, model, effort }) → string | null`, `checkRun({ config, errors, run, runs, model, effort, now }) → string | null`: with a text the role is stopped.
- `checkWrite({ config, role, path }) → string | null`, `checkChanges({ config, run, runs, paths }) → string[]`: files that nobody should have changed.
- `checkCommand({ config, role, text, branch, defaultBranch }) → { decision, reason } | null`
- `checkTool(name, input) → string | null`: the same rules for the tools of the GitHub connector.

**Order at the start:** an error in the settings; is the caller the main session; is it a ready agent that only reads (`Explore`, `Plan`, `web-fetch`, `claude-code-guide`); is the role registered and on; is it a Codex role; does the call hold `model`, `effort` or `isolation`; does the main session have the model and effort in the settings; the approvals; another role that writes. A `manual` role starts after the user was asked.

**Commands that are stopped:** a push to the default branch, of a tag or with force; `gh pr merge`; a review that approves; releases, rules, environments, secrets, starting a workflow and settings of the repository; `gh auth token`; writes with `gh api` that do the same; `codex` and `claude` directly. Roles that only read and the orchestrator cannot commit or push. `aw config set` is stopped in roles, and in the main session the user is asked.

- [x] Tests: one that allows and one that refuses for every rule of the start; `reads the commands that really run`; `text that only mentions a command is no command` (point 3).
- [x] It is written, the tests pass, it is committed.

## Task 4: hooks

The problems with paths in points 1 and 2 are solved here, because the file system has to be read: `a path is judged by the file it reaches`.

**Files:** `hooks/hooks.json`, `scripts/git.mjs`, `scripts/store.mjs`, `scripts/project.mjs`, `scripts/runs.mjs`, `scripts/changes.mjs`, `scripts/hook.mjs`, `test/changes.test.mjs`, `test/hook.test.mjs`

**Interface:**

- `readProject({ dir, session, env, online }) → project | { notice } | null`: reads the settings on the default branch again. `openProject({ dir, session, env })` returns what was read last. The state is in `<common git folder>/agentic/`.
- `writeRoles(project, root) → { errors, changed }`: brings the role files in line with the settings.
- `readSession(place, id)`, `saveSession(place, session)`: the folder the session started in and its temporary settings.
- `begin(run)`, `inspect(project, run)`, `news(project, session)`: records of the roles.
- `snapshot(root) → object | null`, `changedSince(root, before, defaultBranch) → { [path]: 'new' | 'deleted' | 'changed' } | null`

**Events**

| Event | What is done |
|---|---|
| SessionStart, UserPromptSubmit | The settings and the role files are prepared, the instructions of the orchestrator are added. The second one acts only if the first did not run (point 5). If a role that ended had a problem, the orchestrator is told |
| PreToolUse `Agent` | `checkSpawn`; if the role file differs from the settings, it is written again and the call is left for the next message; if the hook crashes, the call is stopped (`onFailure: "block"`) |
| PreToolUse, other tools | `checkRun`, `checkWrite`, `checkCommand`, `checkTool` |
| SubagentStart | The time of the start and the state of the working copy are recorded |
| StopFailure | The record of a role that stopped because of an API error is closed, the error is reported as it is (point 6) |
| SubagentStop, PreToolUse `SubagentHandback` | If there is a change that the role may not make, it is sent back at most twice. It is told "if you did not make the change, leave it and report it" (point 4). If that does not help, the result is not valid |
| PostToolUse `Agent` | The orchestrator is told the problem of a role that was stopped |

- [x] The tests run the hook as a separate process in a real temporary Git repository: silence in a repository that is not managed; refusal with invalid settings; stop when the model differs; a file in a worktree; a forbidden change made with the shell; a change by somebody else; a damaged state file; a plugin that was loaded late.
- [x] Real trial: with `claude -p --plugin-dir .` and a cheap model, a role that is allowed, one that is refused and one whose model differs.
- [x] It is committed.

## Task 5: Codex adapter

**Files:** `scripts/run.mjs`, `scripts/codex.mjs`, `test/fake-codex.mjs`, `test/codex.test.mjs`

**Interface:**

- `run(name, args, { cwd, input, timeoutMs, env }) → { code, stdout, stderr, timedOut, missing }`: also runs the npm shortcut on Windows and closes all child processes when the time is over.
- `codexProblems([{ model, effort }]) → string[]`: login and list of models. It sends no request to a model.
- `runCodex({ prompt, model, effort, writes, cwd, timeoutMs }) → { text, usage, problem }`: with a `problem` the text is not used. `aw run`, which calls this, looks for files the role may not write.

**Rules:** `codex exec --model --effort --sandbox --ephemeral --ignore-user-config --ignore-rules --web-search disabled --no-subagents --json -`. The sandbox is `workspace-write` if the role can write and `read-only` if not. Login and list of models are checked before the run; an API key is not passed to Codex, and a login with a key is refused. A message about another model, a turn that failed, time that ran out and a file the role may not write make the result invalid.

- [x] Tests with a stand-in for `codex`: a run that succeeds and its usage; no login; a model or effort that is not in the list; a model that was changed; time that ran out; a file the role may not write.
- [ ] It is written, passes on three operating systems, it is committed.

## Task 6: the `aw` command and the check of the installation

**Files:** `scripts/aw.mjs`, `scripts/init.mjs`, `scripts/claude.mjs`, `scripts/doctor.mjs`, `scripts/github.mjs`, `scripts/publish.mjs`, `templates/config.json`, `templates/settings.json`, `test/support.mjs`, `test/fake-claude.mjs`, `test/fake-gh.mjs`, `test/aw.test.mjs`, `README.md`, `.claude-plugin/plugin.json`

| Command | What it does |
|---|---|
| `aw init` | Adds `.agentic/config.json` and `.claude/settings.json`; keeps settings that are there |
| `aw agents` | Shows the roles, their models, efforts and states |
| `aw config` | Shows the settings in force and where they come from |
| `aw config set <path> <value> …` | Writes the temporary settings of the session and renews the role files. With a wrong value or a model that does not work nothing is written |
| `aw config publish` | Turns the temporary settings into a PR to the default branch with the label `hold`; does not touch the working copy |
| `aw run <role>` | Runs a Codex role; reads its task from standard input |
| `aw runs`, `aw runs end <id>` | Shows the last runs, closes a record that was broken off |
| `aw doctor` | Checks Node, Git, Claude Code, `gh`, Codex, the settings and the models. For every Claude model and effort it makes a small real call; it reads the model and the effort that answered from what Claude Code tells the hook |

- [x] Tests: `init adds what is missing and keeps what is there`, `set refuses a wrong value and writes nothing`, `set changes the settings of this session only and at once`, `set names a model or an effort that does not run and keeps the old one` (scenario 13), `publish opens a pull request without touching the working copy`, `doctor passes a complete set-up and names whatever is missing` (scenario 13).
- [x] The installation and the commands in the README are updated, the version of the plugin becomes 1.1.0.
- [x] `aw doctor` runs in this environment with real models. It is committed.

## Finished when

`npm test` passes in the four CI environments. In a temporary project with a real session: an allowed role runs with the model and effort in the settings, a call with another model is refused, and both `aw doctor` and the hook report an invented model name without calling another model.
