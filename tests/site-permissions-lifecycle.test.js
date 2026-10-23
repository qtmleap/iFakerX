import test from 'node:test';
import assert from 'node:assert/strict';
import { KEY, origin, confirmed, override, settle, fixture, defaultsFor } from './helpers/site-permissions.js';

test('exclude then remove leaves old contexts invalid, hides their epochs and lets a reloaded document authorize', async () => {
  const current = fixture();
  const old = current.bind();
  const target = await current.authority.targetFor(1, current.popup);
  assert.equal(target.ok, true);
  assert.equal(target.documentEpoch, (await current.authority.authorize(old.context, 'scan')).documentEpoch);
  const added = current.change({ type: 'exclude-add', origin });
  await settle();
  assert.equal(current.authority.acknowledgeStop(old.context, current.stopsOf(old.page)[0].stopId), true);
  await added;
  assert.equal((await current.authority.targetFor(1, current.popup)).reason, 'site-excluded');
  await current.change({ type: 'exclude-remove', origin });
  assert.equal((await current.authority.authorize(old.context, 'fill')).ok, false);
  const missing = await current.authority.targetFor(1, current.popup);
  assert.equal(missing.ok, false);
  const reloaded = current.bind();
  const fresh = await current.authority.authorize(reloaded.context, 'scan');
  assert.equal(fresh.ok, true);
  assert.notEqual(fresh.documentEpoch, target.documentEpoch);
  assert.equal((await current.authority.targetFor(1, current.popup)).documentEpoch, fresh.documentEpoch);
});

test('popup targets need a popup sender, the live document, the active tab and an unchanged URL', async () => {
  const current = fixture();
  const { context } = current.bind();
  assert.equal((await current.authority.targetFor(1, current.ui)).reason, 'invalid-ui-sender');
  assert.equal((await current.authority.targetFor('1', current.popup)).reason, 'invalid-request');
  assert.equal((await current.authority.targetFor(9, current.popup)).ok, false);
  current.tabs.set(1, { id: 1, url: origin + '/signup', active: false });
  assert.equal((await current.authority.targetFor(1, current.popup)).reason, 'stale-document');
  current.tabs.set(1, { id: 1, url: origin + '/signup#section', active: true });
  assert.equal((await current.authority.targetFor(1, current.popup)).ok, true);
  current.tabs.set(1, { id: 1, url: origin + '/changed', active: true });
  assert.equal((await current.authority.targetFor(1, current.popup)).ok, false);
  assert.equal((await current.authority.authorize(context, 'scan')).ok, false);
});

test('a new authority or background restart rejects old epochs, contexts and expected revisions', async () => {
  const first = fixture();
  const old = first.bind();
  const before = await first.authority.getState();
  const restarted = first.create();
  assert.notEqual((await restarted.getState()).revision, before.revision);
  assert.equal((await restarted.authorize(old.context, 'scan')).ok, false);
  await assert.rejects(restarted.changePolicy({ type: 'exclude-add', origin, expectedRevision: before.revision }, first.ui), /stale-settings/);
  assert.equal(restarted.bindDocument(first.port()) !== null, true);
});

test('address requests need the exact live context and discard extra fields; late completion rechecks policy', async () => {
  const current = fixture();
  const loads = [];
  let finish;
  const held = current.create({ loadAddressCandidate: () => { loads.push(1); return new Promise(resolve => { finish = resolve; }); } });
  const page = current.port();
  const context = held.bindDocument(page);
  await assert.rejects(held.getAddress({}));
  await assert.rejects(held.getAddress({ ...context }));
  assert.equal(loads.length, 0);
  const normal = current.bind();
  assert.deepEqual(await current.authority.getAddress(normal.context), { postalCode: '1000001', prefecture: '東京都', city: '千代田区', town: '千代田' });
  const request = held.getAddress(context);
  await settle();
  await settle();
  assert.equal(loads.length, 1);
  current.replace(confirmed({ excludedOrigins: [origin] }));
  finish({ postalCode: '1000001', prefecture: '東京都', city: '千代田区', town: '千代田' });
  await assert.rejects(request, /stale|site-not-allowed/);
  const invalid = current.create({ loadAddressCandidate: async () => ({ postalCode: '12', prefecture: 'x', city: 'y', town: 'z' }) });
  current.replace(confirmed());
  await assert.rejects(invalid.getAddress(invalid.bindDocument(current.port())), /invalid-address/);
});

