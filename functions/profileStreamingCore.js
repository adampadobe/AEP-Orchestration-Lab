/**
 * Profile record streaming to DCS (HTTP API) — logic mirrored from Profile Viewer server.js.
 */

const { randomUUID } = require('crypto');

const OPTINOUT_CHANNELS = [
  'email',
  'sms',
  'push',
  'phone',
  'directMail',
  'whatsapp',
  'facebookFeed',
  'web',
  'mobileApp',
  'twitterFeed',
];

const PROFILE_STREAM_ROOT_PATH_PREFIXES = new Set([
  // OOTB Profile test details FG (https://ns.adobe.com/xdm/context/profile-test-profile)
  // — boolean `xdm:testProfile` lives at the XDM root, not under `_<tenant>`.
  'xdm:testProfile',
  // Generic HTTP API / Data Prep samples often use bare `testProfile` on the streaming root
  // (same semantic as test profile; dual-write in profileGenerateService when marking tests).
  'testProfile',
  'telecomSubscription',
  'person',
  'personID',
  'personalEmail',
  'homeAddress',
  'homePhone',
  'workAddress',
  'workPhone',
  'billingAddress',
  'billingAddressPhone',
  'mailingAddress',
  'shippingAddress',
  'shippingAddressPhone',
  'faxPhone',
  'mobilePhone',
  'loyalty',
  'preferences',
  // OOTB Travel Preferences mixin (https://ns.adobe.com/xdm/mixins/profile/travel-preferences)
  // attaches its leaves directly under the XDM root: `travelPreferences.{meal, seat, roomType,
  // vehicleType, preferredDepartureAirportCode, gym, pool, ...}`. Without this entry the proxy
  // would tenant-prefix it to `_<tenant>.travelPreferences.*` and AEP would silently drop the
  // values, which is what produced "travel profiles with only generic attributes" before.
  'travelPreferences',
  // Flat BCP-47 on streaming root + tenant (Profile Core v2 / WMG-style generators).
  'preferredLanguage',
  // OOTB Personal Finance Details + Personal Tax Profile Details mixins
  // (https://ns.adobe.com/xdm/mixins/profile-personal-finance-details and
  // https://ns.adobe.com/xdm/mixins/profile/profile-personal-tax-profile-details)
  // attach `personalFinances.*` (creditScores, employmentStatus,
  // accountCardsTotal, hasAssignedBeneficiary, personalTaxProfile.*) at the
  // XDM root. The FSI Profile wizard pulls them in by default; without this
  // entry the FSI-extras UI fields would tenant-prefix to
  // `_<tenant>.personalFinances.*` and AEP would silently drop them.
  'personalFinances',
  // OOTB Subscription Details mixin (https://ns.adobe.com/xdm/context/profile-subscriptions)
  // attaches `subscriptions.*` (planName, SKU, billingPeriod, status, type,
  // term, paymentMethod, startDate, endDate, …) at the XDM root. The Media
  // Profile wizard pulls it in by default; same reasoning as personalFinances.
  'subscriptions',
]);

const PROFILE_STREAM_SCHEMA_CONTENT_TYPE = 'application/vnd.adobe.xed-full+json;version=1.0';

function coercePreferredLanguageScalar(v) {
  if (v == null) return '';
  if (typeof v === 'string') return v.trim();
  return '';
}

/**
 * When language is set via `preferences.preferredLanguage`, `personalEmail.language`, or root
 * `preferredLanguage`, also emit flat `preferredLanguage` on the tenant object and on the
 * streaming root — same dual placement as external demo generators (root + `_demoemea`).
 * Mutates both objects in place; no-op if no non-empty language is found.
 *
 * Precedence if multiple are set: root `preferredLanguage` → `preferences.preferredLanguage`
 * → `personalEmail.language`.
 */
function mirrorPreferredLanguageDemoSchema(demoemeaTenant, rootProfileFields) {
  const roots = rootProfileFields && typeof rootProfileFields === 'object' && !Array.isArray(rootProfileFields)
    ? rootProfileFields
    : {};
  const tenant = demoemeaTenant && typeof demoemeaTenant === 'object' && !Array.isArray(demoemeaTenant)
    ? demoemeaTenant
    : {};
  const lang =
    coercePreferredLanguageScalar(roots.preferredLanguage) ||
    coercePreferredLanguageScalar(roots.preferences && roots.preferences.preferredLanguage) ||
    coercePreferredLanguageScalar(roots.personalEmail && roots.personalEmail.language);
  if (!lang) return;
  tenant.preferredLanguage = lang;
  roots.preferredLanguage = lang;
}

