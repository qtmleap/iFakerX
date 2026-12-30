import test from 'node:test';
import assert from 'node:assert/strict';
import { generatePageCandidate } from '../extension/src/candidate.ts';
import { settle, basePolicy, connectedPage, install, trustedPageTouch } from './helpers/page-controller.js';
import { nameReply } from './helpers/name-reply.js';
import { recordNotices } from './helpers/notices.js';
import { fixture as authorityFixture, confirmed, origin } from './helpers/site-permissions.js';

const NAME = { family: '山田', given: '花子', familyKana: 'ヤマダ', givenKana: 'ハナコ', romaji: 'hanako' };
const names = page => page.port.posted.filter(message => message.type === 'name');
const value = (page, id) => page.document.getElementById(id).value;
const popup = (page, action, args = {}) => page.browserApi.runtime.onMessage.call({ protocol: 4, type: 'page-action', action, args, documentEpoch: 'epoch-1' },
  { id: 'unit', url: page.browserApi.runtime.getURL('popup.html') });
const show = async (page, state) => {
  Object.defineProperty(page.document, 'visibilityState', { configurable: true, value: state });
  page.document.dispatchEvent(new page.dom.window.Event('visibilitychange'));
  await settle();
};

async function mounted(context, { hold = false, language, ...options } = {}) {
  const page = connectedPage(context, options);
  page.notices = recordNotices(page.dom.window);
  if (language) page.browserApi.i18n = { getUILanguage: () => language };
  if (hold) page.port.holdRequest = message => message.type === 'name';
  const { result } = await Promise.race([install(page, { generateCandidate: generatePageCandidate }), settle().then(() => ({}))]);
  context.after(() => result?.destroy());
  await settle();
  return page;
}

test('a page asks once for a name, sending only the name style', async context => {
  const page = await mounted(context, { policy: basePolicy({ trigger: 'load', nameStyle: 'male' }) });
  assert.deepEqual(names(page).map(({ requestId, ...frame }) => frame), [{ protocol: 4, type: 'name', nameStyle: 'male' }]);
  assert.notEqual(value(page, 'family'), '');
  assert.match(value(page, 'username'), /^[a-z]+-[a-z0-9]{6}$/);
  assert.equal(value(page, 'password'), '');
});

test('page candidates compose locally and need no name when none is requested', async () => {
  const styles = [];
  const candidate = await generatePageCandidate({ nameStyle: 'neutral', usernameSeparator: '_' }, { loadName: async style => { styles.push(style); return NAME; } });
  assert.deepEqual(styles, ['neutral']);
  assert.deepEqual([candidate.fullName, candidate.fullKana], ['山田 花子', 'ヤマダ ハナコ']);
  assert.match(candidate.username, /^hanako_[a-z0-9]{6}$/);
  assert.equal('romaji' in candidate, false);
  assert.deepEqual(Object.keys(await generatePageCandidate()).sort(), ['birthday', 'password']);
});

test('a form without a name, kana or username field never asks for a name', async context => {
  const markup = '<title>会員登録</title><form><h1>会員登録</h1><input id="postal" autocomplete="postal-code"><input id="password" type="password" autocomplete="new-password"><input id="confirm" type="password" autocomplete="new-password"><button>登録する</button></form>';
  const page = await mounted(context, { policy: basePolicy({ trigger: 'load', fillPassword: true }), markup });
  assert.equal(value(page, 'password').length, 32);
  assert.equal(value(page, 'confirm'), value(page, 'password'));
  assert.deepEqual(names(page), []);
});

test('a page that never reaches an eligible form never asks for a name', async context => {
  for (const options of [{ policy: basePolicy({ trigger: 'manual' }) }, { policy: basePolicy({ trigger: 'focus' }) }, { markup: '<form><input type="search"></form>' }]) {
    assert.deepEqual(names(await mounted(context, options)), []);
  }
});

for (const owner of ['inline', 'manual']) test(`a hidden ${owner} name request is cancelled and its late reply is ignored`, async context => {
  const page = await mounted(context, { hold: true, policy: basePolicy({ trigger: 'focus' }) });
  let generation;
  if (owner === 'inline') await trustedPageTouch(page, '#family');
  else generation = popup(page, 'generate');
  await settle();
  const obsolete = page.port.held.shift();
  assert.equal(obsolete.type, 'name');
  page.port.holdRequest = undefined;
  await show(page, 'hidden');
  if (generation) assert.deepEqual(await generation, { ok: false, reason: 'stale' });
  await show(page, 'visible');
  page.emit({ protocol: 4, type: 'response', requestId: obsolete.requestId, ok: true, name: NAME });
  await settle();
  assert.deepEqual(page.writes, []);
  assert.equal(page.port.posted.some(message => message.type === 'address'), false);
  await trustedPageTouch(page, '#username');
  assert.equal(names(page).length, 2);
  assert.notEqual(value(page, 'family'), '');
  assert.notEqual(value(page, 'family'), NAME.family);
});

