import datetime
import hashlib
import json
import os
from pathlib import Path
import plistlib
import re
import signal
import socket
import subprocess
import sys
import tempfile
import uuid


ROOT = Path(__file__).resolve().parents[2]
EVIDENCE = ROOT / 'artifacts/native-autofill-spike-20261021-BziGQk'
OUTPUT = EVIDENCE / 'minimal-autofill'
PRODUCTS = EVIDENCE / 'uitests/DerivedData/Build/Products'
APP = EVIDENCE / 'ProviderStatusDerivedData/Build/Products/Debug-iphonesimulator/iFakerXNativeProbe.app'
RECEIVER = EVIDENCE / 'ReceiverDerivedData/Build/Products/Debug-iphonesimulator/NativeAutoFillReceiver.app'
PROVIDER_ID = 'jp.qleap.ifakerx.NativeProbe.Provider'
DEVICE_SET = Path.home() / 'Library/Developer/CoreSimulator/Devices'
PREREQUISITES = ['typing_exact', 'typing_stable', 'baseline_empty', 'provider_listed', 'enabled']
ROUTING = ['text_request', 'action_dispatched']
DELIVERY = ['receiver_uncovered', 'text_exact', 'text_stable', 'others_empty']


def parse_checks(raw):
    checks = {}
    for key, value in re.findall(r'^simcap_([A-Za-z_]+)=(true|false)$', raw, re.M):
        if key in PREREQUISITES + ROUTING + DELIVERY:
            checks[key] = checks.get(key, True) and value == 'true'
    return checks


def classify(checks):
    if not all(checks.get(key) is True for key in PREREQUISITES):
        return 'environmentInconclusive'
    if not all(checks.get(key) is True for key in ROUTING):
        return 'routingUnvalidated'
    if all(checks.get(key) is True for key in DELIVERY):
        return 'literalDelivered'
    return 'boundedDeliveryNegative'


def command(arguments, timeout=60, check=True):
    result = subprocess.run(arguments, capture_output=True, text=True, timeout=timeout)
    if check and result.returncode:
        raise RuntimeError('commandFailed')
    return result


def simctl(*arguments, timeout=60, check=True):
    return command(['xcrun', 'simctl', '--set', str(DEVICE_SET), *arguments], timeout, check)


def devices():
    data = json.loads(simctl('list', 'devices', '-j').stdout)
    return {item['udid']: {'runtime': runtime, 'name': item['name'], 'state': item['state']}
            for runtime, items in data['devices'].items() for item in items}


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def binaries(bundle):
    executable = plistlib.loads((bundle / 'Info.plist').read_bytes())['CFBundleExecutable']
    return [bundle / executable, *sorted(bundle.glob('*.dylib'))]


def binary_hashes(bundles):
    return {str(path.relative_to(EVIDENCE)): digest(path) for bundle in bundles for path in binaries(bundle)}


def write(path, data):
    temporary = path.with_suffix('.pending')
    temporary.write_text(json.dumps(data, indent=2) + '\n')
    temporary.replace(path)


def fingerprint():
    paths = list((ROOT / 'experimental/autofill-diagnostics').rglob('*.swift'))
    paths.extend(ROOT / 'experimental/autofill-diagnostics' / name
                 for name in ['simulator-run.py', 'project.yml', 'select-provider.rb'])
    for folder in ['Core', 'Host', 'Receiver', 'Provider', 'Keyboard']:
        paths.extend((EVIDENCE / 'probe' / folder).rglob('*.swift'))
    return {str(path.relative_to(ROOT)): digest(path) for path in sorted(paths)}


def prepare_configuration(destination):
    configurations = list(PRODUCTS.glob('MinimalAutoFillUITests_iphonesimulator*.xctestrun'))
    assert len(configurations) == 1
    configuration = plistlib.loads(configurations[0].read_bytes())
    def resolve(value):
        if isinstance(value, str):
            return value.replace('__TESTROOT__', str(PRODUCTS))
        if isinstance(value, list):
            return [resolve(item) for item in value]
        if isinstance(value, dict):
            return {key: resolve(item) for key, item in value.items()}
        return value
    configuration = resolve(configuration)
    target = configuration['MinimalAutoFillUITests']
    target['TestHostPath'] = str(PRODUCTS / 'Debug-iphonesimulator/MinimalAutoFillUITests-Runner.app')
    target['TestBundlePath'] = target['TestHostPath'] + '/PlugIns/MinimalAutoFillUITests.xctest'
    for bundle in [Path(target['TestHostPath']), Path(target['TestBundlePath'])]:
        command(['codesign', '--verify', '--deep', '--strict', str(bundle)])
        assert plistlib.loads((bundle / 'Info.plist').read_bytes())['DTPlatformName'] == 'iphonesimulator'
    target['UITargetAppPath'] = str(RECEIVER)
    target['UITargetAppBundleIdentifier'] = 'jp.qleap.ifakerx.NativeProbe.Receiver'
    target['OnlyTestIdentifiers'] = ['SimulatorCapabilityTests/testCapability']
    target['SystemAttachmentLifetime'] = 'keepNever'
    target['UserAttachmentLifetime'] = 'keepNever'
    target['ParallelizationEnabled'] = False
    target.pop('PreferredScreenCaptureFormat', None)
    destination.write_bytes(plistlib.dumps(configuration))