function setByPath(obj, path, value) {
  if (!path || typeof path !== 'string') return;
  const keys = path.split('.').filter(Boolean);
  if (keys.length === 0) return;
  const isArrayIndex = (k) => /^\d+$/.test(k);
  let cur = obj;
  for (let i = 0; i < keys.length - 1; i++) {
    const k = keys[i];
    const nextKey = keys[i + 1];
    const nextIsArrayIndex = isArrayIndex(nextKey);

    if (Array.isArray(cur)) {
      if (!isArrayIndex(k)) return;
      const idx = Number(k);
      if (
        cur[idx] == null ||
        typeof cur[idx] !== 'object' ||
        (nextIsArrayIndex && !Array.isArray(cur[idx])) ||
        (!nextIsArrayIndex && Array.isArray(cur[idx]))
      ) {
        cur[idx] = nextIsArrayIndex ? [] : {};
      }
      cur = cur[idx];
      continue;
    }

    if (
      !(k in cur) ||
      cur[k] == null ||
      typeof cur[k] !== 'object' ||
      (nextIsArrayIndex && !Array.isArray(cur[k])) ||
      (!nextIsArrayIndex && Array.isArray(cur[k]))
    ) {
      cur[k] = nextIsArrayIndex ? [] : {};
    }
    cur = cur[k];
  }
  const lastKey = keys[keys.length - 1];
  if (Array.isArray(cur) && isArrayIndex(lastKey)) {
    cur[Number(lastKey)] = value;
    return;
  }
  cur[lastKey] = value;
}

/**
 * XDM leaves typed as string that operators (and randomizers) often fill with
 * digit-only values ("101", "95101"). Profile streaming historically coerced
 * /^\d+$/ strings to integers — which breaks DCVS-1104-400 when the schema
 * expects String (e.g. homeAddress.postalCode, hotel room numbers).
 */
function isDigitStringSchemaLeafPath(relativePath) {
  if (!relativePath || typeof relativePath !== 'string') return false;
  const p = relativePath.toLowerCase();
  if (/^identification\.core\.(ecid|crmid|loyaltyid)$/.test(p)) return true;
  if (/^hotel\.bookingdetails\.(roomnumber|confirmationnumber|ratecode)$/.test(p)) return true;
  if (/^homeaddress\.postalcode$/.test(p)) return true;
  // Flight PNRs/confirmation codes can be digit-only (e.g. "526732").
  if (/^travelreservations\.flightreservations\.confirmationnumber$/.test(p)) return true;
  if (/^individualcharacteristics\.travel\.(lasttravelcode|flightbookings\.(last|next)bookedbookingref)$/.test(p)) return true;
  // Geohash can be all digits (e.g. "0000000"); place names can be numeric.
  if (/^profileplacecontext\.(geohash|neighborhood|city)$/.test(p)) return true;
  return false;
}

/** @deprecated Use isDigitStringSchemaLeafPath */
function isHotelBookingStringLeafPath(relativePath) {
  return isDigitStringSchemaLeafPath(relativePath);
}

/**
 * Merge dotted-path attributes from the Generate Profiles UI into the tenant
 * object vs root/stream extras (OOTB root mixins use PROFILE_STREAM_ROOT_PATH_PREFIXES).
 */
function assignProfileStreamingAttributes(demoemeaTenant, rootExtras, filteredAttrs) {
  const attrs =
    filteredAttrs && typeof filteredAttrs === 'object' && !Array.isArray(filteredAttrs) ? filteredAttrs : {};
  for (const [path, val] of Object.entries(attrs)) {
    const cleanPath = String(path || '')
      .replace(/^(_demoemea\.|xdm:demoss\.)/i, '')
      .replace(/^demoemea\./i, '')
      .trim();
    if (!cleanPath) continue;
    const out = val !== undefined && val !== null ? val : '';
    const top = cleanPath.split('.')[0];
    const target = PROFILE_STREAM_ROOT_PATH_PREFIXES.has(top) ? rootExtras : demoemeaTenant;
    if (
      typeof out === 'string' &&
      out.trim() !== '' &&
      /^\d+$/.test(out) &&
      !isDigitStringSchemaLeafPath(cleanPath)
    ) {
      setByPath(target, cleanPath, parseInt(out, 10));
    } else {
      setByPath(target, cleanPath, out);
    }
  }
}

