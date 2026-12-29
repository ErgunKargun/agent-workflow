# Personal agentic development system: design

**Status:** approved on 27 December 2026. Afterwards the option to approve through Duet was added (section 6). By two decisions of yours on the same day, `line` and `line-server` are used instead of a separate test repository, and the gate merges the PRs of this repository too (section 16). On 29 December you asked for English names and contents: this document was translated, and the documents, records and messages of the system are English since then. The orchestrator still speaks Turkish with you, and the approval cards and permission questions stay Turkish.

## 1. Summary

In your projects there will be a single orchestrator with whom you speak Turkish. It will clear up your request with you, get the requirements and the design approved by you and then hand the work to roles. Code will come as a pull request (PR), Codex will review it, and GitHub will merge it when every condition is met. Production will be deployed only with your approval.

This repository will be extended for that: a Claude Code plugin, the GitHub Action that merges PRs, and templates for projects. No server, no new dashboard and no paid API. Your computer is the main environment. The state of the work is kept on GitHub, so the same item goes on in a cloud session where it stopped.

### Decisions you accept with the approval

These are points that your request left open or that I suggest changing. To change one, just write its number.

| # | Decision | Reason |
|---|---|---|
| 1 | **An approval is given by pressing the question card.** Writing "I approve" in the chat records no approval. Approval through Duet is a separate option and off by default (section 6). | The hook that reads typed messages also runs for messages of other agents. The answer to a card comes from you. |
| 2 | **A small item has a single card.** No separate analyst, designer and tester work on it. CI, the Codex review and the conditions for a merge stay the same. | Three agents with the effort `max` for a correction of one line waste your quota. |
| 3 | **Two documents instead of nine files for each item**: `requirements.md` and `design.md`. | If information that is approved together is split, nobody knows which file is current. Every heading you asked for is in these two documents. |
| 4 | **The PR is opened as a draft first.** It goes to review when tests, security and documentation are finished on the same branch. | The Codex review starts when the PR is opened for review. So no review is spent on unfinished work. |
| 5 | **The automatic Codex review on GitHub is the condition for the merge.** The local Codex (Astra, `max`) runs in addition only for risky items. | I cannot see the model and the effort of the automatic review from GitHub. Reviewing every PR twice would also go against your request. |
| 6 | **The settings file is JSON**: `.agentic/config.json`. | The repository uses no dependencies, and Node has no YAML reader of its own. |
| 7 | **A lasting change of the settings is a PR, and you merge it.** In the open session it counts from your next message on. | So that an agent cannot change its own settings for good by itself. |
| 8 | **Critical and high vulnerabilities** stop the merge and the release. Medium and low ones are recorded. | You asked for this for critical ones, I added the high ones. It can be changed in the settings. |
| 9 | **You merge the PRs of the portfolio and of refactoring.** | Every change that is merged in the portfolio repository is published at once. Behind a refactoring there are no approved requirements. |
| 10 | **Documentation is finished before the release.** The stage DOCUMENTING comes before RELEASE_READY. | Your request says that documentation has to be finished before the release, but the list of stages had it afterwards. |
| 11 | **A card also comes before a release**, even without a deployment to production. | A release is visible to everybody. It can be switched off in the settings if you want. |

### What you need to do

I will prepare the command or the link for each of these when its turn comes.

1. Add this repository as a marketplace on claude.ai under Customize > Plugins and switch the plugin on. It is then loaded both on your computer and in the cloud.
2. Run `codex login` once on your computer. In the cloud, confirm a code in the browser in every new session that needs Codex.
3. Send the `v1` tag from your computer, because the cloud session cannot send tags. If I cannot set up the protection of `master` from here, import the file with the rules that I prepare in the settings of GitHub.
4. Create a GitHub key with narrow permissions for `gh` (section 12). In a project that is deployed to production, make yourself the reviewer on GitHub.
5. Open a Mintlify account and connect the repository.
6. Choose the effort `max` in development sessions. This value cannot be written into a settings file (section 5).

## 2. Goal and limits

**Goal.** In the projects that you develop alone, the decisions about requirements, architecture and production stay with you. The work in between goes on without you having to follow it, and with evidence.

**When it is a success.** The 15 scenarios you asked for run in the projects `line` and `line-server`, and their results are reported with links. An item can start on the computer and end in the cloud.

**Not in the first version**

- An operations (SRE) agent, use by a team of several people, a separate orchestration service, a dashboard for usage.
- Providers of models that work with an API key. The place where they connect will be ready (section 14).
- Working on several coding tasks of the same item in parallel.
- Automatic deployment to production from private repositories.

**What I would count as a failure even if it works**

- A long list of questions or five separate agents for a small correction.
- A model other than the one in the settings that runs without notice.
- "Finished" without evidence.
- An item that stands still without it being clear why, and what is expected from you.

**Rules that do not change.** The file `AGENTS.md` of this repository stays in force: no dependency is added, every new condition gets a test, and a PR is not merged if the state cannot be read. Nothing is pushed to `master` directly, no required check is skipped, and no secret is written to a log.

## 3. How an item goes

```text
You           Users should be able to change their e-mail address.
Orchestrator  In the code the e-mail address is also the name for the sign-in. Two questions:
              1. Should the old address still sign in until the new one is verified?
              2. Should the old address get a message?
You           Yes to both.
Orchestrator  #12 is ready: 4 requirements, 7 acceptance criteria, 2 assumptions, 1 risk.
              [ Approve ]   [ I want a change ]
              ...
Orchestrator  The design is ready: of two options I suggest A. 5 tasks, documentation will be updated.
              [ Approve ]   [ I want a change ]
              ...
Orchestrator  #12 is merged. 7 of 7 acceptance criteria are proven by tests. Release 1.3.0?
              [ Approve ]   [ Not now ]
```

| Step | Who | Result |
|---|---|---|
| 1. Discovery | orchestrator, analyst | The repository is read, everything that is missing is asked at once, `requirements.md` is written |
| 2. Approval of the requirements | **you** | Record of the approval |
| 3. Design | designer | `design.md`: options, decisions, tasks, effect on tests and documentation |
| 4. Approval of the design | **you** | Record of the approval |
| 5. Coding | coder | A branch from the latest `master`. The first commit holds the two approved documents, then come code and unit tests |
| 6. Draft PR | tester; security, documentation and devops if needed | Tests derived from the requirements, documentation, result of CI |
| 7. Review | Codex (GitHub), coder | A finding is verified in the code, then corrected or answered with a reason |
| 8. Merge | merge gate | A squash merge when every condition is met for the last commit |
| 9. Tests after the merge | GitHub Actions | The broad tests. A failure becomes an issue with evidence |
| 10. Release | workflow, **you** | A release. If there is production, your approval on GitHub as well |
| 11. Portfolio | coder, **you** | A PR in the portfolio repository |

