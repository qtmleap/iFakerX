import { isProfileLocation } from './location-profile.js';
import { isPhoneCandidate } from './phone.js';
import { ADDRESS_ROLES, ROLE_ORDER, autocompleteContext, autocompleteTokens, describe, controlIneligibleReason, resolveRole } from './analyzer-roles.js';
import { buildPlan, controlFits, findPrefectureOption, fitsConstraints, fitsHint, holdsValue, isEmptyControl } from './analyzer-values.js';
import { isSplitMember, isWholeSplit, optionFor, splitGroups } from './analyzer-split.js';
import { passwordSignals, signupContext } from './analyzer-signup.js';
import { passwordConstraintsFor } from './password-form.js';

const STATE = new WeakMap();

export function isAllowedLocation(loc) {
  return isProfileLocation(loc);
}

function analyzeForm(form, context) {
  const entries = [];
  const skipped = [];
  const skip = (el, reason) => skipped.push({ reason, ...describe(el) });
  const fresh = context.passwordControls;

  const byRole = new Map();
  const addressByRole = new Map();
  let addressBlocked = false;
  const collect = (map, role, el, resolved) => {
    if (!map.has(role)) map.set(role, []);
    map.get(role).push({ el, role, source: resolved.source, kana: resolved.kana, line1: resolved.line1, part: resolved.part });
  };
  const splitControls = new Set();
  for (const { role, members, foreign } of splitGroups(form)) {
    const blocked = members.map(({ el }) => foreign || autocompleteContext(el).scoped ? 'unsupported' : controlIneligibleReason(el));
    members.forEach(({ el, part }, index) => {
      splitControls.add(el);
      if (blocked.some(Boolean)) skip(el, blocked[index] || 'incomplete');
      else collect(role === 'postal' ? addressByRole : byRole, role, el, { source: 'label', part });
    });
    if (role === 'postal' && blocked.some(Boolean)) addressBlocked = true;
  }
  for (const el of form.elements) {
    const isInput = el.localName === 'input' && ['text', 'tel', 'date'].includes(el.type);
    if ((!isInput && el.localName !== 'select') || splitControls.has(el)) continue;
    const resolved = resolveRole(el);
    if (el.type === 'date' && resolved.role !== 'birthday') continue;
    if (resolved.ambiguous) {
      if (el.type === 'text') skip(el, 'ambiguous');
      if (resolved.candidates.some((role) => ADDRESS_ROLES.includes(role))) addressBlocked = true;
      continue;
    }
    const role = resolved.role;
    if (!role) continue;
    const isAddress = ADDRESS_ROLES.includes(role);
    if (role === 'unsupported') { skip(el, 'unsupported'); continue; }
    const supportedRole = isAddress || role === 'tel' || role === 'birthday';
    if (!controlFits(el, role)) {
      if (supportedRole) { skip(el, 'unsupported'); if (isAddress) addressBlocked = true; }
      continue;
    }
    if (supportedRole && autocompleteContext(el).scoped) {
      skip(el, 'unsupported');
      if (isAddress) addressBlocked = true;
      continue;
    }
    const ineligible = controlIneligibleReason(el);
    if (ineligible) { skip(el, ineligible); if (isAddress) addressBlocked = true; continue; }
    collect(isAddress ? addressByRole : byRole, role, el, resolved);
  }

  const present = (...roles) => roles.some((role) => byRole.has(role));
  for (const [role, group] of byRole) {
    if (role === 'fullName' && present('family', 'given')) group.forEach((entry) => skip(entry.el, 'redundant'));
    else if (role === 'fullKana' && present('familyKana', 'givenKana')) group.forEach((entry) => skip(entry.el, 'redundant'));
    else if (group.length > 1 && !isWholeSplit(group)) group.forEach((entry) => skip(entry.el, 'duplicate'));
    else if (group.every((entry) => isEmptyControl(entry.el, entry.part))) entries.push(...group);
    else group.forEach((entry) => skip(entry.el, isEmptyControl(entry.el, entry.part) ? 'incomplete' : 'nonempty'));
  }

  const towns = addressByRole.get('town') || [];
  if (towns.some((entry) => entry.line1) && (addressByRole.get('city') || []).length !== 1) {
    towns.filter((entry) => entry.line1).forEach((entry) => skip(entry.el, 'unsupported'));
    const remaining = towns.filter((entry) => !entry.line1);
    if (remaining.length) addressByRole.set('town', remaining); else addressByRole.delete('town');
  }
  const addressEntries = [...addressByRole.values()].flat();
  const reasons = new Map();
  for (const group of addressByRole.values()) {
    for (const entry of group) {
      if (group.length > 1 && !isWholeSplit(group)) reasons.set(entry, 'duplicate');
      else if (!isEmptyControl(entry.el)) reasons.set(entry, 'nonempty');
    }
  }
  const sections = new Set(addressEntries.map((entry) => autocompleteContext(entry.el).sections));
  if (addressBlocked || reasons.size || sections.size > 1) {
    addressEntries.forEach((entry) => skip(entry.el, reasons.get(entry) || 'incomplete'));
  } else {
    entries.push(...addressEntries);
  }

  const passwords = [];
  let incomplete = false;
  for (const el of fresh) {
    const ineligible = controlIneligibleReason(el);
    if (ineligible) { skip(el, ineligible); incomplete = true; } else passwords.push(el);
  }
  if (incomplete) passwords.forEach((el) => skip(el, 'incomplete'));
  else if (passwords.length > 2) passwords.forEach((el) => skip(el, 'duplicate'));
  else if (passwords.some((el) => el.value !== '')) passwords.forEach((el) => skip(el, 'nonempty'));
  else passwords.forEach((el, index) => entries.push({ el, role: index === 0 ? 'newPassword' : 'confirmPassword',
    source: context.passwordSource === 'autocomplete' ? 'autocomplete' : 'label', passwordSource: context.passwordSource }));

  for (const entry of entries) {
    const hint = context.hints.find((item) => item.control === entry.el);
    entry.hintConstraint = hint?.constraint;
    if (entry.role === 'confirmPassword' && !entry.hintConstraint) entry.hintConstraint = context.hints.find((item) => item.control === fresh[0])?.constraint;
  }

  entries.sort((left, right) => ROLE_ORDER.indexOf(left.role) - ROLE_ORDER.indexOf(right.role));
  return { entries, skipped };
}

