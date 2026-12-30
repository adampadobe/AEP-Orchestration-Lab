'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

const script = fs.readFileSync(path.join(__dirname, '../../web/profile-viewer/gmail-engagement.js'), 'utf8');
const html = fs.readFileSync(path.join(__dirname, '../../web/profile-viewer/gmail-engagement.html'), 'utf8');
const css = fs.readFileSync(path.join(__dirname, '../../web/profile-viewer/gmail-engagement.css'), 'utf8');
const config = {
  enabled: false, timezone: 'Europe/London', days: [1, 2], startMinute: 480, endMinute: 1440,
  maxMessages: 10, queryWindowHours: 24, clickProbability: 0, unsubscribeProbability: 1, delayMs: 1000, intervalMinutes: 15,
};

class Element {
  constructor(tag = '') { this.tag = tag; this.children = []; this.listeners = {}; this.textContent = ''; this.disabled = false; this.value = ''; this.hidden = false; this.checked = false; }
  appendChild(child) { this.children.push(child); return child; }
  replaceChildren(...children) { this.children = children; }
  setAttribute(name, value) { this[name] = value; }
  focus() { this.focused = true; }
  reportValidity() { return true; }
  addEventListener(type, fn) { this.listeners[type] = fn; }
  querySelectorAll(selector) {
    const all = this.children.flatMap((child) => [child, ...child.querySelectorAll(selector)]);
    if (selector === 'button') return all.filter((child) => child.tag === 'button');
    if (selector === 'input') return all.filter((child) => child.tag === 'input');
    if (selector === 'input[name="day"]') return all.filter((child) => child.name === 'day');
    if (selector === 'input[name="day"]:checked') return all.filter((child) => child.name === 'day' && child.checked);
    return [];
  }
  fire(type = 'click', event = {}) { if (this.listeners[type]) this.listeners[type]({ preventDefault() {}, ...event }); }
}
const settle = () => new Promise((resolve) => setImmediate(resolve));
function setup({ verified = true, replies = {}, confirm = true, verificationError = false, callback, oauthPending, now } = {}) {
  const ids = ['gmail-connect', 'gmail-disconnect', 'gmail-refresh', 'gmail-reconcile-credential', 'gmail-preview', 'gmail-preview-next', 'gmail-simulate', 'gmail-simulation-status', 'gmail-simulation-list', 'gmail-start', 'gmail-pause', 'gmail-recover', 'gmail-review', 'gmail-review-next', 'gmail-auth-status', 'gmail-verify-email', 'gmail-signin', 'gmail-state', 'gmail-result', 'gmail-trace', 'gmail-config', 'gmail-config-fields', 'gmail-preview-list', 'gmail-review-list', 'gmail-review-status', 'gmail-recovery-status', 'gmail-credential-recovery-help', 'gmail-approval'];
  const inboxIds = ['gmail-schedule-mode-status', 'gmail-preview-count', 'gmail-preview-status', 'gmail-engage-manual', 'gmail-engage-batch', 'gmail-engagement-selection', 'gmail-engagement-availability', 'gmail-select-all', 'gmail-selection-status', 'gmail-trash-selected', 'gmail-batch-summary', 'gmail-batch-status', 'gmail-batch-results', 'gmail-batch-check', 'gmail-batch-resume', 'gmail-click-attempt', 'gmail-click-skip', 'gmail-unsubscribe-attempt', 'gmail-unsubscribe-skip', 'gmail-history-previous', 'gmail-history-today', 'gmail-history-next', 'gmail-history-status', 'gmail-history-month', 'gmail-history-timezone', 'gmail-history-overview', 'gmail-calendar', 'gmail-history-list', 'gmail-summary-status', 'gmail-summary-runs', 'gmail-summary-processed', 'gmail-summary-responses', 'gmail-summary-last'];
  const elements = Object.fromEntries(ids.concat('gmail-run-form', 'gmail-run-fields', 'gmail-run-manual', 'gmail-run-background',
    'gmail-stop-background', 'gmail-background-status', 'gmail-diagnostics-link', 'gmail-search-help', 'gmail-preview-help',
    'gmail-mark-read-help', 'gmail-trash-after-help', inboxIds).map((id) => [id, new Element()]));
  const form = elements['gmail-config'];
  form.elements = Object.fromEntries(['scheduleMode', 'searchQuery', 'markAsRead', 'trashAfterEngagement', 'timezone', 'start', 'end', 'maxMessages', 'queryWindowHours', 'clickProbability', 'unsubscribeProbability', 'delayMs', 'intervalMinutes'].map((name) => [name, new Element('input')]));
  elements['gmail-run-form'].elements = Object.fromEntries(
    ['maxMessages', 'lookbackDays', 'clickProbability', 'unsubscribeProbability', 'markAsRead', 'trashAfterEngagement', 'batchCount']
      .map((name) => [name, new Element('input')]));
  for (const [name, value] of Object.entries({ maxMessages: '5', lookbackDays: '7', clickProbability: '0',
    unsubscribeProbability: '0', batchCount: '1' })) elements['gmail-run-form'].elements[name].value = value;
  for (let i = 0; i < 7; i++) { const day = new Element('input'); day.name = 'day'; day.value = String(i); form.appendChild(day); }
  let verificationRequests = 0;
  const user = { emailVerified: verified, isAnonymous: false, getIdToken: async () => 'firebase-token',
    sendEmailVerification: async () => { verificationRequests++; if (verificationError) throw new Error('private'); } };
  let authChanged, authError;
  const auth = { onAuthStateChanged(fn, onError) { authChanged = fn; authError = onError; fn(user); } };
  const firebase = { apps: [{}], auth: () => auth };
  const location = { origin: 'https://lab.example', assign(url) { this.assigned = url; } };
  const storage = new Map();
  if (oauthPending) storage.set('aepGmailEngagementOAuth', JSON.stringify(oauthPending));
  const calls = [];
  const fetch = async (url, init) => {
    const body = JSON.parse(init.body); calls.push({ url, init, body });
    let reply = replies[body.action] === undefined
      ? body.action === 'history' ? { ok: true, entries: [], incomplete: false }
        : body.action === 'summary' ? { ok: true, runs: 0, processed: 0, http2xx: 0, incomplete: false,
          processedIncomplete: false, http2xxIncomplete: false, last: null }
          : { ok: true, connected: true, config, previewReady: true, automationAvailable: true }
      : replies[body.action];
    if (typeof reply === 'function') reply = reply(body);
    if (reply instanceof Error) throw reply;
    return { ok: reply.httpStatus ? reply.httpStatus < 400 : true, status: reply.httpStatus || 200, json: async () => { if (reply.html) throw new SyntaxError('html'); return reply; } };
  };
  const windowListeners = {};
  let interval;
  const confirmations = [];
  const window = { firebase, firebaseDatabaseConfig: {}, confirm: (message) => { confirmations.push(message); return confirm; }, gmailEngagementCallback: callback,
    addEventListener(type, fn) { windowListeners[type] = fn; }, setInterval(fn) { interval = fn; }, setTimeout(fn) { setImmediate(fn); } };
  let clock = now ? new Date(now).getTime() : 0;
  const TestDate = now ? class extends Date {
    constructor(...args) { super(...(args.length ? args : [clock])); }
    static now() { return clock; }
  } : Date;
  vm.runInNewContext(script, {
    window, firebase, fetch, URL, Date: TestDate,
    document: { getElementById: (id) => elements[id], querySelectorAll: () => [], createElement: (tag) => new Element(tag) },
    sessionStorage: { getItem(key) { return storage.get(key) || null; }, setItem(key, value) { storage.set(key, value); }, removeItem(key) { storage.delete(key); } }, location,
  });
  return { elements, calls, storage, location, window, windowListeners, confirmations, poll: () => interval(), advance: (ms) => { clock += ms; }, authChanged: (value) => authChanged(value), authError: () => authError(), verificationRequests: () => verificationRequests };
}
function descendants(element) { return element.children.flatMap((child) => [child, ...descendants(child)]); }
function chooseMessage(ui, id, checked = true) {
  const input = descendants(ui.elements['gmail-review-list']).find((node) => node.tag === 'input' && node.value === id);
  assert.ok(input, 'review checkbox exists for ' + id);
  input.checked = checked; input.fire('change');
  return input;
}
function chooseAll(ui, checked = true) {
  const input = ui.elements['gmail-select-all']; input.checked = checked; input.fire('change');
}
function elementText(element) { return [element.textContent, ...element.children.map(elementText)].join(' '); }

test('background controls require confirmation and use independent opt-in settings', async () => {
  let job = null;
  const ui = setup({ replies: {
    status: () => ({ ok: true, connected: true, config, previewReady: true, automationAvailable: true, backgroundJob: job }),
    start_background_batch: () => {
      job = { status: 'running', requestedBatches: 5, completedBatches: 0,
        processedMessages: 0, nextRunAt: '2026-12-07T12:00:00.000Z' };
      return { ok: true, status: 'started' };
    },
    stop_background_batch: () => { job = { ...job, status: 'stopped' }; return { ok: true, status: 'stopped' }; },
  } });
  await settle();
  const form = ui.elements['gmail-run-form'];
  form.elements.batchCount.value = '5';
  form.elements.lookbackDays.value = '30';
  form.elements.clickProbability.value = '80';
  form.elements.unsubscribeProbability.value = '10';
  ui.elements['gmail-run-background'].fire();
  await settle();
  const request = ui.calls.find((call) => call.body.action === 'start_background_batch');
  assert.equal(request.body.batchCount, 5);
  assert.deepEqual(JSON.parse(JSON.stringify(request.body.settings)), {
    queryWindowHours: 720, clickProbability: 0.8, unsubscribeProbability: 0.1,
    markAsRead: false, trashAfterEngagement: false,
  });
  assert.match(ui.confirmations[0], /continue when this page closes/i);
  assert.match(ui.elements['gmail-background-status'].textContent, /Running.*0 of 5 batches/);
  ui.elements['gmail-stop-background'].fire();
  await settle();
  assert.match(ui.confirmations[1], /already in flight cannot be cancelled/i);
  assert.match(ui.elements['gmail-background-status'].textContent, /Stopped/);

  const denied = setup({ confirm: false, replies: {
    status: { ok: true, connected: true, config, previewReady: true, automationAvailable: true, backgroundJob: null },
  } });
  await settle();
  denied.elements['gmail-run-background'].fire();
  await settle();
  assert.equal(denied.calls.some((call) => call.body.action === 'start_background_batch'), false);
});

test('background polling updates blocked controls without overwriting edited settings', async () => {
  let blocked = false;
  const job = { status: 'running', requestedBatches: 5, completedBatches: 0,
    processedMessages: 0, nextRunAt: '2026-12-07T12:00:00.000Z' };
  const ui = setup({ replies: {
    status: () => ({ ok: true, connected: true, config, blocked, previewReady: !blocked,
      automationAvailable: true, backgroundJob: blocked ? { ...job, status: 'failed', reason: 'unknown' } : job }),
  } });
  await settle();
  ui.elements['gmail-config'].elements.maxMessages.value = '42';
  blocked = true;
  ui.poll();
  await settle();
  assert.match(ui.elements['gmail-state'].textContent, /blocked/);
  assert.equal(ui.elements['gmail-start'].disabled, true);
  assert.equal(ui.elements['gmail-recover'].disabled, false);
  assert.equal(ui.elements['gmail-config'].elements.maxMessages.value, '42');
});

