import datetime
import hashlib
import json
import os
from pathlib import Path
import plistlib
import re
import signal
import shutil
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[2]
SOURCE = Path(__file__).resolve().parent
EVIDENCE = ROOT / 'artifacts/native-autofill-spike-20261021-BziGQk'
OUTPUT = EVIDENCE / 'minimal-autofill'
CACHE = EVIDENCE / 'uitests/DerivedData'
RUNNER = CACHE / 'Build/Products/Debug-iphoneos/MinimalAutoFillUITests-Runner.app'
TEST = RUNNER / 'PlugIns/MinimalAutoFillUITests.xctest'
DEVICE = os.environ.get('IFAKERX_DEVICE_UDID', '')
TEAM = '5Q94QJ7G98'
CERTIFICATE = 'e610317b894db8584e669d703ed8a9fab395c693'
RUNNER_ID = 'jp.qleap.ifakerx.NativeProbeUITests.xctrunner'
PROFILE = Path.home() / 'Library/Developer/Xcode/UserData/Provisioning Profiles/3d872dab-3e26-4622-ba57-286b7c219cd6.mobileprovision'
METHODS = {'text': 'MinimalAutoFillTests/testLiteralText', 'cancel': 'MinimalAutoFillTests/testCancellation',
           'password': 'PasswordRequestTests/testPasswordAccessory', 'settings': 'MinimalAutoFillTests/testSettingsOnly',
           'manual': 'MinimalAutoFillTests/testPrepareManual',
           'password-context': 'PasswordRequestTests/testPasswordContextMenu',
           'timeline': 'TimelineDeliveryTests/testLiteralText'}


def command(arguments, timeout=60):
    return subprocess.run(arguments, check=True, capture_output=True, timeout=timeout).stdout


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def source_hashes():
    paths = [SOURCE / name for name in ['project.yml', 'Tests/MinimalAutoFillTests.swift', 'Tests/PasswordRequestTests.swift',
             'MinimalCredentialProviderViewController.swift', 'select-provider.rb', 'device-run.py',
             'AutoFillTimeline.swift', 'TimelineReceiverViewController.swift', 'select-receiver.rb',
             'Tests/TimelineDeliveryTests.swift']]
    paths.append(EVIDENCE / 'probe/Provider/Info.plist')
    return {str(path.relative_to(ROOT)): digest(path) for path in paths}


def write(name, value, exclusive=False):
    with (OUTPUT / name).open('x' if exclusive else 'w') as handle:
        handle.write(json.dumps(value, indent=2) + '\n')


def prepare():
    OUTPUT.mkdir(parents=True, exist_ok=True)
    profile = plistlib.loads(command(['security', 'cms', '-D', '-i', str(PROFILE)]))
    assert profile['TeamIdentifier'] == [TEAM] and profile['ApplicationIdentifierPrefix'] == [TEAM]
    assert profile['Entitlements']['application-identifier'] == TEAM + '.*'
    assert profile['Entitlements']['get-task-allow'] is True and DEVICE in profile['ProvisionedDevices']
    assert not profile.get('ProvisionsAllDevices', False)
    assert profile['ExpirationDate'] > datetime.datetime.now(datetime.timezone.utc).replace(tzinfo=None)
    assert CERTIFICATE in [hashlib.sha1(item).hexdigest() for item in profile['DeveloperCertificates']]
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
    configurations = list((CACHE / 'Build/Products').glob('MinimalAutoFillUITests_iphoneos*.xctestrun'))
    assert len(configurations) == 1
    configuration = plistlib.loads(configurations[0].read_bytes())
    target = configuration['MinimalAutoFillUITests']
    for key in ['TestHostPath', 'TestBundlePath', 'UITargetAppPath', 'DependentProductPaths',
                'PreferredScreenCaptureFormat', 'DiagnosticCollectionPolicy']:
        target.pop(key, None)
    target.update({'UseDestinationArtifacts': True, 'TestHostBundleIdentifier': RUNNER_ID,
                   'TestBundleDestinationRelativePath': '__TESTHOST__/PlugIns/MinimalAutoFillUITests.xctest',
                   'UITargetAppBundleIdentifier': 'jp.qleap.ifakerx.NativeProbe.Receiver',
                   'SystemAttachmentLifetime': 'keepNever', 'UserAttachmentLifetime': 'keepNever',
                   'ParallelizationEnabled': False, 'TestTimeoutsEnabled': True,
                   'UITargetAppEnvironmentVariables': {}, 'UITargetAppCommandLineArguments': [],
                   'UITargetAppPerformanceAntipatternCheckerEnabled': False})
    hashes = {}
    for kind, method in METHODS.items():
        target['OnlyTestIdentifiers'] = [method]
        path = OUTPUT / (kind + '.xctestrun')
        path.write_bytes(plistlib.dumps(configuration))
        hashes[kind] = digest(path)
    write('prepared.json', {'source': source_hashes(), 'runner': digest(RUNNER / 'MinimalAutoFillUITests-Runner'),
                            'test': digest(TEST / 'MinimalAutoFillUITests'), 'configurations': hashes})
    print('minimal_runner_prepared=true')