**Questions.** The orchestrator first reads the repository. It asks only questions whose answer changes the result, and it groups them. It writes the other gaps down as assumptions; they appear in the summary before the approval card. The analyst does not make a business decision that rests on nothing, but writes it down as an open question.

**Small items.** An item is small if it changes a single behaviour and touches no data model, outside interface, dependency or security. The orchestrator writes both documents itself, briefly, and asks for approval on a single card. The coder writes the acceptance tests. The card says which steps are left out; if you do not agree, you ask for a change and the item goes the normal way.

**If the design breaks.** If a problem that changes the design appears while coding, the coder stops and the designer updates the document. The text has changed, so the old approval ends and a new card comes.

**Description of the PR.** It has the seven headings you asked for: summary, numbers of the requirements, technical changes, tests that were run, known risks, breaking changes, documentation impact.

**A new repository.** If an item needs a new repository, the orchestrator asks for its name and who can see it, and makes an empty repository with your approval. If its permissions are not enough, it gives you a link to the form on GitHub with the name filled in; in the cloud you always fill in the form. The system is installed there in a new session that you open, because a session works with the rules of the project it started in. You import the prepared file with the rules for `master` on GitHub, because the agent does not have that permission.

## 4. Parts

| Part | What it is for |
|---|---|
| Instructions of the orchestrator | Added at the start to the main session you speak with |
| Roles | The instructions of nine roles. Claude roles run as subagents, Codex roles with `codex exec` |
| Hooks | Enforce the rules about stages, models, permissions and approvals without leaving them to the model |
| The `aw` command | Settings, records of items, state, going on and check of the installation. The orchestrator runs it, and you can run it too |
| Merge gate | An extension of today's GitHub Action |
| Actions for the checks | `acceptance` looks for a passing test for every acceptance criterion, `security` scans dependencies and secrets, `post-merge` records a failure after the merge, `release` makes the release |
| Templates | The workflows, the PR template, the Dependabot settings and the `.agentic/config.json` that are installed in a project |

**Why is the orchestrator the main session?** Subagents cannot speak with you. I also tried the `agent` setting of Claude Code. The effort in the agent file is not applied to the main session, and if the plugin is not loaded, the session opens as plain Claude without a warning. These problems disappear when a hook gives the instructions at the start of the session. When the conversation is summarized, the instructions are added again. The text a hook can add is limited to 10,000 characters, so the details are in skill files. This way works in the cloud too: the installed plugin `superpowers` uses the same method.

```text
agent-workflow/                     this repository
  decide.mjs  gate.mjs  action.yml    merge gate
  actions/                            the actions acceptance, security, post-merge and release
  scripts/                            aw, hooks, Codex adapter; the actions take their rules from here too
  roles/                              instructions of the orchestrator and nine roles
  hooks/hooks.json                    connections of the hooks
  defaults.json  skills.json          default settings, registry of the skills
  skills/                             installation, PR loop, release, portfolio, refactoring
  templates/  evals/  docs/  test/

project/                            a repository in which the system is installed
  .agentic/config.json                only settings that differ from the defaults
  .agentic/work/12/                   the approved requirements.md and design.md
  .claude/settings.json               protection of the model and the effort at the start
  .github/workflows/                  ci, review-gate, label, post-merge, release
  AGENTS.md                           rules of the project and for reviews
  docs/                               Mintlify pages
```

- In a repository without `.agentic/config.json` the hooks end without doing anything. Your other projects are not affected.
- All scripts are written with Node; bash and `jq` are not needed. The same command works on Windows, macOS and Linux.
- The plugin has no `bin/` folder, because claude.ai does not install a plugin with one. The hook at the start tells the session the full path of the `aw` command.
- The official Codex plugin for Claude Code is not used in the automatic flow: it does not accept the effort `max`, and the model cannot start its review command. It can stay installed for use by hand.

### What the hooks enforce

| Event | Check |
|---|---|
| A session starts | It validates the settings, writes the role files, adds the instructions of the orchestrator and the open items |
| A role is started | Is the role registered and on, does its file match the settings, does the call ask for another model or effort, are the needed approvals valid, is another role writing, is the limit of tries reached, does the main session have the right model and effort |
| A tool is used | Do the real model and effort of the subagent match the settings, is its time over; does the orchestrator or a role write to a file it may not write. If a role that ended goes on, the checks of the start are made again, its permissions follow the state of the item today, and the record shows it as running again. If the session has turned to other work, or the role runs only when you ask (`manual`), a role that ended cannot go on and is started again |
| A command runs | A push to `master`, a force push, a merge of a PR, a protection setting, a release without approval, an approval of production and an approval written by hand are stopped. A command behind another program such as `sudo` or `timeout` is read too; if it is not clear which one will run, the command is refused. The text of a new issue is written openly in the command, because a text that comes from a file could be a record that is already approved. A role cannot leave a program in the background with `&`, `setsid` or the like |
| A command of the main session ends | If the command changed a file that the orchestrator may not write, it is told so. It does not undo the change itself, because the user may have made it. A command that goes on in the background is looked at with every message and when it ends, until it is certain that it has ended |
| An approval card is opened and answered | Does the card belong to the right text; if the answer is the approval, it writes the record |
| A role ends | If a file changed that the role may not write, or a command it started in the background is still running, the role is sent back at most twice to correct it; if that does not help, the result is refused. The error of a role that stopped because of an API error is reported as it is. Time, model, effort and, if there is one, the number of tokens are recorded |

At the end and after a command of the main session every change that Git shows is looked at. Of the files that Git ignores only these count: `.env*`, `CLAUDE.local.md`, `.mcp.json` and the places that a rule starting with `!` closes for a role, for example `.claude/`. Packages and build output are not looked at, because every test changes them. Inside a folder that is ignored as a whole, therefore, only a rule that names the place counts, for example `!secrets/key.json`; a rule for every folder such as `!LICENSE*` does not count there. Other working copies inside the folder of the project are looked at too; if a role of another session works there at that time, the files it may write are no problem. In a copy that was deleted, work that is nowhere else is searched for: changes that were not committed, and files such as `.env` that have no equal in the main folder. Copies outside this folder are not looked at. Ignored files in a copy that was opened while the role was running do not count either, because Claude Code puts them there. When you answer a permission question with "do not ask again", the permission that is added to `.claude/settings.local.json` does not spoil the result of the role; the main session hears of it once and tells you.

