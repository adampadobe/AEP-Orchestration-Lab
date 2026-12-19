# Config-driven browser demo recipes

`loyalty.v1` reuses the Lloyds/Jet2 engine. `decisioning.v1` reuses the TUI/Center
Parcs model, profile adapter, manual runtime and visualiser. Historical filenames,
URLs and globals remain compatibility entry points. Generated pages share the
environment strip, profile drawer, profile generator, identity and counter; they
do not fork those implementations.

### Shared Loyalty header

The three existing Loyalty shells and future Jet2-based `loyalty.v1` recipes
use `shared/loyalty-header.js` and `shared/loyalty-header.css`. A single
`<header data-loyalty-header-mount></header>` is rendered synchronously before
`shared/env-bar.js` can bind the Loyalty engine. Branding comes from validated
`LabDemoRecipe.presentation.brand`, or the existing shell's
`LoyaltyDemoConfig.brand` (`name`, optional `logoUrl`). Existing brand/theme
tokens supply the accent; the bounded logo/wordmark area never copies a
customer-specific header structure. The label is always **Loyalty lab**.
Shell defaults preserve an explicitly initialized `LoyaltyDemoConfig`; adding
branding must not reset feature overrides such as authored offer preview mode.

Only **Mobile app** / **Web page** belong in this header. The shared engine
retains ownership of switching, selected state, original preview mounts and
width controls; rendering the header does not request decisions or send events.
Repeated mounting does not replace controls already bound by the engine.

`loyaltyDemoActionsTemplate` is inert source content for the common right-rail
**Demo actions** panel. Its adopter must move its content into that panel before
engine binding, preserving `loyaltyRun`, `loyaltyRefresh`, `loyaltyAbandon` and
`loyaltyStatus`; Lloyds/Jet2 also retain `loyaltyLocationEntry` and
`loyaltyLocationStatus`. There is no private header action or legacy popover
trigger. Missing action-panel adoption is an integration error, not a reason to
hide status or silently disable the contract.

Run `node --test scripts/test-loyalty-header.cjs` for safe mocked header,
configuration-error and engine-switch regressions. Regenerate recipe templates
after source-shell changes using the existing build command.

The canonical manifest validator and registry are in
`functions/demoRecipeContract.js`. Presentation contains only `brand` and
`scenario` plus the versioned recipe ID. Private owner/org/sandbox bindings are
never embedded in public files. An optional `{instanceId,revision}` references
the exact authorised private setup; it does not grant access.

## Generate

Discovery's **Create from recipe** opens
`demo-recipe-create.html?recipe=loyalty.v1` or `?recipe=decisioning.v1`.
Old `brand-scraper.html?recipe=...` links redirect there, including unsupported
recipes, which show an explicit error rather than selecting another recipe.
Ordinary Brand Scraper remains unchanged; Site clone is still its default.

1. **Load / refresh scrapes**, then choose a completed scrape from the current
   authorized sandbox or workspace. Its saved website/name grounds the preview.
   **Scrape a new brand** opens Brand Scraper with a safe return link. Complete
   the scrape there, return, and refresh; this page never starts a crawl.
2. Review the customer name, recipe, profile industry, currency and locale.
   Industry describes available profile-generation context, not profile creation
   or enrollment. Optional products and HTTPS logo overrides are separate from
   the advanced exact instance/revision and explicit Travel-only adapters.
   **Use my Image Hosting** overrides the manual logo only while checked.
   Load your owned workspace's published metadata and choose an existing image;
   `logo.png` is an example, not an assumed file. Library pagination is followed,
   errors/empty lists are explicit, and scope/account changes discard old sources.
   Image Hosting's owned workspace is separate from the active Adobe sandbox.
3. **Build branded preview** rechecks the completed scoped scrape and calls the
   existing `brandScraperAnalyze` endpoint with `mode: "demo_build"`,
   `sync: true`, `async: false` and the existing `recipe` contract. It builds
   paired web/mobile files and updates navigation metadata without a new crawl.
   Confirm the unchecked replacement acknowledgement first: regeneration may
   replace existing paired preview entrypoints for the same customer, recipe
   and private instance. Versioned assets remain; the saved scrape receives
   the build result. Changing settings clears this acknowledgement.
   Open either returned link. Ambiguous requests are not retried; inspect the
   original scrape's Brand Scraper history before any new build.

The existing Gemini-backed Brand Scraper and its scoped model configuration
remain the AI analysis route. PDF Personalisation's
`/journey-action/story-assist` requires a published, owner-scoped PDF template
and returns that template's fields. It cannot safely serve recipe assistance.
There is no direct-browser Gemini integration, invented credential or new
mutating assistant API on the creation page.

Basic previews require no private bindings. After opening a generated preview,
use its existing environment panel's **Demo setup** component to save reviewed
bindings; rebuild here with its exact instance ID/revision. There is no separate
Demo setup page. Content publication and runtime acceptance remain separately
requested steps. Existing Brand Scraper history **Regenerate demo** retains its
original recipe selection/payload behavior.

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
