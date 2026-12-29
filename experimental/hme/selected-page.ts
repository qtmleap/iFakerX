import { controlIneligibleReason, createEmailSession, describe } from './email-analyzer.ts';
import { createRegistrationAdapter } from './registration-adapter.ts';
import { validSelectedAlias } from './selected-client.ts';
import { interfaceLanguage } from '../../extension/src/i18n.ts';
import { localized, showNotice } from '../../extension/src/page-notice.ts';
import type { FillResult, FormControl, ScanResult, SkippedField } from '../../extension/src/analyzer-types.ts';
import type { PortLike, Untrusted } from '../../extension/src/browser-types.ts';
import type { ConfirmDetails, RequestOptions } from '../../extension/src/page-types.ts';
import type { EmailFillResult, EmailSession, FillSource, HmePageOptions, PageBinding, PendingRequest, RegistrationCapture,
  SelectedEligibility, SelectedFill, SelectedPage, SelectedRequestType } from './types.ts';

interface Replies {
  eligibility: SelectedEligibility;
  'selected-fill': SelectedFill;
}
type Reply<Type extends SelectedRequestType> = Replies[Type] | { ok: false };
type Binding = Extract<SelectedEligibility, { ok: true }>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const exact = (value: unknown, keys: string[]) => value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
const BINDING: (keyof PageBinding)[] = ['documentEpoch', 'revision', 'policyRevision', 'catalogRevision'];
// Never include the address itself: the page can hook window.confirm and would read it before consent.
const DISCLOSURES = { en: 'iFakerX: Fill the empty fields of this form with dummy data and your selected anonymous email address?',
  ja: 'iFakerX：このフォームの空欄にダミーデータと選択済みの匿名メールアドレスを入力しますか？' };
// Kept here and not in _locales, which the standard flavor ships as well.
const UNFILLED = { en: 'iFakerX: Your selected anonymous email address could not be filled. Enter an email address yourself, or reload the page to try again.',
  ja: 'iFakerX：選択済みの匿名メールアドレスを入力できませんでした。メールアドレスを自分で入力するか、ページを再読み込みしてください。' };

function settledOrAborted(promise: Promise<unknown>, signal: AbortSignal | undefined): Promise<unknown> {
  if (!signal) return promise;
  return new Promise<void>(resolve => {
    const finish = () => { signal.removeEventListener('abort', finish); resolve(); };
    signal.addEventListener('abort', finish);
    promise.then(finish, finish);
  });
}

