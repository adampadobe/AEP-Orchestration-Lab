# AJO channel configuration MCP coverage

The General Lab MCP exposes read-only inventory and inspection for AJO channel
configurations, plus confirmation-gated draft workflows for Web, In-App,
Content Cards, and Code-Based Experience. It does not expose an arbitrary
Adobe API proxy.

## Read-only tools

- `lab_ajo_channel_config_list` reads the first Adobe inventory page (up to 100
  entries), returning only configuration ID, name, channel identifier, and
  status. An optional exact lowercase `channel` filter is supported. `has_more`
  signals that the inventory is incomplete; the MCP does not follow Adobe's
  pagination links.
- `lab_ajo_channel_config_get` reads one configuration by UUID and returns
  metadata plus a bounded structural shape. It omits configuration values,
  author identities, publication metadata, and credential-like fields.
- `lab_ajo_web_channel_list` remains available for compatibility and returns
  Web configurations from the same first-page inventory.

Channel identifiers are Adobe response values, not an exhaustive MCP enum.
Which channels appear depends on the caller's sandbox and entitlements.

## Creation boundary

Web creation remains available through
`lab_ajo_web_channel_preview` → exact user confirmation →
`lab_ajo_web_channel_apply` → `lab_ajo_web_channel_status` if recovery is
needed.

The additional `lab_ajo_channel_config_preview`, `_apply`, and `_status` tools
support three directly tested web-platform payloads:

| Channel | Required fields | `channelConfiguration` |
|---|---|---|
| In-App (`inapp`) | HTTPS `url` | `{ "platforms": { "web": { "webPage": { "type": "url", "url": "…" } } } }` |
| Content Cards (`messagefeed`) | HTTPS `url`, `location` | Same web platform and page plus `"location": "…"` |
| Code-Based Experience (`code`) | HTTPS `url`, `location`, `format: "json"` | Same web platform and page plus `"location": "…"`; top-level `channelConfiguration.format: "json"` |

These shapes were each sent directly to the Adobe create endpoint as drafts
using non-production `example.com` values. Each returned HTTP 201; a follow-up
UUID read returned HTTP 200 and matched the channel, name, draft status, and
configuration. Each MCP apply requires a preview, exact confirmation, and a
principal/organisation/sandbox-scoped receipt that expires after 15 minutes
and is single-use. Readback is mandatory before success is reported. The
create request is never retried; an uncertain result must be reconciled with
Adobe before any new preview.

This support is limited to web-platform configurations. Only the directly
tested JSON format is enabled for Code-Based Experience. Mobile and `other`
platform combinations, URL query parameters/fragments on the three additional
channels, and all other channel identifiers remain unsupported for creation.
Read-only inspection is not evidence of a create contract. Do not infer
payloads, activate or publish configurations, or attach decision policies.

Publishing, activation, deactivation, campaign creation, and decision-policy
attachment are outside these tools.

## References

- [Journey Optimizer API reference and authentication](https://developer.adobe.com/journey-optimizer-apis/)
- [Journey Optimizer APIs overview](https://experienceleague.adobe.com/en/docs/journey-optimizer/using/connect-systems/apis/ajo-apis)
- [Channel configurations](https://experienceleague.adobe.com/en/docs/journey-optimizer/using/configuration/channel-surfaces)
- [Custom channel configuration](https://experienceleague.adobe.com/en/docs/journey-optimizer/using/channels/custom-channel/configure-custom-channel/custom-channel-configuration)
