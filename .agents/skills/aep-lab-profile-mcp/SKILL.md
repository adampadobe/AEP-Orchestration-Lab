---
name: aep-lab-profile-mcp
description: >-
  Workflows and example prompts for the AEP Orchestration Lab MCP
  (Streamable HTTP on Cloud Run v3.54.0). Use when choosing an MCP context, generating test profiles, sending
  experience events, evaluating Edge decisioning (Decision lab), browsing Decisioning catalog (DPS),
  setting up event infrastructure (schema/dataset), checking infra, batch seeding, segment personas, brand scraping,
  provisioning profile pipelines, using the governed Snowflake workspace, or reading lab execution framework / industry playbooks.
---

# AEP Orchestration Lab MCP — Codex workflows (Phase 3.38)

MCP server: **AEP Orchestration Lab MCP** (`aep-orchestration-lab-mcp`; see `tools/aep-lab-profile-mcp/README.md` for current version and catalog). General (`/mcp`, `lv2-all` in Coworker v2) includes read-only `lab_aep_batch_diagnose` and `lab_aep_flow_run_status`. Diagnose with an exact batch ID or flow/run pair; preserve incomplete evidence and raw Adobe errors. Neither tool repairs source data or changes ingestion settings.

Focused endpoints support the same personal API key for Codex/Cursor and recommended Coworker v2; only legacy Coworker v1 forwards the signed-in Adobe IMS session. Endpoint coverage and current tool counts are listed in the MCP README. The Orchestrated Campaign dataset endpoint is read-only: status, eligibility validation, and job status; use General for governed preview and enablement. The entry endpoint is a capability directory and workflow recommender, plus `lab_load_toolset` to pull a domain toolset into the same session; it cannot connect, switch, proxy, or execute another MCP. **Client acceptance:** use directly configured focused or General connections rather than depending on dynamic tool loading. Start a new chat after tool-registration changes.

**Recommended Coworker v2 install:** add marketplace repository `adampadobe/AEP-Orchestration-Lab-v2`, ref `main`, **empty subdirectory**, and name `AEP-Orchestration-Lab-v2`. Save one personal Portal key as `aep_lab_mcp_key` under **App settings > Secrets > Your secrets**. Install `aep-lab-v2`: it supplies General plus eighteen focused connections and skill `aep-lab-profile-mcp-v2` with its full playbook. Do not configure each MCP separately. See [the onboarding guide](../../../docs/COWORKER_MARKETPLACE_V2.md) for key creation, verification, troubleshooting and optional v1 removal. The authoring package is `tools/coworker-marketplace-v2/`; the original repository root remains Claude-specific.

Coworker v2 names General, Decisioning, and Commerce Optimizer `lv2-all`, `lv2-dps`, and `lab-v2-aco`. Legacy v1 uses `lab-all`, `lab-dps`, and `lab-aco`. Framework context IDs and Claude/API-key names remain unchanged; directory `coworkerConnectionName` values can refer to v1, so select v2 by its matching endpoint. Keep short prefixes to preserve the 64-character qualified-tool-name budget. Start a new chat after updates; do not remove an existing install without authorization.

Configure in Codex or another API-key MCP client with a **single** header:

- `X-AEP-Lab-Mcp-Key` — required for all tools (including provisioning)

**Portal:** generate an MCP key per sandbox **without** completing workspace slug first. The MCP client completes foundations via **`lab_mcp_first_run_setup`** on first connect.

**Coworker v2:** install the marketplace plugin and save your personal Portal key only in Coworker's `aep_lab_mcp_key` personal secret. Every connection references it in `X-AEP-Lab-Mcp-Key`; v2 does not use IMS passthrough. Never request a key value in chat, embed it in manifests, or put it in the marketplace's GitHub-token field. Begin with `lab_mcp_access_info` and verify the intended principal and allowed sandbox.

Allowed sandboxes: Firestore **`mcpSandboxAllowlist/{keyId}`** per principal, or env fallback `apalmer`, `kirkham`. Verify with **`lab_mcp_access_info`**.

## Governed dataset/schema cleanup

Use the complete `/mcp` (`lv2-all` in Coworker v2; `lab-all` in v1), not the entry directory or a generic proxy. Compatible entry clients can load category `platform-cleanup`; Coworker requires the full endpoint and a new chat after release. Availability requires deploying both Firebase's cleanup function/rewrite and the MCP service through the normal ship workflow.

For one asset, the legacy sequence remains `lab_platform_asset_list` → exact-ID `lab_platform_asset_audit` → explicit confirmation and independent usage clearance → `lab_platform_asset_delete`. The new hard protection policy also applies to the legacy path; never use one-at-a-time deletes to bypass a blocked batch.

For multi-asset cleanup, use `lab_platform_cleanup_inventory` with explicit typed IDs, then `lab_platform_cleanup_plan`. The plan is exact-scope, 100-target maximum, principal/org/sandbox/state/policy bound, and expires after 15 minutes. Review the dependency order, blockers, coverage and protected baseline. `lab_platform_cleanup_apply` requires the plan ID, manifest digest, expected count, `confirmed:true`, `usage_cleared:true` after independent usage clearance, and `non_atomic_delete_acknowledged:true` after the colleague explicitly accepts the final-read-to-DELETE race; `lab_platform_cleanup_verify` is read-only recovery and never replays mutations.

**Supported batch DELETE adapters cover flows, datasets, tenant schemas, descriptors and connections/accounts.** Flow deletion requires a separately disabled flow and recognized terminal run statuses. Mapping-set/AJO-channel deletion remains unsupported, and external usage must be independently cleared. Reviewed architecture flow IDs protect renamed REL/Agentic flows in `apalmer`; the complete 28-flow REL baseline must be present. Apply executes serially with durable intent/results, fresh checks, org/sandbox batch coordination and GET 404 readback. Adobe does not document conditional DELETE, so no atomic concurrency guarantee is claimed. Stop on failure, uncertainty, expiry or the bounded execution window; never automatically retry or resume. Large plans may finish partially: verify, review a fresh remaining-ID plan and obtain new confirmation. This implementation requires both Function and MCP releases and refreshed client tool schemas before it is live; old-policy plans cannot be applied. Do not claim that a workbook batch is executable without a fresh unblocked plan.

Flow DELETE acceptance (200/202 or documented 204) is pending, not completed.
The backend polls the exact scoped GET every five seconds for up to 90 seconds,
shortened by expiry and execution budget, and requires GET 404 before recording
success or attempting the next mutation. `delete-finalizing` is not absence.
Timeout or unreadable/mismatched readback stops the batch as uncertain; use
read-only verify, never replay DELETE. An expired 15-minute receipt requires a
fresh plan and confirmation. Exclude already verified deletions from remaining
targets even when an older workbook still lists them.

Keep workbook inventories and batch-specific IDs in session artifacts, not shared MCP guidance or fixtures. A workbook verdict is not live ownership, Profile/Identity, active-run, or external-usage evidence. Review dependent campaigns even when draft or completed; do not infer permission to delete or rebuild them. Never import wildcard rows or later batches into an exact-ID plan. Keep protected Snowflake account `a0682068-80a4-4c97-842c-f2ab0eebc841`.

To pause enabled ingestion, use `lab_platform_flow_disable_plan` with 1–100
unique exact `flow_ids`, review its protected baseline and downstream impact,
then explicitly confirm `lab_platform_flow_disable_apply` with its receipt,
count, `confirmed:true`, `usage_cleared:true` and `ingestion_pause_acknowledged:true`.
This uses the documented bodyless POST `flows/{id}/action?op=disable`, with the
current etag, not PATCH state. It verifies disabled configuration, never requests
run cancellation or deletes/re-enables assets, and never retries/resumes mutations. Disable
and DELETE plans cannot be interchanged and share org/sandbox coordination.
`draining` is not cleanup-ready: use `lab_platform_cleanup_verify` for disabled
state and terminal runs, then obtain a separate fresh deletion plan and confirmation.
Keep the architecture-bound REL/Agentic flows protected until separately reviewed
migration/retirement evidence and an explicit protection decision exist.

Protected flow baselines ignore top-level version/etag/run-details churn only;
state, schedule, connections, mappings, nested spec versions and unknown
configuration still block drift. Full target fingerprints remain intact.
Dataset protection inspection does not require its schema to be deletable.
Schema deletion still requires verified organisation/container/namespace ownership,
and related inspection failures block affected manifest items explicitly.

## Governed Orchestrated Campaign dataset enablement

Use `/mcp/ajo-oc-datasets` for read-only inventory/status, Adobe eligibility validation, and owned enablement-job status. Use General (`/mcp`, `lv2-all` in v2) for preview and apply. The workflow is restricted to eligible `rel_` datasets and submits one dataset per Adobe request serially.

Preview the exact dataset IDs and review each eligibility result, existing-data warning, preflight ID, and generated confirmation phrase. Show the exact scope and phrase to the colleague; only explicit confirmation of that preview authorizes apply. Apply re-reads Catalog metadata and reruns validation before each write. Stop on failure or an uncertain submission; never retry automatically or infer that a request succeeded. Track returned batch/job IDs to completion. This changes dataset extension enablement only; it does not create dataflows, load data, or prove AJO campaign readiness.

## Governed AJO channel configuration drafts

Use `lab_ajo_channel_config_list` for the first page (up to 100) of all
configuration types, optionally filtered by an exact lowercase channel ID.
`lab_ajo_channel_config_get` reads one UUID and returns metadata plus field
shape only; it omits configuration values and credential-like fields.
`lab_ajo_web_channel_list` remains a Web-only compatibility tool.

After both the Firebase Function and General MCP releases and a client catalog
refresh, use `lab_ajo_web_channel_preview` for Web, or
`lab_ajo_channel_config_preview` for In-App (`inapp`), Content Cards
(`messagefeed`), and Code-Based Experience (`code`). The latter three support
only the directly tested web-platform payloads: all require an HTTPS page URL;
Content Cards and Code-Based Experience also require `location`; Code-Based
Experience additionally requires `format: "json"` (the only enabled format).
Query parameters
and fragments are rejected for these three channels. Mobile and `other`
platform combinations are not supported.

Show the exact preview and confirmation phrase. Apply only after explicit
confirmation with `lab_ajo_web_channel_apply` or
`lab_ajo_channel_config_apply`, matching the previewed channel. The scoped
receipt expires after 15 minutes and is single-use. Adobe readback must match
the requested channel, draft status, name, and configuration before success is
reported. These tools do not publish or activate configurations.

Use the corresponding Web or general channel status tool with the original
operation ID after an uncertain or unverified submission; reconcile with Adobe
and never replay the write automatically. The three non-Web payloads were
directly tested as drafts with HTTPS `example.com` values and successful
readback. These channel tools do not publish or activate configurations.

## Governed scheduled marketing campaign drafts

