# Versioned demo instances, readiness and governed setup

This is the shared backend/browser/MCP contract, not another demo runtime.
`functions/demoRecipeContract.js` is authoritative. Both generated public
presentation and authenticated private bindings are validated server-side.

## Presentation versus private bindings

`validatePresentation(input)` normalizes to:

```json
{
  "contractVersion": 1,
  "recipeId": "decisioning.v1",
  "brand": {
    "name": "Example",
    "logoUrl": "https://example.com/logo.png",
    "locale": "en-GB"
  },
  "scenario": {
    "industry": "travel",
    "adapter": "travel-airline.v1",
    "currency": "GBP",
    "products": [{ "sku": "demo-item", "name": "Example item", "price": 10 }]
  }
}
```

Only recipeId, brand.name and scenario.industry are required. The recipe IDs are
exactly `decisioning.v1` and `loyalty.v1`. `contractVersion` defaults to 1.
Adapter defaults to `none`, meaning **no industry-specific writes**; the only
named adapters are `travel-airline.v1` and `travel-hospitality.v1`, both requiring
industry `travel`. Never select an adapter from brand wording. Canonical
industries match `functions/profileGenerateService.js` and MCP
`src/industries.mjs`: generic, travel, fsi, telecom, retail, media, sports.
MCP aliases are not silently applied here. Hospitality is a scenario adapter,
not a new generator industry. Existing shared profile counters remain unchanged.

Unknown fields reject. Locale is canonical BCP-47; URLs are HTTPS without
embedded credentials. Currency is an uppercase three-letter code, product
prices are nonnegative. Presentation does not contain owner, org, sandbox,
workspace, Adobe resource IDs, credentials, tenant guesses or runtime evidence.
Public discovery may reference `instanceId`/`revision` or an opaque bindingRef;
that reference is never authorization. Existing engine copy/theme/spend defaults
remain in its separate adapter contract; they are not arbitrarily accepted as
new presentation fields.

`validateBindings(input)` accepts only these optional groups. Missing groups
are permitted to save an incomplete instance and become missing readiness.
All identifiers are exact, never name searches:

| Group | Fields |
|---|---|
| profile | Array, at most 2: `{industry,schemaId,datasetId,flowId,namespace,requiredPaths?}`. Include generic plus the chosen canonical industry when different. `schemaId` is an HTTPS ns.adobe.com schema URL; `flowId` is a UUID; requiredPaths is at most 50 XDM dot paths. |
| event | `{schemaId,datasetId,datastreamId}`; ns.adobe.com schema URL and datastream UUID. A saved ID is not a verified datastream mapping. |
| tags | `{propertyId,environmentId,libraryUrl,datastreamId}`; exact HTTPS assets.adobedtm.com URL without query/fragment. No script is fetched/executed by readiness. |
| placements | Array, at most 12: `{id,pageUrl,mount,channel,channelId?,location?,format?,campaignId?,versionId?,packageId?,messageId?,policyId?}`. Exact HTTPS page URL without query/fragment, single `#element-id` mount; channel web/code/messagefeed/inapp. Code requires location and `format:"json"`; messagefeed requires location. Adobe wrapper IDs are UUIDs. |
| decisioning | `{schemaId,entities:[{type,id}]}`; ns.adobe.com schema URL; at most 24 exact `dps:` IDs. Types: offer-items/item-collections/selection-strategies/offer-rules/ranking-formulas/placements/tags. These are not campaign UUIDs. |
| loyalty | `{namespace,challengeIds,eventSchemaId,eventDatasetId}`; at most 12 exact challenge IDs. No implicit enrollment, signup or lifecycle write. |

Profile namespace is an identity namespace binding, **not** a tenant namespace.
Tenant namespaces and supported owned paths must be independently resolved from
schema/ownership metadata, never guessed as `_demoemea`.

## Authentication and immutable revisions

Every action uses Firebase signed-in non-anonymous Lab access, a user MCP key,
or independently validated IMS enrollment. It reuses the sandbox grant guard,
saved Lab workspace profile and `userOwnsWorkspace` claims. The server secret
supplies the org. Caller-supplied UID/org/workspace fields reject. Ops/shared
keys cannot substitute for a user principal; a public navigation owner label
does not select the backend owner. Ownership/grants are checked again on every
request, including read-only recovery.

`labDemoInstances/{uuid}` holds the current private normalized revision.
`revisions/{integer}` is immutable. Updates require `expectedRevision` exactly;
owner/org/sandbox/workspace change makes an old instance inaccessible rather
than migrating its bindings. All storage goes through Admin SDK; Firestore
client rules remain denied. No RTDB branding switch or global preferences write
occurs when an instance is saved.

