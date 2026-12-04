'use strict';

const { DOMParser } = require('@xmldom/xmldom');
const { PRODUCTS, SOURCES } = require('./releaseNotesProducts');

const HIGHLIGHT_LIMIT = 8;
const BODY_MAX = 220;
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December'];
const MONTH_PATTERN = MONTHS.map((month) => `${month}|${month.slice(0, 3)}`).join('|');

function stripMarkdown(text) {
  return String(text || '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[\!BADGE[^\]]*\](?:\{[^}]*\})?/gi, '')
    .replace(/\[\!(?:DNL|UICONTROL)\s+([^\]]+)\]/gi, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\{[^}]*\}/g, '')
    .replace(/&nbsp;|&#160;/g, ' ')
    .replace(/&amp;|&#x26;/gi, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/(\*\*|__|`)/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function truncateBody(body, max = BODY_MAX) {
  const cleaned = stripMarkdown(body);
  return cleaned.length <= max ? cleaned : `${cleaned.slice(0, max - 1)}…`;
}

function inferBadge(text) {
  const t = String(text || '');
  if (/\bcoming soon\b|\bprerelease\b/i.test(t)) return 'Soon';
  if (/\blimited availability\b|\(LA\)/i.test(t)) return 'LA';
  if (/\bbeta\b/i.test(t) && !/formerly in beta|now generally available/i.test(t)) return 'Beta';
  if (/\bfix\b|fixed an issue|fixes and improvements/i.test(t)) return 'Fix';
  if (/generally available|general availability|\bGA\b|now available to all/i.test(t)) return 'GA';
  if (/\binfra\b|infrastructure/i.test(t)) return 'Infra';
  if (/\bnew\b/i.test(t)) return 'New';
  return 'Update';
}

function monthInfo(text) {
  const cleaned = stripMarkdown(text);
  const numeric = cleaned.match(/\b(20\d{2})[.-](\d{2})[.-](\d{2})\b/);
  if (numeric) {
    const iso = numeric.slice(1).join('-');
    const date = new Date(`${iso}T00:00:00Z`);
    if (!Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === iso) {
      return { periodId: iso.slice(0, 7), period: `${MONTHS[date.getUTCMonth()]} ${date.getUTCFullYear()}`, releaseDate: iso };
    }
  }
  const match = cleaned.match(new RegExp(`\\b(${MONTH_PATTERN})\\s+(?:(\\d{1,2}),?\\s+)?['’]?(20\\d{2}|\\d{2})\\b`, 'i'));
  if (!match) return null;
  const month = MONTHS.findIndex((name) => name.toLowerCase().startsWith(match[1].toLowerCase()));
  if (month < 0) return null;
  const year = match[3].length === 2 ? `20${match[3]}` : match[3];
  const periodId = `${year}-${String(month + 1).padStart(2, '0')}`;
  const releaseDate = match[2] ? `${periodId}-${match[2].padStart(2, '0')}` : null;
  if (releaseDate) {
    const date = new Date(`${releaseDate}T00:00:00Z`);
    if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== releaseDate) return null;
  }
  return { periodId, period: `${MONTHS[month]} ${year}`, releaseDate };
}

function parseAepPeriod(markdown) {
  const title = String(markdown).match(/^title:\s*Adobe Experience Platform Release Notes\s+(.+)/im)?.[1];
  return monthInfo(title || '')?.period
    || monthInfo(String(markdown).match(/Release date:\s*([^\n*]+)/i)?.[1] || '')?.period
    || 'Current';
}