After both Functions and MCP releases and a fresh client catalog, use General's
`lab_ajo_campaign_draft_preview`, show the exact payload and confirmation
phrase, then use `lab_ajo_campaign_draft_apply` only after explicit confirmation.
It creates an empty regular scheduled marketing draft, ECID identity, all-profiles
audience, disabled schedule and no packages. It cannot publish, activate or send. Use `lab_ajo_campaign_draft_status` and reconcile with
Adobe after uncertainty; never automatically replay creation. Other campaign
types remain unverified.

After both releases and a fresh client catalog, `lab_ajo_campaign_validation`
reads one Adobe publish-validation response for an exact draft ID without
publishing. Review each finding's `report.additionalContext.errorLevel` and
pagination metadata; HTTP success does not prove readiness. Draft status can
change between reads. Campaign name search covers only one response page and
an absent result does not prove absence; audit a known exact ID directly.

After both releases, a code package or one message decision policy can be
prepared via `lab_ajo_campaign_package_preview` or
`lab_ajo_campaign_policy_preview`, followed by
`lab_ajo_campaign_attachment_apply` only after explicit confirmation and a
separate acknowledgement of the non-atomic final-read-to-write race. Another
user or API can publish the draft in that gap. Do not claim atomic protection,
edit a live campaign or retry an uncertain submission. Verify the asynchronous
workflow and exact readback through `lab_ajo_campaign_attachment_status`.
Only the tested scheduled marketing/code/message-policy shape is supported;
the package has no configured surface or content modifications and verification
does not establish campaign readiness. Web package and content-authoring write
contracts remain unverified. Activation and sending remain separate and unsupported.

## Framework knowledge (server-side — no manual retraining)

### Profile creation target (Snowflake-first)

`lab_generate_profile`, `lab_generate_profiles_batch`, and
`lab_preflight_profile_generate` default to `target:"snowflake"`. Ask for an
explicit industry (travel, fsi, retail, telecom, media, sports), confirm shared
email preferences and count, then preflight and generate. This writes the shared
base recipient parent first, followed by linked industry data in one transaction.
`REL.RECIPIENT` is its read-only view. AEP/AJO ingestion remains separate.
Preparation can add missing source/REL objects and nullable recipient columns;
non-travel dynamic tables refresh asynchronously. No Python runner or separate
enrichment call is needed for this seed path. Default batches return synchronously
(1–100); do not poll them as jobs. Run serially and never automatically retry
new-identity generation.

For **every AEP streaming/persona, UPS, event, decisioning or place/geo example
below**, explicitly add `target:"aep"` to `lab_generate_profile`,
`lab_generate_profiles_batch`, and `lab_preflight_profile_generate`.
AEP-specific options are rejected on the Snowflake default, not ignored.
Brand-scrape and geo-specific tools retain their existing AEP streaming behavior.
Read recipient IDs, parent/per-table counts and refresh status from seed responses.
After deploying this change, start a new MCP chat to refresh tool descriptions.

### New-profile acceptance and complete readback

Compare emitted writable fields with stored AEP Profile data by both Email and
ECID; include false booleans, arrays and numeric leaves. For dual-load, verify
one Snowflake CRM row with matching EMAIL, ECID and CRMID. Supported supplied persona values are preserved by the shared CRM contract;
missing operational values are generated separately. Inspect
source-specific batch mappings separately from merged Profile data. Readiness
and inlet acceptance alone do not prove storage. Historical failed records do
not block verified new-profile acceptance and need separate repair approval.

Non-travel `lab_snowflake_get_profile_bundle` supports registered `table_key`,
small `event_limit` pages and `event_offset`. Follow each table's `nextOffset`
until `hasMore` is false, and compare accumulated rows with `totalCount`;
legacy `count` remains the page count. Travel uses its separate readback path.

Earlier server builds failed to deliver SSE tool-list notifications. That
does not prove Coworker ignores delivered notifications. Current server
notification delivery is supported; host catalog refresh and automatic
restart recovery remain client-specific acceptance checks. Prefer directly
configured focused or General endpoints. Reinitialize after a lost-session
HTTP 404 and refresh the catalog without automatically replaying mutations.

Codex should call these **before** improvising lab conventions:

| Tool / resource | Purpose |
|-----------------|--------|
| **`lab_get_execution_framework`** | **criticalRules** at top + workflows, dataflow pattern, when to use generate vs update vs event |
| **`lab_get_industry_playbook`** | Per-industry persona paths, language/testProfile rules, dataflow manifest shape, failure_modes |
| **`lab_confirm_profile_generation`** | **Ask colleague first** — format rules, questions, prefs preview; `confirmed:true` persists base email + mobile |
| **`lab_confirm_generation_plan`** | Read-only preview of next scaled email (does not consume counter) |
| **`lab_preflight_profile_generate`** | Dry-run: sandbox config ready + what will be sent (testProfile, language, connection, format rules) without streaming |
| `lab://framework/overview` | Markdown execution overview (MCP resource) |
| `lab://framework/conventions` | Email, phone, testProfile, preferredLanguage, stitching rules |
| `lab://framework/industries/{industry}` | JSON playbook for one industry |
| `lab://framework/brand-scrape-offline` | Offline fallback workflow when crawl fails (403/bot protection) |

### Critical rules (always enforce)

1. **testProfile** — every generated profile is an AEP test profile. MCP defaults `test_profile:true` → POST `body.testProfile` → server sets root `testProfile` + mirrors `xdm:testProfile`. Opt out only with `test_profile:false` + `test_profile_override_reason`.
2. **preferredLanguage** — BCP-47 on `preferredLanguage` (root), `preferences.preferredLanguage`, and `personalEmail.language`. MCP randomize defaults `en-US` when missing. `profileStreamingCore.mirrorPreferredLanguageDemoSchema` dual-writes root + tenant.
3. **Preflight** — call `lab_sandbox_profile_config` or `lab_preflight_profile_generate` before first generate on a sandbox; industry Firestore doc must have `streaming.url`, `flowId`, `datasetId`, `schemaId`, `xdmKey`.
4. **Event identity** — after generate, pass **email + ecid** to `lab_send_profile_event`; `identityMap.ECID` primary, `Email` secondary; server adds `_demoemea.identification.core` automatically. Preflight: `lab_preflight_profile_event`.
5. **Event params only (never inject XDM)** — Coworker must use `lab_send_profile_event` / `lab_send_profile_events_batch` with tool params. Minimal default: `sandbox`, `email`, `ecid`, `event_type`, `channel`, `timestamp`. Governed rich opt-in: add `industry` plus optional flat `industry_fields`; the MCP allowlists fields, nests `public.{industry}.*`, and selects full XDM automatically. **Never** pass `view_name`, `view_url`, custom `xdm`, schema `$ref`s, mixin definitions, descriptors, tenant blobs, or raw `public`/`xdm_style` overrides.
6. **Portal event types** — `event_type` is **free text** (any string, same as Event tool). Datalist / `lab_send_retail_journey_events` commerce pack are optional suggestions. Multi-event: `lab_send_profile_events_batch` or `event_types[]` on `lab_prepare_demo_from_brand_scrape`.
7. **Shared generation counter** — Portal and MCP share Firestore `labProfileGenerationPrefs` per verified Firebase uid+sandbox. User-generated keys use their stored `principalUid`; Coworker IMS resolves the same UID from the active Portal enrollment. Verified MCP principals access Firestore directly through request-local identity context; caller-supplied UID headers are never trusted. **Call `lab_confirm_profile_generation` before first generate** — ask colleague to confirm base email + domain; then omit email on `lab_generate_profile` (or `use_stored_prefs:true`) to atomically reserve `<local>+DDMMYYYY-N@<domain>`. Custom emails **must** match `+DDMMYYYY-N` or MCP rejects with format guidance. **Brand scrape profile tools** use the same prefs by default — persona **names** overlay on attributes but **email never** comes from `homepage.{name}@domain`. Static **mobilePhone.number** comes from prefs. Configure via `lab_set_generation_prefs` or Profile Viewer base email field; changes are bidirectional.
8. **Brand scrape industry** — `lab_get_brand_scrape` / `lab_resolve_brand_scrape` expose `scrape_industry`, `lab_industry`, and `industry_source`. Profile tools (`lab_generate_profile_from_brand_scrape`, `lab_prepare_demo_from_brand_scrape`) **default to scrape-inferred `lab_industry`** for dual-stream generate (e.g. Food & beverage → `retail`, Travel & Hospitality → `travel`). **Never pass `industry` unless the user explicitly asks to override.** If `warnings` mention infra, call `lab_sandbox_profile_config` for that `lab_industry` (and `generic` when dual-stream).
9. **Decisioning Edge evaluate** — use `lab_decision_lab_config` then `lab_decisioning_edge_evaluate` (POST `/api/decisioning/edge-evaluate`, **not** `/api/aep`). Pass **email + ecid** from generate; ECID primary when both. Follow with `lab_explain_decision_response` and `lab_decisioning_resolve_treatment_name` for offer-item ids. Sandbox allowlist required.
10. **Decisioning catalog** — use allowlisted DPS proxies only: `lab_decisioning_catalog_schema` → `lab_decisioning_catalog_list` / `lab_decisioning_catalog_get` → `lab_decisioning_catalog_assess`. **offer-items** requires **x-schema-id** (Firestore `/api/catalog/config` or auto-detect). Never call `/api/aep` from MCP. Run **assess** before Edge evaluate demos.
11. **Brand scrape offline fallback** — when `lab_brand_scrape` returns `scrapeStatus: failed` or crawl is blocked (403/bot protection), **do not retry crawl in a loop**. Chain: **`lab_brand_scrape_brief`** → colleague runs external LLM or manual Chrome save-page + Image Eye → **`lab_brand_scrape_upload`** with `upload.zip_base64` (≤30 MB, ~40 files) → **`lab_poll_brand_scrape`** → optional **`lab_build_demo_website`**. Resource: `lab://framework/brand-scrape-offline`. Upload path matches Portal Options → HTML upload (Alan/kirkham sandboxes).
12. **Snowflake full profile readback** — **NEVER** tell the user to run Snowflake console SQL or raw Snowflake MCP `SELECT *` for dual-load verification. After `lab_generate_profile` with `dual_load_snowflake:true`, call **`lab_snowflake_get_profile_by_email`** (preferred) or **`lab_snowflake_query_profiles`** with `email=<same email>`. Response includes `profiles[].columns` with **all returned** AGENTIC_TRAVEL columns plus `createdAt` from `_RECORDCREATEDTIMESTAMP`. Supported supplied persona fields are preserved; missing operational fields are generated. This is not a mirror of every XDM path. Requires a user-generated MCP key or validated Adobe IMS Portal enrollment.
13. **Live Activity confirmation gate** — use **`lab_live_activity_list_templates`** → **`lab_live_activity_profile_context`** → **`lab_live_activity_preflight`**. Profile context returns the ECID recipient and, when present, suggests `live_activity_id` from **`liveActivityPushNotificationDetails.0.token`**. When a colleague supplies a campaign ID, call **`lab_live_activity_save_execution_state`** so the same per-user, per-sandbox value restores in the Portal UI; preflight also persists supplied execution IDs as a fallback. Ask only for `missingFields`; when ready, show the redacted summary and obtain explicit colleague confirmation before **`lab_live_activity_send`**. AJO unitary execution still uses **ECID** as the recipient. Never pass arbitrary payloads or claim the campaign asset is being edited.
14. **RTDB demo configuration is inspect → preview → confirm → apply** — use **`lab_demo_config_inspect`** first; **`lab_demo_config_preview`** with explicit changes or a complete `scrape_id`; show the diff; then **`lab_demo_config_apply`** only after explicit colleague confirmation. The Firebase API derives the workspace from the user-generated MCP key or independently validated Adobe IMS enrollment for the requested sandbox and creates a reversible revision. Coworker v2 sends the saved personal key; only legacy v1 forwards IMS. Never use the shared ops key, write raw RTDB JSON or change protected/uncatalogued paths.
15. **Audience deletion is list → audit → exact confirmation → single delete** — use **`lab_audience_list`** to find candidates, then **`lab_audience_audit`** for one exact `id`. Show sandbox, ID, name, dependencies/dependents and audit limitations; obtain explicit colleague confirmation of that exact ID + name before **`lab_audience_delete`**. Requires a user-generated MCP key or validated Adobe IMS Portal enrollment scoped to the same sandbox. Never use `/api/aep`, infer confirmation, or batch-delete.
16. **Cloud customer packages use one governed preview** — inspect `lab_demo_assets_inspect.customerLibrary` and classify every visible path as customer or shared. `lab_demo_customer_save` saves all selected files plus nine approved branding fields without touching live data. Prefer `lab_demo_customer_switch` for saved-revision restore, staged attachment replacements or scrape preparation. Resolve outgoing names and every missing branding field with the colleague; never invent them. Review every image, keep/delete path and RTDB change, then apply the single `preflight_id` with explicit confirmation and a request-bound idempotency key. After timeouts use `lab_demo_customer_operation`, not automatic retries. Legacy `lab_demo_assets_restore` restores image slots only, not complete customers.
17. **PDF preparation is inspect → preview/analyse → generate or publish → visually verify** — use **`lab_pdf_capabilities`** first. HTML should pass through **`lab_pdf_html_preview`** before **`lab_pdf_generate`**. Documents are previewed through the generated PDF link. Use a fresh idempotency key for each new PDF and reuse it only for an exact retry. Use **`lab_pdf_job_list`** to recover stored output. Analyse server templates before publishing; publication and archive require explicit confirmation. Never place PDF binary in model context or use the broad operational `X-PDF-API-Key`.
18. **Place context (profiles + events, map-ready)** — every generated profile carries `_<tenant>.profilePlaceContext` (lat/lon, city, regionCode, countryCode, neighborhood, lastSeenAt, source; geohash derived server-side). `lab_generate_profile` / `lab_generate_profiles_batch` accept `place_mode` (`featured` default = ten common areas: riyadh, dubai, london, new york, paris, tokyo, sydney, singapore, são paulo, mumbai; `global` = a real city anywhere on Earth, population-weighted from the 6,000+ city catalog; `area` = `place_area`) and `place_area` (featured key or any catalog city, e.g. `"Nairobi"`, `"Portland, US"`). Batches of **10+ auto-cluster** (`cluster_size` default 12, min k=10) so every cluster clears the k=10 hotspot suppression — the response returns `place_clusters`; pass `place_clustering:false` only for scattered points. Events: pass the profile's `place_context.city` as `place_area` on `lab_send_profile_event` / `lab_send_profile_events_batch` (top-level default for all steps, or per step), or an explicit `event_place` object — never hand-build `placeContext`. `lab_seed_geo_demo` seeds any featured area or catalog city and stamps the same point on the seeded profile and its event. Generated profile places mirror to Firestore `labGeoProfilePlaces` (5-dp, geohash7, neighborhood, 30-day TTL), which `lab_audience_geo_hotspots` reads; each hotspot's `label` is the most common `neighborhood` (district/POI) in that k≥10 cell, so set a meaningful `neighborhood` when you want named hotspots.

