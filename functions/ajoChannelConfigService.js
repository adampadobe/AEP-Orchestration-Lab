'use strict';

const { randomUUID } = require('node:crypto');

const BASE = 'https://platform.adobe.io/journey/imp/config/presets/channel-configuration';
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;

function createAjoChannelConfigService({ fetchImpl = fetch } = {}) {
  async function request(auth, url, method = 'GET', body) {
    const response = await fetchImpl(url, {
      method,
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${auth.token}`,
        'x-api-key': auth.clientId,
        'x-gw-ims-org-id': auth.orgId,
        'x-sandbox-name': auth.sandbox,
        'x-request-id': randomUUID(),
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    if (!response.ok) {
      throw Object.assign(new Error(`Adobe channel configuration API returned HTTP ${response.status}.`), {
        status: response.status, platformStatus: response.status,
      });
    }
    return response.json();
  }

  async function list(auth) {
    const url = new URL(BASE);
    url.searchParams.set('property', 'channel==web');
    url.searchParams.set('limit', '25');
    const data = await request(auth, url);
    if (!Array.isArray(data?.items)) throw new Error('Adobe channel configuration listing returned an unexpected response.');
    return {
      items: data.items.filter((item) => item?.channel === 'web')
        .map(({ id, name, channel, status }) => ({ id, name, channel, status })),
      page: data._page || null,
      has_more: Boolean(data._links?.next),
    };
  }

  async function get(auth, id) {
    if (!UUID.test(id)) throw Object.assign(new Error('Configuration ID must be a UUID.'), { status: 400 });
    return request(auth, `${BASE}/${encodeURIComponent(id)}`);
  }

  async function createDraft(auth, payload) {
    return request(auth, BASE, 'POST', payload);
  }

  return { list, get, createDraft };
}

module.exports = { UUID, createAjoChannelConfigService };
