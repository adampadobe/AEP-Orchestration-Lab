# Adobe Journey Optimizer — Loyalty Challenges (lab setup)

This note explains how the **AEP Orchestration Lab** simulates **AJO Loyalty Challenges** (private beta): a sandbox-aware **reward fulfillment gateway** on Cloud Run, metadata API scripts, and alignment with existing profile loyalty fields.

## Policy — metadata APIs from the terminal

Follow the same rule as [AJO content templates](AJO_CONTENT_TEMPLATE_API.md): call **`https://platform.adobe.io/ajo`** from **this machine** (terminal scripts or `curl`), not via Firebase Functions, when registering reward providers or creating challenges.

Firebase in this repo proxies **health** and **ledger** reads for the Tools UI. The reward provider itself runs on **Cloud Run** so Adobe can reach fulfillment over HTTPS.

The read-only Loyalty MCP workflow below also uses a dedicated authenticated
Firebase backend for metadata and member-state **GETs only**. This does not change
the terminal-only policy for registering providers, creating or editing challenges.
The backend also supports server-verified test-member signup;
that mutation is not exposed to MCP. The Lloyds page's Join button uses that
protected enrollment endpoint, with Adobe authentication held server-side.

## Read-only Loyalty MCP workflow

### Lloyds Web Push

The Lloyds page enables the existing `aep-demo-web-push.js` integration and reuses
`/profile-viewer/alloyServiceWorker.min.js` with scope `/profile-viewer/`.
Application ID, VAPID public key and push tracking dataset remain in the selected
Adobe Tags/Web SDK `pushNotifications` configuration, never the page.

Inject the existing configured Tags library, look up the current AEP test profile,
then select **Enable notifications** beside **Load profile** in the Lloyds
shared profile lookup panel and allow browser notifications. Registration is explicit, not automatic on Tags
injection, because the selected customer must first be resolved. The button uses
the existing profile-event identity builder and SDK, links that profile to the
active browser ECID through `lloyds.loyalty.identity.stitch`, then calls the shared
`sendPushSubscription` helper. SDK/ECID, profile, sandbox and datastream changes
during permission/subscription preparation stop the send. No challenge signup,
purchase, Content Card request or Featured decision is added by this action.

In the page's developer console:

```js
await navigator.serviceWorker.getRegistration('/profile-viewer/')
Notification.permission
```

The registration's active script must end in
`/profile-viewer/alloyServiceWorker.min.js`; permission must be `granted`.
Filter console output for `[AepDemoWebPush]`: `registered` confirms registration,
`sendPushSubscription: success` confirms SDK command acceptance, and
`sendPushSubscription: error` exposes SDK/configuration failures. `register failed`
or `service worker registration unavailable` blocks subscription. Permission
denial, absent Alloy, missing/invalid `pushNotifications` fields or rejected Edge
requests also indicate incomplete setup. Check the browser Network panel for the
SDK's subscription request/response; SDK acceptance is not proof of stored AJO
subscription or notification delivery. Prove delivery with a separately reviewed
AJO push to the selected test profile.

Lloyds and Jet2 use the same shared Spectrum configuration flow as MOD (`mod-demo.html`),
not a separate always-visible Customer bar or Advanced wrapper. Full configuration
contains sandbox/Tags/datastream, Loyalty settings and the existing profile lookup.
After configuration, the shared minimize action leaves only profile lookup, with
**Load profile** and **Enable notifications** beside each other and browser
subscription status beneath. The shared hide-bar control removes the entire strip;
the existing floating configuration gear restores it without reserved blank space.
Namespace and identifier selection remain in that same shared profile lookup panel.
**Demo actions** is the right-side popout beside the configuration rail. It contains
**Refresh card & offers**, **Get task status**, **Show interest in Rewards** and their
status, followed by **Location moment** and the existing **Customer arrives nearby**
action. These actions no longer occupy the branded top bar. The popout retains its
close button, Escape/outside dismissal and keyboard focus restoration.
Mount the notification/profile controls before `DemoTagsInjection.init`: restoring
a saved SDK and ECID can call its message/readiness handler synchronously. Otherwise
initialization stops before Tags properties/environments load and before the docked
layout replaces its 48px initial toolbar offset. Browser regressions cover saved
configuration, actual property choices, environment restoration and docked reload.
The Demo actions rail button preserves its fixed `translateY(-50%)` while pressed,
matching the configuration rail instead of inheriting the global button scale.
All sandbox, Tags, namespace, datastream, Loyalty API
options remain in shared configuration. **Advanced / Debug: event and delivery
diagnostics** is in its footer, hidden along with other setup details in profile-only
or docked mode.

Both pages opt into these controls with the `loyalty-demo-controls` body class,
the shared profile-controls template and Demo actions popover, and `webPush: true`.
The shared engine mounts controls before Tags restoration and exposes notification
status to the Loyalty drawer tab. The separate `lloyds-location-demo` class only
enables Lloyds' customer-facing push/coffee redemption preview; Jet2 keeps its
branded Home/Rewards screens. Jet2 reuses the existing explicitly labelled Black
Sheep Coffee location-event demonstration, not a new holiday-specific journey or
an automatically displayed reward. Other Loyalty pages retain their current setup.

### Live drawer activity

Loyalty pages opt into `realtimeEvents` on the shared decisioning drawer. This uses
`GET /api/profile/events?...&realtime=true` to read the selected identity's paginated
UPS Experience Event index directly (`Email` for an email lookup), without a Query
Service job or substitution of a historical scalar ECID from the merged profile.
Other callers retain the existing default event source. Recent activity must not
be replaced by the browser ECID when an SDK restoration finishes or the drawer opens.

The open drawer reads events every second, recomputes email/push totals from that
same returned list and checks audiences every five seconds. Closing stops polling;
reopening or returning focus to an open drawer resumes it. Hidden documents skip
polls, overlapping reads share the pending request, and superseded profile results
are discarded. Failures retain the previous successful activity and log the error.
Only stored Adobe events count: SDK acceptance is not evidence of ingestion or an
email send, and Adobe indexing latency still bounds how soon new activity appears.

The event drawer shows **Content Card** as the channel beneath a proposition
delivery, and **Content Card viewed** / **Content Card clicked** for the actual
display/interact kinds. Classification requires stored AJO/CJM provider and the
known Content Card surface on every proposition; an unrelated or mixed surface
does not qualify. Container names are not shown in these labels. This changes
presentation only, not the underlying event or its original attribution.
Denied permission shows **Notifications are blocked in this browser.** and disables
repeated prompts. Granted permission alone is not considered registration.
On a resolved-profile visit with an already injected SDK, a read-only check can
restore **Notifications enabled ✓** when the existing worker, real browser
subscription, worker's saved ECID/datastream and loaded profile's ECID all match
the current SDK. No subscription, identity stitch or event is sent by that check.
A different/unverified profile uses the existing explicit registration flow.
Each fresh profile load rechecks the existing subscription read-only. The drawer's
**Loyalty** tab shows **Rewards notifications (this browser)**, including checking,
enabled, blocked, missing, unverified and unavailable states. Pending checks are
profile/version/SDK/datastream guarded and time out after 10 seconds without
automatic retries; changing customer discards late results.
This is browser/profile registration evidence, not stored marketing consent,
proof of notification delivery or evidence that another device is registered.
The existing Consent tab retains its separate Adobe consent values.

### Lloyds real location moment and push-click continuation

**Customer arrives nearby** is labeled **Simulated physical event** because only
the physical arrival is simulated. It requires a resolved AEP test profile and
accepted matching Web Push context. The existing `prepareProfileEvent` obtains the
current browser ECID using the same Alloy `getIdentity`; the location event uses
the existing guarded `dispatchProfileEvent` and configured SDK/datastream.
No historical identity, push credential or dataset ID is embedded in the page.

The reviewed `location.entry` XDM contains a fresh `_id`/timestamp, primary ECID
and non-primary Email in `identityMap`, plus `_demoemea.identification.core.ecid`
and the resolved email. `placeContext.POIinteraction.poiDetail` carries
`poiID: BLACK-SHEEP-EDI-001`, `name: Black Sheep Coffee`, `category: Coffee`,
`distanceToPOICenter: 50`, `locatingType: gps`; `poiEntries.value` is 1.
`placeContext.geo` is Edinburgh/GB and `ianaTimezone` is Europe/London.
A different tenant is blocked, not silently mapped to another Journey profile path.
The location action does not request Loyalty signup, purchases, Content Cards or
Featured Offers. It confirms only **Location event sent ✓**; an uncertain send is
not automatically retried and never advances notification UI.

Keep the proven AJO `LocationEntry` → `Rewards-Web-Push` → `web-push-rewards`
configuration. Set the push action's **Web URL** to:

```text
https://aep-orchestration-lab.web.app/profile-viewer/lloyds-loyalty-demo.html?source=ajo-web-push&experience=free-coffee
```

For an explicitly desktop demonstration append `&view=web`. Do not put customer
identifiers or subscription credentials in either URL.
The exact marker pair selects the continuation; **a public URL marker cannot
authenticate a notification click** and can also be opened manually. Prove the
real chain by clicking the genuine Chrome/Windows notification, not by treating
URL context or SDK acceptance as delivery evidence. The existing Adobe worker
opens the configured AJO URL; no worker or downstream delivery logic is replaced.

The phone continuation is a sibling of the clipped handset: it enters from above,
crosses the frame and settles 52px inside the screen, without moving banking
content. The prototype supplies only translucent notification/scrim styling,
580ms restrained arrival, a 560ms same-surface morph, owned Free Coffee benefit
and illustrative redemption. Selecting it activates the existing Rewards
navigation. **USE REWARD** opens **Ready to use**; **Mark as used** shows a
demonstration-only used state. The placeholder barcode is visibly non-scannable:
no merchant/POS transaction or real reward consumption occurs.
Desktop mode highlights the same benefit first in My Benefits, with
**READY NEAR YOU**, rather than showing a phone notification.

Normal visits and location submission never show this continuation. Immediately
after consuming the marker, `history.replaceState` removes source/experience,
preserving other query/hash state; refresh does not replay. No unread notification
is persisted in localStorage. Native buttons support Enter/Space and visible
focus. Reduced motion uses a 220ms fade and instantaneous geometry changes,
without slide or shake. No delivery timer, random trigger, simulate-push control,
second subscription mechanism or fake push-delivery event is introduced.
The native Chrome/Windows push and AJO execution must be verified live separately;
offline fixtures do not establish Journey entry, ingestion or delivery.

