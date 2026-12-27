# cosmic docs

Read the built-in docs. With no topic, lists the topics.

## Usage

```
cosmic docs [options] [topic]
```

From `cosmic docs --help` on this branch.

## Flags

| Flag | Meaning |
|---|---|
| `-h`, `--help` | Show this help. |

The optional `topic` is one of: `setup`, `quickstart`, `agents`, `workspaces`, `kits`, `commands`, `cloud`, `tools`, `warehouse`, `troubleshooting`.

## What it checks / What it writes

`docs` prints a topic list, or one built-in page. It does not open the workspace database and it writes nothing. A fresh home stayed empty after `docs` and after `docs quickstart`.

With no topic, a live run listed the ten topics and ended with `New here? cosmic docs quickstart`.

`docs quickstart` printed the three-step start: `cosmic demo`, then `cosmic init` and `cosmic sources import`, then the agent prompt.

`docs nope` printed `No doc named nope.` and exited 1. The next line was `cosmic docs commands`.

## Tested examples

All of these ran with `LIFECYCLE_HOME` set to a fresh temp folder, keychain off, and update checks off.

| Command | Exit code | Observed |
|---|---|---|
| `cosmic docs` | 0 | Ten topics, starting with `quickstart`. |
| `cosmic docs quickstart` | 0 | Quickstart page. First heading: Starstead CLI quickstart. |
| `cosmic docs setup` | 0 | Setup page. Opens with set the workspace type. |
| `cosmic docs workspaces` | 0 | Workspace types page. Names `cosmic workspace show`. |
| `cosmic docs commands` | 0 | Command list, starting with `cosmic demo`. |
| `cosmic docs nope` | 1 | `No doc named nope.` |
| `cosmic --format json docs` | 0 | JSON with a `topics` array. |
