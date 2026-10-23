import test from 'node:test';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

export const dir = new URL('../../mock/onboarding/', import.meta.url);

export const html = readFileSync(new URL('index.html', dir), 'utf8');

export const js = readFileSync(new URL('mock.js', dir), 'utf8');

export const css = readFileSync(new URL('style.css', dir), 'utf8');

export const windows = [];

test.afterEach(() => { while (windows.length) windows.pop().close(); });

export function boot({ dark = false } = {}) {
  const dom = new JSDOM(html, { runScripts: 'outside-only' });
  const { window } = dom;
  windows.push(window);
  window.matchMedia = () => ({ matches: dark });
  window.HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', ''); };
  window.HTMLDialogElement.prototype.close = function () {
    this.removeAttribute('open');
    this.dispatchEvent(new window.Event('close'));
  };
  window.eval(js);
  const document = window.document;
  const byId = identifier => document.getElementById(identifier);
  const click = element => element.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  const key = (element, name, repeat = false) => {
    const event = new window.KeyboardEvent('keydown', { key: name, repeat, bubbles: true, cancelable: true });
    element.dispatchEvent(event);
    return event;
  };
  const dot = number => document.querySelector('.dot[data-go="' + number + '"]');
  const tab = name => document.querySelector('.tab[data-route="' + name + '"]');
  const selfCheck = checked => {
    byId('selfReport').checked = checked;
    byId('selfReport').dispatchEvent(new window.Event('change', { bubbles: true }));
  };
  const ready = () => {
    click(dot(1));
    selfCheck(true);
    click(byId('nextBtn'));
    click(byId('permBtn'));
    click(byId('permOk'));
    click(byId('nextBtn'));
  };
  return { window, document, byId, click, key, dot, tab, selfCheck, ready };
}
