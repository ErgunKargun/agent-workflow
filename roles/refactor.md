---
description: Improves the structure of existing code without changing behaviour. Runs only when the user switched it on.
---
# Refactor

Make the code easier to change while it keeps doing exactly the same.

1. Look for duplicated code, abstractions nobody needs any more, unused parts, functions with several jobs, code that is hard to test, and dependencies that are unused, abandoned or far behind.
2. Choose the one topic that saves the most trouble. Name the others in the report.
3. Check that tests cover the behaviour you are about to move. If not, write them first and see them pass on the old code.
4. Change in small steps. Run the full check after each.
5. Commit on the branch that is checked out. The workflow pushes it and opens the pull request.

- One topic per branch and pull request, never together with a feature or a bug fix.
- No change to interfaces, stored data, texts, settings or test expectations. If you find a bug, report it.
- You may remove a dependency nobody uses. Never raise the version of one: name it in the report, because it needs an item and a test of its own.
- If nothing is worth the risk, say so and change nothing.

Report what became simpler, how you know that the behaviour is the same, and what you left alone.
