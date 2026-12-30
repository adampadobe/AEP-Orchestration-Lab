'use strict';

const dns = require('node:dns').promises;
const https = require('node:https');
const net = require('node:net');
const tls = require('node:tls');

const LIMITS = Object.freeze({ timeoutMs: 10000, maxRedirects: 9, maxRequests: 10, maxBytes: 65536, maxUrlLength: 8192 });
const REDIRECTS = new Set([301, 302, 303, 307, 308]);
const KINDS = ['click', 'unsubscribe', 'open'];
// Requests mimic a customer reading in Gmail so tracking treats them like real engagement.
const BROWSER_HEADERS = Object.freeze({
  accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,image/*,*/*;q=0.8',
  'accept-language': 'en-GB,en;q=0.9',
  referer: 'https://mail.google.com/',
  'user-agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
});

function failure(code) {
  const error = new Error(`Gmail link request failed: ${code}`);
  error.code = code;
  return error;
}

function ipv4Number(address) {
  return address.split('.').reduce((value, part) => (value * 256) + Number(part), 0);
}

function inV4(address, prefix, bits) {
  const divisor = 2 ** (32 - bits);
  return Math.floor(address / divisor) === Math.floor(ipv4Number(prefix) / divisor);
}

function ipv6Number(address) {
  // URL's parser normalizes valid IPv6, including compressed and embedded IPv4 forms.
  const normalized = new URL(`http://[${address}]/`).hostname.slice(1, -1);
  const halves = normalized.split('::');
  const left = halves[0] ? halves[0].split(':') : [];
  const right = halves[1] ? halves[1].split(':') : [];
  const words = halves.length === 2
    ? [...left, ...Array(8 - left.length - right.length).fill('0'), ...right]
    : left;
  return words.reduce((value, word) => (value << 16n) | BigInt(`0x${word}`), 0n);
}

function inV6(address, prefix, bits) {
  const shift = BigInt(128 - bits);
  return (address >> shift) === (ipv6Number(prefix) >> shift);
}

function isPublicAddress(address) {
  const family = net.isIP(address);
  if (family === 4) {
    const value = ipv4Number(address);
    return ![
      ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10],
      ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
      ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24],
      ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24],
      ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
    ].some(([prefix, bits]) => inV4(value, prefix, bits));
  }
  if (family === 6) {
    const value = ipv6Number(address);
    return inV6(value, '2000::', 3)
      && !inV6(value, '2001::', 23)
      && !inV6(value, '2001:db8::', 32)
      && !inV6(value, '2002::', 16)
      && !inV6(value, '3fff::', 20);
  }
  return false;
}

function sameAddress(first, second) {
  const family = net.isIP(first);
  if (!family || family !== net.isIP(second)) return false;
  return family === 4 ? ipv4Number(first) === ipv4Number(second) : ipv6Number(first) === ipv6Number(second);
}

