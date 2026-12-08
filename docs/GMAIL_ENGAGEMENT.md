# Gmail engagement simulator

The engagement simulator is a **manual-testing pilot**. No scheduled dispatcher
is registered, and starting automation is disabled in the runtime. Disconnect
and Google revocation are disabled before any credential transition or remote
request starts. This does not remove existing credentials or revoke Google grants;
the pilot does not provide an in-app way to do so.

The simulator must start paused and requires a fresh preview before starting.
Google may request approval for reads. The preview does not yet support
continuing an approval-required read; it must not treat one as a completed
preview. The review flow requires an explicit confirmation for each message
before requesting Trash, presents any additional Google approval, and rechecks
that each message is read and in the inbox. It never automatically approves
Trash or deletes messages permanently. A slow review page fails closed before
the Function deadline; refresh the review if this occurs.

Public HTTPS and DNS restrictions prevent access to private network
destinations, but do not establish that an email link is harmless. An
unrestricted GET can trigger a purchase or another real action. Do not enable
scheduled link execution until the user chooses a policy compatible with the
requirement not to automate purchases and that policy is implemented and
verified. A successful HTTP response alone does not confirm an AJO click or an
unsubscribe.

Before any hosted use, complete the endpoint and secure recovery integration,
verify a non-anonymous, verified Lab owner, register the exact hosted OAuth
callback, configure server-only secrets and the expected account, and test
Google's approval behavior with separately authorized inbox actions. Configure
retention for expired encrypted review records. Changes to cloud resources,
GitHub and deployment require explicit authorization and the repository's
release gates. No credential values belong in this document, logs or source
control.

An unverified Lab user can request a verification email from the engagement
page, follow the link, then reload the page. This does not bypass the server's
owner check.

An interrupted credential transition remains locked with no automatic timeout.
When the owner sees an active transition, **Recover credential transition**
offers an explicitly confirmed attempt through the authenticated engagement
endpoint. It can finish transitions whose credential write and completion
evidence were committed together and still match. It can also cancel pending
connections by atomically rotating the existing encrypted credential revision,
or creating a token-free tombstone when no credential exists; this invalidates
earlier OAuth callbacks and review bindings. A pending invalid-grant transition
can be recovered only when the current credential still matches the recorded
failed revision; it becomes reconnect-needed. Gate acquisition also checks that
revision atomically, so a stale refresh failure cannot lock a newer connection.
In-flight stale writers are fenced. A cancelled connection may still have
created a Google grant; recovery does not revoke it. The page refreshes status
after the attempt. Recovery leaves
the schedule paused and requires a fresh preview. Do not copy tokens or
transition IDs into logs, tickets, or shell history.

Pending disconnect, legacy, malformed, or mismatched transitions remain locked.
When a token is sent to Google for revocation, the transition remains locked even
after an HTTP 200 and local credential removal. Google explicitly says a successful
response [may precede full effect](https://developers.google.com/identity/protocols/oauth2/web-server#tokenrevoke)
and that revocation affects grants for all clients in the project. No documented
bounded completion check is available here, so neither a saved response, token
probe, timeout, retry, nor operator acknowledgement proves it is safe to unlock.
The same applies to older committed `revoked` evidence. Previously committed
no-token disconnects can still be reconciled. Older `{id}`-only
transitions lack evidence for safe recovery. Do not edit a gate directly.

The endpoint rejects new OAuth starts while a transition is active and checks
again before returning an authorization URL, but it cannot invalidate previously
issued consent URLs or prevent other clients or account settings from creating
grants. A local gate therefore cannot establish project-wide safety or cancel a
remote request already in flight. Resolving sent revocations requires a provider-
backed guarantee or another separately reviewed design before disconnect can be
enabled. An HTTP action already sent to Gmail or a destination site cannot be recalled.

The engagement Function requires the existing OAuth client secrets and a
server-only `gmail-mcp-encryption-key` secret containing canonical base64 for
exactly 32 random bytes. Both Gmail Functions also bind
`gmail-mcp-runtime-config`, a Secret Manager JSON value with `ownerUid`,
`ownerEmail`, `expectedEmail`, `diagnosticsRedirectUri`, and
`engagementRedirectUri`. Both redirects must use the same HTTPS origin and the
exact respective Gmail page paths; register them with the Google OAuth client.
Do not put the configuration in a repository environment file. The encryption
key protects stored credentials and review continuations. Never reuse or expose
its value.
