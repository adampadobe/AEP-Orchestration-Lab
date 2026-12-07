'use strict';

/** Default Platform API host; optional regional hosts for lake/export (e.g. platform-nld2.adobe.io). */
const DEFAULT_PLATFORM_BASE_URL = 'https://platform.adobe.io';

/**
 * @param {unknown} raw
 * @returns {string|null} HTTPS origin only, or null for an invalid explicit value
 */
function resolvePlatformBaseUrl(raw) {
  if (raw == null || raw === '') return DEFAULT_PLATFORM_BASE_URL;
  if (typeof raw !== 'string') return null;
  const s = raw.trim();
  if (!s) return DEFAULT_PLATFORM_BASE_URL;
  if (!/^https:\/\/platform(?:-[a-z0-9]+)?\.adobe\.io(?::443)?\/?$/i.test(s)) return null;
  try {
    return new URL(s).origin;
  } catch {
    return null;
  }
}

module.exports = {
  DEFAULT_PLATFORM_BASE_URL,
  resolvePlatformBaseUrl,
};
