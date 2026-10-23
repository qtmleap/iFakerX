import hashlib
import json
from pathlib import Path
import plistlib
import shutil
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[2]
SOURCE = Path(__file__).resolve().parent
BASE = ROOT / 'artifacts/native-autofill-spike-20261021-BziGQk'
OUTPUT = BASE / 'minimal-autofill/timeline-20261023'
PROBE = BASE / 'probe'
PROJECT = PROBE / 'NativeAutoFillProbe.xcodeproj'
RUBY = '/opt/homebrew/opt/ruby/bin/ruby'
CERT = 'e610317b894db8584e669d703ed8a9fab395c693'
PROFILE = Path.home() / 'Library/Developer/Xcode/UserData/Provisioning Profiles/3d872dab-3e26-4622-ba57-286b7c219cd6.mobileprovision'


def command(arguments, timeout=90):
    return subprocess.run(arguments, capture_output=True, check=True, timeout=timeout).stdout


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def fingerprints():
    paths = list(SOURCE.glob('*.swift')) + list(SOURCE.glob('*.py')) + list(SOURCE.glob('*.rb'))
    paths += list((SOURCE / 'Tests').glob('*.swift'))
    paths += [PROBE / entry['path'] for entry in json.loads((PROBE / 'source-manifest.json').read_text())['files']]
    return {str(path.relative_to(ROOT)): digest(path) for path in sorted(set(paths))}


def build(scheme, cache, version, name):
    path = OUTPUT / name
    if path.exists():
        shutil.copyfile(path, OUTPUT / (name + '.previous'))
    with path.open('wb') as output:
        completed = subprocess.run(['xcodebuild', '-project', str(PROJECT), '-scheme', scheme,
                                    '-configuration', 'Debug', '-destination', 'generic/platform=iOS',
                                    '-derivedDataPath', str(BASE / cache), 'CODE_SIGNING_ALLOWED=NO',
                                    'CURRENT_PROJECT_VERSION=' + version, 'build'],
                                   stdout=output, stderr=subprocess.STDOUT, timeout=300)
    if completed.returncode:
        raise RuntimeError('nativeBuildFailed')
    if b'** BUILD SUCCEEDED **' not in path.read_bytes():
        raise RuntimeError('nativeBuildReceiptMissing')
    previous = OUTPUT / (name + '.previous')
    if previous.exists():
        previous.unlink()


def receiver_sign():
    app = BASE / 'ReceiverDerivedData/Build/Products/Debug-iphoneos/NativeAutoFillReceiver.app'
    shutil.copyfile(PROFILE, app / 'embedded.mobileprovision')
    for library in app.glob('*.dylib'):
        command(['codesign', '--force', '--sign', CERT, '--timestamp=none', str(library)])
    command(['codesign', '--force', '--sign', CERT, '--timestamp=none', '--generate-entitlement-der',
             '--entitlements', str(BASE / 'receiver-entitlements.plist'), str(app)])
    command(['codesign', '--verify', '--deep', '--strict', str(app)])
    fingerprint = json.loads((PROBE / 'source-manifest.json').read_text())['sourceFingerprint']
    proof = BASE / ('receiver-signing-verification-' + fingerprint + '.json')
    previous = proof.read_bytes() if proof.exists() else None
    try:
        command([sys.executable, str(BASE / 'verify-receiver-signing.py'), '13'])
        result = json.loads(proof.read_text())
        (OUTPUT / 'receiver-signing.json').write_text(json.dumps(result, indent=2) + '\n')
        return result
    finally:
        if previous is not None:
            proof.write_bytes(previous)


def main():
    OUTPUT.mkdir(parents=True, exist_ok=True)
    active = subprocess.run(['pgrep', '-x', 'xcodebuild'], capture_output=True)
    for pid in active.stdout.decode().split():
        arguments = subprocess.run(['ps', '-p', pid, '-o', 'args='], capture_output=True, text=True).stdout
        if any(str(BASE / cache) in arguments for cache in ['ProviderStatusDerivedData', 'ReceiverDerivedData', 'uitests/DerivedData']):
            raise RuntimeError('existingBuildUsesOwnedCache')
    command(['node', str(PROBE / 'fingerprint.mjs')])
    before = fingerprints()
    command(['xcodegen', 'generate', '--spec', str(PROBE / 'project.yml'), '--project', str(PROBE)])
    project_file = PROJECT / 'project.pbxproj'
    backup = project_file.read_bytes()
    receipt = {'source': before, 'sdk': command(['xcrun', '--sdk', 'iphoneos', '--show-sdk-version']).decode().strip(),
               'builds': {'provider': '29', 'receiver': '13'}, 'passed': False,
               'cachesBefore': {name: command(['du', '-sk', str(BASE / name)]).decode().split()[0]
                               for name in ['ProviderStatusDerivedData', 'ReceiverDerivedData', 'uitests/DerivedData']}}
    try:
        receipt['providerSelector'] = json.loads(command([RUBY, str(SOURCE / 'select-provider.rb'),
                                                        str(PROJECT), str(SOURCE / 'MinimalCredentialProviderViewController.swift')]))
        receipt['receiverSelector'] = json.loads(command([RUBY, str(SOURCE / 'select-receiver.rb'), str(PROJECT), str(SOURCE)]))
        receipt['projectSha256'] = digest(project_file)
        build('NativeAutoFillProbe', 'ProviderStatusDerivedData', '29', 'provider-build.log')
        command([sys.executable, str(BASE / 'sign-probe-products.py'), '29'])
        build('NativeAutoFillReceiver', 'ReceiverDerivedData', '13', 'receiver-build.log')
        receipt['receiverSigning'] = receiver_sign()
        receipt['providerSigning'] = json.loads((BASE / 'probe-build29-signing.json').read_text())
        assert fingerprints() == before
        receipt['passed'] = True
    finally:
        project_file.write_bytes(backup)
        receipt['generatedProjectRestored'] = project_file.read_bytes() == backup
        (OUTPUT / 'native-build.json').write_text(json.dumps(receipt, indent=2) + '\n')
    print(json.dumps({'nativeBuildPassed': receipt['passed'], 'generatedProjectRestored': receipt['generatedProjectRestored']}))


if __name__ == '__main__':
    main()
