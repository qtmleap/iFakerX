import fs from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { PROFILE } from './location-profile.js';

const dir = new URL('./', import.meta.url);

function sourceBundle(text, filename, exports, dependencies = {}) {
  const source = text
    .replace(/^[ \t]*\/\/.*\n/gm, '')
    .replace(/^import\s+[^;]+;\s*$/gm, '')
    .replace(/^export\s*\{[^}]*\};\s*$/gm, '')
    .replace(/^export\s+(?=(?:async\s+)?function|const|let|class)/gm, '');
  if (/^\s*(import|export)\b/m.test(source)) throw new Error(`Unsupported module syntax: ${filename}`);
  const names = Object.keys(dependencies);
  return `((${names.join(', ')}) => {\n${source}\nreturn Object.freeze({${exports.join(', ')}});\n})(${Object.values(dependencies).join(', ')})`;
}

function moduleBundle(filename, exports, dependencies, transform = source => source) {
  return sourceBundle(transform(fs.readFileSync(new URL(filename, dir), 'utf8')), filename, exports, dependencies);
}

function from(moduleName, names) {
  return Object.fromEntries(names.map(name => [name, `${moduleName}.${name}`]));
}

// The same names taken from the module inside the bundle, which spells each of them once.
function members(moduleName, names) {
  return { [`{ ${names.join(', ')} }`]: moduleName };
}

function locationBundle(profile, bundle = moduleBundle) {
  if (!['debug-local', 'debug-lan', 'permission-scoped-https'].includes(profile?.kind)) throw new Error('Unknown build profile');
  if (profile.kind === 'permission-scoped-https') return bundle('../release/location-profile.js', ['PROFILE', 'normalizeSiteOrigin', 'isProfileLocation']);
  return bundle('location-profile.js', ['PROFILE', 'normalizeSiteOrigin', 'isProfileLocation'], {}, source =>
    source.replace(/export const PROFILE = Object\.freeze\([^\n]+\);/, `export const PROFILE = Object.freeze(${JSON.stringify(profile)});`));
}

