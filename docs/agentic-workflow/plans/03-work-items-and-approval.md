# Step 3: record of an item and approval

> Work: with `superpowers:executing-plans`, task by task. The boxes show the progress.

**Goal:** Every item has a record on GitHub. No code starts without your approval on the card. Work that was cut off goes on in another session without repeating anything.

**Approach:** The form of the record, the check of the documents, the text of the card and the stage are pure functions. GitHub is reached only through `github.mjs`, with REST, so the same code works in the cloud. Only the hook writes an approval.

**Used:** the modules of step 2, `gh`, Git.

**Design:** [design.md](../design.md), sections 3, 4 and 6; scenarios 1-5 and 14.

## Verified by trying

- The hook for `PreToolUse` can change the text and the options of an `AskUserQuestion` card by returning `updatedInput` together with `ask`. An answer that the model filled in is dropped on the way.
- The answer reaches the hook for `PostToolUse` in `tool_response.answers` under the text of the question. A card that is closed produces no `PostToolUse`.
- The number of tokens of a role can be read from the `usage` fields in the file `agent_transcript_path`. The same message can stand in several lines. The sum is exactly what Claude Code reports at the end of the session.
- A role that ends with an API error produces `StopFailure`, not `SubagentStop`.
- If a role that ended gets a new message, the check of the start does not run. That is why it is checked again at its first tool.
- The author of an issue or PR that was opened in the cloud is the owner of the repository on GitHub.
- A draft PR cannot be opened in a private repository on every plan; GitHub returns 422.

## General limits

- The limits of step 2 apply.
- If the record cannot be read, there is no approval; a role that needs one does not start.
- Only an issue that the owner of the repository opened is the record of an item. Comments are never read.
- Before an issue, a branch or a PR is created, the same one is searched for. The request that creates it is not repeated by itself.
- No secret, no path of a file and no detail of an error is written into the record; in a public repository everybody can read it.

## What could be overlooked

1. The document can change while the card is open. An answer to the old text must not count as an approval of the new one. (Task 5)
2. The model can open a card with an option to approve without `aw`. The user must not believe that they have approved something. (Task 5)
3. The web editor of GitHub changes line endings. If the text is the same, the approval must not end. (Task 1)
4. A document can hold the marks of the record itself, for example when the documentation of this repository is written. The record must not break. (Task 1)
5. Two roles can end at the same moment. The records of both have to stay. (Task 4)
6. The connection can be cut after a branch or a PR was created and before the record was written. The second try has to find what is there. (Task 6)
7. The local draft can differ from the record. It must not be overwritten without a word when the work goes on. (Task 6)

## Task 1: the form of the record

**Files:** `scripts/record.mjs`, `test/record.test.mjs`

**Interface:**

- `EMPTY`: `{ v: 1, type: 'feature', branch: null, approvals: {}, runs: [], retried: {}, blocked: null }`
- `parse(body) → { state, request, requirements, design } | null`: `null` for an unknown version and a mark that is missing or there twice.
- `render(record) → string`: gives an error for a document that holds a mark and for a record of more than 65,000 characters.
- `fingerprint(text) → string`: SHA-256. The form of line endings, spaces at the end of a line and empty lines at the start and the end do not change the result.
- `approvals(record) → { requirements: boolean, design: boolean }`: valid if the fingerprint belongs to the text of today. The approval of the design also depends on the text of the requirements on that day; if the requirements change, it ends too.
- `approve(record, documents, at) → record`

- [x] Tests: `a record survives being written and read`, `an edit on github.com with other line endings keeps the approval`, `any other change of the text ends it`, `a changed requirement also ends the approval of the design`, `anything unknown or damaged is no record`, `a document with our own marks is refused`.
- [x] It is written, the tests pass, it is committed.

## Task 2: documents and card

**Files:** `scripts/documents.mjs`, `test/documents.test.mjs`

**Interface:**

- `readRequirements(text, number, { small }) → { problems: string[], ids: string[], counts }`
- `readDesign(text, ids, { small }) → { problems: string[], size, risk, docs, tasks }`: `ids` are the numbers of the requirements.
- `card({ kind, number, title, url, requirements, design }) → { question, header, options, multiSelect }`: `kind` is `requirements`, `design` or `small`.
- `example(number) → { requirements, design }`: the shortest valid documents of a small item. `aw card` shows them when there is no document.