function normalizeProfileUpdateDateString(relativePath, val) {
  if (val == null || typeof val !== 'string') return val;
  const p = String(relativePath).toLowerCase();
  if (!p.includes('donationdate')) return val;
  const s = val.trim();
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return val;
  const [, y, a, b] = m;
  const na = parseInt(a, 10);
  if (na > 12) return `${y}-${b}-${a}`;
  return `${y}-${a}-${b}`;
}

function buildConsentXdm(email, opts) {
  const marketingConsent = opts.marketingConsent;
  const channelOptInOut = opts.channelOptInOut;
  const channels = opts.channels;
  const dataCollection = opts.dataCollection;
  const dataSharing = opts.dataSharing;
  const contentPersonalization = opts.contentPersonalization;

  const val = marketingConsent != null ? (String(marketingConsent).toUpperCase() === 'Y' ? 'y' : 'n') : 'y';
  const defaultChannelVal =
    channelOptInOut != null && String(channelOptInOut).toLowerCase() === 'out' ? 'out' : 'in';
  const toYorN = (v) => (v != null && String(v).toLowerCase() === 'y' ? 'y' : 'n');
  const channelYn = defaultChannelVal === 'out' ? 'n' : 'y';
  const marketingNow = new Date().toISOString();
  const channelConsent = (yn) => ({
    val: yn,
    reason: 'Profile streaming default',
    time: marketingNow,
  });
  const marketing = {
    val,
    any: { val, reason: 'Profile streaming default', time: marketingNow },
    preferred: 'email',
    email: channelConsent(channelYn),
    sms: channelConsent(channelYn),
    push: channelConsent(channelYn),
    call: channelConsent(channelYn),
    whatsApp: channelConsent(channelYn),
    fax: channelConsent(channelYn),
    postalMail: channelConsent(channelYn),
    commercialEmail: channelConsent(channelYn),
  };
  const _channels = {};
  if (channels && typeof channels === 'object' && Object.keys(channels).length > 0) {
    for (const key of OPTINOUT_CHANNELS) {
      const v = channels[key];
      _channels[key] = v === 'in' || v === 'out' || v === 'not_provided' ? v : defaultChannelVal;
    }
  } else {
    for (const key of OPTINOUT_CHANNELS) {
      _channels[key] = defaultChannelVal;
    }
  }
  // Always emit collect / share / personalize so HTTP streams satisfy schemas
  // that mark these paths required (operators refine via Consent Manager later).
  const consents = {
    marketing,
    collect: { val: dataCollection != null ? toYorN(dataCollection) : 'y' },
    share: { val: dataSharing != null ? toYorN(dataSharing) : 'y' },
    personalize: { content: { val: contentPersonalization != null ? toYorN(contentPersonalization) : 'y' } },
  };
  return {
    identityMap: { Email: [{ id: email, primary: true }] },
    consents,
    optInOut: { _channels },
    _demoemea: {
      identification: { core: { email } },
      consents,
      optInOut: { _channels },
    },
  };
}

function buildDefaultProfileStreamingConsentFields(email) {
  const fragment = buildConsentXdm(email, {
    marketingConsent: 'Y',
    channelOptInOut: 'In',
    channels: undefined,
    dataCollection: 'Y',
    dataSharing: 'Y',
    contentPersonalization: 'Y',
  });
  return { consents: fragment.consents, optInOut: fragment.optInOut };
}

function profileStreamingUseEnvelope(envFlag) {
  const v = String(envFlag || '').toLowerCase();
  return v === '1' || v === 'true' || v === 'yes';
}

/**
 * Deep-merge partial consent fragments from profile streaming (e.g. only
 * `consents.marketing.preferred`) into the default marketing consent shape so
 * root `consents` stays valid for DCS.
 */