test('startup retires only owned old registrations before ready and a cleanup failure blocks readiness', async () => {
  const owned = { id: 'ifakerx-v2-abc123', matches: ['https://example.org/*'], js: ['inline.js'] };
  const foreign = { id: 'another-script', matches: ['https://example.org/*'], js: ['other.js'] };
  const current = fixture({ scripts: [owned, foreign] });
  const { context } = current.bind();
  assert.equal((await current.authority.authorize(context, 'scan')).ok, true);
  assert.deepEqual([...current.registered.keys()], ['another-script']);
  const blocked = fixture({ scripts: [owned] });
  blocked.flags.failUnregister = true;
  const bound = blocked.bind();
  assert.equal((await blocked.authority.authorize(bound.context, 'scan')).ok, false);
  assert.equal((await blocked.authority.getState()).state, 'ok');
  blocked.flags.failUnregister = false;
  await blocked.authority.reconcile();
  assert.equal((await blocked.authority.authorize(blocked.bind().context, 'scan')).ok, true);
  const missingApi = fixture();
  delete missingApi.browserApi.scripting;
  assert.equal((await missingApi.authority.authorize(missingApi.bind().context, 'scan')).ok, false);
});

test('external storage, permission, navigation and tab lifecycle changes invalidate contexts', async () => {
  const changeKey = value => ({ [KEY]: { newValue: value } });
  for (const [name, area] of [['local', 'local'], ['missing area', undefined]]) {
    const current = fixture();
    const { context, page } = current.bind();
    assert.equal((await current.authority.authorize(context, 'scan')).ok, true);
    current.replace(confirmed({ excludedOrigins: [origin] }));
    current.authority.storageChanged(changeKey(confirmed({ excludedOrigins: [origin] })), area);
    assert.equal(current.stopsOf(page).length, 1, name);
    await current.authority.reconcile();
    assert.equal((await current.authority.authorize(context, 'fill')).ok, false, name);
  }
  const ignored = fixture();
  const quiet = ignored.bind();
  ignored.authority.storageChanged(changeKey(confirmed({ excludedOrigins: [origin] })), 'sync');
  ignored.authority.storageChanged({ unrelated: { newValue: 1 } }, 'local');
  assert.equal(ignored.stopsOf(quiet.page).length, 0);
  const permissions = fixture();
  const granted = permissions.bind();
  permissions.authority.permissionsChanged();
  assert.equal(permissions.stopsOf(granted.page).length, 1);
  const navigation = fixture();
  const navigating = navigation.bind();
  navigation.authority.tabChanged(1, { status: 'loading' });
  navigation.authority.tabChanged(1, { url: origin + '/signup#hash' });
  assert.equal(navigation.stopsOf(navigating.page).length, 0);
  navigation.authority.tabChanged(1, { url: origin + '/next' });
  assert.equal(navigation.stopsOf(navigating.page).length, 1);
  const removal = fixture();
  const closing = removal.bind();
  removal.authority.tabRemoved(1);
  assert.equal(removal.stopsOf(closing.page).length, 0);
  assert.equal(closing.context.live, false);
  assert.equal((await removal.authority.targetFor(1, removal.popup)).ok, false);
});

test('a replacement document in the same tab stops the old one and an invalid old port disconnects state', async () => {
  const current = fixture();
  const first = current.bind();
  const second = current.bind();
  assert.equal(current.stopsOf(first.page).length, 1);
  assert.equal((await current.authority.authorize(first.context, 'scan')).ok, false);
  assert.equal((await current.authority.authorize(second.context, 'scan')).ok, true);
  current.authority.invalidateDocument(second.context, { disconnected: true });
  assert.equal(current.stopsOf(second.page).length, 0);
  assert.equal((await current.authority.authorize(second.context, 'scan')).ok, false);
});

test('an invalidation cannot revive after delayed permission responses', async () => {
  const current = fixture();
  const { context } = current.bind();
  assert.equal((await current.authority.authorize(context, 'scan')).ok, true);
  let release;
  current.flags.contains = () => new Promise(resolve => { release = resolve; });
  const pending = current.authority.authorize(context, 'fill');
  for (let index = 0; index < 20 && !release; index += 1) await settle();
  assert.equal(typeof release, 'function');
  current.authority.invalidateAll();
  release(true);
  assert.equal((await pending).ok, false);
});

