# Shared demo environment bar and profile drawer

Every `shared/env-bar.js` consumer uses the same Spectrum controls and ownership:
**Environment and demo-specific settings in configuration; Profile above customer
actions in the common right-hand Demo actions panel**. This includes FNB, the agent
desktops, LLM and Loyalty demos. A customer's story is not an exception to the
common control inventory.

## Ownership

| Component | Canonical implementation |
|---|---|
| Loader and integration adapters | `web/profile-viewer/shared/env-bar.js` |
| Markup | `shared/demo-env-strip.js`, `shared/demo-env-strip-spectrum.js` |
| Bar layout | `shared/demo-env-bar.bundle.css`, `shared/demo-env-bar-spectrum.css`, `shared/env-bar-compact.css` |
| Drawer controller and style | `aep-profile-drawer.js/.css` |
| Compact profile creation | `shared/demo-profile-generator.js/.css` |
| Optional demo actions | `shared/demo-actions.js/.css` |
| Dependency cache versions | `shared/env-bar-versions.json` |

Keep all source edits under canonical `web/profile-viewer/`; never edit its
vendored Express mirror first. `tui-decisioning-drawer.*` is a compatibility
facade, not another engine. New consumers load the canonical drawer.

## Page integration

Use the scaffold (`scripts/scaffold-site-clone-demo.mjs`) and this mount:

```html
<div class="lab-env-top-anchor">
  <div class="aep-demo-id-inner"
    data-demo-env-strip-mount="site-clone-shell"
    data-demo-env-strip-variant="spectrum"
    data-demo-env-strip-prefix="example"
    data-demo-env-strip-title="Example"
    data-demo-env-strip-subtitle="Active Configuration"
    data-demo-env-strip-bc-bottom="1"></div>
</div>
<script src="shared/env-bar.js?v=shared-demo-contract-v2"></script>
<script>
  window.envBarConfig = { prefix: 'example', variant: 'spectrum' };
</script>
```

Load normal Lab authentication, theme, sandbox and canonical drawer prerequisites.
Do not preload the loader-owned strip, bootstrap, Tags, compact or BC scripts.
Demo code waits for `envBar.ready()`. Register an existing Tags controller using
`envBar.registerTagsInjection(instance)`. Pages without a specialised controller
can use `tags: { managed: true }`; put scripts that capture common DOM nodes in
`labCoreScript` so those nodes exist before the script executes.

Deprecated reduced modes and classic variants are normalised to the same shell.
Feature availability is not activation: Decisioning, BC and optional actions
remain configurable even when off. Saved enable settings and genuine
authentication, browser and infrastructure prerequisites govern execution.
The common profile panel is rendered at initial mount directly under the body,
outside docked/hidden configuration chrome. Its icon remains reachable when
customer actions are off or no adapter exists. The upper lookup disclosure is
icon-only and collapses after verified current-context selection, not a not-found
response or generation receipt. Failures and context changes keep it actionable.

## Extension boundaries

- `#aepDemoProfileActions` owns `#queryProfileBtn` and
  `#aepDemoCreateProfileBtn`. Do not move them into private customer wrappers.
- `#aepDemoExtensions` is for customer-story settings, never copied shared
  controls. Keep Profile above the separator and customer actions, outside settings.
- Notification registration uses `#aepDemoRegisterPushBtn` and an explicit
  action. Never request permission, emit events or register a new subscription
  just because a panel opens.
- Decisioning configuration is independent of BC. Apply edits and Run are
  separate actions. Returned offers are authoritative; explicit preview
  fixtures must never masquerade as personalised results.
- Optional Demo actions provide a shared presenter panel with customer adapters.
  Simulated arrival is not real geolocation or proof of a journey/push outcome.
  Do not hardcode a customer's merchant, city or event semantics into the core.

Create test profiles through the shared authenticated generator. It reuses the
Lab/MCP industry catalog, saved email convention and verified UID+sandbox
counter. Opening/cancelling/previews consume no counter. One creation intent
reserves one identity for every required industry stream. Loyalty adds standard
profile fields; it does not automatically enroll or enter a journey. Preserve
uncertain receipts and verify read-only instead of retrying identity creation.