function deepMergeStreamingConsentsPatch(base, patch) {
  if (patch == null || typeof patch !== 'object' || Array.isArray(patch)) return base;
  if (base == null || typeof base !== 'object' || Array.isArray(base)) return patch;
  const out = { ...base };
  for (const k of Object.keys(patch)) {
    const pv = patch[k];
    if (pv === undefined) continue;
    const bv = base[k];
    if (pv && typeof pv === 'object' && !Array.isArray(pv) && bv && typeof bv === 'object' && !Array.isArray(bv)) {
      out[k] = deepMergeStreamingConsentsPatch(bv, pv);
    } else {
      out[k] = pv;
    }
  }
  return out;
}

/** Root-level consents/optInOut: reuse tenant object when present so consent updates match the form (email-primary identity unchanged). */
function resolveStreamingConsentsOptInOut(tenantPayload, email, consentMode) {
  const tenant = tenantPayload && typeof tenantPayload === 'object' ? tenantPayload : {};
  // Safe snapshot callers preserve explicit fragments; absence means unknown, never opt-in.
  if (consentMode === 'preserve') {
    return {};
  }
  const defaults = buildDefaultProfileStreamingConsentFields(email);
  if (tenant.consents != null && typeof tenant.consents === 'object') {
    const optInOut =
      tenant.optInOut != null && typeof tenant.optInOut === 'object'
        ? tenant.optInOut
        : defaults.optInOut;
    return {
      consents: deepMergeStreamingConsentsPatch(defaults.consents, tenant.consents),
      optInOut,
    };
  }
  return defaults;
}

/**
 * AEP Lab generic HTTP / Data Prep samples use bare `testProfile` on the streaming root; the
 * OOTB Profile test-details mixin serializes as `xdm:testProfile`. When exactly one is present,
 * copy the same boolean to the other (~15 bytes JSON — avoids choosing the wrong key per org).
 * Call sites: envelope `xdmEntity` and bare DCS root (`buildProfileStreamPayload`).
 *
 * @param {Record<string, unknown>} target - `xdmEntity` root or bare DCS body root
 */
function mirrorRootTestProfileFields(target) {
  if (!target || typeof target !== 'object' || Array.isArray(target)) return;
  const hasXdm = Object.prototype.hasOwnProperty.call(target, 'xdm:testProfile');
  const hasBare = Object.prototype.hasOwnProperty.call(target, 'testProfile');
  if (hasXdm && !hasBare) {
    target.testProfile = target['xdm:testProfile'];
  } else if (hasBare && !hasXdm) {
    target['xdm:testProfile'] = target.testProfile;
  }
}

function buildProfileXdmEntityForStream(tenantPayload, email, ecid, xdmKey, rootProfileFields, consentMode) {
  const key = (xdmKey && String(xdmKey).trim()) || '_demoemea';
  const consentFields = resolveStreamingConsentsOptInOut(tenantPayload, email, consentMode);
  const roots = rootProfileFields && typeof rootProfileFields === 'object' ? rootProfileFields : {};
  const hasEcid = ecid != null && String(ecid).trim().length >= 10;
  const entity = {
    identityMap: {
      Email: [{ id: email, primary: true }],
      ...(hasEcid ? { ECID: [{ id: String(ecid).trim(), primary: false }] } : {}),
    },
    ...consentFields,
    ...roots,
  };
  entity[key] = tenantPayload;
  // Match Profile Viewer server.js: mirror tenant under lowercase `demoemea` when using `_demoemea`
  // (some Data Prep / HTTP flows expect this key; omit only if your schema rejects it).
  if (key === '_demoemea' && consentMode !== 'preserve') {
    entity.demoemea = tenantPayload;
  }
  if (consentMode !== 'preserve') mirrorRootTestProfileFields(entity);
  return entity;
}

function buildProfileStreamingEnvelope(xdmEntity, orgId, sourceLabel, datasetId, schemaId) {
  const sid = String(schemaId || '').trim().replace(/\/+$/, '');
  const did = String(datasetId || '').trim();
  return {
    header: {
      schemaRef: {
        id: sid,
        contentType: PROFILE_STREAM_SCHEMA_CONTENT_TYPE,
      },
      imsOrgId: orgId,
      datasetId: did,
      source: { name: sourceLabel || 'Profile Viewer' },
    },
    body: {
      xdmMeta: {
        schemaRef: {
          id: sid,
          contentType: PROFILE_STREAM_SCHEMA_CONTENT_TYPE,
        },
      },
      xdmEntity,
    },
  };
}

