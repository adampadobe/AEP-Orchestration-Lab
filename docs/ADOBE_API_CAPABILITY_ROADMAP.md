# Adobe API capability roadmap

Reviewed snapshot: **Demo Emea AJO**, 11 September 2026.

The machine-readable registry is a reviewed 35-service snapshot from that date. A later, read-only Developer Console project overview observed **38 API entries** on 5 December 2026. All 35 existing service names were present; the additional entries were **Adobe Workfront**, **Adobe Express Embed SDK**, and **PDF Embed API**. The project was read-only for the signed-in user because developer permission was missing on some product profiles. That overview does not provide reviewed scopes or prove token issuance, tenant access, or operation success for any API. The registry remains the historical 35-service snapshot until each additional entry has evidence sufficient to populate its scope and access metadata without guessing.

A connected service is configuration evidence only: it does not prove that a token can be issued, that the organization owns a tenant, or that a particular operation succeeds. The Lab records evidence in this order:

1. `connected`
2. `token_issued`
3. `tenant_verified`
4. `operation_verified`

The machine-readable registry is `functions/adobeApiCapabilityRegistry.js`. It owns the service names, service-specific scopes, risk labels, delivery phases, and candidate Lab use cases. Runtime code requests a narrow scope profile for each operation instead of one project-wide mega-token.

## Delivery plan

| Phase | Outcome | APIs emphasized |
|---|---|---|
| 1 | Inventory plus useful read-only operations | Developer Console registry, AJO suppression/allow list, GenStudio Experience API |
| 2 | Approval and event-driven orchestration | Frame.io, Adobe I/O Events, Commerce, Commerce Optimizer |
| 3 | Governed Firefly Video plus read-only measurement diagnostics | Firefly Video, Assurance, Launch/Reactor, Adobe Status |
| 4 | Isolated specialist, duplicate-sensitive, or administrative workflows | Privacy Service, Campaign, Fusion, I/O Management, App Builder Data, Places, Smart Content, Express Review |

## Phase 1 implementation

The focused MCP endpoint is `/mcp/adobe-capabilities`:

- `adobe_api_catalog` — returns all 35 services, scopes, risks, phases, and use cases.
- `ajo_suppression_addresses` — bounded read of the client suppression list or allowed list; address and domain values are redacted server-side. The request uses Adobe's `orderby=-creationdate` whenever paging with a limit.
- `genstudio_experience_list` — bounded summaries of approved GenStudio Experiences; signed rendition URLs are not retrieved. Requests send the documented `x-ims-org-id` header and experimental API opt-in; the language filter maps to `languages`, and `page.cursor` contains Adobe's continuation cursor when present.

The Firebase bridge is `GET /api/adobe-capabilities?action=...`. It requires a valid user-generated, single-sandbox MCP key. The route exposes no generic Adobe proxy and accepts no caller-supplied host or path.

## Phase 3 implementation

The existing `/mcp/firefly` endpoint owns Image 5, five-second Video, Text to Speech, audio/video transcription with optional translated SRT captions, and audio/video dubbing with optional video lip sync. The seven audio tools cover voice discovery plus preview/apply pairs for speech, transcription, and dubbing. Every mutation is hash-bound and confirmation-gated, submits once without automatic retry, accepts media only from supported HTTPS storage hosts, and shares `lab_firefly_job_status`. Generation cancellation remains limited to jobs for which Adobe provides a Firefly API cancel URL.

## Latest inventory observation and campaign workflow disposition

The current Coworker v2 source manifest contains **19 connections**; this is source configuration, not proof that the same version is installed or callable in a particular Coworker workspace. The Lab already has Decisioning evaluation/catalog diagnostics and governed AJO campaign draft and attachment workflows. No new Lab MCP is justified for the decisioning-to-campaign path by the three additional Developer Console entries alone.

| Additional overview entry | Existing capability evidence | Disposition |
|---|---|---|
| Adobe Workfront | The current Copilot environment exposes the native Workfront MCP, including `insights-schema_search_workfront_schema` and `insights_find_workfront_data`. This does not establish that the user's Coworker has the integration installed or that the relevant Workfront data is entitled. | Reuse the native integration if it is available in Coworker. Verify tool discovery and a bounded read for the intended Workfront instance before recommending a Lab wrapper; otherwise defer. |
| Adobe Express Embed SDK | Client-side embedding SDK; no new server-side workflow or operation contract was verified for the Lab. The existing Creativity MCP's Express variation API is a distinct capability. | Defer; do not add an MCP based on SDK presence. |
| PDF Embed API | Client-side PDF viewing SDK; distinct from PDF Services and the existing PDF preparation MCP. No server-side operation gap was verified. | Defer; do not add an MCP based on SDK presence. |

These entries are not added to the 35-service registry because the overview did not supply reviewed service scopes, and their presence does not establish downstream entitlement. The existing AJO and Decisioning MCPs remain the Lab owners for campaign preparation and decisioning; use Workfront natively for planning/work-item data only when its Coworker connection and access are verified.

The new `/mcp/measurement-quality` endpoint groups five coherent read-only diagnostics:

- `assurance_session_list` and `assurance_event_inspect` use narrow session/event scopes and never return raw event payload values.
- `launch_property_audit` and `launch_environment_list` reuse the existing Reactor client and expose bounded configuration summaries only.
- `status_incident_correlate` reads a maximum 31-day Adobe Status window and performs optional keyword filtering locally.

