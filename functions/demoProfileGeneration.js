'use strict';

const prefs = require('./labProfileGenerationPrefsStore');
const auth = require('./labGenerationPrefsAuth');
const { checkSandboxGrant } = require('./labImsPrincipalAuth');
const { isCanonicalEcid } = require('./ecidGenerator');
const { resolveIndustryForPath } = require('./industryAttributeMap');
const { isDeepStrictEqual } = require('node:util');

const INDUSTRIES = ['generic', 'travel', 'fsi', 'telecom', 'retail', 'media', 'sports'];
const OPERATIONAL_SCHEMA = 'https://ns.adobe.com/demoemea/schemas/a951877632f590031b11072842a80e09818b31874d291cec';
const fail = (message, status = 409) => Object.assign(new Error(message), { status });

function replaceEmail(value, previous, next) {
  if (value === previous) return next;
  if (Array.isArray(value)) return value.map(item => replaceEmail(item, previous, next));
  if (value && typeof value === 'object') return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [key, replaceEmail(item, previous, next)]),
  );
  return value;
}

async function generateStep(req, ctx, body, ecid, dryRun = false, expectedBinding, expectedAttributes) {
  let demoConnection;
  if (body.sandbox === 'kirkham' && body.industry === 'generic') {
    const resolved = ctx.demoOperationalBinding || await require('./loyaltyDemoRegistration').resolveBinding({
      sandbox: body.sandbox, token: await ctx.getAdobeAccessToken(),
      clientId: ctx.clientId, orgId: ctx.orgId, signal: AbortSignal.timeout(60000),
    });
    ctx.demoOperationalBinding = resolved;
    demoConnection = resolved.binding;
  }
  let status = 500, result;
  const res = {
    set() { return this; },
    status(code) { status = code; return this; },
    json(data) { result = data; return this; },
  };
  await require('./profileGenerateService').handleProfileGenerate(
    { method: 'POST', headers: req.headers, query: {}, body }, res,
    { ...ctx, demoBrowserIdentity: ecid, demoDryRun: dryRun, demoConnection,
      demoExpectedBinding: expectedBinding, demoExpectedAttributes: expectedAttributes },
  );
  if (status !== 200 || !result?.ok) {
    throw Object.assign(fail(result?.error || 'Profile generation failed.', status), { result });
  }
  return result;
}

