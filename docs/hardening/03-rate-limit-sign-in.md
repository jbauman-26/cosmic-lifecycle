# Draft: rate limit sign-in and device code

Status: draft, not filed.

Suggested issue title: `C-hardening: durable rate limits on Cloud sign-in and device code`

Suggested labels: `owner:claude`, `repo:cloud`, `repo:cli`, `wave:2`

Targets: `jbauman-26/cosmic-cloud` (server) and `jbauman-26/cosmic-lifecycle`
(client, for the messages)

## Why this matters

Three places an unauthenticated caller reaches Cosmic Cloud are password
guessing, code guessing and device code polling. Some limits exist today, but
they do not cover every path: the device start limit lives only in one process's
memory, and the poll endpoint has no limit at all. A caller can make the server
do database work in a loop, and a restart or a second instance resets the device
start count.

The limits must be high enough that an office behind one address is not locked
out, and low enough that a script is slowed down within a minute.

## What main does today

Verified on `origin/main` on 2026-11-30, Cloud at `83fdc30`.

- In `cosmic-cloud/lib/app.ts`, sign-in failures are counted in the database
  table `cloud.login_attempts`: 8 failures in 15 minutes for one email
  (`POST /login/email`), one store and person (`POST /login`), or one pending
  second step (`POST /login/code`). A successful sign-in does not clear the count.
- Those three routes have no per-address limit. An attacker can try one password
  against many addresses and never hit the same identity bucket twice, so every
  attempt reaches the password hash.
- The 429 pages from those routes have no `Retry-After` header.
- `POST /api/device/start` uses `allow('device:' + clientKey(req))` in
  `lib/app.ts`: 10 starts per hour per address. `allow` is a `Map` in one process,
  not shared between instances, and resets on every deploy.
- The `allow` map stops accepting new keys once it holds more than 5,000 entries.
  An attacker who fills it can refuse device sign-in for every address until the
  entries expire.
- `POST /api/device/poll` has no rate limit. Every poll reads and compares a hash,
  and an approved poll decrypts a token. The CLI polls every 3 seconds for up to
  10 minutes, which is about 200 requests per sign-in.
- The OAuth routes have 120 failed requests a minute per address through
  `strangerBlocked`, and an invalid API token gets 30 a minute. Those are separate
  from sign-in and device code.
- `clientKey` in `lib/app.ts` and `lib/api.ts` uses the first value of
  `x-forwarded-for`, or the socket address. On a deployment where a proxy does
  not overwrite that header, a caller can choose the value and reset its own
  bucket.

## What to build

### Server

1. **One address helper.** Add one function that returns the caller's address
   from the deployment's trusted source. Use the platform's client address where
   the deployment guarantees one, and never treat the first `x-forwarded-for`
   value as trusted unless the proxy is known to overwrite it. If the deployment
   has no trusted proxy, use the socket address. Use this function for every
   auth and device limit, so two spellings of one address cannot make two
   buckets: normalize IPv4-mapped IPv6, lowercase IPv6 and strip a zone id.
2. **One durable store.** Add a small table, for example `cloud.auth_hits`, with
   a scope, a hashed key, a fixed window start and a count. Do not store a raw
   address. Use `date_trunc` windows like `countCall` does, and sweep rows older
   than one day. Every instance reads the same rows. A missing or broken store
   must not fail open on the sign-in routes; the database is already required to
   sign in, so a failure is an error, not an unlimited path.
3. **Sign-in limits.** Keep the 8 failures in 15 minutes per identity. Add 100
   failed attempts in 15 minutes per address, counted across `/login/email`,
   `/login`, `/login/code`, the email invite accept, and the Google sign-in
   paths that can fail. A successful request does not count. A refused request
   counts once. Do not count `GET /login` or the other sign-in pages.
4. **Device start.** Keep 10 starts per hour per address, but read and write the
   durable store instead of the in-process map, and answer 429 with a
   `Retry-After` header and the existing `rate_limited` JSON error shape. The
   message says to wait, and never says whether the address has signed in before.
5. **Device poll.** Add 60 polls a minute for one device code and 300 polls a
   minute for one address across codes. A poll with an unknown or expired code
   counts too, so guessing is slowed. Answer 429 with `Retry-After` and the same
   `rate_limited` shape. A normal CLI poll at one request every 3 seconds stays
   well under both.
6. **Headers.** Every 429 from these paths carries `Retry-After` in whole
   seconds, at least 1 and at most the length of the window. The HTML pages show
   the wait in plain words. The JSON routes use the existing error shape. A 429
   for a known email, store or user name looks the same as one for an unknown
   one, and no 429 contains a device code.
7. **Bounded memory.** Remove any auth path that can fail closed for everyone
   because a map is full. The durable store has a sweep and an index on the
   window, so a busy day does not slow sign-in for a new address.
