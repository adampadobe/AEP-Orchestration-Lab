/**
 * Brand Scraper — first-slice port of aep-prototypes/brandscrape-studio.
 * Vertical: fetch-based crawler + optional Playwright (Cloud Run) + tag/analytics audit + LLM brand analysis.
 * Intentionally dependency-free (no cheerio, no SDK) — regex-level HTML parsing is
 * good enough for the public pages we target here, and keeps the function lean.
 */
'use strict';

const brandScrapeStore = require('./brandScrapeStore');
const brandScrapeUrlMatch = require('./brandScrapeUrlMatch');
const assetsV2 = require('./brandScraperAssetsV2');
const exportKit = require('./brandScraperExport');
const slideDeck = require('./brandScraperSlideDeck');
const llmDemoPersonalizeService = require('./llmDemoPersonalizeService');
const modelConfigStore = require('./brandScraperModelConfigStore');
const tagAudit = require('./brandScraperTagAudit');
const labUserSandboxStore = require('./labUserSandboxStore');
const uploadedHtml = require('./brandScraperUploadedHtml');
const scrapeConfidence = require('./brandScraperConfidence');
const demoWebsite = require('./brandScraperDemoWebsite');
const uploadAssets = require('./brandScraperUploadAssets');
const customerLogoResolver = require('./brandScraperCustomerLogo');
const profileViewerDemo = require('./brandScraperProfileViewerDemo');

const PLAYWRIGHT_CRAWLER_URL = process.env.PLAYWRIGHT_CRAWLER_URL
  || 'https://brand-scraper-crawler-109406613852.us-central1.run.app';

async function crawlViaPlaywrightService(url, { maxPages, tagAudit: runTagAudit = true, timeoutMs } = {}) {
  const { GoogleAuth } = require('google-auth-library');
  const auth = new GoogleAuth();
  const client = await auth.getIdTokenClient(PLAYWRIGHT_CRAWLER_URL);
  const t = Math.min(280000, Math.max(15000, Number(timeoutMs) || 280000));
  const resp = await client.request({
    url: PLAYWRIGHT_CRAWLER_URL + '/crawl',
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    data: { url, maxPages, tagAudit: runTagAudit },
    timeout: t,
  });
  return resp.data;
}

function brandScraperUserAgent() {
  const explicit = String(process.env.LAB_HOSTING_ORIGIN || process.env.LAB_APPROVAL_BASE_URL || '')
    .trim()
    .replace(/\/+$/, '');
  const origin = explicit
    || (String(process.env.GCLOUD_PROJECT || process.env.GCP_PROJECT || '').trim()
      ? `https://${String(process.env.GCLOUD_PROJECT || process.env.GCP_PROJECT).trim()}.web.app`
      : 'https://aep-orchestration-lab.web.app');
  return `Mozilla/5.0 (compatible; AEPOrchestrationLab-BrandScraper/1.0; +${origin})`;
}
const REQUEST_TIMEOUT_MS = 15000;
/** Default pages per crawl — keep small for fast “light pass”; user can raise or append deeper runs. */
const MAX_PAGES = 3;
const MAX_DISCOVERED = 200;
/** Cap BFS queue so we never spend minutes draining low-value URLs (franchise mega-sites). */
const MAX_QUEUE_URLS = 120;
/** Hard stop for fetch crawl wall time so the function can reach LLM phases within CF budget. */
const MAX_CRAWL_WALL_MS = 240000;
/**
 * Must stay aligned with `exports.brandScraperAnalyze` timeoutSeconds in functions/index.js (3600).
 * Crawl retries used to run many sequential 240s passes and exceed the CF hard kill — Firestore stayed
 * `running` until stale cleanup (~45m). Reserve wall time for checkpoints + LLM + demo after crawl.
 */
const ANALYZE_FN_TIMEOUT_MS = 3600000;
const ANALYZE_DEMO_BUILD_TIMEOUT_MS = 3600000;
const BRAND_SCRAPER_LAB_ORIGIN = String(process.env.BRAND_SCRAPER_LAB_ORIGIN || 'https://aep-orchestration-lab.web.app').replace(/\/+$/, '');
const ANALYZE_POST_CRAWL_RESERVE_BASE_MS = 200000;
const ANALYZE_MIN_CRAWL_BUDGET_MS = 120000;
const MAX_LIVE_CAPTURE_HTML_BYTES = 6 * 1024 * 1024;

/** Wall time reserved after crawl for LLM, demo website, competitor analysis, and persist. */
function resolvePostCrawlReserveMs(body, inc) {
  const incFn = typeof inc === 'function'
    ? inc
    : (key) => !body.include || body.include[key] !== false;
  const wantDemo = incFn('demoWebsite')
    || body.createDemoWebsite === true
    || body.regenerateDemoWebsite === true;
  const hasUpload = !!(body.uploadedHtml || body.uploadedFiles);
  let reserve = ANALYZE_POST_CRAWL_RESERVE_BASE_MS;
  if (wantDemo) {
    reserve += hasUpload ? 480000 : 240000;
  }
  if (incFn('llmDemoConfig')) {
    reserve += 90000;
  } else if (!wantDemo) {
    reserve += 45000;
  }
  return Math.min(reserve, ANALYZE_FN_TIMEOUT_MS - ANALYZE_MIN_CRAWL_BUDGET_MS);
}

function needsLlmAnalysisSteps(body, inc) {
  const incFn = typeof inc === 'function'
    ? inc
    : (key) => !body.include || body.include[key] !== false;
  return incFn('analysis') || incFn('personas') || incFn('campaigns')
    || incFn('stakeholders') || incFn('segments') || incFn('llmDemoConfig');
}
const PRIORITY_PATHS = ['/', '/about', '/about-us', '/products', '/services', '/solutions', '/brand', '/company'];

function normaliseUrl(raw) {
  const v = String(raw || '').trim();
  if (!v) throw new Error('URL is required');
  const withScheme = /^https?:\/\//i.test(v) ? v : 'https://' + v;
  const u = new URL(withScheme);
  u.hash = '';
  return u.toString().replace(/\/$/, '');
}

function getBaseDomain(url) {
  const host = new URL(url).hostname.replace(/^www\./, '');
  const parts = host.split('.');
  if (parts.length <= 2) return host;
  return parts.slice(-2).join('.');
}

function sameSite(a, b) {
  try { return getBaseDomain(a) === getBaseDomain(b); }
  catch (_e) { return false; }
}

async function fetchWithTimeout(url, opts = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), opts.timeout || REQUEST_TIMEOUT_MS);
  try {
    const resp = await fetch(url, {
      redirect: 'follow',
      signal: ctrl.signal,
      headers: { 'User-Agent': brandScraperUserAgent(), Accept: 'text/html,application/xhtml+xml' },
    });
    const contentType = resp.headers.get('content-type') || '';
    if (!resp.ok) {
      return { status: resp.status, body: '', contentType, reason: 'http_error', error: `HTTP ${resp.status}${resp.statusText ? ' ' + resp.statusText : ''}` };
    }
    const body = await resp.text();
    if (!body) {
      return { status: resp.status, body: '', contentType, reason: 'empty_body', error: 'empty response body' };
    }
    // Detect known bot-challenge / captcha responses
    const bodyLower = body.slice(0, 4000).toLowerCase();
    if (bodyLower.includes('cf-challenge') || bodyLower.includes('cf-turnstile') || bodyLower.includes('captcha') ||
        bodyLower.includes('just a moment...') || bodyLower.includes('checking your browser') ||
        bodyLower.includes('enable javascript and cookies to continue')) {
      return { status: resp.status, body, contentType, reason: 'bot_challenge', error: 'bot-protection challenge returned (Cloudflare / captcha)' };
    }
    // Content-type sanity
    if (contentType && !/text\/html|application\/xhtml|text\/plain/i.test(contentType)) {
      return { status: resp.status, body, contentType, reason: 'non_html', error: `non-HTML response (${contentType.split(';')[0]})` };
    }
    return { status: resp.status, body, contentType, reason: 'ok' };
  } catch (e) {
    const msg = String((e && e.message) || e);
    const aborted = e && (e.name === 'AbortError' || /aborted/i.test(msg));
    return {
      status: 0,
      body: '',
      contentType: '',
      reason: aborted ? 'timeout' : 'network',
      error: aborted ? `timeout after ${(opts.timeout || REQUEST_TIMEOUT_MS)/1000}s` : msg,
    };
  } finally {
    clearTimeout(timer);
  }
}

/** Strip scripts/styles and collapse whitespace to extract readable text. */
function extractText(html) {
  if (!html) return '';
  const cleaned = html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<\/?(header|footer|nav)[^>]*>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>');
  return cleaned.replace(/\s+/g, ' ').trim();
}

function extractTitle(html) {
  const m = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html || '');
  return m ? m[1].replace(/\s+/g, ' ').trim() : '';
}

function extractMeta(html, attrName, attrValue) {
  const re = new RegExp(
    '<meta[^>]*' + attrName + '=["\']' + attrValue + '["\'][^>]*>',
    'i'
  );
  const tag = re.exec(html || '');
  if (!tag) return '';
  const content = /content=["']([^"']*)["']/i.exec(tag[0]);
  return content ? content[1].trim() : '';
}

function extractBrandName(html, url) {
  const ogSite = extractMeta(html, 'property', 'og:site_name');
  if (ogSite) return ogSite;
  const title = extractTitle(html);
  if (title) {
    for (const sep of [' | ', ' - ', ' – ', ' — ', ' : ', ' · ']) {
      if (title.includes(sep)) {
        const parts = title.split(sep).map(s => s.trim()).filter(Boolean);
        if (parts.length) return parts.reduce((a, b) => (a.length <= b.length ? a : b));
      }
    }
    return title;
  }
  const host = new URL(url).hostname.replace(/^www\./, '').split('.')[0];
  return host.charAt(0).toUpperCase() + host.slice(1);
}

function absoluteOrNull(href, pageUrl) {
  if (!href) return null;
  const trimmed = String(href).trim();
  if (!trimmed || trimmed.startsWith('data:') || trimmed.startsWith('javascript:')) return null;
  try { return new URL(trimmed, pageUrl).toString(); } catch (_e) { return null; }
}

function extractAttr(tag, name) {
  const m = new RegExp(name + '\\s*=\\s*["\']([^"\']*)["\']', 'i').exec(tag);
  return m ? m[1] : '';
}

function extractImages(html, pageUrl) {
  if (!html) return [];
  const out = [];
  const seen = new Set();
  const re = /<img\b[^>]*>/gi;
  let m;
  while ((m = re.exec(html)) !== null) {
    const tag = m[0];
    const src = absoluteOrNull(extractAttr(tag, 'src') || extractAttr(tag, 'data-src'), pageUrl);
    if (!src || seen.has(src)) continue;
    seen.add(src);
    out.push({
      src,
      alt: extractAttr(tag, 'alt') || '',
      width: Number(extractAttr(tag, 'width')) || null,
      height: Number(extractAttr(tag, 'height')) || null,
    });
    if (out.length >= 120) break;
  }
  return out;
}

function extractFavicons(html, pageUrl) {
  if (!html) return [];
  const out = [];
  const re = /<link\b[^>]*rel\s*=\s*["']([^"']*)["'][^>]*>/gi;
  let m;
  while ((m = re.exec(html)) !== null) {
    const rel = (m[1] || '').toLowerCase();
    if (!/(icon|apple-touch-icon|mask-icon|shortcut icon)/.test(rel)) continue;
    const href = absoluteOrNull(extractAttr(m[0], 'href'), pageUrl);
    if (href) out.push({ rel, href, sizes: extractAttr(m[0], 'sizes') || '' });
  }
  return out;
}

function extractOgImages(html, pageUrl) {
  if (!html) return [];
  const out = [];
  const re = /<meta\b[^>]*(?:property|name)\s*=\s*["'](og:image(?::secure_url)?|twitter:image)["'][^>]*>/gi;
  let m;
  while ((m = re.exec(html)) !== null) {
    const url = absoluteOrNull(extractAttr(m[0], 'content'), pageUrl);
    if (url) out.push(url);
  }
  return out;
}

/** Pull hex + rgb colour occurrences from inline styles and <style> blocks. */
function extractColours(html) {
  if (!html) return [];
  const out = [];
  const styleMatches = [];
  const styleRe = /<style[^>]*>([\s\S]*?)<\/style>/gi;
  let s;
  while ((s = styleRe.exec(html)) !== null) styleMatches.push(s[1]);
  const inlineRe = /style\s*=\s*["']([^"']*)["']/gi;
  while ((s = inlineRe.exec(html)) !== null) styleMatches.push(s[1]);
  const corpus = styleMatches.join('\n');
  const hexRe = /#([0-9a-fA-F]{6}|[0-9a-fA-F]{3})\b/g;
  let h;
  while ((h = hexRe.exec(corpus)) !== null) {
    let hex = h[1].toLowerCase();
    if (hex.length === 3) hex = hex[0] + hex[0] + hex[1] + hex[1] + hex[2] + hex[2];
    if (hex === 'ffffff' || hex === '000000') {
      // still keep black/white but don't over-rank them — we rely on frequency.
    }
    out.push('#' + hex);
  }
  const rgbRe = /rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})/g;
  let r;
  while ((r = rgbRe.exec(corpus)) !== null) {
    const [_, R, G, B] = r;
    const hex = '#' + [R, G, B].map(n => {
      const v = Math.max(0, Math.min(255, Number(n))).toString(16);
      return v.length === 1 ? '0' + v : v;
    }).join('');
    out.push(hex);
  }
  return out;
}

