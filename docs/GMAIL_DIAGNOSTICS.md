# Gmail MCP diagnostics

The in-development Tools page runs a **manual, read-only** connection test for
one configured Lab owner and one configured Google account. It exchanges an
OAuth authorization code, checks offline refresh and the verified Google
identity, then searches for at most one inbox thread. It returns only stage
names and sanitized errors. It does not persist Google tokens or message data,
and does not implement a scheduler, clicks, unsubscribes or Trash.

The owner must sign in to the Lab with a verified, non-anonymous Firebase
account. The server verifies that account on every request and binds the
short-lived OAuth state to its UID and PKCE verifier. The expected Gmail account
is checked before any inbox search. If Google requests additional approval for
the search, the diagnostic stops and reports that approval is required; this
page does not yet present or answer that approval.

## Deployment prerequisites

Do not deploy from a feature branch. Follow the repository's PR and deployment
gates and obtain authorization for any cloud configuration changes.

- Bind the existing Secret Manager secrets `gmail-mcp-client-id` and
  `gmail-mcp-client-secret` to the `gmailDiagnostics` function. The runtime
  identity needs access to both. Never put their values in browser files,
  logs, source control or chat.
- Bind the shared `gmail-mcp-runtime-config` Secret Manager JSON value described
  in `GMAIL_ENGAGEMENT.md`. Its `ownerEmail` is the verified Lab owner email,
  and `expectedEmail` is the Google account whose inbox may be tested. Its
  `diagnosticsRedirectUri` must be the exact HTTPS URL of
  `/profile-viewer/gmail-diagnostics.html` on the selected Hosting origin,
  without a query string or fragment. Requests from other origins fail closed.
- Register that exact URL as an authorized redirect URI on the AI-agent OAuth
  client. For the canonical app Hosting origin the URL is
  `https://aep-orchestration-lab.web.app/profile-viewer/gmail-diagnostics.html`.
  The existing localhost callback is not the hosted callback.
- The Google account must be an authorized test user and must consent to the
  read-only Gmail scope. External applications in Testing can receive refresh
  tokens that expire after seven days; this test does not persist one.

Missing configuration fails closed. The page is marked in development in the
Tools navigation and requires that navigation setting to be enabled. Cloud
logs include a request identifier, fixed stage names and classified error
codes, never token values, email content, OAuth codes or approval state.
The page shows that trace ID, completed stages, the failure code and, when
available, Google's HTTP status to help correlate a failure with server logs.
