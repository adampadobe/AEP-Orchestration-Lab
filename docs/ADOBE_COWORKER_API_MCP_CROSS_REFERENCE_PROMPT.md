# Adobe Coworker prompt: cross-reference Adobe APIs against existing MCP capabilities

Copy everything below the separator into Adobe Coworker.

---

## Objective

Audit the Adobe APIs connected to the **Demo Emea AJO** Adobe Developer Console project against the MCP integrations and native Adobe capabilities currently available in this Coworker session.

The goal is to identify genuine capability gaps without creating duplicate MCP servers or duplicate tools.

This is a **read-only architecture review**. Do not create, update, delete, publish, deploy, generate billable media, rotate credentials, or make configuration changes.

## Mandatory rules

1. Inspect the capabilities and tools actually available in this Coworker session. Do not assume that a marketplace manifest has already been refreshed.
2. If `lab-v2-entry` is available, begin with `lab_mcp_access_info`, `lab_mcp_contexts`, and `lab_mcp_recommend_context`.
3. If `lab-v2-catalog` or `adobe_api_catalog` is available, use it for the reviewed 35-service registry. A read-only Developer Console overview observed 38 API entries on 5 December 2026, including Adobe Workfront, Adobe Express Embed SDK, and PDF Embed API, which are not represented in that historical registry. Treat the overview as connection evidence only: do not infer scopes, entitlement, or operation access from it. If the current catalog is unavailable, use the cross-reference table below only as a supplied hypothesis, not as a complete authoritative 35-service inventory, and call out the three additional entries separately.
4. An installed Coworker plugin can lag the repository marketplace. The current repository v2 source manifest has 19 connections, including the catalog, measurement, and creativity endpoints below; absence in the installed plugin is not proof that any must be designed again.
5. Prefer a focused Lab MCP for ordinary work. Use `lv2-all` only when an exact tool is missing from a focused connection.
6. Also inspect the native **Adobe CX Coworker Gateway** tools. Prefer a native Adobe tool when it already performs the required product-native operation safely.
7. Match by **business outcome**, not merely by API or tool name. Two tools are duplicates when they produce substantially the same result with the same authority and guardrails.
8. A connected Console service or issued token is not proof of tenant access. Keep these evidence states separate:
   - `connected`
   - `token_issued`
   - `tenant_verified`
   - `operation_verified`
9. Use a harmless, bounded read to verify tenant access. Never use a billable, destructive, administrative, or non-idempotent operation as an entitlement test.
10. Do not recommend one MCP per API. Recommend a new MCP only when several APIs form a coherent user workflow that is not already owned by an existing MCP.
11. Never recommend a generic proxy that accepts a caller-supplied Adobe host, URL, path, HTTP method, GraphQL mutation, or arbitrary request body.
12. For writes use: inspect -> preview -> exact confirmation -> one apply -> readback.
13. For billable creative work use: capabilities -> preview -> exact confirmation -> one non-retried submit -> job status.
14. Do not expose client secrets, bearer tokens, signed asset URLs, suppression addresses, private customer data, or other credentials in the report.

## Known Lab MCP connections to check

The current repository v2 source manifest contains the following 19 connections. Verify what is actually callable in the installed Coworker plugin; do not treat source configuration as installation or access evidence.

| Connection | Existing responsibility |
|---|---|
| `lab-v2-entry` | Capability directory and workflow recommendation |
| `lv2-all` | Complete Lab catalog and advanced fallback |
| `lab-v2-snow` | Governed Snowflake workflows |
| `lab-v2-profiles` | AEP profile lifecycle, events, and Snowflake enrichment |
| `lab-v2-demo` | Brand research, assets, customer switching, and demo configuration |
| `lab-v2-pdf` | HTML/document-to-PDF, storage, and templates |
| `lab-v2-audiences` | Governed audience inventory, audit, and deletion |
| `lv2-dps` | AEP Edge decision evaluation, explanation, and catalog diagnostics |
| `lab-v2-ajo-clean` | Governed AJO journey and campaign cleanup |
| `lab-v2-ajo-oc` | Read-only Orchestrated Campaign dataset status and eligibility |
| `lab-v2-weather` | Weather context for demos |
| `lab-v2-geo` | Aggregate geographic insights |
| `lab-v2-commerce` | Adobe Commerce as a Cloud Service storefront and governed administration |
| `lab-v2-aco` | Commerce Optimizer reads and governed ingestion |
| `lab-v2-firefly` | Governed Firefly image, video, Text to Speech, transcription/captions, dubbing/lip sync, and shared asynchronous job handling |
| `lab-v2-creative` | Governed Photoshop v2 Lightroom-style edits, InDesign data merge, Substance 3D render, Express tagged-template variations, Illustrator Image Trace, and shared asynchronous status |
| `lab-v2-catalog` | Read-only 35-service catalog plus bounded AJO and GenStudio probes |
| `lab-v2-measure` | Read-only Assurance metadata, Tags property/environment audit, and Adobe Status correlation |
| `lab-v2-figma` | Figma design context and assets |

