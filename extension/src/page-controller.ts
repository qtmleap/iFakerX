import { createPageSession } from './page-session.ts';
import { createGestureIntentRecorder } from './gesture-intent.ts';
import { watchRoute } from './page-route.ts';
import type { AnalyzerSession, FillOptions, FillResult, FillValues, ScanResult } from './analyzer-types.ts';
import type { MessageSenderLike, Untrusted } from './browser-types.ts';
import type { InlineController, InstalledPage, InstallPageOptions, PageFeatures, PageSession, RequestOptions } from './page-types.ts';
import type { Authorization, AuthorizationResult, Candidate, Denied, GenerateResponse, PageActionArguments, PageOperation, PageStateResponse } from './types.ts';

const PROTOCOL = 4;
const ACTION_KEYS = ['protocol', 'type', 'action', 'args', 'documentEpoch'];
const ARGUMENT_KEYS = ['nameStyle', 'fillPassword', 'fillTel'];
const DENIAL_REASONS = ['site-excluded', 'settings-unavailable', 'stale-document', 'native-timeout', 'native-unavailable',
  'native-invalid-settings', 'native-settings-absent', 'policy-changed', 'inactive-document'];

const hasExactKeys = (message: Untrusted, keys: readonly string[]) => !!message && typeof message === 'object' && !Array.isArray(message) &&
  Object.keys(message).length === keys.length && keys.every(key => Object.hasOwn(message, key));
// Differs also when the page has left its address and returned, which without the Navigation API only the background sees.
const workKey = ({ revision, routeGeneration }: Authorization) => `${revision}|${routeGeneration}`;
const denial = (reason: string): Denied => ({ ok: false, reason: DENIAL_REASONS.includes(reason) ? reason : 'site-not-allowed' });

