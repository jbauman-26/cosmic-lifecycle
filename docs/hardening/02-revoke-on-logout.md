# Draft: revoke the Cloud token on `cosmic logout`

Status: draft, not filed.

Suggested issue title: `C-hardening: revoke the Cosmic Cloud token when cosmic logout runs`

Suggested labels: `owner:claude`, `repo:cloud`, `repo:cli`, `wave:2`

Targets: `jbauman-26/cosmic-cloud` (server) and `jbauman-26/cosmic-lifecycle`
(client)

## Why this matters

Today `cosmic logout` forgets the token on the machine and says so plainly. The
token on Cosmic Cloud keeps working. A copied keychain entry, a copied
credentials file or a backup can still read the store after the person believes
they signed out. The CHANGELOG already says this: logout removes the local copy
only, and server-side revocation needs a Cloud route that does not exist yet.

The route is small enough to build now, and the CLI can call it without making a
person visit Settings.

## What main does today

Verified on `origin/main` on 2026-11-30, lifecycle at 0.24.0.

- `cosmic-lifecycle/src/cli.ts` `logout` calls `deleteSecret('cloud-token')`,
  unsets `cloud.url`, and prints a note. It makes no network call. A comment in
  the command says revocation needs a Cloud route that does not exist.
- `cosmic-lifecycle/src/secrets.ts` reads `COSMIC_CLOUD_TOKEN` first, then
  `LIFECYCLE_CLOUD_TOKEN`, then the keychain or the `0600` file. An environment
  token wins over a saved one.
- `cloudTokenSource()` reports `env`, `keychain`, `file` or `missing`.
- `chosenCloudUrl()` refuses to send a saved token anywhere when no address was
  saved. An environment token alone may go to the default address.
- Cosmic Cloud has no API route for a token to revoke itself. The dispatcher in
  `cosmic-cloud/lib/api.ts` answers 404 `not_found` for `/token`.
- Settings can revoke a token through `POST <base>/settings/tokens/revoke`,
  but that needs a browser session and a person.
- OAuth clients already have `POST /oauth/revoke` in `lib/oauth.ts` and
  `lib/app.ts`. This draft does not change that route.
- `revokeToken` in `cosmic-cloud/lib/tokens.ts` already sets `revoked_at` and
  refuses an unknown id. It is the function to reuse.

## What to build

### Server

1. Add `DELETE /api/v1/token` to `cosmic-cloud/lib/api.ts`. It revokes the token
   in the `Authorization` header, and only that token:
   - valid app token: set `revoked_at = now()`, write one audit row, answer 204
     with no body and no token in any header.
   - the same token again: 401 `unauthorized`, because `verifyToken` no longer
     accepts it. Do not answer 204 for a revoked token.
   - MCP token: 403 `mcp_only`, with the sentence that MCP access ends through
     the MCP page or OAuth. Do not revoke an OAuth grant here.
   - missing, malformed, expired or revoked token: the existing 401, counted by
     the existing stranger brake.
2. Place the route after the token is verified and before the role check and the
   per-token call counter. Every role, including Viewer, may sign itself out.
   A token that is over its write limit can still be revoked.
3. The audit row is `kind: 'token'`, `action: 'self_revoked'`, `origin: 'mac'`,
   `target: <token id prefix>` and an actor built from the token name. It must
   not contain the token, the key or a person's email.
4. The route takes no body. A body is ignored. A method other than DELETE gets
   405 `method_not_allowed` with `Allow: DELETE`.
5. Revoking one token does not revoke another token of the same store, does not
   end browser sessions and does not change a person's role. Settings already
   explains that a revoked token stops the app that uses it.

### CLI

6. `src/cloud.ts` gets one small method that sends `DELETE /token` through the
   same `CloudClient` (Authorization header, https or loopback, no redirect, 5
   second timeout). It returns the outcome, not the token.
7. `logout` keeps this order:
   1. remember the effective token and the chosen address
   2. ask Cloud to revoke it
   3. remove the saved token and the saved address, whatever Cloud answered
   4. print what happened and exit 0
   Removing the local token is the primary action and never depends on the
   network. A timeout, a 5xx, a 404 from an older Cloud or no saved address all
   still remove the local copy.
8. Outcomes and words:
   - 204: `Logged out of Cosmic Cloud. The token was revoked, so it cannot be used anywhere.`
   - 401: `Logged out of Cosmic Cloud. That token was already not valid.` Treat
     it as not active, not as a failure.
   - 404, 405 or missing route: `Logged out of Cosmic Cloud. This Cloud does not support revoking a token yet, so the old token may still work. Revoke it in Settings, Mac app access.`
   - network error or 5xx: `Logged out of Cosmic Cloud. The token could not be revoked just now, so it may still work. Revoke it in Settings, Mac app access, or run cosmic logout again.`
   - no saved address for a saved token: remove it and say it could not be
     revoked because no address was saved. Never fall back to the public address
     for a saved token.
   - token came from `COSMIC_CLOUD_TOKEN` or `LIFECYCLE_CLOUD_TOKEN`: revoke that
     token, then say the variable still holds it, that it is now revoked, and to
     unset the variable. A saved copy is still removed.