### How the lab executes

1. **Onboard** (new sandbox): `lab_sandbox_profile_config` → `lab_onboard_sandbox` (plan / execute / execute_all) until each industry Firestore connection has `streaming.url`, `flowId`, `datasetId`, `schemaId`, `xdmKey` and profile is enabled on the dataset. **HTTP API dataflows:** lab MCP creates schema/FGs/dataset; Coworker **dx-api** creates Flow Service connections + dataflow (see Workflow 4b).
2. **Generate**: `lab_generate_profile` POSTs to `/api/profile/generate` — streams XDM via per-industry HTTP API connections. **Non-generic industries dual-stream automatically:** step 1 `industry generic` (generic-owned paths), step 2 `industry travel|fsi|…` with `appendIfExisting` (industry-owned paths, same email/ECID). `randomize:true` builds correlated attributes in MCP `personaBuilder/` (mirrors Profile Viewer **Generate**). Pass partial `attributes` with `randomize:true` to merge overrides onto the randomized base (Portal parity: honor user-provided fields). Default `testProfile:true`.
3. **Update**: `lab_update_profile` — **full-snapshot stitch** only (fetch UPS → merge changes → stream ALL writable rows for that industry). Never minimal deltas.
4. **Events**: `lab_send_profile_event` appends ExperienceEvents via `/api/events/generator`. Minimal calls use `sandbox`, `email`, `ecid`, `event_type`, `channel`, `timestamp`. For travel/media/retail/etc. detail, add `industry` plus optional flat `industry_fields`; omit fields for safe defaults. The MCP builds the nested rich payload—never pass custom XDM, schema refs, mixins, tenant blobs, `view_name`, or `view_url`. **Identity**: pass email **and** ecid from `lab_generate_profile`. Default `target_id`: `lab-event-tool-edge`. Dry-run: `lab_preflight_profile_event`. Batch `events[]` supports the same governed industry fields per step.

### Test data conventions

#### Email scaler (Portal + MCP — shared Firestore counter)