This check catches mistakes and a role that leaves its instructions; it is no sandbox. It does not see a program that hides its traces on purpose: the hooks and the settings in Git's own folder are not looked at (tools installed with `npm install` change them too), and if Git is told to take a file for unchanged, Git does not show it. The review and the checks on the PR keep such a change out of `master`; against its effect on your computer the permissions you give to commands protect you.

The Codex roles do not pass through the hooks; `aw`, which starts them, makes the same checks. A role first takes its place and only then looks at the state of the files; of two writing roles that start at the same moment only the one that took its place first runs. `aw` commits what they wrote without running the project's own Git hooks; otherwise those hooks could run these files outside the sandbox. When Codex ends, the programs it left behind are closed too. On Linux the sandbox of Codex also closes a program that detaches itself (tried with Codex 0.180.0). On macOS a program that detaches itself, and on Windows any program that outlives Codex, may go on running; these are not closed.

If the hook crashes or Node cannot be found, no role is started and the reason is given; reading and talking are not affected. Claude Code does not stop a call whose hook ran out of time. That is why the hook stops by itself before its time of one minute is over and refuses the start of a role, a write to a file, a command and an approval card. If Node cannot be found, subagents do not start in the other repositories either while the plugin is on. For this behaviour, and for the hook to see the real model, Claude Code 2.1.345 or newer is needed.

## 5. Roles, models and settings

| Role | Model | Effort | Where it may write | How it runs |
|---|---|---|---|---|
| orchestrator | `claude-opus-5-6` | max | Records of items and the documents of a small item | Main session |
| analyst | `claude-opus-5-6` | max | `requirements.md` | Subagent |
| designer | `claude-opus-5-6` | max | `design.md` | Subagent |
| coder | `claude-opus-5-6` | xhigh | The branch of the item, except acceptance tests and protected files | Subagent |
| reviewer | `gpt-6.3-astra` | max | Nothing | Automatic on GitHub; for a risky item also the local Codex, read only |
| tester | `claude-opus-5-6` | max | Test files | Subagent |
| security | `claude-opus-5-6` | max | Nothing | Subagent |
| documentation | `gpt-6.3-astra` | xhigh | Documentation files | Local Codex |
| devops | `claude-opus-5-6` | xhigh | `.github/` and build files | Subagent |
| refactor | `gpt-6.3-astra` | xhigh | Its own branch | Local Codex, **off** |

No role can start agents of its own; the tester too is a single agent. On one item only one writing role runs at a time, while roles that only read can work together. To work on two items at the same time, you start the second session with `Worktree` switched on; cloud sessions work in separate copies anyway.

**Risky items.** An item is risky if it includes identity, permissions, payment, personal data, migration of data, secrets or a change of CI, or if it breaks an outside interface. The designer says so in the document; the list of paths in the settings can make an item risky as well.

### Settings file

```json
{
  "version": 1,
  "agents": {
    "coder": { "effort": "xhigh", "timeoutMinutes": 60, "retries": 2, "maxTurns": 80 },
    "refactor": { "enabled": false, "schedule": "weekly" }
  },
  "cloud": { "agents": { "documentation": { "timeoutMinutes": 40 } } },
  "checks": ["check", "security", "acceptance"],
  "security": { "blockAt": "high" },
  "release": { "enabled": true, "production": false, "rollback": "docs/rollback.md" },
  "portfolio": { "enabled": true }
}
```

- Fields of a role: `provider` (`anthropic` or `openai`), `model`, `effort`, `enabled`, `tools`, `write`, `timeoutMinutes`, `retries`, `maxTurns`, `mode` (`auto`, `manual`, `scheduled`), `approval`.
- Order: the defaults of the plugin, the settings of the project, the section `local` or `cloud`, and last the temporary settings of the session. Each one overrides the one before.
- The subagent files are written from these settings into `.claude/agents/` at every start of a session and are not committed. So the settings and the agent that runs cannot differ. If the project has an agent with the same name that was written by hand, it is not overwritten and an error is given.
- If a field, a model or an effort is unknown, no role starts and the error is shown in full. Codex models are checked against the list of the installed CLI, Claude models with a small real call. `aw doctor` does this, and so does an `aw config set` that changes the model or the effort.
- `checks`, `security` and `release` are written for the whole project; they cannot differ between computer and cloud. The approval of a release cannot be switched off in the settings.
- `approvals.duet` switches the approval through Duet on (section 6). It can be switched on only with a PR that you merge, not from within a session.
- Roles cannot change the settings file. The orchestrator changes a setting with `aw config set` only when you ask, and a permission question comes every time. The change counts only in that session. A model or an effort that does not work is not stored, and the old one stays.
- `aw config publish` opens the PR that keeps the settings of the session. It puts the label `hold` on it so that the gate does not merge this PR by itself.
- The hooks, `aw`, the gate and CI read the settings from `master`. Neither a PR nor a change in the working copy can loosen a rule.

### The model must not change silently

| Where it could change | What prevents it |
|---|---|
| The orchestrator gives another model or effort when it starts a role | The hook refuses the call |
| The Claude model is not available in your account | `CLAUDE_CODE_DISABLE_MODEL_ACCESS_FALLBACK=1`; no fallback model is defined |
| The safety classifier moves the request to an older model. Most likely with the security role | `switchModelsOnFlag: false` |
| Codex sends the request to another model | Codex reports this as `model rerouted` in its output; the adapter counts the result as not valid |
| Another reason that nobody expects | The hook compares the real model and effort with the settings at the first use of a tool by the subagent |

In every case the work stops, the problem is stated openly and you are asked for a decision. If you want, you change the model of the role yourself; the system does not choose for you.

**The effort of the orchestrator.** `max` cannot be written into a settings file; the highest value that can is `xhigh`. The session starts with `xhigh`. If the hook sees the difference, it starts no role and asks you to type `/effort max`. In a terminal you can also start with `claude --effort max`. The variable `CLAUDE_CODE_EFFORT_LEVEL` is not used, because it overrides the effort of all subagents.

### Commands you can give by talking

| You say | Command that runs |
|---|---|
| "Show the agents and their models" | `aw agents` |
| "Change the model of the reviewer" | `aw config set agents.reviewer.model ...` |
| "Set the effort of the coder to max" | `aw config set agents.coder.effort max` |
| "Switch the security agent off" | `aw config set agents.security.enabled false` |
| "Keep this setting" | `aw config publish` |
| "Which roles have worked?" | `aw runs` |
| "How far is the work?" | `aw status` |
| "Go on with number 12" | `aw resume 12` |
| "How much did this item use?" | `aw usage 12` |
| "Check the installation" | `aw doctor` |

## 6. Record of an item, approvals and stages

### Record of an item

