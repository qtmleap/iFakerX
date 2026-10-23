const initializedDocuments = new WeakSet();

export function initializeAppLauncher({ document, browser, openApp = url => document.defaultView.location.assign(url) }) {
  if (initializedDocuments.has(document)) return;
  initializedDocuments.add(document);
  const language = browser?.i18n?.getUILanguage?.() || document.defaultView.navigator.language;
  document.documentElement.lang = language.toLowerCase().startsWith('ja') ? 'ja' : 'en';
  const link = document.getElementById('open-app-settings');
  const destination = 'jp.qleap.ifakerx://settings';
  link.href = destination;
  link.textContent = browser?.i18n?.getMessage?.('options_open_app') || link.textContent;
  try { openApp(destination); } catch {}
}

if (typeof document !== 'undefined' && typeof browser !== 'undefined') initializeAppLauncher({ document, browser });
