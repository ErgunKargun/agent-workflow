# agent-workflow

## Pick a harness for each task

Use [orchestrate](skills/orchestrate/SKILL.md) in a harness or with an orchestration host such as T3 Code or Herdr. Keep this checkout intact. In a host with file access, open the target repository and ask the agent to read the absolute path to that SKILL.md and run it with your task. For a harness that discovers user skills through ~/.agents/skills, run these commands from this checkout.

~~~sh
mkdir -p ~/.agents/skills
ln -s "$PWD/skills/orchestrate" ~/.agents/skills/orchestrate
~~~

For a standalone folder, run `node scripts/package-skill.mjs /path/to/skills/orchestrate` with an existing parent and a new destination. The export includes the workflow runtime. Third-party skills are installed independently in each harness.

Use the real path of the skill when resolving its dependencies. With the Claude plugin installed, invoke `/agent-workflow:orchestrate`. The existing fixed-role workflow is still available.

1. Choose the coordinator harness and exact model.
2. That coordinator asks for a worker default and any per-role overrides.
3. The coordinator runs the approval workflow and delegates with the selected pairs. A UI coder gets the project's enabled Impeccable and Superpowers guidance. Missing skills and unavailable combinations are reported. Choices expire with the task.

A prompt cannot change the model of an existing session. Hosts without session control require an explicit handoff. No T3 Code or Herdr API is assumed. For a host integration, import `orchestrate` from [host.mjs](skills/orchestrate/host.mjs). Pass the task, project config and environment in the second argument. The host supplies `chooseCoordinator` and `connect`. The coordinator connection supplies `chooseWorkers`, `run`, `authorize`, `connect` and `record`. Connections and worker reports expose their actual identity. The host must enforce permissions, approval cards and run validation. See the [adapter test](test/orchestrate.test.mjs) for the complete contract. Routing alone grants no permission.

For an existing managed repository, create a session in the trusted host with the following calls. Keep the card callback outside model control.

~~~js
import { openWorkflow } from './skills/orchestrate/workflow.mjs';
import { orchestrate } from './skills/orchestrate/host.mjs';

const workflow = openWorkflow(projectDirectory, 'local', askUser);
await orchestrate(host, { task, workflow });
~~~

Run aw in the target repository with the session's workflow.env merged into its environment. Use the native Claude integration inside Claude Code. Forward only the questions from an aw card to workflow.present. The trusted askUser callback displays those questions and returns the user's answers keyed by exact question text. The workflow validates the card and its revision. The host must get explicit permission for an ask decision passed to authorize and must reject unknown decisions. A failed gate prevents dispatch.

## Existing plugin

You write what you want. A team of agents gets the requirements and the design approved by you, writes the code and tests it. Codex reviews it, and GitHub Actions merges it when every condition is met. It runs on your Claude, ChatGPT and GitHub Copilot subscriptions, whichever you choose for each role; it needs no server and no paid API.

It comes in two sizes:

- **Only the merge gate:** Claude writes, Codex reviews, the gate merges. It is in use in real projects.
- **With the roles:** this adds approval cards, ten roles, acceptance tests, a security scan, documentation, releases and a portfolio. It has not yet been tried from start to end in a real project, so choose something small as the first item. The [validation report](docs/validation.md) says what is missing.

## Install

Once on your computer:

```bash
claude plugin marketplace add ErgunKargun/agent-workflow
```

```bash
claude plugin install agent-workflow@agent-workflow --scope user
```

Then open a session in your project and say "Install agent-workflow in this project". It opens a pull request that adds the files, and you merge it. What to do for Codex, the protection of the branch, the GitHub key and the cloud: [Installation](docs/installation.md).

## Use

Open a session in the project and write what you want, in any language. You can say "How far is the work?", "Go on with number 12" or "Check the installation".

| Page | What it covers |
|---|---|
| [Start](docs/index.md) | How a work item goes and what you decide |
| [Installation](docs/installation.md) | Computer, cloud, GitHub and Codex |
| [Usage](docs/usage.md) | What you can say, approvals, conditions for a merge, every command |
| [Troubleshooting](docs/troubleshooting.md) | What to do when something stops |
| [Settings](docs/settings.md) | Roles, models, checks, releases |
| [Skills](docs/skills.md) | Skills of others and what their review found |
| [Architecture](docs/architecture.md) | The parts, and who enforces the rules |
| [Measuring the roles](docs/measuring.md) | Compare two models or efforts on the same work |
| [Validation report](docs/validation.md) | What was tried for each of the 15 scenarios and what is missing |
| [Limits](docs/limits.md) | What it cannot do and what may change later |

The reasons for the decisions are in the [design document](docs/agentic-workflow/design.md).

## Change this repository

There are no dependencies; Node 22 is enough.

```bash
npm test
```

The rules are in [AGENTS.md](AGENTS.md). `node scripts/aw.mjs docs` checks the documentation pages. [Measure](docs/measuring.md) before you change the text of a role or its default model.
