import { PROFILE } from '../../release/location-profile.js';
import { createNativeSettings } from '../../extension/native-settings.js';
import { createHmeAuthority } from './authority.js';
import { createHmeSelectedClient, validSelectedAlias } from './selected-client.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const exact = (value, keys) => value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
const close = port => { try { port.disconnect(); } catch {} };

export function installHmeBackground({ browserApi = globalThis.browser, installStandard, profile = PROFILE,
  nativeClient = createHmeSelectedClient({ browserApi }), nativeSettings = createNativeSettings({ browserApi, profile }) } = {}) {
  const standard = [];
  const runtime = new Proxy(browserApi.runtime, { get: (target, key) => key === 'onConnect' ? { addListener: listener => { standard.push(listener); } }
    : typeof target[key] === 'function' ? target[key].bind(target) : target[key] });
  const facade = new Proxy(browserApi, { get: (target, key) => key === 'runtime' ? runtime : target[key] });
  const result = installStandard?.(facade);
  const authority = createHmeAuthority({ browserApi, profile, readPreferences: () => nativeClient.readPreferences(), readPolicy: () => nativeSettings.read() });
  async function authorized(context) {
    const value = await authority.authorize(context, { active: true });
    if (!value.ok) throw new Error(value.reason);
    if (!UUID.test(value.nativeRevision)) throw new Error('settings-unavailable');
    return value;
  }
  const bindingOf = (auth, selection) => ({ documentEpoch: auth.documentEpoch, revision: auth.preferences.revision,
    policyRevision: auth.nativeRevision, catalogRevision: selection.revision, siteRulesRevision: selection.siteRules.revision });
  const excluded = (context, selection) => selection.siteRules.excludedOrigins.includes(context.origin);
  // The page binds to the other revisions only; the site rules never leave the background.
  const pageBinding = ({ siteRulesRevision, ...binding }) => binding;
  const sameBinding = (first, second) => Object.keys(first).every(key => first[key] === second[key]);
  async function snapshot(context, expected) {
    const first = await authorized(context);
    const selected = await nativeClient.readSelected();
    const second = await authorized(context);
    const latest = await nativeClient.readSelected();
    const final = await authorized(context);
    for (const value of [selected, latest]) {
      if (value.context.profileId !== first.profileId || !value.selection.preferences.enabled ||
          value.selection.preferences.revision !== first.preferences.revision ||
          value.selection.siteRules.revision !== first.siteRules.revision || excluded(context, value.selection)) throw new Error('settings-changed');
    }
    if (second.siteRules.revision !== first.siteRules.revision || final.siteRules.revision !== first.siteRules.revision) throw new Error('settings-changed');
    if (second.profileId !== first.profileId || final.profileId !== first.profileId ||
        !sameBinding(bindingOf(first, selected.selection), bindingOf(second, latest.selection)) ||
        !sameBinding(bindingOf(first, selected.selection), bindingOf(final, latest.selection)) ||
        selected.selection.alias !== latest.selection.alias) throw new Error('settings-changed');
    const binding = bindingOf(final, latest.selection);
    if (expected && !sameBinding(expected, binding)) throw new Error('settings-changed');
    return { binding, alias: latest.selection.alias };
  }
  browserApi.runtime.onConnect.addListener(port => {
    if (port?.name !== 'ifakerx-hme-v1') {
      if (port?.name === 'ifakerx-page-v4') for (const listener of standard) listener(port);
      else close(port);
      return;
    }
    const context = authority.bindDocument(port);
    if (!context) { close(port); return; }
    let binding, busy = false, used = false;
    port.onMessage.addListener(async message => {
      if (busy || !exact(message, ['protocol', 'type', 'requestId']) || message.protocol !== 1 ||
          !['eligibility', 'selected-fill'].includes(message.type) || !Number.isSafeInteger(message.requestId) || message.requestId < 1) {
        authority.invalidateDocument(context); close(port); return;
      }
      busy = true;
      let response;
      try {
        if (message.type === 'selected-fill' && (!binding || used)) throw new Error('invalid-request');
        const current = await snapshot(context, message.type === 'selected-fill' ? binding : undefined);
        if (!context.live) throw new Error('invalid-document');
        if (message.type === 'eligibility') {
          if (!validSelectedAlias(current.alias)) throw new Error('selected-address-unavailable');
          binding = current.binding;
          response = { ok: true, ...pageBinding(binding) };
        } else {
          used = true;
          const disclosed = await nativeClient.readSelected({ catalogRevision: current.binding.catalogRevision,
            preferencesRevision: current.binding.revision, siteRulesRevision: current.binding.siteRulesRevision });
          if (!context.live || disclosed.context.profileId !== context.profileId || disclosed.selection.revision !== current.binding.catalogRevision ||
              disclosed.selection.preferences.revision !== current.binding.revision || disclosed.selection.preferences.enabled !== true ||
              disclosed.selection.siteRules.revision !== current.binding.siteRulesRevision || excluded(context, disclosed.selection) ||
              disclosed.selection.alias !== current.alias || !validSelectedAlias(disclosed.selection.alias)) throw new Error('settings-changed');
          response = { ok: true, ...pageBinding(current.binding), alias: disclosed.selection.alias };
        }
      } catch { response = { ok: false, reason: 'selected-address-unavailable' }; }
      if (context.live) { try { port.postMessage({ protocol: 1, type: 'response', requestId: message.requestId, ...response }); } catch {} }
      busy = false;
    });
  });
  browserApi.tabs?.onUpdated?.addListener(authority.tabChanged);
  browserApi.tabs?.onRemoved?.addListener(authority.tabRemoved);
  return result;
}
