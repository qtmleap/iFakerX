export const RELEASE_UI_FILES = Object.freeze(['options.html', 'options.js', 'options.css']);
export const RELEASE_UI_SHA256 = Object.freeze({
  'options.html': '51892582ddccce509d2326760c7403aad5d5f512a3cc581d806fd7e0773bb173',
  'options.js': '943be80343354708fde97d6025f9caa4146c8ba25e8bfc6aee2ea2a9a6cfa34c',
  'options.css': 'e0afb1da97bdda747b77876dc4f1d0a3b2b71fc112f97b796211475c2afff3fd',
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
