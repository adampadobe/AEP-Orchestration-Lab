# Lab feeds API

`GET /api/lab/feeds/tech-news` and `GET /api/lab/feeds/adobe-releases`
read Firestore-cached data only; requests do not start a refresh.

```json
{
  "feedId": "tech-news",
  "items": [
    {
      "relevance": 0.9,
      "category": "CRM",
      "competitors": ["Salesforce"],
      "products": [],
      "headline": "Example headline",
      "soWhat": "A concise explanation of its relevance.",
      "sourceUrl": "https://example.com/article",
      "publishedAt": "2026-11-21T10:00:00.000Z",
      "demoableInLab": false,
      "id": "<64-hex sha256 of sourceUrl>",
      "votes": { "up": 3, "down": 0 }
    }
  ],
  "meta": {
    "fetchedAt": "2026-11-22T10:00:00.000Z",
    "source": "live",
    "lastRunStatus": "success"
  }
}
```

`items` are sorted newest first and `soWhat` contains at most 25 words.
Strings are untrusted: render them as text and validate links before use.
`sourceUrl` and `publishedAt` come from the fetched source, not the model;
when a release supplies only a month, `publishedAt` is `YYYY-MM` rather than
inventing a day. For AdobeDocs, an explicit last-update date may be used when
provided rather than a publication date.
The model's `demoableInLab` is a suggestion, not proof that a demo exists.

`meta.source` is `live` after a recent successful or partial run, `stale`
when the last run failed, is overdue (older than twice its schedule
interval), or was partial without refreshing anything because every
classification it attempted failed or was deferred, and `fallback` with an
empty list before the first run. A `live` feed can still report
`lastRunStatus: "partial"`; the home page then shows "Live · some sources
failed". `fetchedAt` is the latest attempted run, not necessarily the
age of every item. `lastRunStatus` is `not-run`, `success`, `partial`, or
`failed`. A 503 indicates the cache could not be read; it is not an empty
successful feed. Unknown feeds return 404 and other methods return 405.
Responses have `Cache-Control: public, max-age=60, must-revalidate` and an
ETag; `If-None-Match` can return 304.

## Operation

Schedules run the news feed every two hours and releases daily. Gemini Flash
classifies only newly observed URLs and changed AdobeDocs revisions; invalid
model output is rejected. Source data is treated as untrusted input.
Classifications below the relevance threshold remain hidden. Failed
classifications can be retried on a later run. A daily UTC cap counts attempts,
including failed attempts. Items beyond the cap are recorded as `deferred` and
picked up on a later run; reaching the cap does not make a run partial. Runs
with source or classification errors are reported as partial. When Gemini
returns 429 (`RESOURCE_EXHAUSTED`), the item is retried after 20 s and then
40 s, with at most 120 s of backoff per run. If the limit persists, the run
stops, records the remaining new items as `deferred` with a single
`Classification deferred: Gemini rate-limited` error, and leaves them for the
next run instead of failing each one. Gemini does not
echo source metadata: `sourceUrl` and `publishedAt` are always taken from the
source. Harmless drift is repaired rather than rejected: summaries over 25
words, headlines over 300 characters and lists over 20 entries or with entries
over 100 characters are trimmed. Genuinely invalid output is rejected and the
failing field is named in the run's `errors`. A
Firestore lease prevents overlapping refreshes. The initial result appears
only after a scheduled run; deployment does not execute one.