8. **No new secrets in logs.** The address key is a hash. Do not log the raw
   address, the email, the device code, the user code or the password. Do not
   put an email or a code in an audit row for a refused attempt.

### CLI

9. `startDeviceLogin` in `cosmic-lifecycle/src/cloud.ts` already maps a 429 to
   `rate_limited`. Make it use the server's `Retry-After` or message when one is
   present, instead of a fixed "Wait an hour". Keep the code `rate_limited` and
   a next step that says to wait and run `cosmic login` again.
10. `waitForDeviceLogin` already treats a 429 as `slow_down` and adds 5 seconds.
    Keep that. It must not spin: one poll, one wait. It must not print the
    device code.
11. No CLI command retries a sign-in 429 in a tight loop. The existing interval
    and the added 5 seconds are the only wait.

## Acceptance tests

Server, in `cosmic-cloud`:

1. Eight wrong passwords for one email in 15 minutes; the ninth request with the
   correct password answers 429, with `Retry-After` between 1 and 900. The same
   address can sign in to a different email immediately.
2. Eight wrong passwords for one store and person; the ninth answers 429. A
   second store and a second person under the same address are not blocked.
3. Eight wrong second-step codes; the ninth correct code answers 429. After the
   window with the fixture clock advanced, the correct code answers 200.
4. One hundred failed sign-ins from one address across 100 different emails in
   15 minutes; the next answers 429. A second address is unaffected. A
   successful sign-in in the same window does not add to the count.
5. A known email and an unknown email get the same 429 body and the same
   `Retry-After` after their eighth failure. The page does not reveal whether the
   email exists.
6. `GET /login`, `GET /login/store`, `GET /device` and the static pages are not
   limited by the sign-in brake.
7. Ten device starts from one address in an hour; the eleventh answers 429 with
   `retry-after`, and a different address can still start one. After the window,
   the first address can start again.
8. The device start limit survives a server restart and applies across two app
   instances sharing the database. A test can insert a window row, restart, and
   see the 429.
9. The limiter does not fail closed when many rows exist: with more than 5,000
   expired keys in the table, a new address still starts a sign-in. Old rows are
   swept and the table does not grow without bound.
10. Sixty polls for one device code in a minute; the sixty-first answers 429.
    The CLI then waits 5 seconds longer and the next poll is accepted. A poll
    every 3 seconds never reaches the limit. An unknown code counts toward the
    per-address limit, so a guessing loop is stopped.
11. Three hundred polls for one address across codes in a minute; the next
    answers 429. A second address is unaffected.
12. A 429 on start or poll carries `Retry-After` and the `rate_limited` code. It
    does not consume or invalidate a valid pending code: after the wait, the same
    code still returns its real status.
13. Two spellings of the same IPv6 address, such as `::1` and
    `0:0:0:0:0:0:0:1`, share one bucket. An IPv4-mapped form shares the bucket of
    its IPv4 address.
14. A forged `X-Forwarded-For` value does not create a fresh bucket. Ten requests
    with ten different forged first values still hit the same limit when the
    deployment's trusted address is the same.
15. No 429 body, HTML page, log line or audit row contains a password, a token, a
    device code or a user code. A 429 for an unknown email and one for a known
    email have the same body apart from the echo of the address the person typed.

CLI, in `cosmic-lifecycle`:

16. A fixture Cloud that answers 429 with `Retry-After: 42` to
    `/api/device/start` makes `cosmic login` fail with code `rate_limited`, a
    message that says to wait 42 seconds (or the server's sentence), and no
    device code in the output.
17. A fixture that answers 429 to one poll makes `waitForDeviceLogin` wait 5
    seconds longer, then poll again. The existing test that expects waits of
    `8000`, `13000` and `13000` milliseconds stays green or is updated with the
    same meaning.
18. The CLI never prints `device_code`, a token or a full email address on a
    rate-limit error.

## Verification

- `cosmic-cloud`: `npm test`, including `test/identity.test.ts`,
  `test/api.test.ts` and the route table tests. The limiter tests use the test
  database and a fake clock where the code already has one.
- `cosmic-lifecycle`: `npm test`, `npm run typecheck`, `npm run build`, then
  `git diff --exit-code dist llms.txt`.
- One manual check against a local Cloud stand-in, never a real account: run
  `cosmic login` eleven times from one address and see the 429 sentence, then
  wait for the window and see a sign-in start.

## Out of scope

- A CAPTCHA or a proof of work.
- Blocking addresses permanently.
- Limits on the signed-in web app after sign-in.
- Changing the API's per-token limits or the OAuth failure brake.
- A new person-facing screen for rate-limit history.

## Review notes

This changes sign-in and device code. Claude QA reads every changed line, as the
queue rule says. The PR must state each limit, its window and its storage, and
prove that a shared office address is not locked out by ordinary use. The test
for a forged forwarding header must fail against the old code, so it proves the
fix.
