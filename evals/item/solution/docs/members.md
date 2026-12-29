# Members

`createMembers({ store, mail, settings, now })` returns these functions. The times are on the page [settings](settings.md).

| Function | What it does | Errors |
|---|---|---|
| `register({ name, email })` | Adds a new member and returns the member. | `INVALID_EMAIL`, `EMAIL_TAKEN` |
| `requestSignIn(email)` | Sends a sign-in code if the address belongs to a member. It answers the same if the address is not registered. | — |
| `signIn(email, code)` | Returns the member if the code is right. A code is used once. | `INVALID_CODE` |
| `requestEmailChange(id, email)` | Sends a code to the new address to verify it. The address of the member does not change yet. | `INVALID_EMAIL`, `EMAIL_TAKEN` |
| `confirmEmailChange(id, code)` | If the code is right, changes the address, tells the old address and returns the updated member. | `INVALID_CODE`, `EMAIL_TAKEN` |
| `names(ids)` | Returns the names of the members in order. | — |

Expected errors are a `MemberError`; its `code` is one of the names above.

## Addresses

An address belongs to one member at most. Upper and lower case and spaces at the beginning and the end make no difference.

After a change only the new address signs in. A sign-in code that was sent to the old address no longer works, and somebody else can register with the old address. If two members confirm the same address at the same time, only one of them gets it; the other sees the error `EMAIL_TAKEN`.
