'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createGmailTokenProvider } = require('../gmailTokenProvider');

const owner = { uid: 'owner' };
const json = (body, status = 200) => new Response(JSON.stringify(body), { status });
function fixture(reply) {
  const stages = [];
  const events = [];
  const getAccessToken = createGmailTokenProvider({
    credentials: {
      getServerCredential: async () => ({ refreshToken: 'refresh-secret', revision: 'revision' }),
      markReconnectNeeded: async (_principal, revision) => events.push(['reconnect', revision]),
    },
    getConfig: () => ({ clientId: 'client', clientSecret: 'client-secret' }),
    pauseScheduler: async () => events.push(['pause']),
    onStage: (stage) => stages.push(stage),
    fetchImpl: async (url, init) => {
      assert.equal(url, 'https://oauth2.googleapis.com/token');
      assert.equal(init.redirect, 'error');
      return reply;
    },
  });
  return { getAccessToken, stages, events };
}

test('refreshes for server use and records only a fixed stage', async () => {
  const f = fixture(json({ access_token: 'access-secret' }));
  assert.equal(await f.getAccessToken(owner), 'access-secret');
  assert.deepEqual(f.stages, ['refresh_succeeded']);
  assert.doesNotMatch(JSON.stringify({ stages: f.stages, events: f.events }), /secret/);
});

test('pauses and marks reconnect required when Google revokes refresh access', async () => {
  const f = fixture(json({ error: 'invalid_grant', error_description: 'private' }, 400));
  await assert.rejects(f.getAccessToken(owner), { code: 'GMAIL_RECONNECT_NEEDED', status: 409 });
  assert.deepEqual(f.events, [['pause'], ['reconnect', 'revision']]);
  assert.deepEqual(f.stages, ['reconnect_required']);
  assert.doesNotMatch(JSON.stringify({ stages: f.stages, events: f.events }), /private|secret/);
});

test('does not present transient or malformed refresh failures as a connection', async () => {
  for (const reply of [json({ error: 'invalid_client' }, 401), new Response('invalid json'),
    new Response('x'.repeat(65537))]) {
    const f = fixture(reply);
    await assert.rejects(f.getAccessToken(owner), { code: 'GMAIL_REFRESH_FAILED' });
    assert.deepEqual(f.events, []);
  }
});
