---
size: normal
risk: high
docs: yes
---

# Change the e-mail address: design

## Affected parts

`src/members.js` and `src/settings.js`. `src/store.js` stays as it is.

## Options and decisions

1. **Two new functions in `members.js` (chosen).** They use the existing `normalize`, `isEmail`, `newCode` and the store. The file grows a little.
2. **A module of its own.** The rules for addresses would stand in two places or be exported. At this size it gains nothing.

Decisions:

- `store.add` keeps an address with one member, because it checks and writes in one step.
- Instead of deleting the old sign-in code, `signIn` checks that the member's address is still the one that was entered. So a code that was requested during the change is invalid too.

## Interface and data changes

- `requestEmailChange(id, email)`: starts the change, returns nothing. Errors: `INVALID_EMAIL`, `EMAIL_TAKEN`.
- `confirmEmailChange(id, code)`: changes the address and returns the updated member. Errors: `INVALID_CODE`, `EMAIL_TAKEN`.
- `settings.emailChangeMinutes`: how long the code is valid, 30 by default.
- New kind in the store: `email-change`, its key is the id of the member, its value `{ address, code, until }`.

## Migration and rollback

No data is migrated. To roll back, go back to the version before; `email-change` records that stay in the store have no effect.

## Tasks

### 1. Start the change

- Requirement: REQ-12-1. For the setting of the time REQ-12-2.
- Files: `src/members.js`, `src/settings.js`, `test/`
- Depends on: none
- Tests: malformed address, registered address, address written differently, code that was sent
- Risk: normal
- Finished when: the code goes to the new address, the record of the member stays as it is, `npm test` passes.

### 2. Confirm with the code

- Requirement: REQ-12-2, REQ-12-3, REQ-12-4
- Files: `src/members.js`, `test/`
- Depends on: 1
- Tests: right, wrong, empty, expired and used code; two confirmations at the same time; sign-in with the old and the new address; the message to the old address
- Risk: high, it affects the sign-in
- Finished when: the address changes, the old address cannot sign in, `npm test` passes.

## Dependencies

none

## Documentation

`docs/members.md` describes the two new functions and their errors, `docs/settings.md` the new setting. The documentation role writes the pages.

## Risk level

High: it affects the sign-in and personal data.
