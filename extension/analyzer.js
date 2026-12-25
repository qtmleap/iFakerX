import { isProfileLocation } from './location-profile.js';
import { isPhoneCandidate } from './phone.js';
import { ADDRESS_ROLES, ROLE_ORDER, autocompleteContext, autocompleteTokens, describe, controlIneligibleReason, resolveRole } from './analyzer-roles.js';
import { buildPlan, controlFits, findPrefectureOption, fitsConstraints, fitsHint, holdsValue, isEmptyControl } from './analyzer-values.js';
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
    map.get(role).push({ el, role, source: resolved.source, kana: resolved.kana, line1: resolved.line1 });
  };
  for (const el of form.elements) {
    const isInput = el.localName === 'input' && (el.type === 'text' || el.type === 'tel');
    if (!isInput && el.localName !== 'select') continue;
    const resolved = resolveRole(el);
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
    else if (group.length > 1) group.forEach((entry) => skip(entry.el, 'duplicate'));
    else if (group[0].el.value !== '') skip(group[0].el, 'nonempty');
    else entries.push(group[0]);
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
      if (group.length > 1) reasons.set(entry, 'duplicate');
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
    previous.entries.every((entry, index) => entry.el === current.entries[index].el && entry.role === current.entries[index].role);
}

export function inspectDocument(doc) {
  return analyze(doc);
}

export function scanDocument(doc) {
  return scanUsing(doc, STATE);
}

function scanUsing(doc, scanState) {
  scanState.delete(doc);
  const analysis = analyze(doc);
  if (!analysis.ok) return { ok: false, reason: analysis.reason, fields: [], skipped: analysis.skipped || [] };
  for (const entry of analysis.entries) entry.preview = describe(entry.el);
  scanState.set(doc, analysis);
  return {
    ok: true,
    form: analysis.form.id || analysis.form.getAttribute('name') || '(form)',
    fields: analysis.entries.map((entry) => ({ role: entry.role, source: entry.source, ...entry.preview })),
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
    scanDocument: document => scanUsing(document, scanState),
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
  const passwordPlan = [...plan].filter(([entry]) => entry.role === 'newPassword' || entry.role === 'confirmPassword');
  let passwordStarted = false;
  const contextIsCurrent = () => {
    const context = signupContext(doc);
    return context.ok && context.form === state.form && context.formEvidenceKey === state.formEvidenceKey;
  };
  const isWritable = (entry, item) => {
    const isPassword = entry.role === 'newPassword' || entry.role === 'confirmPassword';
    const currentDescription = describe(entry.el);
    const currentRole = isPassword ? entry.role : resolveRole(entry.el).role;
    return entry.el.isConnected && entry.el.form === state.form && isEmptyControl(entry.el) &&
      !controlIneligibleReason(entry.el) && currentRole === entry.role && !passwordSignals(state.form).current &&
      (!isPassword || (entry.el.type === 'password' && (entry.passwordSource === 'signup-context' || !!autocompleteTokens(entry.el)?.includes('new-password')))) &&
      (isPassword || controlFits(entry.el, entry.role)) &&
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
    if (!passwordStarted && (entry.role === 'newPassword' || entry.role === 'confirmPassword')) {
      if (!passwordPlan.every(([passwordEntry, passwordItem]) => isWritable(passwordEntry, passwordItem))) return { ok: false, reason: 'stale', filled, skipped };
      passwordStarted = true;
    }
    if (item.option) entry.el.selectedIndex = item.option.index; else setter.call(entry.el, item.value);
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
