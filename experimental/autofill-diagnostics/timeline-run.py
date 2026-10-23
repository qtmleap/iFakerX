import hashlib
import importlib.util
import json
import os
from pathlib import Path
import plistlib
import re
import signal
import subprocess
import sys
import tempfile
import time
import uuid

SOURCE = Path(__file__).resolve().parent
ROOT = SOURCE.parents[1]
BASE = ROOT / 'artifacts/native-autofill-spike-20261021-BziGQk'
EVIDENCE = BASE / 'minimal-autofill/timeline-20261023'
OUTPUT = EVIDENCE
CACHE = BASE / 'uitests/DerivedData'
RUNNER = CACHE / 'Build/Products/Debug-iphoneos/MinimalAutoFillUITests-Runner.app'
APP = BASE / 'ProviderStatusDerivedData/Build/Products/Debug-iphoneos/iFakerXNativeProbe.app'
RECEIVER_APP = BASE / 'ReceiverDerivedData/Build/Products/Debug-iphoneos/NativeAutoFillReceiver.app'
RESTORE = BASE / 'retained-variants/last-successful-keyboard21.app'


def module(name):
    spec = importlib.util.spec_from_file_location(name, SOURCE / (name + '.py'))
    value = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(value)
    return value


device = module('timeline-device')
policy = module('timeline-policy')
minimal = module('device-run')


def write(path, value, exclusive=False):
    with path.open('x' if exclusive else 'w') as handle:
        handle.write(json.dumps(value, indent=2) + '\n')


