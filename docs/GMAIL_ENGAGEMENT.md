# Gmail engagement simulator

The engagement simulator mimics a customer reading inbox messages. For each
eligible inbox email, it loads message images (which can register an open), then
samples eligible links independently using the configured click and unsubscribe
probabilities. A click is recorded as sent without verifying the landing-page
response; unsubscribe requests can affect real subscriptions. Unsupported emails
and bad links are skipped so later messages continue. Disconnect and Google
revocation remain disabled. Existing Google grants are not revoked by the Lab.
The Gmail engagement Function has a 540-second (9-minute) timeout.

The scheduler must start paused and requires a fresh preview before starting.
A partial message list can still be previewed and the returned emails are
processed. During a rolling deployment, an older server that does not return a
schedule mode accepts fixed-window settings only. The UI disables automatic
mode and omits the unsupported field when saving; this does not enable scheduling.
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

Mailbox preview uses the existing Google authorization to search individual
messages with the Gmail API, then reads metadata through Gmail MCP. When MCP
rejects a draft, Gmail API metadata is used to preview it; drafts cannot be
processed for engagement. The saved
optional Gmail search query is also passed to the sample and automation runners.
An empty query searches all mail except Spam and Trash; each page is bounded by
the configured message limit (at most 50) and optional lookback. The next-page
button browses later pages read-only; refresh the original preview before selecting
messages for engagement. A configuration change invalidates the page cursor.
Zero hours means no lookback limit. Gmail API access must be enabled for the existing
Google project; access and invalid-query errors are reported without exposing
the query or credentials. Lookback supports up to 720 hours (30 days). Existing
saved lookback values are preserved.

Opens, link inspection and link requests read the delivered message body with
the Gmail API, because the MCP body is a processed rendering that may not keep
tracking URLs intact. If that read fails, the MCP body is used instead.
Function logs record only link hostnames and response codes.

Link inspection and execution apply to inbox messages from any sender. Other
previewed messages may therefore be unsupported in a sample. During a rolling
deployment, older backends omit the search setting; the UI disables the field
and identifies the older sender-filtered preview.

The scheduler records a separate decision for each eligible link, using the
click or unsubscribe probability as appropriate; both probabilities default to
0%. Recorded decisions, including skips, remain fixed across later runs and
configuration changes. Older message-level unsubscribe records block all
unsubscribe links for that message to avoid repeat actions. Bad links and
unsupported emails are skipped without blocking later messages. A click counts
as done once sent; its landing-page response is not verified. An unsubscribe
request is not proof that consent changed. These settings do not start the
scheduler or prove that a message's sender or destination is safe.

The optional **Mark processed messages as read** setting defaults to off,
including for existing configurations. When saved and enabled, scheduled,
manual and batch runs remove the `UNREAD` label after processing each eligible
inbox message; this setting alone does not move or delete it.
Preview and sampling never change mail. Marking is recorded per message and
not automatically repeated; an approval request or uncertain read-label
outcome stops and blocks the run for review. Link response failures do not need
scheduler recovery. During a rolling deployment, older backends omit
this setting, so the UI disables it and does not send it when saving.

The separate **Move processed messages to Trash** setting also defaults to off,
including for existing configurations. When enabled, manual, batch and scheduled
runs recheck that a processed message is still in the inbox, then use Gmail's
Trash API; preview and sampling never move mail. Gmail may later permanently
delete messages in Trash. The action is recorded per message and is not
automatically repeated. A bad or unsupported link is skipped and does not by
itself block processing or Trash; an unconfirmed Trash result still stops the
run for review. Older backends omit the setting, so the UI disables it and does
not send it. Saving this setting does not start automation.

Public HTTPS and DNS restrictions prevent access to private network
destinations, but do not establish that an email link is harmless. An
unrestricted GET can trigger a purchase or another real action, and unsubscribe
links can change real consent. The configured runtime follows public HTTPS
redirects without a destination allowlist, as requested for this demo. Pause
the older simulator before starting this one. Do not use a mailbox containing
links you are unwilling to visit.

The executor rejects private and special-use network addresses, pins DNS
resolution to the connection, verifies TLS and bounds redirects, response size
and execution time. It does not send cookies or ambient authorization headers.
The standalone executor defaults to denying every URL unless an explicit
authorization function is supplied. The Firebase runtime supplies the public
HTTPS policy for click and unsubscribe actions. These checks do not prove an
endpoint is harmless or that an HTTP response records an AJO click or changes
consent. URLs and personalized query values are not stored in history or logs.

The Firebase scheduled dispatcher checks for work every minute. An enabled
schedule from an older runtime is paused on its first scheduled claim until a
fresh preview and explicit start record the activation. Selected-message
engagement also requires a fresh preview and explicit confirmation.