function extractFonts(html) {
  if (!html) return [];
  const out = [];
  const corpus = html;
  const re = /font-family\s*:\s*([^;"'<>{}]+)/gi;
  let m;
  while ((m = re.exec(corpus)) !== null) {
    const list = m[1].split(',').map(s => s.trim().replace(/^["']|["']$/g, '')).filter(Boolean);
    for (const f of list) {
      if (f.length > 60) continue;
      // skip generic families + CSS variables
      if (/^(serif|sans-serif|monospace|cursive|fantasy|system-ui|inherit|initial|unset|var\(.*\))$/i.test(f)) continue;
      out.push(f);
    }
  }
  return out;
}

function rankByFrequency(values, limit) {
  const counts = new Map();
  for (const v of values) counts.set(v, (counts.get(v) || 0) + 1);
  return Array.from(counts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([value, count]) => ({ value, count }));
}

function aggregateAssets(pages) {
  const allImages = [];
  const allFavicons = [];
  const allOgImages = [];
  const allColours = [];
  const allFonts = [];

  const seenImg = new Set();
  for (const p of pages) {
    for (const img of (p._images || [])) {
      if (seenImg.has(img.src)) continue;
      seenImg.add(img.src);
      allImages.push(img);
    }
    for (const f of (p._favicons || [])) allFavicons.push(f);
    for (const o of (p._ogImages || [])) allOgImages.push(o);
    for (const c of (p._colours || [])) allColours.push(c);
    for (const f of (p._fonts || [])) allFonts.push(f);
  }

  // Dedup favicons + og images
  const dedup = (arr, key) => {
    const s = new Set();
    const out = [];
    for (const v of arr) {
      const k = key(v);
      if (s.has(k)) continue;
      s.add(k);
      out.push(v);
    }
    return out;
  };

  return {
    images: allImages.slice(0, 60),
    favicons: dedup(allFavicons, f => f.href),
    ogImages: Array.from(new Set(allOgImages)),
    colours: rankByFrequency(allColours, 16),
    fonts: rankByFrequency(allFonts, 8),
  };
}

function extractLinks(html, pageUrl, baseUrl) {
  if (!html) return [];
  const out = new Set();
  const re = /<a\s[^>]*href=["']([^"'#]+)["']/gi;
  let m;
  while ((m = re.exec(html)) !== null) {
    try {
      const abs = new URL(m[1], pageUrl).toString().replace(/\/$/, '');
      if (sameSite(abs, baseUrl)) out.add(abs);
    } catch (_e) { /* ignore */ }
    if (out.size > 200) break;
  }
  return Array.from(out);
}

function prioritise(urls, baseUrl) {
  const score = (u) => {
    try {
      const p = new URL(u).pathname.replace(/\/+$/, '').toLowerCase() || '/';
      if (PRIORITY_PATHS.includes(p)) return 0;
      for (const kw of PRIORITY_PATHS) if (kw.length > 1 && p.includes(kw)) return 1;
      return 2 + (p.match(/\//g) || []).length;
    } catch (_e) { return 99; }
  };
  return urls.slice().sort((a, b) => score(a) - score(b));
}

async function crawlSite(rawUrl, { maxPages = MAX_PAGES, tagAudit: runTagAudit = true, maxWallMs } = {}) {
  const baseUrl = normaliseUrl(rawUrl);
  const visited = new Set();
  const discovered = new Set([baseUrl]);
  const queue = [baseUrl];
  const pendingUrls = new Set(queue);
  const crawlStarted = Date.now();
  const crawlWallMs = Math.min(
    MAX_CRAWL_WALL_MS,
    Math.max(8000, Number(maxWallMs) > 0 ? Number(maxWallMs) : MAX_CRAWL_WALL_MS),
  );
  const pages = [];
  const failures = [];
  let brandName = '';

  function tryEnqueue(l) {
    if (!l || visited.has(l) || pendingUrls.has(l)) return;
    if (queue.length >= MAX_QUEUE_URLS) return;
    if (discovered.size < MAX_DISCOVERED) discovered.add(l);
    queue.push(l);
    pendingUrls.add(l);
  }

  // If the seed URL fails with http_error/network, retry with www. prefix or naked host once.
  async function fetchSeed(seedUrl) {
    const first = await fetchWithTimeout(seedUrl);
    if (first.reason === 'ok') return { usedUrl: seedUrl, resp: first };
    try {
      const u = new URL(seedUrl);
      const hasWww = u.hostname.startsWith('www.');
      const altHost = hasWww ? u.hostname.slice(4) : 'www.' + u.hostname;
      const altUrl = u.protocol + '//' + altHost + u.pathname;
      const alt = await fetchWithTimeout(altUrl);
      if (alt.reason === 'ok') return { usedUrl: altUrl, resp: alt };
      // Return the better of the two attempts for diagnostic purposes
      const better = (first.status && !alt.status) ? first : alt;
      return { usedUrl: better === alt ? altUrl : seedUrl, resp: better, sibling: better === alt ? first : alt };
    } catch (_e) {
      return { usedUrl: seedUrl, resp: first };
    }
  }

  while (queue.length && pages.length < maxPages) {
    if (Date.now() - crawlStarted > crawlWallMs) break;
    const current = queue.shift();
    pendingUrls.delete(current);
    if (visited.has(current)) continue;
    visited.add(current);

    const isSeed = current === baseUrl;
    const { usedUrl, resp, sibling } = isSeed
      ? await fetchSeed(current)
      : { usedUrl: current, resp: await fetchWithTimeout(current) };
    const html = resp.body;
    const status = resp.status;
    if (resp.reason !== 'ok') {
      failures.push({ url: usedUrl, status, reason: resp.reason, error: resp.error, contentType: resp.contentType });
      if (sibling && sibling !== resp) failures.push({ url: current, status: sibling.status, reason: sibling.reason, error: sibling.error, contentType: sibling.contentType });
      continue;
    }
    // If www-retry succeeded, swap the baseUrl so relative link resolution uses the reachable host.
    if (isSeed && usedUrl !== current) {
      discovered.add(usedUrl);
    }

    const text = extractText(html);
    if (!brandName) brandName = extractBrandName(html, baseUrl);

    const description = extractMeta(html, 'name', 'description') || extractMeta(html, 'property', 'og:description');
    const links = extractLinks(html, current, baseUrl);
    for (const l of links) tryEnqueue(l);
    // Re-prioritise queue after every page so priority paths bubble up
    const prioritised = prioritise(queue, baseUrl);
    queue.splice(0, queue.length, ...prioritised);

    const pageRow = {
      url: current,
      status,
      title: extractTitle(html),
      description,
      textLength: text.length,
      text: text.slice(0, 8000),
      _images: extractImages(html, current),
      _favicons: extractFavicons(html, current),
      _ogImages: extractOgImages(html, current),
      _colours: extractColours(html),
      _fonts: extractFonts(html),
    };
    if (!pages.length && Buffer.byteLength(html, 'utf8') <= MAX_LIVE_CAPTURE_HTML_BYTES) {
      pageRow.capturedHtml = html;
    }
    if (runTagAudit) pageRow.tagAudit = tagAudit.buildFetchPageAudit(html, current);
    pages.push(pageRow);
  }

  const assets = aggregateAssets(pages);

  if (!brandName) {
    const host = new URL(baseUrl).hostname.replace(/^www\./, '').split('.')[0];
    brandName = host.charAt(0).toUpperCase() + host.slice(1);
  }

  const tagAuditSummary = runTagAudit ? tagAudit.summarizeAcrossPages(pages) : null;

  return {
    brandName,
    baseUrl,
    pages,
    totalDiscovered: discovered.size,
    assets,
    failures,
    tagAuditSummary,
  };
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Inclusive random delay in milliseconds (jitter between crawl retries). */
function randomDelayMs(minMs, maxMs) {
  return minMs + Math.floor(Math.random() * (maxMs - minMs + 1));
}

function buildSeedCandidates(rawUrl) {
  const out = [];
  const seen = new Set();
  const push = (u) => {
    const key = String(u || '').trim().replace(/\/+$/, '');
    if (!key || seen.has(key)) return;
    seen.add(key);
    out.push(key);
  };
  push(rawUrl);
  try {
    const u = new URL(normaliseUrl(rawUrl));
    push(u.origin);
  } catch (_e) {}
  return out.length ? out : [rawUrl];
}

function looksHardBlocked(crawl) {
  if (!crawl || !Array.isArray(crawl.pages) || crawl.pages.length) return false;
  const summary = summariseFailures(crawl.failures || []);
  if (!summary || !summary.byReason) return false;
  const by = summary.byReason;
  const hard = (by.http_403 || 0) + (by.http_429 || 0) + (by.bot_challenge || 0);
  return hard > 0;
}

function looksHttp2ProtocolIssue(crawl) {
  if (!crawl || !Array.isArray(crawl.failures)) return false;
  return crawl.failures.some((f) => /ERR_HTTP2_PROTOCOL_ERROR/i.test(String((f && f.error) || '')));
}

/**
 * Re-run crawl when zero pages come back (403 / rate-limit / flaky edge) or the engine throws.
 * Strategy:
 *   1) primary engine (requested by user) over URL candidates with jittered retries
 *   2) fallback engine over the same candidates (smaller retry budget)
 * Random gaps between attempts can clear brief anti-bot or WAF windows without user intervention.
 */
async function runCrawlWithRetries(url, { wantJs, maxPages, wantTagAudit, maxAttempts = 4, crawlDeadlineMs = null } = {}) {
  let lastCrawl = null;
  let lastErr = null;
  let attemptsUsed = 0;
  let stoppedForFnBudget = false;
  let lastEngineTried = wantJs ? 'js' : 'fetch';
  const primaryAttempts = Math.max(1, Math.min(Number(maxAttempts) || 4, 8));
  const fallbackAttempts = Math.max(1, Math.ceil(primaryAttempts / 2));
  const seeds = buildSeedCandidates(url);
  const engines = wantJs ? ['js', 'fetch'] : ['fetch', 'js'];
  attemptLoop: for (let eIdx = 0; eIdx < engines.length; eIdx++) {
    const engine = engines[eIdx];
    const budget = eIdx === 0 ? primaryAttempts : fallbackAttempts;
    for (const seed of seeds) {
      for (let i = 1; i <= budget; i++) {
        const now = Date.now();
        if (crawlDeadlineMs && now >= crawlDeadlineMs) {
          stoppedForFnBudget = true;
          break attemptLoop;
        }
        lastEngineTried = engine;
        const remainingMs = crawlDeadlineMs
          ? Math.max(0, crawlDeadlineMs - now - 4000)
          : MAX_CRAWL_WALL_MS;
        const siteWall = Math.min(MAX_CRAWL_WALL_MS, Math.max(8000, remainingMs));
        const pwTimeout = engine === 'js' ? Math.min(280000, Math.max(15000, remainingMs)) : undefined;
        attemptsUsed++;
        try {
          if (engine === 'js') {
            lastCrawl = await crawlViaPlaywrightService(seed, {
              maxPages: maxPages || MAX_PAGES,
              tagAudit: wantTagAudit,
              timeoutMs: pwTimeout,
            });
          } else {
            lastCrawl = await crawlSite(seed, {
              ...(maxPages ? { maxPages } : {}),
              tagAudit: wantTagAudit,
              maxWallMs: siteWall,
            });
          }
          lastErr = null;
          if (lastCrawl && Array.isArray(lastCrawl.pages) && lastCrawl.pages.length > 0) {
            lastCrawl._crawlAttemptsUsed = attemptsUsed;
            lastCrawl._crawlEngineUsed = engine;
            lastCrawl._crawlSeedUrl = seed;
            return lastCrawl;
          }
          // Repeated hard blocks (403/429/captcha) on this engine+seed rarely
          // recover within the same loop. Cut over sooner to alternate seed/engine.
          if (looksHardBlocked(lastCrawl) && i >= 2) break;
          // Some sites intermittently reject Chromium navigation with HTTP/2
          // protocol errors. Switch to the fetch crawler early in that case.
          if (engine === 'js' && looksHttp2ProtocolIssue(lastCrawl) && i >= 1) break;
        } catch (e) {
          lastErr = e;
          lastCrawl = null;
        }
        if (i < budget) {
          await sleep(randomDelayMs(750, 4200));
        }
      }
      // Short pause before trying the next seed URL.
      await sleep(randomDelayMs(250, 900));
    }
  }
  if (stoppedForFnBudget) {
    if (lastCrawl && Array.isArray(lastCrawl.pages) && lastCrawl.pages.length > 0) {
      lastCrawl._crawlAttemptsUsed = attemptsUsed || 1;
      lastCrawl._crawlEngineUsed = lastCrawl._crawlEngineUsed || lastEngineTried;
      return lastCrawl;
    }
    const merged = [];
    if (lastCrawl && Array.isArray(lastCrawl.failures)) merged.push(...lastCrawl.failures);
    if (lastErr) {
      merged.push({
        url,
        status: 0,
        reason: 'network',
        error: String((lastErr && lastErr.message) || lastErr).slice(0, 500),
      });
    }
    merged.push({
      url,
      status: 0,
      reason: 'budget',
      error: 'Crawl phase hit the server time budget (sequential retries used to exceed the analyse function limit). Try JS-rendered crawl, fewer pages, or retry.',
    });
    return {
      brandName: inferBrandNameFromUrl(url),
      baseUrl: normaliseUrl(url),
      pages: [],
      totalDiscovered: (lastCrawl && lastCrawl.totalDiscovered) || 0,
      assets: (lastCrawl && lastCrawl.assets) || {},
      failures: merged,
      tagAuditSummary: (lastCrawl && lastCrawl.tagAuditSummary) || null,
      _crawlAttemptsUsed: attemptsUsed || 1,
      _crawlEngineUsed: lastEngineTried,
      _crawlSeedUrl: url,
    };
  }
  if (lastErr) throw lastErr;
  if (lastCrawl) {
    lastCrawl._crawlAttemptsUsed = attemptsUsed || 1;
    lastCrawl._crawlEngineUsed = lastEngineTried;
  }
  return lastCrawl;
}

function summariseFailures(failures) {
  if (!failures || !failures.length) return null;
  const byReason = {};
  for (const f of failures) {
    const isHttp2 = f && f.reason === 'network' && /ERR_HTTP2_PROTOCOL_ERROR/i.test(String(f.error || ''));
    const key = f.reason === 'http_error'
      ? `http_${f.status}`
      : (isHttp2 ? 'http2_protocol' : f.reason);
    byReason[key] = (byReason[key] || 0) + 1;
  }
  return {
    attempted: failures.length,
    byReason,
    firstFailure: failures[0],
  };
}

function friendlyFailureMessage(url, failures) {
  const summary = summariseFailures(failures);
  if (!summary) return `Could not fetch any pages from ${url}`;
  const first = summary.firstFailure || {};
  const firstErr = String(first.error || '');
  const bits = [`Could not fetch any pages from ${url}`];
  if (first.reason === 'http_error') {
    if (first.status === 403) bits.push(`— site returned HTTP 403 (access denied / bot-protection)`);
    else if (first.status === 404) bits.push(`— site returned HTTP 404 (page not found; check the URL)`);
    else if (first.status === 429) bits.push(`— site returned HTTP 429 (rate-limited; try again in a moment)`);
    else if (first.status >= 500) bits.push(`— site returned HTTP ${first.status} (server error)`);
    else bits.push(`— site returned HTTP ${first.status}`);
  } else if (first.reason === 'bot_challenge') {
    bits.push('— site returned a bot-protection challenge (Cloudflare/captcha). JS-rendered crawling (Playwright) required.');
  } else if (first.reason === 'timeout') {
    bits.push(`— request timed out (${first.error || ''})`);
  } else if (first.reason === 'network') {
    if (/ERR_HTTP2_PROTOCOL_ERROR/i.test(firstErr)) {
      bits.push('— transport error (ERR_HTTP2_PROTOCOL_ERROR). Some sites intermittently reject browser-style HTTP/2 sessions; retrying with fetch/crawl fallback is recommended.');
    } else {
      const brief = firstErr
        ? firstErr.split(/\n\s*Call log:/i)[0].slice(0, 260)
        : 'unknown';
      bits.push(`— network error: ${brief}`);
    }
  } else if (first.reason === 'empty_body') {
    bits.push('— site returned an empty response.');
  } else if (first.reason === 'non_html') {
    bits.push(`— response was not HTML (${first.contentType || 'unknown type'})`);
  } else if (first.reason === 'budget') {
    bits.push('— crawl stopped to stay within the server time budget; use JS-rendered crawl or retry with fewer pages.');
  }
  const parts = Object.entries(summary.byReason).map(([k, v]) => `${k} × ${v}`).join(', ');
  if (parts) bits.push(`\nAll attempts: ${parts}.`);
  return bits.join(' ');
}

function inferBrandNameFromUrl(rawUrl) {
  try {
    const host = new URL(normaliseUrl(rawUrl)).hostname.replace(/^www\./, '').split('.')[0];
    if (!host) return '';
    return host.charAt(0).toUpperCase() + host.slice(1);
  } catch (_e) {
    return '';
  }
}

function resolveCustomerName(body, ...baselines) {
  const explicit = String((body && body.customerName) || '').trim();
  if (explicit) return explicit;
  for (const b of baselines) {
    if (b && b.customerName) return String(b.customerName).trim();
  }
  return '';
}

async function enrichCustomerIdentity({
  body,
  crawl,
  crawlSummary,
  storedBaseline,
  appendBaseline,
  sandbox,
  scrapeId,
  runSteps,
}) {
  const resolvedCustomerName = resolveCustomerName(body, storedBaseline, appendBaseline);
  let customerLogo = (storedBaseline && storedBaseline.customerLogo)
    || (appendBaseline && appendBaseline.customerLogo)
    || null;
  const logoQuery = resolvedCustomerName || (crawl && crawl.brandName) || '';
  const nameChanged = resolvedCustomerName
    && storedBaseline
    && storedBaseline.customerName
    && storedBaseline.customerName !== resolvedCustomerName;

  const logoUrl = (body && body.url)
    || (crawl && crawl.baseUrl)
    || (storedBaseline && storedBaseline.url)
    || '';
  const logoDomain = customerLogoResolver.extractDomain(logoUrl);

  if (logoQuery && (!customerLogo || nameChanged)) {
    try {
      const fetched = await customerLogoResolver.resolveCustomerLogo(logoQuery, {
        url: logoUrl,
        domain: logoDomain,
        crawlAssets: crawlSummary && crawlSummary.assets,
        sandbox,
        scrapeId,
        country: body.country || (storedBaseline && storedBaseline.country) || '',
      });
      if (fetched) {
        customerLogo = fetched;
        runSteps.push(runStepOk(
          'customerLogo',
          customerLogoResolver.sourceStepLabel(fetched.source),
          customerLogoResolver.sourceStepDetail(fetched, logoQuery),
        ));
      } else {
        runSteps.push(runStepSkipped(
          'customerLogo',
          'Customer logo',
          `No logo found for "${logoQuery}"${logoDomain ? ` (${logoDomain})` : ''}`,
        ));
      }
    } catch (e) {
      runSteps.push(runStepFailed(
        'customerLogo',
        'Customer logo',
        String((e && e.message) || e).slice(0, 200),
      ));
    }
  } else if (customerLogo) {
    runSteps.push(runStepOk('customerLogo', 'Customer logo', 'Reused from prior scrape'));
  }

  if (customerLogo) {
    crawlSummary.assets = { ...(crawlSummary.assets || {}), customerLogo };
  }

  return { resolvedCustomerName, customerLogo };
}

const INDUSTRY_TAXONOMY = [
  'Technology & Software',
  'Financial services',
  'Retail & E-commerce',
  'Healthcare & Pharma',
  'Media & Entertainment',
  'Travel & Hospitality',
  'Automotive',
  'Telecommunications',
  'Energy & Utilities',
  'Consumer packaged goods',
  'Education',
  'Government & Non-profit',
  'Professional services',
  'Real estate',
  'Food & beverage',
  'Manufacturing & Industrial',
  'Other',
];

const BRAND_ANALYSIS_SYSTEM = `You are a brand strategist and marketing expert. Analyse the provided website content and generate concise brand guidelines for a first-pass kit (prioritise accuracy over volume).

Respond with valid JSON only, no other text. Use this exact structure:
{
  "about": "2-3 sentence brand description",
  "tone_of_voice": [{"rule": "...", "example": "..."}],
  "brand_values": [{"value": "...", "description": "..."}],
  "editorial_guidelines": [{"rule": "...", "example": "..."}],
  "image_guidelines": [{"rule": "...", "example": "..."}],
  "channel_guidelines": [{"channel": "Email|SMS|Push|In-App", "subject_line": "...", "preheader": "...", "headline": "...", "body": "...", "cta": "..."}]
}

Provide 3-5 tone rules, 3 brand values, 4 editorial rules, 3-4 image rules, and 3 channel samples (Email, SMS, Push or In-App). Keep examples short.`;

const INDUSTRY_SYSTEM = `You classify a brand into exactly one industry from a fixed taxonomy. Respond with valid JSON only:
{"industry": "<one of the allowed values>", "confidence": "low|medium|high", "rationale": "<one short sentence>"}

Allowed values (return the string exactly as shown):
${INDUSTRY_TAXONOMY.map(x => `- ${x}`).join('\n')}

Use "Other" only when the brand genuinely doesn't fit any other sector. If the brand spans multiple sectors, pick the dominant one (where most revenue or attention comes from).`;

async function classifyIndustry({ about, brandName, baseUrl, crawlText }) {
  const parts = [];
  if (brandName) parts.push(`Brand: ${brandName}`);
  if (baseUrl) parts.push(`Website: ${baseUrl}`);
  if (about) parts.push(`About (from brand analysis): ${about}`);
  if (crawlText) parts.push(`Page snippets:\n${String(crawlText).slice(0, 1500)}`);
  if (!parts.length) return { skipped: true, reason: 'no context available' };

  let raw;
  try {
    raw = await callGemini(INDUSTRY_SYSTEM, parts.join('\n\n'), {
      maxOutputTokens: 2048,
      jsonMode: false,
      model: 'gemini-2.5-flash',
      temperature: 0.0,
      allowTruncation: true,
    });
  } catch (e) {
    return { error: String(e && e.message || e) };
  }

  const cleaned = stripJsonFences(raw);
  let parsed = null;
  try { parsed = JSON.parse(cleaned); }
  catch (_e) {
    // Fallback: pull "industry": "..." from a truncated / malformed response.
    const m = /"industry"\s*:\s*"([^"]+)"/.exec(cleaned);
    if (m) parsed = { industry: m[1], confidence: 'low', rationale: '(recovered from truncated response)' };
  }
  if (!parsed) return { error: 'invalid JSON', raw: cleaned.slice(0, 400) };

  const requested = String(parsed.industry || '').trim();
  const match = INDUSTRY_TAXONOMY.find(x => x.toLowerCase() === requested.toLowerCase());
  return {
    provider: 'gemini',
    model: 'gemini-2.5-flash',
    industry: match || (requested ? 'Other' : ''),
    confidence: String(parsed.confidence || 'medium').toLowerCase(),
    rationale: String(parsed.rationale || '').slice(0, 280),
    raw_response: requested && !match ? requested : undefined,
  };
}

async function callAnthropic(apiKey, systemPrompt, userPrompt) {
  const resp = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01',
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      model: 'claude-sonnet-4-5',
      max_tokens: 4096,
      system: systemPrompt,
      messages: [{ role: 'user', content: userPrompt }],
    }),
  });
  const data = await resp.json();
  if (!resp.ok) {
    const msg = (data && data.error && data.error.message) || resp.statusText;
    throw new Error(`Anthropic ${resp.status}: ${msg}`);
  }
  const text = (data.content || []).map(b => b.text || '').join('').trim();
  return text;
}

async function callOpenAI(apiKey, systemPrompt, userPrompt, { maxTokens = 4096, temperature = 0.4, model = 'gpt-4o' } = {}) {
  const resp = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Authorization': 'Bearer ' + apiKey,
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      model,
      max_tokens: maxTokens,
      temperature,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt },
      ],
    }),
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    const msg = (data && data.error && data.error.message) || resp.statusText;
    throw new Error(`OpenAI ${resp.status}: ${msg}`);
  }
  const text = data && data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content;
  return (text || '').trim();
}

