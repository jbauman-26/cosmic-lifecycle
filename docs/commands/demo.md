# cosmic demo

See what each check does, on an example. No keys needed.

## Usage

```
cosmic demo [options]
```

From `cosmic demo --help` on this branch.

## Flags

| Flag | Meaning |
|---|---|
| `--html <file>` | Also write the example report. Store demo only. |
| `--type <type>` | Which demo: `shopify`, `saas`, `b2b`. Default: the one for this workspace type. |
| `-h`, `--help` | Show this help. |

`--type` also accepted the workspace type names `ecommerce`, `agency`, and `creator` in a live run. Those names are not listed in `--help`. `ecommerce`, `agency`, and `creator` printed the SaaS demo. `b2b` printed the B2B demo.

## What it checks / What it writes

The demo loads an in-memory example, runs reconcile on a broken sync, then on a clean sync, and prints metrics from that example. The first line is always `EXAMPLE. These numbers show what each check does. They are not from a business.`

It does not read or write the workspace home. After `cosmic demo --type shopify` on a fresh home, `config.json` was still missing, `status` still said the workspace was not set up, `doctor` still exited 1, and `reconcile` still exited 1.

`--html <file>` writes that one report file. A run with `--html` on a fresh home wrote the report and left the home folder empty.

## Tested examples

All of these ran with `LIFECYCLE_HOME` set to a fresh temp folder, keychain off, and update checks off.

| Command | Exit code | Observed |
|---|---|---|
| `cosmic demo` | 0 | Store demo. Lost 14 orders, then the clean checks. Next step: `cosmic init --type shopify`. |
| `cosmic demo --type shopify` | 0 | Same store demo. |
| `cosmic demo --type saas` | 0 | Stripe demo. Lost 6 charges, then SaaS metrics. |
| `cosmic demo --type b2b` | 0 | HubSpot demo. Missed 12 deals, then B2B metrics. |
| `cosmic demo --type nope` | 1 | `Unknown workspace type nope.` |
| `cosmic demo --html FILE` | 0 | Store demo, and FILE was written. |

`cosmic demo --type shopify` does not replace `init`. Run `init` before `status` can show a database, and before `reconcile` can open the store.
