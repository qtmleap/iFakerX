import { isProfileLocation } from './location-profile.ts';
import { isPhoneCandidate } from './phone.ts';
import { ADDRESS_ROLES, ROLE_ORDER, autocompleteContext, autocompleteTokens, describe, controlIneligibleReason, resolveRole } from './analyzer-roles.ts';
import { buildPlan, controlFits, findPrefectureOption, fitsConstraints, fitsHint, holdsValue, isEmptyControl } from './analyzer-values.ts';
import { isSplitMember, isWholeSplit, optionFor, splitGroups } from './analyzer-split.ts';
import { passwordSignals, signupContext } from './analyzer-signup.ts';
import { passwordConstraintsFor } from './password-form.ts';
import type { AnalyzedField, AnalyzerSession, FieldRole, FillOptions, FillPreview, FillResult, FillValues, FilledField, FormAnalysis, FormAnalysisSuccess, FormContext, FormControl, OwnershipScan,
  PlanItem, PlanOutcome, ResolvedRole, ScanResult, ScanState, SkipReason, SkippedField, SplitInspector, SplitPart, StatedRoleName } from './analyzer-types.ts';
import type { LocationLike } from './types.ts';

type ScanStates = WeakMap<Document, ScanState>;
/** A field that was written, with the option that was chosen before it. */
interface Write {
  entry: AnalyzedField;
  item: PlanItem;
  before: number;
  report: FilledField;
}

const STATE: ScanStates = new WeakMap();
const SUPPORTED_ROLES: readonly (FieldRole | StatedRoleName | null)[] = [...ADDRESS_ROLES, 'tel', 'birthday'];

export function isAllowedLocation(loc: LocationLike | null): boolean {
  return isProfileLocation(loc);
}

