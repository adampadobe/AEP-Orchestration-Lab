'use strict';

// Bodies arrive as decoded strings; message headers are not passed in.
const MAX_BODY_CHARS = 256 * 1024;
const MAX_HEADER_CHARS = 8192;
const MAX_URL_CHARS = 8192; // AJO tracking redirects routinely exceed 4096 characters.
const MAX_LINKS = 50;
const MAX_IMAGES = 20;
const MAX_TAGS = 10000;
const MAX_LABEL_CHARS = 120;
const DISPLAY_CONTROLS = /[\u0000-\u001f\u007f-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;
const HAS_DISPLAY_CONTROLS = /[\u0000-\u001f\u007f-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069]/;
const URL_TEXT = /(?:https?:\/\/|www\.|mailto:)\S+|[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}|(?:^|[\s(])[A-Z0-9.-]+\.[A-Z]{2,}(?::\d+)?(?:[/?#][^\s)]*)?/i;
const UNSUBSCRIBE = /\b(?:unsubscribe|un[\s_-]+subscribe|opt[\s_-]*out|manage\s+(?:email\s+)?preferences|email\s+preferences|stop\s+(?:receiving|emails?)|remove\s+me|cancel\s+(?:my\s+)?subscription)\b/i;
const INERT = new Set(['script', 'style', 'form', 'textarea', 'title', 'template', 'noscript', 'svg', 'math', 'iframe', 'object', 'xmp', 'plaintext']);
const RAW_TEXT = new Set(['script', 'style', 'textarea', 'title', 'xmp', 'iframe']);
const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr']);

function decodeEntities(value) {
  const named = { amp: '&', quot: '"', apos: "'", lt: '<', gt: '>', colon: ':', sol: '/', tab: '\t', newline: '\n' };
  return value.replace(/&(#(?:x[0-9a-f]+|[0-9]+)|[a-z]+);/gi, (whole, entity) => {
    if (entity[0] !== '#') return named[entity.toLowerCase()] ?? whole;
    const hex = entity[1].toLowerCase() === 'x';
    const code = Number.parseInt(entity.slice(hex ? 2 : 1), hex ? 16 : 10);
    return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff)
      ? String.fromCodePoint(code) : '\ufffd';
  });
}

function httpsUrl(value) {
  if (typeof value !== 'string' || value.length > MAX_URL_CHARS) return null;
  const text = decodeEntities(value).trim();
  if (!/^https:\/\//i.test(text) || /[\u0000-\u0020\u007f\\]/.test(text)) return null;
  try {
    const parsed = new URL(text);
    if (parsed.protocol !== 'https:' || !parsed.hostname || parsed.username || parsed.password) return null;
    return parsed.href.length <= MAX_URL_CHARS ? parsed.href : null;
  } catch {
    return null;
  }
}

function isUnsubscribe(text) {
  const decoded = decodeEntities(text);
  if (UNSUBSCRIBE.test(decoded)) return true;
  try {
    return UNSUBSCRIBE.test(decodeURIComponent(decoded));
  } catch {
    return false;
  }
}

function isSafeGmailLinkLabel(value) {
  return typeof value === 'string' && value.length > 0 && value.length <= MAX_LABEL_CHARS &&
    value === value.trim() && !HAS_DISPLAY_CONTROLS.test(value) && !URL_TEXT.test(value);
}

function displayLabel(value, kind, index) {
  const decoded = typeof value === 'string' ? decodeEntities(value) : '';
  const normalized = decoded.replace(DISPLAY_CONTROLS, ' ').replace(/\s+/g, ' ').trim();
  if (!normalized || URL_TEXT.test(normalized)) {
    return kind === 'unsubscribe' ? `Unsubscribe link ${index}` : `Link ${index}`;
  }
  const label = normalized.length <= MAX_LABEL_CHARS
    ? normalized : `${normalized.slice(0, MAX_LABEL_CHARS - 1).trimEnd()}…`;
  return isSafeGmailLinkLabel(label)
    ? label : (kind === 'unsubscribe' ? `Unsubscribe link ${index}` : `Link ${index}`);
}

function tagEnd(html, start) {
  let quote = '';
  for (let i = start; i < html.length; i++) {
    const c = html[i];
    if (quote) {
      if (c === quote) quote = '';
    } else if (c === '"' || c === "'") {
      quote = c;
    } else if (c === '>') {
      return i;
    }
  }
  return -1;
}

function attribute(tag, name) {
  const attrs = tag.replace(/^<\s*[a-z][a-z0-9:-]*/i, '').replace(/\/?>$/, '');
  const pattern = /([^\s"'<>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'`=<>]+)))?/g;
  let match;
  let value = null;
  let count = 0;
  while ((match = pattern.exec(attrs))) {
    if (match[1].toLowerCase() === name) {
      count++;
      value = match[2] ?? match[3] ?? match[4] ?? '';
    }
  }
  return count === 1 ? value : null;
}

function headerValues(headers, name) {
  if (!Array.isArray(headers)) return [];
  return headers.slice(0, 100)
    .filter((header) => header && typeof header.name === 'string' &&
      header.name.toLowerCase() === name && typeof header.value === 'string')
    .map((header) => header.value.slice(0, MAX_HEADER_CHARS));
}

function extractGmailLinks(message, options = {}) {
  const diagnostics = {
    headers: Array.isArray(options?.headers) ? 'provided' : 'unavailable',
    unsupportedMailto: false,
    unsupportedOneClickPost: false,
    truncated: false,
    invalidLinks: 0,
  };
  const links = new Map();
  const images = new Set();
  const postUrls = new Set();
  const headers = options?.headers;
  const oneClick = headerValues(headers, 'list-unsubscribe-post').some((value) =>
    /(?:^|[;\s])list-unsubscribe\s*=\s*one-click(?:[;\s]|$)/i.test(value));
  const listHeaders = headerValues(headers, 'list-unsubscribe');
  diagnostics.unsupportedOneClickPost = oneClick;

  function add(raw, kind, source, label = '') {
    const url = httpsUrl(raw);
    if (!url) {
      diagnostics.invalidLinks++;
      return;
    }
    const old = links.get(url);
    if (old) {
      if (kind === 'unsubscribe') old.kind = kind;
    } else if (links.size < MAX_LINKS) {
      links.set(url, { url, kind, source, label: displayLabel(label, kind, links.size + 1) });
    } else {
      diagnostics.truncated = true;
    }
  }

  for (const header of listHeaders) {
    const entries = header.matchAll(/<([^<>]{1,4096})>/g);
    for (const entry of entries) {
      const value = entry[1].trim();
      if (/^mailto:/i.test(value)) {
        diagnostics.unsupportedMailto = true;
      } else if (oneClick) {
        const url = httpsUrl(value);
        if (url) postUrls.add(url);
      } else {
        add(value, 'unsubscribe', 'list-unsubscribe', 'Unsubscribe from email list');
      }
    }
  }

  const htmlValue = typeof message?.htmlBody === 'string' ? message.htmlBody : '';
  const plainValue = typeof message?.plaintextBody === 'string' ? message.plaintextBody : '';
  const body = (htmlValue || plainValue).slice(0, MAX_BODY_CHARS);
  if ((htmlValue || plainValue).length > MAX_BODY_CHARS) diagnostics.truncated = true;

  if (htmlValue) {
    let position = 0;
    let tags = 0;
    let anchor = null;
    const inert = [];
    function appendText(target, text) {
      if (anchor.text.length + anchor.altText.length + text.length > 512) anchor.oversized = true;
      const currentLength = anchor.text.length + anchor.altText.length;
      anchor[target] += text.slice(0, Math.max(0, 512 - currentLength));
    }
    while (position < body.length) {
      const start = body.indexOf('<', position);
      if (start < 0) break;
      if (anchor && !inert.length) {
        appendText('text', body.slice(position, start));
      }
      if (body.startsWith('<!--', start)) {
        const end = body.indexOf('-->', start + 4);
        if (end < 0) break;
        position = end + 3;
        continue;
      }
      const end = tagEnd(body, start + 1);
      if (end < 0) break;
      if (++tags > MAX_TAGS) {
        diagnostics.truncated = true;
        break;
      }
      const tag = body.slice(start, end + 1);
      position = end + 1;
      const match = /^<\s*(\/?)\s*([a-z][a-z0-9:-]*)(?=[\s/>])/i.exec(tag);
      if (!match) continue;
      const closing = Boolean(match[1]);
      const name = match[2].toLowerCase();
      if (inert.length) {
        if (closing && name === inert[inert.length - 1]) inert.pop();
        else if (!closing && RAW_TEXT.has(name)) {
          const closePattern = new RegExp(`<\\/\\s*${name}\\s*>`, 'ig');
          closePattern.lastIndex = position;
          const close = closePattern.exec(body);
          if (!close) break;
          position = closePattern.lastIndex;
        } else if (!closing && INERT.has(name) && !VOID.has(name)) inert.push(name);
        continue;
      }
      if (!closing && INERT.has(name)) {
        anchor = null;
        if (RAW_TEXT.has(name)) {
          const closePattern = new RegExp(`<\\/\\s*${name}\\s*>`, 'ig');
          closePattern.lastIndex = position;
          const close = closePattern.exec(body);
          if (!close) break;
          position = closePattern.lastIndex;
        } else {
          inert.push(name);
        }
        continue;
      }
      if (name === 'img' && !closing) {
        const src = httpsUrl(attribute(tag, 'src'));
        // Open-tracking pixels usually sit at the end of the body, so keep the latest ones.
        if (src) {
          images.delete(src);
          images.add(src);
          if (images.size > MAX_IMAGES) images.delete(images.values().next().value);
        }
        const alt = anchor && attribute(tag, 'alt');
        if (alt) appendText('altText', ` ${alt} `);
      }
      if (name !== 'a') continue;
      if (!closing) {
        anchor = { href: attribute(tag, 'href'), ariaLabel: attribute(tag, 'aria-label'), text: '', altText: '' };
      } else if (anchor) {
        const text = decodeEntities(anchor.text).replace(/\s+/g, ' ').trim();
        const altText = decodeEntities(anchor.altText).replace(/\s+/g, ' ').trim();
        const ariaLabel = decodeEntities(anchor.ariaLabel || '').replace(/\s+/g, ' ').trim();
        if (!anchor.oversized && anchor.href !== null) {
          const classification = isUnsubscribe(`${ariaLabel} ${text} ${altText}`) || isUnsubscribe(anchor.href)
            ? 'unsubscribe' : 'click';
          add(anchor.href, classification, 'html', ariaLabel || text || altText);
        }
        anchor = null;
      }
    }
  } else if (plainValue) {
    // Restrict plain-text extraction to standalone URL lines: Gmail may generate
    // markdown from HTML, including image URLs, when no plain body is present.
    let previousLine = '';
    for (const line of body.split(/\r?\n/)) {
      const text = line.trim();
      if (/^https:\/\/\S+$/i.test(text)) {
        const kind = isUnsubscribe(text) || isUnsubscribe(previousLine) ? 'unsubscribe' : 'click';
        add(text, kind, 'plaintext', previousLine);
      }
      previousLine = text;
    }
  }

  for (const url of postUrls) links.delete(url);
  if (oneClick) {
    for (const [url, link] of links) {
      if (link.kind === 'unsubscribe') links.delete(url);
    }
  }
  const resultLinks = [...links.values()];
  return {
    links: options?.includeLabels === true
      ? resultLinks
      : resultLinks.map(({ url, kind, source }) => ({ url, kind, source })),
    ...(options?.includeImages === true ? { images: [...images] } : {}),
    diagnostics,
  };
}

module.exports = { extractGmailLinks, isSafeGmailLinkLabel };
