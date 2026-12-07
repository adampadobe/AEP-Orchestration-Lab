# AEP Orchestration Lab MCP (Phase 3.38)

Streamable HTTP [Model Context Protocol](https://modelcontextprotocol.io/) server that exposes AEP Orchestration Lab demo-preparation APIs, including governed Adobe Commerce, Commerce Optimizer, and Firefly creative-media workflows, to **Adobe AI Coworker** and other MCP clients. Calls the hosted lab at `https://aep-orchestration-lab.web.app/api/...` (configurable).

**Source version 3.61.0.** Check the deployed service and client catalog for
actual availability; source version alone does not establish deployment state.
Lab tools authenticate with either `X-AEP-Lab-Mcp-Key`
(recommended Coworker v2 and other API-key clients) or a validated Adobe IMS
bearer session (legacy Coworker v1). The latter can use Adobe's authenticated
`POST /ims/profile/v1` endpoint when the IMS `email` scope is missing; forwarded
identity headers remain consistency checks only.

The shared Lab API client does not follow redirects or allow request paths to
escape the configured origin. If a mutation receives a redirect, its outcome is
unknown: inspect the existing operation before any separately approved retry.

**Set up Coworker:** follow the [v2 onboarding guide](../../docs/COWORKER_MARKETPLACE_V2.md).
Add `adampadobe/AEP-Orchestration-Lab-v2` with **no subdirectory**, save your
personal Portal key once as `aep_lab_mcp_key`, and install `aep-lab-v2`.
It supplies all 19 connections plus skill `aep-lab-profile-mcp-v2`.

## Focused endpoints for Coworker

The original `/mcp` endpoint remains available and this source tree
registers the complete 275-tool catalog after release. Coworker v2 installs General as
`lv2-all` alongside eighteen focused endpoints, all referencing one personal
secret in `X-AEP-Lab-Mcp-Key`. Legacy v1 uses `lab-all` and IMS passthrough.
Canonical/v1 names elsewhere in this server reference are not v2 connection
names; use the [v2 connection table](../../docs/COWORKER_MARKETPLACE_V2.md#included-connections)
when selecting a Coworker v2 integration.
Ingestion diagnostics, governed cleanup, and AJO Loyalty additions require deployment of their Firebase functions and the MCP service. Refresh the connection and start a new chat after a release that changes tool registration:

### Command Centre retirement (3.58.0)

Customer-engagement, opportunity, task and meeting tracking is retired. The ten
`lab_command_centre_*` tools, `/mcp/command-centre`, the standalone
`tools/aep-lab-command-centre-mcp` package, and the Firebase
`homeCommandExtractWork` / `homeCommandMcp` exports and Hosting rewrites are removed.
Other user-workspace APIs and shared authentication remain unchanged. Update
installed plugins and remove any separately configured Command Centre connection.

**Post-merge release order (designated release owner, approved identities):**

1. From clean, validated `main` matching freshly fetched `origin/main`, pause any
   remaining Command Centre clients and verify ADC access to
   `aep-orchestration-lab`. Run the read-only backup:
   `node scripts/backup-command-centre-rtdb.mjs --project aep-orchestration-lab --database-url https://aep-orchestration-lab-default-rtdb.firebaseio.com`.
   It enumerates workspace keys with a shallow read, then reads only
   `userWorkspaces/{slug}/commandCentre`, including every saved bucket. The export
   goes to gitignored `scripts/data/command-centre-backup-*.local.json` with mode
   `0600`, without overwriting an existing file. Keep it local and private.
   Reads are sequential, not a globally atomic snapshot; any failed read aborts
   before writing a backup. The script never writes to RTDB.
2. Verify Firebase identity/project and deploy Functions using the existing
   guarded workflow: `npx -y firebase-tools@latest deploy --only functions --project aep-orchestration-lab`.
   Review and confirm deletion of the two retired deployed functions; do not
   approve unrelated deletions. Publish the removed Hosting rewrites with the
   coordinated homepage Hosting release (Functions deployment alone does not
   change Hosting routes).
3. Verify the named `aep-orchestration` gcloud configuration, account and project,
   then run `bash tools/aep-lab-profile-mcp/scripts/release-main.sh <full-main-sha>`.
   Verify health, the 275-tool General catalog after release, missing retired tools/endpoint,
   and preserved runtime bindings. Publish updated marketplace packages through
   their existing release process and refresh clients.

No RTDB data deletion or deployment is part of this source change.

### Read-only AJO Loyalty inspection

General and the existing Decisioning endpoint include five Loyalty reads:
`lab_ajo_loyalty_config`, `lab_ajo_loyalty_challenge_list`,
`lab_ajo_loyalty_challenge_get`, `lab_ajo_loyalty_profile_state`, and
`lab_ajo_loyalty_profile_challenges`. No new MCP connection is required.
See [the Loyalty workflow](../../docs/AJO_LOYALTY_CHALLENGES.md#read-only-loyalty-mcp-workflow)
for identity, region, response and release boundaries.

The backend independently validates the caller's user-generated MCP key or Adobe
IMS Portal enrollment and exact sandbox, then uses its existing server-held Adobe
credentials. This is not a token-export or arbitrary API proxy. Only GET is
supported; signup, withdrawal, events, authoring and fulfillment are absent.
Configuration returns an allowlisted identity/event summary, excluding provider
and completion-sink definitions that can contain credentials. Member IDs, bodies
and credentials are not included in the tool's audit entries.

These tools require a normal reviewed update of the existing `aepProxy` Function (direct path `/aepProxy/api/ajo-loyalty`) and the MCP
service, followed by a connection refresh/new chat. Hosting's
`/api/ajo-loyalty` rewrite is available after its separate normal Hosting release;
MCP calls the named Function directly. Source registration and mocked tests do
not prove live Loyalty entitlement or member-state access.

### Read-only ingestion diagnostics

General (`lab-all`) includes `lab_aep_batch_diagnose` and `lab_aep_flow_run_status`.
They require a user-generated MCP key or independently validated IMS Portal enrollment
for the exact sandbox. No Profile, batch, dataflow or Snowflake settings are changed.

`lab_profile_seed_schedule_diagnose` is restricted to the configured schedule owner
and sandbox. It reports the dispatcher block and attention slot, bounded day-plan
summaries, and a fresh flow-health read for the focused industry. Saved profile
identities and email/mobile preferences are omitted. The fresh flow read cannot prove
Snowflake writes or AEP profile arrival and does not reconstruct the original
failure snapshot; the tool never clears the block or replays a slot.

`lab_aep_batch_diagnose` accepts `sandbox` and either `batch_id` or the pair
`flow_id`/`run_id`. Supplying all three verifies their linkage. Run lookup first
uses direct activity Batch references, otherwise resolves the flow's single
dataset target and queries Catalog with both dataset and run-tag filters. A
multi-target flow without Batch references requires an exact batch ID. It expands JSON
processing/valve tags, including `acp_stallDetail`, while retaining the raw batch,
Adobe errors, metrics and related run activities. File listings are capped at five
100-file pages per section. `sample_limit` defaults to 10 (0–50); at most five
error files and 256 KiB per sample are read. Samples and raw stall details may
contain source data: inspect only in the authorized session, never logs or shared
handoffs. Unavailable exports (including staging-batch 400/404 responses), malformed
tags, limits and timeouts appear in `issues` with `complete:false`; Adobe error
bodies remain in `platform_response`. HTTP 401/403 stops collection. Requests
never retry or follow redirects, use a 60-second request timeout and a four-minute
batch diagnostic deadline, and cap ordinary JSON responses at 2 MiB.

`lab_aep_flow_run_status` accepts `sandbox`, `flow_id`, optional ISO `since`,
`limit` (1–50, default 10) and `continuation_token`. It returns run state, counts,
duration, errors and activities. Missing counts remain `null`. `since` filters
the returned page locally by `createdAt` because Flow Service rejects combined
flow/time property filters; `since_filter.scanned` reports page coverage. Follow
every continuation token with the same flow and timestamp, including when the
filtered page is empty. Copy-activity success alone does not prove batch promotion.

API contracts: [batch errors and diagnostic rows](https://experienceleague.adobe.com/en/docs/experience-platform/ingestion/quality/error-diagnostics),
[failed files](https://experienceleague.adobe.com/en/docs/experience-platform/ingestion/quality/retrieve-failed-batches),
and [flow run monitoring](https://experienceleague.adobe.com/en/docs/experience-platform/sources/api-tutorials/monitor).

### Owner-reviewed scheduled seed skip (General only)

Recovery is incident-scoped to **2026-11-11 / slot 15 / retail / count 2**
only, not arbitrary future days, industries or generation counts. It also
covers the reviewed **2026-11-15 / slot 01 / media / count 1** preparation
failure and the exact **2026-11-15 / slot 15 / travel / count 1** interrupted
prewrite with an empty persisted `identities` array. The media and travel cases require
exact saved timestamps and attempted budgets (3 and 6 respectively); the travel
slot also requires the scheduler's exact saved field shape. Empty identities
alone do not allow arbitrary interrupted slots to be skipped.
It additionally covers the exact **2026-11-17 / slot 14 / sports / count 3**
prewrite health failure: attempted budget 31, exact due/start/update timestamps,
zero prepared identities, and the saved 13-flow snapshot with only the shared
base-profile flow marked in-progress. The backend checks that failure snapshot,
including its three health reasons, before issuing a recovery receipt.
It also covers the exact **2026-11-19 / slot 01 / retail / count 3** prewrite
health failure: attempted budget 4, exact timestamps, zero prepared identities,
and the 13-flow snapshot with only `REL.REL_RETAIL_ORDER` stale. The last
successful empty-copy run was over two hours old at failure. Fresh healthy
flow evidence is required again when applying the receipt.
It also covers the exact **2026-11-22 / slot 07 / telecom / count 2**
prewrite health failure: attempted budget 18, exact timestamps and failure
stage, zero prepared identities, and the saved 11-flow snapshot with only the
shared base flow in progress. This scope requires the Function and MCP releases.
The backend enforces each reviewed day/slot pair and prewrite attempt despite
the unchanged receipt interface;
`expected_count` counts reviewed recovery targets, not generated profiles.

`lab_profile_seed_schedule_skip_preview` and
`lab_profile_seed_schedule_skip_apply` are available only on General (`lab-all`),
not Profile or another focused endpoint. They require both the Firebase Function
and MCP releases, then a refreshed connection/new chat. Preview creates an
audited receipt and is **not read-only or idempotent**. Apply is a destructive,
non-idempotent dispatcher/configuration mutation; neither call retries.

1. Diagnose read-only, then preview the exact `{day}` (`YYYY-MM-DD`) and supported
   `{slot_id}`. Optionally request `allow_verified_idle_runs:true` for a separate
   reviewed health-policy opt-in. Strict unknown-failure readiness remains the
   default; missing counters remain `null`, not zero. Verified-empty Snowflake
   copy evidence is bounded to the existing two-hour health window and never
   proves downstream promotion or AEP arrival.
2. Review `plan_id`, `manifest_digest`, `expected_count` (1–3), `expires_at`,
   `status`, `health_policy_change_required`, `currentFlowHealth`,
   `proposedFlowHealth`, target and exact `confirmation_phrase`. `ready` is not
   approval. Do not apply `blocked`; `policy_review_required` requires explicit
   acceptance of the separate idle policy change.
3. After exact-scope confirmation, apply the unchanged receipt UUID, SHA-256
   digest, count and backend phrase with `confirmed:true` and
   `skip_only_acknowledged:true`. Add `idle_readiness_acknowledged:true` only
   after explicit review of the policy change. The currently enabled owner and
   principal/org/sandbox scope are checked server-side; caller UID overrides
   are forbidden.

Both operations use **POST** `/aepIngestionDiagnosticsProxy`, with the body
action `profile_seed_schedule_skip_preview` or
`profile_seed_schedule_skip_apply`. GET remains diagnostics-only; POST cannot
fall back to query diagnostics. Arrays, unknown fields, invalid bounded inputs,
query/body action mismatches and unsupported methods are rejected before server
token access.

Apply revalidates the immutable receipt/topology and exact prewrite slot, then
transactionally consumes the receipt, skips only that slot, unblocks future
dispatch and optionally persists the audited idle policy. Races or drift fail
closed. Attempt budget/error history remain intact. This never replays a failed
slot, manually generates profiles, edits live Firestore directly, changes AEP
flows, or promotes data downstream. Success reports `ingestion:'not_started'`.
After any uncertain timeout/network outcome, **stop and diagnose read-only**;
never retry automatically. Verify the next real scheduled run and complete
stored Snowflake/XDM/REL outputs before claiming recovery. The shared Agentic
source parent and REL projection remain distinct. Registry retirement alone
does not relax health; see [the relational-layer recovery boundary](../../docs/SNOWFLAKE_RELATIONAL_LAYER.md#reviewed-scheduled-seed-recovery-and-verified-idle-readiness).

### Endpoint catalog

| Endpoint | Tools | Intended workflow |
|----------|------:|-------------------|
| `/mcp/entry` | 5 | **Start here.** Read-only access check, capability directory, context recommendation, cross-context workflow planning, and `lab_load_toolset` to pull a domain toolset into this same session |
| `/mcp/profile` | 21 | Complete profile lifecycle: readiness, create/update/read, governed AEP industry events, Snowflake dual-load readiness/enrichment/readback, and the `lab_run_playbook` generate+validate coordinator |
| `/mcp/snowflake` | 16 | Administrator-enabled workspace: SQL jobs, metadata, data checks, separately approved typed table/data/grant changes, Cortex Agent delegation; see [activation and safety](../../docs/SNOWFLAKE_INTEGRATION.md#governed-snowflake-workspace) |
| `/mcp/audiences` | 4 | Access check plus governed list → audit → delete |
| `/mcp/ajo-cleanup` | 7 | Access check plus governed journey and campaign list → audit → one exact delete |
| `/mcp/ajo-oc-datasets` | 4 | Access check plus read-only Orchestrated Campaign dataset status, eligibility validation, and owned job status; use `/mcp` for preview/apply |
| `/mcp/decisioning` | 29 | Capabilities inventory, Edge evaluation, explanation, treatment resolution, catalog health, governed create/update/delete, async bulk migration and job polling, cloning across all seven entity types (adds tags), compound builders, offer-level eligibility attach/detach, schema extension, bulk tagging, and five read-only AJO Loyalty configuration/challenge/member-state tools |
| `/mcp/demo-prep` | 38 | Published folders and confirmed empty-folder creation, shared UI backups and exact restore, private file staging, single/batch publish, replace/rename, cloud customer packages, RTDB, and demo preparation |
| `/mcp/pdf` | 14 | HTML/document upload, draft and merge preview, PDF generation/storage, recent jobs, and server-template management |
| `/mcp/weather` | 4 | Current conditions, 5-day/3-hour forecast, and a map-rendered current-conditions lookup (OpenWeatherMap + Google Static Maps) by city or lat/lon — no AEP or Lab API calls |
| `/mcp/geo-insights` | 4 | Current weather plus aggregate audience geo-hotspots (k=10 suppression; served from the lab geo mirror of profile place context — see [docs/GEO_AUDIENCE_MIRROR.md](../../docs/GEO_AUDIENCE_MIRROR.md)), and confirmation-gated demo seeding in any featured area or catalog city |
| `/mcp/commerce` | 19 | Access check plus catalog, attribute, category, inventory, media, GraphQL discovery/query, and confirmation-gated ACCS admin tools |
| `/mcp/commerce-optimizer` | 15 | ACO access and storefront reads plus governed preview/apply and delete audit/apply for documented catalog ingestion resources |
| `/mcp/firefly` | 17 | Access check plus governed Image 5, five-second Video, Text to Speech, transcription/captions, dubbing/lip-sync, principal-scoped job lookup, and private image staging for batch publication |
| `/mcp/creativity` | 16 | Access check plus Photoshop v2 Lightroom-style edits, InDesign data merge, Substance 3D rendering, Express tagged-template variations, Illustrator Image Trace, and shared async status |
| `/mcp/adobe-capabilities` | 4 | Access check plus the 35-service scope/use-case registry, redacted AJO suppression/allow-list reads, and approved GenStudio Experience summaries |
| `/mcp/measurement-quality` | 6 | Access check plus read-only Assurance session/event metadata, Tags property/environment audit, and Adobe Status incident correlation |
| `/mcp/figma` | 16 | Access check plus Figma REST API through a server-held `FIGMA_ACCESS_TOKEN`: URL parsing, file summary, node metadata, design context, renders, image fills, components, styles, variables (Enterprise), comments (confirmation-gated post), team projects, and project files |

The Decisioning context covers all seven Experience Decisioning DPS resource types — offer-items (decision items), item-collections, selection-strategies, offer-rules (eligibility rules), ranking-formulas, placements, and tags. `lab_decisioning_capabilities` shows the full surface (entity types, write/delete guardrails, id-or-name resolution, and known gaps) without an Adobe call. Every write/delete/get tool accepts either an exact DPS id or an exact display name — a name is auto-resolved, and one matching more than one entity fails with a disambiguation list rather than guessing. Reads (`lab_decisioning_catalog_list`/`_get`) are always available; writes go through `lab_decisioning_catalog_change_preview` (local hash-bound, no Adobe call) then `lab_decisioning_catalog_change_apply` — create takes a full DPS-shaped `item` payload without narrowing nested content fields, update takes `patches` (a JSON Patch array, sent as `PATCH`; only the named fields are touched, unlike resending a full object). Both require unchanged item/patches plus the preflight ID and exact confirmation from preview. Deletes are separately gated: `lab_decisioning_catalog_delete_audit` re-reads current state, runs a best-effort dependency scan (`referencedBy`), and returns the exact `expected_name`; `lab_decisioning_catalog_delete_apply` re-reads and fails closed if the entity changed since audit. `lab_decisioning_catalog_bulk_apply` runs a resumable async create/update batch (1–200 items, one explicit `confirmed:true` for the whole batch) since DPS has no array-body batch endpoint — poll with the existing `lab_batch_job_status`. `lab_decisioning_catalog_clone_preview` duplicates any entity type with recursive find/replace substitutions and hands off to the existing `change_apply` — no separate clone-apply tool. `lab_decisioning_ranking_formula_preview` and `lab_decisioning_selection_strategy_preview` build the raw DPS payload from simpler params.

`lab_decisioning_attach_offer_eligibility_preview` attaches or detaches offer-level eligibility, and — together with `lab_decisioning_selection_strategy_preview` — refuses to guess between offer-level and strategy-level eligibility; the colleague must explicitly choose the attach point. Both tools also accept `audience_id_or_name` (mutually exclusive with `eligibility_rule_id_or_name`) and wrap the resolved RT-CDP audience in an `Audience: <name>` eligibility rule using Adobe's documented `inSegment("<audience id>")` PQL form. The rule is reused by exact name; if it does not exist, the tool returns a local create preview and does not create it silently. This local preview validates the payload/hash but does not confirm Adobe's acceptance of the PQL; live rule create/read-back remains unverified. Creating an eligibility rule via `change_apply` defaults `exdRule:true`, since Adobe otherwise accepts the rule but later rejects it when referenced from an offer or strategy. `lab_audience_list`/`lab_audience_audit` (Audiences context) cover RT-CDP audience discovery for eligibility-rule conditions; decisioning tools reuse those lookups.

DPS tag names such as `moment:spring` are ordinary tag labels, not a special server-side namespace: create a tag through the `tags` catalog entity workflow, then attach it with `lab_decisioning_tag_bulk_preview`/`_apply` after reviewing exact matched offers and before/after tag sets. The bulk tools attach, detach, or replace 1–20 tags across up to 200 offers matched by `offer_selector` (`ids`, `name_prefix`, or `collection`). Collection selectors support explicit member-ID lists and one exact `_experience.decisioning.decisionitem.itemName IN (...)` predicate only when the SQL predicate agrees with `uiModel`; matching is scoped to the same `itemCatalogId`. Other predicates fail closed; supported catalog scans follow DPS pagination and stop at 100 pages rather than returning partial results. `lab_decisioning_catalog_list` returns one page at a time: pass each response's `nextCursor` back as `cursor` until `hasMore` is false. The `itemTags` write format auto-detects against the real first write per sandbox and caches whichever shape DPS accepts; interrupted jobs can resume with `resume_token` (the job ID).

`lab_decisioning_schema_extend_preview`/`_apply` add-only extend the offer-items schema's tenant field group (Schema Registry) so bulk offer creation never fails on a missing custom attribute — apply is gated by `preview_hash` + `confirmed:true` and fails closed as `schema_drifted` if the field group changed since preview.

The Commerce context separates storefront reads from administration. `commerce_graphql_query` remains query-only and `commerce_graphql_schema` reports the live storefront schema. REST administration is a closed allowlist: products (including price, custom attributes, and embedded media payloads), categories, category assignments, and inventory source items. Every change starts with `commerce_admin_change_preview`; apply requires its fresh preflight ID and exact confirmation, makes one non-retried request, and returns a readback. Product, category, assignment, and media removal use the separate audit/delete pair.

The Commerce Optimizer context similarly keeps the Merchandising GraphQL API read-only and routes catalog changes through Adobe's Data Ingestion REST API. Its allowlist covers products, product and category metadata, categories, price books, prices, and product layers using the documented create, update, and delete endpoints. Changes require `commerce_optimizer_ingestion_change_preview` before apply; deletions require a separate audit. Apply sends one non-retried batch and returns Adobe's acceptance response. Optimizer indexing is asynchronous, so the result explicitly remains pending until a catalog-view GraphQL read verifies shopper-visible state.

The Firefly context uses server-side OAuth credentials from Cloud Run Secret Manager; no Firefly credential is sent to Coworker or accepted as a tool argument. Image, Video, Text to Speech, transcription, and dubbing each use a local hash-bound preview followed by exact confirmation and one non-retried submit. Successful submissions are stored by MCP key ID so `lab_firefly_job_get` can refresh job status without accepting a caller-provided URL; storage failures are returned as tracking warnings, while the Adobe status URL remains available. `lab_firefly_publish_preview` accepts 1–5 owned image job IDs, fetches fresh status, downloads images server-to-server from trusted HTTPS storage domains with a 32 MiB cap, stages them privately, and returns a create-only Image Hosting batch preview. Review every destination; `lab_image_publish_batch_apply` then queues independent durable operations and may partially succeed. No Firefly output becomes public during staging or preview, and no submit or publish mutation is automatically retried. Video supports Adobe's documented five-second Video 1 sizes, camera controls, seed, and trusted HTTPS keyframes. Audio/video inputs use trusted pre-signed HTTPS storage URLs. Cancellation remains available only where Adobe returns a generation cancel URL.

The Creativity context reuses those server-side Adobe OAuth credentials but requests a narrow scope profile for each product. Lightroom is intentionally represented through Photoshop API v2 rather than a duplicate legacy adapter. Every processing write has a local SHA-256 preview, exact confirmation, one non-retried submit, and trusted Adobe job polling. Token-only access probes and Express tagged-document reads do not create media. Express Review remains catalogued but unimplemented because a public operation contract has not been verified.

The Measurement Quality context is read-only. It uses fixed Adobe hosts and bounded requests, requests only Assurance session/event scopes for those reads, omits raw Assurance payload values, reuses the existing Reactor client for Tags audits, and caps Adobe Status correlation to a 31-day window. Connected services are not described as tenant-verified until one of these reads succeeds.

The Adobe capabilities context is read-only. `adobe_api_catalog` exposes a reviewed, versioned Console snapshot and explicitly separates connected services from token, tenant, and operation verification. `ajo_suppression_addresses` requests only the read scope, bounds results, and redacts address/domain values. `genstudio_experience_list` returns approved Experience summaries without retrieving signed asset renditions.

Every tool publishes MCP read-only, destructive, idempotent, and open-world annotations. Structured request telemetry records only endpoint, toolset, RPC method, tool name, HTTP status, and duration—never API keys or tool arguments.

Owner-only usage statistics also support **opt-in dispatch telemetry**, disabled
unless `AEP_LAB_MCP_USAGE_ENABLED` is exactly `true`. The central SDK boundary
records dispatch outcomes separately from operational audits; it never stores
arguments, results, credentials or profile identities. Collection, visitor/MCP
notice, Firestore TTL and runtime permissions require separate approval before
activation. See [lab usage statistics](../../docs/LAB_USAGE_STATISTICS.md#phase-3-implemented-locally-collection-disabled-by-default)
for identity attribution, outcome semantics, reporting limits and release gates.

**One-install Coworker v2 setup:** in **Customizations > User > Marketplaces**,
add `adampadobe/AEP-Orchestration-Lab-v2`, ref `main`, empty subdirectory and
name `AEP-Orchestration-Lab-v2`. No GitHub token is needed. Save your personal,
sandbox-scoped Portal MCP key in **App settings > Secrets > Your secrets**
under `aep_lab_mcp_key`; never paste it into chat or a manifest. Install
`aep-lab-v2` and start a new chat. General is `lv2-all`, Decisioning is
`lv2-dps`, and the workflow skill is `aep-lab-profile-mcp-v2`. Prefer focused
integrations for ordinary tasks; use General for advanced onboarding,
infrastructure, full Snowflake workflows and administration. The
[onboarding guide](../../docs/COWORKER_MARKETPLACE_V2.md) includes key creation,
all connection names, safe acceptance checks and optional v1 removal.

**One-click Claude install:** add `https://github.com/adampadobe/AEP-Orchestration-Lab` as a marketplace with no subdirectory and install `aep-lab`. Claude prompts once for a sandbox-scoped Portal MCP key, stores it as sensitive plugin configuration, and uses it for the same eighteen focused connections through the standard `mcpServers` schema. The Claude package is under `tools/claude-marketplace`; it does not alter Coworker's IMS configuration.

**GitHub Copilot CLI install:** load your sandbox-scoped Portal key into the local `AEP_LAB_MCP_KEY` environment variable, then run `copilot plugin marketplace add adampadobe/AEP-Orchestration-Lab` and `copilot plugin install aep-lab@aep-orchestration-lab-copilot`. Start a new CLI session. The Copilot marketplace at `.github/plugin/marketplace.json` uses the separate `tools/copilot-marketplace` package for General plus eighteen focused connections; Claude and Coworker retain their existing manifests and authentication. See the [Copilot setup guide](../copilot-marketplace/README.md) for secret-safe key entry and installation details. This is a CLI plugin, not a VS Code marketplace extension.

### Troubleshooting legacy Coworker v1 IMS HTTP 403

This subsection applies to **v1 IMS passthrough only**. V2 uses a saved personal
key, not forwarded IMS headers; follow the
[v2 troubleshooting table](../../docs/COWORKER_MARKETPLACE_V2.md#troubleshooting)
instead. A generic 403 alone does not identify the failing authentication layer.

Search Cloud Run logs for `ims-auth-rejected`. An `enrollment-rejected` event
means IMS identity validation succeeded, but Lab enrollment failed. The
`enrollmentReason` distinguishes `no-enrollment`, `all-enrollments-revoked`,
`no-sandbox-scope`, `store-unavailable`, and `lookup-failed` (the last two
return 503). Available `enrollmentCounts` report matched, active and revoked
records without exposing their contents. Events include the registered endpoint,
HTTP method, and identity source (`userinfo` or authenticated `profile` fallback).

Enrollment rejections include `principalEmailHash`: the first 12 lowercase hex
characters of SHA-256 over the verified, trimmed, lowercase Adobe email. Operators
can compute this locally for a known colleague to correlate failures across
sessions. This is pseudonymous operational data, not anonymized usage telemetry;
restrict access to logs accordingly. Raw emails, UIDs, token values, enrollment
contents, query strings and tool arguments are not included in these diagnostics.
Forwarded email alone is never used for this hash or to grant access.

POST and DELETE completion events (`aep-lab-mcp-request`) now include requests
rejected before body parsing. Each has a server-generated `requestId`, also
returned as `X-AEP-Lab-Request-Id` and included in IMS rejection diagnostics.
Authenticated IMS completion events carry the same `principalEmailHash` so
operators can follow a colleague's RPC methods and tool names after enrollment
is fixed. HTTP status and duration include authentication time. Rejected
requests have `authSource: "unverified"` and no trusted principal hash in their
completion event; correlate their rejection event by request ID instead.
Missing bearer/org headers have explicit rejection reasons. HTTP 200 does not
prove a tool succeeded: a JSON-RPC or tool error can still use HTTP 200.
This operational logging does not enable the separate Firestore usage collector.

For missing or revoked enrollment, the colleague signs into the
[Lab Portal](https://aep-orchestration-lab.web.app/profile-viewer/home.html)
with the same Adobe account and generates a sandbox-scoped MCP key under
**MCP servers**, then reconnects Coworker. The active record establishes
enrollment; do not paste the plaintext key into Coworker. For `no-sandbox-scope`,
check the Portal enrollment's configured sandbox rather than bypassing the gate.

### Entry point (Phase 3.38)

Configure `aep-lab-entry` as a lightweight companion connection: it describes the available Lab contexts, recommends the smallest useful one, and can pull a domain toolset (`profile`, `audiences`, `ajo-cleanup`, `platform-cleanup`, `decisioning`, `demo-prep`, `pdf`, `weather`, `commerce`, `commerce-optimizer`, `firefly`, `creativity`, `adobe-capabilities`, `measurement-quality`, `figma`) into the same session via `lab_load_toolset`. It deliberately does **not** expose a generic proxy or `call_any_tool` operation, and cannot load capabilities that require a separately configured Adobe-hosted MCP.

**Dynamic discovery requires notification delivery and a client refresh.** POST responses remain JSON; authenticated `GET` requests open the same session's SSE notification stream. Sessions are bound to their initializing principal and endpoint. Earlier server builds returned HTTP 405 for GET, so a successful `lab_load_toolset` changed the server catalog without delivering `notifications/tools/list_changed` to the client. Explicit protocol-level `tools/list` still returned the added tools. This transport failure does not establish that a host ignores delivered notifications.

**Lost sessions are not authentication failures.** Sessions live in the serving
process and can be lost when a revision is replaced, a process restarts, or a
request reaches another instance. Authenticated POSTs carrying an unknown
`Mcp-Session-Id` return HTTP 404, as required by the Streamable HTTP protocol,
so clients can send a new `initialize` request without that header. Requests
missing a required session ID still return HTTP 400. Principal and endpoint
binding checks remain enforced. Reinitialization does not recover the outcome
of an interrupted tool call: never automatically replay generation, deletion,
or other mutations. Inspect the existing operation or records first. If a
host keeps using a stale session after HTTP 404, reconnect its MCP connection;
do not rotate keys or change permissions merely to recover transport state.

**Recovery is a client responsibility, not a server-side retry guarantee.**
The installed `@modelcontextprotocol/sdk` 1.29.x Streamable HTTP client surfaces
POST HTTP 404 as `StreamableHTTPError`; it does not clear its session ID or
automatically initialize again. SSE reconnect/backoff is not a new MCP
handshake. Close the old client/transport, create a new pair on the same
endpoint with the same authorized credentials, initialize, and verify
`lab_mcp_access_info`. Refresh `tools/list`; on `/mcp/entry`, explicitly load
the previously needed categories again and refresh the list. Do not retry
the failed mutation as part of this recovery, even when the handshake succeeds.
If a request timed out or its response was lost, its outcome may be unknown:
inspect job status/readback before deciding whether another operation is safe.

The registry, loaded categories, and live notification streams are process-local.
Session affinity can reduce cross-instance misses but cannot survive process
replacement and is not a correctness guarantee. A multi-instance/shared-session
architecture or client retry policy requires separate review; returning 404
does not make the deployment stateless. No deployment/scaling change is implied.

**Preflight refresh discovery:** `lab_preflight_profile_generate` advertises
optional boolean `refresh` on `/mcp`, `/mcp/profile`, and entry sessions after
`lab_load_toolset category profile`. For `target:"aep"`, omitted/true bypasses
cached infrastructure status; false explicitly permits the cache. It never
creates a profile or reserves an email. If a host's native/deferred descriptor
omits `refresh`, compare a fresh protocol `tools/list` and the access-info build,
then reconnect/reload the host catalog. A cached host descriptor is not evidence
that the server rejected the property; do not mutate preferences or generate a
profile to refresh discovery.

Run `npm --prefix tools/aep-lab-profile-mcp run test:transport` for offline HTTP
discovery and real-SDK restart/routing regressions. Tests use loopback processes,
disable Firestore/telemetry, redirect Lab API origins to a rejecting local
fixture, and check that recovery never sends a backend request. They verify
explicit recovery, not automatic recovery in Copilot or `mcp-remote`.

For clients that do not refresh their callable catalog, **directly connect the focused endpoint(s) for the domains you actually use**, or `/mcp` for the full catalog. This also avoids the dynamic-discovery dependency in Copilot. Reconnect after changing an endpoint or installing an updated plugin; a host's deferred-tool search is not necessarily a fresh protocol-level `tools/list`.

| Entry-point tool / resource | Purpose |
|---|---|
| `lab_mcp_contexts` | Copy-ready context names, URLs, capabilities, access method, and safety posture |
| `lab_mcp_recommend_context` | Deterministic goal-to-context recommendation with a suggested handoff prompt |
| `lab_mcp_workflow` | Read-only multi-context plans such as customer demo preparation or governed cleanup |
| `lab_load_toolset` | Registers another toolset (`profile`, `audiences`, `ajo-cleanup`, `platform-cleanup`, `decisioning`, `demo-prep`, `pdf`, `weather`, `commerce`, `commerce-optimizer`, `firefly`, `creativity`, `adobe-capabilities`, `measurement-quality`, `figma`) into the *current* session via `McpServer.registerTool` + `sendToolListChanged` — no reconnect needed on clients that refresh tools. Guide-endpoint only; the full `/mcp` catalog already has everything, and the other focused endpoints stay intentionally scoped. |
| `lab://mcp/contexts` | Static capability directory resource |
| `lab://mcp/workflows/{workflow}` | Static workflow plan resource |

## Framework tools & resources (v3.6)

**Dual-stream generate (v3.6):** `lab_generate_profile` / `lab_generate_profiles_batch` with `industry` ≠ `generic` POST twice — generic-owned paths to `industry=generic`, then industry-owned paths to the target industry with `appendIfExisting:true` (same email/ECID). Response includes `dual_stream`, `generate_plan`, `generate_step_results`.

Before sending the industry overlay, the MCP polls the direct read-only Profile
Function for up to 90 seconds **after the Generic response**. Email readback must
match the allocated email and tenant ECID, all Generic fields (including
tenant-relative paths), and the configured Generic dataset in Profile provenance.
ECID lookup and identity-map linkage are reported separately as
`generate_step_results[].persistence.ecidLookupReady`; delayed ECID indexing does
not block the overlay and is not reported as verified. HTTP 200 from the inlet
still means accepted, not persisted.

Generation reads the saved connection's fully resolved schema before streaming;
it never changes schemas or dataflows. Known undeclared language/consent aliases
map to declared canonical leaves: `preferredLanguage`,
`consents.marketing.any.val`, `consents.marketing.push.val`, and
`consents.marketing.whatsApp.val`. Legacy channel values map explicitly
(`in`/`out`/`not_provided` to `y`/`n`/`u`); no new opt-in is inferred.
Already-declared legacy paths stay unchanged. Unsupported generated compatibility
mirrors are omitted, but unsupported, conflicting, or invalid **requested**
attributes fail with HTTP 422 `GENERATION_ATTRIBUTES_UNSUPPORTED` before any
stream. An unavailable/unresolved schema fails with HTTP 503
`GENERATION_SCHEMA_UNAVAILABLE`; a saved schema ID is required even for bare
streaming connections.

The Function returns `persistenceAttributes` with exact schema-backed paths and
values plus `schemaAlignment` mapping/omission diagnostics. The Email gate uses
these expectations, retaining identity, value and dataset-provenance checks; it
does not wait for undeclared aliases. Older Functions without this metadata retain
the previous request-attribute gate. MCP personas/defaults now emit only root
`preferredLanguage`; explicit legacy inputs still go through schema validation.
These checks do not replace AEP ingestion or Profile persistence verification.

All MCP profile lookups use `AEP_LAB_FUNCTIONS_ORIGIN` directly, avoiding Firebase
Hosting's ten-minute negative caching of initial 404s. The Profile Function also
sets `Cache-Control: private, no-store, max-age=0` on every response for Portal
clients. Existing cached Hosting 404s can outlive a Function release; direct MCP
reads do not depend on their expiry.

If the email gate times out or the overlay fails, the result remains partial and
must not be retried as generation. The requested Snowflake dual-load is attempted
once independently for the accepted base's allocated identity and original
persona, and the recent list records `generationStatus: "overlay_pending"` with
an explicit pending label. Rejected base submissions trigger neither follow-up.
Single-profile, batch, and playbook results keep follow-up failures explicit.

The signed append token still expires after 120 seconds; the 90-second gate
leaves headroom for immediate overlay submission. There is **no automatic
continuation queue**. Longer waits or delayed recovery require a separately
reviewed durable continuation mechanism, not reuse of an expired token or
regeneration. Existing profiles are not repaired by these code changes.

On the General integration, call **`lab_get_execution_framework`** before advanced work. Focused integrations do not expose this tool; the bundled skill carries the essential rules when working in those contexts.

| Tool / URI | Purpose |
|------------|---------|
| `lab_get_execution_framework` | **criticalRules** array + workflows, conventions, dataflow pattern, segment catalog |
| `lab_get_industry_playbook` | Per-industry persona paths, testProfile/language, dataflow manifest, failure_modes |
| `lab_preflight_profile_generate` | Dry-run: config ready + payload preview (no AEP stream) |
| `lab://framework/overview` | Markdown overview |
| `lab://framework/conventions` | Email, `+447425627462`, testProfile, preferredLanguage, stitching |
| `lab://framework/industries/{industry}` | JSON industry playbook |
| `lab://framework/overview.json` | Same as execution framework tool (JSON) |

Implementation: `src/framework/labFramework.mjs` (canonical MCP copy; UI sources in `web/profile-viewer/profile-generation-*.js`, `functions/industryAttributeMap.js`).

### Recent synthetic activity and Profile expiry

For a fresh synthetic delivery test, use `event_time_mode:"recent"` on
`lab_generate_profile` / `lab_generate_profiles_batch` with `target:"snowflake"`,
an explicitly selected industry, or on `lab_snowflake_enrich_profiles` for
approved existing identities. `lab_snowflake_generate_base_profiles` also
accepts it with an explicit industry. The API accepts `eventTimeMode` or
`event_time_mode` (conflicting aliases fail). Historical mode remains the
default for manual generation and travel scheduled runs. Future non-travel
scheduled runs explicitly select recent mode; no existing events, retention or
flows are changed or replayed.

Recent mode generates new activity in the past six UTC hours, not six months of
salary or billing merely stamped as today. It preserves transaction/application
ordering, order-relative returns and sports scan times; travel booking dates
match the REL reservation. Operational dates such as account opening and future
travel remain separate. Non-travel recent generations have separate,
deterministic IDs and skip completed tables rather than append another copy.
This does not authorize automatic retries; travel enrichment can be partial
and must be inspected after any uncertain outcome.

Travel enrichment requires the reviewed runner's signed capability preflight;
an old runner blocks recent mode before an enrichment request is sent. Deploy
the affected Functions, travel runner and MCP through the normal release gates,
then refresh client tool schemas. MCP checks the deployed industry catalog for
recent support before requesting any recent Snowflake generation/enrichment.
On `target:"aep"`, this option requires non-travel
`dual_load_snowflake:true` plus `snowflake_enrichment:true`; it does not change
the AEP profile persona itself.

Event-send tools already default omitted `timestamp` to current UTC. The
six-hour window is **not** a discovered or guaranteed Profile TTL. Confirm
actual source-specific XDM and Profile arrival by exact event ID, UTC time,
Email/ECID/CRMID and mapped values; verify required REL projections separately.
Readiness, empty source runs, accepted sends and existing unrelated rows are
not proof. On `timestampExpired`, inspect the exact Profile batch and effective
dataset-level expiration policy; never rewrite/replay old records or change
retention to hide rejection.

## Tools

| Tool | Lab API | Notes |
|------|---------|--------|
| `lab_mcp_contexts` | *(static)* | Canonical Lab and Adobe MCP capability directory |
| `lab_mcp_recommend_context` | *(static)* | Recommends the smallest useful configured MCP context for a goal |
| `lab_mcp_workflow` | *(static)* | Cross-context handoff plan; never invokes another MCP |
| `lab_load_toolset` | *(local, no Lab API call)* | Registers another named toolset into the current session (entry endpoint only) |
| `lab_firefly_capabilities` | *(server-side Firefly config)* | Readiness and guardrails for image, video, speech, transcription, and dubbing; no credentials returned |
| `lab_firefly_generate_preview` | *(local, no Firefly call)* | Validates and SHA-256 binds one prompt and aspect ratio; returns exact confirmation |
| `lab_firefly_generate_apply` | `POST /v4/images/generate-async` | One confirmed, billable, non-idempotent Image 5 submit; never automatically retried |
| `lab_firefly_generate_video_preview` | *(local, no Firefly call)* | Validates and SHA-256 binds one five-second Video 1 request; returns exact confirmation |
| `lab_firefly_generate_video_apply` | `POST /v3/videos/generate` | One confirmed, billable, non-idempotent Video 1 submit; never automatically retried |
| `lab_firefly_audio_voice_list` | `GET /v1/voices` | Bounded stock voice catalog; no generation |
| `lab_firefly_audio_speech_preview` | *(local, no Firefly call)* | Validates and SHA-256 binds a script, voice, locale, and WAV output request |
| `lab_firefly_audio_speech_apply` | `POST /v1/generate-speech` | One exactly confirmed Text to Speech submit |
| `lab_firefly_audio_transcribe_preview` | *(local, no Firefly call)* | Validates and binds transcription, translation, and optional SRT captions |
| `lab_firefly_audio_transcribe_apply` | `POST /v1/transcribe` | One exactly confirmed transcription submit |
| `lab_firefly_audio_dub_preview` | *(local, no Firefly call)* | Validates and binds dubbing with optional video lip sync |
| `lab_firefly_audio_dub_apply` | `POST /v1/dub` | One exactly confirmed dubbing submit |
| `lab_firefly_job_status` | Adobe-provided status URL | Current job state and generated output asset URLs |
| `lab_firefly_job_get` | MCP-owned Firestore job mapping + Adobe status URL | Fresh status lookup by job ID, scoped to the submitting MCP key ID |
| `lab_firefly_publish_preview` | Firefly output URL + Image Hosting private staging/batch preview | Downloads and privately stages 1–5 successful image outputs; no public publication until separate batch apply |
| `lab_firefly_job_cancel` | Adobe-provided cancel URL | Exact-confirmation cancellation of one Firefly job |
| `lab_creativity_capabilities` | *(local)* | Implemented creative APIs, ownership boundaries, and server readiness |
| `lab_creativity_access_probe` | Adobe IMS | Token issuance for one narrow product profile; no creative job and no claim of operation access |
| `lab_creativity_photoshop_edit_preview/apply` | `POST /v2/edit` | Combined Photoshop v2 auto tone, auto straighten, light, and colour edits; preview-first |
| `lab_creativity_indesign_merge_preview/apply` | `POST /v3/merge-data` | CSV + INDD template to a PDF rendition; preview-first |
| `lab_creativity_substance_render_preview/apply` | `POST /v1/scenes/render-basic` | Basic 3D model rendering; preview-first |
| `lab_creativity_express_documents` | `GET /beta/tagged-documents` | Bounded owned template discovery with transient thumbnail URLs removed |
| `lab_creativity_express_document_get` | `GET /beta/tagged-documents/{id}` | Inspect tag names/types before mapping a variation |
| `lab_creativity_express_variation_preview/apply` | `POST /beta/create-variation` | Tagged text/image/video replacement with image, PDF, video, or document output |
| `lab_creativity_illustrator_trace_preview/apply` | `POST /v1/trace-image` | PNG/JPEG raster to SVG Image Trace; preview-first |
| `lab_creativity_job_status` | Adobe-provided status URL | Poll a fixed, allowlisted Photoshop, InDesign, Substance, Express, or Illustrator host |
| `assurance_session_list` | Assurance GraphQL | Bounded session IDs and names using a narrow read profile |
| `assurance_event_inspect` | Assurance GraphQL | Event metadata and top-level payload keys only; raw values omitted |
| `launch_property_audit` | Reactor API | Visible properties with bounded extension and rule summaries |
| `launch_environment_list` | Reactor API | Environments for one exact Tags property |
| `status_incident_correlate` | Adobe Status API | Incidents for a maximum 31-day window with optional local filtering |
| `lab_get_execution_framework` | *(static)* | Lab execution framework JSON — **criticalRules** at top |
| `lab_get_industry_playbook` | *(static)* | Per-industry playbook; omit industry for all |
| `lab_preflight_profile_generate` | status-all + connection APIs | Dry-run generate: config ready + payload preview |
| `lab_confirm_profile_generation` | Firestore or generation-prefs API | Ask colleague format questions; `confirmed:true` persists base email + mobile |
| `lab_get_generation_prefs` | Firestore or `GET /api/lab/generation-prefs` | Shared Portal/MCP base email, counter N, next scaled email |
| `lab_set_generation_prefs` | Firestore or `PUT /api/lab/generation-prefs` | Update base email, mobile, test-profile default, or counter |
| `lab_confirm_generation_plan` | Firestore or generation-prefs API | Read-only preview before generate |
| `lab_list_industries` | *(static)* | Canonical keys + alias notes |
| `lab_list_sandboxes` | `GET /api/sandboxes` | Active sandboxes list |
| `lab_mcp_access_info` | *(read-only)* | keyId, allowed sandboxes, principal label — no secrets |
| `lab_mcp_first_run_setup` | `POST /api/lab/mcp-first-run-setup` + readiness | **General only** — workspace profile, RTDB ldapSlug, infra/event checklist |
| `lab_demo_config_inspect` | `GET /api/lab/demo-config` | Read-only structure and current values for the MCP key owner's RTDB workspace; protected values redacted |
| `lab_demo_config_preview` | `POST /api/lab/demo-config` (`action=preview`) | Before/after diff for allowlisted manual changes or evidence-backed mappings from a completed brand scrape |
| `lab_demo_config_apply` | `POST /api/lab/demo-config` (`action=apply`) | Confirmed, conflict-checked, idempotent atomic RTDB update with readback and revision |
| `lab_demo_config_restore` | `POST /api/lab/demo-config` (`action=restore-preview/apply`) | Preview-first rollback of a prior revision |
| `lab_demo_assets_inspect` | `POST /api/lab/demo-assets` (`customer-inspect`) + legacy GET | `customerLibrary`: full customer/shared inventory, branding, paginated complete revisions, drift and operation state; legacy slots also returned |
| `lab_image_library_list` | Same API (`image-library-list`) | Owned published files/CDN paths and folders, including empty folders; recursive paginated subtree |
| `lab_image_backup_create` | Same API (`image-backup-create`) | Confirmed named full-workspace UI snapshot, queued once with a durable request-bound idempotency key |
| `lab_image_backup_list` | Same API (`image-backup-list`) | Same historical private snapshots as UI, newest-first pagination; names need not be unique |
| `lab_image_backup_status` | Same API (`image-backup-status`) | Original job by backup ID or request key, worker progress/warnings and measured ETA |
| `lab_image_backup_browse` | Same API (`image-backup-browse`) | Completed saved folder tree, folder/file pagination and optional private short-lived previews |
| `lab_image_backup_restore` | Same API (`image-backup-restore`) | Preview then confirm exact whole-workspace replacement; saves verified recovery first |
| `lab_image_folder_create` | Same API (`image-folder-create`) | Preview and exactly confirm a lowercase path; creates a public empty-folder marker only |
| `lab_image_upload` | Same API (`image-upload`) | Privately stage UI-mode attachments and ZIPs, with optional PNG processing |
| `lab_image_publish` | Same API (`image-publish`) | Preview and confirm create-only publication |
| `lab_image_publish_batch_preview/apply` | Same API (`image-publish-batch-preview/apply`) | Preview 1–20 create-only publications; confirmed apply queues independent durable operations and can be partial |
| `lab_image_replace` | Same API (`image-replace`) | Preview and confirm replacement at the existing CDN path |
| `lab_image_rename` | Same API (`image-rename`) | Preview and confirm physical rename; CDN path changes |
| `lab_image_operation_status` | Same API (`image-operation-status`) | Inspect durable original operation and recovery backup; never replays writes |
| `lab_brand_scrape_classify_images` | `POST brandScraperClassify` | Auto-classify up to 20 scrape images with Gemini vision; skip when usable saved categories already exist unless forced |
| `lab_demo_assets_preview_from_scrape` | `POST /api/lab/demo-assets` (`action=preview`) | Transform a completed scrape into preview-only fixed logo/hero/mobile PNG slots |

| `lab_demo_assets_apply` | `POST /api/lab/demo-assets` (`action=apply`) | Confirmed activation with current-customer backup, conflict detection, verification, idempotency, and rollback |
| `lab_demo_assets_restore` | `POST /api/lab/demo-assets` (`action=restore-preview/apply`) | Preview-first restoration of a named customer revision to the same stable CDN paths |
| `lab_demo_customer_switch` | `POST /api/lab/demo-assets` (`customer-switch-preview/customer-apply`) | Complete customer restore or switch from saved revision, staged files or scrape; one combined preflight, outgoing backup, verification and recovery |
| `lab_demo_customer_save` | Same API (`customer-save-preview/customer-apply`) | Preview and save a named complete cloud snapshot without changing live assets or RTDB |
| `lab_demo_customer_upload` | Same API (`customer-stage`) | Validate and privately stage attachment bytes, returning stage ID and signed preview; no active write |
| `lab_demo_customer_operation` | Same API (`customer-status/customer-recover`) | Query durable status after timeouts; explicit, delayed recovery restores outgoing files/config |
| `lab_profile_infra_status` | `GET /api/profile-infra/status-all` | All industries; optional `industry` filter |
| `lab_generate_profile` | `POST /api/profile/generate` | Stream test profile; **use_stored_prefs** reserves the shared counter; **dual_load_snowflake** preserves supported shared persona values in its CRM row; non-travel **snowflake_enrichment** optionally adds industry events |
| `lab_snowflake_config` | `GET /api/snowflake/config` | Redacted Snowflake connection readiness — **user MCP key required** |
| `lab_snowflake_test_connection` | `POST /api/snowflake/connection-test` | `SELECT CURRENT_VERSION()`; NETWORK POLICY hints (static IP 34.58.81.28) |
| `lab_snowflake_generate_base_profiles` | `POST /api/snowflake/generate-base-profiles` | Snowflake-only batch INSERT; default **use_generation_prefs:true** (shared Firestore `<local>+DDMMYYYY-N@domain` counter) |
| `lab_snowflake_create_profile` | `POST /api/snowflake/insert-profile-from-aep` | Single independent industry CRM row (dual-load repair) |
| `lab_snowflake_get_profile_by_email` | `POST /api/snowflake/agentic/query-profiles` | **Full industry row by email**; optional `industry` defaults to travel |
| `lab_snowflake_query_profiles` | `POST /api/snowflake/agentic/query-profiles` | Industry-aware full-row readback by email/ecid or list filters |
| `lab_snowflake_enrich_profiles` | `POST /api/snowflake/agentic/enrich-profiles` | Populate selected industry event/enrichment tables for existing CRM profiles |
| `lab_snowflake_get_profile_bundle` | `POST /api/snowflake/agentic/profile-bundle` | Non-travel profile plus bounded pages from all five activity tables, or one registered `table_key`; `event_offset` continues readback, with per-table `count`, `totalCount`, `hasMore`, `nextOffset` |
| `lab_snowflake_provision` | `POST /api/snowflake/provision` | Governed recipes, including `{fsi,retail,telecom,media,sports}.all.v1` (six tables each) |
| `lab_live_activity_list_templates` | `GET /api/ajo/live-activity/templates` | Built-in + principal/sandbox customer templates |
| `lab_live_activity_get_template` | `GET /api/ajo/live-activity/templates` | Full template and required-variable definitions |
| `lab_live_activity_profile_context` | `GET /api/profile/table` + `/api/profile/consent` | Resolve profile ECID and suggest `live_activity_id` from `liveActivityPushNotificationDetails.0.token` |
| `lab_live_activity_get_execution_state` | `GET /api/ajo/live-activity/execution-state` | Read Campaign / Live Activity IDs shared with the Portal UI for this user + sandbox |
| `lab_live_activity_save_execution_state` | `POST /api/ajo/live-activity/execution-state` | Persist colleague-supplied IDs into the same per-user, per-sandbox Portal state |
| `lab_live_activity_preflight` | `POST /api/ajo/live-activity/preflight` | Required dry-run; missing fields or redacted preview + short-lived preflight ID |
| `lab_live_activity_send` | `POST /api/ajo/live-activity` | Confirmed, hash-bound, idempotent AJO unitary execution |
| `lab_live_activity_upsert_template` | `POST /api/ajo/live-activity/templates` | Create/version principal + sandbox customer template; mirrors Portal |
| `lab_live_activity_delete_template` | `DELETE /api/ajo/live-activity/templates` | Confirmed custom-template deletion |
| `lab_live_activity_list_runs` | `GET /api/ajo/live-activity/runs` | Recent principal/sandbox execution audit |
| `lab_audience_list` | `GET /api/audience-management` | Read-only Segmentation audience inventory/search; user MCP key or validated IMS enrollment + exact sandbox scope required |
| `lab_audience_audit` | `GET /api/audience-management?audience_id=…` | Required exact-ID pre-delete review: current name, origin, lifecycle, dates, dependencies/dependents and limitations |
| `lab_audience_delete` | `DELETE /api/audience-management` | Irreversible single-audience delete only after explicit confirmation; re-reads and exact-matches ID + name |
| `lab_ajo_journey_list` | `GET /api/ajo-cleanup?asset_type=journey` | Read-only journey inventory/search with exact sandbox scope |
| `lab_ajo_journey_audit` | `GET /api/ajo-cleanup?asset_type=journey&asset_id=…` | Exact-ID lifecycle and metadata review; returns confirmation fields and blockers |
| `lab_ajo_journey_delete` | `DELETE /api/ajo-cleanup` | One Draft or Finished journey only; exact ID/name/status confirmation and immediate re-read |
| `lab_ajo_campaign_list` | `GET /api/ajo-cleanup?asset_type=campaign` | Read-only campaign inventory/search with exact sandbox scope |
| `lab_ajo_campaign_audit` | `GET /api/ajo-cleanup?asset_type=campaign&asset_id=…` | Exact-ID lifecycle, audience/message, and metadata review |
| `lab_ajo_campaign_delete` | `DELETE /api/ajo-cleanup` | One Draft campaign only; exact ID/name/status confirmation and immediate re-read |
| `lab_platform_asset_list` | `GET /api/platform-cleanup` | Metadata-only dataset or tenant schema inventory; optional name filter |
| `lab_platform_asset_audit` | `GET /api/platform-cleanup?resource_type=…&resource_id=…` | Exact-ID dependency review and expiring single-use confirmation receipt |
| `lab_platform_asset_delete` | `DELETE /api/platform-cleanup` | One confirmed dataset or tenant schema; re-audit, dependency guards, verified absence |
| `lab_platform_cleanup_inventory` | `POST /api/platform-cleanup` (`operation: inventory`) | Exact-ID metadata inventory for flow/dataset/schema/descriptor/connection targets; reports unsupported coverage |
| `lab_platform_cleanup_plan` | `POST /api/platform-cleanup` (`operation: plan`) | Immutable principal/org/sandbox/state/policy-bound plan, max 100 exact IDs, 15-minute expiry |
| `lab_platform_cleanup_apply` | `POST /api/platform-cleanup` (`operation: apply`) | One-shot plan claim, exact-scope serial DELETE, durable status and bounded asynchronous flow readback |
| `lab_platform_cleanup_verify` | `POST /api/platform-cleanup` (`operation: verify`) | Readback and durable status; never replays mutations |
| `lab_lookup_profile` | `GET /api/profile/table` | UPS profile table (raw lab response) |
| `lab_get_profile` | `GET /api/profile/table` + attribute ownership | Coworker-friendly summary + writability hints |
| `lab_update_profile` | `POST /api/profile/update?industry=` | **Full-snapshot stitch** |
| `lab_profile_activity` | events + consent APIs | Narration string; optional audiences |
| `lab_list_event_targets` | `GET /api/events/generator-targets` | Static + Firestore Edge presets for Event tool |
| `lab_setup_event_infra` | `POST /api/events/infra/step` (`setupEventInfra`) | ExperienceEvent schema + field groups + dataset (Event tool step 1) |
| `lab_get_event_config` | `GET /api/events/config` | Read saved datastream/schema/dataset Firestore config |
| `lab_save_event_datastream` | Firestore `eventEdgeConfig` (Admin) | Save Edge datastream ID after Coworker **dx-api** or Data Collection setup |
| `lab_preflight_profile_event` | *(dry-run)* | Resolve identityMap + target; preview governed `industry` + `industry_fields` payloads |
| `lab_send_profile_event` | `POST /api/events/generator` | Minimal by default; optional `industry` + flat `industry_fields` builds validated `public.{industry}.*` full XDM |
| `lab_send_profile_events_batch` | `POST /api/events/generator` × N (sequential) | One generator POST per event; `events[]` supports optional `industry` + `industry_fields` per step |
| `lab_send_retail_journey_events` | `POST /api/events/generator` (×4) | Portal-aligned retail commerce journey pack; preflight + staggered timestamps |
| `lab_send_edge_event` | `POST /api/events/edge` | Advanced: direct datastream_id + optional raw_payload |
| `lab_generate_profiles_batch` | *(async job)* | 1–100 profiles; `segment_hint`, `delay_ms` |
| `lab_batch_job_status` | *(job store)* | Poll `profile_batch`, `onboard_all`, or `playbook_generate_and_validate` jobs |
| `lab_run_playbook` | *(async job)* | `generate_and_validate`: generate 1–20 profiles, then read each back (AEP, optionally Snowflake) — one consolidated report |
| `lab_provision_profile_infra_step` | infra step API | Provisioning wizard step |
| `lab_enable_profile` | enable-profile API | Enable profile on infra |
| `lab_sandbox_profile_config` | status-all + connection APIs | `ready`, `missing_steps`, `next_action` |
| `lab_onboard_sandbox` | *(orchestrates provisioning)* | `plan`, `execute`, or `execute_all` (async) |
| `lab_brand_scrape` | `POST …/brandScraperAnalyze` (direct CF) + poll `GET …/scrapes/{id}` | Crawl brand URL; optional `upload` + `upload_only` / `use_as_fallback`; dedupes complete + in-flight scrapes per URL |
| `lab_brand_scrape_brief` | *(local markdown generator)* | Offline fallback brief + LLM task prompt when crawl fails (403/bot protection) |
| `lab_brand_scrape_upload` | `POST …/brandScraperAnalyze` with uploaded HTML/ZIP | Upload-only analyse — same Portal HTML upload path; max 30 MB / ~40 files |
| `lab_poll_brand_scrape` | `GET …/scrapes/{id}` (poll loop) | Human-readable progress until complete/failed/timeout — use instead of parallel `lab_brand_scrape` retries |
| `lab_resolve_brand_scrape` | `GET /api/brand-scraper/scrapes` | Find reusable or in-flight scrape for URL; returns scrape_id or need_new_scrape |
| `lab_cancel_brand_scrape` | `POST …/scrapes/{id}/cancel` | Cancel stuck Running scrape (Portal parity) |
| `lab_list_brand_scrapes` | `GET /api/brand-scraper/scrapes` | History list for sandbox |
| `lab_get_brand_scrape` | `GET /api/brand-scraper/scrapes/{id}` | Full record + Coworker summary (colours, fonts, personas, demo website URL when present) |
| `lab_build_demo_website` | `POST …/brandScraperAnalyze` (`mode: demo_build`, direct CF) | Regenerate Profile Viewer site clone from existing scrape — no new crawl |
| `lab_generate_profile_from_brand_scrape` | `GET` scrape + `POST /api/profile/generate` + `POST /api/lab/generation-prefs/next-email` | Map scrape persona → golden UPS profile; **default** reserves scaled email + static mobile from Firestore generation prefs (Portal parity) |
| `lab_generate_profiles_from_brand_scrape` | same (all personas) | Batch alias — one profile per scrape persona; each reserves next prefs email |
| `lab_prepare_demo_from_brand_scrape` | RTDB preview + profiles + optional events + optional CJv2 | Orchestrated demo prep; `steps.demo_config_preview` is preview-only and requires separate confirmed apply |
| `lab_create_journey_from_brand_scrape` | `GET` import/profile + `POST` clientJourneyV2Generate | Client Journey v2 HTML asset (not AJO platform journey) |

**Industry aliases:** `telecommunications` / `telco` → `telecom`; `public` → `generic`.

### Shared profile-generation preferences (Profile Viewer ↔ MCP)

Profile Viewer and MCP profile-generation tools use the same Firestore
`labProfileGenerationPrefs` document per Firebase UID and AEP sandbox. The document stores
`baseEmail`, `mobilePhone`, the daily `counterN`/`counterDate`, and `testProfile`.

- **Profile Viewer:** Firebase bearer authentication supplies the UID. Signed-in edits are
  persisted to Firestore and the UI pulls newer values when the sandbox loads or the page
  regains focus/visibility.
- **User-generated MCP key:** `mcpApiKeys/{keyId}.principalUid` identifies the same Firebase
  user.
- **Coworker IMS:** the validated Adobe identity is matched to an active Portal enrollment;
  that enrollment's `principalUid` identifies the same Firebase user. Coworker never needs
  the plaintext Portal key.
- **Verified-principal MCP requests:** the server carries the UID only in request-local
  context and reads/writes Firestore directly. Caller-provided UID headers are not trusted.
- **Shared operational key:** clients without a user principal retain the generation-prefs
  HTTP API path for backward compatibility.

Email reservation is transactional across the UI and MCP. Omitting `email` on a generation
tool reserves the next `<local>+DDMMYYYY-N@<domain>` value and advances the shared daily
counter exactly once. Authenticated UI reservation failures stop generation rather than
falling back to a browser counter; unauthenticated local-only sessions retain the device
fallback. Changes made with `lab_set_generation_prefs` therefore appear in Profile Viewer,
and UI edits are returned by `lab_get_generation_prefs` and used by subsequent MCP
generations.

### Owner cross-sandbox Adobe reads

The Lab owner's enabled Firebase user may use their own user-generated MCP key to
read another sandbox only through Tags property audits and environment lists,
Loyalty reads, and audience, journey, and campaign list/audit tools. Both the MCP
and the dedicated Firebase proxies verify the owner UID against Firebase Auth.
Shared keys, IMS sessions, disabled users, other users, mutations and all other
tools retain their existing sandbox restrictions. This does not grant access to
other users' saved Lab settings or Snowflake connections. Adobe integration
permissions still apply. The MCP and proxy runtime identities must be able to
look up the owner in Firebase Auth; a lookup failure denies access. Verify those
permissions before release; any IAM change and production deployment require
separate approval and the repository's normal release gates.
Tags properties are read at the Adobe organization level, not filtered by AEP
sandbox; specifying a sandbox controls Lab authorization, not the Tags result.

### Governed audience cleanup (Phase 3.32)

Audience deletion uses a dedicated allowlisted proxy, never the generic `/api/aep` route. It requires a user-generated MCP key or independently validated Adobe IMS Portal enrollment scoped to the requested sandbox.

1. `lab_audience_list sandbox apalmer name "demo"` — inspect IDs, origin, lifecycle and timestamps. This is read-only.
2. `lab_audience_audit sandbox apalmer audience_id {exact id}` — review dependencies/dependents, source-system warning, and the limits of what the audience record can prove. Destination, Account Audience and AJO usage may still cause Adobe to reject deletion.
3. Show the exact sandbox, `audience_id`, and `expected_name` returned by audit. Obtain explicit colleague confirmation for that one audience.
4. `lab_audience_delete sandbox apalmer audience_id {id} expected_name {exact name} confirmed true` — the server re-fetches immediately and fails closed if the ID/name changed. No batch delete tool exists.

Adobe documents successful `DELETE /data/core/ups/audiences/{id}` as HTTP 204. The MCP records list, audit and delete calls in `mcpProfileAuditLog`; deletes include the selected audience ID and result.

### Governed AJO journey and campaign cleanup (Phase 3.36)

Use `/mcp/ajo-cleanup` for a compact seven-tool context, or use the same six cleanup tools through the complete `/mcp` endpoint. The user-generated MCP key or independently validated Adobe IMS Portal enrollment must cover the requested sandbox for deletion; owner reads have the limited exception above.

1. Run `lab_ajo_journey_list` or `lab_ajo_campaign_list` and select one exact ID.
2. Run the matching audit tool. It returns current name, status, timestamps, blockers, and exact confirmation values.
3. Show the exact sandbox, ID, name, and status. Obtain explicit confirmation for that one asset.
4. Run the matching delete tool with the returned `expected_name`, `expected_status`, and `confirmed true`.
5. The Firebase proxy re-fetches immediately, blocks identity/lifecycle changes, and permits only Draft or Finished journeys and Draft campaigns. There is no batch delete tool.

Adobe's current public Journey and Campaign references document retrieval but not deletion. These delete calls use the allowlisted AJO authoring operations used by product lifecycle management; availability still depends on the integration's Journey/Campaign permissions and Adobe may reject unsupported dependencies.

### Governed Orchestrated Campaign dataset enablement

Use the read-only `/mcp/ajo-oc-datasets` context for dataset status, Adobe eligibility validation, and status checks for owned Adobe jobs. Preview and apply are intentionally available only on the complete `/mcp` (`lab-all`) endpoint. The principal must be enrolled and allowlisted for the requested sandbox.

1. Run `lab_ajo_oc_dataset_status` and `lab_ajo_oc_dataset_validate` for the exact `rel_` dataset IDs. Adobe's validation checks the model-based schema, record behavior, primary/version descriptors, CDC ingestion, and absence of Profile/System enablement or an existing/in-progress extension. Stop on Adobe HTTP 401/403; do not infer access from scopes.
2. Run `lab_ajo_oc_dataset_preview` with exact IDs or the `rel_` prefix. Review every selected and eligible dataset, data-ingested warnings, the single-use 15-minute `preflight_id`, and exact `confirmation_phrase`. Preview never calls Adobe's enablement endpoint.
3. Show the exact sandbox, planned IDs/names, warnings, and phrase. Only after explicit confirmation for that precise scope, call `lab_ajo_oc_dataset_apply` with the unchanged `planned_dataset_ids`, `preflight_id`, phrase, and `confirmed:true`.
4. The Firebase backend consumes the principal/org/sandbox-bound ticket once, re-reads Catalog metadata and reruns validation before each item, then POSTs one dataset ID per request serially. It records each returned Adobe job ID and stops on the first failure or uncertain submission. Adobe writes and the MCP forwarding call are not automatically retried.
5. Poll `lab_ajo_oc_dataset_job_status` by the returned `batch_job_id` or owned Adobe `job_ids`. If submission is uncertain, reconcile status; never re-submit the dataset automatically.

The endpoint contract follows Adobe's [Orchestrated Campaign dataset extension API](https://developer.adobe.com/journey-optimizer-apis/references/orchestrated-campaign-dataset). This workflow enables only the dataset extension. It does not create dataflows, load data, create campaigns, or prove downstream use is ready.

### Governed dataset and tenant schema cleanup

Use the complete `/mcp` endpoint (`lab-all` in Coworker). Entry clients that support tool-list refresh can instead call `lab_load_toolset category platform-cleanup`. There is no new focused endpoint. Reconnect or start a new chat after an endpoint change or a release that adds tools; do not assume an existing host session refreshes its callable catalog dynamically.

1. Run `lab_platform_asset_list sandbox {sandbox} resource_type dataset|schema name {optional substring}`. Only metadata is returned, never customer records.
2. Run `lab_platform_asset_audit` with the exact `resource_type` and `resource_id` (Catalog dataset ID or full tenant schema `$id`). Inspect blockers, dependencies, owned descriptors, warnings, and confirmation values.
3. Independently clear AJO campaign, audience, query, destination and external usage; these cannot be proven unused by this audit. Show the exact org, sandbox, ID and name and obtain explicit confirmation. Schema cleanup includes the explicitly audited owned descriptors.
4. Run `lab_platform_asset_delete` with that exact scope, `expected_name`, `audit_id`, `confirmed true`, and `usage_cleared true`. The principal/org/sandbox/resource-bound receipt expires after 15 minutes and is consumed transactionally once, before a fresh audit. Changed resource/dependency state requires a new audit and confirmation.
5. Require `verifiedAbsent: true` before proceeding. Delete each dataset before its schema and child schemas before parents. Incoming relationships conservatively block dataset deletion too, so dependent groups may require child dataset -> child schema -> parent dataset -> parent schema, not deleting every dataset in one initial pass.

Profile/Identity-enabled datasets and Profile-enabled schemas are blocked. Source/target connections block deletion even when disabled; this tool never disables or deletes flows or connections. Schemas must be tenant-owned by the configured Adobe org, with no remaining datasets or incoming links. Pagination is bounded, follows only the same allowlisted Adobe resource, and fails closed on malformed, incomplete or repeated inventories.

Schema ownership requires `meta:containerId: tenant` and a matching `imsOrg`. Adobe's documented relational-schema response can omit `imsOrg`: only for an `adhoc-v2` relational schema with that field absent, cleanup verifies the authenticated Schema Registry `/stats` org and requires the schema URI to use its exact tenant namespace. Explicitly conflicting, null or empty org metadata, mismatched namespaces and unavailable ownership evidence remain blocked. Ownership errors expose only presence/match flags, not raw response metadata.

Dataset summaries report `profileEnabled` and `identityEnabled` independently; either enablement blocks deletion. Catalog inventory permits missing schema references and reports `schemaId: null` rather than aborting an unrelated name search. Dependency audits still fail closed: `dependencies.unresolvedDatasets` identifies datasets whose schema reference is missing or invalid, and blocks deletion until completeness can be established. Name filters never limit the dependency scan.

Dataset name searches use Catalog's server-side `property=name~…` filter with an escaped, case-insensitive literal substring pattern. The filter is preserved on every continuation page; conflicting filters stop the search. This avoids scanning unrelated datasets just to discover candidate IDs. Duplicate names remain separate results: names are never deletion selectors. Exact-ID audits and the fresh pre-delete audit still scan the unfiltered Catalog inventory, so successful name lookup alone does not establish deletion readiness. Schema name searches still filter the Schema Registry inventory locally. See Adobe's [Catalog filtering reference](https://experienceleague.adobe.com/en/docs/experience-platform/catalog/api/filter-data#using-the-property-parameter).

Inventory uses the Data Viewer's Catalog response patterns without its permissive skipping or partial-results behavior: underscore-prefixed keys, `_page`, `_links`, and Catalog's top-level `next` continuation are metadata, while dataset records must resolve to an exact Catalog identity from the key or record `id`/`@id`. Standard 24-hex or UUID IDs are recognized directly. Catalog may cap service-token pages at 20 even when a larger `limit` is requested, so offset paging continues until an explicit terminal marker or an empty page. Missing record properties remain visible; dependency audits block when a dataset's schema reference cannot be resolved. Unverified or conflicting record identities and mixed envelopes fail closed. Schema Registry `/tenant/schemas` and `/tenant/descriptors` continuation paths are resolved against the fixed service prefix. Service-relative and trailing-slash variants are normalized only for the same resource. Every continuation must stay on the same Adobe origin and exact resource; reordered query parameters do not evade repeated-page detection.

Read-only Catalog inventory also retains path-safe opaque IDs (1–512 ASCII letters, digits, dots, underscores or hyphens, beginning with a letter or digit), but only after an exact same-org/sandbox GET returns that single identity with matching name and schema reference. Missing, conflicting or changed readbacks block inventory; permission and network failures propagate. These additional identities remain visible as dependency blockers, not eligible cleanup targets: dataset target validation still accepts only 24-hex or UUID IDs.

When a response supplies both a next link and `_page.next`, cleanup compares their normalized destinations rather than comparing a URL with a bare cursor. Missing limit, ordering and filter parameters are accounted for when comparing destinations. Equivalent same-resource links and cursors are accepted; different cursors, conflicting query parameters, duplicate parameters and contradictory terminal markers fail closed. Incoming relationships on later descriptor pages still block deletion.

Descriptor inventory uses the paginated `application/vnd.adobe.xdm-v2+json` representation ordered by the immutable `created` field. Sorting descriptors by `@id` can return an empty, non-advancing cursor and a link back to the same page. Keep the repeated-page guard: neither accepting that page as complete nor switching to the unpaged, type-grouped representation establishes full dependency coverage.

Cleanup list, audit and delete requests each make one attempt, including network failures and HTTP 429/502/503/504 responses. Do not automatically retry a pagination failure. Inventory errors include the inventory identifier, one-based page and reason (`invalid_dataset_id`, `invalid_dataset_metadata`, `repeated_dataset_id`, `dataset_identity_verification_failed`, `unexpected_origin`, `unexpected_path`, `repeated_page` or `conflicting_continuations`). Invalid-ID diagnostics include only structural key/value information and field-presence flags; continuation conflicts include only source-presence flags. Opaque-identity HTTP errors retain their status without exposing the lookup ID. Raw keys, continuation URLs, query values and connection payloads are not logged.

For schema cleanup, only its own audited descriptors are removed, each verified absent before schema deletion. This is **not atomic**: if a later step fails, already removed descriptors are reported and the schema may remain. Dataset deletion requires Catalog's exact ID acknowledgment; schema deletion requires HTTP 204. Both require a GET 404 readback. Pending, partial, network or verification failures never return success and are never automatically retried.

The Firebase `platformCleanupProxy` is wired through `/api/platform-cleanup`. MCP calls the function directly using the existing `AEP_LAB_FUNCTIONS_ORIGIN` setting, avoiding Hosting's shorter request timeout during paginated audits; the function allows 300 seconds and the client 330 seconds. It accepts only a sandbox-scoped user key or independently validated Adobe IMS Portal enrollment, never the shared ops key or a caller-asserted UID. Its server-only `platformCleanupAudits` collection holds fingerprints and scope, not customer data or credentials. Expiry is enforced in code; optional Firestore TTL on `expiresAt` is storage housekeeping, not an authorization prerequisite. Operations use fixed Catalog/Schema Registry/Flow Service endpoints and existing Adobe secrets, not an arbitrary DELETE proxy.

Initial tool availability requires both the Firebase function/Hosting rewrite and the Cloud Run MCP release through the repository's normal validated main-branch workflow. Backend-only parser changes require deploying `platformCleanupProxy`, not a new MCP service or marketplace release. Local implementation does not make changes live, and does not grant Adobe API permissions or delete any live assets.

API contracts: [Catalog deletion](https://experienceleague.adobe.com/en/docs/experience-platform/catalog/api/delete-object), [Schema Registry schemas](https://experienceleague.adobe.com/en/docs/experience-platform/xdm/api/schemas), [descriptors](https://experienceleague.adobe.com/en/docs/experience-platform/xdm/api/descriptors), and [pagination](https://experienceleague.adobe.com/en/docs/experience-platform/xdm/api/appendix).

### Governed multi-asset cleanup

The batch contract adds `lab_platform_cleanup_inventory`, `lab_platform_cleanup_plan`,
`lab_platform_cleanup_apply`, and `lab_platform_cleanup_verify` to the same endpoint.
Inventory and plans accept a list of typed, exact IDs only (1–100); duplicate IDs,
wildcards, unsupported identifiers and cross-sandbox scope are rejected. The backend
scans paginated Flow Service, Catalog and Schema Registry metadata, hashes resource
state and the protected baseline, derives observed dependency order, and stores the
reviewed plan in `platformCleanupPlans` for 15 minutes. A plan binds the authenticated
principal, configured IMS org, sandbox, exact target manifest, policy version and
evidence digest. Execution records live in `platformCleanupExecutions`; a transaction
claims a plan at most once, item intent must be durable before its result, and status
remains readable after plan expiry. Timeouts or uncertain outcomes must be reconciled
through verify/readback, never replayed.

Protected-baseline comparisons use the same list-metadata projection at planning
and readback, excluding routine timestamps, run details and metrics. This is
metadata-only evidence, not complete configuration, service health or downstream
output verification. Overall `verified_absent` also requires a complete, preserved
protected baseline. For `apalmer`, reviewed flow IDs come from the existing
`functions/myDataFlowsRegistry.js`, not current names: renamed REL/Agentic flows
remain protected. All 28 reviewed REL flows must appear in the live inventory.
That sandbox-specific ID baseline is not asserted for other sandboxes; ordinary
name, Profile/Identity and dependency protection still applies there.

Protected flow baselines exclude top-level flow `version`, etag and `lastRunDetails`
churn, but retain state, schedules, connection IDs, transformations, parameters,
unknown configuration fields and nested `flowSpec.version`. Full target fingerprints
are unchanged. Configuration drift still blocks execution; routine protected-flow
runs do not. Dataset schema inspection uses `application/vnd.adobe.xed-id+json`
without requiring that the associated schema itself be eligible for deletion.
Explicit foreign ownership remains denied. Owned relational `adhoc-v2` schemas
with a non-global model container require matching registry org/tenant-namespace
evidence before schema deletion; absent/invalid ownership fails closed. Inspection
failures become blockers on affected plan items, not a whole-plan ownership 403.

DELETE adapters support **flow, dataset, owned schema, descriptor,
sourceConnection, targetConnection, baseConnection and account** (the latter two
address the same Flow Service entity). Mapping-set and AJO-channel deletion
remain unsupported; selecting either blocks that plan, not unrelated supported
cleanup. Coverage of those services and external usage remains explicitly
incomplete, never silently reported as cleared.

1. Inventory explicit IDs, then create a fresh plan. Review the exact ordered
   manifest, blockers, warnings and protected baseline. Connections and descriptors
   must be selected explicitly when needed; no hidden cascade or scope expansion.
2. Resolve actual blockers before obtaining a new plan. In particular, flows must
   already be `disabled` and their fully paginated, flow-scoped run inventory must
   contain only recognized terminal states. DELETE never disables, cancels or
   patches ingestion. Use the separately confirmed disable workflow below.
   These are local safety requirements, not an Adobe claim
   that DELETE itself requires disabling first.
3. Independently clear mapping, AJO/campaign, audience, destination and external
   application usage, including draft/completed campaigns. Show the plan ID,
   digest, count, irreversible warning and non-atomic concurrency limitation.
4. Only after explicit colleague confirmation, call `lab_platform_cleanup_apply`
   with `plan_id`, `manifest_digest`, `expected_count`, `confirmed:true`,
   `usage_cleared:true` and **`non_atomic_delete_acknowledged:true`**.
5. Inspect the durable per-item results, then call `lab_platform_cleanup_verify`.
   A timeout, failure or uncertain result is not permission to replay or resume.
   Reconcile readback first; remaining targets require a new plan and confirmation.

Adobe does not document conditional `If-Match` DELETE for these endpoints. The
new adapters do not pretend to have atomic stale-state protection: another Adobe
client, including Postman or a legacy delete, can change state after the final GET.
The new acknowledgment explicitly accepts that residual race, not a policy bypass.
Batch plans in the same org/sandbox coordinate through a server-only
`platformCleanupLocks` lease, independent of principal, in addition to the one-shot
plan claim. The six-minute lease exceeds the function's five-minute request limit;
item intents check both the lease and plan expiry transactionally.

Execution is serial. Before each DELETE, the service rechecks remaining targets,
dependencies, disabled-flow/run evidence and protected metadata against the
reviewed plan, accounting only for its own verified removals. Each prerequisite
must still be absent. Durable intent precedes each attempt, followed by a strict
acknowledgment (Catalog 200 with the exact deleted reference; flow acceptance
200/202 or documented 204; other adapters 204) and scoped GET 404. A flow response
with a contradictory ID or error payload is rejected. Flow acceptance is only
pending: the backend polls the exact scoped GET every five seconds for up to
90 seconds, shortened by plan expiry and the execution budget with a 20-second
readback reserve. `delete-finalizing` is not absence. The durable successful item
result and next mutation wait for GET 404; DELETE is never repeated. Timeout,
forbidden, malformed, foreign-scope or failed readback remains uncertain and
stops further writes. HTTP status and allowlisted Adobe error code/request ID are
retained without raw error bodies or connection secrets. A network/5xx outcome,
unexpected acknowledgment or failed readback is uncertain, stops further writes,
and is never automatically retried. Overall success also requires a final
target/protected-baseline readback within the same execution deadline.

A plan's 15-minute expiry is unchanged: review and confirm a fresh plan if it
expires between chat turns. Previously verified deletions must be excluded from
remaining-target plans even if an older workbook still lists them.

The existing 300-second function and 330-second client limits remain. Execution
has a 230-second budget and reserves 45 seconds before starting another mutation.
The 100-object cap is not a completion-time guarantee: a large/slow plan can stop
partially completed. Review smaller plans or explicitly replan the remaining IDs;
there is no background job or automatic continuation. Old policy-version plans
are not executable. This change requires releasing both `platformCleanupProxy`
and the MCP service, then refreshing clients to pick up the new required argument.

The API references are Adobe's [delete dataflows](https://experienceleague.adobe.com/en/docs/experience-platform/sources/api-tutorials/delete-dataflows),
[delete source accounts](https://experienceleague.adobe.com/en/docs/experience-platform/sources/api-tutorials/delete),
[monitor flows and runs](https://experienceleague.adobe.com/en/docs/experience-platform/sources/api-tutorials/monitor),
and the Catalog/Schema Registry references above. They document direct deletion;
the MCP's additional checks do not imply an Adobe API permission restriction.

An audit workbook may supply exact candidate IDs, but its verdicts are not
deletion authorization or fresh ownership/usage evidence. Keep workbook data and
batch-specific manifests in session artifacts rather than shared tool guidance
or source fixtures. Select only the reviewed subset: never automatically include
later batches, optional rows or wildcard patterns. Independently establish
Profile/Identity flags, connection dependencies, protected IDs, active runs and
campaign usage; draft/completed status does not establish that a campaign is
unaffected. Campaign rebuilding/deletion requires separate review and permission.
The exact protected Snowflake account
`a0682068-80a4-4c97-842c-f2ab0eebc841` remains protected.

**Governed ingestion pause:** `lab_platform_flow_disable_plan` accepts
`sandbox` and 1–100 unique, exact `flow_ids`. Review its exact manifest, current
states, protected configuration baseline and downstream impact. After explicit
confirmation, call `lab_platform_flow_disable_apply` with its `plan_id`,
`manifest_digest`, `expected_count`, `confirmed:true`, `usage_cleared:true`
and **`ingestion_pause_acknowledged:true`**. Disabling uses Adobe's documented
bodyless `POST /data/foundation/flowservice/flows/{id}/action?op=disable`,
not an invented PATCH state body. A current `If-Match` etag is supplied without
claiming an unverified atomic guarantee. The documented response must acknowledge
the exact flow ID and updated etag; GET must then prove disabled state and
unchanged configuration. Already-disabled flows issue no action.

Disable and DELETE receipts are operation-bound before claim and share the same
org/sandbox lease. Each action has a durable intent and result, with fresh
remaining-target and protected-baseline checks. Protected registry IDs,
REL/Agentic names, Profile/Identity flows and feeds into protected datasets
remain blocked. Architecture protection is not removed merely because a workbook
recommends retirement; migration/retirement decisions need separate review.

After the actions, the backend polls fully paginated, exact-flow run inventories
read-only at most three times, five seconds apart, within the execution budget.
`draining` (HTTP 202, `ok:false`) means disabled but not cleanup-ready; missing,
foreign or unreadable run evidence is uncertain, never successful. Use
`lab_platform_cleanup_verify` until `ready_for_cleanup:true`. No cancellation,
re-enable, schedule/mapping edits, mutation retries or automatic continuation occur.
A slow plan may stop partially; verify and explicitly confirm a new remaining-ID
plan. Deletion always requires its own fresh cleanup plan and confirmation.

Reference: Adobe's [Enable or disable dataflow](https://experienceleague.adobe.com/en/docs/experience-platform/destinations/api/update-destination-dataflows#enable-or-disable-dataflow)
documents the state action and readback. Whether disabling cancels an existing
source run is not established; this workflow never assumes cancellation.

The legacy single-asset tools remain available for compatibility, but protected
REL/Agentic, `cjm_`, AJO/CJA/system/global/Lakehouse TTL and Profile/Identity
resources are denied there too. A blocked batch plan must not be bypassed by
calling the legacy delete tool object-by-object.

### Governed Real-Time Database demo preparation (Phase 3.31)

RTDB demo configuration and customer assets are scoped to the Firebase
`principalUid` on a **user-generated** MCP key (including Coworker v2) or the
caller's **validated Adobe IMS sandbox enrollment** (legacy Coworker v1).
V2 sends its saved personal key; v1 forwards the caller's bearer and IMS
identity headers to these endpoints and first-run setup, without substituting
the shared ops key. For IMS, Firebase independently validates the bearer using
IMS UserInfo, with authenticated Profile fallback when email scope is missing,
then looks up active Portal key records for that verified email and requested
sandbox. Conflicting Firebase UID mappings fail closed. Neither path recovers
a plaintext key from enrollment records. The Firebase API resolves the saved
workspace slug and verifies `workspaceClaims`; tools never accept an arbitrary
`ajoLookups/{slug}` path. Shared ops keys are rejected.

Audience-management and Snowflake HTTP routes also accept independently validated Adobe IMS Portal enrollment. Tool registration does not depend on IMS versus API-key authentication, but successful `lab_mcp_access_info` alone does not prove downstream API access. After an MCP release that changes registrations, start a new Coworker chat connected to the focused endpoints: existing sessions retain their initialized catalog. Commerce Optimizer exposes four governed ingestion tools (change preview/apply and delete audit/apply); offer-eligibility preview is registered in both Decisioning and General, and Decisioning includes `lab_batch_job_status` for its asynchronous workflows.

1. `lab_demo_config_inspect sandbox apalmer` — show the current tree, ordinary values, descriptions, editable fields and validation rules.
2. `lab_demo_config_preview sandbox apalmer changes [...]` — or pass `scrape_id` to map verified brand name/URL/stable logo/colour and inferred industry. No write occurs.
3. Show the returned diff and obtain explicit colleague confirmation.
4. `lab_demo_config_apply sandbox apalmer preflight_id ... confirmed true idempotency_key ...` — atomic partial update, readback verification and automatic revision.
5. Re-run inspect. Use `lab_demo_config_restore` to preview and then confirm a rollback.

Protected metadata, infrastructure sections, uncatalogued fields, nested objects, expiring signed logo URLs and invented scrape values remain read-only. Preflights expire after 15 minutes and fail closed if any proposed field changed after preview.

### Brand scrape (Phase 3.8)

Mirrors Profile Viewer **[Brand scraper](https://aep-orchestration-lab.web.app/profile-viewer/brand-scraper.html)**:

0. **`lab_resolve_brand_scrape`** — list history for sandbox, match normalized URL host/path, return existing `scrape_id` when complete (with personas) or **in-flight** when a crawl is already running.
1. **`lab_brand_scrape`** — `url` + `sandbox`; hits direct Cloud Function `brandScraperAnalyze` (540s, bypasses Hosting 60s cap). Default **`prefer_existing:true`** reuses complete scrapes with personas **and** in-flight scrapes for the same URL; **`force_new:true`** starts a fresh crawl. Set **`include.demoWebsite:true`** to build a Profile Viewer site clone after analysis (same as Portal Options → Demo website). Default **`wait_for_complete:true`** polls until `scrapeStatus` is `complete` or `failed`.
1a. **`lab_build_demo_website`** — `scrape_id` + `sandbox`; POST `mode: demo_build` to the same Cloud Function (Portal **Regenerate demo**). Use when the scrape exists but has no demo folder, or set **`regenerate:true`** to overwrite. Polls until complete by default.
1b. **`lab_poll_brand_scrape`** — poll with progress messages when Coworker needs to reassure the user or `lab_brand_scrape` timed out. **Do not** start another `lab_brand_scrape` for the same URL while one is running.
2. **`lab_list_brand_scrapes`** — same Firestore index `brandScrapes/{sandbox}__{scrapeId}` the portal history uses.
3. **`lab_get_brand_scrape`** — hydrates GCS `record.json` + summary for Coworker (colours, fonts, about, persona counts).
4. **`lab_generate_profile_from_brand_scrape`** — maps a scrape marketing persona to a streamed AEP test profile (overlay name/age/location from scrape + randomized industry paths). **Omits persona-derived emails** — by default each profile calls `POST /api/lab/generation-prefs/next-email` (shared Portal counter + static mobile). Use **`lab_generate_profiles_from_brand_scrape`** for all personas, or **`lab_prepare_demo_from_brand_scrape`** to chain profiles + events + Client Journey v2 (accepts `scrape_id` or `url`).
5. **`lab_create_journey_from_brand_scrape`** — Client Journey Asset v2 (presentation HTML). **Not** an AJO platform journey create; lab has read-only `journeysBrowse` only.

Storage: Firestore index + GCS bucket `aep-orchestration-lab-brand-scrapes` (see `functions/brandScrapeStore.js`). Scrapes also surface in **Image hosting** and **Client Journey Asset v2** import pickers.

**Personas vs golden profiles:** Brand scraper personas are LLM narrative cards (goals, pain points, suggested segment *names*). They do not automatically create UPS profiles until `lab_generate_profile_from_brand_scrape` (or manual `lab_generate_profile`). Scrape `segments[]` are demo copy for presentations — not RTCDP audience definitions.

Optional env: **`AEP_LAB_BRAND_SCRAPER_CF_ORIGIN`** (default `https://us-central1-aep-orchestration-lab.cloudfunctions.net`).

**Tool timeouts:** set MCP client ≥ **540s** for `lab_brand_scrape` when `wait_for_complete:true`. ≥ **600s** when **`include.demoWebsite:true`** or **`lab_build_demo_website`** (demo build adds several minutes after crawl).

### Brand scrape offline fallback (Phase 3.20)

When live crawl fails (403, bot protection, login wall):

1. **`lab_brand_scrape_brief`** — markdown brief + copy-paste LLM task prompt (mirrors Portal Download brief).
2. Colleague runs external LLM or manual Chrome save-page + Image Eye → ZIP ≤ **30 MB**, ~**40 files**.
3. **`lab_brand_scrape_upload`** — `upload.zip_base64` or `upload.files[]`; default `upload_only:true` (Alan/kirkham upload path = Portal Options → HTML upload).
4. **`lab_poll_brand_scrape`** → optional **`lab_build_demo_website`**.

Resource: **`lab://framework/brand-scrape-offline`**. Failed `lab_brand_scrape` responses include `coworkerHints.offlineFallback`.

### Segment hints (Phase 3.1)

### Per-principal sandbox ACL (Phase 3)

Default allowlist: env `AEP_LAB_MCP_ALLOWED_SANDBOXES` (`apalmer,kirkham`).

**Without redeploy**, ops can grant sandboxes per API key via Firestore:

- Collection: **`mcpSandboxAllowlist`**
- Document id: **`keyId`** — SHA-256 prefix (first 12 hex chars) of the MCP API key (same as audit logs)
- Fields: `allowedSandboxes[]`, `principalLabel`, `updatedAt`

Resolution order: Firestore doc for caller's `keyId` → env fallback.

Coworker can verify with **`lab_mcp_access_info`**.

**Portal sandbox access grants.** User MCP keys and Coworker IMS enrollments are
also checked against Firestore `sandboxAccessGrants/{sha256(trimmed Firebase uid)}`
(`status: active`, one normalized `sandbox` per user, cached ≤60s). Grants only
narrow existing scope. `AEP_LAB_MCP_GRANT_ENFORCEMENT` selects `off`, `report`
(default: log `aep-lab-mcp-grant-check` events with `result` and an 8-character
`keyIdPrefix`, never uid/email/key, and keep scope) or `enforce` (filter scope to
the granted sandbox; a grant lookup failure denies). Under enforce, IMS
enrollments with no granted sandbox fail with `enrollmentReason` `no-active-grant`
(403) or `grant-lookup-failed` (503). The ops env key and emails in
`AEP_LAB_MCP_GRANT_ADMIN_EMAILS` (plus `apalmer@adobe.com`) are exempt. Every Lab
API call also carries the caller's user MCP key or validated IMS headers so Lab
Functions can apply the same grant.

**Seed a colleague (e.g. Kirkham, sandbox `kirkham`):**

```bash
cd tools/aep-lab-profile-mcp

# Dry-run (shows keyId + doc shape)
node scripts/seed-mcp-sandbox-allowlist.mjs \
  --dry-run \
  --api-key "$AEP_LAB_MCP_API_KEY" \
  --sandboxes kirkham \
  --label kirkham

# Write to Firestore (ADC / gcloud auth application-default login)
node scripts/seed-mcp-sandbox-allowlist.mjs \
  --api-key "$AEP_LAB_MCP_API_KEY" \
  --sandboxes kirkham \
  --label kirkham
```

Shared key + per-principal docs: use the same `--api-key` and different `--sandboxes` only when rotating to per-colleague keys. For a dedicated Kirkham key, rotate Secret Manager `aep-lab-profile-mcp-api-key` (or issue a second key in a future release) and seed `mcpSandboxAllowlist/{thatKeyId}`.

### Segment hints (Phase 3.1)

On **`lab_generate_profile`** and **`lab_generate_profiles_batch`** when `randomize: true` and `attributes` omitted:

| Industry | `segment_hint` | Persona overlay |
|----------|----------------|-----------------|
| **travel** | `hotel_reactivation` | Checkout **>12 months ago**, `totalNights` ≥5, churn >0.5, propensity >0.65 — aligns with hotel edge segments |
| **travel** | `hotel_high_value` | Platinum tier, high LTV/propensity, recent stay, rich `hotel.bookingDetails` |
| **fsi** | `high_net_worth` | Income `500k_plus`, excellent credit (780+), high savings/investment holdings, platinum tier |
| **fsi** | `credit_rebuild` | Income `under_50k`, poor credit (≤579), elevated churn, low propensity |
| **retail** | `loyalty_vip` | Platinum loyalty, LTV ≥25k, high ordersYTD, cobranded card, high retail propensity scores |
| **retail** | `cart_abandoner` | Recent basket activity, low propensity/churn risk, modest LTV — abandonment demo cohort |

Base personas for all **7 industries** (generic, travel, fsi, retail, telecom, media, sports) mirror Profile Viewer **Fill random sample** correlations: FSI income→credit band, retail order-value triplet, telecom bundle coherence, media subscription/viewing, sports fan/team, etc. Implementation: `src/personaBuilder/` submodules.

### Batch & onboard async jobs (Phase 3)

- **`lab_generate_profiles_batch`**: optional `segment_hint`, `delay_ms` (0–5000, overrides env).
- **`lab_onboard_sandbox`** `mode=execute_all`: queues **`onboard_all`** job — provisions all not-ready industries sequentially; poll **`lab_batch_job_status`** (same store as batch).
- Job store: Firestore **`mcpProfileBatchJobs`** on Cloud Run; `AEP_LAB_MCP_BATCH_STORE=memory` locally.
- Optional undefined fields are omitted recursively from job records and progress
  updates; explicit `false`, `0`, empty strings and `null` are retained. Undefined
  array entries become `null` so item positions do not shift.
- AEP profile batches validate inputs and stored preferences before reserving a
  rate-limit slot. A failed job-record write releases that reservation and starts
  no worker. Accepted jobs retain their slot even if later generation fails.
  The job record is required execution state, not optional telemetry: persistence
  failures remain explicit errors rather than starting an untracked batch.

### Rate limits (Phase 3, in-memory per instance)

| Limit | Scope |
|-------|--------|
| 30 / minute | `lab_generate_profile` + each batch item generate |
| 30 / minute | `lab_send_profile_event` + `lab_send_edge_event` (shared bucket) |
| 3 / hour | new `lab_generate_profiles_batch` jobs |

Clear MCP error with `retryAfterSec`. Not global across Cloud Run instances.

### Audit logging (Phase 3)

Structured JSON to **stdout** (Cloud Logging) **and** Firestore collection **`mcpProfileAuditLog`**:

`timestamp`, `keyId`, `tool`, `sandbox`, `industry`, `email`/`identifier`, `result` (`ok`/`error`), `durationMs`, optional `jobId`.

After access checks, failed `lab_snowflake_query_status` and `lab_snowflake_query_results` calls record an allowlisted workspace `errorCode` or `TRANSPORT_ERROR`, `REDIRECT_BLOCKED`, `INVALID_RESPONSE`, `LOCAL_REQUEST_ERROR`, or `UNCLASSIFIED`; HTTP status is included when available (0 means no response). These diagnostics omit SQL, bindings, job IDs and provider messages. Requests rejected by access checks are not covered. Older records lack this classification and cannot establish historical failure causes.

Audit records are logged to stdout; Firestore persistence is asynchronous and best-effort, not proof of durable storage. A failed Firestore write emits a separate sanitized `aep-lab-profile-mcp-audit-persistence` warning. This is distinct from workspace error code `AUDIT_UNAVAILABLE`, which reports a backend job-outcome persistence failure.

Disable Firestore locally: `AEP_LAB_MCP_FIRESTORE=off`.

### Place context — featured areas, global random, clustering (v3.52)

Profile and event tools share one place engine (`src/placeCatalog/`, a versioned copy of `web/profile-viewer/place-catalog-data.json` — 6,000+ real cities across 213 countries, rebuilt by `npm run build:place-catalog`).

| Param | Values | Effect |
|-------|--------|--------|
| `place_mode` | `featured` (default), `global`, `area` | `featured` picks one of ten common areas (riyadh, dubai, london, new york, paris, tokyo, sydney, singapore, são paulo, mumbai); `global` picks a real city anywhere on Earth, population-weighted; `area` uses `place_area` |
| `place_area` | featured key or catalog city (`"Nairobi"`, `"Portland, US"`) | Pins the sampled point near that city |
| `place_clustering` / `cluster_size` | `lab_generate_profiles_batch` only; default on for count ≥ 10, size 12 (10–100) | Groups profiles around shared anchors so every cluster clears the k=10 hotspot suppression; the job returns `place_clusters` |
| `event_place` | object (`latitude`, `longitude`, `city`, `countryCode`, `regionCode`, `neighborhood`, `storeId`, `poiId`, `accuracyMeters`, `source`) | Explicit event location; mutually exclusive with `place_mode`/`place_area` |

Profiles always carry `profilePlaceContext`. Events carry place only when a place param is supplied (per step or top-level on `lab_send_profile_events_batch`) — pass the profile's `place_context.city` as `place_area` to keep events coherent. The server writes `placeContext.geo` plus `_<tenant>.eventPlaceContext` and derives the geohash; `lab_seed_geo_demo` stamps the same point on the seeded profile and its event. Full/industry-style event place requires the Phase 5.3 functions release; minimal style is live.

### Event sending workflow (Phase 3.2)

Mirrors Profile Viewer **Event tool** (`event-generator.html`):

1. **`lab_generate_profile`** — capture `ecid` from response (or use email).
2. **`lab_list_event_targets`** — pick `target_id` (Edge or DCS streaming preset).
3. **`lab_send_profile_event`** — send with email/ecid + **any** `event_type` string + optional `channel`. **Coworker: pass tool params only** (`sandbox`, `email`, `ecid`, `event_type`, `channel`) — **never** custom XDM, schema refs, or mixin blobs. Server builds minimal Edge XDM via `buildGeneratorEdgeInteractXdm` (`identityMap`, `eventType`, `_id`, `timestamp`, `interactionDetails` when channel set). Omit `public`/`message`/`xdm_style=full` unless colleague explicitly needs rich tenant fields.
4. **`lab_profile_activity`** or **`lab_get_profile`** — verify events landed on the profile.

**Multi-event intent demos:** `lab_send_profile_events_batch` with `event_types: ["donation.made", "web.webPageDetails.pageViews", "transaction"]` — sequential generator POSTs (not one Edge bulk payload), same identity, no XDM construction. Edge results use `requestId` (`eventId` is null for `lab-event-tool-edge`).

Advanced: **`lab_send_edge_event`** when you have `datastream_id` directly. **Avoid `raw_payload`** — schema injection causes failures; prefer `lab_send_profile_event`.

Read-only event history is already available via **`lab_profile_activity`** (GET `/api/profile/events`).

### Weather lookups (OpenWeatherMap + Google Maps)

`lab_weather_current` and `lab_weather_forecast` call the OpenWeatherMap API directly (no AEP or Lab API involved) — useful for demo scenarios that condition on live weather, e.g. a travel disruption or retail footfall journey. Both accept `city` (optionally `"City,CountryCode"`) or `lat`/`lon`, plus an optional `units` (`standard`/`metric`/`imperial`, default `metric`). Requires `OPENWEATHER_API_KEY` — see [Environment](#environment). Error responses never echo the request URL back to the caller, since the API key travels as a query param.

`lab_weather_map` looks up current weather (same params as above, plus optional `zoom` 1-20) and returns the location four ways, most to least reliable across MCP hosts:

1. A plain `[Open <place> in Google Maps](https://www.google.com/maps?q=<lat>,<lon>)` link — a real, fully interactive Google Maps page (pan/zoom/street view), and just a hyperlink, so it renders in any host that supports Markdown at all.
2. `embed_url` — a pre-authorized Google Maps Embed API URL (`https://www.google.com/maps/embed/v1/view?key=...`). If a client builds its own `<iframe>`, this is the exact `src` to use; an unauthorized `output=embed` URL a client invents on its own gets blocked by Google. Uses a separate `GOOGLE_MAPS_EMBED_API_KEY`, scoped only to the Maps Embed API, since this key is designed to be exposed publicly in the iframe itself — unlike `GOOGLE_MAPS_API_KEY` below, which never leaves the server.
3. A Markdown image link (`![...](https://storage.googleapis.com/...)`) to a static map PNG uploaded to the dedicated `aep-orchestration-lab-weather-maps` GCS bucket — object names are random and unguessable, the bucket grants object-level public read only (no listing), and every object auto-deletes after 1 day.
4. An embedded MCP image content block with the same PNG.

As tested against Adobe Coworker: (3) and (4) don't render there — the hosted URL is independently confirmed reachable and correct (verified with a direct `curl`), but Coworker's chat surface doesn't display external images or inline MCP image content at all. Coworker's own "visual-artifacts" skill also attempted to build an iframe on its own from (1)'s coordinates using an unauthorized `output=embed` URL, which Google blocked — `embed_url` exists specifically so a client can use a correctly-authorized embed URL instead of guessing one. Only (1) is confirmed to reliably render as-is. The tool description tells the model to always surface the Google Maps link, and to use `embed_url` verbatim rather than constructing its own if it builds an iframe. Requires `GOOGLE_MAPS_API_KEY`, restricted to the Static Maps and Geocoding APIs only. The raw Static Maps request itself never returns a URL to the caller, since that URL carries the API key as a query param — only the hosted copy's URL (which carries no API key) is exposed.

### Profile Viewer workflows (Phase 2.1)

**Get → discuss → update (full stitch)** — see Phase 2 docs; `lab_update_profile` uses full-snapshot stitch.

### Sandbox config & onboarding (Phase 2.2 + 3)

Connection stores per industry in Firestore (see Phase 2 README section). **`lab_onboard_sandbox`**:

- `mode=plan` — Coworker checklist
- `mode=execute` + `industry` — one industry (sync, avoids timeout)
- `mode=execute_all` — async all industries (**poll `lab_batch_job_status`**)

### HTTP streaming dataflows — Lab MCP + Coworker dx-api

Lab MCP **creates schema, field groups, and Profile-enabled dataset** (`lab_provision_profile_infra_step`: `createSchema`, `attachFieldGroups`, `createDataset`; then `lab_enable_profile`). It does **not** create Flow Service HTTP API dataflows.

For **profile generation** streaming, use Coworker **dx-api** (Flow Service API) after MCP provision:

1. **Base connection** — `POST /connections` (HTTP API streaming connectionSpec)
2. **Source connection** — `POST /sourceConnections` (map to schema `$id` from MCP)
3. **Target connection** — `POST /targetConnections` (dataset id from MCP)
4. **Dataflow** — `POST /flows` (name from status `naming.httpDataflow`, e.g. `AEP Lab - Travel Profile - Dataflow`)

Pass from MCP output: **`sandbox`** (`x-sandbox-name`), **`schemaId`**, **`datasetId`**, **`xdmKey`**, catalog names from `lab_profile_infra_status` / `lab_sandbox_profile_config`.

After the flow exists: Profile Viewer Profile generation → **Fetch URL & Flow ID from AEP** → **Save connection**. Verify with **`lab_sandbox_profile_config`**.

Coworker skill: `.cursor/skills/aep-lab-profile-mcp-coworker/SKILL.md` (Workflow 4b). MCP framework: **`lab_get_execution_framework`** → `workflows.http_streaming_dx_api`. Human doc: [`docs/COWORKER_HTTP_STREAMING_FLOWS.md`](../docs/COWORKER_HTTP_STREAMING_FLOWS.md).

**Experience events** use Edge datastreams (`lab_setup_event_infra` + `lab_save_event_datastream`), not HTTP profile-style flows, unless your demo explicitly needs DCS event streaming.

### Edge datastreams — Event tool + Coworker dx-api

Lab MCP **creates ExperienceEvent schema, field groups, and dataset** (`lab_setup_event_infra`) and can **enable Profile** (`lab_enable_event_profile`). It does **not** create Edge datastreams.

For **Event tool** / `lab_send_profile_event` (target `lab-event-tool-edge`), use Coworker **dx-api** (Edge Configuration API):

1. `GET https://edge.adobe.io/ee/v2/datastreamConfigs` — list existing
2. `POST /ee/v2/datastreamConfigs` — `mappingSchemaId` + **Adobe Experience Platform** service `datasets: [{ id, schema }]` from `lab_setup_event_infra` response
3. **`lab_save_event_datastream`** — persist `datastream_id` to Firestore `eventEdgeConfig`
4. **`lab_list_event_targets`** — confirm `lab-event-tool-edge` has `dataStreamId`

Coworker skill: `.cursor/skills/aep-lab-profile-mcp-coworker/SKILL.md` (Workflow 5c). MCP framework: **`lab_get_execution_framework`** → `workflows.edge_datastream_dx_api`. Human doc: [`docs/COWORKER_EDGE_DATASTREAMS.md`](../docs/COWORKER_EDGE_DATASTREAMS.md).

## Environment

Copy `.env.mcp.example` → `.env.mcp` (gitignored):

```bash
cp tools/aep-lab-profile-mcp/.env.mcp.example tools/aep-lab-profile-mcp/.env.mcp
openssl rand -hex 32   # AEP_LAB_MCP_API_KEY
```

| Variable | Required | Description |
|----------|----------|-------------|
| `AEP_LAB_MCP_API_KEY` | Yes | Secret sent as `X-AEP-Lab-Mcp-Key` |
| `AEP_LAB_COMMERCE_INTERNAL_KEY` | For `/mcp/commerce` and `/mcp/geo-insights` | Cloud Run → Firebase bridge secret; never supplied by an MCP client |
| `AEP_LAB_COMMERCE_OPTIMIZER_INTERNAL_KEY` | For `/mcp/commerce-optimizer` | Dedicated Cloud Run → Firebase bridge secret; never supplied by an MCP client |
| `AEP_LAB_API_ORIGIN` | No | Lab origin (default hosted lab) |
| `AEP_LAB_FUNCTIONS_ORIGIN` | No | Direct Cloud Functions base (default `https://us-central1-aep-orchestration-lab.cloudfunctions.net`); profile reads bypass Hosting's negative cache and Snowflake calls bypass its 60-second limit. Set this separately for local function endpoints. |
| `AEP_LAB_BRAND_SCRAPER_CF_ORIGIN` | No | Direct CF base for brandScraperAnalyze (default us-central1 project cloudfunctions.net) |
| `AEP_LAB_MCP_ALLOWED_SANDBOXES` | No | Env fallback allowlist (default `apalmer,kirkham`) |
| `AEP_LAB_MCP_GRANT_ENFORCEMENT` | No | Portal sandbox grant mode: `off`, `report` (default) or `enforce` (fail closed) |
| `AEP_LAB_MCP_GRANT_ADMIN_EMAILS` | No | Comma-separated emails exempt from grant checks, in addition to `apalmer@adobe.com` |
| `AEP_LAB_MCP_BATCH_STORE` | No | `memory` for local; omit for Firestore on Cloud Run |
| `AEP_LAB_MCP_BATCH_DELAY_MS` | No | Default batch delay (500ms, max 5000) |
| `AEP_LAB_MCP_FIRESTORE` | No | Set `off` to skip Firestore audit/ACL reads locally |
| `GOOGLE_CLOUD_PROJECT` | Cloud Run | `aep-orchestration-lab` |
| `OPENWEATHER_API_KEY` | For `/mcp/weather` | OpenWeatherMap API key — https://openweathermap.org/api |
| `GOOGLE_MAPS_API_KEY` | For `lab_weather_map` | Google Maps API key restricted to Static Maps + Geocoding APIs only; never leaves the server |
| `GOOGLE_MAPS_EMBED_API_KEY` | For `lab_weather_map`'s `embed_url` | Separate Google Maps API key restricted to the Maps Embed API only; designed to be exposed publicly in the iframe it authorizes |
| `FIREFLY_CLIENT_ID` / `FIREFLY_CLIENT_SECRET` | For `/mcp/firefly` and `/mcp/creativity` | Server-side OAuth credentials from the Adobe Developer Console project; bind through Secret Manager in production |
| `FIREFLY_SCOPES` | For `/mcp/firefly` | Firefly media scope set generated by Developer Console |
| `CREATIVITY_<PRODUCT>_SCOPES` | Optional | Override one default Photoshop, InDesign, Substance, Express, or Illustrator token profile when the Console-generated scope list differs |
| `PORT` / `HOST` | No | HTTP bind |

## Run locally

```bash
cd tools/aep-lab-profile-mcp
npm install
npm start
```

Tests:

```bash
AEP_LAB_MCP_API_KEY='local-smoke-test-key' npm run smoke
AEP_LAB_MCP_API_KEY='test' AEP_LAB_MCP_BATCH_STORE=memory AEP_LAB_MCP_FIRESTORE=off npm run test:phase2
AEP_LAB_MCP_API_KEY='test' AEP_LAB_MCP_BATCH_STORE=memory AEP_LAB_MCP_FIRESTORE=off npm run test:phase3
npm run test:batch-jobs # mocked Firestore/worker; no cloud writes or quota consumption
```

## Adobe AI Coworker setup

```json
"aep-orchestration-lab-mcp": {
  "type": "streamable-http",
  "url": "https://aep-lab-profile-mcp-109406613852.us-central1.run.app/mcp",
  "headers": {
    "X-AEP-Lab-Mcp-Key": "<same value as AEP_LAB_MCP_API_KEY>"
  }
}
```

Companion entry-point connection — useful as a router and directory in any client, but in **Adobe Coworker specifically**, also directly connect the focused endpoint(s) for the domains you actually use (see the known limitation above) rather than relying on `lab_load_toolset` alone:

```json
"aep-lab-entry": {
  "type": "streamable-http",
  "url": "https://aep-lab-profile-mcp-109406613852.us-central1.run.app/mcp/entry",
  "headers": {
    "X-AEP-Lab-Mcp-Key": "<same user-generated key>"
  }
}
```

Focused demo preparation uses the same key:

```json
"aep-lab-demo-prep": {
  "type": "streamable-http",
  "url": "https://aep-lab-profile-mcp-109406613852.us-central1.run.app/mcp/demo-prep",
  "headers": {
    "X-AEP-Lab-Mcp-Key": "<same user-generated key>"
  }
}
```

Focused PDF preparation uses the same key:

```json
"aep-lab-pdf-prep": {
  "type": "streamable-http",
  "url": "https://aep-lab-profile-mcp-109406613852.us-central1.run.app/mcp/pdf",
  "headers": {
    "X-AEP-Lab-Mcp-Key": "<same user-generated key>"
  }
}
```

Focused Adobe Commerce preparation uses the same key and is read-only:

```json
"aep-lab-commerce": {
  "type": "streamable-http",
  "url": "https://aep-lab-profile-mcp-109406613852.us-central1.run.app/mcp/commerce",
  "headers": {
    "X-AEP-Lab-Mcp-Key": "<same user-generated key>"
  }
}
```

The Commerce tools call the authenticated Firebase route `/api/commerce-prep`. Firebase Functions owns the Adobe client credential and `ADOBE_COMMERCE_REST_ENDPOINT` secret; Cloud Run never receives either value. REST is limited to the documented read catalog and curated preview/apply or audit/delete operations; arbitrary paths are unavailable. Storefront GraphQL mutations and subscriptions are rejected.

**Tool timeouts:** ≥ **300s** for infra, get/update/activity, provisioning, PDF generation/publishing, and `execute_all` polling. ≥ **540s** for **`lab_brand_scrape`** when waiting for completion.

## Deploy to Cloud Run

GCP project: **`aep-orchestration-lab`**, region: **`us-central1`**.

All production releases follow the repository workflow: feature branch → PR → validation/review → merge → deploy from clean `main` at the exact freshly fetched `origin/main` SHA.

After merge and explicit release approval, use `bash tools/aep-lab-profile-mcp/scripts/release-main.sh <full-main-sha>`. The script verifies the repository, clean `main`, exact freshly fetched `origin/main` SHA, and gcloud identity/project; it builds an immutable image, updates only the image, then checks binding names, 100% traffic, and `/health`.

Cloud Run service account needs **Cloud Datastore User** for Firestore collections:

- `mcpProfileBatchJobs`
- `mcpProfileAuditLog`
- `mcpSandboxAllowlist`
- `labDemoConfigPreflights`
- `labDemoConfigRevisions`
- `labDemoConfigIdempotency`
- `labDemoAssetPreflights`
- `labDemoAssetRevisions`
- `labDemoAssetIdempotency`
- `labDemoAssetActive`

### Normal code-only release

> **New `/api/...` lab route?** A Cloud Run release is not enough. Routes the MCP calls
> reach the lab through Firebase Hosting rewrites, so a new route in `firebase.json`
> also needs `firebase deploy --only hosting --project aep-orchestration-lab` (plus the
> function itself). Without the Hosting deploy the tool fails with a bare `404` even
> though the function is live — see `test/labApiRoutes.test.mjs`, which asserts every
> literal `/api/...` path in `labApiClient.mjs` has a matching rewrite.

Use the guarded release script from the repository root. It inspects the live
service, builds an immutable full-SHA image with `cloudbuild.yaml`, and updates
**only** the image, preserving environment variables, secret bindings, service
account, ingress, timeout, memory, and scaling configuration.

```bash
bash tools/aep-lab-profile-mcp/scripts/release-main.sh "$(git rev-parse HEAD)"
```

`/health` and `lab_mcp_access_info` expose `build.version`, `build.commitSha`,
`build.revision` and `build.pullRequest`. Unknown metadata is explicitly null.
The image embeds SHA/PR at build time; revision comes from Cloud Run. The script
also checks that health reports the requested SHA and serving revision.
Read the affected MCP endpoints back after deployment. Never print secret values.

Preflight accepts optional `refresh:boolean` and defaults to true. A client
rejecting the argument has not invoked the tool: omission still requests a fresh
check, while a new connection's `tools/list` should be checked independently.

### Initial provisioning or intentional full configuration change

Only use `gcloud run deploy` with configuration flags when intentionally managing the complete service configuration. `--env-vars-file`, `--set-secrets`, and `--clear-*` flags can replace or clear existing settings. The current service requires all nine secret bindings below.

```bash
cd tools/aep-lab-profile-mcp

export PROJECT_ID=aep-orchestration-lab
export REGION=us-central1
export SERVICE=aep-lab-profile-mcp
export IMAGE="gcr.io/${PROJECT_ID}/${SERVICE}:$(git rev-parse --short HEAD)"

gcloud builds submit --tag "${IMAGE}" --project "${PROJECT_ID}" .

cat > /tmp/aep-lab-profile-mcp-env.yaml <<'EOF'
AEP_LAB_API_ORIGIN: https://aep-orchestration-lab.web.app
AEP_LAB_MCP_ALLOWED_SANDBOXES: apalmer,kirkham
GOOGLE_CLOUD_PROJECT: aep-orchestration-lab
EOF

gcloud run deploy "${SERVICE}" \
  --image "${IMAGE}" \
  --region "${REGION}" \
  --project "${PROJECT_ID}" \
  --platform managed \
  --allow-unauthenticated \
  --env-vars-file /tmp/aep-lab-profile-mcp-env.yaml \
  --set-secrets "AEP_LAB_MCP_API_KEY=aep-lab-profile-mcp-api-key:latest,AEP_LAB_COMMERCE_INTERNAL_KEY=AEP_LAB_COMMERCE_INTERNAL_KEY:latest,AEP_LAB_COMMERCE_OPTIMIZER_INTERNAL_KEY=AEP_LAB_COMMERCE_OPTIMIZER_INTERNAL_KEY:latest,OPENWEATHER_API_KEY=aep-lab-weather-openweather-api-key:latest,GOOGLE_MAPS_API_KEY=aep-lab-weather-google-maps-api-key:latest,GOOGLE_MAPS_EMBED_API_KEY=aep-lab-weather-google-maps-embed-api-key:latest,FIREFLY_CLIENT_ID=AEP_LAB_FIREFLY_CLIENT_ID:latest,FIREFLY_CLIENT_SECRET=AEP_LAB_FIREFLY_CLIENT_SECRET:latest,FIREFLY_SCOPES=AEP_LAB_FIREFLY_SCOPES:latest" \
  --memory 512Mi \
  --timeout 540 \
  --min-instances 0 \
  --max-instances 10
```

## Onboarding a new sandbox

1. **Ops — allowlist:** Firestore `mcpSandboxAllowlist/{keyId}` **or** env `AEP_LAB_MCP_ALLOWED_SANDBOXES` + redeploy.
2. **Provision:** `lab_sandbox_profile_config` → `lab_onboard_sandbox` (`plan` / `execute` / `execute_all`).
3. **Verify:** `lab_mcp_access_info`, `lab_generate_profile`.

- `mcpSandboxAllowlist`
- `mcpApiKeys` (user-generated keys; hash lookup)

## Self-service API keys (Profile Viewer portal)

Colleagues with **approved lab access** can manage personal MCP keys on **Profile Viewer → MCP servers** (no ops seed script required for day-to-day use).

| API | Auth | Notes |
|-----|------|--------|
| `GET /api/lab/mcp-keys?sandbox=` | Firebase ID token | List keys; `currentKey` is the newest active key for that sandbox |
| `POST /api/lab/mcp-keys?sandbox=` | Firebase ID token | Body `{ sandbox: "kirkham", keyLabel: "ChatGPT" }` — creates an additional named key; plaintext **once** |
| `POST /api/lab/mcp-keys/rotate` | Firebase ID token | Body `{ keyId, action: "rotate" }` — same `keyId`, new secret, old key invalid immediately |
| `DELETE /api/lab/mcp-keys?keyId=` | Firebase ID token | Revoke + remove `mcpSandboxAllowlist/{keyId}` |

- Up to 10 active keys per user **per sandbox** so each client can have its own independently rotatable/revocable credential. `allowedSandboxes` on each key is always `[sandbox]`. Legacy multi-sandbox keys still work via `allowedSandboxes[0]`.
- Firestore: `mcpApiKeys/{keyId}` stores `keyHash` (SHA-256), `keyPrefix`, `keyLabel`, `allowedSandboxes`, `principalUid`, `revoked`.
- MCP Cloud Run auth: shared ops key (`AEP_LAB_MCP_API_KEY`), user key via `keyHash` query on `mcpApiKeys`, or validated Coworker Adobe IMS bearer auth.
- Ops seed script `scripts/seed-mcp-sandbox-allowlist.mjs` remains for shared / legacy keys.

## Legacy Coworker v1 Adobe IMS authentication

Recommended [Coworker v2](../../docs/COWORKER_MARKETPLACE_V2.md) uses one
personal saved key instead. The following describes the retained server-side
IMS support and v1 package, not v2 setup.

The Coworker marketplace manifest forwards the signed-in user's `Authorization` token and IMS identity headers. Cloud Run validates the token with Adobe IMS UserInfo and requires a verified `@adobe.com` identity. An active Portal-generated MCP key record for that email supplies the permitted sandbox enrollment and its Firebase `principalUid`; Coworker never receives or stores the plaintext key. That verified UID gives Coworker the same profile-generation preferences as the signed-in Profile Viewer. Existing API-key clients are unchanged.

Firebase independently revalidates the forwarded IMS bearer and active Portal enrollment for audience management, AJO cleanup, Adobe API capabilities, measurement quality, Snowflake, Commerce, Commerce Optimizer, and Live Activities. It never trusts forwarded principal UID headers. Request-local IMS credentials take precedence over the MCP server's shared ops key; an explicitly supplied invalid user key still fails closed without IMS fallback.

Sandbox-scoped tools send the requested sandbox in their body or query. Commerce tools have no sandbox argument: the MCP client forwards the first sandbox in the resolved `allowedSandboxes` as `x-sandbox-name`, and Firebase validates enrollment in that scope before resolving the Portal UID. Conflicting body/query sandbox values are rejected. Snowflake credentials remain per Portal UID and sandbox.

Audience/AJO deletion still requires exact asset confirmation and a fresh read; Commerce mutation preview/apply gates remain unchanged. No marketplace manifest change is needed. The execution framework reports the version from the MCP package rather than a separately maintained literal. These changes require releasing both the affected Firebase Functions and the MCP Cloud Run service through the normal reviewed release workflow; they do not change live behavior before deployment. Existing public profile read routes and PDF authentication are unchanged.

## Related

- Coworker v2 installation, migration and troubleshooting: [onboarding guide](../../docs/COWORKER_MARKETPLACE_V2.md)
- Bundled v2 skill: [`aep-lab-profile-mcp-v2`](../coworker-marketplace-v2/aep-lab-v2/skills/aep-lab-profile-mcp-v2/SKILL.md)
- Coworker skill: `.cursor/skills/aep-lab-profile-mcp-coworker/SKILL.md`
- Stdio Adobe MCP: `tools/aep-lab-adobe-mcp/`
- Hotel segment seed reference: `scripts/bulk-seed-travel-hotel-segment-profiles.mjs`
# Profile creation target

`lab_generate_profile`, `lab_generate_profiles_batch`, and
`lab_preflight_profile_generate` default to `target: "snowflake"`.
Choose `industry` explicitly: `travel`, `fsi`, `retail`, `telecom`, `media`,
or `sports`. Confirm shared email preferences and requested count first.

The default path uses the same Node generator as **Seed recipients & industry
data** in the Snowflake UI. It writes the existing
`AGENTIC_TRAVEL_PROFILE_CUSTOMER_BASE_PROFILE` parent before linked industry data
in one transaction. `REL.RECIPIENT` is a read-only compatibility view.
Preparation creates missing source/REL objects and adds nullable recipient
columns; the saved role needs the documented DDL/DML/warehouse privileges.
Non-travel relational dynamic tables refresh asynchronously.

Single and batch defaults do **not** stream into AEP; configure the downstream
Snowflake-to-AEP/AJO ingestion separately. Default batches return synchronously
(maximum 100), with no job polling. Generation creates new identities: run
serially and do not automatically retry failures. Read `recipientTable`,
`recipientRowcount`, `profiles[].recipientId`, `tableRowcounts`, and
`relationalRefresh` from the response.

For AEP personas, UPS/Edge/event demos, place/geo controls, custom attributes,
or the existing optional CRM dual-load workflow, explicitly pass
`target: "aep"` to generation and preflight tools. Existing AEP examples below
require this explicit target. Unsupported AEP-only options on the default
Snowflake path return an error before reserving email or writing data.
Brand-scrape demo-prep and geo-specific tools retain their explicit AEP
workflows; this change does not redirect their internal streaming calls.

## AJO channel configurations

The General MCP provides `lab_ajo_channel_config_list` for read-only inventory
across channel types (first page, up to 100; optional exact channel filter) and
`lab_ajo_channel_config_get` for a UUID-based metadata and structural-shape
read. Configuration values, authors, publication metadata, and credential-like
fields are omitted. `lab_ajo_web_channel_list` remains as a Web-only
compatibility tool. See [the channel configuration MCP audit](../../docs/AJO_CHANNEL_CONFIG_MCP.md)
for the supported boundary and Adobe references.

Creation is available for Web through `lab_ajo_web_channel_preview`,
`lab_ajo_web_channel_apply`, and `lab_ajo_web_channel_status`, and for In-App
(`inapp`), Content Cards (`messagefeed`), and Code-Based Experience (`code`)
through the corresponding `lab_ajo_channel_config_*` tools. The latter three
support only directly tested web-platform payloads: all require an HTTPS page
URL; Content Cards and Code-Based Experience also require `location`;
Code-Based Experience additionally requires `format: "json"` (the only enabled
format).
These three reject URL query parameters and fragments. Mobile and `other`
platform combinations are unsupported.

Preview the exact name, sandbox, channel, URL and required channel-specific
fields; apply only after explicit confirmation of the displayed phrase. The
receipt is principal/org/sandbox-scoped, expires after 15 minutes and is
single-use. The resulting configuration must read back with the expected name,
channel, configuration and draft status; it is not published or activated.
After a timeout or unverified result, inspect the original operation and
reconcile with Adobe; never retry the write automatically. Other channel types,
publishing, and activation are not supported. These tools require both the
Firebase function and MCP releases and a fresh client catalog before use.

## AJO scheduled marketing campaign drafts

The source implementation adds `lab_ajo_campaign_draft_preview`,
`lab_ajo_campaign_draft_apply`, and `lab_ajo_campaign_draft_status` to General
after the Functions and MCP releases and a client catalog refresh. Preview and
explicitly confirm the exact sandbox, name, description, audience and phrase.
The only supported shape is an empty regular scheduled marketing draft with
ECID identity, an all-profiles audience, disabled schedule dates and no packages.
It is not a ready-to-send campaign. Receipts expire after 15 minutes and are
principal/org/sandbox-scoped and single-use. After an uncertain or unverified
submission, inspect the original receipt and reconcile with Adobe; do not retry.
For a `created_unverified` receipt with both IDs, status re-reads Adobe and
compares the current empty draft without resubmitting. A matching readback is
an observation, not proof of readiness; a changed campaign or unavailable read
requires manual reconciliation. A `submission_uncertain` receipt without
both IDs cannot be recovered this way.

After both releases and a client catalog refresh, `lab_ajo_campaign_validation`
reads Adobe's publish-validation response for an exact current draft campaign ID.
It preserves Adobe's findings and page metadata without publishing or approving.
Inspect `report.additionalContext.errorLevel` for each finding; HTTP 200 is not
proof that validation passed. The returned response may be incomplete, and the
draft can change between the identity and validation reads. Review in AJO
before any manual approval or publication.

`lab_ajo_campaign_list` filters only the Adobe response page it receives. A
missing name does not prove a campaign is absent; campaign pagination has not
been verified in this tool. Audit a known exact campaign ID directly.

The source implementation also adds `lab_ajo_campaign_package_preview`,
`lab_ajo_campaign_policy_preview`, `lab_ajo_campaign_attachment_apply`, and
`lab_ajo_campaign_attachment_status` to General after both releases and a
catalog refresh. Only the directly tested code package and single-strategy,
single-fallback message policy shapes are supported on an exact current regular
scheduled marketing draft. Policy creation requires an empty policy collection.
An empty collection must include `_page.totalCount: 0`. A read-only GET on a
separately approved disposable code package returned this shape; the preview
fails closed if Adobe returns a different shape.
Each operation requires its own preview, exact confirmation and separately
acknowledged `non_atomic_write_acknowledged:true`. Adobe does not establish an
atomic draft-lifecycle precondition for these POSTs: another user or API can
publish or change the campaign after the final check. Do not describe this as
atomic or use it without accepting that risk. A submitted workflow is not
success: inspect status and exact readback, and never retry an uncertain write.
These operations do not activate or send. Other campaign and channel types
remain unsupported.
The verified package is deliberately empty: it has no configured surface or
content modifications. Neither package nor policy attachment verification
establishes that a Web or code-based campaign is ready. Supported contracts for
writing those missing pieces have not been established.
