import { normalizeSiteOrigin, PROFILE } from '../../release/location-profile.ts';
import { resolvePolicy } from '../../extension/src/site-settings.ts';
import type { PortLike, TabChangeLike } from '../../extension/src/browser-types.ts';
import type { HmeAuthority, HmeAuthorityOptions, HmeAuthorization, HmeAuthorizeOptions, HmeDocumentContext, HmeFailure } from './types.ts';

export function createHmeAuthority({ browserApi, readPreferences, readPolicy, profile = PROFILE }: HmeAuthorityOptions): HmeAuthority {
  const documents = new Map<number, HmeDocumentContext>();
  const urlOf = (value: string) => { const url = new URL(value); url.hash = ''; return url.href; };
  // Closing the port settles the page's pending request at once instead of leaving it to time out.
  function invalidateDocument(context: HmeDocumentContext | null | undefined) {
    if (!context?.live) return;
    context.live = false;
    if (documents.get(context.tabId) === context) documents.delete(context.tabId);
    try { context.port.disconnect(); } catch {}
  }
  function bindDocument(port: PortLike): HmeDocumentContext | null {
    const sender = port?.sender;
    if (port?.name !== 'ifakerx-hme-v1' || sender?.id !== browserApi.runtime.id || sender.frameId !== 0 || !Number.isInteger(sender.tab?.id) ||
        sender.documentId !== undefined && (typeof sender.documentId !== 'string' || !sender.documentId || sender.documentId.length > 128)) return null;
    try {
      const origin = normalizeSiteOrigin(sender.url, profile);
      const previous = documents.get(sender.tab!.id!);
      invalidateDocument(previous);
      const context: HmeDocumentContext = { port, tabId: sender.tab!.id!, origin, url: urlOf(sender.url!), href: new URL(sender.url!).href, documentId: sender.documentId ?? null, documentEpoch: crypto.randomUUID(), live: true, profileId: null };
      documents.set(context.tabId, context);
      port.onDisconnect?.addListener(() => invalidateDocument(context));
      return context;
    } catch { return null; }
  }
  async function authorize(context: HmeDocumentContext, { active = false, revision, profileId, reading }: HmeAuthorizeOptions = {}): Promise<HmeAuthorization | HmeFailure> {
    const denied = (reason: string): HmeFailure => ({ ok: false, reason });
    const current = () => {
      const sender = context?.port?.sender;
      return context?.live && documents.get(context.tabId) === context && sender?.id === browserApi.runtime.id && sender.frameId === 0 &&
        sender.tab?.id === context.tabId && urlOf(sender.url!) === context.url && (sender.documentId ?? null) === context.documentId;
    };
    try {
      if (!current()) return denied('invalid-document');
      const tab = await browserApi.tabs.get(context.tabId);
      if (!current() || tab?.id !== context.tabId || urlOf(tab.url!) !== context.url || tab.incognito !== false || (active && tab.active !== true)) return denied('invalid-document');
      const preferences = reading ?? await readPreferences();
      if (!current() || !preferences?.context?.profileId || preferences.preferences?.enabled !== true || (revision && revision !== preferences.preferences.revision)) return denied('hme-disabled');
      const { siteRules } = preferences;
      if (!Array.isArray(siteRules?.excludedOrigins) || typeof siteRules.revision !== 'string') return denied('site-rules-unavailable');
      if (siteRules.excludedOrigins.includes(context.origin)) return denied('hme-site-excluded');
      if (profileId && profileId !== preferences.context.profileId || context.profileId && context.profileId !== preferences.context.profileId) return denied('profile-mismatch');
      context.profileId = preferences.context.profileId;
      const stored = await readPolicy();
      if (!current() || stored?.state !== 'ok') return denied('settings-unavailable');
      const policy = resolvePolicy(stored.settings!, context.origin, profile);
      if (!policy.enabled || policy.excluded) return denied('site-excluded');
      if (await browserApi.permissions.contains({ origins: [new URL(context.origin).protocol + '//' + new URL(context.origin).hostname + '/*'] }) !== true || !current()) return denied('needs-permission');
      const latest = await browserApi.tabs.get(context.tabId);
      if (!current() || latest?.incognito !== false || urlOf(latest.url!) !== context.url || (active && latest.active !== true)) return denied('invalid-document');
      return { ok: true, profileId: context.profileId, preferences: preferences.preferences, siteRules, policy, nativeRevision: stored.nativeRevision, documentEpoch: context.documentEpoch, tab: latest };
    } catch { return denied('authorization-unavailable'); }
  }
  function tabChanged(tabId: number, change: TabChangeLike) {
    const context = documents.get(tabId);
    if (!context) return;
    if (typeof change?.url === 'string') {
      // A fragment change keeps the same document, even when a loading status accompanies it.
      // Loading the very URL already shown is a reload, so the last full URL is tracked beside the fragment-free one.
      try {
        const href = new URL(change.url).href;
        if (urlOf(href) === context.url && (href !== context.href || change.status !== 'loading')) { context.href = href; return; }
      } catch {}
      invalidateDocument(context);
    } else if (change?.status === 'loading') invalidateDocument(context);
  }
  return { bindDocument, authorize, invalidateDocument, tabChanged, tabRemoved: (tabId: number) => invalidateDocument(documents.get(tabId)) };
}
