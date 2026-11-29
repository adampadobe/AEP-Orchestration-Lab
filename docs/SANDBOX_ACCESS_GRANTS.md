# Per-user Adobe sandbox access grants

This document covers the grant-request and administrator-approval workflow and
the phased enforcement of grants on Adobe-backed routes. The sandbox selector and
workspace preferences are never authorization sources.

## Request and approval flow

1. A Firebase-authenticated, approved `@adobe.com` lab user opens the access
   onboarding step. The server verifies the lab approval state and loads the
   active Adobe sandbox inventory using the server-side Adobe integration.
2. The user requests one active sandbox. The server ignores any client-supplied
   identity, validates the requested name against that inventory, and stores a
   pending request in `sandboxAccessRequests`.
3. The existing lab approval recipients receive a one-time link. The Firestore
   request stores only a SHA-256 token hash; the link expires after 14 days.
   Opening the link displays a confirmation form and does not grant access.
4. Submitting the form consumes the token and creates the user's active record
   in `sandboxAccessGrants`. Grant document IDs are SHA-256 hashes of Firebase
   UIDs; request document IDs hash the UID and normalized sandbox. A user can
   have only one active grant and one pending request at a time. A second grant
   requires an operator to revoke the existing record first.

The browser uses `GET` and `POST /api/lab/sandbox-access`; the admin email points
to `GET` and `POST /api/lab/sandbox-access/approve`. Approval requires the
explicit POST, so automated email-link previews do not grant access.

## Operations and revocation

There is not yet a self-service or admin UI for revocation. An authorized
operator can locate the user's record by querying `sandboxAccessGrants` for its
`uid` field, then set `status: "revoked"` and populate `revokedAt` and
`revokedBy`. Confirm the UID and sandbox with the requester before changing it.
The service's `revokeGrant` operation also checks that the requested sandbox
matches the active grant.

Notification failures are surfaced to the requester and can be retried. Requests
expire after 14 days; an expired or failed-notification request can be submitted
again. Adobe inventory errors fail closed: the workflow does not accept a
manually supplied sandbox when the active inventory cannot be read.

## Phased enforcement

| Setting | Where | Values |
|---------|-------|--------|
| `SANDBOX_GRANT_ENFORCEMENT` | Cloud Functions | `off`, `report` (default), `enforce_mutating`, `enforce` |
| `AEP_LAB_MCP_GRANT_ENFORCEMENT` | `aep-lab-profile-mcp` Cloud Run | `off`, `report` (default), `enforce` |
| `LAB_SANDBOX_GRANT_ADMIN_EMAILS` | Cloud Functions | Comma-separated admin emails exempt from grant checks |
| `AEP_LAB_MCP_GRANT_ADMIN_EMAILS` | MCP service | Same, for MCP callers |

In `report` mode every check runs and logs its decision, but requests proceed.
In `enforce` mode a failed check is rejected with one of:

| Code | HTTP | Meaning |
|------|------|---------|
| `AUTH_REQUIRED` | 401 | No verified Firebase or MCP principal |
| `LAB_APPROVAL_REQUIRED` | 403 | Principal is not an approved lab user |
| `SANDBOX_INVALID` | 400 | Missing or malformed sandbox name |
| `SANDBOX_SCOPE_MISMATCH` | 403 | Request sandbox differs from the key/route scope |
| `SANDBOX_GRANT_REQUIRED` | 403 | No active grant for this user and sandbox |
| `SANDBOX_GRANT_UNAVAILABLE` | 503 | Grant store could not be read (fails closed) |

- MCP key creation and rotation require an active grant for the key's sandbox.
- Browser pages call Adobe routes through `authFetch`, which attaches the
  Firebase ID token and dispatches an `aep-sandbox-grant-denied` window event on
  grant-related 403s so the page can open the access-request step.
- Anonymous brand demo routes are allowed but logged in every mode, pending a
  separate phase that moves them to narrow, operation-specific demo routes.

Every failed check emits a structured Functions log entry
`{type: 'sandbox-grant-check', fn, sandbox, authSource, decision, code, mutating, uidHash, mode}`.
`decision` is `report_allow` (would have been denied, but `report` mode or an
anonymous demo route let it through) or `deny` (blocked in `enforce`).
Successful `granted`/`admin` decisions are not logged. `uidHash` is the first
12 hex characters of the uid's SHA-256; logs never contain raw UIDs, emails,
tokens, or API keys. Filter in Cloud Logging with
`jsonPayload.type="sandbox-grant-check"` (or `textPayload:"sandbox-grant-check"`).

The MCP service logs `aep-lab-mcp-grant-check` entries (`mode`, `result`,
`source`, 8-character `keyIdPrefix`) under `AEP_LAB_MCP_GRANT_ENFORCEMENT`
(`off` | `report` | `enforce`, default `report`); the ops environment key is
exempt. Extra admins: `LAB_SANDBOX_GRANT_ADMIN_EMAILS` and
`LAB_SANDBOX_GRANT_ADMIN_UIDS` (Functions), `AEP_LAB_MCP_GRANT_ADMIN_EMAILS` (MCP).

## Backfill runbook

`npm run grants:backfill` (`scripts/sandbox-grant-backfill.mjs`) proposes one
grant per approved lab user using Admin SDK Application Default Credentials. It
requires `--project` and is a dry run unless `--apply` is set.

Evidence: the approval/profile `workspaceSlug` and non-revoked `mcpApiKeys`
sandboxes are strong evidence; the env-bar `selectedSandbox` is used only when
no strong evidence exists. Rows are classified `grant`, `already_granted`,
`conflict` (more than one distinct strong sandbox), `no_evidence`, `admin`,
`pending_request`, or `previously_revoked`. Output shows hashed UID prefixes and
masked emails; `--show-identities` reveals them for the operator only.

1. Export the active sandbox inventory (names or `{name, state}` objects) to a
   local, uncommitted JSON file.
2. Dry run:
   `npm run grants:backfill -- --project aep-orchestration-lab --active-sandboxes-file sandboxes.json`
3. Review `conflict` and `no_evidence` rows with the users (use
   `--show-identities` locally); resolve them through the normal request flow.
4. Apply with the exact `grant` count from a fresh dry run:
   `npm run grants:backfill -- --project aep-orchestration-lab --active-sandboxes-file sandboxes.json --apply --confirm <count>`

Writes use one transaction per user and `create`, so an existing grant record
(active, revoked, or pending) is never overwritten. Backfilled grants carry
`grantSource: "backfill"` and `approvedBy: "backfill"`.

## Rollout checklist

1. Deploy Functions and the MCP service with enforcement at `report`.
2. Review `sandbox-grant-check` logs for at least N days (agree N before
   rollout); fix callers producing `report_allow` decisions that should be allowed.
3. Run the backfill runbook above.
4. Set `SANDBOX_GRANT_ENFORCEMENT=enforce_mutating` so writes (including MCP key
   creation/rotation) are enforced while reads stay in report mode.
5. After a clean observation window, set `enforce` for all routes.
6. Roll back by setting the mode to `report`; grants are unaffected.