**Rules**

- The lines `REQ`, `AC` and `BR` have to carry the right number of the item, and each number stands once. Every requirement needs an acceptance criterion, and every criterion needs a requirement that exists and the mark `[test]`, `[post-merge]` or `[manual]`. Lines in a code block do not count.
- The first three lines of the design carry the values `size`, `risk` and `docs`. Every requirement is in a task. A risky item cannot be small.
- In an item that is not small, every heading in the instructions of the role is needed.
- The card counts the numbers in the document itself. If there are open questions, their number is shown. For a small item it says which steps are left out.

- [x] Tests: `counts what a requirements document holds`, `names every gap between requirements and criteria`, `ignores examples in code blocks`, `the design covers every requirement`, `a risky job is never small`, `the card says what is approved and what is left out`, `the example for a small job passes as one`.
- [x] It is written, the tests pass, it is committed.

## Task 3: stage

**Files:** `scripts/stage.mjs`, `decide.mjs` (the result of the review and the checks become separate functions, the behaviour stays), `test/stage.test.mjs`

**Interface:**

- `stageOf(facts) → { stage, why, next, waitsFor: 'user' | 'orchestrator' | 'github' }`
- `failures(runs, role, since) → number`: tries that failed after the last run that succeeded or the last reset.
- `neededRoles(plan, runs) → string[]`: the needed roles that have not yet finished well with today's version of the approved documents.

This step works out the stages from DISCOVERY to MERGED and BLOCKED, FAILED and COMPLETED. POST_MERGE_TESTING, RELEASE_READY and DEPLOYING are added in step 4, DOCUMENTING and PORTFOLIO_UPDATING in step 5. Until then a merged item is closed with `aw done`.

- [x] Tests: `every stage follows from what is on GitHub` (one situation for every stage), `an unreadable record is blocked, never ready`, `what needs work comes before what only takes time`, `a closed pull request asks the user`.
- [x] It is written, the tests pass, it is committed.

## Task 4: the record on GitHub

**Files:** `scripts/github.mjs`, `scripts/store.mjs` (lock), `scripts/work.mjs`, `test/fake-gh.mjs` (a small GitHub that keeps its state in a file), `test/work.test.mjs`

**Interface:**

- `api(method, path, data)`: an error carries `status`. A request that reads is tried four times with growing pauses when the connection fails, one that writes is not.
- `withLock(folder, name, action)`: puts writes on the same computer in a queue. A lock whose owner has ended falls at once, others after ten minutes.
- `readWork(project, number) → work`, `listWork(project) → work[]`, `createWork(project, { type, title, request }) → work`, `changeWork(project, number, change) → work`: reads again right before the change.
- `readFacts(project, work) → facts`: PR, review, open comments, checks. Open comments are read from Claude's REST address in the cloud and from GraphQL on the computer. If the key has no permission "Checks", the checks are read from the jobs of Actions.
- `syncRuns(project, number)`: adds the runs on this computer to the record; if it cannot be reached, tries again with the next command.
- `catchUp(project, work)`: does the same for `status` and `wait`. If the record cannot be written, the state is worked out with the runs on this computer.
- `createWork` stops before it opens an issue if the `gh` account is not the owner of the repository. Otherwise the record would never count. `aw doctor` checks this too.
- The names of the checks that the gate looks at are in the setting `checks`.

- [x] Tests: `only an issue of the owner is a record`, `a second try finds the item it made`, `two roles that end together are both kept`, `runs that could not be written follow later, without what went wrong`, `checks are read from Actions when the key may not read them`.
- [x] It is written, the tests pass, it is committed.

## Task 5: approval card and conditions of the roles

**Files:** `scripts/approval.mjs`, `scripts/policy.mjs`, `scripts/hook.mjs`, `scripts/runs.mjs`, `hooks/hooks.json`, `test/policy.test.mjs`, `test/hook.test.mjs`, `test/card.test.mjs`, `test/roles.test.mjs`

**Rules**