function analyzeForm(form: HTMLFormElement, context: FormContext): Pick<FormAnalysisSuccess, 'entries' | 'skipped'> {
  const entries: AnalyzedField[] = [];
  const skipped: SkippedField[] = [];
  const skip = (el: FormControl, reason: SkipReason) => skipped.push({ reason, ...describe(el) });
  const fresh = context.passwordControls;
  const scan: OwnershipScan = new Map();

  const byRole = new Map<FieldRole, AnalyzedField[]>();
  const addressByRole = new Map<FieldRole, AnalyzedField[]>();
  let addressBlocked = false;
  const collect = (map: Map<FieldRole, AnalyzedField[]>, role: FieldRole, el: FormControl, resolved: Partial<ResolvedRole> & { part?: SplitPart }) => {
    if (!map.has(role)) map.set(role, []);
    map.get(role)!.push({ el, role, source: resolved.source, kana: resolved.kana, line1: resolved.line1, part: resolved.part });
  };
  const splitControls = new Set<FormControl>();
  // Roles claimed by a field whose tokens alone say that it is for shipping or billing.
  const scopedRoles = new Set<StatedRoleName | null>();
  const inspect: SplitInspector = { roleOf: (el) => resolveRole(el).role, isVisible: (el) => controlIneligibleReason(el) !== 'hidden' };
  for (const { role, members, foreign } of splitGroups(form, inspect)) {
    const contexts = members.map(({ el }) => autocompleteContext(el, scan));
    const reasons = members.map(({ el }) => controlIneligibleReason(el, 'concealed'));
    // A group that nobody can see or that is clearly about someone else says nothing about the other address fields.
    const separate = contexts.every((item) => item.foreign) || reasons.every((reason) => reason === 'concealed');
    const blocked = reasons.map((reason, index) => reason === 'concealed' ? 'hidden' :
      foreign || contexts[index].scoped || contexts[index].foreign ? 'unsupported' : reason);
    members.forEach(({ el, part }, index) => {
      splitControls.add(el);
      if (blocked.some(Boolean)) skip(el, blocked[index] || 'incomplete');
      else collect(role === 'postal' ? addressByRole : byRole, role, el, { source: 'label', part });
    });
    if (role === 'postal' && blocked.some(Boolean) && !separate) addressBlocked = true;
  }
  for (const el of form.elements as Iterable<FormControl>) {
    const isInput = el.localName === 'input' && ['text', 'tel', 'date'].includes(el.type);
    if ((!isInput && el.localName !== 'select') || splitControls.has(el)) continue;
    const resolved = resolveRole(el);
    if (el.type === 'date' && resolved.role !== 'birthday') continue;
    if (!resolved.role && !resolved.ambiguous) continue;
    const reason = controlIneligibleReason(el, 'concealed');
    const { scoped, foreign } = autocompleteContext(el, scan);
    // Traps and fields about someone else are dropped here, so that they never compete with a field of the registrant.
    if (reason === 'concealed' || foreign || scoped) {
      if (resolved.role ? resolved.role === 'unsupported' || SUPPORTED_ROLES.includes(resolved.role) || controlFits(el, resolved.role) : el.type === 'text') {
        skip(el, reason === 'concealed' ? 'hidden' : 'unsupported');
      }
      if (reason !== 'concealed' && !foreign) (resolved.candidates ?? [resolved.role]).forEach((role) => scopedRoles.add(role));
      continue;
    }
    if (resolved.email) {
      skipped.push({ role: 'email', reason: reason || (el.value === '' ? 'email' : 'nonempty'), ...describe(el) });
      continue;
    }
    if (resolved.ambiguous) {
      if (el.type === 'text') skip(el, 'ambiguous');
      if (resolved.candidates!.some((role) => ADDRESS_ROLES.includes(role))) addressBlocked = true;
      continue;
    }
    const role = resolved.role!;
    const isAddress = ADDRESS_ROLES.includes(role);
    if (role === 'unsupported') { skip(el, 'unsupported'); continue; }
    const supportedRole = SUPPORTED_ROLES.includes(role);
    if (!controlFits(el, role)) {
      if (supportedRole) { skip(el, 'unsupported'); if (isAddress) addressBlocked = true; }
      continue;
    }
    if (reason) { skip(el, reason); if (isAddress) addressBlocked = true; continue; }
    collect(isAddress ? addressByRole : byRole, role, el, resolved);
  }

  // Tokens do not show where a shipping block starts, so a twin recognized only by its label may be part of it.
  for (const role of scopedRoles) {
    if (role === 'tel' || role === 'birthday') continue;
    const isAddress = ADDRESS_ROLES.includes(role);
    const twins = (isAddress ? addressByRole : byRole).get(role as FieldRole) ?? [];
    if (twins.length > 0 && twins.every((entry) => entry.source === 'autocomplete')) continue;
    if (isAddress) addressBlocked = true;
    else { twins.forEach((entry) => skip(entry.el, 'duplicate')); byRole.delete(role as FieldRole); }
  }

  const present = (...roles: FieldRole[]): boolean => roles.some((role) => byRole.has(role));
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
  const reasons = new Map<AnalyzedField, SkipReason>();
  for (const group of addressByRole.values()) {
    for (const entry of group) {
      if (group.length > 1 && !isWholeSplit(group)) reasons.set(entry, 'duplicate');
      else if (!isEmptyControl(entry.el)) reasons.set(entry, 'nonempty');
    }
  }
  const sections = new Set(addressEntries.map((entry) => autocompleteContext(entry.el, scan).sections));
  if (addressBlocked || reasons.size || sections.size > 1) {
    addressEntries.forEach((entry) => skip(entry.el, reasons.get(entry) || 'incomplete'));
  } else {
    entries.push(...addressEntries);
  }

  const passwords: FormControl[] = [];
  let incomplete = false;
  const foreign = fresh.filter((el) => { const context = autocompleteContext(el, scan); return context.foreign || context.scoped; });
  for (const el of fresh) {
    if (foreign.includes(el)) { skip(el, 'unsupported'); continue; }
    // After the password of someone else, the next one may be its confirmation.
    const ineligible = controlIneligibleReason(el) || (foreign.length && fresh.indexOf(foreign[0]) < fresh.indexOf(el) ? 'incomplete' : null);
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
    if (entry.role === 'confirmPassword' && !entry.hintConstraint) entry.hintConstraint = context.hints.find((item) => item.control === passwords[0])?.constraint;
  }

  entries.sort((left, right) => ROLE_ORDER.indexOf(left.role) - ROLE_ORDER.indexOf(right.role));
  return { entries, skipped };
}