The profile Events list labels recorded `pushTracking.applicationOpened` as
**Web Push Received & Opened**, reflecting a genuine notification click—not a
separately captured arrival timestamp. Web-platform AJO `message.feedback` is
**Web Push Delivery Feedback**, with channel **Web Push**; server feedback alone
does not prove browser receipt. Original event types and payloads remain unchanged.

### Recovering a blocked demo or unresolved profile

The shared **New visitor** reset blocks event submission until the live SDK
returns a valid ECID different from the one saved before reset. A failed reset
stays blocked across reloads. Its recovery banner now provides **Retry
verification** (identity reads only, retaining the original reset comparison)
and **Retry reset** (confirmed cookie reset and reload). Verification never
clears the block on a missing, unchanged or stale identity, or a failed cleanup
adapter. Cross-tab invalidation still requires a reload or a fresh reset.

An **Entity not found** Profile Access response is separate from the reset gate:
ingestion or identity indexing may not yet be complete. After visitor verification,
use **Retry profile lookup** to read the selected identity again, not generate a
duplicate profile. This retry does not schedule Content Card/Featured Offers SDK
events or replay signup/purchases. Once resolved, use **Get task status** and
**Refresh card & offers** explicitly.

Filter the developer console for `[Visitor reset]` or `[Loyalty diagnostics]`.
Reset diagnostics show state and failure stage. Loyalty diagnostics show request
number, endpoint path/action, method, HTTP status, elapsed time and error category
(including `profile-not-indexed`, authorization, missing route and response-format
errors). `AepDemoVisitorReset.getDiagnostics()` and
`LoyaltyDemoDiagnostics.getRecent()` expose the same sanitized diagnostics; the
latter retains only the latest 60 entries in memory. These new records omit
identifiers, query strings, response bodies, headers and credentials. Existing
event inspection and bounded task-state polling retain their own behavior.
Failed profile lookups and visitor verification require explicit recovery;
recovery never proves audience qualification or Loyalty completion.

### Loyalty context on profile events

The **Event tenant namespace** field is an editable dropdown. Valid entries are
remembered in browser-local history (up to 20, newest first) for each sandbox,
shared by the Loyalty demo pages. Reloading or returning to a sandbox restores
its most recent entry; new values can still be typed. Invalid/reserved namespaces
are not cached, and unavailable browser storage is reported in Loyalty diagnostics.
This only remembers configuration: it does not provision fields or verify that
the selected namespace belongs to the event schema.

Lloyds and Jet2 share optional event enrichment at
`_experience.ajo.loyalty.challenge`: exact challenge `id`, independently resolved
`name` when available, and string `metadata`. Card interactions retain their
original Adobe proposition/item/scopeDetails and add the card's consequence,
action and supplied title. Confirmed or already-joined card signup records that
API outcome on the existing interaction; it does not emit an additional event.
Native display collection remains unchanged. Journey activity references are
shown as Adobe activities, not invented campaigns.

The inspector's existing GBP 10 purchase includes the clicked Spend
challenge/task, with `contextType:spendDemoPurchase` and
`qualification:notConfirmed`. It does not borrow a visible card's proposition,
change commerce/identity fields, write progress or claim qualification,
completion, Journey entry or reward issuance.

Before enrichment, the explicit event datastream must match
`GET /api/events/config?sandbox=...`. The resolved registered schema from
`GET /api/schema-viewer/registry` must support native challenge string `id/name`
and a string-map `metadata`; results cache for five minutes per sandbox/datastream.
Kirkham's Operational Event schema has these fields. Other schemas are not
assumed compatible. Unverified or unsupported configuration keeps the original
event unchanged and exposes the reason through a `[Loyalty event context]`
console warning and `LoyaltyDemoEventContextDebug.getLatest()`. This does not
provision or modify any Adobe schema.

Check the outgoing event XDM and existing Spend evidence for intended context.
After ingestion latency, the profile timeline renders stored Loyalty
challenge/task/card context and supplied Adobe activity/proposition/item
references. A purchase's context is not evidence that Loyalty accepted it:
Challenge API details and their genuine accumulators/state remain authoritative.

### Lloyds Loyalty web demo

Open **Demos > Lloyds > Loyalty** (`profile-viewer/lloyds-loyalty-demo.html`).
This page reuses the shared Spectrum configuration bar and the Center Parcs
profile drawer, including its compact proposition event timeline. Profile lookup
is the first configuration row, above environment settings, so the identifier
and lookup button are visible without scrolling through SDK options. It is not
pinned to an owner's sandbox.

The desktop progress-ring / compact task rail sits beside a scrollable banking
app adapted from the supplied Rewards mockup. **Home** opens first, with a
current-account card, quick actions, a Rewards teaser, accounts, spending and
transactions. The greeting uses the loaded profile's first name; the banking
amounts are explicitly illustrative, not AEP balances.

The **Mobile app / Web page** control changes presentation only. The website
preview uses an original Lloyds-inspired banking header, navigation and rewards
hero informed by the supplied saved-page archive, without importing its scripts,
trackers or third-party styles. The same live Loyalty Content Card and Featured
Offers carousel nodes move between the two previews; switching neither requests
decisions nor resets subscriptions, signup receipts or accepted purchase offers.
The mobile app layout is unchanged. Both previews support light and dark themes
and narrow browser widths.

The shared challenge-progress panel places the completion count and task caption
to the right of its text-free progress ring, above the challenge title. It uses a task rail,
current-task emphasis and a completion banner, while retaining Adobe's actual
states and the reward-delivery caveat. **Profile offers** beneath it shows only
the valid items received through `ajo:featured-offers`, in returned order, with
safe images, available copy/priority fields and expandable complete item response
details. Local fallback offers are excluded and a profile change clears the prior
results. This is an inspection view, not an independent eligibility evaluation.
Joining a challenge no longer scrolls the phone to the static partner-offer list;
the user stays in place and can use the Featured Offers carousel for purchases.

The **Rewards** tab contains the summary/breakdown, quick navigation and
**Win £1 million** banner. The original live journey Content Card mount is
immediately below that banner, before the featured-offer carousel. Switching
tabs preserves the delivered card, subscription, signup receipt and task state
without sending any new events. The carousel supports native touch scrolling,
mouse dragging, previous/next controls, pagination dots and keyboard arrows /
Home / End. Featured offers are rendered from JSON content in the AJO
Code-based Experience at location **`featured-offers`**. This is the Adobe
personalization location, not a replacement DOM ID: the existing carousel
and `renderFeaturedOffers(items)` remain the presentation layer. The page also
accepts externally dispatched
`CustomEvent("ajo:featured-offers", { detail: { offers, propositionId,
propositionScope, propositionScopeDetails } })` events.

`requestFeaturedOffers()` now explicitly requests that experience through the
configured Web SDK: `sendEvent` with `renderDecisions: false` and
`personalization: { surfaces: ["web://aep-orchestration-lab.web.app/profile-viewer/content-decision-live-edge.html#featured-offers"] }`.
This is the existing shared AJO surface, not a relative fragment or a surface
derived from the Rewards document URL. Like the Center Parcs
decision request, it first resolves the browser ECID, combines it with the
selected test profile's identity, and preserves the configured datastream
overrides and reviewed tenant identification fields. It is attached to the
existing `tui-profile-changed` event emitted by `lookup()` only after profile
table and drawer setup succeed. The existing operation queue delays dispatch
until that setup finishes. If SDK injection happens later, the existing
`aep-demo-tags-injected` lifecycle also schedules the request. Failed/missing
profile setup, non-test profiles, changed context and mismatched ECIDs block
dispatch. No offer ranking or eligibility logic is added.

After a successful SDK response, the page selects the proposition for the exact
Featured Offers surface and parses JSON item content (an offer object, an
`offers` array or an `offer` object). Valid items must contain string `id`,
`merchant` and `title`; each keeps the original proposition, scope, scope details
and item ID for attribution. The page dispatches those items through its
existing `ajo:featured-offers` renderer, so a separate Data Collection rule is
not required to populate the carousel. A single Adobe JSON-content item with
`title`, `text`, `image` and `url` is also rendered: its `text` is the offer
heading, `title` is the CTA label, and the original wrapper item ID identifies
the card. The generic "Adobe offer" label is not a merchant claim. Since this
content does not contain a catalog offer ID, the page does not send an offer
display notification for it; the wrapper ID is never reported as the catalog
ID. It also dispatches
`CustomEvent("ajo:featured-offers-response", { detail: result })` with the
unmodified SDK response for optional Data Collection integrations. If the
response has no matching JSON offers or required fields, the page logs a
diagnostic and reports the missing fields instead of showing a fabricated card.
`window.requestFeaturedOffers()` exposes the same guarded request for console
testing. Repeated calls/loads coalesce while busy and suppress duplicate
submissions for the same selected profile, browser identity, SDK instance,
tenant and datastream context. A submitted request is reserved before awaiting
its response, so an uncertain result is not automatically replayed. A profile,
sandbox or visitor change resets that reservation; a new SDK/datastream context
also permits a new request. The console entry point obeys the same protection.

The existing event listener accepts non-empty object entries with string
`id`, `merchant` and `title`, keeps every valid offer in strategy order, and
replaces the cards through `renderFeaturedOffers(items)`. Media uses the
HTTP(S) URL and CSS URL guards; copy remains text. Complete offer objects,
including `detailTitle`, `detailSubtitle`, `detailDescription`, `image`, `cta`,
`endDate`, `propositionId`, `propositionScope`, `propositionScopeDetails` and
`propositionItemId` and `sku`, remain available to the detail popup and purchase
action. Missing per-item proposition ID/scope/scope-details inherit
the event-level values; explicit item metadata takes precedence. The AJO CTA is
shown in the detail popup. On Qatar, a returned CTA and valid HTTP(S) `url` also
produce a link that opens the campaign destination in a new tab; it does not
send a purchase or an interaction event. The separate **Send demo purchase**
action still requires a supplied SKU. Qatar hides the generic wrapper-item
merchant label and absent channel/expiry, and displays `detailDescription` (or
`description`) and a valid `image` when supplied.

