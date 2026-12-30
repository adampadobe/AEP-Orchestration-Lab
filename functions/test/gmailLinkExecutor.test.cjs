'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { Duplex } = require('node:stream');
const { createGmailLinkExecutor, authorizeGmailPublicLink } = require('../gmailLinkExecutor');
const { createGmailDestinationPolicy } = require('../gmailDestinationPolicy');
const { createGmailEngagementLinkExecutor } = require('../gmailEngagementExecution');

function harness({ records = {}, responses = [], connectedAddress, hangDns = false, hangConnection = false,
  authorize = () => true } = {}) {
  const calls = [];
  const lookups = [];
  const connections = [];
  const tlsOptions = [];
  const lookup = async hostname => {
    lookups.push(hostname);
    if (hangDns) return new Promise(() => {});
    return records[hostname] || [{ address: '8.8.8.8', family: 4 }];
  };
  const connect = options => {
    connections.push(options);
    const socket = new EventEmitter();
    socket.remoteAddress = connectedAddress || options.host;
    socket.destroy = () => { socket.destroyed = true; };
    if (!hangConnection) process.nextTick(() => socket.emit('connect'));
    return socket;
  };
  const tlsConnect = options => {
    tlsOptions.push(options);
    const socket = new EventEmitter();
    socket.destroy = () => { socket.destroyed = true; };
    process.nextTick(() => socket.emit('secureConnect'));
    return socket;
  };
  const request = (url, options, callback) => {
    calls.push({ url: url.href, options });
    const req = new EventEmitter();
    let failed = false;
    const fail = error => {
      if (!failed) { failed = true; req.emit('error', error); }
    };
    req.destroy = () => { req.destroyed = true; };
    options.signal.addEventListener('abort', () => fail(new Error('aborted')), { once: true });
    req.end = () => options.agent.createConnection({}, error => {
      if (error) return fail(error);
      const item = responses[calls.length - 1] || { status: 200, body: 'ok' };
      if (item.hang) return;
      const res = new EventEmitter();
      res.statusCode = item.status;
      res.headers = item.location === undefined ? {} : { location: item.location };
      res.destroy = () => { res.destroyed = true; };
      callback(res);
      process.nextTick(() => {
        if (res.destroyed) return;
        if (item.body) res.emit('data', Buffer.from(item.body));
        if (!res.destroyed) res.emit('end');
      });
    });
    return req;
  };
  return { execute: createGmailLinkExecutor({ lookup, request, connect, tlsConnect, authorize }), calls, lookups, connections, tlsOptions };
}

async function rejectsCode(promise, code) {
  await assert.rejects(promise, error => error.code === code && error.message === `Gmail link request failed: ${code}`);
}

test('default policy denies requests before DNS or network access', async () => {
  let lookedUp = false;
  const execute = createGmailLinkExecutor({ lookup: async () => { lookedUp = true; return []; } });
  await rejectsCode(execute('https://public.example/path?secret=1'), 'POLICY_DENIED');
  assert.equal(lookedUp, false);
  const nonBoolean = harness({ authorize: () => 'approved' });
  await rejectsCode(nonBoolean.execute('https://public.example/path'), 'POLICY_DENIED');
  assert.equal(nonBoolean.lookups.length, 0);
});

test('public-link policy requires an explicit engagement action and HTTPS without userinfo', () => {
  assert.equal(authorizeGmailPublicLink({ url: 'https://first.example/path?x=1', redirectFrom: null, kind: 'click' }), true);
  assert.equal(authorizeGmailPublicLink({ url: 'https://next.example/', redirectFrom: 'https://first.example/', kind: 'unsubscribe' }), true);
  for (const input of [
    { url: 'http://first.example/', redirectFrom: null, kind: 'click' },
    { url: 'https://user@first.example/', redirectFrom: null, kind: 'click' },
    { url: 'invalid', redirectFrom: null, kind: 'click' },
    { url: 'https://first.example/', redirectFrom: null, kind: 'other' },
    { url: 'https://first.example/', kind: 'click' },
  ]) assert.equal(authorizeGmailPublicLink(input), false);
});