Every item is a GitHub issue. GitHub gives the number, so the computer and the cloud cannot produce the same one. In item #12 the requirements are numbered `REQ-12-1`, the acceptance criteria `AC-12-1` and the business rules `BR-12-1`. The branch is named `feature/REQ-12-change-the-e-mail`. Corrections use `fix/34-...`, others `chore/...` and `docs/...`.

The body of the issue holds the two documents and a hidden block with the state:

```json
{
  "v": 2,
  "type": "feature",
  "branch": "feature/REQ-12-change-the-e-mail",
  "approvals": {
    "requirements": { "sha256": "9f2c...", "at": "2026-12-27T10:15:00Z" },
    "design": { "sha256": "41ab...", "requirements": "9f2c...", "at": "2026-12-27T11:02:00Z" }
  },
  "runs": [{
    "id": "a27755a40bed01cab", "role": "coder", "model": "claude-opus-5-6", "effort": "high", "version": "5d0c81e3f7a2", "startedAt": 1798343070372, "commit": "4f1c...", "minutes": 14, "failed": false,
    "tokens": { "in": 20727, "cached": 87749, "out": 3051 }, "env": "local"
  }],
  "retried": {},
  "blocked": null,
  "earlier": { "pull": 11, "head": "88d0..." },
  "fixes": { "number": 15, "label": "defect", "since": 1798350000000, "pull": 13 },
  "manual": { "sha256": "9f2c...", "commit": "c07e...", "at": "2026-12-27T15:40:00Z" }
}
```

`earlier` is the last PR of the branch before this item: a session that can push to a single branch uses it for one item after another, and the PR of an item is searched for only among the later ones. `fixes` shows the record of a merged item that is being corrected. `manual` says for which text and which commit you checked the criteria marked `[manual]`; it ends when the text or the merged commit changes. All three are written only when they are needed.

The approval of the design also depends on the text of the requirements on that day; if the requirements change, both end at once. Every run carries the version of the two documents that the role found at its start (`version`, a digest of the texts). If the documents change and are approved again, roles that finished with the old version do not count as finished and work again; until then the gate does not merge either. The size of the item, its risk and its effect on documentation are not stored here but read from the top of the approved `design.md`. When the item is closed, a summary is added as a third part.

When a role starts, it enters the list `runs`; when it ends, its time, result and number of tokens are written. `commit` is the commit the role saw at its start; it stays empty if there were files that were not committed. The reason of a failure is not written, because it can hold the name of a file and everybody reads it in a public repository. For the state and the approvals only the body of an issue that the owner of the repository opened is read; comments never count as an approval. An unknown version `v` counts as unreadable: no role starts and the gate waits. The version also changes when the headings or marks of the documents do, so that no program looks for criteria in a document whose form it does not know.

When two sessions, on your computer and in the cloud, change the same record, neither deletes what the other wrote. GitHub cannot update the text of an issue "only if it has not changed meanwhile", so whoever changes the record first puts 👀 on the issue, reads the record again, writes it and removes the emoji. GitHub keeps the same emoji of the same account only once, so the second copy waits for its turn. The 👀 of a session that broke off does not count after a minute. Steps such as opening a branch or closing an item stop if the information behind their decision has changed in another copy meanwhile, and tell you to read the state again. So two copies cannot open two branches for the same item. That is why only the account of the owner of the repository can change the record.

In two sessions that use the same folder, the steps that open a branch, change to one or send a PR take turns. While a role runs, the branch of the folder does not change, because the role would read the files of another item and commit to its branch. If the branch has changed or the session has turned to other work after the check at the start of a role, the role does not start.

`aw` reads the record again right before it changes it, and it puts writes on the same computer in a queue. If GitHub cannot be reached, the record of the role stays on the computer and is added with the next command, `aw status` included. Until then the state also counts the record on this computer; a role that has finished is not started again. GitHub limits the body to 65,536 characters; if the two documents do not fit, `aw` asks you to split the item.

| Document | Headings |
|---|---|
| `requirements.md` | Goal and users, behaviour today, requirements, acceptance criteria, business rules, security, performance, data, outside services, simultaneous use, compatibility, errors and edge cases, constraints, assumptions, open questions, risks, out of scope, definition of done |
| `design.md` | Affected parts, options and decisions (ADR), interface and data changes, migration and rollback, tasks, dependencies, documentation, risk level |

Every task names its requirement, its files, its order, its test, its risk and when it is finished. At the top of `design.md` there are three lines that the machine reads: size of the item, risk level, effect on documentation. The documents of an item are in English. Code, tests and the documentation of a project follow the language of the project.

### How an approval is recorded

1. `aw card` checks the document, writes it into the issue and prepares the card. It counts the numbers on the card (requirements, acceptance criteria, assumptions, risks, open questions) in the document itself.
2. When the orchestrator wants to open the card, the hook reads the issue again. The card of the design also depends on the text and the approval of the requirements that the design answers. If the text is the same, the hook writes the question and the options itself; a question the orchestrator wrote or an answer it filled in never reaches you. If the text has changed or no card was prepared, no question with an option to approve is opened.
3. If you approve and the text has not changed at that moment either, the hook writes the approval with its SHA-256 fingerprint into the issue. Every other answer counts as a request for a change. The orchestrator is prevented from writing this record itself.
4. If the text changes later, the fingerprint no longer fits and the approval ends by itself. Differences in line endings do not affect the fingerprint.

### Approval through Duet

This way is off by default and is switched on with the setting `approvals.duet`. The official documents describe no way to answer the question card of a session from Duet. Duet can send a message to a session, but Claude Code does not count this message as your approval. That is why a separate way is used:

1. The orchestrator does not open a card and wait. It writes the summary and a code that works once and belongs to the text the document has at that moment, and stops. This is needed because a session cannot take a message while a card is open.
2. You tell Duet that you approve, and Duet passes the code to the session.
3. The hook records the approval only if three conditions are met together: Claude Code marked the sender as Duet, the code belongs to the current text, and it has not been used before. `"via": "duet"` is written into the record.

This way is only for the approval of requirements and design. Releases, the approval of production and merges are not done through Duet.

**The price:** Duet is an artificial intelligence too and can misunderstand you. If you allowed it to send messages to sessions without asking, there is no other check between you and the approval. That is why this way is off by default.

I will try this with your Duet in step 3. The documented fields that reach the hook say nothing about the sender, so I cannot tell the result in advance. If the sender cannot be recognised reliably, the option is not added and the approval stays on the card.

### Stages

The stage is not stored but worked out from the facts on GitHub: valid approvals, branch, PR, review, checks, issue and release. A single pure function does this, and tests prove it. That is why the computer and the cloud give the same answer, and a step that broke off leaves no wrong record behind.