function analyze(doc) {
  const win = doc.defaultView;
  if (!win || win.top !== win) return { ok: false, reason: 'not-top-frame' };
  const loc = doc.location ? new URL(doc.location.href) : null;
  if (!isAllowedLocation(loc)) {
    return { ok: false, reason: 'origin-not-allowed' };
  }
  const context = signupContext(doc);
  if (!context.ok) return context;
  const { form } = context;
  const { entries, skipped } = analyzeForm(form, context);
  if (!entries.length) return { ok: false, reason: 'nothing-to-fill', skipped: skipped.slice() };
  const passwordConstraints = passwordConstraintsFor(entries);
  return { ok: true, form, entries, skipped, formEvidenceKey: context.formEvidenceKey,
    generationOptions: Object.freeze({ ...context.generationOptions, ...(passwordConstraints ? { passwordConstraints } : {}) }) };
}

function sameAnalysis(previous, current) {
  return previous.form === current.form && previous.formEvidenceKey === current.formEvidenceKey && previous.entries.length === current.entries.length &&
    previous.entries.every((entry, index) => entry.el === current.entries[index].el && entry.role === current.entries[index].role &&
      entry.part === current.entries[index].part);
}

export function inspectDocument(doc) {
  return analyze(doc);
}

export function scanDocument(doc, preview) {
  return scanUsing(doc, STATE, preview);
}

const plannedText = ({ option, value, number }) => String(option ? option.text.trim().slice(0, 80) : value ?? number);

// The exact text a fill would write to each entry, or why it would skip it.
function planOutcomes(entries, { values, options }) {
  const skipped = [];
  const plan = buildPlan(entries, values, options, skipped);
  return new Map(entries.map((entry) => [entry, plan.has(entry) ? { value: plannedText(plan.get(entry)) } :
    { reason: skipped.find(({ target, label }) => target === entry.preview.target && label === entry.preview.label)?.reason }]));
}

function scanUsing(doc, scanState, preview) {
  scanState.delete(doc);
  const analysis = analyze(doc);
  if (!analysis.ok) return { ok: false, reason: analysis.reason, fields: [], skipped: analysis.skipped || [] };
  for (const entry of analysis.entries) entry.preview = describe(entry.el);
  scanState.set(doc, analysis);
  analysis.outcomes = preview && planOutcomes(analysis.entries, preview);
  return {
    ok: true,
    form: analysis.form.id || analysis.form.getAttribute('name') || '(form)',
    fields: analysis.entries.map((entry) => ({ role: entry.role, source: entry.source, ...entry.preview, ...analysis.outcomes?.get(entry) })),
    skipped: analysis.skipped,
  };
}

