# cosmic schema

List tables and columns.

## Usage

```
cosmic schema [options] [table]
```

From `cosmic schema --help` on this branch.

## Flags

| Flag | Meaning |
|---|---|
| `--cloud` | Ask Starstead Cloud instead of this machine. Needs `cosmic login`. |
| `-h`, `--help` | Show this help. |

The optional `table` names one table. With no table, `schema` lists every public table.

## What it checks / What it writes

`schema` opens the workspace database and prints table names, columns, and types. It writes nothing.

On a fresh home it printed `Error: Not set up yet.` and exited 1.

After `init --type shopify`, a live run listed tables starting with `dim_flow`, `dim_campaign`, `dim_segment`, and `fact_flow_daily`, through the meta tables. There is no table named `shopify_orders`. `schema shopify_orders` printed `Unknown table shopify_orders.` and exited 1.

After `sources import northwind --csv FILE`, `schema` also listed `custom_northwind`. `schema custom_northwind` printed `date`, `source_synced_at`, `orders`, and `revenue`. `schema northwind` still printed unknown table, because the stored name is `custom_northwind`.

After a QA fake import with `--date-column day`, `schema custom_qa_fake` listed `date`, `source_synced_at`, and `orders`.

## Tested examples

| Command | Setup | Exit code | Observed |
|---|---|---|---|
| `cosmic schema` | Fresh home | 1 | Not set up yet. |
| `cosmic schema` | After `init --type shopify` | 0 | Public tables, starting with `dim_flow`. |
| `cosmic schema shopify_orders` | After `init` | 1 | Unknown table. |
| `cosmic schema nope` | After `init` | 1 | Unknown table nope. |
| `cosmic schema custom_northwind` | After Northwind CSV import | 0 | `date`, `source_synced_at`, `orders`, `revenue`. |
| `cosmic schema northwind` | After Northwind CSV import | 1 | Unknown table. Use `custom_northwind`. |
| `cosmic schema custom_qa_fake` | After QA fake CSV import | 0 | `date`, `source_synced_at`, `orders`. |
| `cosmic --format json schema` | After `init` | 0 | JSON object of tables and columns. |
