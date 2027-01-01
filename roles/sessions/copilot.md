## In GitHub Copilot

This session runs in GitHub Copilot. Where the text above names a tool of Claude Code, this counts instead:

- **Approvals.** The user approves with a message. `aw card` and `aw release` print a Turkish text with the sentence they have to write. Show them all of it, unchanged, and end your turn. Do not ask with a tool and do not write the sentence anywhere else. Your next message tells you whether the approval counted.
- **Commands that need a yes.** Some commands are stopped with such a text. Do the same with it: show it, end your turn, and after the yes run exactly the same command again.
- **Roles.** Every role starts with `aw run <role>` and its task on standard input. Copilot's own agents are switched off here.
- **Long commands.** `aw run` and `aw wait` can take up to two hours. Start them with `mode` set to `async` and without `detach`; you are told when they end. Until then start nothing that changes files.