// Vertex AI Gemini client + helpers are shared with other lab functions.
const { getVertexClient, callGemini, stripJsonFences } = require('./vertexClient');

const STAKEHOLDER_SYSTEM = `You extract the business stakeholders (leadership, executives, founders, board members) from crawled website content so a sales team can see who to target.

Respond with valid JSON only, no other text. Use this exact structure:
{
  "people": [
    {
      "name": "...",
      "role": "<exact title as shown on the site>",
      "level": "C-suite|VP|Director|Manager|IC|Board|Founder|Unknown",
      "department": "<e.g. Engineering, Product, Marketing, Finance, Sales, Legal, HR, or empty>",
      "bio": "<1-2 sentence summary from the page content>",
      "image_src": "<exact URL from the provided image list that depicts this person, or empty string>",
      "linkedin": "<linkedin URL from the page if present, else empty string>",
      "source_url": "<URL of the page that describes this person>"
    }
  ]
}

Level classification:
- C-suite: CEO, CFO, COO, CTO, CMO, CIO, CRO, CPO, President
- Founder: Founder, Co-founder (may overlap with C-suite; prefer Founder when that is how the page describes them)
- Board: Board member, Chairman/Chair, Non-executive, Advisor
- VP: SVP, EVP, VP, Head of X
- Director: Director, Senior Director, General Manager
- Manager: Manager, Team Lead
- IC: Engineer, Designer, Analyst, Scientist, etc.
- Unknown: if the role is unclear

Rules:
- Only include real people named on the crawled pages with a role or title.
- image_src MUST come from the provided image list, or be an empty string. Never invent URLs.
- Limit to the 20 most senior / most prominent people.
- If no stakeholders can be identified, return {"people": []}.
- Keep strings short, no line breaks inside values.`;

async function generateStakeholders(crawl, { provider, anthropicKey, openaiKey } = {}) {
  const chosen = (provider || process.env.BRAND_SCRAPER_PROVIDER || 'gemini').toLowerCase();

  const peoplePagePattern = /(about|team|leadership|people|management|executives|our-story|company|board)/i;
  const prioritised = crawl.pages.slice().sort((a, b) => {
    const as = peoplePagePattern.test((a.url || '') + ' ' + (a.title || '')) ? 0 : 1;
    const bs = peoplePagePattern.test((b.url || '') + ' ' + (b.title || '')) ? 0 : 1;
    return as - bs;
  });
  const pages = prioritised.slice(0, 8);
  const combinedText = pages.map(p =>
    `URL: ${p.url}\nTitle: ${p.title}\n${(p.description || '').slice(0, 200)}\n${(p.text || '').slice(0, 2500)}`
  ).join('\n\n---\n\n').slice(0, 14000);

  const imageList = [];
  const seenImg = new Set();
  for (const p of pages) {
    for (const img of (p._images || [])) {
      if (seenImg.has(img.src)) continue;
      seenImg.add(img.src);
      imageList.push(img.src + (img.alt ? ` (alt: ${img.alt})` : ''));
      if (imageList.length >= 80) break;
    }
    if (imageList.length >= 80) break;
  }

  const userPrompt =
    `Brand: ${crawl.brandName}\n` +
    `Website: ${crawl.baseUrl}\n\n` +
    `Image list (image_src values must come from this list or be empty):\n${imageList.length ? imageList.join('\n') : '(no images captured)'}\n\n` +
    `Crawled pages:\n${combinedText}`;

  let raw;
  let usedProvider;
  try {
    if (chosen === 'anthropic') {
      if (!anthropicKey) return { skipped: true, reason: 'Anthropic selected but no API key stored for this sandbox' };
      raw = await callAnthropic(anthropicKey, STAKEHOLDER_SYSTEM, userPrompt);
      usedProvider = 'anthropic';
    } else if (chosen === 'openai') {
      if (!openaiKey) return { skipped: true, reason: 'OpenAI selected but no API key stored for this sandbox' };
      raw = await callOpenAI(openaiKey, STAKEHOLDER_SYSTEM, userPrompt, { maxTokens: 4096 });
      usedProvider = 'openai';
    } else {
      raw = await callGemini(STAKEHOLDER_SYSTEM, userPrompt, { maxOutputTokens: 12000, jsonMode: false, allowTruncation: true });
      usedProvider = 'gemini';
    }
  } catch (e) {
    return { error: `${chosen} provider failed: ${String(e && e.message || e)}` };
  }

  try {
    const parsed = JSON.parse(stripJsonFences(raw));
    const list = Array.isArray(parsed && parsed.people) ? parsed.people : [];
    // Validate image_src against our image list to eliminate hallucinations.
    const allowedImages = new Set(imageList.map(s => s.split(' (alt:')[0]));
    const clean = list.map(p => ({
      ...p,
      image_src: (p.image_src && allowedImages.has(p.image_src)) ? p.image_src : '',
    }));
    return { provider: usedProvider, people: clean };
  } catch (_e) {
    return { provider: usedProvider, error: 'Model response was not valid JSON', raw: raw.slice(0, 4000) };
  }
}

const PERSONA_SYSTEM = `You are a customer research expert. Generate realistic customer personas for the given brand based on its website content.

Respond with valid JSON only, no other text. Use this exact structure:
{
  "personas": [
    {
      "name": "...",
      "age": 30,
      "location": "City, Country",
      "occupation": "...",
      "income_range": "...",
      "bio": "2-3 sentences",
      "goals": ["..."],
      "pain_points": ["..."],
      "behaviors": ["..."],
      "preferred_channels": ["Email", "SMS", "Push", "Social", "Web"],
      "brand_affinity": "Why they connect with this brand",
      "suggested_segments": ["segment names"]
    }
  ]
}

Rules:
- Generate exactly 6 personas.
- All personas must live in the specified country. Use culturally appropriate names, cities, income ranges, and behaviours.
- Make them diverse in age, income, life stage, and behaviours.
- Make them specific to this brand's target market and business type (B2C vs B2B).
- Each persona: 2-3 goals, 2-3 pain points, 2-3 behaviours, 2-4 preferred channels, 1-3 suggested segments.
- Keep each persona concise — short strings, no nested objects.`;

const CAMPAIGN_SYSTEM = `You are a digital marketing strategist. Analyse the provided website content to (a) detect marketing campaigns that are currently visible on the site, and (b) suggest additional demo campaigns that would be great for a presentation about this brand.

Respond with valid JSON only, no other text. Use this exact structure:
{
  "campaigns": [
    {
      "name": "...",
      "type": "Seasonal Campaign|Product Launch|Promotion|Service Promotion|Core Brand Platform|Awareness",
      "summary": "2-3 sentence description",
      "headlines": ["..."],
      "cta": "...",
      "time_context": "Active now|Upcoming|Year-round|Seasonal",
      "season": "",
      "channel": "Email|SMS|Push|Web|Social|Multi-channel",
      "source_urls": ["URLs on the site where evidence was found — only for detected campaigns"],
      "is_recommendation": false,
      "target_segments": ["segment names this campaign should target"]
    }
  ]
}

Rules:
- Detect 2-5 campaigns currently visible (is_recommendation: false). Only include ones with clear textual evidence from the crawled content. Populate source_urls with URLs where the evidence appeared.
- Suggest 3-4 additional demo campaigns (is_recommendation: true). source_urls should be empty for these.
- Each campaign needs at least 2 headlines and a CTA.
- target_segments: 1-3 short segment names this campaign would target.
- Keep strings short and avoid line breaks inside values.`;

const SEGMENT_SYSTEM = `You are an Adobe Real-Time CDP specialist. Generate audience segments for the given brand, designed for Real-Time CDP demo scenarios.

Respond with valid JSON only, no other text. Use this exact structure:
{
  "segments": [
    {
      "name": "...",
      "description": "2-3 sentences",
      "evaluation_type": "edge|streaming|batch",
      "criteria": ["rule 1", "rule 2"],
      "estimated_size": "5-10%",
      "suggested_campaigns": ["campaign name"],
      "use_cases": ["demo scenario description"],
      "qualified_personas": ["persona name that would qualify"]
    }
  ]
}

Evaluation types:
- edge: instant evaluation on Edge Network. Use for same-page personalisation and next-best-action (e.g. "Currently browsing product page").
- streaming: near real-time, within minutes. Use for event-driven triggers (e.g. "Added to cart in last 30 minutes").
- batch: evaluated every 24h. Use for historical patterns, LTV, complex calculations (e.g. "High-value customer (>£500 lifetime spend)").

Rules:
- Generate 8-10 segments total.
- Include a mix: 2-3 edge, 3-4 streaming, 3-4 batch.
- Make them specific to the brand's vertical and offerings.
- Each segment: 2-4 criteria, 1-2 suggested_campaigns, 1-2 use_cases.
- estimated_size should be a realistic percentage range like "5-10%" or "1-3%".
- qualified_personas must reference persona names from the provided list only; omit if none fit.
- suggested_campaigns should reference campaign names from the provided list when possible.
- Keep strings short, no line breaks inside values.`;

async function generateSegments(crawl, personasObj, campaignsObj, { provider, anthropicKey } = {}) {
  const chosen = (provider || process.env.BRAND_SCRAPER_PROVIDER || 'gemini').toLowerCase();

  const personaNames = (personasObj && Array.isArray(personasObj.personas))
    ? personasObj.personas.map(p => p.name).filter(Boolean) : [];
  const personaSummary = (personasObj && Array.isArray(personasObj.personas))
    ? personasObj.personas.map(p => `- ${p.name} (${p.occupation || '—'}${p.age ? ', ' + p.age : ''}): ${(p.bio || '').slice(0, 200)}`).join('\n')
    : '(no personas available)';

  const campaignSummary = (campaignsObj && Array.isArray(campaignsObj.campaigns))
    ? campaignsObj.campaigns.map(c => `- ${c.name} [${c.type || 'Campaign'}${c.is_recommendation ? ', recommended' : ', detected'}] — ${(c.summary || '').slice(0, 200)}`).join('\n')
    : '(no campaigns available)';

  const combinedText = crawl.pages.map(p =>
    `URL: ${p.url}\nTitle: ${p.title}\n${(p.text || '').slice(0, 800)}`
  ).join('\n\n---\n\n').slice(0, 6000);

  const userPrompt =
    `Brand: ${crawl.brandName}\n` +
    `Website: ${crawl.baseUrl}\n\n` +
    `Personas available (qualified_personas must draw from these names only):\n${personaSummary}\n\n` +
    `Campaigns available (suggested_campaigns should reference these names when relevant):\n${campaignSummary}\n\n` +
    `Website content:\n${combinedText}` +
    (personaNames.length ? `\n\nValid persona names: ${personaNames.join(', ')}` : '');

  let raw;
  let usedProvider;
  try {
    if (chosen === 'anthropic') {
      if (!anthropicKey) return { skipped: true, reason: 'Anthropic selected but no API key stored for this sandbox' };
      raw = await callAnthropic(anthropicKey, SEGMENT_SYSTEM, userPrompt);
      usedProvider = 'anthropic';
    } else if (chosen === 'openai') {
      if (!openaiKey) return { skipped: true, reason: 'OpenAI selected but no API key stored for this sandbox' };
      raw = await callOpenAI(openaiKey, SEGMENT_SYSTEM, userPrompt, { maxTokens: 4096 });
      usedProvider = 'openai';
    } else {
      raw = await callGemini(SEGMENT_SYSTEM, userPrompt, { maxOutputTokens: 12000, jsonMode: false, allowTruncation: true });
      usedProvider = 'gemini';
    }
  } catch (e) {
    return { error: `${chosen} provider failed: ${String(e && e.message || e)}` };
  }

  try {
    const parsed = JSON.parse(stripJsonFences(raw));
    const list = Array.isArray(parsed && parsed.segments) ? parsed.segments : [];
    return { provider: usedProvider, segments: list };
  } catch (_e) {
    return { provider: usedProvider, error: 'Model response was not valid JSON', raw: raw.slice(0, 4000) };
  }
}

async function generateCampaigns(crawl, { provider, anthropicKey, openaiKey } = {}) {
  const chosen = (provider || process.env.BRAND_SCRAPER_PROVIDER || 'gemini').toLowerCase();

  const combinedText = crawl.pages.map(p =>
    `URL: ${p.url}\nTitle: ${p.title}\nDescription: ${(p.description || '').slice(0, 200)}\n${(p.text || '').slice(0, 1500)}`
  ).join('\n\n---\n\n').slice(0, 12000);

  const userPrompt =
    `Brand: ${crawl.brandName}\n` +
    `Website: ${crawl.baseUrl}\n\n` +
    `Website content:\n${combinedText}`;

  let raw;
  let usedProvider;
  try {
    if (chosen === 'anthropic') {
      if (!anthropicKey) return { skipped: true, reason: 'Anthropic selected but no API key stored for this sandbox' };
      raw = await callAnthropic(anthropicKey, CAMPAIGN_SYSTEM, userPrompt);
      usedProvider = 'anthropic';
    } else if (chosen === 'openai') {
      if (!openaiKey) return { skipped: true, reason: 'OpenAI selected but no API key stored for this sandbox' };
      raw = await callOpenAI(openaiKey, CAMPAIGN_SYSTEM, userPrompt, { maxTokens: 4096 });
      usedProvider = 'openai';
    } else {
      raw = await callGemini(CAMPAIGN_SYSTEM, userPrompt, { maxOutputTokens: 12000, jsonMode: false, allowTruncation: true });
      usedProvider = 'gemini';
    }
  } catch (e) {
    return { error: `${chosen} provider failed: ${String(e && e.message || e)}` };
  }

  try {
    const parsed = JSON.parse(stripJsonFences(raw));
    const list = Array.isArray(parsed && parsed.campaigns) ? parsed.campaigns : [];
    return { provider: usedProvider, campaigns: list };
  } catch (_e) {
    return { provider: usedProvider, error: 'Model response was not valid JSON', raw: raw.slice(0, 4000) };
  }
}

async function generatePersonas(crawl, analysis, { country, businessType }, { provider, anthropicKey, openaiKey } = {}) {
  const chosen = (provider || process.env.BRAND_SCRAPER_PROVIDER || 'gemini').toLowerCase();

  const aboutLine = (analysis && !analysis.skipped && !analysis.error && analysis.about) ? analysis.about : '';
  const combinedText = crawl.pages.map(p =>
    `URL: ${p.url}\nTitle: ${p.title}\n${(p.description || '').slice(0, 200)}\n${(p.text || '').slice(0, 1200)}`
  ).join('\n\n---\n\n').slice(0, 8000);

  const userPrompt =
    `Brand: ${crawl.brandName}\n` +
    `Website: ${crawl.baseUrl}\n` +
    `Business type: ${(businessType || 'b2c').toUpperCase()}\n` +
    `Persona country: ${country || 'United Kingdom'}\n` +
    (aboutLine ? `About: ${aboutLine}\n` : '') +
    `\nWebsite content:\n${combinedText}`;

  let raw;
  let usedProvider;
  try {
    if (chosen === 'anthropic') {
      if (!anthropicKey) return { skipped: true, reason: 'Anthropic selected but no API key stored for this sandbox' };
      raw = await callAnthropic(anthropicKey, PERSONA_SYSTEM, userPrompt);
      usedProvider = 'anthropic';
    } else if (chosen === 'openai') {
      if (!openaiKey) return { skipped: true, reason: 'OpenAI selected but no API key stored for this sandbox' };
      raw = await callOpenAI(openaiKey, PERSONA_SYSTEM, userPrompt, { maxTokens: 4096 });
      usedProvider = 'openai';
    } else {
      raw = await callGemini(PERSONA_SYSTEM, userPrompt, { maxOutputTokens: 16384, jsonMode: false, allowTruncation: true });
      usedProvider = 'gemini';
    }
  } catch (e) {
    return { error: `${chosen} provider failed: ${String(e && e.message || e)}` };
  }

  try {
    const parsed = JSON.parse(stripJsonFences(raw));
    const list = Array.isArray(parsed && parsed.personas) ? parsed.personas : [];
    return { provider: usedProvider, personas: list };
  } catch (_e) {
    return { provider: usedProvider, error: 'Model response was not valid JSON', raw: raw.slice(0, 4000) };
  }
}