The native `adobe-cx-coworker-gateway` may already expose product-native AEP, RTCDP, AJO, CJA, Analytics, Workfront, or other Adobe tools. Record exact native tool evidence before recommending a Lab wrapper. The current Copilot environment has a native Workfront MCP with `insights-schema_search_workfront_schema` and `insights_find_workfront_data`; this is not evidence that the user's Coworker has those tools installed or that the intended Workfront instance is accessible.

## API-to-workflow cross-reference baseline

Use this table as the starting hypothesis. Confirm or correct every row using the tools available in the current session.

| Connected API | Check for existing ownership first | Default disposition if a gap remains |
|---|---|---|
| Adobe Experience Platform API | `lab-v2-profiles`, `lab-v2-audiences`, `lv2-dps`, native Adobe gateway | Extend an existing focused MCP only for a missing governed use case |
| Adobe Journey Optimizer | `lab-v2-ajo-clean`, `lab-v2-catalog`, native Adobe gateway | Extend the existing AJO or decisioning workflow; do not create a general AJO duplicate |
| Adobe Target | `lv2-dps`, native Adobe gateway | Extend Decisioning with bounded Target delivery evaluation and AEP-versus-Target comparison |
| Adobe Campaign | Native Adobe gateway and existing AJO capabilities | Defer unless a concrete Campaign coexistence or migration workflow is required |
| Adobe Workfront | Native Workfront MCP if callable in this Coworker session; the current Copilot environment has `insights-schema_search_workfront_schema` and `insights_find_workfront_data`, but this is not Coworker installation or entitlement evidence | Reuse the native integration for campaign planning/work-item reads if available; otherwise defer until a bounded read is verified. Do not create a Lab wrapper on API presence alone |
| Adobe Places | Existing profile/event tools and native Adobe gateway | Defer until a location-aware mobile journey has a real requirement |
| Adobe Firefly API | `lab-v2-firefly` | Already owns governed Image 5 and text/keyframe-to-video generation; do not create a separate video MCP |
| Adobe Firefly Audio and Video API | `lab-v2-firefly` | Already owns voice listing, Text to Speech, transcription/translated SRT captions, and dubbing/lip sync; only add reframe, avatar, or dynamic graphics when a concrete use case is approved |
| Adobe Photoshop API | `lab-v2-creative`, `lab-v2-demo`, any native creative tool | Reuse the preview-first Photoshop v2 edit tools; extend only for a demonstrated missing operation |
| Adobe Lightroom API | `lab-v2-creative`, any native creative tool | Reuse unified Photoshop v2 Lightroom-style adjustments; do not build a standalone Lightroom MCP |
| Adobe Content Tagging API | `lab-v2-demo`, Firefly asset outputs, AEM/GenStudio tools | Add tagging as a supply-chain step, not as its own MCP |
| Adobe Express API beta | `lab-v2-creative`, native Express capabilities and template tools | Reuse tagged-document discovery and Create Variation; keep visibly beta |
| Adobe Express Embed SDK | Existing Express embed is client-side integration; no distinct server-side MCP workflow was verified | Defer; do not create an MCP for SDK availability alone |
| Adobe Express Review API | Frame.io/native review tools | Use only if it fills a review gap not already covered by Frame.io |
| Adobe Illustrator API | `lab-v2-creative`, existing PDF/demo-prep tools, native creative tools | Reuse Image Trace; extend only for a distinct rendition, recolor, or data-merge outcome |
| Adobe InDesign API | `lab-v2-creative`, `lab-v2-pdf`, native document tools | Reuse Data Merge; keep generic PDF conversion in the existing PDF MCP |
| Adobe Substance 3D API | `lab-v2-creative`, Commerce product media, Firefly creative tools | Reuse basic render; extend only for a demonstrated compositing or scene workflow |
| Adobe PDF Services | `lab-v2-pdf` | Already owned; extend the existing PDF MCP only |
| PDF Embed API | Existing PDF preparation is a separate server-side workflow; Embed API is a client-side viewing SDK | Defer; no server-side MCP gap was verified |
| GenStudio for Performance Marketing API | `lab-v2-catalog`, native GenStudio tools | Place approved-experience discovery in a Content Supply Chain workflow |
| Frame.io API | Native Frame.io tools, GenStudio and review capabilities | Use as the human review/approval gate in Content Supply Chain |
| AEM Assets Author API | Native AEM tools and demo asset handling | Add governed DAM inventory and publish operations to Content Supply Chain |
| AEM Dynamic Media API | Native AEM tools and demo asset delivery | Add rendition and delivery URL resolution to Content Supply Chain |
| AEM Cloud Service Sites Content Management | Native AEM tools | Add content-fragment synchronization to Content Supply Chain |
| AEM Content AI | AEM asset metadata and Content Tagging | Add enrichment only if it provides distinct metadata or discovery value |
| Adobe Smart Content | AEM/GenStudio search and Content Tagging | Prefer reuse inside Content Supply Chain; do not create a standalone MCP |
| AEM Edge Delivery Services | Existing demo publishing and native AEM tools | Add governed publication only when it is not already available natively |
| Customer Journey Analytics | Native Adobe gateway and any existing reporting tools | Add bounded journey reports to a Measurement and Quality workflow only when native tools do not cover the Lab use case |
| Adobe Assurance API | Existing profile/event diagnostics and native Adobe gateway | Add session and event diagnostics to Measurement and Quality |
| Experience Platform Launch API | Existing event infrastructure and native Tags tools | Add read-only property/environment audit to Measurement and Quality; gate configuration writes separately |
| Adobe Status API | Existing health/readiness tools | Add relevant incident correlation to Measurement and Quality, not a standalone MCP |
| Adobe Commerce as a Cloud Service | `lab-v2-commerce` | Already owned; extend the existing Commerce MCP only |
| Adobe Commerce Optimizer Ingestion | `lab-v2-aco` | Already owned; extend the existing Commerce Optimizer MCP only |
| Adobe I/O Events | Existing job polling, GenStudio/Frame.io/AEM events | Use as shared event infrastructure behind workflows; expose only bounded readiness or journal tools if users need them |
| Adobe I/O Management API | Existing capability/access inspection | Keep as backend administration; do not expose secret-management operations through an ordinary MCP |
| Adobe App Builder Data Services | Existing Firestore/job state | Use internally for event cursors or deduplication only if it solves a demonstrated state-management need |
| Adobe Fusion | Existing orchestration and event capabilities | Defer unless a specific third-party handoff cannot be handled by the existing workflow |
| Adobe Privacy Service API | Native privacy tools, if any | Keep isolated as a future governed Privacy Administration MCP; never mix with demo cleanup |

