'use strict';

const net = require('node:net');

const MAX_RULES = 100;
const MAX_URL_LENGTH = 2048;

function invalidPolicy() {
  return Object.assign(new Error('Invalid Gmail destination policy.'), { code: 'GMAIL_DESTINATION_POLICY_INVALID' });
}

function exactUrl(value) {
  if (typeof value !== 'string' || value.length > MAX_URL_LENGTH ||
      /[?#\\\u0000-\u0020\u007f]/.test(value)) throw invalidPolicy();
  let url;
  try { url = new URL(value); } catch { throw invalidPolicy(); }
  if (url.href !== value || url.protocol !== 'https:' || url.username || url.password ||
      url.port || net.isIP(url.hostname.replace(/^\[|\]$/g, '')) ||
      !url.hostname.includes('.') || url.hostname.endsWith('.') ||
      !/^\/[A-Za-z0-9._~/-]*$/.test(url.pathname)) throw invalidPolicy();
  return value;
}

function createGmailDestinationPolicy(manifest) {
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest) ||
      Object.keys(manifest).some(key => !['version', 'entrypoints', 'redirects'].includes(key)) ||
      typeof manifest.version !== 'string' || !/^[A-Za-z0-9._-]{1,64}$/.test(manifest.version) ||
      !Array.isArray(manifest.entrypoints) || manifest.entrypoints.length > MAX_RULES ||
      !Array.isArray(manifest.redirects) || manifest.redirects.length > MAX_RULES) throw invalidPolicy();

  const entrypoints = new Set(manifest.entrypoints.map(exactUrl));
  if (entrypoints.size !== manifest.entrypoints.length) throw invalidPolicy();
  const redirects = new Map();
  for (const rule of manifest.redirects) {
    if (!rule || typeof rule !== 'object' || Array.isArray(rule) ||
        Object.keys(rule).length !== 2 || !Object.hasOwn(rule, 'from') || !Object.hasOwn(rule, 'to')) {
      throw invalidPolicy();
    }
    const from = exactUrl(rule.from);
    const to = exactUrl(rule.to);
    if (!redirects.has(from)) redirects.set(from, new Set());
    if (redirects.get(from).has(to)) throw invalidPolicy();
    redirects.get(from).add(to);
  }

  return Object.freeze({
    version: manifest.version,
    authorize(input) {
      if (!input || typeof input !== 'object' || Array.isArray(input)) return false;
      const { url, redirectFrom } = input;
      if (typeof url !== 'string') return false;
      if (redirectFrom === null) return entrypoints.has(url);
      return typeof redirectFrom === 'string' && redirects.get(redirectFrom)?.has(url) === true;
    },
  });
}

module.exports = { createGmailDestinationPolicy };