For the four-field code-based JSON creative, use the AJO Personalization Editor's
**Decision policy** insertion and its `_demoemea` attribute picker to map
`text` to the offer's `content.textContent.bannerTitle`, `title` to
`content.textContent.bannerCTA`, `url` to `content.navigation.webUrl`, `image`
to a reviewed image's `content.mediaAssets.thumbnail.sourceURL` (or another
image asset's `sourceURL`), and optional `detailDescription` to
`content.textContent.fullDescription`. Optional `detailTitle` can use
`content.textContent.fullTitle`. Insert the editor-generated expressions inside
the decision policy's loop; do not copy literal field paths as expressions.
Select a real approved image rather than a placeholder, and verify the resulting
SDK JSON after publishing. The catalog having these fields does not mean the
campaign has included them in its returned creative.

Display tracking applies only to an actual Adobe
offer on the settled primary card after the visibility check; detail clicks do
not send offer-interaction events. Challenge Content Card tracking remains
separate.
The listener is registered before app initialization and retains an early response.
Repeated identical creative preserves the existing cards and scroll position;
changed IDs, order, or presentation fields rerender. The carousel initially shows **Loading personalised
offers…**, with no mock cards. After five seconds without valid AJO offers, its
six authored development previews appear with an explicit preview label. A valid
late response replaces them and cancels the fallback. The rest of the app,
including Ready to use, does not wait for AJO.
Card clicks (or Enter/Space on a focused card) open a shared accessible
decision-driven detail dialog; Escape, its close button and backdrop close it.
Viewing sends no purchase. The separate purchase control (`+` on Lloyds/Jet2,
**Send demo purchase** on Qatar) stops propagation and sends one
`commerce.purchases` event through the same `prepareProfileEvent` and
`dispatchProfileEvent` helpers as the challenge partner purchase flow.
The item must supply a nonblank `sku`; it is copied unchanged into
`productListItems[0].SKU`, never inferred from merchant or copy.
The shared payload builder supplies UUID event/order IDs, an ISO timestamp,
`commerce.purchases.value: 1`, one product with quantity 1, priceTotal 10 and
currencyCode GBP for Featured Offers. The selected test profile's Email,
scalar loyaltyId, active SDK ECID, reviewed tenant and datastream are required.
The button stays busy with + until acceptance, then shows the existing tick and
adds the complete offer to the purchase row. Duplicate in-flight/accepted clicks
do not resend. Failures leave + available and explicitly warn that an uncertain
submission may already have been ingested; inspect profile events before retrying.
SDK acceptance is not cashback activation, profile-storage proof, challenge
completion or reward delivery. Static challenge partner offers are retained
until live profile ingestion and Loyalty task evaluation have been verified.
Context changes clear purchase-row state. Prize-draw and banking placeholders
explicitly perform no real action.
Identity/sandbox changes also clear the prior personalised carousel result and
restart its wait, so another profile does not inherit the previous result.
The page's guarded request owns profile/identity correlation. External
`ajo:featured-offers` events have no profile or sandbox token, so their
integrations must handle correlation themselves. The raw-response event remains
available to integrations but is not required for rendering.

**Refresh card & offers** uses the existing button to refresh the challenge
Content Card, then explicitly re-request Featured Offers for the same loaded
profile. Both run under the existing busy/context guard. Explicit refresh bypasses
only the automatic Featured Offers same-profile request reservation; profile/SDK
ready notifications and the console function remain deduplicated. The current
carousel stays visible while waiting; valid JSON offers are rendered directly
from Adobe's response and the raw response remains available to Data Collection.
Switching profile, enrolment and
purchase state are not reset. An unchanged ordered-ID response retains the
existing cards; a changed result replaces them. Refresh does not force audience
qualification, and an error is shown without automatically retrying either request.

On the Qatar page, the shared **Decisioning** profile panel is available from the
right-side Decisioning icon when **Decisioning → Enable** is checked in
configuration. Look up the person in the top bar, open the panel, adjust attributes
such as **Loyalty tier**, and click **Apply** to submit through the existing
profile-update helper using the selected identity and sandbox. Apply does not
automatically evaluate offers. **Run content decision** in the panel uses the
same guarded, explicit card-and-offers refresh described above, so it requests
Featured Offers again for the loaded person. A successful update is not proof
that AEP/Edge has propagated the new attributes or changed eligibility; allow for
propagation and explicitly run again if the previous offer is still returned.
This restores only Qatar's panel visibility; the other Loyalty pages retain
their existing presentation.

An explicit Content Card refresh with an empty proposition array removes the
previous card instead of leaving obsolete content visible. A newer ruleset
subscription update delivered during the request takes precedence over an
older direct response. Unchanged cards and successful empty responses finish
with an explicit status; empty responses are recorded in proposition evidence.
SDK preparation, identity, subscription, decision request and display collection
have separate status messages. The existing 120-second request deadline releases
the UI even when an SDK/shared-drawer promise does not settle. A late resolution
cannot continue into a new request context. This does not cancel an Adobe
operation already submitted; inspect its state before retrying, and do not
automatically retry. Repeated subscription callbacks still deduplicate display
tracking; Content Card SDK behavior is separate from the carousel CustomEvent.

Live participation controls, joined-challenge partner offers and the mobile task
rail remain below the Rewards benefits. They and the desktop rail render the
same Adobe task response. A successful Join scrolls to the live challenge area;
the lab's Refresh content card action opens Rewards at the delivered-card slot.
Both themes use the shared `--dash-*` palette, with page-scoped Loyalty accent
tokens in `home.css` and `aep-theme.css`.
There are no local task-completion buttons, invented progress, countdowns,
lock ordering or reward-unlock claims. After challenge signup the phone also shows
the authored Waitrose, TK Maxx and PureGym partner offers from the combined design;
these offers are fixed demo UI, not content supplied by AJO. Before state is
available, the desktop rail shows those authored offers as **Not verified**, with
an unknown progress count rather than fabricated task completion. The phone's Active/Completed controls
switch the same participation filter used by the top-bar API options. Task
initials derive from returned names, not invented merchant brands. Raw counters,
IDs and history remain available in collapsed **Challenge API details**.
There is no second body setup panel: **Loyalty API options** lives in the existing
top configuration gear alongside the shared SDK configuration. This is a Web SDK mobile
preview, not a native Mobile SDK integration or journey authoring interface.

1. **No Portal sign-in is required for `kirkham` or `apalmer`.** These are the
   exact server-side demo allowlist, not a browser-supplied authorization flag.
   The page sends neither a Portal token nor Adobe credentials in this mode.
   Before every member-state read or signup, the backend independently reads
   the configured Loyalty namespace and strictly resolves one AEP test profile
   by `loyaltyid`. Its scalar tenant `identification.core.loyaltyId` must match
   exactly, and every reported root test-profile marker must be boolean `true`.
   Missing, ambiguous, conflicting or non-test profiles are rejected before any
   Loyalty member operation. Configuration summaries and one-challenge metadata
   reads are available to this demo; challenge catalogue listing is not.
   Outside these two sandboxes, the existing signed-in Adobe Portal account and
   active sandbox-scoped MCP enrollment remain required. MCP access itself is
   still authenticated, sandbox-scoped and read-only; invalid MCP credentials
   never fall back to no-login demo access.
2. Select your sandbox and look up a profile. This loads the shared profile drawer
   independently of the Loyalty API or SDK. A profile loaded through the drawer
   also hydrates the Loyalty page's table model and enables its actions, without
   requiring a second lookup or repeating the drawer request. Same-value identity
   and sandbox notifications do not clear a valid loaded profile.
   If a previous operation is still ending, the current drawer's successful load
   is queued and rechecked against the selected identity before table hydration.
   No region entry is required: reads use the backend's documented Adobe default
   **va7**. If your sandbox uses another confirmed region, expand **Loyalty API
   options** in the top configuration gear and set **State region override**.
   The override is remembered per sandbox in this browser's localStorage
   (`aep-loyalty-state-region-v1:<sandbox>`) and restored after reload or when
   that sandbox is selected again. Regions are never probed automatically. An unavailable Function is reported as
   a deployment error, not disguised as missing browser configuration.
   **Get task status** reads the configured Loyalty namespace before resolving the member
   identifier. Matching namespaces use the selected identifier; ECID can use the
   loaded profile's ECID; `loyaltyId` uses its loaded scalar Loyalty ID.
   For another namespace, explicitly enter that profile's
   member identifier. Profile data and Loyalty state are separate reads.
   After a successful read, an empty **Member identifier** field is filled with the
   resolved State member. The filled value is then used as the member override
   until you clear it (the next read resolves it again) or type a different
   value. Filling it does not discard in-flight reads. An identity, sandbox or
   visitor change clears it.
   Opening the profile drawer while a lookup is pending shares the same drawer
   request for the identifier, namespace, sandbox and visitor context. It does
   not supersede the page's lookup or leave model signals unavailable after the
   basic name/contact fields arrive. Identity/sandbox changes still discard
   older requests. Genuine drawer API failures retain their underlying message;
   they are not retried automatically or treated as a successful profile load.
   A newly created profile can exist before any experience events are indexed.
   The shared `profileEventsProxy` treats only Adobe's explicit entity-absence
   response (`UPLIB-201001-404`, HTTP 404, `Entity not found.`) as no indexed
   events, after the remaining event lookup. This is not a failed profile lookup
   or proof that an event was never sent. Authentication, other API failures and
   missing later pages remain errors. This correction requires a Functions
   release of `profileEventsProxy`; changing Hosting or `aepProxy` alone is not
   sufficient.