## HTTP and MCP

Hosting rewrite: `/api/lab/demo-setup` -> `demoSetupProxy`, us-central1.
The same function is used directly by the MCP Lab API client with retries off.
Every request includes the explicit authorized `sandbox`.

| HTTP | action | Additional inputs | MCP |
|---|---|---|---|
| GET | recipes | none | lab_demo_recipe_list |
| GET | instance | instanceId | lab_demo_instance_get |
| POST | save | presentation, bindings, optional instanceId/expectedRevision | lab_demo_instance_save |
| GET | readiness | instanceId | lab_demo_readiness |
| POST | preview | instanceId, expectedRevision, intentId UUID, steps | lab_demo_setup_preview |
| POST | apply | operationId, fingerprint, confirmationPhrase, confirmed:true, optional nonAtomicWriteAcknowledged:true | lab_demo_setup_apply |
| GET | status | operationId | lab_demo_setup_status |

Instance reads/saves return
`{ok:true,instance:{instanceId,revision,presentation,bindings,fingerprint,updatedAt}}`.
Private internal scope keys are omitted. These responses must not be copied
into public generated files. Readiness returns `{ok:true,report}`; setup returns
`{ok:true,operation}`. Incomplete apply returns HTTP 502, `ok:false`, the
original operation and an explicit recovery error, never a successful-looking
substitution. MCP uses the existing `fromLabApi` wrapper/envelope.

General and focused demo-prep register these seven tools. Function and Cloud Run
releases, a refreshed client catalog and controlled live acceptance are separate
gates; source registration does not mean they are deployed.

## Evidence and read-only safety

Statuses are ready, missing, misconfigured, permission-denied, unsupported,
unknown and not-applicable. Each capability includes references, observation
time, evidence level, coverage, remediation and blocked dependents. Reports
carry instance revision, scoped context/binding fingerprints and five-minute
expiry. A concurrent binding edit invalidates the response.

Checks read only exact bound resources. There is no name search or unbounded
inventory pagination. Reads are limited to configured IDs (12 placements,
24 catalog entities, 12 challenges, 2 profiles), with a 45-second metadata
budget and at most 60 bounded custom platform GETs. Shared service calls retain
their established adapters. Failed/malformed/partial responses are unknown;
401/403 is permission-denied; only an exact ID's explicit 404 is missing.
No failed inventory read becomes an empty list.

Saved config, resource compatibility, browser SDK and runtime acceptance are
distinct. Schema/dataset/Profile, flow source/target, channel URL/platform/format,
campaign/version/package/message/policy and selected catalog dependencies are
compared where the established response shape permits. Raw upstream objects
and provider credentials are not returned in reports.

Coverage intentionally remains unknown for unverified field ownership, namespace
descriptors, mapping transforms, datastream mapping, complete catalog filter/
eligibility/date checks, challenge task/currency/SKU/date compatibility and
content/publication relationships. There is no readiness certificate based on
another sandbox's inventory. Browser/library/ECID/mount/consent/automatic-rule
and actual runtime acceptance are **always unknown server-side** until a
separately reviewed evidence adapter exists; no client boolean can make them
green. Thus a metadata check alone cannot report end-to-end `ready`.

Check setup never reserves an email, creates a profile, streams an event,
requests notification permission, subscribes, enrolls, provisions or evaluates
Edge. Runtime acceptance remains a separately authorized action, not a side
effect of opening a setup panel.

## Governed established-adapter setup

Each step is `{id,adapter,params,dependsOn?:[earlier-step-ids]}`. Review at most
8 unique steps, already in dependency order. Only these adapters are enabled:

| adapter | params and limits |
|---|---|
| channel-draft | Existing channel preview fields name/channel/url/location?/format?. Must exactly match a still-unbound instance placement. Existing Web and web-platform inapp/messagefeed/code validation is reused; code is JSON only. |
| campaign-draft | name and optional description. Existing empty regular scheduled Marketing ECID/all-profiles draft, disabled schedule, no packages. |
| campaign-package | Exact campaign_id/version_id already bound to a code placement, name. Existing empty code-package adapter; it does not configure surface or content. |
| campaign-policy | Exact bound campaign_id/version_id/package_id/message_id, name, schema_url, selection_strategy_id, fallback_id. The schema/strategy/fallback must also be exact instance catalog bindings. |
| catalog-create | entityType/item/schemaId. Existing create-only DPS preview/apply; schema must match instance bindings. No update, delete, bulk retry or implicit active edit. Compound shapes still need separately authorized live acceptance. |