function analyze(doc: Document): FormAnalysis {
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

function sameAnalysis(previous: FormAnalysisSuccess, current: FormAnalysisSuccess): boolean {
  return previous.form === current.form && previous.formEvidenceKey === current.formEvidenceKey && previous.entries.length === current.entries.length &&
    previous.entries.every((entry, index) => entry.el === current.entries[index].el && entry.role === current.entries[index].role &&
      entry.part === current.entries[index].part);
}

export function inspectDocument(doc: Document): FormAnalysis {
  return analyze(doc);
}

export function scanDocument(doc: Document, preview?: FillPreview | null): ScanResult {
  return scanUsing(doc, STATE, preview);
}

const plannedText = ({ option, value, number }: PlanItem): string => String(option ? option.text.trim().slice(0, 80) : value ?? number);

// The exact text a fill would write to each entry, or why it would skip it.
function planOutcomes(entries: AnalyzedField[], { values, options }: FillPreview): Map<AnalyzedField, PlanOutcome> {
  const skipped: SkippedField[] = [];
  const plan = buildPlan(entries, values, options, skipped);
  return new Map(entries.map((entry): [AnalyzedField, PlanOutcome] => [entry, plan.has(entry) ? { value: plannedText(plan.get(entry)!) } :
    { reason: skipped.find(({ target, label }) => target === entry.preview!.target && label === entry.preview!.label)?.reason }]));
}

function scanUsing(doc: Document, scanState: ScanStates, preview?: FillPreview | null): ScanResult {
  scanState.delete(doc);
  const analysis: FormAnalysis & Pick<ScanState, 'outcomes'> = analyze(doc);
  if (!analysis.ok) return { ok: false, reason: analysis.reason, fields: [], skipped: analysis.skipped || [] };
  for (const entry of analysis.entries) entry.preview = describe(entry.el);
  scanState.set(doc, analysis);
  analysis.outcomes = preview && planOutcomes(analysis.entries, preview);
  return {
    ok: true,
    form: analysis.form.getAttribute('id') || analysis.form.getAttribute('name') || '(form)',
    fields: analysis.entries.map((entry) => ({ role: entry.role, source: entry.source, ...entry.preview!, ...analysis.outcomes?.get(entry) })),
    skipped: analysis.skipped,
  };
}

export function fillScanned(doc: Document, values: FillValues, options: FillOptions = {}): FillResult {
  return fillUsing(doc, values, options, STATE);
}

// How many controls a fill with these values and options would write, without touching the page or a pending scan.
export function countFillable(entries: AnalyzedField[], values: FillValues, options: FillOptions = {}): number {
  return buildPlan(entries, values, options, []).size;
}

export function createAnalyzerSession(): AnalyzerSession {
  const scanState: ScanStates = new WeakMap();
  return Object.freeze<AnalyzerSession>({ isAllowedLocation, inspectDocument,
    scanDocument: (document, preview) => scanUsing(document, scanState, preview),
    fillScanned: (document, values, options = {}) => fillUsing(document, values, options, scanState) });
}

function fillUsing(doc: Document, values: FillValues, options: FillOptions, scanState: ScanStates): FillResult {
  const state = scanState.get(doc);
  scanState.delete(doc);
  if (!state) return { ok: false, reason: 'no-scan' };
  const now = analyze(doc);
  if (!now.ok || !sameAnalysis(state, now)) return { ok: false, reason: 'stale' };
  const win = doc.defaultView as Window & typeof globalThis;
  const setter = Object.getOwnPropertyDescriptor(win.HTMLInputElement.prototype, 'value')!.set!;
  const filled: FilledField[] = [];
  const written: Write[] = [];
  const skipped: SkippedField[] = [];
  const plan = buildPlan(state.entries, values, options, skipped);
  // The page changed its limits after the preview, so nobody has seen this value.
  if (state.outcomes && [...plan].some(([entry, item]) => plannedText(item) !== state.outcomes!.get(entry)?.value)) return { ok: false, reason: 'stale' };
  const groupOf = (entry: AnalyzedField): FieldRole | 'password' | undefined => entry.role === 'newPassword' || entry.role === 'confirmPassword' ? 'password' : entry.part && entry.role;
  const startedGroups = new Set<ReturnType<typeof groupOf>>();
  const publish = (el: FormControl): void => { for (const type of ['input', 'change']) el.dispatchEvent(new win.Event(type, { bubbles: true })); };
  const holds = ({ entry, item }: Pick<Write, 'entry' | 'item'>): boolean => holdsValue(entry, item, state.form);
  const isBroken = (group: ReturnType<typeof groupOf>): boolean => [...plan].some(([entry]) => groupOf(entry) === group && !written.some((write) => write.entry === entry && holds(write)));
  const retract = ({ entry, report }: Write, reason: SkipReason): void => {
    filled.splice(filled.indexOf(report), 1);
    skipped.push({ reason, ...describe(entry.el) });
  };
  // A split value or a password with its confirmation is written completely or not at all.
  // Members the page changed since are left as they are.
  const stop = (): FillResult => {
    // Undoing one group runs page code that may break another, so every group is looked at again.
    for (let group: ReturnType<typeof groupOf>; (group = [...startedGroups].find(isBroken));) {
      startedGroups.delete(group);
      for (const write of written.filter(({ entry }) => groupOf(entry) === group).reverse()) {
        const { entry, before } = write;
        retract(write, 'incomplete');
        if (!holds(write)) continue;
        if (entry.el.localName === 'select') entry.el.selectedIndex = before; else setter.call(entry.el, '');
        publish(entry.el);
      }
    }
    for (const write of written) if (filled.includes(write.report) && !holds(write)) retract(write, 'rejected');
    return { ok: false, reason: 'stale', filled, skipped };
  };
  const contextIsCurrent = (): boolean => {
    const context = signupContext(doc);
    return context.ok && context.form === state.form && context.formEvidenceKey === state.formEvidenceKey;
  };
  const isWritable = (entry: AnalyzedField, item: PlanItem): boolean => {
    const isPassword = entry.role === 'newPassword' || entry.role === 'confirmPassword';
    const currentDescription = describe(entry.el);
    const sameRole = isPassword || (entry.part ? isSplitMember(state.form, entry) : resolveRole(entry.el).role === entry.role && controlFits(entry.el, entry.role));
    const { scoped, foreign } = autocompleteContext(entry.el);
    return entry.el.isConnected && entry.el.form === state.form && !scoped && !foreign && isEmptyControl(entry.el, entry.part) &&
      !controlIneligibleReason(entry.el) && sameRole && !passwordSignals(state.form).current &&
      (!isPassword || (entry.el.type === 'password' && (entry.passwordSource === 'signup-context' || !!autocompleteTokens(entry.el)?.includes('new-password')))) &&
      (item.number === undefined || !!optionFor(entry, item)) &&
      (!item.option || findPrefectureOption(entry.el, values.prefecture) === item.option) &&
      (!item.value || (fitsConstraints(entry.el, item.value) && fitsHint(entry, item.value))) &&
      currentDescription.target === entry.preview!.target && currentDescription.label === entry.preview!.label;
  };
  for (const entry of state.entries) {
    const item = plan.get(entry);
    if (item && !isWritable(entry, item)) return { ok: false, reason: 'stale', filled, skipped };
  }
  for (const entry of state.entries) {
    const item = plan.get(entry);
    if (!item) continue;
    if (entry.role === 'tel' && !startedGroups.has('tel') && !isPhoneCandidate(item.whole)) {
      skipped.push({ reason: 'phone-unavailable', ...describe(entry.el) });
      continue;
    }
    if (!contextIsCurrent() || !isWritable(entry, item)) return stop();
    const group = groupOf(entry);
    if (group && !startedGroups.has(group)) {
      if (![...plan].every(([other, otherItem]) => groupOf(other) !== group || isWritable(other, otherItem))) return stop();
      startedGroups.add(group);
    }
    const option = optionFor(entry, item);
    const before = entry.el.selectedIndex;
    if (option) entry.el.selectedIndex = option.index; else setter.call(entry.el, item.value);
    publish(entry.el);
    if (holds({ entry, item })) {
      const report = { role: entry.role, ...describe(entry.el) };
      written.push({ entry, item, before, report });
      filled.push(report);
    } else {
      skipped.push({ reason: 'rejected', ...describe(entry.el) });
      // The rest of a value spread over several controls makes no sense without this one.
      if (group || ADDRESS_ROLES.includes(entry.role)) return stop();
    }
    if (!written.every(holds)) return stop();
  }
  return { ok: true, filled, skipped };
}
