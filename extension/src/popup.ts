import { applyTranslations, createTranslator, interfaceLanguage, loadCatalogs, pickLanguage } from './i18n.ts';
import type { FieldRole, ScannedField, ScanResult, SkippedField } from './analyzer-types.ts';
import type { BrowserLike } from './browser-types.ts';
import type { BackgroundMessageBody, Denied, PageActionArguments, PageActionName, PageActionResponses, Policy } from './types.ts';

const PROTOCOL = 4;
const PASSWORD_MASK = '••••••••';
const PASSWORD_ROLES = ['newPassword', 'confirmPassword'] as const satisfies readonly FieldRole[];

export interface PopupOptions {
  document: Document;
  browser?: BrowserLike;
}

/** An element of the popup. Those that are no controls lack the last three, which are only used on controls. */
type PopupElement = HTMLElement & Pick<HTMLInputElement, 'checked' | 'disabled' | 'value'>;
type PopupStatus = 'ready' | 'excluded' | 'unavailable';
type PopupScan = ScanResult | (Denied & { fields?: undefined; skipped?: undefined });
type PlannedField = ScannedField & { value: string };
type FieldLike = Partial<Pick<ScannedField | SkippedField, 'target' | 'label' | 'reason'>> & { role?: FieldRole | 'email' };

interface Preview {
  birthday: string;
  addressWarning: boolean;
  fields: PlannedField[];
}

export const LABELS = Object.freeze({
  'btn-fill': 'popup_fill',
  'btn-regenerate': 'popup_regenerate',
  'btn-toggle-password': 'popup_show',
  'btn-open-settings': 'popup_open_settings',
  'label-name': 'popup_dt_name',
  'label-kana': 'popup_dt_kana',
  'label-username': 'popup_dt_username',
  'label-birthday': 'popup_dt_birthday',
  'label-postal': 'popup_dt_postal',
  'label-address': 'popup_dt_address',
  'label-password': 'popup_dt_password',
  'label-email': 'popup_dt_email',
  'label-tel': 'popup_dt_tel',
  'label-name-style': 'popup_name_style_label',
  'option-any': 'name_any',
  'option-male': 'name_male',
  'option-female': 'name_female',
  'option-neutral': 'name_neutral',
  'label-fill-password': 'popup_fill_password',
  'label-fill-tel': 'popup_fill_tel',
});
// Both mean that no page script is reachable, so they share the advice to allow the site and reload.
const REASON_ALIASES: Readonly<Partial<Record<string, string>>> = { 'needs-permission': 'site-not-allowed', 'no-live-document': 'site-not-allowed' };

const list = <Item>(value: Item[] | null | undefined): Item[] => Array.isArray(value) ? value : [];
const keyOf = (prefix: string, code: unknown) => prefix + String(code ?? '').replaceAll('-', '_');

function showVersion({ document, browser }: PopupOptions) {
  try {
    const version = browser!.runtime.getManifest()?.version;
    if (typeof version === 'string' && /^\d+(?:\.\d+){0,3}$/.test(version)) {
      document.getElementById('version')!.textContent = `v${version}`;
    }
  } catch {}
}

