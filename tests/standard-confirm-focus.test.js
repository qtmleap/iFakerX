import test from 'node:test';
import assert from 'node:assert/strict';
import { PHONE_DATA } from '../extension/phone-data.js';
import { VALUES, MARKUP, POLICY, settle, fixture } from './helpers/standard-confirm.js';

test('confirmed slash birthday survives candidate filtering; cancel writes nothing', async () => {
  for (const approved of [true, false]) {
    const run = fixture({ markup: MARKUP.replace('</form>', '<input id=birthday type=tel placeholder="YYYY/MM/DD"></form>'),
      generate: () => ({ ...VALUES, birthday: '2000/02/29' }), confirm: () => approved });
    await run.controller.start(); await run.touch();
    assert.equal(run.document.querySelector('#birthday').value, approved ? '2000/02/29' : '');
    assert.equal(run.counts.confirm, 1);
    assert.equal(run.counts.submit, 0);
  }
});

test('the standard question follows the interface language and falls back to English', async () => {
  for (const [language, expected] of [['ja-JP', 'iFakerX：このフォームの空欄にダミーデータを入力しますか？'], ['en-US', 'iFakerX: Fill the empty fields of this form with dummy data?'], ['fr-FR', 'iFakerX: Fill the empty fields of this form with dummy data?'], [undefined, 'iFakerX: Fill the empty fields of this form with dummy data?']]) {
    const run = fixture({ language });
    await run.controller.start(); await run.touch();
    assert.deepEqual(run.messages, [expected], String(language));
    assert.equal(run.messages[0].includes('<'), false);
  }
});

test('focus asks the exact standard question, writes after OK once, without panel or submit', async () => {
  const run = fixture({ confirm: current => {
    assert.equal(current.document.querySelector('#family').value, ''); assert.equal(current.counts.fill, 0); return true;
  } });
  await run.controller.start(); assert.equal(run.counts.generate, 0); await run.touch();
  assert.deepEqual(run.messages, ['iFakerX：このフォームの空欄にダミーデータを入力しますか？']);
  assert.equal(run.document.querySelector('#family').value, VALUES.family);
  assert.equal(run.document.querySelector('#password').value, '');
  assert.equal(run.document.querySelector('ifakerx-suggestion'), null);
  assert.equal(run.counts.submit, 0); await run.touch('#given'); assert.equal(run.counts.fill, 1);
});

for (const response of [false, undefined, null, 'true', 1, Promise.resolve(true)]) {
  test(`cancel, suppression or non-boolean (${String(response)}) never writes or repeats`, async () => {
    const run = fixture({ confirm: () => response }); await run.controller.start(); await run.touch(); await run.touch('#given');
    assert.equal(run.counts.confirm, 1); assert.equal(run.counts.fill, 0);
    assert.equal(run.document.querySelector('#family').value, '');
  });
}

test('confirmation exceptions fail closed', async () => {
  const run = fixture({ confirm: () => { throw new Error('suppressed'); } });
  await run.controller.start(); await run.touch(); await run.touch('#given');
  assert.equal(run.counts.confirm, 1); assert.equal(run.counts.fill, 0);
});

for (const trigger of ['focus', 'load']) for (const mode of ['confirm', 'auto']) {
  test(`${trigger} + ${mode} remains one attempt`, async () => {
    const run = fixture({ policy: { trigger, mode, autoApproved: mode === 'auto' } });
    await run.controller.start(); if (trigger === 'focus') await run.touch(); await settle();
    assert.equal(run.counts.confirm, mode === 'confirm' ? 1 : 0); assert.equal(run.counts.fill, 1);
    await run.touch('#given'); assert.equal(run.counts.generate, 1);
  });
}

test('manual mode never reads forms or prompts', async () => {
  const run = fixture({ policy: { trigger: 'manual' } }); await run.controller.start(); await run.touch();
  assert.equal(run.counts.inspect, 0); assert.equal(run.counts.generate, 0); assert.equal(run.counts.confirm, 0);
});

