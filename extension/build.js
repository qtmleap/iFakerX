import fs from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { PROFILE } from './location-profile.js';

const dir = new URL('./', import.meta.url);

function moduleBundle(filename, exports, dependencies = {}, transform = source => source) {
  const source = transform(fs.readFileSync(new URL(filename, dir), 'utf8'))
    .replace(/^[ \t]*\/\/.*\n/gm, '')
    .replace(/^import\s+[^;]+;\s*$/gm, '')
    .replace(/^export\s*\{[^}]*\};\s*$/gm, '')
    .replace(/^export\s+(?=(?:async\s+)?function|const|let|class)/gm, '');
  if (/^\s*(import|export)\b/m.test(source)) throw new Error(`Unsupported module syntax: ${filename}`);
  const names = Object.keys(dependencies);
  return `((${names.join(', ')}) => {\n${source}\nreturn Object.freeze({${exports.join(', ')}});\n})(${Object.values(dependencies).join(', ')})`;
}

function from(moduleName, names) {
  return Object.fromEntries(names.map(name => [name, `${moduleName}.${name}`]));
}

// The same names taken from the module inside the bundle, which spells each of them once.
function members(moduleName, names) {
  return { [`{ ${names.join(', ')} }`]: moduleName };
}

function locationBundle(profile) {
  if (!['debug-local', 'debug-lan', 'permission-scoped-https'].includes(profile?.kind)) throw new Error('Unknown build profile');
  if (profile.kind === 'permission-scoped-https') return moduleBundle('../release/location-profile.js', ['PROFILE', 'normalizeSiteOrigin', 'isProfileLocation']);
  return moduleBundle('location-profile.js', ['PROFILE', 'normalizeSiteOrigin', 'isProfileLocation'], {}, source =>
    source.replace(/export const PROFILE = Object\.freeze\([^\n]+\);/, `export const PROFILE = Object.freeze(${JSON.stringify(profile)});`));
}

// Page scripts are read on every page, so their modules carry no blank lines, no indentation and no line breaks inside a statement or list.
// Lines other than exports, which tests look up, also lose the spaces around their punctuation, except around equality, the brackets around a single
// parameter and the semicolon before a closing brace outside literals. A loop without a body would no longer parse, so there may be none.
// No bundled module may have a template literal over several lines, or a comment behind code. A line with `//` is never joined to the next, which
// a comment would swallow.
export function joinLines(lines) {
  return lines.reduce((text, line, index) => `${text}${!lines[index - 1].includes('//') &&
    (/(?:[,;{(\[?:=]|=>|&&|\|\|)$/.test(lines[index - 1]) || /^(?:[})\].?:]|&&|\|\|)/.test(line)) ? '' : '\n'}${line}`);
}