async function analyseBrand(crawl, { provider, anthropicKey, openaiKey } = {}) {
  const chosen = (provider || process.env.BRAND_SCRAPER_PROVIDER || 'gemini').toLowerCase();

  const combinedText = crawl.pages.map(p =>
    `URL: ${p.url}\nTitle: ${p.title}\nDescription: ${p.description}\n\n${p.text}`
  ).join('\n\n---\n\n').slice(0, 15000);

  const userPrompt = `Analyse this brand and generate brand guidelines.\n\nBrand: ${crawl.brandName}\nWebsite URL: ${crawl.baseUrl}\n\nWebsite Content:\n${combinedText}`;

  let raw;
  let usedProvider;
  try {
    if (chosen === 'anthropic') {
      if (!anthropicKey) return { skipped: true, reason: 'Anthropic selected but no API key stored for this sandbox' };
      raw = await callAnthropic(anthropicKey, BRAND_ANALYSIS_SYSTEM, userPrompt);
      usedProvider = 'anthropic';
    } else if (chosen === 'openai') {
      if (!openaiKey) return { skipped: true, reason: 'OpenAI selected but no API key stored for this sandbox' };
      raw = await callOpenAI(openaiKey, BRAND_ANALYSIS_SYSTEM, userPrompt);
      usedProvider = 'openai';
    } else {
      raw = await callGemini(BRAND_ANALYSIS_SYSTEM, userPrompt, { allowTruncation: true });
      usedProvider = 'gemini';
    }
  } catch (e) {
    return { error: `${chosen} provider failed: ${String(e && e.message || e)}` };
  }

  try {
    const parsed = JSON.parse(stripJsonFences(raw));
    return { provider: usedProvider, ...parsed };
  } catch (_e) {
    return { provider: usedProvider, error: 'Model response was not valid JSON', raw: raw.slice(0, 4000) };
  }
}

/** Brand guidelines JSON has usable prose (not only provider metadata). */
function analysisHasSubstance(a) {
  if (!a || typeof a !== 'object') return false;
  if (a.error || a.skipped) return false;
  const about = String(a.about || '').trim();
  if (about.length >= 40) return true;
  const mission = String(a.mission_statement || a.missionStatement || '').trim();
  if (mission.length >= 25) return true;
  const summary = String(a.brand_summary || a.executive_summary || '').trim();
  if (summary.length >= 40) return true;
  if (a.brand_voice && typeof a.brand_voice === 'object' && Object.keys(a.brand_voice).length) return true;
  if (a.brand_personality && typeof a.brand_personality === 'object' && Object.keys(a.brand_personality).length) return true;
  if (Array.isArray(a.key_messages) && a.key_messages.length) return true;
  return false;
}

function industryInfoHasSubstance(info) {
  if (!info || typeof info !== 'object') return false;
  if (info.error || info.skipped) return false;
  return String(info.industry || '').trim().length > 0;
}

function mergeScrapeRecords(existing, fresh) {
  if (!existing || !existing.crawlSummary) return fresh;
  const out = { ...fresh };
  const e = existing;
  const f = fresh;

  // Merge crawl summary
  const pagesByUrl = new Map();
  for (const p of (e.crawlSummary && e.crawlSummary.pages) || []) pagesByUrl.set(p.url, p);
  for (const p of (f.crawlSummary && f.crawlSummary.pages) || []) pagesByUrl.set(p.url, p); // fresh wins

  const eAssets = (e.crawlSummary && e.crawlSummary.assets) || {};
  const fAssets = (f.crawlSummary && f.crawlSummary.assets) || {};
  const mergeByKey = (arrA, arrB, key) => {
    const map = new Map();
    for (const v of arrA || []) map.set(key(v), v);
    for (const v of arrB || []) map.set(key(v), v);
    return Array.from(map.values());
  };
  const mergeCounts = (arrA, arrB, limit) => {
    const counts = new Map();
    for (const v of arrA || []) counts.set(v.value, (counts.get(v.value) || 0) + (v.count || 1));
    for (const v of arrB || []) counts.set(v.value, (counts.get(v.value) || 0) + (v.count || 1));
    return Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, limit)
      .map(([value, count]) => ({ value, count }));
  };

  const mergedPages = Array.from(pagesByUrl.values());
  const mergedTagAuditSummary = tagAudit.summarizeAcrossPages(mergedPages) || null;

  out.crawlSummary = {
    pagesScraped: mergedPages.length,
    totalDiscovered: Math.max((e.crawlSummary && e.crawlSummary.totalDiscovered) || 0, (f.crawlSummary && f.crawlSummary.totalDiscovered) || 0),
    pages: mergedPages,
    tagAuditSummary: mergedTagAuditSummary,
    assets: {
      images: mergeByKey(eAssets.images, fAssets.images, x => x.src).slice(0, 120),
      favicons: mergeByKey(eAssets.favicons, fAssets.favicons, x => x.href),
      ogImages: Array.from(new Set([...(eAssets.ogImages || []), ...(fAssets.ogImages || [])])),
      colours: mergeCounts(eAssets.colours, fAssets.colours, 16),
      fonts: mergeCounts(eAssets.fonts, fAssets.fonts, 8),
    },
  };

  // Analysis: prefer fresh when it has substance; otherwise keep existing so
  // a weaker re-run does not wipe a good prior append baseline.
  if (analysisHasSubstance(f.analysis)) {
    out.analysis = f.analysis;
    out.analysisError = f.analysisError || null;
  } else if (analysisHasSubstance(e.analysis)) {
    out.analysis = e.analysis;
    out.analysisError = f.analysisError != null && f.analysisError !== ''
      ? f.analysisError
      : (e.analysisError || null);
  } else {
    out.analysis = f.analysis || e.analysis || null;
    out.analysisError = f.analysisError || null;
  }

  if (industryInfoHasSubstance(f.industryInfo)) {
    out.industryInfo = f.industryInfo;
  } else if (industryInfoHasSubstance(e.industryInfo)) {
    out.industryInfo = e.industryInfo;
  } else {
    out.industryInfo = f.industryInfo || e.industryInfo || null;
  }

  if (f.customerName) out.customerName = f.customerName;
  else if (e.customerName) out.customerName = e.customerName;

  if (f.customerLogo) out.customerLogo = f.customerLogo;
  else if (e.customerLogo) out.customerLogo = e.customerLogo;

  // Personas: union by name. Growing library across appends.
  const personaMap = new Map();
  const ePs = (e.personas && Array.isArray(e.personas.personas)) ? e.personas.personas : [];
  const fPs = (f.personas && Array.isArray(f.personas.personas)) ? f.personas.personas : [];
  for (const p of ePs) if (p && p.name) personaMap.set(p.name.toLowerCase(), p);
  for (const p of fPs) if (p && p.name) personaMap.set(p.name.toLowerCase(), p); // fresh wins on same name
  out.personas = {
    provider: (f.personas && f.personas.provider) || (e.personas && e.personas.provider) || null,
    personas: Array.from(personaMap.values()),
  };
  out.personasError = f.personasError || null;

  // Campaigns: union by (name + is_recommendation flag). Fresh wins on collision.
  const campaignMap = new Map();
  const eCs = (e.campaigns && Array.isArray(e.campaigns.campaigns)) ? e.campaigns.campaigns : [];
  const fCs = (f.campaigns && Array.isArray(f.campaigns.campaigns)) ? f.campaigns.campaigns : [];
  const cKey = (c) => (c && c.name ? c.name.toLowerCase() : '') + '|' + (c && c.is_recommendation ? 'r' : 'd');
  for (const c of eCs) if (c && c.name) campaignMap.set(cKey(c), c);
  for (const c of fCs) if (c && c.name) campaignMap.set(cKey(c), c);
  out.campaigns = {
    provider: (f.campaigns && f.campaigns.provider) || (e.campaigns && e.campaigns.provider) || null,
    campaigns: Array.from(campaignMap.values()),
  };
  out.campaignsError = f.campaignsError || null;

  // Segments: union by name. Keep growing across appends.
  const segMap = new Map();
  const eSs = (e.segments && Array.isArray(e.segments.segments)) ? e.segments.segments : [];
  const fSs = (f.segments && Array.isArray(f.segments.segments)) ? f.segments.segments : [];
  for (const s of eSs) if (s && s.name) segMap.set(s.name.toLowerCase(), s);
  for (const s of fSs) if (s && s.name) segMap.set(s.name.toLowerCase(), s);
  out.segments = {
    provider: (f.segments && f.segments.provider) || (e.segments && e.segments.provider) || null,
    segments: Array.from(segMap.values()),
  };
  out.segmentsError = f.segmentsError || null;

  // Stakeholders: union by name (case-insensitive). Fresh wins on collision.
  const peopleMap = new Map();
  const ePe = (e.stakeholders && Array.isArray(e.stakeholders.people)) ? e.stakeholders.people : [];
  const fPe = (f.stakeholders && Array.isArray(f.stakeholders.people)) ? f.stakeholders.people : [];
  for (const p of ePe) if (p && p.name) peopleMap.set(p.name.toLowerCase(), p);
  for (const p of fPe) if (p && p.name) peopleMap.set(p.name.toLowerCase(), p);
  out.stakeholders = {
    provider: (f.stakeholders && f.stakeholders.provider) || (e.stakeholders && e.stakeholders.provider) || null,
    people: Array.from(peopleMap.values()),
  };
  out.stakeholdersError = f.stakeholdersError || null;

  // Pass through identity fields
  out.brandName = f.brandName || e.brandName;
  out.url = f.url || e.url;
  out.baseUrl = f.baseUrl || e.baseUrl;
  out.businessType = f.businessType || e.businessType;
  out.country = f.country || e.country;
  out.industry = f.industry || e.industry || '';
  if (!String(out.industry || '').trim() && String(e.industry || '').trim()) {
    out.industry = e.industry;
  }
  out.lastExport = f.lastExport !== undefined ? f.lastExport : (e.lastExport || null);
  return out;
}

function resolveSandbox(req) {
  const body = (req.body && typeof req.body === 'object') ? req.body : {};
  const fromBody = String(body.sandbox || '').trim();
  if (fromBody) return fromBody;
  const fromQuery = String((req.query && req.query.sandbox) || '').trim();
  return fromQuery;
}

function safeSlug(v) {
  return String(v || '').trim().toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 64);
}

function safeUid(v) {
  return String(v || '').trim().toLowerCase().replace(/[^a-z0-9_-]+/g, '_').slice(0, 64);
}

async function resolveScope(req) {
  const body = (req.body && typeof req.body === 'object') ? req.body : {};
  const scopeType = String(body.scopeType || (req.query && req.query.scopeType) || '').trim().toLowerCase();
  const scopeId = String(body.scopeId || (req.query && req.query.scopeId) || '').trim();

  if (scopeType === 'workspace') {
    const slug = safeSlug(scopeId);
    if (!slug) return { ok: false, status: 400, error: 'scopeId is required for workspace scope' };
    const uid = await labUserSandboxStore.verifyIdTokenFromRequest(req);
    if (!uid) return { ok: false, status: 401, error: 'Workspace mode requires Firebase Auth (anonymous sign-in is enough).' };
    const uidSlug = safeUid(uid);
    return {
      ok: true,
      scopeType: 'workspace',
      scopeId: slug,
      storageScope: 'workspace_' + uidSlug + '__' + slug,
      responseScope: { scopeType: 'workspace', scopeId: slug },
    };
  }

  const sandbox = resolveSandbox(req);
  if (!sandbox) return { ok: false, status: 400, error: 'sandbox is required' };
  return {
    ok: true,
    scopeType: 'sandbox',
    scopeId: sandbox,
    storageScope: sandbox,
    responseScope: { scopeType: 'sandbox', scopeId: sandbox, sandbox: sandbox },
  };
}

function analyzePipelineLog(scrapeId, phase, extra = {}) {
  console.log(JSON.stringify({
    src: 'brandScraper.analyze',
    scrapeId: String(scrapeId || ''),
    phase,
    ms: typeof extra.ms === 'number' ? extra.ms : undefined,
    sandbox: extra.sandbox,
    buildPhase: extra.buildPhase,
    t: new Date().toISOString(),
  }));
}

async function touchBuildPhase(sandbox, scrapeId, buildPhase, buildPhaseDetail, opts = {}) {
  analyzePipelineLog(scrapeId, 'build_phase', {
    sandbox,
    buildPhase,
    buildPhaseDetail: buildPhaseDetail ? String(buildPhaseDetail).slice(0, 120) : undefined,
    resetRunClock: opts.resetRunClock === true,
    demoSession: opts.demoSession === true,
  });
  await brandScrapeStore.patchScrapeBuildPhase(sandbox, scrapeId, {
    buildPhase,
    buildPhaseDetail,
    resetRunClock: opts.resetRunClock === true,
    demoSession: opts.demoSession === true,
  }).catch((e) => {
    console.warn('[brandScraper] patch buildPhase failed', scrapeId, buildPhase, String((e && e.message) || e));
  });
}

/**
 * When demo website is requested, run all analysis steps first, checkpoint, then start a fresh
 * demo-build session (run clock reset) so stale cleanup and UI timers treat upload build separately.
 */
async function beginDemoBuildSession(sandbox, scrapeId, recordToPersist, { runSteps, skipCheckpoint = false } = {}) {
  recordToPersist.demoGenerationStatus = 'pending';
  if (!skipCheckpoint) {
    try {
      await brandScrapeStore.saveScrape(sandbox, recordToPersist, {
        checkpoint: true,
        buildPhase: 'prep',
        buildPhaseDetail: 'Analysis complete — starting demo build session',
      });
      if (runSteps) {
        runSteps.push(runStepOk('checkpoint_prep', 'Analysis checkpoint saved', 'Guidelines and uploads preserved before demo build'));
      }
    } catch (e) {
      console.warn('[brandScraper] pre-demo checkpoint failed', scrapeId, String((e && e.message) || e));
      if (runSteps) {
        runSteps.push(runStepFailed('checkpoint_prep', 'Pre-demo checkpoint', String((e && e.message) || e).slice(0, 300)));
      }
    }
  }
  await touchBuildPhase(
    sandbox,
    scrapeId,
    'demo',
    'Demo build session started — using saved upload files',
    { resetRunClock: true, demoSession: true },
  );
  analyzePipelineLog(scrapeId, 'demo_session_start', { sandbox });
}

function demoBuildDispatchUrl() {
  return `${BRAND_SCRAPER_LAB_ORIGIN}/api/brand-scraper/demo-build`;
}

function buildDemoBuildDispatchBody({ sandbox, scrapeId, body }) {
  return {
    mode: 'demo_build',
    existingScrapeId: scrapeId,
    sandbox,
    async: true,
    regenerateDemoWebsite: body.regenerateDemoWebsite === true,
    overwriteDemoWebsite: body.overwriteDemoWebsite === true,
    customerName: body.customerName || null,
    labOwnerHandle: body.labOwnerHandle || body.demoNavOwnerHandle || null,
    recipe: body.recipe || null,
  };
}

async function dispatchAsyncDemoBuild({ sandbox, scrapeId, body }) {
  const url = demoBuildDispatchUrl();
  const payload = buildDemoBuildDispatchBody({ sandbox, scrapeId, body });
  analyzePipelineLog(scrapeId, 'demo_dispatch', { sandbox, url });
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(45000),
  });
  const data = await res.json().catch(() => ({}));
  if (res.status !== 202 && !res.ok) {
    throw new Error(data.error || `Demo build dispatch failed (HTTP ${res.status})`);
  }
  return data;
}

