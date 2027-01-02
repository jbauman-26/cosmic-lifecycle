# cosmic reconcile

Prove the numbers agree across sources.

## Usage

```
cosmic reconcile [options]
```

From `cosmic reconcile --help` on this branch.

## Flags

| Flag | Meaning |
|---|---|
| `-h`, `--help` | Show this help. |

Help also prints the exit codes: 0 the checks passed, 1 a check failed, 3 nothing was checked (every check was skipped).

## What it checks / What it writes

`reconcile` opens the workspace database, runs the agreement checks for the sources that have synced, and prints each check. After `init`, with no sync yet, a live run printed:

```
Nothing to check yet: no source has synced.
```

and exited 3. That matches the help line for "nothing was checked".

On a fresh home, and after `demo --type shopify` alone, the command never opened a store. It printed `Error: Not set up yet.` and exited 1.

The demo runs its own in-memory checks. Those results are not stored in the workspace, so they do not change a later `reconcile`.

On an empty setup the command writes nothing. After `init` it opens the local database. This slice did not sync a source, so it did not record a passed or failed check.

## Tested examples

| Command | Setup | Exit code | Observed |
|---|---|---|---|
| `cosmic reconcile` | Fresh home | 1 | Not set up yet. |
| `cosmic reconcile` | After `demo --type shopify` | 1 | Not set up yet. |
| `cosmic reconcile` | After `init --type shopify` | 3 | Nothing to check yet: no source has synced. |
| `cosmic reconcile` | After `init --type saas` | 3 | Same unchecked result. Next connect line named Stripe. |
| `cosmic --format json reconcile` | After `init --type shopify` | 3 | JSON result, still unchecked. |
