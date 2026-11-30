# Draft: expire Cosmic Cloud sign-in tokens

Status: draft, not filed.

Suggested issue title: `C-hardening: expire every Cosmic Cloud sign-in token`

Suggested labels: `owner:claude`, `repo:cloud`, `repo:cli`, `wave:2`

Targets: `jbauman-26/cosmic-cloud` (server) and `jbauman-26/cosmic-lifecycle`
(client)

## Why this matters

The CLI keeps its Cloud app token in the keychain, or in a `0600` credentials
file where there is no keychain. The Mac app signs in with the same kind of
token. A token that never expires is a permanent key: a copied file, a backup or
a lost laptop keeps access until a person notices and revokes it in Settings.
Expiry does not replace revocation. It bounds how long a token nobody is
watching can be used.

## What main does today

Verified on `origin/main` on 2026-11-30, lifecycle at 0.24.0.

- `cloud.api_tokens.expires_at` exists, and `verifyToken` in
  `cosmic-cloud/lib/tokens.ts` refuses a token whose `expires_at` is in the past.
  `listTokens` also hides expired tokens.
- `createToken` accepts `days` from 1 to 366, but nothing sets it for app
  tokens:
  - `approveDevice` in `cosmic-cloud/lib/identity.ts` calls `createToken` with
    `{ createdBy: by, perPerson: true }` and no `days`, so a token made by the
    browser sign-in never expires.
  - The Settings route `POST <base>/settings/tokens` in
    `cosmic-cloud/lib/app.ts` calls `createToken` with `{ createdBy: c.who ?? '' }`
    and no `days`, and the form has no choice of lifetime.
- `GET /api/v1/me` in `cosmic-cloud/lib/api.ts` returns the organization, store,
  person, role and permissions. It does not return when the token ends.
- The Mac app access page in `cosmic-cloud/lib/screens.ts` shows when a token was
  created and last used, not when it expires. An expired token simply disappears
  from the list.
- `cosmic-lifecycle/src/cloud.ts` turns a 401 into "Cosmic Cloud refused the
  workspace token. It may have been revoked." with the next step `cosmic login`.
  `whoami` and `cloud status` in `src/cli.ts` do not show an expiry.
- MCP tokens already have a lifetime: pasted MCP tokens must be created with 30,
  90 or 365 days in `lib/routes/agentAccess.ts`, and OAuth MCP grants use their
  own access expiry and refresh. This draft is about app tokens only.

## What to build

1. **One default lifetime.** Add a single constant in `cosmic-cloud/lib/tokens.ts`
   for the app token lifetime: 90 days. Use it for device sign-in and as the
   Settings default.
2. **Device sign-in tokens expire.** `approveDevice` passes the default `days` to
   `createToken`. The token returned to the app is unchanged in shape.
3. **Settings tokens get a lifetime.** The Mac app access form offers 30, 90, 180
   or 365 days, with 90 selected. There is no "never" option for a new token.
   `POST <base>/settings/tokens` reads `days`, accepts only those four values,
   and stores the expiry through `createToken`. A missing value uses the default
   90. A value outside the list gets a 400 with the form and a plain sentence.
4. **No permanent app token is left behind.** Add a migration in
   `cosmic-cloud/lib/migrations/` that sets `expires_at` to 90 days from the
   migration for app tokens where `expires_at IS NULL`. Do not touch MCP tokens. Do
   not expire anyone at deploy: the earliest new expiry is 90 days away. The
   migration is idempotent and has a rollback that clears only the expiries it
   set, leaving tokens that already had an expiry alone. Record the choice in
   `CHANGELOG.md`: existing app tokens get 90 days from this release, and a
   person signs in again to replace one.
5. **The API says when the token ends.** `GET /api/v1/me` and `GET /api/v1/store`
   add a `token` object with `id`, `expires_at` (ISO 8601, UTC) and `days_left`
   (whole days, never negative). Neither returns the token itself. Those two
   replies are the only places a client reads this, so `cloud status` and
   `finishLogin` do not need an extra call.
6. **Settings shows the date.** The Mac app access list shows "Expires <date>" for
   each active token. A token that expired in the last 30 days stays listed under
   "Expired" with its date and no Revoke button, so a person can see why an app
   stopped. Older expired tokens are not listed. `listTokens` in
   `lib/tokens.ts` or the page's query gains a way to read those recent expired
   rows without changing the rule that an expired token never authenticates.