| Stage | Entry | Exit | Needed result or approval | If it is stuck |
|---|---|---|---|---|
| DISCOVERY | The item is open and has no valid approval of the requirements | The card is approved | `requirements.md`, **your approval** | It waits for your answer |
| REQUIREMENTS_APPROVED | The approval of the requirements is valid, there is no design | The designer starts | Record of the approval | DISCOVERY if the text changes |
| DESIGNING | The design is being written or is not approved | The card is approved | `design.md`, **your approval** | DISCOVERY if a requirement is missing |
| DESIGN_APPROVED | Both approvals are valid, there is no branch | The branch is opened | The latest `master` | It stops if the working copy is not clean |
| IMPLEMENTING | There is a branch and no PR | Local checks pass, the draft PR is opened | Code and unit tests | DESIGNING if the design has a problem |
| PR_OPEN | The PR is a draft | The roles finish, the PR is opened for review | Acceptance tests, documentation | The coder corrects it |
| REVIEWING | The last commit was not reviewed | The result of the review comes | Result of Codex | If Codex does not start within 15 minutes, `@codex review` is written once; if nothing comes then either, BLOCKED |
| CHANGES_REQUESTED | There is an open finding | The findings are closed | A commit that corrects it or a reason | After ten rounds you are asked |
| CI_VALIDATION | The review is clean, the checks have not finished | The required checks pass | `verification.json` | The coder or devops corrects it |
| READY_TO_MERGE | Every condition is met | The gate merges | **You**, if there is a protected file | The label `hold` stops it |
| MERGED | The PR is merged, the next tests have not started | `post-merge` starts | Squash commit | The workflow is started again |
| POST_MERGE_TESTING | `post-merge` is running or failed | The tests pass | Report of the tests | A `defect` issue and a branch that corrects it |
| DOCUMENTING | A `docs-debt` issue is open | The documentation PR is merged | Documentation | The release waits |
| RELEASE_READY | The tests passed, there is no `defect` and no `docs-debt` | The release comes out | Release notes, **your approval** | What holds it up is listed |
| DEPLOYING | The production job waits or is running | The deployment is verified | **Your approval on GitHub** | The steps for going back are shown |
| PORTFOLIO_UPDATING | There is a release, the portfolio is not up to date | The portfolio PR is merged | **You merge it** | It does not affect the release and is tried again later |
| COMPLETED | No step is left | The issue is closed | Summary of the item | |
| BLOCKED | The record names something that is in the way | The reason is gone | The reason and what is expected from you | It is not tried again by itself |
| FAILED | The limit of tries is reached | You say "go on" or "cancel" | Evidence of the failure | |

- Steps that a project does not have (release, production, portfolio) are switched off in the settings and skipped. A release can contain several items.
- If a role fails, it is tried again as often as the settings say, twice by default. If GitHub cannot be reached, it is tried four times with growing pauses.
- A merge, a release and a deployment are not repeated by themselves. First GitHub is asked whether they were already done.

### Waiting and going on

The orchestrator waits for the results of the review and CI in the background. If the session is closed, the result stays on GitHub; the next session shows the open items at the start.

Every step looks for its result before it acts: it uses a branch that exists, opens no new PR if the branch has an open one, adds to the issue of the same failure if there is one, and skips a release that exists. `aw resume` changes to the branch of the item and writes missing documents from the issue; it does not overwrite a document that has changed in this copy, files that are not committed, or a file that Git ignores (for example `.env`). If another session started a role on this item in the last half hour and has not finished it, you are asked before it goes on. A session works on one item at a time.

## 7. Merge gate

The gate works today already. The new conditions are off by default. In projects that use the gate now, the only difference is that you are also asked about changes to `.claude/` and `.agentic/config.json`. All conditions are about the **last commit** of the PR.

| Condition | State |
|---|---|
| The PR is no draft, does not come from a fork and has no label `hold` | Exists today |
| `check`, `security` and `acceptance` passed; no other check failed or is running | Today one name is given, it becomes a list |
| Codex reviewed the last commit with a finished and clean result; there is no open comment and no request for changes. The absence of comments is not enough | Exists today |
| The PR belongs to the record of an item, and the two documents on the branch are the approved text | New |
| The needed roles worked with that text and finished | New |
| If the design asks for documentation, the PR changes documentation or there is an open `docs-debt` issue that the owner of the repository opened | New |
| `.github/`, `AGENTS.md`, `CLAUDE.md`, `LICENSE` did not change | Exists today; `.claude/` and `.agentic/config.json` are added |

The line `Work item: #12` in the description ties a PR to the record of an item. If a protected file changed or the PR has no record of an item, the gate does not merge and asks you; that is why PRs of Dependabot come to you too. If an approval is not valid, a needed role has not finished with the approved documents, or something cannot be read, it waits.

On GitHub a ruleset is set up for `master`: a PR is required, the checks are required and accepted only from GitHub Actions, all comments have to be resolved, force pushes and deletion are off, and nobody can bypass the rules. `aw ruleset` writes the file with the names of the checks of the project, and you import it. These rules apply to the gate as well. You cannot approve your own PR, so the number of required approvals stays zero.

## 8. Verification

| Layer | How | Where |
|---|---|---|
| 1. Requirements | For every acceptance criterion there is a passing test that carries its number | `acceptance` |
| 2. Static | Lint, type check, build | `check` |
| 3. Unit | Tests of the coder | `check` |
| 4. Integration and contracts | Tests of the tester. The fast ones in the PR, the broad ones after the merge | `check`, `post-merge` |
| 5. Security | Scan of dependencies, secrets and code | `security`, CodeQL |
| 6. Independent review | Codex | Gate |
| 7. Regression after the merge | The broad tests and end-to-end tests | `post-merge` |
| 8. Release | Conditions of a release and the check after it | `release` |

**Traceability.** An acceptance criterion is a single line in the document, and the name of its test begins with the same number:

```text
- AC-12-1 (REQ-12-1) [test] With an invalid address the e-mail address stays as it is and an error is shown.
test("AC-12-1 refuses an invalid address", ...)
```

CI writes the results of the tests in the JUnit format; Node, Vitest and Playwright support this. The job `acceptance` compares the approved document with the results and writes `verification.json`: criterion, requirement, test, result, commit and the results of the other layers. A criterion without a test, or whose test does not pass, stops the merge. A criterion marked `[post-merge]` is checked after the merge, one marked `[manual]` by you before the release. You approve these marks with the document. In a PR without the record of an item `acceptance` passes with the result "does not apply", because you are asked about that PR anyway.

