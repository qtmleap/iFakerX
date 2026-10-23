import datetime
import hashlib
import json
import os
from pathlib import Path
import plistlib
import re
import shutil
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[2]
SOURCE = Path(__file__).resolve().parent
OUTPUT = ROOT / 'artifacts/main-keyboard-development/device-tests'
CACHE = ROOT / 'artifacts/native-autofill-spike-20261021-BziGQk/uitests/DerivedData'
RUNNER = CACHE / 'Build/Products/Debug-iphoneos/MainKeyboardUITests-Runner.app'
TEST = RUNNER / 'PlugIns/MainKeyboardUITests.xctest'
DEVICE = os.environ.get('IFAKERX_DEVICE_UDID', '')
TEAM = '5Q94QJ7G98'
CERTIFICATE = 'e610317b894db8584e669d703ed8a9fab395c693'
RUNNER_ID = 'jp.qleap.ifakerx.NativeProbeUITests.xctrunner'
PROFILE = Path.home() / 'Library/Developer/Xcode/UserData/Provisioning Profiles/3d872dab-3e26-4622-ba57-286b7c219cd6.mobileprovision'
CONFIG = OUTPUT / 'device.xctestrun'
REQUIRED_CHECKS = ['onePassword_enabled', 'selected_alias_present', 'enabled_without_full_access', 'unique_identity',
                   'alias_matches_app', 'name_exact', 'address_exact', 'email_exact', 'source_membership',
                   'provider_settings_preserved', 'fields_cleared']


def parse_checks(text):
    return {key: value == 'true' for key, value in re.findall(r'^main_keyboard_([A-Za-z_]+)=(true|false)$', text, re.M)}


def checks_pass(checks):
    return all(checks.get(key) is True for key in REQUIRED_CHECKS)


def command(args, timeout=60):
    return subprocess.run(args, check=True, capture_output=True, timeout=timeout).stdout


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def write(name, value, exclusive=False):
    with (OUTPUT / name).open('x' if exclusive else 'w') as handle:
        handle.write(json.dumps(value, indent=2) + '\n')
    (OUTPUT / name).chmod(0o600)


def source_hashes():
    files = [SOURCE / 'project.yml', SOURCE / 'Tests/MainKeyboardTests.swift', Path(__file__)]
    return {str(path.relative_to(ROOT)): digest(path) for path in files}


def prepare():
    OUTPUT.mkdir(parents=True, exist_ok=True)
    profile = plistlib.loads(command(['security', 'cms', '-D', '-i', str(PROFILE)]))
    assert profile['TeamIdentifier'] == [TEAM] and profile['ApplicationIdentifierPrefix'] == [TEAM]
    assert profile['Entitlements']['application-identifier'] == TEAM + '.*'
    assert profile['Entitlements']['get-task-allow'] is True
    assert DEVICE in profile['ProvisionedDevices'] and not profile.get('ProvisionsAllDevices', False)
    assert profile['ExpirationDate'] > datetime.datetime.now(datetime.timezone.utc).replace(tzinfo=None)
    assert CERTIFICATE in [hashlib.sha1(value).hexdigest() for value in profile['DeveloperCertificates']]
    assert plistlib.loads((RUNNER / 'Info.plist').read_bytes())['CFBundleIdentifier'] == RUNNER_ID
    assert plistlib.loads((TEST / 'Info.plist').read_bytes())['CFBundleIdentifier'] == 'jp.qleap.ifakerx.NativeProbeUITests'
    entitlements = {'application-identifier': TEAM + '.' + RUNNER_ID,
                    'com.apple.developer.team-identifier': TEAM, 'get-task-allow': True,
                    'keychain-access-groups': [TEAM + '.' + RUNNER_ID]}
    entitlement_path = OUTPUT / 'runner.entitlements'
    entitlement_path.write_bytes(plistlib.dumps(entitlements))
    shutil.copyfile(PROFILE, RUNNER / 'embedded.mobileprovision')
    command(['codesign', '--force', '--sign', CERTIFICATE, '--timestamp=none', str(TEST)])
    command(['codesign', '--force', '--sign', CERTIFICATE, '--timestamp=none', '--generate-entitlement-der',
             '--entitlements', str(entitlement_path), str(RUNNER)])
    command(['codesign', '--verify', '--deep', '--strict', str(RUNNER)])
    assert plistlib.loads(command(['codesign', '-d', '--entitlements', ':-', str(RUNNER)])) == entitlements
    certificate = OUTPUT / 'runner-cert-'
    command(['codesign', '-d', '--extract-certificates=' + str(certificate), str(RUNNER)])
    assert hashlib.sha1(Path(str(certificate) + '0').read_bytes()).hexdigest() == CERTIFICATE
    configurations = list((CACHE / 'Build/Products').glob('MainKeyboardUITests_iphoneos*.xctestrun'))
    assert len(configurations) == 1
    configuration = plistlib.loads(configurations[0].read_bytes())
    target = configuration['MainKeyboardUITests']
    for key in ['TestHostPath', 'TestBundlePath', 'UITargetAppPath', 'DependentProductPaths',
                'PreferredScreenCaptureFormat', 'DiagnosticCollectionPolicy']:
        target.pop(key, None)
    target.update({'UseDestinationArtifacts': True, 'TestHostBundleIdentifier': RUNNER_ID,
                   'TestBundleDestinationRelativePath': '__TESTHOST__/PlugIns/MainKeyboardUITests.xctest',
                   'UITargetAppBundleIdentifier': 'jp.qleap.ifakerx.NativeProbe.Receiver',
                   'SystemAttachmentLifetime': 'keepNever', 'UserAttachmentLifetime': 'keepNever',
                   'ParallelizationEnabled': False, 'TestTimeoutsEnabled': True,
                   'OnlyTestIdentifiers': ['MainKeyboardTests/testMainKeyboardDelivery'],
                   'UITargetAppEnvironmentVariables': {}, 'UITargetAppCommandLineArguments': [],
                   'UITargetAppPerformanceAntipatternCheckerEnabled': False})
    CONFIG.write_bytes(plistlib.dumps(configuration))
    write('prepared.json', {'source': source_hashes(), 'runner': digest(RUNNER / 'MainKeyboardUITests-Runner'),
                            'test': digest(TEST / 'MainKeyboardUITests'), 'configuration': digest(CONFIG)})
    print('main_keyboard_runner_prepared=true')