3. Resolving a profile with a scalar Loyalty ID automatically performs the existing
   read-only state lookup. It waits for profile resolution to finish, displays
   joined progress for records reporting `optedIn:true` and separate available
   cards for `optedIn:false`; lookup never submits signup.
   Repeated notifications for the same resolved profile are deduplicated; a fresh
   lookup reads again. Context changes discard queued reads and stale responses.
   The automatic read resolves the loaded profile in the configured namespace,
   ignoring the manual debugging member override.
   **Get task status** remains available for debugging with the existing filters
   and unjoined records shown separately in **Available challenges**.
   SDK injection, Decisioning enablement and the event
   tenant are not prerequisites for either read. Optionally enable the 30-second
   state refresh in the top-bar API options after a successful read. Only
   Adobe's returned `taskState` marks a task complete. Numeric progress requires
   both a reported goal/type and the corresponding numeric accumulator.
   Zero, false, missing counters and previous-cycle completions remain distinct.
   Adobe advances completed tasks and challenges from `complete` to `sent`
   after completion processing. Both states (and `completed`) count as complete
   in the desktop and phone displays; `sent` is not an unfinished purchase.
   Raw states remain in API details. An incomplete or unknown current task state
   is never completed merely because `taskCompletions` contains history.
   A completed challenge is labelled explicitly, but neither this label nor
   `sent` proves that points were credited to the profile's balance.
   Automatic reads pause when hidden, after an error or after configuration changes;
   a successful manual task read resumes them. Polling is off by default and profile
   lookup performs a one-off read without enabling the polling option. No task-completion events are
   synthesized.

   All state reads are parsed by `normaliseChallengeResponse` and classified by
   `classifyChallenges` in the shared Loyalty model. The same rendering boundary
   applies to automatic lookup, manual status, polling, participation tabs,
   post-signup and Content Card state refreshes. Boolean strings are normalized
   once; unknown participation is shown only as an API-details warning, never
   assumed joined or available. Invalid challenge IDs, duplicate IDs and malformed
   lists/tasks produce explicit errors rather than silently losing records.
   Missing tasks are safely represented as unreported, without inventing goals.

   **Available challenges** renders one ID-keyed card per unjoined record in the
   current response/filter, on both the inspector and mobile Rewards views. It
   shows supplied names, descriptions, dates, state, reward denomination/value
   and task counts when reported. `getChallengeSummary` uses Adobe-authored task
   descriptions, recognized target variables or task names; it never reads
   accumulators to invent available-challenge progress or infers GBP.
   Every card includes expandable challenge/task API details.

   `joinAvailableChallenge` passes the selected ID and the loaded scalar Loyalty
   member to the existing `submitSignup` API action. It requires an AEP test
   profile and reuses existing duplicate/uncertain-outcome receipts. The available
   card stays available after signup acceptance until a fresh `readTasks` response
   reports `optedIn:true`; only then does the shared renderer move it into progress.
   Definite rejections restore Join and show the error on the card. An accepted or
   uncertain outcome instead offers **Check challenge status**, a read-only check
   rather than a duplicate POST. Content Card tracking and Journey events remain
   independent. Its post-signup state refresh now reads the member list, so other
   returned challenges are not lost by restricting the request to the selected ID.

   No raw Spend accumulator display is implemented. Joined tasks retain the
   existing task-state/count rendering and progress helper; missing current
   accumulators are not zero. There are no locally simulated Loyalty counters.
