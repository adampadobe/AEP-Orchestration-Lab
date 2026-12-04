'use strict';

const admin = require('firebase-admin');
const fallbackCatalog = require('./assets/release-notes-fallback.json');
const { parseSourceProducts, monthInfo } = require('./releaseNotesMarkdownParser');
const { PRODUCTS, SOURCES: SOURCE_URLS } = require('./releaseNotesProducts');

const CACHE_COLLECTION = 'releaseNotesSummaryCache';
const CACHE_DOC_ID = 'current-v3';
const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const FETCH_TIMEOUT_MS = 20_000;
const SOURCE_URL = 'https://experienceleague.adobe.com/en/docs/release-notes/experience-cloud/current';

function getFallbackPeriod(periodId = fallbackCatalog.defaultPeriodId) {
  const entry = fallbackCatalog.periods[periodId];
  return entry ? { ...entry, periodId: entry.id, source: 'fallback' } : null;
}

function mergeReleases(current, previous = []) {
  const releases = new Map(previous.map((entry) => [entry.releaseDate || entry.periodId, entry]));
  for (const entry of current) releases.set(entry.releaseDate || entry.periodId, entry);
  return [...releases.values()].sort((a, b) =>
    (b.releaseDate || b.periodId).localeCompare(a.releaseDate || a.periodId)).slice(0, 24);
}

function presentSummary(payload, now = new Date()) {
  const current = monthInfo(now.toISOString().slice(0, 10));
  const today = now.toISOString().slice(0, 10);
  const products = Object.fromEntries(PRODUCTS.map((meta) => {
    const product = payload.products[meta.id];
    const releases = (product.releases || []).map((entry) => ({
      ...entry,
      sections: entry.sections.map((section) => ({
        ...section,
        items: section.items.map((item) => {
          const availableOn = item.availableOn || entry.releaseDate;
          const upcoming = item.badge === 'Soon' || Boolean(availableOn && availableOn > today);
          return { ...item, availableOn, availability: upcoming ? 'upcoming' : 'published' };
        }),
      })),
    }));
    return [meta.id, { ...product, releases }];
  }));
  return {
    ...payload,
    period: current.period,
    periodId: current.periodId,
    products,
    meta: {
      ...payload.meta,
      overdue: !payload.meta.lastAttemptAt || now.getTime() - Date.parse(payload.meta.lastAttemptAt) > 2 * CACHE_TTL_MS
        || Boolean(payload.meta.lastScheduledAt && now.getTime() - Date.parse(payload.meta.lastScheduledAt) > 2 * CACHE_TTL_MS),
      nextRefreshAt: payload.meta.lastScheduledAt
        ? new Date(Date.parse(payload.meta.lastScheduledAt) + CACHE_TTL_MS).toISOString() : null,
    },
  };
}

