import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { fillScanned, scanDocument } from '../extension/src/analyzer.ts';
import { matchesHtmlPattern } from '../extension/src/analyzer-values.ts';

const VALUES = { family: '山田', given: '太郎', fullName: '山田 太郎', familyKana: 'ヤマダ', givenKana: 'タロウ',
  fullKana: 'ヤマダ タロウ', username: 'takahashi-abc123', password: 'Zz9!Zz9!Zz9!Zz9!Zz9!' };
const PASSWORD = '<input id="password" type="password" autocomplete="new-password">';

function fill(context, fields, values = VALUES) {
  const dom = new JSDOM(`<form>${fields}${PASSWORD}</form>`, { url: 'http://127.0.0.1:8769/signup' });
  context.after(() => dom.window.close());
  const { document } = dom.window;
  assert.equal(scanDocument(document).ok, true);
  const report = fillScanned(document, values, { fillPassword: true });
  return { report, value: id => document.getElementById(id).value };
}

for (const [attributes, expected] of [
  ['', 'takahashi-abc123'],
  ['maxlength="16"', 'takahashi-abc123'],
  ['maxlength="15"', 'takahashiabc123'],
  ['maxlength="12"', 'takah-abc123'],
  ['maxlength="8"', 't-abc123'],
  ['maxlength="7"', 'tabc123'],
  ['maxlength="6"', 'tabc12'],
  ['maxlength="4"', 'abc1'],
  ['maxlength="4" pattern="t[a-z0-9]+"', 'tabc'],
  ['pattern="[a-z0-9]+"', 'takahashiabc123'],
  ['pattern="[A-Za-z0-9]{4,20}"', 'takahashiabc123'],
  ['pattern="[a-z0-9_]+_[a-z0-9_]+"', 'takahashi_abc123'],
  ['maxlength="12" pattern="[a-z0-9]+"', 'takahaabc123'],
  ['maxlength="12" pattern="[a-z]+_[a-z0-9]+"', 'takah_abc123'],
  ['maxlength="8" pattern="[0-9a-z]{8}"', 'taabc123'],
]) test(`username adapts to: ${attributes || 'no constraint'}`, context => {
  const { report, value } = fill(context, `<input id="user" autocomplete="username" ${attributes}>`);
  assert.equal(value('user'), expected);
  assert.equal(report.ok, true);
  assert.deepEqual(report.skipped, []);
});

test('a username of unknown shape is never shortened', context => {
  const { report, value } = fill(context, '<input id="user" autocomplete="username" maxlength="8">', { ...VALUES, username: 'Custom.Name' });
  assert.equal(value('user'), '');
  assert.deepEqual(report.skipped.map(item => item.reason), ['incompatible']);
});

for (const [autocomplete, attributes, expected] of [
  ['name', '', '山田 太郎'],
  ['name', 'maxlength="4"', '山田太郎'],
  ['name', 'pattern="[^ ]+"', '山田太郎'],
  ['name', 'pattern="[^ ]+　[^ ]+"', '山田　太郎'],
]) test(`${autocomplete} spacing adapts to: ${attributes || 'no constraint'}`, context => {
  const { report, value } = fill(context, `<input id="full" autocomplete="${autocomplete}" ${attributes}>`);
  assert.equal(value('full'), expected);
  assert.equal(report.ok, true);
});

for (const [label, attributes, expected] of [
  ['フリガナ', 'pattern="[ァ-ヶー]+"', 'ヤマダタロウ'],
  ['フリガナ', 'pattern="[ァ-ヶー]+　[ァ-ヶー]+"', 'ヤマダ　タロウ'],
  ['ふりがな', 'pattern="[ぁ-ゖー]+"', 'やまだたろう'],
]) test(`${label} adapts to: ${attributes}`, context => {
  const { report, value } = fill(context, `<label for="kana">${label}</label><input id="kana" ${attributes}>`);
  assert.equal(value('kana'), expected);
  assert.equal(report.ok, true);
});

