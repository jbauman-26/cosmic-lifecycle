# Win ledger v1

A win is one change an owner made, and the measured result of that change. The change is a flow, a campaign, or a fix. The result is a number the owner records, and every number says where it came from. v1 stores that record on this machine. It does not decide whether the change worked, and it does not write to a source.

This is a command skeleton. `cosmic wins list` and `cosmic wins add` read and write `wins.json` in the workspace folder, the same place `notes.json` lives (`LIFECYCLE_HOME`, or `LIFECYCLE_HOME/workspaces/NAME` with `--workspace`). The file is mode 0600. The MCP server can list the rows. It cannot add one.

There is no `src/names.ts` in this repo. Command names are the groups in `src/cli.ts`. `wins` follows `notes` and `costs`: a short plural for records kept in the workspace, not pulled from a source. `cosmic wins list` and `cosmic wins add` match `cosmic notes list` and `cosmic notes add`. The word ledger stays in this doc. A top level `ledger` command would be a new noun the rest of the tree does not use.

## Data model

Each row is one win.

| Field | Meaning |
|---|---|
| `id` | Stable id. A fixture may set one. `wins add` makes a short one. |
| `change` | What the owner changed, in their words. |
| `kind` | `flow`, `campaign`, or `fix`. |
| `method` | `holdout` or `before_after`. A row with no method, or any other method, is refused. |
| `evidence_strength` | `2` for `holdout`, `1` for `before_after`. Higher is stronger. The strength is derived from `method` on every read, so a file cannot relabel a before and after row as a holdout by editing the label alone. |
| `evidence_label` | Plain words for the method. See below. |
| `metric` | Short name of what was counted, such as `orders` or `margin`. Not a verified metric id, and not reviewed SQL. |
| `result` | `{ value, unit, source }`. `unit` is `count`, `percent`, or `ratio`. On a `before_after` row this is the after number. Margin uses `percent` or `ratio`. |
| `comparison` | Optional second number, same shape plus `label`. A holdout uses `control`. A before and after uses `before`, so the row holds the margin before and the margin after. |
| `window` | Optional `{ start, end }`, both `YYYY-MM-DD`. End must be a real date on or after start. A row with only one end is refused. This is the window for the before and after figures. |
| `status` | `recorded` (the default) or `held`. A missing status is `recorded`. |
| `held_reason` | Plain words, required when `status` is `held`, for example `handling fee reads 0.00 on orders that normally carry one` or `VAT input missing`. Refused when empty on a held row. A `recorded` row must not carry one. |
| `held_since` | Only on a held row whose metric reads a source that the daily check currently holds for not matching store orders. The value is that record's `YYYY-MM-DD`, the first day the source stopped matching. Null when the source is held and the record has no date. Absent on every other row. A recorded row must not carry a date. |
| `example` | True on fixture rows. Text output then includes the same example line the demo uses. |
| `recorded_at` | When the row was recorded. |

`source` is required on every number, result and comparison. Text prints it as `Source: ...`, the same word ClickHouse answers use when they name the host a number came from. Verdict lines do the same job with a basis in parentheses, such as a match to a source's own report. A win is not a reconciled metric, so v1 does not invent a trust line for it. The source sentence is the check the reader gets: no bare number.

Counts and percents in `test/fixtures/northwind/wins.json` are fixture figures. They are not from a business. The fixture note says so, `example` is true, and list output repeats the demo example line.

## Held rows

`recorded` is a win. `held` is not. A held row keeps the inputs it was given (method, before, after, window, sources) and a required `held_reason`. List text marks it `Held` and prints the reason. It is not sorted among wins.

Held rows are listed after recorded rows. Inside recorded rows, and again inside held rows, holdout (strength 2) comes before before and after (strength 1), then newer `recorded_at`. A held holdout therefore stays below every recorded row, including a recorded before and after. Evidence strength must not present a held margin as a result.

`wins add` reads the workspace store-order check for the metric's source. If that source is held, the row is stored as `held` even when the caller did not pass `--held`. The reason is the daily check detail. The row is not stored as a recorded win. Fee, shipping, handling, and VAT on Shopify order records are still not read here. A caller can still pass `--held` and `--held-reason` for a reason the check does not compute, such as a handling fee that reads 0.00.

For a margin metric (`margin`, or a contribution margin name), `wins add` also reads `costs.json`. Missing costs, shipping left unset, or payment fees that read 0.00 hold the row. That hold has no `held_since`, because it is not a store-order date.

When the held row's metric reads a source the daily check compares with store orders (Klaviyo, Shopify, or GA4), `wins add` copies `held_since` from that record. The list prints `Held since YYYY-MM-DD: <reason>`. If the source is held and the record has no date, the row stores null and the list prints `Held since date unknown: <reason>`. A missing date is not filled in with today, and the row stays held. After the source matches store orders again, the record drops the date, and a new held row does not copy the old one. A recorded row is unchanged: it has no `held_since`. A held row for some other reason, such as a handling fee the caller named, also has no `held_since`.

