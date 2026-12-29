import { PROFILE } from '../../release/location-profile.ts';
import { createNativeSettings } from '../../extension/src/native-settings.ts';
import { createHmeAuthority } from './authority.ts';
import { createHmeSelectedClient, validSelectedAlias } from './selected-client.ts';
import type { ConnectListener } from '../../extension/src/browser-types.ts';
import type { HmeBackgroundOptions, HmeDocumentContext, HmeReading, HmeSelectedClient, HmeSelectionReply, PageBinding } from './types.ts';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const exact = (value: unknown, keys: string[]) => value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
const close = (port: { disconnect(): void }) => { try { port.disconnect(); } catch {} };

export function installHmeBackground({ browserApi = globalThis.browser!, installStandard, profile = PROFILE,
  nativeClient = createHmeSelectedClient({ browserApi }), nativeSettings = createNativeSettings({ browserApi, profile }) }: HmeBackgroundOptions<HmeSelectedClient> = {}) {
  const standard: ConnectListener[] = [];
  const runtime = new Proxy(browserApi.runtime, { get: (target: any, key) => key === 'onConnect' ? { addListener: (listener: ConnectListener) => { standard.push(listener); } }
    : typeof target[key] === 'function' ? target[key].bind(target) : target[key] });
  const facade = new Proxy(browserApi, { get: (target: any, key) => key === 'runtime' ? runtime : target[key] });
  const result = installStandard?.(facade);
  const authority = createHmeAuthority({ browserApi, profile, readPreferences: () => nativeClient.readPreferences(), readPolicy: () => nativeSettings.read() });
  // Revisions are random and never reused. A store that shows the same one at two readings was therefore not changed between them,
  // and only the readings around a decision are needed. All of the anonymous email comes from one native transaction, the policy from another.
  async function authorized(context: HmeDocumentContext, reading?: HmeReading) {
    const value = await authority.authorize(context, { active: true, reading });
    if (!value.ok) throw new Error(value.reason);
    if (!UUID.test(value.nativeRevision as string)) throw new Error('settings-unavailable');
    return { profileId: value.profileId, documentEpoch: value.documentEpoch, revision: value.preferences.revision,
      policyRevision: value.nativeRevision as string, siteRulesRevision: value.siteRules.revision };
  }
  type Authorized = Awaited<ReturnType<typeof authorized>>;
  const same = (first: Authorized, second: Authorized) => (Object.keys(first) as (keyof Authorized)[]).every(key => first[key] === second[key]);
  const readingOf = ({ context, selection }: HmeSelectionReply): HmeReading => ({ context, preferences: selection.preferences, siteRules: selection.siteRules });
  // The page binds to these revisions only; the site rules never leave the background.
  const pageBinding = ({ auth, catalogRevision }: Eligible): PageBinding => ({ documentEpoch: auth.documentEpoch, revision: auth.revision,
    policyRevision: auth.policyRevision, catalogRevision });
  interface Eligible { auth: Authorized; catalogRevision: string; alias: string }

  // Four native messages: the policy is read on both sides of the selection, which itself repeats the preferences and site rules.
  async function checkEligibility(context: HmeDocumentContext): Promise<Eligible> {
    const before = await authorized(context);
    const selected = await nativeClient.readSelected();
    const auth = await authorized(context, readingOf(selected));
    if (!same(before, auth)) throw new Error('settings-changed');
    const { revision: catalogRevision, alias } = selected.selection;
    if (!validSelectedAlias(alias)) throw new Error('selected-address-unavailable');
    return { auth, catalogRevision, alias: alias! };
  }

  // Three native messages. The last one discloses, and the native store refuses it unless all three of its revisions still hold.
  async function disclose(context: HmeDocumentContext, { auth, catalogRevision, alias }: Eligible, disclosing: () => void): Promise<string> {
    if (!same(auth, await authorized(context))) throw new Error('settings-changed');
    disclosing();
    const { context: { profileId }, selection } = await nativeClient.readSelected({ catalogRevision,
      preferencesRevision: auth.revision, siteRulesRevision: auth.siteRulesRevision });
    if (profileId !== auth.profileId || selection.revision !== catalogRevision || selection.preferences.revision !== auth.revision ||
        selection.preferences.enabled !== true || selection.siteRules.revision !== auth.siteRulesRevision ||
        selection.siteRules.excludedOrigins.includes(context.origin) || selection.alias !== alias) throw new Error('settings-changed');
    return alias;
  }
  browserApi.runtime.onConnect.addListener(port => {
    if (port?.name !== 'ifakerx-hme-v1') {
      if (port?.name === 'ifakerx-page-v4') for (const listener of standard) listener(port);
      else close(port);
      return;
    }
    const context = authority.bindDocument(port);
    if (!context) { close(port); return; }
    let eligible: Eligible | undefined, busy = false, used = false;
    port.onMessage.addListener(async message => {
      if (busy || !exact(message, ['protocol', 'type', 'requestId']) || message!.protocol !== 1 ||
          !['eligibility', 'selected-fill'].includes(message!.type as string) || !Number.isSafeInteger(message!.requestId) || (message!.requestId as number) < 1) {
        authority.invalidateDocument(context); close(port); return;
      }
      busy = true;
      let response: object;
      try {
        if (message!.type === 'eligibility') {
          const checked = await checkEligibility(context);
          if (!context.live) throw new Error('invalid-document');
          eligible = checked;
          response = { ok: true, ...pageBinding(checked) };
        } else {
          if (!eligible || used) throw new Error('invalid-request');
          const alias = await disclose(context, eligible, () => { used = true; });
          if (!context.live) throw new Error('invalid-document');
          response = { ok: true, ...pageBinding(eligible), alias };
        }
      } catch { response = { ok: false, reason: 'selected-address-unavailable' }; }
      if (context.live) { try { port.postMessage({ protocol: 1, type: 'response', requestId: message!.requestId, ...response }); } catch {} }
      busy = false;
    });
  });
  browserApi.tabs?.onUpdated?.addListener(authority.tabChanged);
  browserApi.tabs?.onRemoved?.addListener(authority.tabRemoved);
  return result;
}
