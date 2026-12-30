'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { extractGmailLinks, isSafeGmailLinkLabel } = require('../gmailLinkExtraction');

test('exposes bounded, URL-free labels only when requested', () => {
  const message = { htmlBody: `
    <a href="https://example.test/shop">Shop now</a>
    <a href="https://example.test/alt"><img alt="See offer"></a>
    <a href="https://example.test/aria" aria-label="Manage preferences"><img alt="Settings"></a>
    <a href="https://example.test/url">https://example.test/private?token=secret</a>
    <a href="https://example.test/empty"></a>
    <a href="https://example.test/long">${'x'.repeat(140)}</a>` };
  const result = extractGmailLinks(message, { includeLabels: true });
  assert.deepEqual(result.links.map(({ kind, label }) => ({ kind, label })), [
    { kind: 'click', label: 'Shop now' },
    { kind: 'click', label: 'See offer' },
    { kind: 'unsubscribe', label: 'Manage preferences' },
    { kind: 'click', label: 'Link 4' },
    { kind: 'click', label: 'Link 5' },
    { kind: 'click', label: `${'x'.repeat(119)}…` },
  ]);
  assert.equal(result.links.some((link) => link.label.includes('private?token=secret')), false);
  assert.equal(isSafeGmailLinkLabel('Shop now'), true);
  assert.equal(isSafeGmailLinkLabel('https://example.test/private'), false);
  assert.equal(isSafeGmailLinkLabel('example.test/private'), false);
  assert.equal(isSafeGmailLinkLabel('Contact me at person@example.test'), false);
  assert.equal(extractGmailLinks(message).links[0].label, undefined);
});

test('optionally extracts bounded, deduplicated HTTPS images from active content', () => {
  const message = { htmlBody: '<script><img src="https://example.test/hidden"></script>' +
    '<img src="http://example.test/insecure"><img src="https://example.test/one">' +
    '<img src="https://example.test/one"><a href="https://example.test/link"><img src="https://example.test/pixel?a=1&amp;b=2"></a>' };
  assert.equal(Object.hasOwn(extractGmailLinks(message), 'images'), false);
  assert.deepEqual(extractGmailLinks(message, { includeImages: true }).images,
    ['https://example.test/one', 'https://example.test/pixel?a=1&b=2']);
  const many = { htmlBody: Array.from({ length: 22 }, (_, i) => `<img src="https://example.test/${i}">`).join('') };
  assert.deepEqual(extractGmailLinks(many, { includeImages: true }).images,
    Array.from({ length: 20 }, (_, i) => `https://example.test/${i + 2}`));
});

test('extracts readable anchors, decodes entities and classifies unsubscribe independently', () => {
  const result = extractGmailLinks({
    htmlBody: `<html><body>
      <a href="https://example.test/shop?ref=one&amp;id=2"><span>View offer</span></a>
      <a href='https://example.test/u?id=2'>Unsubscribe from emails</a>
      <a href="https://example.test/%75nsubscribe?token=3">Settings</a>
      <a href="https&#58;&#47;&#47;example.test/account">Manage email preferences</a>
      <a href="https://example.test/shop?ref=one&amp;id=2">Unsubscribe</a>
    </body></html>`,
  });
  assert.deepEqual(result.links, [
    { url: 'https://example.test/shop?ref=one&id=2', kind: 'unsubscribe', source: 'html' },
    { url: 'https://example.test/u?id=2', kind: 'unsubscribe', source: 'html' },
    { url: 'https://example.test/%75nsubscribe?token=3', kind: 'unsubscribe', source: 'html' },
    { url: 'https://example.test/account', kind: 'unsubscribe', source: 'html' },
  ]);
  assert.equal(result.diagnostics.headers, 'unavailable');
});

test('does not extract resources or anchors inside inert content', () => {
  const result = extractGmailLinks({ htmlBody: `
    <!-- <a href="https://example.test/comment">hidden</a> -->
    <script>const s = '<a href="https://example.test/script">hidden</a>';</script>
    <form><script>const s = '</form><a href="https://example.test/escape">hidden</a>';</script>
    <a href="https://example.test/form">form</a></form>
    <style><a href="https://example.test/style">hidden</a></style>
    <template><a href="https://example.test/template">hidden</a></template>
    <img src="https://example.test/tracker">
    <a href="https://example.test/image"><img src="https://example.test/pixel"></a>
    <a href="https://example.test/visible">Read more</a>` });
  assert.deepEqual(result.links, [
    { url: 'https://example.test/image', kind: 'click', source: 'html' },
    { url: 'https://example.test/visible', kind: 'click', source: 'html' },
  ]);
});