test('site options control name style, password and confirmed telephone without dialog toggles', async context => {
  const original = Date.now;
  context.after(() => { Date.now = original; });
  Date.now = () => Date.parse(JSON.parse(PHONE_DATA.payload).asOf + 'T12:00:00+09:00');
  const run = fixture({ markup: MARKUP.replace('</form>', '<input id="tel" autocomplete="tel"></form>'),
    policy: { nameStyle: 'female', fillPassword: true, fillTel: true } });
  const entered = new Promise(resolve => run.document.querySelector('#tel').addEventListener('input', resolve, { once: true }));
  await run.controller.start(); await run.touch();
  await entered;
  assert.deepEqual(run.generationOptions, [{ nameStyle: 'female' }]);
  assert.equal(run.document.querySelector('#password').value, VALUES.password);
  const tel = run.document.querySelector('#tel').value;
  assert.match(tel, /^070[1-9][0-9]{7}$/);
  assert.ok(JSON.parse(PHONE_DATA.payload).prefixes.includes(tel.slice(0, 6)));
  assert.equal(run.messages.join('').includes(VALUES.password), false);
});

test('an excluded policy never starts even when it claims to be enabled', async () => {
  for (const override of [{ excluded: true }, { excluded: true, enabled: false }, { excluded: 'false' }, { excluded: 1 }]) {
    const run = fixture({ policy: override }); await run.controller.start(); await run.touch();
    assert.equal(run.counts.generate, 0, JSON.stringify(override)); assert.equal(run.counts.confirm, 0); assert.equal(run.counts.fill, 0);
  }
  const allowed = fixture({ policy: { excluded: false } }); await allowed.controller.start(); await allowed.touch(); assert.equal(allowed.counts.fill, 1);
});

test('a policy that turns excluded between preparation and OK cannot write', async () => {
  const run = fixture({ confirm: current => { current.changePolicy({ ...POLICY, enabled: false, excluded: true }); return true; } });
  await run.controller.start(); await run.touch();
  assert.equal(run.counts.confirm, 1); assert.equal(run.counts.fill, 0); assert.equal(run.document.querySelector('#family').value, '');
});

test('invalid policy flags, names and auto approval cannot start', async () => {
  for (const override of [{ autoApproved: false }, { autoApproved: 'true' }, { enabled: 1 }, { fillPassword: 'false' }, { fillTel: 0 }, { nameStyle: 'unknown' }]) {
    const run = fixture({ policy: { mode: 'auto', autoApproved: true, ...override } });
    await run.controller.start(); await run.touch(); assert.equal(run.counts.generate, 0); assert.equal(run.counts.fill, 0);
  }
});

test('production rejects synthetic and uncorrelated focus', async () => {
  const run = fixture({ productionTrust: true }); await run.controller.start(); await run.touch(); assert.equal(run.counts.generate, 0);
  const uncorrelated = fixture(); await uncorrelated.controller.start(); uncorrelated.document.querySelector('#family').focus();
  await settle(); assert.equal(uncorrelated.counts.generate, 0);
});

test('label, focused pointer and conservative Tab support intended fields', async () => {
  for (const method of ['label', 'focused', 'tab']) {
    const run = fixture(); await run.controller.start(); const target = run.document.querySelector('#family');
    if (method === 'label') { run.document.querySelector('label').dispatchEvent(run.event('pointerdown')); target.focus(); }
    if (method === 'focused') { target.focus(); target.dispatchEvent(run.event('pointerdown')); }
    if (method === 'tab') { target.focus(); target.dispatchEvent(run.event('keydown', { key: 'Tab', code: 'Tab' })); run.document.querySelector('#given').focus(); }
    run.document.activeElement.dispatchEvent(run.event('focusin'));
    await settle(); assert.equal(run.counts.confirm, 1, method);
  }
});

test('expired, mismatched, offscreen and nonempty intent never prompt', async () => {
  for (const method of ['expired', 'mismatched', 'offscreen', 'nonempty']) {
    const run = fixture(); await run.controller.start(); const target = run.document.querySelector('#family');
    if (method === 'expired') {
      Object.defineProperty(run.dom.window.performance, 'now', { configurable: true, value: () => 0 }); target.dispatchEvent(run.event('pointerdown'));
      Object.defineProperty(run.dom.window.performance, 'now', { value: () => 2000 }); target.focus();
    } else if (method === 'mismatched') { target.dispatchEvent(run.event('pointerdown')); run.document.querySelector('#given').focus(); }
    else { if (method === 'nonempty') target.value = 'keep'; else target.getBoundingClientRect = () => ({ left: 0, right: 10, top: -50, bottom: -20, width: 10, height: 30 }); await run.touch(); }
    await settle(); assert.equal(run.counts.confirm, 0, method);
  }
});