for (const [name, attributes] of [['maxlength', 'maxlength="3"'], ['digits only', 'pattern="[0-9]+"'],
  ['broken pattern', 'pattern="["'], ['catastrophic pattern', 'pattern="(a+)+$"'], ['overlong pattern', `pattern="${'a?'.repeat(129)}"`]]) {
  test(`one incompatible field (${name}) is skipped while the others are filled`, context => {
    const { report, value } = fill(context, `<input id="family" autocomplete="family-name"><input id="given" autocomplete="given-name">
      <input id="user" autocomplete="username" ${attributes}>`);
    assert.equal(report.ok, true);
    assert.deepEqual([value('family'), value('given'), value('user'), value('password')], ['山田', '太郎', '', VALUES.password]);
    assert.deepEqual(report.skipped.map(item => [item.reason, item.target]), [['incompatible', 'input#user']]);
  });
}

test('ordinary signup patterns are evaluated', () => {
  for (const [pattern, value] of [['', 'x'], [null, 'x'], ['[0-9]{3}-[0-9]{4}', '100-0001'], ['^[0-9]{7}$', '1000001'],
    ['^(?=.*[A-Z])(?=.*[a-z])(?=.*\\d)(?=.*[!@#])[!-~]{8,64}$', 'Aa1!' + 'Zz9!'.repeat(15)], ['(?=.{12,18}$)[A-Za-z0-9]+', 'abcdefghijklm'],
    ['[a-z]+(?:[_\\-][a-z0-9]+)?', 'takahashi-abc123'], ['(?:taro|jiro)-\\w{6}', 'taro-abc123'], ['\\p{Script=Katakana}+[ー]*', 'ヤマダ'],
    ['[\\w.%+\\-]+@[a-z.]+\\.[a-z]{2,4}', 'synthetic@mail.example.com'], ['[\\[\\]a]+', '[a]'], ['a{2}|b{3}', 'bbb'], ['[[a-z]&&[^b]]+', 'aac']]) {
    assert.equal(matchesHtmlPattern(pattern, value), true, String(pattern));
  }
  assert.equal(matchesHtmlPattern('[0-9]+', '12a'), false);
  assert.equal(matchesHtmlPattern('[[a-z]&&[^b]]+', 'abc'), false);
});

test('delimited groups and disjoint runs are evaluated at any accepted length', () => {
  const email = '^[\\w\\-]+(\\.[\\w\\-]+)*@icloud\\.com$';
  const runs = '[a-z]+[0-9]+[A-Z]+[a-z]+';
  for (const [pattern, value] of [[email, 'taro.yamada-1@icloud.com'], [email, `${'a.'.repeat(122)}a@icloud.com`.padStart(256, 'a')],
    [runs, `${'a'.repeat(7)}${'1'.repeat(7)}${'B'.repeat(7)}${'c'.repeat(7)}`], [runs, `${'a'.repeat(64)}${'1'.repeat(64)}${'B'.repeat(64)}${'c'.repeat(64)}`],
    ['(?:-[a-z]+){0,3}', '-ab-cd'], ['x(\\.\\d+)*', 'x.1.22']]) assert.equal(matchesHtmlPattern(pattern, value), true, pattern);
  assert.equal(matchesHtmlPattern(email, 'taro..yamada@icloud.com'), false);
  assert.equal(matchesHtmlPattern(runs, 'a'.repeat(28)), false);
});

test('relaxed bounds still refuse ambiguous groups and runs', () => {
  for (const pattern of ['(a[a-z]+)*', '(\\.?[a-z]+)*', '(\\.{0,1}[a-z]+)*', '(\\.[a-z]*[a-z]*)*X', '((\\.[a-z]+)*)*', '(?:(\\.a+)?)+', '(\\.[^@]+)*',
    '([a-z][0-9]*|x)*', '(\\x61a+)*', '\\x61+a+a+a+a+a+!', '\\u0061+a+a+a+a+a+!', '[a-z]+[0-9]*[a-z]+[0-9]*[a-z]+[0-9]*',
    '[a-z]+[a-z0-9]+[a-z]+[a-z0-9]+[a-z]+', 'a*'.repeat(6) + 'b', '.*'.repeat(6) + '!']) {
    assert.equal(matchesHtmlPattern(pattern, 'a'.repeat(28)), false, pattern);
  }
});

