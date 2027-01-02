# cosmic sync

Pull fresh totals from connected sources, then reconcile.

## Usage

```
cosmic sync [options]
```

From `cosmic sync --help` on this branch.

## Flags

| Flag | Meaning |
|---|---|
| `--since <date>` | Start of the Klaviyo report window. |
| `--only <source>` | Sync only this built-in source: `shopify`, `klaviyo`, `ga4`, `stripe`, `meta`, `hubspot`, `google-ads`, `google-merchant-center`, `microsoft-ads`, `linkedin-ads`, `reddit-ads`, `snapchat-ads`, `tiktok-ads`, `pinterest-ads`. Repeatable, or a comma list. |
| `--cloud` | Start the sync on Starstead Cloud instead of on this machine. It returns at once. Needs `cosmic login`. |
| `--export-wait <seconds>` | For a large Shopify store, seconds to wait for its bulk export before leaving it for the next sync. |
| `--full` | For Shopify, read the whole order history now instead of only the orders changed since the last sync. |
| `-h`, `--help` | Show this help. |

## What it checks / What it writes

`sync` reads connected sources, writes totals into the workspace database, then runs reconcile. This slice connected no live source, so no successful sync ran.

On a fresh home the command never opened a store. It printed `Error: Not set up yet.` and exited 1.

After `init --type shopify` with no source connected, it printed `Error: No sources connected.` and exited 1. The next line was `cosmic connect klaviyo --key-env NAME`. The same result came from `sync --since 2026-11-01`.

`sync --only shopify` after `init` printed `Not connected: shopify.` and exited 1. `sync --only nope` printed `Not a built-in source: nope.` `sync --export-wait 9999` printed `Use a whole number of seconds from 0 to 3600.`

A custom CSV import named `northwind` did not count as a connected built-in source. `sync` after that import still said no sources were connected.

## Tested examples

| Command | Setup | Exit code | Observed |
|---|---|---|---|
| `cosmic sync` | Fresh home | 1 | Not set up yet. |
| `cosmic sync` | After `init --type shopify` | 1 | No sources connected. |
| `cosmic sync --only shopify` | After `init` | 1 | Not connected: shopify. |
| `cosmic sync --only nope` | After `init` | 1 | Not a built-in source: nope. |
| `cosmic sync --since 2026-11-01` | After `init` | 1 | No sources connected. |
| `cosmic sync --export-wait 9999` | After `init` | 1 | Seconds must be from 0 to 3600. |
| `cosmic --format json sync` | After `init` | 1 | JSON error, code `not_connected`. |
