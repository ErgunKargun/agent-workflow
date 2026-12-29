# Change the e-mail address

## Goal and users

Members change their e-mail address themselves, without writing to the support team. The application that uses this library calls the functions.

## Behaviour today

The address is set only at registration (`register`) and never changes afterwards. The sign-in code goes to that address and is valid for ten minutes.

## Requirements

- REQ-12-1 A member starts the change by giving the new address; a code of six digits goes to the new address.
- REQ-12-2 The address changes only when this code is entered correctly. How long the code is valid can be set, 30 minutes by default.
- REQ-12-3 After the change only the new address signs in.
- REQ-12-4 The old address is told about the change.

## Acceptance criteria

- AC-12-1 (REQ-12-1) [test] A malformed address returns the error `INVALID_EMAIL` and no mail is sent.
- AC-12-2 (REQ-12-1) [test] An address that a member has returns the error `EMAIL_TAKEN` and no mail is sent, even if it is written with other upper and lower case letters or spaces and even if it is the member's own address.
- AC-12-3 (REQ-12-2) [test] When the right code is entered, the new address becomes the address of the member. Nothing changes before the code is entered.
- AC-12-4 (REQ-12-2) [test] If the code is wrong, empty, expired or already used, an error is returned and the address stays as it is. For a wrong, empty or expired code the error is `INVALID_CODE`.
- AC-12-5 (REQ-12-2) [test] If two members confirm the same address at the same time, only one of them gets it; the other gets `EMAIL_TAKEN` and keeps the old address.
- AC-12-6 (REQ-12-3) [test] The new address can sign in. A sign-in code that was sent to the old address before the change no longer works.
- AC-12-7 (REQ-12-4) [test] After the change a message goes to the old address; none goes before the code is entered.

## Business rules

- BR-12-1 An address belongs to one member at most.
- BR-12-2 Addresses are compared without regard to upper and lower case and to spaces at the beginning and the end.
- BR-12-3 An address that is not verified is written to no member.
- BR-12-4 Somebody else can register with the old address that a member has left.

## Security

- The new address is not used before the code, and the old one is told. So an address that is mistyped or belongs to somebody else is never tied to the account.
- `EMAIL_TAKEN` tells that an address is registered. This was accepted on purpose: only a member who is signed in can call the function.

## Performance

none

## Data

The pending change is kept in the store with its code and the time until which it is valid. The member's address and the record of the address change. Old records need no migration.

## Outside services

The existing `mail.send` is used.

## Simultaneous use

Two members cannot take the same address at the same time (AC-12-5).

## Compatibility

The existing functions and their errors stay as they are.

## Errors and edge cases

- When the member starts a new request, the code of the one before is no longer valid.
- When the same code is entered twice, the second time returns an error; the name of the error does not matter.

## Constraints

The project gets no dependency.

## Assumptions

- The application passes the id of a member who is signed in to the functions. It also limits the number of requests and tries for a code, as it does for the sign-in code.
- Calls to the store and to the mail service succeed. Undoing a call that stops halfway is not part of this work.

## Open questions

none

## Risks

- If the new address is mistyped, the code goes to somebody else. The account is not affected, because the code is not entered.

## Out of scope

- A change of the address by the support team.
- Taking the change back from the old address.

## Definition of done

All `[test]` criteria are proven by tests, `npm test` passes, `docs/` is up to date.