test('excessive backtracking is refused without running the pattern', context => {
  const Native = globalThis.RegExp;
  context.after(() => { globalThis.RegExp = Native; });
  const executed = [];
  globalThis.RegExp = class extends Native { constructor(source, flags) { super(source, flags); if (source) executed.push(source); } };
  const value = 'a'.repeat(30);
  for (const pattern of ['(a+)+$', '([a-z0-9]+)*X', '(?:a{1,5})+', '((a+))+', '(?:a+|b){2}', '(a|aa)+', '(?:ab|cd){8}', '((a|aa))+', '(?:(?:a+)?)+',
    '(?:a?){30}b', '(?:a?a?)*b', 'a*'.repeat(12) + 'b', `(?=${'.*'.repeat(12)}b)a+`, '(a|a)'.repeat(30) + 'b', '[\\q{a|aa}]+b', '(?:){99999999}',
    '(a)\\1', '(?<x>a)\\k<x>', '(?<=a)a', '(?<!b)a', '('.repeat(7) + 'a' + ')'.repeat(7), 'a?'.repeat(25), '[a', 'a)(a', '(a', 'a++', '+a', 'a{9999999}',
    'a'.repeat(257)]) assert.equal(matchesHtmlPattern(pattern, value), false, pattern);
  assert.deepEqual(executed, []);
  assert.equal(matchesHtmlPattern('a+', 'a'.repeat(257)), false);
  assert.equal(matchesHtmlPattern('a+', undefined), false);
  assert.equal(matchesHtmlPattern('a+', value), true);
  assert.equal(executed.length, 1);
});

test('every accepted pattern of an adversarial family finishes quickly', () => {
  const atoms = ['.*', '.+', '.?', '(.|.)', '(?:.?.?)', '(?:.{1,3})?', '(?=.*.*b)', '(?:.?){4}', '(?:.?){24}', '[a-z]+', '[0-9]*', 'a*', '(\\.[a-z]+)*'];
  let slowest = 0;
  let accepted = 0;
  for (const atom of atoms) for (const other of atoms) for (const count of [1, 2, 3, 5, 8, 12]) for (const length of [6, 16, 22]) {
    const mixed = 'a.'.repeat(length / 2) + '!';
    const started = process.cpuUsage();
    if (matchesHtmlPattern((atom + other).repeat(count) + '.*', 'a'.repeat(length))) accepted += 1;
    matchesHtmlPattern((atom + other).repeat(count) + '!', 'a'.repeat(length));
    matchesHtmlPattern((atom + other).repeat(count) + '#', mixed);
    slowest = Math.max(slowest, process.cpuUsage(started).user / 1000);
  }
  assert.ok(accepted > 0);
  assert.ok(slowest < 1000, `slowest ${slowest}ms of CPU time`);
});

test('engines without the v flag fall back to u and refuse set notation', context => {
  const Native = globalThis.RegExp;
  context.after(() => { globalThis.RegExp = Native; });
  const flags = [];
  // jsdom also calls RegExp without `new`, so the stand-in stays a plain function.
  globalThis.RegExp = function (source, flag) {
    if (flag?.includes('v')) throw new SyntaxError('Invalid flags');
    if (String(source).startsWith('^(?:')) flags.push(flag);
    return new Native(source, flag);
  };
  assert.equal(matchesHtmlPattern('[ァ-ヶー]+', 'ヤマダ'), true);
  assert.equal(matchesHtmlPattern('[0-9]+', 'ヤマダ'), false);
  assert.deepEqual(flags, ['u', 'u']);
  for (const pattern of ['[[a-z]&&[^b]]+', '[a-z--b]+', '[\\q{a}]+', '[[a-z]]+', '[a-z&&a]+']) assert.equal(matchesHtmlPattern(pattern, 'a'), false, pattern);
  assert.deepEqual(flags, ['u', 'u']);
  assert.equal(matchesHtmlPattern('\\y', 'y'), false);
  const { report, value } = fill(context, '<input id="user" autocomplete="username" pattern="[a-z0-9]+"><input id="family" autocomplete="family-name" pattern="[[a-z]&&[^b]]+">');
  assert.equal(value('user'), 'takahashiabc123');
  assert.deepEqual([report.ok, value('family'), value('password')], [true, '', VALUES.password]);
  globalThis.RegExp = Native;
  assert.equal(matchesHtmlPattern('[[a-z]&&[^b]]+', 'a'), true);
  assert.equal(matchesHtmlPattern('[a-z_-]+', 'a'), false, 'a v syntax error never falls back to u');
});