## Optional Demo actions: what Lloyds contributes

The customer-actions toggle is **off by default**, persisted per sandbox; it does
not hide the common profile tools. Enabling or
opening the panel does not execute its actions, obtain GPS coordinates or ask
for notification permission. Native Popover browser support is required.
Other demos can register reviewed adapters; without one the panel explains
that no customer actions are configured. It never invents a journey or copies
Lloyds' coffee shop into another customer.

| Lloyds action | Actual behavior |
|---|---|
| Refresh card & offers | Explicit Content Card and separate Featured Offers SDK/Edge requests; not purely local reads |
| Get task status | Authorized Loyalty configuration/member/challenge reads; no enrollment or customer event |
| Show interest in Rewards | Sends `rewards.interest` for the selected test profile and matching SDK visitor |
| Customer arrives nearby | Sends simulated `location.entry` with the reviewed place; no real GPS access |
| Register notifications | Explicit permission/subscription action with matching profile, browser and SDK context |

Lloyds retains Black Sheep Coffee/Edinburgh as its own reviewed scenario. Jet2
and Qatar do not inherit that place. Arrival additionally requires matching
notification registration and reviewed event configuration. SDK acceptance
does not prove audience qualification, journey entry or push delivery.

Adapters register through `DemoActions.register({id,label,getContextKey,actions,
location})`. An action supplies `id`, `label`, `getAvailability()` and async
`run()` returning a truthful `message`; optional `once:true` blocks in-memory
replay, including uncertain attempts. This is not server-side idempotency.
Context correlation prevents late results appearing under another profile or
sandbox. Keep schemas, destinations and customer-specific guards in adapters,
not the generic panel.

The common panel captures the authorized identity when Load is explicitly clicked;
engines call `beginProfileSelection()` at their explicit lookup/recovery boundary.
It exposes `DemoActions.selectionComplete(context)` for final
verified selection and `registerSelectionAdapter(fn)` for engines with additional
selected state. The drawer's boolean return alone is insufficient. Use
`profileError(message)` for actionable lookup errors. Refresh replaces only
customer rows; never replace the profile subtree or generate a profile-changed
event just to update presentation. The existing shared generator modal restores
the panel on Close/Escape; pending receipts still use read-only recovery.
Engines may mount their retained operations template with `mountOperations(id,
statusIds)`: compatibility controls remain inert/hidden while the adapter supplies
the single visible action; selected truthful status nodes stay live in the panel.
Tags/bootstrap status belongs in configuration, not mirrored as profile or
customer success. Configuration errors remain visible. Initial context setup is
neutral when no selection or lookup was pending; genuine invalidation stays actionable.

## Guardrails and validation

No copied drawer engines, per-demo common-bar CSS, shared-control DOM reparenting
or independent email allocators. Change the shared owner and cover every
consumer. A required prerequisite can block an action with an accurate message;
an unsupported permanent placeholder is not a completed integration.

```bash
npm run sync:env-bar-versions
npm run verify:env-bar-versions
npm run verify:demo-env-strip
npm run test:demo-env-bar
npm run verify:profile-viewer-routes
npm run sync-profile-viewer-ui
npm run verify:profile-viewer-mirror
```

The browser contract discovers actual loader consumers and checks common
inventory, ownership, order and representative desktop/mobile light/dark layouts.
Only redirect stubs and simulator containers whose target already owns the bar
are exempt; actual loader consumers never receive a reduced contract.

## Related

- [Module API](env-bar-shared-module.md)
- [Contributor policy](../CONTRIBUTING.md#shared-env-bar--do-not-break)
- [Canonical agent skill](../.agents/skills/profile-viewer-lab-demo-strip/SKILL.md)
- [Decisioning mount zones](../CONTRIBUTING.md#decisioning-mount-zones-site-clone-demos)