test('a manual run that outlives the gateway timeout is reported from history', async () => {
  let ui, reads = 0;
  ui = setup({ now: '2026-04-15T12:00:00Z', replies: {
    status: { ok: true, connected: true, config, previewReady: true, automationAvailable: true, backgroundJob: null },
    run_manual: () => { ui.advance(60000); return { httpStatus: 504, html: true }; },
    history: () => ({ ok: true, incomplete: false, entries: ++reads < 3 ? [] : [
      { event: 'run', runType: 'manual', timestamp: '2026-04-15T12:02:00Z', status: 'completed', counts: { http_2xx: 7 } },
    ] }),
  } });
  await settle();
  reads = 0;
  ui.elements['gmail-run-form'].fire('submit');
  for (let i = 0; i < 20; i++) await settle();
  assert.match(ui.elements['gmail-result'].textContent, /Manual run: Completed\. Link actions recorded: 7/);
  assert.equal(ui.calls.filter((call) => call.body.action === 'run_manual').length, 1);
});

test('manual count and lookback are sent without changing scheduled configuration', async () => {
  const ui = setup({ replies: {
    status: { ok: true, connected: true, config, previewReady: true, automationAvailable: true, backgroundJob: null },
    run_manual: { ok: true, status: 'completed', counts: { http_2xx: 2 } },
  } });
  await settle();
  ui.elements['gmail-run-form'].elements.maxMessages.value = '20';
  ui.elements['gmail-run-form'].elements.lookbackDays.value = '30';
  ui.elements['gmail-run-form'].fire('submit');
  await settle();
  const call = ui.calls.find((item) => item.body.action === 'run_manual');
  assert.equal(call.body.settings.maxMessages, 20);
  assert.equal(call.body.settings.queryWindowHours, 720);
  assert.equal(call.body.settings.trashAfterEngagement, false);
  assert.equal(ui.calls.some((item) => item.body.action === 'configure'), false);
});

test('top summary displays recorded totals, uncertainty, last run and clears on sign-out', async () => {
  const ui = setup({ replies: { summary: { ok: true, runs: 3, processed: 2, http2xx: 7, incomplete: false,
    processedIncomplete: true, http2xxIncomplete: false,
    last: { timestamp: '2026-04-15T12:00:00Z', runType: 'manual', status: 'completed' } } } });
  await settle();
  assert.equal(ui.elements['gmail-summary-runs'].textContent, '3');
  assert.equal(ui.elements['gmail-summary-processed'].textContent, '2+');
  assert.equal(ui.elements['gmail-summary-responses'].textContent, '7');
  assert.match(ui.elements['gmail-summary-last'].textContent, /Manual · Completed/);
  assert.equal(ui.elements['gmail-signin'].hidden, true);
  assert.ok(html.indexOf('gmail-summary-heading') < html.indexOf('connection-heading'));
  ui.authChanged(null);
  assert.equal(ui.elements['gmail-summary-processed'].textContent, '—');
});

test('top summary fails visibly and never accepts a response after sign-out', async () => {
  const failed = setup({ replies: { summary: { ok: false, httpStatus: 503 } } });
  await settle();
  assert.match(failed.elements['gmail-summary-status'].textContent, /unavailable/i);
  assert.equal(failed.elements['gmail-summary-runs'].textContent, '—');
  let resolve;
  const pending = new Promise((done) => { resolve = done; });
  const ui = setup({ replies: { summary: () => pending } });
  await settle();
  ui.authChanged(null);
  resolve({ ok: true, runs: 10, processed: 4, http2xx: 2, incomplete: true,
    processedIncomplete: false, http2xxIncomplete: false, last: null });
  await settle();
  assert.equal(ui.elements['gmail-summary-runs'].textContent, '—');
});

test('activity summary has its own panel and scheduler controls stay visible outside settings', () => {
  assert.match(html, /<section class="gmail-engagement-panel gmail-summary" aria-labelledby="gmail-summary-heading">/);
  assert.match(html, /<details class="gmail-engagement-panel gmail-settings">[\s\S]*?<summary>Automation settings<\/summary>/);
  assert.match(html, /<\/form>\s*<\/details>\s*<section class="gmail-engagement-panel gmail-scheduler"[\s\S]*?<p id="gmail-state"/);
  assert.match(html, /id="gmail-start"/);
  assert.match(html, /id="gmail-pause"/);
  assert.match(html, /Starting may load tracking images, visit links, or submit unsubscribe requests\./);
  assert.match(html, /<details class="gmail-info-tip">[\s\S]*?More about automation side effects[\s\S]*?real actions, including purchases/);
  assert.match(html, /aria-label="More about unsubscribe probability"/);
  assert.match(html, /<summary>Technical trace<\/summary>/);
  assert.match(css, /\.gmail-info-tip:hover > \.gmail-info-tip-content/);
  assert.match(css, /\.gmail-info-tip:focus-within > \.gmail-info-tip-content/);
  assert.match(script, /event\.key !== 'Escape'/);
});
function approvalChallenge(approvalId, message = 'Confirm this batch before moving anything to Trash.') {
  return { ok: true, status: 'approval_required', reviewId: 'review', approvalId, inputRequests: {
    approval_choice: { method: 'elicitation/create', params: { mode: 'form', message, requestedSchema: {
      properties: { approval_choice: { enum: ['allow_once', 'deny_once'] } },
    } } },
  } };
}
async function answerApproval(ui, value = 'allow_once') {
  const nodes = descendants(ui.elements['gmail-approval']);
  const radio = nodes.find((node) => node.tag === 'input' && node.value === value);
  assert.ok(radio, 'explicit approval choice is displayed');
  radio.fire('change');
  nodes.find((node) => node.textContent === 'Submit selected response').fire();
  await settle();
}

test('diagnostics shortcut fails closed before navigation and follows its current eligibility without Gmail requests', async () => {
  const ui = setup({ verified: false });
  const link = ui.elements['gmail-diagnostics-link'];
  assert.equal(link.hidden, true);
  const record = { id: 'diagnostics' };
  let allowed = true;
  ui.window.AepLabNav = {
    findDestination(href) { assert.equal(href, 'gmail-diagnostics.html'); return allowed ? record : null; },
    isEligible(value) { assert.equal(value, record); return allowed; },
  };
  ui.windowListeners['aep-lab-nav-updated']();
  assert.equal(link.hidden, false);
  allowed = false;
  ui.windowListeners['aep-lab-nav-updated']();
  assert.equal(link.hidden, true);
  await settle();
  assert.equal(ui.calls.length, 0);
  assert.match(html, /id="gmail-diagnostics-link" href="gmail-diagnostics\.html" hidden/);
});

test('requires a verified owner and never calls the endpoint for unverified accounts', async () => {
  const ui = setup({ verified: false });
  await settle();
  assert.equal(ui.calls.length, 0);
  assert.match(ui.elements['gmail-auth-status'].textContent, /verify your lab email/i);
  assert.equal(ui.elements['gmail-connect'].disabled, true);
  assert.equal(ui.elements['gmail-start'].disabled, true);
  assert.equal(ui.verificationRequests(), 0);
  ui.elements['gmail-verify-email'].fire();
  await settle();
  assert.equal(ui.verificationRequests(), 1);
  assert.match(ui.elements['gmail-auth-status'].textContent, /verification email sent/i);
  assert.equal(ui.calls.length, 0);
});

test('verification delivery errors are visible without enabling Gmail controls', async () => {
  const ui = setup({ verified: false, verificationError: true });
  ui.elements['gmail-verify-email'].fire();
  await settle();
  assert.match(ui.elements['gmail-result'].textContent, /could not send/i);
  assert.doesNotMatch(ui.elements['gmail-result'].textContent, /private/);
  assert.equal(ui.elements['gmail-connect'].disabled, true);
  assert.equal(ui.calls.length, 0);
});

test('endpoint failures are visible and keep action controls disabled', async () => {
  const ui = setup({ replies: { status: { ok: false, httpStatus: 503 } } });
  await settle();
  assert.match(ui.elements['gmail-result'].textContent, /failed.*503/);
  assert.match(ui.elements['gmail-state'].textContent, /unknown/);
  assert.equal(ui.elements['gmail-start'].disabled, true);
  assert.equal(ui.elements['gmail-connect'].disabled, true);
});

test('paused status and configuration render safely, including midnight and probability extremes', async () => {
  const ui = setup({ replies: { status: { ok: true, connected: true, config, previewReady: true, automationAvailable: true, trace: [{ status: 'completed', count: 3, url: 'https://secret', code: '<script>bad</script>' }] } } });
  await settle();
  const el = ui.elements;
  assert.match(el['gmail-state'].textContent, /paused/);
  assert.equal(el['gmail-start'].disabled, false);
  assert.equal(el['gmail-pause'].disabled, true);
  assert.equal(el['gmail-config'].elements.end.value, '00:00');
  el['gmail-config'].fire('submit');
  await settle();
  const request = ui.calls.find((call) => call.body.action === 'configure');
  assert.equal(request.body.config.endMinute, 1440);
  assert.equal(request.body.config.clickProbability, 0);
  assert.equal(request.body.config.unsubscribeProbability, 1);
  assert.equal(request.body.config.enabled, false);
  assert.equal(el['gmail-trace'].children[0].textContent, 'completed · count: 3');
  assert.equal(request.init.headers.Authorization, 'Bearer firebase-token');
});

test('automatic scheduling can be saved without implying execution is enabled', async () => {
  const ui = setup({ replies: { status: { ok: true, connected: true,
    config: { ...config, scheduleMode: 'automatic' }, previewReady: false, automationAvailable: false } } });
  await settle();
  assert.equal(ui.elements['gmail-config'].elements.scheduleMode.value, 'automatic');
  assert.equal(ui.elements['gmail-config'].elements.scheduleMode.disabled, false);
  assert.equal(ui.elements['gmail-start'].disabled, true);
  ui.elements['gmail-config'].fire('submit');
  await settle();
  assert.equal(ui.calls.find((call) => call.body.action === 'configure').body.config.scheduleMode, 'automatic');
  assert.match(html, /pause the older simulator/i);
  assert.match(html, /public HTTPS destinations and redirects can cause real actions/i);
});

test('older servers save fixed settings without an unsupported schedule mode', async () => {
  const ui = setup({ replies: {
    status: { ok: true, connected: true, config, previewReady: false, automationAvailable: false },
    configure: (body) => Object.hasOwn(body.config, 'scheduleMode')
      ? { ok: false, httpStatus: 400, code: 'GMAIL_SCHEDULER_INVALID_CONFIG' }
      : { ok: true, status: 'configured' },
  } });
  await settle();
  const mode = ui.elements['gmail-config'].elements.scheduleMode;
  assert.equal(ui.elements['gmail-config'].elements.markAsRead.disabled, true);
  assert.equal(ui.elements['gmail-config'].elements.trashAfterEngagement.disabled, true);
  assert.equal(mode.value, 'fixed');
  assert.equal(mode.disabled, true);
  assert.match(ui.elements['gmail-schedule-mode-status'].textContent, /automatic scheduling is unavailable/i);
  ui.elements['gmail-config'].fire('submit');
  await settle();
  assert.equal(Object.hasOwn(ui.calls.find((call) => call.body.action === 'configure').body.config, 'scheduleMode'), false);
  assert.equal(Object.hasOwn(ui.calls.find((call) => call.body.action === 'configure').body.config, 'markAsRead'), false);
  assert.equal(Object.hasOwn(ui.calls.find((call) => call.body.action === 'configure').body.config, 'trashAfterEngagement'), false);
  assert.match(ui.elements['gmail-result'].textContent, /configuration saved/i);
  mode.value = 'automatic';
  ui.elements['gmail-config'].fire('submit');
  await settle();
  assert.equal(ui.calls.filter((call) => call.body.action === 'configure').length, 1);
  assert.match(ui.elements['gmail-result'].textContent, /automatic scheduling is unavailable/i);
});

