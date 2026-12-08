'use strict';

function readGmailRuntimeConfig(raw) {
  const invalid = () => { throw Object.assign(new Error('Invalid Gmail runtime configuration'), { code: 'CONFIGURATION_REQUIRED' }); };
  if (typeof raw !== 'string' || raw.length > 16384) invalid();
  let config;
  try { config = JSON.parse(raw); } catch { invalid(); }
  if (!config || typeof config !== 'object' || Array.isArray(config)) invalid();
  for (const [key, max] of [
    ['ownerUid', 256], ['ownerEmail', 320], ['expectedEmail', 320],
    ['diagnosticsRedirectUri', 2048], ['engagementRedirectUri', 2048],
  ]) {
    if (typeof config[key] !== 'string' || !config[key] || config[key].length > max ||
        config[key].trim() !== config[key]) invalid();
  }
  let diagnostics, engagement;
  try {
    diagnostics = new URL(config.diagnosticsRedirectUri);
    engagement = new URL(config.engagementRedirectUri);
  } catch { invalid(); }
  for (const [url, original, path] of [
    [diagnostics, config.diagnosticsRedirectUri, '/profile-viewer/gmail-diagnostics.html'],
    [engagement, config.engagementRedirectUri, '/profile-viewer/gmail-engagement.html'],
  ]) {
    if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash ||
        url.pathname !== path || url.href !== original) invalid();
  }
  if (diagnostics.origin !== engagement.origin) invalid();
  return {
    ownerUid: config.ownerUid, ownerEmail: config.ownerEmail, expectedEmail: config.expectedEmail,
    diagnosticsRedirectUri: config.diagnosticsRedirectUri, engagementRedirectUri: config.engagementRedirectUri,
  };
}

module.exports = { readGmailRuntimeConfig };
