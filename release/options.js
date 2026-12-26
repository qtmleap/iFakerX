// release/options.ts
var initializedDocuments = new WeakSet;
function initializeAppLauncher({ document: document2, browser: browser2, openApp = (url) => document2.defaultView.location.assign(url) }) {
  if (initializedDocuments.has(document2))
    return;
  initializedDocuments.add(document2);
  const language = browser2?.i18n?.getUILanguage?.() || document2.defaultView.navigator.language;
  document2.documentElement.lang = language.toLowerCase().startsWith("ja") ? "ja" : "en";
  const link = document2.getElementById("open-app-settings");
  const destination = "jp.qleap.ifakerx://settings";
  link.href = destination;
  link.textContent = browser2?.i18n?.getMessage?.("options_open_app") || link.textContent;
  try {
    openApp(destination);
  } catch {}
}
if (typeof document !== "undefined" && typeof browser !== "undefined")
  initializeAppLauncher({ document, browser });
export {
  initializeAppLauncher
};