test('mark as read is opt-in and saved only on a supporting server', async () => {
  const ui = setup({ replies: { status: { ok: true, connected: true,
    config: { ...config, markAsRead: false }, previewReady: true, automationAvailable: true } } });
  await settle();
  const field = ui.elements['gmail-config'].elements.markAsRead;
  assert.equal(field.disabled, false);
  assert.equal(field.checked, false);
  field.checked = true;
  ui.elements['gmail-config'].fire('submit');
  await settle();
  assert.equal(ui.calls.find((call) => call.body.action === 'configure').body.config.markAsRead, true);
});

test('Trash is opt-in, saved on supported servers and disclosed before automation', async () => {
  const ui = setup({ confirm: false, replies: { status: { ok: true, connected: true,
    config: { ...config, trashAfterEngagement: false }, previewReady: true, automationAvailable: true } } });
  await settle();
  const field = ui.elements['gmail-config'].elements.trashAfterEngagement;
  assert.equal(field.disabled, false);
  assert.equal(field.checked, false);
  field.checked = true;
  ui.elements['gmail-config'].fire('submit');
  await settle();
  assert.equal(ui.calls.find((call) => call.body.action === 'configure').body.config.trashAfterEngagement, true);
  const enabled = setup({ confirm: false, replies: { status: { ok: true, connected: true,
    config: { ...config, trashAfterEngagement: true }, previewReady: true, automationAvailable: true } } });
  await settle();
  enabled.elements['gmail-start'].fire();
  assert.match(enabled.confirmations[0], /moved to Gmail Trash/i);
});

test('start confirmation describes the saved mark-as-read choice', async () => {
  for (const markAsRead of [false, true]) {
    const ui = setup({ confirm: false, replies: { status: { ok: true, connected: true,
      config: { ...config, markAsRead }, previewReady: true, automationAvailable: true } } });
    await settle();
    ui.elements['gmail-start'].fire();
    assert.match(ui.confirmations[0], markAsRead ? /will be marked as read/i : /will not be marked as read/i);
  }
});

test('mailbox search is saved on supported servers and omitted for older servers', async () => {
  const modern = setup({ replies: { status: { ok: true, connected: true,
    config: { ...config, searchQuery: '', queryWindowHours: 0 }, previewReady: false, automationAvailable: false } } });
  await settle();
  modern.elements['gmail-config'].elements.searchQuery.value = '  from:example.test  ';
  modern.elements['gmail-config'].fire('submit');
  await settle();
  const saved = modern.calls.find((call) => call.body.action === 'configure').body.config;
  assert.equal(saved.searchQuery, 'from:example.test');
  assert.equal(saved.queryWindowHours, 0);
  const legacy = setup();
  await settle();
  assert.equal(legacy.elements['gmail-config'].elements.searchQuery.disabled, true);
  assert.match(legacy.elements['gmail-preview-help'].textContent, /not the complete mailbox/i);
  legacy.elements['gmail-config'].fire('submit');
  await settle();
  assert.equal(Object.hasOwn(legacy.calls.find((call) => call.body.action === 'configure').body.config, 'searchQuery'), false);
});

test('new servers receive an explicitly selected fixed schedule mode', async () => {
  const ui = setup({ replies: { status: { ok: true, connected: true,
    config: { ...config, scheduleMode: 'fixed' }, previewReady: false, automationAvailable: false } } });
  await settle();
  assert.equal(ui.elements['gmail-config'].elements.scheduleMode.disabled, false);
  ui.elements['gmail-config'].fire('submit');
  await settle();
  assert.equal(ui.calls.find((call) => call.body.action === 'configure').body.config.scheduleMode, 'fixed');
});

test('calendar displays only recorded attempts in the schedule timezone and clears on sign-out', async () => {
  const timestamp = new Date().toISOString();
  const ui = setup({ replies: { status: { ok: true, connected: true, config, previewReady: false }, history: { ok: true, incomplete: false, entries: [
    { event: 'run', runType: 'scheduled', timestamp, status: 'unknown', counts: { examined: 2, skipped: 1 } },
    { event: 'completed', timestamp },
  ] } } });
  await settle();
  assert.equal(ui.elements['gmail-calendar'].children.length, 49);
  assert.match(ui.elements['gmail-history-status'].textContent, /1 recorded attempt/);
  assert.match(elementText(ui.elements['gmail-history-list']), /Scheduled attempt · Outcome unknown.*2 emails examined · 1 skipped/);
  assert.match(ui.elements['gmail-history-timezone'].textContent, /Europe\/London/);
  ui.elements['gmail-history-previous'].fire();
  await settle();
  assert.match(ui.elements['gmail-history-status'].textContent, /No recorded attempts/);
  ui.elements['gmail-history-today'].fire();
  await settle();
  assert.match(ui.elements['gmail-history-status'].textContent, /1 recorded attempt/);
  ui.authChanged(null);
  assert.equal(ui.elements['gmail-history-list'].children.length, 0);
  assert.match(ui.elements['gmail-history-status'].textContent, /unavailable/);
});

test('calendar groups UTC timestamps into the configured month across daylight saving', async () => {
  const ui = setup({ now: '2026-04-15T12:00:00Z', replies: { status: {
    ok: true, connected: true, config, previewReady: false }, history: { ok: true, incomplete: false, entries: [
      { event: 'run', runType: 'scheduled', timestamp: '2026-03-31T23:30:00Z', status: 'completed' },
    ],
  } } });
  await settle();
  assert.equal(ui.elements['gmail-history-month'].textContent, 'April 2026');
  assert.match(ui.elements['gmail-history-status'].textContent, /1 recorded attempt/);
  assert.match(elementText(ui.elements['gmail-history-list']), /Completed · 1 Apr 2026/);
  ui.elements['gmail-history-previous'].fire();
  await settle();
  assert.match(ui.elements['gmail-history-status'].textContent, /No recorded attempts/);
});

test('calendar discloses truncated and unavailable history instead of claiming no attempts', async () => {
  const truncated = setup({ replies: { history: { ok: true, entries: [], incomplete: true } } });
  await settle();
  assert.match(truncated.elements['gmail-history-status'].textContent, /incomplete.*500/);
  const failed = setup({ replies: { history: { ok: false, httpStatus: 503 } } });
  await settle();
  assert.match(failed.elements['gmail-history-status'].textContent, /could not be loaded/i);
});

test('monthly overview separates recorded link actions from hypothetical decisions', async () => {
  const ui = setup({ now: '2026-04-15T12:00:00Z', replies: { history: { ok: true, incomplete: true, entries: [
    { event: 'run', runType: 'scheduled', timestamp: '2026-04-14T12:00:00Z', status: 'completed', counts: { http_2xx: 2 } },
    { event: 'run', runType: 'sample', timestamp: '2026-04-13T12:00:00Z', status: 'complete',
      counts: { clickSelected: 3, unsubscribeSelected: 1, http_2xx: 100 } },
    { event: 'run', runType: 'scheduled', timestamp: '2026-03-15T12:00:00Z', status: 'completed', counts: { http_2xx: 50 } },
  ] } } });
  await settle();
  assert.equal(ui.elements['gmail-history-overview'].textContent,
    'Partial history — 1 scheduled, 0 manual, 0 batch attempts · 2 link actions recorded · 1 hypothetical sample · 3 hypothetical click selections · 1 hypothetical unsubscribe selections.');
  ui.authChanged(null);
  assert.match(ui.elements['gmail-history-overview'].textContent, /unavailable/);
});

test('monthly overview does not invent totals when counts or history are missing', async () => {
  const ui = setup({ now: '2026-04-15T12:00:00Z', replies: { history: { ok: true, incomplete: false, entries: [
    { event: 'run', runType: 'scheduled', timestamp: '2026-04-14T12:00:00Z', status: 'interrupted' },
    { event: 'run', runType: 'sample', timestamp: '2026-04-13T12:00:00Z', status: 'failed',
      counts: { clickSelected: 0 } },
  ] } } });
  await settle();
  assert.match(ui.elements['gmail-history-overview'].textContent, /unavailable link actions recorded/);
  assert.match(ui.elements['gmail-history-overview'].textContent, /unavailable hypothetical unsubscribe selections/);
  const failed = setup({ replies: { history: { ok: false, httpStatus: 503 } } });
  await settle();
  assert.match(failed.elements['gmail-history-overview'].textContent, /unavailable/);
});

test('manual and batch history are labeled separately from samples', async () => {
  const ui = setup({ now: '2026-04-15T12:00:00Z', replies: { history: { ok: true, incomplete: false, entries: [
    { event: 'run', runType: 'manual', timestamp: '2026-04-14T12:00:00Z', status: 'completed', counts: { http_2xx: 2 } },
    { event: 'run', runType: 'batch', timestamp: '2026-04-13T12:00:00Z', status: 'unknown', counts: { http_2xx: 0 } },
  ] } } });
  await settle();
  assert.match(ui.elements['gmail-history-overview'].textContent, /0 scheduled, 1 manual, 1 batch attempts · 2 link actions recorded/);
  assert.match(elementText(ui.elements['gmail-history-list']), /Manual attempt · Completed/);
  assert.match(elementText(ui.elements['gmail-history-list']), /Batch attempt · Outcome unknown/);
});

test('history displays processed subjects as text and distinguishes incomplete and older attempts', async () => {
  const ui = setup({ now: '2026-04-15T12:00:00Z', replies: { history: { ok: true, incomplete: false, entries: [
    { event: 'run', runType: 'scheduled', status: 'completed', timestamp: '2026-04-12T12:00:00Z', messages: [
      { subject: '<img src=x onerror=alert(1)>', sender: 'sender@example.test', status: 'completed',
        click2xx: 2, unsubscribe2xx: 1, skipped: 1, duplicate: 0, unsupported: 0 },
      { subject: 'Interrupted message', sender: '', status: 'in_progress', click2xx: 0,
        unsubscribe2xx: 0, skipped: 0, duplicate: 0, unsupported: 0 },
    ] },
    { event: 'run', runType: 'manual', status: 'completed', timestamp: '2026-04-11T12:00:00Z' },
  ] } } });
  await settle();
  const list = ui.elements['gmail-history-list'];
  assert.match(elementText(list), /<img src=x onerror=alert\(1\)>/);
  assert.equal(descendants(list).some((item) => item.tag === 'img'), false);
  assert.match(elementText(list), /2 click actions recorded · 1 unsubscribe actions recorded/);
  assert.match(elementText(list), /Processing incomplete or outcome unknown/);
  assert.match(elementText(list), /Email details were not recorded for this attempt/);
});

test('calendar ignores responses from a previously selected month', async () => {
  let resolveFirst;
  const first = new Promise((resolve) => { resolveFirst = resolve; });
  let count = 0;
  const ui = setup({ replies: { history: () => ++count === 1 ? first : { ok: true, entries: [], incomplete: false } } });
  await settle();
  ui.elements['gmail-history-previous'].fire();
  await settle();
  resolveFirst({ ok: true, entries: [{ event: 'run', runType: 'scheduled', timestamp: new Date().toISOString(), status: 'completed' }], incomplete: false });
  await settle();
  assert.match(ui.elements['gmail-history-status'].textContent, /No recorded attempts/);
});

