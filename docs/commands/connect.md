# cosmic connect

Connect a data source.

## Usage

```
cosmic connect [options] [command]
```

From `cosmic connect --help` on this branch. Typing `cosmic connect` with no subcommand prints this help and exits 0.

## Subcommands

| Subcommand | Usage |
|---|---|
| `klaviyo` | `cosmic connect klaviyo [options]` |
| `shopify` | `cosmic connect shopify [options]` |
| `ga4` | `cosmic connect ga4 [options]` |
| `stripe` | `cosmic connect stripe [options]` |
| `clickhouse` | `cosmic connect clickhouse [options]` |
| `pipeline` | `cosmic connect pipeline [options]` |
| `meta` | `cosmic connect meta [options]` |
| `hubspot` | `cosmic connect hubspot [options]` |
| `google-ads` | `cosmic connect google-ads [options]` |
| `google-merchant-center` | `cosmic connect google-merchant-center [options]` |
| `microsoft-ads` | `cosmic connect microsoft-ads [options]` |
| `linkedin-ads` | `cosmic connect linkedin-ads [options]` |
| `reddit-ads` | `cosmic connect reddit-ads [options]` |
| `snapchat-ads` | `cosmic connect snapchat-ads [options]` |
| `tiktok-ads` | `cosmic connect tiktok-ads [options]` |
| `pinterest-ads` | `cosmic connect pinterest-ads [options]` |

## Flags

Parent:

| Flag | Meaning |
|---|---|
| `-h`, `--help` | Show this help. |

`klaviyo` and `stripe`:

| Flag | Meaning |
|---|---|
| `--key-env <name>` | Environment variable holding the read-only key. |
| `-h`, `--help` | Show this help. |

`shopify`:

| Flag | Meaning |
|---|---|
| `--shop <domain>` | The shop domain, `NAME.myshopify.com`. |
| `--store <domain>` | Same as `--shop`, kept so older scripts work. |
| `--client-id <id>` | App client id. |
| `--secret-env <name>` | Environment variable holding the client secret. |
| `-h`, `--help` | Show this help. |

`ga4`, `google-ads`, `google-merchant-center`, `microsoft-ads`, `linkedin-ads`, `reddit-ads`, `snapchat-ads`, and `pinterest-ads` take `--client-id` or `--app-id`, plus `--secret-env` or `--token-env`, and a source id such as `--property`, `--customer`, or `--account`. `microsoft-ads` also takes `--developer-token-env`. `google-ads` also takes `--login-customer`.

`clickhouse`:

| Flag | Meaning |
|---|---|
| `--url <url>` | The HTTPS address, such as `https://HOST:8443`. |
| `--user <name>` | A read-only user. |
| `--password-env <name>` | Environment variable holding that user's password. |
| `-h`, `--help` | Show this help. |

`pipeline`:

| Flag | Meaning |
|---|---|
| `--tool <tool>` | Loader name from help: `fivetran` or `airbyte`. |
| `--source <source>` | `stripe` or `shopify` for full checks. Leave it out for any other connector. |
| `--schema <name>` | Schema the loader writes to. |
| `--url-env <name>` | Environment variable holding the Postgres URL. Read only. Never saved. |
| `-h`, `--help` | Show this help. |

`meta`, `hubspot`, and `tiktok-ads` take `--token-env`. Keys come from environment variables, never from the command line. Values are never printed.

## What it checks / What it writes

`connect` checks the key with the source, then saves settings. This slice did not use a live key. Runs used empty QA fake variable names only.

On a fresh home, `connect klaviyo --key-env QA_FAKE_KLAVIYO` printed `Environment variable QA_FAKE_KLAVIYO is empty.` and exited 1. The same empty-variable result came after `init --type shopify`.

After `init`, `connect klaviyo` with no `--key-env` printed `No Klaviyo key given.` `connect shopify` with no flags printed `Store and client ID are required.` `connect nope` printed `Unknown connect command: nope.`

`connect shopify --shop northwind.myshopify.com --client-id qa-fake --secret-env QA_FAKE_SHOPIFY` exited 1 because `QA_FAKE_SHOPIFY` was empty. Nothing was saved.

## Tested examples

| Command | Setup | Exit code | Observed |
|---|---|---|---|
| `cosmic connect` | Fresh home | 0 | Help for the connect group. |
| `cosmic connect klaviyo --key-env QA_FAKE_KLAVIYO` | Fresh home | 1 | Named variable was empty. |
| `cosmic connect klaviyo --key-env QA_FAKE_KLAVIYO` | After `init --type shopify` | 1 | Named variable was empty. |
| `cosmic connect klaviyo` | After `init` | 1 | No Klaviyo key given. |
| `cosmic connect shopify` | After `init` | 1 | Store and client ID are required. |
| `cosmic connect shopify --shop northwind.myshopify.com --client-id qa-fake --secret-env QA_FAKE_SHOPIFY` | After `init` | 1 | Named variable was empty. |
| `cosmic connect stripe --key-env QA_FAKE_STRIPE` | After `init` | 1 | Named variable was empty. |
| `cosmic connect pipeline --tool fivetran --schema northwind --url-env QA_FAKE_PIPELINE_URL` | After `init` | 1 | `QA_FAKE_PIPELINE_URL` is not set. |
| `cosmic connect nope` | After `init` | 1 | Unknown connect command. |
