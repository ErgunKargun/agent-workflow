# agent-workflow

You write what you want. A team of agents gets the requirements and the design approved by you, writes the code and tests it. Codex reviews it, and GitHub Actions merges it when every condition is met. It runs on your Claude and ChatGPT subscriptions; it needs no server and no paid API.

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
