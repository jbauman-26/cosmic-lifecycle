# cosmic sources

What can be connected, and what is connected.

## Usage

```
cosmic sources [options] [command]
```

From `cosmic sources --help` on this branch. Typing `cosmic sources` with no subcommand runs `sources list`.

## Subcommands

| Subcommand | Usage |
|---|---|
| `catalog` | `cosmic sources catalog [options]` |
| `list` | `cosmic sources list [options]` |
| `import` | `cosmic sources import [options] <name>` |

## Flags

Parent:

| Flag | Meaning |
|---|---|
| `-h`, `--help` | Show this help. |

`catalog`:

| Flag | Meaning |
|---|---|
| `--query <text>` | Search by name, slug or category. |
| `--category <name>` | Only one category, such as reviews or helpdesk. |
| `--readiness <level>` | `native`, `tested`, `built` or `planned`. |
| `--type <type>` | Only the sources a workspace of this type usually connects: `shopify`, `ecommerce`, `saas`, `b2b`, `agency`, `creator`. |
| `-h`, `--help` | Show this help. |

`list`:

| Flag | Meaning |
|---|---|
| `--cloud` | Ask Starstead Cloud instead of this machine. Needs a signed-in machine. |
| `-h`, `--help` | Show this help. |

`import`:

| Flag | Meaning |
|---|---|
| `--csv <file>` | CSV of daily totals. Required. |
| `--date-column <name>` | The date column. Default: `date`. |
| `-h`, `--help` | Show this help. |

## What it checks / What it writes

`sources list` prints each built-in source, connected or not, and the next command. On a fresh home every source said `not connected` and `Next: cosmic init`. Exit 0. After `init --type shopify`, the next lines named the connect commands.

`sources catalog` lists built-in sources and warehouse connectors. `--readiness native` listed the built-in sources. `--type saas` listed GA4, Stripe, Meta Ads, and HubSpot. `--category reviews` listed six warehouse connectors. `--query shopify` and `--query klaviyo` printed no built-in rows in a live run. `--query northwind` did the same.

`sources import` writes a custom table. After `init --type shopify`, a Northwind CSV with `date,orders,revenue` imported 2 days into `custom_northwind`. A QA fake CSV with `--date-column day` imported 1 day into `custom_qa_fake`. Import on a fresh home printed `Not set up yet.` Import of a missing file exited 1.

`list` and `catalog` write nothing. `import` writes the custom table.

## Tested examples

| Command | Setup | Exit code | Observed |
|---|---|---|---|
| `cosmic sources` | Fresh home | 0 | Same as `sources list`. All sources not connected. |
| `cosmic sources list` | After `init --type shopify` | 0 | All built-in sources not connected. Next lines name connect. |
| `cosmic sources catalog` | Fresh home | 0 | Built-in list, then warehouse connectors. |
| `cosmic sources catalog --readiness native` | After `init` | 0 | Built-in sources only. |
| `cosmic sources catalog --type saas` | After `init` | 0 | SaaS usual sources. |
| `cosmic sources catalog --category reviews` | After `init` | 0 | Six review connectors. |
| `cosmic sources catalog --query shopify` | After `init` | 0 | No built-in rows. Warehouse connectors (0). |
| `cosmic sources import northwind --csv FILE` | After `init` | 0 | Imported 2 days into `custom_northwind`. |
| `cosmic sources import qa_fake --csv FILE --date-column day` | After `init` | 0 | Imported 1 day into `custom_qa_fake`. |
| `cosmic sources import northwind --csv FILE` | Fresh home | 1 | Not set up yet. |
| `cosmic sources nope` | After `init` | 1 | Unknown sources command. |
