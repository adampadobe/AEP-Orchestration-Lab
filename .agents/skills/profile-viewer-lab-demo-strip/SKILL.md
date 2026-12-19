---
name: profile-viewer-lab-demo-strip
description: Integrate or improve the common Profile Viewer demo bar, profile drawer, profile creation and optional action panel across all loader consumers.
---

# Shared demo component workflow

1. Read `CONTRIBUTING.md`, `docs/demo-env-strip-standard.md` and
   `docs/env-bar-shared-module.md`. For a new consumer use
   `scripts/scaffold-site-clone-demo.mjs`. For config-only Loyalty/Decisioning
   brands use its `--recipe` / `--recipe-config` path and read
   `docs/CANONICAL_DEMO_RECIPES.md`; do not copy business engines or private bindings.
2. Keep one `site-clone-shell` mount, canonical `aep-profile-drawer.js/.css`,
   `shared/env-bar.js` and `envBarConfig`. Never preload loader-owned modules.
   Wait for `envBar.ready()` before capturing common elements.
3. Keep the same Spectrum inventory: Environment/story settings in configuration,
   Profile above the separator/customer actions in the common body-root panel.
   Disabled integrations remain configurable. Do not copy a drawer, introduce
   reduced private modes, restyle shared selectors or reparent common controls.
4. Put customer settings only in `#aepDemoExtensions`. Profile actions belong in
   `#aepDemoProfileActions`; common creation uses
   `shared/demo-profile-generator.js`, not a customer-local form or counter.
5. Reuse verified UID+sandbox generation preferences and atomic reservations
   shared with Portal/MCP. Previews never reserve. One intent keeps one email
   and actual SDK ECID across streams; uncertainty requires read-only recovery.
   Loyalty profile fields do not imply enrollment or journey entry.
6. Preserve context invalidation and test-profile checks for events and push.
   No permissions, geolocation, events or subscriptions on panel load. Simulated
   location and SDK acceptance are not verified downstream outcomes.
7. Keep customer-specific action labels/event semantics in adapters for the
   optional lower shared action section. Common profile access never depends on
   that toggle or an adapter. Collapse the icon-only lookup disclosure only after
   correlated verified final selection; errors/context changes stay actionable.
   Keep Decisioning responses authoritative and
   catalogue IDs distinct from wrapper IDs; no unlabelled preview offers.
8. Add Decisioning targets (`#TopRibbon`, a hero target,
   `#ContentCardContainer`) to the parent/iframe through the existing mount-zone
   contract; use `decisioning.useParentDocument` when appropriate.
9. Update the version manifest for changed shared dependencies, run
   `npm run sync:env-bar-versions`, relevant tests and `verify:demo-env-strip`,
   `verify:env-bar-versions`, `test:demo-env-bar`,
   `verify:profile-viewer-routes`. Register new browser tests in one CI shard.
10. Sync canonical to Express using `npm run sync-profile-viewer-ui`; verify
    mirror parity. Commit, push, PR and deployment require explicit authorisation.
