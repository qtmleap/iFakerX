import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { readHostGroup, readHostFile } from './helpers/native-sources.js';

test('native Settings URLs are strictly parsed and do not bypass mandatory onboarding', { skip: process.platform !== 'darwin' }, context => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'ifakerx-app-links-'));
  context.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  fs.writeFileSync(path.join(directory, 'Host.swift'), readHostGroup('app'));
  fs.writeFileSync(path.join(directory, 'main.swift'), `
import Foundation
func require(_ value: Bool, _ message: String) { precondition(value, message) }
require(HostAppLink.isSettings(URL(string: "jp.qleap.ifakerx://settings")!), "fixed Settings route")
for input in ["https://settings", "ifakerx://settings", "jp.qleap.ifakerx://other", "jp.qleap.ifakerx://settings/other", "jp.qleap.ifakerx://settings?url=https://example.org", "jp.qleap.ifakerx://settings#x", "jp.qleap.ifakerx://user@settings", "jp.qleap.ifakerx://settings:80", "jp.qleap.ifakerx://settings/?x", "jp.qleap.ifakerx:settings"] {
  require(!HostAppLink.isSettings(URL(string: input)!), "reject unexpected route: \\(input)")
}
var firstRun = HostNavigation(completed: false)
firstRun.openSettings()
require(!firstRun.completed && firstRun.step == .welcome && firstRun.tab == .home, "mandatory guide remains")
firstRun.advance(); firstRun.advance()
require(firstRun.completed && firstRun.step == nil && firstRun.tab == .settings, "pending route follows guide completion")
var later = HostNavigation(completed: false)
later.openSettings(); later.deferSetup()
require(later.completed && later.step == nil && later.tab == .settings, "pending route follows a deferred guide")
var warm = HostNavigation(completed: true)
warm.tab = .whitelist
warm.openSettings()
require(warm.tab == .settings && warm.step == nil, "warm Settings route")
warm.showGuide(); warm.openSettings(); warm.openSettings()
require(warm.completed && warm.step == nil && warm.tab == .settings, "replay closes and repeated routes stay Settings")
print("Native Settings route passed")
`);
  const result = spawnSync('xcrun', ['swiftc', path.join(directory, 'Host.swift'), path.join(directory, 'main.swift'), '-o', path.join(directory, 'check')], { encoding: 'utf8', timeout: 90000 });
  assert.equal(result.status, 0, result.stderr);
  const executed = spawnSync(path.join(directory, 'check'), { encoding: 'utf8', timeout: 10000 });
  assert.equal(executed.status, 0, executed.stderr);
  assert.match(executed.stdout, /Native Settings route passed/);
});

test('UIKit scenes forward both cold and warm Settings URLs to their own controller', () => {
  const sceneFile = new URL('../release/host/SceneDelegate.swift', import.meta.url);
  assert.ok(fs.existsSync(sceneFile), 'repo-owned scene lifecycle source is required');
  const source = fs.readFileSync(sceneFile, 'utf8');
  assert.match(source, /connectionOptions\.urlContexts/);
  assert.match(source, /openURLContexts/);
  assert.match(source, /sceneDidBecomeActive/);
  assert.match(source, /rootViewController as\? ViewController/);
  assert.match(source, /openAppURL/);
  const controller = readHostFile('App/ViewController.swift');
  assert.match(controller, /let appLinks = HostAppLinks\(\)/);
  assert.match(controller, /HostRootView\(appLinks: appLinks/);
  const root = readHostFile('App/HostRootView.swift');
  assert.match(root, /onReceive\(appLinks\.\$settingsRequests\)/);
  assert.match(root, /navigation\.openSettings\(\)/);
  assert.match(root, /\.id\(appLinks\.settingsRequests\)/);
});
