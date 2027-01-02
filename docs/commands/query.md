# cosmic query

Run one read-only SQL query.

## Usage

```
cosmic query [options] <sql>
```

From `cosmic query --help` on this branch.

## Flags

| Flag | Meaning |
|---|---|
| `--cloud` | Ask Starstead Cloud instead of this machine. Needs `cosmic login`. |
| `-h`, `--help` | Show this help. |

The required `sql` argument is one SELECT. Writes and a second statement are refused.

## What it checks / What it writes

`query` opens the workspace database, runs one read-only statement, and prints the rows plus a row count. Logging the query is a write when the store lock is free. The answer itself is read-only.

On a fresh home, `query "SELECT 1"` printed `Error: Not set up yet.` and exited 1.

After `init --type shopify`, `query "SELECT 1 AS n"` printed one row with `"n": 1` and `1 rows`, exit 0. `query "SELECT COUNT(*) AS n FROM fact_orders_daily"` printed `"n": 0` because nothing had synced.

After the Northwind CSV import, `query "SELECT * FROM custom_northwind ORDER BY date DESC"` returned 2 rows: 5 orders and revenue 200 on 2026-11-02, then 3 orders and revenue 120 on 2026-11-01. The table name `northwind` failed: `relation "northwind" does not exist`.

`query "DELETE FROM shopify_orders"` and `query "INSERT INTO northwind VALUES ('2026-11-03',1,1)"` both printed `Only SELECT queries are allowed.` Two statements in one argument printed `Run one statement at a time.`

## Tested examples

| Command | Setup | Exit code | Observed |
|---|---|---|---|
| `cosmic query "SELECT 1"` | Fresh home | 1 | Not set up yet. |
| `cosmic query "SELECT 1 AS n"` | After `init --type shopify` | 0 | One row, `n` is 1. |
| `cosmic query "SELECT COUNT(*) AS n FROM fact_orders_daily"` | After `init`, no sync | 0 | `n` is 0. |
| `cosmic query "SELECT * FROM custom_northwind ORDER BY date DESC"` | After Northwind CSV import | 0 | 2 rows from the CSV. |
| `cosmic query "SELECT * FROM northwind ORDER BY date DESC"` | After Northwind CSV import | 1 | Relation northwind does not exist. |
| `cosmic query "DELETE FROM shopify_orders"` | After `init` | 1 | Only SELECT queries are allowed. |
| `cosmic query "SELECT * FROM northwind; SELECT 1"` | After `init` | 1 | Run one statement at a time. |
| `cosmic --format json query "SELECT date, orders, revenue FROM custom_northwind ORDER BY date"` | After Northwind CSV import | 0 | JSON with `rows`, `rowCount` 2, `truncated` false. |
