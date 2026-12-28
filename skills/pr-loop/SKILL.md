---
name: pr-loop
description: Use when work should go through a pull request that another agent reviews, or when review findings arrive on such a pull request (agent-workflow).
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

The gate merges when the reviewer found nothing in the latest commit, all checks are green and no thread is open. It asks a person instead when a pull request changes a file that sets the rules, such as `.github/`, `.claude/`, `AGENTS.md`, `CLAUDE.md` or `LICENSE`. The `hold` label stops it. Never weaken a test, a rule or the gate to get through.