def run():
    prepared = json.loads((OUTPUT / 'prepared.json').read_text())
    assert prepared['source'] == source_hashes()
    assert prepared['runner'] == digest(RUNNER / 'MainKeyboardUITests-Runner')
    assert prepared['test'] == digest(TEST / 'MainKeyboardUITests') and prepared['configuration'] == digest(CONFIG)
    build = json.loads((ROOT / 'artifacts/main-keyboard-development/build/report.json').read_text())
    assert build['installed'] is True and build['phase'] == 'keyboard-development-verified'
    command(['codesign', '--verify', '--deep', '--strict', str(RUNNER)])
    write('attempt.json', {'state': 'install-intent', 'source': prepared, 'build': build['config']['build']}, exclusive=True)
    result = {'passed': False, 'runnerRemoved': False, 'rawAndResultBundleRetained': False}
    install = ['xcrun', 'devicectl', 'device', 'install', 'app', '--device', DEVICE, '--timeout', '60',
               '--json-output', str(OUTPUT / 'runner-install.json'), str(RUNNER)]
    command(install, 75)
    with tempfile.TemporaryDirectory(prefix='ifakerx-main-keyboard-private-') as temporary:
        temporary = Path(temporary)
        raw_path = temporary / 'raw.txt'
        args = ['xcodebuild', 'test-without-building', '-xctestrun', str(CONFIG), '-destination', 'id=' + DEVICE,
                '-parallel-testing-enabled', 'NO', '-maximum-concurrent-test-device-destinations', '1',
                '-test-timeouts-enabled', 'YES', '-default-test-execution-time-allowance', '120',
                '-maximum-test-execution-time-allowance', '180', '-collect-test-diagnostics', 'never',
                '-resultBundlePath', str(temporary / 'unread.xcresult')]
        with raw_path.open('wb') as output:
            try:
                execution = subprocess.run(args, stdout=output, stderr=subprocess.STDOUT, timeout=240)
                result['exitCode'] = execution.returncode
            except subprocess.TimeoutExpired:
                result['exitCode'] = None
        raw = raw_path.read_text(errors='replace')
        result['checks'] = parse_checks(raw)
        result['failure'] = re.findall(r'^main_keyboard_failure=([A-Za-z]+)$', raw, re.M)
        result['controlFailures'] = re.findall(r'^main_keyboard_control_failure=([A-Za-z0-9-]+)$', raw, re.M)
        result['diagnostics'] = {key: int(value) for key, value in re.findall(r'^main_keyboard_diag_([a-z_]+)=(\d)$', raw, re.M)}
        result['issueLines'] = re.findall(r'^main_keyboard_issue_line=(\d+)$', raw, re.M)
        result['passed'] = result['exitCode'] == 0 and checks_pass(result['checks'])
    processes = json.loads(command(['xcrun', 'devicectl', 'device', 'info', 'processes', '--device', DEVICE,
                                   '--search', 'MainKeyboardUITests-Runner', '--json-output', '-', '--timeout', '15']))
    if not processes['result']['runningProcesses']:
        command(['xcrun', 'devicectl', 'device', 'uninstall', 'app', '--device', DEVICE, '--timeout', '30', RUNNER_ID], 40)
        result['runnerRemoved'] = True
    write('result.json', result)
    print(json.dumps(result))
    return 0 if result['passed'] else 1


if __name__ == '__main__':
    os.umask(0o077)
    if sys.argv[1:] == ['prepare']:
        prepare()
    elif sys.argv[1:] == ['run']:
        sys.exit(run())
    else:
        raise SystemExit('Use prepare or run; do not replay an existing attempt.')
