import { createHash } from 'node:crypto';
import * as z from 'zod';

import { writeAuditLog } from '../auditLog.mjs';
import { createFireflyApiClient } from '../fireflyApiClient.mjs';
import { getRequestKeyId } from '../requestContext.mjs';
import { assertSandboxAllowed } from '../auth.mjs';
import { imageHostingRequest } from '../labApiClient.mjs';
import { getFireflyJob, saveFireflyJob } from '../fireflyJobStore.mjs';
import { jsonResult, toolError } from './helpers.mjs';

const ASPECT_RATIOS = ['auto', '1:1', '4:3', '3:4', '16:9', '9:16'];
const VIDEO_SIZES = ['1920x1080', '1280x720', '960x540', '1080x1920', '720x1280', '540x960', '1080x1080', '720x720', '540x540'];
const CAMERA_MOTIONS = ['camera pan left', 'camera pan right', 'camera zoom in', 'camera zoom out', 'camera tilt up', 'camera tilt down', 'camera locked down', 'camera handheld'];
const PROMPT_STYLES = ['anime', '3d', 'fantasy', 'cinematic', 'claymation', 'line art', 'stop motion', '2d', 'vector art', 'black and white'];
const SHOT_ANGLES = ['aerial shot', 'eye_level shot', 'high angle shot', 'low angle shot', 'top-down shot'];
const SHOT_SIZES = ['close-up shot', 'extreme close-up', 'medium shot', 'long shot', 'extreme long shot'];
const KEYFRAME_HOSTS = ['amazonaws.com', 'windows.net', 'dropboxusercontent.com', 'storage.googleapis.com', 'firebasestorage.googleapis.com'];
const IMAGE_EXTENSIONS = Object.freeze({
  'image/avif': 'avif',
  'image/bmp': 'bmp',
  'image/gif': 'gif',
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/svg+xml': 'svg',
  'image/webp': 'webp',
  'image/x-icon': 'ico',
});
const trustedMediaUrlSchema = z.string().url().max(2083).refine((rawUrl) => {
  try {
    const parsed = new URL(rawUrl);
    const host = parsed.hostname.toLowerCase();
    return parsed.protocol === 'https:' && KEYFRAME_HOSTS.some((suffix) => host === suffix || host.endsWith(`.${suffix}`));
  } catch {
    return false;
  }
}, 'Media URL must use HTTPS on an Adobe-supported storage domain');
const generateSchema = {
  prompt: z.string().trim().min(1).max(1024).describe('The image prompt. Do not include credentials or personal data.'),
  aspect_ratio: z.enum(ASPECT_RATIOS).optional().describe('Output aspect ratio; default auto.'),
};
const videoGenerateSchema = {
  prompt: z.string().trim().min(1).max(1024).describe('Prompt for one five-second video. Do not include credentials or personal data.'),
  size: z.enum(VIDEO_SIZES).optional().describe('Output dimensions; default 1920x1080.'),
  bit_rate_factor: z.number().int().min(0).max(63).optional().describe('Encoding constant-rate factor; default 18. Adobe suggests 17-23.'),
  seed: z.number().int().min(0).max(4294967295).optional().describe('Optional single deterministic seed.'),
  camera_motion: z.enum(CAMERA_MOTIONS).optional(),
  prompt_style: z.enum(PROMPT_STYLES).optional(),
  shot_angle: z.enum(SHOT_ANGLES).optional(),
  shot_size: z.enum(SHOT_SIZES).optional(),
  start_frame_url: trustedMediaUrlSchema.optional().describe('Optional HTTPS pre-signed first-frame URL on an Adobe-supported storage domain.'),
  end_frame_url: trustedMediaUrlSchema.optional().describe('Optional HTTPS pre-signed final-frame URL on an Adobe-supported storage domain.'),
};
const localeSchema = z.string().regex(/^[a-z]{2,3}-(?:[A-Z]{2}|\d{3})$/).describe('BCP-47 locale such as en-US or es-419');
const speechSchema = {
  text: z.string().trim().min(1).max(20000).describe('Plain-text script. Do not include credentials or sensitive personal data.'),
  voice_id: z.string().trim().min(1).max(200),
  locale_code: localeSchema.optional().describe('Default en-US'),
  output_media_type: z.literal('audio/wav').optional(),
};
const mediaSchema = {
  media_kind: z.enum(['audio', 'video']),
  source_url: trustedMediaUrlSchema.describe('Pre-signed input media URL on supported cloud storage'),
  media_type: z.enum(['audio/mp3', 'audio/wav', 'audio/aac', 'video/mp4', 'video/quicktime']),
};
const transcribeSchema = {
  ...mediaSchema,
  target_locale_codes: z.array(localeSchema).min(1).max(5).optional(),
  captions_format: z.literal('srt').optional(),
};
const dubSchema = {
  ...mediaSchema,
  target_locale_codes: z.array(localeSchema).min(1).max(5),
  lip_sync: z.boolean().optional().describe('Video only; default false'),
};

