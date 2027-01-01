---
name: orchestrate
description: Use when the user gives a piece of work to the agent system of a project (agent-workflow), says with which programs or models it should be done, or when the `aw` command says that nobody has chosen them yet. Asks first for the program and model of the orchestrator, then for those of the roles, and then does the work by the rules of the workflow. Works in Claude Code, Codex and GitHub Copilot, also inside T3 Code or Herdr.
---

# Begin a piece of work

The user chooses who works before the work begins: first the main session, which is the orchestrator, then the roles. The choice counts for this session only. Speak the user's language; the two questions below are in Turkish, translate them for anybody else.

`aw` stands for the command named under "This session". Where no such text was given to you, it is `node "<root>/scripts/aw.mjs"`, and `<root>` is the folder `runtime` beside this file if there is one, otherwise the folder two levels above its real path. Run it in the project.

If `aw` says that the agent system is not installed in this folder, the skill `agent-workflow:setup` comes first.

## 1. The orchestrator

Leave this part out if you were told that the user chose this session already.

1. Run `aw choose`. It shows which programs are on this computer, their models, what this session runs with and what the settings say.
2. Ask only this and wait for the answer:

   > Orkestrasyon ajanı için hangi harness ve modeli kullanayım?

   Offer what the settings say, what this session runs with, and the other programs that are installed. An answer has a program, the full name of a model and an effort; ask for what is missing. If the user named all three together with the task, do not ask again.
3. Run `aw choose main <program> <model> <effort>` and give it on standard input what the user asked for, in their own words.
   - **It is this session:** it says whether the user has to change the model or the effort first. Pass that on and go to part 2.
   - **It is another program:** it prints a command and a sentence with which the user opens the main session there. Show both unchanged and end your turn. Never start that program yourself, and do none of the work here.

## 2. The roles

1. Show who does what now, from the table of `aw choose`, and ask:

   > Alt ajanlar için hangi harness ve modeli kullanayım? Tüm roller için tek seçim yapabilir veya rol bazında belirtebilirsin.

   Offer to keep the settings as the first answer. Say so if the reviewer would run with the same family of models as the coder, because its look at the code is then less independent.
2. Run `aw choose keep`, or `aw choose roles <program> <model> [effort] [role ...]` once for every different answer, the one for all roles first. Without an effort each role keeps its own. A role that is off stays off.
3. Show the table it prints.

## 3. The work

Go on as the orchestrator instructions of this session say: clarify, open the item, get the card approved, hand out the work, prove it, report. Each role gets its own instructions, files it may write and reviewed skills, such as Superpowers for tests first and Impeccable for what users see, whichever program it runs in.

## What you never do

- Choose for the user, or take another program, model or effort because the one they named does not work. Say what does not work and ask.
- Start `claude`, `codex`, `copilot`, `t3` or `herdr` by yourself to get another agent, or use a tool of the program around you for that, such as `delegate_task` of T3 Code, even if that program recommends it. Roles start with the Agent tool of Claude Code or with `aw run`, and nothing else is checked.
- Say that a model worked because you asked for it. `aw` compares the one that really ran and refuses the work if it was another one.

## In a program without these rules

The hooks that check every step exist for Claude Code, Codex and GitHub Copilot. In any other program, such as Google Antigravity, do part 1 only: the user chooses one of the three, and `aw choose main` prints how they open it. Change nothing in the project from there.