## Candidate MCP topology if genuine gaps are confirmed

Do not treat these as already deployed. Recommend them only after the duplicate-capability audit.

### Extend `lab-v2-firefly`

- Firefly Generate Video.
- Audio/video transcription and captions.
- Translation, dubbing, and optional lip-sync.
- Later: reframe, text-to-speech, avatar, and dynamic graphics rendering.
- Reuse the existing preview, confirmation, job-status, cancellation, audit, and non-retry guardrails.

### Extend `lv2-dps`

- Bounded Adobe Target delivery evaluation.
- Explanation of Target decisions.
- Side-by-side AEP Edge and Target outcome comparison using the same approved context.

### Potential new `aep-lab-content-supply-chain`

Coherent outcome:

`approved GenStudio experience -> Frame.io review -> AEM Assets -> Dynamic Media -> AEM Sites or Edge Delivery -> AJO/Target activation`

Create this only if native Coworker tools do not already support the complete governed handoff.

### Reuse deployed-source `lab-v2-creative`

Coherent outcome:

`approved brief or source asset -> deterministic edit/template variation -> tagging -> review-ready output`

The first implementation contains Photoshop v2 with Lightroom-style adjustments, InDesign Data Merge, Substance 3D basic render, Express beta Create Variation, and Illustrator Image Trace. Content Tagging remains a possible later supply-chain step. Do not propose another creative-production MCP with the same outcome.

### Verify existing `lab-v2-measure`

Coherent outcome:

`validate collection -> inspect Assurance events -> measure the journey in CJA -> correlate Adobe service incidents`

The first source release is read-only. Reuse it if callable; do not propose another measurement MCP with the same outcome.

### Shared infrastructure, not a marketplace MCP by default

- Adobe I/O Events for completion and content-change notifications.
- Adobe I/O Management for bounded registration readiness.
- App Builder Data for event positions and deduplication when needed.

## Required audit output

Return one consolidated table with these columns:

| Adobe API | Connected evidence | Exact existing MCP/native tool evidence | Existing business outcome | Remaining gap | Decision | Target owner |
|---|---|---|---|---|---|---|

Allowed values for **Decision**:

- `reuse existing`
- `extend existing MCP`
- `new focused MCP justified`
- `backend capability only`
- `defer`
- `blocked pending entitlement`

After the table, provide:

1. **Duplicate capabilities avoided** — name every proposed tool or MCP that should not be built because an existing capability already owns the outcome.
2. **Confirmed gaps** — rank only the gaps supported by exact tool evidence.
3. **Recommended implementation order** — smallest useful read-only slice first; billable, write-heavy, and deployment work last.
4. **Access evidence gaps** — APIs that are merely connected or token-issued but not tenant-verified.
5. **Marketplace result** — current repository v2 source has 19 connections. State which existing connections change, which new focused connections are justified, and the resulting source connection count. Do not claim the installed Coworker count without checking it, and do not count backend-only adapters as marketplace MCPs.

Do not implement anything during this audit. End by asking for approval of the consolidated change list before any code or deployment work begins.