9. Never retry. A retry after a timeout cannot know whether the first call
   revoked the token, and the answer would not change what the local machine
   does. A second call would simply get 401.
10. JSON output keeps the existing keys and adds:
    - `revoked`: `true` for 204, `false` for every other outcome
    - `alreadyInactive`: `true` for 401
    - `revokeNote`: one plain sentence, or null
    - `tokenEnvStillSet`: true when an environment variable still holds a token
      after this command
    `loggedOut` now means no usable token remains, so a revoked environment
    token stops it being false. `wasLoggedIn`, `tokenRemoved` and `urlRemoved`
    keep their current meaning. No key contains the token.
11. `--format json` and the text output use the same outcome. After a saved token
    is revoked, `whoami` says not signed in, as it does now. When an environment
    token was revoked, `whoami` reports the 401 from Cloud until the variable is
    unset, because the CLI cannot know a token is revoked without asking.

## Acceptance tests

Server, in `cosmic-cloud`:

1. `DELETE /api/v1/token` with a live app token answers 204, an empty body, and
   the row has `revoked_at` set. The response has no token and no `Set-Cookie`.
2. The same request with the same token answers 401 `unauthorized`. A second
   logout never reports success for a token that is already gone.
3. After revoking token A, token B of the same store still answers 200 on
   `/api/v1/me`, and a browser session for the same person is still live.
4. A Viewer token revokes itself with 204, not 403. An Admin and an Owner token
   behave the same. The route does not depend on `can(role, 'manage')`.
5. A token that has used its whole write allowance in the current minute can
   still revoke itself. The route is handled before `countCall`.
6. An MCP token gets 403 `mcp_only`, and `POST /oauth/revoke` still revokes that
   client's grant.
7. A missing, malformed, expired or revoked token gets the existing 401 and does
   not create an audit row that names a real token.
8. The audit row for a successful sign-out has the token id prefix, not the
   token, and its actor is the token name. No log line contains the token.
9. `DELETE` is the only method. `POST /api/v1/token` answers 405 with
   `Allow: DELETE`.

CLI, in `cosmic-lifecycle`:

10. Against a fixture Cloud that answers 204 to `DELETE /api/v1/token`,
    `cosmic logout` sends one DELETE with the Authorization header and path
    `/api/v1/token`, prints the revoked sentence, removes the keychain entry or
    the credentials file, removes `cloud.url`, and `whoami` then fails with
    `not_logged_in`. Stdout and stderr contain no token.
11. Against a fixture that answers 404 (an older Cloud), the local token and
    address are still removed, the command exits 0, `revoked` is false and the
    note names Settings, Mac app access.
12. Against a fixture that answers 500, and against one that accepts the
    connection and never answers, the local removal and exit 0 happen within 5
    seconds plus a small margin. Exactly one request is made.
13. With a token only in `COSMIC_CLOUD_TOKEN`, the command revokes it, leaves no
    credentials file, reports `tokenEnvStillSet: true` and says to unset the
    variable. The output does not contain the token.
14. With a saved token and no saved address, no request is made, the local token
    is removed, and the note says it could not be revoked. The default address
    is never used for a saved token.
15. On a machine that was never signed in, no request is made and the existing
    "nothing to remove" message is unchanged.
16. `--format json` contains `revoked`, `alreadyInactive`, `revokeNote` and
    `tokenEnvStillSet`. `loggedOut` is true after a successful revoke even when
    an environment variable remains, because that token is no longer usable.
    `wasLoggedIn`, `tokenRemoved` and `urlRemoved` keep their meaning.
17. The existing real-CLI login, `--complete` and `whoami` test in
    `test/login-device.test.ts` is updated for the new logout fields and still
    proves the token never appears in output.

## Verification

- `cosmic-cloud`: `npm test`, including `test/api.test.ts`,
  `test/identity.test.ts`, `test/oauth.test.ts` and any contract test that lists
  the API routes.
- `cosmic-lifecycle`: `npm test`, `npm run typecheck`, `npm run build`, then
  `git diff --exit-code dist llms.txt`.
- One manual check against a local Cloud stand-in, never a real account: sign in,
  copy the token into a second shell, run `cosmic logout`, then confirm the
  second shell gets 401 and Settings no longer lists the token.

## Out of scope

- Revoking every token a person owns.
- Ending browser sessions from the CLI.
- Changing `POST /oauth/revoke`.
- A "sign out everywhere" command.

## Review notes

This changes sign-in and token code. Claude QA reads every changed line, as the
queue rule says. The PR must state the exact route, the audit row and the
network-failure behaviour. A failed revoke must never be reported as revoked. A
test must prove the local token is removed even when the network is down.