function canonicalRequest({ prompt, aspect_ratio = 'auto' }) {
  return { prompt: String(prompt).trim(), aspect_ratio };
}
function preflight(request) {
  const canonical = canonicalRequest(request);
  const preflightId = createHash('sha256')
    .update(JSON.stringify({ version: 1, operation: 'firefly_image5_generate', ...canonical }))
    .digest('hex');
  return {
    request: canonical,
    preflight_id: preflightId,
    confirmation: `GENERATE FIREFLY IMAGE ${preflightId.slice(0, 12).toUpperCase()}`,
  };
}

function canonicalVideoRequest({
  prompt,
  size = '1920x1080',
  bit_rate_factor = 18,
  seed,
  camera_motion,
  prompt_style,
  shot_angle,
  shot_size,
  start_frame_url,
  end_frame_url,
}) {
  return {
    prompt: String(prompt).trim(),
    size,
    bit_rate_factor,
    ...(seed === undefined ? {} : { seed }),
    ...(camera_motion ? { camera_motion } : {}),
    ...(prompt_style ? { prompt_style } : {}),
    ...(shot_angle ? { shot_angle } : {}),
    ...(shot_size ? { shot_size } : {}),
    ...(start_frame_url ? { start_frame_url } : {}),
    ...(end_frame_url ? { end_frame_url } : {}),
  };
}

function videoPreflight(request) {
  const canonical = canonicalVideoRequest(request);
  const preflightId = createHash('sha256')
    .update(JSON.stringify({ version: 1, operation: 'firefly_video1_generate', ...canonical }))
    .digest('hex');
  return {
    request: canonical,
    preflight_id: preflightId,
    confirmation: `GENERATE FIREFLY VIDEO ${preflightId.slice(0, 12).toUpperCase()}`,
  };
}

function validateMediaKind(request) {
  if (!String(request.media_type).startsWith(`${request.media_kind}/`)) {
    throw new Error(`media_type must match media_kind ${request.media_kind}`);
  }
  if (request.lip_sync && request.media_kind !== 'video') throw new Error('lip_sync is supported only for video input');
}

function governedPreflight(operation, phrase, request) {
  const canonical = Object.fromEntries(Object.entries(request).filter(([, value]) => value !== undefined));
  const preflightId = createHash('sha256')
    .update(JSON.stringify({ version: 1, operation, ...canonical }))
    .digest('hex');
  return {
    request: canonical,
    preflight_id: preflightId,
    confirmation: `${phrase} ${preflightId.slice(0, 12).toUpperCase()}`,
  };
}

function jobIdFromUrl(rawUrl) {
  try {
    return decodeURIComponent(new URL(rawUrl).pathname.split('/').filter(Boolean).at(-1) || 'unknown');
  } catch {
    return 'unknown';
  }
}

function fireflyError(error) {
  return toolError(error?.message || 'Adobe Firefly request failed');
}

async function rememberJob(job, jobStore, keyId) {
  if (!job?.job_id || !job?.status_url) return null;
  try {
    return await jobStore.save(job, keyId);
  } catch (error) {
    return { tracking_warning: String(error.message || error) };
  }
}

function labResponse(response, label) {
  if (!response?.ok || response.data?.ok === false) {
    throw new Error(response?.error || response?.data?.error || `${label} failed.`);
  }
  return response.data || {};
}

