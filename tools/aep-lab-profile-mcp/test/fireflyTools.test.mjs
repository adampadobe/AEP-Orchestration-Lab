import assert from 'node:assert/strict';
import test from 'node:test';

import { registerFireflyTools } from '../src/tools/fireflyTools.mjs';
import { requestContext } from '../src/requestContext.mjs';

function recorder(client, options = {}) {
  const tools = new Map();
  registerFireflyTools({
    registerTool(name, definition, handler) { tools.set(name, { definition, handler }); },
  }, { client, ...options });
  return tools;
}

function body(result) {
  return JSON.parse(result.content[0].text);
}

test('registers the focused Firefly generation lifecycle', () => {
  const tools = recorder({});
  assert.deepEqual([...tools.keys()], [
    'lab_firefly_capabilities',
    'lab_firefly_generate_preview',
    'lab_firefly_generate_apply',
    'lab_firefly_generate_video_preview',
    'lab_firefly_generate_video_apply',
    'lab_firefly_audio_voice_list',
    'lab_firefly_audio_speech_preview',
    'lab_firefly_audio_speech_apply',
    'lab_firefly_audio_transcribe_preview',
    'lab_firefly_audio_transcribe_apply',
    'lab_firefly_audio_dub_preview',
    'lab_firefly_audio_dub_apply',
    'lab_firefly_job_status',
    'lab_firefly_job_get',
    'lab_firefly_publish_preview',
    'lab_firefly_job_cancel',
  ]);
});

test('audio previews bind exact requests and applies submit only after matching confirmation', async () => {
  const submissions = [];
  const tools = recorder({
    submitSpeech: async (request) => { submissions.push(['speech', request]); return { job_id: 'speech-1' }; },
    submitTranscribe: async (request) => { submissions.push(['transcribe', request]); return { job_id: 'transcribe-1' }; },
    submitDub: async (request) => { submissions.push(['dub', request]); return { job_id: 'dub-1' }; },
  });
  const speechRequest = { text: 'Welcome to the resort', voice_id: 'voice-1' };
  const speechPreview = body(await tools.get('lab_firefly_audio_speech_preview').handler(speechRequest));
  assert.match(speechPreview.confirmation, /^GENERATE FIREFLY SPEECH /);
  const rejected = await tools.get('lab_firefly_audio_speech_apply').handler({
    ...speechRequest, preflight_id: speechPreview.preflight_id, confirmation: 'yes',
  });
  assert.equal(rejected.isError, true);
  assert.equal(submissions.length, 0);
  await tools.get('lab_firefly_audio_speech_apply').handler({
    ...speechRequest, preflight_id: speechPreview.preflight_id, confirmation: speechPreview.confirmation,
  });

  const transcribeRequest = {
    media_kind: 'audio', source_url: 'https://demo.storage.googleapis.com/input.mp3',
    media_type: 'audio/mp3', target_locale_codes: ['es-419'], captions_format: 'srt',
  };
  const transcribePreview = body(await tools.get('lab_firefly_audio_transcribe_preview').handler(transcribeRequest));
  await tools.get('lab_firefly_audio_transcribe_apply').handler({
    ...transcribeRequest, preflight_id: transcribePreview.preflight_id, confirmation: transcribePreview.confirmation,
  });

  const dubRequest = {
    media_kind: 'video', source_url: 'https://demo.windows.net/input.mp4',
    media_type: 'video/mp4', target_locale_codes: ['fr-FR'], lip_sync: true,
  };
  const dubPreview = body(await tools.get('lab_firefly_audio_dub_preview').handler(dubRequest));
  await tools.get('lab_firefly_audio_dub_apply').handler({
    ...dubRequest, preflight_id: dubPreview.preflight_id, confirmation: dubPreview.confirmation,
  });
  assert.deepEqual(submissions.map(([kind]) => kind), ['speech', 'transcribe', 'dub']);
});

test('audio preview rejects a media type that does not match its media kind', async () => {
  const tools = recorder({});
  const result = await tools.get('lab_firefly_audio_transcribe_preview').handler({
    media_kind: 'audio', source_url: 'https://demo.storage.googleapis.com/input.mp4', media_type: 'video/mp4',
  });
  assert.equal(result.isError, true);
  assert.match(body(result).error, /media_type must match media_kind audio/);
});