async function runDemoWebsitePhase({
  sandbox,
  scrapeId,
  recordToPersist,
  body,
  url,
  uploadEntries,
  runSteps,
  skipDemoCheckpoint = false,
}) {
  await beginDemoBuildSession(sandbox, scrapeId, recordToPersist, { runSteps, skipCheckpoint: skipDemoCheckpoint });
  runSteps.push(runStepOk('demo_request', 'Demo website requested', 'Dedicated demo build worker'));
  const demoHeartbeatMs = 15000;
  let demoHeartbeatTimer = null;
  let lastDemoProgressDetail = 'Building Profile Viewer site clone from upload';
  const reportDemoProgress = (detail) => {
    if (detail) lastDemoProgressDetail = String(detail);
    touchBuildPhase(sandbox, scrapeId, 'demo', lastDemoProgressDetail)
      .catch(() => {});
  };
  try {
    demoHeartbeatTimer = setInterval(() => {
      reportDemoProgress(lastDemoProgressDetail);
    }, demoHeartbeatMs);
    const pvDemoMod = require('./brandScraperProfileViewerDemo');
    const fileSlug = pvDemoMod.normalizeFileSlug(
      body.customerName || recordToPersist.customerName || recordToPersist.brandName || url,
    );
    const existingDemoPv = await pvDemoMod.detectExistingProfileViewerDemo(fileSlug);
    if (existingDemoPv && !body.regenerateDemoWebsite && !body.overwriteDemoWebsite) {
      runSteps.push(runStepOk('demo_reuse', 'Existing demo website detected', `Reusing /profile-viewer/${fileSlug}-demo.html`));
    }
    const demoResult = await demoWebsite.generateDemoWebsite(recordToPersist, {
      enabled: true,
      customerName: body.customerName || recordToPersist.customerName || recordToPersist.brandName || url,
      overwrite: body.regenerateDemoWebsite === true || body.overwriteDemoWebsite === true,
      regenerate: body.regenerateDemoWebsite === true,
      uploadEntries: uploadEntries || [],
      sandbox,
      scrapeId: recordToPersist.scrapeId || scrapeId,
      labOwnerHandle: body.labOwnerHandle || body.demoNavOwnerHandle || null,
      recipe: body.recipe || null,
      onProgress: reportDemoProgress,
    });
    recordToPersist.demoWebsite = demoResult;
    recordToPersist.demoGenerationStatus = demoResult.demoGenerationStatus || demoResult.status || 'not_requested';
    if (demoResult.assetSummary && demoResult.assetSummary.message) {
      runSteps.push(runStepOk('demo_assets', 'Uploaded asset resolution', demoResult.assetSummary.message));
    }
    if (demoResult.status === 'reused' || demoResult.demoGenerationStatus === 'reused') {
      runSteps.push(runStepOk('demo_status', 'Demo website reused', demoResult.path || ''));
    } else if (demoResult.demoGenerationStatus === 'created' || demoResult.demoGenerationStatus === 'regenerated') {
      runSteps.push(runStepOk('demo_status', 'Demo website generated', demoResult.path || ''));
      runSteps.push(runStepOk('demo_modules', 'Profile modules added', 'Environment panel + profile viewer'));
    } else if (demoResult.demoGenerationStatus === 'partial') {
      runSteps.push(runStepOk('demo_status', 'Partial demo website generated', demoResult.path || ''));
    } else if (demoResult.demoGenerationStatus === 'failed') {
      runSteps.push(runStepFailed('demo_status', 'Demo website generation', demoResult.error || 'failed'));
    }
  } catch (e) {
    recordToPersist.demoWebsite = {
      enabled: true,
      status: 'failed',
      demoGenerationStatus: 'failed',
      error: String((e && e.message) || e),
    };
    recordToPersist.demoGenerationStatus = 'failed';
    runSteps.push(runStepFailed('demo_status', 'Demo website generation', String((e && e.message) || e).slice(0, 300)));
  } finally {
    if (demoHeartbeatTimer) clearInterval(demoHeartbeatTimer);
  }
  return recordToPersist;
}

async function executeDemoBuildPipeline({
  sandbox,
  body,
  runScrapeId,
  started,
}) {
  const scrapeId = String(runScrapeId || body.existingScrapeId || '').trim();
  if (!scrapeId) {
    return { status: 400, payload: { error: 'existingScrapeId is required for demo build' } };
  }
  analyzePipelineLog(scrapeId, 'demo_build_start', { sandbox });
  let record = null;
  try {
    record = await brandScrapeStore.getScrape(sandbox, scrapeId);
  } catch (e) {
    const msg = 'Could not load scrape: ' + String((e && e.message) || e);
    await brandScrapeStore.markScrapeFailed(sandbox, scrapeId, {
      error: msg,
      steps: [runStepFailed('load', 'Load scrape for demo build', msg)],
    }).catch(() => {});
    return { status: 404, payload: { error: msg, scrapeId } };
  }
  if (!record) {
    const msg = 'Scrape not found for demo build';
    await brandScrapeStore.markScrapeFailed(sandbox, scrapeId, {
      error: msg,
      steps: [runStepFailed('load', 'Load scrape for demo build', msg)],
    }).catch(() => {});
    return { status: 404, payload: { error: msg, scrapeId } };
  }

  const url = body.url || record.url || record.baseUrl || '';
  const runSteps = Array.isArray(record.runSteps) ? [...record.runSteps] : [];
  let recordToPersist = { ...record, scrapeId };

  await touchBuildPhase(
    sandbox,
    scrapeId,
    'demo',
    'Demo build worker started — using saved analysis and upload bundle',
    { resetRunClock: true, demoSession: true },
  );

  recordToPersist = await runDemoWebsitePhase({
    sandbox,
    scrapeId,
    recordToPersist,
    body,
    url,
    uploadEntries: [],
    runSteps,
    skipDemoCheckpoint: true,
  });

  await touchBuildPhase(sandbox, scrapeId, 'persist', 'Saving demo build result');
  let saved = null;
  let persistError = null;
  try {
    saved = await brandScrapeStore.saveScrape(sandbox, recordToPersist, {
      buildPhase: 'complete',
      runSteps,
    });
  } catch (e) {
    persistError = String((e && e.message) || e);
    await brandScrapeStore.markScrapeFailed(sandbox, scrapeId, {
      error: persistError,
      steps: [...runSteps, runStepFailed('persist', 'Save demo build result', persistError)],
    }).catch(() => {});
    return { status: 500, payload: { error: persistError, scrapeId } };
  }

  analyzePipelineLog(scrapeId, 'demo_build_done', { sandbox, ms: Date.now() - started });
  return {
    status: 200,
    payload: {
      scrapeId,
      sandbox,
      demoBuild: true,
      persistError,
      demoWebsite: (saved && saved.demoWebsite) || recordToPersist.demoWebsite || null,
      demoGenerationStatus: (saved && saved.demoGenerationStatus) || recordToPersist.demoGenerationStatus || 'not_requested',
      elapsedMs: Date.now() - started,
    },
  };
}

async function handleDemoBuild(req, res) {
  if (req.method === 'OPTIONS') { res.status(204).end(); return; }
  if (req.method !== 'POST') { res.status(405).json({ error: 'Method not allowed' }); return; }

  const body = (req.body && typeof req.body === 'object') ? req.body : {};
  const scope = await resolveScope(req);
  if (!scope.ok) { res.status(scope.status).json({ error: scope.error }); return; }
  const sandbox = body.sandbox || scope.storageScope;
  const scrapeId = String(body.existingScrapeId || '').trim();
  if (!scrapeId) {
    res.status(400).json({ error: 'existingScrapeId is required' });
    return;
  }

  const started = Date.now();
  res.set('X-Brand-Scrape-Id', scrapeId);

  const useAsync = body.async !== false && body.sync !== true;
  if (useAsync) {
    res.status(202).json({
      accepted: true,
      async: true,
      mode: 'demo_build',
      scrapeId,
      sandbox: scope.scopeId,
    });
    try {
      const out = await executeDemoBuildPipeline({
        sandbox,
        body,
        runScrapeId: scrapeId,
        started,
      });
      if (out.status !== 200) {
        analyzePipelineLog(scrapeId, 'demo_build_terminal', { sandbox, httpStatus: out.status });
      }
    } catch (e) {
      const msg = String((e && e.message) || e);
      analyzePipelineLog(scrapeId, 'demo_build_throw', { sandbox });
      await brandScrapeStore.markScrapeFailed(sandbox, scrapeId, {
        error: msg,
        steps: [{ id: 'demo_build', label: 'Demo build worker', status: 'failed', detail: msg.slice(0, 500) }],
      }).catch(() => {});
    }
    return;
  }

  try {
    const out = await executeDemoBuildPipeline({
      sandbox,
      body,
      runScrapeId: scrapeId,
      started,
    });
    out.payload.sandbox = scope.scopeId;
    res.status(out.status).json(out.payload);
  } catch (e) {
    res.status(500).json({ error: String((e && e.message) || e) });
  }
}

async function runCompetitorAnalysisPhase({
  sandbox,
  scrapeId,
  recordToPersist,
  competitorMode,
  runSteps,
}) {
  await touchBuildPhase(sandbox, scrapeId, 'competitor', 'Competitor analysis & LLM demo config');
  try {
    if (competitorMode === 'skipped') {
      recordToPersist.llmDemoConfig = {
        skipped: true,
        reason: 'Competitor analysis needs either accessible website content or uploaded HTML.',
        competitorMode: 'skipped',
      };
      runSteps.push(runStepSkipped('llmDemoConfig', 'Competitor analysis', recordToPersist.llmDemoConfig.reason));
    } else {
      recordToPersist.llmDemoConfig = await llmDemoPersonalizeService.buildLlmDemoConfigForRecord(recordToPersist, {
        partialMode: competitorMode === 'partial',
      });
      recordToPersist.llmDemoConfig.competitorMode = competitorMode;
      if (competitorMode === 'partial') {
        recordToPersist.llmDemoConfig.partial = true;
        runSteps.push(runStepOk('llmDemoConfig', 'Competitor analysis (partial)', 'Grounded in partial crawl/upload content'));
      } else {
        runSteps.push(runStepOk('llmDemoConfig', 'Competitor analysis', 'Completed'));
      }
    }
  } catch (e) {
    console.warn('[brandScraperAnalyze] llmDemoConfig build failed', {
      sandbox,
      scrapeId: recordToPersist.scrapeId || scrapeId,
      error: String((e && e.message) || e),
    });
    runSteps.push(runStepFailed('llmDemoConfig', 'Competitor analysis', String((e && e.message) || e).slice(0, 300)));
  }
  return recordToPersist;
}

function runStepOk(id, label, detail) {
  const d = detail != null ? String(detail).slice(0, 500) : null;
  return { id, label, status: 'ok', detail: d || null };
}

function runStepFailed(id, label, detail) {
  return { id, label, status: 'failed', detail: String(detail || '').slice(0, 600) };
}

function runStepSkipped(id, label, detail) {
  return { id, label, status: 'skipped', detail: detail != null ? String(detail).slice(0, 400) : null };
}

function runStepFromLlm(id, label, result) {
  if (!result) return runStepOk(id, label, null);
  if (result.skipped) return runStepSkipped(id, label, result.reason || 'skipped');
  if (result.error) return runStepFailed(id, label, result.error);
  return runStepOk(id, label, null);
}

/** Reconstruct a crawl-shaped object from a persisted scrape record (for analyse-only re-runs). */
/**
 * Live crawl + optional uploaded HTML fallback/primary merge.
 * 403 / blocked pages are warnings — fatal only when no usable content exists.
 */
async function resolveCrawlWithFallbacks({
  url,
  body,
  wantJs,
  maxPages,
  wantTagAudit,
  crawlDeadlineMs,
  runSteps,
  crawlRunner = runCrawlWithRetries,
}) {
  const uploadPayload = body.uploadedHtml || body.uploadedFiles || null;
  const requestedUploadOnly = body.uploadOnly === true
    || body.crawlMode === 'upload_only'
    || (uploadPayload && uploadPayload.uploadOnly === true);
  // A supplied archive is authoritative. Never run network discovery first and
  // then use its larger manifest to expand an uploaded capture.
  const uploadOnly = requestedUploadOnly || !!uploadPayload;

  let liveCrawl = uploadedHtml.emptyCrawl(url, inferBrandNameFromUrl(url));
  let uploadedResult = { pages: [], summary: null, fallbackSources: [], assetPaths: [], uploadEntries: [] };

  if (uploadPayload) {
    uploadedResult = await uploadedHtml.parseUploadedPayload(uploadPayload, {
      baseUrl: normaliseUrl(url),
      runTagAudit: wantTagAudit,
    });
    if (uploadedResult.summary && uploadedResult.summary.validHtmlFiles > 0) {
      runSteps.push(runStepOk(
        'upload_html',
        'Authoritative uploaded capture',
        `${uploadedResult.summary.validHtmlFiles} HTML file(s) parsed · no live discovery crawl`,
      ));
    } else {
      runSteps.push(runStepSkipped('upload_html', 'Uploaded HTML', 'No valid HTML files in upload'));
    }
  }

  if (!uploadOnly) {
    runSteps.push(runStepOk('crawl_live', 'Live crawl started', wantJs ? 'JS renderer' : 'fetch'));
    try {
      liveCrawl = await crawlRunner(url, { wantJs, maxPages, wantTagAudit, crawlDeadlineMs });
    } catch (e) {
      const msg = 'Crawler failed: ' + String((e && e.message) || e);
      liveCrawl = uploadedHtml.emptyCrawl(url, inferBrandNameFromUrl(url));
      liveCrawl.failures.push({
        url,
        status: 0,
        reason: 'network',
        error: msg,
      });
    }
    const liveCount = (liveCrawl.pages && liveCrawl.pages.length) || 0;
    const blockedLive = uploadedHtml.buildBlockedPages(liveCrawl.failures || []);
    if (liveCount > 0) {
      runSteps.push(runStepOk('crawl', 'Pages successfully scraped', `${liveCount} page(s)`));
    }
    if (blockedLive.length > 0) {
      runSteps.push(runStepOk(
        'crawl_blocked',
        'Pages blocked',
        `Live scrape returned 403/blocked for ${blockedLive.length} page(s). Continuing with accessible content.`,
      ));
    }
  } else {
    runSteps.push(runStepSkipped('crawl_live', 'Live discovery crawl', 'Upload supplied — archive references are authoritative'));
  }

  const shouldUseUpload = uploadOnly && uploadedResult.pages.length > 0;

  const merged = uploadedHtml.mergeCrawlSources(
    liveCrawl,
    shouldUseUpload ? uploadedResult.pages : [],
    { aggregateAssets },
  );

  if (merged.pages.length) {
    merged.assets = aggregateAssets(merged.pages);
    if (uploadOnly) {
      merged.engine = 'upload';
      merged._crawlEngineUsed = 'upload';
      merged.totalDiscovered = merged.pages.length;
    }
    if (wantTagAudit) merged.tagAuditSummary = tagAudit.summarizeAcrossPages(merged.pages);
    for (const p of merged.pages) {
      if (!p.sourceType) p.sourceType = 'live_url';
    }
    runSteps.push(runStepOk('dedupe', 'Source deduplication complete', `${merged.pages.length} unique page(s)`));
  }

  const fallbackUsed = shouldUseUpload && uploadedResult.pages.length > 0;
  const blockedPages = uploadedHtml.buildBlockedPages(liveCrawl.failures || [], { fallbackUsed });

  const uploadedEntries = uploadedResult.uploadEntries || [];
  const liveCapturePage = merged.pages.find((page) => page && page.sourceType === 'live_url'
    && typeof page.capturedHtml === 'string' && page.capturedHtml.trim());
  const liveCaptureEntries = liveCapturePage ? [{
    name: 'index.html',
    content: Buffer.from(liveCapturePage.capturedHtml, 'utf8'),
    isHtml: true,
    sourceType: 'live_capture',
  }] : [];
  const captureEntries = uploadedEntries.length ? uploadedEntries : liveCaptureEntries;

  return {
    crawl: merged,
    blockedPages,
    fallbackSources: uploadedResult.fallbackSources || [],
    uploadedHtmlSummary: uploadedResult.summary,
    uploadEntries: captureEntries,
    captureSource: uploadedEntries.length ? 'uploaded_html' : (liveCaptureEntries.length ? 'live_capture' : null),
    uploadOnly,
    fallbackUsed,
    livePageCount: merged._livePageCount || 0,
    uploadedPageCount: merged._uploadedPageCount || 0,
  };
}

function crawlObjectFromStoredRecord(record) {
  const cs = record.crawlSummary || {};
  const pages = (cs.pages || []).map((p) => ({
    url: p.url,
    title: p.title || '',
    description: p.description || '',
    text: p.text || p.description || '',
    textLength: p.textLength || 0,
    status: p.status,
    tagAudit: p.tagAudit || null,
  }));
  return {
    brandName: record.brandName || inferBrandNameFromUrl(record.url || record.baseUrl),
    baseUrl: record.baseUrl || normaliseUrl(record.url),
    pages,
    totalDiscovered: cs.totalDiscovered || pages.length,
    engine: cs.engine || 'fetch',
    _crawlEngineUsed: cs.engine || 'fetch',
    assets: cs.assets || {},
    tagAuditSummary: cs.tagAuditSummary || null,
    failures: cs.failures || [],
  };
}

/**
 * Crawl → checkpoint → LLMs → final save. Caller must have already called markScrapeRunning.
 * @returns {{ status: number, payload: object }}
 */
