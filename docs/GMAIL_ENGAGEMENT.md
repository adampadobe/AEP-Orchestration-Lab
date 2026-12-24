# Gmail engagement simulator

The engagement simulator is a **manual-testing pilot**. No scheduled dispatcher
is registered, and starting automation is disabled in the runtime. Disconnect
and Google revocation are disabled before any credential transition or remote
request starts. This does not remove existing credentials or revoke Google grants;
the pilot does not provide an in-app way to do so.

The simulator must start paused and requires a fresh preview before starting.
During a rolling deployment, an older server that does not return a schedule
mode accepts fixed-window settings only. The UI disables automatic mode and
omits the unsupported field when saving; this does not enable scheduling.
Google may request approval for reads. The preview does not yet support
continuing an approval-required read; it must not treat one as a completed
preview. In the review flow, selecting messages and choosing **Move to Trash**
starts only that batch of already-read inbox messages. Each message is rechecked
before Trash, and any Google connector approval is presented separately.
Processing stops on denial, stale eligibility, errors, or an unknown outcome.
It never automatically grants Google approval or deletes messages permanently.
The read-message review displays available To, Cc and Bcc header addresses.
Missing addresses are reported as unavailable; they do not prove which Gmail
account is connected or that a message was delivered to a particular alias.
Batch progress is persisted between bounded calls; an interrupted or locked
operation must not be blindly retried. A slow review page fails closed before
the Function deadline; refresh the review if this occurs.

The dormant scheduler considers messages from
`@demoemea-ajo.dev.cjmadobe.com`. It records a separate decision for each
eligible link, using the click or unsubscribe probability as appropriate; both
probabilities default to 0%. Recorded decisions, including skips, remain fixed
across later runs and configuration changes. Older message-level unsubscribe
records block all unsubscribe links for that message to avoid repeat actions.
These settings do not enable the scheduler or prove that a
message's sender or destination is safe. A successful HTTP response is recorded
as such, not as verified engagement or changed consent.

Public HTTPS and DNS restrictions prevent access to private network
destinations, but do not establish that an email link is harmless. An
unrestricted GET can trigger a purchase or another real action. Do not enable
scheduled link execution until the user chooses a policy compatible with the
requirement not to automate purchases and that policy is implemented and
verified. A successful HTTP response alone does not confirm an AJO click or an
unsubscribe.

The standalone link executor now defaults to denying every URL before DNS or a
network request. An explicitly supplied authorization function must approve
each request and redirect destination. This hook is only a safety foundation:
it is not a reviewed destination manifest, does not verify consent or
attribution, and is not connected to the disabled production runtime.

The local destination-policy prototype supports versioned, exact HTTPS
entrypoints and explicit source-to-destination redirect edges. It intentionally
rejects query strings, fragments, non-default ports and encoded paths; therefore
it does not yet support typical personalized tracking links. It has no approved
production entries and does not establish mailbox, campaign or unsubscribe
authorization. A matching rule alone is not proof that a request is safe.

One supplied click-link **structure** uses the HTTPS host
`data.demoemea-ajo.dev.cjmadobe.com`, path `/ee/v1/click`, and query keys
`params`, `pid`, `tuid`, and `configId`. This is evidence of syntax only: the
parameter meanings, endpoint ownership, redirect destinations, and unsubscribe
behavior remain unverified. The user approved the host for their test emails;
that does not establish those missing details. No parameter values are recorded
here. The current policy rejects this query-bearing shape before making a
network request.

A future parameterized policy would need an individually reviewed exact host
and path, documented per-parameter semantics and bounds, rejection of duplicate
or ambiguous parameters, and separately reviewed redirect edges checked at
every hop. Syntax alone cannot establish that opaque values are authorized or
that a redirect is safe. Do not copy personalized values into a manifest,
fixtures, logs, or documentation.