function signedUploadUrl(rawUrl) {
  let parsed;
  try { parsed = new URL(rawUrl); } catch { throw new Error('Image Hosting returned an invalid private transfer URL.'); }
  const host = parsed.hostname.toLowerCase();
  const trusted = host === 'storage.googleapis.com' || host.endsWith('.storage.googleapis.com')
    || host === 'firebasestorage.googleapis.com';
  if (parsed.protocol !== 'https:' || !trusted) throw new Error('Image Hosting returned an untrusted private transfer URL.');
  return parsed.toString();
}

async function stageFireflyOutput({ sandbox, filename, contentType, bytes, fetchImpl = fetch }) {
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const transferResult = await imageHostingRequest({
    sandbox,
    action: 'image-upload',
    file_name: filename,
    content_type: contentType,
    size: bytes.length,
    sha256,
    keep_filename: true,
    convert_to_png: false,
  });
  const transfer = labResponse(transferResult, 'Image Hosting private upload initialization');
  if (transfer.status !== 'awaiting-transfer' || !transfer.uploadId || !transfer.transfer?.url || !transfer.transfer?.fields) {
    throw new Error('Image Hosting did not return a valid private transfer receipt.');
  }

  const form = new FormData();
  for (const [key, value] of Object.entries(transfer.transfer.fields)) form.append(key, String(value));
  form.append('file', new Blob([bytes], { type: 'application/octet-stream' }), filename);
  let uploadResponse;
  try {
    uploadResponse = await fetchImpl(signedUploadUrl(transfer.transfer.url), {
      method: 'POST',
      body: form,
      redirect: 'error',
      signal: AbortSignal.timeout(30_000),
    });
  } catch {
    throw new Error('Private Image Hosting transfer failed. Inspect the original upload receipt; do not generate or download another image automatically.');
  }
  if (!uploadResponse.ok) throw new Error(`Private Image Hosting transfer failed (HTTP ${uploadResponse.status}).`);

  const finalized = labResponse(await imageHostingRequest({
    sandbox,
    action: 'image-upload',
    upload_id: transfer.uploadId,
  }), 'Image Hosting transfer finalization');
  if (finalized.status !== 'ready' || finalized.items?.length !== 1 || finalized.errors?.length) {
    throw new Error(finalized.errors?.[0]?.error || 'Private Image Hosting staging did not verify the transferred image.');
  }
  return finalized.items[0];
}

function outputFilename(jobId, outputIndex, contentType) {
  const extension = IMAGE_EXTENSIONS[contentType];
  if (!extension) throw new Error(`Unsupported Firefly image content type: ${contentType}`);
  const safeId = String(jobId).replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '').slice(-80) || 'job';
  return `firefly-${safeId}-${outputIndex + 1}.${extension}`;
}

