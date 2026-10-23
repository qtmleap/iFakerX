export const RELEASE_UI_FILES = Object.freeze(['options.html', 'options.js', 'options.css']);
export const RELEASE_UI_SHA256 = Object.freeze({
  'options.html': '51892582ddccce509d2326760c7403aad5d5f512a3cc581d806fd7e0773bb173',
  'options.js': 'b16f330de9f4b25615b8d90042b64d7321b1c403cfbb24eb580df713ca5c5840',
  'options.css': '2004a9dd716da14a2254a19922b5b1beb20994134b466ea60bc6548c32cd27c3',
});

export const APP_URL_TYPES = Object.freeze([Object.freeze({
  CFBundleURLName: 'jp.qleap.ifakerx.settings', CFBundleTypeRole: 'Viewer', CFBundleURLSchemes: Object.freeze(['jp.qleap.ifakerx']),
})]);

export function hasExpectedAppURLTypes(value) {
  if (!Array.isArray(value) || value.length !== 1) return false;
  const item = value[0];
  return item !== null && typeof item === 'object' && !Array.isArray(item) &&
    JSON.stringify(Object.keys(item).sort()) === JSON.stringify(Object.keys(APP_URL_TYPES[0]).sort()) &&
    item.CFBundleURLName === APP_URL_TYPES[0].CFBundleURLName && item.CFBundleTypeRole === 'Viewer' &&
    JSON.stringify(item.CFBundleURLSchemes) === JSON.stringify(['jp.qleap.ifakerx']);
}

export function patchAppInfoPlist(source) {
  if (typeof source !== 'string' || !/<plist\b[^>]*>\s*<dict>/.test(source) ||
      !source.includes('<key>UIApplicationSceneManifest</key>') || source.includes('CFBundleURLTypes') ||
      !/<key>UISceneDelegateClassName<\/key>\s*<string>\$\(PRODUCT_MODULE_NAME\)\.SceneDelegate<\/string>/.test(source)) {
    throw new Error('Unsupported host plist or existing URL registration');
  }
  const registration = '<key>CFBundleURLTypes</key><array><dict><key>CFBundleURLName</key><string>jp.qleap.ifakerx.settings</string>' +
    '<key>CFBundleTypeRole</key><string>Viewer</string><key>CFBundleURLSchemes</key><array><string>jp.qleap.ifakerx</string></array></dict></array>';
  return source.replace(/(<plist\b[^>]*>\s*<dict>)/, `$1\n${registration}\n`);
}
