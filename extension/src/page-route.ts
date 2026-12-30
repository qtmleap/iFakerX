const ROUTE_EVENTS = ['popstate', 'hashchange', 'pointerdown', 'keydown', 'focusin'];

/**
 * Calls back whenever the page may have changed its address without loading a document, and returns what ends that.
 * Without the Navigation API no event tells of pushState, so gestures count as well. Those are seen on the window, before any listener of the document.
 */
export function watchRoute(window: Window & typeof globalThis, check: () => void): () => void {
  const listener = () => check();
  const navigation = window.navigation;
  const observed = typeof navigation?.addEventListener === 'function' && typeof navigation?.removeEventListener === 'function';
  for (const type of ROUTE_EVENTS) window.addEventListener(type, listener, true);
  if (observed) navigation!.addEventListener('currententrychange', listener);
  return () => {
    for (const type of ROUTE_EVENTS) window.removeEventListener(type, listener, true);
    if (observed) navigation!.removeEventListener('currententrychange', listener);
  };
}