// Records every anchored compilation. A plain function, because jsdom also calls RegExp without `new`.
function useEngine(context, engine) {
  const Native = globalThis.RegExp;
  context.after(() => { globalThis.RegExp = Native; });
  const compiled = [];
  globalThis.RegExp = function (source, flag) {
    if (engine === 'u' && flag?.includes('v')) throw new SyntaxError('Invalid flags');
    if (String(source).startsWith('^(?:')) compiled.push(flag);
    return new Native(source, flag);
  };
  return { compiled, Native };
}

const nest = (depth, opening) => opening.repeat(depth) + 'あ' + ')'.repeat(depth);
// '𠮷' is one code point but two UTF-16 units, so 128 of them sit exactly on the limit.
const ASTRAL = '𠮷'.repeat(128);
const longPattern = `𠮷|${'𠮷'.repeat(126)}a`;

for (const engine of ['v', 'u']) {
  test(`limits are exact and refuse before compiling with the ${engine} flag`, context => {
    const { compiled } = useEngine(context, engine);
    assert.deepEqual([ASTRAL.length, longPattern.length], [256, 256]);
    for (const [name, atLimit, beyond] of [
      ['capturing depth', [nest(6, '('), 'あ'], [nest(7, '('), 'あ']],
      ['non-capturing depth', [nest(6, '(?:'), 'あ'], [nest(7, '(?:'), 'あ']],
      ['quantifier count', ['あ{1}'.repeat(24), 'あ'.repeat(24)], ['あ{1}'.repeat(25), 'あ'.repeat(25)]],
      ['value units', ['.+', ASTRAL], ['.+', `${ASTRAL}a`]],
      ['pattern units', [longPattern, '𠮷'], [`${longPattern}a`, '𠮷']],
    ]) {
      compiled.length = 0;
      assert.equal(matchesHtmlPattern(...atLimit), true, `${name} at the limit`);
      assert.deepEqual(compiled, [engine], name);
      assert.equal(matchesHtmlPattern(...beyond), false, `${name} past the limit`);
      assert.deepEqual(compiled, [engine], `${name} past the limit is never compiled`);
    }
  });

  test(`lazy backtracking shapes, escaped brackets and bad bounds with the ${engine} flag`, context => {
    const { compiled, Native } = useEngine(context, engine);
    for (const [pattern, value] of [['(a+?)+?', 'aaaa'], ['(?:.+?)+?X', 'aaaX'], ['(?:a{1,5}?)+?', 'aaaa'], ['(?:あ+?)+?い', 'ああい']]) {
      assert.equal(new Native(`^(?:${pattern})$`, 'u').test(value), true, `${pattern} would match if it ran`);
      assert.equal(matchesHtmlPattern(pattern, value), false, pattern);
      assert.equal(matchesHtmlPattern(pattern, ''), false, pattern);
    }
    assert.deepEqual(compiled, []);
    assert.equal(matchesHtmlPattern('.+?X', 'aaaX'), true, 'a single lazy quantifier is ordinary');
    for (const [value, expected] of [['あ[ん]', true], [']', true], ['[', true], ['ア', false], ['\\', false], ['', false]]) {
      assert.equal(matchesHtmlPattern('[あ-ん\\[\\]]+', value), expected, value);
    }
    for (const pattern of ['a{5,2}', 'あ{5,2}', '(?:ab){5,2}', '[あ-ん]{5,2}']) {
      for (const value of ['', 'aaaaa', 'あああああ']) assert.equal(matchesHtmlPattern(pattern, value), false, pattern);
    }
  });
}

