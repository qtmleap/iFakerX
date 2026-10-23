import { defaultSettings, validateSettings } from './site-settings.js';

export const COMMAND_KEYS = {
  reset: [], 'exclude-add': ['origin'], 'exclude-remove': ['origin'],
  'override-set': ['record'], 'override-remove': ['origin'],
};

export function nextSettings(type, command, origin, stored, profile) {
  if (type === 'reset') return defaultSettings();
  if (stored.state !== 'ok' && stored.state !== 'absent') throw new Error('settings-unavailable');
  const loaded = stored.state === 'ok' ? stored.settings : defaultSettings();
  const unarm = item => ({ ...item, mode: 'confirm', autoApproved: false, fillPassword: false, fillTel: false });
  const base = loaded.scopeConfirmed ? loaded : { ...loaded, siteOverrides: loaded.siteOverrides.map(unarm),
    ...(Object.hasOwn(loaded, 'defaultBehavior') ? { defaultBehavior: unarm(loaded.defaultBehavior) } : {}) };
  const { excludedOrigins, siteOverrides } = base;
  let next;
  if (type === 'exclude-add') {
    if (excludedOrigins.includes(origin)) throw new Error('site-conflict');
    next = { ...base, scopeConfirmed: true, excludedOrigins: [...excludedOrigins, origin] };
  } else if (type === 'exclude-remove') {
    if (!excludedOrigins.includes(origin)) throw new Error('site-conflict');
    next = { ...base, scopeConfirmed: true, excludedOrigins: excludedOrigins.filter(item => item !== origin) };
  } else if (type === 'override-set') {
    const record = { ...command.record, origin };
    next = { ...base, scopeConfirmed: true, siteOverrides: [...siteOverrides.filter(item => item.origin !== origin), record] };
  } else {
    if (!siteOverrides.some(item => item.origin === origin)) throw new Error('site-conflict');
    next = { ...base, scopeConfirmed: true, siteOverrides: siteOverrides.filter(item => item.origin !== origin) };
  }
  try { return validateSettings(next, profile); }
  catch { throw new Error('invalid-change'); }
}
