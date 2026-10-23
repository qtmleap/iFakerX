import fs from 'node:fs';

const load = code => JSON.parse(fs.readFileSync(new URL(`../../extension/_locales/${code}/messages.json`, import.meta.url), 'utf8'));

export const catalogs = Object.freeze({ en: load('en'), ja: load('ja') });
export const localeBody = url => {
  const match = /_locales\/(en|ja)\/messages\.json$/.exec(String(url));
  return match ? catalogs[match[1]] : null;
};