/**
 * Builds DCS HTTP API body. Identity: Email primary; ECID included only when a valid ECID is provided.
 * Bare format duplicates consents/optInOut at root only when tenant lacks them (attribute-only updates use defaults).
 *
 * @returns {{ payload: object, format: 'envelope' | 'bare' }}
 */
function buildProfileStreamPayload(
  demoemeaTenantObject,
  email,
  ecid,
  xdmKey,
  orgId,
  sourceLabel,
  rootProfileFields,
  { useEnvelope, datasetId, schemaId, consentMode }
) {
  const roots = rootProfileFields && typeof rootProfileFields === 'object' ? rootProfileFields : {};
  const hasRoots = Object.keys(roots).length > 0;
  if (!useEnvelope) {
    const k = (xdmKey && String(xdmKey).trim()) || '_demoemea';
    const consentFields = resolveStreamingConsentsOptInOut(demoemeaTenantObject, email, consentMode);
    const hasEcid = ecid != null && String(ecid).trim().length >= 10;
    const payload = {
      identityMap: {
        Email: [{ id: email, primary: true }],
        ...(hasEcid ? { ECID: [{ id: String(ecid).trim(), primary: false }] } : {}),
      },
      [k]: demoemeaTenantObject,
      ...consentFields,
      ...(hasRoots ? roots : {}),
    };
    if (consentMode !== 'preserve') mirrorRootTestProfileFields(payload);
    return {
      payload,
      format: 'bare',
    };
  }
  const xdmEntity = buildProfileXdmEntityForStream(
    demoemeaTenantObject,
    email,
    ecid,
    xdmKey,
    hasRoots ? roots : undefined,
    consentMode
  );
  return {
    payload: buildProfileStreamingEnvelope(xdmEntity, orgId, sourceLabel, datasetId, schemaId),
    format: 'envelope',
  };
}

function buildProfileDcsStreamingHeaders(token, sandboxName, flowId, apiKey) {
  const h = {
    'Content-Type': 'application/json',
    'sandbox-name': sandboxName || 'production',
  };
  if (flowId) h['x-adobe-flow-id'] = flowId;
  h.Authorization = `Bearer ${token}`;
  h['x-api-key'] = apiKey;
  return h;
}

function redactedProfileDcsRequestHeaders(headers) {
  return {
    'Content-Type': headers['Content-Type'],
    'sandbox-name': headers['sandbox-name'],
    'x-adobe-flow-id': headers['x-adobe-flow-id'],
    'x-api-key': headers['x-api-key'] ? '***' : undefined,
    Authorization: 'Bearer ***',
  };
}

function parseStreamingCollectionResponse(httpStatus, rawText) {
  const trimmed = (rawText || '').trim();
  let parsed = {};
  if (trimmed) {
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      parsed = { _nonJsonResponse: trimmed.slice(0, 800) };
    }
  }
  const streamErrors = [];
  const streamWarnings = [];

  if (httpStatus < 200 || httpStatus >= 300) {
    streamErrors.push(`HTTP ${httpStatus}`);
  }

  const inspectRoot = (root) => {
    if (!root || typeof root !== 'object' || Array.isArray(root)) return;
    if (root.title && typeof root.status === 'number' && root.status >= 400) {
      streamErrors.push(`${root.title}${root.detail ? ': ' + root.detail : ''}`);
    }
    if (Array.isArray(root.errors)) {
      root.errors.forEach((e) => {
        const m = e && (e.message || e.detail || e.reason || e.code);
        if (m) streamErrors.push(String(m));
      });
    }
    if (Array.isArray(root.eventIngestionResults)) {
      root.eventIngestionResults.forEach((r) => {
        const f = r && r.failedRecordCount;
        if (typeof f === 'number' && f > 0) {
          streamErrors.push(`Ingestion: ${f} failed record(s)${r.datasetId ? ` (dataset ${r.datasetId})` : ''}.`);
        }
        if (r && Array.isArray(r.messages)) {
          r.messages.forEach((msg) => {
            const s = typeof msg === 'string' ? msg : msg?.message || msg?.description;
            if (s && /fail|error|invalid|reject|denied/i.test(s)) streamErrors.push(String(s));
          });
        }
      });
    }
    if (root.report && root.report.message && /fail|error|invalid|reject/i.test(String(root.report.message))) {
      streamErrors.push(String(root.report.message));
    }
  };

  inspectRoot(parsed);
  if (parsed.body && typeof parsed.body === 'object') inspectRoot(parsed.body);

  return { parsed, streamErrors, streamWarnings };
}