def fingerprint(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def verify_app(app, build, receipt):
    for bundle, proof in receipt['products'].items():
        suffix = bundle.removeprefix(device.PROBE)
        target = app if not suffix else app / 'PlugIns' / ('NativeProbe' + suffix[1:] + '.appex')
        info = plistlib.loads((target / 'Info.plist').read_bytes())
        assert info['CFBundleIdentifier'] == bundle and info['CFBundleVersion'] == build
        assert fingerprint(target / info['CFBundleExecutable']) == proof['executableSha256']
    device.execute(['codesign', '--verify', '--deep', '--strict', str(app)])


def configuration(path, nonce):
    minimal.prepare()
    receipt = json.loads((BASE / 'minimal-autofill/prepared.json').read_text())
    value = plistlib.loads((BASE / 'minimal-autofill/timeline.xctestrun').read_bytes())
    value['MinimalAutoFillUITests']['EnvironmentVariables'] = {'IFAKERX_TIMELINE_RUN': nonce}
    path.write_bytes(plistlib.dumps(value))
    return receipt


def stop_host(process):
    if process is None or process.poll() is not None:
        return
    os.killpg(process.pid, signal.SIGTERM)
    try:
        process.wait(timeout=10)
    except subprocess.TimeoutExpired:
        os.killpg(process.pid, signal.SIGKILL)
        process.wait(timeout=5)


def run():
    os.umask(0o077)
    OUTPUT.mkdir(parents=True, exist_ok=True)
    nonce = str(uuid.uuid4())
    intent = OUTPUT / 'device-attempt.json'
    assert not intent.exists(), 'Inspect the existing attempt; never resend an unknown dispatch.'
    native = json.loads((EVIDENCE / 'native-build.json').read_text())
    assert native['passed'] and native['generatedProjectRestored']
    compiled = [path for path in native['source'] if path.endswith(('.swift', '.rb')) and '/Tests/' not in path]
    assert all(fingerprint(ROOT / path) == native['source'][path] for path in compiled)
    restore_receipt = json.loads((BASE / 'keyboard-build21-signing.json').read_text())
    verify_app(RESTORE, '21', restore_receipt)
    verify_app(APP, '29', native['providerSigning'])
    proof = native['receiverSigning']
    assert proof['receiverBuild'] == '13'
    assert all(fingerprint(RECEIVER_APP / name) == digest for name, digest in proof['binaries'].items())
    device.execute(['codesign', '--verify', '--deep', '--strict', str(RECEIVER_APP)])
    main_before = device.apps('jp.qleap.ifakerx')
    assert len(main_before) == 1 and main_before[0]['bundleVersion'] == '22'
    assert device.apps(device.RUNNER) == []
    baseline = device.own_processes()
    write(intent, {'nonce': nonce, 'state': 'installIntent', 'baseline': baseline,
                   'nativeBuild': fingerprint(EVIDENCE / 'native-build.json'),
                   'sources': {str(path.relative_to(ROOT)): fingerprint(path)
                               for path in SOURCE.glob('*.py')}}, True)
    receipt = {'nonce': nonce, 'passed': False, 'gateSent': False, 'captureGateSent': False,
               'baselineOwnedProcesses': baseline, 'documents': {}, 'captureErrors': [],
               'screenshotsCaptured': False, 'onePasswordSettingsWritten': False,
               'standardProductAcceptance': False}
    process = None
    selected_sessions = {}
    selected_files = {}
    observations = {}
    before_action = None
    observed_processes = {}
    install_attempted = False
    try:
        install_attempted = True
        device.device(['install', 'app', str(APP)], 65)
        device.device(['install', 'app', str(RECEIVER_APP)], 65)
        assert device.apps(device.PROBE)[0]['bundleVersion'] == '29'
        assert device.apps(device.RECEIVER)[0]['bundleVersion'] == '13'
        previous_files = {}
        for bundle in [device.PROBE + '.Provider', device.RECEIVER]:
            previous_files[bundle] = device.baseline_traces(bundle)
        with tempfile.TemporaryDirectory(prefix='ifakerx-timeline-trial-private-') as temporary:
            temporary = Path(temporary)
            config = temporary / 'trial.xctestrun'
            receipt['prepared'] = configuration(config, nonce)
            receipt['configurationSha256'] = fingerprint(config)
            device.device(['install', 'app', str(RUNNER)], 65)
            raw = temporary / 'unread.txt'
            arguments = ['xcodebuild', 'test-without-building', '-xctestrun', str(config),
                         '-destination', 'id=' + device.DEVICE, '-parallel-testing-enabled', 'NO',
                         '-test-timeouts-enabled', 'YES', '-default-test-execution-time-allowance', '120',
                         '-maximum-test-execution-time-allowance', '180', '-collect-test-diagnostics', 'never',
                         '-resultBundlePath', str(temporary / 'unread.xcresult')]
            with raw.open('wb') as stream:
                process = subprocess.Popen(arguments, stdout=stream, stderr=subprocess.STDOUT, start_new_session=True)
                deadline = time.monotonic() + 200
                try:
                    while process.poll() is None and time.monotonic() < deadline:
                        fresh_roles = set()
                        live = device.own_processes()
                        baseline_pids = {item['pid'] for item in baseline}
                        for entry in live:
                            if entry['pid'] not in baseline_pids:
                                observed_processes.setdefault(entry['pid'], entry)
                        for role, bundle in [('provider', device.PROBE + '.Provider'), ('receiver', device.RECEIVER)]:
                            suffix = '/NativeProbeProvider' if role == 'provider' else '/NativeAutoFillReceiver'
                            candidates = [entry for entry in live if entry['pid'] not in baseline_pids
                                          and entry['executable'].endswith(suffix)]
                            pid = candidates[0]['pid'] if len(candidates) == 1 else None
                            if role not in selected_files and pid is None:
                                continue
                            capture = device.collect(bundle, OUTPUT / role, policy.valid_document,
                                                     exclude=previous_files[bundle],
                                                     only=selected_files.get(role), pid=pid)
                            receipt['captureErrors'].extend(capture['errors'])
                            for item in capture['documents']:
                                if item['role'] != role or item['build'] != (29 if role == 'provider' else 13):
                                    continue
                                known = selected_sessions.get(role)
                                if known is None:
                                    if item['pid'] != pid:
                                        continue
                                    selected_sessions[role] = item['session']
                                    selected_files[role] = role + '-' + str(pid) + '-' + item['session'] + '.json'
                                    observations[role] = item
                                    known = item['session']
                                if item['session'] == known:
                                    receipt['documents'][role] = item
                                    fresh_roles.add(role)
                        provider = receipt['documents'].get('provider')
                        receiver = receipt['documents'].get('receiver')
                        if not receipt['gateSent'] and provider and receiver:
                            if policy.dispatch_ready(observations, receipt['documents'], fresh_roles):
                                before_action = dict(receipt['documents'])
                                write(OUTPUT / 'before-action.json', before_action)
                                device.send_gate(nonce, 'go')
                                receipt['gateSent'] = True
                        if not receipt['captureGateSent'] and before_action:
                            if fresh_roles == {'provider', 'receiver'} and policy.capture_ready(before_action, receipt['documents']):
                                write(OUTPUT / 'before-recovery.json', receipt['documents'])
                                device.send_gate(nonce, 'captured')
                                receipt['captureGateSent'] = True
                        observations = dict(receipt['documents'])
                        time.sleep(0.5)
                    receipt['timedOut'] = process.poll() is None
                finally:
                    for role, bundle in [('provider', device.PROBE + '.Provider'), ('receiver', device.RECEIVER)]:
                        capture = device.collect(bundle, OUTPUT / (role + '-final'), policy.valid_document,
                                                 exclude=previous_files[bundle], only=selected_files.get(role))
                        for item in capture['documents']:
                            if item['session'] == selected_sessions.get(role):
                                receipt['documents'][role] = item
                    write(OUTPUT / 'preserved-before-host-stop.json', receipt['documents'])
                    stop_host(process)
                receipt['exitCode'] = process.returncode
            output = raw.read_text(errors='replace')
            receipt['checks'] = policy.parse_checks(output)
            receipt['failures'] = re.findall(r'^timeline_failure=([A-Za-z]+)$', output, re.M)
            receipt['issuePhases'] = re.findall(r'^timeline_issue_phase=([A-Za-z0-9]+)$', output, re.M)
            receipt['issueLines'] = re.findall(r'^timeline_issue_line=([0-9]+)$', output, re.M)
            receipt['rawAndResultBundleRemovedUnreadExceptAllowlistedChecks'] = True
    except BaseException as error:
        receipt['errorType'] = type(error).__name__
    finally:
        stop_host(process)
        receipt['ownedTermination'] = []
        try:
            remaining = device.own_processes()
        except BaseException as error:
            remaining = []
            receipt['processInventoryCleanupError'] = type(error).__name__
        for item in remaining:
            if item['pid'] not in {entry['pid'] for entry in baseline}:
                try:
                    if observed_processes.get(item['pid']) != item and item['executable'].endswith('/NativeAutoFillReceiver'):
                        capture = device.collect(device.RECEIVER, OUTPUT / 'cleanup-receiver', policy.valid_document,
                                                 exclude=previous_files[device.RECEIVER], pid=item['pid'])
                        valid = [document for document in capture['documents'] if document['pid'] == item['pid']
                                 and document['role'] == 'receiver' and document['build'] == 13]
                        if len(valid) == 1:
                            observed_processes[item['pid']] = item
                    if observed_processes.get(item['pid']) != item:
                        raise RuntimeError('unknownProcessOwnership')
                    role = 'provider' if item['executable'].endswith('/NativeProbeProvider') else 'receiver'
                    if role in selected_files and item['pid'] == receipt['documents'][role]['pid']:
                        bundle = device.PROBE + '.Provider' if role == 'provider' else device.RECEIVER
                        matches = [name for name in device.list_traces(bundle) if name not in previous_files[bundle]
                                   and name.startswith(role + '-' + str(item['pid']) + '-')]
                        if matches != [selected_files[role]]:
                            raise RuntimeError('unknownSessionOwnership')
                    result = device.terminate_owned(item, baseline)
                except BaseException as error:
                    result = type(error).__name__
                receipt['ownedTermination'].append({'pid': item['pid'], 'result': result})
        try:
            live_runner = [item for item in device.own_processes() if '/MinimalAutoFillUITests-Runner.app/' in item['executable']]
            if live_runner:
                raise RuntimeError('runnerStillRunning')
            if device.apps(device.RUNNER):
                device.device(['uninstall', 'app', device.RUNNER], 40)
            receipt['runnerAbsent'] = device.apps(device.RUNNER) == []
        except BaseException as error:
            receipt['runnerCleanupError'] = type(error).__name__
        try:
            if install_attempted:
                verify_app(RESTORE, '21', restore_receipt)
                device.device(['install', 'app', str(RESTORE)], 65)
            receipt['probe21Restored'] = device.apps(device.PROBE)[0]['bundleVersion'] == '21'
            after = device.apps('jp.qleap.ifakerx')
            receipt['main22Preserved'] = len(after) == 1 and after[0]['bundleVersion'] == '22'
        except BaseException as error:
            receipt['restoreError'] = type(error).__name__
        providers = [receipt['documents']['provider']] if 'provider' in receipt['documents'] else []
        receivers = [receipt['documents']['receiver']] if 'receiver' in receipt['documents'] else []
        receipt['classification'] = policy.classify(providers, receivers)
        receipt['passed'] = policy.acceptance(receipt.get('exitCode'), receipt.get('checks', {}), providers, receivers,
                                              before_action, receipt['captureGateSent'])
        receipt['passed'] = receipt['passed'] and all(receipt.get(key) is True for key in ['runnerAbsent', 'probe21Restored', 'main22Preserved'])
        receipt['passed'] = receipt['passed'] and all(item['result'] in {'terminated', 'alreadyExited'}
                                                     for item in receipt['ownedTermination'])
        receipt['passed'] = receipt['passed'] and not any(key in receipt for key in ['runnerCleanupError', 'processInventoryCleanupError'])
        write(OUTPUT / 'device-result.json', receipt)
    print(json.dumps({key: value for key, value in receipt.items() if key not in {'documents', 'prepared', 'baselineOwnedProcesses'}}))
    return 0 if receipt['passed'] else 1


if __name__ == '__main__':
    if len(sys.argv) == 2 and re.fullmatch(r'[2-9][0-9]*', sys.argv[1]):
        prior = json.loads((EVIDENCE / 'device-result.json').read_text())
        assert all(prior.get(key) is True for key in ['runnerAbsent', 'probe21Restored', 'main22Preserved'])
        OUTPUT = EVIDENCE / ('followup-' + sys.argv[1])
    else:
        assert len(sys.argv) == 1
    raise SystemExit(run())
