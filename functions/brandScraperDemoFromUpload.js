/**
 * Build demo websites from uploaded HTML/ZIP — preserve source markup, inline zip CSS,
 * rewrite asset paths, and best-effort fetch only assets referenced by the upload.
 */
'use strict';

const path = require('path');
const crypto = require('crypto');

const demoPolish = require('./brandScraperDemoHtmlPolish');
const htmlNormalize = require('./brandScraperHtmlNormalize');
const siteCloneLogin = require('./brandScraperSiteCloneLogin');

const PV_REL = '../../../profile-viewer';
const FETCH_TIMEOUT_MS = 6000;
const EXTERNAL_FETCH_RETRIES = 1;
const EXTERNAL_FETCH_CONCURRENCY = 4;
const MAX_EXTERNAL_FETCHES = 20;
const MAX_EXTERNAL_IMAGE_FETCHES = 100;
const EXTERNAL_FETCH_WALL_MS = 45000;
const EXTERNAL_IMAGE_FETCH_WALL_MS = 90000;
const USER_AGENT = 'AEP-Orchestration-Lab/1.0 (Adobe internal brand scraper demo)';

const PRIMARY_HTML_SCORES = [
  { pattern: /(^|\/)index\.html?$/i, score: 100 },
  { pattern: /(^|\/)default\.html?$/i, score: 90 },
  { pattern: /(^|\/)home\.html?$/i, score: 85 },
  { pattern: /(^|\/)main\.html?$/i, score: 80 },
];

/** Saved ad / tracking iframes often land as small HTML under *_files/ (e.g. DoubleClick sadbundle). */
const AD_IFRAME_HTML_HEAD_RE = /2mdn\.net|sadbundle|doubleclick|Template_H5|Enabler_01/i;
const SAVE_PAGE_FILES_DIR_RE = /_files\//i;
/** Short GCS-safe folder for browser "Web Page, Complete" companion assets. */
const SAVE_PAGE_CANON_DIR = 'page-files';

function htmlEntryHead(entry) {
  if (!entry || !entry.content || !entry.content.length) return '';
  return entry.content.toString('utf8', 0, Math.min(entry.content.length, 4096));
}

/**
 * Browser "Web Page, Complete" saves: `{Title}.html` + `{Title}_files/` asset folder.
 * @param {Array<{ name: string }>} entries
 * @returns {{ entry: object, name: string } | null}
 */
function findBrowserSavePageRoot(entries) {
  for (const e of entries || []) {
    if (!e || !e.name || !e.content || !e.content.length) continue;
    if (e.isHtml === false || !/\.html?$/i.test(e.name)) continue;
    const name = posixNorm(e.name);
    if (name.includes('/')) continue;
    const m = /^(.+)\.html?$/i.exec(name);
    if (!m) continue;
    const companionPrefix = `${m[1]}_files/`;
    const hasCompanion = (entries || []).some((x) => {
      const p = posixNorm(x && x.name);
      return p && p.startsWith(companionPrefix);
    });
    if (hasCompanion) return { entry: e, name };
  }
  return null;
}

/**
 * @param {object} entry
 * @param {Array} entries
 * @returns {number}
 */
function scoreHtmlCandidate(entry, entries) {
  const name = posixNorm(entry.name);
  let score = 0;

  const saveRoot = findBrowserSavePageRoot(entries);
  if (saveRoot && name === saveRoot.name) {
    score += 150;
    score += Math.min(entry.content.length / 5000, 40);
  }

  if (SAVE_PAGE_FILES_DIR_RE.test(name)) {
    if (/(^|\/)index\.html?$/i.test(name)) score -= 80;
    else score -= 35;
    if (saveRoot) score -= 25;
  }

  for (const rule of PRIMARY_HTML_SCORES) {
    if (rule.pattern.test(name)) score = Math.max(score, rule.score);
  }

  const head = htmlEntryHead(entry);
  if (AD_IFRAME_HTML_HEAD_RE.test(head)) score -= 100;

  if (!name.includes('/')) score += 15;
  score -= (name.split('/').length - 1) * 3;
  score -= Math.min(name.length, 80) * 0.01;

  return score;
}

/**
 * @param {Array<{ name: string, content: Buffer, isHtml?: boolean }>} entries
 */
function pickPrimaryHtml(entries) {
  const htmlFiles = (entries || []).filter((e) => e && e.isHtml !== false && /\.html?$/i.test(e.name));
  if (!htmlFiles.length) return null;

  const ranked = htmlFiles.map((e) => {
    const name = posixNorm(e.name);
    return { entry: e, name, score: scoreHtmlCandidate(e, entries) };
  }).sort((a, b) => b.score - a.score);

  return ranked[0] || null;
}

function posixNorm(p) {
  return String(p || '').replace(/\\/g, '/').replace(/^\/+/, '');
}

function posixDirname(p) {
  const n = posixNorm(p);
  const i = n.lastIndexOf('/');
  return i >= 0 ? n.slice(0, i) : '';
}

function posixJoin(base, rel) {
  return path.posix.normalize(path.posix.join(base || '', rel || '')).replace(/^\/+/, '');
}