test('open requests use the same public policy and follow up to nine redirects', async () => {
  const redirects = Array.from({ length: 9 }, (_, i) => ({ status: 302, location: `/hop${i}` }));
  const h = harness({ authorize: authorizeGmailPublicLink, responses: [...redirects, { status: 200, body: 'ok' }] });
  assert.deepEqual(await h.execute('https://first.example/pixel', { kind: 'open' }),
    { statusCode: 200, redirectCount: 9, responseBytes: 2 });
  assert.equal(h.calls.length, 10);
  assert.equal(h.calls[0].options.headers.referer, 'https://mail.google.com/');
  assert.match(h.calls[0].options.headers['accept-language'], /^en/);
  assert.match(h.calls[0].options.headers['user-agent'], /Mozilla/);
  const limited = harness({ authorize: authorizeGmailPublicLink,
    responses: [...redirects, { status: 302, location: '/one-too-many' }] });
  await rejectsCode(limited.execute('https://first.example/pixel', { kind: 'open' }), 'REDIRECT_LIMIT');
  assert.equal(limited.calls.length, 10);
});

test('public-link policy retains DNS and redirect protections', async () => {
  const h = harness({
    authorize: authorizeGmailPublicLink,
    records: { 'next.example': [{ address: '127.0.0.1', family: 4 }] },
    responses: [{ status: 302, location: 'https://next.example/private' }],
  });
  await rejectsCode(h.execute('https://first.example/', { kind: 'click' }), 'BLOCKED_DESTINATION');
  assert.deepEqual(h.lookups, ['first.example', 'next.example']);
  assert.equal(h.calls.length, 1);
});

test('authorizes every redirect before DNS, and sanitizes policy failures', async () => {
  const seen = [];
  const events = [];
  const h = harness({
    responses: [{ status: 302, location: 'https://next.example/path?secret=1' }],
    authorize: input => { seen.push(input); return input.redirectFrom === null; },
  });
  await rejectsCode(h.execute('https://first.example/start', { onDiagnostic: e => events.push(e) }), 'POLICY_DENIED');
  assert.deepEqual(seen, [
    { url: 'https://first.example/start', redirectFrom: null },
    { url: 'https://next.example/path?secret=1', redirectFrom: 'https://first.example/start' },
  ]);
  assert.deepEqual(h.lookups, ['first.example']);
  assert.equal(h.calls.length, 1);
  assert.deepEqual(events, [{ event: 'request_failed', code: 'POLICY_DENIED' }]);
  const throws = harness({ authorize: () => { throw new Error('sensitive policy detail'); } });
  await rejectsCode(throws.execute('https://first.example'), 'POLICY_DENIED');
  assert.equal(throws.lookups.length, 0);
  const rejects = harness({ authorize: async () => { throw new Error('sensitive policy detail'); } });
  await rejectsCode(rejects.execute('https://first.example'), 'POLICY_DENIED');
  assert.equal(rejects.lookups.length, 0);
  const pending = harness({ authorize: () => new Promise(() => {}) });
  await rejectsCode(pending.execute('https://first.example', { timeoutMs: 20 }), 'TIMEOUT');
  assert.equal(pending.lookups.length, 0);
});

test('supplies the action kind to policy for the initial request and each redirect', async () => {
  const seen = [];
  const h = harness({
    responses: [{ status: 302, location: 'https://next.example/landing' }, { status: 200 }],
    authorize: input => { seen.push(input); return input.kind === 'unsubscribe'; },
  });
  await h.execute('https://first.example/start', { kind: 'unsubscribe' });
  assert.deepEqual(seen, [
    { url: 'https://first.example/start', redirectFrom: null, kind: 'unsubscribe' },
    { url: 'https://next.example/landing', redirectFrom: 'https://first.example/start', kind: 'unsubscribe' },
  ]);
  const invalid = harness();
  await rejectsCode(invalid.execute('https://first.example', { kind: 'purchase' }), 'INVALID_LIMIT');
  assert.equal(invalid.calls.length, 0);
});

