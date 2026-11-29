# Colleague Profile Viewer (kirkside-bit/cursor)

The folder **`aep-prototypes/`** is a vendored copy of [kirkside-bit/cursor](https://github.com/kirkside-bit/cursor.git) (nested `.git` removed so you can commit it in **AEP-Orchestration-Lab**).

The piece you run for **AEP Profile Viewer** is:

**`aep-prototypes/AEP Profile/03 Profile Viewer/`**

It is a **Node.js + Express** app. It calls Adobe **directly** from the server using OAuth credentials (same pattern as Firebase **`aepProxy`**, but with many more routes than we expose in Cloud Functions). It does **not** use `POST /api/aep` today.

## Adobe auth (shared with this repo’s Python lab)

The Profile Viewer’s Node **`00 Adobe Auth`** now loads credentials in the **same order of preference** as **`adobe_ims_auth`** / **`proxy_server.py`**:

1. **`~/.config/adobe-ims/credentials.env`** (global default — recommended)
2. **`.env`** at the **AEP-Orchestration-Lab repo root** (next to `aep-prototypes/`, `functions/`, `web/`)
3. **`aep-prototypes/AEP Profile/00 Adobe Auth/.env`** (overrides root)
4. **`.env`** in the **current working directory** when you start the server (e.g. `03 Profile Viewer/.env`)
5. **`ADOBE_CREDENTIALS_FILE`** if set (path to a `KEY=value` file)

Later sources override earlier keys for the same variable.

**Org id:** use either **`ADOBE_ORG_ID`** (Node + Python) or **`ADOBE_IMS_ORG`** (Firebase secret name) — both are accepted for **`x-gw-ims-org-id`**.

**Sandbox:** set **`ADOBE_SANDBOX_NAME=apalmer`** in whichever file you use (same as you use for Python / mental model for Platform).

You do **not** need a duplicate **`.env`** under **`00 Adobe Auth/`** if your **`~/.config/adobe-ims/credentials.env`** (or repo root **`.env`**) already has the same `ADOBE_*` keys.

### Optional: explicit file only for Profile Viewer

Copy **`00 Adobe Auth/.env.example`** → **`00 Adobe Auth/.env`** only when you want overrides without touching the global file.

### Test auth

```bash
cd aep-prototypes/AEP Profile/00 Adobe Auth
npm run test-auth
```

## Run Profile Viewer locally

From repo root:

```bash
npm run profile-viewer
```

Or manually:

```bash
cd aep-prototypes/AEP Profile/03 Profile Viewer
npm install   # first time
npm start
```

Open **http://localhost:3333/home.html**

The sidebar **Home** page offers workflow links for profiles and events, Snowflake, live Decisioning, and customer demos. Sandbox-backed links appear when Adobe sandbox mode is selected; the links do not grant access or verify sandbox permissions.

### Global sandbox (browser)

Use **Global values** in the sidebar (**`global-settings.html`**) to load sandboxes from AEP and pick one. The choice is stored as **`localStorage['aepGlobalSandboxName']`** and reused on Profile Viewer, Data viewer, Audience, and Profile generation. On Firebase Hosting, the list is loaded via **`POST /api/aep`**; locally it uses **`/api/sandboxes`** if the proxy path is unavailable.
The selector rejects malformed, repeated or excessive pages and tries its existing fallback rather than silently displaying incomplete results.

The Firebase `/api/sandboxes` implementation does not follow redirects when calling Adobe or a configured upstream sandbox-list service. An invalid successful upstream response is reported as an error rather than as an empty list. This does not add caller authentication to sandbox listing or `/api/aep`.

Firebase Schema Viewer registry reads reject redirects; registry-list pagination follows only links for the same Adobe Platform schema collection, treats `_page.next` as an opaque `start` cursor, and rejects unexpected links and incomplete cyclic pagination.
Dataset inventory rejects redirects and uses Catalog's numeric `start`/`limit` pagination rather than following continuation URLs. Invalid responses and incomplete pagination fail explicitly rather than returning a partial inventory.
Firebase Schema Viewer batch, audience and preview requests also reject Adobe redirects. If preview creation returns a redirect, check Adobe before retrying because the outcome may be unknown. These protections do not add caller authentication.
CP/TUI schema preflight and CP catalog-plan preparation use the existing `/api/schema-viewer/registry` read instead of the generic proxy. That route's existing access policy is unchanged.

Profile generation logs phase durations on completed requests and major failures under `phaseDurationsMs`, keyed by authentication, connection lookup, optional identity lookup, schema validation, streaming, and optional geo mirror. These logs do not include profile values or credentials. A connection-store failure returns `CONNECTION_LOOKUP_FAILED` (HTTP 503) instead of reporting the sandbox as unconfigured; no profile is streamed in that case.

### Dark mode (browser)

Use **Dark mode** / **Light mode** at the bottom of the sidebar (or under **Appearance** on **Global values**). The choice is stored as **`localStorage['aepTheme']`** (`dark` or default light). A short script in the page `<head>` applies the class before paint to reduce flash.

The UI expects port **3333** (see server warning banner if you use another `PORT`).

## Decisioning lab link (sidebar)

Every dashboard page loads **`aep-lab-nav.js`**, which adds the maintained **Decisioning lab (Edge)** page to the sidebar. The older simple Content Decision page has been retired; use **`content-decision-live-edge.html`** instead.

## Relationship to Firebase Cloud Functions

| Piece | Role |
|-------|------|
| **`functions/` `aepProxy`** | Hosted **`POST /api/aep`** for the **Experience Decisioning** static pages under **`web/`** (IMS + `x-sandbox-name` + `platform.adobe.io`). |
| **Profile Viewer Express** | Full **REST surface** (`/api/profile`, Query Service, schema viewer, etc.) using **`.env`** on your machine (or your own Cloud Run deploy later). |

Putting the whole Express app inside **`firebase functions`** would be a large, separate project (bundle size, timeouts, many routes). The practical split is: **Firebase** for the decisioning lab static UI + **`aepProxy`**; **Node locally** (or Cloud Run) for the Profile Viewer.

## Main lab menu

**`web/index.html`** links to the Profile Viewer home for local testing.

## Updating from upstream

```bash
git clone https://github.com/kirkside-bit/cursor.git /tmp/cursor-upstream
# Compare and merge selected paths into aep-prototypes/
```

Re-apply **`aep-lab-nav.js`** and **`</body>` script tags** if you replace HTML from upstream.
