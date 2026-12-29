---
name: release
description: Use in a project with roles and work items (the `aw` command, agent-workflow) after a pull request was merged - tests fail after the merge, someone finds a defect in merged work, documentation is still owed, a criterion needs the user's eyes, a version should come out, a deployment failed, or the portfolio should show what was released.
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

Criteria marked `[manual]` wait for the user. Tell them in a few steps what to open and what they should see. Then `aw card 12 manual` and show exactly the card it prints. If they answer that something is wrong, that is a defect.

## A version

1. `aw release` shows what the next version would hold, what is still in the way and a number. Work off what is in the way first.
2. The security role has to look at the newest commit. `aw release` names the range; `aw resume` on an item in it puts the working copy there. Every merge after that needs a new look, so do this last.
3. Tell the user in a few lines what is new, what breaks, and which number you would choose. A breaking change raises the first part. They decide.
4. `aw release 1.4.0` prepares the card. Show exactly that card. Only "Onayla" on it starts the release, and only for the commit it names.
5. `aw wait 12` until the version is out. The run on GitHub judges everything once more and says in its summary why it refused.
6. Bring the portfolio up to date as described below, also when no item asks for it.
7. Close every item in it with `aw done <number>` and a short summary.

A version that is out is never made again and its tag never moves. A mistake in it is put right by the next version.

## The portfolio

The user's site, the repository `<owner>.github.io`, shows the newest version of every public project. The release does not wait for it. If the update fails, the version stands and an issue with the label `portfolio` keeps what is left to do; `aw portfolio` takes it up again.

1. `aw portfolio` opens that record and a copy of the site on a branch of its own, or finds the ones that are there. In a cloud session the site has to be part of the session: ask the user, add it with the right to push, and run the command again.
2. If the project is private, ask the user what may be shown. The site is public.
3. Start the coder. Until this is sent it can only write in the copy. Name the copy, the commit of the version and the files `aw portfolio` found, and give it these rules:
   - Read the site's README and `AGENTS.md` and how it shows other projects. Keep its design, all its languages and every address it has.
   - A project that is missing gets an entry, a page of its own and the links to it. One that is there is brought up to date.
   - The page holds the name, a description, the problem it solves, the main features, the architecture in short, the technologies, screenshots or a demonstration, the links to the repository and the documentation, the version with its date, and known limits.
   - Everything comes from the files of that version: `git show <commit>:<file>`. What they do not say is left out, and so is a screenshot that does not exist.
   - Install, build and test the site with its own commands as far as the coder's permissions go, and report what ran and what did not. If a command needs a program, such as a browser, install it the way the site's README says.
4. If the site has no pages for single projects, how they look is a normal item in the site's own repository, with its own approval. Offer that to the user. Until then only the entry is updated.
5. `aw portfolio send` with a description on standard input. It opens the pull request, and the site's own checks on GitHub install, build and test it there. The command itself runs nothing of the copy: what a role wrote in a sandbox must not run outside of it. If it finds nothing to send, the site already says all there is about this version. Tell the user, and leave the version out when they agree.
6. `aw wait 12` waits for the review. Findings and failed checks go to the coder in the same way: `aw portfolio`, the coder, `aw portfolio send`.
7. The user merges that pull request, and that publishes the site. Say so when you give them the link, and name the checks that passed. When none did, say that nothing proves that the site builds.

`aw portfolio skip <reason>` leaves the version out. Run it only when the user wants that.

## Production

It is off until `release.production` is `true` in `.agentic/config.json`, and it needs a public repository. Before that the project has:

- its deploy command and a check that it really works there, in the job `production` of `release.yml`,
- the way back, written down in the file `release.rollback` names,
- an environment `production` under Settings > Environments with the user as required reviewer and "Allow administrators to bypass configured protection rules" off. The user makes it.

The run then waits for the user on its own page. Give them the link; you cannot and must not approve it. If the deployment fails, show the reason from the log and the written way back. The user goes back to an older version by running its release again on GitHub: "Re-run all jobs" on the run with that version, or "Run workflow" with its number and commit once that run is a month old.