test('engagement adapter applies action-specific policy to redirected requests', async () => {
  for (const kind of ['click', 'unsubscribe']) {
    const seen = [];
    const h = harness({
      responses: [{ status: 302, location: 'https://next.example/landing' }, { status: 200 }],
      authorize: input => { seen.push(input.kind); return input.redirectFrom === null; },
    });
    const execute = createGmailEngagementLinkExecutor({ execute: h.execute });
    await rejectsCode(execute('https://first.example/start', { kind }), 'POLICY_DENIED');
    assert.deepEqual(seen, [kind, kind]);
    assert.deepEqual(h.lookups, ['first.example']);
  }
});

test('enforces explicit destination-policy edges during redirect execution', async () => {
  const first = 'https://first.example/start';
  const next = 'https://next.example/landing';
  const policy = createGmailDestinationPolicy({
    version: 'fixture-v1', entrypoints: [first], redirects: [{ from: first, to: next }],
  });
  const approved = harness({ authorize: policy.authorize,
    responses: [{ status: 302, location: next }, { status: 200, body: 'ok' }] });
  assert.equal((await approved.execute(first)).statusCode, 200);
  assert.deepEqual(approved.lookups, ['first.example', 'next.example']);
  const denied = harness({ authorize: policy.authorize,
    responses: [{ status: 302, location: 'https://next.example/other' }] });
  await rejectsCode(denied.execute(first), 'POLICY_DENIED');
  assert.deepEqual(denied.lookups, ['first.example']);
});

test('stop mode observes the first redirect without following it or exposing its location', async () => {
  for (const status of [301, 302, 303, 307, 308]) {
    const events = [];
    const h = harness({
      responses: [{ status, location: 'https://next.example/path?secret=private' }],
      authorize: ({ redirectFrom }) => redirectFrom === null,
    });
    const result = await h.execute('https://first.example/start', {
      redirectMode: 'stop', onDiagnostic: (event) => events.push(event),
    });
    assert.deepEqual(result, { statusCode: status, redirectCount: 0, responseBytes: 0, stoppedAtRedirect: true });
    assert.deepEqual(h.lookups, ['first.example']);
    assert.equal(h.calls.length, 1);
    assert.doesNotMatch(JSON.stringify({ result, events }), /next\.example|secret|private/);
  }
  const missingLocation = harness({ responses: [{ status: 302 }] });
  await rejectsCode(missingLocation.execute('https://first.example', { redirectMode: 'stop' }), 'INVALID_REDIRECT');
});

test('stop mode retains initial authorization, address validation, and option validation', async () => {
  const denied = harness({ authorize: () => false });
  await rejectsCode(denied.execute('https://first.example', { redirectMode: 'stop' }), 'POLICY_DENIED');
  assert.equal(denied.lookups.length, 0);
  const privateAddress = harness({ records: { 'first.example': [{ address: '127.0.0.1', family: 4 }] } });
  await rejectsCode(privateAddress.execute('https://first.example', { redirectMode: 'stop' }), 'BLOCKED_DESTINATION');
  assert.equal(privateAddress.calls.length, 0);
  const mismatch = harness({ connectedAddress: '1.1.1.1' });
  await rejectsCode(mismatch.execute('https://first.example', { redirectMode: 'stop' }), 'CONNECTED_ADDRESS_MISMATCH');
  const invalid = harness();
  await rejectsCode(invalid.execute('https://first.example', { redirectMode: true }), 'INVALID_LIMIT');
  assert.equal(invalid.calls.length, 0);
});