test('authorization resolves exclusion, site override, saved defaults and deleting an override exposes the defaults', async () => {
  const current = fixture({ stored: confirmed({ defaultBehavior: defaultsFor(), siteOverrides: [override({ trigger: 'load', nameStyle: 'female' })] }) });
  const { context } = current.bind();
  const own = await current.authority.authorize(context, 'scan');
  assert.deepEqual([own.ok, own.policy.trigger, own.policy.mode, own.policy.fillPassword, own.policy.nameStyle], [true, 'load', 'confirm', false, 'female']);
  await current.change({ type: 'override-remove', origin });
  assert.deepEqual(current.read()[KEY].defaultBehavior, defaultsFor());
  const reloaded = current.bind();
  const exposed = await current.authority.authorize(reloaded.context, 'scan');
  assert.deepEqual([exposed.ok, exposed.policy.trigger, exposed.policy.mode, exposed.policy.autoApproved, exposed.policy.fillPassword, exposed.policy.fillTel, exposed.policy.nameStyle],
    [true, 'focus', 'auto', true, true, true, 'neutral']);
  await current.change({ type: 'override-set', record: override({ mode: 'auto', autoApproved: true }) });
  await current.change({ type: 'exclude-add', origin });
  assert.equal((await current.authority.authorize(current.bind().context, 'scan')).reason, 'site-excluded');
  const excluded = fixture({ stored: confirmed({ defaultBehavior: defaultsFor(), excludedOrigins: [origin] }) });
  assert.equal((await excluded.authority.authorize(excluded.bind().context, 'scan')).reason, 'site-excluded');
});

test('unconfirmed stored settings never re-arm defaults through authorization or mutation', async () => {
  const risky = confirmed({ scopeConfirmed: false, defaultBehavior: defaultsFor({ nameStyle: 'female' }), siteOverrides: [override({ origin: 'http://127.0.0.1', mode: 'auto', autoApproved: true, fillTel: true })] });
  const current = fixture({ stored: risky });
  const decision = await current.authority.authorize(current.bind().context, 'scan');
  assert.deepEqual([decision.ok, decision.policy.trigger, decision.policy.mode, decision.policy.autoApproved, decision.policy.fillPassword, decision.policy.fillTel, decision.policy.nameStyle],
    [true, 'focus', 'confirm', false, false, false, 'female']);
  await current.change({ type: 'exclude-add', origin: 'http://localhost:8123' });
  const written = current.read()[KEY];
  assert.equal(written.scopeConfirmed, true);
  assert.deepEqual(written.defaultBehavior, defaultsFor({ mode: 'confirm', autoApproved: false, fillPassword: false, fillTel: false, nameStyle: 'female' }));
  assert.deepEqual(written.siteOverrides.map(item => [item.mode, item.autoApproved, item.fillTel]), [['confirm', false, false]]);
});

test('mutations leave an absent defaultBehavior absent and keep an explicit built-in value present', async () => {
  const absent = fixture();
  await absent.change({ type: 'exclude-add', origin });
  assert.equal(Object.hasOwn(absent.read()[KEY], 'defaultBehavior'), false);
  const explicit = fixture({ stored: confirmed({ defaultBehavior: { trigger: 'load', mode: 'confirm', autoApproved: false, fillPassword: false, fillTel: false, nameStyle: 'any' } }) });
  await explicit.change({ type: 'exclude-add', origin });
  await explicit.change({ type: 'override-set', record: override({ origin: 'http://127.0.0.1' }) });
  assert.deepEqual(explicit.read()[KEY].defaultBehavior, { trigger: 'load', mode: 'confirm', autoApproved: false, fillPassword: false, fillTel: false, nameStyle: 'any' });
});

test('malformed saved defaults fail closed and are never rewritten by an exclusion command', async () => {
  const stored = { ...confirmed(), defaultBehavior: null };
  const current = fixture({ stored });
  assert.equal((await current.authority.getState()).state, 'invalid');
  assert.equal((await current.authority.authorize(current.bind().context, 'scan')).ok, false);
  await assert.rejects(current.change({ type: 'exclude-add', origin }), /settings-unavailable/);
  assert.deepEqual(current.read()[KEY], stored);
  assert.equal(current.flags.writes, 0);
});

test('changing saved defaults outside the authority invalidates live documents and the next authorization uses the new values', async () => {
  const current = fixture({ stored: confirmed({ defaultBehavior: defaultsFor({ mode: 'confirm', autoApproved: false }) }) });
  const { context, page } = current.bind();
  assert.equal((await current.authority.authorize(context, 'scan')).policy.mode, 'confirm');
  const changed = confirmed({ defaultBehavior: defaultsFor() });
  current.replace(changed);
  current.authority.storageChanged({ [KEY]: { newValue: changed } }, 'local');
  assert.equal(current.stopsOf(page).length, 1);
  await current.authority.reconcile();
  assert.equal((await current.authority.authorize(context, 'fill')).ok, false);
  const fresh = current.bind();
  assert.equal((await current.authority.authorize(fresh.context, 'scan')).policy.mode, 'auto');
});
