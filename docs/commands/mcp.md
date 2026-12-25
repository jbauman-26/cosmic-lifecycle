# cosmic mcp

Start the read-only MCP server.

## Usage

```
cosmic mcp [options]
```

From `cosmic mcp --help` on this branch. The command has no flags of its own besides help.

## Flags

| Flag | Meaning |
|---|---|
| `-h`, `--help` | Show this help. |

## What it checks / What it writes

`cosmic mcp` starts a stdio MCP server and waits for a client. It does not print a usage banner. Help is the way to see the command description without starting the server.

On a fresh home the server still starts. A live initialize call returned:

- `serverInfo.name`: `cosmic-lifecycle`
- `serverInfo.version`: `0.25.0`
- instructions that the workspace is not set up yet, and that tools needing the workspace answer `Not set up yet`

That handshake left the home folder without `config.json`. After `init`, the same handshake returned `serverInfo.name` `cosmic-lifecycle` again, and the instructions no longer said the workspace was unset.

The server is read-only. Tools include metrics, schema, query, reconcile, files, and owner notes. There is no sync tool and no connect tool.

## Current add line on main

This page records the strings that `main` ships. It does not pick a new CLI name or MCP name.

The handshake name from `cosmic mcp` is `cosmic-lifecycle`.

The `claude mcp add` line is not the same in every file on `main`:

- `README.md` uses `claude mcp add cosmic -- cosmic mcp`
- `cosmic docs quickstart` and `llms.txt` use `claude mcp add lifecycle -- cosmic mcp`

`docs/COMMANDS.md` still names the job `lifecycle mcp`. The binary on this branch also accepts `cosmic`, `starstead`, `lifecycle`, and `cosmic-lifecycle`. Help printed `Usage: cosmic mcp [options]` when the CLI was started as `node dist/cli.js`.

## Tested examples

| Command | Setup | Exit code | Observed |
|---|---|---|---|
| `cosmic mcp --help` | Any | 0 | `Start the read-only MCP server`. |
| MCP `initialize` against `cosmic mcp` | Fresh home | server stayed up | `serverInfo.name` was `cosmic-lifecycle`. Home had no `config.json`. |
| MCP `initialize` against `cosmic mcp` | After `init --type shopify` | server stayed up | `serverInfo.name` was still `cosmic-lifecycle`. |