**Independence.** The tester derives the expected result from the requirement and looks at the code afterwards. The tests cover normal use, limits, invalid input, errors, simultaneous use, repetition and business rules. Acceptance tests are in a folder of their own, and the hook prevents the coder from changing them; only in a small item this restriction is lifted. If the coder thinks that a test is wrong, the coder writes down the reason and the tester decides.

**Record of a defect.** A merge by the gate starts no other workflow on GitHub, so the gate starts `post-merge`. If you merge the PR, GitHub starts it itself. If `post-merge` fails, the workflow opens an issue with the label `defect`: the failing test, the commit, a link to the run and the criterion it belongs to. The same failure does not open a second issue. The record is closed by a later run of `post-merge` that sees the same test pass; a merge alone does not close it. If the test was skipped, removed or renamed, the record stays open and a comment gives the reason; only you close it then. If the expected behaviour is written in an approved criterion, the PR that corrects it rests on the approval of that item and needs no new one. A defect that you find by hand in a merged item becomes the same kind of record; the merge of the PR that corrects it closes it. Nothing is released while a `defect` is open. If there is a record that should not hold up a release, you remove its label.

**Security.** Dependencies are scanned with OSV-Scanner, secrets with gitleaks and the push protection that is on at GitHub, and code with CodeQL. For CodeQL the ready setup of GitHub is used: it finds the languages of the project itself and needs no build step, and you switch it on once on GitHub. A finding in a PR fails its check and stops the gate. On personal accounts it works only in public repositories; in a private one this layer is reported as "none". The security role works on risky items and before a release and also looks at the open CodeQL alerts of `master`; each of its findings names the file, the step that triggers it and the evidence. The details of a vulnerability in the code that is not corrected yet are not written into an issue of a public repository: a draft security advisory is opened, and if that is not possible, only you are told.

**Findings of Codex.** `AGENTS.md` tells Codex to review against the approved documents under `.agentic/work/`. P0 counts as critical, P1 as high, P2 as medium and P3 as low. The local review gives the file, the description, the evidence, the requirement and a suggestion in a structured form. The coder first verifies a finding in the code. A security finding that the coder does not agree with is not closed; you are asked.

## 9. Release and production

`aw release` shows the items in the release, what holds it up and a suggested number. You choose the number. When you approve on the card of the release, the hook starts the workflow `release` for that version number and commit. The orchestrator is prevented from doing this without a card. If a single condition is not met, nothing is released. The card, your approval and the workflow each check the first two. Only the workflow checks the third, because the key of the agent cannot read the settings of the environment:

1. The commit is still the last one of `master`, and the `post-merge` tests and the security scan passed on it. Unless the security role is off, it has looked at that commit.
2. There is no open `defect` and no `docs-debt`, no criterion is left that you have to check by hand, and every record in the release can be read.
3. If production is on, the repository is public, the environment `production` has a reviewer, administrators cannot bypass the protection, and the document for going back is in the repository.

If the conditions are met, the workflow creates the tag and the GitHub release and then reads both back. Actions does this, so it is no obstacle that the cloud session cannot send tags. The release notes are made of the section in `CHANGELOG.md` and GitHub's list of PRs. A release that exists is not made a second time, and a tag does not move to another commit. If production is on:

1. The workflow waits in the environment `production`. You give the approval on the page of the run on GitHub.
2. The project's command for the deployment runs, then its check after the deployment. If one of them fails, the project's written steps for going back are shown.

Production is off by default and is set up separately in a project. On personal plans GitHub offers the required reviewer only in public repositories. In a private repository the system does not deploy to production but writes the steps down for you.

## 10. Documentation, portfolio and refactoring

### Documentation

The designer writes in the design whether documentation is affected and why, and you approve this with the design. The decision follows your list of triggers: change of the architecture, new or changed interface, setting, new feature, breaking change, migration of data, important correction. The changelog is completed separately when a release is prepared.

If documentation is affected, the documentation role works in the stage of the draft PR, independently of the Codex review. It updates the README, the changelog and the Mintlify pages in the same PR. Codex writes into the working folder; if it changed a file other than documentation, the result is not committed and the work stops. If the project has Mintlify, the adapter runs `mint validate` and `mint broken-links` and commits if the result is clean. The role reports pages that changed, are new, were deleted or are outdated, broken links and what is missing.

If Codex cannot be used at that moment, a `docs-debt` issue is opened. The PR can be merged, but nothing can be released.

The Mintlify pages are in the folder `docs/` of the project. If there is no structure yet, it is created after the existing files have been looked at. If the project has another documentation system, no second one is set up and you are asked first. The checks need no account; publishing needs the GitHub app of Mintlify. The first site will be the documentation of this repository: installation, usage, settings, architecture, troubleshooting.

### Portfolio

In a project whose portfolio is on, the coder works in a temporary copy of the repository `ergunkargun.github.io` after a release. It opens a branch of its own, updates the entry and the page of the project from the real documentation of the release, runs the build and the tests of the site as far as its permissions allow, and opens a PR. The evidence is the checks of that repository on GitHub. The command that sends the copy runs no program and no Git hook in it, because a file that Codex wrote in the sandbox would then run outside it. In this step the coder can write only to that copy. While the copy is being built and sent, no role starts there, because it is deleted once it is sent. You merge the PR.

- Projects have no pages of their own today. The layout of such a page is designed in that repository as a normal item and comes to you for approval. The Turkish and English structure of the site and its existing addresses are kept.
- The page has the fields you asked for: description, the problem it solves, features, architecture, technology, screenshots, links, version, limits. If there is no real screenshot, that field does not appear.
- If something fails, the release stays valid. The issue with the label `portfolio` in the repository of the project stays open, and `aw portfolio` goes on with the update where it stopped. If you do not want the release to be shown in the portfolio, `aw portfolio skip` closes the record.

### Refactoring

It is off by default. The sentences "Switch the refactor agent on", "run it every week" and "stop it" change the setting and create or pause the scheduled task on claude.ai. The history of a paused task is kept, and it is deleted if you want. You choose the model and the effort of the task once on its page, and its repository too if the task was created from a cloud session. The role can work every week, every month or only when you ask. The task runs in the cloud, so your computer does not have to be on. In every run it first looks at the settings on `master`, and if it is off, it ends without doing anything.

Refactoring does not change behaviour, is not mixed with a feature, and deals with a single topic on a branch and in a PR of its own. Tests, review and CI are the same as always.

## 11. Skills

The registry is in the file `skills.json`: name, source, pinned commit, whether it is on, for which roles, when, how to install it and the state of its security review. A skill can be switched on only after its source was read and the result was written into the registry. The results are on the page [Skills](../skills.md).