For a **click-only, first-hop candidate**, a narrow reviewable policy could
identify the approved test host, exact `/ee/v1/click` path, GET method, exactly
the four observed parameter names, and a stop-at-first-redirect requirement.
The query values must remain opaque and must not be decoded or persisted.
Duplicate, missing, unexpected, malformed or ambiguously encoded names or
values would be rejected. Parameter order should not be assumed: Adobe says
that [email channel URL tracking parameters may be appended in random order](https://experienceleague.adobe.com/en/docs/journey-optimizer/using/channels/email/configure-email/url-tracking);
that documentation does not establish this endpoint's parameter contract.
The endpoint owner still needs to provide the permitted value encodings,
lengths and behavior of the four fields, and confirm the GET's behavior for the
test scope. These constraints are not yet known and must not be invented.

The proposed activation policy below requires endpoint-owner attestation for
the method, path, parameters and behavior and independent review of the
manifest. User approval of a test host alone does not provide that attestation,
including that the first GET cannot trigger purchases or other unintended state
changes. This requirement does not require decoding individual values. For
first-hop-only mode, no redirect
destination is contacted, so a redirect-edge allowlist is not needed for that
mode. An owner or Adobe support can provide a documented contract or a
test-scoped attestation without sharing link values. Adobe's
[tracking overview](https://experienceleague.adobe.com/en/docs/journey-optimizer/using/monitor/get-started-tracking)
describes email clicks generally but does not document this specific endpoint
or prove a first-hop response records a click.

The standalone executor also has an offline-tested `redirectMode: 'stop'`
option. It performs no request to a redirect target and reports the observed
redirect status without returning its location. The initial request still
requires destination authorization, public DNS and pinned TLS checks. A 3xx
response does not prove a click was recorded, and the initial GET may itself
have side effects. This option is not connected to the runtime and does not
permit the query-bearing example under the current exact-URL policy. A
click-only deployment still needs reviewed endpoint and parameter semantics,
approved test scope, and verification of provider behavior; unsubscribe
authorization must be considered separately. Offline runners record a stopped
first-hop redirect distinctly and stop further processing; they do not count it
as an HTTP 2xx or a confirmed click.

Before any activation, remaining engineering work includes a reviewed
parameterized policy that leaves the existing exact-URL policy unchanged,
production composition with the first-hop-only executor, account-bound manual
and batch UI activation, a registered dispatcher, and integration tests for policy
changes, duplicate runs, interruption and truthful 3xx histories. Manual
start must remain explicit; unsubscribe is outside this click-only scope.
An unregistered execution composition is available for offline integration
tests with injected actions and policy. It binds scheduled reads and actions to
one server-derived account identifier per dispatch. The production runtime uses
its scheduler-state interface but continues to reject start and manual/batch
execution and does not invoke its dispatcher. The composition does not
authorize destinations or register a schedule. Its click-only executor adapter
rejects unsubscribe candidates and forces first-hop redirect stopping; its
injected executor must still enforce the reviewed destination and network
policy.

The optional **Sample link decisions** control reads full content for up to
10 matching messages and samples each eligible link using the saved
probabilities. It follows no links, changes no mail and does not establish an
open, click or unsubscribe. The local extractor includes valid anchor hrefs
even when the anchor has no text, so image-only buttons without accessible
labels are still counted as links. Image resource URLs (`img src`) are never
treated as links, and an opaque unlabeled URL cannot be reliably classified as
an unsubscribe. This does not establish why a particular message yielded no
links or authorize a destination.
Sample decisions are temporary and do not reserve
or override actual future scheduler decisions. Google may require read approval;
the control stops and reports partial results instead of answering on the
user's behalf. Only aggregate counts and the outcome are saved, not message
content, identifiers or links. The immediate result temporarily displays each
inspected message's subject, sender and selected counts; these details are not
stored in the history and are cleared on sign-out. Failures after sampling starts are recorded
when the archive is available; preflight failures, interruptions and archive
write failures may not appear.

The history calendar reads an owner-scoped archive of sanitized scheduled
attempts and explicitly labeled samples, grouped in the configured time zone. Archive writes and run status
updates are atomic. Timestamps are completion or interruption-detection times,
not scheduled start times. Attempts predating the archive are not migrated and
may be missing. Each month query returns at most 500 records and discloses
truncation; the range includes two days on either side for time-zone boundaries.
Manual and batch selection controls and an internal runner are implemented for
offline testing, but the production runtime rejects engagement requests and
the controls remain disabled. No mock activity is displayed. The calendar does
not mean scheduling is enabled. An incomplete provider listing stops a dormant
scheduler attempt rather than reporting completion.

## Proposed link-safety policy (not implemented)

This policy is a prerequisite for enabling automation, not authorization to do so.
The default is deny: there are no approved automated destinations yet. A sender
address, public IP, or HTTPS URL is not sufficient evidence that a request cannot
purchase something or cause another unintended side effect.

1. Restrict any future execution to explicitly authorized test profiles,
   mailboxes, sandboxes, and campaign content. An independent reviewer must
   approve a versioned destination manifest and its scope before use.
2. Admit only individually reviewed endpoints whose owners attest that the
   exact method, path, permitted parameters, and any tracking hops cannot cause
   purchases or other unintended state changes. A domain-wide allowlist or
   general-purpose redirect is not enough. Query parameters may carry identity
   or change behavior, so define and validate their semantics; never treat
   arbitrary query strings as safe.
3. Validate URLs before any network request: require HTTPS and exact normalized
   hosts, fixed approved ports and route/parameter rules; reject credentials,
   malformed or ambiguous URLs, and anything outside the manifest. Validate
   IPv4 and IPv6 destinations and bind each connection to an address validated
   at connection time. Never use an unchecked second DNS lookup.
4. Disable automatic redirects. Follow a redirect only if its source and
   destination match separately reviewed rules and the next request passes
   the same checks. Do not probe an untrusted link to discover whether it is
   safe: the first request itself may already have side effects. An opaque
   tracking redirect remains blocked unless its provider and complete relevant
   behavior are independently reviewed.
5. Treat unsubscribe as a separate, explicitly authorized consent-changing
   operation for test profiles only. Implement only a documented provider flow
   with a verifiable consent postcondition; a landing-page visit or HTTP 2xx
   is not an unsubscribe. Stop on unknown outcomes, denial or changed policy;
   never automatically retry an uncertain operation.
6. Require bounded execution, stable per-link decisions, least-privilege
   credentials, revocable approvals, and a kill switch. Log only sanitized
   outcomes and policy version; do not log raw URLs, message content, personal
   data, or credentials.

Before any activation, implement these controls and independently review them;
test malformed URLs, redirect chains, DNS rebinding, changing destinations,
account and sandbox boundaries, denied approvals, duplicate execution and
unknown outcomes using fixtures. Separately verify actual open/click attribution
and unsubscribe consent in an authorized test environment. Re-review on any
destination or provider behavior change. Until then, scheduler registration,
start, and live link execution remain disabled.

References: [OWASP SSRF prevention](https://cheatsheetseries.owasp.org/cheatsheets/Server_Side_Request_Forgery_Prevention_Cheat_Sheet.html)
and [Adobe email opt-out](https://experienceleague.adobe.com/en/docs/journey-optimizer/using/channels/email/email-opt-out).

Gmail MCP's `get_message` is a read-only metadata/content API; the integration
does not establish that fetching a message records an AJO open. Open tracking
depends on the email and client, including whether tracking is enabled and
images are loaded. See Google's [message tool reference](https://developers.google.com/workspace/gmail/api/reference/mcp/tools_list/get_message)
and Adobe's [tracking overview](https://experienceleague.adobe.com/en/docs/journey-optimizer/using/monitor/get-started-tracking).
Do not mark an open as recorded without verifying the actual tracking outcome.

An unsubscribe link may lead to a preference page that requires a further form
submission rather than immediately changing consent. See Adobe's
[email opt-out documentation](https://experienceleague.adobe.com/en/docs/journey-optimizer/using/channels/email/email-opt-out).
Check the applicable profile consent or provider outcome before reporting a
completed unsubscribe or promising that future marketing emails will stop.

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