test('only HTTPS public targets without userinfo or local names are allowed', async () => {
  const h = harness();
  for (const url of [
    'http://example.com', 'https://user:pass@example.com', 'https://@example.com',
    'https://localhost', 'https://printer.local', 'https://metadata.google.internal',
    'https://10.1.2.3', 'https://127.0.0.1', 'https://169.254.169.254',
    'https://100.64.0.1', 'https://192.0.2.1', 'https://198.18.0.1',
    'https://224.0.0.1', 'https://[::1]', 'https://[::ffff:8.8.8.8]',
    'https://[fc00::1]', 'https://[fe80::1]', 'https://[2001:db8::1]',
    'https://[2002:808:808::1]', 'https://[3fff::1]', 'https://2130706433',
  ]) {
    await assert.rejects(h.execute(url), error => ['INVALID_URL', 'BLOCKED_DESTINATION'].includes(error.code), url);
  }
  assert.equal(h.calls.length, 0);
});

test('rejects mixed DNS answers and never connects to a private DNS address', async () => {
  const h = harness({ records: {
    'mixed.example': [{ address: '8.8.8.8', family: 4 }, { address: '192.168.1.5', family: 4 }],
    'ipv6.example': [{ address: '::ffff:7f00:1', family: 6 }],
  } });
  await rejectsCode(h.execute('https://mixed.example/private'), 'BLOCKED_DESTINATION');
  await rejectsCode(h.execute('https://ipv6.example/private'), 'BLOCKED_DESTINATION');
  assert.equal(h.calls.length, 0);
});

test('pins DNS address and validates connected peer before TLS and HTTP', async () => {
  const h = harness({ connectedAddress: '127.0.0.1' });
  await rejectsCode(h.execute('https://public.example/personal?secret=123'), 'CONNECTED_ADDRESS_MISMATCH');
  assert.deepEqual(h.connections, [{ host: '8.8.8.8', port: 443, family: 4 }]);
  assert.equal(h.tlsOptions.length, 0);
  const other = harness({ connectedAddress: '1.1.1.1' });
  await rejectsCode(other.execute('https://public.example'), 'CONNECTED_ADDRESS_MISMATCH');
  assert.equal(other.tlsOptions.length, 0);
});

test('uses GET and authenticated TLS without cookies or ambient authorization', async () => {
  const h = harness();
  const events = [];
  const result = await h.execute('https://public.example:8443/path?token=secret', { onDiagnostic: e => events.push(e) });
  assert.deepEqual(result, { statusCode: 200, redirectCount: 0, responseBytes: 2 });
  assert.equal(h.calls[0].options.method, 'GET');
  assert.deepEqual(Object.keys(h.calls[0].options.headers).sort(), ['accept', 'accept-language', 'referer', 'user-agent']);
  assert.equal(h.connections[0].port, 8443);
  assert.equal(h.tlsOptions[0].servername, 'public.example');
  assert.equal(h.tlsOptions[0].rejectUnauthorized, true);
  assert.deepEqual(events, [{ event: 'request_completed', ...result }]);
  assert.doesNotMatch(JSON.stringify(events), /secret|public\.example|path/);
});

test('native HTTPS transport sends the request only through the validated pinned socket', async () => {
  let wire = '';
  const execute = createGmailLinkExecutor({
    authorize: () => true,
    lookup: async () => [{ address: '8.8.8.8', family: 4 }],
    connect: options => {
      assert.equal(options.host, '8.8.8.8');
      const socket = new EventEmitter();
      socket.remoteAddress = '8.8.8.8';
      socket.destroy = () => {};
      process.nextTick(() => socket.emit('connect'));
      return socket;
    },
    tlsConnect: () => {
      const socket = new Duplex({
        read() {},
        write(chunk, _encoding, callback) {
          wire += chunk.toString();
          callback();
          if (wire.includes('\r\n\r\n')) this.push('HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\nok');
        },
      });
      socket.setTimeout = () => socket;
      socket.setNoDelay = () => socket;
      socket.setKeepAlive = () => socket;
      process.nextTick(() => socket.emit('secureConnect'));
      return socket;
    },
  });
  assert.deepEqual(await execute('https://public.example/path'), { statusCode: 200, redirectCount: 0, responseBytes: 2 });
  assert.match(wire, /^GET \/path HTTP\/1\.1\r\n/);
  assert.doesNotMatch(wire, /\r\n(?:cookie|authorization|proxy-authorization):/i);
});