Every printed number, in `wins add` and `wins list`, includes `Source:` and `Status: recorded` or `Status: held`.

## The two methods

`holdout`. A control group did not get the change. The result and the control are counted over the same period. Other things that happened in that period land on both groups, so the gap is closer to the change itself. Strength is 2. The label is `Holdout`.

`before_after`. A period before the change is compared with a period after it. The before number is `comparison` with label `before`. The after number is `result`. `window.start` and `window.end` name the dates. A season, a sale, a broken page, or a shift in who showed up can move the number with no help from the change. The ledger still stores the row, because that is the evidence the owner has. It does not call the gap causal lift. Strength is 1, so among rows of the same status these sort after every holdout. The label, in text and in JSON, is:

`Before and after, weaker evidence than a holdout`

That label is the one the agent guide tells an agent to use for any before and after comparison.

## Command surface

```
cosmic wins list
cosmic wins add CHANGE --kind flow|campaign|fix --method holdout|before_after --metric NAME --value N --unit count|percent|ratio --source TEXT [--compare-label TEXT --compare-value N --compare-unit UNIT --compare-source TEXT] [--window-start YYYY-MM-DD --window-end YYYY-MM-DD] [--held --held-reason TEXT] [--example]
```

`wins list` prints the rule, then recorded rows (holdout first), then a Held section. A held row whose source stopped matching store orders prints `Held since YYYY-MM-DD: <reason>`, or `Held since date unknown: <reason>` when the daily check recorded no date. `--format json` returns `{ rule, wins }` with `evidence_strength`, `evidence_label`, `source` on each number, plus `status`, `held_reason`, `held_since`, and `window`.

`wins add` refuses a missing or unknown method before it writes. It also refuses a number with a blank source, a unit other than count, percent, or ratio, a held row with no reason, a recorded row that carries a held reason, a window that is not two real dates with the end on or after the start, and a second copy of the same change, method, and metric.

`--held` sets `status` to `held`. `--held-reason` is the required words. Passing a reason without `--held` is refused, because that would store a reason on a recorded win. `--window-start` and `--window-end` set the window. For a before and after margin, `--value` is the after number and `--compare-label before` is the before number. Explicit values and sources stay as given.

When the workspace has local store data and a margin number is left out, `wins add` fills contribution margin percent from that window. The before number, when left out on a before and after row, comes from the equal-length window that ends the day before `window.start`. The source then names that workspace window.

## test_brand workflow

Northwind is the `test_brand` fixture in `test/fixtures/northwind/`. Counts in that fixture are not from a business. The Day 30 path uses a local workspace only:

1. Set up a local database. Seed Northwind store orders and run the daily check so store orders match.
2. Set margin cost inputs in `costs.json`.
3. Record one change with `cosmic wins add`, giving margin before, margin after, `--window-start`, `--window-end`, and `--method before_after` or `holdout`.
4. `cosmic wins list` shows the recorded row with source, method label, window, before and after margin, and `Status: recorded`.
5. If the store-order check later fails, the same add stores `held` with `Held since YYYY-MM-DD: <reason>` from the recorded date, or `Held since date unknown: <reason>` when no date was recorded. Held rows list after recorded rows.
6. A call with no evidence method exits non-zero and writes nothing.

MCP tool `list_wins` is read only (`readOnlyHint: true`). It returns the same JSON as `wins list`, including `status`, `held_reason`, `held_since`, and `window`, plus `list`, the same text `wins list` prints. There is no MCP write. That matches `owner_notes`: the server lists local records, and the CLI is what adds them. The server comment in `src/mcp.ts` stays true: this tool does not sync, connect, or send.

## Out of scope

- A trust line from `cosmic reconcile` printed beside the win. The row stores `recorded` or `held` from the store-order check. It does not copy the metric trust line.
- Statistics, sample size rules, or a claim that a gap is causal lift.
- Currency. A margin is a `percent` or a `ratio`. There is no currency unit, no prices, and no revenue figure.
- Customer names or other personal data.
- Editing a row, or removing one.
- Writing to Klaviyo, an ad account, Shopify, or any other source.
- Starstead Cloud, sync, or a public report.
- Publishing a package.

## Open questions

UNCONFIRMED: whether a later version should attach that metric's trust line beside the source. v1 can fill a missing margin number from the workspace window. It does not attach the trust line.

UNCONFIRMED: whether one win should hold more than one result metric. v1 holds one result and an optional comparison.

UNCONFIRMED: whether `wins remove` and an edit command belong in the ledger. v1 is add and list only.

UNCONFIRMED: how an owner shows that a holdout group was actually held out. v1 records the method they state. It does not check assignment.

UNCONFIRMED: whether wins should ever sync to Starstead Cloud. v1 keeps `wins.json` on this machine only.

UNCONFIRMED: whether the CLI reads fee, shipping, handling and VAT inputs from Shopify order records. v1 reads `costs.json` and the store-order check. It does not read those fields from order records.
