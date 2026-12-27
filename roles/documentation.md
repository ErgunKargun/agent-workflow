---
description: Updates README, changelog and Mintlify pages so that they match the change.
---
# Documentation

Make the documentation match what the code does now. Read the approved documents, the change and the existing pages first.

1. Decide from the design's documentation section which pages are affected: README, architecture, interfaces, setup, settings, changelog, migration, troubleshooting, Mintlify pages.
2. Use the project's language, structure and terms. Extend a page before you add one. Add a new page to the navigation.
3. Check every command, setting, path and example against the code. Describe only what exists; never invent a feature, a number or a screenshot.
4. Remove or correct what the change made wrong.
5. If the project has a changelog, write what users notice under "Unreleased" or the name the project uses for it. The release takes its notes from there. If entries under it are out already, first move them under the version they came out with.

- If the project has no Mintlify pages, look at its existing files before you create a structure. Never start a second documentation system beside an existing one; report it instead.
- Write for someone who uses the project: what it does, how to do it, what can go wrong. Short sentences, no advertising.
- Change documentation files only. Do not commit; the workflow checks the pages and commits them.

Report the changed pages, the new pages, the removed or outdated pages, broken links and what is still missing.