test('an empty value matches only patterns that allow it', () => {
  for (const [pattern, expected] of [[null, true], ['', true], ['a*', true], ['(?:あ{2})?', true], ['a+', false], ['.', false]]) {
    assert.equal(matchesHtmlPattern(pattern, ''), expected, String(pattern));
  }
});

test('an empty candidate leaves its field alone while the siblings fill', context => {
  const { report, value } = fill(context, '<input id="family" autocomplete="family-name"><input id="given" autocomplete="given-name" pattern=".+">',
    { ...VALUES, given: '' });
  assert.deepEqual([report.ok, value('family'), value('given'), value('password')], [true, '山田', '', VALUES.password]);
  assert.deepEqual(report.skipped, []);
});

const kanaField = (id, label, attributes) => `<label for="${id}">${label}</label><input id="${id}" ${attributes}>`;

for (const [name, fields, expected, skipped] of [
  ['a katakana label demanding hiragana', kanaField('sei', 'セイ', 'pattern="[ぁ-ゖー]+"') + kanaField('mei', 'メイ', 'pattern="[ァ-ヶー]+"'),
    { sei: '', mei: 'タロウ' }, ['sei']],
  ['a hiragana label demanding katakana', kanaField('sei', 'せい', 'pattern="[ァ-ヶー]+"') + kanaField('mei', 'めい', 'pattern="[ぁ-ゖー]+"'),
    { sei: '', mei: 'たろう' }, ['sei']],
  ['a half-width katakana pattern', kanaField('sei', 'セイ', 'pattern="[ｦ-ﾟ]+"') + kanaField('mei', 'メイ', ''),
    { sei: '', mei: 'タロウ' }, ['sei']],
]) test(`${name} skips only that field`, context => {
  const { report, value } = fill(context, `<input id="family" autocomplete="family-name">${fields}`);
  assert.equal(report.ok, true);
  for (const [id, text] of Object.entries({ family: '山田', password: VALUES.password, ...expected })) assert.equal(value(id), text, id);
  assert.deepEqual(report.skipped.map(item => [item.reason, item.target]), skipped.map(id => ['incompatible', `input#${id}`]));
});

for (const [name, fullKana, attributes, expected] of [
  ['drops the space to fit maxlength', 'ヤマダ タロウ', 'maxlength="6"', 'やまだたろう'],
  ['uses an ideographic space', 'ヤマダ タロウ', 'pattern="[ぁ-ゖ]+　[ぁ-ゖ]+"', 'やまだ　たろう'],
  ['keeps the long vowel mark when allowed', 'サトー ハナコ', 'pattern="[ぁ-ゖー]+"', 'さとーはなこ'],
  ['is skipped when the long vowel mark is not allowed', 'サトー ハナコ', 'pattern="[ぁ-ゖ]+"', ''],
]) test(`a hiragana name ${name}`, context => {
  const { report, value } = fill(context, `<input id="family" autocomplete="family-name">${kanaField('kana', 'ふりがな', attributes)}`,
    { ...VALUES, fullKana });
  assert.deepEqual([report.ok, value('family'), value('kana'), value('password')], [true, '山田', expected, VALUES.password]);
  assert.deepEqual(report.skipped.map(item => item.target), expected ? [] : ['input#kana']);
});

test('a Japanese username hint skips only an unfitting username', context => {
  const fields = '<input id="family" autocomplete="family-name"><div><input id="user" autocomplete="username"></div>' +
    '<p>アルファベット、数字、_(アンダースコア)のみ使用可</p>';
  const refused = fill(context, fields);
  assert.deepEqual([refused.report.ok, refused.value('family'), refused.value('user'), refused.value('password')], [true, '山田', '', VALUES.password]);
  assert.deepEqual(refused.report.skipped.map(item => [item.reason, item.target]), [['incompatible', 'input#user']]);
  const accepted = fill(context, fields, { ...VALUES, username: 'takahashi_abc123' });
  assert.equal(accepted.value('user'), 'takahashi_abc123');
  assert.deepEqual(accepted.report.skipped, []);
});