async function handleDemoGeneration(req, res, ctx) {
  ctx = { ...ctx };
  let uid, sandbox, intentId, claimed = false;
  const store = ctx.demoPrefsStore || prefs;
  try {
    if (!['GET', 'POST'].includes(req.method)) throw fail('Method not allowed', 405);
    const principal = await (ctx.demoResolvePrincipal || auth.resolveGenerationPrefsPrincipal)(req, {
      ...ctx.demoAuthDeps, requireSignedIn: true,
    });
    if (!principal.ok) return res.status(principal.status).json(principal.body);
    if (principal.authSource !== 'firebase') throw fail('Firebase Lab sign-in is required.', 401);
    uid = principal.uid;
    sandbox = ctx.resolveSandboxForProfileBody(req);
    if (!/^[a-z0-9][a-z0-9_-]{0,47}$/.test(sandbox || '')) throw fail('A valid sandbox is required.', 400);
    const denied = await checkSandboxGrant(ctx.demoAuthDeps, principal, sandbox, {
      fn: 'profileGenerateProxy', mutating: req.method !== 'GET',
    });
    if (denied) return res.status(denied.status).json(denied.body);
    const body = req.body || {};
    intentId = String(req.method === 'GET' ? req.query.intentId || '' : body.intentId || '');
    if (req.method === 'GET') {
      if (intentId) {
        const intent = await store.getDemoIntent(uid, sandbox, intentId);
        if (!intent) throw fail('No reservation was found for this account and sandbox. Do not retry allocation automatically.', 404);
        return res.status(200).json({ ok: true, intent });
      }
      return res.status(200).json({ ok: true, prefs: await store.getPrefs(uid, sandbox), industries: INDUSTRIES,
        target: 'aep', registrationMode: 'shared-demo' });
    }
    if (!/^[a-zA-Z0-9-]{16,80}$/.test(intentId)) throw fail('A stable creation intent ID is required.', 400);
    if (body.target !== 'aep') throw fail('Embedded creation requires explicit target aep.', 400);
    const step = ctx.demoGenerateStep || generateStep;
    if (body.action === 'reserve') {
      if (!INDUSTRIES.includes(body.industry)) throw fail('Select a supported industry.', 400);
      if (!isCanonicalEcid(body.ecid) || !isCanonicalEcid(body.previousEcid) || body.ecid === body.previousEcid) {
        throw fail('A fresh real Web SDK ECID different from the previous visitor is required.', 400);
      }
      for (const field of ['firstName', 'lastName']) {
        if (body[field] != null && (typeof body[field] !== 'string' || body[field].length > 100)) {
          throw fail('Names must be strings of at most 100 characters.', 400);
        }
      }
      if (typeof body.expectedBaseEmail !== 'string' || !body.expectedBaseEmail) throw fail('Refresh shared email preferences first.', 400);
      if (typeof body.context !== 'string' || !body.context || body.context.length > 4000) {
        throw fail('A bounded browser configuration snapshot is required.', 400);
      }
      const current = await store.getPrefs(uid, sandbox);
      if (!current.nextScaledEmail || current.baseEmail !== body.expectedBaseEmail) throw fail('Shared email settings changed or are missing. Refresh them before creating.');
      const helpers = ctx.demoProfileHelpers || require('./profileTableHelpers');
      const accessToken = await ctx.getAdobeAccessToken();
      const existing = await helpers.fetchUpsProfileEntities(current.nextScaledEmail, sandbox,
        accessToken, ctx.clientId, ctx.orgId, 'email', { strictRead: true });
      if (helpers.buildProfileTablePayload(current.nextScaledEmail, existing).found) {
        throw fail('The preview email already has a Profile. Review the shared counter; no reservation or append was performed.');
      }
      const browser = await helpers.fetchUpsProfileEntities(body.ecid, sandbox,
        accessToken, ctx.clientId, ctx.orgId, 'ecid', { strictRead: true });
      const browserProfile = helpers.buildProfileTablePayload(body.ecid, browser);
      if (browserProfile.found && browserProfile.rows?.some(row =>
        /(?:identification\.core\.email|identityMap\.Email\.\d+\.id|personalEmail\.address)$/i.test(row.path)
          && row.value)) throw fail('The fresh browser ECID already belongs to an identified Profile. Creation stopped.');
      const { buildPersonaAttributes } = await import('./demoProfilePersona/personaBuilder/index.mjs');
      const attributes = buildPersonaAttributes(body.industry, current.nextScaledEmail, undefined, {
        loyalty_member: body.loyalty === true,
      });
      attributes['mobilePhone.number'] = current.mobilePhone;
      attributes.testProfile = true;
      if (body.firstName?.trim()) attributes['person.name.firstName'] = body.firstName.trim();
      if (body.lastName?.trim()) attributes['person.name.lastName'] = body.lastName.trim();
      const generic = {}, industry = {};
      for (const [path, value] of Object.entries(attributes)) {
        const owner = resolveIndustryForPath(path).industry || 'generic';
        (body.industry !== 'generic' && owner === body.industry ? industry : generic)[path] = value;
      }
      const streams = [{ industry: 'generic', attributes: generic }];
      if (body.industry !== 'generic') streams.push({ industry: body.industry, attributes: industry });
      const expected = {};
      for (const stream of streams) {
        const result = await step(req, ctx, {
          sandbox, email: current.nextScaledEmail, ...stream, testProfile: true,
        }, body.ecid, true);
        stream.binding = result.binding;
        stream.persistenceAttributes = result.persistenceAttributes;
        if (sandbox === 'kirkham' && stream.industry === 'generic' && result.binding?.schemaId !== OPERATIONAL_SCHEMA) {
          throw fail('Kirkham creation is blocked: the shared Generic connection does not preserve the reviewed Operational binding. Review configuration explicitly; nothing was provisioned or reserved.');
        }
        Object.assign(expected, result.persistenceAttributes);
      }
      await store.reserveNextEmail(uid, sandbox, {
        expectedBaseEmail: body.expectedBaseEmail,
        expectedMobilePhone: current.mobilePhone,
        intent: { id: intentId, data: reserved => replaceEmail({
          ecid: body.ecid, previousEcid: body.previousEcid, industry: body.industry,
          loyalty: body.loyalty === true, streams, persistenceAttributes: expected,
          context: body.context,
        }, current.nextScaledEmail, reserved.scaledEmail) },
      });
      return res.status(200).json({ ok: true, intent: await store.getDemoIntent(uid, sandbox, intentId) });
    }
    if (body.action !== 'commit') throw fail('Unknown creation action.', 400);
    const pending = await store.getDemoIntent(uid, sandbox, intentId);
    if (!pending) throw fail('Creation reservation not found.', 404);
    if (pending.state !== 'reserved') throw fail('This intent has already been submitted. Use read-only recovery.');
    if (body.ecid !== pending.ecid || body.context !== pending.context) throw fail('Browser identity or configuration changed. Use read-only recovery.');
    const helpers = ctx.demoProfileHelpers || require('./profileTableHelpers');
    const existing = await helpers.fetchUpsProfileEntities(pending.scaledEmail, sandbox,
      await ctx.getAdobeAccessToken(), ctx.clientId, ctx.orgId, 'email', { strictRead: true });
    if (helpers.buildProfileTablePayload(pending.scaledEmail, existing).found) {
      throw fail('The reserved email already has a Profile. Submission stopped; use read-only recovery.');
    }
    // Validate every current binding before claiming the one-shot submission.
    for (const stream of pending.streams) {
      const result = await step(req, ctx, {
        sandbox, email: pending.scaledEmail, industry: stream.industry, attributes: stream.attributes, testProfile: true,
      }, pending.ecid, true);
      if (!result.binding || !stream.binding || Object.keys(result.binding)
        .some(key => result.binding[key] !== stream.binding[key])) {
        throw fail('Ingestion configuration changed. No profile was sent; reservation retained.');
      }
      if (!isDeepStrictEqual(result.persistenceAttributes, stream.persistenceAttributes)) {
        throw fail('Writable schema projection changed. No profile was sent; reservation retained.');
      }
    }
    const record = await store.claimDemoIntent(uid, sandbox, intentId);
    claimed = true;
    let appendToken;
    const completed = [];
    for (const stream of record.streams) {
      const result = await step(req, ctx, {
        sandbox, email: record.scaledEmail, industry: stream.industry, attributes: stream.attributes,
        testProfile: true,
        ...(stream.industry === 'generic' ? { issueAppendToken: true } : { appendIfExisting: true, appendToken }),
      }, record.ecid, false, stream.binding, stream.persistenceAttributes);
      if (result.ecid !== record.ecid || result.email !== record.scaledEmail || result.accepted !== true) {
        throw fail('Ingestion acknowledgement did not match the reserved identity.');
      }
      if (stream.industry === 'generic') {
        appendToken = result.appendToken;
        if (record.streams.length > 1 && !appendToken) throw fail('Signed continuation missing; industry overlay was not submitted.');
      }
      completed.push({ industry: stream.industry, receipt: result.receipt });
      await store.updateDemoIntent(uid, sandbox, intentId, { completed });
    }
    await store.updateDemoIntent(uid, sandbox, intentId, { state: 'accepted', upsVerified: false });
    await (ctx.demoRecentStore || require('./labProfileRecentGeneratedStore')).appendItem(uid, sandbox, {
      email: record.scaledEmail, ecid: record.ecid, industry: record.industry,
      generationStatus: 'accepted', source: 'portal', mobilePhone: record.mobilePhone,
    });
    return res.status(200).json({ ok: true, intent: await store.getDemoIntent(uid, sandbox, intentId) });
  } catch (error) {
    if (claimed) {
      try { await store.updateDemoIntent(uid, sandbox, intentId, { state: 'unconfirmed', error: error.message }); }
      catch {
        error.message += ' Recovery status could not be updated; the durable submitting receipt still blocks replay.';
      }
    }
    return res.status(Number(error.status) || 503).json({
      ok: false, error: error.message, intentId, retrySafe: false,
      recovery: 'Read this intent and verify stored Profile by Email and ECID. Never automatically reserve or submit again.',
    });
  }
}

module.exports = { handleDemoGeneration, generateStep, replaceEmail };