async function executeAnalyzePipeline({
  sandbox,
  body,
  runScrapeId,
  anthropicKey,
  started,
}) {
  const url = body.url;
  const requestedPages = Math.floor(Number(body.maxPages));
  const maxPages = requestedPages > 0 ? Math.min(requestedPages, 25) : undefined;
  const crawlerMode = String(body.crawler || body.useJs || 'fetch').toLowerCase();
  const wantJs = crawlerMode === 'js' || crawlerMode === 'true' || body.useJs === true;
  const inc = (key) => !body.include || body.include[key] !== false;
  const wantTagAudit = inc('tagAudit');
  const analysisOnly = body.analysisOnly === true || body.mode === 'analyse_only';
  const appendMode = !analysisOnly && body.mode === 'append' && body.existingScrapeId;
  const analyseOnlySid = analysisOnly ? String(body.existingScrapeId || '').trim() : '';
  const existingSid = appendMode ? String(body.existingScrapeId || '').trim() : '';
  const runSteps = [];

  if (body.mode === 'demo_build' || body.demoBuildOnly === true) {
    return executeDemoBuildPipeline({ sandbox, body, runScrapeId, started });
  }

  let crawl;
  let crawlMeta = null;
  let blockedPages = [];
  let fallbackSources = [];
  let uploadedHtmlSummary = null;
  let uploadEntries = [];
  let captureSource = null;
  let uploadAssetsPrefixPath = null;
  let warnings = [];
  let appendBaseline = null;
  let storedBaseline = null;

  if (analysisOnly) {
    if (!analyseOnlySid) {
      return { status: 400, payload: { error: 'existingScrapeId is required for analyse-only runs', scrapeId: runScrapeId } };
    }
    analyzePipelineLog(runScrapeId, 'analyse_only_start', { sandbox });
    try {
      storedBaseline = await brandScrapeStore.getScrape(sandbox, analyseOnlySid);
    } catch (e) {
      const msg = 'Could not load scrape: ' + String((e && e.message) || e);
      await brandScrapeStore.markScrapeFailed(sandbox, runScrapeId, {
        error: msg,
        steps: [runStepFailed('load', 'Load stored crawl', msg)],
      }).catch(() => {});
      return { status: 404, payload: { error: msg, scrapeId: runScrapeId } };
    }
    if (!storedBaseline || !(storedBaseline.crawlSummary && storedBaseline.crawlSummary.pages && storedBaseline.crawlSummary.pages.length)) {
      const msg = 'No crawl data on this scrape — use Re-scrape instead.';
      await brandScrapeStore.markScrapeFailed(sandbox, runScrapeId, {
        error: msg,
        steps: [runStepFailed('load', 'Load stored crawl', msg)],
      }).catch(() => {});
      return { status: 400, payload: { error: msg, scrapeId: runScrapeId } };
    }
    crawl = crawlObjectFromStoredRecord(storedBaseline);
    body.url = storedBaseline.url || storedBaseline.baseUrl;
    blockedPages = storedBaseline.blockedPages || [];
    fallbackSources = storedBaseline.fallbackSources || [];
    uploadedHtmlSummary = storedBaseline.uploadedHtmlSummary || null;
    uploadAssetsPrefixPath = storedBaseline.uploadAssetsPrefix || null;
    captureSource = storedBaseline.captureSource || null;
    warnings = storedBaseline.warnings || [];
    runSteps.push(runStepOk(
      'crawl',
      'Use stored crawl',
      `${crawl.pages.length} page(s) · no re-crawl`,
    ));
  } else {
  analyzePipelineLog(runScrapeId, 'crawl_start', { sandbox });
  const postCrawlReserveMs = resolvePostCrawlReserveMs(body, inc);
  const crawlDeadlineMs = started + (ANALYZE_FN_TIMEOUT_MS - postCrawlReserveMs);
  const crawlHeartbeatMs = 22000;
  const uploadOnlyRun = body.uploadOnly === true
    || body.crawlMode === 'upload_only'
    || (body.uploadedHtml && body.uploadedHtml.uploadOnly === true)
    || (body.uploadedFiles && body.uploadedFiles.uploadOnly === true);
  const crawlHeartbeatDetail = uploadOnlyRun
    ? 'Processing uploaded HTML/ZIP…'
    : (wantJs ? 'Still crawling (JS renderer)…' : 'Still crawling (fetch)…');
  const crawlHeartbeatTimer = setInterval(() => {
    brandScrapeStore.touchScrapeRunningHeartbeat(sandbox, runScrapeId, { detail: crawlHeartbeatDetail })
      .catch(() => {});
  }, crawlHeartbeatMs);
  try {
    crawlMeta = await resolveCrawlWithFallbacks({
      url,
      body,
      wantJs,
      maxPages,
      wantTagAudit,
      crawlDeadlineMs,
      runSteps,
    });
    crawl = crawlMeta.crawl;
  } catch (e) {
    const msg = 'Crawler failed: ' + String((e && e.message) || e);
    try {
      await brandScrapeStore.markScrapeFailed(sandbox, runScrapeId, {
        error: msg,
        steps: [runStepFailed('crawl', 'Crawl pages', msg)],
      });
    } catch (_e) { /* ignore */ }
    analyzePipelineLog(runScrapeId, 'crawl_failed', { sandbox, ms: Date.now() - started });
    return { status: 502, payload: { error: msg, scrapeId: runScrapeId } };
  } finally {
    clearInterval(crawlHeartbeatTimer);
  }

  const warningsLocal = [];
  if (crawlMeta && crawlMeta.blockedPages && crawlMeta.blockedPages.length) {
    warningsLocal.push('Some pages were blocked with 403. We generated this scrape from the content that was accessible.');
  }
  if (crawlMeta && crawlMeta.fallbackUsed) {
    warningsLocal.push('Using uploaded HTML fallback.');
  }

  if (!crawl.pages || !crawl.pages.length) {
    const fails = (crawl && crawl.failures) || [];
    const failureSummary = summariseFailures(fails);
    const friendly = friendlyFailureMessage(url, fails);
    const hasUpload = crawlMeta && crawlMeta.uploadedHtmlSummary
      && crawlMeta.uploadedHtmlSummary.filesUploaded > 0;
    const detailBits = [friendly];
    if (hasUpload && !crawlMeta.uploadedHtmlSummary.validHtmlFiles) {
      detailBits.push('Uploaded files were present but none contained valid HTML.');
    } else if (!hasUpload) {
      detailBits.push('Provide uploaded HTML files as fallback, or enable JS-rendered crawl and retry.');
    }
    if (failureSummary && failureSummary.byReason) {
      detailBits.push('Attempts: ' + JSON.stringify(failureSummary.byReason).slice(0, 320));
    }
    const crawlDetail = detailBits.join(' ').slice(0, 700);
    try {
      await brandScrapeStore.markScrapeFailed(sandbox, runScrapeId, {
        error: friendly.slice(0, 800),
        steps: [...runSteps, runStepFailed('crawl', 'Crawl pages', crawlDetail)],
        warnings: warningsLocal,
        blockedPages: (crawlMeta && crawlMeta.blockedPages) || [],
      });
    } catch (_e) { /* ignore */ }
    analyzePipelineLog(runScrapeId, 'crawl_empty', { sandbox, ms: Date.now() - started });
    return {
      status: 502,
      payload: {
        error: friendly,
        scrapeId: runScrapeId,
        details: failureSummary,
        warnings: warningsLocal,
        engine: (crawl && crawl._crawlEngineUsed) || (crawl && crawl.engine) || 'fetch',
        crawlAttemptsUsed: (crawl && crawl._crawlAttemptsUsed) || 1,
        crawlSeedUrl: (crawl && crawl._crawlSeedUrl) || url,
        partial: {
          sandbox,
          url,
          baseUrl: (crawl && crawl.baseUrl) || normaliseUrl(url),
          brandName: (crawl && crawl.brandName) || inferBrandNameFromUrl(url),
          blockedPages: (crawlMeta && crawlMeta.blockedPages) || [],
          uploadedHtmlSummary: (crawlMeta && crawlMeta.uploadedHtmlSummary) || null,
          crawl: {
            pagesScraped: 0,
            totalDiscovered: (crawl && crawl.totalDiscovered) || 0,
            engine: (crawl && crawl._crawlEngineUsed) || (crawl && crawl.engine) || 'fetch',
            seedUrl: (crawl && crawl._crawlSeedUrl) || url,
            crawlAttemptsUsed: (crawl && crawl._crawlAttemptsUsed) || 1,
            tagAuditSummary: (crawl && crawl.tagAuditSummary) || null,
            assets: (crawl && crawl.assets) || {},
            pages: [],
            failures: fails,
            failureSummary,
          },
          analysisError: 'Crawl could not fetch pages; showing partial diagnostics only.',
        },
      },
    };
  }

  analyzePipelineLog(runScrapeId, 'crawl_ok', { sandbox, ms: Date.now() - started });
  const crawlDetailParts = [`${crawl.pages.length} page(s) · engine ${crawl._crawlEngineUsed || crawl.engine || 'fetch'}`];
  if (crawlMeta && crawlMeta.uploadedPageCount) crawlDetailParts.push(`${crawlMeta.uploadedPageCount} from upload`);
  if (crawlMeta && crawlMeta.blockedPages && crawlMeta.blockedPages.length) {
    crawlDetailParts.push(`${crawlMeta.blockedPages.length} blocked`);
  }
  runSteps.push(runStepOk('crawl', 'Crawl pages', crawlDetailParts.join(' · ')));
  if (warningsLocal.length) {
    runSteps.push(runStepOk('warnings', 'Partial scrape generated', warningsLocal[0]));
  }
  if (crawlMeta) {
    blockedPages = crawlMeta.blockedPages || [];
    fallbackSources = crawlMeta.fallbackSources || [];
    uploadedHtmlSummary = crawlMeta.uploadedHtmlSummary || null;
    uploadEntries = crawlMeta.uploadEntries || [];
    captureSource = crawlMeta.captureSource || null;
    warnings = warningsLocal.slice();
    if (uploadEntries.length) {
      try {
        uploadAssetsPrefixPath = await uploadAssets.persistUploadAssets(sandbox, runScrapeId, {
          uploadPayload: body.uploadedHtml || body.uploadedFiles || null,
          entries: uploadEntries,
        });
      } catch (e) {
        console.warn('[brandScraperAnalyze] upload assets persist failed', runScrapeId, String((e && e.message) || e));
      }
    }
  }
  } // end !analysisOnly crawl

  if (!analysisOnly) {
  if (appendMode && existingSid) {
    try {
      appendBaseline = await brandScrapeStore.getScrape(sandbox, existingSid);
    } catch (_e) { /* ignore */ }
  }
  } else if (storedBaseline) {
    appendBaseline = storedBaseline;
  }

  const crawlSummary = analysisOnly && storedBaseline
    ? storedBaseline.crawlSummary
    : {
    pagesScraped: crawl.pages.length,
    totalDiscovered: crawl.totalDiscovered,
    engine: crawl._crawlEngineUsed || crawl.engine || 'fetch',
    seedUrl: crawl._crawlSeedUrl || body.url,
    crawlAttemptsUsed: crawl._crawlAttemptsUsed || 1,
    tagAuditSummary: crawl.tagAuditSummary || null,
    failures: crawl.failures || [],
    failureSummary: summariseFailures(crawl.failures || []),
    pages: crawl.pages.map(p => ({
      url: p.url, title: p.title, description: p.description, textLength: p.textLength, status: p.status,
      sourceType: p.sourceType || 'live_url',
      tagAudit: p.tagAudit || null,
    })),
    assets: crawl.assets,
  };

  const identity = await enrichCustomerIdentity({
    body,
    crawl,
    crawlSummary,
    storedBaseline,
    appendBaseline,
    sandbox,
    scrapeId: runScrapeId,
    runSteps,
  });
  if (identity.resolvedCustomerName) crawlSummary.customerName = identity.resolvedCustomerName;
  if (identity.customerLogo) crawlSummary.customerLogo = identity.customerLogo;

  const checkpointElapsed = Date.now() - started;
  let checkpointRecord = analysisOnly && storedBaseline
    ? {
      ...storedBaseline,
      url: storedBaseline.url || body.url,
      baseUrl: storedBaseline.baseUrl || crawl.baseUrl,
      brandName: storedBaseline.brandName || crawl.brandName,
      businessType: body.businessType || storedBaseline.businessType || 'b2c',
      country: body.country || storedBaseline.country || '',
      crawlSummary,
      elapsedMs: checkpointElapsed,
      ...(inc('analysis') ? { analysis: null, analysisError: null } : {}),
      ...(inc('personas') ? { personas: null, personasError: null } : {}),
      ...(inc('campaigns') ? { campaigns: null, campaignsError: null } : {}),
      ...(inc('segments') ? { segments: null, segmentsError: null } : {}),
      ...(inc('stakeholders') ? { stakeholders: null, stakeholdersError: null } : {}),
    }
    : {
    url: body.url,
    baseUrl: crawl.baseUrl,
    brandName: crawl.brandName,
    businessType: body.businessType || 'b2c',
    country: body.country || '',
    industry: '',
    industryInfo: null,
    crawlSummary,
    analysis: null,
    analysisError: null,
    personas: null,
    personasError: null,
    campaigns: null,
    campaignsError: null,
    segments: null,
    segmentsError: null,
    stakeholders: null,
    stakeholdersError: null,
    elapsedMs: checkpointElapsed,
  };
  if (identity.resolvedCustomerName) checkpointRecord.customerName = identity.resolvedCustomerName;
  if (identity.customerLogo) checkpointRecord.customerLogo = identity.customerLogo;
  checkpointRecord.captureSource = captureSource;
  checkpointRecord.uploadAssetsPrefix = uploadAssetsPrefixPath || (storedBaseline && storedBaseline.uploadAssetsPrefix) || null;
  if (!analysisOnly && appendMode && appendBaseline) {
    checkpointRecord = mergeScrapeRecords(appendBaseline, checkpointRecord);
    checkpointRecord.scrapeId = appendBaseline.scrapeId;
  }
  if (!checkpointRecord.scrapeId) checkpointRecord.scrapeId = runScrapeId;
  try {
    await brandScrapeStore.saveScrape(sandbox, checkpointRecord, { checkpoint: true, buildPhase: 'crawl' });
  } catch (e) {
    const pe = String((e && e.message) || e);
    try {
      await brandScrapeStore.markScrapeFailed(sandbox, runScrapeId, {
        error: 'Crawl checkpoint failed: ' + pe,
        steps: [...runSteps, runStepFailed('checkpoint', 'Save crawl checkpoint', pe)],
      });
    } catch (_e2) { /* ignore */ }
    analyzePipelineLog(runScrapeId, 'checkpoint_failed', { sandbox });
    return { status: 500, payload: { error: 'Crawl checkpoint failed: ' + pe, scrapeId: runScrapeId } };
  }
  analyzePipelineLog(runScrapeId, 'checkpoint_saved', { sandbox, ms: Date.now() - started });
  runSteps.push(runStepOk('checkpoint', analysisOnly ? 'Reload stored crawl' : 'Save crawl checkpoint', analysisOnly ? 'Using saved pages' : 'Crawl saved to storage'));

  let resolvedProvider = 'gemini';
  let resolvedAnthropicKey = anthropicKey || '';
  let resolvedOpenAIKey = '';
  try {
    const resolved = await modelConfigStore.resolveProviderForSandbox(sandbox);
    if (resolved && resolved.provider) {
      resolvedProvider = resolved.provider;
      if (resolved.provider === 'anthropic') resolvedAnthropicKey = resolved.apiKey || resolvedAnthropicKey;
      if (resolved.provider === 'openai') resolvedOpenAIKey = resolved.apiKey || '';
    }
  } catch (_e) { /* fall back */ }
  const providerPref = String(body.provider || resolvedProvider || '').toLowerCase();
  const providerOpts = { provider: providerPref, anthropicKey: resolvedAnthropicKey, openaiKey: resolvedOpenAIKey };

  const skipped = (reason) => ({ skipped: true, reason: reason || 'disabled by user' });

  /** Merge append baseline in-memory before each persist so union rules stay consistent. */
  function persistPayload(working) {
    if (appendMode && appendBaseline) {
      const merged = mergeScrapeRecords(appendBaseline, working);
      merged.scrapeId = appendBaseline.scrapeId;
      return merged;
    }
    return working;
  }

  const wantDemoWebsite = inc('demoWebsite') || body.createDemoWebsite === true || body.regenerateDemoWebsite === true;
  const needLlm = needsLlmAnalysisSteps(body, inc);

  let working = { ...checkpointRecord };
  let analysis = null;
  let analysisError = null;
  let personas = null;
  let personasError = null;
  let campaigns = null;
  let campaignsError = null;
  let segments = null;
  let segmentsError = null;
  let stakeholders = null;
  let stakeholdersError = null;
  let recordClassification = null;

  if (!needLlm) {
    analyzePipelineLog(runScrapeId, 'llm_skipped', { sandbox, demoOnly: wantDemoWebsite });
    const skipReason = 'Disabled in Options';
    analysis = skipped(skipReason);
    personas = skipped(skipReason);
    campaigns = skipped(skipReason);
    stakeholders = skipped(skipReason);
    segments = skipped(skipReason);
    recordClassification = skipped('Brand guidelines disabled in Options');
    working.analysis = analysis;
    working.personas = personas;
    working.campaigns = campaigns;
    working.stakeholders = stakeholders;
    working.segments = segments;
    working.industryInfo = recordClassification;
    working.industry = '';
    working.elapsedMs = Date.now() - started;
    runSteps.push(runStepSkipped('analysis', 'Brand guidelines', skipReason));
    runSteps.push(runStepSkipped('personas', 'Customer personas', skipReason));
    runSteps.push(runStepSkipped('campaigns', 'Campaigns', skipReason));
    runSteps.push(runStepSkipped('stakeholders', 'Stakeholders', skipReason));
    runSteps.push(runStepSkipped('segments', 'Audience segments', skipReason));
    runSteps.push(runStepSkipped('industry', 'Industry classification', recordClassification.reason));
  } else {
  analyzePipelineLog(runScrapeId, 'llm_start', { sandbox });

  try {
    // Phase 1 — brand core (about, tone, editorial, image + channel samples) so UI can render guidelines first.
    if (inc('analysis')) {
      analysis = await analyseBrand(crawl, providerOpts).catch(e => ({ error: String(e && e.message || e) }));
    } else {
      analysis = skipped('Brand guidelines disabled in Options');
    }
    working.analysis = analysis;
    working.analysisError = (analysis && analysis.error) ? analysis.error : null;
    working.elapsedMs = Date.now() - started;
    try {
      await brandScrapeStore.saveScrape(sandbox, persistPayload(working), { checkpoint: true, buildPhase: 'brand' });
    } catch (e) {
      const pe = String((e && e.message) || e);
      analyzePipelineLog(runScrapeId, 'phase_brand_checkpoint_failed', { sandbox });
      await brandScrapeStore.markScrapeFailed(sandbox, runScrapeId, {
        error: 'Brand checkpoint failed: ' + pe,
        steps: [...runSteps, runStepFailed('checkpoint_brand', 'Save brand guidelines checkpoint', pe)],
      }).catch(() => {});
      return { status: 500, payload: { error: 'Brand checkpoint failed: ' + pe, scrapeId: runScrapeId } };
    }
    runSteps.push(runStepFromLlm('analysis', 'Brand guidelines', analysis));

    // Phase 2 — personas, on-site campaigns, stakeholders (parallel wall time, one persist).
    const [personasResult, campaignsResult, stakeholdersResult] = await Promise.all([
      inc('personas')
        ? generatePersonas(crawl, null, {
          country: body.country || '',
          businessType: body.businessType || 'b2c',
        }, providerOpts).catch(e => ({ error: String(e && e.message || e) }))
        : Promise.resolve(skipped('Personas disabled in Options')),
      inc('campaigns')
        ? generateCampaigns(crawl, providerOpts).catch(e => ({ error: String(e && e.message || e) }))
        : Promise.resolve(skipped('Campaigns disabled in Options')),
      inc('stakeholders')
        ? generateStakeholders(crawl, providerOpts).catch(e => ({ error: String(e && e.message || e) }))
        : Promise.resolve(skipped('Stakeholders disabled in Options')),
    ]);
    personas = personasResult;
    campaigns = campaignsResult;
    stakeholders = stakeholdersResult;
    working.personas = personas;
    working.personasError = (personas && personas.error) ? personas.error : null;
    working.campaigns = campaigns;
    working.campaignsError = (campaigns && campaigns.error) ? campaigns.error : null;
    working.stakeholders = stakeholders;
    working.stakeholdersError = (stakeholders && stakeholders.error) ? stakeholders.error : null;
    working.elapsedMs = Date.now() - started;
    try {
      await brandScrapeStore.saveScrape(sandbox, persistPayload(working), { checkpoint: true, buildPhase: 'audiences' });
    } catch (e) {
      const pe = String((e && e.message) || e);
      analyzePipelineLog(runScrapeId, 'phase_audiences_checkpoint_failed', { sandbox });
      await brandScrapeStore.markScrapeFailed(sandbox, runScrapeId, {
        error: 'Audiences checkpoint failed: ' + pe,
        steps: [...runSteps, runStepFailed('checkpoint_audiences', 'Save personas/campaigns checkpoint', pe)],
      }).catch(() => {});
      return { status: 500, payload: { error: 'Audiences checkpoint failed: ' + pe, scrapeId: runScrapeId } };
    }
    runSteps.push(runStepFromLlm('personas', 'Customer personas', personas));
    runSteps.push(runStepFromLlm('campaigns', 'Campaigns', campaigns));
    runSteps.push(runStepFromLlm('stakeholders', 'Stakeholders', stakeholders));

    const crawlSnippet = crawl.pages.map(p =>
      [p.title, p.description, (p.text || '').slice(0, 400)].filter(Boolean).join(' · ')
    ).join('\n').slice(0, 2000);
    const industryInputs = {
      about: (analysis && !analysis.skipped && !analysis.error) ? analysis.about : '',
      brandName: crawl.brandName,
      baseUrl: crawl.baseUrl,
      crawlText: crawlSnippet,
    };

    const [segmentsResult, industryClassification] = await Promise.all([
      inc('segments')
        ? generateSegments(crawl, personas, campaigns, providerOpts)
          .catch(e => ({ error: String(e && e.message || e) }))
        : Promise.resolve(skipped('Segments disabled in Options')),
      inc('analysis')
        ? classifyIndustry(industryInputs).catch(e => ({ error: String(e && e.message || e) }))
        : Promise.resolve(skipped('Industry classification skipped (brand guidelines disabled)')),
    ]);
    segments = segmentsResult;
    recordClassification = industryClassification;
    working.segments = segments;
    working.segmentsError = (segments && segments.error) ? segments.error : null;
    working.industryInfo = recordClassification;
    working.industry = (recordClassification && !recordClassification.error && !recordClassification.skipped)
      ? String(recordClassification.industry || '').trim()
      : '';
    working.elapsedMs = Date.now() - started;
    try {
      await brandScrapeStore.saveScrape(sandbox, persistPayload(working), { checkpoint: true, buildPhase: 'segments' });
    } catch (e) {
      const pe = String((e && e.message) || e);
      analyzePipelineLog(runScrapeId, 'phase_segments_checkpoint_failed', { sandbox });
      await brandScrapeStore.markScrapeFailed(sandbox, runScrapeId, {
        error: 'Segments checkpoint failed: ' + pe,
        steps: [...runSteps, runStepFailed('checkpoint_segments', 'Save segments checkpoint', pe)],
      }).catch(() => {});
      return { status: 500, payload: { error: 'Segments checkpoint failed: ' + pe, scrapeId: runScrapeId } };
    }
  } catch (e) {
    analysisError = String(e && e.message || e);
  }
  analyzePipelineLog(runScrapeId, 'llm_done', { sandbox, ms: Date.now() - started });
  if (!runSteps.some(s => s && s.id === 'analysis')) {
    runSteps.push(runStepFromLlm('analysis', 'Brand guidelines', analysis));
  }
  if (!runSteps.some(s => s && s.id === 'personas')) {
    runSteps.push(runStepFromLlm('personas', 'Customer personas', personas));
    runSteps.push(runStepFromLlm('campaigns', 'Campaigns', campaigns));
    runSteps.push(runStepFromLlm('stakeholders', 'Stakeholders', stakeholders));
  }
  runSteps.push(runStepFromLlm('segments', 'Audience segments', segments));
  runSteps.push(runStepFromLlm('industry', 'Industry classification', recordClassification));
  }

  const elapsedMs = Date.now() - started;
  working.elapsedMs = elapsedMs;

  const inferredIndustry = String(working.industry || '').trim();

  const competitorMode = (() => {
    const pageCount = (crawl && crawl.pages && crawl.pages.length) || 0;
    const textLen = (crawl.pages || []).reduce((s, p) => s + (p.textLength || 0), 0);
    if (pageCount === 0 || textLen < 200) return 'skipped';
    if (blockedPages.length > 0 || (uploadedHtmlSummary && uploadedHtmlSummary.validHtmlFiles > 0) || pageCount < 2) {
      return 'partial';
    }
    return 'full';
  })();

  const confidence = scrapeConfidence.computeScrapeConfidence({
    pages: crawl.pages || [],
    blockedPages,
    uploadedHtmlSummary,
    assets: crawl.assets || crawlSummary.assets,
    competitorMode,
    livePageCount: crawlMeta && crawlMeta.livePageCount,
    uploadedPageCount: crawlMeta && crawlMeta.uploadedPageCount,
  });
  runSteps.push(runStepOk('confidence', 'Scrape confidence calculated', `${confidence.level} (${confidence.score})`));

  const sourceBadges = scrapeConfidence.computeSourceBadges({
    pages: crawl.pages || [],
    blockedPages,
    uploadedHtmlSummary,
    scrapeConfidence: confidence,
    competitorMode,
  });

  let recordToPersist = persistPayload(working);
  if (!recordToPersist.scrapeId) recordToPersist.scrapeId = runScrapeId;

  recordToPersist.blockedPages = blockedPages;
  recordToPersist.fallbackSources = fallbackSources;
  recordToPersist.uploadedHtmlSummary = uploadedHtmlSummary;
  recordToPersist.uploadAssetsPrefix = uploadAssetsPrefixPath || (storedBaseline && storedBaseline.uploadAssetsPrefix) || null;
  recordToPersist.captureSource = captureSource || (storedBaseline && storedBaseline.captureSource) || null;
  recordToPersist.scrapeConfidence = confidence;
  recordToPersist.sourceBadges = sourceBadges;
  recordToPersist.warnings = warnings;

  const wantCompetitor = inc('llmDemoConfig');
  if (wantCompetitor && wantDemoWebsite) {
    recordToPersist = await runCompetitorAnalysisPhase({
      sandbox,
      scrapeId: runScrapeId,
      recordToPersist,
      competitorMode,
      runSteps,
    });
  }

  let demoBuildDeferred = false;
  if (wantDemoWebsite) {
    const deferDemoBuild = body.inlineDemoBuild !== true;
    if (deferDemoBuild) {
      recordToPersist.demoGenerationStatus = 'queued';
      runSteps.push(runStepOk('demo_queue', 'Demo build queued', 'Analysis saved — separate demo worker will build the site clone'));
      try {
        await brandScrapeStore.saveScrape(sandbox, recordToPersist, {
          awaitingDemoBuild: true,
          buildPhase: 'prep',
          runSteps,
        });
        await dispatchAsyncDemoBuild({ sandbox, scrapeId: runScrapeId, body });
        runSteps.push(runStepOk('demo_dispatch', 'Demo build worker dispatched', demoBuildDispatchUrl()));
        await touchBuildPhase(
          sandbox,
          runScrapeId,
          'demo',
          'Demo build worker starting — analysis complete',
          { resetRunClock: true, demoSession: true },
        );
        await brandScrapeStore.saveScrape(sandbox, {
          ...recordToPersist,
          demoGenerationStatus: 'queued',
        }, {
          awaitingDemoBuild: true,
          buildPhase: 'demo',
          runSteps,
        });
        demoBuildDeferred = true;
      } catch (e) {
        const dispatchErr = String((e && e.message) || e);
        recordToPersist.demoGenerationStatus = 'failed';
        runSteps.push(runStepFailed('demo_dispatch', 'Demo build dispatch', dispatchErr.slice(0, 300)));
        await brandScrapeStore.markScrapeFailed(sandbox, runScrapeId, {
          error: 'Demo build dispatch failed: ' + dispatchErr,
          steps: runSteps,
        }).catch(() => {});
        return {
          status: 502,
          payload: {
            scrapeId: runScrapeId,
            sandbox,
            error: dispatchErr,
            demoGenerationStatus: 'failed',
          },
        };
      }
    } else {
      recordToPersist = await runDemoWebsitePhase({
        sandbox,
        scrapeId: runScrapeId,
        recordToPersist,
        body,
        url,
        uploadEntries,
        runSteps,
      });
    }
  } else {
    recordToPersist.demoGenerationStatus = 'not_requested';
  }

  if (demoBuildDeferred) {
    analyzePipelineLog(runScrapeId, 'analyze_deferred_demo', { sandbox, ms: Date.now() - started });
    return {
      status: 200,
      payload: {
        scrapeId: runScrapeId,
        sandbox,
        deferredDemoBuild: true,
        brandName: recordToPersist.brandName || crawl.brandName,
        baseUrl: recordToPersist.baseUrl || crawl.baseUrl,
        businessType: recordToPersist.businessType || body.businessType || 'b2c',
        country: recordToPersist.country || body.country || '',
        industry: recordToPersist.industry || inferredIndustry,
        analysis: recordToPersist.analysis || analysis,
        analysisError,
        personas: recordToPersist.personas || personas,
        campaigns: recordToPersist.campaigns || campaigns,
        segments: recordToPersist.segments || segments,
        stakeholders: recordToPersist.stakeholders || stakeholders,
        appended: !!appendMode,
        analysisOnly: !!analysisOnly,
        elapsedMs,
        blockedPages,
        fallbackSources,
        uploadedHtmlSummary,
        scrapeConfidence: confidence,
        sourceBadges,
        warnings,
        demoWebsite: null,
        demoGenerationStatus: 'queued',
      },
    };
  }

  if (wantCompetitor && !wantDemoWebsite) {
    recordToPersist = await runCompetitorAnalysisPhase({
      sandbox,
      scrapeId: runScrapeId,
      recordToPersist,
      competitorMode,
      runSteps,
    });
  }

  await touchBuildPhase(sandbox, runScrapeId, 'persist', 'Saving final scrape record');

  let saved = null;
  let persistError = null;
  try {
    saved = await brandScrapeStore.saveScrape(sandbox, recordToPersist, {
      archiveSnapshotOf: appendMode ? appendBaseline : null,
      buildPhase: 'complete',
    });
  } catch (e) {
    persistError = String(e && e.message || e);
    console.error('[brandScraperAnalyze] persist failed', {
      sandbox,
      scrapeId: recordToPersist.scrapeId,
      brandName: recordToPersist.brandName,
      url: recordToPersist.url,
      error: persistError,
    });
    analysisError = analysisError || ('Persist failed: ' + persistError);
    try {
      await brandScrapeStore.markScrapeFailed(sandbox, runScrapeId, {
        error: persistError,
        steps: [...runSteps, runStepFailed('persist', 'Save final record', persistError)],
      });
    } catch (_e2) { /* ignore */ }
  }

  analyzePipelineLog(runScrapeId, 'persist_done', { sandbox, ms: Date.now() - started });

  return {
    status: 200,
    payload: {
      scrapeId: (saved && saved.scrapeId) || runScrapeId,
      persistError,
      sandbox,
      brandName: (saved && saved.brandName) || crawl.brandName,
      baseUrl: (saved && saved.baseUrl) || crawl.baseUrl,
      businessType: (saved && saved.businessType) || body.businessType || 'b2c',
      country: (saved && saved.country) || body.country || '',
      industry: (saved && saved.industry) || inferredIndustry,
      industryInfo: (saved && saved.industryInfo) || recordClassification,
      crawl: (saved && saved.crawlSummary) || crawlSummary,
      analysis: (saved && saved.analysis) || analysis,
      analysisError: (saved && saved.analysisError) || analysisError,
      personas: (saved && saved.personas) || personas,
      personasError: (saved && saved.personasError) || personasError,
      campaigns: (saved && saved.campaigns) || campaigns,
      campaignsError: (saved && saved.campaignsError) || campaignsError,
      segments: (saved && saved.segments) || segments,
      segmentsError: (saved && saved.segmentsError) || segmentsError,
      stakeholders: (saved && saved.stakeholders) || stakeholders,
      stakeholdersError: (saved && saved.stakeholdersError) || stakeholdersError,
      appended: !!appendMode,
      analysisOnly: !!analysisOnly,
      elapsedMs,
      blockedPages: (saved && saved.blockedPages) || blockedPages,
      fallbackSources: (saved && saved.fallbackSources) || fallbackSources,
      uploadedHtmlSummary: (saved && saved.uploadedHtmlSummary) || uploadedHtmlSummary,
      scrapeConfidence: (saved && saved.scrapeConfidence) || confidence,
      sourceBadges: (saved && saved.sourceBadges) || sourceBadges,
      warnings: (saved && saved.warnings) || warnings,
      demoWebsite: (saved && saved.demoWebsite) || recordToPersist.demoWebsite || null,
      demoGenerationStatus: (saved && saved.demoGenerationStatus) || recordToPersist.demoGenerationStatus || 'not_requested',
    },
  };
}