Payloads are bounded to 16,000 characters and credential-like keys reject.
There are no arbitrary proxy paths, raw SQL or dynamic resource-name resolution.
Existing draft route policies/stores are reused through a **server dependency
injection hook**, never a request field. Catalog creation is wrapped in the
durable coordinator and read back by returned exact ID.

Flow: review -> explicit confirmation of exact scoped changes -> serial apply
-> exact readback -> recheck. Stable intent IDs are bound to owner/org/sandbox/
workspace, instance revision and unchanged requests. Repeated preview returns
the original receipt; it does not create another intent. The 15-minute receipt
includes a fingerprint and exact confirmation phrase. Attachment writes retain
the existing separate non-atomic race acknowledgement, current-state
fingerprints and draft checks. Another actor may publish/change between final
read and write; this cannot be made atomic by the coordinator.

An org+sandbox lock serializes this coordinator across principals, not every
external Adobe writer or legacy tool. Instance saves are blocked while held.
Each submission-started/submitted/readback state is durable before proceeding.
The bounded execution window stops before starting later steps. A failure,
pending asynchronous workflow or unverified result stops all dependents.
New IDs are not guessed or silently patched into bindings: review their exact
results, save a new revision and preview remaining steps with explicit IDs.

No mutation is automatically retried, resumed, rolled back or deleted. Reapply
of a consumed intent rejects. `status` reconciles original adapter receipts and
fresh known-ID readback read-only; it never replays creation. If no resulting ID
was durably observed, absence of an ID is not proof no write occurred.
Uncertainty retains the lock without automatic expiry; recovery reports do not
silently release it. **Administrative manual reconciliation/unlock is a
remaining operational handoff**, not a self-service retry button.

Profile/event schema/dataset/Profile adapters remain available through their
established tools but are not advertised as a governed atomic setup bundle:
their complete preview/current-state contracts still need review before being
added here. HTTP Flow setup, new datastream/Tags authoring, Loyalty challenge
creation/lifecycle, content authoring, publication and activation are explicit
manual/separately reviewed handoffs. This patch does not invent these adapters.

## Shared browser extension hook

Load `lab-demo-setup.css` **before** `aep-theme.css`, and load
`lab-demo-setup.js` once. After `envBar.ready()`, mount in `#aepDemoExtensions`:

```js
const setup = LabDemoSetup.mount(container, {
  instanceId,
  sandbox: () => AepGlobalSandbox.getSandboxName(),
  getAuthHeaders: () => AepLabSandboxSync.getAuthHeaders()
});
```

No competing common bar, drawer or generator is created. Optional `presentation`
prefills an instance-creation form without network access. `onInstance` and
`onOperation` let a host retain the returned private reference/original receipt.
`setContext(options)` replaces the context; `invalidate()` clears stale private
binding/report/review state; `destroy()` removes listeners. Sandbox may be a
string or getter. Opening/mounting is inert; every read/write has its own button.
Buttons describe actual resources, never "enable everything".

The shared panel provides button-led channel/campaign draft review with a name
and exact saved, still-unbound placement selection. Channel URL/location/format
are read-only values from that saved placement, never guessed or discovered.
Missing prerequisites disable guided review with an explicit binding handoff.
Changing guided inputs invalidates the previous review. Campaign creation is
explicitly an empty disabled-schedule draft, not a published experience.
Advanced sections retain exact JSON binding editing and complex attachment/
catalog steps through the same review/confirm flow; no inventory picker or
complete authoring wizard is claimed.
It snapshots sandbox/auth/epoch, compares revision/fingerprint, clears evidence
after edits and expires reports. Global scope/grant/logout, Firebase owner and
envBar changes invalidate state; hosts must also invalidate on brand/recipe
context changes. A timed-out apply retains its original operation and disables
replay. A switched owner cannot recover another owner's private receipt.

## Integration validation

Focused source: `scripts/test-demo-setup.cjs` and
`scripts/test-demo-setup-browser.cjs`. They use fake stores/adapters/browser
responses, never live profiles/events/Adobe mutations. Integration owner runs:

```sh
node --test scripts/test-demo-setup.cjs
node --test scripts/test-demo-setup-browser.cjs
cd tools/aep-lab-profile-mcp
node --experimental-test-module-mocks --test test/demoSetupTools.test.mjs
```

Wire these into root package/CI (browser source in exactly one existing shard),
run existing channel/campaign/catalog/auth/Tags checks, refresh shared version
references where the generated runtime loads the component, and perform normal
Profile Viewer route validation and canonical-to-Express sync/mirror parity.
This lane intentionally leaves those integration-owned files and formal suites
to the final combined source tree.