def run(runtime_version):
    assert runtime_version in ['26.5', '27.0']
    runtime = 'com.apple.CoreSimulator.SimRuntime.iOS-' + runtime_version.replace('.', '-')
    model = 'com.apple.CoreSimulator.SimDeviceType.iPad-Air-11-inch-M3'
    record_path = OUTPUT / ('simulator-' + runtime_version + '.json')
    with record_path.open('x') as receipt:
        receipt.write('{}\n')
    before = devices()
    process_before = command(['pgrep', '-fl', 'Simulator.app'], check=False).stdout.splitlines()
    record = {'host': socket.gethostname(), 'deviceSet': str(DEVICE_SET),
              'startedAt': datetime.datetime.now(datetime.timezone.utc).isoformat(),
              'runtime': runtime, 'model': model, 'baselineDevices': before,
              'baselineSimulatorProcesses': process_before, 'source': fingerprint(),
              'classification': 'environmentInconclusive', 'screenshotsRequested': False,
              'physicalDeviceTouched': False, 'ownedDeviceRemoved': False}
    owned = None
    worker = None
    name = 'iFakerX-AutoFill-Capability-' + str(uuid.uuid4())
    def interrupted(signum, frame):
        raise InterruptedError('runInterrupted')
    previous_handlers = {kind: signal.signal(kind, interrupted) for kind in [signal.SIGINT, signal.SIGTERM]}
    try:
        write(record_path, record)
        runtimes = json.loads(simctl('list', 'runtimes', '-j').stdout)['runtimes']
        assert any(item['identifier'] == runtime and item['isAvailable'] for item in runtimes)
        for bundle in [APP, RECEIVER]:
            command(['codesign', '--verify', '--deep', '--strict', str(bundle)])
            info = plistlib.loads((bundle / 'Info.plist').read_bytes())
            assert info['DTPlatformName'] == 'iphonesimulator'
        provider = APP / 'PlugIns/NativeProbeProvider.appex'
        info = plistlib.loads((provider / 'Info.plist').read_bytes())
        assert info['DTPlatformName'] == 'iphonesimulator'
        assert info['CFBundleIdentifier'] == PROVIDER_ID
        assert info['NSExtension']['NSExtensionAttributes']['ASCredentialProviderExtensionCapabilities']['ProvidesTextToInsert'] is True
        assert digest(ROOT / 'experimental/autofill-diagnostics/MinimalCredentialProviderViewController.swift') == '38386b4ce7b270b3dfe7b30e2ab67e8d1dfa3ca0dae3520f07205347b045fb9b'
        runner = PRODUCTS / 'Debug-iphonesimulator/MinimalAutoFillUITests-Runner.app'
        tests = runner / 'PlugIns/MinimalAutoFillUITests.xctest'
        bundles = [APP, RECEIVER, provider, runner, tests]
        record['executables'] = binary_hashes(bundles)
        provider_bytes = b''.join(path.read_bytes() for path in binaries(provider))
        assert all(value in provider_bytes for value in [b'minimalProviderMode', b'minimalInsertText'])
        test_bytes = b''.join(path.read_bytes() for path in binaries(tests))
        assert all(value in test_bytes for value in [b'SimulatorCapabilityTests', b'dismissReceivingKeyboard'])
        manifest = json.loads((OUTPUT / 'simulator-build-manifest.json').read_text())
        assert manifest['source'] == record['source'] and manifest['executables'] == record['executables']
        record['ownedName'] = name
        write(record_path, record)
        created = simctl('create', name, model, runtime).stdout.strip()
        assert str(uuid.UUID(created)).upper() == created.upper() and created not in before
        owned = created
        record['ownedDevice'] = owned
        record['ownedName'] = name
        write(record_path, record)
        assert devices()[owned]['name'] == name
        simctl('boot', owned)
        simctl('bootstatus', owned, '-b', timeout=180)
        simctl('install', owned, str(APP))
        simctl('install', owned, str(RECEIVER))
        plugins = simctl('spawn', owned, 'pluginkit', '-m', '-A', '-D', '-i', PROVIDER_ID, check=False)
        record['pluginInventoryAvailable'] = plugins.returncode == 0
        record['pluginInventoryMatched'] = PROVIDER_ID in plugins.stdout if plugins.returncode == 0 else None
        with tempfile.TemporaryDirectory(prefix='ifakerx-simcap-') as directory:
            temporary = Path(directory)
            configuration = temporary / 'capability.xctestrun'
            prepare_configuration(configuration)
            record['configurationSha256'] = digest(configuration)
            write(record_path, record)
            arguments = ['xcodebuild', 'test-without-building', '-xctestrun', str(configuration),
                         '-destination', 'platform=iOS Simulator,id=' + owned,
                         '-parallel-testing-enabled', 'NO', '-maximum-concurrent-test-simulator-destinations', '1',
                         '-resultBundlePath', str(temporary / 'result.xcresult'),
                         '-collect-test-diagnostics', 'never']
            with (temporary / 'stdout.log').open('w+') as log:
                worker = subprocess.Popen(arguments, stdout=log, stderr=subprocess.STDOUT, start_new_session=True)
                try:
                    record['testExitCode'] = worker.wait(timeout=240)
                except subprocess.TimeoutExpired:
                    record['testTimedOut'] = True
                    os.killpg(worker.pid, signal.SIGTERM)
                    try:
                        worker.wait(timeout=15)
                    except subprocess.TimeoutExpired:
                        os.killpg(worker.pid, signal.SIGKILL)
                        worker.wait(timeout=15)
                log.seek(0)
                record['checks'] = parse_checks(log.read())
                observed = classify(record['checks'])
                record['classification'] = observed if record.get('testExitCode') == 0 else 'environmentInconclusive'
        assert record['source'] == fingerprint()
        assert binary_hashes(bundles) == record['executables']
    except Exception as error:
        record['errorCategory'] = type(error).__name__
        record['classification'] = 'environmentInconclusive'
    finally:
        for kind in previous_handlers:
            signal.signal(kind, signal.SIG_IGN)
        if worker is not None and worker.poll() is None:
            try:
                os.killpg(worker.pid, signal.SIGTERM)
                try:
                    worker.wait(timeout=20)
                except subprocess.TimeoutExpired:
                    os.killpg(worker.pid, signal.SIGKILL)
                    worker.wait(timeout=15)
            except Exception as error:
                record['workerStopErrorCategory'] = type(error).__name__
        if owned is None:
            try:
                candidates = [key for key, value in devices().items()
                              if key not in before and value['name'] == name and value['runtime'] == runtime]
                if len(candidates) == 1:
                    owned = candidates[0]
                    record['ownedDeviceRecovered'] = owned
            except Exception as error:
                record['ownershipRecoveryErrorCategory'] = type(error).__name__
        if owned is not None:
            for action in ['shutdown', 'delete']:
                try:
                    record[action + 'ExitCode'] = simctl(action, owned, check=False).returncode
                except Exception as error:
                    record[action + 'ErrorCategory'] = type(error).__name__
        try:
            after = devices()
            record['ownedDeviceRemoved'] = owned is not None and owned not in after
            record['baselineDevicesPreserved'] = all(key in after and after[key]['state'] == value['state'] for key, value in before.items())
            record['unexpectedDeviceIds'] = sorted(set(after) - set(before))
        except Exception as error:
            record['finalInventoryErrorCategory'] = type(error).__name__
        try:
            record['simulatorProcessesUnchanged'] = command(['pgrep', '-fl', 'Simulator.app'], check=False).stdout.splitlines() == process_before
        except Exception as error:
            record['processInventoryErrorCategory'] = type(error).__name__
        record['endedAt'] = datetime.datetime.now(datetime.timezone.utc).isoformat()
        write(record_path, record)
        for kind, handler in previous_handlers.items():
            signal.signal(kind, handler)
        print(json.dumps({key: record.get(key) for key in ['classification', 'checks', 'ownedDeviceRemoved', 'baselineDevicesPreserved', 'unexpectedDeviceIds', 'simulatorProcessesUnchanged', 'errorCategory']}))


if __name__ == '__main__':
    run(sys.argv[1] if len(sys.argv) > 1 else '26.5')
