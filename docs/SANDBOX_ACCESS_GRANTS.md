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

### Schema Viewer demo migration (in progress)

`GET /api/schema-viewer/demo/event-check` is an opt-in, read-only preflight
for the H&M event schema and the Loyalty challenge/display event fields. It
returns only `ok` and a boolean `supported`, never a schema document or field
names, and uses `private, no-store` responses. It is disabled unless the server's
`SCHEMA_VIEWER_DEMO_BINDINGS` environment variable contains an exact binding:

```json
[
  {
    "sandbox": "demo-sandbox",
    "use": "hm",
    "datastreamId": "reviewed-datastream-id",
    "schemaId": "reviewed-schema-id"
  }
]
```

Allowed `use` values are `hm`, `loyalty-challenge`, and `loyalty-display`.
Each enabled operation needs its own reviewed binding. The query must match
all four fields, and the effective Event Tool configuration must still match
the bound datastream and schema. Browser-editable event configuration is a
drift check, not an authorization source. Missing bindings deny access;
malformed bindings fail closed. No bindings are provisioned by this change.
Direct-function calls may use the `/demo/event-check` suffix or the canonical
`?subPath=demo/event-check` / `?path=demo/event-check` selectors alongside the
four binding query fields. A non-empty path suffix takes precedence, then a
non-empty `subPath`, then `path` (matching `schemaViewerSubPath()`); once
dispatched to the check, any other routing value is rejected. The demo route
sets `private, no-store` before the grant guard, including authorization and
method errors. The sandbox API gateway (`functions/sandboxApiGateway.js`) also
sets `private, no-store` for exactly the requests the backend would dispatch to
this check (same precedence), overrides weaker upstream caching,
and returns a generic 502 without exception detail if its own identity-token or
transport step fails; other gateway routes keep their existing behavior.
Dispatch is verified with offline HTTP fixtures and the checked-in
Hosting/gateway rewrites; no live deployment or runtime dispatch is claimed.

An unbound target (no binding, or no exact match) returns 403 with
`code: "DEMO_BINDING_NOT_ENABLED"`.

The H&M demo (`hm-demo.js`, use `hm`) and the shared Lloyds/Jet2/Qatar Loyalty
demo (`lloyds-loyalty-demo.js`, uses `loyalty-challenge` and
`loyalty-display`) call this check first through
`web/profile-viewer/schema-viewer-demo-check.js`. A `supported` or
`unsupported` answer is final and the page does not read `/registry`. Only the
explicit `DEMO_BINDING_NOT_ENABLED` answer falls back to the previous
`/registry` read and client-side field check. Every other outcome fails closed
without the fallback, including ambiguous ones that may be authorization,
gateway, or deployment failures: 400, 401, any other or code-less 403, 404,
409 configuration drift, 5xx, malformed 200, and network errors: H&M stays in preview and
Loyalty sends the original event without challenge context or skips the
display event. Until reviewed bindings are provisioned, production behavior is
therefore unchanged; once a target is bound, those demos stop reading the
generic schema for it.

Rollout order: deploy Functions (the coded unbound 403) **before** Hosting
(the pages that call the check). A page served against an older backend
receives a 404 or code-less 403 and fails closed, so H&M stays in preview and
Loyalty skips schema-dependent enrichment until Functions is current. Release
Functions first, confirm an unbound target returns the coded 403, then release
Hosting.

CP/TUI, Vuse, the Schema Viewer page itself, and the CP catalog developer
scripts still read `/registry` for dynamic full-profile schema snapshots. No
authoritative server-bound source of that entitlement exists yet, so they
need a separate safe preflight before general registry access can be
restricted without breaking anonymous demos. The
existing `registry`, `overview-stats`, `tenant-schemas`, `datasets`, and
`audiences` Schema Viewer subpaths therefore remain soft-allowed even in
`enforce`; four of them also use shared CDN caching and an anonymous warmer.
Several general profile routes likewise remain soft-allowed. Do not treat
`enforce` as protecting those paths or enable it as a result of this partial
migration. Existing CDN entries must expire or be purged as part of a later
cache-policy change.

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

`npm run grants:backfill` (`scripts/sandbox-grant-backfill.mjs`) is a
**read-only report** of approved lab users who have no grant record yet. It uses
Admin SDK Application Default Credentials, requires `--project`, and never
writes to Firestore.

**Trusted-evidence boundary.** A grant may only come from authoritative evidence
of a user's Adobe sandbox entitlement or from an administrator's explicit
approval. No automated source of authoritative entitlement exists today:

- the approval/profile `workspaceSlug` and env-bar `selectedSandbox` are
  user-editable (self-asserted);
- `mcpApiKeys` sandbox scopes are chosen by the user when issuing their own key
  (self-issued).

The backfill therefore cannot create grants. `--apply`, `--confirm` and
`--skip-sandbox-validation` are rejected. A single indicated sandbox is reported
as `unverified_candidate` (with its `source`) for follow-up only. Other
classifications: `already_granted`, `conflict` (more than one distinct
workspace/MCP key sandbox), `no_evidence`, `admin`, `pending_request`, and
`previously_revoked`. Existing grant records are only read and reported, never
changed. Output shows hashed UID prefixes and masked emails;
`--show-identities` reveals them for the operator only, locally.

1. Export the active sandbox inventory (names or `{name, state}` objects) to a
   local, uncommitted JSON file.
2. Report:
   `npm run grants:backfill -- --project aep-orchestration-lab --active-sandboxes-file sandboxes.json`
3. Ask users with `unverified_candidate`, `conflict` or `no_evidence` rows to
   submit a sandbox access request. Access is granted only when an
   administrator approves it through the request flow above (manual approval).

Re-enabling automatic grant creation requires a reviewed change that adds an
authoritative Adobe entitlement source; do not treat the report's candidate
evidence as approval.

## Rollout checklist

1. Deploy Functions and the MCP service with enforcement at `report`.
2. Review `sandbox-grant-check` logs for at least N days (agree N before
   rollout); fix callers producing `report_allow` decisions that should be allowed.
3. Run the backfill report above and route users without grants through the
   request and approval flow.
4. Set `SANDBOX_GRANT_ENFORCEMENT=enforce_mutating` so writes (including MCP key
   creation/rotation) are enforced while reads stay in report mode.
5. After a clean observation window, set `enforce` for all routes.
6. Roll back by setting the mode to `report`; grants are unaffected.