// Page scripts are read on every page, so their modules carry no blank lines, no indentation and no line breaks inside a statement or list.
// They also lose the spaces around their punctuation, the brackets around a single parameter and the semicolon before a closing brace outside
// literals, spell true, false and undefined as `!0`, `!1` and `void 0`, and call Object.freeze by the name `F` that the page script gives it. Tests look up the exports of the analyzer and comparisons with
// true, which stay as written. A loop without a body would no longer parse, so there may be none.
// No bundled module may have a template literal over several lines, or a comment behind code. A line with `//` is never joined to the next, which
// a comment would swallow. A line that ends with a brace ends a block, as every other statement ends with a semicolon.
export function joinLines(lines) {
  return lines.reduce((text, line, index) => `${text}${!lines[index - 1].includes('//') &&
    (/(?:[,;{(\[?:=]|=>|&&|\|\||['`]\+)$/.test(lines[index - 1]) || /^(?:[})\].?:]|&&|\|\|)/.test(line) || (lines[index - 1].endsWith('}') && /^\w/.test(line))) ? '' : '\n'}${line}`);
}

// A string, a template with none or one level of others inside, or a pattern, which only stands where no value ends before the slash.
const LITERAL = /('(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"|`(?:\\.|\$\{(?:[^`{}]|`[^`]*`)*\}|[^`\\])*`|(?<=(?:^|[(,=:[!&|?{};>]|\breturn) *)\/(?:\\.|\[(?:\\.|[^\]\\])*\]|[^/\\[])+\/[a-z]*)/;

// One declaration for the constants, or the variables, that follow each other in a block. `kinds` holds that of the open statement at each depth.
function mergeDeclarations(text) {
  const kinds = [null];
  return text.split(LITERAL).map((part, index) => index % 2 ? part : part.replace(/[([{]|[)\]}]|;(\n?)(?:(const|let)\b ?)?|\b(const|let)\b/g, (sign, line, next, first) => {
    if ('([{'.includes(sign)) kinds.push(null);
    else if (')]}'.includes(sign)) kinds.pop();
    else if (next && next === kinds.at(-1)) return `,${line}`;
    else kinds[kinds.length - 1] = next ?? first ?? null;
    return sign;
  })).join('');
}

// What a function may call like something of the page, which another part of its module may mean instead.
const PAGE_NAMES = new Set('confirm console crypto document event frames history location navigation navigator origin parent performance screen self status top window'.split(' '));

// Short names for what a module declares for itself or takes from another. One that is also a word in a string or pattern, or a property, keeps
// its own, as does one that may give a property its name: between a brace or comma and the next, with a default behind it, or as a method.
// Behind a single dot or before a colon stands a property, but not behind the three of a spread or the question mark of a choice.
export function shortenConstants(text, source, exports, imports = []) {
  const own = [...source.matchAll(/^ *(const|let|(?:async )?function) (\w{3,})(?= =|\()/gm)].filter((match, at, all) => !exports.includes(match[2]) && !PAGE_NAMES.has(match[2]) && all.findIndex(other => other[2] === match[2]) === at);
  const assignable = new Set(own.filter(match => !match[1].endsWith('function')).map(match => match[2])), given = new Map();
  // What the module is given stands around it, where the names within it mean nothing.
  const [header] = /^(?:\(\([^)]*\)=>)?/.exec(text), [footer] = /(?:(?<=\}\))\([\w$,]*\))?$/.exec(header && text);
  const body = [...own.map(match => match[2]), ...imports.filter(name => name.length > 5)].reduce((parts, name, index) => {
    const short = `$${index.toString(36)}`, word = `(?<![\\w$])${name}(?![\\w$])`;
    const code = new RegExp(`(?<!(?<!\\.\\.)\\.)${word}(?!:)|(?<=\\?)${word}(?=:)`, 'g'), inserted = new RegExp(`(?<!\\\\)\\$\\{${name}\\}`, 'g'), spelled = parts.filter((part, at) => at % 2 === 0);
    const property = new RegExp(`[{,]\\s*${name}\\s*[,}]|(?<!\\bfunction )${word}\\([^()]*\\)\\s*\\{`), assigned = new RegExp(`(?:[{,]|\\b(?:const|let) )\\s*${name}\\s*=(?![=>])`, 'g');
    if (spelled.some(part => property.test(part)) || spelled.flatMap(part => part.match(assigned) ?? []).length > (assignable.has(name) ? 1 : 0)) return parts;
    const renamed = parts.map((part, at) => at % 2 === 0 ? part.replace(code, () => short) : part.startsWith('`') ? part.replace(inserted, () => `\${${short}}`) : part);
    if (renamed.some(part => new RegExp(word).test(part))) return parts;
    given.set(name, short);
    return renamed;
  }, text.slice(header.length, text.length - footer.length).split(LITERAL)).join('');
  return header.replace(/\w+/g, name => given.has(name) ? `${name}:${given.get(name)}` : name) + body + footer;
}

// A bundled module without what only a reader needs. Its text calls `Object.freeze` by the name `F`, which the script around it must declare.
function compactBundle(source, filename, exports, dependencies = {}) {
  const lines = source.split('\n').map(line => line.trim()).filter(Boolean);
  for (const line of lines) {
    if (/\S\s+\/\/ /.test(line)) throw new Error(`Unsupported comment behind code: ${filename}`);
    if (line.split('`').length % 2 === 0 && !/\/.*`.*\//.test(line)) throw new Error(`Unsupported template literal: ${filename}`);
  }
  const compact = part => part.replace(/ ([!=]==(?! true\b)|[<>]=?|[-+*|&?]*=|[-+*]) (?![=+-]|!--)/g, '$1').replace(/(?<=^|[)\]]) \+$/, '+').replace(/ *(=>|&&|\|\||\?\?|[(){}[\],;:?]) */g, '$1')
    .replace(/\bObject\.freeze\(/g, 'F(').replace(/(?<!===? )\b(?:true|(false))\b/g, (word, no) => no ? '!1' : '!0').replace(/(?<![\w$.])undefined(?![\w$:])/g, 'void 0').replace(/[;,](?=})|(?<=}=) |(?<=\breturn) (?=!|$)/g, '').replace(/(?<![\w$])\((\w+)\)=>/g, '$1=>');
  const unescaped = literal => /^".*\\"/.test(literal) && !literal.includes("'") ? `'${literal.slice(1, -1).replace(/\\(.)/g, (pair, sign) => sign === '"' ? sign : pair)}'` : literal;
  return shortenConstants(mergeDeclarations(joinLines(lines.map((line, at) => line.includes('//') || !lines[at + 1]?.startsWith('}') ? line : line.replace(/;$/, ''))
    .map(line => line.split('`').length > 3 || (filename === 'analyzer.js' && /^return Object\.freeze/.test(line)) ? line : line.split(LITERAL).map((part, index) => index % 2 ? unescaped(part) : compact(part)).join('')))), source, exports, Object.keys(dependencies).flatMap(names => names.match(/\w+/g)));
}

const pageModule = (filename, exports, dependencies, transform) => compactBundle(moduleBundle(filename, exports, dependencies, transform), filename, exports, dependencies);
export const compactModule = (text, filename, exports, dependencies) => compactBundle(sourceBundle(text, filename, exports, dependencies), filename, exports, dependencies);

export function buildInlineScript({ profile = PROFILE } = {}) {
  return `(() => {
'use strict';
const F = Object.freeze;
const locationProfile = ${locationBundle(profile, pageModule)};
const isAllowedLocation = location => locationProfile.isProfileLocation(location);
if (!document.defaultView || document.defaultView.top !== document.defaultView || !isAllowedLocation(new URL(document.location.href))) return;
if (globalThis.__iFakerXInlineStarted) return;
globalThis.__iFakerXInlineStarted = true;
const session=${pageModule('page-session.js', ['createPageSession'])};
const gesture=${pageModule('gesture-intent.js', ['createGestureIntentRecorder'])};
const loadFeatures = () => {
const gen=${pageModule('generator-core.js', ['randomInt', 'NAME_STYLES', 'DEFAULT_PASSWORD_POLICY', 'normalizePasswordPolicy', 'PASSWORD_LENGTH_RANGE'])};
const chars=${pageModule('password-characters.js', ['PASSWORD_CHARACTERS', 'PRINTABLE_ASCII', 'uniqueCharacters', 'intersectCharacters', 'characterKind', 'patternCharacterClass'])};
const pattern=${pageModule('password-pattern.js', ['parsePasswordPattern'], members('chars', ['PRINTABLE_ASCII', 'patternCharacterClass']))};
const rules=${pageModule('password-rules.js', ['parsePasswordRules'], members('chars', ['PRINTABLE_ASCII', 'characterKind', 'uniqueCharacters']))};
const pwForm=${pageModule('password-form.js', ['passwordConstraintsFor', 'fitsDeclaredPasswordRules', 'generateFormPassword'], {
    ...members('gen', ['normalizePasswordPolicy', 'randomInt', 'PASSWORD_LENGTH_RANGE']),
    ...members('chars', ['PASSWORD_CHARACTERS', 'PRINTABLE_ASCII', 'characterKind', 'intersectCharacters', 'uniqueCharacters']),
    ...members('pattern', ['parsePasswordPattern']), ...members('rules', ['parsePasswordRules']) })};
const phones=${pageModule('phone-data.js', ['PHONE_DATA'])};
const phone=${pageModule('phone.js', ['generatePhoneCandidate', 'isPhoneCandidate'], { ...members('phones', ['PHONE_DATA']), ...members('gen', ['randomInt']) })};
const dom=${pageModule('analyzer-dom.js', ['allTexts', 'callTexts', 'hiddenReason', 'ineligibleReason', 'isConcealed', 'isUnseen', 'labelledNames', 'labelledNodes', 'lockReason', 'normalized', 'shownTexts', 'visibleText'])};
const heads=${pageModule('analyzer-headings.js', ['CHANGE', 'CHANGES', 'CONTROLS', 'HEADINGS', 'JP_CHANGE', 'NAV_FOOTER', 'NECESSITY', 'NOTE', 'PART_CAPTION', 'PLACE', 'RESTORE', 'advertises', 'applicableForm', 'blockBeside', 'captionSubject', 'formHeadings', 'hasFields', 'headingRank', 'holdsOnly', 'imagesOf', 'isAside', 'isBrand', 'isData', 'isDataField', 'isField', 'isIdleNote', 'isLinked', 'isPartCaption', 'isRegistrationAction', 'isRegistrationCaption', 'isStepCaption', 'isTitle', 'joined', 'lastingTitles', 'legends', 'memo', 'opens', 'precedes', 'readPage', 'registers', 'registrationText', 'takesData', 'withoutNecessity'],
    members('dom', ['allTexts', 'callTexts', 'hiddenReason', 'ineligibleReason', 'isConcealed', 'isUnseen', 'labelledNames', 'labelledNodes', 'lockReason', 'normalized', 'shownTexts', 'visibleText']))};
const owners=${pageModule('analyzer-ownership.js', ['belongsToOtherParty', 'labelTexts', 'namesAround', 'namesOf', 'namesWithin', 'registersOther', 'tails', 'textKey'],
    { ...members('dom', ['allTexts', 'callTexts', 'ineligibleReason', 'isUnseen', 'labelledNames', 'shownTexts']), ...members('heads', ['CONTROLS', 'NECESSITY', 'PLACE', 'blockBeside', 'captionSubject', 'formHeadings', 'hasFields', 'headingRank', 'holdsOnly', 'isBrand', 'isDataField', 'isPartCaption', 'isRegistrationCaption', 'isStepCaption', 'joined', 'legends', 'memo', 'precedes', 'readPage', 'takesData']) })};
const roles=${pageModule('analyzer-roles.js', ['ADDRESS_ROLES', 'ADDRESS_VALUE_KEYS', 'KANA_ROLES', 'ROLE_ORDER', 'autocompleteTokens', 'autocompleteContext', 'isScoped', 'resolveRole', 'hiddenReason', 'controlIneligibleReason', 'describe'],
    { ...members('dom', ['hiddenReason', 'ineligibleReason', 'isConcealed', 'normalized']), ...members('heads', ['NECESSITY']), ...members('owners', ['belongsToOtherParty', 'labelTexts', 'textKey']) })};
const splits=${pageModule('analyzer-split.js', ['splitGroups', 'isWholeSplit', 'isSplitMember', 'findDateOption', 'isEmptyDateSelect', 'datePartValues', 'optionFor', 'validBirthday', 'fitsRange'],
    { ...members('owners', ['labelTexts', 'textKey']), ...members('roles', ['autocompleteTokens', 'hiddenReason']) })};
const values=${pageModule('analyzer-values.js', ['hintConstraint', 'fitsHint', 'controlFits', 'isEmptyControl', 'findPrefectureOption', 'fitsConstraints', 'buildPlan', 'holdsValue'],
    { ...members('phone', ['isPhoneCandidate']), ...members('pwForm', ['fitsDeclaredPasswordRules']),
      ...members('roles', ['ADDRESS_ROLES', 'ADDRESS_VALUE_KEYS', 'KANA_ROLES', 'describe']),
      ...members('splits', ['datePartValues', 'findDateOption', 'fitsRange', 'isEmptyDateSelect', 'optionFor', 'validBirthday']) })};
const signup=${pageModule('analyzer-signup.js', ['passwordSignals', 'signupContext'],
    { ...members('dom', ['allTexts', 'hiddenReason', 'ineligibleReason', 'isConcealed', 'labelledNodes', 'normalized', 'shownTexts']), ...members('heads', ['CHANGE', 'CHANGES', 'CONTROLS', 'HEADINGS', 'JP_CHANGE', 'NAV_FOOTER', 'NECESSITY', 'NOTE', 'PART_CAPTION', 'RESTORE', 'advertises', 'applicableForm', 'captionSubject', 'formHeadings', 'imagesOf', 'isAside', 'isData', 'isField', 'isIdleNote', 'isLinked', 'isRegistrationAction', 'isStepCaption', 'isTitle', 'joined', 'lastingTitles', 'legends', 'memo', 'opens', 'precedes', 'readPage', 'registers', 'registrationText', 'withoutNecessity']),
      ...members('owners', ['labelTexts', 'namesAround', 'namesOf', 'namesWithin', 'registersOther', 'tails', 'textKey']), ...members('roles', ['autocompleteTokens', 'controlIneligibleReason', 'isScoped', 'resolveRole']), ...members('values', ['controlFits', 'hintConstraint']) })};
const analyzer=${pageModule('analyzer.js', ['isAllowedLocation', 'inspectDocument', 'scanDocument', 'fillScanned', 'countFillable', 'createAnalyzerSession'],
    { ...members('locationProfile', ['isProfileLocation']), ...members('phone', ['isPhoneCandidate']), ...members('pwForm', ['passwordConstraintsFor']),
      ...members('roles', ['ADDRESS_ROLES', 'ROLE_ORDER', 'autocompleteContext', 'autocompleteTokens', 'describe', 'controlIneligibleReason', 'resolveRole']),
      ...members('values', ['buildPlan', 'controlFits', 'findPrefectureOption', 'fitsConstraints', 'fitsHint', 'holdsValue', 'isEmptyControl']),
      ...members('splits', ['isSplitMember', 'isWholeSplit', 'optionFor', 'splitGroups']),
      ...members('signup', ['passwordSignals', 'signupContext']) })};
const candidates=${pageModule('candidate.js', ['generatePageCandidate'], {
    ...members('gen', ['randomInt', 'DEFAULT_PASSWORD_POLICY']), ...members('pwForm', ['generateFormPassword']) })};
const support=${pageModule('inline-support.js', ['INLINE_ADDRESS_ROLES', 'INLINE_NAME_ROLES', 'INLINE_VALUE_KEYS', 'INLINE_CANDIDATE_KEYS', 'changesPageState', 'confirmMessageFor', 'inlinePolicyKey', 'mayRevealForm', 'validPasswordPolicy'],
    members('gen', ['normalizePasswordPolicy']))};
const ctrl=${pageModule('inline-controller.js', ['createInlineController', 'confirmMessageFor'], { ...members('gesture', ['createGestureIntentRecorder']), ...members('phone', ['generatePhoneCandidate']), ...members('roles', ['describe']),
    ...members('support', ['INLINE_ADDRESS_ROLES', 'INLINE_NAME_ROLES', 'INLINE_VALUE_KEYS', 'INLINE_CANDIDATE_KEYS', 'changesPageState', 'confirmMessageFor', 'inlinePolicyKey', 'mayRevealForm', 'validPasswordPolicy']) })};
return F({analyzer,generateCandidate:candidates.generatePageCandidate,generatePhoneCandidate:phone.generatePhoneCandidate,NAME_STYLES:gen.NAME_STYLES,createController:ctrl.createInlineController});
};
const page=${pageModule('page-controller.js', ['installPage'], { ...members('session', ['createPageSession']), ...members('gesture', ['createGestureIntentRecorder']) })};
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
