# cosmic doctor

Check keys, connections and sync age.

## Usage

```
cosmic doctor [options]
```

From `cosmic doctor --help` on this branch. The command has no flags of its own besides help.

## Flags

| Flag | Meaning |
|---|---|
| `-h`, `--help` | Show this help. |

## What it checks / What it writes

`doctor` prints one line per check, `OK` or `NO`, and a next command when a check fails. It writes nothing.

On a fresh home it checks setup only:

```
NO  setup: Not set up.
    Next: cosmic init
```

Exit code 1.

After `init --type shopify` on a store workspace it checks setup, Klaviyo, Shopify, and whether anything has synced. A live run printed:

```
OK  setup: Database: local
NO  klaviyo: Not connected.
NO  shopify: Not connected.
NO  sync: Nothing synced yet.
```

Exit code 1, because sources were not connected.

After `init --type saas` it checked setup, the Stripe source of truth, and sync. Exit code 1, with Stripe not connected.

`demo --type shopify` does not set the workspace up, so `doctor` after the demo on a fresh home still exited 1 with `Not set up.`

## Tested examples

| Command | Setup | Exit code |
|---|---|---|
| `cosmic doctor` | Fresh home | 1 |
| `cosmic doctor` | After `demo --type shopify` | 1 |
| `cosmic doctor` | After `init --type shopify` | 1 |
| `cosmic doctor` | After `init --type saas` | 1 |
| `cosmic --format json doctor` | Fresh home | 1 |

A healthy exit 0 needs connected keys and a recent sync. This slice did not connect a live source.