export async function installPage({ document, browserApi, isAllowedLocation, createSession = createPageSession, loadFeatures,
  isTrusted }: InstallPageOptions): Promise<InstalledPage> {
  const window = document.defaultView!;
  if (typeof isAllowedLocation !== 'function' || typeof loadFeatures !== 'function' || !window || window.top !== window ||
    !isAllowedLocation(new URL(document.location.href))) return;
  let live = true;
  let features: PageFeatures | null = null;
  let manualAnalyzer: AnalyzerSession | null = null;
  let controller: InlineController | null = null;
  let session: PageSession | null = null;
  let epoch: string | null = null;
  let manualCandidate: Candidate | null = null;
  let manualPhone: string | null = null;
  let candidateKey: string | null = null;
  let candidateHref: string | null = null;
  let candidateEvidenceKey: string | null = null;
  let scanKey: string | null = null;
  let scanHref: string | null = null;
  let routeHref = document.location.href;
  let unwatchRoute: (() => void) | null = null;
  let busy = false;
  let workRevision = 0;
  let startupRevision = 0;
  let resolveStartup!: (page?: InstalledPage) => void;
  const startup = new Promise<InstalledPage>(resolve => { resolveStartup = resolve; });
  const gestureRecorder = createGestureIntentRecorder({ document, isTrusted });
  const listeners = new Set<() => void>();
  const manualRequests = new Set<AbortController>();
  const startupRequests = new Set<AbortController>();

  function cancelStartup() {
    for (const cancellation of startupRequests) cancellation.abort();
    startupRequests.clear();
  }

  async function authorizeOwned(operation: PageOperation, requests: Set<AbortController>) {
    const cancellation = new window.AbortController();
    requests.add(cancellation);
    try { return await authorize(operation, { signal: cancellation.signal }); }
    finally { requests.delete(cancellation); }
  }

  function clearManual() {
    workRevision += 1;
    for (const cancellation of manualRequests) cancellation.abort();
    manualRequests.clear();
    manualCandidate = null;
    manualPhone = null;
    candidateKey = null;
    candidateEvidenceKey = null;
    scanKey = null;
  }

  // Whatever was prepared for the popup belongs to the address it was prepared at. The inline controller follows the route by itself.
  function routeChanged() {
    if (document.location.href === routeHref) return;
    routeHref = document.location.href;
    clearManual();
  }

  function stop() {
    if (!live) return;
    live = false;
    cancelStartup();
    clearManual();
    controller?.destroy();
    gestureRecorder.destroy();
    session?.close();
    unwatchRoute?.();
    window.removeEventListener('pagehide', stop);
    document.removeEventListener('visibilitychange', visibility);
    browserApi?.runtime?.onMessage?.removeListener(manualAction);
    for (const listener of listeners) listener();
    listeners.clear();
    resolveStartup();
  }

  function visibility() {
    if (document.visibilityState !== 'visible') { cancelStartup(); clearManual(); }
    else if (epoch === null && live) void initialize();
  }

  function current() {
    return live && document.visibilityState === 'visible' && window.top === window &&
      isAllowedLocation(new URL(document.location.href));
  }

  async function authorize(operation: PageOperation, { signal }: RequestOptions = {}): Promise<AuthorizationResult> {
    if (signal?.aborted || !current()) return denial('inactive-document');
    const captured = workRevision;
    const response = await session!.authorize(operation, { signal });
    if (signal?.aborted || (!signal && captured !== workRevision)) return denial('stale-document');
    if (!current()) return denial('inactive-document');
    if (response?.ok !== true) return denial(response?.reason);
    if (response.origin !== document.location.origin || typeof response.documentEpoch !== 'string' || response.documentEpoch === '' ||
      (epoch !== null && response.documentEpoch !== epoch)) {
      stop();
      return denial('stale-document');
    }
    return response;
  }

  // The preview and the fill share these, so what the popup shows is what gets written.
  function manualValues({ fillPassword, fillTel }: FillOptions): FillValues {
    const { password, tel, ...values } = manualCandidate!;
    return { ...values, ...(fillPassword && { password }), ...(fillTel && manualPhone && { tel: manualPhone }) };
  }

  function evidenceCurrent(expected: string | null) {
    if (expected === null) return true;
    const inspected = manualAnalyzer!.inspectDocument(document);
    return inspected.ok && inspected.formEvidenceKey === expected;
  }

  async function manualAction(message: Untrusted, sender: MessageSenderLike): Promise<PageStateResponse | GenerateResponse | ScanResult | FillResult | Denied> {
    if (message?.protocol !== PROTOCOL || message.type !== 'page-action' || sender?.id !== browserApi.runtime.id ||
      sender.url?.split(/[?#]/)[0] !== browserApi.runtime.getURL('popup.html') || !hasExactKeys(message, ACTION_KEYS)) {
      return { ok: false, reason: 'invalid-request' };
    }
    if (!live || epoch === null || message.documentEpoch !== epoch) return { ok: false, reason: 'stale-document' };
    if (busy || !['generate', 'scan', 'fill', 'state'].includes(message.action as string)) return { ok: false, reason: 'busy' };
    if (!message.args || typeof message.args !== 'object' || Array.isArray(message.args) ||
      Object.keys(message.args).some(key => !ARGUMENT_KEYS.includes(key))) return { ok: false, reason: 'invalid-request' };
    const args = message.args as PageActionArguments;
    busy = true;
    const captured = workRevision;
    try {
      const action = message.action as PageOperation | 'state';
      const approved = await authorizeOwned(action === 'state' ? 'scan' : action, manualRequests);
      if (!approved.ok) return approved;
      if (captured !== workRevision) return denial('stale-document');
      if (action === 'state') return { ok: true, policy: approved.policy };
      if (action === 'generate') {
        clearManual();
        const generation = workRevision;
        const nameStyle = args.nameStyle ?? approved.policy.nameStyle;
        if (!features!.NAME_STYLES.includes(nameStyle)) return { ok: false, reason: 'invalid-request' };
        const inspected = manualAnalyzer!.inspectDocument(document);
        const evidenceKey = inspected.ok && typeof inspected.formEvidenceKey === 'string' ? inspected.formEvidenceKey : null;
        let candidate: Candidate | undefined;
        let addressWarning = false;
        const cancellation = new window.AbortController();
        const { signal } = cancellation;
        manualRequests.add(cancellation);
        try {
          candidate = await features!.generateCandidate({ nameStyle, ...(inspected.ok ? inspected.generationOptions : {}),
            ...(approved.policy.passwordPolicy ? { passwordPolicy: { ...approved.policy.passwordPolicy } } : {}) },
          { loadName: style => session!.requestName(style, { signal }) });
          try { Object.assign(candidate, await session!.requestAddress({ signal })); }
          catch { addressWarning = true; }
        } catch (error) {
          if (generation === workRevision) throw error;
        } finally { manualRequests.delete(cancellation); }
        if (generation !== workRevision) return { ok: false, reason: 'stale' };
        const fresh = await authorizeOwned('generate', manualRequests);
        if (!fresh.ok || workKey(fresh) !== workKey(approved) || generation !== workRevision || !evidenceCurrent(evidenceKey)) return { ok: false, reason: 'stale' };
        manualCandidate = candidate!;
        candidateKey = workKey(fresh);
        candidateHref = document.location.href;
        candidateEvidenceKey = evidenceKey;
        return { ok: true, candidate: { ...candidate! }, policy: fresh.policy, addressWarning };
      }
      // The scan previews everything the policy allows. The popup can only leave some of it out.
      const allows = (key: 'fillPassword' | 'fillTel') => approved.policy[key] === true && (action === 'scan' || args[key] === true);
      const options = { fillPassword: allows('fillPassword'), fillTel: allows('fillTel') };
      if (action === 'scan') {
        scanKey = null;
        if (manualCandidate && options.fillTel) try { manualPhone ??= await features!.generatePhoneCandidate(); } catch {}
        if (captured !== workRevision) return denial('stale-document');
        if (!evidenceCurrent(candidateEvidenceKey) ||
          (manualCandidate && (candidateKey !== workKey(approved) || candidateHref !== document.location.href))) return { ok: false, reason: 'stale' };
        const result = manualAnalyzer!.scanDocument(document, manualCandidate && { values: manualValues(options), options });
        scanKey = result.ok ? workKey(approved) : null;
        scanHref = document.location.href;
        return result;
      }
      if (!manualCandidate || scanKey !== workKey(approved) || candidateKey !== workKey(approved) ||
        scanHref !== document.location.href || candidateHref !== document.location.href ||
        !evidenceCurrent(candidateEvidenceKey)) return { ok: false, reason: 'stale' };
      const values = manualValues(options);
      clearManual();
      return manualAnalyzer!.fillScanned(document, values, options);
    } catch { return { ok: false, reason: 'operation-unavailable' }; }
    finally { busy = false; }
  }

  window.addEventListener('pagehide', stop);
  document.addEventListener('visibilitychange', visibility);
  session = createSession({ browserApi, location: new URL(document.location.href), onInvalidate: stop });

  async function initialize() {
    if (!live || epoch !== null || document.visibilityState !== 'visible') return;
    const captured = ++startupRevision;
    cancelStartup();
    const capturedWork = workRevision;
    let initial: AuthorizationResult;
    try { initial = await authorizeOwned('scan', startupRequests); }
    catch { if (live && captured === startupRevision && capturedWork === workRevision) stop(); return; }
    if (!live || captured !== startupRevision || capturedWork !== workRevision) return;
    if (!initial.ok) {
      // A tab hidden mid-startup waits for the next visibilitychange; only a real denial is final.
      if (initial.reason !== 'inactive-document' && document.visibilityState === 'visible') stop();
      return;
    }
    epoch = initial.documentEpoch;
    // A gesture counts only if it was made after the last change of the address. Any change beyond the one that led here may have followed it.
    const expectedChanges = document.location.href === routeHref ? 0 : 1;
    if (initial.routeGeneration > expectedChanges) gestureRecorder.clear();
    let startGeneration: number | null = Math.max(initial.routeGeneration, expectedChanges);
    routeHref = document.location.href;
    unwatchRoute = watchRoute(window, routeChanged);
    try {
      features = loadFeatures();
      manualAnalyzer = typeof features.analyzer.createAnalyzerSession === 'function' ? features.analyzer.createAnalyzerSession() : features.analyzer;
      if (typeof features.createController !== 'function' || typeof features.generateCandidate !== 'function' || !Array.isArray(features.NAME_STYLES)) throw new Error('features-invalid');
      if (!live) return;
      browserApi.runtime.onMessage.addListener(manualAction);
      controller = features.createController({ document, analyzer: features.analyzer, generateCandidate: features.generateCandidate, gestureRecorder,
        loadAddressCandidate: options => session!.requestAddress(options),
        loadNameCandidate: (nameStyle, options) => session!.requestName(nameStyle, options),
        language: (() => { try { return browserApi.i18n?.getUILanguage?.() ?? window.navigator?.language; } catch { return undefined; } })(),
        readPolicy: async options => {
          const result = await authorize('fill', options);
          if (!result.ok) return null;
          const { policy, revision, routeGeneration, routeMoved } = result;
          if (startGeneration !== null && startGeneration !== routeGeneration) gestureRecorder.clear();
          startGeneration = null;
          return { ...policy, authorityRevision: revision, pageHref: document.location.href, routeGeneration, routeMoved };
        },
        subscribeSettings: listener => { listeners.add(listener); return () => listeners.delete(listener); } });
      await controller.start();
      resolveStartup(live ? { destroy: stop } : undefined);
    } catch { stop(); }
  }

  if (document.visibilityState === 'visible') void initialize();
  else resolveStartup(live ? { destroy: stop } : undefined);
  return startup;
}
