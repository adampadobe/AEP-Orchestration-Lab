# Image hosting bucket — `aep-orchestration-lab-brand-scrapes`

This bucket holds two kinds of content with different lifecycles:

| Prefix | Contents | Retention |
| --- | --- | --- |
| `scrapes/<sandbox>/<scrapeId>/record.json` and `…/versions/*.json` | Brand-scraper JSON payloads | Live objects use **GCS `customTime`** with lifecycle **14 days since `customTime`** (reset on each **Extend** in Brand scraper). Noncurrent versions deleted after 7 days. |
| `scrape-cache-images/<sandbox>/<scrapeId>/…` | Classified crawl images (Gemini vision step) | Live versions deleted after **3 days** (not extended — publish to Image hosting for long-lived URLs). |
| `scrapes/…/images/…` | **Legacy** classified image path (older uploads) | Purged by scheduled function after ~3 days; new uploads use `scrape-cache-images/`. |
| `<sandbox>/library/**` | Curated per-sandbox assets served at `/cdn/<sandbox>/<path>` | **Never expires.** Only deleted by explicit user actions (Delete button, ZIP restore with replace, or in-place card replacement). |
| `<sandbox>/library_backups/**` | Legacy/reserved public backup prefix; not used for customer packages | Never expires. Not private. |

Published library APIs and customer-package operations require an owned workspace and only accept its normalized sandbox slug. The Files explorer and new backups use that sandbox; private My drive and existing backups remain accessible without a workspace. Restore preview and restore refuse selections containing files from other sandboxes, including older multi-sandbox backups; select only your workspace files to restore them. A different sandbox selected in the global environment bar may therefore be denied by library consumers.

This restriction applies to authenticated management APIs, not public CDN or bucket URLs: published assets remain publicly readable.

Public `/cdn/` image URLs display inline in a browser; only the **Download**
action intentionally saves a file. CDN GET and HEAD responses use the image MIME
type and `Content-Disposition: inline`. For existing raster images with missing
or generic binary MIME metadata, the CDN infers the type from the stored extension
without changing the object or URL. Unknown formats remain binary; SVG requires
an explicit stored image MIME type. Rename, Move and Duplicate explicitly preserve
the image type, encoding, language and custom metadata during Storage copies,
with revalidation caching retained.

## Individual file actions

Click an image, its filename or its row in **Files** to select it and use
**Rename**, **Download** or **Duplicate** directly in its details panel or the
selection toolbar. A normal click selects that file only; checkboxes still allow
multiple selections and deselection. Rename and
Duplicate require a single file, and folders cannot be duplicated. Backups remain
read-only, with download and restore actions only.

For **Published library**, Rename changes the stored filename in the same folder,
updates its display/download name, and changes the `/cdn/` URL. The prompt warns
that existing links will stop working; update any consumers to the new URL.
Existing destinations are never overwritten. Files previously given display-only
names keep their stored path until explicitly renamed, even if the requested name
already matches the display name. Search matches both the display name and storage
path. In-place replacement and private backup/restore preserve display names.
ZIP exports and customer packages continue using exact storage paths.

**My drive** retains its existing private path-based rename behavior. Downloads
use the current filename in either location. Download starts a browser download;
the browser controls where it is saved.

Duplicate asks for an editable filename (with the original extension) and makes an
independent, byte-preserving server-side copy in the same folder. It never replaces
an existing destination or deletes the source. Published copies get a new CDN URL;
drive copies remain private. A conflict requires another name, not an automatic
overwrite. Moving a published file remains a separate path-changing operation.

Drag a file onto a folder tile or a folder in the left-hand tree to move it.
Drop onto a parent breadcrumb or the library/drive root to move it back out.
Published moves keep the stored filename and display name, but change the folder
in the CDN path; the old URL no longer serves that object, so update any consumers.
The details panel reveals the moved file and new URL. Private drive moves remain
private. Dropping an external image file onto an existing published image still
replaces that image in place; it is not a folder move. Cross-library/sandbox drags
are not supported, and destination collisions are reported without replacement.

The authenticated management endpoints are `POST /api/image-hosting/library/display-name`
and `/library/duplicate` (`sandbox`, `relPath`, `newName`), and
`POST /api/image-hosting/drive/duplicate` (`path`, `newName`). They retain the
existing workspace ownership and user-scoped write locks. The legacy
`/library/rename` endpoint changes paths for Rename, Move and upload placement;
filename changes also synchronize `displayName`. The display-name endpoint remains
available for metadata-only clients and resetting an old display name when the
stored filename already matches the requested name.

## Private backup progress

