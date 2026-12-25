import { autocompleteContext, isConcealed } from '../../extension/analyzer-roles.js';
import { matchesHtmlPattern } from '../../extension/analyzer-values.js';

const VALIDATION_MESSAGES = '[role="alert"], [role="status"], [aria-live]';
const failure = (reason) => ({ ok: false, reason });

// Validation messages nested in a label come and go while the page reacts to input, so they are not part of its meaning.
// A label holding nothing else keeps its full text: it must stay ambiguous instead of silently disappearing.
function labelText(element) {
  if (!element) return '';
  const copy = element.cloneNode(true);
  for (const message of copy.querySelectorAll(VALIDATION_MESSAGES)) message.remove();
  return copy.textContent.trim() ? copy.textContent : element.textContent;
}

function labels(control) {
  const document = control.ownerDocument;
  return [...control.labels || []].map(labelText).concat(
    control.getAttribute('aria-label') || '',
    (control.getAttribute('aria-labelledby') || '').split(/\s+/).map((id) => labelText(document.getElementById(id)))
  ).map((text) => text.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim()).filter(Boolean);
}

function emailRole(control) {
  const texts = labels(control);
  const emailLabel = (text) => /^(?:(?:confirm|repeat|re-enter) )?(?:e-?mail(?: address)?|メールアドレス|電子メール)(?:[ :*(（]|確認|再入力|$)/.test(text);
  const tokens = (control.getAttribute('autocomplete') || '').toLowerCase().split(/\s+/);
  if (control.type !== 'email' && !tokens.includes('email') && !(control.type === 'text' && texts.some(emailLabel))) return null;
  if (texts.some((text) => !emailLabel(text))) return 'ambiguous';
  const confirmations = texts.map((text) => /confirm|repeat|re-enter|確認|再入力/.test(text));
  if (confirmations.includes(true) && confirmations.includes(false)) return 'ambiguous';
  const confirmationName = /(?:^|[_\W])(?:confirm(?:ation)?|repeat|reenter)(?:[_\W]|$)/.test(`${control.name} ${control.id}`.toLowerCase());
  return confirmations.includes(true) || confirmationName ? 'confirmation' : 'primary';
}

// The address of a recipient or payer is never the one being registered.
function ownAddress(control) {
  const { scoped, foreign } = autocompleteContext(control);
  return !scoped && !foreign;
}

function writable(control, form) {
  if (!control.isConnected || control.form !== form || !['text', 'email'].includes(control.type) ||
      control.disabled || control.readOnly || control.closest('[hidden], [inert], fieldset[disabled]')) return false;
  const window = control.ownerDocument.defaultView;
  for (let ancestor = control; ancestor; ancestor = ancestor.parentElement) {
    const style = window.getComputedStyle(ancestor);
    if (style.display === 'none' || ['hidden', 'collapse'].includes(style.visibility) || style.contentVisibility === 'hidden') return false;
  }
  return !isConcealed(control) && [...control.getClientRects()].some((rect) => rect.width > 0 && rect.height > 0);
}

export function formControls(form) {
  return [...form.elements].filter((control) => ['input', 'select', 'textarea'].includes(control.localName));
}

export function sameControls(previous, current) {
  return current.length === previous.length && current.every((control, index) => control === previous[index]);
}

function inspect(document, inspectRegistration, requireEmpty = true) {
  try {
    const registration = inspectRegistration?.(document);
    const form = registration?.form;
    if (registration?.ok !== true || form?.localName !== 'form' || form.ownerDocument !== document || !form.isConnected ||
        typeof registration.formEvidenceKey !== 'string' || !document.defaultView || document.defaultView.top !== document.defaultView) return failure('registration-ineligible');
    const candidates = [...form.elements].filter((control) => control.localName === 'input')
      .map((control) => ({ control, role: emailRole(control) }))
      // A concealed trap is left alone and does not block the real field. A concealed confirmation still does: it may only appear later.
      .filter((entry) => entry.role && ownAddress(entry.control) && (entry.role === 'confirmation' || !isConcealed(entry.control)));
    const primary = candidates.filter((entry) => entry.role === 'primary');
    const confirmation = candidates.filter((entry) => entry.role === 'confirmation');
    if (primary.length !== 1 || candidates.length > 2 || confirmation.length !== candidates.length - 1 ||
        candidates.some(({ control }) => !writable(control, form) || requireEmpty && control.value !== '')) return failure('email-ineligible');
    const targets = [...primary, ...confirmation].map((entry) => entry.control);
    const emailSignature = JSON.stringify(targets.map((control) =>
      [control.localName, control.type, control.id, control.name, control.getAttribute('autocomplete'), labels(control)]));
    return { ok: true, form, primary: targets[0], ...(targets.length > 1 ? { confirmation: targets[1] } : {}),
      href: document.location.href, formEvidenceKey: registration.formEvidenceKey, formControls: formControls(form), emailSignature };
  } catch {
    return failure('inspection-failed');
  }
}

export function inspectEmailForm(document, { inspectRegistration } = {}) {
  return inspect(document, inspectRegistration);
}

function fits(control, alias) {
  if (control.maxLength >= 0 && alias.length > control.maxLength || control.minLength > alias.length || control.validity.customError) return false;
  if (!matchesHtmlPattern(control.getAttribute('pattern'), alias)) return false;
  const probe = control.cloneNode();
  probe.value = alias;
  return probe.value === alias && probe.checkValidity();
}

// Page validation reacting to our own events may enable the submit button or redraw errors, which only moves formEvidenceKey.
function sameContext(previous, current, { allowActionUpdate = false } = {}) {
  return current.ok === true && current.href === previous.href && current.form === previous.form &&
    current.primary === previous.primary && current.confirmation === previous.confirmation &&
    current.emailSignature === previous.emailSignature && sameControls(previous.formControls, current.formControls) &&
    (allowActionUpdate || current.formEvidenceKey === previous.formEvidenceKey);
}

export function createEmailSession({ document, inspectRegistration, withOwnEvent = (event, dispatch) => dispatch() }) {
  let current;
  const dispose = state => {
    if (state) { document.removeEventListener('input', state.input, true); document.removeEventListener('change', state.input, true); }
  };
  const scan = () => {
    dispose(current);
    current = undefined;
    const analysis = inspect(document, inspectRegistration);
    if (!analysis.ok) return Object.freeze(analysis);
    const token = Object.freeze({ ok: true });
    const state = { token, analysis, controls: [analysis.primary, analysis.confirmation].filter(Boolean), changed: false };
    state.input = event => { if (event !== state.ownEvent && state.controls.includes(event.target)) state.changed = true; };
    document.addEventListener('input', state.input, true);
    document.addEventListener('change', state.input, true);
    current = state;
    return token;
  };
  const fill = (alias, token) => {
    const state = current;
    current = undefined;
    if (!state) return failure('no-scan');
    const written = [];
    const window = document.defaultView;
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
    const publish = (control, type) => {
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
    const failed = reason => ({ ...failure(reason), ...(written.length ? { rollback: rollback() } : {}) });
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