**Manual and background runs** have independent per-run click and unsubscribe
probabilities, a 0–30 day lookback (zero means all time), and opt-in read and
Trash actions. A manual **Run now** processes up to 20 matching inbox messages
after confirmation. It does not need a preview and can run while the schedule
stays enabled; the shared lease makes overlapping runs report busy. These
controls reuse the saved Gmail search filter but do not change scheduled
settings. They do not use the schedule's between-action delay. Link requests use browser-like headers.
Hosting `/api` rewrites time out after 60 seconds, so for a longer manual run
the page waits for the result from run history while the server finishes.

A confirmed background job runs 1, 5, 10, 20, 50, or 100 batches of up to 15
messages, at least five minutes apart. Its state is stored on the server and
the existing per-minute dispatcher continues it when the browser is closed.
Scheduled runs can execute between batches; both share the same transactional
lease and action ledger. A batch that is due takes priority. Each batch searches
the current inbox again and excludes hashes of messages already processed by
that job, including when Trash is off. Newly arriving matching mail can be
included. The search is bounded, and a partial listing processes the messages
that were returned. A transient list failure may be retried by the dispatcher;
bad links and unsupported emails are skipped without blocking later messages.
List or link errors and timed-out runs do not require manual scheduler recovery.
Google approval, a changed Gmail account or credentials, and a user stop still
pause or stop work and require attention before an explicit restart. An empty
result ends the job early. The status shows completed batches and processed
messages; stopping prevents new actions but cannot cancel one already in flight.
Check status and run history before starting another job after an uncertain
client-side outcome. Job settings and hashes are retained in
owner-scoped server state until a later job replaces them; history does not
contain message IDs. No job starts merely by saving settings or deploying.
The separate read-message Trash review is disabled in this page while a job is
running, but its review lock is not shared with the scheduler. Do not start a
Trash review in another tab or session while background batches are running.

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

The history calendar reads an owner-scoped archive of scheduled, manual and
batch attempts and explicitly labeled samples, grouped in the configured time
zone. New execution records include up to 50 message subjects and senders per
run, together with per-message link-action, skipped and duplicate counts.
New runs count a click once its request is sent, not after verifying the landing
response; older records may reflect earlier response-based counts. Subjects and
senders are truncated and visible URL-shaped text is removed; no message IDs,
bodies or link destinations are stored. These metadata are retained in
the owner-only archive even after an email is deleted; there is no automatic
retention period configured by this feature. Samples still store only totals.
The history records are saved incrementally, so a message left in progress
means its outcome is incomplete or unknown, not necessarily that no action
occurred. Timestamps reflect the most recent recorded activity or
interruption-detection time. Older runs do not have message details and are not
backfilled; attempts predating the archive may be missing. Each month query returns at most 500 records and discloses
truncation; the range includes two days on either side for time-zone boundaries.
The top activity cards use a separate owner-scoped query of the latest 500
archive records across all months, excluding samples from the displayed run
and link-action counts. A plus sign marks a lower bound when the query is
truncated or an older record lacks the relevant count. Processed-email totals
include only messages whose processing completed and were recorded by the
message-history implementation; examined emails and hypothetical samples are
not counted as processed. Link-action totals are recorded actions, not verified
destination loads, AJO click events, or completed unsubscribes.
Manual and batch selection controls require a fresh preview and confirmation.
No mock activity is displayed. The calendar does not mean scheduling is
enabled. A partial provider listing does not prevent processing the emails it
returned. A list error or timed-out run does not require manual scheduler
recovery.

## Proposed link-safety policy (not implemented)

This stricter policy is not implemented by the demo runtime. A sender address,
public IP, or HTTPS URL is not sufficient evidence that a request cannot purchase
something or cause another unintended side effect.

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

For deployments requiring destination-level authorization, implement and review
these additional controls. Separately verify actual open/click attribution and
unsubscribe consent in an authorized test environment.

References: [OWASP SSRF prevention](https://cheatsheetseries.owasp.org/cheatsheets/Server_Side_Request_Forgery_Prevention_Cheat_Sheet.html)
and [Adobe email opt-out](https://experienceleague.adobe.com/en/docs/journey-optimizer/using/channels/email/email-opt-out).

Gmail MCP's `get_message` is a read-only metadata/content API; fetching a
message alone does not establish an AJO open. During a run, the simulator also
loads message image URLs, which can register open tracking when enabled; the
tracking outcome is not independently verified. See Google's [message tool reference](https://developers.google.com/workspace/gmail/api/reference/mcp/tools_list/get_message)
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
