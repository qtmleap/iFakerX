import { pickLanguage } from './i18n.ts';

export type LocalizedText = Readonly<Record<'en' | 'ja', string>>;

export function localized(texts: LocalizedText, language: unknown): string {
  return texts[pickLanguage(language) as keyof LocalizedText];
}

const VISIBLE_MS = 8000;
// Set through the CSSOM, which the style-src of a page does not restrict. At the top, as a keyboard may cover the bottom.
const HOST_STYLE = ['all: initial', 'position: fixed', 'top: 0', 'left: 0', 'right: 0', 'z-index: 2147483647', 'pointer-events: none', 'display: block']
  .map(rule => `${rule} !important`).join(';');
const LINE_STYLE = 'box-sizing: border-box; width: fit-content; max-width: min(calc(100% - 24px), 480px); margin: 12px auto 0; padding: 10px 14px;' +
  'border-radius: 12px; background: #1c1c1e; color: #fff; font: 500 15px/1.4 -apple-system, system-ui, sans-serif; box-shadow: 0 2px 12px rgba(0, 0, 0, .35)';

/** The shown texts, each with what makes it stay for the full time again. */
type Shown = Map<string, () => void>;
const stacks = new WeakMap<Document, { host: HTMLElement; root: ShadowRoot; shown: Shown }>();

/**
 * Shows a fixed text over the page for a few seconds, without taking focus or touches and outside every form.
 * Pass wording only: never a value, an address or anything read from the page.
 */
export function showNotice(document: Document, text: string, language?: string): void {
  try {
    const window = document.defaultView;
    if (!window || document.visibilityState !== 'visible') return;
    let stack = stacks.get(document);
    if (!stack?.host.isConnected) {
      const host = document.createElement('div');
      host.style.cssText = HOST_STYLE;
      stack = { host, root: host.attachShadow({ mode: 'closed' }), shown: new Map() };
      stacks.set(document, stack);
      document.documentElement.append(host);
    }
    const { host, root, shown } = stack;
    const repeat = shown.get(text);
    if (repeat) { repeat(); return; }
    const line = document.createElement('div');
    line.style.cssText = LINE_STYLE;
    line.setAttribute('role', 'alert');
    line.lang = pickLanguage(language);
    line.textContent = text;
    root.append(line);
    let timer: number;
    const dismiss = () => {
      window.clearTimeout(timer);
      shown.delete(text);
      window.removeEventListener('pagehide', dismiss);
      line.remove();
      if (!root.childElementCount) host.remove();
    };
    timer = window.setTimeout(dismiss, VISIBLE_MS);
    shown.set(text, () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(dismiss, VISIBLE_MS);
    });
    window.addEventListener('pagehide', dismiss);
  } catch {}
}
