import type { I18nLike } from './browser-types.ts';
import type { Catalog, CatalogEntry, Catalogs, Translator } from './types.ts';

const SUPPORTED = ['en', 'ja'];
const TOKEN = /\$([A-Za-z0-9_]+)\$/g;
const ATTRIBUTES: [source: string, target: string][] = [['data-i18n-aria-label', 'aria-label'], ['data-i18n-placeholder', 'placeholder'], ['data-i18n-title', 'title']];

export function pickLanguage(language: unknown): string {
  const primary = typeof language === 'string' ? language.trim().toLowerCase().split(/[-_]/)[0] : '';
  return SUPPORTED.includes(primary) ? primary : 'en';
}

export function createTranslator({ language, catalogs }: { language?: unknown; catalogs?: Catalogs | null }): Translator {
  const chosen = pickLanguage(language);
  const entryFor = (code: string, key: string): CatalogEntry | null => {
    const catalog = catalogs?.[code];
    const entry = catalog && typeof catalog === 'object' && Object.hasOwn(catalog, key) ? catalog[key] : null;
    return entry && typeof entry.message === 'string' ? entry : null;
  };
  return (key: string, substitutions: readonly unknown[] = []) => {
    const entry = entryFor(chosen, key) ?? entryFor('en', key);
    if (!entry) return key;
    const holders = entry.placeholders ?? {};
    return entry.message.replace(TOKEN, (token: string, name: string) => {
      const holder = holders[name.toLowerCase()];
      if (typeof holder?.content !== 'string') return token;
      const position = /^\$([1-9])$/.exec(holder.content);
      return position ? String(substitutions[Number(position[1]) - 1] ?? '') : holder.content;
    });
  };
}

export function applyTranslations(document: Pick<ParentNode, 'querySelectorAll'>, t: Translator): void {
  for (const element of document.querySelectorAll('[data-i18n]')) {
    const key = element.getAttribute('data-i18n')!;
    const text = t(key);
    if (text !== key) element.textContent = text;
  }
  for (const [source, target] of ATTRIBUTES) {
    for (const element of document.querySelectorAll(`[${source}]`)) {
      const key = element.getAttribute(source)!;
      const text = t(key);
      if (text !== key) element.setAttribute(target, text);
    }
  }
}

export interface LanguageSources {
  browser?: { readonly i18n?: Partial<I18nLike> };
  window?: { readonly navigator?: { readonly language?: string } } | null;
}

export function interfaceLanguage({ browser, window }: LanguageSources = {}): string {
  try {
    const language = browser?.i18n?.getUILanguage?.() ?? window?.navigator?.language;
    return typeof language === 'string' && language ? language : 'en';
  } catch { return 'en'; }
}

const wellFormed = (catalog: unknown): boolean => Boolean(catalog) && typeof catalog === 'object' && !Array.isArray(catalog) &&
  Object.values(catalog as Catalog).length > 0 && Object.values(catalog as Catalog).every((entry) => entry && typeof entry.message === 'string');

export interface CatalogSources {
  fetchImpl?: (url: string) => Promise<Pick<Response, 'ok' | 'json'> | null | undefined>;
  getURL: (path: string) => string;
}

export async function loadCatalogs({ fetchImpl = globalThis.fetch, getURL }: CatalogSources): Promise<Catalogs> {
  const catalogs: Catalogs = {};
  for (const code of SUPPORTED) {
    try {
      const response = await fetchImpl(getURL(`_locales/${code}/messages.json`));
      const catalog = response?.ok ? await response.json() : null;
      if (wellFormed(catalog)) catalogs[code] = catalog;
    } catch {}
  }
  return catalogs;
}