test('video preview is deterministic and apply submits one unchanged request', async () => {
  const submissions = [];
  const tools = recorder({
    submitVideoGenerate: async (request) => {
      submissions.push(request);
      return { job_id: 'video-1', status_url: 'https://firefly-api.adobe.io/v3/status/video-1' };
    },
  });
  const request = {
    prompt: 'A slow cinematic pan across a desert resort',
    size: '1920x1080',
    camera_motion: 'camera pan right',
    prompt_style: 'cinematic',
  };
  const preview = body(await tools.get('lab_firefly_generate_video_preview').handler(request));
  assert.equal(preview.ok, true);
  assert.equal(preview.billable, false);
  assert.equal(preview.duration_seconds, 5);
  assert.match(preview.confirmation, /^GENERATE FIREFLY VIDEO /);

  const rejected = await tools.get('lab_firefly_generate_video_apply').handler({
    ...request,
    preflight_id: preview.preflight_id,
    confirmation: 'yes',
  });
  assert.equal(rejected.isError, true);
  assert.equal(submissions.length, 0);

  const accepted = body(await tools.get('lab_firefly_generate_video_apply').handler({
    ...request,
    preflight_id: preview.preflight_id,
    confirmation: preview.confirmation,
  }));
  assert.equal(accepted.ok, true);
  assert.equal(accepted.job.job_id, 'video-1');
  assert.deepEqual(submissions, [{
    prompt: request.prompt,
    size: request.size,
    bit_rate_factor: 18,
    camera_motion: request.camera_motion,
    prompt_style: request.prompt_style,
  }]);
});
test('preview is deterministic and apply requires the unchanged request and exact confirmation', async () => {
  const submissions = [];
  const tools = recorder({
    capabilities: () => ({ configured: true }),
    submitGenerate: async (request) => {
      submissions.push(request);
      return { job_id: 'job-1', status_url: 'https://firefly-api.adobe.io/v4/status/job-1' };
    },
  });
  const request = { prompt: 'A premium desert resort', aspect_ratio: '16:9' };
  const preview = body(await tools.get('lab_firefly_generate_preview').handler(request));

  assert.equal(preview.ok, true);
  assert.equal(preview.preflight_id.length, 64);
  assert.match(preview.confirmation, /^GENERATE FIREFLY IMAGE /);

  const rejected = await tools.get('lab_firefly_generate_apply').handler({
    ...request,
    preflight_id: preview.preflight_id,
    confirmation: 'yes',
  });
  assert.equal(rejected.isError, true);
  assert.equal(submissions.length, 0);

  const accepted = body(await tools.get('lab_firefly_generate_apply').handler({
    ...request,
    preflight_id: preview.preflight_id,
    confirmation: preview.confirmation,
  }));
  assert.equal(accepted.ok, true);
  assert.equal(accepted.job.job_id, 'job-1');
  assert.equal(submissions.length, 1);
});

test('successful Firefly submissions persist job IDs for the submitting MCP key', async () => {
  const saved = [];
  const tools = recorder({
    async submitGenerate() {
      return { job_id: 'job-1', status_url: 'https://firefly-api.adobe.io/v4/status/job-1' };
    },
  }, {
    jobStore: {
      async save(job, keyId) { saved.push({ job, keyId }); return { stored: true }; },
      async get() { throw new Error('not used'); },
    },
  });
  const request = { prompt: 'A premium desert resort', aspect_ratio: '16:9' };
  const preview = body(await tools.get('lab_firefly_generate_preview').handler(request));
  const accepted = await requestContext.run({ keyId: 'principal-a' }, () =>
    tools.get('lab_firefly_generate_apply').handler({
      ...request, preflight_id: preview.preflight_id, confirmation: preview.confirmation,
    }));
  assert.equal(body(accepted).submitted, true);
  assert.deepEqual(saved, [{
    job: { job_id: 'job-1', status_url: 'https://firefly-api.adobe.io/v4/status/job-1' },
    keyId: 'principal-a',
  }]);
});

test('status returns a cancel phrase and cancellation requires it exactly', async () => {
  let cancelled = false;
  const tools = recorder({
    getJobStatus: async () => ({ job_id: 'job-9', status: 'running', output_urls: [] }),
    cancelJob: async () => { cancelled = true; },
  });
  const statusUrl = 'https://firefly-api.adobe.io/v4/status/job-9';
  const status = body(await tools.get('lab_firefly_job_status').handler({ status_url: statusUrl }));
  assert.equal(status.cancel_confirmation, 'CANCEL FIREFLY JOB job-9');

  const bad = await tools.get('lab_firefly_job_cancel').handler({
    cancel_url: 'https://firefly-api.adobe.io/v4/cancel/job-9',
    confirmation: 'cancel',
  });
  assert.equal(bad.isError, true);
  assert.equal(cancelled, false);

  const ok = body(await tools.get('lab_firefly_job_cancel').handler({
    cancel_url: 'https://firefly-api.adobe.io/v4/cancel/job-9',
    confirmation: status.cancel_confirmation,
  }));
  assert.equal(ok.ok, true);
  assert.equal(cancelled, true);
});

