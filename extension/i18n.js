const SUPPORTED = ['en', 'ja'];
const TOKEN = /\$([A-Za-z0-9_]+)\$/g;
const ATTRIBUTES = [['data-i18n-aria-label', 'aria-label'], ['data-i18n-placeholder', 'placeholder'], ['data-i18n-title', 'title']];

export function pickLanguage(language) {
  const primary = typeof language === 'string' ? language.trim().toLowerCase().split(/[-_]/)[0] : '';
  return SUPPORTED.includes(primary) ? primary : 'en';
}

export function createTranslator({ language, catalogs }) {
  const chosen = pickLanguage(language);
  const entryFor = (code, key) => {
    const catalog = catalogs?.[code];
    const entry = catalog && typeof catalog === 'object' && Object.hasOwn(catalog, key) ? catalog[key] : null;
    return entry && typeof entry.message === 'string' ? entry : null;
  };
  return (key, substitutions = []) => {
    const entry = entryFor(chosen, key) ?? entryFor('en', key);
    if (!entry) return key;
    const holders = entry.placeholders ?? {};
    return entry.message.replace(TOKEN, (token, name) => {
      const holder = holders[name.toLowerCase()];
      if (typeof holder?.content !== 'string') return token;
      const position = /^\$([1-9])$/.exec(holder.content);
      return position ? String(substitutions[Number(position[1]) - 1] ?? '') : holder.content;
    });
  };
}

export function applyTranslations(document, t) {
  for (const element of document.querySelectorAll('[data-i18n]')) {
    const key = element.getAttribute('data-i18n');
    const text = t(key);
    if (text !== key) element.textContent = text;
  }
  for (const [source, target] of ATTRIBUTES) {
    for (const element of document.querySelectorAll(`[${source}]`)) {
      const key = element.getAttribute(source);
      const text = t(key);
      if (text !== key) element.setAttribute(target, text);
    }
  }
}

export function interfaceLanguage({ browser, window } = {}) {
  try {
    const language = browser?.i18n?.getUILanguage?.() ?? window?.navigator?.language;
    return typeof language === 'string' && language ? language : 'en';
  } catch { return 'en'; }
}

const wellFormed = (catalog) => Boolean(catalog) && typeof catalog === 'object' && !Array.isArray(catalog) &&
  Object.values(catalog).length > 0 && Object.values(catalog).every((entry) => entry && typeof entry.message === 'string');

export async function loadCatalogs({ fetchImpl = globalThis.fetch, getURL }) {
  const catalogs = {};
  for (const code of SUPPORTED) {
    try {
      const response = await fetchImpl(getURL(`_locales/${code}/messages.json`));
      const catalog = response?.ok ? await response.json() : null;
      if (wellFormed(catalog)) catalogs[code] = catalog;
    } catch {}
  }
  return catalogs;
}
