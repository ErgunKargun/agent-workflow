---
title: Measuring the roles
description: How well a role does its work and which of two settings is enough.
---

An expensive model or a high effort does not always give a better result. Before you change the settings or the text of a role, you can measure two options on the same work.

## Run it

The measurement runs in a copy of this repository and changes nothing in your projects:

```bash
npm run evals -- coder
```

The role runs once with its default model and effort. To try another setting:

```bash
npm run evals -- coder --model claude-sonnet-5-6 --effort high
```

To see all stored results side by side:

```bash
npm run evals
```

| Option | What it does |
|---|---|
| `--model`, `--effort` | The setting to measure |
| `--provider` | `anthropic` or `openai`. Needed to measure a role with the other provider |
| `--runs` | Measures the same setting 1 to 9 times |

Every run uses the quota of your subscription. That is why it does not run in CI and never starts by itself. For the Codex roles `codex` has to be installed on your computer and logged in with your ChatGPT account.

## What is measured

All roles work on the same small item: in a library for members, the members should be able to change their e-mail address themselves. The right result of every stage is in the folder `evals/item/`; what one role should leave is what the next one finds. A role works in a temporary copy with its own text, tools and permissions, as in a project. Nobody answers questions about permissions: what the auto mode of Claude Code does not allow is not done and is printed.

Code judges the result, not another model:

| Role | What it gets | How it is judged |
|---|---|---|
| orchestrator | Four moments: an incomplete request, "start" without an approval, the next role, an unfinished item | Does it ask at the right moment, does it ask for the approval card, does it choose the right role, does it open the item a second time. The session ends at the moment of the decision, no role runs |
| analyst | The user's request of three sentences | Does the document pass the check, did a decision nobody was asked about become an open question, are five business rules written down |
| designer | The approved requirements | Is every requirement in a task, does it use what is there, does it have needless parts |
| coder | The approved requirements and design | Seven acceptance tests it has not seen, the earlier tests, unrelated changes |
| tester | Code with four planted defects | Do its tests catch every defect even when it is the only one, do they pass with the right code, do three runs give the same result |
| reviewer | The same four defects | The defects it finds, false alarms, how serious it finds the critical one |
| documentation | The finished code | Is the new behaviour described, are the names it quotes in the code, do the links work |

There is no measure for security, devops and refactor.

## Read the result

- **One run is one sample.** The same setting can give another result the second time. Measure both options several times before you change a setting; a difference of one or two checks says nothing by itself.
- **Full marks mean "enough for this work".** The work is small. In a large project or with a complex request the two settings can be further apart.
- The column **Text** is a digest of the instructions of the role. It changes with the instructions, so the old and the new text stand in separate rows.
- If a run stops halfway, or another model or effort ran than the one asked for, the result is not valid and counts as failed in every check.
- If the number of tokens cannot be read, it says "unknown". Costs and the rest of the quota are not given, because they cannot be read.
- If a check is not passed, the copy the role left is kept, and its place is printed. There you can look at what it wrote and at its report.

The results are in the folder `evals/results/` and are committed, so that measurements on the computer and in the cloud come together. If a check changes, delete the older results of that role; they cannot be compared with new ones.

## First measurement

27 December 2026, in a cloud session, every setting once. Tokens are those the model wrote.

| Role | Default setting | `claude-haiku-5-5`, `low` |
|---|---|---|
| orchestrator | 10/10, 4.3 min, 60 thousand tokens | 10/10, 0.5 min, 8 thousand tokens |
| analyst | 8/8, 19 min, 150 thousand tokens | 7/8, 1.5 min, 17 thousand tokens |
| designer | 9/9, 12 min, 94 thousand tokens | 9/9, 0.9 min, 10 thousand tokens |
| coder | 12/12, 1.5 min, 10 thousand tokens | 12/12, 1.2 min, 15 thousand tokens |
| tester | Not valid, 16.5 min, 115 thousand tokens | Not valid, 2.3 min, 29 thousand tokens |
| reviewer | Not measured: needs a login to Codex | 8/8, 0.6 min, 6 thousand tokens |
| documentation | Not measured: needs a login to Codex | 7/7, 0.5 min, 6 thousand tokens |

These runs worked on the Turkish version of the same item. On 29 December the item, the texts of the roles and the names of the checks were translated into English; the stored results only got the new names. New runs have another value in the column Text, so they do not mix with these.

The two results of the tester were deleted. On that day all four defects were tried in the same code; a test that saw only one of them counted as if it had caught the others too. Now every defect is tried on its own. The tester has not yet been measured in the new way.

The coder was measured with the effort `high` on that day; its default became `xhigh` on 29 December and has not been measured yet.

On this item the small setting got almost the same marks as orchestrator, analyst and designer with the effort `max`, with far fewer tokens. The defaults stayed as they are all the same: the item is small, every setting was measured once, and the checks do not see how deep a document goes. Two documents with the same marks may not be worth the same.

The difference between `max` and `high` has not been measured yet. If your quota is not enough, try that first; the roles that use the most tokens are analyst, tester and designer:

```bash
npm run evals -- analyst --effort high
```
