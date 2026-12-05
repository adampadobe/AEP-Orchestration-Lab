# AEP Orchestration Lab MCP v2 — full workflow playbook

Detailed numbered workflows and copy-ready example Coworker prompts, referenced from the parent `SKILL.md`. Load this file when a task matches one of the areas below.

Some advanced workflows use tools available only on the installed v2 General integration (`lv2-all`). If a named tool is not present in a focused integration, use General instead of relying on dynamic tool loading in Coworker.

## Scheduled campaign draft, validation and attachments

After both Functions and MCP releases and a refreshed client catalog, use
`lv2-all`. Preview with `lab_ajo_campaign_draft_preview`, show the exact
sandbox, name, description, audience and phrase, and apply with
`lab_ajo_campaign_draft_apply` only after explicit confirmation. This creates
only an empty regular scheduled marketing draft: ECID, all-profiles audience,
disabled schedule, no packages. The scoped, single-use receipt expires after
15 minutes. After uncertainty use `lab_ajo_campaign_draft_status` and
reconcile with Adobe; never automatically replay creation.

Read `lab_ajo_campaign_validation` for an exact draft ID without publishing;
inspect every `report.additionalContext.errorLevel` and pagination metadata.
HTTP success is not readiness, the response may be incomplete, and draft state
can change between reads. `lab_ajo_campaign_list` searches only one Adobe page;
an absent name does not prove absence. Audit a known ID directly and review in
AJO before manual approval or publication.

For a tested code package or single-strategy, single-fallback message policy,
call `lab_ajo_campaign_package_preview` or `lab_ajo_campaign_policy_preview`.
The policy collection must be empty with `_page.totalCount: 0`. Show each exact
preview and obtain explicit confirmation and a separate acknowledgement of
`non_atomic_write_acknowledged:true` before `lab_ajo_campaign_attachment_apply`.
Another user or API may publish or change the draft after the final read:
there is no atomic lifecycle protection. Inspect the asynchronous operation
and exact readback via `lab_ajo_campaign_attachment_status`; never retry an
uncertain submission. The code package has no configured surface or content
modifications; verification is not campaign readiness. Web package and content
authoring writes and other campaign/channel shapes remain unverified. These
tools do not publish, activate or send.

Single, batch and preflight generation default to Snowflake. The AEP examples
below explicitly select `target aep`; omit email to use confirmed shared
preferences. For Snowflake-only recipient-first seeding, select an industry
and `target snowflake`, without AEP persona or dual-load options. Snowflake
batches return synchronously; poll only explicit AEP batch jobs.

## Workflow 0c — Prepare the user-scoped RTDB for a customer demo

1. **Inspect before suggesting changes**

   > **lab_demo_config_inspect** sandbox apalmer — show current sections, ordinary values, editable paths and recommended brand fields.

2. **Preview explicit or scrape-derived changes**

   > **lab_demo_config_preview** sandbox apalmer scrape_id `{complete scrape id}` preset brand_and_industry — or pass explicit `changes: [{ path, value }]`. Never invent slogans or short names.

3. **Confirm and apply**

   > Show the before/after diff. After explicit colleague confirmation call **lab_demo_config_apply** with the returned `preflight_id`, `confirmed:true`, and a stable `idempotency_key`.

4. **Verify or restore**

   > Re-run **lab_demo_config_inspect**. To roll back, call **lab_demo_config_restore** first with `revision_id` and `confirmed:false`, show the restore diff, then call it again with the returned `preflight_id`, `confirmed:true`, and a new idempotency key.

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

**Focused Coworker config:** connection `lab-v2-demo`, URL ending `/mcp/demo-prep`, using the personal secret `${user_secrets.aep_lab_mcp_key}` in `X-AEP-Lab-Mcp-Key`.

