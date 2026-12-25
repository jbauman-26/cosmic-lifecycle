# cosmic status

One-screen summary: setup, sources, trust, the daily sync and updates.

## Usage

```
cosmic status [options]
```

From `cosmic status --help` on this branch. The command has no flags of its own besides help. Global flags such as `--format json` still apply.

## Flags

| Flag | Meaning |
|---|---|
| `-h`, `--help` | Show this help. |

## What it checks / What it writes

`status` reads the workspace if it exists and prints:

- CLI version
- Whether the database is set up
- Each built-in source, connected or not
- The trust line, once the workspace is set up
- Whether the daily sync is deployed
- The six setup steps, until all six are done

It writes nothing. A fresh home stayed empty after `status`.

On a fresh home the first lines were `lifecycle 0.25.0` and `Not set up. Run cosmic init, or follow cosmic docs quickstart`. Setup showed 0 of 6 steps done.

After `init --type shopify`, it showed `Database: local`, `Trust: Numbers not checked yet. Run cosmic reconcile.`, and 1 of 6 steps done.

`demo --type shopify` did not change this. After the demo on a fresh home, `status` still said the workspace was not set up.

## Tested examples

| Command | Setup | Exit code | Observed |
|---|---|---|---|
| `cosmic status` | Fresh home | 0 | Not set up. 0 of 6 steps done. |
| `cosmic status` | After `demo --type shopify` | 0 | Still not set up. |
| `cosmic status` | After `init --type shopify` | 0 | Database: local. 1 of 6 steps done. |
| `cosmic --format json status` | Fresh home | 0 | JSON with `setUp`, `sources`, `checklist`, and the other summary fields. |