### MCP workspace backups and file preparation (requires Firebase and MCP release)

General and `/mcp/demo-prep` register `lab_image_library_list`,
`lab_image_backup_create`, `lab_image_backup_list`, `lab_image_backup_status` and
`lab_image_backup_browse`. They use the same owned workspace and private backup
records as this UI, including existing named snapshots, not the separate
customer-package revisions containing selected images and branding.

Library listing is recursive below an optional exact relative folder, with
bounded pages and folder nodes inferred from each page, including empty-folder
markers. Follow every `nextCursor`; ancestor folders can repeat. Backup listing
is newest-first and paginated; names need not be unique. Browse uses only a
completed saved snapshot, paginates folders and files together, and returns private
15-minute previews only when requested. A version 1 backup cannot recover empty
folders it did not record. Legacy multi-workspace backups are listed but are not
accepted by this full-owned-workspace browser.

Creation requires an explicit name, `confirmed:true` and a request-bound
`idempotency_key`. It queues the existing worker; it does not report copying as
complete. A durable private `backupRequests` receipt is created atomically with
the job so an exact resubmission returns the original job, while changed input
under the same key fails. Receipts survive deletion of a backup: an old request
never silently recreates deleted content. After a timeout, query status with
the original key rather than submitting a new backup. No active files or RTDB
settings are changed. Personal MCP keys/legacy enrolled IMS are independently
validated; Firebase callers must not be anonymous. Private My drive routes remain
Firebase-only.

`lab_image_backup_restore` previews whole-workspace replacement, including
deletions; only an explicit confirmation of the exact preview and workspace
queues the operation. The worker rechecks the preview, verifies a full recovery
snapshot and generation-guards writes and deletions. `lab_image_operation_status`
tracks the original key/operation and recovery backup; never replay an uncertain
operation. The operation has no atomic directory swap. A retained write lease
protects uncertain work until the worker has stopped.

`lab_image_upload` stages attachments privately. Auto mode accepts image files
and ZIP image entries; keep-filename mode also accepts other file types. ZIPs
flatten image filenames, skip hidden/non-image entries and are bounded to 200
images and 100 MiB expanded. PNG conversion uses the UI's 1024-pixel maximum;
GIF is preserved and other animated conversion is refused. Up to 20 files of
1 MiB each can be sent inline; larger files up to 32 MiB require a client capable
of uploading the exact bytes with the returned private signed multipart form.
Remote MCP servers cannot read a client's local filesystem path. Real Coworker
and Copilot attachment-transfer support is not yet verified.

Review a separate preview and explicitly confirm `lab_image_publish` (create
only), `lab_image_replace` (same CDN path), or `lab_image_rename` (new CDN path).
Replacement and rename save a full recovery backup first. PNG conversion and
collision safety do not silently delete existing logo variants; non-image files
retain their original type and extension on replacement. Check operation status
and public delivery; external caches may still lag. These operations do not alter
RTDB branding.

Source registration is not proof of live availability: release the changed
Firebase Functions and MCP service, publish the marketplace skill as applicable,
then refresh the client's catalog. No production image mutation is needed to
verify read-only discovery and existing-backup browsing.

**Back up now** queues a private snapshot; it does not mean file copying has
started. The dialog and Backups list distinguish **Queued**, **Scanning
libraries**, **Copying and verifying**, **Finalizing**, **Complete** and
**Failed**. Scanning reports discovered files and libraries; copying reports
verified file counts, percentage and bytes. Only Complete backups can be
downloaded or restored, including valid empty-library snapshots.

Backing up a workspace captures its entire published library: root images, all
nested image paths, and empty-folder markers. Version 2 manifests retain the
original image metadata and folder structure. Folder markers are copied and
verified but excluded from the displayed image count. Brand-scrape storage and
My drive are separate and are not included. The published-library sidebar
indents folders beneath their workspace and deeper folders beneath their parents.

Opening a backup shows its saved workspace folder, then the original nested
folders and image filenames, rather than a flat list of all images. The snapshot
sidebar and breadcrumbs navigate only that read-only backup, including empty
folders. `GET /api/image-hosting/backups/:id/files` keeps its paginated image
`items` and returns a `folders` array of workspace-prefixed paths on the first
page, derived from the entire saved manifest, including empty-folder markers.
Workspace roots remain visible even for a completely empty library. Older
snapshots can show folders inferred from saved image paths, but not empty folders
that were never recorded. Folder navigation does not change restore scope:
whole-library replacement remains the separate Restore action on the Backups list.