// A string, a template without another inside, or a pattern, which only stands where no value ends before the slash.
const LITERAL = /('(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"|`(?:\\.|[^`\\])*`|(?<=(?:^|[(,=:[!&|?{};>]|\breturn) *)\/(?:\\.|\[(?:\\.|[^\]\\])*\]|[^/\\[])+\/[a-z]*)/;

function pageModule(...args) {
  const lines = moduleBundle(...args).split('\n').map(line => line.trim()).filter(Boolean);
  for (const line of lines) {
    if (/\S\s+\/\/ /.test(line)) throw new Error(`Unsupported comment behind code: ${args[0]}`);
    if (line.split('`').length % 2 === 0 && !/\/.*`.*\//.test(line)) throw new Error(`Unsupported template literal: ${args[0]}`);
  }
  const compact = part => part.replace(/ *(=>|&&|\|\||\?\?|[(){}[\],;:?]) *| ([=+*-]|[<>]=?) (?![=+-])/g, '$1$2')
    .replace(/[;,](?=})|(?<=}=) |(?<=\breturn) (?=!|$)/g, '').replace(/(?<![\w$])\((\w+)\)=>/g, '$1=>');
  return joinLines(lines.map((line, at) => line.includes('//') || !lines[at + 1]?.startsWith('}') ? line : line.replace(/;$/, ''))
    .map(line => line.split('`').length > 3 || /^return Object\.freeze/.test(line) ? line : line.split(LITERAL).map((part, index) => index % 2 ? part : compact(part)).join('')));
}

export function buildInlineScript({ profile = PROFILE } = {}) {
  return `(() => {
'use strict';
const locationProfile = ${locationBundle(profile)};
const isAllowedLocation = location => locationProfile.isProfileLocation(location);
if (!document.defaultView || document.defaultView.top !== document.defaultView || !isAllowedLocation(new URL(document.location.href))) return;
if (globalThis.__iFakerXInlineStarted) return;
globalThis.__iFakerXInlineStarted = true;
const session = ${pageModule('page-session.js', ['createPageSession'])};
const gesture = ${pageModule('gesture-intent.js', ['createGestureIntentRecorder'])};
const loadFeatures = () => {
const generatorCore = ${pageModule('generator-core.js', ['randomInt', 'NAME_STYLES', 'DEFAULT_PASSWORD_POLICY', 'normalizePasswordPolicy', 'PASSWORD_LENGTH_RANGE'])};
const passwordCharacters = ${pageModule('password-characters.js', ['PASSWORD_CHARACTERS', 'PRINTABLE_ASCII', 'uniqueCharacters', 'intersectCharacters', 'characterKind', 'patternCharacterClass'])};
const passwordPattern = ${pageModule('password-pattern.js', ['parsePasswordPattern'], members('passwordCharacters', ['PRINTABLE_ASCII', 'patternCharacterClass']))};
const passwordRules = ${pageModule('password-rules.js', ['parsePasswordRules'], members('passwordCharacters', ['PRINTABLE_ASCII', 'characterKind', 'uniqueCharacters']))};
const passwordForm = ${pageModule('password-form.js', ['passwordConstraintsFor', 'fitsDeclaredPasswordRules', 'generateFormPassword'], {
    ...from('generatorCore', ['normalizePasswordPolicy', 'randomInt', 'PASSWORD_LENGTH_RANGE']),
    ...members('passwordCharacters', ['PASSWORD_CHARACTERS', 'PRINTABLE_ASCII', 'characterKind', 'intersectCharacters', 'uniqueCharacters']),
    parsePasswordPattern: 'passwordPattern.parsePasswordPattern', parsePasswordRules: 'passwordRules.parsePasswordRules' })};
const phoneData = ${pageModule('phone-data.js', ['PHONE_DATA'])};
const phone = ${pageModule('phone.js', ['generatePhoneCandidate', 'isPhoneCandidate'], { PHONE_DATA: 'phoneData.PHONE_DATA', randomInt: 'generatorCore.randomInt' })};
const analyzerHeadings = ${pageModule('analyzer-headings.js', ['CONTROLS', 'HEADINGS', 'NAV_FOOTER', 'PLACE', 'advertises', 'applicableForm', 'callTexts', 'captionSubject', 'fieldsIn', 'formHeadings', 'hasFields', 'headingRank', 'hiddenReason', 'imagesOf', 'ineligibleReason', 'isAside', 'isField', 'isLinked', 'isPartCaption', 'isRegistrationAction', 'isRegistrationCaption', 'isStepCaption', 'isTitle', 'joined', 'labelledNames', 'lastingTitles', 'legends', 'memo', 'normalized', 'opens', 'precedes', 'readPage', 'registers', 'registrationText', 'takesData'])};
const analyzerRoles = ${pageModule('analyzer-roles.js', ['ADDRESS_ROLES', 'ADDRESS_VALUE_KEYS', 'KANA_ROLES', 'ROLE_ORDER', 'textKey', 'autocompleteTokens', 'autocompleteContext', 'isScoped', 'labelTexts', 'registersOther', 'resolveRole', 'tails', 'hiddenReason', 'controlIneligibleReason', 'describe'],
    members('analyzerHeadings', ['PLACE', 'callTexts', 'captionSubject', 'fieldsIn', 'formHeadings', 'hasFields', 'headingRank', 'hiddenReason', 'ineligibleReason', 'isPartCaption', 'isRegistrationCaption', 'isStepCaption', 'joined', 'labelledNames', 'legends', 'normalized', 'precedes', 'readPage', 'takesData']))};
const analyzerSplit = ${pageModule('analyzer-split.js', ['splitGroups', 'isWholeSplit', 'isSplitMember', 'findDateOption', 'isEmptyDateSelect', 'datePartValues', 'optionFor', 'validBirthday', 'fitsRange'],
    members('analyzerRoles', ['autocompleteTokens', 'hiddenReason', 'labelTexts', 'textKey']))};
const analyzerValues = ${pageModule('analyzer-values.js', ['hintConstraint', 'fitsHint', 'controlFits', 'isEmptyControl', 'findPrefectureOption', 'fitsConstraints', 'buildPlan', 'holdsValue'],
    { isPhoneCandidate: 'phone.isPhoneCandidate', fitsDeclaredPasswordRules: 'passwordForm.fitsDeclaredPasswordRules',
      ...members('analyzerRoles', ['ADDRESS_ROLES', 'ADDRESS_VALUE_KEYS', 'KANA_ROLES', 'describe']),
      ...members('analyzerSplit', ['datePartValues', 'findDateOption', 'fitsRange', 'isEmptyDateSelect', 'optionFor', 'validBirthday']) })};
const analyzerSignup = ${pageModule('analyzer-signup.js', ['passwordSignals', 'signupContext'],
    { ...members('analyzerHeadings', ['CONTROLS', 'HEADINGS', 'NAV_FOOTER', 'advertises', 'applicableForm', 'callTexts', 'captionSubject', 'formHeadings', 'hiddenReason', 'imagesOf', 'ineligibleReason', 'isAside', 'isField', 'isLinked', 'isRegistrationAction', 'isStepCaption', 'isTitle', 'joined', 'labelledNames', 'lastingTitles', 'legends', 'memo', 'normalized', 'opens', 'precedes', 'readPage', 'registers', 'registrationText']),
      ...members('analyzerRoles', ['autocompleteTokens', 'controlIneligibleReason', 'isScoped', 'labelTexts', 'registersOther', 'resolveRole', 'tails', 'textKey']), ...members('analyzerValues', ['controlFits', 'hintConstraint']) })};
const analyzer = ${pageModule('analyzer.js', ['isAllowedLocation', 'inspectDocument', 'scanDocument', 'fillScanned', 'countFillable', 'createAnalyzerSession'],
    { isProfileLocation: 'locationProfile.isProfileLocation', isPhoneCandidate: 'phone.isPhoneCandidate', passwordConstraintsFor: 'passwordForm.passwordConstraintsFor',
      ...members('analyzerRoles', ['ADDRESS_ROLES', 'ROLE_ORDER', 'autocompleteContext', 'autocompleteTokens', 'describe', 'controlIneligibleReason', 'resolveRole']),
      ...members('analyzerValues', ['buildPlan', 'controlFits', 'findPrefectureOption', 'fitsConstraints', 'fitsHint', 'holdsValue', 'isEmptyControl']),
      ...members('analyzerSplit', ['isSplitMember', 'isWholeSplit', 'optionFor', 'splitGroups']),
      ...members('analyzerSignup', ['passwordSignals', 'signupContext']) })};
const candidates = ${pageModule('candidate.js', ['generatePageCandidate'], {
    ...from('generatorCore', ['randomInt', 'DEFAULT_PASSWORD_POLICY']), generateFormPassword: 'passwordForm.generateFormPassword' })};
const inlineSupport = ${pageModule('inline-support.js', ['INLINE_ADDRESS_ROLES', 'INLINE_NAME_ROLES', 'INLINE_VALUE_KEYS', 'INLINE_CANDIDATE_KEYS', 'changesPageState', 'confirmMessageFor', 'inlinePolicyKey', 'mayRevealForm', 'validPasswordPolicy'],
    { normalizePasswordPolicy: 'generatorCore.normalizePasswordPolicy' })};
const controllerModule = ${pageModule('inline-controller.js', ['createInlineController', 'confirmMessageFor'], { createGestureIntentRecorder: 'gesture.createGestureIntentRecorder', generatePhoneCandidate: 'phone.generatePhoneCandidate', describe: 'analyzerRoles.describe',
    ...members('inlineSupport', ['INLINE_ADDRESS_ROLES', 'INLINE_NAME_ROLES', 'INLINE_VALUE_KEYS', 'INLINE_CANDIDATE_KEYS', 'changesPageState', 'confirmMessageFor', 'inlinePolicyKey', 'mayRevealForm', 'validPasswordPolicy']) })};
return Object.freeze({ analyzer, generateCandidate: candidates.generatePageCandidate, generatePhoneCandidate: phone.generatePhoneCandidate, NAME_STYLES: generatorCore.NAME_STYLES,
  createController: controllerModule.createInlineController });
};
const page = ${pageModule('page-controller.js', ['installPage'], { createPageSession: 'session.createPageSession', createGestureIntentRecorder: 'gesture.createGestureIntentRecorder' })};
Promise.resolve(page.installPage({ document, browserApi: globalThis.browser, isAllowedLocation, createSession: session.createPageSession,
  loadFeatures })).catch(() => {});
})();
`.replace(/^[ \t]+/gm, '');
}

export function buildContentScript() {
  return "(() => { 'use strict'; })();\n";
}

export function buildBackgroundScript({ profile = PROFILE } = {}) {
  return `(() => {
'use strict';
const locationProfile = ${locationBundle(profile)};
const generator = ${moduleBundle('generator-core.js', ['randomInt', 'NAME_STYLES', 'DEFAULT_PASSWORD_POLICY', 'normalizePasswordPolicy'])};
const settings = ${moduleBundle('site-settings.js', ['defaultSettings', 'normalizeOrigin', 'readSettings', 'resolvePolicy', 'saveSettings', 'validateSettings', 'canonicalJson'], {
    NAME_STYLES: 'generator.NAME_STYLES', normalizePasswordPolicy: 'generator.normalizePasswordPolicy', DEFAULT_PASSWORD_POLICY: 'generator.DEFAULT_PASSWORD_POLICY', normalizeSiteOrigin: 'locationProfile.normalizeSiteOrigin', PROFILE: 'locationProfile.PROFILE' })};
const nativeSettings = ${moduleBundle('native-settings.js', ['createNativeSettings'], { validateSettings: 'settings.validateSettings', canonicalJson: 'settings.canonicalJson' })};
const addresses = ${moduleBundle('address-data.js', ['loadAddressCandidate'], { randomInt: 'generator.randomInt' })};
// A nonpersistent background restarts often, so the name pools are only built by the first request that needs them.
let names;
const pickName = options => (names ??= (() => {
const nameData = ${moduleBundle('name-data.js', ['NAME_DATA'])};
return ${moduleBundle('name-candidate.js', ['pickName'], { NAME_DATA: 'nameData.NAME_DATA', ...from('generator', ['NAME_STYLES', 'randomInt']) })};
})()).pickName(options);
const permissionChanges = ${moduleBundle('site-permission-changes.js', ['COMMAND_KEYS', 'nextSettings'], { defaultSettings: 'settings.defaultSettings', validateSettings: 'settings.validateSettings' })};
const permissions = ${moduleBundle('site-permissions.js', ['createSiteAuthority'], { PROFILE: 'locationProfile.PROFILE', isProfileLocation: 'locationProfile.isProfileLocation',
    COMMAND_KEYS: 'permissionChanges.COMMAND_KEYS', nextSettings: 'permissionChanges.nextSettings', normalizeOrigin: 'settings.normalizeOrigin', readSettings: 'settings.readSettings', resolvePolicy: 'settings.resolvePolicy',
    saveSettings: 'settings.saveSettings', validateSettings: 'settings.validateSettings', createNativeSettings: 'nativeSettings.createNativeSettings' })};
const background = ${moduleBundle('background.js', ['installBackground'], { PROFILE: 'locationProfile.PROFILE', createSiteAuthority: 'permissions.createSiteAuthority', loadAddressCandidate: 'addresses.loadAddressCandidate',
    NAME_STYLES: 'generator.NAME_STYLES', pickName: 'pickName' })};
background.installBackground();
})();\n`;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  fs.writeFileSync(fileURLToPath(new URL('content.js', dir)), buildContentScript());
  fs.writeFileSync(fileURLToPath(new URL('inline.js', dir)), buildInlineScript());
  fs.writeFileSync(fileURLToPath(new URL('background-entry.js', dir)), buildBackgroundScript());
}