Profile Generation in Profile Viewer and all MCP generate tools share **`labProfileGenerationPrefs`** per verified Firebase uid+sandbox (from a user key's `principalUid` or Coworker IMS Portal enrollment).

| Concept | Example | Notes |
|---------|---------|--------|
| **Base email** (stored) | `apalmer@adobetest.com` | Set via Profile Viewer base email field, `lab_set_generation_prefs`, or **`lab_confirm_profile_generation`** with `confirmed:true` |
| **Scaled profile email** (generated) | `apalmer+14072026-3@adobetest.com` | Pattern: **`<local>+DDMMYYYY-N@<domain>`** — today's date + daily counter **N** |
| **Mobile** (static) | `+447425627462` | E.164 from prefs; applied to every generated profile |
| **How to reserve** | Omit `email` on `lab_generate_profile` | Default `use_stored_prefs:true` atomically reserves the next shared counter; verified MCP principals use Firestore directly and the UI uses `POST /api/lab/generation-prefs/next-email` |

**Before first generate on a sandbox:** call **`lab_confirm_profile_generation`** — Codex reads `questionsForColleague` + `formatRules`, asks the colleague, then persists with `confirmed:true` + `base_email`. **`lab_mcp_first_run_setup`** and **`lab_prepare_demo_from_brand_scrape`** block the profiles step when prefs are missing and return the same confirm hints.

- **Email format (required)**: `<local>+DDMMYYYY-N@<domain>` — e.g. `apalmer+14072026-3@adobetest.com` (today's date + daily counter N). Legacy `travel.demo+001@adobetest.com` is **rejected** by MCP guardrails.
- **Base email**: stored in Firestore `labProfileGenerationPrefs` (Profile Viewer Profile Generation field or `lab_set_generation_prefs`). MCP `lab_generate_profile` **omits email** to auto-reserve the next counter value.
- **Mobile**: static E.164 from prefs — lab default **`+447425627462`** (visible in Portal + MCP responses).
- **segment_hint** (with `randomize:true`): travel `hotel_high_value` \| `hotel_reactivation` \| `active_flyer` \| `lapsed_flyer`; fsi `high_net_worth` \| `credit_rebuild`; retail `loyalty_vip` \| `cart_abandoner`.
- **active_flight** (travel, with `randomize:true`): `true` makes an upcoming (≤30 days) or in-the-air flight. That sets `individualCharacteristics.travel.flightBookings.activeFlight` to `"Yes"` and fills the `next*` leaves. `false` makes a completed trip: `"No"`, with `last*` leaves only. Omitting it picks at random. An explicit value overrides `active_flyer`/`lapsed_flyer`. Every travel persona also carries trip detail under `travelReservations.flightReservations.*`: airport names and cities, departure/arrival datetimes with local offsets, duration, `flightStatus`, `tripType`, the return leg, seat, bags and booking channel/date. The flag needs **Profile Travel v2** attached; provision step 2 creates and attaches it if missing.
- **Industry aliases**: `telco` / `telecommunications` → `telecom`; `public` → `generic`.
- **Known-profile events** (MCP / Event tool): after `lab_generate_profile`, capture **ecid** from response. Send with **both** email + ecid so `identityMap.ECID` is primary and `identityMap.Email` secondary; `_demoemea.identification.core` carries the same strings. See `lab_get_execution_framework` → `criticalRules.event_identity_stitch`.
- **Anonymous Edge** (Web SDK demos): `getIdentity` then `sendEvent` with `identityMap.ECID` **and** `_<tenant>.identification.core.ecid` (same ECID string). See `docs/ANONYMOUS_EDGE_DEMO_PATTERN.md`.
- **Profile Core v2 top-up**: travel sandboxes need `travelReservations.*` + `hotel.*` tenant leaves — provision step 2 runs ADD-only patch from `profileCoreV2Manifest.js`.

### Example prompt that needs zero manual context (v3.13+)

> Call **lab_get_execution_framework** (read criticalRules). **lab_confirm_profile_generation** for sandbox apalmer — show colleague format rules and next preview email. When confirmed, **lab_preflight_profile_generate** target aep, industry travel. If ready, **lab_generate_profile** target aep, sandbox apalmer industry travel, **omit email** (stored prefs), randomize true, segment_hint `hotel_reactivation`. Verify with **lab_get_profile** — email should be `+DDMMYYYY-N` scaled form.

### One-shot full demo prep (v3.14+ — confirm → scrape → profiles → events)

> Sandbox **apalmer**, customer site **https://example-brand.com**. (1) **lab_mcp_access_info**. (2) **lab_mcp_first_run_setup** if new key — if `readiness.generation_prefs.ready` is false, **lab_confirm_profile_generation** and ask colleague for base email (e.g. apalmer@adobetest.com), then `confirmed:true`. (3) **lab_resolve_brand_scrape** url — if `need_new_scrape`, one **lab_brand_scrape** with `include: { personas: true, segments: true, demoWebsite: true }`, `wait_for_complete: true`. (4) **lab_prepare_demo_from_brand_scrape** with `steps: { profiles: true, events: true }` — omit industry and email (scrape-inferred industry + stored prefs). (5) Open demo URL from `profileViewerDemoHref` / `lab_list_brand_scrapes`. (6) **lab_get_profile** + **lab_profile_activity** per scaled email (allow 30–60s UPS lag).

## Workflow 0c — Prepare the user-scoped RTDB for a customer demo

1. **Inspect before suggesting changes**

   > **lab_demo_config_inspect** sandbox apalmer — show current sections, ordinary values, editable paths and recommended brand fields.

2. **Preview explicit or scrape-derived changes**

   > **lab_demo_config_preview** sandbox apalmer scrape_id `{complete scrape id}` preset brand_and_industry — or pass explicit `changes: [{ path, value }]`. Never invent slogans or short names.

3. **Confirm and apply**

   > Show the before/after diff. After explicit colleague confirmation call **lab_demo_config_apply** with the returned `preflight_id`, `confirmed:true`, and a stable `idempotency_key`.

4. **Verify or restore**

   > Re-run **lab_demo_config_inspect**. To roll back, call **lab_demo_config_restore** first with `revision_id` and `confirmed:false`, show the restore diff, then call it again with the returned `preflight_id`, `confirmed:true`, and a new idempotency key.

## Image Hosting workspace backups and file preparation

After both Firebase and MCP releases and a client catalog refresh, General and
`/mcp/demo-prep` expose `lab_image_library_list`, `lab_image_backup_create`,
`lab_image_backup_list`, `lab_image_backup_status` and `lab_image_backup_browse`.
These use the **same private image backups as the UI**, not customer packages or
legacy five-slot revisions. They do not include RTDB branding.

- "List all folders and files in my published workspace with CDN URLs":
  `lab_image_library_list`; follow every `nextCursor`, including marker-only
  pages. Folder ancestors may repeat; the root is the verified workspace.
- "Back up all of my workspace and call it Flydubai": after explicit request/
  confirmation, `lab_image_backup_create` with `name`, `confirmed:true` and a
  unique `idempotency_key`. Includes nested files and empty folders without
  changing active assets. Queued/running does not mean complete.
- "Show backup progress": `lab_image_backup_status` with its exact `backup_id`
  or original `idempotency_key`. Do not create another backup after a timeout.
- "List my backups and show Flydubai's saved folders":
  `lab_image_backup_list`, follow pagination and disambiguate duplicate names,
  then `lab_image_backup_browse` with an exact ID and optional relative folder.
  Only request `include_previews:true` when needed; URLs expire after 15 minutes.

- For exact restore, preview `lab_image_backup_restore` with the exact ID, show
  deletions and obtain explicit confirmation; submit its preview ID/token,
  workspace and a unique request key. It queues a whole-workspace replacement,
  saving a recovery backup first. Track `lab_image_operation_status`; never
  replay uncertain work.
- `lab_image_upload` stages small file bytes or returns a 15-minute signed
  multipart transfer form for files up to 32 MiB. Keep-filename accepts other
  file types; auto mode accepts images and ZIP image entries. PNG conversion
  is optional, GIF is preserved and animation-losing conversion is rejected.
  Follow per-file errors; client attachment-transfer capability for Coworker
  and Copilot remains unverified. Never pass a remote local path.
- Create folders with `lab_image_folder_create`: first preview the exact
  lowercase workspace-relative path; create parent paths first. The confirmed
  apply writes a public empty-folder marker, not a file.
- For multiple files, call `lab_image_publish_batch_preview` with 1–20 staged
  items. Review every destination; a partial preview produces no batch receipt.
  Then call `lab_image_publish_batch_apply` only after explicit confirmation
  with the exact batch ID, all preview IDs/tokens, confirmation phrase and
  workspace. It queues independent durable operations, not one atomic batch;
  inspect every operation and expect partial submission outcomes.
- Preview `lab_image_publish`, `lab_image_replace`, or `lab_image_rename`,
  review exact URLs and obtain explicit confirmation before applying the receipt.
  Replacement preserves the URL; physical rename changes it. Replacement/rename
  save a full recovery backup. Inspect original operation status after timeout.

Do not redirect a UI backup ID into customer-package restore, treat a signed
saved image as a public CDN URL, or claim these tools are live before release.

## Firefly generated-image publishing

After both the Firebase and MCP releases and a fresh client catalog, Firefly
generation tools persist returned job IDs against the submitting MCP key ID.
Use `lab_firefly_job_get` for fresh status by ID without passing an Adobe URL;
it cannot read another principal's mapping. If persistence fails, use the
returned Adobe status URL with `lab_firefly_job_status` as a fallback.

`lab_firefly_publish_preview` accepts 1–5 Firefly image job IDs, reads fresh
status and downloads each successful output server-to-server from trusted HTTPS
storage hosts (maximum 32 MiB each). It stages private bytes in Image Hosting
and returns a create-only batch preview; this step does not publish public
files. Review all CDN destinations, then separately confirm
`lab_image_publish_batch_apply`. If staging partially fails, reuse successful
stage IDs with `lab_image_publish_batch_preview`; do not redownload or
regenerate successful outputs automatically. Batch applies are independently
durable and may be partial; inspect every operation status after submission.

## Workflow 0d — Prepare stable customer images and saved-customer restore

1. **Inspect and classify**

   > **lab_demo_assets_inspect** sandbox apalmer — review `customerLibrary` inventory, RTDB branding, drift and saved revisions. Classify all visible files with `customer_paths` / `shared_paths`. Ask the colleague for the outgoing customer name if unknown or disputed.

2. **Save the current customer in the cloud**

   > **lab_demo_customer_save** sandbox apalmer customer_name `{name}`, scope arrays, confirmed `false`. Show the preview; after confirmation call it with returned `preflight_id`, `confirmed:true` and an idempotency key. Active URLs/config remain unchanged.

3. **Prepare the next customer**

   > Stage supported attachment bytes with **lab_demo_customer_upload** (8 MiB maximum); do not send local paths. Use **lab_demo_customer_switch** with `customer_name`, `backup_customer_name`, scope arrays, `replacements:[{rel_path,stage_id}]` and explicit brand `changes`. Alternatively supply `scrape_id` for classified five-slot images plus the full-library package; resolve missing brand fields explicitly. Show all signed previews, kept/deleted paths and RTDB diffs. After confirmation apply the single `preflight_id` with `confirmed:true` and a new idempotency key. Do not report ready without `verified:true`; check `publicDeliveryVerified` separately and warn about downstream image caches.

4. **Restore a previous customer**

   > Take `revisionId` from `customerLibrary.revisions` (follow `nextCursor` for more). Call **lab_demo_customer_switch** with `revision_id`, confirmed `false`, scope arrays and outgoing `backup_customer_name`; review images, deletions and branding, then confirm the single preflight. The outgoing customer is backed up automatically. Do not confuse these revisions with legacy five-slot image revisions.

5. **Handle an interrupted request**

   > **lab_demo_customer_operation** with the original `operation_id` or `idempotency_key`. Historical success can be superseded (`verified:false`). Recovery requires an operation ID, explicit confirmation and five-minute safety delay; unknown external edits require manual reconciliation. Never retry mutations automatically.

**Focused Coworker v2 config:** name `lab-v2-demo`, URL ending `/mcp/demo-prep`, using the marketplace's personal-secret header `${user_secrets.aep_lab_mcp_key}`. No separate server or key entry is needed.

**Focused PDF Coworker v2 config:** name `lab-v2-pdf`, URL ending `/mcp/pdf`, using the same personal secret. See `docs/COWORKER_PDF_PREP_MCP.md` for copy-ready workflows, limits, and prompts.

## Workflow 0a — Confirm email format before first generate

1. **Preview format + prefs**

   > Call **lab_confirm_profile_generation** for sandbox `apalmer`. Read `questionsForColleague` and `formatRules` back to the user.

2. **Colleague confirms base email**

   > If prefs empty: ask "What base email should we use (e.g. apalmer@adobetest.com)?" Then **lab_confirm_profile_generation** with `confirmed:true`, `base_email` from colleague, optional `mobile_phone`.

3. **Generate without email**

   > **lab_generate_profile** target aep, sandbox apalmer industry travel, randomize true — **omit email** so MCP reserves `apalmer+DDMMYYYY-N@adobetest.com` from shared counter.

## Workflow 0 — Check MCP access

> Call **lab_mcp_access_info**. Report keyId, allowed sandboxes, principal label, and allowlist source.

## Workflow 0b — First-run foundations (new sandbox / new key)

Run **once** after connecting Codex — replaces Portal workspace-slug gate before key generation. **`lab_mcp_first_run_setup`** reports `readiness.generation_prefs` — when `ready:false`, run **Workflow 0a** (`lab_confirm_profile_generation`) before any generate or **`lab_prepare_demo_from_brand_scrape`** profiles step.

> Call **lab_mcp_access_info**, then **lab_mcp_first_run_setup** with sandbox `prisacar`, workspace_slug `prisacar`, first_name, last_name, and adobe_email if not already on the MCP key principal. Summarize checklist (workspace profile, RTDB ldapSlug, sandbox infra, event targets, **generation prefs**). If `generation_prefs.ready` is false, **lab_confirm_profile_generation** before generate. If `notReadyIndustries` is non-empty, run **lab_onboard_sandbox** mode=plan.

Example (user on sandbox **prisacar**):

> After connecting MCP, call **lab_mcp_first_run_setup** for sandbox **prisacar** with **workspace_slug** **prisacar**, **first_name** Priya, **last_name** Sacar, **adobe_email** prisacar@adobe.com. Report what is ready vs needs Portal or **lab_onboard_sandbox**.

## Workflow 1 — Check infra → generate travel profile → lookup

1. **Check infra readiness**

   > Use lab_profile_infra_status for sandbox apalmer and industry travel. Summarize whether streaming is configured.

2. **Generate one randomized profile**

   > Call lab_generate_profile target aep, with sandbox apalmer, industry travel, **omit email** (stored prefs), randomize true.

3. **Lookup by email**

   > Use the scaled email returned from generate. Call lab_lookup_profile with sandbox apalmer, namespace email, identifier `<email from generate response>`. Summarize key travel attributes.

## Workflow 1b — Snowflake readiness + dual-load travel (v3.25+)

Requires **a user-generated MCP key or validated Adobe IMS Portal enrollment** (Profile Viewer → MCP servers). Ops shared key returns `MCP_USER_KEY_REQUIRED`.

**Roles:** **AEP** = behavioral intent (events, segmentation, travel persona paths). **Snowflake** = operational CRM (bookings, LTV, holiday history, preferences). Dual-load reuses **EMAIL** and **ECID**, with **CRMID** allocated/reused by Snowflake. Supported supplied persona fields follow `snowflakePersonaContract.js`; missing operational fields are generated. Verify CRMID projection into AEP separately.

1. **Check Snowflake config**

   > **lab_snowflake_config** sandbox apalmer — if `hasCredential` is false, colleague saves key pair in Profile Viewer → Profile generation – Snowflake.

2. **Test connection**

   > **lab_snowflake_test_connection** sandbox apalmer — expect Snowflake version or NETWORK POLICY hint with static IP **34.58.81.28**.

3. **Industry catalog (v3.22+)**

   > **lab_snowflake_industry_catalog** sandbox apalmer industry travel — review `dualLoadTarget` (`AGENTIC_TRAVEL_PROFILE_CUSTOMER`), `phaseTables`, and `tableCheck`. Optional **lab_snowflake_table_structure** phase phase1|phase2|phase3 for column metadata (no arbitrary SQL).

4. **Dual-load generate**

   > **lab_confirm_profile_generation** → **lab_generate_profile** target aep, sandbox apalmer industry travel randomize true segment_hint hotel_reactivation **dual_load_snowflake true** — **omit email** so Firestore reserves `<local>+DDMMYYYY-N@domain>` once for AEP + Snowflake; save email, ecid, snowflake.crmId. Snowflake row uses **crm_generate** mode (full CRM columns populated — LIFETIMEVALUE, LASTHOLIDAYDESTINATION, PREFERREDCABINCLASS, etc.). Legacy **dual_load_snowflake_mode mirror** maps AEP attributes only (CRM columns stay empty/default).

5. **Batch dual-load (optional)**

   > **lab_generate_profiles_batch** target aep, sandbox apalmer industry travel count N use_stored_prefs true dual_load_snowflake true — each profile reserves the next counter via `next-email` before AEP generate + Snowflake INSERT.

6. **Verify**

   > **lab_get_profile** + **lab_snowflake_get_profile_by_email** sandbox apalmer email `{email from generate}` — read `profiles[0].columns` (all returned fields including LIFETIMEVALUE and holiday fields) and `createdAt`. Do **not** use Snowflake console SQL.

**Example Coworker prompt (full Snowflake row by email):**

> After dual-load generate, call **lab_snowflake_get_profile_by_email** sandbox apalmer email `{email from lab_generate_profile}`. Summarize every column in `profiles[0].columns` — confirm CRM fields (LIFETIMEVALUE, LASTHOLIDAYDESTINATION, CUSTOMERSEGMENT) are populated, not zero/null. Confirm `createdAt` matches `_RECORDCREATEDTIMESTAMP`. Do not ask me to run SQL in Snowflake.

**Snowflake-only batch (`lab_snowflake_generate_base_profiles`)** — default `use_generation_prefs:true` shares the same Firestore counter as Profile Viewer (not the legacy `adamp.adobedemo+DDMMYYYY+N@gmail.com` Snowflake scan). Pass `use_generation_prefs:false` only for Agentic legacy demos.

## Workflow 1c — Snowflake travel governed provision (v3.23+)

Requires a user MCP key or validated Adobe IMS Portal enrollment, plus a Snowflake credential. Full generate/enrich need **AGENTIC_TRAVEL_RUNNER_URL** on Cloud Functions (`runner.configured` from **lab_snowflake_industry_catalog**).

1. **Catalog + connection**

   > **lab_snowflake_config** → **lab_snowflake_test_connection** → **lab_snowflake_industry_catalog** sandbox apalmer industry travel.

2. **Validate proposal (read-only)**

   > **lab_snowflake_validate_proposal** sandbox `{colleague sandbox}` recipe_id travel.all.v1 — or count 5 event_types ["website","booking","mobile"] for generate/enrich.

3. **Provision dry_run then execute**

   > **lab_snowflake_provision** sandbox `{colleague sandbox}` industry travel recipe_id travel.all.v1 dry_run true — show all fully qualified targets and plannedStatements. After explicit colleague confirmation, call the same tool with dry_run false, confirmed true, and the returned preview_fingerprint unchanged.

   Creates all **16 travel tables**: the original 14 profile/event tables plus booking segments and ancillaries. It uses the colleague's own saved connection, with exact portable DDL. Omitted dry_run defaults to preview for this recipe. A changed connection or recipe requires a fresh preview. Their database/schema must already exist and their role needs USAGE, CREATE TABLE, SELECT/INSERT, plus UPDATE for booking-detail MERGE. No grants, schema creation, replacement, or migration of existing incompatible tables. Do not share credentials or infer another user's connection.

   Preinstalled Agentic tables: **lab_snowflake_provision** recipe_id travel.agentic_all.preinstalled.v1 dry_run true (existence check only; no CREATE DDL).

   To capture an existing travel schema for a reviewed provisioning recipe, call
   **lab_snowflake_table_structure** for each of phase1, phase2, phase3 with
   **include_ddl:true**. This reads exact `GET_DDL` metadata through the caller's
   saved connection; it does not select customer rows or change tables. The
   ordinary structure text omits numeric precision/scale and is not a faithful
   DDL export. Review `tableDefinitions` before checking definitions into the
   recipe registry. Never execute the exported `CREATE OR REPLACE` text directly,
   share credentials, or imply another user's connection is accessible.

4. **Generate full phased data**

   > **lab_snowflake_generate_full** sandbox apalmer count 5 — only after confirming count and shared preferences. Inspect runner readiness first; missing runner configuration returns 501/`RUNNER_NOT_CONFIGURED`, not a successful seed.

5. **Query + enrich**

   > **lab_snowflake_query_profiles** limit 10 → identify the exact approved CRM rows → **lab_snowflake_enrich_profiles** for those rows with event_types ["hotel","loyalty"]. Run serially; inspect state before any separately approved retry.

## Workflow 1d — Snowflake non-travel event enrichment (v3.27+)

FSI, retail, telecom, media, and sports each have one CRM profile table, four event tables, and one enrichment profile table. All rows share **EMAIL**, **ECID**, and **CRMID**.

1. Preview and provision all six tables idempotently:

   > **lab_snowflake_provision** sandbox `{colleague sandbox}` industry retail recipe_id retail.all.v1 dry_run true — show target + plannedStatements, obtain colleague confirmation, then dry_run false confirmed true preview_fingerprint `{unchanged fingerprint from preview}`.

2. Generate a dual-load profile and opt into activity generation:

   > **lab_generate_profile** target aep, sandbox apalmer industry retail randomize true dual_load_snowflake true snowflake_enrichment true

   `snowflake_enrichment` defaults false for backward-compatible latency. Optionally pass `snowflake_event_types`; omit it for all five retail tables.

3. Validate the joined result without raw SQL:

   > **lab_snowflake_get_profile_bundle** sandbox apalmer industry retail email `{generated email}` event_limit 25

4. Re-running enrichment **serially** skips completed tables by deterministic `GENERATIONID`. Each table's chunks commit together or roll back on failure. Never run concurrent enrichment of the same profiles; inspect the target before retrying if rollback itself fails.

Use the corresponding `{industry}.all.v1` recipe and manifest event keys for fsi, telecom, media, or sports. Travel continues to use its Python runner.

**Snowflake-only UI parity:** after confirming shared email preferences and the requested count, call **lab_snowflake_generate_base_profiles** with explicit `industry` (`travel`, `fsi`, `retail`, `telecom`, `media`, or `sports`) and `count`. This uses the UI's governed CRM batch generator, not legacy `BASE_PROFILES`, and returns `profiles` containing email/ECID/CRMID for **lab_snowflake_enrich_profiles**. Pass only those identity selectors and manifest event keys. It does not stream into AEP. For travel use generate-full to populate every phase, or CRM generation plus runner enrichment for selected activity.

All six industries have checked-in creation recipes matching their UI catalog: **travel 16**, **each other industry 6**. Verify the same UID+sandbox connection, explicit database/schema, network access, grants, and catalog readiness before generating. Confirm a small sample first, then scale within tool count/rate limits. Enrichment commits non-travel table chunks together; run same-profile enrichment serially. Profile generation creates new identities and must not be automatically retried. Realistic rules may produce no rows for particular types (e.g. sports betting for a non-bettor); do not fabricate activity merely to fill every table.

### Existing-person extension without a new seed

Read `lab_get_execution_framework` workflow `extend_existing_person`. Resolve
the authoritative AEP Email and ECID, then call `lab_snowflake_create_profile`
with that exact pair and selected industry. Capture its allocated/reused CRMID
and recipientId; do not call a new-person seed. Duplicate ECIDs and conflicting
emails fail explicitly. Reuse preserves the existing CRM persona and consumes
no CRM sequence block. For non-travel, enrich the exact approved identity
serially and verify complete source bundles plus actual downstream XDM/REL
storage, keys and `record_updated` versions.

Sports attendance enrichment requires the existing reviewed REL event catalog;
attendance/catalog changes commit atomically, and serial replay reconciles
catalog gaps from stored attendance. The six-table source recipe alone does not
create that catalog. For Snowflake-first people, wait until their existing
Profile-enabled flow makes the same ECID visible before `lab_update_profile`.
Do not regenerate around ingestion lag or silently change parent industry/consent.

## Workflow 1f — Governed Snowflake workspace and FSI REL maintenance

Use the signed-in user's existing saved lab Snowflake connection. Check it with
**lab_snowflake_config** and **lab_snowflake_test_connection** for the same
sandbox before workspace operations. Do not select or inspect legacy local key
files or copy credentials into prompts, skills, or repository files. A healthy
connection alone does not grant workspace access: an administrator-managed
`snowflakeWorkspacePolicies` document is also required, and MCP cannot change
that policy.

The policy's default `schema` must remain the saved connection's schema
(`AEP_SCHEMA` for this FSI workflow); explicitly set `allowedSchemas` to
`["AEP_SCHEMA", "REL"]`. Backward-compatible policies without this property
allow only their default schema. Check **lab_snowflake_capabilities** for the
effective list, then inspect metadata with **lab_snowflake_objects_list**
(`kind: tables`, `schema: REL`) and **lab_snowflake_object_describe** for each
target. The policy list only scopes metadata and typed operations; arbitrary
read SQL remains bounded by the actual Snowflake role, so never rely on the
metadata filter as a SQL security boundary.

After both the Firebase Function and MCP server changes are released, the only
supported `CREATE OR REPLACE` is the fixed
`replace_fsi_dynamic_table` change operation for the exact targets
`<database>.REL.REL_FSI_ACCOUNT`, `REL_FSI_CARD`, and
`REL_FSI_TRANSACTION`. It compiles each definition from
`functions/sql/rel/20_fsi.sql`, includes `COPY GRANTS`, and accepts no
caller-supplied SQL. Before preview, inspect the live definitions, grants,
dependencies and ingestion state; replace one target at a time through
**lab_snowflake_change_preview** and the Portal's Firebase-authenticated review
and approval panel. Show the exact preview SQL and non-transactional warning;
never apply an unreviewed preview, infer approval from a general request, or
automatically retry an uncertain outcome. Readback confirms metadata only;
check asynchronous refresh and dependent outputs separately before declaring
the migration complete. This operation does not authorize changes to any
other dynamic table or Snowflake object.

## Workflow 1e — AJO Live Activity customer test (v3.29+)

Live Activity sends are important external actions. They require a user-generated MCP key or validated Adobe IMS Portal enrollment, an allowlisted sandbox, a customer template, preflight, and explicit colleague confirmation.

1. Find a customer template:

   > **lab_live_activity_list_templates** sandbox apalmer customer "Etihad"

2. Resolve the recipient:

   > **lab_live_activity_profile_context** sandbox apalmer identifier `{profile email}` namespace email

   The result supplies the **ECID** used as `recipients[0].userId` and, when present, a suggested **Live Activity ID** from `liveActivityPushNotificationDetails.0.token`. Use that suggestion unless the colleague explicitly overrides it.

3. Preflight:

   When the colleague supplies the campaign ID, persist it to the shared Portal state:

   > **lab_live_activity_save_execution_state** sandbox apalmer campaign_id `{campaign UUID}`

   Then preflight; `live_activity_id` may be omitted when profile context found the token:

   > **lab_live_activity_preflight** sandbox apalmer template_id `{id}` identifier `{email}` campaign_id `{campaign UUID}` event update variables `{...}`

   If `ready:false`, ask the colleague only for `missingFields`, then preflight again. Never invent campaign, Live Activity, or template-variable values.

4. Confirm and send:

   Read back customer, template, campaign, masked recipient, event, and Live Activity ID from the ready summary. After explicit confirmation:

   > **lab_live_activity_send** sandbox apalmer preflight_id `{id}` confirmed true idempotency_key `{stable retry key}`

5. Verify:

   > **lab_live_activity_list_runs** sandbox apalmer limit 10

Create customer templates with **lab_live_activity_upsert_template**. Use `validate_only:true` first, then save. `variable_definitions[]` paths must stay inside APS `attributes`, `content-state`, or `alert`; those definitions drive Coworker's missing-information questions. User templates are scoped to `principalUid + sandbox` and mirrored to the Portal Live Activities saved list.

### Legacy table proposals (read-only)

> **lab_snowflake_validate_proposal** sandbox apalmer industry retail proposed_tables ["RETAIL_PROFILE_CUSTOMER","RETAIL_EVENT_PURCHASE"] — this legacy input is read-only. Use retail.all.v1 for governed creation; arbitrary names are not executable recipes.

## Workflow 2 — Hotel segment personas (travel)

1. **Reactivation segment**

   > lab_generate_profile: target aep, sandbox apalmer, industry travel, omit email, randomize true, segment_hint hotel_reactivation.

2. **High-value segment**

   > lab_generate_profile: target aep, sandbox apalmer, industry travel, omit email, randomize true, segment_hint hotel_high_value.

3. **Batch seed for segments**

   > lab_generate_profiles_batch: target aep, sandbox apalmer, industry travel, count 10, use_stored_prefs true, randomize true, segment_hint hotel_reactivation, delay_ms 800. Poll lab_batch_job_status until complete.

## Workflow 2b — FSI segment personas (Phase 3.1)

1. **High net worth**

   > lab_generate_profile: target aep, sandbox apalmer, industry fsi, omit email (confirmed stored prefs), randomize true, segment_hint high_net_worth.

2. **Credit rebuild**

   > lab_generate_profile: target aep, sandbox apalmer, industry fsi, omit email (confirmed stored prefs), randomize true, segment_hint credit_rebuild.

3. **Batch seed FSI segments**

   > lab_generate_profiles_batch: target aep, sandbox apalmer, industry fsi, count 10, use_stored_prefs true, randomize true, segment_hint credit_rebuild, delay_ms 800. Poll lab_batch_job_status.

## Workflow 2c — Retail segment personas (Phase 3.1)

1. **Loyalty VIP**

   > lab_generate_profile: target aep, sandbox apalmer, industry retail, omit email (confirmed stored prefs), randomize true, segment_hint loyalty_vip.

2. **Cart abandoner**

   > lab_generate_profile: target aep, sandbox apalmer, industry retail, omit email (confirmed stored prefs), randomize true, segment_hint cart_abandoner.

3. **Batch seed retail VIP cohort**

   > lab_generate_profiles_batch: target aep, sandbox apalmer, industry retail, count 25, use_stored_prefs true, randomize true, segment_hint loyalty_vip.

## Workflow 3 — Get profile → discuss changes → full-snapshot update

Profile Viewer streams **full writable snapshots** per industry dataflow — not minimal deltas. The MCP mirrors this.

1. **Get profile with metadata**

   > Use lab_get_profile for sandbox apalmer, namespace email, identifier `{existing profile email}`. Summarize writable industries and key attributes.

2. **Discuss changes with the user**

   > Propose attribute_changes as dot-path / value pairs (e.g. person.name.firstName, loyalty.points). Confirm industry dataflow (travel, generic, etc.).

3. **Update with full stitch**

   > Call lab_update_profile: sandbox apalmer, industry travel, email `{existing profile email}`, attribute_changes [{ path: "person.name.firstName", value: "Alex" }]. Explain that the server merged into the full writable snapshot before POST /api/profile/update.

4. **Verify**

   > Call lab_get_profile again and confirm the changed fields.

## Workflow 4 — Switch sandbox / onboard new sandbox

When Codex switches to a sandbox that has no Firestore connection docs, generate/update will fail until infra is provisioned.

1. **Assess config**

   > Use lab_sandbox_profile_config for sandbox apalmer. Summarize ready vs notReadyIndustries and next_action per industry.

2. **Get onboarding plan**

   > Use lab_onboard_sandbox with sandbox apalmer, mode plan. List the ordered steps.

3. **Execute one industry (sync)**

   > Use lab_onboard_sandbox with sandbox apalmer, mode execute, industry travel. Wait for completion, then repeat for other not-ready industries.

3b. **HTTP streaming dataflow (Adobe Coworker `dx-api` handoff — when connection missing)**

   Lab MCP creates **schema, field groups, and dataset** (`lab_provision_profile_infra_step` steps `createSchema`, `attachFieldGroups`, `createDataset`) and can **enable Profile** (`lab_enable_profile`). It does **not** create Flow Service entities. This Codex setup has no `dx-api` connector, so hand this step to Adobe Coworker or perform the Flow Service API calls manually.

   > Call **lab_profile_infra_status** for sandbox **apalmer** industry **travel**. If schema/dataset exist but `missing_steps` includes `save_http_streaming_connection`, use **dx-api** (Flow Service) to create: (1) base connection, (2) source connection mapped to schema **`schemaId`**, (3) target connection to dataset **`datasetId`**, (4) dataflow named **`AEP Lab - Travel Profile - Dataflow`**. Header **`x-sandbox-name: apalmer`**. After the flow exists, Profile Viewer → Travel profile generation → **Fetch URL & Flow ID** → **Save connection**. Verify with **lab_sandbox_profile_config**.

   Full reference: `docs/COWORKER_HTTP_STREAMING_FLOWS.md` and **`lab_get_execution_framework`** → `workflows.http_streaming_dx_api`.

4. **Execute all industries (async, Phase 3)**

   > lab_onboard_sandbox: sandbox apalmer, mode execute_all. Poll lab_batch_job_status with job_id every 15s until completed. Report per-industry results.

5. **Ops note for new colleague sandboxes**

   > Ops seeds Firestore mcpSandboxAllowlist/{keyId} or updates AEP_LAB_MCP_ALLOWED_SANDBOXES — see README. Codex verifies with lab_mcp_access_info.

## Workflow 4b — HTTP streaming via dx-api (profile generation)

Use when **`lab_sandbox_profile_config`** shows infra ready (schema + dataset) but **`save_http_streaming_connection`** or missing `streaming.flowId` / `streaming.url`.

**Lab MCP handles:** schema shell, field groups, Profile-enabled dataset, Profile union (`lab_enable_profile`).

**Coworker dx-api handles:** Flow Service HTTP API ingestion (no dedicated lab MCP tool).

1. **Provision catalog objects**

   > lab_provision_profile_infra_step sandbox prisacar industry travel step createSchema — then attachFieldGroups, createDataset. lab_enable_profile sandbox prisacar industry travel.

2. **Collect IDs for dx-api**

   > lab_profile_infra_status sandbox prisacar industry travel — note schemaId, datasetId, xdmKey, naming.httpDataflow (e.g. AEP Lab - Travel Profile - Dataflow).

3. **Create flow (dx-api prompt — paste into Coworker)**

   > Using **dx-api** and sandbox **prisacar**, create an HTTP API streaming dataflow for profile ingestion: resolve HTTP API connectionSpec, POST base connection, POST source connection (schema **{schemaId}**), POST target connection (dataset **{datasetId}**), POST flow named **AEP Lab - Travel Profile - Dataflow**. Return flowId and DCS inlet URL.

4. **Save connection + verify**

   > Profile Viewer Travel profile generation → Fetch URL & Flow ID → Save connection. Then lab_sandbox_profile_config sandbox prisacar — travel should be ready. lab_preflight_profile_generate target aep → lab_generate_profile target aep; verify stored fields by Email and ECID.

Per-industry dataflow names: `AEP Lab - {Industry} Profile - Dataflow`. See `docs/COWORKER_HTTP_STREAMING_FLOWS.md`.

## Workflow 5 — Profile activity narration

1. **Events + channels**

   > Use lab_profile_activity for sandbox apalmer, identifier `{existing profile email}`. Read the narration field and summarize for the user (event count, active channels).

2. **Optional audiences**

   > Re-run lab_profile_activity with include_audiences true if audience membership matters for the demo.

## Workflow 5b — Generate → event → verify (canonical chain)

Mirrors Profile Viewer **Event tool** identity rules (`eventEdgeService.buildXdm`).

1. **Generate profile and capture ECID**

   > lab_generate_profile: target aep, sandbox apalmer, industry travel, omit email (confirmed stored prefs), randomize true. **Save ecid from the response.**

2. **Optional preflight (no send)**

   > lab_preflight_profile_event: sandbox apalmer, email `{email from generate}`, ecid from step 1. Confirm identityMap + target_id lab-event-tool-edge.

3. **List event targets**

   > lab_list_event_targets for sandbox apalmer. Pick target_id (default **lab-event-tool-edge**).

4. **Send event (email + ecid + params only — no XDM)**

   > lab_send_profile_event: sandbox apalmer, email `{email from generate}`, ecid from step 1, target_id lab-event-tool-edge, event_type transaction, channel web.

5. **Verify**

   > lab_profile_activity for sandbox apalmer, identifier `{email from generate}`. Confirm event count increased (allow UPS lag 30–60s).

## Coworker event send recipe (intent demos)

**Problem:** Coworker agents sometimes inject full XDM schema/mixin definitions into event payloads — Edge rejects them. **Fix:** use MCP tool params only; the lab server builds minimal XDM.

### Server-built minimal shape (reference)

When you pass `event_type`, `channel`, `email`, and `ecid`, the backend produces Edge interact XDM like:

```json
{
  "event": {
    "xdm": {
      "identityMap": {
        "ECID": [{"id": "<ecid>", "primary": true}],
        "Email": [{"id": "<email>", "primary": false}]
      },
      "_id": "<timestamp-ms>",
      "eventType": "donation.made",
      "timestamp": "2026-07-15T18:41:26.946Z",
      "interactionDetails": { "core": { "channel": "web" } }
    }
  }
}
```

The server also adds `_demoemea.identification.core` (ecid + email mirror) and a default orchestration `eventID` — **do not** construct these in prompts.

### Multi-event intent flow (profile + events)

1. **Generate profile** — capture `email` + `ecid` from response:

   > lab_generate_profile target aep, sandbox apalmer industry generic randomize true — save email and ecid.

2. **Optional preflight** (no send):

   > lab_preflight_profile_event sandbox apalmer email {email} ecid {ecid} event_type donation.made channel web — inspect `generatorPostBody`, not hand-built XDM.

3. **Send multiple simple events** (params only; one `POST /api/events/generator` per event, ~800ms apart):

   > lab_send_profile_events_batch sandbox apalmer email {email} ecid {ecid} channel web event_types ["donation.made", "web.webPageDetails.pageViews", "transaction"]

   Per-step `ok:true` means Edge accepted the event. For `lab-event-tool-edge`, `eventId` in results is **null** — use `requestId` instead. This is not a failure.

4. **Verify** (30–60s UPS lag):

   > lab_profile_activity sandbox apalmer identifier {email}

### Never do this

- Pass `xdm`, `event.xdm`, schema `$id`, `allOf` mixin defs, descriptors, or tenant field-group JSON in tool calls or prompts
- Pass raw `public` or `xdm_style` overrides, even for rich events. Use the governed `industry` and flat `industry_fields` parameters instead.
- Use `lab_send_edge_event` `raw_payload` with schema blobs — use `lab_send_profile_event` params instead

### Troubleshooting — "event sent" but profile shows 0 events

**`ok:true` from `lab_send_profile_event` only means Edge accepted the payload** — not that UPS already stitched the event onto the profile. Always verify with **`lab_profile_activity`** after 30–60s.

Before sending, confirm Event tool wiring for the sandbox (not just that static demo targets exist):

1. **`lab_list_event_targets`** — `lab-event-tool-edge` must include a **`dataStreamId`** for this sandbox.
2. **`lab_get_event_config`** — Firestore `eventEdgeConfig` should show `datastreamId`, `schemaId`, `datasetName`.
3. **`lab_setup_event_infra` + `lab_enable_event_profile`** — ExperienceEvent schema/dataset must be Profile-enabled (identityMap alternate primary).
4. **`lab_preflight_profile_event`** — dry-run: check `identityMap`, `generatorPostBody.targetId`, and warnings (email-only / missing ecid).
5. **Identity** — pass **email + ecid** from `lab_generate_profile`; email must match the profile exactly.
6. **Sandbox** — MCP key allowlist sandbox must match the AEP sandbox where the profile and datastream live.

**Codex chain when a colleague reports missing events:**

> (1) `lab_mcp_first_run_setup` — check `readiness.event_targets.lab_event_tool_edge_configured`. (2) `lab_list_event_targets`. (3) Reuse the existing generated profile and its ECID; do not regenerate to troubleshoot. (4) `lab_preflight_profile_event` with email+ecid. (5) `lab_send_profile_event` with `target_id lab-event-tool-edge`. (6) Wait 60s, `lab_profile_activity`.

**If ecid omitted:** MCP auto-fetches from UPS by email; response includes `warnings` when stitching may be weak.

**Public-sector donation demo (rich tenant fields — only when explicitly requested):**

   > lab_send_profile_event with sandbox apalmer, email `{existing profile email}`, ecid `{existing profile ecid}`, event_type donation.made, channel web — for rich donation attributes, first inspect the tool's supported industry_fields and use only allowlisted parameters. Never pass raw public or XDM.

**Advanced (direct datastream — avoid raw_payload):**

   > lab_send_edge_event: sandbox apalmer, datastream_id from lab_list_event_targets, email `{email from generate}`, ecid from generate, event_type transaction.

## Workflow 5d — Decisioning lab Edge evaluate (v3.18+)

Server-side Edge personalization for Decisioning lab — mirrors Profile Viewer **content-decision-live-edge** without browser Alloy.

1. **`lab_generate_profile`** — capture `email` + `ecid`.
2. **`lab_decision_lab_config`** — confirm `datastreamId`, `targetPageUrl`, `placements`, `edgePersonalizationMode` (`surfaces` | `decisionScopes`).
3. **`lab_decisioning_edge_evaluate`** — `sandbox`, `email`, `ecid` (auto-fetch ecid if email-only).
4. **`lab_explain_decision_response`** — pass `propositions` from step 3 (or `email`/`ecid` to evaluate+explain).
5. **`lab_decisioning_resolve_treatment_name`** — resolve any offer-item UUIDs from explain summaries.

**Example Coworker prompt:**

> Using AEP Orchestration Lab MCP sandbox apalmer: (1) lab_decision_lab_config, (2) lab_decisioning_edge_evaluate for email {email} and ecid {ecid from generate}, (3) lab_explain_decision_response with those propositions. Summarize which placement mounts received content and list treatment names.

**Zero propositions:** read `explain.checklist` — verify AJO policies, datastream personalization service, surface URIs match placement fragments, and profile eligibility.

## Workflow 5e — Decisioning catalog browse + health (v3.19+)

Allowlisted DPS catalog proxies — mirrors Profile Viewer **decisioning-catalog** without browser `/api/aep`.

1. **`lab_decisioning_catalog_schema`** — resolve offer-items `x-schema-id` (Firestore or auto-detect **Personalized Offer Items - Experience Decisioning**).
2. **`lab_decisioning_catalog_list`** — `entity_type` `offer-items` | `item-collections` | `selection-strategies`; `limit` ≤ 50. For complete results, pass each response's `nextCursor` back as `cursor` until `hasMore` is false.
3. **`lab_decisioning_catalog_assess`** — health report: expired/scheduled offers, empty collections, strategies without ranking, duplicate priorities, tag gaps; read `suggestions[]`.
4. Optional **`lab_decisioning_catalog_get`** — single entity by id.

Offer-item creation accepts the complete DPS-shaped `item` object, including
nested content; preview/apply must receive the same unchanged object. For
`moment:*` categorization, create the exact tag through the `tags` catalog
entity workflow, then use `lab_decisioning_tag_bulk_preview` and
`lab_decisioning_tag_bulk_apply` to attach it. `moment:*` is an ordinary tag
label, not a built-in server behavior; review the exact offer selector and
before/after tags.

**Example Coworker prompt (pre-demo health check):**

> Using AEP Orchestration Lab MCP sandbox apalmer: (1) lab_decisioning_catalog_schema, (2) lab_decisioning_catalog_assess, (3) summarize suggestions and list any expired offers or empty collections blocking Edge personalization.

**Example Coworker prompt (catalog inventory):**

> lab_decisioning_catalog_list sandbox apalmer entity_type selection-strategies limit 50 — then list strategy names, priorities, and linked item collections.

For a complete inventory, repeat the list call with its returned `nextCursor` as
`cursor`; stop when `hasMore` is false. Do not treat the first page as the full
catalog.

## Workflow 5f — Governed audience audit + deletion (v3.32+)

Audience deletion is irreversible and requires a **user-generated MCP key or validated Adobe IMS Portal enrollment** scoped to the requested sandbox.

1. **List/search (read-only)**

   > **lab_audience_list** sandbox apalmer name "demo" include_inactive true — inspect the exact `id`, name, origin, lifecycle, and timestamps.

2. **Audit one exact ID (read-only)**

   > **lab_audience_audit** sandbox apalmer audience_id `{exact id field}` — review dependencies/dependents, source-system warning, and the stated audit limitations. This cannot prove that destinations, Account Audiences, or AJO do not use it; Adobe may reject deletion while usage remains.

3. **Confirm**

   > Show the colleague the exact sandbox, `confirmation.audience_id`, and `confirmation.expected_name`. Ask them to explicitly confirm deletion of that one audience. Do not treat a general cleanup request as confirmation for any listed item.

4. **Delete one audience**

   > Only after confirmation: **lab_audience_delete** sandbox apalmer audience_id `{id}` expected_name `{exact current name}` confirmed true. The server re-fetches and exact-matches ID + name immediately before Adobe `DELETE /data/core/ups/audiences/{id}`. No batch-delete tool exists.

## Workflow 5c — Event infrastructure setup (schema + dataset + datastream)

Mirrors Profile Viewer **Event tool** step 1 (`setupEventInfra`) and step 2 (save datastream ID).

1. **Create schema, field groups, and dataset**

   > lab_setup_event_infra for sandbox prisacar. Default schema **AEP Lab - Event Generic - Schema**; dataset name auto-derives **AEP Lab - Event Generic - Dataset**.

2. **Enable Profile (identityMap alternate primary)**

   > lab_enable_event_profile sandbox prisacar — or `lab_setup_event_infra` with `enable_for_profile:true`. Required before UPS reflects events on known profiles.

3. **Create Edge datastream (Coworker dx-api)**

   > Using **dx-api** (Edge Configuration API, `x-sandbox-name: prisacar`): `GET https://edge.adobe.io/ee/v2/datastreamConfigs` then `POST` with `mappingSchemaId` = schema_id from step 1 and **Adobe Experience Platform** service `datasets: [{ id: dataset_id, schema: schema_id }]`. Suggested title: **AEP Lab - Event Generic - Datastream**. Enable Identity + Profile services for Web SDK demos. See `docs/COWORKER_EDGE_DATASTREAMS.md`.

4. **Save datastream ID**

   > lab_save_event_datastream sandbox prisacar datastream_id `<edge-uuid>` schema_id from step 1 schema_title "AEP Lab - Event Generic - Schema" dataset_name "AEP Lab - Event Generic - Dataset". Or Portal [Event tool](https://aep-orchestration-lab.web.app/profile-viewer/event-tool.html).

5. **Verify**

   > lab_list_event_targets for sandbox prisacar — preset **lab-event-tool-edge** should include `dataStreamId`. Then chain **Workflow 5b** to send events.

**One-shot Coworker prompt (schema + dataset + datastream + save):**

> For sandbox **prisacar**: (1) **lab_setup_event_infra** with **enable_for_profile** true — save schema_id and dataset_id. (2) **dx-api**: create Edge datastream with AEP service mapped to that schema/dataset (see `docs/COWORKER_EDGE_DATASTREAMS.md`). (3) **lab_save_event_datastream** with the new datastream_id. (4) **lab_list_event_targets** to confirm **lab-event-tool-edge**.

## Workflow 6 — Batch seed N profiles

1. **Start batch job**

   > Use lab_generate_profiles_batch: target aep, sandbox apalmer, industry retail, count 25, use_stored_prefs true, randomize true.

2. **Poll until complete**

   > Poll lab_batch_job_status with the returned job_id every 10 seconds until status is completed, completed_with_errors, or failed. Report succeeded/failed counts.

3. **Spot-check one profile**

   > Pick the first succeeded email from results and run lab_get_profile (namespace email).

## Workflow 6c — Place context and map-ready bulk data

1. **Single profile in a chosen place**

   > Use lab_generate_profile: target aep, sandbox apalmer, industry retail, randomize true, place_area "tokyo". Report place_context.

2. **Events in the same area**

   > Use lab_send_profile_events_batch with the returned email + ecid, event_types ["commerce.productViews","commerce.productListAdds"], place_area set to the profile's place_context.city.

3. **Global bulk data that still renders on the hotspot map**

   > Use lab_generate_profiles_batch: target aep, sandbox apalmer, industry retail, count 60, randomize true, place_mode global. Report place_clusters (5 clusters × 12 profiles, k=10).

4. **Verify the map** — once the batch completes, call lab_audience_geo_hotspots (geo-insights context) centred on one cluster's latitude/longitude with a radius that covers it. Clusters below k=10 are suppressed by design.

Modes: `featured` (default, ten common areas), `global` (anywhere on Earth), `area` (`place_area` = featured key or any catalog city). Never hand-build `placeContext` or `profilePlaceContext` XDM.

## Workflow 7 — Provision industry infra

Same MCP key as all other tools.

1. **Status baseline**

   > lab_profile_infra_status for sandbox apalmer, industry fsi.

2. **Run all core steps**

   > lab_provision_profile_infra_step: sandbox apalmer, industry fsi, step createSchema — then attachFieldGroups, createDataset (or run each step idempotently).

2b. **If httpFlow / connection still missing — dx-api**

   > lab_profile_infra_status sandbox apalmer industry fsi — then Coworker **dx-api** Flow Service for HTTP dataflow (base → source → target → flow) using datasetId, schemaId, and naming.httpDataflow from status. Save inlet URL + flowId in Profile Viewer, verify lab_sandbox_profile_config.

3. **Enable profile**

   > lab_enable_profile: sandbox apalmer, industry fsi.

4. **Verify**

   > lab_profile_infra_status again and confirm profile enabled / connection saved.

## Workflow 6 — Brand scrape (Portal parity)

> **One scrape per URL:** `lab_brand_scrape` reuses **complete** scrapes (`prefer_existing:true`, default) and **in-flight** scrapes for the same URL+sandbox. **Never** fire parallel `lab_brand_scrape` calls — retries and parallel tool calls can create duplicate history cards (most cancelled, one running).
>
> **Be patient:** Brand crawls typically take **3–8 minutes**. Use **`lab_poll_brand_scrape`** (or `wait_for_complete:true` on `lab_brand_scrape`) and tell the user progress is normal. Do **not** start a new scrape because the first is still running.
>
> Call **`lab_resolve_brand_scrape`** first — it returns `scrape_id` when a complete scrape exists, or `in_flight` + `scrape_id` when a crawl is already running. Set **`force_new:true`** only when the user explicitly wants a fresh crawl.

> Call **lab_mcp_access_info** first. Then **lab_resolve_brand_scrape** with sandbox and customer url. If `need_new_scrape:false`, reuse `scrape_id` and poll if status is still running. If `need_new_scrape:true`, run **one** **lab_brand_scrape** with `include.personas:true` for demo prep.

1. **Resolve or list existing scrapes**

   > lab_resolve_brand_scrape for sandbox apalmer, url `https://www.adobe.com` (or customer site). If `need_new_scrape:false`, note scrape_id and whether `in_flight` is set. Else lab_list_brand_scrapes to show history.

2. **Run a new scrape (only when needed — once)**

   > lab_brand_scrape: sandbox apalmer, url https://nike.com, max_pages 3, include `{ "personas": true, "segments": true, "demoWebsite": true }`, wait_for_complete true. Add `force_new: true` only to bypass dedupe. Set MCP timeout ≥ **600s** when demoWebsite is on.

2b. **Build demo website on existing scrape**

   > lab_build_demo_website: sandbox apalmer, scrape_id `<id>`, regenerate true. Portal **Regenerate demo** parity — no new crawl. Poll with lab_poll_brand_scrape if timed out.

2c. **Poll progress (preferred when user is waiting)**

   > lab_poll_brand_scrape: sandbox apalmer, scrape_id `<id>`, timeout_sec 480. Read `progress` / `progressMessages` back to the user. Repeat if `terminal:false` and `timedOut:true` — do not call lab_brand_scrape again for the same URL.

3. **Cancel stuck scrapes**

   > lab_cancel_brand_scrape: sandbox apalmer, scrape_id `<stuck-id>`. Or Portal Brand scraper history card → **Cancel**.

4. **Fetch one scrape for demos**

   > lab_get_brand_scrape: sandbox apalmer, scrape_id `<id>`. Use summary in conversation; check `profileViewerDemoHref` / `demoWebsitePath` for the site clone URL; full `lab` payload for CJv2 / LLM Demo import.

Portal: [Brand scraper](https://aep-orchestration-lab.web.app/profile-viewer/brand-scraper.html) history and [Image hosting](https://aep-orchestration-lab.web.app/profile-viewer/image-hosting.html) read the same Firestore/GCS records.

## Workflow 6b — Brand scrape offline fallback (blocked site / failed crawl)

Use when live crawl fails (403, bot protection, login wall) or LLM analysis keeps failing. Read **`lab_get_execution_framework`** → `workflows.brand_scrape_offline_fallback` or resource **`lab://framework/brand-scrape-offline`**.

> **Do not** loop `lab_brand_scrape` retries on blocked sites. Failed runs include `coworkerHints.offlineFallback` with the step chain below.

1. **Get offline brief + LLM prompt**

   > lab_brand_scrape_brief: url `https://blocked-brand.com`, customer_name `Blocked Brand`, include `{ "personas": true, "segments": true }`. Share the **LLM task prompt** section with the colleague (or `kind: checklist` for manual Chrome save-page steps).

2. **Colleague produces ZIP (external LLM or manual)**

   - External LLM: paste brief prompt; deliver save-page folder zipped (relative asset paths intact).
   - Manual: Chrome **Save As → Webpage, Complete** + **Image Eye** for logos/images; zip ≤ **30 MB**.

3. **Upload via MCP (Alan/kirkham upload path)**

   > lab_brand_scrape_upload: sandbox apalmer, url `https://blocked-brand.com`, upload_only true, include `{ "personas": true, "demoWebsite": true }`, upload `{ "zip_base64": "<base64>" }`. Default `upload_only:true` skips live crawl. Partial crawl + ZIP: use `lab_brand_scrape` with `use_as_fallback:true` instead.

4. **Poll and optional demo build**

   > lab_poll_brand_scrape scrape_id `<id>` until terminal. If demo clone missing: lab_build_demo_website scrape_id `<id>`.

**Example Coworker one-liner after failed scrape:**

> Crawl failed with bot protection. Call **lab_brand_scrape_brief** for this URL, paste the LLM prompt to the user, and when they return a ZIP call **lab_brand_scrape_upload** with upload_only true.

## Workflow 8 — Brand scrape → golden profiles → events → journey asset

End-to-end chain for customer-specific demo prep.

1. **Resolve existing scrape or scrape with personas**

   > lab_resolve_brand_scrape: sandbox apalmer, url `https://example-brand.com`. If need_new_scrape, lab_brand_scrape same url with include `{ "personas": true, "segments": true, "campaigns": true, "demoWebsite": true }`, wait_for_complete true. If scrape exists but summary has no profileViewerDemoHref, call lab_build_demo_website instead of re-scraping.

2. **Golden profiles**

   > lab_generate_profile_from_brand_scrape: sandbox apalmer, scrape_id `<id>`, persona_index 0 — **omit industry** so `lab_industry` comes from scrape taxonomy; **omit email** so Firestore generation prefs supply scaled email + mobile (same as Portal Profile Generation). Check response `lab_industry` / `industry_readiness` before events.

3. **One-shot orchestration (optional)**

   > lab_prepare_demo_from_brand_scrape: sandbox apalmer, url `https://example-brand.com` (or scrape_id), steps `{ "demo_config_preview": true, "profiles": true, "events": true, "journey": true }`. Show the RTDB diff and apply it separately only after confirmation. Retail/F&B scrapes send commerce journey events (productViews → cart → purchase) with email+ecid from generate — not generic page views.

4. **Retail journey events (Starbucks / F&B)**

   > lab_send_retail_journey_events: sandbox apalmer, email from generate, ecid from generate, brand_name Starbucks. Or chain via prepare demo events step.

5. **Client Journey v2 HTML (~60–180s, optional)**

   > lab_create_journey_from_brand_scrape: sandbox apalmer, scrape_id `<id>`. Uses campaigns/personas/segments from scrape via CJv2 import mapping.

5. **Verify events**

   > lab_profile_activity per profile email. Allow 30–60s UPS lag. If 0 events: confirm ecid was passed; re-run lab_preflight_profile_event; inspect stored activity and request status before any separately approved resend.

**AJO platform gap:** CJv2 tools produce a **sales presentation journey** (HTML/PPTX), not a live AJO journey. Lab only browses existing AJO journeys; no create API.

## Tips

- Set MCP client tool timeout ≥ **300s** for infra status, get/lookup/update/activity/onboarding, and provisioning. ≥ **540s** for **lab_brand_scrape** with `wait_for_complete:true`. ≥ **600s** when **`include.demoWebsite:true`** or **lab_build_demo_website**.
- **lab_mcp_access_info** — check allowlist without secrets; use after ops adds Kirkham ACL.
- **segment_hint** — travel: `hotel_high_value`, `hotel_reactivation`, `active_flyer`, `lapsed_flyer`; fsi: `high_net_worth`, `credit_rebuild`; retail: `loyalty_vip`, `cart_abandoner`.
- Rate limits (per instance): 30 generates/min, 30 event sends/min, 3 batch jobs/hr — backoff using retryAfterSec.
- Batch jobs max **100** profiles; use `email_pattern` for custom addressing (`{n}`, `{industry}`).
- Industry aliases: `telco` → `telecom`, `public` → `generic`.
- Provisioning is sandbox-allowlist gated like every other tool.
- **HTTP streaming flows:** no lab MCP Flow Service tool — after schema/dataset provision, use Coworker **dx-api** (see Workflow 4b, `docs/COWORKER_HTTP_STREAMING_FLOWS.md`, `lab_get_execution_framework` → `workflows.http_streaming_dx_api`).