/** Register governed Firefly image, video, speech, transcription, and dubbing workflows. */
export function registerFireflyTools(mcpServer, {
  client = createFireflyApiClient(),
  jobStore = { save: saveFireflyJob, get: getFireflyJob },
  fetchImpl = fetch,
} = {}) {
  mcpServer.registerTool('lab_firefly_capabilities', {
    title: 'Inspect Adobe Firefly capabilities',
    description: 'Shows enabled Firefly image, video, speech, transcription, and dubbing operations plus server readiness without exposing credentials.',
    inputSchema: {},
  }, async () => jsonResult({ ok: true, firefly: client.capabilities() }));

  mcpServer.registerTool('lab_firefly_generate_preview', {
    title: 'Preview a Firefly Image 5 generation',
    description: 'Validates one text-to-image request without consuming Firefly credits. Returns a SHA-256 preflight ID and exact confirmation phrase.',
    inputSchema: generateSchema,
  }, async (params) => jsonResult({ ok: true, operation: 'firefly_image5_generate', ...preflight(params), billable: false }));

  mcpServer.registerTool('lab_firefly_generate_apply', {
    title: 'Submit a previewed Firefly Image 5 generation',
    description: 'Submits exactly one unchanged previewed request. This is billable and non-idempotent, is never retried automatically, and requires the preflight ID plus exact confirmation.',
    inputSchema: {
      ...generateSchema,
      preflight_id: z.string().length(64),
      confirmation: z.string().min(1),
    },
  }, async (params) => {
    const expected = preflight(params);
    if (params.preflight_id !== expected.preflight_id || params.confirmation !== expected.confirmation) {
      return toolError('Firefly generation confirmation did not match the unchanged preview', {
        expected_preflight_id: expected.preflight_id,
        expected_confirmation: expected.confirmation,
      });
    }
    writeAuditLog({ keyId: getRequestKeyId(), tool: 'lab_firefly_generate_apply', preflightId: expected.preflight_id });
    try {
      const job = await client.submitGenerate(expected.request);
      const tracking = await rememberJob(job, jobStore, getRequestKeyId());
      return jsonResult({
        ok: true,
        submitted: true,
        billable: true,
        job,
        ...(tracking?.tracking_warning ? { tracking_warning: tracking.tracking_warning } : {}),
        next_step: 'Call lab_firefly_job_status with job.status_url until the status is succeeded or failed.',
      });
    } catch (error) { return fireflyError(error); }
  });

  mcpServer.registerTool('lab_firefly_generate_video_preview', {
    title: 'Preview a Firefly Video generation',
    description: 'Validates and hash-binds one five-second text-to-video or keyframe-guided request without consuming Firefly credits. Returns the exact confirmation phrase required for submission.',
    inputSchema: videoGenerateSchema,
  }, async (params) => jsonResult({
    ok: true,
    operation: 'firefly_video1_generate',
    ...videoPreflight(params),
    billable: false,
    duration_seconds: 5,
  }));

  mcpServer.registerTool('lab_firefly_generate_video_apply', {
    title: 'Submit a previewed Firefly Video generation',
    description: 'Submits exactly one unchanged five-second video request. This is billable and non-idempotent, is never retried automatically, and requires the preflight ID plus exact confirmation.',
    inputSchema: {
      ...videoGenerateSchema,
      preflight_id: z.string().length(64),
      confirmation: z.string().min(1),
    },
  }, async (params) => {
    const expected = videoPreflight(params);
    if (params.preflight_id !== expected.preflight_id || params.confirmation !== expected.confirmation) {
      return toolError('Firefly video generation confirmation did not match the unchanged preview', {
        expected_preflight_id: expected.preflight_id,
        expected_confirmation: expected.confirmation,
      });
    }
    writeAuditLog({ keyId: getRequestKeyId(), tool: 'lab_firefly_generate_video_apply', preflightId: expected.preflight_id });
    try {
      const job = await client.submitVideoGenerate(expected.request);
      const tracking = await rememberJob(job, jobStore, getRequestKeyId());
      return jsonResult({
        ok: true,
        submitted: true,
        billable: true,
        duration_seconds: 5,
        job,
        ...(tracking?.tracking_warning ? { tracking_warning: tracking.tracking_warning } : {}),
        next_step: 'Call lab_firefly_job_status with job.status_url until the status is succeeded or failed.',
      });
    } catch (error) { return fireflyError(error); }
  });

  mcpServer.registerTool('lab_firefly_audio_voice_list', {
    title: 'List Firefly speech voices',
    description: 'Reads the bounded Adobe Firefly stock voice catalog for selecting a voice ID. No generation or credits are consumed.',
    inputSchema: {},
  }, async () => {
    try { return jsonResult({ ok: true, voices: await client.listAudioVoices() }); }
    catch (error) { return fireflyError(error); }
  });

  mcpServer.registerTool('lab_firefly_audio_speech_preview', {
    title: 'Preview Firefly text to speech',
    description: 'Validates and hash-binds a Text to Speech request without submitting it or consuming credits.',
    inputSchema: speechSchema,
  }, async (params) => jsonResult({
    ok: true,
    operation: 'firefly_audio_generate_speech',
    ...governedPreflight('firefly_audio_generate_speech', 'GENERATE FIREFLY SPEECH', {
      text: String(params.text).trim(), voice_id: params.voice_id,
      locale_code: params.locale_code || 'en-US', output_media_type: params.output_media_type || 'audio/wav',
    }),
    billable: false,
  }));

  mcpServer.registerTool('lab_firefly_audio_speech_apply', {
    title: 'Submit previewed Firefly text to speech',
    description: 'Submits one unchanged billable Text to Speech request without automatic retry. Requires the preview ID and exact confirmation.',
    inputSchema: { ...speechSchema, preflight_id: z.string().length(64), confirmation: z.string().min(1) },
  }, async (params) => {
    const expected = governedPreflight('firefly_audio_generate_speech', 'GENERATE FIREFLY SPEECH', {
      text: String(params.text).trim(), voice_id: params.voice_id,
      locale_code: params.locale_code || 'en-US', output_media_type: params.output_media_type || 'audio/wav',
    });
    if (params.preflight_id !== expected.preflight_id || params.confirmation !== expected.confirmation) {
      return toolError('Firefly speech confirmation did not match the unchanged preview', { expected_preflight_id: expected.preflight_id, expected_confirmation: expected.confirmation });
    }
    writeAuditLog({ keyId: getRequestKeyId(), tool: 'lab_firefly_audio_speech_apply', preflightId: expected.preflight_id });
    try {
      const job = await client.submitSpeech(expected.request);
      const tracking = await rememberJob(job, jobStore, getRequestKeyId());
      return jsonResult({ ok: true, submitted: true, billable: true, job,
        ...(tracking?.tracking_warning ? { tracking_warning: tracking.tracking_warning } : {}),
        next_step: 'Call lab_firefly_job_status with job.status_url.' });
    }
    catch (error) { return fireflyError(error); }
  });

  mcpServer.registerTool('lab_firefly_audio_transcribe_preview', {
    title: 'Preview Firefly transcription',
    description: 'Validates and hash-binds one audio/video transcription, optional translation, and SRT captions request without submitting it.',
    inputSchema: transcribeSchema,
  }, async (params) => {
    try {
      validateMediaKind(params);
      return jsonResult({ ok: true, operation: 'firefly_audio_transcribe', ...governedPreflight('firefly_audio_transcribe', 'TRANSCRIBE FIREFLY MEDIA', params), billable: false });
    } catch (error) { return fireflyError(error); }
  });

  mcpServer.registerTool('lab_firefly_audio_transcribe_apply', {
    title: 'Submit previewed Firefly transcription',
    description: 'Submits one unchanged billable transcription request without automatic retry. Requires the preview ID and exact confirmation.',
    inputSchema: { ...transcribeSchema, preflight_id: z.string().length(64), confirmation: z.string().min(1) },
  }, async (params) => {
    try {
      validateMediaKind(params);
      const request = Object.fromEntries(Object.entries(params).filter(([key, value]) => !['preflight_id', 'confirmation'].includes(key) && value !== undefined));
      const expected = governedPreflight('firefly_audio_transcribe', 'TRANSCRIBE FIREFLY MEDIA', request);
      if (params.preflight_id !== expected.preflight_id || params.confirmation !== expected.confirmation) return toolError('Firefly transcription confirmation did not match the unchanged preview', { expected_preflight_id: expected.preflight_id, expected_confirmation: expected.confirmation });
      writeAuditLog({ keyId: getRequestKeyId(), tool: 'lab_firefly_audio_transcribe_apply', preflightId: expected.preflight_id });
      const job = await client.submitTranscribe(expected.request);
      const tracking = await rememberJob(job, jobStore, getRequestKeyId());
      return jsonResult({ ok: true, submitted: true, billable: true, job,
        ...(tracking?.tracking_warning ? { tracking_warning: tracking.tracking_warning } : {}),
        next_step: 'Call lab_firefly_job_status with job.status_url.' });
    } catch (error) { return fireflyError(error); }
  });

  mcpServer.registerTool('lab_firefly_audio_dub_preview', {
    title: 'Preview Firefly dubbing',
    description: 'Validates and hash-binds one audio/video dubbing request with optional video lip sync without submitting it.',
    inputSchema: dubSchema,
  }, async (params) => {
    try {
      validateMediaKind(params);
      return jsonResult({ ok: true, operation: 'firefly_audio_dub', ...governedPreflight('firefly_audio_dub', 'DUB FIREFLY MEDIA', { ...params, lip_sync: params.lip_sync || false }), billable: false });
    } catch (error) { return fireflyError(error); }
  });

  mcpServer.registerTool('lab_firefly_audio_dub_apply', {
    title: 'Submit previewed Firefly dubbing',
    description: 'Submits one unchanged billable dub without automatic retry. Requires the preview ID and exact confirmation.',
    inputSchema: { ...dubSchema, preflight_id: z.string().length(64), confirmation: z.string().min(1) },
  }, async (params) => {
    try {
      validateMediaKind(params);
      const request = Object.fromEntries(Object.entries({ ...params, lip_sync: params.lip_sync || false }).filter(([key, value]) => !['preflight_id', 'confirmation'].includes(key) && value !== undefined));
      const expected = governedPreflight('firefly_audio_dub', 'DUB FIREFLY MEDIA', request);
      if (params.preflight_id !== expected.preflight_id || params.confirmation !== expected.confirmation) return toolError('Firefly dubbing confirmation did not match the unchanged preview', { expected_preflight_id: expected.preflight_id, expected_confirmation: expected.confirmation });
      writeAuditLog({ keyId: getRequestKeyId(), tool: 'lab_firefly_audio_dub_apply', preflightId: expected.preflight_id });
      const job = await client.submitDub(expected.request);
      const tracking = await rememberJob(job, jobStore, getRequestKeyId());
      return jsonResult({ ok: true, submitted: true, billable: true, job,
        ...(tracking?.tracking_warning ? { tracking_warning: tracking.tracking_warning } : {}),
        next_step: 'Call lab_firefly_job_status with job.status_url.' });
    } catch (error) { return fireflyError(error); }
  });

  mcpServer.registerTool('lab_firefly_job_status', {
    title: 'Check a Firefly job',
    description: 'Checks one Adobe-provided Firefly image, video, speech, transcription, or dubbing status URL and returns current status and output URLs.',
    inputSchema: { status_url: z.string().url().max(2048) },
  }, async ({ status_url }) => {
    writeAuditLog({ keyId: getRequestKeyId(), tool: 'lab_firefly_job_status' });
    try {
      const job = await client.getJobStatus(status_url);
      return jsonResult({
        ok: true,
        job,
        ...(status_url.startsWith('https://firefly-api.adobe.io/') ? { cancel_confirmation: `CANCEL FIREFLY JOB ${job.job_id}` } : {}),
      });
    } catch (error) { return fireflyError(error); }
  });

  mcpServer.registerTool('lab_firefly_job_get', {
    title: 'Check a Firefly job by ID',
    description: 'Looks up a job submitted through this MCP for the current user-scoped key, then fetches fresh Adobe status and output URLs. Does not accept a URL or access another principal’s job.',
    inputSchema: { job_id: z.string().trim().min(1).max(512) },
  }, async ({ job_id }) => {
    writeAuditLog({ keyId: getRequestKeyId(), tool: 'lab_firefly_job_get', jobId: job_id });
    try {
      const saved = await jobStore.get(job_id, getRequestKeyId());
      const job = await client.getJobStatus(saved.statusUrl);
      return jsonResult({
        ok: true,
        job,
        ...(saved.statusUrl.startsWith('https://firefly-api.adobe.io/') ? { cancel_confirmation: `CANCEL FIREFLY JOB ${job.job_id}` } : {}),
      });
    } catch (error) { return fireflyError(error); }
  });

  mcpServer.registerTool('lab_firefly_publish_preview', {
    title: 'Stage Firefly images and preview library publication',
    description: 'For 1-5 Firefly image job IDs submitted through this MCP, reads fresh Adobe status, downloads each successful image server-to-server (32 MiB maximum), stages it privately in the owned Image Hosting workspace, and returns one create-only batch preview. No public asset changes occur. Requires the user-scoped key that submitted the jobs and an allowed workspace sandbox. Review every destination, then use lab_image_publish_batch_apply only after explicit confirmation.',
    inputSchema: {
      sandbox: z.string(),
      jobs: z.array(z.object({
        job_id: z.string().trim().min(1).max(512),
        output_index: z.number().int().min(0).max(20).optional(),
        filename: z.string().min(1).max(240).optional(),
        folder: z.string().max(700).optional(),
        on_conflict: z.enum(['error', 'version']).optional(),
      })).min(1).max(5),
    },
  }, async ({ sandbox, jobs }) => {
    const access = assertSandboxAllowed(sandbox);
    if (!access.ok) return toolError(access.message, { allowedSandboxes: access.allowedSandboxes });
    const seen = new Set();
    const stagedItems = [];
    const results = [];
    for (let index = 0; index < jobs.length; index += 1) {
      const request = jobs[index];
      const identity = `${request.job_id}:${request.output_index || 0}`;
      if (seen.has(identity)) {
        results.push({ index, ok: false, job_id: request.job_id, error: 'Duplicate job/output index in this batch.' });
        continue;
      }
      seen.add(identity);
      try {
        const saved = await jobStore.get(request.job_id, getRequestKeyId());
        const job = await client.getJobStatus(saved.statusUrl);
        if (job.status !== 'succeeded') throw new Error(`Firefly job is ${job.status}; only succeeded image jobs can be published.`);
        const outputIndex = request.output_index || 0;
        const outputUrl = job.output_urls[outputIndex];
        if (!outputUrl) throw new Error(`Firefly job has no output at index ${outputIndex}.`);
        const output = await client.downloadImageOutput(outputUrl);
        const filename = request.filename || outputFilename(request.job_id, outputIndex, output.content_type);
        const staged = await stageFireflyOutput({
          sandbox: access.sandbox,
          filename,
          contentType: output.content_type,
          bytes: output.bytes,
          fetchImpl,
        });
        stagedItems.push({
          stage_id: staged.stageId,
          ...(request.filename ? { filename: request.filename } : {}),
          ...(request.folder === undefined ? {} : { folder: request.folder }),
          ...(request.on_conflict === undefined ? {} : { on_conflict: request.on_conflict }),
        });
        results.push({ index, ok: true, job_id: request.job_id, output_index: outputIndex,
          filename, size: output.size, content_type: output.content_type, stage: staged });
      } catch (error) {
        results.push({ index, ok: false, job_id: request.job_id, error: String(error.message || error) });
      }
    }

    if (results.some((item) => !item.ok)) {
      return jsonResult({
        ok: false,
        status: stagedItems.length ? 'partial' : 'failed',
        sandbox: access.sandbox,
        results,
        next_step: 'No batch publication preview was created. Reuse successful stage IDs with lab_image_publish_batch_preview; inspect failures before downloading or staging again.',
      });
    }

    try {
      const response = await imageHostingRequest({
        sandbox: access.sandbox,
        action: 'image-publish-batch-preview',
        items: stagedItems,
      });
      if (!response.ok) throw new Error(response.error || 'Image Hosting batch preview failed.');
      return jsonResult({
        ...(response.data || {}),
        firefly_jobs: results,
        next_step: 'Review every CDN destination and required_confirmation. After explicit confirmation, call lab_image_publish_batch_apply with this batch_id and every preview_id/token.',
      });
    } catch (error) { return fireflyError(error); }
  });

  mcpServer.registerTool('lab_firefly_job_cancel', {
    title: 'Cancel a Firefly generation job',
    description: 'Cancels one submitted Firefly job through its Adobe-provided cancel URL. Requires exact confirmation: CANCEL FIREFLY JOB <job-id>.',
    inputSchema: {
      cancel_url: z.string().url().max(2048),
      confirmation: z.string().min(1).max(500),
    },
  }, async ({ cancel_url, confirmation }) => {
    const jobId = jobIdFromUrl(cancel_url);
    const expected = `CANCEL FIREFLY JOB ${jobId}`;
    if (confirmation !== expected) return toolError('Firefly cancellation confirmation did not match', { expected_confirmation: expected });
    writeAuditLog({ keyId: getRequestKeyId(), tool: 'lab_firefly_job_cancel', jobId });
    try {
      const result = await client.cancelJob(cancel_url);
      return jsonResult({ ok: true, ...result });
    } catch (error) { return fireflyError(error); }
  });
}