**Restore... on the Backups list replaces the whole active workspace library.**
The preview includes additions, overwrites, deletions and unchanged entries.
After confirmation, missing images/folders are recreated, changed images are
replaced at their original CDN paths, and active images/folders absent from the
backup are deleted. Restoring an empty backup empties the active library.
Other workspaces and brand-scrape storage are never touched. Existing version 1
backups remain restorable, but cannot recreate empty folders they never recorded;
the confirmation explains this limitation.

Before any active mutation, the server verifies the saved source objects and
saves a complete, verified **Before restore** recovery backup of the current
library, including empty folders. A full restore is bound to the preview's
workspace and current object generations/metadata; a changed inventory requires
a new preview. Writes/deletions use generation preconditions, restored copies
are verified before pruning extra files, and the final inventory must match the
backup. Storage has no atomic directory swap: an interrupted operation can leave
a partial restore. Errors report the saved recovery backup and require inspection
before retrying; the UI never retries destructive requests automatically.

The full-restore API uses `mode: "replace"`. Preview returns `previewToken` and
`workspace`; apply requires that token and `confirmedWorkspace`. File/sandbox
filters cannot accompany replacement. **Restore selected images** in an opened
snapshot remains a separate additive operation (`mode: "selected"` with `paths`):
it never prunes unrelated active files. Legacy callers omitting `mode` retain
their non-pruning behavior; they cannot accidentally initiate a whole replacement.

The worker records `phase`, `startedAt`, `copyStartedAt`, `updatedAt`,
`totalBytes`, `scannedSandboxes` and the existing file/byte counters.
`updatedAt` advances on inventory pages, verified copy batches and finalization;
it is worker activity, not the browser's last poll. The monitored job refreshes every
two seconds; failed status reads are shown explicitly and retried after five
seconds. Closing the dialog does not stop the server. Reopening Backups resumes
monitoring without creating a new backup.

Elapsed time includes the queue wait and freezes at completion/failure. An
approximate remaining copy time appears after at least five seconds of measured
copying and a completed batch, using completed-file throughput, never queue time.
Different file sizes and manifest finalization can change that estimate. Queue
waits, scanning and older workers without timing data do not get invented ETAs.

After two minutes queued, two minutes without a worker activity update, or an
expired worker lease, the UI explains that work may be delayed or interrupted
and suppresses stale estimates. These warnings do not mark a backup failed or
automatically restart/delete it. An administrator should inspect the
`imageHostingBackupWorker` Firestore trigger, delivery errors and function logs
before deciding whether recovery is necessary. This release requires Hosting,
`imageHostingPrivate` (queued records) and `imageHostingBackupWorker` (progress
updates); no live backup is retriggered by the UI.

The Firestore trigger can initialize the Functions SDK's named Firebase app
before invoking the worker. The worker must still initialize the **default**
Admin app before opening Firestore or Storage. Checking only whether *any* app
exists causes an `app/no-app` failure before claiming the backup, leaving it
queued while event delivery retries. Fixing worker startup lets normal delivery
retries proceed; it does not require creating or manually restarting a backup.

## Cloud customer packages

Image Hosting's **Cloud customer packages** panel and `/mcp/demo-prep` use the same authenticated `/api/lab/demo-assets` coordinator. They preserve exact `/cdn/<sandbox>/<path>` URLs; no folder rename or local ZIP is required. On first use, inspect and explicitly classify every visible file as customer-specific or shared. A saved package covers all selected paths, not just the five legacy logo/hero/mobile slots. Empty-folder markers and hidden bookkeeping are retained in place, not customer assets.

**Save customer** previews a named snapshot without changing live files or RTDB. **Prepare new customer** previews staged replacements (including new paths) and branding. **Preview restore** restores a saved complete revision and removes customer paths absent from it, never shared paths. Each switch first saves the outgoing files and branding. Confirm the outgoing name when unknown or disputed; review before/after previews, deletions and configuration before applying. Manual replacements retain unreplaced customer files, explicitly shown as **keep** in the preview.

Snapshots are immutable, scoped by principal/workspace/sandbox and stored in the **private** Demo Asset Library bucket `aep-orchestration-lab-demo-assets`, or `LAB_DEMO_ASSET_BACKUP_BUCKET`. Both legacy image revisions and customer packages use this same resolver. The project's advertised default Firebase Storage bucket does not exist and is not used:

| Prefix | Contents | Retention |
| --- | --- | --- |
| `demo-customer-backups/<scope>/<revision>/<exact-path>` | Complete, checksum-verified customer snapshots | Permanent; no automatic deletion |
| `demo-customer-staging/<scope>/…` | Upload and preview bytes | Previews/stage IDs expire after 15 minutes; daily `labDemoCustomerStagingCleanup` deletes blobs older than 24 hours |