async function handleAnalyse(req, res, { anthropicKey }) {
  if (req.method === 'OPTIONS') { res.status(204).end(); return; }
  if (req.method !== 'POST') { res.status(405).json({ error: 'Method not allowed' }); return; }

  const body = (req.body && typeof req.body === 'object') ? req.body : {};
  const analysisOnly = body.analysisOnly === true || body.mode === 'analyse_only';

  /** LLM Demo customize bar — sync crawl + grounded research (no Firestore scrape). */
  if (body.llmDemoPersonalize === true || body.llmDemo === true) {
    const llmDemoPersonalizeService = require('./llmDemoPersonalizeService');
    await llmDemoPersonalizeService.handlePersonalize(req, res);
    return;
  }

  /** Dedicated demo build worker — same CF export, separate HTTP invocation (fresh 60 min budget). */
  if (body.mode === 'demo_build' || body.demoBuildOnly === true) {
    await handleDemoBuild(req, res);
    return;
  }

  const scope = await resolveScope(req);
  if (!scope.ok) { res.status(scope.status).json({ error: scope.error }); return; }
  const sandbox = scope.storageScope;

  let url = body.url;
  if (analysisOnly) {
    const sid = String(body.existingScrapeId || '').trim();
    if (!sid) { res.status(400).json({ error: 'existingScrapeId is required for analyse-only runs' }); return; }
    if (!url) {
      try {
        const existing = await brandScrapeStore.getScrape(sandbox, sid);
        if (!existing) { res.status(404).json({ error: 'Scrape not found' }); return; }
        url = existing.url || existing.baseUrl;
        body.url = url;
      } catch (e) {
        res.status(500).json({ error: String((e && e.message) || e) });
        return;
      }
    }
  } else if (!url && !body.uploadOnly && !body.uploadedHtml && !(body.uploadedHtml && body.uploadedHtml.files)) {
    res.status(400).json({ error: 'url is required unless running uploaded HTML only' });
    return;
  }
  if (!url && (body.uploadOnly || body.uploadedHtml)) {
    url = body.fallbackUrl || 'https://uploaded-brand.local/';
    body.url = url;
  }

  const started = Date.now();
  let runScrapeId = null;
  try {
    const crawlerMode = String(body.crawler || body.useJs || 'fetch').toLowerCase();
    const wantJs = crawlerMode === 'js' || crawlerMode === 'true' || body.useJs === true;
    const appendMode = !analysisOnly && body.mode === 'append' && body.existingScrapeId;
    const existingSid = String(body.existingScrapeId || '').trim();
    const forceNew = body.forceNew === true || body.force_new === true;
    const preferExisting = body.preferExisting !== false && body.prefer_existing !== false;

    if (!analysisOnly && !appendMode && !forceNew && preferExisting && url) {
      try {
        const history = await brandScrapeStore.listScrapes(sandbox, { limit: 80 });
        const reusable = brandScrapeUrlMatch.resolveBrandScrapeFromList(history, {
          url,
          require_personas: body.requirePersonas !== false && body.require_personas !== false,
          require_complete: body.requireComplete !== false && body.require_complete !== false,
        });
        if (reusable && reusable.scrapeId) {
          res.set('X-Brand-Scrape-Id', String(reusable.scrapeId));
          res.status(200).json({
            ok: true,
            reused: true,
            reuseReason: 'complete',
            scrapeId: reusable.scrapeId,
            sandbox: scope.scopeId,
            scopeType: scope.scopeType,
            scopeId: scope.scopeId,
            brandName: reusable.brandName || null,
            scrapeStatus: reusable.scrapeStatus || 'complete',
          });
          return;
        }
      } catch (e) {
        console.warn('[brandScraper] preferExisting lookup failed', String((e && e.message) || e));
      }
    }

    runScrapeId = (analysisOnly && existingSid)
      ? existingSid
      : ((appendMode && existingSid) ? existingSid : brandScrapeStore.genId());
    const includeSnap = (body.include && typeof body.include === 'object') ? body.include : null;
    const runningMeta = {
      scrapeId: runScrapeId,
      url,
      baseUrl: normaliseUrl(url),
      brandName: inferBrandNameFromUrl(url),
      customerName: String(body.customerName || '').trim() || null,
      businessType: body.businessType || 'b2c',
      country: body.country || '',
      crawlEngine: wantJs ? 'js' : 'fetch',
      includeSummary: includeSnap ? JSON.stringify(includeSnap).slice(0, 900) : null,
    };

    const urlNorm = !analysisOnly && !appendMode && url
      ? brandScrapeUrlMatch.normalizeBrandScrapeUrl(url)
      : null;
    let slotClaim = { claimed: true, scrapeId: runScrapeId };
    if (urlNorm && urlNorm.key) {
      slotClaim = await brandScrapeStore.claimUrlScrapeSlot(
        sandbox,
        urlNorm.key,
        runScrapeId,
        runningMeta,
        { forceNew },
      );
      if (!slotClaim.claimed && slotClaim.scrapeId) {
        res.set('X-Brand-Scrape-Id', String(slotClaim.scrapeId));
        res.status(202).json({
          accepted: true,
          async: true,
          reused: true,
          reuseReason: slotClaim.reuseReason || 'in_flight',
          scrapeId: slotClaim.scrapeId,
          sandbox: scope.scopeId,
          scopeType: scope.scopeType,
          scopeId: scope.scopeId,
        });
        return;
      }
      runScrapeId = slotClaim.scrapeId || runScrapeId;
      runningMeta.scrapeId = runScrapeId;
    }

    res.set('X-Brand-Scrape-Id', runScrapeId);

    const useAsync = body.async !== false && body.sync !== true;
    if (useAsync) {
      // Send 202 before Firestore so Hosting (~60s to first byte) is not blocked by
      // cold start + transaction. Then await markScrapeRunning so the invocation
      // stays alive (Gen2 can freeze immediately after the handler returns if work
      // was only scheduled via an unawaited async IIFE).
      res.status(202).json({
        accepted: true,
        async: true,
        scrapeId: runScrapeId,
        sandbox: scope.scopeId,
        scopeType: scope.scopeType,
        scopeId: scope.scopeId,
      });
      try {
        if (!urlNorm || !urlNorm.key) {
          await brandScrapeStore.markScrapeRunning(sandbox, runningMeta);
        }
      } catch (e) {
        const msg = String((e && e.message) || e);
        analyzePipelineLog(runScrapeId, 'mark_running_failed', { sandbox });
        await brandScrapeStore.markScrapeFailed(sandbox, runScrapeId, {
          error: msg,
          steps: [{ id: 'firestore', label: 'Reserve scrape run', status: 'failed', detail: String(msg).slice(0, 500) }],
        }).catch(() => {});
        return;
      }
      // Await the pipeline so Gen2 does not freeze the instance while work is still
      // scheduled (unawaited promises). 202 is already sent; index.js avoids a
      // second res.json when res.headersSent (ERR_HTTP_HEADERS_SENT).
      try {
        const out = await executeAnalyzePipeline({
          sandbox,
          body,
          runScrapeId,
          anthropicKey,
          started,
        });
        if (out.status !== 200) {
          analyzePipelineLog(runScrapeId, 'async_pipeline_terminal', { sandbox, httpStatus: out.status });
        }
      } catch (e) {
        const msg = String((e && e.message) || e);
        analyzePipelineLog(runScrapeId, 'async_pipeline_throw', { sandbox });
        await brandScrapeStore.markScrapeFailed(sandbox, runScrapeId, {
          error: msg,
          steps: [{ id: 'pipeline', label: 'Analyse pipeline', status: 'failed', detail: String(msg).slice(0, 500) }],
        }).catch(() => {});
      }
      return;
    }

    if (!urlNorm || !urlNorm.key) {
      await brandScrapeStore.markScrapeRunning(sandbox, runningMeta);
    }
    if (typeof res.flushHeaders === 'function') res.flushHeaders();

    const out = await executeAnalyzePipeline({
      sandbox,
      body,
      runScrapeId,
      anthropicKey,
      started,
    });
    out.payload.sandbox = scope.scopeId;
    out.payload.scopeType = scope.scopeType;
    out.payload.scopeId = scope.scopeId;
    res.status(out.status).json(out.payload);
  } catch (e) {
    if (runScrapeId) {
      try {
        await brandScrapeStore.markScrapeFailed(sandbox, runScrapeId, {
          error: String(e && e.message || e),
          steps: [{
            id: 'handler',
            label: 'Analyse request',
            status: 'failed',
            detail: String(e && e.message || e).slice(0, 500),
          }],
        });
      } catch (_e2) { /* ignore */ }
    }
    if (!res.headersSent) {
      res.status(500).json({ error: String(e && e.message || e), scrapeId: runScrapeId || undefined });
    }
  }
}

