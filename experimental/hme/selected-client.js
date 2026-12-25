const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const REASONS = ['invalid-request', 'unsupported-profile', 'settings-unavailable', 'settings-changed', 'hme-disabled', 'catalog-unavailable', 'catalog-full', 'invalid-address'];
const exact = (value, keys) => value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
export function validSelectedAlias(value) {
  // Canonical form only, as HmeStore.swift and AliasSelection.swift store it. The pattern also bounds the length.
  if (typeof value !== 'string' || !/^[a-z0-9._+-]{1,64}@icloud\.com$/.test(value)) return false;
  const local = value.split('@')[0];
  return !local.startsWith('.') && !local.endsWith('.') && !local.includes('..');
}
const preferencesValid = value => exact(value, ['schemaVersion', 'revision', 'enabled']) && value.schemaVersion === 1 && UUID.test(value.revision) && typeof value.enabled === 'boolean';

export function createHmeSelectedClient({ browserApi, timeoutMs = 2000 }) {
  async function request(operation, fields = {}) {
    const requestId = crypto.randomUUID();
    let timer;
    try {
      const reply = await Promise.race([
        Promise.resolve().then(() => browserApi.runtime.sendNativeMessage('application.id', { channel: 'ifakerx-hme', protocol: 1, requestId, operation, ...fields })),
        new Promise((resolve, reject) => { timer = setTimeout(() => reject(new Error('native-timeout')), timeoutMs); })
      ]);
      if (exact(reply, ['ok', 'protocol', 'requestId', 'reason']) && reply.ok === false && reply.protocol === 1 && reply.requestId === requestId && REASONS.includes(reply.reason)) throw new Error(reply.reason);
      const payload = operation === 'get-preferences' ? 'preferences' : 'selection';
      if (!exact(reply, ['ok', 'protocol', 'requestId', 'context', payload]) || reply.ok !== true || reply.protocol !== 1 || reply.requestId !== requestId ||
          !exact(reply.context, ['profileId']) || !(reply.context.profileId === 'default' || UUID.test(reply.context.profileId))) throw new Error('invalid-reply');
      const value = reply[payload];
      if (payload === 'preferences' ? !preferencesValid(value) :
        !exact(value, ['revision', 'preferences', 'alias']) || !UUID.test(value.revision) || !preferencesValid(value.preferences) ||
        !(value.alias === null || validSelectedAlias(value.alias)) || !value.preferences.enabled && value.alias !== null) throw new Error('invalid-reply');
      return reply;
    } catch (error) {
      throw new Error([...REASONS, 'native-timeout', 'invalid-reply'].includes(error?.message) ? error.message : 'native-unavailable');
    } finally { clearTimeout(timer); }
  }
  return Object.freeze({ readPreferences: () => request('get-preferences'), readSelected: (expected = {}) => request('get-selected', expected) });
}