export function installHmePage({ document, browserApi, inspectRegistration }: HmePageOptions): SelectedPage {
  const window = document.defaultView!;
  const registration = createRegistrationAdapter({ document, inspectRegistration });
  let live = !!window && window.top === window && document.location.protocol === 'https:';
  let port: PortLike | undefined, pending: PendingRequest<SelectedRequestType, Reply<SelectedRequestType>> | undefined;
  let binding: Binding | undefined, emailSession: EmailSession | undefined, fillResult: EmailFillResult | undefined;
  let eligibility: Promise<void> | undefined;
  let sequence = 0, generation = 0, waiting = false, started = false, confirmDisclosed = false, deferred = false;
  const visible = () => live && document.visibilityState === 'visible';
  const closePort = () => {
    const previous = port;
    port = undefined; binding = undefined;
    pending?.finish({ ok: false }); pending = undefined;
    try { previous?.disconnect(); } catch {}
  };
  function request<Type extends SelectedRequestType>(type: Type): Promise<Reply<Type>> {
    if (!port || pending || !visible()) return Promise.resolve({ ok: false });
    return new Promise<Reply<Type>>(resolve => {
      const requestId = ++sequence;
      const timer = setTimeout(() => { pending?.finish({ ok: false }); closePort(); }, 10000);
      pending = { requestId, type, finish: value => { clearTimeout(timer); pending = undefined; resolve(value as Reply<Type>); } };
      try { port!.postMessage({ protocol: 1, type, requestId }); }
      catch { pending?.finish({ ok: false }); closePort(); }
    });
  }
  function receive(message: Untrusted) {
    const expected = pending;
    if (!expected) return;
    const base = ['protocol', 'type', 'requestId', 'ok'];
    let valid: unknown = message?.protocol === 1 && message.type === 'response' && message.requestId === expected.requestId && typeof message.ok === 'boolean';
    if (valid && !message!.ok) valid = exact(message, [...base, 'reason']) && typeof message!.reason === 'string' && /^[a-z-]{1,64}$/.test(message!.reason);
    else if (valid) {
      valid = exact(message, [...base, ...BINDING, ...(expected.type === 'selected-fill' ? ['alias'] : [])]) &&
        typeof message!.documentEpoch === 'string' && message!.documentEpoch.length > 0 && message!.documentEpoch.length <= 128 &&
        ['revision', 'policyRevision', 'catalogRevision'].every(key => UUID.test(message![key] as string));
      if (expected.type === 'selected-fill') valid = valid && validSelectedAlias(message!.alias) && binding && BINDING.every(key => message![key] === binding![key]);
    }
    if (!valid) { expected.finish({ ok: false }); closePort(); return; }
    expected.finish(message as unknown as Reply<SelectedRequestType>);
  }
  async function tryFill() {
    if (!visible() || !waiting || started || !binding || pending) return;
    started = true;
    const captured = generation;
    let session: EmailSession | undefined, result: EmailFillResult | { ok: false; rollback?: undefined } = { ok: false };
    try {
      session = createEmailSession({ document, inspectRegistration: registration.inspect, withOwnEvent: registration.withOwnEvent });
      emailSession = session;
      const scan = session.scan();
      if (scan.ok) {
        const response = await request('selected-fill');
        if (!visible() || generation !== captured || session !== emailSession) return;
        if (response.ok) result = fillResult = Object.freeze(session.fill(response.alias, scan));
      }
    } finally {
      session?.destroy();
      if (emailSession === session) emailSession = undefined;
      registration.clear();
    }
    // Consent was given, so a missing address is reported, unless the user has typed one meanwhile or the form is gone.
    if (result.ok || result.rollback !== 'partial' && !registration.capture()) return;
    const language = interfaceLanguage({ browser: browserApi, window });
    showNotice(document, localized(UNFILLED, language), language);
  }
  async function initialize() {
    if (!visible()) return;
    closePort();
    const captured = generation;
    try {
      const current = browserApi.runtime.connect({ name: 'ifakerx-hme-v1' });
      port = current;
      current.onMessage.addListener(message => { if (port === current) receive(message); });
      current.onDisconnect.addListener(() => { if (port === current) { port = undefined; binding = undefined; pending?.finish({ ok: false }); } });
      const response = await request('eligibility');
      if (visible() && captured === generation && port === current && response.ok) {
        binding = response;
        void tryFill();
      }
    } catch { closePort(); }
    if (captured === generation && !binding) registration.clear();
  }
  function connect() {
    deferred = false;
    const current = initialize().finally(() => { if (eligibility === current) eligibility = undefined; });
    eligibility = current;
  }
  // Eligibility costs native reads, so a page without any form waits until a form is ready or a fill needs the answer.
  function connectForForm() {
    deferred = document.forms?.length === 0;
    if (!deferred) connect();
  }
  function connectDeferred() {
    if (deferred && visible()) connect();
  }
  function ready() {
    if (deferred && visible()) connectForForm();
  }
  async function eligible(signal: AbortSignal | undefined) {
    connectDeferred();
    if (eligibility) await settledOrAborted(eligibility, signal);
    return visible() && !signal?.aborted && !!binding;
  }
  // Only automatic fills and disclosed confirmations carry consent. Manual or unknown sources never add the address.
  function startFill(source: FillSource | undefined, watch: () => boolean) {
    if (source !== 'automatic' && !(source === 'confirmed' && confirmDisclosed)) return;
    if (!live || started || !binding && !eligibility && !deferred || !watch()) return;
    waiting = true;
    connectDeferred();
    queueMicrotask(() => { void tryFill(); });
  }
  // For a form where the ordinary fill has nothing to write, such as an email-only first step.
  async function prepareEmailFill({ signal }: RequestOptions = {}) {
    if (started || !registration.capture() || !await eligible(signal)) return null;
    const captured = registration.capture();
    return captured && Object.freeze({ form: captured.form, controls: captured.emails, isCurrent: () => registration.unchanged(captured),
      fill: (source: FillSource) => startFill(source, () => registration.unchanged(captured) && registration.arm(captured)) });
  }
  // The popup never fills an address, so its scan names the email controls it leaves alone.
  function reportEmails(scan: ScanResult): ScanResult {
    try {
      const { ok, form } = inspectRegistration(document) as { ok: boolean; form: HTMLFormElement };
      if (!ok) return scan;
      const listed = scan.skipped.filter(item => item.role === 'email').map(item => item.target + item.label);
      const detected = registration.capture()?.emails ?? [];
      const emails = ([...form.elements] as FormControl[]).filter(control => control.localName === 'input' && (control.type === 'email' || detected.includes(control) ||
        /(?:^|\s)email$/i.test((control.getAttribute('autocomplete') || '').trim())))
        .map((control): SkippedField => ({ role: 'email', reason: controlIneligibleReason(control) || (control.value === '' ? 'email' : 'nonempty'), ...describe(control) }));
      return { ...scan, skipped: [...scan.skipped, ...emails.filter(item => item.reason !== 'hidden' && !listed.includes(item.target + item.label))] };
    } catch { return scan; }
  }
  async function prepareConfirm({ language, defaultMessage, signal }: ConfirmDetails = {} as ConfirmDetails) {
    confirmDisclosed = false;
    if (!registration.capture()) return defaultMessage;
    if (!await eligible(signal) || !registration.capture()) return defaultMessage;
    confirmDisclosed = true;
    return localized(DISCLOSURES, language);
  }
  function visibility() {
    generation++; waiting = false; started = false; confirmDisclosed = false;
    emailSession?.destroy(); emailSession = undefined;
    registration.clear(); closePort();
    deferred = false;
    if (visible()) connectForForm();
  }
  function destroy() {
    if (!live) return;
    live = false; generation++;
    emailSession?.destroy(); emailSession = undefined;
    registration.clear(); closePort();
    window.removeEventListener('pagehide', destroy);
    document.removeEventListener('visibilitychange', visibility);
    document.removeEventListener('DOMContentLoaded', ready);
  }
  if (live) {
    window.addEventListener('pagehide', destroy);
    document.addEventListener('visibilitychange', visibility);
    document.addEventListener('DOMContentLoaded', ready);
    if (visible()) connectForForm();
  }
  return Object.freeze({
    captureRegistration: registration.capture,
    prepareConfirm,
    prepareEmailFill,
    reportEmails,
    notifyStandardFill: (captured: RegistrationCapture | null, result: FillResult, { source }: { source?: FillSource } = {}) => startFill(source, () => registration.commit(captured, result)),
    destroy,
    get fillResult() { return fillResult; }
  });
}
