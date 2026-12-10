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
| `evidence_strength` | `2` for `holdout`, `1` for `before_after`. Higher is stronger. List order is this number descending, then newer `recorded_at` first. The strength is derived from `method` on every read, so a file cannot relabel a before and after row as a holdout by editing the label alone. |
| `evidence_label` | Plain words for the method. See below. |
| `metric` | Short name of what was counted, such as `orders`. Not a verified metric id, and not reviewed SQL. |
| `result` | `{ value, unit, source }`. `unit` is `count`, `percent`, or `ratio`. |
| `comparison` | Optional second number, same shape plus `label`. A holdout uses `control`. A before and after uses `before`. |
| `example` | True on fixture rows. Text output then includes the same example line the demo uses. |
| `recorded_at` | When the row was recorded. |

`source` is required on every number, result and comparison. Text prints it as `Source: ...`, the same word ClickHouse answers use when they name the host a number came from. Verdict lines do the same job with a basis in parentheses, such as a match to a source's own report. A win is not a reconciled metric, so v1 does not invent a trust line for it. The source sentence is the check the reader gets: no bare number.

Counts in `test/fixtures/northwind/wins.json` are fixture counts. They are not from a business. The fixture note says so, `example` is true, and list output repeats the demo example line.

## The two methods

`holdout`. A control group did not get the change. The result and the control are counted over the same period. Other things that happened in that period land on both groups, so the gap is closer to the change itself. Strength is 2. The label is `Holdout`.

`before_after`. A period before the change is compared with a period after it. A season, a sale, a broken page, or a shift in who showed up can move the number with no help from the change. The ledger still stores the row, because that is the evidence the owner has. It does not call the gap causal lift. Strength is 1, so these rows sort after every holdout. The label, in text and in JSON, is:

`Before and after, weaker evidence than a holdout`

That label is the one the agent guide tells an agent to use for any before and after comparison.

## Command surface

```
cosmic wins list
cosmic wins add CHANGE --kind flow|campaign|fix --method holdout|before_after --metric NAME --value N --unit count|percent|ratio --source TEXT [--compare-label TEXT --compare-value N --compare-unit UNIT --compare-source TEXT] [--example]
```

`wins list` prints the rule, then the rows, holdout first. `--format json` returns `{ rule, wins }` with `evidence_strength`, `evidence_label`, and `source` on each number.

`wins add` refuses a missing or unknown method before it writes. It also refuses a number with a blank source, a unit other than count, percent, or ratio, and a second copy of the same change, method, and metric.

MCP tool `list_wins` is read only (`readOnlyHint: true`). It returns the same JSON as `wins list`. There is no MCP write. That matches `owner_notes`: the server lists local records, and the CLI is what adds them. The server comment in `src/mcp.ts` stays true: this tool does not sync, connect, or send.

## Out of scope

- Computing the result from tables in the database. v1 stores the number the owner records and the source they name.
- A trust line from `cosmic reconcile`. These rows are not checked against a source of truth.
- Statistics, sample size rules, or a claim that a gap is causal lift.
- Money. No currency unit, no prices, no revenue figure.
- Customer names or other personal data.
- Editing a row, or removing one.
- Writing to Klaviyo, an ad account, Shopify, or any other source.
- Starstead Cloud, sync, or a public report.
- Publishing a package.

## Open questions

UNCONFIRMED: whether a later version should fill `result` by running a verified metric over a window the owner names, and then attach that metric's trust line beside the source.

UNCONFIRMED: whether one win should hold more than one result metric. v1 holds one result and an optional comparison.

UNCONFIRMED: whether `wins remove` and an edit command belong in the ledger. v1 is add and list only.

UNCONFIRMED: how an owner shows that a holdout group was actually held out. v1 records the method they state. It does not check assignment.

UNCONFIRMED: whether wins should ever sync to Starstead Cloud. v1 keeps `wins.json` on this machine only.

UNCONFIRMED: whether the window (start, end, who was counted) should be structured fields. v1 puts that detail in the source sentence the owner writes.