function createService({ getDb, fetchImpl = (...args) => fetch(...args), now = () => new Date() }) {
  let pending;
  const cacheRef = () => getDb().collection(CACHE_COLLECTION).doc(CACHE_DOC_ID);

  async function fetchLiveSummary({ previous = null, scheduled = false } = {}) {
    const checkedAt = now().toISOString();
    const results = await Promise.all(Object.entries(SOURCE_URLS).map(async ([sourceId, source]) => {
      try {
        const response = await fetchImpl(source.raw, {
          signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
          headers: { Accept: 'text/plain, text/markdown, text/html', 'User-Agent': 'AEP-Orchestration-Lab/1.0' },
        });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const products = parseSourceProducts(sourceId, await response.text());
        if (!products.some((product) => product.releases.some((entry) => entry.sections.length))) {
          throw new Error('No release features could be parsed');
        }
        return { sourceId, products };
      } catch (error) {
        console.warn(`[release-notes] ${sourceId}: ${error.message}`);
        return { sourceId, error: String(error.message).slice(0, 200) };
      }
    }));

    const products = {};
    const sources = {};
    for (const result of results) {
      const { sourceId, error } = result;
      sources[sourceId] = {
        status: error ? 'failed' : 'success',
        lastAttemptAt: checkedAt,
        lastSuccessAt: error ? previous?.meta.sources[sourceId]?.lastSuccessAt || null : checkedAt,
        error: error || null,
      };
      for (const meta of PRODUCTS.filter((product) => product.sourceId === sourceId)) {
        const old = previous?.products[meta.id];
        const parsed = result.products?.find((product) => product.id === meta.id);
        products[meta.id] = {
          ...meta,
          releaseNotesUrl: SOURCE_URLS[sourceId].experienceLeague,
          status: error ? old?.releases.length ? 'stale' : 'unavailable' : 'current',
          lastSuccessAt: sources[sourceId].lastSuccessAt,
          error: error || null,
          releases: parsed ? mergeReleases(parsed.releases, old?.releases) : old?.releases || [],
        };
      }
    }
    const successes = results.filter((result) => !result.error).length;
    const lastRunStatus = successes === results.length ? 'success' : successes ? 'partial' : 'failed';
    return {
      schemaVersion: 3,
      source: lastRunStatus === 'failed' ? 'stale' : 'experience-league',
      sourceUrl: SOURCE_URL,
      fetchedAt: checkedAt,
      productOrder: PRODUCTS.map((product) => product.id),
      products,
      meta: {
        lastAttemptAt: checkedAt,
        lastSuccessAt: lastRunStatus === 'success' ? checkedAt : previous?.meta.lastSuccessAt || null,
        lastScheduledAt: scheduled ? checkedAt : previous?.meta.lastScheduledAt || null,
        lastRunStatus,
        schedule: 'Daily',
        sources,
      },
    };
  }

  async function refresh(previous, scheduled) {
    const payload = await fetchLiveSummary({ previous, scheduled });
    // Failed sources keep their prior releases, but the failed attempt remains visible.
    await cacheRef().set({ payload, expiresAtMs: now().getTime() + CACHE_TTL_MS });
    return payload;
  }

  async function resolveSummary({ forceRefresh = false, scheduled = false } = {}) {
    const snap = await cacheRef().get();
    const cached = snap.exists ? snap.data() : null;
    let payload = cached?.payload?.schemaVersion === 3 ? cached.payload : null;
    if (!payload || forceRefresh || now().getTime() >= cached.expiresAtMs) {
      if (!pending) pending = refresh(payload, scheduled).finally(() => { pending = null; });
      payload = await pending;
    }
    return presentSummary(payload, now());
  }

  async function refreshScheduled() {
    const payload = await resolveSummary({ forceRefresh: true, scheduled: true });
    if (payload.meta.lastRunStatus !== 'success') {
      throw new Error(`Release refresh ${payload.meta.lastRunStatus}: ${
        Object.entries(payload.meta.sources).filter(([, source]) => source.status === 'failed').map(([id]) => id).join(', ')
      }`);
    }
    return payload;
  }

  async function handleSummary(req, res) {
    if (req.method === 'OPTIONS') return res.status(204).send('');
    if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });
    const forceRefresh = String(req.query?.refresh || '') === '1';
    try {
      const payload = await resolveSummary({ forceRefresh });
      res.set('Cache-Control', forceRefresh ? 'private, no-store' : 'public, max-age=300');
      return res.status(200).json(payload);
    } catch (error) {
      console.error('[release-notes] summary unavailable:', error.message);
      return res.status(502).json({ error: 'Could not load release notes summary' });
    }
  }

  return { fetchLiveSummary, resolveSummary, refreshScheduled, handleSummary };
}

let db;
const service = createService({ getDb: () => {
  if (!db) {
    if (!admin.apps.length) admin.initializeApp();
    db = admin.firestore();
  }
  return db;
} });

module.exports = {
  CACHE_COLLECTION, CACHE_DOC_ID, CACHE_TTL_MS, SOURCE_URLS, getFallbackPeriod,
  createService, presentSummary, ...service,
};
