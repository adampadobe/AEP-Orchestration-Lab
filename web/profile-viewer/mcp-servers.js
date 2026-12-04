/**
 * MCP servers reference — renders catalog from static data (no secrets).
 */
(function () {
  'use strict';

  /**
   * @type {Array<{
   *   id: string;
   *   section: 'adobe' | 'lab' | 'thirdParty';
   *   name: string;
   *   product: string;
   *   mcpUrl: string;
   *   summary: string;
   *   useCases: string[];
   *   configNotes: string;
   *   configName?: string;
   *   connectionKind?: string;
   *   toolCount?: number;
   *   caution?: boolean;
   *   docUrl?: string;
   *   docLabel?: string;
   * }>}
   */
  const MCP_SERVERS = [
    {
      id: 'aep-orchestration-lab-mcp',
      configName: 'aep-lab-general',
      section: 'lab',
      dropdownLabel: 'General demo prep',
      name: 'AEP Lab — General demo preparation',
      product: 'Complete Lab MCP · 274 tools',
      mcpUrl: 'https://aep-lab-profile-mcp-109406613852.us-central1.run.app/mcp',
      summary:
        'The complete, backward-compatible Lab MCP for broad and multi-step demo preparation. Existing connections continue to work unchanged.',
      useCases: [
        'Generate and batch-seed golden test profiles',
        'Brand scrape → profiles, events, and Client Journey demo prep',
        'Send experience events and verify profile activity',
        'Check sandbox infra and onboard profile pipelines',
        'Diagnose the owner-scoped scheduled profile seeder',
        'Preview and apply audited skip-only scheduler recovery',
        'Read AJO channel configuration inventories and inspect bounded metadata',
        'Create confirmation-gated AJO Web, In-App, Content Cards, and Code-Based Experience drafts (web platform only)',
        'Prepare scheduled marketing campaign drafts and code-message decision policies with explicit confirmation',
      ],
      configNotes:
        'Choose this key-based connection for broad work, first-run setup, infrastructure, Snowflake, or administration. AJO channel inventory and inspection are read-only. Web, In-App, Content Cards, and Code-Based Experience drafts require preview and explicit confirmation; the three non-Web types support only directly verified web-platform payloads. Scheduled marketing campaign drafts and code-message policy attachments are limited to verified shapes and require confirmation; attachments have a non-atomic race. Mobile and other-platform variants, publishing, and activation are unsupported. The Adobe CX Coworker v2 and GitHub Copilot CLI marketplace plugins also install all eighteen focused integrations.',
      connectionKind: 'Complete · backward compatible',
      toolCount: 274,
      docUrl:
        'https://github.com/adampadobe/AEP-Orchestration-Lab/blob/main/tools/aep-lab-profile-mcp/README.md',
      docLabel: 'AEP Orchestration Lab MCP README',
    },
    {
      id: 'aep-lab-entry',
      configName: 'aep-lab-entry',
      section: 'lab',
      dropdownLabel: 'Entry point — capability directory',
      name: 'AEP Lab — Entry point',
      product: 'Focused read-only MCP · 5 tools',
      mcpUrl: 'https://aep-lab-profile-mcp-109406613852.us-central1.run.app/mcp/entry',
      summary:
        'A read-only capability directory that explains each Lab context, recommends the smallest one for a prompt, and plans cross-context workflows.',
      useCases: [
        'Discover which MCP context owns a capability',
        'Choose the focused integration that matches the task',
        'Plan a customer demo workflow across several Lab domains',
      ],
      configNotes:
        'The Adobe CX Coworker v2 and GitHub Copilot CLI marketplace plugins install this directory, General, and all eighteen focused integrations. In Coworker, use those installed integrations directly: Coworker does not refresh tools loaded later by lab_load_toolset.',
      connectionKind: 'Focused · read-only entry point',
      toolCount: 5,
      docUrl:
        'https://github.com/adampadobe/AEP-Orchestration-Lab/blob/main/tools/aep-lab-profile-mcp/README.md',
      docLabel: 'Entry point reference',
    },
    {
      id: 'aep-lab-demo-prep',
      configName: 'aep-lab-demo-prep',
      section: 'lab',
      dropdownLabel: 'Focused demo prep',
      name: 'AEP Lab — Customer demo preparation',
      product: 'Focused Lab MCP · 38 tools',
      mcpUrl: 'https://aep-lab-profile-mcp-109406613852.us-central1.run.app/mcp/demo-prep',
      summary:
        'A focused customer-preparation context for research, stable hosted imagery, governed demo configuration, and end-to-end orchestration.',
      useCases: [
        'Scrape and inspect public customer brand evidence',
        'Preview stable logo, hero, mobile, and channel asset replacements',
        'Back up the active customer and restore an earlier revision',
        'Browse folders, name full-workspace backups and preview exact restore',
        'Privately upload/convert files, then confirm publication, replacement or rename',
        'Preview allowlisted RTDB customer values before applying them',
      ],
      configNotes:
        'Choose this for cloud customer snapshots, exact-path image replacements and approved RTDB branding. Review one combined preview before confirming; shared assets stay untouched. Coworker v2 and Copilot use a personal sandbox-scoped Portal key; v2 resolves it from Your secrets.',
      connectionKind: 'Focused',
      toolCount: 38,
      docUrl:
        'https://github.com/adampadobe/AEP-Orchestration-Lab/blob/main/tools/aep-lab-profile-mcp/README.md',
      docLabel: 'Demo preparation tools reference',
    },
    {
      id: 'aep-lab-profiles',
      configName: 'aep-lab-profiles',
      section: 'lab',
      dropdownLabel: 'Profiles and events',
      name: 'AEP Lab — Profiles',
      product: 'Focused Lab MCP · 23 tools',
      mcpUrl: 'https://aep-lab-profile-mcp-109406613852.us-central1.run.app/mcp/profile',
      summary:
        'A focused profile lifecycle context with shared per-user, per-sandbox generation preferences across Profile Viewer and MCP.',
      useCases: [
        'Review or update the shared base email, mobile, test-profile setting, and daily counter',
        'Check profile and ingestion readiness',
        'Generate, update, and inspect golden test profiles',
        'Send governed industry events and inspect activity',
        'Verify and enrich Snowflake dual-loaded profiles',
      ],
      configNotes:
        'Choose this for profile creation through behavioural enrichment and Snowflake readback. Personal Portal keys resolve the same Firebase user preferences as Profile Viewer; omitting email transactionally reserves the next +DDMMYYYY-N address.',
      connectionKind: 'Focused',
      toolCount: 23,
      docUrl:
        'https://github.com/adampadobe/AEP-Orchestration-Lab/blob/main/tools/aep-lab-profile-mcp/README.md',
      docLabel: 'Profile tools reference',
    },
    {
      id: 'aep-lab-snowflake',
      configName: 'aep-lab-snowflake',
      section: 'lab',
      dropdownLabel: 'Snowflake workspace',
      name: 'AEP Lab - Snowflake workspace',
      product: 'Focused Lab MCP - 16 tools',
      mcpUrl: 'https://aep-lab-profile-mcp-109406613852.us-central1.run.app/mcp/snowflake',
      summary: 'Policy-scoped SQL jobs, metadata, data checks, approved table/data/grant changes and Cortex Agent delegation. Disabled until an administrator enables workspace access.',
      useCases: [
        'Explore tables and run bounded read-only SQL jobs',
        'Check nulls, duplicates, row counts and freshness',
        'Preview a typed change, obtain separate Portal approval, then apply once',
        'Delegate questions to an approved Snowflake Cortex Agent',
      ],
      configNotes: 'Saved profile-generation credentials do not automatically enable this workspace. The MCP cannot approve its own changes. Unknown outcomes require reconciliation, not resubmission. Cortex may incur AI charges and invoke configured tools.',
      connectionKind: 'Focused - governed workspace',
      toolCount: 16,
      docUrl: 'https://github.com/adampadobe/AEP-Orchestration-Lab/blob/main/docs/SNOWFLAKE_INTEGRATION.md',
      docLabel: 'Snowflake workspace activation',
    },
    {
      id: 'aep-lab-commerce',
      configName: 'aep-lab-commerce',
      section: 'lab',
      dropdownLabel: 'Adobe Commerce demo preparation',
      name: 'AEP Lab — Adobe Commerce preparation',
      product: 'Focused governed MCP · 19 tools',
      mcpUrl: 'https://aep-lab-profile-mcp-109406613852.us-central1.run.app/mcp/commerce',
      summary:
        'A focused Adobe Commerce as a Cloud Service context for inspecting, building, validating, and safely cleaning up catalog-driven demos.',
      useCases: [
        'Verify the configured Commerce organization and ACCS instance',
        'Inspect stores, products, attributes, categories, assignments, inventory sources, and media',
        'Preview and explicitly confirm curated product, category, assignment, or inventory changes',
        'Audit exact deletion targets before a separately confirmed delete',
        'Discover and validate shopper-facing storefront data with guarded GraphQL queries',
      ],
      configNotes:
        'REST writes use a closed operation allowlist, fresh-state preflight IDs, exact confirmation, one non-retried request, and readback. Arbitrary REST calls and GraphQL mutations/subscriptions are rejected. Adobe credentials remain in Firebase Functions secrets.',
      connectionKind: 'Focused · governed writes',
      toolCount: 19,
      docUrl:
        'https://github.com/adampadobe/AEP-Orchestration-Lab/blob/main/tools/aep-lab-profile-mcp/README.md',
      docLabel: 'Commerce preparation tools reference',
    },
    {
      id: 'aep-lab-commerce-optimizer',
      configName: 'aep-lab-commerce-optimizer',
      section: 'lab',
      dropdownLabel: 'Commerce Optimizer preparation',
      name: 'AEP Lab — Commerce Optimizer preparation',
      product: 'Focused governed MCP · 15 tools',
      mcpUrl: 'https://aep-lab-profile-mcp-109406613852.us-central1.run.app/mcp/commerce-optimizer',
      summary: 'A focused Adobe Commerce Optimizer context for storefront inspection and governed catalog ingestion during demo preparation.',
      useCases: [
        'Verify the configured Commerce Optimizer organization and tenant',
        'Validate a public catalog view and price-book context',
        'Inspect searchable attributes, products, categories, and navigation',
        'Test recommendation units and guarded storefront GraphQL',
        'Preview and submit products, metadata, categories, price books, prices, and product layers',
        'Audit exact deletion batches before separately confirmed submission',
      ],
      configNotes: 'Storefront queries require a public catalog view ID and remain read-only. Data ingestion uses a closed operation allowlist, bounded batches, preflight IDs, exact confirmation, and one non-retried request. Accepted changes index asynchronously and should be verified with the catalog-view tools. Adobe credentials and the instance endpoint remain in Firebase secrets.',
      connectionKind: 'Focused · governed writes',
      toolCount: 15,
      docUrl: 'https://github.com/adampadobe/AEP-Orchestration-Lab/blob/main/tools/aep-lab-profile-mcp/README.md',
      docLabel: 'Commerce Optimizer preparation reference',
    },
    {
      id: 'aep-lab-firefly',
      configName: 'aep-lab-firefly',
      section: 'lab',
      dropdownLabel: 'Adobe Firefly creative media',
      name: 'AEP Lab — Adobe Firefly creative media',
      product: 'Focused governed MCP · 17 tools',
      mcpUrl: 'https://aep-lab-profile-mcp-109406613852.us-central1.run.app/mcp/firefly',
      summary: 'A focused Adobe Firefly context for governed image, video, text-to-speech, transcription, captions, and dubbing workflows.',
      useCases: [
        'Check Firefly readiness and supported aspect ratios',
        'Preview a prompt without consuming Firefly credits',
        'Submit one exactly confirmed Image 5 or Video generation',
        'List voices and generate speech from a confirmed script',
        'Transcribe audio or video and optionally produce translated SRT captions',
        'Dub audio or video with optional video lip sync',
        'Monitor the asynchronous Adobe job and retrieve its asset URL',
        'Look up your Firefly jobs and privately stage generated images for publication',
        'Cancel one exact job when needed',
      ],
      configNotes: 'Firefly credentials stay in Cloud Run Secret Manager. Generation is billable and non-idempotent, so apply requires a hash-bound preview and exact confirmation and is never retried automatically. Image publication requires a separate confirmed batch apply; staging is private and batch results may be partial.',
      connectionKind: 'Focused · governed generation',
      toolCount: 17,
      caution: true,
      docUrl: 'https://github.com/adampadobe/AEP-Orchestration-Lab/blob/main/tools/aep-lab-profile-mcp/README.md',
      docLabel: 'Firefly MCP workflow reference',
    },
    {
      id: 'aep-lab-creativity',
      configName: 'aep-lab-creativity',
      section: 'lab',
      dropdownLabel: 'Adobe creative production',
      name: 'AEP Lab — Adobe creative production',
      product: 'Focused governed MCP · 16 tools',
      mcpUrl: 'https://aep-lab-profile-mcp-109406613852.us-central1.run.app/mcp/creativity',
      summary: 'A focused production context for Photoshop v2, InDesign, Substance 3D, Adobe Express beta, and Illustrator APIs.',
      useCases: [
        'Combine auto tone, auto straighten, exposure, contrast, and saturation through Photoshop v2',
        'Merge CSV records into an InDesign template and produce personalised PDFs',
        'Render 3D product models with Substance 3D',
        'Inspect tagged Express templates and create text, image, video, PDF, or document variations',
        'Convert approved PNG/JPEG artwork to SVG with Illustrator Image Trace',
      ],
      configNotes: 'Lightroom-style edits use Adobe\'s unified Photoshop v2 endpoint. Processing applies require a hash-bound preview and exact confirmation and are never retried automatically. Token-only probes consume no creative processing credits. Firefly generation stays in the Firefly MCP; Express Review remains unimplemented until a public contract is verified.',
      connectionKind: 'Focused · governed production',
      toolCount: 16,
      caution: true,
      docUrl: 'https://github.com/adampadobe/AEP-Orchestration-Lab/blob/main/docs/ADOBE_API_CAPABILITY_ROADMAP.md',
      docLabel: 'Creative API capability and safety reference',
    },
    {
      id: 'aep-lab-adobe-capabilities',
      configName: 'aep-lab-adobe-capabilities',
      section: 'lab',
      dropdownLabel: 'Adobe API capabilities',
      name: 'AEP Lab — Adobe API capabilities',
      product: 'Focused read-only MCP · 4 tools',
      mcpUrl: 'https://aep-lab-profile-mcp-109406613852.us-central1.run.app/mcp/adobe-capabilities',
      summary: 'A reviewed 35-service Developer Console inventory with service-specific scopes, delivery phases, use cases, and bounded AJO and GenStudio access probes.',
      useCases: [
        'Understand which Adobe APIs are connected and what each can add to the Lab',
        'Choose narrow, task-specific IMS token scopes',
        'Inspect redacted AJO suppression or allow-list entries',
        'List approved GenStudio Experience summaries for orchestration',
      ],
      configNotes: 'All tools are read-only. The catalog distinguishes a connected service from token issuance, tenant verification, and operation verification. Suppression address and domain values are redacted server-side.',
      connectionKind: 'Focused · read-only',
      toolCount: 4,
      docUrl: 'https://github.com/adampadobe/AEP-Orchestration-Lab/blob/main/docs/ADOBE_API_CAPABILITY_ROADMAP.md',
      docLabel: 'Adobe API capability roadmap',
    },
    {
      id: 'aep-lab-measurement-quality',
      configName: 'aep-lab-measurement-quality',
      section: 'lab',
      dropdownLabel: 'Measurement quality',
      name: 'AEP Lab — Measurement quality',
      product: 'Focused read-only MCP · 6 tools',
      mcpUrl: 'https://aep-lab-profile-mcp-109406613852.us-central1.run.app/mcp/measurement-quality',
      summary: 'Read-only diagnostics across Adobe Assurance event metadata, Tags properties and environments, and Adobe Status incidents.',
      useCases: [
        'Find a recent Assurance session and inspect event metadata',
        'Audit Tags extensions and rules for one exact property',
        'List development, staging, and production Tags environments',
        'Correlate a problem window with relevant Adobe Status incidents',
      ],
      configNotes: 'All tools are bounded and read-only. Raw Assurance payload values are omitted. A successful read is reported separately from connected-service or token evidence.',
      connectionKind: 'Focused · read-only',
      toolCount: 6,
      docUrl: 'https://github.com/adampadobe/AEP-Orchestration-Lab/blob/main/tools/aep-lab-profile-mcp/README.md',
      docLabel: 'Measurement quality tool reference',
    },
    {
      id: 'aep-lab-figma',
      configName: 'aep-lab-figma',
      section: 'lab',
      dropdownLabel: 'Figma',
      name: 'AEP Lab — Figma',
      product: 'Focused MCP · 16 tools',
      mcpUrl: 'https://aep-lab-profile-mcp-109406613852.us-central1.run.app/mcp/figma',
      summary: 'Figma REST API through a server-held token, so Coworker can read designs without a Figma OAuth connection.',
      useCases: [
        'Summarise a Figma file and its pages from a pasted link',
        'Extract layout, colours, typography, and text for one frame',
        'Render a frame or component to PNG, JPG, SVG, or PDF',
        'List published components, styles, and comments',
      ],
      configNotes: 'Reads only, except figma_post_comment, which needs a preview and exact confirmation. Access is limited to files the server token can see.',
      connectionKind: 'Focused · read-mostly',
      toolCount: 16,
      docUrl: 'https://github.com/adampadobe/AEP-Orchestration-Lab/blob/main/tools/aep-lab-profile-mcp/README.md',
      docLabel: 'Figma tool reference',
    },
    {
      id: 'aep-lab-pdf-prep',
      configName: 'aep-lab-pdf-prep',
      section: 'lab',
      dropdownLabel: 'PDF preparation and storage',
      name: 'AEP Lab — PDF preparation',
      product: 'Focused Lab MCP · 14 tools',
      mcpUrl: 'https://aep-lab-profile-mcp-109406613852.us-central1.run.app/mcp/pdf',
      summary:
        'A focused PDF workspace for uploading HTML or documents, previewing merges, generating and storing PDFs, recovering recent jobs, and publishing server templates.',
      useCases: [
        'Preview JSON-personalised HTML before conversion',
        'Convert HTML, DOCX, Office documents, text, or images to PDF',
        'Retrieve private preview and download links for stored PDFs',
        'Analyse, validate, publish, and archive user-owned server templates',
      ],
      configNotes:
        'Choose this for PDF demo preparation. Generated files are private for 14 days; publishing and archiving require explicit confirmation. Coworker v2 and Copilot reuse their personal sandbox-scoped Portal key.',
      connectionKind: 'Focused · private PDF workspace',
      toolCount: 14,
      docUrl:
        'https://github.com/adampadobe/AEP-Orchestration-Lab/blob/main/docs/COWORKER_PDF_PREP_MCP.md',
      docLabel: 'Coworker PDF preparation guide',
    },
    {
      id: 'aep-lab-audiences',
      configName: 'aep-lab-audiences',
      section: 'lab',
      dropdownLabel: 'Audience audit and delete',
      name: 'AEP Lab — Audiences',
      product: 'Focused Lab MCP · 4 tools',
      mcpUrl: 'https://aep-lab-profile-mcp-109406613852.us-central1.run.app/mcp/audiences',
      summary:
        'A governed audience audit context with an exact, confirmation-gated single-audience delete operation.',
      useCases: [
        'List and search audiences',
        'Inspect one audience before changing it',
        'Delete one exact audience after explicit confirmation',
      ],
      configNotes:
        'Choose this for audience inventory and cleanup. Destructive calls require an exact audience id and explicit confirmation. Coworker v2 and Copilot reuse their personal sandbox-scoped Portal key.',
      connectionKind: 'Focused · controlled delete',
      toolCount: 4,
      caution: true,
      docUrl:
        'https://github.com/adampadobe/AEP-Orchestration-Lab/blob/main/tools/aep-lab-profile-mcp/README.md',
      docLabel: 'Audience tools reference',
    },
    {
      id: 'aep-lab-decisioning',
      configName: 'aep-lab-decisioning',
      section: 'lab',
      dropdownLabel: 'Decisioning',
      name: 'AEP Lab — Decisioning',
      product: 'Focused Lab MCP · 29 tools',
      mcpUrl: 'https://aep-lab-profile-mcp-109406613852.us-central1.run.app/mcp/decisioning',
      summary:
        'Edge evaluation, catalog inspection, diagnostics, explanations, and governed create/update/delete plus async ' +
        'bulk migration across offer-items, item-collections, selection-strategies, eligibility rules, ranking ' +
        'formulas, and placements. Also add-only schema field extension and async bulk tag attach/detach.',
      useCases: [
        'Evaluate Edge decisions for a profile',
        'Browse decisioning catalog objects',
        'Check health and explain decision results',
        'Create, update, or governed-delete a decisioning catalog object',
        'Bulk-migrate hundreds of decision items into a sandbox',
        'Add a missing custom field to the offer-items schema',
        'Attach or detach tags across many offers at once',
        'Inspect AJO Loyalty challenges, configuration, and member progress',
      ],
      configNotes:
        'Choose this for Decision Lab, Edge decisioning, and catalog management work. Destructive deletes require an audit and explicit confirmation. Coworker v2 and Copilot use a personal sandbox-scoped Portal key; v2 resolves it from Your secrets.',
      connectionKind: 'Focused · controlled delete',
      toolCount: 29,
      caution: true,
      docUrl:
        'https://github.com/adampadobe/AEP-Orchestration-Lab/blob/main/tools/aep-lab-profile-mcp/README.md',
      docLabel: 'Decisioning tools reference',
    },
    {
      id: 'aep-lab-ajo-cleanup',
      configName: 'aep-lab-ajo-cleanup',
      section: 'lab',
      dropdownLabel: 'AJO journey and campaign cleanup',
      name: 'AEP Lab — AJO cleanup',
      product: 'Focused Lab MCP · 7 tools',
      mcpUrl: 'https://aep-lab-profile-mcp-109406613852.us-central1.run.app/mcp/ajo-cleanup',
      summary:
        'A governed AJO journey and campaign audit context with exact, confirmation-gated single-asset deletion.',
      useCases: [
        'List and search AJO journeys and campaigns',
        'Audit one exact asset and its current lifecycle state',
        'Delete one eligible journey or Draft campaign after explicit confirmation',
      ],
      configNotes:
        'Choose this for AJO inventory and controlled cleanup. Deletes require an exact ID, name, status, and explicit confirmation. Coworker v2 and Copilot reuse their personal sandbox-scoped Portal key.',
      connectionKind: 'Focused · controlled delete',
      toolCount: 7,
      caution: true,
      docUrl:
        'https://github.com/adampadobe/AEP-Orchestration-Lab/blob/main/tools/aep-lab-profile-mcp/README.md',
      docLabel: 'AJO cleanup tools reference',
    },
    {
      id: 'aep-lab-ajo-oc-datasets',
      configName: 'aep-lab-ajo-oc-datasets',
      section: 'lab',
      dropdownLabel: 'AJO Orchestrated Campaign datasets',
      name: 'AEP Lab — Orchestrated Campaign datasets',
      product: 'Focused Lab MCP · 4 tools',
      mcpUrl: 'https://aep-lab-profile-mcp-109406613852.us-central1.run.app/mcp/ajo-oc-datasets',
      summary:
        'Read-only Orchestrated Campaign dataset status, Adobe eligibility validation, and enablement job tracking.',
      useCases: [
        'Inspect exact relational dataset status',
        'Validate Adobe Orchestrated Campaign eligibility',
        'Track an owned enablement job',
      ],
      configNotes:
        'Read-only focused connection. Use General for governed preview and confirmation-gated enablement. Coworker v2 and Copilot reuse their personal sandbox-scoped Portal key.',
      connectionKind: 'Focused · read-only',
      toolCount: 4,
      docUrl:
        'https://github.com/adampadobe/AEP-Orchestration-Lab/blob/main/tools/aep-lab-profile-mcp/README.md',
      docLabel: 'Orchestrated Campaign dataset tools reference',
    },
    {
      id: 'aep-lab-weather',
      configName: 'aep-lab-weather',
      section: 'lab',
      dropdownLabel: 'Weather (OpenWeatherMap + Maps)',
      name: 'AEP Lab — Weather',
      product: 'Focused Lab MCP · 4 tools',
      mcpUrl: 'https://aep-lab-profile-mcp-109406613852.us-central1.run.app/mcp/weather',
      summary:
        'Current conditions, a 5-day/3-hour forecast, and a map-rendered current-conditions lookup from OpenWeatherMap and Google Static Maps by city name or lat/lon — no AEP or Lab API calls. Useful for demo scenarios that condition on live weather, e.g. travel disruption or retail footfall journeys.',
      useCases: [
        'Look up current weather for a customer demo location',
        'Pull a 5-day/3-hour forecast to script a weather-driven journey moment',
        'Render current conditions on a map image for a visual demo moment',
      ],
      configNotes:
        'Coworker v2 and Copilot reuse their personal sandbox-scoped Portal key. OpenWeatherMap and Google Maps keys stay server-side and are never configured in the plugin.',
      connectionKind: 'Focused',
      toolCount: 4,
      docUrl:
        'https://github.com/adampadobe/AEP-Orchestration-Lab/blob/main/tools/aep-lab-profile-mcp/README.md',
      docLabel: 'Weather tools reference',
    },
    {
      id: 'aep-lab-geo-insights',
      configName: 'aep-lab-geo-insights',
      section: 'lab',
      dropdownLabel: 'Geo insights',
      name: 'AEP Lab — Audience geo-insights',
      product: 'Focused Lab MCP · 4 tools',
      mcpUrl: 'https://aep-lab-profile-mcp-109406613852.us-central1.run.app/mcp/geo-insights',
      summary:
        'Combines current weather with aggregate audience hotspots (from the lab geo mirror of profile place context) for the same city or coordinate center. Hotspots below k=10 are suppressed; no identities or raw events are returned.',
      useCases: [
        'Map an interest-based audience around a city or location',
        'Compare hotspot counts with current local weather',
        'Seed demo data in any featured area or catalog city after explicit approval',
      ],
      configNotes:
        'Coworker v2 and Copilot reuse their personal sandbox-scoped Portal key. The read-only hotspot query is rate-limited and audited; demo seeding generates test profiles and events.',
      connectionKind: 'Focused · aggregate audience insights',
      toolCount: 4,
      docUrl:
        'https://github.com/adampadobe/AEP-Orchestration-Lab/blob/main/tools/aep-lab-profile-mcp/README.md',
      docLabel: 'Geo insights tools reference',
    },
    {
      id: 'cx-coworker-gateway',
      section: 'adobe',
      name: 'Adobe CX Coworker Gateway',
      product: 'Unified Adobe CX product tools',
      mcpUrl: 'https://cx-coworker-gateway.adobe.io/mcp',
      summary:
        'Adobe’s recommended unified MCP endpoint. One connection exposes the Experience Platform, Real-Time CDP, Journey Optimizer, Customer Journey Analytics, Adobe Analytics, and Workfront tools your organization and account are entitled to use.',
      useCases: [
        'Inspect Experience Platform schemas, datasets, governance, queries, and audit events',
        'Monitor Real-Time CDP audiences, sources, destinations, and activation health',
        'Analyze Analytics or CJA data and manage supported components',
        'Review AJO campaigns or work with entitled Workfront tools',
      ],
      configNotes:
        'Recommended Adobe connection. Remote Streamable HTTP with browser-based Adobe sign-in; no API key, bearer token, client secret, or custom header in client config. Organization enablement is required. Set organization and, for Experience Platform products, sandbox context once per session.',
      docUrl:
        'https://experienceleague.adobe.com/en/docs/cx-enterprise-ai/experience-cloud-ai/mcp/overview',
      docLabel: 'CX Coworker Gateway overview',
    },
    {
      id: 'adobe-commerce-extensibility',
      section: 'adobe',
      name: 'Adobe Commerce Extensibility MCP',
      product: 'Adobe Commerce · App Builder development',
      mcpUrl: 'N/A (stdio)',
      summary:
        'Adobe-maintained local MCP for developing Commerce extensions with App Builder: documentation search, Adobe I/O application workflows, project configuration, and Commerce event subscriptions.',
      useCases: [
        'Design and build Commerce App Builder extensions',
        'Search current Commerce, storefront, core, and App Builder documentation',
        'Configure Adobe I/O projects and deploy or invoke Runtime actions',
        'Onboard Commerce event providers and subscribe applications to events',
      ],
      configNotes:
        'Local stdio developer tool, not a hosted catalog/order operations endpoint. Requires Node.js 22+, Adobe I/O CLI, and a Commerce project. Run aio commerce extensibility tools-setup; generated config runs node with args ["node_modules/@adobe-commerce/commerce-extensibility-tools/index.js"]. Run aio auth login for authenticated documentation search. AEM Boilerplate Commerce setup can also install the separate @dropins/mcp server.',
      docUrl:
        'https://developer.adobe.com/commerce/extensibility/developer-agent/coding-tools',
      docLabel: 'Commerce development MCP setup',
    },
    {
      id: 'aa',
      section: 'adobe',
      name: 'Adobe Analytics',
      product: 'Adobe Analytics',
      mcpUrl: 'https://aa-mcp.adobe.io/mcp',
      summary:
        'Standalone Adobe Analytics MCP: discover report suites and components, run ranked or trended reports, and create or update supported segments and date ranges.',
      useCases: [
        'List report suites and components',
        'Run analysis-style questions without opening Workspace',
        'Segment and calculated metric discovery',
      ],
      configNotes:
        'Standalone endpoint remains documented. Remote Streamable HTTP with Adobe OAuth. The user must belong to an Analytics product profile containing MCP Access and retain the required product permissions. The unified CX Coworker Gateway is the recommended multi-product alternative.',
      docUrl: 'https://developer.adobe.com/analytics-mcp/docs/',
      docLabel: 'Analytics MCP docs',
    },
    {
      id: 'cja',
      section: 'adobe',
      name: 'Customer Journey Analytics',
      product: 'Customer Journey Analytics',
      mcpUrl: 'https://cja-mcp.adobe.io/mcp',
      summary:
        'Standalone CJA MCP: discover data views and components, run reports, and create or update supported segments, calculated metrics, date ranges, projects, and audiences.',
      useCases: [
        'List data views and explore schema',
        'Build or refine segments from conversation',
        'Accelerate report and component authoring',
      ],
      configNotes:
        'Standalone endpoint remains documented. Remote Streamable HTTP with Adobe OAuth. The user must belong to a CJA product profile containing MCP Access and retain the required product permissions. The unified CX Coworker Gateway is the recommended multi-product alternative.',
      docUrl: 'https://developer.adobe.com/analytics-mcp/docs/',
      docLabel: 'Analytics & CJA MCP docs',
    },
    {
      id: 'target',
      section: 'adobe',
      name: 'Adobe Target',
      product: 'Adobe Target',
      mcpUrl: 'https://targetmcp.adobe.io/mcp',
      summary:
        'Adobe Target MCP (Public Beta): 41 read and write tools for experimentation, reporting, activities, audiences, offers, QA previews, mboxes, properties, and implementation auditing.',
      useCases: [
        'Inspect experiments and retrieve A/B, XT, AP, Auto-Target, revenue, or A4T reports',
        'Create or update A/B and XT activities, traffic splits, variants, audiences, and offers',
        'Activate, pause, or deactivate activities with the required role and confirmation',
      ],
      configNotes:
        'Remote Streamable HTTP with Adobe IMS OAuth; no static credentials. Public Beta for Target customers. Observer supports read tools, Editor supports create/update, and Approver is required for activation/deactivation. Write tools use confirmation gates; validate changes in a sandbox first.',
      docUrl:
        'https://experienceleague.adobe.com/en/docs/target/using/mcp/target-mcp-get-started',
      docLabel: 'Target MCP get started',
    },
    {
      id: 'aem',
      section: 'adobe',
      name: 'Adobe Experience Manager',
      product: 'AEM as a Cloud Service',
      mcpUrl: 'https://mcp.adobeaemcloud.com/adobe/mcp/content-readonly',
      summary:
        'AEM as a Cloud Service MCP family for content, assets, Cloud Manager, experience governance, and Cloud Acceleration Manager migration findings.',
      useCases: [
        'Read pages, content fragments, and assets without write access',
        'Create, update, or delete content and trigger Cloud Manager pipelines where permitted',
        'Evaluate experience governance or retrieve Cloud Migration BPA findings',
      ],
      configNotes:
        'Primary URL shown is read-only. Documented alternatives under the same base: /content (CRUD), /cloudmanager, /experience-governance, and /cloud-migration. Adobe OAuth and existing AEM permissions apply. Content/assets search requires AEM release 26309 or newer; governance requires an agents trial or paid license.',
      docUrl:
        'https://experienceleague.adobe.com/en/docs/experience-manager-cloud-service/content/ai-in-aem/mcp-support/using-mcp-with-aem-as-a-cloud-service',
      docLabel: 'AEM MCP overview',
    },
    {
      id: 'marketo',
      section: 'adobe',
      name: 'Marketo Engage',
      product: 'Adobe Marketo Engage',
      mcpUrl: 'https://marketo-mcp.adobe.io/mcp',
      summary:
        'Hosted Marketo MCP with 100+ operations across programs, smart campaigns, leads, forms, emails, snippets, and folders. Credentials supplied per request via headers (not stored by Adobe MCP server).',
      useCases: [
        'List or update programs and campaigns from the agent',
        'Lead and list operations without custom scripts',
        'Email and snippet discovery',
      ],
      configNotes:
        'Limited availability. Streamable HTTP supports either Adobe IMS Authorization + x-gw-ims-org-id headers or X-Marketo-Client-Id, X-Marketo-Client-Secret, and X-Marketo-Munchkin-Id. Use environment interpolation and never commit credentials.',
      docUrl:
        'https://experienceleague.adobe.com/en/docs/marketo-developer/marketo/mcp-server',
      docLabel: 'Marketo MCP server',
    },
    {
      id: 'rtcdp',
      section: 'adobe',
      name: 'Real-Time CDP (CDP MCP)',
      product: 'Adobe Real-Time Customer Data Platform',
      mcpUrl: 'https://rtcdp-mcp.adobe.io/mcp',
      summary:
        'Adobe-hosted Real-Time CDP MCP (Beta, read-only): inspect audiences, destinations, sources, identity namespaces, merge policies, and flow runs via natural language in MCP clients — B2C and B2B Edition (tools vary by entitlements).',
      useCases: [
        'Search audiences and preview segment membership estimates',
        'Triage destination activation flows, connectors, and flow-run failures',
        'Monitor source ingestion pipelines and diagnose batch audience evaluation jobs',
      ],
      configNotes:
        'Standalone Beta endpoint remains documented and is invitation-only. Remote Streamable HTTP with browser-based Adobe sign-in and no static headers. Supply imsOrgId and sandboxName per session. The unified CX Coworker Gateway is the recommended multi-product alternative.',
      docUrl:
        'https://experienceleague.adobe.com/en/docs/experience-platform/rtcdp/intro/rtcdp-mcp',
      docLabel: 'Real-Time CDP MCP (Beta)',
    },
    {
      id: 'ajo',
      section: 'adobe',
      name: 'Adobe Journey Optimizer (AJO MCP)',
      product: 'Adobe Journey Optimizer',
      mcpUrl: 'https://ajo-mcp.adobe.io/mcp',
      summary:
        'Standalone Journey Optimizer MCP (Beta, read-only): inspect and summarize campaigns, journeys, offers, channel configurations, and sandbox context.',
      useCases: [
        'Audit live, draft, stopped, or completed campaigns and journeys',
        'Explain journey branches, conditions, actions, targeting, and schedules',
        'Review offers and email, SMS, push, or WhatsApp channel configurations',
      ],
      configNotes:
        'Standalone Beta endpoint remains documented for compatible MCP clients. Browser-based Adobe sign-in; no static headers. View permissions are required and all tools are read-only. The unified CX Coworker Gateway is the recommended multi-product alternative.',
      docUrl:
        'https://experienceleague.adobe.com/en/docs/journey-optimizer/using/content-management/combine/ajo-mcp',
      docLabel: 'AJO MCP (Beta)',
    },
    {
      id: 'workfront',
      section: 'adobe',
      name: 'Adobe Workfront',
      product: 'Adobe Workfront · Preview',
      mcpUrl: 'https://mcp.workfront.adobe.com/mcp/v1/workfront',
      summary:
        'Regional Workfront MCP for finding, creating, updating, and managing projects, tasks, approvals, and other permitted work items through natural-language requests.',
      useCases: [
        'Find current projects, tasks, documents, or approval work',
        'Create or update Workfront items when write tools are enabled',
        'Manage approvals and Workfront Planning work from a supported client',
      ],
      configNotes:
        'Preview and currently limited to Workfront customers hosted on AWS. US endpoint shown; EU instances must use https://mcp-eu.workfront.adobe.com/mcp/v1/workfront. Requires IMS, a Workfront admin to enable MCP access, and OAuth sign-in. Read tools default on; an admin separately enables write tools.',
      docUrl:
        'https://experienceleague.adobe.com/en/docs/workfront/using/basics/workfront-mcp-server/configure-workfront-mcp-server',
      docLabel: 'Configure Workfront MCP',
    },
    {
      id: 'context7',
      section: 'thirdParty',
      name: 'Context7',
      product: 'Upstash / library documentation',
      mcpUrl: 'https://mcp.context7.com/mcp',
      summary:
        'Up-to-date, version-specific library and framework documentation and code examples for LLM clients (resolve library ID, query docs).',
      useCases: [
        'Fetch current API docs for a package before coding',
        'Reduce hallucinated APIs in agent-generated code',
        'Compare patterns across framework versions',
      ],
      configNotes:
        'Remote: CONTEXT7_API_KEY header (from context7.com). Alternate stdio: npx -y @upstash/context7-mcp. Cursor marketplace plugin available.',
      docUrl: 'https://github.com/upstash/context7',
      docLabel: 'Context7 on GitHub',
    },
    {
      id: 'snowflake',
      section: 'thirdParty',
      name: 'Snowflake (managed MCP)',
      product: 'Snowflake Cortex',
      mcpUrl:
        'https://<account>.snowflakecomputing.com/api/v2/databases/<db>/schemas/<schema>/mcp-servers/<server_name>',
      summary:
        'Snowflake-managed MCP server in your account: Cortex Search, Cortex Analyst, SQL execution, Cortex Agents, and custom UDF/stored-procedure tools (per server definition).',
      useCases: [
        'Query or explore Snowflake data from the IDE agent',
        'Use Cortex Analyst or Search without leaving Cursor',
        'Invoke governed custom tools exposed on your MCP server',
      ],
      configNotes:
        'Per-account URL; authenticate with Programmatic Access Token (PAT) via Authorization: Bearer. Set SNOWFLAKE_MCP_SERVER_URL and SNOWFLAKE_PAT_TOKEN in env for ~/.cursor/mcp.json.',
      docUrl: 'https://docs.snowflake.com/en/user-guide/snowflake-cortex/cortex-agents-mcp',
      docLabel: 'Snowflake MCP docs',
    },
    {
      id: 'github',
      section: 'thirdParty',
      name: 'GitHub',
      product: 'GitHub Copilot MCP',
      mcpUrl: 'https://api.githubcopilot.com/mcp/',
      summary:
        'GitHub-hosted remote MCP: repositories, issues, pull requests, code search, releases, and related workflows (toolsets configurable).',
      useCases: [
        'Review PRs and CI status from conversation',
        'Search code and issues across org repos',
        'Create branches, issues, or comments without leaving the editor',
      ],
      configNotes:
        'Authorization: Bearer <GitHub PAT> in headers. Read-only variant: …/mcp/readonly. Optional X-MCP-Toolsets header to limit tools.',
      docUrl: 'https://docs.github.com/en/copilot/how-tos/provide-context/use-mcp-in-your-ide/set-up-the-github-mcp-server',
      docLabel: 'GitHub MCP setup',
    },
    {
      id: 'postman',
      section: 'thirdParty',
      name: 'Postman',
      product: 'Postman API platform',
      mcpUrl: 'https://mcp.postman.com/minimal',
      summary:
        'Postman-hosted MCP for collections, environments, workspaces, and API specs. Modes: minimal (core ops), code (search + client codegen), full (100+ API tools).',
      useCases: [
        'Sync OpenAPI or backend code into Postman collections',
        'Update environment variables from agent prompts',
        'Generate client code and API documentation',
      ],
      configNotes:
        'Authorization: Bearer <Postman API key>. Alternate URLs: https://mcp.postman.com/code and https://mcp.postman.com/mcp (EU: mcp.eu.postman.com). Stdio: npx @postman/postman-mcp-server.',
      docUrl: 'https://learning.postman.com/docs/developer/postman-api/postman-mcp-server/overview/',
      docLabel: 'Postman MCP overview',
    },
    {
      id: 'miro',
      section: 'thirdParty',
      name: 'Miro',
      product: 'Miro boards',
      mcpUrl: 'https://mcp.miro.com/',
      summary:
        'Miro-hosted MCP: read board content from URLs you provide and use it as context for diagrams, docs, tables, and app scaffolding in Cursor.',
      useCases: [
        'Ground architecture prompts in an existing Miro board',
        'Generate diagrams or specs from workshop boards',
        'Collaboration workflows with board-linked context',
      ],
      configNotes:
        'OAuth via Miro when connecting in Cursor (Tools & MCP). Official Cursor marketplace plugin recommended. Server id often plugin-miro-miro.',
      docUrl: 'https://developers.miro.com/docs/miro-mcp',
      docLabel: 'Miro MCP docs',
    },
    {
      id: 'atlassian',
      section: 'thirdParty',
      name: 'Atlassian Rovo MCP',
      product: 'Jira, Confluence, Compass',
      mcpUrl: 'https://mcp.atlassian.com/v1/mcp/authv2',
      summary:
        'Atlassian Cloud bridge for Jira, Confluence, and Compass: search, read, and create/update work items with OAuth 2.1 (respects existing site permissions).',
      useCases: [
        'Summarize or update Jira issues from the IDE',
        'Create or edit Confluence pages from prompts',
        'Link delivery work to architecture notes in Cursor',
      ],
      configNotes:
        'OAuth on connect. Legacy SSE endpoint deprecated Jun 2026 — use authv2 URL above. Older Cursor: npx mcp-remote@latest https://mcp.atlassian.com/v1/mcp/authv2.',
      docUrl: 'https://support.atlassian.com/atlassian-rovo-mcp-server/docs/getting-started-with-the-atlassian-remote-mcp-server/',
      docLabel: 'Atlassian Rovo MCP',
    },
    {
      id: 'firebase',
      section: 'thirdParty',
      name: 'Firebase',
      product: 'Google Firebase',
      mcpUrl: 'N/A (stdio)',
      summary:
        'Firebase CLI experimental MCP: deploy status, project/app management, security rules, SDK config, and Firebase developer knowledge search (uses local Firebase CLI auth).',
      useCases: [
        'Deploy or check hosting/functions from the agent',
        'List Firebase projects and apps in a lab account',
        'Look up Firebase docs without leaving the editor',
      ],
      configNotes:
        'stdio only: command npx, args ["-y", "firebase-tools@latest", "experimental:mcp"]. Same auth as firebase login on your machine. This repo ships a sample in .cursor/mcp.json.',
      docUrl: 'https://firebase.google.com/docs/cli/mcp-server',
      docLabel: 'Firebase MCP (CLI)',
    },
  ];

  // Exposed so mcp-servers-keys.js can derive its key-generation endpoint
  // dropdown from this same catalog instead of keeping a second hardcoded
  // list in sync by hand (loads first — see script order in mcp-servers.html).
  window.AepMcpServersCatalog = { MCP_SERVERS: MCP_SERVERS };

  const SECTION_META = [
    {
      section: 'lab',
      cardsId: 'mcpCardsLab',
      emptyId: 'mcpEmptyLab',
    },
    {
      section: 'adobe',
      cardsId: 'mcpCardsAdobe',
      emptyId: 'mcpEmptyAdobe',
    },
    {
      section: 'thirdParty',
      cardsId: 'mcpCardsThirdParty',
      emptyId: 'mcpEmptyThirdParty',
    },
  ];

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function useCasesHtml(items) {
    if (!items.length) return '—';
    return (
      '<ul class="mcp-use-list">' +
      items.map(function (u) {
        return '<li>' + escapeHtml(u) + '</li>';
      }).join('') +
      '</ul>'
    );
  }

  function docLinkHtml(entry) {
    if (!entry.docUrl) return '';
    return (
      '<a class="mcp-doc-link" href="' +
      escapeHtml(entry.docUrl) +
      '" target="_blank" rel="noopener noreferrer">' +
      escapeHtml(entry.docLabel || 'Documentation') +
      '</a>'
    );
  }

  function mcpUrlHtml(entry) {
    const url = entry.mcpUrl;
    if (!url) return '—';
    if (url.indexOf('N/A') === 0) {
      return '<span class="mcp-url-na">' + escapeHtml(url) + '</span>';
    }
    if (url.indexOf('https://') === 0 && url.indexOf('<') === -1) {
      const link =
        '<a class="mcp-url-link" href="' +
        escapeHtml(url) +
        '" target="_blank" rel="noopener noreferrer">' +
        escapeHtml(url) +
        '</a>';
      if (entry.section !== 'lab') return link;
      return (
        link +
        '<div class="mcp-url-actions">' +
        '<button type="button" class="mcp-copy-action" data-mcp-copy="url" data-server-id="' +
        escapeHtml(entry.id) +
        '">Copy URL</button>' +
        '<button type="button" class="mcp-copy-action" data-mcp-copy="config" data-server-id="' +
        escapeHtml(entry.id) +
        '">Copy key-based config</button>' +
        '</div>'
      );
    }
    return '<span class="mcp-url-plain">' + escapeHtml(url) + '</span>';
  }

  function matchesFilter(entry, query) {
    if (!query) return true;
    const hay = [
      entry.id,
      entry.configName || '',
      entry.section,
      entry.name,
      entry.product,
      entry.mcpUrl,
      entry.summary,
      entry.configNotes,
      entry.useCases.join(' '),
    ]
      .join(' ')
      .toLowerCase();
    return hay.indexOf(query) !== -1;
  }

  function coworkerConfig(entry) {
    const placeholder = '<paste your key — shown only at generate/rotate>';
    const config = {};
    config[entry.configName || entry.id] = {
      type: 'streamable-http',
      url: entry.mcpUrl,
      headers: {
        'X-AEP-Lab-Mcp-Key': placeholder,
      },
    };
    return JSON.stringify(config, null, 2);
  }

  function setCopyStatus(message) {
    const status = document.getElementById('mcpConnectionCopyStatus');
    if (!status) return;
    status.textContent = message || '';
    clearTimeout(setCopyStatus._timer);
    if (message) {
      setCopyStatus._timer = setTimeout(function () {
        status.textContent = '';
      }, 2500);
    }
  }

  function copyText(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      return navigator.clipboard.writeText(text);
    }
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.left = '-9999px';
    document.body.appendChild(textarea);
    textarea.select();
    const copied = document.execCommand('copy');
    document.body.removeChild(textarea);
    return copied ? Promise.resolve() : Promise.reject(new Error('Copy failed'));
  }

  function onCatalogClick(event) {
    const button = event.target.closest('[data-mcp-copy]');
    if (!button) return;
    const entry = MCP_SERVERS.find(function (candidate) {
      return candidate.id === button.getAttribute('data-server-id');
    });
    if (!entry) return;
    const action = button.getAttribute('data-mcp-copy');
    const text =
      action === 'config'
        ? coworkerConfig(entry)
        : action === 'name'
          ? entry.configName || entry.id
          : entry.mcpUrl;
    copyText(text)
      .then(function () {
        const defaultLabel =
          action === 'config' ? 'Copy key-based config' : action === 'name' ? 'Copy name' : 'Copy URL';
        button.textContent = 'Copied';
        setCopyStatus(
          entry.name +
            (action === 'config'
              ? ' config copied — paste your generated key into the placeholder.'
              : action === 'name'
                ? ' Key-based config name copied.'
                : ' URL copied.'),
        );
        setTimeout(function () {
          button.textContent = defaultLabel;
        }, 1500);
      })
      .catch(function () {
        setCopyStatus('Copy failed — select and copy the endpoint manually.');
      });
  }

  function cardHtml(entry) {
    return (
      '<article class="mcp-card" data-server-id="' +
      escapeHtml(entry.id) +
      '">' +
      '<div class="mcp-card-header">' +
      '<h4>' +
      escapeHtml(entry.name) +
      '</h4>' +
      '<span class="mcp-card-product">' +
      escapeHtml(entry.product) +
      '</span>' +
      '</div>' +
      '<p class="mcp-card-summary">' +
      escapeHtml(entry.summary) +
      ' ' +
      docLinkHtml(entry) +
      '</p>' +
      '<details class="mcp-card-details">' +
      '<summary>Connection details</summary>' +
      '<dl class="mcp-card-dl">' +
      (entry.configName
        ? '<div><dt>Connection name</dt><dd><code>' +
          escapeHtml(entry.configName) +
          '</code> <button type="button" class="mcp-copy-action" data-mcp-copy="name" data-server-id="' +
          escapeHtml(entry.id) +
          '">Copy name</button></dd></div>'
        : '') +
      '<div><dt>Server ID</dt><dd><code>' +
      escapeHtml(entry.id) +
      '</code></dd></div>' +
      '<div><dt>MCP server URL</dt><dd>' +
      mcpUrlHtml(entry) +
      '</dd></div>' +
      '<div><dt>Typical use</dt><dd>' +
      useCasesHtml(entry.useCases) +
      '</dd></div>' +
      '<div><dt>Setup notes</dt><dd class="mcp-config-notes">' +
      escapeHtml(entry.configNotes) +
      '</dd></div>' +
      '</dl>' +
      '</details>' +
      '</article>'
    );
  }

  function renderSection(meta, entries) {
    const cards = document.getElementById(meta.cardsId);
    const emptyEl = document.getElementById(meta.emptyId);
    if (!cards) return;

    const hasRows = entries.length > 0;
    cards.innerHTML = hasRows
      ? entries.map(cardHtml).join('')
      : '<p class="mcp-status-text">No servers match your filter.</p>';

    if (emptyEl) {
      emptyEl.hidden = hasRows;
    }
  }

  function updateCount(filtered) {
    const countEl = document.getElementById('mcpCount');
    if (!countEl) return;

    const total = MCP_SERVERS.length;
    const shown = filtered.length;
    const labTotal = MCP_SERVERS.filter(function (e) {
      return e.section === 'lab';
    }).length;
    const adobeTotal = MCP_SERVERS.filter(function (e) {
      return e.section === 'adobe';
    }).length;
    const thirdTotal = MCP_SERVERS.filter(function (e) {
      return e.section === 'thirdParty';
    }).length;
    const labShown = filtered.filter(function (e) {
      return e.section === 'lab';
    }).length;
    const adobeShown = filtered.filter(function (e) {
      return e.section === 'adobe';
    }).length;
    const thirdShown = filtered.filter(function (e) {
      return e.section === 'thirdParty';
    }).length;

    if (shown === total) {
      countEl.textContent =
        shown +
        ' servers (Lab ' +
        labTotal +
        ', Adobe ' +
        adobeTotal +
        ', Third party ' +
        thirdTotal +
        ')';
      return;
    }

    countEl.textContent =
      shown +
      ' of ' +
      total +
      ' servers (Lab ' +
      labShown +
      '/' +
      labTotal +
      ', Adobe ' +
      adobeShown +
      '/' +
      adobeTotal +
      ', Third party ' +
      thirdShown +
      '/' +
      thirdTotal +
      ')';
  }

  function render(filtered) {
    SECTION_META.forEach(function (meta) {
      const sectionEntries = filtered.filter(function (entry) {
        return entry.section === meta.section;
      });
      renderSection(meta, sectionEntries);
    });
    updateCount(filtered);
  }

  function applyFilters() {
    const search = document.getElementById('mcpSearch');
    const q = search && search.value ? search.value.trim().toLowerCase() : '';
    const filtered = MCP_SERVERS.filter(function (entry) {
      return matchesFilter(entry, q);
    });
    render(filtered);
  }

  function init() {
    const search = document.getElementById('mcpSearch');
    if (search) search.addEventListener('input', applyFilters);
    const catalog = document.querySelector('.mcp-catalog-panel');
    if (catalog) catalog.addEventListener('click', onCatalogClick);
    applyFilters();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