**Deployment prerequisite:** verify this backup bucket has no public IAM binding and no client rule granting reads of these prefixes. The coordinator rejects using the public Image Hosting bucket as its backup bucket. Cache-Control is not an access-control mechanism. Signed image previews expire; never put them into email templates or RTDB. Firestore `labDemoCustomerScopes` (revisions/preflights/staging), `labDemoCustomerOperations` and `labDemoCustomerLocks` hold server-only metadata and recovery journals. Expired Firestore preview metadata is retained; blob cleanup does not delete saved revisions.

The nine snapshotted fields are `CoreDemoData.{name,shortName,slogan,url,customerLogo}`, `StaffPortal.Colour`, `CallCentre.industryId`, and `ExpAccelerator.{displayNameOverride,opportunityIndustry}`. Protected workspace ownership, credentials, profile IDs, endpoints and other sections are never included. New-customer preparation requires explicit keep/replace/clear for every existing nonempty branding field, so stale brand text is not silently carried over. A backup label does not rewrite the RTDB name; review both values if they disagree.

Limits: 200 visible library files / 100 MiB total; each staged PNG/JPEG/WebP/GIF/AVIF is at most 8 MiB, 40 million decoded pixels and 200 frames. Animation/original bytes are preserved. The target extension must match the actual format; convert explicitly if necessary. SVG uploads are not supported by the staging tool, but existing SVGs are backed up and restored unchanged. Chat transfer requires a client able to pass attachment bytes as base64; the remote MCP cannot read a local path.

Mutations require a verified lab principal and owned workspace; public image reads remain anonymous. Shared locks cover package operations, legacy Image Hosting mutations, MCP config writes and the Portal config-save route. RTDB compare-and-set and Storage generation preconditions reject stale changes. File publication is **not globally atomic**: downstream readers can briefly see a mixed set while files are replaced. Failures trigger rollback from the durable outgoing snapshot; ambiguous timeouts must be checked with `lab_demo_customer_operation`, not retried automatically. Explicit recovery has a five-minute safety delay and refuses to overwrite unknown external edits. Production applies verify Storage hashes, RTDB and public CDN bytes/deletions. A historical success may no longer be active: check `verified` / `isCurrentlyActive`. Email image proxies can still cache earlier images.

ZIP download/restore remains a separate, image-only compatibility workflow, not a customer package or branding restore. It now fails on partial restore errors, but is not transactionally recoverable; prefer cloud packages.

## Bucket settings

- **Uniform bucket-level access**: enabled (locked).
- **Public read**: `allUsers:objectViewer` IAM binding so
  `https://storage.googleapis.com/<bucket>/<path>` and the
  `/cdn/**` function proxy both resolve without signed URLs.
- **Object versioning**: enabled. Overwriting or deleting an object
  keeps the previous bytes as a noncurrent version, retained per the
  lifecycle rule below. This gives point-in-time rollback for library
  content and protects against accidental replacement via the
  drag-drop UX.

## Lifecycle JSON

See repo file `docs/image-hosting-lifecycle.json` (scrape-cache-images 3d; scrapes JSON `daysSinceCustomTime` 14d; library rules unchanged).

**Rule 3 explained.** `numNewerVersions: 2` deletes any noncurrent
version that has 2+ newer versions of the same object. In practice
that means every object is allowed **one noncurrent version plus the
current one** — i.e. max 2 generations on disk at any time. Replace a
`logo.png` and yesterday's bytes are retained; replace it again
tomorrow and the oldest copy is collected.

## Reproducing the config

```bash
gsutil uniformbucketlevelaccess set on gs://aep-orchestration-lab-brand-scrapes
gsutil iam ch allUsers:objectViewer gs://aep-orchestration-lab-brand-scrapes
gsutil versioning set on gs://aep-orchestration-lab-brand-scrapes
gsutil lifecycle set ./docs/image-hosting-lifecycle.json \
  gs://aep-orchestration-lab-brand-scrapes
```

## Tuning the retained version count

Raise `numNewerVersions` if you want more rollback history (e.g. `3`
keeps two previous versions per object). Trade-off is storage cost —
with logo-sized assets (a few hundred KB each) even `5` is trivial.

## Inspecting versions

```bash
# All generations of a specific object:
gsutil ls -a gs://aep-orchestration-lab-brand-scrapes/apalmer/library/logo/logo.png

# Restore a specific previous generation to current:
gsutil cp "gs://…/logo.png#<generation>" gs://…/logo.png
```
