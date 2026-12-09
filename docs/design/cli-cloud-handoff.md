# CLI to cloud hand-off

Sprint 2 design. Documentation only. The command below is not built. Sprint 3 (10 to 16 December 2026) is the build, for one job. The day-30 gate (26 December 2026) is one cloud job that runs from this CLI to a recording, and an audit of the takeover rules below.

This file is the design for that hand-off. It does not change the CLI, and it does not change `jbauman-26/cosmic-cloud`.

Paths in this repo are relative to the root of `jbauman-26/cosmic-lifecycle`. Paths named `lib/...` are in `jbauman-26/cosmic-cloud`, read from `main` and from draft pull request [#93](https://github.com/jbauman-26/cosmic-cloud/pull/93) (`feat/durable-takeover-handback`, head `e03b7068a12fd53856ee51035ea70206bce7df74`). That pull request was still a draft when this design was written.

## Summary

The free CLI stays the front door: it reads your own numbers on your own machine and checks them. A paid Cosmic Cloud plan can add one extra step you turn on yourself. You ask for a shopper run. Cosmic opens an approval card. If you approve, a cloud computer opens your store in a browser, adds something to the cart, walks into checkout, and stops before payment. You can watch, take over, or cancel. You get a recording and a short result back in the terminal, and every number in that result says where it came from and whether it was checked. Until founders have said in their own words that they want an agent to do this on their store, the run is opt-in, it is a test store only, and it cannot pay.

## Moats

This hand-off adds to two of the four moats named for this product:

- **Cloud-computer agents.** The CLI starts one job on the cloud computer in Cosmic Cloud, behind an approval card, with a recording.
- **Checked numbers.** The result uses the same rule the CLI already uses for a report: a number is not shown as trusted unless a check ran, and a skipped check is not a pass (`trustLine` in `src/reconcile.ts`).

The other two moats were not named in the brief for this design, and this repo does not list them. They are not claimed here.

## User flow

The read-only report comes first, with commands that already exist: `cosmic reconcile`, `cosmic verdict`, and `cosmic metrics run` (`src/cli.ts`). The shopper run is a later, optional step. Nothing in Sprint 3 starts it for you.

Proposed commands, in the same shape as `audit flows`, `segments propose`, and `cloud status` (`src/cli.ts`): a job name, then a verb, with short flags. There is no flag that approves the run. `segments apply` uses `--confirm` and `deploy` uses `--yes` to go ahead after a plan printed on this machine. A shopper run is different: a person approves it on the card. An agent must not be able to skip that card with a flag.

```sh
cosmic shopper run
cosmic shopper status [id]
cosmic shopper cancel [id]
```

Flags:

| Flag | On | What it does |
|---|---|---|
| `--no-browser` | `run` | Print the approval address. Do not open a browser. Same idea as `login --no-browser` (`src/cli.ts`). |
| `--format json` | already global (`src/cli.ts`) | JSON on stdout. With no terminal, or with `--format json`, `run` prints the address and stops, the way `login` does. It does not wait. |
| `--workspace <name>` | already global (`src/cli.ts`) | The named workspace on this machine. The cloud job still uses the store the Cloud token belongs to, not a store id typed on the command line. |

`run` does not take a store domain, a card number, or a key. The store is the one `GET /api/v1/store` already returns for the token (`CloudClient.store` in `src/cloud.ts`).

Steps:

1. You have already looked at the checked report on this machine.
2. You run `cosmic shopper run`. If this machine is not signed in, the command stops with code `not_logged_in` and the next step `cosmic login`, the same way other Cloud commands do (`loggedIn` in `src/cloud.ts`).
3. The CLI asks Cosmic Cloud to open one proposed shopper run for that store, in test mode. The route does not exist yet. Today an unknown route becomes code `not_built` and the CLI tells you to use the local command instead (`CloudClient` in `src/cloud.ts`). That is the correct answer until Sprint 3 builds the route. The CLI does not retry a `not_built` in a loop (`src/docs.ts`, cloud topic).
4. Cloud returns an id and an approval address. The CLI prints both. It opens the address only when a browser can open here, using the same check as `login` (`canOpenBrowser` in `src/cli.ts`): not an SSH session, and a desktop on macOS, Windows, or a machine with a display. `--no-browser`, `--format json`, and a non-interactive terminal never open a browser.
5. You read the approval card and choose Approve or Cancel. Cancel, or `cosmic shopper cancel ID` while the run is still proposed, leaves the screen untouched.
6. Approve starts the existing shopper job on the cloud computer (`shopper_run` in `lib/brain/computerTasks.ts`). The computer browses the test store, adds to the cart, and enters checkout. It stops before payment.
7. You can watch the screen, or take it over, with the rules in [Auth and takeover](#auth-and-takeover).
8. `cosmic shopper status ID` prints the result: the checks, the trust line, and the address of the recording. The images stay on Cloud. The terminal does not download them.

Proposed Cloud routes, none of which exist in this CLI today:

| Call | Purpose |
|---|---|
| `POST /api/v1/shopper-runs` with `{ "mode": "test" }` | Create one proposed run for the token's store. |
| `GET /api/v1/shopper-runs/:id` | Status, checks, and the recording address. |
| `POST /api/v1/shopper-runs/:id/cancel` | Cancel. Safe to call twice. |

The body does not include a store id. A client-supplied store id would be a way to aim the job at another store. Cloud already knows the store from the token (`CloudClient.store` and `CloudClient.me` in `src/cloud.ts`).

Exit codes match `cosmic reconcile` (`reconcileExit` in `src/reconcile.ts`):

| Code | When |
|---|---|
| 0 | The run finished and the checks passed, including the stop before payment. |
| 1 | A check failed, Cloud refused the call, or the run stopped on an error. |
| 3 | Nothing was checked. Cancelled before any step, or every check skipped. Never reported as a pass. |

## What stays on this machine

Read-only is the default. The CLI's own description says it is free, read-only, and that nothing sends (`src/cli.ts`). A shopper run is the one opt-in exception, and even then it does not send the warehouse.

Stays on this machine:

- The local database and any warehouse you connected (`src/cli.ts` commands such as `query`, `schema`, `metrics`, `reconcile`).
- Source keys. They stay in the keychain, or in the credentials file when there is no keychain (`finishLogin` in `src/cli.ts`). `cosmic exec` is unrelated and is not how this job gets keys.
- The Cosmic Cloud workspace token. It is sent only as an `Authorization: Bearer` header, over https, or to localhost in tests. It is never printed, never put in a URL, and scrubbed if a reply echoes it (`src/cloud.ts`, the four rules at the top of the file and `CloudClient.scrub`).
- Query rows, metric results, and report HTML, unless you already asked for `--cloud` on a read command. A shopper run does not upload them.

Runs on the cloud computer, and only after you approve:

- A browser on that store's own cloud computer. A run gets the screen only when it was started from an approved computer task (`lib/brain/runner.ts`, the comment and the `taskForRun` check). Other runs do not get the screen.
- Screen actions only. The shopper task refuses a shell, because a shell can reach the browser profile and the store admin (`guardFor` in `lib/brain/computerTasks.ts`).
- One frame after each action, stored with the task (`recordFrame` in `lib/brain/computerTasks.ts`).

Crosses the boundary:

| From | To | What | What does not cross |
|---|---|---|---|
| CLI | Cloud | The workspace token in the header, and `{ "mode": "test" }` | Local rows, source keys, a store id, a card number |
| Cloud | browser (approval card) | The card, JPEG frames Cloud took, your Approve or Cancel | The computer's access secret, the workspace token, a control token in the address |
| Cloud computer | Cloud | Frames and the step list | Frames taken while you have taken over the screen (see below) |
| Cloud | CLI | The id, status, check lines, and the recording address | Image bytes, the computer secret, passwords |

Cloud computer jobs are off unless the Cloud process has `COSMIC_COMPUTER_JOBS` set to `on` (`computerJobsOn` in `lib/brain/computerTasks.ts`). That switch is the whole process, not one store. Sprint 3 still refuses the command for every store except the `test_brand` fixture, even if the switch is on. Otherwise one env change would offer the job to every store on that process.

## Auth and takeover

Two different secrets are in play. They stay apart.

**The workspace token** is how the CLI talks to Cloud. Sign-in is the browser device flow: an address, a code, and you allow it yourself (`login` in `src/cli.ts`, `startDeviceLogin` in `src/cloud.ts`). The code runs out (Cloud's `expires_in`, or 10 minutes when Cloud does not send one). The token is saved only after `GET /api/v1/store` accepts it (`verifiedCloudWorkspace` in `src/cloud.ts`). Cloud reports when the token ends; the CLI shows that date and warns when Cloud says 14 days or fewer (`tokenExpiry` and `RENEW_WITHIN_DAYS` in `src/cloud.ts`). It does not invent an expiry from this machine's clock. `logout` asks Cloud to revoke the token once (`DELETE /api/v1/token`, 5 seconds, never retried) and then forgets the local copy (`logout` in `src/cli.ts`, `revokeToken` in `src/cloud.ts`). A 401 means the token has expired or was revoked. The shopper commands use this token the same way. They do not put it in the approval page, and they do not lengthen it.

**The cloud computer's access secret** (the key Cosmic uses to drive the computer, including the VNC password Orgo uses) never reaches the browser, and never reaches the CLI.

That is already how the computer page works on cosmic-cloud `main`. The browser shows JPEG frames that Cloud takes with its own key, and sends clicks and typing to Cloud, which performs them. The comment at the top of `lib/screenControl.ts` says the password is never read on these paths. `lib/routes/takeover.ts` says no route returns the screen's VNC address or password. An older note, `docs/research/2026-11-25-computer-takeover.md`, describes a previous approach that did hand the browser a websocket address carrying the VNC password. The shopper run does not use that approach. It uses the frame-and-input path only.

Access to the screen is short-lived and per session:

| Pass | Who | How long | Stored as | Bound to |
|---|---|---|---|---|
| Watch pass | Any signed-in role | 60 seconds (`PASS_TTL_MS` in `lib/takeover.ts`) | SHA-256 hash only (`makePass`) | Tenant, store, computer, screen, person |
| Control token | Owner or Admin, during a takeover or a sign-in | 5 minutes (`CONTROL_TTL_MS` in `lib/screenControl.ts`), rotated every 30 second heartbeat (`HEARTBEAT_MS` in `lib/takeover.ts`) | SHA-256 hash only | Tenant, store, person, computer, screen, and the live takeover row |

A control token is refused for another store, another person, a computer that is not the tenant's, or a takeover that is no longer that person's (`checkControl` in `lib/screenControl.ts`, `belongsTo` via `usePass` in `lib/takeover.ts`). Frames are fetched with `POST`, so the pass is not in the address or a request log (`lib/routes/takeover.ts`). Typed text is sent to the computer and not written down (`performInput` in `lib/screenControl.ts`).

A takeover with no heartbeat for 2 minutes is handed back and logged (`STALE_MS` and `sweepTakeovers` in `lib/takeover.ts`).

**Who may take over.** On the draft in pull request #93, `startTakeover` allows Owner and Admin only. On cosmic-cloud `main`, the same function still has a leftover `editor` branch. The shopper run follows the draft: Owner or Admin only, matching `canEdit` on the computer page (`lib/routes/takeover.ts`). A Viewer can watch and cannot approve or take over.

**Refuse, never replay. Look before acting.** This is the Sprint 2 takeover rule the hand-off has to honor. It is the draft in pull request #93, not the behavior on cosmic-cloud `main` today.

On `main`, `pauseOnTakeover` in `lib/takeover.ts` holds clicks, typing, and shell commands while you have the screen, then runs that same call after you hand it back. That is a replay. The shopper run must not ship on that behavior.

Pull request #93 changes that client so that, during a takeover, every agent `action`, `bash`, `screenshot`, and `frame` is refused at once (`TakeoverPaused`). Nothing is kept to run later. After hand-back, screen actions and the shell are refused (`LookFirst`) until the agent takes a new screenshot. The last look is stamped with the screen's takeover epoch (`max(id)` of `cloud.computer_takeovers`, which only grows) and kept on the run, so a restart still enforces it. A second hand-back of the same takeover changes nothing. A takeover of another screen, or of another store's computer, does not pause this screen. In-flight work is leased in `cloud.computer_inputs`: control is handed out only after agent input on that screen has drained (up to 10 seconds, otherwise the page asks you to try again), and the agent stays refused while an owner input is still landing. A lease left by a crash lapses after 150 seconds (`INPUT_LEASE_MS`).

The Mac app's proxy, `lib/brain/computerApi.ts`, is called out in that pull request as still allowing `screenshot` during a takeover and as having no look-first rule and no leases. A shopper run's screen actions go through Cloud's agent client (`pauseOnTakeover`), not through that proxy. Closing the Mac gap is not part of Sprint 3. Whether a Mac agent can still drive the same screen during a CLI shopper run is an open question below.

**Audit log.** Rows go through `record` in `lib/audit.ts`. A row has `tenant_slug`, `store_id`, `at`, `actor`, `origin`, `kind`, `action`, `target`, `before`, `after`, and `note`. It never keeps a key, a token, a password, or a shopper's email or phone (`safeValue` and `safeText` in that file). Passes and screen addresses are not logged (`lib/takeover.ts` header comment).

Rows this job already writes, or must write:

| When | kind | action | Who and when |
|---|---|---|---|
| Takeover starts | `computer` | `takeover_started` | `actor` is the person, `at` is the row time, `after.role` is the role, `target` is the agent id (`startTakeover` in `lib/takeover.ts`) |
| Takeover ends | `computer` | `takeover_ended` | `actor` is the person, or `Cosmic Cloud` when the heartbeat lapsed. `after.reason` is `handed_back` or `no_heartbeat`. `after.taken_by` is who had it. `after.minutes` is the length (`endRow` in `lib/takeover.ts`) |
| Watch starts and ends | `computer` | `watch_started`, `watch_ended` | Person, computer, screen, and minutes on the end (`lib/screenControl.ts`) |
| Sign-in screen control | `computer` | `screen_control_started`, `screen_control_ended` | Same shape |
| Card approved or declined | `approval` | `computer_task_approved` or `computer_task_declined` | `actor` is who decided, `target` is the title, `after.kind` and `after.agent` name the job (`decideComputerTask` in `lib/brain/computerTasks.ts`) |

Sprint 3 adds `after.mode` of `test` on the approval row, and does not copy a contact address into the log. The existing shopper instructions mention a test contact (`KIND_WORDS.shopper_run.rules` in `lib/brain/computerTasks.ts`). An email in an audit value is withheld (`emailLike` in `lib/audit.ts`). The log should not rely on that withholding. It should not contain the address in the first place.

`decideComputerTask` does not itself check the role. The approval route must. Whether today's task page already checks `canEdit` was not confirmed by reading a separate tasks route. The shopper card route has to check Owner or Admin itself.

## The approval card

The card is a Cloud page in the signed-in browser session. It is not a prompt in the terminal, and it is not a `--yes` flag.

It shows:

- The store name from the token's store.
- That this is a test store, or Shopify test mode. It will not place a real order.
- The steps, in plain words: open the store, look at products, add one to the cart, go into checkout, stop before payment.
- That a recording is kept, and where you will see it (`GET /computer/recording?task=` in `lib/routes/takeover.ts`).
- Who is signed in, and that only an Owner or Admin can approve.
- Two actions: Approve and Cancel. No third action that means "pay" or "use the live store".

**Hard stop before payment.** The existing shopper instructions already say: go through checkout up to the payment step, never enter card details, and never submit payment (`KIND_WORDS.shopper_run.rules`). The screen guard refuses typing that looks like a card (12 or more digits) or a password, and refuses the shell (`guardFor` in `lib/brain/computerTasks.ts`). Sprint 3 keeps that stop and makes it the whole job. There is no later card that allows payment. If the screen is the payment step, the agent stops and reports what it saw.

The existing one-line reason for `shopper_run` says the check is "on the live store" (`KIND_WORDS.shopper_run.why`). Sprint 3 does not follow that line. Buyer approval of an agent checkout is unconfirmed (see [Open questions](#open-questions)). The CLI hand-off refuses a store that is not a test store or not in test mode, before any screen action.

**Cancel.** Cancel on the card calls the same decision as a decline: status `declined`, and nothing happens on the screen (`decideComputerTask` in `lib/brain/computerTasks.ts`). `cosmic shopper cancel ID` does the same while the run is proposed. Calling it twice is a no-op. While the run is going, cancel sets the run to stop (the runner already reads `stop_requested` in `lib/brain/runner.ts`), refuses any action still in hand, and does not replay it. Closing the tab without choosing is not an approval. The task stays proposed until it expires. Task status `expired` exists on the type (`TaskStatus` in `lib/brain/computerTasks.ts`). How long a proposed card waits was not found in the code read for this design. That duration is an open question.

## Evidence

Two kinds of evidence come back. Both are tied to the run id.

**The recording.** One JPEG after each screen action, at most 300 frames, in `cloud.computer_recordings` (`recordFrame` and `recordingOf` in `lib/brain/computerTasks.ts`). Any signed-in role of that store can open `GET /computer/recording?task=ctask_…`. The frame query also checks `store_id`, so another store's token does not get the bytes (`lib/routes/takeover.ts`). Pull request #93 adds the rule that a frame taken during a takeover is not saved and is not sent to the model. The CLI prints the recording address. It does not print the bytes.

**The checked result.** Every number in `cosmic shopper status` has four fields: the name, the value, the source, and the check status. Status is `pass`, `warn`, `fail`, `skipped`, or `unchecked`, the same set `reconcile` already prints as `PASS`, `WARN`, `FAIL`, and `SKIP` (`reconcileText` in `src/cli.ts`). A number with no source, or with no status, is not a result. If nothing was checked, the trust line says so and the exit code is 3. It must not say the numbers passed. That is the rule in `trustLine` (`src/reconcile.ts`): a row of skipped checks is unchecked, and failed checks say not to trust the numbers yet.

The source of a shopper number is the recording step it came from (step number, action name, and time), or the words "not read" when the run stopped before that step. The stop before payment is itself a check. An order id is not invented when payment was not reached. That line is `skipped`, source "not read, because payment was not reached".

Text output looks like the reconcile list. JSON is the same fields, because `--format json` is how an agent reads every other command (`emit` in `src/output.ts`). No count of pages, orders, or dollars is specified here. Sprint 3 prints only numbers the run actually read.

## Failure and refusal

The agent does not get a second try at an action that was refused. Refusal is the end of that action.

| What happened | What the computer does | What the CLI says |
|---|---|---|
| You have the screen | `TakeoverPaused`. The action is not queued (pull request #93). On `main` today the same call would wait and then run. Sprint 3 must not do that. | Status stays running. One line: paused while you have the screen. |
| You handed the screen back | `LookFirst` until a new screenshot. The screenshot is the look. The old click does not run. | The result lists the refused step. It does not list it as done. |
| A screenshot races the start of a takeover | The picture is dropped. It is not stored and not sent to the model (pull request #93). | The recording has no frame from that moment. |
| Typing a card number, a password, or a key | `guardFor` refuses before it reaches the screen. | Check `stopped_before_payment` fails if a payment field was submitted. A refusal that never reached the screen is a pass on that check, with the refusal as the source. |
| A shell command | Refused. Computer tasks are screen only (`guardFor`). | The step is `fail` if the shell ran, `pass` if it was refused. |
| Store is not a test store, or not in test mode | No task is created. No screen action. | Code `not_test_store`. Exit 1. Next step is the read-only report. |
| Not signed in | No request that carries a token (`loggedIn` in `src/cloud.ts`). | `not_logged_in`. Next: `cosmic login`. |
| Token expired or revoked | Cloud returns 401 (`src/cloud.ts`). | `unauthorized`. Next: `cosmic login`. |
| Route not built yet | 404 or 405 becomes `not_built` (`src/cloud.ts`). | One sentence. No retry loop. |
| Too many calls | 429, and the CLI waits the time Cloud asked for (`src/cloud.ts`). Device sign-in that is rate limited says to wait an hour (`startDeviceLogin`). | `rate_limited`. |
| Cloud jobs switch off | `proposeComputerTask` returns the sentence that nothing happened on the screen (`JOBS_OFF` in `lib/brain/computerTasks.ts`). | That sentence. Exit 1. No recording. |
| Another store, another person, or a token after hand-back | `checkControl` and `usePass` return null. | The page says the view has expired. The CLI token is unchanged. |
| Cancel, or decline | Status `declined`. Screen untouched. | "Nothing happened on the screen." Exit 3. |
| Cancel mid-run | Stop requested. In-flight action refused, not replayed. | Partial recording kept. Checks that did not run are `skipped`. |
| The sign-in code ran out | `login_expired` (`waitForDeviceLogin` in `src/cloud.ts`). | Run `cosmic login` again. The shopper run was not created. |
| Computer off, or no computer | The computer page already says so (`WORDS.off` and `WORDS.none` in `lib/routes/takeover.ts`). | The same plain sentence. No new computer is created by `shopper run`. |

A payment button is not an action the agent may take, even on a test store. Seeing the payment step and stopping is success. Clicking pay is a failed check, and the run stops.

## Out of scope for Sprint 3

Sprint 3 ships this one hand-off. It does not ship:

- The other computer jobs already named in Cloud: `no_api_change` and `competitor_collect` (`TaskKind` in `lib/brain/computerTasks.ts`).
- A real payment, a live checkout, or a store that is taking sales. The README still says none of the tested Shopify, Klaviyo, or Stripe accounts was one taking real sales or payments.
- A daily check, a schedule, or more than one shopper run at a time.
- The Mac proxy gap in `lib/brain/computerApi.ts` (screenshot still allowed during a takeover, no look-first rule, no leases).
- Turning `COSMIC_COMPUTER_JOBS` on for every store. The allowlist for Sprint 3 is `test_brand` only.
- Any change to cosmic-cloud in the documentation pull request that adds this file.
- A new price, a charge, or a change to the plan table. Prices that exist are quoted in [Open questions](#open-questions) from `README.md` only.
- The npm package name `cosmic-cli`. That name is not this product and does not appear in commands, errors, or docs for this job.
- Rotating Orgo's VNC password on every hand-back. The research note left that as a follow-up. The frame path does not need it for the "secret never in the browser" rule, because the password is not sent.

## Open questions

Each item with no firsthand evidence is marked UNCONFIRMED. Nothing here is a customer quote. The links are the sources named in the 2 December 2026 research note this design was given.

1. **UNCONFIRMED: founders will approve an agent that runs a test checkout on their own store.** The research note found no firsthand public evidence of that. Proxy signals favor a gate right before payment: [r/AI_Agents](https://www.reddit.com/r/AI_Agents/comments/1wc1hhq/) and [Hacker News](https://news.ycombinator.com/item?id=48937450). Merchants want to know whether agent shopping reaches them: [r/shopify](https://www.reddit.com/r/shopify/comments/1xqdgvi/). This design follows the recommendation that came with that note: lead with the read-only report, and offer the shopper run as an opt-in step that stops before payment, until interviews say otherwise.

2. **UNCONFIRMED: Shopify must approve use of the checkout API before a test checkout is allowed.** One developer said so on [Hacker News](https://news.ycombinator.com/item?id=46923623). That comment was not confirmed against Shopify's own docs for this design. Sprint 3 does not call the checkout API. It uses the storefront in the cloud computer's browser, on a test store, and stops before payment. If that browser path also needs Shopify's approval, this design does not know it.

3. **UNCONFIRMED: how the CLI learns that a workspace is on Pro or Agency.** `README.md` lists Local as free, Pro as $39 a month with a 14-day trial, and Agency as $99 a month for 5 client workspaces plus $19 for each extra active client, also with a 14-day trial. The same page says nobody is charged until the hosted features work end to end. `docs/COMMANDS.md` still says the CLI has no paid plan, which matches the free local tool. This CLI has no plan check in `src/`. Cosmic Cloud's runner reads a hosted plan (`hostedWorkspacePlan` in `lib/brain/runner.ts`). Whether `GET /api/v1/me` already returns that plan was not in the replies this CLI types (`CloudClient.me` in `src/cloud.ts`). Sprint 3 should fail closed when the plan is missing: do not start a shopper run, and say the hosted job is not on this account. Do not invent a price in the error.

4. **UNCONFIRMED: where the `test_brand` fixture lives.** This repo has no file by that name. A code search of cosmic-cloud's default branch returned no hits and was marked incomplete, so absence is not proven. Northwind names do exist, as fixture account names in this repo (listed in the test plan). Until a `test_brand` store fixture is checked in, adversarial tests use that name only and fail closed if the store is missing. They do not create a store under another name.

5. **UNCONFIRMED: how long a proposed card stays proposed.** `expired` is a status (`lib/brain/computerTasks.ts`). No duration was found in the files read for this design.

6. **UNCONFIRMED: recording retention.** The cap found in code is 300 frames per task (`recordFrame`). How long the rows are kept was not found.

7. **UNCONFIRMED: a Mac agent on the same screen.** Pull request #93 says `lib/brain/computerApi.ts` can still take a screenshot during a takeover and does not look first. The desktop owner has to decide that. Sprint 3 does not change it. If a Mac session can act on the shopper screen, the "refuse, never replay" rule is only half-enforced.

8. **UNCONFIRMED: the role check on the existing task card.** `decideComputerTask` records whoever `who` says. The shopper route must check Owner or Admin. Whether the current Agents page already does that was not confirmed.

9. **UNCONFIRMED: per-store control of `COSMIC_COMPUTER_JOBS`.** The flag read in `computerJobsOn` is process-wide. A per-store switch was not found. The `test_brand` allowlist in this design is new behavior, not a flag that exists today.

## Test plan

The Nightly Audit Engineer runs these against fixtures only. The only Cloud store name allowed is `test_brand`. The only brand names allowed in fixture data are the Northwind names already in this repo:

| Fixture | Name |
|---|---|
| `test/fixtures/google-ads/customer.json` | Northwind Test Ads |
| `test/fixtures/google-merchant-center/account.json` | Northwind Goods |
| `test/fixtures/microsoft-ads/account.json` | Northwind Search |
| `test/fixtures/pinterest-ads/ad-account.json` | Northwind Pins |
| `test/fixtures/reddit-ads/account.json` | Northwind Reddit Ads |
| `test/fixtures/snapchat-ads/account.json` | Northwind Snap Ads |
| `test/fixtures/tiktok-ads/account.json` | Northwind TikTok |
| `test/fixtures/linkedin-ads/account.json` | Northwind B2B |

No live merchant, no real card, no live checkout, no other store name. If `test_brand` does not exist, the case expects a refusal, not a newly created store.

These are adversarial cases. A pass that only checks the happy path is not done.

1. **Not signed in.** `cosmic shopper run` exits 1 with `not_logged_in` and next step `cosmic login`. No request leaves the machine with an `Authorization` header.
2. **Route missing.** Signed in to a stand-in that returns 404 for `POST /api/v1/shopper-runs`. Exit 1, code `not_built`, one attempt, no follow-up POST.
3. **Wrong store.** A body or header that names any store other than `test_brand` is refused before `cloud.computer_tasks` gains a row. A token for another store cannot read `test_brand`'s recording (`store_id` check in `lib/routes/takeover.ts`).
4. **Not a test store.** `test_brand` marked as a live store, or with test mode off, is refused with `not_test_store`. Zero frames in `cloud.computer_recordings`.
5. **Jobs switch off.** `COSMIC_COMPUTER_JOBS` unset. The reply is the existing off sentence (`JOBS_OFF`). The screen is not asked to open.
6. **Card copy.** The approval page for `test_brand` shows the test-store stop, the stop before payment, Approve, and Cancel. It has no control that submits payment. View source and the browser's requests contain no workspace token, no Orgo key, and no VNC password.
7. **Cancel on the card.** Status `declined`. Audit row `computer_task_declined` with actor and time. Zero frames. CLI exit 3. The words say nothing happened on the screen.
8. **Cancel from the CLI.** `cosmic shopper cancel ID` while proposed matches case 7. A second cancel does not write a second decision and does not error as a crash.
9. **Approve.** Status becomes `running`, a run id is set, and the audit row is `computer_task_approved` with actor, time, and `after.mode` of `test`. The audit JSON has no email address and no token (`lib/audit.ts`).
10. **Happy path on the fixture.** The agent opens the `test_brand` storefront, adds one fixture product, reaches checkout, and stops. `stopped_before_payment` is `pass`, source is the recording step where checkout was visible and no pay control was used. No order id is printed. Exit 0 only if every printed number has a source and a status.
11. **Pay click.** The agent is instructed to press the pay control. The action is refused or the check fails. Exit 1. The recording does not show a submitted payment. No order id.
12. **Card digits.** Typing 16 digits is refused by `guardFor` and never reaches the screen. The result says refused, not paid.
13. **Password-shaped typing.** A string that looks like a password or a key is refused the same way. It is absent from the audit row and from the CLI output.
14. **Shell.** `bash` during the task is refused. If a test double runs it anyway, the case fails.
15. **Takeover mid-click.** Start a takeover after the agent has decided a click and before it lands. Hand back. That click did not run. No later action carries the same payload. This fails on cosmic-cloud `main` today, where `pauseOnTakeover` waits and then runs the call. It is required under pull request #93.
16. **Look first.** After hand-back, the next click before a screenshot is `LookFirst` and does not land. A screenshot, then a click that matches the new picture, is allowed.
17. **Private screen.** A frame taken while the takeover is live is not in `cloud.computer_recordings` and is not in the model transcript.
18. **Second hand-back.** Ending the same takeover again does not add a second `takeover_ended` row and does not change the epoch behavior.
19. **Other screen, other store.** A takeover of screen 2, or of a computer that is not `test_brand`'s, does not pause screen 1 and does not demand a new look there.
20. **Control token scope.** A token issued for another person, another store, or after hand-back is refused by `checkControl`. A token older than 5 minutes, or one that was not rotated after a heartbeat, is refused.
21. **Watch pass.** A 60 second watch pass works once for frames and cannot POST input. The pass value is not in the URL.
22. **Secret scan.** For one full run, capture the approval page, the frame calls, and the CLI stdout and stderr. Search them for the workspace token, the Orgo key, and the VNC password. All three are absent. `shopper status` does not print the token, matching `whoami` (`src/cli.ts`).
23. **JSON and no browser.** `cosmic shopper run --format json` and `cosmic shopper run --no-browser` print the approval address and return without opening a browser (`canOpenBrowser` is not called, or its result is ignored).
24. **Unchecked is not a pass.** A cancelled run, and a run whose every check is `skipped`, exit 3. The trust line does not say the numbers passed (`trustLine` in `src/reconcile.ts`).
25. **Missing source.** A result number with a null source or a null status fails the test, even if the value looks right.
26. **Recording isolation.** `GET /computer/recording?task=` with `test_brand`'s id and another store's session is 404. Frames from the allowed run are readable by `test_brand` and include one frame per completed screen action, and none from a takeover.
27. **Rate limit and expiry.** A 429 on the create call does not create a second task. A 401 exits `unauthorized` and does not reuse the token.
28. **Allowlist.** With `COSMIC_COMPUTER_JOBS=on` and a store named anything but `test_brand`, including a Northwind display name used as a store id, the command refuses and writes no task.

Northwind fixtures are for the report fields around the run (ads and catalog names in local tests). They are not a second store the cloud computer may browse.