- `aw card` writes the document into the record and puts the card into the file of the session. Before the card opens, the hook reads the record again; if the text is the same, it writes the question and the options itself.
- Every question with an option that holds "onayla" or "approve" counts as an approval card. It is refused if `aw card` did not prepare it. If the hook cannot run, no question card opens at all.
- If the answer is the approval and the text is still the same, the hook writes the approval. Every other answer is a request for a change.
- For a role that needs an approval: an item chosen in the session, a valid approval, the approved text in the working copy, the branch in the record for every role except `designer`, a limit of tries that is not reached.
- In a small item the coder can write the acceptance tests too.
- Changing the record without `aw` (`gh issue edit --body`, tools of a connector), opening an issue whose text is not in the command and running the hook by hand are refused. You are asked before an issue is closed, the limit of tries is reset, an item is cancelled or the item of another session is taken over.

- [x] Tests: `the card shows what aw prepared, whatever the main session wrote`, `an answer counts only for the text it was given to`, `a card that only looks like one is refused, other questions pass`, `a role starts only on the approved text and the branch of the work item`, `a role that keeps failing is not started again`, `a role that goes on after its end is checked like one that starts`.
- [x] It is written, the tests pass. In a real session with a cheap model: approval, request for a change, a card that is closed. It is committed.

## Task 6: commands for items

**Files:** `scripts/flow.mjs`, `scripts/items.mjs` (commands for items), `scripts/cli.mjs` (common helpers), `scripts/aw.mjs`, `scripts/doctor.mjs`, `roles/orchestrator.md`, `roles/coder.md`, `test/flow.test.mjs`, `test/items.test.mjs`, `README.md`, `design.md`

| Command | What it does |
|---|---|
| `aw new [fix\|chore\|docs] <title>` | Opens an item and chooses it for the session; reads the summary of the request from standard input. Who can see the repository is said at the start of the session, because after the item was opened it would be too late |
| `aw card <no> <requirements\|design\|small>` | Checks the document, writes it into the record, prepares the card |
| `aw start <no> [branch]` | Opens a branch from the latest default branch for an approved item and makes the approved documents its first commit |
| `aw pr <no>` | Sends the branch, opens or finds the draft PR; reads the description from standard input and looks for the seven headings |
| `aw pr <no> ready` | Opens the PR for review if the needed roles are done and everything was sent |
| `aw status [no]` | Shows the open items or the stage of one, the reason and who has to do what |
| `aw resume <no> [--takeover]` | Takes the item into the session, changes to the branch, writes missing documents from the record, says the next step. If another session has a role that did not finish, it needs `--takeover` |
| `aw wait <no>` | Waits until it is no longer the turn of GitHub, gives up after half an hour without news (for the background) |
| `aw usage <no>` | Shows the model, the time and the tokens of the roles; a value that cannot be read is "unknown" |
| `aw block <no> [reason]` | Puts the item on hold; without a reason it goes on |
| `aw retry <no> <role>` | Resets the number of tries |
| `aw done <no>`, `aw cancel <no>` | Closes a merged item with its summary; cancels an item |

- [x] Tests: `the branch starts at the newest default branch and holds the approved documents`, `new, start and pr find what an interrupted try left`, `an item is continued where it was left, and a draft is never overwritten`, `a pull request is opened for review only when everything is there`, `the unfinished role of another session stops resume`, `sessions that share a working copy change its branch one after the other`, `nobody changes the branch under a role that is at work`, `status shows the stage of every open item`.
- [x] The instructions of the orchestrator and the README are updated. The text at the start of a session stays below 10,000 characters.
- [x] A real conversation: from the request to the approval and from the branch to the draft PR (with a stand-in for GitHub). A second session goes on with the same item; the number of issues, branches and PRs stays the same (scenario 14).
- [x] It is committed.

## Task 7: trials with you

- [ ] The card opens in the desktop app and in a cloud session, and its answer is recorded.
- [ ] Duet sends a message to an open session. How the message looks to the hook and in the record of the session is read. If the sender can be recognised reliably, `approvals.duet` is added with a PR of its own; if not, the result is written into the design.

## Finished when

`npm test` passes in the four CI environments. In a real session designer and coder do not start without an approval and start after one on the card. Work that was cut off goes on in a second session without repeating anything.