test('extracts image and unlabeled anchor links without including image resources', () => {
  const result = extractGmailLinks({ htmlBody: `
    <a href="https://example.test/offer"><img src="https://example.test/pixel" alt="View offer"></a>
    <a href="https://example.test/settings"><img alt="Unsubscribe from emails" src="https://example.test/u.png"></a>
    <a href="https://example.test/about" aria-label="Learn more"><img src="https://example.test/logo"></a>
    <a href="https://example.test/unknown"><img src="https://example.test/unknown.png"></a>
    <a href="https://example.test/tracking"><img src="https://example.test/tracker"></a>
    <a href="https://example.test/empty"></a>
    <a href="https://example.test/ambiguous"><img alt="View" alt="Unsubscribe"></a>
    <template><a href="https://example.test/hidden"><img alt="View"></a></template>` });
  assert.deepEqual(result.links, [
    { url: 'https://example.test/offer', kind: 'click', source: 'html' },
    { url: 'https://example.test/settings', kind: 'unsubscribe', source: 'html' },
    { url: 'https://example.test/about', kind: 'click', source: 'html' },
    { url: 'https://example.test/unknown', kind: 'click', source: 'html' },
    { url: 'https://example.test/tracking', kind: 'click', source: 'html' },
    { url: 'https://example.test/empty', kind: 'click', source: 'html' },
    { url: 'https://example.test/ambiguous', kind: 'click', source: 'html' },
  ]);
});

test('recognizes supplied List-Unsubscribe mailto and one-click POST without treating it as GET', () => {
  const result = extractGmailLinks({
    htmlBody: '<a href="https://example.test/u?x=1">Unsubscribe</a><a href="https://example.test/other">Unsubscribe</a><a href="https://example.test/shop">Shop</a>',
  }, { headers: [
    { name: 'List-Unsubscribe', value: '<mailto:leave@example.test>, <https://example.test/u?x=1>' },
    { name: 'List-Unsubscribe-Post', value: 'List-Unsubscribe=One-Click' },
  ] });
  assert.deepEqual(result.links, [{ url: 'https://example.test/shop', kind: 'click', source: 'html' }]);
  assert.deepEqual(result.diagnostics, {
    headers: 'provided', unsupportedMailto: true, unsupportedOneClickPost: true,
    truncated: false, invalidLinks: 0,
  });
  const withoutPost = extractGmailLinks({}, { headers: [
    { name: 'LIST-UNSUBSCRIBE', value: '<https://example.test/leave>, <mailto:leave@example.test>' },
  ] });
  assert.deepEqual(withoutPost.links, [{ url: 'https://example.test/leave', kind: 'unsubscribe', source: 'list-unsubscribe' }]);
  assert.equal(withoutPost.diagnostics.unsupportedMailto, true);
});

test('rejects invalid schemes, userinfo, controls, duplicate hrefs and malformed tags', () => {
  const result = extractGmailLinks({ htmlBody: `
    <a href="javascript:alert(1)">bad</a>
    <a href="http://example.test/">insecure</a>
    <a href="https://user@example.test/">credentials</a>
    <a href="https://example.test/&#10;evil">newline</a>
    <a href="https://example.test/one" href="https://example.test/two">ambiguous</a>
    <a href="https://example.test/unclosed>malformed</a>` });
  assert.deepEqual(result.links, []);
  assert.equal(result.diagnostics.invalidLinks, 4);
});

test('accepts only standalone URLs in plaintext, not markdown images or embedded URLs', () => {
  const result = extractGmailLinks({ plaintextBody: `
Offer: https://example.test/embedded
![tracker](https://example.test/image)
https://example.test/shop?a=1
Unsubscribe from this list:
https://example.test/opaque-token
` });
  assert.deepEqual(result.links, [
    { url: 'https://example.test/shop?a=1', kind: 'click', source: 'plaintext' },
    { url: 'https://example.test/opaque-token', kind: 'unsubscribe', source: 'plaintext' },
  ]);
});

test('bounds link count, body size and URL size and tolerates unexpected inputs', () => {
  const htmlBody = Array.from({ length: 60 }, (_, i) =>
    `<a href="https://example.test/${i}">Visit</a>`).join('');
  const many = extractGmailLinks({ htmlBody });
  assert.equal(many.links.length, 50);
  assert.equal(many.diagnostics.truncated, true);
  const huge = extractGmailLinks({ htmlBody: 'a'.repeat(256 * 1024 + 1) });
  assert.equal(huge.diagnostics.truncated, true);
  assert.equal(extractGmailLinks({ htmlBody: `<a href="https://example.test/${'x'.repeat(8192)}">X</a>` }).links.length, 0);
  assert.equal(extractGmailLinks({ htmlBody: `<a href="https://example.test/${'x'.repeat(6000)}">X</a>` }).links.length, 1);
  assert.equal(extractGmailLinks({ htmlBody: `<a href="https://example.test/">${'x'.repeat(513)} unsubscribe</a>` }).links.length, 0);
  assert.deepEqual(extractGmailLinks(null, null).links, []);
});
