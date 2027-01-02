# cosmic workspace

What kind of business this workspace is, its source of truth, and named workspaces.

## Usage

```
cosmic workspace [options] [command]
```

From `cosmic workspace --help` on this branch. Typing `cosmic workspace` with no subcommand prints this help and exits 0.

## Subcommands

| Subcommand | Usage |
|---|---|
| `show` | `cosmic workspace show [options]` |
| `list` | `cosmic workspace list [options]` |

## Flags

Parent, `show`, and `list`:

| Flag | Meaning |
|---|---|
| `-h`, `--help` | Show this help. |

Global flags such as `--workspace <name>` and `--format json` still apply.

## What it checks / What it writes

`workspace show` reads the workspace type, source of truth, usual sources, and metric pack. It writes nothing. On a fresh home it still answered: `Workspace: default (Shopify store)`, source of truth Shopify orders. After `init --type shopify` the same lines printed. After `init --type saas` it showed `SaaS or subscription` and Stripe as the source of truth.

`workspace list` prints named workspaces on this machine. A fresh home printed `No named workspaces. Make one with: cosmic --workspace NAME init --type agency`.

A named workspace `test-brand` was created with `--workspace test-brand init --type agency`. `workspace list` then printed `test-brand  agency, checked against nothing`. `workspace show` with `LIFECYCLE_WORKSPACE=test-brand` printed `Workspace: test-brand (Agency client)` and source of truth not set.

The name `test_brand` was refused. A live run printed `A workspace name is 1 to 40 lowercase letters, numbers and dashes.`

## Tested examples

| Command | Setup | Exit code | Observed |
|---|---|---|---|
| `cosmic workspace` | Fresh home | 0 | Help for the workspace group. |
| `cosmic workspace show` | Fresh home | 0 | Default Shopify store. |
| `cosmic workspace list` | Fresh home | 0 | No named workspaces. |
| `cosmic workspace show` | After `init --type shopify` | 0 | Same Shopify store lines. |
| `cosmic workspace show` | After `init --type saas` | 0 | SaaS or subscription. Stripe. |
| `cosmic --format json workspace show` | After `init --type shopify` | 0 | JSON with `type`, `reference`, `sources`, `pack`. |
| `cosmic --workspace test-brand init --type agency` | Named home | 0 | Agency client. Source of truth not set. |
| `cosmic workspace list` | After named init | 0 | `test-brand  agency, checked against nothing`. |
| `cosmic --workspace test_brand init --type agency` | Named home | 1 | Underscore is not allowed in the name. |