7. **The CLI shows the date and warns before it.** `whoami` and
   `cloud status` include the expiry in text and JSON:
   - more than 14 days left: `Expires 2027-02-28`
   - 14 days or fewer: `Expires 2027-02-28. Run cosmic login to renew it.`
   - no expiry from an older Cloud: `Expiry not reported by this Cloud`
   `finishLogin` reads the expiry from the store reply after the token checks
   out and prints it. `whoami` reads it from `/me`, with its existing fallback to
   the store reply. A 401 says the sign-in has expired or was revoked, and the
   next step is `cosmic login`. No command prints the token.
8. **One enforcement point.** Every API route calls `verifyToken`. Do not add a
   second expiry check in a route. The comparison is `expires_at <= now()` in
   the database, so the server clock decides, not the client clock.
9. **Date display.** The server stores UTC. The CLI shows the date in the
   machine's time zone, with the year, and does not compute `days_left` itself
   from a local clock. The server's `days_left` is what a warning uses.

## Acceptance tests

Server, in `cosmic-cloud`:

1. `createToken(tenant, store, 'Example', db, { days: 90 })` stores an
   `expires_at` between 89 and 91 days from now, and `verifyToken` returns the
   owner for the token.
2. `verifyToken` returns null when `expires_at` is one second in the past, and
   when `expires_at` equals the database's `now()` exactly.
3. `approveDevice` creates an app token with a 90 day expiry, and the row the
   Mac app access page lists carries that `expires_at`.
4. `POST <base>/settings/tokens` with `days=30` stores 30 days. With no `days`
   it stores 90. With `0`, `367`, `abc` or an empty string after a deliberate
   clear, it answers 400 and creates no token.
5. `GET /api/v1/me` and `GET /api/v1/store` return `token.expires_at` and
   `token.days_left` for a live token, and their bodies do not contain the token
   string. Either route with an expired token answers 401 `unauthorized`.
6. An expired token answers 401 on `/api/v1/store`, `/api/v1/me` and
   `/api/v1/query`. Nothing in the response says whether the token existed.
7. Migration test: insert an app token with `expires_at IS NULL` and an MCP token
   with `expires_at IS NULL`, run the migration, and the app token gets about 90
   days while the MCP row is unchanged. Run it twice: the second run changes
   nothing. A token that already had an expiry keeps it. The rollback clears only
   the rows the migration stamped.
8. The Mac app access page shows "Expires" for an active token, shows a token
   that expired yesterday under "Expired", and does not show a token that expired
   31 days ago.
9. No log line, audit row, rendered page or JSON response contains a token
   value. The existing token-leak tests stay green.

CLI, in `cosmic-lifecycle`:

10. After `cosmic login --complete` against a fixture Cloud whose store reply
    returns `token.expires_at`, the command prints the date. `whoami` and
    `cloud status` print the same date in text and in JSON.
11. A token with 5 `days_left` prints the renew warning in `cloud status` and
    `whoami`. A token with 30 `days_left` does not.
12. A 401 from Cloud prints the expiry-or-revocation sentence and the next step
    `cosmic login`, keeps exit code 1 and the code `unauthorized`, and never
    prints the token.
13. A fixture Cloud whose store reply and `/api/v1/me` have no `token` object
    still works: `whoami` succeeds and `cloud status` says the expiry was not
    reported. This covers an older Cloud.
14. The login and logout tests in `test/login-device.test.ts` still pass, with
    the new expected output fields.

## Verification

- `cosmic-cloud`: `npm test`, including `test/identity.test.ts`,
  `test/api.test.ts`, the migration tests and the CLI contract test. Run the new
  expiry tests against the Postgres test database the suite already uses.
- `cosmic-lifecycle`: `npm test`, `npm run typecheck`, `npm run build`, then
  `git diff --exit-code dist llms.txt`.
- One manual check with an example account, never a customer record: set a
  token's `expires_at` to one minute from now, run `cosmic cloud status`, see the
  warning, wait for the minute, run it again and see the 401 sentence.

## Out of scope

- Refresh tokens for app tokens. Renewal is `cosmic login`.
- MCP OAuth access and refresh lifetimes. They already have their own.
- Browser session cookie lifetime.
- A change to who may create or revoke a token.

## Review notes

This changes sign-in and token code. Claude QA reads every changed line, as the
queue rule says. The migration changes rows for every store, so the PR must name
it and state the rollback. The PR must not include a real token, a real address or
a customer record.
