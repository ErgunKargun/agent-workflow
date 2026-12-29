# Members

`createMembers({ store, mail, settings, now })` returns these functions. The times are on the page [settings](settings.md).

| Function | What it does | Errors |
|---|---|---|
| `register({ name, email })` | Adds a new member and returns the member. | `INVALID_EMAIL`, `EMAIL_TAKEN` |
| `requestSignIn(email)` | Sends a sign-in code if the address belongs to a member. It answers the same if the address is not registered. | — |
| `signIn(email, code)` | Returns the member if the code is right. A code is used once. | `INVALID_CODE` |
| `names(ids)` | Returns the names of the members in order. | — |

Expected errors are a `MemberError`; its `code` is one of the names above.

## Addresses

An address belongs to one member at most. Upper and lower case and spaces at the beginning and the end make no difference.
