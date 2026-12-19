# Contributing to AEP Orchestration Lab

Welcome. This document explains how the project is structured, the design patterns
we rely on, and the rules you must follow so your changes work in both
**light mode** and **dark mode** without breaking the rest of the app.

Read this fully before making your first change.

---

## Table of contents

1. [Collaboration, Git, and environment](#collaboration-git-and-environment)
2. [Multi-contributor norms and breaking-change hygiene](#multi-contributor-norms-and-breaking-change-hygiene)
3. [Commit messages (GitHub handle prefix)](#commit-messages-github-handle-prefix)
4. [Architecture overview](#architecture-overview)
5. [Directory map](#directory-map)
6. [Light / dark theming system (critical)](#light--dark-theming-system)
7. [Adding a new page](#adding-a-new-page)
   - [Shared env bar — do not break](#shared-env-bar--do-not-break)
   - [Shared profile drawer — do not break](#shared-profile-drawer--do-not-break)
   - [Lab demo page PR checklist](#lab-demo-page-pr-checklist-copy-for-prs)
8. [CSS rules and conventions](#css-rules-and-conventions)
9. [Cloud Functions patterns](#cloud-functions-patterns)
10. [Credentials, secrets and .env files](#credentials-secrets-and-env-files)
11. [Change workflow (mandatory)](#change-workflow-mandatory)
12. [Deployment](#deployment)
13. [Hosting vs Git branch (avoid accidental “rollback”)](#hosting-vs-git-branch-avoid-accidental-rollback)
14. [Profile Viewer cache busting and verification](#profile-viewer-cache-busting-and-verification)
15. [Version control and rollback](#version-control-and-rollback)
16. [Things you must never do](#things-you-must-never-do)

---

## Collaboration, Git, and environment

Upstream is **`https://github.com/adampadobe/AEP-Orchestration-Lab`** (`origin`). Treat GitHub as the source of truth. The normal production path is **feature branch → pull request → required validation → review → merge to `main` → deploy the exact merged `origin/main` SHA**. Use **Phase A** at the start of a substantive work session, **Phase B** immediately before every `git push`, **and Phase C** immediately before every production deploy, so you do not build or deploy on stale `main` and you do not silently overwrite a teammate's Hosting or Functions release.

This file is the model-neutral source of truth for humans and coding agents. Repository-specific entry points make the same rules automatic in supported tools: **Claude Code reads `CLAUDE.md`**, **Codex reads `AGENTS.md`**, and **Cursor applies `.cursor/rules/`**. Those files must remain aligned with this section. An agent must apply the relevant entry point without waiting for the user to repeat the sync, branch, PR, merge, deploy, secret-preservation, or verification instructions in each prompt.

> **Why three phases (and not two)?** `firebase deploy --only hosting` ships whatever is on YOUR local disk under `web/`, NOT what is on `origin/main`. If a teammate pushes between your `git push` and your `firebase deploy`, your deploy will silently overwrite their hosted assets even though `git` itself stayed clean. Phase C is the only protection.

> **`git fetch` is not `git pull`.** **`git fetch origin`** only refreshes your local copy of the remote refs (`refs/remotes/origin/*`). It does **not** touch your local `main` branch or your working tree. Your local branch is only truly "up to date" once **either** (a) **`git status`** reports **`Your branch is up to date with 'origin/main'`** after a fresh fetch, **or** (b) you have run **`git pull --ff-only origin main`** to fast-forward your local `main` to match. Every phase below therefore runs **`git fetch` + `git status` + (only if behind) `git pull --ff-only`** in that order.

### Phase A — start of session (before substantive edits)

1. **`git fetch origin`** — refreshes remote refs only (does not advance your local `main`).
2. **`git status`** — must show **`Your branch is up to date with 'origin/main'`**. If it instead says **`Your branch is behind 'origin/main' by N commits`**, your local `main` is **not** in sync yet — continue to step 3.
3. On **`main`**: **`git pull --ff-only origin main`** — this is what actually advances your local `main` to match `origin/main`. If Git refuses because of uncommitted local changes: `git stash push -m "wip"`, pull, then `git stash pop`.
4. On a **feature branch**: merge or rebase **`origin/main`** so your branch includes the latest shared commits (`git pull --rebase origin main`, or `git merge origin/main`).
5. Re-run **`git status`** to confirm you are now `up to date` before starting edits.

**Cursor:** **`.cursor/skills/sync-with-origin-main/SKILL.md`** encodes this workflow for agents. **`.cursor/rules/sync-origin-main.mdc`** is the short workspace reminder.

### Phase B — immediately before `git push`

Someone else may have merged while you were working, so the local branch you are about to push could now be missing their commits.

1. **`git fetch origin`** again.
2. **`git status`** — confirm `Your branch is up to date with 'origin/main'` (you may also see `Your branch is ahead of 'origin/main' by N commits`, which is expected for the commits you are about to push).
3. If status says you are **behind** or **diverged**: integrate before pushing — **`git pull --ff-only origin main`** on `main`, or **`git pull --rebase origin main`** on a feature branch. Resolve conflicts and re-run any verifiers/tests the integration may have invalidated.
4. **Only then** run `git push`.

If **`git push` is rejected**, do **not** force-push to **`main`**. Pull or rebase from `origin`, fix conflicts, then push. For other repositories, the **github-git-workflow** Cursor skill describes the same habits.

### Push authentication when `origin` is HTTPS

If **`git push`** fails with **`fatal: could not read Username for 'https://github.com': Device not configured`**, Git has no stored credentials for the HTTPS remote. Use one of these (pick one and stick with it):

1. **GitHub CLI** — install [GitHub CLI](https://cli.github.com/), run **`gh auth login`**, complete the browser or device flow. After that, `git` uses the CLI credential helper for `https://github.com/...` pushes.
2. **SSH remote** — no HTTPS password prompts once keys work:  
   **`git remote set-url origin git@github.com:adampadobe/AEP-Orchestration-Lab.git`**  
   Add your SSH public key under GitHub **Settings → SSH and GPG keys**. Test with **`ssh -T git@github.com`** (expect a “successfully authenticated” message).
3. **HTTPS + Personal Access Token** — GitHub **Settings → Developer settings → Personal access tokens**; when Git asks for a password, paste the **token** (not your GitHub account password). On macOS, allow the **Keychain** helper so you are not prompted every push.

Confirm your remote with **`git remote -v`**. The default clone for this repo is **`https://github.com/adampadobe/AEP-Orchestration-Lab.git`**.

### Phase C — immediately before `firebase deploy`

This is the most often forgotten phase and the most dangerous. Even if your `git push` succeeded a minute ago, a teammate may have pushed in the meantime — and `firebase deploy --only hosting` does not consult Git, it just ships whatever is on your local disk under `web/`.

1. **`git switch main`**. Feature branches use `npm run deploy:preview -- <channel-name>` and never publish production.
2. **`git fetch origin && git pull --ff-only origin main`** again.
3. **`git status --short --branch`** must be clean and exactly equal to `origin/main`. Tracked changes and untracked files under Firebase deploy roots block production.
4. **Rebuild any vendored sub-apps** so the deploy carries the teammate's pulled source, not your stale committed build output:
   - `npm run build:edp` — if their commit touched `web/profile-viewer/experience-decisioning-playground/`.
   - `npm run build:eds-quickstart` — if their commit touched the `tools/eds-quickstart` submodule pointer.
5. Re-run `npm run verify:profile-viewer-routes` if `web/profile-viewer/` was touched by either side.
6. **Only then** run `firebase deploy --only hosting` (and/or `--only functions`).

Phase C is a last-line safety gate, not a substitute for review. Production changes must already be merged through a pull request. If a build, mirror, dependency install, or verifier changes a tracked file after you switch to `main`, **stop**: commit that generated change on a feature branch and merge it through a new pull request before deploying.

### Targeted Firebase production deploys

Prefer deploying the smallest production scope that contains the merged change:

- Hosting-only UI or static asset changes: `npm run deploy:hosting`.
- Cloud Function changes: `npm run deploy:functions:batched -- --account <firebase-account> [--batch-size 3] [--pause-seconds 70] <function-name>...`. Pass only the changed function names, without the `functions:` prefix. The helper deploys at most five functions per batch, waits at least 60 seconds between batches, and retries quota-limited batches twice. It stops on other errors. Every Firebase CLI invocation still runs the production predeploy gate.
- A release that changes both may deploy the named functions first, then `npm run deploy:hosting`; do not overlap production releases.

The batch helper spreads writes over time to reduce 2nd-gen Functions mutation-quota pressure; it cannot raise or guarantee availability of Google's fixed per-region quota, especially if another deployment is active. Verify Firebase and gcloud identities separately before release, and use the exact clean `origin/main` SHA as required above. The existing `npm run deploy:production` remains the full `functions,hosting` deployment and should be reserved for releases that actually require both complete targets.

### Production release ownership and serialization

Only one person or automation run owns a production release at a time. Announce the release in the team's normal coordination channel, include the merged Git SHA and intended scope (`hosting`, named functions, or both), and do not start another production deploy until the owner reports verification complete or failed.

- **Hosting:** prefer `.github/workflows/deploy-production.yml` once its production identity is enabled. Its `firebase-production` concurrency group serializes automated Hosting releases and refuses a validation run that has been superseded by a newer `main` commit.
- **Cloud Functions:** the current GitHub workflow does **not** deploy Functions. A designated release owner deploys them intentionally from exact clean `origin/main`, preferably targeting only the changed functions. Do not overlap a manual Functions deploy with any Hosting or Functions production deploy.
- **Manual fallback:** use the repo scripts/commands below so `scripts/predeploy-check.mjs` runs. Never use the emergency override for normal work.

The repository documentation cannot prove or configure GitHub organization settings. A repository administrator must keep a `main` branch protection rule or ruleset enabled that requires pull requests, the **Validate / check** status, resolved review conversations, and blocks force pushes and branch deletion. Apply the rule to administrators too. Re-check these settings whenever repository ownership or GitHub rulesets change.

**Cursor:** **`.cursor/rules/sync-origin-main.mdc`** and **`.cursor/rules/ship-git-and-firebase.mdc`** encode all three phases as `alwaysApply: true` so any agent in this workspace is required to follow them on every commit-and-deploy cycle.

**When you suspect this rule was violated** (a feature that you know shipped is suddenly "gone" from the live site, or another agent's changes overwrite yours): work through [Diagnosing a stale deploy (edge cache or parallel-agent overwrite)](#diagnosing-a-stale-deploy-edge-cache-or-parallel-agent-overwrite) before redeploying blindly. The one-line `curl -fsSI "<url>?cb=$(date +%s)"` probe distinguishes a stale Fastly edge cache (fixed by a single redeploy that invalidates the edge) from a true parallel-agent overwrite of the origin (fixed only by pulling the latest `main` and re-deploying from a clean tree).

### Node.js

| Location | Version |
|----------|---------|
| **Target / CI** | **Node.js 22** (LTS), pinned in **`.nvmrc`** |
| **`functions/package.json`** | `"engines": { "node": "22" }` — matches **Firebase Cloud Functions** (2nd gen) on deploy |
| **Root `package.json`** | `"engines": { "node": ">=22 <26", "npm": ">=10" }` — keep local Node in this range |

Install [nvm](https://github.com/nvm-sh/nvm) or [fnm](https://github.com/Schniz/fnm) (or another tool that reads `.nvmrc`). In the repo root run `nvm install` / `nvm use` (or `fnm install` / `fnm use`). Confirm **`node -v`** reports **`v22.x.x`**.

If `npm install` prints **`EBADENGINE`** under **`functions/`** because your global Node is too new, switch to **22** before **`npm ci`**, **`npm install`**, or **`firebase deploy --only functions`**.

### Continuous integration

The **Validate** workflow (`.github/workflows/validate.yml`) installs Node from **`.nvmrc`** and runs **`npm ci`** in **`functions/`** on pull requests so dependencies install cleanly on the pinned version. Browser tests run in three parallel shards via `scripts/run-demo-browser-shard.cjs`; add each new browser test to exactly one shard. The `demo-browser` aggregate job remains the required status check and fails if browser setup or any shard fails. Chromium is cached by the lockfile version, and newer commits cancel superseded validation runs for the same pull request or branch. The workflow also runs **`npm run verify:profile-viewer-routes`** so preserved Decisioning pages (see [Preserved Decisioning Profile Viewer routes](#preserved-decisioning-profile-viewer-routes)) are not accidentally removed.

### Profile Viewer UI — canonical path

Firebase Hosting serves static files from **`web/`**. The lab nav, themes, and assets under **`web/profile-viewer/`** are **canonical**. The Express prototype at **`aep-prototypes/AEP Profile/03 Profile Viewer/public/`** is a **mirror**: after you edit **`web/profile-viewer/`**, run **`npm run sync-profile-viewer-ui`** (see [Sync between prototypes and hosting](#sync-between-prototypes-and-hosting)). Running sync **from prototype → `web/`** in the wrong direction has overwritten Hosting in the past.

### My data flows workspace

The scheduling-health summary uses a full-width responsive tile grid below its heading and refresh control. All status tiles remain visible without internal scrolling; tiles wrap on smaller screens and expand with the available viewport width.

`my-data-flows.html` keeps one protected topology across **Understand**, **Monitor**, and **Trace a profile**. The aggregate overview and readable mobile stage list are the default. **Fit to view** scales the selected diagram below 100% when needed; **100%** restores readable component labels and internal scrolling. Manual zoom is retained during resizing. **Hide details / Show details** slides the story and inspector away without resetting playback or selection; selecting a component reopens its details. Fullscreen allocates the remaining viewport to the map and scrolls details independently. The selected task is remembered locally, but reopening never starts playback, status refresh, watching, or profile creation.

The connected overview groups declared components into parallel XDM and REL lanes,
with an HTTP/Edge bypass and separate dataset-inspection links. Aggregate arrows
come only from reference connections; they are not observed record transfers.
Component buttons highlight immediate upstream/downstream context and open the
existing inspector without reading data. Choosing a story in Overview clears
manual component focus. **Explore** opens a system's detailed components; **All components** retains
the complete reference topology. Card rows size to their content and orthogonal
connectors route around cards. The overview keeps readable labels with internal
horizontal scrolling on smaller desktop panels; phones default to the stage list.
Monitor keeps a compact reported-slot ribbon above the canvas and detailed reads
below it. Slot segments represent outcomes, not elapsed time or arrival estimates.

Presentation packets are illustrative and run only during explicit playback. Monitor reads reviewed bindings on demand; evidence over five minutes old is labelled stale (a UI freshness threshold, not an ingestion SLA). Failed refreshes retain explicitly marked prior observations, while authentication denial clears private data. Unknown counters must remain unknown, and successful zero-input runs are distinct from populated runs.

Flow-to-component associations are declared in `functions/myDataFlowsRegistry.js`, not inferred from returned flow names or schema naming. Streaming configuration does not prove event delivery. Each trace receipt retains create-once recovery and identity-specific evidence. After a confirmed committed run, the page allows a separately consented profile run after the one-minute creation cooldown; uncertain outcomes must be recovered from their original receipt and cannot be replaced. Destination storage stages marked `verification: 'manual'` require unexecuted Query Service templates, unlike temporary unavailable reads. Query Service is inspection, not a mandatory downstream processing step.

Run `npm run test:my-data-flows` and the route verifier for workspace changes. Set `MY_DATA_FLOWS_SCREENSHOTS` to a local artifact directory when running the browser test to capture the mocked desktop/mobile overview in both themes. These tests never access live AEP or create production profiles.

**Monitor → Scheduled profiles** lists the schedule owner's saved identities for a
selected Asia/Riyadh date within the last seven calendar days (at most 50 per day).
Prepared identities and recorded source commits are distinct; neither is a stored
AEP receipt. **Verify stored data** reads the exact saved identity through the
existing Snowflake source/REL and AEP Profile adapters, without generating a person,
replaying a slot, editing flows, or writing scheduler state. AEP Profile verification
covers Email/ECID stitching, the saved mobile and test-profile flag, not a complete
industry-field audit. AEP dataset/REL storage still needs separate dataset-level
verification. These checks run only on demand; timestamps describe observations,
and failures or missing rows must not be presented as confirmed delivery.

**Scheduled profile seeder failure policy.** A slot that fails before any source
write (flow snapshot/health, Snowflake preflight, preparation, identity validation,
pre-write window check, or an abandoned writer that never prepared identities) is
recorded as `skipped` with `ingestion: 'not_started'`, a sanitized error code and
failure stage, and logs `profile_seed_prewrite_skipped`; dispatch continues with the
next slot. Three consecutive pre-write skips open a 30-minute circuit breaker
(`profile_seed_breaker_opened`), during which slots are not claimed. After the
cooldown one half-open attempt runs: another pre-write failure reopens the breaker
immediately, and a committed slot resets it. Failures that may have written data
(`persist_preparation`, source write/post-commit, commit persistence, or an abandoned
writer with prepared identities or a run stamp) still block the dispatcher and need
the reviewed recovery or skip workflow. The dispatcher keeps the last 50 sanitized
breaker/attention events; diagnostics and **Monitor → Scheduled profiles** show the
breaker state and recent events.

### Preserved Decisioning Profile Viewer routes

These hosted paths are part of the lab surface and must stay in **`web/profile-viewer/`** on **`main`** (with nav + Global values wiring intact). Do **not** remove or orphan them without an explicit product decision and a redirect or replacement plan:

| Path on Hosting | Canonical files |
|-----------------|-------------------|
| `/profile-viewer/journey-arbitration.html` | `journey-arbitration.html` only — **redirect stub** to `journey-arbitration-v3.html` |
| `/profile-viewer/journey-arbitration-v2.html` | `journey-arbitration-v2.html` only — **redirect stub** to `journey-arbitration-v3.html` (retired v2 shell + `ajo-decisioning-pipeline-v8-demo.html` removed) |
| `/profile-viewer/journey-arbitration-v3.html` | `journey-arbitration-v3.html`, `journey-arbitration-v3.css`, `journey-arbitration-v3.js`, shared `journey-arbitration-v2-iframe-bridge.css` (token bridge inside iframe), `the-anatomy-of-a-decision-v19-1.html` (iframe embed), `ajo-pipeline-industry-labels.js`, `ajo-pipeline-industry-apply.js` (industry copy inside embed) |

**Hard-deleted (do not restore):**

- `/profile-viewer/architecture-end-to-end.html` and its page-specific CSS/JS assets — retired Adobe integration flow visualisation. Bookmark URLs are accepted to 404. The route verifier asserts that its files, navigation entry, and `architectureEndToEnd` hide-key stay absent. The separate architecture editor (`aep-architecture-apps.html`) remains available.

- `/profile-viewer/decisioning-overview-v2.html` — removed on Apr 28, 2026 by explicit product decision. Bookmark URLs accepted to 404. The route verifier asserts the file does **not** exist, the nav entry is **not** present in `aep-lab-nav.js`, and the `decisioningOverviewV2` Global values hide-key is **not** present in `global-settings.html`. CI fails if any of these are reintroduced.

- `/profile-viewer/ajo-decisioning-pipeline-v8-demo.html` — removed when journey arbitration v2 retired (May 2026). The route verifier asserts the file does **not** exist; v2 bookmarks are served by **`journey-arbitration-v2.html`** redirecting to **`journey-arbitration-v3.html`**.

- `/profile-viewer/experimentation-overview.html` — retired because the page is no longer used. Bookmark URLs are accepted to 404. The route verifier asserts that the file, its nav entry, and its `experimentationOverview` Global values hide-key stay absent.

- `/profile-viewer/experimentation-visualiser.html` and its page-specific CSS/JS/GIF assets — retired because the visualiser is no longer used. Bookmark URLs are accepted to 404. The route verifier asserts that its files, nav entry, and `experimentationVisualiser` hide-key stay absent.

- `/profile-viewer/content-decision-live.html` — retired; use `/profile-viewer/content-decision-live-edge.html` for the maintained Decisioning lab. Bookmark URLs to the retired page are accepted to 404. The route verifier asserts that the page, its nav entry, and its root redirect stay absent while the Edge page remains wired.

**Guardrail:** run **`npm run verify:profile-viewer-routes`** after substantive **`web/profile-viewer/`** edits and before **`firebase deploy --only hosting`** (or combined functions+hosting). The same check runs in **GitHub Actions** (`validate.yml`) on push/PR to `main`, so a bad merge that deletes these files should fail CI before merge.

### Architecture whiteboard

The Employee view has five persona-led experiences: **Marketer**, **Data analyst**, **Content creator**, **Campaign planner**, and **AEM web author**. Each keeps the employee and selected customer persona on the same board, tells the app-led workflow first, then revisits the work with **Adobe CX Enterprise Coworker** as the conversational front door. Coworker is a story act, not an on/off switch; configured skills, connections, permissions and human decisions remain explicit. Product deep dives open from the relevant board cards, while **Behind the prompt** remains a separate, shared Employee walkthrough. Brand Concierge stays optional in the customer Full story and is explained in the separate prompt-led **Solution Deep Dive**.

The floating **Data-flow key** at the bottom right opens and closes independently of the caption. Scroll over the board to pan vertically in fullscreen or when zoomed in; in fullscreen the Up and Down arrow keys also pan. **Fit** recenters the board.

In fullscreen, move the pointer to the top edge (or tab to **Story setup**) to reveal the setup bar. Open it to switch views, roles, industries, personas, talk tracks or checklists without leaving fullscreen. The separate **Presenter view** has the same collapsible setup bar and applies changes to its paired whiteboard.

The Customer talk-track menu offers **Full story**, **AEP + Apps deep dive**, and the solution deep dives. The standalone **Content** track is hidden while unfinished; saved links to it open **Full story** instead.

On the **Full story** board, double-click an Adobe module or use its drill-down button to open its solution or technical deep dive for the selected persona. **Back to Full story** returns to the chapter you left. Customer-owned systems and delivery surfaces stay on the main board.

The Full story places Real-Time CDP, Journey Optimizer (with a separate inbound Decisioning card), and Customer Journey Analytics in an applications column **inside** the right edge of the Adobe Experience Platform outline. The customer engagement column sits **outside** that edge: inbound experiences render the proposition returned by Edge, Journey Optimizer handles message delivery, Real-Time CDP activates eligible paid-media audiences, and Customer Journey Analytics supports journey reporting. Customer-owned data systems stay on the left.

The **Architecture → Architecture** whiteboard (`/profile-viewer/architecture.html`) is separate from the **AEP & Apps** diagram editor. The Full story starts with a persona walking into the experience diagram; other chapters use the persona strip above their supporting reference architecture. The whiteboard includes talk tracks, speaker notes, a presenter window (`?presenter=1`) and pen/laser tools. It uses fictional personas and illustrative flows; it does not call Adobe APIs or activate anything. The animation pattern follows Alan's animated AEP + Apps architecture (SVG draw-on, flashes and labelled pulses).

Everything is configured by the **schema v3** data modules under `web/profile-viewer/data/architecture/`:

- **`core.json`** owns the base `board`, `techCategories`, `stacks`, `industries`/personas, employee roles, the default `view` (`customer`), allowed views and `manifest.tracks`. The manifest lists each module's unique ID, file, category and audience.
- **`tracks/customer-narrative.json`**, **`tracks/platform.json`**, **`tracks/content-supply.json`**, and **`tracks/employee.json`** own their respective chapters and lenses. Product lenses are declared under **`tracks/solutions/`**; their reusable fixed-layout deep-dive scenes live in **`tracks/solution-refinements.json`**. Keep ownership boundaries intact so track work can add chapters without editing a shared monolith.
- Each module declares `schemaVersion: 3`, `id`, `audience`, `chapters` and `lenses`; it may optionally contribute `board: { nodes, links, notes }`. The loader fetches every manifest entry, validates metadata and merges those board elements into a copy of the core board. Board element IDs must be unique across node, link and note namespaces; duplicates fail explicitly rather than overwriting. Chapters and lenses also merge by unique ID. Every lens declares `audience: "customer"` or `"employee"`; the view selector filters lenses to that audience. Customer is the default view, and its Full story must not include employee/agentic chapters. Customer-facing AI (for example Brand Concierge) may belong in customer-audience tracks.
- **`board`**: `nodes` (boxes on a 1920 × 1080 canvas; the board area starts at `y` 300), `links` (arrows between node IDs, routed from `fromSide`/`toSide` with optional `via` waypoints; `dash` for optional paths) and `notes` (handwritten labels). Every node needs `info.what`, `info.value` and `info.tech` for its detail card. Customer-technology boxes use a `slot` that names a `techCategories` entry; the box shows the selected vendor's name and logo and disappears, with its links and pulses, when that category is unchecked. Employee story nodes use `employeeRole` to show only the selected role's work; persona boxes use `actor: "employee"` or `customer` to draw the selected character. `productWhenAvailable` and `productFallback` keep a role's task visible when a product is unchecked, showing the customer's existing-tool alternative and removing that product's drill-down. A node may add `expand` (level-two detail, see below) or `drillDown` (a non-selectable lens ID for a deeper path).
- **`techCategories`**: the **Customer technology** checklist — CRM, data warehouse, event streaming, contact centre, BI tools and paid media. Each category has an `ingest` sentence (how it reaches or receives data from AEP) and `vendors` whose logos must come from the approved catalog; the last vendor is always a vendor-neutral `generic` choice.
- **`stacks`**: presets that pick one vendor per category (`vendors: { crm: "salesforce", … }`). The presenter starts from a preset, then checks, unchecks or swaps vendors; the choice is saved in `localStorage` (`aepArchitectureTech`) and applies to every talk track.
- **`chapters`**: `title`, `say`, `ask`, `cam` (`[x, y, width]` on the canvas) and `steps`. Each step can `show` element IDs (drawn in list order), `pulse` packets along shown links, `flash` shown nodes, and `wait`. A chapter must draw any box or arrow it uses, so every talk-track order renders correctly; already drawn items are skipped at runtime. Set `actor: "employee"` for employee-led chapters. `{customer}` and `{goal}` are interpolated from the selected industry persona, so employee stories remain tied to a real customer outcome.
- **`lenses`**: talk tracks with their chapter order, audience and closing `value` stickies. The employee role selector uses the `employees[]` records in `core.json` (Marketer, Data analyst, Content creator, Campaign planner, AEM web author) to render the selected employee in employee chapters. Keep existing lens IDs (`agentic`, `analyst-agentic`, `producer-agentic`) for shared setup links; map legacy generic analyst/creator chapter IDs when they appear in old links.
- **`industries`**: Travel, Retail, Financial Services, Telecom, Media & Entertainment, and Sports match the industry-specific Profile Generation flows. `profileFlow` supplies the display name and example fields for the HTTP profile dataflow box in the enterprise chapter, separate from the SDK event route. Use display names and field labels only; never include connection IDs or inlet URLs. Each persona has a drawable `character` from `CHARACTERS` in `architecture.js` and `kpis`. Every chapter needs a `panel`, `thought`, and `moment` after applying the persona's `moments` overrides. Use overrides for industry-specific examples and chapter defaults for shared solution or discovery stories. Generic is the shared profile flow, not a separate industry story.

The chapter camera frames the diagram below the separate persona strip. Employee-role layouts (`employee-marketer`, `employee-analyst`, `employee-creator`, `employee-planner`, `employee-aem-author`) are fixed, role-specific boards: place the employee before the customer persona in the first chapter so the employee walks in and settles at the workstation. Use the toolbar's **−** and **+** to adjust diagram scale, or **Fit** to show the current chapter's full drawing. Leave room around newly revealed boxes and route links through the gaps between them. The generic Adobe mark used for Brand Concierge is explained in the talk track rather than on the board.

For long labels in standard cards, use `titleLines` for a deliberate two-line break and keep the full `title` for details and accessibility. Put labels that describe one component in that component's subtitle rather than across the lane headings.

The **Brand Concierge** solution deep dive follows the selected industry and persona. Each persona supplies a `concierge` example in `core.json`: its question, illustrative skill, approved content, optional live customer system and guarded reply. For example, Travel’s Maya asks, “Is there a Friday flight to Lisbon?” and Retail’s Sam asks about stock in a size. Follow the request left to right from the website chat to configured skill routing, a guarded reply and the same chat. The documented baseline is a configured knowledge base, Knowledge Base Search integration and Site Advisory skill, as described in the [Brand Concierge architecture blueprint](https://experienceleague.adobe.com/en/docs/blueprints-learn/architecture/use-case-patterns/conversational-experience-patterns/brand-concierge-conversational-experience), [product overview](https://experienceleague.adobe.com/en/docs/brand-concierge/content/documentation/overview/overview) and [Skills and Integrations Framework](https://experienceleague.adobe.com/en/docs/brand-concierge/content/documentation/skills-and-integrations). Its fixed layout preserves authored connector anchors and routes. The optional live-system integration branches directly from the skill, not from Knowledge Base Search. Conversation analytics and the optional AEP Profile route are separate. Do not imply that crawled content supplies live inventory, that a prompt automatically writes to a profile, or that identity, consent, profile eligibility and analytics configuration are automatic.

**Layout grammar:** `web/profile-viewer/architecture-layout.mjs` maps each node to a named zone, layer and owner, keeps systems inside their zone, and groups process chips into framed rails below the system boxes. Customer-owned boxes use dashed outlines; connector patterns distinguish data ingress, intra-platform flow, egress, activation and approval. Keep `NODE_ZONES`, ownership and flow classifications complete when adding board elements; `scripts/architecture-story.test.mjs` checks coverage and talk-track overlap.

The **Full story** opens with eight focused `scene: "experience"` chapters: persona arrival, search, AEP, customer records, customer-owned systems, inbound Decisioning, outbound Journey Optimizer, and measurement. Its fixed experience layout keeps website/app above combined AEM Sites & Assets and optional Brand Concierge; search adds SDK → Edge above an initially small AEP outline. The third chapter shrinks that experience into context and expands the same outline, introducing event routing, the XDM data lake, Profile-enabled data and identity without implying a data-lake-to-Profile pipeline or automatic identification. Later chapters keep customer CRM, warehouse and BI to the left of AEP, with outbound channels to its right; distinguish record ingestion from web events; and present Federated Audience Composition and Real-Time CDP as optional, configuration-dependent paths. Inbound Decisioning remains distinct from outbound Journey Optimizer journeys, and Customer Journey Analytics to customer BI is reporting rather than activation. The closing value chapter preserves the completed architecture. The transition uses the pausable, speed-aware animation clock and respects reduced motion. A `persona: true` node uses the selected industry's name, role and sketch; a step's `walk` animates its entrance. Zone guides appear only when their nodes are revealed. Scene changes clear the previous drawing; backward navigation, chapter jumps and replay reconstruct only that scene. Content production stays in the separate Content diagram. The Full story's **Concierge on/off** control filters nodes marked `feature: "concierge"` and all their connected links, flashes and pulse paths without changing other solution diagrams.

The Adobe Target track is an illustrative [Web SDK A/B test](https://experienceleague.adobe.com/en/docs/platform-learn/implement-web-sdk/applications-setup/setup-target), not Journey Optimizer offer ranking. Each persona's `targetExample` supplies the control, challenger, and success metric labels. Keep activity QA, web delivery, and Target or [Analytics for Target](https://experienceleague.adobe.com/en/docs/target/using/integrate/a4t/a4t) reporting distinct from AJO Decisioning.

The expanded AEP view reveals Identity Service directly beneath Real-Time Customer Profile. Keep the Federated Audiences → Real-Time CDP and data lake → Customer Journey Analytics connectors below that stack; neither runs through Profile or Identity Service.

The Customer technology menu supports multiple **Paid media** destinations on one board. The node stays compact and its details list the complete selection. Use the Experience League [advertising](https://experienceleague.adobe.com/en/docs/experience-platform/destinations/catalog/advertising/overview) and [social](https://experienceleague.adobe.com/en/docs/experience-platform/destinations/catalog/social/overview) catalogs when adding choices. This configures the diagram only, not live destination connections.

**Depth on demand.** The Full story is the end-to-end story; boxes offer more detail only when the presenter wants it. A **+** badge opens a level-two callout on the same board: the rest of the drawing dims and the box's `expand.items` (2–6 parts, each `title` and `sub`) appear beside it. Use this for Experience events (Web SDK, Mobile SDK, Edge Network Server API, Kafka sink and Kinesis/Event Hubs source connectors, HTTP API), Record ingestion (source connectors, Batch ingestion API, cloud storage, Data Prep), the data lake, Profile, Federated Audiences and Real-Time CDP. `expand: { source: "tech", categories: [...] }` builds the parts from the checklist instead, so the CRM box opens into only the customer systems that are checked, each with its ingestion method. A **↘** badge (or double-click) follows `drillDown` into a fixed sublevel; the card's button names the target track. Esc, the close button or a click on the dimmed board closes the callout.

Web/Mobile SDK, Edge Network, Experience events and Record ingestion drill into **Data ingestion** (`tracks/ingest-flow.json`, fixed `ingest` layout). The same diagram supplies focused technical paths for Federated Audiences (query in place), and Real-Time Customer Profile and Identity Service (which datasets feed Profile and how identifiers are linked). The Full story, ingestion and activation boards use one connector for federation: the query goes from Federated Audience Composition to a supported warehouse, then a reverse pulse (`rev: true`) returns qualifying audience records and any selected enrichment fields. Its `returnArrow: true` adds the second arrowhead on arrival. Source boxes follow the checklist. Never draw the lake feeding Profile or federated audiences copying warehouse tables.

More drill-downs follow the Experience League blueprints. Each declares its own fixed layout in the track JSON (`layouts: { "<id>": { label, zones: [{ id, label, x, width }] } }`, with each node naming its `layout` and `zone`), so a new sublevel does not need changes to `architecture-layout.mjs`. A track layout cannot reuse a built-in layout ID.

| Box | Drill-down track | Path drawn |
|---|---|---|
| AEM Sites & Assets | `aem` | Author and approve content → serve through AEM Publish or Edge Delivery Services; SDK collection is separate |
| Brand Concierge | `brand-concierge` | Customer question → skill routing → approved knowledge and optional live data → response → measurement |
| Journey Optimizer Decisioning | `decide` | Code-based placement → Edge Network → decision policy and catalog → selection strategy with profile and context → ranked items or fallback → rendered in the same placement → display and click events |
| Real-Time CDP | `cdp` | Batch, streaming and edge evaluation → federated audiences composed in place → activation mapping → data-use policy check (a violation stops the export) → destination dataflows → profile lookup and monitoring |
| Journey Optimizer | `ajo` | Unitary event or audience entry → wait → condition with profile and a customer API → exit, or one message action → journey reports and optional CJA |
| Customer Journey Analytics | `cja` | Business question → selected datasets → connection on a person ID → data view → Workspace → finding, optional published audience and BI extension. CJA never sends a message |
| Data lake | `governance-flow` | Consent captured → data-use labels → data-use and consent policies (consent policies where licensed) → enforcement at activation and in journeys → sandboxes, access control, audit logs and privacy requests |

Cards with a named solution use the same lens as the **Talk track** menu. The Creative Cloud, ingestion, Profile and identity, federation, and governance paths are board-only technical detail.

The remaining technical lenses use focused, fixed-layout scenes in `tracks/solution-refinements.json`: AEP + Apps, Target, AEM Sites & Assets, GenStudio for Performance Marketing, Workfront, Frame.io, Commerce, Marketing Campaign Analytics, Marketo Engage, Campaign v8, CJA data egress, and Content Analytics. Existing selectable solution lenses keep their IDs and reference these chapters. Keep their boundaries explicit: Profile-enabled datasets, not the Data Lake, contribute to Profile; AEM Publish and Edge Delivery Services are alternative origins; Workfront owns approval status while Frame.io is the review surface; discovery and checkout can have different owners; modeled history is not a planning forecast; and CJA metrics are distinct from raw dataset egress.

**Customer tuning.** The **Adobe products** checklist (`core.json` `products`) removes product boxes from the Full story. A node's `product` (string or array, all required) hides it with its links; a chapter's `requires` (string or array, any one is enough) removes the whole chapter. AEP itself always stays on the board. **Detail badges on/off** (or `D`) hides the **+** and **↘** badges for a clean customer board; double-click still opens a drill-down. **Copy setup link** copies a URL that reopens the view, role, industry, persona, talk track, chapter, technology (`tech=crm:salesforce,ads:!meta`, where `!` means unchecked), products turned off (`without=ajo,cja`), Concierge and detail settings. URL parameters override saved choices for that visit only.

The Full story shows Creative Cloud beneath AEM Sites & Assets. Double-click the node, or select it and choose **Open Creative Cloud · creative process**, to open the creative-process sublevel (`tracks/creative-flow.json`, fixed `creative` layout) without changing industry or persona. It starts from what the persona sees and works back: brief → Workfront (system of record) → Creative Cloud with a shared Adobe cloud storage project folder → Frame.io review with the approval decision returned to Workfront → optional Firefly Services variants → Workfront sends the approved asset to AEM Assets → AEM Sites with Edge Delivery Services. Keep the generally available Frame.io-to-AEM path through Workfront, and never imply Frame.io comment sync. **Back to Full story** returns to the originating chapter.

The **Behind the prompt** walkthrough (`tracks/coworker-security.json`) is a shared Employee lens, not part of the role stories or Customer view. Keep the model planning loop separate from tool execution, and keep the conditional write edge behind employee confirmation. Use fictional prompts only. The original drawing and speaker notes are grounded in the November 2026 Adobe CX Enterprise Coworker Security Overview (pp. 4–7); do not add the source PDF to the hosting tree.

Use colours only through the `--wb-*` tokens in `home.css` and `aep-theme.css`. Use existing approved catalog paths for logos. Do not add internal reference files, customer data or unsupported product claims. Run `node --test scripts/architecture-story.test.mjs` before syncing the Profile Viewer mirror.

### Architecture diagram (`aep-architecture-apps`) — logos & martech taxonomy

The interactive SVG diagram uses **`data/architecture-logos.json`** for the icon/logo picker. Optional **`tags`** on each entry are validated against **`data/martech-taxonomy-reference.json`** (`npm run validate:architecture-logos-tags`, also in CI). Ecosystem vendor SVGs live under **`web/profile-viewer/images/ecosystem-vendor-logos/`**; **`vendorIndex`** in the taxonomy file must match those files (`npm run validate:ecosystem-vendor-index`). Regenerate tags after bulk catalog edits with **`python3 scripts/tag-architecture-logos.py`**.

**Interop:** Full layout round-trip uses **Download JSON** / **Import JSON**. The smaller **stack summary** format is defined in **`data/diagram-interop.json`** and implemented in **`web/profile-viewer/diagram/interop.js`** (export includes **`catalogTags`** when asset paths match the logo catalog). **Import stack summary** adds vendor/icon boxes only; it does not restore connectors or canonical node positions.

---

## Multi-contributor norms and breaking-change hygiene

Several people (and sometimes parallel agents) touch the same repo. Most “someone reverted my work” or “the live site is wrong” incidents are **not mysterious Git bugs** — they are **diverged clones**, **deploy without Phase C**, or **merge conflicts in shared files**. The three phases in [Collaboration, Git, and environment](#collaboration-git-and-environment) are the primary defense; the norms below reduce **breaking changes** for teammates.

### Ship order: branch → PR → merge → deploy

1. Commit on a **feature branch** and push that branch. Do not push change commits directly to `main`.
2. Open a pull request, wait for required validation and review, resolve conversations, and merge it to `main`.
3. **Production deploy** only from clean **`main`** whose `HEAD` exactly matches a freshly fetched **`origin/main`**. The predeploy script blocks feature branches, ahead/behind branches, tracked changes, and untracked files under deploy roots. Use `npm run deploy:preview -- <channel-name>` for feature work.
4. Verify the live Git SHA and affected routes/functions before releasing the production lock.

Never deploy uncommitted work you care about keeping; see [Change workflow (mandatory)](#change-workflow-mandatory).

### What counts as a breaking change for others

Treat as **breaking** unless the team agreed in an issue/PR or product note in this repo:

- **Removing, renaming, or orphaning** preserved Profile Viewer routes, nav entries, or Global values keys (see table above and `npm run verify:profile-viewer-routes`).
- **Changing `/api/*` contracts** without updating every caller under `web/` and `firebase.json`.
- **Large destructive edits** to high-churn shared files in one go: `aep-lab-nav.js`, `global-settings.html`, `home.css` / `aep-theme.css`, `firebase.json`, `functions/index.js`.

Prefer **additive** changes (new path, new nav line behind `inDevelopment`, new function + rewrite entry) and **cache-bust query strings** on asset URLs when you change referenced JS/CSS/HTML ([Profile Viewer cache busting and verification](#profile-viewer-cache-busting-and-verification)).

### Coordinate before wide refactors

| Area | Why |
|------|-----|
| `web/profile-viewer/aep-lab-nav.js` | Merge conflicts can drop nav items silently. |
| `web/profile-viewer/global-settings.html` | Hide keys must stay aligned with `navHideKey` in nav. |
| `firebase.json` + `functions/index.js` | Rewrites and exports must stay paired and region-correct. |

Use **small PRs** for shared surfaces so CI runs and reviewers see diffs. **Rebase or merge `origin/main` often** on long branches, not only at push time. **New in-development embeds** (for example a second Journey arbitration shell) should follow the same pattern as v2: lab page under `web/profile-viewer/`, `navHideKey`, `npm run verify:profile-viewer-routes`, and Phase C before Hosting deploy — do not ship Hosting-only copies that bypass Git.

### Restarting your clone after long drift

If local `main` is **ahead/behind** or **diverged** from `origin/main` and you want a clean match to GitHub:

1. **`git fetch origin`**
2. **Optional — keep local-only commits:** `git branch backup/my-wip-$(date +%Y%m%d) HEAD`
3. **`git checkout main`** then **`git reset --hard origin/main`**
4. Confirm **`git status`** shows **up to date with `origin/main`**

`reset --hard` does not remove untracked files. Cherry-pick from `backup/…` if you still need old commits.

---

## Commit messages (GitHub handle prefix)

We have had **ambiguous overwrites** when multiple people ship hosting, merge built assets, or push submodule updates. Make ownership obvious in **`git log --oneline`** and in GitHub history before you open a commit:

1. **Start the subject line** with your **GitHub username in brackets**, then a space, then the summary — for example: **`[apalmer] EDS quickstart: hide duplicate next-steps when repo exists`**. Use the handle people recognize on **`https://github.com/adampadobe/AEP-Orchestration-Lab`** (not an email local-part unless it matches that handle).
2. Keep **`git config user.name`** and **`git config user.email`** accurate; the bracket prefix is an extra signal when scanning history, when squashing, or when author metadata is generic across machines.
3. **Submodule repositories** (for example **`tools/eds-quickstart`**): use the **same `[handle]` prefix** on commits in the submodule so the parent repo’s submodule pointer traces to a human-readable subject.
4. **Automation** (bots, scripted commits): use a stable bracket tag such as **`[bot]`** or the service name in the same style.

**Optional:** install the repo’s commit template once so your editor opens with a reminder (replace the handle each time, or keep your personal clone configured with your handle baked in):

```bash
git config commit.template .gitmessage
```

The template file **`.gitmessage`** lives at the repository root next to this document.

---

## Architecture overview

```
Browser ──▶ Firebase Hosting (web/)
                │
                ├── /profile-viewer/*   Static HTML/CSS/JS dashboard
                ├── /index.html         Experience Decisioning lab
                └── /api/*  ──────────▶ Cloud Functions (functions/)
                                            │
                                            └──▶ Adobe IMS + platform.adobe.io
```

| Layer | Tech | Location |
|-------|------|----------|
| Static UI | Vanilla HTML / CSS / JS (no framework, no bundler) | `web/` |
| Cloud Functions | Node 22, Firebase Functions v2 (`onRequest`) | `functions/` |
| Firestore | Admin SDK only — client rules deny all | `firestore.rules` |
| Local dev server | Express (vendored) | `aep-prototypes/AEP Profile/03 Profile Viewer/` |
| Python lab / proxy | Flask-style proxy | `proxy_server.py`, `scripts/` |
| CI | GitHub Actions — Python compile + JSON validate | `.github/workflows/validate.yml` |

Firebase project ID: **`aep-orchestration-lab`** (see `.firebaserc`).

The root `/` redirects 302 to `/profile-viewer/home.html`.

Owner-only **Usage statistics** uses server-verified Firebase identity, not sidebar
visibility, to protect account, website and MCP usage data. New login/page telemetry
is separately gated off by default; collection and deletion-policy activation
require review before release. See
[Lab usage statistics](docs/LAB_USAGE_STATISTICS.md) for coverage limits and phased telemetry.

---

## Directory map

```
.
├── web/                          ← Firebase Hosting root
│   ├── profile-viewer/           ← Main dashboard app (static)
│   │   ├── home.css              ← Light-mode --dash-* tokens + layout
│   │   ├── aep-theme.css         ← Dark-mode --dash-* overrides + structural
│   │   ├── aep-theme.js          ← Theme toggle logic (AepTheme API)
│   │   ├── aep-lab-nav.js        ← Shared sidebar navigation + theme button
│   │   ├── style.css             ← Base typography / resets
│   │   ├── *.css                 ← Per-feature sheets (consent, audit, etc.)
│   │   ├── *.html                ← Dashboard pages
│   │   ├── *.js                  ← Page-specific JS modules
│   │   └── images/               ← Static assets
│   ├── index.html                ← Decisioning lab (self-contained theme)
│   └── edge-test.html            ← Edge testing page
│
├── functions/                    ← Firebase Cloud Functions (Node 22)
│   ├── index.js                  ← All exported HTTP functions
│   ├── package.json              ← Dependencies (firebase-functions v6)
│   └── *Service.js               ← Service modules
│
├── aep-prototypes/               ← Vendored upstream (kirkside-bit/cursor)
│   └── AEP Profile/
│       ├── 00 Adobe Auth/        ← Shared IMS auth module
│       └── 03 Profile Viewer/    ← Express app; public/ mirrors web/profile-viewer/
│           └── public/           ← synced from web/profile-viewer/ (npm run sync-profile-viewer-ui)
│
├── docs/                         ← Operational docs (deploy, decisioning, etc.)
├── scripts/                      ← Python/shell utilities
├── samples/                      ← Sample JSON payloads
├── schemas/                      ← XDM schema samples
├── firebase.json                 ← Hosting / Functions / Firestore config
├── firestore.rules               ← Deny-all client rules
└── .gitignore
```

### Sync between prototypes and hosting

**Canonical Profile Viewer static UI is `web/profile-viewer/`** (Firebase Hosting serves `web/`).

The vendored Express prototype mirrors that tree under
`aep-prototypes/AEP Profile/03 Profile Viewer/public/`. After you change sidebar
icons, `aep-lab-nav.js`, CSS, or images under **`web/profile-viewer/`**, run:

```bash
npm run sync-profile-viewer-ui
```

This rsyncs **`web/profile-viewer/` → prototype `public/`** so local `npm run profile-viewer`
matches what ships on Hosting. Do **not** assume the prototype folder is the
source of truth; syncing the old direction overwrote Hosting assets and caused
nav icons to “revert.”

Run `npm run verify:profile-viewer-mirror` to check changed files against
`origin/main`; PR validation checks them against the PR base. The check is
read-only and does not report pre-existing drift in untouched files. The sync
uses `--delete`, so inspect mirror-only local files before running it.

### Brand Scraper — offline fallback

When live crawl fails (403, bot protection) or LLM analysis is unreliable, **`web/profile-viewer/brand-scraper.html`** exposes **Scrape blocked? Offline fallback**:

1. **Download scrape brief (MD)** — client generator in `brand-scraper-brief.js`; includes brand context, copy-paste LLM prompt, and expected ZIP layout.
2. Run the brief in an external LLM or manually save pages. [SingleFile](https://www.getsinglefile.com/) is the recommended one-click route to a self-contained `.html`; Chrome *Webpage, Complete* produces HTML plus an asset folder. [html.to.design](https://chromewebstore.google.com/detail/htmltodesign/ldnheaepmnmbjjjahokphckbpgciiaed?hl=en) is an optional visual/Figma capture aid, not a standard HTML export.
3. **Upload** the resulting `.zip` (≤30 MB, HTML + asset folders) under **Scrape blocked? Offline fallback**; choose **Uploaded HTML only** when the site cannot be crawled, or keep **Live crawl, then use upload as fallback** when the crawler may still work.
4. **Analyse** — same pipelines as live scrape; optional **Create demo website** uses the upload for the site clone.

Upload ingest is handled by `functions/brandScraperUploadedHtml.js` and persisted via `brandScraperUploadAssets.js` (no separate JSON upload required).

---

## Light / dark theming system

This is the most important section. Every UI change you make must work in
**both** light and dark mode.

### How it works

1. **localStorage key** `aepTheme` stores `'dark'` or `'light'` (default).
2. An **inline IIFE** in each page's `<head>` reads that value and sets
   `html[data-aep-theme="dark"]` **before first paint** (avoids flash).
3. **`aep-theme.js`** exposes `window.AepTheme` for toggling, syncing labels,
   and listening to `storage` events for cross-tab sync.
4. The sidebar (built by `aep-lab-nav.js`) puts theme switching in the signed-in
   user's account menu, alongside **Profile and preferences** and **Sign out**.
   A standalone theme button is retained only for visitors without an account
   menu. `aep-theme.js` also supplies a fallback on pages without the shared nav.
   Global values, profile drawers, and standalone demos retain their own
   appearance controls.

### Where tokens live

| File | Contains | Selector scope |
|------|----------|----------------|
| `home.css` | **Light-mode** `--dash-*` variables | `body.home-dashboard-concierge` |
| `aep-theme.css` | **Dark-mode** `--dash-*` overrides + structural rules | `html[data-aep-theme='dark'] body.home-dashboard-concierge` |

Light-mode values are defined directly on the body class. Dark-mode redefines
the same custom properties under the `data-aep-theme` attribute selector,
so components using `var(--dash-*)` automatically switch.

### The `--dash-*` token palette

These are the tokens you **must** use for colors. Never hardcode hex values
for anything that needs to change between themes.

| Token | Light | Dark | Use for |
|-------|-------|------|---------|
| `--dash-bg` | `#f0f0f2` | `#0f1114` | Page background |
| `--dash-surface` | `#ffffff` | `#181b21` | Cards, panels, modals |
| `--dash-surface-alt` | `#f8f9fa` | `#14161b` | Alternating rows, subtle contrast |
| `--dash-sidebar` | `#eae8ee` | `#12151a` | Sidebar background |
| `--dash-border` | `#e6e4ea` | `#2a3038` | All borders |
| `--dash-text` | `#2c2c2c` | `#e8eaed` | Primary text |
| `--dash-text-secondary` | `#555` | `#9aa0a8` | Secondary / label text |
| `--dash-muted` | `#6e6e73` | `#9aa0a8` | Muted / disabled text |
| `--dash-blue` | `#1473e6` | `#4b9fff` | Primary accent, links, active items |
| `--dash-input-bg` | `#fff` | `#0f1114` | Input / select backgrounds |
| `--dash-input-border` | `#ced4da` | `#2a3038` | Input borders |
| `--dash-hover` | `#f3f5f7` | `rgba(255,255,255,0.04)` | Hover backgrounds |
| `--dash-code-bg` | `#f0f0f0` | `#0f1114` | Code blocks |
| `--dash-success-bg/border/text` | green-tinted | green-tinted | Success alerts |
| `--dash-error-bg/border/text` | red-tinted | red-tinted | Error alerts |
| `--dash-warning-bg/border/text` | amber-tinted | amber-tinted | Warnings |
| `--dash-info-bg/border/text` | blue-tinted | blue-tinted | Info banners |
| `--dash-hero-grad` | pastel gradient | dark gradient | Hero banner background |
| `--dash-shadow` | light shadow | dark shadow | Card resting shadow |
| `--dash-shadow-hover` | deeper shadow | deeper shadow | Card hover shadow |
| `--dash-radius` | `16px` | (inherited) | Card border-radius |
| `--dash-radius-sm` | `12px` | (inherited) | Smaller element radius |

### Rules for using tokens

```css
/* CORRECT — adapts to theme automatically */
.my-card {
  background: var(--dash-surface);
  color: var(--dash-text);
  border: 1px solid var(--dash-border);
  border-radius: var(--dash-radius-sm);
  box-shadow: var(--dash-shadow);
}

/* WRONG — hardcoded colors break dark mode */
.my-card {
  background: #ffffff;
  color: #333;
  border: 1px solid #ddd;
}
```

If you need a color that does not map to an existing token, **add a new
`--dash-*` variable** in both `home.css` (light) and `aep-theme.css` (dark)
rather than using a raw hex value.

### Structural dark overrides

Some elements need more than a variable swap (gradients, opacity changes,
image overlays). Put these in `aep-theme.css` under:

```css
html[data-aep-theme='dark'] body.home-dashboard-concierge .your-selector {
  /* structural override */
}
```

### The decisioning lab (web/index.html) uses a different attribute

`web/index.html` and `web/edge-test.html` use `data-theme="dark"` (not
`data-aep-theme`). They have inline `<style>` blocks with their own `:root`
and `[data-theme="dark"]` tokens. Both systems sync via localStorage keys
`aepTheme` and `aep-decisioning-theme`, so the user's preference carries
across pages.

If you touch those pages, follow **their** pattern (`data-theme`, inline
tokens). If you work on anything in `web/profile-viewer/`, follow the
`data-aep-theme` + `--dash-*` pattern.

---

## Adding a new page

### Profile Viewer dashboard page (most common)

1. **Copy an existing page** (e.g. `consent.html`) as your starting template.

2. **Include the early-paint IIFE** in `<head>` before any stylesheets:

   ```html
   <script>(function(){try{var d=document.documentElement;if(localStorage.getItem('aepTheme')==='dark')d.setAttribute('data-aep-theme','dark');if(localStorage.getItem('aepSidebarCollapsed')==='1')d.setAttribute('data-sidebar-collapsed','');}catch(e){}})();</script>
   ```

3. **Load stylesheets in the standard order:**

   ```html
   <link rel="stylesheet" href="style.css">
   <!-- your feature CSS if any -->
   <link rel="stylesheet" href="home.css?v=YYYYMMDD">
   <link rel="stylesheet" href="aep-theme.css?v=YYYYMMDD">
   ```

   `aep-theme.css` must always be **last** so dark overrides win.

4. **Set the body class:** `home-dashboard-concierge` (required for tokens).
   Add a page-specific class too (e.g. `my-feature-page`).

   ```html
   <body class="my-feature-page home-dashboard-concierge">
   ```

5. **Use the dashboard shell markup:**

   ```html
   <div class="dashboard-shell">
     <aside class="dashboard-sidebar" aria-label="Primary"></aside>
     <div class="dashboard-main-wrap">
       <header class="dashboard-topbar">...</header>
       <main class="dashboard-main">
         <section class="dashboard-hero dashboard-hero--page-banner" aria-labelledby="pageHeading">
           <div class="dashboard-hero-inner">
             <header class="dashboard-hero-header">
               <h2 id="pageHeading" class="dashboard-hero-title">Page title</h2>
               <p class="dashboard-hero-subtitle">Explain the page's purpose.</p>
             </header>
           </div>
         </section>
         <!-- your content -->
       </main>
     </div>
   </div>
   ```

   **Every new standalone Lab tool/workflow page must use this shared page
   banner**, as in `web/profile-viewer/index.html`. Its existing `home.css` and
   `aep-theme.css` rules provide the full-width rounded, bordered/shadowed surface
   and centered title/purpose copy in both themes. Use a unique heading ID per
   page. Do not copy the styles into feature CSS or substitute an unstyled heading.
   Branded customer experience previews and embedded setup panels are not Lab
   workflow pages and must retain their own layouts.

   Include new workflow pages in the shared-banner structural cases in
   `scripts/lab-navigation.test.mjs` and verify their real shared styles in both
   themes at desktop and small viewport sizes. Discovery's fixture browser
   acceptance demonstrates this without running customer scripts or Adobe calls.
   Discovery keeps its collection tabs, filters, visibility disclosure, view
   switch and inventory status in a separate `demo-discovery-controls` card;
   the shared title banner and results remain outside it. Its appearance uses
   `aep-head-sync.js`, `aep-theme-palettes.css` and `aep-theme-prefs.js` so saved
   menu/background choices survive navigation and refresh, with `aep-theme.css`
   still the final stylesheet.
   The reusable Social presenter mocks share one card while retaining separate
   eligible destination links, experimental disclosures and launch-variant counts.
   Discovery reuses the local Simple Icons brand silhouettes from
   `images/ecosystem-vendor-logos/` for Social and the vendored Spectrum 2
   DeviceTablet/CallCenter artwork for reusable device/contact-centre entries.
   Brand marks retain their source geometry/colours on a neutral light badge;
   Spectrum marks inherit theme tokens. Visible entry names remain the
   accessible labels. Tiles/List reuses Image hosting's grid/list SVG geometry
   without replacing the visible labels or pressed-state behavior.

6. **Load shared scripts at the end of `<body>`:**

   ```html
   <script src="aep-lab-nav.js"></script>
   <script src="aep-theme.js" defer></script>
   ```

7. **Use `--dash-*` tokens** in all your CSS. No hardcoded colors.

8. **Test in both themes** — toggle dark mode in the sidebar account menu and verify
   everything is readable and correctly contrasted.
   Run `npm run test:sidebar-account-theme` after changing account or theme controls.

9. **Add to the sidebar navigation** if needed (edit `aep-lab-nav.js`).

10. **If the page calls an API**, add the rewrite to `firebase.json` and
    the function export to `functions/index.js`.

### Adding a New Demo

**Atlantis measurement page:** `/atlantis` is a standalone, navigation-free
Content Analytics surface served by `web/atlantis.html`. It loads only the existing
`kirkham - Retail Demo (web)` Content Analytics Additions development Tags library:
`https://assets.adobedtm.com/60e5fd51ad90/1e9ecb8bbc4a/launch-906acd0beab0-development.min.js`.
Tags owns Web SDK configuration; no other demo's library is changed.
The lab menu links to it under **Demos > BP > Content Analysis**, with the
same `kirkham` owner visibility as Jet2 and Lloyds; the landing page stays
navigation-free.
The pre-Tags `window.dataLayer` initialization follows the existing Edge
Decisioning page so the property's partner-data rule has its expected host.
Replace approved creatives at `web/assets/atlantis/atlantis-master.png`,
`web/assets/atlantis/atlantis-deck.png`, and
`web/assets/atlantis/atlantis-banner.png`. All three are local, single `<img>`
elements; no external fallback is needed. If dimensions change, update the HTML
width/height and matching CSS ratio so short viewports still fit each creative.
Run `node scripts/test-atlantis-browser.cjs` for offline route, image, link,
single-Tags-loader, keyboard, theme and scroll-visibility checks. These fixtures
do not prove Content Analytics ingestion or send live Adobe events.

Profile Viewer **Demos** in `web/profile-viewer/aep-lab-nav.js` follow a **customer-first** tree: each named or generic programme is one collapsible block, and **channels** (Web, Mobile, Call Centre) sit under that customer. **Mobile** always lists **Phone** and **iPad** when that customer has a mobile lab story (use a non-link placeholder row with `navPlaceholder: true` until the iPad experience ships).

Shared destinations and generated demo families are normalized by
`aep-lab-nav-data.js`; see [Lab navigation](docs/LAB_NAVIGATION.md). Use globally
unique variant IDs and preserve the primary URL, instance revision and explicit
channel metadata. The telemetry catalogue deliberately retains its historical
allowlist; discovery is not authorization.

For config-only customer demos, use the canonical Loyalty and Decisioning recipes
in [Canonical demo recipes](docs/CANONICAL_DEMO_RECIPES.md), not copied engines.
[Demo setup](docs/DEMO_RECIPE_SETUP_CONTRACT.md) keeps exact private Adobe bindings
out of public presentation/configuration files. A branded preview or saved
instance is not verified runtime readiness; unsupported provisioning and uncertain
operation recovery remain explicit manual handoffs.

After editing recipe source shells, run `npm run build:demo-recipe-templates`.
Before review, run `npm run verify:demo-recipe-templates`,
`npm run test:demo-recipes`, `npm run test:demo-setup`,
`npm run test:lab-navigation` and `npm run verify:lab-navigation`.
The shared browser shards cover generated recipes, guided setup, navigation and
sidebar/account/theme once each. Keep canonical-to-Express parity after cache and
template generation.

**Canonical structure (mandatory)**

```text
<Customer demo>
 ├─ Web
 ├─ Mobile
 │   ├─ Phone
 │   └─ iPad
 └─ Call Centre
```

**Examples**

```text
Etihad
 ├─ Web
 ├─ Mobile
 │   ├─ Phone
 │   └─ iPad (to be built)
 └─ Call Centre

FNB
 ├─ Web
 ├─ Mobile
 │   ├─ Phone
 │   └─ iPad (to be built)
 └─ Call Centre
```

**Implementation in `aep-lab-nav.js`**

- Add one **subgroup** per customer under the **Demos** group with `demoCustomer: true` and a `channels` array.
- Each channel is `{ id, label, items }` where `label` is `Web`, `Mobile`, or `Call Centre`.
- **Phone** / **iPad** are normal `items` under the **Mobile** channel; iPad may use `navPlaceholder: true` (no `href`) plus `navHideKey` and the same `demoMeta` as sibling links so **Mine / sandbox** filters stay coherent.
- Hash deep links for retired mobile hub stubs (`#fnb-phone`, `#etihad-phone`, …) must stay aligned with the inline redirect maps in `mobile-demo.html` / `mobile-demo-apalmer.html` and `LEGACY_HASH_REDIRECTS` in `shared/mobile-demo-configs.js`.

**Rules**

- **Customer-first:** stakeholders scan by *who* the story is for; channel is the second axis.
- **Naming:** use the agreed public programme or brand name (`FNB`, `Etihad`, …). For reusable assets without one brand, use an explicit generic label (e.g. `Generic retail`).
- **Channels:** do not invent channel names other than **Web**, **Mobile**, and **Call Centre** without a product decision.
- **Web-only demos:** use a single **Web** channel (omit empty Mobile / Call Centre blocks).

**Per-sandbox behaviour (maintain the Demos menu per sandbox)**

The sidebar reads the **selected technical sandbox** from the same place as the env strip: `localStorage` key `aepGlobalSandboxName` (and `window.AepGlobalSandbox.getSandboxName()` when present). In-development Demos also require **Show in development capabilities** for that sandbox (`aepShowInDevCapabilities_<sandboxSlug>` in `aep-lab-nav.js` — see **Global values**).

On **every leaf** under a customer (`Web` / `Mobile` / `Call Centre` links and placeholder rows), set `demoMeta` so visibility matches how the lab is meant to be used:

| Field | Purpose |
|-------|--------|
| `demoMeta.owners` | GitHub-style handles (`apalmer`, `kirkham`, `sburch`, …). Used when **Demos visibility** is **Mine** (default): the current **Demos owner handle** (`aepDemoNavOwnerHandle`) must be in this list or the row is hidden. |
| `demoMeta.sandboxes` | Optional. When set, it is an **allow-list** of technical sandbox names (**exact** match to the selected sandbox string). If omitted, any sandbox is allowed once the owner rule passes. If set and the user has no sandbox selected, rows with `sandboxes` do not match. |

**Demos visibility** (`aepDemoNavVisibility` in Global values) works with `aep-lab-nav.js` as follows:

- **Mine** — show a row only if the owner handle matches **and** `demoMeta.sandboxes` (if present) includes the current sandbox.
- **Mine + sandbox** — same as **Mine**, **or** show rows whose `demoMeta.sandboxes` includes the current sandbox (even when the handle is not an owner). Use when a sandbox hosts demos “for that box” across owners.
- **All** — ignore `demoMeta` filters for the Demos group (per-item **Global values** hides still apply).

**Practice**

- Put the **same** `demoMeta` on every sibling under one customer (Web, Mobile Phone, iPad placeholder, Call Centre) so the whole story appears or hides together under **Mine** / sandbox rules.
- Use **`sandboxes: ['apalmer']`** (example) only for assets that must not appear when another technical sandbox is selected; omit `sandboxes` when the demo is safe to show in any sandbox for matching owners.
- After changing `demoMeta`, smoke-test in **Global values**: switch sandbox, toggle **Demos visibility**, and confirm the customer blocks you expect appear or disappear.

**Checklist before you submit**

1. Register the customer block under **Demos** with `demoCustomer`, `channels`, and coherent **`demoMeta` on every leaf** (`owners`, and `sandboxes` only when the demo is restricted to specific technical sandboxes).
2. Wire **Mobile** Phone to the correct simulator URL + hash; add **iPad** as a link or `navPlaceholder` per lab readiness; keep `demoMeta` aligned with other channels for that customer.
3. Bump `home.css` / `aep-lab-nav.js` cache query on pages you touch if styles or nav data changed; run `npm run verify:profile-viewer-routes` and `npm run sync-profile-viewer-ui` when the Express mirror must stay aligned.
4. Confirm light/dark themes and **Global values** hide keys for every new `navHideKey`; verify **Demos visibility** + **sandbox switch** for handles/sandboxes you care about.

### Shared env bar — do not break

**Canonical loader:** `web/profile-viewer/shared/env-bar.js` — loads CSS/script chain from `shared/env-bar-versions.json`, mounts the strip, and exposes `window.envBar`. Site-clone demos must **not** preload `demo-env-strip.js`, `demo-env-bar-bootstrap.js`, `aep-demo-env-bar.js`, `site-clone-bc-env.js`, or `env-bar-compact.js` in HTML (the loader defers them).

**Site-clone** lab demos (Sky, JLR, MOD, Premier Inn, Etihad, Admiral, Miral parks, social, Old Mutual, etc.) that use **Adobe Tags injection** and **`POST /api/events/generator`** share one top strip. Treat it as a **shared component**: change behaviour in shared files, not per-demo forks.

**Every loader consumer has the same contract**, including FNB, agent desktops,
LLM, Lloyds, Jet2 and Qatar. Keep Environment/settings in configuration and Profile
above customer actions in the common right-hand Demo actions panel, with the same
configuration, lookup, shared creation, reset and optional integration controls.
Feature availability is separate from activation: an off feature keeps its
configuration and working adapter. Do not copy drawer engines, restyle shared
selectors or move common controls into customer containers.

`#aepDemoProfileActions` owns lookup and shared profile creation;
`#aepDemoExtensions` owns only customer-story settings. Use
`shared/demo-profile-generator.js` and the verified UID+sandbox Lab/MCP
allocator. No private email conventions/counters or allocations on preview.
Loyalty adds standard profile fields, not automatic enrollment. One creation
intent reuses the same reserved email and SDK identity across industry streams;
uncertain writes require read-only recovery, never blind retries.

The canonical drawer is `aep-profile-drawer.js/.css`; the former TUI path is
compatibility-only. Demo actions uses one shared body-root panel: profile tools
remain reachable while customer adapters are default-off. An icon-only disclosure
collapses lookup only after verified final current-context selection; errors and
context changes remain actionable. Keep simulated place events, SDK acceptance, journey entry
and notification delivery distinct. Opening/enabling controls must not emit
events or request notification/geolocation permissions.

| Layer | Single source of truth | Do not |
|-------|------------------------|--------|
| **Loader** | `shared/env-bar.js` + `window.envBarConfig` | Preload strip/bootstrap/Tags/env-bar/BC scripts in demo HTML |
| **CSS** | Loaded by `env-bar.js` from `shared/demo-env-bar.bundle.css` | Link `aep-demo-env-bar.css` or `site-clone-bc-env-strip.css` directly on site-clone demo HTML |
| **Init** | `shared/env-bar.js` + `window.envBarConfig` (loader calls `initLabDemoEnvBar` internally) | Call `initLabDemoEnvBar` or `AepDemoEnvStrip.initStandardEnvBar` from demo JS |
| **Markup** | `shared/demo-env-strip.js` — **`data-demo-env-strip-mount="site-clone-shell"`** (one mount per demo) | Paste inline env/profile/Tags HTML, copy `site-clone-bc-env-strip.fragment.html`, or duplicate `{prefix}SdkConfigFields` blocks |
| **Remote defaults** | Optional Firestore `envBarConfigs/{demoId}` via `GET /api/env-bar-config` | Require seeded Firestore docs for demos to work |

**References:** master page [`web/profile-viewer/sky-demo.html`](web/profile-viewer/sky-demo.html); policy [`docs/demo-env-strip-standard.md`](docs/demo-env-strip-standard.md); module guide [`docs/env-bar-shared-module.md`](docs/env-bar-shared-module.md); verifiers [`scripts/verify-demo-env-strip.mjs`](scripts/verify-demo-env-strip.mjs), [`scripts/verify-env-bar-versions.mjs`](scripts/verify-env-bar-versions.mjs); agent skill [`.agents/skills/profile-viewer-lab-demo-strip/SKILL.md`](.agents/skills/profile-viewer-lab-demo-strip/SKILL.md).

**Stable DOM ids** (do not rename — `DemoTagsInjection`, `AepDemoEnvBar`, and site-clone BC depend on them):

- Strip: `aepDemoEnvSection`, `aepDemoEnvEditor`, `aepDemoEnvConfigGrid`, `aepDemoEnvCompact`, `aepDemoEnvCompactText`, `aepDemoEnvExpandBtn`
- Sandbox / events: `sandboxSelect`, `generatorTarget` (must stay a **sibling** of the Tags mount, not inside it)
- Profile lookup in common Demo actions: `aepDemoProfileSection`, `customerEmail`, `queryProfileBtn`, `infoEcid`; refresh must never replace this subtree
- After mount (per `{prefix}`): `{prefix}SdkConfigFields`, `{prefix}InjectSdkBtn`, `{prefix}SdkConfigSummary`, `{prefix}SelectedScript`; site-clone BC: `siteCloneBcStyleConfigUrl`, `siteCloneBcDatastreamId`, toggles from `data-demo-env-strip-mount="site-clone-bc-prefs"`

**Mount contract (HTML only — no inline env bar):**

Every new **site-clone** demo under `web/profile-viewer/` must use a **single shell mount**. `DemoEnvStrip.autoMount()` injects sandbox, Tags, **Adobe Target** (lab datastream override), **Brand Concierge** (style + display modes), **Decisioning** (enable toggle), profile lookup, script preview, and disclaimer footer.

```html
<div class="{brand}-demo-id-inner aep-demo-id-inner"
     data-demo-env-strip-mount="site-clone-shell"
     data-demo-env-strip-prefix="{prefix}"
     data-demo-env-strip-selected-script-id="{prefix}SelectedScript"
     data-demo-env-strip-script-preview-class="{brand}-demo-script-preview"
     data-demo-env-strip-message-id="{prefix}Message"
     data-demo-env-strip-profile-btn-label="Load profile"
     data-demo-env-strip-default-bc-style="miral"
     data-demo-env-strip-bc-bottom="1"
     data-demo-env-strip-disclaimer="Optional disclaimer HTML (escape quotes as &quot;)"></div>
```

| Attribute | Purpose |
|-----------|---------|
| `data-demo-env-strip-prefix` | **Required.** Derives `{prefix}Ns`, `{prefix}SdkConfig*`, `SiteCloneDemoEnv` |
| `data-demo-env-strip-selected-script-id` | Selected Launch script `<code>` id (default `{prefix}SelectedScript`) |
| `data-demo-env-strip-message-id` | Status line id (default `{prefix}Message`) |
| `data-demo-env-strip-profile-btn-label` | Legacy hint; common button is labelled `Load profile` |
| `data-demo-env-strip-default-bc-style` | Optional `miral` / `generic` / `army` for hidden BC style select |
| `data-demo-env-strip-bc-bottom` | Use `1`; shared centre-bottom BC support is available to every consumer |
| `data-demo-env-strip-decisioning` | Legacy visibility hints no longer remove the common configuration |
| `data-demo-env-strip-disclaimer` | Optional disclaimer HTML injected after the strip |

**Do not** paste `#aepDemoEnvSection`, Tags rows, or `#siteCloneBcPrefsMount` inline — the shell mount generates them. Legacy per-field mounts (`site-clone-tags` / `site-clone-bc-prefs` only) are **retired**; migrate with `node scripts/migrate-demo-env-shell.mjs`.

**Product areas in the shared bar (single source: `shared/demo-env-strip.js`):**

| Product | UI in strip | Stable ids |
|---------|-------------|------------|
| **Adobe Target** | Tags column → “Adobe Target” → lab datastream override | `siteCloneBcDatastreamId`, `siteCloneBcDatastreamList` |
| **Brand Concierge** | Tags column → style configuration; profile column → Full Screen / Modal / Injected (+ optional Centre bottom) | `siteCloneBcStyleConfigUrl`, `siteCloneBcFullScreenToggle`, `siteCloneBcModalToggle`, `siteCloneBcInjectedToggle`, `siteCloneBcBottomDockToggle` |
| **Decisioning** | Independent common configuration and Enable toggle | `siteCloneDecisioningEnabledToggle` |

`shared/env-bar.js` loads the Decisioning and BC adapters for every consumer.
Use the common Enable toggles for activation; legacy `features.*: false` values
must not leave visible controls without their runtime. Keep Apply distinct from
Run and show actual returned content rather than unlabelled preview offers.

### Decisioning mount zones (site-clone demos)

Site-clone demos that enable decisioning need **stable DOM targets** for Edge / AJO code-based experiences. Runtime injection (`decisioning-edge-inject.js`) can create mounts dynamically, but explicit placeholders keep `generic` layout positioning predictable.

For **AJO visual web authoring**, keep the editable site sections in the page's top document. Do not place the entire editable experience inside a nested iframe: AJO then sees the iframe as one element and cannot reliably offer Insert before / Insert after on its internal sections. Give each major semantic section a stable `id`; `data-ajo-insert-section` is recommended as a human-readable authoring marker. When the page has no site iframe, omit `envBarConfig.iframeIds` and set `envBarConfig.decisioning.useParentDocument: true`.

#### When required

- Every demo consumer: Decisioning capability is shared; its Enable toggle controls activation.
- Iframe shells: zones live in the **iframe `src` HTML** (or journey chrome injects them on direct URL loads).
- Parent-document demos (e.g. Race for Life): zones live in the shell page `<main>`.

#### Canonical DOM contract

| Zone | Element | AJO surface fragment | Notes |
|------|---------|----------------------|-------|
| Top ribbon | `#TopRibbon` | `TopRibbon` | Fixed or inline ribbon depending on layout preset |
| Hero | `#hero-banner` | `hero-banner` | Or mark native hero wrapper with `[data-hero-mount]` |
| Content cards | `#ContentCardContainer` | `ContentCardContainer` | Class `ContentCardContainer` optional but matches AJO |

**Do not** use alternate spellings (`#topribbon`, `#contentcardarea`, `#Hero-Banner`). Surface matching is case-sensitive.

Copy-paste source: [`web/profile-viewer/shared/decisioning-mount-zones.fragment.html`](web/profile-viewer/shared/decisioning-mount-zones.fragment.html). Journey chrome may call [`shared/decisioning-mount-zones-inject.js`](web/profile-viewer/shared/decisioning-mount-zones-inject.js).

Empty placeholders stay hidden until Edge fills them (`:empty { display: none }` in inject styles).

#### `envBarConfig.decisioning` wiring

| Field | Default / auto-detect | Purpose |
|-------|----------------------|---------|
| `iframeId` | `IFRAME_ID_BY_PREFIX`, `SiteCloneBcPage.iframeId`, `envBarConfig.iframeIds[0]` | Which iframe receives mounts |
| `useParentDocument` | `true` when no iframe detected | Mount on shell page instead of iframe |
| `mountLayoutPreset` | `sky-home` for `prefix=sky` or `snapshotLayout=sky-home`; else `generic` | Insertion heuristics in `decisioning-edge-inject.js` |
| `viewName` | Strip title or `prefix` | AJO `webPageDetails.viewName` |
| `emailInputId` | `customerEmail` | Profile lookup input for decisioning panel |
| `namespaceSelectId` | `{prefix}Ns` | Identity namespace select |

Example (non-Sky iframe demo):

```js
window.envBarConfig = {
  prefix: 'ksia',
  features: { webPush: true, bc: true, decisioning: true },
  decisioning: {
    mountLayoutPreset: 'generic',
    viewName: 'KSIA (web)',
  },
};
```

#### Layout presets

| Preset | Use when | Mount behaviour |
|--------|----------|-----------------|
| **`sky-home`** | Sky snapshot only (`main#app` hero finders) | Ribbon at body start; hero overlay on Sky hero block |
| **`generic`** | All other demos | Ribbon after first body child; hero via `#hero-banner` / `[data-hero-mount]` / `main` |

Sky iframe may waive static HTML with comment `decisioning-mounts: dynamic-only` in snapshot HTML (runtime-only mounts).

#### New demo checklist (decisioning)

- [ ] Copy [`shared/decisioning-mount-zones.fragment.html`](web/profile-viewer/shared/decisioning-mount-zones.fragment.html) into iframe `src` or parent `<main>` (or use journey-chrome injector for multi-page journeys).
- [ ] Keep common Decisioning configuration available; use the shared Enable toggle for activation.
- [ ] Set `envBarConfig.decisioning` when auto-detect is insufficient (`iframeId`, `useParentDocument`, `mountLayoutPreset`, `viewName`).
- [ ] Journey subpages: snippet in each HTML **or** `decisioning-mount-zones-inject.js` in journey chrome.
- [ ] Decision-lab Firestore `targetPageUrl` matches hosted journey URLs when iframe path ≠ shell URL.
- [ ] `npm run verify:decisioning-mount-zones` passes (remove demo from migration pending list in verifier when zones land).
- [ ] Manual: Enable Decisioning → mounts visible → profile lookup → content decision renders in zones.

#### Greenfield scaffold

[`scripts/scaffold-site-clone-demo.mjs`](scripts/scaffold-site-clone-demo.mjs) generates a Spectrum env-bar shell in two modes:

| Mode | Flag | Pattern | Next steps |
|------|------|---------|------------|
| **Iframe site clone** (default) | `--mode iframe` | Sky / MOD — full-page iframe + `SiteCloneBcPage` | Add decisioning mount zones to iframe snapshot HTML; implement `{prefix}-lab-core.js` |
| **Parent document** | `--mode parent-doc` | Race for Life — mounts on shell `<main>`, `decisioning.useParentDocument: true` | Style parent markup; implement lab-core JS; seed Firestore via `node scripts/export-env-bar-config-seeds.mjs --write` |

```bash
# Iframe (default)
node scripts/scaffold-site-clone-demo.mjs \
  --prefix mybrand --output web/profile-viewer/demos/mybrand/index.html \
  --iframe-src demos/mybrand/snapshot.html --lab-core demos/mybrand/mybrand-lab-core.js

# Parent-document
node scripts/scaffold-site-clone-demo.mjs \
  --mode parent-doc --prefix mybrand --output web/profile-viewer/mybrand-demo.html \
  --lab-core mybrand-demo.js --decisioning-view-name "My Brand"
```

See [`.agents/skills/profile-viewer-lab-demo-strip/SKILL.md`](.agents/skills/profile-viewer-lab-demo-strip/SKILL.md).

**Legacy mount contract (deprecated — do not use on new demos):**

```html
<!-- DEPRECATED — use site-clone-shell instead -->
<div id="{prefix}SdkConfigFieldsMount" data-demo-env-strip-mount="site-clone-tags" …></div>
<div id="siteCloneBcPrefsMount" data-demo-env-strip-mount="site-clone-bc-prefs"></div>
```

`DemoTagsInjection.init` must use `hideTagsCompanyUi: true` and `injectButtonId: '{prefix}InjectSdkBtn'` (not unprefixed `injectSdkBtn`).

**Forbidden patterns** (`npm run verify:demo-env-strip` fails CI/local):

- Per-demo CSS touching `.aep-demo-env-*`, `#aepDemoProfileSection`, `.aep-demo-profile-section-grid`, `.site-clone-bc-env-strip`, or `grid-template-columns: 1fr 300px`
- Inline env strip / Tags HTML, legacy `om-aep-env-editor-grid`, `id="injectSdkBtn"` without prefix
- Missing `shared/demo-env-bar.bundle.css`, `shared/demo-env-bar-bootstrap.js`, `aep-demo-id-inner`, or `data-demo-env-strip-mount="site-clone-shell"`
- Inline `#aepDemoEnvSection` / Tags / BC prefs markup alongside `site-clone-shell`

**Pre-merge:** `npm run verify:demo-env-strip` **must pass on every Profile Viewer PR** (CI runs the same check). When `shared/env-bar.js` or `shared/env-bar-versions.json` change, also run `npm run verify:env-bar-versions`. Every actual loader consumer must comply, including FNB, agent and LLM pages. After edits under `web/profile-viewer/`, also `npm run sync-profile-viewer-ui`.

#### Exceptions (not site-clone)

Only redirect stubs and simulator containers whose target already owns the bar
are exempt. FNB, both agent desktops and the LLM loader consumer now use the same
full common shell; they are not excluded from inventory/layout checks. See
[`docs/demo-env-strip-standard.md`](docs/demo-env-strip-standard.md).

**Scripts (site-clone slice):** `shared/env-bar.js` loads CSS + `shared/demo-env-strip.js` → `shared/demo-env-bar-bootstrap.js` → `demo-tags-injection.js` → `aep-demo-env-bar.js` → … → demo **lab-core JS** (Tags via `DemoTagsInjection.init`, wrapped in `envBar.ready()` when needed) → `site-clone-bc.js`. Demo JS must **not** call `initLabDemoEnvBar` directly.

**CSS (site-clone slice):** `{brand}-demo.css` → `site-clone-bc.css` → **`shared/demo-env-bar.bundle.css`** → `brand-concierge-controls.css` → `aep-profile-drawer.css` → `shared/profile-viewer-modal.css` → `aep-theme.css` last.

### Shared profile drawer — do not break

Demo pages that show the **hover profile drawer** must use the shared shell. Drawer markup drifted across ~25 pages before centralisation — see [`docs/profile-viewer-modal-migration-audit.md`](docs/profile-viewer-modal-migration-audit.md).

| Layer | Single source of truth | Do not |
|-------|------------------------|--------|
| **Markup** | `shared/profile-viewer-modal.js` injected into `#profileViewerModalMount` | Paste `<div class="aep-profile-drawer-hover-zone">…</div>` or `<aside id="profileDrawer">…</aside>` in demo HTML |
| **Data / API** | `aep-profile-drawer.js` — **`DemoProfileDrawer.init({ … })`** | Duplicate drawer panel HTML or reimplement `/api/profile/table` wiring in demo HTML |
| **Drawer chrome CSS** | `aep-profile-drawer.css` | Copy drawer panel rules into `{brand}-demo.css` |
| **Mount layout** | `shared/profile-viewer-modal.css` | Override `#profileViewerModalMount` / `#profileDrawer` layout in per-demo CSS without a product reason |

**Consume on every new or touched demo:**

```html
<div id="profileViewerModalMount" data-aep-profile-viewer-modal-mount="1"></div>
```

```html
<link rel="stylesheet" href="shared/profile-viewer-modal.css?v=YYYYMMDD">
<script src="shared/profile-viewer-modal.js?v=YYYYMMDD"></script>
<script src="aep-profile-drawer.js?v=…"></script>
```

Keep **`DemoProfileDrawer.init({ emailInputId: 'customerEmail', profileOpenClass: '{brand}-demo-page--profile-open', … })`** in demo JS. Optional: `ProfileViewerModal.setContext({ profileOpenClass: '…' })` before `open()` / `close()`. **`window.ProfileViewerModal`:** `mount()`, `open()`, `close()`, `setContext()`, `renderProfile(data)`.

After `ProfileViewerModal.mount()`, stable ids include `#profileHoverZone`, `#profileDrawer`, `#profileDrawerName`, `#profileDrawerEmail`, `#profileDrawerEvents`, identity graph nodes — see `aep-profile-drawer.js` (do not rename without updating the data layer).

**Pre-merge:** there is no dedicated drawer verifier yet. Before PR: ensure demo HTML has **`profileViewerModalMount`** and no inline `id="profileDrawer"` block (grep `web/profile-viewer` for `<aside class="aep-profile-drawer"` outside `shared/profile-viewer-modal.js`). Always run **`npm run verify:profile-viewer-routes`** when any `web/profile-viewer/` path changes; **`npm run sync-profile-viewer-ui`** when the Express mirror must match. One-shot migrator: `node scripts/migrate-profile-viewer-modal.mjs` (idempotent).

### Lab demo page PR checklist (copy for PRs)

Paste into PR description when adding or editing a **lab demo** under `web/profile-viewer/`:

```markdown
### Lab demo PR checklist
- [ ] Site-clone strip: `shared/env-bar.js` + `window.envBarConfig` + **`data-demo-env-strip-mount="site-clone-shell"`** (no inline env bar HTML; no direct `initLabDemoEnvBar` in demo JS)
- [ ] Tags/BC/Target/Decisioning: injected by `shared/demo-env-strip.js` only; `hideTagsCompanyUi: true`
- [ ] Stable ids: `sandboxSelect`, `generatorTarget`, `aepDemoProfileSection`, `{prefix}InjectSdkBtn`, `customerEmail`, `queryProfileBtn`
- [ ] Profile drawer: `#profileViewerModalMount` + `shared/profile-viewer-modal.js` (no inline `#profileDrawer`)
- [ ] `DemoProfileDrawer.init` unchanged contract; drawer edits only in `shared/profile-viewer-modal.js` / `aep-profile-drawer.js`
- [ ] `npm run verify:demo-env-strip` (required on Profile Viewer PRs; inventories every loader consumer)
- [ ] `npm run verify:decisioning-mount-zones` when decisioning zones or site-clone iframe HTML changed
- [ ] `npm run verify:env-bar-versions` when `shared/env-bar.js` or `shared/env-bar-versions.json` changed
- [ ] `npm run verify:profile-viewer-routes` + `npm run sync-profile-viewer-ui` if `web/profile-viewer/` touched
- [ ] Light + dark theme smoke on demo page
```

### Feature-specific CSS

Create a separate `.css` file (e.g. `my-feature.css`) for your page. Do not
dump styles into `home.css` or `style.css`. Your feature CSS should:

- Only use `var(--dash-*)` for colors, backgrounds, borders.
- Be scoped to your page's body class or a feature container class.
- If dark mode needs structural overrides (not just color swaps), put those
  in `aep-theme.css` under the standard selector pattern.

---

## CSS rules and conventions

1. **No CSS frameworks.** No Tailwind, Bootstrap, etc. We use vanilla CSS with
   custom properties.

2. **All colors must use `--dash-*` tokens.** The only exception is brand
   colors in self-contained demo components (e.g. a charity logo) where the
   color is intentionally theme-independent.

3. **No `!important` unless overriding a third-party or legacy rule.** If you
   reach for `!important`, document why.

4. **Font:** `'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif`
   — loaded via Google Fonts. Don't add other fonts without discussion.

5. **Spacing:** Use `rem` units. Common values: `0.5rem`, `0.75rem`, `1rem`,
   `1.25rem`, `1.5rem`, `2rem`.

6. **Border radius:** Use `var(--dash-radius)` (16px) for cards/panels,
   `var(--dash-radius-sm)` (12px) for smaller elements, `8px–10px` for
   buttons and inputs.

7. **Shadows:** Use `var(--dash-shadow)` and `var(--dash-shadow-hover)`.
   Don't invent custom shadows.

8. **No inline `style=""` for colors.** Layout properties (flex, gap, margin)
   in inline styles are fine, but colors/backgrounds must come from CSS classes
   using tokens.

9. **Stylesheet load order matters.** `aep-theme.css` is always last.

---

## Cloud Functions patterns

All functions live in `functions/index.js` and use Firebase Functions **v2**
(`onRequest` from `firebase-functions/v2/https`).

### Adding a new function

1. Define secrets if it calls Adobe APIs:

   ```js
   const PROFILE_FN_SECRETS = [ADOBE_CLIENT_ID, ADOBE_CLIENT_SECRET, ADOBE_IMS_ORG, ADOBE_SCOPES];
   ```

2. Use the shared `aepHeaders()` helper from `adobeAuth.js` (via `createAdobeAuth`
   in `index.js`) for Adobe API calls — handles IMS token caching and
   `x-sandbox-name`.

3. Export with consistent options:

   ```js
   exports.myNewProxy = onRequest({
     region: REGION,            // 'us-central1'
     secrets: PROFILE_FN_SECRETS,
     invoker: 'public',
     environmentVariables: { ADOBE_SANDBOX_NAME: RESOLVED_ADOBE_SANDBOX },
   }, async (req, res) => {
     // set CORS headers, then proxy to platform.adobe.io
   });
   ```

4. Add the rewrite in `firebase.json`:

   ```json
   {
     "source": "/api/my-endpoint",
     "function": { "functionId": "myNewProxy", "region": "us-central1" }
   }
   ```

5. Region is always **`us-central1`**. Change both code and `firebase.json`
   if the project ever moves regions.

### Service modules

Complex logic goes into a separate `*Service.js` file in `functions/`
(e.g. `schemaViewerService.js`, `consentInfraService.js`).
Cross-cutting helpers belong in small modules (`adobeAuth.js`, `adobePlatform.js`,
`httpCors.js`, `firestoreSerialize.js`); keep new route glue out of `index.js`
when a domain-specific `*Routes.js` file is clearer.

### Profile streaming diagnostics and privacy

Profile generation and updates serialize each outgoing DCS body once. The shared
`functions/profileStreamDiagnostics.js` helper inspects that exact wire string,
which is also submitted to `fetch`. Logs contain its UTF-8 byte count, SHA-256,
validated target flow/dataset/schema IDs, envelope header/body schema references
and schema content types, and bounded structural counts for the seven industries.
FSI's eleven known generator leaves have presence/type diagnostics; `false` and
`0` are present, not missing. Caller-supplied property names are never emitted.

Correlate `profile.generate.stream_*` / `profile.update.stream_*` pre-send,
accepted, rejected and transport-failure events using `requestCorrelationId`
(also `correlationId` and response header `x-aep-lab-correlation-id`). Updates
return the correlation ID in dry-run and streaming result bodies. Validated
Adobe `xactionId`, `inletId`, `receivedTimeMs`, synchronous-validation state and
error/warning counts support read-only AEP ingestion investigation. Unsupported
identifier formats are logged as `null`, not copied into logs.

`[profileUpdateProxy.request]` and dry-run `[profileUpdateProxy.result]` are
value-free summaries. The former raw `[profileUpdateProxy.payload]` log is
retired: never log raw payloads/responses, masked email addresses, individual
identity hashes, arbitrary paths/keys, freeform upstream errors, collection URLs
or credentials. The full-wire digest is not a hash of individual field values.
HTTP debug responses retain their existing contract; do not copy them into logs.
An accepted receipt means **inlet acceptance, not UPS verification**. These
diagnostics add no retry/replay behavior.

### AJO content templates (HTML) via platform API

**Create templates and fragments from your terminal against `platform.adobe.io`** (IMS bearer + correct vendor `Content-Type` / `Accept`). **Do not** add Firebase-only flows to create AJO content templates or fragments for this lab’s authoring work — see **`docs/AJO_CONTENT_TEMPLATE_API.md`** (policy section). Use **`npm run ajo:create-content-template`** (`scripts/create-ajo-content-template.mjs`) for HTML email templates, or curl/scripts mirroring Campaign Orchestration’s AJO folders.

Keep AJO template **`name`**, **`description`**, and default **`subject`** (content-type templates) **generic** when sharing or demoing so lists do not reveal client or competitor ties; personalised or brand copy belongs in the **HTML body** (see the same doc’s confidentiality section). Script defaults follow that rule; `--name` / `--description` / `--subject` are for local overrides.

For any `POST /ajo/content/templates` call you must send a **single** request `Content-Type` of `application/vnd.adobe.ajo.template.v1+json` (never let a second `application/json` slip in on the same request). Full workflow, curl-style examples, optional `/api/aep` shape, and the `InvalidMediaTypeException` pitfall are in **`docs/AJO_CONTENT_TEMPLATE_API.md`**. If you use **POST `/api/aep`** from the browser for a one-off test, set **`platform_headers.content-type`** to that same MIME type so the proxy forwards a valid template create call.

---

## Credentials, secrets and .env files

### What is gitignored

```
.env
*.env
```

**Never commit credentials.** The `.gitignore` blocks `.env` files, but
double-check before every commit.

### Firebase Functions secrets (production)

Set via `firebase functions:secrets:set <NAME>`. The four Adobe secrets are:

- `ADOBE_CLIENT_ID`
- `ADOBE_CLIENT_SECRET`
- `ADOBE_IMS_ORG`
- `ADOBE_SCOPES`

These are accessed in code via `defineSecret()` and `.value()` — never
hardcoded.

### Local development

Credentials resolve in this priority order (later overrides earlier):

1. `~/.config/adobe-ims/credentials.env` (global default — recommended)
2. `.env` at repo root
3. `aep-prototypes/AEP Profile/00 Adobe Auth/.env`
4. `.env` in current working directory
5. `ADOBE_CREDENTIALS_FILE` environment variable

See `docs/COLLEAGUE_PROFILE_VIEWER.md` for full setup instructions.

---

## Change workflow (mandatory)

Every change **must** follow this ordered ritual. Do not skip any step.

| Step | Command / action | Why |
|------|-----------------|-----|
| 1. **Phase A sync** | `git fetch origin && git status` — pull if behind | Don't build on stale `main` (see [Phase A](#phase-a--start-of-session-before-substantive-edits)) |
| 2. **Make changes** | Edit only the files required for the task; preserve unrelated tracked and untracked work | Keeps each branch and PR scoped and prevents cross-session loss |
| 3. **Sync prototypes** | `npm run sync-profile-viewer-ui` when you changed `web/profile-viewer/` (copies **→** prototype `public/`) | Keep the vendored Express mirror aligned with Hosting |
| 4. **Verify preserved routes** | `npm run verify:profile-viewer-routes` when you changed `web/profile-viewer/` | Fails if Decisioning **`journey-arbitration.html` / `journey-arbitration-v2.html` redirects**, **`journey-arbitration-v3`** (and embeds), or **eds-quickstart** files or nav wiring are wrong, OR if a hard-deleted page (`decisioning-overview-v2.html`, `ajo-decisioning-pipeline-v8-demo.html`, `experimentation-overview.html`, `experimentation-visualiser.html`, or `content-decision-live.html`) is resurrected (see [Preserved Decisioning Profile Viewer routes](#preserved-decisioning-profile-viewer-routes)) |
| 5. **Commit** | `git add` (focused scope) → `git commit -m "[<github-handle>] …"` (see [Commit messages (GitHub handle prefix)](#commit-messages-github-handle-prefix)) | Atomic, reviewable units; handle prefix makes ownership obvious in history |
| 6. **Phase B sync** | `git fetch origin && git status` — pull/rebase if behind | Don't push on top of a teammate's commit (see [Phase B](#phase-b--immediately-before-git-push)) |
| 7. **Push feature branch** | `git push origin <branch>` | GitHub is the audit trail; teammates and CI see your work |
| 8. **PR, validate, review, merge** | Open a pull request to `main`; wait for **Validate / check**, review, and resolved conversations | Prevents direct or unreviewed production changes and catches integration conflicts before release |
| 9. **Claim release ownership** | Announce the merged SHA and deploy scope; confirm no production deploy is in progress | Prevents two valid deploys from racing and leaving Hosting/Functions on different revisions |
| 10. **Phase C sync** | Switch to `main`; `git fetch origin && git pull --ff-only origin main`; confirm clean and exact SHA | Don't silently overwrite a teammate's Hosting or Functions release (see [Phase C](#phase-c--immediately-before-firebase-deploy)) |
| 11. **Deploy and verify** | Prefer the serialized GitHub Hosting workflow; designated owner deploys changed Functions from exact `origin/main`; run `npm run deploy:status` and endpoint checks | Ships reviewed code and confirms the live revision before releasing the production lock |

> **Never** production-deploy before the change is **merged to `main` through a validated pull request**. **Never** deploy without re-syncing in Phase C — Firebase deploys local files, not an abstract GitHub branch. See [Collaboration, Git, and environment](#collaboration-git-and-environment) for the full three-phase pull discipline.

### Dedicated Cloud Run services: preserve runtime configuration

The same branch → PR → merge → exact `origin/main` rule applies to repository-managed Cloud Run services that are deployed outside Firebase, including `aep-lab-profile-mcp`. Before changing a service, inspect its current image, environment-variable names, secret bindings, service account, ingress, timeout, memory, and scaling settings. Never print secret values.

For a **code-only release**, build an immutable image tag and update only the image with `gcloud run services update --image ...`; this preserves the service's existing runtime configuration. Do not use `gcloud run deploy` with `--set-env-vars`, `--env-vars-file`, `--set-secrets`, or `--clear-*` flags unless the task explicitly changes the complete runtime configuration. Those flags can replace or clear existing settings, including independently managed weather, Maps, and Lab API-key secret bindings. After deployment, read the service back, confirm the expected bindings still exist, verify 100% traffic on the intended revision, and test `/health` plus the affected MCP endpoint without exposing credentials.

For `aep-lab-profile-mcp`, use `bash tools/aep-lab-profile-mcp/scripts/release-main.sh <full-main-sha>` after merge and release approval. The script verifies the repository, clean `main`, exact freshly fetched `origin/main` SHA, and gcloud identity/project; it builds an immutable image and updates only the service image, then checks binding names, 100% traffic, and `/health`.

---

## Deployment

### Pre-deploy (Phase C — mandatory)

```bash
# 1. Production always comes from exact protected main
git switch main
git fetch origin
git pull --ff-only origin main
git status --short --branch          # clean; exactly equal to origin/main

# 2. Rebuild any vendored sub-apps so the deploy carries pulled source
npm run build:edp                    # if EDP playground source changed upstream
npm run build:eds-quickstart         # if eds-quickstart submodule pointer changed upstream

# 3. Mirror + verify
npm run sync-profile-viewer-ui       # copy web/profile-viewer/ → prototype public/ (keep mirror in sync)
npm run verify:profile-viewer-routes # fail if preserved Decisioning + EDS Quickstart routes are broken
cd functions && npm ci && cd ..
```

**Why every step matters:** `firebase deploy --only hosting` ships whatever is on your local disk under `web/`, NOT what is on `origin/main`. Skip step 1 and you may silently overwrite a teammate's hosted assets. Skip step 2 and your deploy will carry stale built artefacts that don't match the freshly-pulled source.

After the build, mirror, install, and verification commands, run `git status --short --branch` again. If any tracked file changed, do not deploy it from `main`; move the correction to a feature branch and merge it through a pull request.

> Reminder: **`git fetch` alone does not update your local branch** — it only refreshes `refs/remotes/origin/*` so `git status` can compare. **`git pull --ff-only`** is what actually advances local `main` to match `origin/main`. See [Collaboration, Git, and environment](#collaboration-git-and-environment) for the full three-phase pull discipline.

### Deploy

For a coordinated manual combined release from exact clean `origin/main`:

```bash
npm run deploy:production
```

Or selectively:

```bash
npx -y firebase-tools@latest deploy --only hosting --project aep-orchestration-lab
npx -y firebase-tools@latest deploy --only functions:aepProxy --project aep-orchestration-lab
```

Prefer targeted Functions deployment when only a subset changed. Record the merged SHA and exact function names in the release coordination message. The Firebase predeploy hook still checks that the local source is clean `main` at exact freshly fetched `origin/main`.

### CI

GitHub Actions runs on push/PR to `main`:
- Python syntax check on `proxy_server.py` and `scripts/*.py`
- JSON validation on `samples/` and `schemas/`
- **`npm run verify:profile-viewer-routes`** (preserved Decisioning pages under `web/profile-viewer/`)

CI validates all changes. Production Hosting automation remains fail-safe disabled until its dedicated deploy identity receives owner-approved Hosting-only IAM; Functions deployment remains intentional and targeted.

### Hosting vs Git branch (avoid accidental “rollback”)

`firebase deploy --only hosting` uploads **`web/` from your current working tree**. It does **not** read `origin/main` or GitHub — only the files on disk. Two consequences:

1. **Wrong branch feels like a “rollback”.** A feature branch can contain one feature while missing another branch's work. Publishing it replaces all Hosting files. The automatic gate now blocks this. **Fix:** merge through protected `main`; use a preview channel before merge.

2. **Feature branches are preview-only.** Run `npm run deploy:preview -- <channel-name>`; do not bypass the gate to publish them to production.

**Team rule:** open a PR, pass required validation, merge to `main`, then deploy the exact `origin/main` SHA. Configure GitHub branch protection or a ruleset to enforce the PR and validation steps for every collaborator and administrator; repository files alone cannot guarantee that organization-level setting remains enabled.

Use **`npm run deploy:status`** and **`https://aep-orchestration-lab.web.app/version.json`** to confirm which **git SHA** is live after any deploy (see [Version control and rollback](#version-control-and-rollback)).

### Profile Viewer cache busting and verification

**Cache busting (JS/CSS):** Profile Viewer pages load shared and feature scripts with query strings such as **`?v=YYYYMMDD`** (and sometimes a letter suffix). When you change a **`.js`** or **`.css`** file under **`web/profile-viewer/`**, **bump the `?v=` on every `<script>` / `<link>` that references it** in the HTML that loads it — otherwise browsers may keep an older copy even though HTML is revalidated frequently.

**Firebase Hosting headers:** `firebase.json` sets **`Cache-Control: max-age=0, must-revalidate`** on **`/profile-viewer/**/*.html`**, on **`/profile-viewer/**/*.js`** and **`/profile-viewer/**/*.css`**, and on paths starting with **`/profile-viewer/experimentation-accelerator`** (covers accelerator HTML/CSS/JS under that prefix). Clients revalidate often; still bump **`?v=`** when you change linked assets. HTML still wins only if the updated HTML references updated asset URLs; keep **`?v=`** bumps as the primary cache-bust when you touch dependent assets.

**Local guardrails before `firebase deploy --only hosting` when you edited Profile Viewer:**

| Command | When |
|---------|------|
| **`npm run verify:profile-viewer-routes`** | Always after substantive edits under **`web/profile-viewer/`** — preserved Decisioning routes, eds-quickstart, and hard-deleted pages (`decisioning-overview-v2`, `ajo-decisioning-pipeline-v8-demo`, `experimentation-overview`, `experimentation-visualiser`, `content-decision-live`) (also runs in CI on `main`). |
| **`npm run verify:experimentation-accelerator`** | When **`experimentation-accelerator*`** files should keep required integration points (Customise, shell user line, etc.). Available on branches that include **`scripts/verify-experimentation-accelerator-snapshot.mjs`**; add to CI after that script lands on **`main`**. |
| **`npm run deploy:check`** | Optional dry-run of the same checks as the **`predeploy`** hook (without deploying). |

The **`predeploy`** hook runs **`scripts/predeploy-check.mjs`** automatically and refuses production unless the checkout is clean `main`, exactly equal to freshly fetched `origin/main`, with no untracked files under Firebase deploy roots.

### Diagnosing a stale deploy (edge cache or parallel-agent overwrite)

Two failure modes look identical from a user's perspective ("the live page doesn't show my changes" or "a feature we just shipped is gone again") but have different root causes and different fixes. Both come up routinely when **multiple agents or sessions are touching the same workspace** in parallel — exactly the scenario Phase C is designed to prevent. When in doubt, work through the diagnosis below before redeploying blindly.

**Failure mode 1 — parallel-agent deploy without sync (silent overwrite).** A teammate or another agent in a parallel session ran `firebase deploy --only hosting` from a workspace that hadn't pulled your latest commit. Because **`firebase deploy --only hosting` ships what's on local disk**, not what's on `origin/main`, their stale local files have just been published over the top of your live deploy. **Git history is still linear and clean** — nothing in `git log` reveals the regression. The live origin really is serving the older content. This is the exact failure mode that Phase C exists to prevent — see [Phase C — immediately before `firebase deploy`](#phase-c--immediately-before-firebase-deploy).

**Failure mode 2 — stale Fastly edge cache in front of Hosting.** Firebase Hosting is fronted by a Fastly CDN. Even with `cache-control: max-age=0, must-revalidate` on HTML, an edge node can occasionally keep serving a stale cached response without revalidating against origin. You see `x-cache: HIT` and an old `etag` / `last-modified` even though the origin already has the newer content.

**Distinguish them with a one-line probe.** A `?cb=<timestamp>` query string is enough to bypass the edge cache and hit origin directly:

```bash
# 1. Hit origin directly (cache-busted)
curl -fsSI "https://aep-orchestration-lab.web.app/profile-viewer/<page>.html?cb=$(date +%s)" \
  | rg -i "etag|last-modified|x-cache"

# 2. Hit the canonical URL (whatever the user sees)
curl -fsSI "https://aep-orchestration-lab.web.app/profile-viewer/<page>.html" \
  | rg -i "etag|last-modified|x-cache"
```

| If… | Diagnosis | Fix |
|-----|-----------|-----|
| Both URLs return the **same** ETag, and that ETag corresponds to **old** content | **Origin is stale** (parallel-agent overwrite, or your own deploy never ran) | Pull `origin/main`, run Phase C, redeploy hosting |
| The cache-buster URL returns a **newer** ETag than the canonical URL | **Edge cache is stale** | Run `firebase deploy --only hosting` once — a new release invalidates Fastly edges immediately |

**Body-level confirmation.** When you need to verify which version of the actual bytes is being served (HTML markup, CSS/JS cache-bust strings), the same `?cb=` trick works on body inspection:

```bash
curl -fsS "https://aep-orchestration-lab.web.app/profile-viewer/<page>.html?cb=$(date +%s)" \
  | rg -n '<feature-marker>|<page>\.(css|js)\?v='
```

For example, when verifying that the Image hosting **Backup customer images** progress dialog landed live, an `imageHostingBackupDialog` marker in the HTML body together with `?v=20260430b` (or newer) on the linked CSS/JS confirmed the live origin had the right version. If the canonical URL is missing those markers but the cache-bust URL has them, you have failure mode 2 (stale edge); if both are missing them, you have failure mode 1 (stale origin).

**Don't try to "hard-refresh" out of failure mode 1.** When the origin itself is serving the wrong bytes, no amount of `Cmd+Shift+R`, `?cb=` query strings, or DevTools cache-disables on the user side will help — the file is genuinely wrong on Hosting. Pull, re-sync, and redeploy is the only fix. **This is why Phase C is non-negotiable when more than one agent or person is touching the workspace at the same time.** Asking the user to hard-refresh is the right answer for failure mode 2 only, and only after the probe above has confirmed the diagnosis.

---

## Version control and rollback

Every Firebase deploy is **automatically stamped with the deploying git SHA** so you can answer three questions at any time without guessing:

1. **What's live right now?** — single-commit answer for both Hosting and Cloud Functions.
2. **Did my deploy actually land?** — compare local `git rev-parse HEAD` against the live stamp.
3. **What was live an hour ago, and how do I roll back?** — Firebase Hosting and Cloud Run keep version history out of the box; the stamp is the bridge from "the user reports problem at 14:03" to "the commit that was live at 14:03".

The mechanism is two small JSON files written by `scripts/build-version.mjs`, which runs as a `predeploy` hook in `firebase.json` for both `hosting` and `functions` targets:

| File | Read by | Purpose |
|------|---------|---------|
| **`web/version.json`** | Hosting → served at **`https://aep-orchestration-lab.web.app/version.json`** | Tells the world (and `npm run deploy:status`) which commit is live on Hosting |
| **`functions/version.json`** | `functions/buildInfo.js` at cold-start; emitted as **`X-Build-Sha` / `X-Build-Short-Sha` / `X-Build-Branch` / `X-Build-Deployed-At`** response headers from every function via `setCors()` | Tells the world which commit is live on Cloud Functions, independently of Hosting |

Both files are **gitignored** — they're build artefacts that change on every deploy and would create endless merge churn if committed. They are deployed (not in `firebase.json`'s `ignore` lists) and regenerated automatically before every `firebase deploy`.

### Reading what's live

```bash
# Quick pretty-printed view of Hosting + Functions deployed SHAs and any drift
npm run deploy:status

# Same data as JSON for tooling / scripts
npm run deploy:status -- --json

# Direct curl (handy on a colleague's machine without the repo cloned)
curl -fsS "https://aep-orchestration-lab.web.app/version.json?cb=$(date +%s)" | jq

# Live X-Build-Sha header from a function (any function — they all stamp via setCors)
curl -fsSI "https://aep-orchestration-lab.web.app/api/event-config?cb=$(date +%s)" | rg -i "^x-build-"
```

`npm run deploy:status` prints **local checkout** state (HEAD, branch, ahead/behind origin, dirty), the **Hosting stamp**, the **Cloud Functions stamp**, and a final **Drift** summary that flags two failure modes:

- **Hosting SHA differs from both your HEAD and `origin/main`** → likely an unsynced parallel-agent deploy (see [Diagnosing a stale deploy](#diagnosing-a-stale-deploy-edge-cache-or-parallel-agent-overwrite)).
- **Hosting SHA ≠ Functions SHA** → they were deployed from different working trees. Usually fine if you only deployed one target intentionally; investigate if you deployed both and they disagree.

### Pre-deploy guard (automatic)

`scripts/predeploy-check.mjs` runs as the `predeploy` hook for both `hosting` and `functions` in `firebase.json`. It does three things on every `firebase deploy`:

1. **REFUSES production deploys unless the checkout is clean `main` and `HEAD` exactly matches a freshly fetched `origin/main`.** A feature branch, detached HEAD, dirty tracked file, unpushed commit, stale branch, or failed fetch stops the deployment.
2. **Allows feature branches only on isolated Firebase Hosting preview channels.** Run `npm run deploy:preview -- <channel-name>`; the wrapper sets `AEP_DEPLOY_MODE=preview` and the preview expires after seven days.
3. **Stamps `web/version.json` + `functions/version.json`** with the current SHA, branch, commit subject/author/date, deployer, and sync status so the live release remains traceable.

Production Hosting deployment is serialized by `.github/workflows/deploy-production.yml`. It runs only after the `Validate` workflow succeeds on `main`, refuses a superseded validation SHA, deploys with a Hosting-only GitHub service account, and checks the live `/version.json` plus critical PDF workflow sections. Feature branches must merge through `main`; they cannot replace production Hosting. Functions remain an intentional targeted deployment, protected by the same strict local `main` and exact-SHA predeploy gate.

The automated deploy job is fail-safe disabled unless repository variable `AUTOMATED_PRODUCTION_DEPLOY_ENABLED` is `true` and encrypted secret `GCP_FIREBASE_DEPLOY_CREDENTIALS` contains the dedicated deployer credential. Enable it only after a project owner grants `github-firebase-deployer@aep-orchestration-lab.iam.gserviceaccount.com` `roles/firebasehosting.admin` and `roles/serviceusage.serviceUsageConsumer`; do not broaden it to Functions or Secret Manager.

You can run the check ad-hoc without deploying:

```bash
npm run deploy:check        # full check + stamp (writes version.json files)
npm run deploy:stamp        # just rewrite the stamp files (skip the safety check)
```

**Emergency override** (use sparingly, document in the commit message):

```bash
AEP_PRODUCTION_DEPLOY_OVERRIDE=1 firebase deploy --only hosting
```

This bypasses the production source-of-truth checks. Use it only for a documented emergency rollback, then immediately reconcile the live release and `main`.

### Rolling back

Firebase keeps deploy history for **Hosting** (release versions in the console) and **Cloud Functions** (Cloud Run revisions) out of the box. The version stamp tells you *which* git SHA you want to roll back to; the consoles let you actually do it without redeploying.

#### Hosting rollback (UI, fast)

1. Open **[Firebase Console → Hosting → Release history](https://console.firebase.google.com/project/aep-orchestration-lab/hosting/main)**.
2. Find the previous good release. Each release shows the deployer's name and timestamp; cross-reference with `git log` and the stamps you've collected via `npm run deploy:status` over time.
3. Click **⋯ → Rollback**. Firebase serves the previous release's files within seconds — no redeploy required.
4. Verify with: `curl -fsS "https://aep-orchestration-lab.web.app/version.json?cb=$(date +%s)" | jq .gitShortSha`

> Rollback does **not** touch `functions/`. If the bad release also touched function code, follow the Cloud Functions section below.

#### Cloud Functions rollback (gcloud)

Cloud Functions v2 runs on **Cloud Run**, which keeps every revision and lets you redirect traffic to an older one without redeploying:

```bash
# 1. List recent revisions for the function you want to roll back
gcloud run revisions list --service=imageHostingLibrary --region=us-central1 --project=aep-orchestration-lab --limit=10

# 2. Send 100% of traffic to the previous revision (no redeploy needed)
gcloud run services update-traffic imageHostingLibrary \
  --region=us-central1 --project=aep-orchestration-lab \
  --to-revisions=imagehostinglibrary-00042-abc=100

# 3. Verify the X-Build-Sha header now matches the older revision
curl -fsSI "https://aep-orchestration-lab.web.app/api/image-hosting/library?cb=$(date +%s)&sandbox=prod" | rg -i "^x-build-"
```

Each Cloud Run revision corresponds to one `firebase deploy --only functions` run; the revision name (`imagehostinglibrary-NNNNN-xxx`) is opaque to git. The way you know **which** older revision corresponds to **which** git SHA is the `X-Build-Sha` header you've been collecting via `npm run deploy:status` — capture the SHA of every successful deploy somewhere your team can search (chat, ticket, deploy log) and cross-reference at rollback time.

> If you need to roll back to a SHA that's older than any retained Cloud Run revision (default retention is generous but not infinite), the path is: `git checkout <sha>` → `AEP_PRODUCTION_DEPLOY_OVERRIDE=1 firebase deploy --only functions`. Document and reconcile every emergency override.

### Quick rollback decision tree

| Symptom | Action |
|---------|--------|
| User reports "the page looks wrong / a feature is gone" but you don't know yet whether it's stale-edge or stale-origin | `npm run deploy:status` first. If Drift shows nothing, do the `?cb=` probe from [Diagnosing a stale deploy](#diagnosing-a-stale-deploy-edge-cache-or-parallel-agent-overwrite). |
| Stale-edge cache (`?cb=` shows newer ETag than canonical) | Trigger an edge invalidation: `firebase deploy --only hosting`. No git changes needed. |
| Stale origin (`/version.json` shows a SHA that doesn't match the latest commit you intended to ship) | Pull, re-sync, redeploy from a clean tree (Phase C). The version stamp on the next deploy will confirm the fix. |
| The latest deploy itself is broken and you need to revert | Hosting console rollback (UI) for `web/`-only regressions; gcloud `update-traffic --to-revisions` for `functions/`-only regressions; both for combined regressions. |
| You need to roll back to a commit older than any retained revision | `git checkout <sha>` + `AEP_PRODUCTION_DEPLOY_OVERRIDE=1 firebase deploy --only functions,hosting`. Document and reconcile the override. |

### Optional: in-page version pill

A future enhancement (not yet wired) is a small "v 13e9449" pill in the dashboard topbar that fetches `/version.json` and links to the GitHub commit URL on click. The data is already live — the stamp file's `commitUrl` field is a ready-made `https://github.com/.../commit/<sha>` link. Wiring is one small `<script>` block in `home.css` / a shared topbar partial.

---

## Things you must never do

| Rule | Why |
|------|-----|
| **Don't hardcode colors in CSS or inline styles** | Breaks dark mode. Use `var(--dash-*)` tokens. |
| **Don't skip the early-paint script in `<head>`** | Users see a bright flash before dark mode applies. |
| **Don't load `aep-theme.css` before `home.css`** | Dark overrides won't have the right specificity. |
| **Don't use `prefers-color-scheme`** | We use explicit user-chosen themes via localStorage, not OS preference. |
| **Don't add new CSS frameworks** | The project is vanilla CSS by design. |
| **Don't commit `.env` files or credentials** | They are gitignored. Never `git add --force` them. |
| **Don't production-deploy outside exact clean `main`** | The predeploy gate blocks feature branches, ahead/behind branches, failed fetches, tracked changes, and untracked files under Firebase deploy roots. Use preview channels for feature work. |
| **Don't deploy hosting from a workspace where another agent or session is also editing in parallel without re-running Phase C first** | This is the most common way Phase C gets violated in practice. Two agents finish their work, both push, both deploy in alternation — and whichever deploys last from a workspace that hasn't pulled the other's commit silently reverts those changes on the live site. Git history stays linear and clean; nothing in `git log` reveals the regression. The `curl -fsSI "<url>?cb=$(date +%s)"` probe in [Diagnosing a stale deploy (edge cache or parallel-agent overwrite)](#diagnosing-a-stale-deploy-edge-cache-or-parallel-agent-overwrite) is the post-mortem tool when this happens. |
| **Don't production-deploy a feature branch** | Merge it through the protected PR workflow or publish it to an expiring preview channel. |
| **Don't `git push --force` to `main`** | Destroys teammate commits irrecoverably. If your push is rejected, pull/rebase from `origin/main` and try again. |
| **Don't change the `us-central1` region** without updating both `functions/index.js` and every entry in `firebase.json` | Mismatched regions cause 404s on `/api/*` calls. |
| **Don't edit `firestore.rules` to allow client reads/writes** | All Firestore access goes through Admin SDK in functions. |
| **Don't hardcode the Firebase project ID** in JS/HTML | Use relative paths for API calls (`/api/...`). The project ID only appears in `.firebaserc`. |
| **Don't delete or rename `home-dashboard-concierge`** | This body class gates the entire token system. |
| **Don't add `<body>` without the dashboard shell** (sidebar + main wrap) | The sidebar nav and theme toggle won't render. |
| **Don't delete `journey-arbitration.html` or `journey-arbitration-v2.html` (must remain redirect stubs to v3), `journey-arbitration-v3.*`, `the-anatomy-of-a-decision-v19-1.html`, `journey-arbitration-v2-iframe-bridge.css`, `ajo-pipeline-industry-labels.js`, `ajo-pipeline-industry-apply.js`, or their nav wiring** without a deliberate replacement | Breaks hosted `/profile-viewer/journey-arbitration.html` (bookmark URL), `/profile-viewer/journey-arbitration-v2.html`, or `/profile-viewer/journey-arbitration-v3.html`; CI runs `npm run verify:profile-viewer-routes` to catch this. **Do not** restore `ajo-decisioning-pipeline-v8-demo.html` (retired with v2). |
| **Don't resurrect `decisioning-overview-v2.html`** (file, nav entry, or `decisioningOverviewV2` Global values hide-key) | The page was hard-deleted on Apr 28, 2026 by explicit product decision. The route verifier (`npm run verify:profile-viewer-routes`) asserts it stays gone and CI fails if it is reintroduced. |
| **Don't resurrect `experimentation-overview.html`** (file, nav entry, or `experimentationOverview` Global values hide-key) | The page was retired because it is no longer used. The route verifier (`npm run verify:profile-viewer-routes`) asserts it stays gone and CI fails if it is reintroduced. |
| **Don't resurrect `experimentation-visualiser.html` or its page-specific assets** | The in-development visualiser was retired because it is no longer used. The route verifier asserts the files, nav item, and hide-key stay absent. |
| **Don't resurrect `content-decision-live.html` or its root redirect** | The simple Content Decision page was retired; use `content-decision-live-edge.html`. The route verifier asserts the page, nav item, and root redirect stay absent while preserving the Edge route. |

---

## Quick checklist for every PR

- [ ] Tested in **light mode** — all text readable, all backgrounds correct
- [ ] Tested in **dark mode** — same checks
- [ ] No hardcoded color hex values in new CSS (only `var(--dash-*)`)
- [ ] Early-paint script present in any new HTML page's `<head>`
- [ ] `aep-theme.css` loaded **last** among stylesheets
- [ ] Body has class `home-dashboard-concierge` (for profile-viewer pages)
- [ ] No `.env` or credential files staged
- [ ] New API routes added to both `functions/index.js` and `firebase.json`
- [ ] `firebase.json` rewrites use `"region": "us-central1"`
- [ ] If you edited **`web/profile-viewer/`**: `npm run verify:profile-viewer-routes` passes (preserved Decisioning routes — see [Preserved Decisioning Profile Viewer routes](#preserved-decisioning-profile-viewer-routes)); `npm run verify:demo-env-strip` passes (required — skips [non-site-clone exceptions](#exceptions-not-site-clone)); `npm run verify:env-bar-versions` when env bar manifest changed
- [ ] If you touched a **site-clone lab demo** (env strip / drawer): [Shared env bar](#shared-env-bar--do-not-break) + [Shared profile drawer](#shared-profile-drawer--do-not-break) — no inline `#profileDrawer` / Tags markup
- [ ] **Phase A** sync ran before substantive edits (`git fetch origin` → `git status` → `git pull --ff-only origin main` if behind, then re-`git status` to confirm `up to date`)
- [ ] **Phase B** sync ran immediately before `git push` (re-fetched, re-`git status`, re-integrated via `git pull --ff-only` / `git pull --rebase` if a teammate had pushed)
- [ ] **Phase C** production deploy runs from clean `main`, exactly matching freshly fetched `origin/main`, with no untracked files under deploy roots
- [ ] Feature-branch Hosting tests use `npm run deploy:preview -- <channel-name>`; production waits for PR validation and merge

---

## EDS Quickstart submodule

The **EDS Demo Creator (in development)** entry under the **Demos** sidebar is a
React + Adobe React Spectrum SPA vendored from a fork of Kasper Van Eeghem's
private `vaneeghemk/eds-quickstart` Adobe I/O App Builder project.

- **Fork**: [`adampadobe/eds-quickstart`](https://github.com/adampadobe/eds-quickstart) (our customisations live on `main`).
- **Submodule path**: [`tools/eds-quickstart/`](tools/eds-quickstart/) — outside `web/` so Firebase Hosting never serves source files.
- **Built static output** (committed): `web/profile-viewer/eds-quickstart/{index.html,static/js/main.<hash>.js}`.
- **Wrapper page**: [`web/profile-viewer/eds-quickstart.html`](web/profile-viewer/eds-quickstart.html) — iframes the SPA inside the lab dashboard shell.
- **Build**: `npm run build:eds-quickstart` (initialises submodule on first run, runs the fork's webpack 5 standalone config, rsyncs `dist/` → `web/profile-viewer/eds-quickstart/`).
- **Clone behaviour**: the optional source submodule uses `update = none`, so recursive clones used by the Claude marketplace do not require access to the fork. `npm run build:eds-quickstart` explicitly opts into checking it out when a developer needs to rebuild the committed static output.
- **GitHub PAT (Repository cleanup)**: deleting a repo via the app’s GitHub API requires a **classic** token that includes **`delete_repo`** as well as **`repo`** (see in-app Settings / Repository cleanup guidance).
- **Upstream-promotion workflow**: read [`docs/EDS_QUICKSTART_INTEGRATION.md`](docs/EDS_QUICKSTART_INTEGRATION.md) before merging upstream changes from `vaneeghemk` into our fork.

The fork adds an extra wizard step that injects Adobe Launch (Tags) and/or
Adobe Web SDK (alloy.js) script tags into every newly-created EDS site's
`head.html` via the GitHub Contents API, using the lab's existing
`tagsReactorProxy` (`/api/tags/reactor`) and `eventDatastreamsProxy`
(`/api/events/datastreams`) Cloud Functions. **Do not push the fork's `main`
back to `vaneeghemk/eds-quickstart`** — the upstream push URL inside the
submodule is set to a no-push dummy as a safety net.

---

## Further reading

- `docs/demo-env-strip-standard.md` — common demo bar, drawer, generation and optional integration ownership; cross-link to **Decisioning mount zones** in CONTRIBUTING
- `docs/profile-viewer-modal-migration-audit.md` — shared profile drawer migration and stable ids
- `docs/AJO_CONTENT_TEMPLATE_API.md` — AJO HTML content templates: bearer auth, correct `Content-Type`, `/api/aep` and MCP notes
- `docs/COLLEAGUE_PROFILE_VIEWER.md` — local Express setup, auth, sandbox selection
- `docs/FIREBASE_STANDALONE_DEPLOY.md` — full deploy walkthrough with secrets
- `docs/DECISIONING_APIS.md` — Adobe Experience Decisioning API reference
- `docs/EDGE_TESTING.md` — Edge Network / Web SDK testing
- `docs/EDS_QUICKSTART_INTEGRATION.md` — fork+submodule model, upstream promotion, AEP wiring
- `aep-prototypes/README.md` — vendored prototype overview