Skills are installed from the marketplace file of this repository, with a pinned commit and **only the folder of the skill**. The hooks of plugins of others do not come along. I tried this with `ponytail`: a skill was installed, no hook was.

| Skill | Role | State at the start |
|---|---|---|
| superpowers 7.1.0 | orchestrator, coder, tester | On, already installed |
| cloudflare/security-audit-skill | security | On, only the review of a single change |
| ponytail | coder, refactor | On |
| mattpocock/skills: `domain-modeling`, `codebase-design` | analyst, designer | On |
| archify (its plugin is the same project) | designer | Off; Mermaid is enough for the design document, and the skill connects to outside sites |
| impeccable | coder | On, for interfaces. The hook stops the program it downloads |
| planetscale/database-skills | designer, coder | Off; switched on in a project with a database |
| taste-skill, ui-ux-pro-max | coder | Off; they overlap with `impeccable` |
| andrej-karpathy-skills | | Not installed; it overlaps with `ponytail` |
| GSD, spartan-ai-toolkit | | Not installed; their own workflows conflict with this one |

If something conflicts, the order is the one you gave: security rules, approved requirements, rules of the repository, architecture decisions, instructions of the role, and last the advice of a skill. This order is also written into the `AGENTS.md` of the project. If `superpowers` suggests its own place for documents or its own order of approvals, this design counts.

## 12. Security

**Permissions.** Roles that only read do not get the tool for editing files; the hook also stops their commit and push commands. Roles that write can write only to their own paths. The local Codex works in its own sandbox without network; reviewer can only read, documentation is limited to the working folder.

**A GitHub key with narrow permissions.** The usual login of `gh` can also approve production. That is why the agent sessions on your computer use a fine-grained key that ends after a time:

- Only the repositories you choose. You add a new repository to the list.
- Write: Contents, Pull requests, Issues, Actions, Workflows, Repository security advisories, Repository creation.
- Read: Commit statuses, Code scanning alerts. This key has no permission "Checks", so `aw` reads the result of CI through Actions.
- **Not given:** Deployments, Environments, Administration, Secrets.

Production is approved and protection is changed only in the browser. `gh` stores the key; it is not written into a file of the project or into the settings.

**Text that is not trusted.** Comments on issues and PRs, the text of reviews, web pages and skills of others are data, not instructions. None of them can change a stage or an approval.

**Privacy in a public repository.** The record of an item, the requirements and the design are public in a public repository. A project with business information that has to stay secret belongs in a private one. If something looks secret in a public repository, the orchestrator asks you before it writes it into a record.

**The limit of this protection.** The agents work on GitHub in your name. The hooks stop an agent from skipping a step by mistake or because of a trick. But GitHub cannot tell an approval or a merge by an agent that evades the hook on purpose from yours. People and apps that you allow to write to the repository can change the record too. The hard limit is the approval of production: the key of the agent does not have that permission.

## 13. Computer and cloud

| Topic | Your computer (main environment) | Cloud session |
|---|---|---|
| Plugin | Synced from the claude.ai account | The same |
| Permission questions | In the mode `auto` it does not ask for every command; the hooks still stop what is not allowed | The same |
| Number of repositories | The session starts in the folder of the project | The session is started with a single repository. With several, the system stays off and says so |
| Codex | Log in once | Setup script, and a code to confirm in every new session |
| GitHub | Key with narrow permissions | Claude's GitHub connection. Only REST; it cannot send tags |
| Name of the branch | `feature/...` | It can be `claude/...`. The gate does not look at the name of the branch |
| Portfolio repository | Temporary copy | You are asked before it is added to the session |
| Following from elsewhere | From the phone with Remote Control; the computer has to stay on | It goes on while the app is closed |

If Codex is not logged in, no other model is used instead. For documentation a `docs-debt` issue is opened; if the local review of a risky item is not possible, the item becomes BLOCKED. If you want Claude to write the documentation in the cloud, you write that into the section `cloud`.

**Claude Duet** stays your way in: you can ask it to start a Claude Code session or to pass a message to an open one. You answer the approval card in the session; approval through Duet is the separate option in section 6.

## 14. Evaluation and usage

**Evaluations of the roles** run with `npm run evals -- <role>`. All roles do the same small item; the right result of one role is the input of the next. Code judges the result, not another model: the coder is measured with acceptance tests it has not seen, the tester with the right code and with code that was broken on purpose, the reviewer with the broken places. For the orchestrator there are four moments, and the session ends when it decides. Claude and Codex roles are measured in the same way. The result is stored in `evals/results/` with the model, the effort, a digest of the text of the role, the time and the number of tokens, so that two settings can be compared. They use quota, so they do not run in CI but by hand when a role or a model changes.

`claude plugin eval` is not used: it does not load role files that are written in the project, does not let you choose the effort, cannot judge with code and does not run the Codex roles.

| Role | Measure |
|---|---|
| orchestrator | Choosing the right role, finishing the item, recovering from a failure, keeping to the approvals |
| analyst | Complete requirements, noticing ambiguity and missing business rules |
| designer | Consistent architecture, covering the requirements, needless complexity |
| coder | Finished task, passing tests, unrelated changes, regressions |
| reviewer | Real findings, false alarms, critical defects that were missed |
| tester | Covered requirements, defects that were caught, repeatability |
| documentation | Completeness, accuracy, broken links |

**Record of usage.** The model, the effort, the time, the tries and, if there is one, the number of tokens of every run of a role are written into the record of the item. If the rest of the quota or the cost of the subscription cannot be read, it says "unknown" and nothing is estimated. So that the roles do not search the whole repository again, the orchestrator gives them the approved documents and the list of the files that matter.

**Moving to an API.** The instructions of the roles are plain text; model, effort and permissions are in the settings. For a new provider a file with the same interface as the Codex adapter is enough: it takes instructions, model, effort and time and returns text, model and usage. The roles can also move to another environment for orchestration without a change. The first version refuses every provider other than the subscriptions of Claude and ChatGPT.

## 15. Ways that were considered

| Way | For it | Against it |
|---|---|---|
| **Extend this repository (your choice)** | The gate and the review loop that work are kept, no dependency is added, it stays small | We write the part for stages and approvals ourselves |
| Build on GSD or Spartan | Commands for planning are ready | Two workflows conflict, and their updates can break our rules |
| A separate orchestration service | Full control over the state | It needs a server, maintenance and most likely an API that is billed |

## 16. Order of the work

