import { isAllowedLocation } from './analyzer.ts';
import { normalizeOrigin, validateSettings } from './site-settings.ts';
import { createTranslator, applyTranslations, interfaceLanguage, loadCatalogs } from './i18n.ts';
import type { BrowserLike, Untrusted } from './browser-types.ts';
import type { TrustCheck } from './page-types.ts';
import type { Catalogs, NameStyle, SettingsCommandBody, SettingsCommandType, SettingsState, SiteOverride, SiteSettings, Trigger } from './types.ts';

const PROTOCOL = 4;
const LIMIT = 100;
const OVERRIDE_KEYS = ['trigger', 'mode', 'autoApproved', 'fillPassword', 'fillTel', 'nameStyle'] as const satisfies readonly (keyof SiteOverride)[];
const ERRORS: Readonly<Partial<Record<string, string>>> & { 'stale-settings': string } = {
  'stale-settings': 'err_stale_settings',
  'invalid-ui-sender': 'err_invalid_ui_sender',
  'invalid-change': 'err_invalid_change',
  'settings-unavailable': 'err_settings_unavailable',
  'read-only': 'err_read_only',
};
const NAMES: Readonly<Record<NameStyle, string>> = { any: 'name_any', male: 'name_male', female: 'name_female', neutral: 'name_neutral' };
const TRIGGERS: Readonly<Partial<Record<Trigger, string>>> = { focus: 'trigger_focus', load: 'trigger_load' };
class Rejection extends Error {}

export interface OptionsPageOptions {
  document: Document;
  browser: BrowserLike;
  isTrusted?: TrustCheck;
  language?: string;
  catalogs?: Catalogs;
}

/** An element of the page. Those that are no controls lack the last three, which are only used on controls. */
type PageElement = HTMLElement & Pick<HTMLInputElement, 'checked' | 'disabled' | 'value'>;
type UsableState = SettingsState & { settings: SiteSettings };
type SavedCheck<Type extends SettingsCommandType> = (settings: SiteSettings, command: Extract<SettingsCommandBody, { type: Type }>) => boolean;

const SAME_RECORD = (left: SiteOverride, right: SiteOverride) => left.origin === right.origin && OVERRIDE_KEYS.every(key => left[key] === right[key]) &&
  JSON.stringify(left.passwordPolicy ?? null) === JSON.stringify(right.passwordPolicy ?? null);
const VERIFIERS: { readonly [Type in SettingsCommandType]: SavedCheck<Type> } = {
  'exclude-add': (settings, command) => settings.excludedOrigins.includes(command.origin),
  'exclude-remove': (settings, command) => !settings.excludedOrigins.includes(command.origin),
  'override-set': (settings, command) => settings.siteOverrides.some(item => SAME_RECORD(item, command.record)),
  'override-remove': (settings, command) => !settings.siteOverrides.some(item => item.origin === command.origin),
  reset: settings => settings.excludedOrigins.length === 0 && settings.siteOverrides.length === 0,
};

function inProfileScope(origin: string) {
  try { return isAllowedLocation(new URL(origin)); } catch { return false; }
}

function hasUsableSettings(response: SettingsState | null | undefined): response is UsableState {
  const settings = response?.settings;
  return ['ok', 'absent'].includes(response?.state as string) && settings?.version === 3 && typeof settings.scopeConfirmed === 'boolean' &&
    Array.isArray(settings.excludedOrigins) && Array.isArray(settings.siteOverrides);
}

function savedKey(command: SettingsCommandBody, response: NonNullable<Untrusted>) {
  const stop = response.stop as Untrusted;
  const reloadNeeded = Number.isInteger(stop?.reloadNeeded) ? stop!.reloadNeeded as number : null;
  const acknowledged = Number.isInteger(stop?.acknowledged) ? stop!.acknowledged as number : 0;
  if (command.type === 'exclude-remove') return 'saved_exclude_remove';
  if (command.type === 'exclude-add' && reloadNeeded === null) return 'saved_stop_unknown';
  if (reloadNeeded! > 0) return 'saved_stop_failed';
  if (command.type === 'exclude-add' && acknowledged > 0) return 'saved_stop_ack';
  if (command.type === 'reset') return 'saved_reset';
  return 'saved_plain';
}

