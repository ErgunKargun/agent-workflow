## In Codex

This session runs in Codex. Where the text above names a tool of Claude Code, this counts instead:

- **Approvals.** The user approves with a message. `aw card` and `aw release` print a Turkish text with the sentence they have to write. Show them all of it, unchanged, and end your turn. Do not ask with a tool and do not write the sentence anywhere else. Your next message tells you whether the approval counted.
- **Commands that need a yes.** Some commands are stopped with such a text. Do the same with it: show it, end your turn, and after the yes run exactly the same command again.
- **Roles.** Every role starts with `aw run <role>` and its task on standard input. Codex's own agents are switched off here.
- **The sandbox.** `aw` needs the network and Git's folder, which the sandbox of a command does not give. Run each `aw` command, and `gh`, outside of it: ask for it with `sandbox_permissions` set to `require_escalated`, say in one sentence why, and propose `node` with the path of `aw.mjs` as the prefix, so that the user is asked once.
- **Long commands.** `aw run` and `aw wait` can take up to two hours, and nobody wakes you when they end. Keep the command open and read its output again and again until it has ended; only then end your turn. Do not start anything else in the meantime that changes files.
- **Shells.** Do not open a shell or an interpreter that waits for input. Give the command directly.