function normaliseBaseUrl(raw) {
  const s = String(raw || '').trim();
  if (!s) return 'https://brand.local/';
  if (/^https?:\/\//i.test(s)) return s.endsWith('/') ? s : `${s}/`;
  return `https://${s.replace(/^\/+/, '')}/`;
}

function buildEntryMap(entries) {
  const map = new Map();
  for (const e of entries || []) {
    if (!e || !e.name || !e.content || !e.content.length) continue;
    const key = posixNorm(e.name);
    if (!key || key.includes('..')) continue;
    map.set(key, e.content);
    map.set(key.toLowerCase(), e.content);
  }
  return map;
}

function lookupEntry(map, zipPath) {
  const key = posixNorm(zipPath);
  if (map.has(key)) return { path: key, content: map.get(key) };
  const lower = key.toLowerCase();
  if (map.has(lower)) return { path: key, content: map.get(lower) };
  for (const [k, v] of map.entries()) {
    if (k.toLowerCase() === lower) return { path: k, content: v };
  }
  return null;
}

function documentBaseUrl(baseUrl, htmlPath) {
  const root = normaliseBaseUrl(baseUrl);
  const dir = posixDirname(htmlPath);
  try {
    return new URL(dir ? `${dir}/` : './', root).toString();
  } catch (_e) {
    return root;
  }
}

function resolveHrefToZipPath(href, htmlPath, entryMap) {
  const raw = String(href || '').trim();
  if (!raw || raw.startsWith('#') || /^data:/i.test(raw) || /^javascript:/i.test(raw)) return null;
  if (/^https?:\/\//i.test(raw)) {
    const base = normaliseBaseUrl('');
    try {
      const u = new URL(raw);
      const pathname = decodeURIComponent(u.pathname.replace(/^\/+/, ''));
      const hit = lookupEntry(entryMap, pathname);
      if (hit) return hit.path;
    } catch (_e) { /* ignore */ }
    return null;
  }
  const htmlDir = posixDirname(htmlPath);
  const combined = posixJoin(htmlDir, raw.split('?')[0].split('#')[0]);
  const hit = lookupEntry(entryMap, combined);
  if (hit) return hit.path;

  const dir = posixDirname(combined);
  const base = path.posix.basename(combined);
  const sanitizedBase = sanitizeAssetPathSegment(base);
  if (sanitizedBase !== base) {
    const sanitized = posixJoin(dir, sanitizedBase);
    const sanitizedHit = lookupEntry(entryMap, sanitized);
    if (sanitizedHit) return sanitizedHit.path;
  }
  return null;
}

function resolveAbsoluteAssetUrl(href, htmlPath, baseUrl) {
  const raw = String(href || '').trim();
  if (!raw || raw.startsWith('#') || /^data:/i.test(raw) || /^javascript:/i.test(raw)) return null;
  if (/^https?:\/\//i.test(raw)) return raw;
  try {
    return new URL(raw, documentBaseUrl(baseUrl, htmlPath)).toString();
  } catch (_e) {
    return null;
  }
}

function demoRelativeUrl(zipPath) {
  const p = posixNorm(zipPath);
  return p.split('/').map(encodeURIComponent).join('/');
}

function rewriteCssUrls(css, cssPath, htmlPath, entryMap, baseUrl) {
  return String(css || '').replace(/url\(\s*(['"]?)([^'")]+)\1\s*\)/gi, (full, quote, inner) => {
    const ref = String(inner || '').trim();
    if (!ref || /^data:/i.test(ref) || /^https?:\/\//i.test(ref)) return full;
    const cssDir = posixDirname(cssPath);
    const relFromRoot = posixJoin(cssDir, ref.split('?')[0].split('#')[0]);
    const zipHit = lookupEntry(entryMap, relFromRoot);
    if (zipHit) {
      return `url(${quote}${demoRelativeUrl(zipHit.path)}${quote})`;
    }
    const abs = resolveAbsoluteAssetUrl(ref, cssPath, baseUrl);
    return abs ? `url(${quote}${abs}${quote})` : full;
  });
}

function inlineStylesheets(html, htmlPath, entryMap, baseUrl) {
  let out = html;
  const linkRe = /<link\b[^>]*>/gi;
  const links = [];
  let m;
  while ((m = linkRe.exec(html)) !== null) links.push(m[0]);

  for (const tag of links) {
    const rel = (/rel\s*=\s*["']([^"']*)["']/i.exec(tag) || [])[1] || '';
    if (!/stylesheet/i.test(rel)) continue;
    const href = (/href\s*=\s*["']([^"']*)["']/i.exec(tag) || [])[1];
    if (!href) continue;

    const zipPath = resolveHrefToZipPath(href, htmlPath, entryMap);
    if (zipPath) {
      const hit = lookupEntry(entryMap, zipPath);
      if (hit) {
        let css = hit.content.toString('utf8');
        css = rewriteCssUrls(css, zipPath, htmlPath, entryMap, baseUrl);
        out = out.replace(tag, `<style data-inlined-from="${zipPath.replace(/"/g, '')}">\n${css}\n</style>`);
        continue;
      }
    }

    const abs = resolveAbsoluteAssetUrl(href, htmlPath, baseUrl);
    if (abs) {
      out = out.replace(
        tag,
        tag.replace(/href\s*=\s*["'][^"']*["']/i, `href="${abs.replace(/"/g, '&quot;')}"`),
      );
    }
  }
  return out;
}

function rewriteAttrUrls(html, htmlPath, entryMap, baseUrl) {
  const attrNames = ['src', 'href', 'poster', 'data-src', 'data-href', 'data-original', 'data-lazy-src', 'data-image', 'data-background', 'data-bg', 'data-poster', 'data-thumbnail'];
  let out = html;

  for (const attr of attrNames) {
    const re = new RegExp(`(\\b${attr}\\s*=\\s*)(["'])([^"']*)\\2`, 'gi');
    out = out.replace(re, (full, prefix, quote, val) => {
      const zipPath = resolveHrefToZipPath(val, htmlPath, entryMap);
      if (zipPath) {
        return `${prefix}${quote}${demoRelativeUrl(zipPath)}${quote}`;
      }
      const abs = resolveAbsoluteAssetUrl(val, htmlPath, baseUrl);
      if (abs && abs !== val) return `${prefix}${quote}${abs}${quote}`;
      return full;
    });
  }

  out = out.replace(/\bsrcset\s*=\s*(["'])([^"']*)\1/gi, (full, quote, val) => {
    const parts = String(val || '').split(',').map((p) => p.trim()).filter(Boolean);
    const rewritten = parts.map((part) => {
      const bits = part.split(/\s+/);
      const url = bits[0];
      const descriptor = bits.slice(1).join(' ');
      const zipPath = resolveHrefToZipPath(url, htmlPath, entryMap);
      if (zipPath) return `${demoRelativeUrl(zipPath)}${descriptor ? ` ${descriptor}` : ''}`;
      const abs = resolveAbsoluteAssetUrl(url, htmlPath, baseUrl);
      if (abs && abs !== url) return `${abs}${descriptor ? ` ${descriptor}` : ''}`;
      return part;
    });
    return `srcset=${quote}${rewritten.join(', ')}${quote}`;
  });

  out = out.replace(/\bdata-srcset\s*=\s*(["'])([^"']*)\1/gi, (full, quote, val) => {
    const parts = String(val || '').split(',').map((p) => p.trim()).filter(Boolean);
    const rewritten = parts.map((part) => {
      const bits = part.split(/\s+/);
      const url = bits[0];
      const descriptor = bits.slice(1).join(' ');
      const zipPath = resolveHrefToZipPath(url, htmlPath, entryMap);
      if (zipPath) return `${demoRelativeUrl(zipPath)}${descriptor ? ` ${descriptor}` : ''}`;
      const abs = resolveAbsoluteAssetUrl(url, htmlPath, baseUrl);
      if (abs && abs !== url) return `${abs}${descriptor ? ` ${descriptor}` : ''}`;
      return part;
    });
    return `data-srcset=${quote}${rewritten.join(', ')}${quote}`;
  });

  out = out.replace(/url\(\s*(['"]?)([^'")]+)\1\s*\)/gi, (full, quote, inner) => {
    const ref = String(inner || '').trim();
    if (!ref || /^data:/i.test(ref) || /^https?:\/\//i.test(ref)) return full;
    const zipPath = resolveHrefToZipPath(ref, htmlPath, entryMap);
    if (zipPath) return `url(${quote}${demoRelativeUrl(zipPath)}${quote})`;
    const abs = resolveAbsoluteAssetUrl(ref, htmlPath, baseUrl);
    return abs ? `url(${quote}${abs}${quote})` : full;
  });

  return out;
}

async function fetchRemoteAsset(url, opts = {}) {
  const fetchImpl = opts.fetchImpl || fetch;
  const retries = Number.isInteger(opts.retries) ? Math.max(0, opts.retries) : EXTERNAL_FETCH_RETRIES;
  const sleep = opts.sleep || ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  const headers = { 'User-Agent': USER_AGENT, Accept: 'image/*,*/*;q=0.8' };
  if (opts.referer) headers.Referer = String(opts.referer);

  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      const res = await fetchImpl(url, {
        redirect: 'follow',
        signal: AbortSignal.timeout(opts.timeoutMs || FETCH_TIMEOUT_MS),
        headers,
      });
      if (res.ok) {
        const buf = Buffer.from(await res.arrayBuffer());
        if (!buf.length) return null;
        const ct = (res.headers.get('content-type') || '').split(';')[0].trim();
        return { buffer: buf, contentType: ct || 'application/octet-stream' };
      }
      const transient = res.status === 408 || res.status === 425 || res.status === 429 || res.status >= 500;
      if (!transient || attempt >= retries) return null;
    } catch (_e) {
      if (attempt >= retries) return null;
    }
    await sleep(250 * (attempt + 1));
  }
  return null;
}

function externalAssetKey(url) {
  return crypto.createHash('sha1').update(url).digest('hex').slice(0, 16);
}

function extFromUrl(url, contentType) {
  const ct = String(contentType || '').toLowerCase();
  if (ct.includes('png')) return '.png';
  if (ct.includes('jpeg') || ct.includes('jpg')) return '.jpg';
  if (ct.includes('webp')) return '.webp';
  if (ct.includes('svg')) return '.svg';
  if (ct.includes('woff2')) return '.woff2';
  if (ct.includes('woff')) return '.woff';
  if (ct.includes('css')) return '.css';
  try {
    const p = new URL(url).pathname;
    const m = /\.[a-z0-9]{2,5}$/i.exec(p);
    if (m) return m[0];
  } catch (_e) { /* ignore */ }
  return '.bin';
}

function isLikelyImageUrl(url) {
  return /\.(png|jpe?g|gif|webp|svg|avif|ico)(\?|#|$)/i.test(String(url || ''))
    || /\/images?\//i.test(String(url || ''))
    || /thumbnail|poster|vid-media|\/thumb|utility|banner|promo/i.test(String(url || ''))
    || /imgix|cloudinary|akamai|fastly|cip\.telegraph|telegraph\.co\.uk.*\/(images|store|content)/i.test(String(url || ''));
}

function collectExternalAssetCandidates(html, htmlPath, entryMap, baseUrl) {
  const images = new Set();
  const other = new Set();

  function consider(raw, forceImage) {
    const val = String(raw || '').trim();
    if (!val || val.startsWith('#') || /^data:/i.test(val) || /^javascript:/i.test(val)) return;
    const zipPath = resolveHrefToZipPath(val, htmlPath, entryMap);
    if (zipPath) return;
    const abs = resolveAbsoluteAssetUrl(val, htmlPath, baseUrl);
    if (!abs || !/^https?:\/\//i.test(abs)) return;
    if (forceImage || isLikelyImageUrl(abs)) images.add(abs);
    else other.add(abs);
  }

  function considerSrcset(val) {
    String(val || '').split(',').forEach((part) => {
      const url = part.trim().split(/\s+/)[0];
      consider(url, true);
    });
  }

  let m;
  const urlRe = /(?:src|href|poster|data-src|data-lazy-src|data-original|data-image|data-background|data-bg|data-poster|data-thumbnail|data-video-poster|content)\s*=\s*["']([^"']+)["']/gi;
  while ((m = urlRe.exec(html)) !== null) {
    const key = String(m[0].split('=')[0] || '').toLowerCase();
    const forceImage = /data-(?:src|image|background|bg|poster|thumbnail|video-poster)/.test(key);
    consider(m[1], forceImage);
  }

  const srcsetRe = /\b(?:srcset|data-srcset)\s*=\s*["']([^"']+)["']/gi;
  while ((m = srcsetRe.exec(html)) !== null) considerSrcset(m[1]);

  const cssUrlRe = /url\(\s*['"]?([^'")]+)['"]?\s*\)/gi;
  while ((m = cssUrlRe.exec(html)) !== null) consider(m[1], false);

  return { images: [...images], other: [...other] };
}

function collectUploadedAssetCandidates(entries, primaryHtmlPath, entryMap, baseUrl, opts = {}) {
  const images = new Set();
  const other = new Set();
  const local = new Set();

  function consider(raw, sourcePath, forceImage = false) {
    const val = String(raw || '').trim();
    if (!val || val.startsWith('#') || /^data:/i.test(val) || /^javascript:/i.test(val)
      || /^mailto:/i.test(val) || /^tel:/i.test(val)) return;
    const zipPath = resolveHrefToZipPath(val, sourcePath, entryMap);
    if (zipPath) {
      local.add(zipPath);
      return;
    }
    const abs = resolveAbsoluteAssetUrl(val, sourcePath, baseUrl);
    if (!abs || !/^https?:\/\//i.test(abs)) return;
    if (forceImage || isLikelyImageUrl(abs)) images.add(abs);
    else other.add(abs);
  }

  function collectSrcset(value, sourcePath) {
    String(value || '').split(',').forEach((part) => consider(part.trim().split(/\s+/)[0], sourcePath, true));
  }

  function collectCss(text, sourcePath) {
    let match;
    const cssUrlRe = /url\(\s*['"]?([^'")]+)['"]?\s*\)/gi;
    while ((match = cssUrlRe.exec(text)) !== null) consider(match[1], sourcePath, false);
    const importRe = /@import\s+(?:url\(\s*)?['"]([^'"]+)['"]/gi;
    while ((match = importRe.exec(text)) !== null) consider(match[1], sourcePath, false);
  }

  function collectHtml(text, sourcePath) {
    let tagMatch;
    const tagRe = /<([a-z][\w:-]*)\b[^>]*>/gi;
    while ((tagMatch = tagRe.exec(text)) !== null) {
      const tagName = String(tagMatch[1] || '').toLowerCase();
      const tag = tagMatch[0];
      let attrMatch;
      const attrRe = /\b([\w:-]+)\s*=\s*(["'])(.*?)\2/gi;
      while ((attrMatch = attrRe.exec(tag)) !== null) {
        const attr = String(attrMatch[1] || '').toLowerCase();
        const value = attrMatch[3];
        if (attr === 'srcset' || attr === 'data-srcset') {
          collectSrcset(value, sourcePath);
        } else if (attr === 'src' && (tagName === 'script' || tagName === 'iframe')) {
          // Production scripts/frames are removed by destaticization and must not
          // create network work for an otherwise static uploaded capture.
          continue;
        } else if (['src', 'poster', 'data-src', 'data-lazy-src', 'data-original', 'data-image',
          'data-background', 'data-bg', 'data-poster', 'data-thumbnail', 'data-video-poster'].includes(attr)) {
          const forceImage = tagName === 'img' || tagName === 'picture'
            || /(?:poster|image|background|thumbnail)/.test(attr);
          consider(value, sourcePath, forceImage);
        } else if (attr === 'href' && (tagName === 'link' || tagName === 'use' || tagName === 'image')) {
          consider(value, sourcePath, tagName === 'image');
        } else if (attr === 'content' && tagName === 'meta' && /(?:og:image|twitter:image)/i.test(tag)) {
          consider(value, sourcePath, true);
        }
      }
    }
    collectCss(text, sourcePath);
  }

  function collectJs(text, sourcePath) {
    let match;
    const jsAssetRe = /["'`]((?:https?:\/\/|\/|\.\.?\/)[^"'`\s]+?\.(?:css|m?js|png|jpe?g|gif|webp|avif|svg|ico|woff2?|ttf|otf|mp4|webm)(?:[?#][^"'`\s]*)?)["'`]/gi;
    while ((match = jsAssetRe.exec(text)) !== null) consider(match[1], sourcePath, isLikelyImageUrl(match[1]));
  }

  for (const entry of entries || []) {
    if (!entry || !entry.name || !entry.content || !entry.content.length) continue;
    const sourcePath = posixNorm(entry.name);
    const ext = path.posix.extname(sourcePath).toLowerCase();
    let text;
    if (sourcePath === posixNorm(primaryHtmlPath) && typeof opts.primaryHtml === 'string') {
      text = opts.primaryHtml;
    } else if (entry.isHtml || ext === '.html' || ext === '.htm' || ext === '.css'
      || ext === '.js' || ext === '.mjs' || ext === '.cjs') {
      text = entry.content.toString('utf8');
    } else {
      continue;
    }
    if (entry.isHtml || ext === '.html' || ext === '.htm') collectHtml(text, sourcePath);
    else if (ext === '.css') collectCss(text, sourcePath);
    else collectJs(text, sourcePath);
  }

  for (const image of images) other.delete(image);
  return { images: [...images], other: [...other], local: [...local] };
}

async function fetchAndRewriteCandidates(html, candidates, opts = {}) {
  const extraFiles = [];
  let rewritten = html;
  const max = opts.max || MAX_EXTERNAL_FETCHES;
  const wallMs = opts.wallMs || EXTERNAL_FETCH_WALL_MS;
  const started = Date.now();
  let fetched = 0;
  let attempted = 0;
  const total = candidates.length;
  let lastProgressAt = 0;
  let nextIndex = 0;
  const hits = [];

  const reportProgress = (force) => {
    if (typeof opts.onProgress !== 'function' || !total) return;
    const now = Date.now();
    if (!force && attempted > 0 && now - lastProgressAt < 2000) return;
    lastProgressAt = now;
    const fetchedNote = fetched > 0 ? `, ${fetched} fetched` : '';
    opts.onProgress(`Fetching missing assets (${attempted}/${total}${fetchedNote})…`);
  };

  reportProgress(true);

  const queue = candidates.slice(0, max);
  async function worker() {
    while (true) {
      const index = nextIndex;
      nextIndex += 1;
      if (index >= queue.length || Date.now() - started > wallMs) return;
      const absUrl = queue[index];
      attempted += 1;
      reportProgress(false);
      const hit = await fetchRemoteAsset(absUrl, {
        referer: opts.referer,
        fetchImpl: opts.fetchImpl,
        retries: opts.retries,
        timeoutMs: opts.timeoutMs,
        sleep: opts.sleep,
      });
      if (!hit) continue;
      fetched += 1;
      reportProgress(true);
      hits.push({ index, absUrl, hit });
    }
  }

  const concurrency = Math.max(1, Math.min(opts.concurrency || EXTERNAL_FETCH_CONCURRENCY, queue.length || 1));
  await Promise.all(Array.from({ length: concurrency }, () => worker()));

  const replacements = {};
  for (const { index, absUrl, hit } of hits.sort((a, b) => a.index - b.index)) {
    const rel = `_external/${externalAssetKey(absUrl)}${extFromUrl(absUrl, hit.contentType)}`;
    replacements[absUrl] = rel;
    extraFiles.push({ name: rel, content: hit.buffer, contentType: hit.contentType });
    const esc = absUrl.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    rewritten = rewritten.replace(new RegExp(esc, 'g'), rel);
  }

  reportProgress(true);

  return {
    html: rewritten,
    extraFiles,
    fetched,
    attempted,
    failed: Math.max(0, attempted - fetched),
    skipped: Math.max(0, total - fetched),
    remaining: Math.max(0, total - attempted),
    replacements,
  };
}

async function fetchMissingExternalAssets(html, htmlPath, entryMap, baseUrl, opts = {}) {
  const { images, other } = opts.candidates || collectExternalAssetCandidates(html, htmlPath, entryMap, baseUrl);
  if (!images.length && !other.length) {
    return { html, extraFiles: [], fetchedImageCount: 0, fetchedLiveCount: 0, skippedExternalCount: 0, replacements: {} };
  }

  const extraFiles = [];
  let rewritten = html;
  const fetchOpts = { referer: opts.referer || baseUrl };

  if (images.length && typeof opts.onProgress === 'function') {
    opts.onProgress(`Checking ${images.length} external image URLs…`);
  }

  const imagePass = await fetchAndRewriteCandidates(rewritten, images, {
    max: MAX_EXTERNAL_IMAGE_FETCHES,
    wallMs: EXTERNAL_IMAGE_FETCH_WALL_MS,
    referer: fetchOpts.referer,
    onProgress: opts.onProgress,
  });
  rewritten = imagePass.html;
  extraFiles.push(...imagePass.extraFiles);

  const remainingOther = other.filter((url) => !rewritten.includes(url));
  const otherPass = await fetchAndRewriteCandidates(rewritten, remainingOther, {
    max: MAX_EXTERNAL_FETCHES,
    wallMs: EXTERNAL_FETCH_WALL_MS,
    referer: fetchOpts.referer,
    onProgress: opts.onProgress,
  });
  rewritten = otherPass.html;
  extraFiles.push(...otherPass.extraFiles);

  if (typeof opts.onProgress === 'function') {
    const checked = (imagePass.attempted || 0) + (otherPass.attempted || 0);
    const got = (imagePass.fetched || 0) + (otherPass.fetched || 0);
    const skipped = images.length + other.length - got;
    opts.onProgress(`Referenced-asset fetch done (${got} fetched live, ${skipped} skipped, ${checked} checked)…`);
  }

  return {
    html: rewritten,
    extraFiles,
    fetchedImageCount: imagePass.fetched,
    fetchedLiveCount: imagePass.fetched + otherPass.fetched,
    skippedExternalCount: Math.max(0, images.length + other.length - imagePass.fetched - otherPass.fetched),
    replacements: { ...(imagePass.replacements || {}), ...(otherPass.replacements || {}) },
  };
}

function applyExternalReplacements(text, replacements) {
  let out = String(text || '');
  for (const [url, rel] of Object.entries(replacements || {})) {
    const esc = url.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    out = out.replace(new RegExp(esc, 'g'), rel);
  }
  return out;
}

/**
 * Chrome "save complete" bundles may include extra paths — keep the root HTML + its _files/ folder only.
 * @param {Array} entries
 * @param {{ name: string }} picked
 */
function filterSavePageEntries(entries, picked) {
  if (!picked || !picked.name) return entries || [];
  const rootName = posixNorm(picked.name);
  if (rootName.includes('/')) return entries || [];
  const base = rootName.replace(/\.html?$/i, '');
  const filesPrefix = `${base}_files/`;
  const hasCompanion = (entries || []).some((e) => {
    const n = posixNorm(e && e.name);
    return n && n.startsWith(filesPrefix);
  });
  if (!hasCompanion) return entries || [];
  return (entries || []).filter((e) => {
    if (!e || !e.name) return false;
    const n = posixNorm(e.name);
    return n === rootName || n.startsWith(filesPrefix);
  });
}

function sanitizeAssetPathSegment(seg) {
  let s = String(seg || '')
    .replace(/\s+/g, '-')
    .replace(/[^a-zA-Z0-9._-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
  if (!s) s = 'asset';
  if (s.length > 100) {
    const hash = crypto.createHash('sha1').update(String(seg)).digest('hex').slice(0, 8);
    const ext = path.posix.extname(s);
    const stem = ext ? s.slice(0, -ext.length) : s;
    s = `${stem.slice(0, 48)}-${hash}${ext}`;
  }
  return s;
}

function sanitizeAssetRelPath(rel) {
  const parts = String(rel || '').replace(/\\/g, '/').split('/').filter(Boolean);
  if (!parts.length) return 'asset';
  return parts.map(sanitizeAssetPathSegment).join('/');
}

function pushPathRewrite(rewrites, from, to) {
  if (!from || !to || from === to) return;
  rewrites.push({ from, to });
  const encoded = encodeURI(from);
  if (encoded !== from) rewrites.push({ from: encoded, to });
  const pct20 = from.replace(/ /g, '%20');
  if (pct20 !== from && pct20 !== encoded) rewrites.push({ from: pct20, to });
}

/**
 * Rename `{Title}_files/…` paths to short `page-files/…` keys for GCS + iframe URLs.
 * @returns {{ entries: Array, htmlRewrites: Array<{ from: string, to: string }> }}
 */
function canonicalizeSavePageAssetEntries(entries, picked) {
  if (!picked || !picked.name) return { entries: entries || [], htmlRewrites: [] };
  const rootName = posixNorm(picked.name);
  if (rootName.includes('/')) return { entries: entries || [], htmlRewrites: [] };
  const base = rootName.replace(/\.html?$/i, '');
  const filesPrefix = `${base}_files/`;
  const hasCompanion = (entries || []).some((e) => {
    const n = posixNorm(e && e.name);
    return n && n.startsWith(filesPrefix);
  });
  if (!hasCompanion) return { entries: entries || [], htmlRewrites: [] };

  const used = new Set();
  const relToCanon = new Map();
  const nameForRel = (rel) => {
    let safe = sanitizeAssetRelPath(rel);
    if (used.has(safe)) {
      const hash = crypto.createHash('sha1').update(rel).digest('hex').slice(0, 6);
      const ext = path.posix.extname(safe);
      const stem = ext ? safe.slice(0, -ext.length) : safe;
      safe = `${stem}-${hash}${ext}`;
    }
    used.add(safe);
    return safe;
  };

  const newEntries = (entries || []).map((e) => {
    if (!e || !e.name) return e;
    const n = posixNorm(e.name);
    if (!n.startsWith(filesPrefix)) return e;
    const rel = n.slice(filesPrefix.length);
    const canonName = `${SAVE_PAGE_CANON_DIR}/${nameForRel(rel)}`;
    relToCanon.set(rel, canonName);
    return { ...e, name: canonName };
  });

  const to = `${SAVE_PAGE_CANON_DIR}/`;
  const htmlRewrites = [];
  for (const [rel, canonPath] of relToCanon) {
    pushPathRewrite(htmlRewrites, `${filesPrefix}${rel}`, canonPath);
    pushPathRewrite(htmlRewrites, `./${filesPrefix}${rel}`, canonPath);
  }
  pushPathRewrite(htmlRewrites, filesPrefix, to);
  return { entries: newEntries, htmlRewrites };
}

function applyHtmlPathRewrites(html, rewrites) {
  let out = String(html || '');
  for (const rule of rewrites || []) {
    if (!rule || !rule.from || rule.from === rule.to) continue;
    out = out.split(rule.from).join(rule.to);
  }
  return out;
}

function attrValue(tag, name) {
  const m = new RegExp(`\\b${name}\\s*=\\s*(["'])([^"']*)\\1`, 'i').exec(String(tag || ''));
  return m ? m[2] : '';
}

/**
 * Prefer a logo deliberately bundled with uploaded HTML over a separately
 * scraped brand logo (for example, a bad Wikipedia match).
 * @returns {{ found: boolean, src: string, sourcePath?: string }}
 */
function findUploadedLogo(html, htmlPath, entryMap) {
  const source = String(html || '');
  const landmarkRanges = [];
  const landmarkRe = /<(header|nav)\b[^>]*>[\s\S]*?<\/\1>/gi;
  let landmark;
  while ((landmark = landmarkRe.exec(source)) !== null) {
    landmarkRanges.push([landmark.index, landmark.index + landmark[0].length]);
  }

  const candidates = [];
  const imageRe = /<img\b[^>]*>/gi;
  let match;
  while ((match = imageRe.exec(source)) !== null) {
    const tag = match[0];
    const href = attrValue(tag, 'src') || attrValue(tag, 'data-src');
    const directHit = lookupEntry(entryMap, href);
    const zipPath = resolveHrefToZipPath(href, htmlPath, entryMap) || (directHit && directHit.path);
    if (!zipPath) continue;
    const semantic = [
      attrValue(tag, 'alt'), attrValue(tag, 'class'), attrValue(tag, 'id'), href,
    ].join(' ');
    const inLandmark = landmarkRanges.some(([start, end]) => match.index >= start && match.index < end);
    let score = /(?:^|[^a-z])(?:brand[-_ ]?)?logo(?:[^a-z]|$)/i.test(semantic) ? 120 : 0;
    if (inLandmark) score += 60;
    if (/header|masthead|navbar|site-mark/i.test(semantic)) score += 35;
    if (/favicon|social|payment|partner|sponsor|rating/i.test(semantic)) score -= 100;
    const width = Number(attrValue(tag, 'width')) || 0;
    const height = Number(attrValue(tag, 'height')) || 0;
    if ((width && width <= 500) || (height && height <= 220)) score += 10;
    candidates.push({ score, index: match.index, src: demoRelativeUrl(zipPath), sourcePath: zipPath });
  }

  candidates.sort((a, b) => b.score - a.score || a.index - b.index);
  if (candidates.length && candidates[0].score >= 50) {
    return { found: true, src: candidates[0].src, sourcePath: candidates[0].sourcePath };
  }

  // Inline SVG brand marks need no copied asset, but their presence should still
  // suppress replacement with the unrelated scraped/Wikipedia logo.
  const landmarkMarkup = landmarkRanges.map(([start, end]) => source.slice(start, end)).join('\n');
  if (/<svg\b[\s\S]*?(?:logo|brand|site-mark)[\s\S]*?<\/svg>/i.test(landmarkMarkup)) {
    return { found: true, src: '' };
  }
  return { found: false, src: '' };
}

function escapeAttrValue(val) {
  return String(val || '').replace(/"/g, '&quot;');
}

function resolveDemoAssetRef(href, sourcePath, entryMap, baseUrl) {
  const zipPath = resolveHrefToZipPath(href, sourcePath, entryMap);
  if (zipPath) return demoRelativeUrl(zipPath);
  const abs = resolveAbsoluteAssetUrl(href, sourcePath, baseUrl);
  return abs || '';
}

function parseParticleVideosJson(particleHtml) {
  const m = /window\.videos\s*=\s*(\[[\s\S]*?\])\s*;/i.exec(String(particleHtml || ''));
  if (!m) return [];
  try {
    const parsed = JSON.parse(m[1]);
    return Array.isArray(parsed) ? parsed : [];
  } catch (_e) {
    return [];
  }
}

function pickParticlePosterUrl(particleHtml, particlePath, entryMap, baseUrl) {
  const hay = String(particleHtml || '');

  const posterImg = (/<img\b[^>]*\bid\s*=\s*["']videoPoster["'][^>]*>/i.exec(hay) || [])[0];
  if (posterImg) {
    const src = attrValue(posterImg, 'src');
    const resolved = resolveDemoAssetRef(src, particlePath, entryMap, baseUrl);
    if (resolved) return resolved;
  }

  const videoOpen = (/<video\b[^>]*>/i.exec(hay) || [])[0];
  if (videoOpen) {
    const poster = attrValue(videoOpen, 'poster');
    const resolved = resolveDemoAssetRef(poster, particlePath, entryMap, baseUrl);
    if (resolved) return resolved;
  }

  for (const rendition of parseParticleVideosJson(hay)) {
    const candidates = [
      rendition.poster,
      rendition.thumbnail,
      rendition.posters && rendition.posters.high,
      rendition.posters && rendition.posters.low,
    ].filter(Boolean);
    for (const url of candidates) {
      const resolved = resolveDemoAssetRef(url, particlePath, entryMap, baseUrl);
      if (resolved) return resolved;
    }
  }
  return '';
}

function pickParticleMp4Url(particleHtml, particlePath, entryMap, baseUrl) {
  for (const rendition of parseParticleVideosJson(particleHtml)) {
    const candidates = [rendition.url, rendition.fallback].filter(Boolean);
    for (const url of candidates) {
      if (!/\.mp4(\?|#|$)/i.test(String(url))) continue;
      const zipPath = resolveHrefToZipPath(url, particlePath, entryMap);
      if (zipPath) return demoRelativeUrl(zipPath);
      if (/^https?:\/\//i.test(url)) return url;
      const abs = resolveAbsoluteAssetUrl(url, particlePath, baseUrl);
      if (abs) return abs;
    }
  }
  return '';
}

function buildParticleVideoShell(posterUrl, mp4Url) {
  const poster = escapeAttrValue(posterUrl);
  if (mp4Url) {
    const src = escapeAttrValue(mp4Url);
    return [
      '<figure class="aep-demo-video-shell aep-demo-particle-shell">',
      `<video class="aep-demo-particle-video" controls playsinline preload="metadata" poster="${poster}" src="${src}"></video>`,
      '</figure>',
    ].join('');
  }
  return `<img class="aep-demo-video-poster aep-demo-particle-poster" src="${poster}" alt="" loading="lazy" decoding="async" />`;
}

/**
 * Saved Telegraph particle videos ship as local iframe HTML + poster JPG in the bundle.
 * Replace autoplay iframe shells with poster (or bundled mp4 when present) before polish strips iframes.
 */
function promoteParticleVideoPosters(html, htmlPath, entryMap, baseUrl) {
  return String(html || '').replace(
    /<div\b[^>]*\bpart-wrp-autoplay-video\b[^>]*>[\s\S]*?<\/div>/gi,
    (block) => {
      if (/aep-demo-video-poster|aep-demo-particle-shell/i.test(block)) return block;
      const iframe = (/<iframe\b[^>]*>/i.exec(block) || [])[0];
      if (!iframe) return block;
      const src = attrValue(iframe, 'src');
      const particlePath = resolveHrefToZipPath(src, htmlPath, entryMap);
      if (!particlePath) return block;
      const hit = lookupEntry(entryMap, particlePath);
      if (!hit || !hit.content) return block;
      const particleHtml = hit.content.toString('utf8');
      const posterUrl = pickParticlePosterUrl(particleHtml, particlePath, entryMap, baseUrl);
      if (!posterUrl) return block;
      const mp4Url = pickParticleMp4Url(particleHtml, particlePath, entryMap, baseUrl);
      return buildParticleVideoShell(posterUrl, mp4Url);
    },
  );
}

function fillMissingMetadata(html, record, preferredLogo) {
  let out = html;
  const brand = record.brandName || record.customerName || 'Brand';
  const about = (record.analysis && !record.analysis.skipped && record.analysis.about) || '';
  const page = (record.crawlSummary && record.crawlSummary.pages && record.crawlSummary.pages[0]) || {};
  const logo = preferredLogo !== undefined
    ? preferredLogo
    : record.customerLogo && (record.customerLogo.url || record.customerLogo.thumbnailUrl);

  if (!/<title[^>]*>[\s\S]*?<\/title>/i.test(out) && (page.title || brand)) {
    out = out.replace(/<head([^>]*)>/i, `<head$1>\n  <title>${escapeHtml(page.title || brand)}</title>`);
  }
  if (!/<meta[^>]+name\s*=\s*["']description["']/i.test(out) && (about || page.description)) {
    out = out.replace(
      /<head([^>]*)>/i,
      `<head$1>\n  <meta name="description" content="${escapeHtml(about || page.description || '')}">`,
    );
  }
  if (logo && !/<meta[^>]+property\s*=\s*["']og:image["']/i.test(out)) {
    out = out.replace(
      /<head([^>]*)>/i,
      `<head$1>\n  <meta property="og:image" content="${escapeHtml(logo)}">`,
    );
  }
  return out;
}

function escapeHtml(s) {
  return String(s || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function injectLabChrome(html, slug, prefix) {
  const strip = `
  <div hidden data-demo-env-strip-mount="site-clone-minimal" data-demo-env-strip-prefix="${prefix}"></div>
  <link rel="stylesheet" href="${PV_REL}/style.css">
  <link rel="stylesheet" href="${PV_REL}/home.css">
  <link rel="stylesheet" href="${PV_REL}/aep-demo-env-bar.css">
  <link rel="stylesheet" href="${PV_REL}/aep-profile-drawer.css?v=shared-demo-contract-v2">
  <link rel="stylesheet" href="${PV_REL}/aep-theme.css">
  <script src="${PV_REL}/firebase-database-config.js"></script>
  <script src="https://www.gstatic.com/firebasejs/10.14.1/firebase-app-compat.js"></script>
  <script src="https://www.gstatic.com/firebasejs/10.14.1/firebase-auth-compat.js"></script>
  <script src="${PV_REL}/aep-global-sandbox.js"></script>
  <script src="${PV_REL}/aep-lab-sandbox-sync.js"></script>
  <script src="${PV_REL}/email-cache.js"></script>
  <script src="${PV_REL}/identity-picker.js"></script>
  <script src="${PV_REL}/aep-profile-drawer.js?v=shared-demo-contract-v2"></script>
  <script src="${PV_REL}/demo-tags-injection.js"></script>
  <script src="${PV_REL}/aep-demo-env-bar.js"></script>
  <script src="${PV_REL}/shared/env-bar.js?v=canonical-demo-recipes-v1"></script>
  <script src="demo-lab.js"></script>`;

  if (/<\/body>/i.test(html)) {
    return html.replace(/<\/body>/i, `${strip}\n</body>`);
  }
  return html + strip;
}

function buildDemoLabScript(slug, prefix) {
  return `(function () {
  'use strict';
  var PREFIX = '${prefix}';
  window.envBarConfig = window.envBarConfig || { prefix: PREFIX, mode: 'minimal', mountLayout: 'site-clone-minimal' };
  if (typeof window.envBar !== 'undefined' && typeof window.envBar.init === 'function') {
    window.envBar.init(window.envBarConfig);
  }
  if (typeof DemoProfileDrawer !== 'undefined' && DemoProfileDrawer.init) {
    DemoProfileDrawer.init({
      emailInputId: 'customerEmail',
      profileOpenClass: '${slug}-demo-page--profile-open',
      viewName: '${slug} demo',
      fetchBrowserEcidOnInit: true,
    });
  }
})();`;
}

function contentTypeForPath(name) {
  const n = String(name || '').toLowerCase();
  if (n.endsWith('.html') || n.endsWith('.htm')) return 'text/html; charset=utf-8';
  if (n.endsWith('.css')) return 'text/css; charset=utf-8';
  if (n.endsWith('.js')) return 'application/javascript; charset=utf-8';
  if (n.endsWith('.png')) return 'image/png';
  if (n.endsWith('.jpg') || n.endsWith('.jpeg')) return 'image/jpeg';
  if (n.endsWith('.svg')) return 'image/svg+xml';
  if (n.endsWith('.woff2')) return 'font/woff2';
  if (n.endsWith('.woff')) return 'font/woff';
  if (n.endsWith('.gif')) return 'image/gif';
  if (n.endsWith('.webp')) return 'image/webp';
  if (n.endsWith('.ico')) return 'image/x-icon';
  return 'application/octet-stream';
}

/**
 * @param {{ entries: Array, baseUrl: string, record: object, slug: string, prefix: string }} opts
 * @returns {Promise<{ files: Array, primaryHtmlPath: string, sourceHtmlPath: string }|null>}
 */
async function buildDemoFromUpload(opts) {
  const allEntries = opts.entries || [];
  const picked = pickPrimaryHtml(allEntries);
  if (!picked) return null;

  const filtered = filterSavePageEntries(allEntries, picked);
  const { entries, htmlRewrites } = canonicalizeSavePageAssetEntries(filtered, picked);
  const entryMap = buildEntryMap(entries);
  const baseUrl = normaliseBaseUrl(opts.baseUrl || opts.record && (opts.record.baseUrl || opts.record.url));
  const htmlPath = picked.name;
  let html = picked.entry.content.toString('utf8');

  html = applyHtmlPathRewrites(html, htmlRewrites);
  html = demoPolish.stripDocumentBaseTags(html);
  html = demoPolish.promoteLazyImages(html);
  html = demoPolish.promotePictureSources(html);
  const referencedAssets = collectUploadedAssetCandidates(entries, htmlPath, entryMap, baseUrl, {
    primaryHtml: html,
  });
  if (typeof opts.onProgress === 'function') opts.onProgress('Inlining CSS and rewriting asset paths…');
  html = inlineStylesheets(html, htmlPath, entryMap, baseUrl);
  html = rewriteAttrUrls(html, htmlPath, entryMap, baseUrl);
  html = promoteParticleVideoPosters(html, htmlPath, entryMap, baseUrl);
  if (typeof opts.onProgress === 'function') {
    const missingCount = referencedAssets.images.length + referencedAssets.other.length;
    opts.onProgress(missingCount
      ? `Checking ${missingCount} missing assets referenced by the upload…`
      : 'All uploaded-file asset references resolve locally…');
  }
  const external = await fetchMissingExternalAssets(html, htmlPath, entryMap, baseUrl, {
    referer: baseUrl,
    onProgress: opts.onProgress,
    candidates: referencedAssets,
  });
  if (external.skippedExternalCount) {
    console.log('[brandScraperDemoFromUpload] referenced assets unavailable', {
      count: external.skippedExternalCount,
      htmlPath,
    });
  }
  html = external.html;
  if (typeof opts.onProgress === 'function') opts.onProgress('Polishing and normalizing captured HTML…');
  html = demoPolish.polishDemoHtml(html);

  const uploadedLogo = findUploadedLogo(html, htmlPath, entryMap);

  const logoAsset = uploadedLogo.found
    ? null
    : await demoPolish.resolveCustomerLogoAsset(opts.record || {}, {
      sandbox: opts.sandbox,
      scrapeId: opts.scrapeId,
    });
  if (logoAsset) {
    const logoRel = `${demoPolish.LOGO_REL_PREFIX}${logoAsset.ext}`;
    const logoSrc = opts.slug
      ? demoPolish.profileViewerDemoAssetUrl(opts.slug, logoRel)
      : demoRelativeUrl(logoRel);
    external.extraFiles.push({
      name: logoRel,
      content: logoAsset.buffer,
      contentType: logoAsset.contentType,
    });
    html = demoPolish.applyCustomerLogoFallback(
      html,
      htmlPath,
      entryMap,
      logoSrc,
      resolveHrefToZipPath,
    );
  }

  html = fillMissingMetadata(
    html,
    opts.record || {},
    uploadedLogo.found ? uploadedLogo.src : undefined,
  );
  // This is deliberately the last captured-page pass and the first script injection:
  // remove production JS, add deterministic AJO anchors, then add offline-only glue.
  html = htmlNormalize.normalizeCapturedHtml(html);
  if (!opts.skipLabChrome) {
    html = injectLabChrome(html, opts.slug, opts.prefix);
  } else {
    let logoSrcForLogin = uploadedLogo.src || '';
    if (!logoSrcForLogin && logoAsset) {
      const logoRelPath = `${demoPolish.LOGO_REL_PREFIX}${logoAsset.ext}`;
      logoSrcForLogin = opts.slug
        ? demoPolish.profileViewerDemoAssetUrl(opts.slug, logoRelPath)
        : demoRelativeUrl(logoRelPath);
    }
    html = siteCloneLogin.injectSiteCloneLogin(
      html,
      siteCloneLogin.buildSiteCloneLoginConfig({
        fileSlug: opts.slug,
        record: opts.record || {},
        logoSrc: logoSrcForLogin,
      }),
    );
  }

  const files = [];
  files.push({
    name: 'index.html',
    content: Buffer.from(html, 'utf8'),
    contentType: 'text/html; charset=utf-8',
  });
  files.push(htmlNormalize.genericSiteGlueFile());
  if (!opts.skipLabChrome) {
    files.push({
      name: 'demo-lab.js',
      content: Buffer.from(buildDemoLabScript(opts.slug, opts.prefix), 'utf8'),
      contentType: 'application/javascript; charset=utf-8',
    });
  }

  let includedLocalAssetCount = 0;
  for (const e of entries) {
    if (!e || !e.name || !e.content || !e.content.length) continue;
    if (/\.html?$/i.test(e.name)) continue;
    if (demoPolish.isAdBundleEntry(e.name, e.content)) continue;
    const name = posixNorm(e.name);
    if (!name || name === 'index.html' || name === htmlNormalize.GENERIC_SITE_GLUE_NAME) continue;
    let content = e.content;
    if (/\.(?:css|m?js|cjs)$/i.test(name) && external.replacements && Object.keys(external.replacements).length) {
      content = Buffer.from(applyExternalReplacements(content.toString('utf8'), external.replacements), 'utf8');
    }
    files.push({
      name,
      content,
      contentType: contentTypeForPath(name),
    });
    includedLocalAssetCount += 1;
  }

  for (const f of external.extraFiles) {
    files.push(f);
  }

  const assetSummary = {
    localAssets: includedLocalAssetCount,
    totalLocalAssets: includedLocalAssetCount,
    referencedLocalAssets: referencedAssets.local.length,
    referencedMissingAssets: referencedAssets.images.length + referencedAssets.other.length,
    fetchedLive: external.fetchedLiveCount || 0,
    skipped: external.skippedExternalCount || 0,
  };
  assetSummary.message = `${assetSummary.localAssets}/${assetSummary.totalLocalAssets} local, ${assetSummary.fetchedLive} fetched live, ${assetSummary.skipped} skipped`;
  if (typeof opts.onProgress === 'function') opts.onProgress(`Upload assets complete — ${assetSummary.message}`);

  return {
    files,
    primaryHtmlPath: 'index.html',
    sourceHtmlPath: htmlPath,
    usesUploadedLogo: uploadedLogo.found,
    uploadedLogoPath: uploadedLogo.sourcePath || null,
    assetSummary,
  };
}

module.exports = {
  pickPrimaryHtml,
  findBrowserSavePageRoot,
  scoreHtmlCandidate,
  buildEntryMap,
  resolveAbsoluteAssetUrl,
  resolveHrefToZipPath,
  inlineStylesheets,
  rewriteAttrUrls,
  filterSavePageEntries,
  canonicalizeSavePageAssetEntries,
  applyHtmlPathRewrites,
  sanitizeAssetRelPath,
  promoteParticleVideoPosters,
  pickParticlePosterUrl,
  collectExternalAssetCandidates,
  collectUploadedAssetCandidates,
  fetchRemoteAsset,
  findUploadedLogo,
  fetchAndRewriteCandidates,
  buildDemoFromUpload,
  demoRelativeUrl,
};