function blocks(markdown, level) {
  const re = new RegExp(`^#{${level}} ([^\\n]+)\\n`, 'gm');
  const matches = [...String(markdown).matchAll(re)];
  return matches.map((match, index) => ({
    heading: stripMarkdown(match[1]),
    anchor: match[1].match(/\{#([^}]+)\}/)?.[1],
    body: String(markdown).slice(match.index + match[0].length, matches[index + 1]?.index ?? markdown.length),
  }));
}

function availability(text) {
  const value = String(text).match(/Availability date:\s*([^<\n]+)/i)?.[1];
  return value ? monthInfo(value)?.releaseDate || null : null;
}

function item(title, body, original = body) {
  return {
    title: stripMarkdown(title).replace(/:\s*$/, ''),
    body: truncateBody(body),
    badge: inferBadge(`${title} ${original}`),
    availableOn: availability(original),
  };
}

function parseMarkdownTableRows(sectionText) {
  const rows = [];
  for (const line of String(sectionText || '').split('\n')) {
    if (!line.trim().startsWith('|') || /^\s*\|[\s:|-]+\|\s*$/.test(line)) continue;
    const cols = line.trim().replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map((cell) => cell.trim());
    const title = stripMarkdown(cols[0]).toLowerCase();
    if (cols.length < 2 || !title || /^(feature|fix|source|description|capability|area|feature and description)$/.test(title)) continue;
    rows.push(item(cols[0], cols[1]));
  }
  return rows;
}

function parseAjoHtmlTables(sectionText) {
  return [...String(sectionText || '').matchAll(/<table\b[^>]*>[\s\S]*?<\/table>/gi)].flatMap(([table]) => {
    const title = table.match(/<th\b[^>]*>([\s\S]*?)<\/th>/i)?.[1];
    const body = table.match(/<td\b[^>]*>([\s\S]*?)<\/td>/i)?.[1];
    if (!title || !body) return [];
    return [item(title, body.match(/<p\b[^>]*>([\s\S]*?)<\/p>/i)?.[1] || body, table)];
  });
}

function parseBullets(text) {
  const matches = [...String(text).matchAll(/^\*\s+\*\*([^*]+)\*\*\s*(?:[-–—:]\s*)?/gm)];
  return matches.flatMap((match, index) => {
    const body = String(text).slice(match.index + match[0].length, matches[index + 1]?.index ?? text.length)
      .split(/\n(?:#{1,6} |<table|\+\+\+)/)[0];
    return stripMarkdown(body) ? [item(match[1], body)] : [];
  });
}

function parseHeadingItems(text) {
  return blocks(text, 3).filter((block) => !/fixes|earlier|prerelease/i.test(block.heading))
    .flatMap((block) => {
      const body = block.body.split(/\n\s*\n/).map(stripMarkdown).find((p) => p && !p.startsWith('>'));
      return body ? [item(block.heading, body, block.body)] : [];
    });
}

function parseItems(text) {
  // Coming-soon accordions are not current releases, even when they share a month.
  const clean = text.replace(/\+\+\+[^\n]*coming soon[^\n]*\n([\s\S]*?)\+\+\+/gi,
    (_match, body) => `\n${body.replace(/^\*\s+\*\*([^*]+)\*\*/gm, '* **$1** - Coming soon:')}\n`);
  const items = [...parseMarkdownTableRows(clean), ...parseAjoHtmlTables(clean), ...parseBullets(clean)];
  return items.length ? items : parseHeadingItems(clean);
}

function release(info, sections, url) {
  return { ...info, sourceUrl: url, sections: sections.filter((section) => section.items.length) };
}

function singleProduct(id, releases, releaseNotesUrl) {
  const latest = releases[0];
  const sections = latest?.sections || [];
  return {
    ...PRODUCTS.find((product) => product.id === id),
    releaseNotesUrl,
    releases,
    sections,
    highlights: sections.flatMap((section) => section.items).slice(0, HIGHLIGHT_LIMIT),
  };
}

function parseAepProducts(markdown, url) {
  const info = monthInfo(markdown.match(/Release date:\s*([^\n*]+)/i)?.[1] || parseAepPeriod(markdown));
  if (!info) throw new Error('AEP release period was not found');
  const sections = blocks(markdown, 2).map((block) => ({
    title: block.heading,
    items: parseItems(block.body.split(/\*\*Fixes and improvements\*\*/i)[0]),
  }));
  const cdp = new Set(['Destinations', 'Real-Time Customer Profile', 'Segmentation Service']);
  return ['aep', 'cdp'].map((id) => singleProduct(id, [release(info,
    sections.filter((section) => cdp.has(section.title) === (id === 'cdp')), url)], url));
}

function parseAjoProducts(markdown, url) {
  const products = PRODUCTS.filter((product) => product.sourceId === 'ajo');
  const releases = Object.fromEntries(products.map((product) => [product.id, []]));
  let datedBlocks = 0;
  for (const block of blocks(markdown, 2)) {
    const info = monthInfo(block.heading);
    if (!info) continue;
    datedBlocks++;
    const grouped = {};
    for (const section of blocks(block.body, 3)) {
      const id = /journeys/i.test(section.heading) ? 'ajoJ'
        : /campaigns/i.test(section.heading) ? 'ajoC'
          : /decisioning/i.test(section.heading) ? 'ajoDecisioning' : 'ajo';
      const items = parseItems(section.body);
      if (!items.length && stripMarkdown(section.body) && !/\bno (?:new )?(?:features|updates|changes)\b/i.test(section.body)) {
        throw new Error(`AJO ${section.heading} features could not be parsed`);
      }
      (grouped[id] ||= []).push({ title: section.heading, items });
    }
    for (const [id, sections] of Object.entries(grouped)) {
      releases[id].push(release(info, sections, block.anchor ? `${url}#${block.anchor}` : url));
    }
  }
  if (!datedBlocks) throw new Error('AJO release periods were not found');
  return products.map(({ id }) => singleProduct(id, releases[id].sort((a, b) => b.periodId.localeCompare(a.periodId)), url));
}

function parseBrandVisibility(html, url) {
  const doc = new DOMParser({ onError: (level, message) => {
    if (level === 'fatalError') throw new Error(`Invalid Brand Visibility document: ${message}`);
  } }).parseFromString(html, 'text/html');
  const releases = [];
  const children = (node) => Array.from(node.childNodes).filter((child) => child.nodeType === 1);
  for (const block of Array.from(doc.getElementsByTagName('div')).filter((node) =>
    (node.getAttribute('class') || '').split(/\s+/).includes('release-notes'))) {
    const rows = children(block).map(children);
    const date = rows.find((row) => row[0]?.textContent.trim() === 'Date')?.[1]?.textContent.trim();
    const info = monthInfo(date || '');
    if (!info) continue;
    const sections = rows.filter((row) => /^(Features|Bug-fixes)$/.test(row[0]?.textContent.trim()))
      .map((row) => ({
        title: row[0].textContent.trim() === 'Features' ? 'Features' : 'Fixes',
        items: Array.from(row[1].getElementsByTagName('li')).filter((li) => li.parentNode.parentNode.nodeName !== 'li')
          .map((li) => {
            const title = children(li).find((child) => child.nodeName === 'strong');
            const body = title ? li.textContent.slice(title.textContent.length) : li.textContent;
            return item(title?.textContent || 'Fix', body, row[0].textContent === 'Bug-fixes' ? `Fix ${body}` : body);
          }),
      }));
    releases.push(release(info, sections, url));
  }
  if (!releases.length) throw new Error('Brand Visibility release blocks were not found');
  return singleProduct('brandVisibility', releases, url);
}

function parseSourceProducts(sourceId, body) {
  const markdown = String(body).replace(/<!--[\s\S]*?-->/g, '');
  const url = SOURCES[sourceId].experienceLeague;
  if (sourceId === 'aep') return parseAepProducts(markdown, url);
  if (sourceId === 'ajo') return parseAjoProducts(markdown, url);
  if (sourceId === 'brandVisibility') return [parseBrandVisibility(markdown, url)];

  let releases;
  if (sourceId === 'cja') {
    const info = monthInfo(markdown.match(/^#\s+Current Customer Journey Analytics release notes \(([^)]+)\)/im)?.[1] || '');
    if (!info) throw new Error('CJA release period was not found');
    const featureSection = blocks(markdown, 2).find((block) => /New or updated features/i.test(block.heading));
    const items = (featureSection?.body || '').split(/^### Fixes/im)[0].split('\n').flatMap((line) => {
      const cell = line.trim().replace(/^\|/, '').split('|')[0];
      const match = cell.match(/^\s*\*\*([^*]+)\*\*([\s\S]*)/);
      return match ? [item(match[1], match[2])] : [];
    });
    releases = [release(info, [{ title: 'Features', items }], url)];
  } else if (sourceId === 'aem') {
    const date = markdown.match(/current feature release[^\n]*?\bis\s+([A-Za-z]+ \d{1,2},? 20\d{2})/i)?.[1];
    const info = monthInfo(date || '');
    if (!info) throw new Error('AEM release date was not found');
    const overview = blocks(markdown, 2).find((block) => block.anchor === 'overview');
    releases = [release(info, [{ title: 'Release highlights', items: parseBullets(overview?.body || '') }], url)];
  } else {
    releases = blocks(markdown, 2).flatMap((block) => {
      const info = monthInfo(block.heading);
      if (!info) return [];
      const items = parseItems(block.body);
      return [release(info, [{ title: block.heading, items }], block.anchor ? `${url}#${block.anchor}` : url)];
    });
  }
  if (!releases?.length) throw new Error(`${sourceId} release periods were not found`);
  if (!releases.some((entry) => entry.sections.length)) throw new Error(`${sourceId} release features were not found`);
  return [singleProduct(sourceId, releases.sort((a, b) =>
    (b.releaseDate || b.periodId).localeCompare(a.releaseDate || a.periodId)), url)];
}

module.exports = {
  BODY_MAX, HIGHLIGHT_LIMIT, stripMarkdown, truncateBody, inferBadge, monthInfo,
  parseAepPeriod,
  parseMarkdownTableRows, parseAjoHtmlTables, parseSourceProducts,
};