async function handleScrapes(req, res) {
  if (req.method === 'OPTIONS') { res.status(204).end(); return; }

  const path = String(req.originalUrl || req.url || req.path || '').split('?')[0].replace(/\/+$/, '');
  const mDemoDel = /\/scrapes\/demo\/([^/]+)$/.exec(path);
  if (mDemoDel && (req.method === 'POST' || req.method === 'DELETE')) {
    const slug = decodeURIComponent(mDemoDel[1]);
    try {
      const result = await profileViewerDemo.deleteProfileViewerDemo(slug);
      res.status(result.deleted ? 200 : 404).json({ ok: result.deleted, ...result });
    } catch (e) {
      res.status(500).json({ error: String((e && e.message) || e) });
    }
    return;
  }

  const scope = await resolveScope(req);
  if (!scope.ok) { res.status(scope.status).json({ error: scope.error }); return; }
  const sandbox = scope.storageScope;

  // Hosting rewrites sometimes forward only the trailing segment (e.g. `/moew4…`)
  // without `/api/brand-scraper/scrapes/`. Prefer full URL parts, then fall back
  // to a lone path segment that looks like a generated scrape id.
  let scrapeId = '';
  let isExtend = false;
  let isCancel = false;
  const mExt = /\/scrapes\/([^/]+)\/extend$/.exec(path);
  const mCancel = /\/scrapes\/([^/]+)\/cancel$/.exec(path);
  if (mCancel) {
    scrapeId = decodeURIComponent(mCancel[1]);
    isCancel = true;
  } else if (mExt) {
    scrapeId = decodeURIComponent(mExt[1]);
    isExtend = true;
  } else {
    const m = /\/scrapes\/([^/]+)$/.exec(path);
    if (m) {
      scrapeId = decodeURIComponent(m[1]);
    } else {
      const segs = path.split('/').filter(Boolean);
      const last = segs.length ? segs[segs.length - 1] : '';
      const prev = segs.length > 1 ? segs[segs.length - 2] : '';
      if (last === 'cancel' && prev && /^[a-z0-9]{10,24}$/i.test(prev)) {
        scrapeId = prev;
        isCancel = true;
      } else if (last === 'extend' && prev && /^[a-z0-9]{10,24}$/i.test(prev)) {
        scrapeId = prev;
        isExtend = true;
      } else if (last && last !== 'scrapes' && /^[a-z0-9]{10,24}$/i.test(last)) {
        scrapeId = last;
      }
    }
  }

  try {
    if (req.method === 'POST' && scrapeId && isCancel) {
      let body = {};
      try {
        body = (req.body && typeof req.body === 'object') ? req.body : JSON.parse((req.rawBody && req.rawBody.toString()) || '{}');
      } catch (_e) {
        body = {};
      }
      const out = await brandScrapeStore.cancelScrapeRun(sandbox, scrapeId, {
        reason: body.reason || 'Cancelled by user',
      });
      if (!out.ok && out.status === 'not_found') { res.status(404).json({ error: 'not found' }); return; }
      if (!out.ok) { res.status(409).json({ error: 'scrape is not active', status: out.status }); return; }
      res.status(200).json({ ok: true, scrapeId, status: out.status });
      return;
    }
    if (req.method === 'POST' && scrapeId && isExtend) {
      let body = {};
      try {
        body = (req.body && typeof req.body === 'object') ? req.body : JSON.parse((req.rawBody && req.rawBody.toString()) || '{}');
      } catch (_e) {
        body = {};
      }
      const days = body.days != null ? Number(body.days) : 14;
      try {
        const out = await brandScrapeStore.extendScrapeRetention(sandbox, scrapeId, { days });
        res.status(200).json(out);
      } catch (e) {
        const code = e && e.code;
        if (code === 'NOT_FOUND') res.status(404).json({ error: 'not found' });
        else if (code === 'FORBIDDEN') res.status(403).json({ error: 'forbidden' });
        else res.status(500).json({ error: String((e && e.message) || e) });
      }
      return;
    }
    if (req.method === 'GET' && !scrapeId) {
      const items = await brandScrapeStore.listScrapes(sandbox);
      res.status(200).json({
        sandbox: scope.scopeId,
        scopeType: scope.scopeType,
        scopeId: scope.scopeId,
        items: items.map(function (item) {
          const out = Object.assign({}, item, {
            sandbox: scope.scopeId,
            scopeType: scope.scopeType,
            scopeId: scope.scopeId,
          });
          // The scraped logo image itself is deleted from GCS after
          // scrapeImageRetentionDays (14, matching the scrape record's own
          // customTime-based lifecycle) — an older customerLogoUrl can still
          // point at an object that no longer exists, rendering as a broken
          // image. Drop it once past that window rather than have callers
          // guess from a 404.
          const retentionDays = Number(out.scrapeImageRetentionDays) || 14;
          const ageMs = Date.now() - new Date(out.updatedAt || out.createdAt || 0).getTime();
          if (out.customerLogoUrl && ageMs > retentionDays * 24 * 60 * 60 * 1000) {
            out.customerLogoUrl = null;
          }
          return out;
        }),
      });
      return;
    }
    if (req.method === 'GET' && scrapeId) {
      const versionRaw = String((req.query && req.query.version) || '').trim();
      const versionOpts = versionRaw && versionRaw.toLowerCase() !== 'latest'
        ? { version: versionRaw }
        : {};
      const record = await brandScrapeStore.getScrape(sandbox, scrapeId, versionOpts);
      if (!record) { res.status(404).json({ error: 'not found' }); return; }
      res.status(200).json(Object.assign({}, record, {
        sandbox: scope.scopeId,
        scopeType: scope.scopeType,
        scopeId: scope.scopeId,
      }));
      return;
    }
    if (req.method === 'DELETE' && scrapeId) {
      const ok = await brandScrapeStore.deleteScrape(sandbox, scrapeId);
      if (!ok) { res.status(404).json({ error: 'not found' }); return; }
      res.status(200).json({ ok: true });
      return;
    }
    res.status(405).json({ error: 'Method not allowed' });
  } catch (e) {
    res.status(500).json({ error: String(e && e.message || e) });
  }
}

async function handleClassifyAssets(req, res) {
  if (req.method === 'OPTIONS') { res.status(204).end(); return; }
  if (req.method !== 'POST') { res.status(405).json({ error: 'POST only' }); return; }

  const scope = await resolveScope(req);
  if (!scope.ok) { res.status(scope.status).json({ error: scope.error }); return; }
  const sandbox = scope.storageScope;
  const scrapeId = String((req.body && req.body.scrapeId) || (req.query && req.query.scrapeId) || '').trim();
  if (!scrapeId) { res.status(400).json({ error: 'scrapeId is required' }); return; }

  const record = await brandScrapeStore.getScrape(sandbox, scrapeId);
  if (!record) { res.status(404).json({ error: 'scrape not found' }); return; }

  const started = Date.now();
  let result;
  try {
    result = await assetsV2.classifyScrapeAssets(sandbox, scrapeId, record);
  } catch (e) {
    res.status(500).json({ error: String(e && e.message || e) });
    return;
  }

  // Write imagesV2 back into the scrape record.
  const patchedRecord = {
    ...record,
    crawlSummary: {
      ...(record.crawlSummary || {}),
      assets: {
        ...((record.crawlSummary && record.crawlSummary.assets) || {}),
        imagesV2: result.images || [],
      },
    },
  };
  await brandScrapeStore.saveScrape(sandbox, patchedRecord);

  res.status(200).json({
    scrapeId,
    sandbox: scope.scopeId,
    scopeType: scope.scopeType,
    scopeId: scope.scopeId,
    classified: result.classified,
    total: result.total || (result.images || []).length,
    signedUrlExpiresAt: result.signedUrlExpiresAt,
    images: result.images,
    elapsedMs: Date.now() - started,
  });
}

async function handleExport(req, res) {
  if (req.method === 'OPTIONS') { res.status(204).end(); return; }
  if (req.method !== 'POST') { res.status(405).json({ error: 'POST only' }); return; }

  const scope = await resolveScope(req);
  if (!scope.ok) { res.status(scope.status).json({ error: scope.error }); return; }
  const sandbox = scope.storageScope;
  const body = (req.body && typeof req.body === 'object') ? req.body : {};
  const scrapeId = String(body.scrapeId || (req.query && req.query.scrapeId) || '').trim();
  if (!scrapeId) { res.status(400).json({ error: 'scrapeId is required' }); return; }

  const record = await brandScrapeStore.getScrape(sandbox, scrapeId);
  if (!record) { res.status(404).json({ error: 'scrape not found' }); return; }

  const exportFormat = String(body.format || body.exportType || 'zip').trim().toLowerCase();
  if (exportFormat === 'pptx' || exportFormat === 'slide-deck' || exportFormat === 'deck') {
    let deckRecord = record;
    try {
      const freshCfg = await llmDemoPersonalizeService.ensureCompetitorConfigForRecord(record, {
        forceRefresh: llmDemoPersonalizeService.isCompetitorConfigStale(record.llmDemoConfig, record),
      });
      deckRecord = { ...record, llmDemoConfig: freshCfg };
      if (llmDemoPersonalizeService.isCompetitorConfigStale(record.llmDemoConfig, record)) {
        await brandScrapeStore.saveScrape(sandbox, deckRecord);
      }
    } catch (e) {
      console.warn('[brandScraperExport] competitor config refresh for deck failed', String(e && e.message || e));
    }
    try {
      const buf = await slideDeck.renderSlideDeck(deckRecord);
      const slug = slideDeck.safeFilename(record.brandName || 'brand-scrape');
      res.set('Content-Type', 'application/vnd.openxmlformats-officedocument.presentationml.presentation');
      res.set('Content-Disposition', `attachment; filename="${slug}-brand-scrape-deck.pptx"`);
      res.set('Content-Length', String(buf.length));
      res.status(200).end(buf);
    } catch (e) {
      res.status(500).json({ error: String(e && e.message || e) });
    }
    return;
  }

  const started = Date.now();
  let result;
  try {
    result = await exportKit.buildExport(sandbox, scrapeId, record);
  } catch (e) {
    res.status(500).json({ error: String(e && e.message || e) });
    return;
  }

  // Track the latest export URL on the scrape record so the UI can show it.
  await brandScrapeStore.saveScrape(sandbox, {
    ...record,
    lastExport: {
      storagePath: result.storagePath,
      signedUrl: result.signedUrl,
      signedUrlExpiresAt: result.signedUrlExpiresAt,
      createdAt: new Date().toISOString(),
    },
  });

  res.status(200).json({
    scrapeId,
    sandbox: scope.scopeId,
    scopeType: scope.scopeType,
    scopeId: scope.scopeId,
    storagePath: result.storagePath,
    signedUrl: result.signedUrl,
    signedUrlExpiresAt: result.signedUrlExpiresAt,
    elapsedMs: Date.now() - started,
  });
}

async function handleModelConfig(req, res) {
  if (req.method === 'OPTIONS') { res.status(204).end(); return; }
  const scope = await resolveScope(req);
  if (!scope.ok) { res.status(scope.status).json({ error: scope.error }); return; }
  const sandbox = scope.storageScope;

  try {
    if (req.method === 'GET') {
      const cfg = await modelConfigStore.getConfig(sandbox);
      res.status(200).json(Object.assign({}, cfg, {
        sandbox: scope.scopeId,
        scopeType: scope.scopeType,
        scopeId: scope.scopeId,
      }));
      return;
    }
    if (req.method === 'PUT' || req.method === 'POST') {
      const body = (req.body && typeof req.body === 'object') ? req.body : {};
      const cfg = await modelConfigStore.updateConfig(sandbox, body);
      res.status(200).json(Object.assign({}, cfg, {
        sandbox: scope.scopeId,
        scopeType: scope.scopeType,
        scopeId: scope.scopeId,
      }));
      return;
    }
    res.status(405).json({ error: 'Method not allowed' });
  } catch (e) {
    res.status(500).json({ error: String((e && e.message) || e) });
  }
}

module.exports = {
  crawlSite,
  analyseBrand,
  handleAnalyse,
  handleDemoBuild,
  handleScrapes,
  handleClassifyAssets,
  handleExport,
  handleModelConfig,
  resolveCrawlWithFallbacks,
  runCrawlWithRetries,
  summariseFailures,
  buildDemoBuildDispatchBody,
};