test('job lookup resolves only principal-scoped stored IDs and fetches fresh status', async () => {
  const reads = [];
  const tools = recorder({
    async getJobStatus(url) {
      reads.push(url);
      return { job_id: 'job-1', status: 'succeeded', output_urls: [] };
    },
  }, {
    jobStore: {
      async get(jobId, keyId) {
        if (keyId !== 'principal-a') throw new Error('Firefly job not found for this MCP principal.');
        return { jobId, statusUrl: 'https://firefly-api.adobe.io/v4/status/job-1' };
      },
    },
  });
  const inputSchema = tools.get('lab_firefly_job_get').definition.inputSchema;
  assert.equal(inputSchema.status_url, undefined);
  assert.equal(inputSchema.job_id.parse('job-1'), 'job-1');

  const status = await requestContext.run({ keyId: 'principal-a' }, () =>
    tools.get('lab_firefly_job_get').handler({ job_id: 'job-1' }));
  assert.equal(body(status).job.status, 'succeeded');
  assert.deepEqual(reads, ['https://firefly-api.adobe.io/v4/status/job-1']);
  const denied = await requestContext.run({ keyId: 'principal-b' }, () =>
    tools.get('lab_firefly_job_get').handler({ job_id: 'job-1' }));
  assert.equal(denied.isError, true);
  assert.match(body(denied).error, /not found for this MCP principal/);
});

test('Firefly publication stages output privately and requests a create-only batch preview', async () => {
  const originalFetch = globalThis.fetch;
  const apiCalls = [];
  const bytes = Buffer.from('private-firefly-output');
  const tools = recorder({
    async getJobStatus() {
      return { job_id: 'job-1', status: 'succeeded', output_urls: ['https://demo.storage.googleapis.com/out.png'] };
    },
    async downloadImageOutput(url) {
      assert.equal(url, 'https://demo.storage.googleapis.com/out.png');
      return { bytes, content_type: 'image/png', size: bytes.length };
    },
  }, {
    jobStore: {
      async get(jobId, keyId) {
        assert.equal(jobId, 'job-1');
        assert.equal(keyId, 'principal-a');
        return { statusUrl: 'https://firefly-api.adobe.io/v4/status/job-1' };
      },
    },
    fetchImpl: async (url, options) => {
      assert.equal(url, 'https://storage.googleapis.com/private-upload');
      assert.equal(options.method, 'POST');
      return new Response(null, { status: 204 });
    },
  });
  globalThis.fetch = async (url, options) => {
    const request = JSON.parse(options.body);
    apiCalls.push(request);
    if (request.action === 'image-upload' && !request.upload_id) {
      return new Response(JSON.stringify({
        ok: true, status: 'awaiting-transfer', uploadId: '00000000-0000-4000-8000-000000000001',
        transfer: { url: 'https://storage.googleapis.com/private-upload', fields: { key: 'staging/output.png' } },
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    if (request.action === 'image-upload') {
      return new Response(JSON.stringify({
        ok: true, status: 'ready',
        items: [{ stageId: '00000000-0000-4000-8000-000000000002' }],
        errors: [],
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    return new Response(JSON.stringify({
      ok: true, status: 'ready', batch_id: '00000000-0000-4000-8000-000000000003',
      previews: [{ preview_id: '00000000-0000-4000-8000-000000000004', preview_token: 'a'.repeat(64),
        resulting_cdn_url: '/cdn/demo/firefly-job-1-1.png' }],
      required_confirmation: 'PUBLISH IMAGE BATCH 123456789ABC',
    }), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  try {
    const result = await requestContext.run({
      keyId: 'principal-a',
      mcpApiKey: 'fixture-key',
      principalAccess: { allowedSandboxes: ['demo'], allowedSet: new Set(['demo']) },
    }, () => tools.get('lab_firefly_publish_preview').handler({
      sandbox: 'demo', jobs: [{ job_id: 'job-1' }],
    }));
    const published = body(result);
    assert.equal(published.ok, true);
    assert.equal(published.firefly_jobs[0].ok, true);
    assert.equal(published.previews[0].resulting_cdn_url, '/cdn/demo/firefly-job-1-1.png');
    assert.deepEqual(apiCalls.map(({ action }) => action), [
      'image-upload', 'image-upload', 'image-publish-batch-preview',
    ]);
    assert.equal(apiCalls[0].keep_filename, true);
    assert.equal(apiCalls[0].convert_to_png, false);
    assert.equal(apiCalls[2].items[0].stage_id, '00000000-0000-4000-8000-000000000002');
  } finally {
    globalThis.fetch = originalFetch;
  }
});