The current Coworker v2 marketplace source contains 19 connections: General plus 18 focused MCPs. The installed Coworker count remains a separate fact and must be checked in that Coworker workspace.

Duplicate capabilities deliberately not built include separate Firefly Video or Audio MCPs, a standalone Lightroom MCP, Target wrappers already owned by product-native or Decisioning workflows, and a content-supply-chain MCP already covered natively. Avatar, reframe, and dynamic graphics remain later Firefly expansions. I/O Events, I/O Management, and App Builder Data remain backend infrastructure candidates rather than marketplace connections.

## Creativity MCP implementation

The focused endpoint `/mcp/creativity` contains 15 creative-domain tools plus the standard Lab access tool. It owns deterministic creative transformation and template production while `/mcp/firefly` continues to own generative image, video, and audio.

| Product | Implemented operation | Practical Lab use case |
|---|---|---|
| Photoshop API v2 + Lightroom-style edits | Combined `POST /v2/edit` with auto tone, auto straighten, exposure, contrast, and saturation | Normalise customer photography and prepare approved campaign renditions in one processing job |
| InDesign API v3 | `POST /v3/merge-data` from an INDD template and CSV to PDF | Produce personalised brochures, statements, tickets, or direct-mail collateral from governed profile data |
| Substance 3D API v1 | `POST /v1/scenes/render-basic` | Turn a self-contained GLB product model into reusable product visualisation assets |
| Adobe Express API beta | List/inspect tagged documents and `POST /beta/create-variation` | Replace tagged text, image, or video elements and output a rendition or editable Express document |
| Illustrator API v1 | `POST /v1/trace-image` | Convert an approved raster mark or illustration into reusable SVG artwork |

Each write uses fixed Adobe hosts, trusted pre-signed storage domains, a hash-bound local preview, exact confirmation, one non-retried submit, and allowlisted status polling. `lab_creativity_access_probe` performs token issuance only and deliberately reports `operation_access_verified: false`; it consumes no creative processing credits. Express document reads are bounded and omit transient thumbnail URLs.

The APIs can support more than this deliberately small first slice. Photoshop v2 also exposes composites/layered documents, published Actions, smart objects, and manifests. InDesign adds renditions, document information, PDF-to-InDesign conversion, and custom scripts. Substance adds scene assembly/conversion/description, AI-background compositing, and temporary asset spaces. Illustrator adds rendition, preview, data merge, recolor, manifests, document operations, and custom scripts. Express Create Variation can return multiple output types, apply page-specific overrides, and signal completion with webhooks. These are recorded as extensions rather than exposed through a generic proxy; each should be added only when a specific Lab workflow justifies its typed request schema and safety policy.

Lightroom is not duplicated as a standalone adapter because Photoshop API v2 is Adobe's unified surface for current Lightroom-style edit operations. Express Review remains in the 35-service registry as connected but unverified: no public operation contract was found, so no endpoint or request schema has been invented. Frame.io and other review/approval capabilities continue to belong to content-supply-chain orchestration rather than asset creation.

## Guardrails for later phases

- Read-only probes may establish current access; billable calls are never used merely to test entitlement.
- Creative generation and transformation require preview, exact confirmation, one non-retried submit, and job readback.
- AJO allow-list activation needs an additional warning because an active empty allow list prevents all email delivery.
- Frame.io review state should gate publication rather than mutate source creative automatically.
- I/O Events consumers must deduplicate event IDs and tolerate out-of-order delivery.
- Privacy requests belong in a separate administrative workflow and must never be used for load testing or demo cleanup.
- Express API remains a beta dependency until both entitlement and production suitability are confirmed.

## Official references

- [GenStudio Experience API](https://developer.adobe.com/genstudio-api/)
- [GenStudio API reference](https://developer.adobe.com/genstudio-api/api/)
- [GenStudio Experience events](https://developer.adobe.com/genstudio-api/guides/experience-events/)
- [Journey Optimizer suppression list](https://experienceleague.adobe.com/en/docs/journey-optimizer/using/monitor/deliverability/suppression-list)
- [Journey Optimizer Suppression API reference](https://developer.adobe.com/journey-optimizer-apis/references/suppression)
- [Journey Optimizer allowed list](https://experienceleague.adobe.com/en/docs/journey-optimizer/using/configuration/monitor-reputation/allow-list)
- [Adobe I/O Events](https://developer.adobe.com/events/docs/guides/)
- [Adobe Firefly API usage notes](https://developer.adobe.com/firefly-services/docs/firefly-api/getting-started/usage-notes/)
- [Adobe Assurance public API](https://developer.adobe.com/adobe-assurance-public-apis/)
- [Adobe Assurance usage](https://developer.adobe.com/adobe-assurance-public-apis/usage/)
- [Adobe Status API](https://developer.adobe.com/adobe-status/)
- [Photoshop API v2](https://developer.adobe.com/firefly-services/docs/photoshop/)
- [Photoshop v2 edit migration guide](https://developer.adobe.com/firefly-services/docs/photoshop/guides/photoshop-v2/v1-to-v2/edit-operations/)
- [InDesign Data Merge API](https://developer.adobe.com/firefly-services/docs/indesign-apis/guides/working-with-datamerge-api/)
- [Substance 3D API](https://developer.adobe.com/firefly-services/docs/s3dapi/)
- [Adobe Express Create Variation API](https://developer.adobe.com/firefly-services/docs/express-api/guides/how-to/create-variation/)
- [Illustrator Image Trace API](https://developer.adobe.com/firefly-services/docs/illustrator/guides/image-trace/)
