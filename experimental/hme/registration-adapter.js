import { inspectEmailForm } from './email-analyzer.js';

export function createRegistrationAdapter({ document, inspectRegistration }) {
  let witness;
  let observer, ownEvent;
  const structure = () => document.documentElement.outerHTML;
  const controls = () => [...document.querySelectorAll('input,select,textarea')];
  const valueOf = (control, emails) => JSON.stringify([emails.includes(control) ? null : control.value, control.checked,
    control.options ? [...control.options].map(option => option.selected) : null]);
  const invalidated = () => {
    if (witness && observer.takeRecords().length) witness.changed = true;
    return !witness || witness.changed;
  };
  const input = event => { if (witness && event !== ownEvent) witness.changed = true; };
  const clear = () => {
    observer?.disconnect(); observer = undefined; witness = undefined;
    document.removeEventListener('input', input, true);
    document.removeEventListener('change', input, true);
  };
  const capture = () => {
    try {
      const inspection = inspectRegistration(document);
      if (!inspection?.ok || inspection.form?.ownerDocument !== document || !inspection.form.isConnected || typeof inspection.formEvidenceKey !== 'string') return null;
      const email = inspectEmailForm(document, { inspectRegistration: () => inspection });
      if (!email.ok) return null;
      return { inspection, emails: [email.primary, email.confirmation].filter(Boolean), structure: structure(), controls: controls(), href: document.location.href };
    } catch { return null; }
  };
  const commit = (captured, result) => {
    clear();
    try {
      if (!captured || result?.ok !== true || !Array.isArray(result.filled) || result.filled.length === 0 ||
          captured.href !== document.location.href || captured.structure !== structure()) return false;
      const current = controls();
      if (current.length !== captured.controls.length || current.some((control, index) => control !== captured.controls[index])) return false;
      witness = { ...captured, values: current.map(control => valueOf(control, captured.emails)), changed: false };
      observer = new document.defaultView.MutationObserver(() => { if (witness) witness.changed = true; });
      observer.observe(document.documentElement, { attributes: true, childList: true, characterData: true, subtree: true });
      document.addEventListener('input', input, true);
      document.addEventListener('change', input, true);
      return inspect(document).ok === true;
    } catch { clear(); return false; }
  };
  const inspect = current => {
    try {
      if (invalidated() || current !== document || witness.href !== document.location.href || witness.structure !== structure() || !witness.inspection.form.isConnected) return { ok: false };
      const currentControls = controls();
      if (currentControls.length !== witness.controls.length || currentControls.some((control, index) => control !== witness.controls[index] || valueOf(control, witness.emails) !== witness.values[index])) { witness.changed = true; return { ok: false }; }
      const inspection = inspectRegistration(document);
      if (inspection?.ok === true && inspection.form === witness.inspection.form && inspection.formEvidenceKey === witness.inspection.formEvidenceKey) return inspection;
      witness.changed = true;
    } catch {}
    return { ok: false };
  };
  return Object.freeze({ capture, commit, inspect, clear, withOwnEvent: (event, dispatch) => { ownEvent = event; try { return dispatch(); } finally { ownEvent = undefined; } } });
}