test('re-resolves and pins every redirect and blocks a rebinding target', async () => {
  const h = harness({
    records: { 'next.example': [{ address: '169.254.169.254', family: 4 }] },
    responses: [{ status: 302, location: 'https://next.example/private' }],
  });
  await rejectsCode(h.execute('https://first.example/start'), 'BLOCKED_DESTINATION');
  assert.deepEqual(h.lookups, ['first.example', 'next.example']);
  assert.equal(h.calls.length, 1);
  const self = harness({ responses: [{ status: 302, location: '/other' }, { status: 200, body: 'x' }] });
  assert.deepEqual(await self.execute('https://first.example/start'), { statusCode: 200, redirectCount: 1, responseBytes: 1 });
  assert.deepEqual(self.lookups, ['first.example', 'first.example']);
});

test('rejects a same-host DNS rebind and accepts a globally routable IPv6 peer', async () => {
  let count = 0;
  const execute = createGmailLinkExecutor({
    authorize: () => true,
    lookup: async () => [{ address: ++count === 1 ? '8.8.8.8' : '127.0.0.1', family: 4 }],
    request: (_url, _options, callback) => {
      const req = new EventEmitter();
      req.destroy = () => {};
      req.end = () => {
        const res = new EventEmitter();
        res.statusCode = 302;
        res.headers = { location: '/second' };
        res.destroy = () => {};
        callback(res);
      };
      return req;
    },
  });
  await rejectsCode(execute('https://first.example'), 'BLOCKED_DESTINATION');
  assert.equal(count, 2);
  const ipv6 = harness({ records: { 'v6.example': [{ address: '2001:4860:4860::8888', family: 6 }] } });
  assert.equal((await ipv6.execute('https://v6.example')).statusCode, 200);
  assert.equal(ipv6.connections[0].family, 6);
});

test('rejects unsafe redirect schemes and userinfo', async () => {
  for (const location of ['http://public.example', 'https://user@public.example', '//localhost/', 'file:///etc/passwd']) {
    const h = harness({ responses: [{ status: 302, location }] });
    await assert.rejects(h.execute('https://first.example'), error => ['INVALID_URL', 'BLOCKED_DESTINATION'].includes(error.code));
    assert.equal(h.calls.length, 1);
  }
});

test('limits redirects, requests, bytes and elapsed time with sanitized diagnostics', async () => {
  const redirects = harness({ responses: [{ status: 302, location: '/a' }, { status: 302, location: '/b' }] });
  await rejectsCode(redirects.execute('https://first.example', { maxRequests: 2 }), 'REDIRECT_LIMIT');
  assert.equal(redirects.calls.length, 2);
  const bytes = harness({ responses: [{ status: 200, body: 'secret body' }] });
  const events = [];
  assert.deepEqual(await bytes.execute('https://first.example/secret', { maxBytes: 3, onDiagnostic: e => events.push(e) }),
    { statusCode: 200, redirectCount: 0, responseBytes: 3 });
  assert.deepEqual(events, [{ event: 'request_completed', statusCode: 200, redirectCount: 0, responseBytes: 3 }]);
  await rejectsCode(harness({ hangDns: true }).execute('https://first.example', { timeoutMs: 20 }), 'TIMEOUT');
  await rejectsCode(harness({ hangConnection: true }).execute('https://first.example', { timeoutMs: 20 }), 'TIMEOUT');
  await rejectsCode(harness({ responses: [{ status: 200, hang: true }] }).execute('https://first.example', { timeoutMs: 20 }), 'TIMEOUT');
  await rejectsCode(harness().execute('https://first.example', { maxRequests: 11 }), 'INVALID_LIMIT');
});