export async function initializeOptions({ document, browser, isTrusted = event => event?.isTrusted === true, language, catalogs }: OptionsPageOptions) {
  const resolved = catalogs ?? (typeof browser?.runtime?.getURL === 'function' ? await loadCatalogs({ getURL: (name: string) => browser.runtime.getURL(name) }) : {});
  const chosen = language ?? interfaceLanguage({ browser, window: document.defaultView });
  const t = createTranslator({ language: chosen, catalogs: resolved });
  document.documentElement.lang = chosen.toLowerCase().startsWith('ja') ? 'ja' : 'en';
  applyTranslations(document, t);
  const byId = (identifier: string) => document.getElementById(identifier) as PageElement;
  const siteForm = document.getElementById('site-form') as HTMLFormElement;
  const excludeForm = document.getElementById('exclude-form') as HTMLFormElement;
  let snapshot: SettingsState | null = null;
  let editingOrigin: string | null = null;
  let busy = false;
  let readOnly = false;

  function status(message: string, failed = false) {
    byId('status').textContent = message;
    byId('status').dataset.error = String(failed);
  }

  function updateControls() {
    for (const element of document.querySelectorAll<HTMLElement>('[data-edit]')) element.hidden = readOnly;
    byId('readonly-section').hidden = !readOnly;
    const usable = !readOnly && !busy && hasUsableSettings(snapshot);
    const editable = usable;
    byId('site-fields').disabled = !editable;
    const selectableTrigger = Object.hasOwn(TRIGGERS, byId('trigger').value);
    byId('save-site').disabled = !editable || !selectableTrigger;
    byId('exclude-fields').disabled = !editable;
    byId('add-exclusion').disabled = !editable;
    byId('reset-settings').disabled = readOnly || busy || !snapshot;
    byId('origin').disabled = !!editingOrigin;
    if (!selectableTrigger) byId('mode').value = 'confirm';
    byId('mode').disabled = !editable || !selectableTrigger;
    const automatic = selectableTrigger && byId('mode').value === 'auto';
    byId('auto-consent').hidden = !automatic;
    if (!automatic) byId('auto-approved').checked = false;
    for (const button of document.querySelectorAll<HTMLButtonElement>('#site-list button, #exclude-list button')) button.disabled = !editable;
  }

  function resetEditor() {
    editingOrigin = null;
    siteForm.reset();
    byId('editor-heading').textContent = t('options_editor_new');
    byId('cancel-edit').hidden = true;
    updateControls();
  }

  function edit(record: SiteOverride) {
    editingOrigin = record.origin;
    byId('origin').value = record.origin;
    for (const [key, identifier] of Object.entries({ autoApproved: 'auto-approved', fillPassword: 'fill-password', fillTel: 'fill-tel' })) {
      byId(identifier).checked = record[key as 'autoApproved' | 'fillPassword' | 'fillTel'];
    }
    byId('trigger').value = Object.hasOwn(TRIGGERS, record.trigger) ? record.trigger : '';
    byId('mode').value = record.mode;
    byId('name-style').value = record.nameStyle;
    byId('editor-heading').textContent = t('options_editor_edit');
    byId('cancel-edit').hidden = false;
    updateControls();
  }

  function actionButton(label: string, ariaLabel: string, onClick: () => void) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = label;
    button.setAttribute('aria-label', ariaLabel);
    button.addEventListener('click', event => {
      if (!readOnly && isTrusted(event) && !busy && hasUsableSettings(snapshot)) onClick();
    });
    return button;
  }

  function renderScope() {
    byId('legacy-note').hidden = readOnly || snapshot?.legacyPresent !== true;
  }

  function renderExclusions() {
    const list = byId('exclude-list');
    list.replaceChildren();
    const settings = hasUsableSettings(snapshot) ? snapshot.settings : null;
    const origins = settings?.excludedOrigins || [];
    byId('exclude-count').textContent = settings ? origins.length + ' / ' + LIMIT : '';
    byId('empty-exclusions').hidden = !settings || origins.length !== 0;
    byId('exclusions-unavailable').hidden = !snapshot || !!settings;
    for (const origin of origins) {
      const row = document.createElement('li');
      const label = document.createElement('strong');
      label.textContent = origin;
      const badge = document.createElement('span');
      badge.className = 'scope-badge';
      badge.dataset.scope = '';
      badge.textContent = t('badge_excluded');
      row.append(label, badge);
      if (!readOnly) {
        const actions = document.createElement('div');
        actions.className = 'site-actions';
        actions.append(actionButton(t('btn_delete'), t('aria_delete_exclusion', [origin]), () =>
          void commit({ type: 'exclude-remove', origin })));
        row.append(actions);
      }
      list.append(row);
    }
  }

  function renderOverrides() {
    const list = byId('site-list');
    list.replaceChildren();
    const settings = hasUsableSettings(snapshot) ? snapshot.settings : null;
    const records = settings?.siteOverrides || [];
    byId('site-count').textContent = settings ? records.length + ' / ' + LIMIT : '';
    byId('empty-sites').hidden = !settings || records.length !== 0;
    for (const record of records) {
      const row = document.createElement('li');
      const origin = document.createElement('strong');
      origin.textContent = record.origin;
      const scope = document.createElement('span');
      scope.dataset.scope = '';
      scope.className = 'scope-badge';
      scope.textContent = t(settings!.excludedOrigins.includes(record.origin) ? 'badge_override_excluded' :
        !inProfileScope(record.origin) ? 'badge_out_of_scope' : 'badge_applies');
      const summary = document.createElement('p');
      summary.className = 'site-summary';
      summary.textContent = t('summary_site', [t(TRIGGERS[record.trigger] || 'trigger_required'), t(record.mode === 'auto' ? 'summary_mode_auto' : 'summary_mode_confirm'),
        t(NAMES[record.nameStyle]), t(record.fillPassword ? 'state_on' : 'state_off'), t(record.fillTel ? 'state_on' : 'state_off')]);
      row.append(origin, scope, summary);
      if (!readOnly) {
        const actions = document.createElement('div');
        actions.className = 'site-actions';
        const editButton = actionButton(t('btn_edit'), t('aria_edit_site', [record.origin]), () => edit(record));
        editButton.dataset.action = 'edit';
        const removeButton = actionButton(t('btn_delete'), t('aria_delete_site', [record.origin]), () => void commit({ type: 'override-remove', origin: record.origin }));
        removeButton.dataset.action = 'remove';
        actions.append(editButton, removeButton);
        row.append(actions);
      }
      list.append(row);
    }
  }

  function render() {
    renderScope();
    renderExclusions();
    renderOverrides();
    updateControls();
  }

  async function fetchState(): Promise<SettingsState> {
    const response = await browser.runtime.sendMessage({ protocol: PROTOCOL, type: 'ui-state' }) as unknown as (SettingsState & { ok: boolean }) | null | undefined;
    const known = ['ok', 'absent', 'invalid', 'unreadable'];
    if (!response?.ok || typeof response.revision !== 'string' || !response.revision || !known.includes(response.state) ||
        (['ok', 'absent'].includes(response.state) && !hasUsableSettings(response))) {
      throw new Rejection(t('err_background'));
    }
    if (hasUsableSettings(response)) validateSettings(response.settings);
    else if (response.settings !== null) throw new Rejection(t('err_background_response'));
    return response;
  }

  function settingsSignature(response: SettingsState) {
    return JSON.stringify([response.state, hasUsableSettings(response) ? validateSettings(response.settings) : null]);
  }

  async function reload() {
    const response = await fetchState();
    snapshot = response;
    readOnly = response.readOnly === true;
    render();
    if (!readOnly && response.state === 'invalid') status(t('status_invalid_recover'), true);
    if (!readOnly && response.state === 'unreadable') status(t('status_unreadable_recover'), true);
    return response;
  }

  async function commit(body: SettingsCommandBody, onSaved: () => void = () => {}) {
    if (readOnly || busy || !snapshot) return;
    const baseline = settingsSignature(snapshot);
    busy = true;
    updateControls();
    try {
      const fresh = await fetchState();
      if (settingsSignature(fresh) !== baseline) {
        snapshot = fresh;
        render();
        throw new Rejection(t(ERRORS['stale-settings']));
      }
      const command = { ...body, expectedRevision: fresh.revision };
      const response = await browser.runtime.sendMessage({ protocol: PROTOCOL, type: 'ui-change', command });
      if (response?.ok !== true || response.saved !== true) throw new Rejection(t(ERRORS[response?.reason as string] ?? 'err_cannot_save'));
      const verified = await reload();
      if (!hasUsableSettings(verified) || verified.revision === command.expectedRevision || !(VERIFIERS[command.type] as SavedCheck<SettingsCommandType>)(verified.settings, command)) {
        throw new Rejection(t('err_verify_save'));
      }
      onSaved();
      status(t(savedKey(command, response)));
    } catch (error) {
      try { await reload(); } catch {}
      status(t('err_prefix', [error instanceof Rejection ? error.message : t('err_cannot_save')]), true);
    } finally {
      busy = false;
      render();
    }
  }

  siteForm.addEventListener('submit', event => {
    event.preventDefault();
    if (readOnly || !isTrusted(event) || busy || !hasUsableSettings(snapshot)) return;
    try {
      let origin: string;
      try { origin = normalizeOrigin(byId('origin').value); } catch { throw new Rejection(t('err_invalid_origin')); }
      if (editingOrigin && origin !== editingOrigin) throw new Rejection(t('err_url_change'));
      const trigger = byId('trigger').value as Trigger;
      if (!Object.hasOwn(TRIGGERS, trigger)) throw new Rejection(t('trigger_required'));
      const mode = byId('mode').value as SiteOverride['mode'];
      const record: SiteOverride = { origin, trigger, mode, autoApproved: mode === 'auto' && byId('auto-approved').checked,
        fillPassword: byId('fill-password').checked, fillTel: byId('fill-tel').checked, nameStyle: byId('name-style').value as NameStyle };
      const kept = snapshot.settings.siteOverrides.find(item => item.origin === origin)?.passwordPolicy;
      if (kept) record.passwordPolicy = kept;
      if (mode === 'auto' && !record.autoApproved) throw new Rejection(t('err_auto_required'));
      try { validateSettings({ version: 3, scopeConfirmed: true, excludedOrigins: [], siteOverrides: [record] }); }
      catch { throw new Rejection(t('err_invalid_input')); }
      const existing = snapshot.settings.siteOverrides;
      if (!editingOrigin && existing.some(item => item.origin === origin)) throw new Rejection(t('err_duplicate_override'));
      if (!editingOrigin && existing.length >= LIMIT) throw new Rejection(t('err_limit_override'));
      void commit({ type: 'override-set', record }, resetEditor);
    } catch (error) { status(error instanceof Rejection ? error.message : t('err_invalid_input'), true); }
  });

  excludeForm.addEventListener('submit', event => {
    event.preventDefault();
    if (readOnly || !isTrusted(event) || busy || !hasUsableSettings(snapshot)) return;
    try {
      let origin: string;
      try { origin = normalizeOrigin(byId('exclude-origin').value); } catch { throw new Rejection(t('err_invalid_origin')); }
      const existing = snapshot.settings.excludedOrigins;
      if (existing.includes(origin)) throw new Rejection(t('err_duplicate_exclusion'));
      if (existing.length >= LIMIT) throw new Rejection(t('err_limit_exclusion'));
      void commit({ type: 'exclude-add', origin }, () => excludeForm.reset());
    } catch (error) { status(error instanceof Rejection ? error.message : t('err_invalid_input'), true); }
  });

  byId('trigger').addEventListener('change', updateControls);
  byId('mode').addEventListener('change', updateControls);
  byId('cancel-edit').addEventListener('click', resetEditor);
  byId('reset-settings').addEventListener('click', event => {
    if (!readOnly && isTrusted(event) && !busy && snapshot) void commit({ type: 'reset' }, resetEditor);
  });
  try { await reload(); } catch (error) { status(error instanceof Rejection ? error.message : t('err_background'), true); updateControls(); }
  return { reload };
}

if (globalThis.document && globalThis.browser) {
  void initializeOptions({ document: globalThis.document, browser: globalThis.browser });
}