function parseTarget(input, base) {
  if (typeof input !== 'string' || input.length > LIMITS.maxUrlLength || /[\u0000-\u0020\u007f\\]/.test(input)) {
    throw failure('INVALID_URL');
  }
  const authority = input.match(/^(?:[a-z][a-z0-9+.-]*:)?\/\/([^/?#]*)/i);
  if (authority && authority[1].includes('@')) throw failure('INVALID_URL');
  let url;
  try { url = new URL(input, base); } catch { throw failure('INVALID_URL'); }
  if (url.protocol !== 'https:' || url.username || url.password || url.href.length > LIMITS.maxUrlLength) {
    throw failure('INVALID_URL');
  }
  const hostname = url.hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '').toLowerCase();
  if (!hostname || hostname === 'localhost' || /(?:^|\.)(?:localhost|local|internal)$/.test(hostname)
      || (!net.isIP(hostname) && !hostname.includes('.'))) {
    throw failure('BLOCKED_DESTINATION');
  }
  return { url, hostname };
}

function authorizeGmailPublicLink({ url, redirectFrom, kind } = {}) {
  if (!KINDS.includes(kind) || typeof url !== 'string' ||
      (redirectFrom !== null && typeof redirectFrom !== 'string')) return false;
  try {
    const target = new URL(url);
    return target.protocol === 'https:' && !target.username && !target.password;
  } catch {
    return false;
  }
}

function withAbort(promise, signal) {
  if (signal.aborted) return Promise.reject(failure('TIMEOUT'));
  return new Promise((resolve, reject) => {
    const abort = () => reject(failure('TIMEOUT'));
    signal.addEventListener('abort', abort, { once: true });
    Promise.resolve(promise).then(
      value => { signal.removeEventListener('abort', abort); resolve(value); },
      error => { signal.removeEventListener('abort', abort); reject(error); },
    );
  });
}

function createGmailLinkExecutor(dependencies = {}) {
  const lookup = dependencies.lookup || ((hostname) => dns.lookup(hostname, { all: true, verbatim: true }));
  const request = dependencies.request || https.request;
  const connect = dependencies.connect || net.connect;
  const tlsConnect = dependencies.tlsConnect || tls.connect;
  const authorize = dependencies.authorize === undefined ? () => false : dependencies.authorize;
  if (typeof authorize !== 'function') throw new TypeError('Invalid Gmail link authorization dependency.');

  async function resolveTarget(target, signal) {
    let records;
    if (net.isIP(target.hostname)) {
      records = [{ address: target.hostname, family: net.isIP(target.hostname) }];
    } else {
      try { records = await withAbort(lookup(target.hostname), signal); }
      catch (error) { throw error.code === 'TIMEOUT' ? error : failure('DNS_FAILED'); }
    }
    if (!Array.isArray(records) || !records.length) throw failure('DNS_FAILED');
    if (records.some(record => !record || !isPublicAddress(record.address)
        || net.isIP(record.address) !== record.family)) {
      throw failure('BLOCKED_DESTINATION');
    }
    return records[0];
  }

  function requestOnce(target, address, signal, maxBytes) {
    return new Promise((resolve, reject) => {
      let done = false;
      let req;
      let responseStream;
      const onAbort = () => finish(failure('TIMEOUT'));
      const finish = (error, value) => {
        if (done) return;
        done = true;
        signal.removeEventListener('abort', onAbort);
        if (error && responseStream) responseStream.destroy();
        if (error && req) req.destroy();
        agent.destroy();
        if (error) reject(error); else resolve(value);
      };
      const agent = new https.Agent({ keepAlive: false, maxSockets: 1 });
      agent.createConnection = (_options, callback) => {
        let called = false;
        let secure;
        const complete = (error, socket) => {
          if (called) return;
          called = true;
          signal.removeEventListener('abort', abort);
          if (error) raw.destroy();
          callback(error, socket);
        };
        const raw = connect({ host: address.address, port: Number(target.url.port) || 443, family: address.family });
        const abort = () => {
          raw.destroy();
          if (secure) secure.destroy();
          complete(failure('TIMEOUT'));
        };
        signal.addEventListener('abort', abort, { once: true });
        raw.once('error', () => complete(failure('NETWORK_FAILED')));
        raw.once('connect', () => {
          if (!isPublicAddress(raw.remoteAddress) || !sameAddress(raw.remoteAddress, address.address)) {
            complete(failure('CONNECTED_ADDRESS_MISMATCH'));
            return;
          }
          secure = tlsConnect({
            socket: raw,
            servername: net.isIP(target.hostname) ? undefined : target.hostname,
            rejectUnauthorized: true,
            checkServerIdentity: (_hostname, certificate) => tls.checkServerIdentity(target.hostname, certificate),
          });
          secure.once('error', () => complete(failure('NETWORK_FAILED')));
          secure.once('secureConnect', () => complete(null, secure));
        });
        if (signal.aborted) abort();
      };
      signal.addEventListener('abort', onAbort, { once: true });
      try {
        req = request(target.url, {
          method: 'GET', agent, signal, maxHeaderSize: 16384,
          headers: { ...BROWSER_HEADERS },
        }, response => {
          responseStream = response;
          if (done) { response.destroy(); return; }
          const statusCode = response.statusCode;
          if (REDIRECTS.has(statusCode)) {
            const location = response.headers.location;
            response.destroy();
            if (typeof location !== 'string') finish(failure('INVALID_REDIRECT'));
            else finish(null, { statusCode, location });
            return;
          }
          let bytes = 0;
          response.on('data', chunk => {
            bytes += chunk.length;
            if (bytes > maxBytes) {
              // The request has been tracked by now; stop downloading the landing page.
              finish(null, { statusCode, responseBytes: maxBytes });
              response.destroy();
            }
          });
          response.once('aborted', () => finish(failure('NETWORK_FAILED')));
          response.once('error', () => finish(failure('NETWORK_FAILED')));
          response.once('end', () => finish(null, { statusCode, responseBytes: bytes }));
        });
        req.once('error', error => finish(signal.aborted ? failure('TIMEOUT')
          : error.code === 'CONNECTED_ADDRESS_MISMATCH' ? failure(error.code) : failure('NETWORK_FAILED')));
        req.end();
        if (signal.aborted) onAbort();
      } catch {
        finish(signal.aborted ? failure('TIMEOUT') : failure('NETWORK_FAILED'));
      }
    });
  }

  return async function executeGmailLink(input, options = {}) {
    const onDiagnostic = typeof options.onDiagnostic === 'function' ? options.onDiagnostic : () => {};
    const diagnostic = event => { try { onDiagnostic(event); } catch { /* Diagnostics cannot affect execution. */ } };
    const bounded = (name, minimum) => {
      const value = options[name] === undefined ? LIMITS[name] : options[name];
      if (!Number.isInteger(value) || value < minimum || value > LIMITS[name]) throw failure('INVALID_LIMIT');
      return value;
    };
    let timer;
    try {
      const timeoutMs = bounded('timeoutMs', 1);
      const maxRedirects = bounded('maxRedirects', 0);
      const maxRequests = bounded('maxRequests', 1);
      const maxBytes = bounded('maxBytes', 0);
      const redirectMode = options.redirectMode === undefined ? 'follow' : options.redirectMode;
      if (!['follow', 'stop'].includes(redirectMode)) throw failure('INVALID_LIMIT');
      const kind = options.kind;
      if (kind !== undefined && !KINDS.includes(kind)) throw failure('INVALID_LIMIT');
      const controller = new AbortController();
      timer = setTimeout(() => controller.abort(), timeoutMs);
      let target = parseTarget(input);
      let redirectFrom = null;
      let redirects = 0;
      for (let count = 1; count <= maxRequests; count += 1) {
        let allowed = false;
        try {
          allowed = (await withAbort(Promise.resolve().then(
            () => authorize({ url: target.url.href, redirectFrom, ...(kind === undefined ? {} : { kind }) }),
          ), controller.signal)) === true;
        } catch {
          throw failure(controller.signal.aborted ? 'TIMEOUT' : 'POLICY_DENIED');
        }
        if (!allowed) throw failure('POLICY_DENIED');
        const address = await resolveTarget(target, controller.signal);
        const result = await withAbort(requestOnce(target, address, controller.signal, maxBytes), controller.signal);
        if (!REDIRECTS.has(result.statusCode)) {
          const outcome = { statusCode: result.statusCode, redirectCount: redirects, responseBytes: result.responseBytes };
          diagnostic({ event: 'request_completed', ...outcome });
          return outcome;
        }
        if (redirectMode === 'stop') {
          const outcome = { statusCode: result.statusCode, redirectCount: redirects, responseBytes: 0, stoppedAtRedirect: true };
          diagnostic({ event: 'request_completed', ...outcome });
          return outcome;
        }
        if (redirects >= maxRedirects || count >= maxRequests) throw failure('REDIRECT_LIMIT');
        redirectFrom = target.url.href;
        target = parseTarget(result.location, target.url);
        redirects += 1;
      }
      throw failure('REDIRECT_LIMIT');
    } catch (error) {
      const code = error && typeof error.code === 'string' && /^[A-Z_]+$/.test(error.code)
        ? error.code : 'NETWORK_FAILED';
      diagnostic({ event: 'request_failed', code });
      throw failure(code);
    } finally {
      clearTimeout(timer);
    }
  };
}

const executeGmailLink = createGmailLinkExecutor();
module.exports = { executeGmailLink, createGmailLinkExecutor, authorizeGmailPublicLink };
