---
title: Skills
description: The skills of others that the roles use, what their review found and how to install them.
---

A skill is a text that tells a role how to do a certain kind of work. Of the skills of others the system uses only those that were reviewed, and it pins each of them to the reviewed commit. If a skill is not installed, the role works without it.

## Registry

| Skill | State | Roles | Review | Note |
|---|---|---|---|---|
| [superpowers](https://github.com/obra/superpowers) | on | orchestrator, coder, tester | limited | The whole plugin is installed. Its only hook adds its own introduction at the start of a session. It has its own place for documents, its own order of approvals and its own subagents; where they conflict this workflow counts, and the hook starts no agent that is not registered. |
| [ponytail](https://github.com/DietrichGebert/ponytail) | on | coder, refactor | passed | Only text. The whole plugin also brings hooks, so only the folder of the skill is installed. |
| [domain-modeling](https://github.com/mattpocock/skills) | on | analyst | limited | Only text. It wants to create files of its own, which the role may not write. |
| [codebase-design](https://github.com/mattpocock/skills) | on | designer | limited | Only text. One part wants to start subagents, which the hook does not allow. |
| [security-audit](https://github.com/cloudflare/security-audit-skill) | on | security | limited | The review of a single change was tried: it only reads git, uses no network and writes nothing into the repository. The full audit starts subagents, and `deps/scan-deps.cjs` sends the names of packages to osv.dev. |
| [impeccable](https://github.com/pbakaus/impeccable) | on | coder | limited | Its text was reviewed. Its launcher downloads a compiled program from GitHub and runs it; nobody can read what is in it, so the hook stops this program. |
| [archify](https://github.com/tt-a1i/archify) | off | designer | limited | It starts Chrome, asks archify.si for updates, and its analysis of code goes to api.github.com. Off by default, because Mermaid is enough for the design document. |
| [database-skills](https://github.com/planetscale/database-skills) | off | designer, coder | limited | Only text. For a new database it recommends its own product. Switch it on in a project that has a database. |
| [taste-skill](https://github.com/Leonxlnx/taste-skill) | off | — | not done | Its content was not reviewed, because `impeccable` does the same. |
| [ui-ux-pro-max](https://github.com/nextlevelbuilder/ui-ux-pro-max-skill) | off | — | not done | Its content was not reviewed, because `impeccable` does the same. |
| [andrej-karpathy-skills](https://github.com/multica-ai/andrej-karpathy-skills) | off | — | not used | It gives the same advice as `ponytail`. |
| [gsd](https://github.com/open-gsd/gsd-core) | off | — | not used | It plans and runs work in its own way, which conflicts with this workflow. The repository moved from gsd-build/get-shit-done. |
| [spartan-ai-toolkit](https://github.com/c0x12c/ai-toolkit) | off | — | not used | It plans and runs work in its own way, which conflicts with this workflow. |

- **passed** and **limited** ones can be switched on. A limited one is used under the condition that the note names.
- **not done**: its content was not reviewed, so it cannot be switched on.
- **not used**: it was left out because it conflicts with another skill or with this workflow.

The reviewed commits and the licenses are in [skills.json](https://github.com/ErgunKargun/agent-workflow/blob/master/skills.json) in the repository. `aw skills <name>` shows the details of a skill.

## Who uses it when

Every skill belongs to certain roles and a condition, for example "for an interface that the user will see". Without the condition the role does not load it. If a role wants to load a skill that is off or belongs to another role, the hook stops it. The roles that run with Codex (reviewer, documentation, refactor) use no skills.

A skill is only advice. If something conflicts, this is the order:

1. Security rules
2. The requirements you approved
3. The rules of the project
4. The design you approved
5. The instructions of the role
6. The skill

## Install

Run `aw skills` in the project. It prints the commands for the skills that are on but not installed, for example:

```bash
claude plugin install ponytail@agent-workflow
```

This repository is also a marketplace: it installs only the reviewed folder, and only from the reviewed commit. `superpowers` comes from Claude's official marketplace. To use the skills in the cloud, switch them on at [claude.ai/customize/plugins](https://claude.ai/customize/plugins), where you added the plugin.

## Switch on and off

Say "Switch the archify skill on" or "Switch ponytail off". It is kept like any other setting: `aw config publish`.

## New versions and new skills

Versions are not renewed by themselves. For a new version or a new skill:

1. Check that the source is the right repository, and check its license. Several projects can have the same name.
2. Read its text, hooks and scripts and what it does on the network. For a new version what changed since the last one is enough.
3. Write the result and the commit into `skills.json` and the same commit into `.claude-plugin/marketplace.json`. The tests fail if the two differ.
4. The change comes with a PR.
