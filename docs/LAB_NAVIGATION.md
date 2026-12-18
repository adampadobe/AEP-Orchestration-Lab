# Lab navigation and demo discovery

## One source, six task groups

`web/profile-viewer/aep-lab-nav.js` retains the legacy NAV literal, launch URLs,
icons and access flags. `aep-lab-nav-data.js` is the pure CommonJS/browser contract:
one traversal covers `items`, `subgroups` and `channels`. It normalizes records
for the renderer, discovery, Home workflows, settings, recent access and catalogue.
It is not a second registry of customer URLs.

The groups are Profiles & data, Journeys & events, Decisioning, Demos & assets,
Architecture, and Settings & connections. Home remains a direct link. Customer
names no longer expand into an unbounded sidebar tree. Three stable collection
links open `demo-discovery.html?collection=...`:

| Collection | Meaning |
|---|---|
| `customer-demos` | Brand-specific launch variants. Concepts and stories remain labelled as such. A recipe annotation is not a readiness result. |
| `reusable-experiences` | iPad, Call Centre, Brand Visibility and Social presenters. Owner preferences do not remove shared presenters; experimental and access gates still apply. |
| `demo-recipes` | Canonical `loyalty.v1` and `decisioning.v1` descriptions with permitted reference previews and links to the existing branding/build path. Not customer instances or proof of activation. |

Social's shared RTDB branding is **not established**. Discovery makes no real
social-network activation or common-branding claim. No customer site navigation,
simulated contact-centre tabs or standalone preview frames receive copied menus.

## Destination and generated-record contract

Normalized records have `id`, original launch `href`, canonical `route`, `label`,
`aliases`, `purpose`, `provider`, `groupId`, `group`, `collection`, `familyId`,
`brand`, `channel`, `subtype`, existing `ico` and access/visibility metadata.
Optional recipe/instance fields are `recipeId`, `recipeVersion`, `instanceId`,
`revision` and an opaque safe `bindingRef`. Private sandbox bindings, resource
identifiers, tokens and credentials must never be placed in public navigation.

Discovery identity includes full paths and meaningful query/hash variants.
Cache-only `v` is excluded from canonical identity, not from the launch URL.
`/atlantis` and the absolute-local Aviva URL retain their launch forms. Nested
`index.html` pages never collapse by basename. Known Home, arbitration, iPad and
Miral redirect aliases resolve to the canonical record for recent history.

The existing generated manifest remains `{ "entries": [...] }` at
`brand-scraper-demo-nav.json`. Legacy entries with `fileSlug`, `href`, `label`,
`customerName`, `demoMeta.owners` and optional `demoMeta.sandboxes` still work.
The additive form is:

```json
{
  "entries": [{
    "id": "example-family",
    "fileSlug": "example",
    "label": "Example",
    "brand": "Example",
    "collection": "customer-demos",
    "href": "example-demo.html",
    "recipeId": "loyalty.v1",
    "recipeVersion": 1,
    "instanceId": "example-instance",
    "revision": 1,
    "demoMeta": { "owners": ["example"], "sandboxes": ["example"] },
    "variants": [
      { "href": "example-demo.html", "label": "Example web", "channel": "Web" },
      { "href": "example-mobile-demo.html", "label": "Example mobile", "channel": "Mobile" }
    ]
  }]
}
```

Only list files actually emitted by the generator. Primary `href` remains
required; repeating it in variants is deduplicated while retaining that variant's
label/channel metadata. Top-level `id` identifies the family; optional variant
`id` identifies a destination. Different families claiming
one URL, duplicate destination IDs, unsupported collections and unsafe/outside-Lab
URLs are explicit manifest errors. A malformed or failed refresh leaves static
and in-memory last-known generated inventory intact. The gallery distinguishes
load failure from a successfully empty collection and offers Retry. There is no
cross-user persistent inventory cache.

## Browser API and preferences

`window.AepLabNav` exposes:

| API | Behavior |
|---|---|
| `getDestinations()` | Only currently eligible records. |
| `getDestinations({includeFiltered:true})` | Access-eligible records before personal/experimental filters; for settings and explicit Browse permitted recovery only. |
| `findDestination(href)` | Resolves a canonical URL/known alias, but never returns an access-ineligible record. |
| `isEligible(record, {ignorePreferences:false})` | Re-evaluates current auth, access mode, sandbox and preferences. |
| `getInventoryState()` | `loading`, `ready` or `error`, safe message and last successful observation time. |
| `refreshInventory()` | Retriable read-only manifest refresh; no publication or branding writes. |

Listen for `aep-lab-nav-updated`; consumers must tolerate initial metadata
loading. Each refresh rebuilds using **current** auth/sandbox eligibility, not a
captured previous scope. Navigation is not backend authorization.

Existing owner, sandbox, experimental and hide keys are retained. New browsers
resolve a signed-in email handle when available; unknown owners never default
to `apalmer`. Without a resolved owner the default view is All permitted demos.
An explicitly saved Mine preference is not silently discarded. Gallery recovery
is view-local and does not erase personal filters. Current-sandbox filtering
matches explicitly declared compatibility only, not a readiness check.

One-time `aepNavTaskGroups_v1` migration carries Tools collapse state into the new
Journeys/Settings groups and copies negative hide preferences to stable
`aepNavShow_<destination-id>=0`. Show controls retain compatibility with existing
hide keys. Home and Lab settings stay recoverable. A personally hidden current
page gets a visibility-settings link; it is not automatically redirected.
Restricted metadata is filtered before gallery options/counts, Home links, recent
history or diagnostics. Hidden history is not deleted from storage.

Rebuilds retain group state, focused navigation destination and nav scroll,
without duplicating tooltips. Account/theme footer behavior remains shared.
The seven static-menu migrations remove only Lab-menu copies. Contact-centre
outer `ccSidebar`, its original close-button node, backdrop/open hooks,
`aria-hidden` and legacy Escape handlers are preserved. Social adds a keyboard/
touch Lab menu launcher plus Escape/outside dismissal while keeping existing
hover and focus-within behavior.

## Source coverage and release acceptance

`docs/lab-navigation-hosts.json` is the per-file coverage ledger: 103 original
loader references, seven migrated static exceptions and the new discovery host.
Every row records a mount classification, not just a count.
It also records the source's Firebase auth, access-scope and onboarding scripts
and explicitly marks feature runtime execution as unperformed in this lane.

Two explicit exclusions are important:

* `oldmutual-demo.html`: branded website has no Lab mount; its loader reference
  must not cause a Lab menu to appear inside the customer's website navigation.
* `_archive/firebase-hosting-legacy/firebase-hosting.html`: archived duplicate,
  not a current discovery destination. Its pre-existing `../` assets do not
  resolve at the archived depth. No functioning live menu is claimed; reactivation
  requires a separate route/asset review.

The ledger is source evidence, **not** an assertion that every page's feature
runtime or authenticated live session was exercised. The mock browser suite
extracts actual host mounts/body classes but intentionally does not run customer
business logic or contact Adobe. Existing customer/runtime suites remain required
for integrated acceptance, especially Contact Centre and Social hover/pointer
interactions. Generator output and Express mirror checks belong to integration.

Suggested narrow gates:

```sh
node --test scripts/lab-navigation.test.mjs
node --test scripts/build-whats-new.test.mjs
node scripts/verify-lab-navigation.mjs
node scripts/test-lab-navigation-browser.mjs
npm run test:sidebar-account-theme
npm run verify:lab-nav-catalogue
npm run verify:profile-viewer-routes
```

`verify-lab-navigation.mjs` rejects unreviewed host/mount changes, new copied
Lab-menu hosts without the common loader, missing targets, lost legacy URLs,
catalogue channel omissions and telemetry expansion. New hosts require a reviewed
ledger row; do not blindly regenerate the baseline. The baseline fixture is tied
to `85155f26a605e19b1c83c46418bc6581d8cf6408`.

Before release, integration must run `npm run sync-profile-viewer-ui`, the
repository mirror parity gate, affected runtime suites and both themes at
desktop/mobile sizes. Do not reverse-sync or deploy this worktree.