def parse_checks(raw, prefix='minimal'):
    checks = {}
    for key, value in re.findall(r'^' + prefix + r'_([A-Za-z_]+)=(true|false)$', raw, re.M):
        checks[key] = checks.get(key, True) and value == 'true'
    return checks


def acceptance(kind, checks):
    if kind == 'manual':
        return all(checks.get(key) is True for key in ['onePassword_enabled', 'text_request', 'manual_ready'])
    if kind == 'settings':
        return checks.get('onePassword_enabled') is True and checks.get('provider_settings_preserved') is True
    if kind in ['password', 'password-context']:
        required = ['onePassword_enabled', 'own_screen', 'fields_empty', 'mode_password',
                    'credential_dispatched', 'provider_gone', 'status_first', 'status_second', 'delivery_exact',
                    'fields_cleared', 'provider_settings_preserved']
        required.append('context_menu_tapped' if kind == 'password-context' else 'accessory_tapped')
        if kind == 'password-context':
            required.append('context_autofill_tapped')
            if (checks.get('context_passwords_tapped') is True) == (checks.get('context_direct_source') is True):
                return False
        return all(checks.get(key) is True for key in required)
    required = ['onePassword_enabled', 'text_request', 'action_dispatched', 'others_empty',
                'fields_cleared', 'provider_settings_preserved']
    required.extend(['receiver_uncovered', 'text_exact', 'text_stable'] if kind == 'text'
                    else ['cancellation_returned', 'receiver_empty'])
    return all(checks.get(key) is True for key in required) and (kind == 'text'
        or checks.get('receiver_uncovered') is True or checks.get('enclosing_picker_responsive') is True)