**Focused PDF Coworker config:** connection `lab-v2-pdf`, URL ending `/mcp/pdf`, using the same personal secret. See the [PDF workflow documentation](https://github.com/adampadobe/AEP-Orchestration-Lab/blob/main/docs/COWORKER_PDF_PREP_MCP.md) for copy-ready workflows, limits, and prompts.

## Workflow 0a — Confirm email format before first generate

1. **Preview format + prefs**

   > Call **lab_confirm_profile_generation** for sandbox `apalmer`. Read `questionsForColleague` and `formatRules` back to the user.

2. **Colleague confirms base email**

   > If prefs empty: ask "What base email should we use (e.g. apalmer@adobetest.com)?" Then **lab_confirm_profile_generation** with `confirmed:true`, `base_email` from colleague, optional `mobile_phone`.

3. **Generate without email**

   > **lab_generate_profile** target aep, sandbox apalmer industry travel, randomize true — **omit email** so MCP reserves `apalmer+DDMMYYYY-N@adobetest.com` from shared counter.

## Workflow 0 — Check MCP access

> Call **lab_mcp_access_info**. Report keyId, allowed sandboxes, principal label, and allowlist source.

## Geo insights — Audience hotspots with live weather

Use the single **`lab-v2-geo`** connection (`/mcp/geo-insights`) so weather and AEP audience tools are callable in the same turn.

1. For a city request, call **`lab_weather_current`** and **`lab_audience_geo_hotspots`** with the same city and sandbox. For coordinates, pass the same `lat`/`lon` to both. Set `interest`, `radius_km`, and `window_hours` from the colleague's request.
2. Present the weather context alongside `total_profiles` and the returned hotspot aggregates. Do not infer individual people or expose identities; cells below the k=10 threshold are already suppressed.
3. If there are no matching profiles, explain that no matching ingested data was found. Offer **`lab_seed_geo_demo`** for the requested city (any featured area — riyadh, dubai, london, new york, paris, tokyo, sydney, singapore, são paulo, mumbai — or any catalog city) only after the colleague approves the profile/event creation. Seeded profiles and their events share the same place; hotspots read the lab geo mirror, so rerun the same aggregate query straight away.
4. Describe engagement opportunities only as evidence-based suggestions from the aggregate counts and weather context; the tools do not return customer identities or individual event histories.

## Workflow 0b — First-run foundations (General integration or Portal)

Run **once** after connecting — replaces Portal workspace-slug gate before key generation. **`lab_mcp_first_run_setup`** reports `readiness.generation_prefs` — when `ready:false`, run **Workflow 0a** (`lab_confirm_profile_generation`) before any generate or **`lab_prepare_demo_from_brand_scrape`** profiles step.

> Call **lab_mcp_access_info**, then **lab_mcp_first_run_setup** with sandbox `prisacar`, workspace_slug `prisacar`, first_name, last_name, and adobe_email if not already on the MCP key principal. Summarize checklist (workspace profile, RTDB ldapSlug, sandbox infra, event targets, **generation prefs**). If `generation_prefs.ready` is false, **lab_confirm_profile_generation** before generate. If `notReadyIndustries` is non-empty, run **lab_onboard_sandbox** mode=plan.

Example (user on sandbox **prisacar**):

> After connecting, call **lab_mcp_first_run_setup** for sandbox **prisacar** with **workspace_slug** **prisacar**, **first_name** Priya, **last_name** Sacar, **adobe_email** prisacar@adobe.com. Report what is ready vs needs Portal or **lab_onboard_sandbox**.

## Workflow 1 — Check infra → generate travel profile → lookup

1. **Check infra readiness**

   > Use lab_profile_infra_status for sandbox apalmer and industry travel. Summarize whether streaming is configured.

2. **Generate one randomized profile**

   > Call lab_generate_profile target aep, with sandbox apalmer, industry travel, **omit email** (stored prefs), randomize true.

3. **Lookup by email**

   > Use the scaled email returned from generate. Call lab_lookup_profile with sandbox apalmer, namespace email, identifier `<email from generate response>`. Summarize key travel attributes.

## Workflow 1b — Snowflake readiness + dual-load travel

Requires **a user-generated MCP key or validated Adobe IMS Portal enrollment** (Profile Viewer → MCP servers). Ops shared key returns `MCP_USER_KEY_REQUIRED`.

**Roles:** **AEP** = behavioral intent (events, segmentation, travel persona paths). **Snowflake** = operational CRM (bookings, LTV, holiday history, preferences). Dual-load reuses **EMAIL** and **ECID**, with **CRMID** allocated/reused by Snowflake. Supported supplied persona values follow `snowflakePersonaContract.js`; missing operational values are generated. This does not mirror every XDM path. Verify CRMID projection into AEP separately.

1. **Check Snowflake config**

   > **lab_snowflake_config** sandbox apalmer — if `hasCredential` is false, colleague saves key pair in Profile Viewer → Profile generation – Snowflake.

2. **Test connection**

   > **lab_snowflake_test_connection** sandbox apalmer — expect Snowflake version or NETWORK POLICY hint with static IP **34.58.81.28**.

3. **Industry catalog**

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

## Workflow 1c — Snowflake travel governed provision

Requires a user MCP key or validated Adobe IMS Portal enrollment, plus a Snowflake credential. Full generate/enrich need **AGENTIC_TRAVEL_RUNNER_URL** on Cloud Functions (`runner.configured` from **lab_snowflake_industry_catalog**).

1. **Catalog + connection**

   > **lab_snowflake_config** → **lab_snowflake_test_connection** → **lab_snowflake_industry_catalog** sandbox apalmer industry travel.

2. **Validate proposal (read-only)**

   > **lab_snowflake_validate_proposal** sandbox apalmer recipe_id travel.all.v1 — or count 5 event_types ["website","booking","mobile"] for generate/enrich.

3. **Provision dry_run then execute**

   > **lab_snowflake_provision** sandbox apalmer industry travel recipe_id travel.all.v1 dry_run true — show target and SQL, obtain explicit colleague confirmation, then **lab_snowflake_provision** same args dry_run false confirmed true preview_fingerprint `{unchanged fingerprint from preview}`.

   Preinstalled Agentic tables: **lab_snowflake_provision** recipe_id travel.agentic_all.preinstalled.v1 dry_run true (existence check only; no CREATE DDL).

4. **Generate full phased data**

   > **lab_snowflake_generate_full** sandbox apalmer count 5 — only after confirming count and shared preferences. Inspect runner readiness first; missing runner configuration returns 501/`RUNNER_NOT_CONFIGURED`, not a successful seed.

5. **Query + enrich**

   > **lab_snowflake_query_profiles** limit 10 → identify the exact approved CRM rows → **lab_snowflake_enrich_profiles** for those rows with event_types ["hotel","loyalty"]. Run serially; inspect state before any separately approved retry.

## Workflow 1d — Snowflake non-travel event enrichment

FSI, retail, telecom, media, and sports each have one CRM profile table, four event tables, and one enrichment profile table. All rows share **EMAIL**, **ECID**, and **CRMID**.

1. Provision all six tables idempotently:

   > **lab_snowflake_provision** sandbox apalmer industry retail recipe_id retail.all.v1

2. Generate a dual-load profile and opt into activity generation:

   > **lab_generate_profile** target aep, sandbox apalmer industry retail randomize true dual_load_snowflake true snowflake_enrichment true

   `snowflake_enrichment` defaults false for backward-compatible latency. Optionally pass `snowflake_event_types`; omit it for all five retail tables.

3. Validate the joined result without raw SQL:

   > **lab_snowflake_get_profile_bundle** sandbox apalmer industry retail email `{generated email}` event_limit 25

4. Run enrichment serially. Deterministic `GENERATIONID` skips completed tables;
   do not automatically retry uncertain writes or run concurrent enrichment for
   the same profile. Inspect stored state before any separately approved retry.

For complete readback, select one registered `table_key`, use a small
`event_limit` and pass each `nextOffset` as `event_offset` until `hasMore` is
false. Compare the accumulated row count with `totalCount`, not the legacy
page `count`. Verify mapped values in Adobe source batches and stored Profile
or ExperienceEvent data separately; acceptance is not proof of storage.

Use the corresponding `{industry}.all.v1` recipe and manifest event keys for fsi, telecom, media, or sports. Travel continues to use its Python runner.

## Workflow 1e — AJO Live Activity customer test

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

### Retail draft table proposals (read-only)

> **lab_snowflake_validate_proposal** sandbox apalmer industry retail proposed_tables ["RETAIL_PROFILE_CUSTOMER","RETAIL_EVENT_PURCHASE"] — no provision recipes for retail yet.

## Workflow 2 — Hotel segment personas (travel)

1. **Reactivation segment**

   > lab_generate_profile: target aep, sandbox apalmer, industry travel, omit email, randomize true, segment_hint hotel_reactivation.

2. **High-value segment**

   > lab_generate_profile: target aep, sandbox apalmer, industry travel, omit email, randomize true, segment_hint hotel_high_value.

3. **Batch seed for segments**

   > lab_generate_profiles_batch: target aep, sandbox apalmer, industry travel, count 10, use_stored_prefs true, randomize true, segment_hint hotel_reactivation, delay_ms 800. Poll lab_batch_job_status until complete.

## Workflow 2b — FSI segment personas

1. **High net worth**

   > lab_generate_profile: target aep, sandbox apalmer, industry fsi, omit email (confirmed stored prefs), randomize true, segment_hint high_net_worth.

2. **Credit rebuild**

   > lab_generate_profile: target aep, sandbox apalmer, industry fsi, omit email (confirmed stored prefs), randomize true, segment_hint credit_rebuild.

3. **Batch seed FSI segments**

   > lab_generate_profiles_batch: target aep, sandbox apalmer, industry fsi, count 10, use_stored_prefs true, randomize true, segment_hint credit_rebuild, delay_ms 800. Poll lab_batch_job_status.

## Workflow 2c — Retail segment personas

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

When switching to a sandbox that has no Firestore connection docs, generate/update will fail until infra is provisioned.

1. **Assess config**

   > Use lab_sandbox_profile_config for sandbox apalmer. Summarize ready vs notReadyIndustries and next_action per industry.

2. **Get onboarding plan**

   > Use lab_onboard_sandbox with sandbox apalmer, mode plan. List the ordered steps.

3. **Execute one industry (sync)**

   > Use lab_onboard_sandbox with sandbox apalmer, mode execute, industry travel. Wait for completion, then repeat for other not-ready industries.

3b. **HTTP streaming dataflow (Adobe Coworker `dx-api` handoff — when connection missing)**

   Lab MCP creates **schema, field groups, and dataset** (`lab_provision_profile_infra_step` steps `createSchema`, `attachFieldGroups`, `createDataset`) and can **enable Profile** (`lab_enable_profile`). It does **not** create Flow Service entities — hand this step to Adobe Coworker's `dx-api` or perform the Flow Service API calls manually.

   > Call **lab_profile_infra_status** for sandbox **apalmer** industry **travel**. If schema/dataset exist but `missing_steps` includes `save_http_streaming_connection`, use **dx-api** (Flow Service) to create: (1) base connection, (2) source connection mapped to schema **`schemaId`**, (3) target connection to dataset **`datasetId`**, (4) dataflow named **`AEP Lab - Travel Profile - Dataflow`**. Header **`x-sandbox-name: apalmer`**. After the flow exists, Profile Viewer → Travel profile generation → **Fetch URL & Flow ID** → **Save connection**. Verify with **lab_sandbox_profile_config**.

   Full reference: `docs/COWORKER_HTTP_STREAMING_FLOWS.md` and **`lab_get_execution_framework`** → `workflows.http_streaming_dx_api`.

4. **Execute all industries (async)**

   > lab_onboard_sandbox: sandbox apalmer, mode execute_all. Poll lab_batch_job_status with job_id every 15s until completed. Report per-industry results.

5. **Ops note for new colleague sandboxes**

   > Ops seeds Firestore mcpSandboxAllowlist/{keyId} or updates AEP_LAB_MCP_ALLOWED_SANDBOXES — see README. Verify with lab_mcp_access_info.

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

**Chain when a colleague reports missing events:**

> (1) `lab_mcp_first_run_setup` — check `readiness.event_targets.lab_event_tool_edge_configured`. (2) `lab_list_event_targets`. (3) Reuse the existing generated profile and its ECID; do not regenerate to troubleshoot. (4) `lab_preflight_profile_event` with email+ecid. (5) `lab_send_profile_event` with `target_id lab-event-tool-edge`. (6) Wait 60s, `lab_profile_activity`.

**If ecid omitted:** MCP auto-fetches from UPS by email; response includes `warnings` when stitching may be weak.

**Public-sector donation demo (rich tenant fields — only when explicitly requested):**

   > lab_send_profile_event with sandbox apalmer, email `{existing profile email}`, ecid `{existing profile ecid}`, event_type donation.made, channel web — for rich donation attributes, first inspect the tool's supported industry_fields and use only allowlisted parameters. Never pass raw public or XDM.

**Advanced (direct datastream — avoid raw_payload):**

   > lab_send_edge_event: sandbox apalmer, datastream_id from lab_list_event_targets, email `{email from generate}`, ecid from generate, event_type transaction.

## Workflow 5d — Decisioning lab Edge evaluate

Server-side Edge personalization for Decisioning lab — mirrors Profile Viewer **content-decision-live-edge** without browser Alloy.

1. **`lab_generate_profile`** — capture `email` + `ecid`.
2. **`lab_decision_lab_config`** — confirm `datastreamId`, `targetPageUrl`, `placements`, `edgePersonalizationMode` (`surfaces` | `decisionScopes`).
3. **`lab_decisioning_edge_evaluate`** — `sandbox`, `email`, `ecid` (auto-fetch ecid if email-only).
4. **`lab_explain_decision_response`** — pass `propositions` from step 3 (or `email`/`ecid` to evaluate+explain).
5. **`lab_decisioning_resolve_treatment_name`** — resolve any offer-item UUIDs from explain summaries.

**Example Coworker prompt:**

> Using AEP Orchestration Lab MCP sandbox apalmer: (1) lab_decision_lab_config, (2) lab_decisioning_edge_evaluate for email {email} and ecid {ecid from generate}, (3) lab_explain_decision_response with those propositions. Summarize which placement mounts received content and list treatment names.

**Zero propositions:** read `explain.checklist` — verify AJO policies, datastream personalization service, surface URIs match placement fragments, and profile eligibility.

## Workflow 5e — Decisioning catalog browse + health

Allowlisted DPS catalog proxies — mirrors Profile Viewer **decisioning-catalog** without browser `/api/aep`.

1. **`lab_decisioning_catalog_schema`** — resolve offer-items `x-schema-id` (Firestore or auto-detect **Personalized Offer Items - Experience Decisioning**).
2. **`lab_decisioning_catalog_list`** — `entity_type` `offer-items` | `item-collections` | `selection-strategies`; `limit` ≤ 50. For a complete inventory, pass each `nextCursor` as `cursor` until `hasMore` is false.
3. **`lab_decisioning_catalog_assess`** — health report: expired/scheduled offers, empty collections, strategies without ranking, duplicate priorities, tag gaps; read `suggestions[]`.
4. Optional **`lab_decisioning_catalog_get`** — single entity by id.

**Example Coworker prompt (pre-demo health check):**

> Using AEP Orchestration Lab MCP sandbox apalmer: (1) lab_decisioning_catalog_schema, (2) lab_decisioning_catalog_assess, (3) summarize suggestions and list any expired offers or empty collections blocking Edge personalization.

**Example Coworker prompt (catalog inventory):**

> lab_decisioning_catalog_list sandbox apalmer entity_type selection-strategies limit 50 — then list strategy names, priorities, and linked item collections.

Each response is one page. Cursors are opaque and bound to the entity type;
offer cursors include the first page's resolved schema and a conflicting explicit
schema is rejected. Legacy offer cursors without a schema require the same
explicit `schemaId` as the previous page; restart if unknown. Cursors are not
signed and do not grant access or prove provenance. Internal exact-name and
collection scans stop and fail after 100 pages, not return partial results.

## Workflow 5f — Governed audience audit + deletion

Audience deletion is irreversible and requires a **user-generated MCP key or validated Adobe IMS Portal enrollment** scoped to the requested sandbox.

1. **List/search (read-only)**

   > **lab_audience_list** sandbox apalmer name "demo" — inspect the exact `id`, name, origin, lifecycle, and timestamps.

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
- **segment_hint** — travel: `hotel_high_value`, `hotel_reactivation`; fsi: `high_net_worth`, `credit_rebuild`; retail: `loyalty_vip`, `cart_abandoner`.
- Rate limits (per instance): 30 generates/min, 30 event sends/min, 3 batch jobs/hr — backoff using retryAfterSec.
- Batch jobs max **100** profiles; use `email_pattern` for custom addressing (`{n}`, `{industry}`).
- Industry aliases: `telco` → `telecom`, `public` → `generic`.
- Provisioning is sandbox-allowlist gated like every other tool.
- **HTTP streaming flows:** no lab MCP Flow Service tool — after schema/dataset provision, use Coworker **dx-api** (see Workflow 4b, `docs/COWORKER_HTTP_STREAMING_FLOWS.md`, `lab_get_execution_framework` → `workflows.http_streaming_dx_api`).
