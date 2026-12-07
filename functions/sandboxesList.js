const SANDBOX_MANAGEMENT_BASE = 'https://platform.adobe.io/data/foundation/sandbox-management';

/**
 * @returns {Promise<{ name: string, title: string, type: string }[]>}
 */
async function listActiveSandboxes(token, clientId, orgId) {
  const headers = {
    Accept: 'application/json',
    Authorization: `Bearer ${token}`,
    'x-api-key': clientId,
    'x-gw-ims-org-id': orgId,
  };
  const all = [];
  let offset = 0;
  const limit = 100;
  const seenPages = new Set();
  for (;;) {
    if (seenPages.size >= 1000) throw new Error('Adobe sandbox listing did not complete within 1000 pages.');
    const url = `${SANDBOX_MANAGEMENT_BASE}/sandboxes?limit=${limit}&offset=${offset}`;
    const apiRes = await fetch(url, { method: 'GET', headers, redirect: 'manual' });
    if ([301, 302, 303, 307, 308].includes(apiRes.status)) {
      throw new Error('Adobe sandbox listing returned an unexpected redirect; the request did not follow it.');
    }
    const data = await apiRes.json().catch(() => null);
    if (!apiRes.ok) {
      const msg = data?.message || data?.error_description || apiRes.statusText;
      throw new Error(msg || `Sandbox API ${apiRes.status}`);
    }
    if (!Array.isArray(data?.sandboxes)) {
      throw new Error('Adobe sandbox listing returned an invalid response.');
    }
    const batch = data.sandboxes;
    const pageKey = JSON.stringify(batch);
    if (seenPages.has(pageKey)) throw new Error('Adobe sandbox listing repeated a page and did not complete.');
    seenPages.add(pageKey);
    all.push(...batch);
    if (batch.length < limit) break;
    offset += limit;
  }
  return all
    .filter((s) => s.state === 'active')
    .map((s) => ({ name: s.name, title: s.title || s.name, type: s.type || '' }));
}

module.exports = { listActiveSandboxes };