def run(kind):
    prepared = json.loads((OUTPUT / 'prepared.json').read_text())
    assert prepared['source'] == source_hashes()
    assert prepared['runner'] == digest(RUNNER / 'MinimalAutoFillUITests-Runner')
    assert prepared['test'] == digest(TEST / 'MinimalAutoFillUITests')
    configuration = OUTPUT / (kind + '.xctestrun')
    assert prepared['configurations'][kind] == digest(configuration)
    variant = json.loads((OUTPUT / 'provider-build.json').read_text())
    controller = str((SOURCE / 'MinimalCredentialProviderViewController.swift').relative_to(ROOT))
    assert variant['controllerSha256'] == prepared['source'][controller]
    command(['codesign', '--verify', '--deep', '--strict', str(RUNNER)])
    apps = json.loads(command(['xcrun', 'devicectl', 'device', 'info', 'apps', '--device', DEVICE,
                              '--include-all-apps',
                              '--filter', "bundleIdentifier == 'jp.qleap.ifakerx.NativeProbe'", '--json-output', '-']))
    assert len(apps['result']['apps']) == 1 and apps['result']['apps'][0]['bundleVersion'] == variant['build']
    receiver = json.loads(command(['xcrun', 'devicectl', 'device', 'info', 'apps', '--device', DEVICE,
                                  '--include-all-apps', '--filter', "bundleIdentifier == 'jp.qleap.ifakerx.NativeProbe.Receiver'", '--json-output', '-']))
    assert len(receiver['result']['apps']) == 1 and receiver['result']['apps'][0]['bundleVersion'] == '12'
    receiver_proof = json.loads((EVIDENCE / 'receiver-signing-verification-a3be985bbd791bc9a7ad41be094f558ea5e66342bfbb48a236f7daca79cbb521.json').read_text())
    receiver_bundle = EVIDENCE / 'ReceiverDerivedData/Build/Products/Debug-iphoneos/NativeAutoFillReceiver.app'
    assert all(digest(receiver_bundle / name) == value for name, value in receiver_proof['binaries'].items())
    command(['codesign', '--verify', '--deep', '--strict', str(receiver_bundle)])
    previous = json.loads(command(['xcrun', 'devicectl', 'device', 'info', 'apps', '--device', DEVICE,
                                  '--include-all-apps',
                                  '--filter', "bundleIdentifier == '" + RUNNER_ID + "'", '--json-output', '-']))
    assert previous['result']['apps'] == []
    write(kind + '-attempt.json', {'state': 'install-intent', 'source': prepared, 'provider': variant,
                                 'receiver': receiver_proof}, exclusive=True)
    result = {'passed': False, 'runnerRemoved': False, 'rawAndResultBundleRetained': False, 'kind': kind}
    try:
        command(['xcrun', 'devicectl', 'device', 'install', 'app', '--device', DEVICE, '--timeout', '60',
                 '--json-output', str(OUTPUT / (kind + '-runner-install.json')), str(RUNNER)], 75)
        with tempfile.TemporaryDirectory(prefix='ifakerx-minimal-autofill-private-') as temporary:
            temporary = Path(temporary)
            raw_path = temporary / 'raw.txt'
            arguments = ['xcodebuild', 'test-without-building', '-xctestrun', str(configuration), '-destination', 'id=' + DEVICE,
                         '-parallel-testing-enabled', 'NO', '-maximum-concurrent-test-device-destinations', '1',
                         '-test-timeouts-enabled', 'YES', '-default-test-execution-time-allowance', '120',
                         '-maximum-test-execution-time-allowance', '180', '-collect-test-diagnostics', 'never',
                         '-resultBundlePath', str(temporary / 'unread.xcresult')]
            with raw_path.open('wb') as output:
                execution = subprocess.Popen(arguments, stdout=output, stderr=subprocess.STDOUT, start_new_session=True)
                try:
                    result['exitCode'] = execution.wait(timeout=240)
                finally:
                    if execution.poll() is None:
                        os.killpg(execution.pid, signal.SIGTERM)
                        try:
                            execution.wait(timeout=10)
                        except subprocess.TimeoutExpired:
                            os.killpg(execution.pid, signal.SIGKILL)
                            execution.wait()
            raw = raw_path.read_text(errors='replace')
            prefix = 'password' if kind in ['password', 'password-context'] else 'minimal'
            result['checks'] = parse_checks(raw, prefix)
            result['failure'] = re.findall(r'^' + prefix + r'_failure=([A-Za-z]+)$', raw, re.M)
            result['issueLines'] = re.findall(r'^' + prefix + r'_issue_line=(\d+)$', raw, re.M)
            result['issuePhases'] = re.findall(r'^' + prefix + r'_issue_phase=([A-Za-z]+)$', raw, re.M)
            result['issueCategories'] = re.findall(r'^' + prefix + r'_issue_category=([A-Za-z]+)$', raw, re.M)
            result['issueErrorCodes'] = re.findall(r'^' + prefix + r'_issue_error_code=(-?\d+)$', raw, re.M)
            result['classifications'] = re.findall(r'^' + prefix + r'_classification=([A-Za-z]+)$', raw, re.M)
            result['passed'] = result['exitCode'] == 0 and acceptance(kind, result['checks'])
    except BaseException as error:
        result['infrastructureFailure'] = type(error).__name__
    finally:
        try:
            processes = json.loads(command(['xcrun', 'devicectl', 'device', 'info', 'processes', '--device', DEVICE,
                                           '--search', 'MinimalAutoFillUITests-Runner', '--json-output', '-', '--timeout', '15']))
            if not processes['result']['runningProcesses']:
                command(['xcrun', 'devicectl', 'device', 'uninstall', 'app', '--device', DEVICE, '--timeout', '30', RUNNER_ID], 40)
                remaining = json.loads(command(['xcrun', 'devicectl', 'device', 'info', 'apps', '--device', DEVICE,
                                               '--include-all-apps',
                                               '--filter', "bundleIdentifier == '" + RUNNER_ID + "'", '--json-output', '-']))
                result['runnerRemoved'] = remaining['result']['apps'] == []
        except BaseException as error:
            result['cleanupFailure'] = type(error).__name__
        result['passed'] = result['passed'] and result['runnerRemoved'] and not result.get('infrastructureFailure')
        write(kind + '-result.json', result)
    print(json.dumps(result))
    return 0 if result['passed'] else 1


if __name__ == '__main__':
    os.umask(0o077)
    if sys.argv[1:] == ['prepare']:
        prepare()
    elif len(sys.argv) == 3 and sys.argv[1] == 'run' and sys.argv[2] in METHODS:
        sys.exit(run(sys.argv[2]))
    else:
        raise SystemExit('Use prepare or run text|cancel; never replay an existing attempt.')
