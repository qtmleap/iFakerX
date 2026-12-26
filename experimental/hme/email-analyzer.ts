import { ALTERNATIVE_TEXT, autocompleteContext, CODE_TEXT, isConcealed, isEmailLabel, isEmailText, settledLabels, unmarked,
  USERNAME_TEXT } from '../../extension/src/analyzer-roles.ts';
import { matchesHtmlPattern } from '../../extension/src/analyzer-patterns.ts';
import type { FormControl } from '../../extension/src/analyzer-types.ts';
import type { EmailFillResult, EmailForm, EmailInspection, EmailScan, EmailSession, HmeFailure, OwnEventDispatcher, RegistrationInspector } from './types.ts';

// The page script loads the analyzer through this module only, see build.ts.
export { controlIneligibleReason, describe } from '../../extension/src/analyzer-roles.ts';

/** What one scan keeps until the fill that answers it. */
interface ScanWatch {
  token: EmailScan;
  analysis: EmailForm;
  controls: FormControl[];
  changed: boolean;
  input(event: Event): void;
  ownEvent?: Event;
}

const failure = (reason: string): HmeFailure => ({ ok: false, reason });

const EMAIL_HEADING = /^(?:(?:confirm|repeat|re-?enter) )?(?:e-?mail(?: address)?|メールアドレス|電子メール)(?=$|[ :*※(\[【・]|の?確認|再入力)/;

// The markup already says this is an address, so notes may follow the heading.
const isDeclaredEmailLabel = (text: string) => isEmailLabel(text) || EMAIL_HEADING.test(unmarked(text)) &&
  !CODE_TEXT.test(text) && !(USERNAME_TEXT.test(text) && ALTERNATIVE_TEXT.test(text));

function emailRole(control: FormControl) {
  const texts = settledLabels(control);
  const tokens = (control.getAttribute('autocomplete') || '').toLowerCase().split(/\s+/);
  const declared = control.type === 'email' || tokens.includes('email');
  if (!declared && !isEmailText(control)) return null;
  if (texts.some((text) => !(declared ? isDeclaredEmailLabel : isEmailLabel)(text))) return 'ambiguous';
  const confirmations = texts.map((text) => /confirm|repeat|again|re-?enter|確認|再入力/.test(text));
  if (confirmations.includes(true) && confirmations.includes(false)) return 'ambiguous';
  const confirmationName = /(?:^|[_\W])(?:confirm(?:ation)?|repeat|reenter)(?:[_\W]|$)/.test(`${control.name} ${control.id}`.toLowerCase());
  return confirmations.includes(true) || confirmationName ? 'confirmation' : 'primary';
}

// The address of a recipient or payer is never the one being registered.
function ownAddress(control: FormControl) {
  const { scoped, foreign } = autocompleteContext(control);
  return !scoped && !foreign;
}

function writable(control: FormControl, form: HTMLFormElement) {
  if (!control.isConnected || control.form !== form || !['text', 'email'].includes(control.type) ||
      control.disabled || control.readOnly || control.closest('[hidden], [inert], fieldset[disabled]')) return false;
  const window = control.ownerDocument.defaultView!;
  for (let ancestor: HTMLElement | null = control; ancestor; ancestor = ancestor.parentElement) {
    const style = window.getComputedStyle(ancestor);
    if (style.display === 'none' || ['hidden', 'collapse'].includes(style.visibility) || style.contentVisibility === 'hidden') return false;
  }
  return !isConcealed(control) && [...control.getClientRects()].some((rect) => rect.width > 0 && rect.height > 0);
}

export function formControls(form: HTMLFormElement): FormControl[] {
  return ([...form.elements] as FormControl[]).filter((control) => ['input', 'select', 'textarea'].includes(control.localName));
}

export function sameControls(previous: readonly Element[], current: readonly Element[]) {
  return current.length === previous.length && current.every((control, index) => control === previous[index]);
}

function inspect(document: Document, inspectRegistration: RegistrationInspector | undefined, requireEmpty = true): EmailInspection {
  try {
    const registration = inspectRegistration?.(document);
    const form = (registration as { form?: HTMLFormElement } | undefined)?.form;
    if (registration?.ok !== true || form?.localName !== 'form' || form.ownerDocument !== document || !form.isConnected ||
        typeof registration.formEvidenceKey !== 'string' || !document.defaultView || document.defaultView.top !== document.defaultView) return failure('registration-ineligible');
    const candidates = ([...form.elements] as FormControl[]).filter((control) => control.localName === 'input')
      .map((control) => ({ control, role: emailRole(control) }))
      // A concealed trap is left alone and does not block the real field. A concealed confirmation still does: it may only appear later.
      .filter((entry) => entry.role && ownAddress(entry.control) && (entry.role === 'confirmation' || !isConcealed(entry.control)));
    const primary = candidates.filter((entry) => entry.role === 'primary');
    const confirmation = candidates.filter((entry) => entry.role === 'confirmation');
    if (primary.length !== 1 || candidates.length > 2 || confirmation.length !== candidates.length - 1 ||
        candidates.some(({ control }) => !writable(control, form) || requireEmpty && control.value !== '')) return failure('email-ineligible');
    const targets = [...primary, ...confirmation].map((entry) => entry.control);
    const emailSignature = JSON.stringify(targets.map((control) =>
      [control.localName, control.type, control.id, control.name, control.getAttribute('autocomplete'), settledLabels(control)]));
    return { ok: true, form, primary: targets[0], ...(targets.length > 1 ? { confirmation: targets[1] } : {}),
      href: document.location.href, formEvidenceKey: registration.formEvidenceKey, formControls: formControls(form), emailSignature };
  } catch {
    return failure('inspection-failed');
  }
}

export function inspectEmailForm(document: Document, { inspectRegistration }: { inspectRegistration?: RegistrationInspector } = {}) {
  return inspect(document, inspectRegistration);
}

function fits(control: FormControl, alias: string) {
  if (control.maxLength >= 0 && alias.length > control.maxLength || control.minLength > alias.length || control.validity.customError) return false;
  if (!matchesHtmlPattern(control.getAttribute('pattern'), alias)) return false;
  const probe = control.cloneNode() as FormControl;
  probe.value = alias;
  return probe.value === alias && probe.checkValidity();
}

// Page validation reacting to our own events may enable the submit button or redraw errors, which only moves formEvidenceKey.
function sameContext(previous: EmailForm, current: EmailInspection, { allowActionUpdate = false }: { allowActionUpdate?: boolean } = {}) {
  return current.ok === true && current.href === previous.href && current.form === previous.form &&
    current.primary === previous.primary && current.confirmation === previous.confirmation &&
    current.emailSignature === previous.emailSignature && sameControls(previous.formControls, current.formControls) &&
    (allowActionUpdate || current.formEvidenceKey === previous.formEvidenceKey);
}

export function createEmailSession({ document, inspectRegistration, withOwnEvent = (event, dispatch) => dispatch() }:
  { document: Document; inspectRegistration?: RegistrationInspector; withOwnEvent?: OwnEventDispatcher }): EmailSession {
  let current: ScanWatch | undefined;
  const dispose = (state: ScanWatch | undefined) => {
    if (state) { document.removeEventListener('input', state.input, true); document.removeEventListener('change', state.input, true); }
  };
  const scan = (): EmailScan => {
    dispose(current);
    current = undefined;
    const analysis = inspect(document, inspectRegistration);
    if (!analysis.ok) return Object.freeze(analysis);
    const token = Object.freeze({ ok: true as const });
    const state = { token, analysis, controls: [analysis.primary, analysis.confirmation].filter(Boolean) as FormControl[], changed: false } as ScanWatch;
    state.input = event => { if (event !== state.ownEvent && state.controls.includes(event.target as FormControl)) state.changed = true; };
    document.addEventListener('input', state.input, true);
    document.addEventListener('change', state.input, true);
    current = state;
    return token;
  };
  const fill = (alias: string, token: EmailScan): EmailFillResult => {
    const state = current;
    current = undefined;
    if (!state) return failure('no-scan');
    const written: FormControl[] = [];
    const window = document.defaultView!;
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')!.set!;
    const publish = (control: FormControl, type: string) => {
      const event = new window.Event(type, { bubbles: true });
      state.ownEvent = event;
      try { withOwnEvent(event, () => control.dispatchEvent(event)); } finally { state.ownEvent = undefined; }
    };
    const rollback = () => {
      let complete = true;
      for (const control of written) {
        if (control.value === alias) {
          setter.call(control, '');
          for (const type of ['input', 'change']) publish(control, type);
          if (control.value !== '' || !control.isConnected) complete = false;
        } else if (control.value !== '') complete = false;
      }
      return complete && written.every(control => control.value === '' && control.isConnected) ? 'compensated' : 'partial';
    };
    const failed = (reason: string) => ({ ...failure(reason), ...(written.length ? { rollback: rollback() } as const : {}) });
    try {
      if (token !== state.token || state.changed || !sameContext(state.analysis, inspect(document, inspectRegistration))) return failure('stale');
      if (typeof alias !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(alias)) return failure('invalid-alias');
      const syntax = document.createElement('input');
      syntax.type = 'email';
      syntax.value = alias;
      const { controls } = state;
      if (!syntax.checkValidity() || controls.some((control) => !fits(control, alias))) return failure('incompatible');
      for (const control of controls) {
        setter.call(control, alias);
        written.push(control);
      }
      const holds = () => !state.changed && sameContext(state.analysis, inspect(document, inspectRegistration, false), { allowActionUpdate: true }) &&
        controls.every((control) => control.value === alias && fits(control, alias) && control.checkValidity());
      if (!holds()) return failed('changed');
      for (const control of controls) for (const type of ['input', 'change']) {
        publish(control, type);
        if (!holds()) return failed('changed');
      }
      return { ok: true };
    } catch {
      return failed('fill-failed');
    } finally {
      dispose(state);
    }
  };
  return Object.freeze({ scan, fill, destroy: () => { dispose(current); current = undefined; } });
}
