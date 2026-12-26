import test from 'node:test';
import { JSDOM } from 'jsdom';
import * as analyzer from '../../extension/src/analyzer.ts';
import { createInlineController } from '../../extension/src/inline-controller.ts';

export const VALUES = { family: '山田', given: '太郎', username: 'taro-example', password: 'Private9!PasswordValue' };

export const MARKUP = `<form><label for="family">姓</label><input id="family" autocomplete="family-name">
  <input id="given" autocomplete="given-name"><input id="username" autocomplete="username">
  <input id="password" type="password" autocomplete="new-password"><button>登録</button></form>`;

export const POLICY = { origin: 'http://127.0.0.1:8769', enabled: true, trigger: 'focus', mode: 'confirm',
  autoApproved: false, fillPassword: false, fillTel: false };

export const runs = new Set();

test.afterEach(() => { for (const run of runs) { run.controller.destroy(); run.dom.window.close(); } runs.clear(); });

export async function settle() { for (let iteration = 0; iteration < 40; iteration++) await Promise.resolve(); }

export function deferred() { let resolve; const promise = new Promise(complete => { resolve = complete; }); return { promise, resolve }; }

export function fixture(options = {}) {
  const dom = new JSDOM(options.markup || MARKUP, { url: options.url || `${POLICY.origin}/signup`, pretendToBeVisual: true });
  const document = dom.window.document;
  Object.defineProperty(document, 'visibilityState', { configurable: true, value: options.hidden ? 'hidden' : 'visible' });
  Object.defineProperty(document, 'readyState', { configurable: true, value: options.loading ? 'loading' : 'complete' });
  const observers = [];
  if (options.observe) {
    const Observer = dom.window.MutationObserver;
    dom.window.MutationObserver = class extends Observer {
      constructor(callback) { super(callback); this.disconnected = false; observers.push(this); }
      observe(target, configuration) { this.configuration = configuration; return super.observe(target, configuration); }
      disconnect() { this.disconnected = true; return super.disconnect(); }
    };
  }
  for (const control of document.querySelectorAll('input,button,label')) {
    control.getBoundingClientRect = () => ({ left: 10, top: 10, right: 180, bottom: 38, width: 170, height: 28 });
  }
  const counts = { policy: 0, inspect: 0, generate: 0, address: 0, confirm: 0, fill: 0, submit: 0 };
  const messages = [];
  const generationOptions = [];
  let policy = { ...POLICY, ...options.policy };
  let changed;
  let run;
  document.addEventListener('submit', event => { counts.submit++; event.preventDefault(); });
  const controller = createInlineController({ document, language: 'language' in options ? options.language : 'ja',
    analyzer: { ...analyzer, inspectDocument: target => { counts.inspect++; return options.inspect ? options.inspect(target) : analyzer.inspectDocument(target); },
      fillScanned: (...args) => { counts.fill++; return options.fill ? options.fill(...args) : analyzer.fillScanned(...args); } },
    generateCandidate: requested => { counts.generate++; generationOptions.push(requested); return options.generate ? options.generate(run) : { ...VALUES }; },
    loadAddressCandidate: () => { counts.address++; return options.address ? options.address(run) : Promise.resolve({ postalCode: '1000001', prefecture: '東京都', city: '千代田区', town: '千代田' }); },
    readPolicy: () => { counts.policy++; return options.readPolicy ? options.readPolicy(run) : Promise.resolve(policy); },
    subscribeSettings: listener => { changed = listener; return () => { changed = null; }; },
    confirmFill: message => { counts.confirm++; messages.push(message); return options.confirm ? options.confirm(run) : true; },
    ...(options.productionTrust ? {} : { isTrusted: event => event?.testTrusted === true }) });
  const event = (type, extras = {}) => {
    const instance = type === 'keydown' ? new dom.window.KeyboardEvent(type, { bubbles: true, cancelable: true, ...extras }) :
      new dom.window.Event(type, { bubbles: true });
    Object.defineProperty(instance, 'testTrusted', { value: extras.trusted !== false }); return instance;
  };
  const touch = async (selector = '#family') => {
    const target = document.querySelector(selector);
    target.dispatchEvent(event('pointerdown')); target.focus(); target.dispatchEvent(event('focusin')); await settle();
  };
  const visibility = async state => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: state });
    document.dispatchEvent(event('visibilitychange')); await settle();
  };
  run = { dom, document, controller, observers, counts, messages, generationOptions, event, touch, visibility,
    changePolicy: value => { policy = value; }, notifySettings: () => changed?.() };
  runs.add(run); return run;
}

export function loadClock(run) {
  let now = 0;
  let nextIdentifier = 0;
  const timers = new Map();
  Object.defineProperty(run.dom.window.performance, 'now', { configurable: true, value: () => now });
  run.dom.window.setTimeout = (callback, delay = 0) => {
    const identifier = ++nextIdentifier;
    timers.set(identifier, { callback, time: now + delay });
    return identifier;
  };
  run.dom.window.clearTimeout = identifier => { timers.delete(identifier); };
  return {
    get pending() { return timers.size; },
    async advance(duration) {
      await settle();
      const end = now + duration;
      while (true) {
        const next = [...timers].filter(([, timer]) => timer.time <= end).sort((left, right) => left[1].time - right[1].time || left[0] - right[0])[0];
        if (!next) break;
        now = next[1].time;
        timers.delete(next[0]);
        next[1].callback();
        await settle();
      }
      now = end;
      await settle();
    }
  };
}

export function mountLoadForm(run, markup = MARKUP) {
  run.document.body.innerHTML = markup;
  for (const control of run.document.querySelectorAll('input,button,label')) {
    control.getBoundingClientRect = () => ({ left: 10, top: 10, right: 180, bottom: 38, width: 170, height: 28 });
  }
}

export const CUSTOM_PASSWORD_POLICY = { length: 12, digits: true, lowercase: false, uppercase: true, symbols: false };
