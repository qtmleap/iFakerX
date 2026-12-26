import type { I18nLike } from '../extension/src/browser-types.ts';

export interface AppLauncherOptions {
  document: Document;
  browser?: { readonly i18n?: Partial<I18nLike> };
  openApp?: (url: string) => void;
}

const initializedDocuments = new WeakSet<Document>();

export function initializeAppLauncher({ document, browser, openApp = url => document.defaultView!.location.assign(url) }: AppLauncherOptions): void {
  if (initializedDocuments.has(document)) return;
  initializedDocuments.add(document);
  const language = browser?.i18n?.getUILanguage?.() || document.defaultView!.navigator.language;
  document.documentElement.lang = language.toLowerCase().startsWith('ja') ? 'ja' : 'en';
  const link = document.getElementById('open-app-settings') as HTMLAnchorElement;
  const destination = 'jp.qleap.ifakerx://settings';
  link.href = destination;
  link.textContent = browser?.i18n?.getMessage?.('options_open_app') || link.textContent;
  // experimental/private-launch/prepare.mjs replaces the next line, which it finds by its exact text.
  try { openApp(destination); } catch {}
}

if (typeof document !== 'undefined' && typeof browser !== 'undefined') initializeAppLauncher({ document, browser });