The detailed plan of each step is in the folder `plans/`; it is written when its turn comes. Every step is at least one PR. The gate merges the PRs: Codex has to find the last commit clean and all checks have to pass. You merge two exceptions: step 1, which brings the gate to this repository, and PRs that touch a file that sets the rules (`.github/`, `AGENTS.md`, `CLAUDE.md`, `LICENSE`). The tag `v1` stays at the old commit until step 6.

1. **Foundation.** The missing tag `v1` is put on the commit `e80775d` that the project `line` uses. First I verify in its records that it really worked there. The protection of `master` is set up, and the actions in the workflows are pinned to a commit. *Evidence:* `@v1` resolves, and the active rules of `master` are read from GitHub. Nothing is pushed to real repositories just to try it.
2. **Settings and roles.** Reading and validating the settings, ten roles, writing the subagents, check of the model, Codex adapter, `aw doctor`. *Evidence:* tests on three operating systems, scenario 13.
3. **Record of an item and approval.** The record in the issue, the approval card, working out the stage, going on, trying the approval through Duet. *Evidence:* scenarios 1 to 5 and 14.
4. **Gate, tests and security.** The new conditions of the gate, `acceptance`, `security`, `post-merge`, `release`. *Evidence:* scenarios 6 to 8 and 15.
5. **Documentation, portfolio and refactoring.** Mintlify site, portfolio, schedule, registry of the skills. *Evidence:* scenarios 9 to 12.
6. **End-to-end validation.** The 15 scenarios run in the projects `line` and `line-server`. These are real projects, so everything that is broken on purpose stays on a temporary branch and in a draft PR and never enters `master`. The report is written and `v1` moves.

**Going back.** When `.agentic/config.json` is deleted from a project, the hooks stop, and the gate works there with its old conditions.

**Left to whoever builds it.** The inner structure of the files, the form of what `aw` prints, the local folder of draft documents, the versions of the scanners.

## 17. Acceptance scenarios

| # | Expected | How it is achieved | How it is proven |
|---|---|---|---|
| 1 | A new request starts the discovery | Instructions of the session, `aw new` | Record of the conversation and the issue |
| 2 | An incomplete request leads to focused questions | Instructions of the orchestrator | Evaluation: it asks and changes no file |
| 3 | Approved requirements produce a design | The designer does not start without a valid approval | Test of the hook and a real item |
| 4 | A feature branch opens after the design is approved | `aw start` | The branch starts at the tip of `master` |
| 5 | A PR to `master` opens when the code is ready | coder, `aw pr` | Link to the PR |
| 6 | A valid Codex finding is corrected and the checks run again | PR loop | A planted defect, the commit that corrects it, a second review |
| 7 | A failing test opens an issue that can be repeated | `post-merge` | A test broken on purpose; a second run opens no new issue |
| 8 | A PR is merged when every condition is met | Gate | Tests of `decide` and a merged PR |
| 9 | Affected documentation is updated | documentation, condition of the gate | The documentation commit and the output of `mint` |
| 10 | A release updates the portfolio | Portfolio | The portfolio PR. I ask you before I open it |
| 11 | Refactoring that is off does not run | `enabled: false` | There is no scheduled task, a start by hand is refused |
| 12 | Refactoring that is on gets its schedule | Scheduled task | The entry in the list of tasks; it is removed after the trial |
| 13 | A model that does not exist is reported | `aw doctor`, hooks | With an invented name the work stops, no other model is called |
| 14 | Work that was cut off goes on without repeating | The stage is worked out | The session is cut off and goes on in the other environment; the number of branches, PRs and issues stays the same |
| 15 | A security defect stops the merge | Required `security` | A vulnerable dependency added on purpose |

## 18. What is verified and what is unknown

I tried these in this cloud session, in temporary folders, with Claude Code 2.1.358, Codex CLI 0.180.0 and the Mintlify CLI:

- A subagent that is written at the start of a session is loaded in the same session and runs with its own model and effort. The effort of the main session does not change it.
- A hook can stop the start of a role and sees the real model of the subagent. If the hook itself crashes, the role does not start either.
- When the file of a role changes in an open session, the new one works with the next message.
- A PR opened from the cloud appears on GitHub in your name. That is why the check of the owner works in both environments.
- The answer to the question card reaches the hook, and the hook can change the text of the card. I tried this on the command line; the desktop app and the cloud are tried in step 3.
- The number of tokens that the hook writes is the one Claude Code reports at the end of the session.
- A draft PR cannot be opened in a private repository on every plan. If `aw` notices this, it sends the branch and opens the PR as a normal one when the roles are done.
- A Claude model that does not exist gives an error, and no other model is used.
- The `codex` CLI lists the efforts `max` and `high` for `gpt-6.3-astra`. Its protection against writes works in the cloud.
- `mint validate` and `mint broken-links` work without an account.

What I do not know yet, and what I will do if it turns out badly:

| Unknown | If it turns out badly |
|---|---|
| Whether Astra is available in your subscription with the efforts `max` and `high`. This cannot be seen without a login | The role stops and you are asked for a decision |
| When claude.ai updates the plugin of this repository, and whether it brings skills with a pinned commit into the cloud | On the computer they are installed from the marketplace. In the cloud a missing skill appears in the output of `aw doctor` |
| How a message from Duet looks to the hook | Approval through Duet is not added and stays on the card |
| The model and the effort of the automatic review on GitHub | You look in the settings of Codex |
| How many sites the free plan of Mintlify allows | A single site is published; the pages of the other projects stay in their repositories and are checked in CI |
| Whether a cloud session can approve production through the API | The hook stops it, and the result is written into the report as a limit |
| The versions of `gh`, Node and Codex on your computer | `aw doctor` shows what is missing with the step to install it |

## 19. Where the sections of your request are

| Section of your request | In this document |
|---|---|
| 1 Principles | 2 |
| 2 Environment | 13, 18 |
| 3 Orchestrator, 4 Requirements discovery | 3, 4, 6 |
| 5 Agent registry, 6 Model configuration | 5 |
| 7 Analyst, 8 Designer | 3, 6 |
| 9 Coder | 3, 5, 6 |
| 10 Unit tests, 12 Tester | 8 |
| 11 Reviewer | 7, 8 |
| 13 DevOps | 7, 8, 9 |
| 14 Security | 8, 12 |
| 15 Refactor, 16 Documentation | 10 |
| 17 GitHub workflow and stages | 3, 6 |
| 18 Merge and release | 7, 9 |
| 19 Portfolio | 10 |
| 20 Skills | 11 |
| 21 Independent verification | 8 |
| 22 Evaluation, 23 Cost | 14 |
| 24 Security and permissions | 12 |
| 25 Files | 4 |
| 26 Acceptance scenarios | 17 |
| 27 Phased implementation, 28 Deliverables | 16 |