export async function initPopup({ document, browser: api }: PopupOptions): Promise<void> {
  showVersion({ document, browser: api });
  if (!api) return;
  const browser = api;
  const byId = (identifier: string) => document.getElementById(identifier) as PopupElement;
  const language = interfaceLanguage({ browser, window: document.defaultView });
  const t = createTranslator({ language, catalogs: await loadCatalogs({ getURL: (name: string) => browser.runtime.getURL(name) }) });
  // The translator echoes unknown keys. An empty string lets callers fall back instead of showing a key.
  const say = (key: string, substitutions?: readonly unknown[]) => {
    const text = t(key, substitutions);
    return text === key ? '' : text;
  };
  // A count of one has its own message, because the translator has no plural rules.
  const sayCount = (key: string, count: number, substitutions?: readonly unknown[]) => say(count === 1 ? `${key}_one` : key, substitutions);
  const setLabel = (identifier: string, key: string) => {
    const text = say(key);
    if (text) byId(identifier).textContent = text;
  };
  const reasonText = (reason: unknown, fallback: string) => say(keyOf('reason_', REASON_ALIASES[reason as string] ?? reason)) || say(fallback);

  let tabId: number | null = null;
  let epoch: string | null = null;
  let readOnly = true;
  let status: PopupStatus | null = null;
  let policy: Policy | null = null;
  // What the last adopted scan plans to write. It stays after a fill to show what was filled.
  let preview: Preview | null = null;
  let passwordShown = false;
  let scan: PopupScan | null = null;
  // True only while the page still holds the previewed candidate together with a matching scan. Only then may Fill write.
  let fresh = false;
  let busy = false;

  const choices = () => ({ fillPassword: byId('fill-password').checked, fillTel: byId('fill-tel').checked });

  function isSelected(field: FieldLike | undefined) {
    const { fillPassword, fillTel } = choices();
    if ((PASSWORD_ROLES as readonly unknown[]).includes(field?.role)) return fillPassword;
    return field?.role === 'tel' ? fillTel : true;
  }

  // The page plans with its whole policy, and the choices here can only leave fields out.
  const isPlanned = (field: ScannedField): field is PlannedField => typeof field?.value === 'string' && isSelected(field);
  const fillableFields = () => scan?.ok === true ? list(scan.fields).filter(isPlanned) : [];

  function updateControls() {
    const ready = status === 'ready';
    byId('btn-fill').disabled = busy || !ready || (scan !== null && fillableFields().length === 0);
    // Stays available on an unreachable page, where it reconnects first.
    byId('btn-regenerate').disabled = busy || tabId === null || status === 'excluded';
    const locked = readOnly || busy || !ready;
    byId('name-style').disabled = locked;
    // The page also requires its own policy to allow these, so an override can only turn them off.
    byId('fill-password').disabled = locked || policy?.fillPassword !== true;
    byId('fill-tel').disabled = locked || policy?.fillTel !== true;
  }

  function setStatus(next: PopupStatus) {
    status = next;
    const badge = byId('site-status');
    badge.textContent = say(`popup_status_${next}`);
    badge.dataset.status = next;
    badge.hidden = !badge.textContent;
  }

  function showResult(message: string, failed = false) {
    const result = byId('result');
    result.textContent = message;
    result.dataset.error = String(failed);
    result.hidden = !message;
  }

  function fieldName(item: FieldLike | undefined): string {
    return (item?.role && say(`role_${item.role}`)) || item?.label || item?.target || say('popup_none');
  }

  const skipReason = (item: FieldLike | undefined) => say(keyOf('skip_', item?.reason)) || say('skip_unsupported');

  function renderPreview() {
    byId('preview').hidden = preview === null;
    const fields = list(preview?.fields).filter(field => !fresh || isSelected(field));
    const valuesOf = (...roles: FieldRole[]) => roles.flatMap(role => fields.filter(field => field.role === role).map(field => field.value));
    const birthday = valuesOf('birthday');
    const [password] = valuesOf(...PASSWORD_ROLES);
    const values = {
      name: valuesOf('fullName', 'family', 'given').join(' '),
      kana: valuesOf('fullKana', 'familyKana', 'givenKana').join(' '),
      username: valuesOf('username')[0],
      // Separate year, month and day controls are filled completely or not at all.
      birthday: birthday.length > 1 ? preview!.birthday : birthday[0],
      postal: valuesOf('postal').join('-'),
      address: preview?.addressWarning ? say('popup_address_warning') : valuesOf('prefecture', 'city', 'town').join(''),
      password: password && !passwordShown ? PASSWORD_MASK : password,
      // The popup never writes an address, so this row always says so.
      email: undefined,
      // Several planned phone fields are always the boxes of one split number.
      tel: valuesOf('tel').join('-'),
    };
    for (const [name, value] of Object.entries(values)) byId(`preview-${name}`).textContent = value || say('popup_not_filled');
    byId('btn-toggle-password').hidden = !password;
    setLabel('btn-toggle-password', passwordShown ? 'popup_hide' : 'popup_show');
  }

  function scanLine(field: ScannedField) {
    return field.reason && isSelected(field) ? say('popup_skipped_item', [fieldName(field), skipReason(field)]) :
      `${fieldName(field)}: ${say('popup_not_filled')}`;
  }

  function renderScan() {
    byId('scan-summary').hidden = scan === null;
    const lines: string[] = [];
    let text = '';
    if (scan?.ok === true) {
      const fields = fillableFields();
      text = sayCount('popup_scan_summary', fields.length, [fields.length, fields.map(fieldName).join(', ') || say('popup_none')]);
      for (const field of list(scan.fields)) if (!isPlanned(field)) lines.push(scanLine(field));
    } else if (scan) text = reasonText(scan.reason, 'popup_scan_failed');
    for (const item of list(scan?.skipped)) lines.push(say('popup_skipped_item', [fieldName(item), skipReason(item)]));
    byId('scan-text').textContent = text;
    byId('scan-skipped').replaceChildren(...lines.map(line => {
      const row = document.createElement('li');
      row.textContent = line;
      return row;
    }));
  }

  function renderPolicySummary() {
    const state = (allowed: boolean) => say(allowed === true ? 'popup_policy_on' : 'popup_policy_off');
    byId('policy-summary').hidden = !readOnly || policy === null;
    byId('policy-summary').textContent = policy === null ? '' : say('popup_policy_summary',
      [say(`name_${policy.nameStyle}`) || say('popup_none'), state(policy.fillPassword), state(policy.fillTel)]);
  }

  function adoptPolicy(next: Policy | undefined) {
    if (!next || typeof next !== 'object') return;
    const mirror = readOnly || policy === null;
    policy = next;
    if (mirror) byId('name-style').value = next.nameStyle;
    for (const [identifier, allowed] of [['fill-password', next.fillPassword === true], ['fill-tel', next.fillTel === true]] as const) {
      byId(identifier).checked = allowed && (mirror || byId(identifier).checked);
    }
    renderPolicySummary();
  }

  async function askBackground(message: BackgroundMessageBody): Promise<Readonly<Record<string, unknown>>> {
    try { return await browser.runtime.sendMessage({ protocol: PROTOCOL, ...message }) ?? { ok: false }; }
    catch { return { ok: false }; }
  }

  async function askPage<Action extends PageActionName>(action: Action, args: PageActionArguments) {
    let response: Readonly<Record<string, unknown>> | null | undefined;
    try { response = await browser.tabs.sendMessage(tabId!, { protocol: PROTOCOL, type: 'page-action', action, args, documentEpoch: epoch }); }
    catch {}
    // The page removes its listener when it stops, so silence means that this document is gone.
    response ??= { ok: false, reason: 'stale-document' };
    if (['stale-document', 'site-excluded'].includes(response.reason as string)) epoch = null;
    if (response.reason === 'site-excluded') setStatus('excluded');
    if (response.reason === 'stale-document') {
      setStatus('unavailable');
      passwordShown = false;
      renderPreview();
    }
    return response as unknown as PageActionResponses[Action];
  }

  function deny(reason?: unknown) {
    epoch = null;
    setStatus(reason === 'site-excluded' ? 'excluded' : 'unavailable');
    showResult(reasonText(reason, 'popup_scan_unavailable'), true);
    return false;
  }

  async function connect() {
    const target = await askBackground({ type: 'popup-target', tabId: tabId! });
    if (target.ok !== true || typeof target.documentEpoch !== 'string') return deny(target.reason);
    epoch = target.documentEpoch;
    const current = await askPage('state', {});
    if (current.ok !== true) return deny(current.reason);
    adoptPolicy(current.policy);
    setStatus('ready');
    return true;
  }

  // The page drops its scan whenever it generates, so the order is always generate, then scan.
  async function preparePreview({ keepPreview = false } = {}) {
    fresh = false;
    scan = null;
    renderScan();
    if (epoch === null && !await connect()) return false;
    const generated = await askPage('generate', { nameStyle: byId('name-style').value as Policy['nameStyle'] });
    if (generated.ok !== true || !generated.candidate) {
      showResult(reasonText((generated as Partial<Denied>).reason, 'popup_scan_unavailable'), true);
      return false;
    }
    adoptPolicy(generated.policy);
    scan = await askPage('scan', {});
    // A repeat Fill with nothing to fill keeps showing what was filled, so the unused candidate is never fresh.
    const adopt = !keepPreview || fillableFields().length > 0;
    fresh = adopt && scan.ok === true;
    if (adopt) {
      preview = scan.ok === true ? { birthday: generated.candidate.birthday, addressWarning: generated.addressWarning === true,
        fields: list(scan.fields).filter((field): field is PlannedField => typeof field?.value === 'string') } : null;
      passwordShown = false;
      renderPreview();
    }
    renderScan();
    return fresh;
  }

  async function regenerate() {
    showResult('');
    await preparePreview();
  }

  function showFillResult(result: PageActionResponses['fill']) {
    const filled = list('filled' in result ? result.filled : undefined).length;
    if (result.ok !== true) {
      if (result.reason === 'stale' && filled > 0) showResult(sayCount('popup_partial', filled, [filled]), true);
      else showResult(reasonText(result.reason, 'popup_fill_error'), true);
      return;
    }
    const summary = sayCount('popup_filled', filled, [filled]);
    const skipped = list(result.skipped);
    const details = skipped.map(item => `${fieldName(item)}: ${skipReason(item)}`).join(', ');
    showResult(skipped.length ? sayCount('popup_skipped_summary', skipped.length, [summary, skipped.length, details]) : summary);
  }

  async function fill() {
    showResult('');
    if (!fresh) {
      // A new candidate is only shown here. Writing it takes another click, so nothing unseen is ever filled.
      // What was filled last stays visible when the page has nothing left to fill.
      if (await preparePreview({ keepPreview: true }) && fillableFields().length > 0) showResult(say('popup_confirm_fill_prompt'));
      return;
    }
    if (fillableFields().length === 0) return;
    preview = { ...preview!, fields: preview!.fields.filter(isSelected) };
    const result = await askPage('fill', choices());
    // The page forgets the candidate and the scan on every fill, so the next one starts over.
    fresh = false;
    scan = null;
    renderScan();
    showFillResult(result);
  }

  async function run(task: () => Promise<void>) {
    if (busy) return;
    busy = true;
    updateControls();
    try { await task(); }
    finally { busy = false; updateControls(); }
  }

  async function openSettings() {
    try { await browser.runtime.openOptionsPage(); }
    catch { showResult(say('popup_settings_open_failed'), true); }
  }

  function applyChoice() {
    renderPreview();
    renderScan();
    updateControls();
  }

  document.documentElement.lang = pickLanguage(language);
  applyTranslations(document, t);
  for (const [identifier, key] of Object.entries(LABELS)) setLabel(identifier, key);
  byId('btn-fill').addEventListener('click', () => { void run(fill); });
  byId('btn-regenerate').addEventListener('click', () => { void run(regenerate); });
  byId('btn-open-settings').addEventListener('click', () => { void openSettings(); });
  byId('btn-toggle-password').addEventListener('click', () => { passwordShown = !passwordShown; renderPreview(); });
  byId('name-style').addEventListener('change', () => { void run(regenerate); });
  byId('fill-password').addEventListener('change', applyChoice);
  byId('fill-tel').addEventListener('change', applyChoice);

  await run(async () => {
    try {
      const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
      // The URL is absent on pages without permission, so only the ID is used.
      if (Number.isInteger(tab?.id)) tabId = tab.id!;
    } catch {}
    const uiState = await askBackground({ type: 'ui-state' });
    readOnly = uiState.readOnly !== false;
    byId('policy-overrides').hidden = readOnly;
    if (readOnly) setLabel('btn-open-settings', 'options_open_app');
    if (tabId === null) deny();
    else await preparePreview();
  });
}

if (globalThis.document) void initPopup({ document: globalThis.document, browser: globalThis.browser });
