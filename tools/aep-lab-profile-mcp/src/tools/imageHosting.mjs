import * as z from 'zod';
import { assertSandboxAllowed } from '../auth.mjs';
import { writeAuditLog } from '../auditLog.mjs';
import { getRequestKeyId } from '../requestContext.mjs';
import { imageHostingRequest } from '../labApiClient.mjs';
import { fromLabApi, toolError } from './helpers.mjs';

export function registerImageHostingTools(server) {
  const paging = {
    cursor: z.string().max(4096).optional().describe('Returned nextCursor; follow every page for complete results'),
    limit: z.number().int().min(1).max(100).optional(),
  };
  const folder = z.string().max(700).optional().describe('Exact library-relative folder, e.g. logo; omit for workspace root');
  const requestKey = z.string().regex(/^[A-Za-z0-9._:-]{8,120}$/);
  const id = z.string().regex(/^[a-f0-9-]{36}$/);
  const confirmation = {
    preview_id: id.optional(), preview_token: z.string().regex(/^[a-f0-9]{64}$/).optional(),
    confirmed: z.boolean().optional(), confirmed_workspace: z.string().optional(), idempotency_key: requestKey.optional(),
  };
  const publishBatchItems = z.array(z.object({
    stage_id: id,
    filename: z.string().min(1).max(240).optional(),
    folder,
    on_conflict: z.enum(['error', 'version']).optional(),
  })).min(1).max(20);
  const publishBatchReceipts = z.array(z.object({
    preview_id: id,
    preview_token: z.string().regex(/^[a-f0-9]{64}$/),
  })).min(1).max(20);
  function register(name, title, description, inputSchema, action) {
    server.registerTool(name, { title, description, inputSchema: { sandbox: z.string(), ...inputSchema } }, async ({ sandbox, ...input }) => {
      const access = assertSandboxAllowed(sandbox);
      if (!access.ok) return toolError(access.message, { allowedSandboxes: access.allowedSandboxes });
      const result = await imageHostingRequest({ sandbox: access.sandbox, action, ...input });
      writeAuditLog({ keyId: getRequestKeyId(), tool: name, sandbox: access.sandbox,
        result: result.ok && result.data?.ok !== false ? 'ok' : 'error' });
      if (result.ok && result.data?.ok === false) return toolError(result.data.error || 'Image Hosting operation did not succeed.', result.data);
      return fromLabApi(result, { sandbox: access.sandbox });
    });
  }
  register('lab_image_library_list', 'Browse current published files and folders',
    'Read the owned Image Hosting workspace library, recursively beneath an optional folder. Returns stored paths, file types/sizes, stable relative CDN URLs and folder nodes including empty folders. Follow nextCursor even when a page has no files; ancestor folders can repeat across pages. Does not list My drive, brand scrapes, customer-package revisions or alter files.',
    { folder, ...paging }, 'image-library-list');
  register('lab_image_backup_create', 'Back up the complete published workspace',
    'Queues the same private full-workspace snapshot shown in the Image Hosting UI, with a customer/backup name. Includes every published file, nested paths and empty folders; does not change active assets or RTDB branding. Requires the colleague to request/confirm this named backup and confirmed:true. Use a fresh idempotency_key per intended backup; reuse only for that identical request. Queued is not complete. After timeout inspect lab_image_backup_status with the original key, never start another backup automatically.',
    { name: z.string().min(1).max(100), confirmed: z.literal(true), idempotency_key: requestKey }, 'image-backup-create');
  register('lab_image_backup_list', 'List Image Hosting backups',
    'Read the same private backups as the UI, including historical named customer image backups, state, timestamps, file counts and progress. Lists newest first; follow nextCursor for all backups and match customer names client-side. Names may be duplicated: use an exact ID, never guess. These are image-library snapshots, not the separate image-plus-branding customer-package revisions. Foreign-workspace legacy records are labelled, not made restorable.',
    paging, 'image-backup-list');
  register('lab_image_backup_status', 'Read backup progress or recover its original request',
    'Read a backup by exact backup_id or the idempotency_key from lab_image_backup_create. Reports queue/scan/copy/finalization, verified counts, elapsed time, measured estimate when available, worker warnings and failures. Queued/running never means complete. This read does not restart jobs or replay mutations. A missing original request is not permission to create another backup.',
    { backup_id: id.optional(), idempotency_key: requestKey.optional() }, 'image-backup-status');
  register('lab_image_backup_browse', 'Browse a saved backup directory',
    'Read folders/files from one completed full-owned-workspace Image Hosting backup. Includes recorded empty folders and optional private 15-minute signed preview URLs; never uses current live folders. Follow nextCursor for the full selected subtree. Old snapshots cannot recover empty folders never recorded. Read-only: does not restore anything. Select exact backup ID from lab_image_backup_list; do not confuse it with customer-package revisions.',
    { backup_id: id, folder, ...paging, include_previews: z.boolean().optional() }, 'image-backup-browse');
  register('lab_image_backup_restore', 'Preview or confirm full workspace restoration',
    'DESTRUCTIVE when confirmed. First omit confirmed and supply exact backup_id to preview complete workspace replacement, including extra-file/folder deletion. Follow preview pages with preview_id/cursor. Show counts, warnings and exact workspace/backup to the colleague; legacy backups cannot restore empty folders never recorded. Only after explicit confirmation submit the returned preview_id, preview_token, confirmed:true, confirmed_workspace and a fresh idempotency_key. Worker rechecks generations, saves a verified recovery backup before active writes, then restores/prunes/verifies. Branding is untouched. Queued is not complete; inspect lab_image_operation_status using the original ID/key after a timeout. Never automatically replay uncertain work.',
    { backup_id: id.optional(), preview_id: id.optional(), preview_token: z.string().regex(/^[a-f0-9]{64}$/).optional(),
      confirmed: z.boolean().optional(), confirmed_workspace: z.string().optional(), idempotency_key: requestKey.optional(), ...paging }, 'image-backup-restore');
  register('lab_image_folder_create', 'Preview or create a published workspace folder',
    'First supply the exact lowercase library-relative folder path and review the workspace/path preview. After explicit confirmation, repeat with confirmed:true, the exact confirmation phrase and confirmed_workspace. Folder names allow lowercase letters, numbers, dots, underscores and hyphens; create parent folders first. This creates a public empty-folder marker, not a file. Existing folders are not overwritten.',
    { folder: z.string().min(1).max(700), confirmed: z.boolean().optional(),
      confirmation: z.string().max(500).optional(), confirmed_workspace: z.string().optional() }, 'image-folder-create');
  register('lab_image_operation_status', 'Inspect a durable Image Hosting operation',
    'Read the original restore/publish/replace/rename operation by exact operation_id or original idempotency_key. Does not replay, resume or restart writes. Queued/running/uncertain are not complete. Inspect recoveryBackupId and the active library on uncertainty; completion verification is historical at completedAt, not a claim about later edits.',
    { operation_id: z.string().regex(/^[a-f0-9]{64}$/).optional(), idempotency_key: requestKey.optional() }, 'image-operation-status');
  register('lab_image_upload', 'Privately transfer and process UI-supported attachments',
    'Private staging only, never publishes. Matches UI modes: keep_filename:false/default accepts images or ZIP image entries; true also accepts other file types. convert_to_png defaults true: shared UI Sharp resize <=1024px/PNG, GIF preserved; false keeps original bytes. Animated non-GIF conversion is rejected rather than losing frames. Small attachments: files:[{name,base64,content_type?}] (1 MiB/file, 20/call). Larger: file_name, content_type, exact size (0-32 MiB), sha256 -> a private 15-minute signed multipart POST. An attachment-capable client sends the original binary using returned fields (file last), then calls this tool with upload_id only; repeat that read to recover finalization results, not the binary upload. Remote MCP cannot read local paths or fetch arbitrary URLs. Do not copy large base64 into model context; disclose unavailable client transfer. ZIPs flatten supported image leaves, skip hidden/non-images, limit 200 images/100 MiB expansion. Returns per-file stage IDs, private previews, processing/errors. A partial batch is not complete. Use lab_image_publish or lab_image_replace only after reviewing their separate previews.',
    { files: z.array(z.object({ name: z.string().min(1).max(240), base64: z.string().max(Math.floor(1.4 * 1024 * 1024)), content_type: z.string().max(200).optional() })).min(1).max(20).optional(),
      file_name: z.string().min(1).max(240).optional(), content_type: z.string().max(200).optional(),
      size: z.number().int().min(0).max(32 * 1024 * 1024).optional(), sha256: z.string().regex(/^[a-f0-9]{64}$/).optional(),
      upload_id: id.optional(), keep_filename: z.boolean().optional(), convert_to_png: z.boolean().optional() }, 'image-upload');
  register('lab_image_publish', 'Preview or publish a staged file at a new CDN path',
    'First supply stage_id and optional filename, existing folder (empty string=root), and on_conflict:error|version. Previews the UI-derived/sanitized filename, actual output type/bytes and CDN URL, with no active writes. PNG conversion is selected at upload. Publication is create-only: existing logo variants are not deleted, and exact collisions require version/name choice or separate replacement. Auto-derived folders may be created by the new file. Show preview to the colleague. After explicit publication confirmation send ONLY preview_id, preview_token, confirmed:true, confirmed_workspace and a fresh idempotency_key. Inspect lab_image_operation_status until verified complete; never replay an uncertain write. Branding is untouched.',
    { stage_id: id.optional(), filename: z.string().min(1).max(240).optional(), folder,
      on_conflict: z.enum(['error', 'version']).optional(), ...confirmation }, 'image-publish');
  register('lab_image_publish_batch_preview', 'Preview a batch of staged file publications',
    'Creates hash-bound, create-only previews for 1-20 staged files and returns every destination, CDN URL and exact batch confirmation phrase. This does not publish active files. If any item fails, no batch confirmation is issued; fix the listed items and preview a fresh batch.',
    { items: publishBatchItems }, 'image-publish-batch-preview');
  register('lab_image_publish_batch_apply', 'Publish a confirmed batch of staged files',
    'Queues each item from one unchanged batch preview as an independent durable Image Hosting operation. Requires the exact batch_id, every preview_id/token, exact confirmation phrase and confirmed_workspace. Partial results are possible; inspect every operation. If the response is uncertain, repeat only with the same batch_id and exact preview list so completed submissions are not duplicated.',
    { batch_id: id, items: publishBatchReceipts, confirmation: z.string().min(1).max(100),
      confirmed: z.literal(true), confirmed_workspace: z.string() }, 'image-publish-batch-apply');
  register('lab_image_replace', 'Preview or replace bytes without changing the CDN URL',
    'First supply exact existing rel_path and private stage_id. Prefer convert_to_png:false while staging a replacement unless a resized/converted upload is intended. Previews conversion into the target image format; rejects animation loss. Non-image replacement retains extension/type. Binds target generation/metadata and staged hash. A full workspace recovery backup is verified before replacement, then Storage and public CDN bytes/type/cache/inline delivery are checked. After explicit confirmation send ONLY preview_id, preview_token, confirmed:true, confirmed_workspace and a fresh idempotency_key. CDN path remains identical, but external consumer caches can lag. Status/recovery uses lab_image_operation_status; never replay uncertain work. No branding or other active file changes.',
    { stage_id: id.optional(), rel_path: z.string().max(700).optional(), ...confirmation }, 'image-replace');
  register('lab_image_rename', 'Preview or physically rename a published file',
    'First supply exact rel_path and a new_name in the same folder, keeping the original extension. Shows old/new CDN URLs. Destination must not exist; bytes/HTTP metadata are preserved, source and destination are generation-guarded, and a verified full recovery snapshot is saved first. The destination is publicly verified before deleting the source, then old-path 404 is checked. Existing demo references are NOT updated. After explicit confirmation send ONLY preview_id, preview_token, confirmed:true, confirmed_workspace and a fresh idempotency_key. Use lab_image_operation_status after timeout; a partial copy/delete is uncertain, not success, and must not be replayed automatically.',
    { rel_path: z.string().max(700).optional(), new_name: z.string().min(1).max(180).optional(), ...confirmation }, 'image-rename');
}
