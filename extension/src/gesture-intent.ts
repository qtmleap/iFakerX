import type { GestureCancelReason, GestureHandlers, GestureIntent, GestureRecorder, TrustCheck } from './page-types.ts';

export function createGestureIntentRecorder({ document, isTrusted = event => event?.isTrusted === true }: { document: Document; isTrusted?: TrustCheck }): GestureRecorder {
  const window = document.defaultView!;
  const listeners: (() => void)[] = [];
  let intent: GestureIntent | null = null;
  let serial = 0;
  let navigationGeneration = 0;
  let destroyed = false;
  let handlers: GestureHandlers = {};

  function listen<Kind extends Event>(target: EventTarget, type: string, listener: (event: Kind) => void) {
    target.addEventListener(type, listener as EventListener, true);
    listeners.push(() => target.removeEventListener(type, listener as EventListener, true));
  }

  function cancel(reason: GestureCancelReason) {
    intent = null;
    handlers.onCancel?.(reason);
  }

  function dialogChanged(records: MutationRecord[]) {
    return records.some(record => record.type === 'attributes' ? (record.target as Element).localName === 'dialog' :
      ([...record.addedNodes, ...record.removedNodes] as Element[]).some(node => node.nodeType === 1 &&
        ((node.localName === 'dialog' && node.hasAttribute('open')) || node.querySelector?.('dialog[open]'))));
  }

  const observer = new window.MutationObserver(records => { if (dialogChanged(records)) cancel('dialog'); });
  observer.observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ['open'] });

  function flush() {
    if (dialogChanged(observer.takeRecords())) cancel('dialog');
  }

  function accepts() {
    return !destroyed && document.visibilityState === 'visible' && handlers.acceptsIntent?.() !== false;
  }

  function record(event: PointerEvent | KeyboardEvent, kind: GestureIntent['kind']) {
    flush();
    if (!isTrusted(event) || !accepts()) return;
    intent = { kind, target: event.target, focusTarget: null, time: window.performance.now(), serial: ++serial,
      href: document.location.href, navigationGeneration,
      shiftKey: event.shiftKey === true, altKey: event.altKey === true, ctrlKey: event.ctrlKey === true, metaKey: event.metaKey === true };
    handlers.onIntent?.();
  }

  listen<PointerEvent>(document, 'pointerdown', event => record(event, 'pointer'));
  listen<KeyboardEvent>(document, 'keydown', event => {
    if (!isTrusted(event) || !accepts()) return;
    if ((event.key === 'Tab' || event.code === 'Tab') && !event.isComposing && event.keyCode !== 229 &&
      !event.altKey && !event.ctrlKey && !event.metaKey) record(event, 'tab');
    else cancel('key');
  });
  listen(document, 'focusin', event => {
    flush();
    if (!isTrusted(event) || !accepts() || !intent) return;
    intent.focusTarget = event.target;
    handlers.onIntent?.();
  });
  listen(document, 'focusout', event => {
    if (!intent || intent.focusTarget === event.target || (intent.kind === 'pointer' && intent.target === event.target)) cancel('focusout');
  });
  listen(window, 'blur', event => { if (event.target === window) cancel('blur'); });
  listen(document, 'visibilitychange', () => { if (document.visibilityState !== 'visible') cancel('visibility'); });
  function navigated(reason: GestureCancelReason) { navigationGeneration++; cancel(reason); }
  for (const type of ['pagehide', 'hashchange', 'popstate'] as const) listen(window, type, () => navigated(type));
  const navigation = window.navigation;
  if (typeof navigation?.addEventListener === 'function' && typeof navigation?.removeEventListener === 'function') {
    for (const type of ['navigate', 'currententrychange']) listen(navigation, type, () => navigated('navigation'));
  }

  return {
    setHandlers(value) { handlers = value; },
    peek() {
      flush();
      if (!intent) return null;
      if (intent.href !== document.location.href || intent.navigationGeneration !== navigationGeneration) { cancel('navigation'); return null; }
      const age = window.performance.now() - intent.time;
      if (age < 0 || age > 1000 || document.visibilityState !== 'visible') { intent = null; return null; }
      return intent;
    },
    clear() { intent = null; },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      intent = null;
      handlers = {};
      observer.disconnect();
      for (const remove of listeners.splice(0)) remove();
    }
  };
}
