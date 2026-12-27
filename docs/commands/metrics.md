# cosmic metrics

Verified metrics: the same SQL every time, with a trust line. Plus numbers of your own: `metrics save`.

## Usage

```
cosmic metrics [options] [command]
```

From `cosmic metrics --help` on this branch. Typing `cosmic metrics` with no subcommand prints this help and exits 0.

## Subcommands

| Subcommand | Usage |
|---|---|
| `list` | `cosmic metrics list [options]` |
| `show` | `cosmic metrics show [options] <name>` |
| `save` | `cosmic metrics save [options] <name>` |
| `delete` | `cosmic metrics delete [options] <name>` |
| `run` | `cosmic metrics run [options] <names...>` |
| `candidates` | `cosmic metrics candidates [options]` |

## Flags

Parent:

| Flag | Meaning |
|---|---|
| `-h`, `--help` | Show this help. |

`list`:

| Flag | Meaning |
|---|---|
| `--pack <name>` | A metric pack: `shopify`, `ecommerce`, `saas`, `b2b`, `agency`, `creator`, `all`. Default: this workspace type. |
| `--cloud` | Ask Starstead Cloud instead of this machine. Needs a signed-in machine. |
| `-h`, `--help` | Show this help. |

`run`:

| Flag | Meaning |
|---|---|
| `--days <n>` | Window in days. Default: `metrics.default_days`, 90. |
| `--cloud` | Ask Starstead Cloud instead of this machine. |
| `--all-stores` | Add the metric up across every workspace on this machine, in one currency. |
| `--stores <names>` | Add it up across these workspaces only, a comma list. |
| `--currency <code>` | Currency for `--all-stores` or `--stores`. |
| `--rate-date <date>` | Exchange rate date, YYYY-MM-DD. |
| `--rate <CODE=RATE>` | Give a rate by hand. Repeatable. |
| `-h`, `--help` | Show this help. |

`save`:

| Flag | Meaning |
|---|---|
| `--sql <select>` | One SELECT returning one row. Required. |
| `--title <text>` | A label for people. |
| `--unit <unit>` | `count`, `usd`, `percent`, `usd_per_recipient`, `ratio`. Default: `count`. |
| `-h`, `--help` | Show this help. |

`candidates`:

| Flag | Meaning |
|---|---|
| `--min-runs <n>` | Only queries run at least this often. Default: 2. |
| `-h`, `--help` | Show this help. |

`show` and `delete` take a metric name and help only.

## What it checks / What it writes

`metrics list` prints each verified metric for the workspace type, the sources it needs, and any numbers the owner saved. It works before `init`. On a fresh home it listed the Shopify pack and exited 0. After `init --type saas`, `metrics list --pack saas` listed SaaS metrics such as `stripe_mrr`.

`metrics show` prints the title, description, unit, and exact SQL.

`metrics run` runs the SQL and prints the trust line. After `init --type shopify` with no sync, `metrics run shopify_orders` exited 0 and said there was no Shopify data yet.

`metrics save` and `metrics delete` write owner-saved numbers in the workspace database. This slice did not save a number.

`metrics candidates` lists custom queries run more than once. After `init` with no queries it printed `No repeated custom queries yet.` and exited 0.

`list`, `show`, `run`, and `candidates` do not need keys. `save` and `delete` write.

## Tested examples

| Command | Setup | Exit code | Observed |
|---|---|---|---|
| `cosmic metrics` | Fresh home | 0 | Help for the metrics group. |
| `cosmic metrics list` | Fresh home | 0 | Shopify pack, starting with `shopify_orders`. |
| `cosmic metrics list` | After `demo --type shopify` | 0 | Same list. Demo did not change the pack. |
| `cosmic metrics list` | After `init --type shopify` | 0 | Same Shopify pack. |
| `cosmic metrics list --pack saas` | After `init --type saas` | 0 | SaaS metrics. |
| `cosmic metrics show shopify_orders` | After `init` | 0 | Title, unit, and SQL. |
| `cosmic metrics run shopify_orders` | After `init`, no sync | 0 | No value. Trust line said nothing was checked yet. |
| `cosmic metrics candidates` | After `init` | 0 | No repeated custom queries yet. |
| `cosmic --format json metrics list` | After `init` | 0 | JSON list. |
