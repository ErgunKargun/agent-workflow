---
name: release
description: Use in a project with roles and work items (the `aw` command, agent-workflow) after a pull request was merged - tests fail after the merge, someone finds a defect in merged work, documentation is still owed, a criterion needs the user's eyes, a version should come out, or a deployment failed.
---

# From the merge to the release

`aw status 12` names the next step. This is what the steps need. Nothing here is done by hand in another way: the tests, the records and the release each have their command.

## The tests after the merge

The gate starts `post-merge.yml` after every merge. `aw wait 12` waits for it. What fails becomes an issue with the label `defect`, once for each failure. While one is open, no version comes out. It closes by itself when a later run has seen the same test pass, so a correction keeps the name of that test. A test that is skipped, renamed or taken out proves nothing: the record then stays open and says so in a comment, and only the user closes it.

1. Find the cause in the log of the run. If something outside failed, such as a service that was away, start the tests again: `aw test`.
2. Otherwise `aw fix 12 34` opens a branch for record 34. The approvals of item 12 still hold, because what is expected has not changed. Coder and tester work as before, then `aw pr 12`.
3. If the approved text itself is wrong, that is a new item.
4. A record that names no open item gets one of its own: `aw new fix <title>`. A record of the tests closes by itself once they pass. Any other one the user closes on GitHub after the merge.

## A defect somebody finds in merged work

`aw defect 12 <title>`, with what was done, what was expected and what happened on standard input. Then `aw fix` as above.

In a public repository an issue is no place for a security problem that is not fixed yet. Open a draft advisory, which only the maintainers see, and write nothing but its number into the record:

```bash
gh api -X POST repos/OWNER/REPO/security-advisories --input - <<'JSON'
{ "summary": "...", "description": "...", "severity": "high", "vulnerabilities": [{ "package": { "ecosystem": "other", "name": "REPO" } }] }
JSON
```

If that is refused, tell only the user.

## Documentation that cannot be written now

`aw debt 12 <reason>` writes it down. The merge may go on, the release waits. Later `aw fix 12 <record>` opens the branch for it.

## What only the user can check

Criteria marked `[elle]` wait for the user. Tell them in a few steps what to open and what they should see. Then `aw card 12 manual` and show exactly the card it prints. If they answer that something is wrong, that is a defect.

## A version

1. `aw release` shows what the next version would hold, what is still in the way and a number. Work off what is in the way first.
2. The security role has to look at the newest commit. `aw release` names the range; `aw resume` on an item in it puts the working copy there. Every merge after that needs a new look, so do this last.
3. Tell the user in a few lines what is new, what breaks, and which number you would choose. A breaking change raises the first part. They decide.
4. `aw release 1.4.0` prepares the card. Show exactly that card. Only "Onayla" on it starts the release, and only for the commit it names.
5. `aw wait 12` until the version is out. The run on GitHub judges everything once more and says in its summary why it refused.
6. Close every item in it with `aw done <number>` and a short summary.

A version that is out is never made again and its tag never moves. A mistake in it is put right by the next version.

## Production

It is off until `release.production` is `true` in `.agentic/config.json`, and it needs a public repository. Before that the project has:

- its deploy command and a check that it really works there, in the job `production` of `release.yml`,
- the way back, written down in the file `release.rollback` names,
- an environment `production` under Settings > Environments with the user as required reviewer and "Allow administrators to bypass configured protection rules" off. The user makes it.

The run then waits for the user on its own page. Give them the link; you cannot and must not approve it. If the deployment fails, show the reason from the log and the written way back. The user goes back to an older version by running its release again on GitHub: "Re-run all jobs" on the run with that version, or "Run workflow" with its number and commit once that run is a month old.
