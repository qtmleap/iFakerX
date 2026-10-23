import json
import os
from pathlib import Path
import re
import subprocess
import tempfile

DEVICE = os.environ.get('IFAKERX_DEVICE_UDID', '')
PROBE = 'jp.qleap.ifakerx.NativeProbe'
RECEIVER = PROBE + '.Receiver'
RUNNER = PROBE + 'UITests.xctrunner'
CONTAINERS = {PROBE + '.Provider', RECEIVER, RUNNER}
PROCESS_PATHS = {
    '/iFakerXNativeProbe.app/PlugIns/NativeProbeProvider.appex/NativeProbeProvider',
    '/NativeAutoFillReceiver.app/NativeAutoFillReceiver',
    '/MinimalAutoFillUITests-Runner.app/MinimalAutoFillUITests-Runner',
}


def execute(arguments, timeout=30):
    completed = subprocess.run(arguments, capture_output=True, timeout=timeout)
    if completed.returncode:
        raise RuntimeError('deviceCommandFailed')
    return completed.stdout


def device(arguments, timeout=30):
    return json.loads(execute(['xcrun', 'devicectl', 'device', *arguments,
                              '--device', DEVICE, '--timeout', str(max(1, timeout - 5)),
                              '--json-output', '-'], timeout))


def apps(bundle):
    assert bundle.startswith(PROBE) or bundle == 'jp.qleap.ifakerx'
    return device(['info', 'apps', '--include-all-apps', '--filter',
                   "bundleIdentifier == '" + bundle + "'"])['result']['apps']


def own_processes():
    values = device(['info', 'processes'], 20)['result']['runningProcesses']
    return [{'pid': item['processIdentifier'], 'executable': item['executable']}
            for item in values if any(item.get('executable', '').endswith(path) for path in PROCESS_PATHS)]


def terminate_owned(process, baseline):
    assert process['pid'] not in {item['pid'] for item in baseline}
    current = [item for item in own_processes() if item['pid'] == process['pid']]
    if not current:
        return 'alreadyExited'
    if current != [process]:
        raise RuntimeError('processIdentityChanged')
    device(['process', 'terminate', '--pid', str(process['pid']), '--kill'], 20)
    return 'terminated'


def copy_from(bundle, source, destination):
    assert bundle in CONTAINERS
    return device(['copy', 'from', '--domain-type', 'appDataContainer', '--domain-identifier', bundle,
                   '--source', source, '--destination', str(destination)], 20)


def list_traces(bundle):
    assert bundle in CONTAINERS
    result = device(['info', 'files', '--domain-type', 'appDataContainer', '--domain-identifier', bundle,
                     '--subdirectory', 'Library/Caches/ifakerx-autofill-timeline', '--no-recurse'], 20)
    files = []
    for item in result.get('result', {}).get('files', []):
        name = Path(item.get('relativePath', item.get('name', ''))).name
        if re.fullmatch(r'[A-Za-z0-9_.-]{1,120}\.json', name) and not item.get('resources', {}).get('isDirectory'):
            files.append(name)
    return sorted(set(files))


def baseline_traces(bundle):
    try:
        return set(list_traces(bundle))
    except RuntimeError:
        result = device(['info', 'files', '--domain-type', 'appDataContainer', '--domain-identifier', bundle,
                         '--subdirectory', 'Library/Caches', '--no-recurse'], 20)
        names = {Path(item.get('name', item.get('relativePath', ''))).name
                 for item in result.get('result', {}).get('files', [])}
        if 'ifakerx-autofill-timeline' in names:
            raise RuntimeError('traceBaselineUnavailable')
        return set()


def collect(bundle, destination, validator, exclude=None, only=None, pid=None):
    destination.mkdir(parents=True, exist_ok=True)
    result = {'documents': [], 'errors': []}
    try:
        names = list_traces(bundle) if only is None else [only]
        names = [name for name in names if name not in (exclude or set())
                 and (pid is None or re.match(r'^(provider|receiver)-' + str(pid) + '-', name))]
        if len(names) > 8:
            raise RuntimeError('ambiguousFreshTraces')
    except Exception as error:
        return {'documents': [], 'errors': [type(error).__name__]}
    for name in names:
        try:
            with tempfile.TemporaryDirectory(prefix='ifakerx-owned-timeline-') as temporary:
                path = Path(temporary) / name
                copy_from(bundle, 'Library/Caches/ifakerx-autofill-timeline/' + name, path)
                if path.stat().st_size > 262144:
                    raise RuntimeError('oversizedTrace')
                value = json.loads(path.read_text())
                if not validator(value):
                    raise RuntimeError('invalidTraceSchema')
                (destination / name).write_text(json.dumps(value, indent=2) + '\n')
                result['documents'].append(value)
        except Exception as error:
            result['errors'].append(type(error).__name__)
    return result


def send_gate(nonce, name):
    import uuid
    assert str(uuid.UUID(nonce)) == nonce
    assert name in {'go', 'captured'}
    with tempfile.TemporaryDirectory(prefix='ifakerx-owned-gate-') as temporary:
        source = Path(temporary) / 'gate'
        source.write_text(nonce)
        device(['copy', 'to', '--domain-type', 'appDataContainer', '--domain-identifier', RUNNER,
                '--source', str(source), '--destination', 'Documents/ifakerx-timeline-' + nonce + '.' + name], 20)