4. To personalize, select your Tags environment/event
   destination in the shared configuration bar and inject Tags. Enter the reviewed event schema's tenant
   namespace and the exact AJO **content-card surface URI** in the top-bar Loyalty
   API options when an override is needed. By default, both the request and
   subscription use the shared Decisioning lab channel:
   `web://<hosting-host>/profile-viewer/content-decision-live-edge.html#ContentCardContainerLoyalty`.
   No manual surface configuration is needed for this channel. The returned card
   renders inside the Lloyds phone's `#ContentCardContainerLoyalty`, independently
   of the shared channel page URL. The existing
   `#ContentCardContainer` remains its compatibility wrapper; it is not the
   default requested surface. A previously configured `#ContentCardLoyalty` or
   `#ContentCardContainer` surface remains usable by explicitly entering that URI.
   No **Decisioning** toggle or card enablement is required. After a profile is
   loaded and Web SDK is available, the page subscribes with
   `subscribeRulesetItems` to the content-card schema for this exact surface
   **before** sending a personalization request. Journey ruleset propositions
   arrive through that callback, not the `sendEvent` response. Later SDK events
   can evaluate the subscribed rulesets again. **Refresh content card** is an
   optional explicit refresh, not an enablement step. No background polling or
   automatic event retry is added.
   **Your challenges** renders every matching renderable JSON Content Card.
   One card fills the available width without controls or empty trailing space.
   Multiple cards use a compact horizontal strip: one primary card plus a peek
   of the next, native touch/trackpad scrolling, scroll snapping, mouse dragging,
   compact circular arrows and pagination indicators. A focused viewport supports
   ArrowLeft/ArrowRight/Home/End; navigation stops at either end. The indicator
   reports **Chosen for you · N of count**. Width, spacing, corners and image
   proportions follow Featured Offers, without copying its merchant-logo spacing.
   These are independent DOM, styling and interaction handlers: this AJO Content
   Card carousel is not the Featured Offers Decisioning carousel.
   Cards are ordered by descending effective rank (`data.meta.rank`, then
   `scopeDetails.rank`), preserving response order for ties and placing unranked
   cards last. This retains the old selector's highest-ranked first card.
   A hero proposition is never treated as a card. JSON title/body, image, action buttons and dismissal follow
   the supplied Luma content-card contract. Direct decision-response JSON cards
   remain supported. Native AJO string `title`/`body`, `imageUrl`, `actionUrl`
   and `meta.buttonLabel` are also supported. The request enables SDK ruleset
   evaluation and retains the SDK's default schema support, rather than limiting
   it to the old decision-only schema list. See Adobe's
   [Web SDK content-card configuration](https://experienceleague.adobe.com/en/docs/journey-optimizer/using/channels/content-card/configure/content-card-configuration-sdk)
   and [`subscribeRulesetItems`](https://experienceleague.adobe.com/en/docs/experience-platform/collection/js/commands/subscriberulesetitems).

   Temporary read-only Content Card diagnostics capture the complete callback
   `propositions` before ranking/presentation. Open **Last successful response /
   proposition evidence → Content Card pre-selection diagnostics** beneath the
   demo, or run `window.LloydsLoyaltyContentCardDebug.getEvaluated()` in DevTools.
   Its `propositions` preserves the full response array. `inventory` lists every
   matching-surface item/consequence, including rejected/default entries, with
   title/body, CTA, challenge metadata, rank, priority and original attribution
   fields. `totalContentCardCandidates` counts candidates accepted by the existing
   selector; `selectedCandidate` reports the highest-ranked first candidate for
   backwards-compatible evidence. `totalPropositions`
   counts the full input array; `surfacePropositions` counts exact surface matches.

   `window.LloydsLoyaltyContentCardDebug.getLatest()` also exposes direct-response
   fallback snapshots, explicitly labelled `evaluated:false`. Do not interpret
   unevaluated direct rules as proof of eligible Journey cards. Snapshots include
   the captured profile identifier/time and clear on context reset. They stay in
   page memory only, preserve opaque event tokens without decoding them and send
   no additional SDK requests or tracking events. Treat exported evidence as
   profile-specific data; do not publish tokens or check live responses into Git.
   The main proposition evidence shows the currently visible card and its position.
5. Explicit card display/click events retain the original proposition ID, scope,
   scope details, selected item and selection metadata, SDK identity and
   datastream override. Native journey cards use the SDK-provided `collectEvent`
   for display, interaction and dismissal. Duplicate callbacks do not repeatedly
   collect display events. Only the settled primary card collects a display:
   a partially visible next-card peek does not. Revisiting an unchanged card does
   not collect again. Each display,
   click and dismissal uses only that card's original item, retaining its
   proposition scope details and opaque tokens, never all sibling items.
   A dismissed card leaves the carousel without changing member challenge state.
   Navigation never switches the joined challenge or resets purchase receipts.
   Joining still uses the clicked card's `meta.challengeId` and existing signup API.
   Callbacks for a previous profile/sandbox are
   ignored. Failures are not retried automatically. Missing card
   content does not establish that the member has no challenges. The authored
   hero remains on the page; `manageMounts:false` prevents the manual runtime
   from replacing or relocating the authored mounts.

   **Renderer ownership:** this page's evaluated website renderer is authoritative.
   The supplied Adobe Tags action selects `.ContentCardContainerLoyalty` for the
   Loyalty surface and `.ContentCardContainer` for generic card surfaces, then
   replaces `innerHTML`. Neither class exists on this page: the retained
   `#ContentCardContainer` wrapper uses `loyalty-card-wrapper`, and
   `#ContentCardContainerLoyalty` uses `ContentCardLoyalty` with
   `data-content-card-renderer="website"`. Thus that Tags action finds no target,
   including for generic propositions, and cannot overwrite the carousel or set
   its height to 500px. Surface URIs and IDs are unchanged; the shared Tags action
   is not edited or republished, preserving other pages' rendering. Do not add
   either Tags-target class to this page or retarget that action to these IDs.
6. To express interest for the separately configured **Interested in Rewards**
   edge audience, load an AEP test
   profile, inject Tags/Web SDK, and select the reviewed event datastream and event
   tenant namespace in the top configuration bar. Kirkham automatically uses
   **`_demoemea`**, matching the reviewed TUI / Center Parcs configuration, so
   no extra tenant entry is required there. Other sandboxes still require their
   own reviewed namespace; switching away from Kirkham clears its default and
   switching back restores it. An explicit tenant override remains available.
   Select **Show interest in Rewards** to send **`rewards.interest`** with a
   current ISO timestamp. No orchestration event ID is added. The status shows SDK preparation, dispatch
   and acceptance while the profile timeline refreshes. Acceptance does not
   confirm audience membership; AEP must evaluate the event separately.
   This copies the TUI / Center Parcs Web SDK event contract: active browser ECID
   plus the selected profile identity, tenant `identification.core.ecid` and
   profile email, page/view details, and the configured datastream override.
   The page reads the scalar tenant `identification.core.loyaltyId` from the
   loaded profile-table rows (`_demoemea.identification.core.loyaltyId` in the
   supplied Operational Profile schema) into `profileLoyaltyId`. The same value
   appears as **Loyalty ID** in the shared profile drawer's **Loyalty** tab.
   The existing tenant-relative drawer field matching supports other sandbox
   tenant prefixes. The separate standard `loyalty.loyaltyID` array is not used
   to guess this scalar identification field.
   When `profileLoyaltyId` is present, the event also includes
   `identityMap.loyaltyId` (authenticated, non-primary) and tenant
   `identification.core.loyaltyId`. Missing values are omitted, not invented.
   This is resolved in the page from existing API rows, without a new Function
   deployment. Clearing/changing the loaded profile also clears the drawer ID.
   Selecting a different ECID from the active SDK visitor blocks the send.
   The action requires neither a Loyalty state region nor a working Loyalty
   state proxy. It does not update profile snapshots, synthesize task completion,
   request/display content or enable/activate a journey. The shared drawer's event
   timeline refreshes after SDK acceptance. Audience qualification depends on
   the separately created AEP audience and its evaluation; SDK acceptance alone
   does not verify membership. Each click sends at most one event, with no automatic
   retry. If the response is interrupted, check stored profile events before
   deliberately sending again, because ingestion may already have occurred.
7. The delivered **Join Challenge** button is an API-owned action:
   `interactId: "joinChallenge"` with an empty `actionUrl`. An empty target no
   longer hides the button. The renderer retains the selected consequence's
   `data.meta`, including **`challengeId`**; it never substitutes proposition,
   item or campaign IDs, or a hardcoded challenge ID. This works for both raw
   ruleset consequences and evaluated native content-card items. Metadata-only
   changes also update the rendered action.
   The rendered button has `data-interact-id="joinChallenge"` and
   `data-challenge-id` from `contentCardMeta.challengeId` (the selected card's
   `data.meta`). One explicit click calls the protected
   `POST /api/ajo-loyalty?sandbox=<selected sandbox>` route with `action: signup`,
   `profile_id`, `challenge_id`, `region`, `test: false` and `confirmed: true`.
   The member is always the selected AEP profile's loaded scalar Loyalty ID,
   never the Portal operator, a manual member override or a standard Loyalty ID array.
   The backend independently verifies demo sandbox scope (or Portal enrollment
   outside the demo allowlist), the Loyalty namespace,
   the exact member identity and AEP `testProfile: true` before calling
   `POST /ajo/loyalty/challenges/signup/{challengeId}` on the confirmed regional
   host (documented default va7). Adobe receives only
   `{ "profileId": "<scalar Loyalty ID>", "test": false }`.
   State API test mode is separate from the AEP test-profile safety guard;
   signup always uses `test: false`.
   HTTP 200 leaves **Challenge Joined** disabled. An Adobe **signup** HTTP 409
   leaves **Challenge Already Joined** disabled; a configuration/namespace 409
   is an error, not enrollment. Definite errors restore the original button and
   show **Unable to join challenge**, with response status/body in the console.
   A timeout, lost/unreadable response or malformed success leaves the action
   disabled as **Check challenge status**. There is no automatic POST retry.
   During the current page lifetime, receipts are scoped to sandbox, region,
   scalar member ID and challenge, including across profile lookups/card rerenders.
   A successful live active-state read for the same scope resolves an unknown
   outcome: explicit `optedIn: true` confirms enrollment; explicit
   `optedIn: false` permits a deliberate retry. Missing challenges or failed,
   foreign-member, different-region or State API test-mode reads do not unlock it.
   Reloading loses these in-memory receipts; read task state before retrying an
   interrupted signup after a reload.
   No manually constructed `loyalty.challenge.challenge_signup` event is sent.
   A separate `decisioning.propositionInteract` retains the original card
   attribution after confirmed enrollment. Tracking failure does not undo
   enrollment, enable another signup, or prevent an independent task-state read.
   The page automatically reads exact-member/exact-challenge live state after
   HTTP 200/Adobe signup 409, without completing tasks locally. A failed state
   refresh leaves enrollment confirmed and reports the refresh failure.
   **Journey entry is not verified:** the Signup API must not be assumed to
   trigger an existing event-conditioned journey. Verify that behavior separately;
   do not add a second Tags/manual signup-event listener.
8. After API-confirmed enrollment, the phone shows the fixed partner rows and their
   **View offer** buttons. A matching state response with `optedIn: true` can restore
   these rows after a fresh profile lookup without another signup. Both the
   challenge ID and the returned participation must match the delivered card,
   and the state read must use the loaded profile's scalar Loyalty ID in the
   configured `loyaltyId` namespace. A newly delivered challenge cannot reuse
   a previous challenge's signup receipt or partner actions.
   Each offer view sends one `commerce.purchases` event for the loaded profile,
   with `commerce.purchases.value: 1`, a fresh `crypto.randomUUID()` purchase ID,
   GBP order/item totals, quantity 1 and these exact products:

   | Partner | SKU | Product name | GBP |
   | --- | --- | --- | --- |
   | Waitrose | `WAITROSE-OFFER-001` | Waitrose Offer | 10.00 |
   | TK Maxx | `TKMAXX-OFFER-001` | TK Maxx Offer | 20.00 |
   | PureGym | `PUREGYM-SIGNUP-001` | PureGym Signup | 25.00 |

   Purchase events use `CdEdgeMounts.buildIdentityMap`, the active SDK ECID,
   secondary `identityMap.loyaltyId`, and tenant `identification.core` ECID,
   email and scalar Loyalty ID, with the selected datastream override.
   They disable decision rendering/default personalization and do not issue
   real merchant purchases or create gym accounts.
   The offer sheet opens only after SDK acceptance and supports close, Escape
   and keyboard focus return. Closing it sends no event. A later deliberate
   offer view is a new demo purchase with a new purchase ID; there is no
   automatic retry, especially after an interrupted response.
   Partner purchase receipts are not task-completion ticks: only Adobe state
   reads (**Get task status**, the post-signup refresh or explicitly enabled
   state polling) update confirmed progress.
   Profile/sandbox/configuration changes clear the visible partner
   receipts and open sheet; scoped API signup receipts remain in memory to prevent
   accidental resubmission. Stale asynchronous identity results cannot dispatch
   a purchase for a different context. The supplied combined design's Gymshark
   row is intentionally PureGym here, matching the reviewed campaign and events.

When state omits a usable challenge name, the page reads each displayed challenge's
exact-ID Adobe metadata, including in the all-challenges view and after signup.
Desktop and phone headings show the trimmed name; technical IDs remain in
**Challenge API details**. Metadata identity must match the requested challenge.
A failed name read shows **Challenge name unavailable** and an explicit details
warning without hiding Adobe-reported task progress or inventing a name.
The optional challenge ID filters state and reads that exact metadata definition
for challenge/task names, joined by IDs. **Completed** uses Adobe's
separate completed-participation endpoint; it cannot be combined with State API
test mode. Returned pagination is identified explicitly, not presented as full
history. Changing sandbox clears the profile and challenge, and restores only
that sandbox's own remembered region and tenant, so the previous sandbox's
configuration is not silently reused.

Release Hosting through the normal PR/Validate/merge workflow for the API Join
handler and partner offer changes. **Get task status and Join Challenge require the updated
existing `aepProxy` Function and `/api/ajo-loyalty` Hosting rewrite**. No-login
access for `kirkham`/`apalmer` also requires the updated Function; Hosting alone
cannot remove the former backend Portal check. Other sandboxes still require
Portal authentication. An optional region override
is needed only when the documented va7 default is unsuitable. Rendering a card does not
enable that backend. The earlier MCP release alone does not enable Firebase
browser access or the separate test-member signup route.
The Functions release requires an authorized release owner; an IAM-blocked
release must not be bypassed or mistaken for a Hosting fix. Local browser checks use
synthetic fixtures and do not prove live Adobe access or reward delivery:
`npm run test:lloyds-loyalty`.
If Hosting returns an HTML 404 for this endpoint, the task-status button reports
that `aepProxy` and the Hosting route need updating by an authorized release owner. SDK
injection cannot substitute for that backend release; profile lookup remains
available independently.

### MCP reads

The source registers these tools in General (`/mcp`) and the existing Decisioning
connection (`/mcp/decisioning`, Coworker `lab-dps`). No browser-held Adobe token or
new credential is needed.

| Tool | Adobe GET |
|------|-----------|
| `lab_ajo_loyalty_config` | `/ajo/loyalty/metadata/config` (safe identity/event summary only) |
| `lab_ajo_loyalty_challenge_list` | `/ajo/loyalty/metadata/challenges?limit=25` (1-100; optional `start` cursor) |
| `lab_ajo_loyalty_challenge_get` | `/ajo/loyalty/metadata/challenges/{challenge_id}` |
| `lab_ajo_loyalty_profile_state` | `/ajo/loyalty/challenges/state?pid={profile_id}&v=2` (optional `challenge_id` as `cid`, and explicit `test`) |
| `lab_ajo_loyalty_profile_challenges` | `/ajo/loyalty/challenges/{profile_id}?state=active` (or `complete`) |

1. Call `lab_mcp_access_info` and choose an authorized sandbox.
2. Read `lab_ajo_loyalty_config` to confirm `data.namespace`. Do not assume it
   matches the coffee lab's `loyaltyId`, Email, ECID or an internal UPS ID. Provider
   and sink definitions are omitted because they can contain authentication.
3. List a bounded challenge page; follow Adobe's returned cursor explicitly.
   Read the exact challenge ID for tasks, dates, reward definitions and completion
   rules. Metadata publication alone is not member eligibility or participation.
   The observed Postman response uses `data.children`, `data._page` and
   `data._links`, with each challenge's ID in `_id`. The adapter also accepts the
   published OpenAPI's `data.challengeList` format (`get_id` on metadata).
   Both formats are preserved, not renamed or flattened.
4. Confirm the existing test member's identifier in that namespace and the
   sandbox's Adobe region. State reads default to `va7`, as the published State
   API production server does. Set `region` to a confirmed regional suffix (for
   example `nld2`) or `global` for `platform.adobe.io`; do not probe regions to guess.
   Metadata always uses `platform.adobe.io`.
5. Read member state; optionally filter to the exact challenge. Use
   `state:"complete"` on `lab_ajo_loyalty_profile_challenges` for completed
   participation. Tasks, zero counters, missing values, completion history and
   returned pagination are preserved rather than synthesized. Member-state reads
   still require `data.challengeList`; a metadata `children` response cannot
   establish progress. Missing or invalid collections are errors, not "no challenges".

The dedicated Loyalty handler inside `aepProxy` independently checks a user-generated MCP key or
validated Adobe IMS enrollment, the exact sandbox and configured Adobe org.
Shared operational keys and caller-supplied platform URLs, paths, methods or
authorization overrides are not accepted. Adobe calls use the existing
`adobeAuth.js` token cache and `aepHeaders()`. All API operations are GET-only,
make one attempt, reject redirects, time out after 60 seconds and cap response
bodies at 2 MiB. Adobe status and structured error bodies are returned to the
authorized caller, not written to tool audits. Configuration errors retain only
allowlisted scalar diagnostics, not embedded settings. Stop on 401/403; entitlement and
Loyalty permissions are separate from a successful Decisioning call.

There are no signup, withdrawal, event-send, reward-fulfillment, challenge-write or
balance-update tools. Challenge completion does not prove provider fulfillment or
a credited points balance. This is inspection support for later demo work, not a
new customer-facing or unrestricted proxy.

**Release boundary:** offline contract tests do not call Adobe. Live verification
requires the normal feature branch / PR / Validate / merge / exact-main release
of the named Function and MCP service, preserving all runtime secret bindings.
Refresh the existing MCP connection and start a new chat after release. The
optional Hosting rewrite `/api/ajo-loyalty` needs its normal Hosting release; MCP
uses the named Function directly. Do not describe a locally registered tool or
mock response as a successful live Loyalty test.

API contracts: [metadata](https://developer.adobe.com/journey-optimizer-apis/references/loyalty-challenges)
and [member state](https://developer.adobe.com/journey-optimizer-apis/references/loyalty-challenges-state).

### Authentication and deployment configuration

The two authentication hops have different purposes:

1. **Client to lab:** the existing `lab-decisioning` connection supplies its
   sandbox-scoped MCP key, or Coworker forwards its Adobe IMS session. The
   backend independently verifies the Portal principal and exact sandbox.
   Browser demo calls in `kirkham`/`apalmer` instead use the explicit no-login
   test-profile boundary described above; they do not borrow a Portal/MCP
   identity. Other browser sandboxes retain UID-bound Portal enrollment.
2. **Lab to Adobe:** the Loyalty handler uses the existing `createAdobeAuth()` to obtain/cache a
   server-to-server IMS token. `aepHeaders()` supplies `Authorization`,
   `x-api-key` and `x-gw-ims-org-id`; the route sets the principal's
   `x-sandbox-name`. Caller credentials are never reused as Adobe API overrides.

The handler runs inside the existing `aepProxy`: region `us-central1`, 120-second Function
timeout, and the existing Secret Manager bindings `ADOBE_CLIENT_ID`,
`ADOBE_CLIENT_SECRET`, `ADOBE_IMS_ORG` and `ADOBE_SCOPES`. The Adobe read itself
has a 60-second timeout. There is no new Postman environment, MCP connection,
credential file or token-pasting step. A credential that works for Decisioning
is not proof of Loyalty entitlement; stop and review the existing Adobe
integration/product permissions if the Loyalty read returns 401/403. Do not
silently add scopes or change secret values.

The metadata host is `platform.adobe.io`. The state region, configured identity
namespace and existing member ID must be confirmed before a member read.
Neither sandbox `kirkham` nor a challenge ID determines the state region.
The exported Postman `x-schema-id` belongs to schema-oriented APIs and is not
required by the published Loyalty contracts; this adapter does not forward it.

For a release owner, the rollout is:

1. Commit/push the focused feature branch, open a PR, and complete required
   Validate checks and review. Do not deploy the worktree.
2. After merge and release approval, deploy only `functions:aepProxy` through the
   existing Firebase workflow from clean `main` at freshly fetched `origin/main`.
   Preserve the four Adobe secret bindings and verify the Function's region,
   then release Hosting so `/api/ajo-loyalty` targets `aepProxy`.
   No separate Loyalty Function or IAM grant is introduced. Existing IAM and
   deployment gates still apply; updating an existing Function is not a guarantee
   that all deployment permissions are available.
3. Release the MCP image for that exact merged SHA with the existing guarded
   `tools/aep-lab-profile-mcp/scripts/release-main.sh`, retaining the running
   service's configuration. The release script's account/project guard is
   intentional: use the authorized release owner, never change the guard to
   accommodate a different account.
4. Verify revision/build identity, refresh the existing connection and start a
   new chat. Confirm all five Loyalty tools appear. MCP calls the direct
   Function URL `/aepProxy/api/ajo-loyalty`; browser calls retain
   `/api/ajo-loyalty`. Both enter the same protected handler before generic
   proxy processing. Hosting is not needed for MCP's direct Function call.
5. Run configuration, one metadata page and one exact member-state read.
   Confirm Adobe status and actual returned task fields, not just tool discovery.

### Retrieving a member's task status

After release, the read-only sequence on the existing connection is:

```text
lab_ajo_loyalty_config(sandbox="kirkham")
lab_ajo_loyalty_challenge_list(sandbox="kirkham", limit=25)
lab_ajo_loyalty_challenge_get(sandbox="kirkham", challenge_id="<metadata _id or get_id>")
lab_ajo_loyalty_profile_state(
  sandbox="kirkham",
  profile_id="<existing ID in the confirmed namespace>",
  challenge_id="<same challenge ID>",
  region="<confirmed Adobe region>"
)
```

The last tool performs a bodyless
`GET /ajo/loyalty/challenges/state?pid=<member>&cid=<challenge>&v=2`.
Without `cid`, Adobe documents the response as active challenges, not the
member's complete history. Use `lab_ajo_loyalty_profile_challenges` with
`state:"complete"` when completed participation is needed. The optional State
API `test` flag is separate from the AEP profile's `testProfile` attribute; do
not infer it from that attribute or silently switch modes.

| State response field | Interpretation |
|----------------------|----------------|
| `challengeList[].challenge_id` | Join to the selected metadata `_id` / `get_id`. |
| `challengeList[].optedIn` | Member opt-in as returned by Adobe; preserve `false` and distinguish missing. |
| `challengeList[].tasks[].taskId` | Join to the metadata task by ID, not array order or display name. |
| `tasks[].taskState` | Adobe's task status, not the metadata's draft/published state. |
| `tasks[].variables` | Goal, accumulation type and filters; retain actual values rather than guessing units. |
| `tasks[].accumulators` | Returned `qty`, `spend`, `days` and item details; zero is meaningful. Select the measure only after checking the task definition. |
| `tasks[].taskCompletions` | Completion history for that task; repeating tasks may reset their current counters. |
| `challengeList[].challengeCompletions`, `completionDate` | Challenge completion evidence, not proof of reward delivery or points credited. |

For example, "buy three items" can be **one task** with a goal of three:
`tasksToComplete:1` is not a purchase counter. Report the task's actual goal,
accumulator and returned state. Do not fabricate "0 of 3" when the accumulator
is missing, mark a member eligible from publication alone, or treat an empty
active page as proof they never completed a challenge.

The Spend task's raw definition/state can instead report
`taskClass:"spend"`, `taskType:"purchase"`, `variables.spendMin` (the target)
and `variables.singleTrans`. The challenge metadata can also report a top-level
`singleTrans`; the purchase control applies the limit when either the task or
the challenge sets it to `true`, so a smaller demo purchase is hidden when it
could not reach the goal in one transaction. A task-level `false` does not
override a challenge-level `true`. The challenge's API details show the value.
The left-hand Spend display now reads this native
goal and an actual numeric `accumulators.spend`; it also accepts the existing
normalized Spend goal/type. A purchase activity alone is not Spend, and an
explicit non-Spend class takes precedence over a misleading monetary variable.
Missing accumulators are not zero. Definition counters and completion history
never substitute for the returned member accumulator. Lloyds and Jet2 use GBP;
the Qatar demo uses QAR. An explicitly reported challenge currency takes
precedence, and a mismatch with the page's purchase currency hides the control.
When Adobe does not report a currency, the page currency is only a demo
assumption: currency handling and qualification must be verified in the sandbox.

### Real Spend purchase demo

The Qatar page normally uses QAR 10 in the order and product. For a
single-transaction Spend target above 10 and no greater than 50, it instead
offers one QAR 50 purchase. QAR display or Web SDK acceptance does not establish
how Loyalty processes the currency or whether a purchase qualifies.

The Qatar page defaults to the shared `content-decision-live-edge.html` Loyalty
Content Card surface. Its presenter guide reports the currently resolved profile,
returned card and member state, and SDK purchase acceptance separately; it does
not verify journey entry, reward issuance, currency qualification or a balance.
Changing profile or configuration clears context-specific evidence. The surface
can still be overridden in Loyalty API options for the current context.

An active, opted-in Spend task for the **resolved Loyalty member** can show
**Simulate qualifying purchase** beneath its left-hand task row. It is not
mounted in the phone or customer website. It requires a positive reported goal
and a usable SKU. Single-transaction targets above the page's available purchase
amount remain hidden; this is GBP 10 for Lloyds and Jet2 and QAR 50 for Qatar.
The included/excluded SKU lists select an eligible product where reported.
An unrestricted task uses `LOYALTY-SPEND-DEMO-10`, not a partner-offer SKU.
Adobe still decides actual qualification; other eligibility conditions and
processing latency can prevent an accepted event from advancing the task.

Each deliberate click calls existing `prepareProfileEvent`, `purchasePayload`
and `dispatchProfileEvent`, not Featured Offers activation or its receipt/modal
handler. The order and single product both contain `priceTotal:10`,
`currencyCode:"GBP"`, and quantity/purchase count 1 for the GBP demo. Qatar uses
the selected QAR 10 or QAR 50 amount in both prices. Separate UUID event and
purchase IDs make repeated clicks independent transactions. Existing test-profile,
active ECID, selected identity, resolved Email/Loyalty ID, tenant and datastream
checks remain authoritative. No event is retried automatically.

Acceptance re-enables the button and shows **£10 purchase sent**; it does not
increment a local counter or prove qualification. A read-only state refresh starts
after approximately two seconds, then retries at five-second intervals, with at
most six reads and a 32-second scheduling deadline. Busy unrelated requests can
reduce the number of attempts. The existing `readTasks(..., true)` ignores a
manual debugging member override. Polling stops on a changed reported Spend,
Adobe task/challenge completion, a missing/non-opted-in task, a non-transient error, context
invalidation, another deliberate purchase, navigation away or the bound.
Transient read failures (network transport, HTTP 408/429/500/502/503/504,
or unreadable JSON on a successful response) consume the same six-attempt
budget and can recover automatically. Only the Loyalty read is retried;
the accepted purchase is never resent. HTTP status and errors persist in
`poll.errors`. A JSON-labelled gateway response containing plain text such as
`upstream request timeout` is reported with its HTTP status rather than leaking
an unexplained JSON parse error and ending the first read. The UI warns that
previous progress may be stale while retrying. Exhaustion retains the real prior
progress, shows the last read error, and recommends **Get task status** without
resending the purchase. Authorization/configuration failures and valid JSON with
a malformed Loyalty state contract are not automatically retried. A failed read
is never converted into an empty/complete state.
If the initial accumulator was missing, first reporting zero does not stop
latency polling; zero is displayed honestly while waiting for positive Spend.
Manual **Get task status** remains available afterward.

Only an actual returned Spend accumulator renders money, remaining amount and
percentage of the goal. Reaching the goal does not locally complete a task,
complete its challenge or award points. Those states still come from Adobe.
The initial member accumulator and the precise live monetary mapping are not
proven by published metadata or SDK acceptance; inspect the first real readback.

For the first click, open:

- **Browser console:** filter `[Loyalty Spend demo]`. Inspect the exact purchase
  payload, accepted SDK result and each returned challenge/task. A send error is
  logged without automatic resubmission.
- **Last successful response / proposition evidence → Spend purchase and
  Loyalty state evidence:** the request, UUID purchase ID, full `sdkResponse`,
  `sdkAccepted`, bounded `poll.responses`, `poll.errors` and stop reason persist separately from
  the general evidence panel. Console command:
  `window.LloydsLoyaltySpendDebug.getLatest()`. `qualification:"Not confirmed"`
  deliberately is not inferred from acceptance or a concurrent state change.
- **Challenge API details:** inspect task ID/type/class, `variables.spendMin`,
  the unmodified returned `accumulators` and task/challenge states. Spend tasks
  additionally expose full `returnedTask` and matching `definitionTask` JSON.
  If Adobe returns an unfamiliar accumulator shape, inspect it rather than
  manufacturing a Spend value. No accumulator means **Progress not yet reported**.

Multiple entries in `challengeList` can include `optedIn:false` records, not just
joined challenges. Join metadata `_id` to state `challenge_id`, and match tasks
by `taskId`, never list position.

The saved metadata response can validate parsing locally, but does not contain
a member's task status. Live namespace, region, member read and Loyalty
entitlement remain separate acceptance checks.

## What AJO expects from a reward provider

AJO Loyalty Challenges use a **standard challenge pattern** (not BYOD):

| Responsibility | Who handles it |
|----------------|----------------|
| Task progress (e.g. buy 3 coffees) | **AEP experience events + AJO** — event definitions map incoming XDM to task counters |
| Reward fulfillment when goal met | **Your reward provider URL** — AJO POSTs a fulfillment payload; you accept and act |
| Audience eligibility | **AEP segment** on the challenge |
| Member identity | **Loyalty admin namespace** aligned with profile `loyaltyId` |

**You are a reward gateway / fulfillment endpoint**, not a passive log collector. When a member earns a reward, AJO calls your registered URL with a fulfillment payload. A production provider would credit points in a loyalty system, issue coupon codes, update member balances, or call downstream APIs. The lab provider accepts the payload, returns `{ "status": "accepted", "transactionId": "<uuid>" }`, and logs to an in-memory ledger. Syncing fulfillment to AEP profile `loyalty.points` is noted as a future enhancement.

Progress tracking happens entirely in **AJO + AEP events** — the reward provider is invoked only at fulfillment time.

## Lab reward provider (Cloud Run)

Source: [`tools/loyalty-reward-provider/`](../tools/loyalty-reward-provider/)

Single service **`loyalty-reward-provider`** with **path-based sandboxes**:

| Endpoint | Method | Auth | Response |
|----------|--------|------|----------|
| `/health` | GET | None | Service health |
| `/{sandbox}/health` | GET | None | Sandbox ledger stats |
| `/{sandbox}/v1/fulfill` | POST | `X-API-Key` | `{ "status": "accepted", "transactionId", "sandbox" }` |
| `/{sandbox}/v1/ledger` | GET | `X-API-Key` | In-memory ledger for that sandbox |
| `/oauth/token` | POST | Optional | OAuth token generator stub |

Example fulfillment URL for **apalmer**:

```
https://loyalty-reward-provider-<hash>-uc.a.run.app/apalmer/v1/fulfill
```

Register in AJO as **`apalmer loyalty provider`** (not “fake loyalty”).

Deploy:

```bash
export LOYALTY_PROVIDER_API_KEY="$(openssl rand -hex 32)"
npm run loyalty-provider:deploy
```

Local smoke tests:

```bash
npm run loyalty-provider:test
```

Legacy aliases `npm run fake-loyalty:*` still work.

See [`tools/loyalty-reward-provider/README.md`](../tools/loyalty-reward-provider/README.md) for curl examples.

## Required HTTP headers (Platform / AJO loyalty metadata)

| Header | Value |
|--------|--------|
| `Authorization` | `Bearer <IMS access_token>` |
| `x-api-key` | OAuth client id |
| `x-gw-ims-org-id` | IMS org id |
| `x-sandbox-name` | Technical sandbox (e.g. `apalmer`) |

OpenAPI: [loyalty-challenges.yaml](https://github.com/AdobeDocs/journey-optimizer-apis/blob/main/static/loyalty-challenges.yaml)

## Reset lab config (idempotent)

Clears prior lab challenges, event definitions, and reward providers in a sandbox:

```bash
npm run ajo:loyalty-reset -- --sandbox apalmer
```

Implementation: [`scripts/ajo-loyalty-reset.mjs`](../scripts/ajo-loyalty-reset.mjs)

Deletes (when present):

- Challenges: `AEP Lab Standard Challenge`, `Buy 3 Coffees — Lab Challenge`
- Events: `AEP Lab Purchase Event`, `AEP Lab Coffee Purchase Event`
- Providers: guid `15b4d932-9d69-4c3a-b6bd-f8daa5656fdd`, names `AEP Lab Fake Loyalty`, `apalmer loyalty provider`

Global config (identity namespace) is retained.

## End-to-end setup — coffee challenge (script)

Idempotent orchestration: config namespace, sandbox provider URL, coffee event definition, audience, **buy 3 coffees** task, challenge publish:

```bash
npm run ajo:loyalty-reset -- --sandbox apalmer   # optional clean slate
npm run ajo:loyalty-setup -- --sandbox apalmer
```

Use `--dry-run` to print planned steps. Journey auto-create may return **403003** — finish **Generate journey → Publish** in Loyalty admin if API key lacks journey authoring.

Implementation: [`scripts/ajo-loyalty-setup.mjs`](../scripts/ajo-loyalty-setup.mjs)

### Coffee use case (apalmer)

| Item | Value |
|------|--------|
| Challenge | **Buy 3 Coffees — Lab Challenge** |
| Task | `aep-lab-coffee-purchase-task` — purchase qty goal **3** |
| Event | `loyalty.coffee.purchase` (`AEP Lab Coffee Purchase Event`) |
| Reward | 100 points via registered provider |
| Provider name | `apalmer loyalty provider` |
| Fulfillment URL | `https://loyalty-reward-provider-<hash>-uc.a.run.app/apalmer/v1/fulfill` |

After setup, update IDs in [`web/profile-viewer/loyalty-reward-provider-config.js`](../web/profile-viewer/loyalty-reward-provider-config.js) under `sandboxProfiles.apalmer`.

### Coffee use case (kirkham — Alan Kirkham)

Same challenge pattern as apalmer; audience is **Loyalty Members** (no hotel segment in kirkham yet):

```bash
npm run ajo:loyalty-reset -- --sandbox kirkham   # optional clean slate
npm run ajo:loyalty-setup -- --sandbox kirkham --skip-journey
```

| Item | Value |
|------|--------|
| Challenge | **Buy 3 Coffees — Lab Challenge** |
| Task | `aep-lab-coffee-purchase-task` — purchase qty goal **3** |
| Event | `loyalty.coffee.purchase` (`AEP Lab Coffee Purchase Event`) |
| Reward | 100 points via registered provider |
| Provider name | `kirkham loyalty provider` |
| Fulfillment URL | `https://loyalty-reward-provider-a5xduykcsq-uc.a.run.app/kirkham/v1/fulfill` |
| Audience | **Loyalty Members** |

After setup, update IDs in [`web/profile-viewer/loyalty-reward-provider-config.js`](../web/profile-viewer/loyalty-reward-provider-config.js) under `sandboxProfiles.kirkham`.

## Register reward provider (script)

```bash
export LOYALTY_PROVIDER_API_KEY='same-secret-as-cloud-run'
npm run ajo:loyalty-register-provider -- \
  --url https://<cloud-run-host>/apalmer/v1/fulfill \
  --sandbox apalmer \
  --name "apalmer loyalty provider"
```

Implementation: [`scripts/ajo-loyalty-register-provider.mjs`](../scripts/ajo-loyalty-register-provider.mjs)

## Tools UI

Profile Viewer → **Loyalty reward provider** (`loyalty-reward-provider.html`):

- Sandbox picker (global lab pattern)
- Sandbox-scoped fulfillment URL
- Reward provider role explanation
- Health + ledger via `/api/loyalty-provider/*` Firebase proxy

## Profile generator — loyalty fields

| UI / generator | Profile path |
|----------------|--------------|
| Loyalty ID | `_demoemea.identification.core.loyaltyId` |
| Points | `loyalty.points`, `loyaltyDetails.points` |
| Tier | `loyalty.tier` |

Align Loyalty admin **Global settings → identity namespace** with **`loyaltyId`**.

### Lloyds configuration: Create Demo Profile

**+ Create Demo Profile**, beside **Load profile**, opens a compact registration
form. First/last names, email, Customer ID (`identification.core.crmId`),
Propensity (`scoring.core.propensityScore`, 0–100), non-negative integer points
(`loyaltyDetails.points`) and scalar Loyalty ID are written to a genuine AEP
test profile. Consent must be explicitly accepted for collection, sharing,
personalisation and all supported marketing channels. This does not request
browser notification permission or enroll a Loyalty member.

Kirkham email defaults use `kirkham+DDMMYYYY-XX@adobetest.com`. The per-browser,
per-sandbox daily suffix counter and generated UUID Customer/Loyalty IDs avoid
reusing the previous registration. Existing indexed email identities are rejected
before ingestion. Other sandboxes can save a test email prefix/domain in the form,
or supply `LloydsDemoRegistrationConfig.sandboxes[sandbox].emailPrefix/emailDomain`.
The daily counter is browser-local, not a globally allocated email sequence;
concurrent registrations from different browsers require distinct test emails.

The browser first checks the guarded registration capability on the existing
`GET /api/profile/generate?registrationMode=loyalty-demo&sandbox=...`. Older
Functions or the local Express generator are blocked before reset or ingestion.
Registration reuses **New visitor**'s organization-scoped cookie invalidation,
mapping/UI cleanup, reload, cross-tab invalidation and verified Adobe `getIdentity`.
The form's explicit consent authorizes that reset without a second confirmation.
No ECIDs are generated by this path; an unchanged/unverified ECID blocks creation.
Other cookies, Adobe profiles, Tags and datastream selections are preserved.

`POST /api/profile/generate` with `registrationMode: "loyalty-demo"` uses
server-side credentials and the existing schema alignment/DCS integration.
For Kirkham it reads the existing Operational - Profile - Schema
(`a951877632f590031b11072842a80e09818b31874d291cec`), its existing dataset and
HTTP source. Profile enablement, primary
`_demoemea.identification.core.email` in **Email**, flow state/target and inlet
are verified. Ambiguous/missing bindings stop safely; no schema, dataset, flow
or identity descriptor is provisioned or changed. Other sandboxes reuse their
reviewed saved Generic Profile connection, with the same binding/field checks.
Event datastream configuration remains independent and unchanged.

Registration is saved in tab-scoped session storage before reset and before its
single write. An identifiable inlet/transaction acknowledgement is separate from
Profile availability. Profile Lookup runs at three-second intervals for a
90-second cycle and verifies the sandbox, identities, test flag and every required
attribute. Only a verified result invokes the existing **Load profile** path.
The profile is checked again during that load; subsequent events retain the
existing Loyalty/SDK guards.

**Profile still processing** retains Email, Customer ID, Loyalty ID, ECID and
sandbox with **Keep waiting** (another 90 seconds), **Retry lookup** (one immediate
read) and **Copy details**. Reload resumes reads, never an acknowledged or
uncertain write. Switching sandbox cancels old work and retains that sandbox's
registration. A failed reset can only be recovered through the existing New
visitor recovery banner; it cannot be bypassed by registration.

**Profile ready** means verified stored attributes and automatic loading.
**Loyalty: state verified** requires the existing successful member State API
read. Journey entry remains **not verified**: state availability and Content Card
delivery are not proof of entry, task qualification or rewards issuance.

Validation: `npm run test:lloyds-loyalty` includes the registration browser test;
`node --test functions/test/loyaltyDemoRegistration.test.cjs` covers the
server-side binding, identity and ingestion boundaries. These fixtures make no
live Adobe mutations. Live ingestion latency, tenant permissions and journey
readiness still require an authorized test identity and a reviewed Functions
release; Hosting-only release is insufficient for this feature.

## API sequence (reference)

Base: `https://platform.adobe.io/ajo`

| Step | Method | Path |
|------|--------|------|
| Get org config | GET | `/loyalty/metadata/config` |
| Create reward provider | POST | `/loyalty/metadata/config/rewards/providers` |
| Delete reward provider | DELETE | `/loyalty/metadata/config/rewards/providers/{providerId}` |
| Create event definition | POST | `/loyalty/metadata/config/events` |
| Delete event | DELETE | `/loyalty/metadata/config/events/{eventId}` |
| Create challenge | POST | `/loyalty/metadata/challenges` |
| Delete challenge | DELETE | `/loyalty/metadata/challenges/{challengeId}` |
| Publish | POST | `/loyalty/metadata/challenges/{id}/publish` |
| Journey from challenge | PUT | `/loyalty/metadata/journeys/from-challenge/{id}` |

## Troubleshooting

| Symptom | Likely cause |
|---------|----------------|
| 403/404 on metadata APIs | Beta not enabled or missing IMS scopes |
| Journey initialize **403003** | OAuth client lacks journey authoring — create journey in Loyalty admin UI |
| AJO cannot reach provider | Cloud Run not public; wrong sandbox path in URL |
| Tasks never progress | Event definition / XDM mismatch; profile not in audience |
| Fulfillment 401 | `X-API-Key` mismatch between AJO admin and `LOYALTY_PROVIDER_API_KEY` |

## Migration from `fake-loyalty-provider`

| Old | New |
|-----|-----|
| `https://fake-loyalty-provider-a5xduykcsq-uc.a.run.app/v1/fulfill` | `https://loyalty-reward-provider-<hash>-uc.a.run.app/apalmer/v1/fulfill` |
| Service `fake-loyalty-provider` | `loyalty-reward-provider` |
| `/api/fake-loyalty/*` | `/api/loyalty-provider/*` (legacy path still works) |
| `FAKE_LOYALTY_API_KEY` | `LOYALTY_PROVIDER_API_KEY` (Firebase secret name unchanged: `FAKE_LOYALTY_API_KEY`) |

## Related

### Customer-facing Spend progress (Lloyds and Jet2)

Both brands now show one current AJO Content Card per exact `meta.challengeId`
and optional `meta.lifecycleGroup`. The complete qualified inventory remains
in diagnostics. Selection prefers explicit `meta.loyaltyStage` (or `meta.stage`)
values `launch`, `inProgress`, `completion`, then SDK `qualifiedDate` and
`publishedDate` (also the qualification-date tie-breaker). Without a unique
ordering from stage/dates, newly observed messages replace prior
messages and remain selected; the initial ambiguous batch uses Adobe rank and
reports that limitation. Copy, images and rank are not treated as stage evidence.
Independent challenges and cards without challenge IDs remain separate.

Accepted signup/purchases trigger at most three guarded Content Card requests,
after 2s, then 5s/5s, with a 32s scheduling deadline. Confirmed Spend completion
also requests fresh cards unless an actual completion card is already present.
These reuse the current SDK identity, datastream, surface and Loyalty GET reads;
they never retrieve Featured Offers or replay signup/purchase/interaction writes.
Context changes/navigation cancel pending retrieval. Requests retain the
original SDK and browser ECID; a changed SDK/visitor or datastream blocks
retrieval. Inspector Spend polling owns its state reads, so
card retrieval waits for that polling to settle without adding state reads,
and stops on a failed Spend read. Only genuine Adobe content
replaces a card; replacement never automatically dismisses the old message.
`LoyaltyDemoContentCardDebug.getLifecycle()` and `getRefresh()` expose selection,
suppression, ambiguity and bounded-request evidence. Missing completion delivery
is reported, not replaced with locally invented completion/reward copy.

AJO cards persist until their delivery/disqualification rules remove them; moving
to another Journey activity is not automatic replacement. SDK subscriptions
reevaluate rules, not server-push Journey progression. Website grouping cannot
fix mismatched challenge IDs or an unqualified completion activity. No Journey,
schema or delivery rules are changed by this website update.

The same `spendTask` and `spendPresentation` model helpers format the inspector
and customer Content Cards from the selected member's returned Loyalty state.
An exact Content Card `meta.challengeId` match to an `optedIn === true` challenge
is required. Task definitions are matched by task ID; only the returned task's
numeric `accumulators.spend` supplies accumulated money. An explicit zero is
displayed; a missing/invalid accumulator, non-Spend task, unjoined challenge or
unmapped card produces no customer progress panel.

The compact Rewards `.loyalty-added` treatment replaces the joined signup button
visually while meaningful progress is available. Lloyds uses its existing green
palette; Jet2 uses the same component with its existing orange brand tokens.
Other actions, supplied Content Card content and per-card attribution remain
unchanged. Refreshing state updates the existing card DOM only, without rebuilding
the carousel, reordering cards or collecting another proposition display.
Neither SDK purchase acceptance nor reaching the monetary goal marks completion:
only returned task/challenge completion replaces the active meter with completion
copy. No points/reward issuance is claimed.

Both customer pages offer **Web preview width** and **Challenge column width**
sliders in web-preview mode. Widths are constrained to the available screen and
the narrow layout still stacks. These are presentation-only, page-session
controls, not persisted profile or Spend data. **Profile offers** starts collapsed
and uses a native keyboard-accessible disclosure; offer retrieval is unchanged.

Validate both brands with `npm run test:loyalty-spend-presentation` alongside
`test:lloyds-loyalty` and `test:jet2-loyalty`.

- [Reusable customer Loyalty demo skill](../.agents/skills/ajo-loyalty-customer-demo/SKILL.md)
- [Jet2holidays Loyalty demo](../web/profile-viewer/jet2-loyalty-demo.html), under **Demos > Jet2 > Loyalty**.
  It reuses the Lloyds model, real state/purchase helpers and separate Adobe
  Content Card/Featured Offers engines, with independent `jet2Loyalty` settings.
  The supplied Jet2 website archive provides only the reviewed logo/beach imagery
  and visual reference; no saved-site scripts or trackers are imported.
  Existing configured Adobe surfaces are reused, not reauthored for Jet2.
  Adobe-returned challenge content and eligibility remain unchanged, including
  any shared lab/FSI copy. No actual Jet2 booking, points balance or reward benefit
  is implied. Generic diagnostics are available as
  `window.LoyaltyDemoSpendDebug` and `window.LoyaltyDemoContentCardDebug`;
  the historical Lloyds aliases remain supported.
  Run `node scripts/test-jet2-loyalty-browser.cjs` alongside the existing Lloyds
  suite before changing customer configuration or the shared engine.

- [tools/loyalty-reward-provider/README.md](../tools/loyalty-reward-provider/README.md)
- [AJO_CONTENT_TEMPLATE_API.md](AJO_CONTENT_TEMPLATE_API.md)
## Featured Offers delivery and visible impressions

Lloyds and Jet2 share website-owned Featured Offer display tracking. The configured
Tags carousel/generic display actions were audited read-only and have no notification
calls. Delivery/send records are not impressions: only the settled primary offer
that is at least 50% visible for one second in a visible document emits
`decisioning.propositionDisplay`. Hidden Home, off-screen, peek and fallback cards
do not. Subsequent navigation tracks newly viewed offers once per original
profile/identity/datastream/proposition/item/offer within the page session.

The notification preserves original wrapper IDs, scopeDetails and tracking/selection
tokens, while native item `characteristics.displayedOfferId` and
`displayedOfferName` identify the actual returned catalog offer and its supplied
name or displayed label. The ID must exist in the original wrapper JSON content.
Wrapper selection is not claimed as the DPS winning strategy. Optional tracking
requires the original datastream to match the Event Tool's registered schema
with supported string characteristics; no schema or Tags changes are made.

`LoyaltyDemoFeaturedDisplayDebug.getLatest()` distinguishes outgoing payload,
SDK acceptance and exact stored Profile attribution. Bounded readback checks
run after 2s, 5s and 5s; unconfirmed storage or an uncertain SDK result never
replays the display. The timeline labels actual delivery, display and interaction
semantics without rewriting stored event types. Native Journey Content Card
collection, signup, purchases, identity handling and Loyalty progression are unchanged.

Offline browser fixtures prove tracking/readback behavior, not live AEP ingestion.
For live evidence, reload the customer page in the existing intended browser/profile
session, view Rewards and inspect both the outgoing notification and stored Profile
display. Do not manufacture a new ECID or send a purchase to verify impressions.
