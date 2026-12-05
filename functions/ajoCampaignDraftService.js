'use strict';

const { UUID } = require('./ajoChannelConfigService');
const BASE = 'https://platform.adobe.io/journey/campaigns/service';

function createAjoCampaignDraftService({ fetchImpl = fetch } = {}) {
  async function request(auth, path, method, body) {
    const response = await fetchImpl(`${BASE}${path}`, {
      method,
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${auth.token}`,
        'x-api-key': auth.clientId,
        'x-gw-ims-org-id': auth.orgId,
        'x-sandbox-name': auth.sandbox,
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
      redirect: 'error',
    });
    const text = await response.text();
    let data;
    try { data = text ? JSON.parse(text) : null; } catch {
      throw new Error(`Adobe campaign API returned non-JSON (HTTP ${response.status}).`);
    }
    if (!response.ok) {
      throw Object.assign(new Error(`Adobe campaign API returned HTTP ${response.status}: ${data?.message || response.statusText}`), {
        platformStatus: response.status,
      });
    }
    return data;
  }
  function id(value, label) {
    if (!UUID.test(String(value || ''))) throw Object.assign(new Error(`${label} must be a UUID.`), { status: 400 });
    return encodeURIComponent(value);
  }
  function policyPath(target) {
    return `/versions/${id(target.version_id, 'Version ID')}/packages/${id(target.package_id, 'Package ID')}/messages/${id(target.message_id, 'Message ID')}/decision-policies`;
  }
  return {
    create: (auth, payload) => request(auth, '/campaigns', 'POST', payload),
    get: (auth, value) => request(auth, `/campaigns/${id(value, 'Campaign ID')}`, 'GET'),
    getPublishValidation: (auth, value) => request(auth, `/campaigns/${id(value, 'Campaign ID')}/publish/validation`, 'GET'),
    getVersion: (auth, value) => request(auth, `/versions/${id(value, 'Version ID')}`, 'GET'),
    getWorkflow: (auth, value) => request(auth, `/workflows/${id(value, 'Workflow ID')}`, 'GET'),
    listPolicies: (auth, target) => request(auth, policyPath(target), 'GET'),
    createPackage: (auth, target, payload) =>
      request(auth, `/versions/${id(target.version_id, 'Version ID')}/packages`, 'POST', payload),
    createPolicy: (auth, target, payload) => request(auth, policyPath(target), 'POST', payload),
  };
}

module.exports = { createAjoCampaignDraftService };
