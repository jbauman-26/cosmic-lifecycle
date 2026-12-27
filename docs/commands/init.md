# cosmic init

Set up the database and say what kind of business this workspace is.

## Usage

```
cosmic init [options]
```

From `cosmic init --help` on this branch.

## Flags

| Flag | Meaning |
|---|---|
| `--database-url-env <name>` | Use your own Postgres instead of the local database. The value is the environment variable name, not the URL. |
| `--type <type>` | Workspace type: `shopify`, `ecommerce`, `saas`, `b2b`, `agency`, `creator`. Asked when not given in a terminal. `shopify` otherwise, and for every install made before 0.14.0. |
| `--reference <source>` | Source of truth the trust gate checks against: `shopify`, `stripe`, `hubspot`, `ga4` or `none`. Default: the one for the type. |
| `-h`, `--help` | Show this help. |

`init --yes` is not a valid flag on this branch. A live run printed `error: unknown option '--yes'` and exited 1.

## What it checks / What it writes

`init` writes `config.json` and a local database under the workspace home (`pgdata` for the default local database). It records the workspace type and the source of truth. It does not connect a source and it does not sync.

With no `--type` and no terminal, a new workspace is a Shopify store. The command says so and prints how to pick another type.

A second `init --type shopify` on the same home exits 0 and keeps the store type.

## Tested examples

Fresh temp home unless noted.

| Command | Exit code | Observed |
|---|---|---|
| `cosmic init` | 0 | `Ready. This workspace is set up as a Shopify store, the default.` |
| `cosmic init --type shopify` | 0 | `Ready. Workspace: Shopify store.` |
| `cosmic init --type saas` | 0 | `Ready. Workspace: SaaS or subscription.` Source of truth: Stripe. |
| `cosmic init --type ecommerce` | 0 | `Ready. Workspace: Other ecommerce.` |
| `cosmic init --type b2b` | 0 | Exit 0. |
| `cosmic init --type agency` | 0 | Exit 0. |
| `cosmic init --type creator` | 0 | Exit 0. |
| `cosmic init --type nope` | 1 | `Unknown workspace type nope.` |
| `cosmic init --yes` | 1 | Unknown option. |
| `cosmic init --database-url-env MISSING_DB_URL` | 1 | The named variable was empty. |
| `cosmic init --reference none` after `--type saas` | 0 | Source of truth: not set. |

After `init --type shopify`, `status` exited 0 and showed `Database: local`. `doctor` exited 1 because Klaviyo, Shopify, and the first sync were still missing. `reconcile` exited 3 because no source had synced.
