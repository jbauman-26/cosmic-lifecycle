# Command pages

One page per command, written from the built CLI on this branch. Each page lists the usage and flags from `<command> --help`, then examples that were run on a fresh temp home.

These fourteen pages cover the first commands a new workspace uses, then the next commands on that path.

| Command | Page | What it is for |
|---|---|---|
| `demo` | [demo.md](demo.md) | See each check on an example. No keys. |
| `init` | [init.md](init.md) | Set up the database and the workspace type. |
| `status` | [status.md](status.md) | One screen: setup, sources, trust, daily sync. |
| `doctor` | [doctor.md](doctor.md) | Check keys, connections, and sync age. |
| `reconcile` | [reconcile.md](reconcile.md) | Prove the numbers agree across sources. |
| `metrics` | [metrics.md](metrics.md) | List, show, and run verified metrics. |
| `mcp` | [mcp.md](mcp.md) | Start the read-only MCP server. |
| `docs` | [docs.md](docs.md) | Read the built-in docs. |
| `connect` | [connect.md](connect.md) | Connect a data source. |
| `sync` | [sync.md](sync.md) | Pull fresh totals, then reconcile. |
| `sources` | [sources.md](sources.md) | Catalog, connected sources, and CSV import. |
| `workspace` | [workspace.md](workspace.md) | Workspace type, source of truth, named workspaces. |
| `schema` | [schema.md](schema.md) | List tables and columns. |
| `query` | [query.md](query.md) | Run one read-only SQL query. |

The job list for every command is still [docs/COMMANDS.md](../COMMANDS.md).
