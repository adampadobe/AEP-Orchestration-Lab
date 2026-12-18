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
| `reusable-experiences` | iPad, Call Centre, Brand Visibility and Social. Owner preferences do not remove shared experiences; experimental and access gates still apply. |
| `demo-recipes` | Canonical `loyalty.v1` and `decisioning.v1` descriptions with permitted reference previews and links to the existing branding/build path. Not customer instances or proof of activation. |

The three discovery links use distinct existing Spectrum 2 artwork from
the Architecture picker's vendored icon set: **Buildings** for Customer demos,
**Device Multiscreen** for Reusable experiences and **Template** for Demo recipes.
The contract embeds their original
geometry in the existing 16px inline SVG/currentColor pattern; accessible link
names remain text, with decorative, unfocusable icons. Attribution remains in
`web/profile-viewer/vendor/spectrum-workflow-icons/LICENSE.txt` (Apache-2.0).

Creation stays on each recipe card's **Create from recipe** action rather than a
duplicate sidebar entry. The former `?collection=demo-recipes&create=1` deep link,
its `create-demo` identity and saved visibility preference remain supported; that
URL selects the retained **Demo recipes** sidebar entry.
The shared mobile menu keeps its existing label-only treatment.
Inline navigation artwork uses `data-nav-spectrum-icon`; `data-spectrum-icon`
is reserved for the shared CSS-mask icon contract.

Recipe cards use the original local Spectrum 2 **Gift** artwork for Loyalty
and branching **ShareAndroid** artwork for Decisioning. Their decorative badges
reuse the tablet/contact-centre scale and theme tokens in Tiles and List views;
they do not imply recipe readiness or activation.

Social's shared RTDB branding is **not established**. Discovery makes no real
social-network activation or common-branding claim. No customer site navigation,
simulated contact-centre tabs or standalone preview frames receive copied menus.

Customer demos are grouped by their declared brand (trimmed, case-insensitive),
falling back to the existing family/destination identity only when no brand is
declared. No customer is guessed from a URL or partial name. Search, owner,
channel, recipe, sandbox and access/visibility filters run before grouping;
group counts and matching launch-variant counts describe only those results.
Each matching demo/channel retains its own launch link, including query variants.
Reusable experiences and recipes remain separate collections.

**Gmail** is one **Settings & connections** link to `gmail-tools.html`.
Its two themed tiles, **Inbox automation** and **Diagnostics**, open the existing
tools, not embedded copies. Each tile uses the shared contract's current
eligibility; the hub is discoverable only when at least one tool is permitted.
Hidden or access-ineligible tools are not rendered. The original tool visibility
controls remain independent in Lab settings, and either tool can return to the hub.
**Demo inbox engagement** is no longer a Reusable experience, customer demo or
Journeys & events entry. Its existing
`gmail-engagement.html` URL, destination identity, `gmailEngagement` visibility
key and in-development/sandbox-access requirements stay intact. **Gmail diagnostics**
retains its existing URL and independent `gmailDiagnostics`
visibility key. The engagement page's diagnostics shortcut is hidden until the
shared navigation contract confirms that diagnostics is currently eligible;
auth, access-mode and preference rebuilds re-evaluate it. Navigation placement
does not authorize Gmail access, read/click emails, enable automation or change
the server's owner checks. Demos-wide visibility no longer applies to this
Settings capability; its individual remembered visibility preferences still do.
All three Gmail pages use the existing early head sync, palette stylesheet and
theme preferences runtime so saved menu/background appearance survives the flow.
Both tiles use the unmodified Google-hosted Gmail product mark, vendored locally
as `images/gmail.png` from
`https://www.gstatic.com/images/branding/product/2x/gmail_2020q4_48dp.png`.
The mark identifies Google's Gmail product; it is not Lab artwork or a claim of
affiliation. No external icon requests or icon packages are needed at runtime.

**Real-time database** is a direct **Demos & assets** link, not a discovery
collection or Settings entry. **Webhook inbox** lives in **Settings & connections**,
not Journeys & events. Their existing URLs, stable destination IDs, visibility
preferences and independent access/workspace gates are unchanged. Moving these
links does not read or write RTDB data, change webhook configuration or send events.

The **Tiles / List** buttons change only layout, defaulting to Tiles. The local
`aepDemoDiscoveryView` preference accepts only `tiles` or `list`; unavailable
storage is reported without blocking browsing. Clearing filters does not reset
the view, change access or send events.

Discovery uses the same accessible `dashboard-hero--page-banner` title/introduction
bar as the Profile Viewer, with `dashboard-hero-inner`, `dashboard-hero-header`,
`dashboard-hero-title` and `dashboard-hero-subtitle`. Shared `home.css` and
`aep-theme.css` own its rounded surface, centered text and theme treatment; there
is no discovery-specific header CSS. New standalone Lab workflow pages follow
the [dashboard page pattern](../CONTRIBUTING.md#profile-viewer-dashboard-page-most-common).
Customer previews and embedded setup panels are deliberately excluded.

## Destination and generated-record contract

Normalized records have `id`, original launch `href`, canonical `route`, `label`,
`aliases`, `purpose`, `provider`, `groupId`, `group`, `collection`, `familyId`,
`brand`, `channel`, `subtype`, existing `ico` and access/visibility metadata.
A hub has `hub: true` and members derived from destinations declaring its
`hubHref`. Central eligibility applies each member's gates before exposing the
hub; hub members remain separate destinations but not duplicate sidebar links.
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
`id` identifies a destination. An exact static/generated customer URL overlap is
one destination only when the generated customer matches a declared static
brand, label or alias and owner/sandbox/instance/access metadata does not conflict.
The static identity, launch URL, family, presentation labels and opt-in gates
remain authoritative; generated metadata supplements them and both hide keys
apply. Additional generated channels join that static family and inherit its
access restrictions. This supports legacy Vuse Italia and Sky News entries
without collapsing meaningful query/hash variants. Conflicting metadata,
different generated families claiming one URL, duplicate destination IDs,
ambiguous repeated variant metadata, unsupported collections and unsafe/outside-Lab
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
The sidebar also retains its latest shared scroll position across same-origin
Lab document navigation and Back/Forward, in the tab-local
`sessionStorage.aepLabNavScroll_v1` numeric preference. Section expansion still
uses `aepNavGroups`; selected links are resolved for the new document, not copied.
The first menu build restores synchronously before paint, clamped to currently
eligible content. A hidden/deferred menu waits for its own measurable scroll box;
that one-shot restoration stops after layout or user scroll input. Async
inventory/access rebuilds use the current menu position rather than replaying
the arrival preference. Position writes occur on menu activation/page exit, not
every scroll frame. The wrapping mobile menu never restores desktop position
into the document or main content. No smooth-scroll override, new animation,
auth-state snapshot, history-state rewrite or main-content restoration is added;
unavailable session storage logs a bounded warning without breaking navigation.
The seven static-menu migrations remove only Lab-menu copies. Contact-centre
outer `ccSidebar`, its original close-button node, backdrop/open hooks,
`aria-hidden` and legacy Escape handlers are preserved. Social adds a keyboard/
touch Lab menu launcher plus Escape/outside dismissal while keeping existing
hover and focus-within behavior.

## Source coverage and release acceptance

`docs/lab-navigation-hosts.json` is the per-file coverage ledger: 103 original
loader references, seven migrated static exceptions and the new discovery and Gmail hub hosts.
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