/** Map consent field value to y/n for operational-style payloads. */
function operationalPickYn(v, defaultY = 'y') {
  if (v == null || v === '') return defaultY;
  if (typeof v === 'object' && v !== null && v.val != null) return operationalPickYn(v.val, defaultY);
  const s = String(v).toLowerCase();
  if (s === 'n' || s === 'no' || s === 'out') return 'n';
  if (s === 'y' || s === 'yes' || s === 'in') return 'y';
  return defaultY;
}

function operationalChannelTime(marketing, key, fallbackIso) {
  const o = marketing && marketing[key];
  if (o && typeof o === 'object' && o.time != null && String(o.time).trim() !== '') return String(o.time);
  return fallbackIso;
}

/** One marketing channel object: time, val, optional reason (from consent form / streaming updates). */
function operationalMarketingField(marketing, key, now, defaultYn = 'y') {
  const o = marketing && marketing[key];
  const val = operationalPickYn(typeof o === 'object' ? o : undefined, defaultYn);
  const out = { time: operationalChannelTime(marketing, key, now), val };
  if (o && typeof o === 'object' && o.reason != null && String(o.reason).trim() !== '') {
    out.reason = String(o.reason).trim();
  }
  return out;
}

function buildOperationalPersonFromRootExtras(rootExtras) {
  const roots = rootExtras && typeof rootExtras === 'object' ? rootExtras : {};
  const nm = roots.person && typeof roots.person === 'object' ? roots.person.name : null;
  const firstName = nm && nm.firstName != null ? String(nm.firstName) : '';
  const lastName = nm && nm.lastName != null ? String(nm.lastName) : '';
  let fullName = nm && nm.fullName != null ? String(nm.fullName).trim() : '';
  if (!fullName) {
    fullName = [firstName, lastName].map((s) => String(s).trim()).filter(Boolean).join(' ').trim();
  }
  return {
    name: {
      firstName,
      lastName,
      fullName,
    },
  };
}

/**
 * DCS envelope xdmEntity for Consent Manager HTTP streams (tenant schema, no Profile union):
 * _demoemea.identification.core + optional _demoemea.optInOut._channels (same pattern as buildConsentXdm).
 * Root consents + idSpecific.Email[…].marketing.email (reason/time when present), person, personID, _id / _repo.
 * Intentionally no root identityMap / root optInOut — those are not on the wizard schema and cause DCVS-1057-400.
 *
 * @param {object} demoemea - Tenant object after applying updates (consents.*, optInOut, identification)
 * @param {string} email
 * @param {string} [ecid]
 * @param {object} [rootExtras] - e.g. person.name from consent form (Profile person mixin paths)
 */