`labFeedConfig/{feedId}` is seeded on first run, never overwritten by the
service, and may be edited by an authorized Firestore administrator. Stored
sources that no longer exist in code are skipped, so retiring a source (for
example `venturebeat`) does not break refreshes. A retired source with a
replacement is substituted in stored configs: `martech` now reads as `sap`
(SAP's first-party newsroom feed), because martech.org's Cloudflare edge
answers Cloud Functions egress with HTTP 429 although it serves other
clients. Raise other changed defaults, such as `dailyCap`, in the stored
document too:

```json
{
  "sources": ["techcrunch", "verge", "cmswire", "sap", "salesforce", "microsoft", "google"],
  "watchlist": ["Salesforce", "Oracle", "SAP", "Braze", "Twilio Segment", "Bloomreach", "Optimizely", "Contentsquare", "HubSpot", "Microsoft", "Google"],
  "threshold": 0.6,
  "promptVersion": "1",
  "dailyCap": 100
}
```

The releases defaults select `aep`, `ajo`, `cja`, `target`, `aem`,
`genstudio`, `adobeBlog` and `adobeNewsroom`, threshold 0.5 and cap 30.
Adobe blog and newsroom entries come from Adobe's first-party CaaS
collection API because the blog's advertised RSS endpoint returns 404.
The collection is bounded to 5,000 cards and fails explicitly if that
limit is reached, rather than silently presenting a truncated selection.
Sources are curated IDs in
`functions/labFeedsService.js`, not arbitrary URLs; adding a new URL requires a
reviewed code change to protect server-side fetches. Individual publishers can
also block or rate-limit fetches.

`labFeeds/{feedId}/items/{sha256-of-source-url}` holds classifications with
`expiresAt`. A Firestore TTL policy on the `items` collection group's
`expiresAt` field deletes expired items; the read endpoint also filters them. Latest run
counts, source status, errors, budget, and lease state are stored in
`labFeeds/{feedId}`; each run replaces `lastRun` whole, so per-source entries
from earlier runs do not linger.

## Homepage product releases

`GET /api/release-notes/summary` is the structured product panel, not the AI-classified
news feed. Product names, source URLs and ordering are defined in
`functions/releaseNotesProducts.js`; the daily feed shares its release-source URLs.
Coverage includes AEP, Real-Time CDP, AJO (Journeys, Orchestrated Campaigns,
Decisioning and non-duplicated other updates), CJA, Campaign v8 Web UI, Brand
Concierge, Brand Visibility, Target, AEM as a Cloud Service, and GenStudio for
Performance Marketing. Brand Visibility reads its official `abv.adobe.com` changelog.

The existing daily `labAdobeReleasesRefresh` schedule refreshes both the structured
snapshot and the AI feed independently; a failure in one does not prevent the other
from running. `releaseNotesSummaryWeeklyRefresh` is retained as a safety job. A
partial or failed structured refresh persists its health and then fails the scheduled
invocation visibly. No new scheduler or model is required. Deploying Hosting alone
does not enable these backend changes: the affected functions are
`releaseNotesSummary`, `releaseNotesSummaryWeeklyRefresh`, `labAdobeReleasesRefresh`,
and `labFeeds` (the latter shares the corrected source registry).

Structured snapshots live in `releaseNotesSummaryCache/current-v3`. Each product
has independently dated `releases`, a `status` (`current`, `stale`, or `unavailable`),
and `lastSuccessAt`. A source's dated release is not the time it was fetched.
`meta` exposes `lastAttemptAt`, `lastSuccessAt` (the last fully successful check),
`lastScheduledAt`, `lastRunStatus`, per-source errors, and an estimated
`nextRefreshAt`. `overdue` means a check or recorded background run is over 48 hours
old. Before the first background run, its state is explicitly unverified rather
than reported as healthy. A manual check does not reset background-run age.

Failed or unparseable sources retain last-known-good releases without borrowing
bundled highlights. A failed source without a prior snapshot is `unavailable`, with
an unknown count, not zero. Storage errors return 502 rather than a successful
fallback. Normal requests use a 24-hour snapshot cache; an expired/missing cache or
`?refresh=1` refreshes the official sources. The browser checks the endpoint every
30 minutes while visible and retains an explicit warning after a failed request.

The default view follows the current UTC month, including year rollover. Each
product shows that month's entries or clearly labelled latest-known older entries;
an older source is never relabelled as current-month release content. Multiple
dated entries within a month are combined. Exact future availability dates and
explicit coming-soon entries are marked **Upcoming**, never GA. A month-only date
does not invent a release day. Historical source snapshots are retained (up to 24
dated entries per product); the bundled May/June snapshots remain separate,
explicitly archived views. Historical coverage can be incomplete.

Focused checks:

```bash
node --test functions/test/releaseNotesMarkdownParser.test.cjs functions/test/releaseNotesSummaryService.test.cjs functions/test/labFeedsService.test.cjs
node scripts/test-home-release-summary-browser.cjs
npm run verify:profile-viewer-routes
```

## Feedback

`POST /api/lab/feeds/{feedId}/feedback` with
`Authorization: Bearer <Firebase ID token>` and body
`{"id": "<item id>", "vote": "up" | "down" | "none"}` records one vote per
signed-in, approved, non-anonymous user and item (`none` withdraws it). It
returns `{ok, id, vote, votes: {up, down}}`; 400 for invalid input, 401/403
for auth failures, 404 for unknown feeds or items, and 503 otherwise.

Votes are stored at `labFeeds/{feedId}/feedback/{sha256(uid:itemId)}` with the
item headline and category only, and counted on the item document. Items whose
down-votes exceed up-votes by two or more are hidden from the read endpoint.
Each refresh passes up to 15 liked and 15 disliked headlines from the last 90
days to Gemini as `labFeedback`, so future classifications calibrate relevance
toward what lab users found useful. Already-classified items are not rescored.
