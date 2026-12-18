# Config-driven browser demo recipes

`loyalty.v1` reuses the Lloyds/Jet2 engine. `decisioning.v1` reuses the TUI/Center
Parcs model, profile adapter, manual runtime and visualiser. Historical filenames,
URLs and globals remain compatibility entry points. Generated pages share the
environment strip, profile drawer, profile generator, identity and counter; they
do not fork those implementations.

The canonical manifest validator and registry are in
`functions/demoRecipeContract.js`. Presentation contains only `brand` and
`scenario` plus the versioned recipe ID. Private owner/org/sandbox bindings are
never embedded in public files. An optional `{instanceId,revision}` references
the exact authorised private setup; it does not grant access.

## Generate

In Brand Scraper, select **Demo recipe and private setup reference**, choose a
recipe, and enable **Create demo website**. Existing scrape history's
**Regenerate demo** uses the same selection without a new crawl. Recipe links
from discovery preselect the recipe through `brand-scraper.html?recipe=loyalty.v1`
or `?recipe=decisioning.v1`. Site clone remains the default legacy path.

`lab_build_demo_website` accepts optional `recipe:{presentation,reference?}`.
The existing MCP client, worker dispatch and generator pass that object to the
same server validator. The tool still creates hosted demo files and navigation
metadata, not Adobe resources, profiles or events.

For local source generation:

```sh
node scripts/build-demo-recipe-templates.mjs
node scripts/scaffold-site-clone-demo.mjs --recipe loyalty.v1 \
  --recipe-config scripts/fixtures/example-recipe.json \
  --output web/profile-viewer/example-demo.html
```

The config file is `{ "presentation": <canonical manifest>, "reference": <optional
instanceId/revision> }`; use a real local path, not the illustrative filename
above. `scripts/fixtures/demo-recipes.json` contains presentation-only examples.
No credentials or private bindings belong in a config file.

Both generation paths emit paired web/mobile entrypoints, immutable
`<slug>-demo-assets/recipe-v1-<digest>/presentation.json` and, for Decisioning, a
versioned visualiser. Each revision also retains web/mobile HTML snapshots in
that digest directory. Browser generation scopes the slug to presentation plus
instance ID, not binding revision: updating bindings cannot invalidate their
own target URLs. The two instance entrypoints intentionally advance to the
requested revision; versioned assets never overwrite another revision or instance.
It never switches mutable shared-workspace RTDB branding. Historical snapshots
remain previews if their exact private revision no longer exists. The same
canonical template renderer is used by the scaffold and Brand Scraper.

`functions/demoRecipeTemplates.json` is generated shell DOM, not another engine.
Rebuild/check it when the canonical Jet2/TUI shells change:

```sh
node scripts/build-demo-recipe-templates.mjs
node scripts/build-demo-recipe-templates.mjs --check
```

## Supported scenario adapters

Select an adapter explicitly; a brand or logo never selects writable fields.

| Adapter | Required industry | Existing supported fields |
|---|---|---|
| `none` (default) | Any canonical industry | Existing generic consent fields only; no industry-specific fields |
| `travel-airline.v1` | `travel` | Existing TUI airline/generic profile map |
| `travel-hospitality.v1` | `travel` | Existing CP hotel/travel/generic profile map |

The shared generator still offers all canonical industries, verified saved email
preferences and atomic counters. A new scenario field map is a reviewed adapter
change, not arbitrary fields inferred from an industry name. Before profile
writes, the existing schema/version/type checks remain in force and the active
schema, dataset and dataflow must match the private recipe binding.

## Setup and evidence boundaries

Public output is a branded browser preview until the user signs in and selects
an authorised sandbox. Each paired entrypoint shows its selected static browser
channel; interactive Loyalty channel switching starts only after exact setup
resolves. The runtime reads the exact instance through
`GET /api/lab/demo-setup?action=instance&instanceId=...&sandbox=...`, verifies
revision/presentation, and resolves the declared event tenant from the bound
schema registry. Missing/mismatched bindings block the live engine with explicit
diagnostics. The shared **Demo setup** component mounts in `#aepDemoExtensions`;
it owns actual readiness/draft-setup APIs and precise unsupported handoffs.

New placements must explicitly bind each generated entrypoint URL and supported mount:
Decisioning `#hero-banner`; Loyalty `#ContentCardContainerLoyalty` and independent
`#featured-offers`. No shared Lab surface is silently added. Configure both
emitted page URLs if both launch variants need live execution. Existing legacy
pages preserve intentional historical bindings.

Loaded Tags URL, actual event datastream override, authenticated user and sandbox
must match reviewed bindings before recipe live operations. Browser ECID is still
obtained from the active SDK; a selected mismatched ECID remains blocked.
Authentication/sandbox changes invalidate the boot and reload an already started
engine, clearing prior profile/offer state.
Loading or saving a different instance, revision or presentation in embedded
Demo setup immediately revokes the running engine and discards in-flight results.
Regenerate the preview from the exact saved instance and revision before further
live actions; signing in again does not reactivate an obsolete preview. Loading
the unchanged compatible revision preserves its existing authorization.

The objective ladder is labelled **local scenario simulation**. Only actual
returned AJO content renders in live previews with original proposition/item/
scope attribution. Email/mobile/web are browser presentation variants, not
independently delivered channels.

Loyalty attributes do not enroll a member. Signup is explicit; Adobe state alone
confirms participation/progress/completion. Reviewed products supply only SKU
candidates still subject to Adobe include/exclude/currency/single-transaction
constraints. Empty product configuration disables inspector Spend purchases
rather than inventing another brand's SKU. Journey Content Cards and Experience
Decisioning Featured Offers retain separate retrieval, ranking and attribution.

## Integration validation

Run `node --test scripts/test-demo-recipes.cjs` with the backend contract present,
the existing TUI/CP and Loyalty model/browser suites, recipe browser checks for
signed-out/missing/mismatched/exact bindings and both themes, then the required
strip/version/route verifiers. Refresh generated templates and shared dependency
versions, and sync canonical UI to the Express mirror centrally. Mocked fixtures
do not establish live Adobe acceptance. No profile/event/signup acceptance data
may be created without separate explicit authorisation.