function buildOperationalConsentXdmEntity(demoemea, email, ecid, rootExtras) {
  const now = new Date().toISOString();
  const em = String(email || '').trim();
  const c = (demoemea && demoemea.consents) || {};
  const m = c.marketing || {};
  const preferredLanguage =
    typeof m.preferredLanguage === 'string' && m.preferredLanguage.trim()
      ? m.preferredLanguage.trim()
      : 'en-US';

  const channels = ['email', 'sms', 'push', 'call', 'postalMail', 'whatsApp'];
  /** @type {Record<string, unknown>} */
  const marketingOut = {};
  marketingOut.val = operationalPickYn(m.val, 'y');
  marketingOut.any = operationalMarketingField(m, 'any', now, 'y');
  marketingOut.preferred = typeof m.preferred === 'string' && m.preferred.trim() ? m.preferred.trim() : 'email';
  marketingOut.preferredLanguage = preferredLanguage;
  for (const ch of channels) {
    marketingOut[ch] = operationalMarketingField(m, ch, now, 'y');
  }
  marketingOut.fax = operationalMarketingField(m, 'fax', now, 'y');
  marketingOut.commercialEmail = operationalMarketingField(m, 'commercialEmail', now, 'y');

  /** @type {Record<string, unknown>} */
  const consentsOut = {
    collect: { val: operationalPickYn(c.collect && typeof c.collect === 'object' ? c.collect.val : undefined, 'y') },
    share: { val: operationalPickYn(c.share && typeof c.share === 'object' ? c.share.val : undefined, 'y') },
    personalize: {
      content: {
        val: operationalPickYn(
          c.personalize && c.personalize.content && typeof c.personalize.content === 'object'
            ? c.personalize.content.val
            : undefined,
          'y'
        ),
      },
    },
    idSpecific: {
      Email: {
        [em]: {
          marketing: {
            email: operationalMarketingField(m, 'email', now, 'y'),
          },
        },
      },
    },
    marketing: marketingOut,
  };

  const core = { email: em };
  if (ecid != null && String(ecid).trim().length >= 10) core.ecid = String(ecid).trim();

  /** @type {Record<string, unknown>} */
  const tenantBlock = { identification: { core } };
  const oo = demoemea && demoemea.optInOut;
  if (oo && typeof oo === 'object' && !Array.isArray(oo)) {
    const ch = oo._channels;
    if (ch && typeof ch === 'object' && Object.keys(ch).length > 0) {
      tenantBlock.optInOut = { _channels: { ...ch } };
    }
  }
  if (demoemea && typeof demoemea === 'object' && !Array.isArray(demoemea)) {
    for (const key of ['interestTypes', 'media', 'scoring', 'loyaltyDetails', 'orderProfile']) {
      if (demoemea[key] != null) tenantBlock[key] = demoemea[key];
    }
  }

  const roots = rootExtras && typeof rootExtras === 'object' ? rootExtras : {};

  /** @type {Record<string, unknown>} */
  const entity = {
    _demoemea: tenantBlock,
    _id: randomUUID(),
    _repo: { createDate: now, modifyDate: now },
    preferredLanguage,
    consents: consentsOut,
    person: buildOperationalPersonFromRootExtras(roots),
    personID: em,
    metadata: { time: now },
  };
  if (roots.homeAddress && typeof roots.homeAddress === 'object') entity.homeAddress = roots.homeAddress;
  if (roots.personalEmail && typeof roots.personalEmail === 'object') entity.personalEmail = roots.personalEmail;

  return entity;
}

/**
 * Operational Profile schema union (person/homeAddress at XDM root; tenant
 * leaves under `_demoemea` such as media, interestTypes). Keeps identityMap
 * for Profile stitch — unlike buildOperationalConsentXdmEntity (consent wizard).
 * Omits synthetic root consents/optInOut so they do not compete with tenant
 * profile fragments on Operational Profile datasets.
 */
function buildOperationalProfileUnionXdmEntity(tenantPayload, email, ecid, xdmKey, rootProfileFields) {
  const key = (xdmKey && String(xdmKey).trim()) || '_demoemea';
  const roots = rootProfileFields && typeof rootProfileFields === 'object' ? rootProfileFields : {};
  const tenant = tenantPayload && typeof tenantPayload === 'object' ? tenantPayload : {};
  const hasEcid = ecid != null && String(ecid).trim().length >= 10;
  const em = String(email || '').trim();
  const entity = {
    identityMap: {
      Email: [{ id: em, primary: true }],
      ...(hasEcid ? { ECID: [{ id: String(ecid).trim(), primary: false }] } : {}),
    },
    [key]: tenant,
  };
  if (key === '_demoemea') {
    entity.demoemea = tenant;
  }
  if (roots.person && typeof roots.person === 'object') entity.person = roots.person;
  if (roots.homeAddress && typeof roots.homeAddress === 'object') entity.homeAddress = roots.homeAddress;
  if (roots.personalEmail && typeof roots.personalEmail === 'object') entity.personalEmail = roots.personalEmail;
  mirrorRootTestProfileFields(entity);
  return entity;
}

module.exports = {
  PROFILE_STREAM_ROOT_PATH_PREFIXES,
  mirrorPreferredLanguageDemoSchema,
  assignProfileStreamingAttributes,
  isDigitStringSchemaLeafPath,
  isHotelBookingStringLeafPath,
  setByPath,
  normalizeProfileUpdateDateString,
  buildConsentXdm,
  buildDefaultProfileStreamingConsentFields,
  profileStreamingUseEnvelope,
  buildProfileStreamPayload,
  buildProfileStreamingEnvelope,
  buildOperationalConsentXdmEntity,
  buildOperationalProfileUnionXdmEntity,
  buildProfileDcsStreamingHeaders,
  redactedProfileDcsRequestHeaders,
  parseStreamingCollectionResponse,
  PROFILE_STREAM_SCHEMA_CONTENT_TYPE,
};
