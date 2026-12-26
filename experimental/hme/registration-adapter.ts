import { formControls, inspectEmailForm, sameControls } from './email-analyzer.ts';
import type { FillResult, FormControl } from '../../extension/src/analyzer-types.ts';
import type { OwnEventDispatcher, RegistrationAdapter, RegistrationCapture, RegistrationInspection, RegistrationInspector } from './types.ts';

// Their value is a caption, not user data. inspectRegistration still judges what a changed caption means for the form.
const CAPTION_TYPES = new Set(['submit', 'button', 'reset', 'image']);
const hasCaption = (control: FormControl) => control.localName === 'input' && CAPTION_TYPES.has(control.type);

export function createRegistrationAdapter({ document, inspectRegistration }: { document: Document; inspectRegistration: RegistrationInspector }): RegistrationAdapter {
  let witness: (RegistrationCapture & { values: string[]; changed: boolean }) | undefined, ownEvent: Event | undefined;
  const valueOf = (control: FormControl, emails: FormControl[]) => JSON.stringify([emails.includes(control) || hasCaption(control) ? null : control.value, control.checked,
    control.options ? [...control.options].map(option => option.selected) : null]);
  const input = (event: Event) => { if (witness && event !== ownEvent && (event.target as FormControl | null)?.form === witness.form) witness.changed = true; };
  const clear = () => {
    witness = undefined;
    document.removeEventListener('input', input, true);
    document.removeEventListener('change', input, true);
  };
  const capture = (): RegistrationCapture | null => {
    try {
      const inspection = inspectRegistration(document);
      const email = inspectEmailForm(document, { inspectRegistration: () => inspection });
      if (!email.ok) return null;
      return { form: email.form, formEvidenceKey: email.formEvidenceKey, emails: [email.primary, email.confirmation].filter(Boolean) as FormControl[],
        controls: email.formControls, href: email.href };
    } catch { return null; }
  };
  const unchanged = (captured: RegistrationCapture) => {
    const current = capture();
    return !!current && current.form === captured.form && current.formEvidenceKey === captured.formEvidenceKey && current.href === captured.href &&
      sameControls(captured.emails, current.emails) && sameControls(captured.controls, current.controls);
  };
  // Starts watching the captured form. Used alone when the email is the only thing to fill.
  const arm = (captured: RegistrationCapture | null) => {
    clear();
    try {
      if (!captured || captured.href !== document.location.href || !captured.form.isConnected ||
          !sameControls(captured.controls, formControls(captured.form))) return false;
      witness = { ...captured, values: captured.controls.map(control => valueOf(control, captured.emails)), changed: false };
      document.addEventListener('input', input, true);
      document.addEventListener('change', input, true);
      if (inspect(document).ok === true) return true;
    } catch {}
    clear();
    return false;
  };
  const commit = (captured: RegistrationCapture | null, result: FillResult) => {
    if (result?.ok === true && Array.isArray(result.filled) && result.filled.length > 0) return arm(captured);
    clear();
    return false;
  };
  // The live inspection is returned as is: the email session decides whether a moved formEvidenceKey is acceptable.
  const inspect = (current: Document): RegistrationInspection => {
    if (!witness || witness.changed || current !== document) return { ok: false };
    try {
      if (witness.href === document.location.href && witness.form.isConnected && sameControls(witness.controls, formControls(witness.form)) &&
          witness.controls.every((control, index) => valueOf(control, witness!.emails) === witness!.values[index])) {
        const inspection = inspectRegistration(document);
        if (inspection?.ok === true && inspection.form === witness.form) return inspection;
      }
    } catch {}
    witness.changed = true;
    return { ok: false };
  };
  return Object.freeze({ capture, unchanged, arm, commit, inspect, clear, withOwnEvent: ((event, dispatch) => { ownEvent = event; try { return dispatch(); } finally { ownEvent = undefined; } }) as OwnEventDispatcher });
}