for (const interruption of ['input', 'navigation', 'stop', 'pagehide']) test(`${interruption} while a name is pending leaves the form untouched`, async context => {
  const page = await mounted(context, { hold: true });
  const pending = page.port.held.shift();
  assert.equal(pending.type, 'name');
  const { window } = page.dom;
  if (interruption === 'input') page.document.getElementById('family').dispatchEvent(new window.Event('input', { bubbles: true }));
  if (interruption === 'navigation') window.history.pushState({}, '', '/other');
  if (interruption === 'stop') page.emit({ protocol: 4, type: 'stop', stopId: 'epoch:stop:1' });
  if (interruption === 'pagehide') window.dispatchEvent(new window.PageTransitionEvent('pagehide', { persisted: true }));
  page.emit({ protocol: 4, type: 'response', requestId: pending.requestId, ...nameReply(pending) });
  await settle();
  assert.deepEqual([page.writes, page.log.includes('confirm'), names(page).length], [[], false, 1]);
});

test('a refused name asks nothing, fills nothing and is reported to the popup', async context => {
  const refuse = page => { page.emit({ protocol: 4, type: 'response', requestId: page.port.held.shift().requestId, ok: false, reason: 'request-denied' }); };
  const page = await mounted(context, { hold: true });
  refuse(page);
  await settle();
  assert.deepEqual([page.writes, page.log.includes('confirm')], [[], false]);
  const manual = await mounted(context, { hold: true, policy: basePolicy() });
  const generation = popup(manual, 'generate');
  await settle();
  refuse(manual);
  assert.deepEqual(await generation, { ok: false, reason: 'operation-unavailable' });
});

for (const [language, notice] of [['en-US', "iFakerX: Couldn't prepare dummy data. Try again."], ['ja-JP', 'iFakerX：ダミーデータを準備できませんでした。もう一度お試しください。']]) {
  for (const trigger of ['load', 'focus']) test(`a refused name is reported in ${language} and the next gesture fills after ${trigger}`, async context => {
    const page = await mounted(context, { hold: true, language, policy: basePolicy({ trigger }) });
    const refuse = async () => {
      page.emit({ protocol: 4, type: 'response', requestId: page.port.held.shift().requestId, ok: false, reason: 'request-denied' });
      await settle();
    };
    if (trigger === 'focus') await trustedPageTouch(page, '#family');
    assert.deepEqual(page.notices.shown, []);
    await refuse();
    assert.deepEqual(page.notices.shown, [notice]);
    assert.deepEqual([page.writes, page.log.includes('confirm'), page.log.includes('disconnect'), names(page).length], [[], false, false, 1]);
    await trustedPageTouch(page, '#family');
    await refuse();
    assert.deepEqual([page.notices.shown, page.writes, names(page).length], [[notice], [], 2], 'a repeated failure keeps the one notice');
    page.port.holdRequest = undefined;
    await trustedPageTouch(page, '#username');
    assert.equal(names(page).length, 3);
    assert.equal(page.log.filter(entry => entry === 'confirm').length, 1);
    assert.notEqual(value(page, 'family'), '');
    assert.notEqual(value(page, 'username'), '');
    await trustedPageTouch(page, '#family');
    assert.equal(names(page).length, 3, 'a completed fill is final');
  });
}

test('the popup name style is requested and its candidate is filled', async context => {
  const page = await mounted(context, { policy: basePolicy() });
  const { ok, candidate } = await popup(page, 'generate', { nameStyle: 'female' });
  assert.equal(ok, true);
  assert.deepEqual(names(page).map(message => message.nameStyle), ['female']);
  assert.equal((await popup(page, 'scan')).ok, true);
  assert.equal((await popup(page, 'fill')).ok, true);
  assert.deepEqual([value(page, 'family'), value(page, 'username')], [candidate.family, candidate.username]);
});

test('the background serves names only to a live, still-authorized document and checks their shape', async () => {
  const current = authorityFixture();
  const styles = [];
  const authority = current.create({ loadNameCandidate: ({ nameStyle }) => { styles.push(nameStyle); return { ...NAME, secret: 'discard' }; } });
  await assert.rejects(authority.getName({}, 'any'));
  const context = authority.bindDocument(current.port());
  assert.deepEqual(await authority.getName(context, 'female'), NAME);
  assert.deepEqual(styles, ['female']);
  let finish;
  const held = current.create({ loadNameCandidate: () => new Promise(resolve => { finish = resolve; }) });
  const late = held.getName(held.bindDocument(current.port()), 'any');
  for (let turn = 0; turn < 40 && !finish; turn += 1) await new Promise(resolve => setImmediate(resolve));
  current.replace(confirmed({ excludedOrigins: [origin] }));
  finish(NAME);
  await assert.rejects(late, /stale/);
  current.replace(confirmed());
  for (const broken of [null, { ...NAME, family: '' }, { ...NAME, givenKana: 1 }, { ...NAME, given: 'あ'.repeat(51) }, { ...NAME, romaji: 'Hana<' }]) {
    const invalid = current.create({ loadNameCandidate: () => broken });
    await assert.rejects(invalid.getName(invalid.bindDocument(current.port()), 'any'), /invalid-name/);
  }
});