test('sample results distinguish hypothetical decisions from real engagement', async () => {
  const ui = setup({ replies: { simulate_preview: { ok: true, status: 'incomplete', counts: {
    examined: 2, unsupported: 1, clickCandidates: 3, clickSelected: 1,
    unsubscribeCandidates: 2, unsubscribeSelected: 0,
  }, messages: [
    { subject: '<img src=x onerror=alert(1)>', sender: 'sender@example.test', status: 'inspected',
      clickCandidates: 3, clickSelected: 1, unsubscribeCandidates: 2, unsubscribeSelected: 0,
      links: [
        { kind: 'click', label: '<b>View offer</b>', decision: 'would_attempt' },
        { kind: 'click', label: 'Read more', decision: 'would_skip' },
        { kind: 'click', label: 'More details', decision: 'would_skip' },
        { kind: 'unsubscribe', label: 'Unsubscribe', decision: 'would_skip' },
        { kind: 'unsubscribe', label: 'Manage preferences', decision: 'would_skip' },
      ] },
    { subject: 'Unreadable', sender: '', status: 'unsupported',
      clickCandidates: 0, clickSelected: 0, unsubscribeCandidates: 0, unsubscribeSelected: 0, links: [] },
  ] } } });
  await settle();
  ui.elements['gmail-simulate'].fire();
  await settle();
  assert.match(ui.elements['gmail-simulation-status'].textContent, /incomplete.*partial/i);
  assert.match(ui.elements['gmail-simulation-status'].textContent, /1 of 3 click links/);
  assert.match(ui.elements['gmail-simulation-status'].textContent, /No links were visited/);
  const list = ui.elements['gmail-simulation-list'];
  assert.equal(list.children.length, 2);
  assert.match(elementText(list), /<img src=x onerror=alert\(1\)>/);
  assert.equal(descendants(list).some((node) => node.tag === 'img'), false);
  assert.match(elementText(list), /<b>View offer<\/b>/);
  assert.match(elementText(list), /Would attempt/);
  assert.match(elementText(list), /Would skip/);
  assert.equal(descendants(list).some((node) => node.tag === 'a'), false);
  const disclosure = descendants(list).find((node) => node.tag === 'details');
  assert.equal(disclosure.children[0].tag, 'summary');
  const linkList = descendants(disclosure).find((node) => node.tag === 'ul');
  assert.equal(linkList.role, 'list');
  assert.doesNotMatch(elementText(list), /https?:\/\//);
  assert.match(elementText(list), /Could not inspect this email/);
  ui.authChanged(null);
  assert.match(ui.elements['gmail-simulation-status'].textContent, /No sample run yet/);
  assert.equal(list.children.length, 0);
});

test('sample UI rejects destination-like labels before rendering them', async () => {
  const ui = setup({ replies: { simulate_preview: { ok: true, status: 'complete', counts: {
    examined: 1, unsupported: 0, clickCandidates: 1, clickSelected: 0,
    unsubscribeCandidates: 0, unsubscribeSelected: 0,
  }, messages: [{
    subject: 'Offer', sender: 'sender@example.test', status: 'inspected',
    clickCandidates: 1, clickSelected: 0, unsubscribeCandidates: 0, unsubscribeSelected: 0,
    links: [{ kind: 'click', label: 'https://private.example/landing', decision: 'would_skip' }],
  }] } } });
  await settle();
  ui.elements['gmail-simulate'].fire();
  await settle();
  assert.match(ui.elements['gmail-simulation-status'].textContent, /sample response was invalid/i);
  assert.equal(ui.elements['gmail-simulation-list'].children.length, 0);
});

test('calendar labels recorded samples as hypothetical', async () => {
  const ui = setup({ replies: { history: { ok: true, incomplete: false, entries: [{
    event: 'run', runType: 'sample', status: 'complete', timestamp: new Date().toISOString(),
    counts: { examined: 1, clickCandidates: 3, clickSelected: 1, unsubscribeCandidates: 1, unsubscribeSelected: 0 },
  }] } } });
  await settle();
  assert.match(elementText(ui.elements['gmail-history-list']), /Sample only · Complete.*1\/3 click links selected/);
});

test('calendar renders one accessible dot per recorded outcome with hover and keyboard details', async () => {
  const timestamp = '2026-04-15T12:00:00Z';
  const ui = setup({ now: timestamp, replies: { history: { ok: true, incomplete: false, entries: [
    { event: 'run', runType: 'scheduled', timestamp, status: 'completed', counts: { examined: 2 } },
    { event: 'run', runType: 'scheduled', timestamp, status: 'failed' },
    { event: 'run', runType: 'sample', timestamp, status: 'incomplete' },
  ] } } });
  await settle();
  const calendar = ui.elements['gmail-calendar'];
  const markers = descendants(calendar).filter((node) => node.tag === 'button');
  assert.equal(markers.length, 3);
  assert.match(markers[0].className, /is-complete/);
  assert.match(markers[1].className, /is-failed/);
  assert.match(markers[2].className, /is-attention/);
  assert.match(markers[0]['aria-label'], /Scheduled attempt · Completed/);
  const marker = descendants(calendar).find((node) => node.className === 'gmail-calendar-marker');
  const tip = marker.children[1];
  assert.equal(tip.hidden, true);
  marker.fire('mouseenter');
  assert.equal(tip.hidden, false);
  assert.match(tip.textContent, /2 emails examined/);
  ui.windowListeners.keydown({ key: 'Escape' });
  assert.equal(tip.hidden, true);
  marker.fire('mouseleave');
  markers[0].fire('focus');
  assert.equal(tip.hidden, false);
  assert.equal(markers[0]['aria-expanded'], 'true');
  markers[0].fire('blur');
  assert.equal(tip.hidden, true);
  assert.doesNotMatch(elementText(calendar), /attempts|Upcoming scheduled/);
  assert.match(html, /none are available while scheduling is disabled/);
});

test('renders untrusted messages as text and submits only the confirmed selected read messages', async () => {
  const ui = setup({ replies: {
    list_review: { ok: true, status: 'complete', reviewId: 'review', messages: [{ id: 'm1', subject: '<img src=x onerror=alert(1)>', from: 'sender' }], nextPageToken: 'next', incomplete: true },
    request_batch_trash: { ok: true, status: 'batch_complete', results: [{ messageId: 'm1', status: 'no_longer_eligible' }], stopped: 'no_longer_eligible' },
  } });
  await settle(); ui.elements['gmail-review'].fire(); await settle();
  const list = ui.elements['gmail-review-list'];
  assert.ok(descendants(list).some((node) => node.textContent === '<img src=x onerror=alert(1)>'));
  assert.equal(descendants(list).some((node) => ['img', 'script', 'iframe', 'a'].includes(node.tag)), false);
  assert.equal(ui.elements['gmail-review-next'].disabled, false);
  chooseMessage(ui, 'm1'); ui.elements['gmail-trash-selected'].fire(); await settle();
  assert.deepEqual(ui.calls.find((call) => call.body.action === 'request_batch_trash').body, { action: 'request_batch_trash', reviewId: 'review', messageIds: ['m1'], startImmediately: true });
  assert.equal(ui.confirmations.length, 0, 'batch confirmation is server-provided, not an additional browser dialog');
  assert.match(ui.elements['gmail-result'].textContent, /no longer eligible/i);
  assert.equal(ui.elements['gmail-trash-selected'].disabled, true);
});

test('displays recipient headers safely and makes missing addresses explicit', async () => {
  const ui = setup({ replies: {
    list_review: { ok: true, status: 'complete', reviewId: 'review', incomplete: false, messages: [
      { id: 'm1', subject: 'Test', toRecipients: ['to@example.test'], ccRecipients: ['<img>'], bccRecipients: ['bcc@example.test'] },
      { id: 'm2', subject: 'No recipients' },
    ] },
  } });
  await settle(); ui.elements['gmail-review'].fire(); await settle();
  const list = ui.elements['gmail-review-list'];
  assert.match(elementText(list), /To: to@example\.test · Cc: <img> · Bcc: bcc@example\.test/);
  assert.match(elementText(list), /Recipients unavailable/);
  assert.equal(descendants(list).some((node) => ['img', 'script', 'iframe', 'a'].includes(node.tag)), false);
});

test('Google approval choices are rendered verbatim and never sent without explicit selection', async () => {
  const challenge = { ok: true, status: 'approval_required', reviewId: 'review', approvalId: 'approval', inputRequests: {
    approval_choice: { method: 'elicitation/create', params: { mode: 'form', message: '<b>Google question</b>', requestedSchema: { properties: {
      approval_choice: { title: 'Choose', enum: ['allow_once', 'deny_once'], enumNames: ['Allow once', '<deny>'] },
    } } } },
  } };
  const ui = setup({ replies: { list_review: challenge, respond_approval: { ok: true, status: 'denied' } } });
  await settle(); ui.elements['gmail-review'].fire(); await settle();
  const box = ui.elements['gmail-approval'];
  assert.equal(box.children[0].textContent, '<b>Google question</b>');
  const nodes = descendants(box);
  const submit = nodes.find((x) => x.textContent === 'Submit selected response');
  submit.fire(); await settle();
  assert.equal(ui.calls.filter((call) => call.body.action === 'respond_approval').length, 0);
  const radio = nodes.find((x) => x.tag === 'input' && x.value === 'deny_once');
  radio.fire('change'); submit.fire(); await settle();
  const body = ui.calls.find((call) => call.body.action === 'respond_approval').body;
  assert.deepEqual(body, { action: 'respond_approval', reviewId: 'review', approvalId: 'approval', inputResponses: { approval_choice: { action: 'accept', content: { approval_choice: 'deny_once' } } } });
  assert.match(ui.elements['gmail-result'].textContent, /denied/);
});

test('unsupported approval form fails closed without sending a response', async () => {
  const ui = setup({ replies: { list_review: { ok: true, status: 'approval_required', reviewId: 'review', approvalId: 'approval', inputRequests: { other: {} } } } });
  await settle(); ui.elements['gmail-review'].fire(); await settle();
  assert.match(ui.elements['gmail-result'].textContent, /unsupported approval/);
  assert.equal(ui.elements['gmail-review'].disabled, true);
  assert.equal(ui.calls.filter((call) => call.body.action === 'respond_approval').length, 0);
});

test('start requires explicit confirmation and a blocked scheduler cannot be started', async () => {
  const cancelled = setup({ confirm: false });
  await settle(); cancelled.elements['gmail-start'].fire(); await settle();
  assert.equal(cancelled.calls.filter((call) => call.body.action === 'start').length, 0);
  const blocked = setup({ replies: { status: { ok: true, connected: true, config, blocked: true } } });
  await settle();
  assert.equal(blocked.elements['gmail-start'].disabled, true);
  assert.match(blocked.elements['gmail-state'].textContent, /blocked/);
});

test('uncertain Trash outcome disables mutations and exposes only read-only recovery', async () => {
  const ui = setup({ replies: {
    list_review: { ok: true, status: 'complete', reviewId: 'review', messages: [{ id: 'm1' }], incomplete: false },
    request_batch_trash: new Error('network failure'),
  } });
  await settle(); ui.elements['gmail-review'].fire(); await settle();
  chooseMessage(ui, 'm1'); ui.elements['gmail-trash-selected'].fire(); await settle();
  assert.match(ui.elements['gmail-result'].textContent, /outcome is unknown/);
  assert.equal(ui.elements['gmail-review-list'].children.length, 0);
  assert.equal(ui.calls.filter((call) => call.body.action === 'request_batch_trash').length, 1);
  assert.equal(ui.elements['gmail-trash-selected'].disabled, true);
  assert.equal(ui.elements['gmail-batch-check'].disabled, false);
  assert.equal(ui.elements['gmail-review'].disabled, true);
});

test('OAuth redirects only to Google with the same-origin engagement callback', async () => {
  const status = { ok: true, connected: false, config };
  const callback = 'https://lab.example/profile-viewer/gmail-engagement.html';
  const url = 'https://accounts.google.com/o/oauth2/v2/auth?state=state1&redirect_uri=' + encodeURIComponent(callback);
  const ui = setup({ replies: { status, start_oauth: { ok: true, authorizationUrl: url } } });
  await settle(); ui.elements['gmail-connect'].fire(); await settle();
  assert.equal(ui.location.assigned, url);
  assert.equal(JSON.parse(ui.storage.get('aepGmailEngagementOAuth')).state, 'state1');
  const bad = setup({ replies: { status, start_oauth: { ok: true, authorizationUrl: url.replace('lab.example', 'evil.example') } } });
  await settle(); bad.elements['gmail-connect'].fire(); await settle();
  assert.equal(bad.location.assigned, undefined);
  assert.match(bad.elements['gmail-result'].textContent, /invalid Google authorization/);
});

test('failed OAuth completion refreshes a stranded transition without losing its error', async () => {
  const ui = setup({
    callback: { code: 'code', state: 'state1' },
    oauthPending: { state: 'state1', verifier: 'v'.repeat(43) },
    replies: {
      finish_oauth: { ok: false, httpStatus: 502, code: 'GMAIL_CONNECTION_EXCHANGE', requestId: 'req-123' },
      status: { ok: true, connected: false, config, credentialTransitionActive: true },
    },
  });
  await settle();
  assert.deepEqual(ui.calls.map((call) => call.body.action), ['finish_oauth', 'status', 'history', 'summary']);
  assert.equal(ui.elements['gmail-reconcile-credential'].hidden, false);
  assert.equal(ui.elements['gmail-reconcile-credential'].disabled, false);
  assert.match(ui.elements['gmail-result'].textContent, /HTTP 502.*GMAIL_CONNECTION_EXCHANGE.*req-123/);
  assert.equal(ui.elements['gmail-start'].disabled, true);
});

test('failed OAuth completion keeps its error if status refresh also fails', async () => {
  const ui = setup({
    callback: { code: 'code', state: 'state1' },
    oauthPending: { state: 'state1', verifier: 'v'.repeat(43) },
    replies: {
      finish_oauth: { ok: false, httpStatus: 502, code: 'GMAIL_CONNECTION_EXCHANGE' },
      status: { ok: false, httpStatus: 503 },
    },
  });
  await settle();
  assert.match(ui.elements['gmail-result'].textContent, /GMAIL_CONNECTION_EXCHANGE.*Status refresh failed/);
  assert.equal(ui.elements['gmail-reconcile-credential'].hidden, true);
  assert.equal(ui.elements['gmail-start'].disabled, true);
});

test('recovery requires acknowledgement and remains paused until explicit restart', async () => {
  let blocked = true;
  const responses = {
    status: () => ({ ok: true, connected: true, config, blocked, recoveryEligibleAt: '2026-12-07T10:00:00.000Z' }),
    recover: () => { blocked = false; return { ok: true }; },
  };
  const cancelled = setup({ replies: responses, confirm: false });
  await settle();
  assert.match(cancelled.elements['gmail-recovery-status'].textContent, /2026-12-07T10:00:00.000Z/);
  cancelled.elements['gmail-recover'].fire(); await settle();
  assert.equal(cancelled.calls.filter((call) => call.body.action === 'recover').length, 0);

  const ui = setup({ replies: responses });
  await settle();
  assert.equal(ui.elements['gmail-start'].disabled, true);
  ui.elements['gmail-recover'].fire(); await settle();
  assert.deepEqual(ui.calls.find((call) => call.body.action === 'recover').body, { action: 'recover', acknowledgeUnknownOutcomes: true });
  assert.match(ui.elements['gmail-state'].textContent, /disabled on this server/);
  assert.match(ui.elements['gmail-result'].textContent, /remains paused/);
  assert.equal(ui.elements['gmail-recover'].disabled, true);
  assert.equal(ui.calls.filter((call) => call.body.action === 'start').length, 0);
});

test('error diagnostics expose only safe request identifiers and codes', async () => {
  const ui = setup({ replies: { status: { ok: false, httpStatus: 503, code: 'GMAIL_UNAVAILABLE', requestId: 'req-123', error: 'private body', token: 'secret' } } });
  await settle();
  assert.match(ui.elements['gmail-result'].textContent, /Code: GMAIL_UNAVAILABLE · Request ID: req-123/);
  assert.doesNotMatch(ui.elements['gmail-result'].textContent, /private body|secret/);
  const malicious = setup({ replies: { status: { ok: false, httpStatus: 500, code: '<script>', requestId: 'id?token=secret' } } });
  await settle();
  assert.doesNotMatch(malicious.elements['gmail-result'].textContent, /script|secret/);
});

test('a completed server-confirmed preview is required before Start', async () => {
  let previewReady = false;
  const ui = setup({ replies: {
    status: () => ({ ok: true, connected: true, config, previewReady, automationAvailable: true }),
    preview: () => { previewReady = true; return { ok: true, status: 'complete', messages: [] }; },
  } });
  await settle();
  assert.equal(ui.elements['gmail-start'].disabled, true);
  ui.elements['gmail-preview'].fire(); await settle();
  assert.equal(ui.elements['gmail-start'].disabled, false);
  assert.match(ui.elements['gmail-result'].textContent, /Preview completed/);

  const unconfirmed = setup({ replies: {
    status: { ok: true, connected: true, config },
    preview: { ok: true, status: 'complete', messages: [] },
  } });
  await settle();
  unconfirmed.elements['gmail-preview'].fire(); await settle();
  assert.equal(unconfirmed.elements['gmail-start'].disabled, true);
  assert.match(unconfirmed.elements['gmail-result'].textContent, /did not confirm/);
});

test('later mailbox pages are browsable but cannot be selected for engagement', async () => {
  const ui = setup({ replies: {
    status: { ok: true, connected: true, config: { ...config, searchQuery: '' }, previewReady: true, automationAvailable: true },
    preview: { ok: true, status: 'complete', previewReady: true, incomplete: false,
      messages: [{ id: 'm1', subject: 'First' }], nextPageToken: 'next', pageRevision: 7 },
    browse_mailbox: { ok: true, status: 'complete', incomplete: false, messages: [{ id: 'm2', subject: 'Second' }] },
  } });
  await settle();
  ui.elements['gmail-preview'].fire(); await settle(); await settle();
  assert.equal(ui.elements['gmail-preview-next'].disabled, false);
  ui.elements['gmail-preview-next'].fire(); await settle();
  assert.deepEqual(ui.calls.find((call) => call.body.action === 'browse_mailbox').body,
    { action: 'browse_mailbox', pageToken: 'next', pageRevision: 7 });
  assert.match(elementText(ui.elements['gmail-preview-list']), /Second/);
  assert.match(ui.elements['gmail-preview-status'].textContent, /read-only/i);
  assert.equal(ui.elements['gmail-preview-next'].disabled, true);
  assert.equal(ui.elements['gmail-start'].disabled, true);
  const selection = descendants(ui.elements['gmail-preview-list']).find((node) => node.tag === 'input');
  assert.equal(selection.disabled, true);
  selection.checked = true; selection.fire('change');
  ui.elements['gmail-engage-manual'].fire(); ui.elements['gmail-start'].fire(); await settle();
  assert.equal(selection.checked, false);
  assert.equal(ui.calls.some((call) => ['engage_manual', 'start'].includes(call.body.action)), false);
});

test('active credential transition locks controls while retaining status refresh', async () => {
  const ui = setup({ replies: { status: { ok: true, connected: true, config, previewReady: true, automationAvailable: true, credentialTransitionActive: true } } });
  await settle();
  assert.match(ui.elements['gmail-state'].textContent, /locked during credential transition/);
  for (const id of ['gmail-start', 'gmail-preview', 'gmail-review', 'gmail-disconnect', 'gmail-recover', 'gmail-config-fields']) {
    assert.equal(ui.elements[id].disabled, true, id);
  }
  assert.equal(ui.elements['gmail-refresh'].disabled, false);
  assert.equal(ui.elements['gmail-reconcile-credential'].hidden, false);
  assert.equal(ui.elements['gmail-reconcile-credential'].disabled, false);
  assert.equal(ui.elements['gmail-credential-recovery-help'].hidden, false);
});

test('credential recovery is hidden without an authorized active transition and requires confirmation', async () => {
  assert.match(html, /Sent revocations, pending disconnects and older transitions stay locked/);
  assert.match(html, /even if Google accepted the revocation/);
  assert.match(html, /timeout or retry does not prove safety/);
  assert.match(css, /#gmail-reconcile-credential\[hidden\]\s*\{\s*display:\s*none\s*;/);
  for (const options of [{}, { verified: false }, { replies: { status: { ok: false, httpStatus: 403 } } }]) {
    const ui = setup(options);
    await settle();
    assert.equal(ui.elements['gmail-reconcile-credential'].hidden, true);
    assert.equal(ui.elements['gmail-reconcile-credential'].disabled, true);
    ui.elements['gmail-reconcile-credential'].fire();
    await settle();
    assert.equal(ui.calls.some((call) => call.body.action === 'reconcile_credential'), false);
  }
  const cancelled = setup({ confirm: false, replies: {
    status: { ok: true, connected: true, config, credentialTransitionActive: true },
  } });
  await settle();
  cancelled.elements['gmail-reconcile-credential'].fire();
  await settle();
  assert.equal(cancelled.calls.some((call) => call.body.action === 'reconcile_credential'), false);
});

test('credential recovery confirms, refreshes status and leaves automation paused', async () => {
  let active = true;
  const ui = setup({ replies: {
    status: () => ({ ok: true, connected: true, config, credentialTransitionActive: active, previewReady: false, automationAvailable: false }),
    reconcile_credential: () => { active = false; return { ok: true, status: 'reconciled', enabled: false }; },
  } });
  await settle();
  ui.elements['gmail-reconcile-credential'].fire();
  await settle();
  assert.deepEqual(ui.calls.find((call) => call.body.action === 'reconcile_credential').body,
    { action: 'reconcile_credential', acknowledgeReconciliation: true });
  assert.equal(ui.calls.filter((call) => call.body.action === 'status').length, 2);
  assert.equal(ui.elements['gmail-reconcile-credential'].hidden, true);
  assert.equal(ui.elements['gmail-start'].disabled, true);
  assert.match(ui.elements['gmail-result'].textContent, /remains paused.*fresh preview/i);
  assert.equal(ui.calls.some((call) => call.body.action === 'start'), false);
});

test('credential recovery tells the owner when Gmail needs reconnection', async () => {
  let active = true;
  const ui = setup({ replies: {
    status: () => ({ ok: true, connected: false, config, credentialTransitionActive: active }),
    reconcile_credential: () => { active = false; return { ok: true, status: 'reconciled', enabled: false }; },
  } });
  await settle();
  ui.elements['gmail-reconcile-credential'].fire();
  await settle();
  assert.match(ui.elements['gmail-result'].textContent, /Reconnect Gmail before continuing/);
  assert.equal(ui.elements['gmail-start'].disabled, true);
});

test('unsupported credential recovery refreshes status and explains the locked unknown outcome', async () => {
  const ui = setup({ replies: {
    status: { ok: true, connected: false, config, credentialTransitionActive: true, automationAvailable: false },
    reconcile_credential: { ok: false, httpStatus: 409, code: 'GMAIL_CREDENTIAL_RECOVERY_UNAVAILABLE', requestId: 'req-123' },
  } });
  await settle();
  ui.elements['gmail-reconcile-credential'].fire();
  await settle();
  assert.equal(ui.calls.filter((call) => call.body.action === 'status').length, 2);
  assert.match(ui.elements['gmail-result'].textContent, /Sent revocations.*cannot be safely reconciled/i);
  assert.match(ui.elements['gmail-result'].textContent, /even if Google accepted the request/i);
  assert.match(ui.elements['gmail-result'].textContent, /do not clear any remaining lock manually/i);
  assert.equal(ui.elements['gmail-reconcile-credential'].hidden, false);
  assert.equal(ui.elements['gmail-start'].disabled, true);
});

test('credential recovery cannot be submitted twice while its outcome is pending', async () => {
  let release, active = true;
  const waiting = new Promise((resolve) => { release = resolve; });
  const ui = setup({ replies: {
    status: () => ({ ok: true, connected: true, config, credentialTransitionActive: active }),
    reconcile_credential: () => waiting,
  } });
  await settle();
  ui.elements['gmail-reconcile-credential'].fire();
  await settle();
  assert.equal(ui.elements['gmail-reconcile-credential'].disabled, true);
  ui.elements['gmail-reconcile-credential'].fire();
  assert.equal(ui.calls.filter((call) => call.body.action === 'reconcile_credential').length, 1);
  active = false;
  release({ ok: true, status: 'reconciled', enabled: false });
  await settle();
  assert.match(ui.elements['gmail-result'].textContent, /transition recovered/i);
});

test('credential recovery fails closed when refreshed status is unavailable or inconsistent', async () => {
  for (const mode of ['unavailable', 'active', 'ready']) {
    let statusCalls = 0;
    const ui = setup({ replies: {
      status: () => {
        if (statusCalls++ === 0) return { ok: true, connected: true, config, credentialTransitionActive: true };
        if (mode === 'unavailable') return { ok: false, httpStatus: 503 };
        return { ok: true, connected: true, config, credentialTransitionActive: mode === 'active', previewReady: mode === 'ready', automationAvailable: true };
      },
      reconcile_credential: { ok: true, status: 'reconciled', enabled: false },
    } });
    await settle();
    ui.elements['gmail-reconcile-credential'].fire();
    await settle();
    assert.equal(ui.elements['gmail-start'].disabled, true, mode);
    assert.match(ui.elements['gmail-result'].textContent, /unknown|did not confirm/i);
    assert.doesNotMatch(ui.elements['gmail-result'].textContent, /transition recovered/i);
  }
});

test('malformed credential recovery response is not reported as success', async () => {
  let active = true;
  const ui = setup({ replies: {
    status: () => ({ ok: true, connected: true, config, credentialTransitionActive: active }),
    reconcile_credential: () => { active = false; return { ok: true, status: 'reconciled', enabled: true }; },
  } });
  await settle();
  ui.elements['gmail-reconcile-credential'].fire();
  await settle();
  assert.match(ui.elements['gmail-result'].textContent, /recovery was not confirmed/i);
  assert.equal(ui.calls.filter((call) => call.body.action === 'status').length, 2);
  assert.equal(ui.elements['gmail-start'].disabled, true);
});

test('automation stays disabled unless the server explicitly enables it', async () => {
  const ui = setup({ replies: { status: { ok: true, connected: true, config, previewReady: true, automationAvailable: false } } });
  await settle();
  assert.equal(ui.elements['gmail-start'].disabled, true);
  assert.match(ui.elements['gmail-state'].textContent, /disabled on this server/);
  assert.match(ui.elements['gmail-engagement-availability'].textContent, /Manual, batch and scheduled link actions are disabled/);
});

test('a saved enabled flag does not imply link actions are available', async () => {
  const ui = setup({ replies: { status: { ok: true, connected: true,
    config: { ...config, enabled: true }, previewReady: false, automationAvailable: false } } });
  await settle();
  assert.match(ui.elements['gmail-state'].textContent, /disabled on this server/);
  assert.equal(ui.elements['gmail-start'].disabled, true);
  assert.equal(ui.elements['gmail-pause'].disabled, false);
});

test('preview approval without a resumable request is explained without sending an answer', async () => {
  const ui = setup({ replies: {
    status: { ok: true, connected: true, config, automationAvailable: true },
    preview: { ok: true, status: 'approval_required', previewReady: false },
  } });
  await settle();
  ui.elements['gmail-preview'].fire();
  await settle();
  assert.match(ui.elements['gmail-result'].textContent, /cannot resume that approval/i);
  assert.equal(ui.calls.some((call) => call.body.action === 'respond_approval'), false);
  assert.equal(ui.elements['gmail-start'].disabled, true);
});

test('disconnect is unavailable throughout the pilot and cannot issue a request', async () => {
  for (const connected of [true, false]) {
    const ui = setup({ replies: { status: { ok: true, connected, config, automationAvailable: false } } });
    await settle();
    assert.equal(ui.elements['gmail-disconnect'].disabled, true);
    ui.elements['gmail-disconnect'].fire();
    await settle();
    assert.equal(ui.calls.some((call) => call.body.action === 'disconnect'), false);
  }
  assert.match(html, /Disconnect and Google revocation are unavailable during this pilot/);
  assert.match(html, /Existing Google grants are not revoked by the Lab/);
});

test('previews stay text-only and never enable read-message selection or Trash', async () => {
  const ui = setup({ replies: {
    preview: { ok: true, status: 'complete', messages: [{ id: 'preview-1', subject: '<svg/onload=alert(1)>', sender: '<sender>', snippet: '<a href="https://example.test">Untrusted preview</a>' }] },
  } });
  await settle(); ui.elements['gmail-preview'].fire(); await settle();
  const nodes = descendants(ui.elements['gmail-preview-list']);
  assert.ok(nodes.some((node) => node.tag === 'summary'));
  assert.ok(nodes.some((node) => node.textContent === '<a href="https://example.test">Untrusted preview</a>'));
  assert.equal(nodes.filter((node) => node.tag === 'input').length, 1);
  assert.equal(nodes.some((node) => ['a', 'img', 'svg', 'iframe'].includes(node.tag)), false);
  assert.match(elementText(ui.elements['gmail-preview-list']), /does not mark the message as read/);
  assert.equal(ui.elements['gmail-preview-count'].textContent, '1 message');
  assert.equal(ui.elements['gmail-select-all'].disabled, true);
  assert.equal(ui.elements['gmail-trash-selected'].disabled, true);
  assert.equal(ui.elements['gmail-review-list'].children.length, 0);
  assert.deepEqual(ui.calls.map((call) => call.body.action), ['status', 'history', 'summary', 'preview', 'status', 'history', 'summary']);
});

test('engagement requires an available policy, explicit selection and confirmation', async () => {
  for (const [action, count] of [['engage_manual', 1], ['engage_batch', 2]]) {
    const ui = setup({ replies: {
      preview: { ok: true, status: 'complete', messages: [{ id: 'm1' }, { id: 'm2' }] },
      [action]: { ok: true, status: 'completed', counts: { http_2xx: 1 } },
    } });
    await settle(); ui.elements['gmail-preview'].fire(); await settle();
    const selections = descendants(ui.elements['gmail-preview-list']).filter((node) => node.tag === 'input');
    for (const input of selections.slice(0, count)) { input.checked = true; input.fire('change'); }
    const button = ui.elements[action === 'engage_manual' ? 'gmail-engage-manual' : 'gmail-engage-batch'];
    assert.equal(button.disabled, false);
    button.fire(); await settle(); await settle();
    assert.deepEqual(Array.from(ui.calls.find((call) => call.body.action === action).body.messageIds),
      count === 1 ? ['m1'] : ['m1', 'm2']);
    assert.match(ui.elements['gmail-result'].textContent, /does not verify its destination or an AJO click event/i);
    assert.equal(ui.elements['gmail-preview-list'].children.length, 0);
    assert.equal(ui.confirmations.length, 1);
    assert.match(ui.confirmations[0], /will not be marked as read/i);
  }
  const unavailable = setup({ replies: {
    status: { ok: true, connected: true, config, previewReady: true, automationAvailable: false },
    preview: { ok: true, status: 'complete', messages: [{ id: 'm1' }] },
  } });
  await settle(); unavailable.elements['gmail-preview'].fire(); await settle();
  const input = descendants(unavailable.elements['gmail-preview-list']).find((node) => node.tag === 'input');
  assert.equal(input.disabled, true);
  assert.equal(unavailable.elements['gmail-engage-manual'].disabled, true);
});

test('manual confirmation discloses the saved mark-as-read choice', async () => {
  const ui = setup({ confirm: false, replies: {
    status: { ok: true, connected: true, config: { ...config, markAsRead: true }, previewReady: true, automationAvailable: true },
    preview: { ok: true, status: 'complete', messages: [{ id: 'm1' }] },
  } });
  await settle(); ui.elements['gmail-preview'].fire(); await settle();
  const input = descendants(ui.elements['gmail-preview-list']).find((node) => node.tag === 'input');
  input.checked = true; input.fire('change');
  ui.elements['gmail-engage-manual'].fire();
  assert.match(ui.confirmations[0], /will be marked as read/i);
});

test('a stopped first-hop redirect is not presented as a confirmed click', async () => {
  const ui = setup({ replies: {
    preview: { ok: true, status: 'complete', messages: [{ id: 'm1' }] },
    engage_manual: { ok: true, status: 'http_redirect', counts: { http_2xx: 0 } },
  } });
  await settle(); ui.elements['gmail-preview'].fire(); await settle();
  const input = descendants(ui.elements['gmail-preview-list']).find((node) => node.tag === 'input');
  input.checked = true; input.fire('change');
  ui.elements['gmail-engage-manual'].fire(); await settle(); await settle();
  assert.match(ui.elements['gmail-result'].textContent, /Click sent; destination response not verified/);
  assert.match(ui.elements['gmail-result'].textContent, /Link actions recorded: 0/);
});

test('page selection has a native indeterminate state and preparing a batch never answers its confirmation', async () => {
  const ui = setup({ confirm: false, replies: {
    list_review: { ok: true, status: 'complete', reviewId: 'review', messages: [{ id: 'm1' }, { id: 'm2' }, { id: 'm2' }] },
    request_batch_trash: approvalChallenge('local', 'Move exactly 2 selected read messages to Gmail Trash? Additional Gmail approvals may still be required.'),
  } });
  await settle(); ui.elements['gmail-review'].fire(); await settle();
  assert.equal(ui.elements['gmail-review-list'].children.length, 2);
  chooseMessage(ui, 'm1');
  assert.equal(ui.elements['gmail-select-all'].indeterminate, true);
  assert.equal(ui.elements['gmail-select-all'].checked, false);
  chooseAll(ui);
  assert.equal(ui.elements['gmail-select-all'].indeterminate, false);
  assert.equal(ui.elements['gmail-select-all'].checked, true);
  assert.ok(descendants(ui.elements['gmail-review-list']).filter((node) => node.tag === 'input').every((node) => node.checked));
  assert.match(ui.elements['gmail-selection-status'].textContent, /2 of 2 selected/);
  assert.equal(ui.calls.some((call) => call.body.action === 'request_batch_trash'), false);
  chooseMessage(ui, 'm2', false);
  assert.equal(ui.elements['gmail-select-all'].indeterminate, true);
  chooseAll(ui, false);
  assert.equal(ui.elements['gmail-trash-selected'].disabled, true);
  chooseAll(ui);
  ui.elements['gmail-trash-selected'].fire(); await settle();
  assert.equal(ui.calls.filter((call) => call.body.action === 'request_batch_trash').length, 1);
  assert.equal(ui.confirmations.length, 0);
  assert.match(elementText(ui.elements['gmail-approval']), /2 selected messages/);
  assert.equal(ui.calls.some((call) => call.body.action === 'respond_approval'), false);
});

test('trash starts on click and presents provider approval as direct choices', async () => {
  const approval = approvalChallenge('provider', 'Allow this Gmail action?');
  approval.inputRequests.approval_choice.params.requestedSchema.properties.approval_choice = {
    enum: ['ALLOW_ONCE', 'DENY_ONCE'], enumNames: ['Allow once', "Don't allow"],
  };
  const ui = setup({ replies: {
    list_review: { ok: true, status: 'complete', reviewId: 'review', messages: [{ id: 'm1' }] },
    request_batch_trash: approval,
    respond_approval: { ok: true, status: 'batch_complete', results: [{ messageId: 'm1', status: 'trashed' }] },
  } });
  await settle(); ui.elements['gmail-review'].fire(); await settle(); chooseAll(ui);
  ui.elements['gmail-trash-selected'].fire(); await settle();
  assert.equal(ui.calls.find((call) => call.body.action === 'request_batch_trash').body.startImmediately, true);
  assert.equal(ui.calls.some((call) => call.body.action === 'respond_approval'), false);
  const nodes = descendants(ui.elements['gmail-approval']);
  assert.equal(nodes.some((node) => node.tag === 'input'), false);
  nodes.find((node) => node.textContent === 'Allow once').fire(); await settle();
  assert.equal(ui.calls.find((call) => call.body.action === 'respond_approval').body.inputResponses.approval_choice.content.approval_choice, 'ALLOW_ONCE');
  assert.match(ui.elements['gmail-batch-status'].textContent, /1 of 1 messages confirmed moved/);
  assert.equal(ui.elements['gmail-batch-status'].focused, true);
});

test('a direct batch continues the remaining selected messages without another confirmation', async () => {
  const ui = setup({ replies: {
    list_review: { ok: true, status: 'complete', reviewId: 'review', messages: [{ id: 'm1' }, { id: 'm2' }] },
    request_batch_trash: { ok: true, status: 'batch_continue', reviewId: 'review', continuationId: 'next', remaining: 1, results: [{ messageId: 'm1', status: 'trashed' }] },
    continue_batch_trash: { ok: true, status: 'batch_complete', results: [{ messageId: 'm1', status: 'trashed' }, { messageId: 'm2', status: 'trashed' }] },
  } });
  await settle(); ui.elements['gmail-review'].fire(); await settle(); chooseAll(ui);
  ui.elements['gmail-trash-selected'].fire(); await settle();
  assert.deepEqual(ui.calls.filter((call) => ['request_batch_trash', 'continue_batch_trash', 'respond_approval'].includes(call.body.action)).map((call) => call.body.action),
    ['request_batch_trash', 'continue_batch_trash']);
  assert.match(ui.elements['gmail-batch-status'].textContent, /2 of 2 messages confirmed moved/);
});

test('pagination, status refresh and failed review loads invalidate stale selections', async () => {
  let page = 0;
  const ui = setup({ replies: {
    list_review: (body) => {
      if (page++ === 0) return { ok: true, status: 'complete', reviewId: 'old', nextPageToken: 'next', messages: [{ id: 'm1' }] };
      assert.equal(body.pageToken, 'next');
      return { ok: true, status: 'complete', reviewId: 'new', messages: [{ id: 'm2' }] };
    },
  } });
  await settle(); ui.elements['gmail-review'].fire(); await settle();
  const stale = chooseMessage(ui, 'm1');
  ui.elements['gmail-review-next'].fire(); await settle();
  assert.match(ui.elements['gmail-selection-status'].textContent, /0 of 1/);
  assert.equal(ui.elements['gmail-trash-selected'].disabled, true);
  stale.checked = true; stale.fire('change');
  assert.match(ui.elements['gmail-selection-status'].textContent, /0 of 1/);
  chooseMessage(ui, 'm2');
  ui.elements['gmail-refresh'].fire(); await settle();
  assert.equal(ui.elements['gmail-review-list'].children.length, 0);
  assert.equal(ui.elements['gmail-select-all'].disabled, true);
  ui.elements['gmail-trash-selected'].fire(); await settle();
  assert.equal(ui.calls.some((call) => call.body.action === 'request_batch_trash'), false);

  let reads = 0;
  const failed = setup({ replies: {
    list_review: () => reads++ ? { ok: false, httpStatus: 503 } : { ok: true, status: 'complete', reviewId: 'r', messages: [{ id: 'm1' }] },
  } });
  await settle(); failed.elements['gmail-review'].fire(); await settle();
  chooseMessage(failed, 'm1'); failed.elements['gmail-review'].fire(); await settle();
  assert.equal(failed.elements['gmail-review-list'].children.length, 0);
  assert.equal(failed.elements['gmail-trash-selected'].disabled, true);
});

test('review without server proof of a review ID cannot expose selectable messages', async () => {
  const ui = setup({ replies: { list_review: { ok: true, status: 'complete', messages: [{ id: 'm1' }] } } });
  await settle(); ui.elements['gmail-review'].fire(); await settle();
  assert.match(ui.elements['gmail-result'].textContent, /did not confirm a read-message review/);
  assert.equal(ui.elements['gmail-review-list'].children.length, 0);
  assert.equal(ui.elements['gmail-select-all'].disabled, true);
});

test('batch Trash requires its local confirmation then every Google challenge explicitly', async () => {
  const ui = setup({ replies: {
    list_review: { ok: true, status: 'complete', reviewId: 'review', messages: [{ id: 'm1' }, { id: 'm2' }] },
    request_batch_trash: approvalChallenge('local'),
    respond_approval: (body) => body.approvalId === 'local' ? approvalChallenge('first', 'Google approval first') : body.approvalId === 'first' ? approvalChallenge('second', 'Google approval second') : { ok: true, status: 'batch_complete', results: [{ messageId: 'm1', status: 'trashed' }, { messageId: 'm2', status: 'trashed' }] },
  } });
  await settle(); ui.elements['gmail-review'].fire(); await settle(); chooseAll(ui);
  ui.elements['gmail-trash-selected'].fire(); await settle();
  assert.equal(ui.elements['gmail-trash-selected'].disabled, true);
  assert.equal(ui.calls.some((call) => call.body.action === 'respond_approval'), false);
  ui.elements['gmail-refresh'].fire(); await settle();
  assert.equal(ui.elements['gmail-approval'].hidden, false);
  for (const approvalId of ['local', 'first', 'second']) {
    const nodes = descendants(ui.elements['gmail-approval']);
    const submit = nodes.find((node) => node.textContent === 'Submit selected response');
    const before = ui.calls.filter((call) => call.body.action === 'respond_approval').length;
    submit.fire(); await settle();
    assert.equal(ui.calls.filter((call) => call.body.action === 'respond_approval').length, before);
    nodes.find((node) => node.tag === 'input' && node.value === 'allow_once').fire('change');
    submit.fire(); await settle();
    assert.equal(ui.calls.filter((call) => call.body.action === 'respond_approval').at(-1).body.approvalId, approvalId);
  }
  assert.equal(ui.confirmations.length, 0);
  assert.equal(ui.calls.filter((call) => call.body.action === 'request_batch_trash').length, 1);
  assert.match(ui.elements['gmail-batch-status'].textContent, /2 of 2 messages confirmed moved/);
  assert.equal(ui.elements['gmail-approval'].hidden, true);
  assert.equal(ui.elements['gmail-review-list'].children.length, 0);
});

test('partial, malformed and omitted batch outcomes are not reported as successful moves', async () => {
  const ui = setup({ replies: {
    list_review: { ok: true, status: 'complete', reviewId: 'review', messages: [{ id: 'm1', subject: 'Moved' }, { id: 'm2', subject: 'Denied' }, { id: 'm3', subject: '<script>Missing</script>' }, { id: 'm4', subject: 'Invalid' }] },
    request_batch_trash: { ok: true, status: 'batch_complete', stopped: 'denied', results: [{ messageId: 'm1', status: 'trashed' }, { messageId: 'm2', status: 'denied' }, { messageId: 'm4', status: '<script>secret</script>' }, { messageId: 'other', status: 'trashed' }] },
  } });
  await settle(); ui.elements['gmail-review'].fire(); await settle(); chooseAll(ui);
  ui.elements['gmail-trash-selected'].fire(); await settle();
  assert.match(ui.elements['gmail-batch-status'].textContent, /1 of 4 messages confirmed moved/);
  assert.match(ui.elements['gmail-batch-status'].textContent, /Batch stopped: approval denied/);
  assert.match(ui.elements['gmail-batch-status'].textContent, /2 outcome\(s\) unknown or not reported/);
  assert.equal(ui.elements['gmail-batch-results'].children.length, 4);
  assert.ok(descendants(ui.elements['gmail-batch-results']).some((node) => node.textContent === '<script>Missing</script>'));
  assert.doesNotMatch(elementText(ui.elements['gmail-batch-results']), /secret/);
  assert.equal(ui.elements['gmail-select-all'].disabled, true);
});

test('auth changes erase inbox previews, selections, approval forms and previous results', async () => {
  for (const fail of [false, true]) {
    const ui = setup({ replies: {
      preview: { ok: true, status: 'complete', messages: [{ id: 'm1', subject: 'Private preview' }] },
      list_review: { ok: true, status: 'complete', reviewId: 'review', messages: [{ id: 'm1' }] },
    } });
    await settle(); ui.elements['gmail-preview'].fire(); await settle();
    ui.elements['gmail-review'].fire(); await settle(); chooseAll(ui);
    if (fail) ui.authError(); else ui.authChanged(null);
    assert.equal(ui.elements['gmail-preview-list'].children.length, 0);
    assert.equal(ui.elements['gmail-review-list'].children.length, 0);
    assert.equal(ui.elements['gmail-approval'].hidden, true);
    assert.equal(ui.elements['gmail-batch-summary'].hidden, true);
    assert.equal(ui.elements['gmail-trash-selected'].disabled, true);
  }
});

test('cancelling the server batch confirmation sends only that explicit cancellation', async () => {
  const ui = setup({ replies: {
    list_review: { ok: true, status: 'complete', reviewId: 'review', messages: [{ id: 'm1', subject: 'Selected mail' }] },
    request_batch_trash: approvalChallenge('local'),
    respond_approval: { ok: true, status: 'batch_complete', results: [{ messageId: 'm1', status: 'cancelled' }], stopped: 'cancelled' },
  } });
  await settle(); ui.elements['gmail-review'].fire(); await settle(); chooseAll(ui);
  ui.elements['gmail-trash-selected'].fire(); await settle();
  assert.match(elementText(ui.elements['gmail-approval']), /1 selected message/);
  assert.match(elementText(ui.elements['gmail-approval']), /Selected mail/);
  assert.equal(ui.calls.some((call) => call.body.action === 'respond_approval'), false);
  descendants(ui.elements['gmail-approval']).find((node) => node.textContent === 'Cancel approval').fire(); await settle();
  assert.deepEqual(ui.calls.find((call) => call.body.action === 'respond_approval').body, {
    action: 'respond_approval', reviewId: 'review', approvalId: 'local',
    inputResponses: { approval_choice: { action: 'cancel' } },
  });
  assert.match(ui.elements['gmail-batch-status'].textContent, /0 of 1 messages confirmed moved/);
  assert.match(ui.elements['gmail-batch-status'].textContent, /approval cancelled/);
  assert.equal(ui.confirmations.length, 0);
});

test('preview failures remove old snapshots and end the loading status', async () => {
  let previews = 0;
  const ui = setup({ replies: {
    preview: () => previews++ ? new Error('network failure') : { ok: true, status: 'complete', messages: [{ id: 'm1', subject: 'Old preview' }] },
  } });
  await settle(); ui.elements['gmail-preview'].fire(); await settle();
  assert.equal(ui.elements['gmail-preview-list'].children.length, 1);
  ui.elements['gmail-preview'].fire(); await settle();
  assert.equal(ui.elements['gmail-preview-list'].children.length, 0);
  assert.equal(ui.elements['gmail-preview-count'].textContent, 'Not loaded');
  assert.match(ui.elements['gmail-preview-status'].textContent, /Preview unavailable/);
  assert.equal(ui.elements['gmail-trash-selected'].disabled, true);
});

test('duplicate or absent batch result entries remain unknown rather than being counted twice', async () => {
  for (const results of [null, [{ messageId: 'm1', status: 'trashed' }, { messageId: 'm1', status: 'trashed' }]]) {
    const ui = setup({ replies: {
      list_review: { ok: true, status: 'complete', reviewId: 'review', messages: [{ id: 'm1' }] },
      request_batch_trash: { ok: true, status: 'batch_complete', results },
    } });
    await settle(); ui.elements['gmail-review'].fire(); await settle(); chooseAll(ui);
    ui.elements['gmail-trash-selected'].fire(); await settle();
    assert.match(ui.elements['gmail-batch-status'].textContent, /0 of 1 messages confirmed moved/);
    assert.match(ui.elements['gmail-batch-status'].textContent, /1 outcome\(s\) unknown or not reported/);
    assert.match(elementText(ui.elements['gmail-batch-results']), /Outcome unknown/);
  }
});

test('probability matrix illustrates settings without fabricating or requesting real link decisions', async () => {
  const ui = setup();
  await settle();
  assert.equal(ui.elements['gmail-click-attempt'].textContent, '0%');
  assert.equal(ui.elements['gmail-click-skip'].textContent, '100%');
  assert.equal(ui.elements['gmail-unsubscribe-attempt'].textContent, '100%');
  assert.equal(ui.elements['gmail-unsubscribe-skip'].textContent, '0%');
  const input = ui.elements['gmail-config'].elements.clickProbability;
  input.value = '33.3'; input.fire('input');
  assert.equal(ui.elements['gmail-click-attempt'].textContent, '33.3%');
  assert.equal(ui.elements['gmail-click-skip'].textContent, '66.7%');
  input.value = ''; input.fire('input');
  assert.equal(ui.elements['gmail-click-attempt'].textContent, 'Enter 0–100%');
  assert.deepEqual(ui.calls.map((call) => call.body.action), ['status', 'history', 'summary']);
  assert.match(html, /Illustration only — no inbox actions or outcomes/);
  assert.match(html, /decisions are made separately for each eligible link/);
  assert.match(html, /does not fetch links, sample actual decisions or execute actions/);
  assert.match(html, /public HTTPS destinations and redirects can cause real actions/i);
});

test('confirmed batches continue sequentially once per definitive token and pause for provider approval', async () => {
  const ui = setup({ replies: {
    list_review: { ok: true, status: 'complete', reviewId: 'review', messages: [{ id: 'm1' }, { id: 'm2' }] },
    request_batch_trash: approvalChallenge('local'),
    respond_approval: (body) => body.approvalId === 'local'
      ? { ok: true, status: 'batch_continue', reviewId: 'review', continuationId: 'next-message', remaining: 1, results: [{ messageId: 'm1', status: 'trashed' }] }
      : { ok: true, status: 'batch_complete', results: [{ messageId: 'm1', status: 'trashed' }, { messageId: 'm2', status: 'trashed' }] },
    continue_batch_trash: approvalChallenge('google'),
  } });
  await settle(); ui.elements['gmail-review'].fire(); await settle(); chooseAll(ui);
  ui.elements['gmail-trash-selected'].fire(); await settle();
  assert.equal(ui.calls.some((call) => call.body.action === 'continue_batch_trash'), false);
  await answerApproval(ui);
  assert.deepEqual(ui.calls.find((call) => call.body.action === 'continue_batch_trash').body, {
    action: 'continue_batch_trash', reviewId: 'review', continuationId: 'next-message',
  });
  assert.equal(ui.calls.filter((call) => call.body.action === 'respond_approval').length, 1);
  assert.equal(ui.elements['gmail-batch-resume'].hidden, true, 'normal processing needs no extra Continue click');
  assert.match(ui.elements['gmail-batch-status'].textContent, /1 of 2 messages confirmed moved/);
  await settle();
  assert.equal(ui.calls.filter((call) => call.body.action === 'continue_batch_trash').length, 1);
  await answerApproval(ui);
  assert.match(ui.elements['gmail-batch-status'].textContent, /2 of 2 messages confirmed moved/);
});

test('uncertain continuation stops without retry and read-only recovery never resumes automatically', async () => {
  let checks = 0;
  const ui = setup({ replies: {
    list_review: { ok: true, status: 'complete', reviewId: 'review', messages: [{ id: 'm1' }, { id: 'm2' }] },
    request_batch_trash: approvalChallenge('local'),
    respond_approval: { ok: true, status: 'batch_continue', reviewId: 'review', continuationId: 'first-token', remaining: 1, results: [{ messageId: 'm1', status: 'trashed' }] },
    continue_batch_trash: (body) => body.continuationId === 'first-token' ? new Error('lost response') : { ok: true, status: 'batch_complete', results: [{ messageId: 'm1', status: 'trashed' }, { messageId: 'm2', status: 'trashed' }] },
    batch_trash_status: () => checks++ === 0 ? { ok: true, status: 'batch_busy' } : { ok: true, status: 'batch_continue', reviewId: 'review', continuationId: 'fresh-token', remaining: 1, results: [{ messageId: 'm1', status: 'trashed' }] },
  } });
  await settle(); ui.elements['gmail-review'].fire(); await settle(); chooseAll(ui);
  ui.elements['gmail-trash-selected'].fire(); await settle(); await answerApproval(ui);
  assert.match(ui.elements['gmail-batch-status'].textContent, /1 of 2 messages confirmed moved/);
  assert.match(ui.elements['gmail-batch-status'].textContent, /Processing stopped/);
  assert.equal(ui.calls.filter((call) => call.body.action === 'continue_batch_trash').length, 1);
  assert.equal(ui.elements['gmail-review'].disabled, true, 'a new mutation cannot replace an uncertain batch');
  ui.elements['gmail-batch-check'].fire(); await settle();
  assert.equal(ui.elements['gmail-batch-resume'].disabled, true);
  assert.equal(ui.calls.filter((call) => call.body.action === 'continue_batch_trash').length, 1);
  ui.elements['gmail-batch-check'].fire(); await settle();
  assert.equal(ui.elements['gmail-batch-resume'].disabled, false);
  assert.equal(ui.calls.filter((call) => call.body.action === 'continue_batch_trash').length, 1);
  ui.elements['gmail-batch-resume'].fire(); await settle();
  assert.equal(ui.calls.filter((call) => call.body.action === 'continue_batch_trash').length, 2);
  assert.match(ui.elements['gmail-batch-status'].textContent, /2 of 2 messages confirmed moved/);
});

test('duplicate continuation responses are not replayed and preserve confirmed progress', async () => {
  const progress = { ok: true, status: 'batch_continue', reviewId: 'review', continuationId: 'one-use', remaining: 1, results: [{ messageId: 'm1', status: 'trashed' }] };
  const ui = setup({ replies: {
    list_review: { ok: true, status: 'complete', reviewId: 'review', messages: [{ id: 'm1' }, { id: 'm2' }] },
    request_batch_trash: approvalChallenge('local'), respond_approval: progress, continue_batch_trash: progress,
  } });
  await settle(); ui.elements['gmail-review'].fire(); await settle(); chooseAll(ui);
  ui.elements['gmail-trash-selected'].fire(); await settle(); await answerApproval(ui);
  assert.equal(ui.calls.filter((call) => call.body.action === 'continue_batch_trash').length, 1);
  assert.match(ui.elements['gmail-batch-status'].textContent, /1 of 2 messages confirmed moved/);
  assert.match(ui.elements['gmail-batch-status'].textContent, /Processing stopped/);
  assert.equal(ui.elements['gmail-batch-resume'].disabled, true);
});

test('denied or cancelled local confirmation has zero unreported mutation outcomes', async () => {
  for (const stopped of ['denied', 'cancelled']) {
    const ui = setup({ replies: {
      list_review: { ok: true, status: 'complete', reviewId: 'review', messages: [{ id: 'm1' }, { id: 'm2' }] },
      request_batch_trash: approvalChallenge('local'),
      respond_approval: { ok: true, status: 'batch_complete', results: [], stopped },
    } });
    await settle(); ui.elements['gmail-review'].fire(); await settle(); chooseAll(ui);
    ui.elements['gmail-trash-selected'].fire(); await settle(); await answerApproval(ui, 'deny_once');
    assert.match(ui.elements['gmail-batch-status'].textContent, /0 of 2 messages confirmed moved/);
    assert.doesNotMatch(ui.elements['gmail-batch-status'].textContent, /outcome\(s\) unknown/);
    assert.match(elementText(ui.elements['gmail-batch-results']), /Not processed; batch confirmation cancelled or denied/);
    assert.equal(ui.calls.some((call) => call.body.action === 'continue_batch_trash'), false);
  }
});

test('preview discloses mailbox limits and the separate link-action restriction', () => {
  assert.match(html, /Spam and Trash are excluded/);
  assert.match(html, /Link actions apply only to inbox messages/);
  assert.match(html, /Select read messages to move them to Trash\. This view includes messages from all senders/);
});

test('a continuation carrying unknown or denied results never authorizes another mutation', async () => {
  for (const status of ['unknown', 'denied', 'cancelled', 'blocked']) {
    const ui = setup({ replies: {
      list_review: { ok: true, status: 'complete', reviewId: 'review', messages: [{ id: 'm1' }, { id: 'm2' }] },
      request_batch_trash: approvalChallenge('local'),
      respond_approval: { ok: true, status: 'batch_continue', reviewId: 'review', continuationId: 'unsafe', remaining: 1, results: [{ messageId: 'm1', status }] },
    } });
    await settle(); ui.elements['gmail-review'].fire(); await settle(); chooseAll(ui);
    ui.elements['gmail-trash-selected'].fire(); await settle(); await answerApproval(ui);
    assert.equal(ui.calls.some((call) => call.body.action === 'continue_batch_trash'), false, status);
    assert.match(ui.elements['gmail-batch-status'].textContent, /Processing stopped/);
    assert.equal(ui.elements['gmail-batch-resume'].disabled, true);
  }
});
