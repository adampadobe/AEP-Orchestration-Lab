# Gmail engagement simulator

The engagement simulator is **in development and not deploy-ready**. Its page,
owner-scoped credentials, scheduler, manual Trash review, and authenticated
HTTP endpoint are implemented locally. The endpoint rewrite and Function export
are present in source but are not deployed. No scheduled dispatcher is
registered, and starting automation is disabled in the runtime.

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

An interrupted credential transition intentionally remains locked with no
automatic timeout. Operator reconciliation is required before clearing that
gate; never unlock it merely because the request timed out. An HTTP action
already sent to Gmail or a destination site cannot be recalled.

The engagement Function requires the existing OAuth client secrets and a
server-only `gmail-mcp-encryption-key` secret containing canonical base64 for
exactly 32 random bytes. Set `GMAIL_MCP_OWNER_UID`, `GMAIL_MCP_OWNER_EMAIL`,
`GMAIL_MCP_EXPECTED_ACCOUNT`, and the exact HTTPS
`GMAIL_MCP_ENGAGEMENT_REDIRECT_URI`; register that redirect with the Google
OAuth client. The encryption key protects stored credentials and review
continuations. Never reuse or expose its value.