export function fillScanned(doc, values, options = {}) {
  return fillUsing(doc, values, options, STATE);
}

// How many controls a fill with these values and options would write, without touching the page or a pending scan.
export function countFillable(entries, values, options = {}) {
  return buildPlan(entries, values, options, []).size;
}

export function createAnalyzerSession() {
  const scanState = new WeakMap();
  return Object.freeze({ isAllowedLocation, inspectDocument,
    scanDocument: (document, preview) => scanUsing(document, scanState, preview),
    fillScanned: (document, values, options = {}) => fillUsing(document, values, options, scanState) });
}

function fillUsing(doc, values, options, scanState) {
  const state = scanState.get(doc);
  scanState.delete(doc);
  if (!state) return { ok: false, reason: 'no-scan' };
  const now = analyze(doc);
  if (!now.ok || !sameAnalysis(state, now)) return { ok: false, reason: 'stale' };
  const win = doc.defaultView;
  const setter = Object.getOwnPropertyDescriptor(win.HTMLInputElement.prototype, 'value').set;
  const filled = [];
  const written = [];
  const skipped = [];
  const plan = buildPlan(state.entries, values, options, skipped);
  // The page changed its limits after the preview, so nobody has seen this value.
  if (state.outcomes && [...plan].some(([entry, item]) => plannedText(item) !== state.outcomes.get(entry)?.value)) return { ok: false, reason: 'stale' };
  const groupOf = (entry) => entry.role === 'newPassword' || entry.role === 'confirmPassword' ? 'password' : entry.part && entry.role;
  const startedGroups = new Set();
  const contextIsCurrent = () => {
    const context = signupContext(doc);
    return context.ok && context.form === state.form && context.formEvidenceKey === state.formEvidenceKey;
  };
  const isWritable = (entry, item) => {
    const isPassword = entry.role === 'newPassword' || entry.role === 'confirmPassword';
    const currentDescription = describe(entry.el);
    const sameRole = isPassword || (entry.part ? isSplitMember(state.form, entry) : resolveRole(entry.el).role === entry.role && controlFits(entry.el, entry.role));
    return entry.el.isConnected && entry.el.form === state.form && isEmptyControl(entry.el, entry.part) &&
      !controlIneligibleReason(entry.el) && sameRole && !passwordSignals(state.form).current &&
      (!isPassword || (entry.el.type === 'password' && (entry.passwordSource === 'signup-context' || !!autocompleteTokens(entry.el)?.includes('new-password')))) &&
      (item.number === undefined || !!optionFor(entry, item)) &&
      (!item.option || findPrefectureOption(entry.el, values.prefecture) === item.option) &&
      (!item.value || (fitsConstraints(entry.el, item.value) && fitsHint(entry, item.value))) &&
      currentDescription.target === entry.preview.target && currentDescription.label === entry.preview.label;
  };
  for (const entry of state.entries) {
    const item = plan.get(entry);
    if (item && !isWritable(entry, item)) return { ok: false, reason: 'stale', filled, skipped };
  }
  for (const entry of state.entries) {
    const item = plan.get(entry);
    if (!item) continue;
    if (entry.role === 'tel' && !isPhoneCandidate(item.value)) {
      skipped.push({ reason: 'phone-unavailable', ...describe(entry.el) });
      continue;
    }
    if (!contextIsCurrent() || !isWritable(entry, item)) return { ok: false, reason: 'stale', filled, skipped };
    const group = groupOf(entry);
    if (group && !startedGroups.has(group)) {
      if (![...plan].every(([other, otherItem]) => groupOf(other) !== group || isWritable(other, otherItem))) return { ok: false, reason: 'stale', filled, skipped };
      startedGroups.add(group);
    }
    const option = optionFor(entry, item);
    if (option) entry.el.selectedIndex = option.index; else setter.call(entry.el, item.value);
    entry.el.dispatchEvent(new win.Event('input', { bubbles: true }));
    entry.el.dispatchEvent(new win.Event('change', { bubbles: true }));
    written.push([entry, item]);
    filled.push({ role: entry.role, ...describe(entry.el) });
    if (!written.every(([previous, previousItem]) => holdsValue(previous, previousItem))) {
      return { ok: false, reason: 'stale', filled, skipped };
    }
  }
  return { ok: true, filled, skipped };
}
