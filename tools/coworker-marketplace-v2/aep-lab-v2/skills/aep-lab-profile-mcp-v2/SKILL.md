---
name: aep-lab-profile-mcp-v2
description: >-
  Workflows and example prompts for the AEP Orchestration Lab MCP
  (Streamable HTTP on Cloud Run). Use when choosing an MCP context, generating test profiles, sending
  experience events, evaluating Edge decisioning (Decision lab), browsing Decisioning catalog (DPS),
  setting up event infrastructure (schema/dataset), checking infra, batch seeding, segment personas, brand scraping,
  provisioning profile pipelines, using Adobe Firefly media or Photoshop, InDesign, Substance 3D, Express, and Illustrator production workflows, audience geo-insights, or reading lab execution framework / industry playbooks.
metadata:
  version: "0.3.1"
---

# AEP Orchestration Lab MCP v2 — Coworker workflows

MCP server: **AEP Orchestration Lab MCP**. [Server documentation](https://github.com/adampadobe/AEP-Orchestration-Lab/tree/main/tools/aep-lab-profile-mcp).

This v2 plugin installs General (`lv2-all`) plus eighteen focused connections using one personal secret: `lab-v2-entry`, `lab-v2-snow`, `lab-v2-profiles`, `lab-v2-demo`, `lab-v2-pdf`, `lab-v2-audiences`, `lv2-dps`, `lab-v2-ajo-clean`, `lab-v2-ajo-oc`, `lab-v2-weather`, `lab-v2-geo`, `lab-v2-commerce`, `lab-v2-aco`, `lab-v2-firefly`, `lab-v2-creative`, `lab-v2-catalog`, `lab-v2-measure`, and `lab-v2-figma`. Geo insights returns aggregates only and suppresses cells below k=10. The entry connection is a capability directory and workflow recommender, plus `lab_load_toolset` to register a domain toolset in the current session; it cannot connect, switch, proxy, or execute another MCP. Prefer directly configured focused or General connections rather than depending on dynamic tool loading. Start a new chat after plugin updates.

Use the focused integration that owns the task. Use the installed `lv2-all` integration for first-run setup, infrastructure, full Snowflake workflows, administration, or any named tool absent from a focused integration.

**Image Hosting (requires Function/MCP release and catalog refresh):**
`lab-v2-demo` and `lv2-all` expose `lab_image_library_list` for current published
files, folders and CDN URLs; follow every `nextCursor`, including marker-only
pages, and deduplicate repeated ancestor folders. `lab_image_backup_create`
queues a named complete owned-workspace snapshot, including nested files and
empty folders, after an explicit request/confirmation with `confirmed:true` and
a unique `idempotency_key`. Read `lab_image_backup_status` using its exact ID or
the original key after timeout; never create another backup automatically.
`lab_image_backup_list` lists the same existing private backups as the UI:
follow pagination and clarify duplicate names before choosing an ID.
`lab_image_backup_browse` reads that saved folder tree, optionally with private
15-minute previews. These are published-library snapshots, not customer-package
revisions containing branding. Use `lab_image_backup_restore` to preview the
exact full-workspace replacement, show deletions and get explicit confirmation
before applying its receipt. `lab_image_upload` privately stages files; auto
mode accepts images/ZIP image entries, keep-filename accepts other file types,
and optional PNG conversion preserves GIF and rejects animation loss. Larger
files need a client capable of uploading to the returned private signed form;
actual Coworker attachment transfer is not yet verified. Preview and explicitly
confirm `lab_image_publish` (new path), `lab_image_replace` (stable CDN path),
or `lab_image_rename` (changed CDN path). Use `lab_image_operation_status` after
a timeout; never replay an uncertain operation. Do not pass UI backup IDs to
customer-package restore or claim live availability before release.

**Discovery and recovery evidence:** earlier server builds did not deliver SSE
tool-list notifications. That failure does not prove Coworker ignores delivered
notifications. The current server supports them, but host catalog refresh and
automatic restart recovery still need client-specific verification. Prefer the
installed focused or General connection. After a lost-session HTTP 404,
reinitialize the client and refresh the catalog; never replay a mutation as part
of reconnecting.

V2 uses short connection prefixes to keep qualified tool names within 64 characters. The server's context directory retains its canonical IDs and may show v1 connection names; select this plugin's matching endpoint and v2 name instead. The focused Orchestrated Campaign dataset connection is read-only; preview/apply remain available only through `lv2-all`. Discover current tool counts rather than assuming a fixed server version.

V2 does not use Adobe IMS passthrough. Every connection sends `X-AEP-Lab-Mcp-Key` from `${user_secrets.aep_lab_mcp_key}`. The user saves their sandbox-scoped Portal MCP key once under **App settings > Secrets > Your secrets** with name `aep_lab_mcp_key`. Never ask for its value in chat, put it in a manifest, or use the marketplace's GitHub-token field for it.

Begin with **`lab_mcp_access_info`** on a v2 connection and verify the intended principal and allowed sandbox. Use the installed General integration for first-run foundations. Missing/invalid secrets must fail closed; do not fall back to another principal or assume that tool discovery proves downstream Adobe-service permissions.

Allowed sandboxes: Firestore **`mcpSandboxAllowlist/{keyId}`** per principal, or env fallback `apalmer`, `kirkham`. Verify with **`lab_mcp_access_info`**.

## Governed Orchestrated Campaign dataset enablement

Use `lab-v2-ajo-oc` for read-only dataset status, Adobe eligibility validation, and owned enablement-job status. Use `lv2-all` for preview and apply. This workflow is restricted to eligible `rel_` datasets and submits one dataset per Adobe request serially.

Preview exact dataset IDs and inspect each eligibility result, existing-data warning, preflight ID, and generated confirmation phrase. Show the exact scope and phrase to the colleague; only explicit confirmation of that preview authorizes apply. Apply re-reads Catalog metadata and reruns validation before each write. Stop on failure or an uncertain submission; never retry automatically or infer that a request succeeded. Track returned batch/job IDs to completion. This changes dataset extension enablement only; it does not create dataflows, load data, or prove AJO campaign readiness.

## Governed scheduled marketing campaign drafts

Use General (`lv2-all`) after both Functions and MCP releases and a fresh client
catalog. `lab_ajo_campaign_draft_preview` shows the exact sandbox, name,
description, audience and confirmation phrase; apply with
`lab_ajo_campaign_draft_apply` only after explicit confirmation. The only
supported draft is an empty regular scheduled marketing campaign with ECID,
all-profiles audience, disabled schedule and no packages. Receipts expire after
15 minutes and are scoped and single-use. After uncertainty, inspect
`lab_ajo_campaign_draft_status` and reconcile with Adobe; never replay creation.

`lab_ajo_campaign_validation` reads Adobe publish-validation findings for an
exact draft ID without publishing. Inspect each `report.additionalContext.errorLevel`
and pagination metadata; HTTP success does not prove readiness, results may be
incomplete, and draft status may change between reads. Campaign name search
covers only one response page: absence does not prove the campaign is absent.
Audit a known exact ID directly and review in AJO before manual approval or publication.

For the tested code package or single-strategy, single-fallback message policy,
use `lab_ajo_campaign_package_preview` or `lab_ajo_campaign_policy_preview`, then
`lab_ajo_campaign_attachment_apply` only after explicit confirmation of each
preview and separate acknowledgement `non_atomic_write_acknowledged:true`.
Policy creation requires an empty collection with `_page.totalCount: 0`.
Another user or API can publish or change the campaign between the final read
and write; protection is not atomic. Inspect the asynchronous workflow and exact
readback with `lab_ajo_campaign_attachment_status`; never retry an uncertain
write. The package has no configured surface or content modifications, and
verification does not establish readiness. Other campaign/channel shapes,
Web package and content-authoring writes are unverified. These tools do not
publish, activate or send.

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

### New-profile acceptance

Preflight readiness and inlet acceptance are not stored-data verification.
Compare the emitted writable fields, including false booleans, arrays and
numbers, with AEP Profile readbacks by both Email and ECID. For dual-load,
require one matching Snowflake CRM row with the same EMAIL, ECID and CRMID;
supported supplied persona values are preserved by the shared CRM contract;
missing operational values are generated separately, not every XDM path mirrored.
Inspect scheduled source-batch mappings separately from merged Profile values.
Historical failed records do not block acceptance of verified new profiles and
must not be repaired or replayed without separate approval.

For complete non-travel enrichment reads, select one registered `table_key`,
use a small `event_limit`, then pass `nextOffset` as `event_offset` until
`hasMore` is false. Compare the accumulated rows with `totalCount`; legacy
`count` is the returned page count. Travel has a separate readback path.

Use focused tools when available. Rows marked **General only** use the installed full-catalog integration:

| Tool / resource | Purpose |
|-----------------|--------|
| **`lab_get_execution_framework`** — General only | **criticalRules** at top + workflows, dataflow pattern, when to use generate vs update vs event |
| **`lab_get_industry_playbook`** — General only | Per-industry persona paths, language/testProfile rules, dataflow manifest shape, failure_modes |
| **`lab_confirm_profile_generation`** | **Ask colleague first** — format rules, questions, prefs preview; `confirmed:true` persists base email + mobile |
| **`lab_confirm_generation_plan`** — General only | Read-only preview of next scaled email (does not consume counter) |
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
7. **Shared generation counter** — Portal and MCP share Firestore `labProfileGenerationPrefs` per uid+sandbox (keyed by MCP API key `principalUid`). **Call `lab_confirm_profile_generation` before first generate** — ask colleague to confirm base email + domain; then omit email on `lab_generate_profile` (or `use_stored_prefs:true`) to atomically reserve `<local>+DDMMYYYY-N@<domain>`. Custom emails **must** match `+DDMMYYYY-N` or MCP rejects with format guidance. **Brand scrape profile tools** use the same prefs by default — persona **names** overlay on attributes but **email never** comes from `homepage.{name}@domain`. Static **mobilePhone.number** comes from prefs. Configure via `lab_set_generation_prefs` or Profile Viewer base email field.
8. **Brand scrape industry** — `lab_get_brand_scrape` / `lab_resolve_brand_scrape` expose `scrape_industry`, `lab_industry`, and `industry_source`. Profile tools (`lab_generate_profile_from_brand_scrape`, `lab_prepare_demo_from_brand_scrape`) **default to scrape-inferred `lab_industry`** for dual-stream generate (e.g. Food & beverage → `retail`, Travel & Hospitality → `travel`). **Never pass `industry` unless the user explicitly asks to override.** If `warnings` mention infra, call `lab_sandbox_profile_config` for that `lab_industry` (and `generic` when dual-stream).
9. **Decisioning Edge evaluate** — use `lab_decision_lab_config` then `lab_decisioning_edge_evaluate` (POST `/api/decisioning/edge-evaluate`, **not** `/api/aep`). Pass **email + ecid** from generate; ECID primary when both. Don't hand-roll a "fetch profile → mint identity → re-run" sequence — the tool already does this in one call: `auto_fetch_ecid` (default true) reads any ecid already merged onto the UPS profile; if none exists and the first Edge pass returns zero propositions, it automatically asks Edge to mint a real ECID and retries once with email + that ECID together (the same combination a live browser page sends on first visit). Check `evaluate.autoResolvedEcid` in the response to see whether that retry fired. If propositions are still empty after it, that's a real eligibility-condition failure on the ExD/AJO side, not an identity-binding problem — don't keep guessing at identity inputs past that point. Follow with `lab_explain_decision_response` and `lab_decisioning_resolve_treatment_name` for offer-item ids. Sandbox allowlist required.
10. **Decisioning catalog** — call `lab_decisioning_capabilities` first for the full surface (entity types, write/delete guardrails, id-or-name resolution, known gaps) without an Adobe call. Otherwise use allowlisted DPS proxies only: `lab_decisioning_catalog_schema` → `lab_decisioning_catalog_list` / `lab_decisioning_catalog_get` → `lab_decisioning_catalog_assess`. **offer-items** requires **x-schema-id** (Firestore `/api/catalog/config` or auto-detect). For complete inventory, pass each opaque `nextCursor` as `cursor` until `hasMore` is false; `limit` is at most 50. Cursors bind entity type and offer schema; legacy offer cursors without schema require the same explicit `schemaId`, or restart if unknown. Never call `/api/aep` from MCP. Run **assess** before Edge evaluate demos. `entity_type` also accepts **offer-rules** (eligibility rules), **ranking-formulas**, **placements**, and **tags**.
11. **Decisioning catalog writes** — create: `lab_decisioning_catalog_change_preview` (`item`) → `lab_decisioning_catalog_change_apply` (unchanged item + preflight_id + exact confirmation). Update: same tools with `patches` (JSON Patch array — only the named fields are touched) instead of `item`. Delete: `lab_decisioning_catalog_delete_audit` (get exact `expected_name` and check `referencedBy`) → explicit colleague confirmation → `lab_decisioning_catalog_delete_apply`. Never call delete_apply without a delete_audit in the same conversation. Bulk create/update (1–200 items, DPS has no batch endpoint): `lab_decisioning_catalog_bulk_apply` with one `confirmed:true` for the whole batch, then poll `lab_batch_job_status`. Use `lab_audience_list` to find an audience id for an offer-rule condition rather than guessing.
12. **Decisioning clone and compound builders** — `lab_decisioning_catalog_clone_preview` duplicates any entity type (recursive find/replace substitutions), then hands off to the existing `change_apply`. `lab_decisioning_ranking_formula_preview` builds a ranking formula from a `formula_type` enum instead of the raw payload. Both still end with `lab_decisioning_catalog_change_apply` — there is no separate apply tool for these.
13. **Decisioning eligibility attach point — ask, never guess** — `lab_decisioning_selection_strategy_preview` (strategy-level, one rule gates the whole collection) and `lab_decisioning_attach_offer_eligibility_preview` (offer-level, each offer carries its own) both refuse to set an eligibility rule unless the colleague has **explicitly** said which level they want in this conversation — "target audience X for these offers" names the scope, not the attach point. When ambiguous, ask: "Do you want the eligibility at the OFFER level (differentiated targeting later) or the STRATEGY level (simpler, one rule for the whole collection)?" and wait for the answer before setting `user_explicitly_chose_offer_level` / `user_explicitly_chose_strategy_level`. Either tool's `audience_id_or_name` (mutually exclusive with `eligibility_rule_id_or_name`) auto-wraps an RT-CDP audience into a reused-by-name `Audience: <name>` eligibility rule instead of requiring one authored by hand; if it doesn't exist yet, create it first via the returned `change_preview` payload.
14. **Decisioning schema extend** — `lab_decisioning_schema_extend_preview` (1–50 `{name, type, ...}` fields) → `lab_decisioning_schema_extend_apply` (unchanged `fields` + `preview_hash` + `confirmed:true`, no confirmation phrase). Add-only: a same-name field with a different shape is a `conflict`, never applied. If the field group changed since preview, apply fails closed with `error: "schema_drifted"` — re-run the preview.
15. **Decisioning bulk tagging** — `lab_decisioning_tag_bulk_preview` (`action: attach|detach|replace`, 1–20 tags, `offer_selector` of `ids` / `name_prefix` / `collection`) → `lab_decisioning_tag_bulk_apply` (`sandbox`, `preview_hash`, `confirmed:true` — no need to resend tags/offers) → poll `lab_batch_job_status`. `replace` overwrites an offer's entire tag set instead of merging/subtracting. If interrupted, resume with `resume_token` set to the returned `job_id` instead of restarting. `offer_selector.collection` only works when the collection carries an explicit member-id list; use `ids` or `name_prefix` otherwise.
16. **Brand scrape offline fallback** — when `lab_brand_scrape` returns `scrapeStatus: failed` or crawl is blocked (403/bot protection), **do not retry crawl in a loop**. Chain: **`lab_brand_scrape_brief`** → colleague runs external LLM or manual Chrome save-page + Image Eye → **`lab_brand_scrape_upload`** with `upload.zip_base64` (≤30 MB, ~40 files) → **`lab_poll_brand_scrape`** → optional **`lab_build_demo_website`**. Resource: `lab://framework/brand-scrape-offline`. Upload path matches Portal Options → HTML upload (Alan/kirkham sandboxes).
17. **Snowflake full profile readback** — **NEVER** tell the user to run Snowflake console SQL or raw Snowflake MCP `SELECT *` for dual-load verification. After `lab_generate_profile` with `dual_load_snowflake:true`, call **`lab_snowflake_get_profile_by_email`** (preferred) or **`lab_snowflake_query_profiles`** with `email=<same email>`. Response includes `profiles[].columns` with **all returned** AGENTIC_TRAVEL columns plus `createdAt` from `_RECORDCREATEDTIMESTAMP`. Supported supplied persona fields are preserved; missing operational fields are generated. This is not a mirror of every XDM path. Requires a user-generated MCP key or validated Adobe IMS Portal enrollment.
18. **Live Activity confirmation gate** — use **`lab_live_activity_list_templates`** → **`lab_live_activity_profile_context`** → **`lab_live_activity_preflight`**. Profile context returns the ECID recipient and, when present, suggests `live_activity_id` from **`liveActivityPushNotificationDetails.0.token`**. When a colleague supplies a campaign ID, call **`lab_live_activity_save_execution_state`** so the same per-user, per-sandbox value restores in the Portal UI; preflight also persists supplied execution IDs as a fallback. Ask only for `missingFields`; when ready, show the redacted summary and obtain explicit colleague confirmation before **`lab_live_activity_send`**. AJO unitary execution still uses **ECID** as the recipient. Never pass arbitrary payloads or claim the campaign asset is being edited.
19. **RTDB demo configuration is inspect → preview → confirm → apply** — use **`lab_demo_config_inspect`** first; **`lab_demo_config_preview`** with explicit changes or a complete `scrape_id`; show the diff; then **`lab_demo_config_apply`** only after explicit colleague confirmation. The Firebase API derives the workspace from the user-generated MCP key or independently validated Adobe IMS Portal enrollment and creates a reversible revision. Never write raw RTDB JSON, protected/uncatalogued paths, or use the shared ops key.
20. **Audience deletion is list → audit → exact confirmation → single delete** — use **`lab_audience_list`** to find candidates, then **`lab_audience_audit`** for one exact `id`. Show sandbox, ID, name, dependencies/dependents and audit limitations; obtain explicit colleague confirmation of that exact ID + name before **`lab_audience_delete`**. Requires a user-generated MCP key or validated Adobe IMS Portal enrollment scoped to the same sandbox. Never use `/api/aep`, infer confirmation, or batch-delete.
21. **Cloud customer packages use one governed preview** — inspect `lab_demo_assets_inspect.customerLibrary` and classify every visible path as customer or shared. `lab_demo_customer_save` saves all selected files plus nine approved branding fields without touching live data. Prefer `lab_demo_customer_switch` for saved-revision restore, staged attachment replacements or scrape preparation. Resolve outgoing names and every missing branding field with the colleague; never invent them. Review every image, keep/delete path and RTDB change, then apply the single `preflight_id` with explicit confirmation and a request-bound idempotency key. After timeouts use `lab_demo_customer_operation`, not automatic retries. Legacy `lab_demo_assets_restore` restores image slots only, not complete customers.
22. **PDF preparation is inspect → preview/analyse → generate or publish → visually verify** — use **`lab_pdf_capabilities`** first. HTML should pass through **`lab_pdf_html_preview`** before **`lab_pdf_generate`**. Documents are previewed through the generated PDF link. Use a fresh idempotency key for each new PDF and reuse it only for an exact retry. Use **`lab_pdf_job_list`** to recover stored output. Analyse server templates before publishing; publication and archive require explicit confirmation. Never place PDF binary in model context or use the broad operational `X-PDF-API-Key`.
23. **Firefly creative media is capabilities → preview → exact confirmation → one submit → status** — use **`lab_firefly_capabilities`**, then the matching image, video, speech, transcription, or dubbing preview tool. Use **`lab_firefly_audio_voice_list`** before speech when a voice ID is needed. Show the request, preflight ID, and billable/media-processing warning; call apply only with the unchanged request and exact confirmation. Never automatically retry a submit. Poll every media job with **`lab_firefly_job_status`**; use **`lab_firefly_job_cancel`** only for Adobe generation jobs that provide a cancel URL. Firefly credentials are server-side; never ask the colleague for a client secret.
24. **Creative production is capabilities → preview → exact confirmation → one submit → status** — use `lab-v2-creative` for Photoshop v2 including Lightroom-style edits, InDesign data merge, Substance 3D rendering, Express tagged-template variations, and Illustrator Image Trace. Run `lab_creativity_access_probe` only for no-processing-cost token evidence and do not equate it with operation access. Every apply must match its unchanged preview and exact confirmation and must never be retried automatically after an ambiguous response. Poll only the returned allowlisted Adobe URL with `lab_creativity_job_status`. Keep Firefly generation in `lab-v2-firefly`; do not invent Express Review operations while its public contract remains unverified.
25. **Measurement quality is read-only and evidence-based** — use **`assurance_session_list`** then **`assurance_event_inspect`** for bounded metadata, **`launch_property_audit`** and **`launch_environment_list`** for Tags configuration, and **`status_incident_correlate`** for a maximum 31-day incident window. Raw Assurance payload values are intentionally omitted. Do not claim tenant access until a live read succeeds.
26. **Place context (profiles + events, map-ready)** — every generated profile carries `_<tenant>.profilePlaceContext` (lat/lon, city, regionCode, countryCode, neighborhood, lastSeenAt, source; geohash derived server-side). `lab_generate_profile` / `lab_generate_profiles_batch` accept `place_mode` (`featured` default = ten common areas: riyadh, dubai, london, new york, paris, tokyo, sydney, singapore, são paulo, mumbai; `global` = a real city anywhere on Earth, population-weighted from the 6,000+ city catalog; `area` = `place_area`) and `place_area` (featured key or any catalog city, e.g. `"Nairobi"`, `"Portland, US"`). Batches of **10+ auto-cluster** (`cluster_size` default 12, min k=10) so every cluster clears the k=10 hotspot suppression — the response returns `place_clusters`; pass `place_clustering:false` only for scattered points. Events: pass the profile's `place_context.city` as `place_area` on `lab_send_profile_event` / `lab_send_profile_events_batch` (top-level default for all steps, or per step), or an explicit `event_place` object — never hand-build `placeContext`. `lab_seed_geo_demo` seeds any featured area or catalog city and stamps the same point on the seeded profile and its event. Generated profile places mirror to Firestore `labGeoProfilePlaces` (5-dp, geohash7, neighborhood, 30-day TTL), which `lab_audience_geo_hotspots` reads; each hotspot's `label` is the most common `neighborhood` (district/POI) in that k≥10 cell, so set a meaningful `neighborhood` when you want named hotspots.

### How the lab executes

1. **Onboard** (new sandbox): `lab_sandbox_profile_config` → `lab_onboard_sandbox` (plan / execute / execute_all) until each industry Firestore connection has `streaming.url`, `flowId`, `datasetId`, `schemaId`, `xdmKey` and profile is enabled on the dataset. **HTTP API dataflows:** lab MCP creates schema/FGs/dataset; Coworker **dx-api** creates Flow Service connections + dataflow.
2. **Generate**: `lab_generate_profile` POSTs to `/api/profile/generate` — streams XDM via per-industry HTTP API connections. **Non-generic industries dual-stream automatically:** step 1 `industry generic` (generic-owned paths), step 2 `industry travel|fsi|…` with `appendIfExisting` (industry-owned paths, same email/ECID). `randomize:true` builds correlated attributes in MCP `personaBuilder/` (mirrors Profile Viewer **Generate**). Pass partial `attributes` with `randomize:true` to merge overrides onto the randomized base (Portal parity: honor user-provided fields). Default `testProfile:true`.
3. **Update**: `lab_update_profile` — **full-snapshot stitch** only (fetch UPS → merge changes → stream ALL writable rows for that industry). Never minimal deltas.
4. **Events**: `lab_send_profile_event` appends ExperienceEvents via `/api/events/generator`. Minimal calls use `sandbox`, `email`, `ecid`, `event_type`, `channel`, `timestamp`. For travel/media/retail/etc. detail, add `industry` plus optional flat `industry_fields`; omit fields for safe defaults. The MCP builds the nested rich payload—never pass custom XDM, schema refs, mixins, tenant blobs, `view_name`, or `view_url`. **Identity**: pass email **and** ecid from `lab_generate_profile`. Default `target_id`: `lab-event-tool-edge`. Dry-run: `lab_preflight_profile_event`. Batch `events[]` supports the same governed industry fields per step.

### Test data conventions

#### Email scaler (Portal + MCP — shared Firestore counter)

Profile Generation in Profile Viewer and all MCP generate tools share **`labProfileGenerationPrefs`** per uid+sandbox (keyed by MCP API key `principalUid`).

| Concept | Example | Notes |
|---------|---------|--------|
| **Base email** (stored) | `apalmer@adobetest.com` | Set via Profile Viewer base email field, `lab_set_generation_prefs`, or **`lab_confirm_profile_generation`** with `confirmed:true` |
| **Scaled profile email** (generated) | `apalmer+14072026-3@adobetest.com` | Pattern: **`<local>+DDMMYYYY-N@<domain>`** — today's date + daily counter **N** |
| **Mobile** (static) | `+447425627462` | E.164 from prefs; applied to every generated profile |
| **How to reserve** | Omit `email` on `lab_generate_profile` | Default `use_stored_prefs:true` atomically reserves next counter via `POST /api/lab/generation-prefs/next-email` |

**Before first generate on a sandbox:** call **`lab_confirm_profile_generation`** — read `questionsForColleague` + `formatRules`, ask the colleague, then persist with `confirmed:true` + `base_email`. **`lab_prepare_demo_from_brand_scrape`** blocks the profiles step when prefs are missing and returns the same hints. General-only **`lab_mcp_first_run_setup`** does too.

- **Email format (required)**: `<local>+DDMMYYYY-N@<domain>` — e.g. `apalmer+14072026-3@adobetest.com` (today's date + daily counter N). Legacy `travel.demo+001@adobetest.com` is **rejected** by MCP guardrails.
- **Base email**: stored in Firestore `labProfileGenerationPrefs` (Profile Viewer Profile Generation field or `lab_set_generation_prefs`). MCP `lab_generate_profile` **omits email** to auto-reserve the next counter value.
- **Mobile**: static E.164 from prefs — lab default **`+447425627462`** (visible in Portal + MCP responses).
- **segment_hint** (with `randomize:true`): travel `hotel_high_value` \| `hotel_reactivation` \| `active_flyer` \| `lapsed_flyer`; fsi `high_net_worth` \| `credit_rebuild`; retail `loyalty_vip` \| `cart_abandoner`.
- **active_flight** (travel, with `randomize:true`): `true` makes an upcoming (≤30 days) or in-the-air flight. That sets `individualCharacteristics.travel.flightBookings.activeFlight` to `"Yes"` and fills the `next*` leaves. `false` makes a completed trip: `"No"`, with `last*` leaves only. Omitting it picks at random. An explicit value overrides `active_flyer`/`lapsed_flyer`. Every travel persona also carries trip detail under `travelReservations.flightReservations.*`: airport names and cities, departure/arrival datetimes with local offsets, duration, `flightStatus`, `tripType`, the return leg, seat, bags and booking channel/date. The flag needs **Profile Travel v2** attached; provision step 2 creates and attaches it if missing.
- **Industry aliases**: `telco` / `telecommunications` → `telecom`; `public` → `generic`.
- **Known-profile events** (MCP / Event tool): after `lab_generate_profile`, capture **ecid** from response. Send with **both** email + ecid so `identityMap.ECID` is primary and `identityMap.Email` secondary; `_demoemea.identification.core` carries the same strings. The General endpoint's `lab_get_execution_framework` contains the full rule.
- **Anonymous Edge** (Web SDK demos): `getIdentity` then `sendEvent` with `identityMap.ECID` **and** `_<tenant>.identification.core.ecid` (same ECID string). See `docs/ANONYMOUS_EDGE_DEMO_PATTERN.md`.
- **Profile Core v2 top-up**: travel sandboxes need `travelReservations.*` + `hotel.*` tenant leaves — provision step 2 runs ADD-only patch from `profileCoreV2Manifest.js`.

### Example prompt that needs zero manual context

> Call **lab_mcp_access_info**. Then **lab_confirm_profile_generation** for sandbox apalmer — show the format rules and next preview email. When confirmed, **lab_preflight_profile_generate** target aep, industry travel. If ready, **lab_generate_profile** target aep, sandbox apalmer industry travel, **omit email** (stored prefs), randomize true, segment_hint `hotel_reactivation`. Verify with **lab_get_profile** — email should use the `+DDMMYYYY-N` scaled form.

### One-shot full demo prep (confirm → scrape → profiles → events)

> Sandbox **apalmer**, customer site **https://example-brand.com**. (1) **lab_mcp_access_info**. (2) **lab_resolve_brand_scrape** url — if `need_new_scrape`, run one **lab_brand_scrape** with `include: { personas: true, segments: true, demoWebsite: true }`, `wait_for_complete: true`. (3) **lab_prepare_demo_from_brand_scrape** with `steps: { profiles: true, events: true }` — omit industry and email. If it reports missing generation preferences, use **lab_confirm_profile_generation**, ask for the base email, then retry. (4) Open the returned demo URL. (5) Verify each scaled email with **lab_get_profile** and **lab_profile_activity** after the normal UPS delay.

## Full workflow playbook

The critical rules above cover what to always enforce. For the complete numbered workflow catalog — sandbox onboarding, Snowflake dual-load, decisioning Edge evaluation, brand scraping (including the offline fallback), event infrastructure setup, batch seeding, RTDB demo config, audience/AJO cleanup, and AJO Live Activity — see **`references/workflows.md`**. Load it when a task matches one of those areas rather than trying to hold the whole catalog in context up front.
