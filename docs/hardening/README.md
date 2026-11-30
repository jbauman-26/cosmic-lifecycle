# Cosmic Cloud hardening: draft issues

Status: drafts. None of this is filed, built or merged.

Source: the L03 queue ticket, `jbauman-26/cosmic-build-queue#26`. It asks for one
issue per hardening item, with acceptance tests listed, for Cosmic Cloud sign-in
and tokens. The audit file it refers to is not in this repository or in the other
checkouts, so each draft records the behaviour found on `main` instead of quoting
the audit.

The build is a Claude task because it changes sign-in and token code.

| Draft | Item | Suggested queue labels |
|---|---|---|
| [01](01-expire-cloud-tokens.md) | Token expiry | `owner:claude`, `repo:cloud`, `repo:cli`, `wave:2` |
| [02](02-revoke-on-logout.md) | Revoke on logout | `owner:claude`, `repo:cloud`, `repo:cli`, `wave:2` |
| [03](03-rate-limit-sign-in.md) | Rate limits on sign-in and device code | `owner:claude`, `repo:cloud`, `repo:cli`, `wave:2` |

Each draft has the same shape:

- why the item matters
- what `main` does today, with the file and function
- what to build, including the server and CLI parts
- acceptance tests, written so they can be run
- what is out of scope, and what the reviewer must read

Notes for the build:

- The server is `jbauman-26/cosmic-cloud`; the client is `jbauman-26/cosmic-lifecycle`.
- All three items change sign-in or token code. Claude QA reads every changed
  line, as the queue requires.
- No draft authorises a deploy, a real customer record, a raw key or a message to
  a customer.
- No token, device code, email address or password may appear in a log, an error
  message or a URL.
- The example sentences in these drafts are placeholders. Where the build has no
  final wording, it marks the string TODO-COPY.
- These drafts are internal. Do not link them from the README or the published
  docs until they are built.
